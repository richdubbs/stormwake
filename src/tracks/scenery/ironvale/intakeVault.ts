/**
 * Intake vault: structural ribs (heavy main ribs with flanges, haunches and corbels every 4th bay, tapered
 * secondary ribs between), coffered roof (longitudinal stringers + recessed dark fields + bay joints), the spring-line
 * cornice, chamfered pilasters, and the amber / cyan chase strips that ride on the rib intrados.
 *
 * Everything hangs off the generic shell (`outline`), starts above h = RIB_H0 at the walls and keeps clear of the
 * boat volume: no rib, pilaster or corbel ever dips below the lane's 6 m clearance except the flush 0.38 m pilaster
 * skin on the wall itself.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { Env, V3 } from './intakeKit';
import { TF, faceGrid } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { Run } from './intakePlan';
import { roofAt, vaultNormal } from './intakePlan';

/** Rib starts at the wall this high above the water (m). */
export const RIB_H0 = 6.4;
/** Pilaster skin protrusion below the ribs (m). */
export const PIL_R = 0.38;

export interface Section {
  /** Outline polyline in (u, h) with inward normals (nu, nh). */
  u: number[]; h: number[]; nu: number[]; nh: number[];
  /** Arc index range. */
  n: number;
}

/** Section polyline starting at the wall height hMin, with inward normals. */
export function sectionPolyline(run: Run, tf: TF, N: number, hMin: number, buf: Float32Array): Section {
  run.shell.outlineUH(tf, N, buf);
  const us: number[] = []; const hs: number[] = [];
  for (let i = 0; i <= N; i++) { us.push(buf[i * 2]!); hs.push(buf[i * 2 + 1]!); }
  // trim the feet below hMin (linear interpolation on the wall segment)
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= N; i++) {
    const u = us[i]!; const h = hs[i]!;
    if (h >= hMin) {
      if (out.length === 0 && i > 0) {
        const u0 = us[i - 1]!; const h0 = hs[i - 1]!;
        const k = (hMin - h0) / (h - h0 || 1);
        out.push([u0 + (u - u0) * k, hMin]);
      }
      out.push([u, h]);
    } else if (out.length > 0 && i > 0) {
      // right foot: leaving the upper part
      const u0 = us[i - 1]!; const h0 = hs[i - 1]!;
      const k = (h0 - hMin) / (h0 - h || 1);
      out.push([u0 + (u - u0) * k, hMin]);
      break;
    }
  }
  const n = out.length;
  const sec: Section = { u: [], h: [], nu: [], nh: [], n };
  for (let i = 0; i < n; i++) {
    const a = out[Math.max(0, i - 1)]!; const b = out[Math.min(n - 1, i + 1)]!;
    let tu = b[0] - a[0]; let th = b[1] - a[1];
    const l = Math.hypot(tu, th) || 1;
    tu /= l; th /= l;
    sec.u.push(out[i]![0]); sec.h.push(out[i]![1]);
    sec.nu.push(th); sec.nh.push(-tu);
  }
  return sec;
}

const away = (a: V3, inside: V3): V3 => [2 * a[0] - inside[0], 2 * a[1] - inside[1], 2 * a[2] - inside[2]];

/**
 * Sweep a rib section polygon (r inward from the shell, d along travel) along the arc; each polygon edge becomes a
 * smooth lofted strip. `scale` shrinks / grows the polygon's r values per arc index (haunch taper).
 */
function sweepRib(
  g: GeoBuilder, tf: TF, sec: Section, poly: ReadonlyArray<readonly [number, number]>, scale: (i: number) => number,
  d0 = 0, skipEdges: readonly number[] = [],
): void {
  const M = sec.n;
  const K = poly.length;
  const pt = (i: number, k: number): V3 => {
    const r = poly[k]![0] * (poly[k]![0] > 0 ? scale(i) : 1);
    return tf.p(sec.u[i]! + sec.nu[i]! * r, sec.h[i]! + sec.nh[i]! * r, d0 + poly[k]![1]);
  };
  const mid = (M - 1) >> 1;
  let maxR = 0;
  for (const v of poly) maxR = Math.max(maxR, v[0]);
  const inside = tf.p(sec.u[mid]! + sec.nu[mid]! * maxR * scale(mid) * 0.5, sec.h[mid]! + sec.nh[mid]! * maxR * scale(mid) * 0.5, d0);
  for (let k = 0; k < K - 1; k++) {
    if (skipEdges.includes(k)) continue;
    const pts = new Float32Array(M * 2 * 3);
    for (let i = 0; i < M; i++) {
      const a = pt(i, k); const b = pt(i, k + 1);
      pts.set(a, (i * 2) * 3);
      pts.set(b, (i * 2 + 1) * 3);
    }
    const a0 = pt(mid, k);
    faceGrid(g, M, 2, pts, away(a0, inside));
  }
}

function rimPoly(env: Env, tf: TF, sec: Section, poly: ReadonlyArray<readonly [number, number]>, scale: (i: number) => number, kind: 'concrete'): void {
  // end caps of the rib where it meets the wall corbels
  const pl = env.p(kind);
  const M = sec.n;
  for (const i of [0, M - 1]) {
    const verts: V3[] = poly.map((v) => {
      const r = v[0] * (v[0] > 0 ? scale(i) : 1);
      return tf.p(sec.u[i]! + sec.nu[i]! * r, sec.h[i]! + sec.nh[i]! * r, v[1]);
    });
    const j = i === 0 ? 1 : M - 2;
    const inside = tf.p(sec.u[j]!, sec.h[j]!, 0);
    pl.faceAway(verts, inside);
  }
}

// ───────────────────────────── ribs ─────────────────────────────

export function buildRibs(env: Env, run: Run, mats: IntakeMats): void {
  const ctx = env.ctx;
  const tf = new TF(ctx);
  const rich = ctx.q.detail >= 0.8;
  const buf = new Float32Array(31 * 2);
  const conc = env.g('concrete');
  const amber = env.c(mats.chaseAmber);
  const cyan = env.c(mats.chaseCyan);

  run.ribs.forEach((s, k) => {
    tf.set(s);
    const hw = tf.hw;
    const main = run.main[k] === true;
    const N = main ? (rich ? 30 : 20) : (rich ? 20 : 10);
    const sec = sectionPolyline(run, tf, N, RIB_H0, buf);
    const taper = (i: number): number => {
      const q = Math.min(1, Math.abs(sec.u[i]!) / hw);
      return main ? 0.78 + 0.6 * q * q : 0.7 + 0.55 * q * q;
    };
    if (main) {
      const W = 3.0; const D = 1.9; const c = 0.38; const f = 0.55; const fl = 0.6;
      const poly: Array<[number, number]> = rich ? [
        [-0.35, -(W / 2 + fl)], [f, -(W / 2 + fl)], [f, -W / 2], [D - c, -W / 2], [D, -W / 2 + c], [D, W / 2 - c],
        [D - c, W / 2], [f, W / 2], [f, W / 2 + fl], [-0.35, W / 2 + fl],
      ] : [[-0.35, -(W / 2 + 0.3)], [D - c, -W / 2], [D, -W / 2 + c], [D, W / 2 - c], [D - c, W / 2], [-0.35, W / 2 + 0.3]];
      sweepRib(conc, tf, sec, poly, taper);
      rimPoly(env, tf, sec, poly, taper, 'concrete');
    } else {
      const W = 1.5; const D = 1.05;
      const poly: Array<[number, number]> = [[-0.3, -(W / 2 + 0.12)], [D, -W / 2 + 0.2], [D, W / 2 - 0.2], [-0.3, W / 2 + 0.12]];
      sweepRib(conc, tf, sec, poly, taper);
      rimPoly(env, tf, sec, poly, taper, 'concrete');
    }
    // chase strips on the intrados: cyan on the crown (|u| <= 12), amber on the flanks
    const depth = main ? 1.9 : 1.05;
    const strip = (i0: number, i1: number, g: GeoBuilder): void => {
      if (i1 <= i0) return;
      const rows = i1 - i0 + 1;
      const pts = new Float32Array(rows * 2 * 3);
      for (let i = i0; i <= i1; i++) {
        const r = (depth + 0.035) * taper(i);
        for (const [c, dd] of [[0, -0.15], [1, 0.15]] as const) {
          const p = tf.p(sec.u[i]! + sec.nu[i]! * r, sec.h[i]! + sec.nh[i]! * r, dd);
          pts.set(p, ((i - i0) * 2 + c) * 3);
        }
      }
      faceGrid(g, rows, 2, pts, tf.p(0, 8, 0));
    };
    if (main || (ctx.q.density >= 0.4 && k % 2 === 0)) {
      let a = 0; let b = sec.n - 1;
      while (a < b && Math.abs(sec.u[a]!) > 12) a++;
      while (b > a && Math.abs(sec.u[b]!) > 12) b--;
      strip(0, a, amber);
      strip(a, b, cyan);
      strip(b, sec.n - 1, amber);
    }

    // corbels under the rib ends and the chamfered pilaster skin down to the waterline
    for (const side of [-1, 1] as const) {
      const wallR = (main ? D_WALL_MAIN : D_WALL_SEC) * (main ? 1.38 : 1.25);
      const W = main ? 3.0 + 1.2 : 1.5 + 0.5;
      if (main || rich) {
        // corbel: wedge in (r, h) extruded along d
        const ring: V3[] = [
          [-0.05, 4.7], [0.45, 4.7], [wallR + 0.25, RIB_H0 - 0.25], [wallR + 0.25, RIB_H0 + 0.1], [-0.05, RIB_H0 + 0.1],
        ].map(([r, h]) => tf.p(side * (hw - r!), h!, -W / 2));
        env.p('concrete').prism(ring, tf.fx * W, 0, tf.fz * W, 'both');
      }
      // lower pilaster skin: chamfered hexagon extruded up from the waterline to the corbel
      const pw = main ? 1.0 : 0.7;
      const base: V3[] = [
        [-0.05, -pw], [PIL_R * 0.9, -pw + 0.3], [PIL_R * 0.9, pw - 0.3], [-0.05, pw],
      ].map(([r, d]) => tf.p(side * (hw - r!), -0.6, d!));
      env.p('concrete').prism(base, 0, 5.3, 0, 'top');
      if (rich) {
        // dark plinth at the waterline
        const plinth: V3[] = [
          [-0.05, -(pw + 0.25)], [PIL_R + 0.05, -(pw + 0.05)], [PIL_R + 0.05, pw + 0.05], [-0.05, pw + 0.25],
        ].map(([r, d]) => tf.p(side * (hw - r!), -0.6, d!));
        env.p('darkConcrete').prism(plinth, 0, 1.9, 0, 'top');
      }
    }
  });
}

const D_WALL_MAIN = 1.9;
const D_WALL_SEC = 1.05;

// ───────────────────────────── coffered roof ─────────────────────────────

const STRINGER_U = [-20, -15, -9.5, -4, 4, 9.5, 15, 20];

export function buildRoof(env: Env, run: Run, mats: IntakeMats): void {
  const ctx = env.ctx;
  const tf = new TF(ctx);
  const conc = env.g('concrete');
  const dark = env.g('darkConcrete');
  const field = env.c(mats.lining);
  const rows = run.rows;
  const nu = { nu: 0, nh: 0 };

  // longitudinal stringers (trapezoid section, 3 faces each, swept along the straight run)
  for (const u0 of STRINGER_U) {
    const frames: TF[] = rows.map((s) => new TF(ctx).set(s));
    const prof: Array<[number, number]> = [[-0.1, -0.62], [0.46, -0.38], [0.46, 0.38], [-0.1, 0.62]];
    const P = (f: TF, k: number): V3 => {
      const hw = f.hw;
      const u = Math.sign(u0) * Math.min(Math.abs(u0), hw - 0.5);
      vaultNormal(run.shell, hw, u, nu);
      const h = roofAt(run.shell, hw, u);
      const tu = -nu.nh; const th = nu.nu;
      const [r, w] = prof[k]!;
      return f.p(u + nu.nu * r + tu * w, h + nu.nh * r + th * w, 0);
    };
    for (let k = 0; k < 3; k++) {
      const pts = new Float32Array(frames.length * 2 * 3);
      frames.forEach((f, i) => { pts.set(P(f, k), (i * 2) * 3); pts.set(P(f, k + 1), (i * 2 + 1) * 3); });
      const f0 = frames[(frames.length - 1) >> 1]!;
      const inside = (() => { const a = P(f0, 1); const b = P(f0, 2); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.4, (a[2] + b[2]) / 2] as V3; })();
      faceGrid(conc, frames.length, 2, pts, away(P(f0, k), inside));
    }
  }

  // recessed dark coffer fields between ribs and stringers
  const edges: number[] = [-23.4, ...STRINGER_U.flatMap((u) => [u - 0.7, u + 0.7]), 23.4];
  for (let b = 0; b <= run.ribs.length; b++) {
    const sa = b === 0 ? run.s0 + 0.6 : run.ribs[b - 1]! + (run.main[b - 1] ? 1.9 : 1.15);
    const sb = b === run.ribs.length ? run.s1 - 0.6 : run.ribs[b]! - (run.main[b] ? 1.9 : 1.15);
    if (sb - sa < 1.5) continue;
    const fa = tf.set(sa);
    const hw = fa.hw;
    const f0 = new TF(ctx).set(sa);
    const f1 = new TF(ctx).set(sb);
    for (let e = 0; e + 1 < edges.length; e += 2) {
      const ua = Math.max(-hw + 0.4, edges[e]!);
      const ub = Math.min(hw - 0.4, edges[e + 1]!);
      if (ub - ua < 0.8 || (ctx.q.density < 0.7 && Math.abs(ua + ub) > 38)) continue;
      const cols = 3;
      const pts = new Float32Array(2 * cols * 3);
      for (let r = 0; r < 2; r++) {
        const f = r === 0 ? f0 : f1;
        for (let c = 0; c < cols; c++) {
          const u = ua + ((ub - ua) * c) / (cols - 1);
          vaultNormal(run.shell, f.hw, u, nu);
          const h = roofAt(run.shell, f.hw, u);
          const p = f.p(u + nu.nu * 0.1, h + nu.nh * 0.1, 0);
          pts.set(p, (r * cols + c) * 3);
        }
      }
      faceGrid(field, 2, cols, pts, f0.p(0, 6, 0));
    }
  }

  // expansion joints: thin dark seams from the wall foot over the vault, every second bay (high detail only)
  if (ctx.q.detail >= 0.8) {
    const jbuf = new Float32Array(31 * 2);
    for (let i = 0; i + 1 < run.ribs.length; i += 2) {
      const s = run.ribs[i]! + 0.3 * (run.ribs[i + 1]! - run.ribs[i]!);
      tf.set(s);
      const sec = sectionPolyline(run, tf, 30, 0.5, jbuf);
      const pts = new Float32Array(sec.n * 2 * 3);
      for (let k = 0; k < sec.n; k++) {
        pts.set(tf.p(sec.u[k]! + sec.nu[k]! * 0.07, sec.h[k]! + sec.nh[k]! * 0.07, -0.07), (k * 2) * 3);
        pts.set(tf.p(sec.u[k]! + sec.nu[k]! * 0.07, sec.h[k]! + sec.nh[k]! * 0.07, 0.07), (k * 2 + 1) * 3);
      }
      faceGrid(dark, sec.n, 2, pts, tf.p(0, 8, 0));
    }
  }

  // spring-line cornice (continuous string course) on both walls, one loft per sweep row
  const sp = run.shell.spring;
  const prof: Array<[number, number]> = [[0, sp - 0.35], [0.55, sp - 0.35], [0.55, sp + 0.25], [0.25, sp + 0.45], [0, sp + 0.45]];
  const sCorn = rows.map((s, i) => (i === 0 ? s + 0.2 : i === rows.length - 1 ? s - 0.2 : s));
  for (const side of [-1, 1] as const) {
    for (let q = 0; q + 1 < sCorn.length; q++) {
      const fa = tf.set(sCorn[q]!);
      const ra = prof.map(([r, h]) => fa.p(side * (fa.hw - r), h, 0));
      const fb = new TF(ctx).set(sCorn[q + 1]!);
      const rb = prof.map(([r, h]) => fb.p(side * (fb.hw - r), h, 0));
      env.p('concrete').loft(ra, rb, q === 0 ? 'both' : 'none');
    }
  }
}
