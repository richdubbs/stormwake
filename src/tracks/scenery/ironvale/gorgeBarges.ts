/**
 * Listing FUEL BARGES (spec sector 3): hulls rolled 8-15 degrees, rows of domed fuel tanks with hazard bands, manifold
 * pipework, pump house, railings, hazard-striped gunwales, a tarp over the forward hatch, tyre fenders and lashing chains.
 *
 * They are visual-only (the layout's two collidable barges stay where they are), so none of them touches the water lane:
 * each is hauled out onto a concrete SERVICE SHELF cantilevered from the retaining wall, with its slab at least
 * BARGE_SHELF_CLEARANCE metres above the surface (boats pass beneath it) and only small corbels below that height, all
 * buried in or hugging the wall (<= BARGE_MAX_INTRUSION m past the channel edge at water level).
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { xf } from '../kit/GeoBuilder';
import { KitSink, LFrame } from '../dynamic/propGeo';
import { type Canyon, member, newWallSample, pipeBetween, sagLine, tubePath, zoneX, ZONE_Z } from './gorgeCommon';

/** Lowest slab top of a service shelf above the local edge water (m); each site picks 8.5-13 m so the rock face hugs the channel edge. */
const SHELF_H_MIN = 8.5;
/** Nothing of a barge or its shelf may hang lower than this above the water except wall-hugging corbels. */
export const BARGE_SHELF_CLEARANCE = 6;
/** Maximum metres anything below BARGE_SHELF_CLEARANCE may reach past the channel edge into the water lane. */
export const BARGE_MAX_INTRUSION = 1.5;

export interface BargeHandles {
  barges: ReadonlyArray<{
    s: number; side: -1 | 1; x: number; z: number; yaw: number; listDeg: number; halfBeam: number; length: number;
    /** Lowest point of the hull and of the whole shelf assembly above the local water (m). */
    hullMinAbove: number; lowestAbove: number;
    /** Largest reach (m) past the channel edge of any part lower than BARGE_SHELF_CLEARANCE above the water. */
    lowIntrusion: number;
    /** World position of the hull centre and the shelf slab top above the water. */
    shelfAbove: number;
  }>;
}

const HALF_BEAM = 4.0;
const LEN = 24;
const SLAB_D = 10.8; // shelf depth beyond the (recessed) wall point
const EMBED = 4.0; // slab buried in the rock behind the wall point

function buildBarge(ctx: BuildContext, canyon: Canyon, s: number, side: -1 | 1, SHELF_H: number, rnd: () => number): BargeHandles['barges'][number] | null {
  // ── shelf frame: leveled wall frame at the slab-top height, origin at the MOST recessed wall point along the shelf ──
  const c = canyon.centre(s);
  const waterEdge = ctx.frame(0, s, side * c.halfWidth, 0).y;
  const wf = new LFrame();
  const smp = newWallSample();
  if (!canyon.wallFrame(s, side, waterEdge + SHELF_H, wf, smp)) return null;
  let uMax = smp.u;
  for (const ds of [-14, -7, 7, 14]) {
    const u = canyon.wallU(s + ds, side, waterEdge + SHELF_H);
    if (!Number.isNaN(u)) uMax = Math.max(uMax, u);
  }
  const SF = new LFrame();
  SF.base.copy(wf.base).multiply(new THREE.Matrix4().makeRotationX(Math.atan(smp.lean))).multiply(new THREE.Matrix4().makeTranslation(0, 0, -(uMax - smp.u)));
  const shelfPos = new THREE.Vector3().setFromMatrixPosition(SF.base);
  const tangent = new THREE.Vector3().setFromMatrixColumn(SF.base, 0); // horizontal, along the wall
  const listDeg = 8 + rnd() * 7;
  const bowBack = rnd() < 0.5;
  // hull long axis along the wall: local -Z (bow) = +/- tangent
  const yaw = Math.atan2(-(bowBack ? -tangent.x : tangent.x), -(bowBack ? -tangent.z : tangent.z)) + (rnd() - 0.5) * 0.05;
  // list away from the wall? no: the high side rests toward the wall, so roll toward the wall side
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const wallSign = rightX * -smp.nx + rightZ * -smp.nz > 0 ? 1 : -1; // +1: hull local +X points at the wall
  const listRad = wallSign * ((listDeg * Math.PI) / 180);
  const hb0 = HALF_BEAM;
  const lowestLocal = Math.min(-2.3 * Math.cos(listRad) - Math.abs(Math.sin(listRad)) * hb0 * 0.66, -0.5 * Math.cos(listRad) - Math.abs(Math.sin(listRad)) * hb0);
  const centre = SF.point(0, -lowestLocal + 0.05, SLAB_D * 0.5 + 0.2, new THREE.Vector3());
  const f = { x: centre.x, z: centre.z };
  const F = new LFrame(centre.x, centre.y, centre.z, yaw, 0, listRad);
  const sink = new KitSink(ctx.kit, zoneX(f.x), ZONE_Z);
  const steel = sink.surface('rustSteel');
  const paint = sink.surface('paintedSteel');
  const dark = sink.surface('darkConcrete');
  // darkConcrete reads pure black under the storm lighting of the full stack: broad surfaces use lighter kinds
  const conc = sink.surface('concrete');
  const hazard = sink.surface('hazard');
  const carbon = dark;
  const detail = ctx.q.detail;
  const seg = Math.max(7, Math.round(10 * detail));
  const hb = HALF_BEAM;
  const deckY = 1.9;

  // ── the service shelf: slab, rim beam, parapet, transverse ribs, wall corbels, tie rods, cradle blocks ──
  {
    const SL = LEN + 4.5;
    const SB = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): THREE.Matrix4 => SF.m(lx, ly, lz, sx, sy, sz);
    conc.box(SB(0, -0.7, (SLAB_D - EMBED) / 2, SL, 1.4, SLAB_D + EMBED));
    conc.box(SB(0, -1.3, SLAB_D - 0.5, SL, 1.1, 0.9)); // deepened outer rim beam
    for (const sg of [-1, 1]) conc.box(SB(sg * (SL / 2 - 0.3), 0.3, SLAB_D / 2, 0.6, 0.9, SLAB_D));
    conc.box(SB(0, 0.3, SLAB_D - 0.3, SL, 0.9, 0.5)); // low parapet on the channel side
    for (let i = 0; i <= 4; i++) conc.box(SB(-SL / 2 + 1 + (i * (SL - 2)) / 4, -1.9, SLAB_D * 0.5, 0.7, 1.0, SLAB_D - 1.2)); // transverse ribs
    // wall corbels: triangular knees whose lowest point (5.4 m above the water at the wall) hugs the rock
    for (let i = 0; i <= 3; i++) {
      const x = -SL / 2 + 1.5 + (i * (SL - 3)) / 3;
      conc.prism(SF.m(x, 0, 0, 1, 1, 1, -Math.PI / 2), [-EMBED, -1.4, 3.2, -1.4, -EMBED, -3.6], 1.0);
    }
    // what holds it up must read from the water: hazard nosing, steel knee braces to the face (all of it stays more than
    // 6 m over the water) and work lamps under the rim beam
    hazard.box(SB(0, -1.3, SLAB_D - 0.02, SL - 0.4, 0.42, 0.12));
    const knee = Math.max(2.0, Math.min(5.1, SHELF_H - 6.6));
    for (let i = 0; i <= 4; i++) {
      const x = -SL / 2 + 1 + (i * (SL - 2)) / 4;
      member(steel, SF.base, x, -1.85, SLAB_D - 0.9, x, -knee, 0.15, 0.42, 0.42);
      member(steel, SF.base, x, -1.85, SLAB_D * 0.45, x, -knee * 0.62, SLAB_D * 0.16, 0.24, 0.24);
      steel.box(SB(x, -knee + 0.15, 0.15, 0.9, 0.9, 0.35));
    }
    for (let i = 0; i < 4; i++) sink.emissive('#ffb347', 2.6).box(SB(-SL / 2 + 4 + (i * (SL - 8)) / 3, -1.98, SLAB_D - 0.45, 0.8, 0.18, 0.34));
    // tie rods from the outer rim up to anchor plates in the wall, outside the hull footprint
    for (const sg of [-1, 1]) {
      const x = sg * (SL / 2 - 0.8);
      member(steel, SF.base, x, 0.4, SLAB_D - 0.5, x, 8.5, -0.6, 0.16, 0.16);
      conc.box(SB(x, 8.5, -0.7, 1.0, 1.2, 0.5));
      for (const dz of [-0.35, 0.35]) member(steel, SF.base, x + dz, -0.9, SLAB_D - 0.3, x + dz, 0.5, SLAB_D - 0.3, 0.1, 0.1);
    }
    // hazard-striped kerb on the slab edge and two lashing bollards
    const nk = 10;
    for (let i = 0; i < nk; i++) (i % 2 ? conc : hazard).box(SB(-SL / 2 + 1.3 + (i + 0.5) * ((SL - 2.6) / nk), 0.78, SLAB_D - 0.3, (SL - 2.6) / nk - 0.04, 0.08, 0.56));
    for (const x of [-LEN / 2 + 1.8, LEN / 2 - 1.8]) steel.cyl(SF.m(x, 0, SLAB_D - 1.2), 0.28, 0.22, 0.6, 8, 'both');
  }

  // hull: flared section prism + raked bow, bottom strakes and a keel line
  steel.prism(F.m(0, 0, 0.9, 1, 1, 1), [-hb * 0.66, -2.3, hb * 0.66, -2.3, hb, -0.5, hb + 0.05, deckY, -hb - 0.05, deckY, -hb, -0.5], LEN - 5.6);
  steel.prism(F.m(0, 0, -(LEN / 2 - 2.9), 1, 1, 1, Math.PI / 2), [0, -2.3, 2.7, -2.3, 5.4, -0.3, 5.8, deckY, 0, deckY], hb * 2 + 0.1);
  steel.box(F.m(0, -0.6, LEN / 2 - 1.2, hb * 2, 2.6, 2.4)); // squared transom
  dark.box(F.m(0, -2.35, 0.9, hb * 1.0, 0.12, LEN - 3));
  // wet waterline band and weld seams / ribs on the hull side
  for (const sg of [-1, 1]) {
    conc.box(F.m(sg * (hb * 0.97), -0.3, 0.9, 0.12, 0.9, LEN - 5.2));
    for (let z = -LEN / 2 + 3; z < LEN / 2 - 1.5; z += 4.2) steel.box(F.m(sg * (hb + 0.04), 0.6, z, 0.12, 2.4, 0.2));
    // hazard-striped gunwale band
    const n = 6;
    for (let i = 0; i < n; i++) (i % 2 ? conc : hazard).box(F.m(sg * (hb - 0.12), deckY - 0.06, -LEN / 2 + 4 + (i + 0.5) * ((LEN - 7) / n), 0.34, 0.14, (LEN - 7) / n - 0.05));
  }
  // deck, hatch coamings and the forward cargo hatch under a tarp
  paint.box(F.m(0, deckY - 0.05, 0.9, hb * 2 - 0.2, 0.1, LEN - 3));
  const zs = [-5.2, 1.0];
  // domed fuel tanks (2 across x 2 along), hazard bands, hatches
  const prof = [0.01, 0, 1.78, 0, 1.82, 0.12, 1.82, 2.5, 1.7, 2.95, 1.2, 3.35, 0.5, 3.55, 0.01, 3.6];
  zs.forEach((z, i) => {
    for (const sx of [-1, 1]) {
      const g = (i + (sx > 0 ? 1 : 0)) % 3 === 0 ? steel : paint;
      g.lathe(F.m(sx * 2.15, deckY, z), prof, seg);
      hazard.cyl(F.m(sx * 2.15, deckY + 1.5, z), 1.835, 1.835, 0.55, seg, 'none');
      steel.cyl(F.m(sx * 2.15, deckY + 3.5, z), 0.38, 0.34, 0.16, 8, 'both');
    }
  });
  // manifold: a pipe run along the centre with branches into each tank, valves and a vent stack
  const my = deckY + 2.6;
  const A = (x: number, y: number, z: number): THREE.Vector3 => F.point(x, y, z, new THREE.Vector3());
  const P = (a: THREE.Vector3, b: THREE.Vector3, r: number): void => pipeBetween(paint, a.x, a.y, a.z, b.x, b.y, b.z, r, 8, 'both');
  P(A(0, my, zs[0]! - 1.5), A(0, my, zs[1]! + 2.2), 0.2);
  for (const z of zs) for (const sx of [-1, 1]) P(A(0, my, z), A(sx * 1.6, my, z), 0.13);
  for (const z of zs) {
    const vp = A(0, my, z);
    const v = A(0, my + 0.5, z);
    pipeBetween(steel, vp.x, vp.y, vp.z, v.x, v.y, v.z, 0.05, 5, 'none');
    steel.cyl(F.m(0, my + 0.5, z), 0.3, 0.3, 0.05, 7, 'both');
  }
  // catwalk spine with railings over the tanks
  for (const sg of [-1, 1]) {
    const a = A(sg * 0.9, deckY + 3.1, zs[0]! - 2.2);
    const b = A(sg * 0.9, deckY + 3.1, zs[1]! + 2.2);
    pipeBetween(steel, a.x, a.y, a.z, b.x, b.y, b.z, 0.04, 5, 'none');
  }
  paint.box(F.m(0, deckY + 3.0, -2.1, 1.2, 0.06, zs[1]! - zs[0]! + 4.4));
  // pump house + funnel at the stern, glazing, door
  paint.box(F.m(0, deckY + 1.5, LEN / 2 - 3.4, hb * 1.5, 3.0, 4.0));
  steel.box(F.m(0, deckY + 3.12, LEN / 2 - 3.4, hb * 1.6, 0.24, 4.4));
  carbon.box(F.m(0, deckY + 1.9, LEN / 2 - 5.42, hb * 1.1, 0.9, 0.05));
  for (const sg of [-1, 1]) carbon.box(F.m(sg * (hb * 0.75 + 0.02), deckY + 1.9, LEN / 2 - 3.4, 0.05, 0.9, 1.6));
  dark.box(F.m(0, deckY + 1.05, LEN / 2 - 1.38, 1.1, 2.1, 0.06));
  steel.cyl(F.m(-1.8, deckY + 3.2, LEN / 2 - 3.8), 0.4, 0.3, 2.2, 8, 'both');
  hazard.cyl(F.m(-1.8, deckY + 4.6, LEN / 2 - 3.8), 0.402, 0.36, 0.45, 8, 'none');
  // railings
  for (const sg of [-1, 1]) {
    const n = 5;
    for (let i = 0; i <= n; i++) steel.box(F.m(sg * (hb - 0.2), deckY + 0.55, -LEN / 2 + 3.5 + (i * (LEN - 7)) / n, 0.05, 1.1, 0.05));
    steel.box(F.m(sg * (hb - 0.2), deckY + 1.08, 0.2, 0.05, 0.05, LEN - 7));
    steel.box(F.m(sg * (hb - 0.2), deckY + 0.6, 0.2, 0.04, 0.04, LEN - 7));
  }
  // bollards, fender tyres on the bank side, tarp over the forward hatch
  const bz = [-LEN / 2 + 1.8, LEN / 2 - 1.8];
  const chan = -wallSign; // hull side facing the channel (the shelf's open edge)
  for (const z of bz) steel.cyl(F.m(hb * 0.4 * chan, deckY, z), 0.26, 0.2, 0.55, 8, 'both');
  for (let i = 0; i < 3; i++) carbon.torus(F.m(chan * (hb + 0.5), 0.6, -LEN / 2 + 5 + i * 6.0, 1, 1, 1, 0, 0, Math.PI / 2), 0.46, 0.17, 8, 4);
  // tarp: sagging sheet draped across the forward hatch, tied at the corners
  {
    const nx = 6;
    const nz = 6;
    const pts = new Float32Array(nz * nx * 3);
    const cx = -2.3 * wallSign;
    const cz = -LEN / 2 + 3.6;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const u = i / (nx - 1);
        const v = j / (nz - 1);
        const x = cx + (u - 0.5) * 3.4;
        const z = cz + (v - 0.5) * 4.2;
        const hump = Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * 0.55 + (rnd() - 0.5) * 0.06;
        const k = (j * nx + i) * 3;
        pts[k] = x; pts[k + 1] = deckY + 0.55 + hump; pts[k + 2] = z;
      }
    }
    hazard.grid(nz, nx, pts, { flip: true }, F.base);
    for (const [x, z] of [[cx - 1.7, cz - 2.1], [cx + 1.7, cz - 2.1], [cx - 1.7, cz + 2.1], [cx + 1.7, cz + 2.1]] as const) steel.box(F.m(x, deckY + 0.3, z, 0.12, 0.3, 0.12));
  }
  // nav lamps and one registered work light
  const lamp = A(0, deckY + 3.6, LEN / 2 - 3.4);
  sink.emissive('#ff3a1a', 2.4).sphere(xf(lamp.x, lamp.y, lamp.z, 0.18, 0.18, 0.18), 6, 4);
  ctx.lights.add({ x: lamp.x, y: lamp.y + 0.5, z: lamp.z, color: '#ff4a2a', intensity: 90, distance: 16, pulse: (t) => 0.7 + 0.3 * Math.sin(t * 2.2 + s) });
  // lashing chains from the deck bollards down to the shelf bollards (the barge is hauled out: no water mooring)
  for (let k = 0; k < bz.length; k++) {
    const hullP = A(hb * 0.4 * chan, deckY + 0.35, bz[k]!);
    // shelf bollard abeam of the hull bollard: shelf x runs along the wall, hull z runs along the hull (same line, +/- bow)
    const sx = (bowBack ? -1 : 1) * (k === 0 ? 1 : -1) * (LEN / 2 - 1.8);
    const bp = SF.point(sx, 0.6, SLAB_D - 1.2, new THREE.Vector3());
    tubePath(carbon, sagLine(hullP.x, hullP.y, hullP.z, bp.x, bp.y, bp.z, 0.5, 8), 0.07, 4);
  }
  // clearance bookkeeping (tests): lowest hull point, lowest point of the whole assembly, intrusion of anything < 6 m
  const hullPts: Array<[number, number, number]> = [];
  for (const sz of [-1, 1]) for (const [px, py] of [[hb * 0.66, -2.3], [-hb * 0.66, -2.3], [hb, -0.5], [-hb, -0.5]] as const) hullPts.push([px, py, sz * LEN / 2]);
  let hullMin = Infinity;
  for (const [px, py, pz] of hullPts) hullMin = Math.min(hullMin, F.point(px, py, pz, new THREE.Vector3()).y);
  const corbelApexAbove = SHELF_H - 3.6;
  // part of the corbel below the clearance height lies at z <= zLow (relative to the recessed wall point, buried in the rock)
  const zLow = 3.2 - (3.2 + EMBED) * ((SHELF_H - BARGE_SHELF_CLEARANCE - 1.4) / 2.2);
  const lowIntrusion = Math.max(0, c.halfWidth - (uMax - zLow));
  return {
    s, side, x: f.x, z: f.z, yaw, listDeg, halfBeam: hb, length: LEN,
    hullMinAbove: hullMin - waterEdge, lowestAbove: Math.min(corbelApexAbove, hullMin - waterEdge), lowIntrusion, shelfAbove: shelfPos.y - waterEdge,
  };
}

/** Along-wall search for a shelf site: the rock face at slab height should hug the channel edge over the whole 30 m footprint. */
function findShelfSite(ctx: BuildContext, canyon: Canyon, s0: number, side: -1 | 1, window: number): { s: number; h: number } {
  let best = { s: s0, h: SHELF_H_MIN };
  let bestScore = Infinity;
  for (let h = SHELF_H_MIN; h <= 13; h += 0.75) {
    for (let s = s0 - window; s <= s0 + window; s += 3) {
      const c = canyon.centre(s);
      const we = ctx.frame(0, s, side * c.halfWidth, 0).y;
      let worst = 0;
      let ok = true;
      for (let d = -15; d <= 15; d += 5) {
        const u = canyon.wallU(s + d, side, we + h);
        if (Number.isNaN(u)) { ok = false; break; }
        worst = Math.max(worst, u - ctx.frame(0, s + d, 0, 0).halfWidth);
      }
      const score = worst + Math.abs(s - s0) * 0.02 + (h - SHELF_H_MIN) * 0.05;
      if (ok && score < bestScore) { bestScore = score; best = { s, h }; }
    }
  }
  return best;
}

export function buildBarges(ctx: BuildContext, canyon: Canyon): BargeHandles {
  const out: BargeHandles['barges'][number][] = [];
  // straight reaches, clear of the bridge (2780 +/- 35), the other wall props and the two collidable barges (2930 R, 3340 L)
  const plan: Array<{ s: number; side: -1 | 1; win: number }> = [{ s: 2990, side: -1, win: 12 }, { s: 3300, side: 1, win: 14 }, { s: 3190, side: -1, win: 8 }];
  const n = ctx.q.density < 0.6 ? 2 : 3;
  for (const p of plan.slice(0, n)) {
    const site = findShelfSite(ctx, canyon, p.s, p.side, p.win);
    const b = buildBarge(ctx, canyon, site.s, p.side, site.h, ctx.rng(`gorge:barge:${p.s}`));
    if (b) out.push(b);
  }
  return { barges: out };
}
