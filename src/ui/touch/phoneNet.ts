/**
 * Phone layout of the online screens: JOIN (address and code typed on the touch keyboard), the lobby, the in-race
 * menu and the name tags. Hosting stays on a desktop, so the HOST tab is hidden unless the form is already in host mode.
 *
 * Typing: the fields sit at the top of the card, on the right in landscape, so the on-screen keyboard (which covers the
 * lower half of a landscape phone) leaves the field being typed in, and the two before it, in view. The browser pans
 * the focused field into view by itself; UIRoot keeps the stage from rescaling while a field has the keyboard open.
 *
 * Nothing here is verified on a real phone: the boxes were measured in an emulated browser (dev/phone-shots.mjs
 * --page ui-net --audit).
 */
import { C, L, P } from './phoneSel';

export const PHONE_NET_CSS = /* css */ `
/* ── JOIN ── */
${C} .mp-card { position: absolute; left: 20px; right: 90px; top: 8px; width: auto; max-width: 880px; margin: 0 auto; height: auto; }
${C} .mp-pad { padding: 12px 20px 14px; gap: 8px; }
${C} .mp-kicker { font-size: 11px; letter-spacing: .2em; }
${C} .mp-title { font-size: 32px; }
/* only JOIN is offered on a phone; the tabs come back when the form is already in host mode */
${C} .mp-tabs:has(> .mp-tab:first-child[aria-selected="true"]) { display: none; }
${C} .mp-body { height: auto; }
${C} .mp-help { font-size: 13px; line-height: 1.35; }
${C} .mp-field.sw-row { gap: 10px; min-height: calc(var(--sw-tap) + 12px); }
${C} .mp-field .sw-row__name { flex: 0 0 144px; font-size: 14px; letter-spacing: .1em; }
${C} .mp-input { height: var(--sw-tap); font-size: 18px; touch-action: manipulation; }
${C} .mp-tab.sw-btn { min-height: var(--sw-tap); }
${C} .mp-status { min-height: 40px; font-size: 14px; }
${C} .mp-actions .sw-btn { min-height: calc(var(--sw-tap) + 4px); }
${C} .mp-hints { display: none; }
/* landscape: title, tabs and help on the left, the fields on the right (nearest the top of the screen) */
${L} .mp-pad { display: grid; grid-template-columns: 250px minmax(0, 1fr); grid-auto-rows: min-content; column-gap: 26px; row-gap: 8px; align-content: start; }
${L} .mp-pad > :first-child { grid-column: 1; grid-row: 1; }
${L} .mp-tabs { grid-column: 1; grid-row: 2; grid-template-columns: 1fr; }
${L} .mp-body { display: contents; }
${L} .mp-body[hidden] { display: none !important; }
${L} .mp-help { grid-column: 1; grid-row: 3; }
${L} .mp-field.sw-row, ${L} .mp-fixed, ${L} .mp-status { grid-column: 2; }
${L} .mp-actions { grid-column: 1 / -1; margin-top: 4px; }
${P} .mp-card { left: 14px; right: 14px; top: 76px; max-width: none; }
${P} .mp-title { font-size: 34px; }

/* ── LOBBY ── */
${C} .lb-hints { display: none; }
${C} .lb-pad { padding: 10px 14px; }
${C} .lb-rows { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; touch-action: pan-y; }
${C} .lb-row { height: 38px; }
${C} .lb-name { font-size: 17px; }
${C} .lb-kick .sw-btn { min-height: var(--sw-tap); }
${C} .lb-bar .sw-btn { min-height: calc(var(--sw-tap) + 4px); }
${C} .lb-side .sw-seg__opt { min-height: var(--sw-tap); }
${C} .lb-side .lb-pad { overflow-y: auto; touch-action: pan-y; }
${L} .lb-wrap { left: 20px; right: 20px; width: auto; margin-left: 0; }
${L} .lb-head { top: 8px; }
${L} .lb-kicker { font-size: 11px; }
${L} .lb-title { font-size: 38px; }
${L} .lb-banner { left: 230px; right: 84px; top: 12px; min-height: 40px; font-size: 14px; }
${L} .lb-players, ${L} .lb-side { top: 72px; bottom: 86px; }
${L} .lb-players { right: 316px; width: auto; }
${L} .lb-side { width: 300px; }
${L} .lb-cols, ${L} .lb-row { grid-template-columns: 8px minmax(0, 1.3fr) minmax(0, 1fr) 108px 54px; }
${L} .lb-cols > :nth-child(6), ${L} .lb-kick { display: none; }
${L} .lb-bar { bottom: 12px; height: auto; }
${P} .lb-wrap { left: 14px; right: 14px; width: auto; margin-left: 0; }
${P} .lb-head { top: 12px; }
${P} .lb-title { font-size: 38px; }
${P} .lb-banner { left: 0; right: 0; top: 84px; }
${P} .lb-players { top: 140px; bottom: auto; left: 0; right: 0; width: auto; height: 470px; }
${P} .lb-side { top: 626px; bottom: auto; left: 0; right: 0; width: auto; height: 250px; }
${P} .lb-cols, ${P} .lb-row { grid-template-columns: 8px minmax(0, 1fr) 108px 54px; }
${P} .lb-cols > :nth-child(3), ${P} .lb-cols > :nth-child(6), ${P} .lb-craft, ${P} .lb-kick { display: none; }
${P} .lb-bar { left: 0; right: 0; bottom: 14px; height: auto; flex-wrap: wrap; justify-content: flex-end; row-gap: 8px; }
${P} .lb-bar__gap { display: none; }
${P} .lb-wait { order: -1; flex: 1 1 100%; max-width: none; text-align: left; }

/* ── ONLINE RACE MENU ── */
${C} .nm__card { width: 460px; margin: -190px 0 0 -230px; }
${C} .nm__hints { display: none; }

/* ── NAME TAGS: scaled with the stage, so a little larger to stay readable ── */
${C} .nv-tag__in { font-size: 19px; }
${C} .nv-tag__state { font-size: 15px; }
`;
