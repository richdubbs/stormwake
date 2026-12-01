/**
 * MPH face for the speed dial on trip courses. It lies exactly over the SpeedGauge (hud/SpeedGauge.ts), hides
 * that dial's knot digits, "KT" label and knot ticks, and draws MPH ones; arcs, tachometer and boost bar are the
 * gauge's own. The rules use :has() on this part, so every other course is untouched. Under Reduce Flashing it
 * also stops the gauge's overspeed and boost flicker.
 */
import { AttrCell, ClassCell, TextCell, el, svg } from '../kit/dom';
import { MAX_DIAL_KT, polar, sane } from '../hud/partsBLogic';
import type { HudPart, UIContext } from '../types';
import { BOOST_BAR_LABEL, displayMph, mphTicks } from './logic';
import { tripCourseOf } from './types';

// mirrors the dial geometry in hud/SpeedGauge.ts
const BOX = 240;
const C = 120;
const R_SPEED = 94;
const W_SPEED = 11;

const ACTIVE = '.sw-hud:has(.tr-mph:not([hidden]))';
const CALM = '.sw-hud:has(.tr-mph.is-calm:not([hidden]))';

export const TRIP_MPH_CSS = /* css */ `
${ACTIVE} .hb-sg__num, ${ACTIVE} .hb-sg__unit, ${ACTIVE} .hb-sg__dial .hb-sg__tick:not(.hb-sg__tick--tach) { visibility: hidden; }
${CALM} .hb-sg, ${CALM} .hb-sg * { animation: none !important; }
${CALM} .hb-sg__num::after { opacity: 0 !important; }
.tr-mph { position: absolute; right: var(--sw-safe, 32px); bottom: var(--sw-safe, 32px); width: ${BOX}px; height: ${BOX}px; pointer-events: none; font-style: normal; text-align: center; }
.tr-mph > svg { position: absolute; left: 0; top: 0; width: ${BOX}px; height: ${BOX}px; }
.tr-mph__tick { fill: none; stroke: rgba(190,225,245,.55); stroke-width: 1.4px; }
.tr-mph__tick--major { stroke: rgba(235,248,255,.95); stroke-width: 2.2px; }
.tr-mph__num { position: absolute; left: 0; width: 100%; top: 74px; font-family: var(--sw-mono); font-weight: 800; font-size: 58px; line-height: 58px; letter-spacing: -.01em;
  font-variant-numeric: tabular-nums; color: #fff; white-space: pre; text-shadow: 0 2px 0 rgba(0,0,0,.7), 0 0 2px #02080e, 0 0 14px rgba(0,0,0,.75); }
.tr-mph__lead { opacity: .16; }
.tr-mph.is-over .tr-mph__num { color: #7df9ff; text-shadow: 0 0 8px rgba(125,249,255,.9), 0 0 24px rgba(80,160,255,.7), 0 2px 0 rgba(0,0,0,.7), 0 0 2px #02080e; }
.tr-mph__boost { position: absolute; left: 0; width: 100%; top: 183px; font-weight: 800; font-style: italic; font-size: 13px; line-height: 15px; letter-spacing: .06em; text-indent: .06em;
  white-space: nowrap; color: #8ff1ff; text-shadow: 0 1px 0 rgba(0,0,0,.85), 0 0 8px rgba(0,0,0,.85); }
.tr-mph__unit { position: absolute; left: 0; width: 100%; top: 133px; font-weight: 800; font-style: italic; font-size: 15px; line-height: 16px; letter-spacing: .3em; text-indent: .3em;
  color: var(--sw-dim); text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 8px rgba(0,0,0,.8); }
`;

const MPH_STR: readonly string[] = Array.from({ length: 1000 }, (_, i) => String(i));
const LEAD = ['00', '0', '']; // dim padding, by digit count - 1

export interface MphReadout extends HudPart { setCalm(on: boolean): void }

export function createMphReadout(ctx: UIContext): MphReadout {
  ctx.addStyle('trip-mph', TRIP_MPH_CSS);
  const minorPath = svg('path', { class: 'tr-mph__tick' });
  const majorPath = svg('path', { class: 'tr-mph__tick tr-mph__tick--major' });
  const lead = new TextCell(LEAD[0]!);
  const value = new TextCell('0');
  const digits = el('div', { class: 'tr-mph__num' }, el('span', { class: 'tr-mph__lead' }, lead.node), value.node);
  const root = el('div', { class: 'tr-mph', attrs: { hidden: '' } },
    svg('svg', { viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true' }, minorPath, majorPath),
    digits, el('div', { class: 'tr-mph__unit' }, 'MPH'), el('div', { class: 'tr-mph__boost' }, BOOST_BAR_LABEL));
  const minor = new AttrCell(minorPath, 'd');
  const major = new AttrCell(majorPath, 'd');
  const over = new ClassCell(root, 'is-over');
  const calm = new ClassCell(root, 'is-calm');
  let active = false;
  let lastOd = Number.NaN;
  let last = -1;

  const rebuild = (od: number): void => {
    let small = '';
    let big = '';
    for (const t of mphTicks(od)) {
      const a = polar(C, C, R_SPEED + W_SPEED / 2 + 3, t.deg);
      const b = polar(C, C, R_SPEED + W_SPEED / 2 + (t.major ? 11 : 7), t.deg);
      const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (t.major) big += seg; else small += seg;
    }
    minor.set(small);
    major.set(big);
  };

  return {
    el: root,
    setCalm: (on) => calm.set(on),
    start(layout) {
      active = tripCourseOf(layout)?.speedUnit === 'mph';
      root.hidden = !active;
      lastOd = Number.NaN;
      last = -1;
    },
    update(m) {
      if (!active) return;
      const od = sane(m.overdriveKt, 1, MAX_DIAL_KT, 190); // the same fallback as the gauge underneath
      if (od !== lastOd) { lastOd = od; rebuild(od); }
      const mph = displayMph(m.speedKt);
      if (mph !== last) {
        last = mph;
        lead.set(LEAD[mph < 10 ? 0 : mph < 100 ? 1 : 2]!);
        value.set(MPH_STR[mph]!);
      }
      over.set(m.overspeed === true);
    },
    dispose() { root.remove(); },
  };
}
