/**
 * Safe-area insets (the notch, the rounded corners, the home bar) in CSS px. The page needs `viewport-fit=cover` in its
 * viewport meta for the browser to report any. A hidden probe element carries `padding: env(safe-area-inset-*)`, and
 * the computed padding is read back. `?inset=t,r,b,l` (CSS px) overrides it, to check the layout without a notch.
 */
import type { Insets } from './layout';
import { ZERO_INSETS } from './layout';

export function parseInsetOverride(search: string): Insets | null {
  const q = search.startsWith('?') ? search.slice(1) : search;
  for (const part of q.split('&')) {
    if (!part.startsWith('inset=')) continue;
    const nums = decodeURIComponent(part.slice(6)).split(',').map((v) => Number(v));
    if (nums.length === 4 && nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 200)) {
      return { top: nums[0]!, right: nums[1]!, bottom: nums[2]!, left: nums[3]! };
    }
  }
  return null;
}

export interface InsetProbe {
  read(): Insets;
  dispose(): void;
}

export function createInsetProbe(win: Window, doc: Document): InsetProbe {
  const override = parseInsetOverride(win.location?.search ?? '');
  if (override) return { read: () => override, dispose: () => undefined };
  const probe = doc.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
    + 'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  (doc.body ?? doc.documentElement).appendChild(probe);
  return {
    read(): Insets {
      try {
        const cs = win.getComputedStyle(probe);
        const n = (v: string): number => { const x = parseFloat(v); return Number.isFinite(x) && x > 0 ? x : 0; };
        return { top: n(cs.paddingTop), right: n(cs.paddingRight), bottom: n(cs.paddingBottom), left: n(cs.paddingLeft) };
      } catch {
        return ZERO_INSETS;
      }
    },
    dispose(): void { probe.remove(); },
  };
}
