/**
 * Pure logic of the phone UI layer, no GPU and no DOM: the stage fit and the keyboard hold, the carousel centring,
 * the touch help and tip wording, the settings-row helpers, and a guard on the phone stylesheet (every phone rule is
 * keyed to a compact layout, so none of it can change the desktop UI).
 */
import { describe, expect, it } from 'vitest';
import { LOADING_TIPS } from '../src/ui/art/titleLogic';
import { cardInMiddle, centreCard, nearestIndex } from '../src/ui/touch/carousel';
import { PHONE_CSS } from '../src/ui/touch/phoneCss';
import { PHONE_HUD_CSS } from '../src/ui/touch/phoneHud';
import { PHONE_MENUS_CSS } from '../src/ui/touch/phoneMenus';
import { PHONE_NET_CSS } from '../src/ui/touch/phoneNet';
import { PHONE_SCREENS_CSS } from '../src/ui/touch/phoneScreens';
import { loadingTip, LOADING_TIPS_TOUCH, TOUCH_HELP } from '../src/ui/touch/help';
import {
  COMPACT_SHORT_SIDE, KEYBOARD_MIN_SHRINK, holdForKeyboard, layoutKindOf, orientationOf, stageProfile,
} from '../src/ui/touch/layout';
import { tiltRefusal } from '../src/ui/touch/settingsRows';

// ───────────────────────────── the stage ─────────────────────────────

describe('stageProfile', () => {
  it('keeps the 1280x720 fit on a desktop-sized viewport', () => {
    const p = stageProfile(1920, 1080);
    expect(p.kind).toBe('standard');
    expect(p.k).toBeCloseTo(1.5, 6);
    expect(p.stageW).toBeCloseTo(1280, 6);
    expect(p.stageH).toBeCloseTo(720, 6);
    expect(p.left).toBe(0);
    expect(p.top).toBe(0);
  });

  it('uses the compact references on a phone, in both orientations', () => {
    const land = stageProfile(844, 390);
    expect(land.kind).toBe('compact-landscape');
    expect(land.orientation).toBe('landscape');
    expect(land.k).toBeCloseTo(390 / 540, 6);
    expect(land.stageH).toBeCloseTo(540, 6);
    expect(land.stageW).toBeGreaterThanOrEqual(960);

    const port = stageProfile(390, 844);
    expect(port.kind).toBe('compact-portrait');
    expect(port.orientation).toBe('portrait');
    expect(port.k).toBeCloseTo(390 / 540, 6);
    expect(port.stageW).toBeCloseTo(540, 6);
    expect(port.stageH).toBeGreaterThanOrEqual(900);
  });

  it('never lets the stage be smaller than its reference, whatever the phone is', () => {
    const sizes: [number, number][] = [[667, 375], [568, 320], [812, 375], [915, 412], [360, 640], [320, 568], [412, 915]];
    for (const [w, h] of sizes) {
      const p = stageProfile(w, h);
      expect(p.kind).not.toBe('standard');
      const ref = p.kind === 'compact-landscape' ? { w: 960, h: 540 } : { w: 540, h: 900 };
      expect(p.stageW).toBeGreaterThanOrEqual(ref.w - 1e-6);
      expect(p.stageH).toBeGreaterThanOrEqual(ref.h - 1e-6);
      // the stage fills the viewport exactly: stage size times scale is the box
      expect(p.stageW * p.k).toBeCloseTo(p.width, 6);
      expect(p.stageH * p.k).toBeCloseTo(p.height, 6);
    }
  });

  it('places the stage inside the safe-area insets', () => {
    const p = stageProfile(844, 390, { top: 0, right: 47, bottom: 21, left: 47 });
    expect(p.left).toBe(47);
    expect(p.top).toBe(0);
    expect(p.width).toBe(844 - 94);
    expect(p.height).toBe(390 - 21);
    expect(p.stageW * p.k).toBeCloseTo(p.width, 6);
  });

  it('switches layout exactly at the short-side threshold', () => {
    expect(layoutKindOf(COMPACT_SHORT_SIDE - 1, 1000)).toBe('compact-portrait');
    expect(layoutKindOf(COMPACT_SHORT_SIDE, 1000)).toBe('standard');
    expect(layoutKindOf(1000, COMPACT_SHORT_SIDE - 1)).toBe('compact-landscape');
    expect(orientationOf(500, 500)).toBe('landscape');
    expect(orientationOf(499, 500)).toBe('portrait');
  });
});

describe('holdForKeyboard', () => {
  const full = { w: 844, h: 390 };

  it('holds the stage when a field has focus and the height fell by a keyboard', () => {
    expect(holdForKeyboard(full, { w: 844, h: 390 - KEYBOARD_MIN_SHRINK }, true)).toBe(true);
    expect(holdForKeyboard(full, { w: 844, h: 160 }, true)).toBe(true);
  });

  it('does nothing without a focused text field, a first layout, or a small change', () => {
    expect(holdForKeyboard(full, { w: 844, h: 160 }, false)).toBe(false);
    expect(holdForKeyboard(null, { w: 844, h: 160 }, true)).toBe(false);
    expect(holdForKeyboard(full, { w: 844, h: 390 - KEYBOARD_MIN_SHRINK + 1 }, true)).toBe(false);
  });

  it('always lays out a turn, a growing viewport or a changed width', () => {
    expect(holdForKeyboard(full, { w: 390, h: 844 }, true)).toBe(false); // a turn
    expect(holdForKeyboard({ w: 844, h: 160 }, full, true)).toBe(false); // the keyboard closing
    expect(holdForKeyboard(full, { w: 700, h: 160 }, true)).toBe(false);
  });
});

// ───────────────────────────── carousels ─────────────────────────────

const rect = (left: number, width: number) => ({ left, width, top: 0, height: 10, right: left + width, bottom: 10 });

interface FakeStrip {
  scrollWidth: number; clientWidth: number; scrollLeft: number; overflowX: string; rect: ReturnType<typeof rect>;
  cards: { rect: ReturnType<typeof rect> }[];
}

/** A strip and its cards as the DOM calls need them. `scale` is CSS px per layout px (the stage transform). */
function fakeStrip(f: FakeStrip, scale = 1): { strip: HTMLElement; card: (i: number) => HTMLElement } {
  const cardEls = f.cards.map((c) => ({ getBoundingClientRect: () => c.rect }) as unknown as HTMLElement);
  const strip = {
    get scrollWidth() { return f.scrollWidth; },
    get clientWidth() { return f.clientWidth; },
    get scrollLeft() { return f.scrollLeft; },
    set scrollLeft(v: number) { f.scrollLeft = v; },
    ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowX: f.overflowX }) } },
    getBoundingClientRect: () => ({ ...f.rect, width: f.clientWidth * scale }),
    querySelectorAll: () => cardEls,
  } as unknown as HTMLElement;
  return { strip, card: (i) => cardEls[i]! };
}

describe('carousel helpers', () => {
  it('nearestIndex picks the closest centre, ties to the lower index, -1 when empty', () => {
    expect(nearestIndex([], 5)).toBe(-1);
    expect(nearestIndex([10, 50, 90], 60)).toBe(1);
    expect(nearestIndex([10, 50, 90], 70)).toBe(1); // exactly between 50 and 90: the lower one
    expect(nearestIndex([10, 50, 90], 1000)).toBe(2);
    expect(nearestIndex([10, 50, 90], -1000)).toBe(0);
  });

  it('centreCard scrolls the strip so the chosen card is in the middle, clamped to its range', () => {
    const f: FakeStrip = {
      scrollWidth: 1000, clientWidth: 400, scrollLeft: 0, overflowX: 'auto', rect: rect(0, 400),
      cards: [{ rect: rect(700, 100) }, { rect: rect(40, 100) }],
    };
    const { strip, card } = fakeStrip(f);
    expect(centreCard(strip, card(0), false)).toBe(true);
    expect(f.scrollLeft).toBe(550); // 750 - 200
    // already centred: no move
    f.cards[0]!.rect = rect(150, 100);
    expect(centreCard(strip, card(0), false)).toBe(false);
    // a card near the start cannot pull the strip below 0
    f.scrollLeft = 20;
    expect(centreCard(strip, card(1), false)).toBe(true);
    expect(f.scrollLeft).toBe(0);
  });

  it('centreCard converts screen px to layout px through the stage scale', () => {
    // the stage is drawn at 0.5: a card 100 screen px right of the middle is 200 layout px away
    const f: FakeStrip = {
      scrollWidth: 2000, clientWidth: 400, scrollLeft: 100, overflowX: 'auto', rect: rect(0, 200),
      cards: [{ rect: rect(150, 100) }],
    };
    const { strip, card } = fakeStrip(f, 0.5);
    expect(centreCard(strip, card(0), false)).toBe(true);
    expect(f.scrollLeft).toBe(100 + (200 - 100) / 0.5);
  });

  it('centreCard leaves a strip alone that does not scroll (desktop layout) or fits', () => {
    const base = { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0, rect: rect(0, 400), cards: [{ rect: rect(700, 100) }] };
    const hidden: FakeStrip = { ...base, overflowX: 'hidden' };
    expect(centreCard(fakeStrip(hidden).strip, fakeStrip(hidden).card(0), false)).toBe(false);
    expect(hidden.scrollLeft).toBe(0);
    const fits: FakeStrip = { ...base, scrollWidth: 400, overflowX: 'auto' };
    expect(centreCard(fakeStrip(fits).strip, fakeStrip(fits).card(0), false)).toBe(false);
  });

  it('cardInMiddle returns the card nearest the strip middle', () => {
    const f: FakeStrip = {
      scrollWidth: 1000, clientWidth: 400, scrollLeft: 0, overflowX: 'auto', rect: rect(0, 400),
      cards: [{ rect: rect(-50, 100) }, { rect: rect(160, 100) }, { rect: rect(330, 100) }],
    };
    const { strip, card } = fakeStrip(f);
    expect(cardInMiddle(strip)).toBe(card(1));
    f.cards.length = 0;
    expect(cardInMiddle(fakeStrip(f).strip)).toBeNull();
  });
});

// ───────────────────────────── help and tips ─────────────────────────────

const KEY_WORDS = /\b(keyboard|key|keys|space|shift|ctrl|control|alt|enter|esc|escape|tab|wasd|arrow|mouse|click|trigger|bumper|d-pad|stick|button [abxy]|pad)\b/i;

describe('touch help wording', () => {
  it('lists every driving control once, with a short how', () => {
    const actions = TOUCH_HELP.map(([a]) => a);
    expect(new Set(actions).size).toBe(actions.length);
    for (const name of ['Steer', 'Boost', 'Jump', 'Brake', 'Camera', 'Reset']) expect(actions).toContain(name);
    for (const [action, how] of TOUCH_HELP) {
      expect(action.length).toBeGreaterThan(0);
      expect(how.length).toBeGreaterThan(3);
      expect(how.length).toBeLessThan(60);
    }
  });

  it('names no key, mouse or pad button anywhere', () => {
    for (const [action, how] of TOUCH_HELP) {
      expect(action).not.toMatch(KEY_WORDS);
      expect(how).not.toMatch(KEY_WORDS);
    }
    for (const t of Object.values(LOADING_TIPS_TOUCH)) expect(t).not.toMatch(KEY_WORDS);
  });
});

describe('loading tips on touch', () => {
  it('rewrites only tips that exist, and only those that name a key or a pad button', () => {
    for (const i of Object.keys(LOADING_TIPS_TOUCH).map(Number)) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(LOADING_TIPS.length);
    }
    // the base tips that a touch player cannot follow literally are exactly the ones with a touch wording
    const needs = LOADING_TIPS.map((t, i) => [i, /\b(press R|Y on pad|Throttle|Brake as|hold Brake)\b/.test(t)] as const).filter(([, n]) => n).map(([i]) => i);
    expect(Object.keys(LOADING_TIPS_TOUCH).map(Number).sort()).toEqual(needs.sort());
  });

  it('shows the base tip off touch and the touch wording on touch', () => {
    expect(loadingTip(LOADING_TIPS, 0, false)).toBe(LOADING_TIPS[0]);
    expect(loadingTip(LOADING_TIPS, 0, true)).toBe(LOADING_TIPS_TOUCH[0]);
    expect(loadingTip(LOADING_TIPS, 9, true)).toBe(LOADING_TIPS_TOUCH[9]);
    // a tip with no touch wording is the same on both
    expect(loadingTip(LOADING_TIPS, 3, true)).toBe(LOADING_TIPS[3]);
  });

  it('wraps the index and survives an empty list', () => {
    expect(loadingTip(LOADING_TIPS, LOADING_TIPS.length, false)).toBe(LOADING_TIPS[0]);
    expect(loadingTip(LOADING_TIPS, -1, false)).toBe(LOADING_TIPS[LOADING_TIPS.length - 1]);
    expect(loadingTip([], 3, true)).toBe('');
  });
});

describe('tilt refusal text', () => {
  it('says why, and says nothing when granted', () => {
    expect(tiltRefusal('granted')).toBe('');
    expect(tiltRefusal('denied')).toMatch(/refused/i);
    expect(tiltRefusal('unsupported')).toMatch(/no motion sensor/i);
    expect(tiltRefusal('denied')).not.toBe(tiltRefusal('unsupported'));
  });
});

// ───────────────────────────── the phone stylesheet ─────────────────────────────

/** Top-level rules of a stylesheet as [selector list, body]; at-rules are skipped, keyframe bodies with them. */
function rulesOf(css: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
    if (!head.startsWith('@')) out.push({ selector: head, body: text.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}

describe('phone stylesheet', () => {
  const KEYED = /^\.sw-root\[data-layout/;

  it('keys every phone rule to a compact layout (or to the touch input mode)', () => {
    for (const [name, css] of [['menus', PHONE_MENUS_CSS], ['screens', PHONE_SCREENS_CSS], ['net', PHONE_NET_CSS], ['hud', PHONE_HUD_CSS]] as const) {
      const rules = rulesOf(css);
      expect(rules.length, name).toBeGreaterThan(10);
      for (const r of rules) {
        for (const sel of r.selector.split(/,\s*(?![^()]*\))/)) {
          expect(sel.trim(), `${name}: ${sel}`).toMatch(KEYED);
        }
      }
    }
  });

  it('the whole sheet only adds rules (no stray braces, balanced)', () => {
    const open = (PHONE_CSS.match(/\{/g) ?? []).length;
    const close = (PHONE_CSS.match(/\}/g) ?? []).length;
    expect(open).toBe(close);
    expect(PHONE_CSS.length).toBeGreaterThan(PHONE_MENUS_CSS.length + PHONE_SCREENS_CSS.length);
  });

  it('never filters, tints or overlays the screen', () => {
    // BRIEF: no CSS filter, backdrop-filter, vignette or full-screen tint layer anywhere in the phone layer
    expect(PHONE_CSS).not.toMatch(/(^|[;{\s])(backdrop-)?filter\s*:/);
    expect(PHONE_CSS).not.toMatch(/vignette|mix-blend-mode/i);
  });

  it('keeps tap-size rules in step with the 44 px token', () => {
    expect(PHONE_CSS).toContain('var(--sw-tap)');
  });
});
