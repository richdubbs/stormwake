/**
 * The icebreaker's hull, in the ship's own frame (local -Z is the bow, y over the water): a spoon stem that rides up onto the ice,
 * a curved sheer with a bulwarked forecastle, sides that flare above the waterline (so the ice cannot squeeze her, and so the
 * waterline stays on the layout's barge circles while the deck is wider), a counter stern with a rounded transom, and the
 * surface detail: ice belt step, rubbing strakes, groups of cabin ports, framed freeing ports, anchors in their hawses, the
 * towing notch with its fender blocks and tyres, draught marks, the name on the bows and the name and home port on the counter.
 *
 * The surface is a function (station fraction u from stem to stern, height h), so every fitting is placed ON the plating.
 */
import type { PaintHull, PortCluster } from './shipPaint';
import { COAT, type Coat } from './shipPaint';
import { GLOW, add, clamp, faceBasis, mul, norm, cross, smooth, sub, type Layer, type V, type Yard } from './shipYard';

type Table = ReadonlyArray<readonly [number, number]>;

function interp(t: Table, x: number): number {
  if (x <= t[0]![0]) return t[0]![1];
  for (let i = 1; i < t.length; i++) {
    const [x1, y1] = t[i]!;
    if (x <= x1) {
      const [x0, y0] = t[i - 1]!;
      return y0 + (y1 - y0) * ((x - x0) / (x1 - x0 || 1));
    }
  }
  return t[t.length - 1]![1];
}

/** Stem rake: height / freeboard -> distance aft of the foremost point, as a fraction of the length. */
const STEM: Table = [[-0.8, 0.215], [-0.4, 0.145], [-0.14, 0.098], [0, 0.074], [0.14, 0.053], [0.33, 0.035], [0.57, 0.021], [0.86, 0.012], [1.2, 0.0055]];
/** Counter stern: height / freeboard -> distance forward of the aftmost point, as a fraction of the length. */
const COUNTER: Table = [[-0.8, 0.095], [-0.5, 0.068], [-0.14, 0.05], [0, 0.038], [0.25, 0.022], [0.7, 0.01], [1, 0.0055], [1.2, 0.005]];

const STATIONS_FINE = [0, 0.004, 0.012, 0.025, 0.044, 0.068, 0.096, 0.13, 0.17, 0.215, 0.235, 0.255, 0.285, 0.33, 0.39, 0.47, 0.56, 0.65,
  0.72, 0.78, 0.83, 0.875, 0.915, 0.93, 0.95, 0.975, 0.99, 1];
const STATIONS_COARSE = [0, 0.012, 0.044, 0.096, 0.17, 0.235, 0.285, 0.39, 0.56, 0.72, 0.83, 0.93, 0.975, 1];

/** The groups of cabin ports of each row: first port as a fraction of the length, and how many. */
type Groups = ReadonlyArray<readonly [number, number]>;
const UPPER_BIG: Groups = [[-0.258, 3], [-0.176, 5], [-0.062, 2], [0.016, 6], [0.148, 4], [0.252, 3], [0.334, 5]];
const LOWER_BIG: Groups = [[-0.302, 2], [-0.222, 3], [-0.104, 4], [0.074, 2], [0.186, 5], [0.318, 3]];
const UPPER_SMALL: Groups = [[-0.25, 3], [-0.13, 4], [0.04, 3], [0.17, 4], [0.31, 3]];
const LOWER_SMALL: Groups = [[-0.3, 2], [-0.19, 2], [-0.03, 3], [0.23, 3]];

export class Hull {
  /** Half breadth of the deck amidships; the flare tops out here, inside half of `beam`. */
  readonly Bd: number;
  readonly beltTop: number;
  readonly bowRise: number;
  readonly sternRise: number;

  constructor(readonly L: number, readonly beam: number, readonly D: number, readonly draft: number) {
    this.Bd = (beam / 2) * 0.918;
    this.beltTop = D * 0.248;
    this.bowRise = D * 0.2;
    this.sternRise = Math.min(0.6, D * 0.07);
  }

  get big(): boolean {
    return this.D >= 8;
  }

  /** The numbers the paint shares with the geometry (the snow plan of the deck is added by the ship). */
  paint(tier: 0 | 1 | 2): Omit<PaintHull, 'banks' | 'ridges'> {
    const deckHalf: number[] = [];
    for (let i = 0; i < 25; i++) deckHalf.push(this.deckHalf((i / 24 - 0.5) * this.L));
    return {
      length: this.L, deck: this.D, bowRise: this.bowRise, sternRise: this.sternRise, beltTop: this.beltTop,
      freeing: this.freeing(), portholes: this.portholes(tier), hawse: this.hawse(), deckHalf,
    };
  }

  /** The two rows of cabin ports, in groups with blank plating between (fewer and wider apart on the lower presets). */
  portholes(tier: 0 | 1 | 2): PortCluster[] {
    const out: PortCluster[] = [];
    const rows: Array<[Groups, number, number]> = this.big
      ? [[UPPER_BIG, this.D * 0.158, 1.32], [LOWER_BIG, this.D * 0.385, 1.55]]
      : [[UPPER_SMALL, this.D * 0.17, 1.12], [LOWER_SMALL, this.D * 0.4, 1.35]];
    for (const [groups, drop, pitch] of rows) {
      for (const [at, n] of groups) {
        const count = tier === 2 ? n : Math.max(1, Math.round(n * (tier === 1 ? 0.6 : 0.4)));
        out.push({ drop, from: at * this.L, step: tier === 2 ? pitch : pitch * (tier === 1 ? 1.7 : 2.4), count });
      }
    }
    return out;
  }

  /** The stretch of ship z the name on the bows covers: nothing else is fitted there. */
  namePlate(): readonly [number, number] {
    return [(this.big ? -0.385 : -0.41) * this.L, -0.288 * this.L];
  }

  /** The middle of the name on the bows. The little ship carries hers further forward, clear of the lantern post on her quay. */
  nameAt(): number {
    return (this.big ? -0.335 : -0.363) * this.L;
  }

  /**
   * The row of freeing ports under the sheer strake, from the name aft: ship z of the first, their spacing and number. The
   * geometry cuts them here, and the paint hangs its rust under these and nowhere else.
   */
  freeing(): { first: number; step: number; count: number } {
    const step = 6.2;
    const w = this.big ? 1.34 : 0.9;
    const [from, to] = this.namePlate();
    let first = 1.3 + Math.ceil((-0.3 * this.L - 1.3) / step) * step;
    while (first > from - w && first < to + w) first += step;
    return { first, step, count: Math.ceil((0.455 * this.L - first) / step) };
  }

  /** Where the anchors hang: ship z and height of the hawses. */
  hawse(): { z: number; h: number } {
    const h = this.D * 0.69;
    return { z: this.zStem(h) + 5.4 * clamp(this.D / 10.5, 0.6, 1), h };
  }

  /** The deck edge height at ship z. */
  sheer(z: number): number {
    const zn = z / this.L;
    const a = clamp((-zn - 0.2) / 0.3, 0, 1);
    const b = clamp((zn - 0.3) / 0.2, 0, 1);
    return this.D + a * a * this.bowRise + b * b * this.sternRise;
  }

  /** The deck edge height at station u (0 stem .. 1 stern). */
  deckH(u: number): number {
    return this.sheer((u - 0.5) * this.L);
  }

  /** Height of the bulwark over the deck edge: tall round the forecastle and the stern, a toe plate elsewhere. */
  bulwark(z: number): number {
    const zn = z / this.L;
    const fore = 1 - smooth((zn + 0.272) / 0.04);
    const aft = smooth((zn - 0.43) / 0.035);
    return 0.28 + fore * 1.12 + aft * 0.55;
  }

  zStem(h: number): number {
    return -this.L / 2 + this.L * interp(STEM, h / this.D);
  }

  zAft(h: number): number {
    return this.L / 2 - this.L * interp(COUNTER, h / this.D);
  }

  /** Cross section amidships as a fraction of Bd. */
  private section(h: number, deck: number): number {
    const d = this.draft;
    const bt = this.beltTop;
    if (h <= bt) return interp([[-d, 0.1], [-d * 0.8, 0.55], [-d * 0.5, 0.725], [-d * 0.15, 0.77], [0, 0.783], [bt * 0.55, 0.806], [bt, 0.834]], h);
    if (h <= bt + 0.03) return 0.834 - 0.015 * ((h - bt) / 0.03); // the ledge at the top of the ice belt
    if (h <= deck) {
      const f = (h - bt - 0.03) / Math.max(0.1, deck - bt - 0.03);
      return 0.819 + 0.181 * (1 - (1 - f) ** 1.55);
    }
    return 1 + 0.006 * (h - deck);
  }

  /** Half breadth at station u, height h. */
  half(u: number, h: number): number {
    const k = clamp(h / this.D, 0, 1);
    const full = 0.37 - 0.12 * k; // the station where the full beam is reached: fine at the waterline, bluff at the deck
    const q = clamp(u / full, 0, 1);
    const bow = Math.pow(1 - (1 - q) * (1 - q), 0.64);
    let stern = 1;
    if (u > 0.78) {
      const s = (u - 0.78) / 0.22;
      const ks = h < 0 ? 0.88 : 0.8 - 0.2 * k;
      stern = Math.sqrt(Math.max(0, 1 - ks * s * s));
    }
    return this.section(h, this.deckH(u)) * this.Bd * bow * stern;
  }

  point(u: number, h: number, side: number, inset = 0): V {
    const zs = this.zStem(h);
    const z = zs + u * (this.zAft(h) - zs);
    const w = this.half(u, h);
    // an inset point near the stem moves aft as well as inboard, so the inner face of the bulwark follows the rounded bow
    return [side * Math.max(0, w - inset), h, z + (inset > 0 ? inset * Math.max(0, 1 - u / 0.04) : 0)];
  }

  uAt(z: number, h: number): number {
    const zs = this.zStem(h);
    return clamp((z - zs) / (this.zAft(h) - zs), 0, 1);
  }

  normalU(u: number, h: number, side: number): V {
    const e = 0.004;
    const du = sub(this.point(Math.min(1, u + e), h, 1), this.point(Math.max(0, u - e), h, 1));
    const dh = sub(this.point(u, h + 0.1, 1), this.point(u, h - 0.1, 1));
    const n = norm(cross(dh, du));
    if (u <= 0.001) return [0, n[1], -Math.hypot(n[0], n[2])];
    return [n[0] * side, n[1], n[2]];
  }

  /** A point on the plating at ship z and height h, `off` metres proud of it, and the outward normal there. */
  surf(z: number, h: number, side: number, off = 0): { p: V; n: V } {
    const u = this.uAt(z, h);
    const p = this.point(u, h, side);
    const n = this.normalU(Math.max(0.002, u), h, side);
    return { p: add(p, mul(n, off)), n };
  }

  /** Half breadth of the deck at ship z. */
  deckHalf(z: number): number {
    const h = this.sheer(z);
    return this.half(this.uAt(z, h), h);
  }

  /** The waterline from stem to stern on one side: ship x, z on the plating and the level outward normal. */
  waterline(side: number): Array<{ x: number; z: number; nx: number; nz: number }> {
    return [0, 0.012, 0.035, 0.065, 0.1, 0.15, 0.21, 0.29, 0.38, 0.52, 0.66, 0.78, 0.86, 0.93, 0.975, 1].map((u) => {
      const p = this.point(u, 0, side);
      const n = this.normalU(Math.max(0.002, u), 0.1, side);
      const l = Math.hypot(n[0], n[2]) || 1;
      return { x: p[0], z: p[2], nx: n[0] / l, nz: n[2] / l };
    });
  }

  // ── the counter ──

  /** The towing notch's mouth at height h as a fraction of the counter: a V, narrow at the water and open at its head. */
  mouth(h: number): number {
    return this.big ? 0.2 + 0.28 * clamp((h + 0.9) / (this.towTop() + 0.9), 0, 1) : 0.4;
  }

  /** Half breadth of the towing notch at height h, and how deep it is cut. */
  notch(h: number): { half: number; flat: number; depth: number; top: number } {
    const half = this.half(1, h) * this.mouth(h);
    return { half, flat: half * 0.4, depth: this.big ? 1.55 : 0, top: this.towTop() };
  }

  towTop(): number {
    return this.beltTop + 0.03 + (this.deckH(1) - this.beltTop - 0.03) * 0.4;
  }

  /** A point on the transom at ship x and height h, `off` metres aft of it (outside the notch). */
  counter(x: number, h: number, off = 0): V {
    const w = Math.max(0.1, this.half(1, h));
    const f = clamp(x / w, -1, 1);
    const round = this.big ? 0.28 : 0.1; // the strakes round the little ship's counter must stay inside her length
    return [x, h, this.zAft(h) + round * (1 - f * f) + off];
  }

  /** The unit normal of the transom at (x, h): aft, tipped by the rake of the counter and the round of the stern. */
  counterNormal(x: number, h: number): V {
    const e = 0.15;
    const du = sub(this.counter(x + e, h), this.counter(x - e, h));
    const dh = sub(this.counter(x, h + e), this.counter(x, h - e));
    return norm(cross(du, dh));
  }
}

// ───────────────────────────── plating ─────────────────────────────

function stations(y: Yard): readonly number[] {
  return y.tier === 2 ? STATIONS_FINE : STATIONS_COARSE;
}

/** The columns of a loft that runs from the starboard quarter forward round the stem and back down the port side. */
function loop(us: readonly number[], from = 0, to = 1): Array<[number, number]> {
  const list = us.filter((u) => u >= from - 1e-9 && u <= to + 1e-9);
  const out: Array<[number, number]> = [];
  for (let i = list.length - 1; i >= 0; i--) out.push([list[i]!, 1]);
  for (let i = 0; i < list.length; i++) if (list[i]! > 0) out.push([list[i]!, -1]);
  return out;
}

interface Level { h: (u: number) => number; inset?: number }

function band(y: Yard, hull: Hull, layer: Layer, coat: Coat, levels: readonly Level[]): void {
  const cols = loop(stations(y));
  y.sheet(layer, coat, levels.map((l) => cols.map(([u, side]) => hull.point(u, l.h(u), side, l.inset ?? 0))));
}

/** A raised strake that follows the plating at height h(u); one that starts aft of the stem fairs into the plating there. */
function strake(y: Yard, hull: Hull, layer: Layer, coat: Coat, h: (u: number) => number, proud: number, half: number, from = 0, to = 1): void {
  const cols = loop(stations(y), from, to);
  const start = Math.min(...cols.map(([u]) => u));
  const profile: Array<[number, number]> = [[-half, 0], [-half * 0.5, proud], [half * 0.5, proud], [half, 0]];
  y.sheet(layer, coat, profile.map(([dh, off]) => cols.map(([u, side]) => {
    const fair = from > 0 ? smooth((u - start) / 0.09) : 1;
    const at = h(u) + dh * (0.25 + 0.75 * fair);
    return add(hull.point(u, at, side), mul(hull.normalU(u, h(u), side), off * fair));
  })));
}

/**
 * The same strake carried round the counter: it starts on the very vertices the side strake ends on, so the corner is clean.
 * Below the top of the towing notch it stops at the notch's lips.
 */
function counterStrake(y: Yard, hull: Hull, layer: Layer, coat: Coat, h: number, proud: number, half: number): void {
  const profile: Array<[number, number]> = [[-half, 0], [-half * 0.5, proud], [half * 0.5, proud], [half, 0]];
  const cut = h < hull.towTop() && hull.big;
  const m = hull.mouth(h);
  const spans: Array<[number, number]> = cut ? [[-1, -m], [m, 1]] : [[-1, 1]];
  for (const [a, b] of spans) {
    const fs: number[] = [];
    const n = cut ? 4 : 10;
    for (let i = 0; i <= n; i++) fs.push(a + ((b - a) * i) / n);
    y.sheet(layer, coat, profile.map(([dh, off]) => fs.map((f): V => {
      if (Math.abs(f) > 0.999) {
        const side = Math.sign(f);
        return add(hull.point(1, h + dh, side), mul(hull.normalU(1, h, side), off));
      }
      return hull.counter(f * hull.half(1, h + dh), h + dh, off);
    })));
  }
}

function plating(y: Yard, hull: Hull): void {
  const bt = hull.beltTop;
  const d = hull.draft;
  const flat = (v: number): Level => ({ h: () => v });
  const up = (f: number): Level => ({ h: (u) => bt + 0.03 + (hull.deckH(u) - bt - 0.03) * f });
  const top: Level = { h: (u) => hull.deckH(u) + hull.bulwark((u - 0.5) * hull.L) };
  const fine = y.tier === 2;
  const under = (fine ? [-d, -d * 0.8, -d * 0.5, -d * 0.15, 0, bt * 0.55, bt] : [-d, -d * 0.5, 0, bt]);
  const rise = fine ? [0, 0.2, 0.4, 0.7, 1] : [0, 0.4, 1];
  band(y, hull, 'shell', COAT.hull, under.map(flat));
  band(y, hull, 'shell', COAT.hull, [flat(bt), flat(bt + 0.03)]);
  band(y, hull, 'shell', COAT.hull, rise.map(up));
  // the bulwark: outer plate, inner face and its capping rail
  band(y, hull, 'shell', COAT.hull, [up(1), top]);
  band(y, hull, 'shell', COAT.grey, [{ h: top.h, inset: 0.24 }, { h: up(1).h, inset: 0.24 }]);
  band(y, hull, 'shell', COAT.dark, [{ h: (u) => top.h(u) + 0.07, inset: -0.07 }, { h: (u) => top.h(u) + 0.07, inset: 0.31 }]);

  transom(y, hull, [...under, bt + 0.03, ...rise.slice(1).map((f) => up(f).h(1)), top.h(1)]);

  // the weather deck
  const us = [...stations(y)].reverse();
  const across = fine ? [-1, -0.55, 0, 0.55, 1] : [-1, 0, 1];
  y.sheet('shell', COAT.deck, us.map((u) => across.map((f): V => {
    const h = hull.deckH(u);
    const p = hull.point(u, h, 1);
    return [f * Math.max(0, p[0] - 0.12), h + 0.16 * (1 - f * f), p[2] + (u === 0 ? 0.15 : 0)];
  })));

  // strakes: the heavy one on top of the ice belt, a rubbing strake between the port rows, the sheer strake under the deck
  const sheerAt = (u: number): number => hull.deckH(u) - 0.19;
  const rubAt = (u: number): number => hull.deckH(u) - hull.D * 0.28;
  strake(y, hull, 'shell', COAT.black, () => bt - 0.04, 0.2, 0.24);
  strake(y, hull, 'shell', COAT.black, sheerAt, 0.17, 0.17);
  strake(y, hull, 'fit', COAT.rub, rubAt, 0.16, 0.15); // right into the stem bar: a strake that starts on the plating ends in a point
  counterStrake(y, hull, 'shell', COAT.black, bt - 0.04, 0.2, 0.24);
  counterStrake(y, hull, 'shell', COAT.black, sheerAt(1), 0.17, 0.17);
  counterStrake(y, hull, 'fit', COAT.rub, rubAt(1), 0.16, 0.15);
  if (fine) {
    strake(y, hull, 'fit', COAT.black, () => bt * 0.42, 0.09, 0.09, 0.04, 1);
    counterStrake(y, hull, 'fit', COAT.black, bt * 0.42, 0.09, 0.09);
  }

  // the strengthened stem: a black bar up the spoon of the bow
  const hsStem = [-d * 0.45, -d * 0.15, 0, bt * 0.5, bt, hull.D * 0.45, hull.D * 0.65, hull.D * 0.86, hull.deckH(0)];
  for (let i = 0; i + 1 < hsStem.length; i++) {
    const a = hull.point(0, hsStem[i]!, 1);
    const b = hull.point(0, hsStem[i + 1]!, 1);
    y.strut('shell', COAT.black, [0, a[1], a[2] + 0.02], [0, b[1], b[2] + 0.02], 0.24, 0.24, 6);
  }
  const head = hull.point(0, hull.deckH(0), 1);
  y.strut('shell', COAT.black, [0, head[1], head[2] + 0.02], [0, head[1] + hull.bulwark(-hull.L / 2) + 0.1, head[2] + 0.02], 0.24, 0.2, 6, 'top');
}

/**
 * The transom, with the towing notch cut into it from below the water to the top of the notch (the big ship only). The cheeks
 * of the cut are plating in shadow and its back and head are black, so it reads as a pocket let into the counter.
 */
function transom(y: Yard, hull: Hull, hs: readonly number[]): void {
  const cut = hull.big;
  // the columns follow the notch's lips as it opens upward: the lips and the back of the pocket are hard edges (doubled)
  const columns = (m: number): number[] => (cut ? [-1, -(1 + m) / 2, -m, -m, -0.4 * m, -0.4 * m, 0, 0.4 * m, 0.4 * m, m, m, (1 + m) / 2, 1] : [-1, -0.55, 0, 0.55, 1]);
  const top = hull.towTop();
  const row = (h: number, notched: boolean): V[] => {
    const m = hull.mouth(h);
    const n = hull.notch(h);
    return columns(m).map((f): V => {
      const x = f * hull.half(1, h);
      const p = hull.counter(x, h);
      if (!notched || Math.abs(f) > m + 1e-9) return p;
      const into = clamp((n.half - Math.abs(x)) / Math.max(0.05, n.half - n.flat), 0, 1);
      return [p[0], p[1], p[2] - n.depth * into];
    });
  };
  const levels = [...new Set([...hs, top])].sort((a, b) => a - b);
  if (!cut) {
    y.sheet('shell', COAT.hull, levels.map((h) => row(h, false)));
    return;
  }
  const lintel = row(top, true);
  const sill = row(top, false);
  const below = [...levels.filter((h) => h < top - 1e-6).map((h) => row(h, true)), lintel];
  const above = [sill, ...levels.filter((h) => h > top + 1e-6).map((h) => row(h, false))];
  const part = (rows: V[][], from: number, to: number): V[][] => rows.map((r) => r.slice(from, to + 1));
  y.sheet('shell', COAT.hull, part(below, 0, 2));
  y.sheet('shell', COAT.notch, part(below, 3, 4));
  y.sheet('shell', COAT.black, part(below, 5, 7));
  y.sheet('shell', COAT.notch, part(below, 8, 9));
  y.sheet('shell', COAT.hull, part(below, 10, 12));
  y.sheet('shell', COAT.black, part([lintel, sill], 3, 9)); // the head of the pocket
  y.sheet('shell', COAT.hull, above);
}

// ───────────────────────────── ports ─────────────────────────────

/** A square cabin or mess window in the plating: a raised red frame round the pane. */
function squarePort(y: Yard, c: V, n: V, w: number, h: number, lit: Coat | null): void {
  if (lit !== null) y.litPanel(lit, add(c, mul(n, 0.05)), n, w, h);
  else y.panel('fit', COAT.glass, add(c, mul(n, 0.05)), n, w, h);
  const { r, u } = faceBasis(n);
  const at = (sx: number, sy: number): V => add(add(c, mul(n, 0.07)), add(mul(r, sx), mul(u, sy)));
  for (const s of [-1, 1]) {
    y.bar('fit', COAT.red, at(-w / 2 - 0.13, s * (h / 2 + 0.07)), at(w / 2 + 0.13, s * (h / 2 + 0.07)), 0.13, 0.13);
    y.bar('fit', COAT.red, at(s * (w / 2 + 0.07), -h / 2), at(s * (w / 2 + 0.07), h / 2), 0.13, 0.13);
  }
  if (y.tier === 2) y.bar('fit', COAT.dark, at(0, -h / 2), at(0, h / 2), 0.05, 0.05);
}

function ports(y: Yard, hull: Hull): void {
  const r = hull.big ? 0.26 : 0.19;
  const groups = hull.portholes(y.tier);
  for (const side of [-1, 1]) {
    groups.forEach((g, k) => {
      // a group of cabins keeps its own hours: most are lit, some sleep
      const square = hull.big && k === 3; // the mess deck: square windows
      const awake = y.rnd() < 0.74 || square;
      for (let i = 0; i < g.count; i++) {
        const z = g.from + i * g.step;
        const s = hull.surf(z, hull.sheer(z) - g.drop, side);
        const roll = y.rnd();
        const lit = awake ? (roll < 0.74 ? GLOW.cabin : roll < 0.93 ? GLOW.dim : null) : (roll < 0.14 ? GLOW.dim : null);
        if (square) {
          squarePort(y, s.p, s.n, 0.66, 0.52, lit);
          continue;
        }
        y.porthole(s.p, s.n, r, lit);
        if (y.tier === 2) {
          // the eyebrow that sheds the water running down the side
          const { r: across, u } = faceBasis(s.n);
          const arc = (rad: number, off: number): V[] => [0.2, 0.39, 0.61, 0.8].map((f): V => {
            const a = f * Math.PI;
            return add(add(s.p, mul(s.n, off)), add(mul(across, Math.cos(a) * rad), mul(u, Math.sin(a) * rad)));
          });
          y.sheet('trim', COAT.red, [arc(r * 1.86, 0.01), arc(r * 1.94, 0.12), arc(r * 2.1, 0.015)]);
        }
      }
    });
    freeingPorts(y, hull, side);
    // icicles along the sheer strake, in clumps, rooted on its under side all the way round the curve of the plating (they are
    // still measured along the straight line a little below it, which keeps the random draws and so the rest of her look)
    const L = hull.L;
    const under = (z: number, drop: number): V => hull.surf(z, hull.sheer(z) - drop, side, 0.1).p;
    for (let z = hull.namePlate()[1]; z < 0.43 * L; z += 7) {
      y.icicles(under(z, 0.38), under(z + 7, 0.38), 0.4, hull.big ? 0.85 : 0.5, 0.8, false, (t) => under(z + 7 * t, 0.31));
    }
  }
}

/** The freeing ports under the sheer strake: dark openings in a raised frame with guard bars (the paint hangs rust below). */
function freeingPorts(y: Yard, hull: Hull, side: number): void {
  const row = hull.freeing();
  const w = hull.big ? 1.34 : 0.9;
  const h = hull.big ? 0.28 : 0.2;
  for (let k = 0; k < row.count; k++) {
    const z = row.first + k * row.step;
    const drop = hull.big ? 0.62 : 0.5;
    const at = (dz: number, dh: number, off: number): V => hull.surf(z + dz, hull.sheer(z + dz) - drop + dh, side, off).p;
    y.quad('fit', COAT.black, at(-w / 2, -h / 2, 0.02), at(w / 2, -h / 2, 0.02), at(w / 2, h / 2, 0.02), at(-w / 2, h / 2, 0.02));
    if (y.tier === 0) continue;
    y.bar('fit', COAT.red, at(-w / 2 - 0.12, h / 2 + 0.05, 0.05), at(w / 2 + 0.12, h / 2 + 0.05, 0.05), 0.11, 0.11);
    if (y.tier < 2) continue;
    y.bar('fit', COAT.red, at(-w / 2 - 0.14, -h / 2 - 0.06, 0.08), at(w / 2 + 0.14, -h / 2 - 0.06, 0.08), 0.18, 0.12);
    for (const s of [-1, 1]) y.bar('fit', COAT.red, at(s * (w / 2 + 0.05), -h / 2, 0.05), at(s * (w / 2 + 0.05), h / 2, 0.05), 0.11, 0.11);
    if (y.tier === 2) for (const s of [-0.19, 0.19]) y.bar('trim', COAT.grey, at(s * w, -h / 2, 0.065), at(s * w, h / 2, 0.065), 0.05, 0.05);
    // no icicles under the sill (a comb on a flat side), but their random draws are still taken: see Yard.icicles
    if (y.rnd() < 0.5) y.icicleCluster(at(-w / 2, -h / 2 - 0.12, 0.13), at(w / 2 * (y.rnd() * 1.4 - 0.4), -h / 2 - 0.12, 0.13), hull.big ? 0.65 : 0.4, true);
  }
}

// ───────────────────────────── anchors ─────────────────────────────

/**
 * A stockless anchor stowed home: its shank run up into a dark oval hawse with a thick lip, and only the compact crown and
 * its two broad flukes lying flat on the plating under the lip.
 */
function anchors(y: Yard, hull: Hull): void {
  const k = clamp(hull.D / 10.5, 0.6, 1);
  const { z, h } = hull.hawse();
  for (const side of [-1, 1]) {
    const at = (dz: number, dh: number, off: number): V => {
      const s = hull.surf(z + dz * k, h + dh * k, side);
      return add(s.p, mul(s.n, off * k));
    };
    const seg = y.seg(18, 10);
    const oval = (a: number, b: number, off: number): V[] => Array.from({ length: seg }, (_, i) => {
      const t = (i / seg) * Math.PI * 2;
      return at(Math.cos(t) * a, Math.sin(t) * b, off);
    });
    const A = 0.34;
    const B = 0.43;
    y.sheet('shell', COAT.red, [oval(A + 0.32, B + 0.32, -0.03), oval(A + 0.23, B + 0.23, 0.2), oval(A + 0.08, B + 0.08, 0.22), oval(A, B, 0.13)], true);
    y.sheet('shell', COAT.black, [oval(A, B, 0.13), oval(A * 0.76, B * 0.76, 0.03)], true);
    const eye = at(0, 0, 0.03);
    y.sheet('shell', COAT.black, [oval(A * 0.76, B * 0.76, 0.03), Array.from({ length: seg }, () => eye)], true);

    // the shank, out of the pipe and down to the head
    y.bar('shell', COAT.iron, at(0, 0.02, 0.1), at(0, -0.9, 0.24), 0.3 * k, 0.26 * k);
    y.bar('shell', COAT.iron, at(0, -0.86, 0.24), at(0, -1.5, 0.2), 0.36 * k, 0.28 * k);
    // the head: one compact casting, a heavy bevelled crown with a broad fluke rising from each end of it to a ridge
    const mid = hull.surf(z, h - 1.58 * k, side);
    const { r: across, u: upward } = faceBasis(mid.n);
    const on = (a: number, b: number, off: number): V => add(add(mid.p, mul(mid.n, off)), add(mul(across, a * k), mul(upward, b * k)));
    const crown: ReadonlyArray<readonly [number, number]> = [[-0.52, 0.2], [0.52, 0.2], [0.8, 0.07], [0.74, -0.2], [0.36, -0.34], [-0.36, -0.34], [-0.74, -0.2], [-0.8, 0.07]];
    const base = crown.map(([a, b]) => on(a, b, -0.06));
    const face = crown.map(([a, b]) => on(a * 0.74, (b + 0.07) * 0.6 - 0.07, 0.36 * k));
    const head: V[] = [];
    for (let i = 0; i < crown.length; i++) {
      const j = (i + 1) % crown.length;
      head.push(base[i]!, base[j]!, face[j]!, base[i]!, face[j]!, face[i]!);
      if (i >= 2) head.push(face[0]!, face[i - 1]!, face[i]!);
    }
    for (const f of [-1, 1]) {
      const rim = ([[0.36, 0.12], [0.86, 0.0], [0.86, 0.5], [0.73, 0.84], [0.6, 0.62], [0.44, 0.36]] as const).map(([a, b]) => on(a * f, b, -0.02));
      const foot = on(0.62 * f, 0.1, 0.34 * k);
      const tip = on(0.73 * f, 0.62, 0.24 * k);
      const [o0, o1, o2, o3, o4, o5] = rim as [V, V, V, V, V, V];
      head.push(o0, o1, foot, o1, o2, foot, foot, o2, tip, o2, o3, tip, o3, o4, tip, o4, o5, tip, o5, foot, tip, o5, o0, foot);
    }
    y.faces('shell', COAT.iron, outward(head, mid.n));
    y.disc('fit', COAT.black, at(0, -1.65, 0.375), mid.n, 0.15 * k, y.seg(10, 6));
    // nothing hangs under the crown (a clump there floated clear of it), but the draws are still taken: see Yard.icicles
    y.icicleCluster(at(-0.7, -1.94, 0.24), at(-0.2, -1.97, 0.28), 0.4 * k, true);
  }
}

/** Turns every triangle of a casting lying on a surface facing n so that it fronts away from the surface. */
function outward(corners: V[], n: V): V[] {
  for (let i = 0; i + 2 < corners.length; i += 3) {
    const a = corners[i]!; const b = corners[i + 1]!; const c = corners[i + 2]!;
    const f = cross(sub(b, a), sub(c, a));
    if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < 0) { corners[i + 1] = c; corners[i + 2] = b; }
  }
  return corners;
}

// ───────────────────────────── marks and lettering ─────────────────────────────

type Stroke = readonly [number, number, number, number];
const GLYPHS: Record<string, readonly Stroke[]> = {
  Y: [[0, 1, 0.5, 0.52], [1, 1, 0.5, 0.52], [0.5, 0.52, 0.5, 0]],
  M: [[0, 0, 0, 1], [0, 1, 0.5, 0.42], [0.5, 0.42, 1, 1], [1, 1, 1, 0]],
  I: [[0.5, 0, 0.5, 1], [0.22, 0, 0.78, 0], [0.22, 1, 0.78, 1]],
  R: [[0, 0, 0, 1], [0, 1, 0.76, 1], [0.76, 1, 1, 0.84], [1, 0.84, 1, 0.66], [1, 0.66, 0.76, 0.5], [0.76, 0.5, 0, 0.5], [0.46, 0.5, 1, 0]],
  S: [[1, 0.88, 0.78, 1], [0.78, 1, 0.22, 1], [0.22, 1, 0, 0.82], [0, 0.82, 0, 0.66], [0, 0.66, 0.22, 0.52], [0.22, 0.52, 0.78, 0.48],
    [0.78, 0.48, 1, 0.34], [1, 0.34, 1, 0.18], [1, 0.18, 0.78, 0], [0.78, 0, 0.22, 0], [0.22, 0, 0, 0.12]],
  K: [[0, 0, 0, 1], [1, 1, 0, 0.4], [0.34, 0.6, 1, 0]],
  A: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.2, 0.38, 0.8, 0.38]],
  D: [[0, 0, 0, 1], [0, 1, 0.62, 1], [0.62, 1, 1, 0.72], [1, 0.72, 1, 0.28], [1, 0.28, 0.62, 0], [0.62, 0, 0, 0]],
  F: [[0, 0, 0, 1], [0, 1, 1, 1], [0, 0.52, 0.74, 0.52]],
  H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
  N: [[0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 1]],
  O: [[0.22, 0, 0.78, 0], [0.78, 0, 1, 0.2], [1, 0.2, 1, 0.8], [1, 0.8, 0.78, 1], [0.78, 1, 0.22, 1], [0.22, 1, 0, 0.8], [0, 0.8, 0, 0.2], [0, 0.2, 0.22, 0]],
  T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]],
  V: [[0, 1, 0.5, 0], [0.5, 0, 1, 1]],
  '0': [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0]],
  '1': [[0.6, 0, 0.6, 1], [0.6, 1, 0.25, 0.75]],
  '6': [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.5], [1, 0.5, 0, 0.5]],
  '7': [[0, 1, 1, 1], [1, 1, 0.35, 0]],
  '8': [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0], [0, 0.5, 1, 0.5]],
  '9': [[1, 0.5, 0, 0.5], [0, 0.5, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0]],
};

/** Letters painted onto a surface: `on(a, v)` is the point a metres along the reading direction and v above the foot. */
function write(y: Yard, text: string, tall: number, on: (a: number, v: number) => V): void {
  const wide = tall * 0.66;
  const gap = tall * 0.28;
  const weight = tall * 0.15;
  const total = text.length * wide + (text.length - 1) * gap;
  const at = (a: number, v: number): V => on(a - total / 2, v);
  [...text].forEach((ch, i) => {
    for (const [x0, v0, x1, v1] of GLYPHS[ch] ?? []) {
      const ax = i * (wide + gap) + x0 * wide; const ay = v0 * tall;
      const bx = i * (wide + gap) + x1 * wide; const by = v1 * tall;
      const l = Math.hypot(bx - ax, by - ay) || 1;
      const ux = (bx - ax) / l; const uy = (by - ay) / l;
      const px = -uy * weight * 0.5; const py = ux * weight * 0.5;
      const sx = ax - ux * weight * 0.24; const sy = ay - uy * weight * 0.24;
      const ex = bx + ux * weight * 0.24; const ey = by + uy * weight * 0.24;
      const steps = Math.max(1, Math.round(l / (y.tier === 2 ? 0.7 : y.tier === 1 ? 1 : 1.8))); // pieces that hug the plating
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps; const t1 = (k + 1) / steps;
        const qx = sx + (ex - sx) * t0; const qy = sy + (ey - sy) * t0;
        const rx = sx + (ex - sx) * t1; const ry = sy + (ey - sy) * t1;
        y.quad('fit', COAT.mark, at(qx - px, qy - py), at(rx - px, ry - py), at(rx + px, ry + py), at(qx + px, qy + py));
      }
    }
  });
}

/** Lettering on the side, read from outside: `z` is the middle of the word, `h` its foot. */
function lettering(y: Yard, hull: Hull, text: string, z: number, h: number, side: number, tall: number): void {
  const dir = side < 0 ? 1 : -1; // reading direction along the ship, as seen from that side
  write(y, text, tall, (a, v) => hull.surf(z + dir * a, h + v, side, 0.085).p);
}

function marks(y: Yard, hull: Hull, name: string): void {
  const L = hull.L;
  const k = clamp(hull.D / 10.5, 0.55, 1);
  for (const side of [-1, 1]) {
    const zn = hull.nameAt();
    lettering(y, hull, name, zn, hull.sheer(zn) - hull.D * 0.238, side, hull.D * 0.158);
    // the fleet's name in tall letters along the side, as the big atomic icebreakers carry it
    if (hull.big) lettering(y, hull, 'NORDATOM', -0.092 * L, hull.beltTop + 0.78, side, 1.85);
    // draught marks at the bow and the quarter
    for (const z of [-0.252 * L, 0.405 * L]) {
      const labels = ['6', '7', '8', '9', '10'];
      labels.forEach((label, i) => {
        const h = 0.4 * k + i * 0.55 * k;
        if (h > hull.beltTop - 0.45 * k) return;
        lettering(y, hull, label, z, h, side, 0.34 * k);
        const t = hull.surf(z + (side < 0 ? 1 : -1) * 0.62 * k, h + 0.02, side, 0.085);
        y.panel('fit', COAT.mark, t.p, t.n, 0.34 * k, 0.08 * k);
      });
    }
    // the load line disc amidships
    const disc = hull.surf(0.02 * L, hull.beltTop * 0.66, side, 0.11);
    y.ring('fit', COAT.mark, disc.p, disc.n, 0.36 * k, 0.48 * k, y.seg(18, 10));
    y.panel('fit', COAT.mark, add(disc.p, mul(disc.n, 0.02)), disc.n, 1.4 * k, 0.1 * k);
  }
}

// ───────────────────────────── the counter ─────────────────────────────

/** A tyre's half cross section, out from the plating's side: [radius, along the axle], both as fractions of its size. */
const TYRE: Readonly<Record<0 | 1 | 2, ReadonlyArray<readonly [number, number]>>> = {
  2: [[0.66, -0.17], [0.8, -0.36], [1.14, -0.37], [1.34, -0.23], [1.34, 0.23], [1.14, 0.37], [0.8, 0.36], [0.66, 0.17]],
  1: [[0.66, -0.17], [0.9, -0.37], [1.34, -0.23], [1.34, 0.23], [0.9, 0.37], [0.66, 0.17]],
  0: [[0.66, -0.3], [1.34, -0.26], [1.34, 0.26], [0.66, 0.3]],
};

/** A tyre hung against the plating on two chains from the deck edge: a fat casing with bulging walls and squared shoulders. */
function tyre(y: Yard, c: V, n: V, r: number, chains: readonly [V, V]): void {
  const seg = y.seg(18, 9);
  const proud = add(c, mul(n, r * 0.37));
  const { r: across, u } = faceBasis(n);
  y.sheet('fit', COAT.rubber, TYRE[y.tier].map(([radius, axle]) => Array.from({ length: seg }, (_, j): V => {
    const a = (j / seg) * Math.PI * 2;
    return add(add(proud, mul(n, axle * r)), add(mul(across, Math.cos(a) * radius * r), mul(u, -Math.sin(a) * radius * r)));
  })), true, true);
  chains.forEach((head, i) => {
    const eye = add(proud, add(mul(across, (i === 0 ? -1 : 1) * r * 0.55), mul(u, r * 0.98)));
    y.wire(head, eye, 0.04, 0, COAT.dark);
  });
}

/**
 * The fenders of the towing notch: fat rubber rolls lying level across both cheeks of the cut, from over the lip in toward the
 * back. Their ends pad the lips, their slant into the pocket shows how deep it goes, and nothing runs across its head.
 */
function towingNotch(y: Yard, hull: Hull): void {
  const top = hull.towTop();
  // a point on a cheek: `f` across (-1 .. 1 of the mouth), `proud` metres aft of the recessed plating
  const cheek = (f: number, h: number, proud: number): V => {
    const n = hull.notch(h);
    const x = f * n.half;
    const into = clamp((n.half - Math.abs(x)) / Math.max(0.05, n.half - n.flat), 0, 1);
    const p = hull.counter(x, h);
    return [p[0], p[1], p[2] - n.depth * into + proud];
  };
  const rolls = y.tier === 2 ? 5 : y.tier === 1 ? 4 : 3;
  const lowest = y.tier === 2 ? 0.3 : y.tier === 1 ? 0.5 : 0.9;
  const pitch = (top - 0.45 - lowest) / (rolls - 1);
  const seg = y.tier === 2 ? 8 : y.tier === 1 ? 6 : 5;
  for (let i = 0; i < rolls; i++) {
    const h = lowest + i * pitch;
    for (const side of [-1, 1]) y.strut('shell', COAT.rubber, cheek(side * 1.06, h, 0.1), cheek(side * 0.46, h, 0.16), 0.27, 0.21, seg, 'both');
  }
}

/** The counter: the name over the home port, the towing notch's fenders, tyres on chains and the mooring fairleads. */
function stern(y: Yard, hull: Hull, name: string): void {
  const big = hull.big;
  const k = big ? 1 : 0.55;
  const D1 = hull.deckH(1);
  const rubH = D1 - hull.D * 0.28;
  const tallName = big ? 1.15 : 0.6;
  const tallPort = big ? 0.5 : 0.3;
  const nameFoot = rubH + (big ? 0.52 : 0.28);
  const portFoot = big ? rubH - 0.95 : rubH - 0.62;
  const on = (foot: number) => (a: number, v: number): V => hull.counter(a, foot + v, 0.09);
  write(y, name, tallName, on(nameFoot));
  if (y.tier > 0) write(y, 'FROSTHAVN', tallPort, on(portFoot));

  if (big) towingNotch(y, hull);

  // tyres seated on the quarters either side, hung from the deck edge
  const spots: Array<[number, number]> = big ? [[0.76, 4.3]] : [[0.58, 2.2]];
  for (const side of [-1, 1]) {
    spots.forEach(([f, h], i) => {
      const x = side * hull.half(1, h) * f;
      const head = (dx: number): V => hull.counter(x + dx, D1 + hull.bulwark(hull.L / 2), 0.1);
      tyre(y, hull.counter(x, h, 0.02), hull.counterNormal(x, h), (big ? 0.66 : 0.34) + i * 0.04, [head(-0.5 * k), head(0.5 * k)]);
    });
    // roller fairleads at the corners of the deck
    const cx = side * hull.half(1, D1) * 0.82;
    const p = hull.counter(cx, D1 + hull.bulwark(hull.L / 2) + 0.1, -0.2);
    y.box('fit', COAT.dark, p[0], p[1], p[2], 0.72 * k, 0.24, 0.5);
    for (const dx of [-0.2, 0.2]) y.cyl('fit', COAT.grey, p[0] + dx * k, p[1] + 0.1, p[2], 0.1, 0.1, 0.34, 6, 'top');
  }
  // no combs on the counter: under its strakes they hung in front of flat plate. Their random draws are still taken (see
  // Yard.icicles)
  const wl = big ? 1.15 : 0.7;
  for (const side of [-1, 1]) {
    const low = hull.beltTop - 0.28;
    y.icicles(hull.counter(side * hull.half(1, wl) * 0.4, low, 0.2), hull.counter(side * hull.half(1, low), low, 0.2), 0.2, 0.55 * k, 0.9, true);
    y.icicles(hull.counter(0, rubH - 0.17, 0.17), hull.counter(side * hull.half(1, rubH - 0.17) * 0.96, rubH - 0.17, 0.17), 0.34, 0.6 * k, 0.7, true);
  }
}

export function buildHull(y: Yard, hull: Hull, name: string): void {
  plating(y, hull);
  ports(y, hull);
  anchors(y, hull);
  marks(y, hull, name);
  stern(y, hull, name);
}
