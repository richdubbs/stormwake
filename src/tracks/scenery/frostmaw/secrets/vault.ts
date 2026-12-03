/**
 * THE ICE-BRIDGE VAULT (route 4, 'jump' / jump): a hot-spring cavern behind a ledge 18 m over the main's water, reached by the feeder
 * ramp plus a timed Surge Vault (routes.ts FROST_VAULT_RAMP, FROST_VAULT_LEDGE_M). The biggest route and the richest.
 *
 * WHAT YOU SEE. From the main: a rugged headland of dark rock and broken glacier ice reaches out over the left side of the bay,
 * buttressed down into the water, its overhang hung with ragged masses and clumps of icicles, broken blocks along its edges
 * (headland.ts); steam plumes rise from the hot springs on it, and its lit rim glows 18 m up: a place a boat can only reach by flying. Beyond the bank: a vaulted cavern of broken lit
 * ice with thick arches, columns and snow banks, thin lit rims and an ice lantern every 12 m, steam vents, steady cyan lights.
 * Outside, the cavern is a massif of glacier ice.
 *
 * CLUE: `frost:vault:plume`, the tall steam plume over the ledge. The cavern and the other vents are `frost:vault:...` too.
 */
import * as THREE from 'three/webgpu';
import { FROST_VAULT_LEDGE_M } from '../../../layouts/frostmaw/routes';
import { createTrackSample } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import { shared } from '../kit';
import { boulder } from '../shapes';
import { buildHallDetail, kerbRubble } from './detail';
import { buildMassif } from './exterior';
import { buildHeadland, buildMouthCrags } from './headland';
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
export const VAULT_PROFILE = { crownH: 36, spring: 0.55, squareness: 2.6, closure: 1, gap: 1.4 } as const;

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
  buildMouthCrags(ctx, shared.clear, room, sink);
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
