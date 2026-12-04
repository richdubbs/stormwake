/**
 * CALDERA ABYSS ramps (the course's own look for layout.ramps; position, size and physics are the layout's). A ramp's top surface
 * follows its physics wedge: it is never above it (tests/caldera-scenery samples every vertex), only cut under it by the relief of
 * the thing, and nothing of a ramp stands more than 2.6 m beside the wedge, so no ramp ever walls off the channel:
 *
 *   stone    a tongue of young lava that has set: bowed ropes standing between deep creases, broad hollows between humped backs,
 *            molten channels sunk down it with heat lying in them (skylights open on the melt where the deck is broad), chevrons of
 *            open fissure, a knuckled levee ridge standing up along each edge beside the wedge, rounded blocks shed down ragged
 *            flanks into the sea, a front breaking into fingers that dive under the water, a lip bitten into notches and tongues that
 *            glows in broken runs of unlike length, an iron lamp at each corner. Under the sea its sides and front turn back in
 *            under themselves, so the surf is drawn as a broken line at the water and not as a sheet round it
 *   reef     the same flow with a sulfur crust down one flank
 *   railcar  (after the collapse) a fallen section of the derrick: three girders creased where it struck, open grating, sprung and
 *            torn-out bays, a bent hand rail down each side, the lattice leg under it, girders snapped off at the lip and bent
 *            away under the sea at its foot, amber stud lamps in chevrons, burning at its torn end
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
  /** Height of the DRAWN deck at (x, z): what lava and fire lie on (the plane itself where no deck has been cut yet). */
  surf(x: number, z: number): number;
  /** The still water under local (x, z), as a height in the ramp's frame: the sea may lie banked or climbing under a level wedge. */
  water(x: number, z: number): number;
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

/** Smooth noise in -1..1 along one direction (for broken outlines). */
const wob = (a: number, b: number): number => (fbm3(a, b, 0.37, 3) - 0.5) * 2.6;

/** A glowing channel running down the flow: its centre at local z. */
interface Channel { x: number; amp: number; k: number; phase: number; amp2: number; k2: number; phase2: number }
const channelX = (c: Channel, z: number): number => c.x + Math.sin(z * c.k + c.phase) * c.amp + Math.sin(z * c.k2 + c.phase2) * c.amp2;
const CHANNEL_HALF = 0.62;
const CHANNEL_DEEP = 0.36;

function channelsFor(r: R): Channel[] {
  const n = r.W > 40 ? 5 : r.W > 19 ? 2 : 1;
  const out: Channel[] = [];
  for (let i = 0; i < n; i++) {
    const lane = r.W / (n + 1);
    out.push({
      x: -r.W / 2 + lane * (i + 1) + (r.rnd() - 0.5) * lane * 0.3, amp: (0.5 + r.rnd() * 0.65) * (r.W > 40 ? 1.8 : 1), k: 0.19 + r.rnd() * 0.14, phase: r.rnd() * 6.28,
      // a second, shorter kink: one slow sine alone ran the streams up a wide deck like painted lane lines
      amp2: Math.min(0.38, lane * 0.055) * (0.6 + r.rnd() * 0.4), k2: 0.66 + r.rnd() * 0.36, phase2: r.rnd() * 6.28,
    });
  }
  return out;
}

/** A skylight: a hole broken in the crust of a flow with the melt lying open in it (local centre, half sizes, depth; m). */
interface Skylight { x: number; z: number; rx: number; rz: number; deep: number }
/** Only a broad deck carries them, up toward its lip where it stands high enough above the sea to be holed. */
function skylightsFor(r: R): Skylight[] {
  const at: ReadonlyArray<readonly [number, number, number, number]> = r.W > 40
    ? [[-0.34, -0.2, 3.4, 4.6], [0.06, -0.31, 2.3, 3.0], [0.3, -0.04, 3.9, 3.4], [-0.08, 0.1, 2.0, 2.7]]
    : r.W > 21 ? [[0.17, -0.22, 2.1, 3.2]] : [];
  return at.map(([x, z, rx, rz]) => ({ x: x * r.W + (r.rnd() - 0.5) * 1.6, z: z * r.L + (r.rnd() - 0.5) * 1.2, rx, rz, deep: 0.62 + r.rnd() * 0.25 }));
}
/** How far inside a skylight's broken rim (x, z) lies: 1 at its middle, 0 or less outside. */
const inSkylight = (h: Skylight, x: number, z: number): number => 1 - Math.hypot((x - h.x) / h.rx, (z - h.z) / h.rz) * (1 + wob(x * 0.75 + h.x, z * 0.75) * 0.34);

const ROPE_PERIOD = 2.45;
/** How much coarser the lower presets cut a flow. */
const leanness = (ctx: BuildContext): number => (ctx.quality === 'low' ? 2.2 : ctx.quality === 'medium' ? 1.6 : ctx.quality === 'high' ? 1.18 : 1);
/** How far a rope's trough bows down the slope at place t (0..1) across its lane. */
const ropeBow = (r: R, x: number, z: number, t: number): number => Math.sin(t * Math.PI) * 1.5 + wob(x * 0.42 + r.pose.x, z * 0.2) * 0.45;

/** Where the rows of a flow's deck stand within one rope, measured on from its crease (m): close together where the crease turns. */
const ropeSteps = (lean: number): readonly number[] =>
  lean >= 2 ? [0, 0.55] : lean >= 1.5 ? [0, 0.4, 2.05] : lean >= 1.2 ? [0, 0.2, 0.95, 2.15] : lean > 1 ? [0, 0.15, 0.6, 1.5, 2.28] : [0, 0.13, 0.42, 1.1, 1.85, 2.31];
const ropeDeep = (x: number, z: number): number => 0.16 + 0.3 * Math.max(0, Math.min(1, wob(x * 0.23 + 3.1, z * 0.19) + 0.45));
const unit = (v: number): number => Math.max(0, Math.min(1, v));

/** One crease of a flow's deck as the mesh has it: a point and a depth for every column. */
interface Crease { n: number; x: number[]; z: number[]; deep: number[] }
interface Deck { creases: Crease[]; lanes: ReadonlyArray<readonly [number, number]>; sample(x: number, z: number): number }

/**
 * The deck of a young flow: ropes bowed down the slope between the channels, grooves cut under the plane (never over it). The rows of
 * the mesh bend with the ropes, so every crease is a clean fold in the surface and not a blur between two straight rows.
 */
function flowDeck(r: R, g: GeoBuilder, channels: readonly Channel[], holes: readonly Skylight[]): Deck {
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
  /** Each lane's ropes are out of step with its neighbour's; the shear between two lanes is hidden down in the channel. */
  const shift = new Array<number>(cols).fill(0);
  const steps_ = lanes.map((_, k) => (k * 0.41 + r.rnd() * 0.3) % 1 * ROPE_PERIOD);
  lanes.forEach(([a, b], k) => {
    const next = lanes[k + 1];
    for (let j = a; j <= b; j++) shift[j] = steps_[k]!;
    if (next) for (let j = b + 1; j < next[0]; j++) shift[j] = steps_[k]! + ((steps_[k + 1]! - steps_[k]!) * (j - b)) / (next[0] - b);
  });

  const drop = (x: number, z: number, rope: number): number => {
    let groove = 0;
    for (const c of channels) {
      const d = Math.abs(x - channelX(c, z)) / CHANNEL_HALF;
      // its depth comes and goes along its run: a groove of one depth from lip to foot was a ruled line
      if (d < 1) groove = Math.max(groove, CHANNEL_DEEP * (0.7 + wob(z * 0.23, c.phase * 3.7) * 0.55) * Math.min(1, (1 - d) * 2.2));
    }
    let pit = 0;
    for (const h of holes) pit = Math.max(pit, h.deep * unit(inSkylight(h, x, z) * 2.6));
    const crumb = Math.max(0, wob(x * 0.7 + r.pose.z * 0.1, z * 0.85) - 0.12) * 0.13;
    // broad hollows where the crust sagged as the flow drained: only the humped backs between them stand at the plane
    const hollow = unit(wob(x * 0.2 + 11.3, z * 0.15 + r.pose.x * 0.07) * 1.1) * 0.34;
    // the lip is where the flow tore off: bitten into notches; the front where it met the sea is chewed and broken too
    const bite = unit(wob(x * 0.58, r.pose.z * 0.37 + 5) * 1.3 + 0.1) * unit((-hl + 2.4 - z) / 2.4) * 0.95;
    const wash = unit(wob(x * 0.52 + 2.2, z * 0.6) * 1.35) * unit((z - hl + 3.4) / 3) * 1.25;
    const base = groove > 0 ? Math.max(groove, rope * 0.5) : rope + crumb;
    // the sea may lie banked across a ramp, nearly flush with one half of it: there the relief stays shallow, or it floods and the
    // surf is drawn all over the deck as one sheet
    return Math.min(base + hollow + bite + wash + pit, Math.max(0.16, r.top(z) - r.water(x, z) - 0.04));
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
  for (let n = Math.floor((-hl - 2.6) / ROPE_PERIOD) - 1; n * ROPE_PERIOD < hl + 0.8; n++) {
    for (const step of steps) {
      const z0 = n * ROPE_PERIOD + step;
      const share = 1 - Math.sqrt(Math.abs(Math.sin((step / ROPE_PERIOD) * Math.PI)));
      row((x, j) => z0 + shift[j]! + ropeBow(r, x, z0, across[j]!), share, step === 0 ? n : null);
    }
  }
  endRow(hl);
  const pts = new Float32Array(rows.length * cols * 3);
  const waterYs = new Float32Array(rows.length * cols);
  rows.forEach((v, i) => { pts.set(v, i * cols * 3); waterYs.set(waters[i]!, i * cols); });
  g.waterY = r.pose.y;
  g.grid(rows.length, cols, pts, { flip: true, waterYs }, r.F.base);
  /** The drawn height of column c at z (rows run on toward +z). */
  const column_ = (c: number, z: number): number => {
    let pz = rows[0]![c * 3 + 2]!;
    let py = rows[0]![c * 3 + 1]!;
    for (let i = 1; i < rows.length; i++) {
      const zz = rows[i]![c * 3 + 2]!;
      const yy = rows[i]![c * 3 + 1]!;
      if (zz >= z) return py + (yy - py) * unit((z - pz) / (zz - pz || 1));
      pz = zz; py = yy;
    }
    return py;
  };
  const sample = (x: number, z: number): number => {
    const xs = xsAt(Math.max(-hl, Math.min(hl, z)));
    let j = 0;
    while (j < cols - 2 && x > xs[j + 1]!) j++;
    const t = unit((x - xs[j]!) / (xs[j + 1]! - xs[j]! || 1));
    return column_(j, z) * (1 - t) + column_(j + 1, z) * t;
  };
  return { creases, lanes, sample };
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
      const bed = r.surf(x, z) + 0.06;
      const p = world(r, x, bed, z);
      const q = world(r, x + w, bed, z);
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
        const p = world(r, x, r.surf(x, z) + 0.03, z);
        const q = world(r, x + w, r.surf(x + w, z) + 0.03, z);
        spur.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: run * t + k * 5 + j * 3, heat: 0.8 - t * 0.28 });
      }
      lava.ribbon(spur, 3, 2);
    }
  });
}

/**
 * Under the sea a flank or a front turns back in under itself: [how far back from where it meets the water, how far down] (m). A face
 * standing down through the first metre of water drew the surf as a broad net of foam with ruled edges; one that recedes is never
 * met by a look into the water, so only the broken line at the surface is left.
 */
const UNDERCUT: ReadonlyArray<readonly [number, number]> = [[0.8, 0.28], [2.1, 0.74], [2.7, 1.6]];

/** A flank's profile [out, y] cut off where it meets the sea: `above` points of it from its head down to the waterline. */
function aboveWater(profile: ReadonlyArray<readonly [number, number]>, sea: number, above: number): Array<readonly [number, number]> {
  const head = profile[0]![1];
  const foot = Math.min(head - 0.02, sea - 0.03);
  /** The profile's reach at height y (its first crossing on the way down). */
  const outAt = (y: number): number => {
    for (let i = 1; i < profile.length; i++) {
      const [o0, y0] = profile[i - 1]!;
      const [o1, y1] = profile[i]!;
      if (y1 <= y) return o0 + (o1 - o0) * unit((y0 - y) / (y0 - y1 || 1));
    }
    return profile[profile.length - 1]![0];
  };
  const out: Array<readonly [number, number]> = [profile[0]!];
  for (let i = 1; i < above; i++) {
    const y = head + (foot - head) * (i / (above - 1));
    out.push([head > sea ? outAt(y) : profile[0]![0] - i * 0.03, y]);
  }
  return out;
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
  const z1 = hl;
  const n = Math.ceil((z1 - z0) / (0.7 * leanness(r.ctx))) + 1;
  const top = new Float32Array(n * 3 * 3);
  const ABOVE = 5;
  const P = ABOVE + UNDERCUT.length + 1;
  const pts = new Float32Array(n * P * 3);
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * i) / (n - 1);
    const t = r.top(z);
    const s = r.pose.x * 0.31 + side * 7.7;
    const a = wob(z * 0.55, s);
    const b = wob(z * 0.34, s + 13);
    const c = wob(z * 0.9, s + 29);
    const reach = crustReach(r, side, z);
    const edgeY = t - 0.1 - Math.max(0, wob(z * 1.3, s + 5)) * 0.16;
    // it starts where the drawn deck ends (down in a crease or up on a back)
    const lipIn = r.surf(side * hw, z) - 0.003;
    const rows: ReadonlyArray<readonly [number, number]> = [[0, lipIn], [reach * 0.55, t - 0.035 - Math.max(0, c) * 0.06], [reach, edgeY]];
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
    const y4 = Math.min(y2 - 0.4, -2.4 + (1.3 + a * 0.3) * spur);
    // the face between: blocks about a metre long standing proud or set back, so a tall flank is broken rock in uprights
    const block = (k: number): number => wob(Math.floor(z * 1.05 + k * 0.37) * 3.71, s + k * 11);
    const mid = (f: number, k: number): readonly [number, number] => [clamp(out2 + (out4 - out2) * f * 0.7 + block(k) * 0.62), y2 + (y4 - y2) * f + block(k + 3) * Math.min(0.45, (y2 - y4) * 0.14)];
    const full: ReadonlyArray<readonly [number, number]> = [[reach, edgeY], [out2, y2], mid(0.3, 1), mid(0.36, 2), mid(0.72, 2), [out4, y4], [Math.min(out4, 1.1), -RAMP_SKIRT_M]];
    const sea = Math.max(-2.2, r.water(side * (hw + 0.9), z));
    const profile = aboveWater(full, sea, ABOVE);
    const [wl, wy] = profile[ABOVE - 1]!;
    for (const [back, down] of UNDERCUT) profile.push([Math.max(-1.4, wl - back), Math.min(wy - down, r.top(z) - 0.12 - down * 0.5)]);
    profile.push([Math.min(out4, 1.1), -RAMP_SKIRT_M]);
    profile.forEach(([out, y], j) => {
      const k = (i * P + j) * 3;
      pts[k] = side * (hw + out);
      pts[k + 1] = Math.max(-RAMP_SKIRT_M, y);
      pts[k + 2] = z + (j === 0 || j >= ABOVE ? 0 : wob(z * 1.7, j * 3.1 + s) * 0.28);
    });
  }
  crust.waterY = r.pose.y;
  crust.grid(n, 3, top, { flip: side > 0 }, r.F.base);
  g.waterY = r.pose.y;
  // columns run out and down, rows toward +z: on the +x side that winds inward unless it is flipped
  g.grid(n, P, pts, { flip: side > 0 }, r.F.base);
}

/**
 * The levee a flow builds along each of its edges: a knuckled ridge of set lava standing up beside the wedge (never over it), swelling
 * and thinning, broken through here and there, rising out of the sea at the entry. It is what gives a ramp its height and its broken
 * outline from the helm.
 */
function levee(r: R, g: GeoBuilder, side: -1 | 1): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const z0 = -hl - 0.35;
  const z1 = hl + 0.3;
  const n = Math.ceil((z1 - z0) / (0.55 * leanness(r.ctx))) + 1;
  const P = 7;
  const pts = new Float32Array(n * P * 3);
  const crest: number[] = [];
  const at: number[] = [];
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * i) / (n - 1);
    const t = z <= hl ? r.top(z) : -(z - hl) * 1.6;
    const s = r.pose.x * 0.23 + side * 5.3;
    const swell = 0.16 + 0.84 * unit(wob(z * 0.37, s) * 0.95 + 0.55);
    const knuckle = 0.68 + 0.52 * Math.abs(Math.sin(z * 1.75 + wob(z * 0.6, s + 9) * 2.4));
    const rise = unit((hl + 0.3 - z) / Math.max(4, r.L * 0.28));
    const end = i === 0 || i === n - 1 ? 0.15 : 1;
    const H = 0.86 * swell * knuckle * rise * end;
    const shift = wob(z * 0.5, s + 21) * 0.22;
    const profile: Array<readonly [number, number]> = [
      [-0.32, t - 0.98], [0.06, t - 0.2 + H * 0.66], [0.5 + shift, t - 0.12 + H], [0.95 + shift, t - 0.16 + H * 0.7],
      [1.34 + shift, t - 0.3 + H * 0.18], [1.52 + shift, t - 0.82], [1.2, t - 1.7],
    ];
    // its outer side turns back under where the sea reaches it (see UNDERCUT)
    const sea = r.water(side * (hw + 1.1), z);
    for (let j = 3; j < profile.length; j++) {
      const [out, y] = profile[j]!;
      if (y >= sea) continue;
      const [o0, y0] = profile[j - 1]!;
      const wl = y0 > sea ? o0 + (out - o0) * ((y0 - sea) / (y0 - y)) : o0;
      // (never further in than its own inner face: on a banked sea the side can lie deeper than the deck is high, and a foot
      // turned in past that face stood proud of the wedge)
      profile[j] = [Math.max(-0.3, Math.min(out, wl - (sea - y) * 2.8)), y];
    }
    profile.forEach(([out, y], j) => {
      const k = (i * P + j) * 3;
      const rough = j > 0 && j < P - 1 ? wob(z * 1.9, j * 4.1 + s) * 0.12 : 0;
      pts[k] = side * (hw + out + rough * 0.6);
      pts[k + 1] = y + rough;
      pts[k + 2] = z + (j > 0 && j < P - 1 ? wob(z * 1.3, j * 2.3 + s) * 0.22 : 0);
    });
    crest.push(t - 0.1 + H);
    at.push(z);
  }
  g.waterY = r.pose.y;
  g.grid(n, P, pts, { flip: side > 0 }, r.F.base);
  // blocks of its own crust riding on the crest
  for (let i = 3; i < n - 2; i += 3 + Math.floor(r.rnd() * 4)) {
    const size = 0.2 + r.rnd() * 0.3;
    const q = world(r, side * (hw + 0.35 + r.rnd() * 0.55), crest[i]! - size * 0.2, at[i]!);
    boulder(g, q[0], q[1], q[2], size, size * (0.6 + r.rnd() * 0.45), size * (0.9 + r.rnd() * 0.7), Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.8);
  }
}

/** The broken edge of the crust jutting past the lip. */
function lipCrust(r: R, g: GeoBuilder): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const m = Math.max(5, Math.ceil(r.W / 0.9) + 1);
  const pts = new Float32Array(m * 3 * 3);
  for (let i = 0; i < m; i++) {
    const x = -hw + (r.W * i) / (m - 1);
    const reach = 0.1 + unit(wob(x * 0.52, r.pose.z * 0.21) * 0.9 + 0.3) * 2.0 + unit(wob(x * 1.7, 3.3)) * 0.55;
    const root = r.surf(x, -hl) - 0.002;
    const rows: ReadonlyArray<readonly [number, number]> = [[reach, root - 0.22 - reach * 0.34], [reach * 0.55, root - 0.08 - reach * 0.08], [0, root]];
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

/** The melt lying open at the bottom of each skylight: an uneven pool, hottest where the crust broke last. */
function skylightLava(r: R, lava: LavaBatch, holes: readonly Skylight[]): void {
  holes.forEach((h, k) => {
    const rows: LavaRow[] = [];
    const n = 8;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const z = h.z + (t - 0.5) * h.rz * 1.36;
      const x = h.x + wob(z * 0.8, k * 4.3) * 0.5;
      const w = h.rx * 0.62 * Math.pow(Math.sin(Math.PI * (0.07 + t * 0.86)), 0.7) * (0.82 + wob(z * 1.4, k + r.pose.x) * 0.3);
      // the pool is flat: it lies at the depth of the middle of the hole
      const bed = Math.min(r.surf(h.x, h.z) + 0.3 + (r.top(z) - r.top(h.z)), r.top(z) - 0.12);
      const p = world(r, x - w, bed, z);
      const q = world(r, x + w, bed, z);
      rows.push({ x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, z: (p[2] + q[2]) / 2, sx: (q[0] - p[0]) / 2, sy: (q[1] - p[1]) / 2, sz: (q[2] - p[2]) / 2, along: t * h.rz * 2 + k * 11, heat: 0.98 + r.rnd() * 0.2 });
    }
    lava.ribbon(rows, 5, 2);
  });
}

/** Dim broken heat lying in the creases between the ropes: the bows of the flow read from the helm. */
function ropeHeat(r: R, lava: LavaBatch, deck: Deck): void {
  const hl = r.L / 2;
  for (const crease of deck.creases) {
    for (const [a, b] of deck.lanes) {
      if (r.rnd() > (r.W > 40 ? 0.42 : 0.62)) continue;
      const from = a + (b - a) * (0.03 + r.rnd() * 0.3);
      const to = a + (b - a) * (0.68 + r.rnd() * 0.3);
      const heat = 0.62 + r.rnd() * 0.3;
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
        const y = r.surf(x, z) + 0.035;
        const p = world(r, x, y, z - 0.1);
        const q = world(r, x, y, z + 0.1);
        along += 0.7;
        rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: along + crease.n * 5, heat });
      }
      if (rows.length > 2) lava.ribbon(rows, 3, 3);
    }
  }
}

/**
 * The front of the flow: tongues of rubble running down to wherever the sea really lies under each of them, turning back in under
 * themselves there (see UNDERCUT) and only far down coming out again to a deep foot. No shelf is left just awash and no wall stands
 * in the shallows: either one drew the surf as a net of foam with ruled edges.
 */
function tongue(r: R, g: GeoBuilder): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  // past the deck's own corners it closes the ends of the broken flanks
  const left = hw + crustReach(r, -1, hl);
  const right = hw + crustReach(r, 1, hl);
  const cols = Math.max(6, Math.ceil((left + right) / (1.05 * leanness(r.ctx))) + 1);
  const rows = 4 + UNDERCUT.length + 1;
  const pts = new Float32Array(rows * cols * 3);
  for (let j = 0; j < cols; j++) {
    const x = -left + ((left + right) * j) / (cols - 1);
    const past = unit((Math.abs(x) - hw) / 0.8);
    const y0 = Math.min(-0.004, r.surf(Math.max(-hw, Math.min(hw, x)), hl) - 0.002) - past * 0.16;
    const side = unit((Math.abs(x) - hw + 1.5) / 2.1);
    const reach = Math.max(0.35, 1.5 + wob(x * 0.37, r.pose.z * 0.13) * 1.3 + wob(x * 1.15, 2.4) * 0.6 - side * 0.9);
    const sea = Math.max(-1.9, r.water(x, hl + reach * 0.7));
    // how much rubble slope stands above the sea here (none where the front is drowned already)
    const dry = Math.max(0, y0 - sea);
    // a drowned front runs on in fingers of unlike length just under the water, so the surf over it never ends along a ruled line
    // (not where the sea already stands well over the deck: there the fingers only spread the surf further out)
    const finger = sea - y0 > 0.34 ? 0.08 : Math.max(0.08, unit(wob(x * 0.55, r.pose.z * 0.31 + 17) * 1.5 + 0.35) * 3.2 * (1 - side * 0.6) + wob(x * 1.9, 8.2) * 0.35);
    const toe = dry > 0.12 ? reach * Math.min(1, 0.3 + dry * 0.7) : finger;
    const wl = dry > 0.12 ? sea - 0.04 : Math.min(y0 - 0.1 - finger * 0.07, sea - 0.04);
    /** [metres past the entry, height] */
    const profile: Array<readonly [number, number]> = [[0, y0], [toe * 0.34, y0 + (wl - y0) * 0.2], [toe * 0.72, y0 + (wl - y0) * 0.64], [toe, wl]];
    for (const [back, down] of UNDERCUT) profile.push([toe - back, Math.min(wl - down, -0.1 - down * 0.5)]);
    profile.push([Math.max(1.25, toe * 0.6 + 0.9) + wob(x * 0.9, 3.7) * 0.5, -RAMP_SKIRT_M - 0.4 + wob(x * 0.63, 6.1) * 0.35]);
    profile.forEach(([along, y], i) => {
      const k = (i * cols + j) * 3;
      const rough = i > 0 && i < 4 ? wob(x * 1.35, i * 2.7 + r.pose.x) : 0;
      pts[k] = x + rough * 0.24;
      pts[k + 1] = Math.max(-RAMP_SKIRT_M - 0.4, y - Math.abs(rough) * 0.16);
      pts[k + 2] = hl + along + rough * 0.22;
    });
  }
  g.waterY = r.pose.y;
  g.grid(rows, cols, pts, { flip: true }, r.F.base);
  // blocks that rolled off the front, standing out of the sea at unlike distances
  for (let x = -hw + 0.8; x < hw - 0.5; x += 1.7 + r.rnd() * 3.2) {
    const size = 0.26 + r.rnd() * r.rnd() * 0.7;
    const z = hl + 0.6 + r.rnd() * 2.4;
    const q = world(r, x, r.water(x, z) - size * 0.22, z);
    boulder(g, q[0], q[1], q[2], size * 1.15, size * (0.55 + r.rnd() * 0.4), size, Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.7);
  }
}

/** The face under the lip: ragged, stepping back as it goes down. */
function lipFace(r: R, g: GeoBuilder, depth: number): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const m = Math.max(5, Math.ceil(r.W / 0.9) + 1);
  const P = 4;
  const pts = new Float32Array(m * P * 3);
  for (let i = 0; i < m; i++) {
    const x = -hw + (r.W * i) / (m - 1);
    const a = wob(x * 0.6, r.pose.x * 0.2);
    const root = r.surf(x, -hl) - 0.002;
    const ys = [root, Math.min(root - 0.12, r.H * 0.62 - 0.3 - Math.abs(a) * 0.3), Math.min(root - 0.45, r.H * 0.22 - 0.35 + a * 0.3), -depth];
    const zs = [0, 0.15 + Math.abs(a) * 0.55, 0.5 + wob(x * 1.1, 4.2) * 0.35, 0.95 + a * 0.3];
    for (let j = 0; j < P; j++) {
      const k = (i * P + j) * 3;
      pts[k] = x; pts[k + 1] = ys[j]!; pts[k + 2] = -hl - zs[j]!;
    }
  }
  g.waterY = r.pose.y;
  g.grid(m, P, pts, { flip: false }, r.F.base);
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
        const p = world(r, px, r.surf(px, pz) + 0.035, pz);
        const q = world(r, px + dz * w, r.surf(px + dz * w, pz - dx * w) + 0.035, pz - dx * w);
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
      const p = world(r, x, r.surf(x, z) + 0.03, z);
      const q = world(r, x + w, r.surf(x + w, z) + 0.03, z);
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
      const p = world(r, xx, r.surf(xx, z) + 0.03, z);
      const q = world(r, xx, r.surf(xx, z + w) + 0.03, z + w);
      rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: xx - x + k * 6, heat: 1.05 });
    }
    lava.ribbon(rows, 3, 1);
    if (k % 2 === 0) {
      const z = -hl + 0.36 + r.rnd() * 0.25;
      const sx = x + (x1 - x) * (0.2 + r.rnd() * 0.6);
      const q = world(r, sx, r.surf(sx, z) - 0.03, z);
      boulder(stones, q[0], q[1], q[2], 0.24 + r.rnd() * 0.16, 0.09, 0.17 + r.rnd() * 0.08, k, r.rnd() * 6);
    }
    x = x1 + 0.3 + r.rnd() * 1.4;
    k++;
  }
}

/** A tongue of young lava that has set: stone and reef ramps. */
function flowRamp(r: R, out: Out, lava: LavaBatch, reef: boolean): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const wide = r.W > 40;
  const channels = channelsFor(r);
  const holes = skylightsFor(r);
  const deck = flowDeck(r, out.rock('flow'), channels, holes);
  r.surf = (x, z) => deck.sample(x, z);
  channelLava(r, lava, channels);
  skylightLava(r, lava, holes);
  ropeHeat(r, lava, deck);
  tongue(r, out.rock('flow'));
  lipCrust(r, out.rock('flow'));
  for (const side of [-1, 1] as const) flank(r, out.rock('flow'), out.rock(reef && side > 0 ? 'sulfur' : 'basalt'), side);
  lipFace(r, out.rock('basalt'), RAMP_SKIRT_M);
  for (const side of [-1, 1] as const) {
    levee(r, out.rock('flow'), side);
    // rounded blocks of the flow's own crust shed down the flank into the sea, heaped unevenly, a stump of column among them
    for (let z = hl - 0.9; z > -hl + 0.2; z -= 1.3 + r.rnd() * 1.7) {
      const size = 0.42 + r.rnd() * r.rnd() * 0.62;
      const out_ = Math.min(RAMP_SHOULDER_M - size * 1.16, 0.55 + r.rnd() * 1.3);
      const edge = r.top(z);
      const look = reef && r.rnd() < 0.4 ? 'sulfur' : 'basalt';
      const sea = r.water(side * (hw + out_), z);
      const q = world(r, side * (hw + out_), Math.min(edge - 0.1, sea) - 0.3 + r.rnd() * 0.34, z);
      const g = out.rock(look);
      g.waterY = r.pose.y;
      boulder(g, q[0], q[1], q[2], size, size * (0.55 + r.rnd() * 0.4), size * (0.85 + r.rnd() * 0.6), Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.5);
      if (r.rnd() < 0.62 && edge > 0.55) {
        const upper = size * (0.55 + r.rnd() * 0.25);
        const p = world(r, side * (hw + Math.min(RAMP_SHOULDER_M - upper * 1.2, out_ * 0.5 + 0.25)), Math.max(sea + 0.1, edge * (0.28 + r.rnd() * 0.3)) - upper * 0.35, z - 0.45 + r.rnd() * 0.9);
        boulder(g, p[0], p[1], p[2], upper * 0.85, upper * 0.7, upper, Math.floor(r.rnd() * 4), r.rnd() * 6, (r.rnd() - 0.5) * 0.7);
      }
      if (r.rnd() < 0.3) {
        const radius = 0.36 + r.rnd() * 0.3;
        const p = world(r, side * (hw + 0.5 + radius * 0.5 + r.rnd() * 0.2), -RAMP_SKIRT_M, z + 0.7);
        const topY = reef ? edge * (0.6 + r.rnd() * 0.3) - 0.3 : edge * (0.3 + r.rnd() * 0.4) - 0.25;
        column(g, p[0], p[1], p[2], radius, topY + RAMP_SKIRT_M, 1 + Math.floor(r.rnd() * 3), r.rnd() * 3, (r.rnd() - 0.5) * 0.12, (r.rnd() - 0.5) * 0.12);
      }
    }
    // threads of fire in the cleft inside the levee, short and broken
    for (let z = hl - 2.5; z > -hl + 1.5; z -= 2.8 + r.rnd() * 3.2) {
      const run = 0.9 + r.rnd() * 1.8;
      const rows: LavaRow[] = [];
      for (let i = 0; i <= 4; i++) {
        const zz = Math.max(-hl + 0.4, z - (run * i) / 4);
        const x = side * (hw - 0.34 - r.rnd() * 0.16);
        const w = 0.14 * Math.sin(((i + 0.6) / 5.2) * Math.PI);
        const p = world(r, x, r.surf(x, zz) + 0.05, zz);
        const q = world(r, x + w, r.surf(x + w, zz) + 0.07, zz);
        rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: q[1] - p[1], sz: q[2] - p[2], along: (run * i) / 4 + z, heat: 0.74 });
      }
      lava.ribbon(rows, 3, 1);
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

/** A steel member of section w x h from a to b (ramp frame). */
function beam(r: R, g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-3) g.box(r.F.m((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, w, h, len, Math.atan2(dx, dz), -Math.asin(dy / len), 0));
}

/** A round member from a to b (ramp frame). */
function tube(r: R, g: GeoBuilder, a: readonly [number, number, number], b: readonly [number, number, number], radius: number, seg = 5): void {
  const p = world(r, a[0], a[1], a[2]);
  const q = world(r, b[0], b[1], b[2]);
  pipe(g, p[0], p[1], p[2], q[0], q[1], q[2], radius, seg);
}

/** Where the fallen section's deck is creased (a share of its length from the middle, toward the entry). */
const CREASE = 0.1;
/** How far the creased deck hangs under the wedge at (x, z): never over it, deepest along the crease, more down one side. */
function buckle(r: R, x: number, z: number): number {
  const hl = r.L / 2;
  const zk = r.L * CREASE;
  const along = z > zk ? (hl - z) / (hl - zk) : (z + hl) / (zk + hl);
  return 0.02 + unit(along) * 0.34 * (1 + (x / (r.W / 2)) * 0.45);
}

/**
 * A fallen section of the derrick, lying on the rail car's footprint: three plate girders creased where it struck, cross beams, bays
 * of open grating, rusted plates that have sprung and bays torn right out with their bars hanging; a bent hand rail down each side,
 * the lattice leg it was under the deck, the girders snapped off at the lip and bent away under the sea at its foot, rows of amber
 * stud lamps in chevrons. Open steel everywhere: never a flat board.
 */
function trussRamp(r: R, out: Out): void {
  const hw = r.W / 2;
  const hl = r.L / 2;
  const zk = r.L * CREASE;
  const steel = out.surface('rustSteel');
  const hazard = out.surface('hazard');
  const deckY = (x: number, z: number): number => r.top(z) - buckle(r, x, z);
  const girders = [-hw + 0.42, -0.55, hw - 0.42];
  // the girders: a top flange at the deck, a deep web and a bottom flange, creased at one place
  for (const x of girders) {
    for (const [z0, z1] of [[hl, zk], [zk, -hl]] as const) {
      const y0 = deckY(x, z0);
      const y1 = deckY(x, z1);
      beam(r, steel, x, y0 - 0.08, z0, x, y1 - 0.08, z1, 0.56, 0.13);
      beam(r, steel, x, y0 - 0.46, z0, x, y1 - 0.46, z1, 0.13, 0.66);
      beam(r, steel, x, y0 - 0.84, z0, x, y1 - 0.84, z1, 0.44, 0.12);
      // web stiffeners
      for (let k = 1; k < 4; k++) {
        const z = z0 + ((z1 - z0) * k) / 4;
        steel.box(r.F.m(x, deckY(x, z) - 0.46, z, 0.34, 0.64, 0.09));
      }
    }
  }
  // cross beams, and the bays between them
  const count = Math.max(4, Math.round(r.L / 2.7));
  const cross: number[] = [];
  for (let i = 0; i <= count; i++) cross.push(hl - 0.15 - ((r.L - 0.3) * i) / count);
  for (const z of cross) {
    for (let k = 0; k + 1 < girders.length; k++) beam(r, steel, girders[k]!, deckY(girders[k]!, z) - 0.27, z, girders[k + 1]!, deckY(girders[k + 1]!, z) - 0.27, z, 0.24, 0.34);
  }
  for (let i = 0; i < count; i++) {
    const z0 = cross[i]!;
    const z1 = cross[i + 1]!;
    for (let k = 0; k + 1 < girders.length; k++) {
      const x0 = girders[k]! + 0.3;
      const x1 = girders[k + 1]! - 0.3;
      const roll = r.rnd();
      // a fixed rhythm with chance in it: no two bays alike side by side, and a torn one every few
      const kind = (i * 2 + k) % 7 === 3 ? 2 : roll < 0.36 ? 1 : roll < 0.86 ? 0 : 2;
      if (kind === 1) {
        // a sprung plate: sitting low and askew in its bay
        const x = (x0 + x1) / 2;
        const sink = 0.07 + r.rnd() * 0.17;
        const tilt = (r.rnd() - 0.5) * 0.045;
        const pitch = Math.atan2(deckY(x, z1) - deckY(x, z0), z0 - z1) + (r.rnd() - 0.5) * 0.06;
        steel.box(r.F.m(x + (r.rnd() - 0.5) * 0.25, (deckY(x, z0) + deckY(x, z1)) / 2 - sink - Math.abs(tilt) * (x1 - x0) * 0.5, (z0 + z1) / 2, (x1 - x0) * (0.76 + r.rnd() * 0.22), 0.07, (z0 - z1) * (0.66 + r.rnd() * 0.28), (r.rnd() - 0.5) * 0.09, pitch, tilt));
        // two flats welded across it
        for (const f of [0.3, 0.72] as const) {
          const z = z0 + (z1 - z0) * f;
          beam(r, steel, x0 + 0.15, deckY(x0, z) - sink * 0.55, z, x1 - 0.2 - r.rnd(), deckY(x1, z) - sink * 0.55, z + (r.rnd() - 0.5) * 0.2, 0.13, 0.07);
        }
      } else if (kind === 0) {
        // open grating: bars along it on two flats, a bar gone here and there, one sprung down
        const n = Math.max(3, Math.floor((x1 - x0) / (0.52 * (r.ctx.quality === 'low' ? 1.9 : r.ctx.quality === 'medium' ? 1.5 : 1))));
        for (let j = 0; j <= n; j++) {
          const x = x0 + ((x1 - x0) * j) / n;
          const state = r.rnd();
          if (state < 0.07) continue;
          const droop = state < 0.16 ? 0.35 + r.rnd() * 0.5 : 0;
          // (round bar of three sides: half the cost of a box and no different at a boat's distance)
          tube(r, steel, [x, deckY(x, z0) - 0.07, z0], [x + (droop ? (r.rnd() - 0.5) * 0.3 : 0), deckY(x, z1) - 0.07 - droop, z1 + droop * 0.4], 0.055, 3);
        }
        for (const f of [0.33, 0.68] as const) {
          const z = z0 + (z1 - z0) * f;
          beam(r, steel, x0 - 0.05, deckY(x0, z) - 0.14, z, x1 + 0.05, deckY(x1, z) - 0.14, z, 0.09, 0.06);
        }
      } else {
        // torn out: what is left of its bars hangs into the hole
        for (let j = 0; j < 4; j++) {
          const x = x0 + (x1 - x0) * (0.08 + r.rnd() * 0.84);
          const from = r.rnd() < 0.5 ? z0 : z1;
          const into = from === z0 ? -1 : 1;
          const reach = 0.5 + r.rnd() * 1.3;
          const y = deckY(x, from) - 0.09;
          const mid: [number, number, number] = [x + (r.rnd() - 0.5) * 0.4, y - 0.18 - r.rnd() * 0.25, from + into * reach * 0.62];
          tube(r, steel, [x, y, from], mid, 0.05, 4);
          tube(r, steel, mid, [mid[0] + (r.rnd() - 0.5) * 0.5, mid[1] - 0.35 - r.rnd() * 0.5, mid[2] + into * reach * 0.3], 0.045, 4);
        }
      }
      // the braces under the bay
      tube(r, steel, [x0, deckY(x0, z0) - 0.84, z0], [x1, deckY(x1, z1) - 0.84, z1], 0.075, 4);
    }
  }
  for (const side of [-1, 1] as const) {
    // the hand rail: posts leaning every which way, two rails between those that still stand, one length of it hanging in the sea
    let last: { top: [number, number, number]; mid: [number, number, number] } | null = null;
    const hung = 2 + Math.floor(r.rnd() * 3) + (side > 0 ? 2 : 0);
    for (let i = 0; i < cross.length; i++) {
      const z = cross[i]!;
      const x = side * (hw + 0.14);
      const y = deckY(side * hw, z) - 0.1;
      beam(r, steel, side * (hw - 0.4), y - 0.04, z, x + side * 0.05, y - 0.04, z, 0.12, 0.12);
      if (r.rnd() < 0.17) { last = null; continue; }
      const lean = side * (0.04 + r.rnd() * r.rnd() * 0.62);
      const h = 0.86 + r.rnd() * 0.2;
      const top: [number, number, number] = [x + lean, y + h * (1 - Math.abs(lean) * 0.4), z + (r.rnd() - 0.5) * 0.35];
      const mid: [number, number, number] = [x + lean * 0.5, (y + top[1]) / 2, (z + top[2]) / 2];
      tube(r, steel, [x, y - 0.3, z], top, 0.065, 5);
      if (last) {
        tube(r, steel, last.top, top, 0.06, 4);
        tube(r, steel, last.mid, mid, 0.045, 4);
      }
      if (i === hung) {
        const a: [number, number, number] = [x + side * 0.9, y - 0.2, z - 1.5];
        tube(r, steel, top, a, 0.06, 4);
        tube(r, steel, a, [x + side * 1.5, y - 1.7, z - 2.7], 0.06, 4);
        last = null;
        continue;
      }
      last = { top, mid };
    }
    // chords and braces of the lattice leg it was, below and beside the deck
    tube(r, steel, [side * (hw + 0.35), -0.45, hl + 0.8], [side * (hw + 0.5), r.H - 0.5, -hl - 1.4], 0.34, 7);
    tube(r, steel, [side * (hw + 0.4), -1.7, hl * 0.4], [side * (hw + 0.9), -1.4, -hl], 0.28, 6);
    for (let k = 0; k <= 7; k++) {
      const z = hl - (k / 7) * r.L;
      tube(r, steel, [side * (hw + 0.42), r.top(z) - 0.6, z], [side * (hw + 0.6), -1.6, z - (k % 2 ? 1.6 : -1.6)], 0.16);
      tube(r, steel, [side * (hw - 0.4), deckY(side * hw, z) - 0.84, z], [side * (hw + 0.45), r.top(z) - 0.62, z], 0.13, 4);
    }
    // torn members thrown out of the lip end
    tube(r, steel, [side * hw * 0.8, r.H - 0.9, -hl - 0.2], [side * (hw + 1.8), r.H + 0.8 + r.rnd(), -hl - 2.6], 0.22);
  }
  // the snapped end at the lip: each girder torn off at its own length and bent its own way, a plate hanging, cables
  girders.forEach((x, k) => {
    const y = deckY(x, -hl);
    const reach = 0.7 + r.rnd() * 1.9;
    const drop = k === 1 ? 1.1 + r.rnd() * 0.5 : 0.1 + r.rnd() * 0.55;
    const bend = (r.rnd() - 0.5) * 0.9;
    beam(r, steel, x, y - 0.1, -hl, x + bend, y - 0.1 - drop, -hl - reach, 0.52, 0.12);
    beam(r, steel, x, y - 0.46, -hl, x + bend * 0.9, y - 0.5 - drop, -hl - reach * 0.72, 0.13, 0.62);
    beam(r, steel, x, y - 0.84, -hl, x - bend * 0.5, y - 1.5 - r.rnd() * 0.5, -hl - 0.5 - r.rnd(), 0.42, 0.11);
    beam(r, hazard, x + bend * 0.62, y - 0.1 - drop * 0.62 + 0.02, -hl - reach * 0.62, x + bend * 0.96, y - 0.08 - drop * 0.96, -hl - reach * 0.96, 0.54, 0.14);
    const c: [number, number, number] = [x + bend + (r.rnd() - 0.5), y - 1.2 - drop - r.rnd(), -hl - reach - 0.4];
    tube(r, steel, [x + bend * 0.4, y - 0.55, -hl - reach * 0.4], c, 0.045, 4);
    tube(r, steel, c, [c[0] + (r.rnd() - 0.5) * 1.4, -1.9, c[2] + 0.5], 0.045, 4);
  });
  beam(r, steel, girders[0]! + 0.5, r.H - 1.15, -hl - 0.55, girders[1]! - 0.9, r.H - 2.1, -hl - 0.9, 2.3, 0.09);
  mast(steel, world(r, -hw - 0.2, -1.2, -hl - 1), world(r, hw + 0.2, -1.2, -hl - 1), 1.8, 1.8, 4, 0.3);
  // the foot: the girders bent away under the sea, torn plates lying on them, the lattice's diagonals still crossing between
  const ends = girders.map((x) => {
    const y = deckY(x, hl) - 0.1;
    const reach = 2.6 + r.rnd() * 2.6;
    const mid: [number, number, number] = [x + (r.rnd() - 0.5) * 0.5, y - reach * 0.24, hl + reach * 0.52];
    const end: [number, number, number] = [mid[0] + (r.rnd() - 0.5) * 1.3, y - reach * 0.74, hl + reach];
    beam(r, steel, x, y, hl, mid[0], mid[1], mid[2], 0.5, 0.13);
    beam(r, steel, mid[0], mid[1], mid[2], end[0], end[1], end[2], 0.46, 0.12);
    beam(r, steel, x, y - 0.4, hl, mid[0], mid[1] - 0.42, mid[2], 0.12, 0.6);
    beam(r, steel, mid[0], mid[1] - 0.42, mid[2], end[0], end[1] - 0.42, end[2], 0.12, 0.54);
    return { mid, end };
  });
  for (let k = 0; k + 1 < ends.length; k++) {
    const a = ends[k]!;
    const b = ends[k + 1]!;
    tube(r, steel, a.mid, b.end, 0.1, 4);
    tube(r, steel, b.mid, a.end, 0.1, 4);
    const x = (girders[k]! + girders[k + 1]!) / 2 + (r.rnd() - 0.5) * 1.2;
    const y = deckY(x, hl) - 0.24 - r.rnd() * 0.3;
    const reach = 1.1 + r.rnd() * 1.9;
    beam(r, steel, x, y, hl - 0.2, x + (r.rnd() - 0.5), y - reach * 0.42, hl + reach, 1.6 + r.rnd() * 1.8, 0.08);
  }
  // the pier it landed across: the two outer girder walls reach far down under its middle
  for (const x of [girders[0]!, girders[2]!]) mast(steel, world(r, x, -RAMP_SKIRT_M, hl * 0.4), world(r, x, deckY(x, -hl * 0.5) - 0.9, -hl * 0.5), 0.9, 0.9, 3, 0.2);
  studMarks(r, out, deckY);
}

/** The fallen section's own marks: amber stud lamps set in two chevrons along the girders' way, and a few lamps at the torn lip. */
function studMarks(r: R, out: Out, deckY: (x: number, z: number) => number): void {
  const hl = r.L / 2;
  const studs = out.glow(PAL.arrow, 2.1);
  for (const z of [-r.L * 0.2, r.L * 0.22]) {
    for (const a of chevronArms(0, z, Math.min(r.W * 0.3, 3.6))) {
      for (let k = 0; k < 4; k++) {
        const s = (k / 3 - 0.5) * a.len;
        const x = a.x + Math.sin(a.yaw) * s;
        const zz = a.z + Math.cos(a.yaw) * s;
        studs.box(r.F.m(x, deckY(x, zz) - 0.015, zz, 0.2, 0.06, 0.26, a.yaw));
      }
    }
  }
  const lamps = out.glow(PAL.core, 1.5);
  for (const x of [-r.W * 0.36, -r.W * 0.08, r.W * 0.31]) lamps.box(r.F.m(x + (r.rnd() - 0.5), deckY(x, -hl + 0.3) - 0.02, -hl + 0.3, 0.3, 0.07, 0.22));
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
      surf: (_x, z) => def.height * (0.5 - z / def.length),
      water: (x, z) => ctx.frame(def.branch, def.s - z, def.u + x, 0).y - pose.y,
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
      if (def.kind === 'railcar') trussRamp(r, out); else flowRamp(r, out, lava, def.kind === 'reef');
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
      if (def.kind === 'railcar') trussRamp(r, out); else flowRamp(r, out, staticLava, def.kind === 'reef');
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
