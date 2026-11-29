/**
 * Reusable controls. Every interactive control is registered with the nav system (`navigable`), so
 * mouse, keyboard and gamepad drive exactly the same code path.
 */
import { clamp } from '../../core/math';
import type { UISound } from '../../core/types';
import { el, svg } from './dom';
import { navigable } from './nav';

export interface ButtonOpts {
  variant?: 'default' | 'primary' | 'amber' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  onClick: () => void;
  sound?: UISound; // played on activation; default 'select'
  locked?: boolean;
  label?: string; // accessible label for icon buttons
}

export function button(
  content: string | Node, opts: ButtonOpts, sound: (k: UISound) => void,
): HTMLButtonElement {
  const cls = ['sw-btn'];
  if (opts.variant && opts.variant !== 'default') cls.push(`sw-btn--${opts.variant}`);
  if (opts.size && opts.size !== 'md') cls.push(`sw-btn--${opts.size}`);
  const b = el('button', { class: cls.join(' '), attrs: { type: 'button' } }, content);
  if (opts.label) b.setAttribute('aria-label', opts.label);
  if (opts.locked) b.setAttribute('data-locked', '');
  const fire = (): void => {
    if (b.hasAttribute('data-locked')) { sound('lock'); b.classList.remove('sw-shake'); void b.offsetWidth; b.classList.add('sw-shake'); return; }
    sound(opts.sound ?? 'select');
    opts.onClick();
  };
  navigable(b, { confirm: fire });
  b.addEventListener('click', (e) => { e.preventDefault(); fire(); b.blur(); });
  return b;
}

export interface SliderApi { el: HTMLElement; set(v: number): void; get(): number; nudge(dir: number): boolean }

/** Horizontal slider. Left/Right adjust by `step` while focused; pointer drag/click sets directly. */
export function slider(
  o: { min: number; max: number; step: number; value: number; format: (v: number) => string; onChange: (v: number) => void },
  sound: (k: UISound) => void,
): SliderApi {
  let value = clamp(o.value, o.min, o.max);
  const fill = el('div', { class: 'sw-slider__fill' });
  const thumb = el('div', { class: 'sw-slider__thumb' });
  const track = el('div', { class: 'sw-slider__track' }, fill, thumb);
  const root = el('div', { class: 'sw-slider', role: 'slider' }, track);
  const readout = el('span', { class: 'sw-value' });
  const wrap = el('div', { style: 'display:flex;align-items:center;gap:12px' }, root, readout);
  const paint = (): void => {
    const t = (value - o.min) / (o.max - o.min);
    root.style.setProperty('--v', String(t));
    readout.textContent = o.format(value);
    root.setAttribute('aria-valuenow', String(value));
  };
  const setValue = (v: number, emit: boolean): void => {
    const q = clamp(Math.round(v / o.step) * o.step, o.min, o.max);
    const next = Math.round(q * 1e6) / 1e6;
    if (next === value) return;
    value = next;
    paint();
    if (emit) o.onChange(value);
  };
  const fromPointer = (e: PointerEvent): void => {
    const r = track.getBoundingClientRect();
    setValue(o.min + clamp((e.clientX - r.left) / r.width, 0, 1) * (o.max - o.min), true);
    sound('tick');
  };
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    try { root.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    fromPointer(e);
    const move = (ev: PointerEvent): void => fromPointer(ev);
    const end = (): void => {
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', end);
      root.removeEventListener('pointercancel', end);
      root.removeEventListener('lostpointercapture', end);
    };
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('lostpointercapture', end);
  });
  paint();
  return {
    el: wrap,
    set: (v) => setValue(v, false),
    get: () => value,
    nudge: (dir) => { const before = value; setValue(value + dir * o.step, true); if (value !== before) sound('tick'); return true; },
  };
}

/** A settings-style row containing a label and a control; the row is the navigable element. */
export function row(
  name: string, control: Node, h: { left?: () => boolean; right?: () => boolean; confirm?: () => void } = {},
): HTMLElement {
  const r = el('div', { class: 'sw-row' }, el('span', { class: 'sw-row__name' }, name), control);
  navigable(r, h);
  return r;
}

export function sliderRow(
  name: string,
  o: { min: number; max: number; step: number; value: number; format: (v: number) => string; onChange: (v: number) => void },
  sound: (k: UISound) => void,
): { el: HTMLElement; slider: SliderApi } {
  const s = slider(o, sound);
  const r = row(name, s.el, { left: () => s.nudge(-1), right: () => s.nudge(1) });
  return { el: r, slider: s };
}

export interface ToggleApi { el: HTMLElement; set(on: boolean): void; get(): boolean }

export function toggleRow(
  name: string, value: boolean, onChange: (v: boolean) => void, sound: (k: UISound) => void,
): ToggleApi {
  let on = value;
  const sw = el('div', { class: 'sw-toggle', role: 'switch', aria: { checked: on } });
  const flip = (v: boolean, emit: boolean): void => {
    on = v;
    sw.setAttribute('aria-checked', String(on));
    if (emit) onChange(on);
  };
  const r = row(name, sw, {
    confirm: () => { sound('select'); flip(!on, true); },
    left: () => { if (on) { flip(false, true); sound('tick'); } return true; },
    right: () => { if (!on) { flip(true, true); sound('tick'); } return true; },
  });
  r.addEventListener('click', () => { sound('select'); flip(!on, true); });
  return { el: r, set: (v) => flip(v, false), get: () => on };
}

export interface SegmentedApi<T extends string> { el: HTMLElement; set(v: T): void; get(): T }

/** Row of mutually exclusive options. Left/Right (when the row is current) change the value. */
export function segmentedRow<T extends string>(
  name: string, options: readonly { value: T; label: string }[], value: T,
  onChange: (v: T) => void, sound: (k: UISound) => void,
): SegmentedApi<T> {
  let cur = value;
  const opts = options.map((o) => {
    const node = el('div', { class: 'sw-seg__opt', role: 'radio', aria: { checked: o.value === cur } }, o.label);
    node.addEventListener('click', (e) => { e.stopPropagation(); pick(o.value); });
    return node;
  });
  const paint = (): void => options.forEach((o, i) => opts[i]!.setAttribute('aria-checked', String(o.value === cur)));
  const pick = (v: T): void => { if (v === cur) return; cur = v; paint(); sound('tick'); onChange(cur); };
  const step = (d: number): boolean => {
    const i = options.findIndex((o) => o.value === cur);
    const n = clamp(i + d, 0, options.length - 1);
    if (n !== i) pick(options[n]!.value);
    return true;
  };
  const group = el('div', { class: 'sw-seg', role: 'radiogroup' }, ...opts);
  const r = row(name, group, { left: () => step(-1), right: () => step(1), confirm: () => step(1) });
  return { el: r, set: (v) => { cur = v; paint(); }, get: () => cur };
}

// ───────────────────────────── small presentational helpers ─────────────────────────────

/** A keycap pair that shows the keyboard or the gamepad glyph depending on [data-input] on the root. */
export function hint(kb: string, pad: string, label: string): HTMLElement {
  return el('span', {},
    el('span', { class: 'sw-key sw-kb-only' }, kb),
    el('span', { class: 'sw-key sw-pad-only' }, pad),
    label,
  );
}

export function hintBar(items: readonly { kb: string; pad: string; label: string }[]): HTMLElement {
  return el('div', { class: 'sw-hints' }, ...items.map((i) => hint(i.kb, i.pad, i.label)));
}

export function classBadge(cls: 'novice' | 'pro' | 'expert'): HTMLElement {
  return el('span', { class: `sw-badge sw-badge--${cls}` }, cls);
}

export interface BarApi { el: HTMLElement; set(v01: number): void }
/** Animated stat bar; set() animates via the CSS width transition. */
export function statBar(initial = 0): BarApi {
  const fill = el('div', { class: 'sw-bar__fill' });
  const bar = el('div', { class: 'sw-bar' }, fill);
  fill.style.setProperty('--v', String(initial));
  return { el: bar, set: (v) => fill.style.setProperty('--v', String(clamp(v, 0, 1))) };
}

/** Inline SVG icon from a path definition (24x24 grid). */
export function icon(path: string, size = 22): SVGSVGElement {
  return svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'currentColor', 'aria-hidden': 'true' },
    svg('path', { d: path }));
}

export const ICON_GEAR = 'M19.4 13a7.6 7.6 0 0 0 0-2l2-1.6a.5.5 0 0 0 .1-.6l-1.9-3.3a.5.5 0 0 0-.6-.2l-2.4 1a7 7 0 0 0-1.7-1l-.4-2.5a.5.5 0 0 0-.5-.4h-3.8a.5.5 0 0 0-.5.4l-.4 2.5a7 7 0 0 0-1.7 1l-2.4-1a.5.5 0 0 0-.6.2L2.6 8.8a.5.5 0 0 0 .1.6l2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6a.5.5 0 0 0-.1.6l1.9 3.3c.1.2.4.3.6.2l2.4-1a7 7 0 0 0 1.7 1l.4 2.5c0 .2.3.4.5.4h3.8c.2 0 .5-.2.5-.4l.4-2.5a7 7 0 0 0 1.7-1l2.4 1c.2.1.5 0 .6-.2l1.9-3.3a.5.5 0 0 0-.1-.6zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z';
export const ICON_LOCK = 'M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9zm3 12a2 2 0 1 1 0-4 2 2 0 0 1 0 4z';
export const ICON_STAR = 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.7 7-6.3-3.8-6.3 3.8 1.7-7L2 9.2l7.1-.6z';
