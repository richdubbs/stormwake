/**
 * CALDERA ABYSS key art: an erupting volcano under an ash-choked sky, lava rivers and a magma fall hitting the
 * sulphur-green obsidian sea, basalt sea-arch and columns rim-lit orange, steam, sparks and drifting embers.
 */
import { createRng } from '../../core/math';
import {
  additive, blob, fbm, fillUnder, glow, grain, linear, makeNoise, mix, poly, ridge, rgba, smear, strokePts, vignette,
  type CardPalette, type G, type TrackCardScene,
} from './trackCardKit';

function geom(W: number, H: number) {
  const u = W / 232;
  const hy = H * 0.6;
  const px = W * 0.56;
  const py = H * 0.22;
  return { u, hy, px, py };
}

/** Lava river polylines flowing down the cone (shared by the static art and the animated glimmer). */
function rivers(W: number, H: number): number[][] {
  const { u, hy, px, py } = geom(W, H);
  const rnd = createRng(555);
  const out: number[][] = [];
  const starts: [number, number][] = [[-4, 1], [3, 1], [8, 1.2], [-9, 0.8]];
  for (const [dx, spread] of starts) {
    let x = px + dx * u;
    let y = py + 3 * u;
    const pts = [x, y];
    while (y < hy - 2 * u) {
      y += (5 + rnd() * 5) * u;
      x += (rnd() - 0.4) * 9 * u * spread + dx * 0.55 * u;
      pts.push(x, Math.min(y, hy - 1 * u));
    }
    out.push(pts);
  }
  return out;
}

/** A soft round spark (an ember is never a square pixel). */
function dot(g: G, x: number, y: number, s: number, color: string): void {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, s * 0.55, 0, Math.PI * 2);
  g.fill();
}

/** The outline of a magma fall: it pours from a ragged spout, necks, splays at the foot; both edges are torn. */
function fallShape(g: G, x: number, top: number, bottom: number, w: number, seed: number): void {
  const rnd = createRng(seed);
  const left: number[] = [];
  const right: number[] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = top + (bottom - top) * t;
    const half = w * (0.5 - 0.22 * Math.sin(Math.PI * t) + (t > 0.82 ? (t - 0.82) * 5 : 0));
    const sway = Math.sin(t * 7 + seed) * w * 0.28;
    left.push(x + sway - half * (0.72 + rnd() * 0.6), y);
    right.unshift(x + sway + half * (0.72 + rnd() * 0.6), y);
  }
  poly(g, [...left, ...right]);
}

/** Polyline whose width grows from w0 to w1 (lava widens as it runs down). */
function taper(g: G, pts: readonly number[], w0: number, w1: number, color: string): void {
  const n = pts.length / 2 - 1;
  g.strokeStyle = color;
  g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    g.lineWidth = w0 + (w1 - w0) * (i / Math.max(1, n - 1));
    g.beginPath();
    g.moveTo(pts[i * 2]!, pts[i * 2 + 1]!);
    g.lineTo(pts[i * 2 + 2]!, pts[i * 2 + 3]!);
    g.stroke();
  }
}

function paint(g: G, W: number, H: number, c: CardPalette): void {
  const { u, hy, px, py } = geom(W, H);
  const rnd = createRng(5505);
  const n = makeNoise(5505);

  // ── ash-grey sky lit from below
  g.fillStyle = linear(g, 0, 0, 0, hy, [[0, '#0b0607'], [0.34, c.sky], [0.7, '#4a2216'], [1, mix(c.horizon, '#ff7a28', 0.35)]]);
  g.fillRect(0, 0, W, hy + 1);
  additive(g, () => {
    glow(g, px, py, H * 0.95, '#ff4d10', 0.55);
    glow(g, px, hy, W * 0.7, '#ff5a1a', 0.32);
  });
  for (let i = 0; i < 16; i++) blob(g, rnd() * W, H * (0.02 + rnd() * 0.3), (20 + rnd() * 30) * u, (6 + rnd() * 9) * u, '#2b1a1a', 0.62);
  additive(g, () => {
    for (let i = 0; i < 9; i++) blob(g, px + (rnd() - 0.5) * W * 0.8, H * (0.12 + rnd() * 0.22), (16 + rnd() * 26) * u, (3 + rnd() * 5) * u, '#ff6a20', 0.12);
  });

  // ── distant islands
  const far = ridge(0, W, 3 * u, hy + 0.5, 12 * u, 0.025, 61);
  fillUnder(g, far, hy + 2, linear(g, 0, hy - 12 * u, 0, hy, [[0, '#4a2a22'], [1, '#6a2e1c']]));

  // ── volcano cone with a notched crater
  const cone: number[] = [];
  const x0 = W * 0.14;
  const x1 = W * 0.98;
  for (let x = x0; x <= x1; x += 2.2 * u) {
    const dx = (x - px) / (x < px ? px - x0 : x1 - px);
    const flank = Math.pow(Math.abs(dx), 0.72);
    let y = hy - (hy - py) * (1 - flank);
    y += (fbm(n, x * 0.06, 3) - 0.5) * 6 * u * flank;
    if (Math.abs(x - px) < 8 * u) y += (1 - Math.abs(x - px) / (8 * u)) * 6.5 * u; // crater dip
    cone.push(x, y);
  }
  g.save();
  poly(g, [...cone, x1, hy + 1, x0, hy + 1]);
  g.fillStyle = linear(g, x0, 0, x1, 0, [[0, '#1a0f10'], [0.5, '#2c1613'], [0.58, '#241311'], [1, '#150b0b']]);
  g.fill();
  g.clip();
  // basalt ridges and warm underlight near the summit
  for (let i = 0; i < 26; i++) {
    const rx = x0 + rnd() * (x1 - x0);
    g.strokeStyle = `rgba(6,2,2,${0.25 + rnd() * 0.3})`;
    g.lineWidth = 0.8 * u + rnd() * u;
    g.beginPath();
    g.moveTo(px + (rx - px) * 0.12, py + 2 * u);
    g.lineTo(rx, hy);
    g.stroke();
  }
  additive(g, () => { glow(g, px, py + 4 * u, 44 * u, '#ff5a1a', 0.6); });
  g.restore();

  // lava rivers: widening halo, body and white-hot core, with a few side branches
  const rv = rivers(W, H);
  additive(g, () => {
    for (const pts of rv) {
      taper(g, pts, 3 * u, 7 * u, 'rgba(255,70,10,.16)');
      taper(g, pts, 1.2 * u, 3.4 * u, 'rgba(255,130,30,.7)');
      taper(g, pts, 0.5 * u, 1.3 * u, 'rgba(255,238,170,.92)');
      for (let k = 2; k < pts.length - 2; k += 4) {
        const bx = pts[k]!;
        const by = pts[k + 1]!;
        const br = [bx, by, bx + (rnd() - 0.2) * 12 * u, by + (3 + rnd() * 7) * u];
        taper(g, br, 1.2 * u, 0.5 * u, 'rgba(255,150,40,.6)');
      }
    }
    glow(g, px, py + 1 * u, 16 * u, '#ffd060', 0.85);
  });

  // magma fall into the sea on the right: a torn body with two bright threads in it and a spill of rock at its lip
  const fx0 = W * 0.86;
  additive(g, () => { glow(g, fx0 + 2 * u, hy - 8 * u, 20 * u, '#ff7a18', 0.65); });
  for (const [dx, w, color, seed] of [[2, 6.4, '#c8390a', 31], [1.6, 3.6, '#ff8c1c', 32], [0.6, 1.2, '#ffe590', 33], [3.8, 0.8, '#ffd060', 34]] as const) {
    g.fillStyle = color;
    fallShape(g, fx0 + dx * u, hy - 27 * u, hy + 2 * u, w * u, seed);
    g.fill();
  }
  g.fillStyle = '#150908';
  poly(g, [fx0 - 7 * u, hy - 25 * u, fx0 - 4 * u, hy - 30 * u, fx0 + 1 * u, hy - 27 * u, fx0 + 3 * u, hy - 31 * u, fx0 + 9 * u, hy - 27 * u, fx0 + 12 * u, hy - 23 * u, fx0 + 7 * u, hy - 25.5 * u, fx0 - 2 * u, hy - 25 * u]);
  g.fill();

  // ── eruption: towering ash column, lit orange from below, and a spark fountain
  for (let i = 0; i < 24; i++) {
    const k = i / 23;
    const cx = px - Math.pow(k, 1.4) * 38 * u + (rnd() - 0.5) * 8 * u;
    const cy = py - 3 * u - k * H * 0.3;
    const r = (7 + Math.pow(k, 0.8) * 30) * u * (0.8 + rnd() * 0.4);
    blob(g, cx, cy, r * 1.25, r, k < 0.25 ? '#5a2314' : k < 0.6 ? '#33201f' : '#241a1b', 0.82);
  }
  for (let i = 0; i < 8; i++) blob(g, px - 10 * u + (rnd() - 0.2) * W * 0.5, H * 0.045 + rnd() * 12 * u, (22 + rnd() * 26) * u, (5 + rnd() * 6) * u, '#251817', 0.7);
  additive(g, () => {
    for (let i = 0; i < 12; i++) {
      const k = i / 11;
      const cx = px - Math.pow(k, 1.4) * 38 * u;
      const cy = py - 3 * u - k * H * 0.3;
      blob(g, cx - 3 * u, cy + 6 * u * (1 - k) + 2 * u, (18 - k * 8) * u, (8 - k * 3) * u, '#ff6a20', 0.34 * (1 - k * 0.55));
    }
    for (let i = 0; i < 36; i++) {
      const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.5;
      const sp = (14 + rnd() * 30) * u;
      const tt = rnd();
      const sx = px + Math.cos(ang) * sp * tt;
      const sy = py - 2 * u + Math.sin(ang) * sp * tt + 30 * u * tt * tt;
      dot(g, sx, sy, 1.7 * u, `rgba(255,${180 + Math.floor(rnd() * 60)},80,${0.5 + rnd() * 0.5})`);
    }
  });

  // ── sea: emerald obsidian
  g.fillStyle = linear(g, 0, hy, 0, H, [[0, '#4a2a1c'], [0.07, '#14352a'], [0.34, c.water], [1, '#02100c']]);
  g.fillRect(0, hy, W, H - hy);
  additive(g, () => {
    smear(g, px, hy + 1, H, 36 * u, '#ff6a20', 0.46, 11);
    smear(g, px + 2 * u, hy + 1, H * 0.9, 12 * u, '#ffd060', 0.4, 12);
    smear(g, fx0 + 2 * u, hy + 1, H, 14 * u, '#ff9a30', 0.5, 13);
    for (let i = 0; i < 26; i++) blob(g, rnd() * W, hy + 4 * u + rnd() * (H - hy) * 0.9, (8 + rnd() * 18) * u, (1 + rnd() * 2) * u, '#22e0a4', 0.1);
    for (let i = 0; i < 90; i++) {
      const f = Math.pow(rnd(), 1.4);
      g.fillStyle = `rgba(255,150,70,${0.06 + 0.3 * (1 - f) * rnd()})`;
      g.fillRect(px + (rnd() - 0.5) * (30 + f * 90) * u, hy + 2 + f * (H - hy), (2 + rnd() * 9) * u, 0.8);
    }
  });
  // steam at the magma fall
  for (let i = 0; i < 6; i++) blob(g, fx0 + 2 * u + (rnd() - 0.5) * 22 * u, hy + 1 * u - rnd() * 6 * u, (6 + rnd() * 6) * u, (3 + rnd() * 4) * u, '#e9d8c6', 0.3);

  // ── foreground basalt sea-arch (left) and column cluster (right), rim-lit by the eruption
  const arch = ridge(0, W * 0.4, 2.2 * u, H * 0.42, H * 0.24, 0.05, 73, 4);
  const rock = new Path2D();
  rock.moveTo(0, H + 4);
  rock.lineTo(0, arch[1]!);
  for (let i = 0; i < arch.length; i += 2) rock.lineTo(arch[i]!, arch[i + 1]!);
  const ex = arch[arch.length - 2]!;
  const ey = arch[arch.length - 1]!;
  rock.lineTo(ex + 2 * u, ey + 14 * u);
  rock.lineTo(ex - 3 * u, ey + 30 * u);
  rock.lineTo(ex + 1 * u, hy + 10 * u);
  rock.lineTo(ex - 4 * u, hy + 26 * u);
  rock.lineTo(W * 0.37, H + 4);
  rock.closePath();
  const ax = W * 0.17;
  const ay = H * 0.8;
  const arx = W * 0.085;
  // the opening is broken rock: no two blocks of the vault the same, never an oval cut with a compass
  const hole: number[] = [];
  const hr = createRng(977);
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const k = 0.8 + hr() * 0.34 + (i % 3 === 0 ? 0.1 : 0);
    const squat = Math.sin(a) < 0 ? 1 : 1.15;
    hole.push(ax + Math.cos(a) * arx * k * (1 + 0.12 * Math.sin(a * 2 + 1)), ay + Math.sin(a) * H * 0.25 * k * squat);
  }
  rock.moveTo(hole[0]!, hole[1]!);
  for (let i = 2; i < hole.length; i += 2) rock.lineTo(hole[i]!, hole[i + 1]!);
  rock.closePath();
  g.fillStyle = linear(g, 0, 0, W * 0.4, 0, [[0, '#060304'], [0.65, '#150b0a'], [1, '#3a170d']]);
  g.fill(rock, 'evenodd');
  g.save();
  g.clip(rock, 'evenodd');
  // columnar jointing and lit facets
  for (let x = 4 * u; x < W * 0.42; x += (4 + rnd() * 5) * u) {
    g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.3})`;
    g.fillRect(x, H * 0.2, 0.9 * u, H);
    g.fillStyle = `rgba(255,110,40,${0.04 + (x / (W * 0.4)) * 0.16})`;
    g.fillRect(x + 0.9 * u, H * 0.2, 0.8 * u, H);
  }
  g.fillStyle = linear(g, 0, H * 0.5, 0, H, [[0, 'rgba(255,90,20,0)'], [1, 'rgba(255,90,20,.3)']]);
  g.fillRect(0, H * 0.5, W * 0.45, H);
  // cross joints stagger the columns into blocks
  for (let i = 0; i < 70; i++) {
    const x = hr() * W * 0.4;
    g.fillStyle = `rgba(0,0,0,${0.3 + hr() * 0.35})`;
    g.fillRect(x, H * 0.24 + hr() * H * 0.76, (4 + hr() * 6) * u, 0.8 * u);
  }
  g.restore();
  // the fire catches the right-hand faces of the opening
  strokePts(g, [...hole.slice(34), ...hole.slice(0, 12)], rgba('#ff8a30', 0.75), 1.4 * u);
  strokePts(g, [...arch.slice(arch.length - 30), ex + 2 * u, ey + 14 * u, ex - 3 * u, ey + 30 * u, ex + 1 * u, hy + 10 * u], rgba('#ff7a2a', 0.8), 1.3 * u);
  for (let i = 0; i < 8; i++) {
    const cx = W * (0.8 + i * 0.027);
    const h = (24 + ((i * 37) % 23) + (i === 3 ? 20 : 0)) * u;
    const w = 9 * u;
    const ty = hy + 19 * u - h * 0.5;
    g.fillStyle = linear(g, cx, 0, cx + w, 0, [[0, '#3a160c'], [0.25, '#140807'], [1, '#050202']]);
    poly(g, [cx, H, cx, ty + 3 * u, cx + w * 0.3, ty, cx + w * 0.7, ty + 2 * u, cx + w, ty + 4 * u, cx + w, H]);
    g.fill();
    g.fillStyle = 'rgba(255,120,45,.65)';
    g.fillRect(cx, ty + 3 * u, 0.9 * u, H);
    // the hexagonal crown, seen a little from above
    g.fillStyle = i % 2 ? '#7a3418' : '#5e2712';
    poly(g, [cx, ty + 3 * u, cx + w * 0.22, ty + 0.4 * u, cx + w * 0.7, ty + 0.6 * u, cx + w, ty + 3.2 * u, cx + w * 0.74, ty + 5.4 * u, cx + w * 0.24, ty + 5.2 * u]);
    g.fill();
    g.strokeStyle = 'rgba(255,160,80,.75)';
    g.lineWidth = 0.7 * u;
    g.stroke();
  }

  // embers
  additive(g, () => {
    for (let i = 0; i < 46; i++) {
      const x = px + (rnd() - 0.55) * W * 0.9;
      const y = rnd() * H * 0.85;
      const s = (0.8 + rnd() * 1.3) * u;
      dot(g, x, y, s, `rgba(255,${140 + Math.floor(rnd() * 90)},60,${0.4 + rnd() * 0.5})`);
    }
  });
  vignette(g, W, H, 0.5, '#080303');
  grain(g, W, H, 15, 0.032);
}

interface Ember { x: number; y: number; v: number; ph: number; s: number; sp: number }
let embers: Ember[] | null = null;
let rv: number[][] | null = null;

function fx(g: G, W: number, H: number, _c: CardPalette, t: number): void {
  const { u, hy, px, py } = geom(W, H);
  if (!embers) {
    const rnd = createRng(1313);
    embers = [];
    for (let i = 0; i < 38; i++) embers.push({ x: px + (rnd() - 0.6) * W * 0.8, y: rnd() * H, v: 5 + rnd() * 11, ph: rnd() * 6.28, s: 0.7 + rnd() * 1.1, sp: 0.8 + rnd() * 1.6 });
    rv = rivers(W, H);
  }
  additive(g, () => {
    // crater glow breathes
    glow(g, px, py, H * 0.5, '#ff6a20', 0.16 + 0.07 * Math.sin(t * 1.7) + 0.04 * Math.sin(t * 4.1));
    // lava flicker along the rivers
    for (const pts of rv!) strokePts(g, pts, `rgba(255,240,170,${0.18 + 0.16 * Math.sin(t * 3 + pts[2]!)})`, 1.2 * u);
    // rising embers
    for (const e of embers!) {
      const y = H - ((((H - e.y) + t * e.v * u) % (H + 6)));
      const x = e.x - (H - y) * 0.12 * u + Math.sin(t * e.sp + e.ph) * 4 * u;
      const life = 1 - (H - y) / H;
      dot(g, x, y, e.s * 1.3 * u, `rgba(255,${150 + Math.floor(70 * life)},60,${0.25 + 0.65 * life})`);
      if (e.s > 1.3) glow(g, x, y, 3.5 * u, '#ff8a30', 0.35 * life);
    }
    // periodic spark burst from the crater
    const P = 3.8;
    const ph = (t % P) / P;
    if (ph < 0.5) {
      const rnd = createRng(Math.floor(t / P) * 31 + 7);
      for (let i = 0; i < 16; i++) {
        const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.4;
        const sp = (30 + rnd() * 40) * u;
        const tt = ph * 2;
        const sx = px + Math.cos(ang) * sp * tt;
        const sy = py - 2 * u + Math.sin(ang) * sp * tt + 60 * u * tt * tt;
        dot(g, sx, sy, 2 * u, `rgba(255,${190 + Math.floor(rnd() * 50)},90,${1 - tt})`);
      }
    }
    glow(g, W * 0.86 + 2 * u, hy - 6 * u, 16 * u, '#ff9a30', 0.12 + 0.06 * Math.sin(t * 2.3));
  });
}

export const calderaScene: TrackCardScene = { paint, fx };
