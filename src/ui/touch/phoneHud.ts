/**
 * Phone layout of the racing HUD. Every part keeps its own markup and update code; here each one is only scaled down
 * around its anchor corner and, for the speed dial, moved to the bottom middle so the two thumb clusters (steering bar
 * and small buttons on one side, BOOST / JUMP / BRAKE on the other, see ui/touch/layout.ts) have the corners to
 * themselves. Parts are scaled with `transform` on their root: none of them uses a transform there for its own work.
 *
 * Nothing here is verified on a real phone: the rectangles were measured in an emulated browser (dev/phone-shots.mjs
 * --audit), at 844x390, 667x375 and 390x844.
 */
import { C, P } from './phoneSel';

export const PHONE_HUD_CSS = /* css */ `
/* ── position badge + lap panel: top left ── */
${C} .hA-pos { left: 14px; top: 8px; transform: scale(.56); transform-origin: 0 0; }
/* ── checkpoint clock and mode panel: top middle ── */
${C} .hA-cc { top: 8px; transform: scale(.66); transform-origin: 50% 0; }
${C} .hb-mp { top: 8px; transform: scale(.66); transform-origin: 50% 0; }
/* ── minimap: top right ── */
${C} .hb-mm { right: 14px; top: 8px; transform: scale(.56); transform-origin: 100% 0; }
/* ── speed dial: bottom middle, between the two thumb clusters ── */
${C} .hb-sg, ${C} .tr-mph { right: auto; left: 50%; margin-left: -120px; bottom: 4px; transform: scale(.5); transform-origin: 50% 100%; }
/* ── portrait: three parts do not fit in one row. The clock shrinks between the badge and the minimap, the dial stands
   above the small buttons (--tc-lt: how high the left cluster reaches from the bottom edge, in CSS px, from the touch layer) ── */
${P} .hA-cc { left: 176px; right: 126px; transform: scale(.4); }
${P} .hb-mp { left: 214px; width: 456px; margin-left: 0; transform: scale(.38); transform-origin: 0 0; }
${P} .hb-sg, ${P} .tr-mph { left: 14px; margin-left: 0; bottom: calc((var(--tc-lt, 150) + 10) * var(--sw-tap, 44px) / 44); transform-origin: 0 100%; }
/* ── Synesthesia: its MPH face takes the dial's place; the music strip is the pause menu's panel too, so it goes ── */
${C} .tr-strip { display: none; }
/* the music chip and spectrum go under the minimap, the zone banner between the lap panel and the steering bar */
${C} .tr-hud__audio { left: auto; right: var(--sw-safe, 20px); bottom: auto; top: 138px; transform: scale(.6); transform-origin: 100% 0; }
${C} .tr-zone { top: 200px; left: 14px; }
${C} .tr-zone__name { font-size: 28px; }
/* ── callouts and the start lights: a little smaller, same anchors ── */
${C} .hA-cf { top: 24%; }
${C} .hA-cb { --base: 30px; }
${C} .hA-ss__stack { transform: scale(.72); }
`;
