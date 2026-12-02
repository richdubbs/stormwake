/**
 * Zone 4, The Ego-Death Superjump:
 *  - side ribbons of rising light standing in the sea along the light-waterfall climb (RIDE_LANDMARKS.lightfall, real s
 *    4182 up to the lip, 230 m), golden-angle flower spirals pouring upward (the funnel on the water itself belongs to
 *    the water look);
 *  - the launch structure around the Ego Lip (RIDE_LANDMARKS.lip, real s 4412): two pairs of horn fins, entirely
 *    outside |u| > halfWidth;
 *  - the mandala rings on the superjump arc (the layout's four, radius 31, 56, 106, 156 and 206 m past the lip): slim
 *    DMT-painted hoops turning against each other, eyes looking out of the third, swelling outward on every beat. Slim
 *    on purpose, so that they never cover the view (see MANDALA_HOOP_M). Their geometry stays clear of the flight line; the parts that would cross
 *    a channel below 24 m are simply left out, so the lowest is a crown over it.
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import { courseBeat, courseColor } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS } from '../../layouts/ride/landmarks';
import { SYNESTHESIA_EYE_HOOP, SYNESTHESIA_MANDALAS, SYNESTHESIA_TUBE } from '../../layouts/synesthesia';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, CLEAR_H, MANDALA_SPOKE_HZ, MANDALA_SPOKE_HZ_REDUCE, SYN, SYN_PATTERNS, additiveMaterial, courseMotion,
  distanceFade, glowBuilder, paintSurface, polygon, polyline, span, strut, synShared, trackPoint, type CourseMotion,
  type SynShared, type V3,
} from './synKit';

/** [offset beyond the channel edge (m), height of the ribbon top over the water there, lean outward at the top] */
const RIBBONS: ReadonlyArray<readonly [number, number, number]> = [[4.6, 5, 1.2], [9.5, 11, 3], [16.5, 19, 5.5]];
const SEA_FOOT_Y = -3;
/** The ribbons run on past the lip this far (m) and fade out, as in v0.2.0 (84 m past its lip). */
const RIBBON_PAST_LIP_M = 84;
/** ... and start this far after the vortex mouth ring (the tube's exit), so no ribbon touches the ring. */
const RIBBON_AFTER_TUBE_M = 4;
/** Metres per unit of the ribbons' flowers, and how fast they pour upward, m/s. */
const RISE_TILE_M = 13;
const RISE_MPS = 9;

function riseMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:lightRibbons');
  const a: Node = T.attribute('aRise', 'vec3'); // s (m), height fraction 0..1, ribbon index
  const dream = motion.dream(RISE_TILE_M * 2);
  m.colorNode = T.Fn(() => {
    const along = a.x.sub(dream).div(RISE_TILE_M);
    const up = T.positionWorld.y.sub(shared.time.mul(RISE_MPS)).div(RISE_TILE_M);
    // one flower spiral per cell, rows offset, all pouring upward
    const row = T.floor(up).toVar();
    const grid = T.vec2(along.add(row.mul(0.5)).add(a.z.mul(0.37)), up);
    const p = T.fract(grid).sub(0.5).mul(2.2).toVar();
    const px = T.max(
      dmtPixelNode(T.vec2(a.x, T.positionWorld.y).div(RISE_TILE_M).mul(2.2)), motion.blur.div(RISE_TILE_M).mul(2.2),
    ).toVar();
    const hue = a.y.mul(0.5).add(a.z.mul(0.23)).add(row.mul(0.11));
    const paint = paintSurface(shared, 'phyllotaxis', p, px, { hue, level: a.z.mul(-0.05).add(0.28) });
    const soft = T.smoothstep(0.62, 1, a.y).oneMinus().mul(T.smoothstep(0.02, 0.2, a.y).mul(0.6).add(0.4));
    const view = T.length(T.positionView);
    const facing = T.abs(T.dot(T.normalView, T.normalize(T.positionView.negate())));
    const clearOfCamera = T.smoothstep(0.08, 0.6, facing).mul(T.smoothstep(14, 70, view));
    return T.vec4(paint.mul(soft).mul(clearOfCamera).mul(distanceFade(420, 900)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildRibbonsUp(ctx: BuildContext, shared: SynShared): void {
  const from = Math.max(RIDE_LANDMARKS.lightfall.s, SYNESTHESIA_TUBE.s1 + RIBBON_AFTER_TUBE_M);
  const to = RIDE_LANDMARKS.lip.s + RIBBON_PAST_LIP_M;
  const stations = span(from, to, ctx.q.quality === 'low' ? 12 : ctx.q.quality === 'medium' ? 9 : 6);
  const sample = createTrackSample();
  const grid = new AttrGrid([['aRise', 3]]);
  const COLS = 5;
  RIBBONS.forEach(([offset, top, lean], k) => {
    for (const side of [-1, 1] as const) {
      grid.grid(
        stations.length, COLS,
        (r, c, out) => {
          const s = stations[r]!;
          ctx.spline.sampleAt(0, s, 0, sample);
          const f = c / (COLS - 1);
          const ends = smoothstep(from, from + 30, s) * (1 - smoothstep(to - 40, to, s));
          const water = sample.cy + side * sample.halfWidth * sample.bankTan;
          const crest = water + top * ends * (1 + 0.18 * Math.sin(s * 0.05 + k * 2 + side));
          const u = side * (sample.halfWidth + offset + lean * f * f);
          out[0] = sample.cx + sample.rx * u;
          out[1] = SEA_FOOT_Y + (crest - SEA_FOOT_Y) * f;
          out[2] = sample.cz + sample.rz * u;
          return [s, f, k];
        },
        (_r, _c, p) => !shared.clear.blocked(p[0], p[1], p[2], 0.6),
      );
    }
  });
  const geometry = grid.build();
  if (geometry) {
    const material = shared.own(riseMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:lightRibbons', 1200);
  }
}

// ───────────────────────────── the launch structure ─────────────────────────────

/** Fin outline: [offset beyond the channel edge, height over the water at that edge, radial width]. */
const HORN: ReadonlyArray<readonly [number, number, number]> = [
  [6, -1000, 5], [6.5, 0, 4.6], [7.4, 12, 4.2], [9.6, 25, 3.5], [13.5, 37, 2.8], [20, 48, 2], [28, 56, 1.2], [38, 61, 0.3],
];

function launchFins(ctx: BuildContext): void {
  const lip = RIDE_LANDMARKS.lip.s;
  const spacing = SYN_PATTERNS.launchFins.periodM;
  const frame = {} as TrackFrame;
  const pairs: ReadonlyArray<readonly [number, number]> = [[lip - spacing, 0.74], [lip, 1.1]];
  for (const [s, size] of pairs) {
    const hw = trackPoint(ctx, 0, s, 0, 0, frame).halfWidth;
    for (const side of [-1, 1] as const) {
      const water = trackPoint(ctx, 0, s, side * hw, 0, frame).y;
      const cx = frame.cx, cz = frame.cz, rx = frame.rx, rz = frame.rz;
      const tl = Math.hypot(frame.tx, frame.tz) || 1;
      const tx = frame.tx / tl, tz = frame.tz / tl;
      const at = (offset: number, y: number, along: number): V3 => {
        const u = side * (hw + offset);
        return [cx + rx * u + tx * along, y, cz + rz * u + tz * along];
      };
      const levels = HORN.map(([offset, height, width], i) => {
        const o = offset <= 7 ? offset : 7 + (offset - 7) * size;
        const y = height < -100 ? SEA_FOOT_Y : water + height * size;
        const depth = 3.2 * (1 - (i / (HORN.length - 1)) * 0.82);
        // the tips rake back toward the approach
        const rake = -Math.max(0, i - 2) * 1.4 * size;
        return {
          inFront: at(o, y, depth + rake), inBack: at(o, y, -depth + rake),
          outFront: at(o + width, y, depth * 0.5 + rake), outBack: at(o + width, y, -depth * 0.5 + rake),
        };
      });
      const x = levels[1]!.inFront[0];
      const z = levels[1]!.inFront[2];
      const body = glowBuilder(ctx, SYN.indigo, 0.045, x, z);
      for (let i = 0; i + 1 < levels.length; i++) {
        const a = levels[i]!;
        const b = levels[i + 1]!;
        polygon(body, [a.inFront, a.outFront, b.outFront, b.inFront]);
        polygon(body, [a.inBack, a.outBack, b.outBack, b.inBack]);
        polygon(body, [a.outFront, a.outBack, b.outBack, b.outFront]);
      }
      polyline(glowBuilder(ctx, SYN.cyan, 1.0, x, z), levels.map((l) => l.inBack), 0.4);
      polyline(glowBuilder(ctx, SYN.magenta, 0.9, x, z), levels.map((l) => l.inFront), 0.4);
      polyline(glowBuilder(ctx, SYN.gold, 0.9, x, z), levels.map((l) => l.outBack), 0.3);
      const rungs = glowBuilder(ctx, SYN.orange, 0.8, x, z);
      for (let i = 1; i < levels.length - 1; i++) {
        strut(rungs, levels[i]!.inBack, levels[i]!.outBack, 0.22);
        strut(rungs, levels[i]!.outBack, levels[i + 1]!.inBack, 0.16);
      }
    }
  }
  const f = trackPoint(ctx, 0, lip, 0, 22, frame);
  for (const side of [-1, 1] as const) {
    const u = side * (f.halfWidth + 6);
    ctx.lights.add({
      x: f.cx + f.rx * u, y: f.y, z: f.cz + f.rz * u, color: side < 0 ? SYN.cyan : SYN.magenta, intensity: 900,
      distance: 90,
    });
  }
}

// ───────────────────────────── mandalas ─────────────────────────────

const SPOKES = [12, 8, 16, 12] as const;

/**
 * Each ring is a slim painted HOOP at its outer radius, this wide, m. Wide see-through bands, extra rings between
 * these and a lace corona round each one nested into a full-view target seen from the flight line: it read as a
 * mandala frame laid over the screen. A slim hoop reads as a gate in the world that the boat flies through.
 */
export const MANDALA_HOOP_M = 1.7;
/** The ring with the eyes is this wide, so that they have room. */
const EYE_HOOP_M = 2.6;
/** How far a ring swells outward at the top of a beat, m. */
export const MANDALA_SWELL_M = 3;
/**
 * The ring that carries the air-only gold eye (secret J; the layout's SYNESTHESIA_EYE_HOOP, the third) looks back: three
 * eyes on it, at these angles (turns) and this size, m.
 */
const EYE_RING: number = SYNESTHESIA_EYE_HOOP;
const EYE_TURNS = [0.25, 0.5833, 0.9167] as const;
const EYE_SIZE_M = 0.95;

/** May a mandala vertex stand here? Outside the channel, or at least 24 m over the local water. */
export function mandalaAllows(ctx: BuildContext, s: number, u: number, y: number): boolean {
  const sample = createTrackSample();
  // the plane is flat while the course falls under it: check the water a few metres to both sides as well
  for (const ds of [-4, 0, 4]) {
    ctx.spline.sampleAt(0, s + ds, 0, sample);
    if (Math.abs(u) > sample.halfWidth + 1.5) continue;
    const water = sample.cy + clamp(u, -sample.halfWidth, sample.halfWidth) * sample.bankTan;
    if (y < water + CLEAR_H + 0.25) return false;
  }
  return true;
}

function mandalaMaterial(shared: SynShared, travel: Node): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = additiveMaterial('syn:mandalas');
  const uvw: Node = T.attribute('aMandala', 'vec3'); // angle (turns), 0..1 across the hoop, radius in the plane (m)
  const kind: Node = T.attribute('aSpin', 'vec4'); // spokes, direction, hue offset, eyes (0 or 1)
  const out: Node = T.attribute('aOut', 'vec3'); // the radial direction in the world
  // the whole hoop moves outward without getting wider, and only above its lower arc: nothing swells toward the water
  const swell = courseBeat(trip).mul(MANDALA_SWELL_M).mul(T.smoothstep(-0.35, 0.25, out.y));
  m.positionNode = T.positionLocal.add(out.mul(swell));

  m.colorNode = T.Fn(() => {
    // `travel` counts spoke passages, so every ring passes spokes at MANDALA_SPOKE_HZ whatever its spoke count
    const turns = uvw.x.add(travel.mul(kind.y).div(kind.x));
    const angle = turns.mul(Math.PI * 2);
    const across = uvw.y;
    const dir = T.vec2(T.cos(angle), T.sin(angle));
    const body = dir.mul(across.mul(0.3).add(0.72)).toVar();
    const bodyPx = dmtPixelNode(T.vec2(uvw.x.mul(Math.PI * 2), across.mul(0.3))).toVar();
    // the plane of the ring in metres, for the eyes
    const still = uvw.x.mul(Math.PI * 2);
    const flat = T.vec2(T.cos(still), T.sin(still)).mul(uvw.z).toVar();
    const flatPx = dmtPixelNode(flat).toVar();

    const paint = paintSurface(shared, 'mandala', body, bodyPx, { hue: kind.z, level: 0.42 });
    // burning rims on both edges of the hoop
    const rim = T.max(T.smoothstep(0.06, 0.2, across).oneMinus(), T.smoothstep(0.06, 0.2, across.oneMinus()).oneMinus());
    const neon = courseColor(trip, T.vec4(kind.z.add(across), 1, 1, 0), { glow: 0.2, level: 0.55, surface: 'accent' });
    const color = T.mix(paint, neon, rim).toVar();
    T.If(kind.w.greaterThan(0.5), () => {
      for (const turn of EYE_TURNS) {
        const at = T.vec2(Math.cos(turn * Math.PI * 2), Math.sin(turn * Math.PI * 2))
          .mul(SYNESTHESIA_MANDALAS[EYE_RING]!.radius - EYE_HOOP_M / 2);
        const q = flat.sub(at).div(EYE_SIZE_M).toVar();
        const reach = T.length(q).toVar();
        T.If(reach.lessThan(1.3), () => {
          const eye = dmtSignalNode('eyes', q.mul(0.46), flatPx.div(EYE_SIZE_M).mul(0.46), u, trip.detail);
          const lit = courseColor(trip, eye, { hue: 0.14, glow: 0.3, surface: 'accent' });
          color.assign(T.mix(color, lit, T.smoothstep(1.28, 1.04, reach)));
        });
      }
    });
    // far rings pile up behind the near one: they fade out so the flight line never turns pale
    return T.vec4(color.mul(distanceFade(240, 620)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function buildMandalas(ctx: BuildContext, shared: SynShared): void {
  const grid = new AttrGrid([['aMandala', 3], ['aSpin', 4], ['aOut', 3]]);
  const frame = {} as TrackFrame;
  const segments = Math.max(64, Math.round(112 * ctx.q.detail));
  const RING_ROWS = 5;
  SYNESTHESIA_MANDALAS.forEach((def, i) => {
    const f = trackPoint(ctx, 0, def.s, 0, def.h, frame);
    const cx = f.cx, cy = f.y, cz = f.cz, rx = f.rx, rz = f.rz;
    const eyes = i === EYE_RING ? 1 : 0;
    const width = eyes ? EYE_HOOP_M : MANDALA_HOOP_M;
    const radiusAt = (r: number): number => def.radius - width * (1 - r / (RING_ROWS - 1));
    grid.grid(
      RING_ROWS, segments + 1,
      (r, c, out) => {
        const radius = radiusAt(r);
        const angle = (c / segments) * Math.PI * 2;
        const u = Math.cos(angle) * radius;
        out[0] = cx + rx * u;
        out[1] = cy + Math.sin(angle) * radius;
        out[2] = cz + rz * u;
        return [
          c / segments, r / (RING_ROWS - 1), radius, SPOKES[i % SPOKES.length]!, i % 2 === 0 ? 1 : -1,
          0.55 + i * 0.19, eyes, rx * Math.cos(angle), Math.sin(angle), rz * Math.cos(angle),
        ];
      },
      (r, c) => {
        const radius = radiusAt(r);
        const angle = (c / segments) * Math.PI * 2;
        return mandalaAllows(ctx, def.s, Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
      },
    );
  });
  const geometry = grid.build();
  if (!geometry) return;
  geometry.boundingSphere!.radius += MANDALA_SWELL_M * 1.4;
  const travel: Node = T.uniform(0);
  const material = shared.own(mandalaMaterial(shared, travel));
  shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:mandalas', 1300);
  ctx.addDynamic({
    update(dt): void {
      const hz = (shared.trip.uReduce.value as number) > 0.5 ? MANDALA_SPOKE_HZ_REDUCE : MANDALA_SPOKE_HZ;
      // 192 is a whole number of turns for every spoke count (8, 12 and 16)
      travel.value = ((travel.value as number) + clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1) * hz) % 192;
    },
    dispose(): void {},
  });
}

export const buildSynEgo: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  buildRibbonsUp(ctx, shared);
  launchFins(ctx);
  buildMandalas(ctx, shared);
};
