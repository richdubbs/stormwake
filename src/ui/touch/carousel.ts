/**
 * Swipeable carousels for the phone layout. The course and craft strips are ordinary flex rows; in the compact
 * layouts the phone CSS lets them scroll sideways (`overflow-x: auto`, `touch-action: pan-x`), and this module adds the
 * two behaviours a finger expects of them:
 *
 *   follow   when the selection changes (a tap, a key, the pad) the strip scrolls to put the chosen card in the middle;
 *   settle   when a swipe comes to rest, the card nearest the middle becomes the selection.
 *
 * It works on the DOM the screens already have: a strip is any element that matches a given selector, its cards are the
 * `[role="option"]` elements inside it and the selected one carries `aria-selected="true"`. Nothing here touches the
 * 3D scene, the sound or the game: selecting is done by the screen's own handlers (a focus or a click).
 *
 * Scrolling is set on the strip itself, never with scrollIntoView (that would also scroll the clipped `.sw-root`).
 */

/** Index of the centre closest to `target`; -1 for an empty list. Ties go to the lower index. */
export function nearestIndex(centres: readonly number[], target: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < centres.length; i++) {
    const d = Math.abs(centres[i]! - target);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export interface CarouselRule {
  /** CSS selector of the scrolling strip. */
  selector: string;
  /** How a settled swipe selects the card in the middle: the screen listens to a focus, or to a click. */
  choose: 'focus' | 'click';
}

export interface CarouselOptions {
  /** The element the screens live in: observed for selection changes. */
  layer: HTMLElement;
  win: Window;
  rules: readonly CarouselRule[];
  /** Moves the navigation focus to a card (silently). */
  focus(node: HTMLElement): void;
  /** Quiet time after the last scroll event before a swipe counts as settled, ms. */
  settleMs?: number;
}

const options = (strip: Element): HTMLElement[] => Array.from(strip.querySelectorAll<HTMLElement>('[role="option"]'));

/** Layout px per screen px of an element (the stage is scaled with a transform). */
function screenPerLayout(strip: HTMLElement): number {
  const w = strip.clientWidth;
  return w > 0 ? strip.getBoundingClientRect().width / w : 1;
}

/** Scroll `strip` so `card` is in its middle. Returns whether it moved. */
export function centreCard(strip: HTMLElement, card: HTMLElement, smooth: boolean): boolean {
  if (strip.scrollWidth <= strip.clientWidth + 1) return false;
  const ox = strip.ownerDocument.defaultView?.getComputedStyle(strip).overflowX;
  if (ox !== 'auto' && ox !== 'scroll') return false; // only the phone layout makes a strip scroll
  const k = screenPerLayout(strip) || 1;
  const s = strip.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  const delta = ((c.left + c.width / 2) - (s.left + s.width / 2)) / k;
  if (Math.abs(delta) < 1) return false;
  const max = strip.scrollWidth - strip.clientWidth;
  const left = Math.min(max, Math.max(0, strip.scrollLeft + delta));
  if (Math.abs(left - strip.scrollLeft) < 1) return false;
  if (smooth && typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' });
  else strip.scrollLeft = left;
  return true;
}

/** The card whose middle is closest to the middle of the strip. */
export function cardInMiddle(strip: HTMLElement): HTMLElement | null {
  const cards = options(strip);
  const s = strip.getBoundingClientRect();
  const i = nearestIndex(cards.map((c) => { const r = c.getBoundingClientRect(); return r.left + r.width / 2; }), s.left + s.width / 2);
  return i < 0 ? null : cards[i]!;
}

interface StripState { timer: number; down: boolean; swipe: boolean; startLeft: number }

export function installCarousels(o: CarouselOptions): () => void {
  const { layer, win } = o;
  const settleMs = o.settleMs ?? 140;
  const all = o.rules.map((r) => r.selector).join(',');
  const states = new WeakMap<HTMLElement, StripState>();
  const stateOf = (strip: HTMLElement): StripState => {
    let s = states.get(strip);
    if (!s) { s = { timer: 0, down: false, swipe: false, startLeft: 0 }; states.set(strip, s); }
    return s;
  };
  const strips = (): HTMLElement[] => (all ? Array.from(layer.querySelectorAll<HTMLElement>(all)) : []);
  const ruleOf = (strip: Element): CarouselRule | undefined => o.rules.find((r) => strip.matches(r.selector));
  const visible = (strip: HTMLElement): boolean => strip.getClientRects().length > 0;

  /** Every visible strip follows its selection (not while a finger is dragging it). */
  const follow = (smooth: boolean): void => {
    for (const strip of strips()) {
      if (!visible(strip) || stateOf(strip).down) continue;
      const sel = strip.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
      if (sel) centreCard(strip, sel, smooth);
    }
  };
  const mo = new MutationObserver((records: MutationRecord[]) => {
    for (const r of records) {
      const t = r.target as Element;
      if (r.attributeName === 'aria-selected' && t.getAttribute('aria-selected') === 'true') { follow(true); return; }
      if (r.attributeName === 'hidden') { win.requestAnimationFrame(() => follow(false)); return; }
    }
  });
  mo.observe(layer, { subtree: true, attributes: true, attributeFilter: ['aria-selected', 'hidden'] });

  const settle = (strip: HTMLElement): void => {
    const st = stateOf(strip);
    if (st.down || !st.swipe) return;
    st.swipe = false;
    const rule = ruleOf(strip);
    const mid = cardInMiddle(strip);
    if (!rule || !mid || mid.getAttribute('aria-selected') === 'true') return;
    if (rule.choose === 'focus') o.focus(mid);
    else mid.click();
  };
  const arm = (strip: HTMLElement): void => {
    const st = stateOf(strip);
    win.clearTimeout(st.timer);
    st.timer = win.setTimeout(() => settle(strip), settleMs);
  };

  const onScroll = (e: Event): void => {
    const strip = e.target as HTMLElement;
    if (!strip || typeof strip.matches !== 'function' || !ruleOf(strip)) return;
    const st = stateOf(strip);
    if (st.down) st.swipe = true; // a finger moved it
    if (st.swipe) arm(strip); // swipe (and its inertia) in flight: wait for it to rest
  };
  const onDown = (e: Event): void => {
    const pe = e as PointerEvent;
    if (pe.pointerType !== 'touch') return;
    const strip = (e.target as Element | null)?.closest?.(all) as HTMLElement | null;
    if (!strip) return;
    const st = stateOf(strip);
    st.down = true;
    st.swipe = false;
    st.startLeft = strip.scrollLeft;
  };
  const onUp = (): void => {
    for (const strip of strips()) {
      const st = stateOf(strip);
      if (!st.down) continue;
      st.down = false;
      st.swipe = st.swipe || Math.abs(strip.scrollLeft - st.startLeft) > 4;
      if (st.swipe) arm(strip); // a drag that stops dead sends no further scroll event
    }
  };
  layer.addEventListener('scroll', onScroll, true);
  layer.addEventListener('pointerdown', onDown, true);
  win.addEventListener('pointerup', onUp, true);
  win.addEventListener('pointercancel', onUp, true);
  return () => {
    mo.disconnect();
    for (const strip of strips()) win.clearTimeout(stateOf(strip).timer);
    layer.removeEventListener('scroll', onScroll, true);
    layer.removeEventListener('pointerdown', onDown, true);
    win.removeEventListener('pointerup', onUp, true);
    win.removeEventListener('pointercancel', onUp, true);
  };
}
