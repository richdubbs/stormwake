/**
 * Small procedural SVG glyphs for the results screen: trophy, stopwatch, shutter, open padlock and the
 * Apex Phantom hydrofoil silhouette. All drawn from primitives (no assets), sized in reference px.
 */
import { svg } from '../kit/dom';

let seq = 0;
const uid = (k: string): string => `swr${k}${++seq}`;

function root(w: number, h: number, vb: string): SVGSVGElement {
  return svg('svg', { viewBox: vb, width: w, height: h, 'aria-hidden': 'true', focusable: 'false' });
}

/** Gold (or silver) cup with handles, stem and plinth. */
export function trophyArt(size = 64, silver = false): SVGSVGElement {
  const id = uid('t');
  const a = silver ? ['#ffffff', '#cfd9e4', '#8fa0b3', '#4f6074'] : ['#fff6c0', '#ffd000', '#c98a00', '#7a4a00'];
  const s = root(size, size, '0 0 64 64');
  const defs = svg('defs');
  const g = svg('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
  [[0, a[1]!], [0.25, a[0]!], [0.5, a[2]!], [0.72, a[1]!], [1, a[3]!]].forEach(([o, c]) => g.appendChild(svg('stop', { offset: o as number, 'stop-color': c as string })));
  defs.appendChild(g);
  s.appendChild(defs);
  const fill = `url(#${id})`;
  // handles
  s.appendChild(svg('path', { d: 'M15 11 H6 c0 12 4 19 12 21', fill: 'none', stroke: fill, 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  s.appendChild(svg('path', { d: 'M49 11 H58 c0 12 -4 19 -12 21', fill: 'none', stroke: fill, 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  // bowl
  s.appendChild(svg('path', { d: 'M14 6 H50 V18 C50 31 42 38 32 39 C22 38 14 31 14 18 Z', fill, stroke: a[3]!, 'stroke-width': 1.4, 'stroke-linejoin': 'round' }));
  s.appendChild(svg('path', { d: 'M19 9 H24 V20 C24 28 27 33 31 35 C24 33 19 28 19 20 Z', fill: '#ffffff', 'fill-opacity': 0.5 }));
  // stem + plinth
  s.appendChild(svg('path', { d: 'M28 39 H36 L37.5 48 H26.5 Z', fill, stroke: a[3]!, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
  s.appendChild(svg('rect', { x: 18, y: 48, width: 28, height: 6, rx: 1.5, fill, stroke: a[3]!, 'stroke-width': 1.2 }));
  s.appendChild(svg('rect', { x: 14, y: 54, width: 36, height: 6, rx: 1.5, fill, stroke: a[3]!, 'stroke-width': 1.2 }));
  // star on the bowl
  s.appendChild(svg('path', { d: 'M32 12 l2.2 4.6 5 .6 -3.7 3.4 1 5 -4.5 -2.5 -4.5 2.5 1 -5 -3.7 -3.4 5 -.6 Z', fill: a[3]!, 'fill-opacity': 0.55 }));
  return s;
}

/** Stopwatch: ring, crown button, hand and tick marks. */
export function stopwatchArt(size = 30): SVGSVGElement {
  const s = root(size, size, '0 0 32 32');
  s.appendChild(svg('rect', { x: 13, y: 1.5, width: 6, height: 4, rx: 1, fill: 'currentColor' }));
  s.appendChild(svg('rect', { x: 15, y: 4, width: 2, height: 3, fill: 'currentColor' }));
  s.appendChild(svg('path', { d: 'M24.5 7.5 l2.2 -2.2', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round' }));
  s.appendChild(svg('circle', { cx: 16, cy: 18, r: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6 }));
  s.appendChild(svg('path', { d: 'M16 18 L21 11.5', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round' }));
  s.appendChild(svg('circle', { cx: 16, cy: 18, r: 2, fill: 'currentColor' }));
  for (const [x, y] of [[16, 9], [25, 18], [16, 27], [7, 18]] as const) s.appendChild(svg('circle', { cx: x, cy: y, r: 0.9, fill: 'currentColor' }));
  return s;
}

/** Camera shutter (photo finish): six blades around an aperture. */
export function shutterArt(size = 30): SVGSVGElement {
  const s = root(size, size, '0 0 32 32');
  s.appendChild(svg('circle', { cx: 16, cy: 16, r: 13, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4 }));
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 * Math.PI) / 180;
    const x1 = 16 + Math.cos(a) * 4.5;
    const y1 = 16 + Math.sin(a) * 4.5;
    const x2 = 16 + Math.cos(a + 1.05) * 12.4;
    const y2 = 16 + Math.sin(a + 1.05) * 12.4;
    s.appendChild(svg('path', { d: `M${x1.toFixed(2)} ${y1.toFixed(2)} L${x2.toFixed(2)} ${y2.toFixed(2)}`, stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
  }
  return s;
}

/** Open padlock. */
export function lockOpenArt(size = 40): SVGSVGElement {
  const s = root(size, size, '0 0 32 32');
  s.appendChild(svg('path', { d: 'M10 14 V9.5 a6 6 0 0 1 11.6 -2.1', fill: 'none', stroke: 'currentColor', 'stroke-width': 3, 'stroke-linecap': 'round' }));
  s.appendChild(svg('rect', { x: 6, y: 14, width: 20, height: 14, rx: 3, fill: 'currentColor' }));
  s.appendChild(svg('circle', { cx: 16, cy: 20, r: 2.4, fill: '#06101a' }));
  s.appendChild(svg('rect', { x: 15, y: 20, width: 2, height: 5, rx: 1, fill: '#06101a' }));
  return s;
}

/** Side-on silhouette of the Apex Phantom hydrofoil prototype with its glowing plasma intake. */
export function phantomArt(width = 132): SVGSVGElement {
  const id = uid('p');
  const h = Math.round(width * 0.46);
  const s = root(width, h, '0 0 132 61');
  const defs = svg('defs');
  const g = svg('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 0 });
  [[0, '#ffd000'], [0.35, '#fff3b0'], [0.55, '#b78cff'], [0.8, '#58e8ff'], [1, '#ffd000']].forEach(([o, c]) => g.appendChild(svg('stop', { offset: o as number, 'stop-color': c as string })));
  const glow = svg('radialGradient', { id: `${id}g` });
  [[0, '#ffffff', 1], [0.35, '#7df9ff', 0.9], [1, '#19e3ff', 0]].forEach(([o, c, a]) => glow.appendChild(svg('stop', { offset: o as number, 'stop-color': c as string, 'stop-opacity': a as number })));
  defs.append(g, glow);
  s.appendChild(defs);
  const fill = `url(#${id})`;
  // water line + wake
  s.appendChild(svg('path', { d: 'M2 50 H130', stroke: '#19e3ff', 'stroke-opacity': 0.45, 'stroke-width': 1.4, 'stroke-dasharray': '10 5' }));
  // foil struts and wings (below the hull)
  s.appendChild(svg('path', { d: 'M52 38 L56 54 M88 38 L85 54', stroke: fill, 'stroke-width': 3, 'stroke-linecap': 'round' }));
  s.appendChild(svg('path', { d: 'M44 56 L66 54 L68 57 L46 59 Z M78 56 L96 54 L98 57 L80 59 Z', fill }));
  // hull
  s.appendChild(svg('path', { d: 'M6 34 L40 26 L78 22 L108 25 L126 33 L112 38 L22 40 Z', fill, stroke: '#06101a', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
  // canopy + fin
  s.appendChild(svg('path', { d: 'M50 25 L64 14 L84 21 L80 25 Z', fill: '#0a1a28', stroke: fill, 'stroke-width': 1.4, 'stroke-linejoin': 'round' }));
  s.appendChild(svg('path', { d: 'M104 26 L112 12 L116 28 Z', fill }));
  // hull accent line and plasma intake
  s.appendChild(svg('path', { d: 'M18 35 L110 32', stroke: '#06101a', 'stroke-opacity': 0.55, 'stroke-width': 1.2 }));
  s.appendChild(svg('circle', { cx: 8, cy: 35, r: 9, fill: `url(#${id}g)` }));
  return s;
}
