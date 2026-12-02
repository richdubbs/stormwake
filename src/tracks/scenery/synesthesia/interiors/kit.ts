/**
 * THE INTERIOR KIT of the ride: what every one of the nine hidden rooms (interiors/*.ts) and the main-line set pieces
 * (ride/*.ts) build with, so that parts written side by side agree on the rules of the owner and of the sim.
 *
 *  1. ROOMS. roomsOf() reads the nine routes OUT OF THE LAYOUT by their secret id (never by branch number), so a room
 *     follows its route wherever the assembler put it. interiors/index.ts hands each builder its RoomInfo.
 *  2. THE SHELL. roomSection() is the cross-section of a room (a ribbed hall: foot under the water edge, wall, arch);
 *     shellGeometry() sweeps it along a route; buildShell() adds the paint, lit rims on both water edges, and neon ribs.
 *       - CEILING: the ceiling is at least 24 m (CLEAR_H) over the LOCAL water at every point of the channel, on a banked
 *         channel too. The cross-section is built that way (the arch has a vertex exactly on each channel edge, and lifts
 *         itself where the profile asked for less), and ShellResult.minCeilingM reports the measured minimum.
 *       - NOTHING IN ANY CHANNEL: a vertex that would lie in the clear volume of ANY channel (this route's neighbours, the
 *         main loop under a mouth, a child route inside its parent) is left out, so a shell opens exactly where another
 *         channel passes through it. Mouths, exits and a Pearl inside a Heart Chamber need no special case.
 *       - BRIGHTNESS RULE: a room is never darker than the river it leaves. The shell paint is lifted to a floor
 *         (ROOM_FLOOR_SHARE of the wall ceiling of the course, which is above the water's own ceiling at every Trip
 *         Intensity: roomFloorCeiling() / riverCeiling()); it is unlit (no lamp is needed to see it), it has no black
 *         bands and almost no distance haze. The release gate measures it on screenshots; numbers guard it here.
 *       - NO STROBE, NO OVERLAY: every pattern comes from SYN_PATTERNS (registered at 2 Hz or slower); the only motion is
 *         the course's dream offset and a gentle beat swell on the lamps and ribs. Nothing is a screen effect.
 *  3. A ROOM THAT DOES NOT EXIST YET. The Organ Pipes and the Lotus Crown exist only after their catastrophe has landed (RoomInfo.catastrophe).
 *     Nothing of them may be on screen before, or they give the secret away: the registry hides every mesh such a builder adds
 *     (roomGate().watch) until world.catastrophes[...].phase is 2, and the lights of roomLights follow. A mesh a builder wants
 *     earlier (the cracked pipe, the closed flower) sets `mesh.userData.alwaysVisible = true`. The water is held back separately
 *     (WaterSystem.setRouteSource).
 *  4. THE BUDGET. Everything a builder adds to ctx.root is culled by distance as ONE room: cullAsRoom() registers its
 *     meshes with PartBounds so they are hidden beyond ROOM_CULL_M of the room's own bounding sphere. The registries
 *     (interiors/index.ts, ride/index.ts) do it for every builder automatically; call it yourself only for another
 *     distance. Prefer individual meshes (shared.addMesh) for what is big, and the SceneKit (ctx.kit) for small glow lines.
 *
 * A BUILDER is a function (ctx, shared, room) -> void. It may call ctx.addDynamic for animated parts, which must not
 * allocate in update(). Geometry is built in WORLD coordinates (ctx.root is the origin) from ctx.spline samples.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../../core/math';
import { createTrackSample, type TrackLayout } from '../../../../core/types';
import {
  BACKDROP_LIGHT, WORLD_SOFTEN, courseBeat, courseColor, worldCeiling, worldGradeNode,
} from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import type { DmtPatternId } from '../../../../rendering/trip/dmt/patterns';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_ROUTE_DEFS, type RideRouteDef, type RideRouteKey } from '../../../layouts/ride/routes';
import type { TrackSpline } from '../../../TrackSpline';
import type { BuildContext, DynamicPart, PartBounds, TrackFrame } from '../../kit/types';
import { isOmittedRow } from '../terrainStyle';
import {
  AttrGrid, CLEAR_H, MAX_MARGIN, SYN, SYN_PATTERNS, courseMotion, depthHaze, neonNode, opaqueMaterial, span,
  type CourseMotion, type SynShared,
} from '../synKit';

// ───────────────────────────── 1. rooms ─────────────────────────────

/**
 * What the shell builders sweep along: a branch and its name. A hidden route's RoomInfo is one; so is a stretch of the main
 * loop (mainTarget), which is how the main-line set pieces (the half-pipe's skirts, the belly, the tower, the crypt) use the
 * same kit.
 */
export interface ShellTarget {
  /** Names the meshes (`syn:room:<key>:...`). */
  readonly key: string;
  readonly branch: number;
  /** Branch length, m. */
  readonly length: number;
}

/** The main loop as a shell target: stations are main-loop distances. */
export function mainTarget(ctx: BuildContext, key: string): ShellTarget {
  return { key, branch: 0, length: ctx.spline.length(0) };
}

/** Everything a room's builder is told about its route. */
export interface RoomInfo extends ShellTarget {
  readonly key: RideRouteKey;
  readonly letter: RideRouteDef['letter'];
  readonly name: string;
  /** The way it hides (design section 3). */
  readonly hiding: RideRouteDef['hiding'];
  /** Branch index of the route in THIS layout (found by its secret id). */
  readonly branch: number;
  /** The branch it leaves: 0 (the main loop), or the Heart Chamber for the Pearl. */
  readonly parent: number;
  /** [s0, s1, side] of its doorway in the parent's wall (the parent's own distance; side +1 is right). */
  readonly door: readonly [s0: number, s1: number, side: 1 | -1];
  /** The catastrophe that opens it ('the-drop', 'the-bloom'), or null for a route that always exists. */
  readonly catastrophe: string | null;
  /** Main-loop distances the route claims between its mouth and where it rejoins (race progress). */
  readonly entryMainS: number;
  readonly exitMainS: number;
}

export type InteriorBuilder = (ctx: BuildContext, shared: SynShared, room: RoomInfo) => void;

/** The rooms `layout` has, in the order of RIDE_ROUTE_DEFS. A route the layout lacks gets no room (a partial test layout). */
export function roomsOf(layout: Pick<TrackLayout, 'branches'>, spline: TrackSpline): RoomInfo[] {
  const rooms: RoomInfo[] = [];
  for (const def of RIDE_ROUTE_DEFS) {
    const branch = layout.branches.findIndex((b) => b.secret?.id === def.secretId);
    if (branch < 1 || branch >= spline.branchCount) continue;
    const route = layout.branches[branch]!;
    const info = spline.branchInfo(branch);
    rooms.push({
      key: def.key, letter: def.letter, name: def.name, hiding: def.hiding, branch, length: info.length,
      parent: route.secret?.parent ?? 0, door: def.door, catastrophe: route.catastrophe ?? null,
      entryMainS: info.entryMainS, exitMainS: info.exitMainS,
    });
  }
  return rooms;
}

/** The room of route `key`, or null when the layout has not got that route. */
export function roomOf(ctx: BuildContext, key: RideRouteKey): RoomInfo | null {
  return roomsOf(ctx.layout, ctx.spline).find((r) => r.key === key) ?? null;
}

// ───────────────────────────── 2. numbers ─────────────────────────────

/** The lowest a ceiling may be over the local water at any point of a channel (the rule of the course). */
export const ROOM_CEILING_MIN_M = CLEAR_H;
/** Spare height over that rule which the cross-section keeps everywhere (a swell's trough, the camera's eye). */
export const ROOM_CEILING_SPARE_M = 1;
/**
 * Metres past the channel edge at which a rim curb stands, and its width. A straight piece between two stations cuts a bend:
 * on the outside of an R45 turn a 5 m step dips 0.1 m toward the water, a 16 m step 1 m, so the curb keeps 1.2 m and rims are
 * built at 5 m steps; the wall keeps ROOM_MIN_GAP_M and a step of at most 16 m.
 */
export const RIM_OFFSET_M = 1.2;
export const RIM_WIDTH_M = 1.3;
/** How far a rim or a rib keeps from the edge of another channel, m. */
const RIM_MARGIN_M = 1.5;
/** A room is drawn up to this far from its own bounding sphere (budget). */
export const ROOM_CULL_M = 340;
/** The least clear width between the water edge and a wall, m (profile.wallGap is lifted to it). */
export const ROOM_MIN_GAP_M = 2.5;
/** Share of the wall ceiling of the course that a shell never falls under (the brightness rule). */
export const ROOM_FLOOR_SHARE = 0.85;
/** Metres per tile of the shell paint. */
const TILE_M = 15;
/** The rib rhythm in metres: the registered pattern's own period (64 m, 1.95 Hz at 125 m/s). */
const RIB_M = SYN_PATTERNS.roomRibs.periodM;
/** How far a rib stands in front of the shell, m, and the least it keeps where the 24 m rule leaves no room. */
const RIB_INSET_M = 1.1;
const RIB_INSET_MIN_M = 0.25;
const RIB_HALF_WIDTH_M = 0.9;

/** The darkest a shell paints at Trip Intensity `intensity` (0..1), in the units of the course's brightness ceilings. */
export function roomFloorCeiling(intensity: number): number {
  return worldCeiling('wall', intensity) * BACKDROP_LIGHT * ROOM_FLOOR_SHARE;
}

/** The brightness ceiling of the drivable water at the same Trip Intensity: the calmest, darkest thing on screen. */
export function riverCeiling(intensity: number): number {
  return worldCeiling('water', intensity);
}

// ───────────────────────────── 3. the cross-section ─────────────────────────────

export interface RoomProfile {
  /** Crown of the ceiling above the CENTRE-line water, m. Lifted where the bank or the 24 m rule needs more. */
  crownH: number;
  /** Where the wall stops being vertical and the arch starts, as a fraction of the climb from the edge water to the crown. */
  spring: number;
  /** Clear width between the water edge and the wall, m (at least ROOM_MIN_GAP_M: the water ribbon's skirt lies in it). */
  wallGap: number;
  /** Superellipse exponent of the arch: 2 is round, 4 boxy. */
  squareness: number;
  /** How much of the arch is built, 0..1: 1 a closed ceiling, below it a lip that curls over and leaves the top open. */
  closure: number;
}

export const ROOM_PROFILE: Readonly<RoomProfile> = { crownH: 34, spring: 0.62, wallGap: 3.5, squareness: 2.6, closure: 1 };

/** Which sides of the route get a wall: both (a room), or one (a half-pipe's skirt on one rim, a flume's outer wall). */
export type ShellSides = 'both' | 'left' | 'right';

export interface SectionVertex {
  /** Lateral offset from the centre line, m (+ right). */
  u: number;
  /** Height above the CENTRE-line water, m. */
  h: number;
  /** Distance along the section from its first vertex, m (the paint's across coordinate). */
  arc: number;
}

/** Vertices of one half before the arch: the foot under the water, the wall base, two wall steps and the spring. */
const WALL_VERTICES = 5;

export interface RoomSection {
  /** From the foot under the left water edge up to the crown (or the lip). */
  readonly left: SectionVertex[];
  /** From the crown (or the lip) down to the foot under the right water edge. */
  readonly right: SectionVertex[];
  /** Lowest ceiling over the LOCAL water of the arch at |u| <= hw, m; Infinity when the arch never reaches the channel. */
  readonly minCeilingM: number;
  readonly hMin: number;
  readonly hMax: number;
}

/**
 * The cross-section of a room at a station of half width `hw` and bank `bankTan`. One arch vertex stands exactly on each
 * channel edge, and every arch vertex over the channel is at least ROOM_CEILING_MIN_M + ROOM_CEILING_SPARE_M over the local
 * water, so the straight pieces between vertices are as well. The same number of vertices at every station.
 */
export function roomSection(hw: number, bankTan: number, profile: Readonly<RoomProfile>, archSegs: number): RoomSection {
  const W = hw + Math.max(ROOM_MIN_GAP_M, profile.wallGap);
  const need = (u: number): number => u * bankTan + ROOM_CEILING_MIN_M + ROOM_CEILING_SPARE_M;
  const hCrown = Math.max(profile.crownH, hw * Math.abs(bankTan) + ROOM_CEILING_MIN_M + ROOM_CEILING_SPARE_M + 2);
  const n = clamp(profile.squareness, 2, 8);
  const closure = clamp(profile.closure, 0.15, 1);
  let minCeilingM = Infinity;
  const half = (side: -1 | 1): SectionVertex[] => {
    const hEdge = side * hw * bankTan;
    const hSpring = hEdge + clamp(profile.spring, 0.2, 0.95) * (hCrown - hEdge);
    // arch angles; the vertex nearest the channel edge slides onto it exactly
    const ux: number[] = [];
    for (let k = 1; k <= archSegs; k++) ux.push(W * Math.pow(Math.cos((k / archSegs) * closure * (Math.PI / 2)), 2 / n));
    if (ux[0]! > hw && ux[ux.length - 1]! < hw) {
      let snap = 0;
      for (let k = 1; k < ux.length; k++) if (Math.abs(ux[k]! - hw) < Math.abs(ux[snap]! - hw)) snap = k;
      ux[snap] = hw;
    }
    const pts: Array<[number, number]> = [
      [side * (hw - 0.2), hEdge - 2.6], // the foot, under the water: no gap to look down through
      [side * W, hEdge - 0.5],
      [side * W, hEdge - 0.5 + (hSpring - hEdge + 0.5) / 3],
      [side * W, hEdge - 0.5 + (2 * (hSpring - hEdge + 0.5)) / 3],
      [side * W, hSpring],
    ];
    for (const x of ux) {
      const f = Math.min(1, x / W);
      pts.push([side * x, hSpring + (hCrown - hSpring) * Math.pow(Math.max(0, 1 - Math.pow(f, n)), 1 / n)]);
    }
    const out: SectionVertex[] = [];
    let arc = 0;
    for (let i = 0; i < pts.length; i++) {
      const u = pts[i]![0];
      let h = pts[i]![1];
      if (i >= WALL_VERTICES && Math.abs(u) <= hw + 1e-6) {
        h = Math.max(h, need(u));
        minCeilingM = Math.min(minCeilingM, h - u * bankTan);
      }
      if (i > 0) arc += Math.hypot(u - out[i - 1]!.u, h - out[i - 1]!.h);
      out.push({ u, h, arc });
    }
    return out;
  };
  const left = half(-1);
  const rightFromFoot = half(1);
  // continue the arc across the crown, so the paint runs unbroken over the top
  const total = left[left.length - 1]!.arc;
  const rightTotal = rightFromFoot[rightFromFoot.length - 1]!.arc;
  const right = rightFromFoot.slice().reverse().map((v) => ({ u: v.u, h: v.h, arc: total + (rightTotal - v.arc) }));
  let hMin = Infinity;
  let hMax = -Infinity;
  for (const v of left) { hMin = Math.min(hMin, v.h); hMax = Math.max(hMax, v.h); }
  for (const v of right) { hMin = Math.min(hMin, v.h); hMax = Math.max(hMax, v.h); }
  return { left, right, minCeilingM, hMin, hMax };
}

// ───────────────────────────── 4. sweeping it along a route ─────────────────────────────

export interface ShellSpec {
  /** Mesh name suffix: the meshes are `syn:room:<key>:<name>[:rims|:ribs]`. */
  name?: string;
  /** Route distance range (default: the whole route). */
  s0?: number;
  s1?: number;
  /** The profile, or a function of (s, half width) for a hall that changes along the route. */
  profile?: Partial<RoomProfile> | ((s: number, hw: number) => Partial<RoomProfile>);
  sides?: ShellSides;
  /** Metres between stations; default by quality (6 ultra, 8 high, 12 medium, 16 low). */
  step?: number;
  /** Hue of the room in palette turns, added to the course hue. */
  hue?: number;
  /** Paint patterns of the shell: alternate rings of 64 m. */
  pattern?: DmtPatternId;
  accent?: DmtPatternId;
  /** Lit rims on both water edges (default true) and neon ribs every 64 m (default true). */
  rims?: boolean;
  ribs?: boolean;
}

export interface ShellGeometry {
  geometry: THREE.BufferGeometry | null;
  stations: number;
  triangles: number;
  /** Lowest ceiling over the local water among the stations, m (Infinity when no station has a ceiling over its channel). */
  minCeilingM: number;
}

export interface ShellResult extends ShellGeometry {
  meshes: THREE.Mesh[];
}

function qualityStep(ctx: BuildContext, spec: ShellSpec): number {
  if (spec.step !== undefined) return spec.step;
  const q = ctx.q.quality;
  return q === 'ultra' ? 6 : q === 'high' ? 8 : q === 'medium' ? 12 : 16;
}

const archSegsOf = (ctx: BuildContext): number => Math.max(8, Math.round(16 * ctx.q.detail));

function profileAt(spec: ShellSpec, s: number, hw: number): RoomProfile {
  const given = typeof spec.profile === 'function' ? spec.profile(s, hw) : spec.profile ?? {};
  return { ...ROOM_PROFILE, ...given };
}

function stationList(ctx: BuildContext, room: ShellTarget, spec: ShellSpec, step = qualityStep(ctx, spec)): number[] {
  const s0 = clamp(spec.s0 ?? 0, 0, room.length);
  const s1 = clamp(spec.s1 ?? room.length, s0, room.length);
  return span(s0, s1, step);
}

interface Station {
  s: number;
  cx: number; cy: number; cz: number;
  rx: number; rz: number;
  hw: number;
  bankTan: number;
  section: RoomSection;
}

function stationAt(ctx: BuildContext, room: ShellTarget, spec: ShellSpec, s: number, segs: number): Station {
  const q = createTrackSample();
  ctx.spline.sampleAt(room.branch, s, 0, q);
  return {
    s, cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, hw: q.halfWidth, bankTan: q.bankTan,
    section: roomSection(q.halfWidth, q.bankTan, profileAt(spec, s, q.halfWidth), segs),
  };
}

/**
 * The shell as one geometry (attribute aShell = [arc m, s m, height 0..1, hue turns]) with the clearance rule
 * enforced. No material and no mesh: for a builder that paints its own room. A quad that touches the clear volume of any
 * channel is left out.
 */
export function shellGeometry(ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: ShellSpec = {}): ShellGeometry {
  const segs = archSegsOf(ctx);
  const stations = stationList(ctx, room, spec).map((s) => stationAt(ctx, room, spec, s, segs));
  const sides = spec.sides ?? 'both';
  const hue = spec.hue ?? 0;
  const grid = new AttrGrid([['aShell', 4]]);
  // a triangle is as long as the station step: one that straddles the edge of another channel must be left out too
  const margin = clamp(qualityStep(ctx, spec) * 0.75 + 1, 2, MAX_MARGIN);
  let minCeilingM = Infinity;
  for (const st of stations) minCeilingM = Math.min(minCeilingM, st.section.minCeilingM);
  const half = (which: 'left' | 'right'): void => {
    const cols = stations[0]?.section[which].length ?? 0;
    if (cols < 2) return;
    grid.grid(
      stations.length, cols,
      (r, c, out) => {
        const st = stations[r]!;
        const v = st.section[which][c]!;
        out[0] = st.cx + st.rx * v.u;
        out[1] = st.cy + v.h;
        out[2] = st.cz + st.rz * v.u;
        return [v.arc, st.s, (v.h - st.section.hMin) / Math.max(1, st.section.hMax - st.section.hMin), hue];
      },
      (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], margin, room.branch, stations[r]!.s),
    );
  };
  if (sides !== 'right') half('left');
  if (sides !== 'left') half('right');
  const geometry = grid.build();
  return { geometry, stations: stations.length, triangles: grid.triangleCount, minCeilingM };
}

// ───────────────────────────── 5. materials ─────────────────────────────

const materials = new WeakMap<SynShared, Map<string, THREE.Material>>();

/** One material per (shared, key): rooms with the same paint share a pipeline. */
function cached(shared: SynShared, key: string, make: () => THREE.Material): THREE.Material {
  let map = materials.get(shared);
  if (!map) materials.set(shared, (map = new Map()));
  let m = map.get(key);
  if (!m) map.set(key, (m = shared.own(make())));
  return m;
}

/** The floor of a shell's paint (the brightness rule): the wall ceiling of the course, tinted by the room's hue. */
function floorNode(shared: SynShared, hue: Node): Node {
  const trip = shared.trip;
  return worldGradeNode(trip, dmtJewelNode(hue.add(trip.dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
}

function shellMaterial(shared: SynShared, motion: CourseMotion, pattern: DmtPatternId, accent: DmtPatternId): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial(`syn:room:shell:${pattern}:${accent}`, true);
  const a: Node = T.attribute('aShell', 'vec4'); // arc (m), s (m), height 0..1, hue (turns)
  const dream = motion.dream(RIB_M);
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), a.y.div(TILE_M))), motion.blur.div(TILE_M))
      .mul(WORLD_SOFTEN).toVar();
    const band = T.floor(along.div(RIB_M)).toVar();
    const hue = a.w.add(band.mul(0.137)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      signal.assign(dmtSignalNode(
        pattern, T.vec2(a.x.div(TILE_M), along.div(TILE_M).add(dmt.a.x.mul(0.2))), px, dmt, trip.detail,
      ));
    }).Else(() => {
      signal.assign(dmtSignalNode(
        accent, T.vec2(a.x.div(TILE_M).sub(dmt.a.x.mul(0.2)), along.div(TILE_M)), px, dmt, trip.detail,
      ));
      hue.addAssign(0.35);
    });
    const paint = courseColor(trip, signal, { hue, glow: 0.2, level: 0.95 });
    const lit = T.max(paint, floorNode(shared, hue));
    return T.vec4(depthHaze(shared, lit, 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** Lit rim and ribs: tiny steady neon emitters that swell gently with the beat (neonNode). */
function neonStripMaterial(shared: SynShared, kind: 'rim' | 'rib'): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial(`syn:room:${kind}`, true);
  const a: Node = T.attribute('aNeon', 'vec3'); // s (m), across (-1..1; rims: 1 on the lower face), hue (turns)
  const period = kind === 'rim' ? SYN_PATTERNS.roomRims.periodM : RIB_M;
  m.colorNode = T.Fn(() => {
    const lamp = T.cos(a.x.mul((Math.PI * 2) / period)).mul(0.5).add(0.5);
    const strength = kind === 'rim'
      ? T.mix(T.float(0.55), T.float(1), T.smoothstep(0.35, 0.9, lamp)).mul(T.mix(T.float(1), T.float(0.65), a.y))
      : T.smoothstep(0.55, 1, T.abs(a.y)).oneMinus().mul(0.5).add(0.5);
    return T.vec4(neonNode(trip, a.z).mul(strength).mul(courseBeat(trip).mul(0.2).add(0.9)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 6. the shell, rims and ribs ─────────────────────────────

/** Lit rims along both water edges: a curb a hand high just outside each edge, glowing, with a lamp every 12 m. */
function rimGeometry(
  ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: ShellSpec, hue: number,
): THREE.BufferGeometry | null {
  const stations = stationList(ctx, room, spec, Math.min(qualityStep(ctx, spec), 5));
  const sample = createTrackSample();
  const grid = new AttrGrid([['aNeon', 3]]);
  const sides: Array<-1 | 1> = spec.sides === 'left' ? [-1] : spec.sides === 'right' ? [1] : [-1, 1];
  for (const side of sides) {
    grid.grid(
      stations.length, 4,
      (r, c, out) => {
        ctx.spline.sampleAt(room.branch, stations[r]!, 0, sample);
        const hEdge = side * sample.halfWidth * sample.bankTan;
        const u = side * (sample.halfWidth + RIM_OFFSET_M + (c < 2 ? 0 : RIM_WIDTH_M));
        const low = c === 0 || c === 3;
        out[0] = sample.cx + sample.rx * u;
        out[1] = sample.cy + hEdge + (low ? -0.35 : 0.5);
        out[2] = sample.cz + sample.rz * u;
        return [stations[r]!, low ? 1 : 0, hue];
      },
      (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], RIM_MARGIN_M, room.branch, stations[r]!),
    );
  }
  return grid.build();
}

/** Neon ribs that hug the shell every 64 m: a band across the section, set in by RIB_INSET_M where the 24 m rule leaves room. */
function ribGeometry(
  ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: ShellSpec, hue: number,
): THREE.BufferGeometry | null {
  const s0 = clamp(spec.s0 ?? 0, 0, room.length);
  const s1 = clamp(spec.s1 ?? room.length, s0, room.length);
  const segs = archSegsOf(ctx);
  const grid = new AttrGrid([['aNeon', 3]]);
  const sides = spec.sides ?? 'both';
  let k = 0;
  for (let s = s0 + RIB_M * 0.5; s < s1 - 4; s += RIB_M, k++) {
    const rows = [s - RIB_HALF_WIDTH_M, s + RIB_HALF_WIDTH_M].map((row) => stationAt(ctx, room, spec, row, segs));
    for (const which of ['left', 'right'] as const) {
      if ((which === 'left' && sides === 'right') || (which === 'right' && sides === 'left')) continue;
      // the wall and the arch, without the foot, the base and the first wall step
      const first = which === 'left' ? 3 : 0;
      const cols = rows[0]!.section[which].length - 3;
      grid.grid(
        2, cols,
        (r, c, out) => {
          const st = rows[r]!;
          const v = st.section[which][first + c]!;
          const middle = st.section.hMin + 0.45 * (st.section.hMax - st.section.hMin);
          const dx = -v.u;
          const dy = middle - v.h;
          const len = Math.hypot(dx, dy) || 1;
          const place = (inset: number): [number, number] => [v.u + (dx / len) * inset, v.h + (dy / len) * inset];
          let [u, h] = place(RIB_INSET_M);
          if (Math.abs(u) <= st.hw + 0.5 && h - u * st.bankTan < ROOM_CEILING_MIN_M + RIB_INSET_MIN_M) [u, h] = place(RIB_INSET_MIN_M);
          out[0] = st.cx + st.rx * u;
          out[1] = st.cy + h;
          out[2] = st.cz + st.rz * u;
          return [s, r === 0 ? -1 : 1, hue + k * 0.173];
        },
        (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], RIM_MARGIN_M, room.branch, rows[r]!.s),
      );
    }
  }
  return grid.build();
}

/**
 * A finished room shell for `room`: the painted shell, lit water-edge rims and neon ribs (each switchable), as meshes
 * on ctx.root. Everything obeys the rules of the module header; ShellResult.minCeilingM is the measured ceiling.
 */
export function buildShell(ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: ShellSpec = {}): ShellResult {
  const name = spec.name ?? 'shell';
  const hue = spec.hue ?? 0;
  const shell = shellGeometry(ctx, shared, room, spec);
  const meshes: THREE.Mesh[] = [];
  const pattern = spec.pattern ?? 'girih';
  const accent = spec.accent ?? 'lattice';
  if (shell.geometry) {
    const motion = courseMotion(ctx, shared);
    const material = cached(shared, `shell:${pattern}:${accent}`, () => shellMaterial(shared, motion, pattern, accent));
    meshes.push(shared.addMesh(ctx, new THREE.Mesh(shell.geometry, material), `syn:room:${room.key}:${name}`));
  }
  if (spec.rims !== false) {
    const rims = rimGeometry(ctx, shared, room, spec, hue);
    if (rims) {
      const material = cached(shared, 'rim', () => neonStripMaterial(shared, 'rim'));
      meshes.push(shared.addMesh(ctx, new THREE.Mesh(rims, material), `syn:room:${room.key}:${name}:rims`));
    }
  }
  if (spec.ribs !== false && shell.geometry) {
    const ribs = ribGeometry(ctx, shared, room, spec, hue);
    if (ribs) {
      const material = cached(shared, 'rib', () => neonStripMaterial(shared, 'rib'));
      meshes.push(shared.addMesh(ctx, new THREE.Mesh(ribs, material), `syn:room:${room.key}:${name}:ribs`));
    }
  }
  return { ...shell, meshes };
}

/** Lit rims only (an open-air route): the water edges of the whole route, or of s0..s1, glowing in `spec.hue`. */
export function buildRims(ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: ShellSpec = {}): THREE.Mesh | null {
  const geometry = rimGeometry(ctx, shared, room, spec, spec.hue ?? 0);
  if (!geometry) return null;
  const material = cached(shared, 'rim', () => neonStripMaterial(shared, 'rim'));
  return shared.addMesh(ctx, new THREE.Mesh(geometry, material), spec.name ? `syn:room:${room.key}:${spec.name}:rims` : `syn:room:${room.key}:rims`);
}

// ───────────────────────────── 6b. painted rails over the marble parapet ─────────────────────────────

/**
 * WHY THIS EXISTS. The terrain builds every hard wall of the cathedral zone (main s 3330 to the vortex, and the Mirror World and
 * the Organ Pipes' tail that run through it) as a low parapet of beige MARBLE (terrainStyle.ts), whose ashlar courses read as light
 * wooden planks against the painted world. The terrain is not this module's to restyle, so a rail is painted over it: a sleeve
 * on the parapet's inner face with a glowing cap, in the course's own neon style.
 *
 * THE RAIL. On each hard-walled bank: a face that stands RAIL_FACE_IN_M inside the water edge (so it covers the terrain's rock noise
 * and never z-fights it), from RAIL_FOOT_M under the water to RAIL_HEIGHT_M over it, painted with the faint lattice of the shell in
 * the bank's family (azure on the left, magenta on the right: the colours of the water rims and the crest lines of edges.ts), one thin
 * neon stripe across it, and a RAIL_CAP_M wide cap on top that blazes in the bank's neon. Nothing in it varies along the course except
 * the faint paint (the registered `roomShell` pattern, blurred by speed like the shell), so a rail at a boat's side can never
 * flicker past: the stripe and the cap are constant. It is built only where the layout has a HARD wall and the terrain has not been
 * omitted, and a quad that touches another channel's clear volume (a mouth, a merge) is left out. One mesh.
 */
/** Height of the rail over the water edge (the terrain's parapet is SYN_PARAPET_M = 3.2), m. */
export const RAIL_HEIGHT_M = 3.5;
/**
 * The face stands this far inside the water edge, m (the course's rule: nothing solid in a channel's volume, with 0.1 m of slack; a 3 m
 * chord on an R45 bend cuts in 0.025 m more), and starts this far under it. The terrain's rock noise reaches a hand inside the edge in
 * places, so the face is drawn with a depth bias that wins over it.
 */
export const RAIL_FACE_IN_M = 0.06;
export const RAIL_FOOT_M = 1.4;
/** Width of the cap past the face, m. */
export const RAIL_CAP_M = 2.2;
/** Where the neon stripe crosses the face, as a share of the face (0 the foot, 1 the cap), and its half width. */
/** How far a rail keeps from another channel, m: NEGATIVE, so that a bank two lanes share (the tomb corridor where the Organ Pipes plunge in) keeps its rail and only a lane that is more than 0.1 m inside its footprint takes it away (the course's intrusion rule). */
const RAIL_MARGIN_M = -0.1;
/** Metres between the stations of a rail: a chord on an R45 bend cuts in 0.025 m. */
export const RAIL_STEP_M = 3;
const RAIL_STRIPE_AT = 0.64;
const RAIL_STRIPE_HALF = 0.028;
/** The jewel (palette turns) of the left and right rail: azure, magenta. */
export const RAIL_HUE_LEFT = 0.43;
export const RAIL_HUE_RIGHT = 0.1;

export interface RailSpec {
  /** Mesh name suffix (`syn:room:<key>:<name>`). */
  name?: string;
  s0?: number;
  s1?: number;
  /** Metres between stations: at most RAIL_STEP_M (a straight piece between two stations cuts a bend). */
  step?: number;
  sides?: ShellSides;
}

function railMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial('syn:room:rail', true);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -8;
  m.polygonOffsetUnits = -8;
  const a: Node = T.attribute('aRail', 'vec4'); // along s (m), face 0..1 (cap above 1), side -1 | 1, hue (turns)
  m.colorNode = T.Fn(() => {
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), a.y)), motion.blur.div(TILE_M)).mul(WORLD_SOFTEN).toVar();
    const signal = dmtSignalNode(
      'lattice', T.vec2(a.x.div(TILE_M), a.y.mul(0.35)), px, dmt, trip.detail,
    );
    // the bank's own family of hues (a narrow palette round azure on the left and magenta on the right, the slow hue drift of the course
    // cancelled): a left rail is always cyan-blue and a right one always pink-violet, like the water's rims, never olive
    const family = T.vec2(a.w, 0.16);
    const paint = courseColor(trip, signal, { palette: family, hue: dmt.hue.negate(), glow: 0.2, level: 0.95 });
    const lit = T.max(paint, floorNode(shared, a.w.sub(dmt.hue)));
    // the bank's own neon, fixed in hue (the course's slow hue drift is cancelled): azure left, magenta right
    const neon = neonNode(trip, a.w.sub(dmt.hue));
    const stripe = T.smoothstep(RAIL_STRIPE_HALF, RAIL_STRIPE_HALF * 0.4, T.abs(a.y.sub(RAIL_STRIPE_AT)));
    const cap = T.smoothstep(0.985, 1.0, a.y);
    const body = T.mix(lit, neon.mul(0.8), stripe);
    const color = T.mix(body, neon.mul(0.95), cap);
    return T.vec4(depthHaze(shared, color, 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The rail's geometry: a face and a cap per side, along `room` (s0..s1), with every quad that touches another channel left out. */
function railGeometry(ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: RailSpec): THREE.BufferGeometry | null {
  const step = Math.min(spec.step ?? RAIL_STEP_M, RAIL_STEP_M);
  const stations = span(clamp(spec.s0 ?? 0, 0, room.length), clamp(spec.s1 ?? room.length, 0, room.length), step);
  const sample = createTrackSample();
  const grid = new AttrGrid([['aRail', 4]]);
  const sides: Array<-1 | 1> = spec.sides === 'left' ? [-1] : spec.sides === 'right' ? [1] : [-1, 1];
  // (past the face, over the edge water, face share): the face from the foot to the lip, then the cap across the crest. They are two
  // strips, so that a cap that touches another channel (a thin wall between two lanes) does not take the face with it.
  const section: ReadonlyArray<readonly [number, number, number]> = [
    [-RAIL_FACE_IN_M, -RAIL_FOOT_M, 0],
    [-RAIL_FACE_IN_M, RAIL_HEIGHT_M, 1],
    [RAIL_CAP_M, RAIL_HEIGHT_M, 1.4],
  ];
  // only a hard wall has a parapet, and nothing is built where the terrain has been left open
  const wanted: boolean[] = [];
  const hw: number[] = [];
  const heading: number[] = [];
  for (const s of stations) {
    ctx.spline.sampleAt(room.branch, s, 0, sample);
    wanted.push(sample.wall === 'hard' && !isOmittedRow(room.branch, s));
    hw.push(sample.halfWidth);
    heading.push(Math.atan2(sample.tx, sample.tz));
  }
  // a face stands beyond the widest edge of its own row and the two beside it, plus how far the straight chord to the next row cuts in on a
  // bend (as edges.ts does for its marks): where the channel widens or turns quickly a chord between two rows never passes inside the water
  const turn = (x: number, y: number): number => {
    const d = Math.abs(x - y) % (Math.PI * 2);
    return d > Math.PI ? Math.PI * 2 - d : d;
  };
  const reach = stations.map((s, i) => {
    const prev = Math.max(0, i - 1);
    const next = Math.min(stations.length - 1, i + 1);
    const chord = Math.max(s - stations[prev]!, stations[next]! - s);
    return Math.max(hw[prev]!, hw[i]!, hw[next]!) + (chord * Math.max(turn(heading[prev]!, heading[i]!), turn(heading[i]!, heading[next]!))) / 8;
  });
  for (const side of sides) {
    for (const first of [0, 1]) {
      grid.grid(
        stations.length, 2,
        (r, c, out) => {
          ctx.spline.sampleAt(room.branch, stations[r]!, 0, sample);
          const [du, dh, v] = section[first + c]!;
          const u = side * (reach[r]! + du);
          out[0] = sample.cx + sample.rx * u;
          out[1] = sample.cy + side * reach[r]! * sample.bankTan + dh;
          out[2] = sample.cz + sample.rz * u;
          return [stations[r]!, v, side, side < 0 ? RAIL_HUE_LEFT : RAIL_HUE_RIGHT];
        },
        (r, _c, p) => wanted[r]! && !shared.clear.blockedByOthers(p[0], p[1], p[2], RAIL_MARGIN_M, room.branch, stations[r]!),
      );
    }
  }
  return grid.build();
}

/** The painted neon rail over a route's (or the main loop's) marble parapets; null when there is no hard wall to dress. */
export function buildRails(ctx: BuildContext, shared: SynShared, room: ShellTarget, spec: RailSpec = {}): THREE.Mesh | null {
  const geometry = railGeometry(ctx, shared, room, spec);
  if (!geometry) return null;
  const motion = courseMotion(ctx, shared);
  const material = cached(shared, 'rail', () => railMaterial(shared, motion));
  return shared.addMesh(ctx, new THREE.Mesh(geometry, material), `syn:room:${room.key}:${spec.name ?? 'rails'}`);
}

/** Point lights along the route (the pool lights the nearest few of everything): `count` at even fractions, 12 m up. */
export function roomLights(
  ctx: BuildContext, room: ShellTarget & { readonly catastrophe?: string | null }, count: number, color: string,
  intensity = 1500, distance = 90,
): void {
  const frame = {} as TrackFrame;
  const gate = roomGate(ctx, room);
  for (let i = 0; i < count; i++) {
    ctx.frame(room.branch, (room.length * (i + 0.5)) / count, 0, 12, frame);
    ctx.lights.add({
      x: frame.x, y: frame.y, z: frame.z, color, intensity, distance,
      // a room that does not exist yet casts no light
      ...(gate.catastrophe === null ? {} : { pulse: () => (gate.open ? 1 : 0) }),
    });
  }
}

/** What a stub builds until its part lands: an enclosed room (shell, rims, ribs) or an open route (lit rims), and two lights. */
export interface DefaultRoomOptions {
  hue: number;
  color?: string;
  /** false: lit rims only. Otherwise the profile of the shell. */
  shell?: Partial<RoomProfile> | false;
  pattern?: DmtPatternId;
  accent?: DmtPatternId;
}

export function buildDefaultRoom(ctx: BuildContext, shared: SynShared, room: ShellTarget, opts: DefaultRoomOptions): void {
  if (opts.shell === false) {
    buildRims(ctx, shared, room, { hue: opts.hue });
  } else {
    buildShell(ctx, shared, room, {
      hue: opts.hue, profile: opts.shell ?? {}, ...(opts.pattern ? { pattern: opts.pattern } : {}),
      ...(opts.accent ? { accent: opts.accent } : {}),
    });
  }
  roomLights(ctx, room, 2, opts.color ?? SYN.cyan);
}

// ───────────────────────────── 7. a room that does not exist yet ─────────────────────────────

/** Is a route's catastrophe over? True always for a route without one. */
export interface RoomGate {
  /** The catastrophe that opens the room, or null for a room that always exists. */
  readonly catastrophe: string | null;
  readonly open: boolean;
  /** Hide these until the room opens and show them then (an object with userData.alwaysVisible is left alone). */
  watch(objects: readonly THREE.Object3D[]): void;
}

class Gate implements RoomGate {
  open: boolean;
  private readonly watched: THREE.Object3D[] = [];

  constructor(readonly catastrophe: string | null) {
    this.open = catastrophe === null;
  }

  watch(objects: readonly THREE.Object3D[]): void {
    if (this.catastrophe === null) return;
    for (const o of objects) {
      if (o.userData.alwaysVisible === true) continue;
      this.watched.push(o);
      o.visible = this.open;
    }
  }

  set(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    for (let i = 0; i < this.watched.length; i++) this.watched[i]!.visible = open;
  }
}

const OPEN_GATE = new Gate(null);
const gates = new WeakMap<object, Map<string, Gate>>();

/**
 * The gate of `room`: one per catastrophe per runtime, driven by the world state the runtime hands every DynamicPart
 * (phase 2 = it has landed; no world, as in a menu, is closed). A room without a catastrophe has an always-open gate.
 */
export function roomGate(ctx: BuildContext, room: { readonly catastrophe?: string | null }): RoomGate {
  const id = room.catastrophe ?? null;
  if (id === null) return OPEN_GATE;
  let map = gates.get(ctx.root);
  if (!map) gates.set(ctx.root, (map = new Map()));
  let gate = map.get(id);
  if (!gate) {
    const made = new Gate(id);
    map.set(id, (gate = made));
    const index = ctx.layout.catastrophes.findIndex((c) => c.id === id);
    ctx.addDynamic({
      update(_dt, _time, _camera, world): void {
        made.set(index >= 0 && world !== null && world.catastrophes[index]?.phase === 2);
      },
      dispose(): void { map?.delete(id); },
    });
  }
  return gate;
}

// ───────────────────────────── 7b. the lotus sigil: one reading for every mouth ─────────────────────────────

/** Petals of every sigil and of the counter lotus in the lagoon. */
export const SIGIL_PETAL_COUNT = 10;

/**
 * HOW A SIGIL READS (design 5.1, "a lotus mark with N lit petals matching its petal on the counter"): the mark has ten petals,
 * and the first `sigilLitCount(petal)` of them, counting from the top and going clockwise, are lit: petal + 1 of the ten for a
 * route whose petal on the counter lotus is `petal` (0..9). A route builder lights petals with `sigilPetalLit(k, petal)`, so
 * the nine mouths speak the same language and a player who has learnt one reads all of them on the first lap.
 */
export function sigilLitCount(petal: number): number {
  return clamp(Math.round(petal) + 1, 1, SIGIL_PETAL_COUNT);
}

/** Is petal `k` (0 = the top, clockwise) of the sigil of a route whose counter petal is `petal` lit? */
export function sigilPetalLit(k: number, petal: number): boolean {
  return k >= 0 && k < sigilLitCount(petal);
}

// ───────────────────────────── 8. the budget: culled by distance as one room ─────────────────────────────

export interface RoomCull {
  /** The meshes now culled together. */
  objects: THREE.Mesh[];
  bounds: PartBounds;
}

/**
 * Hide every mesh in `roots` beyond `cullDist` metres of their joint bounding sphere (budget package, PartBounds). The
 * sphere is the world bounds of the meshes as they stand: an animated part that moves farther than that must register its
 * own `bounds` (explicit bounds of an earlier DynamicPart win). null when there is nothing to cull. The part registered here
 * does nothing per frame.
 *
 * A MESH THAT MOVES BY ITS OWN MATRIX (a rigid body whose position, rotation or scale is set per frame, not a shader or an
 * InstancedMesh) MUST SET `userData.budgetIgnore = true` and gate itself by the camera's distance (interiors/rabbit.ts does).
 * BudgetPass turns the room's sphere into the mesh's LOCAL space once, with the matrix it has at build time, so the sphere
 * then rides along with the mesh and the mesh is culled as soon as it has moved far from where it was built. A mesh with
 * `budgetIgnore` is left out of the room here (it is not hidden with it, nor by a gate). Meshes moved by vertex shader or
 * per-instance matrices (every other animated part of the rooms) are fine.
 */
export function cullAsRoom(
  ctx: BuildContext, roots: readonly THREE.Object3D[], cullDist: number = ROOM_CULL_M,
): RoomCull | null {
  const objects: THREE.Mesh[] = [];
  for (const root of roots) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.budgetIgnore) objects.push(mesh);
    });
  }
  if (objects.length === 0) return null;
  ctx.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const one = new THREE.Box3();
  for (const o of objects) {
    one.setFromObject(o);
    if (!one.isEmpty()) box.union(one);
  }
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const bounds: PartBounds = {
    x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius + 2, cullDist, objects,
  };
  const part: DynamicPart = { update(): void {}, dispose(): void {}, bounds };
  ctx.addDynamic(part);
  return { objects, bounds };
}

/** Run `build` and cull everything it added to ctx.root as one room. The registries do this for every builder. */
export function withRoomCulling(ctx: BuildContext, build: () => void, cullDist: number = ROOM_CULL_M): RoomCull | null {
  const before = new Set<THREE.Object3D>(ctx.root.children);
  build();
  return cullAsRoom(ctx, ctx.root.children.filter((c) => !before.has(c)), cullDist);
}
