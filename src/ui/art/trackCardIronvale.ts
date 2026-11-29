/**
 * IRONVALE SPILLWAY key art: Category-4 storm twilight over a brutalist hydroelectric dam. Churning slate cloud,
 * lightning, sodium warning lamps, white-water pouring out of the spillway gates into a dark jade gorge.
 */
import { createRng } from '../../core/math';
import {
  additive, blob, fillUnder, glow, grain, linear, mix, rain, ridge, smear, strokePts, vignette,
  type CardPalette, type G, type TrackCardScene,
} from './trackCardKit';

const BAYS = 5;

function geom(W: number, H: number) {
  const u = W / 232;
  const hy = H * 0.62;
  const crest = H * 0.37;
  const L = W * 0.07;
  const R = W * 0.93;
  const bayW = 17 * u;
  const bays: number[] = [];
  for (let i = 0; i < BAYS; i++) bays.push(W * 0.5 + (i - (BAYS - 1) / 2) * 31 * u);
  return { u, hy, crest, L, R, bayW, bays };
}

function paint(g: G, W: number, H: number, c: CardPalette): void {
  const { u, hy, crest, L, R, bayW, bays } = geom(W, H);
  const rnd = createRng(2202);

  // ── storm sky
  g.fillStyle = linear(g, 0, 0, 0, hy, [[0, '#0b121c'], [0.4, mix(c.sky, c.horizon, 0.18)], [0.8, mix(c.sky, c.horizon, 0.85)], [1, mix(c.horizon, '#9bbbe0', 0.35)]]);
  g.fillRect(0, 0, W, hy + 1);
  // storm glow hiding behind the cloud deck
  additive(g, () => { glow(g, W * 0.64, H * 0.14, H * 0.6, '#7ea6e6', 0.3); glow(g, W * 0.2, H * 0.3, H * 0.4, '#5f86c0', 0.14); });
  // churning cloud masses: dark bodies, cold-lit bellies
  for (let band = 0; band < 3; band++) {
    const y = H * (0.04 + band * 0.1);
    for (let i = 0; i < 12; i++) {
      const x = (i / 11) * (W + 50 * u) - 25 * u + (rnd() - 0.5) * 18 * u;
      const r = (22 + rnd() * 26) * u;
      blob(g, x, y + rnd() * 10 * u, r * 1.5, r * 0.8, band === 0 ? '#070b12' : '#101826', 0.72);
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = rnd() * W;
    const y = H * (0.12 + rnd() * 0.2);
    blob(g, x, y, (14 + rnd() * 20) * u, (5 + rnd() * 6) * u, '#6f92c4', 0.3);
  }
  // wind-torn fragments right above the dam
  for (let i = 0; i < 7; i++) blob(g, rnd() * W, crest - (6 + rnd() * 20) * u, (16 + rnd() * 18) * u, (3 + rnd() * 3) * u, '#27374d', 0.55);

  // ── gorge walls (dark iron rock)
  const gl = ridge(0, W * 0.22, 3 * u, H * 0.55, H * 0.42, 0.045, 31, 4);
  fillUnder(g, gl, H, '#05080d');
  const gr = ridge(W * 0.78, W, 3 * u, H * 0.55, H * 0.42, 0.045, 47, 4);
  fillUnder(g, gr, H, '#05080d');
  strokePts(g, gl, 'rgba(90,130,190,.28)', 1);
  strokePts(g, gr, 'rgba(90,130,190,.28)', 1);

  // ── the dam
  g.fillStyle = linear(g, 0, crest, 0, hy + 6 * u, [[0, '#7e8b99'], [0.25, '#56626f'], [0.7, '#2a343f'], [1, '#141b23']]);
  g.fillRect(L, crest, R - L, hy + 6 * u - crest);
  // vertical buttress ribs
  for (let i = 0; i < 17; i++) {
    const x = L + ((R - L) / 17) * i;
    g.fillStyle = i % 2 ? 'rgba(0,0,0,.2)' : 'rgba(255,255,255,.05)';
    g.fillRect(x, crest, (R - L) / 17, hy - crest + 6 * u);
  }
  // lift joints and rain-streak stains
  g.strokeStyle = 'rgba(0,0,0,.28)';
  g.lineWidth = 0.7;
  for (let y = crest + 12 * u; y < hy; y += 13 * u) { g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); }
  for (let i = 0; i < 40; i++) {
    const x = L + rnd() * (R - L);
    g.fillStyle = `rgba(8,14,20,${0.1 + rnd() * 0.15})`;
    g.fillRect(x, crest + rnd() * 20 * u, 0.9 + rnd(), 12 * u + rnd() * 40 * u);
  }
  // crest road, parapet and intake towers
  g.fillStyle = '#0e141b';
  g.fillRect(L - 3 * u, crest - 5 * u, R - L + 6 * u, 5 * u);
  g.fillStyle = '#3d4854';
  g.fillRect(L - 3 * u, crest - 5.6 * u, R - L + 6 * u, 1.1 * u);
  for (const tx of [W * 0.17, W * 0.83]) {
    g.fillStyle = '#1a222c';
    g.fillRect(tx - 9 * u, crest - 23 * u, 18 * u, 19 * u);
    g.fillStyle = '#34414f';
    g.fillRect(tx - 9 * u, crest - 23 * u, 18 * u, 2 * u);
    g.fillStyle = 'rgba(255,170,60,.85)';
    for (let k = 0; k < 3; k++) g.fillRect(tx - 6.5 * u + k * 5 * u, crest - 17 * u, 2.4 * u, 4 * u);
  }
  // gantry crane silhouette
  g.strokeStyle = '#0a0f15';
  g.lineWidth = 1.3 * u;
  g.beginPath();
  g.moveTo(W * 0.66, crest - 5 * u); g.lineTo(W * 0.66, crest - 28 * u); g.lineTo(W * 0.76, crest - 28 * u);
  g.moveTo(W * 0.66, crest - 28 * u); g.lineTo(W * 0.6, crest - 22 * u);
  g.moveTo(W * 0.74, crest - 28 * u); g.lineTo(W * 0.74, crest - 17 * u);
  g.stroke();
  // sodium crest lamps
  const lamps: number[] = [];
  for (let x = L + 8 * u; x < R; x += 22 * u) lamps.push(x);
  for (const x of lamps) { g.fillStyle = '#0a0f15'; g.fillRect(x - 0.5 * u, crest - 11 * u, 1 * u, 6 * u); }
  additive(g, () => {
    for (const x of lamps) { glow(g, x, crest - 11 * u, 9 * u, c.accent, 0.7); }
  });

  // spillway gates with water pouring out
  for (const bx of bays) {
    const top = crest + 14 * u;
    g.fillStyle = '#05090d';
    g.beginPath();
    g.moveTo(bx - bayW / 2, hy);
    g.lineTo(bx - bayW / 2, top + bayW * 0.45);
    g.quadraticCurveTo(bx - bayW / 2, top, bx, top);
    g.quadraticCurveTo(bx + bayW / 2, top, bx + bayW / 2, top + bayW * 0.45);
    g.lineTo(bx + bayW / 2, hy);
    g.closePath();
    g.fill();
    // the outflow, widening toward the plunge pool
    g.fillStyle = linear(g, 0, top + 10 * u, 0, hy + 4 * u, [[0, 'rgba(120,200,190,.15)'], [0.3, 'rgba(210,240,238,.85)'], [1, 'rgba(235,250,250,.95)']]);
    g.beginPath();
    g.moveTo(bx - bayW * 0.34, top + 12 * u);
    g.lineTo(bx + bayW * 0.34, top + 12 * u);
    g.lineTo(bx + bayW * 0.56, hy + 3 * u);
    g.lineTo(bx - bayW * 0.56, hy + 3 * u);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.35)';
    for (let k = 0; k < 4; k++) g.fillRect(bx - bayW * 0.3 + k * bayW * 0.2, top + 16 * u, 1 * u, hy - top - 14 * u);
    // pier highlight
    g.fillStyle = 'rgba(160,180,200,.18)';
    g.fillRect(bx + bayW / 2 + 1 * u, top + 6 * u, 1.4 * u, hy - top);
  }

  // ── plunge pool: dark jade water with aerated churn
  g.fillStyle = linear(g, 0, hy, 0, H, [[0, '#2c7d7a'], [0.12, '#134a4c'], [0.4, c.water], [1, '#030b0e']]);
  g.fillRect(0, hy, W, H - hy);
  for (const bx of bays) {
    blob(g, bx, hy + 1 * u, bayW * 1.25, 7 * u, '#e7fbfa', 0.8);
    blob(g, bx, hy - 5 * u, bayW * 0.9, 14 * u, '#cfeeee', 0.38);
    blob(g, bx, hy + 9 * u, bayW * 1.6, 9 * u, '#7fd3c6', 0.35);
  }
  additive(g, () => {
    for (let i = 0; i < 110; i++) {
      const f = Math.pow(rnd(), 1.4);
      const y = hy + 1 * u + f * (H - hy) * 0.9;
      const x = bays[Math.floor(rnd() * BAYS)]! + (rnd() - 0.5) * (30 + f * 60) * u;
      g.fillStyle = `rgba(210,245,240,${0.1 + (1 - f) * 0.35 * rnd()})`;
      g.fillRect(x, y, (2 + rnd() * 9 + f * 8) * u, 0.7 + f);
    }
  });
  // lamp reflections
  additive(g, () => {
    for (const x of lamps) smear(g, x, hy + 2 * u, H, 2.2 * u, c.accent, 0.34, 600 + Math.round(x));
    for (const bx of bays) smear(g, bx, hy + 2 * u, hy + 40 * u, bayW * 0.7, '#d6fff6', 0.16, 900 + Math.round(bx));
  });
  // wave chop in perspective
  g.lineWidth = 0.8;
  for (let i = 0; i < 70; i++) {
    const f = Math.pow(rnd(), 1.6);
    const y = hy + 6 * u + f * (H - hy - 6 * u);
    const x = rnd() * W;
    g.strokeStyle = `rgba(20,50,55,${0.3 + f * 0.3})`;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (4 + f * 22) * u, y + 0.3);
    g.stroke();
  }

  // ── rain, orange rim light on the gorge, grade
  g.save();
  rain(g, W, H, 70, 77, '#b4cdf5', 0.2, 15 * u, 0.3);
  g.restore();
  vignette(g, W, H, 0.5, '#02050a');
  grain(g, W, H, 4, 0.035);
}

interface Drop { x: number; y: number; v: number; l: number; a: number }
let drops: Drop[] | null = null;

function fx(g: G, W: number, H: number, c: CardPalette, t: number): void {
  const { u, crest, bays, bayW, hy } = geom(W, H);
  if (!drops) {
    const rnd = createRng(3303);
    drops = [];
    for (let i = 0; i < 70; i++) drops.push({ x: rnd() * (W + 40), y: rnd() * H, v: 120 + rnd() * 90, l: 7 + rnd() * 9, a: 0.16 + rnd() * 0.2 });
  }
  g.lineWidth = 0.8;
  g.lineCap = 'round';
  for (const d of drops) {
    const y = (d.y + t * d.v * u * 0.6) % (H + 20) - 10;
    const x = d.x - (y * 0.3) + 20;
    g.strokeStyle = `rgba(196,216,255,${d.a})`;
    g.beginPath();
    g.moveTo(x % (W + 40) - 10, y);
    g.lineTo((x % (W + 40)) - 10 - d.l * 0.3 * u, y + d.l * u);
    g.stroke();
  }
  additive(g, () => {
    // spillway streaks sliding down
    for (let b = 0; b < BAYS; b++) {
      for (let k = 0; k < 4; k++) {
        const f = ((t * 0.55 + k * 0.25 + b * 0.13) % 1);
        const y = crest + 18 * u + f * (hy - crest - 16 * u);
        g.fillStyle = `rgba(240,255,252,${0.5 * (1 - f * 0.6)})`;
        g.fillRect(bays[b]! - bayW * 0.3 + k * bayW * 0.2, y, 1.1 * u, 8 * u);
      }
    }
    // sodium lamps breathe
    glow(g, W * 0.5, crest - 11 * u, W * 0.36, c.accent, 0.05 + 0.03 * Math.sin(t * 3.1));
  });
  // lightning: double flash every ~5.4 s
  const P = 5.4;
  const n = Math.floor(t / P);
  const ph = t - n * P;
  const f = ph < 0.08 ? 1 - ph / 0.08 : ph > 0.17 && ph < 0.3 ? 0.8 * (1 - (ph - 0.17) / 0.13) : 0;
  if (f > 0.02) {
    const rnd = createRng(n * 977 + 13);
    additive(g, () => {
      const wash = g.createLinearGradient(0, 0, 0, H * 0.7);
      wash.addColorStop(0, `rgba(160,190,255,${0.38 * f})`);
      wash.addColorStop(1, 'rgba(160,190,255,0)');
      g.fillStyle = wash;
      g.fillRect(0, 0, W, H);
    });
    let x = W * (0.2 + rnd() * 0.55);
    let y = 0;
    const pts = [x, y];
    while (y < crest - 8 * u) {
      y += (6 + rnd() * 9) * u;
      x += (rnd() - 0.5) * 16 * u;
      pts.push(x, y);
    }
    g.save();
    g.shadowColor = 'rgba(170,200,255,1)';
    g.shadowBlur = 8 * u;
    strokePts(g, pts, `rgba(255,255,255,${f})`, 1.5 * u);
    strokePts(g, pts.slice(Math.floor(pts.length / 3) * 2 % pts.length), `rgba(200,220,255,${f * 0.6})`, 0.7 * u);
    g.restore();
  }
}

export const ironvaleScene: TrackCardScene = { paint, fx };
