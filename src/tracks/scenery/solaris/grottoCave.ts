/**
 * Grotto Vault: the cathedral sea-cave dressing. The generic terrain pass already built the shell (floor, walls, noisy
 * roof, skylight funnels); this module hangs everything that makes it a CAVE on that shell, using the shell's own
 * interior outline (`TunnelShellInfo.outline`) so every piece sits on the real wall or roof:
 *
 *   roof      stalactite clusters (heavy-tailed lengths, giant chandeliers over the crown), soda straws
 *   walls     flowstone drapery, rimstone terrace chains with glowing pools, strata ridges, ledges with ferns and vines,
 *             floor-to-vault piers (stalactite fused to stalagmite) in a loose nave, stalagmite pillars at the waterline
 *   water     fallen blocks, mossy boulders, algae veins and pools (glow decals), caustic light on the wall (glow decal)
 *   skylights moss collar + hanging ferns and vines inside, ferns and a few pines around the clifftop opening
 *
 * LANE RULE: |u| < hw - LANE_WALL_BAND (the boat lane) holds nothing below water + LANE_MIN_H except non-solid light;
 * wall dressing never reaches more than LANE_WALL_BAND into the lane.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import type { Skylight, TunnelShellInfo } from '../terrain/api';
import { GLOW_POOL, GLOW_VEIN, GLOW_WALL, type GlowBatch } from './grottoGlow';
import type { GrottoKit } from './grottoKit';
import { blob, column, fernClump, gridFacing, pine, speleothem, straw, TAU, vine } from './grottoRock';

/** Nothing solid in the lane lower than this above the water (m). */
export const LANE_MIN_H = 16;
/** Wall dressing may reach this far inside |u| = hw (m). */
export const LANE_WALL_BAND = 1.5;

export type Side = -1 | 1;

/** Chamber centres along the cave (branch s): entry hall, skylight rotunda, the Apex court, the far hall. */
export function chamberStations(cave: CaveModel): number[] {
  const len = cave.s1 - cave.s0;
  return [cave.s0 + len * 0.13, cave.s0 + len * 0.34, cave.s0 + len * 0.58, cave.s0 + len * 0.82];
}

export interface Section {
  s: number;
  cx: number; cy: number; cz: number;
  rx: number; rz: number; tx: number; tz: number;
  hw: number; yaw: number;
  n: number;
  x: Float32Array; y: Float32Array; z: Float32Array; u: Float32Array; h: Float32Array;
}

export interface P3 { x: number; y: number; z: number }

/** The cave shell as queryable cross-sections. */
export class CaveModel {
  readonly branch: number;
  readonly s0: number;
  readonly s1: number;
  readonly springH: number;
  readonly height: number;
  private readonly cache = new Map<number, Section>();

  constructor(readonly ctx: BuildContext, readonly shell: TunnelShellInfo, readonly N = 48) {
    this.branch = shell.def.branch;
    this.s0 = shell.def.s0;
    this.s1 = shell.def.s1;
    this.springH = shell.springH;
    this.height = shell.def.height;
  }

  /** Cross-section at branch distance s (cached to 0.5 m). */
  section(s: number): Section {
    const key = Math.round(s * 2);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const ss = key / 2;
    const f = this.ctx.frame(this.branch, ss, 0, 0);
    const N = this.N;
    const out = new Float32Array((N + 1) * 3);
    this.shell.outline(ss, N, out);
    const sec: Section = {
      s: ss, cx: f.cx, cy: f.y, cz: f.cz, rx: f.rx, rz: f.rz, tx: f.tx, tz: f.tz, hw: f.halfWidth, yaw: f.yaw, n: N,
      x: new Float32Array(N + 1), y: new Float32Array(N + 1), z: new Float32Array(N + 1), u: new Float32Array(N + 1), h: new Float32Array(N + 1),
    };
    for (let i = 0; i <= N; i++) {
      sec.x[i] = out[i * 3]!; sec.y[i] = out[i * 3 + 1]!; sec.z[i] = out[i * 3 + 2]!;
      sec.u[i] = (sec.x[i]! - f.cx) * f.rx + (sec.z[i]! - f.cz) * f.rz;
      sec.h[i] = sec.y[i]! - f.y;
    }
    this.cache.set(key, sec);
    return sec;
  }

  /** Roof height above the water at lateral offset u, -1 when u is outside the vault. */
  roofH(sec: Section, u: number): number {
    let best = -1;
    for (let i = 0; i < sec.n; i++) {
      const a = sec.u[i]!;
      const b = sec.u[i + 1]!;
      if ((a <= u && b >= u) || (a >= u && b <= u)) {
        const ha = sec.h[i]!;
        const hb = sec.h[i + 1]!;
        if (Math.max(ha, hb) < this.springH * 0.7) continue;
        const k = b !== a ? (u - a) / (b - a) : 0;
        best = Math.max(best, ha + (hb - ha) * k);
      }
    }
    return best;
  }

  /** |u| of the wall on `side` at height h above the water. */
  wallU(sec: Section, side: Side, h: number): number {
    const half = sec.n >> 1;
    for (let k = 0; k <= half; k++) {
      const i = side < 0 ? k : sec.n - k;
      if (sec.h[i]! >= h || k === half) {
        if (k === 0) return Math.abs(sec.u[i]!);
        const j = side < 0 ? k - 1 : sec.n - (k - 1);
        const ha = sec.h[j]!;
        const hb = sec.h[i]!;
        const t = hb !== ha ? Math.min(1, Math.max(0, (h - ha) / (hb - ha))) : 1;
        return Math.abs(sec.u[j]! + (sec.u[i]! - sec.u[j]!) * t);
      }
    }
    return sec.hw;
  }

  /** World point at lateral u and height h above the water of the section. */
  at(sec: Section, u: number, h: number, out: P3 = { x: 0, y: 0, z: 0 }): P3 {
    out.x = sec.cx + sec.rx * u;
    out.y = sec.cy + h;
    out.z = sec.cz + sec.rz * u;
    return out;
  }
}

/** A thin falling-water strand (merged into one fx.waterfall draw by the orchestrator). */
export interface Strand { x: number; y: number; z: number; yaw: number; width: number; height: number; steps?: number; bow?: number; pool?: boolean }

/** A rock shelf on a wall (ferns, vines, lanterns can use it). */
export interface Ledge { x: number; y: number; z: number; s: number; side: Side; yaw: number }

export interface DressOut {
  strands: Strand[];
  ledges: Ledge[];
}

interface Dress {
  ctx: BuildContext;
  cave: CaveModel;
  glow: GlowBatch;
  out: DressOut;
  skylights: readonly Skylight[];
  density: number;
  detail: number;
  sg: (n: number) => number;
  lime: (x: number, z: number, wy: number) => GeoBuilder;
  moss: (x: number, z: number, wy: number) => GeoBuilder;
  leaf: (x: number, z: number) => GeoBuilder;
  bark: (x: number, z: number) => GeoBuilder;
}

const IDENT = new THREE.Matrix4();
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
/** Lane direction (unit, horizontal) seen from the wall on `side`: left wall -> +right, right wall -> -right. */
const laneX = (sec: Section, side: Side): number => -side * sec.rx;
const laneZ = (sec: Section, side: Side): number => -side * sec.rz;
/** Yaw such that a local +Z object axis points into the lane. */
const laneYaw = (sec: Section, side: Side): number => Math.atan2(laneX(sec, side), laneZ(sec, side));

/** Tube of radius r around the lane-facing half ellipse (semi-axes a along the wall, b into the lane) at wall point c. */
function arcTube(
  g: GeoBuilder, cx: number, cy: number, cz: number, ax: number, az: number, lx: number, lz: number, a: number, b: number, r: number,
  seg: number,
): void {
  const ring = 4;
  const pts = new Float32Array((seg + 1) * (ring + 1) * 3);
  for (let i = 0; i <= seg; i++) {
    const t = (i / seg) * Math.PI;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const px = cx + ax * a * ct + lx * b * st;
    const pz = cz + az * a * ct + lz * b * st;
    let nx = ax * b * ct + lx * a * st;
    let nz = az * b * ct + lz * a * st;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const rr = r * (0.8 + 0.4 * Math.sin(t * 3 + a));
    for (let k = 0; k <= ring; k++) {
      const ph = (k / ring) * TAU;
      const q = (i * (ring + 1) + k) * 3;
      pts[q] = px + nx * Math.cos(ph) * rr;
      pts[q + 1] = cy + Math.sin(ph) * rr;
      pts[q + 2] = pz + nz * Math.cos(ph) * rr;
    }
  }
  // outward when (A x Lv) . Y < 0 (see derivation in the module notes): flip otherwise
  const flip = ax * lz - az * lx > 0 ? false : true;
  g.grid(seg + 1, ring + 1, pts, { closeCols: true, flip }, IDENT);
}

// ───────────────────────────── roof ─────────────────────────────

function nearSkylight(d: Dress, x: number, z: number, pad: number): boolean {
  for (const k of d.skylights) if (Math.hypot(x - k.x, z - k.z) < k.radius + pad) return true;
  return false;
}

function stalactites(d: Dress): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:stalactites');
  const P: P3 = { x: 0, y: 0, z: 0 };
  let s = cave.s0 + 6 + rnd() * 8;
  let chand = cave.s0 + 40 + rnd() * 30;
  while (s < cave.s1 - 6) {
    const ucen = (rnd() * 2 - 1) * 0.8 * cave.shell.halfWidthAt(s);
    const count = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < count; k++) {
      const ss = clamp(s + (rnd() - 0.5) * 10, cave.s0 + 2, cave.s1 - 2);
      const sec = cave.section(ss);
      const uu = clamp(ucen + (rnd() - 0.5) * 6, -sec.hw * 0.93, sec.hw * 0.93);
      const roof = cave.roofH(sec, uu);
      if (roof < 0) continue;
      const len = Math.min(roof - LANE_MIN_H - 0.2, 1.2 + Math.pow(rnd(), 1.35) * 11);
      if (len < 2.0) continue;
      const r = clamp(0.14 + len * 0.1 * (0.7 + 0.7 * rnd()), 0.12, 1.7);
      cave.at(sec, uu, roof + 0.5 + r * 0.7, P);
      if (nearSkylight(d, P.x, P.z, r + 1.5)) continue;
      speleothem(d.lime(P.x, P.z, -1000), P.x, P.y, P.z, len + 0.5 + r * 0.7, r, false, {
        seed: s * 3 + k, seg: d.sg(r > 0.6 ? 8 : len > 3 ? 6 : 5), rings: d.sg(len > 5 ? 6 : len > 3 ? 4 : 3), lx: (rnd() - 0.5) * len * 0.12, lz: (rnd() - 0.5) * len * 0.12,
      });
    }
    s += (13 + rnd() * 28) / d.density;
    // a giant chandelier cluster over the crown every 60-90 m
    if (s > chand) {
      const ss = clamp(chand, cave.s0 + 6, cave.s1 - 6);
      const gc = 1 + Math.floor(rnd() * 2);
      for (let k = 0; k < gc + 1; k++) {
        const uu = (rnd() - 0.5) * 9;
        const sx = ss + (rnd() - 0.5) * 10;
        const sec2 = cave.section(sx);
        const roof = cave.roofH(sec2, uu);
        if (roof < 0) continue;
        const big = k < gc;
        const len = Math.min(roof - LANE_MIN_H - 0.2, big ? 7 + rnd() * 5 : 3 + rnd() * 3);
        if (len < 2) continue;
        const r = big ? 1.1 + rnd() * 0.8 : 0.45 + rnd() * 0.3;
        cave.at(sec2, uu, roof + 1.2, P);
        if (nearSkylight(d, P.x, P.z, r + 2.5)) continue;
        speleothem(d.lime(P.x, P.z, -1000), P.x, P.y, P.z, len + 1.2, r, false, {
          seed: sx * 5 + k, seg: d.sg(big ? 9 : 6), rings: d.sg(big ? 7 : 4), lx: (rnd() - 0.5) * 0.8, lz: (rnd() - 0.5) * 0.8, rough: 0.4,
        });
      }
      chand += (80 + rnd() * 40) / Math.sqrt(d.density);
    }
  }
  // soda straws between the clusters
  const nStraw = Math.round(30 * d.density);
  for (let i = 0; i < nStraw; i++) {
    const ss = cave.s0 + 6 + rnd() * (cave.s1 - cave.s0 - 12);
    const sec = cave.section(ss);
    const uu = (rnd() * 2 - 1) * sec.hw * 0.9;
    const roof = cave.roofH(sec, uu);
    if (roof < 0) continue;
    const len = Math.min(roof - LANE_MIN_H - 0.2, 0.7 + rnd() * 2.6);
    if (len < 0.5) continue;
    cave.at(sec, uu, roof + 0.3, P);
    if (nearSkylight(d, P.x, P.z, 1.5)) continue;
    straw(d.lime(P.x, P.z, -1000), P.x, P.y, P.z, len + 0.3, 0.05 + rnd() * 0.05, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2);
  }
}

// ───────────────────────────── piers ─────────────────────────────

function piers(d: Dress, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:piers');
  const P: P3 = { x: 0, y: 0, z: 0 };
  const place = (s: number, side: Side): void => {
    if (s < cave.s0 + 10 || s > cave.s1 - 10 || avoid.some((a) => a.side === side && Math.abs(a.s - s) < a.r)) return;
    const sec = cave.section(s);
    const R = 1.25 + rnd() * 0.5;
    const uw = cave.wallU(sec, side, 6);
    const rBase = R * 1.45;
    // sunk into the wall so the widest part below the lane clearance stays within LANE_WALL_BAND of it
    const uc = side * (uw + Math.max(0.25, rBase * 1.25 - 1.4));
    const inner = clamp(sec.hw - 1.0, 4, sec.hw);
    const roof = cave.roofH(sec, side * inner);
    if (roof <= 0) return;
    const yTop = sec.cy + roof + 0.9;
    const yBot = sec.cy - 0.8; // rooted just under the cave water (the real surface hides it): nothing solid below HOVER_MIN of the main lagoon
    cave.at(sec, uc, 0, P);
    if (nearSkylight(d, P.x, P.z, R + 3)) return;
    column(d.lime(P.x, P.z, sec.cy), P.x, P.z, yBot, yTop, {
      seed: s, seg: d.sg(8), rings: d.sg(8), rBase, rWaist: R * 0.85, rTop: R * 1.7, join: 0.35 + rnd() * 0.3,
      lobes: 4 + Math.floor(rnd() * 3),
    });
    // a pale flowstone collar where it grows out of the water
    blob(d.lime(P.x, P.z, sec.cy), P.x, sec.cy + 0.1, P.z, rBase * 1.05, 0.7, rBase * 1.05, rnd() * TAU, s + 11, d.sg(7), d.sg(3), 0.16);
  };
  // chamber gates: a pair of piers on each wall around every chamber centre (they frame the stalactite curtain overhead)
  for (const sc of chamberStations(cave)) {
    for (const side of [-1, 1] as const) {
      for (const k of [-1, 1]) place(sc + k * (6.5 + rnd() * 2.5) + (rnd() - 0.5) * 2, side);
    }
  }
  // and a few lone piers in the naves between them
  const stations = chamberStations(cave);
  for (let i = 0; i + 1 < stations.length; i++) {
    place((stations[i]! + stations[i + 1]!) / 2 + (rnd() - 0.5) * 10, rnd() < 0.5 ? -1 : 1);
  }
}

// ───────────────────────────── walls ─────────────────────────────

function flowstone(d: Dress, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:flowstone');
  for (const side of [-1, 1] as const) {
    let s = cave.s0 + 14 + rnd() * 20;
    while (s < cave.s1 - 14) {
      const W = 9 + rnd() * 9;
      if (avoid.some((a) => a.side === side && Math.abs(a.s - s) < a.r + W * 0.5)) { s += 30; continue; }
      const rows = 8;
      const cols = Math.max(6, Math.round(W / 1.5) + 1);
      const hTop = cave.springH * (0.7 + 0.3 * rnd());
      const D = 5 + rnd() * 6;
      const seed = rnd() * 40;
      const pts = new Float32Array(rows * cols * 3);
      const P: P3 = { x: 0, y: 0, z: 0 };
      let sec0: Section | null = null;
      let lowest = { x: 0, y: 1e9, z: 0 };
      for (let c = 0; c < cols; c++) {
        const ss = clamp(s + (c / (cols - 1) - 0.5) * W, cave.s0 + 1, cave.s1 - 1);
        const sec = cave.section(ss);
        if (!sec0) sec0 = sec;
        const edge = Math.pow(Math.sin((Math.PI * c) / (cols - 1)), 0.6);
        const hT = hTop + 0.5 * Math.sin(c * 0.9 + seed);
        const hB = hT - D * (0.2 + 0.8 * edge * (0.55 + 0.45 * fbm3(seed + c * 0.7, 1.3, seed, 2)));
        for (let r = 0; r < rows; r++) {
          const f = r / (rows - 1);
          const h = hT - (hT - hB) * f;
          const uw = cave.wallU(sec, side, h);
          const bulge = 0.08 + 1.1 * Math.pow(f, 0.7) * edge * (0.55 + 0.45 * Math.sin(c * 1.7 + seed));
          cave.at(sec, side * (uw - bulge), h, P);
          const q = (r * cols + c) * 3;
          pts[q] = P.x; pts[q + 1] = P.y; pts[q + 2] = P.z;
          if (r === rows - 1 && P.y < lowest.y && edge > 0.7) lowest = { x: P.x, y: P.y, z: P.z };
        }
      }
      const sec = sec0!;
      const g = d.lime(sec.cx, sec.cz, -1000);
      g.waterY = sec.cy;
      gridFacing(g, rows, cols, pts, laneX(sec, side), 0, laneZ(sec, side));
      // a trickle from the lowest edge to the water
      if (lowest.y < 1e8) {
        d.out.strands.push({ x: lowest.x, y: lowest.y, z: lowest.z, yaw: laneYaw(sec, side), width: 0.45, height: lowest.y - sec.cy - 0.1, pool: true });
      }
      s += W + (14 + rnd() * 30) / Math.sqrt(d.density);
    }
  }
}

/** Travertine terrace chain: shelves stepping up the wall, each with a scalloped rim and a glowing pool. */
function terraces(d: Dress, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:terraces');
  const n = Math.max(3, Math.round(7 * d.density));
  for (let i = 0; i < n; i++) {
    const side: Side = i % 2 === 0 ? -1 : 1;
    const s = cave.s0 + 14 + ((i + rnd() * 0.8) / n) * (cave.s1 - cave.s0 - 28);
    if (avoid.some((a) => a.side === side && Math.abs(a.s - s) < a.r)) continue;
    const levels = 2 + Math.floor(rnd() * 2);
    let h = 1.4 + rnd() * 1.2;
    let L = 2.6 + rnd() * 1.8;
    let sOff = 0;
    let prev: P3 | null = null;
    for (let k = 0; k < levels; k++) {
      const ss = clamp(s + sOff, cave.s0 + 2, cave.s1 - 2);
      const sec = cave.section(ss);
      const uw = cave.wallU(sec, side, h);
      const dp = 0.85 + rnd() * 0.3;
      const lx = laneX(sec, side);
      const lz = laneZ(sec, side);
      const C = cave.at(sec, side * (uw - 0.05), h);
      const g = d.lime(C.x, C.z, sec.cy);
      // shelf (flat lens) + a drip ledge under it
      blob(g, C.x + lx * dp * 0.2, h + sec.cy - 0.32, C.z + lz * dp * 0.2, dp * 0.85, 0.5, L, sec.yaw, ss + k * 3, d.sg(7), d.sg(3), 0.1, 0.02);
      arcTube(g, C.x, sec.cy + h + 0.12, C.z, sec.tx, sec.tz, lx, lz, L * 0.92, dp - 0.18, 0.2, d.sg(8));
      d.glow.disc(
        C.x + lx * dp * 0.38, sec.cy + h + 0.16, C.z + lz * dp * 0.38, sec.tx, sec.tz, L * 0.8, dp * 0.55, GLOW_POOL, '#35f0d2', 1.6,
      );
      if (prev) {
        d.out.strands.push({ x: C.x + lx * (dp - 0.25), y: sec.cy + h - 0.05, z: C.z + lz * (dp - 0.25), yaw: laneYaw(sec, side), width: Math.min(2.2, L * 0.7), height: 1.1 });
      } else {
        d.out.strands.push({ x: C.x + lx * (dp - 0.2), y: sec.cy + h - 0.3, z: C.z + lz * (dp - 0.2), yaw: laneYaw(sec, side), width: Math.min(2.4, L * 0.7), height: h - 0.3, pool: true });
      }
      prev = C;
      h += 1.35 + rnd() * 0.5;
      L *= 0.82;
      sOff += (rnd() - 0.5) * 1.6;
    }
  }
}

/** Horizontal strata lips along the walls (a lip of harder limestone) for scale and silhouette. */
function strata(d: Dress): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:strata');
  const P: P3 = { x: 0, y: 0, z: 0 };
  const n = Math.round(18 * d.density);
  for (let i = 0; i < n; i++) {
    const side: Side = i % 2 === 0 ? -1 : 1;
    const len = 18 + rnd() * 40;
    const s0 = cave.s0 + 6 + rnd() * (cave.s1 - cave.s0 - len - 12);
    const h0 = 3 + rnd() * (cave.springH - 4);
    const cols = Math.max(4, Math.round(len / 5));
    const pts = new Float32Array(3 * cols * 3);
    const seed = rnd() * 90;
    let secA: Section | null = null;
    for (let c = 0; c < cols; c++) {
      const ss = s0 + (c / (cols - 1)) * len;
      const sec = cave.section(ss);
      if (!secA) secA = sec;
      const h = h0 + 1.4 * (fbm3(seed + c * 0.35, 1.1, seed, 2) - 0.5);
      const thick = 0.18 + 0.36 * fbm3(seed * 0.7 + c * 0.5, 4.4, 1.2, 2);
      for (let r = 0; r < 3; r++) {
        const hh = h + (r - 1) * 0.3;
        const dd = r === 1 ? thick : 0.02;
        const uw = cave.wallU(sec, side, hh);
        cave.at(sec, side * (uw - dd), hh, P);
        const q = (r * cols + c) * 3;
        pts[q] = P.x; pts[q + 1] = P.y; pts[q + 2] = P.z;
      }
    }
    const sec = secA!;
    gridFacing(d.lime(sec.cx, sec.cz, -1000), 3, cols, pts, laneX(sec, side), 0.25, laneZ(sec, side));
  }
}

/** Fallen blocks, mossy boulders and stalagmite pillars standing in the water along both walls. */
function waterline(d: Dress, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:waterline');
  const P: P3 = { x: 0, y: 0, z: 0 };
  const nPil = Math.round(22 * d.density);
  for (let i = 0; i < nPil; i++) {
    const side: Side = rnd() < 0.5 ? -1 : 1;
    const ss = cave.s0 + 4 + rnd() * (cave.s1 - cave.s0 - 8);
    if (avoid.some((a) => a.side === side && Math.abs(a.s - ss) < a.r * 0.6)) continue;
    const sec = cave.section(ss);
    const r = 0.35 + Math.pow(rnd(), 1.5) * 0.6;
    const uw = cave.wallU(sec, side, 1.5);
    // lane rule: the inner face (radius x noise / lean) stays within LANE_WALL_BAND of the wall
    cave.at(sec, side * (uw + 0.35), 0, P);
    const len = 3 + Math.pow(rnd(), 1.4) * 8.5;
    const cluster = rnd() < 0.4 ? 3 : 1;
    for (let k = 0; k < cluster; k++) {
      const ox = (k === 0 ? 0 : (rnd() - 0.5) * 3) * sec.tx;
      const oz = (k === 0 ? 0 : (rnd() - 0.5) * 3) * sec.tz;
      const rr = k === 0 ? r : r * (0.5 + 0.3 * rnd());
      const ll = k === 0 ? len : len * (0.35 + 0.4 * rnd());
      speleothem(d.lime(P.x, P.z, sec.cy), P.x + ox * 3, sec.cy - 0.8, P.z + oz * 3, ll + 0.8, rr, true, {
        seed: ss * 2 + k, seg: d.sg(6), rings: d.sg(4), lx: (rnd() - 0.5) * 0.7, lz: (rnd() - 0.5) * 0.7, rough: 0.4,
      });
    }
  }
  const nRock = Math.round(12 * d.density);
  for (let i = 0; i < nRock; i++) {
    const side: Side = rnd() < 0.5 ? -1 : 1;
    const ss = cave.s0 + 4 + rnd() * (cave.s1 - cave.s0 - 8);
    if (avoid.some((a) => a.side === side && Math.abs(a.s - ss) < a.r * 0.6)) continue;
    const sec = cave.section(ss);
    const rx = 0.7 + Math.pow(rnd(), 1.4) * 0.95;
    const uw = cave.wallU(sec, side, 1.0);
    cave.at(sec, side * (uw + Math.max(0.3, rx * 1.75 - 1.4)), 0.15, P);
    blob(d.lime(P.x, P.z, sec.cy), P.x, sec.cy + rx * 0.15, P.z, rx, rx * (0.55 + 0.3 * rnd()), rx * (0.8 + 0.5 * rnd()), rnd() * TAU, ss * 7, d.sg(7), d.sg(4), 0.34);
    if (rnd() < 0.6) {
      blob(d.moss(P.x, P.z, sec.cy), P.x, sec.cy + rx * 0.42, P.z, rx * 0.75, rx * 0.22, rx * 0.7, rnd() * TAU, ss * 7 + 1, d.sg(6), d.sg(3), 0.3);
    }
    if (rnd() < 0.3 && rx > 1.1) fernClump(d.leaf(P.x, P.z), P.x, sec.cy + rx * 0.62, P.z, 4, 0.8 + rnd() * 0.5, ss, rnd);
  }
}

/** Mossy ledges with ferns, vines and a drip. Recorded for lanterns. */
function ledges(d: Dress, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:ledges');
  const n = Math.round(10 * d.density);
  for (let i = 0; i < n; i++) {
    const side: Side = i % 2 === 0 ? 1 : -1;
    const s = cave.s0 + 20 + ((i + rnd() * 0.7) / n) * (cave.s1 - cave.s0 - 40);
    if (avoid.some((a) => a.side === side && Math.abs(a.s - s) < a.r)) continue;
    const sec = cave.section(s);
    const h = 4.2 + rnd() * 6;
    const uw = cave.wallU(sec, side, h);
    const dp = 0.7 + rnd() * 0.4;
    const L = 2.2 + rnd() * 3.4;
    const lx = laneX(sec, side);
    const lz = laneZ(sec, side);
    const C = cave.at(sec, side * (uw - 0.05), h);
    const x = C.x + lx * dp * 0.25;
    const z = C.z + lz * dp * 0.25;
    blob(d.lime(x, z, -1000), x, sec.cy + h - 0.28, z, dp * 0.9, 0.48, L, sec.yaw, s * 3, d.sg(7), d.sg(3), 0.22);
    blob(d.moss(x, z, -1000), x, sec.cy + h + 0.02, z, dp * 0.75, 0.2, L * 0.82, sec.yaw, s * 3 + 1, d.sg(6), d.sg(3), 0.26);
    const nf = 1 + Math.floor(rnd() * 2);
    for (let k = 0; k < nf; k++) {
      const off = (rnd() - 0.5) * L * 1.3;
      const fx = x + sec.tx * off;
      const fz = z + sec.tz * off;
      fernClump(d.leaf(fx, fz), fx, sec.cy + h + 0.1, fz, 4 + Math.floor(rnd() * 2), 0.9 + rnd() * 0.6, s + k, rnd);
    }
    const nv = Math.floor(rnd() * 2);
    for (let k = 0; k < nv; k++) {
      const off = (rnd() - 0.5) * L * 1.5;
      vine(d.leaf(x, z), d.leaf(x, z), x + sec.tx * off + lx * dp * 0.3, sec.cy + h - 0.2, z + sec.tz * off + lz * dp * 0.3, 2 + rnd() * 3.5, rnd);
    }
    d.out.ledges.push({ x, y: sec.cy + h, z, s, side, yaw: sec.yaw });
    if (rnd() < 0.3) {
      d.out.strands.push({ x: x + lx * dp * 0.9, y: sec.cy + h - 0.4, z: z + lz * dp * 0.9, yaw: laneYaw(sec, side), width: 0.35 + rnd() * 0.3, height: h - 0.5, pool: true });
    }
  }
}

/** Wet moss along the waterline: ragged patches with a lip, taller where the wall is damp (contrast against the pale rock). */
function mossBands(d: Dress): void {
  const { cave } = d;
  const rnd = d.ctx.rng('grotto:mossband');
  const P: P3 = { x: 0, y: 0, z: 0 };
  for (const side of [-1, 1] as const) {
    let s = cave.s0 + 3 + rnd() * 10;
    while (s < cave.s1 - 12) {
      const len = 10 + rnd() * 22;
      const s1 = Math.min(cave.s1 - 2, s + len);
      const cols = Math.max(3, Math.round((s1 - s) / 4.5) + 1);
      const rows = 3;
      const pts = new Float32Array(rows * cols * 3);
      const seed = rnd() * 60;
      let sec0: Section | null = null;
      for (let c = 0; c < cols; c++) {
        const sec = cave.section(s + (c / (cols - 1)) * (s1 - s));
        if (!sec0) sec0 = sec;
        const edge = Math.pow(Math.sin((Math.PI * c) / (cols - 1)), 0.5);
        const hTop = (0.6 + 1.5 * fbm3(sec.s * 0.07 + seed, 1.7, seed, 2)) * (0.3 + 0.7 * edge);
        for (let r = 0; r < rows; r++) {
          const h = r === 0 ? -0.2 : (hTop * r) / (rows - 1);
          const uw = cave.wallU(sec, side, Math.max(0.05, h));
          cave.at(sec, side * (uw - 0.2 - 0.3 * (r / (rows - 1)) * edge), h, P);
          const q = (r * cols + c) * 3;
          pts[q] = P.x; pts[q + 1] = P.y; pts[q + 2] = P.z;
        }
      }
      const sec = sec0!;
      gridFacing(d.moss(sec.cx, sec.cz, sec.cy), rows, cols, pts, laneX(sec, side), 0.2, laneZ(sec, side));
      s = s1 + 14 + rnd() * 34;
    }
  }
}

// ───────────────────────────── glow: algae + caustics ─────────────────────────────

function glowDecals(d: Dress): void {
  const { cave, glow } = d;
  const rnd = d.ctx.rng('grotto:glow');
  const P: P3 = { x: 0, y: 0, z: 0 };
  // caustic light on the lower wall: one continuous strip per side and 60 m span (patchy by the shader)
  for (const side of [-1, 1] as const) {
    for (let s0 = cave.s0; s0 < cave.s1 - 2; s0 += 60) {
      const s1 = Math.min(cave.s1 - 1, s0 + 60);
      const cols = Math.max(2, Math.round((s1 - s0) / 6) + 1);
      const rows = 4;
      const pts = new Float32Array(rows * cols * 3);
      for (let c = 0; c < cols; c++) {
        const sec = cave.section(s0 + (c / (cols - 1)) * (s1 - s0));
        for (let r = 0; r < rows; r++) {
          const h = 0.2 + (r / (rows - 1)) * 8.5;
          const uw = cave.wallU(sec, side, h);
          cave.at(sec, side * (uw - 0.28), h, P);
          const q = (r * cols + c) * 3;
          pts[q] = P.x; pts[q + 1] = P.y; pts[q + 2] = P.z;
        }
      }
      glow.grid(rows, cols, pts, GLOW_WALL, '#8ff4ff', 1.0, (r, c) => [c * 6, r / (rows - 1)] as const);
    }
  }
  // bioluminescent veins at the waterline and climbing cracks
  const nV = Math.round(60 * d.density);
  for (let i = 0; i < nV; i++) {
    const side: Side = rnd() < 0.5 ? -1 : 1;
    const climb = rnd() < 0.35;
    const len = climb ? 2 + rnd() * 4 : 6 + rnd() * 16;
    const ss = cave.s0 + 4 + rnd() * (cave.s1 - cave.s0 - len - 8);
    const n = Math.max(4, Math.round(len / 1.6));
    const pts = new Float32Array(n * 3);
    const sides = new Float32Array(n * 3);
    const w = 0.06 + rnd() * 0.1;
    const seed = rnd() * 50;
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1);
      const sec = cave.section(climb ? ss : ss + t * len);
      const h = climb
        ? 0.2 + t * len + 0.15 * Math.sin(t * 9 + seed)
        : 0.22 + 0.25 * Math.sin(t * 7 + seed) + 0.2 * fbm3(seed + t * 3, 2, 1, 2);
      const uw = cave.wallU(sec, side, Math.max(0.1, h));
      cave.at(sec, side * (uw - 0.1), Math.max(0.1, h), P);
      pts[k * 3] = P.x; pts[k * 3 + 1] = P.y; pts[k * 3 + 2] = P.z;
      if (climb) { sides[k * 3] = sec.tx * w; sides[k * 3 + 1] = 0; sides[k * 3 + 2] = sec.tz * w; } else { sides[k * 3] = 0; sides[k * 3 + 1] = w; sides[k * 3 + 2] = 0; }
    }
    glow.ribbon(pts, sides, GLOW_VEIN, rnd() < 0.5 ? '#25f2cf' : '#2fd6ff', 2.4);
  }
  // algae pools lying on the water along the walls
  const nP = Math.round(26 * d.density);
  for (let i = 0; i < nP; i++) {
    const side: Side = rnd() < 0.5 ? -1 : 1;
    const ss = cave.s0 + 6 + rnd() * (cave.s1 - cave.s0 - 12);
    const sec = cave.section(ss);
    const uw = cave.wallU(sec, side, 0.5);
    cave.at(sec, side * (uw - 0.9 - rnd() * 0.8), 0.07, P);
    glow.disc(P.x, P.y, P.z, sec.tx, sec.tz, 1.6 + rnd() * 3.2, 0.6 + rnd() * 0.9, GLOW_POOL, rnd() < 0.5 ? '#23f0cc' : '#35cfff', 1.3);
  }
}

// ───────────────────────────── skylights ─────────────────────────────

function skylightDressing(d: Dress): void {
  const rnd = d.ctx.rng('grotto:skylights');
  const ctx = d.ctx;
  d.skylights.forEach((k, ki) => {
    // inside: moss collar on the rim, hanging fern clumps and vines (all above the lane clearance)
    const rimR = k.radius + 0.4;
    const nM = 6;
    for (let i = 0; i < nM; i++) {
      const a = (i / nM) * TAU + rnd() * 0.5;
      const x = k.x + Math.cos(a) * rimR;
      const z = k.z + Math.sin(a) * rimR;
      const m = d.moss(x, z, -1000);
      blob(m, x, k.yRoof - 0.1, z, 0.9 + rnd() * 0.8, 0.5 + rnd() * 0.3, 0.9 + rnd() * 0.8, rnd() * TAU, ki * 31 + i, d.sg(6), d.sg(3), 0.3);
    }
    const nF = Math.max(3, Math.round(4 * d.density));
    for (let i = 0; i < nF; i++) {
      const a = (i / nF) * TAU + rnd();
      const x = k.x + Math.cos(a) * (rimR + 0.3);
      const z = k.z + Math.sin(a) * (rimR + 0.3);
      fernClump(d.leaf(x, z), x, k.yRoof - 0.4, z, 5, 1.5 + rnd() * 1.1, i + ki, rnd, true);
    }
    const nV = Math.max(3, Math.round(6 * d.density));
    for (let i = 0; i < nV; i++) {
      const a = rnd() * TAU;
      const rr = rimR + rnd() * 0.6;
      const x = k.x + Math.cos(a) * rr;
      const z = k.z + Math.sin(a) * rr;
      vine(d.leaf(x, z), d.leaf(x, z), x, k.yRoof - 0.3, z, 3 + rnd() * 7, rnd, 0.9);
    }
    // outside: a ring of ferns, shrubs and a few leaning pines around the clifftop opening
    const topR = (k.mouth ?? k.radius * 2.4) + 1.5; // the funnel opens to `mouth` at the clifftop
    const nT = Math.max(4, Math.round(7 * d.density));
    for (let i = 0; i < nT; i++) {
      const a = (i / nT) * TAU + rnd() * 0.5;
      const rr = topR + rnd() * 4;
      const x = k.x + Math.cos(a) * rr;
      const z = k.z + Math.sin(a) * rr;
      const gy = ctx.ground.heightAt(x, z);
      if (gy < k.yTop - 10 || gy > k.yTop + 12) continue;
      if (i % 3 === 0 || i === 1) {
        pine(d.bark(x, z), d.leaf(x, z), x, gy - 0.3, z, 7 + rnd() * 5, 0.6 + rnd() * 0.8, a, ki * 7 + i, d.sg(7));
      } else {
        fernClump(d.leaf(x, z), x, gy, z, 5, 1.2 + rnd() * 0.8, i, rnd);
      }
    }
  });
}

// ───────────────────────────── entry ─────────────────────────────

/** Dress the whole cave. `avoid` lists wall zones other pieces own (the shrine). */
export const CAVE_PHASES = ['stalactites', 'piers', 'flowstone', 'terraces', 'strata', 'waterline', 'ledges', 'moss', 'glow', 'skylights'] as const;

export function dressCave(
  ctx: BuildContext, cave: CaveModel, glow: GlowBatch, avoid: ReadonlyArray<{ s: number; side: Side; r: number }>, K: GrottoKit,
  only?: ReadonlySet<string>,
): DressOut {
  const out: DressOut = { strands: [], ledges: [] };
  // every piece goes through the grotto's single kit anchor: the (x, z) the dressing passes only matter to the caller
  const lime = (_x: number, _z: number, wy: number): GeoBuilder => K.lime(wy);
  const moss = (_x: number, _z: number, wy: number): GeoBuilder => K.moss(wy);
  const leaf = (_x: number, _z: number): GeoBuilder => K.leaf();
  const bark = (_x: number, _z: number): GeoBuilder => K.bark();
  const d: Dress = {
    ctx, cave, glow, out, density: ctx.q.density, detail: ctx.q.detail,
    skylights: ctx.terrain.skylights.filter((k) => k.tunnel === cave.shell.index),
    sg: (n) => Math.max(4, Math.round(n * ctx.q.detail)),
    lime, moss, leaf, bark,
  };
  const on = (n: string): boolean => !only || only.has(n);
  if (on('stalactites')) stalactites(d);
  if (on('piers')) piers(d, avoid);
  if (on('flowstone')) flowstone(d, avoid);
  if (on('terraces')) terraces(d, avoid);
  if (on('strata')) strata(d);
  if (on('waterline')) waterline(d, avoid);
  if (on('ledges')) ledges(d, avoid);
  if (on('moss')) mossBands(d);
  if (on('glow')) glowDecals(d);
  if (on('skylights')) skylightDressing(d);
  return out;
}

