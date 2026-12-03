/**
 * CALDERA ABYSS ramps (the course's own look for layout.ramps; position, size and physics are the layout's). Every ramp's top surface
 * lies on its physics wedge (never above it, never more than a few centimetres under: tests/caldera-scenery samples it) and nothing of
 * a ramp stands more than 2.6 m beside the wedge, so no ramp ever walls off the channel:
 *
 *   stone    a tongue of young lava that has set: bowed ropes standing between deep creases, heat lying in them, molten channels
 *            running down it, chevrons of open fissure, rounded blocks shed down ragged flanks into the sea, a front that runs on
 *            under the water, a lip that glows in broken runs of unlike length, an iron lamp at each corner
 *   reef     the same flow with a sulfur crust down one flank
 *   railcar  (after the collapse) a fallen section of the derrick: deck plates on a twisted truss, its foot bent under the water,
 *            burning at its torn end
 *
 * A ramp with a catastrophe is a group shown once that catastrophe has hit; the others are merged into the static chunks.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { RampDef } from '../../../../core/types';
import { createRampPose, type RampPose } from '../../../ramps';
import { LFrame } from '../../dynamic/propGeo';
import { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { boulder, column, mast, MatBatch, pipe } from '../art/geo';
import { LavaBatch, type LavaRow } from '../art/lava';
import { rock, rockMaterial, objectShadows } from '../art/materials';
import { PAL } from '../common';
import { buildSprites, calderaFx, createFlameMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';

/** Widest a ramp's dressing reaches beside the wedge (m). */
export const RAMP_SHOULDER_M = 2.6;

interface R {
  ctx: BuildContext;
  def: RampDef;
  pose: RampPose;
  F: LFrame;
  rnd: () => number;
  W: number; L: number; H: number;
  /** Height of the physics plane at local z (clamped to the wedge). */
  top(z: number): number;
}

/** Geometry targets of one ramp: static chunks for the standing ones, a hidden group for the catastrophe ones. */
interface Out {
  rock(look: 'basalt' | 'sulfur' | 'obsidian' | 'flow'): GeoBuilder;
  surface(kind: 'rustSteel' | 'paintedSteel' | 'hazard'): GeoBuilder;
  glow(color: string, intensity: number): GeoBuilder;
}

const _v = new THREE.Vector3();
const world = (r: R, x: number, y: number, z: number): [number, number, number] => {
  r.F.point(x, y, z, _v);
  return [_v.x, _v.y, _v.z];
};

/** How deep the skirt of a ramp reaches under the still water (m): further than any trough of the course. */
export const RAMP_SKIRT_M = 3.0;

/** A grid lying on the wedge plane over x0..x1, z0..z1; `drop` pushes vertices under the plane (never above). */
function plate(r: R, g: GeoBuilder, x0: number, x1: number, z0: number, z1: number, under: number, drop: (x: number, z: number) => number, cell = 1.1, cellZ = cell): void {
  const cols = Math.max(2, Math.ceil((x1 - x0) / cell) + 1);
  const xs: number[] = [];
  for (let j = 0; j < cols; j++) xs.push(x0 + ((x1 - x0) * j) / (cols - 1));
  deckGrid(r, g, () => xs, z0, z1, under, drop, cellZ);
}

/** The same with the columns of every row given by `xsAt` (the same count in every row): the edges of a groove can follow it. */
function deckGrid(r: R, g: GeoBuilder, xsAt: (z: number) => readonly number[], z0: number, z1: number, under: number, drop: (x: number, z: number) => number, cellZ: number): void {
  const rows = Math.max(2, Math.ceil((z1 - z0) / cellZ) + 1);
  const cols = xsAt(z0).length;
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const z = z0 + ((z1 - z0) * i) / (rows - 1);
    const xs = xsAt(z);
    for (let j = 0; j < cols; j++) {
      const x = xs[j]!;
      const k = (i * cols + j) * 3;
      pts[k] = x; pts[k + 1] = r.top(z) - under - Math.max(0, drop(x, z)); pts[k + 2] = z;
    }
  }
  g.waterY = r.pose.y;
  // rows run toward +z (down the ramp), columns toward +x: the front face is x × z = -y, so the grid is flipped to face up
  g.grid(rows, cols, pts, { flip: true }, r.F.base);
}

/** Smooth noise in -1..1 along one direction (for broken outlines). */
const wob = (a: number, b: number): number => (fbm3(a, b, 0.37, 3) - 0.5) * 2.6;

/** A glowing channel running down the flow: its centre at local z. */
interface Channel { x: number; amp: number; k: number; phase: number; amp2: number; k2: number; phase2: number }
const channelX = (c: Channel, z: number): number => c.x + Math.sin(z * c.k + c.phase) * c.amp + Math.sin(z * c.k2 + c.phase2) * c.amp2;
const CHANNEL_HALF = 0.62;
const CHANNEL_DEEP = 0.11;

function channelsFor(r: R): Channel[] {
  const n = r.W > 40 ? 5 : r.W > 19 ? 2 : 1;
  const out: Channel[] = [];
  for (let i = 0; i < n; i++) {
    const lane = r.W / (n + 1);
    out.push({
      x: -r.W / 2 + lane * (i + 1) + (r.rnd() - 0.5) * lane * 0.3, amp: 0.5 + r.rnd() * 0.65, k: 0.19 + r.rnd() * 0.14, phase: r.rnd() * 6.28,
      // a second, shorter kink: one slow sine alone ran the streams up a wide deck like painted lane lines
      amp2: Math.min(0.38, lane * 0.055) * (0.6 + r.rnd() * 0.4), k2: 0.66 + r.rnd() * 0.36, phase2: r.rnd() * 6.28,
    });
  }
  return out;
}

const ROPE_PERIOD = 2.45;
/** How much coarser the lower presets cut a flow. */
const leanness = (ctx: BuildContext): number => (ctx.quality === 'low' ? 2.2 : ctx.quality === 'medium' ? 1.6 : ctx.quality === 'high' ? 1.18 : 1);
/** How far a rope's trough bows down the slope at place t (0..1) across its lane. */
const ropeBow = (r: R, x: number, z: number, t: number): number => Math.sin(t * Math.PI) * 1.5 + wob(x * 0.42 + r.pose.x, z * 0.2) * 0.45;

/** Where the rows of a flow's deck stand within one rope, measured on from its crease (m): close together where the crease turns. */
const ropeSteps = (lean: number): readonly number[] =>
  lean >= 2 ? [0, 0.55] : lean >= 1.5 ? [0, 0.4, 2.05] : lean >= 1.2 ? [0, 0.2, 0.95, 2.15] : lean > 1 ? [0, 0.15, 0.6, 1.5, 2.28] : [0, 0.13, 0.42, 1.1, 1.85, 2.31];
const ropeDeep = (x: number, z: number): number => 0.1 + 0.12 * Math.max(0, Math.min(1, wob(x * 0.23 + 3.1, z * 0.19) + 0.45));

/** One crease of a flow's deck as the mesh has it: a point and a depth for every column. */
interface Crease { n: number; x: number[]; z: number[]; deep: number[] }
interface Deck { creases: Crease[]; lanes: ReadonlyArray<readonly [number, number]> }

/**
 * The deck of a young flow: ropes bowed down the slope between the channels, grooves cut under the plane (never over it). The rows of
 * the mesh bend with the ropes, so every crease is a clean fold in the surface and not a blur between two straight rows.
 */
function flowDeck(r: R, g: GeoBuilder, channels: readonly Channel[]): Deck {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const edges = (z: number): number[] => {
    const marks = [-hw];
    for (const c of channels) {
      const x = channelX(c, z);
      marks.push(x - CHANNEL_HALF, x - CHANNEL_HALF * 0.55, x, x + CHANNEL_HALF * 0.55, x + CHANNEL_HALF);
    }
    marks.push(hw);
    return marks;
  };
  // the open lanes between the channels are cut into a fixed number of columns each, so the grid stays regular
  const base = edges(0);
  const cuts: number[] = [];
  const lean = leanness(r.ctx);
  for (let k = 0; k < base.length - 1; k++) cuts.push(k % 5 === 0 ? Math.max(2, Math.round((base[k + 1]! - base[k]!) / ((r.W > 40 ? 2.3 : 1.55) * lean))) : 1);
  const xsAt = (z: number): number[] => {
    const m = edges(z);
    const xs = [m[0]!];
    for (let k = 0; k < m.length - 1; k++) for (let n = 1; n <= cuts[k]!; n++) xs.push(m[k]! + ((m[k + 1]! - m[k]!) * n) / cuts[k]!);
    return xs;
  };
  const lanes: Array<readonly [number, number]> = [];
  for (let k = 0, j = 0; k < cuts.length; j += cuts[k]!, k++) if (k % 5 === 0) lanes.push([j, j + cuts[k]!]);
  const cols = xsAt(0).length;
  /** How far across its open lane a column stands (0 for the columns of a channel). */
  const across = new Array<number>(cols).fill(0);
  for (const [a, b] of lanes) for (let j = a; j <= b; j++) across[j] = (j - a) / (b - a);

  const drop = (x: number, z: number, rope: number): number => {
    let groove = 0;
    for (const c of channels) {
      const d = Math.abs(x - channelX(c, z)) / CHANNEL_HALF;
      if (d < 1) groove = Math.max(groove, CHANNEL_DEEP * Math.min(1, (1 - d) * 2.2));
    }
    const crumb = Math.max(0, wob(x * 0.7 + r.pose.z * 0.1, z * 0.85) - 0.12) * 0.05;
    return groove > 0 ? Math.max(groove, rope * 0.5) : rope + crumb;
  };

  const rows: number[][] = [];
  /**
   * The water line each vertex tells the rock about. The rock's own wetting and tide bands then lie ALONG the ropes: wet and dark
   * down in the creases, dry and a shade paler on the backs, so the ropes read in the flat dusk light.
   */
  const waters: number[][] = [];
  const waterUnder = (y: number, share: number): number => r.pose.y + y - Math.min(1.92 - 1.8 * Math.pow(share, 0.75), Math.max(0.12, y + 0.95));
  const creases: Crease[] = [];
  const row = (zOf: (x: number, j: number) => number, share: number, n: number | null): void => {
    const pts: number[] = [];
    const water: number[] = [];
    const crease: Crease | null = n === null ? null : { n, x: [], z: [], deep: [] };
    let inside = false;
    const nominal = xsAt(0);
    for (let j = 0; j < cols; j++) {
      const raw = zOf(nominal[j]!, j);
      const z = Math.max(-hl, Math.min(hl, raw));
      if (raw > -hl && raw < hl) inside = true;
      const x = xsAt(z)[j]!;
      const deep = ropeDeep(x, z);
      const y = r.top(z) - 0.002 - Math.max(0, drop(x, z, deep * share));
      pts.push(x, y, z);
      water.push(waterUnder(y, share));
      if (crease) { crease.x.push(x); crease.z.push(raw); crease.deep.push(deep); }
    }
    if (inside) { rows.push(pts); waters.push(water); }
    if (crease) creases.push(crease);
  };
  const endRow = (z: number): void => {
    const pts: number[] = [];
    for (const x of xsAt(z)) pts.push(x, r.top(z) - 0.002 - Math.max(0, drop(x, z, ropeDeep(x, z) * 0.3)), z);
    rows.push(pts);
    waters.push(xsAt(z).map((_, j) => waterUnder(pts[j * 3 + 1]!, 0.3)));
  };
  endRow(-hl);
  const steps = ropeSteps(lean);
  for (let n = Math.floor((-hl - 2.6) / ROPE_PERIOD); n * ROPE_PERIOD < hl + 0.8; n++) {
    for (const step of steps) {
      const z0 = n * ROPE_PERIOD + step;
      const share = 1 - Math.sqrt(Math.abs(Math.sin((step / ROPE_PERIOD) * Math.PI)));
      row((x, j) => z0 + ropeBow(r, x, z0, across[j]!), share, step === 0 ? n : null);
    }
  }
  endRow(hl);
  const pts = new Float32Array(rows.length * cols * 3);
  const waterYs = new Float32Array(rows.length * cols);
  rows.forEach((v, i) => { pts.set(v, i * cols * 3); waterYs.set(waters[i]!, i * cols); });
  g.waterY = r.pose.y;
  g.grid(rows.length, cols, pts, { flip: true, waterYs }, r.F.base);
  return { creases, lanes };
}

/** The molten stream in each channel: a ribbon lying in the groove, under the plane, breaking up toward its foot. */
function channelLava(r: R, lava: LavaBatch, channels: readonly Channel[]): void {
  const hl = r.L / 2;
  channels.forEach((c, k) => {
    const rows: LavaRow[] = [];
    const n = Math.max(8, Math.ceil(r.L / 1.2));
    const z0 = -hl + 0.7;
    const z1 = hl - 1.2 - r.rnd() * r.L * 0.22;
    // no two streams alike: one runs full, its neighbour half crusted over, each with a stretch that has all but frozen
    const girth = 0.58 + r.rnd() * 0.6;
    const frozen = 0.2 + r.rnd() * 0.55;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const z = z0 + (z1 - z0) * t;
      const x = channelX(c, z);
      const skin = Math.exp(-(((t - frozen) / 0.09) ** 2));
      const w = 0.4 * girth * (0.8 + 0.25 * Math.sin(i * 1.7 + k) + wob(z * 0.9, k * 3.1 + r.pose.x) * 0.2) * (1 - Math.max(0, t - 0.7) * 1.8) * (1 - skin * 0.62);
      const p = world(r, x, r.top(z) - 0.062, z);
      const q = world(r, x + w, r.top(z) - 0.062, z);
      rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: z - z0 + k * 9, heat: (0.86 - t * 0.26) * (1 - skin * 0.5) });
    }
    lava.ribbon(rows, 3, 3);
    // spurs breaking out of the stream and running on down the deck, slantwise
    for (let j = 0; j < 1; j++) {
      const from = z0 + (z1 - z0) * (0.08 + r.rnd() * 0.7);
      const side = r.rnd() < 0.5 ? -1 : 1;
      const reach = 0.8 + r.rnd() * 1.6;
      const run = 1.1 + r.rnd() * 2.4;
      const spur: LavaRow[] = [];
      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        const z = Math.min(hl - 0.6, from + run * t);
        const kink = i === 0 ? 0 : (r.rnd() - 0.5) * 0.5;
        const x = Math.max(-r.W / 2 + 0.4, Math.min(r.W / 2 - 0.55, channelX(c, from) + side * (CHANNEL_HALF * 0.8 + reach * t) + kink));
        const w = 0.15 * (1 - t * 0.72);
        const p = world(r, x, r.top(z) + 0.015, z);
        const q = world(r, x + w, r.top(z) + 0.015, z);
        spur.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: run * t + k * 5 + j * 3, heat: 0.8 - t * 0.28 });
      }
      lava.ribbon(spur, 3, 2);
    }
  });
}

/** How far the crust of a flow breaks out past the deck's edge on one side at local z: lobes and bites, never a ruled line. */
function crustReach(r: R, side: -1 | 1, z: number): number {
  const s = r.pose.x * 0.31 + side * 7.7;
  const reach = 0.08 + Math.min(1.75, Math.max(0, wob(z * 0.27, s + 51) + 0.3) * 1.5 + Math.max(0, wob(z * 0.92, s + 71) + 0.05) * 0.62);
  // down at the entry the crust lies in the wash: it stays tight there, or the surf draws a broad white apron round it
  return reach * Math.min(1, 0.3 + Math.max(0, r.top(z) - 0.1) * 1.2);
}

/**
 * The broken flanks of a flow: the ragged crust past the deck's own edge, the undercut below it, toes of rubble, and on to far under
 * the water: no cut vertical side, and no trough shows a hem. Never further out than the shoulder.
 */
function flank(r: R, crust: GeoBuilder, g: GeoBuilder, side: -1 | 1): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const z0 = -hl;
  const z1 = hl + 1.6;
  const n = Math.ceil((z1 - z0) / (0.7 * leanness(r.ctx))) + 1;
  const top = new Float32Array(n * 3 * 3);
  const P = 7;
  const pts = new Float32Array(n * P * 3);
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * i) / (n - 1);
    const t = z <= hl ? r.top(z) : -(z - hl) * 0.5;
    const s = r.pose.x * 0.31 + side * 7.7;
    const a = wob(z * 0.55, s);
    const b = wob(z * 0.34, s + 13);
    const c = wob(z * 0.9, s + 29);
    const reach = crustReach(r, side, z);
    const edgeY = t - 0.1 - Math.max(0, wob(z * 1.3, s + 5)) * 0.16;
    const rows: ReadonlyArray<readonly [number, number]> = [[0, t - 0.003], [reach * 0.55, t - 0.035 - Math.max(0, c) * 0.06], [reach, edgeY]];
    rows.forEach(([out, y], j) => {
      const k = (i * 3 + j) * 3;
      top[k] = side * (hw + out); top[k + 1] = y; top[k + 2] = z;
    });
    const clamp = (v: number): number => Math.max(0, Math.min(RAMP_SHOULDER_M - 0.08, v));
    const out2 = clamp(reach - 0.14);
    // spurs of rubble that shoal out into the sea, and bites between them where the flank drops straight into deep water
    const spur = Math.max(0, Math.min(1, wob(z * 0.6, s + 37) * 1.6 + 0.3));
    const out4 = clamp(0.62 + (Math.max(reach, 1.3) + 0.35 + b * 0.5 + c * 0.3 - 0.62) * spur);
    const y2 = edgeY - 0.3 - Math.abs(a) * 0.25;
    // a spur's toe lies just awash; in a bite it is far down: the surf comes in patches, never as one band round the ramp
    const y4 = Math.min(y2 - 0.4, -1.9 + (1.45 + a * 0.3) * spur);
    // the face between: blocks about a metre long standing proud or set back, so a tall flank is broken rock in uprights
    const block = (k: number): number => wob(Math.floor(z * 1.05 + k * 0.37) * 3.71, s + k * 11);
    const mid = (f: number, k: number): readonly [number, number] => [clamp(out2 + (out4 - out2) * f * 0.7 + block(k) * 0.62), y2 + (y4 - y2) * f + block(k + 3) * Math.min(0.45, (y2 - y4) * 0.14)];
    const profile: ReadonlyArray<readonly [number, number]> = [[reach, edgeY], [out2, y2], mid(0.3, 1), mid(0.36, 2), mid(0.72, 2), [out4, y4], [Math.min(out4, 1.1), -RAMP_SKIRT_M]];
    profile.forEach(([out, y], j) => {
      const k = (i * P + j) * 3;
      pts[k] = side * (hw + out);
      pts[k + 1] = y;
      pts[k + 2] = z + (j === 0 || j === P - 1 ? 0 : wob(z * 1.7, j * 3.1 + s) * 0.28);
    });
  }
  crust.waterY = r.pose.y;
  crust.grid(n, 3, top, { flip: side > 0 }, r.F.base);
  g.waterY = r.pose.y;
  // columns run out and down, rows toward +z: on the +x side that winds inward unless it is flipped
  g.grid(n, P, pts, { flip: side > 0 }, r.F.base);
}

/** The broken edge of the crust jutting past the lip. */
function lipCrust(r: R, g: GeoBuilder): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const m = Math.max(5, Math.ceil(r.W / 0.9) + 1);
  const pts = new Float32Array(m * 3 * 3);
  for (let i = 0; i < m; i++) {
    const x = -hw + (r.W * i) / (m - 1);
    const reach = 0.15 + Math.max(0, wob(x * 0.75, r.pose.z * 0.21) + 0.2) * 1.25 + (i % 2) * 0.16;
    const rows: ReadonlyArray<readonly [number, number]> = [[reach, r.H - 0.2 - reach * 0.22], [reach * 0.55, r.H - 0.05], [0, r.H - 0.003]];
    rows.forEach(([out, y], j) => {
      const k = (i * 3 + j) * 3;
      pts[k] = x; pts[k + 1] = y; pts[k + 2] = -hl - out;
    });
  }
  // columns toward +x, rows toward +z: seen from above like the deck
  const swapped = new Float32Array(3 * m * 3);
  for (let j = 0; j < 3; j++) for (let i = 0; i < m; i++) swapped.set(pts.subarray((i * 3 + j) * 3, (i * 3 + j) * 3 + 3), (j * m + i) * 3);
  g.waterY = r.pose.y;
  g.grid(3, m, swapped, { flip: true }, r.F.base);
}

/** Dim broken heat lying in the creases between the ropes: the bows of the flow read from the helm. */
function ropeHeat(r: R, lava: LavaBatch, deck: Deck): void {
  const hl = r.L / 2;
  for (const crease of deck.creases) {
    for (const [a, b] of deck.lanes) {
      if (r.rnd() > 0.62) continue;
      const from = a + (b - a) * (0.03 + r.rnd() * 0.3);
      const to = a + (b - a) * (0.68 + r.rnd() * 0.3);
      const heat = 0.55 + r.rnd() * 0.2;
      const rows: LavaRow[] = [];
      let along = 0;
      for (let i = 0; i <= 8; i++) {
        const u = from + ((to - from) * i) / 8;
        const j = Math.min(b - 1, Math.floor(u));
        const t = u - j;
        const mix = (v: readonly number[]): number => v[j]! + (v[j + 1]! - v[j]!) * t;
        const x = mix(crease.x);
        const z = mix(crease.z);
        if (z < -hl + 0.7 || z > hl - 0.5) {
          if (rows.length > 2) lava.ribbon(rows.splice(0), 3, 3);
          rows.length = 0;
          continue;
        }
        const y = r.top(z) - mix(crease.deep) + 0.03;
        const p = world(r, x, y, z - 0.085);
        const q = world(r, x, y, z + 0.085);
        along += 0.7;
        rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: along + crease.n * 5, heat });
      }
      if (rows.length > 2) lava.ribbon(rows, 3, 3);
    }
  }
}

/**
 * The front of the flow: it runs on under the water in uneven tongues to well below any trough, so no leading edge is ever seen.
 * Some tongues lie shallow and some dive at once, so the surf over the front comes in patches and never as one hemmed band.
 */
function tongue(r: R, g: GeoBuilder): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const cols = Math.max(6, Math.ceil((r.W + 1.2) / (1.15 * leanness(r.ctx))) + 1);
  const rows = 8;
  const pts = new Float32Array(rows * cols * 3);
  for (let j = 0; j < cols; j++) {
    const x = -hw - 0.6 + ((r.W + 1.2) * j) / (cols - 1);
    const reach = 3.9 + wob(x * 0.37, r.pose.z * 0.13) * 1.9 + wob(x * 1.15, 2.4) * 0.7;
    const dive = 0.42 + Math.max(0, Math.min(1, wob(x * 0.5, r.pose.x * 0.17 + 9.1) * 1.15 + 0.45)) * 0.95;
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1);
      const k = (i * cols + j) * 3;
      pts[k] = x + (i > 0 ? wob(x * 1.3, i * 2.7) * 0.3 : 0);
      pts[k + 1] = i === rows - 1 ? -RAMP_SKIRT_M - 0.4 : -0.004 - Math.pow(t, dive) * 2.7 - (i > 0 ? Math.max(0, wob(x * 0.9, t * 6.1)) * 0.34 : 0);
      pts[k + 2] = hl + reach * Math.pow(t, 0.9);
    }
  }
  g.waterY = r.pose.y;
  g.grid(rows, cols, pts, { flip: true }, r.F.base);
}

/** The face under the lip: ragged, stepping back as it goes down. */
function lipFace(r: R, g: GeoBuilder, depth: number): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const m = Math.max(4, Math.ceil(r.W / 1.5) + 1);
  const P = 4;
  const pts = new Float32Array(m * P * 3);
  for (let i = 0; i < m; i++) {
    const x = -hw + (r.W * i) / (m - 1);
    const a = wob(x * 0.6, r.pose.x * 0.2);
    const ys = [r.H - 0.002, r.H * 0.62 - 0.3 - Math.abs(a) * 0.3, r.H * 0.22 - 0.35 + a * 0.3, -depth];
    const zs = [0, 0.15 + Math.abs(a) * 0.55, 0.5 + wob(x * 1.1, 4.2) * 0.35, 0.95 + a * 0.3];
    for (let j = 0; j < P; j++) {
      const k = (i * P + j) * 3;
      pts[k] = x; pts[k + 1] = ys[j]!; pts[k + 2] = -hl - zs[j]!;
    }
  }
  g.waterY = r.pose.y;
  g.grid(m, P, pts, { flip: false }, r.F.base);
}

/** The flanks and the lip face that close the wedge under the deck (the steel ramp: a ragged plate wall). */
function body(r: R, g: GeoBuilder, depth: number): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const n = Math.max(3, Math.ceil(r.L / 1.6) + 1);
  for (const side of [-1, 1] as const) {
    const pts = new Float32Array(n * 3 * 3);
    for (let i = 0; i < n; i++) {
      const z = -hl + (r.L * i) / (n - 1);
      for (let j = 0; j < 3; j++) {
        const k = (i * 3 + j) * 3;
        pts[k] = side * (hw - j * 0.12);
        pts[k + 1] = j === 0 ? r.top(z) - 0.05 : j === 1 ? r.top(z) - 0.8 - Math.abs(Math.sin(z * 2.3 + side)) * 0.5 : -depth;
        pts[k + 2] = z;
      }
    }
    g.waterY = r.pose.y;
    g.grid(n, 3, pts, { flip: side > 0 }, r.F.base);
  }
  lipFace(r, g, depth);
}

/** One arm of a deck chevron in its ramp's frame: centre, turn about the vertical, and length of its long axis (local z). */
export interface ChevronArm { x: number; z: number; yaw: number; len: number }
/**
 * The two arms of a chevron centred at (x, z). A ramp runs toward local -z (its lip), which is the way the course runs, and the
 * arms meet at that end: an arrow always points over the lip, never back at the boat coming up to it.
 */
export function chevronArms(x: number, z: number, len: number): ChevronArm[] {
  return ([-1, 1] as const).map((arm) => ({ x: x + arm * len * 0.36, z, yaw: arm * 0.82, len }));
}

/**
 * Chevrons of open fissure lying on the deck, pointing up the slope and over the lip (at most 2 cm proud): each arm a jagged split
 * with fire in it, wide at its heart and ragged at its ends, never a painted stripe.
 */
function chevrons(r: R, lava: LavaBatch, z: number, half: number, count: number, heat: number): void {
  const pitch = (r.W * 0.86) / count;
  for (let i = 0; i < count; i++) {
    const x = -r.W * 0.43 + pitch * (i + 0.5);
    for (const a of chevronArms(x, z, Math.min(pitch * 0.47, half * 2.2))) {
      const dx = Math.sin(a.yaw);
      const dz = Math.cos(a.yaw);
      const rows: LavaRow[] = [];
      const n = 7;
      for (let k = 0; k <= n; k++) {
        const s = (k / n - 0.5) * a.len * 1.08;
        const kink = k === 0 || k === n ? 0 : (r.rnd() - 0.5) * 0.24;
        const px = a.x + dx * s + dz * kink;
        const pz = a.z + dz * s - dx * kink;
        const w = (0.27 + r.rnd() * 0.17) * (1 - Math.abs(k / n - 0.5) * 0.55);
        const p = world(r, px, r.top(pz) + 0.014, pz);
        const q = world(r, px + dz * w, r.top(pz - dx * w) + 0.014, pz - dx * w);
        rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: s + i * 4, heat: heat * (0.86 + r.rnd() * 0.28) });
      }
      lava.ribbon(rows, 3, 1);
    }
  }
}

/** Irregular glowing seams running up the deck (1.5 cm proud). */
function seams(r: R, lava: LavaBatch, count: number, heat = 0.78): void {
  for (let k = 0; k < count; k++) {
    const x0 = (r.rnd() - 0.5) * r.W * 0.9;
    const rows: LavaRow[] = [];
    let x = x0;
    const z0 = r.L * (0.46 - r.rnd() * 0.3);
    const len = r.L * (0.28 + r.rnd() * 0.5);
    for (let i = 0; i <= 9; i++) {
      const z = Math.max(-r.L / 2 + 0.9, z0 - (len * i) / 9);
      x = Math.max(-r.W / 2 + 0.5, Math.min(r.W / 2 - 0.5, x + (r.rnd() - 0.5) * 1.3));
      const w = 0.17 * (1 - (i / 9) * 0.6) * (0.6 + r.rnd() * 0.8);
      const p = world(r, x, r.top(z) + 0.015, z);
      const q = world(r, x + w, r.top(z) + 0.015, z);
      rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: (len * i) / 9 + k * 7, heat });
    }
    lava.ribbon(rows, 3, 2);
  }
}

/**
 * The lamp of a lip corner. Against a bank it stands on an iron post; out in the open channel, where a post would be one more thing
 * to steer round (and nothing there is solid), it sits low on the flank, just clear of the deck.
 */
function lipLamp(r: R, out: Out, side: -1 | 1, color: string): { x: number; y: number; z: number } {
  const x = side * (r.W / 2 + 1.15);
  const z = -r.L / 2 + 0.9;
  const corner = r.def.u + x;
  if (Math.abs(corner) < r.ctx.frame(r.def.branch, r.def.s, 0, 0).halfWidth - 3.5) {
    const q = world(r, side * (r.W / 2 + 0.8), r.top(z) + 0.12, z);
    out.surface('rustSteel').cylAt(q[0], q[1] - 0.3, q[2], 0.4, 0.3, 0.3, 8, 'top');
    out.glow(color, 3.6).sphere(new THREE.Matrix4().compose(new THREE.Vector3(q[0], q[1] + 0.08, q[2]), new THREE.Quaternion(), new THREE.Vector3(0.24, 0.2, 0.24)), 7, 4);
    return { x: q[0], y: q[1] + 0.9, z: q[2] };
  }
  const p = world(r, x, -1, z);
  const iron = out.surface('rustSteel');
  pipe(iron, p[0], p[1], p[2], p[0], p[1] + 1 + r.H + 1.5, p[2], 0.2, 6);
  iron.cylAt(p[0], p[1] + r.H + 2.5, p[2], 0.34, 0.72, 0.5, 8, 'bottom');
  out.glow(color, 3.6).sphere(new THREE.Matrix4().compose(new THREE.Vector3(p[0], p[1] + r.H + 3.18, p[2]), new THREE.Quaternion(), new THREE.Vector3(0.44, 0.5, 0.44)), 7, 4);
  return { x: p[0], y: p[1] + r.H + 3.4, z: p[2] };
}

/**
 * The lip glows where the flow broke off: runs of open fire of unlike length along its edge, bent and gapped, with a few lit stones
 * lodged in them. Never a bar across the view, never a ruled row of lamps.
 */
function lipMarks(r: R, out: Out, lava: LavaBatch): void {
  const stones = out.glow(PAL.core, 1.5);
  const hl = r.L / 2;
  let x = -r.W / 2 + 0.25 + r.rnd() * 0.6;
  let k = 0;
  while (x < r.W / 2 - 1) {
    const x1 = Math.min(r.W / 2 - 0.25, x + 1 + r.rnd() * 3.6);
    const n = Math.max(3, Math.ceil((x1 - x) / 0.75));
    const rows: LavaRow[] = [];
    for (let i = 0; i <= n; i++) {
      const xx = x + ((x1 - x) * i) / n;
      const z = -hl + 0.34 + wob(xx * 1.4, r.pose.x * 0.7) * 0.17 + (r.rnd() - 0.5) * 0.14;
      const w = 0.11 + r.rnd() * 0.15;
      const p = world(r, xx, r.top(z) + 0.012, z);
      const q = world(r, xx, r.top(z + w) + 0.012, z + w);
      rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: xx - x + k * 6, heat: 1.05 });
    }
    lava.ribbon(rows, 3, 1);
    if (k % 2 === 0) {
      const z = -hl + 0.36 + r.rnd() * 0.25;
      const q = world(r, x + (x1 - x) * (0.2 + r.rnd() * 0.6), r.top(z) - 0.08, z);
      boulder(stones, q[0], q[1], q[2], 0.24 + r.rnd() * 0.16, 0.09, 0.17 + r.rnd() * 0.08, k, r.rnd() * 6);
    }
    x = x1 + 0.3 + r.rnd() * 1.4;
    k++;
  }
}

/** A steel deck's own marks: signal chevrons bolted flat on the plates and a few lamps sunk along the lip. */
function steelMarks(r: R, out: Out): void {
  const slope = Math.atan2(r.H, r.L);
  const hl = r.L / 2;
  const n = Math.max(3, Math.round(r.W / 4.8));
  const lamps = out.glow(PAL.core, 1.5);
  for (let i = 0; i < n; i++) {
    const x = -r.W / 2 + ((i + 0.5) * r.W) / n;
    const z = -hl + 0.34;
    lamps.box(r.F.m(x, r.top(z) - 0.012, z, 0.85, 0.05, 0.3, 0, slope, 0));
  }
  for (const [z, color, intensity] of [[-r.L * 0.15, PAL.arrow, 1.9], [r.L * 0.22, PAL.magma, 1.6]] as const) {
    const g = out.glow(color, intensity);
    for (let i = 0; i < 2; i++) {
      const pitch = (r.W * 0.86) / 2;
      for (const a of chevronArms(-r.W * 0.43 + pitch * (i + 0.5), z, Math.min(pitch * 0.62, 4))) {
        g.box(r.F.m(a.x, r.top(a.z) - 0.012, a.z, 0.34, 0.05, a.len, a.yaw, slope * Math.cos(a.yaw), 0));
      }
    }
  }
}

/** A tongue of young lava that has set: stone and reef ramps. */
function flowRamp(r: R, out: Out, lava: LavaBatch, reef: boolean): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const wide = r.W > 40;
  const channels = channelsFor(r);
  const deck = flowDeck(r, out.rock('flow'), channels);
  channelLava(r, lava, channels);
  ropeHeat(r, lava, deck);
  tongue(r, out.rock('flow'));
  lipCrust(r, out.rock('flow'));
  for (const side of [-1, 1] as const) flank(r, out.rock('flow'), out.rock(reef && side > 0 ? 'sulfur' : 'basalt'), side);
  lipFace(r, out.rock('basalt'), RAMP_SKIRT_M);
  for (const side of [-1, 1] as const) {
    // the flow's own levee: ropes of set lava swelling along each edge, just off the deck
    let prev: [number, number, number] | null = null;
    for (let z = hl + 0.8; z >= -hl - 0.1; z -= 1.15) {
      const q = world(r, side * (hw + Math.max(0.2, crustReach(r, side, Math.min(hl, z)) - 0.16)), r.top(Math.min(hl, z)) - 0.3 - Math.max(0, z - hl) * 0.5, z);
      if (prev && leanness(r.ctx) === 1) { const g = out.rock('flow'); g.waterY = r.pose.y; pipe(g, prev[0], prev[1], prev[2], q[0], q[1], q[2], 0.2 + r.rnd() * 0.1, 6); }
      prev = q;
    }
    // rounded blocks of the flow's own crust shed down the flank into the sea, heaped unevenly, a stump of column among them
    for (let z = hl - 0.9; z > -hl + 0.2; z -= 1.3 + r.rnd() * 1.7) {
      const size = 0.42 + r.rnd() * r.rnd() * 0.62;
      const out_ = Math.min(RAMP_SHOULDER_M - size * 1.16, 0.55 + r.rnd() * 1.3);
      const edge = r.top(z);
      const look = reef && r.rnd() < 0.4 ? 'sulfur' : 'basalt';
      const q = world(r, side * (hw + out_), -0.28 + r.rnd() * 0.34, z);
      const g = out.rock(look);
      g.waterY = r.pose.y;
      boulder(g, q[0], q[1], q[2], size, size * (0.55 + r.rnd() * 0.4), size * (0.85 + r.rnd() * 0.6), Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.5);
      if (r.rnd() < 0.62 && edge > 0.55) {
        const upper = size * (0.55 + r.rnd() * 0.25);
        const p = world(r, side * (hw + Math.min(RAMP_SHOULDER_M - upper * 1.2, out_ * 0.5 + 0.25)), Math.max(0.05, edge * (0.28 + r.rnd() * 0.3)) - upper * 0.35, z - 0.45 + r.rnd() * 0.9);
        boulder(g, p[0], p[1], p[2], upper * 0.85, upper * 0.7, upper, Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.7);
      }
      if (r.rnd() < 0.3) {
        const radius = 0.36 + r.rnd() * 0.3;
        const p = world(r, side * (hw + 0.5 + radius * 0.5 + r.rnd() * 0.2), -RAMP_SKIRT_M, z + 0.7);
        const topY = reef ? edge * (0.6 + r.rnd() * 0.3) - 0.3 : edge * (0.3 + r.rnd() * 0.4) - 0.25;
        column(g, p[0], p[1], p[2], radius, topY + RAMP_SKIRT_M, 1 + Math.floor(r.rnd() * 3), r.rnd() * 3, (r.rnd() - 0.5) * 0.12, (r.rnd() - 0.5) * 0.12);
      }
    }
    // broken glints of heat in the cleft under the levee
    for (let z = hl - 2.5; z > -hl + 1; z -= 3.4 + r.rnd() * 2.6) {
      out.glow(PAL.magma, 1.4).box(r.F.m(side * (hw + 0.5 + r.rnd() * 0.15), r.top(z) * 0.82 - 0.42, z, 0.09, 0.09, 0.7 + r.rnd() * 1.1, (r.rnd() - 0.5) * 0.25, Math.atan2(r.H, r.L), 0));
    }
  }
  // columns under the lip, standing back from the face: clustered, thick and thin, some broken off low, never a paling fence
  for (let x = -hw + 0.7; x <= hw - 0.5; x += 0.85 + r.rnd() * r.rnd() * 1.5) {
    const radius = 0.46 + r.rnd() * r.rnd() * 0.78;
    const tall = r.rnd();
    const p = world(r, x + (r.rnd() - 0.5) * 0.35, -RAMP_SKIRT_M, -hl - 0.5 - r.rnd() * 0.75);
    const g = out.rock('basalt');
    g.waterY = r.pose.y;
    column(g, p[0], p[1], p[2], radius, (r.H - 0.4) * (tall < 0.28 ? 0.1 + tall : 0.5 + tall * 0.5) + RAMP_SKIRT_M, Math.floor(r.rnd() * 4), r.rnd() * 3, (r.rnd() - 0.5) * 0.11, (r.rnd() - 0.5) * 0.11);
  }
  lipMarks(r, out, lava);
  // chevrons pointing up it: a few, in the lanes between the channels, the pair nearer the lip the hotter
  const count = wide ? 3 : Math.max(1, Math.round(r.W / 7.5));
  chevrons(r, lava, -r.L * 0.17, 2.1, count, 1.5);
  chevrons(r, lava, r.L * 0.2, 2.1, count, 1.18);
  seams(r, lava, Math.max(2, Math.round(r.W / 9)), 0.55);
}

/** A fallen section of the derrick: the rail car's footprint as deck plates on a twisted truss. */
function trussRamp(r: R, out: Out, lava: LavaBatch): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const steel = out.surface('rustSteel');
  const paint = out.surface('paintedSteel');
  const slope = Math.atan2(r.H, r.L);
  // the plates, staggered, on a continuous sub-plate
  plate(r, steel, -hw, hw, -hl, hl, 0.035, () => 0, 3);
  const S = Math.hypot(r.L, r.H);
  const rows = Math.ceil(S / 2.4);
  for (let i = 0; i < rows; i++) {
    const z = hl - ((i + 0.5) / rows) * r.L;
    for (const half of [-1, 1] as const) {
      const skew = (r.rnd() - 0.5) * 0.02;
      (i % 3 === 1 ? paint : steel).box(r.F.m(half * (hw / 2), r.top(z) - 0.035, z, hw - 0.12, 0.07, r.L / rows / Math.cos(slope) - 0.12, skew * 0.4, slope, 0));
    }
  }
  const hazard = out.surface('hazard');
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < rows; i += 2) {
      const z = hl - ((i + 0.5) / rows) * r.L;
      hazard.box(r.F.m(side * (hw - 0.28), r.top(z) - 0.018, z, 0.42, 0.04, r.L / rows - 0.15, 0, slope, 0));
    }
    // chords and braces of the lattice leg it was, below and beside the deck
    const a = world(r, side * (hw + 0.35), -0.45, hl + 0.8);
    const b = world(r, side * (hw + 0.5), r.H - 0.4, -hl - 1.4);
    pipe(steel, a[0], a[1], a[2], b[0], b[1], b[2], 0.34, 7);
    const c = world(r, side * (hw + 0.4), -1.7, hl * 0.4);
    const d = world(r, side * (hw + 0.9), -1.4, -hl);
    pipe(steel, c[0], c[1], c[2], d[0], d[1], d[2], 0.28, 6);
    for (let k = 0; k <= 7; k++) {
      const z = hl - (k / 7) * r.L;
      const t = world(r, side * (hw + 0.42), r.top(z) - 0.5, z);
      const u = world(r, side * (hw + 0.6), -1.6, z - (k % 2 ? 1.6 : -1.6));
      pipe(steel, t[0], t[1], t[2], u[0], u[1], u[2], 0.16, 5);
    }
    // torn members thrown out of the lip end
    const t0 = world(r, side * hw * 0.8, r.H - 0.7, -hl - 0.2);
    const t1 = world(r, side * (hw + 1.8), r.H + 1.2 + r.rnd(), -hl - 2.6);
    pipe(steel, t0[0], t0[1], t0[2], t1[0], t1[1], t1[2], 0.22, 5);
  }
  const k0 = world(r, -hw - 0.2, -1.2, -hl - 1);
  const k1 = world(r, hw + 0.2, -1.2, -hl - 1);
  mast(steel, k0, k1, 1.8, 1.8, 4, 0.3);
  // the girder walls under the deck reach far down, and the foot of the section lies bent under the water in torn strips
  body(r, steel, RAMP_SKIRT_M);
  const strips = Math.max(3, Math.round(r.W / 2.2));
  for (let i = 0; i < strips; i++) {
    const x0 = -hw + (i * r.W) / strips + 0.06;
    const x1 = -hw + ((i + 1) * r.W) / strips - 0.06;
    const reach = 3.6 + r.rnd() * 2.2;
    plate({ ...r, top: (z: number) => -(z - hl) * 0.62 } as R, i % 3 === 1 ? paint : steel, x0, x1, hl, hl + reach, 0.04, () => 0, 3, reach / 2);
    const a = world(r, x0, -0.2, hl + 0.2);
    const b = world(r, x0 + (r.rnd() - 0.5) * 0.7, -0.2 - reach * 0.62, hl + reach + 0.3);
    pipe(steel, a[0], a[1], a[2], b[0], b[1], b[2], 0.18, 5);
  }
  steelMarks(r, out);
  seams(r, lava, 3);
}

interface Hidden { group: THREE.Group; catastrophe: string }

export const buildCalderaRamps: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const hidden: Hidden[] = [];
  const owned: THREE.Object3D[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const batches: MatBatch[] = [];
  const staticLava = new LavaBatch();

  ctx.layout.ramps.forEach((def, i) => {
    const pose = createRampPose(def, ctx.spline);
    const F = new LFrame(pose.x, pose.y, pose.z, Math.atan2(-pose.fx, -pose.fz));
    const r: R = {
      ctx, def, pose, F, rnd: ctx.rng(`caldera:ramp:${i}`), W: def.width, L: def.length, H: def.height,
      top: (z) => def.height * (0.5 - z / def.length),
    };
    const lamps: Array<{ x: number; y: number; z: number }> = [];
    if (def.catastrophe) {
      const batch = new MatBatch();
      batches.push(batch);
      const out: Out = {
        rock: (look) => batch.of(rockMaterial(ctx, look), pose.y),
        surface: (kind) => batch.of(ctx.materials.surface(kind)),
        glow: (color, intensity) => batch.of(ctx.materials.emissive(color, intensity)),
      };
      const lava = new LavaBatch();
      if (def.kind === 'railcar') trussRamp(r, out, lava); else flowRamp(r, out, lava, def.kind === 'reef');
      for (const side of [-1, 1] as const) lamps.push(lipLamp(r, out, side, side < 0 ? PAL.left : PAL.right));
      const group = batch.flush(`ramp:${i}:${def.kind}`, objectShadows(ctx));
      const mesh = lava.mesh(ctx, `ramp:${i}:seams`, 'crack');
      if (mesh) { group.add(mesh); geos.push(mesh.geometry); }
      // the torn end burns
      const seeds: SpriteSeed[] = [];
      for (let k = 0; k < 26; k++) {
        const side = k % 2 ? 1 : -1;
        const p = world(r, side * (def.width / 2 + 0.9 + r.rnd()), -0.2 + r.rnd(), -def.length / 2 - 1 - r.rnd() * 1.6);
        seeds.push({ x: p[0], y: p[1], z: p[2], vx: 0.5, vy: 2.2 + r.rnd() * 2, vz: 0.3, size: 1.3 + r.rnd() * 1.8, life: 0.9 + r.rnd() * 0.9, phase: r.rnd(), seed: r.rnd() });
      }
      const geo = buildSprites(seeds, 6);
      geos.push(geo);
      const flames = spriteMesh(ctx, `ramp:${i}:fire`, geo, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 });
      flames.userData.nonSolid = true;
      group.add(flames);
      group.visible = false;
      ctx.root.add(group);
      owned.push(group);
      hidden.push({ group, catastrophe: def.catastrophe });
    } else {
      const out: Out = {
        rock: (look) => rock(ctx, look, pose.x, pose.z, pose.y),
        surface: (kind) => ctx.kit.surface(kind, pose.x, pose.z),
        glow: (color, intensity) => ctx.kit.emissive(color, intensity, pose.x, pose.z),
      };
      if (def.kind === 'railcar') trussRamp(r, out, staticLava); else flowRamp(r, out, staticLava, def.kind === 'reef');
      for (const side of [-1, 1] as const) lamps.push(lipLamp(r, out, side, side < 0 ? PAL.left : PAL.right));
    }
    // a warm lamp over each lip corner: the ramp lights its own deck (dark while its ramp is not there)
    const group = def.catastrophe ? hidden[hidden.length - 1]!.group : null;
    for (const l of lamps) ctx.lights.add({ x: l.x, y: l.y + 0.9, z: l.z, color: PAL.arrow, intensity: 140, distance: 26, ...(group ? { pulse: () => (group.visible ? 1 : 0) } : {}) });
  });

  const lavaMesh = staticLava.mesh(ctx, 'ramp:caldera:seams', 'crack');
  if (lavaMesh) { owned.push(lavaMesh); geos.push(lavaMesh.geometry); }
  const part: DynamicPart = {
    update(_dt, _time, _camera, w: WorldState | null) {
      for (let k = 0; k < hidden.length; k++) {
        const h = hidden[k]!;
        let c: CatastropheRuntime | undefined;
        if (w) for (let n = 0; n < w.catastrophes.length; n++) if (w.catastrophes[n]!.id === h.catastrophe) { c = w.catastrophes[n]; break; }
        h.group.visible = c !== undefined && c.phase === 2;
      }
    },
    dispose() {
      for (const o of owned) o.removeFromParent();
      for (const g of geos) g.dispose();
      for (const b of batches) b.dispose();
    },
  };
  ctx.addDynamic(part);
};
