/**
 * TIE-DYE HALF-PIPE (ride 4, s 661-1000): the skirts of the half-pipe (docs/tracks/synesthesia-ride-design.md, section 2, ride 4;
 * build part 21).
 *
 * The half-pipe is a visual fake. The water's cross-section stays flat (R108 bends banked to 22 degrees, half width 24); what makes
 * it a pipe is the walls that roll over above it, high over the 24 m line. A boat in the pipe sees both walls curl over its head,
 * with the sky still open above the middle.
 *
 * WHAT IT BUILDS (one mesh, one material, neon ribs and a neon line along each lip, buttress struts, three lamps):
 *  - A SKIRT on each side: a lip that curls inward and up in a quarter-and-a-bit circle, then droops a little at the tip, a wave
 *    that is about to break. It reaches in as far as SKIRT_CURL_M x 1.57 (15 m at full share) over the water. Its radius ripples
 *    along the pipe at the registered rhythm (SYN_PATTERNS.halfPipeSkirt, 80 m: 1.56 passes a second at top speed) and the tip
 *    lifts a little on every beat (geometry only, upward only: the clearance can only grow). It grows over the 60 m before the ride
 *    and fades over the 70 m after it, as the canyon's own pipe silhouette does (pipeShare).
 *  - WHERE IT HANGS FROM. Where the canyon wall stands close to the water the lip springs from the wall's own crest (planWall,
 *    pipeShare and WALL_PIPE_CREST_LEAD_M are canyon.ts's exports for exactly this). But the canyon cannot stand along most of the
 *    pipe: the Rabbit Hole's flume runs beside it on the right, the Lava Lamp Grotto's on the left and the corkscrew's coil passes
 *    over its end, and a wall only stands where its whole section clears every channel. Where it does not, the skirt hangs free: a
 *    curtain of SKIRT_CURTAIN_M comes down from the lip's root, which stands SKIRT_FREE_H_M over the water at the edge, so the pipe
 *    is a pipe from end to end and not a patch of canyon. The two are blended smoothly (the wall's share of the hold is smoothed
 *    over a few rows). A neon rib arches under the lip every 80 m and, where there is room outside every channel, a buttress strut
 *    runs from its root down to the sea.
 *  - The Lava Lamp Grotto's mouth (RIDE_LANDMARKS.mouthGrotto, s 648-712 on the left, a window behind a curtain of painted falls)
 *    stays open: no skirt over it and none for MOUTH_TAPER_M either side, and the skirt grows back after it smoothly.
 *
 * THE RULES OF THE COURSE, KEPT:
 *  - Nothing solid in any channel below 24 m over its water. Every vertex of a skirt that stands over a channel's footprint is lifted
 *    to CLEAR_H + SKIRT_SPARE_M over the LOCAL water (the bank counts), and a quad with a corner in any other channel's clear volume
 *    (the Grotto's flume beside the pipe, the corkscrew passing 21 m over its last stretch) is left out, with the neon along it.
 *    The geometry is built in world coordinates.
 *  - No strobe, no overlay, no text. The paint is a DMT surface in the course's own light (courseColor, under the wall ceilings);
 *    its bands repeat every 80 m and the pattern changes with each band; nothing flashes. It is a world mesh that depth-tests.
 *
 * CONTRACT with ride/index.ts: export `buildSynHalfPipe`, a SceneryModule (ctx) => void, and keep the name. The registry culls
 * everything it adds to ctx.root by distance as one piece (400 m from its bounding sphere).
 */
import * as THREE from 'three/webgpu';
import { clamp, lerp, smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { courseBeat } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode } from '../../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS } from '../../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { CANYON_S0, CANYON_S1, WALL_PIPE_CREST_LEAD_M, pipeShare, planWall, type Wall } from '../canyon';
import {
  AttrGrid, CLEAR_H, SYN, SYN_PATTERNS, SYN_RAINBOW, courseMotion, depthHaze, glowBuilder, opaqueMaterial, paintSurface, polyline,
  span, synShared, type CourseMotion, type SynShared, type V3,
} from '../synKit';

// ───────────────────────────── 1. the numbers ─────────────────────────────

/** Radius of the curl at full share, m. The lip reaches in SKIRT_CURL_M x (1 - cos 125 deg) = 15 m over the water. */
export const SKIRT_CURL_M = 9.5;
/** How far round the circle the curl turns, radians (125 degrees: up, over and a little down at the tip). */
export const SKIRT_TURN = (125 * Math.PI) / 180;
/** The curl's radius ripples by this share along the pipe, once every SYN_PATTERNS.halfPipeSkirt.periodM. */
export const SKIRT_RIPPLE = 0.2;
/** Beyond this many metres from the water's edge a canyon wall is no longer the pipe's wall and the lip does not hang from it. */
export const SKIRT_MAX_STANDOFF_M = 15;
/** The lip hangs from a canyon wall only where its crest stands this far over the water at the edge below it, m. */
export const SKIRT_MIN_CREST_OVER_EDGE_M = 30;
/** A free lip's root stands this far beyond the water's edge and this high over the edge's water, m. */
export const SKIRT_FREE_GAP_M = 5;
export const SKIRT_FREE_H_M = 36;
/** A free lip is a curtain this deep below its root (its foot stays above the 24 m line), m. */
export const SKIRT_CURTAIN_M = 10;
/** Spare over the 24 m rule that every skirt vertex over a channel keeps, m. */
export const SKIRT_SPARE_M = 1.5;
/** The tip of a lip lifts by this much at the top of a beat, m (upward only). */
export const SKIRT_BREATH_M = 1.2;
/** Rows of the skirt with less share than this are not built. */
export const SKIRT_MIN_SHARE = 0.06;
/** A stretch of skirt shorter than this many rows is a sliver, and left out; so is one that never reaches this share. */
export const SKIRT_MIN_ROWS = 3;
export const SKIRT_MIN_PEAK = 0.4;
/** The skirt keeps clear of a doorway this far beyond its ends and grows back over the same distance, m. */
export const MOUTH_TAPER_M = 24;
/** Where the canyon's crest stands relative to its base line at full pipe share (canyon.ts PIPE_PROFILE, the crest column), m. */
export const PIPE_CREST_OFFSET_M = -3.4;
/** An attached lip's root lies this far behind the crest and below it, hidden in the wall's back slope, m. */
export const ROOT_BACK_M = 2;
export const ROOT_DOWN_M = 3;
/** Vertices across a skirt: the hem, the root, then nine round the curl. */
export const SKIRT_COLS = 11;
/** Metres of the paint's tile (the DMT patterns repeat once per tile). */
export const SKIRT_TILE_M = 26;
/** The attachment share is smoothed over this many rows each side. */
export const SKIRT_SMOOTH_ROWS = 4;
/** The registered rhythm of the paint, the ripple and the ribs. */
export const SKIRT_BAND_M = SYN_PATTERNS.halfPipeSkirt.periodM;
/** Neon rib and buttress thickness (radius), m. */
export const RIB_R = 0.45;
/** A buttress strut: outward and down from the root, as [metres out, metres down] (a flying buttress that flares as it falls). */
export const BUTTRESS: ReadonlyArray<readonly [out: number, down: number]> = [[0, 0], [2.5, 14], [5.5, 30], [8, 42]];

/** The canyon builds rows at this step (canyon.ts): the skirt reads the same wall plan, so the stations must match. */
export function canyonStep(ctx: BuildContext): number {
  return ctx.q.quality === 'low' ? 14 : ctx.q.quality === 'medium' ? 11 : 8;
}

/** Metres between the skirt's own rows: closer than the canyon's, because a curl needs more rows than a wall. */
export function skirtStep(ctx: BuildContext): number {
  return ctx.q.quality === 'ultra' ? 3 : ctx.q.quality === 'high' ? 4 : ctx.q.quality === 'medium' ? 6 : 9;
}

// ───────────────────────────── 2. the plan ─────────────────────────────

/** One row of a skirt: where its root stands, and how much of the lip there is. */
export interface SkirtRow {
  s: number;
  /** 0..1: pipe share x the mouth's keep-out. Under SKIRT_MIN_SHARE: 0 (no skirt here). */
  share: number;
  /** 0..1: how much of the lip is held by the canyon's crest (1) rather than hanging free (0). */
  hold: number;
  /** The root: the point the lip springs from (world). */
  ax: number; ay: number; az: number;
  /** Unit horizontal vector from the wall in toward the channel's centre line. */
  ix: number; iz: number;
  /** The channel here: centre line, right vector, half width, bank, and the water at the edge under the root. */
  cx: number; cy: number; cz: number; rx: number; rz: number; hw: number; bankTan: number; edgeY: number;
}

export interface SkirtPlan {
  side: -1 | 1;
  rows: SkirtRow[];
  /** Index ranges [first, last] (inclusive) of the rows that have a skirt, each at least SKIRT_MIN_ROWS long. */
  runs: Array<readonly [first: number, last: number]>;
}

/** The canyon wall's crest height after its own run-down at each end of a gap (canyon.ts's GAP_TAPER_M), NaN where no wall stands. */
function standingCrests(wall: Wall): number[] {
  const rows = wall.stations.length;
  const valid = wall.offsets.map((d) => Number.isFinite(d));
  // a run shorter than four rows is no wall (canyon.ts MIN_WALL_ROWS)
  for (let r = 0; r < rows;) {
    if (!valid[r]) { r++; continue; }
    let e = r;
    while (e < rows && valid[e]) e++;
    if (e - r < 4) for (let k = r; k < e; k++) valid[k] = false;
    r = e;
  }
  const rowM = (CANYON_S1 - CANYON_S0) / (rows - 1);
  return wall.crests.map((crest, r) => {
    if (!valid[r]) return NaN;
    let nearest = rows;
    for (let k = 0; k < rows; k++) if (!valid[k]) nearest = Math.min(nearest, Math.abs(k - r));
    const run = Math.max(0, nearest - 1) * rowM;
    return 4 + (crest - 4) * smoothstep(0, 28, run);
  });
}

/** Linear value of `list` (one entry per canyon row) at `s`; NaN when either neighbour is NaN. */
function atRow(list: readonly number[], s: number): number {
  const f = clamp(((s - CANYON_S0) / (CANYON_S1 - CANYON_S0)) * (list.length - 1), 0, list.length - 1);
  const i = Math.min(list.length - 2, Math.floor(f));
  const a = list[i]!;
  const b = list[i + 1]!;
  return a + (b - a) * (f - i);
}

/** 0 inside the mouth's own range, rising to 1 over MOUTH_TAPER_M beyond it; always 1 on the other side of the pipe. */
export function mouthKeepOut(s: number, side: -1 | 1): number {
  const mouth = RIDE_LANDMARKS.mouthGrotto;
  if (side !== mouth.side) return 1;
  const away = Math.max(0, mouth.s - s, s - mouth.s1);
  return smoothstep(0, MOUTH_TAPER_M, away);
}

/**
 * The rows of the skirt on `side` (-1 left, +1 right): where it springs from and how much of it stands. Pure: it reads the
 * canyon's wall plan, the spline and the landmarks and builds nothing.
 */
export function planSkirt(ctx: BuildContext, shared: SynShared, side: -1 | 1): SkirtPlan {
  const wall = planWall(ctx, shared, side, canyonStep(ctx));
  const crests = standingCrests(wall);
  const sample = createTrackSample();
  const stations = span(CANYON_S0, CANYON_S1, skirtStep(ctx));
  const hold: number[] = [];
  const held: Array<{ d: number; y: number }> = [];
  const edge: number[] = [];
  for (const s of stations) {
    ctx.spline.sampleAt(0, s, 0, sample);
    const edgeY = sample.cy + side * sample.halfWidth * sample.bankTan;
    edge.push(edgeY);
    const offset = atRow(wall.offsets, s);
    const crest = atRow(crests, s);
    let w = 0;
    if (Number.isFinite(offset) && Number.isFinite(crest)) {
      w = (1 - smoothstep(SKIRT_MAX_STANDOFF_M - 4, SKIRT_MAX_STANDOFF_M, offset - sample.halfWidth))
        * smoothstep(SKIRT_MIN_CREST_OVER_EDGE_M, SKIRT_MIN_CREST_OVER_EDGE_M + 8, crest - edgeY);
    }
    hold.push(w);
    const p = pipeShare(s);
    held.push(w > 0 ? { d: offset + PIPE_CREST_OFFSET_M + WALL_PIPE_CREST_LEAD_M * (1 - p), y: crest } : { d: 0, y: 0 });
  }
  // the hold is smoothed along the pipe, so a wall that comes and goes never snaps the lip from one place to another
  const smooth = hold.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -SKIRT_SMOOTH_ROWS; k <= SKIRT_SMOOTH_ROWS; k++) {
      const j = i + k;
      if (j < 0 || j >= hold.length) continue;
      const wk = SKIRT_SMOOTH_ROWS + 1 - Math.abs(k);
      sum += hold[j]! * wk;
      weight += wk;
    }
    return sum / weight;
  });
  /** The wall's own place at row i, from the nearest row that has one within the smoothing reach (the hold is smoothed in over a gap). */
  const wallAt = (i: number): { d: number; y: number } | null => {
    for (let k = 0; k <= SKIRT_SMOOTH_ROWS; k++) {
      const before = held[i - k];
      if (before && before.y > 0) return before;
      const after = held[i + k];
      if (after && after.y > 0) return after;
    }
    return null;
  };
  const rows: SkirtRow[] = [];
  stations.forEach((s, i) => {
    ctx.spline.sampleAt(0, s, 0, sample);
    const wall = wallAt(i);
    const w = wall ? smooth[i]! : 0;
    const freeD = sample.halfWidth + SKIRT_FREE_GAP_M;
    const freeY = edge[i]! + SKIRT_FREE_H_M;
    const d = lerp(freeD, wall ? wall.d : freeD, w);
    const y = lerp(freeY, wall ? wall.y : freeY, w);
    const share = pipeShare(s) * mouthKeepOut(s, side);
    const u = side * d;
    rows.push({
      s, share: share < SKIRT_MIN_SHARE ? 0 : share, hold: w,
      ax: sample.cx + sample.rx * u, ay: y, az: sample.cz + sample.rz * u,
      ix: -side * sample.rx, iz: -side * sample.rz,
      cx: sample.cx, cy: sample.cy, cz: sample.cz, rx: sample.rx, rz: sample.rz, hw: sample.halfWidth, bankTan: sample.bankTan,
      edgeY: edge[i]!,
    });
  });
  const runs: Array<readonly [number, number]> = [];
  for (let r = 0; r < rows.length;) {
    if (rows[r]!.share <= 0) { r++; continue; }
    let e = r;
    while (e + 1 < rows.length && rows[e + 1]!.share > 0) e++;
    // a run that never grows past SKIRT_MIN_PEAK is a stub of a lip (the approach to the mouth, where the keep-out holds it back)
    let peak = 0;
    for (let k = r; k <= e; k++) peak = Math.max(peak, rows[k]!.share);
    if (e - r + 1 >= SKIRT_MIN_ROWS && peak >= SKIRT_MIN_PEAK) runs.push([r, e]);
    r = e + 1;
  }
  return { side, rows, runs };
}

// ───────────────────────────── 3. the curl ─────────────────────────────

/** One vertex of the skirt: world position, the arc length from the hem (m) and how far round the curl it is (0 root .. 1 tip). */
export interface SkirtVertex { p: V3; arc: number; lip: number }

/**
 * The cross-section of one row: SKIRT_COLS vertices, the hem of the curtain (or the hidden root of an attached lip), the root, and
 * nine round the curl to the tip. The radius ripples with the registered 80 m rhythm. Every vertex that stands over the channel's
 * footprint is lifted to the 24 m rule (plus the spare).
 */
export function skirtSection(row: SkirtRow): SkirtVertex[] {
  const radius = SKIRT_CURL_M * row.share * (1 + SKIRT_RIPPLE * Math.sin((row.s / SKIRT_BAND_M) * Math.PI * 2));
  const hold = row.hold;
  const out: SkirtVertex[] = [];
  let arc = 0;
  let last: V3 | null = null;
  for (let k = 0; k < SKIRT_COLS; k++) {
    let inward: number;
    let up: number;
    if (k === 0) {
      // the hem: hidden in the wall's back slope where the canyon holds the lip, the foot of a curtain where it hangs free
      inward = -ROOT_BACK_M * hold;
      up = -(ROOT_DOWN_M * hold + (1 - hold) * SKIRT_CURTAIN_M * row.share);
    } else if (k === 1) {
      inward = 0;
      up = 0;
    } else {
      const a = ((k - 1) / (SKIRT_COLS - 2)) * SKIRT_TURN;
      inward = radius * (1 - Math.cos(a));
      up = radius * Math.sin(a);
    }
    const x = row.ax + row.ix * inward;
    const z = row.az + row.iz * inward;
    let y = row.ay + up;
    const u = (x - row.cx) * row.rx + (z - row.cz) * row.rz;
    if (Math.abs(u) <= row.hw + 0.5) {
      y = Math.max(y, row.cy + clamp(u, -row.hw, row.hw) * row.bankTan + CLEAR_H + SKIRT_SPARE_M);
    }
    const p: V3 = [x, y, z];
    if (last) arc += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
    out.push({ p, arc, lip: k === 0 ? 0 : (k - 1) / (SKIRT_COLS - 2) });
    last = p;
  }
  return out;
}

// ───────────────────────────── 4. the paint ─────────────────────────────

/**
 * Tie-dye, flowing: truchet currents in even bands, cymatic rings in odd ones, a band every 80 m with a hue of its own (equal
 * luminance neighbours, so the change reads as colour, not as a flash). Brightness is only the course's governed glow and the
 * gentle beat share; the beat itself lifts the tip, not the light. aSkirt = [s m, arc m, lip 0..1, hue turns].
 */
function skirtMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:halfPipe:skirt', true);
  const a: Node = T.attribute('aSkirt', 'vec4');
  const dream = motion.dream(SKIRT_BAND_M);
  // the tip lifts on the beat: geometry, upward only
  m.positionNode = T.positionLocal.add(T.vec3(0, a.z.mul(a.z).mul(courseBeat(trip)).mul(SKIRT_BREATH_M), 0));
  m.colorNode = T.Fn(() => {
    const along = a.x.sub(dream).toVar();
    const band = T.floor(along.div(SKIRT_BAND_M)).toVar();
    const p = T.vec2(along.div(SKIRT_TILE_M), a.y.div(SKIRT_TILE_M)).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x, a.y).div(SKIRT_TILE_M)), motion.blur.div(SKIRT_TILE_M)).toVar();
    const hue = a.w.add(band.mul(0.137)).toVar();
    const color = T.vec3(0).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      color.assign(paintSurface(shared, 'truchet', p, px, { hue, glow: 0.2, level: 0.95 }));
    }).Else(() => {
      color.assign(paintSurface(shared, 'cymatics', p, px, { hue: hue.add(0.35), glow: 0.2, level: 0.95 }));
    });
    // the tip burns a little brighter where the neon line runs along it
    const tip = T.smoothstep(0.8, 1, a.z).mul(0.35).add(1);
    return T.vec4(depthHaze(shared, color.mul(tip), 160, 560), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 5. the module ─────────────────────────────

/** Where a rib arches: the rows nearest the middle of each 80 m band, with a share of at least half. */
export function ribRows(plan: SkirtPlan): number[] {
  const out: number[] = [];
  const first = Math.ceil(plan.rows[0]!.s / SKIRT_BAND_M - 0.5);
  const last = Math.floor(plan.rows[plan.rows.length - 1]!.s / SKIRT_BAND_M - 0.5);
  for (let n = first; n <= last; n++) {
    const at = (n + 0.5) * SKIRT_BAND_M;
    let best = -1;
    for (let r = 0; r < plan.rows.length; r++) {
      if (best < 0 || Math.abs(plan.rows[r]!.s - at) < Math.abs(plan.rows[best]!.s - at)) best = r;
    }
    if (best >= 0 && plan.rows[best]!.share >= 0.5) out.push(best);
  }
  return out;
}

export const buildSynHalfPipe: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const material = shared.own(skirtMaterial(shared, courseMotion(ctx, shared)));
  const grid = new AttrGrid([['aSkirt', 4]]);
  // a quad that touches any other channel's clear volume is left out
  const margin = clamp(skirtStep(ctx) * 0.75 + 1, 2, 8);
  const blocked = (p: Readonly<V3>): boolean => shared.clear.blocked(p[0], p[1], p[2], margin);
  /** Pieces of neon: a run of points is cut wherever a point would stand in a channel. */
  const neon: Array<{ color: string; points: V3[] }> = [];
  const cutInto = (points: readonly V3[], color: string): void => {
    let piece: V3[] = [];
    for (const p of points) {
      if (blocked(p)) {
        if (piece.length > 1) neon.push({ color, points: piece });
        piece = [];
      } else {
        piece.push(p);
      }
    }
    if (piece.length > 1) neon.push({ color, points: piece });
  };
  let any = false;

  for (const side of [-1, 1] as const) {
    const plan = planSkirt(ctx, shared, side);
    // each side's tie-dye is a different family of hues, so the two lips never mirror each other
    const hue = side > 0 ? 0.31 : 0;
    const tipColor = side > 0 ? SYN.teal : SYN.orange;
    for (const [first, last] of plan.runs) {
      const rows = plan.rows.slice(first, last + 1);
      const sections = rows.map((row) => skirtSection(row));
      grid.grid(
        rows.length, SKIRT_COLS,
        (r, c, out) => {
          const v = sections[r]![c]!;
          out[0] = v.p[0];
          out[1] = v.p[1];
          out[2] = v.p[2];
          return [rows[r]!.s, v.arc, v.lip, hue];
        },
        (_r, _c, p) => !blocked(p),
      );
      any = true;
      // the neon line follows the tip, and stops where the skirt does (a line must not stand in a channel either)
      cutInto(sections.map((sec): V3 => [sec[SKIRT_COLS - 1]!.p[0], sec[SKIRT_COLS - 1]!.p[1] + 0.2, sec[SKIRT_COLS - 1]!.p[2]]), tipColor);
    }
    // a rib under the lip every band, and a buttress to the sea where there is room outside every channel
    const runRows = new Set<number>();
    for (const [first, last] of plan.runs) for (let r = first; r <= last; r++) runRows.add(r);
    ribRows(plan).forEach((r, n) => {
      if (!runRows.has(r)) return;
      const row = plan.rows[r]!;
      const color = SYN_RAINBOW[(n * 2 + (side > 0 ? 4 : 0)) % SYN_RAINBOW.length]!;
      cutInto(skirtSection(row).slice(1).map((v): V3 => [v.p[0], v.p[1] - 0.4, v.p[2]]), color);
      const out: V3[] = BUTTRESS.map(([o, d]): V3 => [row.ax - row.ix * o, row.ay - d, row.az - row.iz * o]);
      const standing = out.every((p, i) => {
        const next = out[i + 1];
        if (!next) return !shared.clear.columnBlocked(p[0], p[2], p[1] - 1, p[1] + 1, 3);
        return !shared.clear.columnBlocked(p[0], p[2], Math.min(p[1], next[1]) - 1, Math.max(p[1], next[1]) + 1, 3);
      });
      if (standing) neon.push({ color, points: out });
    });
  }
  if (!any) return;
  const geometry = grid.build();
  if (!geometry) return;
  // the tip lifts by SKIRT_BREATH_M on the beat: the culling sphere has to cover that
  geometry.boundingSphere!.radius += SKIRT_BREATH_M;
  shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:halfPipe:skirts');

  // neon: a line along every lip, a rib under it every band and the buttresses (continuous lines, so nothing repeats along the travel)
  for (const { color, points } of neon) {
    const mid = points[points.length >> 1]!;
    polyline(glowBuilder(ctx, color, 2, mid[0], mid[2]), points, RIB_R * 0.75);
  }

  // three coloured lamps down the middle of the pipe for the boats (steady: the pool lights the nearest few)
  const sample = createTrackSample();
  const lamps: ReadonlyArray<readonly [share: number, color: string]> = [[0.22, SYN.magenta], [0.5, SYN.cyan], [0.78, SYN.gold]];
  for (const [share, color] of lamps) {
    ctx.spline.sampleAt(0, CANYON_S0 + (CANYON_S1 - CANYON_S0) * share, 0, sample);
    ctx.lights.add({ x: sample.cx, y: sample.cy + 12, z: sample.cz, color, intensity: 1500, distance: 90 });
  }
};
