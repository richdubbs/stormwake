/**
 * Channel ribbons: seabed + both side walls (+ outer land) for every branch.
 *
 * Per branch, per row (station) the pass computes a floor cross-section (Nf columns, -hw..+hw) and a wall
 * profile per side (K columns outward from the channel edge, see profile.ts), writes them into branch-wide
 * point arrays, and then emits chunked, material-split patches. Rows are shared between floor and walls, so
 * the seabed meets the wall at the channel edge with bit-identical vertices.
 */
import { smoothstep } from '../../../core/math';
import type { MaterialKind } from '../../../core/contracts';
import { vnoise3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { FaceIndex } from './carve';
import type { DistanceField } from './distField';
import type { BranchProfiles, SideProfiles } from './carve';
import { Emitter, segmentRows, terrainChunkKey } from './emit';
import { compress, crestNode, fillProfile, nodeCount, WET_NODES } from './profile';
import type { ProfileEnv } from './profile';
import type { BranchStations, Station } from './stations';
import { waterAt } from './stations';
import type { FloorSpec, SkipRange, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from './styleTypes';
import { makeSpec } from './styleTypes';
import type { Skylight } from './api';

/** A floor more than this many metres over the ground below it gets a mirrored underside; probes across the channel (fractions of hw). */
const UNDER_GAP = 4;
const UNDER_PROBES = [0, -0.6, 0.6] as const;
/** Height of the outer skirt over the nominal water at the channel edge (m). */
const SKIRT_TOP = 2.2;
/** How far the water ribbon reaches past the channel edge by wall kind (src/water SKIRT): the underside covers it too. */
const RIBBON_MARGIN = { hard: 3.5, soft: 12, open: 18 } as const;

export interface ChannelOptions {
  Ns: number;
  Nf: number;
  /** Draw a style's `relief` faces (the presets that can afford the extra rows). */
  relief?: boolean;
}

/** The finer face starts at this column of a wall: below it nothing is displaced, so the plain face stands there. */
const FINE_FROM = 3;
/** First column a style's `hollow` may remove: the wet foot and the lowest ledges below it always stand. */
const HOLLOW_FROM = WET_NODES + 4;

/** True when any of a 5 x 5 lattice of points over the quad (rows r, r + 1; columns col, col + 1) passes `inside`. */
function quadThrough(pts: Float32Array, K: number, r: number, col: number, inside: (x: number, y: number, z: number) => boolean): boolean {
  const a = (r * K + col) * 3;
  const b = a + 3;
  const c = ((r + 1) * K + col) * 3;
  const d = c + 3;
  const at = (k: number, i: number, j: number): number =>
    (pts[a + k]! * (1 - i) + pts[b + k]! * i) * (1 - j) + (pts[c + k]! * (1 - i) + pts[d + k]! * i) * j;
  for (let i = 0; i <= 1; i += 0.25) {
    for (let j = 0; j <= 1; j += 0.25) if (inside(at(0, i, j), at(1, i, j), at(2, i, j))) return true;
  }
  return false;
}

/** A wall face redrawn finer: `first[r]` is the fine row at coarse row r, `origin[f]` the coarse interval a fine row lies in. */
interface FineFace { pts: Float32Array; wys: Float32Array; rows: number; first: Int32Array; origin: Int32Array }

/**
 * TerrainStyle.relief: split the face rows where the style asks and push every face vertex between the wet band and column `top`
 * away from the channel by the style's offset (eased out toward `top`, so what lies beyond joins without a seam). null where
 * nothing is asked.
 */
function fineFace(
  style: TerrainStyle, branch: number, side: -1 | 1, rows: readonly Station[], pts: Float32Array, wys: Float32Array, K: number, top: number,
): FineFace | null {
  const relief = style.relief;
  if (!relief) return null;
  const R = rows.length;
  const split = new Int32Array(R - 1);
  let total = 1;
  let any = false;
  for (let i = 0; i + 1 < R; i++) {
    split[i] = rows[i]!.tunnel >= 0 ? 1 : Math.max(1, Math.min(6, Math.round(relief.split(branch, side, (rows[i]!.s + rows[i + 1]!.s) / 2))));
    if (split[i]! > 1) any = true;
    total += split[i]!;
  }
  if (!any) return null;
  const out = new Float32Array(total * K * 3);
  const wo = new Float32Array(total * K);
  const first = new Int32Array(R);
  const origin = new Int32Array(total);
  let f = 0;
  const row = (i: number, t: number, active: boolean): void => {
    const a = rows[i]!;
    const b = rows[Math.min(R - 1, i + 1)]!;
    origin[f] = Math.min(R - 2, i);
    const s = a.s + (b.s - a.s) * t;
    const ox = (a.rx + (b.rx - a.rx) * t) * side;
    const oz = (a.rz + (b.rz - a.rz) * t) * side;
    for (let k = 0; k < K; k++) {
      const p = (i * K + k) * 3;
      const q = (Math.min(R - 1, i + 1) * K + k) * 3;
      let x = pts[p]! + (pts[q]! - pts[p]!) * t;
      const y = pts[p + 1]! + (pts[q + 1]! - pts[p + 1]!) * t;
      let z = pts[p + 2]! + (pts[q + 2]! - pts[p + 2]!) * t;
      const w = wys[i * K + k]! + (wys[Math.min(R - 1, i + 1) * K + k]! - wys[i * K + k]!) * t;
      if (active && k > FINE_FROM && k < top) {
        const taper = Math.min(1, (top - k) / 3);
        const d = Math.max(0, relief.offset(branch, side, s, x, y, z, y - w, ox, oz)) * taper;
        x += ox * d; z += oz * d;
      }
      out[(f * K + k) * 3] = x; out[(f * K + k) * 3 + 1] = y; out[(f * K + k) * 3 + 2] = z;
      wo[f * K + k] = w;
    }
    f++;
  };
  for (let i = 0; i + 1 < R; i++) {
    first[i] = f;
    const n = split[i]!;
    // a row is displaced when either interval beside it is refined, so refined and plain stretches meet without a step
    row(i, 0, n > 1 || (i > 0 && split[i - 1]! > 1));
    for (let m = 1; m < n; m++) row(i, m / n, true);
  }
  first[R - 1] = f;
  row(R - 1, 0, split[R - 2]! > 1);
  return { pts: out, wys: wo, rows: total, first, origin };
}

/** Depth of the seabed under the water at the channel edge (shared by floor and wall so they meet exactly). */
export function floorEdgeDepth(st: Station, floor: FloorSpec): number {
  return Math.max(Math.min(0.9, st.depth * 0.8), st.depth * floor.edge);
}

/** Seabed y at lateral offset u (without ripples): water minus depth with a dish toward the edges. */
export function floorYAt(st: Station, fe: number, u: number): number {
  const f = Math.min(1, Math.abs(u) / st.hw);
  const dish = smoothstep(0.25, 1, f);
  return waterAt(st, u) - (st.depth - (st.depth - fe) * dish);
}

const _dummyBlend = (): WallBlend => ({
  a: makeSpec({ type: 'rise', material: 'rock' }),
  b: makeSpec({ type: 'rise', material: 'rock' }),
  mix: 0,
});

/**
 * Lazily evaluated per-quad cull test: a quad of a branch-wide point array is dropped when any corner, edge middle
 * or its centre (RAW heights) lies inside ANOTHER channel's footprint above that channel's water.
 */
function quadCuller(
  faces: FaceIndex, branch: number, rows: readonly Station[], pts: Float32Array, cols: number, R: number, layered: boolean,
  air = false,
): (r: number, c: number) => boolean {
  const state = new Uint8Array(Math.max(1, (R - 1) * (cols - 1)));
  return (r: number, c: number): boolean => {
    const id = r * (cols - 1) + c;
    const st = state[id]!;
    if (st !== 0) return st === 2;
    const a = (r * cols + c) * 3;
    const b = a + 3;
    const cc = ((r + 1) * cols + c) * 3;
    const d = cc + 3;
    const s = rows[r]!.s;
    const P = pts;
    const cy = rows[r]!.cy;
    const ex = Math.max(Math.hypot(P[b]! - P[a]!, P[b + 2]! - P[a + 2]!), Math.hypot(P[d]! - P[cc]!, P[d + 2]! - P[cc + 2]!));
    const ey = Math.max(Math.hypot(P[cc]! - P[a]!, P[cc + 2]! - P[a + 2]!), Math.hypot(P[d]! - P[b]!, P[d + 2]! - P[b + 2]!));
    let hit = false;
    const minX = Math.min(P[a]!, P[b]!, P[cc]!, P[d]!);
    const maxX = Math.max(P[a]!, P[b]!, P[cc]!, P[d]!);
    const minZ = Math.min(P[a + 2]!, P[b + 2]!, P[cc + 2]!, P[d + 2]!);
    const maxZ = Math.max(P[a + 2]!, P[b + 2]!, P[cc + 2]!, P[d + 2]!);
    const maxY = Math.max(P[a + 1]!, P[b + 1]!, P[cc + 1]!, P[d + 1]!);
    if (!faces.footprintReaches(minX, maxX, minZ, maxZ, maxY, branch, s, air)) { state[id] = 1; return false; }
    // sample spacing ~4 m: a narrow channel (24 m) must not slip between samples of a long skinny triangle
    const n = Math.min(26, Math.max(1, Math.ceil(Math.max(ex, ey) / 4)));
    // sample the two TRIANGLES the quad is rendered as (a,b,c) and (b,d,c), not the bilinear patch
    for (let tri = 0; tri < 2 && !hit; tri++) {
      const p0 = tri === 0 ? a : b;
      const p1 = tri === 0 ? b : d;
      const p2 = cc;
      for (let i = 0; i <= n && !hit; i++) {
        for (let j = 0; j + i <= n; j++) {
          const s1 = i / n;
          const t1 = j / n;
          const w0 = 1 - s1 - t1;
          const x = P[p0]! * w0 + P[p1]! * s1 + P[p2]! * t1;
          const y = P[p0 + 1]! * w0 + P[p1 + 1]! * s1 + P[p2 + 1]! * t1;
          const z = P[p0 + 2]! * w0 + P[p1 + 2]! * s1 + P[p2 + 2]! * t1;
          if (faces.footprintHit(x, y, z, branch, s, cy, layered, air)) { hit = true; break; }
        }
      }
    }
    state[id] = hit ? 2 : 1;
    return hit;
  };
}

/** Height of triangle (a, b, c) of P at (x, z), or NaN when (x, z) is outside it. */
function triY(x: number, z: number, P: Float32Array, a: number, b: number, c: number): number {
  const v0x = P[b]! - P[a]!; const v0z = P[b + 2]! - P[a + 2]!;
  const v1x = P[c]! - P[a]!; const v1z = P[c + 2]! - P[a + 2]!;
  const det = v0x * v1z - v1x * v0z;
  if (Math.abs(det) < 1e-9) return NaN;
  const px = x - P[a]!; const pz = z - P[a + 2]!;
  const u = (px * v1z - v1x * pz) / det;
  const v = (v0x * pz - px * v0z) / det;
  if (u < 0 || v < 0 || u + v > 1) return NaN;
  return P[a + 1]! + (P[b + 1]! - P[a + 1]!) * u + (P[c + 1]! - P[a + 1]!) * v;
}

/** Majority filter over +-half neighbours (ties keep the row's own key): removes runs shorter than ~half + 1 rows. */
function modeFilter(keys: readonly number[], half: number): number[] {
  const out = keys.slice();
  for (let i = 0; i < keys.length; i++) {
    const counts = new Map<number, number>();
    for (let k = Math.max(0, i - half); k <= Math.min(keys.length - 1, i + half); k++) counts.set(keys[k]!, (counts.get(keys[k]!) ?? 0) + 1);
    let best = keys[i]!;
    let bc = counts.get(best)!;
    for (const [k, c] of counts) if (c > bc) { best = k; bc = c; }
    out[i] = best;
  }
  return out;
}

export interface WallPoints { pts: Float32Array; K: number; R: number }

interface BranchPass {
  bs: BranchStations;
  floorSpecs: FloorSpec[];
  /** per side (index 0 = left, 1 = right): wall specs actually used (dominant of the blend), for materials */
  mats: [WallSpec[], WallSpec[]];
  prof: BranchProfiles;
}

/**
 * Pass 1 of the channel build: floor specs and wall profiles (d/h nodes) of every row of every branch, with
 * curvature compression applied. Nothing is emitted yet, so pass 2 can trench each terrain vertex against the
 * profiles of all OTHER channels (FaceIndex).
 */
function profilePass(
  style: TerrainStyle, stations: readonly BranchStations[], opts: ChannelOptions, dist: DistanceField,
): BranchPass[] {
  const land = (x: number, z: number): number => style.land(x, z, dist.at(x, z), dist.inside(x, z));
  const blendLen = style.softBlend ?? 44;
  const { Ns } = opts;
  const K = nodeCount(Ns);
  const faceNodes = crestNode(Ns) + 1;
  const dA = new Float32Array(K);
  const hA = new Float32Array(K);
  const dB = new Float32Array(K);
  const hB = new Float32Array(K);
  const blend = _dummyBlend();
  const out: BranchPass[] = [];
  for (const bs of stations) {
    const rows = bs.rows;
    const R = rows.length;
    const branch = bs.branch;
    const floorSpecs: FloorSpec[] = rows.map((st) =>
      style.floor({ branch, s: st.s, mainS: st.mainS, hw: st.hw, cy: st.cy, depth: st.depth, wall: st.wall }));
    const sides: [SideProfiles, SideProfiles] = [
      { d: new Float32Array(R * K), y: new Float32Array(R * K) },
      { d: new Float32Array(R * K), y: new Float32Array(R * K) },
    ];
    const mats: [WallSpec[], WallSpec[]] = [[], []];
    for (let si = 0; si < 2; si++) {
      const side: -1 | 1 = si === 0 ? -1 : 1;
      const sp = sides[si]!;
      for (let i = 0; i < R; i++) {
        const st = rows[i]!;
        const fe = floorEdgeDepth(st, floorSpecs[i]!);
        const yEdge = st.cy + side * st.hw * st.bankTan;
        const q: WallQuery = {
          branch, s: st.s, mainS: st.mainS, side, hw: st.hw, cy: st.cy, yEdge, depth: st.depth, wall: st.wall,
          slope: st.slope, seaLevel: style.seaLevel,
          soft: smoothstep(0, blendLen, st.hardDist), open: st.wall === 'open' ? smoothstep(0, blendLen, st.nonOpenDist) : 0,
        };
        delete blend.c;
        blend.softMix = 0;
        style.wall(q, blend);
        const env: ProfileEnv = {
          Ns, fe, ex: st.cx + st.rx * side * st.hw, ez: st.cz + st.rz * side * st.hw, ox: st.rx * side, oz: st.rz * side,
          yEdge, cy: st.cy, s: st.s + branch * 977, sea: style.seaLevel, land, fill: style.fill,
        };
        const mix = blend.mix;
        if (mix < 0.002) fillProfile(blend.a, env, dA, hA);
        else if (mix > 0.998) fillProfile(blend.b, env, dA, hA);
        else {
          fillProfile(blend.a, env, dA, hA);
          fillProfile(blend.b, env, dB, hB);
          for (let k = 0; k < K; k++) { dA[k] = dA[k]! + (dB[k]! - dA[k]!) * mix; hA[k] = hA[k]! + (hB[k]! - hA[k]!) * mix; }
        }
        const sm = blend.c ? (blend.softMix ?? 0) : 0;
        if (blend.c && sm > 0.002) {
          fillProfile(blend.c, env, dB, hB);
          if (sm > 0.998) { dA.set(dB); hA.set(hB); } else {
            for (let k = 0; k < K; k++) { dA[k] = dA[k]! + (dB[k]! - dA[k]!) * sm; hA[k] = hA[k]! + (hB[k]! - hA[k]!) * sm; }
          }
        }
        mats[si]!.push({ ...(sm > 0.5 && blend.c ? blend.c : mix < 0.5 ? blend.a : blend.b) });
        const kt = side * st.kappa;
        const c = kt > 1e-4 ? Math.max(12, 0.8 * (1 / kt - st.hw)) : Infinity;
        for (let k = 0; k < K; k++) {
          sp.d[i * K + k] = k === 0 ? 0 : compress(dA[k]!, c);
          sp.y[i * K + k] = yEdge + hA[k]!;
        }
        if (style.skirtFloor && mats[si]![i]!.shortSkirt === true) {
          // the last node is the foot of the skirt's face: held above what the style keeps clear under it, never above the node it hangs from
          const o = i * K + K - 1;
          const floor = style.skirtFloor(env.ex + env.ox * sp.d[o]!, env.ez + env.oz * sp.d[o]!);
          if (floor > sp.y[o]!) sp.y[o] = Math.min(floor, sp.y[o - 1]!);
        }
      }
    }
    out.push({ bs, floorSpecs, mats, prof: { branch, stations: bs, K, faceNodes, sides } });
  }
  return out;
}

export interface ChannelResult {
  /** Branch-wide wall point arrays by `${branch}:${side}`. */
  walls: Map<string, WallPoints>;
  /** Floor spec per row of every branch (the tunnel pass reuses the floor-edge depth). */
  floors: Map<number, FloorSpec[]>;
  /** Phase times (ms): wall profiles, face index, vertex trenching, patch emission (incl. lazy quad culling). */
  ms: { profile: number; faceIndex: number; carve: number; emit: number; total: number };
  /** The footprint / face index (tests and debugging). */
  faces: FaceIndex;
}

export function buildChannels(
  ctx: BuildContext, style: TerrainStyle, stations: readonly BranchStations[], dist: DistanceField,
  emitter: Emitter, opts: ChannelOptions, skips: readonly SkipRange[], tunnelStyles: readonly TunnelStyle[],
  skylights: readonly Skylight[] = [],
): ChannelResult {
  const wallPoints = new Map<string, WallPoints>();
  const floorMap = new Map<number, FloorSpec[]>();
  const { Ns, Nf } = opts;
  const K = nodeCount(Ns);
  const crestCol = crestNode(Ns);
  const matIds = new Map<string, number>();
  const matNames: MaterialKind[] = [];
  const matId = (m: MaterialKind): number => {
    let v = matIds.get(m);
    if (v === undefined) { v = matIds.size + 1; matIds.set(m, v); matNames.push(m); }
    return v;
  };

  const tp0 = performance.now();
  const passes = profilePass(style, stations, opts, dist);
  const tp1 = performance.now();
  const faces = new FaceIndex(
    passes.map((p) => p.prof), style.omitRow,
    // a tunnel whose style asks for it keeps its air (a little over the nominal roof: the roof is irregular) free of the walls of lower sections
    (t) => (tunnelStyles[t]?.clearAir === true ? (ctx.layout.tunnels[t]?.height ?? 0) * 1.1 : 0),
  );
  const tp2 = performance.now();
  let tCarve = 0;
  let tEmit = 0;

  for (const pass of passes) {
    const bs = pass.bs;
    const rows = bs.rows;
    const R = rows.length;
    if (R < 2) continue;
    const branch = bs.branch;
    const lift = 0.08 * Math.min(branch, 3);
    const floorSpecs = pass.floorSpecs;
    floorMap.set(branch, floorSpecs);
    // rows of a not-yet-existing branch that overlap another channel (see TerrainStyle.omitRow): nothing is built over them
    const omit = new Uint8Array(R);
    if (style.omitRow) for (let i = 0; i < R; i++) if (style.omitRow(branch, rows[i]!.s)) omit[i] = 1;
    const floorMat = (i: number): MaterialKind => {
      const t = rows[i]!.tunnel;
      return t >= 0 && tunnelStyles[t] ? tunnelStyles[t]!.floorMaterial : floorSpecs[i]!.material;
    };
    const rowChunk = (i: number): number => terrainChunkKey(rows[i]!.cx, rows[i]!.cz);

    // ───────────── floor ─────────────
    const fpts = new Float32Array(R * Nf * 3);
    const fw = new Float32Array(R * Nf);
    for (let i = 0; i < R; i++) {
      const st = rows[i]!;
      const spec = floorSpecs[i]!;
      const fe = floorEdgeDepth(st, spec);
      for (let j = 0; j < Nf; j++) {
        const f = (2 * j) / (Nf - 1) - 1;
        const u = f * st.hw;
        const x = st.cx + st.rx * u;
        const z = st.cz + st.rz * u;
        let y = floorYAt(st, fe, u);
        const fall = smoothstep(0.08, 0.35, Math.abs(f)) * (1 - smoothstep(0.55, 0.97, Math.abs(f)));
        if (spec.ripple > 0 && fall > 0) {
          const nz = vnoise3(x * 0.09, 1.7, z * 0.09) + 0.5 * vnoise3(x * 0.23, 9.1, z * 0.23) - 0.75;
          y += nz * spec.ripple * fall;
        }
        const w = waterAt(st, u);
        y = Math.min(y, w - 0.8) - (Math.abs(f) < 1 ? lift : 0);
        const k = (i * Nf + j) * 3;
        fpts[k] = x; fpts[k + 1] = y; fpts[k + 2] = z;
        fw[i * Nf + j] = w;
      }
    }
    // ───────────── underside of RAISED channels ─────────────
    // A channel whose floor hangs more than UNDER_GAP over the ground below it (an elevated flume, an aqueduct canal, the penstock
    // mouth over the chute) is seen from underneath: the floor above is one-sided and would be culled, leaving only the (double
    // sided) water ribbon. Emit the same floor mirrored (faces down, never wet: aWaterY = -1000) so there is solid matter under the
    // water from every angle.
    const under = new Uint8Array(R);
    for (let i = 0; i < R; i++) {
      const st = rows[i]!;
      if (st.tunnel >= 0 || omit[i] === 1) continue; // tunnel shells are closed tubes with their own floor
      if (style.undersideAt && !style.undersideAt(branch, st.s)) continue;
      let low = Infinity;
      for (let j = 0; j < Nf; j++) low = Math.min(low, fpts[(i * Nf + j) * 3 + 1]!);
      // any probe across the channel with open air under the floor is enough: a flume half over a breakwater is still seen from below
      for (const o of UNDER_PROBES) {
        const x = st.cx + st.rx * o * st.hw;
        const z = st.cz + st.rz * o * st.hw;
        let ground = Math.max(style.seaSurface ?? -1000, emitter.groundBelow(x, z, low - 0.3));
        // the style's land (far field) counts only away from every channel (inside one it is a carved-out cell)
        if (dist.at(x, z) > 6) ground = Math.max(ground, style.land(x, z, dist.at(x, z), dist.inside(x, z)));
        if (ground > -999 && low - ground > UNDER_GAP) { under[i] = 1; break; }
      }
    }
    // grow/shrink to whole runs (no 1-row blinks), then keep only runs of >= 3 rows
    const underRun = modeFilter(Array.from(under), 2);
    // The mirrored floor and the two outer faces (floor edge up to the water edge) of the raised channel are built on a grid that is
    // WIDER than the channel by the ribbon's own skirt (the water mesh reaches 3.5 m past a hard edge and is seen from below), or
    // the ribbon shows past them: [left margin, the Nf floor columns, right margin]. aWaterY = -1000: never wet.
    const uc = Nf + 2;
    const upts = new Float32Array(R * uc * 3);
    const uwys = new Float32Array(R * uc).fill(-1000);
    const skirts: Array<{ pts: Float32Array; wys: Float32Array }> = [];
    for (let i = 0; i < R; i++) {
      const st = rows[i]!;
      const m = RIBBON_MARGIN[st.wall] ?? RIBBON_MARGIN.hard;
      for (let j = 0; j < uc; j++) {
        const src = (i * Nf + Math.min(Nf - 1, Math.max(0, j - 1))) * 3;
        const o = (i * uc + j) * 3;
        const ext = j === 0 ? -m : j === uc - 1 ? m : 0;
        upts[o] = fpts[src]! + st.rx * ext; upts[o + 1] = fpts[src + 1]!; upts[o + 2] = fpts[src + 2]! + st.rz * ext;
      }
    }
    for (const side of [-1, 1] as const) {
      const pts = new Float32Array(R * 2 * 3);
      for (let i = 0; i < R; i++) {
        const st = rows[i]!;
        const m = RIBBON_MARGIN[st.wall] ?? RIBBON_MARGIN.hard;
        const o = (i * uc + (side < 0 ? 0 : uc - 1)) * 3;
        const k = i * 6;
        pts[k] = upts[o]!; pts[k + 1] = upts[o + 1]!; pts[k + 2] = upts[o + 2]!;
        // up to a little over the wave crests (the ribbon rides 1-2 m above the nominal water), or its edge shows above the skirt
        pts[k + 3] = upts[o]!; pts[k + 4] = waterAt(st, side * (st.hw + m)) + SKIRT_TOP; pts[k + 5] = upts[o + 2]!;
      }
      skirts.push({ pts, wys: new Float32Array(R * 2).fill(-1000) });
    }
    // a skirt (it stands up to 2.2 m over the water, up to 18 m outside the channel) never stands in the water of a channel at its
    // own level (one stacked 2.5 m or more above is a layer over it, as for floors)
    const skirtHit = (pts: Float32Array, r: number): boolean => {
      const st = rows[r]!;
      for (const o of [r * 6, r * 6 + 3, (r + 1) * 6, (r + 1) * 6 + 3]) {
        if (faces.footprintHit(pts[o]!, pts[o + 1]!, pts[o + 2]!, branch, st.s, st.cy, true)) return true;
      }
      return false;
    };
    // (a side cut `whole` by the style loses its skirt as well)
    const wholeSkip = (side: -1 | 1, a: number, b: number): boolean => skips.some((sk) => sk.whole === true && sk.branch === branch && (sk.side === 0 || sk.side === side) && a >= sk.s0 - 1e-3 && b <= sk.s1 + 1e-3);
    const floorKeys = modeFilter(rows.map((_, i) => matId(floorMat(i)) * 2 + (rows[i]!.tunnel >= 0 ? 1 : 0)), 4);
    const floorKey = (i: number): number => floorKeys[i]!;
    const floorCull = quadCuller(faces, branch, rows, fpts, Nf, R, true);
    for (const [r0, r1] of segmentRows(R, floorKey, (i) => rows[i]!.s, rowChunk)) {
      const mid = rows[(r0 + r1) >> 1]!;
      emitter.add({ rows: R, cols: Nf, pts: fpts, wys: fw }, {
        r0, r1, c0: 0, c1: Nf - 1, flip: false, kind: matNames[Math.floor(floorKey(r0) / 2) - 1]!, cx: mid.cx, cz: mid.cz,
        skip: (r, c) => omit[r] === 1 || omit[r + 1] === 1 || floorCull(r, c), label: `floor b${branch}`,
        cover: rows[r0]!.tunnel < 0,
      });
      if (underRun[r0] === 1 || underRun[r1] === 1 || underRun[(r0 + r1) >> 1] === 1) {
        emitter.add({ rows: R, cols: uc, pts: upts, wys: uwys }, {
          r0, r1, c0: 0, c1: uc - 1, flip: true, kind: matNames[Math.floor(floorKey(r0) / 2) - 1]!, cx: mid.cx, cz: mid.cz,
          skip: (r, c) => underRun[r] !== 1 || underRun[r + 1] !== 1 || omit[r] === 1 || omit[r + 1] === 1 || floorCull(r, Math.min(Nf - 2, Math.max(0, c - 1))),
          label: `underside b${branch}`, ground: false, cover: false,
        });
        for (let si2 = 0; si2 < 2; si2++) {
          // front face = (up x along s) = the LEFT of the line: the u = -hw skirt faces outward as is, the other one is flipped
          emitter.add({ rows: R, cols: 2, pts: skirts[si2]!.pts, wys: skirts[si2]!.wys }, {
            r0, r1, c0: 0, c1: 1, flip: si2 === 1, kind: matNames[Math.floor(floorKey(r0) / 2) - 1]!, cx: mid.cx, cz: mid.cz,
            skip: (r) => underRun[r] !== 1 || underRun[r + 1] !== 1 || omit[r] === 1 || omit[r + 1] === 1 || floorCull(r, si2 === 0 ? 0 : Nf - 2) || skirtHit(skirts[si2]!.pts, r) || wholeSkip(si2 === 0 ? -1 : 1, rows[r]!.s, rows[r + 1]!.s),
            label: `skirt b${branch} ${si2 === 0 ? 'L' : 'R'}`,
            ground: false, cover: false,
          });
        }
      }
    }

    // ───────────── walls ─────────────
    for (let si = 0; si < 2; si++) {
      const side: -1 | 1 = si === 0 ? -1 : 1;
      const sp = pass.prof.sides[si]!;
      const mats = pass.mats[si]!;
      const pts = new Float32Array(R * K * 3);
      const rawPts = new Float32Array(R * K * 3);
      const wys = new Float32Array(R * K);
      const skipRow = new Uint8Array(R);
      // ADDITIVE: rows whose whole side (face and land) lies in another channel's water (TerrainStyle.sideOpen)
      const openRow = new Uint8Array(R);
      if (style.sideOpen) for (let i = 0; i < R; i++) if (style.sideOpen(branch, rows[i]!.s, side)) openRow[i] = 1;
      for (const sk of skips) {
        if (sk.branch !== branch || (sk.side !== 0 && sk.side !== side)) continue;
        for (let i = 0; i < R; i++) if (rows[i]!.s >= sk.s0 - 1e-3 && rows[i]!.s <= sk.s1 + 1e-3) skipRow[i] = sk.whole ? 2 : Math.max(1, skipRow[i]!);
      }
      const tc0 = performance.now();
      for (let i = 0; i < R; i++) {
        const st = rows[i]!;
        const yEdge = st.cy + side * st.hw * st.bankTan;
        const ex = st.cx + st.rx * side * st.hw;
        const ez = st.cz + st.rz * side * st.hw;
        const ox = st.rx * side;
        const oz = st.rz * side;
        const ramp = mats[i]!.type === 'ramp';
        for (let k = 0; k < K; k++) {
          const dd = sp.d[i * K + k]!;
          const x = ex + ox * dd;
          const z = ez + oz * dd;
          const raw = sp.y[i * K + k]!;
          let y = raw;
          // a mouth ramp (alt line joining another channel) is a submerged sill that must ride over the other channel's bed:
          // trenching it to that channel's face would flatten it into a step at its own edge
          if (k > 0 && ramp !== true) y = faces.limit(x, y, z, branch, st.s);
          const o = (i * K + k) * 3;
          pts[o] = x; pts[o + 1] = y; pts[o + 2] = z;
          rawPts[o] = x; rawPts[o + 1] = raw; rawPts[o + 2] = z;
          wys[i * K + k] = yEdge;
        }
      }
      tCarve += performance.now() - tc0;
      const te0 = performance.now();
      // material runs shorter than ~9 rows (a few rows where two designs hand over) are absorbed by their neighbours: they
      // would otherwise show as a wedge of the wrong rock across huge outer quads
      const specOfKey = new Map<number, WallSpec>();
      const rawKeys = mats.map((m) => {
        const split = m.upperFrom > Ns || m.upperMaterial === m.material ? 0 : Math.min(crestCol, WET_NODES + 3 * m.upperFrom - 1);
        const k = ((matId(m.material) * 64 + matId(m.upperMaterial)) * 64 + split) * 64 + (m.landMaterial ? matId(m.landMaterial) : 0);
        if (!specOfKey.has(k)) specOfKey.set(k, m);
        return k;
      });
      const wallKeys = modeFilter(rawKeys, 4);
      const wallKey = (i: number): number => wallKeys[i]!;

      const wallCull = quadCuller(faces, branch, rows, rawPts, K, R, false, true);
      const skipQuad = (r: number, col: number): boolean => {
        if (omit[r] === 1 || omit[r + 1] === 1) return true;
        if (openRow[r] === 1 && openRow[r + 1] === 1) return true;
        // wall skip (a sector module builds the face there): only the face is omitted, the land behind it continues, unless
        // the skip is `whole`
        if (skipRow[r]! > 0 && skipRow[r + 1]! > 0 && (col < crestCol || (skipRow[r] === 2 && skipRow[r + 1] === 2))) return true;
        if (style.skirtless && col >= K - 1 - style.skirtless(branch, side, rows[r]!.s)) return true;
        if (style.hollow && col >= HOLLOW_FROM && quadThrough(pts, K, r, col, style.hollow)) return true;
        if (skylights.length > 0) {
          // leave the top of every skylight shaft open: drop ribbon quads that contain the shaft axis or have a corner /
          // their centre inside the funnel mouth (large outer quads are tested with the point-in-triangle rule)
          const a = (r * K + col) * 3;
          const b2 = a + 3;
          const c2 = ((r + 1) * K + col) * 3;
          const d = c2 + 3;
          const P = rawPts;
          for (const k of skylights) {
            const rr = k.radius * 3.4 + 3;
            // a triangle covering the axis above the roof must go; so must small quads whose corners / centre lie in the mouth
            const y0 = triY(k.x, k.z, P, a, b2, c2);
            const y1 = triY(k.x, k.z, P, b2, d, c2);
            if ((y0 === y0 && y0 > k.yRoof) || (y1 === y1 && y1 > k.yRoof)) return true;
            const my = (P[a + 1]! + P[d + 1]!) / 2;
            if (my <= k.yRoof) continue;
            const near = (o: number): boolean => (P[o]! - k.x) * (P[o]! - k.x) + (P[o + 2]! - k.z) * (P[o + 2]! - k.z) < rr * rr;
            if (near(a) || near(b2) || near(c2) || near(d)) return true;
            const mx = (P[a]! + P[d]!) / 2;
            const mz = (P[a + 2]! + P[d + 2]!) / 2;
            if ((mx - k.x) * (mx - k.x) + (mz - k.z) * (mz - k.z) < rr * rr) return true;
          }
        }
        if (wallCull(r, col)) return true;
        const t0 = rows[r]!.tunnel;
        if (t0 >= 0 && t0 === rows[r + 1]!.tunnel) return true;
        return false;
      };
      // the omitted mouth face is still ground for height queries (no void in `ground.heightAt` beside a tunnel mouth)
      const mouthFace = (r: number, col: number): boolean => skipRow[r]! > 0 && skipRow[r + 1]! > 0 && (col < crestCol || (skipRow[r] === 2 && skipRow[r + 1] === 2));
      // a style's finer face (relief): drawn from its own grid, which also answers height queries; the plain face keeps coverage
      const refTop = style.relief ? Math.min(crestCol, WET_NODES + 3 * style.relief.strata - 1) : crestCol;
      const fine = opts.relief ? fineFace(style, branch, side, rows, pts, wys, K, refTop) : null;
      const fineSkip = fine ? (r: number, col: number): boolean => skipQuad(fine.origin[r]!, col) : skipQuad;
      const fineMouth = fine ? (r: number, col: number): boolean => mouthFace(fine.origin[r]!, col) : mouthFace;
      for (const [r0, r1] of segmentRows(R, wallKey, (i) => rows[i]!.s, rowChunk)) {
        const mid = rows[(r0 + r1) >> 1]!;
        const m = specOfKey.get(wallKey(r0))!;
        const src = { rows: R, cols: K, pts, wys };
        const flip = side < 0;
        const common = {
          r0, r1, flip, cx: mid.cx, cz: mid.cz, skip: skipQuad, virtual: mouthFace, label: `wall b${branch} side${side}`,
          cover: style.fill ? K - 2 : K,
        };
        const face = (c0: number, c1: number, kind: MaterialKind): void => {
          const lo = Math.min(c1, Math.max(c0, FINE_FROM));
          const flat = Math.max(lo, Math.min(c1, refTop));
          if (!fine || flat <= lo) {
            emitter.add(src, { ...common, c0, c1, kind });
            return;
          }
          if (lo > c0) emitter.add(src, { ...common, c0, c1: lo, kind });
          emitter.add({ rows: fine.rows, cols: K, pts: fine.pts, wys: fine.wys }, {
            ...common, r0: fine.first[r0]!, r1: fine.first[r1]!, c0: lo, c1: flat, kind, skip: fineSkip, virtual: fineMouth, cover: false,
            label: `relief b${branch} side${side}`,
          });
          emitter.add(src, { ...common, c0: lo, c1: flat, kind, mesh: false, ground: false, coverOnly: true });
          if (c1 > flat) emitter.add(src, { ...common, c0: flat, c1, kind });
        };
        // the face (columns 0..crest) in one or two materials, then the outer land (plateau, fall-away) in its own
        const faceEnd = m.landMaterial ? crestCol : K - 1;
        if (m.upperFrom > Ns || m.upperMaterial === m.material) {
          face(0, faceEnd, m.material);
        } else {
          const split = Math.min(crestCol, WET_NODES + 3 * m.upperFrom - 1);
          face(0, split, m.material);
          face(split, faceEnd, m.upperMaterial);
        }
        if (m.landMaterial) emitter.add(src, { ...common, c0: crestCol, c1: K - 1, kind: m.landMaterial });
      }
      tEmit += performance.now() - te0;
      wallPoints.set(`${branch}:${side}`, { pts, K, R });
    }
  }
  return { walls: wallPoints, floors: floorMap, faces, ms: { profile: tp1 - tp0, faceIndex: tp2 - tp1, carve: tCarve, emit: tEmit, total: performance.now() - tp0 } };
}
