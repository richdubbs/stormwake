/**
 * Pause overlay (the HUD stays visible but dimmed underneath, UIRoot handles that). Left: a stacked
 * console menu (RESUME / RESTART / PHOTO MODE / SETTINGS / QUIT TO MENU). RESTART and QUIT are
 * arm-to-confirm: the first press arms the button ("CONFIRM QUIT?") for 3 s, the second acts.
 * Right: a controls reference card (spec 2.6). 'back' is handled by UIRoot (it resumes).
 */
import { ArmGate } from '../art/titleLogic';
import { button, hintBar, icon, ICON_GEAR } from '../kit/controls';
import { Disposer, TextCell, el, retrigger } from '../kit/dom';
import { navigable } from '../kit/nav';
import type { PauseScreen, UIContext } from '../types';

const ICON_PLAY = 'M7 4.5v15l13-7.5z';
const ICON_RESTART = 'M12 5V1L7 6l5 5V7c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z';
const ICON_CAMERA = 'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM9 2 7.2 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.2L15 2zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z';
const ICON_QUIT = 'M10.1 15.6 11.5 17l5-5-5-5-1.4 1.4 2.6 2.6H3v2h9.7zM19 3H5a2 2 0 0 0-2 2v4h2V5h14v14H5v-4H3v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z';

/** Controls reference (spec 2.6): action, keyboard keycaps, gamepad glyphs. */
const CONTROLS: readonly { action: string; kb: readonly string[]; pad: readonly string[] }[] = [
  { action: 'Throttle', kb: ['W', '↑'], pad: ['RT'] },
  { action: 'Brake', kb: ['S', '↓'], pad: ['LT'] },
  { action: 'Steer', kb: ['A', 'D'], pad: ['L-STICK'] },
  { action: 'Overdrive', kb: ['SHIFT', 'J'], pad: ['RB'] },
  { action: 'Surge vault', kb: ['SPACE', 'K'], pad: ['A'] },
  { action: 'Reset', kb: ['R'], pad: ['Y'] },
  { action: 'Camera', kb: ['C'], pad: ['LB'] },
  { action: 'Look back', kb: ['V', 'Q'], pad: ['R3'] },
  { action: 'Pause', kb: ['ESC', 'P'], pad: ['START'] },
];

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

.sw-pause__card { right: 40px; width: 420px; }
.sw-pause__card .sw-panel__pad { flex: 1; display: flex; flex-direction: column; padding: 18px 22px 12px; }
.sw-pause__cardhead { margin-bottom: 8px; }
.sw-pause__cols, .sw-pause__row { display: grid; grid-template-columns: 140px 132px 84px; column-gap: 10px; align-items: center; }
.sw-pause__cols > .sw-label { font-size: 13px; letter-spacing: .14em; }
.sw-pause__rows { flex: 1; display: flex; flex-direction: column; margin-top: 6px; }
.sw-pause__row { flex: 1; border-top: 1px solid rgba(130,225,255,.13); }
.sw-pause__act { font-size: 19px; letter-spacing: .06em; text-transform: uppercase; color: var(--sw-ink); white-space: nowrap; }
.sw-pause__keys { display: flex; gap: 6px; align-items: center; }
.sw-pause__keys .sw-key { margin: 0; height: 25px; font-size: 12px; }
.sw-pause__pad .sw-key { border-radius: 13px; padding: 0 9px; border-color: rgba(200,170,255,.6); background: linear-gradient(180deg, #3a3560, #211d3d); }
.sw-pause__hints { position: absolute; left: 44px; bottom: 28px; text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 8px rgba(0,0,0,.9); }
`;

interface ArmButton { readonly el: HTMLButtonElement; disarm(): void }

export function createPauseScreen(ctx: UIContext): PauseScreen {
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
    const gate = new ArmGate(3000);
    const text = new TextCell(label);
    let timer = 0;
    const b = button(
      el('span', { style: 'display:contents' }, glyph(path), el('span', { class: 'sw-pause__label' }, text.node), go(), el('span', { class: 'sw-pause__arm' })),
      {
        variant, size: 'md',
        onClick: () => {
          if (gate.press(performance.now()) === 'arm') {
            text.set(armLabel);
            retrigger(b, 'is-armed');
            window.clearTimeout(timer);
            timer = window.setTimeout(() => api.disarm(), 3000);
            timers.add(timer);
          } else {
            api.disarm();
            onConfirm();
          }
        },
      }, ctx.sound);
    b.style.setProperty('--i', String(idx++ + 1));
    const api: ArmButton = {
      el: b,
      disarm: () => {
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

  const resume = plain('Resume', ICON_PLAY, 'primary', 'lg', () => ctx.actions.resume());
  const restart = armed('Restart', 'Confirm restart?', ICON_RESTART, 'default', () => ctx.actions.restart());
  const photo = plain('Photo mode', ICON_CAMERA, 'default', 'md', () => ctx.actions.enterPhotoMode());
  const settings = plain('Settings', ICON_GEAR, 'default', 'md', () => ctx.openSettings());
  const quit = armed('Quit to menu', 'Confirm quit?', ICON_QUIT, 'danger', () => ctx.actions.quitToMenu());
  arms.push(restart, quit);

  const head = el('div', { class: 'sw-pause__head', style: '--i:0' },
    el('div', { class: 'sw-pause__kicker' }, 'Race paused'),
    el('h1', { class: 'sw-pause__title' }, 'Paused'),
    el('div', { class: 'sw-pause__rule' }));
  const menu = el('div', { class: 'sw-pause__menu sw-panel' },
    el('div', { class: 'sw-pause__stack' }, head, resume, restart.el, photo, settings, quit.el));

  const keycaps = (keys: readonly string[], cls: string): HTMLElement =>
    el('div', { class: `sw-pause__keys ${cls}` }, ...keys.map((k) => el('span', { class: 'sw-key' }, k)));
  const rows = CONTROLS.map((c) => el('div', { class: 'sw-pause__row' },
    el('span', { class: 'sw-pause__act' }, c.action), keycaps(c.kb, 'sw-pause__kb'), keycaps(c.pad, 'sw-pause__pad')));
  const card = el('div', { class: 'sw-pause__card sw-panel' },
    el('div', { class: 'sw-panel__pad' },
      el('div', { class: 'sw-pause__cardhead' }, el('h3', { class: 'sw-h3 sw-cyan' }, 'Controls')),
      el('div', { class: 'sw-pause__cols' }, el('span', { class: 'sw-label' }, 'Action'), el('span', { class: 'sw-label' }, 'Keyboard'), el('span', { class: 'sw-label' }, 'Gamepad')),
      el('div', { class: 'sw-pause__rows' }, ...rows)));

  const hints = el('div', { class: 'sw-pause__hints' }, hintBar([
    { kb: '↑ ↓', pad: 'D-PAD', label: 'Select' },
    { kb: 'ENTER', pad: 'A', label: 'Confirm' },
    { kb: 'ESC', pad: 'B', label: 'Resume' },
  ]));
  const root = el('div', { class: 'sw-screen sw-pause' },
    el('div', { class: 'sw-pause__dim' }), el('div', { class: 'sw-pause__ghost' }, 'Race paused'), menu, card, hints);

  const disarmAll = (): void => { for (const a of arms) a.disarm(); };

  return {
    el: root,
    show() {
      disarmAll();
      retrigger(root, 'is-in');
    },
    hide() { disarmAll(); },
    onNav(nav) {
      if (nav === 'back') disarmAll(); // fall through: UIRoot resumes
      return false;
    },
    defaultFocus: () => resume,
    dispose() {
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
      dispose.dispose();
      root.remove();
    },
  };
}
