/**
 * Solaris Cove terrain style (spec 6, Track 1): pale sunlit Aegean limestone, a 110 m terraced cliff on the PORT
 * (left) side through the start bay, open turquoise water over a sandy shelf around the colonnade, sea-arch cliffs
 * through the lagoon, a quay/harbour section, and stone aqueduct sections where the ground falls away ('drop').
 *
 * Main-line ranges (spec distances, circular so the start-bay cliff straddles the start line):
 *   -250 - 420     start bay: port terraces to a 110 m crest; starboard marina shore
 *   420 - 1280     colonnade: open water, sandy shelf, mosaic seabed
 *   1280 - 2250    sea arches + lagoon: cliffs 65 - 95 m both sides (grotto mouth = skip range from the layout)
 *   2250 - 3150    harbour quays then the elevated aqueduct (cliff on the left, 'drop' on the right)
 *   3150 - 4150    cliffside spillway plunge and cove sprint
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { fbm3 } from '../kit/noise';
import type { TrackLayout, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { circ, mouthSkips } from './styleKit';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from './styleTypes';
import { makeSpec } from './styleTypes';

const L = 4150;

function cliff(crestAbs: number, q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'limestone', upperMaterial: 'mossRock', upperFrom: 7, H, lean: 0.07, ledge: 2.8, rough: 3.4,
    plateau: 50, fall: 150, fallDrop: 0.82 * H, hill: 12, uneven: 0.7, ...o,
  });
}

function terraces(crestAbs: number, q: WallQuery): WallSpec {
  // villa terraces climbing the cliff: broad treads, short faces
  return cliff(crestAbs, q, { lean: 0.02, ledge: 15, rough: 2.2, upperFrom: 99, material: 'limestone', plateau: 70, fall: 170 });
}

function quay(crestAbs: number, q: WallQuery): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'limestone', H, lean: 0.01, ledge: 0.3, rough: 0.35, plateau: 60, fall: 140,
    fallDrop: 0.7 * H, hill: 4, uneven: 0.2,
  });
}

function aqueduct(q: WallQuery): WallSpec {
  return makeSpec({
    type: 'drop', material: 'limestone', upperMaterial: 'sand', upperFrom: 3, groundY: q.seaLevel - 9, batter: 0.05, rough: 1.2, uneven: 0.4,
  });
}

function seaShelf(q: WallQuery, depth: number): WallSpec {
  void q;
  return makeSpec({ type: 'shelf', material: 'sand', upperMaterial: 'sand', H: depth, plateau: 60, fall: 240, fallDrop: 25, hill: 3, rough: 0.8 });
}

function beach(heightAbs: number, q: WallQuery, hill: number): WallSpec {
  return makeSpec({
    type: 'shelf', material: 'sand', upperMaterial: 'limestone', upperFrom: 99, H: heightAbs - q.cy, plateau: 60, fall: 150,
    fallDrop: 0.5 * Math.max(2, heightAbs), hill, rough: 1,
  });
}

function baseSpecs(q: WallQuery, m: number): { a: WallSpec; b: WallSpec; mix: number } {
  const port = q.side < 0;
  let a: WallSpec;
  let b: WallSpec;
  let mix: number;
  if (m < 700) {
    // start bay: terraced cliff on the port side, marina shore starboard, easing out into open water by ~520
    a = port ? terraces(110, q) : beach(5, q, 4);
    b = seaShelf(q, -30);
    mix = 1 - (1 - smoothstep(380, 560, m));
  } else if (m < 1330) {
    // colonnade shelf, rising into the sea-arch cliffs
    a = seaShelf(q, -30);
    b = cliff(q.seaLevel + (port ? 88 : 66) + 14 * Math.sin(m * 0.011 + (port ? 0 : 2)), q);
    mix = smoothstep(1230, 1330, m);
  } else if (m < 2330) {
    // sea arches / lagoon cliffs, easing into harbour quays
    a = cliff(q.seaLevel + (port ? 90 : 70) + 18 * Math.sin(m * 0.009 + (port ? 0.5 : 2.4)) + 8 * Math.sin(m * 0.031), q);
    b = quay(q.seaLevel + 16, q);
    mix = smoothstep(2230, 2330, m);
  } else {
    a = quay(q.seaLevel + 16 + 4 * Math.sin(m * 0.02), q);
    b = cliff(q.seaLevel + 64 + 18 * Math.sin(m * 0.008 + (port ? 0 : 2)), q);
    mix = smoothstep(2900, 3200, m);
  }
  if (q.soft > 0.01 && m >= 700) {
    // 'open'/'soft' wall kinds from the layout always pull toward the shelf, 'hard' toward the cliff spec
    return { a, b: q.open > 0.5 ? seaShelf(q, -30) : beach(4, q, 3), mix: Math.max(mix, smoothstep(0.1, 0.9, q.soft)) };
  }
  return { a, b, mix };
}

export const solarisStyle: TerrainStyle = {
  seaLevel: 0,
  fill: false,

  land(x: number, z: number): number {
    // islands slope down into the sea; the far-field pass adds sea stacks beyond the course
    return -6 + 4 * (fbm3(x * 0.004, 2.2, z * 0.004, 3) - 0.5);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const m = circ(q.mainS, L);
    const elevated = smoothstep(2.5, 6, q.yEdge - q.seaLevel); // water sits above the sea: aqueduct
    const low = baseSpecs(q, m);
    if (elevated > 0.01) {
      // landward cliff on the left, open drop on the right
      out.a = low.a;
      out.b = q.side < 0 ? cliff(q.cy + 34 + 22 * Math.sin(q.mainS * 0.007), q, { plateau: 50 }) : aqueduct(q);
      out.mix = elevated;
      return;
    }
    out.a = low.a;
    out.b = low.b;
    out.mix = low.mix;
  },

  floor(q: FloorQuery): FloorSpec {
    const m = circ(q.mainS, L);
    const colonnade = m > 400 && m < 1300 && q.branch === 0;
    const material: MaterialKind = colonnade ? 'mosaic' : 'sand';
    return { material, edge: q.wall === 'hard' ? 0.55 : q.wall === 'soft' ? 0.85 : 1, ripple: colonnade ? 0.12 : 0.3 };
  },

  skips(layout: TrackLayout, spline: TrackSpline): SkipRange[] {
    return mouthSkips(layout, spline);
  },

  tunnel(def: TunnelDef): TunnelStyle {
    if (def.kind === 'cave') return { material: 'limestone', floorMaterial: 'sand', spring: 0.45, rough: 2.8, shape: 'rock', exterior: false };
    return { material: 'concrete', floorMaterial: 'darkConcrete', spring: 0.5, rough: 0.2, shape: 'vault', exterior: false };
  },

  skylights(layout: TrackLayout): SkylightSpec[] {
    const out: SkylightSpec[] = [];
    layout.tunnels.forEach((t, i) => {
      if (t.kind !== 'cave') return;
      const len = t.s1 - t.s0;
      const n = Math.max(1, Math.min(4, Math.round(len / 120)));
      for (let k = 0; k < n; k++) {
        out.push({ tunnel: i, s: t.s0 + len * ((k + 0.7) / (n + 0.4)), u: (k % 2 === 0 ? -1 : 1) * 0.22, radius: 2.6 + 0.8 * ((k * 7) % 3), rise: 30 });
      }
    });
    return out;
  },

  backdrop: { kind: 'islands', material: 'limestone', accent: 'mossRock', minH: 25, maxH: 140, near: 500, far: 3000, count: 34 },
};
