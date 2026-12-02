/**
 * Kowloon Deluge terrain style: a flooded megacity at night. Concrete and plaster facades rise straight out of the water on
 * both sides of the boulevard, the torrent and the station; the market viaduct and the spiral knot are raised flumes on pillars
 * ('drop'); the market canals are narrow low-rise lanes; the harbor is containers on the left of the channel and open
 * quay (soft shelf) where the layout opens the walls.
 *
 * NO BLACK SURFACE. The wall, floor and tunnel materials are the light kinds (concrete, plaster, paintedSteel, rustSteel,
 * terracotta, timber): darkConcrete, carbon, rubber and glass render as a black void under the storm light, and "i cant even
 * see the game at all" is the owner's standing complaint, so none of them is a wall, floor or shell material here. The
 * facades are near vertical (lean 0.02, storeys of 0.4 m set-backs), so the wall dressing of the sector modules (neon bands,
 * signs, pipes, platform pillars) can be hung on a plane at the channel edge.
 *
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`. The land function is the city: a plateau whose level
 * follows the ride the nearest main-line sample belongs to (the upper city 72 m, the low market 16 m, the harbor 10 m), with
 * hills far off (Lion Rock) so the horizon is not a flat line.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackLayout, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { fbm3, ridged3 } from '../kit/noise';
import { keyed, window01 } from '../terrain/styleKit';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';
import * as secretOmit from './secrets/omit';
import { kowloonSecretOmit } from './secrets/omit';

/** One doorway mouth of a level route in the main loop's wall (the shape `kowloonSecretMouths()` of ./secrets/omit exports). */
export interface SecretMouth { readonly key: string; readonly s0: number; readonly s1: number; readonly side: -1 | 1 }

/**
 * The secrets agent's doorway mouths, or none while ./secrets/omit does not export `kowloonSecretMouths` yet (the stub only has
 * `kowloonSecretOmit`). Read through the namespace so a missing export is an empty list, not a build error.
 */
export function kowloonSecretMouthList(): readonly SecretMouth[] {
  const ns = secretOmit as unknown as { kowloonSecretMouths?: () => readonly SecretMouth[] };
  // `in`, not a bare property read: a module that does not have the export (the stub; a test double) must not throw
  if (!('kowloonSecretMouths' in ns)) return [];
  const fn = ns.kowloonSecretMouths;
  return typeof fn === 'function' ? fn() : [];
}

/** The main-loop wall skips over every doorway mouth: the generic wall is omitted there, so the doorway is not a window in solid rock. */
export function kowloonMouthSkips(mouths: readonly SecretMouth[] = kowloonSecretMouthList()): SkipRange[] {
  return mouths.map((m) => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side }));
}

/** Crest of the facades along the main loop (absolute y), keyed by main distance. The lap closes: 0 and 5149 agree. */
export const KOWLOON_CREST_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0, 78], [360, 78], [420, 76], [780, 74], [1043, 74], [1346, 72], [1723, 72], [1830, 66], [1914, 48], [2400, 30],
  [2470, 34], [2542, 22], [3200, 24], [3266, 24], [3577, 26], [3700, 26], [4151, 24], [4629, 30], [4901, 58], [5089, 76], [5149, 78],
];

/** Level of the city plateau around the course (absolute y), keyed by main distance. */
export const KOWLOON_LAND_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0, 72], [1700, 72], [1900, 40], [2000, 16], [2560, 16], [3200, 13], [3560, 10], [4900, 10], [5049, 42], [5149, 72],
];

const SEA = 0;
let lapLength = 5149;
/** Grid of main-line samples (x, z, s), for "which ride is this ground part of". */
let gx: Float32Array = new Float32Array(0);
let gz: Float32Array = new Float32Array(0);
let gs: Float32Array = new Float32Array(0);
const CELL = 140;
const cells = new Map<number, number[]>();
const cellKey = (ix: number, iz: number): number => (ix + 512) * 1024 + (iz + 512);

/** Main-loop distance of the sample nearest to (x, z), searching outward ring by ring (never empty after `prepare`). */
function nearestS(x: number, z: number): number {
  const ix = Math.floor(x / CELL);
  const iz = Math.floor(z / CELL);
  let best = 1e18;
  let bs = 0;
  for (let r = 0; r < 40; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const list = cells.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const i of list) {
          const d = (gx[i]! - x) ** 2 + (gz[i]! - z) ** 2;
          if (d < best) { best = d; bs = gs[i]!; }
        }
      }
    }
    // a sample found in ring r cannot be beaten by anything beyond ring r + 1
    if (best < ((r + 1) * CELL) ** 2) return bs;
  }
  return bs;
}

/** Hills far from the course: the typhoon's backdrop. */
function hills(x: number, z: number, dist: number): number {
  const t = smoothstep(700, 2100, dist);
  if (t <= 0) return 0;
  const ridge = ridged3(x * 0.0014, 5.1, z * 0.0014, 4);
  const mass = fbm3(x * 0.0008 + 31, 2.7, z * 0.0008 - 9, 3);
  return t * t * (60 + 340 * (0.25 + 0.75 * ridge) * (0.5 + 0.9 * mass));
}

function facade(crestAbs: number, q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'concrete', upperMaterial: 'plaster', upperFrom: 5, H, lean: 0.02, ledge: 0.45, rough: 0.4, plateau: 30,
    fall: 140, fallDrop: 0.06 * H, hill: 3, uneven: 0.35, ...o,
  });
}

function viaduct(groundAbs: number): WallSpec {
  return makeSpec({
    type: 'drop', material: 'concrete', upperMaterial: 'plaster', upperFrom: 3, groundY: groundAbs, batter: 0.02, rough: 0.5, uneven: 0.2,
  });
}

/** The quay of the harbor where the layout opens the wall: a wide low shelf with rip-rap, level with the dock ground. */
function quay(q: WallQuery): WallSpec {
  return makeSpec({
    type: 'shelf', material: 'concrete', upperMaterial: 'rock', upperFrom: 99, H: 7 + (14 - q.cy) * 0.0, reach: 46, ledge: 0, plateau: 60,
    fall: 170, hill: 3, rough: 0.6,
  });
}

/** Which wall design a main-line distance gets, as [hard design, soft design, blend toward the soft one 0..1]. */
function design(q: WallQuery): { a: WallSpec; b: WallSpec; mix: number } {
  const m = q.mainS;
  const crest = keyed(KOWLOON_CREST_KEYS, m);
  const left = q.side < 0;
  // the market: low-rise canals, timber and plaster, then the container harbor (steel boxes) on both banks
  const market = window01(m, 2500, 2542, 3230, 3266);
  const harbor = window01(m, 3230, 3290, 4160, 4210);
  // the elevated stretches: the market viaduct and the spiral knot are raised flumes. On the right (south) side the facade hands over
  // to the viaduct within 20 m instead of 70: the right-hand walls of the viaduct's first rows lie 90 m from the market arcade (main
  // line 2548-2672), and while the two designs blend, the far land of those rows (a fall-away from the facade crest onto the market
  // plateau) is a sheet that slopes through the arcade interior; the viaduct's own apron stays under the arcade floor.
  const raised = window01(m, 1860, left ? 1930 : 1880, 2400, 2470);
  const a = facade(crest, q, left ? { upperMaterial: 'plaster' } : { upperMaterial: 'concrete' });
  if (market > 0.5) {
    a.material = 'plaster'; a.upperMaterial = 'timber'; a.upperFrom = 2; a.ledge = 1.1; a.rough = 0.7; a.uneven = 0.6;
  }
  if (harbor > 0.5) {
    a.material = left ? 'rustSteel' : 'paintedSteel'; a.upperMaterial = left ? 'terracotta' : 'canvasCyan'; a.upperFrom = 3; a.ledge = 0.9;
    a.rough = 0.5;
  }
  const b = raised > 0.5 || m > 1930 && m < 2470 ? viaduct(keyed([[1930, 6], [2400, 3]], m)) : quay(q);
  return { a, b, mix: raised > 0.02 ? raised : q.soft };
}

export const kowloonTerrainStyle: TerrainStyle = {
  seaLevel: SEA,
  fill: true,

  prepare(layout: TrackLayout, spline: TrackSpline): void {
    void layout;
    lapLength = spline.mainLength;
    const sample = createTrackSample();
    const n = Math.ceil(lapLength / 30);
    gx = new Float32Array(n);
    gz = new Float32Array(n);
    gs = new Float32Array(n);
    cells.clear();
    for (let i = 0; i < n; i++) {
      spline.sampleAt(0, (i / n) * lapLength, 0, sample);
      gx[i] = sample.cx; gz[i] = sample.cz; gs[i] = (i / n) * lapLength;
      const k = cellKey(Math.floor(gx[i]! / CELL), Math.floor(gz[i]! / CELL));
      const list = cells.get(k);
      if (list) list.push(i); else cells.set(k, [i]);
    }
  },

  land(x: number, z: number, dist: number): number {
    const level = keyed(KOWLOON_LAND_KEYS, nearestS(x, z) % lapLength);
    const city = (fbm3(x * 0.004, 1.9, z * 0.004, 3) - 0.5) * 6;
    return level + city + hills(x, z, dist);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const d = design(q);
    out.a = d.a;
    out.b = d.b;
    out.mix = smoothstep(0.1, 0.9, d.mix);
  },

  floor(q: FloorQuery): FloorSpec {
    const m = q.mainS;
    // the bed under the water is a large surface too: light kinds only (a dark bed under black water is a void)
    const material: MaterialKind = m > 1346 && m < 1723 ? 'mosaic' : m > 3266 && m < 4210 ? 'rustSteel' : 'concrete';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: 0.08 };
  },

  omitRow(branch: number, s: number): boolean { return kowloonSecretOmit(branch, s); },

  skips(): SkipRange[] { return kowloonMouthSkips(); },

  tunnel(def: TunnelDef): TunnelStyle {
    // the station hall: poured concrete vault, tiled floor; the market arcade: plaster arches over the stalls
    if (def.kind === 'intake') return { material: 'concrete', floorMaterial: 'mosaic', spring: 0.55, rough: 0.12, shape: 'vault', exterior: true };
    return { material: 'plaster', floorMaterial: 'concrete', spring: 0.6, rough: 0.35, shape: 'vault', exterior: true };
  },

  skylights(): SkylightSpec[] { return []; },

  backdrop: { kind: 'ring', material: 'rock', accent: 'concrete', minH: 150, maxH: 420, near: 900, far: 1800, count: 0 },
};
