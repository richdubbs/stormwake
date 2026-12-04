/**
 * SUN-WARMED MARBLE of the Sunken Colonnade, the grotto shrine and the plunge: one procedural TSL material in place of
 * the generic ashlar marble. Ivory Pentelic stone weathered honey and rust-gold, fine grey veins, drum joints with a
 * tone per drum, rain streaks, ochre lichen on the tops, and (below the per-vertex water height `aWaterY`) a ragged wet
 * band, green weed at the waterline, a sea tint and slowly drifting caustic light. Pattern detail fades with the pixel
 * footprint, so nothing shimmers in the distance.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, float, floor, fract, fwidth, length, mix, mx_noise_float, normalWorldGeometry, positionWorld,
  pow, sin, smoothstep, step, vec3,
} from 'three/tsl';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';

/** Vertex-float code of marble that stands clear of the water. */
export const DRY = -1000;
/** Vertex-float code of the deeper honey-red stone used for alternate voussoirs, pilasters and inscription bands. */
export const HONEY = -2000;
/**
 * Vertex attribute of the dry stone: its float is one of the two codes above, not a water height, so it does not travel as
 * `aWaterY` (the kit's `userData.vertexFloat`) and the dry marble is not taken for terrain.
 */
const STONE_ATTRIBUTE = 'aSolarisStone';

/** TSL node graphs are typed loosely here (the generic node types do not survive mixing). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

const rgb = (hex: string): Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

function marbleMaterial(time: Node, floatName: string): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0 });
  m.name = 'solaris:marble';
  m.userData.vertexFloat = floatName;
  const p: Node = positionWorld;
  const nrm: Node = normalWorldGeometry;
  const level: Node = attribute(floatName, 'float');
  const depth: Node = level.sub(p.y); // > 0 below the water
  const foot: Node = length(fwidth(p));
  const near: Node = smoothstep(0.07, 0.4, foot).oneMinus();
  const mid: Node = smoothstep(0.6, 2.4, foot).oneMinus();
  const wall: Node = abs(nrm.y).oneMinus();
  const top: Node = smoothstep(0.65, 0.92, nrm.y);

  const big: Node = mx_noise_float(p.mul(0.16));
  const med: Node = mx_noise_float(p.mul(0.63).add(vec3(4.1, 2.3, 9.2)));
  const warp: Node = mx_noise_float(p.mul(0.42).add(vec3(1.7, 8.2, 3.3)));

  // ivory, honey and rust-gold patina
  let c: Node = mix(rgb('#ead9b6'), rgb('#dcbc8c'), smoothstep(-0.3, 0.4, med));
  c = mix(c, rgb('#c6945f'), smoothstep(0.12, 0.65, big).mul(0.6));
  c = mix(c, rgb('#efe5d0'), smoothstep(0.2, 0.6, big.negate()).mul(0.45)); // clean pale marble
  // a few wandering veins, only in places
  const vein: Node = abs(sin(p.x.mul(1.9).add(p.y.mul(3.1)).add(p.z.mul(1.3)).add(warp.mul(2.4))));
  const veined: Node = smoothstep(0.05, 0.4, mx_noise_float(p.mul(0.31).add(vec3(6.1, 0.4, 2.8))));
  c = mix(c, rgb('#99896f'), smoothstep(0.0, 0.1, vein).oneMinus().mul(near).mul(veined).mul(0.45));
  c = mix(c, c.mul(vec3(0.84, 0.62, 0.45)), step(level, float(-1500)));
  // drum joints and a tone per drum
  const row: Node = p.y.div(1.35);
  const drum: Node = floor(row);
  const cell: Node = floor(p.x.div(6.5)).mul(7.31).add(floor(p.z.div(6.5)).mul(3.17));
  const tone: Node = fract(sin(drum.mul(12.9898).add(cell.mul(78.233))).mul(43758.5453)).sub(0.5);
  const joint: Node = step(fract(row), 0.04).mul(wall).mul(near);
  c = c.mul(tone.mul(0.2).mul(wall).mul(mid).add(1)).mul(mix(float(1), float(0.55), joint));
  // rain streaks, pitted grit
  const streak: Node = mx_noise_float(vec3(p.x.mul(1.55), p.y.mul(0.13), p.z.mul(1.55)));
  c = c.mul(mix(vec3(1, 1, 1), vec3(0.74, 0.69, 0.62), smoothstep(0.2, 0.62, streak).mul(wall).mul(mid)));
  const grit: Node = mx_noise_float(p.mul(4.6)).mul(near);
  c = c.mul(grit.mul(0.13).add(1)).mul(smoothstep(0.38, 0.62, grit).mul(-0.28).add(1));
  // sun-bleached tops: laid slabs with open joints, ochre lichen and dust
  const sx: Node = p.x.add(p.z.mul(0.32)).div(2.3);
  const sz: Node = p.z.sub(p.x.mul(0.32)).div(1.7).add(floor(sx).mul(0.47));
  const slab: Node = fract(sin(floor(sx).mul(41.3).add(floor(sz).mul(7.7))).mul(43758.5453)).sub(0.5);
  const gap: Node = clamp(step(fract(sx), 0.025).add(step(fract(sz), 0.035)), 0, 1).mul(top).mul(near);
  c = c.mul(slab.mul(0.17).mul(top).mul(mid).add(1)).mul(mix(float(1), float(0.55), gap));
  c = c.mul(top.mul(0.03).add(1));
  const lichen: Node = smoothstep(0.24, 0.5, mx_noise_float(p.mul(1.15).add(vec3(8.4, 1.2, 3.9)))).mul(top);
  c = mix(c, rgb('#a8964e').mul(grit.mul(0.5).add(1)), lichen.mul(0.45));

  // water: wet splash band, weed at the waterline, sea tint and caustics below
  const ragged: Node = mx_noise_float(p.mul(1.9)).mul(0.28);
  const d: Node = depth.add(ragged);
  const wet: Node = smoothstep(-0.95, -0.55, d);
  const sub: Node = smoothstep(-0.05, 0.16, d);
  c = c.mul(mix(float(1), float(0.68), wet));
  const weed: Node = smoothstep(-0.4, -0.05, d).mul(smoothstep(0.45, 1.5, d).oneMinus());
  const weedTone: Node = mix(rgb('#33461f'), rgb('#7a7a2c'), smoothstep(-0.25, 0.3, mx_noise_float(p.mul(3.1))));
  c = mix(c, weedTone, weed.mul(0.85));
  c = c.mul(mix(vec3(1, 1, 1), vec3(0.8, 1.0, 0.94), sub));
  const growth: Node = smoothstep(0.08, 0.42, mx_noise_float(p.mul(0.8).add(vec3(2.2, 5.5, 7.7)))).mul(sub);
  c = mix(c, rgb('#4f6a46'), growth.mul(0.6));
  const t: Node = time.mul(0.28);
  const w1: Node = mx_noise_float(vec3(p.x.mul(0.78).add(t), p.z.mul(0.78).sub(t.mul(0.6)), p.y.mul(0.3).add(t.mul(0.5))));
  const w2: Node = mx_noise_float(vec3(p.x.mul(1.31).sub(t.mul(0.8)), p.z.mul(1.31).add(t), p.y.mul(0.5).sub(t.mul(0.4))));
  const net: Node = pow(clamp(abs(w1.add(w2)).mul(1.5).oneMinus(), 0, 1), 4);
  const reach: Node = smoothstep(0.1, 0.7, depth).mul(smoothstep(6, 10, depth).oneMinus()).mul(mid);
  c = c.mul(net.mul(1.05).mul(reach).mul(nrm.y.mul(0.35).add(0.65)).add(1));

  m.colorNode = clamp(c, 0, 1);
  // warm light bounced off the water and the stone around it: keeps shaded faces golden instead of sky blue
  m.emissiveNode = clamp(c, 0, 1).mul(vec3(0.13, 0.078, 0.032)).mul(sub.oneMinus().mul(0.8).add(0.2));
  m.roughnessNode = mix(float(0.62), float(0.34), wet.mul(sub.oneMinus()));
  return m;
}

/** The two bindings of the one marble look: wet pieces carry a water height, dry pieces a stone code. */
interface Marbles { wet?: THREE.Material; dry?: THREE.Material }
const cache = new WeakMap<BuildContext, Marbles>();

function marbleOf(ctx: BuildContext, dry: boolean): THREE.Material {
  let set = cache.get(ctx);
  if (!set) cache.set(ctx, (set = {}));
  const key = dry ? 'dry' : 'wet';
  return (set[key] ??= marbleMaterial(ctx.fx.time as unknown as Node, dry ? STONE_ATTRIBUTE : 'aWaterY'));
}

/** Static builder of the marble for the kit chunk at (x, z); `waterY` is the water height at the piece (DRY = clear). */
export function marbleAt(ctx: BuildContext, x: number, z: number, cast = true, waterY = DRY): GeoBuilder {
  // Low draws the dry stone with the library surfaces, which merge into meshes the course already draws
  if (waterY <= DRY && ctx.q.quality === 'low') return ctx.kit.surface(waterY === HONEY ? 'limestone' : 'marble', x, z, cast);
  // wet and dry pieces keep separate buckets, so a builder held across another request never changes its water height
  const b = ctx.kit.customTerrain(marbleOf(ctx, waterY <= DRY), x, z, cast, waterY === DRY ? 'dry' : 'wet');
  b.waterY = waterY;
  return b;
}

/** Dispose the build's marble materials (call from the dynamic part of every module that used `marbleAt`). */
export function releaseMarble(ctx: BuildContext): void {
  const set = cache.get(ctx);
  set?.wet?.dispose();
  set?.dry?.dispose();
  cache.delete(ctx);
}
