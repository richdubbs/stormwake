/**
 * The channel's walls say where the course is. On every hard-walled parapet:
 *  - a continuous neon line along the crest IN THE EDGE'S OWN COLOUR, the same as the water's rim: CYAN on the
 *    left, HOT PINK on the right, so which side a wall is on can never be mistaken;
 *  - a DMT trim on the parapet's inner face: dim lattice tilework (the water's rim and the crest stay the brightest
 *    things at the edge), carried and blurred by speed so that it never flickers past.
 * They run WITH travel and stand just outside the channel. They are skipped inside tunnels, over the omitted
 * stretches and wherever another channel is there.
 *
 * Every DOORWAY of the main loop (BranchDef.doorway: the one-sided window through which a hidden route is entered)
 * is left open and unmarked on its own side: no crest line and no trim over its range (plus DOORWAY_GAP_M each end), so
 * a mouth is never drawn as a wall and a mouth is never outlined either. The opposite wall keeps its marks.
 *
 * A mark stands beyond the widest edge of its own row and the two beside it, plus how far the straight chord to the next
 * row cuts in on a bend (rowReach): where the channel widens or turns quickly (the whale's mouth, the R73 bends) a chord
 * drawn from the edge of one row to the next otherwise passes inside the water of a row between them.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample, type TrackLayout } from '../../../core/types';
import { dmtPixelNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import type { BuildContext, SceneryModule } from '../kit/types';
import {
  AttrGrid, SYN, courseMotion, depthHaze, glowBuilder, opaqueMaterial, paintSurface, polyline, synShared,
  type CourseMotion, type SynShared, type V3,
} from './synKit';
import { SYN_PARAPET_M, isOmittedRow } from './terrainStyle';

/** The line sits this far outside the channel edge, on top of the parapet. */
const OUTSIDE_M = 0.5;
const RUN_POINTS = 18;
/** The trim stands this far outside the edge, in front of the parapet's face. */
const TRIM_OUTSIDE_M = 0.07;
const TRIM_TILE_M = 7;
/** The unmarked gap runs this far past each end of a doorway's range, m (a tube's own width and a sample's slack). */
export const DOORWAY_GAP_M = 2;

/** One doorway cut in the wall of the main loop: `side` -1 left, +1 right, `s0`..`s1` main-loop distance, m. */
export interface MainDoorway { branch: number; s0: number; s1: number; side: -1 | 1 }

/**
 * Every doorway that opens onto the MAIN loop: the branches carrying `doorway` whose parent is the main (a route off
 * a route, SecretDef.parent, has its doorway in the wall of that route, which this module never draws). Read from the
 * layout, never hard-coded, so adding or moving a hidden route moves its gap with it.
 */
export function mainDoorways(layout: Pick<TrackLayout, 'branches'>): MainDoorway[] {
  const out: MainDoorway[] = [];
  layout.branches.forEach((def, branch) => {
    if (branch === 0 || !def.doorway) return;
    if ((def.secret?.parent ?? 0) !== 0) return;
    out.push({ branch, s0: def.doorway.s0, s1: def.doorway.s1, side: def.doorway.side });
  });
  return out;
}

/** True when main-loop distance `s` on wall `side` lies inside a doorway's range, widened by DOORWAY_GAP_M each end. */
export function inDoorway(doorways: readonly MainDoorway[], side: -1 | 1, s: number): boolean {
  for (const d of doorways) {
    if (d.side === side && s >= d.s0 - DOORWAY_GAP_M && s <= d.s1 + DOORWAY_GAP_M) return true;
  }
  return false;
}

/**
 * Per row i of the `count + 1` rows along the main loop: how far from the centre line (m) a mark must stand to be outside
 * the water at every place the chord from the row before to the row after passes. The widest half width of the row and
 * its neighbours, plus the sag of a chord on the turn between them (chord x turn angle / 8).
 */
export function rowReach(ctx: BuildContext, count: number): number[] {
  const sample = createTrackSample();
  const length = ctx.spline.length(0);
  const hw: number[] = [];
  const heading: number[] = [];
  for (let i = 0; i <= count; i++) {
    ctx.spline.sampleAt(0, i === count ? length - 0.01 : (i / count) * length, 0, sample);
    hw.push(sample.halfWidth);
    heading.push(Math.atan2(sample.tx, sample.tz));
  }
  const chord = length / count;
  const turn = (a: number, b: number): number => {
    const d = Math.abs(a - b) % (Math.PI * 2);
    return d > Math.PI ? Math.PI * 2 - d : d;
  };
  return hw.map((own, i) => {
    // row 0 and row `count` are one place on the closed loop
    const prev = i === 0 ? count - 1 : i - 1;
    const next = i === count ? 1 : i + 1;
    return Math.max(hw[prev]!, own, hw[next]!) + (chord * Math.max(turn(heading[prev]!, heading[i]!), turn(heading[i]!, heading[next]!))) / 8;
  });
}

function trimMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const m = opaqueMaterial('syn:parapet', true);
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -2;
  const a: Node = T.attribute('aTrim', 'vec3'); // along m, up m, side -1 or 1
  const dream = motion.dream(TRIM_TILE_M * 3);
  m.colorNode = T.Fn(() => {
    const p = T.vec2(a.x.sub(dream).div(TRIM_TILE_M), a.y.div(SYN_PARAPET_M).sub(0.5)).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x, a.y).div(TRIM_TILE_M)), motion.blur.div(TRIM_TILE_M)).toVar();
    const color = paintSurface(shared, 'lattice', p.mul(2.1), px.mul(2.1), {
      hue: a.z.mul(0.2).add(a.x.mul(0.0017)), level: 0.4,
    }).toVar();
    // a black skirt at the water and under the crest
    color.mulAssign(T.smoothstep(0.15, 0.85, a.y).mul(T.smoothstep(SYN_PARAPET_M - 0.1, SYN_PARAPET_M - 0.55, a.y)));
    return T.vec4(depthHaze(shared, color, 140, 480), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export const buildSynEdges: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const step = ctx.q.quality === 'low' ? 11 : ctx.q.quality === 'medium' ? 9 : 6;
  const sample = createTrackSample();
  const length = ctx.spline.length(0);
  const doorways = mainDoorways(ctx.layout);
  const reach = rowReach(ctx, Math.ceil(length / step));
  for (const side of [-1, 1] as const) {
    let run: V3[] = [];
    const hex = side < 0 ? SYN.cyan : SYN.magenta;
    const flush = (): void => {
      if (run.length > 1) {
        const mid = run[run.length >> 1]!;
        // any hotter and the pink line turned near-white where it ran close past the camera
        polyline(glowBuilder(ctx, hex, 1.4, mid[0], mid[2]), run, 0.26);
      }
      run = [];
    };
    const count = Math.ceil(length / step);
    for (let i = 0; i <= count; i++) {
      const s = (i / count) * length;
      ctx.spline.sampleAt(0, i === count ? length - 0.01 : s, 0, sample);
      const inTunnel = ctx.layout.tunnels.some((t) => t.branch === 0 && s >= t.s0 && s <= t.s1);
      if (sample.wall !== 'hard' || inTunnel || isOmittedRow(0, s) || inDoorway(doorways, side, s)) {
        flush();
        continue;
      }
      const u = side * (reach[i]! + OUTSIDE_M);
      const point: V3 = [
        sample.cx + sample.rx * u,
        sample.cy + side * sample.halfWidth * sample.bankTan + SYN_PARAPET_M + 0.15,
        sample.cz + sample.rz * u,
      ];
      if (shared.clear.blocked(point[0], point[1], point[2], 0.1)) {
        flush();
        continue;
      }
      run.push(point);
      if (run.length >= RUN_POINTS) {
        flush();
        run.push(point);
      }
    }
    flush();
  }
  trims(ctx, shared, step);
};

/** The inner faces of the parapets, both sides, as one mesh. */
function trims(ctx: BuildContext, shared: SynShared, step: number): void {
  const sample = createTrackSample();
  const length = ctx.spline.length(0);
  const grid = new AttrGrid([['aTrim', 3]]);
  const count = Math.ceil(length / step);
  const doorways = mainDoorways(ctx.layout);
  const reach = rowReach(ctx, count);
  const wanted = (s: number, side: -1 | 1): boolean => ctx.spline.sampleAt(0, Math.min(s, length - 0.01), 0, sample).wall === 'hard'
    && !isOmittedRow(0, s) && !ctx.layout.tunnels.some((t) => t.branch === 0 && s >= t.s0 && s <= t.s1)
    && !inDoorway(doorways, side, s);
  for (const side of [-1, 1] as const) {
    grid.grid(
      count + 1, 2,
      (r, c, out) => {
        const s = (r / count) * length;
        ctx.spline.sampleAt(0, Math.min(s, length - 0.01), 0, sample);
        const u = side * (reach[r]! + TRIM_OUTSIDE_M);
        const up = c * SYN_PARAPET_M;
        out[0] = sample.cx + sample.rx * u;
        out[1] = sample.cy + side * sample.halfWidth * sample.bankTan + up + (c === 0 ? -0.9 : 0);
        out[2] = sample.cz + sample.rz * u;
        return [s + (side > 0 ? TRIM_TILE_M / 2 : 0), up, side];
      },
      (r, _c, p) => wanted((r / count) * length, side) && !shared.clear.blocked(p[0], p[1], p[2], -0.05),
    );
  }
  const geometry = grid.build();
  if (geometry) {
    const material = shared.own(trimMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:parapet');
  }
}
