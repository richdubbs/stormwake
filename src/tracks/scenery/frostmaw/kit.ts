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
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, TrackFrame } from '../kit/types';
import {
  clearIceMaterial, drapeIceMaterial, fissureMaterial, hallIceMaterial, paintAtlasMaterial, paintIndex, type PaintKey, floeTopMaterial, rockMaterial, soffitIceMaterial, snowMaterial,
} from './materials';
import { frostTextures } from './textures';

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
  /** The foam ribbons of the meltwater currents (boosters): a faint wave of light slides forward down them, 18 m long. */
  current: registerPattern({ name: 'frostmaw:current', periodM: 18, scrollMps: 7, contrast: 0.09, area: 0.07 }),
  /** The faint sheet of meltwater under those streaks, with broad soft arrowheads on the same wave: wide, so kept faint. */
  currentSheet: registerPattern({ name: 'frostmaw:currentSheet', periodM: 18, scrollMps: 7, contrast: 0.09, area: 0.08 }),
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
  const end: Node = T.attribute('aEnd', 'float');
  // finer rays of uneven width riding the same slow drift (noise, so nothing in them repeats), and a ragged soft hem
  const tex = frostTextures();
  const fine: Node = T.texture(tex.ice, T.vec2(x.div(610).add(a.z.mul(0.37)), a.z.mul(0.19))).b;
  const hem: Node = T.texture(tex.ice, T.vec2(x.div(430).add(a.z.mul(0.11)), 0.71)).a;
  const h: Node = T.max(a.y.sub(hem.mul(0.13)), 0);
  const foot = T.smoothstep(0, 0.17, h);
  const body = T.pow(T.max(T.float(1).sub(h), 0), 1.55).mul(fine.mul(0.62).add(0.62)).mul(end);
  const low = new THREE.Color(PAL.auroraGreen);
  const mid = new THREE.Color(PAL.auroraTeal);
  const high = new THREE.Color(PAL.auroraViolet);
  const col = T.mix(
    T.mix(T.vec3(low.r, low.g, low.b), T.vec3(mid.r, mid.g, mid.b), T.smoothstep(0.1, 0.45, h)),
    T.vec3(high.r, high.g, high.b), T.smoothstep(0.34, 0.8, h),
  );
  m.colorNode = T.vec4(col.mul(foot.mul(body).mul(rays).mul(breath).mul(gain)), 1);
  return m;
}

// ───────────────────────────── fractured ice material ─────────────────────────────

/**
 * Translucent blue ice with fractures, for the course's own ice (seracs, icicles, arches, brash): facets and veins from the ice
 * map (world space), snow lying on top, a fresnel rim so a shard reads as lit from inside. Static in time, so it has no flicker;
 * the veins stay at the registered iceVeins contrast.
 */
export function iceMaterial(
  scale = 0.11, deepHex: string = PAL.iceDeep, paleHex: string = PAL.iceBlue, name = 'frostmaw:ice',
): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  m.metalness = 0.0;
  const p: Node = T.positionWorld;
  const n: Node = T.normalWorldGeometry;
  const metres = 0.9 / scale;
  const aw: Node = T.pow(T.abs(n), T.vec3(4));
  const w: Node = aw.div(aw.x.add(aw.y).add(aw.z).add(1e-5));
  const tri = (tex: THREE.Texture, su: number, sv: number): Node => T.texture(tex, p.zy.div(T.vec2(su, sv))).mul(w.x)
    .add(T.texture(tex, p.xz.div(su)).mul(w.y)).add(T.texture(tex, p.xy.div(T.vec2(su, sv))).mul(w.z));
  const near: Node = tri(t.ice, metres, metres);
  const flow: Node = tri(t.ice, metres * 1.9, metres * 4.2);
  const tone: Node = T.saturate(near.r.mul(0.5).add(flow.b.mul(0.55)).add(flow.a.sub(0.5).mul(0.4)));
  const deep = new THREE.Color(deepHex);
  const pale = new THREE.Color(paleHex);
  let base: Node = T.mix(T.vec3(deep.r, deep.g, deep.b), T.vec3(pale.r, pale.g, pale.b), T.smoothstep(0.2, 0.75, tone));
  base = T.mix(base, T.vec3(0.82, 0.92, 0.98), T.smoothstep(0.74, 0.9, tone).mul(0.8));
  const snow: Node = T.smoothstep(0.58, 0.82, n.y.mul(T.faceDirection).add(flow.a.sub(0.5).mul(0.5)));
  base = T.mix(base, T.vec3(0.8, 0.88, 0.97), snow);
  const view: Node = T.normalize(T.cameraPosition.sub(p));
  const rim: Node = T.pow(T.float(1).sub(T.saturate(T.abs(T.dot(n, view)))), 3);
  const glow = new THREE.Color(PAL.veinGlow);
  const vein: Node = near.g.mul(PATTERNS.iceVeins.contrast / 0.085);
  m.colorNode = base;
  m.roughnessNode = T.mix(T.float(0.16), T.float(0.85), snow);
  m.emissiveNode = base.mul(0.12).add(T.vec3(glow.r, glow.g, glow.b).mul(vein.mul(0.07).add(rim.mul(0.2))).mul(snow.oneMinus()));
  const tx: Node = T.texture(t.iceN, p.zy.div(metres)).xy.mul(2).sub(1);
  const ty: Node = T.texture(t.iceN, p.xz.div(metres)).xy.mul(2).sub(1);
  const tz: Node = T.texture(t.iceN, p.xy.div(metres)).xy.mul(2).sub(1);
  const bend: Node = T.vec3(0, tx.y, tx.x).mul(w.x).add(T.vec3(ty.x, 0, ty.y).mul(w.y)).add(T.vec3(tz.x, tz.y, 0).mul(w.z));
  const bent: Node = T.normalize(n.add(bend.mul(0.9)));
  m.normalNode = bent.transformNormalByViewMatrix(T.cameraViewMatrix).mul(T.faceDirection);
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
  /** The rock of the buttresses standing out of the cathedral's walls (through kit.customTerrain, with the water level in waterY). */
  readonly outcrop: THREE.Material;
  /** The same stone with ice run down it and next to no snow: the wet rock step under the vault's water. */
  readonly stepRock: THREE.Material;
  /** Pale wake ice and snow-white fractured ice (the wake swells, brash). */
  readonly pale: THREE.Material;
  /** The heavy snow spilling over the cliff tops: all snow, blue where it turns under (through kit.customTerrain, water level in waterY). */
  readonly cap: THREE.Material;
  /** Clear ice standing in the water (bergs, pillars, caches): through kit.customTerrain with the water level in waterY. */
  readonly clear: THREE.Material;
  /** The bright ice of the hidden routes' halls (through kit.customTerrain). */
  readonly hall: THREE.Material;
  /** The hall ice of the vault under the bridge (blocks in courses) and of the cavern behind the veil (water-hollowed). */
  readonly vaultIce: THREE.Material;
  readonly meltIce: THREE.Material;
  /** The painted-prop atlas (see paintAt). */
  readonly atlas: THREE.Material;
  /** The wet translucent top of an ice-floe ramp: clear ice without its snow cap. */
  readonly deck: THREE.Material;
  /** The dark wet top of a floe ramp. */
  readonly floe: THREE.Material;
  /** The shadowed walls of a fissure in the ice. */
  readonly fissure: THREE.Material;
  /** Fused ice grown by running water: the veils, columns and frozen falls (through kit.customTerrain with the water level). */
  readonly drape: THREE.Material;
  /** The same ice deep in the cavern, carrying more of its own light. */
  readonly drapeLit: THREE.Material;
  /** The underside of the vault's great shelf: celled, fractured ice with no streak running over it (through kit.customTerrain). */
  readonly soffit: THREE.Material;
  /** The same ice on the upright walls of the calved gorge, its cells stood on end and runs of melt down it. */
  readonly rift: THREE.Material;
}

const sharedByKit = new WeakMap<object, FrostShared>();

/** A kit builder for painted geometry of `key` near (x, z): every primitive added to it takes that paint (until the next call). */
export function paintAt(ctx: BuildContext, key: PaintKey, x: number, z: number): GeoBuilder {
  const b = ctx.kit.customTerrain(shared(ctx).atlas, x, z, true, key);
  b.waterY = paintIndex(key);
  return b;
}

/** A kit builder for clear ice standing in water at level `waterY`. */
export function clearIceAt(ctx: BuildContext, x: number, z: number, waterY: number): GeoBuilder {
  const b = ctx.kit.customTerrain(shared(ctx).clear, x, z);
  b.waterY = waterY;
  return b;
}

/** The course's shared materials: built once per runtime, disposed with it. The first caller registers the disposal. */
export function shared(ctx: BuildContext): FrostShared {
  const have = sharedByKit.get(ctx.kit);
  if (have) return have;
  const owned = new Owned();
  const cache = new Map<PaintName, THREE.Material>();
  const made: FrostShared = {
    ice: owned.own(iceMaterial()),
    clear: owned.own(clearIceMaterial()),
    cap: owned.own(snowMaterial('frostmaw:snowLobe', true)),
    hall: owned.own(hallIceMaterial()),
    vaultIce: owned.own(hallIceMaterial('frostmaw:vaultIce', 'stacked')),
    meltIce: owned.own(hallIceMaterial('frostmaw:meltIce', 'melt')),
    fissure: owned.own(fissureMaterial()),
    drape: owned.own(drapeIceMaterial()),
    drapeLit: owned.own(drapeIceMaterial('frostmaw:caveDrape', 2.1)),
    soffit: owned.own(soffitIceMaterial()),
    rift: owned.own(soffitIceMaterial('frostmaw:rift', true)),
    atlas: owned.own(paintAtlasMaterial()),
    deck: owned.own(clearIceMaterial('frostmaw:deckIce', false)),
    floe: owned.own(floeTopMaterial()),
    sapphire: owned.own(iceMaterial(0.07, '#1b4fb8', '#5aa8ff', 'frostmaw:sapphire')),
    outcrop: owned.own(rockMaterial('frostmaw:outcrop', true)),
    stepRock: owned.own(rockMaterial('frostmaw:stepRock', false, true)),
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
