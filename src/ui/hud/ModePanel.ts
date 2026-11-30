/**
 * Top-centre mode readouts for the solo events. Arcade renders NOTHING here (the checkpoint clock owns the
 * top-centre slot), so the whole root is hidden in arcade mode.
 *
 *  Ring Slalom:     RINGS 17 / 30, a segmented progress line (missed rings marked crimson), the combo (pops on
 *                   `ring:pass`, glows hotter with the tier), a `+5.0s PENALTY` chip (flashes crimson and floats a
 *                   `+2.5s` on `ring:miss`), the score time (race + penalties) at ms precision and the three
 *                   par medals with the best medal still on pace highlighted, or OVER PAR.
 *  Hazard Gauntlet: the same time + medal pace row under a compact title, plus the penalty chip if any.
 */
import type { EventMode, HudModel, TrackLayout } from '../../core/types';
import type { TrackSpline } from '../../tracks/TrackSpline';
import { AttrCell, ClassCell, Quantised, TextCell, el, fmtTime, retrigger } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import { PACE_OVER, clamp, comboHeat, fin, medalPace, segmentDelta, type Pace } from './partsBLogic';

const CSS = /* css */ `
.hb-mp { position: absolute; top: var(--sw-safe); left: 50%; width: 456px; margin-left: -228px; pointer-events: none; --acc: var(--sw-cyan); }
.hb-mp[data-mode="gauntlet"] { --acc: var(--sw-amber); }
.hb-mp[data-mode="gauntlet"] .hb-mp__r1 { height: 44px; }
.hb-mp[hidden] { display: none; }
.hb-mp__plate { position: relative; padding: 8px 18px 11px; border: 1px solid rgba(130,225,255,.26); border-top: 3px solid var(--acc);
  background: linear-gradient(180deg, rgba(10,20,32,.80), rgba(4,9,15,.72));
  clip-path: polygon(0 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 14px 100%, 0 calc(100% - 14px)); }
.hb-mp[data-mode="gauntlet"] .hb-mp__plate { border-color: rgba(255,178,26,.3); border-top-color: var(--acc); }
.hb-mp__lbl { display: block; font-weight: 800; font-size: 13px; line-height: 14px; letter-spacing: .2em; text-transform: uppercase; color: var(--sw-dim);
  text-shadow: 0 1px 0 rgba(0,0,0,.75), 0 0 6px rgba(0,0,0,.7); }
.hb-mp__r1 { display: flex; align-items: flex-end; justify-content: space-between; height: 52px; }
.hb-mp[data-mode="gauntlet"] .hb-mp__only-slalom, .hb-mp[data-mode="slalom"] .hb-mp__only-gauntlet { display: none; }

/* rings */
.hb-mp__rings { width: 132px; }
.hb-mp__ringsv { display: block; font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 34px; line-height: 36px; color: #fff; white-space: nowrap;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 1px 0 0 #02080e, -1px 0 0 #02080e, 0 0 12px rgba(0,0,0,.7); transform-origin: 0 100%; }
.hb-mp__ringsv i { font-style: normal; font-size: 21px; color: var(--sw-dim); margin-left: 2px; }
.hb-mp__ringsv.is-bump { animation: hb-mp-bump .32s var(--sw-ease-spring); }
@keyframes hb-mp-bump { 0% { transform: scale(1.22); color: var(--sw-cyan); } 100% { transform: scale(1); } }

/* combo */
.hb-mp__combo { width: 104px; text-align: center; --cc: var(--sw-dim); --cg: transparent; }
.hb-mp__combov { display: block; min-height: 38px; font-weight: 800; font-size: 40px; line-height: 38px; letter-spacing: .01em; color: var(--cc); white-space: nowrap;
  text-shadow: 0 2px 0 rgba(0,0,0,.75), 0 0 12px var(--cg), 0 0 26px var(--cg); }
.hb-mp__combo[data-heat="1"] { --cc: #aef6ff; --cg: rgba(25,227,255,.8); }
.hb-mp__combo[data-heat="2"] { --cc: #ffe066; --cg: rgba(255,208,0,.85); }
.hb-mp__combo[data-heat="3"] { --cc: #ffa23a; --cg: rgba(255,130,20,.95); }
.hb-mp__combo[data-heat="4"] { --cc: #ff5a5a; --cg: rgba(255,42,75,1); }
.hb-mp__combov { position: relative; }
/* heat 4 flicker: a pale duplicate (data-t) of the text whose OPACITY pulses; no colour animation */
.hb-mp__combov::after { content: attr(data-t); position: absolute; left: 0; right: 0; top: 0; color: #ffe2c0; text-shadow: none; opacity: 0; }
.hb-mp__combo[data-heat="4"] .hb-mp__combov::after { animation: hb-mp-hot .3s steps(2, jump-none) infinite alternate; }
@keyframes hb-mp-hot { 0% { opacity: 0; } 100% { opacity: .85; } }
.hb-mp__combov.is-pop { animation: hb-mp-pop .42s var(--sw-ease-spring); }
.hb-mp__combov.is-break { animation: sw-shake .32s ease-out; }
@keyframes hb-mp-pop { 0% { transform: scale(1.65); } 100% { transform: scale(1); } }

/* penalty chip + floater */
.hb-mp__penwrap { position: relative; width: 142px; display: flex; justify-content: flex-end; align-items: flex-end; }
.hb-mp__pen { position: relative; display: inline-flex; align-items: baseline; gap: 6px; height: 28px; padding: 0 12px 0 10px; align-self: flex-end; margin-bottom: 4px; opacity: 0;
  background: linear-gradient(180deg, rgba(120,12,32,.88), rgba(60,6,18,.88)); border: 1px solid rgba(255,42,75,.8); transform: translateY(4px);
  clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%); transition: opacity .15s, transform .2s var(--sw-ease-spring); }
.hb-mp__pen.is-on { opacity: 1; transform: none; }
.hb-mp__penv { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 17px; line-height: 26px; color: #ffd6dc; text-shadow: 0 1px 0 rgba(0,0,0,.7); }
.hb-mp__penl { font-weight: 800; font-size: 13px; letter-spacing: .12em; color: #ff8a9b; text-transform: uppercase; }
.hb-mp__pen::after { content: ""; position: absolute; inset: 0; background: #ffd0d8; opacity: 0; }
.hb-mp__pen.is-hit { animation: hb-mp-hit .7s ease-out; }
.hb-mp__pen.is-hit::after { animation: hb-mp-hitglow .7s ease-out; }
@keyframes hb-mp-hit { 0% { transform: scale(1.3); } 35% { transform: scale(1); } 100% { transform: scale(1); } }
@keyframes hb-mp-hitglow { 0% { opacity: .85; } 40% { opacity: .5; } 100% { opacity: 0; } }
.hb-mp__float { position: absolute; right: 36px; top: 3px; font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 21px; color: var(--sw-crimson); opacity: 0;
  text-shadow: 0 2px 0 rgba(0,0,0,.8), 0 0 10px rgba(255,42,75,.9); }
.hb-mp__float.is-on { animation: hb-mp-float .95s ease-out; }
@keyframes hb-mp-float { 0% { opacity: 0; transform: translateY(12px) scale(.7); } 14% { opacity: 1; transform: translateY(0) scale(1.15); } 100% { opacity: 0; transform: translateY(-34px) scale(1); } }

/* gauntlet title */
.hb-mp__title { white-space: nowrap; font-weight: 800; font-size: 21px; line-height: 24px; letter-spacing: .1em; text-transform: uppercase; color: #fff; align-self: flex-end;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 0 0 12px rgba(0,0,0,.7); }
.hb-mp__title b { display: block; font-size: 13px; line-height: 14px; letter-spacing: .2em; color: var(--sw-amber); margin-bottom: 2px; }

/* ring progress line */
.hb-mp__prog { display: flex; gap: 2px; height: 9px; margin: 6px 0 0; }
.hb-mp__prog i { flex: 1 1 0; background: rgba(150,190,215,.2); transform: skewX(-24deg); }
.hb-mp__prog i.is-on { background: linear-gradient(180deg, #b8fbff, #19e3ff); box-shadow: 0 0 6px rgba(25,227,255,.7); }
.hb-mp__prog i.is-miss { background: linear-gradient(180deg, #ff8a9b, #ff2a4b); box-shadow: 0 0 6px rgba(255,42,75,.8); }
.hb-mp__prog i.is-next { background: rgba(255,208,0,.55); animation: sw-pulse .8s ease-in-out infinite; }

/* time + medals */
.hb-mp__r3 { display: flex; align-items: flex-end; justify-content: space-between; margin-top: 8px; gap: 8px; }
.hb-mp__time { flex: none; width: 138px; }
.hb-mp__timev { display: block; font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 25px; line-height: 27px; color: #fff; white-space: nowrap;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 1px 0 0 #02080e, -1px 0 0 #02080e, 0 0 10px rgba(0,0,0,.7); }
.hb-mp[data-pace="0"] .hb-mp__pace { color: var(--sw-gold); }
.hb-mp[data-pace="1"] .hb-mp__pace { color: var(--sw-silver); }
.hb-mp[data-pace="2"] .hb-mp__pace { color: var(--sw-bronze); }
.hb-mp[data-pace="3"] .hb-mp__pace { color: var(--sw-crimson); }
.hb-mp[data-pace="3"] .hb-mp__timev { color: #ffc7cf; }
.hb-mp__pips { display: flex; gap: 4px; align-items: flex-end; }
.hb-mp__pip { position: relative; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px 0 8px; background: rgba(150,190,215,.1); border: 1px solid transparent;
  clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%); transition: background .15s, opacity .15s, transform .22s var(--sw-ease-spring); }
.hb-mp__pip i { flex: none; width: 13px; height: 13px; border-radius: 50%; background: var(--pc); box-shadow: 0 0 0 1.5px rgba(2,8,14,.85), 0 0 6px var(--pg); }
.hb-mp__pip b { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 14px; color: var(--pc); letter-spacing: 0; text-shadow: 0 1px 0 rgba(0,0,0,.75); white-space: nowrap; }
.hb-mp__pip[data-m="0"] { --pc: var(--sw-gold); --pg: rgba(255,208,0,.8); }
.hb-mp__pip[data-m="1"] { --pc: var(--sw-silver); --pg: rgba(207,217,228,.7); }
.hb-mp__pip[data-m="2"] { --pc: var(--sw-bronze); --pg: rgba(217,138,74,.7); }
.hb-mp__pip i { position: relative; }
.hb-mp__pip.is-lost { opacity: .72; background: rgba(150,190,215,.06); }
.hb-mp__pip.is-lost i::before, .hb-mp__pip.is-lost i::after { content: ""; position: absolute; left: 50%; top: 50%; width: 19px; height: 3px; margin: -1.5px 0 0 -9.5px;
  background: var(--sw-crimson); border-radius: 1px; box-shadow: 0 0 0 1px rgba(2,8,14,.85); transform: rotate(45deg); }
.hb-mp__pip.is-lost i::after { transform: rotate(-45deg); }
.hb-mp__pip.is-now { background: linear-gradient(180deg, rgba(255,255,255,.2), rgba(255,255,255,.07)); opacity: 1; transform: translateY(-2px) scale(1.07);
  box-shadow: 0 0 0 0 transparent; filter: drop-shadow(0 0 7px var(--pg)); }
.hb-mp__pip.is-now b { color: #fff; }
`;

/** Upper bound on the progress segments (a real course has 28-36 rings). */
const MAX_SEGMENTS = 64;
const PACE_LABEL = ['GOLD PACE', 'SILVER PACE', 'BRONZE PACE', 'OVER PAR'] as const;

export function createModePanel(ctx: UIContext): HudPart {
  ctx.addStyle('hudb-modepanel', CSS);

  // text cells ------------------------------------------------------------------
  const passedCell = new TextCell('0');
  const totalCell = new TextCell('0');
  const comboCell = new TextCell('x0');
  const penCell = new TextCell('+0.0s');
  const timeCell = new TextCell('0:00.000');
  const paceCell = new TextCell('TIME');
  const parCells = [new TextCell('--'), new TextCell('--'), new TextCell('--')];

  const ringsV = el('span', { class: 'hb-mp__ringsv sw-num' });
  const totalI = el('i');
  totalI.append(el('span', { text: ' / ' }), totalCell.node);
  ringsV.append(passedCell.node, totalI);
  const comboV = el('span', { class: 'hb-mp__combov sw-display' });
  comboV.appendChild(comboCell.node);
  const comboWrap = el('div', { class: 'hb-mp__combo hb-mp__only-slalom', data: { heat: 0 } },
    el('span', { class: 'hb-mp__lbl', text: 'Combo' }), comboV);
  const penV = el('span', { class: 'hb-mp__penv' });
  penV.appendChild(penCell.node);
  const pen = el('div', { class: 'hb-mp__pen' }, penV, el('span', { class: 'hb-mp__penl', text: 'Penalty' }));
  const floater = el('div', { class: 'hb-mp__float', text: '+2.5s' });
  const penWrap = el('div', { class: 'hb-mp__penwrap' }, pen);

  const progress = el('div', { class: 'hb-mp__prog hb-mp__only-slalom' });
  const timeV = el('span', { class: 'hb-mp__timev' });
  timeV.appendChild(timeCell.node);
  const paceL = el('span', { class: 'hb-mp__lbl hb-mp__pace' });
  paceL.appendChild(paceCell.node);
  const pips = [0, 1, 2].map((i) => {
    const b = el('b');
    b.appendChild(parCells[i]!.node);
    return el('div', { class: 'hb-mp__pip', data: { m: i } }, el('i'), b);
  });

  const plate = el('div', { class: 'hb-mp__plate' },
    el('div', { class: 'hb-mp__r1' },
      el('div', { class: 'hb-mp__rings hb-mp__only-slalom' }, el('span', { class: 'hb-mp__lbl', text: 'Rings' }), ringsV),
      comboWrap,
      el('div', { class: 'hb-mp__title hb-mp__only-gauntlet' }, el('b', { text: 'Solo time trial' }), 'Hazard Gauntlet'),
      penWrap),
    progress,
    el('div', { class: 'hb-mp__r3' },
      el('div', { class: 'hb-mp__time' }, paceL, timeV),
      el('div', { class: 'hb-mp__pips' }, ...pips)));
  const root = el('div', { class: 'hb-mp', data: { mode: 'arcade', pace: 3 }, aria: { hidden: 'true' } }, plate, floater);
  root.hidden = true;

  const modeCell = new AttrCell(root, 'data-mode');
  const paceAttr = new AttrCell(root, 'data-pace');
  const heatCell = new AttrCell(comboWrap, 'data-heat');
  const comboT = new AttrCell(comboV, 'data-t');
  const penOn = new ClassCell(pen, 'is-on');
  const pipLost = pips.map((p) => new ClassCell(p, 'is-lost'));
  const pipNow = pips.map((p) => new ClassCell(p, 'is-now'));
  const qTime = new Quantised(0.001);
  const qPen = new Quantised(0.05);
  const qPars = [new Quantised(0.01), new Quantised(0.01), new Quantised(0.01)];

  const parsBuf = [0, 0, 0];
  let mode: EventMode = 'arcade';
  let active = false;
  let segs: HTMLElement[] = [];
  let missed = new Uint8Array(0);
  let missCount = 0;
  let resolved = 0;
  let lastTotal = -1;
  let lastPassed = -1;
  let lastCombo = -1;
  let lastPace: Pace | -1 = -1;

  function paintSeg(i: number): void {
    const s = segs[i];
    if (!s) return;
    const cls = missed[i] ? 'is-miss' : i < resolved ? 'is-on' : i === resolved ? 'is-next' : '';
    if (s.className !== cls) s.className = cls;
  }

  function buildSegments(total: number): void {
    lastTotal = total;
    while (progress.firstChild) progress.removeChild(progress.firstChild);
    segs = [];
    for (let i = 0; i < total; i++) { const s = el('i'); progress.appendChild(s); segs.push(s); }
    missed = new Uint8Array(total);
    missCount = 0;
    resolved = 0;
    if (total > 0) paintSeg(0);
  }

  function setResolved(next: number): void {
    const prev = resolved;
    const d = segmentDelta(prev, next, segs.length);
    resolved = d.lit ? d.to : d.from;
    for (let i = d.from; i < d.to; i++) paintSeg(i);
    paintSeg(prev); // the old "next" marker
    paintSeg(resolved); // the new one
  }

  // Boat filter: the sim emits per-boat events and the player is always boat 0, so ring events count only for boat 0.
  // (-1 means "table-wide" and is accepted only for `callout`, which this part does not listen to.)
  const offs = [
    ctx.bus.on('ring:pass', (e) => {
      if (e.boat !== 0 || !active) return;
      retrigger(comboV, 'is-pop');
      retrigger(ringsV, 'is-bump');
    }),
    ctx.bus.on('ring:miss', (e) => {
      if (e.boat !== 0 || !active) return;
      const idx = e.other;
      if (idx >= 0 && idx < missed.length && !missed[idx]) { missed[idx] = 1; missCount++; paintSeg(idx); }
      retrigger(pen, 'is-hit');
      retrigger(floater, 'is-on');
      retrigger(comboV, 'is-break');
    }),
  ];

  return {
    el: root,
    start(_layout: TrackLayout, _spline: TrackSpline, md: EventMode) {
      mode = md;
      active = md !== 'arcade';
      root.hidden = !active;
      modeCell.set(md);
      lastTotal = -1;
      lastPassed = -1;
      lastCombo = -1;
      lastPace = -1;
      qTime.reset(); qPen.reset();
      for (const q of qPars) q.reset();
      missCount = 0;
      resolved = 0;
      // event-driven classes only (is-on on the chip belongs to its ClassCell)
      pen.classList.remove('is-hit');
      floater.classList.remove('is-on');
      comboV.classList.remove('is-pop', 'is-break');
      ringsV.classList.remove('is-bump');
      while (progress.firstChild) progress.removeChild(progress.firstChild);
      segs = [];
      missed = new Uint8Array(0);
    },
    update(m: HudModel) {
      if (!active) return;
      // Sanitise every model number once: NaN / Infinity never reach a text node or an attribute.
      const penalty = Math.max(0, fin(m.penaltyTime, 0));
      const score = fin(m.totalTime, 0) + penalty;

      if (mode === 'slalom') {
        const total = clamp(Math.floor(fin(m.ringsTotal, 0)), 0, MAX_SEGMENTS);
        if (total !== lastTotal) { buildSegments(total); totalCell.set(String(total)); lastPassed = -1; lastCombo = -1; }
        const passed = Math.max(0, Math.floor(fin(m.ringsPassed, 0)));
        if (passed !== lastPassed) { lastPassed = passed; passedCell.set(String(passed)); }
        const combo = Math.max(0, Math.floor(fin(m.ringCombo, 0)));
        if (combo !== lastCombo) {
          lastCombo = combo;
          const t = `x${combo}`;
          comboCell.set(t);
          comboT.set(t);
          heatCell.set(comboHeat(combo));
        }
        const next = Math.min(segs.length, passed + missCount);
        if (next !== resolved) setResolved(next);
      }

      if (qPen.changed(penalty)) {
        penCell.set(`+${penalty.toFixed(1)}s`);
        penOn.set(penalty > 0.001);
      }

      if (qTime.changed(score)) timeCell.set(fmtTime(score));

      parsBuf[0] = Math.max(0, fin(m.parGold, 0)); parsBuf[1] = Math.max(0, fin(m.parSilver, 0)); parsBuf[2] = Math.max(0, fin(m.parBronze, 0));
      for (let i = 0; i < 3; i++) {
        const v = parsBuf[i]!;
        if (qPars[i]!.changed(v)) parCells[i]!.set(v > 0 ? fmtTime(v, 1) : '--');
      }

      const pace = medalPace(score, parsBuf[0]!, parsBuf[1]!, parsBuf[2]!);
      if (pace !== lastPace) {
        lastPace = pace;
        paceAttr.set(pace);
        paceCell.set(PACE_LABEL[pace]!);
        for (let i = 0; i < 3; i++) {
          pipLost[i]!.set(pace === PACE_OVER || i < pace);
          pipNow[i]!.set(pace !== PACE_OVER && i === pace);
        }
      }
    },
    dispose() {
      for (const off of offs) off();
      root.remove();
    },
  };
}
