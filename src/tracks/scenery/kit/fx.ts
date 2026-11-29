/**
 * Shared special-effect materials/meshes for scenery (TSL node materials, no external textures).
 * Everything is driven by ONE shared time uniform advanced by `update`, so a hundred waterfalls or
 * flames cost no per-object CPU work. Sector modules call these factories at build time.
 *
 * IMPLEMENTATION OWNER: the "dynamic props + fx" agent (createFxLibrary below). The interface is the
 * contract; implementations may add members but must not rename or remove these.
 */
import type * as THREE from 'three/webgpu';
import type { QualityScale } from './types';

export interface WaterfallOptions {
  width: number;
  height: number;
  /** Number of terraced steps (1 = a single sheet; 3-5 for the stepped Solaris plunge). */
  steps?: number;
  /** Visual fall speed multiplier (default 1). */
  flow?: number;
  /** White-water amount 0..1 (default 0.55). */
  foam?: number;
  /** Water colour. Default turquoise-white. */
  tint?: string;
  opacity?: number;
  /** Lean: horizontal metres the sheet bows outward at the bottom (default 0 = vertical). */
  bow?: number;
}

export interface FxLibrary {
  /**
   * Animated falling-water sheet. Local frame: width along X, the top edge at y = 0 falling to
   * y = -height, facing +Z (front face toward +Z; double sided). Cheap: all sheets share materials.
   */
  waterfall(o: WaterfallOptions): THREE.Mesh;
  /** Soft additive light-shaft cone: radius `radiusBottom` at y = 0 narrowing/widening to `radiusTop` at y = height. */
  beam(o: { radiusBottom: number; radiusTop: number; height: number; color: string; intensity: number; flicker?: number }): THREE.Mesh;
  /** Animated flame/fire cluster (crossed cards, additive). Origin at the base. */
  flame(o: { height: number; width: number; color?: string; intensity?: number }): THREE.Object3D;
  /** Fluttering flag / banner cloth: width along X, hangs down from y = 0 to -height, wind blows toward +X. */
  cloth(o: { width: number; height: number; colorA: string; colorB: string; stripes?: number; flutter?: number }): THREE.Mesh;
  /** Soft rolling mist column (billboard-free, additive-ish). */
  mist(o: { radius: number; height: number; density?: number; tint?: string }): THREE.Mesh;
  /** Emissive strip that pulses/chases along its UV.x (amber warning strips, cyan turbine lights). */
  pulseStrip(color: string, speed: number, intensity: number): THREE.Material;
  /** Rainbow arc (spray halo) material for a half-torus/cylindrical shell; alpha-blended, view dependent. */
  rainbow(intensity?: number): THREE.Material;
  /** Called once per frame before render. */
  update(time: number, camera: THREE.Camera): void;
  dispose(): void;
}

/** Factory: implemented in fxImpl.ts by the fx agent. */
export type CreateFxLibrary = (q: QualityScale) => FxLibrary;
