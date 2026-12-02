/**
 * An orange-and-black icebreaker, built as merged static kit geometry in the ship's own frame (local -Z is the bow). One builder
 * serves the big nuclear icebreaker of the Strait (a landmark readable from half a kilometre) and the small research icebreaker
 * docked in the harbor. Hull: black below the ice belt, orange above it; white deckhouse, orange funnel, lit bridge and portholes,
 * searchlights and deck floodlights as pool lights (steady, with the slow 0.45 Hz breath at most).
 */
import * as THREE from 'three/webgpu';
import { LFrame } from '../dynamic/propGeo';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext } from '../kit/types';
import { PAL, mainFrame, shared } from './kit';
import { lamp } from './props';

export interface ShipSpec {
  /** Main-line distance and lateral offset of the ship's centre. */
  s: number;
  u: number;
  length: number;
  beam: number;
  /** Freeboard (m) at the deck edge, and the draft below the water. */
  deck: number;
  draft: number;
  /** +1: the bow points the way the boats race; -1: toward them (the icebreaker meets the pack). */
  heading: 1 | -1;
  nuclear: boolean;
  /** Seed salt for the lamp breath. */
  salt: string;
}

export interface ShipInfo {
  /** Bow and stern points on the water (world). */
  bow: { x: number; y: number; z: number };
  stern: { x: number; y: number; z: number };
  /** Yaw such that local -Z is the bow direction. */
  yaw: number;
  /** World position of the funnel top and of the masthead (for pool lights and mist). */
  funnelTop: { x: number; y: number; z: number };
  mast: { x: number; y: number; z: number };
  /** The two bridge wings (searchlight posts) and the unit horizontal direction of the bow. */
  wings: Array<{ x: number; y: number; z: number }>;
  fwd: { x: number; z: number };
  lights: number;
}

const ROWS_T = [0, 0.04, 0.12, 0.25, 0.4, 0.55, 0.65, 0.73, 0.8, 0.87, 0.93, 0.97, 1];
const XS = [-1, -0.985, -0.96, -0.86, -0.55, 0, 0.55, 0.86, 0.96, 0.985, 1];

const sm = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

function planAt(t: number): number {
  if (t < 0.12) return 0.8 + 0.2 * sm(t / 0.12);
  if (t < 0.62) return 1;
  return Math.max(0.03, 1 - Math.pow((t - 0.62) / 0.38, 1.7));
}

function hullPoints(spec: ShipSpec): Float32Array {
  const cols = XS.length;
  const pts = new Float32Array(ROWS_T.length * cols * 3);
  ROWS_T.forEach((t, r) => {
    const bt = (spec.beam / 2) * planAt(t);
    const dr = spec.draft * (t > 0.8 ? 1 - 0.6 * Math.pow((t - 0.8) / 0.2, 1.5) : 1);
    const dk = spec.deck * (1 + 0.1 * t * t);
    const ys = [dk, dk * 0.55, 1.6, 0, -dr * 0.72, -dr, -dr * 0.72, 0, 1.6, dk * 0.55, dk];
    const z = spec.length / 2 - t * spec.length;
    for (let c = 0; c < cols; c++) {
      const o = (r * cols + c) * 3;
      pts[o] = XS[c]! * bt; pts[o + 1] = ys[c]!; pts[o + 2] = z;
    }
  });
  return pts;
}

function columns(pts: Float32Array, c0: number, c1: number): Float32Array {
  const cols = XS.length;
  const n = c1 - c0 + 1;
  const out = new Float32Array(ROWS_T.length * n * 3);
  for (let r = 0; r < ROWS_T.length; r++) {
    for (let c = 0; c < n; c++) {
      const a = (r * cols + c0 + c) * 3;
      const b = (r * n + c) * 3;
      out[b] = pts[a]!; out[b + 1] = pts[a + 1]!; out[b + 2] = pts[a + 2]!;
    }
  }
  return out;
}

export function buildShip(ctx: BuildContext, spec: ShipSpec): ShipInfo {
  const f = mainFrame(ctx, spec.s, spec.u, 0);
  const water = mainFrame(ctx, spec.s, 0, 0).cy;
  const yaw = f.yaw + (spec.heading === -1 ? Math.PI : 0);
  const F = new LFrame(f.x, water, f.z, yaw);
  const mats = shared(ctx);
  const rnd = ctx.rng(spec.salt);
  const { length: L, beam: B, deck: D } = spec;
  const K = L / 90;
  const ox = f.x; const oz = f.z;
  const orange: GeoBuilder = ctx.kit.custom(mats.paint('hullOrange'), ox, oz, true);
  const black: GeoBuilder = ctx.kit.custom(mats.paint('hullBlack'), ox, oz, true);
  const white: GeoBuilder = ctx.kit.custom(mats.paint('hullWhite'), ox, oz, true);
  const steel: GeoBuilder = ctx.kit.custom(mats.paint('steel'), ox, oz, true);

  // hull: black below the ice belt, orange above it, a steel deck
  const pts = hullPoints(spec);
  const rows = ROWS_T.length;
  black.grid(rows, 7, columns(pts, 2, 8), {}, F.base);
  orange.grid(rows, 3, columns(pts, 0, 2), {}, F.base);
  orange.grid(rows, 3, columns(pts, 8, 10), {}, F.base);
  const deckPts = new Float32Array(rows * 2 * 3);
  ROWS_T.forEach((t, r) => {
    const bt = (spec.beam / 2) * planAt(t) * 0.985;
    const dk = spec.deck * (1 + 0.1 * t * t);
    const z = L / 2 - t * L;
    deckPts.set([-bt, dk, z, bt, dk, z], r * 6);
  });
  steel.grid(rows, 2, deckPts, {}, F.base);

  // deckhouse, bridge, funnel, mast, dome
  const zh = 30 * K;
  white.box(F.m(0, D + 4 * K, zh, B * 0.66, 8 * K, 24 * K));
  orange.box(F.m(0, D + 8 * K + 2.5 * K, zh, B * 0.52, 5 * K, 17 * K));
  white.box(F.m(0, D + 13 * K + 2.1 * K, zh - 6 * K, B * 0.7, 4.2 * K, 7 * K));
  orange.cyl(F.m(0, D + 13 * K, zh + 6 * K), 3.1 * K, 2.5 * K, 11 * K, 12, 'top');
  black.cyl(F.m(0, D + 24 * K, zh + 6 * K), 2.55 * K, 2.55 * K, 1.8 * K, 12, 'both');
  steel.cyl(F.m(0, D + 17.2 * K, zh - 6 * K), 0.3 * K, 0.22 * K, 15 * K, 6, 'top');
  steel.box(F.m(0, D + 28 * K, zh - 6 * K, 7 * K, 0.3 * K, 0.3 * K));
  if (spec.nuclear) {
    // the reactor dome: a squat white dome on an orange drum
    orange.cyl(F.m(0, D, 4 * K, B * 0.3, 1, 9 * K), 1, 1, 1.8 * K, 14, 'none');
    white.sphere(F.m(0, D + 1.8 * K, 4 * K, B * 0.3, 6 * K, 9 * K), 14, 7, 0, Math.PI / 2);
  } else {
    white.sphere(F.m(B * 0.18, D + 15.8 * K, zh - 6 * K, 2 * K, 2 * K, 2 * K), 10, 6);
  }
  // cargo hatches and a deck crane on the foredeck
  for (const hz of [-10 * K, -28 * K]) black.box(F.m(0, D + 0.7 * K, hz, B * 0.46, 1.4 * K, 12 * K));
  steel.cyl(F.m(B * 0.2, D, -2 * K), 0.7 * K, 0.7 * K, 7 * K, 6, 'top');
  steel.box(F.m(B * 0.2, D + 7.3 * K, -8 * K, 0.5 * K, 0.5 * K, 15 * K, 0, -0.3, 0));

  // lit windows (bridge band, portholes along the orange topsides), a steady warm glow
  const win = ctx.kit.emissive(PAL.window, 2.6, ox, oz);
  win.box(F.m(0, D + 13 * K + 2.4 * K, zh - 6 * K - 3.55 * K, B * 0.66, 1.2 * K, 0.3));
  for (const side of [-1, 1]) {
    win.box(F.m(side * (B * 0.33 + 0.1), D + 13 * K + 2.4 * K, zh - 6 * K, 0.3, 1.2 * K, 5.5 * K));
    const n = Math.max(6, Math.round(14 * K));
    for (let i = 0; i < n; i++) {
      const t = 0.1 + 0.55 * (i / (n - 1));
      const z = L / 2 - t * L;
      win.box(F.m(side * ((B / 2) * planAt(t) * 0.99 + 0.1), D - 2.2 * K, z, 0.3, 0.7 * K, 0.9 * K));
    }
  }
  // floodlit decks and masthead
  const flood = ctx.kit.emissive(PAL.work, 3.2, ox, oz);
  for (const hz of [-24 * K, -6 * K, 14 * K]) flood.box(F.m(0, D + 4.6 * K, hz, 0.7 * K, 0.5 * K, 0.7 * K));
  const mastTop = F.point(0, D + 32.4 * K, zh - 6 * K, new THREE.Vector3());
  ctx.kit.emissive(PAL.blazeHot, 3.4, ox, oz).sphereAt(mastTop.x, mastTop.y, mastTop.z, 0.45 * K + 0.2, 0.45 * K + 0.2, 0.45 * K + 0.2, 6, 4);

  // lights: bridge searchlights (spots down and ahead), deck floods and a masthead glow
  let lights = 0;
  const wings: Array<{ x: number; y: number; z: number }> = [];
  const wing = (sx: number): THREE.Vector3 => F.point(sx * B * 0.36, D + 13 * K + 4.4 * K, zh - 8 * K, new THREE.Vector3());
  for (const sx of [-1, 1]) {
    const a = wing(sx);
    wings.push({ x: a.x, y: a.y, z: a.z });
    const t = F.point(sx * B * 0.25, 0, -70 * K, new THREE.Vector3());
    lamp(ctx, a.x, a.y, a.z, PAL.work, 900, 120, rnd, { spot: aimSpot(a.x, a.y, a.z, t.x, t.y - 1, t.z, 0.34, 0.5), volumetric: 0.9 });
    lights++;
  }
  for (const hz of [-24 * K, 14 * K]) {
    const p = F.point(0, D + 5.4 * K, hz, new THREE.Vector3());
    lamp(ctx, p.x, p.y, p.z, PAL.work, 420, 46, rnd, { volumetric: 0.4 });
    lights++;
  }
  lamp(ctx, mastTop.x, mastTop.y, mastTop.z, PAL.blazeHot, 260, 40, rnd, { volumetric: 0.2 });
  lights++;
  const funnel = F.point(0, D + 25.8 * K, zh + 6 * K, new THREE.Vector3());
  const bow = F.point(0, 0, -L / 2, new THREE.Vector3());
  const stern = F.point(0, 0, L / 2, new THREE.Vector3());
  const fl = Math.hypot(bow.x - stern.x, bow.z - stern.z) || 1;
  return {
    wings, fwd: { x: (bow.x - stern.x) / fl, z: (bow.z - stern.z) / fl },
    bow: { x: bow.x, y: water, z: bow.z }, stern: { x: stern.x, y: water, z: stern.z }, yaw,
    funnelTop: { x: funnel.x, y: funnel.y, z: funnel.z }, mast: { x: mastTop.x, y: mastTop.y, z: mastTop.z }, lights,
  };
}
