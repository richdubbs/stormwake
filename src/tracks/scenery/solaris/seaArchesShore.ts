/**
 * Azure Sea-Arches: the human and shoreline layer. Sandy coves on shoals (beach grass, driftwood, fishing boats pulled
 * ashore, fishermen's huts), whitewashed chapels on rock crowns and the islet, a striped lighthouse on its stack, and
 * reef patches visible just under the surface in the shallows (submerged >= 1.5 m, terrain kind with waterY set).
 * Static geometry goes through the kit (plaster / terracotta / timber / sand / mossRock); the lantern is emissive and
 * registered with the light pool.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import { buildBlob, buildTube } from './seaArchesRock';
import { TAU, emitFacing, isFreeWater, clampN, type SeaState, type Sec } from './seaArchesCommon';
import { highestGround, type RockSet } from './seaArchesSet';
import { buildStack } from './seaArchesRock';

// ───────────────────────────── small architecture ─────────────────────────────

/** Whitewashed fisherman's hut (front = local +Z, faces the sea). */
function hut(st: SeaState, x: number, y: number, z: number, yaw: number, rng: () => number): void {
  const kit = st.kit;
  const W = 4.4 + rng() * 1.6; const D = 5.2 + rng() * 1.8; const H = 2.9 + rng() * 0.5;
  const pl = kit.surface('plaster', x, z);
  const tc = kit.surface('terracotta', x, z);
  const tm = kit.surface('timber', x, z, false);
  const L = (lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yw = 0): THREE.Matrix4 => {
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    // yaw about +Y, positive turns left: local (lx, lz) -> world (lx c + lz s, -lx s + lz c)
    return xf(x + lx * c + lz * s, y + ly, z - lx * s + lz * c, sx, sy, sz, yaw + yw);
  };
  pl.box(L(0, H / 2 - 0.3, 0, W, H + 0.6, D));
  // stone footing course
  pl.box(L(0, 0.15, 0, W + 0.25, 0.3, D + 0.25));
  // gable roof with eaves
  tc.prism(L(0, H, 0), [-W / 2 - 0.5, 0, W / 2 + 0.5, 0, 0, 1.25 + rng() * 0.4], D + 1.0);
  // chimney
  pl.box(L(W * 0.28, H + 1.2, -D * 0.2, 0.5, 1.2, 0.5));
  // door + shutters + step
  tm.box(L(-W * 0.2, 0.95, D / 2 + 0.02, 0.85, 1.7, 0.1));
  tm.box(L(W * 0.22, 1.45, D / 2 + 0.02, 0.9, 0.8, 0.1));
  tm.box(L(0, 0.08, D / 2 + 0.5, 1.6, 0.16, 0.7));
  // lean-to net rack
  tm.box(L(-W / 2 - 0.9, 0.9, 0.5, 0.12, 1.8, 0.12));
  tm.box(L(-W / 2 - 0.9, 1.7, 0.5, 0.12, 0.12, 1.6));
}

/** Greek-style whitewashed chapel: nave, apse, belfry, terracotta roofs (front = local +Z). */
function chapel(st: SeaState, x: number, y: number, z: number, yaw: number, scale: number): void {
  const kit = st.kit;
  const pl = kit.surface('plaster', x, z);
  const tc = kit.surface('terracotta', x, z);
  const tm = kit.surface('timber', x, z, false);
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const L = (lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, yw = 0): THREE.Matrix4 =>
    xf(x + (lx * c + lz * s) * scale, y + ly * scale, z + (-lx * s + lz * c) * scale, sx * scale, sy * scale, sz * scale, yaw + yw);
  const W = 5.2; const D = 8.4; const H = 4.4;
  // plinth steps
  pl.box(L(0, 0.2, 0.3, W + 1.6, 0.4, D + 1.6));
  pl.box(L(0, 0.5, 0.3, W + 0.8, 0.3, D + 0.8));
  // nave + buttresses
  pl.box(L(0, 0.65 + H / 2, 0, W, H, D));
  for (const sx of [-1, 1]) for (const zz of [-D * 0.3, D * 0.05, D * 0.35]) pl.box(L(sx * (W / 2 + 0.25), 0.65 + H * 0.4, zz, 0.5, H * 0.8, 0.55));
  tc.prism(L(0, 0.65 + H, 0), [-W / 2 - 0.5, 0, W / 2 + 0.5, 0, 0, 2.3], D + 1.0);
  // apse (half drum + cone roof)
  pl.cyl(L(0, 0.65, -D / 2), W / 2, W / 2, H, 10, 'none');
  tc.cyl(L(0, 0.65 + H, -D / 2), W / 2 + 0.35, 0.05, 2.1, 10, 'bottom');
  // belfry over the facade
  pl.box(L(0, 0.65 + H + 1.6, D / 2 - 0.5, 2.6, 3.2, 1.0));
  tc.prism(L(0, 0.65 + H + 3.2, D / 2 - 0.5), [-1.5, 0, 1.5, 0, 0, 1.2], 1.4);
  tm.box(L(0, 0.65 + H + 1.9, D / 2 + 0.02, 0.9, 1.3, 0.1));
  // door with a small porch hood and windows (timber frames)
  tm.box(L(0, 0.65 + 1.15, D / 2 + 0.04, 1.2, 2.3, 0.12));
  tc.prism(L(0, 0.65 + 2.55, D / 2 + 0.55), [-1.1, 0, 1.1, 0, 0, 0.5], 1.2);
  for (const sx of [-1, 1]) for (const zz of [-D * 0.2, D * 0.2]) tm.box(L(sx * (W / 2 + 0.02), 0.65 + 2.6, zz, 0.1, 0.9, 0.55));
  // cypress pair at the door
  const fol = kit.surface('foliage', x, z, false);
  for (const sx of [-1, 1]) {
    const cx = x + (sx * 3.2 * c + (D / 2 + 1.2) * s) * scale; const cz = z + (-sx * 3.2 * s + (D / 2 + 1.2) * c) * scale;
    fol.cyl(xf(cx, y, cz), 0.8, 0.45, 4.4, 6, 'bottom');
    fol.cyl(xf(cx, y + 3.8, cz), 0.55, 0.02, 2.6, 6, 'none');
  }
}

/** Striped lighthouse with gallery, lantern (emissive) and keeper's cottage. Returns the lantern position. */
function lighthouse(st: SeaState, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const kit = st.kit;
  const pl = kit.surface('plaster', x, z);
  const tc = kit.surface('terracotta', x, z);
  const tm = kit.surface('timber', x, z, false);
  const seg = Math.max(10, Math.round(16 * st.ctx.q.detail));
  const R0 = 4.3;
  const bands: Array<[number, number, number, boolean]> = [[0, 5.5, 4.3, false], [5.5, 9.5, 3.75, true], [9.5, 15.5, 3.3, false], [15.5, 19, 3.0, true]];
  let prevR = R0;
  for (const [y0, y1, r1, red] of bands) {
    (red ? tc : pl).cyl(xf(x, y + y0, z), prevR, r1, y1 - y0, seg, 'none');
    prevR = r1;
  }
  // plinth + gallery deck, railing and lantern room
  pl.cyl(xf(x, y - 0.4, z), R0 + 0.9, R0 + 0.5, 1.0, seg, 'both');
  tc.cyl(xf(x, y + 19, z), 3.9, 3.9, 0.45, seg, 'both');
  pl.torus(xf(x, y + 20.2, z), 3.75, 0.09, seg, 4);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    tm.box(xf(x + Math.cos(a) * 3.75, y + 19.7, z + Math.sin(a) * 3.75, 0.1, 1.0, 0.1));
  }
  pl.cyl(xf(x, y + 19.45, z), 2.3, 2.3, 0.7, seg, 'none');
  kit.emissive('#ffe3a0', 2.4, x, z).cyl(xf(x, y + 20.1, z), 1.75, 1.75, 2.3, 10, 'both');
  tc.cyl(xf(x, y + 22.4, z), 2.5, 0.1, 1.9, seg, 'bottom');
  tm.cyl(xf(x, y + 24.2, z), 0.08, 0.05, 1.8, 4, 'none');
  // keeper's cottage with a lean roof, a low wall and a path
  const cx = x + 8.2; const cz = z + 2.4;
  pl.box(xf(cx, y + 1.6, cz, 6.2, 3.2, 4.6));
  tc.prism(xf(cx, y + 3.2, cz, 1, 1, 1, Math.PI / 2), [-2.6, 0, 2.6, 0, 0, 1.5], 6.8);
  tm.box(xf(cx - 1.2, y + 1.0, cz + 2.34, 0.9, 1.9, 0.1));
  pl.box(xf(x + 4.2, y + 0.4, z + 6.2, 11, 0.8, 0.5, 0.35));
  return { x, y: y + 21.3, z };
}

// ───────────────────────────── boats, driftwood, beach grass ─────────────────────────────

/** Clinker-built fishing caique pulled ashore: lofted hull, deck planks, wheelhouse, mast. Bow = local -Z. */
function boat(st: SeaState, x: number, y: number, z: number, yaw: number, scale: number, pitch: number): void {
  const kit = st.kit;
  const tm = kit.surface('timber', x, z, false);
  const pl = kit.surface('plaster', x, z, false);
  const L = 6.2 * scale; const B = 1.15 * scale; const Dp = 0.95 * scale;
  const nl = 6; const nc = 6;
  const pts = new Float32Array(nl * nc * 3);
  const m = xf(x, y, z, 1, 1, 1, yaw, pitch, 0);
  const v = new THREE.Vector3();
  for (let i = 0; i < nl; i++) {
    const t = i / (nl - 1);
    const zz = (t - 0.5) * L;
    const w = B * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * t)), 0.62) * (t > 0.5 ? 1 - (t - 0.5) * 0.35 : 1);
    const sheer = 0.25 * scale * Math.pow(Math.abs(t - 0.4) * 2, 2);
    const d = Dp * (0.35 + 0.65 * Math.sin(Math.PI * clampN(t * 0.92 + 0.04, 0, 1)));
    for (let j = 0; j < nc; j++) {
      const ph = (j / (nc - 1)) * Math.PI;
      v.set(Math.cos(ph) * w, 0.55 * scale + sheer - Math.sin(ph) * d, zz);
      v.applyMatrix4(m);
      const k = (i * nc + j) * 3;
      pts[k] = v.x; pts[k + 1] = v.y; pts[k + 2] = v.z;
    }
  }
  emitFacing(tm, pts, nl, nc, nl >> 1, 0, -1, 0);
  // deck, wheelhouse, mast
  const W3 = (lx: number, ly: number, lz: number): [number, number, number] => {
    v.set(lx, ly, lz).applyMatrix4(m);
    return [v.x, v.y, v.z];
  };
  const [dx, dy, dz] = W3(0, 0.78 * scale, 0);
  tm.box(xf(dx, dy, dz, B * 1.55, 0.07, L * 0.86, yaw, pitch));
  const [hx, hy, hz] = W3(0, 1.3 * scale, L * 0.18);
  pl.box(xf(hx, hy, hz, B * 0.95, 0.95 * scale, 1.5 * scale, yaw, pitch));
  const [mx, my, mz] = W3(0, 0.8 * scale, -L * 0.2);
  tm.cyl(xf(mx, my, mz, 1, 1, 1, yaw, pitch), 0.07, 0.04, 3.6 * scale, 5, 'none');
}

function driftwood(st: SeaState, x: number, y: number, z: number, rng: () => number): void {
  const tm = st.kit.surface('timber', x, z, false);
  const n = 2 + Math.floor(rng() * 2);
  for (let k = 0; k < n; k++) {
    const len = 1.6 + rng() * 2.6;
    const px = x + (rng() - 0.5) * 4; const pz = z + (rng() - 0.5) * 4;
    tm.cyl(xf(px, y + 0.06, pz, 1, 1, 1, rng() * TAU, Math.PI / 2 + (rng() - 0.5) * 0.15, (rng() - 0.5) * 0.4), 0.11 + rng() * 0.08, 0.07, len, 5, 'none');
  }
}

function beachGrass(st: SeaState, x: number, y: number, z: number, rng: () => number, n: number, spread: number): void {
  const fb = st.kit.surface('foliage', x, z, false);
  for (let k = 0; k < n; k++) {
    const a = rng() * TAU; const d = Math.sqrt(rng()) * spread;
    const gx = x + Math.cos(a) * d; const gz = z + Math.sin(a) * d;
    const h = 0.7 + rng() * 0.7;
    for (let b = 0; b < 3; b++) {
      const ba = rng() * TAU;
      fb.cyl(xf(gx + Math.cos(ba) * 0.15, y - 0.05, gz + Math.sin(ba) * 0.15, 1, 1, 1, ba, 0.35 + rng() * 0.3, 0), 0.13, 0.01, h, 4, 'none');
    }
  }
}

// ───────────────────────────── coves (sand shoals) and reefs ─────────────────────────────

interface Cove { x: number; z: number; r: number; yaw: number; ratio: number }

/** A crescent of sand rising from the seabed to +1.9 m: a shoal that makes the water glow turquoise around it. */
function sandShoal(st: SeaState, cv: Cove, seed: number): void {
  const ctx = st.ctx;
  const kit = ctx.kit;
  const b = kit.terrain('sand', cv.x, cv.z);
  b.waterY = 0;
  const ys: number[] = [-34, -26, -19, -13, -8.5, -5.2, -3, -1.6, -0.6, 0.3, 1.1, 1.7];
  const nxv = Math.cos(cv.yaw); const nzv = -Math.sin(cv.yaw);
  const axv = Math.sin(cv.yaw); const azv = Math.cos(cv.yaw);
  const secs: Sec[] = [];
  for (const y of ys) {
    const under = Math.max(0, -y);
    const r = cv.r + under * 1.05 - (y > 0 ? y * 2.6 : 0);
    secs.push({ cx: cv.x, cy: y, cz: cv.z, nx: nxv, ny: 0, nz: nzv, ax: axv, ay: 0, az: azv, rn: r, ra: r * cv.ratio });
  }
  for (let k = 1; k <= 3; k++) {
    const a = (k / 3) * Math.PI * 0.5;
    const last = secs[secs.length - 1]!;
    secs.push({ ...last, cy: last.cy + 0.55 * Math.sin(a), rn: last.rn * Math.cos(a), ra: last.ra * Math.cos(a) });
  }
  buildTube(st, b, secs, { cols: Math.max(9, Math.round(16 * ctx.q.detail)), exp: 2.3, seed, rough: 2.2, roughFreq: 0.05 });
  st.occupied.push({ x: cv.x, z: cv.z, r: cv.r + 26 });
}

function reefPatch(st: SeaState, x: number, z: number, rng: () => number, n: number): void {
  const q = st.ctx.q;
  const b = st.moss(x, z);
  b.waterY = 0;
  const seg = Math.max(6, Math.round(8 * q.detail)); const rings = Math.max(4, Math.round(6 * q.detail));
  for (let k = 0; k < n; k++) {
    const a = rng() * TAU; const d = Math.sqrt(rng()) * 9;
    const rx = 2.2 + rng() * 3.6; const top = -(4.7 + rng() * 1.5);
    const ry = 15 + rng() * 6;
    buildBlob(b, x + Math.cos(a) * d, top - ry, z + Math.sin(a) * d, rx, ry, rx * (0.8 + rng() * 0.4), rng() * TAU, 300 + k, seg, rings, 0.1);
  }
}

/** Everything standing on a cove's sand: huts, boats, driftwood, beach grass, a pine or two. */
function furnishCove(st: SeaState, cv: Cove, rng: () => number, withHuts: number): void {
  const top = 1.55;
  const ax = Math.sin(cv.yaw); const az = Math.cos(cv.yaw); // long axis
  const ex = Math.cos(cv.yaw); const ez = -Math.sin(cv.yaw);
  const seaYaw = Math.atan2(ex, ez); // face along +e (arbitrary: toward the open side)
  const len = cv.r * cv.ratio;
  // huts along the crest
  for (let k = 0; k < withHuts; k++) {
    const t = (k - (withHuts - 1) / 2) * 0.55 + (rng() - 0.5) * 0.2;
    const px = cv.x + ax * t * len * 0.8 - ex * cv.r * 0.18;
    const pz = cv.z + az * t * len * 0.8 - ez * cv.r * 0.18;
    hut(st, px, top - 0.1, pz, seaYaw + (rng() - 0.5) * 0.3, rng);
  }
  // boats pulled up on the seaward side
  const nb = 2 + Math.floor(rng() * 2);
  for (let k = 0; k < nb; k++) {
    const t = (k + 0.5) / nb - 0.5;
    const px = cv.x + ax * t * len * 1.1 + ex * cv.r * 0.5;
    const pz = cv.z + az * t * len * 1.1 + ez * cv.r * 0.5;
    boat(st, px, 0.95 + rng() * 0.2, pz, seaYaw + Math.PI / 2 + (rng() - 0.5) * 0.7, 1.15 + rng() * 0.4, (rng() - 0.5) * 0.12);
    driftwood(st, px + ex * 3, 0.6, pz + ez * 3, rng);
  }
  beachGrass(st, cv.x, top - 0.05, cv.z, rng, 16, cv.r * 0.7);
}

// ───────────────────────────── entry ─────────────────────────────

export interface ShoreReport { coves: number; chapels: number; reefs: number; lighthouse: boolean; huts: number }

export function buildShore(st: SeaState, set: RockSet): ShoreReport {
  const report: ShoreReport = { coves: 0, chapels: 0, reefs: 0, lighthouse: false, huts: 0 };
  const ctx = st.ctx;
  const rng = ctx.rng('seaArches:shore');
  const dens = ctx.q.density;
  const find = (cands: Array<[number, number]>, r: number): { x: number; z: number } | null => {
    for (const [s, u] of cands) {
      const f = ctx.frame(0, s, u);
      if (isFreeWater(st, f.x, f.z, r, 8, 2.5)) return { x: f.x, z: f.z };
    }
    return null;
  };

  // coves: two sand shoals with huts and boats, a third (lighthouse cove) with the keeper's quay and boats
  const sites: Array<{ cands: Array<[number, number]>; r: number; huts: number; seed: number }> = [
    { cands: [[1636, 96], [1650, 104], [1628, 110], [1668, 96]], r: 17, huts: 2, seed: 41 },
    { cands: [[1830, 104], [1846, 112], [1814, 112], [1860, 100]], r: 14, huts: 1, seed: 47 },
    { cands: [[1960, 106], [1948, 96], [1975, 98], [1936, 112]], r: 18, huts: 2, seed: 53 },
  ];
  const coves: Cove[] = [];
  for (const site of sites) {
    const p = find(site.cands, site.r + 8);
    if (!p) continue;
    const cv: Cove = { x: p.x, z: p.z, r: site.r, yaw: rng() * TAU, ratio: 0.55 + rng() * 0.15 };
    sandShoal(st, cv, site.seed);
    furnishCove(st, cv, rng, site.huts);
    // a headland rock beside the cove with a chapel on a few of them
    coves.push(cv);
    report.coves++;
    report.huts += site.huts;
    reefPatch(st, cv.x + Math.cos(cv.yaw + 1.2) * (cv.r + 22), cv.z + Math.sin(cv.yaw + 1.2) * (cv.r + 22), rng, Math.round(4 * Math.max(0.5, dens)));
  }

  // lighthouse on its stack (and a few reef patches off the headland)
  if (set.lighthouse) {
    report.lighthouse = true;
    const lh = lighthouse(st, set.lighthouse.x, set.lighthouse.y, set.lighthouse.z);
    ctx.lights.add({
      x: lh.x, y: lh.y, z: lh.z, color: '#ffe3a0', intensity: 900, distance: 220, volumetric: 0.8, // sector:lights
      pulse: (t) => 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.6), 2),
    });
  }

  // the little rock islet beside arch B: a whitewashed chapel on a plinth, huts and boats on its lee shore
  {
    const f = ctx.frame(0, 2100, 118);
    const top = highestGround(st, f.x, f.z, 46, 3);
    if (top && top.h > 3 && top.h < 40 && st.lane.clearance(top.x, top.z) > 25) {
      buildStack(st, {
        x: top.x, z: top.z, yBase: top.h - 14, yTop: top.h + 1.2, r: 9.5, rTop: 8.4, ratio: 0.9, yaw: 1.1, seed: 77.7, coarse: true,
        bulge: 0.02, dome: 0.6, strataAmp: 1.0,
      }, rng);
      chapel(st, top.x, top.h + 1.3, top.z, Math.atan2(f.rx, f.rz), 0.85);
      report.chapels++;
      set.crowns.push({ x: top.x - 6, y: top.h + 0.4, z: top.z + 5, r: 5 });
      for (const k of [0, 1]) {
        const a = (k === 0 ? 0.9 : 2.4) + Math.atan2(top.z - f.cz, top.x - f.cx);
        const hx = top.x + Math.cos(a) * 15; const hz = top.z + Math.sin(a) * 15;
        const hh = ctx.ground.heightAt(hx, hz);
        if (hh > 1 && hh < top.h) hut(st, hx, hh - 0.1, hz, a + Math.PI / 2, rng);
      }
    }
  }

  // chapels: crowns of the biggest stacks (a chapel needs a flat top), whitewashed with cypress pairs
  const crowns = [...set.crowns].filter((c) => c.r >= 10).sort((a, b) => b.r - a.r);
  let chapels = 0;
  for (const c of crowns) {
    if (chapels >= 2) break;
    if (c.y < 30 || st.lane.clearance(c.x, c.z) < 20) continue;
    chapel(st, c.x, c.y - 1.2, c.z, rng() * TAU, 0.8 + rng() * 0.25);
    chapels++;
    report.chapels++;
  }

  // more reef patches scattered in the shallows around the stacks (never near the channel)
  const nReef = Math.round(3 * Math.max(0.5, dens));
  for (let k = 0, tries = 0; k < nReef && tries < 80; tries++) {
    const s = 1320 + rng() * 900;
    const u = (rng() < 0.2 ? -1 : 1) * (60 + rng() * 120);
    const f = ctx.frame(0, s, u);
    if (!isFreeWater(st, f.x, f.z, 12, 12)) continue;
    reefPatch(st, f.x, f.z, rng, 3 + Math.floor(rng() * 2));
    st.occupied.push({ x: f.x, z: f.z, r: 14 });
    k++;
    report.reefs++;
  }
  return report;
}
