/**
 * Small canvas-2D painting toolkit for the procedural track key art (colour maths, soft blobs, glows, noise
 * ridges, rain, stars, grain). Everything is deterministic (seeded) and DOM-free apart from the canvas
 * context type, so the painters in trackCards.ts stay readable.
 */
import { createRng } from '../../core/math';

export type G = CanvasRenderingContext2D;
export type Rgb = readonly [number, number, number];
export type Stops = ReadonlyArray<readonly [number, string]>;

// ───────────────────────────── colour ─────────────────────────────

const parsed = new Map<string, Rgb>();

export function parseColor(c: string): Rgb {
  const hit = parsed.get(c);
  if (hit) return hit;
  let h = c.startsWith('#') ? c.slice(1) : c;
  if (h.length === 3) h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!;
  const n = parseInt(h.slice(0, 6), 16);
  const v: Rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  parsed.set(c, v);
  return v;
}

export function rgba(c: string, a: number): string {
  const [r, g, b] = parseColor(c);
  return `rgba(${r},${g},${b},${a})`;
}

const hex2 = (v: number): string => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseColor(a);
  const [br, bg, bb] = parseColor(b);
  return `#${hex2(ar + (br - ar) * t)}${hex2(ag + (bg - ag) * t)}${hex2(ab + (bb - ab) * t)}`;
}

/** amt in -1..1: negative darkens toward black, positive lightens toward white. */
export function shade(c: string, amt: number): string {
  return amt < 0 ? mix(c, '#000000', -amt) : mix(c, '#ffffff', amt);
}

// ───────────────────────────── gradients and light ─────────────────────────────

export function linear(g: G, x0: number, y0: number, x1: number, y1: number, stops: Stops): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}

export function additive(g: G, fn: () => void): void {
  g.save();
  g.globalCompositeOperation = 'lighter';
  fn();
  g.restore();
}

/** Soft radial light (use inside `additive`, or normally for haze). */
export function glow(g: G, x: number, y: number, r: number, color: string, a = 1): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, rgba(color, a));
  gr.addColorStop(0.3, rgba(color, a * 0.5));
  gr.addColorStop(0.65, rgba(color, a * 0.14));
  gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Soft elliptical blob (painterly clouds, smoke, haze). */
export function blob(g: G, x: number, y: number, rx: number, ry: number, color: string, a: number, hard = 0.55): void {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, rgba(color, a));
  gr.addColorStop(hard, rgba(color, a * 0.6));
  gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}

export function vignette(g: G, w: number, h: number, strength: number, color = '#02060c'): void {
  const gr = g.createRadialGradient(w / 2, h * 0.52, Math.min(w, h) * 0.32, w / 2, h * 0.52, Math.max(w, h) * 0.78);
  gr.addColorStop(0, rgba(color, 0));
  gr.addColorStop(1, rgba(color, strength));
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
}

// ───────────────────────────── noise and ridges ─────────────────────────────

export type Noise1 = (x: number) => number;

/** Smooth 1-D value noise in 0..1. */
export function makeNoise(seed: number): Noise1 {
  const rnd = createRng(seed);
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) table[i] = rnd();
  return (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    const a = table[i & 255]!;
    const b = table[(i + 1) & 255]!;
    return a + (b - a) * s;
  };
}

export function fbm(n: Noise1, x: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += n(x * f + o * 17.3) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.07;
  }
  return sum / norm;
}

/** Points of a noisy ridge line from x0 to x1: y = base - amp * fbm(...). */
export function ridge(x0: number, x1: number, step: number, base: number, amp: number, freq: number, seed: number, octaves = 3): number[] {
  const n = makeNoise(seed);
  const pts: number[] = [];
  for (let x = x0; x < x1 + step; x += step) {
    const xx = Math.min(x, x1);
    pts.push(xx, base - amp * fbm(n, xx * freq, octaves));
  }
  return pts;
}

/** Fill the polygon under a ridge down to `bottom`. */
export function fillUnder(g: G, pts: readonly number[], bottom: number, fill: string | CanvasGradient): void {
  g.beginPath();
  g.moveTo(pts[0]!, bottom);
  for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
  g.lineTo(pts[pts.length - 2]!, bottom);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

export function strokePts(g: G, pts: readonly number[], color: string, width: number): void {
  g.beginPath();
  g.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

export function poly(g: G, pts: readonly number[]): void {
  g.beginPath();
  g.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
  g.closePath();
}

// ───────────────────────────── scatter ─────────────────────────────

export function stars(g: G, w: number, maxY: number, count: number, seed: number, color = '#ffffff', maxA = 0.9): void {
  const rnd = createRng(seed);
  for (let i = 0; i < count; i++) {
    const x = rnd() * w;
    const y = Math.pow(rnd(), 1.3) * maxY;
    const a = (0.2 + rnd() * 0.8) * maxA * (1 - 0.55 * (y / maxY));
    const s = rnd() < 0.12 ? 1.3 : 0.7;
    g.fillStyle = rgba(color, a);
    g.fillRect(x, y, s, s);
  }
}

export function rain(g: G, w: number, h: number, count: number, seed: number, color: string, alpha: number, len: number, slant: number, y0 = 0): void {
  const rnd = createRng(seed);
  g.lineWidth = 0.8;
  g.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rnd() * (w + 60) - 20;
    const y = y0 + rnd() * (h - y0);
    const l = len * (0.5 + rnd());
    g.strokeStyle = rgba(color, alpha * (0.35 + rnd() * 0.65));
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - l * slant, y + l);
    g.stroke();
  }
}

/** Fine film grain so flat gradients read as paint. */
export function grain(g: G, w: number, h: number, seed: number, amount: number): void {
  const rnd = createRng(seed);
  const n = Math.round(w * h * 0.05);
  for (let i = 0; i < n; i++) {
    g.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${amount})` : `rgba(0,0,0,${amount * 1.4})`;
    g.fillRect(rnd() * w, rnd() * h, 0.55, 0.55);
  }
}

/** Wavy vertical light smear reflected in water (neon, lava, aurora, sun). */
export function smear(g: G, x: number, y0: number, y1: number, width: number, color: string, a: number, seed: number): void {
  const rnd = createRng(seed);
  let y = y0;
  while (y < y1) {
    const seg = 1.2 + rnd() * 3.2;
    const k = 1 - (y - y0) / Math.max(1, y1 - y0);
    if (rnd() < 0.78) {
      const wob = (rnd() - 0.5) * width * 0.5;
      g.fillStyle = rgba(color, a * k * (0.45 + rnd() * 0.55));
      g.fillRect(x - width / 2 + wob, y, width * (0.55 + rnd() * 0.6), seg);
    }
    y += seg + 0.6 + rnd() * 1.4;
  }
}

// ───────────────────────────── scene contract ─────────────────────────────

/** `TrackCatalogEntry.card`: the palette every painter is derived from. */
export interface CardPalette { sky: string; horizon: string; water: string; accent: string }

/** Reference card size every scene is composed for (the screen scales the canvases with CSS). */
export const CARD_W = 232;
export const CARD_H = 172;

export interface TrackCardScene {
  /** Static key art. When `skyAnim` exists the sky region is left transparent (the sky layer sits beneath). */
  paint(g: G, W: number, H: number, c: CardPalette, scale: number): void;
  /** Animated sky painted onto the layer beneath the static art (sky, stars, aurora...). */
  skyAnim?(g: G, W: number, H: number, c: CardPalette, t: number): void;
  /** Lightweight animated overlay (rain, embers, sparkles, lightning) above the static art. */
  fx(g: G, W: number, H: number, c: CardPalette, t: number): void;
}
