/**
 * Sun shadows on the water (HIGH QUALITY knobs 'waterShadow' and, for the resolver below, 'waterLod').
 *
 * The water samples the three sun shadow cascades itself. It must NOT call CSMShadowNode from its colorNode:
 * ShadowNode applies normalBias through normalWorld, which comes from the cached normalView, and the water
 * assigns its normal late, so the normal written for SSR could be corrupted.
 *
 *  - Matrix: three updates shadow.matrix during THIS frame's shadow pass (drawn with the opaque, lit scene,
 *    before the water). Copying it in update() would lag a frame and shadows would swim, so each uniform
 *    holds the live Matrix4 object and uploads whatever it contains when the water is drawn.
 *  - Textures: each slot starts on its own placeholder depth texture. (Three merges texture uniforms that hold
 *    the same texture at compile time, so the placeholders must not be shared.)
 *  - WGSL: the taps use textureSampleCompareLevel, which needs no derivatives and so is legal inside a branch
 *    in every browser. WebGPU only: WebGL2 water is always LOW and must never build this.
 */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { extremeKnob, type QualityName } from '../core/quality';
import type { Node } from './tsl';

export const WATER_SHADOW_SLOTS = 3;
/** Share of direct sun removed from the water in full shadow: sunLight and glint use mix(1, visibility, this). */
export const WATER_SHADOW_STRENGTH = 0.85;
/** The surface point is tested this far above itself, m, so geometry lying at the waterline does not speckle. */
export const WATER_SHADOW_LIFT = 0.12;
/** Shadow-map depth units (the sun's shadow camera spans about 1.5 km), pushed toward the light. */
export const WATER_SHADOW_BIAS = 0.00008;
/** Width of the fade at the outer edge of the last cascade, in shadow-map uv. */
export const WATER_SHADOW_EDGE_FADE = 0.08;

/** K6: water LOD 0, 1 and 2 distance limits, m. */
export const EXTREME_WATER_LOD_DISTANCES: readonly [number, number, number] = [170, 380, 900];
/** K6: how much farther the water's fine detail (small waves, ripples, sun sparkle) reaches before it fades. */
export const EXTREME_WATER_DETAIL_REACH = 1.6;

/**
 * Resolver for WaterSystem: whether the water material is built with sun shadows. Never under a storm sky: that sun
 * sits on the horizon, so a gorge wall shades the whole channel and the low sheen that gives the dark water its
 * shape goes out, leaving HIGH QUALITY flatter than HIGH.
 */
export function waterSunShadowEnabled(quality: QualityName, isWebGPU: boolean, storm = false): boolean {
  return isWebGPU && !storm && extremeKnob(quality, 'waterShadow');
}

/** Resolver for WaterSystem: multiplies the shader's detail fade distances. 1 builds the shipped shader. */
export function waterDetailReach(quality: QualityName, isWebGPU: boolean): number {
  return isWebGPU && extremeKnob(quality, 'waterLod') ? EXTREME_WATER_DETAIL_REACH : 1;
}

/** Resolver for WaterSystem: `base` (the preset's own row) unless knob 'waterLod' applies. */
export function waterLodDistances(
  quality: QualityName, isWebGPU: boolean, base: readonly [number, number, number],
): readonly [number, number, number] {
  return isWebGPU && extremeKnob(quality, 'waterLod') ? EXTREME_WATER_LOD_DISTANCES : base;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = TSL as unknown as Record<string, any>;
const {
  Fn, If, float, vec2, vec3, vec4, min, max, mix, smoothstep, uniform, texture, wgslFn, samplerComparison,
  interleavedGradientNoise, screenCoordinate,
} = T;

/** Four hardware-filtered comparison taps on a rotated Vogel disk. */
const PCF_WGSL = /* wgsl */ `
fn stormwakeWaterShadowPcf( shadowDepth: texture_depth_2d, shadowCompare: sampler_comparison, centre: vec2f, depthRef: f32, radius: vec2f, phi: f32 ) -> f32 {
	var sum: f32 = 0.0;
	for ( var i: i32 = 0; i < 4; i = i + 1 ) {
		let k: f32 = f32( i );
		let angle: f32 = k * 2.399963229728653 + phi;
		let offset: vec2f = vec2f( cos( angle ), sin( angle ) ) * sqrt( ( k + 0.5 ) * 0.25 ) * radius;
		sum = sum + textureSampleCompareLevel( shadowDepth, shadowCompare, centre + offset, depthRef );
	}
	return sum * 0.25;
}
`;
const pcf = wgslFn(PCF_WGSL);

export interface WaterShadowSlot {
  /** Comparison texture node: the cascade's depth map, or the placeholder. */
  readonly map: Node;
  readonly placeholder: THREE.DepthTexture;
  /** mat4 uniform. Its value IS the cascade's live shadow.matrix while enabled. */
  readonly matrix: Node;
  /** vec2 uniform: PCF filter radius in uv. */
  readonly radius: Node;
  /** float uniform, 0 or 1. */
  readonly enabled: Node;
}

export class WaterSunShadow {
  readonly slots: readonly WaterShadowSlot[];
  private readonly reversedDepth: boolean;
  private readonly idle = new THREE.Matrix4();
  private readonly watched: (THREE.RenderTarget | null)[] = [];
  /** Maps seen disposed. A rig rebuild frees them; the old shadow objects still point at them. */
  private readonly dead = new WeakSet<THREE.RenderTarget>();
  private on = false;
  private disposed = false;

  /** Three frees a cascade map between frames: let go of it before the water is next drawn. */
  private readonly onMapDisposed = (event: { target: unknown }): void => {
    this.dead.add(event.target as THREE.RenderTarget);
    this.release();
  };

  constructor(options: { reversedDepth?: boolean } = {}) {
    this.reversedDepth = options.reversedDepth === true;
    this.slots = Array.from({ length: WATER_SHADOW_SLOTS }, (_, i) => {
      const placeholder = new THREE.DepthTexture(1, 1);
      placeholder.name = `water.sunShadow.placeholder${i}`;
      placeholder.compareFunction = this.reversedDepth ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
      placeholder.magFilter = THREE.LinearFilter;
      placeholder.minFilter = THREE.LinearFilter;
      this.watched.push(null);
      return {
        // an explicit uv node stops three asking the water geometry for a 'uv' attribute
        map: texture(placeholder, vec2(0, 0)),
        placeholder,
        matrix: uniform(this.idle),
        radius: uniform(new THREE.Vector2()),
        enabled: uniform(0),
      };
    });
  }

  /** True while the water is reading real shadow maps. */
  get active(): boolean {
    return this.on;
  }

  /**
   * Call once per frame, before rendering, with the sun's cascade shadows, nearest first. Until all of them
   * have a map (or when the list is empty) the water is fully lit. Allocates nothing once bound.
   */
  update(shadows: readonly THREE.DirectionalLightShadow[]): boolean {
    if (this.disposed) return false;
    for (let i = 0; i < WATER_SHADOW_SLOTS; i++) {
      const map = shadows[i]?.map as THREE.RenderTarget | null | undefined;
      if (!map || !map.depthTexture || this.dead.has(map)) {
        this.release();
        return false;
      }
    }
    for (let i = 0; i < WATER_SHADOW_SLOTS; i++) {
      const slot = this.slots[i]!;
      const shadow = shadows[i]!;
      const map = shadow.map as unknown as THREE.RenderTarget;
      this.watch(i, map);
      slot.map.value = map.depthTexture;
      slot.matrix.value = shadow.matrix; // the live object, never a copy
      const texels = Math.max(1, shadow.radius);
      (slot.radius.value as THREE.Vector2).set(texels / shadow.mapSize.width, texels / shadow.mapSize.height);
      slot.enabled.value = 1;
    }
    this.on = true;
    return true;
  }

  /** Back to the placeholders: fully lit, holding no reference to any shadow map. */
  release(): void {
    for (let i = 0; i < WATER_SHADOW_SLOTS; i++) {
      const slot = this.slots[i]!;
      this.watch(i, null);
      slot.map.value = slot.placeholder;
      slot.matrix.value = this.idle;
      slot.enabled.value = 0;
    }
    this.on = false;
  }

  private watch(index: number, map: THREE.RenderTarget | null): void {
    const previous = this.watched[index]!;
    if (previous === map) return;
    previous?.removeEventListener('dispose', this.onMapDisposed);
    map?.addEventListener('dispose', this.onMapDisposed);
    this.watched[index] = map;
  }

  /**
   * TSL, fragment stage: 0 = shadowed, 1 = lit. The first (sharpest) cascade that holds the point decides;
   * the last one fades out at its edge. Matches ShadowNode.setupShadowCoord: divide by w, flip y, bias z.
   */
  visibility(worldPosition: Node): Node {
    const bias = this.reversedDepth ? WATER_SHADOW_BIAS : -WATER_SHADOW_BIAS;
    return Fn(() => {
      const point = vec4(worldPosition.add(vec3(0, WATER_SHADOW_LIFT, 0)), 1).toVar();
      const phi = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2).toVar();
      const result = float(1).toVar();
      const open = float(1).toVar(); // 1 until a cascade has claimed the point
      this.slots.forEach((slot, i) => {
        const clip = slot.matrix.mul(point).toVar();
        const coord = clip.xyz.div(clip.w).toVar();
        const uv = vec2(coord.x, coord.y.oneMinus()).toVar();
        const edge = min(min(uv.x, uv.x.oneMinus()), min(uv.y, uv.y.oneMinus())).toVar();
        const margin = max(slot.radius.x, slot.radius.y).toVar(); // keeps every tap on the map
        const holds = open.greaterThan(0.5)
          .and(slot.enabled.greaterThan(0.5))
          .and(edge.greaterThan(margin))
          .and(coord.z.greaterThanEqual(0))
          .and(coord.z.lessThanEqual(1));
        If(holds, () => {
          const lit = pcf({
            shadowDepth: slot.map,
            shadowCompare: samplerComparison(slot.map),
            centre: uv,
            depthRef: coord.z.add(bias),
            radius: slot.radius,
            phi,
          });
          result.assign(i === WATER_SHADOW_SLOTS - 1
            ? mix(float(1), lit, smoothstep(margin, margin.add(WATER_SHADOW_EDGE_FADE), edge))
            : lit);
          open.assign(0);
        });
      });
      return result;
    })();
  }

  /** TSL: the factor for the water's direct sunlight and glint. */
  sunFactor(worldPosition: Node): Node {
    return mix(float(1), this.visibility(worldPosition), WATER_SHADOW_STRENGTH);
  }

  dispose(): void {
    if (this.disposed) return;
    this.release();
    this.disposed = true;
    for (const slot of this.slots) slot.placeholder.dispose();
  }
}
