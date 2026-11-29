/**
 * Tiny DOM toolkit. No framework: screens build elements once and mutate them through the
 * change-detecting cells below, so per-frame HUD updates never touch the DOM unless a displayed
 * value actually changed (no layout thrash, no style recalcs for identical frames).
 */

type Child = Node | string | number | false | null | undefined;

export interface ElOpts {
  class?: string;
  text?: string;
  html?: never; // innerHTML is banned: build nodes instead
  id?: string;
  style?: string;
  role?: string;
  title?: string;
  /** data-* attributes. */
  data?: Record<string, string | number | boolean>;
  /** aria-* attributes, e.g. { label: 'Settings', pressed: 'false' } */
  aria?: Record<string, string | number | boolean>;
  attrs?: Record<string, string | number | boolean>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (e: HTMLElementEventMap[K]) => void }>;
}

function applyOpts(node: Element, o: ElOpts | undefined): void {
  if (!o) return;
  if (o.class) node.setAttribute('class', o.class);
  if (o.id) node.id = o.id;
  if (o.style) node.setAttribute('style', o.style);
  if (o.role) node.setAttribute('role', o.role);
  if (o.title) node.setAttribute('title', o.title);
  if (o.text !== undefined) node.textContent = o.text;
  if (o.data) for (const k in o.data) node.setAttribute(`data-${k}`, String(o.data[k]));
  if (o.aria) for (const k in o.aria) node.setAttribute(`aria-${k}`, String(o.aria[k]));
  if (o.attrs) for (const k in o.attrs) node.setAttribute(k, String(o.attrs[k]));
  if (o.on) {
    for (const k in o.on) {
      node.addEventListener(k, (o.on as Record<string, EventListener>)[k]!);
    }
  }
}

function append(node: Node, children: Child[]): void {
  for (const c of children) {
    if (c === false || c === null || c === undefined) continue;
    node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

/** Create an HTML element: el('div', { class: 'sw-panel' }, child, 'text', ...) */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, opts?: ElOpts, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  applyOpts(node, opts);
  append(node, children);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Create an SVG element. Attributes are plain strings/numbers. */
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K, attrs?: Record<string, string | number>, ...children: Child[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const k in attrs) node.setAttribute(k, String(attrs[k]));
  append(node, children);
  return node;
}

/** A text node that is only written when the string changes. */
export class TextCell {
  readonly node: Text;
  private last: string;
  constructor(initial = '') {
    this.last = initial;
    this.node = document.createTextNode(initial);
  }
  set(v: string): void {
    if (v !== this.last) {
      this.last = v;
      this.node.data = v;
    }
  }
  get value(): string { return this.last; }
}

/** Toggles a CSS class only on change. */
export class ClassCell {
  private on: boolean | null = null;
  constructor(private readonly node: Element, private readonly cls: string) {}
  set(v: boolean): void {
    if (v !== this.on) {
      this.on = v;
      this.node.classList.toggle(this.cls, v);
    }
  }
}

/** Sets a style property or attribute only when the value changes. */
export class StyleCell {
  private last = '';
  constructor(private readonly node: HTMLElement | SVGElement, private readonly prop: string) {}
  set(v: string): void {
    if (v !== this.last) {
      this.last = v;
      this.node.style.setProperty(this.prop, v);
    }
  }
}

export class AttrCell {
  private last = '';
  constructor(private readonly node: Element, private readonly name: string) {}
  set(v: string | number): void {
    const s = String(v);
    if (s !== this.last) {
      this.last = s;
      this.node.setAttribute(this.name, s);
    }
  }
}

/** Run `fn` only when the quantised value changed. Returns whether it ran. */
export class Quantised {
  private last = Number.NaN;
  constructor(private readonly step: number) {}
  changed(v: number): boolean {
    const q = Math.round(v / this.step);
    if (q === this.last) return false;
    this.last = q;
    return true;
  }
  reset(): void { this.last = Number.NaN; }
}

// ───────────────────────────── formatting ─────────────────────────────

/** 83.456 -> "1:23.456"; decimals 1 -> "1:23.4"; under a minute -> "23.4". */
export function fmtTime(seconds: number, decimals = 3, alwaysMinutes = true): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return alwaysMinutes ? `0:00.${'0'.repeat(decimals)}` : `0.${'0'.repeat(decimals)}`;
  const f = 10 ** decimals;
  const total = Math.floor(seconds * f + 1e-6) / f; // truncate like a stopwatch, never round up
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const ss = s.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, '0');
  return m > 0 || alwaysMinutes ? `${m}:${ss}` : ss;
}

/** "+1.234" / "—" for the winner. */
export function fmtGap(seconds: number, decimals = 3): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  return `+${seconds.toFixed(decimals)}`;
}

const SUFFIX = ['th', 'st', 'nd', 'rd'];
export function ordinalSuffix(n: number): string {
  const v = n % 100;
  return SUFFIX[(v - 20) % 10] ?? SUFFIX[v] ?? SUFFIX[0]!;
}
export const ordinal = (n: number): string => `${n}${ordinalSuffix(n)}`;

export const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** Seconds as a fuel/surge label: 7.4 -> "7.4s". */
export const fmtSec = (s: number, d = 1): string => `${s.toFixed(d)}s`;

export function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

/** Remove all children quickly. */
export function clear(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Restart a CSS animation on an element (e.g. pop on value change). */
export function retrigger(node: HTMLElement, cls: string): void {
  node.classList.remove(cls);
  void node.offsetWidth; // forces a reflow ONCE per event, never per frame
  node.classList.add(cls);
}

/** Listener bag so a component can detach everything in one call. */
export class Disposer {
  private readonly fns: (() => void)[] = [];
  add(fn: () => void): void { this.fns.push(fn); }
  listen<T extends EventTarget>(t: T, type: string, fn: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean): void {
    t.addEventListener(type, fn, opts);
    this.fns.push(() => t.removeEventListener(type, fn, opts));
  }
  dispose(): void {
    for (let i = this.fns.length - 1; i >= 0; i--) this.fns[i]!();
    this.fns.length = 0;
  }
}
