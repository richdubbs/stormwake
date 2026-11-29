/**
 * The STORMWAKE chrome emblem. Everything here is drawn from code, no fonts or images:
 *
 *  - GLYPHS: hand-built angular letterforms (polygons on a 100-unit cap-height grid).
 *  - layoutWord(): spacing, kerning, vertical stretch and the italic shear (pure, unit-tested).
 *  - buildFacets(): a real bevel. Every contour is inset and each edge gets a lit/unlit facet from the
 *    edge normal against a top-left light, so edges facing the "sky" shine and the others fall into shade.
 *  - createEmblem(): static SVG (underglow, dark outline, facets, multi-stop chrome face, gloss) plus a
 *    transparent canvas on top that paints the water-caustic reflection sweep clipped to the letters.
 *    The SVG never animates (it is rasterised once); only the small canvas is redrawn.
 */
import { el, svg } from '../kit/dom';
import { sweepEase } from './titleLogic';

export type Pt = readonly [number, number];

// ───────────────────────────── letterforms ─────────────────────────────

/** Flat [x0,y0,x1,y1,...] outlines on a 100-unit cap-height grid; first contour = outline, others = counters. */
interface GlyphDef { readonly w: number; readonly c: readonly (readonly number[])[] }

const GLYPHS: Readonly<Record<string, GlyphDef>> = {
  S: { w: 70, c: [[14, 0, 70, 0, 62, 18, 22, 18, 22, 41, 70, 41, 70, 86, 56, 100, 0, 100, 8, 82, 48, 82, 48, 59, 0, 59, 0, 14]] },
  T: { w: 80, c: [[10, 0, 80, 0, 70, 18, 51, 18, 51, 84, 37, 100, 29, 100, 29, 18, 0, 18]] },
  O: {
    w: 82, c: [
      [18, 0, 64, 0, 82, 16, 82, 84, 64, 100, 18, 100, 0, 84, 0, 16],
      [31, 18, 51, 18, 60, 26, 60, 74, 51, 82, 31, 82, 22, 74, 22, 26],
    ],
  },
  R: {
    w: 80, c: [
      [0, 0, 58, 0, 76, 18, 76, 44, 64, 60, 80, 100, 55, 100, 41, 62, 22, 62, 22, 100, 0, 100],
      [22, 18, 50, 18, 54, 22, 54, 40, 50, 44, 22, 44],
    ],
  },
  M: { w: 104, c: [[12, 0, 28, 0, 52, 38, 76, 0, 104, 0, 104, 100, 82, 100, 82, 40, 52, 82, 22, 40, 22, 100, 0, 100, 0, 12]] },
  W: { w: 122, c: [[0, 0, 24, 0, 37, 52, 50, 0, 72, 0, 85, 52, 98, 0, 122, 0, 98, 100, 74, 100, 61, 50, 48, 100, 24, 100]] },
  A: { w: 88, c: [[0, 100, 31, 0, 57, 0, 88, 100, 63, 100, 57, 80, 31, 80, 25, 100], [37, 62, 51, 62, 44, 39]] },
  K: { w: 86, c: [[0, 0, 22, 0, 22, 40, 56, 0, 84, 0, 46, 48, 86, 100, 58, 100, 22, 62, 22, 100, 0, 100]] },
  E: { w: 74, c: [[0, 0, 74, 0, 66, 18, 22, 18, 22, 41, 62, 41, 54, 59, 22, 59, 22, 82, 74, 82, 66, 100, 0, 100]] },
};

/** Extra advance (grid units) for letter pairs that look too loose or too tight. */
const KERN: Readonly<Record<string, number>> = { TO: -4, RM: 0, MW: -3, WA: -4, AK: 0, OR: 0 };

export const EMBLEM_WORD = 'STORMWAKE';
export const GRID_H = 100;
const STRETCH = 1.2;
const SHEAR = 0.25;
const GAP = 17;
export const CAP_H = GRID_H * STRETCH;

export interface Contour { readonly pts: Pt[]; readonly hole: boolean; readonly letter: number }
export interface EmblemLayout {
  readonly contours: Contour[];
  /** Tight bounds of every outline point. */
  readonly bounds: { x0: number; y0: number; x1: number; y1: number };
}

export function layoutWord(word: string = EMBLEM_WORD): EmblemLayout {
  const contours: Contour[] = [];
  let ox = 0;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (let i = 0; i < word.length; i++) {
    const g = GLYPHS[word[i]!];
    if (!g) continue;
    g.c.forEach((flat, ci) => {
      const pts: Pt[] = [];
      for (let k = 0; k < flat.length; k += 2) {
        const y = flat[k + 1]! * STRETCH;
        const x = ox + flat[k]! + SHEAR * (CAP_H - y);
        pts.push([x, y]);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      contours.push({ pts, hole: ci > 0, letter: i });
    });
    const next = word[i + 1];
    ox += g.w + GAP + (next ? KERN[word[i]! + next] ?? 0 : 0);
  }
  return { contours, bounds: { x0, y0, x1, y1 } };
}

// ───────────────────────────── polygon maths (pure) ─────────────────────────────

/** Shoelace sum / 2. Positive = clockwise on screen (y down). */
export function signedArea(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!; const b = pts[(i + 1) % pts.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/**
 * Offsets every edge of `pts` toward the MATERIAL side by `d` and returns one mitred vertex per
 * input vertex. For a solid outline that is inward; for a hole (material is outside the polygon) the
 * hole grows. Sharp corners are clamped to `maxMiter * d` so tips never spike.
 */
export function insetContour(pts: readonly Pt[], d: number, hole: boolean, maxMiter = 2.4): Pt[] {
  const n = pts.length;
  const cw = signedArea(pts) > 0;
  // Inward normal of an edge (dx,dy): clockwise polygons (y down) keep the interior on the right = (-dy, dx).
  const flip = (cw ? 1 : -1) * (hole ? -1 : 1);
  const nx: number[] = []; const ny: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!; const b = pts[(i + 1) % n]!;
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    nx.push((-dy / len) * flip); ny.push((dx / len) * flip);
  }
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n; // edge arriving at vertex i
    // Miter vector m satisfies m.n1 = m.n2 = d  =>  m = d (n1 + n2) / (1 + n1.n2).
    const c = nx[p]! * nx[i]! + ny[p]! * ny[i]!;
    const k = d / Math.max(1 + c, 1e-3);
    let mx = (nx[p]! + nx[i]!) * k; let my = (ny[p]! + ny[i]!) * k;
    const ml = Math.hypot(mx, my);
    const cap = maxMiter * d;
    if (ml > cap) { mx *= cap / ml; my *= cap / ml; }
    out.push([pts[i]![0] + mx, pts[i]![1] + my]);
  }
  return out;
}

export interface Facet { readonly pts: readonly [Pt, Pt, Pt, Pt]; readonly light: number }
/** Direction TOWARD the light (screen space, y down): up and slightly left. */
const LIGHT: Pt = (() => { const l = Math.hypot(-0.5, -0.85); return [-0.5 / l, -0.85 / l] as const; })();

/** One facet per outline edge between the outline and its inset ring; `light` in -1..1. */
export function buildFacets(c: Contour, d: number): { facets: Facet[]; inner: Pt[] } {
  const inner = insetContour(c.pts, d, c.hole);
  const n = c.pts.length;
  const cw = signedArea(c.pts) > 0;
  const flip = (cw ? 1 : -1) * (c.hole ? -1 : 1);
  const facets: Facet[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = c.pts[i]!; const b = c.pts[j]!;
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    // Material-side normal -> the facet faces the opposite way.
    const onx = -(-dy / len) * flip; const ony = -(dx / len) * flip;
    facets.push({ pts: [a, b, inner[j]!, inner[i]!], light: onx * LIGHT[0] + ony * LIGHT[1] });
  }
  return { facets, inner };
}

export const pathD = (pts: readonly Pt[]): string =>
  `M${pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`;

// ───────────────────────────── colour ─────────────────────────────

const BEVEL_STOPS: readonly (readonly [number, number, number, number])[] = [
  [-1, 5, 16, 30], [-0.45, 18, 52, 82], [0, 74, 130, 170], [0.45, 168, 220, 242], [1, 255, 255, 255],
];
/** Facet shade for a light value in -1..1 (deep navy -> steel -> white). */
export function bevelColor(light: number): string {
  const t = Math.max(-1, Math.min(1, light));
  for (let i = 1; i < BEVEL_STOPS.length; i++) {
    const a = BEVEL_STOPS[i - 1]!; const b = BEVEL_STOPS[i]!;
    if (t <= b[0]) {
      const f = (t - a[0]) / (b[0] - a[0]);
      return `rgb(${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)},${Math.round(a[3] + (b[3] - a[3]) * f)})`;
    }
  }
  return '#fff';
}

// ───────────────────────────── caustic texture ─────────────────────────────

let causticTex: HTMLCanvasElement | null = null;
let causticBuilding = false;
const causticWaiters: (() => void)[] = [];

/**
 * Tileable water-caustic network (iterated domain warp), computed once into an alpha texture: bright
 * cyan-white web lines on transparent. Built in small row chunks across a few timer ticks so showing
 * the title never hitches; `cb` runs when the texture exists (immediately if it already does).
 */
function whenCausticsReady(cb: (tex: HTMLCanvasElement) => void): void {
  if (causticTex) { cb(causticTex); return; }
  causticWaiters.push(() => cb(causticTex!));
  if (causticBuilding) return;
  causticBuilding = true;
  const N = 144;
  const c = document.createElement('canvas');
  c.width = N; c.height = N;
  const g = c.getContext('2d')!;
  const img = g.createImageData(N, N);
  const TAU = Math.PI * 2;
  const time = 23.7;
  const inten = 0.005;
  const ROWS_PER_TICK = 18;
  let y0 = 0;
  const work = (): void => {
    const y1 = Math.min(N, y0 + ROWS_PER_TICK);
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < N; x++) {
        const px = ((x / N) * TAU * 2) % TAU - 250;
        const py = ((y / N) * TAU * 2) % TAU - 250;
        let ix = px; let iy = py; let acc = 1;
        for (let n = 0; n < 5; n++) {
          const t = time * (1 - 3.5 / (n + 1));
          const nx = px + Math.cos(t - ix) + Math.sin(t + iy);
          const ny = py + Math.sin(t - iy) + Math.cos(t + ix);
          ix = nx; iy = ny;
          acc += 1 / Math.hypot((px * inten) / Math.sin(ix + t), (py * inten) / Math.cos(iy + t));
        }
        acc /= 5;
        const v = Math.pow(Math.abs(1.17 - Math.pow(acc, 1.4)), 8);
        const a = Math.max(0, Math.min(1, v * 1.9));
        const o = (y * N + x) * 4;
        img.data[o] = 200; img.data[o + 1] = 246; img.data[o + 2] = 255; img.data[o + 3] = Math.round(a * 255);
      }
    }
    y0 = y1;
    if (y0 < N) { setTimeout(work, 0); return; }
    g.putImageData(img, 0, 0);
    causticTex = c;
    causticBuilding = false;
    for (const w of causticWaiters.splice(0)) w();
  };
  setTimeout(work, 0);
}

// ───────────────────────────── the emblem element ─────────────────────────────

export interface EmblemArt {
  readonly el: HTMLElement;
  /** CSS size (reference px) of the whole emblem box. */
  readonly width: number;
  readonly height: number;
  /** Re-size the sweep canvas backing store (device px per reference px). */
  setPixelScale(ps: number): void;
  /** Paint the sweep canvas. `phase` 0..1 while a sweep crosses, <0 when idle (ambient shimmer only). */
  paint(phase: number, t: number): void;
  dispose(): void;
}

export const EMBLEM_CSS = /* css */ `
.sw-emblem { position: relative; pointer-events: none; }
.sw-emblem > svg, .sw-emblem > canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; overflow: visible; }
`;

const NS_ID = 'swe';
const BEVEL = 3.6;
const MARGIN = 40;

export function createEmblem(glyphWidthCss = 860): EmblemArt {
  const layout = layoutWord();
  const { x0, y0, x1, y1 } = layout.bounds;
  const vb = { x: x0 - MARGIN, y: y0 - MARGIN, w: x1 - x0 + MARGIN * 2, h: y1 - y0 + MARGIN * 2 };
  const scale = glyphWidthCss / (x1 - x0);
  const widthCss = vb.w * scale;
  const heightCss = vb.h * scale;

  const outlines = layout.contours.map((c) => pathD(c.pts)).join('');
  const facets: { pts: readonly Pt[]; light: number }[] = [];
  const faceRings: Pt[][] = [];
  for (const c of layout.contours) {
    const r = buildFacets(c, BEVEL);
    facets.push(...r.facets);
    faceRings.push(r.inner);
  }
  const faceD = faceRings.map((p) => pathD(p)).join('');
  const topY = y0; const botY = y1;
  const at = (f: number): number => topY + (botY - topY) * f;

  // ── static SVG ──────────────────────────────────────────────────────────────
  const stop = (o: number, c: string, a = 1): SVGElement => svg('stop', { offset: o, 'stop-color': c, 'stop-opacity': a });
  const chrome = svg('linearGradient', { id: `${NS_ID}-chrome`, gradientUnits: 'userSpaceOnUse', x1: 0, y1: topY, x2: 0, y2: botY },
    stop(0, '#ffffff'), stop(0.08, '#f1fbff'), stop(0.24, '#a9def6'), stop(0.38, '#58a8d4'), stop(0.475, '#1d5f8f'),
    stop(0.495, '#0a2c4a'), stop(0.505, '#020c18'), stop(0.56, '#08283f'), stop(0.66, '#136a8c'),
    stop(0.76, '#53b9c2'), stop(0.86, '#f6c97d'), stop(0.94, '#ffe9bf'), stop(1, '#ffffff'));
  const slashFill = svg('linearGradient', { id: `${NS_ID}-slash`, x1: 0, y1: 0, x2: 1, y2: 0 },
    stop(0, '#19e3ff', 0), stop(1, '#c9faff', 1));
  const slashFillR = svg('linearGradient', { id: `${NS_ID}-slashr`, x1: 1, y1: 0, x2: 0, y2: 0 },
    stop(0, '#19e3ff', 0), stop(1, '#c9faff', 1));
  const gloss = svg('linearGradient', { id: `${NS_ID}-gloss`, x1: 0, y1: 0, x2: 1, y2: 0 },
    stop(0, '#fff', 0), stop(0.5, '#fff', 0.55), stop(1, '#fff', 0));
  const glow = svg('filter', { id: `${NS_ID}-glow`, x: '-10%', y: '-70%', width: '120%', height: '240%' },
    svg('feGaussianBlur', { stdDeviation: 11 }));
  const shadow = svg('filter', { id: `${NS_ID}-shadow`, x: '-10%', y: '-40%', width: '120%', height: '200%' },
    svg('feGaussianBlur', { stdDeviation: 5 }));
  const faceClip = svg('clipPath', { id: `${NS_ID}-face` },
    svg('path', { d: faceD, 'clip-rule': 'evenodd' }));
  const defs = svg('defs', {}, chrome, slashFill, slashFillR, gloss, glow, shadow, faceClip);

  const facetG = svg('g', { 'stroke-linejoin': 'round', 'stroke-width': 0.5 });
  for (const f of facets) {
    const col = bevelColor(f.light);
    facetG.appendChild(svg('polygon', {
      points: f.pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' '), fill: col, stroke: col,
    }));
  }

  // Speed streaks either side of the wordmark: thin neon blades that fade out away from the letters.
  const slashes = svg('g', {});
  const streaks: readonly (readonly [number, number, number])[] = [[0.26, 190, 1], [0.5, 120, 0.85], [0.74, 70, 0.7]];
  for (const [yf, len, op] of streaks) {
    const y = y0 + CAP_H * yf;
    const th = 5.4;
    const sk = SHEAR * th;
    const left = SHEAR * (CAP_H - y) - 16;
    const right = x1 - SHEAR * y + 16;
    const lp = `${left - len + sk},${y - th / 2} ${left + sk},${y - th / 2} ${left},${y + th / 2} ${left - len},${y + th / 2}`;
    const rp = `${right + sk},${y - th / 2} ${right + len + sk},${y - th / 2} ${right + len},${y + th / 2} ${right},${y + th / 2}`;
    slashes.appendChild(svg('polygon', { points: lp, fill: `url(#${NS_ID}-slash)`, opacity: op }));
    slashes.appendChild(svg('polygon', { points: rp, fill: `url(#${NS_ID}-slashr)`, opacity: op }));
  }

  const glossBand = (cx: number, w: number, a: number): SVGElement =>
    svg('polygon', {
      points: `${cx + CAP_H * 0.9},${y0 - 4} ${cx + CAP_H * 0.9 + w},${y0 - 4} ${cx - 0.2 * CAP_H + w},${y1 + 4} ${cx - 0.2 * CAP_H},${y1 + 4}`,
      fill: `url(#${NS_ID}-gloss)`, opacity: a,
    });
  const glossG = svg('g', { 'clip-path': `url(#${NS_ID}-face)` },
    glossBand(x0 + (x1 - x0) * 0.16, 70, 0.5), glossBand(x0 + (x1 - x0) * 0.34, 16, 0.4),
    glossBand(x0 + (x1 - x0) * 0.62, 90, 0.4), glossBand(x0 + (x1 - x0) * 0.78, 14, 0.35));

  const root = svg('svg', {
    viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false',
  },
  defs,
  svg('g', { filter: `url(#${NS_ID}-glow)`, opacity: 0.85 },
    svg('path', { d: outlines, fill: '#19e3ff', stroke: '#19e3ff', 'stroke-width': 16, 'stroke-linejoin': 'round', 'fill-rule': 'evenodd' })),
  svg('g', { filter: `url(#${NS_ID}-shadow)`, opacity: 0.55, transform: 'translate(0 9)' },
    svg('path', { d: outlines, fill: '#000', stroke: '#000', 'stroke-width': 10, 'fill-rule': 'evenodd' })),
  slashes,
  svg('path', {
    d: outlines, fill: '#020a14', stroke: '#020a14', 'stroke-width': 8.5, 'stroke-linejoin': 'miter', 'stroke-miterlimit': 2.6,
    'fill-rule': 'evenodd',
  }),
  svg('path', { d: outlines, fill: 'none', stroke: 'rgba(120,235,255,.75)', 'stroke-width': 1.1, 'stroke-linejoin': 'miter', 'stroke-miterlimit': 2.6, 'fill-rule': 'evenodd' }),
  facetG,
  svg('path', { d: faceD, fill: `url(#${NS_ID}-chrome)`, 'fill-rule': 'evenodd' }),
  glossG,
  svg('path', { d: faceD, fill: 'none', stroke: 'rgba(255,255,255,.55)', 'stroke-width': 0.8, 'stroke-linejoin': 'miter', 'fill-rule': 'evenodd' }));

  // ── sweep canvas ───────────────────────────────────────────────────────────
  const canvas = el('canvas', { class: 'sw-emblem__sweep' });
  const scratch = document.createElement('canvas');
  const g = canvas.getContext('2d')!;
  const sg = scratch.getContext('2d')!;
  const glyphPath = new Path2D(layout.contours.map((c) => pathD(c.pts)).join(''));
  let cw = 0; let ch = 0; let ps = 1;
  const patA = { a: 0.5, b: 0, c: 0, d: 0.5, e: 0, f: 0 };
  const patB = { a: 0.34, b: 0, c: 0, d: 0.34, e: 0, f: 0 };
  let patternA: CanvasPattern | null = null;
  let patternB: CanvasPattern | null = null;

  let alive = true;
  whenCausticsReady((tex) => {
    if (!alive) return;
    patternA = sg.createPattern(tex, 'repeat');
    patternB = sg.createPattern(tex, 'repeat');
  });

  const setPixelScale = (s: number): void => {
    ps = Math.max(0.5, Math.min(2, s));
    const w = Math.max(2, Math.round(widthCss * ps));
    const h = Math.max(2, Math.round(heightCss * ps));
    if (w === cw && h === ch) return;
    cw = w; ch = h;
    canvas.width = scratch.width = w;
    canvas.height = scratch.height = h;
  };

  const designToPx = (): number => cw / vb.w;
  const setDesign = (c: CanvasRenderingContext2D): void => {
    const s = designToPx();
    c.setTransform(s, 0, 0, s, -vb.x * s, -vb.y * s);
  };

  /** Fill `rect` of the scratch canvas with two counter-drifting caustic layers, then mask them. */
  const causticLayer = (
    rx: number, ry: number, rw: number, rh: number, t: number, alpha: number,
    mask: (c: CanvasRenderingContext2D) => void,
  ): void => {
    if (!patternA || !patternB) return;
    setDesign(sg);
    sg.globalCompositeOperation = 'source-over';
    sg.globalAlpha = 1;
    sg.clearRect(rx, ry, rw, rh);
    patA.e = t * 11; patA.f = t * 6;
    patB.e = -t * 8; patB.f = t * 9 + 20;
    patternA.setTransform(patA);
    patternB.setTransform(patB);
    sg.fillStyle = patternA;
    sg.fillRect(rx, ry, rw, rh);
    sg.globalCompositeOperation = 'lighter';
    sg.globalAlpha = 0.9;
    sg.fillStyle = patternB;
    sg.fillRect(rx, ry, rw, rh);
    sg.globalAlpha = 1;
    sg.globalCompositeOperation = 'destination-in';
    mask(sg);
    sg.globalCompositeOperation = 'source-over';
    // Composite onto the main canvas in device space (the letter clip was set earlier and persists).
    const s = designToPx();
    const sx = Math.max(0, Math.floor((rx - vb.x) * s)); const sy = Math.max(0, Math.floor((ry - vb.y) * s));
    const sw = Math.min(cw - sx, Math.ceil(rw * s) + 1); const sh = Math.min(ch - sy, Math.ceil(rh * s) + 1);
    if (sw <= 0 || sh <= 0) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = alpha;
    g.drawImage(scratch, sx, sy, sw, sh, sx, sy, sw, sh);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  };

  const paint = (phase: number, t: number): void => {
    if (!cw) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, cw, ch);
    setDesign(g);
    g.save();
    g.clip(glyphPath, 'evenodd');

    // Ambient shimmer: caustic light drifting through the lower, "water-lit" half of the chrome.
    const ay0 = at(0.46);
    causticLayer(x0 - 20, ay0, x1 - x0 + 60, y1 - ay0 + 10, t, 0.3, (c) => {
      const gr = c.createLinearGradient(0, ay0, 0, y1);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.35, 'rgba(0,0,0,.55)'); gr.addColorStop(1, 'rgba(0,0,0,1)');
      c.fillStyle = gr; c.fillRect(x0 - 20, ay0, x1 - x0 + 60, y1 - ay0 + 10);
    });

    let flareX = 0;
    if (phase >= 0) {
      setDesign(g);
      const p = sweepEase(phase);
      const span = x1 - x0 + CAP_H * SHEAR + 360;
      const bx = x0 - 180 + span * p; // band centre at the baseline (it leans like the italics)
      const lean = SHEAR * 1.25;
      flareX = bx + lean * CAP_H * 0.9;
      const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, phase))); // in/out envelope
      const lw = 150;
      // Caustic web, concentrated around the band.
      causticLayer(bx - lw - 40, y0 - 6, lw * 2 + 40 + lean * CAP_H, CAP_H + 12, t * 1.6, 0.95 * (0.35 + 0.65 * fade), (c) => {
        c.save();
        c.transform(1, 0, -lean, 1, lean * y1, 0);
        const gr = c.createLinearGradient(bx - lw, 0, bx + lw, 0);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.3, 'rgba(0,0,0,.25)'); gr.addColorStop(0.5, 'rgba(0,0,0,1)');
        gr.addColorStop(0.7, 'rgba(0,0,0,.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr; c.fillRect(bx - lw, y0 - 8, lw * 2, CAP_H + 16);
        c.restore();
      });
      // The light band itself: a wide cyan halo with a hot white core and a thin echo behind it.
      setDesign(g);
      g.globalCompositeOperation = 'lighter';
      g.save();
      g.transform(1, 0, -lean, 1, lean * y1, 0);
      const band = (cx: number, hw: number, r: number, gg: number, b: number, a: number): void => {
        const gr = g.createLinearGradient(cx - hw, 0, cx + hw, 0);
        gr.addColorStop(0, `rgba(${r},${gg},${b},0)`); gr.addColorStop(0.5, `rgba(${r},${gg},${b},${a * fade})`);
        gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
        g.fillStyle = gr; g.fillRect(cx - hw, y0 - 8, hw * 2, CAP_H + 16);
      };
      band(bx, 130, 40, 200, 255, 0.5);
      band(bx, 46, 225, 252, 255, 0.95);
      band(bx - 78, 9, 255, 255, 255, 0.55);
      band(bx + 66, 5, 255, 255, 255, 0.4);
      g.restore();
      g.globalCompositeOperation = 'source-over';
    }
    g.restore();

    // Lens glint where the band crosses the top edge (outside the letter clip, so it can bloom past it).
    if (phase >= 0) {
      setDesign(g);
      const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, phase)));
      const fx = flareX; const fy = y0 + 2;
      g.globalCompositeOperation = 'lighter';
      const r = 26 * fade;
      const rg = g.createRadialGradient(fx, fy, 0, fx, fy, r);
      rg.addColorStop(0, `rgba(255,255,255,${0.9 * fade})`); rg.addColorStop(0.3, `rgba(150,240,255,${0.35 * fade})`);
      rg.addColorStop(1, 'rgba(25,227,255,0)');
      g.fillStyle = rg; g.fillRect(fx - r, fy - r, r * 2, r * 2);
      const arm = (len: number, thick: number): void => {
        const lg = g.createLinearGradient(fx - len, 0, fx + len, 0);
        lg.addColorStop(0, 'rgba(180,245,255,0)'); lg.addColorStop(0.5, `rgba(255,255,255,${0.95 * fade})`); lg.addColorStop(1, 'rgba(180,245,255,0)');
        g.fillStyle = lg; g.fillRect(fx - len, fy - thick / 2, len * 2, thick);
      };
      arm(70 * fade, 2.2);
      g.save();
      g.translate(fx, fy); g.rotate(Math.PI / 2); g.translate(-fx, -fy);
      arm(30 * fade, 1.6);
      g.restore();
      g.globalCompositeOperation = 'source-over';
    }
  };

  setPixelScale(1);
  const wrap = el('div', { class: 'sw-emblem', style: `width:${widthCss}px;height:${heightCss.toFixed(1)}px` }, root, canvas);
  return {
    el: wrap, width: widthCss, height: heightCss, setPixelScale, paint,
    dispose: () => { alive = false; wrap.remove(); cw = ch = 0; patternA = patternB = null; },
  };
}
