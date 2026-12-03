/**
 * Aurora Cavern (s 2481-3107): the ice tunnel's shell is the terrain pass's (painted with the course's cave ice); this module
 * builds what makes it a cave:
 *
 *  - the two mouths as thick ragged brows of rock and ice, far heavier on one shoulder, with stratified crags on and behind them
 *    that break the roof's outline into both walls, and fused ice hanging from the lips;
 *  - buttresses of fused ice at uneven intervals (columns to the water, drapes off the shoulder of the vault), their feet in
 *    glowing crystals, a lamp by each;
 *  - the relief of the ceiling (hanging masses of ice and rock), stalactites in bunches, a broken shelf of ice and falls of
 *    rubble along the feet of the walls;
 *  - the aurora, seen only where the roof is broken: two ragged patches of night with a curtain crossing each, and the real
 *    skylight, all rimmed with broken blocks, a soft shaft falling through each;
 *  - the ice and rock body of the spiral's crossing, between the entry channel above and the exit canyon below;
 *  - three places of their own along the way (cavernLandmarks.ts): the Colonnade, the Fall and the Crystal Chamber;
 *  - drifting ice dust (cosmetic family `frostmaw:motes`, dropped on medium and low).
 * Everything is slow: the beams are steady, lights breathe at 0.1 Hz at most, the dust drifts and swells slower than 0.45 Hz.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { fbm3 } from '../kit/noise';
import { buildCavernLandmarks } from './cavernLandmarks';
import { rootAt, sunk } from './cavernRoof';
import { cluster, drape, lobe, pendant } from './forms';
import { PAL, Owned, TAU, auroraMaterial, mainFrame, shared, slowPulse, worldMesh } from './kit';
import { caveUnderMaterial } from './materials';
import { lamp } from './props';
import { gridFacing } from './secrets/exterior';
import { horn } from './secrets/headland';
import { sharedOf } from './secrets/kit';
import { facets, floeSlab, icicleAt, shard } from './shapes';
import { frostTextures } from './textures';

type Tunnel = NonNullable<BuildContext['terrain']['tunnels'][number]>;

const IDENTITY = new THREE.Matrix4();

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

/** The lowest anything hung from the vault may come at |u| = share of the half width (m over the water). */
const headroom = (share: number): number => (share < 0.7 ? 8.9 : share < 0.86 ? 6.6 : 4.8);

/**
 * Buttresses of fused ice at uneven intervals, one side at a time and no two alike: thick columns that have reached the water
 * against a wall, heavy drapes bulging off the shoulder of the vault, now and then both together. Their feet stand in a few
 * glowing crystals at the water, a lamp by each.
 */
function buttresses(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  const colors = [PAL.iceGlow, PAL.auroraTeal, PAL.iceGlow, PAL.auroraViolet, PAL.auroraTeal, PAL.auroraGreen];
  let index = 0;
  let side: 1 | -1 = 1;
  for (let s = s0 + 33 + rnd() * 8; s < s1 - 34; s += 27 + rnd() * 33) {
    side = rnd() < 0.72 ? (side === 1 ? -1 : 1) : side;
    const hw = tun.halfWidthAt(s);
    const f = mainFrame(ctx, s, 0, 0);
    const kind = rnd();
    const stands = kind < 0.74;
    const hangs = kind > 0.36;
    const ice = ctx.kit.customTerrain(mats.drapeLit, f.x, f.z);
    ice.waterY = f.cy;
    if (stands) {
      const count = 2 + Math.floor(rnd() * 3);
      let z = -(count - 1) * 1.4;
      const lead = Math.floor(rnd() * count);
      for (let k = 0; k < count; k++) {
        const r = k === lead ? 1.3 + rnd() * 0.6 : 0.55 + rnd() * 0.7;
        const at = s + z + (rnd() - 0.5);
        z += 2.2 + rnd() * 1.4;
        const g = mainFrame(ctx, at, side * (tun.halfWidthAt(at) + 0.2 + r * 0.55 + rnd() * 0.3), 0);
        const roof = tun.roofHeightAt(at, side * (tun.halfWidthAt(at) - 1.1));
        // (all the way from the roof to the water: one that stopped part way read as a pale lump hung on nothing)
        lobe(ice, {
          x: g.x, z: g.z, top: rootAt(ctx, g.x, g.z, g.y, g.y + roof + 1.4, r * 1.3), bottom: g.y - 0.9, r, seed: at * 0.71 + k, waterY: g.y,
          rows: 11, seg: 7, foot: true, yaw: g.yaw, squash: 1.1 + rnd() * 0.5,
        });
      }
    }
    if (hangs) {
      const share = 0.66 + rnd() * 0.17;
      const g = mainFrame(ctx, s + (rnd() - 0.5) * 5, side * hw * share, 0);
      const width = 3 + rnd() * 4.5;
      drape(ice, {
        x: g.x, z: g.z, ax: g.rx, az: g.rz, width, low: g.y + 5.2 + rnd() * 1.8, radius: 0.85 + rnd() * 0.6, depth: 2.6, seed: (s * 53) | 0, waterY: g.y,
        top: (t) => rootAt(ctx, g.x + g.rx * t, g.z + g.rz * t, g.y, g.y + tun.roofHeightAt(s, side * hw * share + t) - 0.3, 1.6),
      });
      const cx = g.x - g.rx * side * width * 0.7; const cz = g.z - g.rz * side * width * 0.7;
      if (rnd() < 0.8) cluster(ice, cx, rootAt(ctx, cx, cz, g.y, g.y + tun.roofHeightAt(s, side * hw * (share - 0.2)) - 0.5, 0.8) - 0.6, cz, g.rx, g.rz, 4 + Math.floor(rnd() * 6), 2.4, 1 + rnd() * 2.8, g.y + 8.2, rnd);
    }
    // crystals lit from within where it meets the water
    for (let k = 0; k < 3; k++) {
      const g = mainFrame(ctx, s + (rnd() - 0.5) * 7, side * (hw + 0.55 + rnd() * 0.6), 0);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(g.x, g.y - 0.4, g.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.7, rnd() * TAU, (rnd() - 0.5) * 0.7)), new THREE.Vector3(1, 1, 1));
      shard(ctx.kit.emissive(PAL.veinGlow, 1.15, g.x, g.z), m, 0.14 + rnd() * 0.16, 0.05, 0.7 + rnd() * 1.1, 5, rnd, 0.2);
    }
    const l = mainFrame(ctx, s + 4.2, side * (hw - 3.4), 4.2);
    lamp(ctx, l.x, l.y, l.z, colors[index % colors.length]!, 280, 52, rnd, { pulse: slowPulse(0.16, index * 1.7, 0.1), volumetric: 0.05 });
    // and a quieter one across the way, so neither wall is ever lost in the dark
    const o = mainFrame(ctx, s + 17, -side * (hw - 2.2), 3.4);
    lamp(ctx, o.x, o.y, o.z, PAL.iceGlow, 190, 40, rnd, { pulse: slowPulse(0.12, index * 2.3 + 1, 0.09) });
    index++;
  }
}

/**
 * The relief of the ceiling: ragged masses of ice and dark rock hanging out of the vault into one another, deepest toward the
 * walls, so the roof is a broken thickness overhead and never a smooth tube.
 */
function ceiling(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const { s0, s1 } = tun.def;
  const step = ctx.q.quality === 'low' ? 13 : ctx.q.quality === 'medium' ? 9.5 : 7;
  let side = 1;
  for (let s = s0 + 12; s < s1 - 12; s += step * (0.55 + rnd() * 0.9)) {
    const hw = tun.halfWidthAt(s);
    side = -side;
    const share = rnd() < 0.55 ? 0.55 + rnd() * 0.38 : rnd() * 0.55;
    const u = side * hw * share;
    // (keep the holes in the roof open)
    if (skyNear(ctx, tun, s, u, 9)) continue;
    const f = mainFrame(ctx, s, u, 0);
    const roof = tun.roofHeightAt(s, u);
    const low = Math.max(roof - 0.9 - rnd() * rnd() * 2.6 - share * share * 2.2, headroom(share));
    if (roof - low < 0.8) continue;
    const g = ctx.kit.terrain('marble', f.x, f.z);
    g.waterY = f.y;
    // rooted well above the vault's nominal line: its own broken surface lies a metre or two either side of that
    const rx = 1.6 + rnd() * 2.3; const rz = 2 + rnd() * 3.2;
    const root = rootAt(ctx, f.x, f.z, f.y, f.y + roof + 2.9, Math.max(rx, rz));
    pendant(g, { x: f.x, z: f.z, top: Math.max(sunk(ctx, s, f.x, f.z, root, Math.max(rx, rz)), f.y + low + 1), bottom: f.y + low, rx, rz, yaw: f.yaw + (rnd() - 0.5) * 0.8, seed: (s * 89) | 0 });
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
        new THREE.Vector3(f.x, f.y - 0.5 + (k === 0 ? 0 : rnd() * 0.7), f.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.8, rnd() * TAU, (rnd() - 0.5) * 0.8)), new THREE.Vector3(1, 1, 1),
      );
      if (rnd() < 0.35) shard(ctx.kit.custom(mats.pale, f.x, f.z, false), m, rad, rad * 0.55, rad * (0.8 + rnd()), 6, rnd, 0.34, 2);
      else shard(ctx.kit.custom(mats.ice, f.x, f.z, false), m, rad, rad * 0.3, rad * (1 + rnd() * 2.2), 5, rnd, 0.3, 2);
    }
  }
}

/** Stalactites in bunches of very different size, flowstone columns, and a broken shelf of ice along both feet of the walls. */
function formations(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const { s0, s1 } = tun.def;
  const step = 13 / ctx.q.density;
  for (let s = s0 + 9; s < s1 - 8; s += step * (0.55 + rnd() * 0.95)) {
    const hw = tun.halfWidthAt(s);
    const u = (rnd() * 2 - 1) * hw * 0.84;
    if (skyNear(ctx, tun, s, u, 7)) continue;
    const roof = tun.roofHeightAt(s, u);
    const f = mainFrame(ctx, s, u, 0);
    const ice = ctx.kit.customTerrain(mats.drapeLit, f.x, f.z);
    ice.waterY = f.cy;
    ice.waterY = f.y;
    const low = headroom(Math.abs(u) / hw) - 0.4;
    const heavy = rnd() < 0.34 && roof - low > 2.4;
    if (heavy) {
      lobe(ice, {
        x: f.x, z: f.z, top: rootAt(ctx, f.x, f.z, f.y, f.y + roof + 0.7, 1), bottom: f.y + Math.max(low, roof - 2.4 - rnd() * 3.4), r: 0.6 + rnd() * 0.6, seed: s * 1.9, waterY: f.y,
        rows: 8, seg: 6, yaw: rnd() * TAU, squash: 0.65 + rnd() * 0.5,
      });
      ctx.kit.emissive(PAL.iceGlow, 2.2, f.x, f.z).sphereAt(f.x, f.y + Math.max(low, roof - 3.2) - 0.1, f.z, 0.1, 0.15, 0.1, 4, 3);
    }
    const hx = f.x + (heavy ? f.rx * 1.3 : 0); const hz = f.z + (heavy ? f.rz * 1.3 : 0);
    cluster(ice, hx, rootAt(ctx, hx, hz, f.y, f.y + roof + 0.1, 0.5) - 0.8, hz, rnd() < 0.5 ? f.rx : f.tx, rnd() < 0.5 ? f.rz : f.tz, 3 + Math.floor(rnd() * 6), 1.2 + rnd() * 2.6, 0.7 + rnd() * rnd() * 3.2, f.y + low, rnd);
  }
  // columns where the flowstone has reached the water, hard against the walls
  let side: 1 | -1 = 1;
  for (let s = s0 + 17; s < s1 - 14; s += (13 + rnd() * 23) / ctx.q.density) {
    side = side === 1 ? -1 : 1;
    const hw = tun.halfWidthAt(s);
    const roof = tun.roofHeightAt(s, side * (hw - 0.8));
    const full = rnd() < 0.6;
    const thick = 0.45 + rnd() * rnd() * 0.9;
    const g = mainFrame(ctx, s, side * (hw + 0.25 + thick * 0.6), 0);
    const ice = ctx.kit.customTerrain(mats.drapeLit, g.x, g.z);
    ice.waterY = g.y;
    lobe(ice, {
      x: g.x, z: g.z, top: full ? rootAt(ctx, g.x, g.z, g.y, g.y + roof + 1.6, thick * 1.3) : g.y + 2.2 + rnd() * 3.2, bottom: g.y - 0.9, r: thick, seed: s * 0.37, waterY: g.y,
      rows: full ? 9 : 5, seg: 6, foot: true, yaw: g.yaw, squash: 1 + rnd() * 0.5,
    });
  }
  // the shelf along both feet: broken slabs of different sizes with gaps between, never a band
  for (const sd of [-1, 1] as const) {
    for (let s = s0 + 3 + rnd() * 3; s < s1 - 3; ) {
      const hw = tun.halfWidthAt(s);
      const r = 0.7 + rnd() * rnd() * 1.5;
      // standing a little proud of the wall's foot, so the waterline is broken ice and not a ruled edge
      const f = mainFrame(ctx, s, sd * (hw + 0.1 + r * 0.72), 0);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(f.x, f.y - 0.22, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.22, rnd() * TAU, (rnd() - 0.5) * 0.22)),
        new THREE.Vector3(1, 1, 1),
      );
      const g = rnd() < 0.72 ? ctx.kit.custom(mats.pale, f.x, f.z, false) : ctx.kit.custom(mats.ice, f.x, f.z, false);
      floeSlab(g, m, r, 0.38 + rnd() * rnd() * 0.75, 5, rnd);
      s += (r * 1.7 + 0.8 + (rnd() < 0.22 ? 2 + rnd() * 4 : rnd() * 1.4)) / (0.4 + 0.6 * ctx.q.density);
    }
  }
}

/** [lateral m, forward of the mouth m, foot and summit over the water m, half axes, lean of the summit m]. */
type Mass = readonly [number, number, number, number, number, number, number];

/** The overhang's cross-section from the vault's edge out over the lip, up its face and back into the hill: [outward m, forward m]. */
const BROW: ReadonlyArray<readonly [number, number]> = [
  [0.1, -0.5], [0.3, 1.0], [0.7, 2.5], [1.5, 3.4], [2.6, 3.7], [3.7, 3.2], [4.9, 2.9], [6.1, 2.0], [7.1, 0.6], [7.8, -1.6], [7.6, -4.4], [6.4, -7.6],
];

/**
 * One mouth of the cavern: a single thick overhang of broken glacier ice round the opening, far heavier on one shoulder than the
 * other, snow lying on whatever of it faces up and a few contorted bands of dark rock caught in its upper face; it runs out into
 * the cliffs at both feet, with a serac tower and a rock horn beside it. Under the lip hang a few clusters of icicles of very
 * different size and two heavy drapes; the outermost columns stand in the water.
 */
function mouth(ctx: BuildContext, tun: Tunnel, s: number, dir: 1 | -1, rnd: () => number): void {
  const mats = shared(ctx);
  const clear = sharedOf(ctx).clear;
  const n = ctx.q.detail > 0.9 ? 68 : ctx.q.detail > 0.55 ? 52 : 40;
  const o = outline(tun, s, n);
  const f = mainFrame(ctx, s, 0, 0);
  const hw = tun.halfWidthAt(s);
  const tx = f.tx * dir; const tz = f.tz * dir;
  const centre = f.cy + tun.roofHeightAt(s) * 0.35;
  // the heavy shoulder: the left one at the way in, the right one at the way out
  const big: 1 | -1 = dir < 0 ? -1 : 1;
  const heart = big < 0 ? 0.27 : 0.73;
  // the way out lies under the channel that crosses over it: there the lip is slighter, takes no snow and carries nothing on top
  const above = clear.lowestOther(f.cx, f.cz, 0, s, 12);
  const covered = above > f.cy + 10 && above < f.cy + 60;
  const rows = BROW.length;
  const ring = new Float32Array(rows * (n + 1) * 3);
  for (let i = 0; i <= n; i++) {
    const px = o[i * 3]!; const py = o[i * 3 + 1]!; const pz = o[i * 3 + 2]!;
    let dx = px - f.cx; let dy = Math.max(py - centre, -1.5); let dz = pz - f.cz;
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l; dy /= l; dz /= l;
    const t = i / n;
    const thick = 0.62 + 0.75 * Math.max(0, fbm3(t * 5.2 + s, 2.9, 1.3, 2) - 0.25) * 2 + 0.7 * Math.exp(-(((t - heart) / 0.2) ** 2));
    // toward its feet it spreads out sideways into the cliffs on either hand
    const spread = Math.pow(Math.max(0, (Math.abs(t - 0.5) - 0.24) / 0.26), 1.5);
    BROW.forEach(([reach, ahead0], r) => {
      const out = covered ? reach * 0.5 : reach;
      const fwd = covered ? ahead0 * 0.7 : ahead0;
      const body = (r < 2 ? 0.3 : 1) * (covered ? 0.55 : 1);
      const lumps = fbm3(t * 11 + s * 0.1, r * 0.47, 4.4, 3) - 0.5;
      const knobs = fbm3(t * 29 + 3, r * 1.15 + s, 9.7, 2) - 0.5;
      // upright ribs and clefts down its face, so it is fluted ice and never courses of masonry
      const rib = Math.abs(Math.sin(i / n * 61 + fbm3(t * 7, r * 0.18, 5.1, 2) * 9)) - 0.55;
      let grow = r === 0 ? 0 : out * (thick - 1) + (lumps * 4.4 + knobs * 2.1) * body + spread * out * 0.95;
      grow = Math.max(grow, -0.2 - Math.max(0, out - 1) * 0.3);
      const ahead = r === 0 || r === rows - 1 ? fwd : fwd * (0.6 + 0.4 * thick) + (fbm3(t * 8, r * 0.38 + 7, s, 2) - 0.5) * 5.2 * body + rib * 1.25 * body + knobs * 1.2;
      const x = px + dx * (out + grow) + tx * ahead;
      const z = pz + dz * (out + grow) + tz * ahead;
      const raw = py + dy * (out + grow) + (r === 0 ? 0 : knobs * 1.5);
      const y = r === 0 ? raw : Math.max(sunk(ctx, s, x, z, raw, 1.4), py);
      const blocked = r > 0 && clear.blockedByOthers(x, y, z, 1.4, 0, s, undefined, 160, 1.4);
      ring.set(blocked ? [px, py, pz] : [x, y, z], (r * (n + 1) + i) * 3);
    });
  }
  const at = (r: number, i: number): [number, number, number] => { const k = (r * (n + 1) + i) * 3; return [ring[k]!, ring[k + 1]!, ring[k + 2]!]; };
  const e1 = new THREE.Vector3(); const e2 = new THREE.Vector3();
  const normalOf = (a: readonly number[], b: readonly number[], c: readonly number[]): THREE.Vector3 => {
    e1.set(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    e2.set(c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!);
    return e1.cross(e2);
  };
  let vote = 0;
  for (let r = 0; r + 1 < rows; r++) {
    for (let i = 0; i < n; i++) {
      const a = at(r, i);
      const nm = normalOf(a, at(r, i + 1), at(r + 1, i));
      vote += Math.sign(nm.x * (a[0] - f.cx + tx * 6) + nm.y * (a[1] - centre) + nm.z * (a[2] - f.cz + tz * 6));
    }
  }
  // 0 clear ice of the lip's underside, 1 glacier ice, 2 snow, 3 rock caught in it
  const parts: [number[], number[], number[], number[]] = [[], [], [], []];
  for (let i = 0; i < n; i++) {
    for (let r = 0; r + 1 < rows; r++) {
      const a = at(r, i); const bb = at(r, i + 1); const c = at(r + 1, i); const d = at(r + 1, i + 1);
      for (const tri of vote > 0 ? [[a, bb, c], [bb, d, c]] : [[a, c, bb], [bb, c, d]]) {
        const nm = normalOf(tri[0]!, tri[1]!, tri[2]!).normalize();
        const t = (i + 0.5) / n;
        // (rock only as a ragged buttress low in the heavy shoulder: laid along the crown it read as a stone deck)
        const seam = r >= 4 && r <= 8 && Math.abs(t - heart - big * 0.14 - (fbm3(r * 0.8, 1.9, s * 0.1, 2) - 0.5) * 0.1) < 0.075;
        const kind = r >= 3 && nm.y > 0.5 && !covered ? 2 : r < 3 || covered ? 0 : seam ? 3 : 1;
        for (const v of tri) parts[kind]!.push(v[0]!, v[1]!, v[2]!);
      }
    }
  }
  const belly = ctx.kit.customTerrain(mats.drape, f.cx, f.cz);
  belly.waterY = f.cy;
  facets(belly, IDENTITY, parts[0]);
  const face = ctx.kit.terrain('yachtWhite', f.cx, f.cz);
  face.waterY = f.cy;
  facets(face, IDENTITY, parts[1]);
  // (on the lowest setting the glacier's own snow stands in for it: one draw less)
  const snow = ctx.q.detail > 0.55 ? ctx.kit.customTerrain(mats.cap, f.cx, f.cz) : ctx.kit.terrain('yachtWhite', f.cx, f.cz);
  snow.waterY = f.cy;
  facets(snow, IDENTITY, parts[2]);
  const stone = ctx.kit.terrain('rock', f.cx, f.cz);
  stone.waterY = f.cy;
  facets(stone, IDENTITY, parts[3]);

  const world = (u: number, ahead: number): [number, number] => [f.cx + f.rx * u + tx * ahead, f.cz + f.rz * u + tz * ahead];
  const beside = (side: number, half: number, more = 0): number => side * (hw + half * 1.28 + more);
  // serac towers shouldering into it from both sides and one broken crown set back over the heavy shoulder
  const masses: readonly Mass[] = [
    [beside(big, 6.4), -1.8, -2, 29, 6.4, 6.0, -big * 4.2],
    [beside(-big, 4.4, 1.5), -1.2, -2, 19, 4.4, 4.8, big * 2.2],
    [big * hw * 0.62, -8.5, 11, 23.5, 6.2, 4.6, -big * 2.6],
    [big * hw * 0.34, -9.5, 12, 19.5, 4.4, 3.8, big * 1.2],
    [-big * hw * 0.42, -10, 11.5, 18, 4.8, 3.6, -big * 1.4],
  ];
  masses.forEach(([u, ahead, h0, h1, rx, rz, lean], k) => {
    if (covered && h0 > 0) return;
    const [x, z] = world(u, ahead);
    // never into another channel's air: try it lower before giving it up
    for (const part of [1, 0.74, 0.55]) {
      const top = Math.min(h0 + (h1 - h0) * part, sunk(ctx, s, x, z, f.cy + h1, Math.max(rx, rz)) - f.cy);
      if (top - h0 < 2.5 || clear.blockedColumn(x, z, f.cy + h0, f.cy + top, Math.max(rx, rz), 0, s)) continue;
      horn(ctx.kit.terrain('yachtWhite', x, z), x, z, f.cy + h0, f.cy + top, Math.max(rx, rz), (s * 31 + k * 977) | 0, f.rx * lean, f.rz * lean, 10, 13);
      break;
    }
  });
  // two horns of dark rock standing out of the hill behind
  for (const [side, more, back, high, r] of [[big, 11, -9, 40, 6.2], [-big, 8, -7, 27, 4.6]] as const) {
    const [x, z] = world(beside(side, r, more), back);
    const top = Math.min(high, sunk(ctx, s, x, z, f.cy + high, r) - f.cy);
    if (top < 12 || clear.blockedColumn(x, z, f.cy - 2, f.cy + top, r, 0, s)) continue;
    horn(ctx.kit.terrain('rock', x, z), x, z, f.cy - 2, f.cy + top, r, (s * 13 + side * 101) | 0, f.rx * -side * 2.4, f.rz * -side * 2.4, 11, 12);
  }
  // ridges of broken ice running back over the roof from the mouth, so it is never a smooth dome
  for (let k = 0; k < (covered ? 0 : 6); k++) {
    const back = 12 + rnd() * 18;
    const at2 = s - dir * back;
    const u = (rnd() * 2 - 1) * hw * 0.92;
    const base = tun.roofHeightAt(at2, u) + 1.6;
    const g0 = mainFrame(ctx, at2, u, 0);
    const want = base + 3.5 + rnd() * rnd() * 7 + (Math.sign(u) === big ? 2 : 0);
    const r = 3.4 + rnd() * 3;
    const high = Math.min(want, sunk(ctx, at2, g0.x, g0.z, g0.y + want, r) - g0.y);
    if (high - base < 1.5 || clear.blockedColumn(g0.x, g0.z, g0.y + base, g0.y + high, r, 0, at2)) continue;
    horn(ctx.kit.terrain('yachtWhite', g0.x, g0.z), g0.x, g0.z, g0.y + base - 1.5, g0.y + high, r, (at2 * 19 + k * 311) | 0, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3, 7, 11);
  }

  // columns down to the water at its two feet
  const ice = ctx.kit.customTerrain(mats.drape, f.cx, f.cz);
  ice.waterY = f.cy;
  const roof = (u: number): number => tun.roofHeightAt(s, Math.max(-hw + 0.6, Math.min(hw - 0.6, u)));
  for (const side of [-1, 1] as const) {
    const stack: ReadonlyArray<readonly [number, number]> = side === big ? [[1.6, 2.1], [4.4, 1.3], [-0.6, 1.25]] : [[2.0, 1.4], [3.8, 0.8]];
    stack.forEach(([ahead, r], k) => {
      const [x, z] = world(side * (hw + 0.2 + r * 0.65), ahead);
      lobe(ice, {
        x, z, top: f.cy + roof(side * (hw - 1.4)) + 2.4 - k * 1.3, bottom: f.cy - 0.9, r, seed: s * 0.37 + side * 3 + k * 11, waterY: f.cy,
        rows: 11, seg: 8, foot: true, yaw: f.yaw, squash: 1.2,
      });
    });
  }
  /** The lip's underside at lateral u: the column of the overhang that stands there. */
  const lip = (u: number): [number, number, number] => {
    let best = Infinity; let found = at(3, n >> 1);
    for (let i = 0; i <= n; i++) {
      const p = at(2, i);
      const off = Math.abs((p[0] - f.cx) * f.rx + (p[2] - f.cz) * f.rz - u);
      if (p[1] > f.cy + 7 && off < best) { best = off; found = p; }
    }
    return found;
  };
  // two heavy drapes of fused ice, one broad and one slight, grown out of the lip
  for (const [k, share, width, low, girth] of [[0, big * 0.5, 8.5, 8.2, 1.5], [1, -big * 0.2, 3.2, 10.2, 0.9]] as const) {
    const u0 = share * hw;
    const root = lip(u0);
    drape(ice, {
      x: root[0], z: root[2], ax: f.rx, az: f.rz, width, low: f.cy + low, radius: girth, depth: 1.2, seed: (s * 13 + k * 211) | 0, waterY: f.cy,
      top: (t) => Math.max(lip(u0 + t)[1] + 0.9, f.cy + roof(u0 + t) + 0.4),
    });
  }
  // icicles in a few clusters of very different size, one great one among them, every tip sharp; bare lip between
  const clusters: ReadonlyArray<readonly [number, number, number, number]> = [
    [big * 0.66, 18, 6.5, 6.2], [big * 0.2, 5, 1.6, 1.5], [-big * 0.45, 13, 4.6, 3.9], [-big * 0.74, 4, 1.2, 1], [big * 0.01, 3, 0.9, 2.4],
  ];
  for (const [share, count, spread, longest] of clusters) {
    const root = lip(share * hw + (rnd() - 0.5) * 2);
    for (const [along, ahead, part] of [[0, 0, 1], [spread * 0.55, 0.7, 0.45], [-spread * 0.5, -0.6, 0.6]] as const) {
      const x = root[0] + f.rx * along + tx * ahead; const z = root[2] + f.rz * along + tz * ahead;
      const y = Math.max(lip(share * hw + along)[1], f.cy + 9) + 0.35;
      cluster(ice, x, y, z, f.rx, f.rz, Math.max(2, Math.round(count * part)), spread * (0.5 + part * 0.5), longest * part, f.cy + 7.8, rnd);
    }
  }
}

/**
 * The spiral's crossing: the entry channel runs 24 m over the exit canyon. Between the exit's roof and the entry's bed stands a
 * body of rock and ice, so neither channel is ever seen from underneath.
 */
function crossing(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): void {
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
  // seen only from the exit canyon below: from the channel above it is not drawn at all, or the clear water showed its end faces
  // as a straight band and its facets as pale shapes
  const belly = owned.own(caveUnderMaterial());
  const under = ctx.kit.customTerrain(belly, mid.x, mid.z);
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
    gridFacing(ctx.kit.customTerrain(belly, mid.x, mid.z), 2, cols, face, () => [q.tx * d, 0, q.tz * d], w2);
  }
  const frost = ctx.kit.custom(shared(ctx).ice, mid.x, mid.z, false);
  for (const [x, y, z] of lows) {
    if (rnd() < 0.4) continue;
    const len = 0.5 + rnd() * rnd() * 2.8;
    icicleAt(frost, x + (rnd() - 0.5) * 3, y + 0.4, z + (rnd() - 0.5) * 3, 0.14 + len * 0.09, len, 4);
  }
}

/** A broken-open place in the ceiling: [distance into the cave as a share, lateral share of the half width, half size across and along, m]. */
const FALSE_SKIES: ReadonlyArray<readonly [string, number, number, number, number]> = [['L', 0.21, -0.2, 5.6, 8.5], ['R', 0.67, 0.24, 4.8, 7.2]];

/** Whether (s, u) lies within `reach` m of one of the holes in the roof. */
function skyNear(ctx: BuildContext, tun: Tunnel, s: number, u: number, reach: number): boolean {
  const { s0, s1 } = tun.def;
  for (const [, at, lane, ru, rs] of FALSE_SKIES) {
    const cs = s0 + (s1 - s0) * at;
    if (((s - cs) / (rs + reach * 0.5)) ** 2 + ((u - lane * tun.halfWidthAt(cs)) / (ru + reach * 0.5)) ** 2 < 1) return true;
  }
  return ctx.terrain.skylights.some((sl) => {
    const f = mainFrame(ctx, s, u, 0);
    return Math.hypot(f.x - sl.x, f.z - sl.z) < sl.radius + reach;
  });
}

/** The night sky seen through a hole in the ice: deep blue with a few steady stars. Nothing in it moves. */
function skyHoleMaterial(): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:skyHole';
  m.side = THREE.DoubleSide;
  m.fog = false;
  const p: Node = T.positionWorld;
  const cloud: Node = T.texture(t.ice, p.xz.div(23)).a;
  const grain: Node = T.texture(t.iceN, p.xz.div(9.5)).a;
  const night = new THREE.Color('#040a1c');
  const haze = new THREE.Color('#10264a');
  const star: Node = T.smoothstep(0.8, 0.9, grain).mul(0.55);
  m.colorNode = T.mix(T.vec3(night.r, night.g, night.b), T.vec3(haze.r, haze.g, haze.b), T.smoothstep(0.35, 0.8, cloud)).add(T.vec3(star));
  return m;
}

/**
 * Two places where the ice overhead has broken through: a ragged patch of night with a curtain of aurora crossing it, framed by
 * hanging blocks of the broken roof and icicles, a faint shaft of its light on the water. The aurora is only ever seen through
 * these and through the real skylight.
 */
function falseSkies(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): void {
  const { s0, s1 } = tun.def;
  const sheet = owned.own(skyHoleMaterial());
  const glow = owned.own(auroraMaterial(ctx, 0.62));
  const colors = [PAL.auroraGreen, PAL.auroraViolet];
  FALSE_SKIES.forEach(([name, at, lane, ru, rs], i) => {
    const cs = s0 + (s1 - s0) * at;
    const cu = lane * tun.halfWidthAt(cs);
    const around = 15;
    const edge: Array<{ u: number; s: number }> = [];
    for (let k = 0; k < around; k++) {
      const a = ((k + (rnd() - 0.5) * 0.7) / around) * TAU;
      const j = 0.66 + rnd() * 0.62;
      edge.push({ u: cu + Math.cos(a) * ru * j, s: cs + Math.sin(a) * rs * j });
    }
    // the patch of sky: a fan laid just under the vault
    const point = (u: number, s: number, drop: number): THREE.Vector3 => {
      const f = mainFrame(ctx, s, u, 0);
      return new THREE.Vector3(f.x, f.y + tun.roofHeightAt(s, u) - drop, f.z);
    };
    const tris: number[] = [];
    const mid = point(cu, cs, 0.75);
    const inner = edge.map((e) => point((e.u + cu) / 2, (e.s + cs) / 2, 0.72));
    const outer = edge.map((e) => point(e.u, e.s, 0.6));
    for (let k = 0; k < around; k++) {
      const n = (k + 1) % around;
      for (const v of [mid, inner[k]!, inner[n]!, inner[k]!, outer[k]!, outer[n]!, inner[k]!, outer[n]!, inner[n]!]) tris.push(v.x, v.y, v.z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    worldMesh(ctx, owned, new THREE.Mesh(geo, sheet), `frostmaw:skyHole${i}`, { cull: 360 });
    // the aurora crossing it: two soft bands lying along the hole
    const rows = 6; const cols = 14;
    const pos: number[] = []; const rib: number[] = []; const end: number[] = []; const idx: number[] = [];
    for (let band = 0; band < 2; band++) {
      const base = pos.length / 3;
      for (let c = 0; c < cols; c++) {
        const along = c / (cols - 1);
        const s = cs + (along - 0.5) * rs * (band === 0 ? 1.5 : 1.05);
        const lanes = (band - 0.5) * ru * 0.7 + Math.sin(along * 4.2 + i * 2 + band * 1.7) * ru * 0.2;
        const open = Math.sin(Math.PI * along);
        for (let r = 0; r < rows; r++) {
          const v = r / (rows - 1);
          const u = cu + lanes + (v - 0.15) * ru * (0.35 + 0.4 * open);
          const q = point(u, s, 0.9 + band * 0.07 + (1 - v) * 0.35);
          pos.push(q.x, q.y, q.z);
          // (many times the true length along the ribbon, so even a short one carries its folds of brighter and darker rays)
          rib.push((s - s0) * 19 + band * 211, 0.04 + v * 0.9, i * 2.3 + band * 1.9);
          end.push(Math.min(1, open * 1.8));
        }
      }
      for (let c = 0; c + 1 < cols; c++) for (let r = 0; r + 1 < rows; r++) {
        const a = base + c * rows + r;
        idx.push(a, a + rows, a + 1, a + 1, a + rows, a + rows + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aRib', new THREE.Float32BufferAttribute(rib, 3));
    g.setAttribute('aEnd', new THREE.Float32BufferAttribute(end, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, glow);
    mesh.renderOrder = 4;
    worldMesh(ctx, owned, mesh, `frostmaw:caveAurora${name}`, { cull: 360, ignoreBudget: true });
    brokenRim(ctx, tun, edge.map((e) => ({ u: cu + (e.u - cu) * 1.14, s: cs + (e.s - cs) * 1.14 })), rnd);
    const f = mainFrame(ctx, cs, cu, 0);
    const high = tun.roofHeightAt(cs, cu) - 1;
    const beam = ctx.fx.beam({ radiusBottom: ru * 1.35, radiusTop: ru * 0.75, height: high, color: colors[i % 2]!, intensity: 0.17, flicker: 0, nearFade: 18 });
    beam.position.set(f.x, f.y, f.z);
    worldMesh(ctx, owned, beam, `frostmaw:auroraShaft${i + 1}`, { cull: 320 });
    lamp(ctx, f.x, f.y + high - 2.4, f.z, colors[i % 2]!, 520, 62, rnd, {
      spot: aimSpot(f.x, f.y + high - 2.4, f.z, f.x, f.y, f.z, 0.6, 0.6), pulse: slowPulse(0.13, i * 2.6, 0.08), volumetric: 0.3,
    });
  });
}

/** The broken edge of a hole in the roof: hanging blocks of ice and rock round it, icicles on several. */
function brokenRim(ctx: BuildContext, tun: Tunnel, edge: ReadonlyArray<{ u: number; s: number }>, rnd: () => number): void {
  const mats = shared(ctx);
  edge.forEach((e, k) => {
    const hw = tun.halfWidthAt(e.s);
    const u = Math.max(-hw + 1.5, Math.min(hw - 1.5, e.u));
    const f = mainFrame(ctx, e.s, u, 0);
    const roof = tun.roofHeightAt(e.s, u);
    const low = Math.max(roof - 1.1 - rnd() * rnd() * 2.4, headroom(Math.abs(u) / hw));
    if (roof - low < 0.5) return;
    const g = ctx.kit.terrain('marble', f.x, f.z);
    g.waterY = f.cy;
    const rx = 1.7 + rnd() * 1.5; const rz = 1.7 + rnd() * 1.6;
    const root = rootAt(ctx, f.x, f.z, f.y, f.y + roof + 2.6, Math.max(rx, rz));
    pendant(g, { x: f.x, z: f.z, top: Math.max(sunk(ctx, e.s, f.x, f.z, root, Math.max(rx, rz)), f.y + low + 1), bottom: f.y + low, rx, rz, yaw: rnd() * TAU, seed: (e.s * 61 + k * 13) | 0 });
    if (rnd() < 0.55) {
      const ice = ctx.kit.customTerrain(mats.drapeLit, f.x, f.z);
      ice.waterY = f.cy;
      cluster(ice, f.x, f.y + low + 0.5, f.z, f.rx, f.rz, 2 + Math.floor(rnd() * 5), 1.8, 0.6 + rnd() * 2, f.y + headroom(Math.abs(u) / hw) - 0.7, rnd);
    }
  });
}

/** The aurora through the roof: a ragged hole rimmed with broken ice, a soft beam, a spot on the water. */
function skylights(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): void {
  const colors = [PAL.auroraTeal, PAL.auroraGreen, PAL.auroraViolet, PAL.auroraTeal];
  ctx.terrain.skylights.forEach((sl, i) => {
    const s = caveS(ctx, tun, sl.x, sl.z, sl.yRoof);
    const at = mainFrame(ctx, s, 0, 0);
    const floor = at.cy;
    const h = Math.max(6, sl.yRoof - floor);
    const color = colors[i % colors.length]!;
    const u = (sl.x - at.cx) * at.rx + (sl.z - at.cz) * at.rz;
    const around = 13;
    brokenRim(ctx, tun, Array.from({ length: around }, (_, k) => {
      const a = (k / around) * TAU + rnd() * 0.3;
      const r = sl.radius * (1.45 + rnd() * 0.35);
      return { u: u + Math.cos(a) * r, s: s + Math.sin(a) * r * 1.15 };
    }), rnd);
    const beam = ctx.fx.beam({ radiusBottom: sl.radius * 1.5, radiusTop: sl.radius * 0.8, height: h, color, intensity: 0.2, flicker: 0, nearFade: 26 });
    beam.position.set(sl.x, floor, sl.z);
    worldMesh(ctx, owned, beam, `frostmaw:auroraShaft${i === 0 ? 0 : i + 2}`, { cull: 380 });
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
  buttresses(ctx, tun, rnd);
  ceiling(ctx, tun, ctx.rng('cavern:ceiling'));
  formations(ctx, tun, rnd);
  rubble(ctx, tun, ctx.rng('cavern:rubble'));
  mouth(ctx, tun, tun.def.s0, -1, rnd);
  mouth(ctx, tun, tun.def.s1, 1, rnd);
  buildCavernLandmarks(ctx, tun, owned);
  crossing(ctx, tun, owned, rnd);
  falseSkies(ctx, tun, owned, ctx.rng('cavern:skies'));
  skylights(ctx, tun, owned, rnd);
  const drift = dust(ctx, tun, owned, rnd);
  ctx.addDynamic({ update: drift, dispose() { owned.dispose(); } });
};
