/**
 * Bottom-right sculpted speedometer / tachometer fused with the segmented Surge Boost bar.
 *
 * One 240x240 reference-px dial: a 240 degree knot arc over the top (cool zone up to the boat's natural top
 * speed, an electric "overspeed" zone beyond it), a thinner tachometer arc inside it, big mono knot digits in
 * the middle, and the 12-segment boost bar curving along the open bottom of the ring so the two read as one
 * instrument. Everything animated is CSS (pulses, crackle, flashes); JS only writes a cell when a quantised
 * value changed (speed 0.5 kt, fuel 0.05 s, rpm 1/60).
 */
import { MAX_FUEL } from '../../core/types';
import { AttrCell, ClassCell, Quantised, StyleCell, TextCell, el, retrigger, svg } from '../kit/dom';
import { TRIP_ALERT } from '../trip/flashSafeHud';
import { tripCourseOf } from '../trip/types';
import type { HudPart, UIContext } from '../types';
import {
  BOOST_SEGMENTS, DIAL_START_DEG, FUEL_STEPS, MAX_DIAL_KT, arcPath, baseFrac, boostReadiness, buildTicks, clamp, clamp01, dialAngle,
  displayKt, fin, fmtFuel, fuelTone, polar, sane, segmentFill, seeded, speedFrac, zoneFills,
} from './partsBLogic';

const BOX = 240;
const CX = 120;
const CY = 120;
const R_DISC = 116;
const R_SPEED = 94;
const W_SPEED = 11;
const R_TACH = 76;
const R_BOOST = 94;
const SEG_FROM = 144; // boost bar spans 144 deg (left) -> 36 deg (right) along the bottom, 9 deg per second
const SEG_PITCH = 9;
const SEG_W = 11.4;
const SEG_H = 13;
const RPM_RED = 0.86;

const CSS = /* css */ `
.hb-sg { position: absolute; right: var(--sw-safe); bottom: var(--sw-safe); width: ${BOX}px; height: ${BOX}px; pointer-events: none;
  --bc1: #a6f8ff; --bc2: #00e5ff; --bc3: rgba(0,229,255,.55); --ac: #19e3ff; --ink: #ffffff; --unit: var(--sw-dim); }
.hb-sg[data-tone="1"] { --bc1: #ffe08a; --bc2: #ffb21a; --bc3: rgba(255,178,26,.55); }
.hb-sg[data-tone="2"] { --bc1: #ffb27a; --bc2: #ff3a3f; --bc3: rgba(255,58,63,.6); }
.hb-sg.is-hyper { --bc1: #fff4b0; --bc2: #ffd000; --bc3: rgba(255,208,0,.6); }
.hb-sg.is-over { --ac: var(--sw-electric); --ink: #eaffff; --unit: var(--sw-electric); }
.hb-sg > svg, .hb-sg__heat, .hb-sg__read, .hb-sg__bflash { position: absolute; left: 0; top: 0; width: ${BOX}px; height: ${BOX}px; overflow: visible; }
.hb-sg > svg { display: block; }

/* heat glow behind the dial (overspeed only) */
.hb-sg__heat { opacity: 0; border-radius: 50%; margin: -14px 0 0 -14px; width: ${BOX + 28}px; height: ${BOX + 28}px;
  background: radial-gradient(circle, rgba(125,249,255,0) 52%, rgba(125,249,255,.40) 70%, rgba(40,160,255,.14) 84%, rgba(40,160,255,0) 100%); }
.hb-sg.is-over .hb-sg__heat { animation: hb-sg-heat .42s ease-in-out infinite alternate; }
@keyframes hb-sg-heat { 0% { opacity: .55; transform: scale(.97); } 100% { opacity: 1; transform: scale(1.03); } }

/* dial furniture */
.hb-sg__track { fill: none; stroke-width: ${W_SPEED}px; stroke: rgba(150,190,215,.17); }
.hb-sg__track--hot { stroke: rgba(125,249,255,.20); }
.hb-sg__tach-track { fill: none; stroke-width: 4px; stroke: rgba(150,190,215,.2); }
.hb-sg__tach-red { fill: none; stroke-width: 4px; stroke: rgba(255,58,63,.5); }
.hb-sg__tick { fill: none; stroke: rgba(190,225,245,.55); stroke-width: 1.4px; }
.hb-sg__tick--major { stroke: rgba(235,248,255,.95); stroke-width: 2.2px; }
.hb-sg__tick--tach { stroke: rgba(190,225,245,.32); stroke-width: 1.2px; }
.hb-sg__rim { fill: none; stroke: rgba(130,225,255,.26); stroke-width: 1.2px; }
.hb-sg__bevel-l { fill: none; stroke: rgba(255,255,255,.42); stroke-width: 2px; stroke-linecap: round; }
.hb-sg__bevel-d { fill: none; stroke: rgba(0,0,0,.45); stroke-width: 3px; stroke-linecap: round; }
.hb-sg__well { fill: rgba(0,0,0,.20); stroke: rgba(130,225,255,.10); stroke-width: 1px; }
.hb-sg__rim2 { fill: none; stroke: rgba(130,225,255,.10); stroke-width: 1px; stroke-dasharray: 2 5; }
.hb-sg__base-line { stroke: #fff; stroke-width: 2.4px; }
.hb-sg__base-tri { fill: var(--sw-amber); stroke: rgba(2,8,14,.8); stroke-width: 1px; }

/* fills */
.hb-sg__glow { fill: none; stroke-linecap: butt; }
.hb-sg__fill { fill: none; stroke-width: ${W_SPEED}px; stroke-linecap: butt; }
.hb-sg__tach { fill: none; stroke-width: 4px; stroke-linecap: butt; stroke: rgba(235,248,255,.92); }
.hb-sg.is-red .hb-sg__tach { stroke: #ff6a3a; }
.hb-sg__needle { transform-origin: ${CX}px ${CY}px; }
.hb-sg__needle-bar { fill: #fff; }
.hb-sg__needle-tri { fill: #fff; stroke: rgba(2,8,14,.85); stroke-width: 1px; }
.hb-sg.is-over .hb-sg__glow--a { stroke-opacity: .2; }
.hb-sg.is-over .hb-sg__glow--b { stroke-opacity: .42; }
.hb-sg.is-over > svg.hb-sg__fills { animation: hb-sg-arcflash .24s steps(2, jump-none) infinite alternate; }
@keyframes hb-sg-arcflash { 0% { opacity: .82; } 100% { opacity: 1; } }

/* readouts */
.hb-sg__read { display: block; text-align: center; font-style: normal; }
.hb-sg__num { position: absolute; left: 0; width: 100%; top: 74px; font-family: var(--sw-mono); font-weight: 800; font-size: 58px; line-height: 58px; letter-spacing: -.01em;
  font-variant-numeric: tabular-nums; color: var(--ink); white-space: pre;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 1px 0 0 #02080e, -1px 0 0 #02080e, 0 -1px 0 #02080e, 0 0 14px rgba(0,0,0,.75); }
.hb-sg__lead { opacity: .16; }
.hb-sg.is-over .hb-sg__num { color: var(--sw-electric);
  text-shadow: 0 0 6px rgba(125,249,255,.95), 0 0 18px rgba(80,200,255,.85), 0 0 34px rgba(60,140,255,.7), 0 2px 0 rgba(0,0,0,.7), 0 0 2px #02080e; }
/* the flash is a white duplicate of the digits (data-t) whose OPACITY pulses: no colour/paint animation */
.hb-sg__num::after { content: attr(data-t); position: absolute; left: 0; right: 0; top: 0; color: #f4ffff; text-shadow: none; opacity: 0; }
.hb-sg.is-over .hb-sg__num::after { animation: hb-sg-numflash .26s steps(2, jump-none) infinite alternate; }
@keyframes hb-sg-numflash { 0% { opacity: 0; } 100% { opacity: .9; } }
.hb-sg__unit { position: absolute; left: 0; width: 100%; top: 133px; font-family: var(--sw-display); font-weight: 800; font-size: 15px; line-height: 16px;
  letter-spacing: .3em; text-indent: .3em; color: var(--unit); text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 8px rgba(0,0,0,.8); }
.hb-sg__over { position: absolute; left: 0; width: 100%; top: 54px; font-family: var(--sw-display); font-weight: 800; font-size: 15px; line-height: 18px;
  letter-spacing: .1em; text-indent: .1em; color: var(--sw-electric); opacity: 0; text-shadow: 0 0 8px rgba(125,249,255,.9), 0 0 2px #02080e, 0 1px 0 rgba(0,0,0,.8); }
.hb-sg.is-over .hb-sg__over { opacity: 1; animation: hb-sg-over .26s steps(2, jump-none) infinite alternate; }
@keyframes hb-sg-over { 0% { transform: translateX(-1px) scale(1); } 100% { transform: translateX(1px) scale(1.04); } }
.hb-sg__fuel { position: absolute; left: 0; width: 100%; top: 157px; display: flex; justify-content: center; align-items: center; gap: 5px;
  font-family: var(--sw-mono); font-weight: 800; font-size: 21px; line-height: 22px; letter-spacing: 0; font-variant-numeric: tabular-nums; white-space: nowrap; color: #fff;
  text-shadow: 0 2px 0 rgba(0,0,0,.7), 1px 0 0 #02080e, -1px 0 0 #02080e, 0 0 10px rgba(0,0,0,.8); }
.hb-sg__bolt { width: 11px; height: 17px; flex: none; fill: var(--bc2); stroke: rgba(2,8,14,.85); stroke-width: 1.2px; filter: drop-shadow(0 0 4px var(--bc3)); }
.hb-sg__fuelv { display: inline-block; min-width: 5ch; text-align: right; }
.hb-sg.is-hyper .hb-sg__fuel { color: var(--sw-gold); font-size: 18px; }
.hb-sg.is-hyper .hb-sg__fuelv { min-width: 0; text-align: left; }
.hb-sg[data-ready="0"] .hb-sg__fuel { color: var(--sw-faint); }

/* boost bar */
.hb-sg__seg-bg { fill: rgba(6,14,22,.78); stroke: rgba(150,200,230,.34); stroke-width: 1px; }
.hb-sg__seg-fl { transform-box: fill-box; transform-origin: 0 50%; transform: scaleX(var(--p, 0)); }
.hb-sg__seg-hl { fill: rgba(255,255,255,.7); transform-box: fill-box; transform-origin: 0 50%; transform: scaleX(var(--p, 0)); }
.hb-sg > svg.hb-sg__bglow { position: absolute; left: 0; top: 150px; width: ${BOX}px; height: 90px; opacity: 0; filter: blur(5px); }
.hb-sg[data-ready="1"] .hb-sg__bglow { opacity: .55; animation: hb-sg-ready 1.5s ease-in-out infinite; }
.hb-sg[data-ready="2"] .hb-sg__bglow { opacity: .8; animation: hb-sg-vault 1.0s ease-in-out infinite; }
.hb-sg.is-od .hb-sg__bglow { animation: hb-sg-burn .22s steps(2, jump-none) infinite alternate; opacity: .95; }
@keyframes hb-sg-ready { 0%, 100% { opacity: .35; } 50% { opacity: .75; } }
@keyframes hb-sg-vault { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
@keyframes hb-sg-burn { 0% { opacity: .75; } 100% { opacity: 1; } }
.hb-sg__hyper { fill: none; stroke: var(--sw-gold); stroke-width: 1.6px; stroke-dasharray: 6 4; }
.hb-sg > svg.hb-sg__hyperl { opacity: 0; }
.hb-sg.is-hyper > svg.hb-sg__hyperl { opacity: 1; animation: hb-sg-hyper .9s ease-in-out infinite alternate; }
@keyframes hb-sg-hyper { 0% { opacity: .55; } 100% { opacity: 1; } }
.hb-sg__bflash { opacity: 0; --fk: #ffffff; }
.hb-sg__bflash path { stroke: var(--fk); }
.hb-sg__bflash.is-on { animation: hb-sg-bflash .5s ease-out 1; }
@keyframes hb-sg-bflash { 0% { opacity: 1; } 100% { opacity: 0; } }

/* overspeed crackle: three static SVG layers, each flickers as a whole (opacity + transform, composited) */
.hb-sg > svg.hb-sg__bolts { opacity: 0; }
.hb-sg.is-over > svg.hb-sg__bolts { animation: hb-sg-bolt .7s steps(1, end) infinite; }
.hb-sg__arc-bolt { fill: none; stroke: #eaffff; stroke-width: 1.5px; stroke-linejoin: miter; stroke-linecap: square; }
.hb-sg__arc-bolt--glow { stroke: rgba(80,210,255,.55); stroke-width: 4px; }
@keyframes hb-sg-bolt {
  0% { opacity: 0; transform: translate(0,0); } 6% { opacity: 1; transform: translate(1.5px,-1px); } 14% { opacity: .25; transform: translate(-1px,1px); }
  22% { opacity: 1; transform: translate(.5px,1.5px); } 30% { opacity: 0; } 58% { opacity: 0; } 62% { opacity: 1; transform: translate(-1.5px,0); }
  70% { opacity: 0; } 100% { opacity: 0; } }

/* status chips above the dial */
.hb-sg__chips { position: absolute; left: 0; right: 0; bottom: 100%; margin-bottom: 0; display: flex; gap: 8px; align-items: flex-end; justify-content: center; height: 26px; }
.hb-sg__chip { display: none; align-items: center; gap: 6px; height: 24px; padding: 0 12px 0 10px; font-family: var(--sw-display); font-weight: 800; font-size: 15px; letter-spacing: .12em;
  text-transform: uppercase; white-space: nowrap; color: #021018;
  clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%); }
.hb-sg__chip.is-on { display: inline-flex; animation: hb-sg-chipin .26s var(--sw-ease-spring) both; }
.hb-sg__chip--od { position: relative; background: linear-gradient(180deg, #ffd27a, #ff6a3a 85%); }
.hb-sg__chip--od::after { content: ""; position: absolute; inset: 0; background: #fff; opacity: 0; }
.hb-sg__chip--od.is-on::after { animation: hb-sg-odpulse .5s ease-in-out .26s infinite alternate; }
.hb-sg__chip--air { background: linear-gradient(180deg, #d6f7ff, #36cfee); font-family: var(--sw-mono); font-style: normal; text-transform: none; letter-spacing: .02em; font-size: 15px; min-width: 92px; justify-content: center; }
.hb-sg__chip svg { position: static; width: 10px; height: 14px; fill: #021018; }
@keyframes hb-sg-chipin { from { opacity: 0; transform: translateY(7px) scale(.88); } to { opacity: 1; transform: none; } }
@keyframes hb-sg-odpulse { 0% { opacity: 0; } 100% { opacity: .3; } }
`;

const BOLT_PATH = 'M3.2 0L0 9.4h4.2L2.2 17l7.2-10.2H5.4L8.6 0z';

let counter = 0;

const FILL_STR: string[] = Array.from({ length: FUEL_STEPS + 1 }, (_, i) => String(i / FUEL_STEPS));
/** Knot readout strings, built once: no per-frame string allocation. */
const KT_STR: string[] = Array.from({ length: 1000 }, (_, i) => String(i));
const KT_FULL: string[] = Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, '0'));
const KT_LEAD = ['00', '0', '']; // by number of digits - 1

/** Random-ish but fixed bolt polylines around the dial (cosmetic, deterministic). */
function boltPoints(rnd: () => number, a0: number, r0: number, r1: number, steps: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const r = r0 + ((r1 - r0) * i) / steps;
    const jitter = i === 0 || i === steps ? 0 : (rnd() - 0.5) * 11;
    const p = polar(CX, CY, r, a0 + jitter / (r * 0.0175));
    pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export function createSpeedGauge(ctx: UIContext): HudPart {
  ctx.addStyle('hudb-speedgauge', CSS);
  const id = counter++;
  const gid = (n: string): string => `hbsg-${n}-${id}`;

  // ── static dial ───────────────────────────────────────────────────────────────
  const defs = svg('defs', undefined,
    svg('radialGradient', { id: gid('disc'), cx: '50%', cy: '42%', r: '62%' },
      svg('stop', { offset: '0%', 'stop-color': 'rgb(10,20,32)', 'stop-opacity': '.74' }),
      svg('stop', { offset: '100%', 'stop-color': 'rgb(4,9,15)', 'stop-opacity': '.58' })),
    svg('linearGradient', { id: gid('cool'), gradientUnits: 'userSpaceOnUse', x1: 20, y1: 0, x2: 220, y2: 0 },
      svg('stop', { offset: '0%', 'stop-color': '#1796ff' }),
      svg('stop', { offset: '55%', 'stop-color': '#19e3ff' }),
      svg('stop', { offset: '100%', 'stop-color': '#c4fbff' })),
    svg('linearGradient', { id: gid('over'), gradientUnits: 'userSpaceOnUse', x1: 20, y1: 0, x2: 220, y2: 0 },
      svg('stop', { offset: '0%', 'stop-color': '#2fd8ff' }),
      svg('stop', { offset: '55%', 'stop-color': '#7df9ff' }),
      svg('stop', { offset: '100%', 'stop-color': '#ffffff' })),
    svg('linearGradient', { id: gid('hot'), gradientUnits: 'userSpaceOnUse', x1: 120, y1: 20, x2: 220, y2: 160 },
      svg('stop', { offset: '0%', 'stop-color': '#7df9ff' }),
      svg('stop', { offset: '100%', 'stop-color': '#ffffff' })),
    svg('linearGradient', { id: gid('boost'), x1: 0, y1: 0, x2: 0, y2: 1 },
      svg('stop', { offset: '0%', style: 'stop-color: var(--bc1)' }),
      svg('stop', { offset: '100%', style: 'stop-color: var(--bc2)' })),
  );
  // the CSS references gradients by a fixed name; map it onto this instance's ids with a tiny scoped override
  const idStyle = `.hb-sg[data-i="${id}"] .hb-sg__fill--cool { stroke: url(#${gid('cool')}); }
.hb-sg[data-i="${id}"] .hb-sg__fill--hot { stroke: url(#${gid('hot')}); }
.hb-sg[data-i="${id}"].is-over .hb-sg__fill--cool { stroke: url(#${gid('over')}); }
.hb-sg[data-i="${id}"] .hb-sg__seg-fl { fill: url(#${gid('boost')}); }`;
  ctx.addStyle(`hudb-speedgauge-${id}`, idStyle);

  const trackCool = svg('path', { class: 'hb-sg__track', 'stroke-linecap': 'butt' });
  const trackHot = svg('path', { class: 'hb-sg__track hb-sg__track--hot', 'stroke-linecap': 'butt' });
  const tachTrack = svg('path', { class: 'hb-sg__tach-track', d: arcPath(CX, CY, R_TACH, DIAL_START_DEG, DIAL_START_DEG + 240) });
  const tachRed = svg('path', { class: 'hb-sg__tach-red', d: arcPath(CX, CY, R_TACH, DIAL_START_DEG + 240 * RPM_RED, DIAL_START_DEG + 240) });
  const ticksMinor = svg('path', { class: 'hb-sg__tick' });
  const ticksMajor = svg('path', { class: 'hb-sg__tick hb-sg__tick--major' });
  let tachTicksD = '';
  for (let i = 0; i <= 12; i++) {
    const a = polar(CX, CY, R_TACH - 6, DIAL_START_DEG + (240 * i) / 12);
    const b = polar(CX, CY, R_TACH - 11, DIAL_START_DEG + (240 * i) / 12);
    tachTicksD += `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }
  const tachTicks = svg('path', { class: 'hb-sg__tick hb-sg__tick--tach', d: tachTicksD });
  const baseMark = svg('g', undefined,
    svg('line', { class: 'hb-sg__base-line', x1: CX + R_SPEED - 12, y1: CY, x2: CX + R_SPEED + 12, y2: CY }),
    svg('path', { class: 'hb-sg__base-tri', d: `M${CX + R_SPEED + 21} ${CY - 5.5}L${CX + R_SPEED + 11} ${CY}L${CX + R_SPEED + 21} ${CY + 5.5}Z` }));
  const baseCell = new AttrCell(baseMark, 'transform');

  const dial = svg('svg', { class: 'hb-sg__dial', viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true' },
    defs,
    svg('circle', { cx: CX, cy: CY, r: R_DISC, fill: `url(#${gid('disc')})` }),
    svg('circle', { class: 'hb-sg__rim', cx: CX, cy: CY, r: R_DISC }),
    svg('circle', { class: 'hb-sg__rim2', cx: CX, cy: CY, r: R_DISC - 6 }),
    svg('path', { class: 'hb-sg__bevel-l', d: arcPath(CX, CY, R_DISC - 0.5, 188, 268) }),
    svg('path', { class: 'hb-sg__bevel-d', d: arcPath(CX, CY, R_DISC - 1, 18, 86) }),
    svg('circle', { class: 'hb-sg__well', cx: CX, cy: CY, r: 68 }),
    trackCool, trackHot, ticksMinor, ticksMajor, baseMark, tachTrack, tachRed, tachTicks);

  // ── dynamic fills ─────────────────────────────────────────────────────────────
  const mkFill = (cls: string, w?: number, op?: number): SVGPathElement => svg('path', {
    class: cls, pathLength: 100, 'stroke-dasharray': '0 100', ...(w ? { 'stroke-width': w, 'stroke-opacity': op ?? 1 } : {}),
  });
  const glowA = mkFill('hb-sg__glow hb-sg__glow--a hb-sg__fill--cool', 25, 0.10);
  const glowB = mkFill('hb-sg__glow hb-sg__glow--b hb-sg__fill--cool', 17, 0.22);
  const fillCool = mkFill('hb-sg__fill hb-sg__fill--cool');
  const fillHot = mkFill('hb-sg__fill hb-sg__fill--hot');
  const glowHot = mkFill('hb-sg__glow hb-sg__glow--b hb-sg__fill--hot', 19, 0.28);
  const tachFill = svg('path', {
    class: 'hb-sg__tach', pathLength: 100, 'stroke-dasharray': '0 100', d: arcPath(CX, CY, R_TACH, DIAL_START_DEG, DIAL_START_DEG + 240),
  });
  const needle = svg('g', { class: 'hb-sg__needle', style: `transform: rotate(${DIAL_START_DEG}deg)` },
    svg('rect', { class: 'hb-sg__needle-bar', x: CX + R_SPEED - 8.5, y: CY - 1.2, width: 17, height: 2.4 }),
    svg('path', { class: 'hb-sg__needle-tri', d: `M${CX + R_SPEED + 13} ${CY - 4.5}L${CX + R_SPEED + 5.5} ${CY}L${CX + R_SPEED + 13} ${CY + 4.5}Z` }));
  const fills = svg('svg', { class: 'hb-sg__fills', viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true' },
    glowA, glowB, glowHot, fillCool, fillHot, tachFill, needle);

  // ── boost bar (smile of 12 slanted cells along the open bottom of the ring) ────
  const segG: SVGGElement[] = [];
  const segCells: StyleCell[] = [];
  const bar = svg('svg', { class: 'hb-sg__bar', viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true' });
  const barPath = arcPath(CX, CY, R_BOOST, SEG_FROM, SEG_FROM - SEG_PITCH * BOOST_SEGMENTS);
  for (let i = 0; i < BOOST_SEGMENTS; i++) {
    const th = SEG_FROM - SEG_PITCH * (i + 0.5);
    const p = polar(CX, CY, R_BOOST, th);
    const g = svg('g', { transform: `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${(th - 90).toFixed(2)}) skewX(-16)` },
      svg('rect', { class: 'hb-sg__seg-bg', x: -SEG_W / 2, y: -SEG_H / 2, width: SEG_W, height: SEG_H, rx: 1.2 }),
      svg('rect', { class: 'hb-sg__seg-fl', x: -SEG_W / 2 + 0.8, y: -SEG_H / 2 + 0.8, width: SEG_W - 1.6, height: SEG_H - 1.6 }),
      svg('rect', { class: 'hb-sg__seg-hl', x: -SEG_W / 2 + 0.8, y: -SEG_H / 2 + 0.8, width: SEG_W - 1.6, height: 1.8 }));
    bar.appendChild(g);
    segG.push(g);
    segCells.push(new StyleCell(g, '--p'));
  }
  const hyperA = svg('path', { class: 'hb-sg__hyper', d: arcPath(CX, CY, R_BOOST + 10.5, SEG_FROM + 3, SEG_FROM - SEG_PITCH * BOOST_SEGMENTS - 3) });
  const hyperB = svg('path', { class: 'hb-sg__hyper', d: arcPath(CX, CY, R_BOOST - 10.5, SEG_FROM + 3, SEG_FROM - SEG_PITCH * BOOST_SEGMENTS - 3) });
  const hyperLayer = svg('svg', { class: 'hb-sg__hyperl', viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true' }, hyperA, hyperB);
  // soft glow under the lit part of the bar (blurred, opacity-animated layer; dash follows the fuel)
  const bglowPath = svg('path', {
    d: barPath, fill: 'none', 'stroke-width': 19, 'stroke-linecap': 'butt', pathLength: 100, 'stroke-dasharray': '0 100', style: 'stroke: var(--bc2)',
  });
  const bglow = svg('svg', { class: 'hb-sg__bglow', viewBox: `0 150 ${BOX} 90`, 'aria-hidden': 'true' }, bglowPath);
  const bflashPath = svg('path', { d: barPath, fill: 'none', 'stroke-width': 17, 'stroke-linecap': 'butt', 'stroke-opacity': 0.8 });
  const bflash = el('div', { class: 'hb-sg__bflash' }, svg('svg', { viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true', style: 'position:absolute;left:0;top:0;width:100%;height:100%' }, bflashPath));

  // ── overspeed bolts: three static layers (2-3 jagged bolts each), flickered by CSS on the layer ──────────────
  const rnd = seeded(1187);
  const boltLayers = [[228, 292], [262, 352], [322, 14, 196]].map((angles, li) => {
    const layer = svg('svg', {
      class: 'hb-sg__bolts', viewBox: `0 0 ${BOX} ${BOX}`, 'aria-hidden': 'true',
      style: `animation-duration:${[0.53, 0.7, 0.91][li]}s;animation-delay:-${[0.2, 0.45, 0.1][li]}s`,
    });
    angles.forEach((a, i) => {
      const pts = boltPoints(rnd, a, 80 + (i % 2) * 6, 108 + (i % 3) * 4, 6);
      layer.append(
        svg('polyline', { class: 'hb-sg__arc-bolt hb-sg__arc-bolt--glow', points: pts }),
        svg('polyline', { class: 'hb-sg__arc-bolt', points: pts }),
      );
    });
    return layer;
  });

  // ── text ──────────────────────────────────────────────────────────────────────
  const leadCell = new TextCell('');
  const valCell = new TextCell('0');
  const fuelCell = new TextCell('0.0s');
  const airCell = new TextCell('AIR 0.0s');
  const numEl = el('div', { class: 'hb-sg__num', data: { t: '000' } });
  const leadEl = el('span', { class: 'hb-sg__lead' });
  leadEl.appendChild(leadCell.node);
  numEl.append(leadEl, valCell.node);
  const boltSvg = svg('svg', { class: 'hb-sg__bolt', viewBox: '0 0 9.6 17', 'aria-hidden': 'true' }, svg('path', { d: BOLT_PATH }));
  const fuelV = el('span', { class: 'hb-sg__fuelv' });
  fuelV.appendChild(fuelCell.node);
  const fuelEl = el('div', { class: 'hb-sg__fuel' }, boltSvg, fuelV);
  const read = el('div', { class: 'hb-sg__read' },
    el('div', { class: 'hb-sg__over', text: 'OVERSPEED!' }),
    numEl,
    el('div', { class: 'hb-sg__unit', text: 'KT' }),
    fuelEl);

  const chipOd = el('div', { class: 'hb-sg__chip hb-sg__chip--od' },
    svg('svg', { viewBox: '0 0 9.6 17', 'aria-hidden': 'true' }, svg('path', { d: BOLT_PATH })), 'OVERDRIVE');
  const airText = el('span');
  airText.appendChild(airCell.node);
  const chipAir = el('div', { class: 'hb-sg__chip hb-sg__chip--air' }, airText);
  const chips = el('div', { class: 'hb-sg__chips' }, chipAir, chipOd);

  const heat = el('div', { class: 'hb-sg__heat' });
  const root = el('div', { class: 'hb-sg', data: { i: id, tone: 0, ready: 0 }, aria: { hidden: 'true' } },
    heat, dial, fills, bglow, bar, hyperLayer, bflash, ...boltLayers, read, chips);

  // ── cells ─────────────────────────────────────────────────────────────────────
  const dCool = new AttrCell(trackCool, 'd');
  const dHot = new AttrCell(trackHot, 'd');
  const dMinor = new AttrCell(ticksMinor, 'd');
  const dMajor = new AttrCell(ticksMajor, 'd');
  const dashes = [glowA, glowB, fillCool].map((n) => new AttrCell(n, 'stroke-dasharray'));
  const dashHot = new AttrCell(fillHot, 'stroke-dasharray');
  const dashGlowHot = new AttrCell(glowHot, 'stroke-dasharray');
  const pathCool = [glowA, glowB, fillCool];
  const pathHot = [fillHot, glowHot];
  const dashTach = new AttrCell(tachFill, 'stroke-dasharray');
  const dashBGlow = new AttrCell(bglowPath, 'stroke-dasharray');
  const needleCell = new StyleCell(needle, 'transform');
  const toneCell = new AttrCell(root, 'data-tone');
  const numT = new AttrCell(numEl, 'data-t');
  const readyCell = new AttrCell(root, 'data-ready');
  const cOver = new ClassCell(root, 'is-over');
  const cOd = new ClassCell(root, 'is-od');
  const cHyper = new ClassCell(root, 'is-hyper');
  const cRed = new ClassCell(root, 'is-red');
  const cChipOd = new ClassCell(chipOd, 'is-on');
  const cChipAir = new ClassCell(chipAir, 'is-on');
  const qSpeed = new Quantised(0.5);
  const qRpm = new Quantised(1 / 60);
  const qFuel = new Quantised(1 / FUEL_STEPS);
  const qHyper = new Quantised(0.1);
  const qAir = new Quantised(0.1);

  let lastBase = Number.NaN;
  let lastOd = Number.NaN;
  let lastFuelText = '';
  let lastHyperOn = false;
  let lastKt = -1;
  let onTrip = false;

  function rebuildScale(baseKt: number, odKt: number): void {
    lastBase = baseKt;
    lastOd = odKt;
    const bf = baseFrac(baseKt, odKt);
    const aBase = dialAngle(bf);
    dCool.set(arcPath(CX, CY, R_SPEED, DIAL_START_DEG, aBase));
    dHot.set(arcPath(CX, CY, R_SPEED, aBase, DIAL_START_DEG + 240));
    for (const p of pathCool) p.setAttribute('d', arcPath(CX, CY, R_SPEED, DIAL_START_DEG, aBase));
    for (const p of pathHot) p.setAttribute('d', arcPath(CX, CY, R_SPEED, aBase, DIAL_START_DEG + 240));
    baseCell.set(`rotate(${aBase.toFixed(2)} ${CX} ${CY})`);
    let minor = '';
    let major = '';
    for (const t of buildTicks(odKt)) {
      const a = polar(CX, CY, R_SPEED + W_SPEED / 2 + 3, t.deg);
      const b = polar(CX, CY, R_SPEED + W_SPEED / 2 + (t.major ? 11 : 7), t.deg);
      const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (t.major) major += seg; else minor += seg;
    }
    dMinor.set(minor);
    dMajor.set(major);
    qSpeed.reset(); // geometry changed: refresh the fills on this frame
  }

  function applySpeed(speed: number, base: number, od: number): void {
    const z = zoneFills(speed, base, od);
    const cool = `${(z.cool * 100).toFixed(1)} 100`;
    const hot = `${(z.hot * 100).toFixed(1)} 100`;
    // the cool-zone arcs end at the natural top speed; the hot-zone arcs start there
    for (const c of dashes) c.set(cool);
    dashHot.set(hot);
    dashGlowHot.set(hot);
    needleCell.set(`rotate(${dialAngle(speedFrac(speed, od)).toFixed(2)}deg)`);
  }

  // Boat filter: the sim emits per-boat events and the player is always boat 0, so a pickup counts only for boat 0.
  // (-1 means "table-wide" and is accepted only for `callout`, which this part does not listen to.)
  const offPickup = ctx.bus.on('pickup', (e) => {
    if (e.boat !== 0) return;
    const k = e.value;
    bflash.style.setProperty('--fk', k === 1 ? (onTrip ? TRIP_ALERT : '#ff4a5a') : k === 2 ? '#ffe066' : '#bffbff');
    retrigger(bflash, 'is-on');
  });

  return {
    el: root,
    start(layout) {
      onTrip = tripCourseOf(layout) !== null;
      lastBase = Number.NaN;
      lastOd = Number.NaN;
      lastFuelText = '';
      lastKt = -1;
      qSpeed.reset(); qRpm.reset(); qFuel.reset(); qHyper.reset(); qAir.reset();
      bflash.classList.remove('is-on');
    },
    update(m) {
      // Sanitise every model number once, so no NaN / Infinity can reach an attribute, a text node or a dash length.
      const speed = fin(m.speedKt, 0);
      const base = sane(m.baseKt, 1, MAX_DIAL_KT, 140);
      const od = sane(m.overdriveKt, 1, MAX_DIAL_KT, 190);
      const rpm = clamp01(m.rpm01);
      const fuel = clamp(m.fuel, 0, MAX_FUEL);
      const hyper = Math.max(0, fin(m.hyperSurge, 0));
      const air = Math.max(0, fin(m.airTime, 0));
      if (base !== lastBase || od !== lastOd) rebuildScale(base, od);

      // speed arc + needle (0.5 kt steps)
      if (qSpeed.changed(speed)) applySpeed(speed, base, od);
      const kt = displayKt(speed);
      if (kt !== lastKt) {
        lastKt = kt;
        leadCell.set(KT_LEAD[kt < 10 ? 0 : kt < 100 ? 1 : 2]!);
        valCell.set(KT_STR[kt]!);
        numT.set(KT_FULL[kt]!);
      }
      cOver.set(m.overspeed === true);

      // tachometer (1/60 steps)
      if (qRpm.changed(rpm)) {
        dashTach.set(`${(rpm * 100).toFixed(1)} 100`);
        cRed.set(rpm >= RPM_RED);
      }

      // boost bar (0.05 s steps)
      const hyperOn = hyper > 0;
      const fuelChanged = qFuel.changed(fuel);
      if (fuelChanged) {
        for (let i = 0; i < BOOST_SEGMENTS; i++) segCells[i]!.set(FILL_STR[segmentFill(fuel, i)]!);
        dashBGlow.set(`${((fuel / MAX_FUEL) * 100).toFixed(1)} 100`);
        readyCell.set(boostReadiness(fuel));
      }
      toneCell.set(fuelTone(fuel, m.overdrive === true));
      cOd.set(m.overdrive === true);
      cHyper.set(hyperOn);
      if (hyperOn !== lastHyperOn) { lastHyperOn = hyperOn; lastFuelText = ''; qHyper.reset(); }
      if (hyperOn) {
        if (qHyper.changed(hyper)) { lastFuelText = `HYPER ${hyper.toFixed(1)}s`; fuelCell.set(lastFuelText); }
      } else if (fuelChanged || lastFuelText === '') {
        lastFuelText = fmtFuel(fuel);
        fuelCell.set(lastFuelText);
      }
      cChipOd.set(m.overdrive === true);
      cChipAir.set(m.airborne === true);
      if (m.airborne === true && qAir.changed(air)) airCell.set(`AIR ${air.toFixed(1)}s`);
    },
    dispose() {
      offPickup();
      root.remove();
    },
  };
}
