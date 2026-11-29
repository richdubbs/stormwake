/**
 * FROSTMAW FJORD key art: polar twilight, undulating emerald-and-violet aurora ribbons (animated sky layer that sits
 * beneath the static art), faceted blue glacier walls closing into a fjord, black-cobalt meltwater full of brash
 * ice, aurora reflections and a tiny nuclear icebreaker cutting the strait.
 */
import { createRng, lerp } from '../../core/math';
import {
  additive, blob, fbm, glow, grain, linear, makeNoise, mix, poly, rgba, smear, strokePts, vignette,
  type CardPalette, type G, type Noise1, type TrackCardScene,
} from './trackCardKit';

const geom = (W: number, H: number) => ({ u: W / 232, hy: H * 0.58 });

interface Star { x: number; y: number; a: number; ph: number; sp: number }
let starList: Star[] | null = null;
let auroraNoise: Noise1 | null = null;

const RIBBONS: readonly { y: number; amp: number; ext: number; k: number; ph: number; sp: number; lo: string; mid: string; hi: string; a: number }[] = [
  { y: 0.26, amp: 0.05, ext: 0.3, k: 0.03, ph: 0.4, sp: 0.32, lo: '#46ffb2', mid: '#2fd6a0', hi: '#8a5cff', a: 1 },
  { y: 0.2, amp: 0.06, ext: 0.26, k: 0.021, ph: 2.1, sp: 0.23, lo: '#7dffd0', mid: '#37e6c0', hi: '#b06cff', a: 0.8 },
  { y: 0.12, amp: 0.045, ext: 0.22, k: 0.037, ph: 4.4, sp: 0.4, lo: '#b49cff', mid: '#8a5cff', hi: '#ff5ce0', a: 0.62 },
];

function skyAnim(g: G, W: number, H: number, c: CardPalette, t: number): void {
  const { u, hy } = geom(W, H);
  g.fillStyle = linear(g, 0, 0, 0, hy + 2, [[0, '#03051a'], [0.45, c.sky], [0.85, mix(c.sky, '#12627a', 0.55)], [1, mix(c.sky, '#1f7d86', 0.7)]]);
  g.fillRect(0, 0, W, hy + 2);
  if (!starList) {
    const rnd = createRng(3303);
    starList = [];
    for (let i = 0; i < 90; i++) starList.push({ x: rnd() * W, y: Math.pow(rnd(), 1.2) * hy * 0.85, a: 0.25 + rnd() * 0.7, ph: rnd() * 6.28, sp: 0.6 + rnd() * 1.5 });
  }
  for (const s of starList) {
    g.fillStyle = `rgba(235,245,255,${s.a * (0.65 + 0.35 * Math.sin(t * s.sp + s.ph))})`;
    g.fillRect(s.x, s.y, s.a > 0.8 ? 1.2 : 0.8, s.a > 0.8 ? 1.2 : 0.8);
  }
  auroraNoise ??= makeNoise(88);
  additive(g, () => {
    for (let r = 0; r < RIBBONS.length; r++) {
      const rb = RIBBONS[r]!;
      const unit = g.createLinearGradient(0, 0, 0, 1);
      unit.addColorStop(0, rgba(rb.hi, 0));
      unit.addColorStop(0.36, rgba(rb.hi, 0.22));
      unit.addColorStop(0.7, rgba(rb.mid, 0.5));
      unit.addColorStop(0.93, rgba(rb.lo, 0.95));
      unit.addColorStop(1, rgba(rb.lo, 0));
      g.fillStyle = unit;
      for (let x = -2; x < W + 2; x += 1.25 * u) {
        const yc = H * rb.y + Math.sin(x * rb.k + rb.ph + t * rb.sp) * H * rb.amp + Math.sin(x * rb.k * 0.4 + rb.ph * 1.7 - t * rb.sp * 0.6) * H * rb.amp * 0.9;
        const n = fbm(auroraNoise!, x * 0.045 + t * 0.35 + r * 9, 2);
        const ext = H * rb.ext * (0.45 + 0.9 * n);
        g.save();
        g.globalAlpha = rb.a * (0.55 + 0.45 * fbm(auroraNoise!, x * 0.05 - t * 0.22 + r * 4, 2));
        g.translate(x, yc - ext * 0.55);
        g.scale(1, ext);
        g.fillRect(0, 0, (2 + 2.2 * fbm(auroraNoise!, x * 0.31 + r * 5, 1)) * u, 1);
        g.restore();
      }
    }
    for (let r = 0; r < RIBBONS.length; r++) {
      const rb = RIBBONS[r]!;
      for (let x = 0; x <= W; x += 22 * u) {
        const yc = H * rb.y + Math.sin(x * rb.k + rb.ph + t * rb.sp) * H * rb.amp + Math.sin(x * rb.k * 0.4 + rb.ph * 1.7 - t * rb.sp * 0.6) * H * rb.amp * 0.9;
        blob(g, x, yc - H * rb.ext * 0.15, 26 * u, H * rb.ext * 0.55, rb.mid, 0.12 * rb.a);
      }
    }
    glow(g, W * 0.5, hy, W * 0.5, '#44ffd0', 0.18);
  });
}

function glacierWall(g: G, W: number, H: number, hy: number, u: number, seed: number, reach: number, topY: number): void {
  const rnd = createRng(seed);
  const n = makeNoise(seed + 5);
  const xe = W * reach;
  const pts: number[] = [];
  for (let x = 0; x <= xe; x += 2.2 * u) {
    const f = x / xe;
    const base = lerp(topY, hy - 22 * u, Math.pow(f, 0.85));
    const jag = (fbm(n, x * 0.05, 4) - 0.35) * 40 * u * (1 - f * 0.55);
    pts.push(x, base - jag + (Math.floor(x / (2.2 * u)) % 3 === 0 ? -1.2 * u * rnd() : 0));
  }
  pts.push(xe, hy + 1, 0, H * 0.78);
  g.save();
  poly(g, pts);
  g.fillStyle = linear(g, 0, 0, 0, H * 0.78, [[0, '#e6fbff'], [0.22, '#9fe2fa'], [0.5, '#3f93d6'], [0.78, '#16498f'], [1, '#0a2a5e']]);
  g.fill();
  g.clip();
  // atmospheric lightening toward the vanishing point
  g.fillStyle = linear(g, 0, 0, xe, 0, [[0, 'rgba(120,225,240,0)'], [1, 'rgba(140,235,235,.38)']]);
  g.fillRect(0, 0, xe, H);
  // faceted planes
  for (let i = 0; i < 52; i++) {
    const px = rnd() * xe;
    const py = rnd() * H * 0.78;
    const s = (8 + rnd() * 26) * u;
    const dark = rnd() < 0.5;
    g.fillStyle = dark ? `rgba(6,34,86,${0.1 + rnd() * 0.16})` : `rgba(225,252,255,${0.08 + rnd() * 0.2})`;
    poly(g, [px, py, px + s * (0.6 + rnd()), py + s * 0.3 * (rnd() - 0.2), px + s * 0.4 * rnd(), py + s * (0.7 + rnd())]);
    g.fill();
  }
  // vertical ice striations and fractures
  for (let i = 0; i < 26; i++) {
    const x = rnd() * xe;
    g.fillStyle = `rgba(6,40,100,${0.06 + rnd() * 0.1})`;
    g.fillRect(x, rnd() * H * 0.3, 0.8 * u, (20 + rnd() * 70) * u);
  }
  for (let i = 0; i < 14; i++) {
    let x = rnd() * xe;
    let y = H * (0.08 + rnd() * 0.25);
    const crack = [x, y];
    for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 12 * u; y += (6 + rnd() * 10) * u; crack.push(x, y); }
    strokePts(g, crack, 'rgba(235,252,255,.45)', 0.6 * u);
    strokePts(g, crack.map((v, j) => (j % 2 ? v + 0.9 * u : v)), 'rgba(8,40,100,.35)', 0.5 * u);
  }
  // subsurface glow and meltline
  additive(g, () => {
    for (let i = 0; i < 8; i++) blob(g, rnd() * xe, H * (0.35 + rnd() * 0.3), (14 + rnd() * 20) * u, (8 + rnd() * 10) * u, '#58eaff', 0.16);
    glow(g, xe * 0.85, hy - 6 * u, 26 * u, '#7affee', 0.22);
  });
  g.fillStyle = linear(g, 0, hy - 8 * u, 0, H * 0.78, [[0, 'rgba(10,50,110,0)'], [1, 'rgba(2,14,40,.55)']]);
  g.fillRect(0, hy - 8 * u, xe, H);
  g.restore();
  // aurora-lit rim on the crest
  strokePts(g, pts.slice(0, pts.length - 4), 'rgba(160,255,214,.6)', 1.1 * u);
}

function floe(g: G, x: number, y: number, s: number, rnd: () => number): void {
  const n = 6;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
    const r = s * (0.7 + rnd() * 0.5);
    pts.push(x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r * 0.5);
  }
  g.fillStyle = 'rgba(0,14,40,.55)';
  poly(g, pts.map((v, i) => (i % 2 ? v + s * 0.28 : v)));
  g.fill();
  g.fillStyle = linear(g, x - s, y - s * 0.5, x + s, y + s * 0.5, [[0, '#f0fdff'], [0.6, '#a8e6f8'], [1, '#5fb2e4']]);
  poly(g, pts);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,.7)';
  g.lineWidth = 0.6;
  g.stroke();
}

function paint(g: G, W: number, H: number, c: CardPalette): void {
  const { u, hy } = geom(W, H);
  const rnd = createRng(3303);

  // distant peaks and mist (sky stays transparent: the animated sky layer is beneath)
  const far: number[] = [];
  const fn = makeNoise(21);
  for (let x = 0; x <= W; x += 3 * u) far.push(x, hy - (10 + 34 * fbm(fn, x * 0.03, 3)) * u * (0.6 + 0.8 * Math.abs(x / W - 0.5)));
  poly(g, [...far, W, hy + 2, 0, hy + 2]);
  g.fillStyle = linear(g, 0, hy - 40 * u, 0, hy, [[0, '#7fc8e8'], [1, '#3f86b4']]);
  g.fill();
  additive(g, () => { glow(g, W * 0.5, hy - 4 * u, W * 0.42, '#78ffe0', 0.38); });

  // water
  g.fillStyle = linear(g, 0, hy, 0, H, [[0, '#17608a'], [0.08, '#0d3a66'], [0.3, c.water], [1, '#020816']]);
  g.fillRect(0, hy, W, H - hy);
  // aurora reflections
  additive(g, () => {
    const cols: [number, string, number][] = [[0.3, '#3ce6a8', 0.3], [0.46, '#7dffd0', 0.34], [0.58, '#8a5cff', 0.26], [0.7, '#3ce6a8', 0.24], [0.5, '#b06cff', 0.14]];
    cols.forEach(([f, col, a], i) => smear(g, W * f, hy + 1, H, 28 * u, col, a, 40 + i * 9));
    for (let i = 0; i < 80; i++) {
      const f = Math.pow(rnd(), 1.5);
      g.fillStyle = `rgba(190,255,240,${0.05 + 0.18 * (1 - f) * rnd()})`;
      g.fillRect(W * (0.2 + 0.6 * rnd()), hy + 2 + f * (H - hy), (3 + rnd() * 14) * u, 0.8);
    }
  });

  // icebreaker in the strait: orange superstructure, white wake
  const bx = W * 0.56;
  const by = hy + 12 * u;
  g.fillStyle = 'rgba(235,250,255,.7)';
  poly(g, [bx - 14 * u, by + 1.6 * u, bx - 34 * u, by + 4.5 * u, bx - 32 * u, by + 5.6 * u, bx - 12 * u, by + 2.6 * u]);
  g.fill();
  g.fillStyle = '#14181f';
  poly(g, [bx - 15 * u, by - 3 * u, bx + 12 * u, by - 3 * u, bx + 16 * u, by + 1.5 * u, bx - 14 * u, by + 1.5 * u]);
  g.fill();
  g.fillStyle = '#ff7a1a';
  g.fillRect(bx - 8 * u, by - 7 * u, 12 * u, 4 * u);
  g.fillStyle = '#e9f2f8';
  g.fillRect(bx - 5 * u, by - 10 * u, 6 * u, 3 * u);
  g.fillStyle = '#ffb347';
  for (let k = 0; k < 4; k++) g.fillRect(bx - 7 * u + k * 2.6 * u, by - 6 * u, 1.2 * u, 1 * u);
  additive(g, () => { glow(g, bx - 2 * u, by - 5 * u, 12 * u, '#ff9a3a', 0.3); });

  // glacier walls
  glacierWall(g, W, H, hy, u, 515, 0.48, H * 0.02);
  g.save();
  g.translate(W, 0);
  g.scale(-1, 1);
  glacierWall(g, W, H, hy, u, 727, 0.46, H * 0.1);
  g.restore();

  // brash ice
  const nf = 22;
  for (let i = 0; i < nf; i++) {
    const f = Math.pow(i / (nf - 1), 1.4);
    const y = hy + 5 * u + f * (H - hy - 8 * u);
    const x = W * (0.18 + rnd() * 0.64);
    floe(g, x, y, (1.4 + f * 7.5) * u * (0.6 + rnd() * 0.7), rnd);
  }
  floe(g, W * 0.07, H * 0.9, 13 * u, rnd);
  floe(g, W * 0.95, H * 0.86, 11 * u, rnd);

  vignette(g, W, H, 0.46, '#020818');
  grain(g, W, H, 12, 0.03);
}

interface Flake { x: number; y: number; v: number; r: number; ph: number }
interface Glint { x: number; y: number; ph: number }
let flakes: Flake[] | null = null;
let glints: Glint[] | null = null;

function fx(g: G, W: number, H: number, _c: CardPalette, t: number): void {
  const { u, hy } = geom(W, H);
  if (!flakes) {
    const rnd = createRng(909);
    flakes = [];
    for (let i = 0; i < 30; i++) flakes.push({ x: rnd() * W, y: rnd() * H, v: 6 + rnd() * 9, r: 0.5 + rnd() * 0.9, ph: rnd() * 6.28 });
    glints = [];
    for (let i = 0; i < 10; i++) glints.push({ x: rnd() < 0.5 ? rnd() * W * 0.4 : W * (0.6 + rnd() * 0.4), y: H * (0.1 + rnd() * 0.5), ph: rnd() * 6.28 });
  }
  g.fillStyle = 'rgba(240,250,255,.75)';
  for (const f of flakes) {
    const y = (f.y + t * f.v * u * 0.5) % (H + 4) - 2;
    const x = f.x + Math.sin(t * 0.5 + f.ph) * 5 * u;
    g.globalAlpha = 0.35 + f.r * 0.4;
    g.beginPath();
    g.arc(x, y, f.r * u, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  additive(g, () => {
    for (const s of glints!) {
      const k = Math.max(0, Math.sin(t * 1.3 + s.ph));
      const a = k * k * k;
      if (a < 0.06) continue;
      g.fillStyle = `rgba(210,255,255,${a})`;
      g.fillRect(s.x - 3.2 * u, s.y - 0.3, 6.4 * u, 0.6);
      g.fillRect(s.x - 0.3, s.y - 2.4 * u, 0.6, 4.8 * u);
      glow(g, s.x, s.y, 4 * u, '#8cffff', a * 0.5);
    }
    // aurora shimmer on the water
    const a1 = 0.1 + 0.06 * Math.sin(t * 0.9);
    const a2 = 0.08 + 0.05 * Math.sin(t * 0.7 + 2);
    smear(g, W * 0.4, hy + 2, H, 34 * u, '#46ffb2', a1, 1000 + Math.floor(t * 3));
    smear(g, W * 0.62, hy + 2, H, 30 * u, '#8a5cff', a2, 2000 + Math.floor(t * 3));
  });
}

export const frostmawScene: TrackCardScene = { paint, skyAnim, fx };
