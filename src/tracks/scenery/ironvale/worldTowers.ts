/**
 * Ironvale floodlight towers: amber sodium-vapour lamp rafts on lattice towers and concrete/steel masts standing on the
 * banks, dam shoulders and gorge rims (never in a channel). Every tower contributes
 *  - static steel (kit: paintedSteel / concrete), lamp housings, ladders, catwalks, red aircraft lamps,
 *  - instanced emissive lamp lenses (LensField), one glare billboard and one soft rain-scattered beam (BeamBatch),
 *  - one pooled light source with its own amber tone and a slight ballast flicker.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import {
  Course, HALO_AIRCRAFT, HALO_SODIUM, TAU, basisFor, concB, emCrimson, findRim, hashN, lerp, linRgb, orient, steelB,
  strut, strut3, type Accum, type Site,
} from './worldKit';

type Kind = 'lattice4' | 'lattice3' | 'mast';

interface TowerPlan {
  s: number;
  side: -1 | 1;
  kind: Kind;
  /** 0 = always built, 1 = filler thinned by quality density. */
  tier: 0 | 1;
  /** Lateral dMin override for the rim search. */
  dMin?: number;
  /** Fraction of the local relief the stand point must reach (lower = nearer the water). */
  reach?: number;
}

/** Stations along the main loop (spline s). Bridge zone (2690-2870) is left to the gorge module. */
const PLAN: TowerPlan[] = [
  // blast-door apron and the dam approach
  { s: 494, side: -1, kind: 'mast', tier: 0, reach: 0.5 }, { s: 494, side: 1, kind: 'mast', tier: 0, reach: 0.5 },
  // upper reservoir shores
  { s: 560, side: 1, kind: 'lattice4', tier: 0 }, { s: 610, side: -1, kind: 'lattice3', tier: 1 },
  { s: 690, side: 1, kind: 'lattice3', tier: 1 }, { s: 745, side: -1, kind: 'lattice4', tier: 0 },
  { s: 830, side: -1, kind: 'mast', tier: 1 }, { s: 880, side: 1, kind: 'lattice4', tier: 0 },
  { s: 950, side: -1, kind: 'lattice3', tier: 1 }, { s: 1000, side: 1, kind: 'lattice4', tier: 0 },
  { s: 1070, side: -1, kind: 'lattice4', tier: 1 }, { s: 1135, side: 1, kind: 'mast', tier: 1 },
  { s: 1195, side: -1, kind: 'lattice3', tier: 1 }, { s: 1255, side: 1, kind: 'lattice4', tier: 0 },
  { s: 1320, side: -1, kind: 'mast', tier: 1 }, { s: 1345, side: 1, kind: 'mast', tier: 1 },
  // dam crest: flank the spillway lip gantry
  { s: 1392, side: -1, kind: 'lattice4', tier: 0 }, { s: 1392, side: 1, kind: 'lattice4', tier: 0 },
  // spillway shoulders
  { s: 1460, side: -1, kind: 'mast', tier: 1 }, { s: 1520, side: 1, kind: 'lattice4', tier: 0 },
  { s: 1590, side: -1, kind: 'lattice3', tier: 1 }, { s: 1660, side: 1, kind: 'lattice4', tier: 0 },
  { s: 1730, side: -1, kind: 'lattice4', tier: 1 }, { s: 1800, side: 1, kind: 'mast', tier: 1 },
  { s: 1875, side: -1, kind: 'lattice3', tier: 1 }, { s: 1950, side: 1, kind: 'lattice4', tier: 0 },
  { s: 2030, side: -1, kind: 'lattice4', tier: 1 }, { s: 2110, side: 1, kind: 'lattice3', tier: 1 },
  { s: 2190, side: -1, kind: 'mast', tier: 1 }, { s: 2255, side: 1, kind: 'lattice4', tier: 0 },
  // iron gorge rims
  { s: 2330, side: -1, kind: 'lattice4', tier: 0 }, { s: 2410, side: 1, kind: 'lattice3', tier: 1 },
  { s: 2490, side: -1, kind: 'lattice4', tier: 0 }, { s: 2570, side: 1, kind: 'lattice3', tier: 1 },
  { s: 2640, side: -1, kind: 'lattice4', tier: 0 }, { s: 2930, side: 1, kind: 'lattice4', tier: 0 },
  { s: 3000, side: -1, kind: 'lattice3', tier: 1 }, { s: 3075, side: 1, kind: 'lattice4', tier: 0 },
  { s: 3150, side: -1, kind: 'lattice3', tier: 1 }, { s: 3225, side: 1, kind: 'lattice4', tier: 1 },
  { s: 3300, side: -1, kind: 'lattice4', tier: 0 }, { s: 3375, side: 1, kind: 'lattice3', tier: 1 },
  { s: 3450, side: -1, kind: 'lattice4', tier: 1 },
  // outflow rapids
  { s: 3560, side: 1, kind: 'lattice4', tier: 0 }, { s: 3625, side: -1, kind: 'mast', tier: 1 },
  { s: 3690, side: 1, kind: 'lattice3', tier: 1 }, { s: 3755, side: -1, kind: 'lattice4', tier: 1 },
  { s: 3820, side: 1, kind: 'mast', tier: 1 },
  // tunnel mouth beyond the final run
  { s: 4658, side: -1, kind: 'mast', tier: 0 }, { s: 4658, side: 1, kind: 'mast', tier: 0 },
];

const TONES = ['#FF9B26', '#FFA93D', '#FF8F1F', '#FFB04A', '#FF9420', '#FFA02E'] as const;

export interface TowerStats {
  towers: number;
  lamps: number;
  lights: number;
  kinds: Record<Kind, number>;
  sites: Array<{ x: number; y: number; z: number; s: number; side: number; kind: Kind; height: number; waterY: number }>;
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m = new THREE.Matrix4();

export function buildFloodlightTowers(ctx: BuildContext, course: Course, acc: Accum): TowerStats {
  const rng = ctx.rng('ironvale:towers');
  const stats: TowerStats = { towers: 0, lamps: 0, lights: 0, kinds: { lattice4: 0, lattice3: 0, mast: 0 }, sites: [] };
  const keepFiller = Math.max(0, (ctx.q.density - 0.25) / 0.75);
  let nth = 0;
  const taken: Array<{ x: number; z: number }> = [];
  for (const plan of PLAN) {
    nth++;
    if (plan.tier === 1 && hashN(nth * 31 + 7) > keepFiller) continue;
    const site = findRim(ctx, course, plan.s + (rng() - 0.5) * 16, plan.side, {
      setback: 5 + rng() * 5, dMin: plan.dMin ?? 4, reach: plan.reach ?? 0.9, minRise: 14,
    });
    if (!site || site.relief > 5.5) continue;
    if (taken.some((t) => Math.hypot(t.x - site.x, t.z - site.z) < 55)) continue;
    taken.push({ x: site.x, z: site.z });
    acc.taken.push({ x: site.x, z: site.z, r: 14 });
    // reduced presets: every other 4-leg lattice becomes the lighter 3-leg kind (still a 60-80 m silhouette)
    const eff: TowerPlan = ctx.q.density < 0.75 && plan.kind === 'lattice4' && nth % 2 === 0 ? { ...plan, kind: 'lattice3' } : plan;
    buildTower(ctx, eff, site, acc, rng, stats, nth);
  }
  return stats;
}

function buildTower(
  ctx: BuildContext, plan: TowerPlan, site: Site, acc: Accum, rng: () => number, stats: TowerStats, nth: number,
): void {
  const rise = site.y - site.waterY;
  const tall = rise > 55;
  let H: number;
  if (plan.kind === 'mast') H = lerp(52, 66, rng()) + (tall ? 6 : 0);
  else if (plan.kind === 'lattice3') H = lerp(62, 80, rng()) + (tall ? 8 : 0);
  else H = lerp(76, 100, rng());
  const lampBase = plan.kind === 'mast' ? 6 + Math.round(rng() * 6) : plan.kind === 'lattice3' ? 9 + Math.round(rng() * 6) : 12 + Math.round(rng() * 12);
  const lampN = Math.max(6, Math.round(lampBase * (0.55 + 0.45 * ctx.q.density)));
  const g = steelB(ctx, site.x, site.z);
  const conc = concB(ctx, site.x, site.z);
  const detail = ctx.q.detail;

  // footing: sunk slab + pedestal block
  const baseY = site.y;
  const bw = plan.kind === 'mast' ? 1.6 : plan.kind === 'lattice4' ? 2.6 + H * 0.028 : 2.3 + H * 0.024;
  conc.box(xf(site.x, baseY - 2.0, site.z, bw * 2 + 3.2, 3.6, bw * 2 + 3.2)); // buried raft covers the ground relief
  if (plan.kind === 'mast') conc.box(xf(site.x, baseY + 0.45, site.z, bw * 2 + 1.0, 0.7, bw * 2 + 1.0, 0.2));

  // tower body; returns the platform centre height and the half width there
  let topR: number;
  if (plan.kind === 'mast') topR = buildMast(g, conc, site, baseY, H, rng, detail);
  else topR = buildLattice(g, conc, site, baseY, H, plan.kind === 'lattice4' ? 4 : 3, bw, rng, detail);

  // aim: toward the water across the channel, a little ahead of (or behind) the tower
  const ahead = lerp(-30, 55, rng());
  const across = -site.side * site.hw * lerp(-0.1, 0.5, rng());
  const tf = ctx.frame(0, site.s + ahead, across, 0);
  const topY = baseY + H;
  const rafH = (lampN > 14 ? 3 : lampN > 7 ? 2 : 1) * 1.02 + 0.5;
  const px = site.x + site.inX * (topR + 1.4);
  const pz = site.z + site.inZ * (topR + 1.4);
  const py = topY + 1.5 + rafH * 0.5;
  _f.set(tf.x - px, tf.y - py, tf.z - pz).normalize();
  const phase = hashN(nth * 13 + 3);
  const tone = TONES[Math.floor(rng() * TONES.length)]!;
  const rows = lampN > 14 ? 3 : lampN > 7 ? 2 : 1;
  const cols = Math.ceil(lampN / rows);
  buildRaft(g, acc, px, py, pz, _f, rows, cols, phase, site, topY, topR);

  // glare, beam, light
  const halo = 9 + lampN * 0.5;
  const [cr, cg, cb] = linRgb(tone, 1.15);
  acc.halos.add(px + _f.x * 2.2, py + _f.y * 2.2, pz + _f.z * 2.2, halo, phase, HALO_SODIUM, 0, cr, cg, cb);
  const len = Math.hypot(tf.x - px, tf.y - py, tf.z - pz);
  acc.flood.add(px + _f.x * 0.8, py + _f.y * 0.8, pz + _f.z * 0.8, _f.x, _f.y, _f.z, len * 1.02, cols * 0.45, Math.min(14, len * 0.085 + 2.5), phase,
    Math.max(8, Math.round(11 * detail)), 3);
  const ph1 = rng() * TAU;
  const ph2 = rng() * TAU;
  const dipAt = 0.1 + rng() * 0.8;
  ctx.lights.add({
    x: px + _f.x * 3, y: py + _f.y * 3, z: pz + _f.z * 3, color: tone,
    intensity: 1300 + 95 * lampN, distance: 96 + lampN * 2.2,
    // sector:lights: a real SpotLight aimed at the lane (22-30 deg half angle) that draws a shaft through the rain mist
    spot: { dx: _f.x, dy: _f.y, dz: _f.z, angle: 0.38 + 0.006 * lampN, penumbra: 0.45 }, volumetric: 1,
    pulse: (t: number) => {
      const slow = (t * 0.07 + dipAt) % 1;
      const dip = slow > 0.985 ? 0.72 : 1;
      return dip * (1 + 0.035 * Math.sin(t * 6.1 + ph1) + 0.02 * Math.sin(t * 17.3 + ph2));
    },
  });
  stats.lights++;

  // red aircraft-warning lamps: top of the structure, plus a mid level on the tall ones
  aircraft(ctx, acc, site.x, topY + 4.6, site.z, phase);
  if (H > 75) aircraft(ctx, acc, site.x + (topR * 0.9), baseY + H * 0.52, site.z, phase + 0.37);

  stats.towers++;
  stats.lamps += lampN;
  stats.kinds[plan.kind]++;
  stats.sites.push({ x: site.x, y: baseY, z: site.z, s: site.s, side: site.side, kind: plan.kind, height: H, waterY: site.waterY });
}

function aircraft(ctx: BuildContext, acc: Accum, x: number, y: number, z: number, phase: number): void {
  emCrimson(ctx, x, z).sphereAt(x, y, z, 0.32, 0.32, 0.32, 6, 3);
  acc.halos.add(x, y, z, 3.4, phase % 1, HALO_AIRCRAFT, 0, ...linRgb('#FF1A2B', 3.2));
}

// ───────────────────────────── lattice tower ─────────────────────────────

/** N-sided tapered lattice tower with bays, bracing, mid catwalk, ladder and a railed top platform. Returns the top radius. */
function buildLattice(
  g: GeoBuilder, conc: GeoBuilder, site: Site, baseY: number, H: number, n: 3 | 4, baseW: number, rng: () => number, detail: number,
): number {
  const bays = Math.max(4, Math.round((H / (n === 4 ? 14.5 : 13.5)) * Math.pow(detail, 1.2)));
  const baseR = n === 4 ? baseW * Math.SQRT2 : baseW * 1.15;
  const topR = baseR * 0.3;
  const rot = n === 4 ? Math.PI / 4 : Math.PI / 2 + (rng() - 0.5) * 0.5;
  const yaw0 = rng() * 0.6 - 0.3;
  const ys: number[] = [];
  const rs: number[] = [];
  for (let i = 0; i <= bays; i++) {
    const t = i / bays;
    const y = H * (1 - Math.pow(1 - t, 1.12));
    ys.push(y);
    rs.push(topR + (baseR - topR) * Math.pow(1 - y / H, 1.2));
  }
  const cx = (i: number, k: number): number => site.x + Math.cos(rot + yaw0 + (k * TAU) / n) * rs[i]!;
  const cz = (i: number, k: number): number => site.z + Math.sin(rot + yaw0 + (k * TAU) / n) * rs[i]!;
  const yy = (i: number): number => baseY - 0.4 + ys[i]!;
  // a concrete pad under every leg
  for (let k = 0; k < n; k++) conc.box(xf(cx(0, k), baseY + 0.5, cz(0, k), 2.4, 1.6, 2.4, -(rot + yaw0 + (k * TAU) / n)));
  for (let i = 0; i < bays; i++) {
    const w0 = 0.2 + 0.4 * (rs[i]! / baseR);
    const w1 = 0.2 + 0.4 * (rs[i + 1]! / baseR);
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      strut3(g, cx(i, k), yy(i), cz(i, k), cx(i + 1, k), yy(i + 1), cz(i + 1, k), w0 * 1.1, w1 * 1.1);
      // diagonal across the face, alternating hand
      const flip = (i + k) % 2 === 0;
      const a = flip ? k : k1;
      const b = flip ? k1 : k;
      strut3(g, cx(i, a), yy(i), cz(i, a), cx(i + 1, b), yy(i + 1), cz(i + 1, b), w0 * 0.62, w1 * 0.62);
    }
  }
  for (let i = 0; i <= bays; i += i === 0 ? 1 : detail >= 0.85 ? 3 : 4) {
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      const w = 0.12 + 0.22 * (rs[i]! / baseR);
      strut3(g, cx(i, k), yy(i), cz(i, k), cx(i, k1), yy(i), cz(i, k1), w);
    }
  }
  // mid service deck, top platform, spire for the aircraft lamp
  const mid = Math.max(2, Math.round(bays * 0.55));
  if (detail >= 0.85) platform(g, site.x, baseY - 0.4 + ys[mid]!, site.z, rs[mid]! + 1.2, 0.8, false);
  const topY = baseY - 0.4 + H;
  platform(g, site.x, topY, site.z, topR + 1.7, 1.0, true);
  strut3(g, site.x, topY, site.z, site.x, topY + 4.6, site.z, 0.13, 0.08);
  // ladder up the corner facing away from the channel
  const lk = 0;
  const lx0 = cx(0, lk) - (site.inX) * 0.55;
  const lz0 = cz(0, lk) - (site.inZ) * 0.55;
  const lx1 = cx(bays, lk) - (site.inX) * 0.55;
  const lz1 = cz(bays, lk) - (site.inZ) * 0.55;
  ladder(g, lx0, yy(0) + 1.5, lz0, lx1, topY, lz1, 0.42, 0.55, H > 70 ? 12 : 9);
  return topR;
}

/** Round deck of radius r; with `rail` an 8-gon handrail on four posts. */
function platform(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, rail: boolean): void {
  g.cyl(xf(x, y - 0.18, z), r, r * 0.92, 0.3, 8, 'top');
  if (!rail) return;
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU;
    const a1 = ((i + 1) / n) * TAU;
    const x0 = x + Math.cos(a0) * r * 0.98;
    const z0 = z + Math.sin(a0) * r * 0.98;
    const x1 = x + Math.cos(a1) * r * 0.98;
    const z1 = z + Math.sin(a1) * r * 0.98;
    if (i % 2 === 0) strut3(g, x0, y + 0.1, z0, x0, y + h, z0, 0.06);
    strut3(g, x0, y + h, z0, x1, y + h, z1, 0.06);
  }
}

/** Steel ladder: two rails the whole way, rungs every 1.3 m over the top `rungSpan` metres and sparse hoops below. */
function ladder(
  g: GeoBuilder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, halfW: number, rungHalf: number, rungSpan: number,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const dl = Math.hypot(dx, dz) || 1;
  let sx = -dz / dl;
  let sz = dx / dl;
  if (dl < 0.5) { sx = 1; sz = 0; }
  strut3(g, x0 + sx * halfW, y0, z0 + sz * halfW, x1 + sx * halfW, y1, z1 + sz * halfW, 0.06);
  strut3(g, x0 - sx * halfW, y0, z0 - sz * halfW, x1 - sx * halfW, y1, z1 - sz * halfW, 0.06);
  const total = y1 - y0;
  const span = Math.min(total, rungSpan);
  const rungs = Math.max(2, Math.round(span / 1.7));
  for (let i = 0; i < rungs; i++) {
    const t = 1 - ((i + 0.5) / rungs) * (span / total);
    const x = x0 + dx * t;
    const z = z0 + dz * t;
    const y = y0 + total * t;
    strut3(g, x + sx * rungHalf * 0.8, y, z + sz * rungHalf * 0.8, x - sx * rungHalf * 0.8, y, z - sz * rungHalf * 0.8, 0.05);
  }
  for (let y = y1 - rungSpan - 6; y > y0 + 6; y -= 16) {
    const t = (y - y0) / total;
    const x = x0 + dx * t;
    const z = z0 + dz * t;
    strut3(g, x + sx * 0.6, y, z + sz * 0.6, x - sx * 0.6, y, z - sz * 0.6, 0.04);
  }
}

// ───────────────────────────── concrete / steel mast ─────────────────────────────

function buildMast(
  g: GeoBuilder, conc: GeoBuilder, site: Site, baseY: number, H: number, rng: () => number, detail: number,
): number {
  const seg = Math.max(7, Math.round(10 * detail));
  const lowH = H * 0.32;
  conc.cyl(xf(site.x, baseY, site.z), 1.5, 1.0, lowH, seg, 'none');
  conc.cyl(xf(site.x, baseY + lowH - 0.1, site.z), 1.12, 1.12, 0.5, seg, 'both'); // collar
  g.cyl(xf(site.x, baseY + lowH, site.z), 0.8, 0.42, H - lowH, Math.max(8, seg - 2), 'top');
  // flange rings + bolts
  for (let k = 0; k < 4; k++) {
    const y = baseY + lowH + (H - lowH) * (0.18 + 0.2 * k);
    const r = lerp(0.8, 0.42, (y - baseY - lowH) / (H - lowH)) + 0.1;
    g.cyl(xf(site.x, y, site.z), r, r, 0.14, 8, 'both');
  }
  platform(g, site.x, baseY + H, site.z, 2.3, 1.0, true);
  platform(g, site.x, baseY + lowH + 1.2, site.z, 1.9, 0.9, false);
  strut3(g, site.x, baseY + H, site.z, site.x, baseY + H + 4.2, site.z, 0.11, 0.07);
  // cage ladder up the back of the mast
  const ax = site.x - site.inX * 0.95;
  const az = site.z - site.inZ * 0.95;
  ladder(g, ax, baseY + 1.2, az, ax - site.inX * 0.1, baseY + H, az - site.inZ * 0.1, 0.38, 0.5, 9);
  // cable duct on the side
  const ox = site.x + site.inZ * 0.9 * (rng() < 0.5 ? 1 : -1);
  const oz = site.z - site.inX * 0.9;
  strut(g, ox, baseY + 0.6, oz, ox * 0.96 + site.x * 0.04, baseY + H * 0.9, oz * 0.96 + site.z * 0.04, 0.09, 0.07);
  return 2.3;
}

// ───────────────────────────── lamp raft ─────────────────────────────

/**
 * Lamp raft: a framed bank of `rows` x `cols` floodlight housings aimed along `f`, hung from the tower head.
 * Housings go to the steel builder; lens quads to the instanced field.
 */
function buildRaft(
  g: GeoBuilder, acc: Accum, cx: number, cy: number, cz: number, f: THREE.Vector3, rows: number, cols: number, phase: number,
  site: Site, topY: number, topR: number,
): void {
  basisFor(f, _r, _u, _b);
  const px = 1.22;
  const py = 1.0;
  const W = cols * px + 0.5;
  const Hh = rows * py + 0.5;
  const at = (a: number, b: number, c: number, out: THREE.Vector3): THREE.Vector3 =>
    out.set(cx + _r.x * a + _u.x * b + _b.x * c, cy + _r.y * a + _u.y * b + _b.y * c, cz + _r.z * a + _u.z * b + _b.z * c);
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  // frame: top and bottom bars, end posts, back braces
  at(-W / 2, Hh / 2, 0.45, p0); at(W / 2, Hh / 2, 0.45, p1);
  strut3(g, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.11);
  at(-W / 2, -Hh / 2, 0.45, p0); at(W / 2, -Hh / 2, 0.45, p1);
  strut3(g, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.11);
  for (const sx of [-1, 1]) {
    at(sx * W / 2, Hh / 2, 0.45, p0); at(sx * W / 2, -Hh / 2, 0.45, p1);
    strut3(g, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.1);
  }
  // suspension arms to the platform (two struts from the raft bottom corners back to the tower head)
  const tx = site.x;
  const tz = site.z;
  for (const sx of [-1, 1]) {
    at(sx * W * 0.42, -Hh / 2, 0.45, p0);
    strut3(g, p0.x, p0.y, p0.z, tx + sx * topR * 0.55 * _r.x, topY + 0.3, tz + sx * topR * 0.55 * _r.z, 0.1);
  }
  // one housing block + hood per row (the instanced lens quads give the individual lamps), lens per lamp
  let lamp = 0;
  for (let j = 0; j < rows; j++) {
    const b = ((rows - 1) / 2 - j) * py;
    at(0, b, 0.05, p0);
    orient(_m, p0.x, p0.y, p0.z, _r, _u, _b, cols * px + 0.1, 0.8, 0.8);
    g.box(_m);
    at(0, b + 0.45, -0.22, p1);
    orient(_m, p1.x, p1.y, p1.z, _r, _u, _b, cols * px + 0.2, 0.05, 0.55);
    g.box(_m);
    for (let i = 0; i < cols; i++) {
      const a = (i - (cols - 1) / 2) * px;
      at(a, b, -0.36, p1);
      orient(_m, p1.x, p1.y, p1.z, _r, _u, _b, 1.0, 0.7, 1);
      acc.lenses.add(_m, hashN(phase * 997 + lamp * 7.31), hashN(phase * 313 + lamp * 3.7), 8 + 3 * hashN(lamp + phase * 53));
      lamp++;
    }
  }
}
