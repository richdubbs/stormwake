/**
 * CALDERA ABYSS, MAGMA TUBE CAVERN (the drawn `cave` shell of layout.tunnels, SECTORS.magmaTubeCavern): the shell itself is the
 * generic terrain pass's (drawn with the course's basalt); this module is what lives in it.
 *
 *   - a ribbed roof: rings of basalt columns bent to the vault, and clusters of knobbly stalactites between them (never lower than
 *     19 m over the water: the cave's two drops are flown, not driven)
 *   - magma curtains: lava pouring down the wall from a crack in the dome in ragged strands, into a glowing spill among blocks
 *   - fissures: thin branching cracks glowing dully well under the water, a point light by every second one; the lit marker rows of
 *     markers.ts are the cave's edge lights
 *   - lava veins in the roof: thin branching cracks along the crown, so the dark above reads as a ceiling
 *   - the portals: a thick rim of columns round both mouths, glow spilling out, and a mist volume that does not move
 *   - the massif over the cave broken into column outcrops with lava lying between them
 *
 * Everything pulses on the registry's slow swells (flash.ts).
 */
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import type { TunnelShellInfo } from '../terrain/api';
import { footing } from './art/footing';
import { boulder, cluster, columnBetween, jointed, spike, talus } from './art/geo';
import { crack, LavaSet, type LavaRow } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute, inMouth } from './clear';
import { CAVERN_SHELL, PAL, site, siteScratch } from './common';
import { MARKER_SPACING, SWELLS, swellPulse } from './flash';
import { calderaFx } from './fxKit';

/** Number of outline points per cross-section (n + 1 are written). */
const N_OUT = 24;
const scratch = new Float32Array((N_OUT + 1) * 3);
const shellFrame = {} as TrackFrame;

/** Lowest point a stalactite may reach over the water (m): the drops are flown. */
export const STALACTITE_MIN_ABOVE_WATER = 19;

export interface CavernInfo { stalactites: number; curtains: number; fissures: number; veins: number; ribs: number; lowest: number }

let lastInfo: CavernInfo | null = null;
/** What the last build made (tests). */
export const cavernInfo = (): CavernInfo | null => lastInfo;

/** The point of the shell at (s, t) pulled `inward` metres toward the axis (t 0 = left foot, 1 = right foot). */
export function shellPoint(ctx: BuildContext, tun: TunnelShellInfo, s: number, t: number, inward: number): [number, number, number] {
  tun.outline(s, N_OUT, scratch);
  const k = Math.min(N_OUT - 1e-4, Math.max(0, t * N_OUT));
  const branch = tun.def.branch;
  const i = Math.floor(k);
  const f = k - i;
  let x = scratch[i * 3]! * (1 - f) + scratch[i * 3 + 3]! * f;
  let y = scratch[i * 3 + 1]! * (1 - f) + scratch[i * 3 + 4]! * f;
  let z = scratch[i * 3 + 2]! * (1 - f) + scratch[i * 3 + 5]! * f;
  if (inward !== 0) {
    const c = ctx.frame(branch, s, 0, 0, shellFrame);
    const dx = c.cx - x;
    const dy = c.cy + 9 - y;
    const dz = c.cz - z;
    const l = Math.hypot(dx, dy, dz) || 1;
    x += (dx / l) * inward; y += (dy / l) * inward; z += (dz / l) * inward;
  }
  return [x, y, z];
}

/** A ring of columns bent round the cross-section at s: a rib of the vault. */
export function rib(ctx: BuildContext, tun: TunnelShellInfo, s: number, rnd: () => number, thick = 1): void {
  const f = ctx.frame(tun.def.branch, s, 0, 0);
  const segs = 17;
  for (let k = 0; k < segs; k++) {
    const t0 = 0.035 + (0.93 * k) / segs;
    const t1 = 0.035 + (0.93 * (k + 1.12)) / segs;
    const a = shellPoint(ctx, tun, s + (rnd() - 0.5) * 1.6, t0, 0.3 + rnd() * 0.5);
    const b = shellPoint(ctx, tun, s + (rnd() - 0.5) * 1.6, t1, 0.3 + rnd() * 0.5);
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[2] + b[2]) / 2;
    if (blocksRoute(ctx, mx, (a[1] + b[1]) / 2, mz, 1)) continue;
    columnBetween(rock(ctx, 'basalt', mx, mz, f.cy, false), a[0], a[1], a[2], b[0], b[1], b[2], (0.8 + rnd() * 0.55) * thick, k, rnd() * 2);
  }
}

function stalactites(ctx: BuildContext, tun: TunnelShellInfo, rnd: () => number, info: CavernInfo): void {
  for (let s = CAVERN_SHELL.s0 + 6; s < CAVERN_SHELL.s1 - 4; s += 12) {
    const groups = rnd() < 0.4 ? 2 : 1;
    for (let g = 0; g < groups; g++) {
      const t = 0.26 + 0.48 * rnd();
      const n = ctx.quality === 'low' ? 1 : ctx.quality === 'medium' ? 2 : 2 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        const so = s + (rnd() - 0.5) * 5;
        const [x, y, z] = shellPoint(ctx, tun, so, t + (rnd() - 0.5) * 0.06, 0.15);
        const wy = siteScratch(ctx, so, 0, 0).cy;
        const len = Math.min((k === 0 ? 6 : 2) + rnd() * (k === 0 ? 7 : 5), y - (wy + STALACTITE_MIN_ABOVE_WATER));
        if (len < 1.4) continue;
        spike(rock(ctx, 'basalt', x, z, wy, false), x, y + 0.5, z, (k === 0 ? 1.15 : 0.55) + rnd() * 0.55, len, k + g, rnd() * 6, (rnd() - 0.5) * 0.14);
        info.stalactites++;
        info.lowest = Math.min(info.lowest, y + 0.5 - len - wy);
      }
    }
  }
}

/** The mouth at distance s: a thick rim of columns fanned round it and bundles standing at both feet. */
function portal(ctx: BuildContext, tun: TunnelShellInfo, s: number, dir: 1 | -1, set: LavaSet, rnd: () => number, info: CavernInfo): void {
  const f = { ...site(ctx, s, 0, 0) };
  const tx = (f.tx / (Math.hypot(f.tx, f.tz) || 1)) * dir;
  const tz = (f.tz / (Math.hypot(f.tx, f.tz) || 1)) * dir;
  for (const [out, count, len, r, along] of [[0.1, 30, 5.5, 1.05, 0], [1.6, 22, 9, 1.5, 1.6], [4.4, 16, 12, 2.0, 3.4]] as const) {
    for (let k = 0; k <= count; k++) {
      const t = 0.03 + (0.94 * (k + (out > 1 ? 0.5 : 0))) / count;
      if (t > 0.98) continue;
      const [x, y, z] = shellPoint(ctx, tun, s, t, -out);
      const c = { x: f.cx, y: f.cy + 9, z: f.cz };
      const dx = x - c.x;
      const dy = y - c.y;
      const dz = z - c.z;
      // each column leans only a little away from the mouth and stands mostly upright: a broken cliff cap, not a sunburst
      const r0 = Math.hypot(dx, dy, dz) || 1;
      const ux = (dx / r0) * 0.5;
      const uy = (dy / r0) * 0.5 + 0.85;
      const uz = (dz / r0) * 0.5;
      const l = Math.hypot(ux, uy, uz) || 1;
      const L = len * (0.45 + rnd() * 0.65);
      const ax = x + tx * (along + rnd() * 0.9);
      const az = z + tz * (along + rnd() * 0.9);
      // rooted a metre into the rim, so no column hangs off it
      const bx = ax + (ux / l) * L - tx * rnd() * 1.5;
      const by = y + (uy / l) * L;
      const bz = az + (uz / l) * L - tz * rnd() * 1.5;
      if (blocksRoute(ctx, ax, y, az, 1)) continue;
      columnBetween(rock(ctx, 'basalt', ax, az, f.cy, ctx.q.castShadow), ax - (ux / l) * 1.4, y - 1.4, az - (uz / l) * 1.4, bx, by, bz, r * (0.8 + rnd() * 0.4), k, rnd() * 2);
    }
  }
  if (dir === 1) jambPipes(ctx, s);
  // teeth under the lintel
  for (let k = 0; k < 9; k++) {
    const t = 0.24 + (0.52 * k) / 8;
    const [x, y, z] = shellPoint(ctx, tun, s + dir * 0.6, t, 0);
    const len = Math.min(3 + rnd() * 5, y - (f.cy + STALACTITE_MIN_ABOVE_WATER));
    if (len < 1.5) continue;
    spike(rock(ctx, 'basalt', x, z, f.cy), x, y + 0.6, z, 0.9 + rnd() * 0.8, len, k, rnd() * 6);
    info.stalactites++;
    info.lowest = Math.min(info.lowest, y + 0.6 - len - f.cy);
  }
  // bundles at the feet of the mouth, a lava seam running up each and a light spilling out
  for (const side of [-1, 1] as const) {
    const p = site(ctx, s - dir * 3, side * (f.halfWidth + 5.5), 0);
    const e = site(ctx, s - dir * 3, side * f.halfWidth, 0);
    if (!inMouth(s, side, 12) && !blocksRoute(ctx, p.x, e.y, p.z, 5)) {
      cluster(rock(ctx, 'basalt', p.x, p.z, e.y), p.x, e.y - 6, p.z, 4.6, 26 + rnd() * 8, rnd, { col: 1.15, taper: 0.35 });
      talus(rock(ctx, 'basalt', p.x, p.z, e.y), p.x - f.rx * side * 3.4, e.y - 0.4, p.z - f.rz * side * 3.4, 2.6, 6, 1.2, rnd);
    }
    ctx.lights.add({
      x: e.x + tx * -6, y: e.y + 8, z: e.z + tz * -6, color: PAL.magma, intensity: 800, distance: 60, volumetric: 0.5,
      pulse: swellPulse(SWELLS.underlight, side * 1.9 + s * 0.01),
    });
  }
  // glowing joints in the rim
  const veins = set.of('crack');
  for (const t0 of [0.18, 0.37, 0.66, 0.84]) {
    const rows: LavaRow[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = t0 + Math.sin(i * 1.9 + t0 * 40) * 0.012;
      const [x, y, z] = shellPoint(ctx, tun, s, t + (i % 2) * 0.006, -(0.2 + i * 0.85));
      const [x1, y1, z1] = shellPoint(ctx, tun, s, t + 0.016, -(0.2 + i * 0.85));
      rows.push({ x: x - tx * 1.15, y, z: z - tz * 1.15, sx: (x1 - x) * 0.55, sy: (y1 - y) * 0.55, sz: (z1 - z) * 0.55, along: i * 1.2 + t0 * 30, heat: 0.85 - i * 0.07 });
    }
    veins.ribbon(rows, 3, 2);
  }
}

/**
 * Organ pipes up the way in's left jamb. The geyser ledge's wall stops there with its outer face still a hundred metres tall, and its
 * cut end stood against the sky as one ruled line. Each pipe is rooted under the water, just outside the channel: [along the line,
 * outside the edge, radius, height over the water].
 */
const JAMB_PIPES: ReadonlyArray<readonly [ds: number, out: number, r: number, top: number]> = [
  [0.4, 1.9, 1.5, 84], [-1.1, 3.8, 1.9, 67], [1.9, 4.1, 1.8, 90], [-2.4, 2.6, 1.35, 43], [-3.8, 5.4, 1.7, 29], [0.9, 6.6, 2.1, 74],
];
/** Blocks on the pipes' water side, far over the boats: [along the line, outside the edge, centre height over the water, radius, half height]. */
const JAMB_KNOTS: ReadonlyArray<readonly [ds: number, out: number, y: number, r: number, h: number]> = [
  [-1.2, 0.5, 36, 2.1, 3.6], [-0.4, 0.1, 50, 1.7, 4.8], [0.1, 1.0, 59, 1.9, 2.8], [0, -0.3, 70, 1.8, 4.2], [0.6, 1.1, 80, 2.0, 3.0], [1.2, 0.2, 88, 2.2, 3.8],
];
function jambPipes(ctx: BuildContext, s: number): void {
  JAMB_PIPES.forEach(([ds, out, r, top], k) => {
    const f = site(ctx, s + ds, 0, 0);
    const p = site(ctx, s + ds, -(f.halfWidth + out), 0);
    if (blocksRoute(ctx, p.x, p.y, p.z, r)) return;
    jointed(rock(ctx, 'basalt', p.x, p.z, p.y, ctx.q.castShadow), p.x, p.y - 13, p.z, r, top + 13, k + 1, k * 1.7, top > 55 ? 4 : 2);
  });
  // blocks caught on the pipes at unlike heights, so the outline they cut against the sky steps in and out
  JAMB_KNOTS.forEach(([ds, out, y, r, h], k) => {
    const f = site(ctx, s + ds, 0, 0);
    const p = site(ctx, s + ds, -(f.halfWidth + out), 0);
    if (blocksRoute(ctx, p.x, p.y, p.z, r)) return;
    boulder(rock(ctx, 'basalt', p.x, p.z, p.y, ctx.q.castShadow), p.x, p.y + y, p.z, r, h, r * 0.9, k, k * 2.3, (k % 3 - 1) * 0.22);
  });
}

/** One magma curtain: lava from a crack high in the dome, down the wall in ragged strands, into a spill among blocks. */
function curtain(ctx: BuildContext, tun: TunnelShellInfo, sc: number, side: -1 | 1, width: number, set: LavaSet, rnd: () => number, phase: number): void {
  const top = 0.36;
  const strands: Array<[offset: number, half: number, inward: number, heat: number]> = [
    [0, width * 0.24, 0.55, 0.46], [-width * 0.36, width * 0.085, 0.75, 0.62], [width * 0.34, width * 0.11, 0.65, 0.54], [width * 0.1, width * 0.075, 1.05, 0.72],
  ];
  strands.forEach(([offset, half, inward, heat], n) => {
    const rows: LavaRow[] = [];
    let along = rnd() * 30;
    let prev: [number, number, number] | null = null;
    const reach = top * (n === 0 ? 1 : 0.72 + rnd() * 0.3);
    for (let r = 0; r <= 18; r++) {
      const k = r / 18;
      const tt = reach * (1 - k);
      const t = side < 0 ? tt : 1 - tt;
      const so = sc + offset * (0.35 + 0.65 * k) + Math.sin(k * 8 + n * 2.4 + phase) * half * 0.6;
      const p = shellPoint(ctx, tun, so, t, inward + Math.sin(k * 13 + n) * 0.18);
      const f = siteScratch(ctx, so, 0, 0);
      const l = Math.hypot(f.tx, f.tz) || 1;
      const w = half * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, k * 0.8 + 0.12))) * (1 + 0.28 * Math.sin(k * 21 + n * 3));
      if (prev) along += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
      prev = p;
      rows.push({ x: p[0], y: p[1] + (r === 18 ? 0.15 : 0), z: p[2], sx: (f.tx / l) * w, sy: 0, sz: (f.tz / l) * w, along, heat: heat - 0.08 * (1 - k) });
    }
    set.of('fall').ribbon(rows, 5, 3, 0.3);
  });
  // rock shoulders either side of the source and of the foot
  const f = { ...site(ctx, sc, 0, 0) };
  for (const sg of [-1, 1]) {
    const a = shellPoint(ctx, tun, sc + sg * width * 0.58, side < 0 ? top : 1 - top, 0.2);
    const b = shellPoint(ctx, tun, sc + sg * width * 0.5, side < 0 ? top - 0.07 : 1 - top + 0.07, 1.8);
    columnBetween(rock(ctx, 'basalt', a[0], a[2], f.cy, false), a[0], a[1], a[2], b[0], b[1], b[2], 1.35, sg > 0 ? 2 : 1, 0.4);
    const foot = site(ctx, sc + sg * width * 0.62, side * (f.halfWidth + 0.3), 0);
    talus(rock(ctx, 'basalt', foot.x, foot.z, foot.y, false), foot.x, foot.y - 0.2, foot.z, 2.2, 5, 1.25, rnd);
  }
  const foot = site(ctx, sc, side * (f.halfWidth - 0.9), 0);
  set.of('pool').pool(foot.x, foot.y + 0.24, foot.z, width * 0.42, 0.7, sc * 0.1, 0.45, Math.atan2(f.rx, f.rz));
  const lamp = site(ctx, sc, side * (f.halfWidth - 5), 0);
  ctx.lights.add({
    x: lamp.x, y: lamp.y + 6, z: lamp.z, color: PAL.magma, intensity: 780, distance: 50, volumetric: 0.5,
    pulse: swellPulse(SWELLS.lavaFall, phase),
  });
}

/** Thin branching cracks along the crown of the vault. */
function roofVeins(ctx: BuildContext, tun: TunnelShellInfo, set: LavaSet, rnd: () => number, info: CavernInfo): void {
  const b = set.of('crack');
  const vein = (s0: number, len: number, t0: number, width: number, heat: number, depth: number): void => {
    const steps = Math.max(4, Math.round(len / 2.4));
    const rows: LavaRow[] = [];
    let t = t0;
    let along = rnd() * 50;
    for (let i = 0; i <= steps; i++) {
      const s = Math.min(CAVERN_SHELL.s1 - 3, s0 + (len * i) / steps);
      t = Math.min(0.88, Math.max(0.12, t + (rnd() - 0.5) * 0.045));
      const w = width * (1 - 0.75 * (i / steps)) * (0.65 + rnd() * 0.7);
      const p = shellPoint(ctx, tun, s, t, 0.3);
      const q = shellPoint(ctx, tun, s, t + 0.02, 0.3);
      const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
      along += len / steps;
      rows.push({ x: p[0], y: p[1], z: p[2], sx: ((q[0] - p[0]) / l) * w, sy: ((q[1] - p[1]) / l) * w, sz: ((q[2] - p[2]) / l) * w, along, heat });
      if (depth === 0 && i > 1 && i < steps - 2 && rnd() < 0.24) vein(s, len * (0.18 + rnd() * 0.22), t + (rnd() < 0.5 ? -0.05 : 0.05), width * 0.55, heat * 0.85, 1);
    }
    b.ribbon(rows, 3, 2);
  };
  for (let s = CAVERN_SHELL.s0 + 18; s < CAVERN_SHELL.s1 - 30; s += 44) {
    vein(s + rnd() * 8, 26 + rnd() * 30, 0.32 + rnd() * 0.36, 0.42 + rnd() * 0.3, 0.88, 0);
    info.veins++;
  }
}

/** Column outcrops on the hill over the cave and lava lying between them. */
function massifTop(ctx: BuildContext, set: LavaSet, rnd: () => number): void {
  const lava = set.of('flow');
  for (let s = CAVERN_SHELL.s0 + 20; s < CAVERN_SHELL.s1 - 20; s += ctx.quality === 'low' ? 60 : 34) {
    for (let k = 0; k < 2; k++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const p = site(ctx, s + rnd() * 18, side * (8 + rnd() * 120), 0);
      const gy = ctx.ground.heightAt(p.x, p.z);
      if (gy < p.cy + 30 || blocksRoute(ctx, p.x, null, p.z, 12)) continue;
      // the hill must be there all round, or the outcrop would stand on a thin lip of ground with the sky under it
      let solid = true;
      for (let j = 0; j < 6; j++) {
        const h = ctx.ground.heightAt(p.x + Math.cos(j * 1.047) * 14, p.z + Math.sin(j * 1.047) * 14);
        if (!(h > gy - 11)) { solid = false; break; }
      }
      if (!solid) continue;
      const g = rock(ctx, 'basalt', p.x, p.z, -1000, false);
      cluster(g, p.x, gy - 5, p.z, 4 + rnd() * 6, 9 + rnd() * 16, rnd, { col: 2.4 + rnd() * 1.3, taper: 0.3, jitter: 0.45, squash: 0.7 + rnd() * 0.7, yaw: rnd() * 3 });
      talus(g, p.x, gy - 0.5, p.z, 12, 4, 2.6, rnd);
      if (rnd() < 0.3) {
        const q = { x: p.x + (rnd() - 0.5) * 26, z: p.z + (rnd() - 0.5) * 26 };
        lava.pool(q.x, ctx.ground.heightAt(q.x, q.z) + 0.7, q.z, 3 + rnd() * 6, 0.62, rnd() * 20, 0.5 + rnd(), rnd() * 3, 12, 2);
      }
    }
  }
}

export const cavernModule: SceneryModule = (ctx) => {
  calderaFx(ctx);
  const tun = ctx.terrain.tunnels.find((t) => t.def.kind === 'cave' && t.def.branch === 0);
  if (!tun) { lastInfo = null; return; }
  const info: CavernInfo = { stalactites: 0, curtains: 0, fissures: 0, veins: 0, ribs: 0, lowest: Infinity };
  const s0 = CAVERN_SHELL.s0;
  const s1 = CAVERN_SHELL.s1;
  const rnd = ctx.rng('cavern');
  const set = new LavaSet(ctx, 'cavern');

  for (let s = s0 + 17; s < s1 - 10; s += ctx.quality === 'low' ? 60 : ctx.quality === 'medium' ? 44 : 31) { rib(ctx, tun, s, rnd); info.ribs++; }
  stalactites(ctx, tun, rnd, info);
  portal(ctx, tun, s0 + 1, 1, set, rnd, info);
  portal(ctx, tun, s1 - 1, -1, set, rnd, info);
  const mouth = site(ctx, s0 + 4, 0, 0);
  ctx.mist.push({ x: mouth.x, y: mouth.y, z: mouth.z, radius: 26, height: 20, density: 0.3 });

  // ───────── magma curtains ─────────
  const curtainEvery = (s1 - s0) / 11;
  for (let c = 0; c < 10; c++) {
    const sc = s0 + curtainEvery * (c + 0.7);
    curtain(ctx, tun, sc, c % 2 === 0 ? -1 : 1, 9 + rnd() * 5, set, rnd, c * 1.9);
    info.curtains++;
  }

  // ───────── fissures under the water ─────────
  const cracks = set.of('crack');
  for (let s = s0 + 10; s < s1 - 6; s += MARKER_SPACING.fissure) {
    const f = { ...siteScratch(ctx, s, 0, 0) };
    const u = (rnd() * 2 - 1) * f.halfWidth * 0.7;
    const p = site(ctx, s, u, 0);
    const heading = Math.atan2(f.tz, f.tx) + (rnd() - 0.5) * 1.5;
    const y = p.y - 1.5;
    // (negative heat: under water, art/lava.ts draws it in the colours that survive the way up)
    crack(cracks, p.x, p.z, () => y, rnd, { width: 0.5, length: 9 + rnd() * 9, heading, heat: -0.62, branches: 3 });
    // a light on every second fissure, just over the water: the glow lights the walls and the hulls from below (strong enough
    // that a boat stands out from the dark water of the cavern)
    if (info.fissures % 2 === 0) {
      ctx.lights.add({
        x: p.x, y: p.y + 2.1, z: p.z, color: PAL.magma, intensity: 590, distance: 36, volumetric: info.fissures % 4 === 0 ? 0.35 : 0,
        pulse: swellPulse(SWELLS.fissure, info.fissures * 1.1),
      });
    }
    info.fissures++;
  }

  // broken rock along the foot of both walls: the bends of the cave meet the water in heaps and stumps
  for (const side of [-1, 1] as const) footing(ctx, 0, s0 + 22, s1 - 18, side, ctx.rng(`cavern:footing:${side}`));

  roofVeins(ctx, tun, set, rnd, info);
  massifTop(ctx, set, rnd);
  set.flush();
  lastInfo = info;
};
