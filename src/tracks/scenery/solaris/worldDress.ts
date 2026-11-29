/**
 * Dressing of the islands: terraced villages (white plaster cubes with terracotta hip roofs and blue terraces,
 * foundations that step down the slope), blue-domed chapels, windmill towers (their sails turn: see worldLife),
 * lighthouses, the monastery on its crag, cypress rows, harbour moles with moored caiques, sea-cave mouths on the
 * stacks and a handful of sun-glint facets. Every static piece goes into ONE builder per library material in a fixed
 * kit chunk (no shadow casting), so the whole archipelago costs one draw per material.
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../../../core/math';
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
  glints: number;
  /** Centres of the villages (for gull flocks and flags). */
  hubs: Array<{ x: number; y: number; z: number; id: string }>;
}

export function newStats(): DressStats {
  return { houses: 0, chapels: 0, windmills: 0, lighthouses: 0, monasteries: 0, cypress: 0, moles: 0, boats: 0, caves: 0, glints: 0, hubs: [] };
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
  const hMax = Math.min(t.peak * 0.64, 64);
  const hMin = t.cove ? 1.6 : 2.6;
  const baseYaw = rng() * Math.PI;
  let cx = 0;
  let cz = 0;
  const tries = want * 70;
  for (let n = 0; n < tries && houses.length < want; n++) {
    const a = rng() < 0.82 ? face + (rng() + rng() - 1) * 1.5 : rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * t.radius * 1.05;
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    const h = H(x, z);
    if (h < hMin || h > hMax) continue;
    const hx = (H(x + 3.5, z) - H(x - 3.5, z)) / 7;
    const hz = (H(x, z + 3.5) - H(x, z - 3.5)) / 7;
    const g = Math.hypot(hx, hz);
    if (g > 0.62) continue;
    let dens = fbm3(x * 0.02 + t.seed, 1.7, z * 0.02, 3);
    if (harbour) dens += 0.26 * (1 - smoothstep(30, 120, Math.hypot(x - harbour.x, z - harbour.z)));
    if (dens < 0.46) continue;
    const w = 4.6 + rng() * 4.2;
    const d = 4.2 + rng() * 3.2;
    const rad = (w + d) * 0.26;
    if (grid.hits(x, z, rad, 1.2)) continue;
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
    if (lo < 0.8 || hi - lo > 5.2) continue;
    const roll = rng();
    houses.push({ x, z, w, d, yaw, roof: roll < 0.44 ? 1 : roll < 0.52 ? 2 : 0, upper: rng() < 0.14 });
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
    const wallH = 3.2 + rng() * 2.4;
    const base = Math.max(lo - 0.5, hi - 6.4);
    const top = hi + wallH;
    pal.plaster.box(xf(h.x, (base + top) / 2, h.z, h.w, top - base, h.d, h.yaw));
    let roofY = top;
    if (h.upper) {
      const uw = h.w * (0.5 + rng() * 0.2);
      const ud = h.d * (0.55 + rng() * 0.2);
      const uh = 2.5 + rng();
      const ox = (rng() - 0.5) * (h.w - uw) * 0.8;
      const oz = (rng() - 0.5) * (h.d - ud) * 0.8;
      const ux = h.x + cs * ox + sn * oz;
      const uz = h.z - sn * ox + cs * oz;
      pal.plaster.box(xf(ux, top + uh / 2, uz, uw, uh, ud, h.yaw));
      roofY = top + uh;
      if (h.roof === 1) hipRoof(pal.terracotta, ux, roofY, uz, uw, ud, h.yaw, 1.5);
      else pal.plaster.box(xf(ux, roofY + 0.15, uz, uw + 0.5, 0.3, ud + 0.5, h.yaw));
      if (h.roof !== 1) {
        // flat top: the lower slab stays a white terrace
        pal.plaster.box(xf(h.x, top + 0.12, h.z, h.w + 0.5, 0.24, h.d + 0.5, h.yaw));
      }
    } else if (h.roof === 1) {
      hipRoof(pal.terracotta, h.x, top, h.z, h.w, h.d, h.yaw, 0.26 * Math.min(h.w, h.d) + 0.4);
    } else if (h.roof === 2) {
      // blue-washed terrace slab with a white parapet
      pal.plaster.box(xf(h.x, top + 0.3, h.z, h.w + 0.5, 0.6, h.d + 0.5, h.yaw));
      pal.blue.box(xf(h.x, top + 0.62, h.z, h.w - 0.5, 0.1, h.d - 0.5, h.yaw));
    } else {
      pal.plaster.box(xf(h.x, top + 0.14, h.z, h.w + 0.5, 0.28, h.d + 0.5, h.yaw));
    }
    stats.houses++;
    // sun glints: a solar-heater facet on some near flat roofs and a bright tile on some terracotta
    if (near > 0 && rng() < 0.12 * near) {
      const gy = roofY + (h.roof === 1 && !h.upper ? 1.0 : 0.5);
      env.pal.glint.box(xf(h.x + (rng() - 0.5) * h.w * 0.3, gy, h.z + (rng() - 0.5) * h.d * 0.3, 1.5, 0.1, 1.0, h.yaw, -0.45));
      stats.glints++;
    }
  }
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
  const { pal, H, rng } = env;
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  let lo = H(x, z);
  let hi = lo;
  for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    const ph = H(x + cs * ox * 3 + sn * oz * 3.4, z - sn * ox * 3 + cs * oz * 3.4);
    lo = Math.min(lo, ph); hi = Math.max(hi, ph);
  }
  const base = Math.max(lo - 0.6, hi - 6);
  const wallTop = hi + 4.2;
  pal.plaster.box(xf(x, (base + wallTop) / 2, z, 5.6, wallTop - base, 6.4, yaw));
  // barrel-vault nave roof (blue) and the dome drum
  pal.plaster.cyl(xf(x, wallTop, z, 1, 1, 1, yaw), 2.25, 2.25, 1.4, 10, 'none');
  pal.plaster.cyl(xf(x, wallTop + 1.4, z, 1, 1, 1, yaw), 2.45, 2.45, 0.25, 10, 'both');
  pal.blue.sphere(xf(x, wallTop + 1.62, z, 2.4, 2.1, 2.4, yaw), 10, 4, 0, Math.PI / 2);
  pal.plaster.cyl(xf(x, wallTop + 3.6, z, 1, 1, 1, yaw), 0.16, 0.16, 1.5, 4, 'both');
  pal.plaster.boxAt(x, wallTop + 4.45, z, 0.9, 0.16, 0.16, yaw);
  // bell gable on the front
  const fx = x + sn * 3.3;
  const fz = z + cs * 3.3;
  pal.plaster.box(xf(fx, wallTop + 0.9, fz, 1.6, 1.8, 0.7, yaw));
  pal.blue.sphere(xf(fx, wallTop + 1.8, fz, 0.8, 0.6, 0.45, yaw), 6, 3, 0, Math.PI / 2);
  // approach steps
  for (let i = 0; i < 3; i++) pal.plaster.box(xf(x + sn * (3.8 + i * 0.8), base + 0.3 + i * 0.35, z + cs * (3.8 + i * 0.8), 3 - i * 0.4, 0.7, 0.9, yaw));
  env.stats.chapels++;
  void rng;
}

/** Windmill tower; returns the rotor record for the animated sails. */
function windmill(env: DressEnv, x: number, z: number, scale: number): void {
  const { pal, H, rng } = env;
  const g = H(x, z);
  let lo = g;
  for (let k = 0; k < 4; k++) lo = Math.min(lo, H(x + Math.cos(k * 1.57) * 3.4 * scale, z + Math.sin(k * 1.57) * 3.4 * scale));
  const base = lo - 1.4;
  const h = 9.4 * scale;
  pal.limestone.cyl(xf(x, base, z), 3.7 * scale, 3.3 * scale, g + 0.9 - base, 10, 'none');
  pal.plaster.cyl(xf(x, g + 0.9, z), 3.25 * scale, 2.35 * scale, h, 10, 'top');
  pal.dark.boxAt(x + 0, g + 1.1 + 1.0 * scale, z + 3.2 * scale, 1.0 * scale, 2.0 * scale, 0.5, 0);
  pal.terracotta.cyl(xf(x, g + 0.9 + h, z), 2.8 * scale, 0.2, 3.4 * scale, 10, 'bottom');
  pal.limestone.cyl(xf(x, g + 0.9 + h * 0.62, z), 3.0 * scale, 2.95 * scale, 0.5, 10, 'both');
  const yaw = WIND_ROTOR_YAW + (rng() - 0.5) * 0.7;
  // rotor hub on the windward side (local -Z)
  const off = 2.2 * scale + 0.7;
  env.windmills.push({
    x: x - Math.sin(yaw) * off, y: g + 0.9 + h * 0.8, z: z - Math.cos(yaw) * off, yaw, scale,
    speed: (0.32 + rng() * 0.34) * (rng() < 0.2 ? -0.0 : 1) || 0.3, phase: rng() * 6.28,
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
  hipRoofTo(pal, x + 6.5 * s, g + 3.6, z + 2 * s, 7 * s, 4.4 * s, 0.3, 1.6);
  pal.limestone.cyl(xf(x, base, z), 5.2 * s, 4.4 * s, g + 0.6 - base, 12, 'none');
  pal.plaster.cyl(xf(x, g + 0.6, z), 3.9 * s, 2.5 * s, 18 * s, 12, 'none');
  pal.terracotta.cyl(xf(x, g + 0.6 + 6 * s, z), 3.34 * s, 3.1 * s, 2.4 * s, 12, 'none');
  pal.terracotta.cyl(xf(x, g + 0.6 + 12 * s, z), 2.9 * s, 2.68 * s, 2.0 * s, 12, 'none');
  const top = g + 0.6 + 18 * s;
  pal.limestone.cyl(xf(x, top, z), 3.5 * s, 3.5 * s, 0.7 * s, 12, 'both');
  pal.dark.cyl(xf(x, top + 0.7 * s, z), 1.9 * s, 1.9 * s, 2.5 * s, 10, 'none');
  pal.glint.cyl(xf(x, top + 0.9 * s, z), 1.2 * s, 1.2 * s, 1.9 * s, 8, 'none');
  pal.terracotta.cyl(xf(x, top + 3.2 * s, z), 2.5 * s, 0.15, 2.4 * s, 10, 'bottom');
  pal.dark.cyl(xf(x, top + 5.6 * s, z), 0.12, 0.12, 2.2 * s, 4, 'both');
  env.flags.push({ x, y: top + 7.6 * s, z, yaw: WIND_FLAG_YAW, width: 3.4, height: 1.8, colorA: '#1f5fbf', colorB: '#ffffff', stripes: 3, flutter: 1 });
  env.stats.lighthouses++;
  env.stats.hubs.push({ x, y: top, z, id: 'lighthouse' });
}

function hipRoofTo(pal: Palette, x: number, y: number, z: number, w: number, d: number, yaw: number, h: number): void {
  hipRoof(pal.terracotta, x, y, z, w, d, yaw, h);
}

/** Monastery on a flattened crag summit: stepped whitewashed blocks, bell tower, domed katholikon, buttressed walls. */
function monastery(env: DressEnv, cx: number, cz: number, topY: number): void {
  const { pal, rng, H } = env;
  const R = 17;
  // buttressed retaining wall ring and podium
  const ringSeg = 14;
  for (let i = 0; i < ringSeg; i++) {
    const a = (i / ringSeg) * Math.PI * 2;
    const rr = R + 1.2 * Math.sin(i * 2.4);
    const px = cx + Math.cos(a) * rr;
    const pz = cz + Math.sin(a) * rr * 0.86;
    const ph = H(px, pz);
    const bottom = Math.min(ph, topY) - 5;
    pal.limestone.box(xf(px, (bottom + topY + 1.3) / 2, pz, 6.3, topY + 1.3 - bottom, 3.2, -a));
    pal.limestone.boxAt(px, topY + 1.5, pz, 6.6, 0.45, 3.5, -a);
  }
  pal.limestone.cyl(xf(cx, topY - 1.5, cz, 1, 1, 0.86), R + 0.6, R + 0.2, 2.9, 14, 'top');
  // blocks of cells, stepping up toward the church
  const blocks: Array<[number, number, number, number, number, number, number]> = [
    [-9, -4, 9.5, 5.5, 5.2, 0.12, 1], [-6, 6, 8, 5, 6.4, -0.2, 0], [8, 7, 7.5, 6, 4.6, 0.05, 1],
    [10, -5, 6.8, 5.2, 7.2, 0.3, 2], [-1, 9, 6.2, 4.6, 4.2, 0, 1], [-11, 4, 5.4, 5, 8.4, 0.5, 0],
  ];
  for (const [dx, dz, w, d, h, yaw, roof] of blocks) {
    const x = cx + dx; const z = cz + dz;
    pal.plaster.box(xf(x, topY + 1.3 + h / 2, z, w, h, d, yaw));
    if (roof === 1) hipRoof(pal.terracotta, x, topY + 1.3 + h, z, w, d, yaw, 2.2);
    else if (roof === 2) {
      pal.plaster.box(xf(x, topY + 1.3 + h + 0.3, z, w + 0.5, 0.6, d + 0.5, yaw));
      pal.blue.box(xf(x, topY + 1.3 + h + 0.65, z, w - 0.6, 0.1, d - 0.6, yaw));
    } else pal.plaster.box(xf(x, topY + 1.3 + h + 0.15, z, w + 0.5, 0.3, d + 0.5, yaw));
    // window rows
    for (let k = -1; k <= 1; k++) pal.dark.box(xf(x + k * w * 0.28 + Math.cos(yaw) * 0.0, topY + 1.3 + h * 0.6, z + d * 0.5 + 0.05, 0.9, 1.3, 0.12, yaw));
  }
  // katholikon (church): nave + blue dome on a drum, apse, cross
  pal.plaster.box(xf(cx + 1, topY + 1.3 + 3.6, cz - 2, 8.5, 7.2, 10.5, 0.08));
  pal.terracotta.prism(xf(cx + 1, topY + 1.3 + 7.2, cz - 2, 1, 1, 1, 0.08 + Math.PI / 2), [-5.4, 0, 5.4, 0, 0, 2.4], 8.9);
  pal.plaster.cyl(xf(cx + 1, topY + 1.3 + 7.2, cz - 2), 3.1, 3.1, 2.2, 12, 'none');
  pal.plaster.cyl(xf(cx + 1, topY + 1.3 + 9.4, cz - 2), 3.4, 3.4, 0.35, 12, 'both');
  pal.blue.sphere(xf(cx + 1, topY + 1.3 + 9.7, cz - 2, 3.3, 3.2, 3.3), 12, 5, 0, Math.PI / 2);
  pal.plaster.cyl(xf(cx + 1, topY + 1.3 + 12.9, cz - 2), 0.16, 0.16, 2.2, 4, 'both');
  pal.plaster.boxAt(cx + 1, topY + 1.3 + 14.5, cz - 2, 1.3, 0.2, 0.2, 0);
  pal.plaster.cyl(xf(cx + 1 + Math.sin(0.08) * 5.4, topY + 1.3, cz - 2 - 5.4), 2.4, 2.4, 5, 8, 'top');
  // bell tower
  pal.plaster.box(xf(cx - 4, topY + 1.3 + 7, cz - 9, 3.6, 14, 3.6, 0.1));
  pal.dark.box(xf(cx - 4, topY + 1.3 + 12.3, cz - 7.1, 1.4, 2.2, 0.15, 0.1));
  pal.terracotta.cyl(xf(cx - 4, topY + 1.3 + 14, cz - 9, 1, 1, 1, 0.1 + Math.PI / 4), 3.2, 0.12, 3.4, 4, 'bottom');
  env.flags.push({ x: cx - 4, y: topY + 1.3 + 21, z: cz - 9, yaw: WIND_FLAG_YAW, width: 3.2, height: 1.7, colorA: '#ffffff', colorB: '#1f5fbf', stripes: 3, flutter: 1 });
  pal.dark.cyl(xf(cx - 4, topY + 1.3 + 17.4, cz - 9), 0.11, 0.11, 3.6, 4, 'both');
  env.stats.monasteries++;
  env.stats.hubs.push({ x: cx, y: topY + 10, z: cz, id: 'monastery' });
  void rng;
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
      const th = 7.5 + rng() * 5.5;
      const rad = 1.1 + rng() * 0.6;
      pal.foliage.cyl(xf(x, h - 0.6, z), rad, 0.05, th + 0.6, 5, 'none');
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
  const top = env.sea + 2.3;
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
    const w = 2.6;
    const o = i * 12;
    pts[o] = px + qx * (w + 0.9); pts[o + 1] = env.sea - 2.2; pts[o + 2] = pz + qz * (w + 0.9);
    pts[o + 3] = px + qx * w; pts[o + 4] = top; pts[o + 5] = pz + qz * w;
    pts[o + 6] = px - qx * w; pts[o + 7] = top; pts[o + 8] = pz - qz * w;
    pts[o + 9] = px - qx * (w + 0.9); pts[o + 10] = env.sea - 2.2; pts[o + 11] = pz - qz * (w + 0.9);
    ex = px; ez = pz;
  }
  pal.limestone.grid(N + 1, 4, pts, { flip: hook > 0 });
  // end cap, lamp tower and parapet blocks
  pal.limestone.cyl(xf(ex, top - 0.1, ez), 3.3, 3.3, 1.1, 10, 'both');
  pal.plaster.cyl(xf(ex, top + 1.0, ez), 1.15, 0.85, 5.4, 8, 'none');
  pal.dark.cyl(xf(ex, top + 6.4, ez), 0.8, 0.8, 1.3, 8, 'none');
  pal.glint.cyl(xf(ex, top + 6.5, ez), 0.55, 0.55, 1.1, 6, 'none');
  pal.terracotta.cyl(xf(ex, top + 7.7, ez), 1.2, 0.1, 1.2, 8, 'bottom');
  env.flags.push({ x: ex + 1.6, y: top + 6.4, z: ez, yaw: WIND_FLAG_YAW, width: 2.6, height: 1.4, colorA: '#1f5fbf', colorB: '#ffffff', stripes: 3, flutter: 1 });
  pal.dark.cyl(xf(ex + 1.6, top, ez), 0.09, 0.09, 6.4, 4, 'both');
  env.stats.moles++;
  return { x: ex, z: ez };
}

const hullProfile = [-4.1, 1.05, -3.5, -0.3, 3.5, -0.3, 4.6, 1.25, 0.6, 0.78];

function caique(env: DressEnv, x: number, z: number, yaw: number, kind: number): void {
  const { pal, sea } = env;
  const hull = kind === 0 ? pal.blue : kind === 1 ? pal.terracotta : pal.plaster;
  // local +X is the hull's length axis; yaw turns it
  hull.prism(xf(x, sea + 0.05, z, 1, 1, 1, yaw), hullProfile, 2.3);
  pal.plaster.box(xf(x - Math.cos(yaw) * -1.2, sea + 1.95, z + Math.sin(yaw) * -1.2, 1.9, 1.5, 1.7, yaw));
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
  const sx = t.x + nx * d;
  const sz = t.z + nz * d;
  if (d >= t.radius * 2.4) return null;
  const hook = env.rng() < 0.5 ? 1 : -1;
  mole(env, sx, sz, nx, nz, hook);
  // moored fishing boats in the lee of the mole
  const n = 4 + Math.floor(env.rng() * 5);
  for (let i = 0; i < n; i++) {
    const along = 12 + env.rng() * 30;
    const side = -hook * (6 + env.rng() * 22) * 0.5 + hook * 4;
    const x = sx + nx * along - nz * hook * side * 0.6;
    const z = sz + nz * along + nx * hook * side * 0.6;
    if (H(x, z) > -1) continue;
    caique(env, x, z, Math.atan2(nz, nx) + (env.rng() - 0.5) * 1.1 + Math.PI / 2 * (env.rng() < 0.5 ? 0 : 1), Math.floor(env.rng() * 3));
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
  env.stats.caves++;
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
        // a cape: the highest rim point (first land met from the sea) on the far side of the village
        let best: { x: number; z: number; h: number } | null = null;
        for (let k = 0; k < 28; k++) {
          const a = (k / 28) * Math.PI * 2 + e.rng() * 0.2;
          let d = t.radius * 1.5;
          while (d > 0 && H(t.x + Math.cos(a) * d, t.z + Math.sin(a) * d) < 9) d -= 2.5;
          if (d <= 0) continue;
          const x = t.x + Math.cos(a) * (d - 4);
          const z = t.z + Math.sin(a) * (d - 4);
          const h = H(x, z);
          if (village.grid.hits(x, z, 7, 1)) continue;
          const g = Math.hypot(H(x + 4, z) - H(x - 4, z), H(x, z + 4) - H(x, z - 4)) / 8;
          if (g > 0.5 || h > 70) continue;
          const score = h - 0.04 * Math.hypot(x - env.toward.x, z - env.toward.z);
          if (!best || score > best.h) best = { x, z, h: score };
        }
        if (best) {
          lighthouse(e, best.x, best.z, 1.15);
          village.grid.add(best.x, best.z, 7);
        }
      }
      if (t.monastery) monastery(e, t.x, t.z, H(t.x, t.z));
      if (t.cypress > 0) cypressRows(e, village, t, Math.round(t.cypress * Math.min(1, e.density + 0.2)));
      if (t.mole) harbour(e, t, H);
      for (let c = 0; c < t.caves; c++) seaCave(e, t, H);
      void clamp;
    },
  };
}
