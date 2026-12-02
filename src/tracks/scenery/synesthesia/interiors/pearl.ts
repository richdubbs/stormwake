/**
 * SECRET F, THE PEARL: the oyster hall (part 17).
 *
 * Branch 6 ('pearl'), 266 m, half width 9 to 12, a CHILD route of the Heart Chamber (secret.parent = its branch): its doorway
 * [48, 118, +1] is in the Heart Chamber's own distance, not the main loop's, and a pearly membrane (the destructible
 * RIDE_ROUTE_ITEMS.destructibles[1], masonry, on branch 5 s 66 u 9) reads as chamber wall and is only seen from inside it. Brake
 * to about 70 kt, smash it, turn in: a wide lens through an oyster hall around a 10 m pearl and back into the Heart Chamber.
 *
 * WHAT IS BUILT
 *  - THE MEMBRANE'S LOOK. nacreNode() is the one pearly lustre of the course (SYN_PATTERNS.pearlLustre: slow 64 m bands of
 *    colour that shift, never brightness). The Heart Chamber wears it on the stretch of its right wall that the Pearl's doorway
 *    cuts (heart.ts, PEARL_DOOR_S): a patch of wall that does not breathe with the kick while every real wall does ("dead
 *    surfaces lie", design 5.1), in the same nacre as this hall, so a careful eye learns the tell inside E and finds the hall behind it.
 *  - THE OYSTER HALL. A ribbed shell along the lens (s 96 to 200) in nacre, tall enough (crown 56 m over the water) that the pearl
 *    hangs well under its roof. Where the Heart Chamber's own channel runs 25 to 32 m beside it the two shells share a roof and
 *    have no wall between them (the kit leaves out what would stand in a channel), which is what a lens between two lanes is.
 *  - THE PEARL. A 10 m sphere at the middle of the lens, 30.5 m over the water (its foot is 25.5 m up), held by two thin
 *    orbit rings like an armillary: nacre with a fresnel shimmer, swelling a few per cent on the beat (geometry, never light).
 *  - Two lights in the hall and one in the pearl.
 *
 * ALSO EXPORTED, for the Heart Chamber (heart.ts imports this file, never the other way round): roomPaintMaterial (the painted
 * shell material with an optional kick contraction and nacre share), NeonTubes (smooth neon tubes in one mesh), neonTubeMaterial,
 * clearPrefix, hallStep, PEARL_DOOR_S and pearlLens().
 *
 * CONTRACT with interiors/index.ts: `buildPearlInterior` with this signature, and the name. The rules of the fairness contract
 * hold: the ceiling is 24 m or more over the water (the shell kit guarantees it; the pearl, its rings and its light are 25 m up
 * or more), the room is at least as bright as the river (the paint is lifted to the kit's floor), no strobe, no overlay, no text.
 */
import * as THREE from 'three/webgpu';
import { lerp, smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import type { DmtPatternId } from '../../../../rendering/trip/dmt/patterns';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { TrackSpline } from '../../../TrackSpline';
import type { BuildContext } from '../../kit/types';
import {
  SYN, SYN_PATTERNS, courseMotion, depthHaze, neonNode, opaqueMaterial, type CourseMotion, type SynShared, type V3,
} from '../synKit';
import { ROOM_FLOOR_SHARE, buildShell, roomLights, type InteriorBuilder, type RoomInfo, type RoomProfile } from './kit';

// ───────────────────────────── 1. numbers ─────────────────────────────

/** The Pearl's doorway in the Heart Chamber's own distance (RIDE_ROUTE_DEFS.pearl.door), m. tests/ride-interior-heart.test.ts holds it equal. */
export const PEARL_DOOR_S: readonly [s0: number, s1: number] = [48, 118];
/** Hue of the oyster hall, palette turns (the stub's lilac). */
export const PEARL_HUE = 0.85;
/** The stretch of the Pearl's route that has a shell, route metres. */
export const PEARL_SHELL_S: readonly [s0: number, s1: number] = [96, 200];
/** The pearl is a 10 m sphere. */
export const PEARL_RADIUS_M = 5;
/** Height of the pearl's middle over the water of the lens, m: its foot is 25.5 m up, 1.5 m past the 24 m rule. */
export const PEARL_CENTRE_H = 30.5;
/** Radius of the two orbit rings, and how far they are tilted, m and degrees. */
export const PEARL_RING_RADIUS_M = 9.5;
export const PEARL_RING_TILT_DEG = 24;
/** The pearl swells this share on the beat (geometry only). */
export const PEARL_SWELL = 0.03;
/** Tubes have this many sides. */
const TUBE_SIDES = 6;
/** Metres per tile of the shell paint. */
const TILE_M = 15;
const TAU = Math.PI * 2;

// ───────────────────────────── 2. the nacre and the painted shell ─────────────────────────────

/**
 * The lustre of a pearl as course light: a pale pink-white body tinted by the room's hue, whose tint drifts through slow
 * 64 m bands (SYN_PATTERNS.pearlLustre) of colour only. Held under the wall ceiling like every broad surface. `a` is a
 * vec2 [arc m, along m], `hue` palette turns.
 */
export function nacreNode(shared: SynShared, a: Node, hue: Node): Node {
  const trip = shared.trip;
  const phase = a.x.add(a.y).mul(1 / SYN_PATTERNS.pearlLustre.periodM);
  const shimmer = T.sin(phase.mul(TAU)).mul(0.5).add(0.5);
  const tint = dmtJewelNode(hue.add(shimmer.mul(0.22)).add(trip.dmt.hue));
  const pale = T.mix(T.vec3(0.92, 0.84, 0.94), tint, shimmer.mul(0.2).add(0.28));
  return worldGradeNode(trip, pale, 'wall').mul(trip.uGlow);
}

export interface PaintSpec {
  /** Material name, `syn:room:...`. */
  name: string;
  pattern: DmtPatternId;
  accent: DmtPatternId;
  /** The paint alternates its two patterns every this many metres of route: the period of the registered pattern the room wears. */
  bandM: number;
  /** The walls ride the beat: the geometry carries `aPush` (a vec3, the move at full swell). */
  moves: boolean;
  /** Share of the paint that is nacre: one number for a whole hall, or 'attribute' to read it per vertex (`aFake`, 0..1). */
  nacre: number | 'attribute';
}

/**
 * The painted shell of a room: the kit's paint (two DMT patterns in alternating 64 m rings, lifted to the brightness floor, unlit,
 * almost no haze) with a nacre share, and optionally a contraction on the course's beat swell. The geometry has the kit's
 * attribute `aShell` = [arc m, s m, height 0..1, hue turns].
 */
export function roomPaintMaterial(shared: SynShared, motion: CourseMotion, spec: PaintSpec): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial(spec.name, true);
  const a: Node = T.attribute('aShell', 'vec4');
  if (spec.moves) {
    // the walls close in on the kick: geometry only, by the course's one beat swell, never light
    const push: Node = T.attribute('aPush', 'vec3');
    m.positionNode = T.positionLocal.add(push.mul(courseBeat(trip)));
  }
  const fake: Node = spec.nacre === 'attribute' ? T.attribute('aFake', 'float') : T.float(spec.nacre);
  const dream = motion.dream(spec.bandM);
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), a.y.div(TILE_M))), motion.blur.div(TILE_M))
      .mul(WORLD_SOFTEN).toVar();
    const band = T.floor(along.div(spec.bandM)).toVar();
    const hue = a.w.add(band.mul(0.137)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      signal.assign(dmtSignalNode(
        spec.pattern, T.vec2(a.x.div(TILE_M), along.div(TILE_M).add(dmt.a.x.mul(0.2))), px, dmt, trip.detail,
      ));
    }).Else(() => {
      signal.assign(dmtSignalNode(
        spec.accent, T.vec2(a.x.div(TILE_M).sub(dmt.a.x.mul(0.2)), along.div(TILE_M)), px, dmt, trip.detail,
      ));
      hue.addAssign(0.35);
    });
    const paint = courseColor(trip, signal, { hue, glow: 0.2, level: 0.95 });
    const pearly = nacreNode(shared, T.vec2(a.x, along), a.w);
    const body = T.mix(paint, pearly, fake);
    // the brightness rule: a room is never darker than the river it leaves (the kit's floor, ROOM_FLOOR_SHARE of the wall ceiling)
    const floor = worldGradeNode(trip, dmtJewelNode(hue.add(dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
    return T.vec4(depthHaze(shared, T.max(body, floor), 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** Static neon of a tube (a rib, an artery, a ring): a steady jewel, gently swelling, optionally carried with the walls (`aPush`). */
export function neonTubeMaterial(shared: SynShared, name: string, moves = false): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial(name, true);
  const a: Node = T.attribute('aNeon', 'vec3'); // arc m, across -1..1, hue turns
  if (moves) m.positionNode = T.positionLocal.add((T.attribute('aPush', 'vec3') as Node).mul(courseBeat(trip)));
  m.colorNode = T.Fn(() => {
    const strength = T.smoothstep(0.55, 1, T.abs(a.y)).oneMinus().mul(0.5).add(0.5);
    return T.vec4(neonNode(trip, a.z).mul(strength).mul(courseBeat(trip).mul(0.2).add(0.9)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 3. neon tubes ─────────────────────────────

/**
 * Smooth neon tubes (six sides, tapering) gathered into ONE geometry, `aNeon` = [arc m, across -1..1, hue turns] and `aTag`
 * (a number the builder chose for the tube, such as the route distance it stands at): the ribs, arteries and rings of a room
 * cost one draw call. Built in world coordinates.
 */
export class NeonTubes {
  private readonly pos: number[] = [];
  private readonly neon: number[] = [];
  private readonly tags: number[] = [];
  private readonly index: number[] = [];
  private rings = 0;
  private added = 0;

  /** How many tubes were added. */
  get count(): number { return this.added; }

  /** Adds a tube along `path` with radius `radii[i]` at point i. A path of fewer than two points adds nothing. */
  add(path: readonly Readonly<V3>[], radii: readonly number[], hue: number, tag = 0): void {
    const n = path.length;
    if (n < 2) return;
    const tan: V3[] = [];
    for (let i = 0; i < n; i++) {
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(n - 1, i + 1)]!;
      const x = b[0] - a[0];
      const y = b[1] - a[1];
      const z = b[2] - a[2];
      const l = Math.hypot(x, y, z) || 1;
      tan.push([x / l, y / l, z / l]);
    }
    // a normal that is carried along the tube (parallel transport), so the rings never twist
    const t0 = tan[0]!;
    const ref: V3 = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let nx = ref[1] * t0[2] - ref[2] * t0[1];
    let ny = ref[2] * t0[0] - ref[0] * t0[2];
    let nz = ref[0] * t0[1] - ref[1] * t0[0];
    const first = this.rings;
    let arc = 0;
    for (let i = 0; i < n; i++) {
      const t = tan[i]!;
      const d = nx * t[0] + ny * t[1] + nz * t[2];
      nx -= t[0] * d;
      ny -= t[1] * d;
      nz -= t[2] * d;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const bx = t[1] * nz - t[2] * ny;
      const by = t[2] * nx - t[0] * nz;
      const bz = t[0] * ny - t[1] * nx;
      const p = path[i]!;
      if (i > 0) {
        const q = path[i - 1]!;
        arc += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }
      const r = radii[i] ?? radii[radii.length - 1] ?? 0.3;
      for (let j = 0; j < TUBE_SIDES; j++) {
        const ang = (j / TUBE_SIDES) * TAU;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        this.pos.push(p[0] + (nx * c + bx * s) * r, p[1] + (ny * c + by * s) * r, p[2] + (nz * c + bz * s) * r);
        this.neon.push(arc, s, hue);
        this.tags.push(tag);
      }
      this.rings++;
    }
    for (let i = 0; i + 1 < n; i++) {
      for (let j = 0; j < TUBE_SIDES; j++) {
        const j1 = (j + 1) % TUBE_SIDES;
        const a = (first + i) * TUBE_SIDES + j;
        const b = (first + i) * TUBE_SIDES + j1;
        const c = (first + i + 1) * TUBE_SIDES + j;
        const d = (first + i + 1) * TUBE_SIDES + j1;
        this.index.push(a, c, b, b, c, d);
      }
    }
    this.added++;
  }

  /** The geometry of everything added; null when nothing was. */
  build(): THREE.BufferGeometry | null {
    if (this.index.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aNeon', new THREE.Float32BufferAttribute(this.neon, 3));
    g.setAttribute('aTag', new THREE.Float32BufferAttribute(this.tags, 1));
    g.setIndex(new THREE.BufferAttribute(this.pos.length / 3 < 65536 ? Uint16Array.from(this.index) : Uint32Array.from(this.index), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** How many leading points of a path stand clear of every channel's volume (radius and `margin` m of room around each). */
export function clearPrefix(shared: SynShared, path: readonly Readonly<V3>[], radii: readonly number[], margin = 0.6): number {
  let n = 0;
  while (n < path.length) {
    const p = path[n]!;
    if (shared.clear.blocked(p[0], p[1], p[2], margin + (radii[n] ?? 0))) break;
    n++;
  }
  return n;
}

// ───────────────────────────── 4. the lens ─────────────────────────────

export interface PearlLens {
  /** The middle of the lens at the water of the two lanes: halfway between the Pearl's far point and the Chamber's lane. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Where on the Pearl's route it bulges farthest from the Chamber, and the nearest point of the Chamber's route there, m. */
  readonly pearlS: number;
  readonly heartS: number;
  /** Plan distance between the two centre lines there, m. */
  readonly separation: number;
}

/**
 * Where the lens is widest. The Pearl leaves the Chamber's lane and comes back to it; the pearl hangs over the middle of the
 * widest part. Found from the spline, so it follows the routes wherever the layout puts them.
 */
export function pearlLens(spline: TrackSpline, heartBranch: number, pearlBranch: number): PearlLens {
  const pq = createTrackSample();
  const hq = createTrackSample();
  const pLen = spline.length(pearlBranch);
  const hLen = spline.length(heartBranch);
  let best = { sep: -1, pearlS: 0, heartS: 0, x: 0, y: 0, z: 0 };
  for (let s = 0.1 * pLen; s <= 0.9 * pLen; s += 2) {
    spline.sampleAt(pearlBranch, s, 0, pq);
    let near = Infinity;
    let at = 0;
    for (let t = 0; t <= hLen; t += 2) {
      spline.sampleAt(heartBranch, t, 0, hq);
      const d = Math.hypot(hq.cx - pq.cx, hq.cz - pq.cz);
      if (d < near) { near = d; at = t; }
    }
    if (near > best.sep) {
      spline.sampleAt(heartBranch, at, 0, hq);
      best = { sep: near, pearlS: s, heartS: at, x: (pq.cx + hq.cx) / 2, z: (pq.cz + hq.cz) / 2, y: Math.max(pq.cy, hq.cy) };
    }
  }
  return { x: best.x, y: best.y, z: best.z, pearlS: best.pearlS, heartS: best.heartS, separation: best.sep };
}

// ───────────────────────────── 5. the hall ─────────────────────────────

/**
 * Stations this far apart (by quality). The kit leaves a quad out within three quarters of this plus a metre of another
 * channel, so a finer step lets a thin wall stand between two close channels.
 */
export function hallStep(ctx: BuildContext): number {
  const q = ctx.q.quality;
  return q === 'ultra' ? 2.5 : q === 'high' ? 3 : q === 'medium' ? 4.5 : 7;
}

/** The hall's cross-section along the lens: tall and round in the middle, closing in at the ends. */
export function pearlProfile(s: number): Partial<RoomProfile> {
  const bell = smoothstep(PEARL_SHELL_S[0], PEARL_SHELL_S[0] + 22, s) * (1 - smoothstep(PEARL_SHELL_S[1] - 26, PEARL_SHELL_S[1], s));
  return { crownH: lerp(40, 56, bell), wallGap: lerp(2.6, 3.6, bell), squareness: lerp(2.6, 2.1, bell), spring: 0.55 };
}

function addNacreHall(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const result = buildShell(ctx, shared, room, {
    name: 'hall', hue: PEARL_HUE, s0: PEARL_SHELL_S[0], s1: PEARL_SHELL_S[1], step: hallStep(ctx), profile: pearlProfile,
    pattern: 'phyllotaxis', accent: 'hyperbolic',
  });
  // the kit paints it in jewels; this hall is nacre
  const shell = result.meshes.find((mesh) => mesh.name === `syn:room:${room.key}:hall`);
  if (shell) {
    shell.material = shared.own(roomPaintMaterial(shared, courseMotion(ctx, shared), {
      name: 'syn:room:pearl:hall', pattern: 'phyllotaxis', accent: 'hyperbolic', bandM: SYN_PATTERNS.pearlLustre.periodM, moves: false,
      nacre: 0.82,
    }));
  }
}

// ───────────────────────────── 6. the pearl ─────────────────────────────

function pearlMaterial(shared: SynShared, centre: V3): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:pearl:pearl');
  // swells about its own middle on the beat: size, not light
  const middle = T.vec3(centre[0], centre[1], centre[2]);
  m.positionNode = middle.add(T.positionLocal.sub(middle).mul(courseBeat(trip).mul(PEARL_SWELL).add(1)));
  m.colorNode = T.Fn(() => {
    const toEye = T.normalize(T.positionView.negate());
    const facing = T.abs(T.dot(T.normalView, toEye));
    const rim = T.float(1).sub(facing).toVar();
    const phase = T.positionWorld.y.mul(1 / SYN_PATTERNS.pearlLustre.periodM).add(rim.mul(0.35));
    const hue = rim.mul(0.45).add(T.sin(phase.mul(TAU)).mul(0.06)).add(PEARL_HUE);
    const tint = dmtJewelNode(hue.add(trip.dmt.hue));
    const body = T.mix(T.vec3(0.97, 0.92, 0.98), tint, rim.mul(0.55).add(0.12));
    return T.vec4(worldGradeNode(trip, body.mul(rim.mul(0.5).add(0.85)), 'accent').mul(trip.uGlow), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function ringPath(c: Readonly<V3>, radius: number, tiltDeg: number, spinDeg: number, n: number): V3[] {
  const tilt = (tiltDeg * Math.PI) / 180;
  const spin = (spinDeg * Math.PI) / 180;
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    // a circle in the horizontal plane, tipped about the x axis, then turned about the vertical
    const x = Math.cos(a) * radius;
    const z0 = Math.sin(a) * radius;
    const y = z0 * Math.sin(tilt);
    const z = z0 * Math.cos(tilt);
    out.push([c[0] + x * Math.cos(spin) - z * Math.sin(spin), c[1] + y, c[2] + x * Math.sin(spin) + z * Math.cos(spin)]);
  }
  return out;
}

function addPearl(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const lens = pearlLens(ctx.spline, room.parent, room.branch);
  const centre: V3 = [lens.x, lens.y + PEARL_CENTRE_H, lens.z];
  const sphere = new THREE.IcosahedronGeometry(PEARL_RADIUS_M, ctx.q.quality === 'low' ? 2 : 3);
  sphere.translate(centre[0], centre[1], centre[2]);
  sphere.computeBoundingSphere();
  // it swells a few per cent: keep the culling sphere honest
  sphere.boundingSphere!.radius *= 1 + PEARL_SWELL + 0.02;
  shared.addMesh(ctx, new THREE.Mesh(sphere, shared.own(pearlMaterial(shared, centre))), 'syn:room:pearl:pearl');

  const tubes = new NeonTubes();
  const sides = Math.max(24, Math.round(64 * ctx.q.detail));
  for (const [tilt, spin, hue] of [[PEARL_RING_TILT_DEG, 0, PEARL_HUE + 0.1], [-PEARL_RING_TILT_DEG, 90, PEARL_HUE - 0.1]] as const) {
    const path = ringPath(centre, PEARL_RING_RADIUS_M, tilt, spin, sides);
    const radii = path.map(() => 0.28);
    // a ring that would touch any channel is not built at all (nothing solid in a channel below 24 m)
    if (clearPrefix(shared, path, radii, 1) === path.length) tubes.add(path, radii, hue);
  }
  const rings = tubes.build();
  if (rings) shared.addMesh(ctx, new THREE.Mesh(rings, shared.own(neonTubeMaterial(shared, 'syn:room:pearl:rings'))), 'syn:room:pearl:rings');

  ctx.lights.add({ x: centre[0], y: centre[1], z: centre[2], color: '#ffe6fb', intensity: 2600, distance: 110 });
}

// ───────────────────────────── 7. the room ─────────────────────────────

export const buildPearlInterior: InteriorBuilder = (ctx, shared, room) => {
  addNacreHall(ctx, shared, room);
  addPearl(ctx, shared, room);
  roomLights(ctx, room, 2, SYN.lilac);
};
