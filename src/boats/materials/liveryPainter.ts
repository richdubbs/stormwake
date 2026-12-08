/**
 * STORMWAKE livery painter. Procedurally paints the 3-panel livery atlas (see liveryAtlas.ts) with 2D canvas
 * calls: base coat + pearl banding, kind-specific stripe / swoosh / scale / vein / hazard layers, race number
 * badges, carbon vents, warning stencils, team insignia, craft name, panel seams, rivets and rub rails.
 *
 * COORDINATE MODEL. Every panel is painted in HULL METRES: `a` = metres from the bow along the hull
 * (0 = stem, L = transom) and `v` = metres across the panel (top panel: +v = starboard; flank panels: +v = up,
 * v = y in the rest frame). `begin(panel)` installs the matrix returned by liveryPanelMatrix(), so a 0.5 m
 * number is 0.5 m tall on every craft whatever the atlas resolution (pixels per metre differ per axis and per
 * panel: that is intentional, the 3D projection undoes it). Anything with a reading direction (text, numbers,
 * insignia) is drawn through `place()` which installs a READING FRAME (x right, y down, metres):
 *   - flank panels: x = canvas right (stern->bow on starboard, bow->stern on port), so text reads
 *     left-to-right on both flanks; the geometry drawn in hull frame is mirrored, the text is not.
 *   - top panel: the atlas is a mirrored plan view (bow at the left, starboard at the bottom), so the reading
 *     frame is the TRANSPOSE (x -> +starboard, y -> +stern): numbers read upright seen from BEHIND the boat
 *     looking forward (letters' up = toward the bow).
 * Everything is deterministic: a seeded PRNG (createRng) and no Date / Math.random.
 */
import * as THREE from 'three/webgpu';
import type { BoatSpec, Livery } from '../../core/types';
import { clamp, createRng, DEG, smoothstep } from '../../core/math';
import { CHAMPION_GOLD } from '../boatCatalog';
import { ATLAS_PANELS, atlasExtents, type AtlasExtents, type AtlasPanelId } from './liveryAtlas';
import type { LiveryKind, LiveryStyle } from './liveryStyle';
import { LIVERY_STYLES } from './liveryStyles';

// ───────────────────────────────── canvas context subset ─────────────────────────────────

type CtxMethods =
  | 'save' | 'restore' | 'setTransform' | 'transform' | 'translate' | 'rotate' | 'scale'
  | 'beginPath' | 'closePath' | 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'quadraticCurveTo' | 'arc' | 'rect'
  | 'fill' | 'stroke' | 'clip' | 'fillRect' | 'fillText' | 'strokeText' | 'measureText'
  | 'createLinearGradient' | 'createRadialGradient' | 'setLineDash';
type CtxProps =
  | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'miterLimit' | 'globalAlpha'
  | 'font' | 'textAlign' | 'textBaseline';
/** The minimal subset of CanvasRenderingContext2D the painter uses (also satisfied by OffscreenCanvasRenderingContext2D). */
export type PainterCtx = Pick<CanvasRenderingContext2D, CtxMethods | CtxProps>;

type Mat6 = readonly [number, number, number, number, number, number];
type Stops = ReadonlyArray<readonly [number, string]>;

// ───────────────────────────────── colour helpers ─────────────────────────────────

type RGB = readonly [number, number, number];
const hex2 = (n: number): string => {
  const v = n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
  return (v < 16 ? '0' : '') + v.toString(16);
};
function parse(c: string): RGB {
  let s = c.charAt(0) === '#' ? c.slice(1) : c;
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  const n = parseInt(s.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
export function mixColor(a: string, b: string, t: number): string {
  const x = parse(a), y = parse(b);
  return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
const mix = mixColor;
/** t > 0 lightens toward white, t < 0 darkens toward black. */
const shade = (c: string, t: number): string => (t >= 0 ? mix(c, '#ffffff', t) : mix(c, '#000000', -t));
const rgba = (c: string, a: number): string => {
  const [r, g, b] = parse(c);
  return `rgba(${r},${g},${b},${Math.round(a * 1000) / 1000})`;
};
const lin = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (c: string): number => { const [r, g, b] = parse(c); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
/** Rotate hue by `deg` degrees (cheap HSL round trip). */
function hueShift(c: string, deg: number): string {
  const [r8, g8, b8] = parse(c);
  const r = r8 / 255, g = g8 / 255, b = b8 / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  h = (((h + deg) % 360) + 360) % 360;
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ───────────────────────────────── palette ─────────────────────────────────

interface Pal {
  primary: string; secondary: string; accent: string; glow: string;
  ink: string; paper: string;
  /** primary is a light colour: dark discs / dark stencils. */
  light: boolean;
  antifoul: string; antifoulLo: string; rail: string;
  disc: string; discInk: string; ringA: string; ringB: string;
  /** colour used for stripes that must contrast with the primary */
  stripe: string;
  foil: Stops;
}

function buildPalette(lv: Livery, gold: boolean): Pal {
  const { primary, secondary, accent, glow } = lv;
  const light = lum(primary) > 0.5;
  const ink = mix('#06080d', primary, 0.06);
  const paper = gold ? '#fff7dc' : '#f6f8fc';
  const abase = light ? secondary : primary;
  let antifoul = mix(abase, '#03050a', lum(abase) > 0.3 ? 0.66 : 0.5);
  if (lum(antifoul) > 0.12) antifoul = mix(antifoul, '#03050a', 0.35);
  const antifoulLo = mix(antifoul, '#02030a', 0.55);
  const disc = light ? mix(ink, primary, 0.1) : paper;
  const discInk = light ? paper : ink;
  const contrast = (c: string, ref: string): number => Math.abs(lum(c) - lum(ref)) + 0.25 * Math.abs(lum(c) - lum(primary));
  let ringA = contrast(secondary, disc) >= contrast(accent, disc) ? secondary : accent;
  let ringB = ringA === secondary ? accent : secondary;
  let discC = disc, discInkC = discInk;
  if (gold) { ringA = '#e2b23a'; ringB = '#fff3c0'; discC = '#150f26'; discInkC = '#fff3c0'; }
  const stripe = Math.abs(lum(secondary) - lum(primary)) > 0.06 ? secondary : accent;
  return {
    primary, secondary, accent, glow, ink, paper, light, antifoul, antifoulLo,
    rail: mix(primary, '#000000', light ? 0.34 : 0.55),
    disc: discC, discInk: discInkC, ringA, ringB, stripe,
    foil: [[0, '#7a4e0c'], [0.18, '#f5d77a'], [0.34, '#c8901c'], [0.5, '#fff3b8'], [0.68, '#c38a1a'], [0.84, '#f0cc66'], [1, '#8a5a10']],
  };
}

// ───────────────────────────────── constants ─────────────────────────────────

const TAU = Math.PI * 2;
const SHEER = 0.62; // rub-rail line on the flanks (rest frame y)
const FONT = '"Impact","Haettenschweiler","Arial Narrow Bold","Bahnschrift","Arial Black","Inter","Liberation Sans","Helvetica Neue",Arial,sans-serif';
const CAP = 72; // cap height of FONT at 100px, approximately (all text is sized by cap height)

interface TextOpts {
  fill?: string; grad?: readonly [string, string];
  stroke?: string; strokeW?: number;
  shadow?: string; shadowD?: number;
  shear?: number; cond?: number; weight?: number;
  align?: 'left' | 'center' | 'right'; track?: number;
}
type Rect4 = readonly [number, number, number, number];

// ───────────────────────────────── panel matrices ─────────────────────────────────

/**
 * Matrix mapping HULL-FRAME panel coordinates to atlas pixels for a W x H atlas.
 *  top   : (a = metres from bow, v = x starboard +)  ->  px = a*W/L,  py = H*(y0 + h*(x+hw)/(2hw))
 *  flanks: (a = metres from bow, v = y up)           ->  starboard px = W - a*W/L (bow RIGHT), port px = a*W/L (bow LEFT)
 * Derived from the same constants as atlasUV() (the tests check both agree).
 */
export function liveryPanelMatrix(panel: AtlasPanelId, W: number, H: number, spec: Pick<BoatSpec, 'length' | 'beam'>): Mat6 {
  const e = atlasExtents(spec.length, spec.beam);
  const r = ATLAS_PANELS[panel];
  const sx = W / e.length;
  const py0 = r.y0 * H, ph = r.h * H;
  if (panel === 'top') return [sx, 0, 0, ph / (2 * e.halfWidth), 0, py0 + ph / 2];
  const sy = ph / (e.yTop - e.yBottom);
  return panel === 'port'
    ? [sx, 0, 0, -sy, 0, py0 + e.yTop * sy]
    : [-sx, 0, 0, -sy, W, py0 + e.yTop * sy];
}

/** READING frame (x right, y down, metres) -> hull frame, origin placed at hull (a, v). */
export function liveryReadingMatrix(panel: AtlasPanelId, a: number, v: number): Mat6 {
  if (panel === 'top') return [0, 1, 1, 0, a, v];
  return panel === 'port' ? [1, 0, 0, -1, a, v] : [-1, 0, 0, -1, a, v];
}

// ───────────────────────────────── the painter ─────────────────────────────────

class Painter {
  readonly c: PainterCtx;
  readonly W: number;
  readonly H: number;
  readonly spec: BoatSpec;
  readonly style: LiveryStyle;
  readonly lv: Livery;
  readonly gold: boolean;
  readonly e: AtlasExtents;
  readonly L: number;
  readonly hw: number;
  readonly hi: boolean;
  readonly pal: Pal;
  readonly rng: () => number;
  readonly mats: Record<AtlasPanelId, Mat6>;
  readonly kind: LiveryKind;
  readonly wlY: number;
  panel: AtlasPanelId = 'top';
  isTop = true;
  /** occupied flank rectangles [a0, y0, a1, y1] so stencils / insignia do not collide */
  taken: Rect4[] = [];

  constructor(c: PainterCtx, W: number, H: number, spec: BoatSpec, lv: Livery, gold: boolean, style: LiveryStyle) {
    this.c = c; this.W = W; this.H = H; this.spec = spec; this.lv = lv; this.gold = gold; this.style = style;
    this.e = atlasExtents(spec.length, spec.beam);
    this.L = this.e.length; this.hw = this.e.halfWidth;
    this.hi = W >= 1536;
    this.pal = buildPalette(lv, gold);
    this.kind = style.kind;
    this.wlY = style.waterlineY ?? -0.05;
    this.rng = createRng((hashStr(lv.name) ^ Math.imul(spec.roster, 0x9e3779b1) ^ Math.imul((style.seed ?? 0) + 1, 0x85ebca6b) ^ (gold ? 0x51ed270b : 0)) >>> 0);
    this.mats = {
      top: liveryPanelMatrix('top', W, H, spec),
      starboard: liveryPanelMatrix('starboard', W, H, spec),
      port: liveryPanelMatrix('port', W, H, spec),
    };
  }

  // ─────────────── frame handling ───────────────

  begin(panel: AtlasPanelId): void {
    const c = this.c, r = ATLAS_PANELS[panel];
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.beginPath();
    c.rect(0, r.y0 * this.H, this.W, r.h * this.H);
    c.clip();
    const m = this.mats[panel];
    c.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    this.panel = panel;
    this.isTop = panel === 'top';
    this.taken.length = 0;
  }
  end(): void { this.c.restore(); }

  /** Run `fn` in the READING frame (x right, y down, metres) with origin at hull (a, v). */
  place(a: number, v: number, fn: () => void, rot = 0): void {
    const c = this.c, m = liveryReadingMatrix(this.panel, a, v);
    c.save();
    c.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (rot) c.rotate(rot);
    fn();
    c.restore();
  }

  /** Hull frame vertical extent helpers. */
  wl(a: number): number { return this.wlY + 0.07 * (1 - a / this.L); }
  /** Planform half-width fraction (0..1) of a generic hull at fractional length f, used to keep deck decals on the hull. */
  planform(f: number): number { return (0.14 + 0.86 * smoothstep(0, 0.44, f)) * (1 - 0.05 * smoothstep(0.86, 1, f)); }
  reserve(a0: number, y0: number, a1: number, y1: number): void { this.taken.push([Math.min(a0, a1), Math.min(y0, y1), Math.max(a0, a1), Math.max(y0, y1)]); }
  free(a0: number, y0: number, a1: number, y1: number, pad = 0.04): boolean {
    for (const t of this.taken) if (a1 + pad > t[0] && a0 - pad < t[2] && y1 + pad > t[1] && y0 - pad < t[3]) return false;
    return true;
  }

  // ─────────────── small drawing helpers (hull or local frame, caller's choice) ───────────────

  lg(x0: number, y0: number, x1: number, y1: number, stops: Stops): CanvasGradient {
    const g = this.c.createLinearGradient(x0, y0, x1, y1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }
  rg(x: number, y: number, r0: number, r1: number, stops: Stops): CanvasGradient {
    const g = this.c.createRadialGradient(x, y, r0, x, y, r1);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    return g;
  }
  path(pts: ArrayLike<number>, close = true): void {
    const c = this.c;
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i + 1 < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    if (close) c.closePath();
  }
  fillP(pts: ArrayLike<number>, style: string | CanvasGradient): void { this.path(pts); this.c.fillStyle = style; this.c.fill(); }
  strokeP(pts: ArrayLike<number>, style: string | CanvasGradient, w: number, close = false, cap: CanvasLineCap = 'butt'): void {
    const c = this.c;
    this.path(pts, close);
    c.strokeStyle = style; c.lineWidth = w; c.lineCap = cap; c.lineJoin = 'round';
    c.stroke();
  }
  rectF(a0: number, v0: number, a1: number, v1: number, style: string | CanvasGradient): void {
    this.c.fillStyle = style; this.c.fillRect(a0, v0, a1 - a0, v1 - v0);
  }
  line(a0: number, v0: number, a1: number, v1: number, w: number, col: string | CanvasGradient, cap: CanvasLineCap = 'butt'): void {
    const c = this.c;
    c.beginPath(); c.moveTo(a0, v0); c.lineTo(a1, v1);
    c.strokeStyle = col; c.lineWidth = w; c.lineCap = cap; c.stroke();
  }
  circle(x: number, y: number, r: number, style: string | CanvasGradient): void {
    const c = this.c;
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = style; c.fill();
  }
  /** Rounded rectangle path (no ctx.roundRect dependency). */
  rrPath(x: number, y: number, w: number, h: number, r: number): void {
    const c = this.c, rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y); c.quadraticCurveTo(x + w, y, x + w, y + rr);
    c.lineTo(x + w, y + h - rr); c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    c.lineTo(x + rr, y + h); c.quadraticCurveTo(x, y + h, x, y + h - rr);
    c.lineTo(x, y + rr); c.quadraticCurveTo(x, y, x + rr, y);
    c.closePath();
  }
  clipPoly(pts: ArrayLike<number>): void { this.c.save(); this.path(pts); this.c.clip(); }
  unclip(): void { this.c.restore(); }
  /** Topsides band polygon (waterline -> sheer) over [a0, a1]. */
  topsides(a0 = -0.5, a1 = this.L + 0.5, yTop = SHEER): number[] {
    return [a0, this.wl(a0), a1, this.wl(a1), a1, yTop, a0, yTop];
  }

  /** Cubic Bezier point / tangent helpers. */
  bez(p: ReadonlyArray<readonly [number, number]>, t: number): [number, number, number, number] {
    const u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
    const d0 = 3 * u * u, d1 = 6 * u * t, d2 = 3 * t * t;
    return [
      b0 * p[0][0] + b1 * p[1][0] + b2 * p[2][0] + b3 * p[3][0],
      b0 * p[0][1] + b1 * p[1][1] + b2 * p[2][1] + b3 * p[3][1],
      d0 * (p[1][0] - p[0][0]) + d1 * (p[2][0] - p[1][0]) + d2 * (p[3][0] - p[2][0]),
      d0 * (p[1][1] - p[0][1]) + d1 * (p[2][1] - p[1][1]) + d2 * (p[3][1] - p[2][1]),
    ];
  }
  /** Tapered ribbon polygon along a cubic Bezier. `w(t)` = full width, `off` = lateral offset. */
  ribbon(p: ReadonlyArray<readonly [number, number]>, w: (t: number) => number, off = 0, n = 30): number[] {
    const left: number[] = [], right: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, q = this.bez(p, t);
      const len = Math.hypot(q[2], q[3]) || 1;
      const nx = -q[3] / len, ny = q[2] / len, hwid = w(t) / 2;
      left.push(q[0] + nx * (off + hwid), q[1] + ny * (off + hwid));
      right.push(q[0] + nx * (off - hwid), q[1] + ny * (off - hwid));
    }
    const out = left;
    for (let i = right.length - 2; i >= 0; i -= 2) out.push(right[i], right[i + 1]);
    return out;
  }
  bezPts(p: ReadonlyArray<readonly [number, number]>, n = 24): number[] {
    const o: number[] = [];
    for (let i = 0; i <= n; i++) { const q = this.bez(p, i / n); o.push(q[0], q[1]); }
    return o;
  }
  /** Soft neon / plasma line: wide faint passes + bright core. */
  glowLine(pts: ArrayLike<number>, col: string, w: number, close = false): void {
    const hot = mix(col, '#ffffff', 0.55);
    this.strokeP(pts, rgba(col, 0.1), w * 7, close, 'round');
    this.strokeP(pts, rgba(col, 0.2), w * 3.6, close, 'round');
    this.strokeP(pts, rgba(col, 0.55), w * 1.9, close, 'round');
    this.strokeP(pts, hot, w, close, 'round');
  }
  glowDot(x: number, y: number, r: number, col: string): void {
    this.circle(x, y, r * 4.5, this.rg(x, y, 0, r * 4.5, [[0, rgba(col, 0.55)], [0.4, rgba(col, 0.18)], [1, rgba(col, 0)]]));
    this.circle(x, y, r, mix(col, '#ffffff', 0.7));
  }

  /** Diagonal bar fill inside a polygon: c1 background, c2 bars of width `bw`, bars at `angleDeg`. */
  hazardFill(pts: number[], angleDeg: number, bw: number, c1: string, c2: string, phase = 0): void {
    const c = this.c;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    this.clipPoly(pts);
    this.rectF(x0 - 0.1, y0 - 0.1, x1 + 0.1, y1 + 0.1, c1);
    const R = Math.hypot(x1 - x0, y1 - y0) / 2 + bw;
    c.translate((x0 + x1) / 2, (y0 + y1) / 2);
    c.rotate(angleDeg * DEG);
    c.beginPath();
    for (let k = -R + phase; k < R; k += bw * 2) c.rect(-R, k, R * 2, bw);
    c.fillStyle = c2; c.fill();
    this.unclip();
  }

  /** Dark groove + light lip, a panel seam. */
  seam(a0: number, v0: number, a1: number, v1: number, w = 0.012, strength = 1): void {
    const hz = Math.abs(a1 - a0) > Math.abs(v1 - v0);
    const o = w * 1.1;
    this.line(a0, v0, a1, v1, w, rgba('#000000', 0.5 * strength));
    this.line(hz ? a0 : a0 + o, hz ? v0 + o : v0, hz ? a1 : a1 + o, hz ? v1 + o : v1, w * 0.6, rgba('#ffffff', 0.2 * strength));
  }
  rivets(pts: ArrayLike<number>, r = 0.014): void {
    if (!this.hi) return;
    const c = this.c;
    c.beginPath();
    for (let i = 0; i + 1 < pts.length; i += 2) { c.moveTo(pts[i] + r, pts[i + 1]); c.arc(pts[i], pts[i + 1], r, 0, TAU); }
    c.fillStyle = rgba('#000000', 0.55); c.fill();
    c.beginPath();
    for (let i = 0; i + 1 < pts.length; i += 2) { c.moveTo(pts[i] + r * 0.45, pts[i + 1] + r * 0.2); c.arc(pts[i] - r * 0.15, pts[i + 1] + r * 0.2, r * 0.45, 0, TAU); }
    c.fillStyle = rgba('#ffffff', 0.5); c.fill();
  }
  rivetRow(a0: number, v0: number, a1: number, v1: number, step: number, r = 0.014): void {
    const n = Math.max(1, Math.floor(Math.hypot(a1 - a0, v1 - v0) / step));
    const pts: number[] = [];
    for (let i = 0; i <= n; i++) pts.push(a0 + ((a1 - a0) * i) / n, v0 + ((v1 - v0) * i) / n);
    this.rivets(pts, r);
  }
  /** Twill carbon weave patch (batched, hero detail only; otherwise a flat dark patch). */
  carbon(a0: number, v0: number, a1: number, v1: number, cell = 0.032, tint = '#000000', amt = 0.08): void {
    const c = this.c;
    this.rectF(a0, v0, a1, v1, mix('#0a0b0e', tint, amt));
    if (!this.hi) return;
    const na = Math.min(220, Math.ceil((a1 - a0) / cell)), nv = Math.min(120, Math.ceil((v1 - v0) / cell));
    const ca = (a1 - a0) / na, cv = (v1 - v0) / nv;
    c.beginPath();
    for (let j = 0; j < nv; j++) for (let i = 0; i < na; i++) if (((i + j) & 3) < 2) c.rect(a0 + i * ca, v0 + j * cv, ca, cv);
    c.fillStyle = rgba(mix('#3c4048', tint, amt * 3), 0.8); c.fill();
    c.beginPath();
    for (let j = 0; j < nv; j++) for (let i = 0; i < na; i++) if (((i + j) & 3) === 2) c.rect(a0 + i * ca, v0 + j * cv, ca, cv * 0.5);
    c.fillStyle = rgba(mix('#7a808c', tint, amt * 3), 0.35); c.fill();
  }

  // ─────────────── text ───────────────

  private fontStr(o: TextOpts): string { return `${o.weight ?? 800} 100px ${FONT}`; }
  /** Width in metres that `text(str, ...)` would take at cap height `size`. */
  textW(str: string, size: number, o: TextOpts = {}): number {
    const c = this.c, k = size / CAP, cond = o.cond ?? 1;
    c.save();
    c.font = this.fontStr(o);
    const tr = (o.track ?? 0) / (k * cond);
    let w = 0;
    if (tr === 0) w = c.measureText(str).width;
    else { const ch = Array.from(str); for (const s of ch) w += c.measureText(s).width; w += tr * (ch.length - 1); }
    c.restore();
    return w * k * cond;
  }
  /** Draw text in the current (reading) frame; returns the width in metres. Cap height = `size` metres. */
  text(str: string, x: number, y: number, size: number, o: TextOpts = {}): number {
    const c = this.c, k = size / CAP, cond = o.cond ?? 1, sh = o.shear ?? 0;
    c.save();
    c.translate(x, y);
    c.scale(k * cond, k);
    if (sh) c.transform(1, 0, -sh, 1, 0, 0);
    c.font = this.fontStr(o);
    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    const tr = (o.track ?? 0) / (k * cond);
    const chars = tr === 0 ? [str] : Array.from(str);
    const ws = chars.map((s) => c.measureText(s).width);
    let w = tr * (chars.length - 1);
    for (const q of ws) w += q;
    const x0 = o.align === 'center' ? -w / 2 : o.align === 'right' ? -w : 0;
    const base = CAP / 2;
    const draw = (stroke: boolean, dx: number, dy: number): void => {
      let px = x0 + dx;
      for (let i = 0; i < chars.length; i++) {
        if (stroke) c.strokeText(chars[i], px, base + dy); else c.fillText(chars[i], px, base + dy);
        px += ws[i] + tr;
      }
    };
    if (o.shadow) { c.fillStyle = o.shadow; const d = o.shadowD ?? 0.03; draw(false, d / (k * cond), d / k); }
    if (o.stroke) {
      c.lineJoin = 'round'; c.miterLimit = 2;
      c.lineWidth = (o.strokeW ?? 0.04) / k; c.strokeStyle = o.stroke;
      draw(true, 0, 0);
    }
    c.fillStyle = o.grad ? this.lg(0, -CAP / 2, 0, CAP / 2, [[0, o.grad[0]], [1, o.grad[1]]]) : (o.fill ?? '#ffffff');
    draw(false, 0, 0);
    c.restore();
    return w * k * cond;
  }

  // ─────────────── insignia (procedural paths, unit box [-1,1]^2, y down; drawn in the CURRENT frame) ───────────────

  insignia(kind: NonNullable<LiveryStyle['insignia']>, r: number, A: string, B: string, ink: string): void {
    const c = this.c;
    c.save();
    c.scale(r, r);
    c.lineJoin = 'round'; c.lineCap = 'round'; c.miterLimit = 2;
    const gA = this.lg(0, -1, 0, 1, [[0, shade(A, 0.3)], [0.5, A], [1, shade(A, -0.28)]]);
    const gB = this.lg(0, -1, 0, 1, [[0, shade(B, 0.25)], [1, shade(B, -0.25)]]);
    const done = (fill: string | CanvasGradient, lw = 0.07): void => {
      c.strokeStyle = ink; c.lineWidth = lw * 2; c.stroke();
      c.fillStyle = fill; c.fill();
    };
    const poly = (pts: number[], fill: string | CanvasGradient, lw = 0.07): void => { this.path(pts); done(fill, lw); };
    switch (kind) {
      case 'shield': {
        const sh = (k: number): void => {
          c.beginPath();
          c.moveTo(-0.82 * k, -0.9 * k); c.lineTo(0.82 * k, -0.9 * k); c.lineTo(0.82 * k, 0.05 * k);
          c.quadraticCurveTo(0.82 * k, 0.72 * k, 0, 1.04 * k);
          c.quadraticCurveTo(-0.82 * k, 0.72 * k, -0.82 * k, 0.05 * k);
          c.closePath();
        };
        sh(1); done(gA);
        sh(0.76); c.fillStyle = mix(ink, B, 0.18); c.fill();
        poly([-0.52, -0.1, 0, -0.52, 0.52, -0.1, 0.52, 0.16, 0, -0.26, -0.52, 0.16], gA, 0.03);
        poly([-0.52, 0.28, 0, -0.14, 0.52, 0.28, 0.52, 0.52, 0, 0.1, -0.52, 0.52], gB, 0.03);
        break;
      }
      case 'wing': {
        for (const s of [-1, 1]) {
          for (let k = 3; k >= 0; k--) {
            c.beginPath();
            c.moveTo(s * 0.16, 0.02 + 0.2 * k);
            c.quadraticCurveTo(s * 0.62, -0.46 + 0.2 * k, s * (1.04 - 0.11 * k), -0.78 + 0.34 * k);
            c.quadraticCurveTo(s * 0.7, -0.1 + 0.22 * k, s * 0.16, 0.26 + 0.2 * k);
            c.closePath();
            done(k % 2 ? gB : gA, 0.05);
          }
        }
        poly([0, -0.42, 0.26, 0.1, 0, 0.62, -0.26, 0.1], gA, 0.06);
        poly([0, -0.2, 0.12, 0.1, 0, 0.4, -0.12, 0.1], gB, 0.0);
        break;
      }
      case 'wave': {
        c.beginPath();
        c.moveTo(-0.98, 0.3);
        c.bezierCurveTo(-0.98, -0.5, -0.4, -1.0, 0.35, -0.9);
        c.bezierCurveTo(0.84, -0.84, 1.0, -0.42, 0.82, -0.1);
        c.bezierCurveTo(0.66, -0.46, 0.42, -0.5, 0.26, -0.36);
        c.bezierCurveTo(0.58, -0.1, 0.36, 0.28, -0.12, 0.3);
        c.closePath();
        done(gA);
        for (let i = 0; i < 2; i++) {
          c.beginPath();
          const y0 = 0.58 + i * 0.32;
          c.moveTo(-0.98, y0);
          c.bezierCurveTo(-0.6, y0 - 0.3, -0.3, y0 - 0.3, 0, y0);
          c.bezierCurveTo(0.3, y0 + 0.3, 0.6, y0 + 0.3, 0.98, y0);
          c.strokeStyle = ink; c.lineWidth = 0.3; c.stroke();
          c.strokeStyle = i ? B : A; c.lineWidth = 0.17; c.stroke();
        }
        break;
      }
      case 'bolt': {
        poly([0.3, -1.04, -0.66, 0.14, -0.1, 0.14, -0.34, 1.04, 0.7, -0.22, 0.1, -0.22, 0.5, -1.04], gA, 0.07);
        poly([0.22, -0.7, -0.34, 0.0, 0.0, 0.0, -0.14, 0.66, 0.4, -0.14, 0.06, -0.14, 0.32, -0.7], gB, 0.0);
        break;
      }
      case 'skull': {
        for (const s of [-1, 1]) { // crossbones
          const ends: ReadonlyArray<readonly [number, number]> = [[-0.95 * s, -0.72], [0.95 * s, 0.95]];
          c.beginPath(); c.moveTo(ends[0][0], ends[0][1]); c.lineTo(ends[1][0], ends[1][1]);
          c.strokeStyle = ink; c.lineWidth = 0.4; c.stroke();
          c.strokeStyle = B; c.lineWidth = 0.22; c.stroke();
          for (const q of ends) { c.beginPath(); c.arc(q[0], q[1], 0.17, 0, TAU); done(B, 0.05); }
        }
        c.beginPath();
        c.moveTo(-0.66, -0.08);
        c.bezierCurveTo(-0.66, -0.9, 0.66, -0.9, 0.66, -0.08);
        c.bezierCurveTo(0.66, 0.22, 0.46, 0.3, 0.44, 0.46);
        c.lineTo(0.44, 0.72); c.lineTo(-0.44, 0.72); c.lineTo(-0.44, 0.46);
        c.bezierCurveTo(-0.46, 0.3, -0.66, 0.22, -0.66, -0.08);
        c.closePath();
        done(gA);
        for (const s of [-1, 1]) { c.beginPath(); c.arc(s * 0.27, -0.06, 0.2, 0, TAU); c.fillStyle = ink; c.fill(); this.glowDot(s * 0.27, -0.06, 0.07, this.lv.glow); }
        poly([0, 0.12, 0.1, 0.36, -0.1, 0.36], ink, 0.01);
        c.beginPath();
        for (const x of [-0.26, -0.09, 0.09, 0.26]) { c.moveTo(x, 0.5); c.lineTo(x, 0.72); }
        c.strokeStyle = ink; c.lineWidth = 0.05; c.stroke();
        break;
      }
      case 'crown': {
        const px = [-0.92, -0.46, 0, 0.46, 0.92], py = [-0.5, -0.68, -0.96, -0.68, -0.5];
        const pts: number[] = [-0.86, 0.34];
        for (let i = 0; i < 5; i++) { pts.push(px[i], py[i]); if (i < 4) pts.push((px[i] + px[i + 1]) / 2, -0.08); }
        pts.push(0.86, 0.34);
        poly(pts, gA);
        poly([-0.86, 0.34, 0.86, 0.34, 0.9, 0.78, -0.9, 0.78], gB, 0.07);
        for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(px[i], py[i] - 0.04, 0.12, 0, TAU); done(i === 2 ? gB : gA, 0.04); }
        for (const x of [-0.5, 0, 0.5]) { poly([x, 0.44, x + 0.1, 0.56, x, 0.68, x - 0.1, 0.56], this.lv.glow, 0.02); }
        break;
      }
      case 'trident': {
        c.beginPath();
        c.moveTo(-0.66, -0.52); c.lineTo(-0.66, -0.02); c.quadraticCurveTo(-0.66, 0.42, 0, 0.42);
        c.quadraticCurveTo(0.66, 0.42, 0.66, -0.02); c.lineTo(0.66, -0.52);
        c.strokeStyle = ink; c.lineWidth = 0.36; c.stroke();
        c.strokeStyle = A; c.lineWidth = 0.18; c.stroke();
        c.beginPath(); c.moveTo(0, 1.0); c.lineTo(0, -0.7);
        c.strokeStyle = ink; c.lineWidth = 0.4; c.stroke();
        c.strokeStyle = A; c.lineWidth = 0.22; c.stroke();
        poly([-0.66, -1.0, -0.88, -0.5, -0.66, -0.6, -0.44, -0.5], gA, 0.05);
        poly([0, -1.1, -0.24, -0.58, 0, -0.68, 0.24, -0.58], gA, 0.05);
        poly([0.66, -1.0, 0.88, -0.5, 0.66, -0.6, 0.44, -0.5], gA, 0.05);
        poly([-0.28, 0.72, 0.28, 0.72, 0.22, 0.86, -0.22, 0.86], gB, 0.04);
        break;
      }
      case 'manta': { // seen from above: two head horns, broad swept wings, a whip tail
        c.beginPath();
        c.moveTo(-0.18, -0.5);
        c.quadraticCurveTo(-0.38, -0.72, -0.24, -1.0);
        c.quadraticCurveTo(-0.08, -0.76, -0.09, -0.54);
        c.quadraticCurveTo(0, -0.48, 0.09, -0.54);
        c.quadraticCurveTo(0.08, -0.76, 0.24, -1.0);
        c.quadraticCurveTo(0.38, -0.72, 0.18, -0.5);
        c.bezierCurveTo(0.5, -0.46, 0.82, -0.24, 1.06, 0.18);
        c.bezierCurveTo(0.68, 0.08, 0.34, 0.18, 0.14, 0.52);
        c.quadraticCurveTo(0.06, 0.74, 0, 1.06);
        c.quadraticCurveTo(-0.06, 0.74, -0.14, 0.52);
        c.bezierCurveTo(-0.34, 0.18, -0.68, 0.08, -1.06, 0.18);
        c.bezierCurveTo(-0.82, -0.24, -0.5, -0.46, -0.18, -0.5);
        c.closePath();
        done(gA);
        for (const s of [-1, 1]) {
          for (let k = 0; k < 3; k++) { // gill slits
            c.beginPath(); c.moveTo(s * 0.13, -0.22 + 0.16 * k); c.lineTo(s * (0.42 - 0.07 * k), -0.14 + 0.16 * k);
            c.strokeStyle = ink; c.lineWidth = 0.13; c.stroke();
            c.strokeStyle = B; c.lineWidth = 0.065; c.stroke();
          }
          this.glowDot(s * 0.17, -0.38, 0.06, this.lv.glow);
        }
        break;
      }
      case 'serpent': {
        const n = 26, pts: number[] = [];
        for (let i = 0; i <= n; i++) { const t = i / n; pts.push(0.62 * Math.sin(t * TAU * 1.1 + 0.5) * (0.55 + 0.45 * t), -0.78 + 1.7 * t); }
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < n; i++) {
            const w = 0.34 * (1 - 0.82 * (i / n)) * (pass ? 0.58 : 1);
            c.beginPath(); c.moveTo(pts[i * 2], pts[i * 2 + 1]); c.lineTo(pts[i * 2 + 2], pts[i * 2 + 3]);
            c.strokeStyle = pass ? (i % 2 ? B : gA) : ink; c.lineWidth = pass ? w : w + 0.16; c.stroke();
          }
        }
        const hx = pts[0], hy = pts[1];
        poly([hx - 0.3, hy + 0.12, hx, hy - 0.34, hx + 0.3, hy + 0.12, hx + 0.16, hy + 0.3, hx - 0.16, hy + 0.3], gA, 0.06);
        for (const s of [-1, 1]) { c.beginPath(); c.arc(hx + s * 0.11, hy - 0.02, 0.055, 0, TAU); c.fillStyle = this.lv.glow; c.fill(); }
        c.beginPath(); c.moveTo(hx, hy - 0.34); c.lineTo(hx - 0.06, hy - 0.6); c.moveTo(hx, hy - 0.34); c.lineTo(hx + 0.06, hy - 0.6);
        c.strokeStyle = B; c.lineWidth = 0.05; c.stroke();
        break;
      }
    }
    c.restore();
  }

  // ─────────────── number badge ───────────────

  private discPath(shape: 'round' | 'hex' | 'plate' | 'diamond', r: number): void {
    const c = this.c;
    if (shape === 'round') { c.beginPath(); c.arc(0, 0, r, 0, TAU); return; }
    if (shape === 'plate') { this.rrPath(-r * 1.22, -r * 0.92, r * 2.44, r * 1.84, r * 0.3); return; }
    if (shape === 'hex') {
      const p: number[] = [];
      for (let i = 0; i < 6; i++) p.push(Math.cos(i * 1.0472 + 0.5236) * r * 1.12, Math.sin(i * 1.0472 + 0.5236) * r * 1.0);
      this.path(p); return;
    }
    this.path([0, -r * 1.12, r * 1.2, 0, 0, r * 1.12, -r * 1.2, 0]);
  }

  /** Race number in a badge at hull (a, v); `size` = digit cap height (m). Returns the badge radius. */
  numberBadge(a: number, v: number, size: number, shape: 'round' | 'hex' | 'plate' | 'diamond', wings: boolean): number {
    const str = this.spec.raceNumber, pal = this.pal;
    const R = size * 0.8;
    const tw1 = this.textW(str, size, { weight: 900 });
    const cond = clamp((shape === 'plate' ? 1.9 : 1.12) * size / Math.max(0.01, tw1), 0.5, 0.92);
    this.place(a, v, () => {
      const c = this.c;
      c.save();
      if (wings) {
        for (const s of [-1, 1]) {
          const x0 = s * R * 0.7, x1 = s * R * 2.05, hh = R * 0.2;
          for (const [grow, col] of [[0.1, pal.ink], [0, pal.ringA]] as const) {
            this.fillP([x0, -hh - grow, x1, -hh - grow - R * 0.1, x1 + s * R * 0.12, 0, x1, hh + grow + R * 0.1, x0, hh + grow], col);
          }
          this.line(x0, 0, x1 - s * R * 0.1, 0, R * 0.07, pal.ringB);
        }
      }
      this.discPath(shape, R * 1.07); c.translate(0.02, 0.03); c.fillStyle = rgba('#000000', 0.35); c.fill(); c.translate(-0.02, -0.03);
      this.discPath(shape, R * 1.07); c.fillStyle = pal.ink; c.fill();
      this.discPath(shape, R * 1.0); c.fillStyle = this.lg(0, -R, 0, R, [[0, shade(pal.ringA, 0.25)], [1, shade(pal.ringA, -0.25)]]); c.fill();
      this.discPath(shape, R * 0.9); c.fillStyle = pal.ink; c.fill();
      this.discPath(shape, R * 0.86);
      c.fillStyle = this.lg(0, -R, 0, R, [[0, shade(pal.disc, pal.light ? 0.12 : 0.0)], [1, shade(pal.disc, pal.light ? -0.05 : -0.18)]]);
      c.fill();
      this.discPath(shape, R * 0.78); c.strokeStyle = rgba(pal.ringB, 0.9); c.lineWidth = R * 0.028; c.stroke();
      this.text(str, 0, R * 0.02, size, {
        grad: [shade(pal.discInk, 0.12), shade(pal.discInk, -0.14)], stroke: pal.ringA, strokeW: size * 0.1,
        shadow: rgba('#000000', 0.4), shadowD: size * 0.05, shear: 0.17, cond, weight: 900, align: 'center',
      });
      c.restore();
    });
    return R;
  }

  // ─────────────── vents ───────────────

  /** Carbon vent group centred at hull (a, v): `count` slits of length `len` stacked along v. */
  ventGroup(a: number, v: number, count: number, len: number, skew: number): void {
    const c = this.c, pal = this.pal, pitch = 0.064, hgt = 0.036;
    const Hh = count * pitch + 0.06, Ww = len + 0.18;
    this.rrPath(a - Ww / 2 - 0.02, v - Hh / 2 - 0.02, Ww + 0.04, Hh + 0.04, 0.05);
    c.fillStyle = rgba('#000000', 0.55); c.fill();
    this.rrPath(a - Ww / 2, v - Hh / 2, Ww, Hh, 0.045);
    c.fillStyle = this.lg(a, v + Hh / 2, a, v - Hh / 2, [[0, '#14161a'], [1, '#2b2f37']]); c.fill();
    c.strokeStyle = rgba(pal.paper, 0.4); c.lineWidth = 0.008; c.stroke();
    if (this.hi) this.carbon(a - Ww / 2 + 0.02, v - Hh / 2 + 0.02, a + Ww / 2 - 0.02, v + Hh / 2 - 0.02, 0.026);
    const glowy = this.kind === 'veins' || this.kind === 'chrome' || this.kind === 'racing';
    for (let i = 0; i < count; i++) {
      const y = v - Hh / 2 + 0.03 + pitch * (i + 0.5);
      const x0 = a - len / 2, x1 = a + len / 2;
      const p = [x0, y - hgt / 2, x1, y - hgt / 2 + skew, x1, y + hgt / 2 + skew, x0, y + hgt / 2];
      this.fillP(p, '#020306');
      this.line(x0 + 0.02, y + hgt / 2, x1 - 0.02, y + hgt / 2 + skew, 0.008, rgba(pal.paper, 0.45));
      this.line(x0 + 0.03, y - hgt / 2 + 0.006, x1 - 0.03, y - hgt / 2 + 0.006 + skew, 0.008, rgba(pal.glow, glowy ? 0.8 : 0.4));
    }
  }

  // ─────────────── stencils ───────────────

  /** Direction (+1/-1) of the BOW along the reading x axis; top panel returns 0 (bow is local -y). */
  bowDir(): number { return this.panel === 'starboard' ? 1 : this.panel === 'port' ? -1 : 0; }

  private warnTriangle(x: number, y: number, s: number): void {
    const c = this.c;
    this.fillP([x, y - s * 0.62, x + s * 0.62, y + s * 0.5, x - s * 0.62, y + s * 0.5], '#ffcc00');
    this.strokeP([x, y - s * 0.62, x + s * 0.62, y + s * 0.5, x - s * 0.62, y + s * 0.5], '#111111', s * 0.12, true);
    this.line(x, y - s * 0.22, x, y + s * 0.12, s * 0.12, '#111111', 'round');
    c.beginPath(); c.arc(x, y + s * 0.32, s * 0.07, 0, TAU); c.fillStyle = '#111111'; c.fill();
  }
  /** Measure a stencil item (metres): [width, height]. */
  stencilSize(str: string, h: number, variant: 'plate' | 'bare' | 'warn' | 'box'): [number, number] {
    const tw = this.textW(str, h, { weight: 700, track: h * 0.16 });
    const pad = variant === 'bare' ? 0 : h * 0.7;
    return [tw + pad * 2 + (variant === 'warn' ? h * 1.7 : 0), h + (variant === 'bare' ? 0 : h * 0.9)];
  }
  /** Draw a stencil centred at the origin of the CURRENT reading frame. */
  stencil(str: string, h: number, variant: 'plate' | 'bare' | 'warn' | 'box', onDark: boolean): void {
    const c = this.c, pal = this.pal;
    const [w, hh] = this.stencilSize(str, h, variant);
    const track = h * 0.16;
    if (variant === 'bare') {
      this.text(str, 0, 0, h, { weight: 700, track, align: 'center', fill: onDark ? rgba(pal.paper, 0.78) : rgba(pal.ink, 0.78) });
      return;
    }
    const x0 = -w / 2, y0 = -hh / 2;
    if (variant === 'plate') {
      this.rrPath(x0, y0, w, hh, h * 0.25); c.fillStyle = rgba(pal.paper, 0.92); c.fill();
      this.rrPath(x0 + h * 0.12, y0 + h * 0.12, w - h * 0.24, hh - h * 0.24, h * 0.18); c.strokeStyle = rgba(pal.ink, 0.8); c.lineWidth = h * 0.08; c.stroke();
      this.text(str, 0, 0, h, { weight: 700, track, align: 'center', fill: pal.ink });
    } else if (variant === 'box') {
      this.rrPath(x0, y0, w, hh, h * 0.2); c.fillStyle = rgba(pal.ink, 0.72); c.fill();
      this.rrPath(x0 + h * 0.1, y0 + h * 0.1, w - h * 0.2, hh - h * 0.2, h * 0.14); c.strokeStyle = rgba(pal.paper, 0.8); c.lineWidth = h * 0.07; c.stroke();
      this.text(str, 0, 0, h, { weight: 700, track, align: 'center', fill: pal.paper });
    } else {
      this.rrPath(x0, y0, w, hh, h * 0.25); c.fillStyle = '#101113'; c.fill();
      this.rrPath(x0 + h * 0.1, y0 + h * 0.1, w - h * 0.2, hh - h * 0.2, h * 0.18); c.strokeStyle = '#ffcc00'; c.lineWidth = h * 0.08; c.stroke();
      this.warnTriangle(x0 + h * 1.15, 0, h * 1.0);
      this.text(str, h * 0.85, 0, h, { weight: 700, track, align: 'center', fill: '#ffcc00' });
    }
  }
  /** Chevron arrows >>> (pointing along local +x when dir > 0) at the origin of the current frame. */
  arrows(n: number, h: number, dir: number, col: string, vertical = false): void {
    const c = this.c;
    c.save();
    if (vertical) c.rotate(dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    else if (dir < 0) c.scale(-1, 1);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * h * 0.8;
      this.strokeP([x - h * 0.28, -h * 0.5, x + h * 0.28, 0, x - h * 0.28, h * 0.5], col, h * 0.2, false, 'round');
    }
    c.restore();
  }
  /** Barcode with caption, centred at origin. */
  barcode(h: number, onDark: boolean): void {
    const c = this.c, col = onDark ? this.pal.paper : this.pal.ink, w = h * 5.2;
    let x = -w / 2;
    c.beginPath();
    while (x < w / 2 - h * 0.1) {
      const bw = h * (0.05 + this.rng() * 0.14);
      c.rect(x, -h * 0.5, bw, h);
      x += bw + h * (0.05 + this.rng() * 0.12);
    }
    c.fillStyle = rgba(col, 0.82); c.fill();
  }

  // ─────────────── base coats ───────────────

  /** Pearl banding, iridescent wash and metallic flake over the whole current panel (hull frame). */
  coatEffects(a0: number, v0: number, a1: number, v1: number): void {
    const c = this.c, pal = this.pal, lv = this.lv, rng = this.rng;
    const span = Math.max(a1 - a0, v1 - v0);
    const pearl = lv.metalness > 0.5 || this.kind === 'pearl' ? 1 : 0.6;
    // broad soft sheen blobs
    for (let k = 0; k < 4; k++) {
      const cx = a0 + rng() * (a1 - a0), cy = v0 + rng() * (v1 - v0), r = span * (0.16 + rng() * 0.18);
      const bright = k % 2 === 0;
      c.fillStyle = this.rg(cx, cy, 0, r, [[0, rgba(bright ? '#ffffff' : '#000000', (bright ? 0.12 : 0.1) * pearl)], [1, rgba(bright ? '#ffffff' : '#000000', 0)]]);
      c.fillRect(a0, v0, a1 - a0, v1 - v0);
    }
    // iridescent colour-travel wash (pastel pearl hues keyed to the livery)
    if (lv.iridescence > 0.02) {
      const amt = (this.gold ? 0.07 : 0.1) + (this.gold ? 0.12 : 0.2) * lv.iridescence;
      const h1 = mix(lv.primary, hueShift(lv.accent, -40), 0.6), h2 = mix(lv.primary, hueShift(lv.glow, 140), 0.6), h3 = mix(lv.primary, hueShift(lv.accent, 90), 0.6);
      const stops: Stops = [[0, rgba(h1, 0)], [0.22, rgba(h1, amt)], [0.42, rgba(h3, amt * 0.7)], [0.62, rgba(h2, amt)], [0.82, rgba(h1, amt * 0.7)], [1, rgba(h2, 0)]];
      c.fillStyle = this.lg(a0, v1, a1, v0, stops);
      c.fillRect(a0, v0, a1 - a0, v1 - v0);
    }
    // metal flake
    if (this.hi && lv.flake > 0.04) {
      const n = Math.floor(lv.flake * 520);
      c.beginPath();
      for (let i = 0; i < n; i++) { const s = 0.008 + rng() * 0.016; c.rect(a0 + rng() * (a1 - a0), v0 + rng() * (v1 - v0), s, s); }
      c.fillStyle = rgba(pal.light ? '#ffffff' : mix(lv.primary, '#ffffff', 0.7), pal.light ? 0.5 : 0.3); c.fill();
      c.beginPath();
      for (let i = 0; i < n / 2; i++) { const s = 0.008 + rng() * 0.014; c.rect(a0 + rng() * (a1 - a0), v0 + rng() * (v1 - v0), s, s); }
      c.fillStyle = rgba('#000000', 0.22); c.fill();
    }
  }

  baseTop(): void {
    const c = this.c, pal = this.pal, L = this.L, hw = this.hw;
    c.fillStyle = this.lg(0, -hw, 0, hw, [
      [0, shade(pal.primary, -0.26)], [0.2, shade(pal.primary, -0.08)], [0.42, shade(pal.primary, 0.06)],
      [0.5, shade(pal.primary, 0.1)], [0.58, shade(pal.primary, 0.06)], [0.8, shade(pal.primary, -0.08)], [1, shade(pal.primary, -0.26)],
    ]);
    c.fillRect(-0.5, -hw - 0.5, L + 1, hw * 2 + 1);
    // bow / stern shading along the hull
    c.fillStyle = this.lg(0, 0, L, 0, [[0, rgba('#000000', 0.2)], [0.12, rgba('#000000', 0)], [0.9, rgba('#000000', 0)], [1, rgba('#000000', 0.22)]]);
    c.fillRect(-0.5, -hw - 0.5, L + 1, hw * 2 + 1);
    this.coatEffects(0, -hw, L, hw);
  }

  baseFlank(): void {
    const c = this.c, pal = this.pal, L = this.L, yT = this.e.yTop, yB = this.e.yBottom, wl0 = this.wl(0), wl1 = this.wl(L);
    // topsides + coaming
    c.fillStyle = this.lg(0, yT, 0, wl1, [
      [0, shade(pal.primary, 0.1)], [0.3, shade(pal.primary, 0.04)], [0.55, pal.primary], [0.85, shade(pal.primary, -0.1)], [1, shade(pal.primary, -0.2)],
    ]);
    c.fillRect(-0.5, yB - 0.2, L + 1, yT - yB + 0.4);
    this.coatEffects(0, wl1, L, yT);
    // antifoul below the waterline break
    const below = [-0.5, wl0 + 0.0, 0, wl0, L, wl1, L + 0.5, wl1, L + 0.5, yB - 0.3, -0.5, yB - 0.3];
    this.fillP(below, this.lg(0, wl1, 0, yB, [[0, pal.antifoul], [1, pal.antifoulLo]]));
    c.fillStyle = this.lg(0, 0, L, 0, [[0, rgba('#000000', 0.2)], [0.5, rgba('#000000', 0)], [1, rgba('#000000', 0.12)]]);
    c.fillRect(-0.5, yB - 0.3, L + 1, wl1 - yB + 0.3);
    // boot-topping stripe + waterline highlight
    const boot = this.kind === 'veins' || this.kind === 'chrome' ? pal.accent : (lum(pal.secondary) < 0.06 && lum(pal.primary) < 0.1 ? pal.accent : pal.secondary);
    this.fillP([-0.5, this.wl(-0.5), L + 0.5, this.wl(L + 0.5), L + 0.5, this.wl(L + 0.5) + 0.035, -0.5, this.wl(-0.5) + 0.035], boot);
    this.fillP([-0.5, this.wl(-0.5) + 0.035, L + 0.5, this.wl(L + 0.5) + 0.035, L + 0.5, this.wl(L + 0.5) + 0.05, -0.5, this.wl(-0.5) + 0.05], rgba('#000000', 0.5));
    this.line(-0.5, this.wl(-0.5) - 0.006, L + 0.5, this.wl(L + 0.5) - 0.006, 0.01, rgba('#ffffff', 0.3));
    // rub rail
    this.fillP([-0.5, SHEER, L + 0.5, SHEER, L + 0.5, SHEER + 0.075, -0.5, SHEER + 0.075], this.lg(0, SHEER + 0.075, 0, SHEER, [[0, shade(pal.rail, 0.18)], [0.5, pal.rail], [1, shade(pal.rail, -0.3)]]));
    this.line(-0.5, SHEER + 0.077, L + 0.5, SHEER + 0.077, 0.008, rgba('#ffffff', 0.4));
    this.line(-0.5, SHEER - 0.004, L + 0.5, SHEER - 0.004, 0.008, rgba('#000000', 0.55));
  }

  // ─────────────── kind layers ───────────────

  /** Foil gradient strip along `a` (hull frame) used by gold trims. */
  foilGrad(a0: number, a1: number): CanvasGradient { return this.lg(a0, 0, a1, 0, this.pal.foil); }
  foilGradV(v0: number, v1: number): CanvasGradient { return this.lg(0, v0, 0, v1, this.pal.foil); }

  /** Pin-striped edge: a coloured line plus a hair line, along a polyline. */
  pin(pts: number[], col: string, w: number, hair = true): void {
    this.strokeP(pts, rgba('#000000', 0.35), w * 1.6);
    this.strokeP(pts, col, w);
    if (hair) {
      const off: number[] = [];
      for (let i = 0; i < pts.length; i += 2) off.push(pts[i], pts[i + 1] + (this.isTop ? w * 1.9 : -w * 1.9));
      this.strokeP(off, rgba(this.pal.paper, 0.7), w * 0.3);
    }
  }

  // racing ───────────────────────────────────────────
  racing(): void {
    const { L, hw, pal, style } = this;
    const sw = style.stripeWidth ?? 0.2, gap = style.stripeGap ?? 0.05, rake = Math.tan((style.stripeAngleDeg ?? 24) * DEG);
    const S = pal.stripe, Pn = pal.accent;
    const sgrad = (y0: number, y1: number): CanvasGradient => this.lg(0, y1, 0, y0, [[0, shade(S, 0.22)], [0.5, S], [1, shade(S, -0.22)]]);
    if (this.isTop) {
      for (const s of [-1, 1]) {
        const b0 = s * gap * 0.9, b1 = s * (gap * 0.9 + sw * 1.55);
        this.rectF(-0.5, Math.min(b0, b1), L + 0.5, Math.max(b0, b1), this.lg(0, b0, 0, b1, [[0, shade(S, 0.12)], [0.5, S], [1, shade(S, -0.2)]]));
        const bp = s * (gap * 0.9 + sw * 1.55 + 0.045);
        this.line(-0.5, bp, L + 0.5, bp, 0.03, Pn);
        this.line(-0.5, bp + s * 0.06, L + 0.5, bp + s * 0.06, 0.012, rgba(pal.paper, 0.85));
      }
      // stern cross block + chevron
      const a0 = L * 0.9;
      this.fillP([a0 + 0.35, -hw - 0.2, L + 0.4, -hw - 0.2, L + 0.4, hw + 0.2, a0 + 0.35, hw + 0.2, a0 - 0.1, 0], sgrad(-hw, hw));
      this.strokeP([a0 + 0.35, -hw - 0.2, a0 - 0.1, 0, a0 + 0.35, hw + 0.2], Pn, 0.03);
      // deck edge lines
      for (const s of [-1, 1]) {
        const pts: number[] = [];
        for (let f = 0.3; f <= 0.96; f += 0.04) pts.push(f * L, s * hw * this.planform(f) * 0.88);
        this.strokeP(pts, S, 0.07, false, 'round');
        this.strokeP(pts.map((q, i) => (i % 2 ? q - s * 0.075 : q)), Pn, 0.015);
      }
      // bow chevron stack
      for (let i = 0; i < 3; i++) {
        const a = 0.115 * L + i * 0.5;
        this.strokeP([a + 0.35, -0.5 * hw * this.planform(a / L), a, 0, a + 0.35, 0.5 * hw * this.planform(a / L)], i === 1 ? Pn : S, 0.09 - i * 0.012, false, 'round');
      }
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.3), yT = SHEER + 0.04;
    const aBot = L * 0.275, aTop = aBot - rake * (yT - wl) * 1.4;
    // bow wedge
    this.fillP([-0.6, this.wl(-0.6) - 0.1, aBot, wl - 0.1, aTop, yT, -0.6, yT], sgrad(wl, yT));
    this.strokeP([aBot + 0.07, wl - 0.1, aTop + 0.07, yT], Pn, 0.032);
    this.strokeP([aBot + 0.14, wl - 0.1, aTop + 0.14, yT], rgba(pal.paper, 0.85), 0.012);
    // main stripe + pins
    const y0 = 0.4, y1 = y0 + sw, aT0 = L * 0.8, aT1 = aT0 + sw * rake * 1.6;
    this.fillP([aTop * 0.5 + aBot * 0.5, y0, aT0, y0, aT1, y1, aTop * 0.5 + aBot * 0.5, y1], sgrad(y0, y1));
    this.fillP([aTop + 0.2, y0 - gap - 0.025, aT0 - 0.15, y0 - gap - 0.025, aT0 - 0.15 + 0.04, y0 - gap, aTop + 0.2, y0 - gap], Pn);
    this.line(aBot + 0.25, y0 - gap - 0.09, aT0 - 0.55, y0 - gap - 0.09, 0.012, rgba(S, 0.9));
    this.line(aBot + 0.15, y1 + 0.03, aT1 - 0.1, y1 + 0.03, 0.012, rgba(pal.paper, 0.75));
    // carbon-gold trim under the stripe
    this.carbon(aBot + 0.3, y0 - gap - 0.185, aT0 - 0.7, y0 - gap - 0.115, 0.03, Pn);
    this.line(aBot + 0.3, y0 - gap - 0.115, aT0 - 0.7, y0 - gap - 0.115, 0.01, Pn);
    // lower sword
    this.fillP([aBot + 0.2, wl - 0.1, L * 0.74, wl - 0.1, L * 0.74, wl, aBot + 0.6, wl + 0.17, aBot + 0.2, wl + 0.17], S);
    this.line(aBot + 0.2, wl + 0.205, aBot + 0.6, wl + 0.205, 0.016, Pn);
    // stern block
    const sb0 = L * 0.9;
    this.fillP([sb0, wl - 0.1, L + 0.6, wl - 0.1, L + 0.6, yT, sb0 - rake * (yT - wl) * 1.0, yT], sgrad(wl, yT));
    this.strokeP([sb0 - 0.08, wl - 0.1, sb0 - 0.08 - rake * (yT - wl), yT], Pn, 0.03);
    this.strokeP([sb0 - 0.17, wl - 0.1, sb0 - 0.17 - rake * (yT - wl), yT], rgba(pal.paper, 0.85), 0.011);
    this.unclip();
    this.reserve(0, wl - 0.1, aBot + 0.15, SHEER); this.reserve(aBot, 0.2, aT1, 0.64); this.reserve(aBot + 0.2, wl - 0.1, L * 0.75, wl + 0.2); this.reserve(sb0 - 0.7, wl - 0.1, L, SHEER);
  }

  // swoosh ───────────────────────────────────────────
  swoosh(): void {
    const { L, hw, pal, style } = this;
    const sw = style.stripeWidth ?? 0.3, gap = style.stripeGap ?? 0.04, rise = Math.tan((style.stripeAngleDeg ?? 12) * DEG);
    const S = pal.stripe, D = pal.accent, G = pal.glow;
    const taper = (peak: number, bias = 0.75) => (t: number): number => peak * Math.max(0, Math.sin(Math.PI * Math.pow(t, bias))) ** 0.9;
    const stack = (p: ReadonlyArray<readonly [number, number]>, w: number): void => {
      this.fillP(this.ribbon(p, taper(w), 0), this.lg(p[0][0], 0, p[3][0], 0, [[0, shade(S, 0.1)], [0.6, S], [1, shade(S, -0.12)]]));
      this.fillP(this.ribbon(p, taper(w * 0.5), w / 2 + gap + 0.04), D);
      this.fillP(this.ribbon(p, taper(w * 0.12), w / 2 + gap + 0.04 + w * 0.26 + 0.045), G);
      this.fillP(this.ribbon(p, taper(w * 0.2), -(w / 2 + gap + 0.03)), rgba(S, 0.95));
    };
    if (this.isTop) {
      for (const s of [-1, 1]) {
        const p: ReadonlyArray<readonly [number, number]> = [[0.03 * L, s * 0.04], [0.28 * L, s * 0.05 * hw], [0.42 * L, s * 0.8 * hw], [1.02 * L, s * 0.62 * hw]];
        stack(p, sw * 1.05);
        const q: ReadonlyArray<readonly [number, number]> = [[0.2 * L, s * 0.88 * hw], [0.5 * L, s * 0.86 * hw], [0.75 * L, s * 0.5 * hw], [1.02 * L, s * 0.3 * hw]];
        this.fillP(this.ribbon(q, taper(sw * 0.45), 0), S);
        this.fillP(this.ribbon(q, taper(sw * 0.14), sw * 0.38), G);
      }
      // sun disc on the engine deck
      const cx = L * 0.96, r = hw * 0.34;
      this.rg(cx, 0, 0, r, [[0, '#fff'], [1, '#fff']]);
      for (let i = 0; i < 9; i++) {
        const ang = Math.PI * (0.5 + (i + 0.5) / 9), w = 0.05;
        this.fillP([cx + Math.cos(ang) * r * 0.5, Math.sin(ang) * r * 0.5, cx + Math.cos(ang - w) * r * 2.1, Math.sin(ang - w) * r * 2.1, cx + Math.cos(ang + w) * r * 2.1, Math.sin(ang + w) * r * 2.1], rgba(G, 0.55));
      }
      this.circle(cx, 0, r * 0.42, G);
      this.circle(cx, 0, r * 0.3, S);
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.5);
    const A: ReadonlyArray<readonly [number, number]> = [[0.0, wl + 0.05], [0.3 * L, wl - 0.15], [0.6 * L, 0.5 + rise], [1.04 * L, 0.55 + rise]];
    stack(A, sw);
    const B: ReadonlyArray<readonly [number, number]> = [[0.02 * L, 0.6], [0.36 * L, 0.66], [0.62 * L, 0.12], [1.04 * L, 0.04]];
    this.fillP(this.ribbon(B, taper(sw * 0.5, 0.6), 0), D);
    this.fillP(this.ribbon(B, taper(sw * 0.3, 0.6), sw * 0.42), S);
    this.fillP(this.ribbon(B, taper(sw * 0.07, 0.6), -sw * 0.38), G);
    this.unclip();
    this.reserve(0.0, wl, L, wl + 0.12); this.reserve(0.55 * L, 0.3, L, 0.62);
  }

  // split ───────────────────────────────────────────
  split(): void {
    const { L, hw, pal, style } = this;
    const S = pal.stripe, Pn = pal.accent;
    const th = Math.tan((style.stripeAngleDeg ?? 17) * DEG), trim = style.stripeWidth ?? 0.07;
    const silver = (v0: number, v1: number): CanvasGradient => this.lg(0, v0, 0, v1, [[0, shade(S, 0.35)], [0.25, S], [0.5, shade(S, -0.28)], [0.62, shade(S, 0.1)], [1, shade(S, -0.35)]]);
    const foilPanel = (a0: number, v0: number, a1: number, v1: number): void => {
      this.fillP([a0, v0, a1, v0, a1, v1, a0, v1], this.lg(a0, v0, a1, v1, this.pal.foil));
      this.strokeP([a0, v0, a1, v0, a1, v1, a0, v1], pal.ink, 0.022, true);
      this.strokeP([a0 + 0.04, v0 + 0.04, a1 - 0.04, v0 + 0.04, a1 - 0.04, v1 - 0.04, a0 + 0.04, v1 - 0.04], rgba('#fff3c0', 0.7), 0.01, true);
      this.rivets([a0 + 0.08, v0 + 0.08, a1 - 0.08, v0 + 0.08, a1 - 0.08, v1 - 0.08, a0 + 0.08, v1 - 0.08], 0.016);
    };
    if (this.isTop) {
      const aTip = L * 0.5, aArm = L * 0.27;
      this.fillP([-0.6, -hw - 0.3, aArm, -hw - 0.3, aTip, 0, aArm, hw + 0.3, -0.6, hw + 0.3], silver(-hw, hw));
      this.strokeP([aArm - 0.0, -hw - 0.3, aTip, 0, aArm, hw + 0.3], this.foilGradV(-hw, hw), trim * 1.6);
      this.strokeP([aArm + 0.1, -hw - 0.3, aTip + 0.1, 0, aArm + 0.1, hw + 0.3], pal.ink, 0.012);
      for (const s of [-1, 1]) {
        foilPanel(L * 0.62, s * hw * 0.22 + (s > 0 ? 0.0 : -0.38), L * 0.7, s * hw * 0.22 + (s > 0 ? 0.38 : 0.0));
        foilPanel(L * 0.73, s * hw * 0.22 + (s > 0 ? 0.0 : -0.38), L * 0.81, s * hw * 0.22 + (s > 0 ? 0.38 : 0.0));
      }
      this.fillP([L * 0.9, -hw - 0.2, L + 0.4, -hw - 0.2, L + 0.4, hw + 0.2, L * 0.9 + 0.4, hw + 0.2, L * 0.9, 0, L * 0.9 + 0.4, -hw - 0.2], silver(-hw, hw));
      this.strokeP([L * 0.9 + 0.4, -hw - 0.2, L * 0.9, 0, L * 0.9 + 0.4, hw + 0.2], this.foilGradV(-hw, hw), trim * 1.4);
      this.line(0, 0, L, 0, 0.012, rgba(pal.paper, 0.35));
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const yT = SHEER + 0.05, yB = this.wl(L * 0.5) - 0.12, dA = (yT - yB) / th;
    const A0 = L * 0.4 - dA * 0.35;
    this.fillP([-0.6, yB, A0 + dA, yB, A0, yT, -0.6, yT], silver(yB, yT));
    // foil trim + black line along the split edge
    this.fillP(this.ribbonLine(A0 + dA + trim * 0.9, yB, A0 + trim * 0.9, yT, trim), this.foilGrad(A0, A0 + dA));
    this.strokeP([A0 + dA + trim * 1.6, yB, A0 + trim * 1.6, yT], pal.ink, 0.016);
    this.strokeP([A0 + dA + trim * 2.4, yB, A0 + trim * 2.4, yT], rgba(Pn, 0.9), 0.01);
    // second thin slash + heat shield panels aft
    this.strokeP([A0 + dA + 1.05, yB, A0 + 1.05, yT], this.foilGradV(yB, yT), 0.03);
    const pv0 = 0.1, pv1 = 0.52;
    foilPanel(L * 0.7, pv0, L * 0.78, pv1);
    foilPanel(L * 0.8, pv0, L * 0.88, pv1);
    foilPanel(L * 0.9, pv0, L * 0.98, pv1);
    this.unclip();
    this.reserve(-0.1, yB, A0 + dA + 0.35, yT); this.reserve(L * 0.69, pv0 - 0.05, L * 0.99, pv1 + 0.05);
  }
  ribbonLine(a0: number, v0: number, a1: number, v1: number, w: number): number[] { return [a0 - w / 2, v0, a0 + w / 2, v0, a1 + w / 2, v1, a1 - w / 2, v1]; }

  // hazard ───────────────────────────────────────────
  hazard(): void {
    const { L, hw, pal, style } = this;
    const S0 = pal.stripe === pal.secondary ? pal.secondary : pal.accent;
    const S = this.gold ? '#f0c850' : S0, Dk = this.gold ? pal.ink : (lum(pal.accent) < lum(S0) ? pal.accent : pal.ink);
    const bw = style.stripeWidth ?? 0.16, ang = style.stripeAngleDeg ?? 45, maw = ((style.seed ?? 0) & 1) === 1;
    const chevron = (x: number, ym: number, h: number, t: number, dir: number, fill: string): void => {
      const pts = [x, ym, x + dir * h * 0.95, ym + h, x + dir * (h * 0.95 + t), ym + h, x + dir * t, ym, x + dir * (h * 0.95 + t), ym - h, x + dir * h * 0.95, ym - h];
      this.strokeP(pts, pal.ink, 0.06, true);
      this.fillP(pts, fill);
    };
    if (this.isTop) {
      // bow plate
      this.hazardFill([-0.6, -hw, L * 0.17, -hw * 0.34, L * 0.2, 0, L * 0.17, hw * 0.34, -0.6, hw], ang, bw, S, Dk);
      this.strokeP([L * 0.17, -hw * 0.34, L * 0.2, 0, L * 0.17, hw * 0.34], pal.ink, 0.05);
      // side hazard rails
      for (const s of [-1, 1]) {
        const o: number[] = [], i2: number[] = [];
        for (let f = 0.34; f <= 0.97; f += 0.07) { const w = this.planform(f) * hw; o.push(f * L, s * w * 0.9); i2.push(f * L, s * w * 0.74); }
        const poly = [...o];
        for (let i = i2.length - 2; i >= 0; i -= 2) poly.push(i2[i], i2[i + 1]);
        this.hazardFill(poly, ang, bw * 0.8, S, Dk);
        this.strokeP(o, pal.ink, 0.02); this.strokeP(i2, pal.ink, 0.02);
      }
      if (!maw) {
        // engine-deck chevrons pointing at the bow
        for (let i = 0; i < 4; i++) chevron(L * (0.58 + i * 0.08), 0, hw * 0.4, 0.2, 1, S);
      } else {
        // twin turbine intake discs (hazard rings + spokes) and glowing conduits
        for (const s of [-1, 1]) {
          const ca = L * 0.7, cb = s * hw * 0.5 * this.planform(0.7), rr = Math.min(hw * 0.3, 0.55);
          this.circle(ca, cb, rr * 1.12, pal.ink);
          const c = this.c;
          c.save(); c.beginPath(); c.arc(ca, cb, rr, 0, TAU); c.clip();
          this.hazardFill([ca - rr, cb - rr, ca + rr, cb - rr, ca + rr, cb + rr, ca - rr, cb + rr], ang, bw * 0.7, S, Dk);
          c.restore();
          this.circle(ca, cb, rr * 0.62, this.rg(ca, cb, 0, rr * 0.62, [[0, '#15101e'], [0.7, '#07060b'], [1, '#2a1a3a']]));
          c.beginPath();
          for (let k = 0; k < 9; k++) { const t = k * TAU / 9; c.moveTo(ca, cb); c.lineTo(ca + Math.cos(t) * rr * 0.6, cb + Math.sin(t) * rr * 0.6); }
          c.strokeStyle = rgba(pal.glow, 0.85); c.lineWidth = 0.018; c.stroke();
          this.circle(ca, cb, rr * 0.14, pal.glow);
          this.glowLine([ca, cb - s * rr * 1.05, L * 0.5, s * hw * 0.28, L * 0.36, s * hw * 0.18], pal.glow, 0.02);
        }
        for (let i = -6; i <= 6; i++) this.fillP([L * 0.975, i * 0.26 - 0.12, L * 0.975 - 0.28, i * 0.26, L * 0.975, i * 0.26 + 0.12], S);
        // fangs flanking the foredeck
        for (const s of [-1, 1]) for (let k = 0; k < 5; k++) {
          const f = 0.24 + k * 0.045, w = this.planform(f) * hw * 0.74, a = f * L;
          this.fillP([a, s * w, a + 0.34, s * (w - 0.09), a + 0.02, s * (w - 0.3)], S);
          this.strokeP([a, s * w, a + 0.34, s * (w - 0.09), a + 0.02, s * (w - 0.3)], pal.ink, 0.02, true);
        }
      }
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.5);
    if (!maw) {
      // armour plate shading, seams, brushed grain
      let a = 0, i = 0;
      const seams: number[] = [];
      while (a < L) {
        const w = 1.0 + this.rng() * 0.9;
        this.rectF(a, wl - 0.2, a + w, SHEER + 0.2, rgba(i & 1 ? '#ffffff' : '#000000', 0.07));
        a += w; i++; seams.push(a);
      }
      if (this.hi) {
        const c = this.c;
        c.beginPath();
        for (let k = 0; k < 120; k++) { const y = wl + this.rng() * 0.72, a0 = this.rng() * L; c.moveTo(a0, y); c.lineTo(a0 + 0.3 + this.rng() * 1.2, y); }
        c.strokeStyle = rgba('#ffffff', 0.07); c.lineWidth = 0.004; c.stroke();
      }
      for (const sa of seams) { this.seam(sa, wl - 0.1, sa, SHEER + 0.05, 0.016); this.rivetRow(sa - 0.07, wl + 0.05, sa - 0.07, SHEER - 0.03, 0.13); this.rivetRow(sa + 0.09, wl + 0.05, sa + 0.09, SHEER - 0.03, 0.13); }
      this.seam(-0.5, 0.32, L + 0.5, 0.32, 0.014);
      this.rivetRow(0.1, 0.29, L - 0.1, 0.29, 0.2, 0.012);
      // hazard belt along the boot
      const y0 = wl + 0.075, y1 = y0 + 0.19;
      this.hazardFill([0.27 * L, y0, 0.985 * L, y0, 0.985 * L, y1, 0.3 * L + 0.2, y1], ang, bw, S, Dk);
      this.strokeP([0.27 * L, y0, 0.985 * L, y0], pal.ink, 0.024); this.strokeP([0.3 * L + 0.2, y1, 0.985 * L, y1], pal.ink, 0.024);
      this.rivetRow(0.3 * L + 0.3, y1 + 0.04, 0.97 * L, y1 + 0.04, 0.26, 0.012);
      // chevron run toward the bow
      for (let k = 0; k < 3; k++) chevron(L * (0.7 + k * 0.075), 0.45, 0.17, 0.1, 1, S);
      // bow ram plate
      this.hazardFill([-0.6, wl - 0.1, L * 0.14, wl - 0.1, L * 0.09, SHEER + 0.1, -0.6, SHEER + 0.1], ang, bw, S, Dk);
      this.strokeP([L * 0.14, wl - 0.1, L * 0.09, SHEER + 0.1], pal.ink, 0.05);
      this.rivetRow(L * 0.125, wl + 0.06, L * 0.1, SHEER - 0.05, 0.14, 0.014);
      this.reserve(-0.1, wl - 0.1, L * 0.16, SHEER); this.reserve(L * 0.26, y0 - 0.02, L, y1 + 0.02); this.reserve(L * 0.69, 0.25, L * 0.93, 0.65);
    } else {
      // "maw": teeth along the boot, a hazard gantry bar at the sheer and glowing tentacle sweeps
      const y0 = wl + 0.04;
      this.rectF(-0.5, y0 - 0.1, L + 0.5, y0 + 0.005, pal.ink);
      for (let x = 0.1 * L, k = 0; x < 0.985 * L; x += 0.26, k++) {
        const hgt = 0.25 + (k % 3 === 0 ? 0.07 : 0);
        const tooth = [x, y0, x + 0.12, y0 + hgt, x + 0.24, y0];
        this.strokeP(tooth, pal.ink, 0.035, true); this.fillP(tooth, this.lg(0, y0, 0, y0 + hgt, [[0, shade(S, -0.2)], [1, shade(S, 0.2)]]));
      }
      const g0 = 0.47, g1 = 0.585;
      this.hazardFill([0.26 * L, g0, L + 0.5, g0, L + 0.5, g1, 0.26 * L + 0.14, g1], ang, bw * 0.75, S, Dk);
      this.strokeP([0.26 * L, g0, L + 0.5, g0], pal.ink, 0.02); this.strokeP([0.26 * L + 0.14, g1, L + 0.5, g1], pal.ink, 0.02);
      for (let k = 0; k < 3; k++) {
        const p: ReadonlyArray<readonly [number, number]> = [[L * 1.02, 0.1 + 0.08 * k], [L * 0.7, 0.4 - 0.12 * k], [L * 0.45, 0.02 + 0.1 * k], [L * (0.14 + 0.05 * k), 0.36 + 0.06 * k]];
        this.glowLine(this.bezPts(p, 28), pal.glow, 0.022 + 0.008 * k);
      }
      let a = L * 0.1;
      const seams: number[] = [];
      while (a < L) { a += 1.5 + this.rng() * 1.2; seams.push(a); }
      for (const sa of seams) this.seam(sa, wl + 0.2, sa, g0 - 0.01, 0.012);
      // bow beak
      const beak = [-0.6, wl - 0.1, L * 0.12, wl - 0.1, -0.2, SHEER + 0.1, -0.6, SHEER + 0.1];
      this.hazardFill(beak, ang, bw, S, Dk);
      this.strokeP([L * 0.12, wl - 0.1, -0.2, SHEER + 0.1], pal.ink, 0.045);
      this.reserve(-0.1, wl - 0.1, L * 0.16, SHEER); this.reserve(0.09 * L, y0 - 0.05, L, y0 + 0.38); this.reserve(0.25 * L, g0 - 0.02, L, g1 + 0.02);
    }
    this.unclip();
  }

  // veins ───────────────────────────────────────────
  veins(): void {
    const { L, hw, pal, style } = this;
    const cell = style.stripeGap ?? 0.62, vw = style.stripeWidth ?? 0.026;
    const a0 = -0.6, a1 = L + 0.6;
    const v0 = this.isTop ? -hw - 0.3 : this.wl(L) - 0.15, v1 = this.isTop ? hw + 0.3 : SHEER + 0.15;
    const base = pal.primary, vc = this.gold ? '#fff3c4' : pal.glow;
    const cols = Math.ceil((a1 - a0) / cell) + 2, rows = Math.ceil((v1 - v0) / (cell * 0.866)) + 2;
    const px = new Float32Array(cols * rows), py = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      px[k] = a0 + (i + (j & 1) * 0.5 - 0.5) * cell + (this.rng() - 0.5) * cell * 0.5;
      py[k] = v0 + (j - 0.5) * cell * 0.866 + (this.rng() - 0.5) * cell * 0.4;
    }
    if (!this.isTop) this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const mixTo = lum(base) < 0.06 ? pal.secondary : base;
    const tri = (i0: number, i1: number, i2: number): void => {
      const lit = this.rng();
      const fillc = mix(mixTo, lit > 0.5 ? '#ffffff' : '#000000', Math.abs(lit - 0.5) * (this.gold ? 0.5 : 0.22));
      this.fillP([px[i0], py[i0], px[i1], py[i1], px[i2], py[i2]], fillc);
    };
    const c = this.c;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const U = (x: number): number => j * cols + x, Lw = (x: number): number => (j + 1) * cols + x;
      if ((j & 1) === 0) { tri(U(i), U(i + 1), Lw(i)); tri(Lw(i), Lw(i + 1), U(i + 1)); }
      else { tri(U(i), Lw(i), Lw(i + 1)); tri(U(i), U(i + 1), Lw(i + 1)); }
    }
    // facet edges
    c.beginPath();
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const k = j * cols + i, d = (j & 1) === 0 ? cols : cols + 1;
      c.moveTo(px[k], py[k]); c.lineTo(px[k + 1], py[k + 1]);
      c.moveTo(px[k], py[k]); c.lineTo(px[k + cols], py[k + cols]);
      c.moveTo(px[k + 1], py[k + 1]); c.lineTo(px[k + d - (j & 1)], py[k + d - (j & 1)]);
    }
    c.strokeStyle = rgba(pal.paper, 0.07); c.lineWidth = 0.006; c.stroke();
    // veins: biased random walks toward the bow along lattice edges
    const nb = (k: number): number[] => {
      const i = k % cols, j = (k / cols) | 0, out: number[] = [];
      if (i > 0) out.push(k - 1);
      if (i < cols - 1) out.push(k + 1);
      const up = (j & 1) === 0 ? [i - 1, i] : [i, i + 1];
      for (const x of up) { if (x >= 0 && x < cols) { if (j > 0) out.push((j - 1) * cols + x); if (j < rows - 1) out.push((j + 1) * cols + x); } }
      return out;
    };
    const walk = (start: number, steps: number, depth: number): void => {
      const path = [start];
      let cur = start;
      for (let s = 0; s < steps; s++) {
        const opts = nb(cur).filter((q) => px[q] < px[cur] + 0.05 && !path.includes(q));
        if (!opts.length) break;
        opts.sort((p, q) => px[p] - px[q]);
        cur = this.rng() < 0.6 ? opts[0] : opts[(this.rng() * opts.length) | 0];
        path.push(cur);
        if (depth < 1 && this.rng() < 0.16) walk(cur, 3 + ((this.rng() * 4) | 0), depth + 1);
      }
      const pts: number[] = [];
      for (const q of path) pts.push(px[q], py[q]);
      this.glowLine(pts, vc, vw * (depth ? 0.7 : 1));
      if (path.length > 2) this.glowDot(px[path[path.length - 1]], py[path[path.length - 1]], vw * 1.3, vc);
    };
    const nWalk = this.isTop ? 7 : 8;
    for (let n = 0; n < nWalk; n++) {
      const j = 1 + ((this.rng() * (rows - 2)) | 0), i = Math.floor(cols * (0.55 + this.rng() * 0.42));
      walk(j * cols + Math.min(cols - 1, i), 7 + ((this.rng() * 8) | 0), 0);
    }
    if (!this.isTop) this.unclip();
    else { this.glowLine([L * 0.9, 0, L * 0.7, 0, L * 0.55, 0.12, L * 0.3, 0], vc, vw * 1.2); }
    if (!this.isTop) this.reserve(0.25 * L, 0.1, 0.45 * L, 0.55);
  }

  // chrome ───────────────────────────────────────────
  chrome(): void {
    const { L, hw, pal, style } = this;
    const pw = style.stripeWidth ?? 0.018, pg = style.stripeGap ?? 0.07, Cn = pal.accent;
    if (this.isTop) {
      // soft dark sky/horizon reflection bands, long reflection streaks + conduits
      for (let i = 0; i < 3; i++) {
        const a = L * (0.18 + 0.3 * i);
        this.fillP([a, -hw, a + 0.9, -hw, a + 0.25, hw, a - 0.65, hw], this.lg(a - 0.65, 0, a + 0.9, 0, [[0, rgba('#08121e', 0)], [0.5, rgba('#08121e', 0.2)], [1, rgba('#08121e', 0)]]));
      }
      for (let i = 0; i < 5; i++) {
        const b = (-0.72 + i * 0.36) * hw, a = L * (0.12 + this.rng() * 0.3), l = L * (0.3 + this.rng() * 0.4);
        this.fillP([a, b - 0.05, a + l, b - 0.015, a + l, b + 0.015, a, b + 0.05], this.lg(a, 0, a + l, 0, [[0, rgba('#ffffff', 0)], [0.35, rgba('#ffffff', 0.35)], [1, rgba('#ffffff', 0)]]));
      }
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
        const b = s * (hw * 0.62 + k * pg);
        this.strokeP([L * 0.14, b * 0.55, L * 0.3, b, L * 0.88, b], rgba(Cn, 0.9 - k * 0.2), pw);
      }
      const pts = [L * 0.97, 0, L * 0.8, 0, L * 0.74, 0.22 * hw, L * 0.55, 0.22 * hw, L * 0.5, 0, L * 0.2, 0];
      this.glowLine(pts, this.lv.glow, pw * 1.1);
      for (let i = 0; i < pts.length; i += 2) if (i % 4 === 2) this.glowDot(pts[i], pts[i + 1], pw * 1.3, this.lv.glow);
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.5);
    // fake environment: sky wash, dark horizon, ground bounce
    this.rectF(-0.6, 0.3, L + 0.6, SHEER + 0.2, this.lg(0, SHEER + 0.1, 0, 0.3, [[0, rgba('#cfe9ff', 0.4)], [1, rgba('#cfe9ff', 0)]]));
    this.rectF(-0.6, 0.12, L + 0.6, 0.34, this.lg(0, 0.34, 0, 0.12, [[0, rgba('#000000', 0)], [0.5, rgba('#06101c', 0.3)], [1, rgba('#06101c', 0)]]));
    this.rectF(-0.6, wl, L + 0.6, 0.14, this.lg(0, 0.14, 0, wl, [[0, rgba('#ffe6c4', 0)], [1, rgba('#ffe6c4', 0.2)]]));
    for (let i = 0; i < 7; i++) {
      const y = wl + 0.06 + this.rng() * 0.5, a = this.rng() * L * 0.8, l = L * (0.12 + this.rng() * 0.3);
      this.fillP([a, y - 0.012, a + l, y - 0.003, a + l, y + 0.003, a, y + 0.012], this.lg(a, 0, a + l, 0, [[0, rgba('#ffffff', 0)], [0.4, rgba('#ffffff', 0.55)], [1, rgba('#ffffff', 0)]]));
    }
    // accent pin lines
    for (let k = 0; k < 3; k++) {
      const y = 0.52 - k * pg * 0.9;
      this.strokeP([L * 0.06 + k * 0.12, y - 0.04, L * 0.2, y, L * 0.94 - k * 0.2, y, L * 0.97 - k * 0.2, y + 0.05], k === 1 ? rgba(Cn, 1) : rgba(Cn, 0.85), k === 1 ? pw * 1.5 : pw);
    }
    // plasma conduit with nodes
    const pts = [L * 0.1, 0.18, L * 0.3, 0.18, L * 0.34, 0.26, L * 0.62, 0.26, L * 0.66, 0.15, L * 0.95, 0.15];
    this.glowLine(pts, this.lv.glow, pw * 1.1);
    for (let i = 2; i < pts.length - 2; i += 2) this.glowDot(pts[i], pts[i + 1], pw * 1.4, this.lv.glow);
    for (let k = 0; k < 14; k++) this.line(L * (0.12 + k * 0.058), 0.1, L * (0.12 + k * 0.058), 0.1 + 0.025, 0.007, rgba(Cn, 0.7));
    this.unclip();
    this.reserve(0.05 * L, 0.0, L * 0.99, 0.3); this.reserve(0.05 * L, 0.44, L * 0.97, 0.56);
  }

  // pearl ───────────────────────────────────────────
  pearl(): void {
    const { L, hw, pal, style } = this;
    const gw = style.stripeWidth ?? 0.012, Au = pal.light ? shade(pal.secondary, -0.1) : pal.secondary;
    const gold = this.gold ? pal.accent : Au;
    const gcol = this.lg(0, 0, L, 0, this.pal.foil);
    const c = this.c;
    // ceramic armour tile lines
    if (this.isTop) {
      c.beginPath();
      for (let a = L * 0.5; a < L; a += 0.42) { c.moveTo(a, -hw); c.lineTo(a + 0.7, hw); c.moveTo(a + 0.7, -hw); c.lineTo(a, hw); }
      c.strokeStyle = rgba(gold, 0.22); c.lineWidth = 0.008; c.stroke();
      for (let i = 0; i < 6; i++) {
        const s = i % 2 ? 1 : -1, k = (i / 2) | 0;
        const p: ReadonlyArray<readonly [number, number]> = [[L * 1.02, s * hw * (0.1 + 0.16 * k)], [L * 0.7, s * hw * (0.3 + 0.22 * k)], [L * 0.4, s * hw * (0.55 + 0.1 * k)], [L * 0.06, s * hw * 0.04]];
        this.strokeP(this.bezPts(p, 30), gcol, gw * (k === 1 ? 2.4 : 1.4), false, 'round');
      }
      for (const s of [-1, 1]) {
        const p: ReadonlyArray<readonly [number, number]> = [[L * 0.98, s * hw * 0.1], [L * 0.7, s * hw * 0.2], [L * 0.45, s * hw * 0.5], [L * 0.16, s * hw * 0.05]];
        this.fillP(this.ribbon(p, (t) => 0.2 * Math.sin(Math.PI * t) ** 0.8, 0), gcol);
        this.fillP(this.ribbon(p, (t) => 0.2 * 0.5 * Math.sin(Math.PI * t) ** 0.8, 0), rgba('#ffffff', 0.35));
      }
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.5);
    c.beginPath();
    for (let a = L * 0.4; a < L + 0.8; a += 0.38) { c.moveTo(a, wl); c.lineTo(a - 0.36, SHEER); c.moveTo(a - 0.36, wl); c.lineTo(a, SHEER); }
    c.strokeStyle = rgba(gold, 0.2); c.lineWidth = 0.007; c.stroke();
    for (let i = 0; i < 6; i++) {
      const p: ReadonlyArray<readonly [number, number]> = [[-0.1, wl + 0.06 + 0.07 * i], [L * 0.32, wl - 0.1 + 0.05 * i], [L * 0.62, 0.3 + 0.045 * i], [L * 1.03, 0.4 + 0.03 * i]];
      this.strokeP(this.bezPts(p, 34), gcol, gw * (i === 2 ? 2.6 : i % 2 ? 1.0 : 1.5), false, 'round');
    }
    // sweeping gold feathers aft
    for (let k = 0; k < 3; k++) {
      const p: ReadonlyArray<readonly [number, number]> = [[L * (0.58 + 0.05 * k), 0.58], [L * (0.7 + 0.05 * k), 0.5], [L * (0.82 + 0.04 * k), 0.2], [L * (0.98 + 0.02 * k), 0.05 + 0.04 * k]];
      this.fillP(this.ribbon(p, (t) => (0.1 + 0.03 * k) * Math.sin(Math.PI * Math.pow(t, 0.8)), 0), this.lg(L * 0.5, 0, L, 0, this.pal.foil));
      this.strokeP(this.ribbon(p, (t) => (0.1 + 0.03 * k) * Math.sin(Math.PI * Math.pow(t, 0.8)), 0), rgba(pal.ink, 0.5), 0.008, true);
    }
    this.line(-0.5, SHEER - 0.035, L + 0.5, SHEER - 0.035, 0.014, gcol);
    this.line(-0.5, wl + 0.085, L + 0.5, wl + 0.085, 0.01, gcol);
    this.line(-0.5, wl + 0.115, L + 0.5, wl + 0.115, 0.006, gcol);
    this.unclip();
    this.reserve(L * 0.56, 0.0, L, 0.62);
  }

  // scales ───────────────────────────────────────────
  scales(): void {
    const { L, hw, pal, style } = this;
    const d = style.stripeWidth ?? 0.17, N = pal.accent, c = this.c;
    // one overlapping fish scale: rounded free edge faces the stern (+a), lit rim in the accent colour
    const drawScale = (x: number, y: number, rr: number, k: number, rim: number): void => {
      const body = mix(pal.primary, pal.secondary, clamp(k, 0, 1));
      c.beginPath(); c.arc(x + rr * 0.16, y, rr * 1.05, 0, TAU); c.fillStyle = rgba('#000000', 0.5); c.fill();
      c.beginPath(); c.arc(x, y, rr, 0, TAU);
      c.fillStyle = this.hi ? this.lg(x - rr, y, x + rr, y, [[0, shade(body, 0.16)], [0.6, body], [1, shade(body, -0.3)]]) : body;
      c.fill();
      c.beginPath(); c.arc(x, y, rr * 0.92, -1.15, 1.15);
      c.strokeStyle = rgba(mix(N, '#ffffff', 0.25), rim); c.lineWidth = d * 0.075; c.lineCap = 'round'; c.stroke();
    };
    if (this.isTop) {
      // raw carbon foredeck wedge + dorsal spine of scales
      const wedge = [-0.1, 0, L * 0.34, -hw * 0.55, L * 0.34, hw * 0.55];
      this.clipPoly(wedge);
      this.carbon(-0.1, -hw, L * 0.34, hw, 0.034);
      this.unclip();
      this.strokeP([0, 0, L * 0.34, -hw * 0.55], N, 0.028); this.strokeP([0, 0, L * 0.34, hw * 0.55], N, 0.028);
      const r = d * 0.66, step = r * 0.9;
      const cols = Math.floor(L * 0.985 / step);
      for (let col = cols; col >= 0; col--) {
        const a = col * step, f = a / L;
        if (f < 0.34) continue;
        const half = hw * 0.64 * this.planform(f);
        for (let row = 0; ; row++) {
          const b = (row + ((col & 1) ? 0.5 : 0)) * r * 0.95 - Math.floor(half / (r * 0.95)) * r * 0.95 - r * 0.2;
          if (b > half) break;
          if (b < -half) continue;
          const edge = Math.abs(b) / half;
          drawScale(a, b, r * (1 - 0.18 * edge), clamp((f - 0.34) / 0.66, 0, 1) * 0.85 + edge * 0.15, 0.95 - 0.4 * edge);
        }
      }
      return;
    }
    this.clipPoly(this.topsides(-0.6, L + 0.6, SHEER + 0.01));
    const wl = this.wl(L * 0.5), r = d * 0.5, step = r * 1.02, rowH = r * 1.05;
    // carbon forward-lower panel with accent edge
    const panel = [-0.6, wl - 0.1, L * 0.2, wl - 0.1, L * 0.14, SHEER + 0.1, -0.6, SHEER + 0.1];
    this.clipPoly(panel);
    this.carbon(-0.6, wl - 0.1, L * 0.2, SHEER + 0.1, 0.034);
    this.unclip();
    this.strokeP([L * 0.2, wl - 0.1, L * 0.14, SHEER + 0.1], N, 0.03);
    const nRows = Math.ceil((SHEER + 0.25 - (wl - 0.15)) / rowH) + 1;
    for (let col = Math.ceil((L + 0.6) / step); col >= 0; col--) {
      const a = col * step - 0.3, f = a / L;
      if (f < 0.18) continue;
      const grow = smoothstep(0.18, 0.36, f), k = clamp((f - 0.18) / 0.8, 0, 1);
      for (let row = 0; row < nRows; row++) {
        const y = wl - 0.15 + row * rowH + ((col & 1) ? rowH * 0.5 : 0);
        drawScale(a, y, r * (0.5 + 0.5 * grow), k * 0.9 + (row % 3) * 0.03, 0.2 + 0.75 * grow);
      }
    }
    this.unclip();
    this.reserve(-0.1, wl - 0.1, L * 0.22, SHEER);
  }

  // ─────────────── common decals ───────────────

  badge: { a: number; v: number; R: number } | null = null;

  /** Two colours for insignia / big decals that read on this hull: [main, secondary]. */
  private decalColors(): [string, string] {
    const { pal } = this;
    const cands = [pal.secondary, pal.accent, pal.glow].map((col) => ({ col, d: Math.abs(lum(col) - lum(pal.primary)) }));
    cands.sort((x, y) => y.d - x.d);
    return [cands[0].col, cands[1].col];
  }

  private badgeShape(): ['round' | 'hex' | 'plate' | 'diamond', boolean] {
    switch (this.kind) {
      case 'racing': return ['round', true];
      case 'swoosh': return ['round', true];
      case 'hazard': return ['plate', false];
      case 'split': return ['hex', false];
      case 'veins': return ['hex', false];
      case 'scales': return ['diamond', false];
      default: return ['round', false];
    }
  }

  /** Stencil text list for this craft: style list + derived spec data. */
  private stencilItems(rot: number): Array<{ s: string; v: 'plate' | 'bare' | 'warn' | 'box' }> {
    const { spec, style } = this;
    const own = style.stencils ?? ['NO STEP', 'DANGER JET INTAKE'];
    const items: Array<{ s: string; v: 'plate' | 'bare' | 'warn' | 'box' }> = [];
    own.forEach((s, i) => items.push({ s, v: /DANGER|HOT|HEAT|AFTERBURNER|THRUST/.test(s) ? 'warn' : i % 2 ? 'box' : 'plate' }));
    items.push({ s: `MAX ${spec.overdriveKt} KT`, v: 'box' });
    items.push({ s: `${spec.cls.toUpperCase()} CLASS`, v: 'plate' });
    items.push({ s: `MASS ${spec.mass} KG`, v: 'box' });
    items.push({ s: `LOA ${spec.length.toFixed(1)} M  BEAM ${spec.beam.toFixed(1)} M`, v: 'bare' });
    items.push({ s: `HULL ID SW-${String(spec.roster).padStart(2, '0')}`, v: 'plate' });
    for (let i = 0; i < rot; i++) items.push(items.shift()!);
    return items;
  }

  commonFlank(): void {
    const { L, pal, style, spec } = this;
    const [shape, wings] = this.badgeShape();
    const onDarkHull = !pal.light;
    // vent groups
    for (const [z, y, n, len] of style.vents ?? []) {
      const a = z * L;
      this.ventGroup(a, y, n, len, -0.03);
      this.reserve(a - len / 2 - 0.12, y - n * 0.032 - 0.07, a + len / 2 + 0.12, y + n * 0.032 + 0.07);
    }
    // race number badge
    const nb = style.numberAt ?? { z: 0.35, y: 0.3, size: 0.46 };
    const na = nb.z * L;
    const R = this.numberBadge(na, nb.y, nb.size, shape, wings);
    const ext = wings ? R * 2.2 : R * 1.25;
    this.reserve(na - ext, nb.y - R * 1.2, na + ext, nb.y + R * 1.2);
    this.badge = { a: na, v: nb.y, R };
    // insignia
    const [dA, dB] = this.decalColors();
    const ir = 0.21;
    for (const f of [0.66, 0.22, 0.78, 0.12, 0.9]) {
      const a = f * L;
      if (this.free(a - ir * 1.2, 0.3 - ir * 1.2, a + ir * 1.2, 0.3 + ir * 1.2)) {
        this.place(a, 0.3, () => this.insignia(style.insignia ?? 'shield', ir, dA, dB, pal.ink));
        this.reserve(a - ir * 1.2, 0.3 - ir * 1.2, a + ir * 1.2, 0.3 + ir * 1.2);
        break;
      }
    }
    // craft name, small caps
    const nsz = 0.095, ntr = 0.045;
    const nw = this.textW(spec.name, nsz, { weight: 800, track: ntr });
    nameLoop: for (const y of [0.13, 0.5]) {
      for (const f of [0.74, 0.5, 0.3, 0.9, 0.16]) {
        const a = f * L;
        if (!this.free(a - nw / 2 - 0.05, y - nsz * 0.8, a + nw / 2 + 0.05, y + nsz * 0.8)) continue;
        this.place(a, y, () => this.text(spec.name, 0, 0, nsz, { fill: pal.paper, stroke: pal.ink, strokeW: 0.022, weight: 800, track: ntr, align: 'center', shear: 0.12, shadow: rgba('#000000', 0.3), shadowD: 0.012 }));
        this.reserve(a - nw / 2 - 0.05, y - nsz * 0.8, a + nw / 2 + 0.05, y + nsz * 0.8);
        break nameLoop;
      }
    }
    // stencils on the topsides
    const h = 0.05;
    const items = this.stencilItems(this.panel === 'port' ? 3 : 0);
    const slotsF = [0.07, 0.15, 0.24, 0.33, 0.42, 0.5, 0.58, 0.66, 0.74, 0.82, 0.9, 0.96];
    let placed = 0;
    for (const it of items) {
      if (placed >= 9) break;
      const [w, hh] = this.stencilSize(it.s, h, it.v);
      const start = (this.rng() * slotsF.length) | 0;
      found: for (const y of it.v === 'bare' ? [0.8, 0.76] : [0.52, 0.2, 0.08, 0.72]) {
        for (let k = 0; k < slotsF.length; k++) {
          const a = slotsF[(start + k) % slotsF.length] * L;
          if (a - w / 2 < 0.1 || a + w / 2 > L - 0.1) continue;
          if (!this.free(a - w / 2, y - hh / 2, a + w / 2, y + hh / 2, 0.05)) continue;
          this.place(a, y, () => this.stencil(it.s, h, it.v, onDarkHull && it.v === 'bare'));
          this.reserve(a - w / 2, y - hh / 2, a + w / 2, y + hh / 2);
          placed++;
          break found;
        }
      }
    }
    // direction arrows toward the bow + barcode + hazard triangle
    if (this.free(0.04 * L, 0.1, 0.1 * L, 0.26)) this.place(0.07 * L, 0.18, () => this.arrows(3, 0.09, this.bowDir(), pal.light ? pal.ink : pal.paper));
    // antifoul markings: draft scale and bottom text (bare, light on dark)
    const wl = this.wl(L * 0.5);
    for (const a of [0.55, L - 0.55]) {
      for (let k = 0; k < 3; k++) {
        const y = wl - 0.12 - k * 0.2;
        this.line(a - 0.06, y - 0.07, a + 0.06, y - 0.07, 0.01, rgba(pal.paper, 0.6));
        this.place(a + 0.16, y, () => this.text(String(k + 1), 0, 0, 0.07, { fill: rgba(pal.paper, 0.7), weight: 700, align: 'center' }));
      }
    }
    this.place(L * 0.5, wl - 0.28, () => this.text('ANTIFOUL - DO NOT PAINT OVER', 0, 0, 0.05, { fill: rgba(pal.paper, 0.45), weight: 700, track: 0.012, align: 'center' }));
    this.place(L * 0.5, wl - 0.43, () => {
      this.text(`${spec.name} / LOA ${spec.length.toFixed(1)} M / ${spec.mass} KG`, 0, 0, 0.042, { fill: rgba(pal.paper, 0.35), weight: 700, track: 0.012, align: 'center' });
    });
  }

  deckFurniture(): void {
    const { L, hw, pal } = this, c = this.c;
    const line = rgba('#000000', 0.5), lip = rgba('#ffffff', 0.22);
    const hatch = (a0: number, a1: number, bw: number, r: number): void => {
      this.rrPath(a0, -bw, a1 - a0, bw * 2, r); c.strokeStyle = line; c.lineWidth = 0.014; c.stroke();
      this.rrPath(a0 + 0.012, -bw + 0.016, a1 - a0, bw * 2, r); c.strokeStyle = lip; c.lineWidth = 0.007; c.stroke();
      this.rivetRow(a0 + 0.12, -bw + 0.07, a1 - 0.12, -bw + 0.07, 0.17, 0.011);
      this.rivetRow(a0 + 0.12, bw - 0.07, a1 - 0.12, bw - 0.07, 0.17, 0.011);
    };
    hatch(L * 0.6, L * 0.945, hw * 0.55 * this.planform(0.78), 0.12);
    hatch(L * 0.1, L * 0.2, hw * 0.16 * this.planform(0.2) + 0.08, 0.06);
    // fuel cap & cleats
    const fa = L * 0.505, fb = hw * 0.62;
    c.beginPath(); c.arc(fa, fb, 0.085, 0, TAU); c.fillStyle = rgba('#000000', 0.45); c.fill();
    c.beginPath(); c.arc(fa, fb, 0.07, 0, TAU); c.fillStyle = this.lg(0, fb - 0.07, 0, fb + 0.07, [[0, '#dfe3ea'], [1, '#6a7280']]); c.fill();
    this.line(fa - 0.045, fb, fa + 0.045, fb, 0.014, '#1a1d22'); this.line(fa, fb - 0.045, fa, fb + 0.045, 0.014, '#1a1d22');
    this.place(fa, fb + 0.17, () => this.text('FUEL', 0, 0, 0.04, { fill: rgba(pal.light ? pal.ink : pal.paper, 0.7), weight: 700, track: 0.01, align: 'center' }));
    this.seam(0.02, 0, L * 0.12, 0, 0.011, 0.6);
    this.seam(L * 0.2, 0, L * 0.34, 0, 0.011, 0.6);
    // non-skid side-deck grip
    if (this.hi) {
      for (const s of [-1, 1]) {
        const a0 = L * 0.34, a1 = L * 0.56, b0 = s * hw * 0.55, b1 = s * hw * 0.86 * this.planform(0.45);
        c.beginPath();
        for (let a = a0; a < a1; a += 0.07) { c.moveTo(a, b0); c.lineTo(a + 0.035, b1); }
        c.strokeStyle = rgba('#000000', 0.12); c.lineWidth = 0.012; c.stroke();
      }
    }
  }

  commonTop(): void {
    const { L, hw, pal, style, spec } = this;
    const [shape] = this.badgeShape();
    // vent louvres twin
    for (const [z, , n, len] of style.vents ?? []) {
      const a = z * L;
      for (const s of [-1, 1]) this.ventGroup(a, s * hw * 0.5 * this.planform(z), n, len, s * 0.02);
    }
    // deck number
    const dn = style.deckNumber ?? { z: 0.24, size: 0.74 };
    const R = this.numberBadge(dn.z * L, 0, dn.size, shape === 'plate' ? 'round' : shape, false);
    this.badge = { a: dn.z * L, v: 0, R };
    // insignia on the engine deck
    const [dA, dB] = this.decalColors();
    this.place(L * 0.745, 0, () => this.insignia(style.insignia ?? 'shield', 0.3, dA, dB, pal.ink));
    // name across the stern deck
    const nsz = 0.11, wmax = hw * 1.5 * this.planform(0.93);
    let nw = this.textW(spec.name, nsz, { weight: 800, track: 0.045 });
    const nsize = nw > wmax ? nsz * wmax / nw : nsz;
    nw = Math.min(nw, wmax);
    this.place(L * 0.93, 0, () => this.text(spec.name, 0, 0, nsize, { fill: pal.paper, stroke: pal.ink, strokeW: 0.022, weight: 800, track: 0.045 * nsize / nsz, align: 'center', shear: 0.12, shadow: rgba('#000000', 0.3), shadowD: 0.012 }));
    // bow arrows + stencils along the side decks
    this.place(L * 0.07, 0, () => this.arrows(3, 0.1, -1, pal.light ? pal.ink : pal.paper, true));
    const items = this.stencilItems(1);
    const h = 0.05;
    let k = 0;
    for (const s of [-1, 1]) {
      for (const f of [0.43, 0.7, 0.88]) {
        const it = items[k++ % items.length];
        const [w] = this.stencilSize(it.s, h, it.v);
        if (w > L * 0.22) continue;
        this.place(L * f, s * hw * 0.78 * this.planform(f), () => this.stencil(it.s, h, it.v, !pal.light && it.v === 'bare'), -Math.PI / 2);
      }
    }
    this.place(L * 0.3, hw * 0.3, () => this.barcode(0.05, !pal.light), 0);
  }

  seamsFlank(): void {
    const { L, pal } = this, wl = this.wl(L * 0.5);
    if (this.kind === 'hazard' || this.kind === 'veins' || this.kind === 'chrome') return;
    this.clipPoly(this.topsides(-0.5, L + 0.5, SHEER));
    let a = L * 0.08;
    while (a < L * 0.97) {
      this.seam(a, wl, a, SHEER, 0.011, this.kind === 'pearl' ? 0.35 : 0.7);
      if (this.kind !== 'pearl') this.rivetRow(a + 0.06, wl + 0.05, a + 0.06, SHEER - 0.03, 0.14, 0.011);
      a += 1.6 + this.rng() * 1.4;
    }
    this.unclip();
    this.rivetRow(0.2, SHEER - 0.032, L - 0.2, SHEER - 0.032, 0.2, 0.01);
    this.line(0, SHEER + 0.075, L, SHEER + 0.075, 0.004, rgba(pal.paper, 0.3));
  }

  // ─────────────── champion gold extras ───────────────

  private foilRepeat(a0: number, a1: number, n: number): CanvasGradient {
    const stops: Array<[number, string]> = [];
    for (let k = 0; k < n; k++) for (const s of this.pal.foil) stops.push([(k + s[0]) / n, s[1]]);
    return this.lg(a0, 0, a1, 0, stops);
  }
  private star(x: number, y: number, r: number, fill: string): void {
    const p: number[] = [];
    for (let i = 0; i < 10; i++) { const ang = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.42 : r; p.push(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr); }
    this.strokeP(p, this.pal.ink, r * 0.2, true); this.fillP(p, fill);
  }
  /** Laurel wreath around the origin of the current reading frame. */
  laurel(R: number): void {
    const c = this.c, pal = this.pal;
    for (const s of [-1, 1]) {
      for (let k = 0; k < 9; k++) {
        const phi = 0.12 + k * 0.3, rr = R * 1.28;
        const px = s * Math.sin(phi) * rr, py = Math.cos(phi) * rr;
        for (const side of [-1, 1]) {
          c.save();
          c.translate(px, py);
          c.rotate(Math.atan2(-Math.sin(phi), s * Math.cos(phi)) * (s > 0 ? 1 : 1) + (s > 0 ? 0 : Math.PI) + side * 0.62 * s);
          const l = R * 0.34, w = R * 0.1;
          c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(l * 0.5, -w * 1.5, l, 0); c.quadraticCurveTo(l * 0.5, w * 1.5, 0, 0); c.closePath();
          c.strokeStyle = pal.ink; c.lineWidth = R * 0.04; c.stroke();
          c.fillStyle = this.lg(0, -w, 0, w, [[0, '#fff3b8'], [0.5, '#d9a82c'], [1, '#8a5a10']]); c.fill();
          c.restore();
        }
      }
      c.beginPath(); c.arc(s * Math.sin(2.9) * R * 1.28, Math.cos(2.9) * R * 1.28, R * 0.06, 0, TAU); c.fillStyle = '#fff3b8'; c.fill();
    }
  }

  goldFlank(): void {
    const { L, pal } = this, wl = this.wl(L * 0.5);
    // foil rub rail + boot band
    this.fillP([-0.5, SHEER - 0.012, L + 0.5, SHEER - 0.012, L + 0.5, SHEER + 0.075, -0.5, SHEER + 0.075], this.foilRepeat(0, L, 4));
    this.line(-0.5, SHEER + 0.079, L + 0.5, SHEER + 0.079, 0.006, '#fff7d0');
    this.fillP([-0.5, this.wl(-0.5) + 0.06, L + 0.5, this.wl(L + 0.5) + 0.06, L + 0.5, this.wl(L + 0.5) + 0.088, -0.5, this.wl(-0.5) + 0.088], this.foilRepeat(0, L, 3));
    // extra pinstripes
    this.line(-0.5, SHEER - 0.05, L + 0.5, SHEER - 0.05, 0.012, pal.glow);
    this.line(-0.5, SHEER - 0.08, L + 0.5, SHEER - 0.08, 0.008, pal.accent);
    this.line(-0.5, SHEER - 0.105, L + 0.5, SHEER - 0.105, 0.005, pal.paper);
    this.line(-0.5, wl + 0.14, L + 0.5, wl + 0.14, 0.006, rgba(pal.accent, 0.9));
    if (this.badge) {
      const b = this.badge;
      this.place(b.a, b.v, () => this.laurel(b.R));
    }
    // champion tag + stars
    const a = L * 0.9;
    this.place(a, 0.36, () => {
      this.text('CHAMPION', 0, 0, 0.085, { grad: ['#fff7d0', '#d9a82c'], stroke: pal.ink, strokeW: 0.02, weight: 900, track: 0.03, align: 'center', shear: 0.12 });
      for (let i = 0; i < 5; i++) this.star((i - 2) * 0.12, 0.13, 0.04, '#fff3b8');
    });
  }

  goldTop(): void {
    const { L, hw, pal } = this;
    this.strokeP([L * 0.14, 0, L * 0.5, 0, L * 0.97, 0], this.foilRepeat(0, L, 3), 0.03);
    for (const s of [-1, 1]) {
      const pts: number[] = [];
      for (let f = 0.34; f <= 0.97; f += 0.07) pts.push(f * L, s * hw * this.planform(f) * 0.93);
      this.strokeP(pts, this.foilRepeat(0, L, 3), 0.045, false, 'round');
      this.strokeP(pts.map((q, i) => (i % 2 ? q - s * 0.06 : q)), pal.glow, 0.01);
    }
    if (this.badge) {
      const b = this.badge;
      this.place(b.a, b.v, () => { this.laurel(b.R); this.insignia('crown', b.R * 0.3, '#f0cc66', '#fff3b8', pal.ink); }, 0);
    }
    this.place(L * 0.865, 0, () => this.text('CHAMPION', 0, 0, 0.09, { grad: ['#fff7d0', '#d9a82c'], stroke: pal.ink, strokeW: 0.02, weight: 900, track: 0.035, align: 'center', shear: 0.12 }));
    for (let i = 0; i < 5; i++) this.place(L * 0.89, (i - 2) * 0.16, () => this.star(0, 0, 0.05, '#fff3b8'));
  }

  // ─────────────── driver ───────────────

  kindLayer(): void {
    switch (this.kind) {
      case 'racing': this.racing(); break;
      case 'swoosh': this.swoosh(); break;
      case 'split': this.split(); break;
      case 'hazard': this.hazard(); break;
      case 'veins': this.veins(); break;
      case 'chrome': this.chrome(); break;
      case 'pearl': this.pearl(); break;
      case 'scales': this.scales(); break;
    }
  }

  paint(): void {
    const c = this.c;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    this.begin('top');
    this.baseTop(); this.kindLayer(); this.deckFurniture(); this.commonTop();
    if (this.gold) this.goldTop();
    this.end();
    for (const p of ['starboard', 'port'] as const) {
      this.begin(p);
      this.baseFlank(); this.kindLayer(); this.seamsFlank(); this.commonFlank();
      if (this.gold) this.goldFlank();
      this.end();
    }
  }

  /** Orientation / extents debug overlay (centre lines, BOW / STERN markers, metre ticks). */
  debug(): void {
    const { L, hw } = this;
    const names: Record<AtlasPanelId, string> = { top: 'TOP (plan view, mirrored)', starboard: 'STARBOARD (bow right)', port: 'PORT (bow left)' };
    for (const panel of ['top', 'starboard', 'port'] as const) {
      this.begin(panel);
      const v0 = this.isTop ? -hw : this.e.yBottom, v1 = this.isTop ? hw : this.e.yTop;
      for (let m = 0; m <= L + 0.01; m += 1) {
        this.line(m, v0, m, v1, 0.01, 'rgba(255,255,255,0.28)');
      }
      for (let m = 0; m <= L; m += 2) this.place(m + 0.02, this.isTop ? -hw + 0.12 : this.e.yTop - 0.12, () => this.text(`z${(m - L / 2).toFixed(0)}`, 0, 0, 0.09, { fill: '#ffee55', weight: 700, align: 'left' }));
      if (this.isTop) {
        this.line(0, 0, L, 0, 0.03, 'rgba(0,255,255,0.9)');
        this.line(0, hw - 0.015, L, hw - 0.015, 0.03, 'rgba(0,255,0,0.9)'); // starboard edge = green
        this.line(0, -hw + 0.015, L, -hw + 0.015, 0.03, 'rgba(255,0,0,0.9)'); // port edge = red
      } else {
        this.line(0, 0, L, 0, 0.025, 'rgba(255,255,255,0.9)');
        this.line(0, this.wlY, L, this.wlY, 0.02, 'rgba(255,0,255,0.9)');
        this.line(0, SHEER, L, SHEER, 0.02, 'rgba(0,255,255,0.9)');
      }
      const mid = this.isTop ? 0 : 0.45;
      this.place(L * 0.5, mid, () => this.text(names[panel], 0, 0, 0.2, { fill: '#ffffff', stroke: '#000000', strokeW: 0.05, align: 'center', weight: 800 }));
      this.place(0.75, mid, () => this.text('BOW', 0, 0, 0.3, { fill: '#00ff88', stroke: '#000000', strokeW: 0.06, align: 'center', weight: 900 }));
      this.place(L - 0.85, mid, () => this.text('STERN', 0, 0, 0.3, { fill: '#ff8844', stroke: '#000000', strokeW: 0.06, align: 'center', weight: 900 }));
      this.place(L * 0.5, mid + (this.isTop ? 0.35 : -0.3), () => this.arrows(4, 0.2, this.isTop ? -1 : this.bowDir(), '#00ff88', this.isTop));
      this.end();
    }
  }
}

// ═══════════════════════════════ public API ═══════════════════════════════

/**
 * Paint the full livery atlas (top / starboard / port panels, see liveryAtlas.ts) into a W x H canvas context.
 * `gold` paints the iridescent champion livery (CHAMPION_GOLD colours + laurel / foil / extra pinstripes)
 * instead of `livery`. Deterministic: the same inputs always produce the same call sequence.
 */
export function paintLiveryAtlas(
  ctx: PainterCtx | CanvasRenderingContext2D, W: number, H: number,
  spec: BoatSpec, livery: Livery, gold: boolean, style: LiveryStyle,
): void {
  new Painter(ctx as PainterCtx, W, H, spec, gold ? CHAMPION_GOLD : livery, gold, style).paint();
}

/** Orientation proof overlay: draws metre ticks, centre lines, BOW / STERN labels on top of an atlas. */
export function paintAtlasDebug(ctx: PainterCtx | CanvasRenderingContext2D, W: number, H: number, spec: BoatSpec): void {
  new Painter(ctx as PainterCtx, W, H, spec, spec.liveries[0], false, LIVERY_STYLES[spec.id]).debug();
}

// ─────────────────────────── shared ref-counted textures ───────────────────────────

interface CacheEntry { tex: THREE.Texture; refs: number; key: string }
const cache = new Map<string, CacheEntry>();
const byTex = new WeakMap<THREE.Texture, CacheEntry>();

function makeTexture(spec: BoatSpec, liveryIndex: number, gold: boolean, detail: 'hero' | 'rival', key: string): THREE.Texture {
  const W = detail === 'hero' ? 2048 : 1024, H = W / 2;
  const lv = gold ? CHAMPION_GOLD : spec.liveries[liveryIndex];
  let tex: THREE.Texture | null = null;
  let canvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') { canvas = new OffscreenCanvas(W, H); ctx = canvas.getContext('2d'); }
    else if (typeof document !== 'undefined') {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; canvas = cv; ctx = cv.getContext('2d');
    }
  } catch { ctx = null; }
  if (canvas && ctx) {
    paintLiveryAtlas(ctx, W, H, spec, spec.liveries[liveryIndex], gold, LIVERY_STYLES[spec.id]);
    tex = new THREE.CanvasTexture(canvas as HTMLCanvasElement);
  } else {
    const [r, g, b] = parse(lv.primary);
    const data = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) { data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255; }
    tex = new THREE.DataTexture(data, 4, 4, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.userData.headless = true;
  }
  tex.name = `livery:${key}`;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared, ref-counted livery atlas texture per (boat, livery index, gold, detail). 'hero' = 2048x1024,
 * 'rival' = 1024x512. Without any canvas implementation (Node / vitest) it returns a tiny 4x4 DataTexture
 * filled with the livery primary colour and marks `texture.userData.headless = true`.
 * Every call must be paired with releaseLiveryTexture().
 */
export function getLiveryTexture(spec: BoatSpec, liveryIndex: number, gold: boolean, detail: 'hero' | 'rival'): THREE.Texture {
  const idx = clamp(Math.floor(liveryIndex), 0, 2);
  const key = `${spec.id}|${idx}|${gold ? 'gold' : 'std'}|${detail}`;
  const hit = cache.get(key);
  if (hit) { hit.refs++; return hit.tex; }
  const tex = makeTexture(spec, idx, gold, detail, key);
  const entry: CacheEntry = { tex, refs: 1, key };
  cache.set(key, entry);
  byTex.set(tex, entry);
  return tex;
}

/** Decrement the reference count; the texture is disposed when it reaches zero. */
export function releaseLiveryTexture(tex: THREE.Texture): void {
  const e = byTex.get(tex);
  if (!e) return;
  e.refs--;
  if (e.refs <= 0) {
    tex.dispose();
    cache.delete(e.key);
    byTex.delete(tex);
  }
}

/** Number of live cached textures (for tests). */
export function liveryTextureCount(): number { return cache.size; }
