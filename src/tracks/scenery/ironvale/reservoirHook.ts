/**
 * Ironvale reservoir: the swinging CRANE HOOK over the right-hand barge (layout landmark `craneHook`).
 *
 * The layout's `crane` obstacle nearest to the crimson core (s 1300, u +54) gets a long yellow lattice luffing jib
 * reaching out over the barge ramp, an A-frame mast with pendant stays and a sheave head. The hoist cable and the big
 * hook block (HoistSystem, instanced) hang exactly above the crimson core's (branch, s, u, h) and sway gently in the
 * gale (amplitude < 1 m), so the core reads as hanging under the hook.
 */
import * as THREE from 'three/webgpu';
import type { ObstacleDef, PickupDef } from '../../../core/types';
import { LFrame } from '../dynamic/propGeo';
import type { BuildContext } from '../kit/types';
import type { HoistSpec, HoistSystem, LatticeSet } from './reservoirCranes';
import { Rig, latticeBeam, tube } from './reservoirKit';

export interface HookBuild {
  hoistIndex: number;
  core: { x: number; y: number; z: number };
  /** Where the cable pivots (jib tip underside). */
  pivot: { x: number; y: number; z: number };
  /** Hook block rest position (centre of the block geometry's attachment point). */
  block: { x: number; y: number; z: number };
  length: number;
}

const IDENT = new THREE.Matrix4();

/** The crimson core nearest the barge ramps (the +9 s one that hangs under the hook). */
export function findHookCore(ctx: BuildContext): PickupDef | undefined {
  let best: PickupDef | undefined;
  for (const p of ctx.layout.pickups) {
    if (p.kind !== 'crimson' || p.branch !== 0 || (p.h ?? 0) < 6 || p.s < 1100 || p.s > 1420) continue;
    if (!best || p.s < best.s) best = p;
  }
  return best;
}

export function buildCraneHook(ctx: BuildContext, rig: Rig, lat: LatticeSet, hoists: HoistSystem): HookBuild | null {
  const core = findHookCore(ctx);
  if (!core) return null;
  const cf = ctx.frame(core.branch, core.s, core.u, core.h ?? 1.2);
  // the crane obstacle the jib hangs from: nearest `crane` to the core, same side of the channel
  let tower: ObstacleDef | undefined;
  let bestD = Infinity;
  for (const o of ctx.layout.obstacles) {
    if (o.kind !== 'crane' || o.branch !== core.branch) continue;
    const f = ctx.frame(o.branch, o.s, o.u, 0);
    const d = Math.hypot(f.x - cf.x, f.z - cf.z);
    if (Math.sign(o.u) === Math.sign(core.u) && d < bestD) { bestD = d; tower = o; }
  }
  if (!tower) return null;
  const tf = ctx.frame(tower.branch, tower.s, tower.u, tower.h ?? 0);
  // dynamic/obstacles.ts craneTower: work platform at height - 4.2 m, cabin roof up to ~ +3.6 m above it
  const platformY = tf.y + tower.height - 4.2;
  rig.at((tf.x + cf.x) / 2, (tf.z + cf.z) / 2);
  const yellow = rig.g('hazard');
  const steel = rig.g('rustSteel');
  const dark = rig.g('darkConcrete');
  const carbon = rig.g('carbon', false);

  // ── geometry in world space (identity frame) ──
  const dx = cf.x - tf.x;
  const dz = cf.z - tf.z;
  const run = Math.hypot(dx, dz);
  const ux = dx / run;
  const uz = dz / run;
  const rootY = platformY + 5.4; // the jib's underside clears the tower's cabin roof
  const pivotY = rootY - 13;
  const F0 = new LFrame();
  const root: [number, number, number] = [tf.x + ux * 1.5, rootY, tf.z + uz * 1.5];
  const tip: [number, number, number] = [cf.x - ux * 0.4, pivotY + 1.7, cf.z - uz * 0.4];
  const bays = Math.round(run / 3.6);
  latticeBeam(lat.yellow, F0, root, tip, [0, 1, 0], 3.0, 3.4, 1.3, 1.5, bays, { member: 0.26, lo: 0.85, hi: 1.1, chords: yellow, chordR: 0.2 });
  // king post from the tower platform to the jib root, with a turntable ring
  const pedY = platformY;
  tube(steel, IDENT, tf.x, pedY + 0.2, tf.z, tf.x, rootY - 1.2, tf.z, 0.55, 0.45, 6, 'both');
  steel.cyl(new THREE.Matrix4().makeTranslation(tf.x, rootY - 1.6, tf.z), 1.7, 1.7, 0.4, 10, 'both');
  dark.cyl(new THREE.Matrix4().makeTranslation(tf.x, rootY - 1.3, tf.z), 1.35, 1.35, 0.2, 10, 'both');
  // A-frame mast behind the root, pendant stays to the jib at 45 % and at the tip
  const apexY = rootY + 13;
  const ax = tf.x - ux * 0.5;
  const az = tf.z - uz * 0.5;
  const sx = -uz; // side vector
  const sz = ux;
  for (const sg of [-1, 1]) {
    tube(yellow, IDENT, tf.x + sx * sg * 1.3 - ux * 1.2, rootY + 1.0, tf.z + sz * sg * 1.3 - uz * 1.2, ax, apexY, az, 0.3, 0.2, 4, 'none');
  }
  steel.box(new THREE.Matrix4().compose(new THREE.Vector3(ax, apexY + 0.35, az), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-ux, -uz)), new THREE.Vector3(1.4, 0.7, 1.4)));
  for (const k of [0.45, 0.78, 1]) {
    const px = root[0] + (tip[0] - root[0]) * k;
    const py = root[1] + (tip[1] - root[1]) * k + 1.7;
    const pz = root[2] + (tip[2] - root[2]) * k;
    tube(carbon, IDENT, ax, apexY + 0.4, az, px, py, pz, 0.085, 0.085, 3, 'none');
  }
  // luffing backstays to the tower corners
  for (const sg of [-1, 1]) tube(carbon, IDENT, ax, apexY + 0.4, az, tf.x - ux * 2.4 + sx * sg * 2.2, rootY - 3.3, tf.z - uz * 2.4 + sz * sg * 2.2, 0.08, 0.08, 3, 'none');
  // sheave head at the tip: housing, twin sheaves, guard rails and the aviation lamp
  const hq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-ux, -uz));
  const mat = new THREE.Matrix4();
  yellow.box(mat.compose(new THREE.Vector3(cf.x, pivotY + 0.7, cf.z), hq, new THREE.Vector3(2.8, 1.8, 3.2)));
  steel.box(mat.compose(new THREE.Vector3(cf.x, pivotY - 0.3, cf.z), hq, new THREE.Vector3(2.0, 0.3, 2.4)));
  for (const sg of [-1, 1]) steel.cyl(mat.compose(new THREE.Vector3(cf.x + sx * sg * 0.55, pivotY + 0.3, cf.z + sz * sg * 0.55), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(-ux, -uz), Math.PI / 2, 'YXZ')), new THREE.Vector3(1, 1, 1)), 0.7, 0.7, 0.3, 10, 'both');
  const red = rig.e('#ff2a1a', 4.5);
  red.box(mat.compose(new THREE.Vector3(cf.x, pivotY + 2.1, cf.z), hq, new THREE.Vector3(0.5, 0.5, 0.5)));
  ctx.lights.add({ x: cf.x, y: pivotY + 2.1, z: cf.z, color: '#ff3a24', intensity: 1200, distance: 60, pulse: (t) => (Math.sin(t * 2.4 + 0.6) > 0.2 ? 1 : 0.15) });

  // ── hoist: cable pivot at the jib tip, hook block directly above the core ──
  const blockScale = 2.2; // big, hazard-yellow block so the +9 s core is staged at chase distance
  const hookDrop = 3.25 * blockScale; // attach point -> hook bottom
  const attachY = cf.y + 3.5 + hookDrop; // hook bottom 3.5 m above the core centre (clear of its rings)
  const length = pivotY - 0.2 - attachY;
  const spec: HoistSpec = {
    px: cf.x, py: pivotY - 0.2, pz: cf.z, tx: ux, tz: uz, travel: 0, length, swing: 0.6, phase: 1.3, yaw: Math.atan2(-ux, -uz),
    blockScale, trolley: false, alive: 1,
  };
  // crimson work light on the core line: reads from the chase camera and lights the hook block
  ctx.lights.add({ x: cf.x, y: attachY - hookDrop * 0.5, z: cf.z, color: '#ff3a4a', intensity: 900, distance: 45, pulse: (t) => 0.75 + 0.25 * Math.sin(t * 3.1) });
  const hoistIndex = hoists.add(spec);
  return {
    hoistIndex, core: { x: cf.x, y: cf.y, z: cf.z }, pivot: { x: cf.x, y: pivotY - 0.2, z: cf.z },
    block: { x: cf.x, y: attachY, z: cf.z }, length,
  };
}
