/**
 * The Aqueduct Sluice (s 2700-3150, water 0 -> +18 m): both banks are dressed as monumental masonry that carries the
 * channel: a moulded plinth at the water, a lower arcade of tall round-headed bays between battered piers (every fourth pier a
 * buttress with a stepped cap), an impost-cornice that overhangs the channel only above 9 m, a merlon parapet course above it
 * (the second tier) and carved lion-head spouts that leak water ribbons into the sluice.
 *
 * The facade stays on the bank side of the channel edge (|u| >= halfWidth + 0.1) and follows the spline height, so its
 * height tracks the climb (the structure supports the channel from below and the sides). Relief is inset, never proud, below
 * 9 m. Bays are blocks in a local bank frame (+Z toward the channel, +X along the bank, +Y up); the cornice is one continuous sweep.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { KitSink, type Owned } from '../dynamic/propGeo';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { arcPath, LFrame, ringProfile, sweep } from './harborGeo';
import { cypress, lump, olive, shrub } from './worldFlora';
import { lite, P, paintAt } from './worldPaint';

export const SLUICE_S0 = 2700;
export const SLUICE_S1 = 3150;

const PIER = 2.6;

/** Bay panel polygon (CCW): full-height wall between piers with an arch-headed niche open to the bottom. */
function panelProfile(open: number, w: number, hArch: number, top: number, bottom: number, seg: number): number[] {
  const p: number[] = [-open / 2, bottom, -w / 2, bottom, -w / 2, hArch];
  for (let k = 1; k <= seg; k++) {
    const a = Math.PI - (k / seg) * Math.PI; // pass over the crown, left to right
    p.push(Math.cos(a) * (w / 2) * 1.0, hArch + Math.sin(a) * (w / 2));
  }
  p.push(w / 2, bottom, open / 2, bottom, open / 2, top, -open / 2, top);
  return p;
}

/** Arch-headed dark backing for the niche (CCW). */
function nicheProfile(w: number, bottom: number, hArch: number, seg: number): number[] {
  const p: number[] = [-w / 2, bottom, w / 2, bottom, w / 2, hArch];
  for (let k = 1; k <= seg; k++) {
    const a = (k / seg) * Math.PI;
    p.push(Math.cos(a) * (w / 2), hArch + Math.sin(a) * (w / 2));
  }
  p.push(-w / 2, hArch);
  return p;
}

/**
 * The inside of one land arcade arch: a coursed dark-stone back wall, a pale inner ring of voussoirs on stone imposts, and
 * (by `kind`) a low sluice door, a bronze shield or a trail of vine. Everything stays inside the recess (z -0.43 to -0.08,
 * behind the facade plane at z = 0), so the drawing never comes any further into the channel than the wall did.
 */
function archRecess(
  ctx: BuildContext, k: KitSink, F: LFrame, cx: number, w: number, hArch: number, bottom: number, seg: number, kind: number,
  rnd: () => number,
): void {
  const o = F.point(cx, 0, 0, new THREE.Vector3());
  const at = (z: number): THREE.Matrix4 => F.m(cx, 0, z);
  paintAt(ctx, P.stoneDark, o.x, o.z).prism(at(-0.4), nicheProfile(w, bottom, hArch, seg), 0.06);
  const pale = paintAt(ctx, P.stonePale, o.x, o.z);
  const ring = arcPath(0, hArch, w / 2 - 0.3, -Math.PI / 2, Math.PI / 2, seg);
  sweep(pale, at(-0.25).clone(), ring.path, ring.ea, ring.eb, ringProfile(-0.32, 0.32, 0.12));
  for (const e of [-1, 1]) pale.box(F.m(cx + e * (w / 2 - 0.42), hArch - 0.1, -0.24, 0.85, 0.42, 0.3));
  const dark = paintAt(ctx, P.shadow, o.x, o.z, false);
  if (kind === 0) {
    // sluice door at the water: pale frame, black mouth, a rusted grate bar
    pale.prism(at(-0.36), nicheProfile(w * 0.46 + 0.7, bottom, 2.5, seg), 0.06);
    dark.prism(at(-0.32), nicheProfile(w * 0.46, bottom, 2.5, seg), 0.04);
    k.surface('rustSteel').box(F.m(cx, 1.5, -0.27, w * 0.46, 0.16, 0.08));
  } else if (kind === 1) {
    // bronze shield in the tympanum, a blind window below it
    const Br = k.surface('bronze');
    Br.cyl(F.m(cx, hArch + w * 0.14, -0.29, 1, 1, 1, 0, Math.PI / 2, 0), 0.78, 0.86, 0.16, 10, 'both');
    pale.box(F.m(cx, hArch - 1.05, -0.33, w * 0.5, 0.26, 0.12));
    dark.prism(at(-0.35), nicheProfile(w * 0.22, 1.7, hArch - 2.2, seg), 0.04);
  } else {
    // vine spilling from the crown down one side
    const yaw = Math.atan2(F.base.elements[8]!, F.base.elements[10]!);
    const leaf = [P.leafMaquis, P.leafOlive, P.leafDark] as const;
    const hand = rnd() < 0.5 ? -1 : 1;
    for (let v = 0; v < 4; v++) {
      const a = 0.14 + v * 0.31;
      const q = F.point(cx + hand * Math.sin(a) * (w / 2 - 0.55), hArch + Math.cos(a) * (w / 2 - 0.55) - 0.3 - rnd() * 0.5, -0.22, new THREE.Vector3());
      lump(paintAt(ctx, leaf[v % 3]!, o.x, o.z, false), q.x, q.y, q.z, 0.55 + rnd() * 0.5, 0.45 + rnd() * 0.85, 0.13, rnd, 3, 5, 0.4, yaw);
    }
  }
}

/** Segmental stone arch bridge over the channel at s: springing 11 m above the water, crown intrados ~17.5 m, flat conduit deck on top. */
function crossing(ctx: BuildContext, s: number): void {
  const f = ctx.frame(0, s, 0, 0);
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  const k = new KitSink(ctx.kit, f.x, f.z);
  const L = paintAt(ctx, P.stone, f.x, f.z); // coursed honey stone
  const T = paintAt(ctx, P.stonePale, f.x, f.z); // dressed rings, cornice and parapet
  const D = k.surface('concrete');
  const Br = k.surface('bronze');
  const a = f.halfWidth + 3.4;
  const ys = 11;
  const rise = 6.2 + (a - 30) * 0.08;
  const r = (a * a + rise * rise) / (2 * rise);
  const yc = ys + rise - r;
  const t = 2.3;
  const hd = 3.1;
  const th = Math.asin(Math.min(0.98, a / (r + t * 0.5)));
  const n = Math.max(14, Math.round(20 * ctx.q.detail));
  // ring body and two archivolt bands
  const ap = arcPath(0, yc, r + t / 2, -th, th, n);
  sweep(T, F.base, ap.path, ap.ea, ap.eb, ringProfile(-t / 2, t / 2, hd - 0.3));
  // spandrel fill up to the deck
  const yTop = ys + rise + t + 1.1;
  const pts: number[] = [];
  const m = 12;
  for (let i = 0; i <= m; i++) {
    const x = -a + (2 * a * i) / m;
    pts.push(x, yc + Math.sqrt(Math.max(0, (r + t) * (r + t) - x * x)) - 0.05);
  }
  pts.push(a, yTop, -a, yTop);
  L.prism(F.m(0, 0, 0), pts, 2 * (hd - 0.5));
  // deck slab, cornice, parapet with merlons, and a trough strip
  T.box(F.m(0, yTop + 0.35, 0, 2 * a, 0.7, 2 * hd + 0.6));
  D.box(F.m(0, yTop + 0.72, 0, 2 * a, 0.08, 2 * hd - 1.8));
  const nm = Math.max(6, Math.round((2 * a) / 4.2));
  for (const side of [-1, 1]) {
    T.box(F.m(0, yTop + 1.2, side * (hd - 0.1), 2 * a, 0.9, 0.55));
    for (let i = 0; i < nm; i++) T.box(F.m(-a + ((i + 0.5) * 2 * a) / nm, yTop + 2.0, side * (hd - 0.1), (2 * a) / nm * 0.55, 0.9, 0.6));
    // little relieving arches pierce the haunches of each face (dark mouths in pale frames)
    for (const e of lite(ctx) ? [] : [-1, 1]) {
      for (const [fx, w] of [[0.84, 3.0], [0.66, 1.9]] as const) {
        const x = e * a * fx;
        const crown = yc + Math.sqrt(Math.max(0, (r + t) * (r + t) - x * x)); // outer ring at this x
        const room = yTop - crown - 0.7;
        if (room < w * 0.75) continue;
        const sill = yTop - 0.35 - w * 0.5 - Math.min(2.4, room * 0.7);
        const h = yTop - 0.75 - w * 0.5 - sill;
        if (h < 0.2) continue;
        T.prism(F.m(x, sill - 0.25, side * (hd - 0.44)), nicheProfile(w + 0.55, 0, h + 0.25, 4), 0.14);
        paintAt(ctx, P.shadow, f.x, f.z, false).prism(F.m(x, sill, side * (hd - 0.35)), nicheProfile(w, 0, h, 4), 0.08);
      }
    }
    // vines trailing from the parapet
    if (!lite(ctx)) {
      const rnd = ctx.rng(`solaris:bridge:${s}:${side}`);
      for (let i = 0; i < 5; i++) {
        const x = (rnd() - 0.5) * 1.7 * a;
        for (let j = 0; j < 3; j++) {
          const p = F.point(x + (rnd() - 0.5) * 1.2, yTop + 0.7 - j * 0.75, side * (hd + 0.2), new THREE.Vector3());
          lump(paintAt(ctx, j === 1 ? P.leafOlive : P.leafMaquis, f.x, f.z, false), p.x, p.y, p.z, 1.25 - j * 0.32, 0.7, 0.3, rnd, 3, 5, 0.42, f.yaw);
        }
      }
    }
    // bronze crest at the middle of each face
    Br.box(F.m(0, yTop + 1.2, side * (hd + 0.25), 3.2, 1.6, 0.12));
  }
  // abutment piers: down to the seabed where the bank is open sea, inner face 0.6 m outside the channel edge
  for (const sx of [-1, 1]) {
    const w = F.point(sx * (a - 1.4 + 0.6), 0, 0, new THREE.Vector3());
    const g = ctx.ground.heightAt(w.x, w.z);
    const bottom = Math.min(ys - 8, g > -400 ? g - 1.0 - f.y : ys - 8);
    const hgt = ys + 3 - bottom;
    L.box(F.m(sx * (a - 1.4 + 0.6), bottom + hgt / 2, 0, 4.0, hgt, 2 * hd - 0.2));
    T.box(F.m(sx * (a - 1.4 + 0.6), ys + 3.1, 0, 4.4, 0.45, 2 * hd + 0.2));
  }
}

interface Spout { x: number; y: number; z: number; yaw: number; wy: number }

export function buildAqueduct(ctx: BuildContext, owned: Owned): void {
  arcade(ctx, owned);
}

/**
 * Free-standing arcade on the open-sea side of the drop face: tapered piers from the seabed to the kerb, tiers of round-headed
 * bays (the odd tiers carry two small arches per bay) separated by cornice bands, a projecting lip at the kerb and lion-head
 * spouts leaking ribbons into the sea. Frame: origin on the drop face plane (d = 3.7) at the water, +Z toward the channel.
 */
function seaBay(
  ctx: BuildContext, k: KitSink, F0: LFrame, yWater: number, seabed: number, BAY: number, i: number, hasBay: boolean,
  spouts: Spout[], yaw: number, aseg: number,
): void {
  const F = new LFrame();
  F.base.copy(F0.base).multiply(new THREE.Matrix4().makeTranslation(0, 0, -3.6)); // origin on the drop face plane (d ~ 3.7)
  const L = k.surface('limestone');
  const back = F.point(BAY / 2, 0, -1.3, new THREE.Vector3());
  // niche back walls (Medium and Low: lit by itself, never black in shadow)
  const D = lite(ctx) ? k.emissive('#6e604b', 0.85) : paintAt(ctx, P.stoneDark, back.x, back.z);
  const Br = k.surface('bronze');
  const top = 0.62;
  const bottom = seabed - 1.0 - yWater; // local y of the foundation
  const H = top - bottom;
  const tiers = Math.max(1, Math.round(H / 11));
  const ht = H / tiers;
  const OPEN = BAY - PIER;
  const buttress = i % 4 === 0;
  const pw = buttress ? PIER + 1.2 : PIER;
  const depth = 2.6;
  // tapered pier (trapezoid, wider at the foot)
  L.prism(F.m(0, bottom, -depth / 2 + 0.3, 1, 1, 1), [-pw / 2 - 0.7, 0, pw / 2 + 0.7, 0, pw / 2, H, -pw / 2, H], depth);
  // lip slab at the kerb and a base apron
  L.box(F.m(0, top - 0.3, -0.7, pw + 0.9, 0.7, 3.6));
  if (!hasBay) return;
  const xc = BAY / 2;
  for (let t = 0; t < tiers; t++) {
    const y0 = bottom + t * ht;
    const narrow = t % 2 === 1;
    const nArch = narrow ? 2 : 1;
    const w = narrow ? Math.min(4.6, (OPEN - 1.6) / 2) : Math.min(7.2, OPEN - 1.0);
    const hArchT = Math.max(1.0, ht - 1.5 - w / 2);
    // panel: the wall between piers with the arch notch(es) open at the bottom of the tier
    if (!narrow) {
      const pm = F.m(xc, y0, -0.7, 1, 1, 1);
      L.prism(pm, panelProfile(OPEN, w, hArchT, ht, 0, aseg), 1.4);
      D.prism(F.m(xc, y0, -1.3, 1, 1, 1), nicheProfile(w, 0, hArchT, aseg), 0.06);
    } else {
      for (let a = 0; a < nArch; a++) {
        const cx = xc + (a - 0.5) * (OPEN / 2);
        L.prism(F.m(cx, y0, -0.7, 1, 1, 1), panelProfile(OPEN / 2, w, hArchT, ht, 0, aseg), 1.4);
        D.prism(F.m(cx, y0, -1.3, 1, 1, 1), nicheProfile(w, 0, hArchT, aseg), 0.06);
      }
    }
    // cornice band at the top of the tier (projects outward)
    L.box(F.m(xc, y0 + ht - 0.25, -1.1, BAY, 0.5, 2.4));
  }
  // lion-head spout on every third bay above the arcade, leaking a ribbon to the sea
  if ((i + 1) % 3 === 0) {
    const sy = top - 0.6;
    L.box(F.m(xc, sy, -2.0, 2.0, 1.8, 0.8));
    L.sphere(F.m(xc, sy, -2.5, 1.05, 1.05, 0.6), 7, 4);
    L.box(F.m(xc, sy - 0.4, -3.1, 0.7, 0.62, 0.6));
    for (const ex of [-0.8, 0.8]) L.sphere(F.m(xc + ex, sy + 0.8, -2.5, 0.28, 0.3, 0.2), 4, 3);
    Br.cyl(F.m(xc, sy - 0.55, -3.4, 1, 1, 1, 0, Math.PI / 2, 0), 0.2, 0.17, 0.55, 6, 'both');
    const wp = F.point(xc, sy - 0.55, -3.9, new THREE.Vector3());
    spouts.push({ x: wp.x, y: wp.y, z: wp.z, yaw: yaw + Math.PI, wy: 0 });
  }
}

/** Sweep a profile along station arrays, flipping the station order when ea x eb runs against the path direction. */
export function sweepAuto(
  g: GeoBuilder, pts: number[], eas: number[], ebs: number[], profile: number[],
): void {
  const n = pts.length / 3;
  if (n < 2) return;
  const ea0 = new THREE.Vector3(eas[0]!, eas[1]!, eas[2]!);
  const eb0 = new THREE.Vector3(ebs[0]!, ebs[1]!, ebs[2]!);
  const T = new THREE.Vector3().crossVectors(ea0, eb0);
  const d = new THREE.Vector3(pts[3]! - pts[0]!, pts[4]! - pts[1]!, pts[5]! - pts[2]!);
  if (T.dot(d) >= 0) {
    sweep(g, new THREE.Matrix4(), new Float32Array(pts), new Float32Array(eas), new Float32Array(ebs), profile);
    return;
  }
  const rp = new Float32Array(pts.length);
  const re = new Float32Array(pts.length);
  const rb = new Float32Array(pts.length);
  for (let i = 0; i < n; i++) {
    const j = n - 1 - i;
    rp.set([pts[j * 3]!, pts[j * 3 + 1]!, pts[j * 3 + 2]!], i * 3);
    re.set([eas[j * 3]!, eas[j * 3 + 1]!, eas[j * 3 + 2]!], i * 3);
    rb.set([ebs[j * 3]!, ebs[j * 3 + 1]!, ebs[j * 3 + 2]!], i * 3);
  }
  sweep(g, new THREE.Matrix4(), rp, re, rb, profile);
}

const CORNICE = [-0.55, -0.1, 0.9, -0.1, 0.9, 0.35, 0.5, 0.55, 0.9, 0.9, 0.9, 1.2, -0.55, 1.2];
const PARAPET = [-0.3, 0, 0.3, 0, 0.3, 1.1, 0.45, 1.1, 0.45, 1.35, -0.45, 1.35, -0.45, 1.1, -0.3, 1.1];

function arcade(ctx: BuildContext, owned: Owned): void {
  const q = ctx.q;
  const S0 = SLUICE_S0;
  const S1 = SLUICE_S1;
  const det = q.detail;
  const lime = (x: number, z: number) => ctx.kit.surface('limestone', x, z);
  const sink = (x: number, z: number): KitSink => new KitSink(ctx.kit, x, z);
  const spouts: Spout[] = [];
  const BAY = q.quality === 'ultra' ? 18 : q.quality === 'high' ? 20 : q.quality === 'medium' ? 26 : 34;
  const OPEN = BAY - PIER;
  const bays = Math.floor((S1 - S0) / BAY);
  const pierH = 11.4;
  const aseg = Math.max(3, Math.round(3.4 * det));
  // round-headed arches, as many as fit the bay, with their crowns under the cornice
  const nArch = Math.max(1, Math.round(OPEN / 7.8));
  const subW = OPEN / nArch;
  const archW = Math.min(6.6, subW - 1.1);
  const hArch = 8.75 - archW / 2;
  const lseg = Math.max(4, Math.round(5 * det));
  const panel = panelProfile(subW, archW, hArch, pierH, -1.8, lseg);
  const rnd = ctx.rng('solaris:aqueduct');
  const up = [0, 1, 0];

  for (const side of [-1, 1] as const) {
    const fr = new THREE.Vector3();
    const corn = { p: [] as number[], a: [] as number[], b: [] as number[] };
    const para = { p: [] as number[], a: [] as number[], b: [] as number[] };
    for (let i = 0; i <= bays; i++) {
      const s = S0 + i * BAY;
      const f = ctx.frame(0, s, 0, 0);
      const hw = f.halfWidth;
      // bank frame: origin on the facade plane at the water, +Z toward the channel, +X along the bank
      const p = ctx.frame(0, s, side * (hw + 0.55), 0);
      const yaw = f.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
      const nx = Math.sin(yaw);
      const nz = Math.cos(yaw);
      // open sea below the bank (the drop face of the aqueduct): a free-standing multi-tier arcade from the seabed
      const pSea = ctx.frame(0, s + BAY / 2, side * (hw + 6.5), 0);
      const seabed = ctx.ground.heightAt(pSea.x, pSea.z);
      const sea = side > 0 && seabed < f.y - 3 && seabed > -400;
      if (!sea) {
        // the plane is flat but the bank curves and narrows: push it outward until every point of the bay stays outside
        // the channel edge (+5 cm), measured along the channel-facing normal
        let off = 0;
        const planeN = p.x * nx + p.z * nz;
        for (let kk = 0; kk <= 4; kk++) {
          const sk = s + (side > 0 ? -1 : 1) * (kk / 4) * BAY;
          const fk = ctx.frame(0, sk, 0, 0);
          const bk = ctx.frame(0, sk, side * fk.halfWidth, 0);
          off = Math.max(off, planeN - (bk.x * nx + bk.z * nz - 0.05));
        }
        if (off > 0) { p.x -= nx * off; p.z -= nz * off; }
      }
      const F = new LFrame(p.x, f.y, p.z, yaw);
      const k = sink(p.x, p.z);
      const L = k.surface('limestone');
      const zc = new THREE.Vector3(0, 0, 1).transformDirection(F.base);

      if (sea) {
        seaBay(ctx, k, F, f.y, seabed, BAY, i, i < bays, spouts, yaw, aseg);
        const kp = F.point(0, 0.62, -2.1, fr);
        para.p.push(kp.x, kp.y, kp.z);
        para.a.push(zc.x, zc.y, zc.z);
        para.b.push(up[0]!, up[1]!, up[2]!);
        continue;
      }

      const buttress = i % 4 === 0;
      const pw = buttress ? PIER + 1.1 : PIER;
      // how high does the generic rock stand on the facade plane here? (the rock is flush with the channel edge in
      // places: a bay is only drawn where it is not buried)
      const pc = F.point(BAY / 2, 0, -0.3, fr);
      const rockRel = Math.max(ctx.ground.heightAt(p.x, p.z), ctx.ground.heightAt(pc.x, pc.z)) - f.y;
      const showFull = rockRel < 8.0;
      const showTop = rockRel < 12.6;
      if (showFull) {
        L.box(F.m(0, (pierH - 1.8) / 2, -0.26, pw, pierH + 1.8, 0.52));
        if (buttress) L.box(F.m(0, pierH * 0.55, -0.4, pw - 1.0, pierH * 0.7, 0.28));
      }
      if (showTop) L.box(F.m(0, pierH + 0.15, -0.26, pw + 0.5, 0.35, 0.58)); // stepped cap
      if (i < bays && showTop) {
        const xc = BAY / 2;
        if (showFull) {
          for (let a = 0; a < nArch; a++) {
            const ax = xc - OPEN / 2 + (a + 0.5) * subW;
            const pm = new THREE.Matrix4().multiplyMatrices(F.base, xf(ax, 0, -0.23, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
            L.prism(pm, panel, 0.46);
            if (!lite(ctx)) archRecess(ctx, k, F, ax, archW, hArch, -1.8, lseg, (i * nArch + a + (side > 0 ? 1 : 0)) % 3, rnd);
          }
          // Medium and Low: one broad back wall behind all the arches of the bay. Its large faces also keep the emissive
          // layer drawing from far off as one mesh (small glowing parts alone would have it cut into many)
          if (lite(ctx)) k.emissive('#6e604b', 0.85).box(F.m(xc, (hArch + archW / 2 - 1.8) / 2, -0.4, OPEN, hArch + archW / 2 + 1.8, 0.06));
        }
        // second tier: merlon parapet above the cornice
        // (only where the bank behind stays low: against a rising cliff they read as loose pale blocks)
        for (let m = 0; m < 2; m++) {
          const mx = xc - OPEN / 4 + m * (OPEN / 2);
          let high = -Infinity;
          for (const back of [1.4, 4, 9]) {
            const q2 = F.point(mx, 0, -back, fr);
            high = Math.max(high, ctx.ground.heightAt(q2.x, q2.z) - f.y);
          }
          if (high > pierH + 0.9) continue;
          L.box(F.m(mx, pierH + 1.4, -0.26, OPEN * 0.34, 1.9, 0.52));
        }
        // lion-head spout on every fourth bay (staggered between the banks)
        if (showFull && (i + (side > 0 ? 3 : 0)) % 4 === 2) {
          const sx = xc;
          const sy = 8.0;
          const Br = k.surface('bronze');
          L.box(F.m(sx, sy, 0.15, 2.0, 2.0, 0.7));
          L.sphere(F.m(sx, sy, 0.55, 1.05, 1.05, 0.55), 7, 4);
          L.box(F.m(sx, sy - 0.4, 0.95, 0.7, 0.62, 0.6));
          for (const ex of [-0.8, 0.8]) L.sphere(F.m(sx + ex, sy + 0.8, 0.45, 0.28, 0.3, 0.2), 4, 3);
          Br.cyl(F.m(sx, sy - 0.55, 1.15, 1, 1, 1, 0, Math.PI / 2, 0), 0.2, 0.17, 0.55, 6, 'both');
          const wp = F.point(sx, sy - 0.55, 1.5, fr);
          spouts.push({ x: wp.x, y: wp.y, z: wp.z, yaw, wy: f.y });
        }
      }
      // continuous cornice stations (impost line overhanging the channel above 9 m)
      const cp = F.point(0, 9.2, 0, new THREE.Vector3());
      corn.p.push(cp.x, cp.y, cp.z);
      corn.a.push(zc.x, zc.y, zc.z);
      corn.b.push(up[0]!, up[1]!, up[2]!);
    }
    if (corn.p.length >= 6) sweepAuto(lime(corn.p[0]!, corn.p[2]!), corn.p, corn.a, corn.b, CORNICE);
    if (para.p.length >= 6) sweepAuto(lime(para.p[0]!, para.p[2]!), para.p, para.a, para.b, PARAPET);
  }

  // ───────────── maquis, olives and cypresses along the tops of the cuttings ─────────────
  {
    const rnd = ctx.rng('solaris:aqueduct-tops');
    const gap = 11 / Math.max(0.35, q.density);
    for (const side of lite(ctx) ? [] : ([-1, 1] as const)) {
      for (let s = S0 + rnd() * 6; s < S1; s += gap * (0.6 + rnd() * 0.8)) {
        const hw = ctx.frame(0, s, 0, 0).halfWidth;
        const f = ctx.frame(0, s, side * (hw + 3.2 + rnd() * 5), 0);
        // only on flat-enough ground: the lowest of a few probes, so nothing hangs in the air off a ledge
        const hs = [[0, 0], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]].map(([dx, dz]) => ctx.ground.heightAt(f.x + dx!, f.z + dz!));
        const g = Math.min(...hs);
        if (!(g > f.cy + 6.5 && g < f.cy + 17 && Math.max(...hs) - g < 2.5)) continue;
        const at = { ctx, x: f.x, z: f.z };
        const kind = rnd();
        if (kind < 0.3) cypress(at, f.x, g - 0.5, f.z, 5 + rnd() * 4.5, rnd);
        else if (kind < 0.48) olive(at, f.x, g - 0.4, f.z, 1.7 + rnd() * 1.1, rnd);
        else shrub(at, f.x, g - 0.45, f.z, 1.2 + rnd() * 1.6, rnd);
      }
    }
  }

  // ───────────── arched aqueduct bridges crossing the sluice overhead ─────────────
  const crossings = [2752, 2822, 2892, 3034];
  const keep = q.density >= 0.75 ? 4 : q.density >= 0.5 ? 2 : 1;
  for (let i = 0; i < keep; i++) crossing(ctx, crossings[keep === 2 ? i * 2 + 1 : i]!);

  // lion spouts leak thin water ribbons into the sluice
  const ribbons: THREE.Mesh[] = [];
  const nW = Math.min(spouts.length, Math.max(2, Math.round(6 * q.density)));
  for (let i = 0; i < nW; i++) {
    const sp = spouts[Math.floor((i + 0.5) * (spouts.length / nW))]!;
    const m = ctx.fx.waterfall({ width: 0.9, height: Math.max(3, sp.y - sp.wy), steps: 1, flow: 1.1, foam: 0.5, opacity: 0.85 });
    m.position.set(sp.x, sp.y, sp.z);
    m.rotation.y = sp.yaw;
    m.userData['nonSolid'] = true;
    ctx.root.add(m);
    owned.object(m);
    ribbons.push(m);
    ctx.mist.push({ x: sp.x, y: sp.y - 3, z: sp.z, radius: 4, height: 5, density: 0.25 });
    ctx.waterfalls.push({ x: sp.x, y: sp.y - 3, z: sp.z, radius: 20, kind: 'waterfall' });
  }
  const part: DynamicPart = { update() {}, dispose() { for (const m of ribbons) m.removeFromParent(); } };
  ctx.addDynamic(part);
}
