/**
 * The master water material in TSL (spec 4.2 D), shared by the spline ribbons and the horizon sheet.
 *
 * Vertex: the CPU-mirrored macro surface (MacroSurfaceTSL) plus GPU-only detail: FFT displacement,
 * SWE ripples and chute turbulence, all of which fade to zero around hulls so boats never visibly
 * sink into or hover over the water. Beside open water a ribbon's skirt hands over to the horizon
 * sheet's swell; the sheet lies as a floor under sea-level ribbons, and each ribbon edge near sea
 * level drops a rim below that floor, so no view ray can pass between the two.
 *
 * Fragment (linear HDR): per-pixel wave normals, dual-phase flow-map detail, depth-gated chromatic
 * refraction, Beer-Lambert absorption with inscatter, backlit crest scattering, Schlick Fresnel,
 * environment reflection, dual-lobe GGX sun glitter, composite foam, steep-slope whitewater, fog
 * and lightning. Storm tracks add jade scattering from the overcast, gale whitecaps and spume.
 * Both faces are drawn: from below the surface is a dim ceiling of water.
 *
 * Two optional branches are chosen when the material is BUILT (a JavaScript if, never a uniform), so every other
 * course and preset gets exactly the same shader without them:
 *   res.sunShadow  HIGH QUALITY: direct sunlight and glint are shaded by the sun's cascade maps (WaterSunShadow)
 *   res.trip       the music-reactive course: kick swell, bass ripple and four zone materials (TripWaterStyle)
 *
 * MRT contract (pass(scene, camera) with mrt({ output, emissive, normal, metalrough })):
 *   output    lit water colour (the material also renders correctly without MRT)
 *   emissive  sun glitter only, scaled by emissiveGlint, for selective bloom
 *   normal    view-space normal, smoothed toward the macro surface so SSR stays coherent
 *   metalness SSR weight (Fresnel; zero under foam, in fog and past ~190 m); three's SSRNode
 *             reads it as its reflection weight
 *   roughness water roughness, raised under foam and past ~70 m so distant water skips SSR
 */
import * as THREE from 'three/webgpu';
import type { EnvironmentSpec, WaterOptics } from '../core/types';
import { MAX_BOATS } from '../core/types';
import type { MacroSurfaceNodes } from './MacroSurfaceTSL';
import type { OceanFFTCompute } from './OceanFFTCompute';
import { FFT_SIZE } from './OceanSpectrum';
import { SWE_WINDOW, type ToroidalSWECompute } from './ToroidalSWECompute';
import {
  tripAttributeNode, tripDetailSlopeNode, tripRimDropNode, tripSheetHollowNode, tripSurfaceNode, tripSwellSlopeNode,
  tripVarying, tripVertexOffsetNode, type TripWaterUniforms,
} from './TripWaterStyle';
import type { WaterSunShadow } from './WaterSunShadow';
import { DETAIL_SLOPE_RANGE, sunDirectionFromSpec } from './WaterTextures';
import { HORIZON_GROWTH, type CoverageMask } from './WaterMeshBuilder';
import {
  Fn, If, Loop, abs, attribute, cameraFar, cameraNear, cameraPosition, cameraViewMatrix, clamp, dot,
  emissive, exp, float, floor, fract, frontFacing, fwidth, int, length, log2, logarithmicDepthToViewZ, max,
  metalness, min, mix, normalize, perspectiveDepthToViewZ, pmremTexture, positionLocal,
  positionView, positionWorld, pow, property, reflect, roughness, saturate, screenUV, select, sin,
  smoothstep, sqrt, texture, uniform, uniformArray, varyingProperty, vec2, vec3, vec4,
  viewportDepthTexture, viewportTexture, type Node,
} from './tsl';

/**
 * Share of the shallow-water height that moves vertices. The rest of the ripple lives in the
 * normals: this layer is invisible to physics, so it must not lift or drop the surface much.
 */
export const SWE_GEOMETRY_GAIN = 0.5;
/** Metres by which the horizon sheet overlaps a sea-level ribbon: wider than the rim strip. */
const RIM_OVERLAP = 3.8;

export interface BoatCalm {
  /** (x, z, y, radius) per boat. */
  slots: THREE.Vector4[];
  count: number;
}

export type WaterUniforms = ReturnType<typeof createWaterUniforms>;

export function createWaterUniforms(optics: WaterOptics, env: EnvironmentSpec) {
  const col = (hex: string) => uniform(new THREE.Color(hex));
  return {
    time: uniform(0),
    sunDirection: uniform(sunDirectionFromSpec(env)),
    sunColor: col(env.sunColor),
    sunIntensity: uniform(env.sunIntensity),
    ambientColor: col(env.ambientColor),
    ambientIntensity: uniform(env.ambientIntensity),
    extinction: uniform(new THREE.Vector3(...optics.extinction)),
    inscatter: uniform(new THREE.Vector3(...optics.inscatter)),
    shallow: col(optics.shallowColor),
    deep: col(optics.deepColor),
    foamColor: col(optics.foamColor),
    sssColor: col(optics.sssColor),
    sssIntensity: uniform(optics.sssIntensity),
    fogColor: col(env.fogColor),
    fogNear: uniform(env.fogNear),
    fogFar: uniform(env.fogFar),
    fogHeightDensity: uniform(env.fogHeightDensity),
    /** 1 = the water fogs itself; 0 = the scene's fog node handles it. */
    ownFog: uniform(1),
    flash: uniform(0),
    seaLevel: uniform(0),
    /** Sum of the swell amplitudes, m: no trough of the macro waves is deeper than this. */
    waveBound: uniform(1),
    windDir: uniform(new THREE.Vector2(0, -1)),
    /** 0 breeze .. 1 gale; roughens the detail normals. */
    windiness: uniform(0.3),
    envIntensity: uniform(1),
    refractionStrength: uniform(0.055),
    glintStrength: uniform(1),
    emissiveGlint: uniform(0.4),
    ssrWeight: uniform(1),
    foamAmount: uniform(optics.foamAmount ?? 1),
    /** A course option, fixed when the shader is built (0 leaves the shipped surf). */
    shorePatch: optics.shorePatchiness ?? 0,
    /** A course option, fixed when the shader is built (false leaves the shipped plunge pool). */
    boilingPools: optics.boilingPools === true,
    /** A course option, fixed when the shader is built (0 leaves the shipped waterfall). */
    fallTongues: optics.fallTongues ?? 0,
    /** Storm skies are dim; aerated water still has to read as white against the dark sea. */
    foamBrightness: uniform(optics.foamBrightness ?? (env.storm ? 1.9 : 1)),
    /** A course's own streaked foam (WaterOptics.foamStreaks). `streaked` decides whether the shader carries it at all. */
    foamStreaks: uniform(optics.foamStreaks ?? 0),
    streaked: (optics.foamStreaks ?? 0) > 0,
    /** 1 on storm tracks: churned water glows jade under the cloud and the gale streaks it white. */
    stormness: uniform(env.storm ? 1 : 0),
    /** Metres of water the eye sees clearly through before suspended particles close the view. */
    clearDepth: uniform(7),
    waterfallSpeed: uniform(17),
    sweCenter: uniform(new THREE.Vector2()),
    boatCount: uniform(0, 'int'),
    /** 0 off, 1 foam, 2 fresnel, 3 body, 4 reflection, 5 normal, 6 refraction, 7 SSS, 8 fog, 9 sheet. */
    debugView: uniform(0, 'int'),
  };
}

export interface WaterShaderResources {
  macro: MacroSurfaceNodes;
  u: WaterUniforms;
  boats: THREE.Vector4[];
  foam: THREE.Texture;
  detail: THREE.Texture;
  coverage: THREE.Texture;
  openness: THREE.Texture;
  mask: CoverageMask;
  envPlaceholder: THREE.Texture;
  fft: OceanFFTCompute | null;
  swe: ToroidalSWECompute | null;
  logarithmicDepth: boolean;
  /** Framebuffer copies shared by every water material, so the scene is copied once per render. */
  sceneColor: Node;
  sceneDepth: Node;
  /** PMREM nodes created by the materials; setEnvironmentMap swaps their value. */
  envNodes: Node[];
  boatNodes: Node;
  /** HIGH QUALITY only; null builds the shipped shader. */
  sunShadow: WaterSunShadow | null;
  /** Multiplier of the fine detail's fade distances (HIGH QUALITY raises it); 1 builds the shipped shader. */
  detailReach: number;
  /** The music-reactive course only; null builds the shipped shader. */
  trip: TripWaterUniforms | null;
}

export function createViewportNodes(reversedDepth: boolean): { color: Node; depth: Node; dispose(): void } {
  const colorTex = new THREE.FramebufferTexture(1, 1);
  colorTex.name = 'water.sceneColor';
  colorTex.magFilter = THREE.LinearFilter;
  colorTex.minFilter = THREE.LinearFilter;
  const depthTex = new THREE.DepthTexture(1, 1);
  depthTex.name = 'water.sceneDepth';
  if (reversedDepth) depthTex.type = THREE.FloatType;
  const color = viewportTexture(screenUV, null, colorTex);
  const depth = viewportDepthTexture(screenUV, null, depthTex);
  // three clones the framebuffer texture once per render target and keeps the clones in a WeakMap
  // that disposing the original never reaches. An ordinary Map lets dispose() free them.
  const copies = [new Map<unknown, THREE.Texture>(), new Map<unknown, THREE.Texture>()];
  color._cacheTextures = copies[0];
  depth._cacheTextures = copies[1];
  return {
    color,
    depth,
    dispose() {
      for (const map of copies) {
        for (const texture of map.values()) texture.dispose();
        map.clear();
      }
      colorTex.dispose();
      depthTex.dispose();
    },
  };
}

export function createBoatCalmNode(slots: THREE.Vector4[]): Node {
  return uniformArray(slots, 'vec4');
}

export function createBoatSlots(): THREE.Vector4[] {
  return Array.from({ length: MAX_BOATS }, () => new THREE.Vector4(0, 0, -1e6, 1));
}

/**
 * The macro surface at a world XZ: exactly WaterField.sample() minus the base height, which comes
 * from the mesh. Used by the vertex shader and by the GPU/CPU verification compute.
 */
export function macroSurfaceNode(macro: MacroSurfaceNodes, xz: Node, baseY: Node, scale: Node) {
  const rest = macro.invert(xz, scale).toVar();
  const swell = macro.displacement(rest, scale).toVar();
  const wake = macro.wake(xz, baseY).toVar();
  const events = macro.events(xz, baseY).toVar();
  const offset = swell.y.add(macro.clampWake(wake.x)).add(events.x).toVar();
  return { rest, swell, wake, events, offset };
}

/** Factor that fades GPU-only displacement to zero around hulls: 0 at a boat, 1 away from it. */
function boatCalm(res: WaterShaderResources, xz: Node, y: Node): Node {
  const calm = float(1).toVar();
  Loop({ start: int(0), end: res.u.boatCount, type: 'int', name: 'ci' }, ({ ci }: Node) => {
    const b = res.boatNodes.element(ci).toVar();
    const d = length(xz.sub(b.xy));
    const near = float(1).sub(smoothstep(b.w.mul(0.85), b.w.mul(2.2), d));
    const sameLevel = float(1).sub(smoothstep(3, 5, abs(y.sub(b.z))));
    calm.assign(min(calm, float(1).sub(near.mul(sameLevel))));
  });
  return calm;
}

function sweFade(res: WaterShaderResources, xz: Node): Node {
  const rel = abs(xz.sub(res.u.sweCenter));
  return float(1).sub(smoothstep(SWE_WINDOW / 2 - 26, SWE_WINDOW / 2 - 9, max(rel.x, rel.y)));
}

/** Cheap hashed value noise for chute turbulence and flow-map phase offsets. */
function noise2(p: Node): Node {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const s = f.mul(f).mul(float(3).sub(f.mul(2))).toVar();
  const h = (o: Node): Node => {
    const q = fract(i.add(o).mul(vec2(0.1031, 0.1137))).toVar();
    const d = q.x.mul(q.y.add(33.33)).add(q.y.mul(q.x.add(33.33)));
    return fract(q.x.add(d).mul(q.y.add(d)));
  };
  return mix(mix(h(vec2(0, 0)), h(vec2(1, 0)), s.x), mix(h(vec2(0, 1)), h(vec2(1, 1)), s.x), s.y);
}

/** Interpolants handed from either vertex shader to the shared fragment shader. */
function varyings(res: WaterShaderResources) {
  return {
    /** music-reactive course only: interpolated aTrip (main-line s, swell weight, tangent x, z) */
    trip: res.trip ? tripVarying() : null,
    /** undisplaced world x, z, base height, macro wave height above base */
    surf: varyingProperty('vec4', 'vwSurf'),
    /** Gerstner rest position x, z, wave scale used for normals, displacement edge fade */
    rest: varyingProperty('vec4', 'vwRest'),
    /** base surface gradient, wake + event gradient */
    grad: varyingProperty('vec4', 'vwGrad'),
    /** flow x, z, seabed depth, distance to a hard shore */
    medium: varyingProperty('vec4', 'vwMedium'),
    /** s along the branch, u across it, slope factor, plunge aeration */
    track: varyingProperty('vec4', 'vwTrack'),
    /** wake and event foam, hull calm factor, chute weight, unused */
    extra: varyingProperty('vec4', 'vwExtra'),
  };
}
type Varyings = ReturnType<typeof varyings>;

function ribbonPosition(res: WaterShaderResources, v: Varyings): Node {
  return Fn(() => {
    const aWave = attribute('aWave', 'vec4');
    const aGeo = attribute('aGeo', 'vec4');
    const aBase = attribute('aBase', 'vec4');
    const p = positionLocal.toVar();
    const xz = p.xz.toVar();
    const baseY = p.y.toVar();
    const scale = aWave.x.toVar();
    const slope = aWave.y.toVar();
    const fade = aBase.w.toVar();
    const time = res.u.time;

    const surface = macroSurfaceNode(res.macro, xz, baseY, scale);
    const offset = surface.offset.mul(fade).toVar();
    // Beside open water the skirt does not go flat: it hands over to exactly what the horizon
    // sheet draws there, so there is no calm moat and boats past the channel edge still ride waves.
    const aSea = attribute('aSea', 'vec2');
    const handover = aSea.x.mul(float(1).sub(fade)).toVar();
    If(handover.greaterThan(0.001), () => {
      const spacing = max(float(3), length(cameraPosition.xz.sub(xz)).mul(HORIZON_GROWTH)).toVar();
      const coarse = res.macro.displacementLod(surface.rest, scale, spacing);
      const eventGrid = float(1).sub(smoothstep(4, 11, spacing));
      offset.addAssign(coarse.y.add(surface.events.x.mul(eventGrid)).mul(handover));
    });
    const calm = boatCalm(res, xz, baseY).toVar();
    if (res.trip) {
      // The kick swell physics floats boats on, plus a small bass ripple that is only drawn. Both fade out with
      // the skirt like every other macro offset, so the ribbon still meets the sheet (which has neither).
      const aTrip = tripAttributeNode();
      v.trip.assign(aTrip);
      offset.addAssign(tripVertexOffsetNode(res.trip, aTrip, calm).mul(fade));
    }
    const chute = smoothstep(0.35, 0.65, slope).toVar();

    const camDist = length(cameraPosition.sub(vec3(p.x, baseY, p.z))).toVar();
    const detail = vec3(0).toVar();
    if (res.fft) {
      const weight = calm.mul(fade).mul(float(1).sub(chute.mul(0.85)))
        .mul(float(1).sub(smoothstep(150 * res.detailReach, 330 * res.detailReach, camDist))).toVar();
      // Approximate spacing of the ribbon vertices at this distance picks the displacement mip.
      const spacing = max(float(0.8), camDist.mul(0.014));
      for (let i = 0; i < res.fft.cascadeCount; i++) {
        const patch = res.fft.cascades[i]!.patch;
        const level = max(log2(spacing.div(patch / FFT_SIZE)), 0);
        const uvNode = xz.div(patch).add(0.5 / FFT_SIZE);
        detail.addAssign(texture(res.fft.displacement[i]!, uvNode).level(level).xyz);
      }
      detail.mulAssign(weight);
    }

    let ripple: Node = float(0);
    if (res.swe) {
      const s = texture(res.swe.texture, xz.div(SWE_WINDOW)).level(float(0));
      ripple = clamp(s.x.mul(SWE_GEOMETRY_GAIN), -0.3, 0.3).mul(sweFade(res, xz)).mul(calm).mul(fade);
    }

    // GPU-only turbulence on chutes and in plunge pools (small: boats stay on the macro surface).
    const along = aGeo.x;
    const across = aGeo.y;
    const rush = noise2(vec2(across.mul(0.55), along.sub(time.mul(res.u.waterfallSpeed)).mul(0.22)))
      .sub(0.5).add(
        noise2(vec2(across.mul(1.3), along.sub(time.mul(res.u.waterfallSpeed.mul(1.3))).mul(0.55)))
          .sub(0.5).mul(0.45),
      );
    const boil = noise2(xz.mul(0.62).add(vec2(time.mul(1.9), time.mul(-1.3))))
      .add(noise2(xz.mul(1.35).add(vec2(time.mul(-2.6), time.mul(2.2)))).mul(0.5)).sub(0.75);
    const turbulence = rush.mul(chute).mul(0.3).add(boil.mul(aBase.z).mul(0.26)).mul(calm).toVar();

    const y = baseY.add(offset).add(detail.y).add(ripple).add(turbulence).toVar();
    // The outermost column of a sea-level edge tucks under the horizon sheet, which overlaps it,
    // and reaches below the sheet's floor so nothing can pass between the two. It goes deeper with
    // distance, where the sheet's triangles are large.
    If(aSea.y.greaterThan(0.5), () => {
      const depth = min(camDist.mul(0.004).add(0.35), 4).add(sheetFloorDepth(res, scale));
      y.assign(min(y, res.u.seaLevel).sub(depth));
      // the music-reactive course: the sheet goes down round a sunken hull, and the rim stays under it
      if (res.trip) y.subAssign(tripRimDropNode(res.trip, xz));
    });

    v.surf.assign(vec4(xz.x, xz.y, baseY, offset));
    v.rest.assign(vec4(surface.rest.x, surface.rest.y, scale, fade));
    // Only displacement fades toward the skirt. Normals and foam are shading, so they run on
    // unfaded and a crest does not stop dead at the ribbon's edge.
    v.grad.assign(vec4(
      aBase.x, aBase.y,
      surface.wake.y.add(surface.events.y),
      surface.wake.z.add(surface.events.z),
    ));
    v.medium.assign(vec4(aWave.z, aWave.w, aGeo.z, aGeo.w));
    v.track.assign(vec4(aGeo.x, aGeo.y, slope, aBase.z));
    v.extra.assign(vec4(surface.wake.w.add(surface.events.w), calm, chute, 0));
    return vec3(p.x.add(detail.x), y, p.z.add(detail.z));
  })();
}

export interface HorizonUniforms {
  anchor: Node;
}

/** How far under a channel the horizon sheet lies, m: clear of the deepest trough above it. */
function sheetFloorDepth(res: WaterShaderResources, scale: Node): Node {
  return res.u.waveBound.mul(max(scale, 1)).mul(0.85).add(0.9);
}

function horizonPosition(res: WaterShaderResources, v: Varyings, h: HorizonUniforms): Node {
  return Fn(() => {
    const spacing = attribute('aSpacing', 'float').toVar();
    const world = positionLocal.xz.add(h.anchor).toVar();
    const maskUv = world.sub(vec2(res.mask.originX, res.mask.originZ)).div(res.mask.extent).toVar();
    const mask = texture(res.coverage, maskUv).level(float(0)).toVar();
    const open = texture(res.openness, maskUv).level(float(0)).r;
    const sd = mask.z.toVar();
    // Beside open water both sheets wave alike. Beside walls and raised channels the sheet takes
    // the ribbon's height and stops waving, so the two still meet.
    const fade = mix(smoothstep(0, 40, sd), float(1), open).toVar();
    // The sea follows a ribbon down but never climbs with one: under a ramp it stays at sea level.
    const baseY = mix(min(mask.w, res.u.seaLevel), res.u.seaLevel, smoothstep(0, 60, sd)).toVar();
    const scale = mix(mask.y, float(1), smoothstep(0, 90, sd)).toVar();
    const rest = res.macro.invert(world, scale).toVar();
    const swell = res.macro.displacementLod(rest, scale, spacing).toVar();
    const events = res.macro.events(world, baseY).toVar();
    const eventGrid = float(1).sub(smoothstep(4, 11, spacing));
    const offset = swell.y.mul(fade).add(events.x.mul(fade).mul(eventGrid)).toVar();
    // Sit just under the ribbons wherever the two can overlap.
    const camDist = length(cameraPosition.sub(vec3(world.x, baseY, world.y)));
    const sink = float(1).sub(smoothstep(1, 16, sd)).mul(camDist.mul(0.0006).add(0.07));
    // Well inside a footprint, past the rim overlap, it drops below any trough and stays there as a
    // floor under the channel: the ribbons hide it, and no ray that slips past an edge sees through.
    // (Not under a climbing ramp: a pit there would be one more way to see underneath it.)
    const floorDrop = smoothstep(RIM_OVERLAP, RIM_OVERLAP + 5, sd.negate())
      .mul(float(1).sub(smoothstep(0.1, 0.35, mask.w.sub(res.u.seaLevel))))
      .mul(sheetFloorDepth(res, scale));

    v.surf.assign(vec4(world.x, world.y, baseY, offset));
    v.rest.assign(vec4(rest.x, rest.y, scale, fade));
    v.grad.assign(vec4(0, 0, 0, 0));
    v.medium.assign(vec4(0, 0, mask.x, 60));
    v.track.assign(vec4(0, 0, 0, 0));
    v.extra.assign(vec4(0, 1, 0, 0));
    const floor = baseY.add(offset).sub(sink).sub(floorDrop);
    if (!res.trip) return vec3(world.x, floor, world.y);
    v.trip.assign(vec4(0, 0, 0, 1));
    // The music-reactive course opens a hollow in the ribbon water round a sunken hull: the sheet goes down with it,
    // never less far than the water over it, so it can never show through (TripWaterStyle HULL_FLOOR).
    return vec3(world.x, floor.sub(tripSheetHollowNode(res.trip, world, baseY, spacing, res.u.waveBound)), world.y);
  })();
}

function ggx(noh: Node, alpha: Node): Node {
  const a2 = alpha.mul(alpha);
  const d = noh.mul(noh).mul(a2.sub(1)).add(1);
  return a2.div(d.mul(d).mul(Math.PI).add(1e-7));
}

function smithVisibility(nov: Node, nol: Node, alpha: Node): Node {
  const v = nol.mul(nov.mul(float(1).sub(alpha)).add(alpha));
  const l = nov.mul(nol.mul(float(1).sub(alpha)).add(alpha));
  return float(0.5).div(v.add(l).add(1e-5));
}

function createFragment(
  res: WaterShaderResources, v: Varyings, normalOut: Node, horizonSheet: boolean,
): Node {
  const u = res.u;
  const env = (dir: Node, rough: Node): Node => {
    const node = pmremTexture(res.envPlaceholder, dir, rough);
    res.envNodes.push(node);
    return node;
  };
  const viewDistanceAt = (uvNode: Node): Node => {
    const raw = res.sceneDepth.sample(uvNode);
    const toViewZ = res.logarithmicDepth ? logarithmicDepthToViewZ : perspectiveDepthToViewZ;
    return toViewZ(raw, cameraNear, cameraFar).negate();
  };

  return Fn(() => {
    const time = u.time;
    const world = positionWorld.toVar();
    const toCamera = cameraPosition.sub(world).toVar();
    const dist = length(toCamera).toVar();
    const V = toCamera.div(dist).toVar();
    const L = normalize(u.sunDirection).toVar();
    const xz = v.surf.xy.toVar();
    const px = fwidth(positionWorld.xz).toVar();
    const footprint = max(length(px).mul(0.7), dist.mul(0.0006)).toVar();

    // The sheet's vertices are far too sparse for a tsunami lip: shade wave events per pixel.
    const sheetEvents = horizonSheet ? res.macro.events(xz, v.surf.z).toVar() : vec4(0);

    const chute = v.extra.z.toVar();
    const aeration = v.track.w.toVar();
    const flowBase = v.medium.xy.toVar();
    const flowSpeed = length(flowBase).toVar();

    // ── Slopes (dh/dx, dh/dz) from every layer ──────────────────────────
    const gerstner = res.macro.slopes(v.rest.xy, v.rest.z, footprint).toVar();
    const macroSlope = gerstner.xy.add(v.grad.xy).add(v.grad.zw).add(sheetEvents.yz).toVar();
    const detailSlope = vec2(0).toVar();
    const lostVariance = gerstner.z.toVar();
    const crest = gerstner.w.toVar();
    const whitecap = float(0).toVar();

    // Wind gusts drift across the surface in broad patches. They also hide the cascade tiling,
    // which a repeating 42 m patch would otherwise show from the air.
    const gustDrift = u.windDir.mul(time.mul(3.1));
    const gustA = texture(res.foam, xz.sub(gustDrift).div(293)).z;
    const gustB = texture(res.foam, vec2(xz.y, xz.x.negate()).sub(gustDrift.mul(0.6)).div(131)).z;
    const gust = saturate(gustA.mul(0.62).add(gustB.mul(0.38)).sub(0.5).mul(1.9).add(0.5)).toVar();
    const gustRoughness = gust.mul(0.75).add(0.62).toVar();
    const gustFoam = gust.mul(1.5).add(0.25).toVar();

    // Cascaded FFT slopes and whitecaps.
    if (res.fft) {
      for (let i = 0; i < res.fft.cascadeCount; i++) {
        const cascade = res.fft.cascades[i]!;
        const uvNode = xz.div(cascade.patch).add(0.5 / FFT_SIZE);
        const sampled = texture(res.fft.derivatives[i]!, uvNode).toVar();
        const near = i === 2
          ? float(1).sub(smoothstep(35 * res.detailReach, 150 * res.detailReach, dist))
          : i === 1 ? float(1).sub(smoothstep(500, 1600, dist).mul(0.7)) : float(1);
        const weight = near.mul(float(1).sub(chute.mul(0.7))).toVar();
        detailSlope.addAssign(sampled.xy.mul(weight).mul(i === 0 ? float(1) : gustRoughness));
        const variance = (cascade.rmsSlope * cascade.slopeGain) ** 2;
        lostVariance.addAssign(float(1).sub(near.mul(near)).mul(variance));
        if (i < 2) {
          const offset = uniform(res.fft.foamOffset[i]!);
          const foamSample = texture(res.fft.derivatives[i]!, uvNode.sub(offset)).z;
          whitecap.addAssign(foamSample.mul(i === 0 ? 0.55 : 0.75).mul(gustFoam));
        }
      }
    }

    // A gale tears the tops off the biggest swells and drags the spume into long downwind streaks.
    const gale = u.stormness.mul(u.windiness).toVar();
    const downwind = dot(xz, u.windDir);
    const crosswind = dot(xz, vec2(u.windDir.y, u.windDir.x.negate()));
    // The sideways wander keeps the lines from running ruler-straight.
    const meander = texture(res.foam, xz.div(37).add(0.13)).z.sub(0.5);
    const lineU = crosswind.add(meander.mul(9));
    const spume = texture(
      res.foam, vec2(lineU.div(21).add(gustA.mul(0.7)), downwind.sub(time.mul(2.4)).div(47)),
    ).w;
    const spumeFine = texture(
      res.foam, vec2(lineU.div(7.9).add(0.31), downwind.sub(time.mul(3.5)).div(19).add(gustB.mul(0.4))),
    ).w;
    // Spume comes in patches under the gusts, never as an even combing of the whole sea.
    const spumePatch = smoothstep(
      0.46, 0.74, texture(res.foam, xz.sub(u.windDir.mul(time.mul(3.4))).div(43).add(0.57)).z,
    );
    const windStreaks = smoothstep(0.52, 0.82, spume.mul(0.58).add(spumeFine.mul(0.42)))
      .mul(spumePatch).mul(gust.mul(0.9).add(0.25)).mul(gale).mul(float(1).sub(chute))
      .mul(float(1).sub(smoothstep(90, 340, dist).mul(0.85))).toVar();
    // The eight swells rarely all line up: a crest 0.7 of the way to the sum of their heights is
    // already one of the big ones. Torn noise keeps each cap ragged instead of a round blob.
    const capNoise = texture(res.foam, xz.sub(u.windDir.mul(time.mul(2.9))).div(19.3)).z;
    const galeFoam = smoothstep(0.34, 0.72, crest.add(capNoise.sub(0.5).mul(0.5)))
      .mul(smoothstep(0.34, 0.72, gust)).mul(gale).mul(float(1).sub(chute)).toVar();

    // Dual-phase flow-mapped capillaries: water races around bends without texture sliding.
    const downhill = v.grad.xy.negate().div(max(length(v.grad.xy), 0.02)).toVar();
    const visualFlow = flowBase.add(downhill.mul(chute.mul(9))).toVar();
    const period = float(2.4);
    const phaseNoise = noise2(xz.mul(0.045));
    const phaseA = fract(time.div(period).add(phaseNoise)).toVar();
    const phaseB = fract(phaseA.add(0.5)).toVar();
    const weightA = float(1).sub(abs(phaseA.mul(2).sub(1))).toVar();
    const weightB = float(1).sub(weightA).toVar();
    const blendNorm = sqrt(weightA.mul(weightA).add(weightB.mul(weightB))).toVar();
    const decode = (uvNode: Node): Node =>
      texture(res.detail, uvNode).xy.mul(2).sub(1).mul(DETAIL_SLOPE_RANGE);
    const flowTile = (tile: number, drift: Node, jump: number): Node => {
      const a = decode(xz.add(drift).sub(visualFlow.mul(phaseA.mul(period))).div(tile));
      const b = decode(
        xz.add(drift).sub(visualFlow.mul(phaseB.mul(period))).div(tile).add(vec2(jump, jump * 0.61)),
      );
      return a.mul(weightA).add(b.mul(weightB)).div(blendNorm);
    };
    const wind = u.windDir.mul(time);
    const ripples = flowTile(5.3, wind.mul(-0.55), 0.37);
    // (A gale also roughens everything between the swells.)
    const ripplesFine = flowTile(1.73, vec2(wind.y, wind.x.negate()).mul(0.31).sub(wind.mul(0.22)), 0.71);
    const rippleGain = u.windiness.mul(0.12).add(0.07).add(gale.mul(0.06)).add(min(flowSpeed, 6).mul(0.035))
      .mul(gustRoughness).toVar();
    detailSlope.addAssign(ripples.mul(rippleGain)
      .mul(float(1).sub(smoothstep(90 * res.detailReach, 420 * res.detailReach, dist).mul(0.85))));
    detailSlope.addAssign(
      ripplesFine.mul(rippleGain.mul(0.62))
        .mul(float(1).sub(smoothstep(18 * res.detailReach, 90 * res.detailReach, dist))),
    );
    if (!res.fft) {
      // Analytic-only preset: two broad wind-driven layers stand in for the spectral cascades.
      const broadA = decode(xz.sub(wind.mul(2.1)).div(23));
      const broadB = decode(vec2(xz.y, xz.x.negate()).add(wind.mul(1.3)).div(9.7));
      // A third, much larger layer on a skewed axis keeps the two tiles from lining up.
      const broadC = decode(vec2(xz.x.add(xz.y.mul(0.37)), xz.y.sub(xz.x.mul(0.37))).sub(wind.mul(3)).div(71));
      detailSlope.addAssign(
        broadA.mul(u.windiness.mul(0.16).add(0.09)).add(broadB.mul(u.windiness.mul(0.14).add(0.08)))
          .mul(gustRoughness)
          .mul(float(1).sub(smoothstep(80, 420, dist).mul(0.88)))
          .add(broadC.mul(u.windiness.mul(0.1).add(0.07))
            .mul(float(1).sub(smoothstep(500, 1800, dist).mul(0.85)))),
      );
      lostVariance.addAssign(smoothstep(80, 420, dist).mul(0.008));
      // No Jacobian pass in this preset: break the highest swell crests into patches instead.
      whitecap.assign(
        smoothstep(0.42, 0.9, crest).mul(u.windiness.mul(u.windiness)).mul(1.5)
          .mul(smoothstep(0.32, 0.72, texture(res.foam, xz.sub(wind.mul(0.8)).div(31)).z))
          .mul(gustFoam),
      );
    }
    lostVariance.addAssign(smoothstep(60, 900, dist).mul(0.012));

    // Water churned by wakes and wave events is broken up at small scale.
    const waveFoam = v.extra.x.add(sheetEvents.w).toVar();
    const churned = saturate(waveFoam.mul(0.9)).toVar();
    detailSlope.addAssign(ripplesFine.add(ripples.mul(0.5)).mul(churned.mul(0.34))
      .mul(float(1).sub(smoothstep(60 * res.detailReach, 220 * res.detailReach, dist))));

    // Interactive shallow-water ripples and wake foam around the focus boat.
    const sweFoam = float(0).toVar();
    if (res.swe) {
      const s = texture(res.swe.texture, xz.div(SWE_WINDOW)).toVar();
      const w = sweFade(res, xz).toVar();
      detailSlope.addAssign(clamp(s.yz.mul(1.15), -0.9, 0.9).mul(w));
      sweFoam.assign(s.w.mul(w));
    }

    // Steep chutes: vertical ribbons of rushing whitewater (streaks run along the fall line).
    const across = v.track.y;
    const along = v.track.x;
    const speed = u.waterfallSpeed;
    // The sheet of water does not fall in ruled lines: its ribbons wander as they drop, and tumbling
    // clumps of white ride down through them a little slower than the water around them.
    const wander = texture(
      res.foam, vec2(across.div(19), along.sub(time.mul(speed.mul(0.55))).div(27)),
    ).z.sub(0.5);
    const fallU = across.add(wander.mul(2.3)).toVar();
    // The streak texture repeats every few metres down the fall line, which shows as rows on a long
    // spillway. A slow, much larger warp of the fall coordinate keeps any two rows from matching.
    const stagger = texture(
      res.foam, vec2(fallU.div(33).add(0.61), along.sub(time.mul(speed.mul(0.71))).div(57)),
    ).z.sub(0.5);
    const fallV = along.add(stagger.mul(14)).add(wander.mul(5)).toVar();
    const clump = texture(
      res.foam, vec2(fallU.div(12.7).add(0.17), fallV.sub(time.mul(speed.mul(0.8))).div(23)),
    ).z.toVar();
    const shred = texture(
      res.foam, vec2(fallU.div(3.7), fallV.sub(time.mul(speed.mul(1.15))).div(9.4)),
    ).x.toVar();
    const streakA = vec2(fallU.div(8.9), fallV.sub(time.mul(speed)).div(61)).toVar();
    const streakB = vec2(fallU.div(3.9).add(0.37), fallV.sub(time.mul(speed.mul(1.42))).div(26)).toVar();
    const sa = texture(res.foam, streakA).w.toVar();
    const sb = texture(res.foam, streakB).w.toVar();
    const sbSide = texture(res.foam, streakB.add(vec2(0.018, 0))).w;
    const saSide = texture(res.foam, streakA.add(vec2(0.012, 0))).w;
    const streak = sa.mul(0.55).add(sb.mul(0.45)).toVar();
    const streakSlope = saSide.sub(sa).mul(0.55 / (0.012 * 8.9))
      .add(sbSide.sub(sb).mul(0.45 / (0.018 * 3.9)));
    const sideways = vec2(downhill.y.negate(), downhill.x);
    detailSlope.addAssign(sideways.mul(streakSlope).mul(chute.mul(0.34)));
    // Tumbling clumps break the face up into lumps, so it catches the light unevenly.
    detailSlope.addAssign(downhill.mul(clump.sub(0.5).mul(0.55).add(shred.sub(0.35).mul(0.22))).mul(chute));

    if (res.trip) {
      if (!horizonSheet) macroSlope.addAssign(tripSwellSlopeNode(res.trip, v.trip, v.extra.y));
      detailSlope.addAssign(tripDetailSlopeNode(res.trip, xz, footprint));
    }

    const slopes = macroSlope.add(detailSlope).toVar();
    const N = normalize(vec3(slopes.x.negate(), 1, slopes.y.negate())).toVar();
    // Back-facing normals at grazing angles would read as black pinholes: tip them toward the eye.
    const facing = dot(N, V).toVar();
    N.assign(normalize(N.add(V.mul(max(float(0.035).sub(facing), 0)))));
    const NoV = clamp(dot(N, V), 0.001, 1).toVar();

    const roughVar = clamp(lostVariance, 0, 0.2).toVar();
    const waterRoughness = clamp(sqrt(roughVar.mul(0.9).add(0.0036)), 0.06, 0.46).toVar();

    // ── Light levels ────────────────────────────────────────────────────
    const sunUp = saturate(L.y.mul(2.4).add(0.1)).toVar();
    const openSun = u.sunColor.mul(u.sunIntensity).mul(sunUp);
    // Share of direct sun that reaches this point of the water. Lightning and the sky's reflection are not shaded.
    const sunShade: Node | null = res.sunShadow ? res.sunShadow.sunFactor(world).toVar() : null;
    const sunLight = (sunShade ? openSun.mul(sunShade) : openSun).toVar();
    const flashLight = vec3(0.6, 0.72, 1.0).mul(u.flash).toVar();
    const skyLight = u.ambientColor.mul(u.ambientIntensity).add(flashLight.mul(0.5)).toVar();
    const irradiance = sunLight.mul(0.2).add(skyLight.mul(0.5)).toVar();

    // ── Chromatic, depth-gated screen-space refraction ──────────────────
    const waterZ = positionView.z.negate().toVar();
    const rayScale = length(positionView).div(max(waterZ, 0.01)).toVar();
    const uv0 = screenUV.toVar();
    const dist0 = viewDistanceAt(uv0).toVar();
    const thickness0 = max(dist0.sub(waterZ), 0).mul(rayScale).toVar();
    const viewN = cameraViewMatrix.mul(vec4(N, 0)).xy;
    const viewUp = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xy;
    const bend = viewN.sub(viewUp).mul(vec2(1, -1))
      .mul(u.refractionStrength)
      .mul(saturate(thickness0.mul(0.45)))
      .mul(clamp(float(16).div(waterZ.add(7)), 0.12, 1)).toVar();
    const gate = (factor: number) => {
      const candidate = clamp(uv0.add(bend.mul(factor)), 0.001, 0.999).toVar();
      const d = viewDistanceAt(candidate).toVar();
      // Reject samples that land on something in front of the surface (hulls never bleed in).
      const ok = d.greaterThan(waterZ.add(0.04));
      return { uv: select(ok, candidate, uv0).toVar(), depth: select(ok, d, dist0).toVar() };
    };
    const red = gate(1.04);
    const green = gate(1.0);
    const blue = gate(0.96);
    const sceneRefracted = vec3(
      res.sceneColor.sample(red.uv).level(float(0)).r,
      res.sceneColor.sample(green.uv).level(float(0)).g,
      res.sceneColor.sample(blue.uv).level(float(0)).b,
    ).toVar();

    // ── Beer-Lambert absorption and particulate inscatter ───────────────
    const bedDepth = max(v.medium.z, 0.5).toVar();
    const bedPath = bedDepth.div(max(V.y, 0.2)).mul(1.35).add(1.5).toVar();
    const thickness = max(green.depth.sub(waterZ), 0).mul(rayScale).toVar();
    const path = min(thickness, bedPath).toVar();
    const columnRefracted = max(V.y.mul(path), 0).toVar();
    const column = min(columnRefracted.add(saturate(thickness.sub(path).div(6)).mul(bedDepth)), bedDepth.mul(1.35).add(1.5)).toVar();
    // Nothing (or open sky) behind: that is deep water, not a window.
    const missing = saturate(thickness.sub(bedPath.mul(1.15)).div(8)).toVar();
    const scattering = u.inscatter.mul(sunLight.mul(0.16).add(skyLight.mul(0.34)));
    const depthMix = float(1).sub(exp(column.mul(-0.17))).toVar();
    const bodyAlbedo = mix(u.shallow.mul(0.46), u.deep.add(u.inscatter.mul(0.2)), depthMix).toVar();
    const skyLuma = dot(skyLight, vec3(0.2126, 0.7152, 0.0722)).toVar();
    // Storm water is full of bubbles: it scatters the whole grey sky back as a dark jade, long after
    // the setting sun has stopped lighting it.
    const jade = u.sssColor.mul(skyLuma).mul(u.stormness).toVar();
    // Particles brighten the shallows most; over depth the water keeps its saturated blue.
    const scatterColor = bodyAlbedo.mul(irradiance)
      .add(scattering.mul(float(0.52).sub(depthMix.mul(0.28))))
      .add(jade.mul(0.2)).toVar();
    const transmit = exp(u.extinction.mul(path.negate())).toVar();
    // Beer-Lambert, with suspended particles closing the view past the shallows: the floor reads
    // crystal clear where it is near and gives way to the deep colour where it is not. Without this
    // a bright sand floor 15 m down washes the whole sea pale.
    transmit.mulAssign(exp(max(path.sub(u.clearDepth), 0).mul(-0.085)));
    const background = mix(sceneRefracted, scatterColor.mul(0.7), missing);
    const body = background.mul(transmit).add(scatterColor.mul(vec3(1).sub(transmit))).toVar();

    // ── Backlit crest subsurface scattering ─────────────────────────────
    const waveHeight = v.surf.w.add(max(crest, 0).mul(0.55)).add(0.35).toVar();
    const crestMask = smoothstep(0.2, 2.2, waveHeight).toVar();
    const sssLobe = pow(saturate(dot(V, L.negate().add(N.mul(0.45)))), 4.0).toVar();
    // Faces tilted toward the viewer are thin: light from behind pours through them.
    const flatToSun = normalize(vec2(L.x, L.z).add(vec2(1e-4, 0)));
    const flatToEye = normalize(V.xz.add(vec2(0, 1e-4)));
    const backlit = pow(saturate(dot(flatToEye, flatToSun).negate()), 2.0);
    const thin = saturate(dot(N.xz, flatToEye).mul(3.2));
    const sssStrength = sssLobe.mul(crestMask).add(backlit.mul(thin).mul(crestMask.add(0.12)).mul(0.5));
    const sss = u.sssColor.mul(u.sssIntensity).mul(sssStrength)
      .mul(sunLight.mul(0.22).add(flashLight.mul(0.5))).toVar();
    // Under an overcast the crests still glow: thin water lit from all round, strongest on the
    // faces turned to the eye. This is what gives a dark storm sea its shape.
    const crestLift = smoothstep(0.35, 2.3, v.surf.w.add(crest.mul(0.6)).add(0.2));
    const faceOn = saturate(dot(N.xz, flatToEye).mul(2.8));
    sss.addAssign(jade.mul(crestLift.mul(faceOn.mul(0.8).add(0.2))).mul(0.95));

    // ── Fresnel and environment reflection ──────────────────────────────
    const grazing = pow(float(1).sub(NoV), 5.0).toVar();
    const fresnelSmooth = float(0.02).add(grazing.mul(0.98));
    // Rough water reflects less at grazing angles than a mirror would.
    const fresnel = fresnelSmooth.mul(float(1).sub(saturate(waterRoughness.mul(1.5)).mul(0.42))).toVar();
    const reflected = reflect(V.negate(), N).toVar();
    const hitSelf = saturate(reflected.y.negate().mul(5)).toVar();
    // Facets seen at grazing angles are the ones tipped toward the eye, so rough water reflects
    // sky well above the horizon: lift the lookup with roughness or the distance turns to milk.
    const lifted = normalize(vec3(
      reflected.x, abs(reflected.y).add(waterRoughness.mul(0.42)).add(0.012), reflected.z,
    )).toVar();
    const environment = env(lifted, waterRoughness.mul(0.82)).mul(u.envIntensity).toVar();
    environment.addAssign(flashLight.mul(lifted.y.mul(0.6).add(0.25)).mul(0.34));
    // A ray that dives back into the sea sees water, not sky.
    environment.assign(mix(environment, scatterColor.add(environment.mul(0.22)), hitSelf.mul(0.8)));

    const color = mix(body.add(sss), environment, fresnel).toVar();
    // The music-reactive course puts its zone material in place of that mix; foam, glint, whitewater and fog go on
    // top as everywhere else. (Called at the top level of the shader: it takes screen derivatives.)
    const trip = res.trip
      ? tripSurfaceNode(res.trip, {
        vTrip: v.trip, across: v.track.y, xz, footprint, N, V, L, NoV, environment, fresnel,
        refracted: body.add(sss), sunLight, wakeFoam: waveFoam.add(sweFoam), foam: res.foam, horizon: horizonSheet,
      })
      : null;
    if (trip) color.assign(trip.color);

    // ── Dual-lobe GGX sun glitter ───────────────────────────────────────
    const H = normalize(V.add(L)).toVar();
    const NoH = saturate(dot(N, H)).toVar();
    const NoL = saturate(dot(N, L)).toVar();
    const VoH = saturate(dot(V, H));
    const sunFresnel = float(0.02).add(pow(float(1).sub(VoH), 5.0).mul(0.98));
    const alphaTight = clamp(roughVar.mul(0.55).add(0.0052), 0.0052, 0.14).toVar();
    const alphaBroad = clamp(roughVar.mul(0.8).add(0.062), 0.062, 0.3).toVar();
    const facetA = texture(res.foam, xz.mul(0.173).add(vec2(time.mul(0.021), time.mul(0.013)))).y;
    const facetB = texture(res.foam, xz.mul(0.211).sub(vec2(time.mul(0.017), time.mul(-0.024)))).y;
    const sparkle = smoothstep(0.16, 0.55, facetA.mul(facetB)).mul(2.6)
      .mul(float(1).sub(smoothstep(80 * res.detailReach, 420 * res.detailReach, dist))).toVar();
    const lobeTight = ggx(NoH, alphaTight).mul(smithVisibility(NoV, NoL, alphaTight));
    const lobeBroad = ggx(NoH, alphaBroad).mul(smithVisibility(NoV, NoL, alphaBroad));
    const glintAmount = lobeTight.mul(sparkle.add(0.42)).add(lobeBroad.mul(0.5))
      .mul(sunFresnel).mul(NoL).mul(u.glintStrength);
    // Behind a storm deck the sun leaves only a weak, broken sheen.
    const glint = u.sunColor.mul(u.sunIntensity).mul(saturate(L.y.mul(12))).mul(min(glintAmount, 14.0))
      .mul(float(1).sub(u.stormness.mul(0.6)))
      .toVar();
    if (sunShade) glint.mulAssign(sunShade);

    // ── Whitewater ──────────────────────────────────────────────────────
    const dist0Along = max(dist0.sub(waterZ), 0).mul(rayScale);
    const sceneDrop = max(V.y.mul(dist0Along), 0).toVar(); // vertical water depth straight behind
    const behindGeometry = step01(dist0.lessThan(cameraFar.mul(0.9)));
    const froth = texture(res.foam, xz.sub(visualFlow.mul(phaseA.mul(period))).mul(0.31))
      .toVar();
    const frothB = texture(res.foam, xz.add(vec2(time.mul(0.11), time.mul(-0.07))).mul(0.74)).toVar();
    // At the foot of a chute the current dies within a few metres: the flow-mapped lookups stretch there into even bars across
    // the channel. With `boilingPools` the pool's white water is looked up on a plain slow drift instead, warped so that the
    // three-metre froth tile does not show itself repeating. (Before anything reads the froth.)
    const pool = u.boilingPools ? smoothstep(0.02, 0.22, aeration).toVar() : null;
    const drift = xz.add(vec2(time.mul(0.9), time.mul(-0.7)));
    const roll = u.boilingPools
      ? vec2(texture(res.foam, drift.div(21.7)).z.sub(0.5), texture(res.foam, vec2(drift.y, drift.x).div(17.3).add(0.61)).z.sub(0.5)).toVar()
      : null;
    if (pool) froth.assign(mix(froth, texture(res.foam, drift.mul(0.31).add(roll!.mul(1.5))), pool));
    const lap = sin(sceneDrop.mul(7.5).sub(time.mul(2.7)).add(froth.z.mul(5))).mul(0.5).add(0.5);
    // At grazing angles a wall far behind also has a small vertical drop, so the ray length to it
    // has to be short as well.
    const nearBy = float(1).sub(smoothstep(2.4, 9, dist0Along)).toVar();
    const shoreCore = smoothstep(1.2, 0.0, sceneDrop).mul(behindGeometry).mul(nearBy)
      .mul(float(1).sub(smoothstep(220, 520, dist))).toVar();
    const shoreEdge = smoothstep(0.34, 0.0, sceneDrop).mul(behindGeometry).mul(nearBy);
    const shorePattern = froth.x.mul(0.66).add(frothB.x.mul(0.34)).add(lap.mul(0.22));
    const shoreFoam = saturate(
      smoothstep(float(1.08).sub(shoreCore.mul(0.78)), float(1.34).sub(shoreCore.mul(0.7)), shorePattern)
        .mul(smoothstep(0.02, 0.3, shoreCore)).add(shoreEdge.mul(froth.x.add(0.35)).mul(0.65)),
    ).toVar();
    if (u.shorePatch > 0) {
      // surf that comes and goes along a shore, patch by patch: never one unbroken collar round everything standing in the water
      const clump = texture(res.foam, xz.div(23).add(vec2(time.mul(0.011), time.mul(-0.008)))).z.add(froth.z.sub(0.5).mul(0.3));
      shoreFoam.mulAssign(mix(float(1 - u.shorePatch), float(1), smoothstep(0.38, 0.64, clump)));
    }
    const wallLap = smoothstep(2.6, 0.2, v.medium.w).mul(0.34).mul(froth.z.add(0.35));

    // Big slow boils well up through a plunge pool, with fine froth torn across them.
    const upwell = texture(res.foam, xz.div(19).add(vec2(time.mul(-0.031), time.mul(0.047)))).z;
    const boilNoise = froth.z.add(frothB.z).mul(0.3).add(upwell.mul(0.4));
    const plunge = aeration.mul(smoothstep(0.28, 0.74, boilNoise.add(aeration.mul(0.3))));
    const coverage = saturate(
      whitecap.mul(u.windiness.mul(0.3).add(0.74))
        // Without the ripple simulation the analytic wake foam has to carry the whole wake.
        // A full pack lays a dozen wakes in one channel: kept low so it never turns into a white carpet.
        .add(waveFoam.mul(res.swe ? 0.5 : 0.85))
        .add(sweFoam.mul(0.6))
        .add(plunge.mul(1.25))
        .add(wallLap)
        .add(galeFoam.mul(1.15))
        .mul(u.foamAmount),
    ).toVar();
    // Lacy structure: coverage opens up a network of veins that fills in as it grows. Even at
    // full coverage some holes remain, or churned water reads as snow.
    // A metre or so of warp keeps the vein network from repeating as a regular net, and a soft
    // mid-scale noise gathers it into clots and holes.
    const warpA = texture(res.foam, xz.div(13.7)).z.sub(0.5);
    const warpB = texture(res.foam, vec2(xz.y, xz.x.negate()).div(11.3).add(0.27)).z.sub(0.5);
    const warp = vec2(warpA, warpB).mul(0.2);
    const clots = texture(res.foam, xz.add(vec2(time.mul(0.23), time.mul(-0.19))).div(25)).z;
    coverage.assign(saturate(coverage.mul(
      mix(clots.mul(1.15).add(0.42), float(1), smoothstep(0.7, 1, coverage)),
    )));
    if (u.streaked) {
      // drawn out along the current: long ragged lanes of foam with clear dark water between them
      const run = texture(res.foam, vec2(across.div(6.4).add(warpA.mul(0.55)), along.sub(time.mul(2.2)).div(41))).z;
      coverage.assign(saturate(coverage.mul(mix(float(1), smoothstep(0.34, 0.66, run).mul(1.5), u.foamStreaks))));
    }
    const laceUvA = xz.sub(visualFlow.mul(phaseA.mul(period))).div(8.6).add(warp);
    const laceUvB = xz.sub(visualFlow.mul(phaseB.mul(period))).div(8.6).add(0.43).add(warp);
    const laceA = texture(res.foam, laceUvA).toVar();
    const laceB = texture(res.foam, laceUvB).toVar();
    const lace = mix(laceB, laceA, weightA).toVar();
    if (pool) lace.assign(mix(lace, texture(res.foam, drift.div(8.6).add(roll!.mul(0.35))), pool));
    const pattern = lace.x.mul(0.48).add(froth.x.mul(0.32)).add(frothB.y.mul(0.14)).add(lace.z.mul(0.22))
      .toVar();
    const laceFoam = smoothstep(
      float(1.05).sub(coverage.mul(0.9)), float(1.4).sub(coverage.mul(0.84)), pattern,
    ).mul(smoothstep(0.015, 0.16, coverage)).toVar();
    // Far off, the mipmapped veins average out below the threshold and whitecaps would vanish.
    // What a distant patch looks like is simply how much of it is white.
    laceFoam.assign(mix(laceFoam, smoothstep(0.12, 0.95, coverage).mul(0.72), smoothstep(45, 190, dist)));
    // A soft milky veil of entrained air under and around the crisp foam.
    const aerated = saturate(coverage.mul(1.2).sub(0.14)).mul(0.36).toVar();
    // Freshly churned water closes into a creamy mass rather than staying a lattice.
    const cream = smoothstep(0.74, 1.0, coverage).mul(smoothstep(0.3, 0.75, froth.z.add(lace.x.mul(0.3))));
    const foamMask = saturate(
      max(laceFoam, shoreFoam).add(coverage.mul(coverage).mul(0.14)).add(cream.mul(0.55)),
    ).mul(0.96).toVar();

    // Spume lines are thin and torn: laid over the water directly, broken up by the vein network.
    foamMask.assign(saturate(foamMask.add(
      windStreaks.mul(smoothstep(0.12, 0.7, lace.x.add(frothB.x.mul(0.35)))).mul(0.55),
    )));

    // Sunlit relief: compare the foam height here with a step toward the sun.
    const sunStep = normalize(vec2(L.x, L.z).add(vec2(1e-4, 0))).mul(0.022);
    const towardSun = texture(res.foam, xz.sub(visualFlow.mul(phaseA.mul(period))).mul(0.31).add(sunStep));
    let relief: Node = clamp(froth.x.sub(towardSun.x).mul(1.25), -0.4, 0.5)
      .mul(float(1).sub(smoothstep(25, 110, dist)));
    // (the step toward the sun is looked up on the current: no relief where the pool's froth is not)
    if (pool) relief = relief.mul(float(1).sub(pool));
    const bubbleShade = frothB.y.mul(0.2).add(lace.z.mul(0.16)).add(pattern.mul(0.26)).add(0.6)
      .add(relief.mul(0.55)).toVar();
    const foamNormal = normalize(N.add(vec3(0, 1.2, 0)));
    // Foam is a white scatterer: it keeps only part of the sky's blue cast.
    // (More neutral still in a storm, where the spray scatters light from the whole cloud deck.)
    const foamSky = mix(skyLight, vec3(skyLuma), u.stormness.mul(0.33).add(0.45));
    const foamLit = u.foamColor.mul(
      sunLight.mul(saturate(dot(foamNormal, L)).mul(0.25).add(0.07))
        .add(foamSky.mul(0.66))
        .add(flashLight.mul(0.34)),
    ).mul(bubbleShade).mul(u.foamBrightness).add(sss.mul(0.4)).toVar();
    if (trip) foamLit.mulAssign(trip.foamTint);
    const veilColor = u.shallow.mul(irradiance).mul(0.72).add(foamLit.mul(0.22));
    color.assign(mix(color, veilColor, aerated.mul(float(1).sub(foamMask))));
    color.addAssign(glint.mul(float(1).sub(foamMask)));
    color.assign(mix(color, foamLit, foamMask));

    // Waterfall override above a slope factor of 0.35. At the lip the water is still a glassy
    // green tongue; it breaks into white as it steepens and picks up speed.
    const onset = smoothstep(0.42, 0.92, v.track.z.add(wander.mul(0.22))).toVar();
    const tumble = streak.mul(0.74).add(clump.sub(0.5).mul(0.5)).add(shred.sub(0.3).mul(0.26))
      .add(aeration.mul(0.2)).add(onset.sub(0.62).mul(0.3)).add(0.1);
    const ribbonsWhite = smoothstep(0.47, 0.72, tumble).mul(onset.mul(0.72).add(0.28)).toVar();
    // A course option: the cascade parts into broad tongues, wide enough to hold their shape at any distance, with green water
    // pouring clear between them, and heaps of foam riding down each tongue, lit above and shaded under.
    let heapLight: Node | null = null;
    let fallRib: Node | null = null;
    if (u.fallTongues > 0) {
      // about nine metres from one tongue to the next, no two alike: the spacing is bent by two broad noises
      const bendA = texture(res.foam, vec2(fallU.div(29).add(0.13), fallV.sub(time.mul(speed.mul(0.12))).div(83))).z.sub(0.5);
      const bendB = texture(res.foam, vec2(fallU.div(11.7).add(0.57), fallV.sub(time.mul(speed.mul(0.24))).div(41))).z.sub(0.5);
      const lane = sin(fallU.mul(0.69).add(bendA.mul(9)).add(sin(fallU.mul(0.27).add(1.9)).mul(1.7))).add(bendB.mul(2.6)).add(shred.sub(0.35).mul(0.7));
      const tongue = smoothstep(-0.34, 0.3, lane).toVar();
      fallRib = tongue.oneMinus().mul(u.fallTongues);
      const heapUv = vec2(fallU.div(7.3).add(0.29), fallV.sub(time.mul(speed.mul(0.66))).div(10.5));
      const heap = texture(res.foam, heapUv).z.add(shred.sub(0.35).mul(0.3)).toVar();
      const under = texture(res.foam, heapUv.sub(vec2(0, 0.075))).z;
      const mound = smoothstep(0.5, 0.74, heap).toVar();
      ribbonsWhite.mulAssign(mix(float(1 - u.fallTongues * 0.92), float(1), tongue));
      ribbonsWhite.assign(saturate(ribbonsWhite.add(mound.mul(tongue).mul(onset).mul(u.fallTongues * 0.62))));
      heapLight = clamp(heap.sub(under).mul(3.2), -0.42, 0.4).add(mound.mul(0.2)).sub(0.1).mul(u.fallTongues);
    }
    // Lit through from behind, the unbroken water is brighter and clearer than the sea around it.
    const glass = u.shallow.mul(irradiance).mul(0.7).add(jade.mul(0.7))
      .add(u.sssColor.mul(sunLight).mul(0.05));
    const plainBody = mix(glass, u.shallow.mul(irradiance).mul(0.5).add(scatterColor.mul(0.4)), onset);
    // (between the tongues the water stays a clear lit green all the way down)
    const fallBody = fallRib ? mix(plainBody, glass.mul(shred.mul(0.5).add(0.68)), fallRib) : plainBody;
    // Thick white is lumpy: clumps stand proud and bright, the hollows between them go blue-grey.
    const plainLumps = clump.mul(0.62).add(shred.mul(0.25)).add(0.55);
    const lumps = heapLight ? plainLumps.add(heapLight) : plainLumps;
    const plainWhite = u.foamColor.mul(sunLight.mul(0.27).add(foamSky.mul(0.92)).add(flashLight.mul(0.4)))
      .mul(u.foamBrightness.mul(u.foamBrightness.mul(0.35).add(0.65))).mul(lumps);
    const fallWhite = trip ? plainWhite.mul(trip.foamTint) : plainWhite;
    const fallColor = mix(fallBody, fallWhite, saturate(ribbonsWhite.mul(0.9).add(sb.mul(onset).mul(0.12 * (1 - u.fallTongues)))))
      .add(environment.mul(fresnel).mul(0.4))
      .add(glint.mul(0.3));
    color.assign(mix(color, fallColor, chute.mul(0.94)));
    const white = saturate(foamMask.add(chute.mul(ribbonsWhite.mul(0.8).add(0.2 * (1 - u.fallTongues))))).toVar();

    // Lightning briefly lifts everything, foam most.
    color.addAssign(flashLight.mul(white.mul(0.09).add(0.006)));

    // Seen from below (a camera that dips under a crest, or under a raised channel with nothing
    // beneath it) the surface is a dim ceiling of water, not a mirror of the sky.
    const above = select(frontFacing, float(1), float(0)).toVar();
    color.assign(mix(scatterColor.mul(0.75).add(u.sssColor.mul(skyLuma).mul(0.07)), color, above));

    // ── Atmosphere ──────────────────────────────────────────────────────
    const distanceFog = smoothstep(u.fogNear, u.fogFar, dist).mul(0.93);
    const lowness = exp(max(world.y.sub(u.seaLevel), 0).mul(-0.04));
    const heightFog = float(1).sub(exp(max(dist.sub(u.fogNear.mul(0.35)), 0).mul(u.fogHeightDensity).mul(lowness).mul(-0.35)));
    const fogAmount = float(1).sub(float(1).sub(distanceFog).mul(float(1).sub(heightFog.mul(0.7)))).mul(u.ownFog)
      .toVar();
    const sunHaze = pow(saturate(dot(V.negate(), L)), 6.0).mul(saturate(L.y.mul(6)));
    const fogTint = u.fogColor.add(u.sunColor.mul(sunHaze).mul(u.sunIntensity).mul(0.07))
      .add(flashLight.mul(0.12));
    color.assign(mix(color, fogTint, fogAmount));
    // The last kilometres dissolve into the sky's own horizon so no edge shows.
    const horizonBlend = smoothstep(3200, 7600, dist).mul(u.ownFog);
    const horizonSky = env(normalize(vec3(V.x.negate(), 0.03, V.z.negate())), float(0.25)).mul(u.envIntensity);
    color.assign(mix(color, horizonSky, horizonBlend));

    // ── MRT channels ────────────────────────────────────────────────────
    const ssrNormal = normalize(vec3(
      macroSlope.x.add(detailSlope.x.mul(0.3)).negate(), 1, macroSlope.y.add(detailSlope.y.mul(0.3)).negate(),
    ));
    normalOut.assign(normalize(cameraViewMatrix.mul(vec4(ssrNormal, 0)).xyz));
    // Screen-space reflections only pay off on nearby water. Further out a half-resolution march
    // over grazing facets turns into blocky speckle, so both inputs retire it with distance.
    const ssrReach = float(1).sub(smoothstep(70, 190, dist)).toVar();
    const reflectivity = fresnel.mul(float(1).sub(white)).mul(float(1).sub(fogAmount))
      .mul(u.ssrWeight).mul(ssrReach).mul(above);
    metalness.assign(saturate(reflectivity));
    roughness.assign(mix(max(waterRoughness.mul(0.6), float(1).sub(ssrReach).mul(0.5)), float(0.92), white));
    const glitter = glint.mul(float(1).sub(white)).mul(u.emissiveGlint).mul(float(1).sub(fogAmount)).mul(above);
    // The trip gain (governed glow and pulse) scales the whole emissive value, the glint included, exactly once.
    emissive.assign(trip
      ? glitter.add(trip.emissive.mul(float(1).sub(white)).mul(float(1).sub(fogAmount)).mul(above)).mul(trip.gain)
      : glitter);

    const debug = u.debugView;
    color.assign(select(debug.equal(int(1)), vec3(coverage, foamMask, aerated), color));
    color.assign(select(debug.equal(int(2)), vec3(fresnel), color));
    color.assign(select(debug.equal(int(3)), body, color));
    color.assign(select(debug.equal(int(4)), environment, color));
    color.assign(select(debug.equal(int(5)), N.mul(0.5).add(0.5), color));
    color.assign(select(debug.equal(int(6)), sceneRefracted, color));
    color.assign(select(debug.equal(int(7)), sss, color));
    color.assign(select(debug.equal(int(8)), vec3(fogAmount, horizonBlend, missing), color));
    // Which sheet drew this pixel: ribbons red, horizon green.
    color.assign(select(debug.equal(int(9)), horizonSheet ? vec3(0, 0.6, 0) : vec3(0.6, 0, 0), color));

    return vec4(max(color, vec3(0)), 1);
  })();
}

function step01(condition: Node): Node {
  return select(condition, float(1), float(0));
}

class WaterNodeMaterial extends THREE.NodeMaterial {
  static override get type(): string {
    return 'StormwakeWaterMaterial';
  }
}

function baseMaterial(name: string): THREE.NodeMaterial {
  const material = new WaterNodeMaterial();
  material.name = name;
  material.lights = false;
  // Drawn in the transparent queue (so the opaque scene can be refracted) but written solid.
  material.transparent = true;
  material.blending = THREE.NoBlending;
  material.depthWrite = true;
  material.depthTest = true;
  material.side = THREE.DoubleSide;
  material.fog = true; // a scene fog node, if the pipeline sets one, applies; see ownFog
  material.forceSinglePass = true;
  return material;
}

export function createRibbonMaterial(res: WaterShaderResources): THREE.NodeMaterial {
  const material = baseMaterial('water.ribbon');
  const v = varyings(res);
  const normalOut = property('vec3', 'waterNormalView');
  const m = material as unknown as Record<string, Node>;
  m.positionNode = ribbonPosition(res, v);
  m.colorNode = createFragment(res, v, normalOut, false);
  m.normalNode = normalOut;
  return material;
}

export function createHorizonMaterial(
  res: WaterShaderResources,
): { material: THREE.NodeMaterial; uniforms: HorizonUniforms } {
  const material = baseMaterial('water.horizon');
  const v = varyings(res);
  const normalOut = property('vec3', 'waterNormalView');
  const uniforms: HorizonUniforms = { anchor: uniform(new THREE.Vector2()) };
  const m = material as unknown as Record<string, Node>;
  m.positionNode = horizonPosition(res, v, uniforms);
  // Under a sea-level ribbon the sheet is only discarded where its coarse far triangles failed to
  // get down to the floor and would poke through the channel. Where it did get down, and under
  // anything that has started to climb, it stays.
  const maskUv = positionWorld.xz.sub(vec2(res.mask.originX, res.mask.originZ)).div(res.mask.extent);
  const texel = texture(res.coverage, maskUv);
  const floorLevel = texel.w.sub(sheetFloorDepth(res, texel.y).mul(0.7));
  m.maskNode = texel.z.greaterThan(-RIM_OVERLAP)
    .or(texel.w.sub(res.u.seaLevel).greaterThan(0.35))
    .or(positionWorld.y.lessThan(floorLevel));
  m.colorNode = createFragment(res, v, normalOut, true);
  m.normalNode = normalOut;
  return { material, uniforms };
}

