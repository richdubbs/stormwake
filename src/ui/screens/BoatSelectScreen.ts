/**
 * Boat select: the dry-dock. The live 3D craft floats in the middle of the screen (the game renders it);
 * this screen frames it: identity + Overdrive preview + livery on the left, performance and hull schematic
 * on the right, the ten-craft carousel along the bottom, confirm bottom right. The centre stays clear.
 *
 * Focus zones (spatial nav handles the vertical moves): carousel, overdrive toggle, livery strip,
 * back, confirm, and the HIGH QUALITY / HIGH PERFORMANCE switch beside the settings button. Left/Right inside the
 * carousel and the livery strip are own handlers (wrap).
 * Hover/focus on a craft or livery reports actions.hoverBoat once per change (+ once on open).
 */
import { BOATS, CHAMPION_GOLD } from '../../boats/boatCatalog';
import type { BoatId, BoatSpec, GameMode, Livery } from '../../core/types';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import { GLYPH_BOUNDS, GLYPH_CSS, createHullGlyph, glyphKind, type HullGlyph } from '../art/boatGlyphs';
import {
  cardName, classTagline, clampSlot, craftHullLabel, cycleSlot, easeOutCubic, fitScaleX, fmtKt, fmtMass, fmtMetres, fmtPercent,
  fmtScore, headerTitle, isLocked, isRosterBest, liverySlotCount, lerpNum, LOCK_TEXT, pad2, slotReport, speedScale,
  statTargets, stepWrap, wrapIndex, type StatKey, type StatTargets,
} from '../art/boatSelectLogic';
import { button, hint, hintBar, icon, ICON_LOCK, ICON_STAR } from '../kit/controls';
import { createPerfSwitch } from '../kit/perfSwitch';
import { ActivationGate } from '../art/titleLogic';
import { TextCell, el, retrigger } from '../kit/dom';
import { navigable } from '../kit/nav';
import type { BoatSelectScreen, UIContext } from '../types';

const COL_INNER_W = 316; // info panel inner width (name fitting)
const CARD_W = 114; // ten cards and nine gaps are 1212 px: inside the 1216 px the 1280 px stage leaves
const CARD_GAP = 8;
const CARD_H = 94;
const FIG_GLYPH_W = 216;
const FIG_X = 30; // schematic left inset (px) // schematic glyph width in px (reference px)
const TWEEN_SECONDS = 0.55;

const BOAT_CSS = /* css */ `
.bs { --cw: ${CARD_W}px; --cgap: ${CARD_GAP}px; --ch: ${CARD_H}px; --cls: var(--sw-cyan); }
.bs .sw-key { font-size: 13px; }
.bs[data-cls="novice"] { --cls: var(--sw-emerald); }
.bs[data-cls="pro"] { --cls: var(--sw-cyan); }
.bs[data-cls="expert"] { --cls: var(--sw-crimson); }

/* header */
.bs-wrap { position: absolute; top: 0; bottom: 0; left: 32px; right: 32px; max-width: 1480px; margin: 0 auto; pointer-events: none; }
.bs-head { position: absolute; left: 0; top: 22px; display: flex; align-items: center; gap: 26px; }
.bs-back { margin-top: 6px; }
/* graphics switch: left of the settings button (the shell owns the 42px at right 28px) */
.bs .sw-perf { position: absolute; right: 82px; top: 28px; }
.bs-head__tag { display: flex; align-items: center; gap: 10px; font-size: 13px; letter-spacing: .24em; color: var(--sw-cyan); text-transform: uppercase;
  text-shadow: 0 1px 0 rgba(0,0,0,.7), 0 0 12px rgba(0,0,0,.8); }
.bs-head__tag::before { content: ""; width: 28px; height: 4px; background: var(--sw-cyan); box-shadow: 0 0 10px var(--sw-cyan-glow); transform: skewX(-32deg); }
.bs-head__title { margin-top: 3px; font-size: 28px; line-height: 1; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap;
  text-shadow: 0 2px 0 rgba(0,0,0,.6), 0 0 18px rgba(0,0,0,.7); }

/* columns */
.bs-col { position: absolute; top: 80px; width: 356px; height: 432px; display: flex; flex-direction: column; gap: 9px; }
.bs-col--l { left: 0; animation: sw-in-left .5s var(--sw-ease-out) both; }
.bs-col--r { right: 0; animation: sw-in-right .5s var(--sw-ease-out) both; animation-delay: .06s; }
.bs-col > .sw-panel { width: 100%; }
.bs-col--l > .bs-liv { flex: 1 1 auto; }

/* info panel */
.bs-info { padding: 14px 20px 14px; display: flex; flex-direction: column; gap: 7px; }
.bs-info__top { display: flex; align-items: center; justify-content: space-between; gap: 10px; height: 30px; }
.bs-roster { display: flex; align-items: baseline; gap: 8px; }
.bs-roster b { font-size: 34px; line-height: 1; font-weight: 800; color: #fff; text-shadow: 0 0 14px var(--sw-cyan-glow); }
.bs-roster span { font-family: var(--sw-mono); font-style: normal; font-size: 14px; color: var(--sw-dim); font-weight: 700; letter-spacing: .04em; }
.bs-badges { display: flex; align-items: center; gap: 8px; }
.bs-badges .sw-badge { height: 26px; font-size: 14px; letter-spacing: .12em; padding: 0 8px; }
.bs-roster { white-space: nowrap; flex: none; }
.bs-badge-state { display: inline-flex; align-items: center; gap: 5px; }
.bs-info.is-champ { --edge: var(--sw-gold); }
.bs-info.is-champ .bs-name { color: #fff3b8; }
.bs-badge-state svg { width: 13px; height: 13px; }
.bs-name-wrap { position: relative; height: 46px; display: flex; align-items: center; }
.bs-name { display: inline-block; white-space: nowrap; transform-origin: 0 50%; font-size: 44px; line-height: 1; font-weight: 800; letter-spacing: .03em;
  text-transform: uppercase; color: #fff; text-shadow: 0 2px 0 rgba(0,0,0,.55), 0 0 22px rgba(25,227,255,.25); }
.bs-tag { font-size: 14px; letter-spacing: .1em; text-transform: uppercase; color: var(--cls); display: flex; align-items: center; gap: 8px; min-height: 18px; white-space: nowrap; }
.bs-tag::before { content: ""; width: 18px; height: 3px; background: var(--cls); transform: skewX(-32deg); box-shadow: 0 0 8px var(--cls); }
.bs-desc { position: relative; height: 84px; margin-top: 2px; }
.bs-desc__layer { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 6px; transition: opacity .12s linear, transform .3s var(--sw-ease-out); }
.bs-desc .sw-body { margin: 0; color: #b9d2e4; }
.bs-desc__morph { opacity: 0; transform: translateY(8px); pointer-events: none; }
.bs-info.is-morph .bs-desc__blurb { opacity: 0; transform: translateY(-8px); }
.bs-info.is-morph .bs-desc__morph { opacity: 1; transform: none; transition: opacity .2s linear .12s, transform .3s var(--sw-ease-out) .1s; }
.bs-info:not(.is-morph) .bs-desc__blurb { transition: opacity .2s linear .12s, transform .3s var(--sw-ease-out) .1s; }
.bs-desc__label { font-size: 13px; letter-spacing: .2em; font-weight: 800; color: var(--sw-amber); text-transform: uppercase; display: flex; align-items: center; gap: 8px; }
.bs-desc__label::before { content: ""; width: 8px; height: 8px; background: var(--sw-amber); transform: rotate(45deg); box-shadow: 0 0 8px var(--sw-amber); }
.bs-desc .bs-morph-text { color: #ffe3ad; font-size: 14px; line-height: 1.32; }
.bs-lock { display: flex; align-items: center; gap: 9px; padding: 5px 10px 5px 8px; font-size: 13px; line-height: 1.2; letter-spacing: .09em; font-weight: 800;
  color: var(--sw-amber); background: linear-gradient(90deg, rgba(255,178,26,.2), rgba(255,178,26,.04)); border-left: 3px solid var(--sw-amber); text-transform: uppercase; }
.bs-lock svg { flex: none; width: 18px; height: 18px; }
.bs-lock[hidden], .bs-feel[hidden], .bs-unlocked[hidden] { display: none; }
.bs-feel { display: flex; gap: 14px; margin-top: auto; }
.bs-feel > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.bs-feel b { font-family: var(--sw-mono); font-style: normal; font-size: 17px; line-height: 1; color: #fff; font-weight: 800; }
.bs-feel span { font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); font-weight: 700; white-space: nowrap; }
.bs-unlocked { display: flex; align-items: center; gap: 8px; font-size: 13px; letter-spacing: .14em; font-weight: 800; color: var(--sw-gold); text-transform: uppercase; margin-top: auto; }
.bs-unlocked svg { width: 15px; height: 15px; }
.bs-swap-l { animation: bs-swap-l .34s var(--sw-ease-out) both; }
.bs-swap-r { animation: bs-swap-r .34s var(--sw-ease-out) both; }
@keyframes bs-swap-l { from { transform: translateX(-26px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes bs-swap-r { from { transform: translateX(26px); opacity: 0; } to { transform: none; opacity: 1; } }

/* overdrive preview toggle */
.bs-od-wrap { position: relative; width: 100%; }
.bs-od-wrap::before { content: ""; position: absolute; inset: -10px -14px; opacity: 0; pointer-events: none; transition: opacity .25s;
  background: radial-gradient(ellipse at 50% 50%, rgba(255,178,26,.62), rgba(255,120,0,.18) 55%, transparent 72%); }
.bs-od-wrap.is-on::before { opacity: 1; animation: sw-pulse 1.5s ease-in-out infinite; }
.bs-od::before { background: repeating-linear-gradient(135deg, rgba(255,178,26,.16) 0 7px, transparent 7px 14px), linear-gradient(180deg, rgba(86,50,2,.96), rgba(28,15,2,.97)); }
.bs-od { width: 100%; min-height: 52px; padding: 0 14px 0 12px; font-size: 18px; letter-spacing: .06em; white-space: nowrap; justify-content: space-between; --edge: var(--sw-amber); }
.bs-od__in { display: flex; align-items: center; gap: 8px; }
.bs-od__in .sw-key { margin-right: 4px; }
.bs-od__state { display: inline-flex; align-items: center; justify-content: center; min-width: 52px; height: 26px; padding: 0 10px; font-size: 15px; letter-spacing: .12em;
  color: var(--sw-amber); border: 1.5px solid currentColor; clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%); }
.bs-od.is-on { --edge: #ffe9b5; color: #2b1600; }
.bs-od.is-on::before { background: linear-gradient(180deg, #ffd160, #f28a00) !important; }
.bs-od.is-on .bs-od__state { color: #2b1600; background: rgba(255,255,255,.55); border-color: #2b1600; }
.bs-od.is-on .sw-key { background: #2b1600; border-color: rgba(255,255,255,.4); color: #ffd98a; }

/* livery strip */
.bs-liv { padding: 12px 18px 12px; display: flex; flex-direction: column; gap: 8px; cursor: pointer; }
.bs-liv.is-focus { --edge: #fff; }
.bs-liv__bar { display: none; position: absolute; left: 0; top: 14px; bottom: 14px; width: 4px; background: var(--sw-cyan); box-shadow: 0 0 10px var(--sw-cyan); pointer-events: none; }
.bs-liv.is-focus .bs-liv__bar { display: block; }
.bs-liv__head { display: flex; justify-content: space-between; align-items: center; }
.bs-liv__count { font-family: var(--sw-mono); font-style: normal; font-size: 14px; color: var(--sw-dim); font-weight: 700; }
.bs-chips { display: flex; gap: 10px; padding: 4px 4px 2px; }
.bs-chipw { position: relative; flex: 1 1 0; height: 42px; max-width: 80px; cursor: pointer; transition: transform .2s var(--sw-ease-spring), filter .2s; }
.bs-chipw[hidden] { display: none; }
.bs-chip { position: absolute; inset: 0; clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%); background: rgba(190,225,245,.38); transition: background .18s; }
.bs-chip__in { position: absolute; inset: 2px; clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%); overflow: hidden;
  background: linear-gradient(104deg, var(--c1) 0 50%, var(--c2) 50% 78%, var(--c3) 78% 100%); }
.bs-chip__in::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(255,255,255,.28), transparent 46%, rgba(0,0,0,.22)); }
.bs-chipw:hover { transform: translateY(-2px); filter: brightness(1.18); }
.bs-chipw.is-sel { transform: translateY(-4px) scale(1.07); filter: drop-shadow(0 0 7px var(--sw-cyan-glow)); }
.bs-chipw.is-sel .bs-chip { background: #fff; }
.bs-chipw.is-sel::after { content: ""; position: absolute; left: 50%; bottom: -9px; width: 12px; height: 4px; margin-left: -6px; background: var(--sw-cyan); box-shadow: 0 0 8px var(--sw-cyan); }
.bs-chip--gold .bs-chip__in { background: #7a5200; }
.bs-gold-sheen { position: absolute; top: 0; bottom: 0; left: 0; width: 300%;
  background: linear-gradient(100deg, #8a5a00 0%, #ffd34d 7%, #fff6c8 12%, #c98bff 19%, #5fe9ff 26%, #ffd34d 33%, #8a5a00 41%, #ffd34d 49%, #fff6c8 54%, #ff8be0 61%, #5fe9ff 68%, #ffd34d 75%, #8a5a00 83%, #ffd34d 91%, #8a5a00 100%);
  animation: bs-gold 3.6s linear infinite; }
.bs-chip--gold svg { position: absolute; left: 50%; top: 50%; width: 18px; height: 18px; margin: -9px 0 0 -9px; color: #3b2600; filter: drop-shadow(0 0 3px rgba(255,255,255,.8)); z-index: 1; }
@keyframes bs-gold { from { transform: translateX(0); } to { transform: translateX(-66.66%); } }
.bs-liv__name { display: flex; align-items: center; gap: 10px; height: 24px; margin-top: 2px; }
.bs-liv__name > span { display: inline-block; white-space: nowrap; transform-origin: 0 50%; font-size: 18px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #fff; }
.bs-liv__dot { flex: none; width: 10px; height: 10px; transform: rotate(45deg); background: var(--glow, var(--sw-cyan)); box-shadow: 0 0 8px var(--glow, var(--sw-cyan)); }

/* performance panel */
.bs-stats { padding: 10px 20px 12px; display: flex; flex-direction: column; gap: 7px; flex: none; }
.bs-stats__head { display: flex; align-items: center; justify-content: space-between; }
.bs-stats__rule { height: 1px; background: linear-gradient(90deg, var(--sw-cyan), rgba(25,227,255,.0)); margin: -3px 0 0; opacity: .7; }
.bs-stat__head { display: flex; align-items: baseline; gap: 8px; height: 22px; }
.bs-stat__label { font-size: 14px; letter-spacing: .15em; text-transform: uppercase; color: #a9c6da; font-weight: 700; }
.bs-best { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; font-size: 12px; letter-spacing: .14em; font-weight: 800; color: #1d1200; background: var(--sw-amber);
  clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%); text-transform: uppercase; align-self: center; }
.bs-best[hidden] { display: none; }
.bs-stat__val { margin-left: auto; display: flex; align-items: baseline; gap: 8px; font-size: 20px; line-height: 1; color: #fff; }
.bs-stat__val small { font-size: 13px; color: var(--sw-dim); font-weight: 700; letter-spacing: .02em; }
.bs-stat__val .sw-num { display: inline-block; min-width: 3ch; text-align: right; }
.bs-bar { position: relative; height: 10px; background: rgba(120,170,200,.17); clip-path: polygon(4px 0, 100% 0, calc(100% - 4px) 100%, 0 100%); overflow: hidden; margin-top: 3px; }
.bs-bar__fill, .bs-bar__od { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(var(--v, 0)); transition: transform .62s var(--sw-ease-spring); transition-delay: calc(var(--i, 0) * 55ms); }
.bs-bar__fill { background: linear-gradient(90deg, var(--sw-cyan-d), var(--sw-cyan) 72%, #d4fcff); }
.bs-bar__od { background: linear-gradient(90deg, rgba(255,178,26,.55), var(--sw-amber)); opacity: .9; }
.bs-bar::after { content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(90deg, transparent 0, transparent calc(10% - 2px), rgba(3,10,16,.72) calc(10% - 2px), rgba(3,10,16,.72) 10%); }
.bs-speed .bs-bar { height: 14px; margin-top: 0; }
.bs-speed .bs-stat__head { height: 38px; align-items: flex-end; }
.bs-speed .bs-stat__label { padding-bottom: 4px; }
.bs-speed .bs-best { margin-bottom: 5px; }
.bs-speed__big { font-size: 38px; letter-spacing: -.01em; }
.bs-speed .bs-stat__val small { padding-bottom: 4px; }
.bs-speed__od { display: flex; align-items: center; gap: 7px; margin-top: 5px; font-size: 14px; letter-spacing: .06em; white-space: nowrap; }
.bs-speed__od .sw-num { font-size: 15px; }
.bs-speed__od .a { color: var(--sw-cyan); } .bs-speed__od .b { color: var(--sw-amber); }
.bs-speed__od .arrow { color: var(--sw-dim); font-size: 14px; }
.bs-speed__od .tagod { font-size: 13px; letter-spacing: .18em; color: var(--sw-amber); font-weight: 800; margin-left: 2px; text-transform: uppercase; }
.bs-mass { font-size: 13px; color: var(--sw-dim); font-weight: 700; }

/* schematic panel */
.bs-schem { padding: 10px 18px 8px; display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-height: 0; }
.bs-schem__head { display: flex; align-items: center; gap: 10px; height: 30px; }
.bs-schem__head .sw-label { font-size: 13px; letter-spacing: .16em; }
.bs-hull { flex: 1 1 auto; min-width: 0; overflow: hidden; }
.bs-hull__name { display: inline-block; white-space: nowrap; transform-origin: 0 50%; font-size: 17px; line-height: 1; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: #fff; }
.bs-plate { display: inline-flex; align-items: center; gap: 7px; flex: none; }
.bs-plate__lab { font-size: 13px; letter-spacing: .14em; color: var(--sw-dim); font-weight: 700; text-transform: uppercase; }
.bs-plate__no { display: inline-flex; align-items: center; justify-content: center; min-width: 46px; height: 28px; padding: 0 8px; font-size: 20px; color: #0b1118; background: #f1f6fa;
  clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%); }
.bs-fig { position: relative; flex: 1 1 auto; min-height: 0; }
.bs-fig__g { position: absolute; left: ${FIG_X}px; top: 4px; width: ${FIG_GLYPH_W}px; height: ${Math.round(FIG_GLYPH_W * 48 / 134)}px; }
.bs-fig__g > svg { position: absolute; inset: 0; opacity: 0; transform: translateX(14px); transition: opacity .25s, transform .4s var(--sw-ease-out); }
.bs-fig__g > svg.is-on { opacity: 1; transform: none; }
.bs-dim { position: absolute; background: rgba(150,230,255,.55); pointer-events: none; transition: left .4s var(--sw-ease-spring), width .4s var(--sw-ease-spring), top .4s var(--sw-ease-spring), height .4s var(--sw-ease-spring); }
.bs-dim--h { height: 1px; }
.bs-dim--v { width: 1px; left: ${FIG_X + FIG_GLYPH_W + 12}px; }
.bs-dim--h::before, .bs-dim--h::after { content: ""; position: absolute; top: -4px; width: 1px; height: 9px; background: inherit; }
.bs-dim--h::before { left: 0; } .bs-dim--h::after { right: 0; }
.bs-dim--v::before, .bs-dim--v::after { content: ""; position: absolute; left: -4px; height: 1px; width: 9px; background: inherit; }
.bs-dim--v::before { top: 0; } .bs-dim--v::after { bottom: 0; }
.bs-dim__lab { position: absolute; font-family: var(--sw-mono); font-style: normal; font-size: 13px; font-weight: 700; color: #bff4ff; white-space: nowrap; padding: 0 5px; line-height: 14px;
  background: rgba(8,15,24,.94); }
.bs-dim--h .bs-dim__lab { left: 50%; top: -7px; transform: translateX(-50%); }
.bs-dim--v .bs-dim__lab { left: 0; top: 50%; transform: translate(-50%, -50%) rotate(-90deg); }

/* carousel */
.bs-car { position: absolute; left: 0; right: 0; width: max-content; margin: 0 auto; bottom: 100px; height: var(--ch); display: flex; justify-content: center; pointer-events: auto; cursor: pointer;
  animation: sw-in-up .5s var(--sw-ease-out) both; animation-delay: .1s; }
.bs-track { position: relative; display: flex; gap: var(--cgap); }
.bs-card { position: relative; width: var(--cw); height: var(--ch); --edge: rgba(130,225,255,.34); }
.bs-card__body { position: absolute; inset: 0; clip-path: polygon(11px 0, 100% 0, 100% calc(100% - 11px), calc(100% - 11px) 100%, 0 100%, 0 11px);
  background: linear-gradient(135deg, var(--edge), rgba(255,255,255,.1) 40%, var(--edge) 70%, rgba(255,255,255,.05)); transition: filter .2s; }
.bs-card__body::before { content: ""; position: absolute; inset: 1.5px; clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
  background: linear-gradient(165deg, rgba(16,30,46,.9), rgba(5,10,17,.86)); transition: background .2s; }
.bs-card:hover .bs-card__body { filter: brightness(1.35); }
.bs-card.is-sel .bs-card__body { --edge: #c9f9ff; }
.bs-card.is-sel .bs-card__body::before { background: linear-gradient(165deg, rgba(22,52,74,.94), rgba(7,16,26,.9)); }
.bs-card__tick { position: absolute; left: 0; right: 11px; top: 0; height: 4px; background: var(--k); opacity: .8; transition: opacity .2s, box-shadow .2s; z-index: 1; }
.bs-card.is-sel .bs-card__tick { opacity: 1; box-shadow: 0 0 10px var(--k); }
.bs-card__no, .bs-card__race { position: absolute; top: 9px; font-family: var(--sw-mono); font-style: normal; font-size: 13px; font-weight: 700; letter-spacing: .02em; z-index: 1; }
.bs-card__no { left: 9px; color: var(--sw-dim); }
.bs-card__race { right: 9px; color: #dcecf6; }
.bs-card__glyph { position: absolute; left: 6px; right: 6px; top: 21px; height: 40px; z-index: 1; transition: transform .35s var(--sw-ease-spring); }
.bs-card.is-sel .bs-card__glyph { transform: scale(1.1); }
.bs-card__name { position: absolute; left: 9px; right: 9px; bottom: 7px; z-index: 1; font-size: 15px; line-height: 1; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #a9c6da;
  white-space: nowrap; overflow: hidden; }
.bs-card.is-sel .bs-card__name { color: #fff; }
.bs-card__lock { position: absolute; top: 6px; right: 7px; z-index: 2; width: 17px; height: 17px; color: var(--sw-amber); filter: drop-shadow(0 0 4px rgba(0,0,0,.8)); }
.bs-card__lock svg { width: 100%; height: 100%; display: block; }
.bs-card__star { position: absolute; right: 8px; bottom: 7px; z-index: 2; width: 13px; height: 13px; color: var(--sw-gold); filter: drop-shadow(0 0 4px rgba(255,208,0,.7)); }
.bs-card__star svg { width: 100%; height: 100%; display: block; }
.bs-card.is-locked .bs-card__name { color: var(--sw-faint); }
.bs-card.is-locked .bs-card__tick { opacity: .35; }
.bs-card.is-champ { --edge: rgba(255,208,0,.78); --k: var(--sw-gold) !important; }
.bs-card.is-champ.is-sel .bs-card__body { --edge: #fff1a8; }
.bs-sel { position: absolute; left: -6px; top: -6px; width: calc(var(--cw) + 12px); height: calc(var(--ch) + 12px); pointer-events: none; z-index: 3;
  transform: translateX(calc(var(--idx, 0) * (var(--cw) + var(--cgap)))); transition: transform .4s var(--sw-ease-spring); --bc: rgba(200,240,255,.55);
  background:
    linear-gradient(var(--bc), var(--bc)) 0 0 / 18px 2.5px no-repeat, linear-gradient(var(--bc), var(--bc)) 0 0 / 2.5px 18px no-repeat,
    linear-gradient(var(--bc), var(--bc)) 100% 0 / 18px 2.5px no-repeat, linear-gradient(var(--bc), var(--bc)) 100% 0 / 2.5px 18px no-repeat,
    linear-gradient(var(--bc), var(--bc)) 0 100% / 18px 2.5px no-repeat, linear-gradient(var(--bc), var(--bc)) 0 100% / 2.5px 18px no-repeat,
    linear-gradient(var(--bc), var(--bc)) 100% 100% / 18px 2.5px no-repeat, linear-gradient(var(--bc), var(--bc)) 100% 100% / 2.5px 18px no-repeat; }
.bs-car.is-focus .bs-sel { --bc: #ffffff; filter: drop-shadow(0 0 6px var(--sw-cyan)) drop-shadow(0 0 2px var(--sw-cyan)); }

/* bottom bar */
.bs-bottom { position: absolute; left: 0; right: 0; bottom: 30px; height: 60px; display: flex; align-items: center; justify-content: space-between; gap: 20px;
  animation: sw-in-up .5s var(--sw-ease-out) both; animation-delay: .16s; }
.bs-bottom__l { display: flex; align-items: center; gap: 22px; min-width: 0; }
.bs-bottom .sw-hints { text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 10px rgba(0,0,0,.9); gap: 18px; font-size: 14px; letter-spacing: .1em; }
.bs-conf { min-width: 304px; }
.bs-conf__in { display: inline-flex; align-items: center; gap: 12px; }
.bs-conf__in .sw-key { margin: 0; }
.bs-conf__in svg { width: 24px; height: 24px; }
.bs-conf[data-locked] { color: #8da4b6; --edge: #566b7c; }
.bs-conf[data-locked]::before { background: linear-gradient(180deg, rgba(40,54,68,.94), rgba(14,22,32,.94)) !important; }
.bs-conf[data-locked].is-focus { filter: none; transform: none; --edge: #8aa0b2; }
.bs-conf[data-locked] .sw-key { opacity: .5; }

.bs.is-reset .bs-bar__fill, .bs.is-reset .bs-bar__od, .bs.is-reset .bs-sel, .bs.is-reset .bs-dim { transition: none !important; }

@media (prefers-reduced-motion: reduce) {
  .bs-gold-sheen { animation: none; }
}
`;

interface StatRow {
  node: HTMLElement;
  fill: HTMLElement;
  best: HTMLElement;
}

interface NumTween {
  cell: TextCell;
  fmt: (v: number) => string;
  cur: number;
  from: number;
  to: number;
  t: number;
  live: boolean;
}

const CLASS_VAR: Record<BoatSpec['cls'], string> = { novice: 'var(--sw-emerald)', pro: 'var(--sw-cyan)', expert: 'var(--sw-crimson)' };

export function createBoatSelectScreen(ctx: UIContext): BoatSelectScreen {
  ctx.addStyle('boat-glyph', GLYPH_CSS);
  ctx.addStyle('boat-select', BOAT_CSS);
  const scale = speedScale(BOATS);
  const N = BOATS.length;

  // ── state ────────────────────────────────────────────────────────────────────
  let sel = 0;
  let slot = 0;
  let shownMode: GameMode = 'arcade';
  let shownCourse = '';
  let slotCount = 3;
  let previewOn = false;
  let lastHover = '';
  let reduced = false;
  let fitted = false;
  let stopFrame: (() => void) | null = null;
  let glyphSlot = -1; // slot the carousel glyphs were last painted with (-1 = repaint)
  const gate = new ActivationGate(400); // one physical activation reaches confirmBoat once

  const unlocks = (): { phantom: boolean; goldLivery: boolean } => ctx.settings.unlocks;
  const spec = (): BoatSpec => BOATS[sel]!;
  const currentLivery = (b: BoatSpec = spec()): Livery => (slot >= 3 ? CHAMPION_GOLD : b.liveries[Math.min(slot, 2)]!);

  // ── root ─────────────────────────────────────────────────────────────────────
  const root = el('div', { class: 'sw-screen bs', data: { cls: 'pro' } });

  // header: context title + a back button (mouse users; Esc / B also go back through UIRoot)
  const headTitle = new TextCell('');
  const backBtn = button(hint('ESC', 'B', 'Back'), { variant: 'ghost', size: 'sm', sound: 'back', onClick: () => ctx.actions.back() }, ctx.sound);
  backBtn.classList.add('bs-back');
  const wrap = el('div', { class: 'bs-wrap' });
  root.appendChild(wrap);
  wrap.appendChild(el('div', { class: 'bs-head sw-in-down' },
    el('div', {},
      el('div', { class: 'bs-head__tag sw-display' }, 'Dry-dock · choose your craft'),
      el('div', { class: 'bs-head__title' }, headTitle.node)),
    backBtn));

  // ── info panel ───────────────────────────────────────────────────────────────
  const rosterNo = new TextCell('01');
  const classBadgeEl = el('span', { class: 'sw-badge sw-badge--pro' }, 'pro');
  const stateBadge = el('span', { class: 'sw-badge bs-badge-state' });
  const nameText = new TextCell('');
  const nameEl = el('span', { class: 'bs-name' }, nameText.node);
  const nameWrap = el('div', { class: 'bs-name-wrap' }, nameEl);
  const tagText = new TextCell('');
  const tagEl = el('div', { class: 'bs-tag' }, tagText.node);
  const blurbText = new TextCell('');
  const lockNote = el('div', { class: 'bs-lock' }, icon(ICON_LOCK, 18), el('span', {}, LOCK_TEXT));
  const unlockedNote = el('div', { class: 'bs-unlocked' }, icon(ICON_STAR, 15), 'Champion craft unlocked');
  const feelDamp = new TextCell('');
  const feelSkim = new TextCell('');
  const feelBank = new TextCell('');
  const feel = el('div', { class: 'bs-feel' },
    el('div', {}, el('b', {}, feelDamp.node), el('span', {}, 'Wave damping')),
    el('div', {}, el('b', {}, feelSkim.node), el('span', {}, 'Clean skim')),
    el('div', {}, el('b', {}, feelBank.node), el('span', {}, 'Max bank')));
  const blurbLayer = el('div', { class: 'bs-desc__layer bs-desc__blurb' },
    el('p', { class: 'sw-body' }, blurbText.node), feel, lockNote, unlockedNote);
  const morphText = new TextCell('');
  const morphLayer = el('div', { class: 'bs-desc__layer bs-desc__morph' },
    el('div', { class: 'bs-desc__label sw-display' }, 'Overdrive morph'),
    el('p', { class: 'sw-body bs-morph-text' }, morphText.node));
  const info = el('div', { class: 'sw-panel bs-info' },
    el('div', { class: 'bs-info__top' },
      el('div', { class: 'bs-roster' }, el('b', {}, rosterNo.node), el('span', { class: 'sw-num' }, `/ ${pad2(N)}`)),
      el('div', { class: 'bs-badges' }, stateBadge, classBadgeEl)),
    nameWrap, tagEl,
    el('div', { class: 'bs-desc' }, blurbLayer, morphLayer));

  // ── overdrive toggle ─────────────────────────────────────────────────────────
  const odState = el('span', { class: 'bs-od__state sw-num' }, 'OFF');
  const odBtn = button(
    el('span', { class: 'bs-od__in' }, hint('T', 'X', 'Overdrive preview'), odState),
    { variant: 'amber', onClick: () => setPreview(!previewOn) }, ctx.sound,
  );
  odBtn.classList.add('bs-od');
  odBtn.setAttribute('aria-pressed', 'false');
  const odWrap = el('div', { class: 'bs-od-wrap' }, odBtn);

  // ── livery strip ─────────────────────────────────────────────────────────────
  const chipWraps: HTMLElement[] = [];
  const chipsBox = el('div', { class: 'bs-chips', role: 'radiogroup', aria: { label: 'Livery' } });
  for (let k = 0; k < 4; k++) {
    const gold = k === 3;
    const inner = el('div', { class: 'bs-chip__in' });
    if (gold) inner.append(el('div', { class: 'bs-gold-sheen' }), icon(ICON_STAR, 18));
    const w = el('div', { class: 'bs-chipw', role: 'radio', aria: { checked: false } }, el('div', { class: `bs-chip${gold ? ' bs-chip--gold' : ''}` }, inner));
    w.addEventListener('click', (e) => { e.stopPropagation(); if (setSlot(k)) ctx.sound('tick'); });
    chipWraps.push(w);
    chipsBox.appendChild(w);
  }
  chipWraps[3]!.hidden = true;
  const livCount = new TextCell('1 / 3');
  const livName = new TextCell('');
  const livNameSpan = el('span', {}, livName.node);
  const livDot = el('i', { class: 'bs-liv__dot' });
  const liv = el('div', { class: 'sw-panel sw-panel--flat bs-liv' },
    el('div', { class: 'bs-liv__bar' }),
    el('div', { class: 'bs-liv__head' }, el('span', { class: 'sw-label' }, 'Livery'), el('span', { class: 'bs-liv__count' }, livCount.node)),
    chipsBox,
    el('div', { class: 'bs-liv__name' }, livDot, livNameSpan));
  navigable(liv, {
    left: () => { cycleLivery(-1); return true; },
    right: () => { cycleLivery(1); return true; },
    confirm: () => tryConfirm(),
  });

  wrap.appendChild(el('div', { class: 'bs-col bs-col--l' }, info, odWrap, liv));

  // ── performance panel ────────────────────────────────────────────────────────
  const tweens: NumTween[] = [];
  const mkTween = (fmt: (v: number) => string): NumTween => {
    const t: NumTween = { cell: new TextCell(fmt(0)), fmt, cur: 0, from: 0, to: 0, t: 1, live: false };
    tweens.push(t);
    return t;
  };
  const mkBar = (withOd: boolean): { el: HTMLElement; fill: HTMLElement; od: HTMLElement | null } => {
    const fill = el('div', { class: 'bs-bar__fill' });
    const od = withOd ? el('div', { class: 'bs-bar__od' }) : null;
    return { el: el('div', { class: 'bs-bar' }, od, fill), fill, od };
  };

  // top speed block
  const tSpeed = mkTween(fmtKt);
  const tBase = mkTween(fmtKt);
  const tOd = mkTween(fmtKt);
  const speedBar = mkBar(true);
  const speedBest = el('span', { class: 'bs-best' }, 'Best');
  speedBest.hidden = true;
  const speedBlock = el('div', { class: 'bs-speed' },
    el('div', { class: 'bs-stat__head' },
      el('span', { class: 'bs-stat__label' }, 'Top speed'), speedBest,
      el('span', { class: 'bs-stat__val' }, el('span', { class: 'sw-num bs-speed__big' }, tSpeed.cell.node), el('small', {}, 'KT'))),
    speedBar.el,
    el('div', { class: 'bs-speed__od' },
      el('span', { class: 'sw-num a' }, tBase.cell.node, ' kt'),
      el('span', { class: 'arrow' }, '→'),
      el('span', { class: 'sw-num b' }, tOd.cell.node, ' kt'),
      el('span', { class: 'tagod' }, 'Overdrive')));

  const mkRow = (label: string, tw: NumTween, extra?: Node): StatRow => {
    const bar = mkBar(false);
    const best = el('span', { class: 'bs-best' }, 'Best');
    best.hidden = true;
    const node = el('div', { class: 'bs-stat' },
      el('div', { class: 'bs-stat__head' }, el('span', { class: 'bs-stat__label' }, label), best,
        el('span', { class: 'bs-stat__val' }, extra, el('span', { class: 'sw-num' }, tw.cell.node))),
      bar.el);
    return { node, fill: bar.fill, best };
  };
  const massText = new TextCell('');
  const tAccel = mkTween(fmtScore);
  const tHandling = mkTween(fmtScore);
  const tArmor = mkTween(fmtScore);
  const tBoost = mkTween(fmtScore);
  const rowAccel = mkRow('Acceleration', tAccel);
  const rowHandling = mkRow('Handling', tHandling);
  const rowArmor = mkRow('Armor mass', tArmor, el('small', { class: 'bs-mass' }, massText.node));
  const rowBoost = mkRow('Boost efficiency', tBoost);

  const stats = el('div', { class: 'sw-panel bs-stats' },
    speedBlock, rowAccel.node, rowHandling.node, rowArmor.node, rowBoost.node);

  // schematic panel: blueprint hull with dimension lines, hull type and race number
  const figGlyphs: HullGlyph[] = BOATS.map((b) => createHullGlyph(glyphKind(b), { blueprint: true }));
  const figG = el('div', { class: 'bs-fig__g' });
  figGlyphs.forEach((g) => { g.setLivery(CHAMPION_GOLD); figG.appendChild(g.el); });
  const dimH = el('div', { class: 'bs-dim bs-dim--h' });
  const dimHText = new TextCell('');
  dimH.appendChild(el('span', { class: 'bs-dim__lab' }, dimHText.node));
  const dimV = el('div', { class: 'bs-dim bs-dim--v' });
  const dimVText = new TextCell('');
  dimV.appendChild(el('span', { class: 'bs-dim__lab' }, dimVText.node));
  const hullText = new TextCell('');
  const hullSpan = el('span', { class: 'bs-hull__name' }, hullText.node);
  const hullBox = el('div', { class: 'bs-hull' }, hullSpan);
  const raceText = new TextCell('');
  const schem = el('div', { class: 'sw-panel sw-panel--flat bs-schem' },
    el('div', { class: 'bs-schem__head' },
      el('span', { class: 'sw-label' }, 'Hull'),
      hullBox,
      el('div', { class: 'bs-plate' }, el('span', { class: 'bs-plate__lab' }, 'No.'), el('span', { class: 'bs-plate__no sw-num' }, raceText.node))),
    el('div', { class: 'bs-fig' }, figG, dimH, dimV));
  wrap.appendChild(el('div', { class: 'bs-col bs-col--r' }, stats, schem));

  // ── carousel ─────────────────────────────────────────────────────────────────
  const cards: HTMLElement[] = [];
  const cardGlyphs: HullGlyph[] = [];
  const cardNames: HTMLElement[] = [];
  const selBracket = el('div', { class: 'bs-sel' });
  const track = el('div', { class: 'bs-track' }, selBracket);
  BOATS.forEach((b, i) => {
    const g = createHullGlyph(glyphKind(b));
    g.setLivery(b.liveries[0]);
    cardGlyphs.push(g);
    const name = el('div', { class: 'bs-card__name' }, cardName(b));
    cardNames.push(name);
    const card = el('div', { class: 'bs-card', style: `--k:${CLASS_VAR[b.cls]};--i:${i}`, role: 'option', aria: { label: `${b.name}, ${b.cls} class`, selected: false } },
      el('div', { class: 'bs-card__body' }),
      el('div', { class: 'bs-card__tick' }),
      el('div', { class: 'bs-card__no' }, pad2(b.roster)),
      el('div', { class: 'bs-card__race' }, `#${b.raceNumber}`),
      el('div', { class: 'bs-card__glyph' }, g.el),
      name);
    // hover is a CSS-only highlight; selection (and hoverBoat) happens on click / tap
    card.addEventListener('click', () => { if (sel !== i) { selectCraft(i, i > sel ? 1 : -1); ctx.sound('tick'); } });
    card.addEventListener('dblclick', () => { if (sel !== i) selectCraft(i, i > sel ? 1 : -1); tryConfirm(); });
    cards.push(card);
    track.appendChild(card);
  });
  const carousel = el('div', { class: 'bs-car', role: 'listbox', aria: { label: 'Craft' } }, track);
  navigable(carousel, {
    left: () => { selectCraft(stepWrap(sel, -1, N), -1); ctx.sound('move'); return true; },
    right: () => { selectCraft(stepWrap(sel, 1, N), 1); ctx.sound('move'); return true; },
    confirm: () => tryConfirm(),
  });
  wrap.appendChild(carousel);

  // ── bottom bar ───────────────────────────────────────────────────────────────
  const confLabel = el('span', { class: 'bs-conf__in' });
  const confBtn = button(confLabel, { variant: 'primary', size: 'lg', onClick: () => tryConfirm(false) }, ctx.sound);
  confBtn.classList.add('bs-conf');
  const bottom = el('div', { class: 'bs-bottom' },
    el('div', { class: 'bs-bottom__l' }, hintBar([
      { kb: '← →', pad: 'D-PAD', label: 'Craft' },
      { kb: 'Q E', pad: 'LB RB', label: 'Livery' },
      { kb: '↑ ↓', pad: 'D-PAD', label: 'Select' },
    ])),
    confBtn);
  wrap.appendChild(bottom);
  const paintConfirm = (locked: boolean): void => {
    while (confLabel.firstChild) confLabel.removeChild(confLabel.firstChild);
    if (locked) {
      confBtn.setAttribute('data-locked', '');
      confLabel.append(icon(ICON_LOCK, 24), 'Locked');
    } else {
      confBtn.removeAttribute('data-locked');
      confLabel.append('Confirm craft', el('span', { class: 'sw-key sw-kb-only' }, 'ENTER'), el('span', { class: 'sw-key sw-pad-only' }, 'A'));
    }
  };

  const perf = createPerfSwitch(ctx);
  perf.el.classList.add('sw-perf--right');
  root.appendChild(perf.el);

  // ── behaviour ────────────────────────────────────────────────────────────────

  function emitHover(): void {
    const b = spec();
    const r = slotReport(slot);
    const key = `${b.id}|${r.livery}|${r.gold}`;
    if (key === lastHover) return;
    lastHover = key;
    ctx.actions.hoverBoat(b.id as BoatId, r.livery, r.gold);
  }

  function setPreview(on: boolean): void {
    if (on === previewOn) return;
    previewOn = on;
    paintPreview();
    ctx.actions.previewMorph(on);
  }
  function paintPreview(): void {
    odBtn.classList.toggle('is-on', previewOn);
    odWrap.classList.toggle('is-on', previewOn);
    odBtn.setAttribute('aria-pressed', String(previewOn));
    odState.textContent = previewOn ? 'ON' : 'OFF';
    info.classList.toggle('is-morph', previewOn);
  }

  function tryConfirm(playSelect = true): void {
    const b = spec();
    if (isLocked(b, unlocks())) {
      ctx.sound('lock');
      retrigger(cards[sel]!, 'sw-shake');
      return;
    }
    if (!gate.tryFire(performance.now())) return;
    if (playSelect) ctx.sound('select');
    const r = slotReport(slot);
    ctx.actions.confirmBoat(b.id as BoatId, r.livery, r.gold);
  }

  function setSlot(next: number): boolean {
    const n = clampSlot(next, slotCount);
    if (n === slot) return false;
    slot = n;
    paintGlyphs();
    paintSlot();
    fitTexts(false);
    emitHover();
    return true;
  }
  function cycleLivery(dir: number): void {
    if (setSlot(cycleSlot(slot, dir, slotCount))) ctx.sound('tick');
  }

  function selectCraft(next: number, dir: number): void {
    const n = wrapIndex(next, N);
    if (n === sel) return;
    const prev = sel;
    sel = n;
    paintCraft(prev, dir, false);
    emitHover();
    // the preview stays on while paging through crafts: the game morphs the newly shown craft
    if (previewOn) ctx.actions.previewMorph(true);
  }

  const squeeze = (node: HTMLElement, k: number): void => { node.style.transform = k < 1 ? `scaleX(${k.toFixed(3)})` : ''; };
  /**
   * Squeeze long strings to their boxes. All layout reads come first, then the writes, so a craft change
   * costs one layout (never per frame). `all` = name + hull name too (craft change), else only the livery name.
   */
  function fitTexts(all: boolean): void {
    const wl = livNameSpan.offsetWidth;
    const wn = all ? nameEl.offsetWidth : 0;
    const wh = all ? hullSpan.offsetWidth : 0;
    const bh = all ? hullBox.clientWidth : 0;
    squeeze(livNameSpan, fitScaleX(wl, 240));
    if (all) {
      squeeze(nameEl, fitScaleX(wn, COL_INNER_W));
      squeeze(hullSpan, fitScaleX(wh, bh));
    }
  }

  /** Craft changed: identity, tagline, locks, stats, schematic, carousel marker. */
  function paintCraft(prev: number, dir: number, instant: boolean): void {
    const b = spec();
    const locked = isLocked(b, unlocks());
    cards[prev]?.classList.remove('is-sel');
    cards[prev]?.setAttribute('aria-selected', 'false');
    cards[sel]!.classList.add('is-sel');
    cards[sel]!.setAttribute('aria-selected', 'true');
    carousel.style.setProperty('--idx', String(sel));
    root.dataset.cls = b.cls;

    rosterNo.set(pad2(b.roster));
    classBadgeEl.className = `sw-badge sw-badge--${b.cls}`;
    classBadgeEl.textContent = b.cls;
    // status badge (locked / champion unlocked)
    while (stateBadge.firstChild) stateBadge.removeChild(stateBadge.firstChild);
    if (b.unlockable) {
      stateBadge.className = `sw-badge bs-badge-state ${locked ? 'sw-badge--locked' : 'sw-badge--gold'}`;
      stateBadge.append(icon(locked ? ICON_LOCK : ICON_STAR, 13), locked ? 'Locked' : 'Unlocked');
      stateBadge.hidden = false;
    } else {
      stateBadge.hidden = true;
    }
    headTitle.set(headerTitle(shownMode, shownCourse, b.cls)); // a championship's length depends on the class
    nameText.set(b.name);
    tagText.set(classTagline(b.cls));
    blurbText.set(b.blurb);
    morphText.set(b.morph);
    lockNote.hidden = !locked;
    unlockedNote.hidden = true;
    info.classList.toggle('is-champ', b.unlockable && !locked);
    feel.hidden = locked;
    feelDamp.set(`${fmtPercent(b.waveDamping)}%`);
    feelSkim.set(`±${Math.round(b.landingToleranceDeg)}°`);
    feelBank.set(`${Math.round(b.maxBankDeg)}°`);
    hullText.set(craftHullLabel(b));
    raceText.set(b.raceNumber);
    dimHText.set(`${fmtMetres(b.length)} m`);
    dimVText.set(`${fmtMetres(b.beam)} m`);
    paintConfirm(locked);
    figGlyphs[prev]?.el.classList.remove('is-on');
    figGlyphs[sel]!.el.classList.add('is-on');

    // schematic dimension lines follow the silhouette bounds
    const bd = GLYPH_BOUNDS[glyphKind(b)];
    const s = FIG_GLYPH_W / 134;
    dimH.style.left = `${(FIG_X + (bd.x0 + 14) * s).toFixed(1)}px`;
    dimH.style.width = `${((bd.x1 - bd.x0) * s).toFixed(1)}px`;
    dimH.style.top = `${(4 + (24 + bd.y) * s + 7).toFixed(1)}px`;
    dimV.style.top = `${(4 + (24 - bd.y) * s).toFixed(1)}px`;
    dimV.style.height = `${(bd.y * 2 * s).toFixed(1)}px`;

    paintStats(b, instant);
    paintChips(b);
    paintGlyphs();
    paintSlot();
    fitTexts(true);
    if (!instant && dir !== 0) {
      // restart the swap animation on all three blocks with a single forced reflow
      const swap = [nameWrap, tagEl, blurbLayer];
      for (const n of swap) n.classList.remove('bs-swap-l', 'bs-swap-r');
      void nameWrap.offsetWidth;
      for (const n of swap) n.classList.add(dir > 0 ? 'bs-swap-r' : 'bs-swap-l');
    }
  }

  function paintStats(b: BoatSpec, instant: boolean): void {
    const t: StatTargets = statTargets(b, scale);
    speedBar.fill.style.setProperty('--v', t.speed.toFixed(4));
    speedBar.od!.style.setProperty('--v', t.overdrive.toFixed(4));
    rowAccel.fill.style.setProperty('--v', t.accel.toFixed(4));
    rowHandling.fill.style.setProperty('--v', t.handling.toFixed(4));
    rowArmor.fill.style.setProperty('--v', t.armor.toFixed(4));
    rowBoost.fill.style.setProperty('--v', t.boost.toFixed(4));
    const best = (k: StatKey): boolean => isRosterBest(b, k, BOATS);
    speedBest.hidden = !best('baseKt');
    rowAccel.best.hidden = !best('accel');
    rowHandling.best.hidden = !best('handling');
    rowArmor.best.hidden = !best('armor');
    rowBoost.best.hidden = !best('boostEff');
    massText.set(`${fmtMass(b.mass)} kg`);
    const fast = instant || reduced;
    const go = (tw: NumTween, to: number): void => {
      tw.from = fast ? to : tw.cur;
      tw.to = to;
      tw.t = fast ? 1 : 0;
      tw.live = !fast;
      if (fast) { tw.cur = to; tw.cell.set(tw.fmt(to)); }
    };
    go(tSpeed, b.baseKt); go(tBase, b.baseKt); go(tOd, b.overdriveKt);
    go(tAccel, b.accel); go(tHandling, b.handling); go(tArmor, b.armor); go(tBoost, b.boostEff);
    if (!fast) startFrame();
  }

  function startFrame(): void {
    if (stopFrame) return;
    stopFrame = ctx.frame((dt) => {
      let any = false;
      for (const tw of tweens) {
        if (!tw.live) continue;
        tw.t = Math.min(1, tw.t + dt / TWEEN_SECONDS);
        tw.cur = lerpNum(tw.from, tw.to, easeOutCubic(tw.t));
        tw.cell.set(tw.fmt(tw.cur));
        if (tw.t >= 1) { tw.live = false; tw.cur = tw.to; tw.cell.set(tw.fmt(tw.to)); } else any = true;
      }
      if (!any) endFrame();
    });
  }
  function endFrame(): void {
    if (stopFrame) { stopFrame(); stopFrame = null; }
  }

  /** Craft changed: the three stock chips take this craft's colours (the gold chip is craft independent). */
  function paintChips(b: BoatSpec): void {
    for (let k = 0; k < 3; k++) {
      const l = b.liveries[k]!;
      const w = chipWraps[k]!;
      w.style.setProperty('--c1', l.primary);
      w.style.setProperty('--c2', l.secondary);
      w.style.setProperty('--c3', l.accent);
      w.setAttribute('aria-label', l.name);
    }
    chipWraps[3]!.setAttribute('aria-label', CHAMPION_GOLD.name);
  }

  /** Re-skin the carousel glyphs, only when the livery slot actually changed (or on open). */
  function paintGlyphs(): void {
    if (glyphSlot === slot) return;
    glyphSlot = slot;
    const gold = slot >= 3;
    for (let i = 0; i < N; i++) {
      cardGlyphs[i]!.setLivery(gold ? CHAMPION_GOLD : BOATS[i]!.liveries[Math.min(slot, 2)]!, gold);
    }
  }

  /** Selected-chip marker, livery name and counter. */
  function paintSlot(): void {
    chipWraps.forEach((w, k) => {
      w.classList.toggle('is-sel', k === slot);
      w.setAttribute('aria-checked', String(k === slot));
    });
    const l = currentLivery();
    livName.set(l.name);
    livDot.style.setProperty('--glow', l.glow);
    livCount.set(`${Math.min(slot, slotCount - 1) + 1} / ${slotCount}`);
  }

  function fitCardNames(): void {
    if (fitted) return;
    fitted = true;
    cardNames.forEach((n) => {
      const k = fitScaleX(n.scrollWidth, CARD_W - 18, 0.7);
      if (k < 1) { n.style.transformOrigin = '0 50%'; n.style.transform = `scaleX(${k.toFixed(3)})`; }
    });
  }

  // ── screen interface ─────────────────────────────────────────────────────────
  return {
    el: root,
    show({ mode, trackId, boat, livery, courseLabel }) {
      reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      endFrame();
      if (previewOn) setPreview(false);
      slotCount = liverySlotCount(unlocks().goldLivery);
      chipWraps[3]!.hidden = slotCount < 4;
      slot = clampSlot(livery, slotCount);
      const idx = BOATS.findIndex((b) => b.id === boat);
      const prev = sel;
      sel = idx >= 0 ? idx : 0;
      shownMode = mode;
      shownCourse = courseLabel ?? TRACK_BY_ID[trackId]?.name ?? '';
      // entrance: bars and carousel marker spring in from empty
      root.classList.add('is-reset');
      for (const r of [rowAccel, rowHandling, rowArmor, rowBoost]) r.fill.style.setProperty('--v', '0');
      speedBar.fill.style.setProperty('--v', '0');
      speedBar.od!.style.setProperty('--v', '0');
      cards.forEach((c, i) => {
        const b = BOATS[i]!;
        const locked = isLocked(b, unlocks());
        c.classList.remove('is-sel');
        c.classList.toggle('is-locked', locked);
        c.classList.toggle('is-champ', b.unlockable && !locked);
        c.setAttribute('aria-label', `${b.name}, ${b.cls} class${locked ? ', locked' : ''}`);
        c.querySelector('.bs-card__lock')?.remove();
        c.querySelector('.bs-card__star')?.remove();
        const race = c.querySelector<HTMLElement>('.bs-card__race');
        if (race) race.hidden = locked;
        if (locked) c.appendChild(el('div', { class: 'bs-card__lock' }, icon(ICON_LOCK, 17)));
        else if (b.unlockable) c.appendChild(el('div', { class: 'bs-card__star' }, icon(ICON_STAR, 13)));
      });
      void root.offsetWidth; // single forced reflow per open so the transitions restart from empty
      root.classList.remove('is-reset');
      fitCardNames();
      glyphSlot = -1;
      cardGlyphs.forEach((g, i) => g.setMuted(isLocked(BOATS[i]!, unlocks())));
      paintCraft(prev, 0, true);
      lastHover = '';
      gate.reset();
      emitHover();
    },
    hide() {
      if (previewOn) setPreview(false);
      endFrame();
    },
    onNav(nav) {
      switch (nav) {
        case 'tabLeft': cycleLivery(-1); return true;
        case 'tabRight': cycleLivery(1); return true;
        case 'morph': setPreview(!previewOn); ctx.sound('select'); return true;
        case 'start': tryConfirm(); return true;
        default: return false;
      }
    },
    defaultFocus() { return carousel; },
    dispose() {
      endFrame();
      perf.dispose();
      root.remove();
    },
  };
}

