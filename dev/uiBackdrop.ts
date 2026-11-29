/**
 * Stand-in for the live 3D scene behind the menus: an animated 2D seascape tinted per track, with
 * a hero hull and spray in the middle so we can judge legibility and that the centre stays clear.
 */
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import type { TrackId } from '../src/core/types';

export interface Backdrop {
  setTrack(id: TrackId): void;
  setBoatTint(color: string): void;
  dispose(): void;
}

export function createBackdrop(host: HTMLElement, still: boolean): Backdrop {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  host.appendChild(canvas);
  const g = canvas.getContext('2d')!;
  let track: TrackId = 'solaris';
  let tint = '#19e3ff';
  let raf = 0;
  let w = 0;
  let h = 0;

  const resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  const draw = (t: number): void => {
    const c = TRACK_BY_ID[track].card;
    const storm = TRACK_BY_ID[track].environment.storm;
    const horizon = h * 0.42;
    const sky = g.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, c.sky);
    sky.addColorStop(1, c.horizon);
    g.fillStyle = sky;
    g.fillRect(0, 0, w, horizon + 1);
    // sun / glow
    const sun = g.createRadialGradient(w * 0.7, horizon * 0.8, 0, w * 0.7, horizon * 0.8, h * 0.4);
    sun.addColorStop(0, storm ? 'rgba(160,190,230,.35)' : 'rgba(255,240,210,.95)');
    sun.addColorStop(1, 'rgba(255,240,210,0)');
    g.fillStyle = sun;
    g.fillRect(0, 0, w, horizon);
    // distant cliffs
    g.fillStyle = storm ? '#10161f' : '#c9a77c';
    g.beginPath();
    g.moveTo(0, horizon);
    for (let x = 0; x <= w; x += 40) g.lineTo(x, horizon - 18 - 30 * Math.abs(Math.sin(x * 0.011 + 1)) - 12 * Math.sin(x * 0.05));
    g.lineTo(w, horizon);
    g.fill();
    // water
    const water = g.createLinearGradient(0, horizon, 0, h);
    water.addColorStop(0, c.horizon);
    water.addColorStop(0.18, c.water);
    water.addColorStop(1, '#02080c');
    g.fillStyle = water;
    g.fillRect(0, horizon, w, h - horizon);
    // wave glints
    g.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      const f = ((i * 0.137 + t * 0.05) % 1);
      const y = horizon + Math.pow(f, 2.2) * (h - horizon);
      const x = ((i * 193.7) % w);
      const len = 20 + f * 160;
      g.strokeStyle = `rgba(255,255,255,${0.05 + f * 0.25})`;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + len * Math.cos(t * 0.3 + i), y + 1);
      g.stroke();
    }
    // hero hull + spray (centre-ish, low)
    const cx = w * 0.5 + Math.sin(t * 0.6) * 30;
    const cy = h * 0.66;
    g.save();
    g.translate(cx, cy);
    g.rotate(Math.sin(t * 0.9) * 0.02);
    const sc = Math.min(w, h * 1.7) / 1280;
    g.scale(sc, sc);
    g.fillStyle = 'rgba(255,255,255,.75)';
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI;
      const r = 60 + ((i * 37 + t * 140) % 120);
      g.globalAlpha = Math.max(0, 1 - r / 180) * 0.6;
      g.beginPath();
      g.arc(-Math.cos(a) * r * 1.5, 30 - Math.sin(a) * r * 0.5, 7, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#e9eef5';
    g.beginPath();
    g.moveTo(-160, 20); g.lineTo(140, 6); g.lineTo(200, 26); g.lineTo(-170, 52); g.closePath();
    g.fill();
    g.fillStyle = tint;
    g.beginPath();
    g.moveTo(-160, 30); g.lineTo(190, 22); g.lineTo(200, 26); g.lineTo(-170, 52); g.closePath();
    g.fill();
    g.fillStyle = '#223';
    g.beginPath();
    g.moveTo(-40, 8); g.lineTo(40, -18); g.lineTo(100, 4); g.closePath();
    g.fill();
    g.restore();
    if (storm) {
      g.strokeStyle = 'rgba(190,210,235,.35)';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < 140; i++) {
        const x = (i * 97.3 + t * 300) % (w + 200) - 100;
        const y = ((i * 53.1 + t * 900) % h);
        g.moveTo(x, y);
        g.lineTo(x - 14, y + 34);
      }
      g.stroke();
      if (!still && Math.sin(t * 0.9) > 0.985) { g.fillStyle = 'rgba(210,225,255,.25)'; g.fillRect(0, 0, w, h); }
    }
  };

  const t0 = performance.now();
  const loop = (): void => {
    draw(still ? 3 : (performance.now() - t0) / 1000);
    if (!still) raf = requestAnimationFrame(loop);
  };
  loop();

  return {
    setTrack(id) { track = id; if (still) draw(3); },
    setBoatTint(color) { tint = color; if (still) draw(3); },
    dispose() { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); canvas.remove(); },
  };
}
