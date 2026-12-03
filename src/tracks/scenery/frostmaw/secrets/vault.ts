/**
 * THE ICE-BRIDGE VAULT (route 4, 'jump' / jump): a hot-spring cavern behind a ledge 18 m over the main's water, reached by the feeder
 * ramp plus a timed Surge Vault (routes.ts FROST_VAULT_RAMP, FROST_VAULT_LEDGE_M). The biggest route and the richest.
 *
 * WHAT YOU SEE. From the main: a great tongue of glacier ice reaches out over the left side of the bay, its underside broken into
 * hanging blocks and clumps of icicles, a fat snow cap along its edges, carried on piers standing outside the main's lane that
 * throw thick arches up and in beneath it, and rooted in the headland behind; steam plumes rise from the hot springs
 * on it, and its lit rim glows 18 m up: a place a boat can only reach by flying. Beyond the bank: a vaulted cavern of broken lit
 * ice with thick arches, columns and snow banks, thin lit rims and an ice lantern every 12 m, steam vents, steady cyan lights.
 * Outside, the cavern is a massif of glacier ice.
 *
 * CLUE: `frost:vault:plume`, the tall steam plume over the ledge. The cavern and the other vents are `frost:vault:...` too.
 */
import * as THREE from 'three/webgpu';
import { FROST_VAULT_LEDGE_M } from '../../../layouts/frostmaw/routes';
import { createTrackSample } from '../../../../core/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { shared } from '../kit';
import { boulder } from '../shapes';
import { buildHallDetail, hangIcicle, kerbRubble } from './detail';
import { buildMassif, gridFacing } from './exterior';
import {
  Owned, ICE, addLights, buildEdges, buildShell, cullAsRoom, kitSink, type Clearance, type Room, type Sink, type RoomBuilder, type ShellOptions,
} from './kit';

/** The vents: [route distance relative to the mouth, lateral offset in half widths], and the plume's size. */
export const VAULT_VENTS = {
  at: [[-14, 1.25], [42, -1.2], [118, 1.2]] as ReadonlyArray<readonly [number, number]>,
  radius: 3.6, height: 15, tint: '#f2fdff',
} as const;
/** The ice bridge under the ledge's water: reach past the water edge, depth of the lip, depth of the belly at the tip and at the root, m. */
export const VAULT_DECK = { beyond: 2.6, lip: -0.8, tip: -3.4, root: -7.4 } as const;
/** The deck and the omitted terrain rows reach this far (m) past the wall's crossing. */
export const VAULT_DECK_OVER_M = 8;
export const VAULT_PROFILE = { crownH: 36, spring: 0.55, squareness: 2.6, closure: 1, gap: 1.4 } as const;

/** The ice bridge under the ledge's water, from the lip to a little past the wall, with its fringe, snow lips and buttresses. */
export function buildDeck(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, s1: number): number {
  const n = Math.max(3, Math.ceil(s1 / 3.5) + 1);
  const shares = [-1, -1.06, -0.9, -0.62, -0.28, 0, 0.28, 0.62, 0.9, 1.06, 1];
  const cols = shares.length;
  const pts = new Float32Array(n * cols * 3);
  const wy = new Float32Array(n * cols);
  const q = createTrackSample();
  const rnd = ctx.rng('frost:vault:bridge');
  for (let i = 0; i < n; i++) {
    const s = (s1 * i) / (n - 1);
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const hw = q.halfWidth;
    const root = Math.min(1, s / Math.max(1, s1 - 8));
    const belly = VAULT_DECK.tip + (VAULT_DECK.root - VAULT_DECK.tip) * root * root;
    shares.forEach((f, c) => {
      const edge = Math.abs(f) >= 0.9;
      const u = edge ? Math.sign(f) * (hw + VAULT_DECK.beyond * (Math.abs(f) > 1.01 ? 1 : Math.abs(f) === 1 ? 0.55 : 0.5)) : f * hw;
      let h: number;
      if (Math.abs(f) === 1) h = VAULT_DECK.lip;
      else if (Math.abs(f) > 1.01) h = -2.1;
      else if (Math.abs(f) === 0.9) h = belly * 0.86 - 0.6;
      else if (Math.abs(f) > 0.5) h = belly;
      else h = belly * (0.62 + 0.22 * Math.abs(f)); // the belly arches up between the two keels
      const x = q.cx + q.rx * u;
      const z = q.cz + q.rz * u;
      if (h < -1.5) h -= 2.1 * Math.max(0, fbm3(x * 0.13, h * 0.2, z * 0.13, 3) - 0.34) + 0.6 * fbm3(x * 0.4, 3, z * 0.4, 2);
      const k = (i * cols + c) * 3;
      pts[k] = x; pts[k + 1] = q.cy + u * q.bankTan + h; pts[k + 2] = z;
      // the shader reads the belly as if its water stood well below: the pale lit tint, no wet foot
      wy[i * cols + c] = q.cy + u * q.bankTan - 13;
    });
  }
  // the tongue itself is broken blue ice, not smooth hall paint: its flanks are the glacier's own face, its belly the cave's ice
  ctx.spline.sampleAt(room.branch, s1 / 2, 0, q);
  const b = ctx.kit.terrain('marble', q.cx, q.cz);
  const flank = sink.massif();
  const before = b.triangleCount + flank.triangleCount;
  for (const [g, c0, c1] of [[flank, 0, 2], [b, 2, cols - 3], [flank, cols - 3, cols - 1]] as const) {
    const w = c1 - c0 + 1;
    const part = new Float32Array(n * w * 3);
    const pw = new Float32Array(n * w);
    for (let i = 0; i < n; i++) {
      part.set(pts.subarray((i * cols + c0) * 3, (i * cols + c1 + 1) * 3), i * w * 3);
      pw.set(wy.subarray(i * cols + c0, i * cols + c1 + 1), i * w);
    }
    gridFacing(g, n, w, part, (x, y, z) => {
      ctx.spline.sampleAt(room.branch, s1 / 2, 0, q);
      return [(x - q.cx) * 0.15, y > q.cy - 1.5 ? 1 : -1, (z - q.cz) * 0.15];
    }, pw);
  }
  // the broken lip at the tip
  const tip = new Float32Array(2 * cols * 3);
  const tw = new Float32Array(2 * cols);
  ctx.spline.sampleAt(room.branch, 0, 0, q);
  const tx = q.tx; const tz = q.tz;
  for (let c = 0; c < cols; c++) {
    tip.set([pts[c * 3]!, pts[c * 3 + 1]!, pts[c * 3 + 2]!], c * 3);
    const jag = 0.4 + 2.2 * rnd();
    tip.set([q.cx + q.rx * shares[c]! * q.halfWidth * 0.8 - tx * jag, q.cy - 1.7, q.cz + q.rz * shares[c]! * q.halfWidth * 0.8 - tz * jag], (cols + c) * 3);
    tw[c] = tw[cols + c] = wy[c]!;
  }
  gridFacing(b, 2, cols, tip, () => [-tx, -0.2, -tz], tw);
  // the height of the belly itself (under the route's water) at route distance `at` and share `f` of the half width
  const under = (at: number, f: number): number => {
    const fi = Math.max(0, Math.min(n - 1.001, (at / s1) * (n - 1)));
    const i = Math.floor(fi); const ti = fi - i;
    let c = 1;
    while (c < cols - 3 && shares[c + 1]! < f) c++;
    const tc = Math.max(0, Math.min(1, (f - shares[c]!) / (shares[c + 1]! - shares[c]!)));
    const y = (r: number, k: number): number => pts[(r * cols + k) * 3 + 1]!;
    return (y(i, c) * (1 - tc) + y(i, c + 1) * tc) * (1 - ti) + (y(i + 1, c) * (1 - tc) + y(i + 1, c + 1) * tc) * ti;
  };
  brokenUnderside(ctx, room, sink, s1, under);
  // icicles in crowded clumps of very unequal length under both keels
  for (let s = 2 + rnd() * 3; s < s1 - 4; s += 2.2 + rnd() * rnd() * 7) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    for (const sd of [-1, 1] as const) {
      if (rnd() < 0.3) continue;
      const clump = 2 + Math.floor(rnd() * 4);
      const big = 1.2 + rnd() * rnd() * 4.6;
      for (let c = 0; c < clump; c++) {
        const u = sd * (q.halfWidth * (0.74 + rnd() * 0.34));
        const along = (rnd() - 0.5) * 2.2;
        const x = q.cx + q.rx * u + q.tx * along; const z = q.cz + q.rz * u + q.tz * along;
        const root = Math.min(1, s / s1);
        const y = q.cy + u * q.bankTan + VAULT_DECK.tip + (VAULT_DECK.root - VAULT_DECK.tip) * root * root * 0.9 - 0.2;
        const len = Math.max(0.7, big * (c === 0 ? 1 : 0.2 + rnd() * 0.6));
        const g = sink.paint(ICE.shell[0][2]);
        g.waterY = y - 14;
        hangIcicle(g, x, y, z, 0.16 + len * 0.085, len, 4);
      }
    }
  }
  // snow cap: a fat rounded bank lying along both water edges and curling over them
  for (const sd of [-1, 1] as const) {
    const m = 5;
    const lip = new Float32Array(n * m * 3);
    const lw = new Float32Array(n * m).fill(-1000);
    for (let i = 0; i < n; i++) {
      const s = (s1 * i) / (n - 1);
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const hw = q.halfWidth;
      const k = fbm3(s * 0.14, sd * 7, 2, 2);
      const k2 = fbm3(s * 0.31, sd * 3, 5, 2) - 0.5;
      ([[0.5, -0.7], [0.95, 0.3 + k * 1.1], [1.9, 0.5 + k * 1.5], [VAULT_DECK.beyond + 0.45 + k2, 0.35 + k2 * 0.8], [VAULT_DECK.beyond + 0.65 + k2, -0.6 - k * 0.9]] as const).forEach(([o, h], c) => {
        const u = sd * (hw + o);
        lip.set([q.cx + q.rx * u, q.cy + u * q.bankTan + h, q.cz + q.rz * u], (i * m + c) * 3);
      });
    }
    ctx.spline.sampleAt(room.branch, s1 / 2, 0, q);
    const snow = ctx.kit.custom(shared(ctx).pale, q.cx, q.cz, false);
    const ox = q.rx * sd; const oz = q.rz * sd;
    gridFacing(snow, n, m, lip, () => [ox * 0.25, 1, oz * 0.25], lw);
  }
  buttresses(ctx, clear, room, sink, s1);
  bankFall(ctx, room, sink, s1);
  return b.triangleCount + flank.triangleCount - before;
}

/** Height of the bridge's belly under the route's centre-line water at route distance `s`, m (negative). */
function bellyAt(s: number, s1: number): number {
  const root = Math.min(1, s / Math.max(1, s1 - 8));
  return VAULT_DECK.tip + (VAULT_DECK.root - VAULT_DECK.tip) * root * root;
}

/** Broken blocks of ice calving half out of the underside: no smooth hull anywhere. */
function brokenUnderside(ctx: BuildContext, room: Room, sink: Sink, s1: number, under: (s: number, f: number) => number): void {
  const rnd = ctx.rng('frost:vault:under');
  const q = createTrackSample();
  ctx.spline.sampleAt(room.branch, s1 / 2, 0, q);
  const dark = ctx.kit.terrain('marble', q.cx, q.cz);
  dark.waterY = -1000;
  const ice = sink.massif();
  ice.waterY = -1000;
  const m = new THREE.Matrix4(); const e = new THREE.Euler(); const quat = new THREE.Quaternion();
  let k3 = 0;
  for (let s = 2; s < s1 - 6; s += 1.7 + rnd() * 2) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const f = (rnd() * 2 - 1) * 0.86;
    const u = f * q.halfWidth;
    // small under the tip, where a boat flies in; great slabs further back
    const k = 0.55 + Math.min(1, s / 30) * (0.35 + rnd() * rnd() * 0.9);
    const sx = (1.8 + rnd() * 2.8) * k; const sy = (1.1 + rnd() * 1.5) * k; const sz = (1.5 + rnd() * 2.4) * k;
    // its middle is up inside the ice: what shows is a shoulder of it breaking out of the belly
    const p = new THREE.Vector3(q.cx + q.rx * u, under(s, f) + sy * (0.05 + rnd() * 0.25), q.cz + q.rz * u);
    e.set(rnd() * 0.5 - 0.25, rnd() * Math.PI, rnd() * 0.5 - 0.25);
    boulder(k3++ % 4 === 0 ? ice : dark, m.compose(p, quat.setFromEuler(e), new THREE.Vector3(sx, sy, sz)), s * 7.1, 0.5);
  }
}

/**
 * What holds the bridge up: great piers of ice standing in the water outside the main's lane, each throwing a thick arch up and in
 * under the tongue, with broken ice piled round its foot.
 */
function buttresses(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, s1: number): void {
  const rnd = ctx.rng('frost:vault:piers');
  const q = createTrackSample(); const main = createTrackSample(); const hit = createTrackSample();
  const m = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  const ice = sink.massif();
  ice.waterY = -1000;
  const snow = ctx.kit.terrain('plaster', ...midXZ(ctx, room, s1));
  snow.waterY = -1000;
  for (const [s, R] of [[31, 3.8], [60, 4.6], [90, 5.2]] as const) {
    if (s > s1 - 12) continue;
    ctx.spline.sampleAt(room.branch, s, 0, q);
    ctx.spline.project(q.cx, q.cy, q.cz, null, hit);
    ctx.spline.sampleAt(0, hit.mainS, 0, main);
    // lateral positions are taken across the MAIN: which side of it the tongue hangs over, and where its inner edge is
    const lat = (q.cx - main.cx) * main.rx + (q.cz - main.cz) * main.rz;
    const side = lat < 0 ? -1 : 1;
    const inner = Math.abs(lat) - q.halfWidth;
    const at = (d: number, y: number): THREE.Vector3 => new THREE.Vector3(main.cx + main.rx * side * d, y, main.cz + main.rz * side * d);
    const water = main.cy + side * main.halfWidth * main.bankTan;
    const dPier = main.halfWidth + R + 1.6;
    const foot = at(dPier, water);
    const crown = q.cy + bellyAt(s, s1) * 0.7;
    if (clear.blockedColumn(foot.x, foot.z, water - 12, crown, R * 0.5, room.branch, s, 160, 9)) continue;
    // the pier: a broad foot, a pinched waist, a head flaring into the underside
    pier(ice, foot.x, foot.z, water - 13, crown + 0.8, R, rnd() * 40);
    // the arch: out of the pier, up and in under the tongue, thinning as it goes
    const inD = Math.min(main.halfWidth - 9, Math.max(inner + 4.5, 8));
    const from = at(dPier - R * 0.35, water + 6.2);
    const knee = at(main.halfWidth - 2, q.cy + bellyAt(s, s1) - 0.4);
    const to = at(inD, q.cy + bellyAt(s, s1) * 0.55);
    rib(ice, from, knee, to, R * 0.72, 0.9, rnd() * 40);
    // floes and fallen blocks round the foot, all on its outer half
    for (let k = 0; k < 7; k++) {
      const a = (rnd() - 0.5) * 2.4;
      const d = dPier + Math.cos(a) * (R * 1.15 + rnd() * 1.6);
      const p = at(d, water + 0.1 + rnd() * 0.4);
      p.x += main.tx * Math.sin(a) * (R * 1.3 + rnd() * 2); p.z += main.tz * Math.sin(a) * (R * 1.3 + rnd() * 2);
      const sc = 0.9 + rnd() * 1.7;
      e.set(rnd() * 0.5 - 0.25, rnd() * Math.PI, rnd() * 0.5 - 0.25);
      boulder(k % 3 === 0 ? ice : snow, m.compose(p, quat.setFromEuler(e), new THREE.Vector3(sc * 1.3, sc * 0.55, sc)), s + k * 3, 0.38);
    }
  }
}

/**
 * Rockfall and ice fall heaped on the bank behind the first piers: the land there closes in two or three very large flat faces,
 * and broken blocks lying on them give the slope a scale.
 */
function bankFall(ctx: BuildContext, room: Room, sink: Sink, s1: number): void {
  const rnd = ctx.rng('frost:vault:bank');
  const q = createTrackSample(); const main = createTrackSample(); const hit = createTrackSample();
  ctx.spline.sampleAt(room.branch, s1 * 0.2, 0, q);
  ctx.spline.project(q.cx, q.cy, q.cz, null, hit);
  const rock = ctx.kit.terrain('rock', q.cx, q.cz);
  const snow = ctx.kit.terrain('plaster', q.cx, q.cz);
  const ice = sink.massif();
  rock.waterY = snow.waterY = ice.waterY = -1000;
  const m = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  for (let k = 0; k < 34; k++) {
    ctx.spline.sampleAt(0, hit.mainS - 22 + rnd() * 52, 0, main);
    const side = (q.cx - main.cx) * main.rx + (q.cz - main.cz) * main.rz < 0 ? -1 : 1;
    const d = main.halfWidth + 10 + rnd() * 19;
    const x = main.cx + main.rx * side * d; const z = main.cz + main.rz * side * d;
    const y = ctx.ground.heightAt(x, z);
    if (!(y > main.cy - 0.5 && y < main.cy + 17)) continue;
    const big = 1.1 + rnd() * rnd() * 3.4;
    e.set(rnd() * 0.8 - 0.4, rnd() * Math.PI, rnd() * 0.8 - 0.4);
    boulder(k % 4 === 0 ? ice : k % 4 === 1 ? snow : rock, m.compose(new THREE.Vector3(x, y - big * 0.25, z), quat.setFromEuler(e), new THREE.Vector3(big * 1.35, big * (0.55 + rnd() * 0.5), big)), k * 5.3, 0.45);
  }
}

function midXZ(ctx: BuildContext, room: Room, s1: number): [number, number] {
  const f = ctx.frame(room.branch, s1 / 2, 0, 0);
  return [f.x, f.z];
}

/** A broad-footed, pinched, flaring pier of broken ice from y0 to y1. */
function pier(g: GeoBuilder, x: number, z: number, y0: number, y1: number, r: number, seed: number): void {
  const rows = 11; const seg = 11;
  const pts = new Float32Array(rows * (seg + 1) * 3);
  const wy = new Float32Array(rows * (seg + 1)).fill(-1000);
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const shape = t < 0.7 ? 1.5 - 0.64 * Math.sin((t / 0.7) * Math.PI * 0.5) : 0.86 + 0.74 * Math.pow((t - 0.7) / 0.3, 1.6);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const n = fbm3(Math.cos(a) * 2.1 + seed, t * 5.3 + seed * 0.31, Math.sin(a) * 2.1 - seed, 3);
      const rr = r * shape * (0.58 + n * 0.86);
      const k = (i * (seg + 1) + (j % (seg + 1))) * 3;
      pts[k] = x + Math.cos(a) * rr;
      pts[k + 1] = y0 + (y1 - y0) * t + (i > 0 && i < rows - 1 ? (n - 0.5) * 1.6 : 0);
      pts[k + 2] = z + Math.sin(a) * rr;
    }
  }
  g.grid(rows, seg + 1, pts, { closeCols: true, flip: true, waterYs: wy });
}

/** A knotted rib of ice along the quadratic curve a-b-c, radius r0 at a falling to r1 at c. */
function rib(g: GeoBuilder, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, r0: number, r1: number, seed: number): void {
  const rows = 12; const seg = 8;
  const pts = new Float32Array(rows * (seg + 1) * 3);
  const wy = new Float32Array(rows * (seg + 1)).fill(-1000);
  const curve = new THREE.QuadraticBezierCurve3(a, b, c);
  const p = new THREE.Vector3(); const t = new THREE.Vector3(); const side = new THREE.Vector3(); const up = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    const f = i / (rows - 1);
    curve.getPoint(f, p);
    curve.getTangent(f, t);
    side.set(-t.z, 0, t.x).normalize();
    up.crossVectors(side, t).normalize();
    const r = r0 + (r1 - r0) * f;
    for (let j = 0; j <= seg; j++) {
      const ang = (j / seg) * Math.PI * 2;
      const n = fbm3(Math.cos(ang) * 1.9 + seed, f * 5.1, Math.sin(ang) * 1.9 + seed, 3);
      const rr = r * (0.62 + n * 0.8);
      const k = (i * (seg + 1) + (j % (seg + 1))) * 3;
      pts[k] = p.x + side.x * Math.cos(ang) * rr * 1.25 + up.x * Math.sin(ang) * rr;
      pts[k + 1] = p.y + side.y * Math.cos(ang) * rr * 1.25 + up.y * Math.sin(ang) * rr;
      pts[k + 2] = p.z + side.z * Math.cos(ang) * rr * 1.25 + up.z * Math.sin(ang) * rr;
    }
  }
  gridFacing(g, rows, seg + 1, pts, (x, y, z) => {
    let best = 0; let bd = Infinity;
    for (let i = 0; i <= 10; i++) { curve.getPoint(i / 10, p); const d = Math.hypot(x - p.x, y - p.y, z - p.z); if (d < bd) { bd = d; best = i / 10; } }
    curve.getPoint(best, p);
    return [x - p.x, y - p.y, z - p.z];
  }, wy);
}

export const buildIceBridgeVault: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z);
  buildDeck(ctx, shared.clear, room, sink, room.mouthS + VAULT_DECK_OVER_M);
  const from = Math.max(0, room.mouthS - 4);
  const to = room.length - 70;
  const opt: ShellOptions = { name: 'vault', s0: from, s1: to, profile: VAULT_PROFILE };
  buildShell(ctx, shared.clear, room, sink, opt);
  buildMassif(ctx, shared.clear, room, sink, opt);
  buildHallDetail(ctx, shared.clear, room, sink, opt);
  kerbRubble(ctx, shared.clear, room, sink, room.mouthS + VAULT_DECK_OVER_M, room.length - 100);
  buildEdges(ctx, shared.clear, room, sink);
  exitBlocks(ctx, shared.clear, room, sink, to);
  addLights(ctx, room, 4, { s0: from, s1: to, intensity: 1700, height: 12 });
  // two lamps under the bridge light its belly from below
  addLights(ctx, room, 2, { s0: 20, s1: room.mouthS, intensity: 520, distance: 40, height: -9 });

  // the steam vents: a tall plume over the ledge (the clue, seen from the main) and two inside the cavern
  VAULT_VENTS.at.forEach(([ds, lateral], i) => {
    const s = Math.max(2, Math.min(room.length - 4, room.mouthS + ds));
    // the first vent stands on the wall side of the ledge (over the left bank, never over the racing line below)
    const fr = ctx.frame(room.branch, s, lateral * room.side * ctx.frame(room.branch, s, 0, 0).halfWidth, 0);
    const steam = ctx.fx.mist({ radius: VAULT_VENTS.radius, height: VAULT_VENTS.height * (i === 0 ? 1.6 : 1), density: 0.38, tint: VAULT_VENTS.tint, nearFade: 10 });
    steam.name = i === 0 ? 'frost:vault:plume' : `frost:vault:vent${i}`;
    steam.position.set(fr.x, fr.y, fr.z);
    steam.userData.alwaysVisible = true;
    steam.userData.nonSolid = true;
    own.fx(steam, ctx.root);
    ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: VAULT_VENTS.radius * 1.4, height: 10, density: 0.35 });
  });
  cullAsRoom(ctx, own, 560);
};

/** Broken blocks of the hall's mouth heaped against the plain faces outside it, on the water's edge of both walls. */
function exitBlocks(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, from: number): void {
  const rnd = ctx.rng('frost:vault:exit');
  const q = createTrackSample();
  ctx.spline.sampleAt(room.branch, from + 8, 0, q);
  const snow = ctx.kit.terrain('plaster', q.cx, q.cz);
  const ice = sink.massif();
  const clearIce = ctx.kit.custom(shared(ctx).ice, q.cx, q.cz, false);
  snow.waterY = ice.waterY = -1000;
  const m = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  for (let s = from - 16; s < Math.min(room.length - 24, from + 36); s += 1.6 + rnd() * 2.4) {
    for (const sd of [-1, 1] as const) {
      if (rnd() < 0.34) continue;
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const big = 0.8 + rnd() * rnd() * 2.6;
      const u = sd * (q.halfWidth + 0.5 + big * 0.9 + rnd() * 1.2);
      const x = q.cx + q.rx * u; const z = q.cz + q.rz * u;
      const y = q.cy + sd * q.halfWidth * q.bankTan + rnd() * rnd() * 4.5;
      if (clear.blockedByOthers(x, y, z, big * 1.4, room.branch, s)) continue;
      e.set(rnd() * 0.7 - 0.35, rnd() * Math.PI, rnd() * 0.7 - 0.35);
      const g = rnd() < 0.3 ? snow : rnd() < 0.5 ? clearIce : ice;
      boulder(g, m.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(e), new THREE.Vector3(big * 0.9, big * (0.8 + rnd()), big * 1.2)), s * 3.7 + sd, 0.5);
    }
  }
}

/** The height of the ledge over the main's water, repeated for the tests. */
export const VAULT_LEDGE_M = FROST_VAULT_LEDGE_M;
