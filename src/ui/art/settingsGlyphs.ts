/**
 * Keycap and gamepad glyph chips for the settings drawer's binding viewer. Pure DOM/SVG, no images:
 * every pad control is a split chip, Xbox name on the left half, PlayStation name on the right.
 */
import { el, svg } from '../kit/dom';
import type { PadGlyphId } from './settingsLogic';

type PsShape = 'cross' | 'circle' | 'square' | 'triangle';

interface PadGlyphDef {
  /** Xbox side: text, optionally drawn as a coloured face-button disc. */
  readonly x: string;
  readonly xColor?: string;
  /** PlayStation side: text or a symbol; omitted for single chips. */
  readonly p?: string;
  readonly shape?: PsShape;
  readonly axis?: 'h' | 'v';
  readonly title: string;
}

const PS_COLORS: Readonly<Record<PsShape, string>> = {
  cross: '#7fb2ff', circle: '#ff6b7a', square: '#ff9ad5', triangle: '#5ce6a8',
};

export const PAD_GLYPHS: Readonly<Record<PadGlyphId, PadGlyphDef>> = {
  RT: { x: 'RT', p: 'R2', title: 'Right trigger / R2' },
  LT: { x: 'LT', p: 'L2', title: 'Left trigger / L2' },
  RB: { x: 'RB', p: 'R1', title: 'Right bumper / R1' },
  LB: { x: 'LB', p: 'L1', title: 'Left bumper / L1' },
  A: { x: 'A', xColor: '#3fd983', shape: 'cross', title: 'A / Cross' },
  B: { x: 'B', xColor: '#ff5468', shape: 'circle', title: 'B / Circle' },
  X: { x: 'X', xColor: '#4da3ff', shape: 'square', title: 'X / Square' },
  Y: { x: 'Y', xColor: '#ffc233', shape: 'triangle', title: 'Y / Triangle' },
  LSX: { x: 'LS', axis: 'h', title: 'Left stick, horizontal' },
  LSY: { x: 'LS', axis: 'v', title: 'Left stick, vertical' },
  LS: { x: 'LS', title: 'Left stick' },
  R3: { x: 'R3', title: 'Right stick click' },
  START: { x: 'START', p: 'OPTIONS', title: 'Start / Options' },
  BACK: { x: 'BACK', title: 'Back / View' },
  DPAD: { x: 'D-PAD', title: 'D-pad' },
};

function shape(kind: PsShape): SVGSVGElement {
  const c = PS_COLORS[kind];
  const stroke = { fill: 'none', stroke: c, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  let g: SVGElement;
  switch (kind) {
    case 'cross': g = svg('path', { d: 'M3.6 3.6 12.4 12.4M12.4 3.6 3.6 12.4', ...stroke }); break;
    case 'circle': g = svg('circle', { cx: 8, cy: 8, r: 5, ...stroke }); break;
    case 'square': g = svg('rect', { x: 3.6, y: 3.6, width: 8.8, height: 8.8, rx: 0.6, ...stroke }); break;
    default: g = svg('path', { d: 'M8 2.9 13.4 12.4H2.6Z', ...stroke }); break;
  }
  return svg('svg', { viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': 'true' }, g);
}

function axisArrow(axis: 'h' | 'v'): SVGSVGElement {
  const d = axis === 'h' ? 'M2 8h12M5 5 2 8l3 3M11 5l3 3-3 3' : 'M8 2v12M5 5l3-3 3 3M5 11l3 3 3-3';
  return svg('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true' },
    svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

/** One split (or single) gamepad chip. */
export function padChip(id: PadGlyphId): HTMLElement {
  const g = PAD_GLYPHS[id];
  const left = g.xColor
    ? el('span', { class: 'sw-pad__x' }, el('i', { class: 'sw-pad__disc', style: `--c:${g.xColor}`, text: g.x }))
    : el('span', { class: 'sw-pad__x' }, g.x, g.axis ? axisArrow(g.axis) : null);
  const chip = el('span', { class: 'sw-pad', title: g.title }, left);
  if (g.shape) chip.appendChild(el('span', { class: 'sw-pad__p' }, shape(g.shape)));
  else if (g.p) chip.appendChild(el('span', { class: 'sw-pad__p' }, g.p));
  return chip;
}

export function padChips(ids: readonly PadGlyphId[]): HTMLElement {
  const wrap = el('span', { class: 'sw-set__pads' });
  if (ids.length === 0) wrap.appendChild(el('span', { class: 'sw-set__none', text: '—' }));
  for (const id of ids) wrap.appendChild(padChip(id));
  return wrap;
}

/** A cluster of kit keycaps. */
export function keycaps(keys: readonly string[]): HTMLElement {
  const wrap = el('span', { class: 'sw-set__caps' });
  for (const k of keys) wrap.appendChild(el('span', { class: 'sw-key', text: k }));
  return wrap;
}
