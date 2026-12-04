/**
 * The animated life of the archipelago, one DynamicPart (updates allocate nothing):
 *  - sailboats (three hull/sail colourways, one InstancedMesh each) and a ferry on fixed long stadium-shaped paths
 *    that clear every island and the course, heeling a little and bobbing; every vessel drags a V wake strip
 *    (one InstancedMesh, soft alpha);
 *  - seagull flocks wheeling on analytic orbits around anchors (sea-arches, cliffs, harbour, plunge cauldron, island
 *    villages): ONE InstancedMesh whose wings flap in a TSL vertex shader (per-instance phase, glide / flap bursts);
 *  - windmill rotors turning on the island ridges (one InstancedMesh).
 * Everything uses own vertex-coloured standard node materials, shared across instances and disposed with the part.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, float, mix, positionLocal, sin, smoothstep, uniform, uv, vec3, vertexColor,
} from 'three/tsl';
import { clamp } from '../../../core/math';
import type { WorldState } from '../../../core/contracts';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import type { WindmillRecord } from './worldDress';
import type { CourseField } from './worldKit';
import type { ColoredPart } from './worldKit';
import { Owner, mergeColored, phaseOf } from './worldKit';

// ───────────────────────────── paths ─────────────────────────────

/** A stadium: two straights of length 2a joined by semicircles of radius r, rotated by yaw about its centre. */
export interface Path {
  cx: number; cz: number; a: number; r: number; yaw: number;
  c: number; s: number; per: number;
}

export interface PathPoint { x: number; z: number; hx: number; hz: number }

export function makePath(cx: number, cz: number, a: number, r: number, yaw: number): Path {
  return { cx, cz, a, r, yaw, c: Math.cos(yaw), s: Math.sin(yaw), per: 4 * a + 2 * Math.PI * r };
}

export function pathAt(p: Path, s: number, out: PathPoint): PathPoint {
  const per = p.per;
  let d = s % per;
  if (d < 0) d += per;
  const L = 2 * p.a;
  const C = Math.PI * p.r;
  let lx: number; let lz: number; let hx: number; let hz: number;
  if (d < L) { lx = -p.a + d; lz = -p.r; hx = 1; hz = 0; }
  else if (d < L + C) {
    const th = (d - L) / p.r;
    lx = p.a + p.r * Math.sin(th); lz = -p.r * Math.cos(th); hx = Math.cos(th); hz = Math.sin(th);
  } else if (d < 2 * L + C) { const e = d - L - C; lx = p.a - e; lz = p.r; hx = -1; hz = 0; }
  else {
    const th = (d - 2 * L - C) / p.r;
    lx = -p.a - p.r * Math.sin(th); lz = p.r * Math.cos(th); hx = -Math.cos(th); hz = -Math.sin(th);
  }
  out.x = p.cx + p.c * lx - p.s * lz;
  out.z = p.cz + p.s * lx + p.c * lz;
  out.hx = p.c * hx - p.s * hz;
  out.hz = p.s * hx + p.c * hz;
  return out;
}

// ───────────────────────────── geometry ─────────────────────────────

const STN_Z = [4.4, 3.6, 2.0, 0.0, -2.0, -3.6, -4.8];
const STN_B = [1.3, 1.62, 1.72, 1.62, 1.18, 0.55, 0.0];
const STN_DECK = [0.72, 0.68, 0.6, 0.56, 0.64, 0.84, 1.05];
const STN_KEEL = [-0.5, -0.66, -0.82, -0.88, -0.78, -0.42, 0.05];

/** Lofted V hull (+ deck) along -Z, waterline at y = 0. `scaleL` stretches the length (ferry). */
function hullGeometry(stnZ: number[], stnB: number[], stnDeck: number[], stnKeel: number[], scaleL: number, scaleB: number): THREE.BufferGeometry[] {
  const n = stnZ.length;
  const hull = new Float32Array(n * 5 * 3);
  const deck = new Float32Array(n * 2 * 3);
  for (let i = 0; i < n; i++) {
    const z = stnZ[i]! * scaleL;
    const b = stnB[i]! * scaleB;
    const dk = stnDeck[i]!;
    const kl = stnKeel[i]!;
    const pts = [
      [-b, dk, z], [-b * 0.86, kl * 0.42 + dk * 0.1, z], [0, kl, z], [b * 0.86, kl * 0.42 + dk * 0.1, z], [b, dk, z],
    ];
    pts.forEach((p, k) => { hull[(i * 5 + k) * 3] = p[0]!; hull[(i * 5 + k) * 3 + 1] = p[1]!; hull[(i * 5 + k) * 3 + 2] = p[2]!; });
    deck.set([-b, dk, z, b, dk, z], i * 6);
  }
  const g1 = new GeoBuilder();
  g1.grid(n, 5, hull, { flip: true });
  const g2 = new GeoBuilder();
  g2.grid(n, 2, deck, {});
  // transom
  const g3 = new GeoBuilder();
  const tz = stnZ[0]! * scaleL;
  const tb = stnB[0]! * scaleB;
  g3.prism(xf(0, 0, tz, 1, 1, 1), [-tb, stnDeck[0]!, -tb * 0.86, stnKeel[0]! * 0.42, 0, stnKeel[0]!, tb * 0.86, stnKeel[0]! * 0.42, tb, stnDeck[0]!], 0.02);
  return [g1.build(false), g2.build(false), g3.build(false)];
}

/** Sailboat with a tintable hull (`aMask` = 1 on the hull shell, tinted by the per-instance `aTint`), cream sails. */
function sailboatGeometry(): THREE.BufferGeometry {
  const [h1, h2] = hullGeometry(STN_Z, STN_B, STN_DECK, STN_KEEL, 1, 1);
  const parts: ColoredPart[] = [{ geo: h1!, color: '#ffffff', mask: 1 }, { geo: h2!, color: '#b79a6e', mask: 0 }];
  const b = new GeoBuilder();
  b.boxAt(0.1, 1.15, 0.6, 1.9, 0.7, 3.2); // cabin
  parts.push({ geo: b.build(false), color: '#f1f3f5', mask: 0 });
  const m = new GeoBuilder();
  m.cylAt(0, 0.7, -0.6, 0.075, 0.05, 10.4, 5, 'none');
  m.boxAt(0, 1.6, 1.5, 0.08, 0.1, 4.2); // boom
  parts.push({ geo: m.build(false), color: '#9aa3ad', mask: 0 });
  // full-bellied sails: the mainsail carries a band in the boat's own colour, the jib flies from the bow
  const main: SailCorners = { tack: [-0.45, 1.35], head: [-0.55, 10.6], clew: [3.9, 1.6], roach: 0.55, belly: 0.75 };
  parts.push({ geo: sailPanel(main, 0, 0.56, 3), color: '#f6efdd', mask: 0 });
  parts.push({ geo: sailPanel(main, 0.56, 0.7, 1), color: '#ffffff', mask: 1 });
  parts.push({ geo: sailPanel(main, 0.7, 1, 2), color: '#f6efdd', mask: 0 });
  parts.push({ geo: sailPanel({ tack: [-4.3, 1.4], head: [-0.78, 9.4], clew: [-0.35, 1.75], roach: -0.15, belly: 0.6 }, 0, 1, 4), color: '#fbf6e8', mask: 0 });
  return mergeColored(parts);
}

/** A triangular sail in the boat's centre plane; corners are (z, y). `roach` bows the leech aft, `belly` fills it to leeward. */
interface SailCorners { tack: readonly [number, number]; head: readonly [number, number]; clew: readonly [number, number]; roach: number; belly: number }

function sailPanel(s: SailCorners, v0: number, v1: number, rows: number): THREE.BufferGeometry {
  const cols = 5;
  const pts = new Float32Array((rows + 1) * cols * 3);
  for (let i = 0; i <= rows; i++) {
    const v = v0 + ((v1 - v0) * i) / rows;
    const lz = s.tack[0] + (s.head[0] - s.tack[0]) * v;
    const ly = s.tack[1] + (s.head[1] - s.tack[1]) * v;
    const ez = s.clew[0] + (s.head[0] - s.clew[0]) * v + s.roach * Math.sin(Math.PI * v);
    const ey = s.clew[1] + (s.head[1] - s.clew[1]) * v;
    for (let j = 0; j < cols; j++) {
      const u = j / (cols - 1);
      pts.set([0.06 + s.belly * Math.sin(Math.PI * u) * (1 - v * 0.8), ly + (ey - ly) * u, lz + (ez - lz) * u], (i * cols + j) * 3);
    }
  }
  const g = new GeoBuilder();
  g.grid(rows + 1, cols, pts, {});
  return g.build(false);
}

function ferryGeometry(): THREE.BufferGeometry {
  const [h1, h2] = hullGeometry(
    [20, 15, 8, 0, -8, -15, -21], [3.6, 4.4, 4.6, 4.5, 4.2, 2.8, 0.0], [3.2, 3.0, 2.8, 2.8, 2.9, 3.4, 4.2],
    [-1.6, -2.1, -2.4, -2.5, -2.3, -1.5, 0.6], 1, 1,
  );
  const parts: Array<{ geo: THREE.BufferGeometry; color: string }> = [
    { geo: h1!, color: '#1b3a63' }, { geo: h2!, color: '#c9ccd0' },
  ];
  const w = new GeoBuilder();
  w.boxAt(0, 4.9, 6, 8.2, 3.6, 22); // main deck house
  w.boxAt(0, 8.0, 5, 7.0, 3.0, 15);
  w.boxAt(0, 10.7, -3.5, 7.2, 2.6, 5.5); // bridge
  parts.push({ geo: w.build(false), color: '#f4f6f8' });
  const g = new GeoBuilder();
  g.boxAt(0, 5.2, 6, 8.4, 0.9, 20); // window bands
  g.boxAt(0, 8.2, 5, 7.2, 0.8, 13);
  g.boxAt(0, 10.9, -3.5, 7.4, 1.0, 4.8);
  parts.push({ geo: g.build(false), color: '#1c2b3a' });
  const f = new GeoBuilder();
  f.cylAt(0, 9.4, 11, 1.7, 1.5, 6, 10, 'both');
  parts.push({ geo: f.build(false), color: '#e8b32a' });
  const f2 = new GeoBuilder();
  f2.cylAt(0, 15.2, 11, 1.52, 1.58, 1.6, 10, 'both');
  parts.push({ geo: f2.build(false), color: '#1b3a63' });
  const boats = new GeoBuilder();
  for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) boats.boxAt(sx * 4.3, 8.9, 1 + k * 4.2, 1.2, 1.2, 3.4);
  parts.push({ geo: boats.build(false), color: '#e0602a' });
  const m = new GeoBuilder();
  m.cylAt(0, 12.0, -3.5, 0.18, 0.12, 8, 5, 'none');
  parts.push({ geo: m.build(false), color: '#aab2bb' });
  const stripe = new GeoBuilder();
  stripe.boxAt(0, 0.5, 4, 7.6, 0.45, 24);
  parts.push({ geo: stripe.build(false), color: '#c3322c' });
  return mergeColored(parts);
}

/** Seagull: body + head + two M-shaped wings with dark tips, ~0.7 m half span before scaling; +Z is the tail. */
function gullGeometry(): THREE.BufferGeometry {
  const body = new GeoBuilder();
  body.sphere(xf(0, 0, 0.0, 0.13, 0.12, 0.5), 5, 2);
  const head = new GeoBuilder();
  head.sphere(xf(0, 0.05, -0.46, 0.1, 0.09, 0.1), 3, 2);
  const parts: Array<{ geo: THREE.BufferGeometry; color: string }> = [
    { geo: body.build(false), color: '#f6f7f4' }, { geo: head.build(false), color: '#f6f7f4' },
  ];
  for (const side of [-1, 1]) {
    // leading edge z, trailing edge z, y at x = 0.1, 0.32, 0.52, 0.72 (M-shaped gull wing)
    const xs = [0.1, 0.32, 0.52, 0.72];
    const lead = [-0.14, -0.2, -0.12, 0.08];
    const trail = [0.3, 0.26, 0.2, 0.2];
    const ys = [0.02, 0.1, 0.09, 0.0];
    const inner = new Float32Array(2 * 3 * 3);
    const tip = new Float32Array(2 * 2 * 3);
    for (let k = 0; k < 3; k++) {
      inner.set([side * xs[k]!, ys[k]!, lead[k]!], k * 3);
      inner.set([side * xs[k]!, ys[k]!, trail[k]!], 9 + k * 3);
    }
    for (let k = 0; k < 2; k++) {
      tip.set([side * xs[k + 2]!, ys[k + 2]!, lead[k + 2]!], k * 3);
      tip.set([side * xs[k + 2]!, ys[k + 2]!, trail[k + 2]!], 6 + k * 3);
    }
    const gi = new GeoBuilder();
    gi.grid(2, 3, inner, { flip: side > 0 });
    const gt = new GeoBuilder();
    gt.grid(2, 2, tip, { flip: side > 0 });
    parts.push({ geo: gi.build(false), color: '#f7f8f5' }, { geo: gt.build(false), color: '#2a2e36' });
  }
  return mergeColored(parts);
}

/** Windmill rotor: hub + four lattice sails (spar + cloth quad), facing local -Z, spinning about local Z. */
function rotorGeometry(): THREE.BufferGeometry {
  const spars = new GeoBuilder();
  const cloth = new GeoBuilder();
  const hub = new GeoBuilder();
  hub.cyl(xf(0, 0, 1.2, 1, 1, 1, 0, -Math.PI / 2), 0.5, 0.34, 1.8, 8, 'both');
  const quad = new Float32Array(4 * 3);
  for (let k = 0; k < 4; k++) {
    const roll = (k * Math.PI) / 2;
    const c = Math.cos(roll);
    const sn = Math.sin(roll);
    spars.box(xf(0, 0, 0, 0.32, 9.2, 0.26, 0, 0, roll));
    // sail cloth beside the spar: x from 0.2 to 1.8 m, y (along the spar) from 0.4 to 6.6 m, rotated by the arm roll
    const pts = [[0.2, 0.4], [1.8, 0.4], [0.2, 6.6], [1.8, 6.6]];
    pts.forEach(([px, py], i) => { quad[i * 3] = px! * c - py! * sn; quad[i * 3 + 1] = px! * sn + py! * c; quad[i * 3 + 2] = 0.1; });
    cloth.grid(2, 2, quad, {});
  }
  return mergeColored([
    { geo: hub.build(false), color: '#6d5a44' }, { geo: spars.build(false), color: '#7a5b3a' }, { geo: cloth.build(false), color: '#f3ead6' },
  ]);
}

/**
 * Wake: a V of two arms plus a central turbulent trail, flat in XZ, starting at the stern (z = 0) and running +Z
 * (60 m for a 9.6 m boat before the instance scale). uv = (across, along).
 */
function wakeGeometry(): THREE.BufferGeometry {
  const rows = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const strip = (centerX: (v: number) => number, halfW: (v: number) => number, len: number): void => {
    const base = positions.length / 3;
    for (let i = 0; i < rows; i++) {
      const v = i / (rows - 1);
      const cx = centerX(v);
      const hw = halfW(v);
      positions.push(cx - hw, 0, v * len, cx + hw, 0, v * len);
      uvs.push(0, v, 1, v);
    }
    for (let i = 0; i < rows - 1; i++) {
      const a = base + i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  };
  strip((v) => -(1.4 + 7.5 * v), (v) => 0.6 + 1.5 * v, 62);
  strip((v) => 1.4 + 7.5 * v, (v) => 0.6 + 1.5 * v, 62);
  strip(() => 0, (v) => 1.9 * (1 - v) + 0.4, 50);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  const n = new Float32Array(positions.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── the part ─────────────────────────────

export interface GullAnchor { x: number; y: number; z: number; radius: number; weight: number; id: string }

export interface LifeInput {
  ctx: BuildContext;
  course: CourseField;
  /** True when a point is on one of the world module's own islands (incl. skirt) or a generic island. */
  onLand(x: number, z: number, margin: number): boolean;
  windmills: readonly WindmillRecord[];
  anchors: readonly GullAnchor[];
  sea: number;
}

export interface LifeInfo {
  sailboats: number;
  ferries: number;
  gulls: number;
  rotors: number;
  paths: readonly Path[];
  triangles: number;
  /** World position + heading of every vessel (sailboats first, then the ferry) at `time`. For tests and tooling: allocates. */
  vesselsAt(time: number): Array<{ kind: 'sailboat' | 'ferry'; x: number; z: number; hx: number; hz: number }>;
  /** Gull orbit anchors actually used. */
  anchors: readonly GullAnchor[];
}

interface Vessel {
  path: Path; speed: number; s0: number; length: number; scale: number; heel: number; bobPhase: number; slot: number; kind: number;
}

const _m = /*@__PURE__*/ new THREE.Matrix4();
const _q = /*@__PURE__*/ new THREE.Quaternion();
const _e = /*@__PURE__*/ new THREE.Euler();
const _p = /*@__PURE__*/ new THREE.Vector3();
const _s = /*@__PURE__*/ new THREE.Vector3();
const _pp: PathPoint = { x: 0, z: 0, hx: 0, hz: 1 };

function setTRS(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, sx: number, sy: number, sz: number): void {
  _e.set(pitch, yaw, roll, 'YXZ');
  _q.setFromEuler(_e);
  _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  mesh.setMatrixAt(i, _m);
}

function triCount(g: THREE.BufferGeometry): number {
  return g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
}

/** Find a stadium path in open water: clear of islands, the course and (with a lateral margin) its own wake. */
function findPath(
  input: LifeInput, rng: () => number, minA: number, maxA: number, minR: number, maxR: number, near: number, far: number,
  minCourse: number, avoid: readonly Path[],
): Path | null {
  const { course } = input;
  for (let tries = 0; tries < 2500; tries++) {
    // 65 % of the vessels sail in the open arc north -> east -> south-east that the start / finish / crest cameras look over
    const az = rng() < 0.65 ? (-20 + rng() * 160) * (Math.PI / 180) : rng() * Math.PI * 2;
    const ang = az - Math.PI / 2; // compass azimuth (0 = north = -Z, 90 = east) to math angle in (x, z)
    const d = near + (far - near) * Math.pow(rng(), 0.8);
    const a = minA + rng() * (maxA - minA);
    const r = minR + rng() * (maxR - minR);
    const p = makePath(course.centerX + Math.cos(ang) * d, course.centerZ + Math.sin(ang) * d, a, r, rng() * Math.PI);
    let ok = true;
    const n = 72;
    for (let i = 0; i < n && ok; i++) {
      pathAt(p, (i / n) * p.per, _pp);
      for (const side of [0, 1, -1]) {
        const x = _pp.x - _pp.hz * side * 70;
        const z = _pp.z + _pp.hx * side * 70;
        if (input.onLand(x, z, 40) || course.dist(x, z) < minCourse) { ok = false; break; }
      }
    }
    if (!ok) continue;
    // keep away from other paths (centre distance) so boats do not cross wakes constantly
    for (const o of avoid) if (Math.hypot(o.cx - p.cx, o.cz - p.cz) < (o.a + p.a) * 0.55 + 260) ok = false;
    if (ok) return p;
  }
  return null;
}

export function buildLife(input: LifeInput): { part: DynamicPart; info: LifeInfo } {
  const { ctx } = input;
  const owner = new Owner();
  const root = ctx.root;
  const rng = ctx.rng('world:life');
  const dens = ctx.q.density;
  let triangles = 0;

  // ── boats ──
  const sailCount = Math.max(3, Math.round(10 * dens));
  const hullTints = ['#f4f6f8', '#1c3d6b', '#b7402f', '#1f8f9a'].map((c) => new THREE.Color(c));
  const sailGeo = owner.geo(sailboatGeometry());
  // one instanced draw for every sailboat: vertex colours + a per-instance hull tint through the aMask vertex mask
  const tintArr = new Float32Array(3 * sailCount);
  sailGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tintArr, 3));
  const sailMat = owner.mat(new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide }));
  sailMat.name = 'world:sailboats';
  sailMat.colorNode = mix(vertexColor().rgb, attribute('aTint', 'vec3'), attribute('aMask', 'float'));
  // sunlight through the canvas: without it a back-lit sail reads as a flat blue-grey cone against the bright sea
  sailMat.emissiveNode = vertexColor().rgb.mul(smoothstep(0.68, 0.86, vertexColor().g)).mul(float(1).sub(attribute('aMask', 'float'))).mul(vec3(0.3, 0.25, 0.18));
  const boatMat = owner.mat(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide }));
  boatMat.name = 'world:ferry';
  const vessels: Vessel[] = [];
  const paths: Path[] = [];
  for (let i = 0; i < sailCount; i++) {
    const shared = i % 3 === 2 && paths.length > 0;
    const path = shared ? paths[Math.floor(rng() * paths.length)]! : findPath(input, rng, 160, 420, 110, 200, 600, 2300, 300, paths);
    if (!path) continue;
    if (!shared) paths.push(path);
    const slot = vessels.length;
    const tint = hullTints[i % hullTints.length]!;
    tintArr[slot * 3] = tint.r; tintArr[slot * 3 + 1] = tint.g; tintArr[slot * 3 + 2] = tint.b;
    vessels.push({
      path, speed: 3.2 + rng() * 2.8, s0: rng() * path.per, length: 9.6, scale: 1.45 + rng() * 0.5, heel: 0.1 + rng() * 0.1,
      bobPhase: rng() * 6.28, slot, kind: 0,
    });
  }
  const sailors = vessels.length;
  const sailboats = new THREE.InstancedMesh(sailGeo, sailMat, Math.max(1, sailors));
  sailboats.name = 'world:sailboats';
  sailboats.frustumCulled = false;
  sailboats.castShadow = false;
  sailboats.receiveShadow = false;
  sailboats.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sailboats.count = sailors;
  if (sailors) owner.obj(sailboats, root);
  triangles += triCount(sailGeo) * sailors;
  // ferry
  const ferryGeo = owner.geo(ferryGeometry());
  const ferryMesh = new THREE.InstancedMesh(ferryGeo, boatMat, 1);
  ferryMesh.name = 'world:ferry';
  ferryMesh.frustumCulled = false;
  ferryMesh.castShadow = false;
  ferryMesh.receiveShadow = false;
  ferryMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // the ferry wants a long open stretch: relax the size, then the clearance, until the cluttered sea gives one
  const ferryPath = findPath(input, rng, 300, 560, 170, 240, 800, 2100, 360, paths)
    ?? findPath(input, rng, 220, 380, 140, 200, 700, 2300, 330, paths)
    ?? findPath(input, rng, 150, 260, 110, 160, 600, 2500, 300, []);
  let ferry: Vessel | null = null;
  if (ferryPath) {
    paths.push(ferryPath);
    ferry = { path: ferryPath, speed: 6.4, s0: rng() * ferryPath.per, length: 42, scale: 1.25, heel: 0.02, bobPhase: 1.3, slot: 0, kind: 3 };
    owner.obj(ferryMesh, root);
    triangles += triCount(ferryGeo);
  }
  const all: Vessel[] = ferry ? [...vessels, ferry] : vessels;
  // wakes
  const wakeGeo = owner.geo(wakeGeometry());
  const wakeMat = owner.mat(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  wakeMat.name = 'world:wake';
  const along = uv().y;
  const across = uv().x.sub(0.5).abs().mul(2);
  wakeMat.colorNode = vec3(0.96, 0.99, 1.0);
  wakeMat.opacityNode = float(1).sub(along).pow(1.35).mul(float(1).sub(across.pow(2.0))).mul(0.62);
  const wakes = new THREE.InstancedMesh(wakeGeo, wakeMat, Math.max(1, all.length));
  wakes.name = 'world:wakes';
  wakes.frustumCulled = false;
  wakes.castShadow = false;
  wakes.receiveShadow = false;
  wakes.renderOrder = 4;
  wakes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wakes.count = all.length;
  if (all.length) owner.obj(wakes, root);
  triangles += triCount(wakeGeo) * all.length;

  // ── gulls ──
  const gullCount = clamp(Math.round(140 * dens), 40, 140);
  const gullGeo = owner.geo(gullGeometry());
  const phaseArr = new Float32Array(gullCount);
  for (let i = 0; i < gullCount; i++) phaseArr[i] = phaseOf(i, 3);
  gullGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
  const uTime = uniform(0);
  const gullMat = owner.mat(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide }));
  gullMat.name = 'world:gulls';
  {
    const ph = attribute('aPhase', 'float');
    const ax = abs(positionLocal.x);
    const t = uTime.mul(13.5).add(ph);
    const flapAmt = smoothstep(0.2, 0.8, sin(uTime.mul(0.27).add(ph.mul(3.1))).mul(0.5).add(0.5)).mul(0.8).add(0.1);
    const lift = sin(t).mul(flapAmt).mul(ax).mul(0.7);
    const sweep = sin(t.add(0.8)).mul(flapAmt).mul(ax).mul(0.12);
    gullMat.positionNode = vec3(positionLocal.x, positionLocal.y.add(lift), positionLocal.z.add(sweep));
    // sea / sky bounce the hemisphere light model lacks: keeps the white underside readable from below
    gullMat.emissiveNode = vertexColor().mul(0.32);
  }
  const gulls = new THREE.InstancedMesh(gullGeo, gullMat, gullCount);
  gulls.name = 'world:gulls';
  gulls.frustumCulled = false;
  gulls.castShadow = false;
  gulls.receiveShadow = false;
  gulls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  gulls.count = gullCount;
  owner.obj(gulls, root);
  triangles += triCount(gullGeo) * gullCount;
  const gCx = new Float32Array(gullCount);
  const gCz = new Float32Array(gullCount);
  const gY = new Float32Array(gullCount);
  const gR = new Float32Array(gullCount);
  const gOm = new Float32Array(gullCount);
  const gTh = new Float32Array(gullCount);
  const gYa = new Float32Array(gullCount);
  const gBank = new Float32Array(gullCount);
  const gScale = new Float32Array(gullCount);
  {
    const total = input.anchors.reduce((a, b) => a + b.weight, 0) || 1;
    let gi = 0;
    input.anchors.forEach((an, ai) => {
      const n = ai === input.anchors.length - 1 ? gullCount - gi : Math.min(gullCount - gi, Math.round((an.weight / total) * gullCount));
      const dir = rng() < 0.5 ? 1 : -1;
      for (let k = 0; k < n && gi < gullCount; k++, gi++) {
        const rad = an.radius * (0.55 + rng() * 0.7);
        gCx[gi] = an.x + (rng() - 0.5) * an.radius * 0.35;
        gCz[gi] = an.z + (rng() - 0.5) * an.radius * 0.35;
        gY[gi] = Math.max(an.y + (rng() - 0.5) * 18, 14); // never skimming the water: 14 m minus the 4.5 m bob
        gR[gi] = rad;
        const v = 7 + rng() * 5;
        gOm[gi] = (dir * v) / rad;
        gTh[gi] = rng() * Math.PI * 2;
        gYa[gi] = 1.5 + rng() * 4.5;
        gBank[gi] = 0.28 + rng() * 0.25;
        gScale[gi] = 1.7 + rng() * 0.7;
        // fly clear of any terrain under the orbit (cliff tops, canal walls, stepped headwall): sample the annulus the orbit sweeps
        let ground = -1000;
        for (const f of [0.82, 1, 1.18]) {
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2;
            const h = ctx.ground.heightAt(gCx[gi]! + Math.cos(a) * rad * f, gCz[gi]! + Math.sin(a) * rad * f);
            if (h > ground) ground = h;
          }
        }
        if (ground > -900) gY[gi] = Math.max(gY[gi]!, ground + 14 + gYa[gi]!);
      }
    });
    for (; gi < gullCount; gi++) { // any rounding leftovers join the last flock
      const an = input.anchors[input.anchors.length - 1];
      gCx[gi] = an ? an.x : 0; gCz[gi] = an ? an.z : 0; gY[gi] = (an ? an.y : 40); gR[gi] = 60; gOm[gi] = 0.15; gTh[gi] = rng() * 6.28;
      gYa[gi] = 3; gBank[gi] = 0.35; gScale[gi] = 2;
    }
  }

  // ── windmill rotors ──
  const mills = input.windmills;
  const rotorGeo = owner.geo(rotorGeometry());
  const rotorMat = owner.mat(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: THREE.DoubleSide }));
  rotorMat.name = 'world:rotors';
  const rotors = new THREE.InstancedMesh(rotorGeo, rotorMat, Math.max(1, mills.length));
  rotors.name = 'world:rotors';
  rotors.frustumCulled = false;
  rotors.castShadow = false;
  rotors.receiveShadow = false;
  rotors.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rotors.count = mills.length;
  if (mills.length) owner.obj(rotors, root);
  triangles += triCount(rotorGeo) * mills.length;

  const sea = input.sea;
  const gPh = new Float32Array(gullCount);
  for (let i = 0; i < gullCount; i++) gPh[i] = phaseOf(i, 9);
  const step = (time: number): void => {
    uTime.value = time % 3600;
    // boats + wakes
    for (let i = 0; i < all.length; i++) {
      const v = all[i]!;
      pathAt(v.path, v.s0 + v.speed * time, _pp);
      const yaw = Math.atan2(-_pp.hx, -_pp.hz);
      const bob = Math.sin(time * 0.9 + v.bobPhase);
      const roll = (v.kind === 3 ? 0.02 : -v.heel * (0.7 + 0.3 * Math.sin(time * 0.31 + v.bobPhase))) + 0.02 * Math.sin(time * 1.1 + v.bobPhase);
      const y = sea + 0.12 + 0.1 * bob;
      const pitch = 0.025 * Math.sin(time * 0.8 + v.bobPhase * 1.7);
      if (v.kind === 3) setTRS(ferryMesh, 0, _pp.x, y + 0.5, _pp.z, yaw, pitch, roll, v.scale, v.scale, v.scale);
      else {
        setTRS(sailboats, v.slot, _pp.x, y, _pp.z, yaw, pitch, roll, v.scale, v.scale, v.scale);
      }
      // wake: starts at the stern, runs behind the boat (+Z local), flat on the water
      const sternX = _pp.x - _pp.hx * v.length * 0.5 * v.scale;
      const sternZ = _pp.z - _pp.hz * v.length * 0.5 * v.scale;
      const ws = v.scale * (v.kind === 3 ? 0.9 : 0.6);
      setTRS(wakes, i, sternX, sea + 0.3, sternZ, yaw, 0, 0, ws, 1, ws);
    }
    if (sailors) sailboats.instanceMatrix.needsUpdate = true;
    if (ferry) ferryMesh.instanceMatrix.needsUpdate = true;
    wakes.instanceMatrix.needsUpdate = true;
    // gulls
    for (let i = 0; i < gullCount; i++) {
      const th = gTh[i]! + gOm[i]! * time;
      const ph = gPh[i]!;
      const r = gR[i]! * (1 + 0.15 * Math.sin(0.29 * time + ph));
      const x = gCx[i]! + r * Math.cos(th);
      const z = gCz[i]! + r * Math.sin(th);
      const y = gY[i]! + gYa[i]! * Math.sin(0.41 * time + ph * 1.3);
      const dir = gOm[i]! >= 0 ? 1 : -1;
      const vx = -Math.sin(th) * dir;
      const vz = Math.cos(th) * dir;
      const yaw = Math.atan2(-vx, -vz);
      const roll = -dir * gBank[i]! + 0.1 * Math.sin(1.7 * time + ph);
      const s = gScale[i]!;
      setTRS(gulls, i, x, y, z, yaw, 0.06 * Math.sin(0.9 * time + ph), roll, s, s, s);
    }
    gulls.instanceMatrix.needsUpdate = true;
    // rotors
    for (let i = 0; i < mills.length; i++) {
      const m = mills[i]!;
      setTRS(rotors, i, m.x, m.y, m.z, m.yaw, 0, m.phase + m.speed * time, m.scale, m.scale, m.scale);
    }
    if (mills.length) rotors.instanceMatrix.needsUpdate = true;
  };
  // initial pose so the first frame (before any update) is already sensible
  step(0);

  const part: DynamicPart = {
    update(_dt: number, time: number, _camera: THREE.Camera, _world: WorldState | null): void { step(time); },
    dispose(): void { owner.dispose(); },
  };
  return {
    part,
    info: {
      sailboats: sailors, ferries: ferry ? 1 : 0, gulls: gullCount, rotors: mills.length, paths, triangles, anchors: input.anchors,
      vesselsAt: (time: number) => all.map((v) => {
        const p = pathAt(v.path, v.s0 + v.speed * time, { x: 0, z: 0, hx: 0, hz: 1 });
        return { kind: v.kind === 3 ? 'ferry' as const : 'sailboat' as const, x: p.x, z: p.z, hx: p.hx, hz: p.hz };
      }),
    },
  };
}
