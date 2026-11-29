/**
 * Overhead works of the intake: two crane runway girders hung from the ribs at 22 m, bridge girders with trolleys and
 * hoist blocks, parked trash racks (steel bar screens raised into the vault), the crown cable bundles with the
 * continuous cyan chase strips, and the START GRID gantry sign plus wall grid-row markers.
 * Everything here is above h = 12 m except the grid markers (flush, 5 cm).
 */
import type { Env, V3 } from './intakeKit';
import { TF, beamWorld, drawText, sSamples, faceGrid } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { Run } from './intakePlan';
import { roofAt, vaultNormal } from './intakePlan';
import { bayList, ribHalf } from './intakeWalls';

const RUNWAY_U = 14;
const RUNWAY_H = 22.6;

export interface OverheadRefs {
  stations: number[];
  racks: number;
}

export function buildOverhead(env: Env, run: Run, mats: IntakeMats): OverheadRefs {
  const ctx = env.ctx;
  const f0 = new TF(ctx);
  const f1 = new TF(ctx);
  const fm = new TF(ctx);
  const steel = env.g('paintedSteel');
  const rust = env.g('rustSteel');
  const carbon = env.g('carbon');
  const hazard = env.g('hazard');
  const conc = env.g('concrete');
  const refs: OverheadRefs = { stations: [], racks: 0 };
  const nu = { nu: 0, nh: 0 };
  const bays = bayList(run);

  // ── runway girders: I-beams hung under the ribs ──
  for (const side of [-1, 1] as const) {
    for (let q = 0; q + 1 < run.rows.length; q++) {
      f0.set(run.rows[q]!); f1.set(run.rows[q + 1]!);
      const P = (f: TF, h: number): V3 => f.p(side * RUNWAY_U, h, 0);
      beamWorld(steel, P(f0, RUNWAY_H + 0.45), P(f1, RUNWAY_H + 0.45), 0.6, 0.1);
      beamWorld(steel, P(f0, RUNWAY_H), P(f1, RUNWAY_H), 0.12, 0.8);
      beamWorld(steel, P(f0, RUNWAY_H - 0.46), P(f1, RUNWAY_H - 0.46), 0.5, 0.12);
      // crane rail on the lower flange
      beamWorld(rust, P(f0, RUNWAY_H - 0.58), P(f1, RUNWAY_H - 0.58), 0.1, 0.08);
    }
    // hanger plates from the girder up to the rib intrados
    run.ribs.forEach((s, ri) => {
      if (ctx.q.density < 0.7 && run.main[ri] !== true) return;
      fm.set(s);
      const rh = roofAt(run.shell, fm.hw, RUNWAY_U);
      const top = RUNWAY_H + 0.55;
      const len = rh - top;
      if (len > 0.2) steel.box(fm.m(side * RUNWAY_U, top + len / 2, 0, 0.18, len + 0.4, 0.45));
    });
  }

  // ── hoist stations ──
  const wanted = run.id === 'intake' ? (ctx.q.density >= 0.7 ? [58, 187, 281, 372, 452] : ctx.q.density >= 0.4 ? [187, 452] : [452]) : [run.s0 + 40];
  const cur = (ctx.layout.curtains ?? []).map((c) => c.s);
  const stations: number[] = [];
  for (const w of wanted) {
    let best = bays[0]!; let bd = 1e9;
    for (const b of bays) { const d = Math.abs((b.a + b.b) / 2 - w); if (d < bd) { bd = d; best = b; } }
    const s = (best.a + best.b) / 2;
    if (cur.some((c) => Math.abs(c - s) < 6)) continue;
    stations.push(s);
  }
  stations.forEach((s, k) => {
    fm.set(s);
    refs.stations.push(s);
    const span = RUNWAY_U + 0.3;
    // bridge girder (I-beam) under the runways
    const gh = RUNWAY_H - 1.45;
    steel.box(fm.m(0, gh + 0.5, 0, span * 2, 0.1, 0.6));
    steel.box(fm.m(0, gh, 0, span * 2, 0.8, 0.12));
    steel.box(fm.m(0, gh - 0.46, 0, span * 2, 0.12, 0.5));
    // stiffeners along the web
    for (let i = -6; i <= 6; i += 4) steel.box(fm.m(i * 2.2, gh, 0.1, 0.1, 0.75, 0.06));
    // end trucks with wheels
    for (const sd of [-1, 1] as const) {
      carbon.box(fm.m(sd * RUNWAY_U, RUNWAY_H - 1.05, 0, 0.9, 1.5, 2.2));
      hazard.box(fm.m(sd * (RUNWAY_U - 0.47), RUNWAY_H - 1.05, 0, 0.05, 0.3, 2.2));
      for (const dd of [-0.8, 0.8]) steel.cyl(fm.m(sd * RUNWAY_U, RUNWAY_H - 0.62, dd, 1, 1, 1, 0, 0, Math.PI / 2), 0.32, 0.32, 0.2, 10, 'both');
    }
    // trolley + hoist block + hook
    const tu = (k % 2 === 0 ? 1 : -1) * (2.5 + k);
    carbon.box(fm.m(tu, gh - 0.9, 0, 2.6, 0.7, 1.5));
    hazard.box(fm.m(tu, gh - 0.9, 0.78, 2.6, 0.25, 0.05));
    steel.cyl(fm.m(tu, gh - 1.25, 0), 0.5, 0.45, 0.9, 10, 'both');
    const drop = k % 2 === 0 ? 3.2 : 6.5;
    for (const dx of [-0.5, 0.5]) {
      for (const dz of [-0.3, 0.3]) steel.box(fm.m(tu + dx, gh - 1.25 - drop / 2, dz, 0.05, drop, 0.05));
    }
    rust.box(fm.m(tu, gh - 1.4 - drop, 0, 0.9, 0.7, 0.7));
    steel.box(fm.m(tu, gh - 1.9 - drop, 0, 0.14, 0.7, 0.14));
    hazard.torus(fm.m(tu, gh - 2.55 - drop, 0, 1, 1, 1, 0, Math.PI / 2, 0), 0.26, 0.07, 10, 5, Math.PI * 1.5);

    // trash racks on every other station: a bar screen parked in the vault on four chains
    if (k % 2 === 0) {
      const W = 12.6; const Hh = 5.6; const top = gh - 3.4; const bot = top - Hh;
      const cx = 0;
      steel.box(fm.m(cx, top, 0, W + 0.6, 0.55, 0.7));
      steel.box(fm.m(cx, bot, 0, W + 0.6, 0.5, 0.7));
      steel.box(fm.m(cx, (top + bot) / 2, 0, W + 0.4, 0.3, 0.5));
      for (const sd of [-1, 1] as const) steel.box(fm.m(cx + sd * (W / 2 + 0.15), (top + bot) / 2, 0, 0.45, Hh + 0.4, 0.7));
      const bars = Math.max(10, Math.round((W / 0.85) * Math.max(0.6, ctx.q.density)));
      for (let i = 0; i < bars; i++) {
        const x = cx - W / 2 + 0.3 + ((W - 0.6) * i) / (bars - 1);
        rust.box(fm.m(x, (top + bot) / 2, 0, 0.1, Hh - 0.4, 0.14));
      }
      for (const sd of [-1, 1] as const) {
        for (const dd of [-0.25, 0.25]) steel.box(fm.m(cx + sd * (W / 2 - 1), (gh - 0.4 + top) / 2, dd, 0.06, gh - 0.4 - top, 0.06));
      }
      hazard.box(fm.m(cx, top + 0.3, 0.37, W, 0.22, 0.04));
      refs.racks++;
    }
  });

  // ── crown cable bundles + continuous cyan chase strips ──
  for (const u0 of [-1.9, 1.9]) {
    for (let q = 0; q + 1 < run.rows.length; q++) {
      f0.set(run.rows[q]!); f1.set(run.rows[q + 1]!);
      const h = (f: TF): number => roofAt(run.shell, f.hw, u0) - 0.58;
      beamWorld(carbon, f0.p(u0, h(f0), 0), f1.p(u0, h(f1), 0), 0.34, 0.26);
    }
  }
  const cyan = env.c(mats.chaseCyan);
  const cyanStrips: Array<[number, number]> = [[-5.6, -4.9], [4.9, 5.6], [-10.2, -9.6], [9.6, 10.2]];
  for (const [ua, ub] of cyanStrips) {
    const rows = run.rows;
    const pts = new Float32Array(rows.length * 2 * 3);
    rows.forEach((s, i) => {
      const f = new TF(ctx).set(s);
      [ua, ub].forEach((u, c) => {
        vaultNormal(run.shell, f.hw, u, nu);
        const p = f.p(u + nu.nu * 0.5, roofAt(run.shell, f.hw, u) + nu.nh * 0.5, 0);
        pts.set(p, (i * 2 + c) * 3);
      });
    });
    faceGrid(cyan, rows.length, 2, pts, new TF(ctx).set(rows[0]!).p(0, 6, 0));
  }

  // ── start grid: gantry sign over the front row and wall row markers ──
  if (run.id === 'intake') buildGrid(env, run, mats);
  void conc; void sSamples; void drawText; void ribHalf;
  return refs;
}

function buildGrid(env: Env, run: Run, mats: IntakeMats): void {
  const ctx = env.ctx;
  const startS = ctx.layout.startS;
  const fm = new TF(ctx);
  const steel = env.g('paintedSteel');
  const carbon = env.g('carbon');
  const hazard = env.g('hazard');
  const sg = startS + 7;
  fm.set(sg);
  const W = 15; const H0 = 19.4;
  // board hangs from the runway girders on four rods, faces back toward the grid
  carbon.box(fm.m(0, H0, 0, W, 2.6, 0.35));
  hazard.box(fm.m(0, H0 + 1.38, 0, W + 0.2, 0.16, 0.45));
  hazard.box(fm.m(0, H0 - 1.38, 0, W + 0.2, 0.16, 0.45));
  for (const x of [-W / 2 + 1, W / 2 - 1]) {
    const roof = roofAt(run.shell, fm.hw, x);
    steel.box(fm.m(x, (H0 + 1.3 + roof) / 2, 0, 0.12, roof - H0 - 1.3 + 0.3, 0.12));
  }
  const fwd: V3 = [fm.fx, 0, fm.fz];
  const right: V3 = [-fwd[2], 0, fwd[0]]; // reading direction of a viewer who looks along travel
  const org = fm.p(0, H0 - 0.7, -0.22);
  const face: V3 = fm.p(0, H0, -6);
  const amber = env.pe('#ff9b26', 3.6);
  drawText(amber, 'START GRID', org, right, [0, 1, 0], { size: 1.4, anchor: 0.5, weight: 0.16 }, face);
  // row markers: cyan pads flush on both walls at the grid rows
  const cyan = env.pe('#00f0ff', 3.2);
  for (let r = 0; r < 6; r++) {
    const s = startS - r * 12 + 0;
    if (s < 12) break;
    fm.set(s);
    for (const side of [-1, 1] as const) {
      const u = side * (fm.hw - 0.08);
      cyan.quad(fm.p(u, 0.15, -0.9), fm.p(u, 0.15, 0.9), fm.p(u, 0.75, 0.9), fm.p(u, 0.75, -0.9), fm.p(0, 8, 0));
    }
  }
  void mats; void run;
}
