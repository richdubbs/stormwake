/**
 * THE GEYSER LEDGE (hidden by a JUMP). Entry: jump, from a stone kicker on the right of the Great Geyser straight onto a ridge ledge.
 *
 * Clue (`geyser-ledge:beacon`): two tall stacks of basalt columns with iron fire braziers at the start of the ledge and soft steam
 * rising from a fumarole under it (the geyser that throws a boat), over the right bank, in line with the stone kicker that waits on the
 * water just before it. The braziers and their lamp make the ledge show from far down the straight and from above the kicker.
 * The ledge's own rock: where its strip overlaps the main channel (the first `deckEnd` metres) the layout is a shelf over the water, so
 * the secrets scenery builds it as a mass of columnar basalt: founded under the sea beside the main loop, broken off short where it
 * leans over the main channel. A raised lip of broken rock runs along both edges wherever the ledge stands in the open. Nothing lies in
 * or over its water but the water itself (a slab at the surface would hide it). Beyond the shelf the generic channel terrain carries
 * the route. The open lava shelf on the ledge's right is broken up with leaning column groups, scree and glowing splits, and a
 * buttress of columns closes the end of the cliff that overhangs it.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { boulder, cluster, column, talus } from '../art/geo';
import { LavaBatch, type LavaRow } from '../art/lava';
import { rock } from '../art/materials';
import { brokenSlab } from '../art/relief';
import { blocksRoute, mainClearance } from '../clear';
import { PAL } from '../common';
import { buildSprites, calderaFx, createFlameMaterial, createSteamMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';
import { addEdgePosts, addLamps, addLava, addPart, boundsOf, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const LEDGE_CLUE = 'geyser-ledge';
/** How far below the ledge's water the shelf's lips reach: past the main's own water (the ledge is about 11 m up). */
export const SHELF_DROP_M = 13.5;
export const SHELF_STEP_M = 6;
/** Depth of the shelf's underside under the ledge's own water (m): well under the troughs, so the water is what is seen on it. */
export const SOFFIT_M = 1.9;

/** Route distance up to which the ledge lies over the main channel and the secrets scenery builds the shelf: the same rows omit.ts leaves out. */
export function shelfEnd(site: SecretSite): number {
  return Math.max(30, site.geo.clearS0);
}

/** What the shelf's rock stands on (tests): pillars founded under the sea, and hanging stubs over the main channel. */
export interface ShelfInfo { piers: number; stubs: number; lowestOverMain: number }
let lastShelf: ShelfInfo | null = null;
export const ledgeShelfInfo = (): ShelfInfo | null => lastShelf;

/** How far the water ribbon of a hard-walled branch reaches past its channel (src/water SKIRT.hard). */
const WATER_SKIRT_M = 3.5;

/** The least a boat on the main loop passes under the shelf where the two channels lie over each other (m above the main water). */
export const SHELF_HEADROOM_M = 6;

/** The main loop's water height nearest a point (the channel the shelf overhangs). */
function mainWaterUnder(ctx: BuildContext, x: number, z: number): number {
  let best = Infinity;
  let y = 0;
  const q = createTrackSample();
  for (let s = 1380; s < 1780; s += 4) {
    ctx.spline.sampleAt(0, s, 0, q);
    const d = (q.cx - x) ** 2 + (q.cz - z) ** 2;
    if (d < best) { best = d; y = q.cy; }
  }
  return y;
}

/**
 * The rock the shelf is made of: not a tray on teeth but a mass. Under its water a deep soffit of broken basalt; beside the main loop
 * it stands on a forest of columns founded under the sea; where it leans out over the main channel its columns break off short, high
 * enough for a boat to run beneath. Nothing rises into either water.
 */
function buildShelfMass(ctx: BuildContext, site: SecretSite, end: number, rnd: () => number): ShelfInfo {
  const info: ShelfInfo = { piers: 0, stubs: 0, lowestOverMain: Infinity };
  // the lower presets build it of fewer, fatter columns
  const fat = ctx.quality === 'low' ? 1.5 : ctx.quality === 'medium' ? 1.3 : 1;
  const f: TrackFrame = {} as TrackFrame;
  const rows = Math.ceil(end / 2.2) + 1;
  const cols = 11;
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const s = (end * i) / (rows - 1);
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    for (let j = 0; j < cols; j++) {
      const c = (j / (cols - 1)) * 2 - 1;
      ctx.frame(site.branch, s, c * (w + WATER_SKIRT_M + 0.9), 0, f);
      const o = (i * cols + j) * 3;
      pts[o] = f.x;
      pts[o + 1] = f.y - SOFFIT_M - (1 - Math.pow(Math.abs(c), 4)) * (0.5 + fbm3(s * 0.23, c * 3.1, 5.2, 3) * 1.7);
      pts[o + 2] = f.z;
    }
  }
  ctx.frame(site.branch, end / 2, 0, 0, f);
  rock(ctx, 'basalt', f.x, f.z, f.y).grid(rows, cols, pts, { flip: true });
  // its front, facing back down the course: columns shoulder to shoulder up to just under the water, so no one looks in under it
  {
    const w = ctx.frame(site.branch, 0, 0, 0, f).halfWidth;
    for (let u = -w - WATER_SKIRT_M - 0.4; u <= w + WATER_SKIRT_M + 0.4; u += 1.35) {
      for (const back of [0.15, 1.5] as const) {
        const front = back < 1;
        // (no two alike: standing out or set back, thick or thin, broken off at their own heights, a gap here and there: packed
        // flush and cut level they drew one flat slab)
        const p = { ...ctx.frame(site.branch, back + rnd() * (front ? 1.0 : 0.5), u + (front ? (rnd() - 0.5) * 0.4 : 0.65), 0, f) };
        const radius = front ? 0.76 + rnd() * rnd() * 0.62 : 1.02 + rnd() * 0.3;
        // (right up under the water: from below the lip, any slit there showed the water's own underside as a green stripe)
        const top = p.y - (front ? 0.05 + rnd() * 0.08 : 0.1);
        const sea = mainWaterUnder(ctx, p.x, p.z);
        const overMain = mainClearance(ctx.spline, p.x, p.z) <= radius + 0.9;
        const foot = overMain ? Math.max(sea + SHELF_HEADROOM_M + 0.4 + rnd() * rnd() * 2.7, p.y - SOFFIT_M - 1.8 - rnd() * 1.6) : Math.min(ctx.ground.heightAt(p.x, p.z), sea - 3) - 2.5;
        if (front && fat === 1 && overMain) drums(ctx, p.x, p.z, p.y, foot, top, radius, f.tx, f.tz, rnd);
        else column(rock(ctx, 'basalt', p.x, p.z, p.y), p.x, foot, p.z, radius, top - foot, 0, rnd() * 1.05);
      }
    }
  }
  // broken beds jutting from that face, each its own length and height: the strata the flat column sides lacked
  if (fat === 1) {
    const q = { ...ctx.frame(site.branch, 0.3, 0, 0, f) };
    const l = Math.hypot(q.tx, q.tz) || 1;
    for (let u = -q.halfWidth - 1.6; u <= q.halfWidth + 1.6; u += 3.4 + rnd() * 2.6) {
      const p = { ...ctx.frame(site.branch, 0.3, u, 0, f) };
      const out = 0.75 + rnd() * 0.45;
      brokenSlab(rock(ctx, rnd() < 0.4 ? 'ash' : 'basalt', p.x, p.z, p.y), p.x - (q.tx / l) * out, p.y - 1.1 - rnd() * 2.3, p.z - (q.tz / l) * out, 1.3 + rnd() * 1.5, 0.5 + rnd() * 0.45, 0.9 + rnd() * 0.5, Math.atan2(-q.rz, q.rx) + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.24, rnd);
    }
  }
  // the columns under it, in staggered rows
  let row = 0;
  for (let s = 1.1; s < end; s += 2.2 * fat, row++) {
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    for (let u = -w - 2.4 + (row % 2) * 1.2 * fat; u <= w + 2.5; u += 2.4 * fat) {
      const p = { ...ctx.frame(site.branch, s + (rnd() - 0.5) * 0.7, u + (rnd() - 0.5) * 0.5, 0, f) };
      const radius = (1.16 + rnd() * 0.42) * fat;
      const top = p.y - SOFFIT_M - 0.35;
      const sea = mainWaterUnder(ctx, p.x, p.z);
      if (mainClearance(ctx.spline, p.x, p.z) > radius + 0.9) {
        // beside the main: down to the ground, and well under the sea where the ground lies deeper still
        const foot = Math.min(ctx.ground.heightAt(p.x, p.z), sea - 3) - 2.5;
        column(rock(ctx, 'basalt', p.x, p.z, sea), p.x, foot, p.z, radius, top - foot, 0, rnd() * 1.05);
        info.piers++;
      } else {
        const low = Math.max(sea + SHELF_HEADROOM_M + 0.35, top - 0.9 - rnd() * rnd() * 3.4 - fbm3(p.x * 0.11, p.z * 0.11, 1.7, 2) * 1.6);
        if (low > top - 0.4) continue;
        const g = rock(ctx, 'basalt', p.x, p.z, p.y);
        column(g, p.x, low, p.z, radius, top - low, 0, rnd() * 1.05);
        // its broken foot: a blunt knob, never a needle
        if (fat === 1) boulder(g, p.x, low + 0.1, p.z, radius * 0.8, 0.45 + rnd() * 0.35, radius * 0.8, Math.floor(rnd() * 4), rnd() * 6);
        info.stubs++;
        info.lowestOverMain = Math.min(info.lowestOverMain, low - 0.7 - sea);
      }
    }
  }
  return info;
}

/**
 * A column of the shelf's open face in two drums, the lower one slimmer and set off its axis, so a ragged joint with its shadow
 * crosses the face at a different height on every column; some are weathered pale.
 */
function drums(ctx: BuildContext, x: number, z: number, deck: number, foot: number, top: number, radius: number, tx: number, tz: number, rnd: () => number): void {
  const g = rock(ctx, rnd() < 0.24 ? 'ash' : 'basalt', x, z, deck);
  const cut = foot + (top - foot) * (0.3 + rnd() * 0.45);
  const yaw = rnd() * 1.05;
  const off = (rnd() - 0.5) * 0.5;
  const l = Math.hypot(tx, tz) || 1;
  column(g, x, cut - 0.15, z, radius, top - cut + 0.15, 0, yaw);
  column(g, x + (tx / l) * off, foot, z + (tz / l) * off, radius * (0.74 + rnd() * 0.16), cut - foot, Math.floor(rnd() * 4), yaw + 0.5);
  // (its lower end: a blunt knob, so no one looks up into an open prism)
  boulder(g, x + (tx / l) * off, foot + 0.12, z + (tz / l) * off, radius * 0.66, 0.34 + rnd() * 0.3, radius * 0.66, Math.floor(rnd() * 4), rnd() * 6);
}

/** A raised lip of broken rock along both edges of the ledge wherever it stands in the open, so its water is never a bare ribbon. */
function buildRim(ctx: BuildContext, site: SecretSite, rnd: () => number): void {
  const f: TrackFrame = {} as TrackFrame;
  const length = ctx.spline.length(site.branch);
  const fat = ctx.quality === 'low' ? 1.7 : ctx.quality === 'medium' ? 1.4 : 1;
  for (const side of [-1, 1] as const) {
    let row = 0;
    for (let s = 1; s < length - 52; s += 1.62 * fat, row++) {
      const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
      const radius = (0.84 + rnd() * rnd() * 0.72) * fat;
      // out past the water ribbon's own skirt, which otherwise hangs beyond the rock as a flat green strip
      const p = { ...ctx.frame(site.branch, s, side * (w + WATER_SKIRT_M + radius * 0.35 + (row % 2) * 0.3 + rnd() * rnd() * 0.8), 0, f) };
      const sea = mainWaterUnder(ctx, p.x, p.z);
      const overMain = mainClearance(ctx.spline, p.x, p.z) < radius + 0.9;
      // down where the ledge comes back to the main loop it must not stand in the main's water
      if (overMain && p.y - sea < SHELF_HEADROOM_M + 3.2) continue;
      // (built even where the land's own faces stand higher: from outside, those faces turn away and the water shows through)
      const ground = ctx.ground.heightAt(p.x, p.z);
      if (blocksRoute(ctx, p.x, p.y + 0.5, p.z, radius * 0.8)) continue;
      const top = p.y + 0.55 + rnd() * rnd() * 1.15;
      const foot = overMain ? Math.max(sea + SHELF_HEADROOM_M + 0.4 + rnd() * rnd() * 2.7, p.y - SOFFIT_M - 1.4 - rnd() * 2.6) : Math.max(p.y - 20, Math.min(ground, sea - 3) - 2.5);
      const g = rock(ctx, 'basalt', p.x, p.z, p.y);
      if (fat === 1 && overMain) drums(ctx, p.x, p.z, p.y, foot, top, radius, f.tx, f.tz, rnd);
      else column(g, p.x, foot, p.z, radius, top - foot, Math.floor(rnd() * 4), rnd() * 1.05);
      if (fat === 1 && row % 5 === 2) boulder(g, p.x, top - 0.25, p.z, radius * 0.9, 0.5 + rnd() * 0.4, radius * 0.9, Math.floor(rnd() * 4), rnd() * 6);
      // (a broken bed jutting from the hanging face here and there)
      if (fat === 1 && overMain && row % 3 === 1) {
        const q = ctx.frame(site.branch, s, side * (w + WATER_SKIRT_M + radius * 0.8 + 0.75), 0, f);
        if (!blocksRoute(ctx, q.x, q.y + 0.5, q.z, 0.8)) brokenSlab(rock(ctx, rnd() < 0.4 ? 'ash' : 'basalt', q.x, q.z, q.y), q.x, q.y - 1 - rnd() * 2.2, q.z, 1.3 + rnd() * 1.5, 0.5 + rnd() * 0.45, 0.9 + rnd() * 0.5, Math.atan2(-q.tz, q.tx) + (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.22, rnd);
      }
    }
  }
}

/** Route distances of the open shelf on the ledge's right, and of the cliff end that overhangs past it. */
export const BANK_S0 = 12;
export const BANK_S1 = 112;
/** How far over the ledge's water a surface still counts as the ground a stack stands on (higher than that is the cliff overhead). */
const BANK_ROOF_M = 9;
/** [route distance, metres past the ledge's edge, top over the ledge's water]: stacks that carry the overhanging end of the cliff. */
const BUTTRESS: ReadonlyArray<readonly [number, number, number]> = [[91, 6.5, 12], [86, 11, 19], [82, 15.5, 27], [78, 20.5, 32], [94, 13, 22]];

/**
 * The open lava shelf right of the ledge was one flat cracked plain with a ruled step across it. Stood on it: groups of leaning basalt
 * columns, taller away from the water, scree about their feet and split ground that glows between them. Where the cliff beyond ended
 * in a sheer cut hanging over the water, stacks of columns now climb up under it.
 */
function buildBank(ctx: BuildContext, site: SecretSite, rnd: () => number): void {
  const fat = ctx.quality === 'low' ? 1.7 : ctx.quality === 'medium' ? 1.4 : 1;
  const f: TrackFrame = {} as TrackFrame;
  /** The shelf under a point, never the cliff that overhangs it; `deck` is the ledge's water there. */
  const floor = (x: number, z: number, deck: number): number => {
    // (the terrain's own sampler can ask for a surface under a height; a plain one can only give the highest)
    const sampler = ctx.ground as typeof ctx.ground & { heightBelow?(x: number, z: number, yMax: number): number };
    const h = sampler.heightBelow ? sampler.heightBelow(x, z, deck + BANK_ROOF_M) : sampler.heightAt(x, z);
    return h > -999 && h <= deck + BANK_ROOF_M ? h : deck - 8;
  };
  /** A group of columns about a point: a leader topping out at `crest` and its companions, each rooted in the shelf where it stands. */
  const group = (x: number, z: number, deck: number, crest: number, girth: number, count: number): void => {
    const g = rock(ctx, 'basalt', x, z);
    const turn = rnd() * 6.28;
    for (let i = 0; i < count; i++) {
      const radius = girth * (i === 0 ? 1 : 0.55 + rnd() * 0.35);
      const a = turn + i * 2.4;
      const d = i === 0 ? 0 : girth * (1.15 + rnd() * 0.8);
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      const y = floor(px, pz, deck) - 1.3;
      const tall = Math.max(1.4, crest - y) * (i === 0 ? 1 : 0.4 + rnd() * 0.5);
      column(g, px, y, pz, radius, tall, Math.floor(rnd() * 4), rnd() * 1.05, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2);
    }
  };
  // [metres past the edge, spread, least crest over the ledge's water, extra crest]
  const lanes = [[5.5, 3.5, -1.2, 4.2], [15, 8, 0.4, 7.5], [31, 14, 1.2, 11], [56, 30, 3, 13]] as const;
  let k = 0;
  for (let s = BANK_S0; s < BANK_S1; s += 7 * fat, k++) {
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    lanes.forEach(([off, spread, lo, extra], j) => {
      if ((j === 2 && k % 2 === 1) || (j === 3 && (k % 3 !== 1 || fat > 1)) || rnd() < 0.14) return;
      const p = { ...ctx.frame(site.branch, s + (rnd() - 0.5) * 5.5, w + off + rnd() * spread, 0, f) };
      const ground = floor(p.x, p.z, p.y);
      if (blocksRoute(ctx, p.x, ground + 1, p.z, 3.8)) return;
      group(p.x, p.z, p.y, p.y + lo + rnd() * rnd() * extra, (1.25 + j * 0.32 + rnd() * 0.5) * (fat > 1 ? 1.2 : 1), fat > 1.5 ? 2 : 3 + Math.floor(rnd() * 2.2));
      if (j < 2) talus(rock(ctx, 'basalt', p.x, p.z), p.x, ground - 0.25, p.z, 4.2, fat > 1 ? 3 : 4, 0.95, rnd);
    });
  }
  for (const [s, off, top] of BUTTRESS) {
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    const p = { ...ctx.frame(site.branch, s, w + off, 0, f) };
    if (blocksRoute(ctx, p.x, p.y + 1, p.z, 3)) continue;
    group(p.x, p.z, p.y, p.y + top, (2.2 + rnd() * 0.6) * (fat > 1 ? 1.15 : 1), fat > 1.5 ? 3 : 5);
    talus(rock(ctx, 'basalt', p.x, p.z), p.x, floor(p.x, p.z, p.y) - 0.3, p.z, 5, 4, 1.35, rnd);
  }
  // the split ground between them: jagged open cracks wandering over the shelf
  const lava = new LavaBatch();
  const cracks = fat > 1.5 ? 7 : 13;
  for (let c = 0; c < cracks; c++) {
    const s0 = BANK_S0 + ((c + rnd() * 0.8) / cracks) * (BANK_S1 - BANK_S0);
    const w = ctx.frame(site.branch, s0, 0, 0, f).halfWidth;
    const start = ctx.frame(site.branch, s0, w + 8 + rnd() * 30, 0, f);
    let x = start.x;
    let z = start.z;
    let heading = rnd() * 6.28;
    const steps = fat > 1 ? 7 : 11;
    const rows: LavaRow[] = [];
    const girth = 0.32 + rnd() * 0.45;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = floor(x, z, start.y) + 0.16;
      if (blocksRoute(ctx, x, y, z, 1)) break;
      const width = girth * Math.sin(Math.PI * (0.08 + t * 0.86)) * (0.65 + rnd() * 0.7);
      const sx = -Math.sin(heading) * width;
      const sz = Math.cos(heading) * width;
      rows.push({ x, y, z, sx, sy: floor(x + sx, z + sz, start.y) + 0.16 - y, sz, along: i * 1.9 + c * 7, heat: 0.95 - Math.abs(t - 0.5) * 0.5 });
      heading += (rnd() - 0.5) * 1.5;
      x += Math.cos(heading) * 1.9 * fat;
      z += Math.sin(heading) * 1.9 * fat;
    }
    if (rows.length > 3) lava.ribbon(rows, 3, 2);
  }
  addLava(ctx, new Map([['crack', lava]]), 'caldera:magma:shelf', 560);
}

export function buildLedge(ctx: BuildContext, site: SecretSite): void {
  const fx = calderaFx(ctx);
  const g = site.geo;
  const end = shelfEnd(site);
  const rnd = ctx.rng('secret:ledge');

  const mass = buildShelfMass(ctx, site, end, rnd);
  buildRim(ctx, site, rnd);
  buildBank(ctx, site, ctx.rng('secret:ledge:bank'));
  lastShelf = mass;

  // ───── the beacon: two column stacks with fire braziers, and the breathing fumarole under the lip ─────
  const at = routePoint(ctx.spline, site.branch, 14, 0, 0);
  const w0 = ctx.frame(site.branch, 14, 0, 0).halfWidth;
  const rx = Math.cos(at.yaw);
  const rz = -Math.sin(at.yaw);
  const group = new THREE.Group();
  nameGroup(group, LEDGE_CLUE, 'beacon');
  const flames: SpriteSeed[] = [];
  for (const side of [-1, 1]) {
    const x = at.x + rx * side * (w0 + 3.2);
    const z = at.z + rz * side * (w0 + 3.2);
    const keep = (px: number, pz: number): boolean => blocksRoute(ctx, px, at.y + 1, pz, 0.4);
    const foot = side > 0 ? Math.min(at.y - 6, ctx.ground.heightAt(x, z) - 1) : at.y - 7;
    const kit = rock(ctx, 'basalt', x, z, at.y);
    cluster(kit, x, Math.max(foot, at.y - 26), z, 2.1, at.y + 10.5 - Math.max(foot, at.y - 26), rnd, { col: 0.75, taper: 0.7, jitter: 0.14, skip: keep, crown: -0.2 });
    if (mainClearance(ctx.spline, x, z) > 2) talus(kit, x, at.y - 0.4, z, 2.4, 5, 0.8, rnd);
    const iron = ctx.kit.surface('rustSteel', x, z, false);
    iron.cylAt(x, at.y + 10, z, 0.8, 1.9, 1.3, 9, 'bottom');
    iron.cylAt(x, at.y + 11.3, z, 2.0, 2.1, 0.28, 9, 'none');
    ctx.kit.emissive('#ffcf7a', 3.0, x, z).sphere(xf(x, at.y + 11.35, z, 1.2, 0.95, 1.2), 7, 4);
    ctx.kit.emissive(PAL.magmaHot, 2.4, x, z).cylAt(x, at.y + 6.4, z, 1.9, 1.9, 0.18, 10, 'none');
    for (let i = 0; i < 10; i++) flames.push({ x: x + (rnd() - 0.5), y: at.y + 11.6, z: z + (rnd() - 0.5), vx: 0.35, vy: 2.4 + rnd() * 1.8, vz: 0.2, size: 1.3 + rnd() * 1.5, life: 0.9 + rnd() * 0.7, phase: rnd(), seed: rnd() });
  }
  const flameGeo = buildSprites(flames, 6);
  group.add(spriteMesh(ctx, `${LEDGE_CLUE}:braziers`, flameGeo, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 }));
  const steam: SpriteSeed[] = [];
  const vx = at.x - rx * (w0 + 6);
  const vz = at.z - rz * (w0 + 6);
  for (let i = 0; i < 26; i++) {
    steam.push({ x: vx + (rnd() - 0.5) * 3, y: at.y - SHELF_DROP_M + 2.5, z: vz + (rnd() - 0.5) * 3, vx: 0.8 + rnd() * 0.8, vy: 3.6 + rnd() * 2.6, vz: 0.4 + rnd() * 0.4, size: 2.4 + rnd() * 3, life: 5 + rnd() * 3, phase: (i + rnd()) / 26, seed: rnd() });
  }
  const steamGeo = buildSprites(steam, 10);
  group.add(spriteMesh(ctx, `${LEDGE_CLUE}:steam`, steamGeo, shared(fx, 'steam:ledge', () => createSteamMaterial(fx, { base: [1.4, 1.05, 0.85], top: [0.82, 0.82, 0.86], alpha: 0.32 }, 'caldera:ledgeSteam')), { renderOrder: 7 }));
  addPart(ctx, group, 560);
  ctx.addDynamic({ update() {}, dispose() {}, bounds: boundsOf([], 560) });

  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: at.x, y: at.y + 9, z: at.z, color: '#ffb25a', intensity: 700, distance: 90 });
  addLamps(ctx, site, [0.3, 0.55, 0.8], 6);
  // half way along, the cavern's hill leans out over the ledge: a warm light beneath it shows it as rock overhead, not a black shape
  const under = routePoint(ctx.spline, site.branch, g.length * 0.47, 0, 0);
  ctx.lights.add({ x: under.x, y: under.y + 3.5, z: under.z, color: '#ff7a2e', intensity: 620, distance: 38 });
}
