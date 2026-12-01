/**
 * Pause-menu panel for trip courses: Trip Intensity, Reduce Flashing, soundtrack source, upload, mic and mute.
 * It fills the gap between the pause menu and the controls card (428..712 of 1280), so the pause screen only has
 * to append it. Everything is a kit navigable, so pad and keyboard reach it with the existing spatial nav.
 */
import { Disposer, el } from '../kit/dom';
import type { UIContext } from '../types';
import { createMiniSpectrum } from './MiniSpectrum';
import { attachAudioDrop, createAudioChip, createMusicControls, type MusicControls } from './musicControls';
import { bindTripSettings, createIntensityControl, createReduceControl } from './settingsControls';
import type { TripHudSource } from './types';

export const TRIP_PAUSE_CSS = /* css */ `
.tr-pause { position: absolute; left: 428px; width: 284px; top: 50%; margin-top: -214px; min-height: 428px; --edge: #b69bff; }
.tr-pause::before { background: linear-gradient(160deg, rgba(14,18,38,.94), rgba(4,9,15,.91)); }
.tr-pause .sw-panel__pad { display: flex; flex-direction: column; gap: 7px; padding: 14px 14px 12px; }
.tr-pause .sw-row { gap: 10px; padding-left: 10px; padding-right: 10px; }
.tr-pause .tr-reduce > .sw-row__name { font-size: 16px; letter-spacing: .05em; }
.tr-pause__readout { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
`;

export interface TripPausePanel {
  readonly el: HTMLElement;
  readonly music: MusicControls;
  show(): void;
  hide(): void;
  dispose(): void;
}

export function createTripPausePanel(ctx: UIContext, source: TripHudSource | undefined): TripPausePanel {
  ctx.addStyle('trip-pause', TRIP_PAUSE_CSS);
  const settings = bindTripSettings(ctx);
  const intensity = createIntensityControl(ctx, settings);
  const reduce = createReduceControl(ctx, settings);
  const music = createMusicControls(ctx, source, { layout: 'column' });
  const chip = createAudioChip(ctx, source);
  const spectrum = createMiniSpectrum(ctx, source, { width: 252, height: 26 });
  const root = el('div', { class: 'tr-pause sw-panel', role: 'group', aria: { label: 'Trip and sound' }, attrs: { hidden: '' } },
    el('div', { class: 'sw-panel__pad' },
      el('h3', { class: 'sw-h3' }, 'Trip & sound'),
      intensity.el, reduce.el, music.el,
      el('div', { class: 'tr-pause__readout' }, chip.el, spectrum.el)));

  let whileShown = new Disposer();
  let shown = false;
  const hide = (): void => {
    if (!shown) return;
    shown = false;
    root.hidden = true;
    whileShown.dispose();
  };

  return {
    el: root,
    music,
    show() {
      if (shown) return;
      shown = true;
      root.hidden = false;
      whileShown = new Disposer();
      whileShown.add(ctx.frame((dt) => { music.sync(); chip.sync(); spectrum.update(dt, settings.reduce()); }));
      whileShown.add(attachAudioDrop(document, (f) => music.load(f)));
      music.reset();
      chip.sync();
      intensity.sync();
      reduce.sync();
    },
    hide,
    dispose() { hide(); intensity.dispose(); reduce.dispose(); spectrum.dispose(); root.remove(); },
  };
}
