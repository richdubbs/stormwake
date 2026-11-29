/**
 * Shared building blocks for the "A" HUD parts: flat chamfered plate, outlined gradient text (two stacked
 * layers, so there is no filter / backdrop-filter anywhere) and a few DOM helpers. CSS is registered once per
 * UI through ctx.addStyle('hudA-kit', KIT_CSS); every part calls ensureKit(ctx) first.
 */
import { TextCell, el } from '../kit/dom';
import type { UIContext } from '../types';

export const KIT_CSS = /* css */ `
/* flat translucent plate: chamfered corners, 2px gradient edge, no blur */
.hA-plate { --cut: 14px; --bw: 2px; position: relative; isolation: isolate; pointer-events: none;
  background: var(--edge-bg, linear-gradient(135deg, #19e3ff, rgba(25,227,255,.35) 55%, #19e3ff));
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut)); }
.hA-plate::before { content: ""; position: absolute; inset: var(--bw); z-index: -1;
  background: var(--fill, linear-gradient(160deg, rgba(8,17,28,.78), rgba(3,8,14,.62)));
  clip-path: polygon(calc(var(--cut) - .8px) 0, 100% 0, 100% calc(100% - var(--cut) + .8px), calc(100% - var(--cut) + .8px) 100%, 0 100%, 0 calc(var(--cut) - .8px)); }

/* outlined gradient text: .hA-lt__o draws the dark stroke + glow and sizes the box, .hA-lt__f overlays the fill */
.hA-lt { position: relative; display: inline-block; white-space: pre; line-height: 1; pointer-events: none; }
.hA-lt__o, .hA-lt__f { display: block; padding: .05em .14em; }
.hA-lt__o { color: var(--lt-o, #04080f); -webkit-text-stroke: var(--lt-sw, 8px) var(--lt-o, #04080f);
  text-shadow: 0 0 var(--lt-gr, 18px) var(--lt-g, rgba(0,0,0,.55)); }
.hA-lt__f { position: absolute; left: 0; top: 0; background: var(--lt-fill, #fff); -webkit-background-clip: text; background-clip: text;
  color: transparent; -webkit-text-fill-color: transparent; }

.hA-off { display: none !important; }
.hA-disp { font-family: var(--sw-display); font-style: italic; font-weight: 800; font-stretch: condensed; text-transform: uppercase; }
.hA-lbl { font-family: var(--sw-display); font-style: italic; font-weight: 700; font-size: 13px; letter-spacing: .16em; text-transform: uppercase; color: var(--sw-dim); }
`;

export function ensureKit(ctx: UIContext): void { ctx.addStyle('hudA-kit', KIT_CSS); }

export interface LayeredText {
  readonly el: HTMLSpanElement;
  set(text: string): void;
  readonly value: string;
}

/** Outlined gradient text. `cls` styles size/colour through --lt-* custom properties; set() writes only on change. */
export function layeredText(cls: string, initial = ''): LayeredText {
  const a = new TextCell(initial);
  const b = new TextCell(initial);
  const root = el('span', { class: `hA-lt ${cls}` },
    el('span', { class: 'hA-lt__o' }, a.node),
    el('span', { class: 'hA-lt__f', attrs: { 'aria-hidden': 'true' } }, b.node));
  return {
    el: root,
    set(text: string) { a.set(text); b.set(text); },
    get value() { return a.value; },
  };
}

/** A span owning a TextCell. */
export function cellSpan(cls: string, initial = ''): { el: HTMLSpanElement; cell: TextCell } {
  const cell = new TextCell(initial);
  const span = el('span', { class: cls }, cell.node);
  return { el: span, cell };
}

/** Restart a CSS animation class without an extra import cycle: the same trick as kit retrigger(). */
export { retrigger } from '../kit/dom';
