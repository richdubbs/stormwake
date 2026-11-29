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
  /**
   * ADDED. How see-through the sheet is between its streaks, 0..1 (default 0.7): 0 = the old dense sheet, 1 = nearly clear
   * glass with bright streaks and foam on top. Curtains you drive through should stay >= 0.6; solid dam falls use ~0.2.
   */
  sheer?: number;
  /**
   * ADDED. Strand look for pipe streams / drips: round cross-section, pulsing flow, bright flared lip. Default: automatic
   * for sheets narrower than 1.4 m.
   */
  thin?: boolean;
  /** ADDED. Distance in metres (from the camera) at which the near-camera fade is complete (default 7; fully clear below 35 % of it). */
  nearFade?: number;
}

/** One banner for `clothBatch`: hangs from its top-edge centre, width along local +X, wind toward local +X. */
export interface ClothPlacement {
  x: number; y: number; z: number;
  /** Rotation about +Y (positive turns LEFT). */
  yaw: number;
  width: number;
  height: number;
  colorA: string;
  colorB: string;
  stripes?: number;
  flutter?: number;
  /** Flutter phase offset (default: derived from the position). */
  phase?: number;
}

export interface RainbowArcOptions {
  /** Radius of the arc centre line (m). */
  radius: number;
  /** Band thickness (m). */
  thickness: number;
  /** Arc angle in radians (default PI = upright half circle in the XY plane, facing +Z). */
  arc?: number;
  intensity?: number;
}

/** ADDITIVE (tracks/budget): how to merge meshes that use one of the fx library's materials (see FxLibrary.mergeInfo). */
export interface FxMergeInfo {
  /** Family name: waterfall, beam, flame, mist, rainbow, cloth or pulse. */
  kind: string;
  /** Material the merged mesh uses (a palette variant shared by the whole family; the same material for cloth). */
  variant: THREE.Material;
  /** Constant per-vertex attributes the merged geometry must carry: name -> values (the item size is values.length). */
  attributes: Record<string, number[]>;
  /** The variant reads `aLocal` (the mesh's object-space position) / `aOrigin` (the object's world origin) per vertex. */
  local: boolean;
  origin: boolean;
  /** Only valid for meshes whose world matrix is the identity (geometry baked in world space, like cloth batches). */
  identityOnly: boolean;
}

export interface FxLibrary {
  /**
   * Animated falling-water sheet. Local frame: width along X, the top edge at y = 0 falling to
   * y = -height, facing +Z (front face toward +Z; double sided). Cheap: all sheets share materials.
   */
  waterfall(o: WaterfallOptions): THREE.Mesh;
  /** Soft additive light-shaft cone: radius `radiusBottom` at y = 0 narrowing/widening to `radiusTop` at y = height. */
  beam(o: { radiusBottom: number; radiusTop: number; height: number; color: string; intensity: number; flicker?: number; nearFade?: number }): THREE.Mesh;
  /** Animated flame/fire cluster (crossed cards, additive). Origin at the base. */
  flame(o: { height: number; width: number; color?: string; intensity?: number; nearFade?: number }): THREE.Object3D;
  /** Fluttering flag / banner cloth: width along X, hangs down from y = 0 to -height, wind blows toward +X. */
  cloth(o: { width: number; height: number; colorA: string; colorB: string; stripes?: number; flutter?: number }): THREE.Mesh;
  /** Soft rolling mist column (billboard-free, additive-ish). */
  mist(o: { radius: number; height: number; density?: number; tint?: string; nearFade?: number }): THREE.Mesh;
  /** Emissive strip that pulses/chases along its UV.x (amber warning strips, cyan turbine lights). */
  pulseStrip(color: string, speed: number, intensity: number): THREE.Material;
  /**
   * Rainbow arc (spray halo) material for a THREE.TorusGeometry half-torus (uv.x along the arc, uv.y = tube angle:
   * red on the outer edge, violet on the inner); additive, view dependent, FrontSide.
   */
  rainbow(intensity?: number): THREE.Material;
  /**
   * ADDED by the fx implementation. Merge many banners into ONE mesh (one draw call, shared cloth material);
   * each placement bakes its world transform, colours, stripes and flutter phase into vertex attributes.
   * Add the returned mesh directly to the scene root (identity transform).
   */
  clothBatch(list: readonly ClothPlacement[]): THREE.Mesh;
  /** ADDED. Upright flattened half-torus band (XY plane, visible from both sides) with the rainbow material. */
  rainbowArc(o: RainbowArcOptions): THREE.Mesh;
  /** ADDED. The shared time uniform in seconds (wrapped at 7200) for custom TSL materials that must sync with fx. */
  readonly time: { value: number };
  /**
   * ADDITIVE (tracks/budget). For a material this library made for waterfall / beam / flame / mist / rainbowArc / cloth meshes: the
   * palette variant plus the per-vertex data a merged mesh needs; null for any other material. Normal materials are unchanged.
   */
  mergeInfo?(material: THREE.Material): FxMergeInfo | null;
  /** ADDITIVE (tracks/budget). The pulse strip shader reading colour / speed / intensity per vertex (`color`, `aPulse`). */
  pulsePalette?(): THREE.Material;
  /** Called once per frame before render. */
  update(time: number, camera: THREE.Camera): void;
  dispose(): void;
}

/** Factory: implemented in fxImpl.ts by the fx agent. */
export type CreateFxLibrary = (q: QualityScale) => FxLibrary;
