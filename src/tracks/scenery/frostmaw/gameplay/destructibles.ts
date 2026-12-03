/**
 * FROSTMAW FJORD destructibles. Same boxes as the layout's (footprint, height, index), new bodies that read as ice:
 *
 *  - rafts: broken floes of pack ice riding the swell (the strait module heaps its bursting brash on top of them);
 *  - the supply caches (gorge, glacier, cascade): stores half swallowed by a buttress of clear ice, crates and drums breaking out
 *    of its face, a marker pennant and an amber lamp;
 *  - the three slabs of the Blue Crevasse's false wall: one jagged plug of fractured blue ice, crowded with pointed shards, thin
 *    dim fissures running in its face.
 *
 * Smashed, each leaves broken ice (and a few boards from the caches) on the water. Footprints and behaviour are the shared ones.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { DestructibleDef } from '../../../../core/types';
import { FloatSet } from '../../dynamic/floating';
import { LFrame } from '../../dynamic/propGeo';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { boulder, facets, floeSlab, shard } from '../shapes';
import { GroupOut } from './out';

const TAU = Math.PI * 2;

export type FrostBreakable = 'floe' | 'cache' | 'wall';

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

/** The false wall's fractured face: [metres from the box's lane side, height as a share of this station's crest]. */
const PLUG: ReadonlyArray<readonly [number, number]> = [[0.75, -0.16], [0.5, 0.24], [1.15, 0.55], [1.0, 0.8], [3.6, 1], [6.6, 0.84], [8.2, 0.4], [8.4, -0.16]];

/**
 * One slab of the false wall: part of a single jagged plug of ice. A broken core with a saw-toothed crest, crowded on the lane side
 * and through the top with pointed shards of every size leaning into one another; thin dim fissures run deep in its face.
 */
function wall(d: D): void {
  const { F, W, H, Dp, rnd, wy } = d;
  const ice = d.out.ice(wy);
  const n = 11;
  const face: Array<Array<[number, number, number]>> = [];
  for (let i = 0; i < n; i++) {
    const end = i === 0 || i === n - 1;
    const z = -Dp / 2 + (i / (n - 1)) * Dp + (end ? 0 : (rnd() - 0.5) * 0.8);
    const crest = H * (0.52 + (i % 2 === 1 ? 0.24 : 0) + rnd() * 0.22) * (end ? 0.82 : 1);
    face.push(PLUG.map(([x, y], k) => {
      const free = k > 0 && k < PLUG.length - 1;
      return [
        -W / 2 + Math.min(W - 0.35, (x / 8.9) * W + (free ? (rnd() - 0.5) * 1.15 : 0)),
        y < 0 ? y * H : Math.min(H + 0.35, y * crest * (free ? 0.86 + rnd() * 0.28 : 1)),
        z + (free && !end ? (rnd() - 0.5) * 0.75 : 0),
      ];
    }));
  }
  const tris: number[] = [];
  const put = (...ps: ReadonlyArray<readonly [number, number, number]>): void => { for (const p of ps) tris.push(p[0], p[1], p[2]); };
  for (let i = 0; i + 1 < n; i++) {
    const a = face[i]!; const b = face[i + 1]!;
    for (let k = 0; k + 1 < PLUG.length; k++) {
      if ((i + k) % 2 === 0) { put(a[k]!, b[k + 1]!, a[k + 1]!); put(a[k]!, b[k]!, b[k + 1]!); }
      else { put(a[k]!, b[k]!, a[k + 1]!); put(a[k + 1]!, b[k]!, b[k + 1]!); }
    }
  }
  for (const [row, flip] of [[face[0]!, false], [face[n - 1]!, true]] as const) {
    const hub: [number, number, number] = [0, H * 0.2, row[0]![2] + (flip ? 0.35 : -0.35)];
    for (let k = 0; k + 1 < row.length; k++) { if (flip) put(hub, row[k + 1]!, row[k]!); else put(hub, row[k]!, row[k + 1]!); }
  }
  facets(ice, F.m(0, 0, 0), tris);
  // shards banked against the lane face, leaning out and along, every one pointed
  for (let i = 0; i < 12; i++) {
    const z = -Dp / 2 + 1 + ((i + rnd() * 0.8) / 12) * (Dp - 2);
    const big = i % 3 === 1;
    const r = big ? 0.8 + rnd() * 0.35 : 0.36 + rnd() * 0.32;
    const h = H * (big ? 0.82 + rnd() * 0.3 : 0.28 + rnd() * 0.38);
    shard(ice, F.m(-W / 2 + r + 0.25 + rnd() * 0.5, -0.55, z, 0.8, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.34, 0.04 + rnd() * 0.2),
      r, 0.09 + rnd() * 0.1, Math.min(H + 0.55, h + 0.5), 5, rnd, 0.3, 3);
  }
  // spires through the crest, and blocks wedged in behind
  for (let i = 0; i < 6; i++) {
    const z = -Dp / 2 + 1.2 + ((i + rnd() * 0.7) / 6) * (Dp - 2.4);
    shard(ice, F.m((rnd() - 0.6) * W * 0.4, H * 0.34, z, 1, 1, 0.75, rnd() * TAU, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.42),
      0.62 + rnd() * 0.35, 0.1, Math.min(H * 0.66 + 0.4, H * (0.34 + rnd() * 0.32)), 5, rnd, 0.3);
  }
  for (const sd of [-1, 1]) shard(ice, F.m(sd * (W / 2 - 1.2), -0.5, (rnd() - 0.5) * Dp * 0.5, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.2), 1.0, 0.24, H * (0.55 + rnd() * 0.2), 6, rnd, 0.26);
  // fissures: hairline, dim, lying in the face and broken where the light does not reach out
  const crack = d.out.glow(PAL.veinGlow, 0.85);
  const on = (zi: number, k: number): [number, number, number] => {
    const i = Math.max(0, Math.min(n - 1.001, zi));
    const j = Math.max(0, Math.min(2.999, k));
    const a = face[Math.floor(i)]!; const b = face[Math.floor(i) + 1]!;
    const ti = i - Math.floor(i); const tk = j - Math.floor(j); const c = Math.floor(j);
    const mix = (m: 0 | 1 | 2): number => (a[c]![m] * (1 - tk) + a[c + 1]![m] * tk) * (1 - ti) + (b[c]![m] * (1 - tk) + b[c + 1]![m] * tk) * ti;
    return [mix(0) - 0.07, mix(1), mix(2)];
  };
  for (let c = 0; c < 4; c++) {
    let zi = 1 + c * 2.3 + rnd(); let k = 0.35 + rnd() * 0.4;
    for (let step = 0; step < 7 && k < 2.9; step++) {
      const nz = zi + (rnd() - 0.5) * 0.95; const nk = k + 0.22 + rnd() * 0.3;
      const p = on(zi, k); const q = on(nz, nk);
      if (rnd() < 0.78) {
        const dy = q[1] - p[1]; const dz = q[2] - p[2]; const dx = q[0] - p[0];
        const len = Math.hypot(dx, dy, dz);
        const th = 0.055 * (1 - step / 9);
        crack.box(F.m((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, th, th, len, Math.atan2(dx, dz), -Math.asin(Math.max(-1, Math.min(1, dy / Math.max(0.001, len))))));
      }
      zi = nz; k = nk;
    }
  }
  const snow = d.out.terrain('plaster', -1000);
  for (let i = 1; i < n; i += 3) {
    const p = face[i]![4]!;
    boulder(snow, F.m(p[0] + 0.3, p[1] - 0.2, p[2], 0.72, 0.26, 0.66, rnd() * TAU), 30 + i, 0.34);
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
