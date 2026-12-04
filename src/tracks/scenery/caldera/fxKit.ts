/**
 * CALDERA ABYSS effects kit: the shared clock and textures, sprite fields (embers, steam, geyser plumes, halos, spray) and glow pads.
 * Everything animated here is a pure function of ONE shared time (the scene clock, or the sim clock for the geysers and the
 * catastrophe), so every client sees the same plume at the same moment and the menu backdrop (no world) keeps its own clock.
 *
 * Nothing here is a screen overlay: every particle is a world-space sprite with a position, a size in metres and a fade that
 * also goes to zero near the camera (a steam puff drifting past the boat thins out, it never veils the lens).
 *
 * Every brightness animation reads its constants from ./flash.ts (the registry tests/caldera-flash.test.ts measures).
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, clamp, cos, float, fract, length, max, mix, mx_noise_float, positionWorld, pow, renderGroup, sin,
  smoothstep, step, uniform, uv, vec2, vec3,
} from 'three/tsl';
import type { WorldState } from '../../../core/contracts';
import type { BuildContext, DynamicPart, PartBounds } from '../kit/types';
import { setRockCoarseness } from './art/geo';
import { createCalderaTextures, type CalderaTextures } from './art/textures';
import { CATASTROPHE } from './common';
import { GEYSER_IDLE, SWELLS, SWELL_RATIO, geyserEnvelope, type SwellSpec } from './flash';

type F1 = THREE.Node<'float'>;
const TAU = Math.PI * 2;
const rev = (hi: number | F1, lo: number | F1, x: F1): F1 => smoothstep(lo, hi, x).oneMinus() as F1;

/** A render-group uniform shared by every material that reads it; write `.value` from the CPU. */
export const newUniform = (v = 0): { value: number } => uniform(v).setGroup(renderGroup) as unknown as { value: number };

// ───────────────────────────── the shared clock ─────────────────────────────

export interface CalderaFx {
  /** Scene time in seconds (uniform; the lava, ember and halo shaders read it). */
  readonly time: { value: number };
  /** Sim time in seconds: `world.time`, or the scene time when there is no world (menu backdrop). Geysers are a pure function of it. */
  sim: number;
  /** The lap-2 catastrophe as the scenery reads it: phase 0 armed, 1 falling, 2 impacted. */
  cat: { phase: 0 | 1 | 2; /** 0..1 progress of the fall (phase 1), 1 after the impact */ fall: number; /** seconds since the impact (-1 before) */ since: number; fallTime: number };
  /** Uniform mirrors of cat.since for the shaders (seconds since impact, 0 before). */
  readonly sinceU: { value: number };
  readonly materials: Map<string, THREE.Material>;
  /** The course's procedural textures (made on first use, freed with the build). */
  tex(): CalderaTextures;
}

const STATES = new WeakMap<BuildContext, CalderaFx>();

/** The shared effects state of this build (created and its clock part registered on first use). */
export function calderaFx(ctx: BuildContext): CalderaFx {
  const have = STATES.get(ctx);
  if (have) return have;
  const fx: CalderaFx = {
    time: newUniform(0),
    sim: 0,
    cat: { phase: 0, fall: 0, since: -1, fallTime: 3 },
    sinceU: newUniform(0),
    materials: new Map(),
    tex: () => (textures ??= createCalderaTextures()),
  };
  let textures: CalderaTextures | null = null;
  STATES.set(ctx, fx);
  setRockCoarseness(ctx.quality);
  let index = ctx.layout.catastrophes.findIndex((c) => c.id === CATASTROPHE.id);
  const part: DynamicPart = {
    update(_dt: number, time: number, _camera: THREE.Camera, world: WorldState | null): void {
      fx.time.value = time;
      fx.sim = world ? world.time : time;
      readCatastrophe(fx, world, index, (i) => { index = i; });
    },
    dispose(): void {
      for (const m of fx.materials.values()) m.dispose();
      fx.materials.clear();
      textures?.dispose();
      textures = null;
    },
    // the clock belongs to the whole course: bounds that hide nothing
    bounds: { x: 0, y: 0, z: 0, radius: 1e5, cullDist: 1e6, objects: [] },
  };
  ctx.addDynamic(part);
  return fx;
}

function readCatastrophe(fx: CalderaFx, world: WorldState | null, index: number, set: (i: number) => void): void {
  const cat = fx.cat;
  cat.phase = 0; cat.fall = 0; cat.since = -1;
  if (!world) { fx.sinceU.value = 0; return; }
  let c = index >= 0 ? world.catastrophes[index] : undefined;
  if (!c || c.id !== CATASTROPHE.id) {
    c = undefined;
    for (let n = 0; n < world.catastrophes.length; n++) if (world.catastrophes[n]!.id === CATASTROPHE.id) { c = world.catastrophes[n]; set(n); break; }
  }
  if (c && c.phase !== 0) {
    const d = c.impactAt - c.triggeredAt;
    cat.fallTime = d > 0.2 ? d : CATASTROPHE.impactDelay;
    if (c.phase === 1) { cat.phase = 1; cat.fall = Math.min(1, Math.max(0, (world.time - c.triggeredAt) / cat.fallTime)); }
    else { cat.phase = 2; cat.fall = 1; cat.since = Math.max(0, world.time - c.impactAt); }
  }
  fx.sinceU.value = cat.since > 0 ? cat.since : 0;
}

/** Memoised material of this build (shared by every sector). */
export function shared<T extends THREE.Material>(fx: CalderaFx, key: string, make: () => T): T {
  let m = fx.materials.get(key) as T | undefined;
  if (!m) { m = make(); fx.materials.set(key, m); }
  return m;
}

// ───────────────────────────── swell shader term ─────────────────────────────

/** The registry's swell as a TSL node: `1 + depth * (a sin(w1 t + p) + (1 - a) sin(0.62 w1 t + 1.7 p + 1.3))`. */
export function swellNode(spec: SwellSpec, t: F1, phase: F1 | number): F1 {
  const w1 = TAU * spec.hz;
  const p = typeof phase === 'number' ? float(phase) : phase;
  const v = sin(t.mul(w1).add(p)).mul(spec.mixA).add(sin(t.mul(w1 * SWELL_RATIO).add(p.mul(1.7)).add(1.3)).mul(1 - spec.mixA));
  return clamp(v, -1, 1).mul(spec.depth).add(1) as F1;
}

// ───────────────────────────── sprite geometry ─────────────────────────────

export interface SpriteSeed {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number; life: number; phase: number;
  /** Free 0..1 per sprite (twinkle phase, tint pick). */
  seed: number;
  /** Plume sprites: index of the vent they belong to. */
  vent?: number;
}

/**
 * Merged camera-facing quads; per-vertex attributes aOrg (vec3), aVel (vec3), aInfo (size, life, phase, seed). When `vents` is given
 * a per-vertex aVent (height m, envelope 0..1) is added: the plume material reads the vent's eruption from it, and the caller
 * rewrites the envelope each frame (`writeVentEnvelope`).
 */
export function buildSprites(seeds: readonly SpriteSeed[], pad: number, vents?: readonly number[]): THREE.BufferGeometry {
  const n = seeds.length;
  const pos = new Float32Array(n * 12);
  const uvs = new Float32Array(n * 8);
  const org = new Float32Array(n * 12);
  const vel = new Float32Array(n * 12);
  const info = new Float32Array(n * 16);
  const vent = vents ? new Float32Array(n * 8) : null;
  const idx = new Uint32Array(n * 6);
  const cx = [-0.5, 0.5, 0.5, -0.5];
  const cy = [-0.5, -0.5, 0.5, 0.5];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const s = seeds[i]!;
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      pos[v * 3] = cx[k]!; pos[v * 3 + 1] = cy[k]!;
      uvs[v * 2] = cx[k]! + 0.5; uvs[v * 2 + 1] = cy[k]! + 0.5;
      org[v * 3] = s.x; org[v * 3 + 1] = s.y; org[v * 3 + 2] = s.z;
      vel[v * 3] = s.vx; vel[v * 3 + 1] = s.vy; vel[v * 3 + 2] = s.vz;
      info[v * 4] = s.size; info[v * 4 + 1] = s.life; info[v * 4 + 2] = s.phase; info[v * 4 + 3] = s.seed;
      if (vent) { vent[v * 2] = vents![s.vent ?? 0] ?? 40; vent[v * 2 + 1] = 0; }
    }
    // everything a sprite can reach: origin plus velocity over its life (plumes: the vent height)
    const reach = Math.max(Math.hypot(s.vx, s.vy, s.vz) * s.life, vents ? (vents[s.vent ?? 0] ?? 40) * 1.2 : 0);
    lo[0] = Math.min(lo[0]!, s.x - reach); hi[0] = Math.max(hi[0]!, s.x + reach);
    lo[1] = Math.min(lo[1]!, s.y - reach); hi[1] = Math.max(hi[1]!, s.y + reach);
    lo[2] = Math.min(lo[2]!, s.z - reach); hi[2] = Math.max(hi[2]!, s.z + reach);
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aOrg', new THREE.BufferAttribute(org, 3));
  g.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  if (vent) g.setAttribute('aVent', new THREE.BufferAttribute(vent, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  if (n === 0) { lo.fill(0); hi.fill(0); }
  const box = new THREE.Box3(new THREE.Vector3(lo[0]! - pad, lo[1]! - pad, lo[2]! - pad), new THREE.Vector3(hi[0]! + pad, hi[1]! + pad, hi[2]! + pad));
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return g;
}

/** Write one vent's eruption envelope into the per-vertex aVent attribute of a plume geometry (vertices [from, to)). */
export function writeVentEnvelope(geo: THREE.BufferGeometry, from: number, to: number, env: number): void {
  const a = geo.getAttribute('aVent') as THREE.BufferAttribute;
  const arr = a.array as Float32Array;
  for (let v = from; v < to; v++) arr[v * 2 + 1] = env;
  a.needsUpdate = true;
}

// ───────────────────────────── materials ─────────────────────────────

function spriteBase(name: string, additive: boolean): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  if (additive) m.blending = THREE.AdditiveBlending;
  return m;
}

/** Embers: tiny additive points that drift up and sideways, glow orange to deep red, twinkle at the registry's ember swell. */
export function createEmberMaterial(fx: CalderaFx): THREE.SpriteNodeMaterial {
  const m = spriteBase('caldera:embers', true);
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as F1;
  const life = info.y;
  const k = fract(t.div(life).add(info.z)).toVar('emberK');
  const age = k.mul(life);
  const wob = vec3(sin(t.mul(0.9).add(info.w.mul(40))), 0, cos(t.mul(0.7).add(info.w.mul(31)))).mul(k.mul(2.2));
  const pos = org.add(vel.mul(age)).add(wob);
  m.positionNode = pos;
  m.scaleNode = vec2(info.x.mul(float(1).sub(k.mul(0.4))));
  const d = length(uv().sub(0.5)).mul(2);
  const disc = pow(rev(1.0, 0.0, d), 1.6);
  const fade = smoothstep(0.0, 0.1, k).mul(rev(1.0, 0.5, k));
  const tw = swellNode(SWELLS.ember, t.add(info.w.mul(9.0)), info.w.mul(37.0));
  const near = smoothstep(2.0, 9.0, length(pos.sub(cameraPosition)));
  const far = rev(560.0, 250.0, length(pos.sub(cameraPosition)));
  m.colorNode = mix(vec3(3.4, 1.55, 0.5), vec3(2.0, 0.4, 0.1), k);
  m.opacityNode = disc.mul(fade).mul(tw).mul(near).mul(far);
  return m;
}

export interface SteamLook {
  /** Colour of a puff at the base (lit by the magma under it) and aloft, HDR-ish multipliers included. */
  base: [number, number, number];
  top: [number, number, number];
  /** Peak opacity of one puff. */
  alpha: number;
}

/**
 * Soft steam / ash puffs (normal blending): rise, widen, thin out. They thin out within 22 m of the camera and beyond ~600 m, so a
 * puff never fills the view and never pops in.
 */
export function createSteamMaterial(fx: CalderaFx, look: SteamLook, name = 'caldera:steam'): THREE.SpriteNodeMaterial {
  const m = spriteBase(name, false);
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as F1;
  const life = info.y;
  const k = fract(t.div(life).add(info.z));
  const age = k.mul(life);
  const sway = vec3(sin(t.mul(0.35).add(info.w.mul(20))), 0, cos(t.mul(0.3).add(info.w.mul(13)))).mul(k.mul(info.x).mul(0.6));
  const pos = org.add(vel.mul(age)).add(sway);
  m.positionNode = pos;
  m.scaleNode = vec2(info.x.mul(float(0.55).add(k.mul(1.5))));
  const q = uv().sub(0.5);
  const n1 = mx_noise_float(vec3(q.x.mul(3.2).add(info.w.mul(11)), q.y.mul(3.2), t.mul(0.15).add(info.w.mul(5))));
  const n2 = mx_noise_float(vec3(q.x.mul(8.0).sub(info.w.mul(7)), q.y.mul(8.0).sub(t.mul(0.3)), info.w.mul(9)));
  // the noise eats into the outline and the body, so a puff is a torn wisp and never a round grey disc
  const d = length(q).mul(2).add(n1.mul(0.4)).add(n2.mul(0.24));
  // (the noise only ever eats inward of a round window: where it pushed outward the puff took the square outline of its quad)
  const soft = pow(rev(1.0, 0.08, d), 1.35).mul(clamp(n1.mul(0.35).add(n2.mul(0.45)).add(0.8), 0, 1.35)).mul(rev(1.0, 0.55, length(q).mul(2)));
  const fade = smoothstep(0.0, 0.14, k).mul(rev(1.0, 0.45, k));
  const dist = length(pos.sub(cameraPosition));
  const near = smoothstep(8.0, 30.0, dist);
  const far = rev(700.0, 380.0, dist);
  m.colorNode = mix(vec3(...look.base), vec3(...look.top), smoothstep(0.0, 0.55, k));
  m.opacityNode = clamp(soft.mul(fade).mul(look.alpha).mul(near).mul(far), 0, 0.9);
  return m;
}

/**
 * Fire: tongues, never balls. Each sprite stands taller than wide, full above a round foot and drawn out to a ragged point, torn by
 * noise that climbs it; a pale heart low down cools through `base` to `top` up the tongue and as it ages. It swells and thins
 * smoothly: nothing flickers.
 */
export function createFlameMaterial(fx: CalderaFx, look: SteamLook, name = 'caldera:flame'): THREE.SpriteNodeMaterial {
  const m = spriteBase(name, false);
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as F1;
  const life = info.y;
  const k = fract(t.div(life).add(info.z));
  const age = k.mul(life);
  const sway = vec3(sin(t.mul(0.9).add(info.w.mul(20))), 0, cos(t.mul(0.8).add(info.w.mul(13)))).mul(k.mul(info.x).mul(0.28));
  const pos = org.add(vel.mul(age)).add(sway);
  m.positionNode = pos;
  const size = info.x.mul(float(0.75).add(k.mul(0.75)));
  m.scaleNode = vec2(size.mul(0.78), size.mul(1.55));
  const q = uv().sub(0.5);
  const up = q.y.add(0.5);
  const n1 = mx_noise_float(vec3(q.x.mul(4.2).add(info.w.mul(11)), q.y.mul(2.4).sub(t.mul(0.9)), info.w.mul(5)));
  const n2 = mx_noise_float(vec3(q.x.mul(10.5).sub(info.w.mul(7)), q.y.mul(5.8).sub(t.mul(1.9)), info.w.mul(9)));
  // the tongue: its half width runs out to nothing at the tip, its axis bends more the higher it goes
  const width = clamp(float(1).sub(up.mul(up)).mul(0.86), 0.06, 1);
  const across = q.x.add(n1.mul(up).mul(0.2)).mul(2).div(width);
  const foot = clamp(float(0.26).sub(up).div(0.2), 0, 1);
  const d = length(vec2(across, foot)).add(n2.mul(0.42)).add(n1.mul(up).mul(0.45));
  const body = rev(1.02, 0.5, d).mul(rev(1.0, 0.72, up)).mul(rev(1.0, 0.7, abs(q.x).mul(2)));
  const heart = rev(0.85, 0.1, d.add(up.mul(0.9)).add(k.mul(0.5)));
  const fade = smoothstep(0.0, 0.12, k).mul(rev(1.0, 0.45, k));
  const dist = length(pos.sub(cameraPosition));
  const near = smoothstep(7.0, 26.0, dist);
  const far = rev(700.0, 380.0, dist);
  m.colorNode = mix(vec3(...look.base), vec3(...look.top), smoothstep(0.15, 0.85, up.mul(0.75).add(k.mul(0.55)).add(n2.mul(0.2))))
    .add(vec3(1.5, 1.25, 0.45).mul(heart));
  m.opacityNode = clamp(body.mul(fade).mul(look.alpha).mul(near).mul(far), 0, 0.92);
  return m;
}

export interface PlumeLook { base: [number, number, number]; top: [number, number, number]; alpha: number }

/**
 * Geyser plumes. Per vertex: aOrg = vent base (world), aVel = (spread x, height share, spread z), aInfo = (size, life, phase, seed),
 * aVent = (full height m, eruption envelope 0..1). The column is `height * (idle + (1 - idle) * envelope)` tall, so the eruption is a
 * smooth swelling of the whole column (the envelope is smoothstep attack / hold / release, flash.ts), never a switch.
 */
export function createPlumeMaterial(fx: CalderaFx, look: PlumeLook): THREE.SpriteNodeMaterial {
  const m = spriteBase('caldera:plume', false);
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const vent = attribute('aVent', 'vec2');
  const t = fx.time as unknown as F1;
  const env = vent.y;
  const col = float(GEYSER_IDLE).add(env.mul(1 - GEYSER_IDLE));
  const h = vent.x.mul(col);
  const k = fract(t.div(info.y).add(info.z));
  const rise = k.mul(h).mul(vel.y);
  const sp = float(0.5).add(k.mul(2.4));
  const pos = org.add(vec3(vel.x.mul(sp), rise, vel.z.mul(sp))).add(vec3(sin(t.mul(0.8).add(info.w.mul(30))), 0, cos(t.mul(0.6).add(info.w.mul(17)))).mul(k.mul(k).mul(h).mul(0.05)));
  m.positionNode = pos;
  m.scaleNode = vec2(info.x.mul(float(0.7).add(k.mul(1.7))).mul(float(0.55).add(col.mul(0.45))));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  const n = mx_noise_float(vec3(q.x.mul(3.0).add(info.w.mul(7)), q.y.mul(3.0).sub(t.mul(0.5)), info.w.mul(3))).mul(0.5).add(0.62);
  const soft = pow(rev(1.0, 0.1, d), 1.3).mul(n).mul(rev(1.0, 0.7, d));
  const fade = smoothstep(0.0, 0.1, k).mul(rev(1.0, 0.5, k));
  const dist = length(pos.sub(cameraPosition));
  const near = smoothstep(10.0, 32.0, dist);
  const far = rev(820.0, 420.0, dist);
  m.colorNode = mix(vec3(...look.base), vec3(...look.top), smoothstep(0.0, 0.4, k));
  m.opacityNode = clamp(soft.mul(fade).mul(look.alpha).mul(float(0.45).add(env.mul(0.55))).mul(near).mul(far), 0, 0.5);
  return m;
}

/** Big soft glow discs (volcano crowns, vent glow, finish gate halo): additive, a slow swell from the registry. */
export function createHaloMaterial(fx: CalderaFx, spec: SwellSpec, colorA: string, gainA: number, colorB: string, gainB: number): THREE.SpriteNodeMaterial {
  const m = spriteBase('caldera:halo', true);
  const org = attribute('aOrg', 'vec3');
  const info = attribute('aInfo', 'vec4');
  m.positionNode = org;
  const t = fx.time as unknown as F1;
  const sw = swellNode(spec, t, info.w.mul(TAU));
  m.scaleNode = vec2(info.x.mul(sw));
  const d = length(uv().sub(0.5)).mul(2);
  const a = new THREE.Color(colorA);
  const b = new THREE.Color(colorB);
  m.colorNode = mix(vec3(a.r, a.g, a.b).mul(gainA), vec3(b.r, b.g, b.b).mul(gainB), step(0.5, info.z));
  // a halo thins out within 90 m of the camera (a glow is a thing in the distance, never a veil over the lens)
  const near = smoothstep(30.0, 90.0, length(org.sub(cameraPosition)));
  m.opacityNode = pow(rev(1.0, 0.0, d), 2.2).mul(sw).mul(near);
  return m;
}

/**
 * One-shot ballistic spray (the rig's splash): sprite i appears `phase` seconds after impact, lives `life` seconds, flies on its
 * velocity under gravity. `since` = seconds since the impact (CPU-written), `gate` a 0..1 fade of the whole field.
 */
export function createSprayMaterial(since: { value: number }, gate: { value: number }): THREE.SpriteNodeMaterial {
  const m = spriteBase('caldera:spray', false);
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = since as unknown as F1;
  const age = clamp(t.sub(info.z), 0, info.y);
  const drag = float(1).sub(age.mul(0.06));
  const pos = org.add(vel.mul(age).mul(drag)).add(vec3(0, -4.9, 0).mul(age.mul(age)));
  m.positionNode = pos;
  const k = age.div(info.y);
  // taller than wide: water thrown up stretches along its flight
  m.scaleNode = vec2(info.x.mul(float(0.4).add(k.mul(0.95))), info.x.mul(float(0.85).add(k.mul(0.9))));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  // torn sheets and loose drops, never a round soft ball: streaked noise eats the body away from the rim inward, wider as it ages,
  // and a fine grain of drops flies round what is left
  const streak = mx_noise_float(vec3(q.x.mul(7.5).add(info.w.mul(19)), q.y.mul(2.9).sub(age.mul(0.9)), info.w.mul(7)));
  const grain = mx_noise_float(vec3(q.x.mul(23).add(info.w.mul(5)), q.y.mul(13).sub(age.mul(2.1)), info.w.mul(31)));
  const sheet = smoothstep(0.3, 0.5, float(1).sub(d).add(streak.mul(0.72)).add(grain.mul(0.34)).sub(k.mul(0.22)));
  const drops = smoothstep(0.3, 0.55, grain.add(streak.mul(0.25))).mul(rev(1.0, 0.6, d));
  const body = max(sheet.mul(rev(1.0, 0.72, d)), drops);
  const appear = step(0.001, t.sub(info.z));
  const near = smoothstep(6.0, 22.0, length(pos.sub(cameraPosition)));
  // sea water, lit warm on one flank by the lava and cool under the cloud: never one flat white
  m.colorNode = mix(vec3(0.86, 0.52, 0.38), vec3(0.5, 0.68, 0.74), smoothstep(-0.25, 0.35, q.x.add(streak.mul(0.3)).add(info.w.sub(0.5).mul(0.25))))
    .mul(float(0.9).add(grain.mul(0.45)));
  m.opacityNode = body.mul(appear).mul(rev(1.0, 0.45, k)).mul(0.6).mul(near).mul(gate as unknown as F1);
  return m;
}

// ───────────────────────────── glow pads (lava itself: ./art/lava.ts) ─────────────────────────────

/** An additive soft pad of glow on the water / ground (fissure and vent glow): uv-free, radial from the quad's own uv. */
export function createGlowPadMaterial(fx: CalderaFx, spec: SwellSpec, color: string, gain: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:glowPad';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.fog = false;
  const c = new THREE.Color(color);
  const t = fx.time as unknown as F1;
  const d = length(uv().sub(0.5)).mul(2);
  const sw = swellNode(spec, t, positionWorld.x.mul(0.07).add(positionWorld.z.mul(0.05)));
  m.colorNode = vec3(c.r, c.g, c.b).mul(gain).mul(sw);
  m.opacityNode = pow(rev(1.0, 0.0, d), 1.8);
  return m;
}

// ───────────────────────────── mesh helpers ─────────────────────────────

export interface FxMeshOptions {
  renderOrder?: number;
  /** Hand-set cull distance (m): a number here also exempts the mesh from the draw governor (it is NOT cosmetic). */
  cullDist?: number;
  frustumCulled?: boolean;
}

/** A sprite-field mesh at the origin (its sprites carry world positions), added under the runtime root. */
export function spriteMesh(ctx: BuildContext, name: string, geo: THREE.BufferGeometry, mat: THREE.Material, o: FxMeshOptions = {}): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = o.frustumCulled ?? true;
  mesh.renderOrder = o.renderOrder ?? 8;
  if (o.cullDist !== undefined) mesh.userData.cullDist = o.cullDist;
  ctx.root.add(mesh);
  return mesh;
}

/** Register a part whose only job is to own (and dispose) meshes and geometry, with an optional per-frame update. */
export function ownedPart(
  ctx: BuildContext, meshes: readonly THREE.Mesh[], disposables: ReadonlyArray<{ dispose(): void }>,
  update?: (dt: number, time: number, camera: THREE.Camera, world: WorldState | null) => void,
  bounds?: PartBounds,
): void {
  ctx.addDynamic({
    ...(bounds ? { bounds } : {}),
    update(dt, time, camera, world): void { if (update) update(dt, time, camera, world); },
    dispose(): void {
      for (const m of meshes) m.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  });
}

/** Per-vent geyser envelope used by the plume writer and the light pulses: 0..1, from the sim clock. */
export const ventEnvelope = (fx: CalderaFx, index: number): number => geyserEnvelope(fx.sim, index);
