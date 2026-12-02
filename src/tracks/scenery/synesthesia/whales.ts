/**
 * Sky life of Zone 2: neon sky whales (40-80 m) on slow paths outside every channel, one of them hanging over the
 * whale's jaws (the host: RIDE_LANDMARKS.whaleJaws, the mouth of the Swallowed ride), and an instanced swarm of sky
 * jellyfish with thin strip tentacles around the Jellyfish Corkscrew, with strays along the sky river. Every place is
 * read from RIDE_LANDMARKS / RIDE_RIDES / RIDE_ARC_CENTRES: nothing here knows a distance of its own.
 *   whales      a wireframe of jewel struts over a translucent skin carrying quasicrystal geometry that flows from
 *               nose to tail, with a mandala for each eye
 *   jellyfish   every bell a mandala of its own fold order, a ring of light on its rim, tentacles of travelling
 *               jewel beads; each beat is a swimming stroke
 * uMids and the beat swell move shape (the stroke and tentacle curl, whale girth); brightness follows the DMT beat
 * swell and the slow governed glow.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../core/math';
import { courseBeat } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../rendering/trip/dmt/palette';
import { WORLD_SOFTEN, courseColor, worldGradeNode } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { RIDE_ARC_CENTRES, RIDE_LANDMARKS, RIDE_RIDES } from '../../layouts/ride/landmarks';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, additiveMaterial, beatSwellOf, distanceFade, governed, hueTurns, lumaMatched, paintSurface,
  paletteNode, synShared, trackPoint, type SynShared, type V3,
} from './synKit';
import { createTrackSample } from '../../../core/types';

/** Whale geometry is authored this long; instances scale it to their own length. */
export const WHALE_LENGTH = 60;
const SWAY_M = 3.2;
export const JELLY_BELL_R = 2;
export const JELLY_TENTACLE_M = 8.5;

const lerpKeys = (keys: ReadonlyArray<readonly [number, number]>, t: number): number => {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1]![0] <= t) i++;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  return a[1] + (b[1] - a[1]) * clamp((t - a[0]) / (b[0] - a[0]), 0, 1);
};

const GIRTH: ReadonlyArray<readonly [number, number]> = [
  [0, 0.18], [0.07, 0.68], [0.28, 1], [0.52, 0.85], [0.74, 0.45], [0.9, 0.15], [1, 0.09],
];

/** Segment list -> thin three-sided prisms (non-indexed), with `aBody` = 0 at the nose, 1 at the tail. */
function wireGeometry(segments: ReadonlyArray<readonly [V3, V3, number]>, bodyOf: (z: number) => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const body: number[] = [];
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const other = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const x = new THREE.Vector3(1, 0, 0);
  for (const [a, b, r] of segments) {
    dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (dir.lengthSq() < 1e-6) continue;
    dir.normalize();
    side.crossVectors(dir, Math.abs(dir.y) > 0.9 ? x : up).normalize();
    other.crossVectors(dir, side);
    const corner = (p: V3, i: number): V3 => {
      const angle = (i * Math.PI * 2) / 3;
      const c = Math.cos(angle) * r;
      const s = Math.sin(angle) * r;
      return [p[0] + side.x * c + other.x * s, p[1] + side.y * c + other.y * s, p[2] + side.z * c + other.z * s];
    };
    for (let i = 0; i < 3; i++) {
      const q = [corner(a, i), corner(b, i), corner(b, i + 1), corner(a, i + 1)];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[k]!);
        body.push(bodyOf(q[k]![2]));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBody', new THREE.Float32BufferAttribute(body, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** The wireframe whale: nose toward -Z. */
export function whaleGeometry(detail: number): THREE.BufferGeometry {
  const L = WHALE_LENGTH;
  const R = L * 0.13;
  const ringSegs = Math.max(10, Math.round(16 * detail));
  const longSegs = Math.max(12, Math.round(20 * detail));
  const zAt = (t: number): number => -L / 2 + t * L;
  const skin = (t: number, theta: number): V3 => {
    const r = R * lerpKeys(GIRTH, t);
    const sin = Math.sin(theta);
    return [Math.cos(theta) * r, sin * r * (sin < 0 ? 0.92 : 0.78), zAt(t)];
  };
  const segments: Array<[V3, V3, number]> = [];
  const line = (pts: readonly V3[], r: number): void => {
    for (let i = 0; i + 1 < pts.length; i++) segments.push([pts[i]!, pts[i + 1]!, r]);
  };
  for (const t of [0.05, 0.13, 0.22, 0.32, 0.43, 0.54, 0.65, 0.76, 0.86]) {
    line(Array.from({ length: ringSegs + 1 }, (_, i) => skin(t, (i / ringSegs) * Math.PI * 2)), 0.16);
  }
  const LONG = 10;
  for (let k = 0; k < LONG; k++) {
    line(Array.from({ length: longSegs + 1 }, (_, i) => skin(i / longSegs, (k / LONG) * Math.PI * 2 + 0.31)), 0.2);
  }
  // throat pleats
  for (const theta of [-1.9, -1.57, -1.24]) {
    line(Array.from({ length: 9 }, (_, i) => skin(0.02 + (i / 8) * 0.4, theta)), 0.1);
  }
  // fluke
  const tail = zAt(1);
  for (const side of [-1, 1] as const) {
    line([
      [0, 0, tail - 1], [side * L * 0.07, 0, tail + L * 0.035], [side * L * 0.19, 0, tail + L * 0.12],
      [side * L * 0.09, 0, tail + L * 0.085], [0, 0, tail + L * 0.045],
    ], 0.32);
    // pectoral fin
    const root = zAt(0.3);
    line([
      [side * R * 0.85, -R * 0.35, root], [side * (R + L * 0.15), -R * 0.8, root + L * 0.09],
      [side * (R + L * 0.19), -R * 0.95, root + L * 0.16], [side * (R + L * 0.07), -R * 0.62, root + L * 0.11],
      [side * R * 0.8, -R * 0.45, root + L * 0.08],
    ], 0.24);
    // eye
    const e = skin(0.13, side > 0 ? -0.18 : Math.PI + 0.18);
    const d = 0.9;
    line([[e[0] * 1.03, e[1] + d, e[2]], [e[0] * 1.03, e[1], e[2] + d], [e[0] * 1.03, e[1] - d, e[2]], [e[0] * 1.03, e[1], e[2] - d], [e[0] * 1.03, e[1] + d, e[2]]], 0.22);
  }
  return wireGeometry(segments, (z) => clamp((z + L / 2) / L, 0, 1.2));
}

/** Where a whale's eyes are: [t along the body, angle round it] of the wire eye on each flank. */
const EYE_T = 0.13;
const EYE_ANGLES = [-0.18, Math.PI + 0.18] as const;
/** The skin sits just inside the wire struts. */
const SKIN_SHARE = 0.965;

/**
 * The whale's skin, a loft through the same girth as its wireframe. `aSkin` is (metres round the body from the
 * belly, metres from the nose, metres from the nearer eye along the skin: across, along).
 */
export function whaleSkinGeometry(detail: number): THREE.BufferGeometry {
  const L = WHALE_LENGTH;
  const R = L * 0.13;
  const around = Math.max(16, Math.round(26 * detail));
  const along = Math.max(18, Math.round(30 * detail));
  const grid = new AttrGrid([['aSkin', 4], ['aBody', 1]]);
  grid.grid(along + 1, around + 1, (r, c, out) => {
    const t = (r / along) * 0.96;
    const theta = -Math.PI * 0.5 + (c / around) * Math.PI * 2;
    const radius = R * lerpKeys(GIRTH, t) * SKIN_SHARE;
    const sin = Math.sin(theta);
    out[0] = Math.cos(theta) * radius;
    out[1] = sin * radius * (sin < 0 ? 0.92 : 0.78);
    out[2] = -L / 2 + t * L;
    let across = Infinity;
    for (const eye of EYE_ANGLES) {
      const d = Math.atan2(Math.sin(theta - eye), Math.cos(theta - eye)) * R * lerpKeys(GIRTH, EYE_T);
      if (Math.abs(d) < Math.abs(across)) across = d;
    }
    return [(c / around) * Math.PI * 2 * R, t * L, across, (t - EYE_T) * L, t];
  });
  return grid.build()!;
}

function whaleSkinMaterial(s: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = s.trip;
  const u = trip.dmt;
  const m = additiveMaterial('syn:whaleSkin');
  const info: Node = T.attribute('aWhale', 'vec2');
  const skin: Node = T.attribute('aSkin', 'vec4');
  m.positionNode = swayNode(s);
  m.colorNode = T.Fn(() => {
    // quasicrystal plates streaming from nose to tail
    const p = T.vec2(skin.x.div(5.2), skin.y.div(5.2).sub(u.a.x.mul(0.45))).toVar();
    const px = dmtPixelNode(T.vec2(skin.x, skin.y).div(5.2)).toVar();
    const eyeAt = T.vec2(skin.z, skin.w).div(3.6).toVar();
    const eyePx = dmtPixelNode(eyeAt).toVar();
    const hue = info.x.mul(0.13).add(skin.y.mul(0.006));
    const color = paintSurface(s, 'quasicrystal', p, px, { hue, level: 0.42 }).toVar();
    const reach = T.length(eyeAt).toVar();
    T.If(reach.lessThan(1.2), () => {
      const eye = dmtSignalNode('mandala', eyeAt.mul(1.05), eyePx.mul(1.05), u, trip.detail);
      const paint = courseColor(trip, eye, { hue: hue.add(0.4), glow: 0.3, surface: 'accent' });
      color.assign(T.mix(color, paint, T.smoothstep(1.18, 0.95, reach)));
    });
    return T.vec4(color.mul(distanceFade(850, 1400)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export interface WhaleOrbit {
  cx: number; cy: number; cz: number;
  /** Ellipse radii (m) and rotation of the ellipse about +Y. */
  a: number; b: number; turn: number;
  /** rad/s; 0 hovers. */
  rate: number;
  phase: number;
  length: number;
  bob: number;
  /** Fixed heading of a hovering whale. */
  yaw: number;
}

/** Pose of a whale at time t (allocation free). Returns the yaw; writes the position into `out`. */
export function whalePose(o: WhaleOrbit, t: number, out: THREE.Vector3): number {
  const angle = o.phase + o.rate * t;
  const cosT = Math.cos(o.turn);
  const sinT = Math.sin(o.turn);
  const ex = Math.cos(angle) * o.a;
  const ez = Math.sin(angle) * o.b;
  out.set(o.cx + ex * cosT - ez * sinT, o.cy + Math.sin(t * 0.21 + o.phase * 3) * o.bob, o.cz + ex * sinT + ez * cosT);
  if (o.rate === 0) return o.yaw;
  const dir = Math.sign(o.rate);
  const dx = (-Math.sin(angle) * o.a * cosT - Math.cos(angle) * o.b * sinT) * dir;
  const dz = (-Math.sin(angle) * o.a * sinT + Math.cos(angle) * o.b * cosT) * dir;
  return Math.atan2(-dx, -dz);
}

/** Horizontal radius and half height a whale of `length` needs, sway, girth pulse and fins included. */
export function whaleExtent(length: number): { radius: number; half: number } {
  const k = (length / WHALE_LENGTH) * 1.05;
  return { radius: WHALE_LENGTH * 0.66 * k, half: (WHALE_LENGTH * 0.14 + SWAY_M) * k };
}

export function orbitIsClear(o: WhaleOrbit, shared: SynShared, samples = 72): boolean {
  const { radius, half } = whaleExtent(o.length);
  const p = new THREE.Vector3();
  const still: WhaleOrbit = { ...o, bob: 0 };
  const count = o.rate === 0 ? 1 : samples;
  for (let i = 0; i < count; i++) {
    whalePose(still, o.rate === 0 ? 0 : ((i / count) * Math.PI * 2) / o.rate, p);
    const bottom = p.y - half - o.bob;
    if (bottom < 4) return false;
    if (!shared.clear.airClear(p.x, bottom, p.z, radius, 8)) return false;
  }
  return true;
}

/** The coaster the whales cross (RIDE_LANDMARKS.whaleFlyby): s 2029-2601, the sky hills round the park. */
const COASTER_S0: number = RIDE_LANDMARKS.whaleFlyby.s;
const COASTER_S1: number = RIDE_LANDMARKS.whaleFlyby.s1;
/** Main-line distance at fraction `f` of the coaster. */
const coasterAt = (f: number): number => COASTER_S0 + f * (COASTER_S1 - COASTER_S0);

/**
 * [fraction of the coaster, lateral offset, height over the water there, ellipse a, b, length, rad/s]. Lateral + is the
 * right of travel, which is the park inside the coaster's turns (the coaster turns right); - is outside it. Where a whale
 * has no room at its offset (the lift, the half-pipe and the corkscrew stand close to the first turn) planWhales pushes it
 * further out until it clears. In order: one outside the first turn, one over the park inside the east leg, one outside
 * the second turn, one high over the river where the coaster passes over the lagoon.
 */
const WHALE_PLANS: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  [0.22, -140, 30, 62, 34, 62, 0.055],
  [0.45, 205, 18, 76, 42, 76, -0.045],
  [0.88, -215, 44, 58, 46, 50, 0.062],
  [0.4, 20, 105, 46, 30, 44, -0.07],
];

export function planWhales(ctx: BuildContext, shared: SynShared): WhaleOrbit[] {
  const frame = {} as TrackFrame;
  const out: WhaleOrbit[] = [];
  WHALE_PLANS.forEach(([f, lateral, height, a, b, length, rate], i) => {
    trackPoint(ctx, 0, coasterAt(f), 0, 0, frame);
    const water = frame.y;
    for (let tries = 0; tries < 24; tries++) {
      const push = lateral + Math.sign(lateral) * tries * 18;
      const orbit: WhaleOrbit = {
        cx: frame.cx + frame.rx * push, cy: water + height + (Math.abs(lateral) < 60 ? tries * 8 : Math.floor(tries / 6) * 14),
        cz: frame.cz + frame.rz * push, a, b, turn: i * 1.1, rate, phase: i * 1.9, length, bob: 3, yaw: 0,
      };
      if (!orbitIsClear(orbit, shared)) continue;
      out.push(orbit);
      break;
    }
  });
  // the host: hovering over the whale's jaws, nose toward the arriving boats; the jaws are the curtain prop
  const mouth = trackPoint(ctx, 0, RIDE_LANDMARKS.whaleJaws.s, 0, 0, frame);
  const host: WhaleOrbit = {
    cx: mouth.x, cy: mouth.y + 46, cz: mouth.z, a: 0, b: 0, turn: 0, rate: 0, phase: 0.4, length: 80, bob: 1.2,
    yaw: mouth.yaw + Math.PI,
  };
  for (let tries = 0; tries < 20 && !orbitIsClear(host, shared); tries++) host.cy += 4;
  if (orbitIsClear(host, shared)) out.push(host);
  return out;
}

/** A travelling tail beat, growing toward the fluke (whales stay level, so local up is world up). */
function swayNode(s: SynShared): Node {
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aWhale', 'vec2');
  const wave = T.sin(pg.z.mul(0.105).sub(s.time.mul(1.25)).add(info.x));
  const sway = wave.mul(T.smoothstep(-8, 34, pg.z)).mul(info.y).mul(SWAY_M);
  return T.positionLocal.add(T.vec3(0, sway, 0));
}

function whaleMaterial(s: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:whales');
  const info: Node = T.attribute('aWhale', 'vec2');
  const along: Node = T.attribute('aBody', 'float');
  m.positionNode = swayNode(s);
  const hue = T.mix(T.vec3(lumaMatched(SYN.cyan, 0.6)), T.vec3(lumaMatched(SYN.magenta, 0.45)), T.clamp(along, 0, 1));
  const tint = paletteNode(along.mul(1.4).sub(s.time.mul(0.18)).add(info.x.mul(0.2)).add(hueTurns(s.trip)), 0.55);
  m.colorNode = governed(T.mix(hue, tint, 0.7), s.trip).mul(distanceFade(850, 1400));
  return m;
}

function buildWhales(ctx: BuildContext, shared: SynShared): void {
  const orbits = planWhales(ctx, shared);
  if (orbits.length === 0) return;
  const geometry = whaleGeometry(ctx.q.detail);
  const info = new Float32Array(orbits.length * 2);
  orbits.forEach((o, i) => {
    info[i * 2] = o.phase * 2.3;
    info[i * 2 + 1] = o.length / WHALE_LENGTH;
  });
  geometry.setAttribute('aWhale', new THREE.InstancedBufferAttribute(info, 2));
  const material = whaleMaterial(shared);
  const mesh = new THREE.InstancedMesh(geometry, material, orbits.length);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shared.addMesh(ctx, mesh, 'syn:whales');
  shared.own(mesh);
  // the skin shares the whales' poses and per-whale data
  const skinGeometry = whaleSkinGeometry(ctx.q.detail);
  skinGeometry.setAttribute('aWhale', new THREE.InstancedBufferAttribute(info, 2));
  const skin = new THREE.InstancedMesh(skinGeometry, whaleSkinMaterial(shared), orbits.length);
  skin.instanceMatrix = mesh.instanceMatrix;
  shared.addMesh(ctx, skin, 'syn:whaleSkin');
  shared.own(skin);

  // one sphere over every path: culling stays valid without per-frame recomputation
  const box = new THREE.Box3();
  for (const o of orbits) {
    const reach = Math.max(o.a, o.b) + whaleExtent(o.length).radius + 6;
    box.expandByPoint(new THREE.Vector3(o.cx - reach, o.cy - reach * 0.5, o.cz - reach));
    box.expandByPoint(new THREE.Vector3(o.cx + reach, o.cy + reach * 0.5, o.cz + reach));
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  mesh.boundingSphere = sphere;
  skin.boundingSphere = sphere;

  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const part: DynamicPart = {
    update(_dt, time): void {
      const mids = shared.trip.uMids.value as number; // flash-safe: geometry
      const motion = 0.35 + 0.65 * (shared.trip.uIntensity.value as number);
      const swell = beatSwellOf(shared.trip);
      for (let i = 0; i < orbits.length; i++) {
        const o = orbits[i]!;
        const yaw = whalePose(o, time, position);
        const girth = 1 + (0.03 * mids + 0.045 * swell) * motion; // flash-safe: geometry
        const k = o.length / WHALE_LENGTH;
        quat.setFromAxisAngle(yAxis, yaw);
        matrix.compose(position, quat, scale.set(k * girth, k * girth, k));
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {},
    bounds: {
      x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius, cullDist: 900,
      objects: [mesh, skin],
    },
  };
  part.update(0, 0, undefined as unknown as THREE.Camera, null);
  ctx.addDynamic(part);
}

// ───────────────────────────── jellyfish ─────────────────────────────

/** Bell (y 0..1.7), rim and eight thin strip tentacles hanging below y = 0. `aPart`: 0 bell, 1 rim, 2 tentacle. */
export function jellyGeometry(detail: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const part: number[] = [];
  const tri = (a: V3, b: V3, c: V3, kind: number): void => {
    pos.push(...a, ...b, ...c);
    part.push(kind, kind, kind);
  };
  const quad = (a: V3, b: V3, c: V3, d: V3, kind: number): void => {
    tri(a, b, c, kind);
    tri(a, c, d, kind);
  };
  const cols = Math.max(8, Math.round(12 * detail));
  const rows = Math.max(3, Math.round(4 * detail));
  const dome = (r: number, c: number): V3 => {
    const phi = (r / rows) * (Math.PI / 2);
    const th = (c / cols) * Math.PI * 2;
    const radius = Math.sin(phi) * JELLY_BELL_R;
    return [Math.cos(th) * radius, Math.cos(phi) * 1.7, Math.sin(th) * radius];
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) quad(dome(r, c), dome(r + 1, c), dome(r + 1, c + 1), dome(r, c + 1), 0);
  }
  for (let c = 0; c < cols; c++) {
    const a = dome(rows, c);
    const b = dome(rows, c + 1);
    quad(a, b, [b[0], b[1] + 0.18, b[2]], [a[0], a[1] + 0.18, a[2]], 1);
  }
  const STRANDS = 8;
  const LINKS = Math.max(5, Math.round(9 * detail));
  for (let k = 0; k < STRANDS; k++) {
    const th = ((k + 0.5) / STRANDS) * Math.PI * 2;
    const radius = JELLY_BELL_R * (k % 2 === 0 ? 0.86 : 0.5);
    const length = JELLY_TENTACLE_M * (k % 2 === 0 ? 1 : 0.68);
    const edge = (i: number, side: number): V3 => {
      const f = i / LINKS;
      const w = (0.13 - 0.1 * f) * side;
      return [Math.cos(th) * radius - Math.sin(th) * w, -f * length, Math.sin(th) * radius + Math.cos(th) * w];
    };
    for (let i = 0; i < LINKS; i++) quad(edge(i, -1), edge(i, 1), edge(i + 1, 1), edge(i + 1, -1), 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface Jelly { x: number; y: number; z: number; scale: number; phase: number; hue: number }

const corkscrewRide = RIDE_RIDES.find((r) => r.id === 'corkscrew');
if (!corkscrewRide) throw new Error('whales: RIDE_RIDES has no corkscrew ride');
/** Where the swarm lives: the corkscrew, which the giant jellyfish fills, and strays along the sky river. */
const SWARM_CORE = { s0: corkscrewRide.s0, s1: corkscrewRide.s1, share: 0.72 } as const;
const SWARM_STRAYS = { s0: RIDE_LANDMARKS.mobiusTwist.s, s1: COASTER_S1 } as const;
/** The swarm keeps this far (horizontally) from the corkscrew's axis: the core belongs to the giant jellyfish (ride/jelly.ts). */
export const JELLY_CORE_KEEP_OUT_M = 58;

export function planJellies(ctx: BuildContext, shared: SynShared, count: number): Jelly[] {
  const rng = ctx.rng('syn:jellyfish');
  const sample = createTrackSample();
  const core = RIDE_ARC_CENTRES.corkscrew;
  const out: Jelly[] = [];
  const coreWanted = Math.round(count * SWARM_CORE.share);
  for (const [s0, s1, wanted, guarded] of [
    [SWARM_CORE.s0, SWARM_CORE.s1, coreWanted, true],
    [SWARM_STRAYS.s0, SWARM_STRAYS.s1, count, false],
  ] as const) {
    for (let tries = 0; tries < count * 30 && out.length < wanted; tries++) {
      const s = s0 + rng() * (s1 - s0);
      ctx.spline.sampleAt(0, s, 0, sample);
      const side = rng() < 0.5 ? -1 : 1;
      const lateral = side * (sample.halfWidth + 20 + rng() * rng() * 170);
      const scale = 0.7 + rng() * rng() * 1.9;
      const x = sample.cx + sample.rx * lateral + (rng() - 0.5) * 20;
      const z = sample.cz + sample.rz * lateral + (rng() - 0.5) * 20;
      const y = sample.cy - 24 + rng() * 78;
      const below = (JELLY_TENTACLE_M + 1.5) * scale + 2;
      if (y - below < 3) continue;
      if (guarded && Math.hypot(x - core.x, z - core.z) < JELLY_CORE_KEEP_OUT_M + JELLY_BELL_R * scale) continue;
      if (!shared.clear.airClear(x, y - below, z, JELLY_BELL_R * 2 * scale, 9)) continue;
      out.push({ x, y, z, scale, phase: rng() * Math.PI * 2, hue: rng() });
    }
  }
  return out;
}

function jellyMaterial(s: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:jellyfish');
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aJelly', 'vec3'); // phase, scale, hue
  const part: Node = T.attribute('aPart', 'float');
  const mids = s.trip.uMids; // flash-safe: geometry
  const hanging = T.smoothstep(1.5, 1.6, part);
  // a swimming stroke on every beat: the bell flares and the tentacles whip after it
  const stroke = courseBeat(s.trip);
  const beat = T.sin(s.time.mul(2.1).add(info.x)).mul(0.08).add(mids.mul(0.14)) // flash-safe: geometry
    .add(stroke.mul(0.3));
  const girth = beat.mul(hanging.oneMinus());
  const depth = T.clamp(pg.y.mul(-1 / JELLY_TENTACLE_M), 0, 1);
  const curlSize = depth.mul(mids.mul(1.2).add(stroke.mul(0.5)).add(0.55)); // flash-safe: geometry
  const curl = T.sin(pg.y.mul(0.9).add(s.time.mul(1.7)).add(info.x).add(pg.x.mul(1.3))).mul(curlSize);
  const bob = T.sin(s.time.mul(0.5).add(info.x.mul(2))).mul(1.3);
  const offset = T.vec3(pg.x.mul(girth).add(curl), 0, pg.z.mul(girth).add(curl.mul(0.6))).mul(info.y);
  m.positionNode = T.positionLocal.add(offset).add(T.vec3(0, bob, 0));
  const vBell: Node = T.varying(T.vec4(pg.xz, pg.y, part), 'vSynJelly');
  m.colorNode = T.Fn(() => {
    // the bell in polar coordinates: the angle round it and how far down from its crown
    const bell = vBell.xy.div(JELLY_BELL_R).toVar();
    const down = T.length(bell).toVar();
    const p = bell.mul(1.18).toVar();
    const px = dmtPixelNode(p).mul(WORLD_SOFTEN).toVar();
    const kind = vBell.w;
    const color = T.vec3(0).toVar();
    T.If(kind.lessThan(0.5), () => {
      // its own fold order, 6, 8 or 12, from its phase
      const order = T.floor(T.fract(info.x.mul(0.7)).mul(3));
      const sides = T.select(order.lessThan(0.5), T.float(6), T.select(order.lessThan(1.5), T.float(8), T.float(12)));
      const own = T.vec4(s.trip.dmt.a.xyz, sides);
      const signal = dmtSignalNode('mandala', p, px, s.trip.dmt, s.trip.detail, own);
      color.assign(courseColor(s.trip, signal, { hue: info.z, level: 0.72, glow: 0.18 })
        .mul(T.smoothstep(0.05, 0.4, down).mul(0.4).add(0.6)));
    }).ElseIf(kind.lessThan(1.5), () => {
      color.assign(dmtJewelNode(info.z.add(s.trip.dmt.hue)).mul(stroke.mul(1.1).add(1.1)));
    }).Else(() => {
      // jewel beads travelling down the tentacles
      const run = vBell.z.mul(-1.05).sub(s.time.mul(0.9)).add(info.x);
      const bead = T.smoothstep(0.34, 0.14, T.abs(T.fract(run).sub(0.5)));
      const hang = T.clamp(vBell.z.mul(-1 / JELLY_TENTACLE_M), 0, 1);
      color.assign(dmtJewelNode(info.z.add(s.trip.dmt.hue).add(T.floor(run).mul(0.19)))
        .mul(bead.mul(1.25).add(0.07)).mul(hang.oneMinus().mul(0.55).add(0.45)));
    });
    return T.vec4(worldGradeNode(s.trip, color, 'accent').mul(s.trip.uGlow).mul(distanceFade(620, 950)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildJellies(ctx: BuildContext, shared: SynShared): void {
  const count = Math.max(36, Math.round(116 * ctx.q.density));
  const jellies = planJellies(ctx, shared, count);
  if (jellies.length === 0) return;
  const geometry = jellyGeometry(ctx.q.detail);
  const info = new Float32Array(jellies.length * 3);
  jellies.forEach((j, i) => {
    info[i * 3] = j.phase;
    info[i * 3 + 1] = j.scale;
    info[i * 3 + 2] = j.hue;
  });
  geometry.setAttribute('aJelly', new THREE.InstancedBufferAttribute(info, 3));
  // bounds cover the pulse, the curl and the bob
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -3.2, 0), JELLY_TENTACLE_M + 1.5);
  const material = jellyMaterial(shared);
  const mesh = new THREE.InstancedMesh(geometry, material, jellies.length);
  const matrix = new THREE.Matrix4();
  jellies.forEach((j, i) => mesh.setMatrixAt(i, matrix.makeScale(j.scale, j.scale, j.scale).setPosition(j.x, j.y, j.z)));
  shared.addMesh(ctx, mesh, 'syn:jellyfish');
  shared.own(mesh);
  mesh.computeBoundingSphere();
  const sphere = mesh.boundingSphere!;
  ctx.addDynamic({
    update(): void {},
    dispose(): void {},
    bounds: {
      x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius + 3, cullDist: 520,
      objects: [mesh],
    },
  });
}

export const buildSynWhales: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  buildWhales(ctx, shared);
  buildJellies(ctx, shared);
};
