/**
 * Kowloon Deluge terrain style: a flooded megacity at night. Concrete and plaster facades rise straight out of the water on
 * both sides of the boulevard, the torrent and the station; the market viaduct and the spiral knot are raised flumes on pillars
 * ('drop'); the market canals are narrow low-rise lanes; the harbor is containers on the left of the channel and open
 * quay (soft shelf) where the layout opens the walls.
 *
 * NO BLACK SURFACE. The wall, floor and tunnel material is plain poured concrete (the station floor mosaic apart): darkConcrete,
 * carbon, rubber and glass render as a black void under the storm light, and "i cant even see the game at all" is the owner's
 * standing complaint, so none of them is a wall, floor or shell material here. The walls themselves are hidden behind the
 * buildings, containers and station tiling of the sector modules; they are near vertical (lean 0.02), flat and quiet, so that
 * dressing hangs on a plane at the channel edge and nothing of the ground reads as a clay mound.
 *
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`. The land function is the city: flat street level that
 * follows the ride the nearest main-line sample belongs to (the upper city 46 m, the streets under the viaduct 3 m, the harbor
 * 9 m), with hills far off (Lion Rock) so the horizon is not a flat line.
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
import { KOWLOON_ROUTE_BRANCH } from '../../layouts/kowloon/routes';
import { groundSkin } from './city/groundSkin';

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
  [0, 50], [360, 50], [420, 49], [780, 50], [1043, 49], [1120, 45], [1220, 32], [1346, 28], [1723, 28], [1830, 40], [1914, 46],
  [2400, 28], [2470, 28], [2542, 20], [3200, 21], [3266, 23], [3577, 25], [3700, 25], [4151, 20], [4629, 24], [4901, 42], [5089, 50], [5149, 50],
];

/** Level of the city plateau around the course (absolute y), keyed by main distance. */
export const KOWLOON_LAND_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0, 46], [1043, 45], [1200, 30], [1300, 27], [1730, 27], [1860, 24], [1960, 4], [2440, 3], [2540, 4], [2690, 4], [2780, 12], [3200, 12], [3560, 9],
  [4150, 6], [4620, 8], [4900, 36], [5049, 44], [5149, 46],
];

/**
 * The skylight court on the right of the Gantry Run: the ground beside the off-ramp lies low, so the hidden route's lit skylight
 * (some 60 m out, 9 m over the water) is seen from the highway over a low arcade (./facade SKYLIGHT_COURT).
 */
const COURT = { s0: 664, s1: 915, u0: 18, u1: 150, level: 31 } as const;

const SEA = 0;
let lapLength = 5149;
let court: TrackSpline | null = null;
const courtSample = createTrackSample();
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
    type: 'rise', material: 'concrete', upperFrom: 99, H, lean: 0.02, ledge: 0.3, rough: 0.22, plateau: 30,
    fall: 140, fallDrop: 0.06 * H, hill: 0.5, uneven: 0.2, ...o,
  });
}

/** The atrium route's entry deck: sheer on its outer side down to `ground` until route distance s0, blended back by s1. */
export const ATRIUM_DECK = { s0: 74, s1: 96, ground: 31.5 } as const;

function viaduct(groundAbs: number): WallSpec {
  return makeSpec({ type: 'drop', material: 'concrete', groundY: groundAbs, batter: 0.015, rough: 0.12, uneven: 0, hill: 0 });
}

/** The quay of the harbor where the layout opens the wall: a wide low shelf with rip-rap, level with the dock ground. */
function quay(): WallSpec {
  return makeSpec({ type: 'shelf', material: 'concrete', H: 4.5, reach: 40, ledge: 0, plateau: 60, fall: 170, hill: 0.4, rough: 0.15 });
}

/** Which wall design a main-line distance gets, as [hard design, soft design, blend toward the soft one 0..1]. */
function design(q: WallQuery): { a: WallSpec; b: WallSpec; mix: number } {
  const m = q.mainS;
  let crest = keyed(KOWLOON_CREST_KEYS, m);
  const left = q.side < 0;
  if (!left) { const w = window01(m, COURT.s0, 688, 892, COURT.s1); if (w > 0) crest += (q.cy + 4.5 - crest) * w; }
  // the way into the underpass, both sides: the viaduct hands over to a low quay frontage here. A tall facade blending in over the
  // same seventy metres came out as one great slanting wedge of roof and windows (on the right it hung over the water as a black
  // slab with stray lines)
  if (left) { const w = window01(m, 2376, 2398, 2486, 2536); if (w > 0) crest += (q.cy + 4.2 - crest) * w; }
  else { const w = window01(m, 2384, 2404, 2486, 2536); if (w > 0) crest += (q.cy + 4.4 - crest) * w; }
  // the market: low-rise canals, timber and plaster, then the container harbor (steel boxes) on both banks
  const market = window01(m, 2500, 2542, 3230, 3266);
  const harbor = window01(m, 3230, 3290, 4160, 4210);
  // the elevated stretches: the market viaduct and the spiral knot are raised flumes. On the right (south) side the facade hands over
  // to the viaduct within 20 m instead of 70: the right-hand walls of the viaduct's first rows lie 90 m from the market arcade (main
  // line 2548-2672), and while the two designs blend, the far land of those rows (a fall-away from the facade crest onto the market
  // plateau) is a sheet that slopes through the arcade interior; the viaduct's own apron stays under the arcade floor.
  // (on the left the last facade before the viaduct ends in a short, steep gable at s 1900: a long blend leaned it over the lower
  // channel as a wedge of roof)
  const raised = window01(m, left ? 1894 : 1860, left ? 1908 : 1880, 2400, 2470);
  const a = facade(crest, q);
  // the atrium's roof deck over the highway: its outer side is a sheer building front down to the court beside it. A facade rising
  // from the deck laid a great warped sheet of roof between the two
  if (q.branch === KOWLOON_ROUTE_BRANCH.atrium && !left && q.s < ATRIUM_DECK.s1) return { a, b: viaduct(ATRIUM_DECK.ground), mix: 1 - smoothstep(ATRIUM_DECK.s0, ATRIUM_DECK.s1, q.s) };
  // (a short fall behind the canal walls: a long one lays the far land of the western rows across the inside of the arcade)
  if (market > 0.5) { a.ledge = 0.4; a.rough = 0.25; a.plateau = 14; a.fall = 36; }
  // the harbour: rusted sheet piling (the containers of ./harbor stand against and above it)
  if (harbor > 0.5) { a.material = 'rustSteel'; a.ledge = 0.35; a.rough = 0.15; a.plateau = 60; }
  // the freighter's dock on the left of the Freighter Deck: the quay is a low edge and a face down into the flooded dock, so the
  // capsized ship (./freighter) is seen whole from the channel
  const dock = left ? window01(m, 3540, 3566, 3764, 3770) : 0;
  if (dock > 0.02) return { a, b: viaduct(8), mix: dock };
  const b = raised > 0.5 || m > 1930 && m < 2470 ? viaduct(keyed([[1930, 4], [2400, 3]], m)) : quay();
  return { a, b, mix: raised > 0.02 ? raised : q.soft };
}

// ───────────────────────────── where the hidden routes leave and rejoin the main loop ─────────────────────────────

/** A doorway cut through a tunnel's wall reaches this high over the route's water, m. */
const DOOR_HEIGHT_M = 12.6;
const probe = createTrackSample();

/** Whether (x, z) at height y lies in the water of `branch`: inside its walls by `inset` (negative: a little beyond them). */
function inChannel(spline: TrackSpline, branch: number, x: number, y: number, z: number, inset: number, above: number): boolean {
  for (const n of spline.samples(branch)) {
    const dx = x - n.x; const dz = z - n.z;
    if (dx * dx + dz * dz > (n.w + 5) * (n.w + 5)) continue;
    const u = dx * n.rx + dz * n.rz;
    if (Math.abs(dz * n.rx - dx * n.rz) > 3 || Math.abs(u) > n.w - inset) continue;
    const h = y - (n.y + u * n.bankTan);
    if (h > -4 && h < above) return true;
  }
  return false;
}

export const kowloonTerrainStyle: TerrainStyle = {
  seaLevel: SEA,
  fill: true,

  prepare(layout: TrackLayout, spline: TrackSpline): void {
    void layout;
    lapLength = spline.mainLength;
    court = spline;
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
    const at = nearestS(x, z) % lapLength;
    let level = keyed(KOWLOON_LAND_KEYS, at);
    if (at > COURT.s0 && at < COURT.s1 && court) {
      court.sampleAt(0, at, 0, courtSample);
      const u = (x - courtSample.cx) * courtSample.rx + (z - courtSample.cz) * courtSample.rz;
      if (u > COURT.u0 && u < COURT.u1) level = Math.min(level, COURT.level);
    }
    // flat street level: the city is built on it (./ground), and anything rolling reads as clay mounds
    const city = (fbm3(x * 0.004, 1.9, z * 0.004, 3) - 0.5) * 1.2;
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
    const material: MaterialKind = m > 1346 && m < 1723 ? 'mosaic' : 'concrete';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: 0.08 };
  },

  omitRow(branch: number, s: number): boolean { return kowloonSecretOmit(branch, s); },

  // where a hidden route leaves or rejoins the main loop, its wall on that side would stand in the main channel as a ledge across
  // the racing line: that side gets no wall at all (the route's floor and the other wall stay)
  sideOpen(branch: number, s: number, side: -1 | 1): boolean {
    if (branch === 0 || !court) return false;
    court.sampleAt(branch, s, 0, probe);
    const u = side * probe.halfWidth;
    return inChannel(court, 0, probe.cx + probe.rx * u, probe.cy + u * probe.bankTan, probe.cz + probe.rz * u, 0.6, 4);
  },

  // the station hall's and the market arcade's own walls open where a hidden route runs out through them
  shellOpen(x: number, y: number, z: number): boolean {
    if (!court) return false;
    for (let b = 1; b < court.branchCount; b++) if (inChannel(court, b, x, y, z, -0.8, DOOR_HEIGHT_M)) return true;
    return false;
  },

  skips(): SkipRange[] { return kowloonMouthSkips(); },

  // the atrium's deck over the highway carries its own trough and girders (./secrets/atrium): a dark mirrored floor under it would
  // hide them and hang over the road as a black lid
  undersideAt(branch: number, s: number): boolean { return !(branch === KOWLOON_ROUTE_BRANCH.atrium && s < 74); },

  tunnel(def: TunnelDef): TunnelStyle {
    // the station hall: poured concrete vault, tiled floor; the market arcade: plaster arches over the stalls
    // ('limestone' here is only the name of the bucket: surfaceMaterial below paints it as the tiled walls of the station)
    if (def.kind === 'intake') return { material: 'limestone', floorMaterial: 'mosaic', spring: 0.55, rough: 0.06, shape: 'vault', exterior: true };
    return { material: 'concrete', floorMaterial: 'concrete', spring: 0.6, rough: 0.15, shape: 'vault', exterior: true };
  },

  skylights(): SkylightSpec[] { return []; },

  // no bare poured concrete anywhere: banks and street level are painted as city fronts and roofs, the metro hall as tiled walls,
  // the harbour's rusted banks as a sheet-piled wharf (high and up: on medium and low the bank stays in the shared terrain
  // bucket, which costs no chunks of its own)
  surfaceMaterial(ctx, kind) {
    if (kind === 'concrete') return groundSkin(ctx, 'city');
    if (kind === 'limestone') return groundSkin(ctx, 'hall');
    return kind === 'rustSteel' && ctx.q.quality !== 'medium' && ctx.q.quality !== 'low' ? groundSkin(ctx, 'quay') : null;
  },

  // the walls stand hidden behind the buildings, containers and tiling of the sector modules and the bed lies under black storm
  // water: fewer strata and floor columns there pay for the dressing in front of them
  crossSection(quality) {
    if (quality === 'high') return { Ns: 6, Nf: 7 };
    if (quality === 'medium') return { Ns: 3, Nf: 5 };
    return quality === 'low' ? { Ns: 3, Nf: 3 } : { Ns: 8, Nf: 11 };
  },

  backdrop: { kind: 'ring', material: 'concrete', accent: 'concrete', minH: 150, maxH: 420, near: 900, far: 1800, count: 0 },
};
