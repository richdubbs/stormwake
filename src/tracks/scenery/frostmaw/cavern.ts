/**
 * Aurora Cavern (s 2481-3107): the ice tunnel's shell is the terrain pass's (painted with the course's cave ice); this module
 * builds what makes it a cave:
 *
 *  - the two mouths as massive broken rims of glacier ice, snow on top, hung with icicles;
 *  - knotted ribs of ice at uneven intervals, whole or broken off part way, their feet in glowing crystals, a lamp at each;
 *  - flowstone columns, snow benches and falls of broken ice along the feet of the walls, stalactites of very different sizes;
 *  - three wispy curtains of aurora light hanging under the roof (the sky's own material, so the same registered motion);
 *  - the skylight as a ragged hole fringed with icicles, a soft shaft of aurora light falling through it;
 *  - the ice and rock body of the spiral's crossing, between the entry channel above and the exit canyon below;
 *  - drifting ice dust (cosmetic family `frostmaw:motes`, dropped on medium and low).
 * Everything is slow: the beams are steady, lights breathe at 0.1 Hz at most, the dust drifts and swells slower than 0.45 Hz.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { fbm3 } from '../kit/noise';
import { PAL, Owned, TAU, auroraMaterial, mainFrame, shared, slowPulse, worldMesh } from './kit';
import { lamp } from './props';
import { iceColumn } from './secrets/detail';
import { gridFacing } from './secrets/exterior';
import { sharedOf } from './secrets/kit';
import { icicleAt, shard } from './shapes';

type Tunnel = NonNullable<BuildContext['terrain']['tunnels'][number]>;

function caveS(ctx: BuildContext, tun: Tunnel, x: number, z: number, yRoof: number): number {
  let best = Infinity; let bs = tun.def.s0;
  for (let s = tun.def.s0; s <= tun.def.s1; s += 3) {
    const f = mainFrame(ctx, s, 0, 0);
    const d = Math.hypot(f.cx - x, f.cz - z) + 0.25 * Math.abs(f.cy + tun.roofHeightAt(s) - yRoof);
    if (d < best) { best = d; bs = s; }
  }
  return bs;
}

/** Points of the vault's outline at s, from above the left foot over the crown to above the right foot. */
function outline(tun: Tunnel, s: number, n: number): Float32Array {
  const out = new Float32Array((n + 1) * 3);
  tun.outline(s, n, out);
  return out;
}

/**
 * Ribs of broken ice standing out of the vault at uneven intervals: some span it from wall to wall, thick or slender, leaning
 * along the tunnel; others are only a buttress that has broken off part way up one side. Their feet stand in a few glowing
 * crystals at the water, and icicles hang from their undersides. No lines or bars of light.
 */
function arches(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  const colors = [PAL.auroraTeal, PAL.auroraGreen, PAL.auroraViolet, PAL.auroraTeal];
  const n = ctx.q.quality === 'low' ? 14 : 20;
  let index = 0;
  for (let s = s0 + 22; s < s1 - 16; s += 19 + rnd() * 25) {
    const centre = mainFrame(ctx, s, 0, tun.roofHeightAt(s) * 0.4);
    const bulk = 0.55 + rnd() * rnd() * 1.5;
    const spread = 0.6 + rnd() * 0.9;
    const lean = (rnd() - 0.5) * 9;
    const kind = rnd();
    const side = rnd() < 0.5 ? 0 : 1;
    const reach = kind < 0.38 ? 0.24 + rnd() * 0.2 : 2;
    // (never much broader along the tunnel than it is stout: a broad thin one reads as a pale sheet pasted on the ice)
    const wide = Math.min(spread, (reach < 1 ? 0.3 : 0.5) + bulk * 0.5);
    const pts = new Float32Array(5 * (n + 1) * 3);
    const crest: Array<[number, number, number]> = [];
    const offs: ReadonlyArray<readonly [number, number]> = [[-3.1, -0.3], [-1.7, 0.75], [0, 1.15], [1.7, 0.75], [3.1, -0.3]];
    offs.forEach(([ds, swell], r) => {
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        // how much of this rib stands here: a buttress breaks off past its reach
        const from = side === 0 ? t : 1 - t;
        const stand = Math.max(0, Math.min(1, (reach - from) / 0.1));
        const stands = from < reach - 0.03;
        const at = s + ds * wide * (0.7 + 0.6 * fbm3(i * 0.41 + s, r * 1.3, 7.1, 2)) + lean * (t - 0.5);
        const o = outline(tun, Math.max(s0 + 1, Math.min(s1 - 1, at)), n);
        let px = o[i * 3]!; let py = o[i * 3 + 1]!; let pz = o[i * 3 + 2]!;
        const c = mainFrame(ctx, at, 0, tun.roofHeightAt(at) * 0.4);
        const dx = c.x - px; const dy = c.y - py; const dz = c.z - pz;
        const l = Math.hypot(dx, dy, dz) || 1;
        const lump = fbm3(px * 0.23, py * 0.27, pz * 0.23, 3);
        const knot = Math.abs(fbm3(px * 0.51 + 9, py * 0.58, pz * 0.51, 2) - 0.5);
        // thicker at the springings, so the rib grows out of the walls; knotted, never a smooth extrusion
        const foot = 1 + 0.9 * Math.pow(Math.abs(t - 0.5) * 2, 4);
        // (up on the vault every rib stands well proud of the ceiling's own relief, and one that stops dives steeply back into
        // it: a skin lying nearly flush with the ceiling showed through it as flat pale panes)
        const proud = (0.2 + lump * 0.75) * (1 - (t - 0.5) * (t - 0.5) * 4);
        const k = swell > 0 && stands ? swell * (proud + foot * bulk * (0.15 + lump * 1.1 + knot * 3.2)) : -0.7;
        px += (dx / l) * k; py += (dy / l) * k; pz += (dz / l) * k;
        pts.set([px, py, pz], (r * (n + 1) + i) * 3);
        if (r === 2 && stand > 0.6) crest.push([px, py, pz]);
      }
    });
    gridFacing(ctx.kit.custom(mats.ice, centre.x, centre.z, false), 5, n + 1, pts, (x, y, z) => [centre.x - x, centre.y - y, centre.z - z], new Float32Array(5 * (n + 1)).fill(-1000));
    // icicles from the underside of the rib, never down into the boats' air
    const frost = ctx.kit.custom(mats.ice, centre.x, centre.z, false);
    for (const [x, y, z] of crest) {
      if (rnd() < 0.45) continue;
      const len = Math.min(0.5 + rnd() * rnd() * 3.2, y - mainFrame(ctx, s, 0, 0).cy - 8.8);
      if (len > 0.35) icicleAt(frost, x + (rnd() - 0.5), y + 0.3, z + (rnd() - 0.5), 0.12 + len * 0.09, len + 0.3, 4);
    }
    // crystals lit from within where the rib meets the water
    for (const sd of [-1, 1] as const) {
      if (reach < 1 && (sd < 0 ? 0 : 1) !== side) continue;
      const hw = tun.halfWidthAt(s);
      for (let k = 0; k < 3; k++) {
        const f = mainFrame(ctx, s + lean * sd * 0.5 + (rnd() - 0.5) * 4, sd * (hw + 0.55 + rnd() * 0.5), 0);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(f.x, f.cy - 0.4, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.7, rnd() * TAU, (rnd() - 0.5) * 0.7)), new THREE.Vector3(1, 1, 1));
        shard(ctx.kit.emissive(PAL.veinGlow, 1.15, f.x, f.z), m, 0.14 + rnd() * 0.16, 0.05, 0.7 + rnd() * 1.1, 5, rnd, 0.2);
      }
    }
    const top = crest[Math.floor(crest.length / 2)];
    const hang = mainFrame(ctx, s, 0, tun.roofHeightAt(s) - 3.4);
    lamp(ctx, top ? top[0] : hang.x, top ? top[1] - 2.4 : hang.y, top ? top[2] : hang.z, colors[index % colors.length]!, 300, 56, rnd, { pulse: slowPulse(0.16, index * 1.7, 0.1), volumetric: 0.05 });
    index++;
  }
}

/** Broken ice heaped along both feet of the walls, in uneven falls with bare stretches between. */
function rubble(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  for (let s = s0 + 9; s < s1 - 8; s += (8 + rnd() * 17) / ctx.q.density) {
    const sd = rnd() < 0.5 ? -1 : 1;
    const hw = tun.halfWidthAt(s);
    const count = 3 + Math.floor(rnd() * 5);
    for (let k = 0; k < count; k++) {
      const rad = k === 0 ? 0.9 + rnd() * 1.1 : 0.3 + rnd() * 0.7;
      const f = mainFrame(ctx, s + (rnd() - 0.5) * 7, sd * (hw + rad * 1.2 + 0.15 + rnd() * 0.7), 0);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(f.x, f.cy - 0.5 + (k === 0 ? 0 : rnd() * 0.7), f.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.8, rnd() * TAU, (rnd() - 0.5) * 0.8)), new THREE.Vector3(1, 1, 1),
      );
      if (rnd() < 0.35) shard(ctx.kit.custom(mats.pale, f.x, f.z, false), m, rad, rad * 0.55, rad * (0.8 + rnd()), 6, rnd, 0.34, 2);
      else shard(ctx.kit.custom(mats.ice, f.x, f.z, false), m, rad, rad * 0.3, rad * (1 + rnd() * 2.2), 5, rnd, 0.3, 2);
    }
  }
}

/** Stalactite clusters of mixed size from the roof, flowstone columns and snow benches along the walls. */
function formations(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  const q = createTrackSample();
  const step = 9.5 / ctx.q.density;
  for (let s = s0 + 7; s < s1 - 6; s += step * (0.7 + rnd() * 0.7)) {
    const hw = tun.halfWidthAt(s);
    const u = (rnd() * 2 - 1) * hw * 0.86;
    const along = rnd() * 4;
    const big = rnd() < 0.28;
    const count = 3 + Math.floor(rnd() * 5);
    for (let k = 0; k < count; k++) {
      const uu = u + (rnd() - 0.5) * (big ? 3.4 : 2.6);
      const ss = s + along + (rnd() - 0.5) * 3.4;
      const roof = tun.roofHeightAt(ss, uu);
      const f = mainFrame(ctx, ss, uu, 0);
      const len = Math.max(0.5, Math.min(k === 0 && big ? 4 + rnd() * 4 : 0.6 + rnd() * rnd() * 3.4, roof - 8.2));
      const g = ctx.kit.custom(mats.ice, f.x, f.z, false);
      icicleAt(g, f.x, f.y + roof + 0.5, f.z, 0.13 + len * (k === 0 && big ? 0.17 : 0.085), len + 0.5, k === 0 && big ? 6 : 4);
      if (k === 0 && rnd() < 0.5) ctx.kit.emissive(PAL.iceGlow, 2.2, f.x, f.z).sphereAt(f.x, f.y + roof - len, f.z, 0.11, 0.17, 0.11, 4, 3);
    }
  }
  // columns where the flowstone has reached the water, hard against the walls
  let side: 1 | -1 = 1;
  for (let s = s0 + 17; s < s1 - 14; s += (9 + rnd() * 19) / ctx.q.density) {
    side = side === 1 ? -1 : 1;
    const hw = tun.halfWidthAt(s);
    const f = mainFrame(ctx, s, side * (hw + 0.3), 0);
    const roof = tun.roofHeightAt(s, side * (hw - 0.8));
    const full = rnd() < 0.6;
    const top = full ? roof + 2.2 : 2.5 + rnd() * 3.5;
    const thick = 0.55 + rnd() * rnd() * 1.1;
    const g0 = mainFrame(ctx, s, side * (hw + 0.1 + thick * 0.5), 0);
    iceColumn(ctx.kit.custom(mats.ice, g0.x, g0.z, false), g0.x, g0.z, f.cy - 2, f.cy + top, thick, s * 0.37, -1000, full ? 7 : 4, 7);
    if (full && rnd() < 0.45) {
      const g1 = mainFrame(ctx, s + 1.6 + rnd() * 1.6, side * (hw + 0.7 + rnd() * 0.6), 0);
      iceColumn(ctx.kit.custom(mats.ice, g1.x, g1.z, false), g1.x, g1.z, g1.cy - 2, g1.cy + top * (0.5 + rnd() * 0.45), thick * 0.55, s * 0.91, -1000, 5, 6);
    }
    for (let k = 0; k < 3; k++) {
      const g = mainFrame(ctx, s + (rnd() - 0.5) * 6, side * (hw + 0.2 + rnd() * 0.5), 0);
      shard(ctx.kit.custom(mats.ice, g.x, g.z, false), new THREE.Matrix4().makeTranslation(g.x, g.cy - 0.8, g.z), 0.55, 0.2, 1.4 + rnd() * 2.2, 5, rnd, 0.24);
    }
  }
  // snow banked along both feet
  for (const sd of [-1, 1] as const) {
    const stations: number[] = [];
    for (let s = s0 + 2; s <= s1 - 2; s += ctx.q.quality === 'low' ? 12 : 6.5) stations.push(s);
    const cols = 4;
    const pts = new Float32Array(stations.length * cols * 3);
    stations.forEach((s, i) => {
      ctx.spline.sampleAt(0, s, 0, q);
      const hw = q.halfWidth;
      const edge = q.cy + sd * hw * q.bankTan;
      const n = fbm3(s * 0.13, sd * 4.7, 2.2, 3);
      ([[hw - 0.12, -0.5], [hw - 0.28, 0.2 + n * 0.25], [hw + 0.15, 0.35 + n * 1.15], [hw + 1.3, 0.5 + n * 2.2]] as const).forEach(([u, h], c) => {
        pts.set([q.cx + q.rx * u * sd, edge + h, q.cz + q.rz * u * sd], (i * cols + c) * 3);
      });
    });
    const mid = mainFrame(ctx, (s0 + s1) / 2, 0, 0);
    gridFacing(ctx.kit.custom(mats.paint('snow'), mid.x, mid.z, false), stations.length, cols, pts, () => [0, 1, 0], new Float32Array(stations.length * cols).fill(-1000));
  }
}

/** A massive broken rim of ice round one mouth of the cavern. */
function mouth(ctx: BuildContext, tun: Tunnel, s: number, dir: 1 | -1, rnd: () => number): void {
  const clear = sharedOf(ctx).clear;
  const n = 26;
  const o = outline(tun, s, n);
  const f = mainFrame(ctx, s, 0, tun.roofHeightAt(s) * 0.35);
  const tx = f.tx * dir; const tz = f.tz * dir;
  // the rim: a thick continuous body round the opening, broken by noise
  const rows = 5;
  const ring = new Float32Array(rows * (n + 1) * 3);
  const profile: ReadonlyArray<readonly [number, number]> = [[0.2, -0.35], [1.6, 2.3], [4.8, 2.6], [7.6, 0.4], [6.2, -3.4]];
  for (let i = 0; i <= n; i++) {
    const px = o[i * 3]!; const py = o[i * 3 + 1]!; const pz = o[i * 3 + 2]!;
    let dx = px - f.x; let dy = Math.max(py - f.y, -1.5); let dz = pz - f.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l; dy /= l; dz /= l;
    profile.forEach(([out, fwd], r) => {
      const k = fbm3(i * 0.31 + r * 1.9 + s, r * 2.3, 4.4, 3) - 0.5;
      const k2 = fbm3(i * 0.83 + s, r * 1.1, 9.7, 2) - 0.5;
      const grow = r === 0 ? 0 : k * 4.6 + k2 * 2.2;
      const x = px + dx * (out + grow) + tx * (fwd + k2 * 2.4); const y = py + dy * (out + grow) + (r === 0 ? 0 : k2); const z = pz + dz * (out + grow) + tz * (fwd + k2 * 2.4);
      const blocked = r > 0 && clear.blockedByOthers(x, y, z, 1.4, 0, s, undefined, 160, 1.4);
      ring.set(blocked ? [px, py, pz] : [x, y, z], (r * (n + 1) + i) * 3);
    });
  }
  const rim = ctx.kit.terrain('yachtWhite', f.x, f.z);
  rim.waterY = f.cy;
  gridFacing(rim, rows, n + 1, ring, (x, y, z) => [x - f.x + tx * 6, y - f.y, z - f.z + tz * 6], new Float32Array(rows * (n + 1)).fill(f.cy));
  // icicles hanging from the lip of the arch
  const frost = ctx.kit.custom(shared(ctx).ice, f.x, f.z, false);
  for (let i = 4; i <= n - 4; i++) {
    const px = o[i * 3]!; const py = o[i * 3 + 1]!; const pz = o[i * 3 + 2]!;
    for (let k = 0; k < 2; k++) {
      const jx = (rnd() - 0.5) * 2.2;
      const x = px + f.rx * jx + tx * (1.1 + rnd() * 1.6); const z = pz + f.rz * jx + tz * (1.1 + rnd() * 1.6);
      const len = Math.max(0.4, Math.min(0.8 + rnd() * rnd() * 3.6, py - f.cy - 8.6));
      icicleAt(frost, x, py + 0.35, z, 0.14 + len * 0.085, len, 5);
    }
  }
}

/**
 * The spiral's crossing: the entry channel runs 24 m over the exit canyon. Between the exit's roof and the entry's bed stands a
 * body of rock and ice, so neither channel is ever seen from underneath.
 */
function crossing(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const s0 = tun.def.s0;
  const from = s0 + 2;
  const to = s0 + 104;
  const exitRoof = (x: number, z: number): number => {
    let best = Infinity; let y = -1000;
    for (let s = tun.def.s1 - 110; s <= tun.def.s1 + 40; s += 3) {
      const f = mainFrame(ctx, s, 0, 0);
      const d = (f.cx - x) ** 2 + (f.cz - z) ** 2;
      if (d < best) { best = d; y = f.cy + tun.def.height; }
    }
    return best < 55 * 55 ? y : -1000;
  };
  const q = createTrackSample();
  const stations: number[] = [];
  for (let s = from; s <= to; s += 4) stations.push(s);
  const shares = [-1, -1.08, -0.82, -0.5, -0.17, 0.17, 0.5, 0.82, 1.08, 1];
  const cols = shares.length;
  const pts = new Float32Array(stations.length * cols * 3);
  const wy = new Float32Array(stations.length * cols);
  const lows: Array<[number, number, number]> = [];
  stations.forEach((s, i) => {
    ctx.spline.sampleAt(0, s, 0, q);
    const hw = q.halfWidth + 6.5;
    shares.forEach((f, c) => {
      const u = f * hw;
      const x = q.cx + q.rx * u; const z = q.cz + q.rz * u;
      const water = q.cy + Math.max(-q.halfWidth, Math.min(q.halfWidth, u)) * q.bankTan;
      const roof = exitRoof(x, z);
      const floor = roof > -999 ? Math.min(water - 2.2, roof + 3.6) : water - 11;
      let y: number;
      if (Math.abs(f) === 1) y = water - 1.1;
      else if (Math.abs(f) > 1.01) y = (water - 1.1 + floor) / 2;
      else y = Math.min(water - 1.2, floor + 4.2 * (fbm3(x * 0.15, 4.1, z * 0.15, 3) - 0.5) + 1.4 * (fbm3(x * 0.4, 1.1, z * 0.4, 2) - 0.5));
      pts.set([x, y, z], (i * cols + c) * 3);
      wy[i * cols + c] = y - 7;
      if (Math.abs(f) < 0.9 && roof > -999 && c % 2 === 0) lows.push([x, y, z]);
    });
  });
  const mid = mainFrame(ctx, (from + to) / 2, 0, 0);
  const under = ctx.kit.terrain('marble', mid.x, mid.z);
  gridFacing(under, stations.length, cols, pts, (_x, y) => [0, y > mid.cy - 3 ? 0.2 : -1, 0], wy);
  // its two ends
  for (const i of [0, stations.length - 1]) {
    const face = new Float32Array(2 * cols * 3);
    const w2 = new Float32Array(2 * cols);
    ctx.spline.sampleAt(0, stations[i]!, 0, q);
    for (let c = 0; c < cols; c++) {
      face.set(pts.subarray((i * cols + c) * 3, (i * cols + c) * 3 + 3), c * 3);
      // (under the banked water of the spiral at this column, so the face never stands over it)
      const water = q.cy + Math.max(-q.halfWidth, Math.min(q.halfWidth, shares[c]! * (q.halfWidth + 6.5))) * q.bankTan;
      face.set([pts[(i * cols + c) * 3]!, water - 1.8, pts[(i * cols + c) * 3 + 2]!], (cols + c) * 3);
      w2[c] = w2[cols + c] = wy[i * cols + c]!;
    }
    const d = i === 0 ? -1 : 1;
    gridFacing(ctx.kit.terrain('yachtWhite', mid.x, mid.z), 2, cols, face, () => [q.tx * d, 0, q.tz * d], w2);
  }
  const frost = ctx.kit.custom(shared(ctx).ice, mid.x, mid.z, false);
  for (const [x, y, z] of lows) {
    if (rnd() < 0.4) continue;
    const len = 0.5 + rnd() * rnd() * 2.8;
    icicleAt(frost, x + (rnd() - 0.5) * 3, y + 0.4, z + (rnd() - 0.5) * 3, 0.14 + len * 0.09, len, 4);
  }
}

/** Three wispy curtains of aurora light hanging under the roof, folding as they go. */
function curtains(ctx: BuildContext, tun: Tunnel, owned: Owned): void {
  const { s0, s1 } = tun.def;
  const material = owned.own(auroraMaterial(ctx, 0.3));
  const lanes: ReadonlyArray<readonly [string, number, number, number]> = [['L', -0.52, 0.9, 5.4], ['R', 0.46, 2.6, 4.6], ['C', -0.04, 4.4, 3.2]];
  for (const [name, lane, phase, drop] of lanes) {
    const cols = Math.ceil((s1 - s0 - 20) / 5);
    const rows = 6;
    const pos = new Float32Array(cols * rows * 3);
    const rib = new Float32Array(cols * rows * 3);
    const end = new Float32Array(cols * rows);
    for (let i = 0; i < cols; i++) {
      const s = s0 + 10 + (i / (cols - 1)) * (s1 - s0 - 20);
      const hw = tun.halfWidthAt(s);
      const u = hw * (lane + 0.2 * Math.sin(s * 0.047 + phase) + 0.07 * Math.sin(s * 0.151 + phase * 2));
      const roof = tun.roofHeightAt(s, u);
      const hang = drop * (0.55 + 0.45 * Math.sin(s * 0.083 + phase * 3));
      const ends = Math.min(1, Math.min(i, cols - 1 - i) / 7);
      for (let j = 0; j < rows; j++) {
        const v = j / (rows - 1);
        // v = 0 is the bright lower hem, 1 the faded top against the roof
        const sway = Math.sin(s * 0.21 + v * 2.6 + phase) * 0.8 * (1 - v);
        const f = mainFrame(ctx, s, u + sway, 0);
        pos.set([f.x, f.y + Math.max(8.4, roof - 0.25 - hang * (1 - v) * ends), f.z], (i * rows + j) * 3);
        rib.set([s - s0 + phase * 37, 0.1 + v * 0.88, phase], (i * rows + j) * 3);
        end[i * rows + j] = ends;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i + 1 < cols; i++) for (let j = 0; j + 1 < rows; j++) {
      const a = i * rows + j; const b = a + 1; const d = a + rows; const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRib', new THREE.BufferAttribute(rib, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    worldMesh(ctx, owned, mesh, `frostmaw:caveAurora${name}`, { ignoreBudget: true });
  }
}

/** The aurora through the roof: a ragged hole rimmed with lit ice, a soft beam, a spot on the water. */
function skylights(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): void {
  const colors = [PAL.auroraTeal, PAL.auroraGreen, PAL.auroraViolet, PAL.auroraTeal];
  ctx.terrain.skylights.forEach((sl, i) => {
    const s = caveS(ctx, tun, sl.x, sl.z, sl.yRoof);
    const floor = mainFrame(ctx, s, 0, 0).cy;
    const h = Math.max(6, sl.yRoof - floor);
    const color = colors[i % colors.length]!;
    const frost = ctx.kit.custom(shared(ctx).ice, sl.x, sl.z, false);
    const rim = ctx.kit.emissive(color, 1.5, sl.x, sl.z);
    const around = 17;
    for (let k = 0; k < around; k++) {
      const a = (k / around) * TAU + rnd() * 0.2;
      const r = sl.radius * (1.12 + rnd() * 0.34);
      const x = sl.x + Math.cos(a) * r; const z = sl.z + Math.sin(a) * r;
      const y = sl.yRoof - 0.25 - rnd() * 0.5;
      const len = 0.5 + rnd() * rnd() * 2.4;
      icicleAt(frost, x, y + 0.5, z, 0.24 + len * 0.12, len + 0.4, 4);
      // a few grains of the sky's colour caught in the broken rim
      if (k % 3 === 0) rim.sphereAt(sl.x + Math.cos(a) * r * 0.9, y + 0.2 + rnd() * 0.3, sl.z + Math.sin(a) * r * 0.9, 0.2, 0.14, 0.2, 5, 3);
    }
    const beam = ctx.fx.beam({ radiusBottom: sl.radius * 2.0, radiusTop: sl.radius * 0.9, height: h, color, intensity: 0.34, flicker: 0, nearFade: 16 });
    beam.position.set(sl.x, floor, sl.z);
    worldMesh(ctx, owned, beam, `frostmaw:auroraShaft${i}`, { cull: 380 });
    lamp(ctx, sl.x, sl.yRoof - 3, sl.z, color, 1000, 90, rnd, {
      spot: aimSpot(sl.x, sl.yRoof - 3, sl.z, sl.x, floor, sl.z, 0.5, 0.55), pulse: slowPulse(0.15, i * 2.1, 0.08), volumetric: 0.4,
    });
    lamp(ctx, sl.x, floor + 6, sl.z, color, 280, 46, rnd, { pulse: slowPulse(0.15, i * 2.1 + 1, 0.08), volumetric: 0.1 });
  });
}

/** Ice dust in the cave air: tiny soft grains that fade out close to the camera, never a shard of paper in the eye. */
function dust(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): DynamicPart['update'] {
  const { s0, s1 } = tun.def;
  const count = Math.max(40, Math.round(230 * ctx.q.density));
  const geo = owned.own(new THREE.OctahedronGeometry(0.052, 0));
  const mat = owned.own(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  mat.name = 'frostmaw:mote';
  const c = new THREE.Color(PAL.lanternCore);
  const dist: Node = T.length(T.cameraPosition.sub(T.positionWorld));
  mat.colorNode = T.vec3(c.r, c.g, c.b).mul(1.25);
  mat.opacityNode = T.smoothstep(7.0, 22.0, dist).mul(0.62);
  const motes = new THREE.InstancedMesh(geo, mat, count);
  motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  motes.frustumCulled = false;
  worldMesh(ctx, owned, motes, 'frostmaw:motes', { cull: 260 });
  const mx = new Float32Array(count); const my = new Float32Array(count); const mz = new Float32Array(count);
  const mph = new Float32Array(count); const msz = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const s = s0 + rnd() * (s1 - s0);
    const hw = tun.halfWidthAt(s);
    const u = (rnd() * 2 - 1) * hw * 0.85;
    const roof = tun.roofHeightAt(s, u);
    const f = mainFrame(ctx, s, u, 0);
    mx[i] = f.x; my[i] = f.y + 2.5 + rnd() * Math.max(2, roof - 5); mz[i] = f.z; mph[i] = rnd() * TAU; msz[i] = 0.55 + rnd() * 0.9;
  }
  const m = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
  const pose = (t: number): void => {
    for (let i = 0; i < count; i++) {
      const ph = mph[i]!;
      p.set(mx[i]! + 0.9 * Math.sin(t * 0.21 + ph), my[i]! + 0.7 * Math.sin(t * 0.17 + ph * 1.3), mz[i]! + 0.9 * Math.cos(t * 0.19 + ph));
      // swell, never a blink: size 0.65..1.0 of its value over a period of 5 to 9 s
      const k = msz[i]! * (0.82 + 0.18 * Math.sin(t * 0.9 + ph));
      sc.set(k, k, k);
      motes.setMatrixAt(i, m.compose(p, q, sc));
    }
    motes.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  let acc = 1;
  return (dt, time) => { acc += dt; if (acc < 1 / 15) return; acc = 0; pose(time); };
}

export const buildFrostmawCavern: SceneryModule = (ctx) => {
  const tun = ctx.terrain.tunnels.find((t) => t.def.kind === 'cave' && t.def.branch === 0);
  if (!tun) return;
  const owned = new Owned();
  const rnd = ctx.rng('cavern');
  arches(ctx, tun, rnd);
  formations(ctx, tun, rnd);
  rubble(ctx, tun, ctx.rng('cavern:rubble'));
  mouth(ctx, tun, tun.def.s0, -1, rnd);
  mouth(ctx, tun, tun.def.s1, 1, rnd);
  crossing(ctx, tun, rnd);
  curtains(ctx, tun, owned);
  skylights(ctx, tun, owned, rnd);
  const drift = dust(ctx, tun, owned, rnd);
  ctx.addDynamic({ update: drift, dispose() { owned.dispose(); } });
};
