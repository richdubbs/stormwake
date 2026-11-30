/**
 * Canyon-rim industry, part 2: the lit control tower, the turbine powerhouse (cyan strip bands, lit bays, two steaming
 * stacks and a transformer yard), the amber-glowing switchyard and one distant arch bridge. Everything stands on
 * ctx.ground well away from every channel; geometry is merged (kit) and the glows are halo billboards.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { xf } from '../kit/GeoBuilder';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import {
  AMBER, CRIMSON, CYAN, Course, HALO_AIRCRAFT, HALO_SODIUM, HALO_STEADY, Own, concB, customB, darkB, emAmber, emCold,
  emCrimson, flatSpot, isFree, linRgb, steelB, strut, strut3, type Accum, type Spot, type WorldMaterials,
} from './worldKit';

export interface SiteStats {
  controlTowers: number;
  powerhouses: number;
  switchyards: number;
  stacks: number;
  bridges: number;
  windows: number;
  triangles: number;
  /** Where the big pieces stand (for tests and previews). */
  places: Array<{ name: string; x: number; y: number; z: number }>;
}

const BAY = 4;

/** A vertical quad facing the horizontal normal (nx, nz) (front face toward the normal). */
function wallQuad(b: GeoBuilder, cx: number, cy: number, cz: number, nx: number, nz: number, w: number, h: number): void {
  const tx = nz;
  const tz = -nx;
  b.grid(2, 2, [
    cx - (tx * w) / 2, cy - h / 2, cz - (tz * w) / 2, cx + (tx * w) / 2, cy - h / 2, cz + (tz * w) / 2,
    cx - (tx * w) / 2, cy + h / 2, cz - (tz * w) / 2, cx + (tx * w) / 2, cy + h / 2, cz + (tz * w) / 2,
  ]);
}

/** Lit window grid on the four faces of an axis-aligned box (centre x0,z0, size w x d, floors above yBase). */
function facades(
  b: GeoBuilder, rng: () => number, x0: number, z0: number, w: number, d: number, yBase: number, floors: number, floorH: number,
  lit: number, size: [number, number],
): number {
  let n = 0;
  const nx = Math.round(w / BAY);
  const nz = Math.round(d / BAY);
  for (let f = 1; f < floors; f++) {
    const y = yBase + f * floorH + floorH * 0.5;
    for (let i = 0; i < nx; i++) {
      const x = x0 - w / 2 + (i + 0.5) * BAY;
      if (rng() < lit) { wallQuad(b, x, y, z0 + d / 2 + 0.07, 0, 1, size[0], size[1]); n++; }
      if (rng() < lit) { wallQuad(b, x, y, z0 - d / 2 - 0.07, 0, -1, size[0], size[1]); n++; }
    }
    for (let i = 0; i < nz; i++) {
      const z = z0 - d / 2 + (i + 0.5) * BAY;
      if (rng() < lit) { wallQuad(b, x0 + w / 2 + 0.07, y, z, 1, 0, size[0], size[1]); n++; }
      if (rng() < lit) { wallQuad(b, x0 - w / 2 - 0.07, y, z, -1, 0, size[0], size[1]); n++; }
    }
  }
  return n;
}

function aircraftLamp(ctx: BuildContext, acc: Accum, x: number, y: number, z: number, phase: number): void {
  emCrimson(ctx, x, z).sphereAt(x, y, z, 0.3, 0.3, 0.3, 6, 3);
  acc.halos.add(x, y, z, 4, phase, HALO_AIRCRAFT, 0, ...linRgb(CRIMSON, 3.3));
}

export function buildSites(ctx: BuildContext, course: Course, acc: Accum, mats: WorldMaterials, own: Own): SiteStats {
  const rng = ctx.rng('ironvale:sites');
  const stats: SiteStats = { controlTowers: 0, powerhouses: 0, switchyards: 0, stacks: 0, bridges: 0, windows: 0, triangles: 0, places: [] };
  const dens = ctx.q.density;
  const snap = (v: number): number => Math.round(v / BAY) * BAY;

  // ── control tower on the east plateau above the dam approach ──
  const ct = flatSpot(ctx, course, 620, -330, 14, 6, 60, 260);
  if (ct && isFree(acc, ct.x, ct.z, 30)) {
    const bx = snap(ct.x);
    const bz = snap(ct.z);
    const base = ct.yMin - 0.6;
    const conc = concB(ctx, bx, bz);
    const dark = darkB(ctx, bx, bz);
    const steel = steelB(ctx, bx, bz);
    const win = customB(ctx, mats.window, bx, bz);
    const floors = 13;
    const fh = 4;
    const W = 16;
    dark.box(xf(bx, base + 1.5, bz, W + 10, 3 + (ct.yMax - ct.yMin), W + 10));
    conc.box(xf(bx, base + (floors * fh) / 2, bz, W, floors * fh, W));
    // corner piers and floor-slab bands give the tower its scale
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) conc.box(xf(bx + sx * (W / 2 + 0.25), base + (floors * fh) / 2, bz + sz * (W / 2 + 0.25), 0.9, floors * fh, 0.9));
    for (let f = 2; f < floors; f += 3) dark.box(xf(bx, base + f * fh, bz, W + 0.7, 0.5, W + 0.7));
    stats.windows += facades(win, rng, bx, bz, W, W, base, floors, fh, 0.62, [2.3, 1.7]);
    // glazed control room under a flared cap, mast and lamps
    const capY = base + floors * fh;
    conc.box(xf(bx, capY + 0.4, bz, W + 5, 0.8, W + 5));
    dark.box(xf(bx, capY + 3.0, bz, W + 1.5, 4.4, W + 1.5));
    emCold(ctx, bx, bz).boxAt(bx, capY + 3.0, bz, W + 1.9, 1.5, W + 1.9);
    conc.box(xf(bx, capY + 5.6, bz, W + 3, 0.7, W + 3));
    strut(steel, bx, capY + 6, bz, bx, capY + 24, bz, 0.45, 0.14);
    for (const k of [0.45, 0.7]) steel.cyl(xf(bx, capY + 6 + 18 * k, bz), 1.4, 1.4, 0.2, 8, 'both');
    aircraftLamp(ctx, acc, bx, capY + 24.4, bz, 0.13);
    aircraftLamp(ctx, acc, bx + W / 2, capY + 6.5, bz + W / 2, 0.61);
    // low annex with its own windows and an amber canopy light
    if (dens >= 0.6) {
      const ax = bx + 24;
      conc.box(xf(ax, base + 6, bz, 24, 12, 16));
      dark.box(xf(ax, base + 12.4, bz, 25, 0.8, 17));
      stats.windows += facades(win, rng, ax, bz, 24, 16, base, 3, 4, 0.55, [2.3, 1.7]);
      emAmber(ctx, ax, bz).boxAt(ax - 12.1, base + 3.2, bz, 0.3, 0.5, 2.2);
      acc.halos.add(ax - 13, base + 3.2, bz, 9, 0.4, HALO_SODIUM, 0, ...linRgb(AMBER, 1.0));
    }
    acc.taken.push({ x: bx + 10, z: bz, r: 30 });
    stats.places.push({ name: 'controlTower', x: bx, y: base, z: bz });
    stats.controlTowers++;
  }

  // ── turbine powerhouse + stacks + transformer yard ──
  const ph = flatSpot(ctx, course, 520, 620, 22, 8, 70, 300);
  if (ph && isFree(acc, ph.x, ph.z, 50)) {
    powerhouse(ctx, acc, own, ph, snap, stats);
    stats.places.push({ name: 'powerhouse', x: snap(ph.x), y: ph.yMin, z: snap(ph.z) });
  }

  // ── switchyard on the gorge island ──
  if (dens >= 0.6) {
    const sy = flatSpot(ctx, course, 70, 650, 28, 4.5, 70, 260);
    if (sy && isFree(acc, sy.x, sy.z, 50)) {
      switchyard(ctx, acc, sy, rng, stats);
      stats.places.push({ name: 'switchyard', x: sy.x, y: sy.yMin, z: sy.z });
    }
  }

  // ── one distant arch bridge, lit along the deck ──
  const anchors: Array<[number, number, number]> = [[900, 140, Math.PI / 2], [-640, 360, 0.2], [820, 900, 0], [-420, -820, 1.2]];
  if (dens >= 0.6) {
    for (const [ax, az, yaw] of anchors) {
      if (bridge(ctx, course, acc, ax, az, yaw, rng)) { stats.bridges++; stats.places.push({ name: 'bridge', x: ax, y: 0, z: az }); break; }
    }
  }
  return stats;
}

// ───────────────────────────── powerhouse ─────────────────────────────

function powerhouse(ctx: BuildContext, acc: Accum, own: Own, sp: Spot, snap: (v: number) => number, stats: SiteStats): void {
  const bx = snap(sp.x);
  const bz = snap(sp.z);
  const base = sp.yMin - 0.5;
  const conc = concB(ctx, bx, bz);
  const dark = darkB(ctx, bx, bz);
  const steel = steelB(ctx, bx, bz);
  const cyanE = emCold(ctx, bx, bz);
  const L = 88;
  const Wd = 28;
  const Hh = 17;
  // plinth, hall body, gabled roof with a clerestory ridge
  dark.box(xf(bx, base + 0.9, bz, Wd + 6, 2.4 + (sp.yMax - sp.yMin), L + 6));
  conc.box(xf(bx, base + 1.8 + Hh / 2, bz, Wd, Hh, L));
  steel.prism(xf(bx, base + 1.8 + Hh, bz), [-Wd / 2 - 0.8, 0, Wd / 2 + 0.8, 0, Wd / 2 + 0.8, 0.5, 0, 5.8, -Wd / 2 - 0.8, 0.5], L + 1.6);
  conc.box(xf(bx, base + 1.8 + Hh + 6.2, bz, 5, 1.6, L - 6));
  cyanE.boxAt(bx, base + 1.8 + Hh + 7.2, bz, 3.6, 0.5, L - 8);
  // lit tall bays down both long faces (flush quads) and pilasters between them
  const bays = Math.round(L / (ctx.q.density >= 0.75 ? 8 : 11));
  for (let i = 0; i < bays; i++) {
    const z = bz - L / 2 + (i + 0.5) * (L / bays);
    for (const sx of [-1, 1]) {
      const x = bx + sx * (Wd / 2 + 0.08);
      wallQuad(cyanE, x, base + 1.8 + 6.5, z, sx, 0, 3.0, 8.4);
      stats.windows++;
      conc.box(xf(bx + sx * (Wd / 2 + 0.25), base + 1.8 + Hh / 2, z + L / bays / 2, 0.7, Hh, 0.9));
    }
  }
  // three big penstock conduits running out of the hall toward the dam side, on saddles
  for (let k = 0; k < 3; k++) {
    const z = bz - 26 + k * 26;
    const y = base + 1.8 + 7 + (k % 2) * 0.0;
    steel.cyl(xf(bx - Wd / 2 - 0.4, y, z, 1, 1, 1, 0, 0, Math.PI / 2), 2.2, 2.2, 46, 12, 'bottom');
    for (let j = 0; j < (ctx.q.density >= 0.75 ? 5 : 3); j++) dark.box(xf(bx - Wd / 2 - 7 - j * 9, base + 1.8 + 2.6, z, 1.6, 5.4, 4.6));
  }
  // cyan diagnostic strips: eaves, ridge and plinth line (merged into the module's one strip mesh)
  for (const sx of [-1, 1]) {
    acc.strips.box(bx + sx * (Wd / 2 + 0.5), base + 1.8 + Hh - 0.3, bz, L, 0.5, 0, 1);
    acc.strips.box(bx + sx * (Wd / 2 + 0.45), base + 2.4, bz, L, 0.5, 0, 1);
    acc.strips.box(bx + sx * (Wd / 2 + 0.9), base + 1.8 + Hh + 0.6, bz, L, 0.35, 0, 1);
  }
  // glow cap over the hall so it reads as a cold cyan lantern from the rim
  acc.halos.add(bx, base + 1.8 + Hh + 4, bz, 46, 0.2, HALO_STEADY, 0, ...linRgb(CYAN, 0.22));
  acc.halos.add(bx, base + 6, bz - L * 0.3, 30, 0.7, HALO_STEADY, 0, ...linRgb(CYAN, 0.16));
  acc.halos.add(bx, base + 6, bz + L * 0.3, 30, 0.9, HALO_STEADY, 0, ...linRgb(CYAN, 0.16));
  ctx.lights.add({ x: bx - Wd / 2 - 6, y: base + 10, z: bz, color: CYAN, intensity: 600, distance: 70, pulse: (t: number) => 0.95 + 0.05 * Math.sin(t * 1.9) });

  // transformer yard east of the hall
  for (let k = 0; k < 4; k++) {
    const tx = bx + Wd / 2 + 16;
    const tz = bz - 30 + k * 20;
    conc.box(xf(tx, base + 0.5, tz, 11, 1.0, 11));
    steel.box(xf(tx, base + 4.0, tz, 6.5, 6.0, 5.2));
    for (const f of [-1, 1]) steel.box(xf(tx, base + 3.6, tz + f * 3.2, 5.0, 4.6, 0.7));
    for (const sz of [-1.8, 0, 1.8]) {
      steel.cyl(xf(tx + sz * 0.0, base + 7.0, tz + sz, 1, 1, 1), 0.34, 0.2, 3.0, 6, 'top');
    }
  }
  // two steaming stacks beside the hall (their vapour columns are merged into one mesh)
  const steamGeos: THREE.BufferGeometry[] = [];
  let steamMaterial: THREE.Material | null = null;
  for (let k = 0; k < 2; k++) {
    const sx = bx - Wd / 2 - 12 - k * 16;
    const sz = bz + L / 2 + 14 + k * 6;
    const sy = ctx.ground.heightAt(sx, sz);
    if (sy < -900) continue;
    const h = 66 + k * 16;
    conc.cyl(xf(sx, sy - 1.2, sz), 5.4, 3.6, h * 0.6, 10, 'none');
    steel.cyl(xf(sx, sy - 1.2 + h * 0.6, sz), 3.6, 2.7, h * 0.4 + 1.2, 10, 'top');
    steel.cyl(xf(sx, sy + h - 1.2, sz), 3.2, 3.2, 0.6, 10, 'both');
    steel.cyl(xf(sx, sy - 1.2, sz), 6.6, 6.6, 2.0, 10, 'both');
    aircraftLamp(ctx, acc, sx + 2, sy + h, sz, 0.3 + k * 0.4);
    aircraftLamp(ctx, acc, sx - 2, sy + h * 0.55, sz, 0.8 + k * 0.2);
    const steam = ctx.fx.mist({ radius: 3.2 + k * 0.6, height: 70, density: 0.95, tint: '#b8c6d4' });
    const sg = steam.geometry.clone();
    sg.translate(sx, sy + h - 1.0, sz);
    steamGeos.push(sg);
    steamMaterial = steam.material as THREE.Material;
    ctx.mist.push({ x: sx, y: sy + h + 6, z: sz, radius: 9, height: 40, density: 0.45 });
    stats.stacks++;
  }
  if (steamGeos.length > 0 && steamMaterial) {
    const merged = mergeGeometries(steamGeos, false)!;
    for (const g of steamGeos) g.dispose();
    own.geo(merged);
    const steam = new THREE.Mesh(merged, steamMaterial);
    steam.name = 'ironvale:steam';
    steam.castShadow = false;
    steam.receiveShadow = false;
    steam.renderOrder = 3;
    own.add(steam, ctx.root);
  }
  stats.powerhouses++;
  acc.taken.push({ x: bx, z: bz, r: 60 });
}

// ───────────────────────────── switchyard ─────────────────────────────

function switchyard(ctx: BuildContext, acc: Accum, sp: Spot, rng: () => number, stats: SiteStats): void {
  const base = sp.yMin - 0.4;
  const conc = concB(ctx, sp.x, sp.z);
  const steel = steelB(ctx, sp.x, sp.z);
  const amber = emAmber(ctx, sp.x, sp.z);
  const W = 64;
  const D = 52;
  // pale concrete pad (not a black slab) with a kerb; the relay kiosk below carries lit windows
  conc.box(xf(sp.x, base + 0.4, sp.z, W + 3, 1.2 + (sp.yMax - sp.yMin), D + 3));
  conc.box(xf(sp.x, base + 1.2, sp.z, W + 0.6, 0.35, D + 0.6));
  conc.box(xf(sp.x + W / 2 - 8, base + 3.4, sp.z - D / 2 + 7, 9, 4.4, 6));
  conc.box(xf(sp.x + W / 2 - 8, base + 5.8, sp.z - D / 2 + 7, 9.6, 0.5, 6.6));
  for (let i = 0; i < 3; i++) wallQuad(emCold(ctx, sp.x, sp.z), sp.x + W / 2 - 11 + i * 3, base + 3.7, sp.z - D / 2 + 7 + 3.05, 0, 1, 1.8, 1.3);
  const wires: number[][] = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 4; c++) {
      const gx = sp.x - W / 2 + 10 + c * ((W - 20) / 3);
      const gz = sp.z - 10 + r * 22;
      for (const sg of [-1, 1]) strut(steel, gx + sg * 5.5, base + 1.2, gz, gx + sg * 5.2, base + 11, gz, 0.3, 0.2);
      strut(steel, gx - 5.8, base + 11, gz, gx + 5.8, base + 11, gz, 0.2);
      strut(steel, gx - 5.4, base + 8.3, gz, gx + 5.4, base + 8.3, gz, 0.14);
      for (const k of [-3.6, 0, 3.6]) {
        strut3(steel, gx + k, base + 11, gz, gx + k, base + 8.4, gz, 0.1);
        for (let t = 0; t < 3; t++) steel.cyl(xf(gx + k, base + 9.1 + t * 0.7, gz), 0.36, 0.28, 0.3, 6, 'both');
      }
      wires.push([gx, base + 8.2, gz]);
    }
  }
  // bus lines between gantries along each row
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const a = wires[r * 4 + c]!;
      const b = wires[r * 4 + c + 1]!;
      for (const k of [-1.2, 0, 1.2]) strut3(steel, a[0]! + 5.8, a[1]!, a[2]! + k, b[0]! - 5.8, b[1]!, b[2]! + k, 0.1);
    }
  }
  // transformers
  for (let k = 0; k < 3; k++) {
    const tx = sp.x - 20 + k * 20;
    const tz = sp.z + D / 2 - 7;
    steel.box(xf(tx, base + 4.2, tz, 7.5, 5.6, 5.5));
    for (const f of [-1, 1]) steel.box(xf(tx + f * 4.3, base + 3.8, tz, 0.7, 4.4, 5.0));
    for (const sz of [-1.9, 0, 1.9]) steel.cyl(xf(tx, base + 7.0, tz + sz), 0.36, 0.2, 3.2, 6, 'top');
  }
  // sodium lamp poles with amber heads and halos: the whole yard glows
  const poles: Array<[number, number]> = [[-W / 2 + 2, -D / 2 + 2], [W / 2 - 2, -D / 2 + 2], [-W / 2 + 2, D / 2 - 2], [W / 2 - 2, D / 2 - 2], [0, -D / 2 + 2], [0, D / 2 - 2]];
  poles.forEach(([lx, lz]) => {
    const x = sp.x + lx;
    const z = sp.z + lz;
    strut(steel, x, base + 1.2, z, x, base + 15, z, 0.2, 0.12);
    amber.box(xf(x, base + 15.3, z, 1.6, 0.35, 0.9));
    acc.halos.add(x, base + 15.4, z, 14, rng(), HALO_SODIUM, 0, ...linRgb(AMBER, 1.1));
  });
  acc.halos.add(sp.x, base + 8, sp.z, 90, 0.5, HALO_STEADY, 0, ...linRgb(AMBER, 0.11));
  ctx.lights.add({ x: sp.x, y: base + 16, z: sp.z, color: AMBER, intensity: 2600, distance: 120, pulse: (t: number) => 0.96 + 0.04 * Math.sin(t * 5.3) });
  acc.taken.push({ x: sp.x, z: sp.z, r: 50 });
  stats.switchyards++;
}

// ───────────────────────────── arch bridge ─────────────────────────────

function bridge(ctx: BuildContext, course: Course, acc: Accum, cx: number, cz: number, yaw: number, rng: () => number): boolean {
  const L = 330;
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  // the whole span must be solid ground, far from every channel
  let top = -Infinity;
  for (let t = -L / 2; t <= L / 2; t += 22) {
    const x = cx + dx * t;
    const z = cz + dz * t;
    const h = ctx.ground.heightAt(x, z);
    if (h < -900 || course.clearance(x, z) < 90 || !isFree(acc, x, z, 20)) return false;
    top = Math.max(top, h);
  }
  const deckY = top + 14;
  const steel = steelB(ctx, cx, cz);
  const conc = concB(ctx, cx, cz);
  const amber = emAmber(ctx, cx, cz);
  const px = -dz;
  const pz = dx;
  const P = (t: number, lat: number, y: number): [number, number, number] => [cx + dx * t + px * lat, y, cz + dz * t + pz * lat];
  // deck
  const a = P(-L / 2, 0, deckY);
  const b = P(L / 2, 0, deckY);
  steel.box(xf((a[0] + b[0]) / 2, deckY, (a[2] + b[2]) / 2, 10, 1.3, L, Math.atan2(-dx, -dz) + Math.PI));
  // piers every 41 m
  for (let t = -L / 2 + 20; t < L / 2; t += 41) {
    const x = cx + dx * t;
    const z = cz + dz * t;
    const g = ctx.ground.heightAt(x, z);
    conc.box(xf(x, (g + deckY) / 2 - 0.4, z, 2.6, deckY - g + 1.2, 6.2, Math.atan2(-dx, -dz) + Math.PI));
    conc.box(xf(x, deckY - 1.4, z, 4.0, 1.2, 8.8, Math.atan2(-dx, -dz) + Math.PI));
  }
  // tied arch over the middle 190 m
  const span = 190;
  const rise = 34;
  const n = 14;
  for (const lat of [-4.8, 4.8]) {
    let prev = P(-span / 2, lat, deckY);
    for (let i = 1; i <= n; i++) {
      const t = -span / 2 + (i / n) * span;
      const y = deckY + rise * (1 - Math.pow((2 * i) / n - 1, 2));
      const q = P(t, lat, y);
      strut(steel, prev[0], prev[1], prev[2], q[0], q[1], q[2], 0.55);
      if (i < n && i % 2 === 1) {
        const d = P(t, lat, deckY + 0.6);
        strut3(steel, q[0], q[1], q[2], d[0], d[1], d[2], 0.09);
      }
      prev = q;
    }
  }
  for (const i of [3, 7, 11]) {
    const t = -span / 2 + (i / n) * span;
    const y = deckY + rise * (1 - Math.pow((2 * i) / n - 1, 2)) - 0.5;
    const l = P(t, -4.8, y);
    const r = P(t, 4.8, y);
    strut3(steel, l[0], l[1], l[2], r[0], r[1], r[2], 0.22);
  }
  // amber deck lamps on tall posts, a red lamp on each arch crown
  for (let t = -L / 2 + 14; t < L / 2; t += 40) {
    for (const lat of [-5.2, 5.2]) {
      const q = P(t, lat, deckY + 0.6);
      strut(steel, q[0], q[1], q[2], q[0], q[1] + 7.5, q[2], 0.14, 0.09);
      amber.boxAt(q[0], q[1] + 7.7, q[2], 0.9, 0.3, 0.9);
    }
  }
  const crown = P(0, 0, deckY + rise + 1.2);
  aircraftLamp(ctx, acc, crown[0], crown[1], crown[2], rng());
  acc.halos.add(cx, deckY + 6, cz, 60, 0.3, HALO_STEADY, 0, ...linRgb(AMBER, 0.06));
  acc.taken.push({ x: cx, z: cz, r: 40 });
  return true;
}
