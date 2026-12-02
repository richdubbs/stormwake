/**
 * Shared pieces of the Synesthesia Rapids scenery.
 *
 *  - SYN palette (full spectrum, reds included) and SYN_PATTERNS (every repeating pattern a boat drives past,
 *    registered with core/flashSafety: builders take period / scroll / contrast from these objects).
 *  - synShared(ctx): one per track runtime. The trip uniforms, a seconds uniform for the shaders, the clearance
 *    index, and disposal of every material / geometry the modules create (the SceneKit never disposes them).
 *  - Clearance: "nothing solid-looking inside |u| <= halfWidth below 24 m above local water", on every branch.
 *  - Small geometry helpers (thin struts, flat polygons) on top of the kit's GeoBuilder.
 *
 * NO STROBING: colour, glow and contrast are unrestricted, but bold contrast only comes on patterns long enough to
 * flow past rather than flicker. Painted surfaces wear the DMT library (paintSurface): their beat swell is the
 * library's own, and patterns the boat races past ride dream offsets and are blurred by speed (courseMotion). The
 * static neon swells gently with uGlow and the beat pulse. Audio and the beat move geometry, phase and hue. Everything is
 * build-time except the DynamicParts, which do not allocate.
 */
import * as THREE from 'three/webgpu';
import { LUMA_B, LUMA_G, LUMA_R, beatSwellCurve, hexToLinear, registerPattern } from '../../../core/flashSafety';
import { clamp, wrapDelta } from '../../../core/math';
import {
  WORLD_PULSE_SHARE, WORLD_SOFTEN, courseBeat, courseColor, dreamAdvance, worldGradeNode, type CourseLookOptions,
  type WorldClass,
} from '../../../rendering/trip/courseDmt';
import { dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../rendering/trip/dmt/palette';
import type { DmtPatternId } from '../../../rendering/trip/dmt/patterns';
import { TripUniforms } from '../../../rendering/trip/TripUniforms';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { SYNESTHESIA_MIN_CLEAR_HEIGHT } from '../../layouts/synesthesia';
import type { SplineNode, TrackSpline } from '../../TrackSpline';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { SceneKit } from '../kit/SceneKit';
import type { BuildContext, DynamicPart, TrackFrame } from '../kit/types';

/** BuildContext already carries `trip`; the name stays for the module's public index. */
export type SynBuildContext = BuildContext;

export const SYN = {
  cyan: '#00f0ff',
  teal: '#00ffb3',
  violet: '#8a2bff',
  magenta: '#ff12c8',
  red: '#ff1744',
  orange: '#ff6a00',
  gold: '#ffc400',
  lime: '#7dff1a',
  blue: '#2f5bff',
  ice: '#c9f4ff',
  deep: '#1b1240',
  indigo: '#2a0a70',
  lilac: '#d19bff',
} as const;

/** The hue wheel, in order, for anything that should run through the whole rainbow. */
export const SYN_RAINBOW: readonly string[] = [
  SYN.magenta, SYN.red, SYN.orange, SYN.gold, SYN.lime, SYN.teal, SYN.cyan, SYN.blue, SYN.violet,
];

export const SYN_PATTERNS = {
  /** Domain-warped tie-dye bands and melting drips on the canyon walls: huge, blazing, slow enough to flow. */
  tieDye: registerPattern({ name: 'syn:tieDye', periodM: 150, scrollMps: 4, contrast: 0.85, area: 0.5 }),
  /** Petal arches of the tunnel over the Lotus Slipstream: rainbow hues of equal-luminance neighbours. */
  lotusPetals: registerPattern({ name: 'syn:lotusPetals', periodM: 14, scrollMps: 0, contrast: 0.05, area: 0.2 }),
  /** Buoy light lines: tiny steady emitters. */
  buoys: registerPattern({ name: 'syn:buoys', periodM: 12, scrollMps: 0, contrast: 0.8, area: 0.01 }),
  /** Cross lines on the underside deck of the floating river and its apron. */
  deckGrid: registerPattern({ name: 'syn:deckGrid', periodM: 24, scrollMps: 0, contrast: 0.095, area: 0.4 }),
  /** Equalizer monolith faces and their small bright caps. */
  monolithFaces: registerPattern({ name: 'syn:monolithFaces', periodM: 14, scrollMps: 0, contrast: 0.095, area: 0.25 }),
  monolithCaps: registerPattern({ name: 'syn:monolithCaps', periodM: 14, scrollMps: 0, contrast: 0.95, area: 0.012 }),
  /** Gothic nave arches and stained windows: still, far apart. */
  naveArches: registerPattern({ name: 'syn:naveArches', periodM: 80, scrollMps: 0, contrast: 0.9, area: 0.15 }),
  naveWindows: registerPattern({ name: 'syn:naveWindows', periodM: 60, scrollMps: 0, contrast: 0.8, area: 0.2 }),
  /** Kaleidoscope Vortex: fine rings on the shell, neon ribs, spiralling water ribbons. */
  tubeRings: registerPattern({ name: 'syn:tubeRings', periodM: 24, scrollMps: 0, contrast: 0.09, area: 0.6 }),
  tubeRibs: registerPattern({ name: 'syn:tubeRibs', periodM: 56, scrollMps: 0, contrast: 0.9, area: 0.1 }),
  tubeRibbons: registerPattern({ name: 'syn:tubeRibbons', periodM: 72, scrollMps: 30, contrast: 0.85, area: 0.3 }),
  /** Upward-scrolling bands of the side ribbons on the light-waterfall climb. */
  lightRise: registerPattern({ name: 'syn:lightRise', periodM: 70, scrollMps: 24, contrast: 0.85, area: 0.25 }),
  /** Fin pairs of the launch structure: still, 60 m apart. */
  launchFins: registerPattern({ name: 'syn:launchFins', periodM: 60, scrollMps: 0, contrast: 0.9, area: 0.15 }),

  // ───── the ride's rooms and set pieces (interiors/*, ride/*). Every pattern they repeat is registered here: still ones
  // at 64 m or more (1.95 Hz at 125 m/s), or faint, or tiny thin emitters. Builders take period, scroll and contrast from
  // these objects, never their own numbers. ─────
  /** Fine tile paint of an interior shell: faint, so a room never flickers however fast the boat runs through it. */
  roomShell: registerPattern({ name: 'syn:roomShell', periodM: 24, scrollMps: 0, contrast: 0.09, area: 0.6 }),
  /** Neon rib rings of a shell, one every 64 m (the slowest full-contrast rhythm the rule allows). */
  roomRibs: registerPattern({ name: 'syn:roomRibs', periodM: 64, scrollMps: 0, contrast: 0.9, area: 0.12 }),
  /** The lit rims along both water edges of a room: a lamp every 12 m, tiny steady emitters. */
  roomRims: registerPattern({ name: 'syn:roomRims', periodM: 12, scrollMps: 0, contrast: 0.8, area: 0.01 }),
  /** The Heart Chamber's lamp row (beats 5 to 8 of the phrase): a lamp every 16 m. */
  lampRow: registerPattern({ name: 'syn:lampRow', periodM: 16, scrollMps: 0, contrast: 0.95, area: 0.008 }),
  /** Stray notes drifting toward a mouth: small emitters, 12 m apart. */
  notes: registerPattern({ name: 'syn:notes', periodM: 12, scrollMps: 0, contrast: 0.95, area: 0.004 }),
  /** The heart chamber's contracting walls (their geometry rides the beat swell; the paint is slow). */
  heartWall: registerPattern({ name: 'syn:heartWall', periodM: 64, scrollMps: 0, contrast: 0.85, area: 0.35 }),
  /** The petals of the Third Eye's iris. */
  irisPetals: registerPattern({ name: 'syn:irisPetals', periodM: 64, scrollMps: 0, contrast: 0.85, area: 0.1 }),
  /** The Lotus Crown's petals and the ten petals of the counter lotus. */
  crownPetals: registerPattern({ name: 'syn:crownPetals', periodM: 64, scrollMps: 0, contrast: 0.85, area: 0.15 }),
  /** Mirror panels of the Mirror World. */
  mirrorPanels: registerPattern({ name: 'syn:mirrorPanels', periodM: 64, scrollMps: 0, contrast: 0.8, area: 0.2 }),
  /** Bands of an organ pipe. */
  pipeBands: registerPattern({ name: 'syn:pipeBands', periodM: 64, scrollMps: 0, contrast: 0.85, area: 0.2 }),
  /** Slow blobs of the Lava Lamp Grotto (80 m: 1.6 Hz). */
  lavaBlobs: registerPattern({ name: 'syn:lavaBlobs', periodM: 80, scrollMps: 0, contrast: 0.9, area: 0.2 }),
  /** Floating clock faces of the Rabbit Hole. */
  clockFaces: registerPattern({ name: 'syn:clockFaces', periodM: 64, scrollMps: 0, contrast: 0.9, area: 0.05 }),
  /** Pearly lustre of the oyster hall. */
  pearlLustre: registerPattern({ name: 'syn:pearlLustre', periodM: 64, scrollMps: 0, contrast: 0.7, area: 0.3 }),
  /** Panes of the Bell Tower's stained glass. */
  glassPanes: registerPattern({ name: 'syn:glassPanes', periodM: 64, scrollMps: 0, contrast: 0.85, area: 0.2 }),
  /** Tombs and columns of the Sunken Crypt. */
  tombs: registerPattern({ name: 'syn:tombs', periodM: 64, scrollMps: 0, contrast: 0.8, area: 0.1 }),
  /** The skirts that curl over the Half-Pipe above 24 m. */
  halfPipeSkirt: registerPattern({ name: 'syn:halfPipeSkirt', periodM: 80, scrollMps: 0, contrast: 0.85, area: 0.4 }),
  /** Tentacle veils of the corkscrew jellyfish. */
  tentacles: registerPattern({ name: 'syn:tentacles', periodM: 72, scrollMps: 0, contrast: 0.85, area: 0.3 }),
} as const;

/** Spoke passages per second of the rotating mandala patterns (the layout allows 2). */
export const MANDALA_SPOKE_HZ = 1.9;
export const MANDALA_SPOKE_HZ_REDUCE = 0.4;

export const CLEAR_H = SYNESTHESIA_MIN_CLEAR_HEIGHT;

export function luminanceOf(hex: string): number {
  const c = hexToLinear(hex);
  return LUMA_R * c.r + LUMA_G * c.g + LUMA_B * c.b;
}

/** Linear rgb of `hex` rescaled to relative luminance `lum` (equal-luminance palettes). */
export function lumaMatched(hex: string, lum: number): THREE.Vector3 {
  const c = hexToLinear(hex);
  const k = lum / Math.max(1e-4, LUMA_R * c.r + LUMA_G * c.g + LUMA_B * c.b);
  return new THREE.Vector3(c.r * k, c.g * k, c.b * k);
}

/**
 * The most any channel of a static neon line may be, in linear light. Asking a deep blue, violet or magenta for the
 * luminance of cyan drives its one strong channel far past this, where the tone map turns it pale: a tube of it a few
 * metres from the camera then showed as a flat, near-white slab standing in the picture.
 */
export const GLOW_PEAK = 2.8;

/** The emissive intensity of colour `hex` at relative luminance `lum`, held to GLOW_PEAK on its strongest channel. */
export function glowIntensity(hex: string, lum: number): number {
  const c = hexToLinear(hex);
  const wanted = lum / Math.max(0.02, luminanceOf(hex));
  return Math.floor(Math.min(wanted, GLOW_PEAK / Math.max(1e-4, c.r, c.g, c.b)) * 100) / 100;
}

/**
 * Static emissive builder of colour `hex` at relative luminance `lum`, or as near to it as GLOW_PEAK allows (all of
 * them share one palette material).
 */
export function glowBuilder(ctx: BuildContext, hex: string, lum: number, x: number, z: number): GeoBuilder {
  return ctx.kit.emissive(hex, glowIntensity(hex, lum), x, z);
}

// ───────────────────────────── TSL helpers ─────────────────────────────

export const LUMA_WEIGHTS = [LUMA_R, LUMA_G, LUMA_B] as const;

/** Saturation of the spectrum, and how far it is evened out: 1 would give every hue the same brightness. */
const PALETTE_SHARPEN = 1.7;
const PALETTE_EVEN = 0.55;
const PALETTE_PIVOT = 0.32;

/**
 * The course palette at phase `t` (revolutions): the whole saturated spectrum, reds, golds and greens included,
 * around relative luminance `lum`. Brightness rises and falls once per revolution (yellow is brighter than blue).
 */
export function paletteNode(t: Node, lum: Node): Node {
  const a = t.mul(Math.PI * 2);
  const wave = T.vec3(
    T.cos(a).mul(0.5).add(0.5),
    T.cos(a.sub((Math.PI * 2) / 3)).mul(0.5).add(0.5),
    T.cos(a.sub((Math.PI * 4) / 3)).mul(0.5).add(0.5),
  );
  const raw = T.pow(wave, T.vec3(PALETTE_SHARPEN)).add(0.02);
  const y = T.dot(raw, T.vec3(LUMA_R, LUMA_G, LUMA_B));
  return raw.mul(lum).div(y.mul(PALETTE_EVEN).add((1 - PALETTE_EVEN) * PALETTE_PIVOT));
}

/** The same palette on the CPU (tests and vertex colours): linear rgb around luminance `lum`. */
export function paletteCpu(t: number, lum: number): [number, number, number] {
  const channel = (n: number): number =>
    Math.pow(0.5 + 0.5 * Math.cos(Math.PI * 2 * (t - n / 3)), PALETTE_SHARPEN) + 0.02;
  const r = channel(0);
  const g = channel(1);
  const b = channel(2);
  const y = LUMA_R * r + LUMA_G * g + LUMA_B * b;
  const k = lum / (y * PALETTE_EVEN + (1 - PALETTE_EVEN) * PALETTE_PIVOT);
  return [r * k, g * k, b * k];
}

/**
 * A smooth swell on every beat, 0..1, for geometry and size (never brightness). It follows Trip Intensity and is
 * still under Reduce Flashing.
 */
export function beatSwellNode(trip: TripUniforms): Node {
  const c = T.cos(trip.uSongBeat.mul(Math.PI * 2)).mul(0.5).add(0.5);
  return c.mul(c).mul(trip.uIntensity).mul(trip.uReduce.oneMinus());
}

/** The same swell on the CPU, for DynamicParts. Allocates nothing. */
export function beatSwellOf(trip: TripUniforms): number {
  return beatSwellCurve(trip.uSongBeat.value as number) * (trip.uIntensity.value as number)
    * (1 - (trip.uReduce.value as number));
}

/** The ONLY brightness factor of the course's materials: uGlow and the governed beat pulse. */
export function governed(color: Node, trip: TripUniforms): Node {
  return color.mul(trip.uGlow).mul(trip.uPulse.mul(WORLD_PULSE_SHARE).add(1));
}

/** uHue (radians) as palette revolutions. */
export function hueTurns(trip: TripUniforms): Node {
  return trip.uHue.mul(1 / (Math.PI * 2));
}

/** Fade of additive effects with view distance (they ignore fog: fog colour would be added). */
export function distanceFade(near: number, far: number): Node {
  return T.smoothstep(near, far, T.length(T.positionView)).oneMinus();
}

export function additiveMaterial(name: string): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  m.fog = false;
  return m;
}

export function opaqueMaterial(name: string, doubleSide = false): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  if (doubleSide) m.side = THREE.DoubleSide;
  return m;
}

// ───────────────────────────── DMT surfaces ─────────────────────────────

export interface PaintOptions extends CourseLookOptions {
  level?: Node | number;
  glow?: number;
  /** Which brightness ceiling holds it (courseDmt WORLD_CEIL): 'wall' unless told otherwise. */
  surface?: WorldClass;
}

/**
 * A DMT pattern at coordinates `p` whose pixel footprint is `px`, as course light. Takes no derivatives, so it may sit
 * in a branch; measure `px` (dmtPixelNode) at the top of the colour Fn and keep it in a variable.
 */
export function paintSurface(shared: SynShared, id: DmtPatternId, p: Node, px: Node, options: PaintOptions = {}): Node {
  const wide = T.float(px).mul(WORLD_SOFTEN);
  return courseColor(shared.trip, dmtSignalNode(id, p, wide, shared.trip.dmt, shared.trip.detail), options);
}

/** A neon trim on a painted surface: a jewel at `turns`, swelling gently with the beat. */
export function neonNode(trip: TripUniforms, turns: Node): Node {
  const jewel = dmtJewelNode(turns.add(trip.dmt.hue)).mul(courseBeat(trip).mul(0.3).add(1.1));
  return worldGradeNode(trip, jewel, 'accent').mul(trip.uGlow);
}

/** Distance reads as distance: far surfaces sink into a deep jewel dusk, so the folds never flatten the course. */
export function depthHaze(shared: SynShared, color: Node, near: number, far: number, amount = 0.72): Node {
  const away = T.length(T.positionView);
  const dusk = dmtJewelNode(shared.trip.dmt.hue.add(0.66).add(away.mul(0.0006))).mul(0.045);
  return T.mix(color, dusk, T.smoothstep(near, far, away).mul(amount));
}

export interface CourseMotion {
  /** Metres of motion blur at this speed (a share of one frame's travel at 60 frames a second). */
  readonly blur: Node;
  /** A dream offset for features repeating every `period` metres along the course (see courseDmt). */
  dream(period: number): Node;
}

const motions = new WeakMap<SynShared, CourseMotion>();

/** How fast the camera runs along the course, for the surfaces it races past. One per runtime. */
export function courseMotion(ctx: BuildContext, shared: SynShared): CourseMotion {
  let motion = motions.get(shared);
  if (motion) return motion;
  const blur: Node = T.uniform(0);
  const dreams: { period: number; offset: number; uniform: Node }[] = [];
  const lap = ctx.spline.length(0);
  const course = shared.trip.course;
  let speed = 0;
  let lastS = course.focusMainS;
  motion = {
    blur,
    dream(period: number): Node {
      let found = dreams.find((d) => d.period === period);
      if (!found) dreams.push((found = { period, offset: 0, uniform: T.uniform(0) }));
      return found.uniform;
    },
  };
  motions.set(shared, motion);
  ctx.addDynamic({
    update(dt: number): void {
      if (!(dt > 0)) return;
      const step = Math.min(dt, 0.1);
      const moved = wrapDelta(course.focusMainS, lastS, lap);
      lastS = course.focusMainS;
      // resets and cuts do not count as speed
      if (Math.abs(moved) < 30) speed += (clamp(moved / step, -150, 150) - speed) * Math.min(1, step * 4);
      blur.value = Math.min(0.32, (Math.abs(speed) / 60) * 0.15);
      for (let i = 0; i < dreams.length; i++) {
        const d = dreams[i]!;
        d.offset = dreamAdvance(d.offset, speed, d.period, step, d.period * 4096);
        d.uniform.value = d.offset;
      }
    },
    dispose(): void {
      motions.delete(shared);
    },
  });
  return motion;
}

// ───────────────────────────── clearance ─────────────────────────────

/** Along-tangent half length each ~3 m spline node stands for (generous, so the outsides of bends have no gaps). */
const NODE_REACH = 2.7;
/** Largest `margin` a query may pass. */
export const MAX_MARGIN = 16;
const CELL = 24;
/** Water may be covered by geometry this far below it (floors, decks) without counting as an intrusion. */
export const BELOW_WATER_OK = 1.2;

const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

export class Clearance {
  private readonly cells = new Map<number, SplineNode[]>();
  private readonly all: SplineNode[] = [];
  /** Which branch each node belongs to, and that branch's length and whether it closes (blockedByOthers). */
  private readonly owner = new Map<SplineNode, number>();
  private readonly lengths: number[] = [];
  private readonly closes: boolean[] = [];

  constructor(spline: TrackSpline) {
    for (let b = 0; b < spline.branchCount; b++) {
      this.lengths.push(spline.length(b));
      this.closes.push(spline.branchInfo(b).closed);
      for (const node of spline.samples(b)) {
        const n = node as SplineNode;
        this.all.push(n);
        this.owner.set(n, b);
        const reach = n.w + MAX_MARGIN + NODE_REACH;
        for (let ix = Math.floor((n.x - reach) / CELL); ix <= Math.floor((n.x + reach) / CELL); ix++) {
          for (let iz = Math.floor((n.z - reach) / CELL); iz <= Math.floor((n.z + reach) / CELL); iz++) {
            const k = cellKey(ix, iz);
            let list = this.cells.get(k);
            if (!list) this.cells.set(k, (list = []));
            list.push(n);
          }
        }
      }
    }
  }

  /** Water height of every channel cross-section whose footprint (widened by `margin`) covers (x, z). */
  private visit(x: number, z: number, margin: number, found: (waterY: number, node: SplineNode) => boolean): boolean {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    const m = Math.min(margin, MAX_MARGIN);
    for (let i = 0; i < list.length; i++) {
      const n = list[i]!;
      const dx = x - n.x;
      const dz = z - n.z;
      const reach = n.w + m + NODE_REACH;
      if (dx * dx + dz * dz > reach * reach) continue;
      const h = Math.hypot(n.tx, n.tz) || 1;
      const along = (dx * n.tx + dz * n.tz) / h;
      if (Math.abs(along) > NODE_REACH) continue;
      const u = dx * n.rx + dz * n.rz;
      if (Math.abs(u) > n.w + m) continue;
      if (found(n.y + clamp(u, -n.w, n.w) * n.bankTan + (along * n.ty) / h, n)) return true;
    }
    return false;
  }

  /** True when the point lies in a channel's clear volume: over its water footprint, below water + 24 m. */
  blocked(x: number, y: number, z: number, margin = 0, below = BELOW_WATER_OK): boolean {
    return this.visit(x, z, margin, (w) => y > w - below && y < w + CLEAR_H);
  }

  /**
   * blocked() for geometry that belongs to branch `own` at distance `s` along it (a room's shell, its rims and ribs):
   * the stretch of that branch within `reach` m of `s` is not counted, because the geometry is built clear of it, and a
   * margin may then be as wide as it must be (MAX_MARGIN) to keep a long triangle that straddles another channel's edge
   * out of that channel. Every other branch counts, and so does a far part of the same one (the lap passing over itself).
   */
  blockedByOthers(
    x: number, y: number, z: number, margin: number, own: number, s: number, reach = 160, below = BELOW_WATER_OK,
  ): boolean {
    return this.visit(x, z, margin, (w, n) => {
      if (!(y > w - below && y < w + CLEAR_H)) return false;
      if (this.owner.get(n) !== own) return true;
      const d = Math.abs(n.s - s);
      const apart = this.closes[own] ? Math.min(d, this.lengths[own]! - d) : d;
      return apart >= reach;
    });
  }

  /** True when anything standing at (x, z) from y0 up to y1 would reach into a clear volume. */
  columnBlocked(x: number, z: number, y0: number, y1: number, margin = 0): boolean {
    return this.visit(x, z, margin, (w) => y1 > w - BELOW_WATER_OK && y0 < w + CLEAR_H);
  }

  /** Lowest channel water covering (x, z) widened by `margin`; Infinity when there is none. */
  lowestWater(x: number, z: number, margin = 0): number {
    let best = Infinity;
    this.visit(x, z, margin, (w) => {
      if (w < best) best = w;
      return false;
    });
    return best;
  }

  /**
   * For free-flying scenery of horizontal radius `radius` whose lowest point is `bottomY`: true when every channel
   * within `radius + margin` of (x, z) is at least `above` metres under it. Linear scan, build time only.
   */
  airClear(x: number, bottomY: number, z: number, radius: number, margin: number, above = CLEAR_H + 2): boolean {
    for (let i = 0; i < this.all.length; i++) {
      const n = this.all[i]!;
      const dx = x - n.x;
      const dz = z - n.z;
      const reach = n.w + radius + margin;
      if (dx * dx + dz * dz > reach * reach) continue;
      if (bottomY < n.y + n.w * Math.abs(n.bankTan) + above) return false;
    }
    return true;
  }
}

// ───────────────────────────── per-runtime shared state ─────────────────────────────

export interface SynShared {
  readonly trip: TripUniforms;
  /** Seconds (the runtime's update time, wrapped hourly) for shader animation. */
  readonly time: Node;
  readonly clear: Clearance;
  /** Dispose `item` with the track runtime. */
  own<X extends { dispose(): void }>(item: X): X;
  /** Add an animated / custom-attribute mesh to the runtime root: no shadows, never static-merged. */
  addMesh(ctx: BuildContext, mesh: THREE.Mesh, name: string, cullDist?: number): THREE.Mesh;
}

const sharedByKit = new WeakMap<SceneKit, SynShared>();

export function synShared(ctx: BuildContext): SynShared {
  let s = sharedByKit.get(ctx.kit);
  if (s) return s;
  const owned = new Set<{ dispose(): void }>();
  const time: Node = T.uniform(0);
  s = {
    // ctx.trip is the App's one TripUniforms; without it the course renders in its neutral state.
    trip: ctx.trip ?? new TripUniforms(),
    time,
    clear: new Clearance(ctx.spline),
    own(item) {
      owned.add(item);
      return item;
    },
    addMesh(c, mesh, name, cullDist) {
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.userData.noMerge = true;
      if (cullDist !== undefined) mesh.userData.cullDist = cullDist;
      c.root.add(mesh);
      owned.add(mesh.geometry);
      owned.add(mesh.material as THREE.Material);
      return mesh;
    },
  };
  sharedByKit.set(ctx.kit, s);
  const clock: DynamicPart = {
    update(_dt: number, t: number): void {
      time.value = Number.isFinite(t) ? ((t % 3600) + 3600) % 3600 : 0;
    },
    dispose(): void {
      for (const item of owned) item.dispose();
      owned.clear();
      sharedByKit.delete(ctx.kit);
    },
  };
  ctx.addDynamic(clock);
  return s;
}

// ───────────────────────────── geometry ─────────────────────────────

export type V3 = [number, number, number];

/** World point at (branch, s, u), `h` metres above the local water (u beyond the edge uses the edge water). */
export function trackPoint(ctx: BuildContext, branch: number, s: number, u: number, h: number, out?: TrackFrame): TrackFrame {
  return ctx.frame(branch, s, u, h, out ?? ({} as TrackFrame));
}

let prism: THREE.BufferGeometry | null = null;

/** Unit three-sided prism along X (length 1, radius 1): six triangles, no caps. */
function unitPrism(): THREE.BufferGeometry {
  if (prism) return prism;
  const pos: number[] = [];
  const nrm: number[] = [];
  const ring = [0, 1, 2].map((i) => {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 3;
    return [Math.sin(a), Math.cos(a)] as const; // (y, z)
  });
  for (let i = 0; i < 3; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 3]!;
    let ny = a[0] + b[0];
    let nz = a[1] + b[1];
    const l = Math.hypot(ny, nz) || 1;
    ny /= l;
    nz /= l;
    const q: V3[] = [[-0.5, a[0], a[1]], [0.5, a[0], a[1]], [0.5, b[0], b[1]], [-0.5, b[0], b[1]]];
    // wind so the face normal points outward
    const e1: V3 = [q[1]![0] - q[0]![0], q[1]![1] - q[0]![1], q[1]![2] - q[0]![2]];
    const e2: V3 = [q[2]![0] - q[0]![0], q[2]![1] - q[0]![1], q[2]![2] - q[0]![2]];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const order = cy * ny + cz * nz >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) {
      pos.push(...q[k]!);
      nrm.push(0, ny, nz);
    }
  }
  prism = new THREE.BufferGeometry();
  prism.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  prism.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return prism;
}

const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** A thin neon strut of radius `r` between two world points (six triangles). */
export function strut(g: GeoBuilder, a: Readonly<V3>, b: Readonly<V3>, r: number): void {
  _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _dir.length();
  if (len < 1e-3) return;
  _dir.divideScalar(len);
  _quat.setFromUnitVectors(X_AXIS, _dir);
  _mid.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  _mat.compose(_mid, _quat, _scale.set(len, r, r));
  g.add(unitPrism(), _mat);
}

export function polyline(g: GeoBuilder, pts: readonly Readonly<V3>[], r: number, closed = false): void {
  for (let i = 0; i + 1 < pts.length; i++) strut(g, pts[i]!, pts[i + 1]!, r);
  if (closed && pts.length > 2) strut(g, pts[pts.length - 1]!, pts[0]!, r);
}

/** Flat convex polygon (fan), visible from both sides. */
export function polygon(g: GeoBuilder, pts: readonly Readonly<V3>[]): void {
  if (pts.length < 3) return;
  const pos: number[] = [];
  const nrm: number[] = [];
  const a = pts[0]!;
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 1; i + 1 < pts.length; i++) {
    const b = pts[i]!;
    const c = pts[i + 1]!;
    e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    n.crossVectors(e1, e2);
    if (n.lengthSq() < 1e-10) continue;
    n.normalize();
    pos.push(...a, ...b, ...c, ...a, ...c, ...b);
    for (let k = 0; k < 3; k++) nrm.push(n.x, n.y, n.z);
    for (let k = 0; k < 3; k++) nrm.push(-n.x, -n.y, -n.z);
  }
  if (pos.length === 0) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.add(geo);
  geo.dispose();
}

/** Indexed grid geometry with named float attributes; quads for which `keep` is false are left out. */
export class AttrGrid {
  private readonly pos: number[] = [];
  private readonly index: number[] = [];
  private readonly attrs: Array<{ name: string; size: number; data: number[] }>;
  private count = 0;

  constructor(spec: ReadonlyArray<readonly [name: string, size: number]>) {
    this.attrs = spec.map(([name, size]) => ({ name, size, data: [] }));
  }

  get triangleCount(): number { return this.index.length / 3; }

  /**
   * rows x cols vertices; `vertex(r, c, out)` fills the position and returns the attribute values in spec order
   * (flattened). A quad is emitted when `keep` accepts all four of its corners.
   */
  grid(
    rows: number, cols: number, vertex: (r: number, c: number, out: V3) => readonly number[],
    keep?: (r: number, c: number, p: Readonly<V3>) => boolean,
  ): void {
    const base = this.count;
    const ok = new Uint8Array(rows * cols);
    const p: V3 = [0, 0, 0];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const values = vertex(r, c, p);
        this.pos.push(p[0], p[1], p[2]);
        let o = 0;
        for (const a of this.attrs) {
          for (let k = 0; k < a.size; k++) a.data.push(values[o++]!);
        }
        ok[r * cols + c] = !keep || keep(r, c, p) ? 1 : 0;
        this.count++;
      }
    }
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        const a = r * cols + c;
        if (!ok[a] || !ok[a + 1] || !ok[a + cols] || !ok[a + cols + 1]) continue;
        this.index.push(base + a, base + a + 1, base + a + cols, base + a + 1, base + a + cols + 1, base + a + cols);
      }
    }
  }

  /** Geometry holding only the vertices some kept triangle uses; null when empty. */
  build(): THREE.BufferGeometry | null {
    if (this.index.length === 0) return null;
    const remap = new Int32Array(this.count).fill(-1);
    const used: number[] = [];
    const idx = new Uint32Array(this.index.length);
    for (let i = 0; i < this.index.length; i++) {
      const v = this.index[i]!;
      let n = remap[v]!;
      if (n < 0) {
        n = used.length;
        remap[v] = n;
        used.push(v);
      }
      idx[i] = n;
    }
    const g = new THREE.BufferGeometry();
    const take = (source: number[], size: number): THREE.BufferAttribute => {
      const out = new Float32Array(used.length * size);
      for (let i = 0; i < used.length; i++) for (let k = 0; k < size; k++) out[i * size + k] = source[used[i]! * size + k]!;
      return new THREE.BufferAttribute(out, size);
    };
    g.setAttribute('position', take(this.pos, 3));
    for (const a of this.attrs) g.setAttribute(a.name, take(a.data, a.size));
    g.setIndex(new THREE.BufferAttribute(used.length < 65536 ? Uint16Array.from(idx) : idx, 1));
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** Evenly spaced values from a to b (both included), at most `step` apart. */
export function span(a: number, b: number, step: number): number[] {
  const n = Math.max(1, Math.ceil((b - a) / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(a + ((b - a) * i) / n);
  return out;
}
