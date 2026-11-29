/**
 * Stand-ins for the packages that do not exist yet, only for dev/water.html: a cloudy sky that
 * doubles as the environment map, a patterned seabed and pillars (to judge refraction), cliff
 * walls (shore foam), and a fleet of kinematic boats that float on the CPU WaterField.
 */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { BOATS } from '../src/boats/boatCatalog';
import { createRng, saturate, smoothstep } from '../src/core/math';
import { createBoatState } from '../src/core/state';
import {
  createTrackCursor, createTrackSample, createWaterSample, type BoatState, type EnvironmentSpec,
  type TrackLayout,
} from '../src/core/types';
import { createTestLayout } from '../src/tracks/testTrack';
import type { TrackSpline } from '../src/tracks/TrackSpline';
import type { WaterField } from '../src/water/AnalyticalWaves';
import { periodicFbm, sunDirectionFromSpec } from '../src/water/WaterTextures';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = TSL as any;

export interface DevLayoutOptions {
  /** Lift the plateau to +72 m so the horizon must carry on under an elevated reservoir. */
  reservoir: boolean;
}

/** The test course with shallows, open-sea sections and (optionally) a +72 m reservoir. */
export function createDevLayout(options: DevLayoutOptions): TrackLayout {
  const layout = createTestLayout();
  const main = layout.branches[0]!;
  for (const p of main.points) {
    const startStraight = p.x > -40 && p.z > -130;
    p.depth = startStraight ? 3.4 : p.z < -540 ? 9 : 13;
    if (p.z < -530) p.wall = 'open';
    else if (p.x < -250 && p.z > -530 && p.z < 60) p.wall = 'soft';
    else if (p.z > 60) p.wall = 'open';
    else p.wall = 'hard';
    // A river current down the return straight exercises the dual-phase flow maps.
    if (p.x < -250 && p.z > -400 && p.z < -100) p.flow = 5.5;
  }
  if (options.reservoir) {
    for (const p of main.points) {
      if (p.x > -40 && p.z <= -200 && p.z >= -240) p.y = 24;
      if (p.x > -40 && p.z <= -330 && p.z >= -430) p.y = 72;
    }
    const top = main.points.find((p) => p.x === 0 && p.z === -420);
    if (top) top.z = -385;
    for (const p of layout.branches[1]!.points) p.y *= 1;
  }
  return layout;
}

// ───────────────────────── sky ─────────────────────────

function valueNoise(x: number, y: number): number {
  return periodicFbm(((x / 64) % 1 + 1) % 1, ((y / 64) % 1 + 1) % 1, 64, 64, 1, 313);
}

function fbm2(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f + i * 7.31, y * f - i * 3.17);
    norm += amp;
    amp *= 0.54;
    f *= 2.03;
  }
  return sum / norm;
}

/** HDR equirect: gradient, sun and clouds (cumulus when clear, a heavy deck in storms). */
export function createDevSky(env: EnvironmentSpec, width = 1024, height = 512): THREE.DataTexture {
  const data = new Uint16Array(width * height * 4);
  const sun = sunDirectionFromSpec(env);
  const sunCol = new THREE.Color(env.sunColor);
  const fog = new THREE.Color(env.fogColor);
  const zenith = new THREE.Color(env.storm ? '#101a2a' : '#1759ad');
  const mid = new THREE.Color(env.storm ? '#1f2d40' : '#4f9be0');
  const horizon = env.storm ? fog.clone().multiplyScalar(1.7) : fog.clone().lerp(new THREE.Color('#ffe3bd'), 0.22);
  const cloudDark = new THREE.Color(env.storm ? '#0c121c' : '#93a9c8');
  const cloudLight = new THREE.Color(env.storm ? '#56687f' : '#fff3e2');
  const c = new THREE.Color();
  const cloud = new THREE.Color();
  for (let j = 0; j < height; j++) {
    const el = ((j + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(el);
    const cosEl = Math.cos(el);
    for (let i = 0; i < width; i++) {
      const az = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      const x = cosEl * Math.cos(az);
      const z = cosEl * Math.sin(az);
      const up = Math.max(0, y);
      c.copy(horizon).lerp(mid, smoothstep(0.0, 0.22, up)).lerp(zenith, smoothstep(0.18, 0.85, up));
      const cosSun = Math.max(0, x * sun.x + y * sun.y + z * sun.z);
      const strength = env.storm ? 0.1 : 1;
      const halo = Math.pow(cosSun, 6) * 0.1 + Math.pow(cosSun, 60) * 0.5 + Math.pow(cosSun, 700) * 2.4;
      c.r += sunCol.r * halo * strength;
      c.g += sunCol.g * halo * strength;
      c.b += sunCol.b * halo * strength;
      if (y > -0.02) {
        const proj = 1 / (up + 0.13);
        const px = x * proj * 2.1;
        const pz = z * proj * 2.1;
        const warp = fbm2(px * 0.7 + 11, pz * 0.7 - 4, 3) - 0.5;
        const n = fbm2(px + warp * 1.6, pz + warp * 1.3, 6);
        const coverage = env.storm
          ? smoothstep(0.3, 0.62, n) * 0.96
          : smoothstep(0.53, 0.72, n) * 0.92;
        if (coverage > 0.001) {
          const nSun = fbm2(px + sun.x * 0.16 + warp * 1.6, pz + sun.z * 0.16 + warp * 1.3, 5);
          const lit = saturate((n - nSun) * 5.5 + 0.45 + Math.pow(cosSun, 5) * 0.35);
          cloud.copy(cloudDark).lerp(cloudLight, env.storm ? lit * lit : lit);
          if (!env.storm) cloud.multiplyScalar(0.92 + Math.pow(cosSun, 12) * 1.4);
          c.lerp(cloud, coverage * smoothstep(0.0, 0.09, y + 0.02));
        }
      }
      if (!env.storm) {
        // The disc itself, drawn over thin cloud so there is always something to glitter.
        const disc = smoothstep(0.99994, 0.999975, cosSun);
        c.r += sunCol.r * disc * 38;
        c.g += sunCol.g * disc * 36;
        c.b += sunCol.b * disc * 30;
      }
      if (y < 0) c.lerp(fog.clone().multiplyScalar(env.storm ? 0.5 : 0.42), smoothstep(0, 0.12, -y));
      const o = (j * width + i) * 4;
      data[o] = THREE.DataUtils.toHalfFloat(Math.min(c.r, 64));
      data[o + 1] = THREE.DataUtils.toHalfFloat(Math.min(c.g, 64));
      data[o + 2] = THREE.DataUtils.toHalfFloat(Math.min(c.b, 64));
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ───────────────────────── terrain stand-ins ─────────────────────────

/** Sand with ripple bands; a bright mosaic floor under the start straight, to show refraction. */
function seabedMaterial(storm: boolean): THREE.Material {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = T.positionWorld;
  const tile = T.vec2(p.x, p.z).div(2.4);
  const cell = T.floor(tile);
  const checker = T.mod(cell.x.add(cell.y), 2);
  const grout = T.smoothstep(0.44, 0.49, T.max(T.abs(T.fract(tile.x).sub(0.5)), T.abs(T.fract(tile.y).sub(0.5))));
  const marble = T.mix(T.color('#e8dcc0'), T.color('#2f8f93'), checker);
  const band = T.step(T.abs(T.fract(p.z.div(19)).sub(0.5)), 0.06);
  const mosaic = T.mix(T.mix(marble, T.color('#b5603a'), band), T.color('#6d6455'), grout);
  const ripple = T.sin(p.x.mul(2.1).add(T.sin(p.z.mul(0.37)).mul(3))).mul(0.5).add(0.5);
  const noise = T.mx_noise_float(T.vec3(p.x.mul(0.09), 0, p.z.mul(0.09)));
  const weed = T.smoothstep(0.15, 0.55, T.mx_noise_float(T.vec3(p.x.mul(0.045), 3, p.z.mul(0.045))));
  const sand = T.mix(T.color('#d9c38f'), T.color('#a58a5c'), ripple.mul(0.35).add(noise.mul(0.4)));
  const floorColor = T.mix(sand, T.color('#3c5a3a'), weed.mul(0.75));
  const inStart = T.smoothstep(-128, -108, p.z).mul(T.step(-48, p.x)).mul(T.step(p.z, 60));
  const albedo = T.mix(floorColor, mosaic, inStart);
  m.colorNode = storm ? albedo.mul(0.45) : albedo;
  m.roughness = 0.92;
  return m;
}

function rockMaterial(storm: boolean): THREE.Material {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = T.positionWorld;
  const strata = T.sin(p.y.mul(2.6).add(T.mx_noise_float(p.mul(0.21)).mul(3))).mul(0.5).add(0.5);
  const grain = T.mx_noise_float(p.mul(0.9)).mul(0.5).add(0.5);
  const dry = storm
    ? T.mix(T.color('#39424a'), T.color('#5b646b'), strata.mul(grain))
    : T.mix(T.color('#a4855c'), T.color('#e3d2ac'), strata.mul(0.7).add(grain.mul(0.3)));
  const wet = T.smoothstep(1.6, 0.2, p.y);
  m.colorNode = T.mix(dry, dry.mul(0.45), wet);
  m.roughnessNode = T.mix(T.float(0.9), T.float(0.3), wet);
  m.flatShading = true;
  return m;
}

function marbleMaterial(storm: boolean): THREE.Material {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = T.positionWorld;
  const local = T.positionLocal;
  const flute = T.abs(T.sin(T.atan(local.z, local.x).mul(9))).mul(0.25).add(0.75);
  const vein = T.smoothstep(0.35, 0.6, T.abs(T.mx_noise_float(p.mul(0.55))));
  const base = storm
    ? T.mix(T.color('#62696f'), T.color('#3a4046'), vein)
    : T.mix(T.color('#efe8d6'), T.color('#b9a98a'), vein.mul(0.6));
  const wet = T.smoothstep(1.2, 0.1, p.y);
  m.colorNode = base.mul(flute).mul(T.mix(T.float(1), T.float(0.5), wet));
  m.roughness = 0.42;
  return m;
}

function stripGeometry(
  rows: number, columns: number, vertex: (r: number, c: number, out: THREE.Vector3) => void,
  flip = false,
): THREE.BufferGeometry {
  const pos = new Float32Array(rows * columns * 3);
  const v = new THREE.Vector3();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      vertex(r, c, v);
      pos.set([v.x, v.y, v.z], (r * columns + c) * 3);
    }
  }
  const index: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = a + columns;
      const e = d + 1;
      if (flip) index.push(a, d, b, b, d, e);
      else index.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function createDevTerrain(spline: TrackSpline, layout: TrackLayout, storm: boolean): THREE.Group {
  const group = new THREE.Group();
  const sand = seabedMaterial(storm);
  const rock = rockMaterial(storm);
  const marble = marbleMaterial(storm);
  const q = createTrackSample();
  const rng = createRng(5);

  for (let b = 0; b < spline.branchCount; b++) {
    const length = spline.length(b);
    const rows = Math.ceil(length / 5) + 1;
    const columns = 29;
    const bed = stripGeometry(rows, columns, (r, c, out) => {
      const s = (r / (rows - 1)) * length;
      spline.sampleAt(b, s, 0, q);
      const margin = b === 0 ? 22 : 3;
      const u = ((c / (columns - 1)) * 2 - 1) * (q.halfWidth + margin);
      spline.sampleAt(b, s, u, q);
      const bump = Math.sin(s * 0.23 + u * 0.31) * 0.22 + Math.sin(s * 0.071 - u * 0.17) * 0.35;
      const drop = b === 0 ? smoothstep(q.halfWidth + 6, q.halfWidth + 22, Math.abs(u)) * 7 : 0;
      const depth = b === 0 ? q.depth : 4;
      out.set(q.cx + q.rx * u, q.y - depth - drop + (q.depth < 5 ? bump * 0.15 : bump) - b * 0.05, q.cz + q.rz * u);
    });
    group.add(new THREE.Mesh(bed, sand));

    // Cliff walls just outside hard sections: they give refraction and shoreline foam something real.
    const nodes = spline.samples(b);
    for (const side of [1, -1]) {
      let run: number[] = [];
      const flush = (): void => {
        if (run.length > 6) {
          const list = run;
          const wall = stripGeometry(list.length, 6, (r, c, out) => {
            const node = nodes[list[r]!]!;
            const jag = periodicFbm((list[r]! / 64) % 1, c / 6, 16, 6, 3, 71 + b + side);
            const offsets = [-0.9, 0.05, 0.5, 1.1, 2.4, 9];
            const heights = [-node.depth - 1, -0.7, 1.5 + jag * 2, 3.5 + jag * 5, 4.5 + jag * 5.5, 3 + jag * 3];
            const u = side * (node.w + 1.6 + offsets[c]! + (jag - 0.5) * 2.6);
            out.set(node.x + node.rx * u, node.y + heights[c]!, node.z + node.rz * u);
          }, side < 0);
          group.add(new THREE.Mesh(wall, rock));
        }
        run = [];
      };
      for (let i = 0; i < nodes.length; i += 1) {
        // Left side stays open along the start straight so the sun and the horizon are visible.
        const allowed = nodes[i]!.wall === 'hard' && (b === 0 ? side > 0 || nodes[i]!.s > 150 : true);
        if (allowed) run.push(i);
        else flush();
      }
      flush();
    }
  }

  // Colonnade: standing, broken and toppled columns in the shallows.
  const column = new THREE.CylinderGeometry(1, 1.12, 1, 28, 1);
  const cap = new THREE.BoxGeometry(2.9, 0.5, 2.9);
  const spots: [number, number, number][] = [
    [26, -19, 7.5], [26, 21, 6], [46, -21, 5], [46, 19, 1.1], [64, -17, 0.45], [66, 23, 7],
    [86, -22, 6.5], [88, 18, 3.2], [104, -16, 1.6], [112, 24, 6.8], [14, -24, 4], [4, 25, 5.4],
  ];
  const p = new THREE.Vector3();
  for (const [s, u, above] of spots) {
    spline.positionAt(0, s, u, 0, p);
    const h = above + 4.2;
    const mesh = new THREE.Mesh(column, marble);
    mesh.scale.set(1.05, h, 1.05);
    mesh.position.set(p.x, p.y - 4.2 + h / 2, p.z);
    group.add(mesh);
    if (above > 4.5) {
      const top = new THREE.Mesh(cap, marble);
      top.position.set(p.x, p.y + above + 0.25, p.z);
      group.add(top);
    }
  }
  // Fallen drums just under the surface.
  for (let i = 0; i < 16; i++) {
    spline.positionAt(0, 12 + i * 7.3, (i % 2 ? 1 : -1) * (5 + rng() * 12), -2.4 - rng() * 0.6, p);
    const drum = new THREE.Mesh(column, marble);
    drum.scale.set(0.9, 2 + rng() * 3, 0.9);
    drum.position.copy(p);
    drum.rotation.set(Math.PI / 2, 0, rng() * Math.PI);
    group.add(drum);
  }
  for (const o of layout.obstacles) {
    spline.positionAt(o.branch, o.s, o.u, 0, p);
    const mesh = new THREE.Mesh(column, marble);
    mesh.scale.set(o.radius, o.height + 6, o.radius);
    mesh.position.set(p.x, p.y + o.height / 2 - 3, p.z);
    group.add(mesh);
  }

  // Sea stacks out in the open water and rocks on the bed.
  const stone = new THREE.IcosahedronGeometry(1, 1);
  const stacks: [number, number, number, number][] = [
    [-150, -745, 15, 34], [-262, -712, 7, 14], [-52, -735, 9, 22], [-470, -230, 22, 46],
    [-500, 90, 14, 24], [-180, 330, 18, 30], [-620, -640, 40, 80], [190, -760, 34, 62],
    [-760, 160, 55, 90], [260, 420, 48, 70],
  ];
  for (const [x, z, r, h] of stacks) {
    const mesh = new THREE.Mesh(stone, rock);
    mesh.scale.set(r, h, r * 0.82);
    mesh.position.set(x, h * 0.18, z);
    mesh.rotation.set(rng() * 0.2, rng() * 3, rng() * 0.2);
    group.add(mesh);
  }
  for (let i = 0; i < 240; i++) {
    const s = rng() * spline.mainLength;
    spline.sampleAt(0, s, 0, q);
    const u = (rng() * 2 - 1) * (q.halfWidth + 12);
    spline.sampleAt(0, s, u, q);
    const mesh = new THREE.Mesh(stone, rock);
    const size = 0.4 + rng() * 1.7;
    mesh.scale.set(size, size * (0.5 + rng() * 0.5), size);
    mesh.position.set(q.cx + q.rx * u, q.y - q.depth + size * 0.2, q.cz + q.rz * u);
    mesh.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    group.add(mesh);
  }

  const abyss = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), sand);
  abyss.position.set(-150, -26, -250);
  group.add(abyss);
  return group;
}

// ───────────────────────── boats ─────────────────────────

function hullGeometry(length: number, beam: number): THREE.BufferGeometry {
  const sections = 22;
  const ring = (t: number): [number, number][] => {
    // t: 0 stern .. 1 bow
    const taper = t < 0.5 ? 1 : Math.pow(Math.max(0, Math.cos(((t - 0.5) / 0.5) * (Math.PI / 2))), 0.7);
    const w = (beam / 2) * taper * (t < 0.08 ? 0.94 : 1);
    const rise = t > 0.62 ? Math.pow((t - 0.62) / 0.38, 2.2) : 0;
    const keel = -0.46 + rise * 0.72;
    const chine = -0.16 + rise * 0.55;
    const deck = 0.42 + 0.1 * Math.sin(t * Math.PI) - rise * 0.08;
    return [
      [0, keel], [w * 0.86, chine], [w, chine + 0.14], [w * 0.9, deck], [w * 0.4, deck + 0.16],
      [0, deck + 0.2], [-w * 0.4, deck + 0.16], [-w * 0.9, deck], [-w, chine + 0.14], [-w * 0.86, chine],
    ];
  };
  const positions: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  const at = (t: number, i: number): THREE.Vector3 => {
    const [x, y] = ring(t)[i % 10]!;
    return new THREE.Vector3(x, y, length * (0.5 - t));
  };
  for (let s = 0; s < sections; s++) {
    const t0 = s / sections;
    const t1 = (s + 1) / sections;
    for (let i = 0; i < 10; i++) {
      const a = at(t0, i);
      const b = at(t0, i + 1);
      const c = at(t1, i);
      const d = at(t1, i + 1);
      tri(a, b, c);
      tri(b, d, c);
    }
  }
  const centre = new THREE.Vector3(0, 0.1, length * 0.5);
  for (let i = 0; i < 10; i++) tri(centre, at(0, i + 1), at(0, i));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

export function createDevBoat(index: number): THREE.Group {
  const spec = BOATS[index % BOATS.length]!;
  const livery = spec.liveries[0];
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalNodeMaterial({
    color: livery.primary, metalness: livery.metalness, roughness: livery.roughness,
    clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide,
  });
  const trim = new THREE.MeshStandardNodeMaterial({ color: livery.secondary, metalness: 0.3, roughness: 0.4 });
  const glass = new THREE.MeshStandardNodeMaterial({ color: '#0a1218', metalness: 0.6, roughness: 0.08 });
  const glow = new THREE.MeshStandardNodeMaterial({ color: '#000000', emissive: livery.glow, emissiveIntensity: 3 });
  group.add(new THREE.Mesh(hullGeometry(spec.length, spec.beam), paint));
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass);
  canopy.scale.set(spec.beam * 0.2, 0.52, spec.length * 0.19);
  canopy.position.set(0, 0.55, spec.length * 0.02);
  group.add(canopy);
  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, spec.length * 0.62), trim);
    stripe.position.set(side * spec.beam * 0.26, 0.66, spec.length * 0.06);
    group.add(stripe);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.55, 0.8), trim);
    fin.position.set(side * spec.beam * 0.34, 0.82, spec.length * 0.4);
    fin.rotation.x = -0.35;
    group.add(fin);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.45, 16).rotateX(Math.PI / 2), glow);
    nozzle.position.set(side * spec.beam * 0.18, 0.12, spec.length * 0.52);
    group.add(nozzle);
  }
  return group;
}

export interface FleetLane {
  /** Main-spline distance ahead (+) or behind (-) of boat 0. */
  offset: number;
  u: number;
  weave: number;
}

const LANES: readonly FleetLane[] = [
  { offset: 0, u: 1, weave: 3.5 },
  { offset: 17, u: -11, weave: 3 },
  { offset: 31, u: 10, weave: 2.5 },
  { offset: -24, u: -7, weave: 4 },
  { offset: 52, u: -2, weave: 5 },
  { offset: -52, u: 11, weave: 3 },
];

/** Kinematic stand-in boats: they follow the spline and ride the CPU water surface. */
export class DevFleet {
  readonly boats: BoatState[] = [];
  readonly visuals: THREE.Group[] = [];
  time = 0;
  speed: number;
  private readonly s: number[] = [];
  private readonly sample = createWaterSample();
  private readonly q = createTrackSample();
  private readonly ahead = createTrackSample();
  private readonly cursors = LANES.map(() => createTrackCursor());
  private readonly basis = new THREE.Matrix4();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly back = new THREE.Vector3();
  private readonly smoothed = LANES.map(() => new THREE.Vector3(0, 1, 0));

  constructor(
    private readonly spline: TrackSpline, private readonly field: WaterField, focusS: number,
    atTime: number, speed = 34,
  ) {
    this.speed = speed;
    LANES.forEach((lane, i) => {
      const spec = BOATS[i % BOATS.length]!;
      const state = createBoatState(i, spec);
      state.immersion = 0.7;
      this.boats.push(state);
      this.visuals.push(createDevBoat(i));
      // Boat 0 arrives at focusS exactly when the pre-roll ends.
      this.s.push(focusS + lane.offset - speed * atTime);
    });
    this.place(0);
  }

  s0(i: number): number {
    return this.s[i]!;
  }

  private place(dt: number): void {
    for (let i = 0; i < this.boats.length; i++) {
      const lane = LANES[i]!;
      const state = this.boats[i]!;
      const s = this.spline.wrapS(0, this.s[i]!);
      const u = lane.u + Math.sin(this.time * 0.75 + i * 1.9) * lane.weave;
      const uNext = lane.u + Math.sin((this.time + 0.2) * 0.75 + i * 1.9) * lane.weave;
      this.spline.sampleAt(0, s, u, this.q);
      this.spline.sampleAt(0, s + this.speed * 0.2, uNext, this.ahead);
      const x = this.q.cx + this.q.rx * u;
      const z = this.q.cz + this.q.rz * u;
      const cursor = this.cursors[i]!;
      cursor.branch = 0;
      cursor.s = s;
      cursor.mainS = s;
      const water = this.field.sample(x, this.q.y, z, this.time, cursor, this.sample, i);
      let hx = this.ahead.cx + this.ahead.rx * uNext - x;
      let hz = this.ahead.cz + this.ahead.rz * uNext - z;
      const l = Math.hypot(hx, hz) || 1;
      hx /= l;
      hz /= l;
      const up = this.smoothed[i]!;
      this.up.set(water.nx, water.ny, water.nz);
      up.lerp(this.up, dt > 0 ? 1 - Math.exp(-14 * dt) : 1).normalize();
      this.fwd.set(hx, 0, hz).addScaledVector(up, -(hx * up.x + hz * up.z)).normalize();
      this.right.crossVectors(this.fwd, up).normalize();
      this.back.copy(this.fwd).negate();
      this.basis.makeBasis(this.right, up, this.back);
      state.quaternion.setFromRotationMatrix(this.basis);
      state.position.set(x, water.height + 0.02, z);
      state.speed = this.speed;
      state.forwardSpeed = this.speed;
      state.throttle = 0.9;
      state.cursor.branch = 0;
      state.cursor.s = s;
      state.cursor.mainS = s;
      const visual = this.visuals[i]!;
      visual.position.copy(state.position);
      visual.quaternion.copy(state.quaternion);
      // Planing attitude: bow a few degrees up.
      visual.rotateX(0.045);
      this.field.recordWake(
        i, x, water.height, z, hx, hz, this.speed, state.spec.beam,
        Math.min(1.4, state.spec.mass / 2100), this.time,
      );
    }
  }

  /** Advance by dt in 120 Hz steps, like the real simulation. */
  step(dt: number): void {
    const steps = Math.max(1, Math.round(dt * 120));
    const h = dt / steps;
    for (let k = 0; k < steps; k++) {
      this.time += h;
      for (let i = 0; i < this.s.length; i++) this.s[i] = this.s[i]! + this.speed * h;
      this.place(h);
    }
  }
}

// ───────────────────────── camera views ─────────────────────────

/** main-spline s, lateral u, height above the base water */
type Anchor = [number, number, number];

export interface ViewDef {
  /** Where boat 0 is on the main loop when the pre-roll ends. */
  focusS: number;
  fov?: number;
  eye?: Anchor;
  target?: Anchor;
  chase?: { back: number; up: number; side: number; ahead: number; drop?: number };
  eyeWorld?: [number, number, number];
  targetWorld?: [number, number, number];
  /** Spawn a tsunami ring and a tidal bore during the pre-roll. */
  events?: boolean;
}

export const VIEWS: Record<string, ViewDef> = {
  // Down the start straight toward the low sun.
  calm: { focusS: 84, eye: [34, 3, 2.7], target: [96, -3, 0.6], fov: 62 },
  glitter: { focusS: 1330, eye: [1480, -6, 3.4], target: [1420, 6, 0.2], fov: 62 },
  storm: { focusS: 1250, eye: [1196, 8, 2.8], target: [1262, -3, 1.0], fov: 62 },
  wake: { focusS: 1420, chase: { back: 12.5, up: 4.4, side: 3.6, ahead: 5 }, fov: 62 },
  wakeclose: { focusS: 1420, chase: { back: 9, up: 2.4, side: -4.6, ahead: -1 }, fov: 55 },
  wakehigh: { focusS: 1380, chase: { back: 52, up: 30, side: 10, ahead: -8 }, fov: 55 },
  waterfall: { focusS: 372, eye: [512, 15, 5.5], target: [436, -2, 5], fov: 55 },
  spillway: { focusS: 395, eyeWorld: [46, 30, -566], targetWorld: [-4, 30, -440], fov: 60 },
  // On the +72 m reservoir looking out: the sea must carry on far below.
  reservoir: { focusS: 345, eyeWorld: [-19, 84, -318], targetWorld: [-90, 56, -430], fov: 66 },
  horizon: { focusS: 700, eyeWorld: [-150, 26, -560], targetWorld: [-190, 0, -900], fov: 62 },
  seam: { focusS: 760, eyeWorld: [-96, 11, -640], targetWorld: [-150, -2, -704], fov: 62 },
  refract: { focusS: 150, eye: [14, 5, 6.5], target: [50, -2, -1], fov: 60 },
  event: { focusS: 1210, chase: { back: 34, up: 12, side: 12, ahead: 28 }, fov: 62, events: true },
  top: { focusS: 150, eyeWorld: [-150, 420, -250], targetWorld: [-150, 0, -251], fov: 60 },
  // Over the open far turn, looking along and across it: any calm "moat" beside the channel shows.
  moat: { focusS: 760, eyeWorld: [-60, 55, -790], targetWorld: [-170, 0, -668], fov: 60 },
  // Camera just above the surface looking down the open sea: grazing-angle torture test.
  graze: { focusS: 760, eyeWorld: [-100, 1.9, -720], targetWorld: [-420, 1.6, -700], fov: 70 },
  ledge: { focusS: 1180, eyeWorld: [-226, 17, -330], targetWorld: [-266, 3, -190], fov: 60 },
  bow: { focusS: 1420, chase: { back: -2.0, up: 1.25, side: 0, ahead: 24 }, fov: 72 },
};

const viewEye = new THREE.Vector3();
const viewTarget = new THREE.Vector3();
const viewForward = new THREE.Vector3();
const viewRight = new THREE.Vector3();

export function placeViewCamera(
  camera: THREE.PerspectiveCamera, view: ViewDef, spline: TrackSpline, lead: BoatState,
): void {
  if (view.chase) {
    const c = view.chase;
    viewForward.set(0, 0, -1).applyQuaternion(lead.quaternion);
    viewForward.y = 0;
    viewForward.normalize();
    viewRight.set(-viewForward.z, 0, viewForward.x);
    viewEye.copy(lead.position).addScaledVector(viewForward, -c.back).addScaledVector(viewRight, c.side);
    viewEye.y += c.up;
    viewTarget.copy(lead.position).addScaledVector(viewForward, c.ahead);
    viewTarget.y += c.drop ?? 0.6;
  } else if (view.eyeWorld && view.targetWorld) {
    viewEye.set(...view.eyeWorld);
    viewTarget.set(...view.targetWorld);
  } else if (view.eye && view.target) {
    spline.positionAt(0, view.eye[0], view.eye[1], view.eye[2], viewEye);
    spline.positionAt(0, view.target[0], view.target[1], view.target[2], viewTarget);
  }
  camera.fov = view.fov ?? 62;
  camera.updateProjectionMatrix();
  camera.position.copy(viewEye);
  camera.lookAt(viewTarget);
  camera.updateMatrixWorld();
}
