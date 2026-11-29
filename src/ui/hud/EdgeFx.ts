/**
 * Full-stage edge effects, behind every other HUD part.
 *
 *  - Slipstream (spec 2.5): subtle inward cyan wind streaks along the viewport edges. A handful of pre-built
 *    streak elements run on CSS animations; intensity (HudModel.slipstream 0..1) is ONE custom property on the
 *    container (opacity: var(--ss)), written only when the 1/20-quantised value changes.
 *  - Edge flashes on bus events for the player (boat 0): crimson double pulse on `ring:miss`, cyan / crimson /
 *    gold on `pickup` (blue / crimson / gold canister), a short crimson scrape flash on `collide:wall`.
 *  The flash layers are plain gradients animated with opacity only, retriggered by events, never per frame.
 */
import { ClassCell, StyleCell, el, retrigger } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import { WALL_FLASH_GAP, seeded, slipStep } from './partsBLogic';

const CSS = /* css */ `
.hb-ef { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.hb-ef__slip { position: absolute; inset: 0; display: none; opacity: var(--ss, 0); }
.hb-ef__slip.is-on { display: block; }
.hb-ef__edge { position: absolute; top: 0; bottom: 0; width: 15%; }
.hb-ef__edge--l { left: 0; background: linear-gradient(to right, rgba(25,227,255,.20), rgba(25,227,255,.06) 45%, transparent); }
.hb-ef__edge--r { right: 0; background: linear-gradient(to left, rgba(25,227,255,.20), rgba(25,227,255,.06) 45%, transparent); }
.hb-ef__edge--t { top: 0; left: 0; right: 0; bottom: auto; width: auto; height: 11%; background: linear-gradient(to bottom, rgba(25,227,255,.12), transparent); }
.hb-ef__edge--b { top: auto; bottom: 0; left: 0; right: 0; width: auto; height: 11%; background: linear-gradient(to top, rgba(25,227,255,.12), transparent); }
.hb-ef__s { position: absolute; width: var(--len, 160px); height: var(--th, 2px); opacity: 0; border-radius: 2px; transform-origin: 0 50%;
  animation: hb-ef-run var(--dur, .7s) cubic-bezier(.3,.1,.5,1) infinite; animation-delay: var(--dl, 0s); }
.hb-ef__s--l { left: 0; top: var(--p); background: linear-gradient(90deg, rgba(125,249,255,0), rgba(125,249,255,.55) 55%, rgba(235,255,255,.95)); }
.hb-ef__s--r { right: 0; top: var(--p); transform-origin: 100% 50%; background: linear-gradient(270deg, rgba(125,249,255,0), rgba(125,249,255,.55) 55%, rgba(235,255,255,.95));
  animation-name: hb-ef-run-r; }
.hb-ef__s--t { top: 0; left: var(--p); width: var(--th, 2px); height: var(--len, 160px); transform-origin: 50% 0; background: linear-gradient(180deg, rgba(125,249,255,0), rgba(125,249,255,.5) 55%, rgba(235,255,255,.9));
  animation-name: hb-ef-run-t; }
.hb-ef__s--b { bottom: 0; left: var(--p); width: var(--th, 2px); height: var(--len, 160px); transform-origin: 50% 100%; background: linear-gradient(0deg, rgba(125,249,255,0), rgba(125,249,255,.5) 55%, rgba(235,255,255,.9));
  animation-name: hb-ef-run-b; }
@keyframes hb-ef-run { 0% { transform: translateX(-6%) rotate(var(--rot, 0deg)) scaleX(.35); opacity: 0; } 18% { opacity: 1; }
  100% { transform: translateX(var(--run, 150px)) rotate(var(--rot, 0deg)) scaleX(1); opacity: 0; } }
@keyframes hb-ef-run-r { 0% { transform: translateX(6%) rotate(var(--rot, 0deg)) scaleX(.35); opacity: 0; } 18% { opacity: 1; }
  100% { transform: translateX(calc(var(--run, 150px) * -1)) rotate(var(--rot, 0deg)) scaleX(1); opacity: 0; } }
@keyframes hb-ef-run-t { 0% { transform: translateY(-6%) rotate(var(--rot, 0deg)) scaleY(.35); opacity: 0; } 18% { opacity: 1; }
  100% { transform: translateY(var(--run, 110px)) rotate(var(--rot, 0deg)) scaleY(1); opacity: 0; } }
@keyframes hb-ef-run-b { 0% { transform: translateY(6%) rotate(var(--rot, 0deg)) scaleY(.35); opacity: 0; } 18% { opacity: 1; }
  100% { transform: translateY(calc(var(--run, 110px) * -1)) rotate(var(--rot, 0deg)) scaleY(1); opacity: 0; } }

/* event flashes: gradient + crisp 4px frame, opacity-only animation */
.hb-ef__f { position: absolute; inset: 0; opacity: 0; --fc: 25,227,255; --fi: 1;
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
@keyframes hb-ef-flash { 0% { opacity: 1; } 100% { opacity: 0; } }
@keyframes hb-ef-miss { 0% { opacity: 1; } 22% { opacity: .35; } 38% { opacity: 1; } 100% { opacity: 0; } }
@keyframes hb-ef-wall { 0% { opacity: calc(.45 * var(--fi)); } 100% { opacity: 0; } }
`;

interface StreakSpec { cls: string; p: number; len: number; th: number; dur: number; dl: number; rot: number; run: number }

function buildStreaks(): StreakSpec[] {
  const rnd = seeded(2025);
  const out: StreakSpec[] = [];
  // sides: 9 per side across the height (kept off the vertical middle third's innermost reach by a short run)
  for (const side of ['l', 'r'] as const) {
    for (let i = 0; i < 9; i++) {
      const p = 6 + (i / 8) * 88 + (rnd() - 0.5) * 4; // % of height
      const toCentre = p < 50 ? 1 : -1; // tilt toward the screen centre
      out.push({
        cls: side, p, len: 120 + rnd() * 150, th: 1.5 + rnd() * 1.6, dur: 0.55 + rnd() * 0.6, dl: -rnd() * 1.1,
        rot: toCentre * (2 + rnd() * 7), run: 110 + rnd() * 120,
      });
    }
  }
  // top / bottom: three each, in the outer thirds only (the centre stays clear)
  for (const side of ['t', 'b'] as const) {
    for (let i = 0; i < 4; i++) {
      const left = i < 2;
      const p = left ? 8 + rnd() * 22 : 70 + rnd() * 22;
      out.push({
        cls: side, p, len: 90 + rnd() * 90, th: 1.5 + rnd() * 1.4, dur: 0.6 + rnd() * 0.5, dl: -rnd() * 1.1,
        rot: (left ? -1 : 1) * (side === 't' ? 1 : -1) * (2 + rnd() * 6), run: 70 + rnd() * 70,
      });
    }
  }
  return out;
}

const SS_STR: string[] = Array.from({ length: 21 }, (_, i) => String(i / 20));

export function createEdgeFx(ctx: UIContext): HudPart {
  ctx.addStyle('hudb-edgefx', CSS);

  const slip = el('div', { class: 'hb-ef__slip' },
    el('div', { class: 'hb-ef__edge hb-ef__edge--l' }), el('div', { class: 'hb-ef__edge hb-ef__edge--r' }),
    el('div', { class: 'hb-ef__edge hb-ef__edge--t' }), el('div', { class: 'hb-ef__edge hb-ef__edge--b' }));
  for (const s of buildStreaks()) {
    slip.appendChild(el('i', {
      class: `hb-ef__s hb-ef__s--${s.cls}`,
      style: `--p:${s.p.toFixed(1)}%;--len:${s.len.toFixed(0)}px;--th:${s.th.toFixed(1)}px;--dur:${s.dur.toFixed(2)}s;--dl:${s.dl.toFixed(2)}s;--rot:${s.rot.toFixed(1)}deg;--run:${s.run.toFixed(0)}px`,
    }));
  }
  const flashMiss = el('div', { class: 'hb-ef__f hb-ef__f--crimson hb-ef__f--miss' });
  const flashWall = el('div', { class: 'hb-ef__f hb-ef__f--crimson hb-ef__f--wall' });
  const flashBlue = el('div', { class: 'hb-ef__f hb-ef__f--white' });
  const flashRed = el('div', { class: 'hb-ef__f hb-ef__f--orange' });
  const flashGold = el('div', { class: 'hb-ef__f hb-ef__f--gold' });
  const flashes = [flashMiss, flashWall, flashBlue, flashRed, flashGold];
  const root = el('div', { class: 'hb-ef', aria: { hidden: 'true' } }, slip, flashBlue, flashRed, flashGold, flashWall, flashMiss);

  const ssCell = new StyleCell(slip, '--ss');
  const onCell = new ClassCell(slip, 'is-on');
  const fiCell = new StyleCell(flashWall, '--fi');
  let lastStep = -1;
  let clock = 0;
  let lastWall = -10;

  const offs = [
    ctx.bus.on('ring:miss', (e) => { if (e.boat === 0) retrigger(flashMiss, 'is-on'); }),
    ctx.bus.on('pickup', (e) => {
      if (e.boat !== 0) return;
      retrigger(e.value === 1 ? flashRed : e.value === 2 ? flashGold : flashBlue, 'is-on');
    }),
    ctx.bus.on('collide:wall', (e) => {
      if (e.boat !== 0 || clock - lastWall < WALL_FLASH_GAP) return;
      lastWall = clock;
      fiCell.set((0.55 + 0.45 * Math.min(1, Math.max(0, e.value))).toFixed(2));
      retrigger(flashWall, 'is-on');
    }),
  ];

  return {
    el: root,
    start() {
      lastStep = -1;
      lastWall = -10;
      for (const f of flashes) f.classList.remove('is-on');
    },
    update(m, dt) {
      clock += dt;
      const step = slipStep(m.slipstream);
      if (step === lastStep) return;
      lastStep = step;
      onCell.set(step > 0);
      ssCell.set(SS_STR[step]!);
    },
    dispose() {
      for (const off of offs) off();
      root.remove();
    },
  };
}
