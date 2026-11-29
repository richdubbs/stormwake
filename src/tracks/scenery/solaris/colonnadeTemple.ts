/**
 * Temple pieces away from the quays:
 *  - the ruined cella and stoa on the infield island LEFT of the Inner Temple Run (it stands on the plateau the terrain
 *    pass gives the island, found by scanning the ground; on open water it falls back to its own islet): podium with
 *    steps, cella walls, broken pediment over a Corinthian pronaos, statues on plinths, herms, braziers, cypress, olives;
 *  - the right-bank shoals with a ruined tholos, a short colonnade run, cypress and olive groves.
 * Shoals are islets that stop short of every channel (see colonnadeIslets).
 */
import { createTrackSample } from '../../../core/types';
import { type ColState, drum, entablature, placeColumn, standingColumn, stumpColumn } from './colonnadeColumns';
import { cypress, olive, shrub } from './colonnadeFlora';
import { buildIslet, type Islet } from './colonnadeIslets';
import * as THREE from 'three/webgpu';
import { LF, type Shared, TAU, groundAt, lerp, rr, segs, smooth } from './colonnadeKit';
import { amphora, brazier, fire, herm, plinth, rubble, statue } from './colonnadeProps';
import { tilePanel } from './colonnadeTiles';

const P = { x: 0, z: 0 };
const V3 = new THREE.Vector3();

/** Convert islet-local plan coordinates to world and test the plateau (with an inset in metres). */
function onPlateau(isl: Islet, lx: number, lz: number, inset: number): boolean {
  isl.world(lx, lz, P);
  return isl.inside(P.x, P.z, inset);
}

function isletFrame(isl: Islet): LF {
  return new LF(isl.spec.x, isl.top, isl.spec.z, isl.spec.yaw);
}

interface Site {
  x: number;
  z: number;
  yaw: number;
  /** Absolute y of the podium floor. */
  top: number;
  /** Lowest ground around the site (the terrace foundation reaches below it). */
  floor: number;
  /** Plateau test in site-local coordinates (x across, z along). */
  ok: (lx: number, lz: number, inset: number) => boolean;
  islet: Islet | null;
}

/** Find a flat patch of terrain left of the Inner Temple Run (the island plateau) or fall back to an islet. */
function findCliffSite(sh: Shared): Site | null {
  const { ctx } = sh;
  const smpB = ctx.spline.sampleAt(1, 175, 0, createTrackSample());
  const f = ctx.frame(1, 175, 0, 0);
  const hwB = smpB.halfWidth;
  let best: Site | null = null;
  for (let d = hwB + 14; d <= hwB + 120 && !best; d += 3) {
    const cx = f.cx - f.rx * d;
    const cz = f.cz - f.rz * d;
    let lo = 1e9;
    let hi = -1e9;
    for (let ix = -2; ix <= 2; ix++) {
      for (let iz = -2; iz <= 2; iz++) {
        const g = groundAt(ctx, cx + f.rx * ix * 7 + (-f.rz) * iz * 7 * 0 + f.tx * iz * 7, cz + f.rz * ix * 7 + f.tz * iz * 7, -50);
        lo = Math.min(lo, g);
        hi = Math.max(hi, g);
      }
    }
    if (lo > -40 && hi - lo < 13 && lo > smpB.cy + 6) {
      const top = hi + 0.4;
      best = {
        x: cx, z: cz, yaw: f.yaw, top, floor: lo,
        ok: (lx, lz, inset) => Math.abs(lx) < 17 - inset && Math.abs(lz) < 25 - inset, islet: null,
      };
    }
  }
  if (best) return best;
  // open water or steep rock: build the islet fallback beside the Inner Temple Run
  const off = hwB + 31;
  if (groundAt(ctx, f.cx - f.rx * off, f.cz - f.rz * off, -50) > smpB.cy + 8) return null; // buried in rock: no site
  const isl = buildIslet(sh, {
    x: f.cx - f.rx * off, z: f.cz - f.rz * off, yaw: f.yaw, rx: 22, rz: 40, top: smpB.cy + 2.6, water: smpB.cy, seed: 77, margin: 3.0,
    wobble: 0.1, topMat: 'limestone', slopeMat: 'sand', plateau: 0.8,
  });
  if (!isl) return null;
  return { x: isl.spec.x, z: isl.spec.z, yaw: isl.spec.yaw, top: isl.top, floor: isl.top - 2, ok: (lx, lz, inset) => onPlateau(isl, lx, lz, inset), islet: isl };
}

export function buildCliffTemple(sh: Shared): { site: Site | null } {
  const { ctx, out } = sh;
  const site = findCliffSite(sh);
  if (!site) return { site: null };
  const rnd2 = ctx.rng('colonnade:cliffTemple');
  const F = new LF(site.x, site.top, site.z, site.yaw);
  const mar = out.surf('marble');
  const lime = out.surf('limestone');
  const detail = sh.detail;
  sh.occ.add(site.x, site.z, 24);
  // terrace: a retaining podium from the lowest ground up to the floor, with a moulded cornice
  if (!site.islet) {
    const h = site.top - site.floor + 3;
    lime.box(F.m(0, -h / 2, 0, 31, h, 45));
    mar.box(F.m(0, -0.35, 0, 32, 0.7, 46));
    mar.box(F.m(0, -1.0, 0, 33, 0.5, 47));
    // buttress pilasters and string courses dress the retaining wall that the racers see from below
    for (let k = -3; k <= 3; k++) {
      lime.box(F.m(15.9, -h / 2 - 0.5, k * 6.4, 0.9, h - 1.0, 1.5));
      lime.box(F.m(k * 5.2, -h / 2 - 0.5, -22.8, 1.5, h - 1.0, 0.9));
    }
    for (const f of [0.35, 0.7]) {
      mar.box(F.m(0, -h * f, 0, 32.4, 0.35, 46.4));
    }
    tilePanel(out, { x: site.x, z: site.z, yaw: site.yaw, w: 28, l: 42, tile: 3.5, pattern: 'flags', mats: ['marble', 'limestone', 'mosaic'], y: () => site.top + 0.03, water: site.top - 30, seed: 5 });
  }
  const Ft = F.child(0, 0.0, 0, -Math.PI / 2); // local -Z of the building = +x of the site = toward the channel
  const podW = 12.5;
  const podL = 19;
  for (let i = 0; i < 4; i++) {
    const k = 4 - i;
    const h = 0.38 * (4 - i + 1);
    mar.box(Ft.m(0, h / 2 - 0.2, 0, podW + 1.6 * k, h + 0.4, podL + 0.8 * k));
  }
  const yB = 0.38 * 5 - 0.2;
  const wallT = 0.95;
  const cellaL = podL - 3;
  for (const s of [-1, 1]) {
    const n = 8;
    for (let k = 0; k < n; k++) {
      const z = lerp(-cellaL / 2 + 3, cellaL / 2, (k + 0.5) / n);
      const hgt = k > n - 3 ? 7.4 : 1.2 + 5.6 * smooth(0.0, 1.0, rnd2()) * (k < 2 ? 0.5 : 1);
      lime.box(Ft.m(s * (podW / 2 - 1.1), yB + hgt / 2, z, wallT, hgt, (cellaL - 3) / n - 0.1));
      if (hgt > 3) mar.box(Ft.m(s * (podW / 2 - 1.1), yB + hgt + 0.18, z, wallT + 0.3, 0.36, (cellaL - 3) / n - 0.18));
    }
  }
  lime.box(Ft.m(0, yB + 3.7, cellaL / 2, podW - 1.2, 7.4, wallT));
  // pronaos: four Corinthian columns (one snapped), architrave and the broken pediment
  const frontZ = -podL / 2 + 1.6;
  const Rc = 0.95;
  const Hc = 9.4;
  [-4.2, -1.4, 1.4, 4.2].forEach((x, i) => {
    const Fc = Ft.child(x, yB, frontZ, 0);
    if (i !== 2) standingColumn(out, Fc, { R: Rc, H: Hc, seed: 910 + i }, detail);
    else stumpColumn(out, Fc, { R: Rc, H: Hc, seed: 913 }, Hc * 0.62, detail);
  });
  entablature(out, Ft.child(-2.8, yB + Hc, frontZ, 0), 5.4, 0.78, detail);
  const pw = 11;
  const py = yB + Hc + 2.6;
  mar.prism(Ft.m(0, py, frontZ), [-pw / 2, 0, pw / 2, 0, pw * 0.5 - 1.2, 0.8, pw * 0.2, 2.0, pw * 0.1, 1.5, -pw * 0.05, 2.5, -pw * 0.3, 2.9, -pw * 0.5, 0.2], 1.0);
  mar.prism(Ft.m(0, py - 0.2, frontZ - 0.1), [-pw / 2 - 0.3, 0, -pw * 0.05, 2.7, -pw * 0.05, 3.2, -pw / 2 - 0.3, 0.6], 1.3);
  for (let k = 0; k < 3; k++) {
    entablature(out, Ft.child(rr(rnd2, -3, 3), yB, rr(rnd2, -podL / 2 - 4, -podL / 2 - 2), rnd2() * 0.4 - 0.2), rr(rnd2, 3, 4.5), 0.7, detail);
  }
  tilePanel(out, {
    x: site.x, z: site.z, yaw: site.yaw - Math.PI / 2, w: podW - 4, l: cellaL - 3, tile: 1.6, pattern: 'checker',
    mats: ['mosaic', 'marble', 'terracotta'], y: () => site.top + yB + 0.03, water: site.top - 30,
  });
  mar.box(Ft.m(0, yB + 0.6, 1.5, 2.2, 1.2, 1.2));
  // stoa: roofless colonnade run north of the cella facing the channel, ragged rear wall
  if (!sh.lite) {
  const stoaStates: ColState[] = ['full', 'broken', 'stump', 'full', 'broken'];
  for (let i = 0; i < 5; i++) {
    const lz = -22 + i * 4.4;
    if (!site.ok(6.5, lz, 1.2)) continue;
    const st = stoaStates[i]!;
    const Fc = F.child(6.5, 0, lz);
    if (st === 'full') standingColumn(out, Fc, { R: 0.62, H: 6.2, seed: 940 + i, full: i % 2 === 0 }, detail);
    else stumpColumn(out, Fc, { R: 0.62, H: 6.2, seed: 940 + i }, 6.2 * (st === 'stump' ? 0.25 : 0.62), detail);
  }
  for (let k = 0; k < 5; k++) {
    const lz = -24 + k * 4.1;
    if (!site.ok(1.5, lz, 0.8)) continue;
    const hgt = 1.5 + 4.2 * smooth(0, 1, rnd2());
    lime.box(F.m(1.5, hgt / 2, lz, 1.0, hgt, 2.8));
  }
  }
  // statues on plinths, herms, braziers
  const spots: Array<[number, number, 'robed' | 'warrior' | 'victory' | 'broken', number]> = [
    [13.8, -8, 'robed', 4.2], [13.8, 8, 'warrior', 4.4], [14.8, 0, 'victory', 5.0],
  ];
  spots.forEach(([lx, lz, kind, h]) => {
    if (!site.ok(lx, lz, 0.8)) return;
    const Fp = F.child(lx, 0, lz, Math.PI / 2);
    plinth(out, Fp, 1.7, 1.6);
    statue(out, Fp.child(0, 1.6, 0), h, kind, rnd2, detail);
  });
  [[-6, 14], [13, 15]].forEach(([lx, lz], i) => {
    if (!site.ok(lx!, lz!, 0.8)) return;
    herm(out, F.child(lx!, 0, lz!, i * 1.9), 2.4 + (i % 2) * 0.4, detail);
  });
  [[13.5, -12.5], [13.5, 12.5]].forEach(([lx, lz], i) => {
    if (!site.ok(lx!, lz!, 0.6)) return;
    brazier(out, F.child(lx!, 0, lz!), { scale: 1.1, glow: 4.2 }, detail);
    F.point(lx!, 0, lz!, V3);
    fire(sh, V3.x, site.top + 1.2, V3.z, 1.15, i === 0, 3 + i);
  });
  for (let k = 0; k < 4; k++) {
    const lx = rr(rnd2, -14, 15);
    const lz = rr(rnd2, -22, 22);
    if (!site.ok(lx, lz, 1.0) || (Math.abs(lx) < 8.5 && Math.abs(lz) < 12)) continue;
    const Fv = F.child(lx, -0.1, lz, rnd2() * TAU);
    if (k % 3 === 0) cypress(out, Fv, rr(rnd2, 10, 16), rnd2, detail);
    else if (k % 3 === 1) olive(out, Fv, rr(rnd2, 0.9, 1.3), rnd2, detail, 700 + k);
    else shrub(out, Fv, 1.8, rnd2, 800 + k);
  }
  const nDr = Math.round(2 * sh.density);
  for (let k = 0; k < nDr; k++) {
    const lx = rr(rnd2, -14, 15);
    const lz = rr(rnd2, -22, 22);
    if (!site.ok(lx, lz, 1.5) || (Math.abs(lx) < 8.5 && Math.abs(lz) < 12)) continue;
    drum(out, F.child(lx, rr(rnd2, 0.1, 0.4), lz, rnd2() * TAU, (rnd2() - 0.5) * 0.3, rnd2() < 0.6 ? Math.PI / 2 : 0), rr(rnd2, 0.8, 1.3), rr(rnd2, 1.0, 1.8), 600 + k, detail);
    rubble(out, F.child(lx + 2, 0, lz + 1.5), rnd2, 2, Math.round(5 * sh.density) + 2, 'marble');
  }
  return { site };
}

// ───────────────────────────── right bank: tholos, colonnade run and groves ─────────────────────────────

export function buildRightShore(sh: Shared): void {
  const { ctx, out } = sh;
  const sites: Array<{ s: number; off: number; rx: number; rz: number; tholos: boolean; seed: number; run: boolean }> = [
    { s: 548, off: 24, rx: 12, rz: 19, tholos: false, seed: 11, run: true },
    { s: 668, off: 27, rx: 16, rz: 20, tholos: true, seed: 12, run: false },
    { s: 790, off: 22, rx: 9, rz: 13, tholos: false, seed: 13, run: false },
  ];
  for (const site of sites) {
    if (sh.lite && site.seed === 13) continue;
    const smp = ctx.spline.sampleAt(0, site.s, 0, createTrackSample());
    const f = ctx.frame(0, site.s, 0, 0);
    const hw = smp.halfWidth;
    const x = f.cx + f.rx * (hw + site.off);
    const z = f.cz + f.rz * (hw + site.off);
    const edge = smp.cy + hw * smp.bankTan;
    const top = Math.max(edge, smp.cy) + 1.3;
    const isl = buildIslet(sh, {
      x, z, yaw: f.yaw, rx: site.rx, rz: site.rz, top, water: smp.cy, seed: site.seed, margin: 2.0, wobble: 0.16,
      topMat: 'limestone', slopeMat: 'sand', plateau: 0.78, res: 0.7, small: true,
    });
    if (!isl) continue;
    sh.occ.add(x, z, Math.max(site.rx, site.rz) * 0.7);
    const F = isletFrame(isl);
    const r = ctx.rng(`colonnade:shore:${site.seed}`);
    if (site.tholos) {
      // circular stylobate, ring of columns (some standing, some snapped), conical roof fragment
      const mar = out.surf('marble');
      const rr0 = 6.2;
      mar.cyl(F.m(0, -0.3, 0), rr0 + 1.6, rr0 + 1.6, 0.6, segs(24, sh.detail, 12), 'both');
      mar.cyl(F.m(0, 0.2, 0), rr0 + 1.0, rr0 + 1.0, 0.5, segs(24, sh.detail, 12), 'both');
      mar.cyl(F.m(0, 0.6, 0), rr0 + 0.5, rr0 + 0.5, 0.35, segs(24, sh.detail, 12), 'both');
      const nCol = 6;
      for (let i = 0; i < nCol; i++) {
        const a = (i / nCol) * TAU;
        const lx = Math.cos(a) * rr0;
        const lz = Math.sin(a) * rr0;
        const st: ColState = i === 0 ? 'full' : i === 3 ? 'full' : i % 3 === 1 ? 'broken' : i === 5 ? 'fallen' : 'stump';
        if (!onPlateau(isl, lx, lz, 0.8)) continue;
        placeColumn(sh, F, lx, lz, 0.9, st, 0.95, 8.4, r, 600 + i, a + Math.PI / 2, (px, pz) => onPlateau(isl, px, pz, 1.2));
      }
      tilePanel(out, {
        x, z, yaw: f.yaw, w: 10, l: 10, tile: 1.5, pattern: 'medallion', mats: ['mosaic', 'marble', 'terracotta'], y: () => top + 0.98, water: smp.cy,
      });
      brazier(out, F.child(0, 0.9, 0), { scale: 1.2, glow: 4.2 }, sh.detail);
      fire(sh, x, top + 0.9 + 1.3, z, 1.2, true, 9);
      // fallen conical roof tile ring
      const lime = out.surf('limestone');
      lime.cyl(F.m(rr0 + 3.5, 0.2, -2.5, 1, 1, 1, 0.4, 0.0, 0.5), 2.2, 0.35, 3.0, 10, 'both');
    } else if (site.run) {
      // a short colonnade run: three columns, an architrave over two of them, a herm and an amphora pile
      for (let i = 0; i < 3; i++) {
        const lx = lerp(-site.rx * 0.5, site.rx * 0.5, i / 2) * 0.9;
        const lz = -site.rz * 0.25;
        if (!onPlateau(isl, lx, lz, 1.2)) continue;
        const st: ColState = i === 1 ? 'full' : i === 0 ? 'full' : 'fallen';
        placeColumn(sh, F, lx, lz, 0.0, st, 1.2, 10.5, r, 650 + i, 0.4, (px, pz) => onPlateau(isl, px, pz, 1.2));
      }
      if (onPlateau(isl, 0, -site.rz * 0.25, 1.2)) {
        const a0 = lerp(-site.rx * 0.5, site.rx * 0.5, 0) * 0.9;
        const a1 = lerp(-site.rx * 0.5, site.rx * 0.5, 0.5) * 0.9;
        entablature(out, F.child((a0 + a1) / 2, 10.9, -site.rz * 0.25, 0), Math.abs(a1 - a0) - 0.3, 0.8, sh.detail);
      }
    }
    // groves and scatter
    const nTree = Math.round(2 * sh.density) + 2;
    for (let k = 0; k < nTree; k++) {
      if (!isl.point(r, 1.6, P)) continue;
      if (!sh.occ.free(P.x, P.z, -3)) { /* allow near */ }
      const Fv = new LF(P.x, top - 0.2, P.z, r() * TAU);
      if (k % 2 === 0) cypress(out, Fv, rr(r, 9, 15), r, sh.detail);
      else olive(out, Fv, rr(r, 0.9, 1.4), r, sh.detail, site.seed * 10 + k);
    }
    for (let k = 0; k < 2; k++) {
      if (!isl.point(r, 1.2, P)) continue;
      const Fv = new LF(P.x, top, P.z, r() * TAU);
      if (k % 2 === 0) shrub(out, Fv, 1.6, r, 300 + k);
      else rubble(out, Fv, r, 2.5, Math.round(5 * sh.density) + 2, 'marble');
    }
    for (let k = 0; k < 1; k++) {
      if (!isl.point(r, 1.5, P)) continue;
      const Fa = new LF(P.x, top, P.z, r() * TAU);
      for (let a = 0; a < 3; a++) amphora(out, Fa.child(a * 0.5, 0.2, (a % 2) * 0.4, r() * 3, Math.PI / 2 * (a % 2), 0), sh.detail);
    }
  }
}
