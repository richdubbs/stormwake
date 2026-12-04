/**
 * The cove sprint (main s 3800 - 4152): anchored spectator yachts (sail yachts, motor cruisers, a two-masted schooner,
 * a ferry), floating spectator docks with covered grandstands, jumbotron / scoreboard towers with searchlights,
 * sponsor banners (fx.clothBatch), anchor-buoy masts with pennant lines leading to the finish, cheering crowds
 * (one instanced draw, GPU animated), the cliff amphitheatre of villas on the left and tiny distant yachts on the bay.
 * Everything stays OUTSIDE the channel (|u| > halfWidth + margin); the finish gantry and strobe hoops belong to
 * dynamic/startGantry.ts.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { ClothPlacement } from '../kit/fx';
import { createTrackSample } from '../../../core/types';
import type { BuildContext } from '../kit/types';
import { crowdGeometry, crowdMaterial, screenMaterial } from './plungeFx';
import { ferry, motorCruiser, sailYacht, schooner, tinyYacht, type Slot } from './plungeBoats';
import { villa } from './plungeCanalDress';
import { dressSlope, onShelf, paintedHouse, slopePlot } from './plungeSlope';
import {
  edgeX, edgeZ, groundMax, HALF_PI, instancedFx, LF, stationAt, TAU,
  type Sector, type Stn,
} from './plungeKit';

type Rnd = () => number;

const COVE_S0 = 3835;
const COVE_S1 = 4138;

interface Berth { x: number; z: number; r: number }

const CLOTH_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['#17c4e0', '#ffc83a'], ['#ff5a3c', '#ffffff'], ['#1b4fd8', '#f4f6f8'], ['#10b981', '#ffd166'], ['#ffc83a', '#0b2540'],
];

export function buildCove(sec: Sector): void {
  const { ctx, owner } = sec;
  const rnd = ctx.rng('plunge:cove');
  const crowd: Slot[] = [];
  const cloth: ClothPlacement[] = [];
  const tmp = createTrackSample();
  const placed: Berth[] = [];

  // ── helpers ──
  /** Is the water around (x, z) deep enough for a hull of radius r, and clear of the channel by at least `margin`? */
  const clearWater = (x: number, z: number, r: number, margin: number): boolean => {
    const deep = (px: number, pz: number): boolean => {
      const g = ctx.ground.heightAt(px, pz);
      return g < -900 || g < -2.5;
    };
    if (!deep(x, z) || !deep(x + r, z) || !deep(x - r, z) || !deep(x, z + r) || !deep(x, z - r)) return false;
    ctx.spline.project(x, 0, z, null, tmp);
    return tmp.branch === 0 && Math.abs(tmp.u) - tmp.halfWidth >= margin + r * 0.5;
  };
  const berth = (sLo: number, sHi: number, side: 1 | -1, outLo: number, outHi: number, r: number): { x: number; z: number; st: Stn } | null => {
    for (let a = 0; a < 60; a++) {
      const st = stationAt(ctx, sLo + rnd() * (sHi - sLo));
      const out = outLo + rnd() * (outHi - outLo);
      const x = edgeX(st, side, out);
      const z = edgeZ(st, side, out);
      if (!clearWater(x, z, r, 4)) continue;
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 4)) continue;
      placed.push({ x, z, r });
      return { x, z, st };
    }
    return null;
  };

  // ── 1. anchored spectator yachts (right/starboard anchorage + a few on the left) ──
  const wind = 0.5; // anchored boats weathervane into the same breeze
  const spec: Array<{ kind: 'sail' | 'motor' | 'schooner' | 'ferry'; L: number; side: 1 | -1; sLo: number; sHi: number }> = [
    { kind: 'ferry', L: 36, side: 1, sLo: 3990, sHi: 4060 },
    { kind: 'schooner', L: 30, side: 1, sLo: 3880, sHi: 3960 },
    { kind: 'motor', L: 20, side: 1, sLo: 3930, sHi: 4010 },
    { kind: 'motor', L: 16, side: -1, sLo: 3990, sHi: 4080 },
    { kind: 'motor', L: 14, side: 1, sLo: 4060, sHi: 4130 },
  ];
  const nSail = Math.max(4, Math.round(10 * ctx.q.density));
  for (let i = 0; i < nSail; i++) {
    spec.push({ kind: 'sail', L: 9 + rnd() * 6, side: rnd() < 0.72 ? 1 : -1, sLo: COVE_S0 + 20, sHi: COVE_S1 - 10 });
  }
  for (const sp of spec) {
    const r = sp.L * 0.5;
    const b = berth(sp.sLo, sp.sHi, sp.side, 9 + r * 0.25, 52, r);
    if (!b) continue;
    const yaw = wind + (rnd() - 0.5) * 0.5;
    const slots = sp.kind === 'sail' ? sailYacht(ctx, b.x, 0, b.z, yaw, sp.L, rnd)
      : sp.kind === 'motor' ? motorCruiser(ctx, b.x, 0, b.z, yaw, sp.L, rnd)
        : sp.kind === 'schooner' ? schooner(ctx, b.x, 0, b.z, yaw, sp.L, rnd)
          : ferry(ctx, b.x, 0, b.z, yaw, sp.L, rnd);
    for (const sl of slots) crowd.push(sl);
    // sponsor banner draped over the rail of the big boats
    if (sp.kind !== 'sail') {
      const pair = CLOTH_PAIRS[Math.floor(rnd() * CLOTH_PAIRS.length)]!;
      const lf = new LF(b.x, 0, b.z, yaw);
      const p = lf.p(sp.L * 0.2 * (rnd() < 0.5 ? -1 : 1), sp.kind === 'ferry' ? 3.2 : 1.9, sp.kind === 'ferry' ? 4.5 : 2.2);
      cloth.push({ x: p.x, y: p.y, z: p.z, yaw: yaw + HALF_PI, width: sp.L * 0.22, height: 1.3, colorA: pair[0], colorB: pair[1], stripes: 5, flutter: 0.7 });
    }
  }

  // ── 2. floating spectator docks with grandstands + jumbotron towers ──
  const towers: Array<{ x: number; y: number; z: number; yaw: number; side: 1 | -1 }> = [];
  const docks: Array<{ s: number; side: 1 | -1; out: number; len: number }> = [
    { s: 3925, side: 1, out: 4, len: 30 }, { s: 4082, side: 1, out: 4, len: 30 }, { s: 4030, side: -1, out: 4, len: 28 },
  ];
  for (const d of docks) {
    const t = dock(sec, d.s, d.side, d.out, d.len, rnd, crowd, cloth);
    if (t) towers.push(t);
  }

  // ── 3. jumbotron tower hardware (instanced screens + searchlights) ──
  towerSet(sec, towers, rnd);

  // ── 4. anchor-buoy masts, pennant lines, banners ──
  masts(sec, rnd, cloth);

  // ── 5. amphitheatre of villas on the left slope ──
  amphitheatre(sec, rnd, crowd);

  // ── 6. tiny distant yachts on the bay ──
  distantYachts(sec, rnd, tmp);

  // ── 7. cloth + crowd draws ──
  if (cloth.length > 0) owner.obj(ctx.fx.clothBatch(cloth), ctx.root);
  crowdMesh(sec, crowd, rnd);
}

// ───────────────────────────── floating dock + grandstand ─────────────────────────────

function dock(
  sec: Sector, s: number, side: 1 | -1, out: number, len: number, rnd: Rnd, crowd: Slot[], cloth: ClothPlacement[],
): { x: number; y: number; z: number; yaw: number; side: 1 | -1 } | null {
  const { ctx } = sec;
  const st = stationAt(ctx, s);
  const W = 7.4;
  const cu = out + W / 2 + 1;
  const x = edgeX(st, side, cu);
  const z = edgeZ(st, side, cu);
  // depth check along the dock
  for (const k of [-0.5, 0, 0.5]) {
    const g = ctx.ground.heightAt(x + st.tx * len * k, z + st.tz * len * k);
    if (g > -2) return null;
  }
  // local frame: X toward the OUTSIDE of the channel for the right side (so the channel is at -X); the left is mirrored
  const lf = new LF(x, 0, z, side > 0 ? st.yaw : st.yaw + Math.PI);
  const timber = ctx.kit.surface('timber', x, z);
  const brz = ctx.kit.surface('bronze', x, z);
  const steel = ctx.kit.surface('darkConcrete', x, z);
  const canvas = ctx.kit.surface('canvasCyan', x, z);
  const lime = ctx.kit.surface('limestone', x, z);
  // pontoons (white drums), deck, fenders, bollards, mooring posts
  for (const sx of [-2.5, 2.5]) timber.cyl(lf.m(sx, -0.35, -len / 2, 1, 1, 1, 0, HALF_PI), 0.62, 0.62, len, 8, 'both');
  timber.box(lf.m(0, 0.62, 0, W, 0.28, len));
  steel.box(lf.m(-W / 2 - 0.02, 0.5, 0, 0.12, 0.5, len + 0.2));
  const nb = Math.max(4, Math.round(len / 5));
  for (let i = 0; i <= nb; i++) {
    const bz = -len / 2 + (len * i) / nb;
    brz.cyl(lf.m(-W / 2 + 0.3, 0.76, bz), 0.16, 0.13, 0.4, 6, 'both');
    steel.box(lf.m(-W / 2 - 0.1, 0.55, bz, 0.2, 0.32, 0.5));
  }
  // grandstand: stepped rows rising away from the channel, canopy on posts
  const rows = 6;
  const gl = len * 0.78;
  const prof: number[] = [-W / 2 + 1.3, 0.1];
  for (let i = 0; i < rows; i++) {
    prof.push(-W / 2 + 1.3 + i * 0.95, 0.12 + (i + 1) * 0.5, -W / 2 + 1.3 + (i + 1) * 0.95, 0.12 + (i + 1) * 0.5);
  }
  prof.push(-W / 2 + 1.3 + rows * 0.95, 0.1);
  timber.prism(lf.m(0, 0.76, 0), prof, gl);
  lime.box(lf.m(-W / 2 + 1.0, 1.1, 0, 0.12, 0.9, gl));
  // canopy: four posts + a sloped canvas roof + valance, banners on the front
  const roofY = 0.76 + 5.2;
  for (const px of [-W / 2 + 1.0, W / 2 - 0.5]) {
    for (const pz of [-gl / 2 + 0.3, 0, gl / 2 - 0.3]) brz.cyl(lf.m(px, 0.76, pz), 0.1, 0.1, px < 0 ? 4.0 : roofY - 0.76 + 0.6, 6, 'both');
  }
  canvas.box(lf.m(0.6, roofY - 0.5, 0, W - 0.2, 0.12, gl + 0.8, 0, 0, 0.22));
  canvas.box(lf.m(-W / 2 + 1.0, roofY - 1.55, 0, 0.1, 0.55, gl + 0.8));
  // railing + banners along the channel side
  const nr = 7;
  for (let i = 0; i <= nr; i++) steel.box(lf.m(-W / 2 + 0.25, 1.22, -len / 2 + (len * i) / nr, 0.08, 0.9, 0.08));
  steel.box(lf.m(-W / 2 + 0.25, 1.68, 0, 0.1, 0.07, len));
  const banners = 2;
  for (let i = 0; i < banners; i++) {
    const pair = CLOTH_PAIRS[(i + Math.floor(rnd() * 3)) % CLOTH_PAIRS.length]!;
    const p = lf.p(-W / 2 - 0.05, 1.7, -len / 2 + (len * (i + 0.5)) / banners);
    cloth.push({ x: p.x, y: p.y, z: p.z, yaw: st.yaw + (side > 0 ? HALF_PI : -HALF_PI), width: len / banners - 0.8, height: 1.15, colorA: pair[0], colorB: pair[1], stripes: 6, flutter: 0.8 });
  }
  // spectators on the rows and on the apron
  for (let r = 0; r < rows; r++) {
    const y = 0.76 + 0.12 + (r + 1) * 0.5;
    const xr = -W / 2 + 1.3 + (r + 0.5) * 0.95;
    const n = Math.floor(gl / 0.65);
    for (let i = 0; i < n; i++) {
      if (rnd() < 0.72) continue;
      const p = lf.p(xr + (rnd() - 0.5) * 0.3, y, -gl / 2 + (i + rnd() * 0.6) * 0.65);
      crowd.push({ x: p.x, y: p.y, z: p.z, yaw: st.yaw + (side > 0 ? -HALF_PI : HALF_PI) + (rnd() - 0.5) * 0.9 });
    }
  }
  // tower stands at the downstream end of the dock
  const tp = lf.p(0, 0.76, len / 2 - 1.8);
  return { x: tp.x, y: tp.y, z: tp.z, yaw: st.yaw, side };
}

// ───────────────────────────── jumbotron towers ─────────────────────────────

function towerSet(sec: Sector, towers: Array<{ x: number; y: number; z: number; yaw: number; side: 1 | -1 }>, rnd: Rnd): void {
  const { ctx, owner } = sec;
  if (towers.length === 0) return;
  const H = 26;
  const screens: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const beams: Array<{ x: number; y: number; z: number; yaw: number; pitch: number; roll: number }> = [];
  for (const t of towers) {
    const lf = new LF(t.x, t.y, t.z, t.yaw);
    const steel = ctx.kit.surface('darkConcrete', t.x, t.z);
    const metal = ctx.kit.surface('bronze', t.x, t.z);
    const legs: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const sections = 4;
    for (let k = 0; k < sections; k++) {
      const y0 = (H * k) / sections;
      const y1 = (H * (k + 1)) / sections;
      const w0 = 1.9 - (k * 0.32);
      const w1 = 1.9 - ((k + 1) * 0.32);
      legs.forEach(([sx, sz], i) => {
        strutBox(steel, lf, [sx * w0, y0, sz * w0], [sx * w1, y1, sz * w1], 0.16);
        const [nx, nz] = legs[(i + 1) % 4]!;
        strutBox(steel, lf, [sx * w0, y0, sz * w0], [nx * w1, y1, nz * w1], 0.07);
        strutBox(steel, lf, [sx * w1, y1, sz * w1], [nx * w1, y1, nz * w1], 0.09);
      });
    }
    // service platform + the screen frame on top
    steel.box(lf.m(0, H * 0.5, 0, 3.0, 0.14, 3.0));
    const topY = H + 3.8;
    steel.box(lf.m(0, topY, 0.0, 13.8, 7.6, 0.9));
    metal.box(lf.m(0, topY - 4.1, 0, 14.2, 0.35, 1.2));
    metal.box(lf.m(0, topY + 4.1, 0, 14.2, 0.35, 1.2));
    for (const sx of [-1, 1]) steel.box(lf.m(sx * 5.6, H + 0.5, 0, 0.7, 1.6, 0.7));
    // the screen faces the channel (plane normal +Z): a quarter turn off the dock frame
    const sc = lf.p(0, topY, t.side > 0 ? -0.5 : -0.5);
    screens.push({ x: sc.x, y: sc.y, z: sc.z, yaw: t.yaw + (t.side > 0 ? -HALF_PI : HALF_PI) });
    // searchlight housings on both top corners; only one beam per tower (instanced fx cone)
    for (const sx of [-1, 1]) {
      const bp = lf.p(sx * 6.2, topY + 4.6, 0);
      if (sx > 0) beams.push({ x: bp.x, y: bp.y, z: bp.z, yaw: t.yaw, pitch: (rnd() - 0.5) * 0.5, roll: -t.side * (0.2 + rnd() * 0.25) });
      metal.cyl(lf.m(sx * 6.2, topY + 4.35, 0, 1, 1, 1), 0.34, 0.45, 0.5, 8, 'both');
    }
    ctx.lights.add({ x: sc.x, y: sc.y, z: sc.z, color: '#9fe8ff', intensity: 260, distance: 90 });
  }
  // instanced screens (one draw): uv 0..1 plane with the animated TSL panel
  const sm = owner.mat(screenMaterial(ctx.fx.time, 0));
  const plane = owner.geo(new THREE.PlaneGeometry(1, 1));
  const sMesh = new THREE.InstancedMesh(plane, sm, screens.length);
  sMesh.name = 'plunge:screens';
  const m4 = new THREE.Matrix4();
  screens.forEach((s, i) => { xf(s.x, s.y, s.z, 12.6, 6.6, 1, s.yaw, 0, 0, m4); sMesh.setMatrixAt(i, m4); });
  sMesh.instanceMatrix.needsUpdate = true;
  sMesh.castShadow = false;
  sMesh.receiveShadow = false;
  sMesh.computeBoundingSphere();
  owner.obj(sMesh, ctx.root);
  // searchlight beams (fx beam class, instanced)
  const beamSrc = ctx.fx.beam({ radiusBottom: 0.7, radiusTop: 5.5, height: 80, color: '#cfeeff', intensity: 0.55, flicker: 0.05 });
  instancedFx(owner, ctx.root, beamSrc, beams.map((b) => ({ x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch, roll: b.roll })), 'plunge:searchlights');
}

function strutBox(g: ReturnType<BuildContext['kit']['surface']>, lf: LF, a: [number, number, number], b: [number, number, number], t: number): void {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.asin(dy / len);
  g.box(lf.m((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, t, t, len, yaw, pitch, 0));
}

// ───────────────────────────── masts, bunting and banners ─────────────────────────────

function masts(sec: Sector, rnd: Rnd, cloth: ClothPlacement[]): void {
  const { ctx } = sec;
  const sList = [3955, 3998, 4040, 4082, 4116];
  const tops: Record<number, Array<{ x: number; y: number; z: number }>> = { [-1]: [], 1: [] };
  const H = 15;
  for (const side of [-1, 1] as const) {
    for (const s of sList) {
      const st = stationAt(ctx, s);
      const x = edgeX(st, side, 4.5);
      const z = edgeZ(st, side, 4.5);
      const g = ctx.ground.heightAt(x, z);
      if (g > -1.5 && g > -900) continue; // not over water
      const buoy = ctx.kit.surface('yachtWhite', x, z);
      const mast = ctx.kit.surface('bronze', x, z);
      const hazard = ctx.kit.surface('canvasCyan', x, z);
      buoy.cyl(xf(x, -1.2, z), 1.25, 1.0, 2.5, 10, 'both');
      hazard.cyl(xf(x, 0.55, z), 1.07, 1.0, 0.5, 10, 'none');
      mast.cyl(xf(x, 1.2, z), 0.2, 0.1, H, 6, 'both');
      ctx.kit.emissive('#ffd98a', 3.0, x, z).sphere(xf(x, 1.2 + H + 0.2, z, 0.3), 6, 4);
      tops[side]!.push({ x, y: 1.2 + H, z });
      if (rnd() < 0.15) {
        const pair = CLOTH_PAIRS[Math.floor(rnd() * CLOTH_PAIRS.length)]!;
        cloth.push({ x, y: 1.2 + H - 0.4, z, yaw: st.yaw + (side > 0 ? HALF_PI : -HALF_PI) + Math.PI, width: 1.4, height: 5.2, colorA: pair[0], colorB: pair[1], stripes: 4, flutter: 1.3 });
      }
    }
  }
  // pennant lines along both sides and across the water at two stations
  const blue = ctx.kit.surface('canvasCyan', tops[1]![0]?.x ?? 0, tops[1]![0]?.z ?? 0);
  const white = ctx.kit.surface('yachtWhite', tops[1]![0]?.x ?? 0, tops[1]![0]?.z ?? 0);
  for (const side of [-1, 1] as const) {
    const t = tops[side]!;
    for (let i = 0; i + 1 < t.length; i++) bunting(blue, white, t[i]!, t[i + 1]!, 1.4, 1.5);
  }
  const l = tops[-1]!;
  const r = tops[1]!;
  for (const i of [2, 3]) {
    if (l[i] && r[i]) bunting(blue, white, l[i]!, r[i]!, 5.5, 1.7);
  }
}

const _bp = new Float32Array(12);
function bunting(
  a: ReturnType<BuildContext['kit']['surface']>, b: ReturnType<BuildContext['kit']['surface']>,
  p0: { x: number; y: number; z: number }, p1: { x: number; y: number; z: number }, sag: number, spacing: number,
): void {
  const dx = p1.x - p0.x; const dy = p1.y - p0.y; const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dy, dz);
  const n = Math.max(3, Math.floor(len / spacing));
  const sx = dx / len; const sy = dy / len; const sz = dz / len;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const px = p0.x + dx * t;
    const py = p0.y + dy * t - sag * 4 * t * (1 - t);
    const pz = p0.z + dz * t;
    const w = 0.55;
    const h = 0.95;
    // pennant triangle hanging from the line: (p - w*dir, p + w*dir, p + (0,-h,0)) as a degenerate quad, both faces
    _bp[0] = px - sx * w; _bp[1] = py - sy * w; _bp[2] = pz - sz * w;
    _bp[3] = px + sx * w; _bp[4] = py + sy * w; _bp[5] = pz + sz * w;
    _bp[6] = px; _bp[7] = py - h; _bp[8] = pz;
    _bp[9] = px; _bp[10] = py - h; _bp[11] = pz;
    const g = i % 2 === 0 ? a : b;
    g.grid(2, 2, _bp, {});
    g.grid(2, 2, _bp, { flip: true });
  }
}

// ───────────────────────────── cliff amphitheatre of villas ─────────────────────────────

/** True when the ground falls away more than a terrace can reach under any corner of the footprint. */
function overhangs(ctx: BuildContext, x: number, y: number, z: number, yaw: number, hx: number, hz: number, drop: number): boolean {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1]] as const) {
    const lx = i * hx;
    const lz = j * hz;
    if (ctx.ground.heightAt(x + lx * c + lz * s, z - lx * s + lz * c) < y - drop) return true;
  }
  return false;
}

function amphitheatre(sec: Sector, rnd: Rnd, crowd: Slot[]): void {
  const { ctx } = sec;
  // the higher presets get the painted village; lower ones keep the plain houses (no extra chunks for them)
  const painted = ctx.q.density >= 0.75;
  const target = Math.round((painted ? 15 : ctx.q.density < 0.6 ? 13 : 17) * ctx.q.density);
  const at = painted ? slopePlot(ctx) : null;
  const placed: Array<{ x: number; z: number }> = [];
  let n = 0;
  for (let attempt = 0; attempt < target * (painted ? 220 : 60) && n < target; attempt++) {
    const s = 3850 + rnd() * 300;
    const st = stationAt(ctx, s > 4150 ? 4150 : s);
    const du = 22 + rnd() * 150;
    const x = edgeX(st, -1, du);
    const z = edgeZ(st, -1, du);
    const g = ctx.ground.heightAt(x, z);
    if (g < 2 || g > 48) continue;
    // reasonably flat footprint
    if (groundMax(ctx, x, z, 5) - g > 3) continue;
    if (Math.abs(ctx.ground.heightAt(x + 5, z + 5) - g) > 3) continue;
    if (fbm3(x * 0.04, 6.1, z * 0.04, 2) < (painted ? 0.3 : 0.38)) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < (painted ? 12.5 : 14))) continue;
    const tx = st.x - x;
    const tz = st.z - z;
    const yaw = Math.atan2(-tx, -tz) + (rnd() - 0.5) * 0.35;
    const big = rnd() < 0.2;
    const w = big ? 10 + rnd() * 3.5 : 4.8 + rnd() * 4.2;
    const d = big ? 7.5 : 5 + rnd() * 2.5;
    const h = 3.2 + rnd() * (big ? 3.4 : 2.2);
    // never on a lip: the terrace must find ground under all of its corners
    if (overhangs(ctx, x, g, z, yaw, w / 2 + 3.4, d / 2 + 2.4, painted ? 4.5 : 7)) continue;
    if (onShelf(s, du) || onShelf(s, du - 7)) continue; // nor with the terrace reaching back over it
    placed.push({ x, z });
    if (at) paintedHouse(at, x, g, z, yaw + (rnd() - 0.5) * 0.4, w, d, h, rnd);
    else villa(ctx, x, g, z, yaw, w, d, h, rnd);
    // a few figures on the terraces
    for (let k = 0; k < 2; k++) {
      if (rnd() < 0.5) continue;
      const a = rnd() * TAU;
      crowd.push({ x: x + Math.cos(a) * 3.8, y: g + 0.8, z: z + Math.sin(a) * 3.8, yaw: yaw + Math.PI });
    }
    n++;
  }
  dressSlope(sec, placed);
  if (painted) return;
  // cypresses between the villas
  const prof = [0, 0, 0.55, 0.1, 0.68, 1.6, 0.52, 3.4, 0.22, 5.0, 0, 6.0];
  const trees = Math.round(20 * ctx.q.density);
  let t = 0;
  for (let attempt = 0; attempt < trees * 20 && t < trees; attempt++) {
    const st = stationAt(ctx, 3850 + rnd() * 295);
    const du = 24 + rnd() * 130;
    const px = edgeX(st, -1, du);
    const pz = edgeZ(st, -1, du);
    const g = ctx.ground.heightAt(px, pz);
    if (g < 2 || g > 55 || groundMax(ctx, px, pz, 1.4) - g > 1.2) continue;
    if (fbm3(px * 0.06, 2.9, pz * 0.06, 2) < 0.45) continue;
    const h = 0.8 + rnd() * 0.9;
    ctx.kit.surface('foliage', px, pz).lathe(xf(px, g - 0.1, pz, h, h * (1 + rnd() * 0.6), h, rnd() * TAU), prof, ctx.q.detail > 0.8 ? 6 : 5);
    t++;
  }
}

// ───────────────────────────── tiny distant yachts ─────────────────────────────

function distantYachts(sec: Sector, rnd: Rnd, tmp: ReturnType<typeof createTrackSample>): void {
  const { ctx } = sec;
  const want = Math.round(24 * ctx.q.density);
  let n = 0;
  for (let attempt = 0; attempt < want * 60 && n < want; attempt++) {
    // the bay east and west of the cove and the sea beyond the plunge cliffs
    const x = -160 + rnd() * 560;
    const z = -150 + rnd() * 700;
    const g = ctx.ground.heightAt(x, z);
    if (g > -4 && g > -900) continue;
    if (g < -900 && attempt % 3 !== 0) continue; // no terrain at all: only keep a few so the debug scene is not flooded
    ctx.spline.project(x, 0, z, null, tmp);
    if (Math.abs(tmp.u) - tmp.halfWidth < 22 && tmp.y < 10) continue;
    if (tmp.y > 10 && Math.hypot(tmp.cx - x, tmp.cz - z) < 120) continue;
    if (fbm3(x * 0.01, 1.7, z * 0.01, 2) < 0.4) continue;
    tinyYacht(ctx, x, 0, z, 0.5 + (rnd() - 0.5) * 1.2, 6 + rnd() * 7, rnd() < 0.55);
    n++;
  }
}

// ───────────────────────────── instanced crowd ─────────────────────────────

function crowdMesh(sec: Sector, slots: Slot[], rnd: Rnd): void {
  const { ctx, owner } = sec;
  if (slots.length === 0) return;
  const keep = slots.filter(() => rnd() < Math.max(0.3, ctx.q.density * 0.55));
  const mesh = new THREE.InstancedMesh(owner.geo(crowdGeometry()), owner.mat(crowdMaterial(ctx.fx.time)), keep.length);
  mesh.name = 'plunge:crowd';
  const palette = ['#ffffff', '#17c4e0', '#ffc83a', '#ff5a3c', '#1b4fd8', '#f4f6f8', '#10b981', '#e84a8a'].map((c) => new THREE.Color(c));
  const m4 = new THREE.Matrix4();
  keep.forEach((sl, i) => {
    const k = 0.85 + rnd() * 0.3;
    xf(sl.x, sl.y, sl.z, k, k, k, sl.yaw, 0, 0, m4);
    mesh.setMatrixAt(i, m4);
    mesh.setColorAt(i, palette[Math.floor(rnd() * palette.length)]!);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.computeBoundingSphere();
  owner.obj(mesh, ctx.root);
}
