/**
 * Destructible visuals: breakable boxes (width across the channel x height x depth) standing on the water at
 * (branch, s, u). Each lives in its own Group and is hidden when `world.destroyed[i] === 1` (index into
 * layout.destructibles); the smash VFX are another package's job. A destroyed timber/stone prop leaves a few
 * low pieces of debris that bob on the water. Rafts and floating wreckage ride the waves where their hitboxes are
 * (floating.ts); piers, scaffolds, barricades and masonry are fixed architecture and stay put.
 *
 * Assumed placement (matches the physics box): footprint centred on (s, u), base at the surface (+h), the
 * box rises `height` above it.
 */
import { kowloonDestructibleLook } from '../kowloon/looks/destructibles';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import type { DestructibleDef } from '../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { FloatSet } from './floating';
import { GroupSink, LFrame, Owned, strut, TAU } from './propGeo';

interface D {
  ctx: BuildContext;
  def: DestructibleDef;
  sink: GroupSink;
  F: LFrame;
  rnd: () => number;
  solaris: boolean;
  W: number; Hh: number; Dp: number;
  base: THREE.Matrix4;
}

// ───────────────────────────── scaffold ─────────────────────────────

function scaffold(d: D): void {
  const { W, Hh, Dp, F, sink, rnd } = d;
  // Solaris: lashed timber. Ironvale: bolted steel tube scaffold with timber decking.
  const timber = sink.surface('timber');
  const frame = d.solaris ? timber : sink.surface('rustSteel');
  const brace = d.solaris ? timber : sink.surface('paintedSteel');
  const rope = d.solaris ? sink.surface('sand', false) : sink.surface('titanium', false);
  const iron = sink.surface('rustSteel');
  const pt = d.solaris ? 0.22 : 0.15;
  const nCols = Math.max(2, Math.round(W / 2.4) + 1);
  const zr = Math.max(0.3, Dp / 2 - 0.15);
  const rows = Dp > 0.9 ? [-zr, zr] : [0];
  const nLev = Math.max(2, Math.round(Hh / 1.25));
  const yb = -0.7;

  const xs: number[] = [];
  for (let i = 0; i < nCols; i++) xs.push(-W / 2 + 0.15 + (i / (nCols - 1)) * (W - 0.3));
  for (const z of rows) {
    for (const x of xs) {
      const lean = (rnd() - 0.5) * 0.02;
      frame.box(F.m(x, (Hh + yb) / 2 + 0.05, z, pt, Hh - yb + 0.1, pt, 0, lean, lean));
    }
    for (let k = 1; k <= nLev; k++) {
      const y = (k / nLev) * Hh - 0.2;
      frame.box(F.m(0, y, z, W - 0.1, 0.13, 0.17));
      for (const x of xs) rope.box(F.m(x, y, z, pt + 0.05, 0.07, pt + 0.05));
      // X braces in every bay of this level
      const yPrev = ((k - 1) / nLev) * Hh - 0.2;
      for (let i = 0; i < nCols - 1; i++) {
        const dir = (i + k) % 2;
        strut(brace, d.base, xs[i + (dir ? 1 : 0)]!, k === 1 ? 0 : yPrev, z + 0.11, xs[i + (dir ? 0 : 1)]!, y, z + 0.11, 0.09);
      }
    }
  }
  // side braces and cross ties along the depth
  for (const x of [xs[0]!, xs[nCols - 1]!]) {
    if (rows.length === 2) {
      for (let k = 1; k <= nLev; k++) frame.box(F.m(x, (k / nLev) * Hh - 0.2, 0, 0.14, 0.14, Dp - 0.2));
      strut(brace, d.base, x, 0, rows[0]!, x, Hh - 0.2, rows[1]!, 0.09);
    }
  }
  // decking: planks across the top, a half landing at mid height
  const planks = Math.max(3, Math.round(Dp / 0.3));
  for (let i = 0; i < planks; i++) {
    const z = -Dp / 2 + 0.1 + ((i + 0.5) / planks) * (Dp - 0.2);
    timber.box(F.m(0, Hh - 0.04 + rnd() * 0.02, z, W + 0.2, 0.08, (Dp - 0.2) / planks - 0.03));
    timber.box(F.m(-W / 2 + 1.3, Hh * 0.5 - 0.04, z, 2.6, 0.08, (Dp - 0.2) / planks - 0.03));
  }
  // brackets and a ladder
  for (const x of [xs[1] ?? 0, xs[nCols - 2] ?? 0]) iron.box(F.m(x, Hh - 0.15, rows[0]!, 0.32, 0.2, 0.28));
  const zl = rows[rows.length - 1]! + 0.14;
  if (d.solaris) {
    rope.box(F.m(xs[0]! + 0.5, Hh * 0.5, zl, 0.04, Hh, 0.04));
    rope.box(F.m(xs[0]! + 0.9, Hh * 0.5, zl, 0.04, Hh, 0.04));
  } else {
    for (let y = 0.5; y < Hh; y += 0.45) iron.box(F.m(xs[0]! + 0.7, y, zl, 0.4, 0.04, 0.04));
  }
}

// ───────────────────────────── timber jetty ─────────────────────────────

function jetty(d: D): void {
  const { Hh, sink, rnd, ctx } = d;
  // the walkway runs along its longer horizontal dimension: rotate the frame when depth > width
  const swap = d.Dp > d.W;
  const F = swap ? new LFrame() : d.F;
  if (swap) F.base.copy(d.base).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
  const W = swap ? d.Dp : d.W;
  const Dp = swap ? d.W : d.Dp;
  const timber = sink.surface('timber');
  const dark = sink.surface('darkConcrete');
  const iron = sink.surface('rustSteel');
  const rope = sink.surface('sand', false);
  const seg = Math.max(6, Math.round(9 * ctx.q.detail));
  const nB = Math.max(2, Math.round(W / 2.4) + 1);
  const zr = Math.max(0.3, Dp / 2 - 0.3);
  const rowsZ = Dp > 5 ? [-zr, 0, zr] : [-zr, zr];
  for (let i = 0; i < nB; i++) {
    const x = -W / 2 + 0.25 + (i / (nB - 1)) * (W - 0.5);
    for (const z of rowsZ) {
      timber.cyl(F.m(x + (rnd() - 0.5) * 0.06, -1.6, z), 0.2, 0.17, Hh + 1.45, seg, 'both');
      iron.cyl(F.m(x, Hh - 0.55, z), 0.215, 0.215, 0.07, seg, 'none');
      dark.cyl(F.m(x, -0.45, z), 0.215, 0.2, 0.9, seg, 'none'); // wet band
    }
    timber.box(F.m(x, Hh - 0.3, 0, 0.26, 0.26, Dp - 0.1)); // bent cap
  }
  for (const z of rowsZ) timber.box(F.m(0, Hh - 0.5, z, W, 0.22, 0.2));
  // deck planks across the walkway; boards over 4 m are butt-jointed at a staggered position
  const n = Math.max(6, Math.round(W / 0.34));
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + ((i + 0.5) / n) * W;
    const w = W / n - 0.035;
    const y = Hh - 0.08 + rnd() * 0.02;
    if (Dp > 4) {
      const cut = (rnd() - 0.5) * Dp * 0.5;
      const a = Dp / 2 + cut - 0.015;
      const b = Dp / 2 - cut - 0.015;
      timber.box(F.m(x, y, -Dp / 2 + a / 2, w, 0.09, a));
      timber.box(F.m(x, y, Dp / 2 - b / 2, w, 0.09, b));
    } else {
      timber.box(F.m(x, y, 0, w, 0.09, Dp - 0.02 - rnd() * 0.1));
    }
  }
  // kerb rails, bollards and rope fenders
  for (const z of [-Dp / 2 + 0.06, Dp / 2 - 0.06]) timber.box(F.m(0, Hh + 0.06, z, W, 0.12, 0.12));
  for (let i = 0; i < nB; i += 2) {
    const x = -W / 2 + 0.25 + (i / (nB - 1)) * (W - 0.5);
    iron.cyl(F.m(x, Hh, zr), 0.14, 0.11, 0.38, 8, 'top');
    rope.torus(F.m(x, -0.15, -zr - 0.25, 1, 1, 1, 0, Math.PI / 2), 0.3, 0.07, 10, 4);
  }
}

// ───────────────────────────── barricade ─────────────────────────────

function barricade(d: D): void {
  const { W, Hh, Dp, F, sink, solaris, rnd } = d;
  const hazard = sink.surface('hazard');
  const dark = sink.surface('carbon');
  if (solaris) {
    // painted timber festival barrier on log floats
    const timber = sink.surface('timber');
    const iron = sink.surface('rustSteel');
    for (const z of [-Dp * 0.3, Dp * 0.3]) {
      timber.cyl(F.m(-W / 2 - 0.2, -0.3, z, 1, 1, 1, 0, 0, -Math.PI / 2), 0.28, 0.28, W + 0.4, 9, 'both');
    }
    const nP = Math.max(3, Math.round(W / 1.9) + 1);
    for (let i = 0; i < nP; i++) {
      const x = -W / 2 + 0.2 + (i / (nP - 1)) * (W - 0.4);
      timber.box(F.m(x, Hh / 2 - 0.1, 0, 0.22, Hh + 0.2, 0.22));
      iron.box(F.m(x, Hh * 0.5, 0.12, 0.28, 0.08, 0.06));
    }
    for (const f of [0.32, 0.68, 0.98]) {
      const y = Hh * f - 0.12;
      const segs = Math.max(4, Math.round(W / 0.9));
      for (let i = 0; i < segs; i++) {
        const x = -W / 2 + (i + 0.5) * (W / segs);
        (i % 2 ? dark : hazard).box(F.m(x, y, 0.0, W / segs - 0.01, 0.3, 0.14));
      }
    }
    strut(timber, d.base, -W / 2 + 0.2, 0, 0.14, W / 2 - 0.2, Hh, 0.14, 0.12);
    strut(timber, d.base, W / 2 - 0.2, 0, 0.14, -W / 2 + 0.2, Hh, 0.14, 0.12);
    return;
  }
  // Ironvale: jersey barriers with hazard-striped tops, steel pipe rail and a warning panel
  const conc = sink.surface('concrete');
  const steel = sink.surface('paintedSteel');
  const bh = Hh * 0.62;
  const nB = Math.max(2, Math.ceil(W / 2.3));
  const bw = W / nB;
  const prof = [-Dp * 0.5, -0.8, Dp * 0.5, -0.8, Dp * 0.5, 0, Dp * 0.34, bh * 0.28, Dp * 0.18, bh, -Dp * 0.18, bh, -Dp * 0.34, bh * 0.28, -Dp * 0.5, 0];
  for (let i = 0; i < nB; i++) {
    const x = -W / 2 + (i + 0.5) * bw;
    conc.prism(F.m(x, 0, 0, 1, 1, 1, Math.PI / 2), prof, bw - 0.06);
    for (let k = 0; k < 4; k++) {
      (k % 2 ? dark : hazard).box(F.m(x - bw / 2 + (k + 0.5) * (bw / 4), bh + 0.012, 0, bw / 4 - 0.01, 0.026, Dp * 0.34));
    }
    // weeping stain
    if (rnd() < 0.7) dark.box(F.m(x + (rnd() - 0.5) * bw * 0.6, bh * 0.45, Dp * 0.34 + 0.005, 0.12, bh * 0.5, 0.02));
  }
  const nPost = Math.max(2, Math.round(W / 2.3) + 1);
  for (let i = 0; i < nPost; i++) {
    const x = -W / 2 + 0.15 + (i / (nPost - 1)) * (W - 0.3);
    steel.box(F.m(x, (bh + Hh) / 2, 0, 0.14, Hh - bh, 0.14));
  }
  steel.cyl(F.m(-W / 2, Hh - 0.08, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.07, 0.07, W, 8, 'both');
  steel.cyl(F.m(-W / 2, (bh + Hh) / 2, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.05, 0.05, W, 8, 'both');
  hazard.box(F.m(0, bh + (Hh - bh) * 0.5, 0.1, Math.min(2.6, W * 0.3), Math.max(0.3, (Hh - bh) * 0.7), 0.05));
}

// ───────────────────────────── debris raft ─────────────────────────────

function raft(d: D): void {
  const { W, Hh, Dp, F, sink, rnd, ctx } = d;
  const timber = sink.surface('timber');
  const iron = sink.surface('rustSteel');
  const rope = sink.surface('sand', false);
  const paint = d.solaris ? sink.surface('terracotta') : sink.surface('paintedSteel');
  const barrel = d.solaris ? timber : iron; // Ironvale: steel oil drums
  const seg = Math.max(7, Math.round(10 * ctx.q.detail));
  // floor planks
  const rows = Math.max(4, Math.round(Dp / 0.34));
  for (let i = 0; i < rows; i++) {
    const z = -Dp / 2 + ((i + 0.5) / rows) * Dp;
    const x0 = (rnd() - 0.5) * W * 0.3;
    const lw = W / 2 + x0 - 0.02;
    timber.box(F.m(-W / 2 + lw / 2, 0.06 + rnd() * 0.03, z, lw, 0.1, Dp / rows - 0.03, (rnd() - 0.5) * 0.04));
    timber.box(F.m(W / 2 - (W - lw - 0.04) / 2, 0.06 + rnd() * 0.03, z, W - lw - 0.04, 0.1, Dp / rows - 0.03, (rnd() - 0.5) * 0.04));
  }
  // cross boards and battens
  for (let i = 0; i < 4; i++) timber.box(F.m(-W / 2 + (i + 0.5) * (W / 4), 0.17, 0, 0.22, 0.09, Dp * 0.95));
  // barrels (standing and lying), crates
  const nBar = Math.max(3, Math.round((W * Dp) / 3.6));
  for (let i = 0; i < nBar; i++) {
    const x = (rnd() - 0.5) * (W - 1);
    const z = (rnd() - 0.5) * (Dp - 0.8);
    const bh = Math.min(Hh, 0.9);
    if (rnd() < 0.65) {
      barrel.cyl(F.m(x, 0.2, z), 0.36, 0.36, bh, seg, 'both');
      iron.cyl(F.m(x, 0.2 + bh * 0.2, z), 0.375, 0.375, 0.07, seg, 'none');
      iron.cyl(F.m(x, 0.2 + bh * 0.72, z), 0.375, 0.375, 0.07, seg, 'none');
    } else {
      paint.cyl(F.m(x - 0.45, 0.45, z, 1, 1, 1, rnd() * TAU, 0, Math.PI / 2), 0.34, 0.34, 0.9, seg, 'both');
    }
  }
  for (let i = 0; i < 3; i++) {
    const s = 0.55 + rnd() * 0.3;
    timber.box(F.m((rnd() - 0.5) * (W - 1.4), 0.22 + s / 2, (rnd() - 0.5) * (Dp - 1.4), s, s, s, rnd() * 3));
  }
  // boards sticking out, rope coil
  for (let i = 0; i < 3; i++) {
    timber.box(F.m((rnd() - 0.5) * W * 0.8, 0.4 + rnd() * 0.4, (rnd() - 0.5) * Dp * 0.8, 1.6 + rnd(), 0.07, 0.24, rnd() * 3, 0, (rnd() - 0.5) * 0.5));
  }
  rope.torus(F.m(W * 0.3, 0.2, -Dp * 0.2), 0.3, 0.07, 10, 4);
  // floats: logs lashed under the edges
  for (const z of [-Dp / 2 + 0.1, Dp / 2 - 0.1]) {
    timber.cyl(F.m(-W / 2 + 0.1, -0.12, z, 1, 1, 1, 0, 0, -Math.PI / 2), 0.2, 0.2, W - 0.2, 8, 'both');
  }
}

// ───────────────────────────── masonry gate ─────────────────────────────

function masonry(d: D): void {
  const { W, Hh, Dp, F, sink, rnd, solaris } = d;
  // Solaris: ancient limestone arcade with marble voussoirs. Ironvale: block-concrete bulkhead with steel
  // bands and a hazard-striped cornice (same arch carving).
  const lime = sink.surface(solaris ? 'limestone' : 'concrete');
  const marble = sink.surface(solaris ? 'marble' : 'darkConcrete');
  const plaster = sink.surface(solaris ? 'plaster' : 'concrete');
  const sand = sink.surface(solaris ? 'sand' : 'darkConcrete');
  const steel = sink.surface('rustSteel');
  const hazard = sink.surface('hazard');
  const pw = Math.max(1.3, Math.min(W * 0.16, 3.2));
  const span = W - 2 * pw;
  const course = 0.72;

  // plinth + end piers (staggered ashlar courses) with capital blocks
  lime.box(F.m(0, 0.35, 0, W + 0.3, 0.9, Dp + 0.2));
  const nC = Math.max(3, Math.round((Hh - 1) / course));
  const ch = (Hh - 0.9 - 0.5) / nC;
  for (const sgn of [-1, 1]) {
    const cx = sgn * (W / 2 - pw / 2);
    for (let c = 0; c < nC; c++) {
      const y = 0.8 + (c + 0.5) * ch;
      if (c % 2) {
        lime.box(F.m(cx - pw * 0.24, y, 0, pw * 0.5 - 0.03, ch - 0.04, Dp - 0.02 * c));
        lime.box(F.m(cx + pw * 0.26, y, 0, pw * 0.46 - 0.03, ch - 0.04, Dp));
      } else {
        lime.box(F.m(cx, y, 0, pw - 0.03, ch - 0.04, Dp));
      }
    }
    marble.box(F.m(cx, Hh - 0.28, 0, pw + 0.3, 0.5, Dp + 0.3));
    marble.box(F.m(cx, Hh - 0.62, 0, pw + 0.12, 0.14, Dp + 0.12));
  }

  // arcade: bays of ~9 m, each with a carved arch (voussoirs + keystone) on a recessed tympanum
  const nA = Math.max(1, Math.round(span / 9));
  const bw = span / nA;
  const ra = Math.min(bw / 2 - 0.4, (Hh - 2.4) * 0.8);
  const springY = Hh - 1.2 - ra - 0.55;
  const wallTop = Math.max(1.6, Math.min(springY, Hh - 1.6));
  const nW = Math.max(2, Math.round((wallTop - 0.8) / course));
  const wh = (wallTop - 0.8) / nW;
  for (let c = 0; c < nW; c++) {
    const y = 0.8 + (c + 0.5) * wh;
    const nb = Math.max(2, Math.round(span / 1.5));
    const bl = span / nb;
    for (let i = 0; i < nb; i++) {
      const x0 = -span / 2 + (c % 2 ? (i - 0.5) * bl : i * bl);
      const a = Math.max(-span / 2, x0);
      const b = Math.min(span / 2, x0 + bl);
      if (b - a < 0.3) continue;
      lime.box(F.m((a + b) / 2, y, 0, b - a - 0.03, wh - 0.04, Dp * (0.88 + rnd() * 0.06)));
    }
  }
  const upper = Hh - 0.5 - wallTop;
  if (upper > 0.2) sand.box(F.m(0, wallTop + upper / 2, 0, span, upper, Dp * 0.82));
  if (ra > 0.8 && springY > 0.8) {
    for (let k = 0; k < nA; k++) {
      const cx = -span / 2 + (k + 0.5) * bw;
      const nV = Math.max(9, Math.round(ra * 2.2) | 1);
      const rin = ra;
      const rout = ra + 0.55;
      plaster.box(F.m(cx, springY + rin * 0.5, 0, rin * 2, rin, Dp * 0.62));
      for (let i = 0; i < nV; i++) {
        const a = ((i + 0.5) / nV) * Math.PI;
        const rm = (rin + rout) / 2;
        const tw = ((Math.PI * rm) / nV) * 0.94;
        const key = i === (nV - 1) / 2;
        marble.box(F.m(cx + Math.cos(a) * rm, springY + Math.sin(a) * rm, 0, 0.55 * (key ? 1.35 : 1), tw, Dp * (key ? 1.08 : 1), 0, 0, a));
      }
      marble.box(F.m(cx, springY - 0.1, 0, rin * 2 + 1.1, 0.2, Dp + 0.1));
    }
  }
  // inter-bay piers carry through the wall
  for (let k = 1; k < nA; k++) {
    const x = -span / 2 + k * bw;
    lime.box(F.m(x, Hh / 2 - 0.2, 0, 1.0, Hh - 0.9, Dp * 1.04));
    marble.box(F.m(x, Hh - 0.8, 0, 1.4, 0.3, Dp * 1.1));
  }
  // top cornice
  marble.box(F.m(0, Hh - 0.25, 0, W + 0.4, 0.5, Dp + 0.3));
  marble.box(F.m(0, Hh - 0.55, 0, W + 0.2, 0.1, Dp + 0.18));
  if (!solaris) {
    // steel tie bands around the bulkhead and a hazard-striped cornice front
    for (const f of [0.28, 0.6]) steel.box(F.m(0, Hh * f, 0, W + 0.1, 0.2, Dp + 0.08));
    const n = Math.max(6, Math.round(W / 0.6));
    for (let i = 0; i < n; i += 2) hazard.box(F.m(-W / 2 + (i + 0.5) * (W / n), Hh - 0.25, Dp / 2 + 0.16, W / n - 0.01, 0.4, 0.03));
  }
}

// ───────────────────────────── debris ─────────────────────────────

function debris(d: D, sink: GroupSink): void {
  const { W, Dp, F, rnd, def } = d;
  const stone = def.kind === 'masonry';
  const timber = sink.surface(stone ? (d.solaris ? 'limestone' : 'concrete') : 'timber');
  const n = stone ? 7 : 10;
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * W * 0.9;
    const z = (rnd() - 0.5) * Math.max(Dp, 2.4);
    if (stone) {
      const s = 0.4 + rnd() * 0.5;
      timber.box(F.m(x, 0.04, z, s * 1.4, s * 0.7, s, rnd() * TAU, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4));
    } else {
      timber.box(F.m(x, 0.04, z, 1.0 + rnd() * 2.2, 0.07, 0.22 + rnd() * 0.12, rnd() * TAU, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.15));
    }
  }
  if (def.kind === 'raft' || def.kind === 'pier') {
    const iron = sink.surface('rustSteel');
    for (let i = 0; i < 2; i++) iron.cyl(F.m((rnd() - 0.5) * W * 0.5, -0.1, (rnd() - 0.5) * Dp, 1, 1, 1, rnd() * TAU, 0, Math.PI / 2), 0.3, 0.3, 0.8, 8, 'both');
  }
}

// ───────────────────────────── module ─────────────────────────────

interface Entry {
  group: THREE.Group;
  debris: THREE.Group;
  phase: number;
  /** The standing prop floats (a raft) / its wreckage floats (anything but stone). */
  floats: boolean;
  wreckFloats: boolean;
}

export const buildDestructibles: SceneryModule = (ctx) => {
  const defs = ctx.layout.destructibles;
  if (defs.length === 0) return;
  const owned = new Owned();
  const entries: Entry[] = [];
  const solaris = ctx.layout.id === 'solaris';
  const float = new FloatSet(ctx, defs.length);

  defs.forEach((def, i) => {
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    float.set(i, def, fr.x, fr.y, fr.z);
    const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
    const rnd = ctx.rng(`destructible:${i}`);
    const sink = owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow));
    const d: D = { ctx, def, sink, F, rnd, solaris, W: def.width, Hh: def.height, Dp: def.depth, base: F.base };
    // a course may bring its own looks (same box): Kowloon's glass, stall fronts, bamboo and barriers
    const own = ctx.layout.id === 'kowloon' ? kowloonDestructibleLook(d) : null;
    if (!own) switch (def.kind) {
      case 'scaffold': scaffold(d); break;
      case 'pier': jetty(d); break;
      case 'barricade': barricade(d); break;
      case 'raft': raft(d); break;
      case 'masonry': masonry(d); break;
    }
    const group = sink.flush(`destructible:${i}:${def.kind}`);
    if (own) for (const mesh of own.body) group.add(mesh);
    ctx.root.add(group);
    owned.object(group);

    const dSink = owned.sink(new GroupSink(ctx.materials, false));
    if (!own) debris(d, dSink);
    const dg = dSink.flush(`destructible:${i}:debris`);
    if (own) for (const mesh of own.debris) dg.add(mesh);
    dg.visible = false;
    ctx.root.add(dg);
    owned.object(dg);
    entries.push({
      group, debris: dg, phase: rnd() * TAU, floats: def.kind === 'raft', wreckFloats: def.kind !== 'masonry',
    });
  });

  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const gone = world !== null && world.destroyed[i] === 1;
        if (e.group.visible === gone) e.group.visible = !gone;
        if (e.debris.visible !== gone) e.debris.visible = gone;
        // the geometry is in world space under a group at the origin: the group's y IS the wave offset
        if (gone) e.debris.position.y = (e.wreckFloats ? float.clamped(i, time) : 0) + 0.05 * Math.sin(time * 1.8 + e.phase);
        else if (e.floats) e.group.position.y = float.clamped(i, time);
      }
    },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
