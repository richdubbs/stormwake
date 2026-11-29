/**
 * Geometry builders for the Ironvale rail bridge set-piece: deck truss sections, derelict freight cars and the
 * riveted steel lattice pylons. Everything is modelled in the piece's OWN local frame and returned as GeoBuilders keyed
 * by material class, so the assembly (gorgeBridge.ts) can pack them into one BatchedMesh per material and animate them.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { BRIDGE } from './gorgeBridgeSpec';
import { lerp, member } from './gorgeCommon';

/** Material classes of the bridge (each becomes one draw call in the batched deck). */
export type PartKey = 'rust' | 'dark' | 'hazard';
export const PART_KEYS: readonly PartKey[] = ['rust', 'dark', 'hazard'];
/** Painted panels / glazing / red-oxide panels alias `dark` / `dark` / `rust`: three draw calls for the whole deck and every car. */
export type Parts = Record<PartKey, GeoBuilder> & { paint: GeoBuilder; glass: GeoBuilder; red: GeoBuilder };

export function newParts(): Parts {
  const rust = new GeoBuilder();
  const dark = new GeoBuilder();
  return { rust, dark, hazard: new GeoBuilder(), paint: dark, glass: dark, red: rust };
}

const GZ = 5.4; // girder z
export const TRACK_Z = [-2.9, 2.9] as const;
const RAIL_Y = 0.33; // rail head above the ballast bed (section-local y = 0)

type Rnd = () => number;

// ───────────────────────────── deck section ─────────────────────────────

export interface SectionDamage { left: boolean; right: boolean }

/**
 * One deck-truss section of length L: bed plate, floor beams, stringers, twin Warren girders hung 5.5 m below the
 * rail bed, cross frames, lateral bracing, ties, rails and walkway handrails. Local origin: section centre, y = 0
 * the ballast bed top, x along the span, z across the deck. Torn girder stubs at damaged ends (aftermath).
 */
export function buildDeckSection(p: Parts, rnd: Rnd, L: number, dmg: SectionDamage, quality: number): void {
  const lite = quality < 0.8;
  const P = 4;
  const pl = L / P;
  const x0 = -L / 2;
  // bed plate (ballast) + edge angles
  p.dark.boxAt(0, -0.32, 0, L, 0.5, 11.7);
  for (const sg of [-1, 1]) p.rust.boxAt(0, -0.34, sg * 5.95, L, 0.55, 0.16);
  // floor beams (every half panel), stringers under the rails
  for (let i = 0; i <= P; i++) {
    const x = x0 + i * pl;
    p.rust.boxAt(Math.max(x0 + 0.14, Math.min(-x0 - 0.14, x)), -0.86, 0, 0.26, 0.56, 11.4);
  }
  for (const tz of TRACK_Z) for (const dz of [-0.78, 0.78]) p.rust.boxAt(0, -0.95, tz + dz, L - 0.08, 0.46, 0.3);
  // ties and rails
  const nTie = Math.max(5, Math.round((L / 1.25) * Math.min(1, quality + 0.25)));
  const tl = L / nTie;
  for (const tz of TRACK_Z) {
    for (let i = 0; i < nTie; i++) p.rust.boxAt(x0 + (i + 0.5) * tl, 0.03, tz, Math.max(0.2, tl * 0.32), 0.2, 2.5);
    for (const dz of [-0.72, 0.72]) p.rust.boxAt(0, RAIL_Y - 0.1, tz + dz, L - 0.02, 0.2, 0.12);
  }
  // twin Warren girders hung under the deck
  const yT = -1.18;
  const yB = -5.3;
  for (const sg of [-1, 1]) {
    const z = sg * GZ;
    p.rust.boxAt(0, yT + 0.28, z, L, 0.56, 0.5); // top chord
    p.rust.boxAt(0, yB - 0.28, z, L, 0.56, 0.5); // bottom chord
    for (let i = 0; i <= P; i++) {
      const x = x0 + i * pl;
      const xe = i === 0 ? x + 0.16 : i === P ? x - 0.16 : x;
      p.rust.boxAt(xe, (yT + yB) / 2, z, 0.34, yT - yB, 0.42); // vertical
      // gusset plates on both faces, top and bottom
      const f = sg;
      p.dark.boxAt(xe, yT - 0.3, z + f * 0.27, 1.0, 0.95, 0.05);
      p.dark.boxAt(xe, yB + 0.3, z + f * 0.27, 1.0, 0.95, 0.05);
    }
    for (let i = 0; i < P; i++) {
      const xa = x0 + i * pl;
      const xb = xa + pl;
      if (i % 2 === 0) member(p.rust, null, xa + 0.3, yT - 0.3, z, xb - 0.3, yB + 0.3, z, 0.3, 0.36, 0, 0, 1);
      else member(p.rust, null, xa + 0.3, yB + 0.3, z, xb - 0.3, yT - 0.3, z, 0.3, 0.36, 0, 0, 1);
    }
  }
  // cross frames at the panel points (bottom strut + X) and X lateral bracing in the bottom plane
  for (let i = 0; i <= P; i++) {
    const x = Math.max(x0 + 0.3, Math.min(-x0 - 0.3, x0 + i * pl));
    p.rust.boxAt(x, yB - 0.1, 0, 0.3, 0.3, GZ * 2);
    member(p.rust, null, x, yT, -GZ, x, yB, GZ, 0.2, 0.22, 1, 0, 0);
    if (!lite) member(p.rust, null, x, yT, GZ, x, yB, -GZ, 0.2, 0.22, 1, 0, 0);
  }
  for (let i = 0; i < P; i++) {
    const xa = x0 + i * pl;
    member(p.rust, null, xa, yB + 0.1, -GZ, xa + pl, yB + 0.1, GZ, 0.2, 0.2, 0, 1, 0);
    if (!lite) member(p.rust, null, xa + pl, yB + 0.1, -GZ, xa, yB + 0.1, GZ, 0.2, 0.2, 0, 1, 0);
  }
  // handrails: posts and two rails per side
  const nPost = Math.max(3, Math.round(L / 2.6));
  for (const sg of [-1, 1]) {
    const z = sg * 5.9;
    if (!lite) for (let i = 0; i <= nPost; i++) p.rust.boxAt(x0 + (i * L) / nPost, 0.62, z, 0.08, 1.1, 0.08);
    p.rust.boxAt(0, 1.14, z, L, 0.07, 0.07);
    p.rust.boxAt(0, 0.62, z, L, 0.05, 0.05);
  }
  // hazard-striped kerb along the walkways (alternating dark/hazard blocks)
  if (!lite) for (const sg of [-1, 1]) {
    const nK = Math.max(4, Math.round(L / 2.0));
    for (let i = 0; i < nK; i++) (i % 2 ? p.dark : p.hazard).boxAt(x0 + (i + 0.5) * (L / nK), 0.02, sg * 5.55, L / nK - 0.04, 0.12, 0.38);
  }
  // sheared girder ends: bent chord stubs, torn plate and diagonal remnants
  const stub = (end: -1 | 1): void => {
    const xe = end * (L / 2);
    for (const sg of [-1, 1]) {
      const z = sg * GZ;
      const bend = (rnd() - 0.5) * 1.6;
      member(p.rust, null, xe, yB - 0.28, z, xe + end * (1.2 + rnd() * 1.3), yB - 0.28 - 0.5 - rnd() * 1.1, z + bend, 0.5, 0.44);
      member(p.rust, null, xe, yT + 0.28, z, xe + end * (0.7 + rnd() * 1.3), yT + 0.5 + rnd() * 1.4, z + bend * 0.6, 0.5, 0.4);
      member(p.rust, null, xe, (yT + yB) / 2, z, xe + end * (0.5 + rnd() * 1.1), (yT + yB) / 2 - 1.2 - rnd(), z + bend, 0.26, 0.3, 0, 0, 1);
    }
    // torn bed plate lip
    p.dark.boxAt(xe + end * 0.5, -0.5 + rnd() * 0.3, (rnd() - 0.5) * 6, 1.2 + rnd(), 0.3, 1.6 + rnd() * 2, 0, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5);
  };
  if (dmg.left) stub(-1);
  if (dmg.right) stub(1);
}

// ───────────────────────────── wheels, bogies ─────────────────────────────

function wheel(g: GeoBuilder, x: number, y: number, z: number, r: number, seg: number): void {
  // axis along Z
  g.cyl(xf(x, y, z - 0.07, 1, 1, 1, 0, Math.PI / 2, 0), r, r, 0.14, seg, 'both');
}

function bogie(p: Parts, x: number, axles: number, seg: number): void {
  const sp = axles === 3 ? 1.9 : 1.75;
  p.rust.boxAt(x, 0.78, 0, sp * (axles - 1) + 1.4, 0.34, 2.55);
  for (const sg of [-1, 1]) p.dark.boxAt(x, 0.52, sg * 0.98, sp * (axles - 1) + 1.0, 0.28, 0.24);
  for (let a = 0; a < axles; a++) {
    const ax = x + (a - (axles - 1) / 2) * sp;
    p.dark.cyl(xf(ax, 0.46, -0.9, 1, 1, 1, 0, Math.PI / 2, 0), 0.07, 0.07, 1.8, 6, 'none');
    for (const sg of [-1, 1]) wheel(p.rust, ax, 0.46, sg * 0.72, 0.46, seg);
  }
}

function ladder(g: GeoBuilder, x: number, z: number, y0: number, y1: number, side: number): void {
  g.boxAt(x, (y0 + y1) / 2, z - 0.18, 0.06, y1 - y0, 0.06);
  g.boxAt(x, (y0 + y1) / 2, z + 0.18, 0.06, y1 - y0, 0.06);
  for (let y = y0 + 0.3; y < y1; y += 0.42) g.boxAt(x + side * 0.02, y, z, 0.05, 0.05, 0.36);
}

// ───────────────────────────── freight cars ─────────────────────────────

/** Car-local frame: origin on the rail head at the car centre, x along the car, z across, y up. */
export function buildBoxcar(p: Parts, rnd: Rnd, variant: number, quality: number): void {
  const L = 13.2;
  const seg = quality > 0.85 ? 9 : 6;
  for (const sx of [-1, 1]) bogie(p, sx * 4.6, 2, seg);
  // underframe
  p.rust.boxAt(0, 1.0, 0, L, 0.32, 0.55);
  p.rust.boxAt(0, 1.12, 0, L, 0.18, 3.0);
  for (const sx of [-1, 1]) p.dark.boxAt(sx * (L / 2 + 0.15), 0.98, 0, 0.3, 0.4, 3.1);
  const body = variant === 0 ? p.red : p.rust;
  const body2 = variant === 0 ? p.rust : p.paint;
  const yc = 2.95;
  const H = 3.3;
  // walls: end walls and two side walls with a door opening (door leaf slid ajar)
  for (const sx of [-1, 1]) body.boxAt(sx * (L / 2 - 0.08), yc + 0.15, 0, 0.14, H, 3.1);
  const doorX = variant === 0 ? 0.4 : -0.8;
  for (const sg of [-1, 1]) {
    const z = sg * 1.5;
    const open = sg > 0;
    const a0 = -L / 2 + 0.1;
    const a1 = doorX - 1.6;
    const b0 = doorX + 1.6;
    const b1 = L / 2 - 0.1;
    if (open) {
      body.boxAt((a0 + a1) / 2, yc, z, a1 - a0, H, 0.12);
      body.boxAt((b0 + b1) / 2, yc, z, b1 - b0, H, 0.12);
      body.boxAt(doorX, yc + H / 2 - 0.35, z, 3.2, 0.7, 0.12); // header over the door
      // interior glimpsed through the open door
      p.dark.boxAt(doorX, yc - 0.1, z - sg * 0.35, 3.1, H - 0.95, 0.06);
      // sliding door leaf, ajar outside the wall; door rail above
      body2.boxAt(doorX + 2.35, yc - 0.15, z + 0.17, 3.2, H - 0.85, 0.09);
      p.dark.boxAt(doorX + 1.2, yc + H / 2 - 0.18, z + 0.18, 5.2, 0.1, 0.1);
    } else {
      body.boxAt(0, yc, z, L - 0.2, H, 0.12);
    }
    // vertical ribs / posts
    for (let x = -L / 2 + 0.7; x < L / 2 - 0.4; x += quality > 0.8 ? 1.34 : 2.7) {
      if (open && Math.abs(x - doorX) < 1.9) continue;
      p.dark.boxAt(x, yc, z + sg * 0.09, 0.1, H + 0.1, 0.08);
    }
    // graffiti-coloured panels
    const nG = quality > 0.8 ? 3 + Math.floor(rnd() * 2) : 1;
    for (let k = 0; k < nG; k++) {
      const gx = -L / 2 + 1.4 + rnd() * (L - 2.8);
      if (open && Math.abs(gx - doorX) < 2.4) continue;
      const gp = [p.hazard, p.paint, p.red, p.glass][Math.floor(rnd() * 3)]!;
      gp.boxAt(gx, yc - 0.4 + rnd() * 0.9, z + sg * 0.1, 1.0 + rnd() * 1.6, 0.6 + rnd() * 0.8, 0.03);
    }
  }
  // roof: shallow arch prism + roof walk
  p.rust.prism(xf(0, yc + H / 2 - 0.02, 0, 1, 1, 1, Math.PI / 2), [-1.62, 0, -1.0, 0.32, 0, 0.46, 1.0, 0.32, 1.62, 0], L - 0.1);
  p.dark.boxAt(0, yc + H / 2 + 0.5, 0, L - 2.4, 0.05, 0.56);
  for (const sx of [-1, 1]) {
    ladder(p.rust, sx * (L / 2 + 0.13), 1.2, 1.2, yc + H / 2, sx);
    if (quality > 0.8) ladder(p.rust, sx * (L / 2 + 0.13), -1.2, 1.2, yc + H / 2, sx);
  }
  // brake wheel on one end
  p.dark.cyl(xf(L / 2 - 0.5, yc + H / 2 + 0.6, 0.9, 1, 1, 1, 0, 0, 0), 0.28, 0.28, 0.04, 8, 'both');
  p.dark.cyl(xf(L / 2 - 0.5, yc + H / 2 + 0.5, 0.9), 0.04, 0.04, 0.6, 5, 'none');
}

export function buildLoco(p: Parts, rnd: Rnd, quality: number): void {
  const L = 17.4;
  const seg = quality > 0.85 ? 9 : 6;
  for (const sx of [-1, 1]) bogie(p, sx * 5.8, 3, seg);
  // platform frame and fuel tank
  p.rust.boxAt(0, 1.18, 0, L, 0.4, 3.3);
  p.dark.cyl(xf(-0.6, 0.78, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.78, 0.78, 6.2, 10, 'both');
  p.dark.cyl(xf(-3.6, 0.78, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.78, 0.78, 0.2, 10, 'both');
  // long hood (rear), radiator end and exhaust
  p.paint.boxAt(-3.4, 2.7, 0, 9.8, 2.1, 2.55);
  p.paint.prism(xf(-3.4, 3.74, 0, 1, 1, 1, Math.PI / 2), [-1.3, 0, -0.8, 0.28, 0.8, 0.28, 1.3, 0], 9.8);
  p.dark.boxAt(-8.65, 2.75, 0, 0.3, 1.8, 2.3);
  for (let i = -3; i <= 3; i++) p.dark.boxAt(-8.82, 2.75, i * 0.3, 0.06, 1.6, 0.05);
  p.dark.cyl(xf(-6.2, 3.8, 0.4), 0.28, 0.2, 1.1, 8, 'both');
  p.dark.cyl(xf(-3.6, 3.9, -0.5), 0.34, 0.34, 0.5, 10, 'both');
  // short hood (front)
  p.paint.boxAt(7.3, 2.3, 0, 2.4, 1.5, 2.55);
  // cab: walls, roof, broken glazing
  p.paint.boxAt(2.7, 3.0, 0, 4.2, 3.2, 3.0);
  p.rust.boxAt(2.7, 4.72, 0, 4.7, 0.2, 3.4);
  for (const sg of [-1, 1]) {
    p.glass.boxAt(2.7, 3.55, sg * 1.52, 1.5, 1.0, 0.05);
    p.dark.boxAt(3.95, 3.45, sg * 1.52, 0.9, 0.9, 0.05); // missing pane (empty frame)
    for (const dx of [-0.85, 0.85]) p.rust.boxAt(2.7 + dx, 3.55, sg * 1.53, 0.07, 1.1, 0.06);
  }
  p.glass.boxAt(4.82, 3.55, 0.7, 0.05, 1.0, 1.1);
  p.dark.boxAt(4.82, 3.55, -0.75, 0.05, 1.0, 1.0); // smashed front window
  // walkways and railings along the hood
  for (const sg of [-1, 1]) {
    p.dark.boxAt(-2.3, 1.48, sg * 1.5, 12.0, 0.05, 0.5);
    p.rust.boxAt(-2.3, 2.2, sg * 1.82, 12.0, 0.05, 0.05);
    for (let x = -8; x < 3.6; x += 1.9) p.rust.boxAt(x, 1.85, sg * 1.82, 0.05, 0.7, 0.05);
  }
  // hazard striped end beams and headlights
  for (const sx of [-1, 1]) {
    p.hazard.boxAt(sx * (L / 2 + 0.1), 1.0, 0, 0.22, 0.6, 3.4);
    for (const dz of [-1.0, 1.0]) p.dark.boxAt(sx * (L / 2 + 0.14), 1.0, dz, 0.26, 0.5, 0.5);
  }
  p.dark.boxAt(8.7, 2.7, 0.6, 0.12, 0.34, 0.34);
  // graffiti
  for (let k = 0; k < 3; k++) {
    const gp = [p.hazard, p.red, p.glass][k]!;
    gp.boxAt(-6 + rnd() * 6, 2.7 + (rnd() - 0.5) * 0.5, 1.3 * (k % 2 ? -1 : 1), 1.2 + rnd() * 1.6, 0.6 + rnd() * 0.6, 0.03);
  }
}

export function buildTanker(p: Parts, rnd: Rnd, quality: number): void {
  const L = 12.6;
  const seg = quality > 0.85 ? 9 : 6;
  for (const sx of [-1, 1]) bogie(p, sx * 4.4, 2, seg);
  p.rust.boxAt(0, 1.02, 0, L, 0.3, 0.55);
  for (const sx of [-1, 1]) p.dark.boxAt(sx * (L / 2 + 0.15), 0.98, 0, 0.3, 0.4, 3.0);
  // tank: lathe along local Y, laid on its side (axis X)
  const rt = 1.5;
  const prof = [0.01, -5.8, 0.8, -5.75, 1.25, -5.5, 1.45, -5.15, rt, -4.6, rt, 4.6, 1.45, 5.15, 1.25, 5.5, 0.8, 5.75, 0.01, 5.8];
  p.dark.lathe(xf(0, 2.75, 0, 1, 1, 1, 0, 0, -Math.PI / 2), prof, quality > 0.6 ? 16 : 10);
  p.hazard.cyl(xf(-1.6, 2.75, 0, 1, 1, 1, 0, 0, -Math.PI / 2), rt * 1.012, rt * 1.012, 3.2, quality > 0.6 ? 16 : 10, 'none');
  for (const bx of [-4.2, -2.1, 2.1, 4.2]) p.rust.cyl(xf(bx, 2.75, 0, 1, 1, 1, 0, 0, -Math.PI / 2), rt * 1.03, rt * 1.03, 0.14, 12, 'none');
  for (const sx of [-1, 1]) {
    p.rust.boxAt(sx * 3.4, 1.55, 0, 1.2, 0.8, 2.6);
    p.rust.boxAt(sx * 3.4, 1.85, 0, 0.4, 0.25, 3.1);
  }
  // top walkway with rails, hatch dome and ladders
  p.dark.boxAt(0, 4.28, 0, L - 2.4, 0.05, 0.55);
  for (const sg of [-1, 1]) {
    p.rust.boxAt(0, 4.85, sg * 0.3, L - 2.4, 0.05, 0.05);
    for (let x = -4.6; x <= 4.7; x += 2.3) p.rust.boxAt(x, 4.55, sg * 0.3, 0.05, 0.6, 0.05);
  }
  p.paint.cyl(xf(1.6, 4.2, 0), 0.5, 0.42, 0.45, 10, 'both');
  p.rust.cyl(xf(1.6, 4.62, 0), 0.52, 0.52, 0.07, 10, 'both');
  p.paint.cyl(xf(-2.4, 4.2, 0), 0.3, 0.26, 0.3, 8, 'both');
  for (const sx of [-1, 1]) ladder(p.rust, sx * (L / 2 + 0.12), 1.0, 1.1, 4.25, sx);
  // peeling placard panels
  p.hazard.boxAt(-0.4, 2.75, 1.5, 2.2, 0.8, 0.03);
  p.red.boxAt(-0.4, 2.75, -1.5, 1.6, 0.9, 0.03);
  void rnd;
}

export function buildFlatcar(p: Parts, rnd: Rnd, quality: number): void {
  const L = 14.2;
  const seg = quality > 0.85 ? 9 : 6;
  for (const sx of [-1, 1]) bogie(p, sx * 5.0, 2, seg);
  p.rust.boxAt(0, 1.0, 0, L, 0.32, 0.6);
  p.rust.boxAt(0, 1.2, 0, L, 0.14, 3.1);
  p.dark.boxAt(0, 1.3, 0, L - 0.4, 0.06, 3.0);
  for (const sx of [-1, 1]) p.dark.boxAt(sx * (L / 2 + 0.15), 1.02, 0, 0.3, 0.4, 3.1);
  // 40 ft container with corrugation ribs, door end and hazard lashing frame
  const cx = 0.3;
  const ch = 2.6;
  p.red.boxAt(cx, 1.35 + ch / 2, 0, 12.2, ch, 2.45);
  for (const sg of [-1, 1]) {
    for (let x = cx - 5.8; x <= cx + 5.9; x += quality > 0.8 ? 0.55 : 1.2) p.rust.boxAt(x, 1.35 + ch / 2, sg * 1.25, 0.18, ch - 0.14, 0.05);
  }
  p.rust.boxAt(cx + 6.12, 1.35 + ch / 2, 0, 0.1, ch, 2.4);
  for (const dz of [-0.55, 0.55]) p.dark.boxAt(cx + 6.2, 1.35 + ch / 2, dz, 0.05, ch - 0.2, 0.06);
  for (const dz of [-1.0, 1.0]) p.dark.boxAt(cx + 6.22, 1.35 + ch / 2, dz, 0.05, ch - 0.2, 0.04);
  p.hazard.boxAt(cx - 2.0, 1.35 + ch * 0.55, 1.28, 2.4, 0.7, 0.03);
  // stanchions and lashing chains
  for (const sx of [-6.4, 6.9]) for (const sg of [-1, 1]) p.rust.boxAt(sx, 1.9, sg * 1.45, 0.1, 1.2, 0.1);
  for (const sg of [-1, 1]) member(p.dark, null, cx - 5, 1.4, sg * 1.3, cx - 4.4, 3.2, sg * 1.5, 0.05, 0.05);
  void rnd;
}

// ───────────────────────────── steel lattice pylon ─────────────────────────────

export interface TowerParts {
  rust: GeoBuilder;
  dark: GeoBuilder;
  hazard: GeoBuilder;
  carbon?: GeoBuilder;
}

/** Riveted lattice column (4 corner posts, ring frames, V-bracing, gusset blocks). `base` maps column-local to the target. */
export function latticeColumn(
  tp: TowerParts, base: THREE.Matrix4 | null, cx: number, cz: number, y0: number, y1: number,
  wx0: number, wz0: number, wx1: number, wz1: number, panel: number, post: number, rnd: Rnd, damaged = false,
): void {
  const n = Math.max(1, Math.round((y1 - y0) / panel));
  const hx = (t: number): number => (wx0 + (wx1 - wx0) * t) / 2;
  const hz = (t: number): number => (wz0 + (wz1 - wz0) * t) / 2;
  const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < n; i++) {
    const ta = i / n;
    const tb = (i + 1) / n;
    const ya = y0 + (y1 - y0) * ta;
    const yb = y0 + (y1 - y0) * tb;
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = corners[c]!;
      const [nx, nz] = corners[(c + 1) % 4]!;
      member(tp.rust, base, cx + sx * hx(ta), ya, cz + sz * hz(ta), cx + sx * hx(tb), yb, cz + sz * hz(tb), post, post, sx, 0, sz);
      // ring frame at the top of the panel
      member(tp.rust, base, cx + sx * hx(tb), yb, cz + sz * hz(tb), cx + nx * hx(tb), yb, cz + nz * hz(tb), post * 0.62, post * 0.62);
      // V bracing, alternating direction; a damaged tower buckles one diagonal in the lower panels
      const flip = (i + c) % 2 === 0;
      const ax = flip ? sx : nx;
      const az = flip ? sz : nz;
      const bx = flip ? nx : sx;
      const bz = flip ? nz : sz;
      if (damaged && i === 1 && c === 2) {
        const mx = (cx + ax * hx(ta) + cx + bx * hx(tb)) / 2;
        const mz = (cz + az * hz(ta) + cz + bz * hz(tb)) / 2;
        const my = (ya + yb) / 2;
        const off = 0.55;
        member(tp.rust, base, cx + ax * hx(ta), ya, cz + az * hz(ta), mx + off, my, mz + off * 0.6, post * 0.5, post * 0.5);
        member(tp.rust, base, mx + off, my, mz + off * 0.6, cx + bx * hx(tb), yb, cz + bz * hz(tb), post * 0.5, post * 0.5);
      } else if (!(damaged && i === 1 && c === 1)) {
        member(tp.rust, base, cx + ax * hx(ta), ya, cz + az * hz(ta), cx + bx * hx(tb), yb, cz + bz * hz(tb), post * 0.5, post * 0.5);
      }
    }
    // gusset block at the ring level
    for (const [sx, sz] of corners) {
      const m = base ? new THREE.Matrix4().multiplyMatrices(base, xf(cx + sx * hx(tb), yb, cz + sz * hz(tb), post * 1.9, post * 1.1, post * 1.9)) : xf(cx + sx * hx(tb), yb, cz + sz * hz(tb), post * 1.9, post * 1.1, post * 1.9);
      tp.dark.box(m);
    }
  }
  void rnd;
}

// ───────────────────────────── pylon legs (shared with the pier obstacle builder) ─────────────────────────────

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Leg cross-section (x across the span, z along the canyon) at height y above the water. */
export function pylonWidthAt(y: number): [number, number] {
  const t = clamp01((y - BRIDGE.footTop) / (BRIDGE.towerTop - BRIDGE.footTop));
  return [lerp(3.0, 1.9, t), lerp(2.0, 1.4, t)];
}

/** Both lattice legs (z = +/- legZ) of the pylon on axis x = cx between heights y0 and y1; `damaged` buckles the upstream leg. */
export function buildPylonLegs(tp: TowerParts, base: THREE.Matrix4 | null, cx: number, y0: number, y1: number, damaged: boolean, rnd: Rnd): void {
  for (const sz of [-1, 1]) {
    const [a0, b0] = pylonWidthAt(y0);
    const [a1, b1] = pylonWidthAt(y1);
    latticeColumn(tp, base, cx, sz * BRIDGE.legZ, y0, y1, a0, b0, a1, b1, 4.3, 0.36, rnd, damaged && sz > 0);
  }
}

/** Jagged stump above the break plane of the toppled left pylon: bent posts, torn rings. Always reaches >= 2.2 m above the break. */
export function buildPylonStump(rust: GeoBuilder, base: THREE.Matrix4 | null, cx: number, rnd: Rnd): void {
  const by = BRIDGE.breakY;
  for (const sz of [-1, 1]) {
    const [a, b] = pylonWidthAt(by);
    let k = 0;
    for (const [px, pz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const up = (k === 0 && sz > 0 ? 2.2 : 0.7) + rnd() * 1.6;
      const bend = 0.35 + rnd() * 0.8;
      member(rust, base, cx + px * a * 0.47, by, sz * BRIDGE.legZ + pz * b * 0.47, cx + px * (a * 0.47 + bend * px * 0.6), by + up, sz * BRIDGE.legZ + pz * (b * 0.47 + bend), 0.3, 0.3, px, 0, pz);
      k++;
    }
    member(rust, base, cx - a * 0.47, by + 0.15, sz * BRIDGE.legZ, cx + a * 0.3, by + 1.1, sz * BRIDGE.legZ + b * 0.5, 0.2, 0.2);
  }
}
