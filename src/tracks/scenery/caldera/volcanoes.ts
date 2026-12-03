/**
 * CALDERA ABYSS: the five volcanoes of the horizon, as the course's own meshes: hollow-flanked cones cut by deep radial gullies,
 * a broken crater rim with a lava lake in it, a smaller cone on one shoulder of each, lava flows down the flanks, lava bombs thrown
 * from the crater and a thick ash column, underlit by the fire, that spreads into a cloud. Each cone is its own mesh, so the ones
 * behind the boat are not drawn.
 *
 * THE LAVA CANNOT FLOAT: every flow vertex takes its height from `coneSurface`, the interpolation of the very triangles the cone is
 * drawn with, plus a small lift (tests/caldera-scenery measures it).
 */
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, clamp, float, fract, length, mix, mx_noise_float, pow, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3, ridged3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { LavaBatch, lavaMaterial, type LavaRow } from './art/lava';
import { rockMaterial } from './art/materials';
import { scaled } from './common';
import { SWELLS } from './flash';
import { buildSprites, createHaloMaterial, ownedPart, shared, spriteMesh, type CalderaFx, type SpriteSeed } from './fxKit';
import { VOLCANOES, calderaTerrainStyle } from './terrainStyle';

export const CONE_SEG = 60;
export const CONE_RINGS = 21;
/** Metres a flow stands over the rendered flank (far away: this reads as lava lying on it). */
export const FLOW_LIFT = 1.6;
/** The cones stand on the drowned floor of the archipelago. */
const BASE_Y = -34;
/** Where the course is, roughly (the notch of every crater opens toward it). */
const COURSE = { x: -250, z: 800 } as const;

export interface Cone {
  /** Segments round and rings out of this cone's grid. */
  seg: number; rings: number;
  index: number;
  x: number; z: number; r: number;
  /** Rim radius and the highest rim (absolute). */
  rim: number; top: number;
  notch: number;
  /** Grid of heights [ring][segment], ring 0 = crater floor centre. */
  radii: Float64Array;
  heights: Float64Array;
  /** How far each grid angle reaches, as a share of the radius: no cone is round in plan. */
  reach: Float64Array;
  flows: number[];
}

const TAU = Math.PI * 2;
const smooth = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const angDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** The cone of volcano `i` (pure). */
export function makeCone(i: number, SEG = CONE_SEG, RINGS = CONE_RINGS): Cone {
  const [x, z, r, h] = VOLCANOES[i]!;
  // (some mountains keep a narrow throat, some have blown their heads off wide)
  const rim = r * [0.15, 0.115, 0.095, 0.175, 0.13][i % 5]!;
  const top = Math.max(60, calderaTerrainStyle.land(x, z, 5000, 0)) + h;
  const notch = Math.atan2(COURSE.z - z, COURSE.x - x);
  const radii = new Float64Array(RINGS + 1);
  const heights = new Float64Array((RINGS + 1) * (SEG + 1));
  // each mountain is lopsided its own way: drawn out to one side, one lip standing higher than the other, and a whole sector of
  // one flank fallen away
  const skew = notch + 1.35 + i * 1.13;
  const high = notch + Math.PI + (i % 2 === 0 ? 0.75 : -0.9);
  const slid = notch + (i % 2 === 0 ? -1.9 : 1.65) + (i % 3) * 0.2;
  const reach = new Float64Array(SEG + 1);
  for (let j = 0; j <= SEG; j++) {
    const a = ((j % SEG) / SEG) * TAU;
    reach[j] = 1 + 0.28 * Math.cos(a - skew) + (fbm3(Math.cos(a) * 2.4 + i * 4.1, 4.4, Math.sin(a) * 2.4, 3) - 0.5) * 0.55;
  }
  const inner = 4;
  for (let k = 0; k <= RINGS; k++) {
    radii[k] = k <= inner ? (rim * k) / inner : rim + (r - rim) * Math.pow((k - inner) / (RINGS - inner), 1.15);
  }
  /** The broken rim, as a share of the cone's height: a wide notch toward the course, a second bite, teeth between them. */
  const lipAt = (a: number): number => {
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    const lean = Math.cos(angDiff(a, high));
    return 1 - 0.17 * smooth(1 - Math.abs(angDiff(a, notch)) / 0.55) - 0.11 * smooth(1 - Math.abs(angDiff(a, notch + 2.5 + i * 0.4)) / 0.34)
      - 0.2 * (1 - lean) * 0.5 + 0.09 * smooth(1 - Math.abs(angDiff(a, high)) / 0.42) - 0.13 * smooth(1 - Math.abs(angDiff(a, slid)) / 0.6)
      + (fbm3(cx * 3.1 + i * 7, 2.2, cz * 3.1, 3) - 0.5) * 0.12 + (fbm3(cx * 9.3 - i, 7.7, cz * 9.3 + i, 2) - 0.5) * 0.15;
  };
  for (let k = 0; k <= RINGS; k++) {
    const d = radii[k]!;
    for (let j = 0; j <= SEG; j++) {
      const a = ((j % SEG) / SEG) * TAU;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      // (inside the crater the teeth die away toward the one point of its floor)
      const lip = k >= inner ? lipAt(a) : 0.93 + (lipAt(a) - 0.93) * (k / inner);
      const rimY = BASE_Y + (top - BASE_Y) * lip;
      let y: number;
      if (k <= inner) {
        const t = k / inner;
        y = rimY - h * 0.17 * (1 - t * t * t);
      } else {
        const t = (d - rim) / (r - rim);
        // hollow flanks: steep under the crater, sweeping out flat at the foot; on one side of the mountain far hollower than on
        // the other, which bellies out in an old shield
        const bow = 1.85 + 0.72 * Math.cos(angDiff(a, skew + 1.7)) + (fbm3(cx * 1.7 - i, 9.1, cz * 1.7 + i, 2) - 0.5) * 0.7;
        y = BASE_Y + (rimY - BASE_Y) * Math.pow(1 - t, bow);
        // deep narrow gullies running down the flank between broad ribs, wandering as they fall, strongest high on the flank
        // (the gullies bunch and spread round the mountain: evenly spaced they striped it)
        const warp = (fbm3(cx * 2.3 + i, t * 3.1, cz * 2.3 - i, 2) - 0.5) * 4.6 + Math.sin(a * 2 + i * 2.1) * 1.7 + Math.sin(a * 3 - i) * 0.9;
        const great = Math.pow(1 - Math.abs(Math.sin(a * 6 + warp + i * 1.7)), 2.4);
        const small = Math.pow(1 - Math.abs(Math.sin(a * 13 - warp * 1.9 + i * 0.6)), 2);
        const buttress = ridged3(cx * 4.1 + i * 3.3, t * 1.7, cz * 4.1 - i, 3) - 0.55;
        const rough = fbm3(cx * 11 + i, t * 9, cz * 11, 3) - 0.5;
        const env = smooth(t / 0.16) * (1 - smooth((t - 0.5) / 0.46));
        y += (buttress * h * 0.14 + rough * h * 0.06 - great * h * 0.095 - small * h * 0.032 * smooth((t - 0.12) / 0.2)) * env;
        // the fallen sector: a hollow bitten out below the rim, its debris humped up further down
        const sector = smooth(1 - Math.abs(angDiff(a, slid + (t - 0.3) * 0.5)) / 0.7);
        y += sector * h * (-0.13 * smooth(t / 0.12) * (1 - smooth((t - 0.2) / 0.3)) + 0.075 * smooth((t - 0.4) / 0.14) * (1 - smooth((t - 0.6) / 0.26)));
      }
      heights[k * (SEG + 1) + j] = y;
    }
  }
  // flows leave the notch and a few other low places of the rim
  const flows = [notch, notch + 0.34, notch - 0.8 - (i % 3) * 0.2, notch + 1.9 + (i % 2) * 0.5].slice(0, 3 + (i % 2));
  return { seg: SEG, rings: RINGS, index: i, x, z, r, rim, top, notch, radii, heights, reach, flows };
}

/** Height (absolute) of the drawn flank at polar (angle, radius): linear on the very triangles of the mesh. */
export function coneSurface(c: Cone, angle: number, d: number): number {
  const a = (((angle % TAU) + TAU) % TAU) / TAU * c.seg;
  const j = Math.min(c.seg - 1, Math.floor(a));
  const fj = a - j;
  let k = 0;
  while (k < c.rings - 1 && c.radii[k + 1]! < d) k++;
  const fk = Math.min(1, Math.max(0, (d - c.radii[k]!) / (c.radii[k + 1]! - c.radii[k]! || 1)));
  const H = (kk: number, jj: number): number => c.heights[kk * (c.seg + 1) + jj]!;
  // GeoBuilder.grid splits each quad along (row, col+1) - (row+1, col)
  if (fj + fk <= 1) return H(k, j) + (H(k, j + 1) - H(k, j)) * fj + (H(k + 1, j) - H(k, j)) * fk;
  return H(k + 1, j + 1) + (H(k + 1, j) - H(k + 1, j + 1)) * (1 - fj) + (H(k, j + 1) - H(k + 1, j + 1)) * (1 - fk);
}

/** World point of the flank at polar coordinates (straight lines between two grid angles, like the mesh). */
function conePoint(c: Cone, angle: number, d: number, lift: number): [number, number, number] {
  const step = TAU / c.seg;
  const a0 = Math.floor(angle / step) * step;
  const f = (angle - a0) / step;
  const j = ((Math.floor(angle / step) % c.seg) + c.seg) % c.seg;
  const near = c.reach[j]! * (1 - f);
  const next = c.reach[j + 1]! * f;
  const x = c.x + (Math.cos(a0) * near + Math.cos(a0 + step) * next) * d;
  const z = c.z + (Math.sin(a0) * near + Math.sin(a0 + step) * next) * d;
  return [x, coneSurface(c, angle, d) + lift, z];
}

function coneMesh(c: Cone, g: GeoBuilder): void {
  const cols = c.seg + 1;
  const pts = new Float32Array((c.rings + 1) * cols * 3);
  for (let k = 0; k <= c.rings; k++) {
    for (let j = 0; j <= c.seg; j++) {
      const a = ((j % c.seg) / c.seg) * TAU;
      const o = (k * cols + j) * 3;
      pts[o] = c.x + Math.cos(a) * c.radii[k]! * c.reach[j]!;
      pts[o + 1] = c.heights[k * cols + j]!;
      pts[o + 2] = c.z + Math.sin(a) * c.radii[k]! * c.reach[j]!;
    }
  }
  g.grid(c.rings + 1, cols, pts, { closeCols: true });
}

/** Metres the crater's lava stands over the ground under it, at most. */
export const LAKE_LIFT = 4;

/**
 * The lava in the crater: level in the bottom of the bowl, and where the broken rim lies lower than that it follows the ground out
 * through the notch. (A flat disc stood sixty metres in the air on the notch side.)
 */
export function craterLakeRows(c: Cone, seg = 22, rings = 6): Array<Array<{ x: number; y: number; z: number; angle: number; d: number }>> {
  const level = coneSurface(c, 0, 0) + 6;
  const out: Array<Array<{ x: number; y: number; z: number; angle: number; d: number }>> = [];
  for (let i = 0; i <= rings; i++) {
    const f = i / rings;
    const row: Array<{ x: number; y: number; z: number; angle: number; d: number }> = [];
    for (let j = 0; j <= seg; j++) {
      const angle = ((j % seg) / seg) * TAU;
      const d = c.rim * 0.9 * f * (1 + 0.1 * Math.sin(angle * 3 + c.index * 5) + 0.06 * Math.sin(angle * 5 + c.index));
      const [x, , z] = conePoint(c, angle, d, 0);
      row.push({ x, y: Math.min(level, coneSurface(c, angle, d) + LAKE_LIFT), z, angle, d });
    }
    out.push(row);
  }
  return out;
}

function craterLake(c: Cone, b: LavaBatch): void {
  const rows = craterLakeRows(c);
  const cols = rows[0]!.length;
  const pts = new Float32Array(rows.length * cols * 3);
  const co = new Float32Array(rows.length * cols * 4);
  rows.forEach((row, i) => {
    const f = i / (rows.length - 1);
    row.forEach((p, j) => {
      const k = i * cols + j;
      pts[k * 3] = p.x; pts[k * 3 + 1] = p.y; pts[k * 3 + 2] = p.z;
      co[k * 4] = p.x - c.x + c.index * 37;
      co[k * 4 + 1] = p.z - c.z + c.index * 19;
      co[k * 4 + 2] = 1 - f * f * f;
      co[k * 4 + 3] = 0.72 + (1 - f) * 0.2;
    });
  });
  b.grid(rows.length, cols, pts, co);
}

export interface Shoulder { x: number; y: number; z: number; r: number; h: number }

/**
 * The smaller cone on one shoulder of volcano `c`: draped on the flank itself (every vertex is the drawn flank plus its own swell),
 * its foot sunk into the slope, so no edge of it can stand in the air.
 */
function shoulderCone(c: Cone, g: GeoBuilder, seg: number): Shoulder {
  const at = c.notch + (c.index % 2 === 0 ? 1.12 : -1.68);
  /** How far the flank reaches toward a world angle, and so the polar radius of a world point on it. */
  const spread = (a: number): number => c.reach[Math.round(((((a % TAU) + TAU) % TAU) / TAU) * c.seg)]!;
  const far = c.r * 0.43 * spread(at);
  const r = c.r * 0.185;
  const h = (c.top - BASE_Y) * 0.15;
  const x = c.x + Math.cos(at) * far;
  const z = c.z + Math.sin(at) * far;
  const rings = 7;
  const cols = seg + 1;
  const pts = new Float32Array((rings + 1) * cols * 3);
  let mid = 0;
  for (let k = 0; k <= rings; k++) {
    for (let j = 0; j <= seg; j++) {
      const a = ((j % seg) / seg) * TAU;
      const t = k / rings;
      const rough = 1 + (fbm3(Math.cos(a) * 4 + c.index, t * 3, Math.sin(a) * 4, 2) - 0.5) * 0.5;
      const px = x + Math.cos(a) * r * t * rough;
      const pz = z + Math.sin(a) * r * t * rough;
      const toward = Math.atan2(pz - c.z, px - c.x);
      const ground = coneSurface(c, toward, Math.hypot(px - c.x, pz - c.z) / spread(toward));
      // a pit, a ragged rim a fifth of the way out, then a hollow flank down into the slope
      const rim = 0.22;
      const swell = t < rim ? h * (0.55 + 0.45 * (t / rim) ** 2) : h * Math.pow(1 - (t - rim) / (1 - rim), 1.9);
      const y = ground + swell * (0.82 + 0.36 * (rough - 0.75)) - (k === rings ? 9 : 0);
      if (k === 0) mid = y;
      const o = (k * cols + j) * 3;
      pts[o] = px; pts[o + 1] = y; pts[o + 2] = pz;
    }
  }
  g.grid(rings + 1, cols, pts, { closeCols: true });
  return { x, y: mid, z, r, h };
}

/** The flows of a cone as lava rows (the vertices a test compares with `coneSurface`). */
export function coneFlowRows(c: Cone, flow: number): { rows: LavaRow[]; samples: Array<{ angle: number; d: number }> } {
  const a0 = c.flows[flow]!;
  const rows: LavaRow[] = [];
  const samples: Array<{ angle: number; d: number }> = [];
  const reach = c.r * (flow === 0 ? 0.86 : 0.42 + 0.22 * ((flow * 7 + c.index * 3) % 3) / 2);
  const n = 46;
  let along = 0;
  let px = 0;
  let py = 0;
  let pz = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const d = c.rim * 0.9 + (reach - c.rim * 0.9) * t;
    const wiggle = Math.sin(t * 9 + flow * 2.1 + c.index) * 0.07 * t + (fbm3(t * 6, flow * 3.7, c.index, 2) - 0.5) * 0.46 * t;
    const angle = a0 + wiggle;
    // a channel that swells into pools where the slope eases and pinches to a thread where it steepens
    const swell = Math.max(0.28, 1 + (fbm3(t * 11, flow * 5.3 + 1.7, c.index * 2.9, 2) - 0.5) * 3.1);
    const width = (flow === 0 ? 17 : 10) * (0.5 + t * 0.95) * (1 - smooth((t - 0.82) / 0.18) * 0.65) * swell;
    const half = width / Math.max(d, 1);
    const [x, y, z] = conePoint(c, angle, d, FLOW_LIFT);
    if (i > 0) along += Math.hypot(x - px, y - py, z - pz);
    px = x; py = y; pz = z;
    const l = conePoint(c, angle - half, d, FLOW_LIFT);
    const r = conePoint(c, angle + half, d, FLOW_LIFT);
    rows.push({ x, y, z, sx: (r[0] - l[0]) / 2, sy: (r[1] - l[1]) / 2, sz: (r[2] - l[2]) / 2, along, heat: 0.62 - t * 0.5 });
    samples.push({ angle, d });
  }
  return { rows, samples };
}

/** A flow ribbon with every one of its vertices on the flank (a ribbon built from its rows alone would cut the ridges). */
function flowGrid(c: Cone, flow: number, b: LavaBatch, cols: number): void {
  const { rows, samples } = coneFlowRows(c, flow);
  const pts = new Float32Array(rows.length * cols * 3);
  const co = new Float32Array(rows.length * cols * 4);
  rows.forEach((row, i) => {
    const s = samples[i]!;
    const half = Math.hypot(row.sx, row.sz) / Math.max(1, s.d);
    for (let j = 0; j < cols; j++) {
      const u = (j / (cols - 1)) * 2 - 1;
      const [x, y, z] = conePoint(c, s.angle + u * half, s.d, FLOW_LIFT + (1 - u * u) * 1.2);
      const k = i * cols + j;
      pts[k * 3] = x; pts[k * 3 + 1] = y; pts[k * 3 + 2] = z;
      co[k * 4] = u * Math.hypot(row.sx, row.sz) + c.index * 31 + flow * 11;
      co[k * 4 + 1] = row.along;
      co[k * 4 + 2] = Math.max(0, 1 - Math.pow(Math.abs(u), 1.6)) * Math.min(1, (rows.length - 1 - i) / 8 + 0.2);
      co[k * 4 + 3] = row.heat;
    }
  });
  b.grid(rows.length, cols, pts, co);
}

// ───────────────────────────── ash and bombs ─────────────────────────────

/** The ash column: huge soft puffs that rise, widen and spread downwind, underlit orange near the crater; visible for kilometres. */
function createAshMaterial(fx: CalderaFx): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'caldera:ashColumn';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as THREE.Node<'float'>;
  const k = fract(t.div(info.y).add(info.z));
  const age = k.mul(info.y);
  const spread = k.mul(k);
  const pos = org.add(vec3(vel.x.mul(age).mul(spread.mul(2.2).add(0.2)), vel.y.mul(age).mul(float(1).sub(k.mul(0.46))), vel.z.mul(age).mul(spread.mul(2.2).add(0.2))));
  m.positionNode = pos;
  m.scaleNode = vec2(info.x.mul(float(0.45).add(k.mul(2.3))));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  const n = mx_noise_float(vec3(q.x.mul(3.6).add(info.w.mul(11)), q.y.mul(3.6), t.mul(0.035).add(info.w.mul(5))));
  const n2 = mx_noise_float(vec3(q.x.mul(8.2).add(info.w.mul(3)), q.y.mul(8.2), t.mul(0.06)));
  const body = smoothstep(0.34, 0.92, d.add(n.mul(0.42)).add(n2.mul(0.2))).oneMinus();
  const fade = smoothstep(0.0, 0.05, k).mul(smoothstep(0.55, 1.0, k).oneMinus());
  // lit from below by the crater at first, then dark ash with a ragged warm underside
  const under = smoothstep(0.35, -0.4, q.y.add(n.mul(0.2)));
  const young = smoothstep(0.0, 0.26, k).oneMinus();
  const dark = mix(vec3(0.034, 0.026, 0.03), vec3(0.11, 0.083, 0.088), smoothstep(-0.1, 0.45, n2.add(q.y)));
  m.colorNode = dark.add(vec3(1.05, 0.28, 0.045).mul(young.mul(young))).add(vec3(0.34, 0.095, 0.03).mul(under));
  m.opacityNode = clamp(body.mul(fade).mul(0.86), 0, 0.9).mul(smoothstep(180, 420, length(pos.sub(cameraPosition))));
  return m;
}

/** Lava bombs: slow ballistic gobs thrown from the crater, trailing from white-orange to dull red. */
function createBombMaterial(fx: CalderaFx): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'caldera:lavaBombs';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  m.blending = THREE.AdditiveBlending;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as THREE.Node<'float'>;
  const k = fract(t.div(info.y).add(info.z));
  const age = k.mul(info.y);
  m.positionNode = org.add(vel.mul(age)).add(vec3(0, -4.2, 0).mul(age.mul(age)));
  m.scaleNode = vec2(info.x.mul(float(1).sub(k.mul(0.45))));
  const d = length(uv().sub(0.5)).mul(2);
  m.colorNode = mix(vec3(2.6, 1.0, 0.18), vec3(1.2, 0.16, 0.02), smoothstep(0.1, 0.75, k));
  m.opacityNode = pow(smoothstep(0.0, 1.0, d).oneMinus(), 1.4).mul(smoothstep(0.0, 0.04, k)).mul(smoothstep(0.8, 1.0, k).oneMinus());
  return m;
}

// ───────────────────────────── build ─────────────────────────────

export interface VolcanoInfo { cones: Cone[]; flows: number }

let lastInfo: VolcanoInfo | null = null;
/** What the last build made (tests). */
export const volcanoInfo = (): VolcanoInfo | null => lastInfo;

export function buildVolcanoes(ctx: BuildContext, fx: CalderaFx): void {
  const rnd = ctx.rng('volcanoes');
  const coarse = ctx.quality === 'low' || ctx.quality === 'medium';
  const cones = VOLCANOES.map((_v, i) => (ctx.quality === 'low' ? makeCone(i, 32, 10) : coarse ? makeCone(i, 35, 12) : ctx.quality === 'high' ? makeCone(i, 52, 19) : makeCone(i, 54, 20)));
  const bodies: Array<[string, GeoBuilder]> = [];
  const lava = new LavaBatch();
  const lakes = new LavaBatch();
  const halos: SpriteSeed[] = [];
  const ash: SpriteSeed[] = [];
  const bombs: SpriteSeed[] = [];
  let flows = 0;
  for (const c of cones) {
    // the lean presets draw the five in two meshes (north and south of the course's middle) to spare draw calls
    const key = coarse ? (c.z > COURSE.z ? 'south' : 'north') : String(c.index);
    let body = bodies.find((b) => b[0] === key)?.[1];
    if (!body) { body = new GeoBuilder(); bodies.push([key, body]); }
    coneMesh(c, body);
    const side = shoulderCone(c, body, coarse ? 12 : 18);
    lakes.pool(side.x, side.y + 2.5, side.z, side.r * 0.2, 0.7, c.index * 7 + 3, 0.8, 0, 12, 2);
    halos.push({ x: side.x, y: side.y + side.h * 0.35, z: side.z, vx: 0, vy: 0, vz: 0, size: side.r * 1.25, life: 1, phase: 0.4, seed: c.index * 0.29 + 0.2 });
    for (let f = 0; f < c.flows.length; f++) { flowGrid(c, f, lava, coarse ? 3 : 5); flows++; }
    const floor = coneSurface(c, 0, 0);
    craterLake(c, lakes);
    halos.push({ x: c.x, y: floor + c.rim * 0.9, z: c.z, vx: 0, vy: 0, vz: 0, size: c.rim * 4.6, life: 1, phase: 0, seed: c.index * 0.13 });
    halos.push({ x: c.x, y: floor + 22, z: c.z, vx: 0, vy: 0, vz: 0, size: c.rim * 1.7, life: 1, phase: 0.75, seed: c.index * 0.13 + 0.05 });
    for (let k = 0; k < scaled(34, ctx.q.density, 14); k++) {
      ash.push({
        x: c.x + (rnd() - 0.5) * c.rim * 0.7, y: floor + 20 + rnd() * 20, z: c.z + (rnd() - 0.5) * c.rim * 0.7,
        vx: 2.4 + (rnd() - 0.5) * 2.4, vy: 8 + rnd() * 5, vz: 1.2 + (rnd() - 0.5) * 2.4,
        size: c.rim * (0.75 + rnd() * 0.5), life: 52 + rnd() * 20, phase: (k + rnd() * 0.7) / scaled(34, ctx.q.density, 14), seed: rnd(),
      });
    }
    for (let k = 0; k < scaled(c.index === 0 ? 70 : 36, ctx.q.density, 14); k++) {
      const a = rnd() * TAU;
      const out = 6 + rnd() * 20;
      bombs.push({
        x: c.x, y: floor + 12, z: c.z, vx: Math.cos(a) * out, vy: 34 + rnd() * 34, vz: Math.sin(a) * out,
        size: 5 + rnd() * rnd() * 13, life: 9 + rnd() * 8, phase: rnd(), seed: rnd(),
      });
    }
  }
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  for (const [key, body] of bodies) {
    const geo = body.build(true);
    const mesh = new THREE.Mesh(geo, rockMaterial(ctx, 'volcano'));
    mesh.name = `caldera:volcanoCone:${key}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.cullDist = 4200;
    // (kept apart on the rich presets: joined into one mesh again, all five were drawn wherever the boat looked)
    if (!coarse) mesh.userData.noMerge = true;
    mesh.matrixAutoUpdate = false;
    ctx.root.add(mesh);
    meshes.push(mesh);
    geos.push(geo);
  }
  for (const [geo, name] of [[lava.build(), 'caldera:volcanoFlows'], [lakes.build(), 'caldera:craterLakes']] as const) {
    if (!geo) continue;
    const m = new THREE.Mesh(geo, lavaMaterial(ctx, 'flow'));
    m.name = name;
    m.userData.cullDist = 4200;
    m.matrixAutoUpdate = false;
    ctx.root.add(m);
    meshes.push(m);
    geos.push(geo);
  }
  const halo = shared(fx, 'halo:volcano', () => createHaloMaterial(fx, SWELLS.volcano, '#ff4a10', 0.34, '#ffa040', 1.1));
  const haloGeo = buildSprites(halos, 600);
  const ashGeo = buildSprites(ash, 900);
  const bombGeo = buildSprites(bombs, 500);
  geos.push(haloGeo, ashGeo, bombGeo);
  meshes.push(
    spriteMesh(ctx, 'caldera:volcanoGlow', haloGeo, halo, { renderOrder: 3, cullDist: 4200, frustumCulled: false }),
    spriteMesh(ctx, 'caldera:ashPlume', ashGeo, shared(fx, 'ash:column', () => createAshMaterial(fx)), { renderOrder: 2, cullDist: 4200, frustumCulled: false }),
    spriteMesh(ctx, 'caldera:lavaBombs', bombGeo, shared(fx, 'bombs', () => createBombMaterial(fx)), { renderOrder: 4, cullDist: 4200, frustumCulled: false }),
  );
  ownedPart(ctx, meshes, geos);
  lastInfo = { cones, flows };
}
