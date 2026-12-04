/**
 * Ramp visuals. Every ramp's visual TOP surface coincides (within 5 cm) with the physics wedge from
 * src/tracks/ramps.ts (water level at the approach end, linear rise to `height` at the lip, `h` lifts it,
 * `yawDeg` turns it): all decoration is beside or beneath that plane, never above it (rivets, foam and
 * inlays stand at most 3 cm proud).
 *
 * Ramp-local frame: origin at the wedge centre on its base, local -Z = up the ramp, +X = right, +Y up.
 * The deck is described by slope distance d (0 at the approach edge .. S at the lip) and lateral x.
 *
 * Ramps without `catastrophe` are merged into the shared kit chunks. Ramps with one are built as a Group
 * that is shown once the matching catastrophe has impacted (phase 2) and hidden otherwise / on menus.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import type { RampDef } from '../../../core/types';
import { createRampPose, type RampPose } from '../../ramps';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { ClothPlacement } from '../kit/fx';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { kowloonRampLook } from '../kowloon/looks/ramps';
import {
  createFoamMaterial, GroupSink, KitSink, LFrame, Owned, RibbonBatch, rockBlob, strut, TAU, timeUniform, type Sink,
} from './propGeo';

// ───────────────────────────── ramp context ─────────────────────────────

interface R {
  ctx: BuildContext;
  def: RampDef;
  pose: RampPose;
  yaw: number;
  sink: Sink;
  F: LFrame;
  rnd: () => number;
  solaris: boolean;
  W: number; L: number; H: number;
  S: number; // slope length
  A: number; cA: number; sA: number; // slope angle
  /** Base water level (spline elevation + h). */
  waterY: number;
  /** How far the body reaches below the base. */
  depth: number;
  extras: THREE.Object3D[];
  banners: ClothPlacement[];
  foam: RibbonBatch;
  /** World-space light emitters to register (hidden ramps feed their `shown` flag into the pulse). */
  fires: Array<{ x: number; y: number; z: number }>;
  /** Steady lamps (lip beacons, approach lanterns): world position + colour. */
  lamps: Array<{ x: number; y: number; z: number; color: string }>;
}

const _a = new THREE.Matrix4();
const _b = new THREE.Matrix4();

/** Height of the physics plane at local z. */
const topY = (r: R, z: number): number => r.H * (0.5 - z / r.L);

/**
 * Matrix of a slab lying on the ramp plane. d = slope distance of its centre, x = lateral, `lift` = offset
 * of the slab CENTRE along the plane normal (a slab of thickness t whose top is at plane+k has lift k - t/2),
 * `spin` rotates about the plane normal, `roll` about the slope axis... (applied before scaling).
 */
function slabM(r: R, x: number, d: number, lift: number, sx: number, sy: number, sz: number, spin = 0, roll = 0): THREE.Matrix4 {
  const y = d * r.sA + r.cA * lift;
  const z = r.L / 2 - d * r.cA + r.sA * lift;
  xf(x, y, z, 1, 1, 1, 0, r.A, 0, _a);
  if (spin !== 0) { _b.makeRotationY(spin); _a.multiply(_b); }
  if (roll !== 0) { _b.makeRotationZ(roll); _a.multiply(_b); }
  _b.makeScale(sx, sy, sz);
  _a.multiply(_b);
  return r.F.mm(_a);
}

/** Slab with its TOP at plane + top: convenient wrapper. */
function slab(g: GeoBuilder, r: R, x: number, d: number, top: number, sx: number, t: number, sz: number, spin = 0): void {
  g.box(slabM(r, x, d, top - t / 2, sx, t, sz, spin));
}

/** Solid side-profile extrusion: pts are (a, y) pairs with a = -z (distance toward the lip), width along X. */
function sideProfile(g: GeoBuilder, r: R, xc: number, width: number, pts: number[]): void {
  g.prism(r.F.m(xc, 0, 0, 1, 1, 1, Math.PI / 2), pts, width);
}

/** Vertical wedge-shaped body filling the footprint below the plane (top 4.5 cm under it so decks sit proud). */
function body(g: GeoBuilder, r: R, xc: number, width: number, bottom: number, drop = 0.045): void {
  const hl = r.L / 2;
  sideProfile(g, r, xc, width, [-hl, bottom, hl, bottom, hl, r.H - drop, -hl, -drop]);
}

/** Plane height at a = -z (distance toward the lip from the centre). */
const lerpA = (r: R, a: number): number => r.H * (0.5 + a / r.L);

const _rx90 = new THREE.Matrix4().makeRotationX(Math.PI / 2);
const _pm = new THREE.Matrix4();
const smooth01 = (t: number): number => { const c = t < 0 ? 0 : t > 1 ? 1 : t; return c * c * (3 - 2 * c); };

/** Flat prism lying in the slab plane: profile = (lateral x, along-slope z; + = down-slope) pairs, top face at plane + top. */
function slabPrism(g: GeoBuilder, r: R, x: number, d: number, top: number, profile: number[], t: number): void {
  _pm.copy(slabM(r, x, d, top - t / 2, 1, 1, 1)).multiply(_rx90);
  g.prism(_pm, profile, t);
}

/** Row of chevrons across x0..x1 pointing UP the slope (alternating colours), a band `len` long centred at slope distance d. */
function chevronBand(a: GeoBuilder, b: GeoBuilder, r: R, d: number, len: number, x0: number, x1: number, top: number, pitch: number): void {
  const n = Math.max(1, Math.round((x1 - x0) / pitch));
  const pw = (x1 - x0) / n;
  const hw = (pw / 2) * 0.98;
  const l2 = len / 2;
  const t = len * 0.55;
  const prof = [-hw, l2, 0, -l2, hw, l2, hw, l2 - t, 0, -l2 + t, -hw, l2 - t];
  for (let i = 0; i < n; i++) slabPrism(i % 2 ? b : a, r, x0 + (i + 0.5) * pw, d, top, prof, 0.02);
}

/** Foam ribbon along a polyline of ramp-local (x, z) points at height y above the water; half-width hw. */
function foamStrip(r: R, pts: ReadonlyArray<readonly [number, number]>, hw = 0.6, y = 0.05): void {
  const n = pts.length;
  if (n < 2) return;
  const P = new Float32Array(n * 3);
  const S = new Float32Array(n * 3);
  const e = r.F.base.elements;
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    r.F.point(pts[i]![0], y, pts[i]![1], v);
    P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const dx = pts[b]![0] - pts[a]![0];
    const dz = pts[b]![1] - pts[a]![1];
    const l = Math.hypot(dx, dz) || 1;
    const sx = (-dz / l) * hw;
    const sz = (dx / l) * hw;
    S[i * 3] = e[0]! * sx + e[8]! * sz;
    S[i * 3 + 1] = e[1]! * sx + e[9]! * sz;
    S[i * 3 + 2] = e[2]! * sx + e[10]! * sz;
  }
  r.foam.add(P, S, 0.5);
}

// ───────────────────────────── WOOD ─────────────────────────────

function woodRamp(r: R): void {
  const { W, L, H, S, sink, rnd, F } = r;
  const q = r.ctx.q;
  const timber = sink.surface('timber');
  const iron = sink.surface('rustSteel');
  const rope = sink.surface('sand', false);
  const seg = Math.max(7, Math.round(11 * q.detail));
  const T = 0.14;

  // sub-deck just under the planks so plank gaps never show through to air
  slab(timber, r, 0, S / 2, -0.04, W, 0.07, S);

  // planks across the width in two butt-jointed boards per row
  const rows = Math.ceil(S / 0.5);
  const pl = S / rows;
  for (let i = 0; i < rows; i++) {
    const d = (i + 0.5) * pl;
    const x0 = (rnd() - 0.5) * W * 0.5;
    const drop = rnd() * 0.016;
    const left = x0 + W / 2 - 0.015;
    const right = W / 2 - x0 - 0.015;
    timber.box(slabM(r, -W / 2 + left / 2, d, -drop - T / 2, left, T, pl - 0.035));
    timber.box(slabM(r, W / 2 - right / 2, d, -drop - T / 2, right, T, pl - 0.035));
  }

  // stringers + cross beams under the deck
  const xs = W > 7 ? [-W / 2 + 0.7, 0, W / 2 - 0.7] : [-W / 2 + 0.6, W / 2 - 0.6];
  for (const x of xs) timber.box(slabM(r, x, S / 2, -0.07 - 0.15, 0.3, 0.3, S));
  for (let d = 1.0; d < S; d += 2.5) timber.box(slabM(r, 0, d, -0.37 - 0.11, W - 0.4, 0.22, 0.26));

  // gunwale beams outside the footprint, with iron end straps
  for (const sgn of [-1, 1]) {
    const x = sgn * (W / 2 + 0.2);
    timber.box(slabM(r, x, S / 2, 0.04 - 0.16, 0.34, 0.32, S + 0.4));
    for (let d = 0.6; d < S; d += 3.2) iron.box(slabM(r, x, d, 0.06, 0.4, 0.08, 0.22));
  }

  // lip beam below the deck edge, iron bound
  timber.box(slabM(r, 0, S + 0.2, -0.17, W + 0.7, 0.3, 0.44));
  iron.box(slabM(r, 0, S + 0.43, -0.18, W + 0.74, 0.12, 0.05));

  // pontoon logs along the water line, with rounded noses and rope lashings at the trestles
  const logR = W >= 12 ? 0.62 : 0.48;
  const logY = -(logR + 0.07);
  const logLen = L + 1.2;
  const trestles: number[] = [];
  const nT = Math.max(2, Math.round(S / 5));
  for (let k = 0; k < nT; k++) trestles.push(((k + 0.5) / nT) * S);
  for (const x of xs) {
    timber.cyl(F.m(x, logY, -logLen / 2, 1, 1, 1, 0, Math.PI / 2), logR, logR, logLen, seg, 'both');
    timber.cyl(F.m(x, logY, logLen / 2, 1, 1, 1, 0, Math.PI / 2), logR, logR * 0.45, 0.55, seg, 'both');
    for (const d of trestles) {
      const z = L / 2 - d * r.cA;
      rope.torus(F.m(x, logY, z, 1, 1, 1, 0, Math.PI / 2), logR + 0.04, 0.05, 10, 4);
    }
  }

  // trestle frames: posts, cross rail and X braces down to the logs
  for (const d of trestles) {
    const z = L / 2 - d * r.cA;
    const yTop = topY(r, z) - 0.62;
    const yBot = -0.85;
    const h = yTop - yBot;
    if (h < 0.35) continue;
    const xp = W / 2 - 0.55;
    for (const x of xs.length === 3 ? [-xp, 0, xp] : [-xp, xp]) {
      timber.box(F.m(x, yBot + h / 2, z, 0.3, h, 0.3));
    }
    timber.box(F.m(0, yBot + h * 0.4, z, W - 0.8, 0.2, 0.2));
    if (h > 0.9) {
      const span = xp * 2;
      const len = Math.hypot(span, h * 0.6);
      const ang = Math.atan2(h * 0.6, span);
      timber.box(F.m(0, yBot + h * 0.4 + h * 0.3, z + 0.17, len, 0.16, 0.14, 0, 0, ang));
      timber.box(F.m(0, yBot + h * 0.4 + h * 0.3, z - 0.17, len, 0.16, 0.14, 0, 0, -ang));
    }
  }

  // flotation barrels strapped on both sides near the approach
  for (const sgn of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const z = L / 2 - 1.4 - k * (L * 0.2);
      const x = sgn * (W / 2 + 0.62);
      timber.cyl(F.m(x, -0.18, z - 0.46, 1, 1, 1, 0, Math.PI / 2), 0.4, 0.4, 0.92, seg, 'both');
      for (const f of [0.27, 0.73]) iron.cyl(F.m(x, -0.18, z - 0.46 + 0.92 * f - 0.04, 1, 1, 1, 0, Math.PI / 2), 0.415, 0.415, 0.08, seg, 'none');
      rope.torus(F.m(x - sgn * 0.45, -0.1, z, 1, 1, 1, 0, Math.PI / 2), 0.34, 0.04, 10, 4);
    }
  }

  // readability: painted centre / guide stripes, a bright chequered lip band and an approach band (all <= 2 cm proud)
  {
    const cyan = iron; // rust-steel and hazard yellow are already in the chunk: no extra materials (draw budget)
    const gold = sink.surface('hazard');
    for (const sgn of [-1, 1]) slab(gold, r, sgn * (W / 2 - 0.75), S / 2, 0.015, 0.3, 0.02, S - 1.6);
    slab(cyan, r, 0, S / 2, 0.015, 0.5, 0.02, S - 1.6);
    const nb = Math.max(4, Math.round(W / 0.7));
    for (let i = 0; i < nb; i++) {
      slab(i % 2 ? cyan : gold, r, -W / 2 + (i + 0.5) * (W / nb), S - 0.55, 0.018, W / nb - 0.02, 0.02, 1.1);
      slab(i % 2 ? gold : cyan, r, -W / 2 + (i + 0.5) * (W / nb), 0.45, 0.018, W / nb - 0.02, 0.02, 0.8);
    }
  }
  // big outrigger floats lashed to both sides, rope handrails on posts (all outside the footprint)
  for (const sgn of [-1, 1]) {
    const fx = sgn * (W / 2 + 1.15);
    timber.cyl(F.m(fx, -0.3, -L * 0.45, 1, 1, 1, 0, Math.PI / 2), 0.62, 0.62, L * 0.9, seg, 'both');
    timber.cyl(F.m(fx, -0.3, L * 0.45, 1, 1, 1, 0, Math.PI / 2), 0.62, 0.3, 0.7, seg, 'both');
    for (const d of trestles) {
      const z = L / 2 - d * r.cA;
      timber.box(F.m(sgn * (W / 2 + 0.6), -0.2, z, 1.4, 0.2, 0.26));
      rope.torus(F.m(fx, -0.3, z, 1, 1, 1, 0, Math.PI / 2), 0.66, 0.05, 10, 4);
    }
    for (let d = 1.6; d < S - 0.8; d += 2.7) {
      timber.box(slabM(r, sgn * (W / 2 + 0.4), d, 0.6, 0.1, 1.2, 0.1));
    }
    for (const k of [0.45, 1.1]) rope.box(slabM(r, sgn * (W / 2 + 0.4), S / 2, k, 0.035, 0.035, S - 2.2));
  }

  // Solaris: festival banner poles at the lip corners (cloth is batched into one fx mesh by the module)
  if (r.solaris) {
    for (const sgn of [-1, 1]) {
      const x = sgn * (W / 2 + 0.55);
      timber.cyl(F.m(x, H, -L / 2 + 0.4, 1, 1, 1), 0.07, 0.05, 3.5, 6, 'both');
      timber.box(F.m(x, H + 3.2, -L / 2 + 0.4, 1.7, 0.08, 0.08, 0));
      const top = F.point(x, H + 3.15, -L / 2 + 0.4, new THREE.Vector3());
      r.banners.push({
        x: top.x, y: top.y, z: top.z, yaw: r.yaw, width: 1.4, height: 2.1,
        colorA: sgn < 0 ? '#17c4e0' : '#e6b422', colorB: sgn < 0 ? '#e6b422' : '#17c4e0', stripes: 4, flutter: 1,
      });
    }
  }
}

// ───────────────────────────── REEF ─────────────────────────────

function reefRamp(r: R): void {
  const { W, L, H, sink, rnd, F, ctx } = r;
  const wy = r.waterY;
  const seed = (r.pose.x * 0.173 + r.pose.z * 0.311) % 97;
  const det = Math.max(0.6, ctx.q.detail);
  const p = new THREE.Vector3();
  const noise = (x: number, z: number, o: number): number => {
    F.point(x, 0, z, p);
    return fbm3(p.x * 0.11 + seed + o, p.z * 0.11 - seed * 0.7, o * 0.5, 3) - 0.5;
  };

  /**
   * Height (ramp-local, 0 = water) of the reef mound. INSIDE the physics footprint it IS the wedge plane (+-2 cm of
   * noise); outside, a noisy rim ridge rises beside the lane, the whole thing flares wider toward the lip, drops away
   * under the lip and slopes under the water at the approach, so the plan outline is organic, not a rectangle.
   */
  const hAt = (x: number, z: number): number => {
    const dx = Math.max(0, Math.abs(x) - W / 2);
    const dzF = Math.max(0, -L / 2 - z);
    const dzB = Math.max(0, z - L / 2);
    const zc = Math.min(L / 2, Math.max(-L / 2, z));
    let h = topY(r, zc);
    if (dx === 0 && dzF === 0 && dzB === 0) return h + noise(x, z, 3.3) * 0.04;
    const lip = smooth01((L / 2 - 6 - z) / (L - 6));
    const n = noise(x, z, 0);
    const dxw = (dx * (1 + 0.9 * n)) / (1 + 0.55 * lip);
    const rimAmp = 0.45 + 0.9 * (noise(x, z, 7) + 0.5);
    const rim = rimAmp * smooth01(dxw / 1.3) * (1 - smooth01((dxw - 1.3) / 2.6)) * (1 - smooth01(dzF / 3)) * (1 - smooth01(dzB / 7));
    const fall = 5.4 * smooth01((dxw - 1.5) / 6.5) + 0.12 * dxw;
    h += rim - fall;
    const dFw = dzF * (1 + 0.6 * n);
    if (dFw > 0) h -= 0.3 + 1.35 * Math.pow(dFw, 1.15);
    h -= 0.45 * dzB;
    return Math.max(h, -2.6);
  };

  // organic mossy mound: one grid over an extended outline
  const mx = 6.5;
  const mzF = 6;
  const mzB = 5;
  const sp = 1.15 / det;
  const nx = Math.ceil((W + 2 * mx) / sp);
  const nz = Math.ceil((L + mzF + mzB) / sp);
  const pts = new Float32Array((nz + 1) * (nx + 1) * 3);
  for (let i = 0; i <= nz; i++) {
    const z = L / 2 + mzB - (i / nz) * (L + mzF + mzB);
    for (let j = 0; j <= nx; j++) {
      const x = -(W / 2 + mx) + (j / nx) * (W + 2 * mx);
      const k = (i * (nx + 1) + j) * 3;
      pts[k] = x; pts[k + 1] = hAt(x, z); pts[k + 2] = z;
    }
  }
  sink.terrain('mossRock', wy).grid(nz + 1, nx + 1, pts, {}, F.base);

  // lumpy boulders riding the rim crest (kept outside the footprint) with mossy and bare faces
  const rock = sink.terrain(r.solaris ? 'rock' : 'darkConcrete', wy);
  const moss = sink.terrain(r.solaris ? 'mossRock' : 'rock', wy);
  for (const sgn of [-1, 1]) {
    for (let a = -L / 2 - 1; a < L / 2 + 4; a += 2.3 * (0.75 + rnd() * 0.6)) {
      const z = -a;
      const rad = 0.7 + rnd() * 0.9;
      const rx = rad * (0.9 + rnd() * 0.3);
      const cx = sgn * (W / 2 + 1.38 * rx + rnd() * 0.6);
      const cy = hAt(cx, z) - 0.15 + rad * 0.35;
      rockBlob(rnd() < 0.5 ? moss : rock, F.m(cx, cy, z, rx, rad * 0.8, rad * 1.2, rnd() * 6), { seed: seed + a * 3.1 + sgn, seg: 9, rings: 6, amp: 0.3, detail: ctx.q.detail });
    }
  }
  // flared lip: a few big boulders on the lip shoulders, tops kept under the lip height
  for (const sgn of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const rad = 1.0 + rnd() * 0.8;
      const cx = sgn * (W / 2 + 1.38 * rad * 1.1 + 0.8 + k * 1.1);
      const z = -L / 2 - 0.6 - k * 1.7 - rnd();
      const cy = Math.min(hAt(cx, z) + rad * 0.3, H - 0.4 - rad * 0.7);
      rockBlob(moss, F.m(cx, cy, z, rad * 1.1, rad * 0.7, rad, rnd() * 6), { seed: seed + k * 5.3 + sgn * 2, seg: 8, rings: 5, amp: 0.3, detail: ctx.q.detail });
    }
  }

  // surf: foam hugging the organic waterline contour along both sides and around the lip drop-off
  for (const sgn of [-1, 1]) {
    const line: Array<[number, number]> = [];
    for (let z = L / 2 + 5; z >= -L / 2 - 3; z -= 1.5) {
      let dxc = 0;
      for (let dx = 12; dx > 0; dx -= 0.15) {
        if (hAt(sgn * (W / 2 + dx), z) > 0.05) { dxc = dx; break; }
      }
      line.push([sgn * (W / 2 + dxc + 0.25), z]);
    }
    foamStrip(r, line, 0.6, 0.06);
  }
  {
    const line: Array<[number, number]> = [];
    for (let x = -(W / 2 + 7); x <= W / 2 + 7; x += 1.5) {
      let zc = -L / 2;
      for (let zz = -L / 2 - 12; zz < -L / 2; zz += 0.15) {
        if (hAt(x, zz) > 0.05) { zc = zz; break; }
      }
      line.push([x, zc - 0.25]);
    }
    foamStrip(r, line, 0.7, 0.06);
  }
  // white surf lines washing over the lower deck (3 cm proud of the plane, within tolerance)
  for (let k = 0; k < 3; k++) {
    const z0 = L / 2 - 0.9 - k * (1.1 + k * 0.6);
    if (z0 < -L / 2 + 1) break;
    const line: Array<[number, number]> = [];
    for (let i = 0; i < 14; i++) {
      const x = -W / 2 + 0.15 + (i / 13) * (W - 0.3);
      line.push([x, z0 + 0.32 * Math.sin(x * 1.15 + k * 2.1 + seed)]);
    }
    // keep them on the deck: y follows the plane
    const e = F.base.elements;
    const P = new Float32Array(line.length * 3);
    const S = new Float32Array(line.length * 3);
    const v = new THREE.Vector3();
    const tA = Math.tan(r.A);
    line.forEach(([x, z], i) => {
      F.point(x, topY(r, z) + 0.032, z, v);
      P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
      const hw = 0.2 + 0.07 * Math.sin(x * 2.3 + k);
      const ly = -tA * hw;
      S[i * 3] = e[8]! * hw + e[4]! * ly;
      S[i * 3 + 1] = e[9]! * hw + e[5]! * ly;
      S[i * 3 + 2] = e[10]! * hw + e[6]! * ly;
    });
    r.foam.add(P, S, 0.5);
  }

  if (r.solaris) approachBeacons(r);
}

/** Pennant poles + lanterns on rock cairns just outside the lane edges at the reef approach (the shortcut marker). */
function approachBeacons(r: R): void {
  const { W, L, F, sink, rnd, ctx } = r;
  const timber = sink.surface('timber');
  const brass = sink.surface('rustSteel');
  const lamp = sink.emissive('#ff9b26', 2.6);
  const rock = sink.terrain('rock', r.waterY);
  const v = new THREE.Vector3();
  for (const sgn of [-1, 1]) {
    const x = sgn * (W / 2 + 2.8);
    const z = L / 2 + 7 + rnd() * 2;
    rockBlob(rock, F.m(x, -0.55, z, 1.5, 1.05, 1.5, rnd() * 6), { seed: 41 + sgn, seg: 9, rings: 5, amp: 0.3, detail: ctx.q.detail });
    timber.cyl(F.m(x, -2.6, z), 0.22, 0.14, 10.6, 8, 'both');
    timber.box(F.m(x, 7.1, z, 2.0, 0.09, 0.09));
    brass.sphere(F.m(x, 8.15, z, 0.22, 0.22, 0.22), 8, 5);
    lamp.sphere(F.m(x, 8.65, z, 0.36, 0.44, 0.36), 8, 6);
    F.point(x, 7.0, z, v);
    r.banners.push({ x: v.x, y: v.y, z: v.z, yaw: r.yaw, width: 1.7, height: 2.6, colorA: sgn < 0 ? '#17c4e0' : '#e6b422', colorB: sgn < 0 ? '#e6b422' : '#17c4e0', stripes: 5, flutter: 1.2 });
    F.point(x, 8.65, z, v);
    r.lamps.push({ x: v.x, y: v.y, z: v.z, color: '#ffb84a' });
  }
}

// ───────────────────────────── BARGE ─────────────────────────────

// sector:harbor ─ the Solaris lodged barge: a colossal half-sunken hull. Everything is outside or flush with the physics wedge
// (decks <= 1.5 cm proud); the tall torn flanks, crumpled bow, spilled cargo and foam skirts sit beside it.
function bargeHero(r: R): void {
  const { W, L, H, S, sink, rnd, F } = r;
  const dens = Math.max(0.4, r.ctx.q.density);
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const dark = sink.surface('concrete');
  const hazard = sink.surface('hazard');
  const timber = sink.surface('timber');
  const terra = sink.surface('terracotta');
  const rope = sink.surface('sand', false);
  const depth = r.depth + 0.6;
  const hl = L / 2;
  const hA = 2.8; // flank height above the deck at the water end
  const hL = 5.8; // ... and at the lip end
  const flankH = (a: number): number => hA + (hL - hA) * ((a + hl) / L);
  body(dark, r, 0, W, -depth);

  // ── deck: long planks along the slope with butt joints; steel hatch covers with hazard borders (all <= 1.5 cm proud)
  const nPl = Math.max(8, Math.round(W / 0.62));
  const pw = W / nPl;
  const T = 0.12;
  for (let i = 0; i < nPl; i++) {
    const x = -W / 2 + (i + 0.5) * pw;
    const cut = S * (0.3 + rnd() * 0.4);
    for (const [d0, d1] of [[0, cut], [cut, S]] as const) {
      const top = -rnd() * 0.01;
      timber.box(slabM(r, x, (d0 + d1) / 2, top - T / 2, pw - 0.04, T, d1 - d0 - 0.04));
    }
  }
  const hatch = (xc: number, dc: number, w: number, l: number): void => {
    steel.box(slabM(r, xc, dc, 0.012 - 0.03, w, 0.06, l));
    for (const sx of [-1, 1]) hazard.box(slabM(r, xc + sx * (w / 2 - 0.17), dc, 0.016 - 0.015, 0.34, 0.03, l));
    for (const sz of [-1, 1]) hazard.box(slabM(r, xc, dc + sz * (l / 2 - 0.17), 0.016 - 0.015, w - 0.68, 0.03, 0.34));
    const nx = Math.max(2, Math.round(w / 1.3));
    const nz = Math.max(2, Math.round(l / 1.3));
    for (let i = 0; i < nx; i++) for (const sz of [-1, 1]) steel.box(slabM(r, xc - w / 2 + 0.7 + (i * (w - 1.4)) / (nx - 1), dc + sz * (l / 2 - 0.45), 0.02, 0.12, 0.03, 0.12));
    for (let i = 0; i < nz; i++) for (const sx of [-1, 1]) steel.box(slabM(r, xc + sx * (w / 2 - 0.45), dc - l / 2 + 0.7 + (i * (l - 1.4)) / (nz - 1), 0.02, 0.12, 0.03, 0.12));
  };
  hatch(-W * 0.2, S * 0.3, 5.2, 4.2);
  hatch(W * 0.2, S * 0.58, 4.4, 3.6);
  if (S > 20) hatch(-W * 0.14, S * 0.84, 3.2, 2.8);
  // alternating hazard / dark kerb strips along both deck edges and a heavy lip band
  const nE = Math.max(6, Math.round(S / 1.5));
  for (const sgn of [-1, 1]) {
    for (let i = 0; i < nE; i++) (i % 2 ? dark : hazard).box(slabM(r, sgn * (W / 2 - 0.3), (i + 0.5) * (S / nE), 0.0, 0.5, 0.02, S / nE - 0.02));
  }
  const bands = Math.max(4, Math.round(W / 0.9));
  for (let i = 0; i < bands; i++) (i % 2 ? dark : hazard).box(slabM(r, -W / 2 + (i + 0.5) * (W / bands), S - 0.45, 0.0, W / bands - 0.02, 0.025, 0.9));

  // ── tall torn flanks (outside the footprint), strakes, ribs, seams, flaps and hanging cables
  for (const sgn of [-1, 1]) {
    const x = sgn * (W / 2 + 0.3);
    const xo = sgn * (W / 2 + 0.3 + 0.25);
    const pts: number[] = [-hl, -depth, hl, -depth];
    const nTop = 14;
    for (let k = 0; k <= nTop; k++) {
      const a = hl - (k / nTop) * L;
      const edge = k === 0 || k === nTop;
      const tear = edge ? 0 : rnd() < 0.3 ? -(0.8 + rnd() * 1.7) : (rnd() - 0.5) * 0.5;
      pts.push(a, lerpA(r, a) + flankH(a) + tear);
    }
    sideProfile(painted, r, x, 0.5, pts);
    for (const k of [0.8, 1.9, 3.0]) {
      const d0 = S * Math.max(0, (k + 0.5 - hA) / (hL - hA));
      if (S - d0 < 3) continue;
      steel.box(slabM(r, sgn * (W / 2 + 0.62), (d0 + S) / 2, k, 0.16, 0.24, S - d0));
    }
    const ribStep = 3.2;
    for (let d = 1.0; d < S - 0.5; d += ribStep) {
      const z = L / 2 - d * r.cA;
      const y1 = topY(r, z) + flankH(-z) - 0.45;
      const y0 = -depth + 0.4;
      steel.box(F.m(xo + sgn * 0.08, (y0 + y1) / 2, z, 0.2, y1 - y0, 0.36));
    }
    for (let d = 1.6; d < S - 0.5; d += 1.8) {
      for (const k of [0.45, 1.5]) steel.box(slabM(r, sgn * (W / 2 + 0.58), d, k, 0.12, 0.12, 0.12));
    }
    // hazard-striped belt near the lip end
    for (let i = 0; i < 6; i++) (i % 2 ? dark : hazard).box(slabM(r, sgn * (W / 2 + 0.58), S - 1.0 - i * 1.4, 2.5, 0.1, 0.55, 1.38));
    // torn flaps leaning out of the broken top edge
    for (let k = 0; k < 3; k++) {
      const d = S * (0.2 + 0.28 * k + rnd() * 0.1);
      const z = L / 2 - d * r.cA;
      const y = topY(r, z) + flankH(-z) - 1.1;
      painted.box(F.m(sgn * (W / 2 + 0.75), y, z, 0.12, 1.5 + rnd(), 2.0 + rnd(), 0, 0, sgn * (0.5 + rnd() * 0.5)));
    }
    // cables hanging from the flank tops into the water, one slack hawser looped over the side
    for (let k = 0; k < 3; k++) {
      const d = S * (0.25 + 0.27 * k);
      const z = L / 2 - d * r.cA;
      const y = topY(r, z) + flankH(-z) - 0.3;
      strut(rope, F.base, xo, y, z, xo + sgn * (0.5 + rnd() * 1.2), y - 3.5 - rnd() * 2.5, z + (rnd() - 0.5) * 1.5, 0.1);
    }
  }

  // ── crumpled bow: buckled plates and a sunken knuckle beyond the water end, outside the footprint
  {
    const run = 1.5;
    const ang = Math.atan2(depth - 0.045, run);
    const len = Math.hypot(depth - 0.045, run);
    steel.box(F.m(0, -(depth + 0.045) / 2 - 0.05, L / 2 + run / 2, W + 0.8, 0.16, len, 0, ang));
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const z = L / 2 + 0.6 + k * 1.1 + rnd();
        const x = sgn * (W / 2 + 0.9 + rnd() * 2.0);
        const y = -0.7 + rnd() * 2.3;
        (k % 2 ? steel : painted).box(F.m(x, y, z, 2.6 + rnd() * 2, 0.16, 2.0 + rnd() * 1.5, rnd() * 3, (rnd() - 0.5) * 0.9, sgn * (0.4 + rnd() * 0.8)));
      }
    }
  }

  // ── lip back wall with bulkhead ribs and dark hatches (as the Ironvale-neutral hull, but painted plate)
  {
    const wallH = H - 0.045 + depth;
    const yc = (H - 0.045 - depth) / 2;
    const zb = -L / 2 - 0.15;
    painted.box(F.m(0, yc, zb, W + 0.8, wallH, 0.3));
    const nRib = Math.max(2, Math.round(W / 3.2));
    for (let i = 0; i <= nRib; i++) steel.box(F.m(-W / 2 + (i / nRib) * W, yc, zb - 0.4, 0.3, wallH, 0.5));
    for (const f of [0.18, 0.5, 0.82]) steel.box(F.m(0, -depth + wallH * f, zb - 0.4, W + 0.6, 0.38, 0.5));
    const nh = Math.max(1, Math.round(W / 14));
    for (let i = 0; i < nh; i++) {
      const xh = nh === 1 ? W * 0.18 : -W / 2 + ((i + 0.5) / nh) * W;
      dark.box(F.m(xh, -depth + wallH * 0.42, zb - 0.03, 2.4, Math.min(2.2, wallH * 0.3), 0.34));
    }
  }

  // ── spilled cargo: half-sunk containers, crates and drums around the hull, and a debris line along both waterlines
  const nCont = Math.max(3, Math.round(6 * dens));
  const cm = [painted, terra, steel, hazard];
  for (let k = 0; k < nCont; k++) {
    const sgn = k % 3 === 2 ? -1 : 1;
    const x = sgn * (W / 2 + 3 + rnd() * 6);
    const z = -L / 2 + 1 + rnd() * (L + 3);
    cm[k % cm.length]!.box(F.m(x, -0.5 + rnd() * 0.9, z, 2.4, 2.4, 6.0, rnd() * 3, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.6));
  }
  for (let k = 0; k < Math.max(4, Math.round(9 * dens)); k++) {
    const sgn = rnd() < 0.5 ? -1 : 1;
    const s = 0.7 + rnd() * 0.8;
    timber.box(F.m(sgn * (W / 2 + 1.5 + rnd() * 7), -0.1 + rnd() * 0.3, -L / 2 + rnd() * (L + 6), s, s, s, rnd() * 3, (rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.7));
  }
  for (let k = 0; k < 4; k++) {
    const sgn = rnd() < 0.5 ? -1 : 1;
    dark.cyl(F.m(sgn * (W / 2 + 1.5 + rnd() * 6), 0.0, -L / 2 + rnd() * (L + 4), 1, 1, 1, 0, (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 1.5), 0.36, 0.36, 0.9, 8, 'both');
  }

  // ── foam skirts: surf along both hull sides and across the buckled bow
  const p = new THREE.Vector3();
  const e = F.base.elements;
  for (const sgn of [-1, 1]) {
    const n = 12;
    const fp = new Float32Array(n * 3);
    const sd = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const z = L / 2 + 3.0 - (i / (n - 1)) * (L + 3.4);
      F.point(sgn * (W / 2 + 1.05 + 0.25 * Math.sin(i * 1.7 + sgn)), 0.07, z, p);
      fp[i * 3] = p.x; fp[i * 3 + 1] = p.y; fp[i * 3 + 2] = p.z;
      const hw = 0.9 + 0.3 * Math.sin(i * 2.3 + sgn);
      sd[i * 3] = e[0]! * hw; sd[i * 3 + 1] = e[1]! * hw; sd[i * 3 + 2] = e[2]! * hw;
    }
    r.foam.add(fp, sd, 0.4);
  }
  {
    const n = 12;
    const fp = new Float32Array(n * 3);
    const sd = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      F.point(-W / 2 - 1.5 + (i / (n - 1)) * (W + 3.0), 0.07, L / 2 + 2.6 + 0.4 * Math.sin(i * 1.3), p);
      fp[i * 3] = p.x; fp[i * 3 + 1] = p.y; fp[i * 3 + 2] = p.z;
      sd[i * 3] = e[8]! * 1.1; sd[i * 3 + 1] = e[9]! * 1.1; sd[i * 3 + 2] = e[10]! * 1.1;
    }
    r.foam.add(fp, sd, 0.4);
  }
}

function bargeRamp(r: R): void {
  if (r.solaris) { bargeHero(r); return; } // sector:harbor: the Solaris Barge Drop hull (shared with the falling barge)
  const { W, L, H, S, sink, rnd, ctx } = r;
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const dark = sink.surface('darkConcrete');
  const hazard = sink.surface('hazard');
  const depth = r.depth + 0.6;
  const dens = Math.max(0.4, ctx.q.density);

  // dark under-deck body (4.5 cm below the plane so plate seams read as shadow gaps)
  body(dark, r, 0, W, -depth);

  // riveted deck plates
  const nAc = Math.max(1, Math.round(W / 3.1));
  const nAl = Math.max(1, Math.round(S / 4.2));
  const pw = W / nAc;
  const pl = S / nAl;
  const rs = (W * S > 350 ? 1.35 : 0.95) / dens;
  const T = 0.09;
  for (let ia = 0; ia < nAc; ia++) {
    for (let ib = 0; ib < nAl; ib++) {
      const x = -W / 2 + (ia + 0.5) * pw;
      const d = (ib + 0.5) * pl;
      const top = -rnd() * 0.01;
      const sx = pw - 0.05;
      const sz = pl - 0.05;
      (rnd() < 0.12 ? painted : steel).box(slabM(r, x, d, top - T / 2, sx, T, sz));
      // rivets along the two long edges (flush strip heads, 2 cm proud)
      const nr = Math.max(2, Math.floor((sz - 0.4) / rs) + 1);
      for (const e of [-1, 1]) {
        for (let k = 0; k < nr; k++) {
          const dd = d - (sz - 0.4) / 2 + (k / (nr - 1)) * (sz - 0.4);
          steel.box(slabM(r, x + e * (sx / 2 - 0.14), dd, top + 0.011, 0.09, 0.022, 0.09));
        }
      }
    }
  }

  // hull sides (bulwarks) with stiffener ribs and a coaming bar
  const bw = 1.1;
  const hl = L / 2;
  for (const sgn of [-1, 1]) {
    const x = sgn * (W / 2 + 0.2);
    sideProfile(steel, r, x, 0.4, [-hl, -depth, hl, -depth, hl, H + bw, -hl, bw]);
    steel.box(slabM(r, x, S / 2, bw * r.cA + 0.09, 0.62, 0.18, S + 0.05));
    for (let d = 0.8; d < S; d += 3.0) {
      const z = L / 2 - d * r.cA;
      const y1 = topY(r, z) + bw;
      const y0 = -depth + 0.4;
      steel.box(r.F.m(sgn * (W / 2 + 0.4 + 0.1), (y0 + y1) / 2, z, 0.2, y1 - y0, 0.34));
    }
    // two horizontal strakes along the outside
    for (const k of [0.3, -0.9]) steel.box(slabM(r, sgn * (W / 2 + 0.46), S / 2, k, 0.12, 0.2, S));
    // bollards on the coaming
    for (let d = 2.2; d < S - 1; d += 7.5) {
      const z = L / 2 - d * r.cA;
      steel.cyl(r.F.m(sgn * (W / 2 + 0.2), topY(r, z) + bw + 0.18, z), 0.22, 0.17, 0.5, 8, 'top');
    }
  }

  // bow knuckle: sloped plate dipping under the water at the approach edge
  {
    const run = 1.5;
    const ang = Math.atan2(depth - 0.045, run);
    const len = Math.hypot(depth - 0.045, run);
    steel.box(r.F.m(0, -(depth + 0.045) / 2 - 0.05, L / 2 + run / 2, W + 0.8, 0.16, len, 0, ang));
  }

  // lip back wall with bulkhead ribs, girders and dark hatches
  {
    const wallH = H - 0.045 + depth;
    const yc = (H - 0.045 - depth) / 2;
    const zb = -L / 2 - 0.15;
    steel.box(r.F.m(0, yc, zb, W + 0.8, wallH, 0.3));
    const nRib = Math.max(2, Math.round(W / 3.2));
    for (let i = 0; i <= nRib; i++) {
      const x = -W / 2 + (i / nRib) * W;
      steel.box(r.F.m(x, yc, zb - 0.4, 0.3, wallH, 0.5));
    }
    for (const f of [0.18, 0.5, 0.82]) {
      steel.box(r.F.m(0, -depth + wallH * f, zb - 0.4, W + 0.6, 0.38, 0.5));
    }
    const nh = Math.max(1, Math.round(W / 14));
    for (let i = 0; i < nh; i++) {
      const x = nh === 1 ? W * 0.18 : -W / 2 + ((i + 0.5) / nh) * W;
      dark.box(r.F.m(x, -depth + wallH * 0.42, zb - 0.03, 2.4, Math.min(2.2, wallH * 0.3), 0.34));
    }
    // hazard stripe along the lip's top corner
    const nz = Math.round(W / 0.9);
    for (let i = 0; i < nz; i++) {
      const x = -W / 2 + (i + 0.5) * (W / nz);
      (i % 2 ? dark : hazard).box(r.F.m(x, H - 0.4, zb - 0.62, W / nz - 0.02, 0.5, 0.04));
    }
  }

  // read-the-jump dressing (all <= 2 cm proud): chevrons pointing up the slope at the approach edge and the lip,
  // yellow guide lines, long rust streaks, lamps at the lip, waterline staining and foam
  {
    const pitch = Math.max(1.0, Math.min(2.2, W / 6));
    chevronBand(hazard, dark, r, 0.8, 1.4, -W / 2 + 0.15, W / 2 - 0.15, 0.018, pitch);
    chevronBand(hazard, dark, r, S - 0.75, 1.3, -W / 2 + 0.15, W / 2 - 0.15, 0.018, pitch);
    for (const sgn of [-1, 1]) slab(hazard, r, sgn * (W / 2 - 0.5), S / 2, 0.014, 0.22, 0.02, S - 3.6);
    const nStreak = Math.max(4, Math.round(W * 0.8));
    for (let k = 0; k < nStreak; k++) {
      const len = S * (0.2 + rnd() * 0.45);
      slab(dark, r, (rnd() - 0.5) * (W - 1), S - 1.8 - len / 2 - rnd() * S * 0.25, 0.012, 0.08 + rnd() * 0.25, 0.02, len);
    }
    for (const sgn of [-1, 1]) {
      // wet band on the outer hull at the water line
      dark.box(r.F.m(sgn * (W / 2 + 0.43), 0.1, L / 2 - 7, 0.05, 1.5, 14));
      // lip lamp posts on the coaming
      const x = sgn * (W / 2 + 0.2);
      const z = L / 2 - (S - 0.6) * r.cA;
      const y = topY(r, z) + bw;
      steel.cyl(r.F.m(x, y + 0.1, z), 0.07, 0.07, 1.4, 6, 'both');
      sink.emissive('#ffb02e', 3.2).sphere(r.F.m(x, y + 1.65, z, 0.24, 0.28, 0.24), 8, 6);
      const v = r.F.point(x, y + 1.65, z, new THREE.Vector3());
      r.lamps.push({ x: v.x, y: v.y, z: v.z, color: sgn < 0 ? '#ff3b2a' : '#ffb84a' });
      // foam wake along the hull side and around the bow
      const line: Array<[number, number]> = [];
      for (let zz = L / 2 + 3; zz > L / 2 - 14; zz -= 1.6) line.push([sgn * (W / 2 + 0.9 + 0.25 * Math.sin(zz * 0.9)), zz]);
      foamStrip(r, line, 0.7, 0.07);
    }
    const bow: Array<[number, number]> = [];
    for (let x = -W / 2 - 1.2; x <= W / 2 + 1.2; x += 1.4) bow.push([x, L / 2 + 2.3 + 0.4 * Math.sin(x * 0.8)]);
    foamStrip(r, bow, 0.8, 0.07);
  }
}

// ───────────────────────────── STONE ─────────────────────────────

/**
 * Ashlar paving over the lateral range x0..x1, brick-bonded in blocks of ~colW x rowL with jittered joints and a mix of
 * materials. Joints are 6 cm wide and show the dark underlay (stained look); every 4th joint is an expansion joint with a
 * bronze strip. Block tops sit 1.2-1.8 cm under `lift` (the plane + lift).
 */
function paving(r: R, x0: number, x1: number, lift: number, mats: GeoBuilder[], weights: number[], colW: number, rowL: number, brass: GeoBuilder): void {
  const { S, rnd } = r;
  const width = x1 - x0;
  if (width < 0.4) return;
  const nCols = Math.max(1, Math.round(width / colW));
  const bw = width / nCols;
  const nRows = Math.max(2, Math.round(S / rowL));
  const bl = S / nRows;
  const total = weights.reduce((a, b) => a + b, 0);
  const pick = (): GeoBuilder => {
    let t = rnd() * total;
    for (let i = 0; i < mats.length; i++) { t -= weights[i]!; if (t <= 0) return mats[i]!; }
    return mats[0]!;
  };
  for (let ib = 0; ib < nRows; ib++) {
    const d = (ib + 0.5) * bl;
    const edges: number[] = [x0];
    if (ib % 2 === 0) for (let k = 1; k < nCols; k++) edges.push(x0 + k * bw + (rnd() - 0.5) * bw * 0.18);
    else for (let k = 0; k < nCols; k++) edges.push(x0 + (k + 0.5) * bw + (rnd() - 0.5) * bw * 0.18);
    edges.push(x1);
    const expansion = ib % 4 === 3;
    for (let k = 0; k < edges.length - 1; k++) {
      const a = edges[k]!;
      const b = edges[k + 1]!;
      if (b - a < 0.3) continue;
      const top = lift - 0.012 - rnd() * 0.006;
      pick().box(slabM(r, (a + b) / 2, d, top - 0.18, b - a - 0.06, 0.36, bl - 0.06 - (expansion ? 0.05 : 0)));
    }
    if (expansion && ib < nRows - 1) slab(brass, r, (x0 + x1) / 2, (ib + 1) * bl, lift - 0.03, width, 0.02, 0.05);
  }
}

/** Widest gap (m) between a stone ramp's edge and the bank that its wing wall still closes (courses other than Solaris / Ironvale). */
export const WING_MAX_GAP = 4;
/** How far (m) a wing wall runs past the bank it closes up to (its `x1`), so the test knows the longest drawn wing. */
export const WING_OVER_BANK = 2.5;

function stoneRamp(r: R): void {
  const { W, L, H, S, sink, rnd, ctx } = r;
  // Solaris: sun-bleached limestone with marble trim and a mosaic inlay. Ironvale: a poured concrete outfall apron
  // with steel-faced edge beams and a hazard-striped centre line.
  const lime = sink.surface(r.solaris ? 'limestone' : 'concrete');
  const sandB = sink.surface(r.solaris ? 'sand' : 'concrete');
  const marble = sink.surface(r.solaris ? 'marble' : 'darkConcrete');
  const mosaic = sink.surface(r.solaris ? 'mosaic' : 'hazard');
  const dark = sink.surface(r.solaris ? 'sand' : 'darkConcrete');
  const brass = sink.surface(r.solaris ? 'bronze' : 'rustSteel');
  const steel = sink.surface('rustSteel');
  const depth = r.depth;

  // dark underlay: shows through the joints as stained mortar
  body(dark, r, 0, W, -depth);

  // paving at a readable scale (3 x 2.4 m blocks) with a mix of tones
  paving(r, -W / 2, W / 2, 0, [lime, sandB, marble], r.solaris ? [6, 2, 0.5] : [7, 1.4, 0], 3.0, 2.4, brass);

  // bevelled lip: marble nosing with a bronze edge strip (3 cm under the plane at the very edge)
  slab(marble, r, 0, S - 0.32, -0.006, W, 0.05, 0.64);
  slab(brass, r, 0, S - 0.05, -0.03, W, 0.03, 0.1);

  // carved inlay: centre strip, border lines and diamond medallions (<= 1.2 cm proud)
  mosaic.box(slabM(r, 0, S / 2, -0.015, 0.9, 0.03, S - 1.2));
  for (const sgn of [-1, 1]) marble.box(slabM(r, sgn * 0.58, S / 2, -0.015, 0.09, 0.03, S - 1.2));
  for (let d = 1.6; d < S - 1.4; d += 2.6) marble.box(slabM(r, 0, d, 0.012 - 0.01, 0.62, 0.02, 0.62, Math.PI / 4));
  // wet staining: long dark streaks down the slope and at the lip
  for (let k = 0; k < Math.round(W * 0.7); k++) {
    const len = S * (0.15 + rnd() * 0.3);
    slab(dark, r, (rnd() - 0.5) * (W - 1), S - 0.9 - len / 2 - rnd() * S * 0.3, 0.004, 0.08 + rnd() * 0.2, 0.01, len);
  }

  // chamfered, carved edge blocks (outside the footprint) with finials at the lip
  const nC = Math.max(2, Math.round(S / 2.3));
  const cl = S / nC;
  for (const sgn of [-1, 1]) {
    // profile authored with the inner face at -x; mirrored for the left curb so the shoulder is outermost
    const pts = [-0.5, -1.2, 0.5, -1.2, 0.5, 0.36, 0.33, 0.56, -0.2, 0.56, -0.5, 0.34];
    if (sgn < 0) for (let i = 0; i < pts.length; i += 2) pts[i] = -pts[i]!;
    for (let k = 0; k < nC; k++) {
      marble.prism(slabM(r, sgn * (W / 2 + 0.5), (k + 0.5) * cl, 0, 1, 1, 1), pts, cl - 0.06);
    }
    const dF = S - 0.55;
    lime.box(slabM(r, sgn * (W / 2 + 0.5), dF, 0.56 + 0.35, 0.78, 0.7, 0.78));
    if (r.solaris) marble.sphere(slabM(r, sgn * (W / 2 + 0.5), dF, 0.56 + 0.7 + 0.3, 0.34, 0.34, 0.34), 12, 8);
    else steel.box(slabM(r, sgn * (W / 2 + 0.5), dF, 0.56 + 0.7 + 0.12, 0.84, 0.24, 0.84));
  }

  // wing walls: close the gap between the lane and the channel banks (walls BESIDE the wedge, 0.4 m above the plane,
  // paved on top, with a coping stone along the outer edge) so no water shows beside the take-off.
  // Only the physics wedge is solid: a wing wall is a drawn dam that boats pass straight through. Solaris and Ironvale
  // keep theirs (their ramps close narrow lanes); on the other courses a side is only closed when the gap is too narrow
  // for a boat, so the take-off is never wider on screen than in the simulation.
  {
    const hwCh = ctx.frame(r.def.branch, r.def.s, r.def.u).halfWidth;
    const closedLanes = r.solaris || ctx.id === 'ironvale';
    for (const sgn of [-1, 1]) {
      const bank = hwCh - sgn * r.def.u; // lateral distance from the ramp centre to that bank (ignores the small yaw)
      if (!closedLanes && bank - W / 2 > WING_MAX_GAP) continue;
      const x0 = W / 2 + 1.0;
      const x1 = bank + WING_OVER_BANK;
      if (x1 - x0 < 0.8) continue;
      const wd = x1 - x0;
      const xc = sgn * (x0 + wd / 2);
      sideProfile(lime, r, xc, wd, [-L / 2, -depth, L / 2, -depth, L / 2, H + 0.4 - 0.05, -L / 2, 0.4 - 0.05]);
      const a = sgn > 0 ? x0 : -x1;
      paving(r, a, a + wd, 0.4, [lime, sandB], [6, 2], 3.0, 2.4, brass);
      // coping + stained joints at the outer end
      slab(marble, r, xc, S / 2, 0.46, wd, 0.06, S);
    }
  }

  // cornice under the lip + stepped plinth leading into the water at the approach
  sandB.box(slabM(r, 0, S - 0.05, -0.34 - 0.2, W + 2.2, 0.4, 1.0));
  lime.box(r.F.m(0, -0.55, L / 2 + 0.9, W + 1.4, 0.5, 1.8));
  lime.box(r.F.m(0, -1.0, L / 2 + 2.3, W + 2.2, 0.5, 1.4));
}

// ───────────────────────────── RAILCAR ─────────────────────────────

const IBEAM = [-0.2, 0, 0.2, 0, 0.2, 0.1, 0.05, 0.1, 0.05, 0.6, 0.2, 0.6, 0.2, 0.7, -0.2, 0.7, -0.2, 0.6, -0.05, 0.6, -0.05, 0.1, -0.2, 0.1];

/** A derelict freight car in its own frame (local +Z = along the car, +Y up): boxcar with ribbed sides or a tank car. */
function railCar(r: R, c: LFrame, tank: boolean): void {
  const { sink, rnd, ctx } = r;
  const steel = sink.surface('rustSteel');
  const dark = sink.surface('darkConcrete');
  const paint = sink.surface('paintedSteel');
  const seg = Math.max(8, Math.round(14 * ctx.q.detail));
  const Lc = 12.4;
  const Wc = 3.0;
  // underframe, couplers and two bogies (frame, axles, wheels)
  steel.box(c.m(0, 0.35, 0, Wc, 0.5, Lc));
  for (const sg of [-1, 1]) {
    steel.box(c.m(0, 0.45, sg * (Lc / 2 + 0.45), 0.5, 0.35, 1.0));
    for (const x of [-0.8, 0.8]) steel.cyl(c.m(x, 0.45, sg * (Lc / 2 + 0.1), 1, 1, 1, 0, sg * (Math.PI / 2)), 0.16, 0.16, 0.5, 8, 'both');
  }
  for (const z of [-4.3, 4.3]) {
    steel.box(c.m(0, -0.1, z, 2.4, 0.3, 2.4));
    for (const dz of [-0.9, 0.9]) {
      steel.cyl(c.m(1.35, -0.55, z + dz, 1, 1, 1, 0, 0, Math.PI / 2), 0.07, 0.07, 2.7, 8, 'both');
      for (const sx of [-1, 1]) steel.cyl(c.m(sx * 1.2 + 0.07, -0.55, z + dz, 1, 1, 1, 0, 0, Math.PI / 2), 0.47, 0.47, 0.14, seg, 'both');
    }
  }
  if (tank) {
    paint.cyl(c.m(0, 1.85, -Lc / 2 + 0.6, 1, 1, 1, 0, Math.PI / 2), 1.5, 1.5, Lc - 1.2, seg, 'none');
    for (const sg of [-1, 1]) paint.sphere(c.m(0, 1.85, sg * (Lc / 2 - 0.6), 1.5, 1.5, 0.75), 12, 7);
    for (let z = -Lc / 2 + 1.6; z < Lc / 2 - 1; z += 2.2) steel.cyl(c.m(0, 1.85, z, 1, 1, 1, 0, Math.PI / 2), 1.53, 1.53, 0.12, seg, 'none');
    steel.cyl(c.m(0, 3.3, 0), 0.5, 0.4, 0.45, 8, 'both');
    steel.box(c.m(0, 3.35, -1.5, 0.5, 0.06, Lc * 0.6));
    for (const z of [-3.6, 3.6]) steel.box(c.m(0, 0.9, z, 2.2, 0.7, 0.4));
  } else {
    for (const sx of [-1, 1]) steel.box(c.m(sx * (Wc / 2 - 0.06), 1.95, 0, 0.12, 2.9, Lc));
    for (const sg of [-1, 1]) steel.box(c.m(0, 1.95, sg * (Lc / 2 - 0.06), Wc, 2.9, 0.12));
    for (let z = -Lc / 2 + 0.7; z < Lc / 2; z += 1.05) for (const sx of [-1, 1]) steel.box(c.m(sx * (Wc / 2 + 0.04), 1.95, z, 0.1, 2.9, 0.14));
    dark.box(c.m(Wc / 2 + 0.1, 1.7, 1.2, 0.1, 2.5, 2.6)); // sliding door
    steel.box(c.m(Wc / 2 + 0.14, 3.05, 1.2, 0.1, 0.12, 4.2)); // door track
    // torn roof: two panels survive
    for (const z of [-4.1, 0.3]) paint.box(c.m(0, 3.45, z, Wc + 0.2, 0.1, 3.8, 0, 0, (rnd() - 0.5) * 0.12));
  }
}

function railcarRamp(r: R): void {
  const { W, L, H, S, sink, rnd, ctx } = r;
  const steel = sink.surface('rustSteel');
  const timber = sink.surface('timber');
  const dark = sink.surface('darkConcrete');
  const char = sink.surface('carbon');
  const paint = sink.surface('paintedSteel');
  const seg = Math.max(8, Math.round(14 * ctx.q.detail));

  // thin sub-deck: the underside stays open so the bogies, wheels and rails read from the side and rear
  slab(dark, r, 0, S / 2, -0.04, W, 0.08, S);
  steel.prism(slabM(r, 0, S / 2, -0.62, 0.5, 0.7, 1), IBEAM, S + 0.4); // centre sill
  for (let d = 0.5; d < S; d += 2.2) steel.box(slabM(r, 0, d, -0.22, W - 0.3, 0.26, 0.18)); // cross bearers

  // deck: LARGE plates (2 x ~6 m) with riveted seams, plank sections and big irregular scorch patches
  const nAc = 2;
  const nAl = Math.max(2, Math.round(S / 6));
  const pw = W / nAc;
  const pl = S / nAl;
  for (let ia = 0; ia < nAc; ia++) {
    for (let ib = 0; ib < nAl; ib++) {
      const x = -W / 2 + (ia + 0.5) * pw;
      const d = (ib + 0.5) * pl;
      const top = -rnd() * 0.012;
      const k = rnd();
      (k < 0.22 ? timber : k < 0.35 ? paint : steel).box(slabM(r, x, d, top - 0.05, pw - 0.05, 0.1, pl - 0.05));
      // seam strips with rivet heads along the panel edges (1.5-2 cm proud)
      steel.box(slabM(r, x, d + pl / 2 - 0.1, top + 0.005, pw - 0.2, 0.02, 0.1));
      for (let u = -pw / 2 + 0.3; u < pw / 2 - 0.2; u += 0.55) steel.box(slabM(r, x + u, d + pl / 2 - 0.1, top + 0.013, 0.08, 0.02, 0.08));
    }
  }
  for (let k = 0; k < 3; k++) {
    char.box(slabM(r, (rnd() - 0.5) * W * 0.7, S * (0.2 + 0.6 * rnd()), 0.002, 2.4 + rnd() * 2.6, 0.02, 1.8 + rnd() * 2.4, rnd() * 3));
  }
  // glowing embers scattered over the scorch (2 cm proud)
  const ember = sink.emissive('#ffb02e', 3.2);
  for (let k = 0; k < 16; k++) slab(ember, r, (rnd() - 0.5) * W * 0.8, S * (0.1 + 0.8 * rnd()), 0.02, 0.12, 0.012, 0.12);

  // side sills (I-beams) and stake pockets outside the footprint
  for (const sgn of [-1, 1]) {
    steel.prism(slabM(r, sgn * (W / 2 + 0.22), S / 2, -0.62, 1, 1, 1), IBEAM, S + 0.5);
    for (let d = 0.8; d < S; d += 1.9) steel.box(slabM(r, sgn * (W / 2 + 0.5), d, 0.15, 0.14, 0.5, 0.2));
  }
  // end headstocks with buffers (approach end and lip end)
  for (const end of [-1, 1]) {
    const z = end > 0 ? L / 2 + 0.3 : -L / 2 - 0.3;
    const yc = end > 0 ? -0.4 : H - 0.5;
    steel.box(r.F.m(0, yc, z, W + 0.9, 0.5, 0.36));
    for (const x of [-W * 0.32, W * 0.32]) {
      steel.cyl(r.F.m(x, yc, z + end * 0.18, 1, 1, 1, 0, end * (Math.PI / 2)), 0.18, 0.18, 0.55, 10, 'both');
      steel.cyl(r.F.m(x, yc, z + end * 0.7, 1, 1, 1, 0, end * (Math.PI / 2)), 0.34, 0.34, 0.07, 12, 'both');
    }
  }
  // bogies, wheels, rails and sleepers under the deck
  const wheelR = 0.46;
  for (const f of [0.2, 0.8]) {
    const d = S * f;
    steel.box(slabM(r, 0, d, -0.35 - 0.18, W * 0.8, 0.36, 2.4));
    for (const dd of [-0.95, 0.95]) {
      steel.cyl(slabM(r, W * 0.36 + 0.11, d + dd, -1.05, 1, 1, 1, 0, Math.PI / 2), 0.07, 0.07, W * 0.72 + 0.22, 8, 'both');
      for (const sgn of [-1, 1]) {
        const xw = sgn * W * 0.36;
        steel.cyl(slabM(r, xw + 0.07, d + dd, -1.05, 1, 1, 1, 0, Math.PI / 2), wheelR, wheelR, 0.14, seg, 'both');
      }
    }
  }
  for (const sgn of [-1, 1]) steel.prism(slabM(r, sgn * W * 0.36, S / 2, -1.58, 0.4, 0.45, 1), IBEAM, S + 3);
  for (let d = -1.2; d < S + 1.4; d += 1.6) timber.box(slabM(r, 0, d, -1.68 - 0.1, W * 0.9, 0.2, 0.3));

  // the string of half-sunk cars around the deck: a boxcar and a tanker on the sides, one nosed in behind the lip
  const carFrame = (x: number, y: number, z: number, yaw: number, pitch: number, roll: number): LFrame => {
    const f = new LFrame();
    f.base.copy(r.F.m(x, y, z, 1, 1, 1, yaw, pitch, roll));
    return f;
  };
  const left = carFrame(-(W / 2 + 3.9), -0.9, 2.0, 0.12, 0.05, 0.5);
  const right = carFrame(W / 2 + 4.2, -1.1, -1.5, -0.18, -0.04, -0.42);
  // the third car lies beside the take-off line, on the side with more room, never in it: it has no collider, so a car drawn
  // straight behind the lip is a wall the airborne boat flies through (Ironvale keeps its authored composition)
  const hwCh = ctx.frame(r.def.branch, r.def.s, r.def.u).halfWidth;
  const side = hwCh + r.def.u > hwCh - r.def.u ? -1 : 1;
  const rear = ctx.id === 'ironvale'
    ? carFrame(-1.5, -2.0, -L / 2 - 8.5, 0.5, -0.28, 0.12)
    : carFrame(side * Math.min(W / 2 + 5.5, Math.max(W / 2 + 4.0, hwCh - 1.0)), -2.0, -L / 2 - 7.0, side * 0.2, -0.28, side * 0.12);
  railCar(r, left, false);
  railCar(r, right, true);
  railCar(r, rear, false);

  // fire at both lip corners, the approach corner and on the cars; smoke columns over the lip flames
  const v = new THREE.Vector3();
  const burn = (x: number, y: number, z: number, h: number, w: number, smoke: boolean): void => {
    r.F.point(x, y, z, v);
    const f = ctx.fx.flame({ height: h, width: w });
    f.position.copy(v);
    f.userData['nonSolid'] = true;
    r.extras.push(f);
    r.fires.push({ x: v.x, y: v.y + 0.8, z: v.z });
    if (smoke) {
      const m = ctx.fx.mist({ radius: 1.8, height: 9, density: 0.5, tint: '#3a3a3a' });
      m.position.copy(v);
      m.userData['nonSolid'] = true;
      r.extras.push(m);
    }
  };
  for (const sgn of [-1, 1]) burn(sgn * (W / 2 + 0.3), H - 0.3, -L / 2 - 0.4, 2.8 + rnd(), 2.0, true);
  burn(W / 2 + 0.3, -0.3, L / 2 - 0.5, 1.8, 1.4, false);
  burn(-(W / 2 + 3.9), 2.2, 2.0, 2.4, 1.8, false);
  burn(W / 2 + 4.2, 2.4, -1.5, 2.2, 1.6, false);

  // foam where the wreck meets the water: along both sides and around the bow and the cars
  for (const sgn of [-1, 1]) {
    const line: Array<[number, number]> = [];
    for (let z = L / 2 + 3; z > -L / 2 - 2; z -= 1.8) line.push([sgn * (W / 2 + 1.0 + 0.3 * Math.sin(z * 0.8)), z]);
    foamStrip(r, line, 0.7, 0.07);
  }
  const bow: Array<[number, number]> = [];
  for (let x = -W / 2 - 1.3; x <= W / 2 + 1.3; x += 1.4) bow.push([x, L / 2 + 2.2 + 0.4 * Math.sin(x * 0.9)]);
  foamStrip(r, bow, 0.8, 0.07);
  for (const [cx, cz, hw] of [[-(W / 2 + 3.9), 2.0, 2.6], [W / 2 + 4.2, -1.5, 2.4], [-1.5, -L / 2 - 8.5, 2.6]] as const) {
    const ring: Array<[number, number]> = [];
    for (let a = 0; a <= 12; a++) ring.push([cx + Math.cos((a / 12) * TAU) * hw, cz + Math.sin((a / 12) * TAU) * 7.4]);
    foamStrip(r, ring, 0.6, 0.07);
  }
}

// ───────────────────────────── BAFFLE ─────────────────────────────

function baffleRamp(r: R): void {
  const { W, L, H, S, sink, rnd } = r;
  const conc = sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const hazard = sink.surface('hazard');
  const hl = L / 2;
  const depth = r.depth + 1.4;

  // main block
  body(conc, r, 0, W, -depth, 0.03);
  // top skin (flush with the plane) with raised dark joint lines (<= 8 mm)
  slab(conc, r, 0, S / 2, 0, W, 0.12, S);
  for (let d = 3.5; d < S - 1; d += 4.0) slab(dark, r, 0, d, 0.008, W, 0.02, 0.07);
  slab(dark, r, 0, S / 2, 0.008, 0.07, 0.02, S);

  // wet staining: long dark streaks running down the slope (1.2 cm proud)
  const nStreak = Math.max(5, Math.round(W * 1.1));
  for (let k = 0; k < nStreak; k++) {
    const x = (rnd() - 0.5) * (W - 0.8);
    const len = S * (0.2 + rnd() * 0.5);
    const d = S - len / 2 - rnd() * S * 0.2;
    slab(dark, r, x, d, 0.012, 0.07 + rnd() * 0.2, 0.02, len);
  }

  // chamfered cheeks beyond the footprint (side walls) with a 45 degree bevel bar on the top edge
  for (const sgn of [-1, 1]) {
    sideProfile(conc, r, sgn * (W / 2 + 0.25), 0.5, [-hl, -depth, hl, -depth, hl, H - 0.2, -hl, -0.2]);
    conc.box(slabM(r, sgn * (W / 2 + 0.1), S / 2, -0.14, 0.26, 0.26, S, 0, Math.PI / 4));
    // formwork tie holes on the outside face
    for (let d = 1.0; d < S; d += 1.4) {
      const z = L / 2 - d * r.cA;
      for (const yy of [-0.6, 0.6]) {
        const y = topY(r, z) - 0.8 + yy * 0.5;
        dark.box(r.F.m(sgn * (W / 2 + 0.51), y, z, 0.04, 0.13, 0.13));
      }
    }
    // stain streaks hanging from the top edge down the outside
    for (let k = 0; k < 4; k++) {
      const a = -hl + 1 + rnd() * (L - 2);
      const hh = 0.9 + rnd() * 1.6;
      dark.box(r.F.m(sgn * (W / 2 + 0.51), lerpA(r, a) - 0.25 - hh / 2, -a, 0.03, hh, 0.14 + rnd() * 0.3));
    }
  }

  // hazard-striped lip band and dark nosing
  const bands = Math.max(4, Math.round(W / 0.55));
  for (let i = 0; i < bands; i++) {
    const x = -W / 2 + (i + 0.5) * (W / bands);
    slab(i % 2 ? dark : hazard, r, x, S - 0.45, 0.02, W / bands - 0.015, 0.02, 0.9);
  }
  // back face: formwork seams and weeping stains
  const zb = -hl - 0.02;
  for (let k = 0; k <= Math.round(W / 2.4); k++) {
    const x = -W / 2 + (k / Math.round(W / 2.4)) * W;
    dark.box(r.F.m(x, (H - 0.05 - depth) / 2, zb, 0.07, H - 0.05 + depth, 0.03));
  }
  for (let k = 0; k < Math.round(W / 1.2); k++) {
    const hh = 1.0 + rnd() * Math.min(5, H);
    dark.box(r.F.m(-W / 2 + rnd() * W, H - 0.1 - hh / 2, zb - 0.01, 0.12 + rnd() * 0.3, hh, 0.03));
  }
}

// sector:harbor — the lodged barge hull, buildable into ANY sink and frame so the falling Barge Drop barge
// (solaris/harborBarge.ts) is geometrically identical to the aftermath ramp. `F` is the frame of the geometry: pass the
// pose LFrame to get the world-space ramp, or an identity LFrame to get ramp-local coordinates (origin = wedge centre on
// its base, local -Z = up the ramp) for an object that moves as a rigid body. The rng salt matches buildRamps, so plates,
// rivets and stains are the same.
export function buildBargeRampHull(ctx: BuildContext, rampIndex: number, sink: Sink, F: LFrame): RampDef {
  const def = ctx.layout.ramps[rampIndex]!;
  const pose = createRampPose(def, ctx.spline);
  const slope = Math.atan2(def.height, def.length);
  const r: R = {
    ctx, def, pose, yaw: Math.atan2(-pose.fx, -pose.fz), sink, solaris: ctx.layout.id === 'solaris',
    F, rnd: ctx.rng(`ramp:${rampIndex}`),
    W: def.width, L: def.length, H: def.height, S: Math.hypot(def.length, def.height),
    A: slope, cA: Math.cos(slope), sA: Math.sin(slope),
    waterY: pose.y, depth: 1.8 + Math.max(0, def.h ?? 0),
    extras: [], banners: [], foam: new RibbonBatch(), fires: [], lamps: [],
  };
  bargeRamp(r);
  return def;
}

// ───────────────────────────── module ─────────────────────────────

interface HiddenRamp {
  group: THREE.Group;
  catastrophe: string;
  index: number;
}

export const buildRamps: SceneryModule = (ctx) => {
  const defs = ctx.layout.ramps;
  if (defs.length === 0) return;
  const owned = new Owned();
  const hidden: HiddenRamp[] = [];
  const solaris = ctx.layout.id === 'solaris';
  const uTime = timeUniform();
  let foamMat: THREE.MeshBasicNodeMaterial | null = null;
  let anyFoam = false;
  const allBanners: ClothPlacement[] = [];
  const shown = { value: false }; // railcar fires (any hidden ramp visible) – cheap gate for the light pulses

  defs.forEach((def, i) => {
    const pose = createRampPose(def, ctx.spline);
    const yaw = Math.atan2(-pose.fx, -pose.fz);
    const sink: Sink = def.catastrophe
      ? owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow))
      : new KitSink(ctx.kit, pose.x, pose.z);
    const slope = Math.atan2(def.height, def.length);
    const r: R = {
      ctx, def, pose, yaw, sink, solaris,
      F: new LFrame(pose.x, pose.y, pose.z, yaw),
      rnd: ctx.rng(`ramp:${i}`),
      W: def.width, L: def.length, H: def.height,
      S: Math.hypot(def.length, def.height),
      A: slope, cA: Math.cos(slope), sA: Math.sin(slope),
      waterY: pose.y,
      depth: 1.8 + Math.max(0, def.h ?? 0),
      extras: [],
      banners: allBanners,
      foam: new RibbonBatch(),
      fires: [],
      lamps: [],
    };
    // a course may bring its own looks (same physics footprint): Kowloon's ramps are its own city
    if (!(ctx.layout.id === 'kowloon' && kowloonRampLook(r))) switch (def.kind) {
      case 'wood': woodRamp(r); break;
      case 'reef': reefRamp(r); break;
      case 'barge': bargeRamp(r); break;
      case 'stone': stoneRamp(r); break;
      case 'railcar': railcarRamp(r); break;
      case 'baffle': baffleRamp(r); break;
    }

    let parent: THREE.Object3D = ctx.root;
    let group: THREE.Group | null = null;
    if (def.catastrophe) {
      group = (sink as GroupSink).flush(`ramp:${i}:${def.kind}`);
      group.visible = false;
      ctx.root.add(group);
      owned.object(group);
      parent = group;
      hidden.push({ group, catastrophe: def.catastrophe, index: ctx.layout.catastrophes.findIndex((c) => c.id === def.catastrophe) });
    }
    for (const e of r.extras) owned.object(e, parent);
    const foamGeo = r.foam.build();
    if (foamGeo) {
      foamMat ??= owned.material(createFoamMaterial(uTime));
      const mesh = new THREE.Mesh(foamGeo, foamMat);
      mesh.name = `ramp:${i}:surf`;
      mesh.renderOrder = 2;
      owned.object(mesh, parent);
      anyFoam = true;
    }
    // steady lamps (lip beacons, approach lanterns)
    for (const l of r.lamps) {
      const gate = def.catastrophe ? shown : { value: true };
      ctx.lights.add({ x: l.x, y: l.y, z: l.z, color: l.color, intensity: 150, distance: 26, pulse: () => (gate.value ? 1 : 0) });
    }
    // burning ramps register flickering emitters; they are dark until their ramp is revealed
    r.fires.forEach((f, k) => {
      const ph = (i * 7 + k * 3) * 1.37;
      const gate = def.catastrophe ? shown : { value: true };
      ctx.lights.add({
        x: f.x, y: f.y, z: f.z, color: '#ff7a1a', intensity: 220, distance: 34,
        pulse: (t) => (gate.value ? 0.72 + 0.28 * Math.sin(t * 7 + ph) * Math.sin(t * 4.3 + ph * 0.7) : 0),
      });
    });
  });

  if (allBanners.length > 0) {
    const cloth = ctx.fx.clothBatch(allBanners);
    cloth.name = 'ramp-banners';
    cloth.userData['nonSolid'] = true;
    owned.object(cloth, ctx.root);
  }

  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      if (anyFoam) uTime.value = time;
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
