/**
 * THE KIT of the five hidden routes of Caldera: the rules every interior and clue builds by, so that five builders written side by side
 * agree on them.
 *
 *  1. BRIGHTNESS FLOOR (the fairness rule: an interior is magma-lit but never dark, and the boat is readable against the glow).
 *     Every route carries lit EDGE MARKERS on both water edges for its whole length (a post every MARKER_SPACING_M, left cool white,
 *     right amber: the two colours differ from each other and from the orange glow of the rock, so a hull is a dark shape against a
 *     lit rim, never lost in the orange), and at least MIN_LAMPS magma lamps (point lights of LAMP_CD cd within LAMP_REACH_M), none
 *     dimmer than the floor. The markers are emissive geometry (no light needed to see them); the lamps colour the rock and the water.
 *  2. NO SCREEN EFFECT. Everything is world geometry: a curtain is a mesh, a glow is a light; nothing is an overlay, a filter or a
 *     lens effect, and nothing is text. The magma curtain is the fx library's falling sheet tinted to magma (never the water curtain
 *     of CurtainDef, which drenches the lens: Caldera's layout has none).
 *  3. FLASH SAFETY. A lamp pulses smoothly at LAMP_PULSE_HZ (well under LAMP_MAX_HZ), by at most LAMP_PULSE_DEPTH of its level. Patterns
 *     are registered with core/flashSafety (SECRET_PATTERNS). Nothing strobes; nothing alternates faster than 2.5 Hz.
 *  4. BUDGET. Markers are small lanterns (about 52 triangles); the whole of the hidden routes' scenery stays under
 *     SECRET_TRIANGLE_BUDGET, 30 % of the course's scenery budget (tests/caldera-secrets.test.ts counts them).
 */
import * as THREE from 'three/webgpu';
import { LAMP_MAX_HZ, registerPattern } from '../../../../core/flashSafety';
import { createTrackSample } from '../../../../core/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, PartBounds, TrackFrame } from '../../kit/types';
import { boulder, column } from '../art/geo';
import { cagedLantern } from '../art/lamp';
import type { LavaBatch, LavaKind } from '../art/lava';
import { rock } from '../art/materials';
import type { SecretSite } from './plan';

/** Distance between two edge posts of a route, m. */
export const MARKER_SPACING_M = 14;
/** Emissive intensity of a post (HDR: it blooms, and it stays visible with every light off). */
export const MARKER_INTENSITY = 2.6;
export const MARKER_LEFT = '#e8fbff';
export const MARKER_RIGHT = '#ffb347';
export const MARKER_HEIGHT_M = 1.5;

/** Magma lamps: the glow colour, the least a lamp may give, its reach, and how many a route carries at least. */
export const LAMP_COLOR = '#ff7a2e';
export const LAMP_CD = 420;
export const LAMP_REACH_M = 64;
export const MIN_LAMPS = 3;
/** A lamp breathes at this rate (Hz) by this share of its level: far under the 2.5 Hz lamp limit. */
export const LAMP_PULSE_HZ = 0.35;
export const LAMP_PULSE_DEPTH = 0.08;
/** The stated brightness floor of a hidden route's interior: the dimmest a lamp ever is (cd), and the posts' emissive level. */
export const BRIGHTNESS_FLOOR_CD = LAMP_CD * (1 - LAMP_PULSE_DEPTH);

/** The whole hidden-route scenery's triangle ceiling (30 % of an assumed 500 000-triangle scenery budget of the course, rounded down). */
export const SECRET_TRIANGLE_BUDGET = 150_000;

export const SECRET_PATTERNS = {
  // the curtain's threads and windows pour at 11 m/s with a 13 m repeat (0.85 Hz): the lava shader's own scroll (art/lava.ts)
  magmaCurtain: registerPattern({ name: 'caldera:secrets:magmaCurtain', periodM: 13, scrollMps: 11.2, contrast: 0.2, area: 0.12 }),
  steamBreath: registerPattern({ name: 'caldera:secrets:steamBreath', periodM: 60, scrollMps: 0, contrast: 0.3, area: 0.1 }),
  edgePosts: registerPattern({ name: 'caldera:secrets:edgePosts', periodM: MARKER_SPACING_M, scrollMps: 0, contrast: 0.9, area: 0.01 }),
  slabHairline: registerPattern({ name: 'caldera:secrets:slabHairline', periodM: 40, scrollMps: 0, contrast: 0.6, area: 0.004 }),
  derrickSway: registerPattern({ name: 'caldera:secrets:derrickSway', periodM: 80, scrollMps: 0, contrast: 0.2, area: 0.03 }),
} as const;

/** Bounds round a set of meshes, for a part the runtime culls by distance. */
export function boundsOf(objects: readonly THREE.Object3D[], cullDist: number): PartBounds {
  const box = new THREE.Box3();
  for (const o of objects) { o.updateMatrixWorld(true); box.expandByObject(o); }
  const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const r = box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length() * 0.5;
  return { x: c.x, y: c.y, z: c.z, radius: Math.max(1, r), cullDist, objects };
}

/** The lava of one hidden route: built like any LavaSet, registered as a bounded part. */
export function addLava(ctx: BuildContext, set: ReadonlyMap<LavaKind, LavaBatch>, name: string, cull = 460): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (const [kind, batch] of set) {
    const m = batch.mesh(ctx, `${name}:${kind}`, kind);
    if (m) meshes.push(m);
  }
  if (meshes.length > 0) {
    ctx.addDynamic({
      update() {},
      dispose() { for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); } },
      bounds: boundsOf(meshes, cull),
    });
  }
  return meshes;
}

/** A lamp's level: slow and shallow (never a strobe). */
export function lampPulse(phase: number): (time: number) => number {
  return (t) => 1 - LAMP_PULSE_DEPTH * 0.5 * (1 - Math.sin(t * Math.PI * 2 * LAMP_PULSE_HZ + phase));
}
/** The fastest a lamp changes, Hz (the checked limit is LAMP_MAX_HZ). */
export const LAMP_HZ = LAMP_PULSE_HZ;
export { LAMP_MAX_HZ };

const frameOf = (ctx: BuildContext, branch: number, s: number, u: number, h: number, out: TrackFrame): TrackFrame => ctx.frame(branch, s, u, h, out);

/**
 * One edge lantern: a small stack of rock breaking the water and a caged iron lantern on its tallest shaft (art/lamp.ts). The
 * glass is the same HDR colour and intensity as every route lamp (the brightness floor). The stack is broad enough to read as
 * rock under the glow: on one thin stem the lamp looked like a bulb floating by itself in open water.
 */
export function lantern(rockSink: GeoBuilder, iron: GeoBuilder, glass: GeoBuilder, x: number, y: number, z: number, yaw: number, full = true): void {
  column(rockSink, x, y - 0.6, z, 0.46, 1.24, 1, yaw);
  if (full) {
    const c = Math.cos(yaw + 2.2);
    const s = Math.sin(yaw + 2.2);
    column(rockSink, x + c * 0.5, y - 0.6, z + s * 0.5, 0.34, 0.98, 0, yaw + 0.7);
    boulder(rockSink, x - c * 0.36, y - 0.08, z - s * 0.36, 0.7, 0.34, 0.56, 2, yaw + 1.3);
  }
  cagedLantern(iron, glass, x, y + 0.64, z, 0.98, yaw, full);
}

/** Lit lanterns on both water edges of a route between route distances s0 and s1. Returns how many were set. */
export function addEdgePosts(ctx: BuildContext, site: SecretSite, s0: number, s1: number): number {
  const f: TrackFrame = {} as TrackFrame;
  let n = 0;
  const w = site.geo.w;
  for (let s = s0; s <= s1; s += MARKER_SPACING_M) {
    // lanterns stand just inside the edge (the channel's own edge, so a flared mouth keeps them on the water's rim)
    const q = ctx.spline.sampleAt(site.branch, s, 0, createTrackSample());
    const hw = Math.max(w, q.halfWidth) - 1.1;
    for (const [side, color] of [[-1, MARKER_LEFT], [1, MARKER_RIGHT]] as const) {
      frameOf(ctx, site.branch, s, side * hw, 0, f);
      lantern(rock(ctx, 'basalt', f.x, f.z, f.y, false), ctx.kit.surface('rustSteel', f.x, f.z, false), ctx.kit.emissive(color, MARKER_INTENSITY, f.x, f.z), f.x, f.y, f.z, f.yaw, ctx.quality === 'ultra' || ctx.quality === 'high');
      n++;
    }
  }
  return n;
}

/** Magma lamps at the given fractions of the route's length, on its centre line, `up` m over the water. Returns how many were added. */
export function addLamps(ctx: BuildContext, site: SecretSite, fractions: readonly number[], up = 7, cd = LAMP_CD): number {
  const f: TrackFrame = {} as TrackFrame;
  fractions.forEach((fr, i) => {
    frameOf(ctx, site.branch, site.geo.length * fr, 0, up, f);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color: LAMP_COLOR, intensity: cd, distance: LAMP_REACH_M, pulse: lampPulse(i * 1.7 + site.branch) });
  });
  return fractions.length;
}

/** The bounding sphere of an object's meshes in world space. */
export function sphereOf(o: THREE.Object3D): { x: number; y: number; z: number; radius: number } {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o);
  const c = box.getCenter(new THREE.Vector3());
  return { x: c.x, y: c.y, z: c.z, radius: Math.max(1, box.getSize(new THREE.Vector3()).length() * 0.5) };
}

/**
 * Add a group of clue or room geometry to the scene root and register it as a dynamic part (culled by distance through its bounds),
 * with an optional per-frame update. `cull` is the distance from its sphere beyond which it is hidden.
 */
export function addPart(
  ctx: BuildContext, group: THREE.Object3D, cull: number,
  update?: (dt: number, time: number, camera: THREE.Camera, world: Parameters<DynamicPart['update']>[3]) => void,
): void {
  ctx.root.add(group);
  const b = sphereOf(group);
  ctx.addDynamic({
    update: update ?? (() => {}),
    dispose() {
      group.removeFromParent();
      group.traverse((c) => {
        const g = (c as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (g) g.dispose();
      });
    },
    bounds: { ...b, cullDist: cull, objects: [group] },
  });
}

/** Every mesh below a group is a clue of its own: the group's name is the clue's name (`<prop>:<what>`). */
export function nameGroup(group: THREE.Object3D, prop: string, what: string): THREE.Object3D {
  group.name = `${prop}:${what}`;
  return group;
}
