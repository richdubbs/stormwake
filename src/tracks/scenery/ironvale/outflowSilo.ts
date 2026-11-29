/**
 * THE VORTEX SILO (exterior): a monumental ribbed concrete drum around the lift (axis from IRONVALE_STRUCTURES.vortexSilo).
 *
 *   drum      outward wall following the plateau, 24 tapered buttresses, string courses, cyan window bands, cornice,
 *             parapet and a flat crown deck; across the lead-in canyon the drum becomes the hall fascia (it starts at the
 *             soffit level) with a projecting "VORTEX LIFT" sign
 *   crown     pressure-relief stacks with steam, pulsing crimson beacon mast, floodlight-free (the world agent owns the
 *             floodlight towers), scaffold lift towers with zig-zag stairs
 *   shaft     the open core: an inward-facing shaft wall with cyan ring lights and two giant counter-rotating rotors
 *             (instanced, spinning) seen through the crown opening
 * Angles are measured from +X toward +Z around the axis (the world plan view with -Z up).
 */
import { clamp } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { BuildContext } from '../kit/types';
import { IRONVALE_STRUCTURES } from '../../layouts/ironvale';
import type { LockInfo } from './outflowLock';
import type { OutflowReg } from './outflowReg';
import { createPulseMaterial } from './outflowFx';
import { CRIMSON, HALF_PI, Pose, SEC, TAU, blockText, dens, facedGrid, ringBand, segs } from './outflowKit';

const DECK_Y = 108;
const R_SHAFT = 66;

interface DrumCtx {
  ctx: BuildContext;
  reg: OutflowReg;
  I: LockInfo;
  cx: number; cz: number; ro: number;
  n: number;
  /** Column angles and per-column bottom y (m). */
  ang: number[];
  bottom: number[];
  notch: boolean[];
  /** Columns whose wall would cross the final-run tunnel corridor or the intake monolith (nothing of the drum is built there). */
  blocked: boolean[];
  rnd: () => number;
}

/**
 * Plan-view keep-out: the final run (x 0, z 0 -> 80 at +72 m, 48 m wide) and the start tunnel's monolith (the intake agent's mass,
 * x -72..72, z <= 12) overlap the drum's north-east flank. The drum wall, its piers and its string courses must not cut across them.
 */
function keepOut(x: number, z: number): boolean {
  const M = IRONVALE_STRUCTURES.intakeMonolith;
  const inMonolith = x > M.x0 - 8 && x < M.x1 + 8 && z < M.z1 + 8;
  const inRun = Math.abs(x) < 36 && z > -30 && z < 96;
  return inMonolith || inRun;
}

/** True when any column within `k` of i is blocked. */
const near = (d: DrumCtx, i: number, k: number): boolean => {
  for (let j = i - k; j <= i + k; j++) if (d.blocked[((j % d.n) + d.n) % d.n]) return true;
  return false;
};

/** Calls f for every contiguous arc (radians, segments) of the drum not blocked by the keep-out. */
function eachRun(d: DrumCtx, f: (a0: number, a1: number, seg: number) => void): void {
  let i = 0;
  while (i < d.n) {
    while (i < d.n && d.blocked[i]) i++;
    let j = i;
    while (j < d.n && !d.blocked[j]) j++;
    if (j > i) f(d.ang[i]!, d.ang[j]!, Math.max(2, Math.round((j - i) / 2)));
    i = j;
  }
}

const P = (d: DrumCtx, r: number, a: number): [number, number] => [d.cx + Math.cos(a) * r, d.cz + Math.sin(a) * r];

export function buildSilo(ctx: BuildContext, reg: OutflowReg, I: LockInfo): void {
  const S = IRONVALE_STRUCTURES.vortexSilo;
  const n = Math.max(48, 8 * Math.round((96 * ctx.q.detail) / 8)); // a multiple of 8: the deck and shaft are split into 8 / 4 chunks
  const d: DrumCtx = {
    ctx, reg, I, cx: S.centreX, cz: S.centreZ, ro: S.outerRadius - 2, n, ang: [], bottom: [], notch: [], blocked: [], rnd: ctx.rng('outflow:silo'),
  };
  const sample = createTrackSample();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    d.ang.push(a);
    const [x, z] = P(d, d.ro, a);
    ctx.spline.project(x, 4, z, null, sample);
    const inNotch = sample.branch === 0 && sample.mainS > I.sIn - 8 && sample.mainS < SEC.mouth + 10 && Math.abs(sample.u) < sample.halfWidth + 16;
    d.notch.push(inNotch);
    const [xk, zk] = P(d, d.ro + 6, a);
    d.blocked.push(keepOut(x, z) || keepOut(xk, zk));
    const [xg, zg] = P(d, d.ro + 3, a);
    const g = ctx.ground.heightAt(xg, zg);
    d.bottom.push(inNotch ? I.y0 + I.roofY : g > -900 ? clamp(g - 3, S.baseY, 100) : S.baseY);
  }
  // a quad is blocked when either of its columns is
  const col = d.blocked.slice();
  for (let i = 0; i < n; i++) d.blocked[i] = col[i]! || col[i + 1]!;
  d.blocked[n] = d.blocked[0]!;
  drumWall(d);
  drumRelief(d);
  crown(d);
  shaft(d);
  hallSign(d);
}

// ───────────────────────────── wall ─────────────────────────────

function drumWall(d: DrumCtx): void {
  const { ctx, n } = d;
  const kit = (kind: 'concrete' | 'darkConcrete', x: number, z: number) => ctx.kit.surface(kind, x, z);
  const levels = [0, 62, 80, 92, 102, DECK_Y - 4];
  // split into the chunks the columns fall into so every merged mesh stays local
  const rows = levels.length;
  const colsPer = Math.max(8, Math.round(n / 8));
  for (let c0 = 0; c0 < n; c0 += colsPer) {
    const c1 = Math.min(n, c0 + colsPer);
    const cols = c1 - c0 + 1;
    const pts = new Float32Array(rows * cols * 3);
    for (let k = 0; k < rows; k++) {
      for (let j = 0; j < cols; j++) {
        const i = c0 + j;
        const [x, z] = P(d, d.ro, d.ang[i]!);
        const y = k === 0 ? d.bottom[i]! : Math.max(levels[k]!, d.bottom[i]! + k * 0.5);
        const o = (k * cols + j) * 3;
        pts[o] = x; pts[o + 1] = Math.min(y, DECK_Y - 4); pts[o + 2] = z;
      }
    }
    const am = d.ang[(c0 + c1) >> 1]!;
    const [mx, mz] = P(d, d.ro, am);
    const g = kit('concrete', mx, mz);
    facedGrid(g, rows, cols, pts, Math.cos(am), 0, Math.sin(am), undefined, { skipQuad: (_r, c) => d.blocked[c0 + c] === true });
  }
}

function drumRelief(d: DrumCtx): void {
  const { ctx, I, n } = d;
  const nb = ctx.q.density >= 0.75 ? 24 : 16;
  // string courses and cornice: horizontal ring bands (extruded downward)
  for (const [y, rr, dep, kind] of [[104, 3.2, 3.4, 'concrete'], [DECK_Y - 4, 1.2, 0.9, 'darkConcrete'], [80, 0.9, 1.2, 'darkConcrete']] as const) {
    const hp = new Pose(ctx, d.cx, y, d.cz, 0, HALF_PI, 0);
    const g = ctx.kit.surface(kind, d.cx + d.ro, d.cz);
    eachRun(d, (a0, a1, seg) => ringBand(g, hp.m(0, 0, 0), { rIn: d.ro - 0.6, rOut: d.ro + rr, a0, a1, z0: 0, z1: dep, seg, skip: ['in'] }));
  }
  // buttresses: tapered piers from the plateau to the cornice
  for (let b = 0; b < nb; b++) {
    const a = ((b + 0.5) / nb) * TAU;
    const i = Math.round((a / TAU) * n);
    if (d.notch[i] || d.notch[Math.max(0, i - 2)] || d.notch[Math.min(n, i + 2)] || near(d, i, 3)) continue;
    drumPier(d, a, d.bottom[i]!, 104, 6.2, b % 3 === 0);
  }
  // fascia piers across the hall entrance (the drum starts at the soffit level there)
  const [na0, na1] = notchRange(d);
  if (na1 > na0) {
    const count = Math.max(3, Math.round(((na1 - na0) * d.ro) / 24));
    for (let k = 0; k <= count; k++) {
      const a = na0 + ((na1 - na0) * k) / count;
      drumPier(d, a, I.y0 + I.roofY - 0.5, 104, k === 0 || k === count ? 9 : 5.4, k % 2 === 0);
    }
    // fascia window slits between the piers
    for (let k = 0; k < count; k++) {
      const a = na0 + ((na1 - na0) * (k + 0.5)) / count;
      const [x, z] = P(d, d.ro + 0.4, a);
      const wp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
      const gdark = wp.surf('darkConcrete');
      const cy = wp.emi('cyan');
      const cs = wp.emi('cyanSoft');
      const w = ((na1 - na0) * d.ro) / count - 7;
      for (const y of [56, 62]) {
        wp.box(gdark, 0, y, 0.15, w, 2.2, 0.5);
        wp.box(cy, 0, y, 0.5, w - 1.4, 1.0, 0.14);
      }
      for (const y of [90, 94]) wp.box(cs, 0, y, 0.4, w - 2, 0.8, 0.14);
    }
  }
  // cyan window bands between the buttresses (dark frame, glowing slit)
  for (let b = 0; b < nb; b++) {
    const a = (b / nb) * TAU;
    const i = Math.round((a / TAU) * n);
    if (d.notch[i] || d.notch[Math.max(0, i - 3)] || d.notch[Math.min(n, i + 3)] || near(d, i, 4)) continue;
    const [x, z] = P(d, d.ro + 0.5, a);
    const wp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
    const g = wp.surf('darkConcrete');
    const cy = wp.emi('cyan');
    for (const y of [92.5, 97]) {
      if (y - 3 < d.bottom[i]!) continue;
      wp.box(g, 0, y, 0.15, 17, 2.3, 0.5);
      wp.box(cy, 0, y, 0.5, 15.6, 1.1, 0.14);
    }
  }
}

/** One tapered buttress pier (local +Z radially outward) with plinth, capital, cyan slot and grooves. */
function drumPier(d: DrumCtx, a: number, g: number, top: number, w0: number, lamp: boolean): void {
  const { ctx } = d;
  const hgt = top - g;
  if (hgt < 4) return;
  const [x, z] = P(d, d.ro + 0.2, a);
  const rp = new Pose(ctx, x, g, z, Math.atan2(Math.cos(a), Math.sin(a)));
  const conc = rp.surf('concrete');
  const dark = rp.surf('darkConcrete');
  const cyan = rp.emi('cyanSoft');
  const amber = rp.emi('amber');
  rp.prism(conc, [-w0 / 2, 0, w0 / 2, 0, w0 * 0.34, hgt - 6, -w0 * 0.34, hgt - 6], 4.4, 0, 0, 2.2);
  rp.box(dark, 0, hgt - 5.5, 2.2, w0 * 0.78, 1.8, 4.9);
  rp.box(conc, 0, hgt - 3.6, 2.3, w0 * 0.88, 3.4, 5.2);
  rp.box(dark, 0, hgt - 1.4, 2.4, w0 * 1.02, 1.1, 5.6);
  rp.box(cyan, 0, g + hgt * 0.55, 4.45, 0.5, Math.min(14, hgt * 0.4), 0.16);
  rp.box(dark, w0 * 0.2, hgt * 0.5, 4.3, 0.25, hgt * 0.7, 0.2);
  rp.box(dark, -w0 * 0.2, hgt * 0.5, 4.3, 0.25, hgt * 0.7, 0.2);
  if (lamp) rp.box(amber, 0, hgt - 0.5, 5.3, 1.0, 0.55, 0.55);
}

/** Angular range (radians) of the contiguous run of notch columns. */
function notchRange(d: DrumCtx): [number, number] {
  let a0 = Infinity;
  let a1 = -Infinity;
  for (let i = 0; i <= d.n; i++) if (d.notch[i]) { a0 = Math.min(a0, d.ang[i]!); a1 = Math.max(a1, d.ang[i]!); }
  return a1 > a0 ? [a0, a1] : [0, 0];
}

// ───────────────────────────── crown ─────────────────────────────

function crown(d: DrumCtx): void {
  const { ctx, reg, n, I } = d;
  const rnd = d.rnd;
  // deck annulus (facing up), with a dark inner kerb around the shaft opening
  const rings = [R_SHAFT - 1, R_SHAFT + 4, 82, 100, d.ro];
  const deckSeg = n;
  const pts = new Float32Array(rings.length * (deckSeg + 1) * 3);
  for (let r = 0; r < rings.length; r++) {
    for (let j = 0; j <= deckSeg; j++) {
      const [x, z] = P(d, rings[r]!, (j / deckSeg) * TAU);
      const o = (r * (deckSeg + 1) + j) * 3;
      pts[o] = x; pts[o + 1] = DECK_Y; pts[o + 2] = z;
    }
  }
  // split the ring into 8 chunks
  const per = deckSeg / 8;
  for (let c = 0; c < 8; c++) {
    const cols = per + 1;
    const sub = new Float32Array(rings.length * cols * 3);
    for (let r = 0; r < rings.length; r++) for (let j = 0; j < cols; j++) {
      const s = (r * (deckSeg + 1) + c * per + j) * 3;
      const o = (r * cols + j) * 3;
      sub[o] = pts[s]!; sub[o + 1] = pts[s + 1]!; sub[o + 2] = pts[s + 2]!;
    }
    const am = ((c + 0.5) / 8) * TAU;
    const [mx, mz] = P(d, 90, am);
    facedGrid(ctx.kit.surface('concrete', mx, mz), rings.length, cols, sub, 0, 1, 0);
  }
  // parapet ring (outer) and kerb ring (shaft)
  const hp = new Pose(ctx, d.cx, DECK_Y + 3.2, d.cz, 0, HALF_PI, 0);
  const pg = ctx.kit.surface('darkConcrete', d.cx + d.ro, d.cz);
  eachRun(d, (a0, a1, seg) => ringBand(pg, hp.m(0, 0, 0), { rIn: d.ro - 1.6, rOut: d.ro - 0.2, a0, a1, z0: 0, z1: 3.2, seg, skip: ['back'] }));
  const kp = new Pose(ctx, d.cx, DECK_Y + 1.6, d.cz, 0, HALF_PI, 0);
  ringBand(ctx.kit.surface('concrete', d.cx + R_SHAFT, d.cz), kp.m(0, 0, 0), { rIn: R_SHAFT - 1.2, rOut: R_SHAFT + 1.4, a0: 0, a1: TAU, z0: 0, z1: 1.6, seg: n / 2, skip: ['ends', 'back', 'in'] });
  ringBand(ctx.kit.emissive('#00F0FF', 3.4, d.cx + R_SHAFT, d.cz), kp.m(0, 0, 0), { rIn: R_SHAFT - 1.0, rOut: R_SHAFT - 0.8, a0: 0, a1: TAU, z0: -0.05, z1: 0.0, seg: n, skip: ['in', 'out', 'ends', 'back'] });

  // deck: radial ribs, concentric cyan lines and hazard-striped kerb segments
  const ribs = dens(ctx, 36, 18);
  for (let k = 0; k < ribs; k++) {
    const a = (k / ribs) * TAU;
    const [x, z] = P(d, (R_SHAFT + d.ro) / 2, a);
    const rp = new Pose(ctx, x, DECK_Y + 0.35, z, Math.atan2(Math.cos(a), Math.sin(a)));
    rp.box(rp.surf('darkConcrete'), 0, 0, 0, 1.0, 0.7, d.ro - R_SHAFT - 8);
  }
  for (const rr of [78, 94, 110]) {
    const rp = new Pose(ctx, d.cx, DECK_Y + 0.05, d.cz, 0, HALF_PI, 0);
    ringBand(ctx.kit.emissive('#00F0FF', 1.8, d.cx + rr, d.cz), rp.m(0, 0, 0), { rIn: rr, rOut: rr + 0.5, a0: 0, a1: TAU, z0: -0.1, z1: 0, seg: n / 2, skip: ['in', 'out', 'ends', 'back'] });
  }
  // pressure-relief stacks: tapered lathe stacks with red/white bands, platform ring and amber lamp, steam above
  const stacks = dens(ctx, 4, 3);
  for (let k = 0; k < stacks; k++) {
    const a = ((k + 0.37 * rnd()) / stacks) * TAU + 0.35;
    const r = 96 + rnd() * 8;
    const i = Math.round((a / TAU) * n) % n;
    if (d.notch[i] || d.blocked[i]) continue;
    const [x, z] = P(d, r, a);
    const sp = new Pose(ctx, x, DECK_Y, z);
    const sg = sp.surf('paintedSteel');
    const white = sp.surf('plaster');
    const red = sp.surf('hazard');
    const hgt = 20 + rnd() * 10;
    const rb = 1.9 + rnd() * 0.4;
    const prof = [0.01, 0, rb * 1.5, 0, rb * 1.5, 1.2, rb * 1.15, 2.0, rb, 4, rb * 0.82, hgt * 0.5, rb * 0.7, hgt - 3.2, rb * 0.95, hgt - 3.0, rb * 0.95, hgt, 0.01, hgt];
    sg.lathe(sp.m(0, 0, 0), prof, segs(ctx, 10));
    for (const yy of [hgt * 0.3, hgt * 0.6]) white.cyl(sp.m(0, yy, 0), rb * 0.86, rb * 0.86, hgt * 0.07, segs(ctx, 14), 'none');
    red.cyl(sp.m(0, hgt - 3.4, 0), rb * 0.97, rb * 0.97, 2.2, segs(ctx, 14), 'none');
    const amber = sp.emi('amber');
    amber.sphereAt(x, DECK_Y + hgt + 0.4, z, 0.5, 0.5, 0.5, 8, 5);
    ctx.mist.push({ x, y: DECK_Y + hgt, z, radius: 5.5, height: 14, density: 0.55 });
    // ladder cage
  }

  // crimson beacon mast on the crown: pulsing globe, light and a tall dim shaft so it reads from the rapids
  const ba = Math.atan2(I.L.z - d.cz, I.L.x - d.cx) + 0.15;
  const [bx, bz] = P(d, d.ro - 6, ba);
  const mp = new Pose(ctx, bx, DECK_Y, bz);
  const mast = mp.surf('paintedSteel');
  mast.cyl(mp.m(0, 0, 0), 1.3, 0.5, 30, 10, 'both');
  for (let k = 0; k < 4; k++) mp.beam(mp.surf('rustSteel'), [Math.cos(k * HALF_PI) * 2.6, 0, Math.sin(k * HALF_PI) * 2.6], [0, 9, 0], 0.3);
  const mat = createPulseMaterial(ctx, CRIMSON, 0.6, 7, 3.4, 0.4);
  reg.owner.mat(mat);
  ctx.kit.custom(mat, bx, bz).sphereAt(bx, DECK_Y + 31.2, bz, 1.5, 1.5, 1.5, 12, 8);
  ctx.lights.add({ x: bx, y: DECK_Y + 31.5, z: bz, color: CRIMSON, intensity: 1500, distance: 120, pulse: (t) => 0.2 + 0.8 * Math.pow(Math.sin(t * 3.4 + 0.4) * 0.5 + 0.5, 3) });
  const beam = ctx.fx.beam({ radiusBottom: 0.7, radiusTop: 7, height: 90, color: CRIMSON, intensity: 1.5, flicker: 0.3 });
  beam.position.set(bx, DECK_Y + 31.5, bz);
  beam.userData['nonSolid'] = true;
  reg.owner.obj(beam, ctx.root);

  // scaffold lift towers with zig-zag stairs on the plateau side of the drum
  const towers = 2;
  for (let t = 0; t < towers; t++) {
    const a = (t === 0 ? 0.62 : 4.7) + rnd() * 0.15;
    const i = Math.round((a / TAU) * n) % n;
    if (d.notch[i] || near(d, i, 6)) continue;
    const y0 = d.bottom[i]!;
    if (DECK_Y + 12 - y0 > 52) continue; // only where the drum stands on the plateau
    if (t === 0) spiralTower(d, a, y0, DECK_Y + 4);
    else scaffoldTower(d, a, y0, DECK_Y + 12);
  }
}

/** Spiral service stair around a central newel, from the plateau to the crown deck. */
function spiralTower(d: DrumCtx, a: number, y0: number, y1: number): void {
  const { ctx } = d;
  const [x, z] = P(d, d.ro + 7, a);
  const tp = new Pose(ctx, x, y0, z, Math.atan2(Math.cos(a), Math.sin(a)));
  const steel = tp.surf('paintedSteel');
  const dark = tp.surf('darkConcrete', false);
  const rust = tp.surf('rustSteel', false);
  const amber = tp.emi('amber');
  const H = y1 - y0;
  const R = 3.4;
  tp.cyl(steel, 0, 0, 0, 1.0, 0.9, H, 10, 'both');
  const nSteps = Math.max(8, Math.round(H / 0.5));
  const turns = H / 13;
  for (let i = 0; i < nSteps; i++) {
    const ang = (i / nSteps) * turns * TAU;
    const y = ((i + 0.5) * H) / nSteps;
    tp.box(dark, Math.cos(ang) * R * 0.5, y, Math.sin(ang) * R * 0.5, R, 0.12, 1.2, -ang);
    if (i % 5 === 0) {
      tp.box(rust, Math.cos(ang) * (R + 0.35), y + 0.6, Math.sin(ang) * (R + 0.35), 0.09, 1.2, 0.09);
    }
  }
  tp.cyl(steel, 0, H, 0, R + 0.8, R + 0.8, 0.25, 12, 'both');
  tp.box(amber, 0, H + 0.9, 0, 0.7, 0.7, 0.7);
}

function scaffoldTower(d: DrumCtx, a: number, y0: number, y1: number): void {
  const { ctx } = d;
  const [x, z] = P(d, d.ro + 8, a);
  const tp = new Pose(ctx, x, y0, z, Math.atan2(Math.cos(a), Math.sin(a)));
  const steel = tp.surf('paintedSteel');
  const rust = tp.surf('rustSteel');
  const dark = tp.surf('darkConcrete');
  const amber = tp.emi('amber');
  const w = 5.2;
  const H = y1 - y0;
  const lev = 5.2;
  const nl = Math.max(2, Math.floor(H / lev));
  const ly = H / nl;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tp.box(steel, sx * w / 2, H / 2, sz * w / 2, 0.55, H, 0.55);
  for (let k = 0; k <= nl; k++) {
    const y = k * ly;
    for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) {
      tp.beam(steel, [ax * w / 2, y, az * w / 2], [bx * w / 2, y, bz * w / 2], 0.3);
    }
    if (k < nl) {
      const sgn = k % 2 ? 1 : -1;
      tp.beam(rust, [-w / 2, y, sgn * w / 2], [w / 2, y + ly, sgn * w / 2], 0.26);
      tp.beam(rust, [sgn * w / 2, y, -w / 2], [sgn * w / 2, y + ly, w / 2], 0.26);
    }
  }
  // zig-zag stair flight on the plateau-facing side with landings and a lift car cage
  for (let k = 0; k < nl; k++) {
    const y = k * ly;
    const dir = k % 2 ? 1 : -1;
    for (let st = 0; st < 8; st++) {
      const f = (st + 0.5) / 8;
      tp.box(dark, 0, y + f * ly, dir * (w * 0.5 + 0.9) + 0 * f, 2.1, 0.12, 0.9, 0, 0, 0);
    }
    tp.box(steel, 0, y + ly, 0, w * 0.9, 0.2, w * 0.9);
  }
  tp.box(rust, 0, H * 0.35, 0, 2.6, 3.4, 2.6);
  tp.box(amber, 0, H + 0.6, 0, 0.9, 0.9, 0.9);
}

// ───────────────────────────── shaft (open core) ─────────────────────────────

function shaft(d: DrumCtx): void {
  const { ctx, reg, n } = d;
  const S = IRONVALE_STRUCTURES.vortexSilo;
  const rows = 5;
  const top = DECK_Y;
  const bot = S.baseY;
  // inward-facing shaft wall
  const per = n / 4;
  for (let c = 0; c < 4; c++) {
    const cols = per + 1;
    const pts = new Float32Array(rows * cols * 3);
    for (let k = 0; k < rows; k++) {
      const y = bot + ((top - bot) * k) / (rows - 1);
      for (let j = 0; j < cols; j++) {
        const [x, z] = P(d, R_SHAFT, ((c * per + j) / n) * TAU);
        const o = (k * cols + j) * 3;
        pts[o] = x; pts[o + 1] = y; pts[o + 2] = z;
      }
    }
    const am = (((c + 0.5) * per) / n) * TAU;
    const [mx, mz] = P(d, R_SHAFT, am);
    facedGrid(ctx.kit.surface('concrete', mx, mz), rows, cols, pts, -Math.cos(am), 0, -Math.sin(am));
  }
  // cyan ring lights every 13 m and a glowing sump
  for (let y = bot + 10; y < top - 6; y += 22) {
    const rp = new Pose(ctx, d.cx, y, d.cz, 0, HALF_PI, 0);
    ringBand(ctx.kit.emissive('#00F0FF', 3.4, d.cx + R_SHAFT, d.cz), rp.m(0, 0, 0), { rIn: R_SHAFT - 1.2, rOut: R_SHAFT - 0.1, a0: 0, a1: TAU, z0: 0, z1: 0.6, seg: n / 2, skip: ['in', 'ends', 'back', 'out'] });
    ringBand(ctx.kit.surface('paintedSteel', d.cx + R_SHAFT, d.cz), rp.m(0, 0, 0), { rIn: R_SHAFT - 1.4, rOut: R_SHAFT - 0.05, a0: 0, a1: TAU, z0: 0.6, z1: 1.2, seg: n / 2, skip: ['in', 'ends', 'out', 'back'] });
  }
  const sump = new Float32Array(2 * (n + 1) * 3);
  for (let j = 0; j <= n; j++) {
    const [x0, z0] = P(d, 0.5, (j / n) * TAU);
    const [x1, z1] = P(d, R_SHAFT - 0.3, (j / n) * TAU);
    sump[j * 3] = x0; sump[j * 3 + 1] = bot + 1; sump[j * 3 + 2] = z0;
    sump[(n + 1 + j) * 3] = x1; sump[(n + 1 + j) * 3 + 1] = bot + 1; sump[(n + 1 + j) * 3 + 2] = z1;
  }
  facedGrid(ctx.kit.emissive('#00F0FF', 1.8, d.cx, d.cz), 2, n + 1, sump, 0, 1, 0);
  // two giant rotors on spindles
  for (const [y, rr, spd] of [[bot + (top - bot) * 0.34, 52, 0.55], [bot + (top - bot) * 0.68, 52, -0.42]] as const) {
    const rp = new Pose(ctx, d.cx, y, d.cz, 0, -HALF_PI, 0);
    reg.rotors.add(rp.m(0, 0, 0), rr, spd, d.rnd() * TAU);
    const hub = ctx.kit.surface('concrete', d.cx, d.cz, false);
    hub.cyl(new Pose(ctx, d.cx, y - 30, d.cz).m(0, 0, 0), 5, 5, 60, 12, 'both');
    ctx.lights.add({ x: d.cx, y: y + 6, z: d.cz, color: '#00f0ff', intensity: 1800, distance: 110 });
  }
  // vertical cyan light strips down the shaft wall, so no wall face is left unlit
  const strips = dens(ctx, 24, 12);
  for (let k = 0; k < strips; k++) {
    const a = ((k + 0.5) / strips) * TAU;
    const [sx, sz] = P(d, R_SHAFT - 0.3, a);
    const sp = new Pose(ctx, sx, bot + (top - bot) / 2, sz, Math.atan2(-Math.cos(a), -Math.sin(a)));
    sp.box(sp.emi('cyanSoft'), 0, 0, 0, 0.7, top - bot - 8, 0.16);
  }
  // oculus: a rotor turning just above the crown opening (the land fill closes the shaft below deck level), with a lit hub ring
  const orp = new Pose(ctx, d.cx, DECK_Y + 1.2, d.cz, 0, -HALF_PI, 0);
  reg.rotors.add(orp.m(0, 0, 0), R_SHAFT - 6, 0.35, d.rnd() * TAU);
  ctx.kit.surface('concrete', d.cx, d.cz, false).cyl(new Pose(ctx, d.cx, DECK_Y - 3, d.cz).m(0, 0, 0), 4.5, 4.5, 4.4, 14, 'both');
  ctx.lights.add({ x: d.cx, y: DECK_Y + 8, z: d.cz, color: '#00f0ff', intensity: 1600, distance: 120 });
  const spindle = ctx.kit.surface('paintedSteel', d.cx, d.cz);
  spindle.cyl(new Pose(ctx, d.cx, bot, d.cz).m(0, 0, 0), 2.6, 2.6, top - bot - 10, 10, 'both');
}

// ───────────────────────────── hall fascia sign ─────────────────────────────

function hallSign(d: DrumCtx): void {
  const { ctx } = d;
  const [na0, na1] = notchRange(d);
  if (na1 <= na0) return;
  const am = (na0 + na1) / 2;
  const text = 'VORTEX LIFT';
  const cell = 0.82;
  const rs = d.ro + 7.2; // stands proud of the fascia piers
  const y = 74;
  const adv = 6 * cell;
  // plate segments and lettering follow the drum: each glyph stands on its own radial pose
  for (let c = 0; c < text.length; c++) {
    const xc = (c - (text.length - 1) / 2) * adv;
    const a = am - xc / rs;
    const [x, z] = P(d, rs, a);
    const gp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
    gp.box(gp.surf('darkConcrete'), 0, y, -0.2, adv + 0.05, 7.6, 0.9);
    blockText(gp, gp.emi('cyan'), text[c]!, 0, y, 0.4, cell, 0.4);
  }
  for (const dy of [-4.3, 4.3]) {
    for (let k = 0; k <= 12; k++) {
      const a = am - ((k - 6) * adv * 0.92) / rs;
      const [x, z] = P(d, rs + 0.15, a);
      const gp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
      gp.box(gp.emi('cyanSoft'), 0, y + dy, 0.2, adv * 0.94, 0.28, 0.4);
    }
  }
  // blade brackets to the wall
  for (const k of [-4, -2, 0, 2, 4]) {
    const a = am - (k * adv) / rs;
    const [x, z] = P(d, rs, a);
    const gp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
    gp.beam(gp.surf('paintedSteel'), [0, y - 3.4, -(rs - d.ro) + 0.2], [0, y - 3.4, -0.2], 0.7);
    gp.beam(gp.surf('paintedSteel'), [0, y + 3.4, -(rs - d.ro) + 0.2], [0, y + 3.4, -0.2], 0.7);
  }
  for (const sx of [-1, 1]) {
    const a = am - (sx * (text.length * adv) / 2 + sx * 2.4) / rs;
    const [x, z] = P(d, rs, a);
    const gp = new Pose(ctx, x, 0, z, Math.atan2(Math.cos(a), Math.sin(a)));
    gp.box(gp.emi('amber'), 0, y, 0.3, 1.2, 1.2, 1.2);
  }
}
