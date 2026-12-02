/**
 * The phone look of the 2D UI: overrides that apply only under `.sw-root[data-layout="compact-landscape"]` and
 * `.sw-root[data-layout="compact-portrait"]` (a viewport whose short side is under 560 CSS px), plus the touch-only
 * hints. Desktop and tablet CSS is not touched: every rule here starts with one of those attribute selectors.
 *
 * Units are reference px of the compact stage (>= 960x540 landscape, >= 540x900 portrait; see layout.ts). `--sw-tap` is
 * 44 CSS px in reference px, so `min-height: var(--sw-tap)` is a real 44 px target on every phone.
 *
 * Nothing here is verified on a real phone: the layouts were checked in an emulated browser (dev/phone-shots.mjs).
 */
import { PHONE_MENUS_CSS } from './phoneMenus';
import { PHONE_SCREENS_CSS } from './phoneScreens';
import { PHONE_HUD_CSS } from './phoneHud';
import { PHONE_NET_CSS } from './phoneNet';
import { C } from './phoneSel';


const BASE_CSS = /* css */ `
${C} { --sw-safe: 20px; }

/* ── every control is a real 44 px target ── */
${C} .sw-btn { min-height: max(46px, var(--sw-tap)); }
${C} .sw-btn--sm { min-height: var(--sw-tap); }
${C} .sw-btn--lg { min-height: max(56px, var(--sw-tap)); }
${C} .sw-btn--icon { width: var(--sw-tap); min-height: var(--sw-tap); }
${C} .sw-row { min-height: var(--sw-tap); }
${C} .sw-seg__opt { min-height: var(--sw-tap); display: inline-flex; align-items: center; justify-content: center; }
${C} .sw-label { font-size: 15px; }
${C} .sw-body { font-size: 17px; }
${C} .sw-gear { right: 12px !important; top: 8px !important; }
${C} .sw-slider { height: var(--sw-tap); }

/* a tapped control keeps the hover look on touch: the focus highlight already says the same thing, so no extra hover pop */
.sw-root[data-input="touch"] .sw-btn:hover:not(.is-focus) { transform: none; }
.sw-root[data-input="touch"] .sw-btn:active { transform: scale(.97); }

/* notices sit out of the way of the top row and the gear */
/* one place for every screen (the per-screen offsets of the desktop layout do not apply here): over the top middle, briefly */
${C}[data-screen] .sw-notices { top: 8px; bottom: auto; max-width: calc(100% - 200px); }
${C} .sw-notice { font-size: 15px; padding: 6px 16px; }

/* hide the keyboard / pad strips on the phone layouts: there is no room, and they mean nothing on a touch screen */
${C} .ts-hints, ${C} .bs-bottom__l, ${C} .sw-pause__hints { display: none; }

/* scrolling lists opt back in to vertical panning (the page itself never scrolls) */
${C} .sw-scroll, ${C} [data-scroll] { touch-action: pan-y; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
`;

export const PHONE_CSS = BASE_CSS + PHONE_MENUS_CSS + PHONE_SCREENS_CSS + PHONE_NET_CSS + PHONE_HUD_CSS;
