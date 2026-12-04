/**
 * SECRET E, THE HEART CHAMBER: the room (part 17).
 *
 * Branch 5 ('heart-chamber'), 239 m, half width 12 to 21.5, water y 32-48, inside the whale. A jump: the feeder is the heart
 * ramp on the belly's right wall (main s 2708.5, u +24.5, turned 13.4 degrees out, 24 wide x 26 long, rest 3.7 m, peak 4.7 m on
 * the bass), the mouth a ledge from 36 m past its centre (s 2744.5), 2.5 m up and climbing, behind a rib. The way in is open on
 * whichever beat a boat arrives; the lamps still keep the heart's time. Inside: the heart room, its walls contracting on the
 * kick, out through the whale's flank into the nave (main s 2928-2978). The Pearl (pearl.ts) is a child route inside this room.
 *
 * WHAT IS BUILT (route metres, the Chamber's own distance; the belly itself is ride/belly.ts)
 *  - THE RIB AND THE LAMP ROW, the tell at the mouth (s 0-60). One great whale rib grows out of the flank beyond the right
 *    wall at s 26, climbs it, and curls over the ledge like a crook. Along the ledge's right edge, just outside its water, stand
 *    the LAMP ROW: four lamps on short posts, 16 m apart (SYN_PATTERNS.lampRow), like the lights of a landing strip. They light
 *    one by one on beats 5, 6, 7 and 8 of the 16-beat phrase, exactly as the heart ramp climbs its four steps (core/beatClock
 *    RAMP_STEP_BEATS), stay lit while the ramp stands up, and go out as it falls on beats 0 to 2. A lamp eases over 0.7 of a beat:
 *    a slow pulse of tiny emitters, never a flash. Dark, the row is four faint embers, so the way in is readable at any time;
 *    lit, it keeps time with the ramp. (They stand BESIDE the ledge, not over it: nothing may hang in the 24 m of air over a channel.)
 *  - THE HEART ROOM (s 40-176). A ribbed ventricle (crown 50 m over the water) painted in vein tones. Its walls CONTRACT on the
 *    kick: the geometry rides the course's one beat swell (courseBeat) by up to HEART_PUSH_M metres, never brightness, never
 *    nearer than the 24 m ceiling rule or 2 m to the water edge (heartPush). In the middle hangs the HEART, a 13 m lumpy
 *    organ on five arteries from the roof, swelling 7 % with every beat.
 *  - THE TELL OF THE PEARL. The stretch of right wall that the Pearl's doorway cuts (PEARL_DOOR_S, s 48-118) does NOT
 *    contract and wears the nacre of the oyster hall: a dead surface among living ones (design 5.1, "dead surfaces lie").
 *  - THE FLANK EXIT (s 148-176). The room narrows into the whale's flank and the shell ends there: the lane runs on into the open
 *    nave. Where it narrows hang three rows of gold strands from the roof (a valve fringe, 26.5 m over the water at their tips, so
 *    nothing is in the channel). No post can stand beside the lane there: its sides are the main loop's channel and the Pearl's.
 *
 * CONTRACT with interiors/index.ts: export `buildHeartInterior` with this signature, and keep the name. Everything it adds to
 * ctx.root is culled by distance as one room. The rules of the fairness contract hold: the ceiling is 24 m or more over the water
 * (kit shell; the heart is 26 m up or more), the room is at least as bright as the river, no strobe, no overlay, no text, and
 * nothing solid in any channel below 24 m (every tube is trimmed to the first point that would touch one: clearPrefix).
 */
import * as THREE from 'three/webgpu';
import { PHRASE_BEATS } from '../../../../core/beatClock';
import { clamp, lerp, smoothstep, wrap } from '../../../../core/math';
import { createTrackSample, type TrackSample } from '../../../../core/types';
import { courseBeat } from '../../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { SYN, SYN_PATTERNS, courseMotion, neonNode, opaqueMaterial, type SynShared, type V3 } from '../synKit';
import {
  ROOM_PROFILE, buildShell, roomLights, roomSection, type InteriorBuilder, type RoomInfo, type RoomProfile,
} from './kit';
import { NeonTubes, PEARL_DOOR_S, clearPrefix, hallStep, neonTubeMaterial, roomPaintMaterial } from './pearl';

// ───────────────────────────── 1. numbers ─────────────────────────────

/** Hue of the room, palette turns (the stub's crimson); the strands of the flank exit are gold. */
export const HEART_HUE = 0.97;
export const HEART_EXIT_HUE = 0.08;
/** The stretch of the route that has a shell, route metres. */
export const HEART_SHELL_S: readonly [s0: number, s1: number] = [40, 176];
/** The most a wall moves in toward the room on the kick, m (at full swell, far from the water edge and from the 24 m rule). */
export const HEART_PUSH_M = 1.8;
/** The beat swell of the heart itself, as a share of its size. */
export const HEART_BODY_SWELL = 0.07;
/** The heart: route distance, lateral offset, height over the water of its middle, and its radius, m (13 m across). */
export const HEART_BODY = { s: 96, u: -1, h: 33, radius: 6.5 } as const;
/** Arteries from the heart to the roof. */
const ARTERY_COUNT = 5;

/** The rib at the mouth: where it stands on the route, how far past the water edge it grows from, and its shape, m. */
export const HEART_RIB = { s: 26, outside: 4.5, foot: -4, straight: 18, curl: 14, tip: 13, radius: 1.5 } as const;
/**
 * The lamp row: four lamps a pitch apart (the registered pattern's own period) along the right edge of the ledge, their middles
 * `h` m over its water and as near the water's edge as stands outside every channel: HEART_LAMP_OUTSIDE m past it, or a step
 * farther (HEART_LAMP_OUTSIDE_STEP, up to HEART_LAMP_OUTSIDE_MAX) where the Pearl's lane or the belly's takes the place.
 */
export const HEART_LAMP_COUNT = 4;
export const HEART_LAMP_PITCH_M = SYN_PATTERNS.lampRow.periodM;
export const HEART_LAMP_S0 = 3;
export const HEART_LAMP_OUTSIDE = 1.8;
export const HEART_LAMP_OUTSIDE_STEP = 0.6;
export const HEART_LAMP_OUTSIDE_MAX = 4.2;
export const HEART_LAMP_H = 3;
export const HEART_LAMP_R = 0.7;
/** What an unlit lamp glows at, and a lit one, as shares of a neon jewel's light (its ceiling is the accent class's). */
export const LAMP_EMBER = 0.16;
export const LAMP_LIT = 1;
/** Beats a lamp takes to come up (a slow ease: its onsets are 0.4 s apart, one per beat). */
export const LAMP_EASE_BEATS = 0.7;
/** The phrase beat from which a lamp may start to rise (the first one begins half an ease before the beat of the ramp's first step). */
const LAMP_RISE_FROM = 4.5;

/** The flank exit: three rows of hanging strands at these route distances, five strands a row across the lane at these offsets, m. */
export const HEART_FRINGE_S: readonly number[] = [148, 157, 166];
export const HEART_FRINGE_U: readonly number[] = [-8, -4, 0, 4, 8];
/** How low a strand hangs over the water, m (a metre and a half past the 24 m rule). */
export const HEART_FRINGE_H = 26.5;

// ───────────────────────────── 2. the lamp row follows the ramp ─────────────────────────────

/**
 * Brightness 0..1 of lamp `k` (0..3, first to last along the row) at phrase beat `b` (0..16, wrapped). The heart ramp climbs one
 * step on each of beats 5, 6, 7 and 8, stands up through beat 15 and falls over beats 0 to 2: the lamps come up in the same order,
 * lamp k half lit on the beat of step k and fully lit LAMP_EASE_BEATS later (the last one as the ramp reaches its peak, beat 8.3),
 * stay lit, and go out last-first, each over the same ease, between beats 0.1 and 2.0: before the ramp is down.
 * The TSL in lampMaterial is this function.
 */
export function heartLampLevel(phraseBeat: number, k: number): number {
  const b = wrap(phraseBeat, PHRASE_BEATS);
  if (b >= LAMP_RISE_FROM) return smoothstep(5 + k - LAMP_EASE_BEATS / 2, 5 + k + LAMP_EASE_BEATS / 2, b);
  const out = 0.1 + 0.4 * (HEART_LAMP_COUNT - 1 - k);
  return 1 - smoothstep(out, out + LAMP_EASE_BEATS, b);
}

function lampLevelNode(beat: Node, k: Node): Node {
  const rise = T.smoothstep(k.add(5 - LAMP_EASE_BEATS / 2), k.add(5 + LAMP_EASE_BEATS / 2), beat);
  const out = T.float(HEART_LAMP_COUNT - 1).sub(k).mul(0.4).add(0.1);
  const fall = T.smoothstep(out, out.add(LAMP_EASE_BEATS), beat).oneMinus();
  return T.select(beat.greaterThanEqual(LAMP_RISE_FROM), rise, fall);
}

function lampMaterial(shared: SynShared): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:heart:lamps');
  const a: Node = T.attribute('aLamp', 'vec2'); // lamp index 0..3, hue turns
  m.colorNode = T.Fn(() => {
    // the phrase beat of the song, 0..16 (fract is floor-based, so beats before the song starts wrap too)
    const beat = T.fract(trip.uSongBeat.mul(1 / PHRASE_BEATS)).mul(PHRASE_BEATS);
    const glow = T.mix(T.float(LAMP_EMBER), T.float(LAMP_LIT), lampLevelNode(beat, a.x));
    return T.vec4(neonNode(trip, a.y).mul(glow), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The lamps, one icosahedron each: `k` is a lamp's own number in the row (0..3), which is what keeps its beat if a neighbour is not stood. */
function lampGeometry(lamps: ReadonlyArray<{ k: number; at: Readonly<V3> }>, hue: number, detail: number): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(HEART_LAMP_R, detail > 0.6 ? 1 : 0);
  const bp = base.getAttribute('position');
  const pos = new Float32Array(bp.count * 3 * lamps.length);
  const tag = new Float32Array(bp.count * 2 * lamps.length);
  lamps.forEach(({ k, at }, n) => {
    for (let i = 0; i < bp.count; i++) {
      const o = (n * bp.count + i) * 3;
      pos[o] = bp.getX(i) + at[0];
      pos[o + 1] = bp.getY(i) + at[1];
      pos[o + 2] = bp.getZ(i) + at[2];
      tag[(n * bp.count + i) * 2] = k;
      tag[(n * bp.count + i) * 2 + 1] = hue;
    }
  });
  base.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aLamp', new THREE.BufferAttribute(tag, 2));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── 3. the walls that breathe ─────────────────────────────

/** Share of a full room this stretch has: 0 at the ends of the shell, 1 in the room itself. */
const roomShare = (s: number): number =>
  smoothstep(HEART_SHELL_S[0], HEART_SHELL_S[0] + 26, s) * (1 - smoothstep(128, 172, s));

/** Crown of the ceiling over the water at route distance s, m. */
export const heartCrown = (s: number): number => lerp(33, 50, roomShare(s));

/** The cross-section along the room: a tall round ventricle in the middle, narrowing at the mouth and into the flank. */
export function heartProfile(s: number): Partial<RoomProfile> {
  const room = roomShare(s);
  return { crownH: heartCrown(s), wallGap: lerp(2.6, 3.4, room), squareness: lerp(2.6, 2.1, room), spring: 0.55 };
}

/** The walls and ribs move only inside the shell, fading in over 18 m at each end of it. */
function envelope(s: number): number {
  return smoothstep(HEART_SHELL_S[0], HEART_SHELL_S[0] + 18, s) * (1 - smoothstep(HEART_SHELL_S[1] - 18, HEART_SHELL_S[1], s));
}

/**
 * How much of the wall at route distance `s` and lateral offset `du` (m, + right) is the Pearl's doorway window, 0..1: the
 * right-hand wall along PEARL_DOOR_S, faded over a few metres at each end and toward the middle of the room.
 */
export function pearlWindowShare(s: number, du: number, halfWidth: number): number {
  const along = smoothstep(PEARL_DOOR_S[0] - 8, PEARL_DOOR_S[0] + 4, s) * (1 - smoothstep(PEARL_DOOR_S[1] - 4, PEARL_DOOR_S[1] + 8, s));
  return along * smoothstep(0.1 * halfWidth, 0.7 * halfWidth, du);
}

/** A wall vertex never comes nearer to the water's edge than this when it moves, m (the water ribbon's skirt lies in that gap). */
export const HEART_EDGE_KEEP_M = 2;
/** The least a vertex over the water keeps over it when it moves, m (the rule is 24 m; the arch's own vertices stand 25 m up at rest). */
export const HEART_CEILING_KEEP_M = 24.5;
/** The kit's neon ribs stand this far in front of the wall (interiors/kit RIB_INSET_M) and hug it. */
export const HEART_RIB_INSET_M = 1.1;

/**
 * The move, at full beat swell, of a wall or arch vertex `p` of the shell at route distance `s`, written to `out`. `q` is the
 * route's sample at `s` (u = 0). The vertex goes toward the middle of the room by up to HEART_PUSH_M, weighted
 *   - 0 at the water's foot, up to 1 from 14 m over it,
 *   - 0 in the Pearl's window (pearlWindowShare), and 0 where the roof is low (crown under 36 m: the mouth and the flank, where a
 *     wall vertex and an arch vertex are close enough to the water's edge for a move to tilt a face into the 24 m of air over it),
 *   - fading to nothing over 18 m at both ends of the shell,
 * and then scaled back as far as it takes that the vertex it ends at is no lower over the water than HEART_CEILING_KEEP_M (or than
 * it was) when it ends over the channel, and no nearer than HEART_EDGE_KEEP_M to the water's edge (or than it was) when it ends beside it.
 *
 * `inset` is for a vertex of a rib: it hugs a wall `inset` m behind it, so it takes the move of the wall behind it and keeps
 * `inset` m less from the edge: the rib and its wall move together instead of the wall passing through the rib.
 */
export function heartPush(q: Readonly<TrackSample>, p: Readonly<V3>, s: number, out: V3, inset = 0): V3 {
  const hw = q.halfWidth;
  const du = (p[0] - q.cx) * q.rx + (p[2] - q.cz) * q.rz;
  const dh = p[1] - q.cy;
  // the wall behind a rib: the same cross-section, `inset` m out along the line from the middle of the room
  let wu = du;
  let wh = dh;
  const mid = 0.45 * heartCrown(s);
  if (inset > 0) {
    // the kit puts a rib `inset` m in front of its wall toward the middle of the section: -2.6 m (the foot) to the crown, at 0.45
    const ou = du;
    const oh = dh - (-2.6 + 0.45 * (heartCrown(s) + 2.6));
    const ol = Math.hypot(ou, oh) || 1;
    wu += (ou / ol) * inset;
    wh += (oh / ol) * inset;
  }
  const over = (u: number, h: number): number => h - clamp(u, -hw, hw) * q.bankTan;
  let toU = -wu;
  let toH = mid - wh;
  const len = Math.hypot(toU, toH) || 1;
  toU /= len;
  toH /= len;
  const weight = smoothstep(2, 14, over(wu, wh)) * envelope(s) * smoothstep(36, 46, heartCrown(s)) * (1 - pearlWindowShare(s, wu, hw));
  const full = HEART_PUSH_M * weight;
  // scale it back until the vertex it ends at keeps its clearances
  const keep = HEART_EDGE_KEEP_M - inset;
  const over0 = over(du, dh);
  const edge0 = Math.abs(du) - hw;
  let k = 1;
  for (; k > 0; k -= 0.1) {
    const u = du + toU * full * k;
    const h = dh + toH * full * k;
    const ok = Math.abs(u) <= hw + 0.2
      ? over(u, h) >= Math.min(HEART_CEILING_KEEP_M, over0) - 1e-6
      : Math.abs(u) - hw >= Math.min(keep, edge0) - 1e-6;
    if (ok) break;
  }
  const m = full * Math.max(0, k);
  out[0] = q.rx * toU * m;
  out[1] = toH * m;
  out[2] = q.rz * toU * m;
  return out;
}

/** Writes `aPush` (the move at full swell) and, for the shell, `aFake` (the nacre window), for every vertex of `geometry`. */
function addMotion(
  ctx: BuildContext, geometry: THREE.BufferGeometry, branch: number, sOf: (i: number) => number, withFake: boolean, inset = 0,
): void {
  const pos = geometry.getAttribute('position');
  const push = new Float32Array(pos.count * 3);
  const fake = withFake ? new Float32Array(pos.count) : null;
  const q = createTrackSample();
  const p: V3 = [0, 0, 0];
  const out: V3 = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const s = sOf(i);
    ctx.spline.sampleAt(branch, s, 0, q);
    p[0] = pos.getX(i);
    p[1] = pos.getY(i);
    p[2] = pos.getZ(i);
    heartPush(q, p, s, out, inset);
    push[i * 3] = out[0];
    push[i * 3 + 1] = out[1];
    push[i * 3 + 2] = out[2];
    if (fake) fake[i] = pearlWindowShare(s, (p[0] - q.cx) * q.rx + (p[2] - q.cz) * q.rz, q.halfWidth);
  }
  geometry.setAttribute('aPush', new THREE.BufferAttribute(push, 3));
  if (fake) geometry.setAttribute('aFake', new THREE.BufferAttribute(fake, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  // a moved vertex stays inside this sphere
  geometry.boundingSphere!.radius += HEART_PUSH_M;
}

function addWalls(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const result = buildShell(ctx, shared, room, {
    name: 'wall', hue: HEART_HUE, s0: HEART_SHELL_S[0], s1: HEART_SHELL_S[1], step: hallStep(ctx), profile: heartProfile,
    pattern: 'truchet', accent: 'phyllotaxis',
  });
  const shell = result.meshes.find((mesh) => mesh.name === `syn:room:${room.key}:wall`);
  if (shell) {
    const aShell = shell.geometry.getAttribute('aShell');
    addMotion(ctx, shell.geometry, room.branch, (i) => aShell.getY(i), true);
    shell.material = shared.own(roomPaintMaterial(shared, courseMotion(ctx, shared), {
      name: 'syn:room:heart:wall', pattern: 'truchet', accent: 'phyllotaxis', bandM: SYN_PATTERNS.heartWall.periodM, moves: true,
      nacre: 'attribute',
    }));
  }
  // the ribs hug the wall, so they go in and out with it
  const ribs = result.meshes.find((mesh) => mesh.name === `syn:room:${room.key}:wall:ribs`);
  if (ribs) {
    const aNeon = ribs.geometry.getAttribute('aNeon');
    addMotion(ctx, ribs.geometry, room.branch, (i) => aNeon.getX(i), false, HEART_RIB_INSET_M);
    ribs.material = shared.own(neonTubeMaterial(shared, 'syn:room:heart:ribs', true));
  }
}

// ───────────────────────────── 4. the rib and the lamp row ─────────────────────────────

/** A crook in the plane across the route, as [u, h] points: up the wall, a quarter circle over, then a drooping tip. */
function crookPoints(
  outside: number, foot: number, straight: number, curl: number, tip: number,
): { uh: Array<[number, number]>; taper: number[] } {
  const uh: Array<[number, number]> = [];
  const risers = Math.max(2, Math.ceil((straight - foot) / 2.5));
  for (let i = 0; i <= risers; i++) uh.push([outside, foot + ((straight - foot) * i) / risers]);
  const arcs = 10;
  for (let i = 1; i <= arcs; i++) {
    const a = (i / arcs) * (Math.PI / 2);
    uh.push([outside - curl + curl * Math.cos(a), straight + curl * Math.sin(a)]);
  }
  const tips = Math.max(2, Math.ceil(tip / 2.5));
  for (let i = 1; i <= tips; i++) {
    const t = i / tips;
    uh.push([outside - curl - tip * t, straight + curl - 3 * t * t]);
  }
  const taper = uh.map((_, i) => 1 - 0.85 * Math.pow(i / (uh.length - 1), 1.1));
  return { uh, taper };
}

interface CrookShape { outside: number; foot: number; straight: number; curl: number; tip: number; radius: number }

/** Adds a crook rib standing at route distance `s`, `outside` m past the right water edge, trimmed where it would touch a channel. */
function addCrook(
  ctx: BuildContext, shared: SynShared, tubes: NeonTubes, branch: number, s: number, shape: CrookShape, hue: number,
): void {
  const f = {} as TrackFrame;
  ctx.frame(branch, s, 0, 0, f);
  const { uh, taper } = crookPoints(f.halfWidth + shape.outside, shape.foot, shape.straight, shape.curl, shape.tip);
  const path: V3[] = uh.map(([u, h]) => {
    ctx.frame(branch, s, u, h, f);
    return [f.x, f.y, f.z];
  });
  const radii = taper.map((t) => shape.radius * t + 0.2);
  const n = clearPrefix(shared, path, radii);
  if (n >= 3) tubes.add(path.slice(0, n), radii.slice(0, n), hue, s);
}

/** The lamps' places on the route, in lamp order: [s, metres past the right water edge, height over the water], s 16 m apart. */
export function heartLampPlaces(): Array<[s: number, outside: number, h: number]> {
  return Array.from({ length: HEART_LAMP_COUNT }, (_, k): [number, number, number] => [
    HEART_LAMP_S0 + k * HEART_LAMP_PITCH_M, HEART_LAMP_OUTSIDE, HEART_LAMP_H,
  ]);
}

function addMouth(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const f = {} as TrackFrame;
  const tubes = new NeonTubes();
  addCrook(ctx, shared, tubes, room.branch, HEART_RIB.s, HEART_RIB, HEART_HUE);

  // the lamp row: a post from under the water to each lamp, along the right edge of the ledge
  const stood: Array<{ k: number; at: V3 }> = [];
  heartLampPlaces().forEach(([s, nearest, h], k) => {
    ctx.frame(room.branch, s, 0, 0, f);
    const edge = f.halfWidth;
    // the nearest place to the edge that is outside every channel (the Pearl's lane takes the edge from s 50 on)
    for (let outside = nearest; outside <= HEART_LAMP_OUTSIDE_MAX + 1e-9; outside += HEART_LAMP_OUTSIDE_STEP) {
      ctx.frame(room.branch, s, edge + outside, h, f);
      const lamp: V3 = [f.x, f.y, f.z];
      if (clearPrefix(shared, [lamp], [HEART_LAMP_R], 0.2) !== 1) continue;
      stood.push({ k, at: lamp });
      ctx.frame(room.branch, s, edge + outside, -2.5, f);
      tubes.add([[f.x, f.y, f.z], [lamp[0], lamp[1] - HEART_LAMP_R * 0.6, lamp[2]]], [0.3, 0.2], HEART_HUE, s);
      break;
    }
  });
  const geometry = tubes.build();
  if (geometry) {
    shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(neonTubeMaterial(shared, 'syn:room:heart:rib'))), 'syn:room:heart:rib');
  }
  if (stood.length > 0) {
    const lamps = lampGeometry(stood, HEART_HUE, ctx.q.detail);
    shared.addMesh(ctx, new THREE.Mesh(lamps, shared.own(lampMaterial(shared))), 'syn:room:heart:lamps');
  }
}

// ───────────────────────────── 5. the heart ─────────────────────────────

/**
 * A lumpy heart around `c` (world), `radius` m: a sphere with a cleft between two lobes at the top, a taper to a point at the
 * bottom and a few slow lumps. `right` and `fwd` are the horizontal unit axes it is built in. Attribute `aHeart` =
 * [unit direction x, y, z of the vertex before shaping, hue turns].
 */
function heartGeometry(
  c: Readonly<V3>, right: readonly [number, number], fwd: readonly [number, number], radius: number, hue: number, detail: number,
): THREE.BufferGeometry {
  const rings = Math.max(14, Math.round(28 * detail));
  const segs = Math.max(20, Math.round(40 * detail));
  const pos: number[] = [];
  const dir: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const th = (i / rings) * Math.PI;
    for (let j = 0; j < segs; j++) {
      const ph = (j / segs) * Math.PI * 2;
      const ux = Math.sin(th) * Math.cos(ph);
      const uy = Math.cos(th);
      const uz = Math.sin(th) * Math.sin(ph);
      const lump = 1 + 0.045 * Math.sin(5 * th) * Math.sin(4 * ph + 1);
      const y0 = uy - 0.24 * Math.exp(-Math.pow(ux / 0.34, 2)) * smoothstep(0.05, 0.85, uy);
      const taper = 1 - 0.55 * smoothstep(0.1, -1, y0);
      const x = ux * 1.18 * taper * lump;
      const z = uz * 0.86 * taper * lump;
      const y = y0 * lump;
      pos.push(
        c[0] + (right[0] * x + fwd[0] * z) * radius, c[1] + y * radius, c[2] + (right[1] * x + fwd[1] * z) * radius,
      );
      dir.push(ux, uy, uz, hue);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      const a = i * segs + j;
      const b = i * segs + j1;
      const cc = (i + 1) * segs + j;
      const d = (i + 1) * segs + j1;
      index.push(a, cc, b, b, cc, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aHeart', new THREE.Float32BufferAttribute(dir, 4));
  g.setIndex(new THREE.BufferAttribute(pos.length / 3 < 65536 ? Uint16Array.from(index) : Uint32Array.from(index), 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.boundingSphere!.radius *= 1 + HEART_BODY_SWELL + 0.02;
  return g;
}

function heartMaterial(shared: SynShared, centre: Readonly<V3>): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:heart:muscle');
  const a: Node = T.attribute('aHeart', 'vec4');
  // it swells about its own middle on every beat: size, not light
  const middle = T.vec3(centre[0], centre[1], centre[2]);
  m.positionNode = middle.add(T.positionLocal.sub(middle).mul(courseBeat(trip).mul(HEART_BODY_SWELL).add(1)));
  m.colorNode = T.Fn(() => {
    const toEye = T.normalize(T.positionView.negate());
    const rim = T.pow(T.float(1).sub(T.abs(T.dot(T.normalView, toEye))), 2).toVar();
    // veins: thin slow lines wandering over the surface (in the heart's own frame, 13 m across)
    const wander = a.x.mul(13).add(a.y.mul(7)).add(T.sin(a.z.mul(9)).mul(1.3));
    const vein = T.smoothstep(0.78, 0.97, T.sin(wander).mul(0.5).add(0.5));
    const jewel = neonNode(trip, a.w);
    return T.vec4(jewel.mul(rim.mul(0.3).add(0.35).add(vein.mul(0.35))), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function addHeart(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const f = {} as TrackFrame;
  ctx.frame(room.branch, HEART_BODY.s, HEART_BODY.u, HEART_BODY.h, f);
  const centre: V3 = [f.x, f.y, f.z];
  const rh = Math.hypot(f.rx, f.rz) || 1;
  const th = Math.hypot(f.tx, f.tz) || 1;
  const right: [number, number] = [f.rx / rh, f.rz / rh];
  const fwd: [number, number] = [f.tx / th, f.tz / th];
  const body = heartGeometry(centre, right, fwd, HEART_BODY.radius, HEART_HUE, ctx.q.detail);
  shared.addMesh(ctx, new THREE.Mesh(body, shared.own(heartMaterial(shared, centre))), 'syn:room:heart:muscle');
  // the heart lights its own room: a steady crimson glow (the light pool lights the nearest few)
  ctx.lights.add({ x: centre[0], y: centre[1], z: centre[2], color: SYN.red, intensity: 2400, distance: 100 });

  // five arteries from the upper lobes to the roof, bowed sideways, ending a hand's width past the shell
  const tubes = new NeonTubes();
  for (let k = 0; k < ARTERY_COUNT; k++) {
    const a = (k / ARTERY_COUNT) * Math.PI * 2 + 0.4;
    const root: V3 = [
      centre[0] + (right[0] * Math.cos(a) * 0.5 + fwd[0] * Math.sin(a) * 0.35) * HEART_BODY.radius * 0.95,
      centre[1] + 0.85 * HEART_BODY.radius,
      centre[2] + (right[1] * Math.cos(a) * 0.5 + fwd[1] * Math.sin(a) * 0.35) * HEART_BODY.radius * 0.95,
    ];
    const sEnd = HEART_BODY.s + 9 * (k - (ARTERY_COUNT - 1) / 2);
    const uEnd = 6 * Math.sin(k * 1.7 + 0.3);
    ctx.frame(room.branch, sEnd, uEnd, heartCrown(sEnd) + 0.4, f);
    const end: V3 = [f.x, f.y, f.z];
    const bow = 3 * Math.cos(k * 2.3);
    const path: V3[] = [];
    const steps = 9;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lateral = Math.sin(Math.PI * t) * bow;
      path.push([
        lerp(root[0], end[0], t) + right[0] * lateral, lerp(root[1], end[1], t), lerp(root[2], end[2], t) + right[1] * lateral,
      ]);
    }
    const radii = path.map((_, i) => lerp(0.55, 0.32, i / steps));
    tubes.add(path, radii, HEART_HUE + 0.04 * k, HEART_BODY.s);
  }
  const geometry = tubes.build();
  if (geometry) {
    shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(neonTubeMaterial(shared, 'syn:room:heart:arteries'))), 'syn:room:heart:arteries');
  }
}

// ───────────────────────────── 6. the flank exit ─────────────────────────────

/** Height of the shell's roof over the water at route distance `s`, `u` m from the middle of the lane (the arch of the kit's section), m. */
export function heartRoofAt(spline: BuildContext['spline'], branch: number, s: number, u: number): number {
  const q = createTrackSample();
  spline.sampleAt(branch, s, 0, q);
  const section = roomSection(q.halfWidth, q.bankTan, { ...ROOM_PROFILE, ...heartProfile(s) }, 16);
  // the right-hand half runs from the crown (u about 0) over the arch to the wall: u grows along it
  const arch = section.right;
  const x = Math.abs(u);
  for (let i = 0; i + 1 < arch.length; i++) {
    const a = arch[i]!;
    const b = arch[i + 1]!;
    if (b.u < a.u) break;
    if (x >= a.u && x <= b.u) return a.h + ((b.h - a.h) * (x - a.u)) / Math.max(1e-6, b.u - a.u);
  }
  return arch[0]!.h;
}

function addExit(ctx: BuildContext, shared: SynShared, room: RoomInfo): void {
  const tubes = new NeonTubes();
  const f = {} as TrackFrame;
  HEART_FRINGE_S.forEach((s, row) => {
    for (const across of HEART_FRINGE_U) {
      const u = across + (row % 2 === 0 ? 0 : 2);
      // a strand starts just under the roof and hangs, swaying a little, to HEART_FRINGE_H over the water
      const top = heartRoofAt(ctx.spline, room.branch, s, u) - 0.2;
      const path: V3[] = [];
      for (const [t, sway] of [[0, 0], [0.5, 0.5], [1, 0]] as const) {
        ctx.frame(room.branch, s + sway * Math.sin(across), u + sway, lerp(top, HEART_FRINGE_H, t), f);
        path.push([f.x, f.y, f.z]);
      }
      tubes.add(path, [0.5, 0.3, 0.12], HEART_EXIT_HUE, s);
    }
  });
  const geometry = tubes.build();
  if (geometry) {
    shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(neonTubeMaterial(shared, 'syn:room:heart:exit'))), 'syn:room:heart:exit');
  }
}

// ───────────────────────────── 7. the room ─────────────────────────────

export const buildHeartInterior: InteriorBuilder = (ctx, shared, room) => {
  addWalls(ctx, shared, room);
  addMouth(ctx, shared, room);
  addHeart(ctx, shared, room);
  addExit(ctx, shared, room);
  roomLights(ctx, room, 3, SYN.red);
};
