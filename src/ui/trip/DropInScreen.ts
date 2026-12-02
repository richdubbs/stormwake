/**
 * DROP IN: the last screen before a trip course, over the live attract orbit. The big glowing button, Trip
 * Intensity and Reduce Flashing, the soundtrack controls and the driving keys. The halo swells hard on every beat
 * of the 150 BPM track while rainbows roll through it, the button and the title; all of it holds still under Reduce
 * Flashing. Every loop is smooth (no steps, nothing blinks).
 * Enter, pad A, pad Start or a click drops in; Escape / B goes back to craft select.
 */
import { ActivationGate } from '../art/titleLogic';
import { button, hintBar, icon } from '../kit/controls';
import { ClassCell, Disposer, el, retrigger } from '../kit/dom';
import type { BaseScreen, UIContext } from '../types';
import { createMiniSpectrum } from './MiniSpectrum';
import { TRIP_COPY } from './logic';
import { attachAudioDrop, createAudioChip, createMusicControls, type MusicControls } from './musicControls';
import { bindTripSettings, createIntensityControl, createReduceControl } from './settingsControls';
import { tripActions, type TripHudSource } from './types';

const ICON_BACK = 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z';

/** One smooth swell per beat of the 150 BPM track. */
export const DROP_PULSE_S = 0.4;
/** One turn of the rainbow. */
const DROP_RAINBOW_S = 3.2;

export const TRIP_DROP_CSS = /* css */ `
.tr-drop__shade { position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(to bottom, rgba(8,4,24,.62), rgba(8,4,24,0) 27%, rgba(8,4,24,0) 58%, rgba(6,4,20,.74)); }
.tr-drop__head { position: absolute; left: 40px; top: 36px; }
.tr-drop__kicker { font-size: 14px; letter-spacing: .3em; text-transform: uppercase; color: #8ff1ff; text-shadow: 0 1px 2px #000; }
.tr-drop__title { margin: 4px 0 2px; font-size: 62px; line-height: 1; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; color: #fff;
  text-shadow: 0 3px 0 rgba(0,0,0,.6), 0 0 18px #ff12c8, 0 0 38px #8a2bff, 0 0 70px #00f0ff;
  animation: tr-rainbow ${DROP_RAINBOW_S}s linear infinite; }
@keyframes tr-rainbow { from { filter: hue-rotate(0deg) saturate(1.5); } to { filter: hue-rotate(360deg) saturate(1.5); } }
.tr-drop__sub { font-size: 21px; letter-spacing: .14em; text-transform: uppercase; color: var(--sw-ink); text-shadow: 0 2px 4px #000; }

.tr-drop__go { position: absolute; left: 50%; top: 214px; width: 440px; margin-left: -220px; }
.tr-drop__halo { position: absolute; left: -150px; right: -150px; top: -96px; bottom: -96px; pointer-events: none; opacity: .8;
  background: radial-gradient(closest-side, rgba(255,18,200,1), rgba(0,240,255,.62) 52%, rgba(125,255,26,.3) 74%, rgba(138,43,255,0)); animation: tr-breathe ${DROP_PULSE_S}s ease-in-out infinite, tr-rainbow ${DROP_RAINBOW_S}s linear infinite; }
@keyframes tr-breathe { 0%, 100% { opacity: .35; transform: scale(.88); } 50% { opacity: 1; transform: scale(1.16); } }
.tr-drop.is-calm .tr-drop__halo { animation: none; opacity: .7; }
.tr-drop.is-calm .tr-drop__title, .tr-drop.is-calm .sw-btn.tr-drop__btn::before { animation: none; }
.sw-btn.tr-drop__btn { width: 100%; min-height: 106px; font-size: 66px; letter-spacing: .12em; --cut: 24px; --edge: #fff; color: #fff; text-shadow: 0 3px 0 rgba(10,4,40,.65), 0 0 22px rgba(255,255,255,.5); }
.sw-btn.tr-drop__btn::before { inset: 3px; background: linear-gradient(100deg, #00b7d8, #7a2bff 48%, #ff12c8); animation: tr-rainbow ${DROP_RAINBOW_S}s linear infinite; }
.sw-btn.tr-drop__btn::after { display: none; }
.sw-btn.tr-drop__btn.is-focus, .sw-btn.tr-drop__btn:hover { transform: scale(1.04); --edge: #fff; }
.sw-btn.tr-drop__btn.is-focus::before, .sw-btn.tr-drop__btn:hover::before { background: linear-gradient(100deg, #00d0f0, #8c48ff 48%, #ff3ad4); box-shadow: inset 0 0 0 4px #fff, inset 0 0 30px rgba(255,255,255,.3); }
.tr-drop__locked { position: absolute; left: 0; right: 0; top: 100%; margin-top: 10px; text-align: center; font-size: 15px; letter-spacing: .14em; text-transform: uppercase; color: #ffd84a; text-shadow: 0 1px 3px #000; }

.tr-drop__panel { position: absolute; left: 50%; top: 358px; width: 500px; margin-left: -250px; --edge: #ffd84a; }
.tr-drop__panel::before, .tr-drop__sound::before { background: linear-gradient(160deg, rgba(14,18,38,.9), rgba(4,9,15,.86)); }
.tr-drop__panel .sw-panel__pad { display: flex; flex-direction: column; gap: 8px; padding: 14px 18px; }

.tr-drop__sound { position: absolute; right: 40px; top: 112px; width: 278px; --edge: #b69bff; }
.tr-drop__sound .sw-panel__pad { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; }

.tr-drop__keys { position: absolute; left: 32px; right: 32px; bottom: 58px; text-align: center; font-style: normal; font-weight: 600; font-size: 13px; letter-spacing: .02em; color: var(--sw-ink); font-stretch: normal; font-variation-settings: normal; text-shadow: 0 1px 3px #000, 0 0 10px #000; }
.tr-drop__hints { position: absolute; left: 0; right: 0; bottom: 22px; display: flex; justify-content: center; text-shadow: 0 1px 3px #000; }
.tr-drop__back { position: absolute; left: 14px; top: 10px; z-index: 2; }
`;

export interface DropInScreen extends BaseScreen {
  readonly dropButton: HTMLButtonElement;
  readonly music: MusicControls;
  show(): void;
}

export function createDropInScreen(ctx: UIContext, source: TripHudSource | undefined): DropInScreen {
  ctx.addStyle('trip-drop', TRIP_DROP_CSS);
  const actions = tripActions(ctx);
  const settings = bindTripSettings(ctx);
  const gate = new ActivationGate(1200);
  const dropIn = (): void => { if (gate.tryFire(performance.now())) actions.dropIn?.(); };

  const go = button('Drop in', { size: 'lg', onClick: dropIn }, ctx.sound);
  go.classList.add('tr-drop__btn');
  const locked = el('div', { class: 'tr-drop__locked', role: 'status', attrs: { hidden: '' } }, TRIP_COPY.locked);
  const intensity = createIntensityControl(ctx, settings);
  const reduce = createReduceControl(ctx, settings);
  const music = createMusicControls(ctx, source, { layout: 'column' });
  const chip = createAudioChip(ctx, source);
  const spectrum = createMiniSpectrum(ctx, source, { width: 246, height: 46 });

  // Escape / pad B go back; on a touch screen this button does (hidden unless the player is on touch)
  const back = button(icon(ICON_BACK, 22), { size: 'icon', variant: 'ghost', label: 'Back', onClick: () => { ctx.sound('back'); ctx.actions.back(); } }, () => undefined);
  back.classList.add('tr-drop__back', 'sw-touch-only');

  const root = el('div', { class: 'sw-screen tr-drop' },
    el('div', { class: 'tr-drop__shade' }), back,
    el('header', { class: 'tr-drop__head sw-in-left' },
      el('div', { class: 'tr-drop__kicker' }, TRIP_COPY.tier),
      el('h1', { class: 'tr-drop__title' }, TRIP_COPY.title),
      el('div', { class: 'tr-drop__sub' }, TRIP_COPY.subtitle)),
    el('div', { class: 'tr-drop__go' }, el('div', { class: 'tr-drop__halo', aria: { hidden: 'true' } }), go, locked),
    el('div', { class: 'tr-drop__panel sw-panel' },
      el('div', { class: 'sw-panel__pad' }, intensity.el, reduce.el)),
    el('div', { class: 'tr-drop__sound sw-panel' },
      el('div', { class: 'sw-panel__pad' },
        el('h3', { class: 'sw-h3' }, 'Soundtrack'), music.el, chip.el, spectrum.el)),
    el('div', { class: 'tr-drop__keys' },
      el('span', { class: 'sw-kb-only' }, TRIP_COPY.driveKeys),
      el('span', { class: 'sw-pad-only' }, TRIP_COPY.drivePad)),
    el('div', { class: 'tr-drop__hints' }, hintBar([
      { kb: 'ENTER', pad: 'A', label: 'Select' },
      { kb: '← →', pad: 'D-PAD', label: 'Adjust' },
      { kb: 'ESC', pad: 'B', label: 'Back' },
    ])));

  const calm = new ClassCell(root, 'is-calm');
  const syncCalm = (): void => calm.set(settings.reduce());
  syncCalm();
  const offSettings = settings.subscribe(syncCalm);

  const tick = (dt: number): void => {
    music.sync();
    chip.sync();
    spectrum.update(dt, settings.reduce());
    const isLocked = source?.status().locked === true;
    if (locked.hidden === isLocked) locked.hidden = !isLocked;
  };

  let whileShown = new Disposer();
  let lastConfirm = -Infinity;
  const hide = (): void => { whileShown.dispose(); };

  return {
    el: root,
    dropButton: go,
    music,
    show() {
      hide();
      whileShown = new Disposer();
      gate.reset();
      lastConfirm = -Infinity;
      music.reset();
      intensity.sync();
      reduce.sync();
      syncCalm();
      tick(0);
      whileShown.add(ctx.frame(tick));
      whileShown.add(attachAudioDrop(document, (f) => music.load(f)));
      retrigger(root, 'is-in');
    },
    hide,
    onNav(nav) {
      if (nav === 'confirm') { lastConfirm = performance.now(); return false; }
      if (nav === 'start') {
        // Enter arrives as 'confirm' + 'start' and must only press what is highlighted; a lone 'start' is pad Start.
        if (performance.now() - lastConfirm < 250) return false;
        ctx.sound('select');
        dropIn();
        return true;
      }
      if (nav === 'back') {
        ctx.sound('back');
        ctx.actions.back();
        return true;
      }
      return false;
    },
    defaultFocus: () => go,
    dispose() {
      hide();
      offSettings();
      intensity.dispose();
      reduce.dispose();
      spectrum.dispose();
      root.remove();
    },
  };
}
