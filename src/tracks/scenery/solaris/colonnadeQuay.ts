/**
 * The marble quays of the Sunken Colonnade: a stepped stylobate embankment that lines the main channel on both banks
 * (three treads rising from the awash first step to the paved terrace), lofted along the banked S with crisp risers. The
 * quay stops 1.3 m outside the channel edge and never closer than 1.2 m to another channel (the Inner Temple Run), so it
 * is pure bank: everything standing on it is outside the racing water. Its colonnade rows (fluted Corinthian columns,
 * snapped, toppled), entablature runs, statues on plinths, braziers, herms, amphorae and rubble make the temple complex.
 */
import { createTrackSample } from '../../../core/types';
import {
  type ColState, drum, entablature, pedimentPiece, placeColumn,
} from './colonnadeColumns';
import { LF, type Shared, TAU, groundAt, noise2, rr } from './colonnadeKit';
import { amphora, brazier, fire, herm, plinth, rubble, statue, votive } from './colonnadeProps';
import * as THREE from 'three/webgpu';

export interface QuayStation {
  s: number;
  /** Channel centre line point and unit right / yaw of the main frame there. */
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  yaw: number;
  hw: number;
  /** Water height at this bank's channel edge. */
  we: number;
  /** Quay width available beyond the channel edge (m); 0 = no quay here. */
  dMax: number;
}

export interface Quay {
  side: 1 | -1;
  stations: QuayStation[];
}

const V = new THREE.Vector3();

/** Cross-section: distance beyond the channel edge and height relative to the water edge. */
const D_ROWS = [1.3, 1.3, 2.5, 2.5, 3.7, 3.7, 10.2, 11.3, 12.8];
const Y_ROWS = [-9, 0.1, 0.1, 0.6, 0.6, 1.1, 1.1, 0.5, -9];
export const QUAY_FLOOR = 1.1;
const D_FLOOR = 3.7;

export interface QuayShapeOpts {
  /** Branch the quay lines (0 = main channel, 1 = Inner Temple Run). */
  branch?: number;
  /** Widest the quay may get beyond the channel edge (default 12.8 m). */
  maxD?: number;
  /** Station spacing along the branch (m). */
  step?: number;
}

export function buildQuayShape(sh: Shared, side: 1 | -1, s0: number, s1: number, seed: number, opts: QuayShapeOpts = {}): Quay {
  const { ctx, out, field } = sh;
  const br = opts.branch ?? 0;
  const maxD = opts.maxD ?? D_ROWS[D_ROWS.length - 1]!;
  const step = Math.max(4.5, (opts.step ?? 5) / Math.max(0.5, sh.detail));
  const smp = createTrackSample();
  const stations: QuayStation[] = [];
  for (let s = s0; s <= s1 + 1e-6; s += step) {
    const f = ctx.frame(br, s, 0, 0);
    ctx.spline.sampleAt(br, s, 0, smp);
    const hw = smp.halfWidth;
    const we = smp.cy + side * hw * smp.bankTan;
    let dMax = 0;
    for (let d = 1.3; d <= maxD + 1e-6; d += 0.5) {
      const u = side * (hw + d);
      if (field.clearance(f.cx + f.rx * u, f.cz + f.rz * u) < 1.2) break;
      dMax = d;
    }
    stations.push({ s, cx: f.cx, cz: f.cz, rx: f.rx, rz: f.rz, yaw: f.yaw, hw, we, dMax: dMax < D_FLOOR + 0.8 ? 0 : dMax });
  }
  // ragged ends: taper the first / last stations
  const n = stations.length;
  for (let i = 0; i < n; i++) {
    const t = Math.min(i, n - 1 - i);
    if (t < 3) stations[i]!.dMax *= [0, 0.45, 0.75][t]!;
    if (stations[i]!.dMax < D_FLOOR + 0.3) stations[i]!.dMax = 0;
  }
  // loft each tread / riser strip as its own 2-row grid so the steps stay crisp
  const rows = D_ROWS.length;
  const pt = new Float32Array(n * rows * 3);
  const ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const st = stations[i]!;
    ok[i] = st.dMax > 0 ? 1 : 0;
    const dm = Math.max(st.dMax, D_FLOOR + 0.5);
    const k = (dm - D_FLOOR) / (D_ROWS[rows - 1]! - D_FLOOR);  // rows beyond the floor are squeezed into the available width
    for (let j = 0; j < rows; j++) {
      const dj = D_ROWS[j]!;
      const d = dj <= D_FLOOR ? dj : D_FLOOR + (dj - D_FLOOR) * Math.min(1, Math.max(0.12, k));
      const u = side * (st.hw + d);
      const x = st.cx + st.rx * u;
      const z = st.cz + st.rz * u;
      let y = st.we + Y_ROWS[j]!;
      if (j === 0 || j === rows - 1) y = Math.min(groundAt(ctx, x, z, st.we - 9) - 1.0, st.we + 0.1 - 0.5);
      else if (j === 6) y += (noise2(x, z, seed, 0.15, 2) - 0.5) * 0.12;
      const o = (i * rows + j) * 3;
      pt[o] = x; pt[o + 1] = y; pt[o + 2] = z;
    }
  }
  const flip = side > 0;
  const strip = (j0: number, mat: 'marble' | 'sand' | 'limestone'): void => {
    for (let i = 0; i < n - 1; i++) {
      if (!ok[i] || !ok[i + 1]) continue;
      const st = stations[i]!;
      const g = out.terr(mat, st.we);
      const p = new Float32Array(2 * 2 * 3);
      // grid rows run along the track (s), columns across (j0, j0+1); front face = col x row
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) {
          const o = ((i + a) * rows + j0 + b) * 3;
          const dst = (a * 2 + b) * 3;
          p[dst] = pt[o]!; p[dst + 1] = pt[o + 1]!; p[dst + 2] = pt[o + 2]!;
        }
      }
      // rows = along-track pair (i, i + 1), columns = cross pair (j0, j0 + 1): col dir = outward, row dir = forward
      g.grid(2, 2, p, { flip: !flip });
    }
  };
  for (let j = 0; j < 6; j++) strip(j, 'marble');
  strip(6, 'marble');
  strip(7, 'limestone');
  return { side, stations };
}

// ───────────────────────────── the colonnade on the quay ─────────────────────────────

export interface QuayDecorOpts {
  /** Column spacing along the quay (m). */
  spacing: number;
  R: number;
  H: number;
  seed: number;
}

export function buildQuayDecor(sh: Shared, quay: Quay, o: QuayDecorOpts): void {
  const { ctx, out, field } = sh;
  const rnd = ctx.rng(`colonnade:quay:${o.seed}`);
  const side = quay.side;
  const sts = quay.stations;
  if (sts.length < 3) return;
  const sBeg = sts[0]!.s;
  const sEnd = sts[sts.length - 1]!.s;
  const at = (s: number): QuayStation => sts[Math.min(sts.length - 1, Math.max(0, Math.round((s - sBeg) / ((sEnd - sBeg) / (sts.length - 1)))))]!;
  const framed = (st: QuayStation): LF => new LF(st.cx, 0, st.cz, st.yaw);
  const states: ColState[] = [];
  const spacing = o.spacing * (1 + 2 * (1 - sh.density));
  const nCol = Math.floor((sEnd - sBeg) / spacing);
  const colS: number[] = [];
  const dCol = 7.4;
  for (let i = 0; i < nCol; i++) {
    const s = sBeg + (i + 0.5) * spacing + (rnd() - 0.5) * 0.8;
    const st = at(s);
    colS.push(s);
    if (st.dMax < dCol + 1.6) { states.push('gap'); continue; }
    const wx = st.cx + st.rx * side * (st.hw + dCol);
    const wz = st.cz + st.rz * side * (st.hw + dCol);
    if (!sh.occ.free(wx, wz, o.R + 1.0)) { states.push('gap'); continue; }
    const r = rnd();
    const state: ColState = r < 0.3 ? 'full' : r < 0.46 ? 'broken' : r < 0.7 ? 'stump' : r < 0.8 ? 'fallen' : 'gap';
    states.push(state);
    const F = framed(st);
    const okAt = (lx: number, lz: number): boolean => {
      const d = Math.abs(lx) - st.hw;
      if (d < D_FLOOR + 0.8 || d > st.dMax - 0.6) return false;
      F.point(lx, 0, lz, V);
      return field.clearance(V.x, V.z) > 2.0 && sh.occ.free(V.x, V.z, 1.0);
    };
    const yF = st.we + QUAY_FLOOR;
    placeColumn(sh, F, side * (st.hw + dCol), 0, yF, state, o.R, o.H, rnd, o.seed * 31 + i, (rnd() < 0.5 ? 0 : Math.PI) + (rnd() - 0.5) * 0.4, okAt);
  }
  // entablature spanning two neighbouring standing columns
  for (let i = 0; i + 1 < colS.length; i++) {
    if (states[i] !== 'full' || states[i + 1] !== 'full') continue;
    const st = at((colS[i]! + colS[i + 1]!) / 2);
    const F = framed(st);
    const len = Math.hypot(
      (colS[i + 1]! - colS[i]!), 0.0001,
    ) - o.R * 1.2;
    entablature(out, F.child(side * (st.hw + dCol), st.we + QUAY_FLOOR + o.H + 0.35, 0, Math.PI / 2), Math.max(3, len), 0.95, sh.detail);
  }
  // statues on plinths, herms, braziers, amphorae, drums, rubble and fallen pediment pieces
  // the quay breaks off raggedly: fallen blocks at both ends
  for (const st of [sts.find((q) => q.dMax > 0), [...sts].reverse().find((q) => q.dMax > 0)]) {
    if (!st) continue;
    const F = framed(st).child(side * (st.hw + 6.5), st.we + QUAY_FLOOR, 0, rnd() * TAU);
    rubble(out, F, rnd, 3.2, Math.round(7 * sh.density) + 2, 'marble');
  }
  const nStat = Math.max(1, Math.round((sEnd - sBeg) / 120));
  const kinds = ['robed', 'warrior', 'victory', 'broken'] as const;
  for (let i = 0; i < nStat; i++) {
    const st = at(sBeg + ((i + 0.5) / nStat) * (sEnd - sBeg));
    if (st.dMax < 9.2) continue;
    const wx = st.cx + st.rx * side * (st.hw + 9.2);
    const wz = st.cz + st.rz * side * (st.hw + 9.2);
    if (!sh.occ.free(wx, wz, 1.6)) continue;
    const F = framed(st).child(side * (st.hw + 9.2), st.we + QUAY_FLOOR, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2);
    plinth(out, F, 1.7, 1.7);
    statue(out, F.child(0, 1.7, 0), 4.2 + rnd(), kinds[(i + (side > 0 ? 1 : 0)) % 4]!, rnd, sh.detail);
  }
  const nBr = Math.max(2, Math.round((sEnd - sBeg) / 110));
  for (let i = 0; i < nBr; i++) {
    const st = at(sBeg + ((i + 0.25) / nBr) * (sEnd - sBeg));
    if (st.dMax < 6) continue;
    const dB = 5.2;
    const wx = st.cx + st.rx * side * (st.hw + dB);
    const wz = st.cz + st.rz * side * (st.hw + dB);
    if (!sh.occ.free(wx, wz, 1.2)) continue;
    const F = framed(st).child(side * (st.hw + dB), st.we + QUAY_FLOOR, 0);
    brazier(out, F, { scale: 1.2, glow: 4.2 }, sh.detail);
    if (i % 2 === 0 || nBr < 3) fire(sh, wx, st.we + QUAY_FLOOR + 1.2 * 1.1, wz, 1.25, true, i * 2.3 + side);
  }
  const nMisc = Math.round(((sEnd - sBeg) / 70) * sh.density);
  for (let i = 0; i < nMisc; i++) {
    const st = at(rr(rnd, sBeg + 4, sEnd - 4));
    if (st.dMax < 7) continue;
    const dd = rr(rnd, D_FLOOR + 1.4, Math.min(st.dMax - 0.8, 9.5));
    const wx = st.cx + st.rx * side * (st.hw + dd);
    const wz = st.cz + st.rz * side * (st.hw + dd);
    if (!sh.occ.free(wx, wz, 1.2)) continue;
    const F = framed(st).child(side * (st.hw + dd), st.we + QUAY_FLOOR, rr(rnd, -2, 2), rnd() * TAU);
    const k = rnd();
    if (k < 0.26) rubble(out, F, rnd, rr(rnd, 1.6, 3), Math.round(7 * sh.density) + 2, rnd() < 0.5 ? 'marble' : 'limestone');
    else if (k < 0.5) drum(out, F.child(0, rr(rnd, 0.1, 0.4), 0, 0, (rnd() - 0.5) * 0.3, rnd() < 0.6 ? Math.PI / 2 : 0), rr(rnd, 0.9, 1.4), rr(rnd, 1.1, 2.0), o.seed + i, sh.detail, rnd() < 0.3 ? 'limestone' : 'marble');
    else if (k < 0.66) {
      for (let a = 0; a < 3; a++) amphora(out, F.child(a * 0.55, 0.22, (a % 2) * 0.45, rnd() * 3, a === 1 ? 0 : Math.PI / 2 + (rnd() - 0.5), (rnd() - 0.5) * 0.4), sh.detail);
    } else if (k < 0.74) herm(out, F, 2.4 + rnd() * 0.5, sh.detail);
    else if (k < 0.82) entablature(out, F.child(0, 0, 0), rr(rnd, 4, 6.5), 0.85, sh.detail);
    else if (k < 0.88) pedimentPiece(out, F, rr(rnd, 6, 9), 0.9);
    else if (k < 0.94) { if (!sh.lite) votive(out, F, rnd, sh.detail); }
    else rubble(out, F, rnd, 1.6, Math.round(5 * sh.density) + 2);
  }
}
