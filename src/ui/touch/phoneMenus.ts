/** Phone layouts of the title, course select and craft select screens. */
import { C, L, P } from './phoneSel';

export const PHONE_MENUS_CSS = /* css */ `
/* ───────────── title ───────────── */
${C} .sw-perf { display: none; } /* the quality choice lives in Settings on a phone: this switch is too small to hit */
${L} .sw-title__top { top: 22px; }
${P} .sw-title__top { top: 70px; }
/* "scale", not "transform": the logo's entrance animation ends on "transform: none" and fill-mode "both" would keep that
   over a transform set here, leaving the full-size logo clipped at both edges with the course list on top of it */
${P} .sw-title__emblem { scale: .55; transform-origin: 50% 0; margin-bottom: -118px; }
/* the logo's shrunken box ends 118 px early (the margin above), which is under its own letters: this margin takes the course
   line, and the PHASE II badge on its left end, clear of the foot of the S */
${P} .sw-title__tag { flex-wrap: wrap; justify-content: center; white-space: normal; max-width: 100%; padding: 8px 14px; gap: 8px 12px; letter-spacing: .14em; font-size: 14px; margin-top: 24px; }
${P} .sw-title__tag::before, ${P} .sw-title__tag::after { display: none; }
${P} .sw-title__prompt { left: 0; margin-left: 0; width: 100%; bottom: 150px; }
${P} .sw-title__press { font-size: 40px; gap: 12px; letter-spacing: .12em; }
${P} .sw-title__chev { font-size: 20px; }
${P} .sw-title__rule { width: 260px; }
${P} .sw-title__foot { bottom: 24px; }
${L} .sw-title__prompt { bottom: 86px; }
${C} .sw-title__press { white-space: nowrap; }
${C} .sw-title__press > span { white-space: nowrap; flex: none; }
${L} .sw-title__press { font-size: 44px; gap: 16px; }
${L} .sw-title .sw-perf { bottom: 30px; }
${L} .sw-title__foot { bottom: 8px; }

/* ───────────── course select ───────────── */
${C} .ts-wrap { left: 18px; right: 18px; width: auto; margin-left: 0; }
${C} .ts-bump { display: none; }
${C} .ts-tab { height: var(--sw-tap); }
${C} .ts-tab__face { padding: 0 16px; font-size: 17px; letter-spacing: .06em; }
${C} .ts-blurb { font-size: 14px; padding: 3px 24px; }
${C} .ts-back.sw-btn { top: 8px; min-width: var(--sw-tap); justify-content: center; }
${C} .ts-card__facts, ${C} .ts-card__stars { display: none; }

/* the course strip scrolls sideways: swipe, and the selection follows */
${C} .ts-carousel { left: 0; right: 0; bottom: 14px; height: 172px; padding: 32px 14px 0; overflow-x: auto; overflow-y: hidden; pointer-events: none;
  scrollbar-width: none; touch-action: pan-x; overscroll-behavior-x: contain; -webkit-overflow-scrolling: touch; }
${C} .ts-carousel::-webkit-scrollbar { display: none; }
${C} .ts-card { flex: 0 0 148px; width: 148px; height: 138px; }
${C} .ts-card__lock { top: 30px; height: 36px; }
${C} .ts-card__lock b { font-size: 11px; letter-spacing: .03em; }
${C} .ts-card__lock i { font-size: 11px; letter-spacing: .16em; }

${L} .ts-top { top: 8px; left: 96px; right: 190px; padding-left: 0; gap: 4px; }
${L} .ts-online.sw-btn { left: auto; right: 62px; top: 8px; }
${L} .ts-panel { top: 98px; bottom: auto; width: 320px; height: 256px; }
${L} .ts-pad { padding: 10px 16px 10px 18px; }
${L} .ts-kick { height: 24px; }
${L} .ts-name { font-size: calc(32px * var(--fit, 1)); margin-top: 2px; }
${L} .ts-sub { display: none; }
${L} .ts-stats { margin-top: 6px; gap: 6px; }
${L} .ts-tile { min-height: 44px; padding: 3px 8px 3px 10px; }
${L} .ts-tile__k { font-size: 12px; letter-spacing: .06em; }
${L} .ts-tile__v { font-size: 20px; min-height: 24px; line-height: 24px; }
${L} .ts-cta .sw-btn--lg { font-size: 24px; min-height: var(--sw-tap); }
${L} .ts-medal { font-size: 13px; letter-spacing: .06em; }
${L} .ts-row { margin-top: 5px; }
${L} .ts-row__k { font-size: 12px; }
${L} .ts-row__v { font-size: 14px; line-height: 17px; }
${L} .ts-optics, ${L} .ts-kt { display: none; }
${L} .ts-chip { font-size: 12px; padding: 1px 6px 2px; }

${P} .ts-back.sw-btn { top: 8px; }
${P} .ts-online.sw-btn { left: auto; right: 66px; top: 8px; }
${P} .ts-top { top: 66px; left: 0; right: 0; padding-left: 0; gap: 6px; }
${P} .ts-tabs { flex-wrap: wrap; justify-content: center; width: 100%; gap: 6px; }
${P} .ts-tab { flex: 0 0 calc(50% - 3px); }
${P} .ts-tab__face { justify-content: center; }
${P} .ts-blurb { white-space: normal; text-align: center; font-size: 14px; padding: 3px 12px; }
${P} .ts-panel { left: 0; right: 0; width: auto; bottom: auto; }
${P} .ts-panel--l { top: 232px; height: 284px; }
${P} .ts-panel--r { top: 528px; height: 282px; }
${P} .ts-pad { padding: 10px 16px 10px 18px; }
${P} .ts-name { font-size: calc(34px * var(--fit, 1)); }
${P} .ts-sub { display: none; }
${P} .ts-tile { min-height: 44px; }
${P} .ts-cta .sw-btn--lg { min-height: var(--sw-tap); }
${P} .ts-optics, ${P} .ts-kt { display: none; }
${P} .ts-row { margin-top: 5px; }
${P} .ts-chip { font-size: 12px; }

/* ───────────── craft select ───────────── */
${C} .bs-wrap { left: 18px; right: 18px; max-width: none; }
${C} .bs { --ch: 84px; }
${C} .bs-head { top: 8px; gap: 14px; }
${C} .bs-head__title { font-size: 24px; }
${C} .bs-head__tag { font-size: 12px; letter-spacing: .18em; }
${C} .bs-back { margin-top: 0; }
${C} .bs-desc, ${C} .bs-schem { display: none; }
${C} .bs-col { height: auto; }
${C} .bs-info { padding: 10px 16px 10px; gap: 4px; }
${C} .bs-name-wrap { height: 40px; }
${C} .bs-name { font-size: 38px; }
${C} .bs-od { min-height: var(--sw-tap); font-size: 17px; }
${C} .bs-liv { padding: 8px 14px; gap: 4px; }
${C} .bs-liv__name { display: none; }
/* the livery chip keeps its look, its box is a full 44 px target (a negative margin keeps the layout where it was) */
${C} .bs-chipw { height: var(--sw-tap); margin: calc((36px - var(--sw-tap)) / 2) 0; }
${C} .bs-chip { inset: calc((var(--sw-tap) - 36px) / 2) 0; }
${C} .bs-chipw.is-sel::after { bottom: calc(-9px + (var(--sw-tap) - 36px) / 2); }
${C} .bs-stats { padding: 8px 16px 10px; gap: 4px; }
${C} .bs-stat__head { height: 20px; }
${C} .bs-speed__big { font-size: 32px; }
${C} .bs-speed .bs-stat__head { height: 32px; }
${C} .bs-conf { min-width: 220px; min-height: var(--sw-tap); font-size: 24px; }
${C} .bs-bottom { justify-content: flex-end; height: auto; }

/* the craft strip scrolls sideways, like the course strip */
${C} .bs-car { left: 0; right: 0; width: auto; margin: 0; justify-content: flex-start; padding: 10px 10px 4px; overflow-x: auto; overflow-y: hidden;
  scrollbar-width: none; touch-action: pan-x; overscroll-behavior-x: contain; height: calc(var(--ch) + 14px); -webkit-overflow-scrolling: touch; }
${C} .bs-car::-webkit-scrollbar { display: none; }
${C} .bs-track { flex: 0 0 auto; }
${C} .bs-card { flex: 0 0 auto; }

${L} .bs-col { top: 74px; width: 320px; }
${L} .bs-car { bottom: 70px; }
${L} .bs-bottom { bottom: 12px; }

${P} .bs-col { width: auto; left: 0; right: 0; }
${P} .bs-col--l { top: 78px; }
${P} .bs-head__title { font-size: 20px; }
${P} .bs-col--r { top: auto; bottom: 184px; }
${P} .bs-car { bottom: 76px; }
${P} .bs-bottom { bottom: 12px; }
${P} .bs-conf { width: 100%; }
`;
