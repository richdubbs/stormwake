/**
 * World-space triplanar terrain material (spec 4.5 and 4.2 D4) for merged static geometry.
 *
 * Geometry must carry a float vertex attribute `aWaterY`: the local water surface height at that
 * vertex, or -1000 where water can never reach (which disables both effects below).
 *
 *  - Wet shoreline band, up to 2.2 m above aWaterY: albedo -38 %, roughness toward 0.08, rivulets
 *    trickling down the faces, a darker tide line at the water's edge.
 *  - World-space weathering (streaks, stains, pour bands, joints) so tall walls never read as tiles.
 *  - Underwater caustics below aWaterY: two counter-scrolling cellular networks, projected along the
 *    sun direction, with slight RGB dispersion and exp(-depth * 0.14) falloff.
 *
 * Caustics scale the albedo rather than adding emission, so shadows and sun colour apply to them and
 * the emissive G-buffer (selective bloom) stays clean.
 */
import {
  abs, cameraViewMatrix, clamp, dot, exp, faceDirection, float, floor, max, mix, mod, normalWorldGeometry,
  normalize, positionWorld, sin, smoothstep, step, vec2, vec3,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { MaterialKind } from '../core/contracts';
import { buildBaseLayer, waterYAttribute, type Layer } from './forge/baseLayer';
import { KINDS, type KindDef } from './forge/kinds';
import { createNodeMaterial } from './forge/materialFactory';
import { cellHash, type F, type V2, type V3, type V4 } from './forge/noise';
import { streakNoise, utilitySample, volumeAt, worldNoise, type SetLookup } from './forge/resources';
import { antiAliasedRoughness, sampleWallsEnlarged, triplanarFrame, type PlaneFrame, type TriFrame } from './forge/triplanar';
import type { ForgeUniforms } from './forge/uniforms';
import { weathering } from './forge/weathering';

/** Height of the wet band above the water line, metres. */
export const WET_BAND_HEIGHT = 2.2;
export const WET_ALBEDO_SCALE = 0.62;
export const WET_ROUGHNESS = 0.08;
export const CAUSTIC_DEPTH_FALLOFF = 0.14;
/** Strength of the rivulet micro-normals on the wet glaze. */
const TRICKLE_TILT = 0.6;

interface Water {
  wet: F; // 0 dry .. 1 soaked (includes submerged surfaces)
  film: F; // wet AND above water: where the glossy film and rivulets live
  submerged: F;
  depth: F; // metres below aWaterY
  enabled: F;
  height: F; // metres above aWaterY
  edge: V4; // the noise that frays the band's upper edge, reused for the tide line
}

function waterTerms(frame: TriFrame, sets: SetLookup): Water {
  const waterY = waterYAttribute();
  const enabled = step(-999.0, waterY).toVar();
  const height = positionWorld.y.sub(waterY).toVar() as unknown as F;
  // The noise only ever raises the effective height, so wetness never exceeds the band.
  const ragged = worldNoise(sets, frame, 2.9, [0.31, 0.77, 0.05]).toVar() as unknown as V4;
  const tongues = streakNoise(sets, frame, 1.7, 5.5, [0.64, 0.12, 0.48]);
  const lifted = height.add(clamp(ragged.x.sub(0.46).mul(1.3), 0, 0.45)).add(clamp(tongues.y.sub(0.5).mul(1.5), 0, 0.35));
  // A soft capillary fringe on top of a solid soaked zone.
  const soaked = smoothstep(1.5, 1.72, lifted).oneMinus();
  const fringe = smoothstep(1.6, WET_BAND_HEIGHT, lifted).oneMinus();
  const wet = soaked.mul(0.7).add(fringe.mul(0.3)).mul(enabled).toVar() as unknown as F;
  const submerged = smoothstep(-0.45, 0.04, height).oneMinus().mul(enabled).toVar() as unknown as F;
  const film = wet.mul(submerged.oneMinus()).toVar() as unknown as F;
  return {
    wet, film, submerged, depth: height.negate() as unknown as F, enabled: enabled as unknown as F, height, edge: ragged,
  };
}

/** Rivulets running down vertical faces: perturbs the normal and returns their coverage. */
function trickles(frame: TriFrame, sets: SetLookup, u: ForgeUniforms, amount: F): { offset: V3; mask: F; beads: F } {
  const t = u.time;
  const p = frame.position;
  const sample = (along: F, widthM: number, heightM: number, speed: number): V4 =>
    utilitySample(sets, 'wet', vec2(along.div(widthM), p.y.div(heightM).add(t.mul(speed))) as unknown as V2);
  // One layer per vertical projection; each has its own speed so they never move in lock step.
  const sx = sample(frame.x.uv.x as unknown as F, 1.15, 2.3, 0.115).toVar() as unknown as V4;
  const sz = sample(frame.z.uv.x as unknown as F, 1.35, 2.7, 0.093).toVar() as unknown as V4;
  const w = frame.weights;
  const wallness = smoothstep(0.35, 0.85, w.x.add(w.z));
  const strength = amount.mul(wallness).toVar();
  const tilt = strength.mul(TRICKLE_TILT);
  const nx = sx.xy.mul(2).sub(1).mul(tilt).mul(w.x);
  const nz = sz.xy.mul(2).sub(1).mul(tilt).mul(w.z);
  const offset = frame.x.tangent.mul(nx.x).add(frame.x.bitangent.mul(nx.y))
    .add(frame.z.tangent.mul(nz.x)).add(frame.z.bitangent.mul(nz.y)) as unknown as V3;
  const mask = sx.z.mul(w.x).add(sz.z.mul(w.z)).mul(strength) as unknown as F;
  const beads = sx.w.mul(w.x).add(sz.w.mul(w.z)).mul(strength) as unknown as F;
  return { offset, mask, beads };
}

/** Dispersive caustic light multiplier (linear RGB, roughly 0..1.6). */
function causticLight(frame: TriFrame, sets: SetLookup, u: ForgeUniforms, water: Water): V3 {
  const t = u.time;
  const sun = u.sunDirection;
  const p = frame.position;
  // Follow the sun ray from the surface point back up to the water plane.
  const depth = max(water.depth, 0).toVar();
  const skew = vec2(sun.x, sun.z).div(max(sun.y, 0.38));
  const hit = vec2(p.x, p.z).add(skew.mul(depth)).toVar();
  // A slow domain warp makes the network writhe instead of merely sliding.
  const wobble = vec2(
    sin(hit.y.mul(0.83).add(t.mul(1.13))).add(sin(hit.x.mul(0.47).sub(t.mul(0.71)))),
    sin(hit.x.mul(0.91).sub(t.mul(0.97))).add(sin(hit.y.mul(0.53).add(t.mul(0.83)))),
  ).mul(0.13);
  const q = hit.add(wobble).toVar();
  const uvA = q.div(6.4).add(vec2(t.mul(0.021), t.mul(0.013))) as unknown as V2;
  const rotated = vec2(q.x.mul(0.819).sub(q.y.mul(0.574)), q.x.mul(0.574).add(q.y.mul(0.819)));
  const uvB = rotated.div(5.1).sub(vec2(t.mul(0.017), t.mul(0.026))) as unknown as V2;
  // Dispersion grows a little with depth.
  const spread = clamp(depth.mul(0.0004).add(0.0022), 0, 0.007);
  const offset = vec2(spread, spread.mul(0.6));
  const a = (k: number): F => utilitySample(sets, 'caustics', uvA.add(offset.mul(k)) as unknown as V2).x;
  const b = (k: number): F => utilitySample(sets, 'caustics', uvB.sub(offset.mul(k)) as unknown as V2).y;
  const ra = vec3(a(1), a(0), a(-1)).toVar();
  const rb = vec3(b(1), b(0), b(-1)).toVar();
  const joined = ra.mul(rb).mul(2.6).add(ra.add(rb).mul(0.13));
  // Patches of focus and calm, so the network does not read as wallpaper.
  const patch = utilitySample(sets, 'caustics', q.div(23).add(vec2(t.mul(0.006), 0)) as unknown as V2).z;
  return joined.mul(patch.mul(0.9).add(0.55)) as unknown as V3;
}

function applyDetail(layer: Layer, frame: TriFrame, sets: SetLookup, strength: number): Layer {
  const metres = 2.3;
  const sx = utilitySample(sets, 'grain', frame.x.uv.div(metres) as unknown as V2);
  const sy = utilitySample(sets, 'grain', frame.y.uv.div(metres) as unknown as V2);
  const sz = utilitySample(sets, 'grain', frame.z.uv.div(metres) as unknown as V2);
  const w = frame.weights;
  const tx = sx.xy.mul(2).sub(1).mul(strength);
  const ty = sy.xy.mul(2).sub(1).mul(strength);
  const tz = sz.xy.mul(2).sub(1).mul(strength);
  const offset = frame.x.tangent.mul(tx.x).add(frame.x.bitangent.mul(tx.y)).mul(w.x)
    .add(frame.y.tangent.mul(ty.x).add(frame.y.bitangent.mul(ty.y)).mul(w.y))
    .add(frame.z.tangent.mul(tz.x).add(frame.z.bitangent.mul(tz.y)).mul(w.z));
  const mixed = sx.mul(w.x).add(sy.mul(w.y)).add(sz.mul(w.z)).toVar();
  return {
    albedo: layer.albedo.mul(mixed.z.sub(0.5).mul(strength * 0.42).add(1)) as unknown as V3,
    rough: layer.rough,
    ao: layer.ao.mul(mix(float(1), mixed.w.mul(0.45).add(0.68), strength * 0.55)) as unknown as F,
    metal: layer.metal,
    normal: normalize(layer.normal.add(offset)) as unknown as V3,
  };
}

/** Lifts, drops and shifts wall courses along the cliff, like gently folded strata. */
function foldCourses(frame: TriFrame, sets: SetLookup, metres: number): TriFrame {
  const n = worldNoise(sets, frame, 89, [0.07, 0.53, 0.29]);
  // The sideways term keeps the tile from lining up into a visible grid.
  const shift = vec2(n.y.sub(0.5).mul(metres * 1.6), n.x.sub(0.5).mul(metres)).toVar();
  return {
    ...frame,
    x: { ...frame.x, uv: frame.x.uv.add(shift) as unknown as V2 },
    z: { ...frame.z, uv: frame.z.uv.add(shift) as unknown as V2 },
  };
}

/**
 * Ledges, gullies and tone blocks tens of metres across, from the wall maps sampled several times
 * larger. They break up the base tile's repeat and are what a cliff shows from 200 m away.
 */
function macroRelief(layer: Layer, def: KindDef, frame: TriFrame, sets: SetLookup): Layer {
  const relief = def.relief!;
  const large = sampleWallsEnlarged(frame, sets(def.sides!), relief.scale, relief.normal);
  const wall = frame.weights.y.oneMinus();
  // Divided by the set's typical luminance so the overall exposure does not move.
  const value = clamp(dot(large.albedo, vec3(0.2126, 0.7152, 0.0722)).div(sets.meanLuminance(def.sides!)), 0.45, 1.7);
  const shade = mix(float(1), value.mul(large.ao.mul(0.6).add(0.46)), wall.mul(relief.albedo));
  return {
    ...layer,
    albedo: layer.albedo.mul(shade) as unknown as V3,
    normal: normalize(layer.normal.add(large.offset)) as unknown as V3,
  };
}

/**
 * Gives every ashlar block its own tone from its world position. The block grid repeats the marble
 * recipe's layout (1 m courses of 2 m blocks, staggered by the same hash), so tone edges sit in the
 * mortar joints, while the tones themselves never repeat.
 */
function ashlarTones(layer: Layer, frame: TriFrame): Layer {
  const tone = (plane: PlaneFrame): V2 => {
    const v = plane.uv.y; // 1 m per course
    const course = floor(v);
    const wrapped = mod(course, 4);
    const shift = mod(wrapped, 2).mul(0.5).add(cellHash(vec2(0, wrapped), vec2(1, 4), float(71)).x.mul(0.22));
    const block = floor(plane.uv.x.div(2).add(shift));
    return cellHash(vec2(block.add(512), course.add(512)), vec2(4096, 4096), float(907));
  };
  const w = frame.weights;
  const t = tone(frame.x).mul(w.x).add(tone(frame.y).mul(w.y)).add(tone(frame.z).mul(w.z));
  const value = t.x.sub(0.5).mul(0.2).add(1);
  const warmth = t.y.sub(0.5).mul(0.13);
  return {
    ...layer,
    albedo: layer.albedo.mul(value).mul(vec3(warmth.add(1), float(1), warmth.negate().add(1))) as unknown as V3,
  };
}

/** Broad colour beds tied to world height. They never repeat within the height of a 150 m cliff. */
function colourBeds(layer: Layer, frame: TriFrame, sets: SetLookup): Layer {
  const p = frame.position;
  // Squashed vertically, so the beds run for tens of metres along the face and a few metres up it.
  const n = volumeAt(sets, vec3(p.x.div(260), p.y.div(34), p.z.div(260)) as unknown as V3);
  const wall = frame.weights.y.oneMinus();
  const value = n.y.sub(0.5).mul(0.5).mul(wall);
  const warmth = n.x.sub(0.5).mul(0.34).mul(wall);
  return {
    ...layer,
    albedo: layer.albedo.mul(value.add(1)).mul(vec3(warmth.add(1), float(1), warmth.negate().add(1))) as unknown as V3,
  };
}

export function createTerrainMaterial(
  kind: MaterialKind, sets: SetLookup, uniforms: ForgeUniforms,
): THREE.MeshStandardNodeMaterial {
  const def = KINDS[kind];
  const frame = triplanarFrame(positionWorld as unknown as V3, normalWorldGeometry as unknown as V3, def.slopeAlignedTop ?? false);
  const water = waterTerms(frame, sets);
  // A water film fills the micro relief, so soaked surfaces read smoother.
  const normalStrength = water.film.mul(-0.6).add(1) as unknown as F;
  const textureFrame = def.fold ? foldCourses(frame, sets, def.fold) : frame;
  let layer = buildBaseLayer(def, textureFrame, sets, 1, normalStrength);
  if (def.detail > 0) layer = applyDetail(layer, frame, sets, def.detail);
  if (def.fold) layer = colourBeds(layer, frame, sets);
  if (def.relief) layer = macroRelief(layer, def, textureFrame, sets);
  if (def.ashlar) layer = ashlarTones(layer, frame);
  if (def.weather) layer = weathering(def.weather, layer, frame, sets);

  const flow = trickles(frame, sets, uniforms, water.film);

  // ── Albedo: wet darkening, tide line, rivulets. ──
  const tide = smoothstep(0.05, 0.62, abs(water.height.add(water.edge.y.sub(0.5).mul(0.5)).sub(0.02))).oneMinus()
    .mul(water.enabled).mul(smoothstep(0.38, 0.62, water.edge.z)).toVar();
  const algae = vec3(0.036, 0.058, 0.02);
  // Water fills the pores: darker by 38 % and visibly richer in colour.
  const grey = dot(layer.albedo, vec3(0.2126, 0.7152, 0.0722));
  const rich = max(mix(vec3(grey), layer.albedo, water.wet.mul(0.28).add(1)), vec3(0));
  let albedo = rich.mul(mix(float(1), float(WET_ALBEDO_SCALE), water.wet)) as unknown as V3;
  albedo = mix(albedo, algae, tide.mul(0.58).mul(layer.metal.mul(0.7).oneMinus())) as unknown as V3;
  albedo = albedo.mul(flow.mask.mul(0.07).oneMinus()) as unknown as V3;

  // ── Roughness: glossy above the line, matte again underwater (no air interface there). ──
  const soaked = clamp(water.film.add(flow.mask.mul(0.5)).add(flow.beads.mul(0.6)), 0, 1);
  let rough = mix(layer.rough, float(WET_ROUGHNESS), soaked) as unknown as F;
  rough = mix(rough, max(layer.rough, 0.62), water.submerged) as unknown as F;

  // ── Caustics. ──
  const light = causticLight(frame, sets, uniforms, water);
  const depth = max(water.depth, 0);
  // Natural falloff carries them to the stated depth; only the last fifth is forced out.
  const reach = smoothstep(uniforms.causticMaxDepth.mul(0.8), uniforms.causticMaxDepth.mul(1.05), depth).oneMinus();
  const facing = clamp(layer.normal.y.mul(0.62).add(0.45), 0, 1);
  const amount = exp(depth.mul(-CAUSTIC_DEPTH_FALLOFF)).mul(reach).mul(smoothstep(0.02, 0.4, water.depth))
    .mul(water.enabled).mul(uniforms.causticStrength).mul(facing).toVar();
  // Slightly darker between filaments, brighter along them.
  albedo = albedo.mul(light.mul(2.5).sub(0.2).mul(amount).add(1)) as unknown as V3;

  const worldNormal = normalize(layer.normal.add(flow.offset)) as unknown as V3;
  // The water film is itself smooth, so it may not be roughened back to matte by the relief below it.
  rough = antiAliasedRoughness(rough, worldNormal, mix(float(0.2), float(0.012), water.film) as unknown as F);
  let viewNormal = worldNormal.transformNormalByViewMatrix(cameraViewMatrix) as unknown as V3;
  // Canvas and foliage are two-sided: the back must be lit as the back.
  if (def.doubleSided) viewNormal = viewNormal.mul(faceDirection) as unknown as V3;

  return createNodeMaterial(
    def,
    { albedo, rough, metal: layer.metal, ao: layer.ao, normalView: viewNormal },
    `forge:terrain:${kind}`,
  );
}
