/**
 * The channel's walls say where the course is. On every hard-walled parapet:
 *  - a continuous neon line along the crest IN THE EDGE'S OWN COLOUR, the same as the water's rim: CYAN on the
 *    left, HOT PINK on the right, so which side a wall is on can never be mistaken;
 *  - a DMT trim on the parapet's inner face: dim lattice tilework (the water's rim and the crest stay the brightest
 *    things at the edge), carried and blurred by speed so that it never flickers past.
 * They run WITH travel and stand just outside the channel. They are skipped inside tunnels, over the omitted
 * stretches and wherever another channel is there.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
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
      if (sample.wall !== 'hard' || inTunnel || isOmittedRow(0, s)) {
        flush();
        continue;
      }
      const u = side * (sample.halfWidth + OUTSIDE_M);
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
  const wanted = (s: number): boolean => ctx.spline.sampleAt(0, Math.min(s, length - 0.01), 0, sample).wall === 'hard'
    && !isOmittedRow(0, s) && !ctx.layout.tunnels.some((t) => t.branch === 0 && s >= t.s0 && s <= t.s1);
  for (const side of [-1, 1] as const) {
    grid.grid(
      count + 1, 2,
      (r, c, out) => {
        const s = (r / count) * length;
        ctx.spline.sampleAt(0, Math.min(s, length - 0.01), 0, sample);
        const u = side * (sample.halfWidth + TRIM_OUTSIDE_M);
        const up = c * SYN_PARAPET_M;
        out[0] = sample.cx + sample.rx * u;
        out[1] = sample.cy + side * sample.halfWidth * sample.bankTan + up + (c === 0 ? -0.9 : 0);
        out[2] = sample.cz + sample.rz * u;
        return [s + (side > 0 ? TRIM_TILE_M / 2 : 0), up, side];
      },
      (r, _c, p) => wanted((r / count) * length) && !shared.clear.blocked(p[0], p[1], p[2], -0.05),
    );
  }
  const geometry = grid.build();
  if (geometry) {
    const material = shared.own(trimMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:parapet');
  }
}
