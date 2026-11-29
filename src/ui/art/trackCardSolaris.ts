/**
 * SOLARIS COVE key art: golden-hour Aegean. Low sun with rays and glitter path, painterly cumulus, hazy islands,
 * a limestone sea-arch in the foreground and a sunken colonnade standing in turquoise caustic water.
 */
import { createRng } from '../../core/math';
import {
  additive, blob, fillUnder, glow, grain, linear, mix, poly, ridge, shade, strokePts, vignette,
  type CardPalette, type G, type TrackCardScene,
} from './trackCardKit';

const geometry = (W: number, H: number) => ({
  u: W / 232,
  hy: H * 0.56,
  sx: W * 0.7,
  sy: H * 0.56 * 0.58,
});

function cumulus(g: G, x: number, base: number, s: number, seed: number, light: string, dark: string): void {
  const rnd = createRng(seed);
  const n = 9;
  // shaded belly first, then the sunlit tops
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1);
    const cx = x + (k - 0.5) * 78 * s + (rnd() - 0.5) * 6 * s;
    const top = Math.sin(k * Math.PI);
    const r = (8 + 13 * top) * s * (0.8 + rnd() * 0.4);
    blob(g, cx, base + 1.5 * s, r * 1.5, r * 0.75, dark, 0.55);
  }
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1);
    const cx = x + (k - 0.5) * 78 * s + (rnd() - 0.5) * 6 * s;
    const top = Math.sin(k * Math.PI);
    const r = (8 + 13 * top) * s * (0.8 + rnd() * 0.4);
    blob(g, cx, base - top * 11 * s - 2 * s, r * 1.15, r * 0.95, light, 0.92, 0.6);
  }
}

function paint(g: G, W: number, H: number, c: CardPalette): void {
  const { u, hy, sx, sy } = geometry(W, H);
  const rnd = createRng(1101);

  // ── sky
  g.fillStyle = linear(g, 0, 0, 0, hy, [
    [0, shade(c.sky, -0.38)], [0.38, shade(c.sky, -0.06)], [0.78, mix(c.sky, c.horizon, 0.58)], [1, c.horizon],
  ]);
  g.fillRect(0, 0, W, hy + 1);

  // ── sun: halo, rays, disc
  additive(g, () => {
    glow(g, sx, sy, H * 0.85, '#ffc980', 0.4);
    const R = W * 1.3;
    const ray = g.createRadialGradient(sx, sy, 0, sx, sy, R);
    ray.addColorStop(0, 'rgba(255,238,190,.17)');
    ray.addColorStop(1, 'rgba(255,238,190,0)');
    g.fillStyle = ray;
    for (let i = 0; i < 13; i++) {
      const a = Math.PI * (0.04 + 0.92 * (i / 12)) + Math.PI;
      const half = 0.015 + (i % 3) * 0.012;
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + Math.cos(a - half) * R, sy + Math.sin(a - half) * R);
      g.lineTo(sx + Math.cos(a + half) * R, sy + Math.sin(a + half) * R);
      g.fill();
    }
    glow(g, sx, sy, H * 0.26, '#fff3d0', 0.8);
  });
  g.fillStyle = '#fffbec';
  g.beginPath();
  g.arc(sx, sy, 5.2 * u, 0, Math.PI * 2);
  g.fill();

  // ── clouds
  cumulus(g, W * 0.17, hy * 0.36, 1.0 * u, 11, '#fff7e8', '#e9b9a0');
  cumulus(g, W * 0.46, hy * 0.17, 0.62 * u, 23, '#fff3df', '#d8a99c');
  cumulus(g, W * 0.9, hy * 0.5, 0.8 * u, 37, '#ffeccf', '#cf9a8c');

  // ── distant islands, then the warm near island
  const far = ridge(0, W, 3 * u, hy + 0.5, 13 * u, 0.02, 71);
  fillUnder(g, far, hy + 2, linear(g, 0, hy - 14 * u, 0, hy, [[0, mix(c.sky, c.horizon, 0.45)], [1, mix(c.sky, c.horizon, 0.7)]]));
  const mid = ridge(W * 0.28, W, 2.5 * u, hy + 0.5, 9 * u, 0.034, 83);
  fillUnder(g, mid, hy + 2, linear(g, 0, hy - 10 * u, 0, hy, [[0, '#8fa9bf'], [1, '#c3b3a0']]));
  additive(g, () => { glow(g, sx, hy, W * 0.4, '#ffd9a0', 0.28); });

  // ── turquoise water with depth and caustics
  g.fillStyle = linear(g, 0, hy, 0, H, [
    [0, mix(c.horizon, '#aaf2e6', 0.55)], [0.1, '#35d9c8'], [0.32, c.water], [0.7, '#06708f'], [1, '#032a5c'],
  ]);
  g.fillRect(0, hy, W, H - hy);
  additive(g, () => {
    // warm sheen right under the sun
    const sheen = g.createRadialGradient(sx, hy, 0, sx, hy, W * 0.46);
    sheen.addColorStop(0, 'rgba(255,224,160,.5)');
    sheen.addColorStop(1, 'rgba(255,224,160,0)');
    g.save();
    g.translate(0, hy);
    g.scale(1, 0.34);
    g.translate(0, -hy);
    g.fillStyle = sheen;
    g.fillRect(0, hy, W, W);
    g.restore();
    // caustic net: clustered short bright segments that grow toward the viewer
    g.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      const f = Math.pow(rnd(), 1.6);
      const cy = hy + 6 * u + f * (H - hy - 8 * u);
      const cx = rnd() * W;
      const n = 3 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        const a = (rnd() - 0.5) * 1.5;
        const l = (2 + f * 9) * u * (0.5 + rnd());
        const x = cx + (rnd() - 0.5) * l * 2;
        const y = cy + (rnd() - 0.5) * l * 0.5;
        g.strokeStyle = `rgba(200,255,244,${0.05 + f * 0.13})`;
        g.lineWidth = 0.5 + f * 0.9;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l * 0.35);
        g.stroke();
      }
    }
    // sun glitter path
    for (let i = 0; i < 90; i++) {
      const f = Math.pow(rnd(), 1.5);
      const y = hy + 1.5 * u + f * (H - hy) * 0.85;
      const spread = (4 + f * 36) * u;
      const x = sx + (rnd() + rnd() - 1) * spread;
      const l = (2 + rnd() * 5 + f * 6) * u;
      g.fillStyle = `rgba(255,244,214,${0.35 + 0.55 * (1 - f) * rnd()})`;
      g.fillRect(x, y, l, 0.9 + f * 0.9);
    }
  });

  // ── sunken colonnade standing in the shallows
  const cols = 7;
  const tops: { x: number; y: number; w: number }[] = [];
  for (let k = 0; k < cols; k++) {
    const t = k / (cols - 1);
    const s = 0.62 + t * 0.78;
    const cx = W * (0.5 + t * 0.4);
    const wl = hy + H * (0.03 + t * 0.075);
    const cw = 4.4 * u * s;
    const ch = 34 * u * s * (k === 3 ? 0.55 : 1); // one shaft is broken
    tops.push({ x: cx, y: wl - ch, w: cw });
    // reflection
    g.fillStyle = linear(g, 0, wl, 0, wl + ch * 0.9, [[0, 'rgba(236,190,140,.36)'], [1, 'rgba(236,190,140,0)']]);
    for (let j = 0; j < 7; j++) g.fillRect(cx - cw * 0.5 + Math.sin(j * 2.1 + k) * cw * 0.12, wl + j * (ch * 0.12), cw, ch * 0.1);
    // shaft: lit side toward the sun
    g.fillStyle = linear(g, cx - cw / 2, 0, cx + cw / 2, 0, [[0, '#8f6a55'], [0.55, '#e3bb88'], [1, '#fbe2b4']]);
    g.fillRect(cx - cw / 2, wl - ch, cw, ch);
    g.fillStyle = 'rgba(120,80,60,.28)';
    g.fillRect(cx - cw * 0.12, wl - ch, cw * 0.1, ch); // fluting
    g.fillStyle = '#ffe9c0';
    g.fillRect(cx - cw * 0.72, wl - ch - 2.4 * u * s, cw * 1.44, 2.4 * u * s); // capital
    g.fillStyle = '#b9895f';
    g.fillRect(cx - cw * 0.62, wl - ch + 0.4, cw * 1.24, 1.1 * u * s);
    // water lapping the base
    g.fillStyle = 'rgba(40,220,205,.5)';
    g.fillRect(cx - cw, wl - ch * 0.12, cw * 2, ch * 0.14);
    additive(g, () => {
      g.fillStyle = 'rgba(240,255,252,.5)';
      g.fillRect(cx - cw * 1.3, wl - 0.6, cw * 2.6, 1.1);
    });
  }
  // lintels between the standing shafts (skip the gap at the broken column)
  for (let k = 0; k < cols - 1; k++) {
    if (k === 2 || k === 3) continue;
    const a = tops[k]!;
    const b = tops[k + 1]!;
    g.fillStyle = '#f2cf9c';
    poly(g, [a.x, a.y - 2.2 * u, b.x, b.y - 2.2 * u, b.x, b.y - 5 * u * (b.w / (4.4 * u)), a.x, a.y - 5 * u * (a.w / (4.4 * u))]);
    g.fill();
  }

  // ── foreground limestone arch (left)
  const top = ridge(0, W * 0.46, 2.2 * u, H * 0.3, H * 0.2, 0.034, 5, 4);
  const baseY = H * 0.78;
  const rock = new Path2D();
  rock.moveTo(0, H + 6);
  rock.lineTo(0, top[1]!);
  for (let i = 0; i < top.length; i += 2) {
    const x = top[i]!;
    const fall = Math.pow(Math.max(0, (x - W * 0.2) / (W * 0.26)), 1.6);
    rock.lineTo(x, top[i + 1]! + fall * (hy + 5 * u - top[i + 1]!) * 0.95);
  }
  rock.lineTo(W * 0.47, hy + 6 * u);
  rock.bezierCurveTo(W * 0.5, hy + 22 * u, W * 0.42, baseY + 8 * u, W * 0.32, H + 6);
  rock.closePath();
  const ax = W * 0.17;
  const ay = hy + 9 * u;
  const arx = W * 0.075;
  rock.moveTo(ax + arx, ay);
  rock.ellipse(ax, ay, arx, H * 0.2, 0, 0, Math.PI * 2);
  g.fillStyle = linear(g, 0, 0, W * 0.5, 0, [[0, '#6b4a42'], [0.5, '#b88860'], [1, '#f6d6a0']]);
  g.fill(rock, 'evenodd');
  g.save();
  g.clip(rock, 'evenodd');
  // weathered planes, strata and a wet teal base
  for (let i = 0; i < 38; i++) {
    const px = rnd() * W * 0.5;
    const py = H * 0.1 + rnd() * H * 0.7;
    const w = (8 + rnd() * 26) * u;
    const h = (3 + rnd() * 7) * u;
    g.fillStyle = rnd() < 0.5 ? `rgba(70,38,30,${0.06 + rnd() * 0.12})` : `rgba(255,236,196,${0.05 + rnd() * 0.12})`;
    poly(g, [px, py, px + w, py - h * 0.4, px + w * 0.9, py + h, px - w * 0.1, py + h * 0.8]);
    g.fill();
  }
  for (let k = 1; k < 9; k++) {
    const dy = k * 6 * u;
    const shifted: number[] = [];
    for (let i = 0; i < top.length; i += 2) shifted.push(top[i]!, top[i + 1]! + dy + Math.sin(i * 0.7 + k) * 1.2);
    strokePts(g, shifted, `rgba(88,52,40,${0.1 + k * 0.018})`, 0.8);
  }
  g.fillStyle = linear(g, 0, hy - 6 * u, 0, H, [[0, 'rgba(10,60,80,0)'], [0.5, 'rgba(6,60,78,.35)'], [1, 'rgba(4,46,66,.8)']]);
  g.fillRect(0, hy - 6 * u, W * 0.5, H - hy + 6 * u);
  // sun-kissed lip of the arch
  g.strokeStyle = 'rgba(255,230,180,.7)';
  g.lineWidth = 1.4 * u;
  g.beginPath();
  g.ellipse(ax, ay, arx, H * 0.2, 0, -Math.PI * 0.9, -Math.PI * 0.18);
  g.stroke();
  g.restore();
  strokePts(g, top.slice(0, 40), 'rgba(255,238,200,.6)', 1.1);
  // olive scrub on the ledges
  for (let i = 0; i < 12; i++) {
    const idx = Math.floor(rnd() * 28) * 2;
    blob(g, top[idx]! + 1, top[idx + 1]! + 1, (3 + rnd() * 4) * u, (2 + rnd() * 2.5) * u, '#556b2f', 0.85);
  }
  // surf along the rock footing
  additive(g, () => {
    for (let i = 0; i < 46; i++) {
      const t = rnd();
      const x = W * (0.47 - 0.13 * t * t - 0.02 * t) + (rnd() - 0.5) * 3 * u;
      const y = hy + 6 * u + t * (H - hy - 10 * u) * 0.98;
      g.fillStyle = `rgba(255,255,255,${0.22 + rnd() * 0.4})`;
      g.fillRect(x - (2 + rnd() * 7) * u, y, (3 + rnd() * 10) * u, 0.9 + rnd() * 0.6);
    }
  });

  // ── lens finish
  additive(g, () => { glow(g, sx, sy, H * 0.5, '#ffd9a0', 0.12); });
  vignette(g, W, H, 0.34, '#07101c');
  grain(g, W, H, 9, 0.035);
}

interface Spark { x: number; y: number; ph: number; sp: number; s: number }
let sparks: Spark[] | null = null;
function makeSparks(W: number, H: number): Spark[] {
  const { u, hy, sx } = geometry(W, H);
  const rnd = createRng(515);
  const out: Spark[] = [];
  for (let i = 0; i < 26; i++) {
    const f = Math.pow(rnd(), 1.3);
    out.push({
      x: sx + (rnd() + rnd() - 1) * (5 + f * 40) * u, y: hy + 3 * u + f * (H - hy) * 0.8,
      ph: rnd() * 6.28, sp: 1.2 + rnd() * 1.8, s: (1.6 + rnd() * 2.4) * u,
    });
  }
  return out;
}

function fx(g: G, W: number, H: number, _c: CardPalette, t: number): void {
  const { u, hy, sx, sy } = geometry(W, H);
  g.clearRect(0, 0, W, H);
  sparks ??= makeSparks(W, H);
  additive(g, () => {
    glow(g, sx, sy, H * (0.5 + 0.03 * Math.sin(t * 0.8)), '#ffe2a6', 0.12 + 0.05 * Math.sin(t * 0.6));
    for (const s of sparks!) {
      const k = Math.max(0, Math.sin(t * s.sp + s.ph));
      const a = k * k * k * k;
      if (a < 0.05) continue;
      g.fillStyle = `rgba(255,248,225,${a})`;
      g.fillRect(s.x - s.s, s.y - 0.35, s.s * 2, 0.7);
      g.fillRect(s.x - 0.35, s.y - s.s * 0.7, 0.7, s.s * 1.4);
      glow(g, s.x, s.y, s.s * 1.6, '#fff0c0', a * 0.45);
    }
  });
  // gulls
  g.strokeStyle = 'rgba(40,52,70,.7)';
  g.lineWidth = 0.9 * u;
  g.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const p = ((t * 0.012 + i * 0.31) % 1.3) - 0.15;
    const x = W * (0.12 + p * 0.5);
    const y = hy * (0.45 + i * 0.1) + Math.sin(t * 0.7 + i) * 2 * u;
    const flap = Math.sin(t * 5 + i * 2) * 1.6 * u;
    g.beginPath();
    g.moveTo(x - 4 * u, y - flap);
    g.quadraticCurveTo(x - 1.5 * u, y - 2 * u, x, y);
    g.quadraticCurveTo(x + 1.5 * u, y - 2 * u, x + 4 * u, y - flap);
    g.stroke();
  }
}

export const solarisScene: TrackCardScene = { paint, fx };
