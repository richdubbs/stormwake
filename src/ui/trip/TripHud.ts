/**
 * The passive HUD parts of a trip course as one HudPart: zone banner, MPH dial face, and the audio readout
 * (source chip + 32-band spectrum) that sits above the interactive strip. Hidden on every other course.
 * Add it after the speed gauge so the MPH face paints on top.
 */
import { ClassCell, el } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import { createMiniSpectrum } from './MiniSpectrum';
import { createMphReadout } from './MphReadout';
import { createZoneBanner } from './ZoneBanner';
import { createAudioChip } from './musicControls';
import { bindTripSettings } from './settingsControls';
import { tripCourseOf, type TripHudSource } from './types';

/**
 * In a long flight the chase camera lets the boat climb into the top of the picture, behind the top-middle readouts
 * (on the superjump with Hydro Boost the checkpoint clock covered it). This course's camera is the other courses', so
 * the readouts give way instead: after this long in the air they turn see-through until the boat lands, s.
 */
export const FLIGHT_CLEAR_AFTER_S = 0.4;
/** How solid they stay then: still legible. */
export const FLIGHT_HUD_OPACITY = 0.3;
const TOP_MIDDLE = ['.hA-ccplate', '.hA-cf', '.hb-mp'];

export const TRIP_HUD_CSS = /* css */ `
.tr-hud { position: absolute; inset: 0; pointer-events: none; }
.tr-hud__audio { position: absolute; left: var(--sw-safe, 32px); bottom: 140px; width: 424px; display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; }
.tr-hud__bars { padding: 4px 6px 0; background: rgba(6,12,22,.62); border-bottom: 1px solid rgba(143,241,255,.4); }
${TOP_MIDDLE.map((s) => `.sw-hud.is-trip ${s}`).join(', ')} { transition: opacity .3s ease-in-out; }
${TOP_MIDDLE.map((s) => `.sw-hud.is-trip:has(.tr-hud.is-flying) ${s}`).join(', ')} { opacity: ${FLIGHT_HUD_OPACITY}; }
`;

export function createTripHud(ctx: UIContext, source: TripHudSource | undefined): HudPart {
  ctx.addStyle('trip-hud', TRIP_HUD_CSS);
  const banner = createZoneBanner(ctx);
  const mph = createMphReadout(ctx);
  const chip = createAudioChip(ctx, source);
  const spectrum = createMiniSpectrum(ctx, source, { width: 224, height: 34 });
  const root = el('div', { class: 'tr-hud', attrs: { hidden: '' } }, mph.el,
    el('div', { class: 'tr-hud__audio' }, chip.el, el('div', { class: 'tr-hud__bars' }, spectrum.el)), banner.el);

  const settings = bindTripSettings(ctx);
  let calm = false;
  const calmClass = new ClassCell(root, 'is-calm');
  const syncCalm = (): void => { calm = settings.reduce(); mph.setCalm(calm); calmClass.set(calm); };
  syncCalm();
  const off = settings.subscribe(syncCalm);
  let active = false;
  const flying = new ClassCell(root, 'is-flying');

  return {
    el: root,
    start(layout, spline, mode) {
      active = tripCourseOf(layout) !== null;
      root.hidden = !active;
      flying.set(false);
      banner.start(layout, spline, mode);
      mph.start(layout, spline, mode);
      spectrum.reset();
      chip.sync();
    },
    update(m, dt) {
      if (!active) return;
      flying.set(m.airborne && m.airTime > FLIGHT_CLEAR_AFTER_S);
      banner.update(m, dt);
      mph.update(m, dt);
      spectrum.update(dt, calm);
      chip.sync();
    },
    dispose() { off(); banner.dispose(); mph.dispose(); spectrum.dispose(); root.remove(); },
  };
}
