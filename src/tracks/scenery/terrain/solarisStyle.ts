/**
 * Solaris Cove terrain style (spec 6, Track 1): pale sunlit Aegean limestone, a 110 m terraced villa slope on the
 * PORT (left) side through the start bay, open turquoise water over a sandy shelf around the colonnade, sea-arch cliffs
 * and an open lagoon, harbour quays, and the elevated stone canal where the ground falls away ('drop').
 *
 * The loop runs ANTICLOCKWISE, so the left (port) side is always the infield island and the right side open sea.
 * Ranges come from SOLARIS_SECTORS (main-line spline distance). Every row gets TWO designs and the layout's wall kind
 * picks between them smoothly (Station.hardDist): 'hard' rows sit exactly on the hard design (a cliff / quay / canal wall
 * that starts at the channel edge), 'soft' and 'open' rows fade to the shore design (beach, terraced slope, sandy shelf).
 *
 *   -312 - 420     start bay: left terraced villa slope to ~110 m (hard design = cliff), right marina shore
 *   420 - 1090     colonnade: open shelf, mosaic seabed
 *   1090 - 1395    colonnade exit: cliffs 55 - 75 m
 *   1395 - 2175    sea-arch lagoon: open sea shelf, 30 m deep (arches / stacks are sector structures)
 *   2175 - 2700    harbour basin: ashlar quays 16 m
 *   2700 - 3150    aqueduct sluice: island cliff left, quay then 'drop' right as the water climbs
 *   3150 - 3563    stone canal: cliff left (broken parapet), 'drop' right
 *   3563 - 3794    stepped plunge: terraced headwall both sides
 *   3794 - 3840    plunge pool cliffs, then the soft cove sprint (-312 on the circle)
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackLayout, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { SOLARIS_LAP_M, SOLARIS_SECTORS } from '../../layouts/solaris';
import { fbm3 } from '../kit/noise';
import { circ, keyed, mouthSkips } from './styleKit';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from './styleTypes';
import { makeSpec } from './styleTypes';

const L = SOLARIS_LAP_M;
const S = SOLARIS_SECTORS;

function cliff(crestAbs: number, q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'limestone', upperMaterial: 'mossRock', upperFrom: 7, H, lean: 0.05, ledge: 1.4, rough: 3.4,
    plateau: 50, fall: 150, fallDrop: 0.82 * H, hill: 12, uneven: 0.7, ...o,
  });
}

function quay(crestAbs: number, q: WallQuery): WallSpec {
  return makeSpec({
    type: 'rise', material: 'limestone', H: crestAbs - q.cy, lean: 0.01, ledge: 0.3, rough: 0.35, plateau: 70, fall: 150,
    fallDrop: 0.7 * (crestAbs - q.cy), hill: 4, uneven: 0.2,
  });
}

function aqueduct(q: WallQuery): WallSpec {
  return makeSpec({
    type: 'drop', material: 'limestone', upperMaterial: 'sand', upperFrom: 3, groundY: q.seaLevel - 9, batter: 0.05, rough: 1.2,
    uneven: 0.4,
  });
}

function seaShelf(depth: number): WallSpec {
  return makeSpec({ type: 'shelf', material: 'sand', upperMaterial: 'sand', H: depth, plateau: 60, fall: 240, fallDrop: 25, hill: 3, rough: 0.8 });
}

/** Terraced slope rising from the water over `reach` metres to `crestAbs` (villa terraces, rip-rap benches). */
function slope(crestAbs: number, q: WallQuery, reach: number, material: MaterialKind = 'limestone'): WallSpec {
  return makeSpec({
    type: 'shelf', material, upperMaterial: material, H: crestAbs - q.cy, reach, ledge: 12, plateau: 70, fall: 170, hill: 9, rough: 2,
  });
}

function beach(heightAbs: number, q: WallQuery): WallSpec {
  return makeSpec({
    type: 'shelf', material: 'sand', upperMaterial: 'limestone', upperFrom: 99, H: heightAbs - q.cy, reach: 55, plateau: 60, fall: 150,
    hill: 4, rough: 1,
  });
}

/** HARD design: what a wall-kind 'hard' row looks like here (always starts at the channel edge). */
function hardDesign(m: number, q: WallQuery): { a: WallSpec; b: WallSpec; mix: number } {
  const left = q.side < 0;
  const wob = Math.sin(m * 0.011 + (left ? 0 : 2)) * 12 + Math.sin(m * 0.031) * 6;
  const elevated = smoothstep(2.5, 6, q.yEdge - q.seaLevel);
  const rockCliff = cliff(q.seaLevel + (left ? 72 : 56) + wob, q);
  if (m < 1395) return { a: rockCliff, b: rockCliff, mix: 0 }; // start bay cliff (left) and colonnade-exit cliffs
  if (m < 2175) return { a: rockCliff, b: rockCliff, mix: 0 };
  const harbour = quay(q.seaLevel + 16 + 3 * Math.sin(m * 0.02), q);
  if (m < S.aqueductSluice.s0) return { a: harbour, b: harbour, mix: 0 };
  // aqueduct sluice and canal: island cliff on the left, drop on the right once the water is above the sea
  const island = cliff(Math.max(q.cy + 26, q.seaLevel + 40 + wob), q, { plateau: 40 });
  if (left) return { a: harbour, b: island, mix: smoothstep(2650, 2760, m) };
  if (m < S.stoneCanal.s1) return { a: harbour, b: aqueduct(q), mix: elevated };
  // stepped plunge and pool: terraced headwall both sides
  const head = cliff(q.seaLevel + 58 + 0.3 * wob, q, { ledge: 6, lean: 0.03, rough: 2.2, upperFrom: 99 });
  return { a: aqueduct(q), b: head, mix: smoothstep(S.steppedPlunge.s0 - 40, S.steppedPlunge.s0 + 40, m) };
}

/** SOFT / OPEN design: the shore a non-hard row fades to. */
function shoreDesign(m: number, q: WallQuery): WallSpec {
  const left = q.side < 0;
  // the start bay straddles the start line: use the signed distance there only (a global circ() flips sign at L/2 and
  // would swap the lagoon for the colonnade design between two adjacent rows)
  const mStart = m > L - 312 ? m - L : m;
  if (mStart > -312 && mStart < 420) {
    // cove sprint into the start bay: left terraced slope growing to the 110 m villa cliff, right marina / cove beach
    if (left) return slope(keyed([[-312, 45], [-120, 62], [0, 108], [330, 112], [420, 100]], mStart), q, keyed([[-312, 80], [0, 130], [420, 120]], mStart));
    return beach(5, q);
  }
  if (m < S.sunkenColonnade.s1) return seaShelf(-30); // colonnade shelf
  // lagoon: the infield island rises steeply on the left (the Grotto runs through it), open sea on the right
  if (left && m >= 1395 && m < 2175) {
    return slope(72 + 10 * Math.sin(m * 0.013) + 6 * Math.sin(m * 0.037), q, 26);
  }
  return seaShelf(-32);
}

/**
 * The Breakwater Leap exists physically only on Laps 2-3, yet its first ~75 m overlap the right half of the harbour channel (the
 * "ghost" ledge on the breakwater top). The stone mole there is a catastrophe-gated group (solaris/harborMole.ts, shown from
 * phase 2), so the generic trough must not stand there on Lap 1 either: rows of that branch before the first station whose both
 * edges are beyond the main channel are not built (no floor, wall, skirt or footprint).
 */
let ghostBranch = -1;
let ghostEnd = 0;

function findGhost(layout: TrackLayout, spline: TrackSpline): void {
  ghostBranch = -1;
  ghostEnd = 0;
  const b = layout.branches.findIndex((br) => /breakwater/i.test(br.name));
  if (b <= 0 || b >= spline.branchCount) return;
  const main = spline.samples(0);
  const sm = createTrackSample();
  const outside = (x: number, z: number): boolean => {
    let best = Infinity;
    let bi = -1;
    for (let i = 0; i < main.length; i++) {
      const m = main[i]!;
      if (m.s < 2200 || m.s > 2700) continue;
      const d = (m.x - x) * (m.x - x) + (m.z - z) * (m.z - z);
      if (d < best) { best = d; bi = i; }
    }
    if (bi < 0) return true;
    const m = main[bi]!;
    return Math.abs((x - m.x) * m.rx + (z - m.z) * m.rz) >= m.w + 0.5;
  };
  const len = spline.branchInfo(b).length;
  let end = len;
  for (let s = 0; s <= len; s += 2) {
    spline.sampleAt(b, s, 0, sm);
    const w = sm.halfWidth;
    if ([-1, 1].every((sg) => outside(sm.cx + sm.rx * sg * w, sm.cz + sm.rz * sg * w))) { end = s; break; }
  }
  ghostBranch = b;
  ghostEnd = end;
}

/**
 * The air of the Grotto Vault (set by `prepare`). Walls of the infield island folded back across the shortcut's lane
 * and stood there as sheets of rock that a boat drove straight through; `hollow` keeps that air empty.
 */
const GROTTO_AIR = { s0: 12, s1: 508, side: 4, below: 1, above: 36, step: 3 } as const;
let grottoAir: { x: number; y: number; z: number; r: number }[] = [];

function findGrottoAir(layout: TrackLayout, spline: TrackSpline): void {
  grottoAir = [];
  const b = layout.branches.findIndex((br) => /grotto/i.test(br.name));
  if (b <= 0 || b >= spline.branchCount) return;
  const sm = createTrackSample();
  const end = Math.min(GROTTO_AIR.s1, spline.branchInfo(b).length);
  for (let s = GROTTO_AIR.s0; s <= end; s += GROTTO_AIR.step) {
    spline.sampleAt(b, s, 0, sm);
    grottoAir.push({ x: sm.cx, y: sm.cy, z: sm.cz, r: sm.halfWidth + GROTTO_AIR.side });
  }
}

export const solarisStyle: TerrainStyle = {
  seaLevel: 0,
  seaSurface: 0,
  softBlend: 80,
  fill: true,
  fillRegion: 'inside',

  prepare(layout: TrackLayout, spline: TrackSpline): void {
    findGhost(layout, spline);
    findGrottoAir(layout, spline);
  },

  hollow(x: number, y: number, z: number): boolean {
    for (const p of grottoAir) {
      if (y <= p.y - GROTTO_AIR.below || y >= p.y + GROTTO_AIR.above) continue;
      if ((x - p.x) * (x - p.x) + (z - p.z) * (z - p.z) < p.r * p.r) return true;
    }
    return false;
  },

  stationBreaks(branch: number): readonly number[] { return branch === ghostBranch && ghostEnd > 0 ? [ghostEnd] : []; },

  omitRow(branch: number, s: number): boolean { return branch === ghostBranch && s < ghostEnd - 1e-3; },

  /**
   * The Grotto's open exit flume (branch 2 past the cave): the layout keeps the 8 m deep channel to the end, which leaves
   * a floor ending in mid air 14 m over the bay. Shoal it to 0.6 m over the last stretch so the floor meets the chute lip.
   */
  depthAt(layout: TrackLayout, branch: number, s: number, length: number, depth: number): number {
    // the open flume = the stretch of a branch after its last cave tunnel (here branch 2, s 505 .. end)
    let flumeStart = -1;
    for (const t of layout.tunnels) if (t.branch === branch && t.kind === 'cave' && t.s1 < length - 5) flumeStart = Math.max(flumeStart, t.s1);
    if (flumeStart < 0 || s <= flumeStart) return depth;
    const t = smoothstep(flumeStart, length, s);
    return depth + (0.6 - depth) * t;
  },

  land(x: number, z: number, dist: number, inside: number): number {
    // the infield is an island (hills), everything else slopes into the sea
    const hills = (fbm3(x * 0.006, 2.2, z * 0.006, 3) - 0.5) * 2;
    return -6 + inside * smoothstep(0, 70, dist) * (54 + 12 * hills) + 3 * hills * (1 - inside);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const m = q.mainS;
    // hardDesign compares against ABSOLUTE main-line ranges, so it must not see the wrapped (negative) distance.
    const hard = hardDesign(q.mainS, q);
    out.a = hard.a;
    out.b = hard.b;
    out.mix = hard.mix;
    out.c = shoreDesign(m, q);
    out.softMix = smoothstep(0, 1, q.soft);
  },

  floor(q: FloorQuery): FloorSpec {
    const m = circ(q.mainS, L);
    const colonnade = m > S.sunkenColonnade.s0 - 20 && m < S.sunkenColonnade.s1 + 20 && q.branch === 0;
    const material: MaterialKind = colonnade ? 'mosaic' : 'sand';
    return { material, edge: q.wall === 'hard' ? 0.55 : q.wall === 'soft' ? 0.85 : 1, ripple: colonnade ? 0.12 : 0.3 };
  },

  skips(layout: TrackLayout, spline: TrackSpline): SkipRange[] {
    return mouthSkips(layout, spline);
  },

  tunnel(def: TunnelDef): TunnelStyle {
    if (def.kind === 'cave') return { material: 'limestone', floorMaterial: 'sand', spring: 0.45, rough: 2.8, shape: 'rock', exterior: true };
    return { material: 'concrete', floorMaterial: 'concrete', spring: 0.5, rough: 0.2, shape: 'vault', exterior: false };
  },

  skylights(layout: TrackLayout): SkylightSpec[] {
    const out: SkylightSpec[] = [];
    layout.tunnels.forEach((t, i) => {
      if (t.kind !== 'cave') return;
      const len = t.s1 - t.s0;
      // SOLARIS_LANDMARKS.grottoSkylights: shafts at branch s ~180 and ~330; fall back to even spacing for other caves
      const sAt = len > 400 ? [180, 330] : [t.s0 + len * 0.35, t.s0 + len * 0.7];
      sAt.forEach((s, k) => {
        if (s > t.s0 + 20 && s < t.s1 - 20) out.push({ tunnel: i, s, u: (k % 2 === 0 ? -1 : 1) * 0.2, radius: 3.2 + 0.8 * k, rise: 34 });
      });
    });
    return out;
  },

  backdrop: { kind: 'islands', material: 'limestone', accent: 'mossRock', minH: 25, maxH: 140, near: 500, far: 3000, count: 20 },
};
