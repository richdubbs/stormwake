/**
 * RIM WORKS: what stands along the lip of the canyon over the gorge and the outflow rapids, seen from the water against
 * the storm sky. Lit valve houses, davit cranes reaching out over the drop, surge tanks on legs and insulator gantries
 * behind a concrete crash rail. Everything stands on ctx.ground at the crest, far above and outside every channel, and
 * is merged into the world module's existing materials (no new draw calls). Lamps are bare emissive bodies: the glare
 * field belongs to the pieces built before the roads, whose vehicle lights are written last.
 */
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import {
  Course, concB, customB, darkB, emAmber, emCrimson, findRim, isFree, steelB, strut, type Accum, type Site,
  type WorldMaterials,
} from './worldKit';

/** Main-loop stretches whose rims get dressed: the gorge and the outflow rapids. */
export const RIM_RANGES: ReadonlyArray<readonly [number, number]> = [[2310, 2750], [2815, 3500], [3535, 3800]];

export interface RimStats {
  houses: number;
  cranes: number;
  tanks: number;
  gantries: number;
  /** [s, side, x, ground y, z] per piece. */
  placed: number[];
}

/** The lip stands about a hundred metres over the water: the pieces are drawn large enough to read from down there. */
const SCALE = 1.8;

/**
 * A footing frame on the rim: +Z toward the channel, +X along the crest, y = 0 at the ground under the centre. All local
 * lengths (positions, sizes, widths) are scaled by SCALE.
 */
class Rim {
  private readonly rx: number;
  private readonly rz: number;
  readonly yaw: number;

  constructor(readonly ctx: BuildContext, readonly site: Site) {
    this.rx = site.inZ;
    this.rz = -site.inX;
    this.yaw = Math.atan2(site.inX, site.inZ);
  }

  x(lx: number, lz: number): number { return this.site.x + (this.rx * lx + this.site.inX * lz) * SCALE; }
  z(lx: number, lz: number): number { return this.site.z + (this.rz * lx + this.site.inZ * lz) * SCALE; }
  y(ly: number): number { return this.site.y + ly * SCALE; }
  /** Plinth depth below the footing (local units): covers the ground's relief and the slope under the front edge. */
  get foot(): number { return this.site.relief / SCALE + 2.6; }

  box(g: ReturnType<typeof concB>, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): void {
    g.box(xf(this.x(lx, lz), this.y(ly), this.z(lx, lz), sx * SCALE, sy * SCALE, sz * SCALE, this.yaw));
  }

  strut(g: ReturnType<typeof concB>, a: readonly [number, number, number], b: readonly [number, number, number], w: number): void {
    strut(g, this.x(a[0], a[2]), this.y(a[1]), this.z(a[0], a[2]), this.x(b[0], b[2]), this.y(b[1]), this.z(b[0], b[2]), w * SCALE);
  }

  cyl(g: ReturnType<typeof concB>, lx: number, ly: number, lz: number, rb: number, rt: number, h: number, caps: 'bottom' | 'none'): void {
    g.cyl(xf(this.x(lx, lz), this.y(ly), this.z(lx, lz)), rb * SCALE, rt * SCALE, h * SCALE, 10, caps);
  }

  /** Quad facing the channel. */
  pane(g: ReturnType<typeof concB>, lx: number, ly: number, lz: number, w: number, h: number): void {
    const p = [-1, -1, 1, -1, -1, 1, 1, 1];
    const pts = new Float32Array(12);
    for (let i = 0; i < 4; i++) {
      const u = lx + (p[i * 2]! * w) / 2;
      pts.set([this.x(u, lz), this.y(ly + (p[i * 2 + 1]! * h) / 2), this.z(u, lz)], i * 3);
    }
    g.grid(2, 2, pts);
  }

  lamp(lx: number, ly: number, lz: number): void {
    this.box(emAmber(this.ctx, this.x(lx, lz), this.z(lx, lz)), lx, ly, lz, 0.75, 0.42, 0.6);
  }

  warning(lx: number, ly: number, lz: number): void {
    this.box(emCrimson(this.ctx, this.x(lx, lz), this.z(lx, lz)), lx, ly, lz, 0.55, 0.55, 0.55);
  }
}

function valveHouse(r: Rim, mats: WorldMaterials, rnd: () => number): void {
  const { ctx, site } = r;
  const conc = concB(ctx, site.x, site.z);
  const dark = darkB(ctx, site.x, site.z);
  const win = customB(ctx, mats.window, site.x, site.z);
  const w = 7 + rnd() * 4;
  const h = 4.6 + rnd() * 2.4;
  const foot = r.foot;
  r.box(dark, 0, 0.4 - foot / 2, 0, w + 1.4, foot + 0.4, 6.4);
  r.box(conc, 0, 0.6 + h / 2, 0, w, h, 5);
  r.box(dark, 0, 0.85 + h, 0.2, w + 0.8, 0.5, 5.9);
  // an offset stair tower gives the block a silhouette
  const sx = (rnd() < 0.5 ? -1 : 1) * (w / 2 - 1.1);
  r.box(conc, sx, 0.6 + h + 1.6, -0.8, 2.2, 2.8, 2.6);
  // lit windows on the upper presets only (a window layer strewn along the whole lip costs medium two more draws)
  const n = ctx.q.density >= 0.6 ? Math.max(2, Math.floor(w / 2.4)) : 0;
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.22) continue;
    r.pane(win, -w / 2 + ((i + 0.5) * w) / n, 0.6 + h * 0.62, 2.56, (w / n) * 0.62, 1.15);
  }
  r.lamp(-sx * 0.5, 0.6 + h * 0.2, 2.8);
  r.strut(steelB(ctx, site.x, site.z), [sx, 0.6 + h + 3, -0.8], [sx, 0.6 + h + 8, -0.8], 0.1);
  r.warning(sx, 0.6 + h + 8.2, -0.8);
}

function davitCrane(r: Rim, rnd: () => number): void {
  const { ctx, site } = r;
  const conc = concB(ctx, site.x, site.z);
  const steel = steelB(ctx, site.x, site.z);
  const H = 10 + rnd() * 4;
  const reach = 8 + rnd() * 4;
  const foot = r.foot;
  r.box(conc, 0, 0.5 - foot / 2, -1, 5, foot + 0.6, 5);
  for (const sx of [-1, 1]) {
    r.strut(steel, [sx * 1.6, 0.6, -1], [sx * 0.3, H, -0.4], 0.26);
    r.strut(steel, [sx * 0.3, H, -0.4], [sx * 1.4, 0.6, -3.2], 0.16);
  }
  r.strut(steel, [-1.05, H * 0.45, -0.75], [1.05, H * 0.45, -0.75], 0.12);
  r.strut(steel, [0, H, -0.4], [0, H + 1.6, reach], 0.28);
  r.strut(steel, [0, H + 3, -0.8], [0, H + 1.6, reach], 0.08);
  r.strut(steel, [0, H, -0.4], [0, H + 3, -0.8], 0.16);
  const drop = 4 + rnd() * 4;
  r.strut(steel, [0, H + 1.5, reach - 0.2], [0, H + 1.5 - drop, reach - 0.2], 0.05);
  r.box(steel, 0, H + 1.1 - drop, reach - 0.2, 0.8, 0.8, 0.8);
  r.lamp(0, H + 1.25, reach - 1.3);
}

function surgeTank(r: Rim, rnd: () => number): void {
  const { ctx, site } = r;
  const conc = concB(ctx, site.x, site.z);
  const steel = steelB(ctx, site.x, site.z);
  const dark = darkB(ctx, site.x, site.z);
  const R = 2.6 + rnd() * 1.1;
  const legs = 4.5 + rnd() * 2;
  const H = 4.2 + rnd() * 2.2;
  const foot = r.foot;
  const k = R * 0.72;
  r.box(dark, 0, 0.2 - foot / 2, -1, R * 2.2, foot, R * 2.2);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) r.strut(steel, [a * k * 1.2, 0, -1 + b * k * 1.2], [a * k, legs, -1 + b * k], 0.2);
  r.strut(steel, [-k * 1.2, 0.2, -1 + k * 1.2], [k, legs - 0.3, -1 + k], 0.08);
  r.strut(steel, [k * 1.2, 0.2, -1 + k * 1.2], [-k, legs - 0.3, -1 + k], 0.08);
  r.cyl(conc, 0, legs, -1, R, R, H, 'bottom');
  r.cyl(steel, 0, legs + H, -1, R * 1.05, 0.3, 1.4, 'none');
  r.cyl(dark, 0, legs + H * 0.55, -1, R * 1.04, R * 1.04, 0.35, 'none');
  r.warning(0, legs + H + 1.6, -1);
  r.lamp(0, legs - 0.3, R - 0.6);
}

function gantry(r: Rim, rnd: () => number): void {
  const { ctx, site } = r;
  const conc = concB(ctx, site.x, site.z);
  const steel = steelB(ctx, site.x, site.z);
  const foot = r.foot;
  // crash rail on concrete stubs along the lip
  for (let i = -2; i <= 2; i++) r.box(conc, i * 3.4, 0.55 - foot / 2, 1.2, 0.9, foot + 1.1, 0.7);
  r.strut(steel, [-7.2, 1.2, 1.2], [7.2, 1.2, 1.2], 0.14);
  // insulator portal behind it
  const H = 7 + rnd() * 2.5;
  for (const sx of [-1, 1]) r.strut(steel, [sx * 4.2, -foot * 0.5, -2.2], [sx * 4.2, H, -2.2], 0.24);
  r.strut(steel, [-5, H, -2.2], [5, H, -2.2], 0.22);
  r.strut(steel, [-4.2, H - 2, -2.2], [-2.2, H, -2.2], 0.1);
  r.strut(steel, [4.2, H - 2, -2.2], [2.2, H, -2.2], 0.1);
  for (const sx of [-2.4, 0, 2.4]) r.box(conc, sx, H - 0.85, -2.2, 0.35, 1.1, 0.35);
  r.lamp(-4.2, H + 0.45, -2.2);
  r.warning(4.2, H + 0.5, -2.2);
}

export function buildRimWorks(
  ctx: BuildContext, course: Course, acc: Accum, mats: WorldMaterials, roadSamples: ReadonlyArray<number>,
): RimStats {
  const rnd = ctx.rng('ironvale:rimWorks');
  const stats: RimStats = { houses: 0, cranes: 0, tanks: 0, gantries: 0, placed: [] };
  const step = 40 / Math.min(1, ctx.q.density + 0.15);
  const onRoad = (x: number, z: number): boolean => {
    for (let i = 0; i < roadSamples.length; i += 3) if (Math.hypot(roadSamples[i]! - x, roadSamples[i + 2]! - z) < 14) return true;
    return false;
  };
  let k = 0;
  // the lowest preset leaves the lip bare: nothing here is near the boat
  for (const [s0, s1] of ctx.q.density >= 0.4 ? RIM_RANGES : []) {
    for (let s = s0 + rnd() * 12; s < s1; s += step * (0.8 + rnd() * 0.4), k++) {
      const side: -1 | 1 = k % 2 === 0 ? -1 : 1;
      let site: Site | null = null;
      for (const ds of [0, 11, -11, 22]) {
        const c = findRim(ctx, course, s + ds, side, { dMin: 5, dMax: 90, setback: 5, minRise: 20, reach: 0.84 });
        if (c && c.relief <= 6.5 && isFree(acc, c.x, c.z, 11) && !onRoad(c.x, c.z)) { site = c; break; }
      }
      if (!site) continue;
      acc.taken.push({ x: site.x, z: site.z, r: 12 });
      const r = new Rim(ctx, site);
      const kind = (k + Math.floor(k / 4)) % 4;
      if (kind === 0) { valveHouse(r, mats, rnd); stats.houses++; }
      else if (kind === 1) { davitCrane(r, rnd); stats.cranes++; }
      else if (kind === 2) { surgeTank(r, rnd); stats.tanks++; }
      else { gantry(r, rnd); stats.gantries++; }
      stats.placed.push(site.s, side, site.x, site.y, site.z);
    }
  }
  return stats;
}
