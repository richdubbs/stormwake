/**
 * The crest and the 45 m stepped plunge (main s 3563 - 3800): five 9 m drops following the spline surface.
 *
 *  - one lofted whitewater sheet that hugs the real water surface (fx waterfall material, custom geometry with the
 *    fx attribute layout), foam strips at every lip and base, submerged chamfered stone sills at the lips,
 *    squat masonry buttress piers at each lip on both cheeks, flanking pylons and banners at the crest,
 *    side cascades that follow the ledges of the cliff cheeks, moss boulders on the ledges, rainbows, mist.
 */
import * as THREE from 'three/webgpu';
import type { ClothPlacement } from '../kit/fx';
import type { BuildContext } from '../kit/types';
import { foamRibbonMaterial } from './plungeFx';
import {
  blob, edgeX, edgeY, edgeZ, groundMax, HALF_PI, LF, MAIN, stationAt, TAU,
  type Sector, type Stn,
} from './plungeKit';

export interface DropInfo { sTop: number; sBot: number; yTop: number; yBot: number }

export const PLUNGE_S0 = 3563;
export const PLUNGE_S1 = 3800;

/** The five (or however many) drops of the main line between the crest and the pool, from the spline itself. */
export function findDrops(ctx: BuildContext): DropInfo[] {
  const out: DropInfo[] = [];
  let inDrop = false;
  let start = 0;
  let yStart = 0;
  for (let s = PLUNGE_S0 - 5; s <= PLUNGE_S1 + 20; s += 0.5) {
    const y0 = ctx.frame(MAIN, s, 0).y;
    const y1 = ctx.frame(MAIN, s + 0.5, 0).y;
    const slope = (y0 - y1) / 0.5;
    if (slope > 0.08 && !inDrop) { inDrop = true; start = s; yStart = y0; } else if (slope <= 0.08 && inDrop) {
      inDrop = false;
      if (yStart - y0 > 4) out.push({ sTop: start, sBot: s, yTop: yStart, yBot: y0 });
    }
  }
  return out;
}

// ───────────────────────────── whitewater sheet over the stepped surface ─────────────────────────────

function sheetRows(drops: readonly DropInfo[]): number[] {
  const rows: number[] = [];
  let s = PLUNGE_S0 - 6;
  const inZone = (v: number): boolean => drops.some((d) => v >= d.sTop - 3 && v <= d.sBot + 4);
  while (s < PLUNGE_S1 + 14) {
    rows.push(s);
    s += inZone(s) ? 1.1 : 4.5;
  }
  rows.push(PLUNGE_S1 + 14);
  return rows;
}

function sheetGeometry(ctx: BuildContext, drops: readonly DropInfo[], cols: number): THREE.BufferGeometry {
  const rows = sheetRows(drops);
  const pos: number[] = [];
  const uvs: number[] = [];
  const wf: number[] = [];
  const idx: number[] = [];
  let acc = 0;
  let px = 0; let py = 0; let pz = 0;
  rows.forEach((s, r) => {
    const f = ctx.frame(MAIN, s, 0);
    const hw = f.halfWidth - 0.35;
    let toBottom = 60;
    let kind = 0;
    for (const d of drops) {
      if (s >= d.sTop - 1.6 && s <= d.sBot + 2) kind = 1;
      if (s >= d.sTop - 3 && s <= d.sBot) toBottom = Math.min(toBottom, d.sBot - s);
    }
    for (let c = 0; c <= cols; c++) {
      const a = c / cols;
      const u = (a * 2 - 1) * hw;
      const p = ctx.frame(MAIN, s, u, 0.17);
      if (c === 0) {
        if (r > 0) acc += Math.hypot(p.x - px, p.y - py, p.z - pz);
        px = p.x; py = p.y; pz = p.z;
      }
      pos.push(p.x, p.y, p.z);
      uvs.push(a, toBottom);
      wf.push(u + hw, acc, r === 0 ? 0 : 6, kind);
    }
  });
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols; c++) {
      const i0 = r * (cols + 1) + c;
      idx.push(i0, i0 + cols + 1, i0 + 1, i0 + 1, i0 + cols + 1, i0 + cols + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aWf', new THREE.Float32BufferAttribute(wf, 4));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Foam strips (uv.x flow metres, uv.y across, aEnd hump) at the lips and the churning bases of the drops. */
function foamGeometry(ctx: BuildContext, drops: readonly DropInfo[], cols: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const end: number[] = [];
  const idx: number[] = [];
  const strip = (s0: number, s1: number, lift: number, shrink: number): void => {
    const rows = Math.max(3, Math.ceil((s1 - s0) / 1.2));
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const s = s0 + ((s1 - s0) * r) / rows;
      const hw = ctx.frame(MAIN, s, 0).halfWidth - shrink;
      for (let c = 0; c <= cols; c++) {
        const a = c / cols;
        const p = ctx.frame(MAIN, s, (a * 2 - 1) * hw, lift);
        pos.push(p.x, p.y, p.z);
        uvs.push(s - s0 + c * 0.0, a);
        end.push(Math.sin((r / rows) * Math.PI));
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = base + r * (cols + 1) + c;
        idx.push(i0, i0 + cols + 1, i0 + 1, i0 + 1, i0 + cols + 1, i0 + cols + 2);
      }
    }
  };
  for (const d of drops) {
    strip(d.sTop - 2.2, d.sTop + 3.2, 0.24, 0.5); // the white lip
    strip(d.sBot - 2, d.sBot + 11, 0.24, 0.3); // the churn at the base
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aEnd', new THREE.Float32BufferAttribute(end, 1));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── masonry at the lips and the crest ─────────────────────────────

function lipMasonry(sec: Sector, drops: readonly DropInfo[], rnd: () => number): void {
  const { ctx } = sec;
  const lf = new LF();
  drops.forEach((d, k) => {
    // submerged chamfered stone sill across the whole channel at the lip (top 0.45 m under the water)
    const st = stationAt(ctx, d.sTop - 1.0);
    const x = st.x;
    const z = st.z;
    const lime = ctx.kit.surface('limestone', x, z);
    const marble = ctx.kit.surface('marble', x, z);
    lf.set(x, st.y, z, st.yaw + HALF_PI); // local X forward, Z right
    const hw = st.hw - 0.05;
    lime.prism(lf.m(0, 0, 0), [-1.4, -1.4, 0.8, -1.4, 0.8, -0.85, 0.5, -0.52, -1.4, -0.52], hw * 2);
    // lintel course + joint blocks (a row of marble keystones in the sill)
    const nb = Math.max(6, Math.round(hw / 3));
    for (let i = 0; i < nb; i++) {
      const bz = -hw + (hw * 2 * (i + 0.5)) / nb;
      marble.box(lf.m(0.2, -0.58, bz, 0.6, 0.12, (hw * 2) / nb - 0.12));
    }
    // buttress piers on both cheeks: stone plinth, tapered shaft with chamfer, cornice, pyramid cap, bronze lamp
    for (const side of [-1, 1] as const) {
      const sp = stationAt(ctx, d.sTop + 5.5);
      const ey = edgeY(sp, side);
      const du = 0.95;
      const px = edgeX(sp, side, du);
      const pz = edgeZ(sp, side, du);
      lf.set(px, ey, pz, sp.yaw + HALF_PI);
      const L = ctx.kit.surface('limestone', px, pz);
      const M = ctx.kit.surface('marble', px, pz);
      const B = ctx.kit.surface('bronze', px, pz);
      const h = 4.2 + rnd() * 1.2;
      L.box(lf.m(0, -0.6, 0, 3.4, 1.4, 2.1));
      L.prism(lf.m(0, 0, 0), [-1.45, 0.4, 1.45, 0.4, 1.05, h, -1.05, h], 2.0);
      M.box(lf.m(0, h + 0.15, 0, 2.5, 0.3, 2.4));
      M.cyl(lf.m(0, h + 0.3, 0, 1, 1, 1, Math.PI / 4), 1.2, 0.18, 1.1, 4, 'both');
      B.cyl(lf.m(0, h + 1.4, 0, 1), 0.2, 0.06, 0.8, 6, 'both');
      ctx.kit.emissive('#ffd98a', 3.0, px, pz).sphere(lf.m(0, h + 2.35, 0, 0.22, 0.3, 0.22), 6, 4);
      if (k % 2 === 0) ctx.lights.add({ x: px, y: ey + h + 2.4, z: pz, color: '#ffd9a0', intensity: 70, distance: 38 });
    }
  });
}

/** Flanking pylons + gate towers at the crest, standing on the cliff treads beside the lip. */
function crest(sec: Sector): void {
  const { ctx } = sec;
  const lf = new LF();
  const cloth: ClothPlacement[] = [];
  for (const side of [-1, 1] as const) {
    const st = stationAt(ctx, 3536);
    const ey = edgeY(st, side);
    // find the first flat tread >= 3 m above the water
    let du = 0.5;
    let found = false;
    for (; du < 16; du += 0.5) {
      const h0 = ctx.ground.heightAt(edgeX(st, side, du), edgeZ(st, side, du));
      const h1 = ctx.ground.heightAt(edgeX(st, side, du + 1.5), edgeZ(st, side, du + 1.5));
      if (h0 - ey >= 2.5 && Math.abs(h1 - h0) < 0.5) { found = true; break; }
    }
    if (!found) du = 3;
    const dp = Math.max(du + 1.2, 3.4);
    const px = edgeX(st, side, dp);
    const pz = edgeZ(st, side, dp);
    const gy = Math.max(ctx.ground.heightAt(px, pz), ey);
    lf.set(px, gy, pz, st.yaw);
    const L = ctx.kit.surface('limestone', px, pz);
    const M = ctx.kit.surface('marble', px, pz);
    const B = ctx.kit.surface('bronze', px, pz);
    const H = 11;
    // stepped plinth, fluted shaft (tapered prism), cornice, pyramidion, bronze lion finial
    L.box(lf.m(0, 0.5, 0, 5.4, 1.4, 5.4));
    L.box(lf.m(0, 1.6, 0, 4.4, 0.9, 4.4));
    M.cyl(lf.m(0, 2.0, 0, 1, 1, 1, Math.PI / 4), 2.1, 1.35, H, 4, 'both');
    for (let a = 0; a < 4; a++) {
      const yaw = a * HALF_PI;
      M.box(lf.m(Math.sin(yaw) * 1.5, 2.0 + H * 0.5, Math.cos(yaw) * 1.5, 0.28, H * 0.9, 0.28, yaw));
    }
    M.box(lf.m(0, 2.0 + H + 0.2, 0, 3.4, 0.5, 3.4));
    M.cyl(lf.m(0, 2.0 + H + 0.45, 0, 1, 1, 1, Math.PI / 4), 1.7, 0.1, 2.2, 4, 'both');
    B.sphere(lf.m(0, 2.0 + H + 2.9, 0, 0.55, 0.7, 0.55), 8, 5);
    ctx.kit.emissive('#ffd98a', 3.0, px, pz).sphere(lf.m(0, 2.0 + H + 3.7, 0, 0.3), 6, 4);
    ctx.lights.add({ x: px, y: gy + H + 5.7, z: pz, color: '#ffd9a0', intensity: 140, distance: 70 });
    // cloth banner hung from a bronze boom, facing the approaching boats
    const hang = lf.p(0, 2.0 + H - 0.6, 0);
    cloth.push({ x: hang.x, y: hang.y, z: hang.z, yaw: st.yaw, width: 3.2, height: 8.5, colorA: '#17c4e0', colorB: '#ffc83a', stripes: 3, flutter: 1.2 });
  }
  if (cloth.length > 0) {
    const mesh = ctx.fx.clothBatch(cloth);
    sec.owner.obj(mesh, ctx.root);
  }
}

// ───────────────────────────── side cascades following the cliff ledges ─────────────────────────────

interface PathPt { du: number; y: number }

function cheekPath(ctx: BuildContext, st: Stn, side: 1 | -1): PathPt[] {
  const raw: PathPt[] = [];
  let top = 0;
  for (let du = 0; du <= 30; du += 1) {
    const y = ctx.ground.heightAt(edgeX(st, side, du), edgeZ(st, side, du));
    raw.push({ du, y });
    if (y > raw[top]!.y + 0.01) top = raw.length - 1;
  }
  // keep the descending path from the highest point back to the edge, merging nearly collinear samples
  const path: PathPt[] = [raw[top]!];
  for (let i = top - 1; i >= 0; i--) {
    const cur = raw[i]!;
    const last = path[path.length - 1]!;
    const prev = path[path.length - 2];
    if (prev) {
      const a1 = Math.atan2(last.y - prev.y, last.du - prev.du);
      const a2 = Math.atan2(cur.y - last.y, cur.du - last.du);
      if (Math.abs(a1 - a2) < 0.3 && Math.hypot(cur.du - prev.du, cur.y - prev.y) < 7) { path[path.length - 1] = cur; continue; }
    }
    path.push(cur);
  }
  return path;
}

function cascades(sec: Sector, rnd: () => number): void {
  const { ctx, falls } = sec;
  const spots: Array<{ s: number; side: 1 | -1 }> = [
    { s: 3604, side: -1 }, { s: 3668, side: 1 }, { s: 3722, side: -1 }, { s: 3752, side: 1 },
  ];
  for (const sp of spots) {
    const st = stationAt(ctx, sp.s);
    const path = cheekPath(ctx, st, sp.side);
    const ey = edgeY(st, sp.side);
    if (path.length < 2 || path[0]!.y - ey < 7) continue;
    // inward horizontal direction (toward the channel)
    const hx = -sp.side * st.rx;
    const hz = -sp.side * st.rz;
    const yaw = Math.atan2(-hx, -hz);
    const width = 3.4 + rnd() * 2.4;
    let lastOffset = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i]!;
      const b = path[i + 1]!;
      const lh = a.du - b.du;
      const dy = a.y - b.y;
      const L = Math.hypot(lh, dy);
      if (L < 0.8) continue;
      const alpha = Math.atan2(dy, lh);
      const nx = Math.sin(alpha);
      const ny = Math.cos(alpha);
      const lift = 0.3;
      const ax = edgeX(st, sp.side, a.du) + hx * nx * lift;
      const az = edgeZ(st, sp.side, a.du) + hz * nx * lift;
      falls.cascade.push({ x: ax, y: a.y + ny * lift, z: az, yaw, pitch: HALF_PI - alpha, sx: width / 4.5, sy: L / 10, sz: 1 });
      lastOffset = b.du;
    }
    const bx = edgeX(st, sp.side, lastOffset + 0.5);
    const bz = edgeZ(st, sp.side, lastOffset + 0.5);
    ctx.mist.push({ x: bx, y: ey, z: bz, radius: 7, height: 9, density: 0.55 });
  }
}

// ───────────────────────────── ledge rocks, moss and spray ─────────────────────────────

function cheekRocks(sec: Sector, rnd: () => number): void {
  const { ctx } = sec;
  const count = Math.round(26 * ctx.q.density);
  let n = 0;
  for (let attempt = 0; attempt < count * 12 && n < count; attempt++) {
    const s = PLUNGE_S0 + 4 + rnd() * (PLUNGE_S1 - PLUNGE_S0 - 6);
    const side: 1 | -1 = rnd() < 0.5 ? -1 : 1;
    const st = stationAt(ctx, s);
    const r = 0.7 + rnd() * 1.5;
    const du = Math.max(0.5 + rnd() * 11, r * 1.3 + 0.15);
    const x = edgeX(st, side, du);
    const z = edgeZ(st, side, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, side);
    if (g < ey + 0.2 || g > ey + 24) continue;
    if (groundMax(ctx, x, z, 1.2) - g > 0.8) continue;
    const b = ctx.kit.surface('mossRock', x, z);
    blob(b, new THREE.Matrix4().compose(
      new THREE.Vector3(x, g + r * 0.2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * TAU, 0)),
      new THREE.Vector3(r * 1.3, r * 0.8, r),
    ), n * 3 + 1, ctx.q.detail > 0.8 ? 8 : 6, 5, 0.3);
    n++;
  }
}

// ───────────────────────────── entry point ─────────────────────────────

export interface StepsResult { drops: DropInfo[] }

export function buildSteps(sec: Sector, sheetMat: THREE.Material): StepsResult {
  const { ctx, owner } = sec;
  const rnd = ctx.rng('plunge:steps');
  const drops = findDrops(ctx);
  const cols = Math.max(8, Math.round(12 * ctx.q.detail));

  // the whitewater sheet and the foam strips
  const sheet = new THREE.Mesh(owner.geo(sheetGeometry(ctx, drops, cols)), sheetMat);
  sheet.name = 'plunge:sheet';
  sheet.renderOrder = 2;
  sheet.castShadow = false;
  sheet.receiveShadow = false;
  owner.obj(sheet, ctx.root);
  const foamMat = owner.mat(foamRibbonMaterial(ctx.fx.time, 0.95, 6));
  const foam = new THREE.Mesh(owner.geo(foamGeometry(ctx, drops, cols)), foamMat);
  foam.name = 'plunge:foam';
  foam.renderOrder = 3;
  foam.castShadow = false;
  foam.receiveShadow = false;
  owner.obj(foam, ctx.root);

  lipMasonry(sec, drops, rnd);
  crest(sec);
  cascades(sec, rnd);
  cheekRocks(sec, rnd);

  // mist at every step base, one volume + one soft column each, and rainbows hanging in the spray
  drops.forEach((d, k) => {
    const st = stationAt(ctx, d.sBot + 4);
    ctx.mist.push({ x: st.x, y: d.yBot, z: st.z, radius: st.hw * 0.85, height: 14 + k * 2, density: 0.7 });
    if (k % 2 === 1) sec.falls.mist.push({ x: st.x, y: d.yBot - 0.5, z: st.z, sx: 0.8, sy: 0.5, sz: 0.8 });
    if (k === 2 || k === 4) {
      const sr = stationAt(ctx, d.sBot + (k === 2 ? 6 : 10));
      const sc = k === 2 ? 1 : 1.22; // a bigger bow hanging in the cauldron spray, a smaller one mid-fall
      sec.falls.rainbow.push({ x: sr.x, y: d.yBot + 0.8, z: sr.z, yaw: sr.yaw, sx: sc, sy: sc, sz: sc });
    }
    ctx.waterfalls.push({ x: st.x, y: (d.yTop + d.yBot) / 2, z: st.z, radius: 120, kind: 'waterfall' });
  });
  const crestSt = stationAt(ctx, PLUNGE_S0 + 2);
  ctx.mist.push({ x: crestSt.x, y: crestSt.y, z: crestSt.z, radius: 24, height: 10, density: 0.4 });
  return { drops };
}
