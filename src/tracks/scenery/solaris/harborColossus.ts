/**
 * THE BRONZE COLOSSUS (spec 6.3 sector 3): a monumental verdigris-bronze harbor gate straddling the channel at s 2300.
 *
 * The two gameplay pylons (obstacles at u +-35.5, radius 4.5, 50 m, built by dynamic/obstacles.ts) are dressed as
 * colossal bronze legs (sandal straps, greaves, knees, pleated kilts, hip capitals, cuirass, gorgon medallion).
 * They carry a great segmental arch (62 m clear span, 32 m springing, 44 m crown intrados) with stepped archivolts,
 * voussoir joints, coffered soffit ribs and rivet rows; spandrels with sun medallions; an attic frieze of figural relief
 * panels; and on the upstream keystone the colossal radiate sun-god mask whose amber eyes glow. The attic deck (57 m)
 * carries the barge crane (harborCranes.ts).
 *
 * Local frame: origin on the water at the arch centre, +X right of travel, +Y up, -Z downstream. The oncoming racers
 * therefore look at the +Z face (the mask side).
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { KitSink, type Owned } from '../dynamic/propGeo';
import {
  arcPath, clamp, drapery, hash, LFrame, ringProfile, strut, sweep, TAU,
} from './harborGeo';

export const DBGC: string[] = [];
export const ARCH_S = 2300;
export const PYLON_X = 35.5;
const RI = 47.1; // intrados radius
const RO = 52.5; // extrados radius
const YC = -2.6; // arc centre height
const HD = 6.0; // half depth of the ring
/** Height of the attic deck on which the barge crane stands. */
export const DECK_Y = 57.6;
const ATTIC_Y = 50.0;

export interface ColossusInfo {
  F: LFrame;
  x: number; y: number; z: number; yaw: number;
  deckY: number;
  /** World position of a local arch point. */
  world(lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3;
  /** Intrados height at local x. */
  intrados(x: number): number;
}

const rAtPylon = (y: number): number => {
  // mirrors obstacles.ts pylonMonument: R 4.5, H 50
  const R = 4.5;
  const rTop = R * 0.74;
  const y0 = 1.5;
  const y1 = 46.8;
  return R * 0.96 + (rTop - R * 0.96) * clamp((y - y0) / (y1 - y0), 0, 1);
};

export function buildColossus(ctx: BuildContext, owned: Owned): ColossusInfo {
  const f0 = ctx.frame(0, ARCH_S, 0, 0);
  const F = new LFrame(f0.x, f0.y, f0.z, f0.yaw);
  const sink = new KitSink(ctx.kit, f0.x, f0.z);
  const bronze = sink.surface('bronze');
  const brass = sink.surface('brass');
  const lime = sink.surface('limestone');
  const dark = sink.surface('darkConcrete');
  const rust = sink.surface('rustSteel');
  const glow = sink.emissive('#ffb347', 2.8);
  const q = ctx.q;
  const det = q.detail;
  const dens = q.density;
  const rnd = ctx.rng('harbor:colossus');

  const intrados = (x: number): number => YC + Math.sqrt(Math.max(0, RI * RI - x * x));
  const extrados = (x: number): number => YC + Math.sqrt(Math.max(0, RO * RO - x * x));
  const tcc = (): number => bronze.triangleCount + brass.triangleCount + lime.triangleCount + dark.triangleCount + rust.triangleCount + glow.triangleCount;
  let tmark = 0;
  const mark = (l: string): void => { const v = tcc(); DBGC.push(`${l} ${v - tmark}`); tmark = v; };
  const arcN = Math.max(18, Math.round(32 * det));

  // ───────────── the great arch ring ─────────────
  const rm = (RI + RO) / 2;
  const thetaEnd = Math.asin(clamp(PYLON_X / rm, 0, 0.99));
  {
    // body
    const ap = arcPath(0, YC, rm, -thetaEnd, thetaEnd, arcN);
    sweep(bronze, F.base, ap.path, ap.ea, ap.eb, ringProfile(-(RO - RI) / 2, (RO - RI) / 2, HD - 0.5));
    // stepped archivolts on both faces (outer = brass, inner = bronze): raised bands
    for (const side of [-1, 1]) {
      const zc = side * (HD - 0.25);
      const bp = arcPath(0, YC, RO - 0.95, -thetaEnd, thetaEnd, arcN, zc);
      sweep(brass, F.base, bp.path, bp.ea, bp.eb, ringProfile(-0.55, 0.55, 0.3));
      const ip = arcPath(0, YC, RI + 0.85, -thetaEnd, thetaEnd, arcN, zc);
      sweep(brass, F.base, ip.path, ip.ea, ip.eb, ringProfile(-0.5, 0.5, 0.3));
    }
    // coffered soffit: three longitudinal ribs and transverse ribs every ~2.9 m
    for (const zr of [-3.3, 0, 3.3]) {
      const sp = arcPath(0, YC, RI - 0.1, -thetaEnd, thetaEnd, arcN, zr);
      sweep(brass, F.base, sp.path, sp.ea, sp.eb, ringProfile(-0.22, 0.22, 0.35));
    }
    const nT = Math.round((2 * thetaEnd * RI) / 3.8);
    for (let i = 1; i < nT; i++) {
      const th = -thetaEnd + (2 * thetaEnd * i) / nT;
      const x = Math.sin(th) * (RI - 0.15);
      const y = YC + Math.cos(th) * (RI - 0.15);
      brass.box(F.m(x, y, 0, 0.38, 0.3, 2 * (HD - 0.6), 0, 0, -th));
    }
    // voussoir joints + rivet rows on both faces
    const nV = Math.round((2 * thetaEnd * rm) / 3.9);
    for (let i = 0; i <= nV; i++) {
      const th = -thetaEnd + (2 * thetaEnd * i) / nV;
      const s = Math.sin(th);
      const c = Math.cos(th);
      for (const side of [-1, 1]) {
        const z = side * (HD - 0.05);
        brass.box(F.m(s * rm, YC + c * rm, z, 0.2, RO - RI - 0.4, 0.14, 0, 0, -th));
      }
      if (dens > 0.3) {
        for (const side of [-1, 1]) {
          const z = side * (HD + 0.08);
          const rr = RO - 0.95;
          for (const k of [-1, 1]) {
            const th2 = th + k * 0.016;
            bronze.box(F.m(Math.sin(th2) * rr, YC + Math.cos(th2) * rr, z, 0.24, 0.24, 0.16, 0, 0, -th2));
          }
        }
      }
    }
  }

  mark('arch ring');
  // ───────────── spandrels with sun medallions ─────────────
  {
    const pts: number[] = [];
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const x = -PYLON_X + (2 * PYLON_X * i) / n;
      pts.push(x, extrados(x) - 0.05);
    }
    pts.push(PYLON_X, ATTIC_Y, -PYLON_X, ATTIC_Y);
    bronze.prism(F.m(0, 0, 0), pts, 2 * (HD - 0.6));
    // medallions: rim torus, embossed boss and rays on both faces and both haunches
    for (const x of [-21.5, 21.5]) {
      const yy = (extrados(x) + ATTIC_Y) / 2 - 0.4;
      for (const side of [-1, 1]) {
        const z = side * (HD - 0.55);
        const rim = new THREE.Matrix4().multiplyMatrices(F.base, xf(x, yy, z, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
        brass.torus(rim, 3.1, 0.34, Math.round(14 * det) + 6, 4);
        const disc = new THREE.Matrix4().multiplyMatrices(F.base, xf(x, yy, z + side * 0.1 - (side < 0 ? 0.14 : 0), 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
        bronze.cyl(disc, 2.8, 2.8, 0.14, 12, 'both');
        brass.sphere(F.m(x, yy, z + side * 0.2, 1.15, 1.15, 0.55), 8, 5);
        const rays = 8;
        for (let k = 0; k < rays; k++) {
          const a = (k / rays) * TAU;
          brass.box(F.m(x + Math.cos(a) * 2.0, yy + Math.sin(a) * 2.0, z + side * 0.22, 0.4, 1.3, 0.12, 0, 0, a - Math.PI / 2));
        }
      }
    }
  }

  mark('spandrel+medallions');
  // ───────────── attic: base course, figural frieze, cornice, balustrade ─────────────
  {
    const hw = 32.0;
    // plinth course and projecting string course
    bronze.box(F.m(0, ATTIC_Y + 0.55, 0, 2 * hw, 1.1, 2 * (HD + 0.2)));
    brass.box(F.m(0, ATTIC_Y + 1.2, 0, 2 * hw, 0.24, 2 * (HD + 0.55)));
    // recessed frieze body
    bronze.box(F.m(0, ATTIC_Y + 3.4, 0, 2 * hw, 4.2, 2 * (HD - 0.35)));
    // cornice: cyma profile as prism extruded along x via sweep
    const cornP = [-0.2, 0, 1.0, 0, 1.0, 0.55, 0.7, 0.8, 1.3, 1.3, 1.3, 1.6, -0.2, 1.6];
    // (a = outward in depth, b = up) -> manual prism per face using the profile extruded along X
    for (const side of [-1, 1]) {
      const pm = new THREE.Matrix4().multiplyMatrices(F.base, xf(0, ATTIC_Y + 5.4, side * (HD - 0.15), 1, 1, 1, side > 0 ? -Math.PI / 2 : Math.PI / 2));
      bronze.prism(pm, cornP, 2 * hw);
    }
    // dentils under the cornice
    const nd = Math.round((2 * hw) / 2.0);
    for (let i = 0; i < nd; i++) {
      const x = -hw + (i + 0.5) * ((2 * hw) / nd);
      brass.box(F.m(x, ATTIC_Y + 5.2, HD + 0.2, 0.7, 0.4, 0.5));
    }
    // deck slab and balustrade
    lime.box(F.m(0, ATTIC_Y + 6.9, 0, 2 * hw - 0.6, 0.5, 2 * (HD - 0.3)));
    const nb = Math.round((2 * hw) / 3.4);
    for (let i = 0; i <= nb; i++) {
      const x = -hw + 0.3 + (i * (2 * hw - 0.6)) / nb;
      for (const side of [-1, 1]) bronze.box(F.m(x, ATTIC_Y + 7.7, side * (HD - 0.55), 0.38, 1.3, 0.38));
    }
    for (const side of [-1, 1]) {
      brass.box(F.m(0, ATTIC_Y + 8.35, side * (HD - 0.55), 2 * hw - 0.6, 0.22, 0.4));
    }
    // frieze figures: bronze plaques with a hoplite relief (robe, head, shield, spear); centre left to the mask
    const pw = 5.3;
    const nPanels = Math.floor((2 * hw) / pw);
    for (let i = 0; i < nPanels; i++) {
      const x = -hw + (i + 0.5) * ((2 * hw) / nPanels);
      if (Math.abs(x) < 7.2) continue;
      for (const side of [-1, 1]) {
        if (side < 0 && (i % 3 || dens < 0.45)) continue;
        const z0 = side * (HD - 0.28);
        brass.box(F.m(x, ATTIC_Y + 3.4, z0, pw - 0.6, 3.7, 0.22));
        bronze.box(F.m(x, ATTIC_Y + 3.4, z0 + side * 0.06, pw - 1.2, 3.2, 0.2));
        const zf = z0 + side * 0.2;
        const lean = (hash(i, side) - 0.5) * 0.12;
        const fm = new THREE.Matrix4().multiplyMatrices(F.base, xf(x, ATTIC_Y + 1.85, zf, 1, 1, 0.5, side < 0 ? Math.PI : 0, 0, lean, new THREE.Matrix4()));
        brass.lathe(fm, [0.01, 0, 0.62, 0, 0.45, 1.1, 0.5, 1.6, 0.14, 2.15, 0.01, 2.2], 7);
        brass.sphere(F.m(x + lean * 2.4, ATTIC_Y + 4.35, zf + side * 0.12, 0.26, 0.3, 0.2), 6, 4);
        const sx = x + (hash(i, side + 5) < 0.5 ? -0.85 : 0.85);
        const sm = new THREE.Matrix4().multiplyMatrices(F.base, xf(sx, ATTIC_Y + 3.1, zf + side * 0.18, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
        brass.cyl(sm, 0.62, 0.62, 0.12, 8, 'both');
        const spx = x - (sx - x) * 0.7;
        strut(brass, F.base, spx, ATTIC_Y + 1.7, zf + side * 0.1, spx + 0.06, ATTIC_Y + 5.0, zf + side * 0.1, 0.09);
      }
    }
  }

  mark('attic');
  // ───────────── sun-god mask on the keystone (upstream +Z face) ─────────────
  const headZ = HD + 1.2;
  const headY = 46.3;
  {
    const hm = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 =>
      F.m(lx, headY + ly, headZ + lz, sx, sy, sz, yaw, pitch, roll);
    // cranium + face block
    bronze.sphere(hm(0, 0.4, 0.4, 3.55, 4.4, 3.6), 12, 8);
    bronze.sphere(hm(0, -1.9, 1.1, 2.7, 2.5, 2.3), 10, 6); // jaw / chin
    // brow ridge, nose, cheeks, lips
    bronze.box(hm(0, 1.0, 3.1, 5.6, 0.8, 1.0, 0, -0.12, 0));
    bronze.prism(hm(0, -0.5, 2.7, 1, 1, 1, -Math.PI / 2), [0, -1.2, 1.5, -0.9, 0.2, 1.3], 1.5);
    for (const sx of [-1, 1]) {
      bronze.sphere(hm(sx * 2.1, -1.3, 2.4, 1.2, 1.1, 1.0), 10, 6);
      dark.sphere(hm(sx * 1.45, 0.45, 3.05, 0.95, 0.62, 0.5), 10, 6); // eye sockets
      glow.sphere(hm(sx * 1.45, 0.45, 3.4, 0.55, 0.38, 0.3), 10, 6); // amber eyes
      bronze.sphere(hm(sx * 3.65, -0.2, 0.2, 0.7, 1.4, 0.8), 8, 6); // ears
    }
    brass.box(hm(0, -2.75, 3.15, 2.5, 0.28, 0.55)); // lips
    dark.box(hm(0, -2.45, 3.2, 2.2, 0.08, 0.3));
    // mane of curls around the cranium
    const curls = Math.round(13 * Math.max(0.5, det));
    for (let k = 0; k < curls; k++) {
      const a = -Math.PI * 0.18 + (k / (curls - 1)) * Math.PI * 1.36; // over the top, ear to ear
      const rr = 4.5 + hash(k, 3) * 0.5;
      brass.sphere(hm(Math.cos(a) * rr * 0.92, Math.sin(a) * rr * 1.08 - 0.4, 0.2 - Math.sin(a) * 0.3, 1.05, 1.05, 0.9), 6, 4);
    }
    // radiate crown: long tapering rays fanned over 200 deg
    const rays = 11;
    for (let k = 0; k < rays; k++) {
      const a = Math.PI / 2 + (k / (rays - 1) - 0.5) * Math.PI * 1.15;
      const len = 8.5 + (k % 2) * 2.2 + hash(k, 9) * 1.2;
      const r0 = 5.6;
      const m = new THREE.Matrix4().multiplyMatrices(F.base, xf(
        Math.cos(a) * r0, headY + 0.4 + Math.sin(a) * r0, headZ - 0.3, 1, 1, 1, 0, 0, a - Math.PI / 2, new THREE.Matrix4(),
      ));
      brass.cyl(m, 0.8, 0.05, len, 5, 'bottom');
    }
    // sun halo disc behind the rays (shallow emissive ring)
    const ringM = new THREE.Matrix4().multiplyMatrices(F.base, xf(0, headY + 0.4, headZ - 1.2, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
    brass.torus(ringM, 6.4, 0.3, 28, 4);
    glow.torus(new THREE.Matrix4().multiplyMatrices(F.base, xf(0, headY + 0.4, headZ - 1.35, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4())), 6.4, 0.1, 28, 3);
  }

  mark('mask');
  // ───────────── the two colossal legs (dressing of the pylons) ─────────────
  for (const sgn of [-1, 1]) {
    const px = sgn * PYLON_X;
    const PF = new LFrame(f0.x, f0.y, f0.z, f0.yaw);
    const lx = (y: number, dz = 0, dx = 0): THREE.Matrix4 => PF.m(px + dx, y, dz);
    const seg = Math.max(10, Math.round(16 * det));
    const sx = sgn;

    // stone plinth: rusticated limestone blocks around the foot plus a stepped marble-like apron
    const nBlk = 14;
    for (let k = 0; k < nBlk; k++) {
      const a = (k / nBlk) * TAU;
      const r = 5.3;
      lime.box(PF.m(px + Math.cos(a) * r, 0.0, Math.sin(a) * r, 1.3, 1.5 + hash(k, sgn) * 0.2, 2.5, -a));
    }
    lime.cyl(lx(-0.6), 6.2, 6.1, 1.3, seg, 'both');
    // sandal: ankle cuff, three straps, toe plate on the upstream (+Z) side
    bronze.lathe(lx(1.0), [0.01, 0, 5.0, 0, 5.15, 0.3, 4.75, 0.8, 4.35, 1.6, 4.3, 2.3, 4.35, 2.6, 0.01, 2.6], seg);
    for (let k = 0; k < 3; k++) {
      brass.cyl(lx(1.9 + k * 1.1), 4.5 - k * 0.1, 4.5 - k * 0.1, 0.32, seg, 'none');
      brass.box(PF.m(px, 2.0 + k * 1.1, 4.45 - k * 0.1, 1.1, 0.5, 0.45)); // buckles on the front
    }
    bronze.sphere(PF.m(px, 1.5, 5.1, 3.2, 1.3, 2.4), 10, 6); // toe
    for (let k = -1; k <= 1; k++) bronze.sphere(PF.m(px + k * 1.5, 1.0, 6.6, 0.8, 0.6, 0.8), 6, 4); // toes
    // greave: raised bronze plate on the shin with a centre ridge, two ribs and rivets
    bronze.box(PF.m(px, 11.5, 3.5, 3.4, 15.0, 1.0, 0, -0.045, 0));
    brass.box(PF.m(px, 11.5, 4.08, 0.45, 15.0, 0.4, 0, -0.045, 0));
    for (const dx of [-1.3, 1.3]) brass.box(PF.m(px + dx, 11.5, 4.0, 0.2, 14.4, 0.25, 0, -0.045, 0));
    for (let y = 5; y < 18; y += 2.6) for (const dx of [-1.55, 1.55]) bronze.box(PF.m(px + dx, y, 4.0, 0.3, 0.3, 0.2));
    // calf bulge
    bronze.sphere(PF.m(px, 9.0, -1.7, 3.7, 6.0, 2.7), 10, 6);
    // knee: patella cap and straps
    bronze.sphere(PF.m(px, 20.5, 3.2, 3.0, 2.5, 2.1), 10, 6);
    brass.cyl(lx(19.6), 4.0, 4.0, 0.34, seg, 'none');
    brass.cyl(lx(21.4), 3.95, 3.95, 0.34, seg, 'none');
    // pleated kilt: pteruges drapery with a brass fringe and a scalloped hem
    const kiltY = 22.6;
    drapery(bronze, PF.m(px, 0, 0), kiltY, 7.4, 3.85, 5.55, 12 + (sgn > 0 ? 1 : 0), 0.45, 6, Math.max(28, Math.round(36 * det)), sgn);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      brass.box(PF.m(px + Math.cos(a) * 5.7, kiltY - 0.3, Math.sin(a) * 5.7, 0.4, 1.1, 0.6, -a));
    }
    brass.cyl(lx(kiltY - 0.3), 5.5, 5.6, 0.24, seg, 'none');
    // belt with a sun disc buckle
    brass.cyl(lx(kiltY + 7.2), 3.95, 3.95, 0.6, seg, 'both');
    brass.sphere(PF.m(px, kiltY + 7.5, 3.9, 1.1, 1.1, 0.45), 10, 6);
    // hip capital block: the arch springs from it (dressed with cornices and rivets)
    const capY = 29.2;
    bronze.box(PF.m(px, capY + 4.0, 0, 11.8, 8.0, 2 * (HD + 0.5)));
    brass.box(PF.m(px, capY + 0.25, 0, 12.4, 0.5, 2 * (HD + 0.95)));
    brass.box(PF.m(px, capY + 8.15, 0, 12.4, 0.5, 2 * (HD + 0.95)));
    brass.box(PF.m(px, capY + 4.0, 0, 12.4, 0.6, 2 * (HD + 0.8)));
    for (const side of [-1, 1]) {
      for (let k = 0; k < 6; k++) {
        const x = px - 5.0 + k * 2.0;
        for (const y of [capY + 1.5, capY + 6.6]) bronze.box(PF.m(x, y, side * (HD + 0.55), 0.4, 0.4, 0.2));
      }
      // corbels under the capital
      for (const dx of [-3.8, 0, 3.8]) bronze.prism(PF.m(px + dx, capY - 0.5, side * (HD - 0.4), 1, 1, 1, Math.PI), [-0.8, 0.5, 0.8, 0.5, 0.0, -1.5], 1.2);
    }
    // cuirass: breastplate swell with ab bands and a gorgon medallion, then the shoulder cornice already on the pylon
    const rC = (y: number): number => rAtPylon(y);
    bronze.lathe(lx(37.6), [0.01, 0, rC(37.6) * 1.02, 0, rC(39.5) * 1.12, 1.6, rC(42) * 1.2, 3.6, rC(44.5) * 1.12, 6.0, rC(46) * 1.02, 8.0, 0.01, 8.0], seg);
    for (let k = 0; k < 4; k++) brass.cyl(lx(38.4 + k * 1.5), rC(38.4 + k * 1.5) * (1.06 + k * 0.025), rC(38.4 + k * 1.5) * (1.06 + k * 0.025), 0.2, seg, 'none');
    brass.sphere(PF.m(px, 42.6, rC(42.6) * 1.2, 1.35, 1.5, 0.5), 10, 7);
    dark.sphere(PF.m(px, 42.9, rC(42.6) * 1.2 + 0.3, 0.2, 0.2, 0.1), 5, 3);
    // spaulders (shoulder discs) either side facing the neighbouring pylon
    brass.sphere(PF.m(px + sx * -3.6, 44.0, 0, 1.5, 1.1, 1.8), 8, 6);
    // pilaster strip carrying the attic ends down to the capital (hides the arch/pylon junction)
    bronze.box(PF.m(px - sx * 3.15, 44.2, 0, 2.6, 12.8, 2 * (HD - 0.3)));
    brass.box(PF.m(px - sx * 3.15, 38.2, 0, 3.0, 0.4, 2 * (HD + 0.1)));
    // brazier bowl on the cornice is already built by the obstacle; add a verdigris bowl rim + tripod legs
    brass.cyl(PF.m(px, 50.0, 0), 3.2, 3.5, 0.5, seg, 'none');
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.4;
      strut(bronze, PF.base, px + Math.cos(a) * 2.6, 48.0, Math.sin(a) * 2.6, px + Math.cos(a) * 3.1, 50.2, Math.sin(a) * 3.1, 0.34);
    }
  }

  mark('legs');
  // pylon-top torches: animated flame clusters + flickering pool lights
  for (const sgn of [-1, 1]) {
    const fl = ctx.fx.flame({ height: 9.5, width: 6.2, intensity: 1.2 });
    const wp = new THREE.Vector3(sgn * PYLON_X, 50.3, 0).applyMatrix4(F.base);
    fl.position.copy(wp);
    fl.userData['nonSolid'] = true;
    ctx.root.add(fl);
    owned.object(fl);
    const ph = sgn * 1.7;
    ctx.lights.add({
      x: wp.x, y: wp.y + 4, z: wp.z, color: '#ff8a2a', intensity: 700, distance: 60,
      pulse: (t) => 0.72 + 0.28 * Math.sin(t * 9.0 + ph) * Math.sin(t * 5.3 + ph * 0.7),
    });
  }
  // attic deck props: capstans, coiled hawsers and crate stacks around the crane base
  for (let k = 0; k < 4; k++) {
    const x = -28 + k * 7;
    const z = k % 2 ? 3.6 : -3.6;
    bronze.cyl(F.m(x, ATTIC_Y + 7.15, z), 0.8, 0.7, 1.6, 8, 'both');
    brass.cyl(F.m(x, ATTIC_Y + 8.8, z), 1.0, 1.0, 0.2, 8, 'both');
  }
  for (let k = 0; k < 3; k++) {
    const x = -23 + k * 5.2;
    lime.box(F.m(x, ATTIC_Y + 7.9, -3.8, 2.2, 1.6, 1.8, 0.12 * k));
    rust.box(F.m(x, ATTIC_Y + 7.9, -3.8, 2.3, 0.16, 1.9, 0.12 * k));
  }
  // rust staining streaks under the cornice and on the legs (dark thin boxes hanging from the string courses)
  for (let k = 0; k < Math.round(18 * dens); k++) {
    const x = (rnd() - 0.5) * 62;
    const hh = 1.2 + rnd() * 3.2;
    for (const side of [-1, 1]) rust.box(F.m(x, ATTIC_Y - 0.2 - hh / 2, side * (HD + 0.42), 0.16 + rnd() * 0.3, hh, 0.04));
  }

  void rnd;
  return {
    F, x: f0.x, y: f0.y, z: f0.z, yaw: f0.yaw, deckY: DECK_Y,
    world(lx, ly, lz, out) { return out.set(lx, ly, lz).applyMatrix4(F.base); },
    intrados,
  };
}
