/**
 * Azure Sea-Arches: organic stratified limestone. Everything is a lofted `grid` (superellipse tube sections swept along
 * a path) displaced by bedding-plane strata, fbm / ridged noise and a wave-cut notch at the waterline:
 *   - buildStack  : sea stacks, needles, headlands, pier masses (tube along a leaning vertical path, domed top)
 *   - buildArch   : a natural arch = legs + a superelliptic span swept as ONE tube (soffit, overhangs, flared piers)
 *   - buildTube   : any custom swept mass (cantilever shelves, keystones)
 *   - buildBlob   : fallen boulders
 * Surfaces also emit "spots" (ledge tops, undersides, crowns, waterline feet) so pines, hanging gardens, vines and
 * boulders can be attached exactly where the rock is.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3, ridged3 } from '../kit/noise';
import { hash1, type SeaState, type Sec, TAU, clampN, lerp, sstep } from './seaArchesCommon';
import { SEA_AX, SEA_AZ } from './seaArchesTrees';
import { P, paintAt } from './worldPaint';

export type { Sec } from './seaArchesCommon';

const PO = { x: 0, z: 0 };
const sgp = (v: number, p: number): number => (v < 0 ? -1 : 1) * Math.pow(Math.abs(v), p);

// ───────────────────────────── bedding planes ─────────────────────────────

const SF = { rec: 0, f: 0 };

/** Bed thickness varies (0.6x-1.4x): a smooth monotone warp of the height axis. */
const bedWarp = (y: number, seed: number, bedH: number): number => 0.42 * bedH * Math.sin((y / bedH) * 0.9 + seed * 1.9);

/** Recess (0..1) computed by the last `strata()` call. */
export const strataRecess = (): number => SF.rec;

/** Bedding: resistant beds protrude, soft beds recess. Writes SF.rec (0..1 recess) and SF.f (position in the bed). */
export function strata(x: number, y: number, z: number, seed: number, bedH: number, aligned = false): void {
  const warp = (fbm3(x * 0.03 + seed, 3.7, z * 0.03 - seed, 3) - 0.5) * (aligned ? 0.12 : 3.4) * bedH;
  const dip = aligned ? 0 : Math.sin(seed * 2.1) * 0.07 * x + Math.cos(seed * 1.3) * 0.07 * z; // gentle bedding dip
  const Yp = y + bedWarp(y, seed, bedH);
  const L = (Yp + warp + dip) / bedH;
  const bed = Math.floor(L);
  const f = L - bed;
  const hard = 0.4 + 0.6 * hash1(bed * 13 + Math.floor(seed * 7));
  SF.f = f;
  const mod = 0.2 + 1.6 * sstep(0.3, 0.68, fbm3(x * 0.05 + seed * 3, y * 0.025, z * 0.05, 2));
  SF.rec = sstep(0.5, 0.58, f) * (1 - sstep(0.88, 1.0, f)) * hard * mod;
}

/** Row heights that resolve the bedding ledges: a few rows per bed, aligned to the recess transitions. */
export function bedRows(yLo: number, yHi: number, bedH: number, detail: number, seed: number): number[] {
  const fr = detail >= 0.85 ? [0.12, 0.49, 0.6, 0.9] : [0.15, 0.5, 0.62];
  const out: number[] = [];
  for (let b = Math.floor(yLo / bedH) - 1; b <= Math.ceil(yHi / bedH) + 1; b++) {
    for (const f of fr) {
      const Yp = (b + f) * bedH;
      let y = Yp;
      for (let k = 0; k < 4; k++) y = Yp - bedWarp(y, seed, bedH);
      if (y > yLo + 0.3 && y < yHi - 0.3) out.push(y);
    }
  }
  return out.sort((a, c) => a - c);
}

export interface TubeOpts {
  cols: number;
  /** Superellipse exponent of the cross-section (2 = ellipse, 3+ = boxy). */
  exp?: number;
  seed: number;
  /** Bedding recess depth (m). */
  strataAmp?: number;
  /** Bed thickness (m). */
  strataH?: number;
  /** fbm roughness amplitude (m) and frequency (1/m). */
  rough?: number;
  roughFreq?: number;
  /** Depth (m) of the wave-cut notch at the waterline. */
  notch?: number;
  rng?: () => number;
  /** Scatter probability scale (default 1). */
  spotRate?: number;
  /** Below this height (m) vertices are pushed out of the racing channel (+1.5 m margin). 0 = off. */
  clampLaneBelow?: number;
  /** Per-angle lobes: fraction of the section radius displaced by low-frequency noise (irregular, non-circular outlines). */
  angRough?: number;
}

function emitClosed(
  b: GeoBuilder, pts: Float32Array, rows: number, cols1: number, ref: (row: number) => [number, number, number],
  skipQuad?: (row: number, col: number) => boolean,
): void {
  const i = Math.max(1, Math.min(rows - 2, rows >> 1));
  const P = (r: number, c: number, k: number): number => pts[(r * cols1 + c) * 3 + k]!;
  const c = [P(i, 1, 0) - P(i, 0, 0), P(i, 1, 1) - P(i, 0, 1), P(i, 1, 2) - P(i, 0, 2)];
  const r = [P(i + 1, 0, 0) - P(i - 1, 0, 0), P(i + 1, 0, 1) - P(i - 1, 0, 1), P(i + 1, 0, 2) - P(i - 1, 0, 2)];
  const cr = [c[1]! * r[2]! - c[2]! * r[1]!, c[2]! * r[0]! - c[0]! * r[2]!, c[0]! * r[1]! - c[1]! * r[0]!];
  const cen = ref(i);
  const v = [P(i, 0, 0) - cen[0], P(i, 0, 1) - cen[1], P(i, 0, 2) - cen[2]];
  const flip = cr[0]! * v[0]! + cr[1]! * v[1]! + cr[2]! * v[2]! < 0;
  b.grid(rows, cols1, pts, { closeCols: true, flip, ...(skipQuad ? { skipQuad } : {}) });
}

/** Sweep superellipse sections (world space, unit axes) into a displaced closed tube. */
export function buildTube(st: SeaState, b: GeoBuilder, secs: readonly Sec[], o: TubeOpts): void {
  const rows = secs.length;
  const cols = o.cols;
  const cols1 = cols + 1;
  const e = o.exp ?? 2.7;
  const pw = 2 / e;
  const pts = new Float32Array(rows * cols1 * 3);
  const rate = o.spotRate ?? 1;
  const rng = o.rng;
  const sp = st.spots;
  const bedH = o.strataH ?? 6.4;
  const rf = o.roughFreq ?? 0.035;
  for (let i = 0; i < rows; i++) {
    const s = secs[i]!;
    const rn = Math.max(0.01, s.rn);
    const ra = Math.max(0.01, s.ra);
    for (let j = 0; j < cols1; j++) {
      const phi = (j / cols) * TAU;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const px = sgp(c, pw);
      const py = sgp(sn, pw);
      // gradient of the superellipse = outward direction
      const gx = Math.sign(px) * Math.pow(Math.abs(px), e - 1) / rn;
      const gy = Math.sign(py) * Math.pow(Math.abs(py), e - 1) / ra;
      let ox = s.nx * gx + s.ax * gy;
      let oy = s.ny * gx + s.ay * gy;
      let oz = s.nz * gx + s.az * gy;
      let ol = Math.hypot(ox, oy, oz);
      if (ol < 1e-6 || s.rn < 0.05) { ox = 0; oy = 1; oz = 0; ol = 1; }
      ox /= ol; oy /= ol; oz /= ol;
      let x = s.cx + s.nx * rn * px + s.ax * ra * py;
      let y = s.cy + s.ny * rn * px + s.ay * ra * py;
      let z = s.cz + s.nz * rn * px + s.az * ra * py;
      let fLedge = 0;
      if (o.strataAmp) {
        strata(x, y, z, o.seed, bedH, true);
        fLedge = SF.f;
        const d = -o.strataAmp * SF.rec;
        x += ox * d; z += oz * d;
      }
      if (o.strataAmp) {
        // vertical joints: long, shallow fractures running down the faces
        const jn = ridged3(x * 0.16 + o.seed, y * 0.012, z * 0.16 - o.seed, 2) - 0.5;
        const d = jn * o.strataAmp * 0.9;
        x += ox * d; z += oz * d;
      }
      if (o.notch) {
        const t = (y - 1.0) / 1.7;
        const d = -o.notch * Math.exp(-t * t);
        x += ox * d; z += oz * d;
      }
      if (o.angRough) {
        const lobe = (fbm3(c * 1.25 + o.seed, y * 0.018 + o.seed * 0.3, sn * 1.25 - o.seed, 2) - 0.5) * 2;
        const d = o.angRough * Math.min(rn, ra) * lobe * (rn < 0.5 ? 0 : 1);
        x += ox * d; z += oz * d;
      }
      if (o.rough) {
        const n1 = (fbm3(x * rf + o.seed, y * rf * 0.8, z * rf, 3) - 0.5) * 2;
        const cr = ridged3(x * rf * 2.3 + o.seed * 1.7, y * rf * 1.6, z * rf * 2.3, 2) - 0.5;
        const d = o.rough * (n1 + 0.45 * cr) * (s.rn < 0.5 ? 0 : 1);
        x += ox * d; y += oy * d * 0.6; z += oz * d;
      }
      if (o.clampLaneBelow && y < o.clampLaneBelow && st.lane.pushOut(x, z, 1.5, PO)) { x = PO.x; z = PO.z; }
      if (st.cave.pushOut(x, y, z, PO)) { x = PO.x; z = PO.z; }
      const k = (i * cols1 + j) * 3;
      pts[k] = x; pts[k + 1] = y; pts[k + 2] = z;

      if (rng && j < cols && rn > 2) {
        const hy = Math.abs(oy);
        if (hy < 0.5 && o.strataAmp && fLedge > 0.46 && fLedge < 0.6 && rng() < 0.2 * rate) {
          sp.ledges.push({ x: x - ox * 0.5, y, z: z - oz * 0.5, nx: ox, ny: oy, nz: oz });
        } else if (oy < -0.55 && rng() < 0.1 * rate) {
          sp.unders.push({ x, y, z, nx: ox, ny: oy, nz: oz });
        } else if (oy > 0.72 && rng() < 0.14 * rate) {
          sp.tops.push({ x, y: y - 0.2, z, nx: ox, ny: oy, nz: oz });
        } else if (y > -1.0 && y < 1.4 && hy < 0.6 && rng() < 0.22 * rate) {
          sp.feet.push({ x, y: Math.max(0.05, y), z, nx: ox, ny: oy, nz: oz });
        }
      }
    }
  }
  emitClosed(b, pts, rows, cols1, (r) => [secs[r]!.cx, secs[r]!.cy, secs[r]!.cz], (r, c) => st.cave.cutsQuad(pts, cols1, r, c));
}

// ───────────────────────────── stacks ─────────────────────────────

export interface StackSpec {
  x: number; z: number;
  yBase: number; yTop: number;
  /** Radius at the waterline / base and just under the dome. */
  r: number;
  rTop?: number;
  /** Depth / width of the elliptical footprint. */
  ratio?: number;
  yaw?: number;
  /** Horizontal drift of the axis over the full height (lean). */
  leanX?: number; leanZ?: number;
  /** Extra mid-height swelling as a fraction of r. */
  bulge?: number;
  /** Extra radius at the very base (talus skirt) as a fraction of r. */
  flare?: number;
  dome?: number;
  seed: number;
  strataAmp?: number; strataH?: number; rough?: number; notch?: number; exp?: number;
  /** Fewer rows / columns (pier shoulders, filler masses). */
  coarse?: boolean;
  /**
   * Silhouette: 'tower' (default, swollen mid), 'spire' (needle that tapers to a point), 'mesa' (flat-topped block with
   * sheer boxy faces), 'fin' (thin blade), 'bell' (flared foot, slender neck, bulbous cap).
   */
  style?: 'tower' | 'spire' | 'mesa' | 'fin' | 'bell';
  /** Sideways bend of the axis (fraction of r). */
  bend?: number;
  /** Skin the mass with the course's fissured crag paint (vertical rain gullies, scrub on the ledges) instead of terrain limestone. */
  crag?: boolean;
}

export function buildStack(st: SeaState, sp: StackSpec, rng: () => number): void {
  const q = st.ctx.q;
  const cols = Math.max(8, Math.round(clampN(6 + sp.r * 0.85, 9, sp.coarse ? 12 : 18) * q.detail));
  const yb = Math.max(sp.yBase, -36);
  const yTop = sp.yTop;
  const bedH = sp.strataH ?? (sp.coarse ? 10 : 8);
  const ys: number[] = [yb];
  if (yb < -8) ys.push(-8);
  for (const w of sp.coarse ? [-1.2, 0.3, 1.8, 3.6] : [-2, -0.6, 0.4, 1.5, 3, 5]) if (w > yb + 0.4 && w < yTop - 4) ys.push(w);
  for (const y of bedRows(Math.max(6.5, yb), yTop - 2, bedH, q.detail, sp.seed)) if (y > ys[ys.length - 1]! + 0.6) ys.push(y);
  ys.push(yTop);
  const yaw = sp.yaw ?? 0;
  const nxv = Math.cos(yaw); const nzv = -Math.sin(yaw);
  const axv = Math.sin(yaw); const azv = Math.cos(yaw);
  const style = sp.style ?? 'tower';
  const ratio = sp.ratio ?? (style === 'fin' ? 0.42 : 1);
  const rTop = sp.rTop ?? sp.r * (style === 'spire' ? 0.1 : style === 'mesa' ? 0.9 : style === 'fin' ? 0.55 : style === 'bell' ? 0.8 : 0.6);
  const bulge = sp.bulge ?? (style === 'tower' ? 0.12 : 0.03);
  const flare = sp.flare ?? (style === 'bell' ? 0.7 : 0);
  const dome = sp.dome ?? (style === 'spire' ? Math.max(3, sp.r * 0.9) : style === 'mesa' ? 1.2 : Math.max(2, rTop * 0.5));
  const bend = (sp.bend ?? (style === 'spire' ? 0.5 : 0.3)) * sp.r;
  const secs: Sec[] = [];
  const span = yTop - yb || 1;
  const sec = (y: number, r: number, t: number): Sec => {
    const bx = (fbm3(sp.seed * 1.7, t * 2.1, 0.4, 2) - 0.5) * 2 * bend * Math.sin(Math.PI * Math.min(1, t * 1.15));
    const bz = (fbm3(sp.seed * 2.9, t * 2.1, 5.2, 2) - 0.5) * 2 * bend * Math.sin(Math.PI * Math.min(1, t * 1.15));
    return {
      cx: sp.x + (sp.leanX ?? 0) * t + bx, cy: y, cz: sp.z + (sp.leanZ ?? 0) * t + bz,
      nx: nxv, ny: 0, nz: nzv, ax: axv, ay: 0, az: azv, rn: r, ra: r * ratio,
    };
  };
  for (const y of ys) {
    const t = clampN((y - yb) / span, 0, 1);
    const wob = 1 + 0.05 * Math.sin(y * 0.21 + sp.seed) + 0.03 * Math.sin(y * 0.47 + sp.seed * 2.3);
    let r: number;
    if (style === 'spire') r = sp.r * Math.pow(1 - t, 0.9) * 0.95 + rTop * (1 - Math.pow(1 - t, 0.9)) * 0.3 + sp.r * 0.04;
    else if (style === 'mesa') r = lerp(sp.r, rTop, Math.pow(t, 2.4)) + sp.r * 0.05 * Math.sin(Math.PI * t * 3);
    else if (style === 'bell') r = lerp(sp.r * 0.62, rTop, sstep(0.4, 1, t)) + sp.r * 0.14 * Math.sin(Math.PI * clampN((t - 0.45) / 0.55, 0, 1));
    else r = lerp(sp.r, rTop, Math.pow(t, 0.85)) + sp.r * bulge * Math.sin(Math.PI * Math.pow(t, 0.7));
    r *= wob;
    if (flare > 0) r += sp.r * flare * sstep(0.22, 0, t);
    secs.push(sec(y, r, t));
  }
  const rl = secs[secs.length - 1]!.rn;
  for (let k = 1; k <= 4; k++) {
    const a = (k / 4) * Math.PI * 0.5;
    secs.push(sec(yTop + dome * Math.sin(a), rl * Math.cos(a), 1));
  }
  st.occupied.push({ x: sp.x, z: sp.z, r: Math.max(sp.r, sp.r * (sp.ratio ?? 1)) * 1.15 + 3 });
  const b = sp.crag ? paintAt(st.ctx, P.crag, SEA_AX, SEA_AZ) : st.rock(sp.x, sp.z);
  buildTube(st, b, secs, {
    cols, exp: sp.exp ?? (style === 'mesa' ? 4.2 : style === 'fin' ? 3.6 : style === 'spire' ? 2.6 : 3.2), seed: sp.seed,
    strataAmp: sp.strataAmp ?? (style === 'spire' ? 0.6 : sp.coarse ? 1.15 : 1.5), strataH: bedH, rough: sp.rough ?? 2.0, angRough: style === 'tower' || style === 'bell' ? 0.2 : 0.12,
    notch: sp.notch ?? (yb < 0 ? 3.4 : 0), rng, spotRate: 1, clampLaneBelow: 30,
  });
}

// ───────────────────────────── arches ─────────────────────────────

export interface ArchSpec {
  /** World position of the span centre (on the axis, between the piers). */
  cx: number; cz: number;
  /** Unit direction of travel through the opening. */
  dirX: number; dirZ: number;
  /** Clear width between the inner pier faces at the base. */
  span: number;
  pierW: number; pierD: number;
  crownT: number; crownD: number;
  /** Absolute y of the soffit apex and of the start of the curve. */
  soffitY: number; springY: number;
  /** Absolute y where each leg ends (below ground / seabed). */
  baseL: number; baseR: number;
  /** Extra outward shift of each leg centre-line (embeds the pier in a cliff). */
  shiftL?: number; shiftR?: number;
  skew?: number;
  /** Arch curve exponent (2 = ellipse, 4 = Azure-Window boxy) and cross-section exponent. */
  exp?: number; secExp?: number;
  seed: number;
  strataAmp?: number; strataH?: number; rough?: number; notch?: number;
}

export function buildArch(st: SeaState, a: ArchSpec, rng: () => number): void {
  const q = st.ctx.q;
  const cols = Math.max(9, Math.round(16 * q.detail));
  const ex = -a.dirZ; const ez = a.dirX; // right of travel
  const p = a.exp ?? 3.2;
  const Ac = a.span / 2 + a.pierW / 2;
  const Yc = a.soffitY + a.crownT / 2;
  const nArc = Math.max(16, Math.round(32 * q.detail));
  const secs: Sec[] = [];
  const push = (X: number, Y: number, Tx: number, Ty: number, rn: number, ra: number): void => {
    const tl = Math.hypot(Tx, Ty) || 1;
    const Nx = -Ty / tl; const Ny = Tx / tl;
    secs.push({
      cx: a.cx + ex * X, cy: Y, cz: a.cz + ez * X,
      nx: ex * Nx, ny: Ny, nz: ez * Nx, ax: a.dirX, ay: 0, az: a.dirZ, rn, ra,
    });
  };
  const wobble = (Y: number, k: number): number => 1 + 0.24 * (fbm3(Y * 0.03 + a.seed, k, a.seed, 3) - 0.5) * 2;
  const legRows = (yLow: number, side: -1 | 1): number[] => {
    const out: number[] = [];
    const yl = Math.max(yLow, -36);
    out.push(yl);
    if (yl < -8) out.push(-8);
    for (const w of [-1.8, -0.4, 0.5, 1.8, 3.8]) if (w > yl + 0.4 && w < a.springY - 4) out.push(w);
    for (const y of bedRows(Math.max(6.5, yl), a.springY - 3, a.strataH ?? 8, q.detail, a.seed)) if (y > out[out.length - 1]! + 0.6) out.push(y);
    return side < 0 ? out : out.reverse();
  };
  const legSec = (y: number, side: -1 | 1): void => {
    const sh = side < 0 ? a.shiftL ?? 0 : a.shiftR ?? 0;
    const flare = 1 + 0.38 * sstep(14, -4, y);
    const X = side * (Ac + sh) + 2.4 * (fbm3(y * 0.05 + a.seed, side, 1.7, 2) - 0.5) * 2;
    push(X, y, 0, side < 0 ? 1 : -1, (a.pierW / 2) * flare * wobble(y, side), (a.pierD / 2) * flare * wobble(y, side + 5));
  };
  for (const y of legRows(a.baseL, -1)) legSec(y, -1);
  for (let k = 0; k <= nArc; k++) {
    const al = (k / nArc) * Math.PI;
    const c = Math.cos(al); const s = Math.sin(al);
    const X = -Ac * sgp(c, 2 / p) + (a.skew ?? 0) * s * s;
    const Y = a.springY + (Yc - a.springY) * Math.pow(s, 2 / p) + 2.5 * (fbm3(k * 0.17 + a.seed, 4.1, a.seed, 2) - 0.5) * 2 * s;
    // tangent by the analytic derivative of the superellipse
    const dX = Ac * (2 / p) * Math.pow(Math.max(Math.abs(c), 1e-3), 2 / p - 1) * s;
    const dY = (Yc - a.springY) * (2 / p) * Math.pow(Math.max(s, 1e-3), 2 / p - 1) * c;
    const w = Math.pow(Math.abs(c), 1.8);
    const wb = wobble(k * 3, 9);
    push(X, Y, dX, dY, lerp(a.crownT / 2, a.pierW / 2, w) * wb, lerp(a.crownD / 2, a.pierD / 2, w) * wobble(k * 3, 11));
  }
  for (const y of legRows(a.baseR, 1)) legSec(y, 1);
  for (const side of [-1, 1] as const) {
    const X = side * (Ac + (side < 0 ? a.shiftL ?? 0 : a.shiftR ?? 0));
    st.occupied.push({ x: a.cx + ex * X, z: a.cz + ez * X, r: Math.max(a.pierW, a.pierD) * 0.78 });
  }
  const b = st.rock(a.cx, a.cz);
  buildTube(st, b, secs, {
    cols, exp: a.secExp ?? 3.6, seed: a.seed, strataAmp: a.strataAmp ?? 2.0, strataH: a.strataH ?? 8, rough: a.rough ?? 3.0,
    notch: a.notch ?? 3.6, rng, spotRate: 1.2, clampLaneBelow: 30,
  });
}

// ───────────────────────────── boulders ─────────────────────────────

/** A displaced sphere (fallen boulder). The lower third is meant to be buried. */
export function buildBlob(
  b: GeoBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, yaw: number, seed: number,
  seg: number, rings: number, rough = 0.28,
): void {
  const cols1 = seg + 1;
  const pts = new Float32Array((rings + 1) * cols1 * 3);
  const cy = Math.cos(yaw); const sy = Math.sin(yaw);
  for (let j = 0; j <= rings; j++) {
    const phi = (j / rings) * Math.PI;
    const sp = Math.sin(phi); const cp = Math.cos(phi);
    for (let i = 0; i < cols1; i++) {
      const th = (i / seg) * TAU;
      const dx = sp * Math.cos(th); const dy = cp; const dz = sp * Math.sin(th);
      const n = 1 + rough * (fbm3(dx * 1.7 + seed, dy * 1.7, dz * 1.7 + seed * 0.7, 2) - 0.5) * 2
        + rough * 0.5 * (ridged3(dx * 3.1 + seed, dy * 3.1, dz * 3.1, 2) - 0.5);
      const lx = dx * rx * n; const ly = dy * ry * n * (dy < 0 ? 0.7 : 1); const lz = dz * rz * n;
      const k = (j * cols1 + i) * 3;
      pts[k] = x + lx * cy + lz * sy;
      pts[k + 1] = y + ly;
      pts[k + 2] = z - lx * sy + lz * cy;
    }
  }
  emitClosed(b, pts, rings + 1, cols1, () => [x, y, z]);
}

/** Boulders on a ring of waterline / foot spots around (x, z); returns how many were placed. */
export function scatterBoulders(
  st: SeaState, spots: readonly { x: number; y: number; z: number; nx: number; nz: number }[], count: number,
  rMin: number, rMax: number, rng: () => number, seedBase: number,
): number {
  if (spots.length === 0) return 0;
  const q = st.ctx.q;
  const seg = Math.max(5, Math.round(8 * q.detail));
  const rings = Math.max(3, Math.round(5 * q.detail));
  let n = 0;
  for (let k = 0; k < count; k++) {
    const sp = spots[Math.floor(rng() * spots.length)]!;
    const r = lerp(rMin, rMax, Math.pow(rng(), 1.8));
    const out = 0.3 + rng() * r * 0.9;
    const hl = Math.hypot(sp.nx, sp.nz) || 1;
    const x = sp.x + (sp.nx / hl) * out;
    const z = sp.z + (sp.nz / hl) * out;
    if (st.cave.inside(x, sp.y, z, r)) continue;
    if (st.lane.clearance(x, z) < r * 1.9 + 0.5) continue; // a boulder's footprint (up to 1.4 r, rough) never reaches the channel
    const b = st.rock(x, z);
    buildBlob(b, x, Math.max(sp.y, 0) - r * 0.28, z, r * (0.9 + rng() * 0.5), r * (0.65 + rng() * 0.35), r * (0.9 + rng() * 0.5), rng() * TAU, seedBase + k, seg, rings);
    n++;
  }
  return n;
}
