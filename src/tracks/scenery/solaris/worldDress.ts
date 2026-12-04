/**
 * Dressing of the islands: terraced villages (white plaster cubes with terracotta hip roofs and blue terraces,
 * foundations that step down the slope), blue-domed chapels, windmill towers (their sails turn: see worldLife),
 * lighthouses, the monastery on its crag, cypress rows, harbour moles with moored caiques, sea-cave mouths on the
 * stacks and a handful of sun-glint facets. Every static piece goes into ONE builder per library material in a fixed
 * kit chunk (no shadow casting), so the whole archipelago costs one draw per material.
 */
import * as THREE from 'three/webgpu';
import { smoothstep } from '../../../core/math';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { ClothPlacement } from '../kit/fx';
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import type { DressTarget } from './worldPlan';
import { CircleGrid } from './worldKit';

export interface Palette {
  plaster: GeoBuilder;
  terracotta: GeoBuilder;
  limestone: GeoBuilder;
  foliage: GeoBuilder;
  blue: GeoBuilder;
  dark: GeoBuilder;
  glint: GeoBuilder;
}

export function makePalette(ctx: BuildContext): Palette {
  const k = ctx.kit;
  return {
    plaster: k.surface('plaster', 0, 0, false),
    terracotta: k.surface('terracotta', 0, 0, false),
    limestone: k.surface('limestone', 0, 0, false),
    foliage: k.surface('foliage', 0, 0, false),
    blue: k.surface('canvasCyan', 0, 0, false),
    dark: k.surface('darkConcrete', 0, 0, false),
    glint: k.emissive('#fff3d2', 6, 0, 0),
  };
}

export interface WindmillRecord {
  /** Rotor hub (world). */
  x: number; y: number; z: number;
  /** Yaw of the rotor's facing (local -Z). */
  yaw: number;
  scale: number;
  /** Rad/s. */
  speed: number;
  phase: number;
}

export interface DressStats {
  houses: number;
  chapels: number;
  windmills: number;
  lighthouses: number;
  monasteries: number;
  cypress: number;
  moles: number;
  boats: number;
  caves: number;
  cormorants: number;
  glints: number;
  /** Centres of the villages (for gull flocks and flags). */
  hubs: Array<{ x: number; y: number; z: number; id: string }>;
}

export function newStats(): DressStats {
  return { houses: 0, chapels: 0, windmills: 0, lighthouses: 0, monasteries: 0, cypress: 0, moles: 0, boats: 0, caves: 0, cormorants: 0, glints: 0, hubs: [] };
}

/** Meltemi: the wind blows from the north, so rotors face north (-Z) and pennants stream south. */
export const WIND_ROTOR_YAW = 0;
export const WIND_FLAG_YAW = -Math.PI / 2;

export interface House {
  x: number; z: number; w: number; d: number; yaw: number; roof: 0 | 1 | 2; upper: boolean;
}

type HeightQuery = (x: number, z: number) => number;

export interface DressEnv {
  ctx: BuildContext;
  pal: Palette;
  rng: () => number;
  H: HeightQuery;
  /** Where the course is (houses face it). */
  toward: { x: number; z: number };
  windmills: WindmillRecord[];
  flags: ClothPlacement[];
  stats: DressStats;
  sea: number;
  density: number;
}

const rot45 = /*@__PURE__*/ new THREE.Matrix4().makeRotationY(Math.PI / 4);
const mA = /*@__PURE__*/ new THREE.Matrix4();
const mS = /*@__PURE__*/ new THREE.Matrix4();

// ───────────────────────────── village placement ─────────────────────────────

export interface Village {
  houses: House[];
  grid: CircleGrid;
  cx: number;
  cz: number;
}

/** Choose house sites on the slopes facing the course. Pure placement: no geometry yet. */
export function placeVillage(t: DressTarget, env: DressEnv, want: number, harbour: { x: number; z: number } | null): Village {
  const { rng, H } = env;
  const houses: House[] = [];
  const grid = new CircleGrid(10);
  const face = Math.atan2(env.toward.z - t.z, env.toward.x - t.x);
  const hMax = Math.min(t.peak * 0.7, 70);
  const hMin = t.cove ? 1.6 : 2.6;
  const baseYaw = rng() * Math.PI;
  let cx = 0;
  let cz = 0;
  const tries = want * 110;
  for (let n = 0; n < tries && houses.length < want; n++) {
    const a = rng() < 0.9 ? face + (rng() + rng() + rng() - 1.5) * 0.95 : rng() * Math.PI * 2;
    const r = (0.18 + 0.82 * Math.sqrt(rng())) * t.radius * 1.0;
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    const h = H(x, z);
    if (h < hMin || h > hMax) continue;
    const hx = (H(x + 3.5, z) - H(x - 3.5, z)) / 7;
    const hz = (H(x, z + 3.5) - H(x, z - 3.5)) / 7;
    const g = Math.hypot(hx, hz);
    if (g > 1.15) continue;
    let dens = fbm3(x * 0.02 + t.seed, 1.7, z * 0.02, 3);
    if (harbour) dens += 0.26 * (1 - smoothstep(30, 120, Math.hypot(x - harbour.x, z - harbour.z)));
    if (dens < 0.4) continue;
    // far-field houses are scaled up ~1.5x so a village reads as a cluster of white cubes from a kilometre away
    const w = 6.6 + rng() * 5.2;
    const d = 5.6 + rng() * 3.8;
    const rad = (w + d) * 0.25;
    if (grid.hits(x, z, rad, 0.8)) continue;
    let yaw: number;
    if (g > 0.12) yaw = Math.atan2(-hx, -hz) + (rng() - 0.5) * 0.24; // long side along the contour
    else yaw = baseYaw + Math.floor(rng() * 2) * Math.PI / 2 + (rng() - 0.5) * 0.5;
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    let lo = h;
    let hi = h;
    for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const px = x + (cs * ox * w * 0.5 + sn * oz * d * 0.5);
      const pz = z + (-sn * ox * w * 0.5 + cs * oz * d * 0.5);
      const ph = H(px, pz);
      if (ph < lo) lo = ph;
      if (ph > hi) hi = ph;
    }
    if (lo < 0.8 || hi - lo > 8.2) continue;
    const roll = rng();
    houses.push({ x, z, w, d, yaw, roof: roll < 0.64 ? 1 : roll < 0.76 ? 2 : 0, upper: rng() < 0.2 });
    grid.add(x, z, rad);
    cx += x; cz += z;
  }
  const k = Math.max(1, houses.length);
  return { houses, grid, cx: cx / k, cz: cz / k };
}

/** Emit the houses of a village on the real surface (`H` = the rendered mesh). */
export function buildHouses(v: Village, env: DressEnv, near: number): void {
  const { pal, rng, H, stats } = env;
  for (const h of v.houses) {
    const cs = Math.cos(h.yaw);
    const sn = Math.sin(h.yaw);
    let lo = H(h.x, h.z);
    let hi = lo;
    for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const ph = H(h.x + (cs * ox * h.w * 0.5 + sn * oz * h.d * 0.5), h.z + (-sn * ox * h.w * 0.5 + cs * oz * h.d * 0.5));
      if (ph < lo) lo = ph;
      if (ph > hi) hi = ph;
    }
    const wallH = 3.1 + rng() * 2.6; // squat: on a slope the downhill face is already tall
    const base = Math.max(lo - 0.5, hi - 8.6);
    const top = hi + wallH;
    // a share of the houses in warm bare stone, so a village is not one stack of identical white cubes
    const stone = Math.abs(Math.sin(h.x * 12.9898 + h.z * 78.233) * 43758.5453) % 1 < 0.24;
    (stone ? pal.limestone : pal.plaster).box(xf(h.x, (base + top) / 2, h.z, h.w, top - base, h.d, h.yaw));
    let roofY = top;
    if (h.upper) {
      const uw = h.w * (0.5 + rng() * 0.2);
      const ud = h.d * (0.55 + rng() * 0.2);
      const uh = 3.4 + rng() * 1.2;
      const ox = (rng() - 0.5) * (h.w - uw) * 0.8;
      const oz = (rng() - 0.5) * (h.d - ud) * 0.8;
      const ux = h.x + cs * ox + sn * oz;
      const uz = h.z - sn * ox + cs * oz;
      pal.plaster.box(xf(ux, top + uh / 2, uz, uw, uh, ud, h.yaw));
      roofY = top + uh;
      if (h.roof === 1) hipRoof(pal.terracotta, ux, roofY, uz, uw, ud, h.yaw, 1.7);
    } else if (h.roof === 1) {
      hipRoof(pal.terracotta, h.x, top, h.z, h.w, h.d, h.yaw, 0.3 * Math.min(h.w, h.d) + 0.5);
    } else if (h.roof === 2) {
      // blue-washed terrace: one quad on the roof
      quadAt(pal.blue, h.x, top + 0.06, h.z, h.w * 0.86, h.d * 0.86, h.yaw);
    }
    stats.houses++;
    // sun glints: a solar-heater facet on some near flat roofs and a bright tile on some terracotta
    if (near > 0 && rng() < 0.12 * near) {
      const gy = roofY + (h.roof === 1 && !h.upper ? 1.0 : 0.5);
      env.pal.glint.box(xf(h.x + (rng() - 0.5) * h.w * 0.3, gy, h.z + (rng() - 0.5) * h.d * 0.3, 2.6, 0.12, 1.8, h.yaw, -0.45));
      stats.glints++;
    }
  }
}

const qp = /*@__PURE__*/ new Float32Array(12);

/** One horizontal quad (w x d, turned by yaw) facing up. */
function quadAt(b: GeoBuilder, x: number, y: number, z: number, w: number, d: number, yaw: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // rows run along local Z, columns along local X: column x row = +Y when X x Z... use flip to face up
  let k = 0;
  for (const lz of [-d / 2, d / 2]) {
    for (const lx of [-w / 2, w / 2]) {
      qp[k++] = x + c * lx + s * lz; qp[k++] = y; qp[k++] = z - s * lx + c * lz;
    }
  }
  b.grid(2, 2, qp, { flip: true });
}

function hipRoof(b: GeoBuilder, x: number, y: number, z: number, w: number, d: number, yaw: number, height: number): void {
  // truncated 4-sided pyramid: a unit 4-gon (corners on the axes) turned 45 deg, scaled to the footprint
  mA.copy(xf(x, y, z, 1, 1, 1, yaw));
  mS.makeScale((w * 0.5 + 0.35) * Math.SQRT2, 1, (d * 0.5 + 0.35) * Math.SQRT2);
  mA.multiply(mS).multiply(rot45);
  b.cyl(mA, 1, 0.16, height, 4, 'top');
}

// ───────────────────────────── landmarks ─────────────────────────────

function chapel(env: DressEnv, x: number, z: number, yaw: number): void {
  const { pal, H } = env;
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  let lo = H(x, z);
  let hi = lo;
  for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    const ph = H(x + cs * ox * 3.4 + sn * oz * 3.9, z - sn * ox * 3.4 + cs * oz * 3.9);
    lo = Math.min(lo, ph); hi = Math.max(hi, ph);
  }
  const base = Math.max(lo - 0.6, hi - 6.5);
  const wallTop = hi + 5.4;
  pal.plaster.box(xf(x, (base + wallTop) / 2, z, 6.8, wallTop - base, 7.8, yaw));
  // dome drum + blue dome + cross
  pal.plaster.cyl(xf(x, wallTop, z, 1, 1, 1, yaw), 2.7, 2.7, 1.5, 8, 'top');
  pal.blue.sphere(xf(x, wallTop + 1.5, z, 2.95, 2.6, 2.95, yaw), 8, 3, 0, Math.PI / 2);
  pal.plaster.cyl(xf(x, wallTop + 4.0, z, 1, 1, 1, yaw), 0.14, 0.14, 2.0, 4, 'both');
  pal.plaster.boxAt(x, wallTop + 5.4, z, 1.2, 0.2, 0.2, yaw);
  // bell gable on the front
  const fx = x + sn * 4.0;
  const fz = z + cs * 4.0;
  pal.plaster.box(xf(fx, wallTop + 1.1, fz, 2.0, 2.2, 0.8, yaw));
  env.stats.chapels++;
}

/** Windmill tower; registers the rotor (hub, facing, speed) that worldLife animates. */
function windmill(env: DressEnv, x: number, z: number, scale: number): void {
  const { pal, H, rng } = env;
  const g = H(x, z);
  let lo = g;
  for (let k = 0; k < 4; k++) lo = Math.min(lo, H(x + Math.cos(k * 1.57) * 3.4 * scale, z + Math.sin(k * 1.57) * 3.4 * scale));
  const base = lo - 1.4;
  const h = 9.4 * scale;
  pal.limestone.cyl(xf(x, base, z), 3.7 * scale, 3.3 * scale, g + 0.9 - base, 8, 'none');
  pal.plaster.cyl(xf(x, g + 0.9, z), 3.25 * scale, 2.35 * scale, h, 8, 'none');
  pal.dark.boxAt(x, g + 1.1 + 1.0 * scale, z + 3.2 * scale, 1.0 * scale, 2.0 * scale, 0.5, 0);
  pal.terracotta.cyl(xf(x, g + 0.9 + h, z), 2.8 * scale, 0.2, 3.4 * scale, 8, 'bottom');
  const yaw = WIND_ROTOR_YAW + (rng() - 0.5) * 0.7;
  // rotor hub on the windward side (local -Z)
  const off = 2.2 * scale + 0.7;
  env.windmills.push({
    x: x - Math.sin(yaw) * off, y: g + 0.9 + h * 0.8, z: z - Math.cos(yaw) * off, yaw, scale,
    speed: 0.3 + rng() * 0.35, phase: rng() * 6.28,
  });
  env.stats.windmills++;
}

function lighthouse(env: DressEnv, x: number, z: number, scale: number): void {
  const { pal, H } = env;
  const g = H(x, z);
  let lo = g;
  for (let k = 0; k < 6; k++) lo = Math.min(lo, H(x + Math.cos(k * 1.05) * 4.2 * scale, z + Math.sin(k * 1.05) * 4.2 * scale));
  const base = lo - 1.5;
  const s = scale;
  // keeper's house and enclosure wall
  pal.plaster.boxAt(x + 6.5 * s, g + 1.8, z + 2 * s, 7 * s, 3.6, 4.4 * s, 0.3);
  hipRoof(pal.terracotta, x + 6.5 * s, g + 3.6, z + 2 * s, 7 * s, 4.4 * s, 0.3, 1.6);
  pal.limestone.cyl(xf(x, base, z), 5.2 * s, 4.4 * s, g + 0.6 - base, 12, 'none');
  pal.plaster.cyl(xf(x, g + 0.6, z), 3.9 * s, 2.5 * s, 18 * s, 12, 'none');
  // two terracotta bands proud of the tapering tower (tower radius 3.9 s at the foot, 2.5 s at the gallery)
  const tr = (y: number): number => (3.9 - 1.4 * (y / 18)) * s + 0.18;
  pal.terracotta.cyl(xf(x, g + 0.6 + 6 * s, z), tr(6), tr(8.4), 2.4 * s, 12, 'none');
  pal.terracotta.cyl(xf(x, g + 0.6 + 12 * s, z), tr(12), tr(14), 2.0 * s, 12, 'none');
  const top = g + 0.6 + 18 * s;
  pal.limestone.cyl(xf(x, top, z), 3.5 * s, 3.5 * s, 0.7 * s, 12, 'both');
  pal.glint.cyl(xf(x, top + 0.7 * s, z), 1.9 * s, 1.9 * s, 2.5 * s, 10, 'none');
  for (let k = 0; k < 4; k++) pal.dark.boxAt(x + Math.cos(k * 1.571 + 0.4) * 1.9 * s, top + 1.95 * s, z + Math.sin(k * 1.571 + 0.4) * 1.9 * s, 0.22 * s, 2.5 * s, 0.22 * s);
  pal.terracotta.cyl(xf(x, top + 3.2 * s, z), 2.5 * s, 0.15, 2.4 * s, 10, 'bottom');
  pal.dark.cyl(xf(x, top + 5.6 * s, z), 0.12, 0.12, 2.2 * s, 4, 'both');
  env.flags.push({ x, y: top + 7.6 * s, z, yaw: WIND_FLAG_YAW, width: 3.4, height: 1.8, colorA: '#1f5fbf', colorB: '#ffffff', stripes: 3, flutter: 1 });
  env.stats.lighthouses++;
  env.stats.hubs.push({ x, y: top, z, id: 'lighthouse' });
}

/** Monastery on a flattened crag summit: stepped whitewashed blocks, bell tower, domed katholikon, buttressed walls. */
function monastery(env: DressEnv, cx: number, cz: number, topY: number): void {
  const { pal, H } = env;
  const k = 1.5; // far-field scale: the crag is seen from a kilometre or more
  const R = 17 * k;
  // buttressed retaining wall ring and podium
  const ringSeg = 16;
  for (let i = 0; i < ringSeg; i++) {
    const a = (i / ringSeg) * Math.PI * 2;
    const rr = R + 1.2 * k * Math.sin(i * 2.4);
    const px = cx + Math.cos(a) * rr;
    const pz = cz + Math.sin(a) * rr * 0.86;
    const ph = H(px, pz);
    const bottom = Math.min(ph, topY) - 6;
    pal.plaster.box(xf(px, (bottom + topY + 1.5) / 2, pz, 6.3 * k, topY + 1.5 - bottom, 3.2 * k, -a));
    pal.plaster.boxAt(px, topY + 1.7, pz, 6.6 * k, 0.5, 3.5 * k, -a);
  }
  pal.plaster.cyl(xf(cx, topY - 1.5, cz, 1, 1, 0.86), R + 0.6, R + 0.2, 3.1, 16, 'top');
  const y0 = topY + 1.5;
  // blocks of cells, stepping up toward the church: [dx, dz, w, d, h, yaw, roof]
  const blocks: Array<[number, number, number, number, number, number, number]> = [
    [-9, -4, 9.5, 5.5, 5.2, 0.12, 1], [-6, 6, 8, 5, 6.4, -0.2, 0], [8, 7, 7.5, 6, 4.6, 0.05, 1],
    [10, -5, 6.8, 5.2, 7.2, 0.3, 2], [-1, 9, 6.2, 4.6, 4.2, 0, 1], [-11, 4, 5.4, 5, 8.4, 0.5, 0],
  ];
  for (const [dx, dz, w0, d0, h0, yaw, roof] of blocks) {
    const x = cx + dx * k; const z = cz + dz * k;
    const w = w0 * k; const d = d0 * k; const h = h0 * k;
    pal.plaster.box(xf(x, y0 + h / 2, z, w, h, d, yaw));
    if (roof === 1) hipRoof(pal.terracotta, x, y0 + h, z, w, d, yaw, 2.6 * k);
    else if (roof === 2) {
      pal.plaster.box(xf(x, y0 + h + 0.4, z, w + 0.6, 0.8, d + 0.6, yaw));
      quadAt(pal.blue, x, y0 + h + 0.82, z, w - 0.8, d - 0.8, yaw);
    }
    pal.dark.box(xf(x, y0 + h * 0.6, z + d * 0.5 + 0.05, 1.3 * k, 1.7 * k, 0.12, yaw));
  }
  // katholikon (church): nave + blue dome on a drum, apse, cross
  const nx = cx + 1.5 * k;
  const nz = cz - 2 * k;
  pal.plaster.box(xf(nx, y0 + 3.6 * k, nz, 8.5 * k, 7.2 * k, 10.5 * k, 0.08));
  pal.terracotta.prism(xf(nx, y0 + 7.2 * k, nz, 1, 1, 1, 0.08 + Math.PI / 2), [-5.4 * k, 0, 5.4 * k, 0, 0, 2.6 * k], 8.9 * k);
  pal.plaster.cyl(xf(nx, y0 + 7.2 * k, nz), 3.1 * k, 3.1 * k, 2.4 * k, 10, 'top');
  pal.blue.sphere(xf(nx, y0 + 9.6 * k, nz, 3.4 * k, 3.3 * k, 3.4 * k), 10, 4, 0, Math.PI / 2);
  pal.plaster.cyl(xf(nx, y0 + 12.9 * k, nz), 0.2, 0.2, 2.6 * k, 4, 'both');
  pal.plaster.boxAt(nx, y0 + 14.7 * k, nz, 1.6 * k, 0.3, 0.3, 0);
  // bell tower with a pennant
  const tx = cx - 4 * k;
  const tz = cz - 9 * k;
  pal.plaster.box(xf(tx, y0 + 7 * k, tz, 3.8 * k, 14 * k, 3.8 * k, 0.1));
  pal.dark.box(xf(tx, y0 + 12.3 * k, tz + 1.95 * k, 1.5 * k, 2.4 * k, 0.15, 0.1));
  hipRoof(pal.terracotta, tx, y0 + 14 * k, tz, 3.8 * k, 3.8 * k, 0.1, 4 * k);
  pal.dark.cyl(xf(tx, y0 + 18 * k, tz), 0.14, 0.14, 4 * k, 4, 'both');
  env.flags.push({ x: tx, y: y0 + 22 * k, z: tz, yaw: WIND_FLAG_YAW, width: 3.8 * k, height: 2 * k, colorA: '#ffffff', colorB: '#1f5fbf', stripes: 3, flutter: 1 });
  env.stats.monasteries++;
  env.stats.hubs.push({ x: cx, y: topY + 14, z: cz, id: 'monastery' });
}

// ───────────────────────────── vegetation ─────────────────────────────

function cypressRows(env: DressEnv, v: Village, t: DressTarget, count: number): void {
  const { pal, rng, H } = env;
  let placed = 0;
  const rowLen = 5 + Math.floor(rng() * 4);
  for (let tries = 0; placed < count && tries < count * 40; tries++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * t.radius * 0.85;
    const x0 = (v.houses.length ? v.cx : t.x) + Math.cos(a) * r * 0.7;
    const z0 = (v.houses.length ? v.cz : t.z) + Math.sin(a) * r * 0.7;
    const h0 = H(x0, z0);
    if (h0 < 3 || h0 > t.peak * 0.8) continue;
    const dirA = rng() * Math.PI;
    const n = Math.min(count - placed, rowLen);
    for (let i = 0; i < n; i++) {
      const x = x0 + Math.cos(dirA) * i * 4.6 + (rng() - 0.5) * 1.4;
      const z = z0 + Math.sin(dirA) * i * 4.6 + (rng() - 0.5) * 1.4;
      const h = H(x, z);
      if (h < 2.2 || v.grid.hits(x, z, 1.6, 0)) continue;
      const th = 9 + rng() * 6;
      const rad = 1.5 + rng() * 0.8;
      pal.foliage.cyl(xf(x, h - 0.6, z), rad, 0.05, th + 0.6, 4, 'none');
      placed++;
    }
  }
  env.stats.cypress += placed;
}

// ───────────────────────────── harbour ─────────────────────────────

function mole(env: DressEnv, sx: number, sz: number, nx: number, nz: number, hook: number): { x: number; z: number } {
  const { pal } = env;
  const tx = -nz * hook;
  const tz = nx * hook;
  const N = 12;
  const pts = new Float32Array((N + 1) * 4 * 3);
  const top = env.sea + 3.0;
  let ex = sx;
  let ez = sz;
  for (let i = 0; i <= N; i++) {
    const tau = i / N;
    const along = -8 + 62 * tau;
    const side = 34 * tau * tau;
    const px = sx + nx * along + tx * side;
    const pz = sz + nz * along + tz * side;
    // local tangent for the half width offset
    const dAlong = 62;
    const dSide = 68 * tau;
    const ux = nx * dAlong + tx * dSide;
    const uz = nz * dAlong + tz * dSide;
    const ul = Math.hypot(ux, uz);
    const qx = -uz / ul;
    const qz = ux / ul;
    const w = 3.2;
    const o = i * 12;
    pts[o] = px + qx * (w + 0.9); pts[o + 1] = env.sea - 2.2; pts[o + 2] = pz + qz * (w + 0.9);
    pts[o + 3] = px + qx * w; pts[o + 4] = top; pts[o + 5] = pz + qz * w;
    pts[o + 6] = px - qx * w; pts[o + 7] = top; pts[o + 8] = pz - qz * w;
    pts[o + 9] = px - qx * (w + 0.9); pts[o + 10] = env.sea - 2.2; pts[o + 11] = pz - qz * (w + 0.9);
    ex = px; ez = pz;
  }
  // columns run outer-foot, outer-top, inner-top, inner-foot (left of travel to right): colDir x rowDir points down, so flip
  pal.limestone.grid(N + 1, 4, pts, { flip: true });
  // end cap, lamp tower and parapet blocks
  pal.limestone.cyl(xf(ex, env.sea - 2.2, ez), 4.2, 3.5, top - env.sea + 2.3, 10, 'both');
  pal.plaster.cyl(xf(ex, top + 0.1, ez), 1.6, 1.15, 7.4, 8, 'none');
  pal.glint.cyl(xf(ex, top + 7.5, ez), 1.15, 1.15, 1.6, 8, 'none');
  pal.terracotta.cyl(xf(ex, top + 9.1, ez), 1.7, 0.1, 1.8, 8, 'bottom');
  env.flags.push({ x: ex + 2.4, y: top + 8.4, z: ez, yaw: WIND_FLAG_YAW, width: 3.0, height: 1.6, colorA: '#1f5fbf', colorB: '#ffffff', stripes: 3, flutter: 1 });
  pal.dark.cyl(xf(ex + 2.4, top, ez), 0.1, 0.1, 8.4, 4, 'both');
  env.stats.moles++;
  return { x: ex, z: ez };
}

const hullProfile = [-4.1, 1.05, -3.5, -0.3, 3.5, -0.3, 4.6, 1.25, 0.6, 0.78];

function caique(env: DressEnv, x: number, z: number, yaw: number, kind: number): void {
  const { pal, sea } = env;
  const hull = kind === 0 ? pal.blue : kind === 1 ? pal.terracotta : pal.plaster;
  // local +X is the hull's length axis; yaw turns it
  hull.prism(xf(x, sea + 0.05, z, 1, 1, 1, yaw), hullProfile, 2.3);
  pal.plaster.box(xf(x + Math.cos(yaw) * 1.2, sea + 1.95, z - Math.sin(yaw) * 1.2, 1.9, 1.5, 1.7, yaw));
  env.stats.boats++;
}

function harbour(env: DressEnv, t: DressTarget, H: HeightQuery): { x: number; z: number } | null {
  if (!t.mole) return null;
  const dx = env.toward.x - t.x;
  const dz = env.toward.z - t.z;
  const dl = Math.hypot(dx, dz) || 1;
  const nx = dx / dl;
  const nz = dz / dl;
  // walk from the island centre toward the course until the land ends
  let d = 0;
  while (d < t.radius * 2.4 && H(t.x + nx * d, t.z + nz * d) > 0.7) d += 3;
  if (d >= t.radius * 2.4) return null;
  const sx = t.x + nx * d;
  const sz = t.z + nz * d;
  const hook = env.rng() < 0.5 ? 1 : -1;
  mole(env, sx, sz, nx, nz, hook);
  // moored caiques in the lee of the mole: the concave side, between the mole and the quay
  const tx = -nz * hook;
  const tz = nx * hook;
  const wanted = 4 + Math.floor(env.rng() * 5);
  let placed = 0;
  for (let k = 0; k < wanted * 6 && placed < wanted; k++) {
    const along = 8 + env.rng() * 36;
    const tau = (along + 8) / 62;
    const lateral = 34 * tau * tau + 7 + env.rng() * 14;
    const x = sx + nx * along + tx * lateral;
    const z = sz + nz * along + tz * lateral;
    if (H(x, z) > -1.2) continue;
    caique(env, x, z, Math.atan2(-tz, tx) + (env.rng() - 0.5) * 0.9 + (env.rng() < 0.5 ? 0 : Math.PI), Math.floor(env.rng() * 3));
    placed++;
  }
  return { x: sx, z: sz };
}

// ───────────────────────────── stacks ─────────────────────────────

function seaCave(env: DressEnv, t: DressTarget, H: HeightQuery): void {
  const { pal } = env;
  const dx = env.toward.x - t.x;
  const dz = env.toward.z - t.z;
  const dl = Math.hypot(dx, dz) || 1;
  const nx = dx / dl;
  const nz = dz / dl;
  // find the cliff face toward the course at ~3-6 m above the sea
  let d = 0;
  while (d < t.radius * 3 && H(t.x + nx * d, t.z + nz * d) > 3.2) d += 0.8;
  const x = t.x + nx * (d - 0.9);
  const z = t.z + nz * (d - 0.9);
  const yaw = Math.atan2(-nx, -nz); // local -Z points outward
  // arched mouth: a dark prism pushed into the rock; its front face sits proud of the cliff
  const arch = [-3.0, 0, 3.0, 0, 3.0, 2.6, 1.9, 4.6, 0, 5.6, -1.9, 4.6, -3.0, 2.6];
  pal.dark.prism(xf(x, env.sea + 0.1, z, 1, 1, 1, yaw + Math.PI), arch, 2.2);
  // spray hanging at the foot of the stack (VFX mist volume)
  env.ctx.mist.push({ x: x + nx * 4, y: env.sea, z: z + nz * 4, radius: 17, height: 9, density: 0.3 });
  env.stats.caves++;
}

/** A cormorant standing on a ledge (about 2x life size so it still reads from a few hundred metres): body, neck, head, beak. */
function cormorant(env: DressEnv, x: number, y: number, z: number, yaw: number): void {
  const b = env.pal.dark;
  b.box(xf(x, y + 0.75, z, 0.95, 1.2, 1.9, yaw, -0.35));
  b.box(xf(x - Math.sin(yaw) * 0.55, y + 1.75, z - Math.cos(yaw) * 0.55, 0.38, 1.1, 0.4, yaw));
  env.stats.cormorants++;
}

/** Cormorants on the low rim of a stack: first land (above 2 m) met from the sea at a few angles. */
function perchCormorants(env: DressEnv, t: DressTarget, H: HeightQuery): void {
  for (let k = 0; k < t.cormorants; k++) {
    const a = env.rng() * Math.PI * 2;
    let d = t.radius * 1.6;
    while (d > 0 && H(t.x + Math.cos(a) * d, t.z + Math.sin(a) * d) < 2.2) d -= 1;
    if (d <= 0) continue;
    const x = t.x + Math.cos(a) * (d - 0.5);
    const z = t.z + Math.sin(a) * (d - 0.5);
    cormorant(env, x, H(x, z), z, Math.atan2(-Math.cos(a), -Math.sin(a)) + (env.rng() - 0.5) * 0.8);
  }
}

// ───────────────────────────── target driver ─────────────────────────────

/**
 * Plan a target's houses (so the terrain can keep them pale) and return a closure that emits everything once the
 * island mesh exists. `H` for emission is the rendered surface.
 */
export interface Dressing {
  village: Village;
  emit(H: HeightQuery): void;
}

export function planDressing(t: DressTarget, env: DressEnv, Hplan: HeightQuery): Dressing {
  const want = Math.round(t.village * env.density);
  const planEnv: DressEnv = { ...env, H: Hplan };
  let harbourPt: { x: number; z: number } | null = null;
  if (t.mole) {
    const dx = env.toward.x - t.x;
    const dz = env.toward.z - t.z;
    const dl = Math.hypot(dx, dz) || 1;
    let d = 0;
    while (d < t.radius * 2.4 && Hplan(t.x + (dx / dl) * d, t.z + (dz / dl) * d) > 0.7) d += 3;
    harbourPt = { x: t.x + (dx / dl) * d, z: t.z + (dz / dl) * d };
  }
  const village = want > 0 ? placeVillage(t, planEnv, want, harbourPt) : { houses: [], grid: new CircleGrid(10), cx: t.x, cz: t.z };
  return {
    village,
    emit(H: HeightQuery): void {
      const e: DressEnv = { ...env, H };
      const dist = Math.hypot(t.x - env.toward.x, t.z - env.toward.z);
      const near = dist < 1800 ? 1 : 0;
      buildHouses(village, e, near);
      if (village.houses.length) e.stats.hubs.push({ x: village.cx, y: H(village.cx, village.cz) + 24, z: village.cz, id: t.id });
      // chapels: knolls inside or at the edge of the village
      const chapelsWanted = Math.max(0, Math.round(t.chapels * Math.min(1, e.density + 0.3)));
      for (let c = 0; c < chapelsWanted; c++) {
        let best: { x: number; z: number; h: number } | null = null;
        for (let k = 0; k < 90; k++) {
          const a = e.rng() * Math.PI * 2;
          const r = Math.sqrt(e.rng()) * t.radius * 0.8;
          const x = (village.houses.length ? village.cx : t.x) + Math.cos(a) * r * 0.8;
          const z = (village.houses.length ? village.cz : t.z) + Math.sin(a) * r * 0.8;
          const h = H(x, z);
          if (h < 6 || h > t.peak * 0.7 || village.grid.hits(x, z, 5, 0.5)) continue;
          const g = Math.hypot(H(x + 4, z) - H(x - 4, z), H(x, z + 4) - H(x, z - 4)) / 8;
          if (g > 0.4) continue;
          if (!best || h > best.h) best = { x, z, h };
        }
        if (best) {
          chapel(e, best.x, best.z, Math.atan2(env.toward.x - best.x, env.toward.z - best.z) + Math.PI);
          village.grid.add(best.x, best.z, 5);
        }
      }
      // windmills along the ridge above the village
      const mills = Math.round(t.windmills * Math.min(1, e.density + 0.5));
      const millSpots: Array<{ x: number; z: number }> = [];
      for (let m = 0; m < mills; m++) {
        let best: { x: number; z: number; h: number } | null = null;
        for (let k = 0; k < 120; k++) {
          const a = e.rng() * Math.PI * 2;
          const r = Math.sqrt(e.rng()) * t.radius * 0.9;
          const x = t.x + Math.cos(a) * r;
          const z = t.z + Math.sin(a) * r;
          const h = H(x, z);
          if (h < t.peak * 0.32 || h > t.peak * 0.95) continue;
          if (village.grid.hits(x, z, 5, 1) || millSpots.some((s) => Math.hypot(s.x - x, s.z - z) < 30)) continue;
          const g = Math.hypot(H(x + 4, z) - H(x - 4, z), H(x, z + 4) - H(x, z - 4)) / 8;
          if (g > 0.45) continue;
          if (!best || h > best.h) best = { x, z, h };
        }
        if (best) {
          windmill(e, best.x, best.z, 0.95 + e.rng() * 0.25);
          millSpots.push(best);
          village.grid.add(best.x, best.z, 4);
        }
      }
      if (t.lighthouse) {
        // a cape: a coastal knoll (first land of 6 m+ met from the sea) away from the harbour, preferring the high ones
        let best: { x: number; z: number; h: number; score: number } | null = null;
        for (let k = 0; k < 36; k++) {
          const a = (k / 36) * Math.PI * 2 + e.rng() * 0.15;
          let d = t.radius * 1.6;
          while (d > 0 && H(t.x + Math.cos(a) * d, t.z + Math.sin(a) * d) < 6) d -= 2.5;
          if (d <= 0) continue;
          const x = t.x + Math.cos(a) * (d - 3);
          const z = t.z + Math.sin(a) * (d - 3);
          const h = H(x, z);
          if (village.grid.hits(x, z, 9, 1) || h > 75) continue;
          const g = Math.hypot(H(x + 4, z) - H(x - 4, z), H(x, z + 4) - H(x, z - 4)) / 8;
          const away = Math.hypot(x - env.toward.x, z - env.toward.z) < Math.hypot(t.x - env.toward.x, t.z - env.toward.z) ? 0 : 1;
          const score = h * 0.5 - g * 30 + away * 8;
          if (!best || score > best.score) best = { x, z, h, score };
        }
        if (best) {
          lighthouse(e, best.x, best.z, 1.6);
          village.grid.add(best.x, best.z, 9);
        }
      }
      if (t.monastery) monastery(e, t.x, t.z, H(t.x, t.z));
      if (t.cypress > 0) cypressRows(e, village, t, Math.round(t.cypress * Math.min(1, e.density + 0.2)));
      if (t.mole) harbour(e, t, H);
      for (let c = 0; c < t.caves; c++) seaCave(e, t, H);
      if (t.cormorants > 0) perchCormorants(e, t, H);
    },
  };
}
