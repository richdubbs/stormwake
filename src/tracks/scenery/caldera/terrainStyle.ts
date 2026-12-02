/**
 * CALDERA ABYSS terrain style (terrain/styleTypes.ts): a flooded volcanic caldera of black basalt.
 *
 *   Ash Basin / Cape Sweep   soft ash beach at the grid and the landing, then low basalt cape (inside) and sea cliff (outside)
 *   Geyser Bay               columnar basalt sea cliffs 40-58 m, strata ledges, little lean (the sea arches and stacks are
 *                            geyserBay.ts's)
 *   Magma Tube Cavern        the generic 'rock' cave shell round the channel, closed from above
 *   Whirlpool Slingshot      an outer caldera wall on the right, a low flat island on the left (the rig stands on it)
 *   Basalt Arch Gauntlet     terrace walls 22-34 m above each terrace water
 *   Lava Falls Approach      plateau cliffs, then the soft ash banks of the leap (the lava falls drape the slope behind them)
 *
 * The land function is a caldera bowl: a rim at about 50 m, a flat island in the whirlpool, a massif over the cavern, volcano cones
 * rising with distance from the course (never near it), so the horizon is volcanic and the infinite ocean is never seen.
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`.
 *
 * Hidden routes: `omitRow` is the secrets agent's (./secrets/omit); `skips` is the generic mouth rule.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import type { TunnelDef } from '../../../core/types';
import { fbm3, ridged3 } from '../kit/noise';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';
import { calderaSecretMouths, calderaSecretOmit, ledgeShelfEnd } from './secrets/omit';
import { CALDERA_ROUTE_BRANCH } from '../../layouts/caldera/routes';
import { CAVERN_SHELL, SECTORS, calderaS, calderaWorld } from '../../layouts/caldera/landmarks';

/** The island of the whirlpool: centre and top height (the rig stands on it, whirlpool.ts / rig.ts read these). */
export const ISLAND = (() => {
  const a = calderaWorld(SECTORS.whirlpoolSlingshot.s0 + 4);
  return { x: a.x - a.rx * 250, z: a.z - a.rz * 250, top: 8, radius: 196 };
})();

/** The volcano cones of the horizon: [x, z, radius, height]. The big one stands east of the course and is the sky's glow. */
export const VOLCANOES: ReadonlyArray<readonly [number, number, number, number]> = [
  [520, 760, 560, 360],
  [-1250, 520, 600, 270],
  [-260, 2750, 680, 300],
  [700, -520, 480, 210],
  [-1000, 2000, 520, 240],
];

/** The cavern massif: points along the cave axis the land is lifted around, so the shell lies inside a hill. */
const CAVE_AXIS: ReadonlyArray<readonly [number, number]> = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
  const w = calderaWorld(CAVERN_SHELL.s0 + (CAVERN_SHELL.s1 - CAVERN_SHELL.s0) * f);
  return [w.x, w.z] as const;
});

/** Cone height of one volcano at (x, z): a steep eased flank with a notched crater. */
export function coneHeight(x: number, z: number, [cx, cz, r, h]: readonly [number, number, number, number]): number {
  const d = Math.hypot(x - cx, z - cz);
  if (d >= r) return 0;
  const k = 1 - d / r;
  const flank = Math.pow(k, 1.45) * h;
  const crater = d < r * 0.07 ? (1 - d / (r * 0.07)) * h * 0.09 : 0;
  const rough = 1 + 0.12 * (fbm3(x * 0.006, 3.1, z * 0.006, 3) - 0.5) * 2;
  return flank * rough - crater;
}

/** Mountain mass rising with distance from the course (0 near it). */
function mountains(x: number, z: number, dist: number): number {
  const t = smoothstep(260, 900, dist);
  if (t <= 0) return 0;
  let cones = 0;
  for (const v of VOLCANOES) cones = Math.max(cones, coneHeight(x, z, v));
  const ridge = ridged3(x * 0.0017, 3.3, z * 0.0017, 4);
  const mass = fbm3(x * 0.0009 + 20, 8.1, z * 0.0009 - 5, 3);
  const far = smoothstep(500, 1700, dist);
  return t * (cones + far * 150 * (0.25 + 0.75 * ridge) * (0.55 + 0.9 * mass));
}

/** The finale's amphitheatre: the land rises steeply 80 to 170 m out from the leap's channel (the lava falls drape that slope). */
function finaleRim(x: number, z: number, dist: number): number {
  const zone = smoothstep(-260, -160, z) * (1 - smoothstep(480, 560, z)) * (1 - smoothstep(380, 520, Math.abs(x)));
  return zone <= 0 ? 0 : 66 * zone * smoothstep(80, 170, dist);
}

function massif(x: number, z: number): number {
  let d = Infinity;
  for (const [ax, az] of CAVE_AXIS) d = Math.min(d, Math.hypot(x - ax, z - az));
  return 46 * (1 - smoothstep(60, 230, d));
}

/** Basalt sea cliff / caldera wall: a columnar face, small ledges, almost no lean, rough crest. */
function basalt(crestAbs: number, q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'rock', upperMaterial: 'mossRock', upperFrom: 6, H, lean: 0.035, ledge: 1.9, rough: 2.4, plateau: 36,
    fall: 130, fallDrop: 0.45 * H, hill: 9, uneven: 0.8, ...o,
  });
}

/** The ash bank of a soft row: pale volcanic sand a few metres over the water, rising to the rim behind. */
function ashBank(q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  return makeSpec({
    type: 'shelf', material: 'sand', upperMaterial: 'rock', upperFrom: 2, H: 3.5 + (q.side < 0 ? 0 : 1.5), reach: 46, plateau: 40,
    fall: 170, hill: 5, rough: 1.1, ...o,
  });
}

/** Absolute crest of the hard wall of main-loop row `m` on `q.side` (-1 left of travel). */
function crestAbs(m: number, q: WallQuery): number {
  const left = q.side < 0;
  const wob = Math.sin(m * 0.011 + (left ? 0 : 2.1)) * 7 + Math.sin(m * 0.029 + 0.7) * 3;
  const S = SECTORS;
  if (m < S.emberSweep.s1) {
    // the cape inside the sweep is a low smoking headland, the outside a sea cliff
    return left ? 15 + 12 * smoothstep(S.emberSweep.s0 + 40, S.emberSweep.s0 + 330, m) + 0.6 * wob : 36 + wob;
  }
  if (m < S.geyserBay.s1) return (left ? 42 : 52) + wob;
  if (m < S.magmaTubeCavern.s1) return 60 + wob * 0.5;
  if (m < S.whirlpoolSlingshot.s1) {
    // inside of the basin turn (left) is the low island, the outside the caldera wall
    return left ? ISLAND.top + 1.5 + 0.8 * wob / 7 : 46 + wob;
  }
  // the gauntlet climbs four terraces and the plateau runs level: walls a fixed height over the local water
  return q.cy + (left ? 24 : 28) + 0.9 * wob;
}

/** Main-loop distance over which the Geyser Ledge lies along the main's right wall (docs/tracks/caldera-layout.md; measured: mainS 1596-1882). */
const LEDGE_BAND = { s0: 1590, s1: 1890 } as const;

export const calderaTerrainStyle: TerrainStyle = {
  seaLevel: -26,
  fill: true,
  fillRegion: 'all',

  land(x: number, z: number, dist: number): number {
    const rolling = (fbm3(x * 0.0035, 1.7, z * 0.0035, 3) - 0.5) * 2;
    let h = 50 + 14 * rolling + massif(x, z);
    // the whirlpool island: a flat disc (the rig's pad) that gives way to the caldera rim beyond the water
    const r = Math.hypot(x - ISLAND.x, z - ISLAND.z);
    const island = 1 - smoothstep(ISLAND.radius + 4, ISLAND.radius + 104, r);
    const lumps = r > 90 ? 4 * (fbm3(x * 0.02 + 4, 2, z * 0.02 - 3, 3) - 0.5) * 2 * smoothstep(90, 170, r) : 0;
    h = h + (ISLAND.top + lumps - h) * island;
    return h + finaleRim(x, z, dist) + mountains(x, z, dist);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const m = q.mainS;
    out.a = basalt(crestAbs(m, q), q);
    out.b = ashBank(q);
    // the leap's banks stand in front of the lava falls: a steep rise to the plateau rim
    if (m > SECTORS.lavaFallsApproach.s1 - 60) out.b = ashBank(q, { reach: 62, plateau: 18, fall: 150 });
    out.mix = smoothstep(0.1, 0.9, q.soft);
    // the Geyser Ledge runs along the main's right side, over the wall's own footprint: there the main's right wall is a low ash bank
    // (the ledge's channel cuts its own cliff into the land), so no 40 m rock face of the main stands inside the ledge's water
    if (q.branch === 0 && q.side > 0) {
      const band = smoothstep(LEDGE_BAND.s0 - 50, LEDGE_BAND.s0, m) * (1 - smoothstep(LEDGE_BAND.s1, LEDGE_BAND.s1 + 50, m));
      if (band > 0) {
        out.b = ashBank(q);
        out.mix = Math.max(out.mix, band);
      }
    }
  },

  floor(q: FloorQuery): FloorSpec {
    const material: MaterialKind = q.wall === 'hard' ? 'rock' : 'sand';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: q.wall === 'hard' ? 0.3 : 0.2 };
  },

  omitRow(branch: number, s: number): boolean {
    return calderaSecretOmit(branch, s);
  },

  /**
   * A station just past where the Geyser Ledge's own shelf ends (`ledgeShelfEnd`): rows before it are the secrets scenery's, so the
   * generic floor, walls and footprint begin within a metre of that distance and no unbuilt stretch is left between the two (a row
   * 0.75 m or less before a break swallows it, so the break sits 0.8 m on).
   */
  stationBreaks(branch: number): readonly number[] {
    return branch === CALDERA_ROUTE_BRANCH.ledge ? [ledgeShelfEnd() + 0.8] : [];
  },

  /** The main's wall face is cut over each level route's doorway mouth (the secrets agent's `calderaSecretMouths`); ./mouths.ts stands rock there. */
  skips(): SkipRange[] {
    return calderaSecretMouths().map((m): SkipRange => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side }));
  },

  tunnel(def: TunnelDef): TunnelStyle {
    void def;
    return { material: 'rock', floorMaterial: 'rock', spring: 0.5, rough: 2.6, shape: 'rock', exterior: true };
  },

  skylights(): SkylightSpec[] { return []; },

  backdrop: { kind: 'ring', material: 'rock', accent: 'mossRock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};

/** Real s of a fraction along a plan segment (re-export for the sector modules). */
export { calderaS };
