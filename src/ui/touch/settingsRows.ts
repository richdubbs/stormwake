/**
 * The touch group of the settings drawer's GAMEPLAY page: control size, auto throttle, tilt steering, hide controls,
 * left-handed layout and fullscreen. The rows are shown only while the player is on touch (`.sw-touch-only`); every
 * change goes straight to the settings store, which the touch layer already listens to.
 *
 * Tilt: switching it on asks for the motion sensor from inside the tap (iOS only allows that from a gesture). If the
 * browser says no, the switch goes back off and the row says why.
 */
import { TOUCH_SIZE_MAX, TOUCH_SIZE_MIN } from '../../core/SettingsStore';
import { sliderRow, toggleRow, type SliderApi, type ToggleApi } from '../kit/controls';
import { el } from '../kit/dom';
import type { UIContext } from '../types';

export interface TouchSettingsRows {
  /** Group label then the rows, in page order. */
  readonly nodes: readonly HTMLElement[];
  /** Re-read every row from the store (the drawer calls it when settings change or it opens). */
  sync(): void;
}

/** Percent text of a size multiplier (1 -> "100%"). */
export const formatTouchSize = (v: number): string => `${Math.round(v * 100)}%`;

/** Why the motion sensor could not be switched on, in words for the row. */
export function tiltRefusal(result: 'granted' | 'denied' | 'unsupported'): string {
  if (result === 'denied') return 'Motion access was refused. Allow it in the browser settings and try again.';
  if (result === 'unsupported') return 'This browser or connection has no motion sensor (a plain http address has none).';
  return '';
}

const sub = (row: HTMLElement, text: string): HTMLElement => {
  const s = el('span', { class: 'sw-row__sub', text });
  row.querySelector('.sw-row__name')?.appendChild(s);
  return s;
};

export function createTouchSettingsRows(ctx: UIContext): TouchSettingsRows {
  const settings = ctx.settings;
  const touch = ctx.touch ?? null;
  const s0 = settings.settings;
  const sound = (k: Parameters<UIContext['sound']>[0]): void => ctx.sound(k);
  const nodes: HTMLElement[] = [];
  const add = <T extends HTMLElement>(node: T): T => { node.classList.add('sw-touch-only'); nodes.push(node); return node; };

  add(el('div', { class: 'sw-set__group' }, 'Touch controls'));

  const size: { el: HTMLElement; slider: SliderApi } = sliderRow('Control size', {
    min: TOUCH_SIZE_MIN, max: TOUCH_SIZE_MAX, step: 0.05, value: s0.touchSize, format: formatTouchSize,
    onChange: (v) => settings.update({ touchSize: v }),
  }, sound);
  size.el.classList.add('sw-set__row--sliderstack');
  sub(size.el, 'Buttons and the steering bar.');
  add(size.el);

  const auto: ToggleApi = toggleRow('Auto throttle', s0.touchAutoThrottle, (v) => settings.update({ touchAutoThrottle: v }), sound);
  sub(auto.el, 'The gas is held for you. Off adds a THROTTLE button.');
  add(auto.el);

  const tiltNote = el('span', { class: 'sw-row__sub sw-set__warn' });
  tiltNote.hidden = true;
  let tilt: ToggleApi;
  tilt = toggleRow('Tilt steering', s0.touchTilt, (v) => {
    tiltNote.hidden = true;
    if (!v) { settings.update({ touchTilt: false }); return; }
    // asked from inside the tap: iOS only shows its motion prompt for a call made by a gesture
    const ask = touch ? touch.requestTilt() : Promise.resolve('unsupported' as const);
    void ask.then((r) => {
      if (r === 'granted') { settings.update({ touchTilt: true }); return; }
      tilt.set(false);
      settings.update({ touchTilt: false });
      tiltNote.textContent = tiltRefusal(r);
      tiltNote.hidden = false;
    });
  }, sound);
  sub(tilt.el, 'Tip the phone like a wheel. The steering bar still works.');
  tilt.el.querySelector('.sw-row__name')?.appendChild(tiltNote);
  add(tilt.el);

  const hidden: ToggleApi = toggleRow('Hide controls', s0.touchHidden, (v) => settings.update({ touchHidden: v }), sound);
  sub(hidden.el, 'No on-screen buttons (for tilt, a keyboard or a pad).');
  add(hidden.el);

  const mirror: ToggleApi = toggleRow('Left-handed layout', s0.touchMirror, (v) => settings.update({ touchMirror: v }), sound);
  sub(mirror.el, 'Swap the two sides: buttons left, steering right.');
  add(mirror.el);

  let full: ToggleApi | null = null;
  if (touch?.fullscreen.available()) {
    full = toggleRow('Fullscreen', touch.fullscreen.active(), () => { void touch.fullscreen.toggle(); }, sound);
    sub(full.el, 'Hides the browser bars.');
    add(full.el);
  }

  // These rows are tapped, not walked with keys or a pad; nothing in the drawer's key navigation should land on them.
  for (const n of nodes) if (n.classList.contains('sw-row')) n.setAttribute('data-nav-skip', '');

  return {
    nodes,
    sync() {
      const s = settings.settings;
      size.slider.set(s.touchSize);
      auto.set(s.touchAutoThrottle);
      tilt.set(s.touchTilt);
      hidden.set(s.touchHidden);
      mirror.set(s.touchMirror);
      full?.set(touch?.fullscreen.active() ?? false);
    },
  };
}
