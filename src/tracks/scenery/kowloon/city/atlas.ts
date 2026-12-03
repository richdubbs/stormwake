/**
 * THE CITY ATLAS of Kowloon Deluge: every large surface of the course's own modules is painted here, in code, into two stacks of
 * square tiles (albedo with a tint weight in alpha, and emissive light). ./material draws them with ONE material, so a hundred
 * buildings with window grids, sills, air conditioners and rain streaks cost one draw.
 *
 * Each layer is a tile of W x H metres that repeats in both directions (LAYERS below). Geometry gives UVs in METRES (./draw), the
 * material divides by the tile size, so a window is the same size on every building.
 *
 * Alpha of the albedo is the TINT WEIGHT: 1 = the palette colour of the vertex multiplies this texel (walls, painted steel),
 * 0 = the texel keeps its own colour (glass, window frames, stencils, tiles). Row 0 of a layer is its BOTTOM (v = 0).
 *
 * Deterministic: a seeded generator per layer, no Math.random. The pixels are made once per size and kept.
 */
import { createRng } from '../../../../core/math';

/** Layer ids (the order of LAYERS). */
export const L = {
  plain: 0, tenement: 1, tenementB: 2, curtain: 3, tower: 4, shophouse: 5, shopfront: 6, signs: 7, container: 8, containerEnd: 9,
  hull: 10, stationTile: 11, planks: 12, shutter: 13, roof: 14, hazard: 15, awning: 16, carWindows: 17, deck: 18, corrugated: 19,
  scales: 20, signsB: 21, signsC: 22,
} as const;
export type LayerId = (typeof L)[keyof typeof L];

/** Tile size in metres of every layer [width, height]. */
export const TILE: ReadonlyArray<readonly [number, number]> = [
  [8, 8], [19.2, 25.6], [19.2, 25.6], [12.8, 16], [16, 24], [12, 9.6], [16, 4], [4, 4], [12.2, 2.6], [2.44, 2.6],
  [12, 8], [6, 6], [4, 4], [4, 4], [12, 12], [2, 2], [2, 2], [8, 2], [8, 8], [4, 4],
  [3.2, 3.2], [4, 4], [4, 4],
];
export const LAYER_COUNT = TILE.length;

/** One window cell of the tenement layers: [width, floor height] m (the facade builder sizes its bays in whole cells). */
export const TENEMENT_CELL: readonly [number, number] = [2.4, 3.2];

export interface AtlasData { readonly size: number; readonly albedo: Uint8Array; readonly emissive: Uint8Array }

type RGB = readonly [number, number, number];

/** Painter of one tile: coordinates in metres, wrapping in both directions. */
class Tile {
  readonly alb: Uint8ClampedArray;
  readonly emi: Uint8ClampedArray;
  readonly rnd: () => number;
  private readonly noiseGrid: Float32Array;
  constructor(readonly n: number, readonly w: number, readonly h: number, albedo: Uint8Array, emissive: Uint8Array, offset: number, seed: number) {
    this.alb = new Uint8ClampedArray(albedo.buffer, offset, n * n * 4);
    this.emi = new Uint8ClampedArray(emissive.buffer, offset, n * n * 4);
    this.rnd = createRng(seed);
    this.noiseGrid = new Float32Array(64 * 64);
    for (let i = 0; i < this.noiseGrid.length; i++) this.noiseGrid[i] = this.rnd();
  }

  /** Tileable value noise: `freq` lattice cells per tile (1..64). */
  noise(px: number, py: number, freq: number): number {
    const x = (px / this.n) * freq; const y = (py / this.n) * freq;
    const x0 = Math.floor(x); const y0 = Math.floor(y);
    const fx = x - x0; const fy = y - y0;
    const at = (i: number, j: number): number => this.noiseGrid[(((j % freq) + freq) % freq) * 64 + (((i % freq) + freq) % freq)]!;
    const sx = fx * fx * (3 - 2 * fx); const sy = fy * fy * (3 - 2 * fy);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  }

  private span(a: number, b: number, size: number): [number, number] {
    const p0 = Math.round((a / size) * this.n);
    let p1 = Math.round((b / size) * this.n);
    if (p1 <= p0) p1 = p0 + 1;
    return [p0, p1];
  }

  private idx(x: number, y: number): number {
    const n = this.n;
    return ((((y % n) + n) % n) * n + (((x % n) + n) % n)) * 4;
  }

  /** Fill a rectangle (metres). `tint` 0..1 = how much the palette colours it; `jitter` = per-texel brightness noise. */
  rect(u0: number, v0: number, u1: number, v1: number, c: RGB, tint = 1, jitter = 0): void {
    const [x0, x1] = this.span(u0, u1, this.w); const [y0, y1] = this.span(v0, v1, this.h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const k = this.idx(x, y);
      const j = jitter ? 1 + (this.noise(x, y, 64) - 0.5) * jitter : 1;
      this.alb[k] = c[0] * j; this.alb[k + 1] = c[1] * j; this.alb[k + 2] = c[2] * j; this.alb[k + 3] = tint * 255;
    }
  }

  /** Multiply the albedo of a rectangle; `grad` fades the effect from v1 (full) to v0 (none). */
  shade(u0: number, v0: number, u1: number, v1: number, f: number, grad = false): void {
    const [x0, x1] = this.span(u0, u1, this.w); const [y0, y1] = this.span(v0, v1, this.h);
    for (let y = y0; y < y1; y++) {
      const g = grad ? (y - y0 + 1) / (y1 - y0) : 1;
      const m = 1 + (f - 1) * g;
      for (let x = x0; x < x1; x++) { const k = this.idx(x, y); this.alb[k] = this.alb[k]! * m; this.alb[k + 1] = this.alb[k + 1]! * m; this.alb[k + 2] = this.alb[k + 2]! * m; }
    }
  }

  /** Light a rectangle (emissive). */
  glow(u0: number, v0: number, u1: number, v1: number, c: RGB, k = 1, jitter = 0): void {
    const [x0, x1] = this.span(u0, u1, this.w); const [y0, y1] = this.span(v0, v1, this.h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = this.idx(x, y);
      const j = k * (jitter ? 1 + (this.noise(x, y, 48) - 0.5) * jitter : 1);
      this.emi[i] = c[0] * j; this.emi[i + 1] = c[1] * j; this.emi[i + 2] = c[2] * j; this.emi[i + 3] = 255;
    }
  }

  /** Remove light (something dark in front of a lit window). */
  dim(u0: number, v0: number, u1: number, v1: number, k: number): void {
    const [x0, x1] = this.span(u0, u1, this.w); const [y0, y1] = this.span(v0, v1, this.h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = this.idx(x, y); this.emi[i] = this.emi[i]! * k; this.emi[i + 1] = this.emi[i + 1]! * k; this.emi[i + 2] = this.emi[i + 2]! * k; }
  }

  /** A straight stroke of width `wd` metres; with `light` it also glows with a soft halo. */
  line(u0: number, v0: number, u1: number, v1: number, wd: number, c: RGB, tint = 0, light: RGB | null = null, halo = 0): void {
    const sx = this.n / this.w; const sy = this.n / this.h;
    const ax = u0 * sx; const ay = v0 * sy; const bx = u1 * sx; const by = v1 * sy;
    const r = Math.max(0.7, (wd * (sx + sy)) / 4);
    const hr = r + halo * ((sx + sy) / 2);
    const dx = bx - ax; const dy = by - ay; const l2 = dx * dx + dy * dy || 1;
    for (let y = Math.floor(Math.min(ay, by) - hr); y <= Math.ceil(Math.max(ay, by) + hr); y++) {
      for (let x = Math.floor(Math.min(ax, bx) - hr); x <= Math.ceil(Math.max(ax, bx) + hr); x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        const i = this.idx(x, y);
        if (d <= r) {
          this.alb[i] = c[0]; this.alb[i + 1] = c[1]; this.alb[i + 2] = c[2]; this.alb[i + 3] = tint * 255;
          if (light) { this.emi[i] = Math.max(this.emi[i]!, light[0]); this.emi[i + 1] = Math.max(this.emi[i + 1]!, light[1]); this.emi[i + 2] = Math.max(this.emi[i + 2]!, light[2]); }
        } else if (light && halo > 0 && d <= hr) {
          const f = 0.34 * (1 - (d - r) / (hr - r)) ** 2;
          this.emi[i] = Math.max(this.emi[i]!, light[0] * f); this.emi[i + 1] = Math.max(this.emi[i + 1]!, light[1] * f); this.emi[i + 2] = Math.max(this.emi[i + 2]!, light[2] * f);
        }
      }
    }
  }

  /** An ellipse with a smoothed rim: each texel is blended by the share of it the ellipse covers, so a lamp or a lantern is round
   *  even where a tile has few texels to the metre. */
  disc(u: number, v: number, ru: number, rv: number, c: RGB, tint = 0, light: RGB | null = null): void {
    const [x0, x1] = this.span(u - ru, u + ru, this.w); const [y0, y1] = this.span(v - rv, v + rv, this.h);
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2; const rx = (x1 - x0) / 2; const ry = (y1 - y0) / 2;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      let inside = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (((x + (a + 0.5) / 3 - cx) / rx) ** 2 + ((y + (b + 0.5) / 3 - cy) / ry) ** 2 <= 1) inside++;
      if (!inside) continue;
      const k = inside / 9;
      const i = this.idx(x, y);
      for (let n = 0; n < 3; n++) this.alb[i + n] = this.alb[i + n]! + (c[n]! - this.alb[i + n]!) * k;
      this.alb[i + 3] = this.alb[i + 3]! + (tint * 255 - this.alb[i + 3]!) * k;
      if (light) for (let n = 0; n < 3; n++) this.emi[i + n] = this.emi[i + n]! + (light[n]! - this.emi[i + n]!) * k;
    }
  }

  /** Mottled concrete everywhere: base grey, two octaves of cloud noise and a fine grain. */
  mottle(base: number, amp: number, tint = 1, warm = 0): void {
    const n = this.n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = base + (this.noise(x, y, 5) - 0.5) * amp + (this.noise(x, y, 17) - 0.5) * amp * 0.7 + (this.noise(x, y, 64) - 0.5) * amp * 0.5 + (this.rnd() - 0.5) * 9;
      const k = (y * n + x) * 4;
      this.alb[k] = v + warm; this.alb[k + 1] = v; this.alb[k + 2] = v - warm * 0.6; this.alb[k + 3] = tint * 255;
    }
  }

  /** Rain streaks: dark runs falling from random points. */
  streaks(count: number, len: number, f: number, width = 0.12): void {
    for (let i = 0; i < count; i++) {
      const u = this.rnd() * this.w; const v = this.rnd() * this.h; const l = len * (0.35 + this.rnd()); const wd = width * (0.4 + this.rnd());
      this.shade(u, v - l, u + wd, v, f + (1 - f) * this.rnd() * 0.5, true);
    }
  }

  crack(u: number, v: number, steps: number, step: number): void {
    let a = this.rnd() * 6.28;
    for (let i = 0; i < steps; i++) {
      a += (this.rnd() - 0.5) * 1.3;
      const nu = u + Math.cos(a) * step; const nv = v + Math.sin(a) * step;
      this.line(u, v, nu, nv, 0.012, [58, 60, 66], 0.8);
      u = nu; v = nv;
    }
  }
}

const WINDOW_LIGHT: ReadonlyArray<readonly [RGB, number]> = [
  [[255, 196, 118], 0.34], [[255, 172, 92], 0.5], [[214, 232, 255], 0.66], [[96, 230, 214], 0.77], [[255, 108, 178], 0.85],
  [[128, 158, 255], 0.91], [[255, 232, 180], 1],
];
const lightColour = (r: number): RGB => { for (const [c, e] of WINDOW_LIGHT) if (r < e) return c; return WINDOW_LIGHT[0]![0]; };
const CLOTH: readonly RGB[] = [[214, 70, 70], [236, 236, 224], [70, 130, 200], [230, 180, 60], [90, 170, 120], [190, 110, 180], [60, 64, 76]];

/** One lit or dark window with frame, glass reflection, curtain and (sometimes) a cage and a silhouette. */
function windowAt(t: Tile, u: number, v: number, w: number, h: number, litP: number, cageP: number): void {
  const r = t.rnd;
  t.rect(u - 0.09, v - 0.09, u + w + 0.09, v + h + 0.09, r() < 0.5 ? [150, 152, 150] : [70, 76, 84], 0.25, 0.12);
  t.rect(u, v, u + w, v + h, [26, 36, 52], 0, 0.16);
  // a diagonal reflection of the sky in the wet glass
  for (let k = 0; k < 6; k++) t.rect(u + (k / 6) * w * 0.7 + w * 0.05, v + (k / 6) * h, u + (k / 6) * w * 0.7 + w * 0.28, v + ((k + 1) / 6) * h, [52, 70, 96], 0);
  const lit = r() < litP;
  if (lit) {
    const c = lightColour(r());
    const k = 0.45 + r() * 0.45;
    t.rect(u, v, u + w, v + h, [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5], 0);
    t.glow(u, v, u + w, v + h, c, k, 0.35);
    // curtain or blind: part of the window darker
    const kind = r();
    if (kind < 0.35) { const cw = w * (0.2 + r() * 0.35); const left = r() < 0.5; t.dim(left ? u : u + w - cw, v, left ? u + cw : u + w, v + h, 0.4); }
    else if (kind < 0.55) { for (let y = v + h * 0.45; y < v + h; y += 0.14) t.dim(u, y, u + w, y + 0.05, 0.3); }
    // something standing in the room
    if (r() < 0.4) { const sx = u + r() * (w - 0.4); t.dim(sx, v, sx + 0.3 + r() * 0.25, v + 0.4 + r() * 0.5, 0.16); }
  }
  // mullions
  t.rect(u + w / 2 - 0.03, v, u + w / 2 + 0.03, v + h, [64, 70, 80], 0); t.dim(u + w / 2 - 0.03, v, u + w / 2 + 0.03, v + h, 0.1);
  t.rect(u, v + h * 0.66, u + w, v + h * 0.66 + 0.05, [64, 70, 80], 0); t.dim(u, v + h * 0.66, u + w, v + h * 0.66 + 0.05, 0.1);
  if (r() < cageP) {
    for (let x = u - 0.05; x <= u + w + 0.05; x += 0.22) { t.rect(x, v - 0.12, x + 0.028, v + h * 0.8, [128, 122, 112], 0); t.dim(x, v - 0.12, x + 0.028, v + h * 0.8, 0.2); }
    for (const y of [v - 0.12, v + h * 0.38, v + h * 0.8]) { t.rect(u - 0.07, y, u + w + 0.07, y + 0.05, [150, 140, 126], 0); t.dim(u - 0.07, y, u + w + 0.07, y + 0.05, 0.2); }
  }
}

function airCon(t: Tile, u: number, v: number): void {
  t.shade(u - 0.02, v - 1.1, u + 0.8, v, 0.62, true);
  t.rect(u, v, u + 0.8, v + 0.46, [168, 170, 166], 0, 0.2);
  t.dim(u, v, u + 0.8, v + 0.46, 0);
  t.rect(u, v + 0.43, u + 0.8, v + 0.46, [206, 208, 204], 0);
  for (let x = u + 0.08; x < u + 0.45; x += 0.07) t.rect(x, v + 0.07, x + 0.025, v + 0.37, [66, 70, 76], 0);
  t.disc(u + 0.62, v + 0.22, 0.13, 0.13, [56, 60, 68], 0);
}

function laundry(t: Tile, u: number, v: number, w: number): void {
  const r = t.rnd;
  t.line(u, v, u + w, v, 0.03, [180, 176, 160], 0);
  for (let x = u + 0.06; x < u + w - 0.25;) {
    const cw = 0.18 + r() * 0.3; const ch = 0.3 + r() * 0.45;
    const c = CLOTH[Math.floor(r() * CLOTH.length)]!;
    t.rect(x, v - ch, Math.min(x + cw, u + w), v, c, 0, 0.2);
    t.dim(x, v - ch, Math.min(x + cw, u + w), v, 0.25);
    x += cw + 0.04 + r() * 0.12;
  }
}

function paintTenement(t: Tile, variant: 0 | 1): void {
  const r = t.rnd;
  t.mottle(variant ? 176 : 162, 46, 1, variant ? 0 : 3);
  const [cw, fh] = TENEMENT_CELL;
  if (variant === 1) {
    // small mosaic tiles of the old blocks
    for (let v = 0; v < t.h; v += 0.2) t.shade(0, v, t.w, v + 0.025, 0.82);
    for (let u = 0; u < t.w; u += 0.2) t.shade(u, 0, u + 0.025, t.h, 0.86);
  }
  t.streaks(110, 4.5, 0.55, 0.16);
  for (let row = 0; row < 8; row++) {
    const v = row * fh;
    const balconyRow = variant === 1 && row % 2 === 0;
    for (let col = 0; col < 8; col++) {
      const u = col * cw;
      if (variant === 0) {
        windowAt(t, u + 0.42, v + 0.98, 1.56, 1.62, 0.36, 0.4);
        if (r() < 0.46) airCon(t, u + 0.35 + r() * 0.8, v + 0.4);
        if (r() < 0.13) laundry(t, u + 0.25, v + 0.92, 1.8);
        else if (r() < 0.2) { const c = CLOTH[Math.floor(r() * CLOTH.length)]!; t.rect(u + 0.36, v + 2.62, u + 2.04, v + 2.86, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7], 0, 0.3); }
      } else {
        windowAt(t, u + 0.24, v + 1.02, 0.82, 1.5, 0.4, 0.25);
        windowAt(t, u + 1.36, v + 1.02, 0.82, 1.5, 0.34, 0.25);
        if (r() < 0.3) airCon(t, u + 0.8, v + 0.42);
      }
    }
    // the floor slab: a lit upper edge over a hard shadow
    t.rect(0, v + 0.06, t.w, v + 0.3, [196, 196, 192], 0.75, 0.16);
    t.rect(0, v + 0.3, t.w, v + 0.34, [226, 226, 220], 0.75);
    t.shade(0, v - 0.2, t.w, v + 0.06, 0.4, true);
    if (balconyRow) {
      t.rect(0, v + 1.18, t.w, v + 1.26, [164, 160, 152], 0.2); t.dim(0, v + 1.18, t.w, v + 1.26, 0.1);
      for (let u = 0; u < t.w; u += 0.19) { t.rect(u, v + 0.34, u + 0.035, v + 1.2, [120, 118, 114], 0.2); t.dim(u, v + 0.34, u + 0.035, v + 1.2, 0.1); }
      for (let k = 0; k < 5; k++) if (r() < 0.7) laundry(t, r() * t.w, v + 1.12, 1.4 + r());
    }
  }
  // drain pipes and conduit runs between the bays
  for (const u of variant ? [4.8, 14.4] : [2.32, 11.9, 16.7]) {
    t.shade(u + 0.18, 0, u + 0.42, t.h, 0.6);
    t.rect(u, 0, u + 0.17, t.h, [96, 90, 84], 0.2, 0.3); t.rect(u + 0.03, 0, u + 0.07, t.h, [150, 142, 130], 0.2); t.dim(u, 0, u + 0.17, t.h, 0.05);
    for (let v = 0.5; v < t.h; v += 1.6) t.rect(u - 0.05, v, u + 0.22, v + 0.09, [60, 56, 54], 0);
  }
  for (let i = 0; i < 12; i++) t.crack(r() * t.w, r() * t.h, 9, 0.22);
}

function paintCurtain(t: Tile): void {
  const r = t.rnd;
  t.rect(0, 0, t.w, t.h, [40, 56, 78], 0.55, 0.1);
  for (let floor = 0; floor < 4; floor++) {
    const v = floor * 4;
    const band = r() < 0.62;
    const c: RGB = r() < 0.7 ? [196, 222, 255] : [255, 214, 150];
    const a = Math.floor(r() * 8); const len = 2 + Math.floor(r() * 6);
    for (let col = 0; col < 8; col++) {
      const u = col * 1.6;
      // glass gradient: darker low, a cold sheen high
      for (let k = 0; k < 8; k++) t.rect(u, v + 0.95 + k * 0.38, u + 1.6, v + 0.95 + (k + 1) * 0.38, [30 + k * 5, 44 + k * 7, 66 + k * 9], 0.5, 0.08);
      if (band && (col - a + 8) % 8 < len) {
        const k = 0.24 + r() * 0.3;
        t.glow(u + 0.07, v + 1.0, u + 1.53, v + 3.9, c, k * 0.62, 0.3);
        t.glow(u + 0.25, v + 3.55, u + 1.35, v + 3.68, c, Math.min(1, k * 2.1));
        if (r() < 0.5) t.dim(u + r(), v + 1.0, u + r() + 0.45, v + 1.7 + r(), 0.25);
      }
      t.rect(u - 0.04, v, u + 0.04, v + 4, [120, 134, 150], 0.3); t.dim(u - 0.04, v, u + 0.04, v + 4, 0.1);
    }
    t.rect(0, v, t.w, v + 0.92, [74, 82, 94], 0.9, 0.14); t.dim(0, v, t.w, v + 0.92, 0);
    t.rect(0, v + 0.9, t.w, v + 0.98, [150, 162, 176], 0.4); t.dim(0, v + 0.9, t.w, v + 0.98, 0);
  }
  t.streaks(50, 5, 0.7, 0.2);
}

function paintTower(t: Tile): void {
  const r = t.rnd;
  t.mottle(150, 34, 1);
  for (let row = 0; row < 8; row++) {
    const v = row * 3;
    const warm = r();
    for (let col = 0; col < 8; col++) {
      const u = col * 2;
      t.rect(u + 0.34, v + 0.9, u + 1.66, v + 2.45, [24, 34, 50], 0, 0.2);
      if (r() < 0.4) {
        const c = r() < 0.72 ? (warm < 0.5 ? [255, 190, 110] as RGB : [255, 220, 164] as RGB) : lightColour(r());
        t.glow(u + 0.36, v + 0.92, u + 1.64, v + 2.43, c, 0.34 + r() * 0.5, 0.4);
        if (r() < 0.4) t.dim(u + 0.36, v + 0.92, u + 0.36 + r() * 0.8, v + 2.43, 0.35);
      }
      t.rect(u + 0.98, v + 0.9, u + 1.03, v + 2.45, [110, 112, 116], 0); t.dim(u + 0.98, v + 0.9, u + 1.03, v + 2.45, 0.1);
    }
    t.rect(0, v, t.w, v + 0.18, [182, 182, 180], 0.8, 0.1);
    t.shade(0, v - 0.22, t.w, v, 0.55, true);
  }
  for (const u of [0, 4, 8, 12]) { t.rect(u, 0, u + 0.3, t.h, [190, 190, 188], 0.85, 0.1); t.dim(u, 0, u + 0.3, t.h, 0); t.shade(u + 0.3, 0, u + 0.52, t.h, 0.62); }
  t.streaks(70, 6, 0.62, 0.3);
}

function paintShophouse(t: Tile): void {
  const r = t.rnd;
  t.mottle(186, 52, 1, 4);
  t.streaks(80, 2.6, 0.55, 0.12);
  for (let row = 0; row < 3; row++) {
    const v = row * 3.2;
    for (let bay = 0; bay < 4; bay++) {
      const u = bay * 3;
      const open = r() < 0.55;
      t.rect(u + 0.52, v + 0.72, u + 2.48, v + 2.74, [96, 74, 52], 0.15, 0.2);
      if (open) {
        const c: RGB = r() < 0.75 ? [255, 178, 96] : lightColour(r());
        t.rect(u + 0.78, v + 0.86, u + 2.22, v + 2.6, [c[0] * 0.5, c[1] * 0.5, c[2] * 0.45], 0);
        t.glow(u + 0.78, v + 0.86, u + 2.22, v + 2.6, c, 0.55 + r() * 0.35, 0.4);
        if (r() < 0.55) t.dim(u + 0.9 + r() * 0.8, v + 0.86, u + 1.4 + r() * 0.8, v + 1.4 + r() * 0.8, 0.18);
        t.rect(u + 1.47, v + 0.86, u + 1.53, v + 2.6, [80, 60, 44], 0); t.dim(u + 1.47, v + 0.86, u + 1.53, v + 2.6, 0.1);
        // the opened leaves
        for (const x of [u + 0.54, u + 2.24]) for (let y = v + 0.86; y < v + 2.6; y += 0.13) t.rect(x, y, x + 0.22, y + 0.08, [140, 108, 74], 0.2);
      } else {
        for (let y = v + 0.84; y < v + 2.62; y += 0.12) t.rect(u + 0.62, y, u + 2.38, y + 0.08, [150, 118, 84], 0.35, 0.2);
        t.rect(u + 1.47, v + 0.84, u + 1.53, v + 2.62, [52, 40, 30], 0);
        if (r() < 0.5) for (let y = v + 0.96; y < v + 2.5; y += 0.36) t.glow(u + 1.0, y, u + 1.42, y + 0.03, [255, 170, 80], 0.5);
      }
      if (r() < 0.3) airCon(t, u + 1.6 * r() + 0.5, v + 0.22);
      if (row === 1) {
        t.rect(u + 0.3, v + 1.34, u + 2.7, v + 1.42, [54, 60, 64], 0); t.dim(u + 0.3, v + 1.34, u + 2.7, v + 1.42, 0.1);
        for (let x = u + 0.3; x <= u + 2.7; x += 0.17) { t.rect(x, v + 0.5, x + 0.032, v + 1.36, [60, 66, 70], 0); t.dim(x, v + 0.5, x + 0.032, v + 1.36, 0.15); }
      }
      if (r() < 0.35) for (let k = 0; k < 7; k++) { t.disc(u + 0.6 + r() * 1.8, v + 0.72 + r() * 0.2, 0.1 + r() * 0.1, 0.1 + r() * 0.1, [56, 104 + r() * 50, 60], 0); }
    }
    t.rect(0, v, t.w, v + 0.3, [214, 208, 196], 0.55, 0.15);
    t.shade(0, v - 0.18, t.w, v, 0.45, true);
  }
  for (const u of [0, 3, 6, 9]) { t.rect(u, 0, u + 0.22, t.h, [210, 204, 192], 0.7, 0.12); t.dim(u, 0, u + 0.22, t.h, 0); t.shade(u + 0.22, 0, u + 0.34, t.h, 0.6); }
}

const GLYPH_LIGHT: RGB = [255, 255, 255];

type Stroke = (x0: number, y0: number, x1: number, y1: number) => void;
type Box = readonly [number, number, number, number];

/** The strokes of the invented script, each filling a box of the unit square. None is a character or radical of any real script. */
const BODIES: ReadonlyArray<(ln: Stroke, b: Box, r: () => number) => void> = [
  // a stack of bars on a spine with end ticks
  (ln, [a, b, c, d], r) => { const m = a + (c - a) * (0.35 + r() * 0.3); const n = 3; for (let i = 0; i < n; i++) { const y = b + ((d - b) * i) / (n - 1); const k = r() * 0.12; ln(a + k, y, c - r() * 0.12, y); if (r() < 0.4) ln(a + k, y, a + k, y + (d - b) * 0.2 * (i ? -1 : 1)); } ln(m, b, m, d); },
  // a framed cell with a slanted bar through it
  (ln, [a, b, c, d], r) => { ln(a, b, c, b); ln(a, d, c, d); ln(a, b, a, d); ln(c, b, c, d - (d - b) * 0.3); const y = b + (d - b) * (0.3 + r() * 0.3); ln(a, y, c, y + (d - b) * 0.2); if (r() < 0.6) ln((a + c) / 2, y + (d - b) * 0.1, (a + c) / 2, d); },
  // two small cells joined under one beam
  (ln, [a, b, c, d], r) => { const w = (c - a) * 0.4; const h = (d - b) * (0.45 + r() * 0.15); for (const x of [a, c - w]) { ln(x, b, x + w, b); ln(x, b, x, b + h); ln(x + w, b, x + w, b + h); ln(x, b + h, x + w, b + h); } ln(a, d - (d - b) * 0.16, c, d - (d - b) * 0.16); ln((a + c) / 2, b + h, (a + c) / 2, d); },
  // a mast with two bent arms
  (ln, [a, b, c, d], r) => { const m = (a + c) / 2; const h = d - b; ln(m, b, m, d); ln(m, b + h * 0.72, a, b + h * 0.4); ln(a, b + h * 0.4, a, b + h * 0.12); ln(m, b + h * 0.55, c, b + h * (0.6 + r() * 0.3)); ln(c, b + h * 0.3, m + (c - m) * 0.35, b); if (r() < 0.5) ln(a, d - h * 0.08, c, d - h * 0.08); },
  // a stepped hook
  (ln, [a, b, c, d], r) => { const w = c - a; const h = d - b; ln(a, d, c - w * 0.2, d); ln(c - w * 0.2, d, c - w * 0.2, b + h * 0.58); ln(c - w * 0.2, b + h * 0.58, a + w * 0.2, b + h * 0.58); ln(a + w * 0.2, b + h * 0.58, a + w * 0.2, b + h * 0.12); ln(a + w * 0.2, b + h * 0.12, c, b + h * 0.12); ln(c, b + h * 0.12, c, b + h * 0.32); if (r() < 0.6) ln(a, b + h * 0.34, a + w * 0.52, b + h * 0.34); },
  // an overshot lattice with a tick in one cell
  (ln, [a, b, c, d], r) => { const w = c - a; const h = d - b; for (const x of [0.3, 0.72]) ln(a + w * x, b, a + w * x + (r() - 0.5) * w * 0.2, d); for (const y of [0.32, 0.7]) ln(a, b + h * y, c, b + h * y); ln(a + w * 0.42, b + h * 0.46, a + w * 0.6, b + h * 0.58); },
  // a comb with uneven teeth over a base
  (ln, [a, b, c, d], r) => { const w = c - a; ln(a, d, c, d); for (let i = 0; i < 4; i++) { const x = a + (w * i) / 3; ln(x, d, x, b + (d - b) * (0.22 + r() * 0.42)); } ln(a + w * 0.12, b, c - w * 0.12, b); },
  // nested corners
  (ln, [a, b, c, d]) => { const w = c - a; const h = d - b; ln(a, b, a, d); ln(a, d, c, d); ln(c, d, c, b); ln(c, b, a + w * 0.34, b); ln(a + w * 0.34, b, a + w * 0.34, b + h * 0.66); ln(a + w * 0.34, b + h * 0.66, a + w * 0.7, b + h * 0.66); ln(a + w * 0.7, b + h * 0.66, a + w * 0.7, b + h * 0.34); },
  // a bar over a fan of slants
  (ln, [a, b, c, d], r) => { const w = c - a; const h = d - b; ln(a, d, c, d); ln(a + w * 0.18, d - h * 0.34, c - w * 0.18, d - h * 0.34); ln((a + c) / 2, d, (a + c) / 2, d - h * 0.34); for (let i = 0; i < 3; i++) { const x = a + w * (0.18 + i * 0.32); ln(x, d - h * 0.54, x + (i - 1) * w * 0.14 + (r() - 0.5) * w * 0.08, b); } },
];
const CROWNS: ReadonlyArray<(ln: Stroke, b: Box) => void> = [
  (ln, [a, b, c, d]) => { ln(a, b, c, b); ln(a, b, a, b + (d - b) * 0.45); ln(c, b, c, b + (d - b) * 0.45); ln((a + c) / 2, b + (d - b) * 0.35, (a + c) / 2 + (c - a) * 0.12, d); },
  (ln, [a, b, c, d]) => { for (const k of [0.25, 0.75]) { const x = a + (c - a) * k; ln(x - (c - a) * 0.2, (b + d) / 2, x + (c - a) * 0.2, (b + d) / 2); ln(x, b, x + (c - a) * 0.06, d); } },
  (ln, [a, b, c, d]) => { ln(a, d, c, d); ln(a + (c - a) * 0.2, b, c - (c - a) * 0.2, b); ln(a + (c - a) * 0.34, b, a + (c - a) * 0.2, d); ln(c - (c - a) * 0.34, b, c - (c - a) * 0.2, d); },
  (ln, [a, b, c, d]) => { ln(a, b, c, b + (d - b) * 0.3); ln((a + c) / 2, b + (d - b) * 0.15, (a + c) / 2, d); ln(a + (c - a) * 0.1, d, c - (c - a) * 0.1, d); },
];
const SIDES_GLYPH: ReadonlyArray<(ln: Stroke, b: Box) => void> = [
  (ln, [a, b, c, d]) => { for (let i = 0; i < 3; i++) { const y = b + (d - b) * (0.12 + i * 0.34); ln(a, y + (d - b) * 0.14, c, y); } },
  (ln, [a, b, c, d]) => { const m = (a + c) / 2; ln(m, b, m, d); ln(a, d - (d - b) * 0.2, c, d - (d - b) * 0.34); ln(a, b + (d - b) * 0.36, c, b + (d - b) * 0.5); },
  (ln, [a, b, c, d]) => { const h = d - b; for (const y of [b, b + h * 0.58]) { ln(a, y, c, y); ln(a, y, a, y + h * 0.36); ln(c, y, c, y + h * 0.36); ln(a, y + h * 0.36, c, y + h * 0.36); } },
  (ln, [a, b, c, d]) => { ln(c, b, c, d); ln(a, d, c, d); ln(a, d, a, b + (d - b) * 0.62); ln(a, b + (d - b) * 0.36, c, b + (d - b) * 0.36); ln(a, b + (d - b) * 0.1, a + (c - a) * 0.4, b + (d - b) * 0.36); },
];

/** A character of the invented script inside the box (u, v, s): reads as signage, spells nothing. */
function glyph(t: Tile, u: number, v: number, s: number, wd: number, c: RGB, light: RGB, halo: number): void {
  const r = t.rnd;
  const m = s * 0.13;
  const X = (a: number): number => u + m + a * (s - 2 * m);
  const Y = (a: number): number => v + m + a * (s - 2 * m);
  const ln: Stroke = (a, b, d, e) => t.line(X(a), Y(b), X(d), Y(e), wd, c, 0, light, halo);
  const pick = <T>(list: ReadonlyArray<T>): T => list[Math.floor(r() * list.length) % list.length]!;
  const layout = Math.floor(r() * 4);
  if (layout === 0) { pick(CROWNS)(ln, [0.04, 0.7, 0.96, 1]); pick(BODIES)(ln, [0.08, 0, 0.92, 0.54], r); } else if (layout === 1) {
    pick(SIDES_GLYPH)(ln, [0, 0.04, 0.24, 0.96]); pick(BODIES)(ln, [0.44, 0.02, 1, 0.98], r);
  } else if (layout === 2) { pick(BODIES)(ln, [0.04, 0.02, 0.96, 0.98], r); if (r() < 0.5) ln(0.02, 0.9, 0.16, 1); } else {
    ln(0, 0, 0, 1); ln(0, 1, 1, 1); ln(1, 1, 1, 0); if (r() < 0.4) ln(0, 0, 1, 0);
    pick(BODIES)(ln, [0.22, 0.14, 0.78, 0.76], r);
  }
}

/** A lit pictogram, a pair of numerals or a house mark in the one-metre cell at (u, v). */
function pictogram(t: Tile, u: number, v: number, kind: number, c: RGB, light: RGB): void {
  const wd = 0.064; const halo = 0.075;
  const ln: Stroke = (a, b, d, e) => t.line(u + a, v + b, u + d, v + e, wd, c, 0, light, halo);
  const path = (...p: number[]): void => { for (let i = 0; i + 3 < p.length; i += 2) ln(p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!); };
  const arc = (x: number, y: number, rx: number, ry: number, a0: number, a1: number): void => {
    const n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.42));
    for (let i = 0; i < n; i++) { const p = a0 + ((a1 - a0) * i) / n; const q = a0 + ((a1 - a0) * (i + 1)) / n; ln(x + Math.cos(p) * rx, y + Math.sin(p) * ry, x + Math.cos(q) * rx, y + Math.sin(q) * ry); }
  };
  const steam = (x: number): void => path(x, 0.6, x - 0.06, 0.68, x + 0.06, 0.78, x, 0.87);
  const PI = Math.PI;
  switch (kind) {
    case 0: arc(0.5, 0.52, 0.34, 0.32, PI, PI * 2); ln(0.12, 0.52, 0.88, 0.52); ln(0.38, 0.14, 0.62, 0.14); steam(0.34); steam(0.5); steam(0.66); break; // a bowl of noodles
    case 1: path(0.24, 0.52, 0.28, 0.2, 0.62, 0.2, 0.66, 0.52, 0.24, 0.52); arc(0.69, 0.38, 0.12, 0.1, -PI / 2, PI / 2); ln(0.16, 0.12, 0.76, 0.12); steam(0.38); steam(0.54); break; // a cup
    case 2: arc(0.44, 0.38, 0.32, 0.32, PI * 0.28, PI * 0.72); arc(0.44, 0.62, 0.32, 0.32, PI * 1.28, PI * 1.72); path(0.66, 0.5, 0.86, 0.68, 0.86, 0.32, 0.66, 0.5); t.disc(u + 0.3, v + 0.53, 0.045, 0.045, c, 0, light); ln(0.45, 0.4, 0.45, 0.6); break; // a fish
    case 3: { const p: number[] = []; for (let i = 0; i <= 5; i++) { const a = PI / 2 + (i * 4 * PI) / 5; p.push(0.5 + Math.cos(a) * 0.36, 0.48 + Math.sin(a) * 0.36); } path(...p); break; } // a star
    case 4: arc(0.5, 0.52, 0.34, 0.34, PI * 0.35, PI * 1.65); arc(0.66, 0.52, 0.24, 0.27, PI * 0.5, PI * 1.5); t.disc(u + 0.74, v + 0.7, 0.05, 0.05, c, 0, light); break; // a crescent
    case 5: path(0.6, 0.9, 0.28, 0.46, 0.5, 0.48, 0.36, 0.1, 0.74, 0.58, 0.52, 0.57, 0.6, 0.9); break; // a bolt
    case 6: arc(0.5, 0.5, 0.37, 0.34, 0, PI); for (const x of [0.255, 0.5, 0.745]) arc(x, 0.5, 0.122, 0.07, 0, PI); ln(0.5, 0.5, 0.5, 0.18); arc(0.58, 0.18, 0.08, 0.08, PI, PI * 2); ln(0.5, 0.84, 0.5, 0.92); break; // an umbrella
    case 7: arc(0.5, 0.44, 0.29, 0.25, 0, PI * 2); path(0.24, 0.55, 0.22, 0.86, 0.42, 0.68); path(0.76, 0.55, 0.78, 0.86, 0.58, 0.68); for (const x of [0.38, 0.62]) t.disc(u + x, v + 0.48, 0.04, 0.05, c, 0, light); for (const d of [-1, 1]) { ln(0.5 + d * 0.12, 0.34, 0.5 + d * 0.42, 0.4); ln(0.5 + d * 0.12, 0.31, 0.5 + d * 0.42, 0.24); } break; // a cat
    case 8: arc(0.5, 0.3, 0.38, 0.36, 0, PI); ln(0.12, 0.3, 0.88, 0.3); ln(0.2, 0.2, 0.8, 0.2); for (const x of [-0.2, 0, 0.2]) ln(0.5, 0.65, 0.5 + x, 0.45); break; // a steamed bun
    case 9: for (const y of [0.28, 0.5, 0.72]) path(0.12, y, 0.28, y + 0.1, 0.44, y, 0.6, y + 0.1, 0.76, y, 0.88, y + 0.07); break; // water
    case 10: arc(0.34, 0.68, 0.18, 0.18, 0, PI * 2); path(0.46, 0.55, 0.8, 0.18, 0.9, 0.28); ln(0.66, 0.34, 0.76, 0.44); break; // a key
    case 11: arc(0.5, 0.36, 0.14, 0.34, PI * 0.18, PI * 0.82); path(0.5, 0.2, 0.2, 0.42, 0.24, 0.62, 0.44, 0.5); path(0.5, 0.2, 0.8, 0.42, 0.76, 0.62, 0.56, 0.5); arc(0.5, 0.2, 0.34, 0.1, PI, PI * 2); break; // a lotus
    case 12: path(0.2, 0.74, 0.5, 0.52, 0.8, 0.74); path(0.2, 0.52, 0.5, 0.3, 0.8, 0.52); path(0.2, 0.3, 0.5, 0.08, 0.8, 0.3); break; // chevrons
    case 13: arc(0.5, 0.5, 0.37, 0.37, 0, PI * 2); path(0.5, 0.74, 0.29, 0.36, 0.71, 0.36, 0.5, 0.74); t.disc(u + 0.5, v + 0.49, 0.06, 0.06, c, 0, light); break; // a house mark: triangle in a ring
    case 14: path(0.5, 0.9, 0.88, 0.5, 0.5, 0.1, 0.12, 0.5, 0.5, 0.9); path(0.5, 0.68, 0.68, 0.5, 0.5, 0.32, 0.32, 0.5, 0.5, 0.68); break; // a house mark: nested diamonds
    default: {
      // two numerals
      const DIGITS: ReadonlyArray<readonly number[]> = [
        [0, 0, 0, 1, 1, 1, 1, 0, 0, 0], [0.2, 0.75, 0.6, 1, 0.6, 0], [0, 0.8, 0.3, 1, 1, 0.85, 0, 0, 1, 0], [0, 1, 1, 1, 0.4, 0.58, 1, 0.38, 0.8, 0, 0, 0.1],
        [0.75, 0, 0.75, 1, 0, 0.32, 1, 0.32], [1, 1, 0.1, 1, 0, 0.55, 0.8, 0.6, 1, 0.3, 0.7, 0, 0, 0.05], [0.85, 1, 0.2, 0.7, 0, 0.25, 0.3, 0, 0.9, 0.05, 1, 0.38, 0.6, 0.55, 0.06, 0.4],
        [0, 1, 1, 1, 0.3, 0], [0.5, 0.52, 0.12, 0.72, 0.3, 1, 0.7, 1, 0.88, 0.72, 0.5, 0.52, 0, 0.28, 0.2, 0, 0.8, 0, 1, 0.28, 0.5, 0.52],
      ];
      const first = (kind * 7) % 9; const second = (kind * 5 + 3) % 9;
      for (const [d, x] of [[first, 0.12], [second, 0.57]] as const) { const p = DIGITS[d]!; path(...p.map((q, i) => (i % 2 ? 0.2 + q * 0.6 : x + q * 0.31))); }
    }
  }
}

/** One layer of sign cells, 4 x 4: characters of the invented script, with pictograms and numerals among them (`marks`: cell -> kind). */
function paintSigns(t: Tile, marks: Readonly<Record<number, number>>): void {
  t.rect(0, 0, 4, 4, [20, 22, 30], 0, 0.2);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const mark = marks[j * 4 + i];
    if (mark === undefined) glyph(t, i, j, 1, 0.06, [235, 235, 240], GLYPH_LIGHT, 0.075);
    else pictogram(t, i, j, mark, [235, 235, 240], GLYPH_LIGHT);
  }
}

function paintShopfront(t: Tile): void {
  const r = t.rnd;
  t.mottle(150, 36, 1, 4);
  const signCols: readonly RGB[] = [[255, 70, 150], [60, 230, 255], [255, 180, 60], [90, 255, 150], [255, 90, 60]];
  for (let shop = 0; shop < 4; shop++) {
    const u = shop * 4;
    const shut = r() < 0.2;
    if (!shut) {
      const c: RGB = r() < 0.7 ? [255, 186, 106] : r() < 0.5 ? [180, 232, 255] : [255, 140, 120];
      t.rect(u + 0.3, 0.2, u + 3.7, 2.55, [c[0] * 0.32, c[1] * 0.3, c[2] * 0.28], 0);
      for (let k = 0; k < 8; k++) t.glow(u + 0.3, 0.2 + k * 0.294, u + 3.7, 0.2 + (k + 1) * 0.294, c, 0.16 + k * 0.045, 0.35);
      // shelves of goods
      for (const y of [1.15, 1.68]) {
        t.rect(u + 0.4, y, u + 3.6, y + 0.07, [92, 62, 40], 0); t.dim(u + 0.4, y, u + 3.6, y + 0.07, 0.1);
        for (let x = u + 0.45; x < u + 3.45;) { const w = 0.1 + r() * 0.22; const h = 0.14 + r() * 0.3; const g = CLOTH[Math.floor(r() * CLOTH.length)]!; t.rect(x, y + 0.07, x + w, y + 0.07 + h, g, 0); t.dim(x, y + 0.07, x + w, y + 0.07 + h, 0.3); x += w + 0.04; }
      }
      // counter, a keeper, hanging things
      t.rect(u + 0.3, 0.2, u + 3.7, 0.95, [84, 58, 40], 0.1, 0.25); t.dim(u + 0.3, 0.2, u + 3.7, 0.95, 0.12);
      t.rect(u + 0.3, 0.95, u + 3.7, 1.02, [196, 170, 130], 0);
      const kx = u + 0.8 + r() * 2.2; t.disc(kx, 1.42, 0.17, 0.19, [30, 26, 28], 0, [20, 14, 10]); t.rect(kx - 0.26, 1.02, kx + 0.26, 1.26, [34, 30, 34], 0); t.dim(kx - 0.26, 1.02, kx + 0.26, 1.26, 0.1);
      for (let x = u + 0.55; x < u + 3.5; x += 0.38 + r() * 0.2) {
        if (r() < 0.5) {
          // a paper lantern: cord, round body with a brighter heart, ribs, dark caps and a tassel
          t.line(x, 2.55, x, 2.34, 0.02, [60, 40, 30], 0); t.disc(x, 2.2, 0.13, 0.15, [220, 60, 40], 0, [236, 70, 34]); t.disc(x, 2.2, 0.06, 0.1, [255, 130, 70], 0, [255, 134, 66]);
          for (const dy of [-0.07, 0, 0.07]) { t.shade(x - 0.1, 2.2 + dy, x + 0.1, 2.214 + dy, 0.62); t.dim(x - 0.1, 2.2 + dy, x + 0.1, 2.214 + dy, 0.55); }
          for (const y of [2.04, 2.335]) { t.rect(x - 0.065, y, x + 0.065, y + 0.035, [40, 26, 22], 0); t.dim(x - 0.065, y, x + 0.065, y + 0.035, 0.08); }
          t.line(x, 2.04, x, 1.92, 0.025, [196, 150, 60], 0);
        } else if (r() < 0.5) { t.line(x, 2.55, x, 2.36, 0.02, [60, 40, 30], 0); t.disc(x, 2.14, 0.09, 0.24, [150, 82, 40], 0, [90, 40, 14]); }
      }
      for (const x of [u + 1.42, u + 2.55]) { t.rect(x, 0.95, x + 0.06, 2.55, [64, 48, 38], 0); t.dim(x, 0.95, x + 0.06, 2.55, 0.1); }
    } else {
      for (let y = 0.2; y < 2.55; y += 0.11) { t.rect(u + 0.3, y, u + 3.7, y + 0.075, [128, 134, 140], 0.6, 0.2); t.rect(u + 0.3, y + 0.075, u + 3.7, y + 0.11, [60, 66, 74], 0.6); }
      t.streaks(6, 1.2, 0.6, 0.2);
    }
    // awning lip
    const stripe: RGB = CLOTH[Math.floor(r() * 5)]!;
    for (let x = u + 0.2, k = 0; x < u + 3.8; x += 0.3, k++) { const c: RGB = k % 2 ? stripe : [220, 214, 196]; t.rect(x, 2.62, Math.min(x + 0.3, u + 3.8), 2.95, c, 0, 0.2); t.disc(x + 0.15, 2.63, 0.15, 0.07, c, 0); }
    t.shade(u + 0.3, 2.2, u + 3.7, 2.56, 0.55, true);
    // the sign board with its glyphs
    t.rect(u + 0.22, 3.02, u + 3.78, 3.82, [24, 24, 32], 0, 0.15);
    const sc = signCols[Math.floor(r() * signCols.length)]!;
    t.line(u + 0.26, 3.06, u + 3.74, 3.06, 0.03, sc, 0, sc, 0.05); t.line(u + 0.26, 3.78, u + 3.74, 3.78, 0.03, sc, 0, sc, 0.05);
    const n = 3 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) glyph(t, u + 0.4 + i * (3.1 / n), 3.1, 0.64, 0.045, sc, sc, 0.05);
    // jambs
    t.rect(u, 0, u + 0.3, 4, [172, 164, 150], 0.8, 0.2); t.dim(u, 0, u + 0.3, 4, 0); t.rect(u + 3.7, 0, u + 4, 4, [172, 164, 150], 0.8, 0.2); t.dim(u + 3.7, 0, u + 4, 4, 0);
  }
  t.rect(0, 0, 16, 0.2, [92, 90, 86], 0.7, 0.3); t.dim(0, 0, 16, 0.2, 0);
  t.rect(0, 3.86, 16, 4, [196, 190, 178], 0.8); t.dim(0, 3.86, 16, 4, 0);
}

function corrugate(t: Tile, period: number, amp: number): void {
  const n = t.n;
  for (let x = 0; x < n; x++) {
    const u = ((x + 0.5) / n) * t.w;
    const p = (u / period) % 1;
    // trapezoid profile: lit flank, face, shadow flank, groove
    const f = p < 0.16 ? 1 + amp * 0.75 : p < 0.5 ? 1 : p < 0.66 ? 1 - amp : 1 - amp * 0.45;
    for (let y = 0; y < n; y++) { const k = (y * n + x) * 4; t.alb[k] = t.alb[k]! * f; t.alb[k + 1] = t.alb[k + 1]! * f; t.alb[k + 2] = t.alb[k + 2]! * f; }
  }
}

function rustPatches(t: Tile, count: number, size: number): void {
  const r = t.rnd;
  for (let i = 0; i < count; i++) {
    const u = r() * t.w; const v = r() * t.h;
    for (let k = 0; k < 14; k++) t.disc(u + (r() - 0.5) * size, v + (r() - 0.5) * size * 0.5, size * (0.04 + r() * 0.12), size * (0.03 + r() * 0.08), [118 + r() * 40, 68 + r() * 20, 40], 0.15);
    t.shade(u - size * 0.1, v - size * 2, u + size * 0.1, v, 0.72, true);
  }
}

function paintContainer(t: Tile): void {
  const r = t.rnd;
  t.mottle(196, 34, 1);
  corrugate(t, 0.28, 0.34);
  rustPatches(t, 7, 0.55);
  t.streaks(26, 1.4, 0.62, 0.1);
  // stencil panel: a block of marks (no words)
  const u0 = 1.0 + r() * 1.5;
  t.rect(u0, 1.42, u0 + 3.3, 2.18, [196, 196, 196], 1);
  for (let i = 0; i < 6; i++) glyph(t, u0 + 0.12 + i * 0.52, 1.55, 0.5, 0.045, [236, 236, 230], [0, 0, 0], 0);
  for (let i = 0; i < 24; i++) t.rect(8.2 + i * 0.13, 1.86, 8.2 + i * 0.13 + 0.04 + r() * 0.05, 2.14, [226, 226, 220], 0);
  for (let i = 0; i < 12; i++) t.rect(8.6 + i * 0.17, 1.52, 8.6 + i * 0.17 + 0.1, 1.68, [226, 226, 220], 0);
  // rails, corner posts and castings
  for (const v of [0, 2.42]) { t.rect(0, v, 12.2, v + 0.18, [118, 118, 120], 1, 0.2); t.rect(0, v + 0.18, 12.2, v + 0.22, [56, 56, 60], 0.7); }
  for (const u of [0, 11.98]) t.rect(u, 0, u + 0.22, 2.6, [104, 104, 108], 1, 0.2);
  for (const u of [0.02, 11.9]) for (const v of [0.02, 2.4]) { t.rect(u, v, u + 0.28, v + 0.18, [58, 58, 62], 0.2); t.rect(u + 0.08, v + 0.05, u + 0.2, v + 0.13, [16, 16, 18], 0); }
}

function paintContainerEnd(t: Tile): void {
  t.mottle(192, 28, 1);
  corrugate(t, 0.2, 0.18);
  rustPatches(t, 3, 0.3);
  t.rect(0, 0, 2.44, 0.14, [96, 96, 100], 1); t.rect(0, 2.46, 2.44, 2.6, [96, 96, 100], 1);
  for (const u of [0, 1.19, 2.3]) t.rect(u, 0, u + 0.14, 2.6, [84, 84, 90], 1);
  for (const u of [0.34, 0.86, 1.58, 2.1]) {
    t.rect(u, 0.08, u + 0.05, 2.54, [176, 178, 180], 0.1); t.rect(u + 0.05, 0.08, u + 0.08, 2.54, [40, 42, 46], 0);
    for (const v of [0.18, 1.3, 2.38]) t.rect(u - 0.05, v, u + 0.13, v + 0.09, [120, 122, 126], 0.2);
    t.rect(u - 0.1, 1.02, u + 0.2, 1.09, [170, 150, 90], 0);
  }
  for (let i = 0; i < 6; i++) t.rect(1.45 + i * 0.12, 2.1, 1.45 + i * 0.12 + 0.07, 2.28, [230, 230, 224], 0);
}

function paintHull(t: Tile): void {
  const r = t.rnd;
  t.mottle(172, 40, 1);
  t.streaks(60, 3.2, 0.6, 0.22);
  for (let k = 0; k < 4; k++) {
    const v = k * 2;
    t.rect(0, v, 12, v + 0.05, [60, 60, 64], 0.9); t.rect(0, v + 0.05, 12, v + 0.1, [216, 216, 218], 0.9);
    for (let u = 0.1; u < 12; u += 0.24) { t.disc(u, v + 0.22, 0.032, 0.032, [226, 226, 228], 0.9); t.disc(u + 0.01, v + 0.19, 0.032, 0.032, [74, 74, 78], 0.9); }
    for (let u = (k % 2) * 2 + 0.4; u < 12; u += 4) {
      t.rect(u, v, u + 0.045, v + 2, [62, 62, 66], 0.9); t.rect(u + 0.045, v, u + 0.09, v + 2, [210, 210, 212], 0.9);
      for (let y = v + 0.3; y < v + 2; y += 0.26) t.disc(u - 0.1, y, 0.03, 0.03, [216, 216, 218], 0.9);
    }
  }
  rustPatches(t, 12, 0.8);
  for (let i = 0; i < 30; i++) { const u = r() * 12; const v = r() * 8; t.line(u, v, u + (r() - 0.5) * 1.8, v + (r() - 0.5) * 0.3, 0.015, [214, 214, 216], 0.7); }
}

function paintStationTile(t: Tile): void {
  const r = t.rnd;
  t.rect(0, 0, 6, 6, [188, 196, 196], 0.08);
  const S = 0.25;
  for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) {
    const shade = 0.86 + r() * 0.26;
    const gone = r() < 0.012;
    t.rect(i * S + 0.012, j * S + 0.012, (i + 1) * S - 0.012, (j + 1) * S - 0.012, gone ? [66, 62, 58] : [196 * shade, 206 * shade, 204 * shade], 0.08, 0.05);
  }
  for (let j = 0; j <= 24; j++) t.rect(0, j * S - 0.01, 6, j * S + 0.012, [104, 108, 106], 0);
  for (let i = 0; i < 24; i++) t.rect(i * S - 0.01, 0, i * S + 0.012, 6, [104, 108, 106], 0);
  // dado
  t.rect(0, 0, 6, 0.75, [74, 80, 86], 0.25, 0.25); t.rect(0, 0.75, 6, 0.84, [196, 170, 110], 0);
  // the line-colour mosaic band
  const m = 0.125;
  for (let j = 0; j < 7; j++) for (let i = 0; i < 48; i++) {
    const k = 0.62 + r() * 0.55;
    const white = (j === 3 && (i + 2) % 6 < 3) || r() < 0.05;
    t.rect(i * m + 0.008, 2.5 + j * m + 0.008, (i + 1) * m - 0.008, 2.5 + (j + 1) * m - 0.008, white ? [226, 230, 226] : [225 * k, 225 * k, 225 * k], white ? 0 : 1);
  }
  for (const v of [2.4, 3.4]) t.rect(0, v, 6, v + 0.09, [40, 44, 52], 0);
  for (const v of [4.9]) t.rect(0, v, 6, v + 0.12, [150, 150, 150], 1);
  t.streaks(34, 2.4, 0.55, 0.14);
  t.shade(0, 0.8, 6, 1.5, 0.7);
  for (let i = 0; i < 6; i++) t.crack(r() * 6, r() * 6, 7, 0.14);
}

function paintPlanks(t: Tile): void {
  const r = t.rnd;
  t.mottle(168, 46, 1, 6);
  for (let u = 0; u < 4;) {
    const w = 0.24 + r() * 0.18;
    const shade = 0.72 + r() * 0.5;
    t.shade(u, 0, Math.min(4, u + w), 4, shade);
    for (let k = 0; k < 7; k++) { const x = u + r() * w; const y = r() * 4; t.line(x, y, x + (r() - 0.5) * 0.05, y + 0.4 + r(), 0.01, [96, 84, 72], 0.8); }
    t.rect(u, 0, u + 0.022, 4, [30, 24, 20], 0.3);
    for (const v of [0.5, 2.5]) { t.disc(u + w * 0.3, v, 0.018, 0.018, [40, 40, 44], 0); t.disc(u + w * 0.72, v, 0.018, 0.018, [40, 40, 44], 0); }
    if (r() < 0.4) t.disc(u + w * 0.5, r() * 4, 0.05, 0.09, [70, 52, 40], 0.5);
    u += w;
  }
  t.streaks(18, 1.5, 0.7, 0.2);
}

function paintShutter(t: Tile): void {
  t.mottle(184, 28, 1);
  for (let v = 0; v < 4; v += 0.125) { t.shade(0, v, 4, v + 0.03, 0.45); t.shade(0, v + 0.03, 4, v + 0.062, 0.78); t.shade(0, v + 0.095, 4, v + 0.125, 1.2); }
  rustPatches(t, 5, 0.6);
  t.streaks(20, 1.6, 0.66, 0.12);
}

function paintRoof(t: Tile): void {
  const r = t.rnd;
  t.mottle(128, 52, 1);
  for (let u = 0; u < 12; u += 2) t.shade(u, 0, u + 0.07, 12, 0.7);
  for (let i = 0; i < 9; i++) {
    const u = r() * 12; const v = r() * 12; const s = 0.4 + r() * 1.3;
    for (let k = 0; k < 8; k++) t.disc(u + (r() - 0.5) * s, v + (r() - 0.5) * s, s * (0.2 + r() * 0.3), s * (0.15 + r() * 0.2), [40, 52, 74], 0.3);
  }
  for (let i = 0; i < 7; i++) {
    const u = r() * 11; const v = r() * 11; const w = 0.4 + r() * 0.8;
    t.shade(u + 0.15, v - 0.25, u + w + 0.15, v, 0.5);
    t.rect(u, v, u + w, v + w * 0.7, [168, 168, 166], 0.5, 0.2); t.rect(u + 0.06, v + 0.06, u + w - 0.06, v + 0.14, [60, 62, 66], 0);
  }
}

function paintHazard(t: Tile): void {
  const n = t.n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const yellow = Math.floor(((x + y) / n) * 4) % 2 === 0;
    const k = (y * n + x) * 4;
    const j = 1 + (t.noise(x, y, 32) - 0.5) * 0.3;
    t.alb[k] = (yellow ? 226 : 30) * j; t.alb[k + 1] = (yellow ? 176 : 30) * j; t.alb[k + 2] = (yellow ? 34 : 34) * j; t.alb[k + 3] = 0;
    t.emi[k] = yellow ? 30 : 0; t.emi[k + 1] = yellow ? 20 : 0;
  }
}

function paintAwning(t: Tile): void {
  t.mottle(206, 26, 1);
  for (let u = 0; u < 2; u += 0.5) t.rect(u, 0, u + 0.25, 2, [216, 206, 184], 0, 0.12);
  for (let u = 0; u < 2; u += 0.5) { t.shade(u, 0, u + 0.04, 2, 0.7); t.shade(u + 0.25, 0, u + 0.29, 2, 0.7); }
  t.streaks(14, 0.9, 0.6, 0.08);
}

function paintCarWindows(t: Tile): void {
  const r = t.rnd;
  t.mottle(190, 22, 1);
  for (let i = 0; i < 4; i++) {
    const u = i * 2;
    t.rect(u + 0.16, 0.5, u + 1.84, 1.66, [70, 74, 82], 0);
    t.rect(u + 0.24, 0.58, u + 1.76, 1.58, [44, 52, 62], 0);
    const lit = r() < 0.8;
    if (lit) {
      const c: RGB = r() < 0.6 ? [255, 214, 150] : [196, 236, 255];
      t.glow(u + 0.26, 0.6, u + 1.74, 1.56, c, 0.52 + r() * 0.25, 0.25);
      t.glow(u + 0.3, 1.47, u + 1.7, 1.53, c, 1);
      for (let k = 0; k < 3; k++) if (r() < 0.55) { const x = u + 0.45 + k * 0.45; t.dim(x - 0.15, 0.6, x + 0.15, 0.92, 0.14); t.dim(x - 0.09, 0.92, x + 0.09, 1.14, 0.14); }
    }
    t.rect(u + 0.98, 0.56, u + 1.03, 1.6, [60, 64, 72], 0); t.dim(u + 0.98, 0.56, u + 1.03, 1.6, 0.05);
  }
  t.rect(0, 0.28, 8, 0.4, [230, 232, 234], 0); t.rect(0, 1.78, 8, 1.84, [60, 64, 72], 0.4);
  t.streaks(12, 0.6, 0.7, 0.12);
}

function paintDeck(t: Tile): void {
  const r = t.rnd;
  t.mottle(104, 40, 1);
  for (let i = 0; i < 900; i++) t.disc(r() * 8, r() * 8, 0.015, 0.015, [150, 150, 152], 0.6);
  for (const v of [0.35, 7.5]) t.rect(0, v, 8, v + 0.15, [200, 200, 190], 0, 0.3);
  t.rect(0, 3.92, 3.2, 4.07, [220, 180, 70], 0, 0.3);
  for (let i = 0; i < 14; i++) t.crack(r() * 8, r() * 8, 10, 0.22);
  for (let i = 0; i < 6; i++) t.disc(r() * 8, r() * 8, 0.3 + r() * 0.6, 0.2 + r() * 0.35, [40, 48, 66], 0.35);
}

function paintPlain(t: Tile): void {
  const r = t.rnd;
  t.mottle(170, 50, 1);
  for (const u of [0, 4]) { t.rect(u, 0, u + 0.035, 8, [70, 72, 76], 0.85); t.rect(u + 0.035, 0, u + 0.07, 8, [204, 204, 204], 0.9); }
  for (const v of [0, 2.6667, 5.3333]) { t.rect(0, v, 8, v + 0.035, [70, 72, 76], 0.85); t.rect(0, v + 0.035, 8, v + 0.065, [200, 200, 200], 0.9); t.shade(0, v - 0.35, 8, v, 0.72, true); }
  for (const u of [0.5, 3.5, 4.5, 7.5]) for (const v of [0.4, 2.3, 3.1, 5, 5.8, 7.6]) t.disc(u, v, 0.045, 0.045, [88, 90, 94], 0.8);
  t.streaks(44, 3, 0.58, 0.2);
  for (let i = 0; i < 10; i++) t.crack(r() * 8, r() * 8, 12, 0.18);
  rustPatches(t, 3, 0.4);
}

function paintCorrugated(t: Tile): void {
  t.mottle(180, 46, 1);
  corrugate(t, 0.2, 0.4);
  rustPatches(t, 9, 0.8);
  t.streaks(30, 2, 0.6, 0.12);
  for (const v of [0, 2]) { t.rect(0, v, 4, v + 0.05, [70, 70, 74], 0.8); for (let u = 0.1; u < 4; u += 0.4) t.disc(u, v + 0.1, 0.025, 0.025, [210, 210, 212], 0.8); }
}

/** Overlapping dragon scales: u runs along the body from head to tail, so every scale's round end points to +u. */
function paintScales(t: Tile): void {
  t.mottle(120, 30, 1);
  const DU = 0.64; const DV = 0.64;
  // columns are painted from the tail end back to the head, so that each column laps over the one behind it
  for (let i = 5; i >= -1; i--) {
    for (let j = 0; j < 5; j++) {
      const u = i * DU; const v = j * DV + (i % 2 ? DV / 2 : 0);
      for (const [k, tone] of [[1, 92], [0.9, 150], [0.62, 188], [0.34, 222]] as const) t.disc(u + 0.12, v, 0.52 * k, 0.37 * k, [tone, tone, tone], 1);
      // the lit rim of the round end, and the keel down the middle of the scale
      for (let a = -1.25; a < 1.2; a += 0.25) {
        t.line(u + 0.12 + Math.cos(a) * 0.5, v + Math.sin(a) * 0.35, u + 0.12 + Math.cos(a + 0.25) * 0.5, v + Math.sin(a + 0.25) * 0.35, 0.05, [240, 240, 236], 1, [120, 120, 120], 0);
      }
      t.line(u - 0.05, v, u + 0.5, v, 0.03, [236, 236, 232], 1);
    }
  }
}

const PAINTERS: ReadonlyArray<(t: Tile) => void> = [
  paintPlain, (t) => paintTenement(t, 0), (t) => paintTenement(t, 1), paintCurtain, paintTower, paintShophouse, paintShopfront, (t) => paintSigns(t, { 2: 10, 6: 0, 13: 15 }),
  paintContainer, paintContainerEnd, paintHull, paintStationTile, paintPlanks, paintShutter, paintRoof, paintHazard, paintAwning,
  paintCarWindows, paintDeck, paintCorrugated, paintScales,
  (t) => paintSigns(t, { 0: 1, 3: 2, 5: 18, 7: 6, 9: 13, 10: 7, 14: 8 }), (t) => paintSigns(t, { 1: 11, 2: 22, 4: 3, 7: 14, 8: 5, 11: 31, 12: 4, 13: 9, 15: 12 }),
];

const cache = new Map<number, AtlasData>();

/** The pixels of both stacks at `size` x `size` per layer (made once per size). */
export function buildAtlas(size: 256 | 512): AtlasData {
  let a = cache.get(size);
  if (a) return a;
  const bytes = size * size * 4;
  const albedo = new Uint8Array(bytes * LAYER_COUNT);
  const emissive = new Uint8Array(bytes * LAYER_COUNT);
  for (let i = 3; i < emissive.length; i += 4) emissive[i] = 255;
  for (let layer = 0; layer < LAYER_COUNT; layer++) {
    const [w, h] = TILE[layer]!;
    PAINTERS[layer]!(new Tile(size, w, h, albedo, emissive, layer * bytes, 0x4b0 + layer * 977));
  }
  a = { size, albedo, emissive };
  cache.set(size, a);
  return a;
}
