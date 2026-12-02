/**
 * Equalizer monoliths along the nave (RIDE_LANDMARKS.monoliths: the Organ Nave, real s 2877, on outside the Bell Tower's
 * first bend to about s 3200): ONE InstancedMesh standing in the sea on both sides, band 0-31 per instance, mirrored
 * left and right. They keep the old density (one pair of rows every 12-14 m) on a stretch about half as long, so the
 * counts below are about half of v0.2.0's; the nave's sides are busy (the speaker cones, the Organ Pipes and the Bell
 * Tower's foot), so about three quarters of them find a place.
 * Height above the local water = 6 m + 34 m * band level (plus a jump on every beat), applied in the vertex shader.
 * Reduce Flashing slows the height attack to 250 ms. No shadows, no collision.
 *
 * The shader changes the height, so the bounds are declared for the tallest pose and the mesh is registered with
 * explicit PartBounds (which keeps it out of the static-merge and automatic budget passes).
 *
 * Each face is a stack of DMT tiles, star-polygon tilework with a mandala medallion every third one; the band's own
 * level zooms into its pattern. The caps blaze. Neighbours differ in hue and shape, not in mean brightness, because
 * they pass many times a second, and their fine lines are blurred by the boat's speed.
 */
import * as THREE from 'three/webgpu';
import { clamp, saturate } from '../../../core/math';
import { TRIP_BAND_COUNT } from '../../../core/trip';
import { WORLD_SOFTEN, courseColor } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { SYNESTHESIA_MONOLITHS } from '../../layouts/synesthesia';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import { planDropCones } from './dropSet';
import {
  beatSwellNode, courseMotion, depthHaze, neonNode, opaqueMaterial, synShared, trackPoint, type CourseMotion,
  type SynShared,
} from './synKit';

export const MONOLITH_MIN_H = 6;
export const MONOLITH_RANGE_H = 34;
const HALF = 2.2;
const CAP_H = 0.55;
const BASE_Y = -4;
/** Never faster than a swell's rise: the faces are bright, and a faster rise would read as a flash. */
export const MONOLITH_ATTACK_S = 0.12;
export const MONOLITH_ATTACK_REDUCE_S = 0.25;
const RELEASE_S = 0.28;
/** Height of one tile of a face, m (square tiles on a face 2 * HALF wide). */
const TILE_M = HALF * 2;
/** Share of the height range the beat adds. */
const BEAT_JUMP = 0.2;

export const MONOLITH_COUNT = { ultra: 104, high: 88, medium: 60, low: 40 } as const;
/** No monolith stands on the speakers' side of the nave this close (m along it) to the middle of the cones of The Drop. */
const DROP_GAP_M = 40;

export interface Monolith {
  s: number;
  side: -1 | 1;
  /** Lateral offset from the main centre line (m, signed). */
  u: number;
  x: number; z: number; yaw: number;
  /** Local water above the sunk base (m). */
  rise: number;
  band: number;
}

export function planMonoliths(ctx: BuildContext, shared: SynShared, count: number): Monolith[] {
  const { s0, s1, uInner, uOuter } = SYNESTHESIA_MONOLITHS;
  const perRow = Math.floor(count / 4);
  const spacing = (s1 - s0) / (perRow + 0.5);
  // where the speaker cones of The Drop stand (the east, left side of the nave): the monoliths leave them room
  const drop = planDropCones(ctx, shared);
  const frame = {} as TrackFrame;
  const out: Monolith[] = [];
  for (let i = 0; i < perRow; i++) {
    for (let row = 0; row < 2; row++) {
      const s = s0 + (i + 0.25 + row * 0.5) * spacing;
      // the same band on both sides, running low to high down the nave (twice) with the two rows interleaved
      const band = (i * 2 + row) % TRIP_BAND_COUNT;
      trackPoint(ctx, 0, s, 0, 0, frame);
      const hw = frame.halfWidth;
      const nominal = row === 0 ? uInner + HALF + 0.3 : uOuter - HALF - 0.3;
      for (const side of [-1, 1] as const) {
        if (side === drop.side && Math.abs(s - drop.s) < DROP_GAP_M) continue; // the speaker cones of The Drop stand here
        const water = trackPoint(ctx, 0, s, side * hw, 0, frame).y;
        // push outward only where another channel (the Mirror Aisle) occupies the nominal strip
        for (let push = 0; push <= 60; push += 4) {
          const u = side * (hw + nominal + push);
          const f = trackPoint(ctx, 0, s, u, 0, frame);
          const top = water + MONOLITH_MIN_H + MONOLITH_RANGE_H + CAP_H;
          if (shared.clear.columnBlocked(f.x, f.z, BASE_Y, top, HALF * 1.5)) continue;
          out.push({ s, side, u, x: f.x, z: f.z, yaw: f.yaw, rise: water - BASE_Y, band });
          break;
        }
      }
    }
  }
  return out;
}

/** One frame of the height levels: linear slew up (slower under Reduce Flashing) and down. */
export function slewLevels(levels: number[], target: ArrayLike<number>, dt: number, reduce: boolean): void {
  const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
  const up = step / (reduce ? MONOLITH_ATTACK_REDUCE_S : MONOLITH_ATTACK_S);
  const down = step / RELEASE_S;
  for (let i = 0; i < levels.length; i++) {
    const t = saturate(target[i] ?? 0);
    const v = levels[i]!;
    levels[i] = t > v ? Math.min(t, v + up) : Math.max(t, v - down);
  }
}

/** Body (y 0..1, stretched by the shader) plus a thin cap riding on top (`aCap` = metres above the top). */
export function monolithGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const cap: number[] = [];
  const isCap: number[] = [];
  const box = (half: number, y0: number, y1: number, lift0: number, lift1: number, kind: number): void => {
    const g = new THREE.BoxGeometry(half * 2, 1, half * 2).toNonIndexed();
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const top = p.getY(i) > 0;
      pos.push(p.getX(i), top ? y1 : y0, p.getZ(i));
      cap.push(top ? lift1 : lift0);
      isCap.push(kind);
    }
    g.dispose();
  };
  box(HALF, 0, 1, 0, 0, 0);
  box(HALF + 0.12, 1, 1, 0.02, CAP_H, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCap', new THREE.Float32BufferAttribute(cap, 1));
  g.setAttribute('aIsCap', new THREE.Float32BufferAttribute(isCap, 1));
  g.computeVertexNormals();
  return g;
}

function monolithMaterial(
  shared: SynShared, motion: CourseMotion, levels: Node, amplitude: Node,
): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:monoliths');
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aMono', 'vec2'); // band, rise
  const lift: Node = T.attribute('aCap', 'float');
  const isCap: Node = T.attribute('aIsCap', 'float');
  const level = levels.element(T.int(info.x));
  const raised = T.min(level.mul(amplitude).add(beatSwellNode(trip).mul(BEAT_JUMP)), 1); // flash-safe: geometry
  const tall = info.y.add(MONOLITH_MIN_H).add(raised.mul(MONOLITH_RANGE_H));
  m.positionNode = T.positionLocal.add(T.vec3(0, pg.y.mul(tall.sub(1)).add(lift), 0));
  const vBand: Node = T.varying(info.x, 'vSynBand');
  const vLevel: Node = T.varying(level, 'vSynLevel');

  m.colorNode = T.Fn(() => {
    // across the face -1..1 and tiles up the monolith
    const across = T.select(T.abs(T.normalLocal.x).greaterThan(0.5), pg.z, pg.x).div(HALF);
    const up = T.positionWorld.y.div(TILE_M);
    const tile = T.floor(up).toVar();
    // the band's level pushes into its own pattern
    const zoom = T.float(1.2).sub(vLevel.mul(0.34)); // flash-safe: geometry
    const p = T.vec2(across, T.fract(up).mul(2).sub(1)).mul(zoom).toVar();
    const px = T.max(dmtPixelNode(T.vec2(across, up.mul(2))), motion.blur.div(HALF)).mul(WORLD_SOFTEN).toVar();
    const hue = vBand.mul(1 / TRIP_BAND_COUNT).add(tile.mul(0.13)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.abs(T.mod(tile.add(vBand), 3)).lessThan(0.5), () => {
      signal.assign(dmtSignalNode('mandala', p, px, u, trip.detail));
    }).Else(() => {
      signal.assign(dmtSignalNode('girih', p.mul(1.25).add(T.vec2(0, u.a.x.mul(0.2))), px.mul(1.25), u, trip.detail));
    });
    const face = courseColor(trip, signal, { hue, glow: 0.18, level: 0.8 })
      .mul(T.abs(T.normalLocal.x).mul(0.14).add(0.9)).toVar();
    // dim at the foot, brightest toward the top, with a black frame down both sides
    face.mulAssign(T.smoothstep(-0.02, 0.5, pg.y).mul(0.45).add(0.55));
    face.mulAssign(T.float(1).sub(T.smoothstep(0.86, 0.93, T.abs(across)).mul(0.9)));
    const crown = neonNode(trip, hue.add(0.18));
    return T.vec4(depthHaze(shared, T.mix(face, crown, isCap), 190, 620), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export const buildSynMonoliths: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const plan = planMonoliths(ctx, shared, MONOLITH_COUNT[ctx.q.quality]);
  if (plan.length === 0) return;
  const levels = new Array<number>(TRIP_BAND_COUNT).fill(0);
  const levelNode: Node = T.uniformArray(levels, 'float');
  const amplitude: Node = T.uniform(0.78);
  const geometry = monolithGeometry();
  const info = new Float32Array(plan.length * 2);
  let tallest = 0;
  plan.forEach((p, i) => {
    info[i * 2] = p.band;
    info[i * 2 + 1] = p.rise;
    tallest = Math.max(tallest, p.rise + MONOLITH_MIN_H + MONOLITH_RANGE_H + CAP_H);
  });
  geometry.setAttribute('aMono', new THREE.InstancedBufferAttribute(info, 2));
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(-HALF - 0.2, 0, -HALF - 0.2), new THREE.Vector3(HALF + 0.2, tallest, HALF + 0.2),
  );
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  const material = monolithMaterial(shared, courseMotion(ctx, shared), levelNode, amplitude);
  const mesh = new THREE.InstancedMesh(geometry, material, plan.length);
  const matrix = new THREE.Matrix4();
  plan.forEach((p, i) => mesh.setMatrixAt(i, matrix.makeRotationY(p.yaw).setPosition(p.x, BASE_Y, p.z)));
  shared.addMesh(ctx, mesh, 'syn:monoliths');
  shared.own(mesh);
  mesh.computeBoundingSphere();
  const sphere = mesh.boundingSphere!;

  const live = levelNode.array as number[];
  ctx.addDynamic({
    update(dt): void {
      slewLevels(live, shared.trip.uBands.array as number[], dt, (shared.trip.uReduce.value as number) > 0.5); // flash-safe: geometry
      amplitude.value = 0.55 + 0.45 * saturate(shared.trip.uIntensity.value as number);
    },
    dispose(): void {},
    bounds: { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius, cullDist: 1100, objects: [mesh] },
  });
};
