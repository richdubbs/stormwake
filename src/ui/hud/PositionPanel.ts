/**
 * HUD top-left: oversized metallic position badge (4th / 12) with an elastic pop on every change, the lap
 * counter, the current lap time, the total race time and the best lap. Solo modes drop the badge and enlarge
 * the timers. update() compares against cached integers (ms, position, lap) and writes the DOM only on change.
 */
import { AttrCell, ClassCell, el, ordinalSuffix, retrigger } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import type { HudModel } from '../../core/types';
import { cellSpan, ensureKit, layeredText } from './partsAKit';
import { clampLap, clampPosition, fmtClockMs, medalOf, positionTrend, toMs } from './partsALogic';

const CSS = /* css */ `
.hA-pos { position: absolute; left: var(--sw-safe, 32px); top: var(--sw-safe, 32px); display: flex; flex-direction: column; align-items: flex-start; pointer-events: none; }

/* ── position badge ── */
.hA-bwrap { position: relative; z-index: 2; }
.hA-badge { --cut: 22px; --bw: 2.5px; display: flex; align-items: center; gap: 4px; min-height: 124px; padding: 0 30px 0 12px; transform-origin: 10% 30%;
  --edge-bg: linear-gradient(135deg, #d4f4ff, #3d7d99 48%, #bfeaff);
  --fill: linear-gradient(160deg, rgba(10,22,34,.90), rgba(3,9,15,.86));
  --lt-fill: linear-gradient(180deg, #ffffff 0%, #e4f1f9 43%, #8fa9bd 52%, #d6e6f1 100%); --lt-g: rgba(25,227,255,.38); }
.hA-badge[data-rank="1"] { --edge-bg: linear-gradient(135deg, #fff7c2, #ffd000 38%, #9a6b00 62%, #ffe680);
  --fill: linear-gradient(160deg, rgba(46,32,3,.92), rgba(12,8,0,.88));
  --lt-fill: linear-gradient(180deg, #fffbe0 0%, #ffe45c 40%, #cf9300 52%, #ffd651 100%); --lt-g: rgba(255,196,0,.55); }
.hA-badge[data-rank="2"] { --edge-bg: linear-gradient(135deg, #ffffff, #9fb2c4 40%, #6c7f91 62%, #edf4fa);
  --fill: linear-gradient(160deg, rgba(28,38,50,.92), rgba(7,11,17,.88));
  --lt-fill: linear-gradient(180deg, #ffffff 0%, #e8f0f7 42%, #94a8bb 52%, #dfe9f2 100%); --lt-g: rgba(200,220,240,.45); }
.hA-badge[data-rank="3"] { --edge-bg: linear-gradient(135deg, #ffd9b0, #d98a4a 40%, #7d3f10 62%, #f2b27a);
  --fill: linear-gradient(160deg, rgba(44,22,6,.92), rgba(12,6,1,.88));
  --lt-fill: linear-gradient(180deg, #ffe6cc 0%, #f4aa68 40%, #b05f1c 52%, #e99a56 100%); --lt-g: rgba(255,140,60,.5); }
.hA-badge__num { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 116px; letter-spacing: -.03em; --lt-sw: 10px; --lt-gr: 20px; }
.hA-badge__side { align-self: stretch; display: flex; flex-direction: column; justify-content: space-between; padding: 16px 0 18px; margin-left: -4px; }
.hA-badge__suf { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 40px; --lt-sw: 6px; --lt-gr: 10px; }
.hA-badge__of { font-family: var(--sw-display); font-style: italic; font-weight: 800; font-size: 28px; letter-spacing: .02em; --lt-sw: 5px; --lt-gr: 8px;
  --lt-fill: linear-gradient(180deg, #f0f8ff, #a9c2d4); --lt-g: rgba(0,0,0,.5); }
.hA-badge__fx { position: absolute; inset: 0; opacity: 0; pointer-events: none; }
.hA-badge__sheen { position: absolute; top: 0; bottom: 0; left: 0; width: 70px; opacity: 0; pointer-events: none;
  background: linear-gradient(100deg, transparent 0%, rgba(255,255,255,.42) 50%, transparent 100%); transform: translateX(-90px) skewX(-20deg); }
.hA-badge:not([data-rank="n"]) .hA-badge__sheen { animation: hA-sheen 4.6s ease-in-out 1s infinite; }

.hA-delta { position: absolute; left: calc(100% + 10px); top: 12px; display: flex; align-items: center; gap: 5px; opacity: 0; pointer-events: none;
  font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 26px; text-shadow: 0 2px 0 rgba(0,0,0,.7), 0 0 10px rgba(0,0,0,.8); }
.hA-delta::before { content: ""; width: 18px; height: 16px; background: currentColor; }
.hA-bwrap.hA-gain .hA-delta { color: #4dffa6; animation: hA-delta-up 1.7s ease-out both; }
.hA-bwrap.hA-gain .hA-delta::before { clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.hA-bwrap.hA-loss .hA-delta { color: #ff4d68; animation: hA-delta-down 1.7s ease-out both; }
.hA-bwrap.hA-loss .hA-delta::before { clip-path: polygon(0 0, 100% 0, 50% 100%); }
.hA-bwrap.hA-gain .hA-badge { animation: hA-elastic .95s linear both; }
.hA-bwrap.hA-loss .hA-badge { animation: hA-elastic-loss .8s linear both; }
.hA-bwrap.hA-gain .hA-badge__fx { background: linear-gradient(0deg, rgba(64,255,158,.85), rgba(64,255,158,0) 78%); animation: hA-fx-up .95s ease-out both; }
.hA-bwrap.hA-loss .hA-badge__fx { background: linear-gradient(180deg, rgba(255,42,75,.85), rgba(255,42,75,0) 78%); animation: hA-fx-down .8s ease-out both; }

/* ── lap + timers ── */
.hA-info { --cut: 12px; margin-top: 10px; min-width: 244px; padding: 9px 18px 10px 17px; display: flex; flex-direction: column; gap: 2px; }
.hA-lapline { display: flex; align-items: baseline; gap: 9px; padding-bottom: 6px; margin-bottom: 3px; border-bottom: 1px solid rgba(130,225,255,.24); transform-origin: 0 60%; }
.hA-info .hA-lbl { color: #b4cfe2; }
.hA-lapline .hA-lbl { font-size: 15px; letter-spacing: .2em; color: var(--sw-cyan); }
.hA-lapno { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 28px; line-height: 1; color: #fff; text-shadow: 0 2px 0 rgba(0,0,0,.7), 0 0 10px rgba(0,0,0,.8); display: inline-block; transform-origin: 40% 60%; }
.hA-lapof { font-family: var(--sw-mono); font-style: normal; font-weight: 700; font-size: 18px; color: #b4cfe2; text-shadow: 0 1px 0 rgba(0,0,0,.7); }
.hA-row { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; transform-origin: 0 60%; }
.hA-v { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-variant-numeric: tabular-nums; letter-spacing: 0; text-align: right; min-width: 9ch; contain: layout style;
  text-shadow: 0 1px 0 rgba(0,0,0,.75), 0 0 9px rgba(0,0,0,.85); transition: opacity .3s; }
.hA-v--lap { font-size: 32px; line-height: 1.12; color: #fff; }
.hA-v--tot { font-size: 21px; line-height: 1.2; color: #dcecf7; }
.hA-v--best { font-size: 16px; line-height: 1.3; color: #b4cfe2; font-weight: 700; }
.hA-row--best { margin-top: 2px; }
.hA-pos.is-grid .hA-v { opacity: .5; }

.hA-pos.is-solo .hA-bwrap { display: none; }
.hA-pos.is-solo .hA-info { margin-top: 0; padding: 11px 20px 12px 19px; }
.hA-pos.is-solo .hA-row--tot, .hA-pos.is-solo .hA-row--best { display: none; }
.hA-pos.is-solo .hA-v--lap { font-size: 44px; line-height: 1.1; }
.hA-pos.is-solo .hA-row .hA-lbl { font-size: 14px; }

.hA-bump { animation: hA-bump .5s cubic-bezier(.2,1.5,.4,1) both; }

@keyframes hA-elastic { 0% { transform: scale(1); } 13% { transform: scale(1.3) rotate(-2.5deg); } 32% { transform: scale(.86) rotate(1.2deg); } 50% { transform: scale(1.15); }
  68% { transform: scale(.96); } 84% { transform: scale(1.035); } 100% { transform: scale(1); } }
@keyframes hA-elastic-loss { 0% { transform: scale(1); } 14% { transform: scale(.8) translateX(-6px); } 30% { transform: scale(1.07) translateX(7px); } 46% { transform: scale(.96) translateX(-4px); }
  62% { transform: scale(1.02) translateX(3px); } 80% { transform: scale(.995); } 100% { transform: scale(1); } }
@keyframes hA-fx-up { 0% { opacity: 0; transform: translateY(55%); } 14% { opacity: 1; } 100% { opacity: 0; transform: translateY(-40%); } }
@keyframes hA-fx-down { 0% { opacity: 0; transform: translateY(-55%); } 14% { opacity: 1; } 100% { opacity: 0; transform: translateY(45%); } }
@keyframes hA-delta-up { 0% { opacity: 0; transform: translateY(14px) scale(.6); } 14% { opacity: 1; transform: translateY(0) scale(1.2); } 26% { transform: scale(1); } 72% { opacity: 1; transform: translateY(-4px); } 100% { opacity: 0; transform: translateY(-16px); } }
@keyframes hA-delta-down { 0% { opacity: 0; transform: translateY(-14px) scale(.6); } 14% { opacity: 1; transform: translateY(0) scale(1.2); } 26% { transform: scale(1); } 72% { opacity: 1; transform: translateY(4px); } 100% { opacity: 0; transform: translateY(16px); } }
@keyframes hA-sheen { 0%, 58% { opacity: 0; transform: translateX(-90px) skewX(-20deg); } 64% { opacity: 1; } 84% { opacity: .9; } 100% { opacity: 0; transform: translateX(300px) skewX(-20deg); } }
@keyframes hA-bump { 0% { transform: scale(1.6); } 60% { transform: scale(.94); } 100% { transform: scale(1); } }
`;

const RANK = ['n', '1', '2', '3'] as const;

export function createPositionPanel(ctx: UIContext): HudPart {
  ensureKit(ctx);
  ctx.addStyle('hudA-pos', CSS);

  // badge
  const numLT = layeredText('hA-badge__num', '1');
  const sufLT = layeredText('hA-badge__suf', 'st');
  const ofLT = layeredText('hA-badge__of', '/ 1');
  const fx = el('div', { class: 'hA-badge__fx' });
  const sheen = el('div', { class: 'hA-badge__sheen' });
  const badge = el('div', { class: 'hA-plate hA-badge', data: { rank: 'n' } }, fx, sheen, numLT.el,
    el('div', { class: 'hA-badge__side' }, sufLT.el, ofLT.el));
  const delta = cellSpan('hA-delta__n', '');
  const deltaEl = el('div', { class: 'hA-delta' }, delta.el);
  const bwrap = el('div', { class: 'hA-bwrap' }, badge, deltaEl);

  // lap + timers
  const lapNo = cellSpan('hA-lapno', '1');
  const lapOf = cellSpan('hA-lapof', '3');
  const lapLine = el('div', { class: 'hA-lapline' }, el('span', { class: 'hA-lbl' }, 'LAP'), lapNo.el,
    el('span', { class: 'hA-lapof' }, '/ ', lapOf.el));
  const lapT = cellSpan('hA-v hA-v--lap', '0:00.000');
  const totT = cellSpan('hA-v hA-v--tot', '0:00.000');
  const bestT = cellSpan('hA-v hA-v--best', '0:00.000');
  const lapLbl = cellSpan('hA-lbl', 'LAP TIME');
  const rowLap = el('div', { class: 'hA-row' }, lapLbl.el, lapT.el);
  const rowTot = el('div', { class: 'hA-row hA-row--tot' }, el('span', { class: 'hA-lbl' }, 'TOTAL'), totT.el);
  const rowBest = el('div', { class: 'hA-row hA-row--best hA-off' }, el('span', { class: 'hA-lbl' }, 'BEST LAP'), bestT.el);
  const info = el('div', { class: 'hA-plate hA-info' }, lapLine, rowLap, rowTot, rowBest);

  const root = el('div', { class: 'hA-pos', aria: { hidden: 'true' } }, bwrap, info);

  const soloCell = new ClassCell(root, 'is-solo');
  const gridCell = new ClassCell(root, 'is-grid');
  const lapOffCell = new ClassCell(lapLine, 'hA-off');
  const bestOffCell = new ClassCell(rowBest, 'hA-off');
  const rankCell = new AttrCell(badge, 'data-rank');

  let lastPos = 0;
  let lastTotal = 0;
  let lastLap = 0;
  let lastLapCount = 0;
  let lastLapMs = -1;
  let lastTotMs = -1;
  let lastBestMs = -1;

  function resetAnim(): void {
    bwrap.classList.remove('hA-gain', 'hA-loss');
    lapNo.el.classList.remove('hA-bump');
    rowBest.classList.remove('hA-bump');
  }

  return {
    el: root,
    start() {
      lastPos = 0; lastTotal = 0; lastLap = 0; lastLapCount = 0;
      lastLapMs = -1; lastTotMs = -1; lastBestMs = -1;
      resetAnim();
    },
    update(m: HudModel) {
      const solo = m.racerCount <= 1;
      soloCell.set(solo);
      lapLbl.cell.set(solo && m.lapCount <= 1 ? 'TIME' : 'LAP TIME');
      gridCell.set(m.phase === 'countdown' || m.phase === 'grid');

      if (!solo) {
        const pos = clampPosition(m.position, m.racerCount);
        const total = m.racerCount | 0;
        if (pos !== lastPos) {
          const trend = positionTrend(lastPos, pos);
          numLT.set(String(pos));
          sufLT.set(ordinalSuffix(pos));
          rankCell.set(RANK[medalOf(pos)]!);
          if (trend !== 'same') {
            delta.cell.set(String(Math.abs(lastPos - pos)));
            bwrap.classList.remove(trend === 'gain' ? 'hA-loss' : 'hA-gain');
            retrigger(bwrap, trend === 'gain' ? 'hA-gain' : 'hA-loss');
          }
          lastPos = pos;
        }
        if (total !== lastTotal) { lastTotal = total; ofLT.set(`/ ${total}`); }
      }

      const lapsOn = m.lapCount > 1;
      lapOffCell.set(!lapsOn);
      if (lapsOn) {
        const lap = clampLap(m.lap, m.lapCount);
        if (lap !== lastLap) {
          if (lastLap > 0) retrigger(lapNo.el, 'hA-bump');
          lastLap = lap;
          lapNo.cell.set(String(lap));
        }
        const lc = m.lapCount | 0;
        if (lc !== lastLapCount) { lastLapCount = lc; lapOf.cell.set(String(lc)); }
      }

      const lms = toMs(m.lapTime);
      if (lms !== lastLapMs) { lastLapMs = lms; lapT.cell.set(fmtClockMs(lms)); }
      const tms = toMs(m.totalTime);
      if (tms !== lastTotMs) { lastTotMs = tms; totT.cell.set(fmtClockMs(tms)); }
      const bms = toMs(m.bestLap);
      bestOffCell.set(bms <= 0);
      if (bms !== lastBestMs) {
        if (bms > 0 && lastBestMs > 0 && bms < lastBestMs) retrigger(rowBest, 'hA-bump');
        lastBestMs = bms;
        if (bms > 0) bestT.cell.set(fmtClockMs(bms));
      }
    },
    dispose() { root.remove(); },
  };
}
