/**
 * The existing HUD on a trip course. It keeps its own full-strength colours, reds included. It drops the slipstream's
 * edge glow (nothing tints the edges of this course's picture while you drive) and adds one rule about strobing: a full-screen edge wash is a single smooth pulse (never a double blink), and EdgeFx asks
 * TripHudSource.requestHudFlash before each one, which keeps washes at least a beat apart. Everything here is
 * scoped to `.sw-hud.is-trip` (Hud sets the class when the layout has a trip block).
 */

/** The alert colour of trip courses (the HUD theme's crimson), for the minimap and speed dial, and its glow. */
export const TRIP_ALERT = '#ff2a4b';
export const TRIP_ALERT_RGB = '255,42,75';

/** The one shape of every trip wash: seconds, the fraction at which it peaks, and the peak opacity. */
export const TRIP_WASH = { seconds: 0.38, peakAt: 0.32, alpha: 0.7 } as const;

const T = '.sw-hud.is-trip';

export const TRIP_SAFE_HUD_CSS = /* css */ `
/* full-screen edge washes: one smooth pulse each */
${T} .hb-ef .hb-ef__f.is-on { animation: tr-wash ${TRIP_WASH.seconds}s linear 1; }
@keyframes tr-wash { 0% { opacity: 0; } ${TRIP_WASH.peakAt * 100}% { opacity: ${TRIP_WASH.alpha}; } 100% { opacity: 0; } }

/* No colour wash round the screen edges. The slipstream cue keeps its thin wind streaks; the wide cyan glow behind
   them, hardly visible over a bright sea, lay over this dark course like a filter on the lens. */
${T} .hb-ef .hb-ef__edge { display: none; }

/* the pickup flash on the speed dial's boost bar */
${T} .hb-sg__bflash.is-on { animation: tr-wash ${TRIP_WASH.seconds}s linear 1; }
`;
