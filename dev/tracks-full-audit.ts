/**
 * Scene audit for dev/tracks-full.html (window.__audit()): what the REAL forge materials meet on OUR meshes.
 * Pure inspection, no rendering. Everything is plain JSON so a steps script can print / diff it.
 */
import * as THREE from 'three/webgpu';

export interface MaterialUse {
  type: string;
  meshes: number;
  instancedMeshes: number;
  batchedMeshes: number;
  instances: number;
  tris: number;
  cast: number;
  receive: number;
  transparent: boolean;
  doubleSided: boolean;
  /** A few distinct mesh-name stems that use it (where it is used). */
  examples: string[];
}

export interface TerrainGeoReport {
  mesh: string;
  material: string;
  tris: number;
  hasAWaterY: boolean;
  itemSize: number;
  count: number;
  /** vertices at -1000 (never near water) */
  off: number;
  nonFinite: number;
  /** range of the real (non -1000) heights */
  min: number;
  max: number;
  /** triangles that mix -1000 with real heights (meaningless interpolation in the wet band) */
  mixedTris: number;
}

export interface AuditReport {
  totals: { meshes: number; visibleMeshes: number; tris: number; instances: number };
  materials: Record<string, MaterialUse>;
  terrain: { meshes: number; missingAWaterY: string[]; wrongItemSize: string[]; nonFinite: string[]; mixedTris: number; geos: TerrainGeoReport[] };
  nonFinitePositions: string[];
  /** Meshes whose `normal` attribute has NaN or (near) zero-length vectors: black faces under PBR lighting. */
  badNormals: string[];
  nonForgeMaterials: { name: string; type: string; meshes: number; tris: number; transparent: boolean; hasEmissiveNode: boolean; hasFragmentNode: boolean; examples: string[] }[];
  lights: { total: number; byType: Record<string, number>; volumetric: number; castShadow: number; visible: number; maxIntensity: number };
  shadows: { casters: number; receivers: number; castersNotReceiving: number; receiversNotCasting: number; castShadowTris: number };
  frustumCulledOff: number;
  hiddenMeshes: number;
}

const stem = (n: string): string => n.replace(/[:|,]?-?\d+([.,]\d+)*$/, '').replace(/\d+$/, '') || n;

function trisOf(m: THREE.Mesh): number {
  const g = m.geometry;
  const idx = g.index;
  const count = idx ? idx.count : (g.attributes.position?.count ?? 0);
  return Math.round(count / 3);
}

export function auditScene(scene: THREE.Object3D): AuditReport {
  const materials: Record<string, MaterialUse> = {};
  const nonForge = new Map<string, AuditReport['nonForgeMaterials'][number]>();
  const terrainGeos: TerrainGeoReport[] = [];
  const nonFinitePositions: string[] = [];
  const badNormals: string[] = [];
  const lights = { total: 0, byType: {} as Record<string, number>, volumetric: 0, castShadow: 0, visible: 0, maxIntensity: 0 };
  const shadows = { casters: 0, receivers: 0, castersNotReceiving: 0, receiversNotCasting: 0, castShadowTris: 0 };
  let meshes = 0; let visibleMeshes = 0; let tris = 0; let instancesTotal = 0; let hidden = 0; let culledOff = 0;
  const scannedGeo = new Set<THREE.BufferGeometry>();
  const positionsChecked = new WeakSet<THREE.BufferGeometry>();

  scene.traverse((o) => {
    const light = o as THREE.Light;
    if (light.isLight) {
      lights.total++;
      lights.byType[o.type] = (lights.byType[o.type] ?? 0) + 1;
      if (light.userData['volumetric']) lights.volumetric++;
      if (light.castShadow) lights.castShadow++;
      if (light.visible) lights.visible++;
      lights.maxIntensity = Math.max(lights.maxIntensity, light.intensity);
    }
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    let vis = m.visible;
    for (let p = m.parent; p && vis; p = p.parent) vis = p.visible;
    if (vis) visibleMeshes++; else hidden++;
    if (!m.frustumCulled) culledOff++;
    const t = trisOf(m);
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
    const batched = (m as unknown as { isBatchedMesh?: boolean }).isBatchedMesh === true;
    tris += t * inst;
    instancesTotal += inst;
    if (m.castShadow) { shadows.casters++; shadows.castShadowTris += t * inst; if (!m.receiveShadow) shadows.castersNotReceiving++; }
    if (m.receiveShadow) { shadows.receivers++; if (!m.castShadow) shadows.receiversNotCasting++; }

    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const name = mat.name || mat.type;
      if (name.startsWith('forge:')) {
        let u = materials[name];
        if (!u) {
          u = { type: mat.type, meshes: 0, instancedMeshes: 0, batchedMeshes: 0, instances: 0, tris: 0, cast: 0, receive: 0,
            transparent: mat.transparent, doubleSided: mat.side === THREE.DoubleSide, examples: [] };
          materials[name] = u;
        }
        u.meshes++;
        if ((m as THREE.InstancedMesh).isInstancedMesh) u.instancedMeshes++;
        if (batched) u.batchedMeshes++;
        u.instances += inst;
        u.tris += t * inst;
        if (m.castShadow) u.cast++;
        if (m.receiveShadow) u.receive++;
        const s = stem(m.name || '(unnamed)');
        if (u.examples.length < 6 && !u.examples.includes(s)) u.examples.push(s);

        if (name.startsWith('forge:terrain:') && !scannedGeo.has(m.geometry)) {
          scannedGeo.add(m.geometry);
          terrainGeos.push(scanTerrain(m, name, t));
        }
      } else {
        let n = nonForge.get(name);
        const node = mat as THREE.Material & { emissiveNode?: unknown; fragmentNode?: unknown };
        if (!n) {
          n = { name, type: mat.type, meshes: 0, tris: 0, transparent: mat.transparent, hasEmissiveNode: !!node.emissiveNode,
            hasFragmentNode: !!node.fragmentNode, examples: [] };
          nonForge.set(name, n);
        }
        n.meshes++;
        n.tris += t * inst;
        const s = stem(m.name || '(unnamed)');
        if (n.examples.length < 5 && !n.examples.includes(s)) n.examples.push(s);
      }
    }
    const pos = m.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (pos && !positionsChecked.has(m.geometry)) {
      positionsChecked.add(m.geometry);
      const a = pos.array as ArrayLike<number>;
      let bad = 0;
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) bad++;
      if (bad > 0) nonFinitePositions.push(`${m.name || '(unnamed)'}: ${bad} non-finite position components`);
      const nrm = m.geometry.attributes['normal'] as THREE.BufferAttribute | undefined;
      if (nrm) {
        const na = nrm.array as ArrayLike<number>;
        let nan = 0; let zero = 0;
        for (let i = 0; i + 2 < na.length; i += 3) {
          const x = na[i]!; const y = na[i + 1]!; const z = na[i + 2]!;
          if (!Number.isFinite(x + y + z)) nan++;
          else if (x * x + y * y + z * z < 0.25) zero++;
        }
        if (nan + zero > 0) badNormals.push(`${m.name || '(unnamed)'}: ${nan} NaN, ${zero} near-zero normals of ${nrm.count}`);
      }
    }
  });

  const missing = terrainGeos.filter((g) => !g.hasAWaterY).map((g) => g.mesh);
  const wrong = terrainGeos.filter((g) => g.hasAWaterY && g.itemSize !== 1).map((g) => g.mesh);
  const nonFinite = terrainGeos.filter((g) => g.nonFinite > 0).map((g) => `${g.mesh}: ${g.nonFinite}`);
  return {
    totals: { meshes, visibleMeshes, tris, instances: instancesTotal },
    materials,
    terrain: {
      meshes: terrainGeos.length, missingAWaterY: missing, wrongItemSize: wrong, nonFinite,
      mixedTris: terrainGeos.reduce((a, g) => a + g.mixedTris, 0), geos: terrainGeos,
    },
    nonFinitePositions,
    badNormals,
    nonForgeMaterials: [...nonForge.values()].sort((a, b) => b.tris - a.tris),
    lights,
    shadows,
    frustumCulledOff: culledOff,
    hiddenMeshes: hidden,
  };
}

function scanTerrain(m: THREE.Mesh, material: string, tris: number): TerrainGeoReport {
  const g = m.geometry;
  const a = g.attributes['aWaterY'] as THREE.BufferAttribute | undefined;
  const rep: TerrainGeoReport = {
    mesh: m.name || '(unnamed)', material, tris, hasAWaterY: !!a, itemSize: a?.itemSize ?? 0, count: a?.count ?? 0,
    off: 0, nonFinite: 0, min: Infinity, max: -Infinity, mixedTris: 0,
  };
  if (!a) return rep;
  const arr = a.array as ArrayLike<number>;
  for (let i = 0; i < a.count; i++) {
    const v = arr[i * a.itemSize]!;
    if (!Number.isFinite(v)) { rep.nonFinite++; continue; }
    if (v <= -999) { rep.off++; continue; }
    if (v < rep.min) rep.min = v;
    if (v > rep.max) rep.max = v;
  }
  if (rep.min === Infinity) { rep.min = 0; rep.max = 0; }
  // triangles mixing the -1000 sentinel with real heights: the wet band is garbage there
  const idx = g.index;
  const triCount = idx ? idx.count / 3 : a.count / 3;
  const at = (k: number): number => arr[(idx ? idx.getX(k) : k) * a.itemSize]!;
  for (let t = 0; t < triCount; t++) {
    const x = at(t * 3) <= -999; const y = at(t * 3 + 1) <= -999; const z = at(t * 3 + 2) <= -999;
    if (x !== y || y !== z) rep.mixedTris++;
  }
  return rep;
}

/** Cheap look at the rendered canvas: catches an all-black, all-white or magenta frame without a screenshot decoder. */
export interface ImageStats {
  width: number;
  height: number;
  meanLuma: number;
  /** fraction of pixels with luma below 6/255 */
  black: number;
  /** fraction above 250/255 on every channel */
  white: number;
  /** fraction of strongly magenta pixels (r,b high, g low): the classic missing-texture / NaN colour */
  magenta: number;
  /** fraction of pixels exactly equal to the corner pixel (a flat clear colour) */
  flat: number;
  /** 4x4 grid of mean luma, row-major, to see which area went dark */
  grid: number[];
}

let probe: HTMLCanvasElement | null = null;
export function imageStats(src: HTMLCanvasElement): ImageStats | null {
  try {
    probe ??= document.createElement('canvas');
    const w = 192;
    const h = Math.max(1, Math.round((192 * src.height) / Math.max(1, src.width)));
    probe.width = w; probe.height = h;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0; let black = 0; let white = 0; let mag = 0; let flat = 0;
    const g = new Float64Array(16); const gn = new Float64Array(16);
    const r0 = d[0]!; const g0 = d[1]!; const b0 = d[2]!;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = d[i]!; const gg = d[i + 1]!; const b = d[i + 2]!;
        const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
        sum += l;
        if (l < 6) black++;
        if (r > 250 && gg > 250 && b > 250) white++;
        if (r > 190 && b > 190 && gg < 70) mag++;
        if (r === r0 && gg === g0 && b === b0) flat++;
        const cell = Math.min(3, Math.floor((y / h) * 4)) * 4 + Math.min(3, Math.floor((x / w) * 4));
        g[cell]! += l; gn[cell]! += 1;
      }
    }
    const n = w * h;
    return {
      width: src.width, height: src.height, meanLuma: Math.round((sum / n) * 10) / 10,
      black: Math.round((black / n) * 1000) / 1000, white: Math.round((white / n) * 1000) / 1000,
      magenta: Math.round((mag / n) * 1000) / 1000, flat: Math.round((flat / n) * 1000) / 1000,
      grid: Array.from(g, (v, i) => Math.round((v / Math.max(1, gn[i]!)) * 10) / 10),
    };
  } catch {
    return null;
  }
}
