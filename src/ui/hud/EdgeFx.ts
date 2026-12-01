/**
 * Full-stage edge effects, behind every other HUD part.
 *
 *  - Slipstream (spec 2.5): subtle inward cyan wind streaks along the viewport edges. A handful of pre-built
 *    streak elements run on compositor-only CSS animations (individual `translate` / `scale` properties plus
 *    opacity, with per-streak STATIC values and a few fixed keyframe variants: no var() inside keyframes).
 *    Intensity (HudModel.slipstream 0..1) is the container's `opacity`, written only when the 1/20-quantised value
 *    changes (1/20 steps). It is deliberately NOT a custom property: a changing inherited custom property would invalidate the
 *    style of every streak (and its animation) on each step.
 *  - Each streak has a dark under-stroke and the edge glow has a dark layer under the cyan one, so both read on
 *    bright water as well as on a dark storm.
 *  - Edge flashes on bus events for the player: crimson double pulse on `ring:miss`, cyan / crimson / gold on
 *    `pickup` (blue / crimson / gold canister), a short crimson scrape flash on `collide:wall`. Plain gradients animated
 *    with opacity only, retriggered by events, never per frame.
 *
 * Boat filter: the sim emits per-boat events and the player is always boat 0, so every event here counts only for
 * boat 0. (-1 means "table-wide" and is accepted only for `callout`, which this part does not listen to.)
 *
 * On a trip course each wash first asks TripHudSource.requestHudFlash (no source, no wash) and takes the slow,
 * dim shape and colours of trip/flashSafeHud. The callout, chip and sound still tell the player what happened.
 */
import type { TripHudSource } from '../../core/contracts';
import { ClassCell, StyleCell, el, retrigger } from '../kit/dom';
import { tripCourseOf } from '../trip/types';
import type { HudPart, UIContext } from '../types';
import { SLIP_STEPS, WALL_FLASH_GAP, seeded, slipStep } from './partsBLogic';

/** Travel distances (reference px) of the three fixed keyframe variants. */
const RUNS = [110, 150, 200] as const;

function streakKeyframes(): string {
  let css = '';
  RUNS.forEach((r, i) => {
    const v = Math.round(r * 0.7); // top/bottom streaks travel a bit less (the stage is wider than tall)
    css += `@keyframes hb-ef-l${i} { 0% { translate: -6px 0; scale: .35 1; opacity: 0; } 18% { opacity: 1; } 100% { translate: ${r}px 0; scale: 1 1; opacity: 0; } }\n`;
    css += `@keyframes hb-ef-r${i} { 0% { translate: 6px 0; scale: .35 1; opacity: 0; } 18% { opacity: 1; } 100% { translate: -${r}px 0; scale: 1 1; opacity: 0; } }\n`;
    css += `@keyframes hb-ef-t${i} { 0% { translate: 0 -6px; scale: 1 .35; opacity: 0; } 18% { opacity: 1; } 100% { translate: 0 ${v}px; scale: 1 1; opacity: 0; } }\n`;
    css += `@keyframes hb-ef-b${i} { 0% { translate: 0 6px; scale: 1 .35; opacity: 0; } 18% { opacity: 1; } 100% { translate: 0 -${v}px; scale: 1 1; opacity: 0; } }\n`;
  });
  for (const side of ['l', 'r', 't', 'b']) {
    RUNS.forEach((_, i) => { css += `.hb-ef__s--${side}.k${i} { animation-name: hb-ef-${side}${i}; }\n`; });
  }
  return css;
}

/** Bright cyan line (var --th thick) over a dark under-stroke, both fading toward the screen edge. */
const bright = (dir: string): string => `linear-gradient(${dir}, rgba(60,225,255,0), rgba(60,225,255,.8) 50%, rgba(225,255,255,1))`;
const dark = (dir: string): string => `linear-gradient(${dir}, rgba(0,26,46,0), rgba(0,26,46,.45) 50%, rgba(0,26,46,.62))`;

const CSS = /* css */ `
.hb-ef { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.hb-ef__slip { position: absolute; inset: 0; display: none; opacity: 0; }
.hb-ef__slip.is-on { display: block; }
.hb-ef__edge { position: absolute; }
.hb-ef__edge--l { left: 0; top: 0; bottom: 0; width: 15%;
  background: linear-gradient(to right, rgba(25,227,255,.50), rgba(25,227,255,.16) 40%, transparent), linear-gradient(to right, rgba(0,34,58,.5), transparent 75%); }
.hb-ef__edge--r { right: 0; top: 0; bottom: 0; width: 15%;
  background: linear-gradient(to left, rgba(25,227,255,.50), rgba(25,227,255,.16) 40%, transparent), linear-gradient(to left, rgba(0,34,58,.5), transparent 75%); }
.hb-ef__edge--t { top: 0; left: 0; right: 0; height: 11%;
  background: linear-gradient(to bottom, rgba(25,227,255,.30), transparent), linear-gradient(to bottom, rgba(0,34,58,.38), transparent 80%); }
.hb-ef__edge--b { bottom: 0; left: 0; right: 0; height: 11%;
  background: linear-gradient(to top, rgba(25,227,255,.30), transparent), linear-gradient(to top, rgba(0,34,58,.38), transparent 80%); }

.hb-ef__s { position: absolute; opacity: 0; animation-duration: .8s; animation-delay: 0s; animation-iteration-count: infinite; animation-timing-function: cubic-bezier(.3,.1,.5,1); }
.hb-ef__s--l, .hb-ef__s--r { width: var(--len); height: 9px; top: var(--p); rotate: var(--rot); }
.hb-ef__s--t, .hb-ef__s--b { height: var(--len); width: 9px; left: var(--p); rotate: var(--rot); }
.hb-ef__s--l { left: 0; transform-origin: 0 50%;
  background: ${bright('90deg')} center / 100% var(--th) no-repeat, ${dark('90deg')} center / 100% 7px no-repeat; }
.hb-ef__s--r { right: 0; transform-origin: 100% 50%;
  background: ${bright('270deg')} center / 100% var(--th) no-repeat, ${dark('270deg')} center / 100% 7px no-repeat; }
.hb-ef__s--t { top: 0; transform-origin: 50% 0;
  background: ${bright('180deg')} center / var(--th) 100% no-repeat, ${dark('180deg')} center / 7px 100% no-repeat; }
.hb-ef__s--b { bottom: 0; transform-origin: 50% 100%;
  background: ${bright('0deg')} center / var(--th) 100% no-repeat, ${dark('0deg')} center / 7px 100% no-repeat; }
${streakKeyframes()}
/* event flashes: gradient + crisp 4px frame, opacity-only animation */
.hb-ef__f { position: absolute; inset: 0; opacity: 0; --fc: 25,227,255;
  background: radial-gradient(ellipse 78% 78% at 50% 50%, rgba(var(--fc),0) 52%, rgba(var(--fc),.50) 86%, rgba(var(--fc),.82) 100%);
  box-shadow: inset 0 0 0 4px rgba(var(--fc),.95); }
.hb-ef__f--crimson { --fc: 255,42,75; }
.hb-ef__f--orange { --fc: 255,96,48; }
.hb-ef__f--gold { --fc: 255,208,0; }
.hb-ef__f--white { --fc: 220,250,255; }
.hb-ef__f.is-on { animation: hb-ef-flash .46s ease-out 1; }
.hb-ef__f--miss.is-on { animation: hb-ef-miss .95s ease-out 1; }
.hb-ef__f--gold.is-on { animation-duration: .68s; }
.hb-ef__f--wall.is-on { animation: hb-ef-wall .3s ease-out 1; }
.hb-ef__f--wall.is-on.is-hard { animation-name: hb-ef-wall-hard; }
@keyframes hb-ef-flash { 0% { opacity: 1; } 100% { opacity: 0; } }
@keyframes hb-ef-miss { 0% { opacity: 1; } 22% { opacity: .35; } 38% { opacity: 1; } 100% { opacity: 0; } }
@keyframes hb-ef-wall { 0% { opacity: .5; } 100% { opacity: 0; } }
@keyframes hb-ef-wall-hard { 0% { opacity: .9; } 100% { opacity: 0; } }
`;

interface StreakSpec { cls: 'l' | 'r' | 't' | 'b'; p: number; len: number; th: number; dur: number; dl: number; rot: number; k: number }

function buildStreaks(): StreakSpec[] {
  const rnd = seeded(2025);
  const out: StreakSpec[] = [];
  // sides: 9 per side across the height
  for (const side of ['l', 'r'] as const) {
    for (let i = 0; i < 9; i++) {
      const p = 4 + (i / 8) * 90 + (rnd() - 0.5) * 4; // % of height
      const toCentre = p < 50 ? 1 : -1; // tilt toward the screen centre
      out.push({
        cls: side, p, len: 120 + rnd() * 150, th: 2 + rnd() * 1.6, dur: 0.55 + rnd() * 0.6, dl: -rnd() * 1.1,
        rot: toCentre * (2 + rnd() * 7), k: Math.floor(rnd() * 3),
      });
    }
  }
  // top / bottom: three each, in the outer thirds only (the centre stays clear)
  for (const side of ['t', 'b'] as const) {
    for (let i = 0; i < 3; i++) {
      const left = i < 2;
      const p = left ? 8 + rnd() * 22 : 70 + rnd() * 22;
      out.push({
        cls: side, p, len: 90 + rnd() * 90, th: 2 + rnd() * 1.4, dur: 0.6 + rnd() * 0.5, dl: -rnd() * 1.1,
        rot: (left ? -1 : 1) * (side === 't' ? 1 : -1) * (2 + rnd() * 6), k: Math.floor(rnd() * 3),
      });
    }
  }
  return out;
}

const SS_STR: string[] = Array.from({ length: SLIP_STEPS + 1 }, (_, i) => String(i / SLIP_STEPS));

export function createEdgeFx(ctx: UIContext, trip?: TripHudSource): HudPart {
  ctx.addStyle('hudb-edgefx', CSS);

  const slip = el('div', { class: 'hb-ef__slip' },
    el('div', { class: 'hb-ef__edge hb-ef__edge--l' }), el('div', { class: 'hb-ef__edge hb-ef__edge--r' }),
    el('div', { class: 'hb-ef__edge hb-ef__edge--t' }), el('div', { class: 'hb-ef__edge hb-ef__edge--b' }));
  for (const s of buildStreaks()) {
    slip.appendChild(el('i', {
      class: `hb-ef__s hb-ef__s--${s.cls} k${s.k}`,
      style: `--p:${s.p.toFixed(1)}%;--len:${s.len.toFixed(0)}px;--th:${s.th.toFixed(1)}px;--rot:${s.rot.toFixed(1)}deg;animation-duration:${s.dur.toFixed(2)}s;animation-delay:${s.dl.toFixed(2)}s`,
    }));
  }
  const flashMiss = el('div', { class: 'hb-ef__f hb-ef__f--crimson hb-ef__f--miss' });
  const flashWall = el('div', { class: 'hb-ef__f hb-ef__f--crimson hb-ef__f--wall' });
  const flashBlue = el('div', { class: 'hb-ef__f hb-ef__f--white' });
  const flashRed = el('div', { class: 'hb-ef__f hb-ef__f--orange' });
  const flashGold = el('div', { class: 'hb-ef__f hb-ef__f--gold' });
  const flashes = [flashMiss, flashWall, flashBlue, flashRed, flashGold];
  const root = el('div', { class: 'hb-ef', aria: { hidden: 'true' } }, slip, flashBlue, flashRed, flashGold, flashWall, flashMiss);

  const opacityCell = new StyleCell(slip, 'opacity');
  const onCell = new ClassCell(slip, 'is-on');
  let lastStep = -1;
  let clock = 0;
  let lastWall = -10;
  let onTrip = false;
  const wash = (node: HTMLElement, strength: number): void => {
    if (onTrip && trip?.requestHudFlash(strength) !== true) return;
    retrigger(node, 'is-on');
  };

  const offs = [
    ctx.bus.on('ring:miss', (e) => { if (e.boat === 0) wash(flashMiss, 1); }),
    ctx.bus.on('pickup', (e) => {
      if (e.boat !== 0) return;
      wash(e.value === 1 ? flashRed : e.value === 2 ? flashGold : flashBlue, 0.6);
    }),
    ctx.bus.on('collide:wall', (e) => {
      if (e.boat !== 0 || clock - lastWall < WALL_FLASH_GAP) return;
      lastWall = clock;
      const hard = e.value >= 0.5; // hard hit: stronger flash (NaN counts as soft)
      flashWall.classList.toggle('is-hard', hard);
      wash(flashWall, hard ? 0.9 : 0.5);
    }),
  ];

  return {
    el: root,
    start(layout) {
      onTrip = tripCourseOf(layout) !== null;
      lastStep = -1;
      lastWall = -10;
      for (const f of flashes) f.classList.remove('is-on');
    },
    update(m, dt) {
      clock += dt > 0 && dt < 1 ? dt : 0; // NaN / absurd dt must not poison the throttle clock
      const step = slipStep(m.slipstream); // NaN-safe: collapses to 0
      if (step === lastStep) return;
      lastStep = step;
      onCell.set(step > 0);
      opacityCell.set(SS_STR[step]!);
    },
    dispose() {
      for (const off of offs) off();
      root.remove();
    },
  };
}
