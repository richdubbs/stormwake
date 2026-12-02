/**
 * The Kaleidoscope Vortex: the "twisting inverted water tunnel", as far as single-height water allows. The physical
 * water only rolls; this file draws a 40 m radius tube whose axis stands 8 m over the centre of the water
 * (SYNESTHESIA_TUBE: the layout's tunnel, real s 3789-4188, the rising R127 hairpin after the Tomb Corridor), the last
 * step before the light-waterfall climb to the Ego Lip. It reads the tube's range and size from the layout alone, so it
 * follows the tunnel wherever the layout puts it; the climb's ribbons (ego.ts) start just after its exit ring. Its whole shell is a DMT tunnel: star tilework and
 * morphing lattices taking turns ring band by ring band, counter-turning, under a kaleidoscope that morphs between
 * six and twelve folds once every two bars, with a ring of light every 24 m that swells on each beat. Three Truchet
 * water ribbons spiral over the ceiling and a neon rib stands every 56 m. Ceiling and ribbons stay at least 24 m
 * above the local water at every (s, u). The tube casts no shadow.
 *
 * No strobing: the ring structure rides a dream offset (courseDmt), so no more than DREAM_HZ of its bands pass a
 * boat in a second at any speed, and the fine lines are blurred by the speed.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../core/math';
import { createTrackSample, type TrackSample } from '../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { SYNESTHESIA_TUBE } from '../../layouts/synesthesia';
import type { BuildContext, SceneryModule } from '../kit/types';
import {
  AttrGrid, CLEAR_H, SYN, SYN_PATTERNS, additiveMaterial, courseMotion, depthHaze, distanceFade, glowBuilder,
  opaqueMaterial, paintSurface, polyline, span, synShared, SYN_RAINBOW, type CourseMotion, type SynShared, type V3,
} from './synKit';

/** The shell stops at least this far under the centre water; a dark ledge closes the gap to the channel edges. */
const SHELL_FOOT_H = -4;
const RIBBON_RADIUS = SYNESTHESIA_TUBE.radius - 0.9;
const RIBBON_WIDTH_M = 3.4;
export const RIBBON_PITCH_M = 150;
export const RIBBON_COUNT = 3;
/** Ribbons keep this much spare height over the 24 m rule. */
const RIBBON_SPARE_M = 1.2;

/** The shell's geometry of light, in metres along the tube. */
export const TUBE_PAINT = {
  /** One ring of light every this far, and one band of each lattice every two rings. */
  ringM: 24, bandM: 48,
  /** Metres of travel per unit of the lattice patterns. */
  tileM: 15,
  /** The fold twists this many metres per turn and drifts at this rate, turns a second. */
  twistM: 900, twistRevPerS: 0.012,
  /** Fold orders the kaleidoscope morphs between, and how many beats one morph takes. */
  foldLow: 6, foldHigh: 12, morphBeats: 8,
  /** Speed of the water ribbons along the tube, m/s, and metres per unit of their braid. */
  ribbonMps: 12, ribbonTileM: 9,
} as const;

/** World point of the tube cross-section at `sample`: angle 0 = right, PI/2 = top. */
export function tubePoint(sample: TrackSample, radius: number, angle: number, out: V3): V3 {
  const u = Math.cos(angle) * radius;
  out[0] = sample.cx + sample.rx * u;
  out[1] = sample.cy + SYNESTHESIA_TUBE.axisHeight + Math.sin(angle) * radius;
  out[2] = sample.cz + sample.rz * u;
  return out;
}

/** Height of that point over the local water (the water at u clamped to the channel). */
export function tubeClearance(sample: TrackSample, radius: number, angle: number): number {
  const u = Math.cos(angle) * radius;
  const water = clamp(u, -sample.halfWidth, sample.halfWidth) * sample.bankTan;
  return SYNESTHESIA_TUBE.axisHeight + Math.sin(angle) * radius - water;
}

/**
 * Where the shell stops on one side (a negative angle below horizontal): under that side's water edge too, so the
 * low side of a bank shows wall right down to the water, but never inside |u| <= halfWidth + 4.
 */
export function footAngle(sample: TrackSample, side: -1 | 1): number {
  const { radius, axisHeight } = SYNESTHESIA_TUBE;
  const reach = Math.min(radius - 0.5, sample.halfWidth + 4);
  const lowest = axisHeight - Math.sqrt(radius * radius - reach * reach);
  const wanted = Math.min(SHELL_FOOT_H, side * sample.halfWidth * sample.bankTan - 3);
  return Math.asin((Math.max(lowest, wanted) - axisHeight) / radius);
}

/** The arc of angles around the crown where a ribbon of `radius` stays above the 24 m rule plus its spare. */
export function ribbonArc(sample: TrackSample, radius: number): readonly [number, number] {
  const STEP = Math.PI / 180;
  let lo = Math.PI / 2;
  let hi = Math.PI / 2;
  while (lo - STEP > 0 && tubeClearance(sample, radius, lo - STEP) >= CLEAR_H + RIBBON_SPARE_M) lo -= STEP;
  while (hi + STEP < Math.PI && tubeClearance(sample, radius, hi + STEP) >= CLEAR_H + RIBBON_SPARE_M) hi += STEP;
  return [lo, hi];
}

function shellMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:tube', true);
  const a: Node = T.attribute('aTube', 'vec2'); // angle (turns), s (m)
  const P = TUBE_PAINT;
  const dream = motion.dream(P.bandM);
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    // the kaleidoscope: sectors twist slowly down the tube, and their number morphs with the music
    const morph = T.float(0.5).sub(T.cos(trip.uSongBeat.mul(Math.PI * 2 / P.morphBeats)).mul(0.5));
    const sides = T.mix(T.float(P.foldLow), T.float(P.foldHigh), T.smoothstep(0.3, 0.7, morph));
    const turned = a.x.add(a.y.mul(1 / P.twistM)).add(shared.time.mul(P.twistRevPerS));
    const fold = T.abs(T.fract(turned.mul(sides)).sub(0.5)).mul(2).toVar();
    const around = a.x.mul(Math.PI * 2 * SYNESTHESIA_TUBE.radius).div(P.tileM).toVar();
    const px = T.max(dmtPixelNode(T.vec2(around, a.y.div(P.tileM))), motion.blur.div(P.tileM))
      .mul(WORLD_SOFTEN).toVar();
    const band = T.floor(along.div(P.bandM)).toVar();
    const hue = band.mul(0.173).add(fold.mul(0.12)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      const p = T.vec2(fold.mul(2.4), along.div(P.tileM).add(u.a.x.mul(0.25)));
      signal.assign(dmtSignalNode('girih', p, px, u, trip.detail));
    }).Else(() => {
      // this layer turns the other way
      const p = T.vec2(around.sub(shared.time.mul(0.5)), along.div(P.tileM).sub(u.a.x.mul(0.25)));
      signal.assign(dmtSignalNode('lattice', p, px, u, trip.detail));
      hue.addAssign(0.4);
    });
    const color = courseColor(trip, signal, { hue, glow: 0.18, level: 0.8 }).toVar();

    // a ring of light every ringM, black on both sides, blooming on each beat
    const beat = courseBeat(trip);
    const from = T.abs(T.fract(along.div(P.ringM)).sub(0.5)).mul(P.ringM).toVar();
    const soft = T.max(px.mul(P.tileM), 0.05);
    const half = beat.mul(0.55).add(0.4);
    const black = T.clamp(half.add(0.9).sub(from).div(soft).add(0.5), 0, 1);
    const light = T.clamp(half.sub(from).div(soft).add(0.5), 0, 1);
    const neon = courseColor(trip, T.vec4(hue.add(0.22), 1, 1, 0), { glow: 0.3, surface: 'accent' });
    color.assign(T.mix(color.mul(T.float(1).sub(black.mul(0.94))), neon, light));
    return T.vec4(depthHaze(shared, color, 130, 420), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function ribbonMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:tubeRibbons');
  const a: Node = T.attribute('aRib', 'vec3'); // s (m), across -1..1, ribbon index
  const P = TUBE_PAINT;
  const dream = motion.dream(P.ribbonTileM * 2);
  m.colorNode = T.Fn(() => {
    const run = a.x.sub(shared.time.mul(P.ribbonMps)).sub(dream).div(P.ribbonTileM);
    const p = T.vec2(a.y.mul(0.95), run).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.y.mul(0.95), a.x.div(P.ribbonTileM))), motion.blur.div(P.ribbonTileM)).toVar();
    const paint = paintSurface(shared, 'truchet', p, px, { hue: a.z.mul(0.27).add(0.5), level: 0.5 });
    const edge = T.smoothstep(0.62, 1, T.abs(a.y)).oneMinus();
    return T.vec4(paint.mul(edge.mul(0.85).add(0.15)).mul(distanceFade(420, 700)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildShell(ctx: BuildContext, shared: SynShared): void {
  const { branch, s0, s1, radius } = SYNESTHESIA_TUBE;
  const step = ctx.q.quality === 'low' ? 14 : ctx.q.quality === 'medium' ? 10 : 7;
  const stations = span(s0, s1, step);
  const segments = Math.max(22, Math.round(40 * ctx.q.detail));
  const sample = createTrackSample();
  const grid = new AttrGrid([['aTube', 2]]);
  // columns: left ledge at the channel edge, the arc from the left foot over the crown, right ledge
  grid.grid(stations.length, segments + 3, (r, c, out) => {
    const s = stations[r]!;
    ctx.spline.sampleAt(branch, s, 0, sample);
    if (c === 0 || c === segments + 2) {
      const side = c === 0 ? -1 : 1;
      const u = side * (sample.halfWidth - 0.2); // starts under the water edge: no gap to look down
      out[0] = sample.cx + sample.rx * u;
      out[1] = sample.cy + side * sample.halfWidth * sample.bankTan - 2.6;
      out[2] = sample.cz + sample.rz * u;
      return [c === 0 ? 0.5 : 0, s];
    }
    const first = Math.PI - footAngle(sample, -1);
    const angle = first + ((footAngle(sample, 1) - first) * (c - 1)) / segments;
    tubePoint(sample, radius, angle, out);
    return [angle / (Math.PI * 2), s];
  });
  const geometry = grid.build();
  if (geometry) {
    const material = shared.own(shellMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:tube');
  }
}

function buildRibbons(ctx: BuildContext, shared: SynShared): void {
  const { branch, s0, s1 } = SYNESTHESIA_TUBE;
  const step = ctx.q.quality === 'low' ? 9 : ctx.q.quality === 'medium' ? 7 : 4;
  const stations = span(s0 + 4, s1 - 4, step);
  const sample = createTrackSample();
  const grid = new AttrGrid([['aRib', 3]]);
  const halfAngle = RIBBON_WIDTH_M / 2 / RIBBON_RADIUS;
  for (let k = 0; k < RIBBON_COUNT; k++) {
    grid.grid(stations.length, 3, (r, c, out) => {
      const s = stations[r]!;
      ctx.spline.sampleAt(branch, s, 0, sample);
      const [lo, hi] = ribbonArc(sample, RIBBON_RADIUS);
      const mid = (lo + hi) / 2;
      const swing = Math.max(0, (hi - lo) / 2 - halfAngle);
      const centre = mid + swing * Math.sin(((s - s0) / RIBBON_PITCH_M) * Math.PI * 2 + (k * Math.PI * 2) / RIBBON_COUNT);
      tubePoint(sample, RIBBON_RADIUS - k * 0.25, centre + (c - 1) * halfAngle, out);
      return [s, c - 1, k];
    });
  }
  const geometry = grid.build();
  if (geometry) {
    const material = shared.own(ribbonMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:tubeRibbons', 700);
  }
}

/** Neon ribs at the registered spacing and a double ring at each mouth. */
function buildRibs(ctx: BuildContext): void {
  const { branch, s0, s1, radius } = SYNESTHESIA_TUBE;
  const sample = createTrackSample();
  const arc = (s: number, r: number): V3[] => {
    ctx.spline.sampleAt(branch, s, 0, sample);
    const from = Math.PI - footAngle(sample, -1);
    const to = footAngle(sample, 1);
    return Array.from({ length: 41 }, (_, i) => tubePoint(sample, r, from + ((to - from) * i) / 40, [0, 0, 0]));
  };
  const spec = SYN_PATTERNS.tubeRibs;
  for (let s = s0 + spec.periodM, i = 0; s < s1 - spec.periodM * 0.5; s += spec.periodM, i++) {
    const rib = arc(s, radius - 0.5);
    polyline(glowBuilder(ctx, SYN_RAINBOW[i % SYN_RAINBOW.length]!, 1.4, rib[20]![0], rib[20]![2]), rib, 0.4);
  }
  for (const [s, dir] of [[s0, -1], [s1, 1]] as const) {
    const outer = arc(s, radius + 0.3);
    const inner = arc(s + dir * 2.5, radius + 1.8);
    polyline(glowBuilder(ctx, SYN.magenta, 2.4, outer[20]![0], outer[20]![2]), outer, 0.9);
    polyline(glowBuilder(ctx, SYN.cyan, 1.8, inner[20]![0], inner[20]![2]), inner, 0.5);
  }
}

export const buildSynVortex: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  buildShell(ctx, shared);
  buildRibbons(ctx, shared);
  buildRibs(ctx);
  const sample = createTrackSample();
  const p: V3 = [0, 0, 0];
  for (const f of [0.2, 0.5, 0.8]) {
    const s = SYNESTHESIA_TUBE.s0 + (SYNESTHESIA_TUBE.s1 - SYNESTHESIA_TUBE.s0) * f;
    ctx.spline.sampleAt(SYNESTHESIA_TUBE.branch, s, 0, sample);
    tubePoint(sample, SYNESTHESIA_TUBE.radius - 6, Math.PI / 2, p);
    ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: f === 0.5 ? SYN.cyan : SYN.magenta, intensity: 1500, distance: 80 });
  }
};
