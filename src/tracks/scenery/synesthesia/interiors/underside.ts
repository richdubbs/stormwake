/**
 * SECRET D, THE MOBIUS UNDERSIDE: the room (design section 3.1, part 16).
 *
 * Branch 4 ('mobius-underside'), 480 m, half width 11, water y 36-56: it floats. A level doorway in the soft right edge of the
 * sky ribbon (main s 1826-1922) lets a boat over the edge. It slides about 20 m down onto the other face of the ribbon, crosses
 * under the main (the main's deck is 15-20 m over it there), comes out on the left and a light geyser climbs it back up to the
 * main (s 2118-2190). It is open sky: the terrain leaves it open and the ribbon's own deck lies under its water.
 *
 *  THE TELL, readable from 200 m before the doorway opens (the rule is 150 m)
 *   - the light stream: a ribbon of light that hugs the right edge of the main from s 1626 (swooping down to it from a few
 *     metres higher where the corkscrew's end stands over its own first turn), peels over the edge with the
 *     route and follows its outer rim down under the ribbon. It is the right rail of the Mobius twist made visible, and it
 *     TWISTS under with it: the ribbon rolls through half a turn between the doorway and the bottom of the drop, so its two
 *     faces swap sides (gold and magenta on top, cyan and lime underneath). Beads of light run down it toward the mouth.
 *   - stray notes: small glowing motes drift along the stream into the mouth, one every 12 m (SYN_PATTERNS.notes).
 *   - the lotus sigil: a ten-petal lotus mark on a post beside the stream, facing the oncoming boats, with petal + 1 of the
 *     ten petals lit gold (kit.sigilPetalLit; this route's petal on the counter lotus in the Splashdown Lagoon is the fourth).
 *  INSIDE
 *   - upside-down jellyfish and whales: the creatures of the ribbon's other face. Their bells hang below, their tentacles reach
 *     up toward the deck, and the whales swim belly-up, in the open sky beside the route.
 *   - the light geyser: a row of jets of rising light along the outer edge of the climb back up, each taller than the last,
 *     breaking into spray at the top. They breathe with the beat and mark the way out for a rider on the main as well: they
 *     stand just outside the main's left edge where the route merges.
 *   - lit rims on both water edges (kit.buildRims) and point lights along the route.
 *
 * THE RULES. Every piece is outside every channel's clear volume (the 24 m rule): the stream, the jets and the notes stand
 * outside the water footprints, the creatures are chosen by an envelope test against all the channels (with the main's deck
 * reach). Pulses are slow and registered: the stream's beads and the jets' bands use SYN_PATTERNS.tubeRibbons and
 * SYN_PATTERNS.lightRise (2.2 Hz or less at any speed), the notes SYN_PATTERNS.notes (tiny emitters), and everything else only
 * swells in SIZE with the beat. No overlay, no filter, no text, no strobe: all of it is additive light on world geometry, and the
 * creatures keep well clear of the channel, so the water and the boat always read.
 *
 * CONTRACT with interiors/index.ts: `buildUndersideInterior` has the InteriorBuilder signature and keeps its name. The registry
 * culls everything added to ctx.root by distance as one room. The sigil is static kit geometry (merged and chunked by the budget
 * pass). The planners are exported for tests/ride-interior-underside.test.ts.
 */
import * as THREE from 'three/webgpu';
import { lerp, smoothstep } from '../../../../core/math';
import { courseBeat } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode } from '../../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import {
  JELLY_BELL_R, JELLY_TENTACLE_M, WHALE_LENGTH, jellyGeometry, whaleExtent, whaleGeometry, whalePose,
  whaleSkinGeometry, type WhaleOrbit,
} from '../whales';
import {
  AttrGrid, SYN, SYN_PATTERNS, additiveMaterial, beatSwellNode, beatSwellOf, courseMotion, distanceFade, glowBuilder,
  governed, lumaMatched, neonNode, paintSurface, polyline, span, type CourseMotion, type SynShared, type V3,
} from '../synKit';
import { buildRims, roomLights, sigilPetalLit, type InteriorBuilder, type RoomInfo } from './kit';

// ───────────────────────────── 1. numbers ─────────────────────────────

export const UNDERSIDE = {
  /** The stream shows this far before the doorway opens, m (the fairness rule asks for 150 m or more). */
  tellLeadM: 200,
  /** The stream's centre beyond the water edge, its height over the edge water, its half width and the station step, m. */
  streamOffsetM: 4.2,
  streamHeightM: 2.2,
  streamHalfWidthM: 2,
  stationM: 6,
  /** The half twist starts this far before the doorway opens and takes this long, m of stream. */
  twistLeadM: 20,
  twistLengthM: 170,
  /** The stream ends here on the route (route distance, m); it fades out over its last 70 m. */
  streamEndS: 300,
  /** The geyser: this many jets from route s 262 to 418, this far outside the left water edge, this tall, m. */
  jets: 8,
  jetS0: 262,
  jetS1: 418,
  jetOffsetM: 6.5,
  jetMinH: 10,
  jetMaxH: 40,
  /** The sigil stands this far before the doorway opens, this far outside the right edge, its centre this high, radius, m. */
  sigilBeforeDoorM: 50,
  sigilOffsetM: 10.5,
  sigilHeightM: 17,
  sigilRadiusM: 8,
  /** The envelope margin the creatures keep from every channel footprint, and how far under a water surface its deck reaches, m. */
  faunaMarginM: 8,
  deckUnderM: 6,
} as const;

/** The patterns this room repeats, all registered in synKit: the stream's beads, the jets' bands and the notes. */
export const UNDERSIDE_PATTERNS = [SYN_PATTERNS.tubeRibbons, SYN_PATTERNS.lightRise, SYN_PATTERNS.notes] as const;

/** The petals of the counter lotus, and the sigil's rings. */
const PETALS = 10;
/** The lowest a creature may hang (sea level is 0), m. */
const MIN_Y = 4;
/** Spare height the creatures keep over and under the clear volumes, m. */
const SPARE_Y = 2;
/** Tiles of paint in one registered period of the jets' bands (as the vortex's ribbons: 72 m of ribbon, 9 m tiles). */
const BEAD_TILES = 8;

const UP: Readonly<V3> = [0, 1, 0];
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function cross(a: Readonly<V3>, b: Readonly<V3>, out: V3): V3 {
  out[0] = a[1] * b[2] - a[2] * b[1];
  out[1] = a[2] * b[0] - a[0] * b[2];
  out[2] = a[0] * b[1] - a[1] * b[0];
  return out;
}

function normalize(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
  return v;
}

const scratchFrame = {} as TrackFrame;

/** World point `off` m beyond the water edge on `side` (+1 right) of (branch, s), `h` m over the edge water. */
function edgePoint(ctx: BuildContext, branch: number, s: number, side: -1 | 1, off: number, h: number, out: V3): V3 {
  ctx.frame(branch, s, 0, 0, scratchFrame);
  ctx.frame(branch, s, side * (scratchFrame.halfWidth + off), h, scratchFrame);
  out[0] = scratchFrame.x;
  out[1] = scratchFrame.y;
  out[2] = scratchFrame.z;
  return out;
}

// ───────────────────────────── 2. the light stream: the right rail, twisting under ─────────────────────────────

export interface StreamPoint {
  x: number; y: number; z: number;
  /** Unit tangent of the stream. */
  tx: number; ty: number; tz: number;
  /** The across axis of the ribbon at its roll (R cos + U sin), unit. */
  ax: number; ay: number; az: number;
  /** Metres from the start of the stream. */
  arc: number;
  /** Roll about the tangent, radians: 0 flat on top, pi on its other face. */
  twist: number;
  /** 0..1: in at the start, out at the end. */
  fade: number;
  /** Where on the course this point is (branch 0 = the main, else the route) and the distance there. */
  branch: number;
  s: number;
  /** The whole ribbon here lies outside every channel's clear volume. */
  clear: boolean;
}

/** Where the right edge of the main (offset beyond it) meets the right edge of the route: the stream changes frame there. */
function findJoin(ctx: BuildContext, room: RoomInfo): { sMain: number; sRoute: number } {
  const U = UNDERSIDE;
  const side = room.door[2];
  const a: V3 = [0, 0, 0];
  const b: V3 = [0, 0, 0];
  let best = Infinity;
  let found = { sMain: room.door[0] + 14, sRoute: 40 };
  for (let sm = room.door[0]; sm <= room.door[0] + 110; sm += 2) {
    edgePoint(ctx, 0, sm, side, U.streamOffsetM, U.streamHeightM, a);
    for (let sr = 0; sr <= 140; sr += 2) {
      edgePoint(ctx, room.branch, sr, side, U.streamOffsetM, U.streamHeightM, b);
      const d = Math.hypot(a[0] - b[0], a[2] - b[2]) + 0.5 * Math.abs(a[1] - b[1]);
      if (d < best) {
        best = d;
        found = { sMain: sm, sRoute: sr };
      }
    }
  }
  return found;
}

/** The highest the ribbon is lifted over its edge-water height to stay out of a lower channel's volume, m, and the step of the search. */
const LIFT_MAX_M = 6;
const LIFT_STEP_M = 0.5;

/** The stations of a path as the ribbon needs them: arc, unit tangent, roll and the across axis at that roll, fade. */
function finishStream(
  path: ReadonlyArray<{ p: V3; branch: number; s: number }>, doorArc: number,
): StreamPoint[] {
  const U = UNDERSIDE;
  const arcs: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!.p;
    const b = path[i]!.p;
    arcs.push(arcs[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = arcs[arcs.length - 1]!;
  const twist0 = doorArc - U.twistLeadM;
  const out: StreamPoint[] = [];
  const t: V3 = [0, 0, 0];
  const r0: V3 = [0, 0, 0];
  const u0: V3 = [0, 0, 0];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)]!.p;
    const b = path[Math.min(path.length - 1, i + 1)]!.p;
    t[0] = b[0] - a[0];
    t[1] = b[1] - a[1];
    t[2] = b[2] - a[2];
    normalize(t);
    normalize(cross(t, UP, r0));
    cross(r0, t, u0);
    const arc = arcs[i]!;
    const twist = Math.PI * smoothstep(twist0, twist0 + U.twistLengthM, arc);
    const c = Math.cos(twist);
    const sn = Math.sin(twist);
    const p = path[i]!.p;
    out.push({
      x: p[0], y: p[1], z: p[2], tx: t[0], ty: t[1], tz: t[2],
      ax: r0[0] * c + u0[0] * sn, ay: r0[1] * c + u0[1] * sn, az: r0[2] * c + u0[2] * sn,
      arc, twist, fade: smoothstep(0, 40, arc) * (1 - smoothstep(total - 70, total, arc)),
      branch: path[i]!.branch, s: path[i]!.s, clear: true,
    });
  }
  return out;
}

/** True when the ribbon's centre or either edge, at height `lift` over where it stands, is in a channel's clear volume (with `margin`). */
function ribbonBlocked(shared: SynShared, p: StreamPoint, lift: number, margin: number): boolean {
  const w = UNDERSIDE.streamHalfWidthM;
  for (const k of [-1, 0, 1]) {
    if (shared.clear.blocked(p.x + p.ax * w * k, p.y + lift + p.ay * w * k, p.z + p.az * w * k, margin)) return true;
  }
  return false;
}

/**
 * The stream's stations: along the main's right edge from `tellLeadM` before the doorway to the join, then along the route's
 * right edge (its outer rim) to `streamEndS`. The path is smoothed, given its half twist and faded in and out. Where a lower
 * channel's volume would touch the ribbon (the end of the corkscrew stands 21 m over the half-pipe, so a ribbon 2 m over its
 * edge is 23 m over that water) it is lifted, the least that clears it, and the lift is eased in and out. A station that is
 * still not clear is marked so and is not drawn.
 */
export function planUndersideStream(ctx: BuildContext, shared: SynShared, room: RoomInfo): StreamPoint[] {
  const U = UNDERSIDE;
  const side = room.door[2];
  const join = findJoin(ctx, room);
  const path: Array<{ p: V3; branch: number; s: number }> = [];
  const s0 = Math.max(0, room.door[0] - U.tellLeadM);
  for (const s of span(s0, join.sMain, U.stationM)) {
    path.push({ p: edgePoint(ctx, 0, s, side, U.streamOffsetM, U.streamHeightM, [0, 0, 0]), branch: 0, s });
  }
  const sEnd = Math.min(U.streamEndS, room.length);
  for (const s of span(join.sRoute, sEnd, U.stationM).slice(1)) {
    path.push({ p: edgePoint(ctx, room.branch, s, side, U.streamOffsetM, U.streamHeightM, [0, 0, 0]), branch: room.branch, s });
  }
  // a [1 2 1] smoothing removes the kink where the two frames meet
  const smooth = (): void => {
    const prev = path.map((r) => [r.p[0], r.p[1], r.p[2]] as V3);
    for (let i = 1; i + 1 < path.length; i++) {
      for (let k = 0; k < 3; k++) path[i]!.p[k] = 0.25 * prev[i - 1]![k]! + 0.5 * prev[i]![k]! + 0.25 * prev[i + 1]![k]!;
    }
  };
  for (let pass = 0; pass < 4; pass++) smooth();
  // the doorway opens at its own main distance: the half twist is measured from there
  const doorArcOf = (points: readonly StreamPoint[]): number => {
    let arc = 0;
    for (const p of points) if (p.branch === 0 && p.s <= room.door[0]) arc = p.arc;
    return arc;
  };
  let points = finishStream(path, 0);
  points = finishStream(path, doorArcOf(points));
  // the least lift at each station that takes the ribbon out of every volume (with 0.6 m to spare), made smooth
  const need = points.map((p) => {
    for (let lift = 0; lift <= LIFT_MAX_M; lift += LIFT_STEP_M) if (!ribbonBlocked(shared, p, lift, 1.6)) return lift;
    return LIFT_MAX_M;
  });
  const lifted = need.map((_, i) => {
    let m = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(need.length - 1, i + 3); j++) m = Math.max(m, need[j]!);
    return m;
  });
  for (let pass = 0; pass < 3; pass++) {
    const prev = lifted.slice();
    for (let i = 1; i + 1 < lifted.length; i++) lifted[i] = Math.max(need[i]!, 0.25 * prev[i - 1]! + 0.5 * prev[i]! + 0.25 * prev[i + 1]!);
  }
  path.forEach((r, i) => {
    r.p[1] += lifted[i]!;
  });
  points = finishStream(path, doorArcOf(points));
  for (const p of points) p.clear = !ribbonBlocked(shared, p, 0, 1);
  return points;
}

/** The ribbon: three columns across, so the roll shows. aStream = (arc m, across -1..1, roll rad, fade). */
function streamGeometry(points: readonly StreamPoint[]): THREE.BufferGeometry | null {
  const grid = new AttrGrid([['aStream', 4]]);
  const w = UNDERSIDE.streamHalfWidthM;
  grid.grid(
    points.length, 3,
    (r, c, out) => {
      const p = points[r]!;
      const k = c - 1;
      out[0] = p.x + p.ax * w * k;
      out[1] = p.y + p.ay * w * k;
      out[2] = p.z + p.az * w * k;
      return [p.arc, k, p.twist, p.fade];
    },
    (r) => points[r]!.clear,
  );
  const g = grid.build();
  if (g?.boundingSphere) g.boundingSphere.radius += 2;
  return g;
}

/**
 * The ribbon's light: gold to magenta across on its first face, cyan to lime on its other, so the half twist shows as the
 * colours swapping; bright edge lines; and a bead of light every registered period running toward the mouth.
 */
function streamMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const spec = SYN_PATTERNS.tubeRibbons;
  const m = additiveMaterial('syn:undersideStream');
  const a: Node = T.attribute('aStream', 'vec4'); // arc (m), across, roll, fade
  const top = [T.vec3(lumaMatched(SYN.gold, 0.5)), T.vec3(lumaMatched(SYN.magenta, 0.4))];
  const under = [T.vec3(lumaMatched(SYN.cyan, 0.5)), T.vec3(lumaMatched(SYN.lime, 0.45))];
  m.colorNode = T.Fn(() => {
    const phase = T.fract(a.x.sub(shared.time.mul(spec.scrollMps)).div(spec.periodM));
    const swell = T.cos(phase.mul(Math.PI * 2)).mul(0.5).add(0.5);
    const bead = swell.mul(swell).mul(swell);
    const across = a.y.mul(0.5).add(0.5);
    const front = T.faceDirection.mul(0.5).add(0.5);
    const faceA = T.mix(top[0], top[1], across);
    const faceB = T.mix(under[0], under[1], across);
    const base = T.mix(faceB, faceA, front);
    const edge = T.smoothstep(0.72, 1, T.abs(a.y));
    const light = bead.mul(0.7).add(0.28).add(edge.mul(0.35));
    return T.vec4(governed(base.mul(light), shared.trip).mul(a.w).mul(distanceFade(520, 900)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildStream(ctx: BuildContext, shared: SynShared, points: readonly StreamPoint[]): void {
  const geometry = streamGeometry(points);
  if (!geometry) return;
  shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(streamMaterial(shared))), 'syn:room:underside:stream');
}

// ───────────────────────────── 3. stray notes: motes drifting into the mouth ─────────────────────────────

export interface Mote {
  x: number; y: number; z: number;
  /** One drift cycle, m: along the stream, toward the mouth. */
  dx: number; dy: number; dz: number;
  size: number;
  phase: number;
  hue: number;
}

/** Seconds a note takes to drift one period of SYN_PATTERNS.notes. */
const NOTE_CYCLE_S = 20;

/**
 * One note every SYN_PATTERNS.notes.periodM along the stream from its start to the foot of the drop, a little beside and above it
 * (never inside a channel's clear volume).
 */
export function planUndersideMotes(
  ctx: BuildContext, shared: SynShared, stream: readonly StreamPoint[],
): Mote[] {
  if (stream.length < 2) return [];
  const rng = ctx.rng('syn:underside:notes');
  const period = SYN_PATTERNS.notes.periodM;
  const reach = Math.min(stream[stream.length - 1]!.arc, 300);
  const out: Mote[] = [];
  let i = 0;
  for (let arc = period * 0.5; arc < reach; arc += period) {
    while (i + 1 < stream.length - 1 && stream[i + 1]!.arc < arc) i++;
    const a = stream[i]!;
    const b = stream[i + 1]!;
    const f = clamp01((arc - a.arc) / Math.max(1e-6, b.arc - a.arc));
    // mostly outboard of the stream: its inboard side is the channel's edge, 4.2 m away
    const aside = -1 + rng() * 4.2;
    const up = 0.6 + rng() * 2.6;
    const x = lerp(a.x, b.x, f) + a.ax * aside;
    const z = lerp(a.z, b.z, f) + a.az * aside;
    // a note a little off the stream may find itself over another channel's footprint (the half-pipe 21 m under the corkscrew's
    // end): it then drifts higher, up to 9 m over the stream, until it is out of that channel's volume
    let y = lerp(a.y, b.y, f) + up;
    let lift = 0;
    while (lift < 9 && shared.clear.blocked(x, y + lift, z, 1.2)) lift += 3;
    y += lift;
    if (shared.clear.blocked(x, y, z, 1.2)) continue;
    out.push({
      x, y, z, dx: a.tx * period, dy: a.ty * period, dz: a.tz * period, size: 0.8 + rng() * 0.7, phase: rng(), hue: 0.1 + rng() * 0.5,
    });
  }
  return out;
}

/** Small octahedra (eight triangles), each its own centre, drift and phase. */
function notesGeometry(motes: readonly Mote[]): THREE.BufferGeometry | null {
  if (motes.length === 0) return null;
  const faces: ReadonlyArray<readonly [V3, V3, V3]> = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, -1, 0], [-1, 0, 0], [0, 0, -1]], [[1, 0, 0], [0, -1, 0], [0, 0, -1]],
  ];
  const pos: number[] = [];
  const centre: number[] = [];
  const drift: number[] = [];
  const note: number[] = [];
  for (const m of motes) {
    for (const face of faces) {
      for (const v of face) {
        pos.push(m.x + v[0] * m.size, m.y + v[1] * m.size * 1.3, m.z + v[2] * m.size);
        centre.push(m.x, m.y, m.z);
        drift.push(m.dx, m.dy, m.dz);
        note.push(m.phase, m.hue, m.size);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCentre', new THREE.Float32BufferAttribute(centre, 3));
  g.setAttribute('aDrift', new THREE.Float32BufferAttribute(drift, 3));
  g.setAttribute('aNote', new THREE.Float32BufferAttribute(note, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  // the drift carries a note one period away from where it is built
  if (g.boundingSphere) g.boundingSphere.radius += SYN_PATTERNS.notes.periodM + 2;
  return g;
}

/** A note grows out of nothing, drifts one period toward the mouth in NOTE_CYCLE_S seconds and shrinks away: never a blink, never on the beat. */
function notesMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:undersideNotes');
  const centre: Node = T.attribute('aCentre', 'vec3');
  const drift: Node = T.attribute('aDrift', 'vec3');
  const note: Node = T.attribute('aNote', 'vec3'); // phase, hue (turns), size
  const f = T.fract(shared.time.mul(1 / NOTE_CYCLE_S).add(note.x));
  // a clue never pulses with the beat: it only grows and shrinks once a cycle, far slower than 2 Hz
  const grow = T.sin(f.mul(Math.PI));
  m.positionNode = centre.add(drift.mul(f.sub(0.5))).add(T.positionGeometry.sub(centre).mul(grow));
  m.colorNode = T.Fn(() => {
    const jewel = neonNode(shared.trip, note.y.add(f.mul(0.15)));
    return T.vec4(jewel.mul(distanceFade(300, 620)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildNotes(ctx: BuildContext, shared: SynShared, motes: readonly Mote[]): void {
  const geometry = notesGeometry(motes);
  if (!geometry) return;
  shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(notesMaterial(shared))), 'syn:room:underside:notes');
}

// ───────────────────────────── 4. the lotus sigil ─────────────────────────────

export interface Sigil {
  /** Centre of the ring. */
  x: number; y: number; z: number;
  /** Unit horizontal axes: across the ring (toward the main's right) and toward the oncoming boats. */
  rx: number; rz: number;
  fx: number; fz: number;
  radius: number;
  /** The route's own petal on the counter lotus, 0..9: petal + 1 of the ten petals are lit (kit.sigilPetalLit). */
  petal: number;
  /** The foot of the post, a metre under the edge water. */
  footY: number;
}

/** Where the sigil stands: beside the stream, in front of the doorway, facing the boats that come toward it. */
export function planUndersideSigil(ctx: BuildContext, shared: SynShared, room: RoomInfo): Sigil {
  const U = UNDERSIDE;
  const side = room.door[2];
  const s = Math.max(0, room.door[0] - U.sigilBeforeDoorM);
  const petal = ctx.layout.branches[room.branch]?.secret?.petal ?? 3;
  const p: V3 = [0, 0, 0];
  let off = U.sigilOffsetM;
  // keep the ring's feet out of every channel (it stands beside the main's edge, so this holds already; the loop is a guard)
  for (let tries = 0; tries < 8; tries++, off += 2) {
    edgePoint(ctx, 0, s, side, off, U.sigilHeightM, p);
    if (!shared.clear.blocked(p[0], p[1] - U.sigilRadiusM, p[2], 3)) break;
  }
  ctx.frame(0, s, 0, 0, scratchFrame);
  const flat = Math.hypot(scratchFrame.tx, scratchFrame.tz) || 1;
  return {
    x: p[0], y: p[1], z: p[2], rx: scratchFrame.rx * side, rz: scratchFrame.rz * side, fx: -scratchFrame.tx / flat,
    fz: -scratchFrame.tz / flat, radius: U.sigilRadiusM, petal, footY: p[1] - U.sigilHeightM - 1,
  };
}

/** The outline of petal `k` of the sigil as 3D points (a teardrop from the hub out to the rim). */
export function sigilPetalOutline(sigil: Sigil, k: number, steps = 7): V3[] {
  const angle = Math.PI / 2 - (k * Math.PI * 2) / PETALS;
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const inner = sigil.radius * 0.28;
  const outer = sigil.radius;
  const half = (t: number): number => sigil.radius * 0.17 * Math.pow(Math.sin(Math.PI * Math.min(0.97, t)), 0.8);
  const at = (t: number, side: number): V3 => {
    const along = inner + (outer - inner) * t;
    const wide = half(t) * side;
    const px = dirX * along - dirY * wide;
    const py = dirY * along + dirX * wide;
    return [sigil.x + sigil.rx * px, sigil.y + py, sigil.z + sigil.rz * px];
  };
  const out: V3[] = [];
  for (let i = 0; i <= steps; i++) out.push(at(i / steps, 1));
  for (let i = steps - 1; i > 0; i--) out.push(at(i / steps, -1));
  return out;
}

/** Ten petals in a ring on a post: the first petal + 1 thick and gold, the rest thin and violet, a gold hub. */
function buildSigil(ctx: BuildContext, sigil: Sigil): void {
  const lit = (k: number): boolean => sigilPetalLit(k, sigil.petal);
  for (let k = 0; k < PETALS; k++) {
    const outline = sigilPetalOutline(sigil, k);
    const mid = outline[outline.length >> 1]!;
    polyline(
      glowBuilder(ctx, lit(k) ? SYN.gold : SYN.violet, lit(k) ? 1.7 : 0.9, mid[0], mid[2]), outline, lit(k) ? 0.5 : 0.24, true,
    );
  }
  const hub: V3[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    const r = sigil.radius * 0.1;
    hub.push([sigil.x + sigil.rx * Math.cos(a) * r, sigil.y + Math.sin(a) * r, sigil.z + sigil.rz * Math.cos(a) * r]);
  }
  polyline(glowBuilder(ctx, SYN.gold, 1.8, sigil.x, sigil.z), hub, 0.3, true);
  // the post, from under the edge water up to the lowest petal tip
  const foot: V3 = [sigil.x, sigil.footY, sigil.z];
  const tip: V3 = [sigil.x, sigil.y - sigil.radius, sigil.z];
  polyline(glowBuilder(ctx, SYN.violet, 1.1, sigil.x, sigil.z), [foot, tip], 0.35);
  ctx.lights.add({
    x: sigil.x + sigil.fx * 4, y: sigil.y, z: sigil.z + sigil.fz * 4, color: SYN.gold, intensity: 1300, distance: 70,
  });
}

// ───────────────────────────── 5. the light geyser ─────────────────────────────

export interface Jet {
  index: number;
  /** Route distance of the jet. */
  s: number;
  /** The foot of the column, 1.5 m under the edge water. */
  x: number; y: number; z: number;
  /** Unit horizontal direction away from the channel (the spray falls this way). */
  ox: number; oz: number;
  height: number;
  /** Radius of the column at its foot. */
  radius: number;
}

const JET_FOOT_R = 2.4;
const JET_TOP_R = 1.1;
const SPRAYS = 7;

/** How far the spray of a jet of `height` reaches out, m. */
export const sprayReach = (height: number): number => 4 + height * 0.28;

/**
 * The jets of the geyser, along the OUTER (left) edge of the climb, each taller than the last. A jet whose column or spray would
 * touch a channel's clear volume (the main's left edge where the route merges) is left out.
 */
export function planUndersideJets(ctx: BuildContext, shared: SynShared, room: RoomInfo): Jet[] {
  const U = UNDERSIDE;
  const side = (-room.door[2]) as -1 | 1;
  const out: Jet[] = [];
  const base: V3 = [0, 0, 0];
  for (let j = 0; j < U.jets; j++) {
    const f = j / (U.jets - 1);
    const s = lerp(U.jetS0, Math.min(U.jetS1, room.length - 4), f);
    const height = lerp(U.jetMinH, U.jetMaxH, Math.pow(f, 1.15));
    edgePoint(ctx, room.branch, s, side, U.jetOffsetM, -1.5, base);
    const ox = scratchFrame.rx * side;
    const oz = scratchFrame.rz * side;
    let ok = true;
    for (const y of span(base[1] + 1.5, base[1] + height + 3, 4)) {
      if (shared.clear.blocked(base[0], y, base[2], 2.4)) ok = false;
    }
    // the spray falls outward: its middle and its end
    for (const t of [0.5, 1]) {
      const reach = sprayReach(height) * t;
      if (shared.clear.blocked(base[0] + ox * reach, base[1] + height, base[2] + oz * reach, 2)) ok = false;
    }
    if (ok) out.push({ index: j, s, x: base[0], y: base[1], z: base[2], ox, oz, height, radius: JET_FOOT_R });
  }
  return out;
}

/** The column and its spray strands of every jet as one geometry. aJet = (run m, across -1..1, jet, kind 0 column / 1 spray), aBase = the foot. */
function jetGeometry(jets: readonly Jet[], q: BuildContext['q']): THREE.BufferGeometry | null {
  const grid = new AttrGrid([['aJet', 4], ['aBase', 3]]);
  const sides = q.quality === 'low' ? 5 : 6;
  const strands = q.quality === 'low' ? 3 : SPRAYS;
  for (const jet of jets) {
    const rows = Math.max(6, Math.round(jet.height / 4));
    grid.grid(rows + 1, sides + 1, (r, c, out) => {
      const t = r / rows;
      const theta = (c / sides) * Math.PI * 2;
      const radius = lerp(JET_FOOT_R, JET_TOP_R, Math.pow(t, 0.7));
      out[0] = jet.x + Math.cos(theta) * radius;
      out[1] = jet.y + t * jet.height;
      out[2] = jet.z + Math.sin(theta) * radius;
      return [t * jet.height, (c / sides) * 2 - 1, jet.index, 0, jet.x, jet.y, jet.z];
    });
    // the spray: strands that fan out from the top and fall outward, widest in the middle of their arc
    const reach = sprayReach(jet.height);
    const rise = jet.height * 0.1 + 1.5;
    const fall = jet.height * 0.5;
    const steps = 8;
    for (let k = 0; k < strands; k++) {
      const fan = (k - (strands - 1) / 2) * 0.42;
      const dx = jet.ox * Math.cos(fan) - jet.oz * Math.sin(fan);
      const dz = jet.ox * Math.sin(fan) + jet.oz * Math.cos(fan);
      grid.grid(steps + 1, 2, (r, c, out) => {
        const t = r / steps;
        const run = jet.height + t * reach * 1.2;
        const wide = (1.1 - 0.8 * t) * (c === 0 ? -1 : 1);
        out[0] = jet.x + dx * reach * t - dz * wide;
        out[1] = jet.y + jet.height + rise * Math.sin(Math.PI * t) - fall * t * t;
        out[2] = jet.z + dz * reach * t + dx * wide;
        return [run, c === 0 ? -1 : 1, jet.index, 1, jet.x, jet.y, jet.z];
      });
    }
  }
  const g = grid.build();
  // the beat swells the jets by a fifth of their reach
  if (g?.boundingSphere) g.boundingSphere.radius *= 1.35;
  return g;
}

/**
 * Bands of light that rise up the columns and over the spray (SYN_PATTERNS.lightRise: slow, wide, never a blink); the jets
 * swell in size with the beat and not in brightness.
 */
function jetMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const spec = SYN_PATTERNS.lightRise;
  const tile = spec.periodM / BEAD_TILES;
  const m = additiveMaterial('syn:undersideGeyser');
  const a: Node = T.attribute('aJet', 'vec4');
  const base: Node = T.attribute('aBase', 'vec3');
  const swell = beatSwellNode(shared.trip);
  const wide = swell.mul(0.2).add(1);
  m.positionNode = base.add(T.positionGeometry.sub(base).mul(T.vec3(wide, swell.mul(0.06).add(1), wide)));
  const dream = motion.dream(spec.periodM);
  m.colorNode = T.Fn(() => {
    const run = a.x.sub(shared.time.mul(spec.scrollMps)).sub(dream).div(tile);
    const p = T.vec2(a.y.mul(0.95).add(a.z.mul(0.37)), run).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.y.mul(0.95), a.x.div(tile))), motion.blur.div(tile)).toVar();
    const paint = paintSurface(shared, 'truchet', p, px, { hue: a.z.mul(0.11).add(a.w.mul(0.3)).add(0.1), level: 0.58 });
    const edge = T.smoothstep(0.62, 1, T.abs(a.y)).oneMinus();
    return T.vec4(paint.mul(edge.mul(0.85).add(0.15)).mul(distanceFade(460, 800)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildGeyser(ctx: BuildContext, shared: SynShared, jets: readonly Jet[]): void {
  if (jets.length === 0) return;
  const geometry = jetGeometry(jets, ctx.q);
  if (!geometry) return;
  const material = shared.own(jetMaterial(shared, courseMotion(ctx, shared)));
  shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:room:underside:geyser');
  // two lights at the foot of the climb: the geyser lights the water it rises from
  for (const [at, color] of [[Math.floor((jets.length - 1) / 3), SYN.cyan], [jets.length - 1, SYN.gold]] as const) {
    const jet = jets[at]!;
    ctx.lights.add({ x: jet.x, y: jet.y + 8, z: jet.z, color, intensity: 1400, distance: 80 });
  }
}

// ───────────────────────────── 6. upside-down jellyfish and whales ─────────────────────────────

/**
 * True when nothing of a creature's envelope (a cylinder of `radius` from y0 to y1 about (x, z)) touches the clear volume of any
 * channel, the main's deck included (`deckUnderM` below each water), with `margin` to spare. The water and the boat stay clear.
 */
export function envelopeIsClear(
  shared: SynShared, x: number, z: number, y0: number, y1: number, radius: number, margin: number = UNDERSIDE.faunaMarginM,
): boolean {
  if (y0 < MIN_Y) return false;
  // two metres of spare height over and under it: nothing hangs right at the edge of a clear volume or a deck
  for (const y of span(y0 - SPARE_Y, y1 + SPARE_Y, 5)) {
    if (shared.clear.blocked(x, y, z, margin, UNDERSIDE.deckUnderM)) return false;
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      for (const r of [radius * 0.5, radius]) {
        if (shared.clear.blocked(x + Math.cos(a) * r, y, z + Math.sin(a) * r, margin, UNDERSIDE.deckUnderM)) return false;
      }
    }
  }
  return true;
}

export interface UndersideJelly { x: number; y: number; z: number; scale: number; phase: number; hue: number }

/** Largest horizontal reach of a jellyfish of `scale` (a flared bell and a curled tentacle), m. */
export const jellyReach = (scale: number): number => 5 * scale;

/**
 * Jellyfish hanging with their bells down and their tentacles reaching up, in the open sky on both sides of the route.
 * (x, y, z) is the rim of the bell; the bell hangs `1.7 * scale` below it and the tentacles rise `JELLY_TENTACLE_M * scale` above.
 */
export function planUndersideJellies(ctx: BuildContext, shared: SynShared, room: RoomInfo, count: number): UndersideJelly[] {
  const rng = ctx.rng('syn:underside:jellies');
  const out: UndersideJelly[] = [];
  for (let tries = 0; tries < count * 80 && out.length < count; tries++) {
    const s = 16 + rng() * (room.length - 32);
    ctx.frame(room.branch, s, 0, 0, scratchFrame);
    const side = rng() < 0.5 ? -1 : 1;
    const lateral = side * (scratchFrame.halfWidth + 16 + rng() * rng() * 80);
    const scale = 0.8 + rng() * rng() * 1.7;
    const x = scratchFrame.cx + scratchFrame.rx * lateral + (rng() - 0.5) * 14;
    const z = scratchFrame.cz + scratchFrame.rz * lateral + (rng() - 0.5) * 14;
    const y = scratchFrame.cy + 6 + rng() * 34;
    const bottom = y - 1.7 * scale - 1;
    const top = y + (JELLY_TENTACLE_M + 1.5) * scale;
    if (!envelopeIsClear(shared, x, z, bottom, top, jellyReach(scale))) continue;
    out.push({ x, y, z, scale, phase: rng() * Math.PI * 2, hue: 0.45 + rng() * 0.5 });
  }
  return out;
}

/**
 * [route distance, side of the route (+1 right), metres beyond its water edge, height over the route's water, ellipse a, b,
 * length, rad/s]: one big whale on the open side of the drop, one on the open side where the route comes out.
 */
const WHALE_PLANS: ReadonlyArray<readonly [number, 1 | -1, number, number, number, number, number, number]> = [
  [150, 1, 86, 26, 22, 14, 46, 0.05],
  [340, -1, 92, 30, 24, 15, 54, -0.045],
];

/** The inverted whales' orbits. An orbit is accepted only if every pose along it is clear; it moves further out until it is. */
export function planUndersideWhales(ctx: BuildContext, shared: SynShared, room: RoomInfo): WhaleOrbit[] {
  const out: WhaleOrbit[] = [];
  WHALE_PLANS.forEach(([s, side, lateral, height, a, b, length, rate], i) => {
    const frame = {} as TrackFrame;
    ctx.frame(room.branch, Math.min(s, room.length - 2), 0, 0, frame);
    const { radius, half } = whaleExtent(length);
    for (let tries = 0; tries < 30; tries++) {
      const push = side * (frame.halfWidth + lateral + tries * 8);
      const orbit: WhaleOrbit = {
        cx: frame.cx + frame.rx * push, cy: frame.cy + height + (tries % 4) * 6, cz: frame.cz + frame.rz * push, a, b,
        turn: i * 1.3, rate, phase: i * 2.1, length, bob: 3, yaw: 0,
      };
      if (orbitIsClear(shared, orbit, radius, half)) {
        out.push(orbit);
        break;
      }
    }
  });
  return out;
}

function orbitIsClear(shared: SynShared, orbit: WhaleOrbit, radius: number, half: number): boolean {
  const pose = new THREE.Vector3();
  const still: WhaleOrbit = { ...orbit, bob: 0 };
  const samples = 24;
  for (let i = 0; i < samples; i++) {
    whalePose(still, ((i / samples) * Math.PI * 2) / Math.abs(orbit.rate), pose);
    if (!envelopeIsClear(shared, pose.x, pose.z, pose.y - half - orbit.bob, pose.y + half + orbit.bob, radius)) return false;
  }
  return true;
}

/** A tail beat that grows toward the fluke, as the sky whales have (positions arrive already placed by the instance). */
function swayNode(shared: SynShared): Node {
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aWhale', 'vec2');
  const wave = T.sin(pg.z.mul(0.105).sub(shared.time.mul(1.25)).add(info.x));
  return T.positionLocal.add(T.vec3(0, wave.mul(T.smoothstep(-8, 34, pg.z)).mul(info.y).mul(3.2), 0));
}

/** The wire of the whale: jewel struts from violet at the nose to cyan at the tail, in the other face's colours. */
function whaleWireMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:undersideWhales');
  const info: Node = T.attribute('aWhale', 'vec2');
  const along: Node = T.attribute('aBody', 'float');
  m.positionNode = swayNode(shared);
  const hue = T.mix(T.vec3(lumaMatched(SYN.violet, 0.5)), T.vec3(lumaMatched(SYN.cyan, 0.6)), T.clamp(along, 0, 1));
  const tint = T.mix(hue, T.vec3(lumaMatched(SYN.lime, 0.5)), T.smoothstep(0.7, 1, T.sin(along.mul(5).add(info.x)).mul(0.5).add(0.5)).mul(0.5));
  m.colorNode = governed(tint, shared.trip).mul(distanceFade(850, 1400));
  return m;
}

/** The whale's skin: quasicrystal plates that flow from nose to tail. */
function whaleSkinMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:undersideWhaleSkin');
  const info: Node = T.attribute('aWhale', 'vec2');
  const skin: Node = T.attribute('aSkin', 'vec4');
  m.positionNode = swayNode(shared);
  m.colorNode = T.Fn(() => {
    const p = T.vec2(skin.x.div(5.2), skin.y.div(5.2).sub(shared.trip.dmt.a.x.mul(0.45))).toVar();
    const px = dmtPixelNode(T.vec2(skin.x, skin.y).div(5.2)).toVar();
    const color = paintSurface(shared, 'quasicrystal', p, px, { hue: info.x.mul(0.13).add(skin.y.mul(0.006)).add(0.55), level: 0.42 });
    return T.vec4(color.mul(distanceFade(850, 1400)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The jellyfish: a mandala bell that swims on every beat and tentacles of beads that run UP toward the deck. */
function jellyMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = additiveMaterial('syn:undersideJelly');
  const pg: Node = T.positionGeometry;
  const info: Node = T.attribute('aJelly', 'vec3'); // phase, scale, hue
  const part: Node = T.attribute('aPart', 'float'); // 0 bell, 1 rim, 2 tentacle
  const hanging = T.smoothstep(1.5, 1.6, part);
  const stroke = courseBeat(trip);
  // flash-safe: geometry. The stroke, the curl and the bob move shape, never brightness.
  const beat = T.sin(shared.time.mul(2.1).add(info.x)).mul(0.08).add(trip.uMids.mul(0.14)).add(stroke.mul(0.3));
  const girth = beat.mul(hanging.oneMinus());
  const depth = T.clamp(pg.y.mul(-1 / JELLY_TENTACLE_M), 0, 1);
  const curlSize = depth.mul(trip.uMids.mul(1.2).add(stroke.mul(0.5)).add(0.55));
  const curl = T.sin(pg.y.mul(0.9).add(shared.time.mul(1.7)).add(info.x).add(pg.x.mul(1.3))).mul(curlSize);
  const bob = T.sin(shared.time.mul(0.5).add(info.x.mul(2))).mul(1.3);
  const offset = T.vec3(pg.x.mul(girth).add(curl), 0, pg.z.mul(girth).add(curl.mul(0.6))).mul(info.y);
  m.positionNode = T.positionLocal.add(offset).add(T.vec3(0, bob, 0));
  const vBell: Node = T.varying(T.vec4(pg.xz, pg.y, part), 'vSynUnder');
  m.colorNode = T.Fn(() => {
    const bell = vBell.xy.div(JELLY_BELL_R).toVar();
    const down = T.length(bell).toVar();
    const p = bell.mul(1.18).toVar();
    const px = dmtPixelNode(p).toVar();
    const color = T.vec3(0).toVar();
    T.If(vBell.w.lessThan(0.5), () => {
      color.assign(paintSurface(shared, 'mandala', p, px, { hue: info.z, level: 0.72, glow: 0.18 })
        .mul(T.smoothstep(0.05, 0.4, down).mul(0.4).add(0.6)));
    }).ElseIf(vBell.w.lessThan(1.5), () => {
      color.assign(neonNode(trip, info.z).mul(stroke.mul(0.5).add(1)));
    }).Else(() => {
      // beads that run up the tentacle, toward the deck (the geometry hangs below y = 0; the instance turns it over)
      const run = vBell.z.mul(-1.05).sub(shared.time.mul(0.9)).add(info.x);
      const bead = T.smoothstep(0.34, 0.14, T.abs(T.fract(run).sub(0.5)));
      const reach = T.clamp(vBell.z.mul(-1 / JELLY_TENTACLE_M), 0, 1);
      color.assign(neonNode(trip, info.z.add(T.floor(run).mul(0.19))).mul(bead.mul(1.1).add(0.12)).mul(reach.oneMinus().mul(0.55).add(0.45)));
    });
    return T.vec4(color.mul(distanceFade(620, 950)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** Turned over: a half turn about X, so that bells hang below and tentacles reach up, and a whale swims belly-up. */
const FLIP_X = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
const ROLL_Z = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);

function buildJellies(ctx: BuildContext, shared: SynShared, room: RoomInfo): UndersideJelly[] {
  const count = Math.max(6, Math.round(18 * ctx.q.density));
  const jellies = planUndersideJellies(ctx, shared, room, count);
  if (jellies.length === 0) return jellies;
  const geometry = jellyGeometry(ctx.q.detail);
  const info = new Float32Array(jellies.length * 3);
  jellies.forEach((j, i) => {
    info[i * 3] = j.phase;
    info[i * 3 + 1] = j.scale;
    info[i * 3 + 2] = j.hue;
  });
  geometry.setAttribute('aJelly', new THREE.InstancedBufferAttribute(info, 3));
  // covers the stroke, the curl and the bob, hanging either way
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), JELLY_TENTACLE_M + 3);
  const mesh = new THREE.InstancedMesh(geometry, shared.own(jellyMaterial(shared)), jellies.length);
  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  jellies.forEach((j, i) => mesh.setMatrixAt(i, matrix.compose(at.set(j.x, j.y, j.z), FLIP_X, size.set(j.scale, j.scale, j.scale))));
  shared.addMesh(ctx, mesh, 'syn:room:underside:jellies');
  shared.own(mesh);
  mesh.computeBoundingSphere();
  return jellies;
}

function buildWhales(ctx: BuildContext, shared: SynShared, room: RoomInfo): WhaleOrbit[] {
  const orbits = planUndersideWhales(ctx, shared, room);
  if (orbits.length === 0) return orbits;
  const detail = ctx.q.detail;
  const info = new Float32Array(orbits.length * 2);
  orbits.forEach((o, i) => {
    info[i * 2] = o.phase * 2.3;
    info[i * 2 + 1] = o.length / WHALE_LENGTH;
  });
  const wire = whaleGeometry(detail);
  wire.setAttribute('aWhale', new THREE.InstancedBufferAttribute(info, 2));
  const mesh = new THREE.InstancedMesh(wire, shared.own(whaleWireMaterial(shared)), orbits.length);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shared.addMesh(ctx, mesh, 'syn:room:underside:whales');
  shared.own(mesh);
  const meshes: THREE.InstancedMesh[] = [mesh];
  if (ctx.q.quality !== 'low') {
    const skinGeometry = whaleSkinGeometry(detail);
    skinGeometry.setAttribute('aWhale', new THREE.InstancedBufferAttribute(info, 2));
    const skin = new THREE.InstancedMesh(skinGeometry, shared.own(whaleSkinMaterial(shared)), orbits.length);
    skin.instanceMatrix = mesh.instanceMatrix;
    shared.addMesh(ctx, skin, 'syn:room:underside:whaleSkin');
    shared.own(skin);
    meshes.push(skin);
  }
  // one sphere over every orbit: culling stays valid without per-frame recomputation
  const box = new THREE.Box3();
  for (const o of orbits) {
    const reach = Math.max(o.a, o.b) + whaleExtent(o.length).radius + 6;
    box.expandByPoint(new THREE.Vector3(o.cx - reach, o.cy - reach * 0.5, o.cz - reach));
    box.expandByPoint(new THREE.Vector3(o.cx + reach, o.cy + reach * 0.5, o.cz + reach));
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  for (const m of meshes) m.boundingSphere = sphere;
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const part: DynamicPart = {
    update(_dt, time): void {
      // flash-safe: geometry. A girth swell on the beat and on the mids; nothing here changes brightness.
      const mids = shared.trip.uMids.value as number;
      const motion = 0.35 + 0.65 * (shared.trip.uIntensity.value as number);
      const swell = beatSwellOf(shared.trip);
      for (let i = 0; i < orbits.length; i++) {
        const o = orbits[i]!;
        const yaw = whalePose(o, time, position);
        const girth = 1 + (0.03 * mids + 0.045 * swell) * motion;
        const k = o.length / WHALE_LENGTH;
        quat.setFromAxisAngle(yAxis, yaw).multiply(ROLL_Z);
        matrix.compose(position, quat, scale.set(k * girth, k * girth, k));
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {},
    bounds: { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius, cullDist: 900, objects: meshes },
  };
  part.update(0, 0, undefined as unknown as THREE.Camera, null);
  ctx.addDynamic(part);
  return orbits;
}

// ───────────────────────────── 7. the room ─────────────────────────────

export const buildUndersideInterior: InteriorBuilder = (ctx, shared, room) => {
  // lit rims on both water edges and three lights along the route: the route reads, and it is as bright as the river
  buildRims(ctx, shared, room, { hue: 0.62 });
  roomLights(ctx, room, 3, SYN.violet);
  // the tell: the twisting light stream, the notes that drift along it into the mouth, the lotus sigil
  const stream = planUndersideStream(ctx, shared, room);
  buildStream(ctx, shared, stream);
  buildNotes(ctx, shared, planUndersideMotes(ctx, shared, stream));
  buildSigil(ctx, planUndersideSigil(ctx, shared, room));
  // the way out: the geyser, and the creatures of the other face
  buildGeyser(ctx, shared, planUndersideJets(ctx, shared, room));
  buildJellies(ctx, shared, room);
  buildWhales(ctx, shared, room);
};
