/**
 * HUD centre: the 3-2-1-GO countdown and the Super Start arc gauge.
 *
 * Everything that follows the beat is one CSS custom property, `--t` (0..1 through the current beat), written on
 * the stack element in 1/120 steps through a StyleCell: the numeral's scale/opacity, the draining sweep arc and the
 * head dot are pure CSS calc() of it, so a frame that does not cross a step touches nothing. The window (`--wa` to
 * `--wb`) surrounds the moment the numeral starts to fade, which is when the sim judges the pedal snap, and is drawn
 * in the colour of the pedal to snap TO; after the last snap it moves to the end of beat 1 for the Boost tap on GO.
 * HudModel carries no beat length, so BeatClock measures it from dt and countdownT. Prompt, result and visibility
 * only change on beat / expectation / event changes.
 */
import { AttrCell, ClassCell, Disposer, StyleCell, el, retrigger, svg } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import type { HudModel } from '../../core/types';
import { ensureKit, layeredText } from './partsAKit';
import {
  BEAT_SEC, BeatClock, GO_HOLD_SEC, RESULT_SEC, T_STEPS, beatPedal, clamp01, countdownLabel, inWindow, isPlayerBoat,
  startPrompt, superStartText, windowFrom, windowTo,
} from './partsALogic';

const RADIUS = 86;
const CIRC = 2 * Math.PI * RADIUS;

const CSS = /* css */ `
.hA-ss { position: absolute; inset: 0; pointer-events: none; }
.hA-ss__stack { --C: ${CIRC.toFixed(3)}; --wa: ${windowFrom(3, 0, BEAT_SEC).toFixed(4)}; --wb: ${windowTo(3, 0, BEAT_SEC).toFixed(4)}; --t: 0; --ring: #19e3ff; --win: #27e08f; --res: #fff; --burst: #7dffb4;
  --wd: calc((var(--wb) - var(--wa)) * var(--C) * 1px); --wo: calc(var(--wa) * var(--C) * -1px);
  position: absolute; left: 50%; top: 41%; width: 0; height: 0; }
.hA-ss__stack[data-expect="brake"] { --ring: #ffb21a; }
.hA-ss__stack[data-expect="throttle"] { --ring: #27e08f; }
/* the window is the colour of the pedal to snap TO inside it */
.hA-ss__stack[data-snap="brake"] { --win: #ffb21a; }
.hA-ss__stack[data-snap="throttle"] { --win: #27e08f; }
.hA-ss__stack[data-res="2"] { --res: #ffd000; --burst: #ffd84a; }
.hA-ss__stack[data-res="1"] { --res: #27e08f; --burst: #7dffb4; }
.hA-ss__stack[data-res="0"] { --res: #ff2a4b; --burst: #ff5570; }

/* ring */
.hA-ss__ring { position: absolute; left: -84px; top: -84px; width: 168px; height: 168px; }
.hA-ss__ringin { position: absolute; inset: 0; }
.hA-ss__ringin.is-hot { animation: hA-ss-hot .2s ease-in-out infinite alternate; }
.hA-ss__ringin.hA-ss-flash { animation: hA-ss-flash .7s cubic-bezier(.2,1.4,.35,1); }
.hA-ss__disc { position: absolute; inset: 12px; border-radius: 50%; background: radial-gradient(circle, rgba(3,8,14,.46) 0%, rgba(3,8,14,.26) 64%, rgba(3,8,14,0) 100%); }
.hA-ss__svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; transform: rotate(-90deg); }
.hA-ss__svg circle { fill: none; }
.hA-ss__base { stroke: rgba(3,8,14,.66); stroke-width: 16; }
.hA-ss__rim { stroke: rgba(255,255,255,.2); stroke-width: 1.4; }
.hA-ss__glow { stroke: var(--ring); stroke-width: 22; opacity: .16; }
.hA-ss__sweep { stroke: var(--ring); stroke-width: 10;
  stroke-dasharray: calc((1 - var(--t)) * var(--C) * 1px) calc(var(--C) * 2px); stroke-dashoffset: calc(var(--t) * var(--C) * -1px); }
.hA-ss__wglow, .hA-ss__wcase, .hA-ss__sweet, .hA-ss__core { stroke-dasharray: var(--wd) calc(var(--C) * 2px); stroke-dashoffset: var(--wo); }
.hA-ss__wglow { stroke: var(--win); stroke-width: 27; opacity: .38; }
.hA-ss__wcase { stroke: #04080f; stroke-width: 22; }
.hA-ss__sweet { stroke: var(--win); stroke-width: 16; }
.hA-ss__core { stroke: #fff; stroke-width: 3.5; opacity: .92; }
.hA-ss__mark { transform-origin: 100px 100px; }
.hA-ss__mark--start { transform: rotate(calc(var(--wa) * 360deg)); }
.hA-ss__mark--end { transform: rotate(calc(var(--wb) * 360deg)); }
.hA-ss__mkc { stroke: #04080f; stroke-width: 8; }
.hA-ss__mkw { stroke: #fff; stroke-width: 3.5; }
.hA-ss__headwrap { position: absolute; inset: 0; transform: rotate(calc(var(--t) * 360deg)); }
.hA-ss__head { position: absolute; left: 50%; top: 4px; width: 15px; height: 15px; margin-left: -7.5px; border-radius: 50%; background: #fff;
  box-shadow: 0 0 0 3px var(--ring), 0 0 14px 2px var(--ring); }
.hA-ss__ringin.is-hot .hA-ss__wglow { opacity: .75; }
.hA-ss__ringin.is-hot .hA-ss__head { box-shadow: 0 0 0 3px var(--win), 0 0 18px 4px var(--win); }

/* numeral */
.hA-ss__num { position: absolute; left: 0; top: 0; width: 0; height: 0; display: flex; align-items: center; justify-content: center; will-change: transform, opacity;
  transform: scale(calc(1 - var(--t) * .4)); opacity: calc(1 - var(--t) * var(--t) * var(--t) * .95); }
.hA-ss__numin { display: flex; align-items: center; justify-content: center; transform: translateY(.02em); }
.hA-ss__numin.hA-ss-beat { animation: hA-ss-beat .3s cubic-bezier(.2,1.3,.4,1) both; }
.hA-ss__n { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 132px; letter-spacing: -.02em; --lt-sw: 14px; --lt-gr: 26px;
  --lt-g: rgba(25,227,255,.8); --lt-fill: linear-gradient(180deg, #ffffff 0%, #f6fcff 44%, #c4e6f4 52%, #ffffff 100%); }
.hA-ss__stack[data-beat="1"] .hA-ss__n { --lt-g: rgba(255,178,26,.85); --lt-fill: linear-gradient(180deg, #ffffff 0%, #fffaf0 44%, #ffe0a8 52%, #ffffff 100%); }
.hA-ss__stack[data-beat="0"] .hA-ss__num { transform: scale(calc(1 + var(--t) * .3)); opacity: calc(min(1, 2.2 * (1 - var(--t)))); }
.hA-ss__stack[data-beat="0"] .hA-ss__n { font-size: 120px; --lt-g: rgba(39,224,143,.9);
  --lt-fill: linear-gradient(180deg, #f6fff2 0%, #8dffbd 38%, #12c874 52%, #ffe45c 100%); }
.hA-ss__burst { position: absolute; left: -84px; top: -84px; width: 168px; height: 168px; border-radius: 50%; opacity: 0;
  border: 6px solid var(--burst); background: radial-gradient(circle, rgba(255,255,255,.75), color-mix(in srgb, var(--burst) 35%, transparent) 48%, transparent 72%); }
.hA-ss__burst.hA-ss-burst { animation: hA-ss-burst .62s ease-out both; }

/* prompt + result under the ring */
.hA-ss__slot { position: absolute; left: -220px; top: 92px; width: 440px; display: flex; justify-content: center; }
.hA-ss__prompt { display: flex; align-items: center; gap: 10px; }
.hA-ss__prompt.hA-ss-pop, .hA-ss__res.hA-ss-pop { animation: hA-ss-pop .34s cubic-bezier(.2,1.5,.35,1) both; }
.hA-ss__chev { width: 20px; height: 22px; background: var(--ring); }
.hA-ss__stack[data-expect="brake"] .hA-ss__chev { clip-path: polygon(0 0, 100% 0, 50% 46%, 100% 54%, 50% 100%, 0 54%, 50% 46%); }
.hA-ss__stack[data-expect="throttle"] .hA-ss__chev { clip-path: polygon(50% 0, 100% 46%, 50% 54%, 100% 100%, 0 100%, 50% 54%, 0 46%); }
.hA-ss__stack[data-expect="none"] .hA-ss__chev { display: none; }
.hA-ss__p { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 30px; letter-spacing: .08em; --lt-sw: 6px; --lt-gr: 12px; --lt-g: rgba(0,0,0,.6);
  --lt-fill: linear-gradient(180deg, #ffffff 0%, var(--ring) 46%, var(--ring) 100%); }
.hA-ss__res { transition: opacity .3s ease-in; }
.hA-ss__res.is-out { opacity: 0; }
.hA-ss__r { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 30px; letter-spacing: .05em; --lt-sw: 6px; --lt-gr: 12px;
  --lt-fill: linear-gradient(180deg, #ffffff 0%, var(--res) 46%, var(--res) 100%); --lt-g: color-mix(in srgb, var(--res) 70%, transparent); }
.hA-ss__stack[data-res="2"] .hA-ss__r { --lt-fill: linear-gradient(180deg, #fffbe0 0%, #ffe45c 40%, #d49a00 52%, #ffd651 100%); }

@keyframes hA-ss-hot { from { transform: scale(1); } to { transform: scale(1.055); } }
@keyframes hA-ss-flash { 0% { transform: scale(1); } 28% { transform: scale(1.2); } 60% { transform: scale(.97); } 100% { transform: scale(1); } }
@keyframes hA-ss-beat { 0% { transform: translateY(.02em) scale(1.42); } 100% { transform: translateY(.02em) scale(1); } }
@keyframes hA-ss-burst { 0% { opacity: 1; transform: scale(.5); } 100% { opacity: 0; transform: scale(2.6); } }
@keyframes hA-ss-pop { 0% { opacity: 0; transform: scale(.5); } 55% { opacity: 1; transform: scale(1.14); } 100% { opacity: 1; transform: scale(1); } }
`;

const T_STR: string[] = Array.from({ length: T_STEPS + 1 }, (_, i) => (i / T_STEPS).toFixed(4));
const RES_STR = ['0', '1', '2'] as const;

export function createStartSequence(ctx: UIContext): HudPart {
  ensureKit(ctx);
  ctx.addStyle('hudA-start', CSS);

  // ring
  const circ = (cls: string, r = RADIUS): SVGCircleElement => svg('circle', { class: cls, cx: 100, cy: 100, r });
  const bar = (cls: string, half: number): SVGLineElement => svg('line', { class: cls, x1: 100 + RADIUS - half, y1: 100, x2: 100 + RADIUS + half, y2: 100 });
  const mark = (half: number, cap = false): SVGGElement => svg('g', {}, bar('hA-ss__mkc', half + (cap ? 1.5 : 0)), bar('hA-ss__mkw', half));
  const ringSvg = svg('svg', { class: 'hA-ss__svg', viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    circ('hA-ss__base'), circ('hA-ss__glow'), circ('hA-ss__rim', 96), circ('hA-ss__rim', 76),
    circ('hA-ss__sweep'), circ('hA-ss__wglow'), circ('hA-ss__wcase'), circ('hA-ss__sweet'), circ('hA-ss__core'),
    // start and end of the window (rotated by --wa and --wb), each a dark casing under a white bar
    svg('g', { class: 'hA-ss__mark hA-ss__mark--start' }, mark(14)),
    svg('g', { class: 'hA-ss__mark hA-ss__mark--end' }, mark(17, true)));
  const ringIn = el('div', { class: 'hA-ss__ringin' }, el('div', { class: 'hA-ss__disc' }), ringSvg,
    el('div', { class: 'hA-ss__headwrap' }, el('div', { class: 'hA-ss__head' })));
  const ring = el('div', { class: 'hA-ss__ring hA-off' }, ringIn);

  // numeral
  const numLT = layeredText('hA-ss__n', '');
  const numIn = el('div', { class: 'hA-ss__numin' }, numLT.el);
  const num = el('div', { class: 'hA-ss__num hA-off' }, numIn);
  const burst = el('div', { class: 'hA-ss__burst' });

  // prompt + result
  const promptLT = layeredText('hA-ss__p', '');
  const prompt = el('div', { class: 'hA-ss__prompt hA-off' }, el('span', { class: 'hA-ss__chev' }), promptLT.el);
  const resLT = layeredText('hA-ss__r', '');
  const res = el('div', { class: 'hA-ss__res hA-off' }, resLT.el);
  const slot = el('div', { class: 'hA-ss__slot' }, prompt, res);

  const stack = el('div', { class: 'hA-ss__stack', data: { beat: '-1', expect: 'none', res: '' } }, ring, num, burst, slot);
  const root = el('div', { class: 'hA-ss hA-off', aria: { hidden: 'true' } }, stack);

  const rootOff = new ClassCell(root, 'hA-off');
  const ringOff = new ClassCell(ring, 'hA-off');
  const numOff = new ClassCell(num, 'hA-off');
  const promptOff = new ClassCell(prompt, 'hA-off');
  const resOff = new ClassCell(res, 'hA-off');
  const hotCell = new ClassCell(ringIn, 'is-hot');
  const resOutCell = new ClassCell(res, 'is-out');
  const beatAttr = new AttrCell(stack, 'data-beat');
  const expectAttr = new AttrCell(stack, 'data-expect');
  const resAttr = new AttrCell(stack, 'data-res');
  const tStyle = new StyleCell(stack, '--t');
  const waStyle = new StyleCell(stack, '--wa');
  const wbStyle = new StyleCell(stack, '--wb');
  const snapAttr = new AttrCell(stack, 'data-snap');
  const beatClock = new BeatClock();

  let wasCounting = false;
  let seenBeat = -1; // last beat shown while counting, to know whether GO still has to be shown after the phase ends
  let lastBeat = -2;
  let lastExpect = '';
  let goHold = 0;
  let goAge = 0;
  let resLife = 0;
  const bus = new Disposer();

  bus.add(ctx.bus.on('superstart', (e) => {
    if (!isPlayerBoat(e.boat)) return;
    const rating = e.value >= 2 ? 2 : e.value >= 1 ? 1 : 0;
    resLT.set(superStartText(rating, e.value2));
    resAttr.set(RES_STR[rating]);
    resLife = RESULT_SEC;
    resOutCell.set(false);
    retrigger(res, 'hA-ss-pop');
    retrigger(ringIn, 'hA-ss-flash');
    retrigger(burst, 'hA-ss-burst');
  }));

  function reset(): void {
    wasCounting = false; seenBeat = -1; lastBeat = -2; lastExpect = '';
    beatClock.reset(); // keeps the measured beat length: it is a property of the game, not of one race
    goHold = 0; goAge = 0; resLife = 0;
    resOutCell.set(false);
    resAttr.set('');
    ringIn.classList.remove('hA-ss-flash');
    burst.classList.remove('hA-ss-burst');
    rootOff.set(true); ringOff.set(true); numOff.set(true); promptOff.set(true); resOff.set(true);
  }

  return {
    el: root,
    start() { reset(); },
    update(m: HudModel, dt: number) {
      const counting = m.phase === 'countdown';
      let beat = -1;
      let t = 0;
      if (counting) {
        wasCounting = true;
        goHold = 0;
        beat = m.countdown >= 0 ? m.countdown | 0 : -1;
        t = m.countdownT;
        if (beat >= 0) {
          seenBeat = beat;
          beatClock.feed(beat, clamp01(t), dt); // the window is placed in beat fractions
        } else beatClock.reset();
      } else {
        beatClock.reset();
        if (wasCounting) {
          wasCounting = false;
          // The sim left the countdown: if GO was never drawn, give it its beat now.
          if (m.phase === 'racing' && seenBeat > 0) { goHold = GO_HOLD_SEC; goAge = 0; }
          seenBeat = -1;
        }
        if (goHold > 0) {
          goAge += dt;
          goHold -= dt;
          if (goHold > 0) { beat = 0; t = goAge / GO_HOLD_SEC; } else goHold = 0;
        }
      }
      if (resLife > 0) {
        resLife -= dt;
        if (resLife <= 0) { resLife = 0; resAttr.set(''); }
        else resOutCell.set(resLife < 0.3);
      }

      const resShow = resLife > 0;
      const numShow = beat >= 0;
      const ringShow = counting && beat !== 0; // GO replaces the ring with a burst
      const promptShow = counting && !resShow;
      rootOff.set(!(numShow || ringShow || resShow));
      numOff.set(!numShow);
      ringOff.set(!ringShow);
      promptOff.set(!promptShow);
      resOff.set(!resShow);
      if (!(numShow || ringShow || resShow)) { lastBeat = -2; return; }

      // beat-synced custom property: written only when it crosses a 1/120 step
      tStyle.set(T_STR[Math.round(clamp01(t) * T_STEPS)]!);

      if (beat !== lastBeat) {
        lastBeat = beat;
        beatAttr.set(beat < 0 ? '-1' : String(beat));
        if (beat >= 0) {
          numLT.set(countdownLabel(beat));
          retrigger(numIn, 'hA-ss-beat');
          if (beat === 0) retrigger(burst, 'hA-ss-burst');
        }
      }
      // Before the 3 appears the ring previews its window.
      const windowBeat = beat > 0 ? beat : 3;
      waStyle.set(windowFrom(windowBeat, t, beatClock.beatSec).toFixed(4));
      wbStyle.set(windowTo(windowBeat, t, beatClock.beatSec).toFixed(4));
      snapAttr.set(beatPedal(windowBeat));
      hotCell.set(counting && beat > 0 && !resShow && inWindow(beat, t, beatClock.beatSec));

      if (counting && m.startExpect !== lastExpect) {
        lastExpect = m.startExpect;
        expectAttr.set(m.startExpect);
        promptLT.set(startPrompt(m.startExpect));
        retrigger(prompt, 'hA-ss-pop');
      }
    },
    dispose() { bus.dispose(); root.remove(); },
  };
}
