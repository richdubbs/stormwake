/**
 * Ironvale Spillway terrain style (spec 6, Track 2): poured concrete and dark concrete retaining walls,
 * tunnel vaults, the dam, steep canyon rock above the gorge, and a ring of mountains that closes the horizon.
 *
 * Main-line ranges (spec distances):
 *   0 - 480      start intake tunnel (generic walls omitted inside the shell, concrete mass built around it)
 *   480 - 1420   upper reservoir at +72 m: rip-rap/rock embankments on 'soft' banks, concrete wing walls on 'hard'
 *   1420 - 2280  spillway chute: the dam body, concrete crest at +100 m
 *   2280 - 3520  flooded iron gorge: dark concrete retaining walls under steep canyon rock, crest ~ +112..130 m
 *   3520 - 4680  outflow rapids, then the vortex lift conduit (tunnels)
 * Every height is an ABSOLUTE crest elevation turned into `H = crest - cy` so cliffs stay level on banked turns.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { fbm3, ridged3 } from '../kit/noise';
import type { TrackLayout, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { altMouths, mouthRow, mouthSkips, type AltMouth } from './styleKit';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from './styleTypes';
import { makeSpec } from './styleTypes';

const LEGACY = true; // TEMP: before/after measurement toggle

/** Large-scale band noise (0..1, features of ~60-250 m along the course, different on each bank) that picks material kinds. */
function bands(q: WallQuery, salt: number): number {
  return fbm3(q.mainS * 0.008 + q.side * 7.1 + salt * 3.7, 5.5 + salt, 1.3 + salt * 0.7, 2);
}

/** Material of the land behind a wall: concrete aprons, moss-grown rock and bare rock in bands (rock alone reads black in the forge). */
function landKind(q: WallQuery, salt: number): MaterialKind {
  if (LEGACY) return 'rock';
  const n = bands(q, salt);
  return n < 0.4 ? 'concrete' : n < 0.78 ? 'mossRock' : 'rock';
}

function dam(crestAbs: number, q: WallQuery): WallSpec {
  return makeSpec({
    type: 'rise', material: 'concrete', H: crestAbs - q.cy, lean: 0.075, ledge: 0.7, rough: 0.7, plateau: 16,
    fall: 70, fallDrop: 0.42 * (crestAbs - q.cy), hill: 16, uneven: 0.25, landMaterial: landKind(q, 1),
  });
}

function gorgeWall(crestAbs: number, q: WallQuery, rough: number): WallSpec {
  const H = crestAbs - q.cy;
  // where the poured concrete gives way to the canyon rock moves up and down the face along the gorge (no straight junction
  // line), and the rock above is bare in some stretches and moss-grown in others
  const n = bands(q, 2);
  return makeSpec({
    // sector:integration: was 'darkConcrete'. Under the real pipeline's storm light (key 0.9, hemisphere + IBL only) the
    // forge's darkConcrete terrain (albedo ~0.1) renders as a black void: 15 % of the pixels of the gorge / rapids chase
    // views were < 6/255. 'concrete' (the chute and dam material) keeps the mood and shows the panels (0.9 % black).
    type: 'rise', material: 'concrete', upperMaterial: 'rock', upperFrom: LEGACY || n < 0.3 ? 2 : n < 0.62 ? 3 : 4,
    H, lean: 0.12, ledge: 2.2, rough, plateau: 34, fall: 100, fallDrop: 0.5 * H, hill: 22, uneven: 0.7, landMaterial: landKind(q, 5),
  });
}

function embankment(riseAbs: number, q: WallQuery): WallSpec {
  const H = riseAbs - q.cy;
  // wet scree at the foot, moss-grown or bare rock above (by band), then the plateau material
  return makeSpec({
    type: 'shelf', material: 'rock', upperMaterial: LEGACY || bands(q, 6) >= 0.55 ? 'rock' : 'mossRock', upperFrom: 2, H, plateau: 40, fall: 110,
    fallDrop: 0.6 * H, hill: 16, rough: 2.4, landMaterial: landKind(q, 7),
  });
}

/** Mountain mass rising with distance from the course (0 near it). */
function mountains(x: number, z: number, dist: number): number {
  const t = smoothstep(420, 1500, dist);
  if (t <= 0) return 0;
  const ridge = ridged3(x * 0.0016, 3.3, z * 0.0016, 4);
  const mass = fbm3(x * 0.0009 + 20, 8.1, z * 0.0009 - 5, 3);
  return t * t * (90 + 420 * (0.25 + 0.75 * ridge) * (0.55 + 0.9 * mass));
}

/**
 * Alt-line mouths (the inside lane at main d 760-850, the Anvil Bend flume at d 2290-2380): over the stretch where the alt runs
 * beside the 'open' main wall, the main wall on the alt's side and the alt's wall facing the main line are ONE submerged sill
 * (a `ramp` blended in by `softMix`): the bed eases from either floor to the other across the gap and then dives under the other
 * channel's floor. The hard walls resume within MOUTH_EDGE metres at both ends.
 */
const MOUTH_EDGE = 6;
let mouths: AltMouth[] = [];

/** Floor-edge depth (m under the water) the generic floor gives a channel (see channel.ts floorEdgeDepth + floor()). */
function edgeDepth(depth: number, wall: string): number {
  return Math.max(Math.min(0.9, depth * 0.8), depth * (wall === 'hard' ? 0.62 : 0.9));
}

/**
 * Mouth shore of main row `q` (0..1 weight, and the length over which its bed stays level: the gap to the alt plus its width), or
 * the ramp the alt's own wall facing the main line becomes (set on `out`, returns 0).
 */
function mouthAt(q: WallQuery, out: WallBlend): { w: number; flat: number } {
  for (const k of mouths) {
    if (q.branch === 0) {
      if (q.side !== k.side || q.mainS <= k.s0 - 5 || q.mainS >= k.s1) continue;
      const r = mouthRow(k, q.mainS, true);
      return {
        w: smoothstep(k.s0 - 5, k.s0 - 1.5, q.mainS) * (1 - smoothstep(k.s1 - MOUTH_EDGE, k.s1, q.mainS)),
        flat: r.gap + 2 * r.altHw + 2,
      };
    }
    if (q.branch !== k.branch || q.side !== k.altSide || q.s > k.a1) continue;
    const w = 1 - smoothstep(k.a1 - MOUTH_EDGE, k.a1, q.s);
    if (w < 0.002) return { w: 0, flat: 0 };
    const r = mouthRow(k, q.s, false);
    out.c = makeSpec({ type: 'ramp', material: 'rock', reach: r.gap, rampTo: edgeDepth(r.mainDepth, r.mainWall), plateau: 0, fall: 40, fallDrop: 40, hill: 0 });
    out.softMix = w;
    return { w: 0, flat: 0 };
  }
  return { w: 0, flat: 0 };
}

export const ironvaleStyle: TerrainStyle = {
  seaLevel: -20,
  fill: true,

  prepare(_layout: TrackLayout, spline: TrackSpline): void {
    mouths = altMouths(spline);
  },

  /** The alt line's sill rows lie over the submerged shelf between two channels, not over open air. */
  undersideAt(branch: number, s: number): boolean {
    for (const k of mouths) if (branch === k.branch && s <= k.a1 + MOUTH_EDGE) return false;
    return true;
  },

  stationBreaks(branch: number): readonly number[] {
    const out: number[] = [];
    for (const k of mouths) {
      if (branch === 0) {
        out.push(k.s0 - 5, k.s0 - 1.5, k.s1 - MOUTH_EDGE, k.s1);
      } else if (branch === k.branch) {
        out.push(k.a1 - MOUTH_EDGE, k.a1);
      }
    }
    return out;
  },

  land(x: number, z: number, dist: number): number {
    const rolling = (fbm3(x * 0.0035, 1.7, z * 0.0035, 3) - 0.5) * 2;
    return 102 + 16 * rolling + mountains(x, z, dist);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const m = q.mainS;
    let hard: WallSpec;
    let soft: WallSpec;
    if (m < 560) {
      hard = dam(106, q);
      hard.upperMaterial = 'concrete'; hard.upperFrom = 3; hard.ledge = 1.4; hard.rough = 1.1;
      soft = embankment(106, q);
    } else if (m < 1330) {
      const rim = 72 + 24 + 30 * (0.5 + 0.5 * Math.sin(m * 0.0071 + (q.side > 0 ? 1.7 : 0))) + 14 * smoothstep(1000, 1330, m);
      hard = dam(rim + 6, q);
      soft = embankment(rim, q);
    } else if (m < 1480) {
      hard = dam(100, q);
      soft = embankment(100, q);
    } else if (m < 2300) {
      hard = dam(100, q);
      hard.rough = 0.5;
      hard.plateau = 24;
      soft = embankment(100, q);
    } else if (m < 3560) {
      const crest = 112 + 18 * (0.5 + 0.5 * Math.sin(m * 0.0043 + q.side * 1.1));
      hard = gorgeWall(crest, q, 3.1);
      hard.lean = 0.14 + 0.06 * Math.sin(m * 0.011);
      soft = embankment(crest - 30, q);
    } else {
      const w = smoothstep(3500, 3900, m);
      const crest = 4 + 70 + 26 * Math.sin(m * 0.006) * (1 - w) + 20 * w;
      hard = gorgeWall(crest, q, 2.4);
      hard.upperFrom = 3;
      soft = embankment(crest - 24, q);
    }
    out.a = hard;
    out.b = soft;
    // main wall beside an alt mouth: the shore (soft embankment, bed level across the alt's channel) over the whole open stretch,
    // the hard walls resume within MOUTH_EDGE metres at both ends
    const mouth = mouthAt(q, out);
    if (mouth.w > 0.002) soft.flat = mouth.flat * mouth.w;
    out.mix = Math.max(smoothstep(0.1, 0.9, q.soft), mouth.w);
  },

  floor(q: FloorQuery): FloorSpec {
    const m = q.mainS;
    const chute = m > 1380 && m < 2330 && q.branch === 0;
    // the bed under the water is a large surface too: plain concrete (darkConcrete's albedo reads as black under the storm light)
    const material: MaterialKind = chute || q.wall === 'hard' ? 'concrete' : 'rock';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: chute ? 0.05 : 0.35 };
  },

  skips(layout: TrackLayout, spline: TrackSpline): SkipRange[] {
    return mouthSkips(layout, spline);
  },

  tunnel(def: TunnelDef): TunnelStyle {
    switch (def.kind) {
      case 'intake':
        return { material: 'concrete', floorMaterial: 'concrete', spring: 0.52, rough: 0.15, shape: 'vault', exterior: true };
      case 'penstock':
        return { material: 'paintedSteel', floorMaterial: 'paintedSteel', spring: 0.5, rough: 0.05, shape: 'round', exterior: true, stacked: true };
      case 'vortex':
        return { material: 'concrete', floorMaterial: 'concrete', spring: 0.5, rough: 0.1, shape: 'round', exterior: false };
      default:
        return { material: 'rock', floorMaterial: 'rock', spring: 0.5, rough: 2.2, shape: 'rock', exterior: false };
    }
  },

  skylights(): SkylightSpec[] { return []; },

  backdrop: { kind: 'ring', material: LEGACY ? 'rock' : 'mossRock', accent: 'mossRock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};
