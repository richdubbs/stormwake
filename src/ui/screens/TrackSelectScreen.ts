/**
 * Track + mode select showcase (spec 10.1 item 2).
 *
 *   top      ARCADE RACE | RING SLALOM | HAZARD GAUNTLET | CHAMPIONSHIP tabs (Q/E, LB/RB, click) + mode line
 *   sides    course dossier (left) and course telemetry (right): the centre stays clear for the live 3D flyover
 *   bottom   six procedurally painted track cards (190 px wide; the 232 px art is cropped at the sides). Playable
 *            tracks drive the live backdrop through `actions.hoverTrack`; the others are painted previews behind a
 *            lock overlay (CLOSED FOR NOW for a shipped course that is switched off, else PHASE II EXPANSION). A
 *            course with a DROP IN screen says so on its launch button
 *   extras   the HIGH QUALITY / HIGH PERFORMANCE switch under the mode line, and ONLINE (top left, only when the
 *            app offers multiplayer)
 *
 * The screen never switches screens itself: confirm on a playable card calls `actions.confirmTrack(id, mode)`.
 * Locked cards stay focusable (so their info can be read), answer confirm with the lock sound + shake, and never
 * announce themselves to the backdrop.
 */
import type { GameMode, Medal, PlayableTrackId, TrackId, UINav } from '../../core/types';
import { isClosedForNow, TRACKS, type TrackCatalogEntry } from '../../tracks/trackCatalog';
import { createMedalArt } from '../art/medals';
import {
  HoverMemory, MODE_TABS, cardPose, championshipRoundRange, courseStats, firstClause, fitRatio, fmtBest, fmtLaps,
  fmtLengthKm, fmtPoints, initialCardIndex, lapsForMode, launchLabel, medalLabel, neighbourShift, parText, splitName, stepIndex,
  tabIndexOf, wrapIndex,
} from '../art/trackCardInfo';
import { ActivationGate } from '../art/titleLogic';
import { TrackCardArt } from '../art/trackCards';
import { button, hintBar, icon, ICON_LOCK, ICON_STAR } from '../kit/controls';
import { createPerfSwitch } from '../kit/perfSwitch';
import { Disposer, TextCell, el, retrigger, svg } from '../kit/dom';
import { navigable } from '../kit/nav';
import type { TrackSelectScreen, UIContext } from '../types';

const CSS = /* css */ `
.ts-root { --ts-edge: rgba(130,225,255,.5); }
.ts-wrap { position: absolute; left: 50%; top: 0; bottom: 0; width: 1216px; margin-left: -608px; pointer-events: none; }

/* ── top: mode tabs and the mode line ─────────────────────────────── */
.ts-top { position: absolute; left: 0; right: 0; top: 22px; padding-left: 44px; display: flex; flex-direction: column; align-items: center; gap: 9px; }
.ts-tabs { display: flex; align-items: center; gap: 8px; animation: sw-in-down .45s var(--sw-ease-out) both; }
.ts-bump { display: inline-flex; align-items: center; pointer-events: auto; cursor: pointer; padding: 6px 4px;
  transition: transform .16s var(--sw-ease-spring); filter: drop-shadow(0 2px 4px rgba(0,0,0,.6)); }
.ts-bump .sw-key { margin: 0; height: 28px; min-width: 32px; font-size: 14px; }
.ts-bump:hover { transform: scale(1.14); }
.ts-tab { position: relative; pointer-events: auto; cursor: pointer; height: 46px; transition: transform .18s var(--sw-ease-spring), filter .18s; }
.ts-tab__face { position: relative; isolation: isolate; height: 100%; padding: 0 22px; display: flex; align-items: center; white-space: nowrap;
  font-size: 20px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim);
  background: linear-gradient(135deg, rgba(130,225,255,.55), rgba(255,255,255,.14) 40%, rgba(130,225,255,.4));
  clip-path: polygon(13px 0, 100% 0, calc(100% - 13px) 100%, 0 100%); transition: color .15s; }
.ts-tab__face::before { content: ""; position: absolute; inset: 1.5px; z-index: -1;
  background: linear-gradient(180deg, rgba(14,26,40,.9), rgba(5,10,17,.86));
  clip-path: polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%); }
.ts-tab:hover, .ts-tab.is-focus { transform: translateY(-1px) scale(1.05); filter: drop-shadow(0 0 9px var(--sw-cyan-glow)); }
.ts-tab:hover .ts-tab__face, .ts-tab.is-focus .ts-tab__face { color: #fff; }
.ts-tab.is-focus .ts-tab__face { background: linear-gradient(135deg, #fff, #bff6ff 50%, #fff); }
.ts-tab.is-active .ts-tab__face { color: #031820; }
.ts-tab.is-active .ts-tab__face::before { background: linear-gradient(180deg, #7df4ff, #16b8d8); }
.ts-tab.is-active.is-focus .ts-tab__face::before { background: linear-gradient(180deg, #c5fcff, #3fd9f2); }
.ts-blurb { position: relative; padding: 5px 34px; font-size: 17px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-ink); font-weight: 600;
  text-shadow: 0 1px 0 rgba(0,0,0,.6), 0 0 10px rgba(0,0,0,.8); white-space: nowrap; animation: sw-fade .5s .15s ease-out both;
  background: linear-gradient(90deg, transparent, rgba(4,10,18,.72) 18%, rgba(4,10,18,.72) 82%, transparent); }

.ts-back.sw-btn { position: absolute; left: 0; top: 29px; min-height: 40px; padding: 0 12px; gap: 8px; animation: sw-fade .5s .1s ease-out both; }
.ts-back .sw-key { margin: 0; }
.ts-back svg { flex: none; }
.ts-online.sw-btn { position: absolute; left: 0; top: 77px; min-height: 34px; padding: 0 14px; gap: 9px; white-space: nowrap; animation: sw-fade .5s .15s ease-out both; }
.ts-online i { width: 9px; height: 9px; border-radius: 50%; background: var(--sw-amber); box-shadow: 0 0 8px var(--sw-amber); }

/* between the two side panels (456px apart), directly under the mode line */
.ts-root .sw-perf { position: absolute; left: 50%; top: 112px; transform: translateX(-50%); gap: 6px; padding-left: 9px; }
.ts-root .sw-perf__opt { padding: 0 10px; }

/* ── side panels ──────────────────────────────────────────────────── */
.ts-panel { position: absolute; bottom: 280px; width: 380px; height: 324px; }
.ts-panel--l { left: 0; animation: sw-in-left .5s .05s var(--sw-ease-out) both; }
.ts-panel--r { right: 0; animation: sw-in-right .5s .1s var(--sw-ease-out) both; }
.ts-pad { position: absolute; inset: 0; padding: 15px 22px 16px 24px; display: flex; flex-direction: column; }
.ts-pad > * { flex: none; }
.ts-swap { animation: ts-swap .3s var(--sw-ease-out) both; }
@keyframes ts-swap { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }

.ts-kick { display: flex; align-items: center; gap: 10px; height: 30px; overflow: hidden; }
.ts-kick .sw-badge { flex: none; }
.ts-tier { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 13px; letter-spacing: .06em; text-transform: uppercase; color: var(--sw-dim); line-height: 1.15; }
.ts-name { margin: 5px 0 0; font-size: calc(40px * var(--fit, 1)); line-height: 1.02; font-weight: 800; letter-spacing: .03em; text-transform: uppercase;
  white-space: nowrap; color: #fff; text-shadow: 0 2px 0 rgba(0,0,0,.45), 0 0 18px rgba(25,227,255,.28); }
.ts-sub { margin: 3px 0 0; min-height: 38px; max-height: 38px; overflow: hidden; font-size: 15px; line-height: 19px; text-wrap: balance; }
.ts-stats { display: flex; flex-direction: column; gap: 8px; margin-top: 9px; }
.ts-srow { display: grid; gap: 8px; }
.ts-srow--a { grid-template-columns: 1.1fr .85fr 1.25fr; }
.ts-srow--b { grid-template-columns: 1.5fr 1.2fr; }
.ts-tile { position: relative; padding: 5px 10px 5px 12px; min-height: 48px; min-width: 0;
  background: linear-gradient(90deg, rgba(25,227,255,.16), rgba(120,170,200,.07));
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.ts-tile::before { content: ""; position: absolute; left: 0; top: 8px; bottom: 8px; width: 2px; background: var(--sw-cyan); opacity: .7; }
.ts-tile__k { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; white-space: nowrap;
  font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); }
.ts-tile__k b { font-weight: 700; color: var(--sw-amber); letter-spacing: .04em; }
.ts-tile__v { display: flex; align-items: center; gap: 8px; min-height: 28px; font-size: 23px; line-height: 28px; color: #fff; white-space: nowrap; }
.ts-tile__v small { font-size: 13px; letter-spacing: .1em; color: var(--sw-dim); font-weight: 700; }
.ts-tile__v.is-none { color: var(--sw-dim); }
.ts-stars { display: inline-flex; gap: 3px; }
.ts-star { color: var(--sw-amber); display: inline-flex; filter: drop-shadow(0 0 4px rgba(255,178,26,.5)); }
.ts-star.is-off { color: rgba(147,180,203,.3); filter: none; }
.ts-medal { display: inline-flex; align-items: center; gap: 8px; font-size: 15px; letter-spacing: .12em; font-weight: 800; text-transform: uppercase; }
.ts-medal--none { color: var(--sw-dim); font-weight: 700; }
.ts-medal--gold { color: var(--sw-gold); } .ts-medal--silver { color: var(--sw-silver); } .ts-medal--bronze { color: var(--sw-bronze); }
.ts-medal--lock { color: var(--sw-amber); }
.ts-cta { margin-top: auto; display: flex; }
.ts-cta .sw-btn { width: 100%; }
.ts-cta .sw-btn--lg { font-size: 27px; min-height: 54px; padding: 0 24px; white-space: nowrap; }
.ts-cta .sw-key { margin-right: 10px; }
.ts-lockbtn.sw-btn { flex-direction: row; gap: 14px; color: #ffe0a0; --edge: var(--sw-amber); min-height: 54px; padding: 0 18px; }
.ts-lockbtn.sw-btn[data-locked] { color: #ffe0a0; --edge: var(--sw-amber); }
.ts-lockbtn.sw-btn::before { background: repeating-linear-gradient(-45deg, #3a2808 0 10px, #0a0f16 10px 20px); }
.ts-lockbtn.sw-btn.is-focus::before { background: repeating-linear-gradient(-45deg, #5a3d0a 0 10px, #140e04 10px 20px); }
.ts-lockbtn__t { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.05; text-shadow: 0 1px 0 rgba(0,0,0,.8); }
.ts-lockbtn__t b { color: #ffe0a0; font-size: 20px; letter-spacing: .08em; font-weight: 800; }
.ts-lockbtn__t i { font-style: italic; font-size: 14px; letter-spacing: .3em; color: #fff; font-weight: 700; }

.ts-row { margin-top: 8px; min-width: 0; }
.ts-row:first-child { margin-top: 0; }
.ts-row__k { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 13px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; color: var(--sw-cyan); }
.ts-row__k .ts-kt { font-family: var(--sw-mono); font-style: normal; letter-spacing: 0; color: var(--sw-dim); font-size: 13px; }
.ts-row__v { margin-top: 1px; font-style: normal; font-weight: 500; font-size: 16px; line-height: 20px; color: #dcecf8; letter-spacing: .01em; font-stretch: normal; font-variation-settings: normal; }
.ts-optics { margin-top: 5px; height: 7px; clip-path: polygon(3px 0, 100% 0, calc(100% - 3px) 100%, 0 100%);
  background: linear-gradient(90deg, var(--w1, #00d4c8), var(--w2, #2bffdc) 30%, var(--w3, #032a5c)); }
/* Two columns, ellipsis: four highlights are at most two rows whatever the font, so the panel never outgrows its slot. */
.ts-chips { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px; margin-top: 3px; }
.ts-chip { padding: 2px 8px 3px; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; color: #d6f6ff; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
  background: rgba(25,227,255,.14); box-shadow: inset 0 0 0 1px rgba(25,227,255,.4);
  clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%); }

/* ── carousel ─────────────────────────────────────────────────────── */
.ts-carousel { position: absolute; left: 0; right: 0; bottom: 58px; height: 172px; display: flex; gap: 14px; }
.ts-card { position: relative; flex: 0 0 190px; width: 190px; height: 172px; pointer-events: auto; cursor: pointer; z-index: var(--z, 2);
  --e1: rgba(130,225,255,.55); --e2: rgba(130,225,255,.16); --glow: rgba(25,227,255,.6); --br: #e9fdff; }
.ts-card[data-locked] { --e1: rgba(255,178,26,.6); --e2: rgba(255,178,26,.2); --glow: rgba(255,178,26,.55); --br: #ffe3a1; }
.ts-card.is-sel { --e1: #ffffff; --e2: var(--sw-cyan); }
.ts-card[data-locked].is-sel { --e1: #ffeab8; --e2: var(--sw-amber); }
.ts-card__enter { position: absolute; inset: 0; animation: sw-in-up .5s calc(var(--i, 0) * 60ms + 120ms) var(--sw-ease-out) both; }
.ts-card__pose { position: absolute; inset: 0; transform-origin: 50% 100%; transform: translate(calc(var(--nx, 0) * 1px), calc(var(--lift, 0) * -1px)) scale(var(--sc, 1));
  transition: transform .55s var(--sw-ease-spring); will-change: transform; }
.ts-card:first-child .ts-card__pose { transform-origin: 0 100%; }
.ts-card:last-child .ts-card__pose { transform-origin: 100% 100%; }
.ts-card:first-child .ts-br--tl, .ts-card:first-child .ts-br--bl { left: 0; }
.ts-card:last-child .ts-br--tr, .ts-card:last-child .ts-br--br { right: 0; }
.ts-card__glow { position: absolute; inset: 2px; box-shadow: 0 0 26px 6px var(--glow), 0 14px 30px 2px rgba(0,0,0,.55); opacity: 0; transition: opacity .3s; pointer-events: none; }
.ts-card.is-sel .ts-card__glow { opacity: .42; }
.ts-card.is-sel.is-focus .ts-card__glow { opacity: 1; }
.ts-card__edge { position: absolute; inset: 0; background: linear-gradient(135deg, var(--e1), var(--e2) 55%, var(--e1));
  clip-path: polygon(15px 0, 100% 0, 100% calc(100% - 15px), calc(100% - 15px) 100%, 0 100%, 0 15px); }
.ts-card__frame { position: absolute; inset: 2px; overflow: hidden; background: #050b14;
  clip-path: polygon(13.5px 0, 100% 0, 100% calc(100% - 13.5px), calc(100% - 13.5px) 100%, 0 100%, 0 13.5px); }
.ts-card__art { position: absolute; inset: 0; }
.ts-card__art canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: cover; }
.ts-card.is-sel .ts-card__art { animation: ts-drift 14s ease-in-out infinite alternate; }
@keyframes ts-drift { from { transform: scale(1.015) translateX(-1%); } to { transform: scale(1.075) translateX(1%); } }
.ts-card__shade { position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(to bottom, rgba(2,8,16,.82) 0, rgba(2,8,16,.55) 12%, rgba(2,8,16,0) 32%, rgba(2,8,16,0) 44%, rgba(2,8,16,.62) 68%, rgba(2,8,16,.92) 100%); }
.ts-card__dim { position: absolute; inset: 0; background: #030a14; opacity: var(--dim, 0); transition: opacity .4s; pointer-events: none; }
.ts-card__top { position: absolute; left: 12px; right: 12px; top: 8px; display: flex; justify-content: space-between; align-items: center; pointer-events: none; }
.ts-card__no { padding: 1px 7px 1px 6px; margin-left: -6px; background: rgba(3,9,16,.7); clip-path: polygon(0 0, 100% 0, calc(100% - 5px) 100%, 0 100%);
  font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 13px; letter-spacing: .14em; color: var(--acc, #fff);
  text-shadow: 0 1px 3px rgba(0,0,0,.9), 0 0 8px rgba(0,0,0,.7); font-variation-settings: normal; }
.ts-card__tr { display: inline-flex; align-items: center; gap: 7px; }
.ts-card__tr > svg { color: var(--sw-amber); filter: drop-shadow(0 1px 2px rgba(0,0,0,.9)); }
.ts-card__stars { display: inline-flex; gap: 2px; color: var(--sw-amber); filter: drop-shadow(0 1px 2px rgba(0,0,0,.8)); }
.ts-card__stars .is-off { color: rgba(220,235,245,.32); }
.ts-card__meta { position: absolute; left: 13px; right: 47px; bottom: 9px; line-height: 1; pointer-events: none; }
/* --nfit shrinks a long name to its card (measured once, see fitCards) */
.ts-card__n1 { font-size: calc(24px * var(--nfit, 1)); font-weight: 800; letter-spacing: .03em; text-transform: uppercase; color: #fff; white-space: nowrap;
  text-shadow: 0 2px 8px rgba(0,0,0,.95), 0 0 3px rgba(0,0,0,.7); }
.ts-card__n2 { margin-top: 4px; font-size: calc(14px * var(--nfit, 1)); font-weight: 700; letter-spacing: .22em; text-transform: uppercase; color: var(--acc, #fff); white-space: nowrap;
  text-shadow: 0 1px 4px rgba(0,0,0,.95); }
.ts-card__badge { position: absolute; right: 11px; bottom: 9px; width: 34px; height: 34px; display: grid; place-items: center; pointer-events: none;
  filter: drop-shadow(0 2px 5px rgba(0,0,0,.7)); }
.ts-card__badge .ts-slot { color: rgba(220,235,245,.75); }
.ts-card__lock { position: absolute; left: -22%; width: 144%; top: 37px; height: 42px; transform: rotate(-8deg); pointer-events: none;
  display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.05;
  background: linear-gradient(180deg, rgba(8,12,20,.4), rgba(8,12,20,.56)); }
.ts-card__lock::before, .ts-card__lock::after { content: ""; position: absolute; left: 0; right: 0; height: 6px;
  background: repeating-linear-gradient(-45deg, #ffb21a 0 8px, #17120a 8px 16px); opacity: .92; }
.ts-card__lock::before { top: 0; } .ts-card__lock::after { bottom: 0; }
.ts-card__lock b { font-size: 14px; font-weight: 800; letter-spacing: .07em; white-space: nowrap; color: #ffc548; text-shadow: 0 1px 0 rgba(0,0,0,.9), 0 0 8px rgba(0,0,0,.8); }
.ts-card__lock i { font-size: 13px; font-weight: 700; letter-spacing: .24em; white-space: nowrap; color: #fff; text-shadow: 0 1px 0 rgba(0,0,0,.9); margin-top: 1px; }
/* biome and first hazard share three lines, so either may wrap on the narrow card */
.ts-card__facts { position: absolute; left: 9px; right: 9px; top: 94px; padding: 0 5px 0 7px; pointer-events: none; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
  font-size: 13px; line-height: 14px; font-weight: 600; letter-spacing: 0; text-shadow: 0 1px 2px rgba(0,0,0,.95);
  border-left: 2px solid var(--sw-amber); background: linear-gradient(90deg, rgba(5,9,15,.7), rgba(5,9,15,.42)); }
.ts-card__f1 { color: #eaf6ff; } .ts-card__f2 { color: #ffd28a; }
.ts-card[data-locked] .ts-card__meta { right: 10px; display: flex; align-items: baseline; gap: 6px; white-space: nowrap; }
.ts-card[data-locked] .ts-card__n1 { font-size: calc(20px * var(--nfit, 1)); }
.ts-card[data-locked] .ts-card__n2 { margin-top: 0; font-size: calc(13px * var(--nfit, 1)); letter-spacing: .1em; }
.ts-br { position: absolute; width: 22px; height: 22px; border: 0 solid var(--br); opacity: 0; transform: scale(1.3);
  transition: opacity .25s, transform .45s var(--sw-ease-spring); pointer-events: none; filter: drop-shadow(0 0 5px var(--glow)); }
.ts-br--tl { left: -7px; top: -7px; border-top-width: 3px; border-left-width: 3px; }
.ts-br--tr { right: -7px; top: -7px; border-top-width: 3px; border-right-width: 3px; }
.ts-br--bl { left: -7px; bottom: -7px; border-bottom-width: 3px; border-left-width: 3px; }
.ts-br--br { right: -7px; bottom: -7px; border-bottom-width: 3px; border-right-width: 3px; }
.ts-card.is-sel .ts-br { opacity: .5; transform: none; }
.ts-card.is-sel.is-focus .ts-br { opacity: 1; animation: ts-br-pulse 1.3s ease-in-out infinite; }
@keyframes ts-br-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.14); } }
.ts-bump-l { animation: ts-bump-l .26s ease-out; } .ts-bump-r { animation: ts-bump-r .26s ease-out; }
@keyframes ts-bump-l { 0%, 100% { transform: none; } 35% { transform: translateX(-6px); } }
@keyframes ts-bump-r { 0%, 100% { transform: none; } 35% { transform: translateX(6px); } }

.ts-hints { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); padding: 6px 30px; white-space: nowrap; animation: sw-fade .5s .25s ease-out both;
  background: linear-gradient(90deg, transparent, rgba(4,10,18,.8) 14%, rgba(4,10,18,.8) 86%, transparent); text-shadow: 0 1px 2px rgba(0,0,0,.9); }
`;

interface CardRef {
  track: TrackCatalogEntry;
  index: number;
  root: HTMLElement;
  /** Medal badge (playable cards only; locked cards carry a padlock in the top row instead). */
  badge: HTMLElement | null;
  art: TrackCardArt;
  /** Next animation time (seconds) for the throttled fx tick. */
  nextAt: number;
}

const ALL_IDS: readonly TrackId[] = TRACKS.map((t) => t.id);

/** The words of a locked course: the tape across its card, the plate in the dossier and the medal cell. */
export function lockWords(t: Pick<TrackCatalogEntry, 'playable' | 'released'>): {
  title: string; detail: string; plate: string; medal: string; suffix: string;
} {
  return isClosedForNow(t)
    ? { title: 'CLOSED FOR NOW', detail: 'BACK LATER', plate: 'Closed for now', medal: 'CLOSED', suffix: ', closed for now' }
    : { title: 'PHASE II EXPANSION', detail: 'COMING SOON', plate: 'Locked: Phase II expansion, coming soon', medal: 'LOCKED', suffix: ', locked' };
}
/** Chevron-left on the 24px icon grid (Back button). */
const ICON_BACK = 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z';

function starRow(count: number, size: number, cls = ''): { root: HTMLElement; set(n: number): void } {
  const stars: HTMLElement[] = [];
  for (let i = 0; i < 4; i++) stars.push(el('span', { class: `ts-star ${cls}`.trim() }, icon(ICON_STAR, size)));
  const root = el('span', { class: 'ts-stars', role: 'img' }, ...stars);
  const set = (n: number): void => {
    stars.forEach((s, i) => s.classList.toggle('is-off', i >= n));
    root.setAttribute('aria-label', `Difficulty ${n} of 4`);
  };
  set(count);
  return { root, set };
}

function emptySlot(size: number): SVGSVGElement {
  return svg('svg', { viewBox: '0 0 40 40', width: size, height: size, class: 'ts-slot', 'aria-hidden': 'true' },
    svg('circle', { cx: 20, cy: 20, r: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-dasharray': '3.2 4.2' }),
    svg('path', { d: 'M14 20h12', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round' }));
}

function medalIcon(medal: Medal | null, size: number): SVGSVGElement {
  return medal ? createMedalArt(medal, { size, discOnly: true }) : emptySlot(size);
}

export function createTrackSelectScreen(ctx: UIContext): TrackSelectScreen {
  ctx.addStyle('track-select', CSS);
  const dispose = new Disposer();
  const root = el('div', { class: 'sw-screen ts-root' });
  const wrap = el('div', { class: 'ts-wrap' });
  root.appendChild(wrap);

  const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = motionQuery?.matches ?? false;
  const hover = new HoverMemory();
  const gate = new ActivationGate(400); // one physical activation reaches the game once
  let visible = false;
  let modeIdx = 0;
  let sel = 0;
  let paintTimer = 0;
  const paintTimers: number[] = [];
  let stopFrame: (() => void) | null = null;
  const fitCache = new Map<TrackId, number>();

  // ── tabs ─────────────────────────────────────────────────────────────────────
  const backBtn = button(
    el('span', { style: 'display:contents' },
      icon(ICON_BACK, 18),
      el('span', { class: 'sw-key sw-kb-only' }, 'ESC'),
      el('span', { class: 'sw-key sw-pad-only' }, 'B')),
    { variant: 'ghost', size: 'sm', sound: 'back', label: 'Back', onClick: () => { ctx.actions.back(); } },
    ctx.sound,
  );
  backBtn.classList.add('ts-back');
  wrap.appendChild(backBtn);

  // ONLINE exists only when the app offers multiplayer.
  const online = ctx.multiplayer
    ? button(el('span', { style: 'display:contents' }, el('i', {}), 'Online race'),
      { variant: 'amber', size: 'sm', label: 'Online race: quick race, join or host', onClick: () => { ctx.multiplayer?.openMultiplayer(); } },
      ctx.sound)
    : null;
  if (online) {
    online.classList.add('ts-online');
    wrap.appendChild(online);
  }

  const tabEls: HTMLElement[] = [];
  const tabs = el('div', { class: 'ts-tabs', role: 'tablist' });
  const bump = (dir: -1 | 1): HTMLElement => {
    const b = el('span', { class: 'ts-bump', aria: { label: dir < 0 ? 'Previous mode' : 'Next mode' } },
      el('span', { class: 'sw-key sw-kb-only' }, dir < 0 ? 'Q' : 'E'),
      el('span', { class: 'sw-key sw-pad-only' }, dir < 0 ? 'LB' : 'RB'));
    b.addEventListener('click', () => { stepMode(dir, true); });
    return b;
  };
  tabs.appendChild(bump(-1));
  MODE_TABS.forEach((m, i) => {
    const tab = el('div', { class: 'ts-tab', role: 'tab', aria: { selected: false } }, el('div', { class: 'ts-tab__face' }, m.label));
    navigable(tab, {
      confirm: () => { activateMode(i, true); },
      left: () => (i === 0 ? focusNode(backBtn) : moveTab(i, -1)),
      right: () => (i === MODE_TABS.length - 1 ? false : moveTab(i, 1)), // last tab: let spatial nav reach the gear
      up: () => false,
      down: () => focusPerf(),
    });
    tab.addEventListener('click', () => { activateMode(i, true); });
    tabEls.push(tab);
    tabs.appendChild(tab);
  });
  tabs.appendChild(bump(1));
  const blurb = el('div', { class: 'ts-blurb' });
  wrap.appendChild(el('div', { class: 'ts-top' }, tabs, blurb));

  // ── dossier (left) ───────────────────────────────────────────────────────────
  const kickBadge = el('span', { class: 'sw-badge' });
  const tierEl = el('span', { class: 'ts-tier' });
  const nameEl = el('h2', { class: 'ts-name' });
  const subEl = el('p', { class: 'ts-sub sw-body' });
  const lengthV = el('span', {});
  const lengthUnit = el('small', {}, 'KM');
  const lapsV = el('span', {});
  const stars = starRow(1, 17);
  const bestV = el('div', { class: 'ts-tile__v sw-num' });
  const parEl = el('b', {});
  const medalHost = el('div', { class: 'ts-tile__v' });

  const tile = (label: string | Node, value: Node, extra?: Node): HTMLElement =>
    el('div', { class: 'ts-tile' }, el('div', { class: 'ts-tile__k' }, typeof label === 'string' ? el('span', {}, label) : label, extra), value);
  const lapsLabel = el('span', {}, 'LAPS');
  const bestLabel = el('span', {}, 'BEST TIME');
  const lengthTile = tile('LENGTH', el('div', { class: 'ts-tile__v sw-num' }, lengthV, lengthUnit));
  const lapsTile = tile(lapsLabel, el('div', { class: 'ts-tile__v sw-num' }, lapsV));
  const starsTile = tile('DIFFICULTY', el('div', { class: 'ts-tile__v' }, stars.root));
  const bestTile = tile(bestLabel, bestV, parEl);
  const medalTile = tile('MEDAL', medalHost);
  const stats = el('div', { class: 'ts-stats' },
    el('div', { class: 'ts-srow ts-srow--a' }, lengthTile, lapsTile, starsTile),
    el('div', { class: 'ts-srow ts-srow--b' }, bestTile, medalTile));

  const launchText = new TextCell('LAUNCH');
  const launchBtn = button(
    el('span', { style: 'display:contents' },
      el('span', { class: 'sw-key sw-kb-only' }, 'ENTER'), el('span', { class: 'sw-key sw-pad-only' }, 'A'), launchText.node),
    { variant: 'primary', size: 'lg', label: 'Launch course', onClick: () => { launch(false); } },
    ctx.sound,
  );
  const lockTitle = el('b', {}, 'PHASE II EXPANSION');
  const lockDetail = el('i', {}, 'COMING SOON');
  const lockedBtn = button(
    el('span', { class: 'ts-lockbtn__wrap', style: 'display:contents' },
      icon(ICON_LOCK, 26),
      el('span', { class: 'ts-lockbtn__t' }, lockTitle, lockDetail)),
    { variant: 'amber', size: 'lg', locked: true, label: 'Locked: Phase II expansion, coming soon', onClick: () => { /* never fires: locked */ } },
    ctx.sound,
  );
  lockedBtn.classList.add('ts-lockbtn');
  const cta = el('div', { class: 'ts-cta' }, launchBtn, lockedBtn);

  const dossierPad = el('div', { class: 'ts-pad' },
    el('div', { class: 'ts-kick' }, kickBadge, tierEl), nameEl, subEl, stats, cta);
  const dossier = el('div', { class: 'sw-panel ts-panel ts-panel--l' }, dossierPad);

  // ── telemetry (right) ────────────────────────────────────────────────────────
  const weatherV = el('div', { class: 'ts-row__v' });
  const biomeV = el('div', { class: 'ts-row__v' });
  const opticsV = el('div', { class: 'ts-row__v' });
  const ktEl = el('span', { class: 'ts-kt' });
  const opticsBar = el('div', { class: 'ts-optics' });
  const hazardV = el('div', { class: 'ts-row__v' });
  const chips = el('div', { class: 'ts-chips' });
  const row = (k: string, v: Node): HTMLElement => el('div', { class: 'ts-row' }, el('div', { class: 'ts-row__k' }, el('span', {}, k)), v);
  const opticsRow = el('div', { class: 'ts-row' }, el('div', { class: 'ts-row__k' }, el('span', {}, 'WATER OPTICS'), ktEl), opticsV, opticsBar);
  const telePad = el('div', { class: 'ts-pad' },
    row('WEATHER', weatherV), row('BIOME', biomeV), opticsRow, row('SIGNATURE HAZARDS', hazardV), row('HIGHLIGHTS', chips));
  const tele = el('div', { class: 'sw-panel ts-panel ts-panel--r' }, telePad);

  wrap.append(dossier, tele);

  // ── carousel ─────────────────────────────────────────────────────────────────
  const carousel = el('div', { class: 'ts-carousel', role: 'listbox', aria: { label: 'Courses' } });
  const cards: CardRef[] = TRACKS.map((track, index) => {
    const art = new TrackCardArt(track.id);
    const artHost = el('div', { class: 'ts-card__art' });
    if (art.sky) artHost.appendChild(art.sky);
    artHost.append(art.art, art.fx);
    const [n1, n2] = splitName(track.name);
    const badge = track.playable ? el('div', { class: 'ts-card__badge' }) : null;
    const topStars = el('span', { class: 'ts-card__stars', role: 'img', aria: { label: `Difficulty ${track.stars} of 4` } });
    for (let i = 0; i < 4; i++) topStars.appendChild(el('span', { class: i < track.stars ? '' : 'is-off', style: 'display:inline-flex' }, icon(ICON_STAR, 12)));
    const frame = el('div', { class: 'ts-card__frame' },
      artHost,
      el('div', { class: 'ts-card__shade' }),
      el('div', { class: 'ts-card__dim' }),
      el('div', { class: 'ts-card__top' },
        el('span', { class: 'ts-card__no' }, `TRACK ${String(track.index).padStart(2, '0')}`),
        el('span', { class: 'ts-card__tr' }, track.playable ? null : icon(ICON_LOCK, 15), topStars)),
      track.playable ? null : el('div', { class: 'ts-card__lock' }, el('b', {}, lockWords(track).title), el('i', {}, lockWords(track).detail)),
      track.playable ? null : el('div', { class: 'ts-card__facts' },
        el('span', { class: 'ts-card__f1' }, track.biome), el('br'), el('span', { class: 'ts-card__f2' }, firstClause(track.hazards))),
      el('div', { class: 'ts-card__meta' }, el('div', { class: 'ts-card__n1' }, n1), el('div', { class: 'ts-card__n2' }, n2)),
      badge,
    );
    const pose = el('div', { class: 'ts-card__pose' },
      el('div', { class: 'ts-card__glow' }),
      el('div', { class: 'ts-card__edge' }),
      frame,
      el('i', { class: 'ts-br ts-br--tl' }), el('i', { class: 'ts-br ts-br--tr' }),
      el('i', { class: 'ts-br ts-br--bl' }), el('i', { class: 'ts-br ts-br--br' }),
    );
    const rootEl = el('div', {
      class: 'ts-card', role: 'option', aria: { selected: false, label: `${track.name}${track.playable ? '' : lockWords(track).suffix}` },
      style: `--i:${index};--acc:${track.card.accent}`,
    }, el('div', { class: 'ts-card__enter' }, pose));
    if (!track.playable) rootEl.setAttribute('data-locked', '');
    rootEl.setAttribute('data-track', track.id);
    const ref: CardRef = { track, index, root: rootEl, badge, art, nextAt: 0 };

    let pdSel = false;
    let pdType = 'mouse';
    rootEl.addEventListener('pointerdown', (e) => { pdSel = sel === index; pdType = e.pointerType; });
    rootEl.addEventListener('click', () => {
      if (pdType === 'touch' && !pdSel) return; // first tap on a touch screen only selects
      confirmCard(index);
    });
    navigable(rootEl, {
      focus: () => { select(index); },
      confirm: () => { confirmCard(index); },
      left: () => stepCard(index, -1),
      right: () => stepCard(index, 1),
      up: () => focusCta(),
      down: () => true,
    });
    carousel.appendChild(rootEl);
    return ref;
  });
  wrap.appendChild(carousel);

  wrap.appendChild(el('div', { class: 'ts-hints' }, hintBar([
    { kb: '← →', pad: 'D-PAD', label: 'NAVIGATE' },
    { kb: 'Q / E', pad: 'LB / RB', label: 'MODE' },
    { kb: 'ENTER', pad: 'A', label: 'SELECT' },
    { kb: 'ESC', pad: 'B', label: 'BACK' },
  ])));

  // The graphics switch sits between the tab row and the launch plate.
  const perf = createPerfSwitch(ctx, {
    nav: {
      up: () => focusSound(tabEls[modeIdx]!),
      down: () => focusCta(),
      left: () => (online ? focusSound(online) : true),
      right: () => true,
    },
  });
  wrap.appendChild(perf.el);
  dispose.add(() => perf.dispose());

  // Launch / locked plate: replace the kit handlers so Up/Down move between the switch, the CTA and the carousel.
  for (const b of [launchBtn, lockedBtn]) {
    navigable(b, {
      confirm: () => { b.click(); },
      up: () => focusSound(perf.el),
      down: () => focusNode(cards[sel]!.root),
      left: () => (online ? focusSound(online) : true), // two presses from a card: Up, Left
      right: () => true,
    });
  }
  // Back button (top-left): Right goes to the active tab, Down to ONLINE (or the launch plate).
  navigable(backBtn, {
    confirm: () => { backBtn.click(); },
    right: () => focusNode(tabEls[modeIdx]!),
    down: () => (online ? focusSound(online) : focusCta()),
    up: () => true,
    left: () => true,
  });
  if (online) {
    navigable(online, {
      confirm: () => { online.click(); },
      up: () => focusSound(backBtn),
      right: () => focusSound(perf.el),
      down: () => focusCta(),
      left: () => true,
    });
  }

  // ── behaviour ────────────────────────────────────────────────────────────────

  function currentMode(): GameMode { return MODE_TABS[modeIdx]!.mode; }

  /** Launch the selected course. A second activation within 400 ms (double Enter / double click) is dropped. */
  function launch(playSelect: boolean): void {
    const t = cards[sel]!.track;
    if (!t.playable) return;
    if (!gate.tryFire(performance.now())) return;
    if (playSelect) ctx.sound('select');
    ctx.actions.confirmTrack(t.id as PlayableTrackId, currentMode());
  }

  /** Make `node` the current navigation element through the shell. True when the focus actually moved there. */
  function focusNode(node: HTMLElement): boolean {
    ctx.focus(node);
    return node.classList.contains('is-focus');
  }

  function focusSound(node: HTMLElement): boolean {
    const ok = focusNode(node);
    if (ok) ctx.sound('move');
    return ok;
  }

  function focusPerf(): boolean { return focusSound(perf.el); }

  function shake(node: HTMLElement): void {
    retrigger(node, 'sw-shake');
  }

  function confirmCard(i: number): void {
    const c = cards[i]!;
    if (!c.track.playable) { ctx.sound('lock'); shake(c.root); return; }
    if (i !== sel) select(i);
    launch(true);
  }

  function stepCard(i: number, dir: -1 | 1): boolean {
    const n = stepIndex(i, dir, cards.length);
    if (n === i) { retrigger(cards[i]!.root, dir < 0 ? 'ts-bump-l' : 'ts-bump-r'); return true; }
    const ok = focusNode(cards[n]!.root);
    if (ok) ctx.sound('move');
    return ok;
  }

  function focusCta(): boolean {
    const ok = focusNode(cards[sel]!.track.playable ? launchBtn : lockedBtn);
    if (ok) ctx.sound('move');
    return ok;
  }

  function moveTab(i: number, dir: -1 | 1): boolean {
    const n = stepIndex(i, dir, MODE_TABS.length);
    if (n === i) return true;
    activateMode(n, false);
    focusNode(tabEls[n]!);
    return true;
  }

  function stepMode(dir: -1 | 1, audible: boolean): void {
    activateMode(wrapIndex(modeIdx, dir, MODE_TABS.length), audible);
  }

  function activateMode(i: number, audible: boolean): void {
    if (audible) ctx.sound(i === modeIdx ? 'tick' : 'select');
    if (i === modeIdx) return;
    modeIdx = i;
    renderMode();
  }

  /** Move the carousel selection (and tell the live backdrop once per playable change). */
  function select(i: number): void {
    const changed = i !== sel;
    sel = i;
    const t = cards[i]!.track;
    if (hover.take(t.id, t.playable)) ctx.actions.hoverTrack(t.id);
    if (changed) { applyPoses(); renderCourse(); }
  }

  function applyPoses(): void {
    for (const c of cards) {
      const p = cardPose(c.index - sel);
      const s = c.root.style;
      s.setProperty('--sc', String(p.scale));
      s.setProperty('--lift', String(p.lift));
      s.setProperty('--dim', String(p.dim));
      s.setProperty('--z', String(p.z));
      s.setProperty('--nx', String(neighbourShift(c.index, sel, cards.length)));
      const on = c.index === sel;
      c.root.classList.toggle('is-sel', on);
      c.root.setAttribute('aria-selected', String(on));
    }
  }

  function setText(node: HTMLElement, v: string): void { if (node.textContent !== v) node.textContent = v; }

  function fitName(t: TrackCatalogEntry): void {
    let ratio = fitCache.get(t.id);
    if (ratio === undefined) {
      nameEl.style.setProperty('--fit', '1');
      ratio = fitRatio(nameEl.clientWidth, nameEl.scrollWidth);
      fitCache.set(t.id, ratio);
    }
    nameEl.style.setProperty('--fit', String(ratio));
  }

  let cardsFitted = false;
  /** Shrink any card name that does not fit its 190 px card (all reads first, then the writes; once). */
  function fitCards(): void {
    if (cardsFitted) return;
    const fits = cards.map((c) => {
      const meta = c.root.querySelector<HTMLElement>('.ts-card__meta');
      if (!meta || !(meta.clientWidth > 0)) return null;
      // locked cards put both words on one line; playable cards stack them
      const needed = c.track.playable
        ? Math.max(...Array.from(meta.children, (line) => (line as HTMLElement).scrollWidth))
        : meta.scrollWidth;
      return { meta, ratio: fitRatio(meta.clientWidth, needed, 0.7) };
    });
    if (fits.some((f) => f === null)) return; // not laid out yet: try again on the next open
    cardsFitted = true;
    for (const f of fits) f!.meta.style.setProperty('--nfit', f!.ratio.toFixed(3));
  }

  /** Everything that depends on the selected course. */
  function renderCourse(): void {
    const t = cards[sel]!.track;
    const locked = !t.playable;
    for (const p of [dossier, tele]) p.classList.toggle('sw-panel--amber', locked);
    kickBadge.className = `sw-badge${locked ? ' sw-badge--locked' : ''}`;
    setText(kickBadge, `TRACK ${String(t.index).padStart(2, '0')}`);
    setText(tierEl, t.tier);
    tierEl.title = t.tier;
    setText(nameEl, t.name);
    fitName(t);
    setText(subEl, t.subtitle);
    const [km, unit] = fmtLengthKm(t.lengthM).split(' ');
    setText(lengthV, km!);
    setText(lengthUnit, (unit ?? 'km').toUpperCase());
    stars.set(t.stars);
    launchBtn.hidden = locked;
    lockedBtn.hidden = !locked;
    if (locked) {
      const words = lockWords(t);
      setText(lockTitle, words.title);
      setText(lockDetail, words.detail);
      lockedBtn.setAttribute('aria-label', words.plate);
    }

    setText(weatherV, t.weather);
    setText(biomeV, t.biome);
    setText(opticsV, t.opticsSummary);
    setText(ktEl, `Kt ${t.optics.extinction.map((v) => v.toFixed(2)).join(' / ')}`);
    opticsBar.style.setProperty('--w1', t.optics.shallowColor);
    opticsBar.style.setProperty('--w2', t.optics.sssColor);
    opticsBar.style.setProperty('--w3', t.optics.deepColor);
    setText(hazardV, t.hazards);
    chips.replaceChildren(...t.highlights.map((h) => el('span', { class: 'ts-chip', title: h }, h)));
    renderStats();
    for (const n of [dossierPad, telePad]) retrigger(n, 'ts-swap');
  }

  /** The mode-dependent numbers of the selected course: laps, best time, par, medal. */
  function renderStats(): void {
    const t = cards[sel]!.track;
    const mode = currentMode();
    const tour = mode === 'championship';
    const st = courseStats(ctx.settings, t.id, t.playable, mode);
    // The championship tab reads as a tour: rounds and points replace laps and the single-track best time.
    setText(lapsLabel, tour ? 'ROUNDS' : 'LAPS');
    setText(lapsV, tour ? championshipRoundRange() : fmtLaps(lapsForMode(mode, t.laps)));
    setText(bestLabel, tour ? 'POINTS' : 'BEST TIME');
    setText(bestV, tour ? fmtPoints() : fmtBest(st.best));
    bestV.classList.toggle('is-none', !tour && st.best <= 0);
    setText(parEl, tour ? 'PER ROUND' : parText(mode, t.parTime));
    launchText.set(launchLabel(t, mode));
    launchBtn.setAttribute('aria-label', tour ? 'Start the championship tour' : 'Launch course');
    medalHost.replaceChildren(medalCell(t, st.medal, 34));
  }

  function medalCell(t: TrackCatalogEntry, medal: Medal | null, size: number): HTMLElement {
    if (!t.playable) {
      return el('span', { class: 'ts-medal ts-medal--lock' }, icon(ICON_LOCK, 22), lockWords(t).medal);
    }
    return el('span', { class: `ts-medal ${medal ? `ts-medal--${medal}` : 'ts-medal--none'}` }, medalIcon(medal, size), medalLabel(medal));
  }

  function renderMode(): void {
    tabEls.forEach((t, i) => {
      t.classList.toggle('is-active', i === modeIdx);
      t.setAttribute('aria-selected', String(i === modeIdx));
    });
    setText(blurb, MODE_TABS[modeIdx]!.blurb);
    for (const c of cards) {
      c.badge?.replaceChildren(medalIcon(courseStats(ctx.settings, c.track.id, true, currentMode()).medal, 30));
    }
    renderStats();
    retrigger(blurb, 'sw-fade');
  }

  // ── painting and animation ───────────────────────────────────────────────────

  /** Paint (or repaint after a resize) the selected card at once and the others a few frames later. */
  function ensurePainted(): void {
    cancelPaints();
    const scale = ctx.pixelScale();
    const want = Math.max(1, Math.min(3, scale));
    const order = [cards[sel]!, ...cards.filter((c) => c.index !== sel)];
    order.forEach((c, i) => {
      const paint = (): void => { if (Math.abs(c.art.paintedScale - want) > 0.02) c.art.paint(scale); };
      if (i === 0) paint();
      else paintTimers.push(window.setTimeout(paint, i * 20));
    });
  }

  function cancelPaints(): void {
    for (const id of paintTimers) window.clearTimeout(id);
    paintTimers.length = 0;
    window.clearTimeout(paintTimer);
  }

  function startFrames(): void {
    if (reduced || stopFrame) return;
    cards.forEach((c, i) => { c.nextAt = i * 0.013; });
    stopFrame = ctx.frame((_dt, t) => {
      let budget = 2; // never repaint more than two cards in one frame
      for (const c of cards) {
        if (budget === 0) break;
        if (t < c.nextAt) continue;
        c.art.tick(t);
        c.nextAt = t + (c.index === sel ? 1 / 24 : 1 / 12);
        budget--;
      }
    });
  }

  function stopFrames(): void {
    if (stopFrame) { stopFrame(); stopFrame = null; }
  }

  const onMotion = (): void => {
    reduced = motionQuery?.matches ?? false;
    if (reduced) stopFrames();
    else if (visible) startFrames();
  };
  motionQuery?.addEventListener('change', onMotion);
  dispose.add(() => motionQuery?.removeEventListener('change', onMotion));

  dispose.add(ctx.onResize(() => {
    if (!visible) return;
    window.clearTimeout(paintTimer);
    paintTimer = window.setTimeout(ensurePainted, 140);
  }));

  // ── screen interface ─────────────────────────────────────────────────────────

  return {
    el: root,
    show(mode: GameMode): void {
      visible = true;
      hover.reset();
      gate.reset();
      modeIdx = tabIndexOf(mode);
      sel = initialCardIndex(ALL_IDS, hover.lastPlayable, (id) => cards[ALL_IDS.indexOf(id)]!.track.playable);
      ensurePainted();
      applyPoses();
      fitCards();
      renderMode();
      renderCourse();
      select(sel); // announces the initially selected card to the live backdrop (once)
      startFrames();
    },
    hide(): void {
      visible = false;
      cancelPaints();
      stopFrames();
    },
    onNav(nav: UINav): boolean {
      if (nav === 'tabLeft') { stepMode(-1, true); return true; }
      if (nav === 'tabRight') { stepMode(1, true); return true; }
      if (nav === 'start') {
        // Pad Start launches the selected course (UIRoot already drops the duplicate 'start' that Enter emits).
        const c = cards[sel]!;
        if (c.track.playable) launch(true);
        else { ctx.sound('lock'); shake(c.root); }
        return true;
      }
      return false;
    },
    defaultFocus(): HTMLElement | null {
      return cards[sel]?.root ?? null;
    },
    dispose(): void {
      visible = false;
      cancelPaints();
      stopFrames();
      dispose.dispose();
      for (const c of cards) c.art.dispose();
      root.remove();
    },
  };
}
