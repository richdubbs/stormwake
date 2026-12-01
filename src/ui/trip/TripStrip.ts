/**
 * The interactive HUD strip: mute, upload, mic, built-in and a compact Trip Intensity slider. It lives in its
 * own layer (not inside the aria-hidden, click-through HUD). Every control gives up DOM focus as soon as it has
 * been used, so a later Space or arrow press drives the boat and never also operates the strip.
 *
 * IT DOES NOT STAY ON SCREEN. No other course has a panel there, and it sat over the water edge and the rivals.
 * It shows for a few seconds whenever the race HUD appears, then tucks away together with the spectrum above it.
 * It comes back while the pointer is at its corner and for a moment when it has a new message; the pause menu
 * always has the same controls (TripPausePanel). A live microphone's ON AIR chip never tucks away.
 */
import { ClassCell, Disposer, el } from '../kit/dom';
import type { UIContext } from '../types';
import { attachAudioDrop, createMusicControls, type MusicControls } from './musicControls';
import { bindTripSettings, createIntensityControl } from './settingsControls';
import type { TripHudSource } from './types';

/** The strip stays out this long after the race HUD appears, s. */
export const STRIP_INTRO_S = 3.5;
/** And this long after the pointer last moved at its corner, or after a new message, s. */
export const STRIP_LINGER_S = 3;
/** How near the pointer has to come to the strip to bring it back, px. */
export const STRIP_REACH_PX = 48;

export const TRIP_STRIP_CSS = /* css */ `
.tr-strip { position: absolute; left: var(--sw-safe, 32px); bottom: 44px; width: 424px; padding: 8px 8px 6px; display: flex; flex-direction: column; gap: 4px; pointer-events: auto;
  background: linear-gradient(160deg, rgba(16,14,40,.72), rgba(4,9,18,.62)); border: 1px solid rgba(182,155,255,.42); border-left: 3px solid #b69bff;
  transition: opacity .35s ease-in-out, visibility 0s; }
.tr-strip.is-tucked { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .35s ease-in-out, visibility 0s .35s; }
.sw-root:has(.tr-strip.is-tucked) .tr-hud__bars, .sw-root:has(.tr-strip.is-tucked) .tr-hud__audio .tr-chip:not(.is-live) { visibility: hidden; }
.tr-strip .tr-music__msg { position: absolute; left: 0; bottom: -22px; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

/** Drop DOM focus if it is on, or inside, `root`. */
export function releaseFocusWithin(root: HTMLElement, doc: Pick<Document, 'activeElement'>): void {
  const active = doc.activeElement as HTMLElement | null;
  if (active && root.contains(active)) active.blur();
}

export interface TripStrip {
  readonly el: HTMLElement;
  readonly music: MusicControls;
  show(): void;
  hide(): void;
  dispose(): void;
}

export function createTripStrip(ctx: UIContext, source: TripHudSource | undefined): TripStrip {
  ctx.addStyle('trip-strip', TRIP_STRIP_CSS);
  const music = createMusicControls(ctx, source, { layout: 'strip' });
  const intensity = createIntensityControl(ctx, bindTripSettings(ctx), { compact: true });
  const root = el('div', { class: 'tr-strip', role: 'group', aria: { label: 'Music and trip controls' }, attrs: { hidden: '' } },
    music.el, intensity.el);

  const always = new Disposer();
  let whileShown = new Disposer();
  let shown = false;
  const release = (): void => releaseFocusWithin(root, document);
  /** Also clear the kit's own highlight. Only while shown: the press may just have opened the pause menu. */
  const rest = (): void => { if (shown) ctx.focus(null); };
  // cancelling mousedown stops a press from taking focus at all; the listeners below cover every other route
  always.listen(root, 'mousedown', (e) => e.preventDefault());
  for (const type of ['pointerup', 'pointercancel', 'change']) always.listen(root, type, release);
  always.listen(root, 'click', () => { release(); rest(); });
  always.listen(root, 'pointerleave', rest);

  const tucked = new ClassCell(root, 'is-tucked');
  let left = STRIP_INTRO_S;
  let message = '';
  /** Bring the strip out, for at least this long. */
  const keep = (seconds: number): void => {
    left = Math.max(left, seconds);
    tucked.set(false);
  };
  const near = (e: Event): void => {
    const { clientX, clientY } = e as PointerEvent;
    const box = root.getBoundingClientRect?.();
    if (!box || !(box.width > 0)) return;
    if (clientX >= box.left - STRIP_REACH_PX && clientX <= box.right + STRIP_REACH_PX
      && clientY >= box.top - STRIP_REACH_PX && clientY <= box.bottom + STRIP_REACH_PX) keep(STRIP_LINGER_S);
  };
  const count = (dt: number): void => {
    const now = music.el.querySelector?.('.tr-music__msg')?.textContent ?? '';
    if (now !== message) {
      message = now;
      if (now !== '') keep(STRIP_LINGER_S);
    }
    if (left <= 0) return;
    left -= Math.min(Math.max(dt, 0), 0.25);
    if (left <= 0) tucked.set(true);
  };

  const hide = (): void => {
    if (!shown) return;
    release();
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
      whileShown.add(ctx.frame((dt) => { music.sync(); count(dt); }));
      whileShown.listen(document, 'pointermove', near);
      whileShown.add(attachAudioDrop(document, (f) => music.load(f)));
      // a drag that starts on the slider may be released anywhere
      whileShown.listen(document, 'pointerup', release);
      music.reset();
      intensity.sync();
      left = 0;
      message = music.el.querySelector?.('.tr-music__msg')?.textContent ?? '';
      keep(STRIP_INTRO_S);
    },
    hide,
    dispose() { hide(); always.dispose(); intensity.dispose(); root.remove(); },
  };
}
