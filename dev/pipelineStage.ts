/**
 * Stand-in scenery for the pipeline dev page (the real tracks do not exist yet):
 * cliffs and fluted columns for shadows + AO, a puddled wet quay for SSR, emissive lamps for
 * bloom, transparent refractive water, and (Ironvale) rain streaks.
 */
import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, color, float, Fn, fract, max, mix, mx_fractal_noise_float, mx_noise_float,
  normalWorld, positionGeometry, positionWorld, sin, smoothstep, time, uniform, uv, vec3,
  attribute, normalize, cross, dFdx, dFdy, dot, sign, positionView, normalViewGeometry,
} from 'three/tsl';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRng } from '../src/core/math';
import { createDevWater, type DevWater } from './pipelineWater';

export interface Stage {
  scene: THREE.Scene;
  water: DevWater;
  boat: THREE.Group;
  boatPosition: THREE.Vector3;
  /** Named viewpoints: [eye, target, fov]. */
  views: Record<string, [THREE.Vector3, THREE.Vector3, number]>;
  update(t: number): void;
  dispose(): void;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ───────────────────────── geometry noise ─────────────────────────

function lattice(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const tx = f(x - ix), ty = f(y - iy), tz = f(z - iz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => lattice(ix + dx, iy + dy, iz + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), tx), l(c(0, 1, 0), c(1, 1, 0), tx), ty),
    l(l(c(0, 0, 1), c(1, 0, 1), tx), l(c(0, 1, 1), c(1, 1, 1), tx), ty), tz);
}

const fbm3 = (x: number, y: number, z: number) =>
  noise3(x, y, z) * 0.55 + noise3(x * 2.03, y * 2.03, z * 2.03) * 0.28 +
  noise3(x * 4.11, y * 4.11, z * 4.11) * 0.17;

/** A craggy limestone mass: displaced, ledged cylinder with a rounded crown. */
function cragGeometry(radius: number, height: number, seed: number, detail = 1): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radius * 0.72, radius * 1.08, height, Math.round(96 * detail), Math.round(72 * detail), false);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const s = seed * 17.13;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z);
    const h = y / height + 0.5;
    const a = Math.atan2(z, x);
    const big = fbm3(Math.cos(a) * 2.1 + s, h * 2.6, Math.sin(a) * 2.1) - 0.5;
    const ridge = 1 - Math.abs(fbm3(Math.cos(a) * 5.5 + s, h * 3.1, Math.sin(a) * 5.5) * 2 - 1);
    const fine = fbm3((x + s) * 0.45, y * 0.55, z * 0.45) - 0.5;
    const ledge = (noise3(s, y * 0.33, 0.5) - 0.5) * 0.13;
    const k = 1 + big * 0.62 + (ridge - 0.5) * 0.2 + fine * 0.14 + ledge;
    const crown = h > 0.86 ? 1 - Math.pow((h - 0.86) / 0.14, 2) * 0.42 : 1;
    if (r > 1e-3) {
      p.setXYZ(i, x * k * crown, y + (h > 0.99 ? big * radius * 0.7 : fine * 1.6), z * k * crown);
    } else {
      p.setY(i, y + big * radius * 0.5);
    }
  }
  geo.translate(0, height / 2, 0);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  const welded = mergeVertices(geo, 1e-3);
  geo.dispose();
  welded.computeVertexNormals();
  return welded;
}

function flutedColumnGeometry(radius: number, height: number, broken: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radius * 0.86, radius, height, 120, 40, false);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-3) continue;
    const a = Math.atan2(z, x);
    const flute = 1 - 0.085 * Math.pow(Math.abs(Math.sin(a * 10)), 0.55);
    const h = y / height + 0.5;
    const entasis = 1 + Math.sin(h * Math.PI) * 0.035;
    const drum = Math.abs(((h * 5) % 1) - 0.5) > 0.485 ? 0.975 : 1;
    const chip = 1 - Math.max(0, fbm3(x * 1.7 + seed, y * 1.7, z * 1.7) - 0.66) * 0.55;
    const k = flute * entasis * drum * chip;
    let ny = y;
    if (broken > 0 && h > 0.98) ny -= fbm3(x * 2 + seed, 0, z * 2) * broken;
    p.setXYZ(i, x * k, ny, z * k);
  }
  geo.translate(0, height / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

// ───────────────────────── materials ─────────────────────────

/** View-space normal perturbed by a world-space height field (screen-space derivatives). */
function bumped(height: THREE.Node<'float'>): THREE.Node<'vec3'> {
  const dpdx = dFdx(positionView);
  const dpdy = dFdy(positionView);
  const n = normalViewGeometry;
  const r1 = cross(dpdy, n);
  const r2 = cross(n, dpdx);
  const det = dot(dpdx, r1);
  const grad = r1.mul(dFdx(height)).add(r2.mul(dFdy(height))).mul(sign(det));
  return normalize(n.mul(abs(det)).sub(grad)) as unknown as THREE.Node<'vec3'>;
}

function rockMaterial(a: string, b: string, c: string, moss: string | null, wetBand = 1.5): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const n1 = mx_fractal_noise_float(positionWorld.mul(0.16), 4);
  const n2 = mx_fractal_noise_float(positionWorld.mul(0.9), 3);
  const strata = sin(positionWorld.y.mul(0.82).add(n1.mul(3.2)));
  let base: THREE.Node<'vec3'> = mix(color(a), color(b), smoothstep(-0.5, 0.7, strata));
  base = mix(base, color(c), smoothstep(0.05, 0.55, n1.add(n2.mul(0.45))));
  base = base.mul(float(1).add(n2.mul(0.22)));
  if (moss) {
    const up = smoothstep(0.55, 0.86, normalWorld.y.add(n2.mul(0.25)));
    const patches = smoothstep(0.12, 0.42, mx_fractal_noise_float(positionWorld.mul(0.11).add(7), 4));
    base = mix(base, color(moss).mul(n2.mul(0.5).add(1)), max(up.mul(smoothstep(2, 5, positionWorld.y)), patches.mul(smoothstep(9, 26, positionWorld.y)).mul(0.8)));
  }
  const wet = float(1).sub(smoothstep(wetBand * 0.4, wetBand, positionWorld.y.add(n1.mul(0.6))));
  m.colorNode = mix(base, base.mul(0.34), wet);
  m.roughnessNode = mix(float(0.92), float(0.28), wet);
  // craggy relief from a derivative bump: ledges plus pitted grain
  const relief = mx_fractal_noise_float(positionWorld.mul(vec3(0.42, 0.9, 0.42)), 4).mul(0.62)
    .add(mx_fractal_noise_float(positionWorld.mul(2.1), 3).mul(0.12));
  m.normalNode = bumped(relief);
  m.metalness = 0;
  return m;
}

function marbleMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const n = mx_fractal_noise_float(positionWorld.mul(vec3(0.55, 0.22, 0.55)), 4);
  const veins = smoothstep(0.08, 0.0, abs(sin(positionWorld.y.mul(0.7).add(positionWorld.x.mul(0.9)).add(n.mul(6.5)))));
  const grime = smoothstep(-0.1, 0.65, mx_fractal_noise_float(positionWorld.mul(1.3), 3));
  let base: THREE.Node<'vec3'> = mix(color('#e9e2d0'), color('#b9a789'), grime.mul(0.65));
  base = mix(base, color('#8d8577'), veins.mul(0.55));
  const wet = float(1).sub(smoothstep(0.35, 1.25, positionWorld.y.add(n.mul(0.35))));
  const algae = float(1).sub(smoothstep(-0.1, 0.5, positionWorld.y.add(n.mul(0.4))));
  base = mix(base, color('#4e6a3c'), algae.mul(0.7));
  m.colorNode = mix(base, base.mul(0.45), wet);
  m.roughnessNode = mix(float(0.52).add(n.mul(0.12)), float(0.16), wet);
  return m;
}

/** Wet paving with standing puddles: the SSR showcase. */
function wetFloorMaterial(stone: string, grout: string, tile: number, dryRough: number, wetness: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const cell = positionWorld.xz.div(tile);
  const g = abs(fract(cell).sub(0.5));
  const joint = smoothstep(0.468, 0.49, max(g.x, g.y));
  const variance = mx_noise_float(vec3(cell.floor().mul(7.31), 0.5));
  const puddle = smoothstep(wetness - 0.1, wetness + 0.06, mx_fractal_noise_float(vec3(positionWorld.xz.mul(0.17), 3.7), 4));
  const grain = mx_fractal_noise_float(positionWorld.mul(3.1), 3);
  const base = mix(color(stone).mul(variance.mul(0.2).add(grain.mul(0.22)).add(1)), color(grout), joint);
  m.colorNode = mix(base.mul(0.72), base.mul(0.34), puddle);
  m.roughnessNode = mix(float(dryRough).add(grain.mul(0.1)).add(joint.mul(0.2)), float(0.055), puddle);
  m.metalness = 0;
  return m;
}

function concreteMaterial(tone: string): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const n = mx_fractal_noise_float(positionWorld.mul(0.23), 4);
  const streak = smoothstep(0.12, 0.5, mx_fractal_noise_float(positionWorld.mul(vec3(0.55, 0.035, 0.55)), 4));
  const seams = smoothstep(0.49, 0.5, abs(fract(positionWorld.y.div(6)).sub(0.5)));
  let base: THREE.Node<'vec3'> = color(tone).mul(n.mul(0.5).add(1));
  base = mix(base, color('#14181c'), streak.mul(0.72));
  base = mix(base, color('#0c0e11'), seams.mul(0.7));
  const wet = float(1).sub(smoothstep(1.2, 3.2, positionWorld.y.add(n.mul(1.4))));
  m.colorNode = mix(base, base.mul(0.42), wet);
  m.roughnessNode = mix(mix(float(0.66), float(0.3), streak), float(0.14), wet);
  return m;
}

const std = (c: string, roughness: number, metalness: number) =>
  new THREE.MeshStandardNodeMaterial({ color: c, roughness, metalness });

function glow(c: string, intensity: number, flicker = false): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ color: '#000000', roughness: 0.6 });
  if (flicker) {
    const f = mx_noise_float(positionWorld.mul(2.3).add(vec3(0, time.mul(-3.1), 0))).mul(0.45).add(1);
    m.emissiveNode = color(c).mul(f.mul(intensity));
  } else {
    m.emissiveNode = color(c).mul(intensity);
  }
  return m;
}

// ───────────────────────── helpers ─────────────────────────

class Builder {
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  constructor(readonly scene: THREE.Scene) {}

  add<T extends THREE.Mesh>(mesh: T, parent: THREE.Object3D = this.scene, shadow = true): T {
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.geometries.add(mesh.geometry);
    this.materials.add(mesh.material as THREE.Material);
    parent.add(mesh);
    return mesh;
  }

  mesh(geo: THREE.BufferGeometry, mat: THREE.Material, p: THREE.Vector3, parent?: THREE.Object3D, shadow = true): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(p);
    return this.add(m, parent, shadow);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

function speedboat(b: Builder, hull: string, accent: string, thrust: string): THREE.Group {
  const boat = new THREE.Group();
  // lofted deep-V hull: cross sections from stern (+Z) to bow (-Z)
  const sections = 28;
  const ring = 9;
  const verts: number[] = [];
  const index: number[] = [];
  for (let s = 0; s <= sections; s++) {
    const t = s / sections;
    const z = 3.1 - t * 6.6;
    const taper = t < 0.45 ? 1 : Math.cos(((t - 0.45) / 0.55) * Math.PI * 0.5) ** 0.75;
    const w = Math.max(0.02, 1.25 * taper * (0.9 + 0.1 * Math.min(1, t * 4)));
    const deck = 0.55 + t * t * 0.22;
    const keel = -0.42 + Math.pow(Math.max(0, t - 0.55) / 0.45, 2) * 0.75;
    const profile: [number, number][] = [
      [0, keel], [w * 0.62, keel + 0.2], [w, 0.05], [w * 1.04, 0.3], [w * 0.8, deck],
      [w * 0.35, deck + 0.14 * taper], [0, deck + 0.18 * taper],
      [-w * 0.35, deck + 0.14 * taper], [-w * 0.8, deck],
    ];
    const rest: [number, number][] = [[-w * 1.04, 0.3], [-w, 0.05], [-w * 0.62, keel + 0.2]];
    for (const [x, y] of [...profile, ...rest]) verts.push(x, y, z);
  }
  const n = ring + 3;
  for (let s = 0; s < sections; s++) {
    for (let i = 0; i < n; i++) {
      const a = s * n + i, c = s * n + ((i + 1) % n), d = a + n, e = c + n;
      index.push(a, c, d, c, e, d);
    }
  }
  for (let i = 1; i < n - 1; i++) index.push(0, i + 1, i);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(index);
  const hullGeo = geo.toNonIndexed();
  geo.dispose();
  hullGeo.computeVertexNormals();
  const paint = new THREE.MeshPhysicalNodeMaterial({ color: hull, roughness: 0.32, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.04 });
  b.mesh(hullGeo, paint, v(0, 0, 0), boat);
  const stripe = std(accent, 0.22, 0.85);
  for (const side of [-1, 1]) {
    b.mesh(new THREE.BoxGeometry(0.09, 0.07, 3.8), stripe, v(side * 1.0, 0.57, 0.75), boat);
    const fin = b.mesh(new THREE.BoxGeometry(0.07, 0.55, 0.9), std('#15181d', 0.35, 0.6), v(side * 1.08, 0.86, 2.35), boat);
    fin.rotation.z = -side * 0.28;
    b.mesh(new THREE.CylinderGeometry(0.25, 0.3, 0.7, 28, 1, true).rotateX(Math.PI / 2), std('#b9c0c8', 0.28, 1), v(side * 0.5, 0.33, 3.25), boat);
    b.mesh(new THREE.CircleGeometry(0.2, 28), glow(thrust, 11), v(side * 0.5, 0.33, 3.5), boat, false);
    b.mesh(new THREE.BoxGeometry(0.05, 0.045, 2.2), glow(thrust, 3.2), v(side * 1.285, 0.28, 1.5), boat, false);
  }
  b.mesh(new THREE.BoxGeometry(1.35, 0.07, 0.05), glow('#ff3b2f', 5), v(0, 0.5, 3.13), boat, false);
  const canopy = b.mesh(new THREE.SphereGeometry(0.62, 48, 32), new THREE.MeshPhysicalNodeMaterial({ color: '#0b1a26', roughness: 0.06, metalness: 0.85, clearcoat: 1 }), v(0, 0.68, 0.15), boat);
  canopy.scale.set(0.9, 0.62, 2.1);
  b.mesh(new THREE.BoxGeometry(2.3, 0.07, 0.5), std('#101216', 0.3, 0.7), v(0, 1.14, 2.55), boat);
  boat.name = 'DevBoat';
  return boat;
}

// ───────────────────────── Solaris ─────────────────────────

export function buildSolaris(noise: THREE.Texture): Stage {
  const scene = new THREE.Scene();
  const b = new Builder(scene);
  const rng = createRng(11);

  const water = createDevWater({
    extinction: [0.42, 0.06, 0.03], inscatter: [0.004, 0.065, 0.098], foam: '#e8f7ff',
    amplitude: 0.62, detail: 0.55, roughness: 0.075,
  }, noise);
  scene.add(water.mesh);

  // sandy seabed with a sunken mosaic road
  const seabed = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const cell = positionWorld.xz.div(1.15);
  const g = abs(fract(cell).sub(0.5));
  const tileJoint = smoothstep(0.44, 0.48, max(g.x, g.y));
  const tileTone = mx_noise_float(vec3(cell.floor().mul(3.7), 1.1));
  const checker = mix(color('#c9b48a'), color('#3f7f86'), smoothstep(0.1, 0.2, tileTone));
  const road = float(1).sub(smoothstep(8, 10.5, abs(positionWorld.x.add(sin(positionWorld.z.mul(0.04)).mul(3)))));
  const sand = color('#d8c394').mul(mx_fractal_noise_float(positionWorld.mul(0.35), 4).mul(0.3).add(1));
  seabed.colorNode = mix(sand, mix(checker, color('#77654a'), tileJoint), road);
  b.mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), seabed, v(0, -4.6, -300), undefined, false);

  const limestone = rockMaterial('#d9c7a0', '#b99f76', '#8f7657', '#4d5c2c');
  const marble = marbleMaterial();
  const bronze = std('#8a6a3c', 0.34, 0.92);

  // port side: the villa cliff
  const cliffs: [number, number, number, number, number][] = [
    [-52, -14, 15, 38, 1], [-64, -56, 22, 55, 2], [-48, -104, 17, 34, 3], [-78, -150, 30, 74, 4],
    [-60, 30, 20, 30, 5], [62, -120, 18, 44, 6], [84, -186, 26, 62, 7], [58, -214, 12, 28, 8],
  ];
  for (const [x, z, r, h, s] of cliffs) {
    b.mesh(cragGeometry(r, h, s), limestone, v(x, -5, z));
  }
  // distant headlands for aerial perspective
  const far: [number, number, number, number][] = [
    [-420, -760, 120, 150], [-180, -1180, 170, 130], [330, -980, 140, 105], [640, -1500, 260, 190],
    [-760, -1500, 300, 240], [120, -2300, 380, 200], [900, -520, 190, 130],
  ];
  far.forEach(([x, z, r, h], i) => b.mesh(cragGeometry(r, h, 20 + i, 0.6), limestone, v(x, -8, z), undefined, false));

  // giant natural arch
  const archShape = new THREE.TorusGeometry(24, 5.4, 36, 90, Math.PI);
  const ap = archShape.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < ap.count; i++) {
    const x = ap.getX(i), y = ap.getY(i), z = ap.getZ(i);
    const k = (fbm3(x * 0.19, y * 0.19, z * 0.19) - 0.5) * 3.6;
    const len = Math.hypot(x, y) || 1;
    ap.setXYZ(i, x + (x / len) * k, y + (y / len) * k, z * (1 + k * 0.1));
  }
  const arch = archShape.toNonIndexed();
  archShape.dispose();
  arch.computeVertexNormals();
  const archMesh = b.mesh(arch, limestone, v(13, -2.5, -168));
  archMesh.rotation.y = 0.22;

  // the sunken colonnade: two rows of fluted columns, some broken
  const cap = new THREE.BoxGeometry(2.5, 0.42, 2.5);
  const echinus = new THREE.CylinderGeometry(1.12, 0.86, 0.5, 48);
  const plinth = new THREE.CylinderGeometry(1.35, 1.55, 0.55, 48);
  for (let i = 0; i < 9; i++) {
    for (const side of [-1, 1]) {
      const x = side * (11.5 + Math.sin(i * 0.7) * 0.8);
      const z = -6 - i * 12.5;
      const broken = rng() < 0.3 ? 1.2 + rng() : 0;
      const height = broken ? 6.5 + rng() * 5 : 14.2;
      b.mesh(flutedColumnGeometry(0.98, height, broken, i * 3 + side), marble, v(x, -4.6, z));
      b.mesh(plinth, marble, v(x, 0.05, z));
      if (!broken) {
        b.mesh(echinus, marble, v(x, -4.6 + height + 0.2, z));
        b.mesh(cap, marble, v(x, -4.6 + height + 0.65, z));
        if (i % 3 === 1 && i < 8) {
          b.mesh(new THREE.BoxGeometry(2.1, 1.15, 12.6), marble, v(x, -4.6 + height + 1.44, z - 6.2));
        }
      }
    }
  }
  // a fallen drum or two, half submerged
  for (let i = 0; i < 4; i++) {
    const drum = b.mesh(flutedColumnGeometry(0.95, 5.5, 0.9, 40 + i), marble,
      v((i % 2 ? 1 : -1) * (6.8 + rng() * 2.4), -0.55, -18 - i * 24));
    drum.rotation.set(Math.PI / 2 + (rng() - 0.5) * 0.25, 0, rng() * Math.PI);
  }

  // glossy wet marble quay on the starboard side
  const quay = wetFloorMaterial('#c8bda6', '#6e6452', 2.2, 0.44, 0.04);
  b.mesh(new THREE.BoxGeometry(26, 1.4, 78), quay, v(29, 0.15, -16));
  const quayEdge = rockMaterial('#cfc0a0', '#b4a07c', '#96825f', null, 0.9);
  b.mesh(new THREE.BoxGeometry(1.2, 1.7, 78), quayEdge, v(16.2, 0.1, -16));
  for (let i = 0; i < 7; i++) {
    const z = 16 - i * 10.5;
    // bronze braziers with live flame
    b.mesh(new THREE.CylinderGeometry(0.16, 0.34, 2.3, 20), bronze, v(18.3, 2.0, z));
    b.mesh(new THREE.CylinderGeometry(0.72, 0.28, 0.55, 28), bronze, v(18.3, 3.35, z));
    const flame = b.mesh(new THREE.SphereGeometry(0.42, 24, 18), glow('#ff8a1f', 9, true), v(18.3, 3.85, z), undefined, false);
    flame.scale.set(1, 1.45, 1);
    // whitewashed villas
    if (i % 2 === 0) {
      b.mesh(new THREE.BoxGeometry(6, 5 + (i % 4), 6.5), std('#efe7d8', 0.86, 0), v(37, 3.4 + (i % 4) * 0.5, z - 3));
      b.mesh(new THREE.ConeGeometry(5.2, 2.1, 4).rotateY(Math.PI / 4), std('#a8512e', 0.78, 0), v(37, 6.95 + (i % 4), z - 3));
      for (let w = 0; w < 3; w++) {
        b.mesh(new THREE.BoxGeometry(0.1, 1.25, 0.75), glow('#ffcf87', 2.4), v(33.93, 3.2, z - 5 + w * 2), undefined, false);
      }
    }
  }
  // solar-arch checkpoint buoys
  for (const [x, z, c] of [[-7.5, -24, '#17c4e0'], [7.5, -24, '#ffb21f'], [-8, -62, '#17c4e0'], [8, -62, '#ffb21f']] as const) {
    b.mesh(new THREE.CylinderGeometry(0.45, 0.62, 1.5, 24), std('#f0f2f4', 0.3, 0.2), v(x, 0.45, z));
    b.mesh(new THREE.SphereGeometry(0.34, 24, 18), glow(c, 7), v(x, 1.55, z), undefined, false);
  }

  const boat = speedboat(b, '#c01822', '#f4e6c4', '#16d8ff');
  const boatPosition = v(1.2, 0, -1.5);
  boat.position.copy(boatPosition);
  scene.add(boat);

  return {
    scene, water, boat, boatPosition,
    views: {
      chase: [v(-0.6, 3.5, 9.6), v(1.6, 1.9, -12), 68],
      sun: [v(-9, 2.5, 14), v(14, 5.5, -34), 70],
      colonnade: [v(-3.2, 2.1, -22), v(7, 3.4, -64), 66],
      quay: [v(21.5, 3.6, 21), v(23, 1.2, -14), 62],
      cliffs: [v(8, 6, 18), v(-34, 12, -48), 68],
      vista: [v(-4, 12, 26), v(10, 10, -140), 66],
      // sun tucked behind the starboard lintel: crepuscular shafts
      shafts: [v(2.8, 2.6, -11.4), v(13.1, 6.6, -26.1), 70],
      // looking down along the quay with the sun low behind: shadow and cascade check
      shadow: [v(38, 17, -78), v(18, 0, -20), 62],
    },
    update(t) {
      water.time.value = t;
      const bob = water.height(boatPosition.x, boatPosition.z, t);
      boat.position.y = boatPosition.y + bob * 0.8 + 0.12;
      boat.rotation.set(0.055 + Math.sin(t * 1.7) * 0.012, -0.07, Math.sin(t * 1.15) * 0.025, 'YXZ');
    },
    dispose() {
      water.dispose();
      b.dispose();
    },
  };
}

// ───────────────────────── Ironvale ─────────────────────────

function rainSheets(b: Builder, scene: THREE.Scene): void {
  const count = 5200;
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('normal', base.getAttribute('normal'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  geo.setIndex(base.getIndex());
  const seeds = new Float32Array(count * 4);
  const rng = createRng(77);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  geo.setAttribute('rainSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.forceSinglePass = true;
  const seed = attribute<'vec4'>('rainSeed', 'vec4');
  const box = uniform(new THREE.Vector3(46, 26, 46));
  mat.positionNode = Fn(() => {
    const fall = vec3(3.4, -23, 1.6);
    const home = seed.xyz.mul(box).add(fall.mul(time.mul(seed.w.mul(0.35).add(0.85))));
    const centre = cameraPosition.add(fract(home.sub(cameraPosition).div(box)).sub(0.5).mul(box));
    const axis = normalize(fall);
    const side = normalize(cross(centre.sub(cameraPosition), axis));
    return centre.add(side.mul(positionGeometry.x.mul(0.024))).add(axis.mul(positionGeometry.y.mul(1.15)));
  })();
  mat.colorNode = color('#b9d2ee').mul(0.85);
  const q = uv();
  const nearFade = smoothstep(2.5, 11, positionWorld.distance(cameraPosition));
  mat.opacityNode = float(1).sub(abs(q.x.sub(0.5)).mul(2)).mul(smoothstep(0, 0.5, q.y)).mul(float(1).sub(smoothstep(0.7, 1, q.y))).mul(0.42).mul(nearFade);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'DevRain';
  b.add(mesh, scene, false);
  mesh.receiveShadow = false;
}

export function buildIronvale(noise: THREE.Texture): Stage {
  const scene = new THREE.Scene();
  const b = new Builder(scene);
  const rng = createRng(23);

  const water = createDevWater({
    extinction: [0.55, 0.28, 0.35], inscatter: [0.0025, 0.014, 0.018], foam: '#8fa6ad',
    amplitude: 1.05, detail: 1.05, roughness: 0.12,
  }, noise);
  scene.add(water.mesh);
  const bed = std('#0b1114', 0.9, 0);
  b.mesh(new THREE.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), bed, v(0, -9, -300), undefined, false);

  const concrete = concreteMaterial('#5b6268');
  const darkConcrete = concreteMaterial('#3c434b');
  const gorge = rockMaterial('#4b545c', '#3a4148', '#272d33', '#22331f', 2.2);
  const rust = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.7 });
  rust.colorNode = mix(color('#3a3f45'), color('#6e3a1e'), smoothstep(-0.1, 0.45, mx_fractal_noise_float(positionWorld.mul(0.7), 4)));
  const steel = std('#2a3138', 0.38, 0.85);

  // the arch dam across the gorge
  const damZ = -168;
  const segments = 17;
  for (let i = 0; i < segments; i++) {
    const t = (i / (segments - 1)) * 2 - 1;
    const x = t * 150;
    const z = damZ + t * t * 56;
    const yaw = -Math.atan(t * 0.7);
    const seg = b.mesh(new THREE.BoxGeometry(19.4, 108, 11), i % 2 ? concrete : darkConcrete, v(x, 48, z));
    seg.rotation.y = yaw;
    const buttress = b.mesh(new THREE.BoxGeometry(3.4, 96, 7), concrete, v(x + 9.4, 38, z + 6.8));
    buttress.rotation.y = yaw;
    buttress.rotation.x = -0.045;
    b.mesh(new THREE.BoxGeometry(20, 3.2, 15), darkConcrete, v(x, 103.5, z + 1)).rotation.y = yaw;
    if (i % 2 === 0) {
      b.mesh(new THREE.BoxGeometry(0.5, 0.5, 0.4), glow('#ff9b26', 15), v(x, 106.5, z + 8.5), undefined, false);
    }
  }
  // spillway gates: crimson, with cyan turbine strips
  for (const gx of [-52, -17, 18, 53]) {
    const z = damZ + (gx / 150) ** 2 * 56 + 6.2;
    b.mesh(new THREE.BoxGeometry(16, 13, 1.2), rust, v(gx, 30, z + 0.4));
    b.mesh(new THREE.BoxGeometry(18, 1.2, 1.6), glow('#ff1a2b', 5.5), v(gx, 37.5, z + 0.8), undefined, false);
    for (const s of [-1, 1]) b.mesh(new THREE.BoxGeometry(0.3, 17, 0.3), glow('#00f0ff', 4.2), v(gx + s * 9.5, 28, z + 1.2), undefined, false);
    // falling water below the gate
    const fall = new THREE.MeshStandardNodeMaterial({ roughness: 0.35 });
    const streak = mx_fractal_noise_float(vec3(positionWorld.x.mul(0.85), positionWorld.y.mul(0.07).add(time.mul(1.3)), 0.5), 4);
    fall.colorNode = mix(color('#35505a'), color('#cfe0e4'), smoothstep(-0.2, 0.55, streak));
    fall.transparent = true;
    fall.opacityNode = smoothstep(-0.55, 0.25, streak).mul(0.85).add(0.12);
    const sheet = b.mesh(new THREE.PlaneGeometry(13, 25), fall, v(gx, 11, z + 4.4), undefined, false);
    sheet.rotation.x = -0.17;
  }
  for (let k = 0; k < 4; k++) {
    b.mesh(new THREE.BoxGeometry(300, 0.34, 0.34), glow('#00f0ff', 1.5), v(0, 52 + k * 15, damZ + 9.6), undefined, false).visible = k % 2 === 0;
  }

  // gorge walls
  const walls: [number, number, number, number, number][] = [
    [-76, -26, 24, 52, 31], [-92, -80, 30, 76, 32], [-118, -136, 36, 94, 33], [-70, 34, 22, 40, 34],
    [82, -38, 26, 58, 35], [102, -100, 32, 84, 36], [126, -150, 34, 92, 37], [74, 30, 20, 38, 38],
  ];
  for (const [x, z, r, h, s] of walls) b.mesh(cragGeometry(r, h, s), gorge, v(x, -9, z));
  for (const [x, z, r, h] of [[-300, -420, 120, 210], [280, -470, 140, 190], [40, -900, 300, 170]] as const) {
    b.mesh(cragGeometry(r, h, 61 + r, 0.6), gorge, v(x, -10, z), undefined, false);
  }

  // wet service quay
  const quay = wetFloorMaterial('#3d434a', '#1b1f24', 3.1, 0.46, -0.04);
  b.mesh(new THREE.BoxGeometry(30, 2.2, 104), quay, v(29.5, -0.25, -28));
  b.mesh(new THREE.BoxGeometry(1.1, 2.4, 104), concrete, v(14.2, -0.25, -28));
  const hazard = new THREE.MeshStandardNodeMaterial({ roughness: 0.42 });
  hazard.colorNode = mix(color('#d79b12'), color('#14161a'), smoothstep(0.46, 0.54, fract(positionWorld.z.add(positionWorld.y).mul(0.55))));
  b.mesh(new THREE.BoxGeometry(0.2, 0.35, 104), hazard, v(13.6, 0.82, -28));
  // brutalist retaining wall with drain pipes, port side
  for (let i = 0; i < 10; i++) {
    const z = 20 - i * 14;
    b.mesh(new THREE.BoxGeometry(5, 17 + (i % 3) * 3, 12.8), i % 2 ? concrete : darkConcrete, v(-29.5, 4, z));
    b.mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.2, 24).rotateZ(Math.PI / 2), rust, v(-26.4, 3.2, z - 4));
    b.mesh(new THREE.BoxGeometry(0.16, 0.42, 5.6), glow(i % 2 ? '#00f0ff' : '#ff9b26', i % 2 ? 5 : 6.5), v(-26.9, 6.6, z + 1), undefined, false);
  }
  // half-sunken pylons
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1;
    const z = -16 - i * 17;
    b.mesh(new THREE.CylinderGeometry(1.5, 1.75, 14, 40), concrete, v(side * (10.4 + rng() * 1.5), 0, z));
    b.mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.8, 40), hazard, v(side * (10.4), 7.1, z)).visible = false;
  }

  // sodium-vapour floodlight towers
  const lights: THREE.Light[] = [];
  const tower = (x: number, z: number, h: number, lit: boolean) => {
    for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
      b.mesh(new THREE.BoxGeometry(0.2, h, 0.2), steel, v(x + dx!, h / 2, z + dz!));
    }
    for (let y = 1.6; y < h; y += 2.2) {
      const brace = b.mesh(new THREE.BoxGeometry(2.25, 0.09, 0.09), steel, v(x, y, z + 0.8));
      brace.rotation.z = (Math.round(y / 2.2) % 2 ? 1 : -1) * 0.75;
    }
    b.mesh(new THREE.BoxGeometry(3.4, 1.5, 0.7), steel, v(x, h + 0.6, z));
    for (let i = 0; i < 4; i++) {
      b.mesh(new THREE.BoxGeometry(0.62, 0.8, 0.12), glow('#ff9b26', 17), v(x - 1.17 + i * 0.78, h + 0.6, z + 0.4), undefined, false);
    }
    if (lit) {
      // a floodlight bank thrown down and across the channel; flagged so it beams in the rain
      const lamp = new THREE.SpotLight('#ff9b26', 3800, 75, 0.46, 0.45, 1.8);
      lamp.position.set(x - Math.sign(x) * 0.4, h + 0.5, z + 0.9);
      lamp.target.position.set(x * 0.28, 0, z + 9);
      lamp.userData['volumetric'] = 1.15;
      scene.add(lamp, lamp.target);
      lights.push(lamp);
    } else {
      // an unlit-by-shading glow source: beam only (its light is too far away to matter)
      const haze = new THREE.PointLight('#ff9b26', 110, 22, 1.8);
      haze.position.set(x - Math.sign(x) * 0.4, h + 0.5, z + 1);
      haze.userData['volumetric'] = 0.8;
      scene.add(haze);
      lights.push(haze);
    }
  };
  tower(19.5, -12, 15, true);
  tower(20.5, -52, 17, true);
  tower(-22.5, -34, 18, true);
  tower(23, -92, 21, false);

  // gantry cranes
  for (const [cx, cz] of [[-46, -108], [52, -84]] as const) {
    for (const s of [-1, 1]) b.mesh(new THREE.BoxGeometry(1.3, 54, 1.3), rust, v(cx + s * 9, 22, cz));
    b.mesh(new THREE.BoxGeometry(34, 2.4, 2.4), rust, v(cx + (cx < 0 ? 6 : -6), 49, cz));
    b.mesh(new THREE.BoxGeometry(0.12, 18, 0.12), steel, v(cx + (cx < 0 ? 18 : -18), 39, cz));
    b.mesh(new THREE.SphereGeometry(0.5, 20, 14), glow('#ff1a2b', 12), v(cx, 51, cz), undefined, false);
  }

  // rotating crimson floodgate beacons
  const beaconHeads: THREE.Object3D[] = [];
  const beaconLight = new THREE.PointLight('#ff1a2b', 260, 55, 1.9);
  beaconLight.position.set(-18, 5.4, -20);
  beaconLight.userData['volumetric'] = 0.5;
  scene.add(beaconLight);
  lights.push(beaconLight);
  // the rotating floodgate beacon: a narrow crimson cone sweeping the mist
  const sweep = new THREE.SpotLight('#ff1a2b', 2200, 48, 0.2, 0.5, 1.8);
  sweep.position.set(-18, 5.6, -20);
  sweep.userData['volumetric'] = 1.6;
  scene.add(sweep, sweep.target);
  lights.push(sweep);
  for (const [x, y, z] of [[-18, 4.4, -20], [16, 1.9, 3], [16, 1.9, -33], [-26.2, 13, -52]] as const) {
    b.mesh(new THREE.CylinderGeometry(0.16, 0.2, 3.2, 14), steel, v(x, y - 1.7, z));
    const head = new THREE.Group();
    head.position.set(x, y, z);
    b.mesh(new THREE.SphereGeometry(0.3, 24, 16), glow('#ff1a2b', 13), v(0, 0, 0), head, false);
    scene.add(head);
    beaconHeads.push(head);
  }
  for (let i = 0; i < 12; i++) {
    b.mesh(new THREE.BoxGeometry(0.18, 0.1, 1.4), glow('#00f0ff', 5.5), v(14.9, 0.92, 18 - i * 8.4), undefined, false);
  }
  for (const [x, z] of [[-7.5, -26], [7.5, -26], [-8, -64], [8, -64]] as const) {
    b.mesh(new THREE.CylinderGeometry(0.5, 0.68, 1.4, 24), hazard, v(x, 0.35, z));
    b.mesh(new THREE.SphereGeometry(0.26, 20, 14), glow('#ff9b26', 9), v(x, 1.35, z), undefined, false);
  }

  rainSheets(b, scene);

  const boat = speedboat(b, '#c9ced6', '#ff7a18', '#ff7a18');
  const boatPosition = v(1.0, 0, -1.5);
  boat.position.copy(boatPosition);
  scene.add(boat);

  return {
    scene, water, boat, boatPosition,
    views: {
      chase: [v(-0.8, 3.5, 9.8), v(1.5, 2.8, -14), 70],
      dam: [v(-6, 5, 14), v(2, 30, -140), 66],
      quay: [v(23, 3.9, 20), v(21, 2.0, -22), 62],
      gorge: [v(4, 2.4, -18), v(-12, 8, -80), 68],
      vista: [v(8, 18, 30), v(-8, 28, -150), 66],
      // looking back down-gorge into open sky: cloud dome, twilight slit, forked lightning
      open: [v(3, 4.5, -8), v(-14, 24, 110), 72],
      // high over the quay: where the towers' lightning shadows must land
      shadow: [v(36, 19, 14), v(24, 0, -16), 62],
    },
    update(t) {
      water.time.value = t;
      const bob = water.height(boatPosition.x, boatPosition.z, t);
      boat.position.y = boatPosition.y + bob * 0.8 + 0.12;
      boat.rotation.set(0.065 + Math.sin(t * 2.1) * 0.02, -0.07, Math.sin(t * 1.4) * 0.04, 'YXZ');
      for (let i = 0; i < beaconHeads.length; i++) beaconHeads[i]!.rotation.y = t * 4 + i;
      beaconLight.intensity = 130 + 130 * Math.max(0, Math.sin(t * 4.2));
      const a = t * 2.4 + 0.6;
      sweep.target.position.set(-18 + Math.sin(a) * 10, 6.4, -20 + Math.cos(a) * 10);
      sweep.target.updateMatrixWorld();
    },
    dispose() {
      water.dispose();
      b.dispose();
      for (const l of lights) l.dispose();
    },
  };
}
