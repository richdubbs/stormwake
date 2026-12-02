/**
 * Pause overlay (the HUD stays visible but dimmed underneath, UIRoot handles that). Left: a stacked
 * console menu (RESUME / RESTART / PHOTO MODE / SETTINGS / QUIT TO MENU). RESTART and QUIT are
 * arm-to-confirm: the first press arms the button ("CONFIRM QUIT?") for 3 s, the second acts.
 * Right: a controls reference card (spec 2.6). 'back' is handled by UIRoot (it resumes).
 * The menu also carries the HIGH QUALITY / HIGH PERFORMANCE switch; on a trip course the music and trip panel
 * (trip/TripPausePanel) fills the gap between the two.
 */
import { GLYPH_CSS, keycaps, padChips } from '../art/settingsGlyphs';
import { DRIVE_BINDINGS } from '../art/settingsLogic';
import { ActivationGate, ArmGate } from '../art/titleLogic';
import { button, hintBar, icon, ICON_GEAR } from '../kit/controls';
import { createPerfSwitch } from '../kit/perfSwitch';
import { Disposer, TextCell, el, retrigger } from '../kit/dom';
import { navigable } from '../kit/nav';
import { TOUCH_HELP } from '../touch/help';
import { createTripPausePanel, type TripPausePanel } from '../trip/TripPausePanel';
import type { TripHudSource } from '../trip/types';
import type { PauseScreen, UIContext } from '../types';

const ICON_PLAY = 'M7 4.5v15l13-7.5z';
const ICON_RESTART = 'M12 5V1L7 6l5 5V7c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z';
const ICON_CAMERA = 'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM9 2 7.2 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.2L15 2zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z';
const ICON_QUIT = 'M10.1 15.6 11.5 17l5-5-5-5-1.4 1.4 2.6 2.6H3v2h9.7zM19 3H5a2 2 0 0 0-2 2v4h2V5h14v14H5v-4H3v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z';

/** Shorter names for the card (the full spec wording lives in DRIVE_BINDINGS, the single source of truth for keys and pad glyphs). */
const SHORT_NAME: Readonly<Record<string, string>> = {
  brake: 'Brake', steer: 'Steer', reset: 'Reset', camera: 'Camera', pause: 'Pause', pitch: 'Air pitch',
};

export const PAUSE_CSS = /* css */ `
/* z-index 4: above the HUD's own z-indexed parts (callouts = 3), below notices (5) and the gear (6). */
.sw-pause { z-index: 4; }
.sw-pause__dim { position: absolute; inset: 0; pointer-events: none; animation: sw-fade .3s ease-out both;
  background: linear-gradient(to right, rgba(2,6,12,.55), rgba(2,6,12,.12) 40%, rgba(2,6,12,.12) 62%, rgba(2,6,12,.5)), rgba(2,6,12,.3); }
.sw-pause__ghost { position: absolute; left: -14px; bottom: -34px; font-size: 190px; line-height: 1; font-weight: 800; letter-spacing: .01em; white-space: nowrap; text-transform: uppercase;
  color: transparent; -webkit-text-stroke: 2px rgba(130,225,255,.16); pointer-events: none; }
.sw-pause.is-in .sw-pause__ghost { animation: sw-in-left .8s var(--sw-ease-out) both; }

/* Both panels are heavier than the kit default so the dimmed HUD behind them recedes into a soft ghost. */
.sw-pause__menu, .sw-pause__card { position: absolute; top: 50%; margin-top: -214px; min-height: 428px; display: flex; flex-direction: column; }
.sw-pause__menu::before, .sw-pause__card::before { background: linear-gradient(160deg, rgba(10,20,32,.93), rgba(4,9,15,.9)); }
.sw-pause.is-in .sw-pause__menu, .sw-pause.is-in .sw-pause__card { animation: sw-fade .3s ease-out both; }
.sw-pause__menu { left: 40px; width: 376px; }
.sw-pause__stack { display: flex; flex-direction: column; gap: 9px; padding: 20px 22px 24px; }
.sw-pause__head { margin: 0 0 8px; }
.sw-pause__kicker { display: flex; align-items: center; gap: 10px; font-size: 14px; letter-spacing: .3em; color: var(--sw-cyan); text-transform: uppercase; }
.sw-pause__kicker::before { content: ""; width: 26px; height: 4px; background: var(--sw-cyan); transform: skewX(-30deg); box-shadow: 0 0 10px var(--sw-cyan); }
.sw-pause__title { margin: 4px 0 0; font-size: 64px; line-height: .95; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: #fff;
  text-shadow: 0 0 26px var(--sw-cyan-glow), 0 4px 0 rgba(0,0,0,.55); }
.sw-pause__rule { margin-top: 12px; height: 3px; width: 100%; background: linear-gradient(90deg, var(--sw-cyan), rgba(25,227,255,0)); }
.sw-pause.is-in .sw-pause__stack > * { animation: sw-in-left .45s var(--sw-ease-out) both; animation-delay: calc(var(--i, 0) * 50ms + 80ms); }
.sw-pause__stack .sw-btn { width: 100%; justify-content: flex-start; padding-left: 20px; padding-right: 18px; gap: 14px; }
.sw-pause__stack .sw-btn.sw-btn--lg { padding-left: 22px; min-height: 56px; }
.sw-pause__stack .sw-btn svg { flex: none; }
.sw-pause__label { flex: 1 1 auto; text-align: left; white-space: nowrap; }
.sw-pause__go { flex: none; opacity: 0; transform: translateX(-8px); transition: opacity .15s, transform .2s var(--sw-ease-spring); font-style: normal; font-size: 16px; }
.sw-pause__stack .sw-btn.is-focus .sw-pause__go { opacity: 1; transform: none; }
.sw-pause__arm { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: currentColor; transform-origin: 0 50%; transform: scaleX(0); opacity: 0; }
.sw-pause__stack .sw-btn.is-armed .sw-pause__arm { opacity: .9; animation: sw-pause-arm 3s linear forwards; }
@keyframes sw-pause-arm { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.sw-pause__stack .sw-btn.is-armed { --edge: var(--sw-amber); color: #ffe2a0; filter: drop-shadow(0 0 12px rgba(255,178,26,.7)); }
.sw-pause__stack .sw-btn.is-armed::before { background: linear-gradient(180deg, rgba(120,70,0,.95), rgba(52,28,0,.95)); }
.sw-pause__stack .sw-btn--danger.is-armed { --edge: #ff8a9c; color: #fff; filter: drop-shadow(0 0 12px rgba(255,42,75,.7)); }
.sw-pause__stack .sw-btn--danger.is-armed::before { background: linear-gradient(180deg, #d4153a, #7d0a22); }

.sw-pause__card { right: 40px; width: 516px; }
.sw-pause__card .sw-panel__pad { flex: 1; display: flex; flex-direction: column; padding: 16px 22px 10px; }
.sw-pause__cardhead { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 6px; }
.sw-pause__cols, .sw-pause__row { display: grid; grid-template-columns: 126px 156px 1fr; column-gap: 12px; align-items: center; }
.sw-pause__cols > .sw-label { font-size: 13px; letter-spacing: .14em; }
.sw-pause__rows { flex: 1; display: flex; flex-direction: column; margin-top: 4px; }
.sw-pause__row { flex: 1; border-top: 1px solid rgba(130,225,255,.13); }
.sw-pause__act { font-size: 18px; letter-spacing: .05em; text-transform: uppercase; color: var(--sw-ink); white-space: nowrap; }
/* The glyph chips come from the settings drawer's binding viewer; here they are a touch smaller and never wrap. */
.sw-pause__card .sw-set__caps, .sw-pause__card .sw-set__pads { flex-wrap: nowrap; gap: 5px; }
.sw-pause__card .sw-set__caps .sw-key { height: 26px; min-width: 28px; font-size: 13px; padding: 0 6px; }
.sw-pause__card .sw-pad { height: 26px; font-size: 13px; }
.sw-pause__card .sw-pad > span { padding: 0 7px; }
.sw-pause__card .sw-pad > span + span { padding: 0 6px; }
.sw-pause__card .sw-pad__disc { width: 18px; height: 18px; }
.sw-pause__hints { position: absolute; left: 44px; bottom: 28px; text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 8px rgba(0,0,0,.9); }
/* the touch card (what each on-screen control does) replaces the key / pad reference while the player is on touch */
.sw-pause__card--touch { display: none; }
.sw-root[data-input="touch"] .sw-pause__card--keys { display: none; }
.sw-root[data-input="touch"] .sw-pause__card--touch { display: flex; }
.sw-pause__trow { display: grid; grid-template-columns: 112px 1fr; column-gap: 12px; align-items: center; flex: 1; border-top: 1px solid rgba(130,225,255,.13); }
.sw-pause__tact { font-size: 18px; letter-spacing: .05em; text-transform: uppercase; color: var(--sw-ink); white-space: nowrap; }
.sw-pause__thow { font-size: 16px; line-height: 1.2; color: var(--sw-dim); }
`;


interface ArmButton { readonly el: HTMLButtonElement; disarm(): void; isArmed(): boolean }

export function createPauseScreen(ctx: UIContext, tripSource?: TripHudSource): PauseScreen {
  ctx.addStyle('settings-glyphs', GLYPH_CSS); // keycap / pad-chip styles shared with the binding viewer (idempotent per key)
  ctx.addStyle('pause', PAUSE_CSS);
  const dispose = new Disposer();
  const arms: ArmButton[] = [];
  const timers = new Set<number>();
  let idx = 0;

  const glyph = (path: string): SVGSVGElement => icon(path, 22);
  const go = (): HTMLElement => el('span', { class: 'sw-pause__go' }, '▶');

  const plain = (
    label: string, path: string, variant: 'primary' | 'default', size: 'lg' | 'md', onClick: () => void,
  ): HTMLButtonElement => {
    const b = button(
      el('span', { style: 'display:contents' }, glyph(path), el('span', { class: 'sw-pause__label' }, label), go()),
      { variant, size, onClick }, ctx.sound);
    b.style.setProperty('--i', String(idx++ + 1));
    return b;
  };

  /** Arm-to-confirm button: first press arms (label swaps, bar counts down), second press acts. */
  const armed = (
    label: string, armLabel: string, path: string, variant: 'danger' | 'default', onConfirm: () => void,
  ): ArmButton => {
    const gate = new ArmGate(3000, 350);
    const text = new TextCell(label);
    let timer = 0;
    let armedNow = false;
    const b = button(
      el('span', { style: 'display:contents' }, glyph(path), el('span', { class: 'sw-pause__label' }, text.node), go(), el('span', { class: 'sw-pause__arm' })),
      {
        variant, size: 'md',
        onClick: () => {
          const r = gate.press(performance.now());
          if (r === 'arm') {
            armedNow = true;
            text.set(armLabel);
            retrigger(b, 'is-armed');
            window.clearTimeout(timer);
            timer = window.setTimeout(() => api.disarm(), 3000);
            timers.add(timer);
          } else if (r === 'confirm') {
            api.disarm();
            onConfirm();
          } // 'ignore': a double tap right after arming. Stay armed, do nothing.
        },
      }, ctx.sound);
    b.style.setProperty('--i', String(idx++ + 1));
    const api: ArmButton = {
      el: b,
      isArmed: () => armedNow,
      disarm: () => {
        armedNow = false;
        gate.disarm();
        window.clearTimeout(timer);
        timers.delete(timer);
        text.set(label);
        b.classList.remove('is-armed');
      },
    };
    // Moving focus away cancels the pending confirmation. (No confirm handler: NavScope falls back to click().)
    navigable(b, { blur: () => api.disarm() });
    return api;
  };

  const resumeGate = new ActivationGate(450);
  /** Resume exactly once per press, whichever route (RESUME button, pad Start, P) delivers it. */
  const doResume = (): void => { if (resumeGate.tryFire(performance.now())) ctx.actions.resume(); };
  const resume = plain('Resume', ICON_PLAY, 'primary', 'lg', doResume);
  const restart = armed('Restart', 'Confirm restart?', ICON_RESTART, 'default', () => ctx.actions.restart());
  const photo = plain('Photo mode', ICON_CAMERA, 'default', 'md', () => ctx.actions.enterPhotoMode());
  const settings = plain('Settings', ICON_GEAR, 'default', 'md', () => ctx.openSettings());
  const perf = createPerfSwitch(ctx, { layout: 'stack' });
  perf.el.style.setProperty('--i', String(idx++ + 1));
  const quit = armed('Quit to menu', 'Confirm quit?', ICON_QUIT, 'danger', () => ctx.actions.quitToMenu());
  arms.push(restart, quit);

  const head = el('div', { class: 'sw-pause__head', style: '--i:0' },
    el('div', { class: 'sw-pause__kicker' }, 'Race paused'),
    el('h1', { class: 'sw-pause__title' }, 'Paused'),
    el('div', { class: 'sw-pause__rule' }));
  const menu = el('div', { class: 'sw-pause__menu sw-panel' },
    el('div', { class: 'sw-pause__stack' }, head, resume, restart.el, photo, settings, perf.el, quit.el));

  const rows = DRIVE_BINDINGS.map((b) => el('div', { class: 'sw-pause__row' },
    el('span', { class: 'sw-pause__act' }, SHORT_NAME[b.id] ?? b.action), keycaps(b.keys), padChips(b.pad)));
  const card = el('div', { class: 'sw-pause__card sw-pause__card--keys sw-panel' },
    el('div', { class: 'sw-panel__pad' },
      el('div', { class: 'sw-pause__cardhead' }, el('h3', { class: 'sw-h3 sw-cyan' }, 'Controls')),
      el('div', { class: 'sw-pause__cols' }, el('span', { class: 'sw-label' }, 'Action'), el('span', { class: 'sw-label' }, 'Keyboard'), el('span', { class: 'sw-label' }, 'Gamepad')),
      el('div', { class: 'sw-pause__rows' }, ...rows)));
  const touchCard = el('div', { class: 'sw-pause__card sw-pause__card--touch sw-panel' },
    el('div', { class: 'sw-panel__pad' },
      el('div', { class: 'sw-pause__cardhead' }, el('h3', { class: 'sw-h3 sw-cyan' }, 'Touch controls')),
      el('div', { class: 'sw-pause__rows' }, ...TOUCH_HELP.map(([act, how]) => el('div', { class: 'sw-pause__trow' },
        el('span', { class: 'sw-pause__tact' }, act), el('span', { class: 'sw-pause__thow' }, how))))));

  const hints = el('div', { class: 'sw-pause__hints' }, hintBar([
    { kb: '↑ ↓', pad: 'D-PAD', label: 'Select' },
    { kb: 'ENTER', pad: 'A', label: 'Confirm' },
    { kb: 'ESC \u00B7 P', pad: 'B \u00B7 START', label: 'Resume' },
  ]));
  const root = el('div', { class: 'sw-screen sw-pause' },
    el('div', { class: 'sw-pause__dim' }), el('div', { class: 'sw-pause__ghost' }, 'Race paused'), menu, card, touchCard, hints);

  const disarmAll = (): void => { for (const a of arms) a.disarm(); };
  let lastConfirm = -Infinity;
  let tripPanel: TripPausePanel | null = null; // built on the first pause of a trip course

  return {
    el: root,
    show(trip = false) {
      disarmAll();
      resumeGate.reset();
      lastConfirm = -Infinity;
      if (trip && !tripPanel) {
        tripPanel = createTripPausePanel(ctx, tripSource);
        root.insertBefore(tripPanel.el, hints);
      }
      if (trip) tripPanel?.show(); else tripPanel?.hide();
      retrigger(root, 'is-in');
    },
    hide() { disarmAll(); tripPanel?.hide(); },
    onNav(nav) {
      const now = performance.now();
      if (nav === 'confirm') { lastConfirm = now; return false; }
      if (nav === 'start') {
        // Enter is reported as 'confirm' + 'start'; only a lone 'start' (pad Start / Options, P) resumes.
        if (now - lastConfirm < 250) return false;
        ctx.sound('back');
        doResume();
        return true;
      }
      if (nav === 'back') {
        // Esc cancels a pending RESTART / QUIT confirmation first; only with nothing armed does it resume (UIRoot).
        if (arms.some((a) => a.isArmed())) { disarmAll(); ctx.sound('back'); return true; }
        return false;
      }
      return false;
    },
    defaultFocus: () => resume,
    dispose() {
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
      perf.dispose();
      tripPanel?.dispose();
      dispose.dispose();
      root.remove();
    },
  };
}
