/**
 * FROSTMAW FJORD obstacles. Same cylinders as the layout's (position, radius, height), new bodies, each lit so it reads early
 * against the black water:
 *
 *  - the fjord's pillars (gorge, terraces, cascade): a rock stump carrying a ragged snow-capped mass of glacier ice, with broken ice
 *    and soft foam where the water laps it and a small amber marker on top;
 *  - the harbor mouth's floes: stacked slabs of pack ice with an upright shard;
 *  - the bay's skerries: dark layered rock under a snow cap, a collar of broken ice at the waterline, an amber beacon on a frame.
 *
 * The calving's five icebergs are the glacier module's (they rise with the catastrophe); the barge row under the icebreaker is
 * handed to the shared builder, which draws nothing for it: the ship and the ice under her bow (../strait.ts) are its body.
 */
import { buildObstacles } from '../../dynamic/obstacles';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { LFrame } from '../../dynamic/propGeo';
import type { ObstacleDef } from '../../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, Owned, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { foamPadMaterial } from '../materials';
import { boulder, floeSlab, icicleAt, shard } from '../shapes';
import * as THREE from 'three/webgpu';
import { PadBatch, waterAt } from './curtains';
import { KitOut, type Out } from './out';

const TAU = Math.PI * 2;

export type FrostObstacleLook = 'pillar' | 'floe' | 'skerry';

export function obstacleLook(def: ObstacleDef): FrostObstacleLook {
  if (def.branch === 0 && def.s < 520) return 'floe';
  if (def.branch === 0 && def.s > 3107 && def.s < 3770) return 'skerry';
  return 'pillar';
}

function marker(ctx: BuildContext, out: Out, x: number, y: number, z: number, r: number, rnd: () => number, power = 140): void {
  lantern({ frame: out.paint('steel'), glow: out.glow(PAL.blaze, 3.2) }, x, y, z, r);
  ctx.lights.add({ x, y: y + 0.3, z, color: PAL.blaze, intensity: power, distance: 22, pulse: slowPulse(0.12, rnd() * TAU), volumetric: 0.2 });
}

/** Wind-packed snow lying on a ledge: a soft lumpy dome `r` across and `h` high, its rim hanging a little below the ledge. */
function snowHeap(g: GeoBuilder, m: THREE.Matrix4, r: number, h: number, rnd: () => number): void {
  const cols = 11;
  const profile: ReadonlyArray<readonly [out: number, up: number]> = [[0.5, -0.7], [1.04, -0.08], [0.84, 0.55], [0.46, 0.9], [0.02, 1]];
  const lumps = Array.from({ length: cols - 1 }, () => 0.74 + rnd() * 0.5);
  const sag = Array.from({ length: cols - 1 }, () => (rnd() - 0.5) * 0.5);
  const pts: number[] = [];
  profile.forEach(([out, up], k) => {
    for (let c = 0; c < cols; c++) {
      const a = ((c % (cols - 1)) / (cols - 1)) * TAU;
      const rr = r * out * (k === profile.length - 1 ? 1 : lumps[c % (cols - 1)]!);
      pts.push(Math.cos(a) * rr, h * (up + (k === 0 ? sag[c % (cols - 1)]! * 1.7 : k === 1 ? sag[c % (cols - 1)]! * 0.5 : 0)), Math.sin(a) * rr);
    }
  });
  g.grid(profile.length, cols, pts, { flip: true, closeCols: true }, m);
}

/**
 * A fjord pillar: a stump of dark rock at the waterline carrying a ragged mass of glacier ice that steps and breaks on its way up,
 * splinters of clear ice leaning off it, snow heaped on its head and on its ledges, icicles under the heaps.
 */
function pillar(ctx: BuildContext, out: Out, F: LFrame, R: number, H: number, wy: number, seed: number, rnd: () => number): void {
  boulder(out.terrain('rock', wy), F.m(0, -0.9, 0, R * 0.93, 2.3, R * 0.93, rnd() * 6), seed, 0.32);
  const body = out.terrain('yachtWhite', wy);
  shard(body, F.m(0, -1.2, 0), R * 0.84, R * 0.5, H * 0.7 + 1.2, 11, rnd, 0.27, 6);
  shard(body, F.m(R * 0.14, H * 0.42, -R * 0.1, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3), R * 0.5, R * 0.2, H * 0.56, 8, rnd, 0.34, 4);
  const ice = out.ice(wy);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd();
    const d = R * (0.5 + rnd() * 0.24);
    // (every other splinter is the glacier's own ice, snowed and sea-worn: all of them clear, the stack read as cut gems)
    shard(i % 2 === 0 ? body : ice, F.m(Math.cos(a) * d, -0.4 + rnd() * 1.2, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5),
      R * (0.22 + rnd() * 0.16), R * 0.1, H * (0.24 + rnd() * 0.42) + 0.8, 6, rnd, 0.3, 3);
  }
  // broken shelves jutting from the mass at no one height, tilted: they catch the snow and cut the upright facets across
  for (let i = 0; i < 4; i++) {
    const a = i * 1.9 + rnd() * 1.2;
    const t = 0.14 + i * 0.15 + rnd() * 0.07;
    const d = R * (0.56 - t * 0.2);
    floeSlab(body, F.m(Math.cos(a) * d, H * t, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4),
      R * (0.24 + rnd() * 0.14), 0.3 + rnd() * 0.35, 7, rnd);
  }
  // snow: a heap on the head and drifts caught on the ledges below it, an icicle fringe under each
  // (plain white paint: the field snow shows rock on anything steeper than a slope, and a heap is steep all round its rim)
  const snow = out.paint('white');
  const frost = out.ice(wy);
  const heaps: ReadonlyArray<readonly [h: number, off: number, r: number]> = [[H * 0.78, 0.1, 0.4], [H * 0.55, 0.36, 0.36], [H * 0.32, 0.5, 0.32]];
  heaps.forEach(([h, off, r], k) => {
    const a = (k * 2.4 + rnd()) % TAU;
    const x = Math.cos(a) * R * off; const z = Math.sin(a) * R * off;
    snowHeap(snow, F.m(x, h - 0.08, z, 1, 1, 0.78, rnd() * TAU, (rnd() - 0.5) * 0.46), R * r * 1.08, 0.34 + rnd() * 0.24, rnd);
    for (let i = 0; i < 5; i++) {
      const t = a + (i - 2) * 0.42 + (rnd() - 0.5) * 0.2;
      const q = F.point(x + Math.cos(t) * R * r * 0.82, h - 0.12, z + Math.sin(t) * R * r * 0.74, new THREE.Vector3());
      const len = 0.2 + rnd() * rnd() * 1.1;
      icicleAt(frost, q.x, q.y, q.z, 0.05 + len * 0.08, len, 4);
    }
  });
  // broken ice knocked round the foot
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rnd() * 0.7;
    floeSlab(ice, F.m(Math.cos(a) * R * 1.02, -0.12, Math.sin(a) * R * 1.02, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.24),
      R * (0.18 + rnd() * 0.24), 0.14 + rnd() * 0.18, 7, rnd);
  }
  // (a small lamp on an iron tripod bedded in the head snow, standing clear of it and burning low, or it paints the ice under it
  // the colour of sandstone; set on one thin pin it read as an orange knob)
  const top = F.point(0, H + 0.14, 0, new THREE.Vector3());
  tripod(out.paint('steel'), top.x, top.y - 0.26, top.z, 0.62, 1.35);
  marker(ctx, out, top.x, top.y, top.z, 0.21, rnd, 45);
}

/** Three iron legs spreading from a small collar at (x, y, z) down `drop` metres to a foot `spread` metres out. */
function tripod(g: GeoBuilder, x: number, y: number, z: number, spread: number, drop: number): void {
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.4;
    const foot = new THREE.Vector3(x + Math.cos(a) * spread, y - drop, z + Math.sin(a) * spread);
    const dir = new THREE.Vector3(x, y, z).sub(foot);
    const len = dir.length();
    g.box(new THREE.Matrix4().compose(
      foot.clone().addScaledVector(dir, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
      new THREE.Vector3(0.08, len, 0.08),
    ));
  }
  g.cylAt(x, y - 0.07, z, 0.2, 0.2, 0.09, 6);
}

function floe(ctx: BuildContext, out: Out, F: LFrame, R: number, H: number, wy: number, rnd: () => number): void {
  const ice = out.ice(wy);
  floeSlab(ice, F.m(0, -0.5, 0), R * 0.98, 1.35, 9, rnd);
  floeSlab(ice, F.m(R * 0.2, 0.55, -R * 0.16, 1, 1, 1, rnd() * 6, 0.12, -0.16), R * 0.7, 0.9, 7, rnd);
  floeSlab(ice, F.m(-R * 0.3, 0.95, R * 0.2, 1, 1, 1, rnd() * 6, -0.3, 0.2), R * 0.46, 0.7, 6, rnd);
  shard(ice, F.m(-R * 0.08, 0.2, -R * 0.1, 1, 1, 1, rnd() * 6, 0.1, 0.14), R * 0.34, R * 0.12, H - 0.45, 5, rnd, 0.22);
  shard(ice, F.m(R * 0.46, 0.2, R * 0.3, 1, 1, 1, rnd() * 6, -0.3, -0.2), R * 0.22, R * 0.07, H * 0.55, 5, rnd, 0.22);
  const p = F.point(R * 0.5, 1.9, -R * 0.45, new THREE.Vector3());
  out.paint('steel').cylAt(p.x, wy + 0.4, p.z, 0.1, 0.07, 1.3, 5, 'none');
  marker(ctx, out, p.x, p.y + 0.15, p.z, 0.28, rnd);
}

function skerry(ctx: BuildContext, out: Out, F: LFrame, R: number, H: number, wy: number, seed: number, rnd: () => number): void {
  const rock = out.terrain('rock', wy);
  boulder(rock, F.m(0, -0.4, 0, R * 0.9, 2.5, R * 0.9), seed, 0.3);
  boulder(rock, F.m(-R * 0.16, H * 0.34, R * 0.08, R * 0.56, H * 0.4, R * 0.5, rnd() * 6), seed + 7, 0.38);
  boulder(rock, F.m(R * 0.34, H * 0.2, -R * 0.26, R * 0.38, H * 0.32, R * 0.34, rnd() * 6, 0.2), seed + 13, 0.42);
  shard(rock, F.m(-R * 0.2, H * 0.3, R * 0.05, 1, 1, 1, rnd() * 6, 0.08, 0.1), R * 0.34, R * 0.1, H * 0.62, 6, rnd, 0.24);
  const ice = out.ice(wy);
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd() * 0.4;
    const d = R * (0.84 + rnd() * 0.2);
    floeSlab(ice, F.m(Math.cos(a) * d, -0.28, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.22, (rnd() - 0.5) * 0.22),
      R * (0.17 + rnd() * 0.13), 0.5 + rnd() * 0.45, 6, rnd);
  }
  // the beacon: a tripod of painted steel on the crown, an amber lamp at its head
  const steel = out.paint('yellow');
  const top = F.point(R * 0.2, H - 0.35, -R * 0.16, new THREE.Vector3());
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    const len = H * 0.52;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(top.x + Math.cos(a) * 0.45, top.y - len / 2 - 0.25, top.z + Math.sin(a) * 0.45),
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-Math.cos(a) * 0.32, 1, -Math.sin(a) * 0.32).normalize()),
      new THREE.Vector3(0.14, len, 0.14),
    );
    steel.box(m);
  }
  marker(ctx, out, top.x, top.y + 0.12, top.z, 0.42, rnd);
}

export const buildFrostObstacles: SceneryModule = (ctx) => {
  const defs = ctx.layout.obstacles;
  if (defs.length === 0) return;
  // the barges (the icebreaker's collision row) go to the shared builder with their own indices: a sparse copy of the list
  if (defs.some((o) => o.kind === 'barge')) {
    const barges = defs.slice();
    barges.forEach((o, i) => { if (o.kind !== 'barge') delete barges[i]; });
    buildObstacles({ ...ctx, layout: { ...ctx.layout, obstacles: barges } });
  }
  const owned = new Owned();
  const pads = new PadBatch();
  defs.forEach((def, i) => {
    if (def.kind === 'barge' || def.catastrophe) return;
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    const out = new KitOut(ctx, fr.x, fr.z);
    const F = new LFrame(fr.x, fr.y, fr.z, 0);
    const rnd = ctx.rng(`frost:obstacle:${i}`);
    const look = obstacleLook(def);
    if (look === 'pillar') pillar(ctx, out, F, def.radius, def.height, fr.y, i * 2.71, rnd);
    else if (look === 'floe') floe(ctx, out, F, def.radius, def.height, fr.y, rnd);
    else skerry(ctx, out, F, def.radius, def.height, fr.y, i * 3.17, rnd);
    const under = waterAt(ctx, def.branch, def.s);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + rnd();
      pads.lay(under, 0.13 + k * 0.012, fr.x + Math.cos(a) * def.radius * 0.72, fr.z + Math.sin(a) * def.radius * 0.72, def.radius * 0.95, def.radius * 0.8, a);
    }
  });
  if (!pads.empty) {
    const mat = owned.own(foamPadMaterial(ctx.fx.time, 'frostmaw:obstacleFoam'));
    const mesh = new THREE.Mesh(pads.build(), mat);
    mesh.name = 'obstacle:frost-foam';
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    owned.add(ctx.root, mesh);
    owned.own(mesh.geometry);
  }
  const part: DynamicPart = { update() { /* static */ }, dispose() { owned.dispose(); } };
  ctx.addDynamic(part);
};
