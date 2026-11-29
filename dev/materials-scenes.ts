/** Stand-in scenery for the materials preview page. */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialKind } from '../src/core/contracts';
import type { ForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import { MATERIAL_KINDS } from '../src/rendering/forge/kinds';
import { createRng } from '../src/core/math';

export interface DevView {
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

export interface DevScene {
  group: THREE.Group;
  views: Record<string, DevView>;
  labels: { text: string; at: THREE.Vector3 }[];
  /** Optional per-frame animation (moving instances / meshes). */
  animate?: (t: number) => void;
}

// ───────────────────────── geometry helpers ─────────────────────────

/** Adds the terrain contract attribute: local water height per vertex. */
/** ?dry=1 disables both water effects everywhere, for A/B comparison. */
const forceDry = typeof location !== 'undefined' && new URLSearchParams(location.search).get('dry') === '1';

export function withWaterY(geometry: THREE.BufferGeometry, waterY: number | ((x: number, y: number, z: number) => number)): THREE.BufferGeometry {
  if (forceDry) waterY = -1000;
  const pos = geometry.getAttribute('position');
  const data = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    data[i] = typeof waterY === 'number' ? waterY : waterY(pos.getX(i), pos.getY(i), pos.getZ(i));
  }
  geometry.setAttribute('aWaterY', new THREE.BufferAttribute(data, 1));
  return geometry;
}

function valueNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const n = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
  };
  return (x: number, y: number, octaves = 4) => {
    let s = 0, a = 0.5, f = 1;
    for (let o = 0; o < octaves; o++) {
      s += a * n(x * f, y * f);
      a *= 0.5;
      f *= 2.03;
    }
    return s;
  };
}

/** A cliff face looking toward +Z, benched and craggy, from below the water up to `top`. */
export function cliffGeometry(x0: number, x1: number, bottom: number, top: number, depth: number, seed: number): THREE.BufferGeometry {
  const noise = valueNoise(seed);
  const segX = Math.max(8, Math.round((x1 - x0) / 0.45));
  const segY = Math.max(8, Math.round((top - bottom) / 0.4));
  const geo = new THREE.PlaneGeometry(1, 1, segX, segY);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5;
    const v = pos.getY(i) + 0.5;
    const x = x0 + u * (x1 - x0);
    let y = bottom + v * (top - bottom);
    const bench = Math.floor((y + noise(x * 0.07, 3.1) * 3) / 4.6);
    const lean = -Math.max(0, y) * 0.22;
    let z = lean
      + noise(x * 0.075, y * 0.05) * depth
      + noise(x * 0.23, y * 0.16) * depth * 0.42
      + noise(x * 0.8, y * 0.9, 3) * 0.35
      - (bench % 3) * 0.55;
    // A rounded crown that rolls back into a plateau.
    const crown = Math.max(0, v - 0.9) / 0.1;
    z -= crown * crown * 7;
    y += crown * noise(x * 0.12, 9.3) * 2.2;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  geo.deleteAttribute('uv');
  return geo;
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.deleteAttribute('uv');
  g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

function cyl(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, seg = 28): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, false);
  g.deleteAttribute('uv');
  g.translate(x, y, z);
  return g;
}

/** Fluted Corinthian-ish column shaft. */
function fluted(radius: number, h: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius * 0.88, radius, h, 160, 8, false);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const a = Math.atan2(z, x);
    const k = 1 - 0.07 * Math.sqrt(Math.abs(Math.sin(a * 10)));
    pos.setX(i, x * k);
    pos.setZ(i, z * k);
  }
  g.deleteAttribute('uv');
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

function boulder(r: number, seed: number): THREE.BufferGeometry {
  const noise = valueNoise(seed);
  const g = new THREE.IcosahedronGeometry(r, 24);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 1 + noise((v.x / r) * 1.7 + 11, (v.y / r) * 1.7 + (v.z / r) * 1.3) * 0.38
      + noise((v.z / r) * 4.1, (v.x / r) * 4.1 - (v.y / r) * 3.3, 3) * 0.11;
    v.multiplyScalar(k);
    v.y *= 0.72;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // IcosahedronGeometry is non-indexed; weld so the normals come out smooth.
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const welded = weld(g);
  welded.computeVertexNormals();
  g.dispose();
  return welded;
}

function weld(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const map = new Map<string, number>();
  const verts: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let at = map.get(key);
    if (at === undefined) {
      at = verts.length / 3;
      map.set(key, at);
      verts.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    index.push(at);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  out.setIndex(index);
  return out;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalised = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const out = mergeGeometries(normalised, false);
  if (!out) throw new Error('merge failed');
  return out;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Translucent stand-in for the water surface (the real one belongs to the water package). */
export function waterPlane(w: number, d: number, x: number, z: number, opacity: number): THREE.Mesh {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: 0x0f8f96, roughness: 0.06, metalness: 0.0, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
  });
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, 0, z);
  m.renderOrder = 2;
  return m;
}

// ───────────────────────── swatch wall ─────────────────────────

export function swatchScene(lib: ForgeMaterialLibrary): DevScene {
  const group = new THREE.Group();
  const labels: DevScene['labels'] = [];
  const cols = 6;
  const stepX = 4.3;
  const stepY = 4.1;
  const slab = new THREE.BoxGeometry(3.7, 3.4, 0.4);
  const sphere = new THREE.SphereGeometry(0.85, 64, 40);
  const knob = new THREE.CylinderGeometry(0.42, 0.42, 1.5, 40);
  MATERIAL_KINDS.forEach((kind: MaterialKind, i) => {
    const cx = ((i % cols) - (cols - 1) / 2) * stepX;
    const cy = (1.5 - Math.floor(i / cols)) * stepY;
    const mat = lib.surface(kind);
    const a = mesh(slab, mat, group);
    a.position.set(cx, cy, 0);
    const b = mesh(sphere, mat, group);
    b.position.set(cx - 0.65, cy - 0.45, 1.2);
    const c = mesh(knob, mat, group);
    c.position.set(cx + 1.0, cy - 0.55, 0.95);
    c.rotation.set(0.35, 0, -0.25);
    labels.push({ text: kind, at: new THREE.Vector3(cx, cy + 1.62, 0.25) });
  });
  const back = mesh(new THREE.BoxGeometry(40, 24, 0.5), new THREE.MeshStandardNodeMaterial({ color: 0x1a2028, roughness: 0.9 }), group);
  back.position.set(0, 0, -1.2);
  return {
    group,
    labels,
    views: {
      swatch: { position: [0, 0, 30], target: [0, 0, 0], fov: 34 },
      swatchA: { position: [-7.5, 3.6, 13], target: [-6.6, 3.2, 0], fov: 36 },
      swatchB: { position: [6.2, 3.6, 13], target: [6.4, 3.2, 0], fov: 36 },
      swatchC: { position: [-7.5, -4.4, 13], target: [-6.6, -4.2, 0], fov: 36 },
      swatchD: { position: [6.2, -4.4, 13], target: [6.4, -4.2, 0], fov: 36 },
    },
  };
}

// ───────────────────────── cliff + quay with a waterline ─────────────────────────

export function cliffScene(lib: ForgeMaterialLibrary): DevScene {
  const group = new THREE.Group();
  // Headland: limestone, then rock, then mossy rock, all sharing a water line at y = 0.
  mesh(withWaterY(cliffGeometry(-62, -6, -7, 34, 5.5, 11), 0), lib.terrain('limestone'), group).position.z = -6;
  mesh(withWaterY(cliffGeometry(-92, -61, -7, 27, 6, 23), 0), lib.terrain('rock'), group).position.z = -4;
  mesh(withWaterY(cliffGeometry(40, 74, -7, 24, 5, 37), 0), lib.terrain('mossRock'), group).position.z = -7;
  const boulders: THREE.BufferGeometry[] = [];
  const rng = createRng(5);
  for (let i = 0; i < 14; i++) {
    const r = 0.9 + rng() * 2.4;
    const g = boulder(r, i + 3);
    g.rotateY(rng() * 6.28);
    g.translate(-58 + i * 3.9 + rng() * 2, -0.2 + rng() * 0.7, 3 + rng() * 5);
    boulders.push(g);
  }
  mesh(withWaterY(merged(boulders.slice(0, 9)), 0), lib.terrain('limestone'), group);
  mesh(withWaterY(merged(boulders.slice(9)), 0), lib.terrain('mossRock'), group);

  // Ashlar quay with steps.
  const quay: THREE.BufferGeometry[] = [box(18, 5.4, 6, 3, -1.1, -3)];
  for (let s = 0; s < 5; s++) quay.push(box(3.2, 0.42, 0.55 * (5 - s), 8.6, -0.55 + s * 0.42, 0.28 * (5 - s)));
  quay.push(box(18.6, 0.4, 6.4, 3, 1.8, -3));
  mesh(withWaterY(merged(quay), 0), lib.terrain('marble'), group);
  const columns: THREE.BufferGeometry[] = [];
  for (const x of [-3.6, 0.4, 4.4]) {
    const shaft = fluted(0.62, 6.4);
    shaft.translate(x, 5.2, -3.4);
    columns.push(shaft, box(1.7, 0.34, 1.7, x, 2.17, -3.4), box(1.55, 0.42, 1.55, x, 8.6, -3.4));
  }
  columns.push(box(10.2, 0.8, 1.9, 0.4, 9.2, -3.4));
  mesh(withWaterY(merged(columns), 0), lib.terrain('marble'), group);

  // Villas behind the quay.
  mesh(withWaterY(merged([box(6, 4.6, 5, -1, 4.3, -11), box(5, 7, 5, 6.5, 5.5, -13)]), 0), lib.terrain('plaster'), group);
  const roofA = new THREE.CylinderGeometry(0.01, 4.6, 2.2, 4, 1);
  roofA.deleteAttribute('uv');
  const roofFlat = roofA.toNonIndexed();
  roofFlat.computeVertexNormals();
  roofFlat.rotateY(Math.PI / 4);
  const r1 = roofFlat.clone().translate(-1, 7.7, -11);
  const r2 = roofFlat.clone().scale(0.92, 1, 0.92).translate(6.5, 10.1, -13);
  mesh(withWaterY(merged([r1, r2]), -1000), lib.terrain('terracotta'), group);

  // Industrial quay: concrete retaining wall, dark pier, steel and hazard fittings.
  mesh(withWaterY(box(15, 13, 3, 20.5, 2.5, -5), 0), lib.terrain('concrete'), group);
  mesh(withWaterY(merged([box(9, 4.2, 7, 33, -0.2, -2), box(2.4, 12, 2.4, 29.5, 4, 0.4)]), 0), lib.terrain('darkConcrete'), group);
  mesh(withWaterY(merged([cyl(1.05, 1.05, 9, 14.8, 1.4, 0.2), box(11, 0.5, 0.7, 20.5, 5.4, -3.25)]), 0), lib.terrain('rustSteel'), group);
  mesh(withWaterY(merged([cyl(0.75, 0.75, 8, 25.4, 1.0, -2.6)]), 0), lib.terrain('paintedSteel'), group);
  mesh(withWaterY(merged([box(11, 1.15, 0.35, 20.5, 2.45, -3.3), box(9.1, 0.8, 0.3, 33, 2.1, 1.65)]), 0), lib.terrain('hazard'), group);

  // Timber dock on piles.
  const dock: THREE.BufferGeometry[] = [];
  dock.push(box(13, 0.34, 5.2, 18.5, 0.95, 4.6));
  for (let i = 0; i < 6; i++) {
    for (const z of [2.4, 6.8]) dock.push(cyl(0.27, 0.3, 4.4, 12.8 + i * 2.28, -1.0, z, 18));
  }
  mesh(withWaterY(merged(dock), 0), lib.terrain('timber'), group);

  // Sea floor under it all.
  const floor = new THREE.PlaneGeometry(190, 80, 190, 80);
  floor.rotateX(-Math.PI / 2);
  floor.translate(-8, -5.2, 22);
  floor.deleteAttribute('uv');
  const n = valueNoise(91);
  const fp = floor.getAttribute('position');
  for (let i = 0; i < fp.count; i++) fp.setY(i, fp.getY(i) + n(fp.getX(i) * 0.09, fp.getZ(i) * 0.09) * 1.5);
  floor.computeVertexNormals();
  mesh(withWaterY(floor, 0), lib.terrain('sand'), group);

  group.add(waterPlane(220, 90, -8, 24, 0.34));
  return {
    group,
    labels: [],
    views: {
      cliff: { position: [-2, 9, 46], target: [-6, 5, -4], fov: 52 },
      cliffNear: { position: [-30, 4.2, 17], target: [-27, 3.4, -4], fov: 50 },
      waterline: { position: [-17, 2.1, 12.5], target: [-20, 0.9, -2], fov: 46 },
      quay: { position: [11, 5.2, 19], target: [2, 3, -3], fov: 50 },
      industrial: { position: [18, 4.6, 17], target: [23, 1.8, -2], fov: 52 },
      moss: { position: [47, 6, 18], target: [54, 4, -6], fov: 50 },
      cliffWide: { position: [-22, 22, 82], target: [-20, 8, -6], fov: 50 },
    },
  };
}

// ───────────────────────── seabed with caustics ─────────────────────────

export function seabedScene(lib: ForgeMaterialLibrary): DevScene {
  const group = new THREE.Group();
  const n = valueNoise(7);
  const floor = new THREE.PlaneGeometry(80, 80, 200, 200);
  floor.rotateX(-Math.PI / 2);
  floor.deleteAttribute('uv');
  const heightAt = (x: number, z: number) => {
    const flat = Math.max(0, 1 - Math.hypot(x, z) / 15);
    const shelf = -3.4 - Math.max(0, -z - 6) * 0.2 - Math.max(0, x - 14) * 0.24;
    return shelf + n(x * 0.11, z * 0.11) * 1.3 * (1 - Math.min(1, flat * 2.4)) + Math.max(0, z - 15) * 0.34;
  };
  const fp = floor.getAttribute('position');
  for (let i = 0; i < fp.count; i++) fp.setY(i, heightAt(fp.getX(i), fp.getZ(i)));
  floor.computeVertexNormals();
  mesh(withWaterY(floor, 0), lib.terrain('sand'), group);

  // Sunken temple floor and fallen columns.
  mesh(withWaterY(merged([box(12, 0.5, 12, 0, -3.35, 0)]), 0), lib.terrain('mosaic'), group);
  const ruins: THREE.BufferGeometry[] = [];
  for (const [x, z, h] of [[-5, -5, 5.6], [5, -5, 2.4], [-5, 5, 1.4], [5, 5, 3.9]] as const) {
    const s = fluted(0.66, h);
    s.translate(x, -3.1 + h / 2, z);
    ruins.push(s, box(1.8, 0.35, 1.8, x, -3.0, z));
  }
  const fallen = fluted(0.6, 5.2);
  fallen.rotateZ(Math.PI / 2);
  fallen.rotateY(0.5);
  fallen.translate(1.6, -2.55, 3.4);
  ruins.push(fallen);
  ruins.push(box(2.6, 1.0, 1.3, -2.6, -2.7, 3.9, 0.7), box(1.5, 0.8, 1.5, 6.9, -2.9, 0.4, 0.2));
  mesh(withWaterY(merged(ruins), 0), lib.terrain('marble'), group);

  const rocks: THREE.BufferGeometry[] = [];
  const rng = createRng(17);
  for (let i = 0; i < 16; i++) {
    const a = rng() * Math.PI * 2;
    const d = 10 + rng() * 11;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const g = boulder(0.7 + rng() * 1.9, 40 + i);
    g.translate(x, heightAt(x, z) + 0.3, z);
    rocks.push(g);
  }
  mesh(withWaterY(merged(rocks.slice(0, 10)), 0), lib.terrain('rock'), group);
  mesh(withWaterY(merged(rocks.slice(10)), 0), lib.terrain('limestone'), group);
  // A shallow shelf that breaks the surface: shows caustics -> waterline -> wet band -> dry.
  mesh(withWaterY(cliffGeometry(-26, 26, -9, 7, 2.6, 77), 0), lib.terrain('limestone'), group).position.z = -22;

  const water = waterPlane(80, 80, 0, 0, 0.16);
  group.add(water);
  return {
    group,
    labels: [],
    views: {
      seabed: { position: [10, 7.5, 15], target: [0, -3, -1], fov: 48 },
      mosaicTop: { position: [0.5, 8.6, 7.2], target: [0, -3.2, 0], fov: 48 },
      underwater: { position: [8.5, -0.9, 10], target: [-1.5, -3.1, -3], fov: 60 },
      shelf: { position: [6, 2.4, -7], target: [-2, -0.6, -22], fov: 52 },
    },
  };
}

// ───────────────────────── InstancedMesh and BatchedMesh ─────────────────────────

export function instanceScene(lib: ForgeMaterialLibrary): DevScene {
  const group = new THREE.Group();
  const rng = createRng(29);
  const ground = mesh(withWaterY(box(60, 1, 40, 0, -0.5, 0), -1000), lib.terrain('concrete'), group);
  ground.castShadow = false;
  const dummy = new THREE.Object3D();

  // InstancedMesh: crates with very different non-uniform scales (stretch test).
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const crates = new THREE.InstancedMesh(unit, lib.surface('timber'), 9);
  const sizes: [number, number, number][] = [[2, 2, 2], [7, 1.2, 1.6], [1.2, 5, 1.2], [3.5, 3.5, 0.5], [1, 1, 6], [2.6, 1.4, 2.6], [0.8, 0.8, 0.8], [5, 0.5, 3], [1.6, 2.8, 1.6]];
  sizes.forEach((s, i) => {
    dummy.position.set(-17 + (i % 5) * 4.6, s[1] / 2, -3 - Math.floor(i / 5) * 5.4);
    dummy.rotation.set(0, (rng() - 0.5) * 1.4, 0);
    dummy.scale.set(...s);
    dummy.updateMatrix();
    crates.setMatrixAt(i, dummy.matrix);
  });
  crates.castShadow = crates.receiveShadow = true;
  group.add(crates);

  const drum = new THREE.CylinderGeometry(0.75, 0.75, 2, 36);
  for (const [kind, z] of [['paintedSteel', 4.2], ['hazard', 6.6], ['rustSteel', 9]] as const) {
    const inst = new THREE.InstancedMesh(drum, lib.surface(kind), 6);
    for (let i = 0; i < 6; i++) {
      const k = 0.7 + rng() * 0.6;
      dummy.position.set(-17 + i * 2.7, k, z);
      dummy.rotation.set(0, rng() * 6.28, 0);
      dummy.scale.set(k, k, k);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.castShadow = inst.receiveShadow = true;
    group.add(inst);
  }

  // BatchedMesh: several geometries, one material per batch, random rotation + non-uniform scale.
  const parts = [
    new THREE.BoxGeometry(1.6, 1.6, 1.6), new THREE.SphereGeometry(1, 40, 24),
    new THREE.CylinderGeometry(0.6, 0.8, 2.2, 28), new THREE.TorusKnotGeometry(0.7, 0.26, 140, 20),
  ];
  (['marble', 'concrete', 'limestone'] as const).forEach((kind, row) => {
    const totalV = parts.reduce((s, g) => s + g.getAttribute('position').count, 0);
    const totalI = parts.reduce((s, g) => s + (g.index?.count ?? 0), 0);
    const batch = new THREE.BatchedMesh(8, totalV, totalI, lib.surface(kind));
    const ids = parts.map((g) => batch.addGeometry(g));
    for (let i = 0; i < 6; i++) {
      const inst = batch.addInstance(ids[i % 4]);
      const sx = i === 4 ? 2.4 : 1;
      const sy = i === 5 ? 1.9 : 1;
      dummy.position.set(2.5 + i * 3.1, 1.2 * sy + 0.2, -6 + row * 5.2);
      dummy.rotation.set(rng() * 0.5, rng() * 6.28, rng() * 0.35);
      dummy.scale.set(sx, sy, 1);
      dummy.updateMatrix();
      batch.setMatrixAt(inst, dummy.matrix);
    }
    batch.castShadow = batch.receiveShadow = true;
    group.add(batch);
  });

  // A plain Mesh with a strongly non-uniform scale and a moving mesh.
  const stretched = mesh(unit.clone(), lib.surface('plaster'), group);
  stretched.position.set(2, 1.2, 11);
  stretched.scale.set(9, 2.4, 0.8);
  const beam = mesh(unit.clone(), lib.surface('hazard'), group);
  beam.position.set(13, 0.7, 10.5);
  beam.scale.set(8, 1.3, 1.3);
  const mover = mesh(new THREE.TorusKnotGeometry(1.1, 0.38, 180, 24), lib.surface('bronze'), group);
  mover.position.set(-1.5, 4.6, 2);

  // Foliage clumps and canvas banners.
  const leafGeo = boulder(1.4, 5);
  const trees = new THREE.InstancedMesh(leafGeo, lib.surface('foliage'), 5);
  for (let i = 0; i < 5; i++) {
    dummy.position.set(9 + i * 3.2 + rng(), 1.1, -12 + rng() * 2);
    dummy.rotation.set(0, rng() * 6, 0);
    dummy.scale.set(1, 1.1 + rng() * 0.6, 1);
    dummy.updateMatrix();
    trees.setMatrixAt(i, dummy.matrix);
  }
  trees.castShadow = trees.receiveShadow = true;
  group.add(trees);
  const flag = new THREE.PlaneGeometry(2.2, 3.4, 24, 32);
  const fp = flag.getAttribute('position');
  for (let i = 0; i < fp.count; i++) fp.setZ(i, Math.sin(fp.getX(i) * 3.1 + fp.getY(i)) * 0.18);
  flag.computeVertexNormals();
  (['canvasCyan', 'canvasGold'] as const).forEach((kind, i) => {
    const m = mesh(flag, lib.surface(kind), group);
    m.position.set(-9 + i * 2.8, 3.8, 1.4);
    m.rotation.y = 0.25 - i * 0.5;
  });
  // Emissive markers (must show up in the emissive G-buffer only).
  for (const [i, c] of (['#ff9b26', '#ff1a2b', '#00f0ff'] as const).entries()) {
    const bulb = mesh(new THREE.SphereGeometry(0.42, 24, 16), lib.emissive(c, 6), group);
    bulb.position.set(-14 + i * 3, 0.75, 13.2);
    bulb.castShadow = false;
  }

  return {
    group,
    labels: [
      { text: 'InstancedMesh (non-uniform scales)', at: new THREE.Vector3(-8, 5.8, -4) },
      { text: 'BatchedMesh x3', at: new THREE.Vector3(10, 5.6, -5) },
      { text: 'Mesh scale 9 x 2.4 x 0.8', at: new THREE.Vector3(2, 2.9, 11) },
    ],
    views: {
      instances: { position: [3, 15, 28], target: [-0.5, 0.5, 0], fov: 48 },
      instancesNear: { position: [-3, 5, 14], target: [-6, 1.4, 0], fov: 50 },
      batched: { position: [12, 7.5, 12], target: [10, 1, -1.5], fov: 48 },
    },
    animate: (t) => {
      mover.rotation.set(t * 0.4, t * 0.55, 0);
    },
  };
}

// ───────────────────────── review: walls at any heading, any elevation ─────────────────────────

export interface WallOptions {
  /** Heading of the whole rig, degrees. Camera and sun rotate with it, so only the projection changes. */
  yawDeg: number;
  kinds: MaterialKind[];
  panelWidth: number;
  height: number;
  /** World height of the water line (elevated reservoirs, aqueducts). */
  waterY: number;
  /** World offset applied to the whole rig (large-coordinate precision check). */
  offset: [number, number, number];
}

/** Flat vertical panels: the worst case for tiling repetition and projection degeneracies. */
export function wallScene(lib: ForgeMaterialLibrary, o: WallOptions): DevScene {
  const group = new THREE.Group();
  const labels: DevScene['labels'] = [];
  const yaw = THREE.MathUtils.degToRad(o.yawDeg);
  const total = o.kinds.length * o.panelWidth;
  const origin = new THREE.Vector3(...o.offset).add(new THREE.Vector3(0, o.waterY, 0));
  const rotate = (x: number, y: number, z: number): [number, number, number] => {
    const v = new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(origin);
    return [v.x, v.y, v.z];
  };
  o.kinds.forEach((kind, i) => {
    const w = o.panelWidth - 0.25;
    const g = new THREE.PlaneGeometry(w, o.height, Math.ceil(w), Math.ceil(o.height * 2));
    g.deleteAttribute('uv');
    g.translate(-total / 2 + (i + 0.5) * o.panelWidth, o.height / 2 - 1.5, 0);
    g.rotateY(yaw);
    g.translate(origin.x, origin.y, origin.z);
    mesh(withWaterY(g, o.waterY), lib.terrain(kind), group);
    labels.push({ text: kind, at: new THREE.Vector3(...rotate(-total / 2 + (i + 0.5) * o.panelWidth, o.height - 2, 0.1)) });
  });
  const mid = o.height / 2 - 1.5;
  const fit = Math.max(total / 1.78, o.height) * 1.62;
  return {
    group,
    labels,
    views: {
      wall: { position: rotate(0, mid, fit), target: rotate(0, mid, 0), fov: 36 },
      wallNear: { position: rotate(-total * 0.2, 3.2, 9), target: rotate(-total * 0.2, 2.4, 0), fov: 46 },
    },
  };
}
