/**
 * Zone 1, The Melting Spillway: canyon walls 40-70 m tall outside the water skirt, along the Tie-Dye Bend and the
 * spillway steps. On the inside of the bend they stand beyond the Lotus Slipstream.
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
import { smoothstep } from '../../../core/math';
import { PATTERN_TRAVEL_MPS } from '../../../core/flashSafety';
import { WORLD_SOFTEN, courseBeat } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { courseColor } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { fbm3 } from '../kit/noise';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, courseMotion, depthHaze, glowBuilder, polyline, span, synShared, trackPoint, type CourseMotion,
  type SynShared, type V3,
} from './synKit';

export const CANYON_S0 = 236;
export const CANYON_S1 = 884;
const TAPER_M = 70;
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
const FOOT_Y = -8;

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

interface Wall {
  stations: number[];
  offsets: number[];
  crests: number[];
}

/** Base-line offsets from the centre (m) and crest heights of one side, pushed outward until every channel is clear. */
function planWall(ctx: BuildContext, s: SynShared, side: -1 | 1, step: number): Wall {
  const stations = span(CANYON_S0, CANYON_S1, step);
  const frame = {} as TrackFrame;
  const raw: number[] = [];
  const crests: number[] = [];
  for (const at of stations) {
    const fade = smoothstep(CANYON_S0, CANYON_S0 + TAPER_M, at) * (1 - smoothstep(CANYON_S1 - TAPER_M, CANYON_S1, at));
    trackPoint(ctx, 0, at, 0, 0, frame);
    const cx = frame.cx, cz = frame.cz, rx = frame.rx, rz = frame.rz, hw = frame.halfWidth;
    const edge = trackPoint(ctx, 0, at, side * hw, 0, frame).y;
    const n = fbm3(at * 0.012 + side * 7.1, 2.3, side * 3.7, 3);
    const full = side > 0 ? Math.max(edge + 18, 44 + 52 * (n - 0.25)) : Math.max(edge + 22, 38 + 40 * (n - 0.25));
    const crest = 4 + (Math.min(70, Math.max(40, full)) - 4) * fade;
    crests.push(crest);
    let d = hw + 7 + 3 * fbm3(at * 0.03, side, 5.5, 2);
    for (let tries = 0; tries < 40; tries++) {
      let hit = false;
      for (const [offset, level] of PROFILE) {
        const dd = side * (d + offset);
        const top = FOOT_Y + (crest - FOOT_Y) * level + 1;
        if (s.clear.columnBlocked(cx + rx * dd, cz + rz * dd, FOOT_Y, top, 4.5)) { hit = true; break; }
      }
      if (!hit) break;
      d += 3;
    }
    raw.push(d);
  }
  // widen first (max), then smooth: every smoothed value stays at or beyond its own raw clear offset
  const reach = Math.max(2, Math.round(28 / step));
  const wide = raw.map((_, i) => {
    let best = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(raw.length - 1, i + reach); j++) best = Math.max(best, raw[j]!);
    return best;
  });
  const offsets = wide.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(raw.length - 1, i + reach); j++) { sum += wide[j]!; count++; }
    return sum / count;
  });
  return { stations, offsets, crests };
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
    const points: V3[] = [];
    const info: number[][] = [];
    const rim: V3[] = [];
    const seam: V3[] = [];
    for (let r = 0; r < rows; r++) {
      const at = wall.stations[r]!;
      trackPoint(ctx, 0, at, 0, 0, frame);
      for (let c = 0; c < cols; c++) {
        const [offset, level] = PROFILE[c]!;
        let y = FOOT_Y + (wall.crests[r]! - FOOT_Y) * level;
        // folds only push outward, so they never eat into the clearance the base line was planned with
        const fold = c > 0 && c < cols - 1 ? 3.6 * fbm3(at * 0.045, y * 0.07, side * 11.3, 3) : 0;
        if (c > 0 && c < cols - 1) y += (fbm3(at * 0.05 + 40, c * 1.7, side * 2.9, 2) - 0.5) * 3;
        const d = side * (wall.offsets[r]! + offset + fold);
        const point: V3 = [frame.cx + frame.rx * d, y, frame.cz + frame.rz * d];
        points.push(point);
        // the far wall's pattern is shifted half a tile, so the two sides never mirror each other
        info.push([at + (side > 0 ? WALL_TILE_M / 2 : 0), y, frame.rx * side, frame.rz * side]);
        if (c === 6) rim.push([point[0], y + 0.25, point[2]]);
        if (c === 3) seam.push([point[0] - frame.rx * side * 0.2, y, point[2] - frame.rz * side * 0.2]);
      }
    }
    // columns climb away from the channel and rows run along +s
    const grid = new AttrGrid([['aWall', 4]]);
    grid.grid(rows, cols, (r, c, out) => {
      const p = points[r * cols + c]!;
      out[0] = p[0];
      out[1] = p[1];
      out[2] = p[2];
      return info[r * cols + c]!;
    });
    const geometry = grid.build();
    if (geometry) {
      geometry.boundingSphere!.radius += WALL_BREATH_M;
      s.addMesh(ctx, new THREE.Mesh(geometry, material), `syn:canyon:${side < 0 ? 'left' : 'right'}`);
    }
    const mid = trackPoint(ctx, 0, (CANYON_S0 + CANYON_S1) / 2, 0, 0, frame);
    // continuous neon lines (no repetition along travel): the crest and one melting seam
    polyline(glowBuilder(ctx, side > 0 ? SYN.magenta : SYN.cyan, 2.2, mid.x, mid.z), rim, 0.42);
    polyline(glowBuilder(ctx, side > 0 ? SYN.gold : SYN.lime, 1.4, mid.x, mid.z), seam, 0.26);
  }
};
