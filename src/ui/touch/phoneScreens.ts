/**
 * Phone layouts of the pause, results, settings, photo, drop-in and online screens (see phoneCss.ts for the rules that
 * every compact screen shares). Reference px of the compact stage: >= 960x540 landscape, >= 540x900 portrait.
 * Nothing here is verified on a real phone: it was checked in an emulated browser (dev/phone-shots.mjs).
 */
import { C, L, P } from './phoneSel';

export const PHONE_SCREENS_CSS = /* css */ `
/* ───────────── pause ───────────── */
${C} .sw-pause__ghost { display: none; }
${C} .sw-pause__menu, ${C} .sw-pause__card { min-height: 0; }
${C} .sw-pause__stack { gap: 7px; padding: 14px 18px 16px; }
${C} .sw-pause__head { margin-bottom: 4px; }
${C} .sw-pause__kicker { font-size: 12px; }
${C} .sw-pause__title { font-size: 44px; }
${C} .sw-pause__rule { margin-top: 8px; }
${C} .sw-pause__stack .sw-btn, ${C} .sw-pause__stack .sw-btn.sw-btn--lg { padding-left: 16px; font-size: 20px; min-height: var(--sw-tap); }
${C} .sw-pause__go { display: none; }
${C} .sw-pause__thow { font-size: 15px; }
${C} .sw-pause__trow { grid-template-columns: 96px 1fr; }
${C} .sw-pause__card .sw-panel__pad { padding: 12px 18px 8px; }
${C} .tr-pause { overflow-y: auto; touch-action: pan-y; overscroll-behavior: contain; min-height: 0; }

${L} .sw-pause__menu { left: 24px; width: 320px; margin-top: -230px; }
${L} .sw-pause__card { right: 24px; width: 300px; margin-top: -214px; min-height: 428px; }
${L} .tr-pause { left: 354px; width: 268px; top: 10px; bottom: 10px; margin-top: 0; }

${P} .sw-pause__menu { left: 20px; right: 20px; width: auto; top: 60px; margin-top: 0; }
${P} .sw-pause__card { left: 20px; right: 20px; width: auto; top: 536px; margin-top: 0; height: 330px; }
${P} .tr-pause { left: 20px; right: 20px; width: auto; top: 536px; bottom: 20px; margin-top: 0; }
${P} .sw-pause:has(.tr-pause:not([hidden])) .sw-pause__card { display: none !important; }

/* ───────────── settings drawer ───────────── */
${L} .sw-drawer { width: 620px; }
${P} .sw-drawer { width: 100%; }
${C} .sw-set__head { padding: 12px 74px 8px 30px; }
${C} .sw-set__head::after { left: 30px; }
${C} .sw-set__title { font-size: 34px; }
${C} .sw-set__gear svg { width: 26px; height: 26px; }
${C} .sw-set__close { top: 8px; right: 14px; }
${C} .sw-set__tabs { padding: 8px 14px 6px 18px; }
${C} .sw-set__tab { height: var(--sw-tap); font-size: 15px; letter-spacing: .03em; }
${C} .sw-set__page { touch-action: pan-y; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 4px 16px 24px 20px; gap: 8px; }
${C} .sw-set__page[data-page="controls"] { overflow-y: auto; }
${C} .sw-set .sw-row { min-height: max(58px, var(--sw-tap)); }
${C} .sw-set .sw-row__name { font-size: 18px; }
${C} .sw-row__sub { font-size: 14px; }
${C} .sw-set .sw-slider { height: var(--sw-tap); }
${C} .sw-set .sw-seg__opt { height: var(--sw-tap); font-size: 16px; }
${C} .sw-set .sw-set__row--quality .sw-seg__opt { font-size: 14px; }
${C} .sw-set .sw-toggle { transform: scale(1.12); transform-origin: 100% 50%; }
${C} .sw-set__spec { min-height: 0; }
${C} .sw-set__group { margin-top: 10px; font-size: 14px; }
${C} .sw-set__reset { min-height: var(--sw-tap); }
${C} .sw-set__touchlist { display: flex; flex-direction: column; gap: 6px; }
${C} .sw-set__touchrow { display: grid; grid-template-columns: 110px 1fr; align-items: center; column-gap: 12px; }
${C} .sw-set__warn { color: var(--sw-amber); }

/* ───────────── results ───────────── */
${C} .rs { --rs-row: 25px !important; }
${C} .rs-hints { display: none; }
${C} .rs-left { top: 12px; width: 352px; gap: 6px; }
${C} .rs-head { max-width: 100%; gap: 6px 10px; }
${C} .rs-title { padding: 5px 26px 6px 14px; }
${C} .rs-kicker { font-size: 12px; letter-spacing: .12em; white-space: normal; }
${C} .rs-h1 { font-size: 30px; }
${C} .rs[data-mode="slalom"] .rs-h1, ${C} .rs[data-mode="gauntlet"] .rs-h1 { font-size: 26px; }
${C} .rs[data-kind="failed"] .rs-h1 { font-size: 24px; max-width: 330px; }
${C} .rs[data-champ="1"] .rs-h1 { font-size: 26px; }
${C} .rs-photo { padding: 4px 20px 4px 10px; }
${C} .rs-photo__t { font-size: 19px; }
${C} .rs-card { padding: 8px 14px 10px; }
${C} .rs-hero { min-height: 120px; }
${C} .rs-pos__num { font-size: 76px; padding: 4px 6px 2px 0; }
${C} .rs-pos__suf { font-size: 26px; padding: 8px 2px 2px 0; }
${C} .rs-pos.is-dnf .rs-pos__num { font-size: 60px; }
${C} .rs-stamp { --w: 96px !important; }
${C} .rs-stamp__label { font-size: 12px; padding: 2px 10px; }
${C} .rs-stamp__ring { width: 110px; height: 110px; margin: -55px 0 0 -55px; }
${C} .rs-of { font-size: 12px; }
${C} .rs-nomedal__t { font-size: 17px; }
${C} .rs-nomedal__s { font-size: 12px; }
${C} .rs-rule { margin: 6px 0 7px; }
${C} .rs-time { font-size: 34px; }
${C} .rs-time.is-long { font-size: 30px; }
${C} .rs-sub { font-size: 12px; }
${C} .rs-chip { height: 22px; font-size: 12px; }
${C} .rs-lap { padding: 5px 10px; }
${C} .rs-lap__time { font-size: 24px; }
${C} .rs-solo { min-height: 120px; gap: 12px; }
${C} .rs-solo__medal { font-size: 36px; }
${C} .rs-solo.is-empty { min-height: 90px; }
${C} .rs-cmp__v { font-size: 20px; }
${C} .rs-cmp { min-height: 28px; }
${C} .rs[data-champ="1"] .rs-stamp { --w: 66px !important; }
${C} .rs[data-champ="1"] .rs-stamp__ring { width: 78px; height: 78px; margin: -39px 0 0 -39px; }
${C} .rs[data-champ="1"] .rs-stamp__label { display: none; }
${C} .rs[data-champ="1"] .rs-pos__num { font-size: 60px; }
${C} .rs[data-champ="1"] .rs-pos__suf { font-size: 22px; }
${C} .rs[data-champ="1"] .rs-card { padding: 6px 12px 8px; }
${C} .rs-champ { padding: 6px 12px 8px; }
${C} .rs-champ__round h2 { font-size: 20px; }
${C} .rs-crow { height: 22px !important; }
${C} .rs-crow__name { font-size: 15px; }
${C} .rs-crow__pts { font-size: 14px; }
${C} .rs-right { top: 78px; right: var(--sw-safe); width: 540px; max-height: calc(100% - 78px - 84px); overflow-y: auto; overflow-x: hidden;
  touch-action: pan-y; overscroll-behavior: contain; scrollbar-width: none; }
${C} .rs-right::-webkit-scrollbar { display: none; }
${C} .rs-right:has(.rs-reward) { --rs-row: 16px; top: 76px; max-height: calc(100% - 76px - 76px); gap: 6px; }
${C} .rs-right:has(.rs-reward) .rs-c-pilot { font-size: 13px; }
${C} .rs-right:has(.rs-reward) .rs-c-lap, ${C} .rs-right:has(.rs-reward) .rs-c-time, ${C} .rs-right:has(.rs-reward) .rs-c-gap, ${C} .rs-right:has(.rs-reward) .rs-c-craft { font-size: 12px; }
${C} .rs-right:has(.rs-reward) .rs-c-pos b { font-size: 12px; }
${C} .rs-right:has(.rs-reward) .rs-ph { height: 22px; }
${C} .rs-right:has(.rs-reward) .rs-champrow svg { width: 34px; height: 34px; }
${C} .rs-right:has(.rs-reward) .rs-champrow__t { font-size: 22px; }
${C} .rs-right:has(.rs-reward) .rs-champrow__s { font-size: 12px; margin-top: 1px; }
${C} .rs-right:has(.rs-reward) .rs-reward { padding: 4px 12px 6px; }
${C} .rs-right:has(.rs-reward) .rs-unlock { margin-top: 4px; padding: 4px 10px 4px 8px; gap: 10px; }
${C} .rs-right:has(.rs-reward) .rs-unlock__art { width: 76px; height: 34px; }
${C} .rs-right:has(.rs-reward) .rs-unlock__t { font-size: 18px; }
${C} .rs-right:has(.rs-reward) .rs-unlock__s { margin-top: 2px; font-size: 12px; }
${C} .rs-table { padding: 6px 8px 8px; }
${C} .rs-ph { height: 26px; }
${C} .rs-ph h2 { font-size: 18px; }
${C} .rs-cols { height: 20px; font-size: 12px; grid-template-columns: 28px 6px 100px minmax(0,1fr) 76px 72px 70px; }
${C} .rs-row__in { grid-template-columns: 28px 6px 100px minmax(0,1fr) 76px 72px 70px; }
${C} .rs-c-pilot { font-size: 15px; }
${C} .rs-c-craft { font-size: 12px; }
${C} .rs-c-lap, ${C} .rs-c-time, ${C} .rs-c-gap { font-size: 13px; }
${C} .rs-c-pos b { font-size: 14px; }
${C} .rs-sum { padding: 8px 14px 10px; }
${C} .rs-sum__row { min-height: 44px; grid-template-columns: 120px 1fr; gap: 10px; padding: 4px; }
${C} .rs-sum__row--final { min-height: 54px; }
${C} .rs-sum__v { font-size: 24px; }
${C} .rs-sum__row--final .rs-sum__v { font-size: 32px; }
${C} .rs-sum__k { font-size: 13px; }
${C} .rs-reward { padding: 6px 12px 8px; }
${C} .rs-champrow__t { font-size: 28px; }
${C} .rs-unlock__art { width: 100px; height: 46px; }
${C} .rs-actions { right: var(--sw-safe); bottom: 14px; gap: 8px; flex-wrap: wrap; justify-content: flex-end; max-width: 620px; }
${C} .rs-act .sw-btn { font-size: 16px; padding: 0 14px; }
${C} .rs-act .sw-btn--primary { font-size: 18px; padding: 0 20px; }
${C} .rs-netstatus { bottom: 84px; right: var(--sw-safe); max-width: 540px; font-size: 13px; }

${P} .rs-left { left: var(--sw-safe); right: var(--sw-safe); top: 56px; width: auto; }
${P} .rs-right { top: 470px; left: var(--sw-safe); right: var(--sw-safe); width: auto; max-height: calc(100% - 470px - 84px); }
${P} .rs-right:has(.rs-reward) { --rs-row: 24px; top: 470px; max-height: calc(100% - 470px - 84px); }
${P} .rs-champ { display: none; }
${P} .rs-actions { left: var(--sw-safe); right: var(--sw-safe); max-width: none; }

/* ───────────── photo mode ───────────── */
${C} .sw-photo__corner { width: 28px; height: 28px; }
${C} .sw-photo__corner--tl { left: 14px; top: 10px; } ${C} .sw-photo__corner--tr { right: 14px; top: 10px; }
${C} .sw-photo__corner--bl { left: 14px; bottom: 10px; } ${C} .sw-photo__corner--br { right: 14px; bottom: 10px; }
${C} .sw-photo__id { left: 40px; top: 18px; }
${C} .sw-photo__title { font-size: 18px; }
${C} .sw-photo__hot { width: 64px; }
${C} .sw-photo__hints { left: 40px; bottom: 16px; padding: 6px 14px; }
${C} .sw-photo__hints .sw-hints { font-size: 15px; }
${C} .sw-photo__msg { font-size: 13px; bottom: 16px; white-space: normal; text-align: center; max-width: 60%; }
${C} .sw-photo__toast { top: 12px; font-size: 17px; }
${C} .sw-photo__head .sw-kb-only { display: none; }
${C} .sw-photo__stack { gap: 3px; padding: 10px 12px 12px; }
${C} .sw-photo__panel .sw-row { min-height: var(--sw-tap); }
${C} .sw-photo__panel .sw-row { min-width: 0; gap: 6px; padding: 2px 8px; }
${C} .sw-photo__panel .sw-row__name { font-size: 13px; letter-spacing: .03em; white-space: nowrap; }
${C} .sw-photo__panel .sw-slider { width: 78px; height: var(--sw-tap); }
${C} .sw-photo__btns { grid-template-columns: repeat(3, minmax(0, 1fr)); }
${C} .sw-photo__panel .sw-value { min-width: 44px; font-size: 13px; }
${C} .sw-photo__btns { margin-top: 4px; grid-column: 1 / -1; }
${C} .sw-photo__cap { margin-top: 4px; grid-column: 1 / -1; }
${C} .sw-photo__head { grid-column: 1 / -1; padding-bottom: 2px; }
${L} .sw-photo__side { right: 12px; }
${L} .sw-photo__panel { width: 500px; }
${L} .sw-photo__stack { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 3px 8px; }
${P} .sw-photo__side { left: 0; right: 0; top: auto; bottom: 12px; align-items: flex-end; justify-content: center; }
${P} .sw-photo__panel { width: calc(100% - 24px); }
${P} .sw-photo__stack { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 3px 8px; }
${P} .sw-photo__hints { display: none; }

/* ───────────── drop in (the trip course) ───────────── */
${C} .tr-drop__keys { display: none; }
${C} .tr-drop__head { left: 92px; top: 10px; }
${C} .tr-drop__title { font-size: 40px; }
${C} .tr-drop__sub { font-size: 15px; }
${C} .tr-drop__kicker { font-size: 12px; }
${C} .sw-backbtn { left: 14px; top: 10px; }
${L} .tr-drop__go { top: 120px; width: 340px; margin-left: -170px; }
${C} .sw-btn.tr-drop__btn { min-height: 84px; font-size: 44px; white-space: nowrap; letter-spacing: .08em; }
${L} .tr-drop__panel { left: 24px; top: auto; bottom: 14px; margin-left: 0; width: 440px; }
${L} .tr-drop__sound { right: 24px; top: 74px; bottom: 14px; width: 290px; }
${C} .tr-drop__sound .sw-panel__pad { max-height: 100%; overflow-y: auto; touch-action: pan-y; }
${P} .tr-drop__head { left: 20px; top: 70px; }
${P} .tr-drop__title { font-size: 34px; white-space: normal; }
${P} .tr-drop__go { top: 250px; width: 420px; margin-left: -210px; }
${P} .tr-drop__panel { left: 20px; right: 20px; width: auto; margin-left: 0; top: 440px; }
${P} .tr-drop__sound { left: 20px; right: 20px; width: auto; top: 664px; }

/* ───────────── loading ───────────── */
${P} .sw-load__plate { zoom: .66; }
`;
