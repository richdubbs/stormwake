/**
 * Large glowing zone name, shown once per entry per lap. It fades in and out (.35 s, .6 s, also under reduced
 * motion), never blinks; while it shows, rainbows roll through it and it swells on the beat (still under Reduce
 * Flashing). It sits in the free left lane under the lap panel so it cannot collide with the checkpoint clock, the
 * slalom / gauntlet panel, the callouts or the start gauge.
 */
import { zoneIndexAt, type ZoneDef } from '../../core/trip';
import { AttrCell, ClassCell, StyleCell, TextCell, el } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import { ZONE_COLOURS, ZoneAnnouncer } from './logic';
import { tripCourseOf } from './types';

export const ZONE_FADE_IN_S = 0.35;
export const ZONE_FADE_OUT_S = 0.6;
export const ZONE_HOLD_S = 2.6;

export const TRIP_ZONE_CSS = /* css */ `
.tr-zone { position: absolute; left: var(--sw-safe, 32px); top: 352px; padding: 8px 56px 10px 18px; pointer-events: none; opacity: 0; --zc: #8ff1ff;
  border-left: 5px solid var(--zc); background: linear-gradient(90deg, rgba(8,6,24,.74), rgba(8,6,24,.5) 70%, rgba(8,6,24,0));
  transition: opacity ${ZONE_FADE_OUT_S}s ease-in-out; }
.tr-zone.is-on { opacity: 1; transition: opacity ${ZONE_FADE_IN_S}s ease-in-out; }
.tr-zone__kicker { font-size: 14px; letter-spacing: .34em; text-transform: uppercase; color: var(--zc); text-shadow: 0 1px 2px #000; }
.tr-zone__name { margin-top: 2px; font-size: 40px; line-height: 1.05; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; color: #fff;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 0 0 14px var(--zc), 0 0 30px var(--zc); }
.tr-zone.is-on .tr-zone__name { transform-origin: left center;
  animation: tr-zone-rainbow 3.2s linear infinite, tr-zone-swell 0.4s ease-in-out infinite; }
@keyframes tr-zone-rainbow { from { filter: hue-rotate(0deg) saturate(1.5); } to { filter: hue-rotate(360deg) saturate(1.5); } }
@keyframes tr-zone-swell { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.07); } }
.tr-hud.is-calm .tr-zone .tr-zone__name { animation: none; }
/* The kit cuts every transition to nothing under reduced motion; a large name must still fade, not pop. */
@media (prefers-reduced-motion: reduce) {
  .sw-root .tr-zone { transition-duration: ${ZONE_FADE_OUT_S}s !important; }
  .sw-root .tr-zone.is-on { transition-duration: ${ZONE_FADE_IN_S}s !important; }
}
`;

export function createZoneBanner(ctx: UIContext): HudPart {
  ctx.addStyle('trip-zone', TRIP_ZONE_CSS);
  const kicker = new TextCell('');
  const name = new TextCell('');
  const root = el('div', { class: 'tr-zone', role: 'status', aria: { live: 'polite' } },
    el('div', { class: 'tr-zone__kicker' }, kicker.node), el('div', { class: 'tr-zone__name' }, name.node));
  const on = new ClassCell(root, 'is-on');
  const zoneAttr = new AttrCell(root, 'data-zone');
  const colour = new StyleCell(root, '--zc');
  const announcer = new ZoneAnnouncer();
  let zones: readonly ZoneDef[] = [];
  let lapLength = 1;
  let left = 0;

  return {
    el: root,
    start(layout, spline) {
      lapLength = spline.mainLength;
      zones = tripCourseOf(layout)?.zones ?? [];
      announcer.reset();
      left = 0;
      on.set(false);
    },
    update(m, dt) {
      if (left > 0) {
        left -= dt;
        if (left <= 0 || m.phase === 'finished') { left = 0; on.set(false); }
      }
      // nothing during the grid and 3-2-1: the start gauge owns the screen then
      if (zones.length === 0 || m.phase !== 'racing' || m.countdown >= 0) return;
      const i = announcer.update(zoneIndexAt(m.mainS, zones, lapLength), zones.length);
      if (i < 0) return;
      const z = zones[i]!;
      kicker.set(`Zone ${i + 1} / ${zones.length}`);
      name.set(z.name);
      zoneAttr.set(z.key);
      colour.set(ZONE_COLOURS[z.key]);
      left = ZONE_HOLD_S;
      on.set(true);
    },
    dispose() { root.remove(); },
  };
}
