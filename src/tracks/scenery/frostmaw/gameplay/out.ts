/**
 * Where a Frostmaw gameplay prop's geometry goes: the kit (static props, merged into the course's chunks) or a Group of its own
 * meshes (props that vanish, appear with a catastrophe or ride the swell). Both speak in the course's materials.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialKind } from '../../../../core/contracts';
import { GeoBuilder } from '../../kit/GeoBuilder';
import type { BuildContext } from '../../kit/types';
import { shared } from '../kit';
import { namePaintIndex, paintIndex, type PaintKey } from '../materials';

export interface Out {
  /** Clear ice standing in water at `waterY`: snow on top, a pale ring at the waterline, a glow below it. */
  ice(waterY: number): GeoBuilder;
  /** The same ice swept clear of snow: the wet top of a ramp. */
  deck(waterY: number): GeoBuilder;
  /** The dark wet top of a floe ramp. */
  floe(): GeoBuilder;
  /** The course's terrain materials; `waterY` is the local water level (-1000 away from water). */
  terrain(kind: MaterialKind, waterY: number): GeoBuilder;
  /** Painted solids (snow lies on them by itself). */
  paint(key: PaintKey): GeoBuilder;
  glow(color: string, intensity: number): GeoBuilder;
}

export class KitOut implements Out {
  constructor(private readonly ctx: BuildContext, private readonly x: number, private readonly z: number) {}
  ice(waterY: number): GeoBuilder { const b = this.ctx.kit.customTerrain(shared(this.ctx).clear, this.x, this.z); b.waterY = waterY; return b; }
  deck(waterY: number): GeoBuilder { const b = this.ctx.kit.customTerrain(shared(this.ctx).deck, this.x, this.z); b.waterY = waterY; return b; }
  floe(): GeoBuilder { return this.ctx.kit.custom(shared(this.ctx).floe, this.x, this.z, false); }
  terrain(kind: MaterialKind, waterY: number): GeoBuilder { const b = this.ctx.kit.terrain(kind, this.x, this.z); b.waterY = waterY; return b; }
  paint(key: PaintKey): GeoBuilder { const b = this.ctx.kit.customTerrain(shared(this.ctx).atlas, this.x, this.z, true, key); b.waterY = paintIndex(key); return b; }
  glow(color: string, intensity: number): GeoBuilder { return this.ctx.kit.emissive(color, intensity, this.x, this.z); }
}

interface Bucket { builder: GeoBuilder; material: THREE.Material; cast: boolean; /** The material reads the water height. */ water: boolean }

export class GroupOut implements Out {
  private readonly buckets = new Map<string, Bucket>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  /**
   * `dry`: for a small breakable prop, its ice and its snow lumps are drawn with these course materials instead of the water-level
   * terrain ones (fewer meshes, none of them terrain).
   */
  constructor(private readonly ctx: BuildContext, private readonly castShadow: boolean, private readonly dry: THREE.Material | null = null) {}

  private get(key: string, material: () => THREE.Material, cast: boolean, water: boolean): GeoBuilder {
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { builder: new GeoBuilder(), material: material(), cast, water }));
    return b.builder;
  }

  ice(waterY: number): GeoBuilder {
    const dry = this.dry;
    if (dry) return this.get('dry', () => dry, true, false);
    const b = this.get('ice', () => shared(this.ctx).clear, true, true); b.waterY = waterY; return b;
  }
  deck(waterY: number): GeoBuilder { const b = this.get('deck', () => shared(this.ctx).deck, true, true); b.waterY = waterY; return b; }
  floe(): GeoBuilder { return this.get('floe', () => shared(this.ctx).floe, false, false); }
  terrain(kind: MaterialKind, waterY: number): GeoBuilder {
    if (this.dry) return this.get('drift', () => shared(this.ctx).pale, true, false);
    const b = this.get(`t:${kind}`, () => this.ctx.kit.terrainMaterial(kind), true, true); b.waterY = waterY; return b;
  }
  paint(key: PaintKey): GeoBuilder { const b = this.get(`paint:${key}`, () => shared(this.ctx).atlas, true, true); b.waterY = paintIndex(key); return b; }
  glow(color: string, intensity: number): GeoBuilder { return this.get(`e:${color}:${intensity}`, () => this.ctx.materials.emissive(color, intensity), false, false); }

  /** The meshes (one per material) in a new group called `name`; every geometry stays owned here. */
  flush(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    const byMaterial = new Map<THREE.Material, Bucket[]>();
    for (const b of this.buckets.values()) {
      if (b.builder.triangleCount === 0) continue;
      const list = byMaterial.get(b.material);
      if (list) list.push(b); else byMaterial.set(b.material, [b]);
    }
    for (const [material, list] of byMaterial) {
      const parts = list.map((b) => b.builder.build(b.water));
      const geometry = namePaintIndex(parts.length === 1 ? parts[0]! : mergeGeometries(parts, false)!, material);
      if (parts.length > 1) for (const p of parts) p.dispose();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = this.castShadow && list[0]!.cast;
      mesh.receiveShadow = true;
      mesh.name = `${name}:${material.name || material.type}`;
      group.add(mesh);
      this.geometries.push(geometry);
      for (const b of list) b.builder.clear();
    }
    this.buckets.clear();
    return group;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
  }
}
