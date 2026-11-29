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
import { arcPath, LFrame, ringProfile, sweep } from './harborGeo';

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

/** Segmental stone arch bridge over the channel at s: springing 11 m above the water, crown intrados ~17.5 m, flat conduit deck on top. */
function crossing(ctx: BuildContext, s: number): void {
  const f = ctx.frame(0, s, 0, 0);
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  const k = new KitSink(ctx.kit, f.x, f.z);
  const L = k.surface('limestone');
  const D = k.surface('darkConcrete');
  const Br = k.surface('bronze');
  const a = f.halfWidth + 3.4;
  const ys = 11;
  const rise = 6.2 + (a - 30) * 0.08;
  const r = (a * a + rise * rise) / (2 * rise);
  const yc = ys + rise - r;
  const t = 2.3;
  const hd = 3.1;
  const th = Math.asin(Math.min(0.98, a / (r + t * 0.5)));
  const n = Math.max(16, Math.round(24 * ctx.q.detail));
  // ring body and two archivolt bands
  const ap = arcPath(0, yc, r + t / 2, -th, th, n);
  sweep(L, F.base, ap.path, ap.ea, ap.eb, ringProfile(-t / 2, t / 2, hd - 0.3));
  for (const side of [-1, 1]) {
    const bp = arcPath(0, yc, r + t - 0.4, -th, th, n, side * (hd - 0.2));
    sweep(L, F.base, bp.path, bp.ea, bp.eb, ringProfile(-0.45, 0.45, 0.22));
  }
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
  L.box(F.m(0, yTop + 0.35, 0, 2 * a, 0.7, 2 * hd + 0.6));
  D.box(F.m(0, yTop + 0.72, 0, 2 * a, 0.08, 2 * hd - 1.8));
  const nm = Math.max(6, Math.round((2 * a) / 4.2));
  for (const side of [-1, 1]) {
    L.box(F.m(0, yTop + 1.2, side * (hd - 0.1), 2 * a, 0.9, 0.55));
    for (let i = 0; i < nm; i++) L.box(F.m(-a + ((i + 0.5) * 2 * a) / nm, yTop + 2.0, side * (hd - 0.1), (2 * a) / nm * 0.55, 0.9, 0.6));
    // bronze crest at the middle of each face
    Br.box(F.m(0, yTop + 1.2, side * (hd + 0.25), 3.2, 1.6, 0.12));
  }
  // abutment bastions buried in the cliffs
  for (const sx of [-1, 1]) L.box(F.m(sx * (a - 1.4), ys - 2.5, 0, 4.0, 11, 2 * hd - 0.2));
}

interface Spout { x: number; y: number; z: number; yaw: number; wy: number }

export function buildAqueduct(ctx: BuildContext, owned: Owned): void {
  arcade(ctx, owned);
}

function arcade(ctx: BuildContext, owned: Owned): void {
  const q = ctx.q;
  const S0 = SLUICE_S0;
  const S1 = SLUICE_S1;
  const det = q.detail;
  const lime = (x: number, z: number) => ctx.kit.surface('limestone', x, z);
  const sink = (x: number, z: number): KitSink => new KitSink(ctx.kit, x, z);
  const spouts: Spout[] = [];
  const BAY = q.quality === 'ultra' ? 15 : q.quality === 'high' ? 16.5 : 20;
  const OPEN = BAY - PIER;
  const bays = Math.floor((S1 - S0) / BAY);
  const pierH = 11.4;
  const aseg = Math.max(3, Math.round(4 * det));
  const archW = OPEN - 0.9;
  const hArch = 5.4;
  const panel = panelProfile(OPEN, archW, hArch, pierH, -1.8, aseg);
  const niche = nicheProfile(archW, -1.8, hArch, aseg);

  for (const side of [-1, 1] as const) {
    const fr = new THREE.Vector3();
    const cornicePts: number[] = [];
    const corniceEa: number[] = [];
    const corniceEb: number[] = [];
    for (let i = 0; i <= bays; i++) {
      const s = S0 + i * BAY;
      const f = ctx.frame(0, s, 0, 0);
      const hw = f.halfWidth;
      // bank frame: origin on the facade plane at the water, +Z toward the channel, +X along the bank
      const p = ctx.frame(0, s, side * (hw + 0.1), 0);
      const yaw = f.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
      const F = new LFrame(p.x, f.y, p.z, yaw);
      const k = sink(p.x, p.z);
      const L = k.surface('limestone');
      const D = k.surface('darkConcrete');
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
          const pm = new THREE.Matrix4().multiplyMatrices(F.base, xf(xc, 0, -0.23, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
          L.prism(pm, panel, 0.46);
          const dm = new THREE.Matrix4().multiplyMatrices(F.base, xf(xc, 0, -0.52, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
          D.prism(dm, niche, 0.04);
        }
        // second tier: merlon parapet above the cornice
        for (let m = 0; m < 2; m++) L.box(F.m(xc - OPEN / 4 + m * (OPEN / 2), pierH + 1.4, -0.26, OPEN * 0.34, 1.9, 0.52));
        // lion-head spout on every sixth bay (staggered between the banks)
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
      cornicePts.push(cp.x, cp.y, cp.z);
      // a = outward-from-bank direction toward the channel (horizontal, +Z local), b = up
      const zc = new THREE.Vector3(0, 0, 1).transformDirection(F.base);
      corniceEa.push(zc.x, zc.y, zc.z);
      corniceEb.push(0, 1, 0);
    }
    // cornice sweep: T = ea x eb must point along increasing s; ensure by flipping the profile winding when needed
    const n = cornicePts.length / 3;
    const c0 = new THREE.Vector3(cornicePts[0]!, cornicePts[1]!, cornicePts[2]!);
    const c1 = new THREE.Vector3(cornicePts[3]!, cornicePts[4]!, cornicePts[5]!);
    const ea0 = new THREE.Vector3(corniceEa[0]!, corniceEa[1]!, corniceEa[2]!);
    const T = new THREE.Vector3().crossVectors(ea0, new THREE.Vector3(0, 1, 0));
    const forward = T.dot(c1.sub(c0)) >= 0;
    const profile = [-0.55, -0.1, 0.9, -0.1, 0.9, 0.35, 0.5, 0.55, 0.9, 0.9, 0.9, 1.2, -0.55, 1.2];
    const cp = new Float32Array(cornicePts);
    const ea = new Float32Array(corniceEa);
    const eb = new Float32Array(corniceEb);
    if (!forward) {
      // reverse the station order so the sweep direction matches ea x eb
      const rp = new Float32Array(cp.length);
      const re = new Float32Array(ea.length);
      const rb = new Float32Array(eb.length);
      for (let i = 0; i < n; i++) {
        rp.set(cp.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
        re.set(ea.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
        rb.set(eb.subarray((n - 1 - i) * 3, (n - i) * 3), i * 3);
      }
      sweep(lime(cp[0]!, cp[2]!), new THREE.Matrix4(), rp, re, rb, profile);
    } else {
      sweep(lime(cp[0]!, cp[2]!), new THREE.Matrix4(), cp, ea, eb, profile);
    }
  }

  // ───────────── arched aqueduct bridges crossing the sluice overhead ─────────────
  for (const sc of [2752, 2822, 2892, 3034]) crossing(ctx, sc);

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
