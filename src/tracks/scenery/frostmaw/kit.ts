/**
 * FROSTMAW FJORD scenery kit: the palette, the stated luminance floor, the registered flash patterns, small owner / frame helpers
 * and the two custom node materials (aurora curtains, fractured ice).
 *
 * Nothing in the scenery of this course reads the audio or the beat: every glow and every drift here is a slow function of the
 * shared fx time (periods of 8 s and longer), and every repeating pattern a boat drives past is registered with
 * core/flashSafety.registerPattern and built from the object it returns (tests/frostmaw-flash.test.ts lists them).
 */
import * as THREE from 'three/webgpu';
import { registerPattern } from '../../../core/flashSafety';
import type { PatternSpec } from '../../../core/flashSafety';
import { T, type Node } from '../../../rendering/vfx/tsl';
import type { BuildContext, TrackFrame } from '../kit/types';

// ───────────────────────────── palette ─────────────────────────────

/** Every colour the course's own geometry uses. Surfaces near the route must stay at or above LUMINANCE_FLOOR (relLuma). */
export const PAL = {
  /** Lit edge markers and the glow of ice. */
  lantern: '#4cf2ff',
  lanternCore: '#d8fbff',
  iceGlow: '#59d8ff',
  veinGlow: '#37c8ff',
  /** Blaze markers before corners (a warm colour against the cold water: the only warm light on the open course). */
  blaze: '#ffb030',
  blazeHot: '#ff8a1e',
  /** Work lights and cabin windows of the harbor. */
  work: '#ffd9a0',
  window: '#ffc977',
  /** Aurora. */
  auroraGreen: '#46ffb2',
  auroraTeal: '#2fd6c8',
  auroraViolet: '#8a5cff',
  auroraRose: '#ff5ce0',
  /** Solid surfaces. */
  snow: '#e6f3ff',
  iceBlue: '#8fd4ff',
  iceDeep: '#2a78c8',
  sapphire: '#2f7fe0',
  rock: '#5d6975',
  steel: '#6f7f8f',
  /** The icebreaker's livery. */
  hullOrange: '#ff6a1a',
  hullBlack: '#2f3944',
  hullWhite: '#e8eef2',
  /** Cranes, huts and tanks. */
  craneYellow: '#e8b020',
  hutRed: '#b8452e',
  hutGrey: '#8e9aa6',
  tank: '#c8d3dc',
  /** Spray and steam. */
  steam: '#d4ecff',
} as const;

/** Relative luminance (linear sRGB, Rec. 709) of a #rrggbb colour. */
export function relLuma(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const r = lin(((n >> 16) & 255) / 255);
  const g = lin(((n >> 8) & 255) / 255);
  const b = lin((n & 255) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The luminance floor of the course: no colour of the course's own geometry near the route is darker than this relative luminance
 * (about sRGB #323a42). The water is the one dark thing, by design: it is black-cobalt, and the lit edge markers say where it ends.
 */
export const LUMINANCE_FLOOR = 0.025;

// ───────────────────────────── flash safety ─────────────────────────────

/** Slowest and fastest any lamp of the course pulses (Hz): well under core/flashSafety LAMP_MAX_HZ (2.5). */
export const LAMP_PULSE_HZ = 0.45;
/** The aurora's breathing and drift never go faster than one cycle per this many seconds. */
export const AURORA_MIN_PERIOD_S = 8;
/** The two slow waves of the aurora's brightness (periods in seconds, both at or above AURORA_MIN_PERIOD_S). */
export const AURORA_WAVE_PERIOD_S = 11;
export const AURORA_BREATH_PERIOD_S = 14;

/** The repeating patterns of the course. Builders MUST take period, scroll and contrast from these objects. */
export const PATTERNS = {
  /** Vertical rays of the aurora curtains: slow, wide and soft. */
  auroraRays: registerPattern({ name: 'frostmaw:auroraRays', periodM: 96, scrollMps: 4, contrast: 0.5, area: 0.3 }),
  /** Aurora light moving over the cavern walls and the water. */
  caveAurora: registerPattern({ name: 'frostmaw:caveAurora', periodM: 120, scrollMps: 2, contrast: 0.35, area: 0.25 }),
  /** Fracture veins of the ice walls and shards: faint (contrast under the strobe threshold) over wide areas. */
  iceVeins: registerPattern({ name: 'frostmaw:iceVeins', periodM: 9, scrollMps: 0, contrast: 0.085, area: 0.4 }),
  /** Small bright emitters: lantern posts, buoy lamps, blaze boards, work lights (each covers well under 2 percent of the view). */
  lanterns: registerPattern({ name: 'frostmaw:lanterns', periodM: 36, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  buoys: registerPattern({ name: 'frostmaw:buoys', periodM: 20, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  blaze: registerPattern({ name: 'frostmaw:blaze', periodM: 90, scrollMps: 0, contrast: 0.9, area: 0.01 }),
  /** Glints on the ice: a few tiny sparks that drift, never a field of flicker. */
  iceGlint: registerPattern({ name: 'frostmaw:iceGlint', periodM: 14, scrollMps: 0, contrast: 0.6, area: 0.008 }),
  /** Foam of the icebreaker's wake and the ramp crests: soft ribbons over a few percent of the view at most, scrolling slowly. */
  wakeFoam: registerPattern({ name: 'frostmaw:wakeFoam', periodM: 26, scrollMps: 2, contrast: 0.7, area: 0.015 }),
  /** Splash of the calving: a one-off burst (a few seconds, once a race), registered with its worst-case size. */
  splash: registerPattern({ name: 'frostmaw:splash', periodM: 60, scrollMps: 0, contrast: 0.6, area: 0.02 }),
  /** The lit base strip of the ice walls: a continuous steady line, registered so its period (one segment) is on record. */
  wallBase: registerPattern({ name: 'frostmaw:wallBase', periodM: 6, scrollMps: 0, contrast: 0.08, area: 0.05 }),
} as const satisfies Record<string, PatternSpec>;

/** A smooth lamp pulse: 1 + amp * sin, at most LAMP_PULSE_HZ. Never below 1 - amp. */
export function slowPulse(amp: number, phase: number, hz = LAMP_PULSE_HZ): (time: number) => number {
  const w = Math.PI * 2 * Math.min(hz, LAMP_PULSE_HZ);
  return (time: number) => 1 + amp * Math.sin(w * time + phase);
}

// ───────────────────────────── ownership and frames ─────────────────────────────

/** Things a module creates outside the kit; disposed with the runtime. */
export class Owned {
  private readonly items: Array<{ dispose(): void }> = [];
  private readonly objects: THREE.Object3D[] = [];
  own<X extends { dispose(): void }>(x: X): X { this.items.push(x); return x; }
  add<O extends THREE.Object3D>(parent: THREE.Object3D, o: O): O { this.objects.push(o); parent.add(o); return o; }
  dispose(): void {
    for (const o of this.objects) o.removeFromParent();
    this.objects.length = 0;
    for (const i of this.items) i.dispose();
    this.items.length = 0;
  }
}

/** Add a mesh that is animated or carries a custom material: never merged, never shadowed. `cull` is the draw distance in metres. */
export function worldMesh(
  ctx: BuildContext, owned: Owned, mesh: THREE.Mesh, name: string, opts: { cull?: number; ignoreBudget?: boolean } = {},
): THREE.Mesh {
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.noMerge = true;
  if (opts.cull !== undefined) mesh.userData.cullDist = opts.cull;
  if (opts.ignoreBudget) mesh.userData.budgetIgnore = true;
  owned.add(ctx.root, mesh);
  owned.own(mesh.geometry);
  return mesh;
}

export const mainLength = (ctx: BuildContext): number => ctx.spline.mainLength;

const _f: TrackFrame = {
  x: 0, y: 0, z: 0, cx: 0, cy: 0, cz: 0, tx: 0, ty: 0, tz: 0, rx: 0, rz: 0, yaw: 0, halfWidth: 0, branch: 0, s: 0, u: 0,
};

/** Frame on the main line (a fresh object, safe to keep). */
export function mainFrame(ctx: BuildContext, s: number, u = 0, h = 0): TrackFrame {
  return ctx.frame(0, Math.max(0, Math.min(ctx.spline.mainLength, s)), u, h, { ..._f });
}

/** Height of the static terrain at (x, z), or `fallback` where the terrain has nothing. */
export function groundY(ctx: BuildContext, x: number, z: number, fallback: number): number {
  const g = ctx.ground.heightAt(x, z);
  return g > -900 ? g : fallback;
}

export const smooth01 = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
export const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
export const TAU = Math.PI * 2;

/** Count scaled by the quality's decorative density (at least `min`). */
export const scaled = (ctx: BuildContext, n: number, min = 1): number => Math.max(min, Math.round(n * ctx.q.density));

// ───────────────────────────── aurora material ─────────────────────────────

/**
 * Slow drifting aurora curtains. Attribute `aRib` = (metres along the ribbon, 0 at the bright lower edge .. 1 at the faded top,
 * ribbon seed). Additive, unfogged, never depth-writing. Brightness changes only through the slow waves below (periods of 8 s
 * and longer) and the rays move at PATTERNS.auroraRays.scrollMps: no part of it can strobe.
 */
export function auroraMaterial(ctx: BuildContext, gain = 1): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:aurora';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  m.fog = false;
  const a: Node = T.attribute('aRib', 'vec3');
  const t: Node = ctx.fx.time as unknown as Node;
  const ray = PATTERNS.auroraRays;
  const x = a.x.add(t.mul(ray.scrollMps)); // rays slide along the curtain
  const k = (Math.PI * 2) / ray.periodM;
  const wave1 = T.sin(x.mul(k).add(a.z.mul(2.1))).mul(0.5).add(0.5);
  const wave2 = T.sin(x.mul(k * 2.3).add(t.mul(TAU / AURORA_WAVE_PERIOD_S)).add(a.z.mul(5.3))).mul(0.5).add(0.5);
  const rays = T.mix(1 - ray.contrast, 1, wave1.mul(0.65).add(wave2.mul(0.35)));
  // the whole curtain breathes: one slow wave (AURORA_BREATH_PERIOD_S), never darker than 60 percent
  const breath = T.sin(t.mul(TAU / AURORA_BREATH_PERIOD_S).add(a.z.mul(1.7))).mul(0.2).add(0.8);
  const h = a.y;
  const foot = T.smoothstep(0, 0.05, h);
  const body = T.pow(T.max(T.float(1).sub(h), 0), 1.7);
  const low = new THREE.Color(PAL.auroraGreen);
  const mid = new THREE.Color(PAL.auroraTeal);
  const high = new THREE.Color(PAL.auroraViolet);
  const col = T.mix(
    T.mix(T.vec3(low.r, low.g, low.b), T.vec3(mid.r, mid.g, mid.b), T.smoothstep(0.1, 0.45, h)),
    T.vec3(high.r, high.g, high.b), T.smoothstep(0.4, 0.95, h),
  );
  m.colorNode = T.vec4(col.mul(foot.mul(body).mul(rays).mul(breath).mul(gain)), 1);
  return m;
}

// ───────────────────────────── fractured ice material ─────────────────────────────

/**
 * Translucent blue ice with Voronoi-style fractures, as a material trick: a cheap 8-cell worley on the world position gives
 * facets (tone per cell) and veins (where the two nearest cells meet) that glow a little cyan, plus a fresnel rim so the shard
 * reads as lit from inside. Static in time (a 20 s breath of the veins at most), so it has no flicker to register beyond iceVeins.
 */
export function iceMaterial(
  scale = 0.11, deepHex: string = PAL.iceDeep, paleHex: string = PAL.iceBlue, name = 'frostmaw:ice',
): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  m.roughness = 0.14;
  m.metalness = 0.0;
  const p: Node = T.positionWorld.mul(scale).sub(0.5);
  const i = T.floor(p);
  const f = T.fract(p);
  const cell = (ox: number, oy: number, oz: number): { d: Node; id: Node } => {
    const c = i.add(T.vec3(ox, oy, oz));
    const h1 = T.fract(T.sin(T.dot(c, T.vec3(127.1, 311.7, 74.7))).mul(43758.5453));
    const h2 = T.fract(T.sin(T.dot(c, T.vec3(269.5, 183.3, 246.1))).mul(43758.5453));
    const h3 = T.fract(T.sin(T.dot(c, T.vec3(113.5, 271.9, 124.6))).mul(43758.5453));
    const feature = T.vec3(h1, h2, h3).add(T.vec3(ox, oy, oz));
    return { d: T.length(feature.sub(f)), id: h1 };
  };
  const cells = [cell(0, 0, 0), cell(1, 0, 0), cell(0, 1, 0), cell(1, 1, 0), cell(0, 0, 1), cell(1, 0, 1), cell(0, 1, 1), cell(1, 1, 1)];
  let d1: Node = cells[0]!.d;
  for (let k = 1; k < cells.length; k++) d1 = T.min(d1, cells[k]!.d);
  let d2: Node = cells[0]!.d.add(T.step(cells[0]!.d, d1).mul(9));
  let tone: Node = T.float(0);
  for (let k = 0; k < cells.length; k++) {
    const hit = T.step(cells[k]!.d, d1); // 1 for the nearest cell
    if (k > 0) d2 = T.min(d2, cells[k]!.d.add(hit.mul(9)));
    tone = tone.add(hit.mul(cells[k]!.id));
  }
  const edge = d2.sub(d1);
  const vein = T.float(1).sub(T.smoothstep(0.0, 0.13, edge)).mul(PATTERNS.iceVeins.contrast / 0.085);
  const deep = new THREE.Color(deepHex);
  const pale = new THREE.Color(paleHex);
  const base = T.mix(T.vec3(deep.r, deep.g, deep.b), T.vec3(pale.r, pale.g, pale.b), tone.mul(0.7).add(0.15));
  const view = T.normalize(T.cameraPosition.sub(T.positionWorld));
  const rim = T.pow(T.float(1).sub(T.saturate(T.dot(T.normalWorld, view))), 3);
  const glow = new THREE.Color(PAL.veinGlow);
  m.colorNode = base;
  m.emissiveNode = T.vec3(glow.r, glow.g, glow.b).mul(vein.mul(0.55).add(rim.mul(0.35)));
  return m;
}

// ───────────────────────────── geometry helpers ─────────────────────────────

/** Point `d` metres outside the channel edge on `side` (+1 right, -1 left) at main distance s, `h` above the water. */
export function edgeFrame(ctx: BuildContext, s: number, side: 1 | -1, d: number, h = 0): TrackFrame {
  const f0 = mainFrame(ctx, s, 0, 0);
  return mainFrame(ctx, s, side * (f0.halfWidth + d), h);
}

/** Linear spacing of n values from a to b inclusive. */
export function span(a: number, b: number, step: number): number[] {
  const out: number[] = [];
  for (let s = a; s <= b + 1e-6; s += step) out.push(s);
  return out;
}

/** Wrap-aware distance from s to the nearest of `list`. */
export function nearest(list: readonly number[], s: number): number {
  let best = Infinity;
  for (const v of list) best = Math.min(best, Math.abs(v - s));
  return best;
}

// ───────────────────────────── shared materials ─────────────────────────────

/** Painted surfaces of the course's own props (relative luminance of every colour is at or above LUMINANCE_FLOOR). */
export const PAINTS = {
  hullOrange: { color: PAL.hullOrange, rough: 0.5, metal: 0.2 },
  hullBlack: { color: PAL.hullBlack, rough: 0.55, metal: 0.3 },
  hullWhite: { color: PAL.hullWhite, rough: 0.45, metal: 0.1 },
  craneYellow: { color: PAL.craneYellow, rough: 0.6, metal: 0.2 },
  hutRed: { color: PAL.hutRed, rough: 0.8, metal: 0.0 },
  hutGrey: { color: PAL.hutGrey, rough: 0.75, metal: 0.1 },
  tank: { color: PAL.tank, rough: 0.5, metal: 0.3 },
  snow: { color: PAL.snow, rough: 0.9, metal: 0.0 },
  rock: { color: PAL.rock, rough: 0.9, metal: 0.0 },
  steel: { color: PAL.steel, rough: 0.5, metal: 0.5 },
} as const;
export type PaintName = keyof typeof PAINTS;

export interface FrostShared {
  paint(name: PaintName): THREE.Material;
  /** Translucent blue fractured ice (shards, hanging ice, icebergs, floes). */
  readonly ice: THREE.Material;
  /** The deeper sapphire of the glacier shelf. */
  readonly sapphire: THREE.Material;
  /** Pale wake ice and snow-white fractured ice (the wake swells, brash). */
  readonly pale: THREE.Material;
}

const sharedByKit = new WeakMap<object, FrostShared>();

/** The course's shared materials: built once per runtime, disposed with it. The first caller registers the disposal. */
export function shared(ctx: BuildContext): FrostShared {
  const have = sharedByKit.get(ctx.kit);
  if (have) return have;
  const owned = new Owned();
  const cache = new Map<PaintName, THREE.Material>();
  const made: FrostShared = {
    ice: owned.own(iceMaterial()),
    sapphire: owned.own(iceMaterial(0.07, '#1b4fb8', '#5aa8ff', 'frostmaw:sapphire')),
    pale: owned.own(iceMaterial(0.16, '#6fb6f2', '#eaf8ff', 'frostmaw:paleIce')),
    paint(name) {
      let m = cache.get(name);
      if (!m) {
        const p = PAINTS[name];
        m = owned.own(new THREE.MeshStandardNodeMaterial({ color: p.color, roughness: p.rough, metalness: p.metal }));
        m.name = `frostmaw:${name}`;
        m.side = THREE.DoubleSide; // grids (hulls, decks) are lit from either side whatever their winding
        cache.set(name, m);
      }
      return m;
    },
  };
  sharedByKit.set(ctx.kit, made);
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); sharedByKit.delete(ctx.kit); } });
  return made;
}
