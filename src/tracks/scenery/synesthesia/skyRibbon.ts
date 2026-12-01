/**
 * Zone 2, The Mobius Rapids (and every other stretch the terrain leaves open):
 *  - the underside deck of the floating river: upper Ascension to the foot of The Fall, the whole Whale Throat and
 *    the light-waterfall climb;
 *  - the apron down to the sea under the open edges at the foot of The Fall (s2716-2861);
 *  - two neon edge rails that swap sides over s1980-2380, one over the top and one underneath. With the colour
 *    seam that crosses the deck they read as a half twist. Clearance beats the illusion: each rail keeps at least
 *    74 m from the main centre line and bulges further wherever the main line or the Whale Throat needs it.
 * The physical water only banks; nothing here is rideable.
 * The deck is DMT geometry: one face a {8,3} hyperbolic world, the other a morphing lattice, the sweeping half
 * twist seam turning one into the other with Truchet currents along it. The rails are braided with a double helix,
 * and a lattice veil hangs outboard of them, so the twist visibly folds the space round the boat.
 */
import * as THREE from 'three/webgpu';
import { clamp, lerp, smoothstep } from '../../../core/math';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { WORLD_SOFTEN, courseColor } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_SECTORS } from '../../layouts/synesthesia';
import type { WallKind } from '../../../core/types';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, additiveMaterial, courseMotion, distanceFade, glowBuilder, opaqueMaterial, paintSurface, polyline,
  neonNode, span, synShared, trackPoint, type Clearance, type CourseMotion, type SynShared, type V3,
} from './synKit';
import { createTrackSample } from '../../../core/types';

/** How far past the channel edge the water ribbon reaches (src/water SKIRT): the deck covers it. */
const RIBBON_REACH: Readonly<Record<WallKind, number>> = { hard: 3.5, soft: 12, open: 18 };
const DECK_COLS = [-1, -0.9, -0.55, -0.2, 0.2, 0.55, 0.9, 1] as const;
const DECK_CHUNK_M = 420;

export const RAIL_MIN_RADIUS = 74;
const RAIL_MAX_RADIUS = 164;
const RAIL_LEAD_M = 40;
export const RAIL_MARGIN_M = 3;

/** Metres per tile of the deck's two worlds, and the radius of the rails' helix, m. */
const DECK_TILE_M = 18;
const HELIX_RADIUS_M = 2.6;
const HELIX_PITCH_M = 26;
/** How far the lattice veil reaches outboard of a rail, m. */
const VEIL_REACH_M = 15;

function deckMaterial(s: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = s.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:deck', true);
  const a: Node = T.attribute('aDeck', 'vec3'); // across -1..1, s (m), twist
  const dream = motion.dream(DECK_TILE_M);
  m.colorNode = T.Fn(() => {
    const f = a.x;
    // the boundary between the two faces sweeps from one edge to the other: the "other side" comes round
    const seam = T.mix(1.3, -1.3, a.z.mul(1 / Math.PI)).toVar();
    const along = a.y.sub(dream).div(DECK_TILE_M).toVar();
    const grid = T.vec2(f.mul(1.7), along).toVar();
    const px = T.max(
      dmtPixelNode(T.vec2(f.mul(1.7), a.y.div(DECK_TILE_M))), motion.blur.div(DECK_TILE_M),
    ).toVar();
    const gap = T.abs(f.sub(seam)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    const hue = a.y.mul(0.0025).add(f.mul(0.2)).toVar();
    T.If(gap.lessThan(0.17), () => {
      signal.assign(dmtSignalNode('truchet', grid.mul(3), px.mul(3 * WORLD_SOFTEN), u, trip.detail));
      hue.addAssign(0.55);
    }).ElseIf(f.lessThan(seam), () => {
      const cell = T.fract(grid.add(0.5)).sub(0.5).mul(2.25);
      signal.assign(dmtSignalNode('hyperbolic', cell, px.mul(2.25 * WORLD_SOFTEN), u, trip.detail));
    }).Else(() => {
      signal.assign(dmtSignalNode('lattice', grid.mul(1.5), px.mul(1.5 * WORLD_SOFTEN), u, trip.detail));
      hue.addAssign(0.36);
    });
    const color = courseColor(trip, signal, { hue, level: 0.68 }).toVar();
    // the bright lines run WITH travel: both edges, and the twisting seam in a black bed
    const soft = T.max(dmtPixelNode(T.vec2(f, 0)), 0.003);
    const lineAt = (distance: Node, half: number): Node => T.clamp(T.float(half).sub(distance).div(soft).add(0.5), 0, 1);
    color.mulAssign(T.float(1).sub(lineAt(T.abs(gap.sub(0.19)), 0.022).mul(0.95)));
    const bright = T.max(lineAt(T.abs(T.abs(f).sub(0.93)), 0.014), lineAt(T.abs(gap.sub(0.165)), 0.01));
    const neon = neonNode(trip, hue.add(0.2));
    return T.vec4(T.mix(color, neon, bright), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The veil outboard of a rail: a morphing lattice thinning out into nothing. */
function veilMaterial(s: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:veil');
  const a: Node = T.attribute('aVeil', 'vec3'); // s (m), out 0..1, rail
  const dream = motion.dream(DECK_TILE_M * 0.6);
  m.colorNode = T.Fn(() => {
    const p = T.vec2(a.x.sub(dream).div(7), a.y.mul(VEIL_REACH_M / 7).sub(s.time.mul(0.14))).toVar();
    const px = T.max(
      dmtPixelNode(T.vec2(a.x, a.y.mul(VEIL_REACH_M)).div(7)), motion.blur.div(7),
    ).toVar();
    const color = paintSurface(s, 'lattice', p, px, { hue: a.z.mul(0.4).add(a.x.mul(0.003)), level: 0.42 });
    const fade = a.y.oneMinus().mul(T.smoothstep(0, 0.08, a.y));
    return T.vec4(color.mul(fade).mul(distanceFade(520, 900)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** Half-twist angle (0..pi) of the deck's colour seam and the rails at main-line distance `s`. */
export function twistAt(s: number): number {
  const t = SYNESTHESIA_SECTORS.mobiusTwist;
  return Math.PI * smoothstep(t.s0, t.s1, s);
}

function buildDeck(
  ctx: BuildContext, shared: SynShared, material: THREE.Material, branch: number, s0: number, s1: number,
  step: number, name: string,
): void {
  const stations = span(s0, s1, step);
  const sample = createTrackSample();
  const grid = new AttrGrid([['aDeck', 3]]);
  grid.grid(
    stations.length, DECK_COLS.length,
    (r, c, out) => {
      const s = stations[r]!;
      ctx.spline.sampleAt(branch, s, 0, sample);
      const f = DECK_COLS[c]!;
      const u = f * (sample.halfWidth + RIBBON_REACH[sample.wall]);
      const water = sample.cy + clamp(u, -sample.halfWidth, sample.halfWidth) * sample.bankTan;
      out[0] = sample.cx + sample.rx * u;
      out[1] = water - (1.7 + 3.3 * (1 - f * f));
      out[2] = sample.cz + sample.rz * u;
      return [f, s, branch === 0 ? twistAt(s) : 0];
    },
    // never inside another channel's clear volume (the Throat floats a few metres over the sky lagoon)
    (_r, _c, p) => !shared.clear.blocked(p[0], p[1], p[2], 0.8),
  );
  const geometry = grid.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, material), name);
}

/** Apron strips under both open edges at the foot of The Fall, sloping into the sea below every channel. */
function buildApron(ctx: BuildContext, shared: SynShared, material: THREE.Material, step: number): void {
  const range = SYNESTHESIA_SECTORS.aisleApron;
  const s0 = range.s0 - 16;
  const s1 = range.s1 + 17;
  const stations = span(s0, s1, step);
  const sample = createTrackSample();
  const SEA_FOOT = -3.5;
  const grid = new AttrGrid([['aDeck', 3]]);
  for (const side of [-1, 1] as const) {
    const reach: ReadonlyArray<readonly [offset: number, drop: number]> = [[-0.6, 1.6], [8, 1.9], [18.5, 2.2], [24, -1], [33, -2]];
    grid.grid(stations.length, reach.length, (r, c, out) => {
      const s = stations[r]!;
      ctx.spline.sampleAt(0, s, 0, sample);
      const [offset, drop] = reach[c]!;
      const u = side * (sample.halfWidth + offset);
      const water = sample.cy + clamp(u, -sample.halfWidth, sample.halfWidth) * sample.bankTan;
      out[0] = sample.cx + sample.rx * u;
      out[2] = sample.cz + sample.rz * u;
      let y = drop === -2 ? SEA_FOOT : drop === -1 ? lerp(SEA_FOOT, water - 2.4, 0.4) : water - drop;
      const ends = smoothstep(s0, range.s0, s) * (1 - smoothstep(range.s1, s1, s));
      if (c > 0) y = lerp(SEA_FOOT, y, ends);
      const lowest = shared.clear.lowestWater(out[0], out[2], 1);
      if (Number.isFinite(lowest)) y = Math.min(y, lowest - 1.6);
      out[1] = y;
      return [(c / (reach.length - 1)) * 2 - 1, s, 0];
    });
  }
  const geometry = grid.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:deck:apron');
}

// ───────────────────────────── the twisting rails ─────────────────────────────

export interface RailPoint {
  s: number;
  x: number; y: number; z: number;
  /** Distance from the main centre line (m) before squashing the underside ellipse. */
  radius: number;
  /** False where no radius cleared the channels: the rail is left open there. */
  clear: boolean;
}

/** Rail 0 goes from the left edge over the top to the right; rail 1 from the right edge underneath to the left. */
export function planRail(ctx: BuildContext, clear: Clearance, rail: 0 | 1, step = 4): RailPoint[] {
  const twist = SYNESTHESIA_SECTORS.mobiusTwist;
  const stations = span(twist.s0 - RAIL_LEAD_M, twist.s1 + RAIL_LEAD_M, step);
  const sample = createTrackSample();
  const at = (s: number, radius: number): RailPoint => {
    ctx.spline.sampleAt(0, s, 0, sample);
    const turn = twistAt(s);
    const theta = rail === 0 ? Math.PI - turn : -turn;
    const down = Math.sin(theta) < 0;
    // the underside is an ellipse so it stays above the sea
    const height = down ? Math.min(radius, Math.max(10, sample.cy - 8)) : radius;
    const u = radius * Math.cos(theta);
    const x = sample.cx + sample.rx * u;
    const y = sample.cy + height * Math.sin(theta) + 3;
    const z = sample.cz + sample.rz * u;
    return { s, x, y, z, radius, clear: !clear.blocked(x, y, z, RAIL_MARGIN_M, 4) };
  };
  const raw = stations.map((s) => {
    for (let radius = RAIL_MIN_RADIUS; radius <= RAIL_MAX_RADIUS; radius += 3) {
      if (at(s, radius).clear) return radius;
    }
    return RAIL_MIN_RADIUS;
  });
  const reach = Math.max(2, Math.round(24 / step));
  const wide = raw.map((_, i) => {
    let best = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(raw.length - 1, i + reach); j++) best = Math.max(best, raw[j]!);
    return best;
  });
  return stations.map((s, i) => {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(raw.length - 1, i + reach); j++) { sum += wide[j]!; count++; }
    const smooth = at(s, sum / count);
    return smooth.clear ? smooth : at(s, raw[i]!);
  });
}

function buildRails(ctx: BuildContext, shared: SynShared): void {
  const veil = new AttrGrid([['aVeil', 3]]);
  for (const rail of [0, 1] as const) {
    const points = planRail(ctx, shared.clear, rail);
    braid(ctx, shared, points, rail);
    hangVeil(ctx, shared, veil, points, rail);
    let run: V3[] = [];
    const flush = (): void => {
      // short chunks so the static pass can cull them separately
      for (let i = 0; i + 1 < run.length; i += 24) {
        const part = run.slice(i, i + 25);
        const mid = part[part.length >> 1]!;
        // slim and not too hot: beside the lens a thicker, brighter rail was a near-white beam across the view
        polyline(glowBuilder(ctx, rail === 0 ? SYN.cyan : SYN.magenta, 1.35, mid[0], mid[2]), part, 0.55);
        polyline(
          glowBuilder(ctx, rail === 0 ? SYN.lime : SYN.gold, 1.4, mid[0], mid[2]),
          part.map((p): V3 => [p[0], p[1] - 2.2, p[2]]).filter((p) => !shared.clear.blocked(p[0], p[1], p[2], 1)), 0.2,
        );
      }
      run = [];
    };
    for (const p of points) {
      if (p.clear) run.push([p.x, p.y, p.z]);
      else flush();
    }
    flush();
  }
  const geometry = veil.build();
  if (geometry) {
    const material = shared.own(veilMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:veil', 900);
  }
}

/** Two strands of neon winding round a rail, wherever they clear the channels. */
function braid(ctx: BuildContext, shared: SynShared, points: readonly RailPoint[], rail: number): void {
  if (ctx.q.quality === 'low') return;
  for (const strand of [0, 1] as const) {
    const hexes = [SYN.gold, SYN.magenta, SYN.lime, SYN.cyan] as const;
    let run: V3[] = [];
    let travelled = 0;
    const flush = (): void => {
      if (run.length > 1) {
        const mid = run[run.length >> 1]!;
        polyline(glowBuilder(ctx, hexes[(rail * 2 + strand) % 4]!, 1.7, mid[0], mid[2]), run, 0.18);
      }
      run = [];
    };
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      const next = points[Math.min(points.length - 1, i + 1)]!;
      const before = points[Math.max(0, i - 1)]!;
      const dx = next.x - before.x, dz = next.z - before.z;
      const flat = Math.hypot(dx, dz) || 1;
      if (i > 0) travelled += Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y, p.z - points[i - 1]!.z);
      const turn = (travelled / HELIX_PITCH_M) * Math.PI * 2 + strand * Math.PI;
      const point: V3 = [
        p.x - (dz / flat) * Math.cos(turn) * HELIX_RADIUS_M, p.y + Math.sin(turn) * HELIX_RADIUS_M,
        p.z + (dx / flat) * Math.cos(turn) * HELIX_RADIUS_M,
      ];
      if (!p.clear || shared.clear.blocked(point[0], point[1], point[2], 1)) {
        flush();
        continue;
      }
      run.push(point);
      if (run.length >= 24) {
        const last = run[run.length - 1]!;
        flush();
        run.push(last);
      }
    }
    flush();
  }
}

/** A sheet from the rail outward, away from the course. */
function hangVeil(
  ctx: BuildContext, shared: SynShared, grid: AttrGrid, points: readonly RailPoint[], rail: number,
): void {
  const sample = createTrackSample();
  const OUT = [0, 0.2, 0.55, 1];
  grid.grid(
    points.length, OUT.length,
    (r, c, out) => {
      const p = points[r]!;
      ctx.spline.sampleAt(0, p.s, 0, sample);
      const dx = p.x - sample.cx, dy = p.y - (sample.cy + 3), dz = p.z - sample.cz;
      const length = Math.hypot(dx, dy, dz) || 1;
      const reach = (HELIX_RADIUS_M + 1 + OUT[c]! * VEIL_REACH_M) / length;
      out[0] = p.x + dx * reach;
      out[1] = Math.max(1, p.y + dy * reach);
      out[2] = p.z + dz * reach;
      return [p.s, OUT[c]!, rail];
    },
    (r, _c, v) => points[r]!.clear && !shared.clear.blocked(v[0], v[1], v[2], 1.5),
  );
}

export const buildSynSkyRibbon: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const material = shared.own(deckMaterial(shared, courseMotion(ctx, shared)));
  const step = ctx.q.quality === 'ultra' ? 5 : ctx.q.quality === 'high' ? 6.5 : ctx.q.quality === 'medium' ? 10 : 13;
  SYNESTHESIA_OMIT_RANGES.forEach((range, ri) => {
    const s1 = Math.min(range.s1, ctx.spline.length(range.branch));
    const chunks = Math.max(1, Math.round((s1 - range.s0) / DECK_CHUNK_M));
    for (let k = 0; k < chunks; k++) {
      const a = range.s0 + ((s1 - range.s0) * k) / chunks;
      const b = range.s0 + ((s1 - range.s0) * (k + 1)) / chunks;
      buildDeck(ctx, shared, material, range.branch, a, b, step, `syn:deck:${ri}:${k}`);
    }
  });
  buildApron(ctx, shared, material, step);
  buildRails(ctx, shared);
  const mouth = trackPoint(ctx, 2, 40, 0, -8, {} as TrackFrame);
  ctx.lights.add({ x: mouth.x, y: mouth.y + 40, z: mouth.z, color: SYN.cyan, intensity: 1600, distance: 110 });
};
