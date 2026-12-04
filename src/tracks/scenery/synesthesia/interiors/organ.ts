/**
 * SECRET H, THE ORGAN PIPES: the room (part 19).
 *
 * Branch 8 ('organ-pipes'), about 358 m, half width 10, water y 4-49. It exists only after The Drop (catastrophe 'the-drop', lap 2 and
 * 3): its water is not drawn before (WaterSystem.setRouteSource), the physics ignores it, and nothing of its room is on screen before
 * either (interiors/index.ts hides every mesh this builder adds until the catastrophe has landed, except the organ itself). The
 * doorway is s 2950-3000 on the LEFT (east) of the nave, entered from the fallen-pipe ramp (layout ramp 3, s 2922 u -15): vault to a
 * ledge 6-8 m up, into the broken pipe, then up over the Bell Tower to y 49 and a plunge down the pipe into the tomb corridor (main
 * s 3660-3760).
 *
 * THE STORY. The organ of the nave stands east of it, a bank of great brass pipes, from the first lap. It is the wind trunk of that
 * organ that is the route: when The Drop lands it shatters the case, and the trunk, which runs over the Bell Tower and down into the
 * crypt's bellows, is open. A boat that saw the pipes stand on lap 1 sees them burst on lap 2, and the way in unfurl.
 *
 * WHAT IS BUILT (all of it world geometry; nothing is a screen effect, an overlay or a filter)
 *  - THE ORGAN (alwaysVisible, `syn:room:organ:facade`). Three ranks of pipes standing in the sea north-east of the splash point,
 *    arranged in towers and flats, tops 44-106 m: the only part of the room that is drawn before The Drop. planOrgan() finds their
 *    places in the free columns of the course (never in a channel's volume, never under the speaker cones), so it follows the layout.
 *    Neighbouring pipes differ in hue, not in brightness (the monolith rule, SYN_PATTERNS.monolithFaces), their collars are thin
 *    bright rings (monolithCaps) and the glowing mouth of each is a tiny emitter (lampRow).
 *  - THE SHATTER (the same mesh, in the vertex shader; the CPU twin is pipePoint). The shockwave of The Drop (the layout's own wave,
 *    28 m/s) reaches each pipe after distance / speed seconds and breaks it at a jagged line: the stump stays, the upper part turns
 *    about the break (a smooth fall of 2-3 s) and either hangs from it as a bent flute (mode 1) or falls away into the sea (mode 2).
 *    The clock is `world.time - impactAt` of the catastrophe (late joiners and a reconnect see the end state at once). Every
 *    pipe's swept volume is checked against the channels at build time: a pipe whose fall would reach one is not built.
 *  - THE SHARDS (`syn:room:organ:shards`). Brass splinters flung out of every break ring, tumbling and falling under gravity,
 *    shrinking to nothing as they reach the sea. Also in the shader (shardCentre is the CPU twin); every flight is checked.
 *  - THE BROKEN PIPE. Where the route leaves the nave's wall, the trunk starts at a ragged fracture: a ring of fangs that point back
 *    at the nave, with the lotus sigil (petal 7: eight of ten lit) hanging over it and stray notes (`...:notes`) drifting along the
 *    main's water into it (the clue language, design 5.1).
 *  - THE TRUNK (`syn:room:organ:trunk`). The kit's ribbed shell: a tube from the fracture to where the route meets the corridor's
 *    water; over the Bell Tower its left half is open (the viaduct), so the tower's glass and the park lie below; the plunge is the
 *    last, steepest stretch. Painted in alternating 64 m bands (SYN_PATTERNS.pipeBands) of brass cymatics and green-patina tunnel.
 *    The lit rims along both water edges, the neon ribs every 64 m, the fangs and the sigil are one more mesh (`...:neon`, NEON_KIND).
 *    Five meshes in all (the organ, its shards, the trunk, the neon, the notes): five draws once the drop has landed, one before.
 *  - THE UNFURL. At the impact the trunk, its rims and ribs, the teeth and the sigil start collapsed onto the route's centre line
 *    and open out along it behind a front that runs at 110 m/s from the mouth (a vertex move; no discard, no alpha), so the pipe
 *    appears as the shock passes, and long before a boat can have reached the far end of it.
 *
 * CONTRACT with interiors/index.ts: export `buildOrganInterior` with this signature, and keep the name. Everything it adds to ctx.root
 * is culled by distance as one room; a mesh with userData.alwaysVisible (the organ) is left out of the gate. The rules of the
 * fairness contract hold: every ceiling 24 m or more over its water, the room at least as bright as the river, no strobe, no
 * overlay, no text, and nothing solid in any channel below 24 m: the organ, every fallen part and every shard are checked.
 * Everything that moves is a function of one clock (`clock`, seconds since the impact) and never of the frame rate.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { clamp, lerp, smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import { planDropCones } from '../dropSet';
import {
  CLEAR_H, SYN, SYN_PATTERNS, additiveMaterial, courseMotion, depthHaze, distanceFade, neonNode, opaqueMaterial, type SynShared,
  type V3,
} from '../synKit';
import {
  ROOM_FLOOR_SHARE, ROOM_PROFILE, buildRails, buildRims, buildShell, roomLights, roomSection, type InteriorBuilder, type RoomInfo, type RoomProfile,
} from './kit';

const TAU = Math.PI * 2;

// ───────────────────────────── 1. numbers ─────────────────────────────

/** Hue of the trunk and the pipes, palette turns on the jewel wheel (0.8 is gold: brass). */
export const ORGAN_HUE = 0.8;
/** The accent bands of the trunk are this far round the wheel from the brass: the green of a patina. */
export const ORGAN_PATINA_TURNS = 0.75;
/** The unlit petals of the sigil: turquoise. */
const SIGIL_DIM_HUE = 0.5;
/** Brass of the pipes spreads over this much of the hue wheel in all (half of it either side), turns: neighbours differ in hue, never in brightness. */
export const ORGAN_PIPE_HUE_SPREAD = 0.06;
/** The bottom of every pipe, m: on the seabed under the sea (terrainStyle SYN_SEABED_Y), so none floats and no open end shows. */
export const ORGAN_BASE_Y = -14;
/** The shockwave speed used when the layout's catastrophe carries no wave, m/s. */
export const ORGAN_WAVE_FALLBACK_MPS = 28;
/** Gravity of the falling parts, m/s2. */
export const ORGAN_GRAVITY = 9.8;
/** The most a falling piece may drop below its hinge, m: well under the sea, where it rests out of sight. */
export const ORGAN_SINK_MAX_M = 120;
/** Angle of the upper part of a pipe at rest after the fall: a hanging flute turns this far (22 degrees under the level); a falling one turns the second, then drops. */
export const ORGAN_DROOP_RAD = 1.95;
export const ORGAN_SINK_RAD = 1.45;
/** Segments round a pipe. */
export const PIPE_SIDES = 12;
/** Distances from the splash point tried for the middle of the organ, m, and the step of the bearings, degrees. */
const SITE_DISTANCES: readonly number[] = [78, 84, 90, 96, 102, 110, 118, 126, 134, 144];
const SITE_BEARING_STEP_DEG = 7;
/** The organ keeps this far (m) from the nave's edge in the main's own frame (the monoliths stand within 30 m of it). */
export const ORGAN_MIN_LATERAL_M = 36;
/** Room around a pipe's column and along its fall that no channel may enter, m. */
export const ORGAN_MARGIN_M = 3;
/** An organ is built only where at least this many of its pipe sites are free. */
export const ORGAN_MIN_PIPES = 18;
/** Width of the organ along its axis, m, and its ranks. */
const ORGAN_HALF_WIDTH_M = 58;
const RANK_DEPTH_M = 8.5;
const RANK_RISE_M = 7;
const RANKS = 3;
/** The three towers of the case: [position along the axis -1..1, top y of the tallest pipe there, m]. */
const TOWERS: ReadonlyArray<readonly [number, number]> = [[-0.62, 76], [0, 92], [0.62, 76]];
/** The flats between and beside the towers never stand lower than this, and fall away this many metres per unit of axis. */
const FLAT_MIN_TOP_Y = 44;
const FLAT_SLOPE = 125;
/** Radius of a pipe from its top: 1.6 m up to 4.8 m. */
const pipeRadius = (top: number): number => clamp(1.6 + (top - 30) * 0.05, 1.6, 4.8);
/** Height of the collar ring at the top of a pipe, m, and how much wider than the body it stands. */
const COLLAR_H = 1.2;
const COLLAR_GROW = 1.14;
/** The mouth: width in radians of the pipe's circumference and its height, as a share of the radius. */
const MOUTH_ARC = 0.9;
const MOUTH_H = 0.5;

/** The shards: per pipe at 'ultra' density, and their speeds, m/s. */
export const ORGAN_SHARDS_PER_PIPE = 10;
const SHARD_SPEED_OUT: readonly [number, number] = [4, 14];
const SHARD_SPEED_UP: readonly [number, number] = [2, 11];
const SHARD_SIZE_M: readonly [number, number] = [0.7, 1.9];
/** A shard shrinks to nothing between these heights, m (the sea is at 0). */
export const ORGAN_SHARD_SINK_Y: readonly [number, number] = [-6, 6];
/** The longest a shard flies when its path is checked, s. */
export const ORGAN_SHARD_CHECK_S = 9;

/** The unfurl: where the front starts on the route, m, how fast it runs, m/s, and the length over which a vertex opens, m. */
export const ORGAN_REVEAL_FROM_S = 0;
export const ORGAN_REVEAL_MPS = 125;
export const ORGAN_REVEAL_FEATHER_M = 14;
/** The centre line the unfurling parts collapse onto: this far over the route's water, m. */
const REVEAL_CENTRE_H = 12;

/** The trunk's cross-section: crown over the water at the fracture and in the tube, m; the wall gap; the arch's squareness; the funnel's length. */
export const ORGAN_TRUNK = { crownH: 36, mouthCrownH: 29, wallGap: 3.2, squareness: 2, spring: 0.5, rampM: 26 } as const;
/** The viaduct over the Bell Tower: route metres before and after the apex that have no left wall. */
const VIADUCT_BEFORE_M = 36;
const VIADUCT_AFTER_M = 40;
/** Fangs of the fracture: their length range and half base, m. */
const TEETH_LENGTH_M: readonly [number, number] = [3, 8];
const TEETH_HALF_BASE_M = 1.15;
/** The lotus sigil over the fracture: radius, m, and its petals (the counter lotus has ten). */
export const ORGAN_SIGIL_RADIUS_M = 4.4;
export const ORGAN_SIGIL_PETALS = 10;
/** The stray notes: how far before the doorway they start, m of the main, their speed, m/s and size, m. */
export const ORGAN_NOTE_LEAD_M = 140;
export const ORGAN_NOTE_SPEED_MPS = 9;
const NOTE_SIZE_M = 0.34;
/** Length of one band of the paint: the registered pattern's own period. */
const BAND_M = SYN_PATTERNS.pipeBands.periodM;
/** Metres per tile of the shell paint, and of one band up a pipe. */
const TILE_M = 15;
const PIPE_BAND_M = 9;
/** Brightness difference between neighbouring bands of a pipe: under the contrast the registered monolith faces may have (the same rule, a pipe is a monolith). */
export const ORGAN_BAND_LEVEL_SWING = SYN_PATTERNS.monolithFaces.contrast * 0.84;

/** Petals lit on the sigil of a route whose petal on the counter lotus is `petal` (0..9): that many + 1 of the ten. */
export const organSigilLit = (petal: number): number => clamp(Math.round(petal) + 1, 1, ORGAN_SIGIL_PETALS);

// ───────────────────────────── 2. the facts of the route ─────────────────────────────

export interface OrganFacts {
  readonly length: number;
  /** Where the trunk starts: the route's centre line is first beyond the nave's wall (its ragged end), route m. */
  readonly shellS0: number;
  /** Where it ends: the route's footprint reaches the corridor's water, route m. */
  readonly shellS1: number;
  /** Route distance of the apex over the Bell Tower, and the stretch with no left wall. */
  readonly apexS: number;
  readonly viaduct: readonly [s0: number, s1: number];
  /** The shock: the catastrophe's index in the layout (-1: none), its splash point and the speed of its first wave, m/s. */
  readonly catastrophe: number;
  readonly drop: { readonly x: number; readonly y: number; readonly z: number };
  readonly waveMps: number;
}

/** Lateral offset (m, + right) of world point (x, y, z) in the main loop's frame at the main node nearest it, and that node's half width. */
export function mainLateral(ctx: BuildContext, x: number, y: number, z: number): { u: number; hw: number } {
  const nodes = ctx.spline.samples(0);
  let best = Infinity;
  let at = nodes[0]!;
  for (const n of nodes) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2 + ((n.y - y) * 3) ** 2;
    if (d < best) { best = d; at = n; }
  }
  return { u: (x - at.x) * at.rx + (z - at.z) * at.rz, hw: at.w };
}

export function organFacts(ctx: BuildContext, room: Pick<RoomInfo, 'branch' | 'length' | 'catastrophe'>): OrganFacts {
  const q = createTrackSample();
  const lateral = (s: number): { u: number; hw: number } => {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    return mainLateral(ctx, q.cx, q.cy, q.cz);
  };
  let shellS0 = 4;
  for (let s = 4; s < room.length; s += 2) {
    const l = lateral(s);
    if (Math.abs(l.u) >= l.hw + 1) { shellS0 = s; break; }
  }
  let shellS1 = room.length - 40;
  for (let s = room.length - 4; s > shellS0 + 40; s -= 2) {
    const l = lateral(s);
    if (Math.abs(l.u) >= l.hw + 1.5) { shellS1 = s; break; }
  }
  let apexS = room.length * 0.35;
  let apexY = -Infinity;
  for (let s = 0; s < room.length; s += 2) {
    ctx.spline.sampleAt(room.branch, s, 0, q);
    if (q.cy > apexY) { apexY = q.cy; apexS = s; }
  }
  const catastrophe = room.catastrophe === null ? -1 : ctx.layout.catastrophes.findIndex((c) => c.id === room.catastrophe);
  const cat = catastrophe >= 0 ? ctx.layout.catastrophes[catastrophe]! : null;
  const first = ctx.spline.samples(room.branch)[0]!;
  const drop = cat ? { x: cat.x, y: cat.y, z: cat.z } : { x: first.x, y: first.y, z: first.z };
  const wave = cat?.waves.find((w) => w.speed > 0);
  return {
    length: room.length, shellS0, shellS1, apexS,
    viaduct: [Math.max(shellS0 + 8, apexS - VIADUCT_BEFORE_M), Math.min(shellS1 - 40, Math.max(apexS + VIADUCT_AFTER_M, shellS0 + 56))],
    catastrophe, drop, waveMps: wave ? wave.speed : ORGAN_WAVE_FALLBACK_MPS,
  };
}

// ───────────────────────────── 3. the shatter, on the CPU (the shader's twin) ─────────────────────────────

/** One pipe of the organ. */
export interface OrganPipe {
  readonly index: number;
  readonly rank: number;
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly baseY: number;
  readonly topY: number;
  /** Mean height of the break, m; the jagged edge is `teeth` (m, per segment) about it. */
  readonly breakY: number;
  readonly teeth: readonly number[];
  readonly hue: number;
  /** Seconds after the impact at which the shock reaches it and the break begins. */
  readonly tBreak: number;
  /** The way the upper part turns (unit, horizontal) and how long the turn takes, s. */
  readonly dirX: number;
  readonly dirZ: number;
  readonly fallS: number;
  /** 1: hangs from the break (a bent flute). 2: falls away into the sea. */
  readonly mode: 1 | 2;
  /** The way the mouth faces (unit, horizontal). */
  readonly faceX: number;
  readonly faceZ: number;
  /** Height of the bottom of the mouth over the sea, m. */
  readonly mouthY: number;
}

/** Angle (rad) of the upper part of `p` at `t` s after the impact. 0 before it breaks; smooth in and out. */
export function pipeAngle(p: Pick<OrganPipe, 'tBreak' | 'fallS' | 'mode'>, t: number): number {
  const u = clamp((t - p.tBreak) / p.fallS, 0, 1);
  return (p.mode === 1 ? ORGAN_DROOP_RAD : ORGAN_SINK_RAD) * u * u * (3 - 2 * u);
}

/** Metres a falling piece has dropped below where it turned, at `t` s after the impact (0 for a hanging one). */
export function pipeSink(p: Pick<OrganPipe, 'tBreak' | 'fallS' | 'mode'>, t: number): number {
  if (p.mode !== 2) return 0;
  const late = Math.max(0, t - p.tBreak - p.fallS);
  return Math.min(0.5 * ORGAN_GRAVITY * late * late, ORGAN_SINK_MAX_M);
}

/** Where the point (x, y, z) of the UPPER part of pipe `p` (as built) is `t` s after the impact: the shader's move, written to `out`. */
export function pipePoint(p: OrganPipe, x: number, y: number, z: number, t: number, out: V3): V3 {
  const angle = pipeAngle(p, t);
  const vx = x - p.x;
  const vy = y - p.breakY;
  const vz = z - p.z;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // the axis k = (dirZ, 0, -dirX) turns the upright toward dir
  const kx = p.dirZ;
  const kz = -p.dirX;
  const kv = kx * vx + kz * vz;
  const sink = pipeSink(p, t);
  out[0] = p.x + vx * c + (-kz * vy) * s + kx * kv * (1 - c);
  out[1] = p.breakY + vy * c + (kz * vx - kx * vz) * s - sink;
  out[2] = p.z + vz * c + (kx * vy) * s + kz * kv * (1 - c);
  return out;
}

/** A splinter flung from a break ring. */
export interface OrganShard {
  readonly pipe: number;
  readonly c: V3;
  readonly v: V3;
  readonly axis: V3;
  readonly spin: number;
  readonly size: number;
  readonly tBreak: number;
  readonly hue: number;
  /** The three corners of the splinter, in its own frame (unit-ish). */
  readonly corners: readonly [V3, V3, V3];
}

const SCRATCH: V3 = [0, 0, 0];

/** Where the middle of a shard is `t` s after the impact (before its pipe breaks it is where it was: at the break). */
export function shardCentre(sh: Pick<OrganShard, 'c' | 'v' | 'tBreak'>, t: number, out: V3): V3 {
  const a = Math.max(0, t - sh.tBreak);
  out[0] = sh.c[0] + sh.v[0] * a;
  out[1] = sh.c[1] + sh.v[1] * a - 0.5 * ORGAN_GRAVITY * a * a;
  out[2] = sh.c[2] + sh.v[2] * a;
  return out;
}

/** The size a shard is drawn at: 0 before its pipe breaks, 1 high above the sea, shrinking to 0 as it falls into it. */
export function shardScale(sh: Pick<OrganShard, 'c' | 'v' | 'tBreak'>, t: number): number {
  if (t < sh.tBreak) return 0;
  return smoothstep(ORGAN_SHARD_SINK_Y[0], ORGAN_SHARD_SINK_Y[1], shardCentre(sh, t, SCRATCH)[1]);
}

// ───────────────────────────── 4. where the organ stands ─────────────────────────────

export interface OrganPlan {
  readonly facts: OrganFacts;
  /** The middle of the organ (the base of its tallest tower), and the unit vector along its front. */
  readonly centre: { readonly x: number; readonly z: number };
  readonly axis: { readonly x: number; readonly z: number };
  readonly pipes: readonly OrganPipe[];
  readonly shards: readonly OrganShard[];
}

interface Slot { rank: number; a: number; top: number; r: number }

/** The pipes of the case in the organ's own frame (a along the front, rank behind it): tops by tower, radius by top. */
function caseSlots(): Slot[] {
  const slots: Slot[] = [];
  const topAt = (q: number, rank: number): number => {
    let h = FLAT_MIN_TOP_Y;
    for (const [at, top] of TOWERS) h = Math.max(h, top - FLAT_SLOPE * Math.abs(q - at));
    return h + rank * RANK_RISE_M;
  };
  for (let rank = 0; rank < RANKS; rank++) {
    let a = -ORGAN_HALF_WIDTH_M + (rank % 2 === 1 ? 3.5 : 0);
    while (a <= ORGAN_HALF_WIDTH_M) {
      const top = topAt(a / ORGAN_HALF_WIDTH_M, rank);
      const r = pipeRadius(top) * (rank === 0 ? 1 : 0.92);
      slots.push({ rank, a: a + r, top, r });
      a += 2 * r + 0.8;
    }
  }
  return slots;
}

/** Unit vector and distance (xz) from (x0, z0) to (x1, z1). */
const toward = (x0: number, z0: number, x1: number, z1: number): { x: number; z: number; d: number } => {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const d = Math.hypot(dx, dz) || 1;
  return { x: dx / d, z: dz / d, d };
};

/**
 * Plans the organ: the free place near the splash point with the most free pipe sites, the pipes (with their break, their fall and
 * their mouths), and the shards of their break rings. Build time only; deterministic (ctx.rng); the same answer every call.
 *
 * A pipe stands only where its column is clear of every channel (columnBlocked, ORGAN_MARGIN_M of room), clear of the speaker cones
 * of The Drop, and where its fall (the upper part at six heights, every quarter second until it rests, and the shards' flights)
 * never comes within ORGAN_MARGIN_M of one either, so nothing that moves is ever in a channel's volume.
 */
export function planOrgan(
  ctx: BuildContext, shared: SynShared, room: Pick<RoomInfo, 'branch' | 'length' | 'catastrophe'>,
): OrganPlan {
  const facts = organFacts(ctx, room);
  const { drop, waveMps } = facts;
  const site = planDropCones(ctx, shared);
  const f = {} as TrackFrame;
  const cones = site.cones.map((c) => {
    ctx.frame(0, c.s, c.u, c.height, f);
    return { x: f.x, z: f.z, radius: c.radius };
  });
  const slots = caseSlots();
  const free = (x: number, z: number, slot: Slot): boolean => {
    if (shared.clear.columnBlocked(x, z, ORGAN_BASE_Y, slot.top + 2, slot.r + ORGAN_MARGIN_M)) return false;
    for (const c of cones) if (Math.hypot(x - c.x, z - c.z) < c.radius * 1.6 + slot.r + ORGAN_MARGIN_M) return false;
    return true;
  };
  // the nave's side: the lateral sign of the splash point from the main loop
  const sideSign = mainLateral(ctx, drop.x, drop.y, drop.z).u < 0 ? -1 : 1;

  interface Candidate { cx: number; cz: number; ax: number; az: number; pick: Slot[]; d: number }
  let best: Candidate | null = null;
  for (const d of SITE_DISTANCES) {
    for (let deg = -180; deg < 180; deg += SITE_BEARING_STEP_DEG) {
      const cx = drop.x + d * Math.cos((deg * Math.PI) / 180);
      const cz = drop.z + d * Math.sin((deg * Math.PI) / 180);
      const lat = mainLateral(ctx, cx, drop.y, cz);
      // on the splash's side of the nave, and a good way out from its edge
      if (Math.sign(lat.u) !== sideSign || Math.abs(lat.u) < lat.hw + ORGAN_MIN_LATERAL_M) continue;
      // the front faces the splash point; the axis runs along it
      const face = toward(cx, cz, drop.x, drop.z);
      const ax = -face.z;
      const az = face.x;
      const pick: Slot[] = [];
      for (const slot of slots) {
        const x = cx + ax * slot.a - face.x * slot.rank * RANK_DEPTH_M;
        const z = cz + az * slot.a - face.z * slot.rank * RANK_DEPTH_M;
        if (free(x, z, slot)) pick.push(slot);
      }
      // the more of the case stands, the better; then the nearer
      if (!best || pick.length > best.pick.length || (pick.length === best.pick.length && d < best.d)) best = { cx, cz, ax, az, pick, d };
    }
  }
  if (!best || best.pick.length < ORGAN_MIN_PIPES) {
    return { facts, centre: { x: drop.x, z: drop.z }, axis: { x: 1, z: 0 }, pipes: [], shards: [] };
  }

  const rng = ctx.rng('syn:organ:pipes');
  const front = toward(best.cx, best.cz, drop.x, drop.z);
  const pipes: OrganPipe[] = [];
  for (const slot of best.pick) {
    const x = best.cx + best.ax * slot.a - front.x * slot.rank * RANK_DEPTH_M;
    const z = best.cz + best.az * slot.a - front.z * slot.rank * RANK_DEPTH_M;
    const out = toward(drop.x, drop.z, x, z);
    const face = toward(x, z, drop.x, drop.z);
    const hb = lerp(0.36, 0.62, rng());
    const breakY = Math.max(22, lerp(10, slot.top - 12, hb));
    const tall = slot.top >= 78;
    const mode: 1 | 2 = rng() < (tall ? 0.7 : 0.35) ? 1 : 2;
    const turn = (rng() - 0.5) * 2; // up to 57 degrees either side of straight out
    const dirX = out.x * Math.cos(turn) - out.z * Math.sin(turn);
    const dirZ = out.x * Math.sin(turn) + out.z * Math.cos(turn);
    const teeth: number[] = [];
    for (let j = 0; j < PIPE_SIDES; j++) teeth.push((j % 2 === 0 ? 1 : -1) * (0.35 + 0.65 * rng()) * slot.r * 0.55);
    const pipe: OrganPipe = {
      index: pipes.length, rank: slot.rank, x, z, r: slot.r, baseY: ORGAN_BASE_Y, topY: slot.top, breakY, teeth,
      hue: ORGAN_HUE + (((pipes.length % 5) - 2) * ORGAN_PIPE_HUE_SPREAD) / 4,
      tBreak: out.d / waveMps + 0.35 * rng(), dirX, dirZ, fallS: 1.5 + 0.018 * (slot.top - breakY) + 0.3 * rng(), mode,
      faceX: face.x, faceZ: face.z, mouthY: Math.min(breakY - 4, 34 + 0.15 * (slot.top - 34)),
    };
    if (fallIsClear(shared, pipe)) pipes.push(pipe);
  }
  const shards = planShards(ctx, shared, pipes);
  return { facts, centre: { x: best.cx, z: best.cz }, axis: { x: best.ax, z: best.az }, pipes, shards };
}

/** Seconds from the break until a pipe's upper part has come to rest (a falling part: until it has dropped its whole way). */
export function pipeRestS(p: Pick<OrganPipe, 'tBreak' | 'fallS' | 'mode'>): number {
  return p.tBreak + p.fallS + (p.mode === 2 ? Math.sqrt((2 * ORGAN_SINK_MAX_M) / ORGAN_GRAVITY) : 0) + 0.5;
}

/** The upper part of a pipe at six heights, every quarter second until it rests: none of it within the margin of a channel's volume. */
function fallIsClear(shared: SynShared, p: OrganPipe): boolean {
  const out: V3 = [0, 0, 0];
  const rest = pipeRestS(p);
  for (let t = p.tBreak; t <= rest; t += 0.25) {
    for (let k = 0; k <= 5; k++) {
      pipePoint(p, p.x, lerp(p.breakY, p.topY, k / 5), p.z, t, out);
      if (shared.clear.blocked(out[0], out[1], out[2], p.r * COLLAR_GROW + ORGAN_MARGIN_M)) return false;
    }
  }
  return true;
}

/** The shards of every break ring: thrown outward and up from the pipe's wall, kept only if the whole flight is clear. */
function planShards(ctx: BuildContext, shared: SynShared, pipes: readonly OrganPipe[]): OrganShard[] {
  const rng = ctx.rng('syn:organ:shards');
  const per = Math.max(4, Math.round(ORGAN_SHARDS_PER_PIPE * ctx.q.density));
  const out: OrganShard[] = [];
  const at: V3 = [0, 0, 0];
  for (const p of pipes) {
    for (let i = 0; i < per; i++) {
      const a = (i / per) * TAU + rng() * 0.6;
      const ox = Math.cos(a);
      const oz = Math.sin(a);
      // out of the ring: mostly outward along the pipe's own wall, biased the way the piece falls
      const bx = ox * 0.7 + p.dirX * 0.5;
      const bz = oz * 0.7 + p.dirZ * 0.5;
      const bl = Math.hypot(bx, bz) || 1;
      const sp = lerp(SHARD_SPEED_OUT[0], SHARD_SPEED_OUT[1], rng());
      const up = lerp(SHARD_SPEED_UP[0], SHARD_SPEED_UP[1], rng());
      const rawAxis: V3 = [rng() - 0.5, rng() - 0.5, rng() - 0.5];
      const al = Math.hypot(rawAxis[0], rawAxis[1], rawAxis[2]) || 1;
      const corner = (): V3 => {
        const c: V3 = [rng() - 0.5, rng() - 0.5, rng() - 0.5];
        const k = lerp(0.6, 1, rng()) / (Math.hypot(c[0], c[1], c[2]) || 1);
        return [c[0] * k, c[1] * k, c[2] * k];
      };
      const shard: OrganShard = {
        pipe: p.index, c: [p.x + ox * p.r, p.breakY + (rng() - 0.5) * p.r, p.z + oz * p.r], v: [(bx / bl) * sp, up, (bz / bl) * sp],
        axis: [rawAxis[0] / al, rawAxis[1] / al, rawAxis[2] / al], spin: lerp(2, 7, rng()) * (rng() < 0.5 ? -1 : 1),
        size: lerp(SHARD_SIZE_M[0], SHARD_SIZE_M[1], rng()), tBreak: p.tBreak, hue: p.hue, corners: [corner(), corner(), corner()],
      };
      let clear = true;
      for (let t = p.tBreak; t <= p.tBreak + ORGAN_SHARD_CHECK_S && clear; t += 0.25) {
        shardCentre(shard, t, at);
        if (at[1] < ORGAN_SHARD_SINK_Y[0]) break;
        if (shared.clear.blocked(at[0], at[1], at[2], shard.size * 1.6 + 1)) clear = false;
      }
      if (clear) out.push(shard);
    }
  }
  return out;
}

// ───────────────────────────── 5. the organ's geometry ─────────────────────────────

/** Vertex attributes of the organ: hinge (x, y, z, tBreak), fall (dirX, dirZ, fallS, mode), paint (hue, metres up the pipe, kind, shade). */
interface PipeBuffers {
  pos: number[];
  hinge: number[];
  fall: number[];
  paint: number[];
  index: number[];
}

/** Paint kinds. */
export const PIPE_KIND = { body: 0, collar: 1, mouth: 2 } as const;

function pushVertex(b: PipeBuffers, p: OrganPipe, x: number, y: number, z: number, mode: number, kind: number, shade: number): number {
  b.pos.push(x, y, z);
  b.hinge.push(p.x, p.breakY, p.z, p.tBreak);
  b.fall.push(p.dirX, p.dirZ, p.fallS, mode);
  b.paint.push(p.hue, y - ORGAN_BASE_Y, kind, shade);
  return b.pos.length / 3 - 1;
}

interface Row { y: readonly number[] | number; r: number; mode: number; kind: number }

/** Rows of rings joined into a tube (open at both ends). */
function addTube(b: PipeBuffers, p: OrganPipe, rows: readonly Row[]): void {
  const rings: number[][] = [];
  for (const row of rows) {
    const ring: number[] = [];
    for (let j = 0; j < PIPE_SIDES; j++) {
      const a = (j / PIPE_SIDES) * TAU;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const y = typeof row.y === 'number' ? row.y : row.y[j]!;
      // brass shading: lit from the way the mouth faces, a floor of 0.55
      const shade = 0.55 + 0.45 * Math.max(0, nx * p.faceX + nz * p.faceZ);
      ring.push(pushVertex(b, p, p.x + nx * row.r, y, p.z + nz * row.r, row.mode, row.kind, shade));
    }
    rings.push(ring);
  }
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < PIPE_SIDES; j++) {
      const j1 = (j + 1) % PIPE_SIDES;
      const a = rings[i]![j]!;
      const c = rings[i]![j1]!;
      const d = rings[i + 1]![j]!;
      const e = rings[i + 1]![j1]!;
      b.index.push(a, d, c, c, d, e);
    }
  }
}

/**
 * Geometry of every pipe in one buffer: for each, the stump (base, a middle ring, the jagged break), the upper part (the same jagged
 * ring as its first row, two middle rings, the collar), and the glowing mouth on the stump.
 */
export function organGeometry(plan: Pick<OrganPlan, 'pipes'>): THREE.BufferGeometry | null {
  if (plan.pipes.length === 0) return null;
  const b: PipeBuffers = { pos: [], hinge: [], fall: [], paint: [], index: [] };
  for (const p of plan.pipes) {
    const jag = p.teeth.map((t) => p.breakY + t);
    const body = (y: number, mode: number): Row => ({ y, r: p.r, mode, kind: PIPE_KIND.body });
    // the stump: from the seabed up to the break
    addTube(b, p, [body(p.baseY, 0), body(lerp(p.baseY, p.breakY, 0.55), 0), { y: jag, r: p.r, mode: 0, kind: PIPE_KIND.body }]);
    // the upper part: the same ragged ring, then up to the collar
    const span = p.topY - p.breakY;
    addTube(b, p, [
      { y: jag, r: p.r, mode: p.mode, kind: PIPE_KIND.body },
      body(p.breakY + span * 0.32, p.mode),
      body(p.breakY + span * 0.66, p.mode),
      { y: p.topY - COLLAR_H, r: p.r, mode: p.mode, kind: PIPE_KIND.body },
      { y: p.topY - COLLAR_H, r: p.r * COLLAR_GROW, mode: p.mode, kind: PIPE_KIND.collar },
      { y: p.topY, r: p.r * COLLAR_GROW, mode: p.mode, kind: PIPE_KIND.collar },
    ]);
    // the mouth: a lit slit on the face of the stump, a hair proud of it
    const fa = Math.atan2(p.faceZ, p.faceX);
    const half = (MOUTH_ARC / 2) * Math.min(1, 3 / p.r + 0.4);
    const y0 = p.mouthY;
    const y1 = p.mouthY + MOUTH_H * p.r;
    const ids = ([[-half, y0], [half, y0], [half, y1], [-half, y1]] as const).map(([da, y]) => {
      const a = fa + da;
      return pushVertex(b, p, p.x + Math.cos(a) * (p.r + 0.07), y, p.z + Math.sin(a) * (p.r + 0.07), 0, PIPE_KIND.mouth, 1);
    });
    b.index.push(ids[0]!, ids[2]!, ids[1]!, ids[0]!, ids[3]!, ids[2]!);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('aHinge', new THREE.Float32BufferAttribute(b.hinge, 4));
  g.setAttribute('aFall', new THREE.Float32BufferAttribute(b.fall, 4));
  g.setAttribute('aPaint', new THREE.Float32BufferAttribute(b.paint, 4));
  g.setIndex(new THREE.BufferAttribute(b.pos.length / 3 < 65536 ? Uint16Array.from(b.index) : Uint32Array.from(b.index), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  // the broken parts move: out to the end of the swing and down to where they rest
  g.boundingSphere!.radius += ORGAN_SINK_MAX_M + 60;
  return g;
}

/**
 * Shards: three vertices each. The position is where the splinter lies at the break (centre + corner * size, so every static check and
 * the budget see it where it starts); the shader moves it from there, with the corner in its own frame in aShardCorner.
 */
export function shardGeometry(shards: readonly OrganShard[]): THREE.BufferGeometry | null {
  if (shards.length === 0) return null;
  const pos = new Float32Array(shards.length * 9);
  const corner = new Float32Array(shards.length * 9);
  const a0 = new Float32Array(shards.length * 12);
  const a1 = new Float32Array(shards.length * 12);
  const a2 = new Float32Array(shards.length * 12);
  const hue = new Float32Array(shards.length * 3);
  shards.forEach((sh, i) => {
    for (let k = 0; k < 3; k++) {
      const v = i * 3 + k;
      const c = sh.corners[k]!;
      pos.set([sh.c[0] + c[0] * sh.size, sh.c[1] + c[1] * sh.size, sh.c[2] + c[2] * sh.size], v * 3);
      corner.set(c, v * 3);
      a0.set([sh.c[0], sh.c[1], sh.c[2], sh.tBreak], v * 4);
      a1.set([sh.v[0], sh.v[1], sh.v[2], sh.size], v * 4);
      a2.set([sh.axis[0], sh.axis[1], sh.axis[2], sh.spin], v * 4);
      hue[v] = sh.hue;
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aShardCorner', new THREE.BufferAttribute(corner, 3));
  g.setAttribute('aShard0', new THREE.BufferAttribute(a0, 4));
  g.setAttribute('aShard1', new THREE.BufferAttribute(a1, 4));
  g.setAttribute('aShard2', new THREE.BufferAttribute(a2, 4));
  g.setAttribute('aShardHue', new THREE.BufferAttribute(hue, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  // a shard flies for seconds: the sphere covers where it can have got to
  g.boundingSphere!.radius += 14 * ORGAN_SHARD_CHECK_S + 40;
  return g;
}

// ───────────────────────────── 6. materials: the organ and its shards ─────────────────────────────

/** Rodrigues' rotation of `v` about the unit `k` by `angle` (nodes). */
function rotateAbout(v: Node, k: Node, angle: Node): Node {
  const c = T.cos(angle);
  const s = T.sin(angle);
  return v.mul(c).add(T.cross(k, v).mul(s)).add(k.mul(T.dot(k, v).mul(T.float(1).sub(c))));
}

/** The facade's vertex move, in nodes (pipePoint is its CPU twin). `clock` = seconds since the impact (negative before). */
function facadePosition(clock: Node): Node {
  const hinge: Node = T.attribute('aHinge', 'vec4');
  const fall: Node = T.attribute('aFall', 'vec4');
  const tau = clock.sub(hinge.w);
  const u = T.clamp(tau.div(fall.z), 0, 1);
  const ease = u.mul(u).mul(T.float(3).sub(u.mul(2)));
  const piece = T.step(0.5, fall.w);
  const sink = T.step(1.5, fall.w);
  const angle = T.mix(T.float(ORGAN_DROOP_RAD), T.float(ORGAN_SINK_RAD), sink).mul(ease).mul(piece);
  const k = T.vec3(fall.y, 0, fall.x.negate());
  const pivot = T.vec3(hinge.x, hinge.y, hinge.z);
  const v = T.positionLocal.sub(pivot);
  const late = T.max(tau.sub(fall.z), 0);
  const drop = T.min(late.mul(late).mul(0.5 * ORGAN_GRAVITY), ORGAN_SINK_MAX_M).mul(sink);
  return pivot.add(rotateAbout(v, k, angle)).sub(T.vec3(0, drop, 0));
}

function facadeMaterial(shared: SynShared, clock: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:organ:facade', true);
  const paint: Node = T.attribute('aPaint', 'vec4'); // hue turns, metres up from the base, kind, shade
  m.positionNode = facadePosition(clock);
  m.colorNode = T.Fn(() => {
    // bands of a slightly different hue and 8 % in brightness up the pipe: far under the pattern rule's 0.095
    const alt = T.mod(T.floor(paint.y.div(PIPE_BAND_M)), 2);
    const jewel = dmtJewelNode(paint.x.add(trip.dmt.hue).add(alt.mul(0.03)));
    const body = worldGradeNode(trip, jewel, 'wall').mul(paint.w).mul(alt.mul(ORGAN_BAND_LEVEL_SWING).oneMinus()).mul(trip.uGlow);
    // the collar: a thin bright ring, a tiny emitter (monolithCaps); the mouth: a tiny lit slit (lampRow), swelling gently with the beat
    const accent = worldGradeNode(trip, neonNode(trip, paint.x), 'accent').mul(trip.uGlow);
    const collar = accent.mul(0.9);
    const mouth = accent.mul(courseBeat(trip).mul(0.25).add(0.85));
    const isCollar = T.step(0.5, paint.z).mul(T.step(paint.z, 1.5));
    const isMouth = T.step(1.5, paint.z);
    const color = T.mix(T.mix(body, collar, isCollar), mouth, isMouth);
    return T.vec4(depthHaze(shared, color, 260, 800, 0.35), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function shardMaterial(shared: SynShared, clock: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:organ:shards', true);
  const a0: Node = T.attribute('aShard0', 'vec4');
  const a1: Node = T.attribute('aShard1', 'vec4');
  const a2: Node = T.attribute('aShard2', 'vec4');
  const hue: Node = T.attribute('aShardHue', 'float');
  const corner: Node = T.attribute('aShardCorner', 'vec3');
  const tau = clock.sub(a0.w);
  const t = T.max(tau, 0);
  const centre = a0.xyz.add(a1.xyz.mul(t)).sub(T.vec3(0, t.mul(t).mul(0.5 * ORGAN_GRAVITY), 0));
  const size = a1.w.mul(T.step(0, tau)).mul(T.smoothstep(ORGAN_SHARD_SINK_Y[0], ORGAN_SHARD_SINK_Y[1], centre.y));
  m.positionNode = centre.add(rotateAbout(corner.mul(size), a2.xyz, a2.w.mul(t)));
  m.colorNode = T.Fn(() => {
    const jewel = worldGradeNode(trip, neonNode(trip, hue), 'accent').mul(0.55);
    return T.vec4(depthHaze(shared, jewel.mul(trip.uGlow), 260, 800, 0.35), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 7. the trunk ─────────────────────────────

/** The unfurl, in nodes: a vertex of the route at distance `s` lies on `centre` until the front reaches it, then opens out. */
function revealPosition(front: Node, s: Node, centre: Node): Node {
  const k = T.clamp(front.sub(s).div(ORGAN_REVEAL_FEATHER_M), 0, 1);
  const open = k.mul(k).mul(T.float(3).sub(k.mul(2)));
  return centre.add(T.positionLocal.sub(centre).mul(open));
}

/** The unfurl on the CPU: how far open (0..1) a vertex of the route at distance `s` is when the front stands at `front` m. */
export function organReveal(front: number, s: number): number {
  const k = clamp((front - s) / ORGAN_REVEAL_FEATHER_M, 0, 1);
  return k * k * (3 - 2 * k);
}

/** Where the front stands `t` s after the impact (negative t: before it, nothing is open). */
export const organFront = (t: number): number =>
  ORGAN_REVEAL_FROM_S + ORGAN_REVEAL_MPS * Math.max(t, 0) - (t < 0 ? ORGAN_REVEAL_FEATHER_M : 0);

/** The trunk's profile at route distance s: a funnel at the ragged end, the tube after it. */
export function organProfile(facts: Pick<OrganFacts, 'shellS0'>, s: number): Partial<RoomProfile> {
  return {
    crownH: lerp(ORGAN_TRUNK.mouthCrownH, ORGAN_TRUNK.crownH, smoothstep(facts.shellS0, facts.shellS0 + ORGAN_TRUNK.rampM, s)),
    wallGap: ORGAN_TRUNK.wallGap, squareness: ORGAN_TRUNK.squareness, spring: ORGAN_TRUNK.spring,
  };
}

/** The paint of a trunk shell: the kit's ring paint in brass, two patterns alternating every 64 m, never darker than the river. */
function trunkMaterial(shared: SynShared, motion: ReturnType<typeof courseMotion>, front: Node): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial('syn:room:organ:trunk', true);
  const a: Node = T.attribute('aShell', 'vec4'); // arc m, s m, height 0..1, hue turns
  const centre: Node = T.attribute('aCentre', 'vec3');
  m.positionNode = revealPosition(front, a.y, centre);
  const dream = motion.dream(BAND_M);
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), a.y.div(TILE_M))), motion.blur.div(TILE_M)).mul(WORLD_SOFTEN).toVar();
    const band = T.floor(along.div(BAND_M)).toVar();
    const hue = a.w.add(band.mul(0.05)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      signal.assign(dmtSignalNode('cymatics', T.vec2(a.x.div(TILE_M), along.div(TILE_M).add(dmt.a.x.mul(0.2))), px, dmt, trip.detail));
    }).Else(() => {
      signal.assign(dmtSignalNode('tunnel', T.vec2(a.x.div(TILE_M).sub(dmt.a.x.mul(0.2)), along.div(TILE_M)), px, dmt, trip.detail));
      hue.addAssign(ORGAN_PATINA_TURNS);
    });
    const painted = courseColor(trip, signal, { hue, glow: 0.2, level: 0.95 });
    // the brightness rule: a room is never darker than the river it leaves (the kit's floor)
    const floor = worldGradeNode(trip, dmtJewelNode(hue.add(dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
    return T.vec4(depthHaze(shared, T.max(painted, floor), 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** Kinds of the one neon mesh: the value of its per-vertex `aKind`. */
export const NEON_KIND = { rim: 0, rib: 1, fang: 2, sigil: 3 } as const;

/**
 * Lit rims, ribs, fangs and the sigil, all tiny steady neon emitters that swell gently with the beat, unfurling with the trunk. One
 * material, so one draw: `aKind` picks the look. aNeon = [s (m), across, hue (turns)]: across is 1 on a rim's lower face, -1..1 on a rib, 1 at
 * a fang's base and 0 at its point, and the dimness (0 lit, 1 unlit) of a sigil petal.
 */
function neonMaterial(shared: SynShared, front: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:organ:neon', true);
  const a: Node = T.attribute('aNeon', 'vec3');
  const kind: Node = T.attribute('aKind', 'float');
  const centre: Node = T.attribute('aCentre', 'vec3');
  m.positionNode = revealPosition(front, a.x, centre);
  m.colorNode = T.Fn(() => {
    const isRim = T.step(kind, 0.5);
    const isRib = T.step(0.5, kind).mul(T.step(kind, 1.5));
    const isSigil = T.step(2.5, kind);
    const period = T.mix(T.float(SYN_PATTERNS.roomRibs.periodM), T.float(SYN_PATTERNS.roomRims.periodM), isRim);
    const lamp = T.cos(a.x.mul(TAU).div(period)).mul(0.5).add(0.5);
    const rim = T.mix(T.float(0.55), T.float(1), T.smoothstep(0.35, 0.9, lamp)).mul(T.mix(T.float(1), T.float(0.65), a.y));
    const rib = T.smoothstep(0.55, 1, T.abs(a.y)).oneMinus().mul(0.5).add(0.5);
    const fang = T.mix(T.float(1), T.float(0.6), a.y);
    const strength = T.mix(T.mix(fang, rib, isRib), rim, isRim);
    const neon = neonNode(trip, a.z).mul(strength).mul(courseBeat(trip).mul(0.2).add(0.9));
    // the sigil: a lit petal is brass gold, an unlit one dim
    const jewel = dmtJewelNode(a.z.add(trip.dmt.hue));
    const lit = worldGradeNode(trip, jewel.mul(1.5), 'accent').mul(trip.uGlow);
    const dim = worldGradeNode(trip, jewel.mul(0.6), 'accent').mul(trip.uGlow);
    const sigil = T.mix(lit, dim, a.y).mul(courseBeat(trip).mul(0.15).add(0.92));
    return T.vec4(T.mix(neon, sigil, isSigil), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The centre line of the route, REVEAL_CENTRE_H m over its water, at distance `s`: what an unfurling vertex collapses onto. */
function centreAt(ctx: BuildContext, branch: number, s: number, cache: Map<number, V3>): V3 {
  const key = Math.round(s * 100);
  let c = cache.get(key);
  if (!c) {
    const q = createTrackSample();
    ctx.spline.sampleAt(branch, s, 0, q);
    c = [q.cx, q.cy + REVEAL_CENTRE_H, q.cz];
    cache.set(key, c);
  }
  return c;
}

/** Adds `aCentre` (the unfurl's collapse point) to a geometry whose route distance of vertex i is `sOf(i)`. */
function addCentre(ctx: BuildContext, geometry: THREE.BufferGeometry, branch: number, sOf: (i: number) => number): void {
  const n = geometry.getAttribute('position').count;
  const out = new Float32Array(n * 3);
  const cache = new Map<number, V3>();
  for (let i = 0; i < n; i++) {
    const c = centreAt(ctx, branch, sOf(i), cache);
    out[i * 3] = c[0];
    out[i * 3 + 1] = c[1];
    out[i * 3 + 2] = c[2];
  }
  geometry.setAttribute('aCentre', new THREE.BufferAttribute(out, 3));
}

/** Adds a constant per-vertex `aKind` to a geometry. */
function addKind(geometry: THREE.BufferGeometry, kind: number): THREE.BufferGeometry {
  geometry.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(kind), 1));
  return geometry;
}

/** Several geometries with the same attributes as one (an index is made for one that has none). null when there are none. */
export function mergeOrganGeometries(list: ReadonlyArray<THREE.BufferGeometry | null>, names: readonly string[]): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  for (const g of list) if (g !== null && g.getAttribute('position').count > 0) parts.push(g);
  if (parts.length === 0) return null;
  const vertices = parts.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const g = new THREE.BufferGeometry();
  for (const name of names) {
    const size = parts[0]!.getAttribute(name).itemSize;
    const out = new Float32Array(vertices * size);
    let at = 0;
    for (const part of parts) {
      const a = part.getAttribute(name);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[(at + i) * size + k] = a.getComponent(i, k);
      at += a.count;
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  const index: number[] = [];
  let base = 0;
  for (const part of parts) {
    const count = part.getAttribute('position').count;
    const ix = part.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) index.push(base + ix.getX(i));
    else for (let i = 0; i < count; i++) index.push(base + i);
    base += count;
  }
  g.setIndex(new THREE.BufferAttribute(vertices < 65536 ? Uint16Array.from(index) : Uint32Array.from(index), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── 8. the fracture, the sigil, the notes ─────────────────────────────

/** A fang: its base's two corners and its point, world metres, and the outline vertex it stands on. */
export interface OrganFang { readonly a: V3; readonly b: V3; readonly tip: V3; readonly k: number }

/** The fangs of the broken end of the trunk: a thin triangle on every other vertex of the section's outline, pointing back at the nave. */
export function planTeeth(ctx: BuildContext, shared: SynShared, room: RoomInfo, facts: OrganFacts): OrganFang[] {
  const q = createTrackSample();
  const s0 = facts.shellS0 + 1;
  ctx.spline.sampleAt(room.branch, s0, 0, q);
  const profile = { ...ROOM_PROFILE, ...organProfile(facts, s0) };
  const section = roomSection(q.halfWidth, q.bankTan, profile, 16);
  const outline = [...section.left, ...section.right];
  const fangs: OrganFang[] = [];
  const back: V3 = [-q.tx, -q.ty, -q.tz];
  const rng = ctx.rng('syn:organ:teeth');
  const wall = (u: number, h: number): V3 => [q.cx + q.rx * u, q.cy + h, q.cz + q.rz * u];
  for (let k = 3; k + 1 < outline.length; k += 2) {
    const v = outline[k]!;
    if (v.h < 4) continue;
    const prev = outline[k - 1]!;
    const next = outline[k + 1]!;
    const tu = next.u - prev.u;
    const th = next.h - prev.h;
    const tl = Math.hypot(tu, th) || 1;
    const half = TEETH_HALF_BASE_M * lerp(0.7, 1.2, rng());
    const a = wall(v.u - (tu / tl) * half, v.h - (th / tl) * half);
    const b = wall(v.u + (tu / tl) * half, v.h + (th / tl) * half);
    const L = lerp(TEETH_LENGTH_M[0], TEETH_LENGTH_M[1], rng());
    // the point: back along the route, a little in toward the middle of the section
    const mid = wall(v.u * 0.9, v.h - 1);
    const tip: V3 = [mid[0] + back[0] * L, mid[1] + back[1] * L, mid[2] + back[2] * L];
    if ([a, b, tip].some((p) => shared.clear.blocked(p[0], p[1], p[2], 0.6))) continue;
    fangs.push({ a, b, tip, k });
  }
  return fangs;
}

function teethGeometry(ctx: BuildContext, room: RoomInfo, fangs: readonly OrganFang[], facts: OrganFacts): THREE.BufferGeometry | null {
  if (fangs.length === 0) return null;
  const s = facts.shellS0 + 1;
  const pos: number[] = [];
  const neon: number[] = [];
  const index: number[] = [];
  fangs.forEach((f, i) => {
    pos.push(...f.a, ...f.b, ...f.tip);
    // across: 1 at the base (dim), 0 at the point (bright)
    neon.push(s, 1, ORGAN_HUE, s, 1, ORGAN_HUE, s, 0, ORGAN_HUE);
    index.push(i * 3, i * 3 + 1, i * 3 + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aNeon', new THREE.Float32BufferAttribute(neon, 3));
  g.setIndex(index);
  addCentre(ctx, g, room.branch, () => s);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** The lotus sigil over the fracture: ten petals in a plane facing back at the nave, `lit` of them gold. */
export interface OrganSigil {
  readonly s: number;
  readonly centre: V3;
  readonly normal: V3;
  readonly petals: ReadonlyArray<{ readonly lit: boolean; readonly points: readonly V3[] }>;
}

export function planSigil(ctx: BuildContext, room: RoomInfo, facts: OrganFacts, petal: number): OrganSigil {
  const q = createTrackSample();
  const s = Math.max(2, facts.shellS0 - 6);
  ctx.spline.sampleAt(room.branch, s, 0, q);
  const lift = CLEAR_H + 1.2 + ORGAN_SIGIL_RADIUS_M;
  const centre: V3 = [q.cx, q.cy + lift, q.cz];
  const hz = Math.hypot(q.tx, q.tz) || 1;
  const normal = new THREE.Vector3(-q.tx / hz, -0.18, -q.tz / hz).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
  const up = new THREE.Vector3().crossVectors(normal, right).normalize();
  const lit = organSigilLit(petal);
  const petals: Array<{ lit: boolean; points: V3[] }> = [];
  for (let i = 0; i < ORGAN_SIGIL_PETALS; i++) {
    const a = -Math.PI / 2 + (i / ORGAN_SIGIL_PETALS) * TAU;
    const at = (r: number, da: number): V3 => {
      const c = Math.cos(a + da);
      const sn = Math.sin(a + da);
      return [
        centre[0] + (right.x * c + up.x * sn) * r, centre[1] + (right.y * c + up.y * sn) * r, centre[2] + (right.z * c + up.z * sn) * r,
      ];
    };
    const R = ORGAN_SIGIL_RADIUS_M;
    petals.push({ lit: i < lit, points: [at(R * 0.2, 0), at(R * 0.62, -0.2), at(R, 0), at(R * 0.62, 0.2)] });
  }
  return { s, centre, normal: [normal.x, normal.y, normal.z], petals };
}

function sigilGeometry(ctx: BuildContext, room: RoomInfo, sigil: OrganSigil): THREE.BufferGeometry {
  const pos: number[] = [];
  const neon: number[] = [];
  for (const petal of sigil.petals) {
    const p = petal.points;
    for (const tri of [[0, 1, 2], [0, 2, 3]] as const) {
      for (const k of tri) {
        pos.push(...p[k]!);
        // a lit petal is brass gold (dim 0), an unlit one cool (dim 1), both steady
        neon.push(sigil.s, petal.lit ? 0 : 1, petal.lit ? ORGAN_HUE : SIGIL_DIM_HUE);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aNeon', new THREE.Float32BufferAttribute(neon, 3));
  addCentre(ctx, g, room.branch, () => sigil.s);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── the stray notes ─────────────────────────────

export interface OrganNotePath { readonly points: Float32Array; readonly cumulative: Float32Array; readonly length: number }

/** The line the notes drift along: the main's left side for ORGAN_NOTE_LEAD_M before the doorway, then up the ledge to the fracture. */
export function planNotes(ctx: BuildContext, room: RoomInfo, facts: OrganFacts): OrganNotePath {
  const pts: V3[] = [];
  const f = {} as TrackFrame;
  const s0 = room.door[0] - ORGAN_NOTE_LEAD_M;
  for (let s = s0; s < room.door[0] + 6; s += 10) {
    ctx.frame(0, s, 0, 0, f);
    const u = -f.halfWidth * lerp(0.35, 0.7, clamp((s - s0) / ORGAN_NOTE_LEAD_M, 0, 1));
    ctx.frame(0, s, u, 3.4, f);
    pts.push([f.x, f.y, f.z]);
  }
  for (let s = 0; s < facts.shellS0 - 4; s += 8) {
    ctx.frame(room.branch, s, 0, 3.2, f);
    pts.push([f.x, f.y, f.z]);
  }
  const points = new Float32Array(pts.length * 3);
  const cumulative = new Float32Array(pts.length);
  pts.forEach((p, i) => {
    points.set(p, i * 3);
    if (i > 0) {
      const q = pts[i - 1]!;
      cumulative[i] = cumulative[i - 1]! + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    }
  });
  return { points, cumulative, length: cumulative[pts.length - 1] ?? 0 };
}

export const organNoteCount = (path: OrganNotePath): number => Math.max(0, Math.floor(path.length / SYN_PATTERNS.notes.periodM));

/** The point at distance `d` along the path (wrapped), written into `out`. Allocation free. */
export function organNotePoint(path: OrganNotePath, d: number, out: V3): V3 {
  const L = path.length;
  const dd = L > 0 ? ((d % L) + L) % L : 0;
  const c = path.cumulative;
  let i = 1;
  while (i < c.length - 1 && c[i]! < dd) i++;
  const a = i - 1;
  const t = clamp((dd - c[a]!) / Math.max(1e-6, c[i]! - c[a]!), 0, 1);
  const p = path.points;
  out[0] = lerp(p[a * 3]!, p[i * 3]!, t);
  out[1] = lerp(p[a * 3 + 1]!, p[i * 3 + 1]!, t);
  out[2] = lerp(p[a * 3 + 2]!, p[i * 3 + 2]!, t);
  return out;
}

function noteGeometry(): THREE.BufferGeometry {
  const r = NOTE_SIZE_M;
  const pos = [r, 0, 0, -r, 0, 0, 0, r * 1.5, 0, 0, -r * 1.5, 0, 0, 0, r, 0, 0, -r];
  const index = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 0, 5, 2, 2, 5, 1, 1, 5, 3, 3, 5, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

// ───────────────────────────── 9. the room ─────────────────────────────

/**
 * Seconds since the impact of catastrophe `catastrophe` (its index in the layout), or -1: the organ stands. -1 before the impact, in
 * a menu (no world) and for a course without that catastrophe. A world that joins late sees the end state at once.
 */
export function organClock(world: Pick<WorldState, 'time' | 'catastrophes'> | null, catastrophe: number): number {
  if (!world || catastrophe < 0) return -1;
  const c = world.catastrophes[catastrophe];
  if (!c || c.phase !== 2 || !(c.impactAt >= 0)) return -1;
  return Math.max(0, world.time - c.impactAt);
}

export const buildOrganInterior: InteriorBuilder = (ctx, shared, room) => {
  const plan = planOrgan(ctx, shared, room);
  const facts = plan.facts;
  const clock: Node = T.uniform(-1);
  const front: Node = T.uniform(organFront(-1));
  const motion = courseMotion(ctx, shared);

  // the organ and its shards: the organ is drawn from the start, everything else only once the drop has landed
  const organGeo = organGeometry(plan);
  if (organGeo) {
    const organ = shared.addMesh(ctx, new THREE.Mesh(organGeo, shared.own(facadeMaterial(shared, clock))), 'syn:room:organ:facade');
    organ.userData.alwaysVisible = true;
    // the clock and the unfurl's front, for the tests to read back
    organ.userData.clock = clock;
    organ.userData.front = front;
  }
  const shardGeo = shardGeometry(plan.shards);
  if (shardGeo) shared.addMesh(ctx, new THREE.Mesh(shardGeo, shared.own(shardMaterial(shared, clock))), 'syn:room:organ:shards');
  // the tail of the route runs between the terrain's beige marble parapets: painted over in the course's neon style
  buildRails(ctx, shared, room, { name: 'rails' });

  // the trunk: the kit's shell in three stretches (the ragged mouth and tube, the viaduct, the plunge), one rim along the whole route.
  // The kit adds meshes; they are taken apart and joined into ONE trunk mesh and ONE neon mesh (rims, ribs, fangs, sigil): two draws.
  const take = (mesh: THREE.Mesh): THREE.BufferGeometry => {
    mesh.parent?.remove(mesh);
    return mesh.geometry;
  };
  const [v0, v1] = facts.viaduct;
  const stretches: Array<{ name: string; s0: number; s1: number; sides: 'both' | 'right' }> = [
    { name: 'mouth', s0: facts.shellS0, s1: v0, sides: 'both' },
    { name: 'viaduct', s0: v0, s1: v1, sides: 'right' },
    { name: 'plunge', s0: v1, s1: facts.shellS1, sides: 'both' },
  ];
  const shells: THREE.BufferGeometry[] = [];
  const neon: THREE.BufferGeometry[] = [];
  for (const st of stretches) {
    if (st.s1 - st.s0 < 8) continue;
    const result = buildShell(ctx, shared, room, {
      name: st.name, s0: st.s0, s1: st.s1, sides: st.sides, hue: ORGAN_HUE, pattern: 'cymatics', accent: 'tunnel',
      profile: (s) => organProfile(facts, s), rims: false,
    });
    for (const mesh of result.meshes) {
      const isShell = mesh.name === `syn:room:${room.key}:${st.name}`;
      const geometry = take(mesh);
      if (isShell) {
        const aShell = geometry.getAttribute('aShell');
        addCentre(ctx, geometry, room.branch, (i) => aShell.getY(i));
        shells.push(geometry);
      } else {
        const aNeon = geometry.getAttribute('aNeon');
        addCentre(ctx, geometry, room.branch, (i) => aNeon.getX(i));
        neon.push(addKind(geometry, NEON_KIND.rib));
      }
    }
  }
  const rims = buildRims(ctx, shared, room, { name: 'edge', hue: ORGAN_HUE });
  if (rims) {
    const geometry = take(rims);
    const aNeon = geometry.getAttribute('aNeon');
    addCentre(ctx, geometry, room.branch, (i) => aNeon.getX(i));
    neon.push(addKind(geometry, NEON_KIND.rim));
  }
  // the ragged end, the sigil over it
  const teeth = teethGeometry(ctx, room, planTeeth(ctx, shared, room, facts), facts);
  if (teeth) neon.push(addKind(teeth, NEON_KIND.fang));
  const sigil = planSigil(ctx, room, facts, ctx.layout.branches[room.branch]?.secret?.petal ?? 7);
  neon.push(addKind(sigilGeometry(ctx, room, sigil), NEON_KIND.sigil));
  const trunkGeo = mergeOrganGeometries(shells, ['position', 'aShell', 'aCentre']);
  if (trunkGeo) shared.addMesh(ctx, new THREE.Mesh(trunkGeo, shared.own(trunkMaterial(shared, motion, front))), 'syn:room:organ:trunk');
  const neonGeo = mergeOrganGeometries(neon, ['position', 'aNeon', 'aCentre', 'aKind']);
  if (neonGeo) shared.addMesh(ctx, new THREE.Mesh(neonGeo, shared.own(neonMaterial(shared, front))), 'syn:room:organ:neon');

  // stray notes, drifting along the main's water into the ledge
  const path = planNotes(ctx, room, facts);
  const motes = organNoteCount(path);
  let noteMesh: THREE.InstancedMesh | null = null;
  if (motes > 0) {
    const material = shared.own(additiveMaterial('syn:room:organ:notes'));
    material.colorNode = T.vec4(T.vec3(0.9, 0.62, 0.12).mul(shared.trip.uGlow).mul(distanceFade(420, 800)), 1);
    noteMesh = new THREE.InstancedMesh(noteGeometry(), material, motes);
    noteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    noteMesh.frustumCulled = false;
    shared.addMesh(ctx, noteMesh, 'syn:room:organ:notes');
  }

  roomLights(ctx, room, 4, SYN.gold, 1500, 90);

  // one clock drives it all
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const here = new THREE.Vector3();
  const size = new THREE.Vector3(1, 1, 1);
  const spot: V3 = [0, 0, 0];
  const place = (time: number): void => {
    if (!noteMesh) return;
    const spacing = path.length / motes;
    for (let i = 0; i < motes; i++) {
      const d = time * ORGAN_NOTE_SPEED_MPS + i * spacing;
      organNotePoint(path, d, spot);
      const at = ((d % path.length) + path.length) % path.length;
      const fade = smoothstep(0, 14, at) * smoothstep(0, 14, path.length - at);
      here.set(spot[0], spot[1] + Math.sin(time * 1.3 + i * 1.7) * 0.4, spot[2]);
      size.setScalar(0.25 + 0.75 * fade);
      matrix.compose(here, quat, size);
      noteMesh.setMatrixAt(i, matrix);
    }
    noteMesh.instanceMatrix.needsUpdate = true;
  };
  if (noteMesh) {
    place(0);
    noteMesh.computeBoundingSphere();
    // a mote bobs and swells a little past the sphere of where they stood at the start
    noteMesh.boundingSphere!.radius += 3;
  }
  const part: DynamicPart = {
    update(_dt: number, time: number, _camera: THREE.Camera, world: WorldState | null): void {
      const t = organClock(world, facts.catastrophe);
      clock.value = t;
      front.value = organFront(t);
      place(time);
    },
    dispose(): void {},
  };
  part.update(0, 0, undefined as unknown as THREE.Camera, null);
  ctx.addDynamic(part);
};
