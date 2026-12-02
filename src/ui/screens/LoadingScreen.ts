/**
 * Loading screen: a lower-third plate over the (possibly empty or dark) scene. Big mono percentage,
 * a segmented chevron bar that eases toward the reported progress (never backwards) with a little
 * hull riding the wake at its leading edge, the stage label in display type and a rotating gameplay
 * tip. At 100% the hull launches off the bar and the plate flashes (the finishing flourish).
 */
import { LOADING_TIPS, ProgressEaser, TipRotator } from '../art/titleLogic';
import { loadingTip } from '../touch/help';
import { Disposer, StyleCell, TextCell, el, retrigger, svg } from '../kit/dom';
import type { LoadingScreen, UIContext } from '../types';

const BAR_W = 780;
const CHEV = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='24' viewBox='0 0 20 24'><path d='M0 0H8L16 12L8 24H0L8 12Z' fill='black'/></svg>\")";

export const LOADING_CSS = /* css */ `
.sw-load__shade { position: absolute; left: 0; right: 0; bottom: 0; height: 340px; pointer-events: none;
  background: linear-gradient(to top, rgba(2,6,12,.88), rgba(2,6,12,.55) 55%, transparent); }
.sw-load__plate { position: absolute; left: 50%; bottom: 74px; width: ${BAR_W}px; margin-left: ${-BAR_W / 2}px; }
.sw-load.is-in .sw-load__plate { animation: sw-in-up .55s var(--sw-ease-out) both; }
.sw-load__top { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; }
.sw-load__what { min-width: 0; padding-bottom: 6px; }
.sw-load__kicker { display: flex; align-items: center; gap: 10px; font-size: 14px; letter-spacing: .3em; color: var(--sw-cyan); text-transform: uppercase; }
.sw-load__kicker::before { content: ""; width: 26px; height: 4px; background: var(--sw-cyan); transform: skewX(-30deg); box-shadow: 0 0 10px var(--sw-cyan); }
.sw-load__label { margin-top: 6px; max-width: 560px; font-size: 32px; line-height: 1.05; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #fff;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 2px 0 rgba(0,0,0,.6), 0 0 18px rgba(0,0,0,.7); }
.sw-load__label.is-new { animation: sw-load-label .35s var(--sw-ease-out) both; }
@keyframes sw-load-label { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.sw-load__pct { display: flex; align-items: flex-start; line-height: .86; font-size: 84px; color: #fff; text-shadow: 0 0 24px var(--sw-cyan-glow), 0 3px 0 rgba(0,0,0,.55); }
.sw-load__pct .sw-load__zero { color: rgba(147,180,203,.4); text-shadow: none; }
.sw-load__pct small { margin: 6px 0 0 6px; font-size: 26px; color: var(--sw-cyan); font-style: italic; font-family: var(--sw-display); font-weight: 800; }
.sw-load.is-done .sw-load__pct { animation: sw-pop .5s var(--sw-ease-spring); }

.sw-load__rail { position: relative; height: 24px; margin-top: 46px; }
.sw-load__bar { position: absolute; inset: 0; overflow: hidden; -webkit-mask: ${CHEV} 0 0 / 20px 24px repeat-x; mask: ${CHEV} 0 0 / 20px 24px repeat-x; }
.sw-load__track { position: absolute; inset: 0; background: rgba(147,180,203,.22); }
.sw-load__fill { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); will-change: transform;
  background: linear-gradient(90deg, #0b8fb4, var(--sw-cyan) 65%, #e4fdff); }
.sw-load__fill::after { content: ""; position: absolute; right: 0; top: 0; bottom: 0; width: 5px; background: #fff; box-shadow: 0 0 18px 6px var(--sw-cyan-glow); }
.sw-load__flash { position: absolute; inset: 0; opacity: 0; background: linear-gradient(105deg, transparent 30%, rgba(255,255,255,.95) 50%, transparent 70%); transform: translateX(-100%); }
.sw-load.is-done .sw-load__flash { animation: sw-load-flash .8s ease-out both; }
@keyframes sw-load-flash { 0% { opacity: 1; transform: translateX(-100%); } 100% { opacity: 1; transform: translateX(100%); } }
.sw-load__edge { position: absolute; left: 0; right: 0; bottom: -7px; height: 1px; background: linear-gradient(90deg, transparent, rgba(130,225,255,.5) 20%, rgba(130,225,255,.5) 80%, transparent); }

.sw-load__boat { position: absolute; left: -46px; bottom: 20px; width: 92px; height: 36px; will-change: transform; pointer-events: none; }
.sw-load__fly { position: absolute; inset: 0; }
.sw-load__hull { position: absolute; inset: 0; animation: sw-load-bob .7s ease-in-out infinite alternate; }
@keyframes sw-load-bob { from { transform: translateY(0) rotate(-1.2deg); } to { transform: translateY(-2.5px) rotate(.8deg); } }
.sw-load__spray { position: absolute; left: -6px; bottom: 4px; width: 5px; height: 5px; border-radius: 50%; background: #e7fbff; opacity: 0; animation: sw-load-spray .62s linear infinite; }
.sw-load__spray:nth-of-type(2) { animation-delay: .2s; bottom: 8px; } .sw-load__spray:nth-of-type(3) { animation-delay: .4s; bottom: 2px; }
@keyframes sw-load-spray { 0% { opacity: .95; transform: translate(0, 0) scale(1); } 100% { opacity: 0; transform: translate(-34px, -14px) scale(.3); } }
.sw-load.is-done .sw-load__fly { animation: sw-load-launch .75s cubic-bezier(.5,0,.9,.6) forwards; }
@keyframes sw-load-launch { 0% { transform: none; opacity: 1; } 100% { transform: translate(210px, -42px) rotate(-12deg); opacity: 0; } }

.sw-load__tipbox { display: flex; align-items: flex-start; gap: 14px; margin-top: 22px; min-height: 48px; }
.sw-load__tipbox .sw-badge { flex: none; margin-top: 1px; }
.sw-load__tip { font-style: normal; font-weight: 500; font-size: 17px; line-height: 1.38; letter-spacing: .01em; color: #d3e6f3; font-stretch: normal; font-variation-settings: normal;
  text-shadow: 0 1px 0 rgba(0,0,0,.75), 0 0 12px rgba(0,0,0,.85); transition: opacity .3s ease, transform .3s ease; }
.sw-load__tip.is-out { opacity: 0; transform: translateY(5px); }
`;

let sessions = 0; // cosmetic: each load starts on a different tip

export function createLoadingScreen(ctx: UIContext): LoadingScreen {
  ctx.addStyle('loading', LOADING_CSS);
  const dispose = new Disposer();
  const easer = new ProgressEaser(6);
  const tips = new TipRotator(LOADING_TIPS.length, 4.2, 0.32, 0);

  // ── DOM ───────────────────────────────────────────────────────────────────
  const labelText = new TextCell('LOADING');
  const label = el('div', { class: 'sw-load__label' }, labelText.node);
  const zeros = new TextCell('00');
  const digits = new TextCell('0');
  const pct = el('div', { class: 'sw-load__pct sw-num', aria: { hidden: 'true' } },
    el('span', { class: 'sw-load__zero' }, zeros.node), el('span', {}, digits.node), el('small', {}, '%'));
  const top = el('div', { class: 'sw-load__top' },
    el('div', { class: 'sw-load__what' }, el('div', { class: 'sw-load__kicker' }, 'Loading'), label), pct);

  const fill = el('div', { class: 'sw-load__fill' });
  const bar = el('div', { class: 'sw-load__bar' }, el('div', { class: 'sw-load__track' }), fill, el('div', { class: 'sw-load__flash' }));
  const hull = svg('svg', { viewBox: '-6 0 92 36', width: 92, height: 36, 'aria-hidden': 'true' },
    svg('path', { d: 'M2 17 L56 13 L82 24 L72 31 L8 31 Z', fill: '#0a1824', stroke: '#c9f6ff', 'stroke-width': 1.3, 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M5 22.5 L75 22.5 L71 26.5 L7 26.5 Z', fill: '#19e3ff' }),
    svg('path', { d: 'M24 14 L34 4 L50 4 L58 13 Z', fill: '#19e3ff', stroke: '#e6fdff', 'stroke-width': 1, 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M33 12 L38 6.5 L44 6.5 L41 12 Z', fill: 'rgba(255,255,255,.7)' }),
    svg('path', { d: 'M2 17 L-5 12 L-3 22 Z', fill: '#19e3ff' }));
  const boat = el('div', { class: 'sw-load__boat' },
    el('div', { class: 'sw-load__fly' },
      el('span', { class: 'sw-load__spray' }), el('span', { class: 'sw-load__spray' }), el('span', { class: 'sw-load__spray' }),
      el('div', { class: 'sw-load__hull' }, hull)));
  const rail = el('div', { class: 'sw-load__rail' }, bar, boat, el('div', { class: 'sw-load__edge' }));

  const tipText = new TextCell(LOADING_TIPS[0]!);
  const tip = el('div', { class: 'sw-load__tip' }, tipText.node);
  const tipBox = el('div', { class: 'sw-load__tipbox' }, el('span', { class: 'sw-badge sw-badge--amber' }, 'TIP'), tip);

  const plate = el('div', { class: 'sw-load__plate', role: 'progressbar', aria: { valuemin: 0, valuemax: 100, valuenow: 0, label: 'Loading' } }, top, rail, tipBox);
  const root = el('div', { class: 'sw-screen sw-load' }, el('div', { class: 'sw-load__shade' }), plate);

  const fillX = new StyleCell(fill, 'transform');
  const boatX = new StyleCell(boat, 'transform');
  let lastPct = -1;
  let lastV = -1; // last eased value painted: the DOM is only touched when it changed
  let done = false;
  let offFrame: (() => void) | null = null;
  let swapTimer = 0;

  const paint = (v: number): void => {
    fillX.set(`scaleX(${v.toFixed(4)})`);
    boatX.set(`translate3d(${(v * BAR_W).toFixed(1)}px,0,0)`);
    const n = Math.min(100, Math.floor(v * 100 + 1e-6));
    if (n !== lastPct) {
      lastPct = n;
      const s = String(n).padStart(3, '0');
      const lead = s.startsWith('00') ? 2 : s.startsWith('0') ? 1 : 0;
      zeros.set(s.slice(0, lead));
      digits.set(s.slice(lead));
      plate.setAttribute('aria-valuenow', String(n));
    }
  };

  const setLabel = (text: string): void => {
    const up = text.toUpperCase();
    if (up === labelText.value) return;
    labelText.set(up);
    retrigger(label, 'is-new');
  };

  const tick = (dt: number): void => {
    const v = easer.step(dt);
    if (v !== lastV) { lastV = v; paint(v); }
    if (!done && easer.done) { done = true; root.classList.add('is-done'); }
    const ev = tips.update(dt);
    if (ev === 'out') tip.classList.add('is-out');
    else if (ev === 'swap') {
      tipText.set(loadingTip(LOADING_TIPS, tips.index, ctx.touch?.active === true));
      window.clearTimeout(swapTimer);
      swapTimer = window.setTimeout(() => tip.classList.remove('is-out'), 30);
    }
  };

  return {
    el: root,
    show(progress01, text) {
      easer.reset(progress01);
      done = false;
      root.classList.remove('is-done');
      lastPct = -1;
      lastV = -1;
      sessions++;
      tips.restart();
      tips.index = (sessions * 3) % LOADING_TIPS.length;
      tipText.set(loadingTip(LOADING_TIPS, tips.index, ctx.touch?.active === true));
      tip.classList.remove('is-out');
      labelText.set(text.toUpperCase());
      retrigger(root, 'is-in');
      lastV = easer.current;
      paint(lastV);
      offFrame?.();
      offFrame = ctx.frame(tick);
    },
    set(progress01, text) {
      easer.setTarget(progress01);
      setLabel(text);
    },
    hide() {
      offFrame?.(); offFrame = null;
      window.clearTimeout(swapTimer);
    },
    dispose() {
      offFrame?.();
      window.clearTimeout(swapTimer);
      dispose.dispose();
      root.remove();
    },
  };
}
