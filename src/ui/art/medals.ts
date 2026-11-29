/**
 * Procedural gold / silver / bronze medal art (inline SVG, no assets): a hanging V-ribbon, a bail, a
 * reeded rim, bevelled rings, a laurel wreath and an embossed star, all shaded with multi-stop metal
 * gradients so each one reads as polished metal. The sheen sweep and glints are driven by the CSS
 * classes `sw-medal__sheen` / `sw-medal__glint` (keyframes live in the results screen stylesheet).
 */
import type { Medal } from '../../core/types';
import { svg } from '../kit/dom';

interface MetalPalette {
  hi: string; light: string; mid: string; dark: string; deep: string;
  ribbon: [string, string, string]; // body, edge shade, stripe
}

export const MEDAL_PALETTE: Record<Medal, MetalPalette> = {
  gold: { hi: '#fffbe2', light: '#ffe066', mid: '#ffc400', dark: '#a86f00', deep: '#5c3a00', ribbon: ['#e3213f', '#8c0e26', '#ffd9df'] },
  silver: { hi: '#ffffff', light: '#e6eef7', mid: '#aebdcd', dark: '#64778b', deep: '#2d3b49', ribbon: ['#2f80ff', '#12399e', '#d3e4ff'] },
  bronze: { hi: '#ffe3c6', light: '#f4aa6b', mid: '#c8773c', dark: '#7a3f16', deep: '#3b1d08', ribbon: ['#1db87f', '#0a6447', '#c9f6e3'] },
};

/** CSS colours used by the screen around the medal (edges, glows, chrome text). */
export const MEDAL_CSS: Record<Medal, { edge: string; glow: string; chrome: string }> = {
  gold: {
    edge: '#ffd000', glow: 'rgba(255,208,0,.55)',
    chrome: 'linear-gradient(180deg,#fffbe0 0%,#ffe46b 22%,#ffc400 44%,#8f5a00 50%,#c98f00 56%,#ffd84d 76%,#fff0a0 100%)',
  },
  silver: {
    edge: '#cfd9e4', glow: 'rgba(207,217,228,.5)',
    chrome: 'linear-gradient(180deg,#ffffff 0%,#dfe8f2 24%,#aab8c8 46%,#5d6d80 51%,#8fa0b3 58%,#d8e2ee 78%,#ffffff 100%)',
  },
  bronze: {
    edge: '#e0894a', glow: 'rgba(224,137,74,.5)',
    chrome: 'linear-gradient(180deg,#ffe3c4 0%,#f0a468 24%,#c8753a 46%,#6a3512 51%,#a35a26 58%,#e19a5e 78%,#ffd2a6 100%)',
  },
};

let seq = 0;

const f2 = (n: number): string => n.toFixed(2);

function stops(parent: SVGElement, list: readonly (readonly [number, string] | readonly [number, string, number])[]): void {
  for (const s of list) {
    const attrs: Record<string, string | number> = { offset: s[0], 'stop-color': s[1] };
    if (s.length === 3) attrs['stop-opacity'] = s[2];
    parent.appendChild(svg('stop', attrs));
  }
}

function star(cx: number, cy: number, outer: number, inner: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = ((-90 + i * 36) * Math.PI) / 180;
    const r = i % 2 === 0 ? outer : inner;
    pts.push(`${f2(cx + Math.cos(a) * r)},${f2(cy + Math.sin(a) * r)}`);
  }
  return pts.join(' ');
}

export interface MedalOpts {
  /** Width in reference px (height follows the aspect). */
  size?: number;
  /** Just the round medal: no ribbon, bail, glints. */
  discOnly?: boolean;
}

/** viewBox 200x250 with the ribbon, 152x152 for the disc alone. */
export function createMedalArt(medal: Medal, opts: MedalOpts = {}): SVGSVGElement {
  const p = MEDAL_PALETTE[medal];
  const id = `swm${++seq}`;
  const disc = opts.discOnly === true;
  const cx = 100;
  const cy = 152;
  const vb = disc ? [24, 76, 152, 152] : [0, 0, 200, 250];
  const width = opts.size ?? 140;
  const root = svg('svg', {
    viewBox: vb.join(' '), width, height: Math.round((width * vb[3]!) / vb[2]!), class: `sw-medal sw-medal--${medal}`,
    'aria-hidden': 'true', focusable: 'false',
  });

  // ── gradients ──
  const defs = svg('defs');
  const metal = svg('linearGradient', { id: `${id}m`, x1: 0, y1: 0, x2: 1, y2: 1 });
  stops(metal, [[0, p.light], [0.2, p.hi], [0.38, p.mid], [0.5, p.dark], [0.62, p.mid], [0.8, p.light], [1, p.dark]]);
  const metalRev = svg('linearGradient', { id: `${id}r`, x1: 1, y1: 1, x2: 0, y2: 0 });
  stops(metalRev, [[0, p.light], [0.2, p.hi], [0.38, p.mid], [0.5, p.dark], [0.62, p.mid], [0.8, p.light], [1, p.dark]]);
  const face = svg('radialGradient', { id: `${id}f`, cx: 0.36, cy: 0.3, r: 0.86 });
  stops(face, [[0, p.hi], [0.28, p.light], [0.68, p.mid], [1, p.dark]]);
  const leaf = svg('linearGradient', { id: `${id}l`, x1: 0, y1: 0, x2: 1, y2: 1 });
  stops(leaf, [[0, p.dark], [1, p.deep]]);
  const rib = svg('linearGradient', { id: `${id}b`, x1: 0, y1: 0, x2: 1, y2: 0 });
  stops(rib, [[0, p.ribbon[1]], [0.5, p.ribbon[0]], [1, p.ribbon[1]]]);
  const sheen = svg('linearGradient', { id: `${id}s`, x1: 0, y1: 0, x2: 1, y2: 0 });
  stops(sheen, [[0, '#ffffff', 0], [0.5, '#ffffff', 0.8], [1, '#ffffff', 0]]);
  const fade = svg('linearGradient', { id: `${id}t`, x1: 0, y1: 0, x2: 0, y2: 1 });
  stops(fade, [[0, '#000000'], [0.2, '#ffffff']]);
  const mask = svg('mask', { id: `${id}k`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 200, height: 110 },
    svg('rect', { x: 0, y: 0, width: 200, height: 110, fill: `url(#${id}t)` }));
  const clip = svg('clipPath', { id: `${id}c` }, svg('circle', { cx, cy, r: 72 }));
  defs.append(metal, metalRev, face, leaf, rib, sheen, fade, mask, clip);
  root.appendChild(defs);

  // ── ribbon + bail ──
  if (!disc) {
    const ribbon = svg('g', { mask: `url(#${id}k)` });
    const strip = (pts: string, stripe: string): void => {
      ribbon.appendChild(svg('polygon', { points: pts, fill: `url(#${id}b)` }));
      ribbon.appendChild(svg('polygon', { points: stripe, fill: p.ribbon[2], 'fill-opacity': 0.92 }));
      ribbon.appendChild(svg('polygon', { points: pts, fill: 'none', stroke: p.ribbon[1], 'stroke-width': 1.2, 'stroke-opacity': 0.9 }));
    };
    strip('38,0 82,0 126,104 82,104', '55,0 67,0 111,104 99,104');
    ribbon.appendChild(svg('polygon', { points: '118,0 106,0 86,50 98,50', fill: '#000', 'fill-opacity': 0.16 })); // overlap shadow
    strip('162,0 118,0 74,104 118,104', '145,0 133,0 89,104 101,104');
    root.appendChild(ribbon);
    root.appendChild(svg('rect', { x: 87, y: 62, width: 26, height: 28, rx: 10, fill: `url(#${id}m)`, stroke: p.deep, 'stroke-width': 1.4 }));
    root.appendChild(svg('rect', { x: 94, y: 68, width: 12, height: 14, rx: 5, fill: p.deep, 'fill-opacity': 0.85 }));
  }

  // ── medal body ──
  root.appendChild(svg('circle', { cx, cy, r: 72, fill: `url(#${id}m)`, stroke: p.deep, 'stroke-width': 1.6 }));
  root.appendChild(svg('circle', { cx, cy, r: 68, fill: 'none', stroke: p.deep, 'stroke-opacity': 0.38, 'stroke-width': 5, 'stroke-dasharray': '1.5 3.05' }));
  root.appendChild(svg('circle', { cx, cy, r: 71, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.55, 'stroke-width': 1 }));
  root.appendChild(svg('circle', { cx, cy, r: 62, fill: `url(#${id}r)`, stroke: p.deep, 'stroke-opacity': 0.7, 'stroke-width': 1.3 }));
  root.appendChild(svg('circle', { cx, cy, r: 56, fill: `url(#${id}f)`, stroke: p.deep, 'stroke-opacity': 0.5, 'stroke-width': 1 }));
  root.appendChild(svg('circle', { cx, cy, r: 50, fill: 'none', stroke: p.deep, 'stroke-opacity': 0.4, 'stroke-width': 1.4 }));
  root.appendChild(svg('circle', { cx, cy, r: 51.3, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.4, 'stroke-width': 0.9 }));

  // laurel wreath
  const wreath = svg('g');
  const R = 41;
  for (const side of [1, -1]) {
    for (let k = 0; k < 8; k++) {
      const a = side === 1 ? 96 - k * 17 : 84 + k * 17; // degrees, SVG y-down: 90 = bottom
      const rad = (a * Math.PI) / 180;
      const x = cx + Math.cos(rad) * R;
      const y = cy + Math.sin(rad) * R;
      const tangent = (Math.atan2(side === 1 ? -Math.cos(rad) : Math.cos(rad), side === 1 ? Math.sin(rad) : -Math.sin(rad)) * 180) / Math.PI;
      for (const tilt of [-34, 34]) {
        wreath.appendChild(svg('ellipse', {
          cx: f2(x), cy: f2(y), rx: 8, ry: 3.1, fill: `url(#${id}l)`, 'fill-opacity': 0.82,
          transform: `rotate(${f2(tangent + tilt * side)} ${f2(x)} ${f2(y)})`,
        }));
      }
    }
  }
  root.appendChild(wreath);

  // embossed star
  const sp = star(cx, cy - 2, 27, 11.2);
  root.appendChild(svg('polygon', { points: sp, fill: p.deep, 'fill-opacity': 0.55, transform: 'translate(1.6 2.2)' }));
  root.appendChild(svg('polygon', { points: sp, fill: p.hi, 'fill-opacity': 0.85, transform: 'translate(-1 -1.3)' }));
  root.appendChild(svg('polygon', { points: sp, fill: `url(#${id}m)`, stroke: p.dark, 'stroke-width': 0.8, 'stroke-linejoin': 'round' }));

  // sheen sweep and glints
  const sheenG = svg('g', { 'clip-path': `url(#${id}c)` });
  sheenG.appendChild(svg('polygon', { class: 'sw-medal__sheen', points: '-34,70 6,70 66,236 26,236', fill: `url(#${id}s)`, 'fill-opacity': 0.9 }));
  root.appendChild(sheenG);
  if (!disc) {
    const glints: [number, number, number][] = [[34, 98, 1], [170, 122, 0.8], [152, 214, 0.9]];
    glints.forEach(([x, y, s], i) => {
      root.appendChild(svg('g', { transform: `translate(${x} ${y}) scale(${s})` },
        svg('path', { class: 'sw-medal__glint', style: `animation-delay:${i * 0.55}s`, d: 'M0,-10 L2.2,-2.2 L10,0 L2.2,2.2 L0,10 L-2.2,2.2 L-10,0 L-2.2,-2.2 Z', fill: '#ffffff' })));
    });
  }
  return root;
}
