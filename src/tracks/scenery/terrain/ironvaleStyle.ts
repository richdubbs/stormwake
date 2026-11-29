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
import { mouthSkips } from './styleKit';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from './styleTypes';
import { makeSpec } from './styleTypes';

function dam(crestAbs: number, q: WallQuery): WallSpec {
  return makeSpec({
    type: 'rise', material: 'concrete', H: crestAbs - q.cy, lean: 0.075, ledge: 0.7, rough: 0.7, plateau: 16,
    fall: 70, fallDrop: 0.42 * (crestAbs - q.cy), hill: 12, uneven: 0.25,
  });
}

function gorgeWall(crestAbs: number, q: WallQuery, rough: number): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'darkConcrete', upperMaterial: 'rock', upperFrom: 2, H, lean: 0.12, ledge: 2.2, rough,
    plateau: 34, fall: 100, fallDrop: 0.5 * H, hill: 16, uneven: 0.7,
  });
}

function embankment(riseAbs: number, q: WallQuery): WallSpec {
  const H = riseAbs - q.cy;
  return makeSpec({
    type: 'shelf', material: 'rock', upperMaterial: 'rock', H, plateau: 40, fall: 110, fallDrop: 0.6 * H, hill: 12, rough: 2,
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

export const ironvaleStyle: TerrainStyle = {
  seaLevel: -20,
  fill: true,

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
      hard.upperMaterial = 'darkConcrete'; hard.upperFrom = 3; hard.ledge = 1.4; hard.rough = 1.1;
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
    out.mix = smoothstep(0.1, 0.9, q.soft);
  },

  floor(q: FloorQuery): FloorSpec {
    const m = q.mainS;
    const chute = m > 1380 && m < 2330 && q.branch === 0;
    const material: MaterialKind = chute || q.wall === 'hard' ? 'darkConcrete' : 'rock';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: chute ? 0.05 : 0.35 };
  },

  skips(layout: TrackLayout, spline: TrackSpline): SkipRange[] {
    return mouthSkips(layout, spline);
  },

  tunnel(def: TunnelDef): TunnelStyle {
    switch (def.kind) {
      case 'intake':
        return { material: 'concrete', floorMaterial: 'darkConcrete', spring: 0.52, rough: 0.15, shape: 'vault', exterior: true };
      case 'penstock':
        return { material: 'paintedSteel', floorMaterial: 'paintedSteel', spring: 0.5, rough: 0.05, shape: 'round', exterior: false };
      case 'vortex':
        return { material: 'darkConcrete', floorMaterial: 'darkConcrete', spring: 0.5, rough: 0.1, shape: 'round', exterior: false };
      default:
        return { material: 'rock', floorMaterial: 'rock', spring: 0.5, rough: 2.2, shape: 'rock', exterior: false };
    }
  },

  skylights(): SkylightSpec[] { return []; },

  backdrop: { kind: 'ring', material: 'rock', accent: 'mossRock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};
