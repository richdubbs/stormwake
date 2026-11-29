/**
 * Props of the harbor yard: ship hulls on stocks with scaffolding, arcaded warehouses, amphora/crate stacks, the cliff-rim
 * lighthouse and a stone-rimmed dry-dock basin. All are drawn into static kit builders through a small material set.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { LFrame, TAU, clamp, hash, lerp, strut } from './harborGeo';

export interface YardBuilders {
  timber: GeoBuilder;
  bronze: GeoBuilder;
  brass: GeoBuilder;
  rust: GeoBuilder;
  lime: GeoBuilder;
  plaster: GeoBuilder;
  terra: GeoBuilder;
  dark: GeoBuilder;
  rope: GeoBuilder;
  glow: GeoBuilder;
}

const AMPHORA = [0.01, 0, 0.42, 0.34, 0.46, 0.7, 0.3, 1.2, 0.2, 1.5, 0.3, 1.66, 0.01, 1.66];

/** Hull on keel blocks. Bow toward local -Z. `planked` 0..1 of the length (from the stern) carries planking; the rest is bare ribs. */
export function shipOnStocks(
  b: YardBuilders, F: LFrame, L: number, B: number, H: number, planked: number, seed: number, detail: number,
): void {
  const nSt = Math.max(7, Math.round(10 * detail));
  const nSec = 4; // points per half section
  const keelUp = 1.15; // keel height above the blocks' foot
  const hb = (t: number): number => (B / 2) * (0.16 + 0.84 * Math.pow(Math.sin(Math.PI * (0.035 + 0.93 * t)), 0.72));
  const ky = (t: number): number => keelUp + H * (0.9 * Math.pow(1 - t, 3.1) + 0.32 * Math.pow(t, 3.5));
  const heightAt = (t: number): number => H * (0.95 + 0.25 * (1 - t) * (1 - t) + 0.12 * t);
  const sec = (t: number, k: number): { x: number; y: number } => {
    // k in [0, 1]: 0 = keel, 1 = gunwale; U-shaped section
    const w = hb(t);
    const ph = (k * Math.PI) / 2;
    return { x: w * Math.sin(ph) * (0.35 + 0.65 * Math.pow(Math.sin(ph), 0.55)), y: ky(t) + heightAt(t) * (1 - Math.cos(ph)) };
  };
  const stationZ = (i: number): number => -L / 2 + (L * i) / (nSt - 1);
  // keel beam + stem + stern post
  b.timber.box(F.m(0, keelUp - 0.15, 0, 0.55, 0.5, L * 0.93));
  strut(b.timber, F.base, 0, ky(0) - 0.2, -L / 2 + 0.3, 0, ky(0) + heightAt(0) + 0.6, -L / 2 - 0.5, 0.5);
  strut(b.timber, F.base, 0, ky(1) - 0.1, L / 2 - 0.3, 0, ky(1) + heightAt(1) + 1.6, L / 2 + 0.2, 0.5);
  // ribs (frames) as strut chains; the planked part is a lofted skin
  const plankFrom = Math.floor((1 - planked) * (nSt - 1));
  for (let i = 0; i < nSt; i += 1) {
    const t = i / (nSt - 1);
    let px = 0;
    let py = 0;
    let first = true;
    for (const sgn of [-1, 1]) {
      first = true;
      for (let k = 0; k <= nSec; k++) {
        const p = sec(t, k / nSec);
        const x = sgn * p.x;
        if (!first && (i < plankFrom || i % 3 === 0)) strut(b.timber, F.base, px, py, stationZ(i), x, p.y, stationZ(i), 0.24);
        px = x; py = p.y; first = false;
      }
    }
    if (i >= plankFrom - 1 && i % 3 === 0) {
      // deck beam across the gunwale
      const g = sec(t, 1);
      strut(b.timber, F.base, -g.x, g.y, stationZ(i), g.x, g.y, stationZ(i), 0.3);
    }
  }
  if (planked > 0) {
    const rows = nSt - plankFrom;
    const cols = nSec * 2 + 1;
    const pts = new Float32Array(rows * cols * 3);
    for (let r = 0; r < rows; r++) {
      const i = plankFrom + r;
      const t = i / (nSt - 1);
      for (let c = 0; c < cols; c++) {
        const k = Math.abs(c - nSec) / nSec;
        const p = sec(t, k);
        const o = (r * cols + c) * 3;
        pts[o] = (c < nSec ? -1 : 1) * p.x;
        pts[o + 1] = p.y;
        pts[o + 2] = stationZ(i);
      }
    }
    b.timber.grid(rows, cols, pts, {}, F.base);
    // gunwale caps and strakes (dark lines)
    for (const sgn of [-1, 1]) {
      for (let r = 0; r < rows - 1; r++) {
        const i0 = plankFrom + r;
        const g0 = sec(i0 / (nSt - 1), 1);
        const g1 = sec((i0 + 1) / (nSt - 1), 1);
        strut(b.rust, F.base, sgn * g0.x, g0.y + 0.1, stationZ(i0), sgn * g1.x, g1.y + 0.1, stationZ(i0 + 1), 0.28);
        const a = sec(i0 / (nSt - 1), 0.62);
        const c = sec((i0 + 1) / (nSt - 1), 0.62);
        strut(b.dark, F.base, sgn * a.x * 1.012, a.y, stationZ(i0), sgn * c.x * 1.012, c.y, stationZ(i0 + 1), 0.12);
      }
    }
  }
  // bronze stem cap and stern ornament
  b.bronze.sphere(F.m(0, ky(0) + heightAt(0) + 0.6, -L / 2 - 0.5, 0.45, 0.6, 0.45), 6, 4);
  b.bronze.box(F.m(0, ky(1) + heightAt(1) + 1.9, L / 2 + 0.2, 0.7, 0.4, 0.7));
  // keel blocks and rakish shores
  const nB = Math.max(5, Math.round(L / 3.4));
  for (let i = 0; i < nB; i++) {
    const z = -L / 2 + 1.5 + (i * (L - 3)) / (nB - 1);
    b.timber.box(F.m(0, 0.5, z, 1.5, 1.0, 1.1));
    b.rust.box(F.m(0, 1.02, z, 1.6, 0.1, 1.2));
  }
  for (let i = 1; i < nB - 1; i += 1) {
    const t = i / (nB - 1);
    const z = -L / 2 + 1.5 + (i * (L - 3)) / (nB - 1);
    const g = sec(t, 0.55);
    for (const sgn of [-1, 1]) strut(b.timber, F.base, sgn * (g.x + 3.0), 0.1, z, sgn * g.x * 0.96, g.y, z, 0.3);
  }
  // scaffold along one side: poles, two ledgers, plank platform, braces and a ladder
  const bays = Math.max(3, Math.round(L / 5.5));
  const side = hash(seed, 3) < 0.5 ? -1 : 1;
  const mid = sec(0.5, 1);
  const sx = side * (mid.x + 1.6);
  const top = mid.y + 2.2;
  for (let i = 0; i <= bays; i++) {
    const z = -L / 2 + 2.0 + (i * (L - 4)) / bays;
    b.timber.box(F.m(sx, top / 2, z, 0.2, top, 0.2));
    b.timber.box(F.m(sx - side * 1.2, top / 2 - 0.3, z, 0.2, top - 0.6, 0.2));
    strut(b.timber, F.base, sx, 0.1, z, sx - side * 1.2, top * 0.62, z, 0.13);
  }
  for (const y of [top * 0.4, top * 0.82]) {
    b.timber.box(F.m(sx, y, 0, 0.17, 0.17, L - 3.5));
    b.timber.box(F.m(sx - side * 1.2, y - 0.3, 0, 0.17, 0.17, L - 3.5));
  }
  b.timber.box(F.m(sx - side * 0.6, top * 0.82 + 0.1, 0, 1.5, 0.12, L - 3.5));
  for (let i = 0; i < bays; i++) {
    const z0 = -L / 2 + 2.0 + (i * (L - 4)) / bays;
    const z1 = -L / 2 + 2.0 + ((i + 1) * (L - 4)) / bays;
    strut(b.timber, F.base, sx, top * 0.4, i % 2 ? z1 : z0, sx, top * 0.82, i % 2 ? z0 : z1, 0.12);
  }
  void lerp; void clamp; void TAU;
}

/** Arcaded storehouse: plastered hall, five arched openings on the long side facing -X, gabled terracotta roof. */
export function warehouse(b: YardBuilders, F: LFrame, L: number, W: number, H: number, seed: number): void {
  const hw = W / 2;
  b.lime.box(F.m(0, 0.35, 0, W + 0.8, 0.7, L + 0.8)); // plinth
  b.plaster.box(F.m(0, 0.7 + H / 2, 0, W, H, L));
  // arched openings on the channel-facing wall (x = -hw): dark prism niches with a limestone frame
  const n = Math.max(3, Math.round(L / 4.6));
  const bw = L / n;
  const ow = bw * 0.56;
  const oh = H * 0.7;
  const profile: number[] = [];
  profile.push(-ow / 2, 0);
  profile.push(ow / 2, 0);
  const arcN = 5;
  for (let k = 0; k <= arcN; k++) {
    const a = (k / arcN) * Math.PI;
    profile.push(Math.cos(a) * (ow / 2), oh - ow / 2 + Math.sin(a) * (ow / 2));
  }
  for (let i = 0; i < n; i++) {
    const z = -L / 2 + (i + 0.5) * bw;
    const pm = new THREE.Matrix4().multiplyMatrices(F.base, xf(-hw - 0.03, 0.7, z, 1, 1, 1, Math.PI / 2, 0, 0, new THREE.Matrix4()));
    b.dark.prism(pm, profile, 0.12);
    b.lime.box(F.m(-hw - 0.1, 0.7 + oh + 0.55, z, 0.3, 0.3, ow + 0.9));
    b.lime.box(F.m(-hw - 0.08, 0.7 + (oh - ow / 2) / 2, z - ow / 2 - 0.22, 0.28, oh - ow / 2, 0.36));
    b.lime.box(F.m(-hw - 0.08, 0.7 + (oh - ow / 2) / 2, z + ow / 2 + 0.22, 0.28, oh - ow / 2, 0.36));
    if (i % 2 === 0) b.timber.box(F.m(-hw - 0.06, 0.7 + 1.3, z, 0.1, 2.5, ow * 0.9)); // open timber doors
  }
  // gabled roof (prism along the length) with ridge cap and eaves
  const rise = W * 0.3;
  const roof = [-hw - 0.9, 0, hw + 0.9, 0, 0, rise];
  const rm = new THREE.Matrix4().multiplyMatrices(F.base, xf(0, 0.7 + H, 0, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
  const rz = new THREE.Matrix4().multiplyMatrices(rm, xf(0, 0, 0, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
  b.terra.prism(rz, roof, L + 1.6);
  b.rust.box(F.m(0, 0.7 + H + rise + 0.05, 0, 0.5, 0.3, L + 1.7));
  // gable end pediment details: beam ends
  for (let i = 0; i < 5; i++) b.timber.box(F.m(-hw - 0.9 + (i * (2 * hw + 1.8)) / 4, 0.7 + H + 0.1, L / 2 + 0.85, 0.3, 0.3, 0.5 + hash(i, seed) * 0.2));
}

/** Stack of amphorae in a rope-lashed rack and a few crates (one of the harbor's quay props). */
export function cargoPile(b: YardBuilders, F: LFrame, seed: number, density: number): void {
  const nA = Math.max(3, Math.round(7 * density));
  for (let i = 0; i < nA; i++) {
    const gx = (i % 4) * 0.95 - 1.4;
    const gz = Math.floor(i / 4) * 0.95;
    const tilt = (hash(i, seed) - 0.5) * 0.06;
    b.terra.lathe(F.m(gx, 0, gz, 1, 1, 1, hash(i, seed + 3) * 3, tilt, tilt), AMPHORA, 5);
  }
  b.rope.torus(F.m(0, 0.9, 0.9, 1, 1, 1), 1.7, 0.06, 12, 3);
  const nc = 2 + (hash(seed, 9) < 0.5 ? 1 : 0);
  for (let i = 0; i < nc; i++) {
    b.timber.box(F.m(3.0 + i * 1.65, 0.75, 0.4 + (i % 2) * 0.5, 1.5, 1.5, 1.5, hash(i, seed) * 0.4));
    b.rust.box(F.m(3.0 + i * 1.65, 0.75, 0.4 + (i % 2) * 0.5, 1.58, 0.14, 1.58, hash(i, seed) * 0.4));
  }
}

/** Cliff-rim lighthouse: battered limestone tower, brass gallery, glowing lantern, bronze dome. Returns the lantern position. */
export function lighthouse(b: YardBuilders, F: LFrame, H: number, detail: number): THREE.Vector3 {
  const seg = Math.max(10, Math.round(16 * detail));
  const r0 = 4.6;
  const r1 = 2.6;
  const y1 = H * 0.8;
  b.lime.box(F.m(0, 0.9, 0, r0 * 2.7, 1.8, r0 * 2.7));
  b.lime.box(F.m(0, 2.0, 0, r0 * 2.2, 0.6, r0 * 2.2));
  const prof: number[] = [0.01, 1.8];
  const nb = 5;
  for (let k = 0; k <= nb; k++) {
    const t = k / nb;
    const y = 2.2 + t * (y1 - 2.2);
    const r = lerp(r0, r1, Math.pow(t, 0.85));
    prof.push(r, y);
    if (k < nb) prof.push(r * 1.07, y + (y1 - 2.2) / nb - 0.5, r * 1.07, y + (y1 - 2.2) / nb - 0.2);
  }
  prof.push(r1 * 1.0, y1, 0.01, y1);
  b.lime.lathe(F.m(0, 0, 0), prof, seg);
  for (let k = 1; k <= nb; k++) {
    const t = k / (nb + 1);
    b.bronze.cyl(F.m(0, 2.2 + t * (y1 - 2.2) - 0.15, 0), lerp(r0, r1, t) * 1.1, lerp(r0, r1, t) * 1.1, 0.3, seg, 'none');
  }
  // dark window slits spiralling up
  for (let k = 0; k < 6; k++) {
    const a = k * 1.9;
    const t = (k + 0.7) / 6.5;
    const r = lerp(r0, r1, Math.pow(t, 0.85));
    b.dark.box(F.m(Math.cos(a) * r, 2.6 + t * (y1 - 3.8), Math.sin(a) * r, 0.18, 1.2, 0.5, -a));
  }
  // gallery, balustrade, lantern room (glowing), dome and finial
  b.brass.cyl(F.m(0, y1, 0), r1 * 1.75, r1 * 1.6, 0.5, seg, 'both');
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * TAU;
    b.brass.box(F.m(Math.cos(a) * r1 * 1.7, y1 + 0.95, Math.sin(a) * r1 * 1.7, 0.14, 0.9, 0.14));
  }
  b.brass.cyl(F.m(0, y1 + 1.4, 0), r1 * 1.72, r1 * 1.72, 0.12, seg, 'none');
  b.glow.cyl(F.m(0, y1 + 0.5, 0), r1 * 0.95, r1 * 0.95, 2.6, 10, 'both');
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    b.bronze.box(F.m(Math.cos(a) * r1 * 0.98, y1 + 1.8, Math.sin(a) * r1 * 0.98, 0.16, 2.8, 0.16));
  }
  b.bronze.cyl(F.m(0, y1 + 3.0, 0), r1 * 1.15, r1 * 1.15, 0.3, seg, 'both');
  b.bronze.lathe(F.m(0, y1 + 3.3, 0), [0.01, 1.7, r1 * 0.35, 1.55, r1 * 0.9, 1.0, r1 * 1.1, 0.25, r1 * 1.15, 0.0], seg);
  b.brass.cyl(F.m(0, y1 + 5.0, 0), 0.18, 0.05, 1.2, 6, 'both');
  b.brass.sphere(F.m(0, y1 + 5.0, 0, 0.35), 6, 4);
  return new THREE.Vector3(0, y1 + 1.8, 0).applyMatrix4(F.base);
}

/** Dry-dock basin: stone coping walls around a pit floor with a hull on blocks. */
export function dryDock(b: YardBuilders, F: LFrame, L: number, W: number, rim: number, seed: number, detail: number): void {
  const t = 1.4;
  for (const sgn of [-1, 1]) {
    b.lime.box(F.m(sgn * (W / 2 + t / 2), rim / 2, 0, t, rim, L + 2 * t));
    b.lime.box(F.m(sgn * (W / 2 + t / 2), rim + 0.2, 0, t + 0.6, 0.4, L + 2 * t + 0.6)); // coping
    // steps down into the dock on both long sides
    for (let k = 0; k < 4; k++) b.lime.box(F.m(sgn * (W / 2 - 0.5 - k * 0.05), rim - 0.5 - k * 0.5, L / 2 - 3 - k * 0.7, 1.4, 0.4, 0.8));
  }
  b.lime.box(F.m(0, rim / 2, L / 2 + t / 2, W + 2 * t, rim, t));
  b.lime.box(F.m(0, rim + 0.2, L / 2 + t / 2, W + 2 * t + 0.6, 0.4, t + 0.6));
  // caisson gate at the channel-facing end (-Z): timber leaves with bronze straps and a winch capstan
  b.timber.box(F.m(0, rim * 0.55, -L / 2 - t / 2, W + 0.4, rim * 1.1, 0.9));
  for (let k = 0; k < 4; k++) b.bronze.box(F.m(-W / 2 + (k + 0.5) * (W / 4), rim * 0.55, -L / 2 - t / 2 - 0.5, 0.35, rim * 1.1, 0.12));
  b.bronze.cyl(F.m(W / 2 + 1.5, rim + 0.4, -L / 2 - 1), 0.5, 0.45, 1.5, 8, 'both');
  void seed; void detail;
  // pit floor
  b.dark.box(F.m(0, 0.05, 0, W, 0.1, L));
}

/** Stack of colonnaded storage arches ("stoa") used along the yard edge: pillars + architrave + low roof. */
export function stoa(b: YardBuilders, F: LFrame, L: number, W: number, H: number): void {
  const n = Math.max(3, Math.round(L / 3.4));
  const step = L / n;
  for (let i = 0; i <= n; i++) {
    const z = -L / 2 + i * step;
    b.lime.cyl(F.m(-W / 2, 0, z), 0.5, 0.42, H, 8, 'top');
    b.lime.box(F.m(-W / 2, H + 0.2, z, 1.1, 0.4, 1.1));
  }
  b.lime.box(F.m(-W / 2, H + 0.7, 0, 0.8, 0.5, L + 1.2));
  b.plaster.box(F.m(W / 2, H / 2, 0, 0.6, H, L));
  b.terra.box(F.m(0, H + 1.05, 0, W + 1.2, 0.4, L + 1.4, 0, 0, 0.1));
  b.timber.box(F.m(0, H + 0.7, 0, W, 0.3, L));
}
