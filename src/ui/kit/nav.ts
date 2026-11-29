/**
 * Keyboard / gamepad navigation. The game feeds UINav edges into IUI.navigate(); we maintain our own
 * "current" element (CSS class `is-focus`) instead of DOM focus so keyboard, pad and mouse hover stay
 * in sync and the browser's native Enter/Space/Tab behaviour can never double-fire an action.
 *
 * Mark an element navigable with `navigable(el, handlers)`. Directional moves first offer the
 * direction to the element's own handler (sliders, segmented controls, carousels), then fall back to
 * spatial navigation across every visible navigable element in the active containers.
 */
import type { UINav, UISound } from '../../core/types';

export interface NavHandlers {
  /** A / Enter / click. */
  confirm?(): void;
  /** Return true when the move was consumed (value changed, carousel advanced...). */
  left?(): boolean;
  right?(): boolean;
  up?(): boolean;
  down?(): boolean;
  /** Fired when this element becomes the current one (hover or keyboard). */
  focus?(): void;
  blur?(): void;
}

const handlers = new WeakMap<HTMLElement, NavHandlers>();

/** Make an element reachable by keyboard / gamepad navigation. Returns the element. */
export function navigable<T extends HTMLElement>(node: T, h: NavHandlers = {}): T {
  node.setAttribute('data-nav', '');
  node.tabIndex = -1; // never tab-focusable natively; our own focus model drives everything
  handlers.set(node, h);
  return node;
}

export function navHandlers(node: HTMLElement): NavHandlers | undefined {
  return handlers.get(node);
}

export interface RectLike { left: number; top: number; right: number; bottom: number }
export type Dir = 'up' | 'down' | 'left' | 'right';

/**
 * Pure spatial-navigation pick. Returns the index of the best candidate in the given direction,
 * or -1. Cross-axis misalignment is penalised, with a strong bonus for candidates that overlap the
 * current element on the cross axis (so Down from a button goes to the button below it, not to a
 * nearer one that is far off to the side).
 */
export function pickSpatial(cur: RectLike, cands: readonly RectLike[], dir: Dir): number {
  const cx = (cur.left + cur.right) / 2;
  const cy = (cur.top + cur.bottom) / 2;
  const horizontal = dir === 'left' || dir === 'right';
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < cands.length; i++) {
    const r = cands[i]!;
    const rx = (r.left + r.right) / 2;
    const ry = (r.top + r.bottom) / 2;
    const dx = rx - cx;
    const dy = ry - cy;
    let primary: number;
    let secondary: number;
    let overlap: boolean;
    switch (dir) {
      case 'right': primary = dx; secondary = Math.abs(dy); overlap = r.top < cur.bottom && r.bottom > cur.top; break;
      case 'left': primary = -dx; secondary = Math.abs(dy); overlap = r.top < cur.bottom && r.bottom > cur.top; break;
      case 'down': primary = dy; secondary = Math.abs(dx); overlap = r.left < cur.right && r.right > cur.left; break;
      default: primary = -dy; secondary = Math.abs(dx); overlap = r.left < cur.right && r.right > cur.left; break;
    }
    if (primary <= 1) continue; // not in that direction
    // The candidate must end beyond the current element's near edge (no nested / overlapping hits).
    const beyond = horizontal
      ? (dir === 'right' ? r.right > cur.right + 1 : r.left < cur.left - 1)
      : (dir === 'down' ? r.bottom > cur.bottom + 1 : r.top < cur.top - 1);
    if (!beyond) continue;
    const score = primary + secondary * (overlap ? 0.35 : 3);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function isNavigable(node: HTMLElement): boolean {
  if (!node.isConnected) return false;
  if (node.hasAttribute('data-nav-skip')) return false; // locked items stay reachable so they can say "locked"
  if (node.closest('[hidden],[inert]')) return false;
  return node.getClientRects().length > 0;
}

export class NavScope {
  current: HTMLElement | null = null;

  constructor(
    /** The containers whose navigables are reachable right now (active screen + chrome, or a modal). */
    private readonly containers: () => readonly HTMLElement[],
    private readonly sound: (k: UISound) => void,
  ) {}

  list(): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const c of this.containers()) {
      if (c.hasAttribute('hidden')) continue;
      c.querySelectorAll<HTMLElement>('[data-nav]').forEach((n) => { if (isNavigable(n)) out.push(n); });
    }
    return out;
  }

  focus(node: HTMLElement | null, audible = false): void {
    if (node === this.current) return;
    const prev = this.current;
    if (prev) {
      prev.classList.remove('is-focus');
      handlers.get(prev)?.blur?.();
    }
    this.current = node;
    if (node) {
      node.classList.add('is-focus');
      handlers.get(node)?.focus?.();
      if (audible) this.sound('move');
    }
  }

  /** Focus `preferred` if reachable, else keep the current one if still reachable, else the first. */
  ensure(preferred?: HTMLElement | null): void {
    const all = this.list();
    if (preferred && all.includes(preferred)) { this.focus(preferred); return; }
    if (this.current && all.includes(this.current)) return;
    this.focus(all[0] ?? null);
  }

  clear(): void { this.focus(null); }

  move(dir: Dir): boolean {
    const cur = this.current;
    if (cur && cur.isConnected) {
      const h = handlers.get(cur);
      const own = h?.[dir];
      if (own && own.call(h)) return true;
    }
    const all = this.list();
    if (!cur || !all.includes(cur)) {
      this.focus(all[0] ?? null, true);
      return all.length > 0;
    }
    const others = all.filter((n) => n !== cur);
    const idx = pickSpatial(cur.getBoundingClientRect(), others.map((n) => n.getBoundingClientRect()), dir);
    if (idx >= 0) this.focus(others[idx]!, true);
    return true; // consumed either way: the edge of the layout just stays put
  }

  confirm(): boolean {
    const cur = this.current;
    if (!cur || !cur.isConnected) return false;
    // A stale current (its screen/drawer was hidden meanwhile) must never be activated blindly.
    if (!this.list().includes(cur)) { this.ensure(null); return true; }
    const h = handlers.get(cur);
    if (h?.confirm) h.confirm();
    else cur.click();
    return true;
  }

  /** Dispatch a directional or confirm nav. Other nav kinds are the screen's business. */
  handle(nav: UINav): boolean {
    switch (nav) {
      case 'up': case 'down': case 'left': case 'right': return this.move(nav);
      case 'confirm': return this.confirm();
      default: return false;
    }
  }
}
