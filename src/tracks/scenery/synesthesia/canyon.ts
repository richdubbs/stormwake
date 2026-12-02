/**
 * Zone 1: the tie-dye canyon walls, 40-70 m tall outside the water skirt, along the foot of the Melt Drop and the Tie-Dye
 * Half-Pipe (RIDE_LANDMARKS.canyonWalls, s 600-1000; never hard-coded distances). The wall only stands where its whole
 * cross-section clears every channel (the main loop, the nine routes, the corkscrew passing over the half-pipe's end):
 * it is first squeezed (a thin fin with a short back slope) where there is a little room, then stood back from the water,
 * and where that would put it WALL_MAX_STANDOFF_M or more away, or a vertex would still be inside a channel's clear
 * volume, it is left out and runs down to its foot at both ends of the gap. So the mouth of secret B, the stretch
 * where the Rabbit Hole runs beside the half-pipe and the corkscrew's coil are openings, not walls with a hole cut in them.
 *
 * Along the half-pipe (the `halfPipe` ride) the wall is reshaped into the pipe's silhouette: it stands closer to the
 * water, rises higher and its crest leans in over the channel. That lean is the wall's own, outside the channel; the
 * skirts that curl over the water above 24 m are drawn by ride/halfPipe.ts and attach under this crest (planWall,
 * pipeShare and WALL_PIPE_CREST_LEAD_M are exported for them).
 *
 * The walls are DMT geometry melting downward: a chrysanthemum mandala every WALL_TILE_M along the wall, an eye
 * opening in every third one, and Truchet currents dripping between them, each mandala set in a black and neon
 * ring. They BREATHE outward on every beat (never into the channel). The foot of each wall is held darker and the
 * distance sinks into dusk, so the course's edges and the boats stand off them.
 *
 * No strobing: the mandalas are WALL_TILE_M apart, so even at top speed fewer than 2 a second pass a boat
 * (WALL_MAX_HZ); the fine lines are blurred by the boat's own speed.
 */
import * as THREE from 'three/webgpu';
import { lerp, smoothstep } from '../../../core/math';
import { PATTERN_TRAVEL_MPS } from '../../../core/flashSafety';
import { WORLD_SOFTEN, courseBeat } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { courseColor } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../../layouts/ride/landmarks';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, courseMotion, depthHaze, glowBuilder, polyline, span, synShared, trackPoint, type CourseMotion,
  type SynShared, type V3,
} from './synKit';

/** The canyon runs over RIDE_LANDMARKS.canyonWalls: from the foot of the Melt Drop to the end of the half-pipe. */
export const CANYON_S0: number = RIDE_LANDMARKS.canyonWalls.s;
export const CANYON_S1: number = RIDE_LANDMARKS.canyonWalls.s1;
const TAPER_M = 70;
const halfPipe = RIDE_RIDES.find((r) => r.id === 'halfPipe');
if (!halfPipe) throw new Error('canyon: RIDE_RIDES has no halfPipe ride');
/** The Tie-Dye Half-Pipe ride (RIDE_RIDES): the stretch that gets the pipe silhouette. */
const PIPE_S0: number = halfPipe.s0;
const PIPE_S1: number = halfPipe.s1;
/** How far in front of the half-pipe's start the pipe silhouette begins to form, and where it is whole, m. */
const PIPE_FORM_M = 60;
/** The pipe silhouette is whole to this far before the half-pipe ends, and gone at its end, m. */
const PIPE_RELEASE_M = 70;
/** Metres from one wall mandala to the next. */
export const WALL_TILE_M = 64;
/** Height of the mandala row's centres, m. */
const WALL_CENTRE_M = 20;
/** The wall's drip down its Truchet currents, m/s. */
export const WALL_DRIP_MPS = 3;
/** How far a wall swells outward at the top of a beat, m. */
export const WALL_BREATH_M = 1.3;

/** The most wall mandalas a second that can pass a boat at top speed. */
export const WALL_MAX_HZ = PATTERN_TRAVEL_MPS / WALL_TILE_M;

/**
 * Cross-section of a wall, from the channel side outward: [offset beyond the base line (m, >= 0), height as a
 * fraction between the sunk foot and the crest].
 */
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [2.4, 0], [1.0, 0.13], [0.2, 0.36], [3.2, 0.5], [1.8, 0.7], [4.4, 0.92], [6.5, 1], [10.5, 0.97], [17, 0.66], [26, 0],
];
/**
 * The half-pipe's cross-section, same columns as PROFILE: the face stays close to the channel and its crest leans in
 * (negative offsets are toward the channel) before the back of the wall falls away.
 */
const PIPE_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [2.4, 0], [0.6, 0.13], [0, 0.32], [0.4, 0.52], [-0.3, 0.72], [-1.6, 0.9], [-3.4, 1], [2.2, 0.97], [11, 0.66], [21, 0],
];
const FOOT_Y = -8;
/** How much further in than the plain canyon wall's crest the half-pipe's crest stands (the lean), m. */
export const WALL_PIPE_CREST_LEAD_M = PROFILE[6]![0] - PIPE_PROFILE[6]![0];
/** The pipe walls stand this much closer to the water than the canyon's 7 m and carry noise of this much less, m. */
const PIPE_CLOSER_M = 2.4;
/** The pipe wall is at least this much higher over its own edge water than the plain canyon's 18 m, m. */
const PIPE_EXTRA_RISE_M = 12;

/** 0 on the plain canyon wall, 1 where it has the half-pipe's silhouette (main-loop distance `s`). */
export function pipeShare(s: number): number {
  return smoothstep(PIPE_S0 - PIPE_FORM_M, PIPE_S0, s) * (1 - smoothstep(PIPE_S1 - PIPE_RELEASE_M, PIPE_S1, s));
}

/** The columns from this one outward are the back slope of the wall, which a squeeze shortens. */
const BACK_SLOPE_FROM = 7;
/** The wall never stands further than this from the channel edge: beyond it, it is not the channel's wall, m. */
export const WALL_MAX_STANDOFF_M = 48;
/** Shares of the back slope tried, in order, before a wall is moved further out (a thin fin fits between two channels). */
const SQUEEZE: readonly number[] = [1, 0.6, 0.32];
/** The wall runs down to its foot over this many metres at each end of a gap in it. */
const GAP_TAPER_M = 28;
/** A stretch of wall shorter than this many rows is left out: a sliver is no wall. */
const MIN_WALL_ROWS = 4;

/** Offset (m) and height fraction of column `c` of the wall at pipe share `p`, its back slope kept to share `k`. */
function profileAt(c: number, p: number, k = 1): readonly [number, number] {
  const a = PROFILE[c]!;
  const b = PIPE_PROFILE[c]!;
  const offset = lerp(a[0], b[0], p);
  const level = lerp(a[1], b[1], p);
  if (c < BACK_SLOPE_FROM || k >= 1) return [offset, level];
  const crest = lerp(PROFILE[BACK_SLOPE_FROM - 1]![0], PIPE_PROFILE[BACK_SLOPE_FROM - 1]![0], p);
  return [crest + (offset - crest) * k, level];
}

function wallMaterial(s: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = s.trip;
  const u = trip.dmt;
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'syn:tieDye';
  m.side = THREE.DoubleSide;
  // along the course m, height m, and the horizontal direction away from the channel
  const a: Node = T.attribute('aWall', 'vec4');
  const lift = T.smoothstep(1, 17, T.positionGeometry.y);
  const swell = courseBeat(trip).mul(WALL_BREATH_M).mul(lift);
  m.positionNode = T.positionLocal.add(T.vec3(a.z, 0, a.w).mul(swell));

  m.colorNode = T.Fn(() => {
    const along = a.x;
    const height = T.positionWorld.y;
    const time = s.time;
    // melting: slow sheets sag down the wall
    const sag = T.sin(along.mul(0.13).add(height.mul(0.05)).add(time.mul(0.35))).mul(1.6)
      .add(T.sin(along.mul(0.047).sub(time.mul(0.21))).mul(2.2))
      .mul(T.smoothstep(0, 26, height));
    const grid = T.vec2(along.div(WALL_TILE_M), height.add(sag).sub(WALL_CENTRE_M).div(WALL_TILE_M)).toVar();
    const cell = T.floor(grid.add(0.5)).toVar();
    const local = grid.sub(cell).mul(2.45).toVar();
    // the drip carries the currents down
    const flowing = T.vec2(along.div(7.5), height.add(sag.mul(1.4)).add(time.mul(WALL_DRIP_MPS)).div(7.5)).toVar();
    // measured here, in uniform control flow
    const localPx = T.max(
      dmtPixelNode(T.vec2(along, height).div(WALL_TILE_M).mul(2.45)), motion.blur.div(WALL_TILE_M).mul(2.45),
    ).mul(WORLD_SOFTEN).toVar();
    const flowPx = T.max(dmtPixelNode(T.vec2(along, height).div(7.5)), motion.blur.div(7.5)).mul(WORLD_SOFTEN).toVar();

    const radius = T.length(local).toVar();
    const eyed = T.abs(T.mod(cell.x.add(300), 3)).lessThan(0.5);
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    const hue = cell.x.mul(0.29).add(cell.y.mul(0.17)).toVar();
    T.If(radius.lessThan(1.13), () => {
      T.If(eyed.and(radius.lessThan(0.43)), () => {
        signal.assign(dmtSignalNode('eyes', local.mul(1.12), localPx.mul(1.12), u, trip.detail));
        hue.addAssign(0.5);
      }).Else(() => {
        signal.assign(dmtSignalNode('mandala', local.mul(1.06), localPx.mul(1.06), u, trip.detail));
      });
    }).Else(() => {
      signal.assign(dmtSignalNode('truchet', flowing, flowPx, u, trip.detail));
      hue.addAssign(0.43);
    });
    const color = courseColor(trip, signal, { hue, glow: 0.18 }).toVar();

    // the ring each mandala is set in: black, a burning line, black
    const rim = radius.sub(1.15).sub(courseBeat(trip).mul(0.025));
    const soft = T.max(localPx, 0.003);
    const black = T.clamp(T.float(0.075).sub(T.abs(rim)).div(soft).add(0.5), 0, 1);
    const light = T.clamp(T.float(0.022).sub(T.abs(rim)).div(soft).add(0.5), 0, 1);
    const neon = courseColor(trip, T.vec4(hue.add(0.2), 1, 1, 0), { glow: 0.3, surface: 'accent' });
    color.assign(T.mix(color.mul(T.float(1).sub(black)), neon, light));

    // the foot is held much darker and distance sinks into dusk: the course's edge and the boats stand off the wall
    const shade = T.smoothstep(0, 24, height).mul(0.72).add(0.26);
    return T.vec4(depthHaze(s, color.mul(shade), 150, 520), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export interface Wall {
  stations: number[];
  /** Base-line offset from the centre line (m); NaN at a station where no wall can stand. */
  offsets: number[];
  crests: number[];
  /** pipeShare at each station. */
  pipe: number[];
  /** Share of the back slope kept at each station: 1 whole, less where the wall is squeezed in between two channels. */
  squeeze: number[];
}

/**
 * Base-line offsets from the centre (m) and crest heights of one side. A station's wall is pushed outward until every
 * channel (the main loop, the routes, the corkscrew above the half-pipe) is clear of its whole cross-section, first
 * squeezed (its back slope shortened) where there is a little room and moved out only when there is none. Where that
 * would take it WALL_MAX_STANDOFF_M or more from the channel it is not this channel's wall any more: no wall (NaN).
 */
export function planWall(ctx: BuildContext, s: SynShared, side: -1 | 1, step: number): Wall {
  const stations = span(CANYON_S0, CANYON_S1, step);
  const frame = {} as TrackFrame;
  const raw: number[] = [];
  const rawK: number[] = [];
  const crests: number[] = [];
  const pipe: number[] = [];
  for (const at of stations) {
    const p = pipeShare(at);
    pipe.push(p);
    const fade = smoothstep(CANYON_S0, CANYON_S0 + TAPER_M, at) * (1 - smoothstep(CANYON_S1 - TAPER_M, CANYON_S1, at));
    trackPoint(ctx, 0, at, 0, 0, frame);
    const cx = frame.cx, cz = frame.cz, rx = frame.rx, rz = frame.rz, hw = frame.halfWidth;
    const edge = trackPoint(ctx, 0, at, side * hw, 0, frame).y;
    const n = fbm3(at * 0.012 + side * 7.1, 2.3, side * 3.7, 3);
    const rise = p * PIPE_EXTRA_RISE_M;
    const full = side > 0 ? Math.max(edge + 18 + rise, 44 + 52 * (n - 0.25)) : Math.max(edge + 22 + rise, 38 + 40 * (n - 0.25));
    const crest = 4 + (Math.min(70, Math.max(40, full)) - 4) * fade;
    crests.push(crest);
    const first = hw + 7 - PIPE_CLOSER_M * p + (3 - 1.5 * p) * fbm3(at * 0.03, side, 5.5, 2);
    const clearAt = (d: number, k: number): boolean => {
      for (let c = 0; c < PROFILE.length; c++) {
        const [offset, level] = profileAt(c, p, k);
        const dd = side * (d + offset);
        const top = FOOT_Y + (crest - FOOT_Y) * level + 1;
        if (s.clear.columnBlocked(cx + rx * dd, cz + rz * dd, FOOT_Y, top, 4.5)) return false;
      }
      return true;
    };
    let found = NaN;
    let kept = 1;
    search: for (let d = first; d - hw <= WALL_MAX_STANDOFF_M; d += 3) {
      for (const k of SQUEEZE) {
        if (clearAt(d, k)) {
          found = d;
          kept = k;
          break search;
        }
      }
    }
    raw.push(found);
    rawK.push(kept);
  }
  // widen first (max), then smooth: every smoothed value stays at or beyond its own raw clear offset. Stations with no
  // wall take no part, and the squeeze of a window is its tightest, which only ever shrinks the footprint.
  const reach = Math.max(2, Math.round(28 / step));
  const inReach = (i: number): number[] => {
    const list: number[] = [];
    for (let j = Math.max(0, i - reach); j <= Math.min(raw.length - 1, i + reach); j++) if (Number.isFinite(raw[j]!)) list.push(j);
    return list;
  };
  const wide = raw.map((d, i) => (Number.isFinite(d) ? Math.max(...inReach(i).map((j) => raw[j]!)) : NaN));
  const offsets = wide.map((d, i) => {
    if (!Number.isFinite(d)) return NaN;
    const near = inReach(i);
    return near.reduce((sum, j) => sum + wide[j]!, 0) / near.length;
  });
  const squeeze = rawK.map((k, i) => (Number.isFinite(raw[i]!) ? Math.min(...inReach(i).map((j) => rawK[j]!)) : k));
  return { stations, offsets, crests, pipe, squeeze };
}

export const buildSynCanyon: SceneryModule = (ctx) => {
  const s = synShared(ctx);
  const material = s.own(wallMaterial(s, courseMotion(ctx, s)));
  const step = ctx.q.quality === 'low' ? 14 : ctx.q.quality === 'medium' ? 11 : 8;
  const frame = {} as TrackFrame;

  for (const side of [-1, 1] as const) {
    const wall = planWall(ctx, s, side, step);
    const rows = wall.stations.length;
    const cols = PROFILE.length;
    const standing = wall.offsets.map((d) => Number.isFinite(d));

    /** Vertex (r, c) of the wall for crest `crest`, and what the shader needs: along, height, push direction. */
    const place = (r: number, c: number, crest: number): { p: V3; info: number[] } => {
      const at = wall.stations[r]!;
      trackPoint(ctx, 0, at, 0, 0, frame);
      const [offset, level] = profileAt(c, wall.pipe[r]!, wall.squeeze[r]!);
      let y = FOOT_Y + (crest - FOOT_Y) * level;
      // folds only push outward, so they never eat into the clearance the base line was planned with
      const fold = c > 0 && c < cols - 1 ? 3.6 * fbm3(at * 0.045, y * 0.07, side * 11.3, 3) : 0;
      if (c > 0 && c < cols - 1) y += (fbm3(at * 0.05 + 40, c * 1.7, side * 2.9, 2) - 0.5) * 3;
      const d = side * ((standing[r] ? wall.offsets[r]! : frame.halfWidth + 7) + offset + fold);
      // the far wall's pattern is shifted half a tile, so the two sides never mirror each other
      return {
        p: [frame.cx + frame.rx * d, y, frame.cz + frame.rz * d],
        info: [at + (side > 0 ? WALL_TILE_M / 2 : 0), y, frame.rx * side, frame.rz * side],
      };
    };

    // Every vertex is checked where it really stands (smoothing may have moved a row into another channel), and a row
    // with any vertex inside a channel's clear volume is left out, with the stretches too short to be a wall.
    const valid = standing.slice();
    for (let r = 0; r < rows; r++) {
      if (!valid[r]) continue;
      for (let c = 0; c < cols && valid[r]; c++) {
        const { p } = place(r, c, wall.crests[r]!);
        if (s.clear.blocked(p[0], p[1], p[2], 1.5)) valid[r] = false;
      }
    }
    for (let r = 0; r < rows;) {
      if (!valid[r]) { r++; continue; }
      let e = r;
      while (e < rows && valid[e]) e++;
      if (e - r < MIN_WALL_ROWS) for (let k = r; k < e; k++) valid[k] = false;
      r = e;
    }
    // the wall runs down to the foot at both ends of every stretch: no cut face is left standing
    const rowM = (CANYON_S1 - CANYON_S0) / (rows - 1);
    const tapered = wall.crests.map((crest, r) => {
      if (!valid[r]) return crest;
      let nearest = rows;
      for (let k = 0; k < rows; k++) if (!valid[k]) nearest = Math.min(nearest, Math.abs(k - r));
      const run = Math.max(0, nearest - 1) * rowM;
      return 4 + (crest - 4) * smoothstep(0, GAP_TAPER_M, run);
    });

    const grid = new AttrGrid([['aWall', 4]]);
    grid.grid(
      rows, cols,
      (r, c, out) => {
        const { p, info } = place(r, c, tapered[r]!);
        out[0] = p[0];
        out[1] = p[1];
        out[2] = p[2];
        return info;
      },
      (r) => valid[r]!,
    );
    const geometry = grid.build();
    if (geometry) {
      geometry.boundingSphere!.radius += WALL_BREATH_M;
      s.addMesh(ctx, new THREE.Mesh(geometry, material), `syn:canyon:${side < 0 ? 'left' : 'right'}`);
    }

    // continuous neon lines (no repetition along travel): the crest and one melting seam, one run per stretch of wall
    let rim: V3[] = [];
    let seam: V3[] = [];
    const flush = (): void => {
      if (rim.length > 1) {
        const mid = rim[rim.length >> 1]!;
        polyline(glowBuilder(ctx, side > 0 ? SYN.magenta : SYN.cyan, 2.2, mid[0], mid[2]), rim, 0.42);
        const seamMid = seam[seam.length >> 1]!;
        polyline(glowBuilder(ctx, side > 0 ? SYN.gold : SYN.lime, 1.4, seamMid[0], seamMid[2]), seam, 0.26);
      }
      rim = [];
      seam = [];
    };
    for (let r = 0; r < rows; r++) {
      if (!valid[r]) {
        flush();
        continue;
      }
      const rimAt = place(r, 6, tapered[r]!).p;
      rim.push([rimAt[0], rimAt[1] + 0.25, rimAt[2]]);
      const seamAt = place(r, 3, tapered[r]!); // leaves `frame` on this row
      seam.push([seamAt.p[0] - frame.rx * side * 0.2, seamAt.p[1], seamAt.p[2] - frame.rz * side * 0.2]);
    }
    flush();
  }
};
