/**
 * 09 APEX PHANTOM: experimental hydrofoil ground-effect prototype (champions only).
 * Morph (spec): swept-forward hydrofoil wings unfold from both flanks, lifting the craft above the chop.
 *
 * Rig (10 morph parts, identical for rival and hero):
 *   rod R/L      telescoping foil strut (scale about its hidden top), [0.04, 0.46]
 *   wing R/L     inner panel: folded flat along the flank in the stowed pose, yaws out and drops on the strut, [0.04, 0.46]
 *   tip R/L      outer panel (child of wing): flips out from under the inner panel, [0.30, 0.72]
 *   tailRod      centre rear-foil strut (scale), [0.18, 0.55]
 *   tailFoil R/L rear foil halves: slide out of the belly while yawing to span, [0.26, 0.68]
 *   hull         whole upper body (canopy, jet, LED, fins, anchors, plume) rises 0.38 m on the struts, [0.50, 1.00]
 *
 * Authoring trick: every moving part is DESIGNED in its deployed pose and the stowed (rest) geometry is
 * derived by applying the inverse of the part's morph matrix chain (`toRest`), so the deployed pose is exact.
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { makeGeometry, mirrorX, xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts } from '../kit/hull';
import type { PartId } from '../kit/rig';
import { ellipsoid, fuselage, lathe, pillow, ring, torusZ, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

// ───────────────────────────── kinematic helpers (build time only) ─────────────────────────────

/** Matrix of a rig part at morph = 1: T(pivot + slide) * R(axis, angle) * T(-pivot). */
function motion(pivot: V3, axis: V3, angle: number, slide: V3 = [0, 0, 0]): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeTranslation(pivot[0] + slide[0], pivot[1] + slide[1], pivot[2] + slide[2]);
  m.multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...axis).normalize(), angle));
  m.multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
  return m;
}

/** Matrix of a scale-about-pivot part at morph = 1. */
function scaleMotion(pivot: V3, s: V3): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeTranslation(pivot[0], pivot[1], pivot[2]);
  m.multiply(new THREE.Matrix4().makeScale(s[0], s[1], s[2]));
  m.multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
  return m;
}

/** Geometry authored in the DEPLOYED pose -> rest (stowed) pose, through the part's matrix chain (parent first). */
function toRest(g: THREE.BufferGeometry, ...chain: THREE.Matrix4[]): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  for (const c of chain) m.multiply(c);
  g.applyMatrix4(m.invert());
  return g;
}

const pt = (m: THREE.Matrix4, p: V3): V3 => {
  const v = new THREE.Vector3(...p).applyMatrix4(m.clone().invert());
  return [v.x, v.y, v.z];
};

/** Closed elliptical ring (collar) in the XZ plane. */
function collar(c: CraftBuilder, cx: number, cy: number, cz: number, a: number, b: number, r: number): THREE.BufferGeometry {
  const n = c.seg(16, 10);
  const path: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    path.push([cx + Math.cos(t) * a, cy, cz + Math.sin(t) * b]);
  }
  return tube({ path, radius: r, radial: c.hero ? 6 : 4, along: 1 });
}

/** Flat fan cap closing an open airfoil root. `ring` runs around the section; `n` is the wanted outward normal. */
function fanCap(ring: V3[], n: V3): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const cz = ring.reduce((s, p) => s + p[2], 0) / ring.length;
  pos.push(cx, cy, cz); nor.push(n[0], n[1], n[2]); uv.push(0.5, 0.5);
  for (const p of ring) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); uv.push(0.5, 0.5); }
  const N = ring.length;
  for (let j = 0; j < N; j++) {
    const a = 0, b = 1 + j, d = 1 + ((j + 1) % N);
    const ax = pos[b * 3] - pos[0], ay = pos[b * 3 + 1] - pos[1], az = pos[b * 3 + 2] - pos[2];
    const bx = pos[d * 3] - pos[0], by = pos[d * 3 + 1] - pos[1], bz = pos[d * 3 + 2] - pos[2];
    const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
    if (gx * n[0] + gy * n[1] + gz * n[2] >= 0) idx.push(a, b, d); else idx.push(a, d, b);
  }
  return makeGeometry(pos, nor, uv, idx);
}

/** NACA-lens section ring at the root of a wing() panel (matches wing(): s = 0, no twist). */
function airfoilRing(x: number, y0: number, zLE: number, chord: number, thick: number, camber: number, half: number): V3[] {
  const N = half * 2;
  const th = thick * chord;
  const ring: V3[] = [];
  for (let j = 0; j < N; j++) {
    const phi = (Math.PI * j) / half;
    const cc = (1 + Math.cos(phi)) / 2;
    const top = phi <= Math.PI;
    const yt = 5 * th * (0.2969 * Math.sqrt(cc) - 0.126 * cc - 0.3516 * cc * cc + 0.2843 * cc ** 3 - 0.1036 * cc ** 4);
    const yc = camber * chord * 4 * cc * (1 - cc);
    ring.push([x, y0 + yc + (top ? yt : -yt), zLE + cc * chord]);
  }
  return ring;
}

/** Panel description for chord lines: everything is a function of the span fraction u. */
interface Panel {
  x: (u: number) => number;
  y0: (u: number) => number;
  zLE: (u: number) => number;
  chord: (u: number) => number;
  ratio: (u: number) => number;
  camber: number;
}

/** Points along a constant-chord-fraction line `cc` (0 = leading edge, 1 = trailing edge) on the top surface of a panel. */
function chordLine(p: Panel, cc: number, us: number[], lift = 0.004): V3[] {
  return us.map((u) => {
    const ch = p.chord(u);
    const yt = 5 * p.ratio(u) * ch * (0.2969 * Math.sqrt(cc) - 0.126 * cc - 0.3516 * cc * cc + 0.2843 * cc ** 3 - 0.1036 * cc ** 4);
    return [p.x(u), p.y0(u) + p.camber * ch * 4 * cc * (1 - cc) + yt + lift, p.zLE(u) + cc * ch] as V3;
  });
}

/** A chordwise rib line across the top surface at span fraction u. */
function ribLine(p: Panel, u: number): V3[] {
  const ch = p.chord(u);
  const pts: V3[] = [];
  for (let i = 0; i <= 12; i++) {
    const cc = 0.08 + (0.84 * i) / 12;
    const yt = 5 * p.ratio(u) * ch * (0.2969 * Math.sqrt(cc) - 0.126 * cc - 0.3516 * cc * cc + 0.2843 * cc ** 3 - 0.1036 * cc ** 4);
    pts.push([p.x(u), p.y0(u) + p.camber * ch * 4 * cc * (1 - cc) + yt + 0.004, p.zLE(u) + cc * ch]);
  }
  return pts;
}

/** Gold tip-third shell: a slightly fatter copy of the outer part of a panel (reads as a gold-painted wing tip). */
function tipShell(p: Panel, u0: number, span: number, half: number, stations: number, pad = 0.016, fat = 1.08): THREE.BufferGeometry {
  const g = wing({
    span: span * (1 - u0), rootChord: p.chord(u0) + pad, tipChord: p.chord(1) + pad,
    sweep: p.zLE(1) - p.zLE(u0), dihedral: p.y0(1) - p.y0(u0),
    thickness: p.ratio(u0) * fat, tipThickness: p.ratio(1) * fat, camber: p.camber,
    stations, half, roundTip: true, z0: p.zLE(u0) - pad / 2,
  });
  return xf(g, { pos: [p.x(u0), p.y0(u0), 0] });
}

// ───────────────────────────── craft ─────────────────────────────

export const phantomCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const LIFT = 0.6;
    const LH = c.L - 0.35; // hull loft length: the jet pod carries the stern the last 0.35 m

    // ───────── hull: smooth superelliptic pearl monocoque ─────────
    // Tables over t = 0 (bow) .. 1 (stern): G half beam, D deck height, K keel height.
    const T = [0, 0.05, 0.12, 0.20, 0.28, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.93, 1.0];
    const G = [0.0, 0.10, 0.30, 0.55, 0.90, 1.22, 1.44, 1.50, 1.47, 1.34, 1.10, 0.90, 0.72];
    const D = [0.22, 0.27, 0.36, 0.50, 0.63, 0.68, 0.69, 0.69, 0.66, 0.63, 0.63, 0.65, 0.66];
    const K = [0.16, 0.05, -0.10, -0.24, -0.31, -0.35, -0.37, -0.37, -0.34, -0.29, -0.22, -0.16, -0.12];
    const knots = (f: (i: number) => number): Knots => T.map((t, i) => [t, f(i)] as const);
    const H = (i: number): number => D[i] - K[i];
    const at = (f: number): Knots => knots((i) => K[i] + f * H(i));
    const hull: HullLoftOpts = {
      length: LH,
      z0: -c.L / 2,
      stations: c.seg(40, 30),
      spans: c.hero ? 3 : 2,
      capStern: true,
      points: [
        { x: 0, y: at(1.0) },
        { x: knots((i) => 0.42 * G[i]), y: at(0.995) },
        { x: knots((i) => 0.80 * G[i]), y: at(0.965) },
        { x: knots((i) => 1.0 * G[i]), y: at(0.84) },
        { x: knots((i) => 0.975 * G[i]), y: at(0.5) },
        { x: knots((i) => 0.80 * G[i]), y: at(0.12) },
        { x: 0, y: at(0.0), sharp: true },
      ],
    };
    const fD = fnOf(knots((i) => D[i]));
    const tOf = (z: number): number => (z + c.L / 2) / LH;
    const zH = -c.L / 2 + LH; // transom plane
    const deckY = (z: number): number => fD(tOf(z));

    // the whole upper body: slides up on the foil struts (last and slowest stage of the morph)
    const hullP: PartId = c.part({ name: 'hull', slide: [0, LIFT, 0], window: [0.5, 1.0], ease: 'smooth' });
    c.add('paint', hullLoft(hull), { part: hullP, code: PaintCode.LIVERY });

    // gold line work and glowing seams (hull mounted)
    const tl = Array.from({ length: c.seg(20, 14) }, (_, i) => 0.11 + (i / (c.seg(20, 14) - 1)) * 0.80);
    for (const side of [1, -1] as const) {
      c.add('paint', tube({ path: hullPath(hull, 4, side, tl, [0.0, 0.0, 0]), radius: 0.012, radial: c.seg(6, 4), along: 1 }), { part: hullP, code: PaintCode.GLOW });
      // glowing conduit along the crown shoulder, beside the canopy (starts aft of the roundel)
      const ts = Array.from({ length: c.seg(16, 12) }, (_, i) => 0.37 + (i / (c.seg(16, 12) - 1)) * 0.57);
      conduit(c, hullPath(hull, 1, side, ts, [0, 0.008, 0]), 0.009, hullP, 2.6);
    }

    // ───────── cockpit ─────────
    const cz = -0.4;
    canopy(c, { at: [0, deckY(cz) - 0.03, cz], length: 3.0, width: 0.96, height: 0.70, rake: 0.85, part: hullP, frameCode: TrimCode.GOLD });

    // dorsal spine: flowing tail fairing behind the canopy
    {
      const sts = [0.8, 1.4, 2.1, 2.8, 3.5, 4.05].map((z, i) => {
        const w = [0.05, 0.27, 0.27, 0.2, 0.12, 0.04][i];
        const h = [0.01, 0.13, 0.15, 0.12, 0.08, 0.02][i];
        return { z, cy: deckY(z) - 0.02, rx: w, rt: h, rb: 0.06, n: 2.5 };
      });
      c.add('paint', fuselage({ stations: sts, around: c.seg(14, 10), subdivide: c.hero ? 1 : 0 }), { part: hullP, code: PaintCode.LIVERY });
    }

    // twin slender tail fins, canted out, hull mounted
    {
      const fin = wing({
        span: 0.66, rootChord: 1.05, tipChord: 0.28, sweep: 0.66, thickness: 0.06, tipThickness: 0.035,
        stations: c.seg(6, 5), half: c.seg(7, 5), z0: 0, camber: 0,
      });
      xf(fin, { rot: [0, 0, Math.PI / 2] });
      xf(fin, { axisAngle: [[0, 0, 1], -0.14] });
      xf(fin, { pos: [0.42, deckY(3.0) - 0.07, 3.0] });
      c.addMirrored('paint', fin, { part: hullP, code: PaintCode.PRIMARY });
      // glowing gold leading-edge line (authored in wing space, then the same transforms as the fin)
      const le = tube({
        path: [0.04, 0.35, 0.7, 0.96].map((u) => [0.66 * u, 0.0, 0.66 * u - 0.004] as V3), radius: 0.008, radial: c.hero ? 5 : 4, along: c.hero ? 3 : 2, capStart: true, capEnd: true,
      });
      xf(le, { rot: [0, 0, Math.PI / 2] });
      xf(le, { axisAngle: [[0, 0, 1], -0.14] });
      xf(le, { pos: [0.42, deckY(3.0) - 0.07, 3.0] });
      c.addMirrored('emissive', le, { part: hullP, code: EmissiveCode.RAMP, aux: [0.2, 2.5] });
      // gold root fairing and gold tip cap: ties the fin into the deck and reads as gold from astern
      const root = tube({ path: [[0.0, 0.0, 0.03], [0.0, 0.0, 0.55], [0.0, 0.0, 1.0]], radius: 0.03, radial: c.seg(6, 5), along: 2, capStart: true, capEnd: true });
      xf(root, { rot: [0, 0, Math.PI / 2] });
      xf(root, { axisAngle: [[0, 0, 1], -0.14] });
      xf(root, { pos: [0.42, deckY(3.0) - 0.05, 3.0] });
      c.addMirrored('paint', root, { part: hullP, code: PaintCode.GLOW });
      const cap = ellipsoid(0.05, 0.03, 0.17, c.seg(8, 6), { pos: [0.64, 0, 0.8] });
      xf(cap, { rot: [0, 0, Math.PI / 2] });
      xf(cap, { axisAngle: [[0, 0, 1], -0.14] });
      xf(cap, { pos: [0.42, deckY(3.0) - 0.07, 3.0] });
      c.addMirrored('paint', cap, { part: hullP, code: PaintCode.GLOW });
    }

    // sculpted dorsal intakes: long tapering cheek fairings with a blunt, dark, gold-lipped mouth (feed the central jet)
    for (const sx of [1, -1] as const) {
      const sts = ([[0.95, 0.64, 0.2, 0.12], [1.25, 0.66, 0.205, 0.135], [1.9, 0.62, 0.2, 0.125], [2.6, 0.54, 0.14, 0.085], [3.3, 0.44, 0.05, 0.03]] as const).map(([z, x, rx, rt]) => ({
        z, cx: sx * x, cy: deckY(z) - 0.02, rx, rt, rb: 0.07, n: 2.4,
      }));
      c.add('paint', fuselage({ stations: sts, around: c.seg(12, 8), subdivide: c.hero ? 1 : 0, capStart: true }), { part: hullP, code: PaintCode.PRIMARY });
      c.add('trim', ellipsoid(0.15, 0.085, 0.04, c.seg(10, 8), { pos: [sx * 0.64, deckY(0.95) - 0.005, 0.935] }), { part: hullP, code: TrimCode.MATTE });
      c.add('trim', torusZ(0.15, 0.011, c.hero ? 6 : 4, c.seg(20, 14), { pos: [sx * 0.64, deckY(0.95) - 0.005, 0.93], scale: [1, 0.58, 1] }), { part: hullP, code: TrimCode.GOLD });
    }

    // ───────── stern: detailed transom + open ring-nozzle jet pod ─────────
    const zs = c.L / 2; // exit plane of the jet pod
    const yN = 0.12; // jet axis height
    // pearl pod shell: emerges from the transom, swells, and closes on a gold lip ring around the open bell
    c.add('paint', lathe({
      profile: [[zH - 0.2, 0.35], [zH, 0.37], [zH + 0.17, 0.385], [zs - 0.05, 0.352], [zs - 0.012, 0.318]],
      segs: c.seg(26, 18), center: [0, yN, 0],
    }), { part: hullP, code: PaintCode.PRIMARY });
    nozzleBell(c, { at: [0, yN, zs], radius: 0.27, length: 0.52, part: hullP, plumeLength: 7.2, shock: 6, code: TrimCode.GOLD });
    c.add('trim', torusZ(0.3, 0.032, c.seg(8, 6), c.seg(30, 20), { pos: [0, yN, zs - 0.006] }), { part: hullP, code: TrimCode.GOLD });
    c.add('trim', torusZ(0.365, 0.02, c.seg(8, 6), c.seg(30, 20), { pos: [0, yN, zH + 0.012] }), { part: hullP, code: TrimCode.TITANIUM });
    {
      const zT = zs - 0.62 * 0.52; // plane of the glowing throat disc
      c.add('trim', ring(0.145, 0.072, 0.02, c.seg(24, 16), { pos: [0, yN, zT + 0.012] }), { part: hullP, code: TrimCode.WARM_STEEL });
      c.add('trim', torusZ(0.074, 0.01, c.hero ? 6 : 4, c.seg(24, 16), { pos: [0, yN, zT + 0.016] }), { part: hullP, code: TrimCode.GOLD });
    }
    // transom: boost bar, side vent slats and an inset gold seam
    ledBar(c, { at: [0, 0.565, zH + 0.002], width: 0.84, height: 0.045, curve: 0.02, part: hullP });
    const nSlat = c.hero ? 6 : 3;
    for (const sx of [1, -1] as const) {
      for (let i = 0; i < nSlat; i++) {
        c.add('trim', pillow(0.17, 0.026, 0.04, 0.7, c.hero ? 2 : 1, { pos: [sx * 0.55, 0.22 + (i * 0.2) / (nSlat - 1), zH + 0.004] }), { part: hullP, code: TrimCode.MATTE });
      }
    }
    {
      const ringAt = (k: number, side: 1 | -1): V3 => hullPath(hull, k, side, [1.0])[0];
      const inset = (q: V3): V3 => [q[0] * 0.9, 0.25 + (q[1] - 0.25) * 0.88, zH + 0.007];
      const seam: V3[] = [];
      for (const k of [2, 3, 4, 5]) seam.push(inset(ringAt(k, 1)));
      seam.push(inset(ringAt(6, 1)));
      for (const k of [5, 4, 3, 2]) seam.push(inset(ringAt(k, -1)));
      c.add('paint', tube({ path: seam, radius: 0.009, radial: c.seg(5, 4), along: c.seg(3, 2) }), { part: hullP, code: PaintCode.GLOW });
    }

    // dark gunmetal wing bay along each flank: the stowed wings lie in it (it frames them as a shallow recess)
    // and it stays as a slim recess when they deploy
    {
      const sts = [[-0.7, 1.26, 0.02], [-0.15, 1.38, 0.115], [0.8, 1.44, 0.135], [1.8, 1.38, 0.125], [2.4, 1.28, 0.075], [2.8, 1.18, 0.02]].map(([z, x, r]) => ({
        z, cx: x, cy: 0.36, rx: r, rt: r * 0.3, rb: r * 0.45, n: 3,
      }));
      c.addMirrored('trim', fuselage({ stations: sts, around: c.seg(12, 8), subdivide: c.hero ? 1 : 0 }), { part: hullP, code: TrimCode.GUNMETAL });
    }

    // ───────── foil rig: main wings ─────────
    const HS: V3 = [1.37, 0.46, -0.10]; // stowed hub (wing root hinge, on the flank at the max-beam line)
    const HD: V3 = [1.16, -0.08, -0.10]; // deployed hub, on the strut
    const slideW: V3 = [HD[0] - HS[0], HD[1] - HS[1], HD[2] - HS[2]];

    // inner panel (swept FORWARD: negative sweep) and outer panel dimensions, authored deployed
    const s1 = 2.1, c0 = 0.68, c1 = 0.48, sw1 = -0.8, d1 = 0.13;
    const s2 = 1.2, c2 = 0.22, d2 = 0.22;
    const sw2 = ((sw1 + 0.25 * (c1 - c0)) / s1) * s2 - 0.25 * (c2 - c1); // straight quarter-chord with the inner panel
    const z0 = HD[2] - c0 / 2; // leading edge at the root
    // stow yaw: align the inner panel's quarter-chord line with the flank (slightly inboard to follow the hull taper)
    const phi = Math.atan2(-(sw1 + 0.25 * (c1 - c0)), s1);
    const beta = 0.1;
    const theta = -(Math.PI / 2 + beta + phi); // aft-stowed: the tip trails along the flank
    const AY: V3 = [0, 1, 0];
    const Mw = motion(HS, AY, -theta, slideW);

    // Outer panel: telescopes out along the (straight) quarter-chord line from under the inner panel, kinking up
    // into its dihedral. All expressed in the deployed frame first, then rotated into the wing's rest frame.
    const zTip1 = z0 + sw1;
    const mC4 = (sw1 + 0.25 * (c1 - c0)) / s1; // quarter-chord slope dz/dx (negative = forward)
    const lamX = 1.24; // telescope travel along x
    const sd: V3 = [lamX, lamX * (d1 / s1) + 0.06, lamX * mC4]; // rest -> deployed slide, deployed frame
    const aI = Math.atan2(d1, s1), aO = Math.atan2(d2, s2);
    const kink = aO - aI;
    const Rw = new THREE.Matrix4().extractRotation(Mw).invert(); // deployed -> rest direction map
    const toRestDir = (v: V3): V3 => { const r = new THREE.Vector3(...v).applyMatrix4(Rw); return [r.x, r.y, r.z]; };
    const Q: V3 = [HD[0] + s1, HD[1] + d1, zTip1 + c1 / 2]; // outer root, deployed
    const slideRest = toRestDir(sd);
    const AT = toRestDir([0, 0, 1]);
    const Qr = pt(Mw, Q);
    const tipPivot: V3 = [Qr[0] - slideRest[0], Qr[1] - slideRest[1], Qr[2] - slideRest[2]];
    const Mt = motion(tipPivot, AT, kink, slideRest);

    // rod (telescoping strut): scale about its hidden top
    const yT = 0.56;
    const rodBotD = -0.45;
    const rodBotS = 0.2;
    const kRod = (yT - rodBotD) / (yT - rodBotS);
    const rodPivot: V3 = [HD[0], yT, HD[2]];
    const Mrod = scaleMotion(rodPivot, [1, kRod, 1]);

    const rod = c.pair({ name: 'rod', pivot: rodPivot, scale: [1, kRod, 1], window: [0.04, 0.46], ease: 'smooth' });
    const wingP = c.pair({ name: 'wing', pivot: HS, axis: AY, angle: -theta, slide: slideW, window: [0.04, 0.46], ease: 'smooth' });
    const tipP = c.pair({ name: 'tip', parentPair: wingP, pivot: tipPivot, axis: AT, angle: kink, slide: slideRest, window: [0.3, 0.72], ease: 'out' });

    // strut blade (pearl airfoil pylon) with gold collars
    {
      const blade = wing({
        span: yT - rodBotD, rootChord: 0.56, tipChord: 0.4, sweep: 0.24, thickness: 0.14, tipThickness: 0.14, camber: 0,
        stations: 3, half: c.seg(7, 6), roundTip: false, z0: HD[2] - 0.28,
      });
      xf(blade, { rot: [0, 0, -Math.PI / 2] });
      xf(blade, { pos: [HD[0], yT, 0] });
      c.addPair('paint', toRest(blade, Mrod), rod, { code: PaintCode.PRIMARY });
    }
    // hull mounted tapered sleeve fairing (the hull slides up this blade, leaving the telescoped strut exposed below it)
    // with a gold collar where the strut leaves it; the sleeve tapers into the strut section, so the pylon reads as one piece
    for (const sx of [1, -1] as const) {
      const sl = wing({
        span: 0.66, rootChord: 1.1, tipChord: 0.56, sweep: 0.27, thickness: 0.15, tipThickness: 0.15,
        stations: 6, half: c.seg(7, 6), roundTip: true, z0: HD[2] - 0.55,
      });
      xf(sl, { rot: [0, 0, -Math.PI / 2] });
      xf(sl, { pos: [sx * HD[0], 0.34, 0] });
      c.add('paint', sx > 0 ? sl : mirrorX(sl), { part: hullP, code: PaintCode.PRIMARY });
      c.add('trim', collar(c, sx * HD[0], -0.24, HD[2], 0.075, 0.29, 0.017), { part: hullP, code: TrimCode.GOLD });
    }

    // wing hub (root fairing) on the wing part
    {
      const hubG = ellipsoid(0.15, 0.09, 0.5, c.seg(14, 8), { pos: [HD[0], HD[1], HD[2]] });
      c.addPair('paint', toRest(hubG, Mw), wingP, { code: PaintCode.PRIMARY });
      c.addPair('trim', toRest(collar(c, HD[0], HD[1] + 0.075, HD[2], 0.11, 0.37, 0.018), Mw), wingP, { code: TrimCode.GOLD });
    }

    // panel descriptions (deployed frame) for chord lines
    const inner: Panel = {
      x: (u) => HD[0] + s1 * u, y0: (u) => HD[1] + d1 * u, zLE: (u) => z0 + sw1 * u,
      chord: (u) => c0 + (c1 - c0) * u, ratio: (u) => 0.125 + (0.11 - 0.125) * u, camber: 0.012,
    };
    const outer: Panel = {
      x: (u) => HD[0] + s1 + s2 * u, y0: (u) => HD[1] + d1 + d2 * u, zLE: (u) => zTip1 + sw2 * u,
      chord: (u) => c1 + (c2 - c1) * u, ratio: (u) => 0.11 + (0.085 - 0.11) * u, camber: 0.012,
    };
    const uu = (n: number, a: number, b: number): number[] => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
    const stn = c.seg(9, 7), hf = c.seg(8, 6);
    // inner panel
    {
      const g = wing({
        span: s1, rootChord: c0, tipChord: c1, sweep: sw1, dihedral: d1, thickness: 0.125, tipThickness: 0.11, camber: 0.012,
        stations: stn, half: hf, roundTip: false, z0,
      });
      xf(g, { pos: [HD[0], HD[1], 0] });
      c.addPair('paint', toRest(g, Mw), wingP, { code: PaintCode.PRIMARY });
      // flat cap at the inner tip (the outer panel telescopes out from here)
      const ring = airfoilRing(HD[0] + s1, HD[1] + d1, zTip1, c1, 0.11, 0.012, hf);
      c.addPair('paint', toRest(fanCap(ring, [1, 0, 0]), Mw), wingP, { code: PaintCode.PRIMARY });
      const tb = (path: V3[], r: number): THREE.BufferGeometry => tube({ path, radius: r, radial: c.hero ? 6 : 4, along: c.hero ? 2 : 1, capStart: true, capEnd: true });
      // gold leading-edge and trailing-edge strips (bright accent paint, so they stay gold in shade), a flap hinge line,
      // and a thin glowing conduit just behind the leading edge (ignites with the morph)
      c.addPair('paint', toRest(tb(chordLine(inner, 0.0, uu(6, 0.03, 0.98), 0.0), 0.022), Mw), wingP, { code: PaintCode.GLOW });
      c.addPair('paint', toRest(tb(chordLine(inner, 1.0, uu(6, 0.03, 0.98), 0.0), 0.016), Mw), wingP, { code: PaintCode.GLOW });
      c.addPair('trim', toRest(tb(chordLine(inner, 0.7, uu(6, 0.08, 0.95), 0.003), 0.005), Mw), wingP, { code: TrimCode.GOLD });
      c.addPair('emissive', toRest(tb(chordLine(inner, 0.08, uu(5, 0.05, 0.97), 0.004), 0.007), Mw), wingP, { code: EmissiveCode.RAMP, aux: [0.2, 2.5] });
      // gold flap hinge brackets
      for (const u of c.hero ? [0.3, 0.62, 0.9] : []) {
        const q = chordLine(inner, 0.7, [u], 0.012)[0];
        c.addPair('trim', toRest(ellipsoid(0.03, 0.02, 0.05, c.seg(8, 6), { pos: q }), Mw), wingP, { code: TrimCode.GOLD });
      }
    }
    // outer panel (telescopes out from beneath the inner one) with a gold end-plate winglet
    {
      const g = wing({
        span: s2, rootChord: c1, tipChord: c2, sweep: sw2, dihedral: d2, thickness: 0.11, tipThickness: 0.085, camber: 0.012,
        stations: stn, half: hf, roundTip: true, z0: zTip1,
      });
      xf(g, { pos: [HD[0] + s1, HD[1] + d1, 0] });
      c.addPair('paint', toRest(g, Mw, Mt), tipP, { code: PaintCode.PRIMARY });
      const ring = airfoilRing(HD[0] + s1, HD[1] + d1, zTip1, c1, 0.11, 0.012, hf);
      c.addPair('paint', toRest(fanCap(ring, [-1, 0, 0]), Mw, Mt), tipP, { code: PaintCode.PRIMARY });
      const tb = (path: V3[], r: number): THREE.BufferGeometry => tube({ path, radius: r, radial: c.hero ? 6 : 4, along: c.hero ? 2 : 1, capStart: true, capEnd: true });
      c.addPair('paint', toRest(tb(chordLine(outer, 0.0, uu(5, 0.03, 0.93), 0.0), 0.02), Mw, Mt), tipP, { code: PaintCode.GLOW });
      c.addPair('paint', toRest(tb(chordLine(outer, 1.0, uu(5, 0.03, 0.9), 0.0), 0.014), Mw, Mt), tipP, { code: PaintCode.GLOW });
      c.addPair('trim', toRest(tb(chordLine(outer, 0.7, uu(5, 0.08, 0.85), 0.003), 0.005), Mw, Mt), tipP, { code: TrimCode.GOLD });
      c.addPair('emissive', toRest(tb(chordLine(outer, 0.08, uu(4, 0.05, 0.9), 0.004), 0.007), Mw, Mt), tipP, { code: EmissiveCode.RAMP, aux: [0.2, 2.5] });
      // gold tip-third shell
      c.addPair('paint', toRest(tipShell(outer, 0.6, s2, hf, c.seg(4, 3)), Mw, Mt), tipP, { code: PaintCode.GLOW });
      // hidden tongue: an airfoil stub (0.9x section) running inboard along the inner panel, so the outer panel never
      // separates from the inner one at spring overshoot (it stays inside the inner panel at any morph up to 1.12)
      {
        const uA = (s1 - 0.34) / s1, uB = (s1 + 0.12) / s1;
        const zA = inner.zLE(uA) + 0.05 * inner.chord(uA), zB = inner.zLE(uB) + 0.05 * inner.chord(uB);
        const tg = wing({
          span: s1 * (uB - uA), rootChord: 0.9 * inner.chord(uA), tipChord: 0.9 * inner.chord(uB), sweep: zB - zA,
          dihedral: d1 * (uB - uA), thickness: 0.095, tipThickness: 0.095, camber: 0.012, stations: 3, half: hf, roundTip: false, z0: zA,
        });
        xf(tg, { pos: [inner.x(uA), inner.y0(uA), 0] });
        c.addPair('paint', toRest(tg, Mw, Mt), tipP, { code: PaintCode.PRIMARY });
      }
      // drooping end-plate winglet at the tip (gold airfoil, canted outward)
      const wl = wing({ span: 0.36, rootChord: 0.3, tipChord: 0.13, sweep: 0.1, thickness: 0.17, tipThickness: 0.12, camber: 0.02, stations: c.seg(4, 3), half: c.seg(7, 6), roundTip: true, z0: 0 });
      xf(wl, { rot: [0, 0, -Math.PI / 2] });
      xf(wl, { axisAngle: [[0, 0, 1], 0.26] });
      xf(wl, { pos: [HD[0] + s1 + s2 - 0.04, HD[1] + d1 + d2 + 0.02, zTip1 + sw2 - 0.04] });
      c.addPair('paint', toRest(wl, Mw, Mt), tipP, { code: PaintCode.GLOW });
    }

    // hero detail: gold rib lines across the wing panels (tessellation-only extra, no rig change)
    if (c.hero) {
      for (const u of [0.22, 0.5, 0.78]) {
        const g = tube({ path: ribLine(inner, u), radius: 0.006, radial: 4, along: 2 });
        c.addPair('trim', toRest(g, Mw), wingP, { code: TrimCode.GOLD });
      }
      for (const u of [0.3, 0.65]) {
        const g = tube({ path: ribLine(outer, u), radius: 0.005, radial: 4, along: 2 });
        c.addPair('trim', toRest(g, Mw, Mt), tipP, { code: TrimCode.GOLD });
      }
    }

    // ───────── rear foil (centre strut + two folding halves) ─────────
    const ZT = 3.35;
    const TS: V3 = [0.14, 0.14, ZT]; // stowed hub (starboard half), inside the belly
    const TD: V3 = [0.14, -0.1, ZT];
    const slideT: V3 = [TD[0] - TS[0], TD[1] - TS[1], 0];
    const ts1 = 2.2, tc0 = 0.78, tc1 = 0.36, tsw = -0.42, td = 0.26;
    const tz0 = ZT - tc0 / 2;
    const tphi = Math.atan2(-(tsw + 0.25 * (tc1 - tc0)), ts1);
    const thetaT = Math.PI / 2 - tphi; // stowed pointing forward along the keel line, inside the belly
    const MtW = motion(TS, AY, -thetaT, slideT);
    const yT2 = 0.62;
    const rb2D = -0.45, rb2S = 0.2;
    const k2 = (yT2 - rb2D) / (yT2 - rb2S);
    const rodT: V3 = [0, yT2, ZT];
    const Mrod2 = scaleMotion(rodT, [1, k2, 1]);
    const tailRod = c.part({ name: 'tailRod', pivot: rodT, scale: [1, k2, 1], window: [0.18, 0.55], ease: 'smooth' });
    const tailFoil = c.pair({ name: 'tailFoil', pivot: TS, axis: AY, angle: -thetaT, slide: slideT, window: [0.26, 0.68], ease: 'smooth' });
    {
      const blade = wing({
        span: yT2 - rb2D, rootChord: 0.5, tipChord: 0.38, sweep: 0.2, thickness: 0.14, tipThickness: 0.14,
        stations: 3, half: c.seg(7, 6), roundTip: false, z0: ZT - 0.25,
      });
      xf(blade, { rot: [0, 0, -Math.PI / 2] });
      xf(blade, { pos: [0, yT2, 0] });
      c.add('paint', toRest(blade, Mrod2), { part: tailRod, code: PaintCode.PRIMARY });
      // hull mounted tapered sleeve fairing + gold collar (same logic as the main struts)
      const sl = wing({ span: 0.6, rootChord: 0.9, tipChord: 0.5, sweep: 0.2, thickness: 0.15, tipThickness: 0.14, stations: 5, half: c.seg(7, 6), roundTip: false, z0: ZT - 0.45 });
      xf(sl, { rot: [0, 0, -Math.PI / 2] });
      xf(sl, { pos: [0, 0.42, 0] });
      c.add('paint', sl, { part: hullP, code: PaintCode.PRIMARY });
      c.add('trim', collar(c, 0, -0.17, ZT, 0.07, 0.26, 0.016), { part: hullP, code: TrimCode.GOLD });
      // centre hub (both halves meet here)
      c.add('paint', toRest(ellipsoid(0.22, 0.075, 0.36, c.seg(12, 8), { pos: [0, TD[1], ZT] }), Mrod2), { part: tailRod, code: PaintCode.PRIMARY });
      c.add('trim', toRest(collar(c, 0, TD[1] + 0.07, ZT, 0.1, 0.3, 0.016), Mrod2), { part: tailRod, code: TrimCode.GOLD });
    }
    {
      const rear: Panel = {
        x: (u) => TD[0] + ts1 * u, y0: (u) => TD[1] + td * u, zLE: (u) => tz0 + tsw * u,
        chord: (u) => tc0 + (tc1 - tc0) * u, ratio: (u) => 0.11 + (0.08 - 0.11) * u, camber: 0.01,
      };
      const uu = (n: number, a: number, b: number): number[] => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
      const g = wing({
        span: ts1, rootChord: tc0, tipChord: tc1, sweep: tsw, dihedral: td, thickness: 0.11, tipThickness: 0.08, camber: 0.01,
        stations: c.seg(8, 6), half: c.seg(7, 5), roundTip: true, z0: tz0,
      });
      xf(g, { pos: [TD[0], TD[1], 0] });
      c.addPair('paint', toRest(g, MtW), tailFoil, { code: PaintCode.PRIMARY });
      const tb = (path: V3[], r: number): THREE.BufferGeometry => tube({ path, radius: r, radial: c.hero ? 6 : 4, along: c.hero ? 2 : 1, capStart: true, capEnd: true });
      c.addPair('paint', toRest(tb(chordLine(rear, 0.0, uu(6, 0.03, 0.94), 0.0), 0.02), MtW), tailFoil, { code: PaintCode.GLOW });
      c.addPair('paint', toRest(tb(chordLine(rear, 1.0, uu(6, 0.03, 0.9), 0.0), 0.014), MtW), tailFoil, { code: PaintCode.GLOW });
      c.addPair('trim', toRest(tb(chordLine(rear, 0.7, uu(5, 0.08, 0.85), 0.003), 0.005), MtW), tailFoil, { code: TrimCode.GOLD });
      c.addPair('emissive', toRest(tb(chordLine(rear, 0.08, uu(5, 0.05, 0.92), 0.004), 0.007), MtW), tailFoil, { code: EmissiveCode.RAMP, aux: [0.2, 2.5] });
      c.addPair('paint', toRest(tipShell(rear, 0.62, ts1, c.seg(7, 5), c.seg(4, 3)), MtW), tailFoil, { code: PaintCode.GLOW });
      // drooping gold airfoil end plate, canted outward
      const wl = wing({ span: 0.34, rootChord: 0.32, tipChord: 0.14, sweep: 0.12, thickness: 0.17, tipThickness: 0.12, camber: 0.02, stations: c.seg(4, 3), half: c.seg(7, 6), roundTip: true, z0: 0 });
      xf(wl, { rot: [0, 0, -Math.PI / 2] });
      xf(wl, { axisAngle: [[0, 0, 1], 0.26] });
      xf(wl, { pos: [TD[0] + ts1 - 0.04, TD[1] + td + 0.02, tz0 + tsw - 0.04] });
      c.addPair('paint', toRest(wl, MtW), tailFoil, { code: PaintCode.GLOW });
      if (c.hero) {
        for (const u of [0.3, 0.6]) c.addPair('trim', toRest(tube({ path: ribLine(rear, u), radius: 0.005, radial: 4, along: 2 }), MtW), tailFoil, { code: TrimCode.GOLD });
      }
    }

    // ───────── anchors ─────────
    c.sternAnchor([0, yN, zs + 0.03], hullP);
    const ch = hullPath(hull, 5, 1, [0.17])[0];
    c.chines([-ch[0], ch[1], ch[2]], [ch[0], ch[1], ch[2]], hullP);
    c.cockpit([0, 1.4, -2.95], hullP);

  },
};
