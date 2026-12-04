/**
 * THE ICE-BRIDGE VAULT (route 4, 'jump' / jump): a hot-spring cavern behind a ledge 18 m over the main's water, reached by the feeder
 * ramp plus a timed Surge Vault (routes.ts FROST_VAULT_RAMP, FROST_VAULT_LEDGE_M). The biggest route and the richest.
 *
 * WHAT YOU SEE. From the main: one thick shelf of ice and rock reaches out over the left side of the bay on three great piers
 * rooted in the shore, its soffit lit blue, a rounded cornice of snow along its brim and a few clumps of great icicles under it
 * (headland.ts); steam plumes rise from the hot springs on it: a place a boat can only reach by flying. Beyond the bank: a vaulted cavern of broken lit
 * ice with thick arches, columns and snow banks, thin lit rims and an ice lantern every 12 m, steam vents, steady cyan lights.
 * Outside, the cavern is a massif of glacier ice.
 *
 * CLUE: `frost:vault:plume`, the tall steam plume over the ledge. The cavern and the other vents are `frost:vault:...` too.
 */
import * as THREE from 'three/webgpu';
import { FROST_VAULT_LEDGE_M } from '../../../layouts/frostmaw/routes';
import { clamp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { cluster } from '../forms';
import { shared } from '../kit';
import { boulder, facets } from '../shapes';
import { buildHallDetail, kerbRubble } from './detail';
import { buildMassif } from './exterior';
import { VAULT_PROFILE, vaultSpan } from './halls';
import { buildExitCrags, buildHeadland, buildMouthCrags, horn } from './headland';
import {
  Owned, addLights, buildEdges, buildShell, cullAsRoom, kitSink, type Clearance, type Room, type Sink, type RoomBuilder, type ShellOptions,
} from './kit';

/** The vents: [route distance relative to the mouth, lateral offset in half widths], and the plume's size. */
export const VAULT_VENTS = {
  at: [[-14, 1.25], [42, -1.2], [118, 1.2]] as ReadonlyArray<readonly [number, number]>,
  radius: 3.6, height: 15, tint: '#f2fdff',
} as const;
/** The ice bridge under the ledge's water: depth of its belly at the tip and at the root, m. */
export const VAULT_DECK = { tip: -3.4, root: -7.4 } as const;
/** The deck and the omitted terrain rows reach this far (m) past the wall's crossing. */
export const VAULT_DECK_OVER_M = 8;
export { VAULT_PROFILE };

/** Height of the bridge's belly under the route's centre-line water at route distance `s`, m (negative). */
function bellyAt(s: number, s1: number): number {
  const root = Math.min(1, s / Math.max(1, s1 - 8));
  return VAULT_DECK.tip + (VAULT_DECK.root - VAULT_DECK.tip) * root * root;
}

/** The headland that carries the ledge from its tip to a little past the wall, with the ice fall on the bank behind. */
export function buildDeck(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, s1: number): number {
  const n = buildHeadland(ctx, clear, room, sink, s1, (s) => bellyAt(s, s1));
  bankFall(ctx, room, sink, s1);
  return n;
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
  const rock = ctx.kit.customTerrain(shared(ctx).outcrop, q.cx, q.cz);
  const snow = ctx.kit.terrain('plaster', q.cx, q.cz);
  const ice = sink.massif();
  rock.waterY = q.cy - 18;
  snow.waterY = ice.waterY = -1000;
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

export const buildIceBridgeVault: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z, 'stacked');
  buildDeck(ctx, shared.clear, room, sink, room.mouthS + VAULT_DECK_OVER_M);
  const [from, to] = vaultSpan(room.mouthS, room.length);
  const opt: ShellOptions = { name: 'vault', s0: from, s1: to, profile: VAULT_PROFILE };
  buildShell(ctx, shared.clear, room, sink, opt);
  buildMassif(ctx, shared.clear, room, sink, opt);
  buildHallDetail(ctx, shared.clear, room, sink, opt);
  buildMouthCrags(ctx, shared.clear, room, sink);
  buildExitCrags(ctx, shared.clear, room, sink, to);
  waterStep(ctx, room);
  kerbRubble(ctx, shared.clear, room, sink, room.mouthS + VAULT_DECK_OVER_M, room.length - 100);
  buildEdges(ctx, shared.clear, room, sink);
  exitBlocks(ctx, shared.clear, room, sink, to);
  ridgeCrags(ctx, shared.clear, room);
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
      const big = 0.6 + rnd() * rnd() * 1.9;
      const u = sd * (q.halfWidth + 0.5 + big * 0.9 + rnd() * 1.2);
      const x = q.cx + q.rx * u; const z = q.cz + q.rz * u;
      const y = q.cy + sd * q.halfWidth * q.bankTan + rnd() * rnd() * 4.5;
      if (clear.blockedByOthers(x, y, z, big * 1.4, room.branch, s)) continue;
      e.set(rnd() * 0.7 - 0.35, rnd() * Math.PI, rnd() * 0.7 - 0.35);
      const g = rnd() < 0.12 ? snow : rnd() < 0.5 ? clearIce : ice;
      boulder(g, m.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(e), new THREE.Vector3(big * 0.9, big * (0.7 + rnd() * 0.8), big * 1.2)), s * 3.7 + sd, 0.66);
    }
  }
}

/** The stretch of the way out whose outer bank is seen broadside from the bay: route distance from and to. */
const RIDGE = { s0: 322, s1: 436 } as const;

/**
 * Seen from across the bay the bank over the way out ran in one ruled line against the sky and one smooth slope under it. Horns of
 * ice and rock of no one height stand up through it from the water's level, all outside the channel and back from its edge.
 */
function ridgeCrags(ctx: BuildContext, clear: Clearance, room: Room): void {
  const rnd = ctx.rng('frost:vault:ridge');
  let k = 0;
  for (let s = RIDGE.s0; s < Math.min(room.length, RIDGE.s1); s += 3.5 + rnd() * 6, k++) {
    const edge = ctx.frame(room.branch, s, 0, 0);
    const tall = k % 3 === 1;
    const r = tall ? 2.6 + rnd() * 1.4 : 1.4 + rnd() * 1.4;
    const f = ctx.frame(room.branch, s, -(edge.halfWidth + r * 1.3 + 3 + rnd() * 8), 0);
    const high = tall ? 19 + rnd() * 9 : 7 + rnd() * 10;
    if (clear.blockedColumn(f.x, f.z, f.y, f.y + high, r * 1.4, room.branch, s)) continue;
    const g = k % 3 === 2 ? ctx.kit.customTerrain(shared(ctx).outcrop, f.x, f.z) : ctx.kit.terrain('yachtWhite', f.x, f.z);
    g.waterY = f.y;
    // (bolt upright: a head that leaned out of the slope on a thin neck hung before it like a loose shard)
    horn(g, f.x, f.z, f.y - 2, f.y + high, r * 1.15, (s * 31) | 0, (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 0.8, tall ? 11 : 8, 8);
  }
}

type P = [number, number, number];

/** One station of the water step: its profile from under the loop's water up the face and back over the top, and which way is out. */
interface StepRow { at: P[]; ox: number; oz: number; tx: number; tz: number; low: number }

/** Lay one triangle of the step so that it looks toward `w`. */
function faced(out: number[], a: P, b: P, c: P, wx: number, wy: number, wz: number): void {
  const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
  const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
  const keep = (uy * vz - uz * vy) * wx + (uz * vx - ux * vz) * wy + (ux * vy - uy * vx) * wz >= 0;
  out.push(...a, ...(keep ? b : c), ...(keep ? c : b));
}

function layStep(ctx: BuildContext, run: readonly StepRow[]): void {
  if (run.length < 2) return;
  const first = run[0]!; const last = run[run.length - 1]!;
  const mid = run[run.length >> 1]!.at[1]!;
  const g = ctx.kit.customTerrain(shared(ctx).stepRock, mid[0], mid[2]);
  for (let i = 0; i + 1 < run.length; i++) {
    const a = run[i]!; const b = run[i + 1]!;
    const tris: number[] = [];
    const n = a.at.length;
    for (let k = 0; k + 1 < n; k++) {
      // the face looks at the loop, the top up, the back away from it
      const [wx, wy, wz] = k < n - 3 ? [-a.ox, 0.3, -a.oz] : k === n - 3 ? [0, 1, 0] : [a.ox, 0.4, a.oz];
      faced(tris, a.at[k]!, b.at[k]!, a.at[k + 1]!, wx, wy, wz);
      faced(tris, a.at[k + 1]!, b.at[k]!, b.at[k + 1]!, wx, wy, wz);
    }
    g.waterY = (a.low + b.low) / 2;
    facets(g, new THREE.Matrix4(), tris);
  }
  for (const [row, way] of [[first, -1], [last, 1]] as const) {
    const tris: number[] = [];
    for (let k = 1; k + 1 < row.at.length; k++) faced(tris, row.at[0]!, row.at[k]!, row.at[k + 1]!, row.tx * way, 0, row.tz * way);
    g.waterY = row.low;
    facets(g, new THREE.Matrix4(), tris);
  }
}

/**
 * Where the loop runs in beside the vault the vault's water lies higher than its own, and ends over it as a thin sheet with a dark
 * slot under the edge. A broken face of dark rock fills it, from under the loop's water up to the sheet, along the loop's edge and
 * never in its lane; where the sheet does not reach it, it stands up as a ragged snow-covered kerb. Rocks and ice lie at its foot.
 */
function waterStep(ctx: BuildContext, room: Room): void {
  const rnd = ctx.rng('frost:vault:step');
  const q = createTrackSample(); const m = createTrackSample(); const hit = createTrackSample();
  const route: Array<{ x: number; y: number; z: number; rx: number; rz: number; hw: number; bank: number }> = [];
  for (let s = room.length - 250; s <= room.length; s += 2) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    route.push({ x: q.cx, y: q.cy, z: q.cz, rx: q.rx, rz: q.rz, hw: q.halfWidth, bank: q.bankTan });
  }
  const mainAt = (s: number): number => { ctx.spline.sampleAt(room.branch, s, 0, q); ctx.spline.project(q.cx, q.cy, q.cz, null, hit); return hit.mainS; };
  const to = mainAt(room.length - 54);
  const m4 = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  let run: StepRow[] = [];
  let cap: StepRow[] = [];
  let k = 0;
  for (let s = mainAt(room.length - 236); s < to; s += 1.9 + rnd() * 1.5, k++) {
    ctx.spline.sampleAt(0, s, 0, m);
    const mine = route[route.length >> 1]!;
    const side = (mine.x - m.cx) * m.rx + (mine.z - m.cz) * m.rz < 0 ? -1 : 1;
    const ox = m.rx * side; const oz = m.rz * side;
    const ex = m.cx + ox * m.halfWidth; const ez = m.cz + oz * m.halfWidth;
    const low = m.cy + side * m.halfWidth * m.bankTan;
    let near = route[0]!;
    const px = ex + ox * 1.6; const pz = ez + oz * 1.6;
    for (const r of route) if ((r.x - px) ** 2 + (r.z - pz) ** 2 < (near.x - px) ** 2 + (near.z - pz) ** 2) near = r;
    const across = (px - near.x) * near.rx + (pz - near.z) * near.rz;
    const high = near.y + clamp(across, -near.hw, near.hw) * near.bank;
    if (high - low < 0.5) { layStep(ctx, run); layCap(ctx, cap); run = []; cap = []; continue; }
    const under = Math.abs(across) < near.hw + 1.2;
    const top = under ? high - 0.3 : high + 0.2 + fbm3(s * 0.17, 3.1, 0.7, 2) * 1.8;
    const rise = top - low;
    // buttresses stand out along it with deep gullies between them, so it throws shadows and never reads as one flat wall
    const gully = 1 - clamp((fbm3(s * 0.21, 8.3, 2.9, 2) - 0.36) * 3.6, 0, 1);
    const deep = gully * (under ? 1.5 : 2.4);
    const profile: Array<readonly [out: number, y: number]> = [
      [0.3, low - 3], [0.3 + rnd() * 0.7 + deep * 0.8, low + 0.05 + rnd() * 0.4], [0.3 + rnd() * 1.1 + deep, low + rise * (0.32 + rnd() * 0.22)],
      [0.3 + rnd() * 0.6 + deep, low + rise * (0.62 + rnd() * 0.2)], [0.45 + rnd() * 1.3 + (under ? 0 : deep * 0.6), top],
      ...(under ? [[2.4 + rnd() + deep, top - 1.3], [3.4 + deep, low - 3]] as const : [[2.8 + rnd() * 2.2 + deep, top - 0.1 - rnd() * 0.5], [5.4 + deep, low - 3]] as const),
    ];
    const row: StepRow = {
      ox, oz, tx: m.tx, tz: m.tz, low,
      at: profile.map(([o, y], c): P => {
        const slip = c === 0 || c === profile.length - 1 ? 0 : (rnd() - 0.5) * 1.3;
        return [ex + ox * o + m.tx * slip, y, ez + oz * o + m.tz * slip];
      }),
    };
    run.push(row);
    // where the vault's sheet does not lie over it the kerb wears a deep irregular cap of snow
    if (under) { layCap(ctx, cap); cap = []; } else cap.push(row);
    // knots of rock stand out of the face at all heights
    if (k % 3 !== 0) {
      const big = 0.6 + rnd() * rnd() * (under ? 1.2 : 0.8);
      const tall = big * (0.6 + rnd() * 0.8);
      const [at, mid] = profile[2 + (k % 2)]!;
      const o = Math.max(at + big * 0.35, big * 1.15 + 0.3);
      const g = ctx.kit.customTerrain(shared(ctx).stepRock, ex, ez);
      g.waterY = low;
      e.set(rnd() * 0.5 - 0.25, rnd() * Math.PI, rnd() * 0.5 - 0.25);
      boulder(g, m4.compose(new THREE.Vector3(ex + ox * o, Math.min(mid, high - 0.35 - tall), ez + oz * o), quat.setFromEuler(e), new THREE.Vector3(big, tall, big)), s * 5.1, 0.6);
    }
    // meltwater frozen where it ran over the lip: bunches of icicles of no one length hang down the face, so no straight edge shows
    // (shorter and fewer under the snow of the kerb)
    if (under ? k % 2 === 0 : k % 4 === 2) {
      const o = 0.12 + rnd() * 0.3;
      const frost = ctx.kit.customTerrain(shared(ctx).drape, ex, ez);
      frost.waterY = low;
      const hang = under ? 1.2 + rnd() * rnd() * 5 : 0.6 + rnd() * rnd() * 2.4;
      cluster(frost, ex + ox * o, (under ? high : top) - 0.15, ez + oz * o, m.tx, m.tz, 3 + Math.floor(rnd() * 6), 1.4 + rnd() * 1.4, Math.min(rise + 0.5, hang), low + 0.05, rnd);
    }
    if (k % 3 === 1) {
      const big = 0.5 + rnd() * rnd() * 1.1;
      const o = big * 1.2 + 0.3;
      const g = rnd() < 0.35 ? ctx.kit.custom(shared(ctx).ice, ex, ez, false) : ctx.kit.terrain('rock', ex, ez);
      g.waterY = low;
      e.set(rnd() * 0.7 - 0.35, rnd() * Math.PI, rnd() * 0.7 - 0.35);
      boulder(g, m4.compose(new THREE.Vector3(ex + ox * o, low + big * 0.1, ez + oz * o), quat.setFromEuler(e), new THREE.Vector3(big, big * (0.5 + rnd() * 0.5), big * 1.15)), s * 2.3, 0.62);
    }
  }
  layStep(ctx, run);
  layCap(ctx, cap);
}

/** The snow lying on a stretch of the step's kerb: it hangs over the broken lip, swells and thins, and falls away behind. */
function layCap(ctx: BuildContext, run: readonly StepRow[]): void {
  if (run.length < 2) return;
  const mid = run[run.length >> 1]!.at[4]!;
  const g = ctx.kit.terrain('plaster', mid[0], mid[2]);
  const points: number[] = [];
  run.forEach((row, i) => {
    const lip = row.at[4]!; const back = row.at[5]!;
    // (both ends of a stretch thin to nothing)
    const end = i === 0 || i === run.length - 1;
    const h = end ? 0.02 : 0.1 + clamp(fbm3(lip[0] * 0.23, lip[2] * 0.23, 5.7, 2) * 1.5 - 0.35, 0, 0.75);
    const mix = (t: number, up: number): void => {
      points.push(lip[0] + (back[0] - lip[0]) * t, lip[1] + (back[1] - lip[1]) * t + up, lip[2] + (back[2] - lip[2]) * t);
    };
    mix(-0.06, -0.12 - h * 0.7); mix(0.04, h * 0.72); mix(0.45, h); mix(0.9, h * 0.45 + 0.02); mix(1.12, -0.3);
  });
  const first = run[0]!;
  g.waterY = first.low;
  g.grid(run.length, 5, points, { flip: first.oz * first.tx - first.ox * first.tz < 0 });
}

/** The height of the ledge over the main's water, repeated for the tests. */
export const VAULT_LEDGE_M = FROST_VAULT_LEDGE_M;
