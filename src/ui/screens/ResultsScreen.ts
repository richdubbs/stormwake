/**
 * Results / podium screen. The game's podium camera orbits the winning boat in 3D behind this UI, so the
 * centre stays clear: a left column (header, finishing position, medal stamp, times) and a right column
 * (12-row standings, or a run summary for solo events, plus the championship reward), buttons bottom right.
 *
 * Pure view logic lives in ../art/resultsLogic.ts (unit tested); medal art in ../art/medals.ts.
 */
import type { ChampionshipView, Medal, RaceResults } from '../../core/types';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import { MEDAL_CSS, createMedalArt } from '../art/medals';
import {
  ArmGate, MEDAL_NAME, champItems, ofLabel, UNLOCK_SUB, UNLOCK_TITLE, buttonPlan, champRowHeight, fmtMargin, headerText,
  heroIsPosition, isSolo, kickerParts, lapView, medalFor, photoFinishView, pilotView, playerRank, positionView, rankChampionship,
  netButtonPlan, netStatusText, resultsKind, rewardView, ringsView, roundPips, secretsView, standingViews, standingsRowHeight,
  timeView, SECRETS_LABEL,
  type ButtonPlan, type ChampItem, type NetButtonPlan, type NetResultAction, type RewardView, type RowView, type SecretsView,
} from '../art/resultsLogic';
import type { NetResultsView } from '../../net/uiTypes';
import { lockOpenArt, phantomArt, shutterArt, stopwatchArt, trophyArt } from '../art/resultsArt';
import { button, hintBar } from '../kit/controls';
import { TextCell, clear, el, fmtTime } from '../kit/dom';
import type { ResultsScreen, UIContext } from '../types';

const ARM_MS = 3000;

export const RESULTS_CSS = /* css */ `
.rs { --rs-edge: var(--sw-cyan); --rs-glow: var(--sw-cyan-glow); --rs-row: 34px;
  --rs-gold: ${MEDAL_CSS.gold.chrome}; --rs-silver: ${MEDAL_CSS.silver.chrome}; --rs-bronze: ${MEDAL_CSS.bronze.chrome};
  --rs-plain: linear-gradient(180deg,#ffffff 0%,#c9f3ff 40%,#5fd3ef 62%,#bff1ff 100%);
  --rs-dnf: linear-gradient(180deg,#ffd9df 0%,#ff6f86 45%,#c4163a 62%,#ff9aab 100%);
  --rs-chrome: var(--rs-plain); }
.rs[data-tier="gold"] { --rs-edge: ${MEDAL_CSS.gold.edge}; --rs-glow: ${MEDAL_CSS.gold.glow}; --rs-chrome: var(--rs-gold); }
.rs[data-tier="silver"] { --rs-edge: ${MEDAL_CSS.silver.edge}; --rs-glow: ${MEDAL_CSS.silver.glow}; --rs-chrome: var(--rs-silver); }
.rs[data-tier="bronze"] { --rs-edge: ${MEDAL_CSS.bronze.edge}; --rs-glow: ${MEDAL_CSS.bronze.glow}; --rs-chrome: var(--rs-bronze); }
.rs[data-tier="dnf"] { --rs-edge: var(--sw-crimson); --rs-glow: rgba(255,42,75,.5); --rs-chrome: var(--rs-dnf); }

/* ── entrance vocabulary: fill 'backwards' so hover/focus transforms keep working afterwards ── */
@keyframes rs-in-left { from { transform: translateX(-46px); opacity: 0; } }
@keyframes rs-in-right { from { transform: translateX(46px); opacity: 0; } }
@keyframes rs-in-up { from { transform: translateY(26px); opacity: 0; } }
@keyframes rs-slam { 0% { transform: scale(2.7) rotate(-18deg); opacity: 0; } 52% { transform: scale(.9) rotate(-5deg); opacity: 1; }
  74% { transform: scale(1.05) rotate(-3deg); } 100% { transform: scale(1) rotate(-4deg); opacity: 1; } }
@keyframes rs-shock { 0% { transform: scale(.55); opacity: .95; } 100% { transform: scale(1.9); opacity: 0; } }
@keyframes rs-sheen { 0%, 52% { transform: translateX(-64px); } 100% { transform: translateX(250px); } }
@keyframes rs-glint { 0%, 100% { opacity: 0; transform: scale(.2) rotate(0deg); } 12% { opacity: 1; transform: scale(1) rotate(45deg); } 30% { opacity: 0; transform: scale(.3) rotate(90deg); } }
@keyframes rs-flash { 0% { opacity: .95; } 100% { opacity: 0; } }
@keyframes rs-spin { to { transform: rotate(360deg); } }
@keyframes rs-fall { 0% { transform: translateY(-14px) rotate(0deg); opacity: 0; } 12% { opacity: 1; } 100% { transform: translateY(190px) rotate(300deg); opacity: 0; } }
@keyframes rs-arm { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@keyframes rs-flicker { 0%, 100% { opacity: 1; } 46% { opacity: 1; } 50% { opacity: .55; } 54% { opacity: 1; } 78% { opacity: .8; } }

/* ── left column ── */
.rs-left { position: absolute; left: var(--sw-safe); top: 28px; width: 392px; display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.rs-left > .sw-panel { width: 100%; }
.rs-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; width: max-content; max-width: 660px; }
.rs-title { position: relative; padding: 8px 32px 9px 16px; border-left: 4px solid var(--sw-cyan);
  background: linear-gradient(100deg, rgba(5,12,20,.92), rgba(5,12,20,.66));
  clip-path: polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%); animation: rs-in-left .45s var(--sw-ease-out) backwards; }
.rs-kicker { font-size: 13px; letter-spacing: .18em; color: var(--sw-dim); text-transform: uppercase; white-space: nowrap; }
.rs-h1 { margin: 2px 0 0; font-size: 42px; line-height: .98; font-weight: 800; text-transform: uppercase; letter-spacing: .03em; text-shadow: 0 2px 0 rgba(0,0,0,.5); }
.rs[data-kind="failed"] .rs-title { border-left-color: #ff7a90; background: linear-gradient(100deg, rgba(170,12,38,.96), rgba(96,6,24,.9)); animation: rs-in-left .45s var(--sw-ease-out) backwards, rs-flicker 1.1s linear .4s 1; }
.rs[data-mode="slalom"] .rs-h1, .rs[data-mode="gauntlet"] .rs-h1 { font-size: 38px; white-space: nowrap; }
.rs[data-kind="failed"] .rs-kicker { color: #ffc2cb; }
.rs[data-kind="failed"] .rs-h1 { font-size: 31px; line-height: 1.02; max-width: 470px; text-wrap: balance; }

.rs-photo { position: relative; display: flex; align-items: center; gap: 10px; padding: 7px 24px 7px 14px; color: #1b1100; overflow: hidden;
  background: linear-gradient(180deg, #ffd466, #ff9f0a); clip-path: polygon(14px 0, 100% 0, calc(100% - 14px) 100%, 0 100%);
  animation: rs-in-left .45s var(--sw-ease-out) .18s backwards; }
.rs-photo__t { font-size: 25px; line-height: 1; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; }
.rs-photo__m { font-family: var(--sw-mono); font-style: normal; font-size: 13px; font-weight: 800; letter-spacing: .02em; margin-top: 2px; }
.rs-photo::before { content: ""; position: absolute; inset: 0; background: #fff; opacity: 0; animation: rs-flash .6s ease-out .55s 1 backwards; }
.rs-photo::after { content: ""; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.7) 50%, transparent 65%); transform: translateX(-120%); animation: sw-shine 2.4s var(--sw-ease-out) 1s infinite; }

.rs-card { padding: 14px 18px 16px; animation: rs-in-left .5s var(--sw-ease-out) .08s backwards; --edge: var(--rs-edge); }
.rs-hero { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 176px; }
.rs-pos { display: flex; align-items: flex-start; line-height: .84; font-weight: 900; transform-origin: 0 60%; animation: sw-pop .6s var(--sw-ease-out) .28s backwards; }
.rs-pos__num, .rs-pos__suf { background: var(--rs-chrome); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; }
.rs-pos__num { font-size: 116px; padding: 6px 8px 4px 0; letter-spacing: -.02em; filter: drop-shadow(0 3px 0 rgba(0,0,0,.5)) drop-shadow(0 0 14px var(--rs-glow)); }
.rs-pos__suf { font-size: 38px; padding: 12px 4px 4px 0; filter: drop-shadow(0 2px 0 rgba(0,0,0,.5)); }
.rs-pos.is-gold { --rs-chrome: var(--rs-gold); --rs-glow: ${MEDAL_CSS.gold.glow}; }
.rs-pos.is-silver { --rs-chrome: var(--rs-silver); --rs-glow: ${MEDAL_CSS.silver.glow}; }
.rs-pos.is-bronze { --rs-chrome: var(--rs-bronze); --rs-glow: ${MEDAL_CSS.bronze.glow}; }
.rs-pos.is-plain { --rs-chrome: var(--rs-plain); --rs-glow: var(--sw-cyan-glow); }
.rs-pos.is-dnf { --rs-chrome: var(--rs-dnf); --rs-glow: rgba(255,42,75,.5); }
.rs-pos.is-dnf .rs-pos__num { font-size: 92px; }
.rs-pos.is-na .rs-pos__num { font-size: 56px; padding: 22px 6px 4px 0; }
.rs-of { margin-top: 2px; font-size: 14px; letter-spacing: .16em; text-transform: uppercase; color: var(--sw-dim); }

.rs-stamp { position: relative; flex: none; width: var(--w, 132px); transform: rotate(-4deg); transform-origin: 50% 42%;
  filter: drop-shadow(0 6px 8px rgba(0,0,0,.55)) drop-shadow(0 0 16px var(--rs-glow)); animation: rs-slam .56s cubic-bezier(.2,1.1,.3,1) .62s backwards; }
.rs-stamp svg { display: block; width: 100%; height: auto; overflow: visible; }
.rs-stamp__ring { position: absolute; left: 50%; top: 61%; width: 150px; height: 150px; margin: -75px 0 0 -75px; border-radius: 50%;
  border: 3px solid var(--rs-edge); opacity: 0; animation: rs-shock .6s ease-out .92s backwards; pointer-events: none; }
.rs-stamp__label { margin: -4px auto 0; width: max-content; padding: 3px 14px; font-size: 14px; font-weight: 800; letter-spacing: .14em; color: #1d1203; text-transform: uppercase;
  background: var(--rs-chrome); clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%); }
.sw-medal__sheen { animation: rs-sheen 3.8s ease-in-out 1.5s 4; }
.sw-medal__glint { opacity: 0; transform-box: fill-box; transform-origin: center; animation: rs-glint 2.8s ease-in-out 1.3s 4; }
.rs-nomedal { display: flex; flex-direction: column; align-items: flex-end; text-align: right; gap: 3px; max-width: 150px; opacity: .92; animation: rs-in-right .5s var(--sw-ease-out) .5s backwards; }
.rs-nomedal__t { font-size: 20px; letter-spacing: .1em; color: var(--sw-dim); }
.rs-nomedal__s { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--sw-dim); line-height: 1.25; }

.rs-rule { height: 1px; margin: 10px 0 11px; background: linear-gradient(90deg, rgba(130,225,255,.55), rgba(130,225,255,.06)); }
.rs-timeblock { display: flex; flex-direction: column; gap: 2px; animation: rs-in-left .45s var(--sw-ease-out) .5s backwards; }
.rs-timeline { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; }
.rs-time { font-size: 46px; line-height: 1.05; color: #fff; text-shadow: 0 2px 0 rgba(0,0,0,.5), 0 0 16px rgba(25,227,255,.25); }
.rs-time.is-long { font-size: 38px; }
.rs-time.is-dnf { color: #ffb3bf; text-shadow: none; }
.rs-new { position: relative; overflow: hidden; flex: none; animation: sw-pop .5s var(--sw-ease-out) .95s backwards; }
.rs-new::after { content: ""; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.85) 50%, transparent 65%); transform: translateX(-120%); animation: sw-shine 2.2s var(--sw-ease-out) 1.2s infinite; }
.rs-sub { font-size: 14px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); }
.rs-sub b { font-family: var(--sw-mono); font-style: normal; font-weight: 700; letter-spacing: 0; color: var(--sw-ink); }
.rs-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.rs-chip { display: inline-flex; align-items: center; gap: 8px; height: 26px; padding: 0 12px 0 10px; font-size: 14px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-ink);
  background: rgba(120,170,200,.16); border-left: 3px solid var(--sw-cyan); }
.rs-chip b { font-family: var(--sw-mono); font-style: normal; font-weight: 800; letter-spacing: 0; }
.rs-chip--bad { border-left-color: var(--sw-crimson); background: rgba(255,42,75,.16); } .rs-chip--bad b { color: #ff7d92; }
.rs-chip--secret { border-left-color: var(--sw-gold); background: rgba(255,208,0,.14); } .rs-chip--secret b { color: #ffe680; }
.rs-chip--secret.is-new { background: rgba(255,208,0,.28); }

.rs-lap { position: relative; display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 12px; padding: 8px 12px; color: #d6b8ff;
  background: linear-gradient(90deg, rgba(138,92,255,.28), rgba(138,92,255,.06)); border-left: 3px solid var(--sw-violet); animation: rs-in-left .45s var(--sw-ease-out) .62s backwards; }
.rs-lap__top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; }
.rs-lap__label { font-size: 13px; letter-spacing: .16em; text-transform: uppercase; color: #c9a8ff; white-space: nowrap; }
.rs-lap__row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 12px; }
.rs-lap__time { font-size: 30px; line-height: 1.05; color: #fff; }
.rs-lap__note { font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); white-space: nowrap; }
.rs-flare { position: relative; display: inline-flex; align-items: center; flex: none; height: 28px; padding: 0 16px 0 14px; font-size: 15px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: #1d1100; overflow: hidden; white-space: nowrap;
  background: linear-gradient(180deg, #ffe680, #ffb21a); clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%); animation: sw-pop .5s var(--sw-ease-out) 1.05s backwards, sw-pulse-scale 1.4s ease-in-out 1.6s infinite; }
.rs-flare::after { content: ""; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.9) 50%, transparent 65%); transform: translateX(-120%); animation: sw-shine 1.8s var(--sw-ease-out) 1.4s infinite; }

/* solo hero: big medal beside the final time */
.rs-solo { display: flex; align-items: center; gap: 16px; min-height: 196px; }
.rs-solo__info { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.rs-solo__medal { font-size: 46px; line-height: 1; letter-spacing: .04em; padding-right: 6px; background: var(--rs-chrome); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 2px 0 rgba(0,0,0,.5)) drop-shadow(0 0 12px var(--rs-glow)); }
.rs-solo.is-empty { justify-content: center; min-height: 140px; }
.rs-solo.is-empty .rs-nomedal { align-items: center; text-align: center; max-width: none; }
.rs-solo.is-empty .rs-nomedal__t { font-size: 30px; }
.rs-solo.is-empty .rs-nomedal__s { font-size: 14px; }

/* ── compact variant of the left card + header (championship layouts) ── */
.rs[data-champ="1"] .rs-h1 { font-size: 34px; }
.rs[data-champ="1"] .rs-head { flex-wrap: nowrap; align-items: flex-start; max-width: none; }
.rs[data-champ="1"] .rs-photo { padding: 5px 22px 5px 12px; }
.rs[data-champ="1"] .rs-photo__t { font-size: 21px; }
.rs[data-champ="1"] .rs-photo svg { width: 26px; height: 26px; }
.rs[data-champ="1"] .rs-hints { left: 430px; padding: 6px 10px; }
.rs[data-champ="1"] .sw-hints { gap: 10px; }
.rs[data-champ="1"] .rs-title { padding: 6px 32px 7px 16px; }
.rs[data-champ="1"] .rs-card { padding: 10px 16px 12px; }
.rs[data-champ="1"] .rs-hero { min-height: 0; }
.rs[data-champ="1"] .rs-pos__num { font-size: 76px; padding: 4px 6px 2px 0; }
.rs[data-champ="1"] .rs-pos.is-dnf .rs-pos__num { font-size: 62px; }
.rs[data-champ="1"] .rs-pos.is-na .rs-pos__num { font-size: 40px; padding: 14px 6px 2px 0; }
.rs[data-champ="1"] .rs-pos__suf { font-size: 28px; padding: 8px 2px 2px 0; }
.rs[data-champ="1"] .rs-of { font-size: 13px; }
.rs[data-champ="1"] .rs-rule { margin: 8px 0 8px; }
.rs-cmp { display: flex; align-items: center; gap: 10px; min-height: 32px; animation: rs-in-left .45s var(--sw-ease-out) .5s backwards; }
.rs-cmp + .rs-cmp { margin-top: 6px; animation-delay: .6s; }
.rs-cmp__k { flex: none; width: 106px; font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); white-space: nowrap; }
.rs-cmp__v { font-size: 24px; line-height: 1; color: #fff; text-shadow: 0 2px 0 rgba(0,0,0,.5); }
.rs-cmp__v.is-dnf { color: #ffb3bf; text-shadow: none; }
.rs-cmp--lap { padding-left: 8px; margin-left: -2px; border-left: 3px solid var(--sw-violet); }
.rs-cmp--lap .rs-cmp__k { color: #c9a8ff; width: 98px; }
.rs-cmp .rs-flare { height: 24px; font-size: 13px; letter-spacing: .08em; padding: 0 12px 0 10px; margin-left: auto; }
.rs-cmp .rs-new { height: 22px; font-size: 13px; letter-spacing: .1em; margin-left: auto; }

/* ── championship panel (left) ── */
.rs-champ { padding: 8px 14px 10px; --edge: var(--sw-amber); animation: rs-in-left .5s var(--sw-ease-out) .3s backwards; }
.rs-champ.is-gold { --edge: var(--sw-gold); }
.rs-champ__title { font-size: 13px; letter-spacing: .14em; text-transform: uppercase; color: var(--sw-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rs-champ__round { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 6px; }
.rs-champ__round h2 { font-size: 24px; letter-spacing: .06em; }
.rs-pips { display: flex; gap: 5px; }
.rs-pip { width: 16px; height: 8px; background: rgba(120,170,200,.28); clip-path: polygon(3px 0, 100% 0, calc(100% - 3px) 100%, 0 100%); }
.rs-pip.is-done { background: linear-gradient(180deg, #ffe680, #ffb21a); box-shadow: 0 0 8px rgba(255,178,26,.6); }
.rs-crow { position: relative; display: grid; grid-template-columns: 30px minmax(0,1fr) auto; align-items: center; gap: 10px; height: var(--ch, 28px); padding: 0 10px 0 8px;
  background: rgba(120,170,200,.07); animation: rs-in-left .4s var(--sw-ease-out) backwards; animation-delay: calc(.42s + var(--i, 0) * 40ms); }
.rs-crow:nth-child(even) { background: rgba(120,170,200,.12); }
.rs-crow--more { grid-template-columns: 1fr; justify-items: center; background: transparent; box-shadow: none; }
.rs-crow--more span { font-size: 14px; letter-spacing: .14em; text-transform: uppercase; color: var(--sw-dim); }
.rs-crow__bar { position: absolute; left: 0; bottom: 0; height: 2px; width: 100%; transform: scaleX(var(--f, 0)); transform-origin: left; background: rgba(255,178,26,.55); }
.rs-crow__rank { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 15px; color: var(--sw-dim); text-align: center; }
.rs-crow__name { font-size: 17px; letter-spacing: .06em; text-transform: uppercase; white-space: nowrap; min-width: 0; display: flex; align-items: center; gap: 8px; }
.rs-crow__pts { font-size: 16px; color: var(--sw-ink); min-width: 74px; text-align: right; }
.rs-crow__pts small { font-size: 13px; color: var(--sw-dim); margin-left: 4px; font-weight: 700; }
.rs-crow.is-you { z-index: 1; background: linear-gradient(90deg, rgba(8,74,96,.86), rgba(8,60,80,.7)); box-shadow: inset 0 0 0 1.5px var(--sw-cyan), 0 0 14px var(--sw-cyan-glow); }
.rs-crow.is-you .rs-crow__rank { color: #fff; }
.rs-crow.is-you .rs-crow__bar { background: var(--sw-cyan); }
.rs-crow[data-rank="1"] .rs-crow__rank { color: var(--sw-gold); }
.rs-tag { display: inline-flex; align-items: center; height: 19px; padding: 0 8px; font-size: 13px; font-weight: 800; letter-spacing: .14em; color: #021018; background: var(--sw-cyan);
  clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%); flex: none; }

/* ── right column ── */
.rs-right { position: absolute; right: var(--sw-safe); top: 78px; width: 548px; display: flex; flex-direction: column; gap: 10px; }
.rs-table { padding: 8px 10px 10px; --edge: var(--sw-cyan); animation: rs-in-right .5s var(--sw-ease-out) .14s backwards; }
.rs-ph { display: flex; align-items: baseline; justify-content: space-between; height: 30px; padding: 2px 6px 0; }
.rs-ph h2 { font-size: 21px; letter-spacing: .08em; }
.rs-cols, .rs-row__in { display: grid; grid-template-columns: 30px 6px 108px minmax(0,1fr) 80px 72px 76px; column-gap: 5px; align-items: center; }
.rs-cols { height: 22px; padding: 0 4px; white-space: nowrap; font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--sw-dim); border-bottom: 1px solid rgba(130,225,255,.35); }
.rs-cols span:nth-child(n+5) { text-align: right; }
.rs-cols span:first-child { text-align: center; }
.rs-rows { padding-top: 3px; }
.rs-row { height: var(--rs-row); animation: rs-in-right .42s var(--sw-ease-out) backwards; animation-delay: calc(.34s + var(--i, 0) * 42ms); }
.rs-row__in { height: 100%; padding: 0 4px; background: rgba(120,170,200,.075); border-bottom: 1px solid rgba(4,10,16,.45); transition: transform .18s var(--sw-ease-spring); }
.rs-row:nth-child(even) .rs-row__in { background: rgba(120,170,200,.13); }
.rs-c-pos { height: calc(var(--rs-row) - 10px); display: flex; align-items: center; justify-content: center; background: rgba(160,200,225,.18); color: var(--sw-ink);
  clip-path: polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%); }
.rs-c-pos b { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 15px; }
.rs-row[data-tier="gold"] .rs-c-pos { background: ${MEDAL_CSS.gold.chrome}; color: #2b1a00; }
.rs-row[data-tier="silver"] .rs-c-pos { background: ${MEDAL_CSS.silver.chrome}; color: #1a232d; }
.rs-row[data-tier="bronze"] .rs-c-pos { background: ${MEDAL_CSS.bronze.chrome}; color: #2c1306; }
.rs-c-chip { width: 6px; height: calc(var(--rs-row) - 12px); background: var(--chip, #fff); box-shadow: 0 0 8px var(--chip, #fff); }
.rs-c-pilot { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 16px; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; }
.rs-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.rs-c-craft { font-size: 13px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: #c4dbea; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rs-c-lap, .rs-c-time, .rs-c-gap { font-size: 14px; text-align: right; white-space: nowrap; }
.rs-c-lap { color: #c4dbea; }
.rs-c-lap.is-fl { color: #d3b3ff; text-shadow: 0 0 10px rgba(138,92,255,.7); }
.rs-c-lap.is-fl::before { content: ""; display: inline-block; width: 6px; height: 6px; margin-right: 5px; background: var(--sw-violet); transform: rotate(45deg); box-shadow: 0 0 6px var(--sw-violet); }
.rs-c-time { color: var(--sw-ink); }
.rs-c-gap { color: #c4dbea; }
.rs-row.is-dnf .rs-c-time { color: #ff7d92; }
.rs-row.is-dnf .rs-c-gap, .rs-row.is-dnf .rs-c-lap, .rs-row.is-dnf .rs-c-craft { opacity: .8; font-style: italic; }
.rs-row.is-dnf .rs-c-pilot { opacity: .9; }
.rs-row.is-you { z-index: 2; position: relative; }
.rs-row.is-you .rs-row__in { background: linear-gradient(90deg, rgba(8,74,96,.86), rgba(8,60,80,.7)); box-shadow: inset 0 0 0 1.5px var(--sw-cyan), 0 0 16px var(--sw-cyan-glow); border-bottom-color: transparent; }
.rs-row.is-you .rs-c-pilot, .rs-row.is-you .rs-c-time { color: #fff; }
.rs-row.is-you .rs-c-craft, .rs-row.is-you .rs-c-gap, .rs-row.is-you .rs-c-lap { color: #f2fbff; }
.rs-row.is-you .rs-c-lap.is-fl { color: #f0e4ff; }

/* solo summary panel */
.rs-sum { padding: 12px 18px 14px; --edge: var(--rs-edge); animation: rs-in-right .5s var(--sw-ease-out) .14s backwards; }
.rs-sum__row { display: grid; grid-template-columns: 150px 1fr; align-items: center; gap: 14px; min-height: 52px; padding: 6px 4px; border-bottom: 1px solid rgba(130,225,255,.16);
  animation: rs-in-right .42s var(--sw-ease-out) backwards; animation-delay: calc(.34s + var(--i, 0) * 80ms); }
.rs-sum__row:last-child { border-bottom: 0; }
.rs-sum__k { font-size: 14px; letter-spacing: .16em; text-transform: uppercase; color: #c4dbea; }
.rs-sum__v { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 28px; color: #fff; min-width: 0; }
.rs-sum__v small { font-size: 14px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); font-family: var(--sw-display); font-style: italic; font-weight: 700; }
.rs-sum__v.is-bad { color: #ff9aab; }
.rs-sum__row--final { min-height: 64px; background: linear-gradient(90deg, rgba(25,227,255,.16), transparent); }
.rs-sum__row--final .rs-sum__v { font-size: 40px; }
.rs-gauge { display: flex; gap: 3px; width: 100%; }
.rs-gauge i { flex: 1 1 0; height: 14px; background: linear-gradient(180deg, #7df4ff, #19b6d6); clip-path: polygon(3px 0, 100% 0, calc(100% - 3px) 100%, 0 100%); }
.rs-gauge i.is-miss { background: rgba(255,42,75,.5); }
.rs-ringline { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.rs-ringline__top { display: flex; align-items: baseline; gap: 10px; }
.rs-medalrow { display: flex; align-items: center; gap: 12px; }
.rs-medalrow .sw-medal { filter: drop-shadow(0 2px 4px rgba(0,0,0,.5)); }
.rs-medalrow__t { font-size: 26px; letter-spacing: .08em; text-transform: uppercase; background: var(--rs-chrome); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; padding-right: 4px; }

/* championship reward (right) */
.rs-reward { position: relative; padding: 8px 16px 10px; --edge: var(--sw-silver); animation: rs-in-right .5s var(--sw-ease-out) .7s backwards; overflow: hidden; }
.rs-reward.is-champion { --edge: var(--sw-gold); }
.rs-reward > * { position: relative; z-index: 1; }
.rs-reward__rays { position: absolute !important; z-index: 0 !important; left: -90px; top: -150px; width: 400px; height: 400px; border-radius: 50%; pointer-events: none;
  background: repeating-conic-gradient(from 0deg, rgba(255,208,0,.26) 0deg 7deg, transparent 7deg 20deg);
  -webkit-mask-image: radial-gradient(circle, #000 12%, transparent 66%); mask-image: radial-gradient(circle, #000 12%, transparent 66%); animation: rs-spin 18s linear infinite; }
.rs-confetti { position: absolute !important; inset: 0; z-index: 2 !important; pointer-events: none; overflow: hidden; }
.rs-confetti i { position: absolute; top: 0; left: calc(var(--x) * 1%); width: 7px; height: 11px; background: var(--c); opacity: 0; animation: rs-fall 2.6s ease-in calc(.9s + var(--d) * 1s) 3 backwards; }
.rs-champrow { display: flex; align-items: center; gap: 14px; }
.rs-champrow svg { flex: none; filter: drop-shadow(0 0 10px rgba(255,208,0,.55)); animation: sw-pop .6s var(--sw-ease-out) .9s backwards; }
.rs-champrow__t { font-size: 38px; line-height: 1; letter-spacing: .06em; text-transform: uppercase; background: var(--rs-gold); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 2px 0 rgba(0,0,0,.5)) drop-shadow(0 0 12px rgba(255,208,0,.45)); padding-right: 6px; }
.rs-reward.is-complete .rs-champrow__t { font-size: 25px; background-image: var(--rs-silver); filter: drop-shadow(0 2px 0 rgba(0,0,0,.5)); }
.rs-champrow__s { font-size: 14px; letter-spacing: .16em; text-transform: uppercase; color: var(--sw-dim); margin-top: 3px; }
.rs-unlock { position: relative; display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 14px; margin-top: 8px; padding: 8px 12px 8px 10px;
  background: linear-gradient(90deg, rgba(255,208,0,.22), rgba(138,92,255,.16) 55%, rgba(25,227,255,.1)); border-left: 4px solid var(--sw-gold);
  animation: rs-in-right .5s var(--sw-ease-out) .9s backwards; }
.rs-reward:not(.is-champion):not(.is-complete) .rs-unlock { margin-top: 0; }
.rs-unlock__art { position: relative; display: flex; align-items: center; justify-content: center; width: 132px; height: 61px; filter: drop-shadow(0 0 10px rgba(255,208,0,.5)); }
.rs-unlock__art::before { content: ""; position: absolute; inset: -14px -10px; border-radius: 50%; background: radial-gradient(closest-side, rgba(255,226,120,.55), rgba(255,208,0,0)); opacity: 0; z-index: -1; animation: sw-pulse 2.4s ease-in-out 1.2s 6; }
.rs-unlock__lock { position: absolute; left: -6px; top: -8px; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; color: #1c1300;
  background: var(--rs-gold); border-radius: 50%; box-shadow: 0 0 12px rgba(255,208,0,.7); animation: sw-pop .5s var(--sw-ease-out) 1s backwards; }
.rs-unlock__lock::after { content: ""; position: absolute; inset: -2px; border-radius: 50%; border: 3px solid var(--sw-gold); opacity: 0; animation: rs-shock .6s ease-out 1s backwards; }
.rs-unlock__badge { height: 19px; margin-bottom: 4px; font-size: 13px; animation: sw-pulse 1.3s ease-in-out 1.6s infinite; }
.rs-unlock__t { font-size: 22px; line-height: 1; letter-spacing: .05em; text-transform: uppercase; background: linear-gradient(90deg,#ffd000,#fff3b0 30%,#c7a2ff 58%,#6defff 82%,#ffd000);
  -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; padding-right: 4px; white-space: nowrap; }
.rs-unlock__s { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 14px; letter-spacing: .06em; text-transform: uppercase; color: var(--sw-ink); white-space: nowrap; }
.rs-swatch { flex: none; width: 16px; height: 16px; border-radius: 50%; background: conic-gradient(from 30deg, #ffd000, #fff1b8, #8a5cff, #19e3ff, #ffd000); box-shadow: 0 0 8px rgba(255,208,0,.7); }

@media (prefers-reduced-motion: reduce) { .rs, .rs * { animation-delay: 0s !important; } }

/* ── buttons + hints ── */
.rs-actions { position: absolute; right: var(--sw-safe); bottom: var(--sw-safe); display: flex; align-items: center; gap: 10px; }
.rs-act { animation: rs-in-up .4s var(--sw-ease-out) backwards; animation-delay: calc(.98s + var(--i, 0) * 70ms); }
.rs-act .sw-btn { font-size: 19px; letter-spacing: .06em; padding: 0 20px; min-height: 48px; white-space: nowrap; }
.rs-act .sw-btn--primary { min-height: 52px; font-size: 21px; padding: 0 26px; }
.rs-swap { display: grid; justify-items: center; }
.rs-swap > span { grid-area: 1 / 1; }
.rs-swap > .rs-swap__b { visibility: hidden; }
.sw-btn.is-armed .rs-swap__a { visibility: hidden; }
.sw-btn.is-armed .rs-swap__b { visibility: visible; }
.sw-btn.is-armed { --edge: #ffd3da; color: #fff; animation: sw-pulse-scale .5s ease-in-out infinite; }
.sw-btn.is-armed::before { background: linear-gradient(180deg, #e0213f, #8f0e27); }
.rs-armbar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: #fff; transform-origin: left; transform: scaleX(0); pointer-events: none; }
.sw-btn.is-armed .rs-armbar { animation: rs-arm ${ARM_MS}ms linear forwards; }
.rs-hints .sw-key { font-size: 13px; }
.rs-netstatus { position: absolute; right: var(--sw-safe); bottom: calc(var(--sw-safe) + 62px); max-width: 548px; padding: 4px 14px; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; text-align: right;
  color: var(--sw-ink); background: rgba(5,10,17,.78); border-right: 3px solid var(--sw-cyan); }
.rs-netstatus:empty { display: none; }
.rs-act .sw-btn[aria-pressed="true"] { --edge: #b8ffda; color: #02180d; }
.rs-act .sw-btn[aria-pressed="true"]::before { background: linear-gradient(180deg, #7dffc0, #17c877); }
.rs.is-committed .rs-actions { opacity: .45; transition: opacity .15s; }
.rs.is-committed .rs-actions .sw-btn { pointer-events: none; filter: saturate(.35); transform: none; }
.rs-hints { position: absolute; left: var(--sw-safe); bottom: 38px; padding: 6px 14px 6px 12px; background: rgba(5,10,17,.62); border-left: 3px solid var(--sw-cyan); animation: rs-in-up .4s var(--sw-ease-out) 1.2s backwards; }
`;

type Rec = { newLap: boolean; newTotal: boolean };

const div = (cls: string, ...kids: (Node | string | false | null | undefined)[]): HTMLElement => el('div', { class: cls }, ...kids);
const span = (cls: string, ...kids: (Node | string | false | null | undefined)[]): HTMLElement => el('span', { class: cls }, ...kids);

export function createResultsScreen(ctx: UIContext): ResultsScreen {
  ctx.addStyle('results', RESULTS_CSS);
  const root = el('div', { class: 'sw-screen rs' });
  const timers = new Set<number>();
  const gate = new ArmGate(ARM_MS);
  let primary: HTMLElement | null = null;
  let armedBtn: HTMLElement | null = null;
  let armTimer = 0;
  let committed = false; // an action fired: ignore every further activation until the next show()/hide()

  const later = (fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  };
  const clearTimers = (): void => { for (const t of timers) window.clearTimeout(t); timers.clear(); };
  const disarm = (): void => {
    gate.disarm();
    armedBtn?.classList.remove('is-armed');
    armedBtn = null;
    if (armTimer) { window.clearTimeout(armTimer); timers.delete(armTimer); armTimer = 0; }
  };

  const setCommitted = (on: boolean): void => {
    committed = on;
    root.classList.toggle('is-committed', on);
    if (on) root.setAttribute('aria-busy', 'true'); else root.removeAttribute('aria-busy');
  };

  const fire = (action: ButtonPlan['action']): void => {
    if (committed) return;
    setCommitted(true); // dim the buttons: the game is leaving this screen (it may take a moment)
    ctx.actions[action]();
  };

  // ── online results ───────────────────────────────────────────────────────────
  let netView: NetResultsView | null = null;
  const netButtons = new Map<NetResultAction, { btn: HTMLButtonElement; label: TextCell }>();
  const netStatus = new TextCell('');

  /** Only LEAVE locks the screen: ready, rematch and back-to-lobby keep the player here until the app moves on. */
  const fireNet = (action: NetResultAction): void => {
    const net = ctx.multiplayer;
    if (committed || !net || !netView) return;
    if (action === 'rematch') net.setReady(!netView.myReady);
    else if (action === 'startRematch') net.startRace();
    else if (action === 'toLobby') net.returnToLobby();
    else { setCommitted(true); net.leaveMatch(); }
  };

  const paintNetButtons = (v: NetResultsView): void => {
    netStatus.set(netStatusText(v));
    for (const p of netButtonPlan(v)) {
      const node = netButtons.get(p.action);
      if (!node) continue;
      node.label.set(p.label);
      if (p.enabled) node.btn.removeAttribute('data-locked'); else node.btn.setAttribute('data-locked', '');
      if (p.pressed !== undefined) node.btn.setAttribute('aria-pressed', String(p.pressed));
    }
  };

  const buildNetActions = (plan: NetButtonPlan[]): HTMLElement => {
    const wrap = div('rs-actions');
    primary = null;
    netButtons.clear();
    plan.forEach((p, i) => {
      const label = new TextCell(p.label);
      const btn = button(el('span', {}, label.node), {
        variant: p.variant === 'default' ? undefined : p.variant,
        onClick: () => fireNet(p.action),
      }, ctx.sound);
      btn.dataset.action = p.action;
      netButtons.set(p.action, { btn, label });
      const cell = div('rs-act', btn);
      cell.style.setProperty('--i', String(i));
      wrap.appendChild(cell);
      if (p.variant === 'primary') primary = btn;
    });
    return wrap;
  };

  // ── pieces ──────────────────────────────────────────────────────────────────

  const medalStamp = (medal: Medal, size: number, label: boolean): HTMLElement => {
    const s = el('div', { class: 'rs-stamp', data: { medal }, style: `--w:${size}px` },
      div('rs-stamp__ring'), createMedalArt(medal, { size }),
      label && div('rs-stamp__label', `${MEDAL_NAME[medal]} MEDAL`));
    return s;
  };

  const noMedal = (r: RaceResults): HTMLElement => {
    const kind = resultsKind(r);
    const why = kind === 'failed' ? 'Beat the checkpoint clock' : kind === 'race' ? 'Top 3 takes the podium' : 'Beat the par times';
    return div('rs-nomedal', span('rs-nomedal__t', 'NO MEDAL'), span('rs-nomedal__s', why));
  };

  const newBadge = (text: string): HTMLElement => span('sw-badge sw-badge--gold rs-new', text);

  /** The course's hidden routes found so far, or null when it has none. Read from the profile, so it is final when shown. */
  const secretsOf = (r: RaceResults): SecretsView | null => {
    const track = r.config.trackId;
    const store = ctx.settings;
    return secretsView(store.secretTotal(track), store.secretsFound(track).length, store.freshSecrets(track).length);
  };

  const secretsChip = (v: SecretsView): HTMLElement =>
    div(`rs-chip rs-chip--secret${v.fresh > 0 ? ' is-new' : ''}`, `${SECRETS_LABEL} `, el('b', { text: v.count }),
      v.fresh > 0 && el('b', { text: v.freshText }));

  const buildHead = (r: RaceResults, ch: ChampionshipView | null): HTMLElement => {
    const track = TRACK_BY_ID[r.config.trackId];
    const title = div('rs-title',
      div('rs-kicker', kickerParts(r, track.name, ch).join('  ·  ')),
      el('h1', { class: 'rs-h1', text: headerText(r) }));
    const head = div('rs-head', title);
    const photo = photoFinishView(r);
    if (photo) {
      head.appendChild(div('rs-photo', shutterArt(32),
        div('', div('rs-photo__t', 'PHOTO FINISH'),
          photo.margin !== null && div('rs-photo__m', `${photo.won ? 'WON' : 'LOST'} BY ${fmtMargin(photo.margin)}`))));
    }
    return head;
  };

  const buildLap = (r: RaceResults, rec: Rec): HTMLElement | null => {
    const lap = lapView(r);
    if (!lap) return null;
    return div('rs-lap', stopwatchArt(32),
      div('rs-lap__body',
        div('rs-lap__top', span('rs-lap__label', 'FASTEST LAP'), rec.newLap && span('rs-flare', 'NEW RECORD')),
        div('rs-lap__row', span('rs-lap__time sw-num', lap.time), lap.raceFastest && span('rs-lap__note', 'Race fastest'))));
  };

  /** Championship layouts are short on height: time and lap collapse to two one-line rows. */
  const buildCompactRows = (r: RaceResults, rec: Rec): HTMLElement[] => {
    const tv = timeView(r);
    const lap = lapView(r);
    const out: HTMLElement[] = [
      div('rs-cmp', span('rs-cmp__k', 'TOTAL TIME'), span(`rs-cmp__v sw-num${tv.dnf ? ' is-dnf' : ''}`, tv.total), rec.newTotal && newBadge('NEW BEST')),
    ];
    if (lap) out.push(div('rs-cmp rs-cmp--lap', span('rs-cmp__k', 'FASTEST LAP'), span('rs-cmp__v sw-num', lap.time), rec.newLap && span('rs-flare', 'NEW RECORD')));
    return out;
  };

  const buildCard = (r: RaceResults, rec: Rec, compact: boolean): HTMLElement => {
    const card = el('div', { class: 'sw-panel sw-panel--clear rs-card' });
    const tv = timeView(r);
    const medal = medalFor(r);
    const rings = ringsView(r);
    const best = ctx.settings.record(r.config.trackId, r.config.mode);
    const bestLine = !rec.newTotal && best.bestTotal > 0 && !tv.dnf
      ? div('rs-sub', 'TRACK BEST ', el('b', { text: fmtTime(best.bestTotal) })) : null;

    if (!heroIsPosition(r)) {
      // Solo event: the medal is the hero here. Times, rings and records live in the run summary, so every
      // fact is shown once.
      const info = medal
        ? div('rs-solo__info', div('sw-label', 'MEDAL AWARDED'), span('rs-solo__medal', MEDAL_NAME[medal]))
        : noMedal(r);
      card.appendChild(div(`rs-solo${medal ? '' : ' is-empty'}`, medal && medalStamp(medal, 150, false), info));
      return card;
    }

    const pv = positionView(r);
    const pos = div(`rs-pos is-${pv.tier}${pv.valid ? '' : ' is-na'}`, span('rs-pos__num', pv.num), pv.suffix !== '' && span('rs-pos__suf', pv.suffix));
    const hero = div('rs-hero', div('', pos, div('rs-of', ofLabel(pv))),
      medal ? medalStamp(medal, compact ? 84 : 132, !compact) : noMedal(r));
    card.appendChild(hero);
    card.appendChild(div('rs-rule'));
    if (compact) {
      for (const row of buildCompactRows(r, rec)) card.appendChild(row);
      return card;
    }
    const chips: HTMLElement[] = [];
    if (rings) chips.push(div('rs-chip', 'RINGS ', el('b', { text: `${rings.passed}/${rings.total}` })));
    if (tv.penalty) chips.push(div('rs-chip rs-chip--bad', el('b', { text: tv.penalty }), ' PENALTIES'));
    const secrets = secretsOf(r);
    if (secrets) chips.push(secretsChip(secrets));
    card.appendChild(div('rs-timeblock',
      div('sw-label', 'TOTAL TIME'),
      div('rs-timeline', span(`rs-time sw-num${tv.dnf ? ' is-dnf' : ''}${tv.total.length >= 9 ? ' is-long' : ''}`, tv.total), rec.newTotal && newBadge('NEW BEST')),
      chips.length > 0 && div('rs-chips', ...chips),
      bestLine));
    const lap = buildLap(r, rec);
    if (lap) { card.appendChild(div('rs-rule')); card.appendChild(lap); }
    return card;
  };

  const buildTable = (r: RaceResults): HTMLElement => {
    const rows = standingViews(r.standings);
    const list = div('rs-rows');
    rows.forEach((v, i) => list.appendChild(buildRow(v, i)));
    return el('div', { class: 'sw-panel sw-panel--clear rs-table' },
      div('rs-ph', el('h2', { class: 'sw-h3', text: 'FINAL STANDINGS' }), span('sw-label', `${rows.length} RACERS`)),
      div('rs-cols', span('', 'POS'), span(''), span('', 'PILOT'), span('', 'CRAFT'), span('', 'BEST LAP'), span('', 'TIME'), span('', 'GAP')),
      list);
  };

  const buildRow = (v: RowView, i: number): HTMLElement => {
    const row = el('div', { class: `rs-row${v.isPlayer ? ' is-you' : ''}${v.dnf ? ' is-dnf' : ''}`, data: { tier: v.tier }, style: `--i:${i}` },
      div('rs-row__in',
        span('rs-c-pos', el('b', { text: String(v.pos) })),
        span('rs-c-chip'),
        span('rs-c-pilot', v.pilot !== '' && span('rs-name', v.pilot), v.tag && span('rs-tag', 'YOU')),
        span('rs-c-craft', v.craft),
        span(`rs-c-lap sw-num${v.fastestLap ? ' is-fl' : ''}`, v.bestLap),
        span('rs-c-time sw-num', v.time),
        span('rs-c-gap sw-num', v.gap)));
    (row.querySelector('.rs-c-chip') as HTMLElement).style.setProperty('--chip', v.color);
    return row;
  };

  const buildSummary = (r: RaceResults, rec: Rec): HTMLElement => {
    const tv = timeView(r);
    const rings = ringsView(r);
    const best = ctx.settings.record(r.config.trackId, r.config.mode);
    let i = 0;
    const row = (cls: string, k: string, v: Node): HTMLElement => {
      const e = div(`rs-sum__row ${cls}`, div('rs-sum__k', k), v);
      e.style.setProperty('--i', String(i++));
      return e;
    };
    const panel = el('div', { class: 'sw-panel sw-panel--clear rs-sum' },
      div('rs-ph', el('h2', { class: 'sw-h3', text: 'RUN SUMMARY' }), span('sw-label', r.config.mode === 'slalom' ? 'RING SLALOM' : r.config.mode === 'gauntlet' ? 'HAZARD GAUNTLET' : 'TIME TRIAL')));
    if (tv.raw) panel.appendChild(row('', 'RUN TIME', div('rs-sum__v sw-num', tv.raw)));
    if (tv.penalty) {
      const missed = rings ? rings.missed : 0;
      panel.appendChild(row('', 'PENALTIES', div('rs-sum__v is-bad sw-num', tv.penalty, missed > 0 && el('small', { text: `${missed} MISSED ${missed === 1 ? 'RING' : 'RINGS'}` }))));
    }
    panel.appendChild(row('rs-sum__row--final', 'FINAL TIME',
      div(`rs-sum__v sw-num${tv.dnf ? ' is-bad' : ''}`, tv.total, rec.newTotal && newBadge('NEW BEST'))));
    if (rings) {
      const gauge = div('rs-gauge');
      for (let k = 0; k < rings.total; k++) gauge.appendChild(el('i', { class: k < rings.passed ? '' : 'is-miss' }));
      panel.appendChild(row('', 'RINGS', div('rs-ringline',
        div('rs-ringline__top', span('rs-sum__v sw-num', `${rings.passed} / ${rings.total}`), el('small', { class: 'rs-sub', text: `${rings.pct}% THREADED` })), gauge)));
    }
    const secrets = secretsOf(r);
    if (secrets) {
      panel.appendChild(row('', SECRETS_LABEL, div('rs-sum__v sw-num', secrets.count,
        secrets.fresh > 0 && el('small', { text: secrets.freshText }))));
    }
    const flags: Node[] = [];
    if (rec.newTotal) flags.push(span('rs-flare', 'NEW BEST TIME'));
    if (rec.newLap) flags.push(span('rs-flare', 'NEW LAP RECORD'));
    if (flags.length === 0 && best.bestTotal > 0) flags.push(div('rs-sum__v sw-num', fmtTime(best.bestTotal), el('small', { text: 'TRACK BEST' })));
    if (flags.length === 0) flags.push(el('small', { class: 'rs-sub', text: 'NO RECORD SET' }));
    panel.appendChild(row('', 'RECORDS', div('rs-sum__v', ...flags)));
    return panel;
  };

  const buildChamp = (ch: ChampionshipView, items: ChampItem[]): HTMLElement => {
    const rh = champRowHeight(items.length);
    const pips = roundPips(ch.round, ch.rounds, ch.complete);
    const panel = el('div', { class: `sw-panel sw-panel--flat sw-panel--clear rs-champ${ch.complete && ch.playerWon ? ' is-gold' : ''}` },
      div('rs-champ__title', ch.title),
      div('rs-champ__round', el('h2', { class: 'sw-h3', text: `ROUND ${ch.round} / ${ch.rounds}` }),
        div('rs-pips', ...pips.map((p) => div(`rs-pip${p === 'done' ? ' is-done' : ''}`)))));
    items.forEach((item, i) => {
      let r: HTMLElement;
      if (item.kind === 'more') {
        r = div('rs-crow rs-crow--more', span('', `… ${item.count} more`));
      } else {
        const c = item.row;
        const pv = pilotView(c);
        r = div(`rs-crow${c.isPlayer ? ' is-you' : ''}`,
          span('rs-crow__rank sw-num', String(c.rank)),
          span('rs-crow__name', pv.name !== '' && span('rs-name', pv.name), pv.tag && span('rs-tag', 'YOU')),
          span('rs-crow__pts sw-num', String(c.points), el('small', { text: 'PTS' })),
          span('rs-crow__bar'));
        r.dataset.rank = String(c.rank);
        r.style.setProperty('--f', c.frac.toFixed(3));
      }
      r.style.setProperty('--i', String(i));
      r.style.setProperty('--ch', `${rh}px`);
      panel.appendChild(r);
    });
    return panel;
  };

  const CONFETTI = ['#ffd000', '#fff1b8', '#8a5cff', '#19e3ff', '#ff2a4b', '#27e08f'];
  const buildReward = (view: RewardView): HTMLElement | null => {
    if (view.kind === 'none' && !view.unlock) return null;
    const champion = view.kind === 'champion';
    const panel = el('div', { class: `sw-panel sw-panel--flat sw-panel--clear rs-reward is-${view.kind}` });
    if (champion || view.unlock) {
      panel.appendChild(div('rs-reward__rays'));
      const conf = div('rs-confetti');
      for (let k = 0; k < 18; k++) {
        const c = el('i');
        c.style.setProperty('--x', String(((k * 37 + 11) % 97) + 1));
        c.style.setProperty('--d', (((k * 13) % 10) / 10).toFixed(2));
        c.style.setProperty('--c', CONFETTI[k % CONFETTI.length]!);
        conf.appendChild(c);
      }
      panel.appendChild(conf);
    }
    if (view.kind !== 'none') {
      panel.appendChild(div('rs-champrow', trophyArt(champion ? 56 : 44, !champion),
        div('', div('rs-champrow__t', view.headline), view.sub !== '' && div('rs-champrow__s', view.sub))));
    }
    if (view.unlock) {
      panel.appendChild(div('rs-unlock',
        div('rs-unlock__art', phantomArt(132), div('rs-unlock__lock', lockOpenArt(20))),
        div('', span('sw-badge sw-badge--gold rs-unlock__badge', 'NEW UNLOCK'),
          div('rs-unlock__t', UNLOCK_TITLE),
          div('rs-unlock__s', span('rs-swatch'), `+ ${UNLOCK_SUB}`))));
    }
    return panel;
  };

  const buildActions = (plan: ButtonPlan[]): HTMLElement => {
    const wrap = div('rs-actions');
    primary = null;
    plan.forEach((p, i) => {
      let content: string | Node = p.label;
      if (p.arm) {
        content = span('rs-swap', span('rs-swap__a', p.label), span('rs-swap__b', 'CONFIRM?'));
      }
      const btn = button(content, {
        variant: p.variant === 'default' ? undefined : p.variant,
        onClick: () => {
          if (!p.arm) { fire(p.action); return; }
          if (committed) return;
          const pressed = gate.press(performance.now());
          if (pressed === 'ignored') return; // double tap right after arming: stay armed
          if (pressed === 'armed') {
            btn.classList.add('is-armed');
            armedBtn = btn;
            const bar = btn.querySelector<HTMLElement>('.rs-armbar');
            if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; }
            armTimer = later(disarm, ARM_MS);
          } else {
            disarm();
            fire(p.action);
          }
        },
      }, ctx.sound);
      if (p.arm) btn.appendChild(span('rs-armbar'));
      btn.dataset.action = p.action;
      const cell = div('rs-act', btn);
      cell.style.setProperty('--i', String(i));
      wrap.appendChild(cell);
      if (p.variant === 'primary') primary = btn;
    });
    return wrap;
  };

  // ── build ───────────────────────────────────────────────────────────────────

  const build = (r: RaceResults, ch: ChampionshipView | null, rec: Rec, net: NetResultsView | null = null): void => {
    netView = net;
    netButtons.clear();
    clear(root);
    clearTimers();
    disarm();
    setCommitted(false);
    const medal = medalFor(r);
    const pv = positionView(r);
    const kind = resultsKind(r);
    root.dataset.kind = kind;
    root.dataset.tier = medal ?? (pv.tier === 'dnf' ? 'dnf' : 'plain');
    root.dataset.mode = r.config.mode;
    root.dataset.champ = ch ? '1' : '0';
    root.style.setProperty('--rs-row', `${standingsRowHeight(ch)}px`);

    const ranked = ch ? rankChampionship(ch.table) : [];
    const left = div('rs-left', buildHead(r, ch), buildCard(r, rec, ch !== null));
    if (ch) left.appendChild(buildChamp(ch, champItems(ranked)));
    const right = div('rs-right', isSolo(r) ? buildSummary(r, rec) : buildTable(r));
    const reward = buildReward(rewardView(ch, playerRank(ranked)));
    if (reward) right.appendChild(reward);
    root.append(
      left, right, net ? buildNetActions(netButtonPlan(net)) : buildActions(buttonPlan(ch)),
      div('rs-hints', hintBar([
        { kb: '← →', pad: 'D-PAD', label: 'Select' },
        { kb: 'ENTER', pad: 'A', label: 'Confirm' },
      ])));
    if (net) {
      root.appendChild(el('div', { class: 'rs-netstatus', role: 'status', aria: { live: 'polite' } }, netStatus.node));
      paintNetButtons(net);
    }
  };

  return {
    el: root,
    show(results, championship, records) { build(results, championship, records); },
    // the arcade layout with no records and no championship
    showNet(results, view) { build(results, null, { newLap: false, newTotal: false }, view); },
    updateNet(view) {
      if (!netView) return;
      // a new role (host left, host changed) changes the button set; anything else is updated in place
      const sameButtons = netButtonPlan(view).map((p) => p.action).join() === [...netButtons.keys()].join();
      netView = view;
      if (!sameButtons) {
        root.querySelector('.rs-actions')?.replaceWith(buildNetActions(netButtonPlan(view)));
        ctx.focus(primary);
      }
      paintNetButtons(view);
    },
    hide() { clearTimers(); disarm(); }, // 'committed' stays until the next show(): a hidden screen must never fire twice
    onNav(nav) {
      // Moving away (or backing out) cancels a pending ABANDON arm. 'confirm' is the second press itself and
      // 'start' trails every Enter press (InputManager emits it after 'confirm'), so neither may disarm.
      if (armedBtn !== null && (nav === 'up' || nav === 'down' || nav === 'left' || nav === 'right' || nav === 'back')) disarm();
      return false;
    },
    defaultFocus: () => primary,
    dispose() { clearTimers(); clear(root); root.remove(); },
  };
}

