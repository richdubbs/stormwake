/**
 * FROSTMAW FJORD obstacles. Same cylinders as the layout's (position, radius, height), new bodies, each lit so it reads early
 * against the black water:
 *
 *  - the fjord's pillars (gorge, terraces, cascade): clusters of broken pale ice prisms, with a pale ring and soft foam where the
 *    water laps them and a small amber marker on top;
 *  - the harbor mouth's floes: stacked slabs of pack ice with an upright shard;
 *  - the bay's skerries: dark layered rock under a snow cap, a collar of broken ice at the waterline, an amber beacon on a frame.
 *
 * The calving's five icebergs are the glacier module's (they rise with the catastrophe); the barge row under the icebreaker is
 * left to the shared builder exactly as it was.
 */
import { buildObstacles } from '../../dynamic/obstacles';
import { LFrame } from '../../dynamic/propGeo';
import type { ObstacleDef } from '../../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, Owned, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { foamPadMaterial } from '../materials';
import { boulder, floeSlab, shard } from '../shapes';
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

function marker(ctx: BuildContext, out: Out, x: number, y: number, z: number, r: number, rnd: () => number): void {
  lantern({ frame: out.paint('steel'), glow: out.glow(PAL.blaze, 3.2) }, x, y, z, r);
  ctx.lights.add({ x, y: y + 0.3, z, color: PAL.blaze, intensity: 140, distance: 22, pulse: slowPulse(0.12, rnd() * TAU), volumetric: 0.2 });
}

function pillar(ctx: BuildContext, out: Out, F: LFrame, R: number, H: number, wy: number, rnd: () => number): void {
  const ice = out.ice(wy);
  shard(ice, F.m(0, -2.2, 0), R * 0.98, R * 0.6, H + 1.9, 7, rnd, 0.17, 3);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd();
    const d = R * (0.46 + rnd() * 0.24);
    shard(ice, F.m(Math.cos(a) * d, -1.6, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, (rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.24),
      R * (0.4 + rnd() * 0.17), R * 0.16, H * (0.32 + rnd() * 0.4) + 1.6, 5, rnd, 0.2);
  }
  // broken ice knocked round the foot
  for (let i = 0; i < 5; i++) {
    const a = rnd() * TAU;
    floeSlab(ice, F.m(Math.cos(a) * R * 1.04, -0.12, Math.sin(a) * R * 1.04, 1, 1, 1, rnd() * TAU), R * (0.2 + rnd() * 0.17), 0.28 + rnd() * 0.2, 6, rnd);
  }
  const top = F.point(0, H + 0.16, 0, new THREE.Vector3());
  marker(ctx, out, top.x, top.y, top.z, 0.3, rnd);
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
    if (look === 'pillar') pillar(ctx, out, F, def.radius, def.height, fr.y, rnd);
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
