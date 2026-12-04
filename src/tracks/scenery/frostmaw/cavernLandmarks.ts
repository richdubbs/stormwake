/**
 * The three places of the Aurora Cavern a driver can tell apart, in the order they are met:
 *
 *  - the Colonnade: great pillars of fused ice standing from the water to the roof along both walls, lit from behind;
 *  - the Fall: where the wall has come down, a bank of broken ice and dark rock climbing it, with one warm lamp among the blocks;
 *  - the Crystal Chamber: sheaves of long violet and pale crystals growing out of both walls under the broken roof.
 *
 * All of it hugs the walls outside the channel's width.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { Owned, PAL, TAU, mainFrame, shared, slowPulse } from './kit';
import { crystalMaterial } from './materials';
import { rootAt, sunk, wallAt } from './cavernRoof';
import { lobe } from './forms';
import { lamp } from './props';
import { sharedOf } from './secrets/kit';
import { boulder, floeSlab, shard } from './shapes';

type Tunnel = NonNullable<BuildContext['terrain']['tunnels'][number]>;

/** Metres into the cave, and the wall, of each great pillar. */
const PILLARS: ReadonlyArray<readonly [number, 1 | -1, number]> = [[166, -1, 2.9], [175, 1, 2.2], [183, -1, 2.0], [196, 1, 2.8], [201, -1, 2.7], [214, 1, 1.7], [219, -1, 2.2]];

function colonnade(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const clear = sharedOf(ctx).clear;
  PILLARS.forEach(([along, side, r], i) => {
    const s = tun.def.s0 + along;
    const hw = tun.halfWidthAt(s);
    const g = mainFrame(ctx, s, side * (hw + r * 0.6), 0);
    const roof = tun.roofHeightAt(s, side * (hw - 1.1));
    const top = sunk(ctx, s, g.x, g.z, rootAt(ctx, g.x, g.z, g.y, g.y + roof + 2.2, r * 1.3), r * 1.3);
    if (clear.blockedColumn(g.x, g.z, g.y, top, r * 1.4, 0, s)) return;
    const ice = ctx.kit.customTerrain(mats.drapeLit, g.x, g.z);
    ice.waterY = g.y;
    lobe(ice, { x: g.x, z: g.z, top, bottom: g.y - 1.4, r, seed: s * 0.77, waterY: g.y, rows: 13, seg: 10, foot: true, yaw: g.yaw, squash: 1.05 + rnd() * 0.3 });
    // two or three lesser stems grown against it
    const stems = 2 + (i % 2);
    for (let k = 0; k < stems; k++) {
      const rr = r * (0.28 + rnd() * 0.2);
      const f = mainFrame(ctx, s + (k - (stems - 1) / 2) * (r * 1.7) + (rnd() - 0.5), side * (hw + rr * 0.6 + rnd() * 0.5), 0);
      const high = k === 0 ? top : f.y + 3 + rnd() * 5;
      lobe(ice, { x: f.x, z: f.z, top: high, bottom: f.y - 1.2, r: rr, seed: s * 1.3 + k * 9, waterY: f.y, rows: k === 0 ? 11 : 8, seg: 6, foot: true, yaw: f.yaw, leanX: (g.x - f.x) * 0.4, leanZ: (g.z - f.z) * 0.4 });
    }
    const l = mainFrame(ctx, s + 3.5, side * (hw - 2.2), 1.9);
    lamp(ctx, l.x, l.y, l.z, i % 3 === 1 ? PAL.iceGlow : PAL.auroraTeal, 300, 40, rnd, { pulse: slowPulse(0.12, i * 1.9, 0.08), volumetric: 0.08 });
  });
}

/** The Fall: from this far into the cave, over this length, against this wall. */
const FALL = { along: 322, length: 40, side: -1 as 1 | -1 };

function fall(ctx: BuildContext, tun: Tunnel, rnd: () => number): void {
  const mats = shared(ctx);
  const clear = sharedOf(ctx).clear;
  const count = Math.round(36 * (0.55 + 0.45 * ctx.q.density));
  for (let k = 0; k < count; k++) {
    // heaped highest in its middle; the great blocks at its foot
    const t = (rnd() + rnd()) / 2;
    const heap = 1 - Math.abs(t - 0.5) * 1.7;
    const level = Math.pow(rnd(), 1.5) * Math.max(0.1, heap);
    const r = (3.5 - level * 2.1) * (0.45 + rnd() * 0.65) * (k < 5 ? 1.3 : 1);
    const s = tun.def.s0 + FALL.along + t * FALL.length;
    const hw = tun.halfWidthAt(s);
    // lying against the wall as it is built at that height, its foot spread out to the channel's edge
    const high = level * 8.5;
    const out = Math.max(hw + r * 0.4 - level * 2.4, wallAt(ctx, tun, s, FALL.side, high + 1) - r * 0.45) + rnd() * 0.5;
    const f = mainFrame(ctx, s, FALL.side * out, 0);
    const y = f.y - 0.5 + high;
    if (clear.blockedColumn(f.x, f.z, f.y, y + r, r * 1.3, 0, s)) continue;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(f.x, y, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.9, rnd() * TAU, (rnd() - 0.5) * 0.9)), new THREE.Vector3(1, 1, 1),
    );
    const kind = rnd();
    if (kind < 0.24) {
      const rock = ctx.kit.terrain('rock', f.x, f.z);
      rock.waterY = f.y;
      boulder(rock, m.scale(new THREE.Vector3(r, r * 0.75, r * 0.9)), s * 3.1 + k, 0.5);
    } else if (kind < 0.6) floeSlab(ctx.kit.custom(mats.pale, f.x, f.z, false), m, r * 1.1, r * 0.8, 5, rnd);
    else shard(ctx.kit.custom(mats.ice, f.x, f.z, false), m, r * 0.85, r * 0.4, r * (1.2 + rnd()), 5, rnd, 0.3, 2);
  }
  // one warm lamp down among the blocks: the only warm light underground
  const s = tun.def.s0 + FALL.along + FALL.length * 0.52;
  const l = mainFrame(ctx, s, FALL.side * (tun.halfWidthAt(s) - 3.4), 3.6);
  lamp(ctx, l.x, l.y, l.z, PAL.blaze, 760, 46, rnd, { pulse: slowPulse(0.14, 0.7, 0.08), volumetric: 0.12 });
  for (const [ds, du, h, rr] of [[1.5, -0.9, 3.1, 0.46], [-7, -0.2, 1.3, 0.28], [9, -0.4, 1.7, 0.32]] as const) {
    const core = mainFrame(ctx, s + ds, FALL.side * (tun.halfWidthAt(s + ds) + du), h);
    ctx.kit.emissive(PAL.blaze, 1.7, core.x, core.z).sphereAt(core.x, core.y, core.z, rr, rr * 0.8, rr, 7, 5);
  }
}

/** The Crystal Chamber's sheaves: metres into the cave, wall, height of the root over the water, size. */
const SHEAVES: ReadonlyArray<readonly [number, 1 | -1, number, number]> = [
  [404, -1, 0.5, 1.2], [409, -1, 4.2, 0.75], [414, 1, 3.6, 0.95], [422, -1, 7.0, 0.9], [428, 1, 0.4, 1.35], [431, -1, 0.8, 0.8], [438, -1, 2.6, 1.15],
  [442, 1, 6.4, 0.85], [449, -1, 5.6, 1.1], [452, -1, 0.5, 0.9], [457, 1, 1.4, 0.95],
];

/**
 * How long a crystal rooted at `o` toward `dir` may grow: none of it, with its girth, comes inside the channel's width under the
 * boats' headroom.
 */
function clearLength(ctx: BuildContext, s: number, side: 1 | -1, o: THREE.Vector3, dir: THREE.Vector3, long: number, wide: number): number {
  const c = mainFrame(ctx, s, 0, 0);
  const edge = mainFrame(ctx, s, side * c.halfWidth, 0);
  let len = long;
  for (let k = 0; k < 12; k++) {
    let ok = true;
    for (let t = 0.25; t <= 1.001 && ok; t += 0.25) {
      const x = o.x + dir.x * len * t; const y = o.y + dir.y * len * t; const z = o.z + dir.z * len * t;
      const u = ((x - c.cx) * c.rx + (z - c.cz) * c.rz) * side;
      if (u - wide * (1.2 - t * 0.6) < c.halfWidth - 2.4 && y < edge.y + 5.5) ok = false;
    }
    if (ok) return len;
    len *= 0.86;
  }
  return 0;
}

function chamber(ctx: BuildContext, tun: Tunnel, owned: Owned, rnd: () => number): void {
  const mats = shared(ctx);
  const amethyst = owned.own(crystalMaterial('frostmaw:crystalViolet', '#8d63f0'));
  const aqua = owned.own(crystalMaterial('frostmaw:crystalAqua', '#3fc4e6'));
  const clear = sharedOf(ctx).clear;
  const up = new THREE.Vector3(0, 1, 0);
  SHEAVES.forEach(([along, side, h, size], i) => {
    const s = tun.def.s0 + along;
    const hw = tun.halfWidthAt(s);
    // rooted just inside the wall as it is built at that height
    const root = mainFrame(ctx, s, side * Math.max(hw + (h < 5 ? 0.5 : -0.6), wallAt(ctx, tun, s, side, h) + 0.2), h);
    if (clear.blockedColumn(root.x, root.z, root.y - 1, root.y + 5, 4, 0, s)) return;
    const violet = i % 3 !== 2;
    const count = Math.round((12 + Math.floor(rnd() * 6)) * (0.6 + 0.4 * ctx.q.density));
    for (let k = 0; k < count; k++) {
      const lead = k === 0;
      const long = size * (lead ? 6.8 : k < 4 ? 3.4 + rnd() * 2 : 1.3 + rnd() * 2.2);
      const wide = size * (lead ? 0.95 : k < 4 ? 0.55 + rnd() * 0.25 : 0.28 + rnd() * 0.28);
      // fanned out of the wall: in toward the channel, up, and along it either way
      const inward = lead ? 0.5 : 0.18 + rnd() * 0.5;
      const dir = new THREE.Vector3(-root.rx * side * inward + root.tx * (rnd() - 0.5) * 1.9, (h > 4 ? -0.35 : 0.45) + rnd() * 0.8, -root.rz * side * inward + root.tz * (rnd() - 0.5) * 1.9).normalize();
      const from = new THREE.Vector3(root.x + (rnd() - 0.5) * 1.1, root.y - 0.4 + (rnd() - 0.5) * 0.8, root.z + (rnd() - 0.5) * 1.1);
      const turn = new THREE.Quaternion().setFromUnitVectors(up, dir).multiply(new THREE.Quaternion().setFromAxisAngle(up, rnd() * TAU));
      const grown = clearLength(ctx, s, side, from, dir, long, wide);
      if (grown < 0.9) continue;
      const m = new THREE.Matrix4().compose(from, turn, new THREE.Vector3(1, 1, 1));
      // most carry the colour; between them clear ice, so the sheaf has a body
      const hue = ctx.q.detail <= 0.55 || (violet ? k % 3 !== 2 : k % 3 === 2) ? amethyst : aqua;
      if (k % 4 !== 3) shard(ctx.kit.custom(hue, root.x, root.z, false), m, wide, wide * 0.55, grown, 6, rnd, 0.08, 1);
      else shard(ctx.kit.custom(mats.ice, root.x, root.z, false), m, wide * 1.2, wide * 0.6, grown * 0.8, 6, rnd, 0.14, 1);
    }
    const l = mainFrame(ctx, s + 2.5, side * (hw - 2.4), Math.max(2.4, h));
    if (i % 3 !== 1) lamp(ctx, l.x, l.y, l.z, violet ? PAL.auroraViolet : PAL.iceGlow, 520, 46, rnd, { pulse: slowPulse(0.11, i * 1.4, 0.08), volumetric: 0.1 });
  });
}

export function buildCavernLandmarks(ctx: BuildContext, tun: Tunnel, owned: Owned): void {
  colonnade(ctx, tun, ctx.rng('cavern:colonnade'));
  fall(ctx, tun, ctx.rng('cavern:fall'));
  chamber(ctx, tun, owned, ctx.rng('cavern:chamber'));
}
