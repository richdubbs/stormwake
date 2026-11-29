/**
 * SceneKit: routes every static prop into a GeoBuilder keyed by (material, spatial chunk) and, on
 * `flush`, turns each non-empty bucket into ONE Mesh. Chunking keeps frustum culling effective on a
 * 4+ km course while the draw-call count stays at (materials used per visible chunk).
 *
 * Materials come from the MaterialLibrary only:
 *   kit.surface('marble', x, z)   -> props (PBR, uv'd)
 *   kit.terrain('limestone', x, z)-> merged terrain-like geometry; set builder.waterY (aWaterY)!
 *   kit.emissive('#ff9b26', 3, x, z)
 *   kit.custom(myNodeMaterial, x, z) for your own TSL materials (the kit never disposes them).
 * (x, z) is the world position of whatever you are about to add; it only selects the chunk, so a long
 * object may extend past its chunk (its bounding sphere is computed from the merged geometry).
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind, MaterialLibrary } from '../../../core/contracts';
import { GeoBuilder } from './GeoBuilder';

export interface KitStats {
  meshes: number;
  triangles: number;
  vertices: number;
}

interface Bucket {
  builder: GeoBuilder;
  material: THREE.Material;
  terrain: boolean;
  cx: number;
  cz: number;
  castShadow: boolean;
}

export interface KitOptions {
  /** Chunk edge in metres (default 400). */
  chunk?: number;
  /** Cast shadows from static meshes (default true; false on 'low'). */
  castShadow?: boolean;
}

export class SceneKit {
  readonly chunk: number;
  private readonly castShadow: boolean;
  private readonly buckets = new Map<string, Bucket>();
  private readonly built: THREE.Mesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(readonly materials: MaterialLibrary, opts: KitOptions = {}) {
    this.chunk = opts.chunk ?? 400;
    this.castShadow = opts.castShadow ?? true;
  }

  private get(key: string, x: number, z: number, material: () => THREE.Material, terrain: boolean, cast: boolean): GeoBuilder {
    const cx = Math.floor(x / this.chunk);
    const cz = Math.floor(z / this.chunk);
    const full = `${key}|${cx}|${cz}`;
    let b = this.buckets.get(full);
    if (!b) {
      b = { builder: new GeoBuilder(), material: material(), terrain, cx, cz, castShadow: cast };
      this.buckets.set(full, b);
    }
    return b.builder;
  }

  /** PBR prop material. Set `castShadow` false for tiny/thin things that should not enter the shadow pass. */
  surface(kind: MaterialKind, x: number, z: number, castShadow = true): GeoBuilder {
    return this.get(`s:${kind}:${castShadow ? 1 : 0}`, x, z, () => this.materials.surface(kind), false, castShadow);
  }

  /**
   * Triplanar terrain material: the returned builder's `waterY` must be set for vertices near water.
   * `castShadow` false (ADDITIVE, tracks/terrain) puts the geometry in its own bucket that stays out of every shadow
   * cascade: far-field fills, backdrop islands, distant ridges.
   */
  terrain(kind: MaterialKind, x: number, z: number, castShadow = true): GeoBuilder {
    const b = this.get(`t:${kind}${castShadow ? '' : ':ns'}`, x, z, () => this.materials.terrain(kind), true, castShadow);
    return b;
  }

  emissive(color: string, intensity: number, x: number, z: number): GeoBuilder {
    return this.get(`e:${color}:${intensity}`, x, z, () => this.materials.emissive(color, intensity), false, false);
  }

  /** Your own material (TSL node material etc.). Identity-keyed; the kit never disposes it. */
  custom(material: THREE.Material, x: number, z: number, castShadow = false): GeoBuilder {
    return this.get(`c:${material.uuid}:${castShadow ? 1 : 0}`, x, z, () => material, false, castShadow);
  }

  /** Custom material on terrain-style geometry (adds the aWaterY attribute). */
  customTerrain(material: THREE.Material, x: number, z: number): GeoBuilder {
    return this.get(`ct:${material.uuid}`, x, z, () => material, true, true);
  }

  /** Build all buckets into meshes added to `parent`. Safe to call once. */
  flush(parent: THREE.Object3D): KitStats {
    const stats: KitStats = { meshes: 0, triangles: 0, vertices: 0 };
    for (const b of this.buckets.values()) {
      if (b.builder.triangleCount === 0) continue;
      const geo = b.builder.build(b.terrain);
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.castShadow = this.castShadow && b.castShadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.name = `kit:${b.material.name || b.material.type}:${b.cx},${b.cz}`;
      mesh.updateMatrix();
      parent.add(mesh);
      this.built.push(mesh);
      this.geometries.push(geo);
      stats.meshes++;
      stats.triangles += b.builder.triangleCount;
      stats.vertices += b.builder.vertexCount;
      b.builder.clear();
    }
    this.buckets.clear();
    return stats;
  }

  get meshes(): readonly THREE.Mesh[] { return this.built; }

  dispose(): void {
    for (const m of this.built) m.removeFromParent();
    for (const g of this.geometries) g.dispose();
    this.built.length = 0;
    this.geometries.length = 0;
    this.buckets.clear();
  }
}
