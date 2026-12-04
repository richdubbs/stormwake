/**
 * Intake walls: the work zone between the water and the spring line. Per bay (between two ribs) and side:
 * splash band, warning strips, numbered bay plate with hazard border, stoplog slot with steel guides, hazard-striped
 * pilaster faces, ventilation grilles, cable ladder trays, conduits, a wall pipe with valve stations, ladders and wet
 * streaks; plus the continuous service catwalks (deck, stringers, brackets, railings) at the lane edge.
 * Everything below 6 m above the water is flush with the wall (<= 0.4 m) except the catwalk, whose deck sits at 4.6 m.
 */
import type { Env, Poly, V3 } from './intakeKit';
import { TF, beamWorld, cylWorld, drawText, sSamples, strutWorld } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { Run } from './intakePlan';
import { PIL_R } from './intakeVault';

export const DECK_H = 4.6;
export const DECK_W = 2.2;
/** Wall pipe height (m above the water) and radius. */
const PIPE_H = 6.9;

/** Half thickness of a rib at the wall including its flange (m). */
export const ribHalf = (main: boolean): number => (main ? 2.15 : 0.9);

export interface Bay { i: number; a: number; b: number }

/** Free interval of every bay between consecutive ribs. */
export function bayList(run: Run): Bay[] {
  const out: Bay[] = [];
  for (let i = 0; i + 1 < run.ribs.length; i++) {
    out.push({
      i,
      a: run.ribs[i]! + ribHalf(run.main[i] === true) + 0.12,
      b: run.ribs[i + 1]! - ribHalf(run.main[i + 1] === true) - 0.12,
    });
  }
  return out;
}

/** s intervals where the catwalk may run (the start-arch columns and the finish gantry columns interrupt it). */
export function catwalkSpans(run: Run, startS: number): Array<[number, number]> {
  if (run.id === 'intake') return [[4.4, startS + 22 - 4.4], [startS + 22 + 4.4, run.s1 - 6]];
  return [[run.s0 + 6, run.s1 - 5.2]];
}

export interface WallRefs {
  valves: number;
  signs: number;
  ladders: number;
}

const lerpS = (b: Bay, t: number): number => b.a + (b.b - b.a) * t;

export function buildWalls(env: Env, run: Run, mats: IntakeMats): WallRefs {
  const ctx = env.ctx;
  const rnd = ctx.rng(`intake:walls:${run.id}`);
  const dens = ctx.q.density;
  const lite = dens < 0.7;
  const tiny = dens < 0.4;
  const f0 = new TF(ctx);
  const f1 = new TF(ctx);
  const fm = new TF(ctx);
  const bays = bayList(run);
  const dark = env.p('darkConcrete');
  const field = env.pc(mats.lining);
  const haz = env.p('hazard');
  const carb = env.p('carbon');
  const white = env.p('yachtWhite');
  const steelP = env.p('paintedSteel');
  const wallAmber = env.pc(mats.wallAmber);
  const warm = env.pe('#ffbe66', 0.9);
  const cool = env.pe('#8fd8ff', 0.75);
  const steel = env.g('paintedSteel');
  const rust = env.g('rustSteel');
  const carbonG = env.g('carbon');
  const darkG = env.g('darkConcrete');
  const hazardG = env.g('hazard');
  const refs: WallRefs = { valves: 0, signs: 0, ladders: 0 };
  const label = run.id === 'intake' ? '' : 'R';
  const archS = ctx.layout.startS + 22;
  const blocked = (s0: number, s1: number): boolean => run.id === 'intake' && s1 > archS - 3.6 && s0 < archS + 3.6;
  const lane = (f: TF): V3 => f.p(0, 8, 0);
  const wallP = (f: TF, side: number, inset: number, h: number): V3 => f.p(side * (f.hw - inset), h, 0);

  const wq = (pl: Poly, a: TF, b: TF, side: number, h0: number, h1: number, inset: number): void => {
    pl.quad(wallP(a, side, inset, h0), wallP(b, side, inset, h0), wallP(b, side, inset, h1), wallP(a, side, inset, h1), lane(a));
  };

  // ── continuous runs: wall pipe, conduits, tray rails ──
  for (const side of [-1, 1] as const) {
    for (let q = 0; q + 1 < run.rows.length; q++) {
      f0.set(run.rows[q]!); f1.set(run.rows[q + 1]!);
      cylWorld(rust, wallP(f0, side, 0.62, PIPE_H), wallP(f1, side, 0.62, PIPE_H), 0.36, 10);
      cylWorld(steel, wallP(f0, side, 0.2, 11.85), wallP(f1, side, 0.2, 11.85), 0.11, 6);
      cylWorld(steel, wallP(f0, side, 0.2, 12.2), wallP(f1, side, 0.2, 12.2), 0.11, 6);
      beamWorld(steel, wallP(f0, side, 0.12, 10.9), wallP(f1, side, 0.12, 10.9), 0.12, 0.14);
      beamWorld(steel, wallP(f0, side, 0.72, 10.9), wallP(f1, side, 0.72, 10.9), 0.1, 0.12);
    }
  }

  // ── per bay ──
  const ladderBays = new Set<number>();
  for (let k = 3; k < bays.length - 2; k += lite ? 22 : 9) ladderBays.add(k);
  bays.forEach((bay, bi) => {
    const name = `${label}${String(bi + 1).padStart(2, '0')}`;
    const clear = !blocked(bay.a, bay.b);
    f0.set(bay.a); f1.set(bay.b);
    const len = bay.b - bay.a;
    for (const side of [-1, 1] as const) {
      // splash band, mid wall panel behind the grilles, warning strips
      wq(dark, f0, f1, side, -0.5, 1.15, 0.06);
      wq(field, f0, f1, side, 7.7, 10.5, 0.06);
      wq(wallAmber, f0, f1, side, 1.45, 1.78, 0.1);
      wq(wallAmber, f0, f1, side, 12.55, 12.8, 0.1);

      // ladder-tray rungs (top and underside quads)
      const rungs = tiny ? 0 : Math.max(lite ? 1 : 2, Math.round(len / (3.4 / Math.max(0.5, dens))));
      for (let k = 0; k < rungs; k++) {
        fm.set(lerpS(bay, (k + 0.5) / rungs));
        const a = fm.p(side * (fm.hw - 0.12), 10.9, -0.07); const b = fm.p(side * (fm.hw - 0.72), 10.9, -0.07);
        const c = fm.p(side * (fm.hw - 0.72), 10.9, 0.07); const d = fm.p(side * (fm.hw - 0.12), 10.9, 0.07);
        steelP.quad(a, b, c, d, fm.p(0, 40, 0));
        steelP.quad(a, b, c, d, fm.p(0, -5, 0));
      }

      // wet streaks: upper ones hang from the cornice, lower ones fall from the catwalk
      const nStreak = dens >= 0.7 ? 3 : 2;
      for (let k = 0; k < nStreak; k++) {
        const upper = k % 2 === 0;
        fm.set(lerpS(bay, 0.1 + rnd() * 0.8));
        const w = 0.25 + rnd() * 0.55;
        const hTop = upper ? 14.25 : DECK_H - 0.15;
        const hBot = upper ? 10.7 + rnd() * 2.4 : 1.9 + rnd() * 1.5;
        const su = side * (fm.hw - 0.07);
        const a = fm.p(su, hBot, -w / 2); const b = fm.p(su, hBot, w / 2);
        const c = fm.p(su, hTop, w * 0.35); const d = fm.p(su, hTop, -w * 0.35);
        dark.quad(a, b, c, d, fm.p(0, 8, 0));
      }
    }

    if (!clear) return;

    for (const side of [-1, 1] as const) {
      // numbered bay plate under the catwalk, hazard border + white numerals
      fm.set(lerpS(bay, 0.62));
      const pu = side * (fm.hw - 0.15);
      carb.quad(fm.p(pu, 2.25, -1.15), fm.p(pu, 2.25, 1.15), fm.p(pu, 3.75, 1.15), fm.p(pu, 3.75, -1.15), lane(fm));
      const bu = side * (fm.hw - 0.17);
      const hz = (dh: number, dd: number, hh: number, ww: number): void => {
        haz.quad(
          fm.p(bu, 3.0 + dh - hh / 2, dd - ww / 2), fm.p(bu, 3.0 + dh - hh / 2, dd + ww / 2),
          fm.p(bu, 3.0 + dh + hh / 2, dd + ww / 2), fm.p(bu, 3.0 + dh + hh / 2, dd - ww / 2), lane(fm),
        );
      };
      hz(0.67, 0, 0.12, 2.3); hz(-0.67, 0, 0.12, 2.3);
      const fwd: V3 = [fm.fx, 0, fm.fz];
      const right: V3 = side < 0 ? fwd : [-fwd[0], 0, -fwd[2]];
      const org = fm.p(side * (fm.hw - 0.18), 2.55, 0);
      if (dens >= 0.7 || bi % (tiny ? 4 : 2) === 0) {
        drawText(white, name, org, right, [0, 1, 0], { size: 0.9, anchor: 0.5 }, lane(fm));
        refs.signs++;
      }

      // stoplog slot with steel guides beside the pilaster
      if (!tiny && (!lite || bi % 2 === 0)) {
        fm.set(bay.a + 0.5);
        const su = side * (fm.hw - 0.07);
        dark.quad(fm.p(su, -0.4, -0.3), fm.p(su, -0.4, 0.3), fm.p(su, 6.2, 0.3), fm.p(su, 6.2, -0.3), lane(fm));
        steel.box(fm.m(side * (fm.hw - 0.12), 2.9, 0.36, 0.24, 6.6, 0.13));
      }

      // hazard-striped face on the lower pilaster of the rib before this bay
      if (lite && bi % (tiny ? 4 : 2) !== 0) continue;
      const rs = run.ribs[bi]!;
      fm.set(rs);
      const pw = (run.main[bi] ? 1.0 : 0.7) - 0.3;
      const fu = side * (fm.hw - PIL_R * 0.9 - 0.02);
      carb.quad(fm.p(fu, 2.0, -pw), fm.p(fu, 2.0, pw), fm.p(fu, 3.4, pw), fm.p(fu, 3.4, -pw), lane(fm));
      const nS = run.main[bi] ? 3 : 2;
      for (let q = 0; q < nS; q++) {
        const d0 = -pw + (2 * pw * q) / nS;
        const d1 = d0 + (2 * pw) / (nS * 2);
        const fu2 = side * (fm.hw - PIL_R * 0.9 - 0.035);
        haz.quad(fm.p(fu2, 2.0, d0), fm.p(fu2, 2.0, d1), fm.p(fu2, 3.4, d1 + 0.35), fm.p(fu2, 3.4, d0 + 0.35), lane(fm));
      }
    }

    // ventilation grilles (every third bay at high detail, alternating sides)
    if (bi % (tiny ? 12 : lite ? 6 : 3) === (lite ? 4 : 1)) {
      const side = (bi / 3) % 2 < 1 ? -1 : 1;
      fm.set(lerpS(bay, 0.5));
      const u = side * (fm.hw - 0.2);
      carbonG.box(fm.m(u, 9.0, 0, 0.14, 2.3, 3.4));
      for (let k = 0; k < 6; k++) {
        steel.box(fm.m(side * (fm.hw - 0.3), 8.1 + k * 0.36, 0, 0.2, 0.07, 3.1, 0, 0, side * 0.55));
      }
    }

    // control-gallery windows in the recessed panel, on the bays without a grille (full detail only)
    if (!lite && bi % 3 === 0) {
      for (const side of [-1, 1] as const) {
        fm.set(lerpS(bay, 0.5));
        const half = Math.min(2.6, len * 0.36);
        const pane = (d0: number, d1: number, h0: number, h1: number, inset: number, pl: Poly): void => {
          const u = side * (fm.hw - inset);
          pl.quad(fm.p(u, h0, d0), fm.p(u, h0, d1), fm.p(u, h1, d1), fm.p(u, h1, d0), lane(fm));
        };
        pane(-half - 0.18, half + 0.18, 8.2, 10.0, 0.09, carb);
        const lit = (bi / 3 + (side > 0 ? 1 : 0)) % 3;
        for (let k = 0; k < 3; k++) {
          const d0 = -half + (k * 2 * half) / 3 + 0.07;
          const d1 = d0 + (2 * half) / 3 - 0.14;
          const on = lit === 2 ? k === 1 : true;
          pane(d0, d1, 8.4, 9.8, 0.11, on ? (lit === 1 ? cool : warm) : field);
          if (on) pane(d0, d1, 8.98, 9.04, 0.125, carb);
        }
        steel.box(fm.m(side * (fm.hw - 0.2), 8.08, 0, 0.3, 0.12, 2 * half + 0.6));
        steel.box(fm.m(side * (fm.hw - 0.2), 10.12, 0, 0.3, 0.1, 2 * half + 0.6));
      }
    }

    // valve station with handwheel on the wall pipe (every fifth bay at high detail, alternating sides)
    if (bi % (dens >= 0.7 ? 5 : tiny ? 14 : 8) === 2) {
      const side = (bi / 4) % 2 < 1 ? 1 : -1;
      fm.set(lerpS(bay, 0.45));
      const u = side * (fm.hw - 0.62);
      darkG.cyl(fm.m(u, PIPE_H - 0.5, 0), 0.52, 0.52, 1.0, 8, 'both');
      steel.cyl(fm.m(u, PIPE_H + 0.5, 0), 0.3, 0.26, 0.75, 8, 'both');
      steel.cyl(fm.m(u, PIPE_H + 1.25, 0), 0.05, 0.05, 0.95, 6, 'both');
      hazardG.torus(fm.m(u, PIPE_H + 2.2, 0), 0.58, 0.06, 10, 3);
      hazardG.box(fm.m(u, PIPE_H + 2.2, 0, 1.2, 0.05, 0.06));
      hazardG.box(fm.m(u, PIPE_H + 2.2, 0, 0.06, 0.05, 1.2));
      for (const dd of [-0.62, 0.62]) {
        steel.cyl(fm.m(u, PIPE_H, dd, 1, 1, 1, 0, -Math.PI / 2, 0), 0.5, 0.5, 0.1, 6, 'both');
      }
      refs.valves++;
    }

    // ladders from the water to the catwalk
    if (ladderBays.has(bi) && !tiny) {
      for (const side of [bi % 2 === 0 ? -1 : 1] as const) {
        fm.set(lerpS(bay, 0.88));
        const u = side * (fm.hw - 0.3);
        for (const dd of [-0.25, 0.25]) steel.box(fm.m(u, DECK_H / 2 + 0.2, dd, 0.08, DECK_H + 0.8, 0.07));
        const rn = Math.max(6, Math.round(10 * dens));
        for (let k = 0; k < rn; k++) steel.box(fm.m(u, 0.4 + (k * (DECK_H - 0.2)) / (rn - 1), 0, 0.06, 0.05, 0.5));
        refs.ladders++;
      }
    }
  });

  // ── catwalks ──
  buildCatwalks(env, run, ctx.layout.startS, rnd);
  return refs;
}

function buildCatwalks(env: Env, run: Run, startS: number, rnd: () => number): void {
  const ctx = env.ctx;
  const f0 = new TF(ctx);
  const f1 = new TF(ctx);
  const fm = new TF(ctx);
  const deck = env.g('paintedSteel');
  const rail = env.g('hazard');
  const dark = env.g('darkConcrete');
  const rustG = env.g('rustSteel');
  const glass = env.p('glass', false);
  const dens = ctx.q.density;
  const lite = dens < 0.7;
  const bays = bayList(run);
  const spans = catwalkSpans(run, startS);
  const wallP = (f: TF, side: number, inset: number, h: number): V3 => f.p(side * (f.hw - inset), h, 0);
  for (const [sa, sb] of spans) {
    const samples = sSamples(sa, sb, run.straight ? sb - sa : 8);
    for (const side of [-1, 1] as const) {
      for (let q = 0; q + 1 < samples.length; q++) {
        f0.set(samples[q]!); f1.set(samples[q + 1]!);
        const L = (inset: number, h: number): [V3, V3] => [wallP(f0, side, inset, h), wallP(f1, side, inset, h)];
        let [a, b] = L(DECK_W / 2, DECK_H - 0.06);
        beamWorld(deck, a, b, DECK_W, 0.1);
        [a, b] = L(0.45, DECK_H - 0.3);
        beamWorld(dark, a, b, 0.18, 0.3);
        [a, b] = L(DECK_W - 0.45, DECK_H - 0.3);
        beamWorld(dark, a, b, 0.18, 0.3);
        [a, b] = L(DECK_W - 0.05, DECK_H + 0.1);
        beamWorld(dark, a, b, 0.05, 0.18);
        [a, b] = L(DECK_W - 0.07, DECK_H + 1.1);
        beamWorld(rail, a, b, 0.08, 0.08);
        [a, b] = L(DECK_W - 0.07, DECK_H + 0.62);
        beamWorld(rail, a, b, 0.06, 0.06);
      }
    }
  }
  // posts, brackets, puddles per bay inside the spans
  const inSpan = (s: number): boolean => spans.some(([a, b]) => s > a + 0.5 && s < b - 0.5);
  const post = (s: number, side: number): void => {
    fm.set(s);
    rail.box(fm.m(side * (fm.hw - (DECK_W - 0.07)), DECK_H + 0.55, 0, 0.08, 1.2, 0.08));
  };
  bays.forEach((bay, bi) => {
    for (const side of [-1, 1] as const) {
      for (const t of [0.5, 1.0]) {
        const s = lerpS(bay, t);
        if (t === 1.0 && bi + 2 < bays.length) continue; // the next bay posts its own start
        if (inSpan(s)) post(s, side);
      }
      const sBr = lerpS(bay, 0.5);
      if (inSpan(sBr) && (!lite || bi % 2 === 0)) {
        fm.set(sBr);
        const a = wallP(fm, side, 0.08, DECK_H - 1.8);
        const b = wallP(fm, side, DECK_W - 0.3, DECK_H - 0.3);
        strutWorld(rustG, a, b, 0.16);
      }
      // puddles on the deck
      if (inSpan(lerpS(bay, 0.3)) && rnd() < 0.55 * Math.min(1, dens + 0.4)) {
        fm.set(lerpS(bay, 0.2 + rnd() * 0.6));
        const cu = side * (fm.hw - DECK_W / 2 + (rnd() - 0.5) * 0.5);
        const rx = 0.35 + rnd() * 0.3; const rz = 0.8 + rnd() * 0.9;
        const ring: V3[] = [];
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          ring.push(fm.p(cu + Math.cos(a) * rx, DECK_H + 0.012, Math.sin(a) * rz));
        }
        glass.face(ring, fm.x, fm.y + 30, fm.z);
      }
    }
  });
}

