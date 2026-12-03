/**
 * Obstacle visuals. An obstacle is a solid vertical cylinder (radius, height) standing on the water at
 * (branch, s, u): every visual here fills that footprint (bases reach the full radius, shafts at least 75%)
 * and tops out at `height` above the base.
 *
 * Style follows layout.id (Solaris: marble / limestone / bronze; Ironvale: poured concrete / rusted steel).
 * Obstacles without `catastrophe` are merged into the kit; with one they are Groups shown at phase 2.
 */
import { kowloonObstacleLook } from '../kowloon/looks/obstacles';
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import type { ObstacleDef } from '../../../core/types';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import {
  bandArc, flatCyl, GroupSink, KitSink, LFrame, Owned, rockBlob, strut, TAU, type Sink,
} from './propGeo';
import { BRIDGE, layoutHasRailBridge } from '../ironvale/gorgeBridgeSpec'; // sector:gorge
import { buildPylonLegs, buildPylonStump } from '../ironvale/gorgeBridgeGeo'; // sector:gorge

interface O {
  ctx: BuildContext;
  def: ObstacleDef;
  sink: Sink;
  /** Frame at the water surface under the obstacle centre, world aligned (yaw 0). */
  F: LFrame;
  /** Same origin, local -Z along the track direction (+X right). */
  Ft: LFrame;
  /** +1 when the centreline lies to the local right of the obstacle (u < 0), else -1. */
  toward: number;
  rnd: () => number;
  solaris: boolean;
  R: number; H: number;
  /** Water level (world Y) for the terrain materials' wet band. */
  waterY: number;
  /** Extra depth below the surface so nothing floats above a seabed. */
  depth: number;
  seed: number;
  extras: THREE.Object3D[];
  fires: Array<{ x: number; y: number; z: number }>;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ───────────────────────────── columns ─────────────────────────────

/** Fluted shaft: rows bottom->top, `nFl` flutes, entasis; a broken shaft ends in a slanted ragged fracture. */
function flutedShaft(
  g: GeoBuilder, o: O, y0: number, y1: number, rs: number, nFl: number, broken: boolean,
): void {
  const ts = [0, 0.025, 0.07, 0.3, 0.55, 0.8, 0.93, 0.975, 1];
  const cols = nFl * 3 + 1;
  const pts = new Float32Array(ts.length * cols * 3);
  const a0 = o.rnd() * TAU;
  const D = Math.min(2.2, (y1 - y0) * 0.3);
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const rb = rs * (1 - 0.12 * t + 0.03 * Math.sin(Math.PI * t));
    const fd = 0.055 * smooth(0.0, 0.07, t) * (1 - smooth(0.93, 1.0, t));
    for (let j = 0; j < cols; j++) {
      const a = (j / (cols - 1)) * TAU;
      const r = rb * (1 - fd * (0.5 + 0.5 * Math.cos(nFl * a)));
      let yTop = y1;
      if (broken) {
        const n = fbm3(Math.cos(a) * 2 + o.seed, Math.sin(a) * 2, o.seed * 0.7, 2) - 0.5;
        yTop = y1 - Math.max(0, 0.5 * D * (1 - Math.cos(a - a0)) + n * 0.5 * D);
      }
      const k = (i * cols + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = y0 + t * (yTop - y0);
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  g.grid(ts.length, cols, pts, { closeCols: true, flip: true }, o.F.base);
}

function columnSolaris(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const marble = sink.surface('marble');
  const lime = sink.surface('limestone');
  const rs = R * 0.8;
  const broken = H < 6.5 || rnd() < 0.28;
  const nFl = Math.max(8, Math.round(16 * ctx.q.detail));
  const seg = Math.max(14, Math.round(26 * ctx.q.detail));

  // submerged foundation drum
  lime.cyl(F.m(0, -o.depth, 0), R * 1.06, R, o.depth + 0.04, seg, 'bottom');

  // base moulding (plinth, torus, scotia)
  const base = [0.01, 0, R, 0, R, 0.3, 0.94 * R, 0.36, 0.98 * R, 0.46, 0.98 * R, 0.5, 0.9 * R, 0.58, 0.86 * R, 0.62, rs * 1.04, 0.66, 0.01, 0.66];
  marble.lathe(F.m(0, 0, 0), base, seg);

  const capH = broken ? 0 : Math.min(1.3 * rs, 0.16 * H);
  const abH = broken ? 0 : 0.34;
  const y0 = 0.64;
  const y1 = H - capH - abH;
  flutedShaft(marble, o, y0, y1, rs, nFl, broken);

  // weathered joint bands (drum joints) along the shaft
  const bands = Math.max(2, Math.floor((y1 - y0) / 2.6));
  for (let k = 1; k <= bands; k++) {
    const t = k / (bands + 1);
    const r = rs * (1 - 0.12 * t + 0.03 * Math.sin(Math.PI * t));
    lime.cyl(F.m(0, y0 + t * (y1 - y0) - 0.06, 0), r * 1.02, r * 1.02, 0.12, seg, 'none');
  }

  if (!broken) {
    // Corinthian capital: astragal, flaring bell, volutes and abacus
    const cy = y1;
    const cap = [
      0.01, 0, rs * 0.96, 0, rs * 0.96, 0.1, rs * 1.04, 0.14, rs * 1.04, 0.22, rs * 0.92, 0.27,
      rs * 0.98, 0.3, rs * 1.08, capH * 0.45, rs * 1.24, capH * 0.8, rs * 1.28, capH, 0.01, capH,
    ];
    marble.lathe(F.m(0, cy, 0), cap, seg);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + Math.PI / 8;
      marble.sphere(F.m(Math.cos(a) * rs * 1.28, cy + capH * 0.86, Math.sin(a) * rs * 1.28, 0.17 * rs, 0.2 * rs, 0.17 * rs), 8, 5);
    }
    // leaf ribs
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      lime.box(F.m(Math.cos(a) * rs * 1.09, cy + capH * 0.42, Math.sin(a) * rs * 1.09, 0.2 * rs, capH * 0.5, 0.06, -a, 0, 0));
    }
    flatCyl(marble, F.m(0, H - abH, 0, 1, 1, 1, Math.PI / 8), rs * 1.35, rs * 1.38, abH, 8);
  } else {
    // ragged cap plug just under the lowest rim point + rubble drums at the foot
    marble.cyl(F.m(0, H - 1.0, 0), rs * 0.78, rs * 0.78, 0.04, 12, 'top');
    for (let k = 0; k < 4; k++) {
      const a = rnd() * TAU;
      const d = R * (0.55 + rnd() * 0.45);
      lime.box(F.m(Math.cos(a) * d, 0.18 + rnd() * 0.2, Math.sin(a) * d, 0.5 + rnd() * 0.6, 0.4 + rnd() * 0.4, 0.5 + rnd() * 0.6, rnd() * 3, rnd() * 0.5, rnd() * 0.5));
    }
  }
}

function columnIronvale(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const conc = sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const steel = sink.surface('rustSteel');
  const hazard = sink.surface('hazard');
  const seg = Math.max(12, Math.round(20 * ctx.q.detail));
  const rTop = R * 0.9;

  // footing with a chamfered foot, shaft, flared head
  conc.cyl(F.m(0, -o.depth, 0), R * 1.12, R * 1.12, o.depth + 0.5, seg, 'bottom');
  conc.cyl(F.m(0, 0.5, 0), R * 1.12, R, 0.35, seg, 'none');
  const headH = Math.min(2.4, H * 0.14);
  conc.cyl(F.m(0, 0.85, 0), R, rTop, H - 0.85 - headH, seg, 'none');
  conc.cyl(F.m(0, H - headH, 0), rTop, R * 1.08, headH, seg, 'both');
  // formwork joints
  for (let y = 2.4; y < H - headH - 0.5; y += 2.4) {
    const t = (y - 0.85) / (H - 0.85 - headH);
    const r = R + (rTop - R) * t;
    conc.cyl(F.m(0, y, 0), r * 1.012, r * 1.012, 0.07, seg, 'none');
  }
  // wet staining at the waterline and weeping streaks
  dark.cyl(F.m(0, -0.5, 0), R * 1.125, R * 1.125, 1.1, seg, 'none');
  const nSt = Math.max(3, Math.round(R * 1.8));
  for (let k = 0; k < nSt; k++) {
    const a = rnd() * TAU;
    const hh = 1 + rnd() * 3.5;
    const r = R * 0.985;
    const top = H - headH - rnd() * 3;
    dark.box(F.m(Math.cos(a) * r, top - hh / 2, Math.sin(a) * r, 0.14 + rnd() * 0.18, hh, 0.1, -a));
  }
  // hazard collar above the water
  const sectors = 12;
  for (let k = 0; k < sectors; k++) {
    const a0 = (k / sectors) * TAU;
    bandArc(k % 2 ? dark : hazard, F.m(0, 1.9, 0), R * 1.003, 0, 0.9, a0, a0 + TAU / sectors, 3);
  }
  // rebar stubs sprouting from the head
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU + rnd() * 0.4;
    const r = R * (0.45 + rnd() * 0.35);
    steel.cyl(F.m(Math.cos(a) * r, H, Math.sin(a) * r, 1, 1, 1, 0, (rnd() - 0.5) * 0.35, (rnd() - 0.5) * 0.35), 0.045, 0.04, 0.3 + rnd() * 0.3, 5, 'top');
  }
}

// ───────────────────────────── pylon ─────────────────────────────

function pylon(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const conc = o.solaris ? sink.surface('limestone') : sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const steel = sink.surface('rustSteel');
  const hazard = sink.surface('hazard');
  const crust = sink.surface('plaster', false);
  const seg = Math.max(12, Math.round(20 * ctx.q.detail));
  const rAt = (y: number): number => R - R * 0.08 * Math.min(1, Math.max(0, (y - 1.1) / Math.max(1, H - 1.5)));

  // bell foot, tapering shaft, domed head
  conc.cyl(F.m(0, -o.depth, 0), R * 1.15, R * 1.1, o.depth, seg, 'bottom');
  conc.cyl(F.m(0, 0, 0), R * 1.1, R, 1.1, seg, 'none');
  conc.cyl(F.m(0, 1.1, 0), R, R * 0.92, H - 1.1 - 0.4, seg, 'none');
  conc.sphere(F.m(0, H - 0.4, 0, R * 0.92, 0.55, R * 0.92), 14, 5, 0, Math.PI / 2);

  // wet band + barnacle crust around the waterline
  dark.cyl(F.m(0, -0.9, 0), R * 1.12, R * 1.1, 1.5, seg, 'none');
  const nB = Math.round(16 * ctx.q.density) + 5;
  for (let k = 0; k < nB; k++) {
    const a = rnd() * TAU;
    const y = -0.7 + rnd() * 1.3;
    const sz = 0.08 + rnd() * 0.13;
    crust.sphere(F.m(Math.cos(a) * R * 1.095, y, Math.sin(a) * R * 1.095, sz, sz * 0.8, sz), 5, 3);
  }

  // rusted collar with bolts and weeping streaks
  const cy = Math.min(H * 0.42, 3.6);
  steel.cyl(F.m(0, cy, 0), rAt(cy) * 1.08, rAt(cy) * 1.08, 0.55, seg, 'both');
  steel.cyl(F.m(0, cy - 0.1, 0), rAt(cy), rAt(cy) * 1.14, 0.1, seg, 'none');
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    steel.box(F.m(Math.cos(a) * rAt(cy) * 1.1, cy + 0.27, Math.sin(a) * rAt(cy) * 1.1, 0.14, 0.14, 0.14, -a));
  }
  for (let k = 0; k < 6; k++) {
    const a = rnd() * TAU;
    const hh = 0.6 + rnd() * 1.4;
    steel.box(F.m(Math.cos(a) * rAt(cy - 0.5) * 1.01, cy - 0.1 - hh / 2, Math.sin(a) * rAt(cy - 0.5) * 1.01, 0.06, hh, 0.1 + rnd() * 0.1, -a));
  }
  // warning chevron band above the collar
  const hy = Math.max(cy + 0.9, 1.9);
  if (hy + 1.2 < H - 0.4) {
    const sectors = 14;
    const rr = rAt(hy + 0.55) * 1.004;
    for (let k = 0; k < sectors; k++) {
      const a0 = (k / sectors) * TAU;
      bandArc(k % 2 ? dark : hazard, F.m(0, hy, 0), rr, 0, 1.1, a0, a0 + TAU / sectors, 3);
    }
  }
  // amber marker lamp on the crown
  sink.emissive('#ffb02e', 3.2).sphere(F.m(0, H + 0.1, 0, 0.22, 0.22, 0.22), 8, 5);
}

// ───────────────────────────── rock spire ─────────────────────────────

function rockSpire(o: O): void {
  const { R, H, F, sink, rnd } = o;
  const body = sink.terrain(o.solaris ? 'limestone' : 'rock', o.waterY);
  const crown = o.solaris ? sink.terrain('rock', o.waterY) : sink.terrain('darkConcrete', o.waterY);
  const stack = [
    { y: -0.2, r: 1.08, ry: 1.6 },
    { y: H * 0.22, r: 1.0, ry: H * 0.27 },
    { y: H * 0.47, r: 0.95, ry: H * 0.27 },
    { y: H * 0.7, r: 0.88, ry: H * 0.25 },
    { y: H * 0.86, r: 0.8, ry: Math.max(0.5, (H - H * 0.86) / 1.3) },
  ];
  stack.forEach((b, i) => {
    const rad = R * b.r;
    const off = R * 0.07;
    rockBlob(
      i === stack.length - 1 ? crown : body,
      F.m((rnd() - 0.5) * 2 * off, b.y, (rnd() - 0.5) * 2 * off, rad, b.ry, rad, rnd() * TAU),
      { seed: o.seed + i * 3.7, seg: 12, rings: 7, amp: 0.24, freq: 1.0, strata: 0.03, detail: o.ctx.q.detail },
    );
  });
  // jutting shelves and fins that stay inside the cylinder
  for (let k = 0; k < 5; k++) {
    const a = rnd() * TAU;
    const y = rnd() * H * 0.6 + 0.8;
    const d = R * (0.55 + rnd() * 0.3);
    const sz = R * (0.2 + rnd() * 0.18);
    const ry = Math.max(0.3, Math.min(sz * (1.1 + rnd() * 1.3), (H - 0.1 - y) / 1.3));
    rockBlob(body, F.m(Math.cos(a) * d, y, Math.sin(a) * d, sz, ry, sz, rnd() * TAU), { seed: o.seed + k * 9.1, seg: 8, rings: 5, amp: 0.3, detail: o.ctx.q.detail });
  }
  // wet base
  rockBlob(sink.terrain('rock', o.waterY), F.m(0, -0.9, 0, R * 1.18, 1.1, R * 1.18), { seed: o.seed * 1.3, seg: 12, rings: 5, amp: 0.2, detail: o.ctx.q.detail });
}

// ───────────────────────────── baffle block ─────────────────────────────

function baffleBlock(o: O): void {
  const { R, H, F, sink, rnd } = o;
  const conc = sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const hazard = sink.surface('hazard');
  const chamfer = Math.min(0.5, H * 0.14);
  flatCyl(conc, F.m(0, -o.depth, 0), R * 1.06, R * 1.06, o.depth + 0.4, 8);
  flatCyl(conc, F.m(0, 0.3, 0), R, R, H - 0.3 - chamfer, 8);
  flatCyl(conc, F.m(0, H - chamfer, 0), R, R * 0.82, chamfer, 8);
  // dark lid with hazard stripes (2.5 cm proud of the lid)
  flatCyl(dark, F.m(0, H - 0.02, 0), R * 0.82, R * 0.82, 0.04, 8);
  const rr = R * 0.78;
  const sw = Math.max(0.35, R * 0.16);
  const ang = rnd() * Math.PI;
  const tr = new THREE.Matrix4();
  const sc = new THREE.Matrix4();
  for (let d = -rr + sw; d < rr; d += sw * 2) {
    const half = Math.sqrt(Math.max(0, rr * rr - d * d)) * 0.97;
    if (half < 0.2) continue;
    tr.makeTranslation(0, 0, d);
    sc.makeScale(half * 2, 0.045, sw);
    hazard.box(F.m(0, H + 0.0125, 0, 1, 1, 1, ang).multiply(tr).multiply(sc));
  }
  // wet staining, weeping streaks and formwork tie holes on the eight faces
  dark.cyl(F.m(0, -0.6, 0), R * 1.01, R * 1.01, 1.3, 8, 'none');
  const face = R * Math.cos(Math.PI / 8);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU + Math.PI / 8;
    const hh = 0.8 + rnd() * 2.2;
    dark.box(F.m(Math.cos(a) * (face + 0.01), H - chamfer - 0.3 - hh / 2, Math.sin(a) * (face + 0.01), 0.04, hh, 0.12 + rnd() * 0.2, -a));
    for (let y = 1.3; y < H - 0.8; y += 1.3) {
      dark.box(F.m(Math.cos(a) * (face + 0.005), y, Math.sin(a) * (face + 0.005), 0.04, 0.12, 0.12, -a));
    }
  }
}

// ───────────────────────────── half-sunk barge ─────────────────────────────

function bargeWreck(o: O): void {
  const { R, H, F, sink, rnd } = o;
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const dark = sink.surface('darkConcrete');
  const glass = sink.surface('glass', false);
  const hazard = sink.surface('hazard');
  const red = sink.surface('terracotta');
  const a = R * 0.92; // half length
  const b = R * 0.42; // half beam
  const hullH = Math.max(1.4, H * 0.4);
  const supH = Math.max(1.6, (H - hullH) * 0.72); // superstructure budget above the deck
  const roll = (rnd() < 0.5 ? -1 : 1) * (0.2 + rnd() * 0.08);
  const pitch = 0.07;
  const yaw = rnd() * TAU;

  // lift so the highest point of the finished model (deckhouse roof / funnel / containers / coaming) lands on H
  const probe = new THREE.Matrix4();
  xf(0, 0, 0, 1, 1, 1, yaw, pitch, roll, probe);
  const bowLen = 3.2;
  const zMid0 = bowLen - a; // start of the straight section (stern at +a)
  const dz = a - 2.2;
  const deckTop = hullH + 0.1 + supH;
  const v = new THREE.Vector3();
  let maxY = -Infinity;
  const probes: Array<[number, number, number]> = [
    [b * 0.725, deckTop, dz - 1.7], [-b * 0.725, deckTop, dz - 1.7], [b * 0.725, deckTop, dz + 1.7], [-b * 0.725, deckTop, dz + 1.7],
    [b * 0.3, hullH + 0.1 + supH * 0.9, dz + 0.9], [b, hullH + 0.6, zMid0], [-b, hullH + 0.6, zMid0], [b, hullH + 0.6, a], [-b, hullH + 0.6, a],
  ];
  for (const [x, y, z] of probes) maxY = Math.max(maxY, v.set(x, y, z).applyMatrix4(probe).y);
  const HF = new LFrame();
  HF.base.copy(F.m(0, H - maxY, 0, 1, 1, 1, yaw, pitch, roll));

  // hull: flared cross-section prism + tapered bow
  const prof = [-b * 0.72, 0, b * 0.72, 0, b, hullH, -b, hullH];
  steel.prism(HF.m(0, 0, (zMid0 + a) / 2), prof, a - zMid0);
  steel.prism(HF.m(0, hullH / 2, zMid0, 1, 1, 1, 0, -Math.PI / 2), [-b, 0, b, 0, b * 0.5, bowLen, -b * 0.5, bowLen], hullH);
  // deck plate and coaming
  dark.box(HF.m(0, hullH + 0.05, (zMid0 + a) / 2, b * 1.96, 0.1, a - zMid0 - 0.2));
  for (const sgn of [-1, 1]) steel.box(HF.m(sgn * (b - 0.05), hullH + 0.3, (zMid0 + a) / 2, 0.16, 0.6, a - zMid0 - 0.2));
  // hull ribs on the outside, torn plate
  for (let z = zMid0 + 0.8; z < a - 0.4; z += 2.4) {
    for (const sgn of [-1, 1]) steel.box(HF.m(sgn * (b * 0.86 + 0.1), hullH * 0.5, z, 0.14, hullH + 0.1, 0.3, 0, 0, sgn * -0.12));
  }
  dark.box(HF.m(b * 0.93, hullH * 0.45, zMid0 + (a - zMid0) * 0.3, 0.06, hullH * 0.5, 2.6));
  // cargo: stacked containers
  const kinds = [painted, steel, red, painted];
  const ch = supH * 0.4;
  for (let i = 0; i < 3; i++) {
    const z = zMid0 + 2.2 + i * 3.4;
    if (z + 1.6 > a - 4.2) break;
    kinds[(i + Math.floor(rnd() * 3)) % kinds.length]!.box(HF.m(-b * 0.4, hullH + 0.1 + ch / 2, z, b * 0.7, ch, 3.1, (rnd() - 0.5) * 0.05));
    if (i !== 1) kinds[(i + 1) % kinds.length]!.box(HF.m(b * 0.42, hullH + 0.1 + ch / 2, z, b * 0.64, ch, 3.1));
    if (i === 0) painted.box(HF.m(-b * 0.4, hullH + 0.1 + ch * 1.5, z, b * 0.7, ch, 3.1, 0.04));
  }
  // deckhouse + funnel at the stern, bollards
  painted.box(HF.m(0, hullH + 0.1 + supH * 0.3, dz, b * 1.3, supH * 0.6, 3.2));
  painted.box(HF.m(0, hullH + 0.1 + supH * 0.6 + supH * 0.2, dz, b * 1.45, supH * 0.4, 3.4));
  glass.box(HF.m(0, hullH + 0.1 + supH * 0.78, dz - 1.72, b * 1.2, supH * 0.22, 0.05));
  hazard.cyl(HF.m(b * 0.3, hullH + 0.1, dz + 0.9), 0.5, 0.42, supH * 0.9, 10, 'both');
  for (const sgn of [-1, 1]) steel.cyl(HF.m(sgn * (b - 0.4), hullH + 0.1, zMid0 + 0.8), 0.25, 0.2, 0.6, 8, 'top');
}

// ───────────────────────────── Solaris monuments ─────────────────────────────

/** Monumental stone pylon: stepped plinth, banded tapering shaft, bronze collars, frieze, cornice and a brazier. */
function pylonMonument(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const bronzeLegs = R >= 4.4 && H >= 45; // the Bronze Colossus legs
  const shaftMat = bronzeLegs ? sink.surface('bronze') : sink.surface('marble');
  const lime = sink.surface('limestone');
  const marble = sink.surface('marble');
  const bronze = sink.surface('bronze');
  const brass = sink.surface('brass', false);
  const seg = Math.max(14, Math.round(26 * ctx.q.detail));
  const rTop = R * 0.74;
  const y0 = 1.5;
  const y1 = H - 3.2;
  const rAt = (y: number): number => R * 0.96 + (rTop - R * 0.96) * Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));

  // submerged foundation drum and a three-step plinth
  lime.cyl(F.m(0, -o.depth, 0), R * 1.12, R * 1.1, o.depth + 0.1, seg, 'bottom');
  marble.cyl(F.m(0, 0, 0), R * 1.12, R * 1.1, 0.5, seg, 'both');
  marble.cyl(F.m(0, 0.5, 0), R * 1.06, R * 1.04, 0.5, seg, 'top');
  marble.cyl(F.m(0, 1.0, 0), R * 1.0, R * 0.98, 0.5, seg, 'top');

  // shaft: lathe with raised bands every ~H/6 and a darker frieze under the cornice
  const prof: number[] = [0.01, y0];
  const nb = Math.max(3, Math.round(H / 7));
  const bands: number[] = [];
  for (let k = 1; k <= nb; k++) bands.push(y0 + (k / (nb + 1)) * (y1 - y0));
  prof.push(rAt(y0), y0);
  for (const yb of bands) {
    prof.push(rAt(yb - 0.5), yb - 0.5, rAt(yb) * 1.05, yb - 0.3, rAt(yb) * 1.05, yb + 0.3, rAt(yb + 0.5), yb + 0.5);
  }
  prof.push(rAt(y1), y1, 0.01, y1);
  shaftMat.lathe(F.m(0, 0, 0), prof, seg);
  // carved vertical grooves between the bands (thin dark inset boxes)
  const nG = 10;
  for (let k = 0; k < nG; k++) {
    const a = (k / nG) * TAU + rnd() * 0.05;
    for (let b = 0; b <= nb; b++) {
      const ya = b === 0 ? y0 + 0.8 : bands[b - 1]! + 0.7;
      const yb = b === nb ? y1 - 1.2 : bands[b]! - 0.7;
      if (yb - ya < 1) continue;
      const r = rAt((ya + yb) / 2) * 0.985;
      lime.box(F.m(Math.cos(a) * r, (ya + yb) / 2, Math.sin(a) * r, 0.1, yb - ya, 0.16, -a));
    }
  }
  // bronze collars at the bands
  for (const yb of bands) bronze.cyl(F.m(0, yb - 0.1, 0), rAt(yb) * 1.07, rAt(yb) * 1.07, 0.2, seg, 'none');
  // frieze blocks + cornice + brazier
  const rf = rAt(y1);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * TAU;
    lime.box(F.m(Math.cos(a) * rf, y1 - 0.9, Math.sin(a) * rf, 0.5, 1.2, 0.9, -a));
  }
  marble.cyl(F.m(0, y1, 0), rf * 1.18, rf * 1.3, 0.5, seg, 'both');
  marble.cyl(F.m(0, y1 + 0.5, 0), rf * 1.3, rf * 1.1, 0.5, seg, 'both');
  bronze.cyl(F.m(0, y1 + 1.0, 0), rf * 0.9, rf * 1.15, Math.max(1, H - y1 - 1.8), seg, 'none');
  brass.lathe(F.m(0, H - 1.0, 0), [0.01, 0, rf * 0.5, 0.05, rf * 1.0, 0.5, rf * 1.05, 0.8, rf * 0.9, 0.82, rf * 0.01, 0.55], seg);
  sink.emissive('#ff9b26', 2.6).sphere(F.m(0, H - 0.4, 0, rf * 0.7, 0.35, rf * 0.7), 10, 5, 0, Math.PI / 2);
}

/** Debris of the dropped cargo barge: torn plates, ribs, containers, crates and a bent mast reaching `height`. */
function bargeDebris(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const red = sink.surface('terracotta');
  const timber = sink.surface('timber');
  const dark = sink.surface('darkConcrete');
  const seg = Math.max(7, Math.round(10 * ctx.q.detail));
  const base = new THREE.Matrix4();
  const tmp = new THREE.Matrix4();
  // torn hull plates leaning on each other
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + rnd() * 0.5;
    const d = R * (0.1 + rnd() * 0.35);
    const w = R * (0.8 + rnd() * 0.5);
    const tilt = 0.25 + rnd() * 0.45;
    base.copy(F.m(Math.cos(a) * d, -0.3, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, tilt, (rnd() - 0.5) * 0.5));
    (k % 2 ? painted : steel).box(tmp.multiplyMatrices(base, new THREE.Matrix4().makeScale(w, 0.22, w * 0.75).setPosition(0, Math.min(H * 0.35, w * 0.2), 0)));
    // frame ribs along the plate
    for (let i = -1; i <= 1; i++) strut(steel, base, i * w * 0.3, 0.1, -w * 0.35, i * w * 0.3, Math.min(H * 0.35, w * 0.2) + 0.2, w * 0.35, 0.18);
  }
  // containers thrown into the pile
  for (let k = 0; k < 2; k++) {
    const a = rnd() * TAU;
    (k ? painted : red).box(F.m(Math.cos(a) * R * 0.45, Math.min(1.4, H * 0.3), Math.sin(a) * R * 0.45, R * 0.5, Math.min(1.8, H * 0.35), R * 0.95, rnd() * TAU, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.4));
  }
  // crates and barrels
  for (let k = 0; k < 6; k++) {
    const a = rnd() * TAU;
    const d = R * (0.2 + rnd() * 0.7);
    const s = 0.5 + rnd() * 0.5;
    timber.box(F.m(Math.cos(a) * d, s * 0.4, Math.sin(a) * d, s, s, s, rnd() * 3, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6));
  }
  for (let k = 0; k < 4; k++) {
    const a = rnd() * TAU;
    const d = R * (0.3 + rnd() * 0.6);
    dark.cyl(F.m(Math.cos(a) * d, 0.1, Math.sin(a) * d, 1, 1, 1, 0, (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 1.5), 0.32, 0.32, 0.8, seg, 'both');
  }
  // the bent mast / derrick reaching the obstacle height, with a dangling cable
  const lean = 0.35;
  const top = Math.max(1, H - 0.2);
  strut(steel, F.base, -R * 0.2, -0.3, R * 0.1, -R * 0.2 + Math.sin(lean) * top, top * Math.cos(lean) - 0.3, R * 0.1, 0.3);
  strut(steel, F.base, -R * 0.2 + Math.sin(lean) * top, top * Math.cos(lean) - 0.3, R * 0.1, -R * 0.2 + Math.sin(lean) * top + R * 0.45, top * Math.cos(lean) - 1.2, R * 0.1, 0.22);
  // smouldering core
  const p = F.point(R * 0.1, 0.6, -R * 0.1, new THREE.Vector3());
  const fl = ctx.fx.flame({ height: 2.4, width: 1.5 });
  fl.position.copy(p);
  fl.userData['nonSolid'] = true;
  o.extras.push(fl);
  o.fires.push({ x: p.x, y: p.y + 1, z: p.z });
}

// ───────────────────────────── Ironvale bridge pier ─────────────────────────────

/** Tall concrete bridge pier: stepped footing, tapering octagonal shaft, cutwater noses, bearing cap and girder stubs. */
function bridgePier(o: O): void {
  const { R, Ft, sink, rnd, toward } = o;
  // sector:gorge  the rail bridge catastrophe owns the pylon steel (ironvale/gorgeBridge.ts): the pier is then only the
  // concrete FOOT (BRIDGE.footTop) carrying a pier table for the two riveted lattice legs, so no pylon is drawn twice.
  const foot = layoutHasRailBridge(o.ctx.layout.catastrophes);
  const H = foot ? BRIDGE.footTop : o.H;
  const conc = sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const steel = sink.surface('rustSteel');
  const hazard = sink.surface('hazard');
  const shaftTop = H - (foot ? 1.5 : 2.4);
  const rTop = R * (foot ? 0.9 : 0.82);

  flatCyl(conc, Ft.m(0, -o.depth, 0), R * 1.3, R * 1.3, o.depth + 0.8, 8);
  flatCyl(conc, Ft.m(0, 0.8, 0), R * 1.15, R * 1.05, 1.2, 8);
  flatCyl(conc, Ft.m(0, 2.0, 0), R * 1.0, rTop, shaftTop - 2.0, 8);
  // cutwater noses up- and downstream (vertical prisms, sloped tops)
  for (const dir of [-1, 1]) {
    const h = Math.min(foot ? 6.5 : 11, H * (foot ? 0.7 : 0.4));
    conc.prism(Ft.m(0, 0, 0, 1, 1, 1, dir > 0 ? Math.PI / 2 : -Math.PI / 2), [R * 0.82, -1.2, R * 1.45, -1.2, R * 1.45, 0.4, R * 0.82, h], R * 1.1);
  }
  // construction joints, stains and the hazard collar above the water
  for (let y = 5.5; y < shaftTop - 1; y += 5.5) {
    const r = R * (1.0 + (rTop / R - 1.0) * ((y - 2.0) / (shaftTop - 2.0)));
    flatCyl(dark, Ft.m(0, y, 0), r * 1.012, r * 1.012, 0.14, 8, false);
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU + Math.PI / 8;
    const face = R * Math.cos(Math.PI / 8) * 0.99;
    (k % 2 ? dark : hazard).box(Ft.m(Math.cos(a) * face, 3.3, Math.sin(a) * face, 0.05, 1.1, R * 0.7, -a));
    const hh = 2 + rnd() * (foot ? 3 : 5);
    dark.box(Ft.m(Math.cos(a) * face, shaftTop - 1 - hh / 2, Math.sin(a) * face, 0.04, hh, 0.2 + rnd() * 0.3, -a));
  }
  if (foot) {
    // pier table for the two steel legs (long axis along the canyon), corbels and a darker drip course
    conc.box(Ft.m(0, shaftTop + 0.75, 0, R * 1.45, 1.5, R * 3.62));
    dark.box(Ft.m(0, shaftTop + 0.12, 0, R * 1.52, 0.26, R * 3.7));
    for (const z of [-R * 1.35, R * 1.35]) conc.box(Ft.m(0, shaftTop - 0.2, z, R * 1.2, 0.9, R * 0.9));
    // the riveted lattice legs up to the collision height (the LEFT pylon breaks at BRIDGE.breakY and ends in a jagged
    // stump); the gorge module adds the portals, saddles, cables and the part of the left pylon that topples
    const left = o.def.u < 0;
    const tp = { rust: steel, dark, hazard };
    buildPylonLegs(tp, Ft.base, 0, BRIDGE.footTop + 0.35, left ? BRIDGE.breakY : BRIDGE.legSplit, left, rnd);
    if (left) buildPylonStump(steel, Ft.base, 0, rnd);
    return;
  }
  // bearing cap, steel saddles and bridge girder stubs reaching toward the centre line
  conc.box(Ft.m(0, shaftTop + 0.6, 0, R * 2.4, 1.2, R * 1.5));
  steel.box(Ft.m(0, shaftTop + 1.3, 0, R * 2.0, 0.3, R * 1.2));
  for (const z of [-R * 0.4, R * 0.4]) {
    steel.box(Ft.m(toward * R * 1.6, H - 0.55, z, R * 2.8, 0.7, 0.45));
    steel.box(Ft.m(toward * R * 1.6, H - 1.9, z, R * 2.8, 0.25, 0.9));
    for (let k = 0; k < 4; k++) {
      const x0 = toward * (R * 0.3 + k * R * 0.7);
      strut(steel, Ft.base, x0, H - 1.9, z, x0 + toward * R * 0.7, H - 0.55, z, 0.18);
    }
  }
}

// ───────────────────────────── pier (pile cluster) ─────────────────────────────

function pierCluster(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const stone = o.solaris;
  const pile = stone ? sink.surface('limestone') : sink.surface('timber');
  const cap = stone ? sink.surface('marble') : sink.surface('rustSteel');
  const rope = sink.surface('sand', false);
  const lime = sink.surface('plaster', false);
  const seg = Math.max(8, Math.round(12 * ctx.q.detail));
  const n = Math.max(5, Math.min(9, Math.round(R * 1.6) + 3));

  const piles: Array<{ x: number; z: number; r: number; h: number }> = [{ x: 0, z: 0, r: R * 0.3, h: H }];
  for (let k = 0; k < n - 1; k++) {
    const a = (k / (n - 1)) * TAU + rnd() * 0.3;
    const d = R * (0.58 + rnd() * 0.08);
    piles.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: R * (0.2 + rnd() * 0.05), h: H * (0.62 + rnd() * 0.38) });
  }
  for (const p of piles) {
    const top = p.h;
    if (stone) {
      // stacked hewn drums with a chamfered iron-ringed cap
      const drums = Math.max(2, Math.round(top / 1.6));
      const dh = (top + o.depth) / drums;
      for (let i = 0; i < drums; i++) {
        pile.cyl(F.m(p.x, -o.depth + i * dh, p.z, 1, 1, 1, rnd() * 3), p.r * (1 - i * 0.015), p.r * (1 - (i + 1) * 0.015) * 0.995, dh - 0.03, seg, i === 0 ? 'bottom' : 'none');
      }
      cap.cyl(F.m(p.x, top - 0.12, p.z), p.r * 1.12, p.r * 1.0, 0.22, seg, 'both');
    } else {
      pile.cyl(F.m(p.x, -o.depth, p.z), p.r * 1.06, p.r * 0.92, top + o.depth, seg, 'both');
      cap.cyl(F.m(p.x, top - 0.45, p.z), p.r * 1.06, p.r * 1.06, 0.14, seg, 'none');
      cap.cyl(F.m(p.x, top - 0.9, p.z), p.r * 1.0, p.r * 1.0, 0.1, seg, 'none');
    }
    // barnacle crust at the waterline
    for (let i = 0; i < 4; i++) {
      const a = rnd() * TAU;
      lime.sphere(F.m(p.x + Math.cos(a) * p.r * 1.0, -0.3 + rnd() * 0.8, p.z + Math.sin(a) * p.r * 1.0, 0.09, 0.07, 0.09), 5, 3);
    }
  }
  // rope bindings around the cluster and cross-beams between outer piles
  const by = Math.min(H * 0.55, 3.2);
  for (let k = 0; k < piles.length - 1; k++) {
    const a = piles[1 + k]!;
    const b = piles[1 + ((k + 1) % (piles.length - 1))]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    (stone ? cap : pile).box(F.m((a.x + b.x) / 2, by, (a.z + b.z) / 2, len, 0.22, 0.2, Math.atan2(-dz, dx)));
    rope.torus(F.m(a.x, by + 0.35, a.z, 1, 1, 1), a.r * 1.08, 0.05, 10, 4);
  }
  rope.torus(F.m(0, by + 0.5, 0), R * 0.34, 0.06, 12, 4);
}

// ───────────────────────────── gantry crane tower ─────────────────────────────

function craneTower(o: O): void {
  const { R, H, F, sink, ctx } = o;
  // Ironvale: yellow/black rusted shipyard gantry steel. Solaris: ancient timber lattice with bronze fittings.
  const yellow = o.solaris ? sink.surface('timber') : sink.surface('hazard');
  const rust = o.solaris ? sink.surface('timber') : sink.surface('rustSteel');
  const conc = o.solaris ? sink.surface('limestone') : sink.surface('concrete');
  const dark = o.solaris ? sink.surface('bronze') : sink.surface('carbon');
  const glass = o.solaris ? sink.surface('terracotta', false) : sink.surface('glass', false);
  const steel = o.solaris ? sink.surface('timber') : sink.surface('paintedSteel');
  const seg = Math.max(8, Math.round(14 * ctx.q.detail));
  const c0 = R * 0.7; // leg half-spacing at the base (corner radius ~ 0.99 R)
  const c1 = c0 * 0.7; // leans inward toward the top
  const topY = Math.max(4, H - 4.2); // cabin sits above
  const leg = Math.max(0.28, R * 0.075);
  const half = (y: number): number => c0 + (c1 - c0) * Math.min(1, Math.max(0, (y - 1) / (topY - 1)));
  const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const B = F.base;

  // foundation block
  conc.cyl(F.m(0, -o.depth, 0), R * 1.02, R * 1.0, o.depth + 0.8, seg, 'bottom');
  conc.cyl(F.m(0, 0.8, 0), R, R * 0.96, 0.35, seg, 'both');

  // lattice bays: leaning legs, ring beams and X braces
  const nSeg = Math.max(3, Math.round((topY - 1) / Math.max(3.6, (topY - 1) / 14)));
  for (let i = 0; i < nSeg; i++) {
    const ya = 1 + (i / nSeg) * (topY - 1);
    const yb = 1 + ((i + 1) / nSeg) * (topY - 1);
    const ha = half(ya);
    const hb = half(yb);
    for (let f = 0; f < 4; f++) {
      const [sx0, sz0] = corners[f]!;
      const [sx1, sz1] = corners[(f + 1) % 4]!;
      strut(i % 2 === 0 ? yellow : dark, B, sx0 * ha, ya, sz0 * ha, sx0 * hb, yb, sz0 * hb, leg);
      strut(rust, B, sx0 * hb, yb, sz0 * hb, sx1 * hb, yb, sz1 * hb, 0.16);
      if ((i + f) % 2) strut(rust, B, sx0 * ha, ya, sz0 * ha, sx1 * hb, yb, sz1 * hb, 0.1);
      else strut(rust, B, sx1 * ha, ya, sz1 * ha, sx0 * hb, yb, sz0 * hb, 0.1);
    }
  }
  // work platform, cabin, jib stump and counterweight
  const ph = half(topY);
  steel.box(F.m(0, topY + 0.1, 0, ph * 2.5, 0.25, ph * 2.5));
  yellow.box(F.m(0, topY + 0.9, ph * 1.2, ph * 2.45, 0.1, 0.1));
  yellow.box(F.m(0, topY + 0.9, -ph * 1.2, ph * 2.45, 0.1, 0.1));
  steel.box(F.m(ph * 0.6, topY + 1.9, -ph * 0.3, ph * 1.4, 3.2, ph * 1.5));
  glass.box(F.m(ph * 0.6, topY + 2.2, -ph * 0.3 - ph * 0.76, ph * 1.2, 1.2, 0.05));
  yellow.box(F.m(ph * 0.6, topY + 3.6, -ph * 0.3, ph * 1.55, 0.25, ph * 1.65));
  yellow.box(F.m(-ph * 0.2, topY + 3.1, 0, ph * 2.6, 0.45, 0.6, 0.3));
  rust.box(F.m(-ph * 1.2, topY + 2.2, 0.4, ph * 0.7, 1.4, ph * 0.9, 0.3));
  // ladder rungs on the +X face
  if (ctx.q.density >= 0.75) for (let y = 1.5; y < topY; y += 1.6) rust.box(F.m(half(y) + 0.02, y, 0, 0.05, 0.05, 0.6));
}

// ───────────────────────────── collapsed bridge wreck ─────────────────────────────

/** Lattice girder along local +X (x in 0..len): chords, verticals, diagonals in two planes, tied across. */
function truss(g: GeoBuilder, base: THREE.Matrix4, len: number, ht: number, depth: number, member: number, bays: number): void {
  const bl = len / bays;
  for (const z of [-depth / 2, depth / 2]) {
    strut(g, base, 0, 0, z, len, 0, z, member);
    strut(g, base, 0, ht, z, len, ht, z, member);
    for (let i = 0; i <= bays; i++) strut(g, base, i * bl, 0, z, i * bl, ht, z, member * 0.8);
    for (let i = 0; i < bays; i++) {
      if (i % 2) strut(g, base, i * bl, 0, z, (i + 1) * bl, ht, z, member * 0.7);
      else strut(g, base, i * bl, ht, z, (i + 1) * bl, 0, z, member * 0.7);
    }
  }
  for (let i = 0; i <= bays; i += 2) {
    strut(g, base, i * bl, ht, -depth / 2, i * bl, ht, depth / 2, member * 0.7);
    strut(g, base, i * bl, 0, -depth / 2, i * bl, 0, depth / 2, member * 0.7);
  }
}

/** Lattice arch rib in the local XY plane (two planes in Z). */
function archRib(
  g: GeoBuilder, base: THREE.Matrix4, R: number, thick: number, a0: number, a1: number, n: number, depth: number, member: number,
): void {
  for (const z of [-depth / 2, depth / 2]) {
    for (let i = 0; i < n; i++) {
      const aa = a0 + ((a1 - a0) * i) / n;
      const ab = a0 + ((a1 - a0) * (i + 1)) / n;
      const ox = Math.cos(aa) * R; const oy = Math.sin(aa) * R;
      const nx = Math.cos(ab) * R; const ny = Math.sin(ab) * R;
      const ix = Math.cos(aa) * (R - thick); const iy = Math.sin(aa) * (R - thick);
      const jx = Math.cos(ab) * (R - thick); const jy = Math.sin(ab) * (R - thick);
      strut(g, base, ox, oy, z, nx, ny, z, member);
      strut(g, base, ix, iy, z, jx, jy, z, member);
      strut(g, base, ox, oy, z, ix, iy, z, member * 0.8);
      strut(g, base, ix, iy, z, nx, ny, z, member * 0.7);
    }
  }
  for (let i = 0; i <= n; i += 2) {
    const aa = a0 + ((a1 - a0) * i) / n;
    strut(g, base, Math.cos(aa) * R, Math.sin(aa) * R, -depth / 2, Math.cos(aa) * R, Math.sin(aa) * R, depth / 2, member * 0.7);
  }
}

function wreckTangle(o: O): void {
  const { R, H, F, sink, rnd, ctx } = o;
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const dark = sink.surface('darkConcrete');
  const member = Math.max(0.18, R * 0.03);
  const girders = ctx.q.quality === 'low' ? 2 : 4;
  const base = new THREE.Matrix4();
  const tmp = new THREE.Matrix4();

  // bent girders: two segments kinked at the middle, jumbled inside the footprint
  for (let k = 0; k < girders; k++) {
    const a = (k / girders) * TAU + rnd() * 0.6;
    const d = R * (0.1 + rnd() * 0.3);
    const len = R * (0.9 + rnd() * 0.45);
    const lean = (rnd() < 0.5 ? -1 : 1) * (0.22 + rnd() * 0.4);
    const ht = Math.max(1.3, R * 0.26);
    const kink = (rnd() - 0.4) * 0.7;
    const g = k % 2 ? steel : painted;
    base.copy(F.m(Math.cos(a) * d, -0.3 + rnd() * 0.6, Math.sin(a) * d, 1, 1, 1, rnd() * TAU, 0, lean));
    base.multiply(tmp.makeTranslation(-len / 2, 0, 0));
    truss(g, base, len * 0.5, ht, ht * 0.8, member, 4);
    base.multiply(tmp.makeTranslation(len * 0.5, 0, 0)).multiply(tmp.makeRotationZ(kink));
    truss(g, base, len * 0.5, ht, ht * 0.8, member, 4);
  }
  // the leaning arch rib standing up to the obstacle height
  const Ra = Math.max(R * 0.7, Math.min(H * 0.85, R * 1.1));
  const a0 = Math.asin(Math.max(-0.95, Math.min(0.95, (-0.5 - (H - Ra)) / Ra)));
  const a1 = Math.PI / 2 - 0.05;
  const shift = -(Math.cos(a0) + Math.cos(a1)) * Ra * 0.5;
  base.copy(F.m(shift * Math.cos(0.7), H - Ra, shift * Math.sin(0.7), 1, 1, 1, 0.7, 0, 0.1));
  archRib(steel, base, Ra, Math.max(0.9, R * 0.16), a0, a1, 8, Math.max(1.2, R * 0.2), member * 1.2);
  // bridge deck slab fragment with rails, sunk at an angle
  // sector:gorge  with the rail bridge catastrophe the real deck sections lie here (ironvale/gorgeBridge.ts): no extra slab
  const slabYaw = rnd() * TAU;
  if (!layoutHasRailBridge(ctx.layout.catastrophes)) {
    base.copy(F.m(R * 0.15, 0.2, -R * 0.2, 1, 1, 1, slabYaw, 0.1, -0.18));
    dark.box(tmp.multiplyMatrices(base, new THREE.Matrix4().makeScale(R * 1.2, 0.4, R * 0.7)));
    for (const z of [-R * 0.18, R * 0.18]) strut(steel, base, -R * 0.62, 0.32, z, R * 0.62, 0.32, z, 0.14);
  }
  // burning cores: flames + embers light
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI + rnd();
    const p = F.point(Math.cos(a) * R * 0.3, 0.5, Math.sin(a) * R * 0.3, new THREE.Vector3());
    const fl = ctx.fx.flame({ height: 3 + rnd() * 1.5, width: 2.2 });
    fl.position.copy(p);
    fl.userData['nonSolid'] = true;
    o.extras.push(fl);
    o.fires.push({ x: p.x, y: p.y + 1.2, z: p.z });
  }
}

// ───────────────────────────── module ─────────────────────────────

interface HiddenObstacle {
  group: THREE.Group;
  catastrophe: string;
  index: number;
}

export const buildObstacles: SceneryModule = (ctx) => {
  const defs = ctx.layout.obstacles;
  if (defs.length === 0) return;
  const owned = new Owned();
  const hidden: HiddenObstacle[] = [];
  const solaris = ctx.layout.id === 'solaris';
  const shown = { value: false };

  defs.forEach((def, i) => {
    // Frostmaw's barge row is the collision of the icebreaker: scenery/frostmaw/strait.ts builds the ship (and the ice heaved
    // up under her bow) that stands on it. A wreck drawn here as well would poke out through her plating.
    if (ctx.layout.id === 'frostmaw' && def.kind === 'barge' && !def.catastrophe) return;
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    const sink: Sink = def.catastrophe
      ? owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow))
      : new KitSink(ctx.kit, fr.x, fr.z);
    const rnd = ctx.rng(`obstacle:${i}`);
    const o: O = {
      ctx, def, sink, solaris, rnd,
      F: new LFrame(fr.x, fr.y, fr.z, 0),
      Ft: new LFrame(fr.x, fr.y, fr.z, fr.yaw),
      toward: def.u < 0 ? 1 : -1,
      R: def.radius, H: def.height,
      waterY: fr.y,
      depth: 3 + Math.max(0, def.h ?? 0),
      seed: (fr.x * 0.113 + fr.z * 0.071) % 53 + i,
      extras: [],
      fires: [],
    };
    // a course may bring its own looks (same radius and height): Kowloon's are what its stretches call for
    if (!(ctx.layout.id === 'kowloon' && kowloonObstacleLook(o))) switch (def.kind) {
      case 'column': (solaris ? columnSolaris : columnIronvale)(o); break;
      case 'pylon': (solaris ? pylonMonument : pylon)(o); break;
      case 'rock': rockSpire(o); break;
      case 'baffle': baffleBlock(o); break;
      case 'barge': bargeWreck(o); break;
      case 'wreck': (solaris ? bargeDebris : wreckTangle)(o); break;
      case 'pier': (!solaris && def.height > 15 ? bridgePier : pierCluster)(o); break;
      case 'crane': craneTower(o); break;
    }

    let parent: THREE.Object3D = ctx.root;
    if (def.catastrophe) {
      const group = (sink as GroupSink).flush(`obstacle:${i}:${def.kind}`);
      group.visible = false;
      ctx.root.add(group);
      owned.object(group);
      parent = group;
      hidden.push({ group, catastrophe: def.catastrophe, index: ctx.layout.catastrophes.findIndex((c) => c.id === def.catastrophe) });
    }
    for (const e of o.extras) owned.object(e, parent);
    o.fires.forEach((f, k) => {
      const ph = (i * 5 + k * 2) * 1.91;
      const gate = def.catastrophe ? shown : { value: true };
      ctx.lights.add({
        x: f.x, y: f.y, z: f.z, color: '#ff7a1a', intensity: 240, distance: 36,
        pulse: (t) => (gate.value ? 0.7 + 0.3 * Math.sin(t * 12 + ph) * Math.sin(t * 7.1 + ph * 0.6) : 0),
      });
    });
  });

  const part: DynamicPart = {
    update(_dt, _time, _camera, world: WorldState | null) {
      if (hidden.length === 0) return;
      let any = false;
      for (let k = 0; k < hidden.length; k++) {
        const h = hidden[k]!;
        let vis = false;
        if (world) {
          let c: CatastropheRuntime | undefined = world.catastrophes[h.index];
          if (!c || c.id !== h.catastrophe) {
            c = undefined;
            for (let n = 0; n < world.catastrophes.length; n++) {
              if (world.catastrophes[n]!.id === h.catastrophe) { c = world.catastrophes[n]; h.index = n; break; }
            }
          }
          vis = c !== undefined && c.phase === 2;
        }
        if (h.group.visible !== vis) h.group.visible = vis;
        if (vis) any = true;
      }
      shown.value = any;
    },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
