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
      wall: tmp.wall, kappa: 0, tunnel,
    };
  });
  // curvature from the heading change over +-2 stations (about 24 m)
  for (let i = 0; i < rows.length; i++) {
    const a = rows[Math.max(0, i - 2)]!;
    const b = rows[Math.min(rows.length - 1, i + 2)]!;
    const la = Math.hypot(a.tx, a.tz) || 1;
    const lb = Math.hypot(b.tx, b.tz) || 1;
    const cross = (a.tx / la) * (b.tz / lb) - (a.tz / la) * (b.tx / lb);
    const dot = (a.tx / la) * (b.tx / lb) + (a.tz / la) * (b.tz / lb);
    const dtheta = Math.atan2(cross, dot);
    const ds = Math.hypot(b.cx - a.cx, b.cz - a.cz) || 1;
    rows[i]!.kappa = dtheta / ds;
  }
  return { branch, closed: info.closed, length: L, rows };
}
