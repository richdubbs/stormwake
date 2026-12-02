/**
 * The Drop's set piece: three giant speaker cones beside the Organ Nave, behind the physical shockwave's source
 * (RIDE_LANDMARKS.dropSpeakers: 44 m outside the channel on the left, the east side, where the pipes of the organ
 * stand: the shockwave is what brings them down). The cones face the channel from whichever side that landmark is on,
 * at the free place nearest to it (planDropCones). One mesh. The cone membranes thump on every beat and with the live
 * bass, wind up (under 1 Hz) while the drop is armed, and ring at impact; rainbows run out of the throats. The
 * shockwave itself is the water system's and the foam column the VFX team's. The membranes are cymatic figures in
 * the library's colours, so the sound can be seen.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../core/math';
import { dmtPixelNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import type { WorldState } from '../../../core/contracts';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, beatSwellOf, glowBuilder, governed, lumaMatched, opaqueMaterial, paintSurface, strut, synShared,
  trackPoint, type SynShared, type V3,
} from './synKit';

export const DROP_ID = 'the-drop';
export const PUMP_MAX_M = 2.4;
/** The membranes' thump on every beat, m. */
const BEAT_PUMP_M = 1.3;

/** [metres along the track from the middle of the group, radius, centre height over the water] */
const CONES: ReadonlyArray<readonly [number, number, number]> = [[0, 11, 14], [-23, 7, 9], [23, 7, 9]];

/** The Organ Nave (RIDE_RIDES organNave, real s 2877-3038): the cones stand beside it, never in front of the rose window. */
const NAVE = RIDE_RIDES.find((ride) => ride.id === 'organNave')!;
/** The first cone may stand this far before the start of the nave (the rose window's plane is 17 m before it). */
const NAVE_MARGIN_M = 8;
/** The group's middle is looked for this far upstream and downstream of the landmark, every GROUP_STEP_M, nearest first. */
const GROUP_BACK_M = 120;
const GROUP_FWD_M = 90;
const GROUP_STEP_M = 5;
/** A cone may stand at most this far (m) out of its nominal row to find room. */
const GROUP_MAX_PUSH_M = 8;
/** The fallback (no free site within the search): the old behaviour, a cone pushed out by up to this far, m. */
const FALLBACK_MAX_PUSH_M = 48;

export interface DropCone {
  /** Distance along the main line of the cone's centre, m. */
  s: number;
  /** Lateral offset of the membrane's centre from the main line, m (signed: the side of the channel it stands on). */
  u: number;
  radius: number;
  /** Centre height over the water at that u, m. */
  height: number;
}

export interface DropSite {
  /** The side of the channel the cones stand on (+1 right, -1 left): the side of the landmark. */
  side: -1 | 1;
  /** Middle of the group, real s: this is where the monoliths leave a gap, too. */
  s: number;
  cones: DropCone[];
}

/**
 * Where the three speaker cones of The Drop stand: beside the Organ Nave, on the side of RIDE_LANDMARKS.dropSpeakers, at
 * the free place nearest to that landmark. A place is free when every cone clears every channel by the clear height
 * (the lower arm of the Bell Tower runs under the east edge of the nave, and the Organ Pipes route climbs out of it past
 * s 2940, so the stretch in front of both is not). The landmark is the splash point of the shockwave; the cones stand
 * behind the nearest free stretch of it. Build time only; the monoliths call it too and always get the same answer.
 */
export function planDropCones(ctx: BuildContext, shared: SynShared): DropSite {
  const mark = RIDE_LANDMARKS.dropSpeakers;
  const side: -1 | 1 = mark.u < 0 ? -1 : 1;
  const baseU = Math.abs(mark.u);
  const scratch = {} as TrackFrame;
  /** The membrane's lowest point and both ends, the four cabinet corners, and the two legs down to the sea. */
  const fits = (cone: DropCone): boolean => {
    const f = trackPoint(ctx, 0, cone.s, cone.u, cone.height, scratch);
    const tl = Math.hypot(f.tx, f.tz) || 1;
    const tx = f.tx / tl, tz = f.tz / tl;
    const back = (f.rx * side) * cone.radius * 0.55, backZ = (f.rz * side) * cone.radius * 0.55;
    const r = cone.radius;
    if (!shared.clear.airClear(f.x, f.y - r * 1.1, f.z, 2, 3)) return false;
    for (const e of [-1, 1]) if (!shared.clear.airClear(f.x + tx * r * 1.1 * e, f.y, f.z + tz * r * 1.1 * e, 2, 3)) return false;
    const half = r * 1.18;
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        const x = f.x + tx * a * half + back;
        const z = f.z + tz * a * half + backZ;
        const y = f.y + b * half;
        if (!shared.clear.airClear(x, y, z, 2, 3)) return false;
        // the two lower corners stand on legs that reach the sea: nothing of a channel may stand between
        if (b < 0 && shared.clear.columnBlocked(x, z, -4, y, 2)) return false;
      }
    }
    return true;
  };
  const coneAt = (s: number, radius: number, height: number, maxPush: number): DropCone | null => {
    const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
    let last: DropCone | null = null;
    for (let push = 0; push <= maxPush; push += 4) {
      last = { s, u: side * (Math.max(baseU, hw + 7) + push), radius, height };
      if (fits(last)) return last;
    }
    return maxPush >= FALLBACK_MAX_PUSH_M ? last : null;
  };
  const centres: number[] = [];
  for (let d = -GROUP_BACK_M; d <= GROUP_FWD_M; d += GROUP_STEP_M) {
    const s = mark.s + d;
    if (s - 23 >= NAVE.s0 - NAVE_MARGIN_M && s + 23 <= NAVE.s1) centres.push(s);
  }
  centres.sort((a, b) => Math.abs(a - mark.s) - Math.abs(b - mark.s) || a - b);
  for (const s of centres) {
    const cones = CONES.map(([along, radius, height]) => coneAt(s + along, radius, height, GROUP_MAX_PUSH_M));
    if (cones.every((c): c is DropCone => c !== null)) return { side, s, cones };
  }
  return { side, s: mark.s, cones: CONES.map(([along, radius, height]) => coneAt(mark.s + along, radius, height, FALLBACK_MAX_PUSH_M)!) };
}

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
  // which side of the channel the cones stand on (+1 right, -1 left), and where
  const { side, cones } = planDropCones(ctx, shared);
  const grid = new AttrGrid([['aPump', 1], ['aTint', 3], ['aCone', 2]]);
  const frontDir = new THREE.Vector3();
  const scratch = {} as TrackFrame;
  const SEG = ctx.q.quality === 'low' ? 24 : 40;
  for (const { s, u, radius, height } of cones) {
    const f = trackPoint(ctx, 0, s, u, height, scratch);
    const centre: V3 = [f.x, f.y, f.z];
    const tx = f.tx, tz = f.tz, rx = f.rx, rz = f.rz;
    const tl = Math.hypot(tx, tz) || 1;
    // the membrane faces the channel; the cone's body stands behind it, away from the channel
    frontDir.set(-rx * side, 0, -rz * side);
    const at = (r: number, angle: number, back: number): V3 => [
      centre[0] + (tx / tl) * Math.cos(angle) * r + rx * side * back,
      centre[1] + Math.sin(angle) * r,
      centre[2] + (tz / tl) * Math.cos(angle) * r + rz * side * back,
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
      centre[0] + (tx / tl) * a * half + rx * side * radius * 0.55, centre[1] + b * half,
      centre[2] + (tz / tl) * a * half + rz * side * radius * 0.55,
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
