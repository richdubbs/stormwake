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
 * (x, z) is the world position of whatever you are about to add; it only selects the BUILDER (state such as
 * `waterY` / `uvScale` lives per builder), a long object may extend past its chunk.
 *
 * BUDGET PASS (runtime package). The runtime installs a `ChunkPartition` and grouping limits: at `flush` every triangle
 * of every builder with the same material is re-assigned to a spatial CELL by ITS OWN centroid (wherever its module
 * anchored it), the cells of one material are packed into CHUNKS (neighbouring cells, until a chunk holds `minChunkTris`
 * triangles or spans `maxSpan` metres), and each (material, chunk) becomes one mesh whose bounding sphere/box is
 * computed from the merged vertices (tight). Dense materials end up in several chunks that cull independently, sparse
 * ones in a few big chunks: draws in view stay near the number of materials actually near the camera.
 *  - Shadow flag: when a chunk holds both casting and non-casting triangles of one material the minority is folded
 *    into the majority when it is small, otherwise both meshes are kept.
 *  - Emissive palette: every `kit.emissive(color, intensity)` bucket is merged into ONE mesh set drawn with a single
 *    shared emissive material whose emissive colour (linear colour x intensity) lives in a per-vertex `color` attribute.
 *    The pixels are identical to the per-colour materials (black-ish base, same roughness, emissive output).
 * Without a partition (unit tests, tools) the legacy behaviour applies: one mesh per (material, `chunk`-metre XZ cell).
 */
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import type { MaterialKind, MaterialLibrary } from '../../../core/contracts';
import { GeoBuilder } from './GeoBuilder';

export interface KitStats {
  meshes: number;
  triangles: number;
  vertices: number;
}

/** Maps a world position to a spatial cell id (see runtime/ChunkPartition.ts). Called once per static triangle at flush. */
export interface ChunkPartition {
  classify(x: number, y: number, z: number): number;
  /** Position of a cell along an abstract 1-D path (metres); cells with close values are spatial neighbours. */
  order(id: number): number;
  /** Human readable cell name for mesh names (default: the id). */
  cellName?(id: number): string;
  /** Whether a cell is in the far field (see KitGrouping.farPalette). */
  isFar?(id: number): boolean;
}

/** How cells are packed into chunks, per material. */
export interface KitGrouping {
  /** Close a chunk once it holds at least this many triangles. */
  minChunkTris: number;
  /**
   * A material is cut into at most about this many chunks (its chunk size is max(minChunkTris / 4, triangles / this)
   * when that is smaller than minChunkTris): heavy materials split so culling can save triangles, light ones stay whole.
   */
  maxChunksPerMaterial?: number;
  /** A chunk never spans more than this many metres of `order` (first to last cell start). */
  maxSpan: number;
  /** A gap between consecutive non-empty cells larger than this starts a new chunk. */
  maxGap: number;
  /** Fold the minority shadow flag of a chunk into the majority when it has at most this many triangles. */
  foldTriangles?: number;
  /** A casting chunk with fewer triangles than this stops casting (its shadows are negligible, its shadow-pass draws are not). Default 0. */
  minCasterTris?: number;
  /**
   * Optional chunk planner (ADDITIVE, budget): given a material group's cells it returns the chunk SPAN in metres of `order`
   * (1e9 = one chunk); cells are then packed by span alone. Replaces minChunkTris / maxSpan / maxGap / maxChunksPerMaterial.
   */
  plan?: (info: PlanInfo) => number;
  /** Merge all `emissive()` buckets into one palette material (default true). */
  emissivePalette?: boolean;
  /**
   * Far-field LOD (needs `partition.isFar`): surface and terrain triangles in far cells (more than `nearR` from the main
   * line, so never closer than ~250 m to a camera on the course) are drawn with ONE shared vertex-coloured material
   * (the kind's mean albedo) instead of their textured PBR materials. Default false.
   */
  farPalette?: boolean;
}

/** What a chunk planner sees of one material group: its cells along the course (sorted by `o`), with triangle counts and tight boxes. */
export interface PlanInfo {
  label: string;
  far: boolean;
  /** Area-weighted mean triangle size of the group (metres). */
  edge: number;
  cells: ReadonlyArray<{ o: number; n: number; box: Float64Array }>;
}

/** One mesh built by `flush`, with what the visibility manager needs. */
export interface KitChunk {
  mesh: THREE.Mesh;
  /** Name of the first / last cell of the chunk. */
  cells: string;
  /** Short material label (`surface:marble`, `terrain:rock`, `emissive`, `custom:name`). */
  label: string;
  terrain: boolean;
  castShadow: boolean;
  triangles: number;
  /**
   * Area-weighted mean triangle size (sqrt(2 * area), metres). Triangles smaller than a pixel are not worth drawing:
   * the visibility manager hides a chunk beyond (edge x pixels-per-radian / 1.2) metres.
   */
  edge: number;
  /** Tight world AABB of the merged vertices (min xyz, max xyz). */
  min: THREE.Vector3;
  max: THREE.Vector3;
}

interface Bucket {
  builder: GeoBuilder;
  material: THREE.Material;
  matKey: string;
  label: string;
  terrain: boolean;
  cx: number;
  cz: number;
  castShadow: boolean;
  /** Linear emissive colour x intensity (emissive buckets only). */
  tint: [number, number, number] | null;
  /** Linear mean albedo of the kind (surface / terrain buckets), used by the far-field palette. */
  albedo: [number, number, number] | null;
  /** Pulse strip parameters (linear rgb, speed, intensity) of a `custom()` material made by fx.pulseStrip. */
  pulse: [number, number, number, number, number] | null;
}

export interface KitOptions {
  /** Chunk edge in metres (default 400); only used when no partition is installed. */
  chunk?: number;
  /** Cast shadows from static meshes (default true; false on 'low'). */
  castShadow?: boolean;
  /** Spatial partition (can also be set later with `setPartition`, before `flush`). */
  partition?: ChunkPartition;
  grouping?: KitGrouping;
}

/** Mean sRGB albedo per material kind (the same look table the flat library uses): colours of the far-field palette. */
const KIND_ALBEDO: Record<MaterialKind, string> = {
  limestone: '#d8c9a3', marble: '#e9e4d8', mosaic: '#8fb9b0', sand: '#d9c38f', rock: '#8a7a66', mossRock: '#5f6b48',
  concrete: '#7d8288', darkConcrete: '#3f464e', rustSteel: '#7a4a2f', paintedSteel: '#4d5b66', hazard: '#e0a91b',
  timber: '#8a6139', plaster: '#f2ece0', terracotta: '#b5603a', bronze: '#6e7a52', brass: '#b08d3f', foliage: '#3f6b35',
  canvasCyan: '#17c4e0', canvasGold: '#e6b422', yachtWhite: '#f4f6f8', carbon: '#17191d', titanium: '#8d949e',
  rubber: '#15161a', glass: '#2b3f4a',
};
const _albedo = new THREE.Color();
function albedoOf(kind: MaterialKind): [number, number, number] {
  _albedo.set(KIND_ALBEDO[kind]);
  return [_albedo.r, _albedo.g, _albedo.b];
}

/**
 * ADDITIVE: the attribute the per-vertex float of a `customTerrain` bucket is written under. `aWaterY` (what terrain, and the
 * tools that look for terrain, know it by) unless the material names another in `userData.vertexFloat` (Kowloon's city code)
 * or in `userData.indexAttribute` (Frostmaw's paint index).
 */
const vertexFloatName = (m: THREE.Material): string =>
  (m.userData?.vertexFloat as string | undefined) ?? (m.userData?.indexAttribute as string | undefined) ?? 'aWaterY';

/** Area-weighted mean of sqrt(2 * triangle area) over an indexed geometry. */
function meanEdge(geo: THREE.BufferGeometry): number {
  const p = geo.getAttribute('position').array as ArrayLike<number>;
  const idx = geo.getIndex()!.array as ArrayLike<number>;
  let sumA = 0;
  let sumAe = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3, b = idx[i + 1]! * 3, c = idx[i + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
    sumA += area;
    sumAe += area * Math.sqrt(2 * area);
  }
  return sumA > 0 ? sumAe / sumA : 0;
}

const DEFAULT_GROUPING: KitGrouping = { minChunkTris: 30000, maxSpan: 1500, maxGap: 750, foldTriangles: 4000, emissivePalette: true };
const _c = new THREE.Color();

/** Grows the box [min x, y, z, max x, y, z] to hold the vertex at pos[v .. v + 2]. */
function growBox(box: Float64Array, pos: Float32Array, v: number): void {
  const x = pos[v]!, y = pos[v + 1]!, z = pos[v + 2]!;
  if (x < box[0]!) box[0] = x;
  if (y < box[1]!) box[1] = y;
  if (z < box[2]!) box[2] = z;
  if (x > box[3]!) box[3] = x;
  if (y > box[4]!) box[4] = y;
  if (z > box[5]!) box[5] = z;
}

export class SceneKit {
  readonly chunk: number;
  private readonly castShadow: boolean;
  private partition: ChunkPartition | null;
  private grouping: KitGrouping;
  private readonly buckets = new Map<string, Bucket>();
  private readonly built: THREE.Mesh[] = [];
  private readonly info: KitChunk[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private palette: THREE.Material | null = null;
  private far: THREE.Material | null = null;
  private pulseMaterial: THREE.Material | null = null;
  private skin: ((kind: MaterialKind) => THREE.Material | null) | null = null;
  private terrainOwn: Partial<Record<MaterialKind, THREE.Material>> = {};

  constructor(readonly materials: MaterialLibrary, opts: KitOptions = {}) {
    this.chunk = opts.chunk ?? 400;
    this.castShadow = opts.castShadow ?? true;
    this.partition = opts.partition ?? null;
    this.grouping = { ...DEFAULT_GROUPING, ...opts.grouping };
  }

  /**
   * ADDITIVE (budget): the shared pulse strip material (fx.pulsePalette). When set (and a partition is installed), every
   * `custom()` bucket made from an `fx.pulseStrip` material is merged into ONE mesh set with colour / speed / intensity per vertex.
   */
  setPulsePalette(m: THREE.Material | null): void { this.pulseMaterial = m; }

  /** Install (or clear) the spatial partition used by `flush`, and optionally the grouping limits. */
  setPartition(p: ChunkPartition | null, grouping?: Partial<KitGrouping>): void {
    this.partition = p;
    if (grouping) this.grouping = { ...this.grouping, ...grouping };
  }

  private get(
    matKey: string, label: string, x: number, z: number, material: () => THREE.Material, terrain: boolean, cast: boolean,
    tint: [number, number, number] | null = null, kind: MaterialKind | null = null,
    pulse: Bucket['pulse'] = null, variant = '',
  ): GeoBuilder {
    const cx = Math.floor(x / this.chunk);
    const cz = Math.floor(z / this.chunk);
    const full = `${matKey}|${cast ? 1 : 0}|${cx}|${cz}|${variant}`;
    let b = this.buckets.get(full);
    if (!b) {
      const look = kind && terrain ? this.terrainLooks.get(kind) : undefined;
      b = { builder: new GeoBuilder(), material: material(), matKey, label, terrain, cx, cz, castShadow: cast, tint, albedo: look?.albedo ?? (kind ? albedoOf(kind) : null), pulse };
      this.buckets.set(full, b);
    }
    return b.builder;
  }

  /** PBR prop material. Set `castShadow` false for tiny/thin things that should not enter the shadow pass. */
  surface(kind: MaterialKind, x: number, z: number, castShadow = true): GeoBuilder {
    return this.get(`s:${kind}`, `surface:${kind}`, x, z, () => this.materials.surface(kind), false, castShadow, null, kind);
  }

  /**
   * Triplanar terrain material: the returned builder's `waterY` must be set for vertices near water.
   * `castShadow` false (ADDITIVE, tracks/terrain) puts the geometry in its own bucket that stays out of every shadow
   * cascade: far-field fills, backdrop islands, distant ridges.
   */
  terrain(kind: MaterialKind, x: number, z: number, castShadow = true): GeoBuilder {
    const skin = this.skin?.(kind);
    // a course's own skin keeps its name `kit:terrain:...` and is drawn with its own material at every distance
    if (skin) return this.get(`tk:${kind}`, `terrain:skin-${kind}`, x, z, () => skin, true, castShadow);
    const own = this.terrainOwn[kind];
    // a course's own material keeps its look in the far field too (no flat far-palette colour for it)
    return this.get(`t:${kind}`, `terrain:${kind}`, x, z, () => own ?? this.terrainLooks.get(kind)?.material ?? this.materials.terrain(kind), true, castShadow, null, own ? null : kind);
  }

  /** ADDITIVE (opt-in, a course's own rock): this build draws `kind`'s terrain buckets with `material` instead of the library's. */
  private readonly terrainLooks = new Map<MaterialKind, { material: THREE.Material; albedo: [number, number, number] }>();

  /**
   * Replace the terrain material of `kind` for THIS kit only (buckets already filled and later ones), with the mean albedo (hex) of
   * the replacement for the far-field palette. The material must read the same `aWaterY` attribute; the kit never disposes it.
   * Call before `flush`. A kit that never calls this is unchanged.
   */
  setTerrainMaterial(kind: MaterialKind, material: THREE.Material, albedo: string): void {
    _albedo.set(albedo);
    const look = { material, albedo: [_albedo.r, _albedo.g, _albedo.b] as [number, number, number] };
    this.terrainLooks.set(kind, look);
    for (const b of this.buckets.values()) if (b.matKey === `t:${kind}`) { b.material = material; b.albedo = look.albedo; }
  }

  /** ADDITIVE (terrain style `surfaceMaterial`): while set, `terrain()` buckets of a kind it answers use that material. */
  setTerrainSkin(skin: ((kind: MaterialKind) => THREE.Material | null) | null): void { this.skin = skin; }

  /** ADDITIVE (opt-in, per course): own materials for some terrain kinds (see TerrainStyle.materials). The kit never disposes them. */
  setTerrainMaterials(materials: Partial<Record<MaterialKind, THREE.Material>>): void { this.terrainOwn = materials; }

  /** ADDITIVE: the material `terrain(kind)` draws with, for a module that builds its own (gated, animated) terrain-like mesh. */
  terrainMaterial(kind: MaterialKind): THREE.Material { return this.terrainOwn[kind] ?? this.terrainLooks.get(kind)?.material ?? this.materials.terrain(kind); }

  emissive(color: string, intensity: number, x: number, z: number): GeoBuilder {
    _c.set(color);
    const tint: [number, number, number] = [_c.r * intensity, _c.g * intensity, _c.b * intensity];
    return this.get(`e:${color}:${intensity}`, `emissive:${color}`, x, z, () => this.materials.emissive(color, intensity), false, false, tint);
  }

  /** Your own material (TSL node material etc.). Identity-keyed; the kit never disposes it. */
  custom(material: THREE.Material, x: number, z: number, castShadow = false): GeoBuilder {
    const pu = material.userData?.pulse as { color: [number, number, number]; speed: number; intensity: number } | undefined;
    const pulse: Bucket['pulse'] = pu ? [pu.color[0], pu.color[1], pu.color[2], pu.speed, pu.intensity] : null;
    return this.get(`c:${material.uuid}`, `custom:${material.name || material.type}`, x, z, () => material, false, castShadow, null, null, pulse);
  }

  /**
   * Custom material on terrain-style geometry (adds the aWaterY attribute, which the material may read as any per-vertex float).
   * `castShadow` (ADDITIVE, default true) false keeps a large dressing layer out of the shadow pass.
   * ADDITIVE: `variant` gives a builder of its own (its own `waterY`, e.g. a palette index) that still merges into the
   * material's meshes at flush.
   */
  customTerrain(material: THREE.Material, x: number, z: number, castShadow = true, variant = ''): GeoBuilder {
    return this.get(`ct:${material.uuid}`, `customTerrain:${material.name || material.type}`, x, z, () => material, true, castShadow, null, null, null, variant);
  }

  /** Build all buckets into meshes added to `parent`. Safe to call once. */
  flush(parent: THREE.Object3D): KitStats {
    const stats: KitStats = { meshes: 0, triangles: 0, vertices: 0 };
    if (this.partition) this.flushPartitioned(parent, stats);
    else this.flushLegacy(parent, stats);
    this.buckets.clear();
    return stats;
  }

  private flushLegacy(parent: THREE.Object3D, stats: KitStats): void {
    for (const b of this.buckets.values()) {
      if (b.builder.triangleCount === 0) continue;
      const geo = b.builder.build(b.terrain);
      if (b.terrain && vertexFloatName(b.material) !== 'aWaterY') { geo.setAttribute(vertexFloatName(b.material), geo.getAttribute('aWaterY')); geo.deleteAttribute('aWaterY'); }
      const cast = this.castShadow && b.castShadow;
      const mesh = this.addMesh(parent, geo, b.material, `kit:${b.label}:${b.cx},${b.cz}`, cast);
      this.recordInfo(mesh, `${b.cx},${b.cz}`, b.label, b.terrain, cast, b.builder.triangleCount);
      stats.meshes++;
      stats.triangles += b.builder.triangleCount;
      stats.vertices += b.builder.vertexCount;
      b.builder.clear();
    }
  }

  private addMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, name: string, cast: boolean): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = name;
    mesh.updateMatrix();
    parent.add(mesh);
    this.built.push(mesh);
    this.geometries.push(geo);
    return mesh;
  }

  private recordInfo(mesh: THREE.Mesh, cells: string, label: string, terrain: boolean, castShadow: boolean, triangles: number): void {
    const geo = mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    this.info.push({ mesh, cells, label, terrain, castShadow, triangles, edge: meanEdge(geo), min: bb.min.clone(), max: bb.max.clone() });
  }

  /** One shared emissive material for every `emissive()` bucket: black-ish base like the library's, colour from vertices. */
  private paletteMaterial(): THREE.Material {
    if (this.palette) return this.palette;
    const base = this.materials.emissive('#ffffff', 1);
    const m = base.clone() as THREE.MeshStandardNodeMaterial;
    m.name = 'kit:emissivePalette';
    m.emissiveNode = attribute('color', 'vec3');
    m.emissiveIntensity = 1;
    m.vertexColors = false;
    this.palette = m;
    return m;
  }

  /** One shared far-field material: lit like a standard surface, albedo from a per-vertex colour (the kind's mean albedo). */
  private farMaterial(): THREE.Material {
    if (this.far) return this.far;
    const m = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    m.name = 'kit:farPalette';
    m.vertexColors = true;
    this.far = m;
    return m;
  }

  /** Re-assign every triangle to its cell, pack cells into chunks per material, build one tight mesh per (material, chunk, shadow flag). */
  private flushPartitioned(parent: THREE.Object3D, stats: KitStats): void {
    const part = this.partition!;
    const gp = this.grouping;
    const foldMax = gp.foldTriangles ?? 4000;
    const farPalette = gp.farPalette === true && typeof part.isFar === 'function';
    // 0. classify every triangle of every bucket once
    const live = [...this.buckets.values()].filter((b) => b.builder.triangleCount > 0);
    const cellsOf = new Map<Bucket, Int32Array>();
    for (const b of live) {
      const r = b.builder.raw();
      const cells = new Int32Array(r.indices / 3);
      for (let i = 0, t = 0; i < r.indices; i += 3, t++) {
        const a = r.idx[i]! * 3;
        const bb = r.idx[i + 1]! * 3;
        const c = r.idx[i + 2]! * 3;
        cells[t] = part.classify(
          (r.pos[a]! + r.pos[bb]! + r.pos[c]!) / 3, (r.pos[a + 1]! + r.pos[bb + 1]! + r.pos[c + 1]!) / 3, (r.pos[a + 2]! + r.pos[bb + 2]! + r.pos[c + 2]!) / 3,
        );
      }
      cellsOf.set(b, cells);
    }
    // 1. group the buckets by material identity (cast flag and anchor chunk no longer matter)
    interface Group { material: THREE.Material; label: string; terrain: boolean; palette: boolean; far: boolean; pulse?: boolean; buckets: Bucket[] }
    const groups = new Map<string, Group>();
    const addTo = (key: string, b: Bucket, make: () => Group): void => {
      let g = groups.get(key);
      if (!g) { g = make(); groups.set(key, g); }
      g.buckets.push(b);
    };
    for (const b of live) {
      const emissive = b.tint !== null && gp.emissivePalette !== false;
      if (emissive) {
        addTo('palette', b, () => ({ material: this.paletteMaterial(), label: 'emissive', terrain: false, palette: true, far: false, buckets: [] }));
        continue;
      }
      if (b.pulse && this.pulseMaterial) {
        addTo('pulse', b, () => ({ material: this.pulseMaterial!, label: 'pulse', terrain: false, palette: true, far: false, pulse: true, buckets: [] }));
        continue;
      }
      addTo(b.matKey, b, () => ({ material: b.material, label: b.label, terrain: b.terrain, palette: false, far: false, buckets: [] }));
      if (farPalette && b.albedo) {
        addTo('far', b, () => ({ material: this.farMaterial(), label: 'far', terrain: false, palette: true, far: true, buckets: [] }));
      }
    }
    for (const g of groups.values()) {
      // 2. the group's triangles over the concatenated vertex space
      const raws = g.buckets.map((b) => b.builder.raw());
      // a bucket in both its own group and the far group: the own group keeps only the non-far triangles, the far group only the far ones
      const keep = (b: Bucket, cell: number): boolean => {
        if (!farPalette || !b.albedo) return true;
        return g.far ? part.isFar!(cell) : !part.isFar!(cell);
      };
      let totalTris = 0;
      let totalVerts = 0;
      for (let bi = 0; bi < raws.length; bi++) {
        const cells = cellsOf.get(g.buckets[bi]!)!;
        for (let t = 0; t < cells.length; t++) if (keep(g.buckets[bi]!, cells[t]!)) totalTris++;
        totalVerts += raws[bi]!.vertices;
      }
      const triCell = new Int32Array(totalTris);
      const triCast = new Uint8Array(totalTris);
      const triSrc = new Int32Array(totalTris); // bucket index
      const triFirst = new Int32Array(totalTris); // offset into the owning bucket's index array
      const vbase = new Int32Array(raws.length);
      let t = 0;
      let vb = 0;
      for (let bi = 0; bi < raws.length; bi++) {
        const r = raws[bi]!;
        const bk = g.buckets[bi]!;
        const cells = cellsOf.get(bk)!;
        vbase[bi] = vb;
        const cast = bk.castShadow && !g.far ? 1 : 0; // far-field geometry (> nearR from the course) never casts
        for (let i = 0, k = 0; i < r.indices; i += 3, k++) {
          if (!keep(bk, cells[k]!)) continue;
          triCell[t] = cells[k]!;
          triCast[t] = cast;
          triSrc[t] = bi;
          triFirst[t] = i;
          t++;
        }
        vb += r.vertices;
      }
      if (totalTris === 0) continue;
      // 3. pack the cells into chunks (contiguous along `order`), per material
      // (consecutive triangles mostly share a cell, so these loops go to their maps only when the cell changes)
      const cellTris = new Map<number, number>();
      for (let i = 0, run = 0; i < totalTris; i++) {
        run++;
        const id = triCell[i]!;
        if (i + 1 === totalTris || triCell[i + 1] !== id) { cellTris.set(id, (cellTris.get(id) ?? 0) + run); run = 0; }
      }
      const cells = [...cellTris.keys()].map((id) => ({ id, o: part.order(id), n: cellTris.get(id)! })).sort((a, b) => a.o - b.o);
      const K = gp.maxChunksPerMaterial ?? 0;
      let minTris = K > 0 ? Math.min(gp.minChunkTris, Math.max(gp.minChunkTris / 4, totalTris / K)) : gp.minChunkTris;
      let maxSpan = gp.maxSpan;
      let maxGap = gp.maxGap;
      let planned = false;
      if (gp.plan) {
        // tight box per cell and the group's mean triangle size, for the planner
        const boxes = new Map<number, Float64Array>();
        let sumA = 0;
        let sumAe = 0;
        let boxCell = NaN;
        let bx!: Float64Array;
        for (let ti = 0; ti < totalTris; ti++) {
          const r = raws[triSrc[ti]!]!;
          const f = triFirst[ti]!;
          const a = r.idx[f]! * 3, b = r.idx[f + 1]! * 3, c = r.idx[f + 2]! * 3;
          if (triCell[ti] !== boxCell) {
            boxCell = triCell[ti]!;
            let found = boxes.get(boxCell);
            if (!found) { found = new Float64Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]); boxes.set(boxCell, found); }
            bx = found;
          }
          growBox(bx, r.pos, a);
          growBox(bx, r.pos, b);
          growBox(bx, r.pos, c);
          const ux = r.pos[b]! - r.pos[a]!, uy = r.pos[b + 1]! - r.pos[a + 1]!, uz = r.pos[b + 2]! - r.pos[a + 2]!;
          const vx = r.pos[c]! - r.pos[a]!, vy = r.pos[c + 1]! - r.pos[a + 1]!, vz = r.pos[c + 2]! - r.pos[a + 2]!;
          const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
          const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
          sumA += area;
          sumAe += area * Math.sqrt(2 * area);
        }
        const span = gp.plan({ label: g.label, far: g.far, edge: sumA > 0 ? sumAe / sumA : 0, cells: cells.map((c) => ({ o: c.o, n: c.n, box: boxes.get(c.id)! })) });
        minTris = Infinity; maxSpan = span; maxGap = span * 0.7; planned = true;
      }
      interface Pack { first: number; last: number; o0: number; o1: number; n: number }
      const packs: Pack[] = [];
      let cur: Pack | null = null;
      for (let k = 0; k < cells.length; k++) {
        const c = cells[k]!;
        if (cur && (cur.n >= minTris || c.o - cur.o1 > maxGap || c.o - cur.o0 > maxSpan)) { packs.push(cur); cur = null; }
        if (!cur) cur = { first: k, last: k, o0: c.o, o1: c.o, n: 0 };
        cur.last = k; cur.o1 = c.o; cur.n += c.n;
      }
      if (cur) packs.push(cur);
      // a thin tail joins its predecessor when that keeps the chunk compact
      for (let p = packs.length - 1; p > 0 && !planned; p--) {
        const a = packs[p - 1]!;
        const b = packs[p]!;
        if (b.n < minTris * 0.35 && b.o0 - a.o1 <= maxGap && b.o1 - a.o0 <= maxSpan * 1.5) {
          a.last = b.last; a.o1 = b.o1; a.n += b.n; packs.splice(p, 1);
        }
      }
      const packOfCell = new Map<number, number>();
      packs.forEach((pk, pi) => { for (let k = pk.first; k <= pk.last; k++) packOfCell.set(cells[k]!.id, pi); });
      // 4. per chunk: decide the shadow flag(s)
      const castN = new Int32Array(packs.length);
      const noCastN = new Int32Array(packs.length);
      const triPack = new Int32Array(totalTris);
      let packCell = NaN;
      let packNow = 0;
      for (let i = 0; i < totalTris; i++) {
        if (triCell[i] !== packCell) { packCell = triCell[i]!; packNow = packOfCell.get(packCell)!; }
        const p = packNow;
        triPack[i] = p;
        if (triCast[i]) castN[p]!++; else noCastN[p]!++;
      }
      const fold = new Int8Array(packs.length).fill(-1); // forced flag per pack, -1 = keep both
      for (let p = 0; p < packs.length; p++) {
        const c = castN[p]!;
        const n = noCastN[p]!;
        if (c === 0 || n === 0) continue;
        if (n <= foldMax) fold[p] = 1; // the thin non-casters join the casting mesh (a few extra small shadows)
        else if (c * 4 <= foldMax) fold[p] = 0; // a few tiny casters join the non-casting mesh (their shadows are lost)
      }
      // 5. bucket the triangle indices by output slot (chunk, flag) with a counting sort
      const slotIds = new Map<number, number>();
      const slotKeys: number[] = [];
      const triSlot = new Int32Array(totalTris);
      const slotCount: number[] = [];
      for (let i = 0; i < totalTris; i++) {
        const p = triPack[i]!;
        const forced = fold[p]!;
        const flag = forced >= 0 ? forced : triCast[i]!;
        const key = p * 2 + flag;
        let s = slotIds.get(key);
        if (s === undefined) { s = slotKeys.length; slotIds.set(key, s); slotKeys.push(key); slotCount.push(0); }
        triSlot[i] = s;
        slotCount[s]!++;
      }
      const slotStart = new Int32Array(slotKeys.length + 1);
      for (let s = 0; s < slotKeys.length; s++) slotStart[s + 1] = slotStart[s]! + slotCount[s]!;
      const fill = slotStart.slice(0, slotKeys.length);
      const order = new Int32Array(totalTris);
      for (let i = 0; i < totalTris; i++) order[fill[triSlot[i]!]!++] = i;
      // 6. emit one geometry per slot
      const remap = new Int32Array(totalVerts).fill(-1);
      const used = new Int32Array(totalVerts); // the current slot's source vertices, in first-use order
      for (let s = 0; s < slotKeys.length; s++) {
        const key = slotKeys[s]!;
        const pk = packs[Math.floor(key / 2)]!;
        const cast = key % 2 === 1;
        const n = slotCount[s]!;
        let nv = 0;
        const idx = new Uint32Array(n * 3);
        for (let k = 0; k < n; k++) {
          const ti = order[slotStart[s]! + k]!;
          const bi = triSrc[ti]!;
          const r = raws[bi]!;
          const f = triFirst[ti]!;
          for (let e = 0; e < 3; e++) {
            const gv = vbase[bi]! + r.idx[f + e]!;
            let local = remap[gv]!;
            if (local < 0) { local = nv; remap[gv] = local; used[nv++] = gv; }
            idx[k * 3 + e] = local;
          }
        }
        const pos = new Float32Array(nv * 3);
        const nrm = new Float32Array(nv * 3);
        const uv = new Float32Array(nv * 2);
        const wy = g.terrain ? new Float32Array(nv) : null;
        const col = g.palette ? new Float32Array(nv * 3) : null;
        const pul = g.pulse ? new Float32Array(nv * 2) : null;
        let lo = 0; // the bucket that owns the vertex; neighbours in the list mostly share it
        for (let v = 0; v < nv; v++) {
          const gv = used[v]!;
          if (gv < vbase[lo]! || gv >= vbase[lo]! + raws[lo]!.vertices) {
            lo = 0;
            let hi = raws.length - 1;
            while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (vbase[mid]! <= gv) lo = mid; else hi = mid - 1; }
          }
          const r = raws[lo]!;
          const lv = gv - vbase[lo]!;
          pos[v * 3] = r.pos[lv * 3]!; pos[v * 3 + 1] = r.pos[lv * 3 + 1]!; pos[v * 3 + 2] = r.pos[lv * 3 + 2]!;
          nrm[v * 3] = r.nrm[lv * 3]!; nrm[v * 3 + 1] = r.nrm[lv * 3 + 1]!; nrm[v * 3 + 2] = r.nrm[lv * 3 + 2]!;
          uv[v * 2] = r.uv[lv * 2]!; uv[v * 2 + 1] = r.uv[lv * 2 + 1]!;
          if (wy) wy[v] = r.wy[lv]!;
          if (col) {
            const bk = g.buckets[lo]!;
            const tint = (g.pulse ? bk.pulse : g.far ? bk.albedo : bk.tint)!;
            col[v * 3] = tint[0]; col[v * 3 + 1] = tint[1]; col[v * 3 + 2] = tint[2];
            if (pul) { pul[v * 2] = bk.pulse![3]; pul[v * 2 + 1] = bk.pulse![4]; }
          }
          remap[gv] = -1; // reset for the next slot
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        if (wy) geo.setAttribute(vertexFloatName(g.material), new THREE.BufferAttribute(wy, 1));
        if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        if (pul) geo.setAttribute('aPulse', new THREE.BufferAttribute(pul, 2));
        geo.setIndex(new THREE.BufferAttribute(nv < 65536 ? new Uint16Array(idx) : idx, 1));
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        const name = (id: number): string => (part.cellName ? part.cellName(id) : String(id));
        const cellsLabel = pk.first === pk.last ? name(cells[pk.first]!.id) : `${name(cells[pk.first]!.id)}..${name(cells[pk.last]!.id)}`;
        const castFinal = this.castShadow && cast && n >= (gp.minCasterTris ?? 0);
        const mesh = this.addMesh(parent, geo, g.material, `kit:${g.label}:${cellsLabel}${cast ? '' : ':ns'}`, castFinal);
        this.recordInfo(mesh, cellsLabel, g.label, g.terrain, castFinal, n);
        stats.meshes++;
        stats.triangles += n;
        stats.vertices += nv;
      }
    }
    for (const b of live) b.builder.clear();
  }

  get meshes(): readonly THREE.Mesh[] { return this.built; }
  /** One record per built mesh (same order as `meshes`): cell range, material label, tight AABB. */
  get chunks(): readonly KitChunk[] { return this.info; }

  dispose(): void {
    for (const m of this.built) m.removeFromParent();
    for (const g of this.geometries) g.dispose();
    this.palette?.dispose();
    this.far?.dispose();
    this.palette = null;
    this.far = null;
    this.built.length = 0;
    this.info.length = 0;
    this.geometries.length = 0;
    this.buckets.clear();
  }
}
