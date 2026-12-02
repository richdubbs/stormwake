/**
 * SYNESTHESIA RAPIDS key art: a rainbow river running out of a nebula twilight, a petal lotus arch, equalizer
 * monoliths, a wireframe sky whale, a neon mandala, and the ride itself: a neon coaster rail over the horizon (a lift hill, a
 * drop, two smaller hills) with a lit car that crawls along it, and a little arch of light in the river bank that is a hidden
 * way in.
 *
 * Layers: `skyAnim` (nebula and slowly turning star trails, under a transparent sky), `paint` (static art) and `fx`
 * (mandala, jellyfish, the coaster car, light streaks). All motion is slow and smooth: nothing blinks, nothing changes
 * brightness faster than about once in three seconds, and the mandala passes spokes at under 1 Hz. The coaster car takes
 * 40 s for the rail. The key art stays inside the middle 190 px so a narrower card can crop the sides.
 */
import { createRng } from '../../core/math';
import {
  additive, blob, glow, grain, linear, mix, poly, rgba, strokePts, vignette, type CardPalette, type G,
  type TrackCardScene,
} from './trackCardKit';

const TAU = Math.PI * 2;
/** Spectrum used for the river bands, trails and monolith caps (none of them a pure red). */
export const SYN_CARD_HUES = ['#ff4fd8', '#8a4dff', '#4a7dff', '#22e6ff', '#2dffc8', '#ffe14d'] as const;
/** Mandala spokes and its turning rate (rad/s): spoke passages stay below 1 Hz. */
export const SYN_CARD_SPOKES = 12;
export const SYN_CARD_SPIN = 0.3;

const geometry = (W: number, H: number) => ({
  u: W / 232,
  hy: H * 0.56,
  cx: W * 0.5,
  mandala: { x: W * 0.69, y: H * 0.2, r: H * 0.15 },
});

/** Height of a hill that rises smoothly between a and b of the way along the rail and falls fast by c (0..1 each). */
function hill(t: number, a: number, b: number, c: number): number {
  const ease = (x: number): number => x * x * (3 - 2 * x);
  if (t <= a || t >= c) return 0;
  return t < b ? ease((t - a) / (b - a)) : 1 - ease(Math.pow((t - b) / (c - b), 0.8));
}

/** The coaster rail over the horizon: x, y of the rail at 0..1 along it. A long lift hill, a drop, two smaller hills. */
function rail(W: number, H: number, t: number): { x: number; y: number } {
  const { hy } = geometry(W, H);
  const rise = hill(t, 0.06, 0.3, 0.42) * 0.3 + hill(t, 0.44, 0.58, 0.67) * 0.17 + hill(t, 0.7, 0.82, 0.9) * 0.1;
  return { x: W * (0.03 + 0.94 * t), y: hy - H * 0.035 - rise * H * 0.55 };
}

/** Centre line and half width of the river at depth k (0 at the horizon, 1 at the bottom edge). */
function river(W: number, H: number, k: number): { x: number; y: number; half: number } {
  const { hy, u } = geometry(W, H);
  const y = hy + (H - hy + 2) * Math.pow(k, 1.35);
  const x = W * 0.5 + Math.sin(k * 4.4 + 0.5) * 20 * u * (1 - k * 0.55);
  return { x, y, half: (2.5 + 96 * Math.pow(k, 1.5)) * u };
}

function skyAnim(g: G, W: number, H: number, c: CardPalette, t: number): void {
  const { hy, u } = geometry(W, H);
  g.fillStyle = linear(g, 0, 0, 0, hy, [
    [0, mix(c.sky, '#000000', 0.45)], [0.45, c.sky], [0.82, mix(c.sky, c.horizon, 0.5)], [1, c.horizon],
  ]);
  g.fillRect(0, 0, W, hy + 2);
  additive(g, () => {
    // drifting nebula clouds
    const clouds: ReadonlyArray<readonly [number, number, number, number, string]> = [
      [0.2, 0.3, 60, 22, '#8a4dff'], [0.74, 0.5, 70, 18, '#ff4fd8'], [0.46, 0.16, 52, 20, '#22e6ff'],
      [0.9, 0.14, 40, 24, '#4a7dff'], [0.08, 0.62, 48, 14, '#2dffc8'],
    ];
    clouds.forEach(([x, y, rx, ry, colour], i) => {
      const drift = Math.sin(t * 0.07 + i * 1.7) * 7 * u;
      blob(g, x * W + drift, y * hy, rx * u, ry * u, colour, 0.2);
    });
    // star trails turning about a pole above the left of the card
    const px = W * 0.28;
    const py = H * 0.1;
    const rnd = createRng(6606);
    g.lineCap = 'round';
    for (let i = 0; i < 44; i++) {
      const radius = (8 + rnd() * 150) * u;
      const start = rnd() * TAU + t * (0.025 + 0.012 * (i % 3));
      const sweep = 0.08 + rnd() * 0.32;
      g.strokeStyle = rgba(i % 5 === 0 ? c.accent : i % 2 === 0 ? '#c9f4ff' : '#c9a2ff', 0.16 + rnd() * 0.4);
      g.lineWidth = (0.45 + rnd() * 0.7) * u;
      g.beginPath();
      g.arc(px, py, radius, start, start + sweep);
      g.stroke();
    }
    glow(g, W * 0.5, hy, H * 0.34, c.horizon, 0.42);
  });
}

/** Wireframe whale, nose to the right. */
function whale(g: G, x: number, y: number, s: number, colour: string, alpha: number): void {
  const girth = (k: number): number => Math.sin(Math.PI * Math.pow(Math.min(1, k * 0.94 + 0.02), 0.62)) * 9 * s;
  const at = (k: number, v: number): [number, number] => [x + (0.5 - k) * 58 * s, y + v * girth(k) + k * k * 5 * s];
  g.strokeStyle = rgba(colour, alpha);
  g.lineWidth = 0.55;
  for (const v of [-1, -0.62, -0.2, 0.24, 0.66, 1]) {
    const pts: number[] = [];
    for (let i = 0; i <= 18; i++) pts.push(...at(i / 18, v));
    strokePts(g, pts, rgba(colour, alpha), 0.6);
  }
  for (let i = 1; i < 9; i++) {
    const k = i / 9;
    const [px, top] = at(k, -1);
    const bottom = at(k, 1)[1];
    g.beginPath();
    g.ellipse(px, (top + bottom) / 2, 2.2 * s, Math.max(0.2, (bottom - top) / 2), 0, 0, TAU);
    g.stroke();
  }
  const [tx, ty] = at(1, 0);
  strokePts(g, [tx, ty, tx - 9 * s, ty - 7 * s, tx - 6 * s, ty, tx - 9 * s, ty + 6 * s, tx, ty], rgba(colour, alpha), 0.8);
  strokePts(g, [...at(0.28, 0.6), x + 2 * s, y + 17 * s, ...at(0.42, 0.8)], rgba(colour, alpha), 0.7);
}

function lotusArch(g: G, W: number, H: number): void {
  const { u } = geometry(W, H);
  const r = river(W, H, 0.42);
  const span = r.half * 1.32;
  const crown = 40 * u;
  const point = (a: number): [number, number] => [r.x + Math.cos(a) * span, r.y - Math.sin(a) * crown];
  additive(g, () => {
    for (let i = 0; i < 11; i++) {
      const a = Math.PI * (0.08 + (0.84 * i) / 10);
      const [bx, by] = point(a);
      const dx = Math.cos(a) * 0.8;
      const dy = -Math.max(0.35, Math.sin(a));
      const len = (7 + 8 * Math.sin(a)) * u;
      const colour = SYN_CARD_HUES[i % 3]!;
      g.beginPath();
      g.moveTo(bx, by);
      g.quadraticCurveTo(bx + dx * len * 0.5 - dy * len * 0.34, by + dy * len * 0.5 + dx * len * 0.34, bx + dx * len, by + dy * len);
      g.quadraticCurveTo(bx + dx * len * 0.5 + dy * len * 0.34, by + dy * len * 0.5 - dx * len * 0.34, bx, by);
      g.fillStyle = rgba(colour, 0.22);
      g.fill();
      g.strokeStyle = rgba(colour, 0.95);
      g.lineWidth = 0.8 * u;
      g.stroke();
    }
    const arc: number[] = [];
    for (let i = 0; i <= 24; i++) arc.push(...point((Math.PI * i) / 24));
    strokePts(g, arc, rgba('#ff4fd8', 0.35), 4.2 * u);
    strokePts(g, arc, '#ffd9f5', 1.1 * u);
  });
}

/** A small arch of light in the right bank of the river, just brighter than the bank: the way into a hidden route. */
function hiddenDoorway(g: G, W: number, H: number): void {
  const { u } = geometry(W, H);
  const r = river(W, H, 0.3);
  const x = r.x + r.half + 5 * u;
  const base = r.y + 1.5 * u;
  const w = 7 * u;
  const h = 10 * u;
  additive(g, () => {
    glow(g, x, base - h * 0.5, h * 1.2, '#ffe14d', 0.2);
    g.beginPath();
    g.moveTo(x - w / 2, base);
    g.lineTo(x - w / 2, base - h * 0.55);
    g.arc(x, base - h * 0.55, w / 2, Math.PI, 0);
    g.lineTo(x + w / 2, base);
    g.strokeStyle = rgba('#ffe14d', 0.85);
    g.lineWidth = 1.1 * u;
    g.stroke();
    g.fillStyle = rgba('#ffe14d', 0.12);
    g.fill();
  });
}

/** Equalizer monolith columns on both banks, bright caps included. */
function monoliths(g: G, W: number, H: number): void {
  const { u, hy } = geometry(W, H);
  const rnd = createRng(150);
  for (let i = 0; i < 7; i++) {
    const k = 0.1 + i * 0.13;
    const r = river(W, H, k);
    const w = (2 + 8 * k) * u;
    for (const side of [-1, 1] as const) {
      const x = r.x + side * (r.half + (7 + 16 * k) * u);
      const height = (9 + rnd() * 34) * u * (0.35 + k);
      const hue = SYN_CARD_HUES[i % SYN_CARD_HUES.length]!; // mirrored left and right
      const base = Math.max(hy + 1, r.y + 2 * u);
      g.fillStyle = linear(g, 0, base - height, 0, base, [[0, mix('#1b0638', hue, 0.38)], [1, '#12042a']]);
      g.fillRect(x - w / 2, base - height, w, height);
      g.fillStyle = hue;
      g.fillRect(x - w / 2 - 0.3 * u, base - height - 1.6 * u, w + 0.6 * u, 1.6 * u);
    }
  }
}

function paint(g: G, W: number, H: number, c: CardPalette): void {
  const { u, hy } = geometry(W, H);
  const rnd = createRng(6600);

  // ── light waterfalls rising from the horizon
  additive(g, () => {
    for (let i = 0; i < 12; i++) {
      const x = ((i + rnd() * 0.6) / 12) * W;
      if (Math.abs(x - W / 2) < 26 * u) continue;
      const top = hy - (14 + rnd() * 44) * u;
      const colour = SYN_CARD_HUES[(i * 5) % SYN_CARD_HUES.length]!;
      g.fillStyle = linear(g, 0, top, 0, hy, [[0, rgba(colour, 0)], [1, rgba(colour, 0.38)]]);
      g.fillRect(x, top, (1 + rnd() * 2.6) * u, hy - top);
    }
  });
  whale(g, W * 0.27, H * 0.2, 1.05 * u, '#22e6ff', 0.85);
  whale(g, W * 0.84, H * 0.42, 0.45 * u, '#c9a2ff', 0.7);

  // ── the coaster: a neon rail with thin supports, behind the horizon glow of the river
  {
    const N = 90;
    const top: number[] = [];
    const under: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = rail(W, H, i / N);
      top.push(p.x, p.y);
      under.push(p.x, p.y + 1.7 * u);
    }
    additive(g, () => {
      for (let i = 2; i < N - 1; i += 3) {
        const p = rail(W, H, i / N);
        g.fillStyle = rgba(SYN_CARD_HUES[i % 6]!, 0.2);
        g.fillRect(p.x - 0.3 * u, p.y + 1.7 * u, 0.6 * u, hy - p.y);
      }
      strokePts(g, top, rgba('#22e6ff', 0.32), 3.4 * u);
      strokePts(g, under, rgba('#ff4fd8', 0.3), 2.6 * u);
    });
    strokePts(g, top, '#bdf8ff', 0.9 * u);
    strokePts(g, under, '#ffd0f2', 0.7 * u);
  }

  // ── the psychedelic sea
  g.fillStyle = linear(g, 0, hy, 0, H, [[0, mix(c.horizon, c.sky, 0.45)], [0.25, c.sky], [1, '#0b0220']]);
  g.fillRect(0, hy, W, H - hy);
  additive(g, () => {
    for (let i = 0; i < 70; i++) {
      const f = Math.pow(rnd(), 1.5);
      const y = hy + 2 * u + f * (H - hy);
      g.fillStyle = rgba(SYN_CARD_HUES[i % SYN_CARD_HUES.length]!, 0.08 + 0.2 * (1 - f));
      g.fillRect(rnd() * W, y, (3 + rnd() * 14) * u, 0.7 + f);
    }
  });

  // ── the river: rainbow bands between neon rims
  const SLICES = 42;
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i <= SLICES; i++) {
    const r = river(W, H, i / SLICES);
    left.push(r.x - r.half, r.y);
    right.push(r.x + r.half, r.y);
  }
  for (let i = 0; i < SLICES; i++) {
    const a = i * 2;
    const colour = mix(c.water, SYN_CARD_HUES[Math.floor(i / 3) % SYN_CARD_HUES.length]!, 0.55);
    poly(g, [left[a]!, left[a + 1]!, right[a]!, right[a + 1]!, right[a + 2]!, right[a + 3]! + 0.6, left[a + 2]!, left[a + 3]! + 0.6]);
    g.fillStyle = mix(colour, '#12042a', i % 2 === 0 ? 0.3 : 0.38);
    g.fill();
  }
  // oil-slick swirls on the water
  additive(g, () => {
    for (let i = 0; i < 26; i++) {
      const k = 0.15 + 0.85 * Math.pow(rnd(), 0.8);
      const r = river(W, H, k);
      blob(g, r.x + (rnd() - 0.5) * r.half * 1.3, r.y, (5 + 20 * k) * u, (1 + 3 * k) * u, SYN_CARD_HUES[i % 6]!, 0.34);
    }
    strokePts(g, left, rgba('#22e6ff', 0.35), 4 * u);
    strokePts(g, right, rgba('#ff4fd8', 0.35), 4 * u);
  });
  strokePts(g, left, '#bdf8ff', 1.2 * u);
  strokePts(g, right, '#ffd0f2', 1.2 * u);

  monoliths(g, W, H);
  lotusArch(g, W, H);
  hiddenDoorway(g, W, H);

  vignette(g, W, H, 0.45, '#07001a');
  grain(g, W, H, 15, 0.025);
}

function jellyfish(g: G, x: number, y: number, s: number, colour: string, t: number, phase: number): void {
  const pulse = 1 + 0.09 * Math.sin(t * 1.8 + phase);
  g.fillStyle = rgba(colour, 0.3);
  g.beginPath();
  g.ellipse(x, y, 6 * s * pulse, 5 * s / pulse, 0, Math.PI, TAU);
  g.fill();
  g.strokeStyle = rgba(colour, 0.9);
  g.lineWidth = 0.7;
  g.stroke();
  for (let k = -2; k <= 2; k++) {
    const pts: number[] = [];
    for (let i = 0; i <= 6; i++) {
      pts.push(x + k * 2.4 * s * pulse + Math.sin(t * 1.4 + phase + i * 0.9 + k) * i * 0.4 * s, y + i * 2.4 * s);
    }
    strokePts(g, pts, rgba(colour, 0.55), 0.55);
  }
}

function mandala(g: G, x: number, y: number, r: number, c: CardPalette, t: number): void {
  const turn = t * SYN_CARD_SPIN;
  g.lineWidth = 0.8;
  for (const [radius, colour] of [[r, c.accent], [r * 0.8, c.horizon], [r * 0.34, '#22e6ff']] as const) {
    g.strokeStyle = rgba(colour, 0.75);
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.stroke();
  }
  for (let i = 0; i < SYN_CARD_SPOKES; i++) {
    const a = turn + (i / SYN_CARD_SPOKES) * TAU;
    const b = -turn * 0.7 + (i / SYN_CARD_SPOKES) * TAU;
    strokePts(g, [x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8, x + Math.cos(a) * r, y + Math.sin(a) * r], rgba(c.accent, 0.8), 0.9);
    g.strokeStyle = rgba('#ff4fd8', 0.6);
    g.beginPath();
    g.ellipse(x + Math.cos(b) * r * 0.57, y + Math.sin(b) * r * 0.57, r * 0.23, r * 0.085, b, 0, TAU);
    g.stroke();
  }
}

function fx(g: G, W: number, H: number, c: CardPalette, t: number): void {
  const { u, mandala: m } = geometry(W, H);
  additive(g, () => {
    glow(g, m.x, m.y, m.r * 1.7, c.horizon, 0.16);
    mandala(g, m.x, m.y, m.r, c, t);
    jellyfish(g, W * 0.17, H * 0.4 + Math.sin(t * 0.6) * 3 * u, u, '#2dffc8', t, 0);
    jellyfish(g, W * 0.43, H * 0.13 + Math.sin(t * 0.5 + 2) * 2.4 * u, 0.62 * u, '#ff4fd8', t, 2.2);
    jellyfish(g, W * 0.9, H * 0.27 + Math.sin(t * 0.7 + 4) * 2 * u, 0.74 * u, '#c9a2ff', t, 4.1);
    // the coaster car crawls along the rail: one slow lap in 40 s, a soft lit dot with a short tail
    for (let k = 0; k < 4; k++) {
      const p = rail(W, H, (((t / 40) % 1) + 1 - k * 0.012) % 1);
      glow(g, p.x, p.y - 0.9 * u, (4.4 - k * 0.8) * u, k === 0 ? '#fff6c9' : '#22e6ff', 0.5 - k * 0.1);
    }
    // light streaks sliding down the river toward the viewer
    for (let i = 0; i < 10; i++) {
      const k = (t * 0.16 + i / 10) % 1;
      const r = river(W, H, k);
      const lane = ((i * 7) % 5) / 5 - 0.4;
      const fade = Math.sin(Math.PI * k);
      g.fillStyle = rgba('#e6fbff', 0.5 * fade);
      g.fillRect(r.x + lane * r.half * 1.4, r.y, (1 + 9 * k) * u, 0.5 + 1.2 * k);
    }
  });
}

export const synesthesiaScene: TrackCardScene = { paint, skyAnim, fx };
