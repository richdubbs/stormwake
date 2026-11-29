/**
 * Cross-section stations along every branch: the rows of every terrain ribbon. Built once per branch from
 * TrackSpline.sampleAt at a quality-dependent spacing, with extra stations exactly at tunnel ends and any
 * extra breakpoints (style skip ranges) so ribbons begin/end precisely there.
 */
import { createTrackSample } from '../../../core/types';
import type { TrackLayout, WallKind } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';

export interface Station {
  s: number;
  mainS: number;
  cx: number; cy: number; cz: number;
  tx: number; ty: number; tz: number;
  rx: number; rz: number;
  hw: number;
  bankTan: number;
  depth: number;
  slope: number;
  wall: WallKind;
  /** Signed horizontal curvature (1/m); positive = turning right. */
  kappa: number;
  /** Index into layout.tunnels when this station lies inside a tunnel range (inclusive of both ends), else -1. */
  tunnel: number;
  /** Distance (m, along s) to the nearest row whose wall kind is 'hard' / is not 'open' (0 on such rows). */
  hardDist: number;
  nonOpenDist: number;
}

export interface BranchStations {
  branch: number;
  closed: boolean;
  length: number;
  rows: Station[];
}

/** Water elevation at lateral offset u (clamped to the channel), banking included. */
export function waterAt(st: Station, u: number): number {
  const c = u < -st.hw ? -st.hw : u > st.hw ? st.hw : u;
  return st.cy + c * st.bankTan;
}

export function buildStations(
  spline: TrackSpline, layout: TrackLayout, branch: number, step: number, breaks: readonly number[] = [],
): BranchStations {
  const info = spline.branchInfo(branch);
  const L = info.length;
  const ss: number[] = [];
  const n = Math.max(2, Math.ceil(L / step));
  for (let i = 0; i <= n; i++) ss.push((i / n) * L);
  for (const t of layout.tunnels) {
    if (t.branch !== branch) continue;
    ss.push(Math.max(0, t.s0), Math.min(L, t.s1));
  }
  for (const b of breaks) if (b > 0 && b < L) ss.push(b);
  ss.sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const v of ss) if (uniq.length === 0 || v - uniq[uniq.length - 1]! > 0.75) uniq.push(v);
  // the last station must be exactly L (it may have been merged into a break just before it)
  uniq[uniq.length - 1] = L;

  // refine where linear interpolation between rows would be visibly wrong (chutes, plunges, widening mouths,
  // depth ramps): subdivide an interval while the MIDPOINT deviates from the chord of the water / seabed / width
  const probe = createTrackSample();
  const key = (sv: number): [number, number, number, number] => {
    spline.sampleAt(branch, sv, 0, probe);
    return [probe.cy, probe.depth, probe.halfWidth, probe.cy - probe.depth];
  };
  const refined: number[] = [];
  const keys = new Map<number, [number, number, number, number]>();
  const kOf = (sv: number): [number, number, number, number] => {
    let k = keys.get(sv);
    if (!k) { k = key(sv); keys.set(sv, k); }
    return k;
  };
  const subdivide = (a: number, b: number, level: number): void => {
    if (level >= 4 || b - a < 3) return;
    const m = (a + b) / 2;
    const ka = kOf(a);
    const kb = kOf(b);
    const km = kOf(m);
    const bad =
      Math.abs(km[0] - (ka[0] + kb[0]) / 2) > 0.12 || Math.abs(km[1] - (ka[1] + kb[1]) / 2) > 0.2 ||
      Math.abs(km[2] - (ka[2] + kb[2]) / 2) > 0.5 || Math.abs(km[3] - (ka[3] + kb[3]) / 2) > 0.14;
    if (!bad) return;
    subdivide(a, m, level + 1);
    refined.push(m);
    subdivide(m, b, level + 1);
  };
  for (let i = 0; i + 1 < uniq.length; i++) {
    refined.push(uniq[i]!);
    subdivide(uniq[i]!, uniq[i + 1]!, 0);
  }
  refined.push(uniq[uniq.length - 1]!);
  uniq.length = 0;
  uniq.push(...refined);

  const tmp = createTrackSample();
  const rows: Station[] = uniq.map((s) => {
    spline.sampleAt(branch, s, 0, tmp);
    let tunnel = -1;
    for (let i = 0; i < layout.tunnels.length; i++) {
      const t = layout.tunnels[i]!;
      if (t.branch === branch && s >= t.s0 - 1e-3 && s <= t.s1 + 1e-3) { tunnel = i; break; }
    }
    return {
      s, mainS: tmp.mainS, cx: tmp.cx, cy: tmp.cy, cz: tmp.cz, tx: tmp.tx, ty: tmp.ty, tz: tmp.tz,
      rx: tmp.rx, rz: tmp.rz, hw: tmp.halfWidth, bankTan: tmp.bankTan, depth: tmp.depth, slope: tmp.slope,
      wall: tmp.wall, kappa: 0, tunnel, hardDist: 0, nonOpenDist: 0,
    };
  });
  // curvature from the heading change over a fixed +-14 m arc window (NOT a fixed row count: refined rows are only a
  // few metres apart and would make kappa noisy), then averaged over +-3 rows so adjacent rows never see wildly
  // different inner-bend compression (that made far wall nodes jump by hundreds of metres between rows)
  const raw = new Float64Array(rows.length);
  let j0 = 0;
  let j1 = 0;
  for (let i = 0; i < rows.length; i++) {
    while (j0 < i && rows[i]!.s - rows[j0]!.s > 14) j0++;
    if (j1 < i) j1 = i;
    while (j1 + 1 < rows.length && rows[j1 + 1]!.s - rows[i]!.s <= 14) j1++;
    const a = rows[j0]!;
    const b = rows[j1]!;
    const la = Math.hypot(a.tx, a.tz) || 1;
    const lb = Math.hypot(b.tx, b.tz) || 1;
    const cross = (a.tx / la) * (b.tz / lb) - (a.tz / la) * (b.tx / lb);
    const dot = (a.tx / la) * (b.tx / lb) + (a.tz / la) * (b.tz / lb);
    const ds = Math.hypot(b.cx - a.cx, b.cz - a.cz);
    raw[i] = ds > 4 ? Math.atan2(cross, dot) / ds : 0;
  }
  for (let i = 0; i < rows.length; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - 3); k <= Math.min(rows.length - 1, i + 3); k++) { sum += raw[k]!; n++; }
    rows[i]!.kappa = sum / n;
  }
  // distance to the nearest hard / non-open row, for smooth profile hand-overs that never soften a hard wall
  const nearest = (isTarget: (r: Station) => boolean, set: (r: Station, v: number) => void): void => {
    const n = rows.length;
    const d = new Float64Array(n).fill(1e9);
    for (let i = 0; i < n; i++) if (isTarget(rows[i]!)) d[i] = 0;
    for (let i = 1; i < n; i++) d[i] = Math.min(d[i]!, d[i - 1]! + (rows[i]!.s - rows[i - 1]!.s));
    for (let i = n - 2; i >= 0; i--) d[i] = Math.min(d[i]!, d[i + 1]! + (rows[i + 1]!.s - rows[i]!.s));
    if (info.closed) {
      for (let pass = 0; pass < 2; pass++) {
        d[0] = Math.min(d[0]!, d[n - 1]! + 1);
        for (let i = 1; i < n; i++) d[i] = Math.min(d[i]!, d[i - 1]! + (rows[i]!.s - rows[i - 1]!.s));
        d[n - 1] = Math.min(d[n - 1]!, d[0]! + 1);
        for (let i = n - 2; i >= 0; i--) d[i] = Math.min(d[i]!, d[i + 1]! + (rows[i + 1]!.s - rows[i]!.s));
      }
    }
    for (let i = 0; i < n; i++) set(rows[i]!, d[i]!);
  };
  nearest((r) => r.wall === 'hard', (r, v) => { r.hardDist = v; });
  nearest((r) => r.wall !== 'open', (r, v) => { r.nonOpenDist = v; });
  return { branch, closed: info.closed, length: L, rows };
}
