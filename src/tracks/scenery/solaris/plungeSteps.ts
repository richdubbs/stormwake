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
import { cheekRun, type FallRow } from './plungeWater';
import { shrub } from './worldFlora';
import { P, paintAt } from './worldPaint';
import { rock } from './plungeRock';
import { fbm3 } from '../kit/noise';
import {
  blob, edgeX, edgeY, edgeZ, groundMax, HALF_PI, LF, MAIN, stationAt, TAU,
  type Sector, plungeMarble,
} from './plungeKit';

export interface DropInfo { sTop: number; sBot: number; yTop: number; yBot: number }

export const PLUNGE_S0 = 3563;
export const PLUNGE_S1 = 3800;
/** Where side cascades run down the cheeks (the cheek planting keeps clear of them). */
export const CASCADES: ReadonlyArray<{ s: number; side: 1 | -1 }> = [
  { s: 3604, side: -1 }, { s: 3668, side: 1 }, { s: 3722, side: -1 }, { s: 3752, side: 1 },
];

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

/** The whitewater sheet hugging the real stepped water surface: positions / uv / aF in the plungeWater layout. */
function addSheet(sec: Sector, drops: readonly DropInfo[], cols: number): void {
  const { ctx } = sec;
  const rows = sheetRows(drops);
  const pos: number[] = [];
  const uvs: number[] = [];
  const aF: number[] = [];
  const idx: number[] = [];
  let acc = 0;
  let px = 0; let py = 0; let pz = 0;
  rows.forEach((s, r) => {
    const f = ctx.frame(MAIN, s, 0);
    const hw = f.halfWidth - 0.35;
    let foam = 0.14;
    for (const d of drops) {
      if (s >= d.sTop - 1.6 && s <= d.sBot + 2) foam = Math.max(foam, 0.8);
      if (s >= d.sBot - 2 && s <= d.sBot + 6) foam = 1;
    }
    for (let c = 0; c <= cols; c++) {
      const a = c / cols;
      // ragged banks: the sheet breaks up at the channel edges instead of ending on a straight line
      const rag = (fbm3(s * 0.21, a * 3.3, 4.1, 2) - 0.5) * 0.9;
      const u = (a * 2 - 1) * (hw - (c === 0 || c === cols ? Math.abs(rag) : 0));
      const p = ctx.frame(MAIN, s, u, 0.17);
      if (c === 0) {
        if (r > 0) acc += Math.hypot(p.x - px, p.y - py, p.z - pz);
        px = p.x; py = p.y; pz = p.z;
      }
      pos.push(p.x, p.y, p.z);
      uvs.push(a, r / (rows.length - 1));
      aF.push(acc, hw * 2, foam, 0.37);
    }
  });
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols; c++) {
      const i0 = r * (cols + 1) + c;
      idx.push(i0, i0 + cols + 1, i0 + 1, i0 + 1, i0 + cols + 1, i0 + cols + 2);
    }
  }
  sec.water.raw(pos, uvs, aF, idx);
}

/** Foam strips (uv.x flow metres, uv.y across, aEnd hump) at the lips and the churning bases of the drops. */
function addFoamStrips(sec: Sector, drops: readonly DropInfo[], cols: number): void {
  const { ctx } = sec;
  const strip = (s0: number, s1: number, lift: number, shrink: number): void => {
    const rows = Math.max(3, Math.ceil((s1 - s0) / 1.2)) + 1;
    const pos: number[] = [];
    const uvs: number[] = [];
    const end: number[] = [];
    for (let r = 0; r < rows; r++) {
      const s = s0 + ((s1 - s0) * r) / (rows - 1);
      const hw = ctx.frame(MAIN, s, 0).halfWidth - shrink;
      for (let c = 0; c <= cols; c++) {
        const a = c / cols;
        const p = ctx.frame(MAIN, s, (a * 2 - 1) * hw, lift);
        pos.push(p.x, p.y, p.z);
        uvs.push(s - s0, a);
        end.push(Math.sin((r / (rows - 1)) * Math.PI));
      }
    }
    sec.foam.grid(rows, cols + 1, pos, uvs, end);
  };
  for (const d of drops) {
    strip(d.sTop - 2.2, d.sTop + 3.2, 0.24, 0.5); // the white lip
    strip(d.sBot - 2, d.sBot + 11, 0.24, 0.3); // the churn at the base
  }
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
    const marble = plungeMarble(ctx);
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
      const M = plungeMarble(ctx);
      const B = ctx.kit.surface('bronze', px, pz);
      const h = 4.2 + rnd() * 1.2;
      L.box(lf.m(0, -0.6, 0, 3.4, 1.4, 2.1));
      L.prism(lf.m(0, 0, 0), [-1.45, 0.4, 1.45, 0.4, 1.05, h, -1.05, h], 2.0);
      M.box(lf.m(0, h + 0.15, 0, 2.5, 0.3, 2.4));
      M.cyl(lf.m(0, h + 0.3, 0, 1, 1, 1, Math.PI / 4), 1.2, 0.18, 1.1, 4, 'both');
      B.cyl(lf.m(0, h + 1.4, 0, 1), 0.2, 0.06, 0.8, ctx.q.density < 0.6 ? 3 : 6, 'both');
      ctx.kit.emissive('#ffd98a', 3.0, px, pz).sphere(lf.m(0, h + 2.35, 0, 0.22, 0.3, 0.22), ctx.q.density < 0.6 ? 4 : 6, ctx.q.density < 0.6 ? 3 : 4);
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
    const M = plungeMarble(ctx);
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
    const low = ctx.q.density < 0.6;
    B.sphere(lf.m(0, 2.0 + H + 2.9, 0, 0.55, 0.7, 0.55), low ? 5 : 8, low ? 3 : 5);
    ctx.kit.emissive('#ffd98a', 3.0, px, pz).sphere(lf.m(0, 2.0 + H + 3.7, 0, 0.3), low ? 4 : 6, low ? 3 : 4);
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

/**
 * Cascades on the cheeks: the water is SIMULATED down the real terrain profile (it hugs the ledges, leaves convex edges
 * ballistically, lands with a splash patch and runs on), then lofted as layered, widening, ragged ribbons.
 */
function cascades(sec: Sector, rnd: () => number): void {
  const { ctx } = sec;
  for (const sp of CASCADES) {
    const st = stationAt(ctx, sp.s);
    const ey = edgeY(st, sp.side);
    const surf = (du: number): number => ctx.ground.heightAt(edgeX(st, sp.side, du), edgeZ(st, sp.side, du));
    // start where the cliff meets its first flat shoulder above the edge (not far out on the plateau)
    let top = 0;
    let topY = surf(0);
    for (let du = 0.5; du <= 22; du += 0.5) {
      const y = surf(du);
      if (y > topY + 0.01) { topY = y; top = du; }
      if (y - ey > 8 && surf(du + 2) - y < 0.5) break; // first level shoulder
    }
    if (topY - ey < 7) continue;
    const run = cheekRun(surf, top, 0.35, Math.max(1.3, (top + (topY - ey)) / 30));
    if (run.pts.length < 4) continue;
    const hx = -sp.side * st.rx; // inward horizontal direction (toward the channel)
    const hz = -sp.side * st.rz;
    const w0 = 1.5 + rnd() * 0.9; // half width of the falling parts, 1.5 .. 2.4
    const rows: FallRow[] = [];
    run.pts.forEach((p, i) => {
      const nxt = run.pts[Math.min(run.pts.length - 1, i + 1)]!;
      const prv = run.pts[Math.max(0, i - 1)]!;
      const dh = prv.du - nxt.du; // inward metres
      const dy = nxt.y - prv.y;
      const l = Math.hypot(dh, dy) || 1;
      const lift = 0.18;
      const q = i / (run.pts.length - 1);
      rows.push({
        x: edgeX(st, sp.side, p.du) + hx * lift, y: p.y + 0.14, z: edgeZ(st, sp.side, p.du) + hz * lift,
        tx: (hx * dh) / l, ty: dy / l, tz: (hz * dh) / l,
        // broad where it drops, a narrow rill where it crosses a tread (one even width read as a white slab on a ledge)
        w: w0 * (0.34 + 0.76 * Math.min(1, Math.abs(dy) / l / 0.75)) * (1 + 0.35 * q + (p.air ? 0.15 : 0)),
        // clear turquoise on the treads, white only where it tumbles
        foam: p.foam * (0.2 + 0.8 * Math.min(1, Math.abs(dy) / l / 0.75)),
      });
    });
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < rows.length - 1; i++) rows[i]!.w = (rows[i - 1]!.w + rows[i]!.w * 2 + rows[i + 1]!.w) / 4;
    }
    // two relaxation passes: the terrain's micro-ledges must not corrugate the sheet (that read as chevrons)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < rows.length - 1; i++) {
        const a = rows[i - 1]!; const b = rows[i]!; const c = rows[i + 1]!;
        b.x = (a.x + b.x * 2 + c.x) / 4; b.y = (a.y + b.y * 2 + c.y) / 4; b.z = (a.z + b.z * 2 + c.z) / 4;
      }
      for (let i = 0; i < rows.length - 1; i++) {
        const a = rows[i]!; const b = rows[i + 1]!;
        const dx = b.x - a.x; const dy = b.y - a.y; const dz = b.z - a.z;
        const l = Math.hypot(dx, dy, dz) || 1;
        a.tx = dx / l; a.ty = dy / l; a.tz = dz / l;
      }
      // averaging cuts the ledge lips: keep the sheet on top of the rock so it stays one stream
      for (let i = 1; i < rows.length - 1; i++) {
        const b = rows[i]!;
        const ground = ctx.ground.heightAt(b.x, b.z);
        if (ground > b.y - 0.22 && ground < b.y + 2.5) b.y = ground + 0.22;
      }
      const lastR = rows[rows.length - 1]!; const prevR = rows[rows.length - 2]!;
      lastR.tx = prevR.tx; lastR.ty = prevR.ty; lastR.tz = prevR.tz;
    }
    sec.water.fall(rows, st.tx, st.tz, [hx * 0.5, 0.85, hz * 0.5], 0.35, ctx.q.density, ctx.q.density > 0.7 ? 2 : 1);
    // splash patches where it lands on a ledge, and a bigger one where it meets the channel
    run.splashes.forEach((sp2, k) => {
      sec.foam.patch(edgeX(st, sp.side, sp2.du) + hx * 0.8, sp2.y + 0.1, edgeZ(st, sp.side, sp2.du) + hz * 0.8, hx, hz, 1.6 + w0 * 0.5, sp.s + k * 3.1);
    });
    const last = run.pts[run.pts.length - 1]!;
    sec.foam.patch(edgeX(st, sp.side, 1.6), ey + 0.2, edgeZ(st, sp.side, 1.6), hx, hz, 3.4 + w0 * 0.4, sp.s * 0.7);
    const bx = edgeX(st, sp.side, Math.max(last.du, 0.5) + 0.5);
    const bz = edgeZ(st, sp.side, Math.max(last.du, 0.5) + 0.5);
    ctx.mist.push({ x: bx, y: ey, z: bz, radius: 7, height: 9, density: 0.55 });
  }
}

// ───────────────────────────── ledge rocks, moss and spray ─────────────────────────────

function cheekRocks(sec: Sector, rnd: () => number): void {
  const { ctx } = sec;
  const count = Math.round(22 * ctx.q.density);
  const c = ctx.frame(MAIN, 3690, 0);
  const anchor = { x: c.x, z: c.z };
  let n = 0;
  for (let attempt = 0; attempt < count * 12 && n < count; attempt++) {
    const s = PLUNGE_S0 + 4 + rnd() * (PLUNGE_S1 - PLUNGE_S0 - 6);
    const side: 1 | -1 = rnd() < 0.5 ? -1 : 1;
    const st = stationAt(ctx, s);
    const r = 0.7 + rnd() * 1.5;
    const du = Math.max(0.5 + rnd() * 11, r * 1.7 + 0.3);
    const x = edgeX(st, side, du);
    const z = edgeZ(st, side, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, side);
    if (g < ey + 0.2 || g > ey + 24) continue;
    if (groundMax(ctx, x, z, 1.2) - g > 0.8) continue;
    const yaw = rnd() * TAU;
    if (ctx.q.density >= 0.75) {
      // a split limestone block with scrub growing out of its lee (the painted course material)
      const at = { ctx, x: anchor.x, z: anchor.z };
      rock(paintAt(ctx, P.crag, at.x, at.z), x, g + r * 0.2, z, r * 1.25, r * 0.85, r, rnd, yaw, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3);
      if (rnd() < 0.6) shrub(at, x + Math.cos(yaw) * r * 0.8, g, z + Math.sin(yaw) * r * 0.8, r * 0.55, rnd);
    } else {
      blob(ctx.kit.surface('mossRock', x, z), new THREE.Matrix4().compose(
        new THREE.Vector3(x, g + r * 0.2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
        new THREE.Vector3(r * 1.3, r * 0.8, r),
      ), n * 3 + 1, 6, 5, 0.3);
    }
    n++;
  }
}

// ───────────────────────────── entry point ─────────────────────────────

export interface StepsResult { drops: DropInfo[] }

export function buildSteps(sec: Sector): StepsResult {
  const { ctx } = sec;
  const rnd = ctx.rng('plunge:steps');
  const drops = findDrops(ctx);
  const cols = Math.max(8, Math.round(10 * ctx.q.detail));

  // the whitewater sheet (into the merged water mesh) and the foam strips (into the merged foam mesh)
  addSheet(sec, drops, cols);
  addFoamStrips(sec, drops, Math.max(6, Math.round(7 * ctx.q.detail)));

  lipMasonry(sec, drops, rnd);
  crest(sec);
  cascades(sec, rnd);
  cheekRocks(sec, rnd);

  // mist at every step base, one volume + one soft column each, and rainbows hanging in the spray
  drops.forEach((d, k) => {
    const st = stationAt(ctx, d.sBot + 4);
    ctx.mist.push({ x: st.x, y: d.yBot, z: st.z, radius: st.hw * 0.85, height: 14 + k * 2, density: 0.7 });
    if (k === 1) sec.falls.mist.push({ x: st.x, y: d.yBot - 0.5, z: st.z, sx: 0.8, sy: 0.5, sz: 0.8 });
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
