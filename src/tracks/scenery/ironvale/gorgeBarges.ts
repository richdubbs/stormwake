/**
 * Listing FUEL BARGES moored against the canyon banks (spec sector 3): rusted hulls rolled 8-15 degrees, rows of domed
 * fuel tanks with hazard bands, manifold pipework, pump house, railings, hazard-striped gunwales, a tarp over the forward
 * hatch, tyre fenders and mooring chains to wall bollards. The hull's inner edge stays within the outermost
 * BARGE_INTRUDE metres of the channel (the rest is buried in the bank): the lane the racers use is untouched.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { xf } from '../kit/GeoBuilder';
import { KitSink, LFrame } from '../dynamic/propGeo';
import { type Canyon, newWallSample, pipeBetween, sagLine, tubePath, zoneX, ZONE_Z } from './gorgeCommon';

/** Maximum metres a moored barge may reach into the water from the channel edge. */
export const BARGE_INTRUDE = 7.4;

export interface BargeHandles {
  barges: ReadonlyArray<{ s: number; side: -1 | 1; x: number; z: number; yaw: number; listDeg: number; halfBeam: number; length: number }>;
}

const HALF_BEAM = 4.0;
const LEN = 24;

function buildBarge(ctx: BuildContext, canyon: Canyon, s: number, side: -1 | 1, rnd: () => number): BargeHandles['barges'][number] | null {
  const c = canyon.centre(s);
  const uc = side * (c.halfWidth - 2.6);
  const f = ctx.frame(0, s, uc, 0);
  const listDeg = 8 + rnd() * 7;
  const list = (side > 0 ? 1 : -1) * ((listDeg * Math.PI) / 180);
  const yawOff = (rnd() - 0.5) * 0.09;
  const bowBack = rnd() < 0.5;
  const yaw = f.yaw + yawOff + (bowBack ? Math.PI : 0);
  const F = new LFrame(f.x, f.y - 0.35, f.z, yaw, (rnd() - 0.5) * 0.05, list);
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
  for (const z of bz) steel.cyl(F.m(hb * 0.4 * side, deckY, z), 0.26, 0.2, 0.55, 8, 'both');
  const bank = side > 0 ? 1 : -1;
  for (let i = 0; i < 3; i++) carbon.torus(F.m(bank * (hb + 0.5), 0.1, -LEN / 2 + 5 + i * 6.0, 1, 1, 1, 0, 0, Math.PI / 2), 0.46, 0.17, 8, 4);
  // tarp: sagging sheet draped across the forward hatch, tied at the corners
  {
    const nx = 6;
    const nz = 6;
    const pts = new Float32Array(nz * nx * 3);
    const cx = -2.3 * bank;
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
  // mooring chains to bollards on the wall (bow and stern)
  const smp = newWallSample();
  const wf = new LFrame();
  for (const z of bz) {
    const hullP = A(hb * 0.4 * side, deckY + 0.35, z);
    // local -Z is the bow; it points along the travel direction unless the barge lies the other way round
    const sAlong = s + (bowBack ? z : -z) * 1.0;
    const wy = ctx.frame(0, sAlong, side * c.halfWidth, 0).y;
    if (!canyon.wallFrame(sAlong, side, wy + 1.2, wf, smp)) continue;
    const wp = wf.point(0, 0, 0.55, new THREE.Vector3());
    const wsink = new KitSink(ctx.kit, zoneX(smp.x), ZONE_Z);
    wsink.surface('concrete').box(wf.m(0, -0.1, -0.3, 1.0, 0.8, 1.6));
    wsink.surface('rustSteel').cyl(wf.m(0, -0.3, 0.5, 1, 1, 1, 0, Math.PI / 2, 0), 0.22, 0.18, 0.5, 8, 'both');
    tubePath(carbon, sagLine(hullP.x, hullP.y, hullP.z, wp.x, wp.y, wp.z, 0.7, 9), 0.07, 4);
  }
  return { s, side, x: f.x, z: f.z, yaw, listDeg, halfBeam: hb, length: LEN };
}

export function buildBarges(ctx: BuildContext, canyon: Canyon): BargeHandles {
  const out: BargeHandles['barges'][number][] = [];
  const plan: Array<{ s: number; side: -1 | 1 }> = [{ s: 2962, side: 1 }, { s: 3176, side: -1 }, { s: 2676, side: 1 }];
  const n = ctx.q.density < 0.6 ? 2 : 3;
  for (const p of plan.slice(0, n)) {
    const b = buildBarge(ctx, canyon, p.s, p.side, ctx.rng(`gorge:barge:${p.s}`));
    if (b) out.push(b);
  }
  return { barges: out };
}
