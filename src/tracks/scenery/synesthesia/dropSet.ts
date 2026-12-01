/**
 * The Drop's set piece: three giant speaker cones beside the nave, behind the physical shockwave's source (main
 * s3470, outside the channel on the right). One mesh. The cone membranes thump on every beat and with the live
 * bass, wind up (under 1 Hz) while the drop is armed, and ring at impact; rainbows run out of the throats. The
 * shockwave itself is the water system's and the foam column the VFX team's. The membranes are cymatic figures in
 * the library's colours, so the sound can be seen.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../core/math';
import { dmtPixelNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import type { WorldState } from '../../../core/contracts';
import { SYNESTHESIA_LANDMARKS } from '../../layouts/synesthesia';
import type { SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, beatSwellOf, glowBuilder, governed, lumaMatched, opaqueMaterial, paintSurface, strut, synShared,
  trackPoint, type SynShared, type V3,
} from './synKit';

export const DROP_ID = 'the-drop';
export const PUMP_MAX_M = 2.4;
/** The membranes' thump on every beat, m. */
const BEAT_PUMP_M = 1.3;

/** [metres along the track from the drop landmark, radius, centre height over the water] */
const CONES: ReadonlyArray<readonly [number, number, number]> = [[0, 11, 14], [-23, 7, 9], [23, 7, 9]];

/** Cone cross-section: [radius fraction, depth behind the front plane (radius fraction), pump weight, colour, luma]. */
const PROFILE: ReadonlyArray<readonly [number, number, number, string, number]> = [
  [1.08, 0.02, 0, SYN.cyan, 1.9], [1.0, 0, 0, SYN.cyan, 1.9], [0.95, 0.03, 0, SYN.indigo, 0.05],
  [0.9, 0.07, 0.08, SYN.violet, 1.1], [0.82, 0.12, 0.2, SYN.indigo, 0.045], [0.6, 0.27, 0.55, SYN.violet, 0.5],
  [0.4, 0.4, 0.85, SYN.indigo, 0.08], [0.32, 0.44, 1, SYN.magenta, 1.5], [0.24, 0.34, 1, SYN.magenta, 0.75],
  [0.12, 0.27, 1, SYN.violet, 0.55], [0.001, 0.25, 1, SYN.gold, 1.3],
];

/** Membrane push in metres toward the channel. `bass` 0..1 moves it only while no drop is running. */
export function speakerPump(world: WorldState | null, time: number, bass: number): number {
  let phase = 0;
  let impactAt = -1;
  if (world) {
    for (let i = 0; i < world.catastrophes.length; i++) {
      const c = world.catastrophes[i]!;
      if (c.id === DROP_ID) { phase = c.phase; impactAt = c.impactAt; }
    }
  }
  const now = world ? world.time : time;
  const since = impactAt >= 0 ? now - impactAt : -1;
  if (since >= 0 && since < 4) return PUMP_MAX_M * Math.exp(-since * 1.1) * Math.cos(since * Math.PI * 2 * 1.25);
  if (phase === 1) return 0.45 * Math.sin(now * Math.PI * 2 * 0.9);
  return 0.55 * clamp(bass, 0, 1); // flash-safe: geometry
}

function speakerMaterial(shared: SynShared, pump: Node, front: Node): THREE.MeshBasicNodeMaterial {
  const m = opaqueMaterial('syn:speakers', true);
  const weight: Node = T.attribute('aPump', 'float');
  m.positionNode = T.positionLocal.add(front.mul(weight).mul(pump));
  const tint: Node = T.attribute('aTint', 'vec3');
  const cone: Node = T.attribute('aCone', 'vec2'); // angle (turns), radius as a share of the cone's
  m.colorNode = T.Fn(() => {
    const angle = cone.x.mul(Math.PI * 2);
    const p = T.vec2(T.cos(angle), T.sin(angle)).mul(cone.y.mul(1.45)).toVar();
    const px = dmtPixelNode(T.vec2(angle, cone.y).mul(1.45)).toVar();
    const figure = paintSurface(shared, 'cymatics', p, px, { hue: cone.y.mul(0.6), level: 0.95 });
    // the surround keeps its neon trim; the membrane is the figure
    const membrane = T.smoothstep(1.0, 0.9, cone.y);
    return T.vec4(T.mix(governed(tint, shared.trip), figure, membrane.mul(0.86)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export const buildSynDropSet: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const mark = SYNESTHESIA_LANDMARKS.dropSpeakers!;
  const baseU = mark.u ?? 40;
  const grid = new AttrGrid([['aPump', 1], ['aTint', 3], ['aCone', 2]]);
  const frontDir = new THREE.Vector3();
  const scratch = {} as TrackFrame;
  const SEG = ctx.q.quality === 'low' ? 24 : 40;
  for (const [along, radius, height] of CONES) {
    const s = mark.s + along;
    // keep the whole cabinet clear of the channel edge
    const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
    let u = Math.max(baseU, hw + 7);
    let f = trackPoint(ctx, 0, s, u, height, scratch);
    for (let tries = 0; tries < 12 && !shared.clear.airClear(f.x, f.y - radius * 1.1, f.z, 2, 3); tries++) {
      u += 4;
      f = trackPoint(ctx, 0, s, u, height, scratch);
    }
    const centre: V3 = [f.x, f.y, f.z];
    const tx = f.tx, tz = f.tz, rx = f.rx, rz = f.rz;
    const tl = Math.hypot(tx, tz) || 1;
    frontDir.set(-rx, 0, -rz);
    const at = (r: number, angle: number, back: number): V3 => [
      centre[0] + (tx / tl) * Math.cos(angle) * r + rx * back,
      centre[1] + Math.sin(angle) * r,
      centre[2] + (tz / tl) * Math.cos(angle) * r + rz * back,
    ];
    grid.grid(PROFILE.length, SEG + 1, (row, col, out) => {
      const [fr, depth, weight, hex, luma] = PROFILE[row]!;
      const point = at(radius * fr, (col / SEG) * Math.PI * 2, depth * radius);
      out[0] = point[0];
      out[1] = point[1];
      out[2] = point[2];
      const tint = lumaMatched(hex, luma);
      return [weight * (radius / 11), tint.x, tint.y, tint.z, col / SEG, fr];
    });
    // dim cabinet frame behind the cone and two legs into the sea
    const cabinet = glowBuilder(ctx, SYN.indigo, 0.035, centre[0], centre[2]);
    const half = radius * 1.18;
    const corner = (a: number, b: number): V3 => [
      centre[0] + (tx / tl) * a * half + rx * radius * 0.55, centre[1] + b * half,
      centre[2] + (tz / tl) * a * half + rz * radius * 0.55,
    ];
    const corners: V3[] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    for (let i = 0; i < 4; i++) strut(cabinet, corners[i]!, corners[(i + 1) % 4]!, 0.9);
    for (const leg of [corners[0]!, corners[1]!]) strut(cabinet, [leg[0], -4, leg[2]], leg, 1.1);
    const trim = glowBuilder(ctx, SYN.violet, 0.5, centre[0], centre[2]);
    for (let i = 0; i < 4; i++) strut(trim, corners[i]!, at(radius * 1.08, Math.PI * (1.25 + i * 0.5), 0), 0.25);
  }
  const geometry = grid.build();
  if (!geometry) return;
  geometry.boundingSphere!.radius += PUMP_MAX_M;
  const pump: Node = T.uniform(0);
  const front: Node = T.uniform(frontDir.clone());
  const material = shared.own(speakerMaterial(shared, pump, front));
  shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:speakers', 900);
  ctx.addDynamic({
    update(_dt, time, _camera, world): void {
      const push = speakerPump(world, time, shared.trip.uBass.value as number); // flash-safe: geometry
      pump.value = clamp(push + BEAT_PUMP_M * beatSwellOf(shared.trip), -PUMP_MAX_M, PUMP_MAX_M);
    },
    dispose(): void {},
  });
};
