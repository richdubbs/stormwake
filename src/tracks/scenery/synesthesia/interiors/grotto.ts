/**
 * SECRET B, THE LAVA LAMP GROTTO: the room (docs/tracks/synesthesia-ride-design.md, section 3.1 B; build part 14).
 *
 * WHERE IT IS. Branch 'lava-lamp-grotto' (found by its secret id), about 320 m, half width 12 to 22. It leaves the LEFT wall of
 * the Tie-Dye Half-Pipe at the first bend: the doorway (s 660-745) lies behind the layout's curtain of painted falls (a
 * `waterfall` curtain, art by neon/curtains.ts: columns of tie-dye that all run down but one that runs UP). Do not turn; drive
 * through the falls. Behind them is the throat, then the lava-lamp hall (44 m of water, 60 m of dome), then a neck that bursts
 * out through the canyon wall into the half-pipe again (an 80 m parallel run-out).
 *
 * WHAT THIS FILE BUILDS (all of it world geometry lit by the course's own light; nothing is a screen effect)
 *  1. THE SHELL. The kit's cross-section swept along the route (ceiling 24 m or more over the water, every vertex inside any
 *     channel's clear volume left out), but one side at a time: where the half-pipe's own water runs close beside the room the wall
 *     on that side stands just short of it (no dome floats over the river); on the free side the hall has 13 m of ledge. Painted by
 *     a shader of its own: a faint DMT base, and over it a field of slow LAVA BLOBS (metaballs on a lattice, one cell every
 *     SYN_PATTERNS.lavaBlobs.periodM along the route) that drift round the walls and swell with the beat, and a glow at the foot of
 *     the wall. A throat with a low crown, a hall with a crown 60 m over the water, a neck whose roof peels back (closure falls to a lip)
 *     where the wall is broken through. The sweep winds its triangles so that their front faces look OUT: the shader paints the
 *     outside (what the half-pipe's boats see) as dark cooled crust and only the inside lit, so the room reads as a glow in the rock.
 *  2. THE WAX. Real blobs of lava-lamp wax: columns (three blobs to a column) that rise out of the molten shelf beside the water,
 *     stretch, pinch off and cool along the wall, and giants that float in the dome above 24 m. One instanced mesh animated in its
 *     vertex shader. Their clock runs faster with the mids (position and size only: the mids never reach a colour). They are big and
 *     bright, so they keep the registry's rhythm: one column a side, or one giant, only every 50 m or more along the route (the
 *     crowd of the room is the walls' lattice, which is a registered pattern).
 *  3. THE SHELF. A glowing molten strip each side of the hall that has room for one, level with the terrain's parapet and out past
 *     it to the wall (SHELF_LIFT_M over the water edge): the heater at the foot of the lamp.
 *  4. THE LIPS. Molten rings at the kit's 64 m rib rhythm (the mouth ring just inside the doorway, the hall's, the neck's, the lip
 *     of the burst) and the lotus SIGIL over the mouth (ten petals, petal + 1 of them lit: the clue language, section 5.1).
 *  5. THE BURST. Where the neck meets the half-pipe the wall is broken outward: shards flung forward and outward from the last
 *     ring, molten at their tips, and embers thrown out along the run-out. A shard stands only where the clear volumes of every
 *     channel leave it room.
 *  6. THE CLUE. Stray notes (SYN_PATTERNS.notes, 12 m apart) drift along the half-pipe's water into the doorway. Lights: warm along
 *     the route, magenta and gold in the hall, a spill of orange outside the falls.
 *
 * THE RULES OF THE COURSE THAT HOLD HERE (tests/ride-interior-grotto.test.ts checks each)
 *  - every static mesh is out of every channel's clear volume and the ceiling over any water is 24 m or more; the moving wax is
 *    planned so that its whole envelope, at every phase, is out of them too.
 *  - the room is never darker than the river it leaves: the shell paint is held to the kit's floor (ROOM_FLOOR_SHARE).
 *  - no strobe: the wax moves at most WAX_SPEED_MAX_MPS; the blob lattice is the registered lavaBlobs pattern (80 m, 1.6 Hz at
 *    125 m/s) and its blobs drift only across the direction of travel; the beat only swells sizes. No overlay, no text.
 *  - budget: eight meshes, about 5 000 triangles at High, culled by distance as one room by the registry.
 *
 * The registry (interiors/index.ts) imports `buildGrottoInterior` by name; the rest is exported for the tests.
 */
import * as THREE from 'three/webgpu';
import { PATTERN_MAX_HZ, PATTERN_TRAVEL_MPS } from '../../../../core/flashSafety';
import { clamp, lerp, saturate, smoothstep } from '../../../../core/math';
import { createTrackSample, type TrackSample } from '../../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import {
  AttrGrid, CLEAR_H, MAX_MARGIN, SYN, SYN_PATTERNS, additiveMaterial, beatSwellNode, courseMotion, depthHaze, distanceFade, governed,
  neonNode, opaqueMaterial, span, trackPoint, type CourseMotion, type SynShared, type V3,
} from '../synKit';
import {
  RIM_OFFSET_M, RIM_WIDTH_M, ROOM_FLOOR_SHARE, ROOM_MIN_GAP_M, ROOM_PROFILE, buildRims, roomLights, roomSection,
  type InteriorBuilder, type RoomInfo, type RoomProfile, type RoomSection, type SectionVertex,
} from './kit';

// ───────────────────────────── 1. numbers ─────────────────────────────

/** Palette turns of the room: the hot end of the jewel wheel (gold 0.8, vermilion 0.9). It rides the course's own hue. */
export const GROTTO_HUE = 0.86;
/** The lamp's own lattice: one blob cell every `periodM` metres along the route (the registered pattern), CELL_ARC_M across. */
export const LAVA = SYN_PATTERNS.lavaBlobs;
export const CELL_ARC_M = 38;
/**
 * A blob's centre stays in the middle (1 - BLOB_JITTER_S) of its cell along the route, so two blobs are never nearer than
 * (1 - BLOB_JITTER_S) x the pattern's period: the rhythm a boat sees stays under the registry's 2.5 Hz at 125 m/s. It drifts across the
 * route (never along it) by at most BLOB_DRIFT_SHARE of a cell, once every 2 pi / BLOB_DRIFT_RATE seconds.
 */
export const BLOB_JITTER_S = 0.24;
export const BLOB_DRIFT_SHARE = 0.2;
export const BLOB_DRIFT_RATE = 0.12;
/** The fastest a blob of the wall's lattice moves across the route, m/s. */
export const BLOB_DRIFT_MPS = BLOB_DRIFT_SHARE * CELL_ARC_M * BLOB_DRIFT_RATE;
/** Metres per tile of the faint DMT base of the walls. */
const TILE_M = 15;
/** The kit's rib rhythm (the registered pattern's own period). */
const RING_M = SYN_PATTERNS.roomRibs.periodM;

/** How the shell, rings, pools and shards are told apart in the shader: the z of `aShell` (wall paint uses 0..1 for its height). */
export const MODE = { wall: 0, pool: 2, lip: 3, sigilDim: 4, shard: 5 } as const;

/** Wax: seconds for one rise at rest, and how much the mids add to the clock's rate (cycles per second at full mids). */
export const WAX_RISE_S = 26;
export const WAX_MIDS_RATE = 1 / 60;
/** The fastest any wax moves, m/s: the rise of the tallest column at the fastest clock stays far under a strobe. */
export const WAX_SPEED_MAX_MPS = 4;
/** What the shader does to the radius: the body wobbles up to 14 % and the beat swells it up to 6 %. */
export const WAX_BODY_MAX = 1.2;
/** How far a wax body sways sideways, m. */
export const WAX_SWAY_M = 0.3;

const poseScratch = { lift: 0, grow: 0, sxz: 1, sy: 1 };
/**
 * The envelope of a column's body at rise fraction `t` (0..1): how far it has risen (as a fraction of the rise), how much of its radius
 * it has grown, and the scale of its sphere sideways (sxz) and up (sy). The shader computes exactly this.
 */
export function columnPose(t: number, out: { lift: number; grow: number; sxz: number; sy: number } = poseScratch): typeof out {
  const f = t - Math.floor(t);
  const grow = smoothstep(0, 0.16, f) * (1 - smoothstep(0.8, 1, f));
  const sy = 1 + 0.45 * Math.sin(Math.PI * f) - 0.25 * (1 - smoothstep(0, 0.25, f));
  out.lift = f;
  out.grow = grow;
  out.sy = sy;
  out.sxz = 1 / Math.sqrt(sy);
  return out;
}

/** The widest and the tallest a column's body gets, in radii, measured over the whole rise (and with the wobble). */
export const WAX_EXTENT = (() => {
  let xz = 0;
  let y = 0;
  const pose = { lift: 0, grow: 0, sxz: 1, sy: 1 };
  for (let i = 0; i <= 1000; i++) {
    columnPose(i / 1000, pose);
    xz = Math.max(xz, pose.grow * pose.sxz);
    y = Math.max(y, pose.grow * pose.sy);
  }
  return { xz: xz * WAX_BODY_MAX, y: y * WAX_BODY_MAX };
})();

/** How far a column keeps from the rim of the water edge (past the rim curb and the terrain's parapet), m. */
export const WAX_LEDGE_GAP_M = RIM_OFFSET_M + RIM_WIDTH_M + 0.6;
/** How far a column may press into the wall, as a share of its radius: not at all (the shell is one thin sheet; the outside shows it). */
export const WAX_EMBED = 0;
/** Giants bob this far up and down, m. */
export const GIANT_BOB_M = 1.8;
/**
 * The molten shelf: a strip of glowing rock along each side of the hall, SHELF_LIFT_M over the water edge (the height of the
 * terrain's parapet plateau, which runs 2 to 7 m outside the edge, and a little over it), from POOL_FROM_M outside the edge to the wall.
 * It is the foot of the lamp: the wax is born on it. Over the parapet the boat would not see it, so it stands out past it.
 */
export const SHELF_LIFT_M = 3.55;
export const POOL_FROM_M = 6.5;
/** The widest ledge beside the water the hall has, m, and how far its wall keeps from another channel's water, m. */
export const GAP_MAX_M = 13;
export const GAP_KEEP_M = 2.4;
/** Rings stand this far proud of the shell toward the hall's middle, m, and are this wide, m. */
const RING_INSET_M = 0.55;
const RING_WIDTH_M = 1.9;
/** The sigil: radius of the lotus, m, and its petals; the dome keeps this far behind it free of giants, m. */
export const SIGIL_RADIUS_M = 4.6;
export const SIGIL_CLEAR_M = 45;
/** Lit petals are gold (the colour of a secret's prize) and dim ones a deep violet: both read against the orange of the room. */
export const SIGIL_LIT_HUE = 0.79;
export const SIGIL_DIM_HUE = 0.22;
export const SIGIL_PETALS = 10;
/** Margin a rim, ring or shard keeps from another channel's clear volume, m (the kit's). */
const MARGIN_M = 1.5;

// ───────────────────────────── 2. where things are along the route ─────────────────────────────

/** The stations of the room, in route distance (m), found from the geometry so that they follow the route if it is retuned. */
export interface GrottoStations {
  /** First station whose centre line stands beyond the parent's wall on the doorway side: the mouth proper. */
  readonly mouthS: number;
  /** The widened hall: half width 72 % of the widest or more. */
  readonly hallS0: number;
  readonly hallS1: number;
  /** Where the centre line comes back inside the parent's water: the wall is broken through. */
  readonly breachS: number;
  /** The shell's range. */
  readonly shellS0: number;
  readonly shellS1: number;
  /** The mouth ring (the first ring) and the sigil's place just before it. */
  readonly ringS0: number;
}

interface ParentCut { u: number; hw: number }

/** Lateral offset (+ right) of world point (x, z) in the parent's frame at its nearest node (within a window), and its half width. */
function parentCut(ctx: BuildContext, parent: number, s0: number, s1: number, x: number, z: number, out: ParentCut): ParentCut {
  let best = Infinity;
  let at = ctx.spline.samples(parent)[0]!;
  for (const n of ctx.spline.samples(parent)) {
    if (n.s < s0 || n.s > s1) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < best) { best = d; at = n; }
  }
  out.u = (x - at.x) * at.rx + (z - at.z) * at.rz;
  out.hw = at.w;
  return out;
}

export function grottoStations(ctx: BuildContext, room: RoomInfo): GrottoStations {
  const nodes = ctx.spline.samples(room.branch);
  const side = room.door[2];
  const w0 = room.door[0] - 140;
  const w1 = room.door[1] + 260;
  const cut: ParentCut = { u: 0, hw: 0 };
  const length = room.length;
  let mouthS = length * 0.17;
  for (const n of nodes) {
    parentCut(ctx, room.parent, w0, w1, n.x, n.z, cut);
    if (cut.u * side > cut.hw + 0.5) { mouthS = n.s; break; }
  }
  let widest = 0;
  for (const n of nodes) widest = Math.max(widest, n.w);
  let hallS0 = length * 0.26;
  let hallS1 = length * 0.62;
  const wide = nodes.filter((n) => n.w >= widest * 0.72 && n.s > mouthS);
  if (wide.length > 1) { hallS0 = wide[0]!.s; hallS1 = wide[wide.length - 1]!.s; }
  let breachS = length * 0.68;
  for (const n of nodes) {
    if (n.s <= hallS1) continue;
    parentCut(ctx, room.parent, w0, w1, n.x, n.z, cut);
    if (cut.u * side < cut.hw) { breachS = n.s; break; }
  }
  breachS = Math.max(breachS, hallS1 + 6);
  return {
    mouthS, hallS0, hallS1, breachS, shellS0: Math.max(0, mouthS - 20), shellS1: Math.min(length, breachS + 14),
    ringS0: mouthS + 14,
  };
}

export type ProfileFn = (s: number, hw: number) => Partial<RoomProfile>;

/**
 * The shell's profile along the route: a throat with a low crown, the hall (a crown about 60 m over the water and 13 m of ledge
 * beside the water, where the wax stands), and a neck whose roof peels back and whose walls splay where the wall is broken through.
 */
export function grottoProfile(st: GrottoStations): ProfileFn {
  return (s: number): Partial<RoomProfile> => {
    const hall = smoothstep(st.mouthS + 6, st.hallS0 + 8, s) * (1 - smoothstep(st.hallS1 - 8, st.breachS - 6, s));
    const burst = smoothstep(st.breachS - 22, st.breachS + 10, s);
    return {
      crownH: lerp(lerp(36, 62, hall), 44, burst),
      spring: lerp(0.6, 0.55, hall),
      wallGap: lerp(4, GAP_MAX_M, hall) + 6 * burst,
      squareness: lerp(2.9, 2.3, hall),
      closure: lerp(1, 0.5, burst),
    };
  };
}

/** Everything a piece of the room needs to know about it. */
export interface Hall {
  readonly ctx: BuildContext;
  readonly shared: SynShared;
  readonly room: RoomInfo;
  readonly st: GrottoStations;
  readonly profile: ProfileFn;
}

export function makeHall(ctx: BuildContext, shared: SynShared, room: RoomInfo): Hall {
  const st = grottoStations(ctx, room);
  return { ctx, shared, room, st, profile: grottoProfile(st) };
}

// ───────────────────────────── 3. the cross-section, as numbers ─────────────────────────────

/** A station of the shell: the centre-line frame and its section (the wall of each side may stand at its own distance). */
export interface GrottoStation {
  s: number;
  cx: number; cy: number; cz: number;
  rx: number; rz: number;
  tx: number; ty: number; tz: number;
  hw: number;
  bankTan: number;
  section: RoomSection;
}

export const archSegsOf = (ctx: BuildContext): number => Math.max(8, Math.round(16 * ctx.q.detail));

const scratchSample: TrackSample = createTrackSample();

/**
 * Metres of free ground beyond the water edge of `side` at a station, up to GAP_MAX_M: where the parent's water begins. The wall
 * on that side stands GAP_KEEP_M short of it (once the parent is nearer than the hall's whole ledge), so that no dome floats over
 * the half-pipe's river.
 */
export function freeGapM(hall: Hall, q: TrackSample, side: -1 | 1): number {
  const { ctx, room } = hall;
  const cut: ParentCut = { u: 0, hw: 0 };
  for (let g = 0.5; g <= GAP_MAX_M; g += 0.5) {
    const u = side * (q.halfWidth + g);
    parentCut(ctx, room.parent, room.door[0] - 140, room.door[1] + 260, q.cx + q.rx * u, q.cz + q.rz * u, cut);
    if (Math.abs(cut.u) <= cut.hw) return g - 0.5;
  }
  return GAP_MAX_M;
}

export function stationAt(hall: Hall, s: number): GrottoStation {
  const q = scratchSample;
  hall.ctx.spline.sampleAt(hall.room.branch, s, 0, q);
  const nominal: RoomProfile = { ...ROOM_PROFILE, ...hall.profile(s, q.halfWidth) };
  const segs = archSegsOf(hall.ctx);
  const gapOf = (side: -1 | 1): number => {
    const free = freeGapM(hall, q, side);
    return free >= GAP_MAX_M ? nominal.wallGap : clamp(free - GAP_KEEP_M, ROOM_MIN_GAP_M, Math.max(ROOM_MIN_GAP_M, nominal.wallGap));
  };
  const a = roomSection(q.halfWidth, q.bankTan, { ...nominal, wallGap: gapOf(-1) }, segs);
  const b = roomSection(q.halfWidth, q.bankTan, { ...nominal, wallGap: gapOf(1) }, segs);
  // the two halves meet at the crown, which is the same height in both; the paint's arc runs on unbroken across it
  const shift = a.left[a.left.length - 1]!.arc - b.left[b.left.length - 1]!.arc;
  const section: RoomSection = {
    left: a.left, right: b.right.map((v) => ({ u: v.u, h: v.h, arc: v.arc + shift })),
    minCeilingM: Math.min(a.minCeilingM, b.minCeilingM), hMin: Math.min(a.hMin, b.hMin), hMax: Math.max(a.hMax, b.hMax),
  };
  return {
    s, cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, tx: q.tx, ty: q.ty, tz: q.tz, hw: q.halfWidth, bankTan: q.bankTan, section,
  };
}

/** The wall of one side as a polyline of (u, h) from the foot to the crown. */
const halfOf = (section: RoomSection, side: -1 | 1): readonly SectionVertex[] =>
  (side < 0 ? section.left : section.right.slice().reverse());

/** Height of the arch over lateral offset `u` (the section's ceiling there), or -Infinity where the section has no roof there. */
export function archHeightAt(section: RoomSection, u: number): number {
  const pts = halfOf(section, u < 0 ? -1 : 1);
  const x = Math.abs(u);
  let best = -Infinity;
  for (let i = 4; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const lo = Math.min(Math.abs(a.u), Math.abs(b.u));
    const hi = Math.max(Math.abs(a.u), Math.abs(b.u));
    if (x < lo - 1e-9 || x > hi + 1e-9) continue;
    const t = hi - lo < 1e-9 ? 0 : (x - Math.abs(a.u)) / (Math.abs(b.u) - Math.abs(a.u));
    best = Math.max(best, lerp(a.h, b.h, clamp(t, 0, 1)));
  }
  return best;
}

/** Half width of the hall at height `h` on one side (0 above the crown). */
export function wallExtentAt(section: RoomSection, side: -1 | 1, h: number): number {
  const pts = halfOf(section, side);
  let best = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const lo = Math.min(a.h, b.h);
    const hi = Math.max(a.h, b.h);
    if (h < lo - 1e-9 || h > hi + 1e-9) continue;
    const t = hi - lo < 1e-9 ? 0 : (h - a.h) / (b.h - a.h);
    best = Math.max(best, Math.abs(lerp(a.u, b.u, clamp(t, 0, 1))));
  }
  return best;
}

/** Is (u, h) inside the hall: under the arch and inside the wall of its side? `slack` m lets a body press into the wall. */
export function insideSection(section: RoomSection, u: number, h: number, slack = 0): boolean {
  const side: -1 | 1 = u < 0 ? -1 : 1;
  if (Math.abs(u) > wallExtentAt(section, side, h) + slack) return false;
  const roof = archHeightAt(section, u);
  return roof === -Infinity ? true : h <= roof + slack;
}

/** Height of the molten shelf on one side, relative to the centre-line water, m: over the water edge of that side. */
export function shelfHeightAt(stn: Pick<GrottoStation, 'hw' | 'bankTan'>, side: -1 | 1): number {
  return side * stn.hw * stn.bankTan + SHELF_LIFT_M;
}

/** The shell: the section swept along the route, as one geometry with the kit's attributes (arc m, s m, height 0..1, hue). */
export interface ShellSweep {
  geometry: THREE.BufferGeometry | null;
  stations: number;
  /** Lowest ceiling over the local water among the stations, m. */
  minCeilingM: number;
}

export function shellSweep(hall: Hall): ShellSweep {
  const { ctx, shared, room, st } = hall;
  const q = ctx.q.quality;
  const step = q === 'ultra' ? 6 : q === 'high' ? 8 : q === 'medium' ? 12 : 16;
  const stations = span(st.shellS0, st.shellS1, step).map((s) => stationAt(hall, s));
  const grid = new AttrGrid([['aShell', 4]]);
  // a triangle is as long as the station step: one that straddles the edge of another channel must be left out too
  const margin = clamp(step * 0.75 + 1, 2, MAX_MARGIN);
  let minCeilingM = Infinity;
  for (const stn of stations) minCeilingM = Math.min(minCeilingM, stn.section.minCeilingM);
  for (const which of ['left', 'right'] as const) {
    const cols = stations[0]?.section[which].length ?? 0;
    if (cols < 2) continue;
    grid.grid(
      stations.length, cols,
      (r, c, out) => {
        const stn = stations[r]!;
        const v = stn.section[which][c]!;
        out[0] = stn.cx + stn.rx * v.u;
        out[1] = stn.cy + v.h;
        out[2] = stn.cz + stn.rz * v.u;
        return [v.arc, stn.s, (v.h - stn.section.hMin) / Math.max(1, stn.section.hMax - stn.section.hMin), GROTTO_HUE];
      },
      (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], margin, room.branch, stations[r]!.s),
    );
  }
  return { geometry: grid.build(), stations: stations.length, minCeilingM };
}

// ───────────────────────────── 4. the wax: plan ─────────────────────────────

export interface WaxBlob {
  readonly kind: 'column' | 'giant';
  /** Column: the centre at birth, in the pool. Giant: the centre it bobs about. World metres. */
  readonly x: number; readonly y: number; readonly z: number;
  /** Column: metres of rise. Giant: metres of bob. */
  readonly rise: number;
  readonly radius: number;
  /** 0..1 along the rise at clock 0. */
  readonly phase: number;
  readonly hue: number;
  readonly seed: number;
  /** Route coordinates, for tests: distance, lateral offset, and the height of the base above the centre-line water. */
  readonly s: number; readonly u: number; readonly h0: number;
}

/**
 * The wax is big, bright and repeated, so it keeps the registry's rhythm: two columns on one side of the hall, or two giants, are
 * never nearer along the route than the least a full-contrast big thing may be (125 m/s at 2.5 Hz: 50 m). The room does not get its
 * crowd from the wax (the walls' lattice does, and it is a registered pattern); it gets a few big blobs, three to a column.
 */
export const WAX_MIN_SPACING_M = PATTERN_TRAVEL_MPS / PATTERN_MAX_HZ;
/** Where the wax is looked for along the hall, m apart (a little over the least). */
export const WAX_STEP_M = 56;
/** Blobs to a column of wax: the stream of one lamp. */
export const WAX_PER_COLUMN = 3;

/** Sphere surface samples (unit): the six axes and the eight diagonals. */
const SPHERE_DIRS: ReadonlyArray<V3> = (() => {
  const d = 1 / Math.sqrt(3);
  const out: V3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push([sx * d, sy * d, sz * d]);
  return out;
})();

/** Horizontal reach of a column body of radius `r`, with its sway, m. */
export const columnReach = (r: number): number => r * WAX_EXTENT.xz + WAX_SWAY_M;
/** Vertical half extent of a column body of radius `r` at its tallest, m. */
export const columnHalfHeight = (r: number): number => r * WAX_EXTENT.y;
/** Reach of a giant (a plain sphere, wobbling) of radius `r`, with its sway, m. */
export const giantReach = (r: number): number => r * WAX_BODY_MAX + WAX_SWAY_M * 0.5;

/** The least a column rises, m. */
export const RISE_MIN_M = 14;

/**
 * Does a column born at (`u`, `h0`) and rising `rise` metres, of radius `r`, stay inside the section the whole way up? Its body at
 * every rise fraction is the pose the shader draws (columnPose), sampled on a sphere's surface; it may press into the wall by
 * WAX_EMBED of its radius.
 */
export function columnFits(section: RoomSection, u: number, h0: number, rise: number, r: number): boolean {
  const pose = { lift: 0, grow: 0, sxz: 1, sy: 1 };
  for (let k = 0; k <= 24; k++) {
    columnPose(k / 24, pose);
    const rxz = r * pose.grow * pose.sxz * WAX_BODY_MAX + WAX_SWAY_M;
    const ry = r * pose.grow * pose.sy * WAX_BODY_MAX;
    const centre = h0 + pose.lift * rise;
    for (const [dx, dy] of SPHERE_DIRS) {
      if (!insideSection(section, u + dx * rxz, centre + dy * ry, WAX_EMBED * r)) return false;
    }
  }
  return true;
}

/**
 * Plan the wax of the hall: columns beside the water and giants in the dome. Deterministic in `ctx.rng('syn:grotto:wax')`. Every
 * blob is built to stay, over its whole envelope, inside the section (a column may press into the wall by WAX_EMBED of its
 * radius, which is none) and out of every channel: columns outside the rim zone of the water, giants 24 m or more over every water they are over.
 */
export function planWax(hall: Hall): WaxBlob[] {
  const { ctx, shared, st } = hall;
  const rng = ctx.rng('syn:grotto:wax');
  const columns: WaxBlob[] = [];
  const s0 = st.hallS0 + 6;
  const s1 = st.hallS1 - 6;
  // where each side may put a column: the nominal station, or one a few metres either way when the hall there is too narrow
  const SEARCH = [0, 6, -6, 12, -12, 18, -18];
  for (const side of [-1, 1] as const) {
    let last = -Infinity;
    for (let nominal = s0 + 4 + (side < 0 ? 0 : WAX_STEP_M / 2); nominal <= s1 + 12; nominal += WAX_STEP_M) {
      for (const off of SEARCH) {
        const s = nominal + off;
        if (s < s0 || s > s1 || s - last < WAX_MIN_SPACING_M) continue;
        const station = stationAt(hall, s);
        const radius = lerp(3, 3.85, rng());
        const reach = columnReach(radius);
        const tall = columnHalfHeight(radius);
        const wall = wallExtentAt(station.section, side, 2);
        // on the shelf, against the wall (the shelf is where the wax is born), and never nearer the water than its rim zone
        const uAbs = Math.max(station.hw + WAX_LEDGE_GAP_M + reach, wall - reach - 0.3 - rng() * 1.2);
        const u = side * uAbs;
        const h0 = shelfHeightAt(station, side) + 0.1;
        // how high it can rise: the tallest rise at which its body, at every point of the way, stays inside the section
        let rise = 0;
        for (let tryRise = 46; tryRise >= RISE_MIN_M && rise === 0; tryRise -= 1.5) {
          if (columnFits(station.section, u, h0, tryRise, radius)) rise = tryRise;
        }
        if (rise === 0) continue;
        const x = station.cx + station.rx * u;
        const z = station.cz + station.rz * u;
        const y0 = station.cy + h0;
        if (shared.clear.columnBlocked(x, z, y0 - tall, y0 + rise + tall, Math.min(15, reach + 3))) continue;
        const hue = GROTTO_HUE - 0.02 + (rng() - 0.5) * 0.3;
        const seed = rng();
        const phase = rng() / WAX_PER_COLUMN;
        for (let k = 0; k < WAX_PER_COLUMN; k++) {
          columns.push({
            kind: 'column', x, y: y0, z, rise, radius: radius * (1 - 0.17 * k), phase: (phase + k / WAX_PER_COLUMN) % 1,
            hue: hue + k * 0.06, seed: (seed + k * 0.37) % 1, s, u, h0,
          });
        }
        last = s;
        break;
      }
    }
  }
  // the giants start well behind the mouth ring: from the river the sigil hangs over the doorway and nothing floats in front of it
  const g0 = Math.max(s0, st.ringS0 + SIGIL_CLEAR_M);
  const floaters: WaxBlob[] = [];
  let lastGiant = -Infinity;
  for (let nominal = g0 + 12; nominal <= s1 + 12; nominal += WAX_STEP_M) {
    for (const off of SEARCH) {
      const s = nominal + off;
      if (s < g0 || s > s1 || s - lastGiant < WAX_MIN_SPACING_M) continue;
      const station = stationAt(hall, s);
      let placed = false;
      for (let attempt = 0; attempt < 8 && !placed; attempt++) {
        const radius = lerp(5.5, 9, rng());
        const reach = giantReach(radius);
        const u = (rng() - 0.5) * station.hw * 0.8;
        const lowest = CLEAR_H + 1.5 + reach + GIANT_BOB_M;
        const highest = archHeightAt(station.section, u) - reach - GIANT_BOB_M - 2;
        if (!(highest > lowest + 1)) continue;
        const h = lerp(lowest, highest, rng());
        let fits = true;
        for (const [dx, dy] of SPHERE_DIRS) {
          if (!insideSection(station.section, u + dx * reach, h + dy * (reach + GIANT_BOB_M), -0.5)) { fits = false; break; }
        }
        if (!fits) continue;
        const x = station.cx + station.rx * u;
        const z = station.cz + station.rz * u;
        const y = station.cy + h + u * station.bankTan;
        if (!shared.clear.airClear(x, y - reach - GIANT_BOB_M, z, reach, 2, CLEAR_H + 1.5)) continue;
        floaters.push({
          kind: 'giant', x, y, z, rise: GIANT_BOB_M, radius, phase: rng(), hue: GROTTO_HUE + (rng() - 0.5) * 0.4, seed: rng(), s, u, h0: h,
        });
        placed = true;
      }
      if (placed) { lastGiant = s; break; }
    }
  }
  return [...columns, ...floaters];
}

// ───────────────────────────── 5. geometry: pools, rings, sigil, shards ─────────────────────────────

/** The molten shelf of each side of the hall that has room for one (MODE.pool; attribute x = metres from the water edge). */
export function poolGeometry(hall: Hall): THREE.BufferGeometry | null {
  const { shared, room, st } = hall;
  const grid = new AttrGrid([['aShell', 4]]);
  const stations = span(st.hallS0 - 14, st.hallS1 + 14, 5).map((s) => stationAt(hall, s));
  for (const side of [-1, 1] as const) {
    // a station whose ledge is too narrow for a pool leaves a gap in the strip
    const roomy = stations.map((stn) => Math.abs(halfOf(stn.section, side)[1]!.u) - stn.hw >= POOL_FROM_M + 2);
    grid.grid(
      stations.length, 3,
      (r, c, out) => {
        const stn = stations[r]!;
        const wall = Math.abs(halfOf(stn.section, side)[1]!.u);
        const from = stn.hw + POOL_FROM_M;
        const u = side * lerp(from, Math.max(from + 1, wall - 0.3), c / 2);
        out[0] = stn.cx + stn.rx * u;
        out[1] = stn.cy + shelfHeightAt(stn, side);
        out[2] = stn.cz + stn.rz * u;
        return [Math.abs(u) - stn.hw, stn.s, MODE.pool, GROTTO_HUE];
      },
      (r, _c, p) => roomy[r]! && !shared.clear.blockedByOthers(p[0], p[1], p[2], MARGIN_M, room.branch, stations[r]!.s),
    );
  }
  return grid.build();
}

interface RingVertex { u: number; h: number; arc: number }

/** One ring round a station, from the wall base on one side over the arch to the wall base on the other, `inset` m into the hall. */
export function ringVertices(stn: GrottoStation, inset: number): RingVertex[] {
  const left = stn.section.left.slice(2);
  const right = stn.section.right.slice(0, stn.section.right.length - 2);
  const centreH = stn.section.hMin + 0.45 * (stn.section.hMax - stn.section.hMin);
  return [...left, ...right].map((v) => {
    const dx = -v.u;
    const dy = centreH - v.h;
    const len = Math.hypot(dx, dy) || 1;
    const u = v.u + (dx / len) * inset;
    const h = v.h + (dy / len) * inset;
    // over the water the 24 m rule still holds: a vertex that stepping in would drop under it stays on the shell
    if (Math.abs(u) <= stn.hw + 0.5 && h - u * stn.bankTan < CLEAR_H + 0.2) return { u: v.u, h: v.h, arc: v.arc };
    return { u, h, arc: v.arc };
  });
}

/** Where the molten rings stand: the mouth ring, then one every 64 m while the room lasts. The burst's lip is the one after. */
export function ringStations(st: GrottoStations): number[] {
  const out: number[] = [];
  for (let s = st.ringS0; s < st.breachS - 10; s += RING_M) out.push(s);
  return out;
}

export function ringGeometry(hall: Hall, grid: AttrGrid): void {
  const { shared, room, st } = hall;
  const rings = [...ringStations(st).map((s) => ({ s, width: RING_WIDTH_M })), { s: st.shellS1 - 0.6, width: RING_WIDTH_M * 1.7 }];
  rings.forEach(({ s, width }, k) => {
    const rows = [s - width / 2, s + width / 2].map((row) => stationAt(hall, row));
    const verts = rows.map((r) => ringVertices(r, RING_INSET_M));
    grid.grid(
      2, verts[0]!.length,
      (r, c, out) => {
        const stn = rows[r]!;
        const v = verts[r]![c]!;
        out[0] = stn.cx + stn.rx * v.u;
        out[1] = stn.cy + v.h;
        out[2] = stn.cz + stn.rz * v.u;
        return [v.arc, s, MODE.lip, GROTTO_HUE + (k % 2) * 0.1];
      },
      (r, _c, p) => !shared.clear.blockedByOthers(p[0], p[1], p[2], MARGIN_M, room.branch, rows[r]!.s),
    );
  });
}

/** The lotus sigil over the mouth: where it hangs, which way it faces, and its petals as polygons (lit or dim). */
export interface SigilPetal { readonly lit: boolean; readonly points: readonly V3[] }
export interface Sigil { readonly centre: V3; readonly normal: V3; readonly petals: readonly SigilPetal[] }

/** Petals lit on the sigil of a route whose petal on the counter lotus is `petal` (0..9): that many + 1 of the ten, from the top, clockwise. */
export function sigilLit(petal: number): number {
  return clamp(Math.round(petal) + 1, 1, SIGIL_PETALS);
}

export function planSigil(hall: Hall, petal: number): Sigil {
  const stn = stationAt(hall, hall.st.ringS0 - 2.2);
  const roof = archHeightAt(stn.section, 0);
  const lift = Math.max(CLEAR_H + 0.8 + SIGIL_RADIUS_M, (Number.isFinite(roof) ? roof : 36) - SIGIL_RADIUS_M - 1.2);
  const centre: V3 = [stn.cx, stn.cy + lift, stn.cz];
  // it faces the river it is approached on: against the direction of travel, a little downward
  const hz = Math.hypot(stn.tx, stn.tz) || 1;
  const n = new THREE.Vector3(-stn.tx / hz, -0.18, -stn.tz / hz).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
  const up = new THREE.Vector3().crossVectors(n, right).normalize();
  const lit = sigilLit(petal);
  const petals: SigilPetal[] = [];
  for (let i = 0; i < SIGIL_PETALS; i++) {
    const a = -Math.PI / 2 + (i / SIGIL_PETALS) * Math.PI * 2;
    const at = (r: number, da: number): V3 => {
      const c = Math.cos(a + da);
      const s = Math.sin(a + da);
      return [
        centre[0] + (right.x * c + up.x * s) * r, centre[1] + (right.y * c + up.y * s) * r, centre[2] + (right.z * c + up.z * s) * r,
      ];
    };
    const R = SIGIL_RADIUS_M;
    petals.push({ lit: i < lit, points: [at(R * 0.2, 0), at(R * 0.62, -0.2), at(R, 0), at(R * 0.62, 0.2)] });
  }
  return { centre, normal: [n.x, n.y, n.z], petals };
}

export function sigilGeometry(sigil: Sigil, st: GrottoStations): THREE.BufferGeometry {
  const pos: number[] = [];
  const att: number[] = [];
  for (const petal of sigil.petals) {
    const p = petal.points;
    for (const tri of [[0, 1, 2], [0, 2, 3]] as const) {
      for (const k of tri) {
        pos.push(...p[k]!);
        att.push(0, st.ringS0, petal.lit ? MODE.lip : MODE.sigilDim, petal.lit ? SIGIL_LIT_HUE : SIGIL_DIM_HUE);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aShell', new THREE.Float32BufferAttribute(att, 4));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface Shard {
  readonly base: V3;
  readonly tip: V3;
  /** Half width of the base, m. */
  readonly half: number;
  readonly s: number;
}

/**
 * The burst: shards flung out of the last ring of the shell, forward and outward. A shard stays only where its axis and its base
 * clear every channel's volume (it is rock, so over the water it stands 24 m or more up).
 */
export function planShards(hall: Hall): Shard[] {
  const { ctx, shared, room, st } = hall;
  const rng = ctx.rng('syn:grotto:burst');
  const stn = stationAt(hall, st.shellS1 - 0.6);
  const ring = ringVertices(stn, 0).filter((v) => v.h > stn.section.hMin + 5);
  const want = Math.max(10, Math.round(30 * ctx.q.density));
  const out: Shard[] = [];
  if (ring.length === 0) return out;
  const forward = new THREE.Vector3(stn.tx, stn.ty, stn.tz).normalize();
  const centreH = stn.section.hMin + 0.45 * (stn.section.hMax - stn.section.hMin);
  for (let i = 0; i < want * 3 && out.length < want; i++) {
    const v = ring[Math.floor(rng() * ring.length)]!;
    const base: V3 = [stn.cx + stn.rx * v.u, stn.cy + v.h, stn.cz + stn.rz * v.u];
    if (shared.clear.blockedByOthers(base[0], base[1], base[2], MARGIN_M, room.branch, stn.s)) continue;
    // outward in the section plane, forward along the route, and a little scatter
    const ol = Math.hypot(v.u, v.h - centreH) || 1;
    const dir = new THREE.Vector3(stn.rx * (v.u / ol) * 0.55, ((v.h - centreH) / ol) * 0.55, stn.rz * (v.u / ol) * 0.55)
      .addScaledVector(forward, 0.85)
      .add(new THREE.Vector3((rng() - 0.5) * 0.35, (rng() - 0.3) * 0.3, (rng() - 0.5) * 0.35))
      .normalize();
    let length = lerp(8, 17, rng());
    const half = lerp(1.0, 1.9, rng());
    for (let attempt = 0; attempt < 3 && length >= 4; attempt++, length *= 0.6) {
      const tip: V3 = [base[0] + dir.x * length, base[1] + dir.y * length, base[2] + dir.z * length];
      let clear = true;
      for (const t of [0.25, 0.5, 0.75, 1]) {
        if (shared.clear.blocked(base[0] + (tip[0] - base[0]) * t, base[1] + (tip[1] - base[1]) * t, base[2] + (tip[2] - base[2]) * t, half + 0.6)) {
          clear = false;
          break;
        }
      }
      if (clear) { out.push({ base, tip, half, s: stn.s }); break; }
    }
  }
  return out;
}

export function shardGeometry(shards: readonly Shard[]): THREE.BufferGeometry | null {
  if (shards.length === 0) return null;
  const pos: number[] = [];
  const att: number[] = [];
  const axis = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const helper = new THREE.Vector3();
  shards.forEach((sh, i) => {
    axis.set(sh.tip[0] - sh.base[0], sh.tip[1] - sh.base[1], sh.tip[2] - sh.base[2]).normalize();
    helper.set(Math.abs(axis.y) > 0.9 ? 1 : 0, Math.abs(axis.y) > 0.9 ? 0 : 1, 0);
    side.crossVectors(axis, helper).normalize();
    up.crossVectors(side, axis).normalize();
    const ring: V3[] = [0, 1, 2].map((k) => {
      const a = (k / 3) * Math.PI * 2 + i * 0.9;
      const c = Math.cos(a) * sh.half;
      const s = Math.sin(a) * sh.half;
      return [sh.base[0] + side.x * c + up.x * s, sh.base[1] + side.y * c + up.y * s, sh.base[2] + side.z * c + up.z * s] as V3;
    });
    for (let k = 0; k < 3; k++) {
      pos.push(...ring[k]!, ...ring[(k + 1) % 3]!, ...sh.tip);
      // the attribute x runs 0 at the base to 1 at the tip
      att.push(0, sh.s, MODE.shard, GROTTO_HUE, 0, sh.s, MODE.shard, GROTTO_HUE, 1, sh.s, MODE.shard, GROTTO_HUE);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aShell', new THREE.Float32BufferAttribute(att, 4));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── 6. the shell's paint ─────────────────────────────

/** Hash of a lattice cell, 0..1. */
const hash21 = (p: Node): Node => T.fract(T.sin(T.dot(p, T.vec2(127.1, 311.7))).mul(43758.5453));

/** The floor of a shell's paint (the kit's brightness rule): never darker than ROOM_FLOOR_SHARE of the wall ceiling of the course. */
function floorNode(shared: SynShared, hue: Node): Node {
  const trip = shared.trip;
  return worldGradeNode(trip, dmtJewelNode(hue.add(trip.dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
}

/**
 * One material paints the room: the wall (a faint DMT base with the lamp's blobs over it), the molten pool of the ledge, the
 * molten rings and the sigil, and the shards. `aShell` = (arc m or across m or shard fraction, s m, mode, hue turns).
 */
function shellMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial('syn:room:grotto:shell', true);
  const a: Node = T.attribute('aShell', 'vec4');
  const dream = motion.dream(LAVA.periodM);
  const time = shared.time;
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), along.div(TILE_M))), motion.blur.div(TILE_M)).mul(WORLD_SOFTEN).toVar();
    const out = T.vec3(0).toVar();
    const beat = courseBeat(trip);

    // the wall: a faint DMT base, then the lamp's blobs on a lattice that drifts only across the direction of travel
    const wall = (): Node => {
      const signal = dmtSignalNode(
        'cymatics', T.vec2(a.x.div(TILE_M), along.div(TILE_M).add(dmt.a.x.mul(0.2))), px, dmt, trip.detail,
      );
      const base = courseColor(trip, signal, { hue: a.w.add(T.floor(along.div(RING_M)).mul(0.137)), glow: 0.2, level: 0.95 });
      const sc = along.div(LAVA.periodM);
      const ac = a.x.div(CELL_ARC_M);
      const cs = T.floor(sc);
      const ca = T.floor(ac);
      let field: Node = T.float(0);
      const bestC = T.float(0).toVar();
      const bestHue = T.float(0).toVar();
      // the low-detail look (the WebGL fallback) takes a 2 x 2 block of cells, the others 3 x 3
      const reach = trip.detail === 'low' ? [0, 1] : [-1, 0, 1];
      for (const i of reach) {
        for (const j of reach) {
          const cell = T.vec2(cs.add(i), ca.add(j));
          const h1 = hash21(cell);
          const h2 = hash21(cell.add(T.vec2(17.3, 5.1)));
          const h3 = hash21(cell.add(T.vec2(3.7, 29.9)));
          // centres stay in the middle of their cell along the route (BLOB_JITTER_S), and drift only across it
          const cx = cell.x.add(0.5).add(h1.sub(0.5).mul(BLOB_JITTER_S));
          const cy = cell.y.add(0.5).add(h2.sub(0.5).mul(0.5))
            .add(T.sin(time.mul(BLOB_DRIFT_RATE).add(h3.mul(6.283))).mul(BLOB_DRIFT_SHARE));
          const dx = sc.sub(cx).mul(LAVA.periodM);
          const dy = ac.sub(cy).mul(CELL_ARC_M);
          const radius = h3.mul(5).add(9);
          const c = radius.mul(radius).div(dx.mul(dx).add(dy.mul(dy)).add(1.5));
          field = field.add(c);
          bestHue.assign(T.select(c.greaterThan(bestC), h3, bestHue));
          bestC.assign(T.max(bestC, c));
        }
      }
      const swell = beat.mul(0.07);
      const core = T.smoothstep(T.float(1).sub(swell), T.float(1.35).sub(swell), field);
      const halo = T.smoothstep(0.7, 1, field).mul(core.oneMinus());
      const blobHue = a.w.add(bestHue.sub(0.5).mul(0.3)).add(dmt.hue);
      // wax is brightest in the middle of a blob, where the light shines through the most of it
      const heart = T.smoothstep(1.3, 3.2, field);
      const wax = worldGradeNode(trip, dmtJewelNode(blobHue).mul(heart.mul(0.5).add(0.62)), 'accent').mul(0.7).mul(trip.uGlow);
      const glow = worldGradeNode(trip, dmtJewelNode(blobHue.add(0.06)), 'accent').mul(0.3).mul(trip.uGlow);
      const painted = T.max(T.mix(base, wax, core).add(glow.mul(halo)), floorNode(shared, a.w));
      // the heater: the foot of the wall glows where the shelf's molten rock lights it
      const under = T.float(1).sub(T.smoothstep(0.02, 0.17, a.z));
      const heat = worldGradeNode(trip, dmtJewelNode(a.w.add(dmt.hue)), 'accent').mul(0.6).mul(trip.uGlow);
      const lit = T.mix(painted, heat, under.mul(0.65));
      // the shell's front faces look OUT (the sweep winds that way): seen from the river it is dark cooled crust, only the inside is lit
      return T.select(T.faceDirection.greaterThan(0), base.mul(0.3), lit);
    };

    // the shelf: molten rock whose crust drifts slowly. Its features along the route are the lamp's own rhythm (one per period of the
    // registered lavaBlobs pattern) so a boat never sees them faster than the lattice of the walls; across the shelf they are fine
    const pool = (): Node => {
      const q = T.vec2(a.y.div(LAVA.periodM).sub(time.mul(0.02)), a.x.mul(0.16));
      const n1 = T.mx_noise_float(T.vec3(q, time.mul(0.05)));
      const n2 = T.mx_noise_float(T.vec3(q.mul(T.vec2(1.4, 2.7)).add(11), time.mul(0.08)));
      const crust = T.smoothstep(-0.05, 0.4, n1.mul(0.8).add(n2.mul(0.2)));
      const hot = dmtJewelNode(a.w.add(dmt.hue));
      const lava = T.mix(hot.mul(1.1), hot.mul(0.14), crust)
        .add(dmtJewelNode(a.w.add(dmt.hue).sub(0.06)).mul(crust.oneMinus().pow(2).mul(0.35)));
      return worldGradeNode(trip, lava, 'accent').mul(0.55).mul(trip.uGlow);
    };

    // the molten rings and the sigil's lit petals: bright, drifting slowly
    const lip = (): Node => {
      const drift = T.mx_noise_float(T.vec3(a.x.mul(0.35), a.y.mul(0.2), time.mul(0.25))).mul(0.12).add(0.9);
      return neonNode(trip, a.w).mul(drift);
    };

    // the sigil's unlit petals: a dim outline of the same jewel
    const dim = (): Node => worldGradeNode(trip, dmtJewelNode(a.w.add(dmt.hue)), 'accent').mul(0.3).mul(trip.uGlow);

    // the shards: cooled crust whose tips are still molten
    const shard = (): Node => {
      const crust = worldGradeNode(trip, dmtJewelNode(a.w.add(dmt.hue)), 'wall').mul(trip.uGlow);
      return T.mix(crust, neonNode(trip, a.w.sub(0.04)), T.smoothstep(0.3, 1, a.x));
    };

    T.If(a.z.greaterThan(4.5), () => {
      out.assign(shard());
    }).ElseIf(a.z.greaterThan(3.5), () => {
      out.assign(dim());
    }).ElseIf(a.z.greaterThan(2.5), () => {
      out.assign(lip());
    }).ElseIf(a.z.greaterThan(1.5), () => {
      out.assign(pool());
    }).Else(() => {
      out.assign(wall());
    });
    return T.vec4(depthHaze(shared, out, 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 7. the wax: vertex animation and paint ─────────────────────────────

/** Unit sphere of the wax: smooth normals, tessellation by quality. */
export function waxGeometry(detail: number): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, Math.max(8, Math.round(14 * detail)), Math.max(6, Math.round(10 * detail)));
}

function waxMaterial(shared: SynShared, clock: Node): THREE.Material {
  const trip = shared.trip;
  const time = shared.time;
  const m = opaqueMaterial('syn:room:grotto:wax');
  const wax: Node = T.attribute('aWax', 'vec4'); // phase, rise or bob (m), radius (m), hue (turns)
  const kind: Node = T.attribute('aWaxK', 'vec2'); // 0 column / 1 giant, seed
  const pg: Node = T.positionGeometry;

  // the same envelope as columnPose()
  const t = T.fract(clock.add(wax.x));
  const grow = T.smoothstep(0, 0.16, t).mul(T.float(1).sub(T.smoothstep(0.8, 1, t)));
  const sy = T.float(1).add(T.sin(t.mul(Math.PI)).mul(0.45)).sub(T.float(1).sub(T.smoothstep(0, 0.25, t)).mul(0.25));
  const sxz = T.float(1).div(T.sqrt(sy));
  // the surface wobbles (never more than 14 %) and the beat swells it a few per cent
  const wobble = T.sin(pg.y.mul(3.1).add(time.mul(0.9)).add(kind.y.mul(6.283))).mul(0.08)
    .add(T.sin(pg.x.mul(4.3).sub(time.mul(0.7)).add(kind.y.mul(3))).mul(0.06));
  const body = wobble.add(beatSwellNode(trip).mul(0.06)).add(1);
  const sway = T.vec3(
    T.sin(clock.mul(Math.PI * 2 * 3).add(kind.y.mul(6.283))).mul(WAX_SWAY_M), 0,
    T.cos(clock.mul(Math.PI * 2 * 2).add(kind.y.mul(9.1))).mul(WAX_SWAY_M),
  );
  const column = T.vec3(pg.x.mul(sxz), pg.y.mul(sy), pg.z.mul(sxz)).mul(wax.z.mul(grow).mul(body))
    .add(T.vec3(0, t.mul(wax.y), 0)).add(sway);
  const bob = T.sin(clock.mul(Math.PI * 2 * 0.25).add(wax.x.mul(6.283))).mul(wax.y);
  const giant = pg.mul(wax.z.mul(body)).add(T.vec3(0, bob, 0)).add(sway.mul(0.5));
  // three applies the instance matrix (the translation to the blob's base) to positionLocal before positionNode runs, so the
  // base is what is left of positionLocal once the unit sphere is taken out of it
  m.positionNode = T.positionLocal.sub(pg).add(T.select(kind.x.greaterThan(0.5), giant, column));
  const vInfo: Node = T.varying(T.vec4(wax.w, t, kind.x, 0), 'vSynWax');

  m.colorNode = T.Fn(() => {
    const normal = T.normalize(T.normalView);
    const toEye = T.normalize(T.positionView.negate());
    const rimmed = T.pow(T.float(1).sub(T.abs(T.dot(normal, toEye))), 2.2);
    const hue = vInfo.x.add(trip.dmt.hue);
    const facing = T.abs(T.dot(normal, toEye));
    // new wax is hotter; cooled wax rises toward the ceiling and goes deeper. The light shines through the thick middle of a blob
    const warm = T.float(1).sub(vInfo.y).mul(T.float(1).sub(vInfo.z));
    const core = dmtJewelNode(hue).mul(T.mix(T.float(0.42), T.float(0.78), T.pow(facing, 1.6)));
    const heat = dmtJewelNode(hue.add(0.09)).mul(warm.mul(0.3).add(T.pow(facing, 4).mul(0.3)));
    const edge = dmtJewelNode(hue.add(0.07)).mul(rimmed.mul(0.6));
    return T.vec4(depthHaze(shared, governed(worldGradeNode(trip, core.add(heat).add(edge), 'accent'), trip), 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 8. motes: the clue's notes and the burst's embers ─────────────────────────────

export interface MotePath {
  /** Polyline in world metres (x, y, z per point). */
  readonly pts: Float32Array;
  readonly count: number;
  readonly length: number;
}

/** Stray notes drift this fast along their path, m/s, and are this big, m; embers live this long. */
export const NOTE_SPEED_MPS = 5;
export const NOTE_SIZE_M = 0.42;
export const EMBER_COUNT = 16;
export const EMBER_LIFE_S = 3.2;
export const EMBER_SIZE_M = 0.34;

/**
 * The line the stray notes follow: from the half-pipe's own water 120 m before the doorway, bending to the doorway side, then in
 * through the mouth along the route's centre line, 1.2 to 2 m over the water.
 */
export function planNotePath(hall: Hall): MotePath {
  const { ctx, room, st } = hall;
  const side = room.door[2];
  const entry = ctx.spline.branchInfo(room.branch).entryMainS;
  const sA = Math.max(0, entry - 120);
  const out: number[] = [];
  const f = {} as TrackFrame;
  const g = {} as TrackFrame;
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const s = lerp(sA, entry, i / steps);
    trackPoint(ctx, room.parent, s, 0, 0, f);
    trackPoint(ctx, room.parent, s, side * f.halfWidth * 0.25 * smoothstep(0.1, 1, i / steps), 1.6 + 0.4 * Math.sin(i), g);
    out.push(g.x, g.y, g.z);
  }
  for (let s = 8; s <= st.mouthS + 36; s += 6) {
    trackPoint(ctx, room.branch, s, 0, 1.6 + 0.4 * Math.sin(s * 0.3), g);
    out.push(g.x, g.y, g.z);
  }
  const pts = new Float32Array(out);
  let length = 0;
  for (let i = 3; i < pts.length; i += 3) {
    length += Math.hypot(pts[i]! - pts[i - 3]!, pts[i + 1]! - pts[i - 2]!, pts[i + 2]! - pts[i - 1]!);
  }
  return { pts, count: pts.length / 3, length };
}

/** One note every SYN_PATTERNS.notes.periodM metres along the path (4 to 14). */
export function noteCount(path: MotePath): number {
  return clamp(Math.floor(path.length / SYN_PATTERNS.notes.periodM), 4, 14);
}

/** Position along a polyline at distance fraction `f` (0..1). Allocation-free. */
export function pointAlong(path: MotePath, f: number, out: V3): V3 {
  const target = clamp(f, 0, 1) * path.length;
  let acc = 0;
  for (let i = 1; i < path.count; i++) {
    const a = (i - 1) * 3;
    const b = i * 3;
    const seg = Math.hypot(path.pts[b]! - path.pts[a]!, path.pts[b + 1]! - path.pts[a + 1]!, path.pts[b + 2]! - path.pts[a + 2]!);
    if (acc + seg >= target || i === path.count - 1) {
      const t = seg > 1e-6 ? clamp((target - acc) / seg, 0, 1) : 0;
      out[0] = lerp(path.pts[a]!, path.pts[b]!, t);
      out[1] = lerp(path.pts[a + 1]!, path.pts[b + 1]!, t);
      out[2] = lerp(path.pts[a + 2]!, path.pts[b + 2]!, t);
      return out;
    }
    acc += seg;
  }
  out[0] = path.pts[0]!;
  out[1] = path.pts[1]!;
  out[2] = path.pts[2]!;
  return out;
}

/** What one mote is doing: where, and how big (0 where it is not yet or no longer there). */
export interface MotePose { x: number; y: number; z: number; size: number }

/** Where note `i` of `count` is at `time` seconds: along the path, bobbing a little, fading in at the start and out near the mouth's end. */
export function notePose(path: MotePath, i: number, count: number, time: number, out: MotePose): MotePose {
  const f = ((time * NOTE_SPEED_MPS) / Math.max(1, path.length) + i / count) % 1;
  pointAlong(path, f, poseSpot);
  out.x = poseSpot[0];
  out.y = poseSpot[1] + Math.sin(time * 1.6 + i * 2.1) * 0.35;
  out.z = poseSpot[2];
  out.size = NOTE_SIZE_M * smoothstep(0, 0.06, f) * (1 - smoothstep(0.9, 1, f));
  return out;
}
const poseSpot: V3 = [0, 0, 0];

/** Where an ember thrown out of the burst is: a slow arc (gravity 4.9) forward and up, shrinking away before it lands. */
export interface Ember { phase: number; jx: number; jz: number; speed: number }
export function emberPose(
  origin: { x: number; y: number; z: number; tx: number; tz: number }, e: Ember, time: number, out: MotePose,
): MotePose {
  const age = (time / EMBER_LIFE_S + e.phase) % 1;
  const tt = age * EMBER_LIFE_S;
  out.x = origin.x + (origin.tx * e.speed + e.jx * 5) * tt;
  out.y = origin.y + (6 + e.speed * 0.4) * tt - 2.45 * tt * tt;
  out.z = origin.z + (origin.tz * e.speed + e.jz * 5) * tt;
  out.size = EMBER_SIZE_M * smoothstep(0, 0.1, age) * (1 - smoothstep(0.7, 1, age));
  return out;
}

function moteMaterial(shared: SynShared): THREE.Material {
  const trip = shared.trip;
  const m = additiveMaterial('syn:room:grotto:motes');
  const info: Node = T.attribute('aMote', 'vec2'); // hue (turns), 0 note / 1 ember
  m.colorNode = T.Fn(() => T.vec4(
    neonNode(trip, info.x).mul(T.mix(T.float(0.9), T.float(1.2), info.y)).mul(distanceFade(260, 420)), 1,
  ))() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 9. the builder ─────────────────────────────

/** The most the wax clock advances in one second, in cycles (one cycle is one rise): the cap the tests read. */
export const WAX_CLOCK_MAX_CYCLES_PER_S = 1 / WAX_RISE_S + WAX_MIDS_RATE;
/** The clock wraps at a multiple of 4, so a bob that runs a quarter cycle per cycle and a sway that runs 2 and 3 stay continuous. */
export const WAX_CLOCK_WRAP = 1024;

/** The wax clock: cycles run so far, and the mids it follows (smoothed: the clock never jumps, it only speeds up and slows down). */
export interface WaxClock { cycles: number; mids: number }

/** Advance `c` by `dt` seconds (a bad or negative dt moves nothing, a long one counts as 0.1 s) with the live mids `mids`. Allocates nothing. */
export function stepWaxClock(c: WaxClock, dt: number, mids: number): WaxClock {
  const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
  if (step <= 0) return c;
  c.mids += ((Number.isFinite(mids) ? saturate(mids) : 0) - c.mids) * Math.min(1, step * 1.5);
  c.cycles = (c.cycles + step * (1 / WAX_RISE_S + WAX_MIDS_RATE * c.mids)) % WAX_CLOCK_WRAP;
  return c;
}

export const buildGrottoInterior: InteriorBuilder = (ctx, shared, room) => {
  const hall = makeHall(ctx, shared, room);
  const { st } = hall;
  const shell = shellMaterial(shared, courseMotion(ctx, shared));
  shared.own(shell);

  // 1. the shell, painted by the room's own material, and the kit's lit rims on both water edges
  const swept = shellSweep(hall);
  if (swept.geometry) shared.addMesh(ctx, new THREE.Mesh(swept.geometry, shell), 'syn:room:grotto:shell');
  buildRims(ctx, shared, room, { s0: st.shellS0, s1: st.shellS1, hue: GROTTO_HUE, name: 'shell' });

  // 2. pools of molten rock on the ledges of the hall
  const pools = poolGeometry(hall);
  if (pools) shared.addMesh(ctx, new THREE.Mesh(pools, shell), 'syn:room:grotto:pool');

  // 3. the molten rings, the sigil over the mouth, and the shards of the burst
  const ringGrid = new AttrGrid([['aShell', 4]]);
  ringGeometry(hall, ringGrid);
  const rings = ringGrid.build();
  if (rings) shared.addMesh(ctx, new THREE.Mesh(rings, shell), 'syn:room:grotto:rings');
  const sigil = planSigil(hall, ctx.layout.branches[room.branch]?.secret?.petal ?? 1);
  shared.addMesh(ctx, new THREE.Mesh(sigilGeometry(sigil, st), shell), 'syn:room:grotto:sigil');
  const shards = shardGeometry(planShards(hall));
  if (shards) shared.addMesh(ctx, new THREE.Mesh(shards, shell), 'syn:room:grotto:shards');

  // 4. the wax
  const clock: Node = T.uniform(0);
  const blobs = planWax(hall);
  if (blobs.length > 0) {
    const geometry = waxGeometry(ctx.q.detail);
    const wax = new Float32Array(blobs.length * 4);
    const kinds = new Float32Array(blobs.length * 2);
    blobs.forEach((b, i) => {
      wax.set([b.phase, b.rise, b.radius, b.hue], i * 4);
      kinds.set([b.kind === 'giant' ? 1 : 0, b.seed], i * 2);
    });
    geometry.setAttribute('aWax', new THREE.InstancedBufferAttribute(wax, 4));
    geometry.setAttribute('aWaxK', new THREE.InstancedBufferAttribute(kinds, 2));
    const mesh = new THREE.InstancedMesh(geometry, waxMaterial(shared, clock), blobs.length);
    const placing = new THREE.Matrix4();
    let reach = 0;
    blobs.forEach((b, i) => {
      mesh.setMatrixAt(i, placing.makeTranslation(b.x, b.y, b.z));
      reach = Math.max(reach, b.rise + columnHalfHeight(b.radius) + 2);
    });
    shared.addMesh(ctx, mesh, 'syn:room:grotto:wax');
    shared.own(mesh);
    mesh.computeBoundingBox();
    mesh.boundingBox!.expandByScalar(reach);
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += reach;
  }

  // 5. motes: notes drifting into the doorway, embers thrown out of the burst
  const path = planNotePath(hall);
  const notes = noteCount(path);
  const burst = trackPoint(ctx, room.branch, st.breachS - 4, 0, 7, {} as TrackFrame);
  const rng = ctx.rng('syn:grotto:motes');
  const moteTotal = notes + EMBER_COUNT;
  const moteInfo = new Float32Array(moteTotal * 2);
  for (let i = 0; i < moteTotal; i++) {
    moteInfo[i * 2] = i < notes ? (GROTTO_HUE + (i / notes) * 0.6) % 1 : GROTTO_HUE + (rng() - 0.5) * 0.12;
    moteInfo[i * 2 + 1] = i < notes ? 0 : 1;
  }
  const moteGeometry = new THREE.OctahedronGeometry(1, 0);
  moteGeometry.setAttribute('aMote', new THREE.InstancedBufferAttribute(moteInfo, 2));
  const moteMesh = new THREE.InstancedMesh(moteGeometry, moteMaterial(shared), moteTotal);
  moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shared.addMesh(ctx, moteMesh, 'syn:room:grotto:motes');
  shared.own(moteMesh);
  const embers: Ember[] = Array.from({ length: EMBER_COUNT }, () => ({ phase: rng(), jx: rng() - 0.5, jz: rng() - 0.5, speed: 8 + rng() * 6 }));
  const bounds = new THREE.Box3();
  for (let i = 0; i < path.count; i++) bounds.expandByPoint(new THREE.Vector3(path.pts[i * 3], path.pts[i * 3 + 1], path.pts[i * 3 + 2]));
  bounds.expandByPoint(new THREE.Vector3(burst.x, burst.y, burst.z)).expandByScalar(70);
  moteMesh.boundingBox = bounds.clone();
  moteMesh.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());

  const pose: MotePose = { x: 0, y: 0, z: 0, size: 0 };
  const placing = new THREE.Matrix4();
  let moteTime = 0;
  const writeMotes = (): void => {
    for (let i = 0; i < notes; i++) {
      notePose(path, i, notes, moteTime, pose);
      moteMesh.setMatrixAt(i, placing.makeScale(pose.size, pose.size, pose.size).setPosition(pose.x, pose.y, pose.z));
    }
    for (let i = 0; i < EMBER_COUNT; i++) {
      emberPose(burst, embers[i]!, moteTime, pose);
      moteMesh.setMatrixAt(notes + i, placing.makeScale(pose.size, pose.size, pose.size).setPosition(pose.x, pose.y, pose.z));
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  };
  writeMotes();

  const waxClock: WaxClock = { cycles: 0, mids: 0 };
  ctx.addDynamic({
    update(dt: number): void {
      if (!(dt > 0) || !Number.isFinite(dt)) return;
      stepWaxClock(waxClock, dt, shared.trip.uMids.value as number);
      clock.value = waxClock.cycles;
      moteTime = (moteTime + Math.min(dt, 0.1)) % 3600;
      writeMotes();
    },
    dispose(): void {},
  } satisfies DynamicPart);

  // 6. lights: warm along the route, magenta and gold in the hall, an orange spill outside the falls
  roomLights(ctx, room, 5, SYN.orange, 1700, 95);
  const hallMid = (st.hallS0 + st.hallS1) / 2;
  const lamp = {} as TrackFrame;
  trackPoint(ctx, room.branch, hallMid - 30, 0, 22, lamp);
  ctx.lights.add({ x: lamp.x, y: lamp.y, z: lamp.z, color: SYN.magenta, intensity: 1500, distance: 85 });
  trackPoint(ctx, room.branch, hallMid + 30, 0, 22, lamp);
  ctx.lights.add({ x: lamp.x, y: lamp.y, z: lamp.z, color: SYN.gold, intensity: 1500, distance: 85 });
  const spill = trackPoint(ctx, room.parent, room.door[0] + (room.door[1] - room.door[0]) * 0.35, room.door[2] * 12, 9, {} as TrackFrame);
  ctx.lights.add({ x: spill.x, y: spill.y, z: spill.z, color: SYN.orange, intensity: 1800, distance: 80 });
};
