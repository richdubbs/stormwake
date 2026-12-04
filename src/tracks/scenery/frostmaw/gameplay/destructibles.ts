/**
 * FROSTMAW FJORD destructibles. Same boxes as the layout's (footprint, height, index), new bodies that read as ice:
 *
 *  - rafts: broken floes of pack ice riding the swell (the strait module heaps its bursting brash on top of them);
 *  - the supply caches (gorge, glacier, cascade): stores half swallowed by a buttress of clear ice, crates and drums breaking out
 *    of its face, a marker pennant and an amber lamp;
 *  - the three slabs of the Blue Crevasse's false wall: one jam of a few heavy blue ice blocks, dark deep inside, snow lying on
 *    them and a handful of broken fins standing between.
 *
 * Smashed, each leaves broken ice (and a few boards from the caches) on the water. Footprints and behaviour are the shared ones.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { DestructibleDef } from '../../../../core/types';
import { FloatSet } from '../../dynamic/floating';
import { LFrame } from '../../dynamic/propGeo';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { boulder, facets, floeSlab, shard } from '../shapes';
import { GroupOut } from './out';

const TAU = Math.PI * 2;

export type FrostBreakable = 'floe' | 'cache' | 'wall';

type V3 = [number, number, number];

export function breakableLook(def: DestructibleDef): FrostBreakable {
  if (def.kind === 'raft') return 'floe';
  return def.depth > 8 ? 'wall' : 'cache';
}

interface D { out: GroupOut; F: LFrame; rnd: () => number; W: number; H: number; Dp: number; wy: number }

/** Radius of a floeSlab that can never leave a half extent `half` (its outline reaches 1.18 r). */
const inside = (half: number): number => half / 1.19;

function pack(d: D): void {
  const { F, W, H, Dp, rnd, wy } = d;
  const ice = d.out.ice(wy);
  const nx = 3;
  const nz = 2;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const r = inside(Math.min(W / nx, Dp / nz) * 0.56);
      const x = -W / 2 + ((i + 0.5) / nx) * W * 0.96 + W * 0.02 + (rnd() - 0.5) * 0.35;
      const z = -Dp / 2 + ((j + 0.5) / nz) * Dp * 0.96 + Dp * 0.02 + (rnd() - 0.5) * 0.35;
      floeSlab(ice, F.m(x, -0.22 + rnd() * 0.08, z, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1), r * (0.9 + rnd() * 0.16), 0.42 + rnd() * 0.16, 7, rnd);
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = (rnd() - 0.5) * (W - 2.4);
    const z = (rnd() - 0.5) * (Dp - 2.4);
    shard(ice, F.m(x, 0.1, z, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6), 0.45 + rnd() * 0.35, 0.12, Math.min(H - 0.3, 0.5 + rnd() * 0.65), 5, rnd, 0.24);
  }
}

function crate(d: D, x: number, y: number, z: number, s: number, key: 'timber' | 'boxRed' | 'boxBlue' | 'boxGreen', yaw: number): void {
  d.out.paint(key).box(d.F.m(x, y, z, s * 1.25, s, s, yaw));
  const frame = d.out.paint('rubber');
  for (const sd of [-1, 1]) {
    frame.box(d.F.m(x, y + sd * s * 0.46, z, s * 1.3, s * 0.09, s * 1.04, yaw));
  }
  frame.box(d.F.m(x, y, z, s * 0.12, s * 1.02, s * 1.05, yaw));
}

function drum(d: D, x: number, y: number, z: number, key: 'red' | 'yellow' | 'navy', tip: number): void {
  d.out.paint(key).cyl(d.F.m(x, y, z, 1, 1, 1, tip, tip * 0.25), 0.44, 0.44, 1.15, 10, 'both');
  const band = d.out.paint('steel');
  for (const h of [0.2, 0.86]) band.cyl(d.F.m(x, y + h, z, 1, 1, 1, tip, tip * 0.25), 0.465, 0.465, 0.09, 10, 'none');
}

/** A supply cache frozen into a buttress. `variant` picks what breaks out of the ice. The front (+Z) meets the oncoming boat. */
function cache(d: D, variant: number, lamps: Array<{ x: number; y: number; z: number }>): void {
  const { F, W, H, Dp, rnd, wy } = d;
  const ice = d.out.ice(wy);
  floeSlab(ice, F.m(0, -0.6, 0, W / 6.4, 1, Dp / 6.4), 2.65, 0.95, 11, rnd);
  // the buttress along the back, broken tall shards that stop at the box's top
  for (let i = 0; i < 5; i++) {
    const x = -W / 2 + 0.9 + (i / 4) * (W - 1.8);
    const top = H * (0.62 + 0.34 * rnd()) * (i === 2 ? 1.1 : 1);
    shard(ice, F.m(x, -0.5, -Dp * 0.2 + (rnd() - 0.5) * 0.3, 1, 1, 0.9, rnd() * TAU, (rnd() - 0.5) * 0.08, (rnd() - 0.5) * 0.08),
      0.82, 0.38, Math.min(H + 0.4, top + 0.45), 6, rnd, 0.18);
  }
  for (const sd of [-1, 1]) shard(ice, F.m(sd * (W / 2 - 0.65), -0.5, Dp * 0.16, 1, 1, 1, rnd() * TAU), 0.55, 0.2, H * 0.42, 5, rnd, 0.2);
  const front = Dp * 0.18;
  if (variant === 0) {
    crate(d, -1.35, 0.95, front, 1.2, 'timber', 0.12);
    crate(d, 0.1, 0.9, front + 0.14, 1.1, 'boxRed', -0.2);
    crate(d, -0.75, 2.06, front - 0.1, 0.95, 'timber', -0.34);
    drum(d, 1.5, 0.4, front + 0.2, 'yellow', 0.2);
    drum(d, 2.12, 0.34, front - 0.32, 'red', -0.35);
  } else if (variant === 1) {
    drum(d, -1.8, 0.34, front + 0.25, 'red', 0.12);
    drum(d, -0.86, 0.36, front + 0.34, 'red', -0.08);
    drum(d, -1.34, 1.5, front + 0.05, 'yellow', 0.5);
    // a loaded sledge: runners, a lashed tarpaulin bundle
    const run = d.out.paint('steel');
    for (const dz of [-0.36, 0.44]) run.box(d.F.m(1.1, 0.44, front + dz, 2.8, 0.13, 0.13, 0.1));
    d.out.paint('teal').box(d.F.m(1.1, 1.02, front + 0.05, 2.1, 0.95, 0.95, 0.1));
    d.out.paint('teal').box(d.F.m(0.9, 1.68, front, 1.3, 0.45, 0.7, -0.18, 0, 0.1));
    const strap = d.out.paint('rubber');
    for (const dx of [0.45, 1.65]) strap.box(d.F.m(dx, 1.04, front + 0.05, 0.12, 1.03, 1.02, 0.1));
  } else {
    d.out.paint('timber').box(d.F.m(0, 0.36, front, W * 0.74, 0.22, 1.7));
    crate(d, -1.4, 1.05, front, 1.15, 'boxBlue', 0.08);
    crate(d, 0.02, 1.05, front + 0.06, 1.2, 'boxGreen', -0.1);
    crate(d, 1.44, 0.98, front - 0.04, 1.05, 'boxRed', 0.22);
    crate(d, -0.7, 2.2, front - 0.08, 1.05, 'boxRed', -0.2);
    crate(d, 0.75, 2.17, front, 0.95, 'timber', 0.3);
  }
  const snow = d.out.terrain('plaster', -1000);
  boulder(snow, F.m(-W * 0.22, H * 0.7, -Dp * 0.2, 1.15, 0.38, 0.8), 3 + variant, 0.3);
  boulder(snow, F.m(W * 0.2, H * 0.56, -Dp * 0.16, 0.9, 0.3, 0.7), 9 + variant, 0.3);
  // pennant and lamp: the cache announces itself
  const pole = d.out.paint('yellow');
  pole.cyl(F.m(W / 2 - 0.5, 0, Dp / 2 - 0.55), 0.08, 0.06, H - 0.2, 5, 'none');
  d.out.paint('orange').box(F.m(W / 2 - 1.14, H - 0.62, Dp / 2 - 0.55, 1.2, 0.62, 0.06, 0, 0, -0.08));
  const p = F.point(W / 2 - 0.5, H - 0.02, Dp / 2 - 0.55, new THREE.Vector3());
  lantern({ frame: d.out.paint('steel'), glow: d.out.glow(PAL.blaze, 3.4) }, p.x, p.y, p.z, 0.24);
  lamps.push({ x: p.x, y: p.y + 0.3, z: p.z });
}

/**
 * One broken block of ice: a box with its corners knocked out of true and each face a little dished or bulged about a point
 * off its middle. `half` are its half extents; it is turned by `yaw`, `pitch` and `roll` about its centre `at`, and nothing of
 * it leaves `keep` (the box of the slab it belongs to). With `snow` a drift lies on whichever face ends up turned to the sky.
 */
function block(
  g: GeoBuilder, F: LFrame, rnd: () => number, at: V3, half: V3, yaw: number, pitch: number, roll: number, keep: { x: number; y: number; z: number },
  snow?: GeoBuilder,
): void {
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  const v = new THREE.Vector3();
  const place = (x: number, y: number, z: number): V3 => {
    v.set(x * half[0], y * half[1], z * half[2]).applyMatrix4(turn);
    return [
      Math.max(-keep.x, Math.min(keep.x, v.x + at[0])),
      Math.max(-0.75, Math.min(keep.y, v.y + at[1])),
      Math.max(-keep.z, Math.min(keep.z, v.z + at[2])),
    ];
  };
  const j = (s: number): number => s * (0.68 + rnd() * 0.46);
  const corners: V3[] = [];
  for (let c = 0; c < 8; c++) corners.push(place(j(c & 1 ? 1 : -1), j(c & 2 ? 1 : -1), j(c & 4 ? 1 : -1)));
  // each face: its four corners (wound outward) fanned from a broken point
  const faces: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
    [1, 3, 7, 5, 1, 0, 0], [0, 4, 6, 2, -1, 0, 0], [2, 6, 7, 3, 0, 1, 0], [0, 1, 5, 4, 0, -1, 0], [4, 5, 7, 6, 0, 0, 1], [0, 2, 3, 1, 0, 0, -1],
  ];
  const tris: number[] = [];
  const drift: number[] = [];
  const up = new THREE.Vector3();
  for (const [p, q, r, s, nx, ny, nz] of faces) {
    const out = 0.84 + rnd() * 0.3;
    const hub = place(nx * out + (nx ? 0 : (rnd() - 0.5) * 0.7), ny * out + (ny ? 0 : (rnd() - 0.5) * 0.7), nz * out + (nz ? 0 : (rnd() - 0.5) * 0.7));
    const ring = [corners[p]!, corners[q]!, corners[r]!, corners[s]!];
    for (let k = 0; k < 4; k++) tris.push(...hub, ...ring[k]!, ...ring[(k + 1) % 4]!);
    if (!snow || up.set(nx, ny, nz).applyMatrix4(turn).y < 0.72) continue;
    // the drift: the face's own shape drawn in from its edges and lifted clear of it, thickest about the middle
    const lie = (c: V3, share: number, lift: number): V3 => [
      Math.max(-keep.x, Math.min(keep.x, hub[0] + (c[0] - hub[0]) * share)),
      Math.min(keep.y, hub[1] + (c[1] - hub[1]) * share + lift),
      Math.max(-keep.z, Math.min(keep.z, hub[2] + (c[2] - hub[2]) * share)),
    ];
    const crest = lie(hub, 0, 0.24);
    const rim = ring.map((c) => lie(c, 0.7 + rnd() * 0.22, 0.05));
    for (let k = 0; k < 4; k++) drift.push(...crest, ...rim[k]!, ...rim[(k + 1) % 4]!);
  }
  facets(g, F.m(0, 0, 0), tris);
  if (snow && drift.length > 0) facets(snow, F.m(0, 0, 0), drift);
}

/**
 * One slab of the false wall: part of one jam of broken glacier ice choking the doorway. A few heavy blocks calved off the face
 * and piled on one another, dark wet blue at its heart and paler where it broke last, snow lying on whatever faces the sky, a
 * handful of broken fins standing up between them. Nothing in it is wide or flat. It rises from the lane side (-x) to the wall
 * behind (+x).
 */
function wall(d: D): void {
  const { F, W, H, Dp, rnd, wy } = d;
  const ice = d.out.ice(wy);
  const deep = d.out.floe();
  const snow = d.out.paint('white');
  const keep = { x: W / 2 - 0.04, y: H + 0.45, z: Dp / 2 - 0.04 };
  const spin = (k: number): number => (rnd() - 0.5) * k;
  /** The height the heap reaches at `x`, as a share of the box. */
  const rise = (x: number): number => 0.3 + 0.62 * Math.min(1, Math.max(0, (x + W / 2) / (W * 0.72)));
  // the dark heart of the jam: massive blocks half under water along the whole slab
  const hearts = 5;
  for (let i = 0; i < hearts; i++) {
    const z = -Dp / 2 + ((i + 0.5) / hearts) * Dp + spin(0.7);
    for (const [x, share] of [[-1.7, 0.27], [1.5, 0.48]] as const) {
      const hy = H * share * (0.75 + rnd() * 0.5);
      block(deep, F, rnd, [x + spin(0.8), hy * 0.42 - 0.25, z + spin(0.6)], [1.6, hy * 0.62, 1.25], spin(1.1), spin(0.45), spin(0.45), keep, snow);
    }
  }
  // the blocks that came down over it, each course fewer and smaller
  const courses: ReadonlyArray<readonly [count: number, level: number, size: number]> = [[7, 0.06, 1.18], [5, 0.38, 1.02], [3, 0.68, 0.84]];
  courses.forEach(([count, level, size], c) => {
    for (let i = 0; i < count; i++) {
      const z = -Dp / 2 + 0.9 + ((i + 0.15 + rnd() * 0.7) / count) * (Dp - 1.8);
      // the courses step back from the water, the foot course reaching furthest out
      const x = -W / 2 + 1.15 + c * 1.35 + rnd() * (W - 2.5 - c * 1.9);
      const y = H * level * rise(x) * 1.25 + spin(0.35);
      const r = size * (0.7 + rnd() * 0.65);
      block(i % 3 === c % 3 ? deep : ice, F, rnd, [x, y, z],
        [r * (0.85 + rnd() * 0.45), r * (0.55 + rnd() * 0.4), r * (0.75 + rnd() * 0.4)], spin(3.2), spin(0.75), spin(0.75), keep, snow);
    }
  });
  // a few broken fins standing between the blocks, the tallest toward the wall behind
  for (let i = 0; i < 4; i++) {
    const z = -Dp / 2 + 1.4 + ((i + rnd() * 0.7) / 4) * (Dp - 2.8);
    const x = -W / 2 + 2.4 + rnd() * (W - 4.4);
    const h = H * rise(x) * (i % 2 ? 1.0 : 0.62 + rnd() * 0.2);
    shard(ice, F.m(x, -0.35, z, 1, 1, 0.55, rnd() * TAU, spin(0.34), spin(0.34)),
      0.72 + rnd() * 0.3, 0.14, Math.min(H + 0.25, h + 0.35), 5, rnd, 0.3, 3);
  }
  // the box's own height and width, held by a last spire at the back and a foot block on the lane side
  shard(ice, F.m(W / 2 - 1.3, -0.4, (rnd() - 0.5) * Dp * 0.3, 1, 1, 0.8, rnd() * TAU, 0.05, -0.06), 1.05, 0.16, H + 0.62, 5, rnd, 0.24, 3);
  for (const z of [-Dp * 0.3, Dp * 0.24]) block(ice, F, rnd, [-W / 2 + 1.05, 0.1, z + spin(0.8)], [1.15, 0.62, 1.05], spin(1), spin(0.4), spin(0.4), keep, snow);
  // a cold light deep among the blocks: short broken glints, never a drawn line
  const gleam = d.out.glow(PAL.veinGlow, 0.7);
  for (let i = 0; i < 5; i++) {
    const z = -Dp / 2 + 1 + ((i + rnd()) / 5) * (Dp - 2);
    boulder(gleam, F.m(-W / 2 + 1.2 + rnd() * 1.6, 0.16 + rnd() * 0.5, z, 0.11, 0.24, 0.16, rnd() * TAU, spin(1)), 70 + i, 0.5);
  }
}

function wreckage(d: D, look: FrostBreakable, out: GroupOut): void {
  const { F, W, Dp, rnd, wy } = d;
  const ice = out.ice(wy);
  const n = look === 'wall' ? 11 : 8;
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * W * 0.9;
    const z = (rnd() - 0.5) * Math.max(Dp, 3) * 0.9;
    const r = 0.32 + rnd() * (look === 'wall' ? 0.75 : 0.5);
    floeSlab(ice, F.m(x, -0.2, z, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4), r, 0.22 + rnd() * 0.22, 5, rnd);
  }
  if (look === 'cache') {
    const board = out.paint('timber');
    for (let i = 0; i < 6; i++) board.box(F.m((rnd() - 0.5) * W * 0.8, 0.05, (rnd() - 0.5) * 3, 1 + rnd() * 1.4, 0.08, 0.24, rnd() * TAU, (rnd() - 0.5) * 0.14, (rnd() - 0.5) * 0.14));
    out.paint('red').cyl(F.m((rnd() - 0.5) * 2, -0.1, (rnd() - 0.5), 1, 1, 1, rnd() * TAU, 0, Math.PI / 2), 0.42, 0.42, 1.1, 9, 'both');
  }
}

interface Entry { group: THREE.Group; debris: THREE.Group; phase: number; floats: boolean; wreckFloats: boolean }

export const buildFrostDestructibles: SceneryModule = (ctx) => {
  const defs = ctx.layout.destructibles;
  if (defs.length === 0) return;
  const owned = new Owned();
  const entries: Entry[] = [];
  const outs: GroupOut[] = [];
  const float = new FloatSet(ctx, defs.length);
  let caches = 0;
  defs.forEach((def, i) => {
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    float.set(i, def, fr.x, fr.y, fr.z);
    const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
    const rnd = ctx.rng(`frost:destructible:${i}`);
    const look = breakableLook(def);
    const ice = look === 'floe' ? shared(ctx).pale : shared(ctx).ice;
    const out = new GroupOut(ctx, ctx.q.castShadow, ice);
    outs.push(out);
    const d: D = { out, F, rnd, W: def.width, H: def.height, Dp: def.depth, wy: fr.y };
    const lamps: Array<{ x: number; y: number; z: number }> = [];
    if (look === 'floe') pack(d);
    else if (look === 'cache') cache(d, caches++ % 3, lamps);
    else wall(d);
    const group = out.flush(`destructible:${i}:${def.kind}`);
    owned.add(ctx.root, group);
    const left = new GroupOut(ctx, false, ice);
    outs.push(left);
    wreckage(d, look, left);
    const debris = left.flush(`destructible:${i}:debris`);
    debris.visible = false;
    owned.add(ctx.root, debris);
    for (const l of lamps) ctx.lights.add({ ...l, color: PAL.blaze, intensity: 160, distance: 24, pulse: slowPulse(0.1, i * 1.7) });
    entries.push({ group, debris, phase: rnd() * TAU, floats: look === 'floe', wreckFloats: true });
  });
  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const gone = world !== null && world.destroyed[i] === 1;
        if (e.group.visible === gone) e.group.visible = !gone;
        if (e.debris.visible !== gone) e.debris.visible = gone;
        if (gone) e.debris.position.y = (e.wreckFloats ? float.clamped(i, time) : 0) + 0.05 * Math.sin(time * 1.8 + e.phase);
        else if (e.floats) e.group.position.y = float.clamped(i, time);
      }
    },
    dispose() { owned.dispose(); for (const o of outs) o.dispose(); },
  };
  ctx.addDynamic(part);
};
