/**
 * KOWLOON DELUGE key art: a flooded neon megacity under a super-typhoon. Layered skyline with lit windows, hologram
 * billboards and pseudo-kanji signs, searchlights, an elevated monorail, and a liquid-obsidian canal that mirrors
 * every light (the skyline is painted to an offscreen layer and re-composited as a rippled reflection).
 */
import { FLASH_ATTACK_S, FLASH_RELEASE_S } from '../../core/flashSafety';
import { createRng } from '../../core/math';
import {
  additive, blob, glow, grain, linear, makeNoise, fbm, mix, poly, rain, rgba, smear,
  type CardPalette, type G, type TrackCardScene,
} from './trackCardKit';

/**
 * Every moving light on this card is a slow swell or one smooth flash per several seconds (attack and release from
 * core/flashSafety.ts): no light switches on and off, nothing flickers, the card has no vignette or other overlay.
 */
const smooth = (x: number): number => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };

const NEON = ['#20f6ff', '#ff2ec4', '#ffcf5a', '#ff4f6d', '#8a5cff', '#ffffff'] as const;

const geom = (W: number, H: number) => ({ u: W / 232, hy: H * 0.585 });

function windows(g: G, x: number, y: number, w: number, h: number, rnd: () => number, density: number, u: number, alpha: number): void {
  for (let gy = y + 2 * u; gy < y + h - 2 * u; gy += 3.4 * u) {
    for (let gx = x + 1.4 * u; gx < x + w - 2 * u; gx += 2.7 * u) {
      if (rnd() > density) continue;
      const k = rnd();
      const col = k < 0.5 ? '#ffd890' : k < 0.72 ? '#20f6ff' : k < 0.88 ? '#ff2ec4' : '#ffffff';
      g.fillStyle = rgba(col, alpha * (0.45 + rnd() * 0.55));
      g.fillRect(gx, gy, 1.4 * u, 1.8 * u);
    }
  }
}

function glyphSign(g: G, x: number, y: number, w: number, h: number, color: string, seed: number, u: number): void {
  const rnd = createRng(seed);
  g.fillStyle = 'rgba(4,2,12,.85)';
  g.fillRect(x, y, w, h);
  g.strokeStyle = rgba(color, 0.95);
  g.lineWidth = 0.7 * u;
  g.strokeRect(x + 0.4 * u, y + 0.4 * u, w - 0.8 * u, h - 0.8 * u);
  const cells = Math.max(1, Math.floor(h / (w * 0.95)));
  const ch = (h - 2 * u) / cells;
  g.lineCap = 'round';
  g.lineWidth = 0.9 * u;
  for (let c = 0; c < cells; c++) {
    const cx = x + 1.5 * u;
    const cy = y + 1 * u + c * ch;
    const cw = w - 3 * u;
    g.beginPath();
    const strokes = 3 + Math.floor(rnd() * 3);
    for (let s = 0; s < strokes; s++) {
      const t = rnd();
      if (t < 0.4) { const yy = cy + ch * (0.2 + rnd() * 0.6); g.moveTo(cx, yy); g.lineTo(cx + cw, yy); }
      else if (t < 0.75) { const xx = cx + cw * (0.15 + rnd() * 0.7); g.moveTo(xx, cy + ch * 0.1); g.lineTo(xx, cy + ch * 0.9); }
      else { g.moveTo(cx + cw * rnd() * 0.4, cy + ch * 0.15); g.lineTo(cx + cw * (0.6 + rnd() * 0.4), cy + ch * 0.85); }
    }
    g.stroke();
  }
  additive(g, () => { glow(g, x + w / 2, y + h / 2, Math.max(w, h) * 0.95, color, 0.5); });
}

function layer(g: G, W: number, base: number, u: number, seed: number, minH: number, maxH: number, body: string, winDensity: number, winAlpha: number, x0 = -4, x1 = W + 4): void {
  const rnd = createRng(seed);
  let x = x0 * u;
  while (x < x1 * u) {
    const bw = (7 + rnd() * 15) * u;
    const bh = (minH + Math.pow(rnd(), 1.6) * (maxH - minH)) * u;
    g.fillStyle = body;
    g.fillRect(x, base - bh, bw, bh + 1);
    if (rnd() < 0.35) g.fillRect(x + bw * 0.2, base - bh - (3 + rnd() * 6) * u, bw * 0.6, (4 + rnd() * 6) * u); // setback
    if (rnd() < 0.3) { g.fillRect(x + bw * 0.5 - 0.3 * u, base - bh - (8 + rnd() * 10) * u, 0.6 * u, 12 * u); } // antenna
    g.fillStyle = 'rgba(255,255,255,.05)';
    g.fillRect(x, base - bh, 1.1 * u, bh);
    windows(g, x, base - bh, bw, bh, rnd, winDensity, u, winAlpha);
    if (rnd() < 0.22) {
      const col = NEON[Math.floor(rnd() * 5)]!;
      const nh = (8 + rnd() * 20) * u;
      const ny = base - bh + (4 + rnd() * (bh - nh - 6 * u > 4 * u ? bh - nh - 6 * u : 4 * u));
      g.fillStyle = rgba(col, 0.95);
      g.fillRect(x + bw - 1.6 * u, ny, 1.2 * u, nh);
      additive(g, () => { glow(g, x + bw - 1 * u, ny + nh / 2, 8 * u, col, 0.55); });
    }
    x += bw + rnd() * 2.5 * u;
  }
}

function paintCity(g: G, W: number, H: number, hy: number, u: number, c: CardPalette): void {
  const rnd = createRng(4404);

  // sky and horizon glow
  g.fillStyle = linear(g, 0, 0, 0, hy, [[0, '#06030d'], [0.4, c.sky], [0.78, mix('#2a0d3f', c.horizon, 0.38)], [1, mix(c.horizon, '#ff9ae6', 0.15)]]);
  g.fillRect(0, 0, W, hy + 1);
  for (let i = 0; i < 12; i++) blob(g, rnd() * W, H * (0.03 + rnd() * 0.25), (22 + rnd() * 30) * u, (5 + rnd() * 7) * u, '#2a1046', 0.6);
  additive(g, () => {
    glow(g, W * 0.5, hy, W * 0.62, '#ff2ec4', 0.5);
    glow(g, W * 0.15, hy - 8 * u, W * 0.32, '#20f6ff', 0.22);
    glow(g, W * 0.86, hy - 14 * u, W * 0.3, '#8a5cff', 0.3);
    for (let i = 0; i < 6; i++) blob(g, rnd() * W, H * (0.08 + rnd() * 0.2), (18 + rnd() * 20) * u, (3 + rnd() * 3) * u, '#ff2ec4', 0.12);
  });
  // searchlights
  additive(g, () => {
    for (const [bx, a] of [[W * 0.24, -1.12], [W * 0.74, -2.0]] as const) {
      const R = H * 1.2;
      const gr = g.createRadialGradient(bx, hy, 0, bx, hy, R);
      gr.addColorStop(0, 'rgba(210,235,255,.34)');
      gr.addColorStop(1, 'rgba(210,235,255,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(bx - 2 * u, hy);
      g.lineTo(bx + Math.cos(a - 0.035) * R, hy + Math.sin(a - 0.035) * R);
      g.lineTo(bx + Math.cos(a + 0.035) * R, hy + Math.sin(a + 0.035) * R);
      g.lineTo(bx + 2 * u, hy);
      g.fill();
    }
  });

  // skyline layers back to front
  layer(g, W, hy, u, 41, 12, 46, '#2a1248', 0.12, 0.5);
  layer(g, W, hy + 0.5, u, 53, 18, 66, '#170a2b', 0.28, 0.8);

  // hero tower with hologram billboard
  const tx = W * 0.4;
  const tw = 28 * u;
  const th = H * 0.5;
  g.fillStyle = '#0d0620';
  poly(g, [tx, hy, tx, hy - th + 8 * u, tx + 5 * u, hy - th, tx + tw - 5 * u, hy - th, tx + tw, hy - th + 8 * u, tx + tw, hy]);
  g.fill();
  g.fillRect(tx + tw * 0.3, hy - th - 12 * u, tw * 0.4, 12 * u);
  g.fillRect(tx + tw * 0.5 - 0.4 * u, hy - th - 26 * u, 0.8 * u, 16 * u);
  g.fillStyle = 'rgba(255,255,255,.07)';
  g.fillRect(tx, hy - th + 8 * u, 1.4 * u, th);
  windows(g, tx, hy - th + 10 * u, tw, th - 10 * u, rnd, 0.3, u, 0.8);
  // billboard
  const bbx = tx + 4 * u;
  const bby = hy - th + 22 * u;
  const bbw = tw - 8 * u;
  const bbh = 30 * u;
  g.fillStyle = linear(g, bbx, bby, bbx + bbw, bby + bbh, [[0, '#ff2ec4'], [0.55, '#8a5cff'], [1, '#20f6ff']]);
  g.fillRect(bbx, bby, bbw, bbh);
  g.fillStyle = 'rgba(8,2,20,.28)';
  for (let y = bby; y < bby + bbh; y += 2 * u) g.fillRect(bbx, y, bbw, 0.9 * u);
  g.strokeStyle = 'rgba(255,255,255,.9)';
  g.lineWidth = 1.2 * u;
  g.beginPath(); g.arc(bbx + bbw / 2, bby + bbh * 0.4, bbw * 0.3, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.fillRect(bbx + bbw * 0.2, bby + bbh * 0.78, bbw * 0.6, 1.6 * u);
  additive(g, () => { glow(g, bbx + bbw / 2, bby + bbh / 2, 30 * u, '#ff2ec4', 0.5); glow(g, bbx + bbw / 2, bby + bbh / 2, 20 * u, '#20f6ff', 0.3); });
  // crown beacon
  additive(g, () => { glow(g, tx + tw * 0.5, hy - th - 26 * u, 6 * u, '#ff3b3b', 0.9); });

  // elevated expressway + monorail
  const dy = hy - 9 * u;
  g.fillStyle = '#0a0518';
  g.fillRect(0, dy, W, 2.6 * u);
  for (let x = 6 * u; x < W; x += 26 * u) g.fillRect(x, dy, 2.6 * u, 9 * u);
  g.fillStyle = 'rgba(255,60,90,.85)';
  for (let x = 4 * u; x < W; x += 9 * u) g.fillRect(x, dy - 0.6 * u, 1.3 * u, 1 * u);
  const mx = W * 0.62;
  g.fillStyle = '#16102a';
  g.beginPath();
  g.roundRect(mx, dy - 7.5 * u, 50 * u, 7 * u, 2.5 * u);
  g.fill();
  g.fillStyle = '#20f6ff';
  g.fillRect(mx + 1 * u, dy - 3.2 * u, 48 * u, 0.9 * u);
  for (let k = 0; k < 10; k++) { g.fillStyle = k % 3 === 0 ? '#ffd890' : '#bff8ff'; g.fillRect(mx + 3 * u + k * 4.6 * u, dy - 6 * u, 2.6 * u, 2 * u); }
  additive(g, () => { glow(g, mx + 50 * u, dy - 4 * u, 9 * u, '#ffffff', 0.8); glow(g, mx + 24 * u, dy - 3 * u, 30 * u, '#20f6ff', 0.12); });

  // near framing towers with signs
  layer(g, W, hy + 2 * u, u, 77, 34, 100, '#050310', 0.26, 0.95, -4, 40);
  layer(g, W, hy + 2 * u, u, 91, 30, 88, '#050310', 0.26, 0.95, 192, 240);
  glyphSign(g, W * 0.045, H * 0.2, 11 * u, 44 * u, '#20f6ff', 7, u);
  glyphSign(g, W * 0.915, H * 0.27, 12 * u, 36 * u, '#ff2ec4', 19, u);
  glyphSign(g, W * 0.16, hy - 31 * u, 9 * u, 20 * u, '#ffcf5a', 23, u);
  g.save();
  rain(g, W, hy + 2, 80, 55, '#d2e4ff', 0.14, 14 * u, 0.28);
  g.restore();
}

function paint(g: G, W: number, H: number, c: CardPalette, scale: number): void {
  const { u, hy } = geom(W, H);
  const rnd = createRng(4405);
  const off = document.createElement('canvas');
  off.width = Math.round(W * scale);
  off.height = Math.round(H * scale);
  const og = off.getContext('2d');
  if (!og) return;
  og.setTransform(scale, 0, 0, scale, 0, 0);
  paintCity(og, W, H, hy, u, c);
  g.drawImage(off, 0, 0, W, H);

  // canal: obsidian water that mirrors the city
  g.fillStyle = linear(g, 0, hy, 0, H, [[0, '#3a1a52'], [0.08, '#161027'], [0.4, c.water], [1, '#04050a']]);
  g.fillRect(0, hy, W, H - hy);
  const n = makeNoise(404);
  const strip = 1.3 * u;
  for (let y = hy; y < H; y += strip) {
    const d = (y - hy) / (H - hy);
    const srcTop = Math.max(0, 2 * hy - y - strip);
    const dx = (fbm(n, y * 0.16, 2) - 0.5) * (2 + d * 16) * u;
    g.save();
    g.globalAlpha = 0.66 * Math.pow(1 - d, 1.15);
    g.translate(dx, 0);
    g.scale(1, 1);
    // mirrored strip: take the rows just above the horizon, draw them flipped downward
    g.drawImage(off, 0, srcTop * scale, off.width, strip * scale, 0, y, W, strip);
    g.restore();
  }
  // neon smears and ripples
  additive(g, () => {
    const cols: [number, string, number][] = [
      [0.46, '#ff2ec4', 0.5], [0.5, '#8a5cff', 0.3], [0.2, '#20f6ff', 0.4], [0.05, '#20f6ff', 0.3], [0.93, '#ff2ec4', 0.34], [0.7, '#20f6ff', 0.22], [0.85, '#ffcf5a', 0.2], [0.6, '#ffffff', 0.15],
    ];
    cols.forEach(([f, col, a], i) => smear(g, W * f, hy + 1, H, (7 + (i % 3) * 5) * u, col, a, 300 + i * 13));
    g.lineWidth = 0.7;
    for (let i = 0; i < 26; i++) {
      const d = Math.pow(rnd(), 1.3);
      const y = hy + 6 * u + d * (H - hy - 8 * u);
      const x = rnd() * W;
      g.strokeStyle = rgba(rnd() < 0.5 ? '#ff2ec4' : '#20f6ff', 0.1 + 0.22 * rnd());
      g.beginPath();
      g.ellipse(x, y, (3 + d * 12) * u, (0.8 + d * 2.4) * u, 0, 0, Math.PI * 2);
      g.stroke();
    }
  });
  // typhoon rain over everything
  rain(g, W, H, 90, 31, '#cfe4ff', 0.16, 15 * u, 0.28, hy);
  grain(g, W, H, 6, 0.04);
}

interface Drop { x: number; y: number; v: number; l: number; a: number; hue: number }
let drops: Drop[] | null = null;

function fx(g: G, W: number, H: number, _c: CardPalette, t: number): void {
  const { u, hy } = geom(W, H);
  if (!drops) {
    const rnd = createRng(8080);
    drops = [];
    for (let i = 0; i < 90; i++) drops.push({ x: rnd() * W, y: rnd() * H, v: 130 + rnd() * 100, l: 7 + rnd() * 9, a: 0.14 + rnd() * 0.22, hue: rnd() });
  }
  g.lineWidth = 0.8;
  g.lineCap = 'round';
  for (const d of drops) {
    const y = (d.y + t * d.v * u * 0.55) % (H + 20) - 10;
    const x = ((d.x - y * 0.28) % (W + 40) + (W + 40)) % (W + 40) - 10;
    g.strokeStyle = d.hue < 0.18 ? `rgba(255,150,230,${d.a})` : d.hue < 0.32 ? `rgba(130,245,255,${d.a})` : `rgba(206,226,255,${d.a})`;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - d.l * 0.28 * u, y + d.l * u);
    g.stroke();
  }
  additive(g, () => {
    // sweeping searchlights
    for (let i = 0; i < 2; i++) {
      const bx = W * (i ? 0.74 : 0.24);
      const a = (i ? -2.0 : -1.12) + Math.sin(t * 0.55 + i * 2) * 0.2;
      const R = H * 1.1;
      const gr = g.createRadialGradient(bx, hy, 0, bx, hy, R);
      gr.addColorStop(0, 'rgba(220,240,255,.2)');
      gr.addColorStop(1, 'rgba(220,240,255,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(bx - 1.5 * u, hy);
      g.lineTo(bx + Math.cos(a - 0.03) * R, hy + Math.sin(a - 0.03) * R);
      g.lineTo(bx + Math.cos(a + 0.03) * R, hy + Math.sin(a + 0.03) * R);
      g.lineTo(bx + 1.5 * u, hy);
      g.fill();
    }
    // neon sign swell (0.45 Hz) and aircraft beacon (0.5 Hz)
    const fl = 0.22 + 0.12 * Math.sin(t * 2.83);
    glow(g, W * 0.06, H * 0.34, 12 * u, '#20f6ff', fl);
    glow(g, W * 0.4 + 14 * u, hy - H * 0.5 - 26 * u, 6 * u, '#ff3b3b', 0.55 + 0.45 * Math.sin(t * 3.2));
    // lightning in the cloud deck: one soft flash every 7.3 s (rises over the attack time, falls over the release time)
    const ph = t % 7.3;
    const env = ph < FLASH_ATTACK_S ? smooth(ph / FLASH_ATTACK_S) : 1 - smooth((ph - FLASH_ATTACK_S) / (FLASH_RELEASE_S * 1.5));
    if (env > 0.002) glow(g, W * 0.55, H * 0.08, W * 0.6, '#b89cff', 0.22 * env);
  });
}

export const kowloonScene: TrackCardScene = { paint, fx };
