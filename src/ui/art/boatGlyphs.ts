/**
 * Procedural top-down hull silhouettes (one painter per HullKind, plus the Manta's own), drawn as inline
 * SVG. Every glyph shares one coordinate system (bow toward +x, x -14..120, y -24..24) so they line up in
 * the carousel. Colours come from CSS custom properties on the <svg>, so re-skinning a glyph with
 * another livery is a handful of style writes (no DOM rebuild). Register GLYPH_CSS once via ctx.addStyle.
 */
import type { BoatSpec, HullKind, Livery } from '../../core/types';
import { svg } from '../kit/dom';
import { darken, lighten } from './boatSelectLogic';

type Pt = readonly [number, number];

export const GLYPH_VIEWBOX = '-14 -24 134 48';
export const GLYPH_ASPECT = 134 / 48;

/** A silhouette: the hull kind's, or one drawn for a single craft whose outline is nothing like its physics hull's. */
export type GlyphKind = HullKind | 'manta';
export const glyphKind = (spec: Pick<BoatSpec, 'id' | 'hull'>): GlyphKind => (spec.id === 'manta' ? 'manta' : spec.hull);

/** Visible extent of each silhouette in glyph units (x along the hull, y = half the overall beam). */
export const GLYPH_BOUNDS: Readonly<Record<GlyphKind, { x0: number; x1: number; y: number }>> = {
  deepV: { x0: -3, x1: 117, y: 21.4 },
  cutter: { x0: 4, x1: 117, y: 18.6 },
  sportV: { x0: 4, x1: 116, y: 23 },
  canard: { x0: 3, x1: 117, y: 21.8 },
  tunnelCat: { x0: 5, x1: 114, y: 22.2 },
  jetCutter: { x0: 0, x1: 117, y: 19.6 },
  outrigger: { x0: 3, x1: 110, y: 24 },
  cyberCat: { x0: 5, x1: 110, y: 24 },
  hydrofoil: { x0: 2.5, x1: 117, y: 23.6 },
  manta: { x0: 2, x1: 117, y: 23.8 },
};

export interface HullGlyph {
  readonly el: SVGSVGElement;
  /** Repaint with a livery (gold = champion gold iridescence). */
  setLivery(l: Livery, gold?: boolean): void;
  /** Dimmed, desaturated silhouette (locked craft). */
  setMuted(muted: boolean): void;
}

export interface GlyphOpts {
  /** Cyan blueprint line-art instead of the painted livery (schematic panel). */
  blueprint?: boolean;
}

// ───────────────────────────── path helpers ─────────────────────────────

const fx = (n: number): string => String(Math.round(n * 10) / 10);
const P = (p: Pt): string => `${fx(p[0])} ${fx(p[1])}`;
const mir = (pts: readonly Pt[]): Pt[] => pts.map(([x, y]): Pt => [x, -y]);
const rev = <T>(a: readonly T[]): T[] => a.slice().reverse();

/** Catmull-Rom through pts, emitted as cubic Beziers (the current point must already be pts[0]). */
function curveTo(pts: readonly Pt[]): string {
  let d = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${P(c1)} ${P(c2)} ${P(p2)}`;
  }
  return d;
}
function lineTo(pts: readonly Pt[]): string {
  let d = '';
  for (let i = 1; i < pts.length; i++) d += `L${P(pts[i]!)}`;
  return d;
}
const smooth = (pts: readonly Pt[]): string => `M${P(pts[0]!)}${curveTo(pts)}`;
const line = (pts: readonly Pt[]): string => `M${P(pts[0]!)}${lineTo(pts)}`;
const poly = (pts: readonly Pt[]): string => `${line(pts)}Z`;
/**
 * Closed hull outline from a half profile ([x, halfWidth], bow tip first, stern corner last),
 * mirrored about y = cy. The two halves meet at the tip in a sharp point.
 */
function outline(half: readonly Pt[], round: boolean, cy = 0): string {
  const up = half.map(([x, h]): Pt => [x, cy + h]);
  const lo = rev(half.map(([x, h]): Pt => [x, cy - h]));
  const seg = round ? curveTo : lineTo;
  return `M${P(up[0]!)}${seg(up)}L${P(lo[0]!)}${seg(lo)}Z`;
}
/** Ellipse as a path (so every part is a <path> and can share one painter). */
const ell = (cx: number, cy: number, rx: number, ry: number): string =>
  `M${fx(cx - rx)} ${fx(cy)}a${fx(rx)} ${fx(ry)} 0 1 0 ${fx(rx * 2)} 0a${fx(rx)} ${fx(ry)} 0 1 0 ${fx(-rx * 2)} 0Z`;
const rrect = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${fx(x + r)} ${fx(y)}H${fx(x + w - r)}a${fx(r)} ${fx(r)} 0 0 1 ${fx(r)} ${fx(r)}V${fx(y + h - r)}a${fx(r)} ${fx(r)} 0 0 1 ${fx(-r)} ${fx(r)}`
  + `H${fx(x + r)}a${fx(r)} ${fx(r)} 0 0 1 ${fx(-r)} ${fx(-r)}V${fx(y + r)}a${fx(r)} ${fx(r)} 0 0 1 ${fx(r)} ${fx(-r)}Z`;

// ───────────────────────────── painter ─────────────────────────────

interface Painter {
  /** Main painted body (casts the shadow, takes the iridescent sheen). */
  hull(d: string): void;
  /** Secondary-colour panel. */
  sec(d: string): void;
  /** Accent-colour part. */
  acc(d: string): void;
  /** Dark carbon part. */
  dark(d: string): void;
  /** Smoked canopy glass. */
  glass(d: string): void;
  /** Hairline panel seam (dark). */
  seam(d: string): void;
  /** Thin accent pinstripe. */
  pin(d: string): void;
  /** Emissive thruster / jet glow. */
  glow(cx: number, cy: number, r: number): void;
  /** A raw path with explicit classes (facets, struts, hazard tape). */
  raw(d: string, cls: string): void;
}
type PaintFn = (p: Painter) => void;

const HULLS: Record<GlyphKind, PaintFn> = {
  // VALKYRIE GT: raked deep-V, stepped planing surfaces, twin-fin aero spoiler.
  deepV: (p) => {
    p.hull(outline([[117, 0], [108, 2.2], [94, 5.8], [76, 10.4], [54, 14], [30, 16.2], [12, 16.8], [4, 16.2]], true));
    p.sec(poly([[113, 0], [96, -2.8], [6, -3.8], [6, 3.8], [96, 2.8]]));
    p.pin(smooth([[100, -6], [70, -8.4], [36, -11], [9, -13]]));
    p.pin(smooth([[100, 6], [70, 8.4], [36, 11], [9, 13]]));
    p.seam(smooth([[38, -15.4], [35, 0], [38, 15.4]]));
    p.seam(smooth([[20, -16.4], [17.2, 0], [20, 16.4]]));
    p.glass('M82 0C78 -5.4 66 -7 56 -6.4C48 -6 44 -3 44 0C44 3 48 6 56 6.4C66 7 78 5.4 82 0Z');
    p.dark(poly([[10, -20.5], [3, -21.4], [-3, -19.4], [-3, 19.4], [3, 21.4], [10, 20.5], [11, 10], [11, -10]]));
    p.acc(poly([[10, -20.5], [3, -21.4], [3, -19.8], [10, -18.8]]));
    p.acc(poly([[10, 20.5], [3, 21.4], [3, 19.8], [10, 18.8]]));
    p.glow(4, -5.2, 2.3); p.glow(4, 5.2, 2.3);
  },
  // IRONCLAD MK-IV: blunt armoured wedge, slab sides, deckhouse, dorsal turbine pods.
  cutter: (p) => {
    p.hull(outline([[117, 0], [113, 3.4], [103, 8.8], [92, 14.4], [80, 17.4], [56, 18.6], [10, 18.6], [4, 17.4]], false));
    p.acc(poly([[117, 0], [97, -10.6], [97, 10.6]]));
    for (const x of [84, 68, 52, 36, 22]) p.seam(line([[x, -17.6], [x - 2, 17.6]]));
    p.sec(poly([[34, -9.6], [66, -9.6], [74, -4], [74, 4], [66, 9.6], [34, 9.6], [27, 4], [27, -4]]));
    p.glass(poly([[68, -4.8], [58, -6], [58, 6], [68, 4.8]]));
    p.raw(line([[42, -16.2], [92, -16.2]]) + line([[42, 16.2], [92, 16.2]]), 'bg-hazard');
    for (const s of [-1, 1]) {
      p.dark(ell(13, s * 10.4, 5.8, 5.8));
      p.sec(ell(13, s * 10.4, 3.4, 3.4));
      p.seam(line([[8.4, s * 10.4], [17.6, s * 10.4]]) + line([[13, s * 5.8], [13, s * 15]]));
    }
    p.glow(106, 0, 3.4);
    p.glow(5, -2.6, 2); p.glow(5, 2.6, 2);
  },
  // SUNRUNNER: featherweight twin-step sport V, gull-winglet sponsons, open cockpit, amber jet core.
  sportV: (p) => {
    for (const s of [-1, 1]) {
      p.acc(`M76 ${s * 8}C66 ${s * 10} 54 ${s * 14} 43 ${s * 23}C53 ${s * 22.6} 63 ${s * 19.4} 72 ${s * 14.6}Z`);
      p.sec(`M54 ${s * 15.6}C50 ${s * 18} 46 ${s * 20.4} 43 ${s * 23}C49 ${s * 22.6} 53 ${s * 21.2} 56 ${s * 19.4}Z`);
    }
    p.hull(outline([[116, 0], [106, 1.9], [92, 4.8], [72, 8.8], [50, 11.6], [28, 13], [10, 13.2], [4, 12.4]], true));
    p.pin(smooth([[104, -3], [76, -6.4], [44, -9.6], [14, -11]]));
    p.pin(smooth([[104, 3], [76, 6.4], [44, 9.6], [14, 11]]));
    p.seam(smooth([[40, -11.6], [37.5, 0], [40, 11.6]]));
    p.seam(smooth([[22, -12.6], [19.6, 0], [22, 12.6]]));
    p.sec('M74 0C73 -4.6 67 -6.4 58 -6.4C50 -6.4 46 -3.8 46 0C46 3.8 50 6.4 58 6.4C67 6.4 73 4.6 74 0Z');
    p.dark(ell(54, 0, 4, 2.8));
    p.glass('M78 0C77 -3.6 74.4 -5.6 71 -6C72.6 -3 72.6 3 71 6C74.4 5.6 77 3.6 78 0Z');
    p.dark(rrect(22, -5.6, 13, 11.2, 2.4));
    p.glow(28.5, 0, 3.6);
    p.glow(4, 0, 2.4);
  },
  // BARRACUDA X: canard interceptor, dorsal ramjet spine, twin rudder fins.
  canard: (p) => {
    for (const s of [-1, 1]) {
      p.acc(poly([[95, s * 4.4], [79, s * 21.8], [75, s * 20], [85, s * 5.2]]));
      p.dark(poly([[88, s * 5.4], [79.4, s * 16.4], [78, s * 15.6], [84, s * 5.8]]));
    }
    p.hull(outline([[117, 0], [108, 1.7], [92, 4.8], [70, 8.8], [46, 11.4], [24, 12.6], [8, 12.8], [4, 12.2]], true));
    p.dark(poly([[101, 0], [84, -3.2], [20, -3.8], [20, 3.8], [84, 3.2]]));
    p.acc(poly([[98, 0], [84, -1.8], [20, -2.2], [20, 2.2], [84, 1.8]]));
    for (const x of [30, 44, 58, 72]) p.seam(line([[x, -3.4], [x, 3.4]]));
    p.glass('M82 0C74 -3.6 64 -4.6 57 -3.8L57 3.8C64 4.6 74 3.6 82 0Z');
    for (const s of [-1, 1]) {
      p.dark(poly([[20, s * 8.6], [3, s * 9.8], [3, s * 8], [20, s * 6.8]]));
      p.acc(poly([[20, s * 8.6], [12, s * 9.2], [12, s * 7.4], [20, s * 6.8]]));
      p.glow(7, s * 4.6, 2.3);
    }
  },
  // TRIDENT ZERO: wide tunnel catamaran. Two needle sponsons, centre deck, triple nozzles.
  tunnelCat: (p) => {
    for (const s of [-1, 1]) {
      const outer: Pt[] = [[114, s * 13.6], [102, s * 17.8], [80, s * 20.8], [50, s * 22.2], [14, s * 22.2], [5, s * 21.2]];
      const inner: Pt[] = [[5, s * 9.8], [16, s * 9.2], [50, s * 9.4], [84, s * 10.6], [100, s * 12.2], [114, s * 13.6]];
      p.hull(`M${P(outer[0]!)}${curveTo(outer)}L${P(inner[0]!)}${curveTo(inner)}Z`);
      p.pin(smooth([[104, s * 15.4], [80, s * 18.4], [50, s * 19.8], [12, s * 19.8]]));
      p.acc(smooth([[100, s * 17.2], [80, s * 20.2], [50, s * 21.6], [14, s * 21.6]]) + line([[14, s * 20.6], [50, s * 20.6], [80, s * 19.2], [100, s * 16.4]]).replace('M', 'L') + 'Z');
    }
    p.sec(poly([[89, -12], [83, -12], [83, 12], [89, 12]]));
    p.sec(poly([[36, -11], [29, -11], [29, 11], [36, 11]]));
    p.hull(outline([[100, 0], [88, 4.6], [62, 7.4], [30, 8.2], [12, 7.8], [6, 6.2]], true));
    p.sec(poly([[96, 0], [84, -1.6], [10, -2], [10, 2], [84, 1.6]]));
    p.glass('M82 0C76 -3.6 66 -4.8 56 -4.4L56 4.4C66 4.8 76 3.6 82 0Z');
    for (const y of [-4.8, 0, 4.8]) p.glow(7, y, 2.1);
  },
  // CORSAIR V12: stealth-faceted arrowhead with glowing magma veins and thrust-vector petals.
  jetCutter: (p) => {
    const facets: { pts: Pt[]; cls: string }[] = [
      { pts: [[117, 0], [94, 7.2], [66, 0]], cls: 'bg-f1' },
      { pts: [[94, 7.2], [68, 15.6], [40, 0], [66, 0]], cls: 'bg-f2' },
      { pts: [[68, 15.6], [36, 18.6], [14, 0], [40, 0]], cls: 'bg-f3' },
      { pts: [[36, 18.6], [10, 17.8], [4, 11], [4, 0], [14, 0]], cls: 'bg-f4' },
    ];
    for (const f of facets) {
      p.raw(poly(f.pts), `bg-hull ${f.cls}`);
      p.raw(poly(mir(f.pts)), `bg-hull ${f.cls} bg-under`);
    }
    for (const s of [-1, 1]) {
      p.pin(line([[94, s * 7.2], [66, 0]]) + line([[68, s * 15.6], [40, 0]]) + line([[36, s * 18.6], [14, 0]]));
      p.dark(poly([[10, s * 17.8], [2, s * 19.6], [0, s * 13.6], [4, s * 11]]));
      p.pin(line([[2, s * 19.6], [0, s * 13.6]]));
    }
    p.pin(line([[117, 0], [4, 0]]));
    p.glass(poly([[68, 0], [57, -5], [44, 0], [57, 5]]));
    p.glow(4, -5.6, 3); p.glow(4, 5.6, 3);
  },
  // SPECTRE APEX: 3-point hydroplane. Slim hull, detached forward sponsons, big tail plane.
  outrigger: (p) => {
    for (const s of [-1, 1]) {
      p.raw(line([[82, s * 4], [76, s * 14.6]]) + line([[64, s * 4.8], [62, s * 14.6]]), 'bg-strut');
      p.hull(outline([[108, 0], [96, 2.5], [80, 3.9], [62, 3.7], [52, 2.4]], true, s * 18));
      p.acc(outline([[104, 0], [94, 1.1], [82, 1.4], [70, 1.4]], true, s * 18));
    }
    p.hull(outline([[110, 0], [98, 2.2], [78, 4], [52, 5.4], [28, 6.4], [10, 6.8], [5, 6.4]], true));
    p.sec(poly([[104, 0], [88, -0.9], [8, -1.1], [8, 1.1], [88, 0.9]]));
    p.glass(ell(70, 0, 9.5, 3.4));
    p.dark(poly([[15, -23], [6, -24], [3, -21], [3, 21], [6, 24], [15, 23], [12, 10], [12, -10]]));
    p.pin(line([[15, -23], [6, -24], [3, -21]]) + line([[3, 21], [6, 24], [15, 23]]));
    p.glow(3, 0, 3);
  },
  // KRAKEN-9: twin-turbine heavy cyber-cat. Side nacelles on gantries, spinning intakes, afterburners.
  cyberCat: (p) => {
    for (const s of [-1, 1]) {
      p.dark(poly([[35, s * 9], [28, s * 9], [28, s * 14.6], [35, s * 14.6]]));
      p.dark(poly([[67, s * 9], [60, s * 9], [60, s * 14.6], [67, s * 14.6]]));
    }
    p.hull(outline([[110, 0], [100, 3.8], [84, 7.4], [60, 9.2], [30, 9.8], [10, 9.4], [5, 8.6]], true));
    p.sec(poly([[100, 0], [84, -2.2], [8, -2.8], [8, 2.8], [84, 2.2]]));
    p.glass(ell(75, 0, 10, 3.6));
    for (const s of [-1, 1]) {
      const cy = s * 18.2;
      p.hull(rrect(9, cy - 5.8, 80, 11.6, 5.8));
      p.sec(poly([[42, cy - 5.8], [58, cy - 5.8], [54, cy + 5.8], [38, cy + 5.8]]));
      p.seam(line([[26, cy - 5.8], [26, cy + 5.8]]) + line([[72, cy - 5.8], [72, cy + 5.8]]));
      p.dark(ell(87, cy, 2.8, 5.2));
      p.pin(line([[86, cy - 3.2], [88.6, cy - 3.2]]) + line([[85.6, cy], [89, cy]]) + line([[86, cy + 3.2], [88.6, cy + 3.2]]));
      p.glow(10, cy, 3.6);
    }
  },
  // APEX PHANTOM: needle hull with swept-forward hydrofoil wings.
  hydrofoil: (p) => {
    for (const s of [-1, 1]) {
      p.hull(poly([[72, s * 5.8], [100, s * 23], [93.5, s * 23.6], [38, s * 6.2]]));
      p.pin(line([[72, s * 5.8], [100, s * 23]]));
      p.sec(poly([[96, s * 23], [100, s * 23], [93.5, s * 23.6]]));
      p.hull(poly([[20, s * 6.4], [6, s * 14.4], [2.5, s * 13.6], [9, s * 6.6]]));
    }
    p.hull(outline([[117, 0], [106, 2], [88, 4.4], [62, 6.2], [34, 7], [12, 7], [5, 6.4]], true));
    p.acc(poly([[112, 0], [90, -1.2], [8, -1.8], [8, 1.8], [90, 1.2]]));
    p.glass(ell(76, 0, 11, 2.6));
    p.glow(4, 0, 3.2);
  },
  // MANTA: ray-shaped lifting body. Head horns, broad swept wings with folding tips, short twin-jet tail.
  manta: (p) => {
    const lead: Pt[] = [[100, 7], [88, 10], [72, 16], [56, 22.4], [44, 23.8]];
    const trail: Pt[] = [[44, 23.8], [45, 18], [38, 11.6], [24, 7.6], [6, 6.2]];
    const wing = (pts: readonly Pt[], s: number): Pt[] => pts.map(([x, y]): Pt => [x, s * y]);
    p.hull(
      `M${P([104, 0])}L${P([100, 7])}${curveTo(wing(lead, 1))}${curveTo(wing(trail, 1))}`
      + `L${P([6, -6.2])}${curveTo(rev(wing(trail, -1)))}${curveTo(rev(wing(lead, -1)))}Z`,
    );
    for (const s of [-1, 1]) {
      p.hull(`M100 ${s * 3.4}C108 ${s * 4} 114 ${s * 4.6} 117 ${s * 7}C110 ${s * 8.6} 104 ${s * 8.4} 99 ${s * 7.2}Z`);
      // the wingtips that fold up into fins
      p.acc(poly([[58, s * 21.8], [44, s * 23.8], [45, s * 18], [54, s * 17.4]]));
      p.seam(line([[62, s * 20], [40, s * 13]]));
      p.pin(smooth([[96, s * 7.4], [76, s * 12.4], [60, s * 18.4]]));
      p.sec(smooth([[90, s * 4.6], [70, s * 8], [52, s * 12], [30, s * 8], [46, s * 6], [70, s * 4], [90, s * 4.6]]) + 'Z');
      for (const x of [74, 68, 62]) p.seam(line([[x, s * 6.2], [x - 4, s * 9.2]]));
      p.dark(poly([[20, s * 2.2], [6, s * 2.4], [6, s * 5.6], [20, s * 5.2]]));
      p.glow(5, s * 4, 2.4);
    }
    p.glass('M92 0C86 -4.6 76 -5.2 68 -4C62 -3 60 -1.4 60 0C60 1.4 62 3 68 4C76 5.2 86 4.6 92 0Z');
    p.acc(poly([[58, 0], [44, -1.4], [4, -0.6], [2, 0], [4, 0.6], [44, 1.4]]));
  },
};

// ───────────────────────────── glyph factory ─────────────────────────────

let uid = 0;
const NS = 'bg';

function stops(parent: SVGElement, list: readonly (readonly [number, string])[]): void {
  for (const [offset, v] of list) {
    parent.appendChild(svg('stop', { offset: `${offset}%`, style: `stop-color:${v}` }));
  }
}

export function createHullGlyph(hull: GlyphKind, opts: GlyphOpts = {}): HullGlyph {
  const n = ++uid;
  const id = (k: string): string => `${NS}${n}${k}`;
  const root = svg('svg', {
    viewBox: GLYPH_VIEWBOX, class: opts.blueprint ? 'bg bg--bp' : 'bg', 'aria-hidden': 'true', focusable: 'false',
  });
  const defs = svg('defs');
  const vert = (k: string, list: readonly (readonly [number, string])[]): void => {
    const g = svg('linearGradient', { id: id(k), x1: 0, y1: 0, x2: 0, y2: 1 });
    stops(g, list);
    defs.appendChild(g);
  };
  vert('h', [[0, 'var(--p3)'], [30, 'var(--p1)'], [50, 'var(--p0)'], [70, 'var(--p1)'], [100, 'var(--p3)']]);
  vert('s', [[0, 'var(--s3)'], [50, 'var(--s0)'], [100, 'var(--s3)']]);
  vert('a', [[0, 'var(--a3)'], [50, 'var(--a0)'], [100, 'var(--a3)']]);
  const glass = svg('linearGradient', { id: id('g'), x1: 0, y1: 0, x2: 1, y2: 1 });
  stops(glass, [[0, '#4f7a99'], [38, '#142638'], [100, '#050b12']]);
  defs.appendChild(glass);
  const glow = svg('radialGradient', { id: id('w') });
  stops(glow, [[0, '#ffffff'], [30, 'var(--g)'], [100, 'var(--g)']]);
  const haloStops = svg('radialGradient', { id: id('o') });
  stops(haloStops, [[0, 'var(--g)'], [100, 'rgba(0,0,0,0)']]);
  defs.append(glow, haloStops);
  const wake = svg('linearGradient', { id: id('k'), x1: 1, y1: 0, x2: 0, y2: 0 });
  stops(wake, [[0, 'rgba(255,255,255,.55)'], [100, 'rgba(255,255,255,0)']]);
  defs.appendChild(wake);
  const sheen = svg('linearGradient', { id: id('i'), x1: 0, y1: 0, x2: 1, y2: 0.35 });
  stops(sheen, [[0, '#8a5cff'], [28, '#4fe8ff'], [52, '#ffe07a'], [76, '#ff6ad5'], [100, '#8a5cff']]);
  defs.appendChild(sheen);
  root.appendChild(defs);

  // wake trailing the stern (painted glyphs only; hidden by CSS in blueprint mode)
  const wakeG = svg('g', { class: 'bg-wake' });
  wakeG.append(
    svg('path', { d: 'M6 -8.5L-14 -16L-14 16L6 8.5Z', fill: `url(#${id('k')})`, opacity: 0.55 }),
    svg('path', { d: 'M5 -4.4L-14 -6.4M5 4.4L-14 6.4M5 0L-14 0', stroke: `url(#${id('k')})`, 'stroke-width': 0.9, 'stroke-linecap': 'round', fill: 'none' }),
  );
  const shadow = svg('g', { class: 'bg-shadow', transform: 'translate(1.6 3.4)' });
  const body = svg('g', { class: 'bg-body' });
  const lights = svg('g', { class: 'bg-lights' });
  root.append(wakeG, shadow, body, lights);

  const hullDs: string[] = [];
  const add = (d: string, cls: string, fill?: string): void => {
    const attrs: Record<string, string | number> = { d, class: cls };
    if (fill) attrs.fill = fill;
    body.appendChild(svg('path', attrs));
  };
  const painter: Painter = {
    hull(d) { hullDs.push(d); shadow.appendChild(svg('path', { d })); add(d, 'bg-hull', `url(#${id('h')})`); },
    sec(d) { add(d, 'bg-sec', `url(#${id('s')})`); },
    acc(d) { add(d, 'bg-acc', `url(#${id('a')})`); },
    dark(d) { add(d, 'bg-dark'); },
    glass(d) { add(d, 'bg-glass', `url(#${id('g')})`); },
    seam(d) { add(d, 'bg-seam'); },
    pin(d) { add(d, 'bg-pin'); },
    raw(d, cls) {
      if (cls.includes('bg-hull')) { hullDs.push(d); if (!cls.includes('bg-under')) shadow.appendChild(svg('path', { d })); }
      add(d, cls);
    },
    glow(cx, cy, r) {
      lights.appendChild(svg('circle', { cx, cy, r: r * 2.3, class: 'bg-halo', fill: `url(#${id('o')})` }));
      lights.appendChild(svg('circle', { cx, cy, r, class: 'bg-core', fill: `url(#${id('w')})` }));
    },
  };
  HULLS[hull](painter);
  body.appendChild(svg('path', { d: hullDs.join(''), class: 'bg-sheen', fill: `url(#${id('i')})` }));
  // blueprint centre-line + frame ticks
  if (opts.blueprint) {
    body.appendChild(svg('path', { d: 'M-12 0H118', class: 'bg-axis' }));
  }

  const style = root.style;
  const setLivery = (l: Livery, gold = false): void => {
    const v = (k: string, c: string): void => style.setProperty(k, c);
    v('--p0', lighten(l.primary, 0.26)); v('--p1', lighten(l.primary, 0.08)); v('--p2', l.primary);
    v('--p3', darken(l.primary, 0.22)); v('--p4', darken(l.primary, 0.42));
    v('--s0', lighten(l.secondary, 0.22)); v('--s2', l.secondary); v('--s3', darken(l.secondary, 0.34));
    v('--a0', lighten(l.accent, 0.2)); v('--a2', l.accent); v('--a3', darken(l.accent, 0.4));
    v('--g', l.glow);
    v('--irid', String(Math.max(0, Math.min(1, l.iridescence))));
    root.classList.toggle('is-gold', gold);
  };
  return {
    el: root,
    setLivery,
    setMuted(muted) { root.classList.toggle('bg--muted', muted); },
  };
}

export const GLYPH_CSS = /* css */ `
.bg { display: block; overflow: visible; width: 100%; height: 100%; }
.bg-wake { opacity: .8; }
.bg-shadow { fill: #000; opacity: .36; }
.bg-hull { stroke: rgba(255,255,255,.34); stroke-width: .55; stroke-linejoin: round; }
.bg-sec { stroke: rgba(0,0,0,.35); stroke-width: .4; }
.bg-acc { stroke: rgba(0,0,0,.4); stroke-width: .4; }
.bg-dark { fill: #0c131a; stroke: rgba(255,255,255,.18); stroke-width: .4; }
.bg-glass { stroke: rgba(255,255,255,.4); stroke-width: .5; }
.bg-seam { fill: none; stroke: rgba(0,0,0,.42); stroke-width: .6; stroke-linecap: round; }
.bg-pin { fill: none; stroke: var(--a2); stroke-width: .8; stroke-linecap: round; stroke-linejoin: round; opacity: .95; }
.bg-strut { fill: none; stroke: #131b24; stroke-width: 1.7; stroke-linecap: round; }
.bg-hazard { fill: none; stroke: var(--s2); stroke-width: 2.6; stroke-dasharray: 4.6 3.4; }
.bg-f1 { fill: var(--p0); } .bg-f2 { fill: var(--p1); } .bg-f3 { fill: var(--p3); } .bg-f4 { fill: var(--p4); }
.bg-under.bg-f1 { fill: var(--p1); } .bg-under.bg-f2 { fill: var(--p2); } .bg-under.bg-f3 { fill: var(--p4); } .bg-under.bg-f4 { fill: var(--p4); }
.bg-halo { opacity: .55; }
.bg-sheen { pointer-events: none; stroke: none; mix-blend-mode: screen; opacity: calc(var(--irid, 0) * .5); }
.bg.is-gold .bg-sheen { opacity: .55; }
.bg--muted { filter: grayscale(1) brightness(.56) contrast(1.08); opacity: .8; }
.bg--muted .bg-lights, .bg--muted .bg-wake { opacity: .25; }
/* blueprint (schematic panel): cyan line-art on the dark plate */
.bg--bp .bg-wake, .bg--bp .bg-shadow, .bg--bp .bg-lights, .bg--bp .bg-sheen { display: none; }
.bg--bp .bg-hull, .bg--bp .bg-sec, .bg--bp .bg-acc, .bg--bp .bg-dark { fill: rgba(25,227,255,.07); stroke: rgba(150,236,255,.92); stroke-width: .7; }
.bg--bp .bg-glass { fill: rgba(25,227,255,.22); stroke: rgba(190,246,255,.9); }
.bg--bp .bg-seam, .bg--bp .bg-strut { stroke: rgba(130,225,255,.5); stroke-width: .5; }
.bg--bp .bg-pin, .bg--bp .bg-hazard { stroke: rgba(255,178,26,.9); stroke-width: .6; stroke-dasharray: none; }
.bg--bp .bg-axis { fill: none; stroke: rgba(130,225,255,.4); stroke-width: .4; stroke-dasharray: 3 2.4; }
`;
