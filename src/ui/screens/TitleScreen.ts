/**
 * Title / attract screen: the live 3D flyover shows through; on top sit the chrome STORMWAKE emblem
 * (art/emblem.ts, with its water-caustic reflection sweep), a pulsing PRESS START prompt and a footer.
 * The whole screen is one hit area: a click anywhere, Enter or the pad's A/Start calls actions.start()
 * exactly once per activation (the first user gesture, which also unlocks audio). The graphics switch under the
 * prompt is the exception: clicking it, or Enter / A while it is highlighted, only changes the preset.
 */
import { TRACKS } from '../../tracks/trackCatalog';
import { createEmblem, EMBLEM_CSS, type EmblemArt } from '../art/emblem';
import { ActivationGate, sweepPhase } from '../art/titleLogic';
import { hint } from '../kit/controls';
import { createPerfSwitch } from '../kit/perfSwitch';
import { Disposer, el, retrigger } from '../kit/dom';
import { navigable } from '../kit/nav';
import type { TitleScreen, UIContext } from '../types';

export const TITLE_CSS = /* css */ `
.sw-title__hit { position: absolute; inset: 0; pointer-events: auto; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.sw-title__top { position: absolute; left: 0; right: 0; top: 66px; display: flex; flex-direction: column; align-items: center; pointer-events: none; }
.sw-title.is-in .sw-title__emblem { animation: sw-title-forge .95s var(--sw-ease-out) both; }
.sw-title.is-in .sw-title__tag { animation: sw-in-up .6s var(--sw-ease-out) .55s both; }
.sw-title.is-in .sw-title__prompt { animation: sw-in-up .6s var(--sw-ease-out) .85s both; }
.sw-title.is-in .sw-title__foot > * { animation: sw-fade .8s ease-out 1.2s both; }
@keyframes sw-title-forge { 0% { opacity: 0; transform: scale(1.14) translateY(-14px); } 55% { opacity: 1; } 100% { opacity: 1; transform: none; } }

.sw-title__tag { position: relative; margin-top: -12px; display: flex; align-items: center; justify-content: center; gap: 6px 16px; padding: 10px 44px;
  /* six courses are wider than the stage: the list wraps to a second row instead of running off both edges */
  flex-wrap: wrap; max-width: min(1120px, calc(100% - 96px));
  font-size: 17px; font-weight: 700; letter-spacing: .32em; text-transform: uppercase; color: var(--sw-ink); white-space: nowrap;
  text-shadow: 0 1px 0 rgba(0,0,0,.75), 0 0 12px rgba(0,0,0,.85); }
/* The plate behind the text fades out on all four edges so it reads as part of the logo lockup, not a caption bar. */
.sw-title__tagbg { position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(2,10,20,.6) 18%, rgba(2,10,20,.6) 82%, transparent);
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 30%, #000 70%, transparent);
  mask-image: linear-gradient(to bottom, transparent, #000 30%, #000 70%, transparent); }
.sw-title__tag > :not(.sw-title__tagbg) { position: relative; }
.sw-title__tag::before, .sw-title__tag::after { content: ""; position: absolute; top: 50%; height: 1px; width: 120px; }
.sw-title__tag::before { right: 100%; background: linear-gradient(90deg, transparent, var(--sw-cyan)); }
.sw-title__tag::after { left: 100%; background: linear-gradient(270deg, transparent, var(--sw-cyan)); }
.sw-title__course { display: inline-flex; align-items: center; gap: 16px; }
.sw-title__dot { width: 7px; height: 7px; background: var(--sw-cyan); transform: rotate(45deg); box-shadow: 0 0 8px var(--sw-cyan); flex: none; }

.sw-title__prompt { position: absolute; left: 50%; bottom: 128px; width: 760px; margin-left: -380px; display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 18px 0 14px; pointer-events: auto; cursor: pointer; }
.sw-title__prompt::before { content: ""; position: absolute; inset: -10px -30px; z-index: -1; pointer-events: none;
  background: radial-gradient(ellipse at center, rgba(2,8,14,.62) 0%, rgba(2,8,14,.4) 45%, transparent 72%); }
.sw-title__press { position: relative; display: flex; align-items: center; gap: 22px; font-size: 54px; line-height: 1; font-weight: 800; letter-spacing: .2em;
  padding-left: .2em; text-transform: uppercase; color: #fff; text-shadow: 0 0 22px var(--sw-cyan-glow), 0 0 3px rgba(25,227,255,.8), 0 3px 0 rgba(0,0,0,.6);
  animation: sw-title-pulse 1.7s ease-in-out infinite; }
@keyframes sw-title-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .72; } }
.sw-title__chev { display: inline-flex; gap: 3px; color: var(--sw-cyan); font-size: 30px; letter-spacing: 0; text-shadow: 0 0 12px var(--sw-cyan-glow); }
.sw-title__chev > i { font-style: normal; }
.sw-title__rule { width: 360px; height: 3px; background: linear-gradient(90deg, transparent, var(--sw-cyan) 25%, #e6fdff 50%, var(--sw-cyan) 75%, transparent);
  box-shadow: 0 0 14px var(--sw-cyan-glow); transform-origin: 50% 50%; animation: sw-title-rule 1.7s ease-in-out infinite; }
@keyframes sw-title-rule { 0%, 100% { transform: scaleX(.55); opacity: .6; } 50% { transform: scaleX(1); opacity: 1; } }
.sw-title__sub { display: flex; align-items: center; font-size: 17px; letter-spacing: .16em; color: #cfeeff; text-transform: uppercase;
  text-shadow: 0 1px 0 rgba(0,0,0,.7), 0 0 10px rgba(0,0,0,.8); }
.sw-title__sub .sw-key { height: 26px; font-size: 13px; padding: 0 10px; margin-right: 10px; }
.sw-title__prompt.is-focus .sw-title__press { text-shadow: 0 0 30px var(--sw-cyan), 0 0 3px rgba(25,227,255,.9), 0 3px 0 rgba(0,0,0,.6); }

.sw-title__foot { position: absolute; left: var(--sw-safe); right: var(--sw-safe); bottom: 22px; display: flex; justify-content: space-between; align-items: center; pointer-events: none;
  font-size: 14px; letter-spacing: .18em; text-transform: uppercase; color: #a9c6da; text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 8px rgba(0,0,0,.9); }
.sw-title__foot .sw-mono { font-size: 13px; letter-spacing: .08em; text-transform: none; }
.sw-title__foot .sw-key { margin-right: 8px; }

/* the graphics switch: centred between the prompt and the footer, its caption always readable */
.sw-title .sw-perf { position: absolute; left: 50%; bottom: 68px; transform: translateX(-50%); }
.sw-title.is-in .sw-perf { animation: sw-fade .6s ease-out 1s both; }
`;

export function createTitleScreen(ctx: UIContext): TitleScreen {
  ctx.addStyle('emblem', EMBLEM_CSS);
  ctx.addStyle('title', TITLE_CSS);
  const dispose = new Disposer();
  const gate = new ActivationGate();

  const emblem: EmblemArt = createEmblem(860);
  const emblemBox = el('div', { class: 'sw-title__emblem' }, emblem.el);
  emblemBox.setAttribute('aria-label', 'STORMWAKE');
  const tag = el('div', { class: 'sw-title__tag' },
    el('span', { class: 'sw-title__tagbg' }),
    el('span', { class: 'sw-badge' }, 'PHASE II'),
    // every course that can be raced, in catalog order
    // (a diamond stays with its course name when the list wraps)
    ...TRACKS.filter((t) => t.playable).map((t) => el('span', { class: 'sw-title__course' }, el('span', { class: 'sw-title__dot' }), el('span', {}, t.name))));
  const top = el('div', { class: 'sw-title__top' }, emblemBox, tag);

  const chev = (): HTMLElement => el('span', { class: 'sw-title__chev' }, el('i', {}, '▶'), el('i', {}, '▶'), el('i', {}, '▶'));
  const chevL = chev();
  chevL.style.transform = 'scaleX(-1)';
  const prompt = el('div', { class: 'sw-title__prompt', role: 'button' },
    el('div', { class: 'sw-title__press' }, chevL, el('span', { class: 'sw-no-touch' }, 'PRESS START'), el('span', { class: 'sw-touch-only' }, 'TAP TO START'), chev()),
    el('div', { class: 'sw-title__rule' }),
    el('div', { class: 'sw-title__sub' }, el('span', { class: 'sw-no-touch' }, hint('ENTER', 'A', 'or click to race')), el('span', { class: 'sw-touch-only' }, 'tap anywhere to race')));
  prompt.setAttribute('aria-label', 'Press start');

  const foot = el('div', { class: 'sw-title__foot' },
    el('span', { class: 'sw-mono' }, 'v0.5 · PHASE II'),
    el('span', { class: 'sw-kb-only' }, el('span', { class: 'sw-key' }, 'O'), 'SETTINGS'));

  const hit = el('div', { class: 'sw-title__hit' });
  const perf = createPerfSwitch(ctx);
  perf.el.classList.add('sw-perf--open');
  const root = el('div', { class: 'sw-screen sw-title' }, hit, top, prompt, perf.el, foot);
  dispose.add(() => perf.dispose());

  let elapsed = 0;
  let offFrame: (() => void) | null = null;
  let offResize: (() => void) | null = null;

  const fire = (): boolean => {
    if (gate.tryFire(performance.now())) {
      ctx.actions.start();
      ctx.sound('select');
    }
    return true;
  };
  /** A click that lands on the title while the settings drawer is open must not start the race. */
  const drawerOpen = (): boolean => root.closest('.sw-root')?.querySelector('.sw-drawer[data-open="true"]') != null;
  navigable(prompt, { confirm: () => { fire(); } });
  dispose.listen(hit, 'click', () => { if (!drawerOpen()) fire(); });
  dispose.listen(prompt, 'click', () => { if (!drawerOpen()) fire(); });
  // A mouse that used the switch hands the highlight back when it leaves, so Enter still does what PRESS START says.
  // A highlight moved there by keys or pad stays: no pointer leaves.
  dispose.listen(perf.el, 'pointerleave', () => {
    if (!ctx.settingsOpen() && perf.el.classList.contains('is-focus')) ctx.focus(prompt);
  });

  const tick = (dt: number): void => {
    if (document.hidden) return; // nothing to show; the shared rAF loop is paused by the browser anyway
    elapsed += dt;
    const phase = sweepPhase(elapsed);
    emblem.paint(phase, elapsed);
  };

  return {
    el: root,
    show() {
      gate.reset();
      elapsed = 0;
      emblem.setPixelScale(ctx.pixelScale());
      offResize?.();
      offResize = ctx.onResize(() => emblem.setPixelScale(ctx.pixelScale()));
      retrigger(root, 'is-in');
      offFrame?.(); offFrame = null;
      tick(0);
      // Reduced motion: one static frame, no sweep loop.
      const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!calm) offFrame = ctx.frame(tick);
    },
    hide() {
      offFrame?.(); offFrame = null;
      offResize?.(); offResize = null;
    },
    onNav(nav) {
      if (nav === 'start') return fire();
      if (nav === 'confirm') {
        // Something else owns the focus (the graphics switch or the settings gear): let it act.
        const f = root.closest('.sw-root')?.querySelector('.is-focus');
        if (f && f !== prompt) return false;
        return fire();
      }
      return false;
    },
    defaultFocus: () => prompt,
    dispose() {
      offFrame?.(); offResize?.();
      dispose.dispose();
      emblem.dispose();
      root.remove();
    },
  };
}
