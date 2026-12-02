/**
 * Top-right 2D spline minimap.
 *
 *  - static layer (canvas, drawn once per race and on resize): glowing ribbon, dashed shortcuts, start line,
 *    checkpoint ticks, hazard diamonds. North-up, whole course fitted, uniform scale. A hidden route (BranchDef.secret)
 *    is on it only once the profile has found it: the saved ids at the start of a race, and bus `secret` (boat 0) during
 *    it, which redraws the static layer once.
 *  - ring layer (canvas, slalom only): the rings still to come; redrawn only when the ring counter changes (and when a
 *    hidden route is found, so its ring bead appears). Rings that stand on a hidden route not yet found are left out.
 *  - dynamic layer (canvas): rival dots (a white outer ring marks another human online) and the player chevron. It is cleared and redrawn ONLY when a dot moved
 *    more than ~0.6 px, a dot appeared/disappeared/changed colour or the chevron turned noticeably (see DotGate).
 *    Unchanged frames touch nothing.
 *  - catastrophe markers are tiny DOM elements pulsed by CSS: hidden until bus `catastrophe` 0 (warning ring),
 *    solid hazard mark after value 1 (impact).
 *  - hazards drawn in the static layer disappear when they detonate: bus `explode` (other = index into
 *    layout.hazards, any boat) marks them dead and the static layer is redrawn once per such event.
 *    One that comes back (fuel drums) has no event: update() sees it in HudModel.hazardReadyAt, marks it alive
 *    and redraws the static layer once.
 *    (`break` indexes destructibles, which are not on the minimap, so it is not used.)
 */
import { MAX_BOATS } from '../../core/types';
import type { EventMode, TrackLayout } from '../../core/types';
import type { TrackSpline } from '../../tracks/TrackSpline';
import { el } from '../kit/dom';
import { TRIP_ALERT, TRIP_ALERT_RGB } from '../trip/flashSafeHud';
import { tripCourseOf } from '../trip/types';
import type { HudPart, UIContext } from '../types';
import {
  courseBounds, drawStaticMap, makeChevronSprite, plateOf, secretHidden,
} from './partsBMapDraw';
import {
  DotGate, chevronAngle, fin, fitBounds, hazardShown, hudBStats, plateX, plateY, type PlateFit,
} from './partsBLogic';

const PLATE = 212; // reference px
const INSET = 8;
const SIZE = PLATE - INSET * 2; // canvas size in reference px
const FIT_PAD = 15;
const SPRITE = 32;
/** Hazard diamonds on a trip course: magenta-violet instead of crimson. */
const TRIP_HAZARD = { fill: TRIP_ALERT, glow: `rgba(${TRIP_ALERT_RGB},.9)` };
const SLOTS = MAX_BOATS; // slot 0 = player, 1..11 = rivals

const CSS = /* css */ `
.hb-mm { position: absolute; right: var(--sw-safe); top: var(--sw-safe); width: ${PLATE}px; height: ${PLATE}px; pointer-events: none; }
.hb-mm__plate { position: absolute; inset: 0;
  background:
    radial-gradient(120% 120% at 30% 20%, rgba(25,227,255,.07), transparent 60%),
    linear-gradient(160deg, rgba(10,20,32,.78), rgba(4,9,15,.68));
  border: 1px solid rgba(130,225,255,.28); border-right: 3px solid var(--sw-cyan);
  clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px)); }
.hb-mm__plate::after { content: ""; position: absolute; left: 0; top: 0; width: 26px; height: 2px; background: var(--sw-cyan); box-shadow: 0 0 8px var(--sw-cyan); }
.hb-mm__cv { position: absolute; left: ${INSET}px; top: ${INSET}px; width: ${SIZE}px; height: ${SIZE}px; display: block; }
.hb-mm__cats { position: absolute; left: ${INSET}px; top: ${INSET}px; width: ${SIZE}px; height: ${SIZE}px; }
.hb-mm__n { position: absolute; left: 11px; top: 8px; font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 13px; line-height: 1;
  color: var(--sw-dim); letter-spacing: 0; text-shadow: 0 1px 0 rgba(0,0,0,.7), 0 0 6px rgba(0,0,0,.8); }
.hb-mm__n::before { content: ""; display: block; width: 0; height: 0; margin: 0 0 3px 2px; border: 4px solid transparent; border-bottom: 7px solid var(--sw-cyan); border-top: 0; }

.hb-cat { position: absolute; left: 0; top: 0; width: 0; height: 0; display: none; }
.hb-cat.is-warn, .hb-cat.is-hit { display: block; }
.hb-cat__ring { position: absolute; left: -19px; top: -19px; width: 38px; height: 38px; border-radius: 50%; border: 2.5px solid var(--sw-crimson);
  box-shadow: 0 0 10px rgba(255,42,75,.9), inset 0 0 10px rgba(255,42,75,.6); opacity: 0; }
.hb-cat.is-warn .hb-cat__ring { animation: hb-cat-ping .95s cubic-bezier(.2,.7,.3,1) infinite; }
.hb-cat.is-warn .hb-cat__ring:nth-child(2) { animation-delay: .47s; }
.hb-cat.is-hit .hb-cat__ring { animation: hb-cat-hit .7s ease-out 1 both; }
.hb-cat.is-hit .hb-cat__ring:nth-child(2) { display: none; }
.hb-cat__core { position: absolute; left: -6px; top: -6px; width: 12px; height: 12px; background: var(--sw-crimson); border: 1.5px solid #1b0309;
  transform: rotate(45deg); box-shadow: 0 0 10px rgba(255,42,75,1); }
.hb-cat.is-warn .hb-cat__core { animation: sw-pulse .5s ease-in-out infinite; }
.hb-cat.is-warn .hb-cat__core::after { content: ""; position: absolute; left: 50%; top: 50%; width: 2px; height: 6px; margin: -3px 0 0 -1px; background: #fff; }
.hb-cat.is-hit .hb-cat__core { left: -8px; top: -8px; width: 16px; height: 16px; animation: hb-cat-slam .35s var(--sw-ease-spring) 1 both; }
.hb-cat.is-hit .hb-cat__core::after { content: ""; position: absolute; left: 50%; top: 50%; width: 2.5px; height: 9px; margin: -4.5px 0 0 -1.25px; background: #fff; }
@keyframes hb-cat-ping { 0% { transform: scale(.25); opacity: .95; } 100% { transform: scale(1.25); opacity: 0; } }
@keyframes hb-cat-hit { 0% { transform: scale(.4); opacity: 1; } 100% { transform: scale(1.7); opacity: 0; } }
@keyframes hb-cat-slam { 0% { transform: rotate(45deg) scale(2.2); } 100% { transform: rotate(45deg) scale(1); } }
`;

interface CatMarker { root: HTMLElement; state: number }

export function createMinimap(ctx: UIContext): HudPart {
  ctx.addStyle('hudb-minimap', CSS);

  const staticCv = el('canvas', { class: 'hb-mm__cv' });
  const ringCv = el('canvas', { class: 'hb-mm__cv' });
  const dynCv = el('canvas', { class: 'hb-mm__cv' });
  const cats = el('div', { class: 'hb-mm__cats' });
  const root = el('div', { class: 'hb-mm', aria: { hidden: 'true' } },
    el('div', { class: 'hb-mm__plate' }),
    staticCv, ringCv, cats, dynCv,
    el('div', { class: 'hb-mm__n', text: 'N' }));
  const sg = staticCv.getContext('2d');
  const dg = dynCv.getContext('2d');
  const rg = ringCv.getContext('2d');

  const gate = new DotGate(SLOTS, 0.6, 0.05);
  const lastColor: string[] = Array.from({ length: SLOTS }, () => '');
  const lastHuman = new Uint8Array(SLOTS);
  let fit: PlateFit = { scale: 1, tx: 0, ty: 0 };
  let spline: TrackSpline | null = null;
  let layout: TrackLayout | null = null;
  let mode: EventMode = 'arcade';
  let ps = 1;
  let sprite: HTMLCanvasElement | null = null;
  let ringXY = new Float32Array(0);
  let lastRings = -1;
  let catMarkers: CatMarker[] = [];
  let dead = new Uint8Array(0); // detonated hazards, indexes into layout.hazards
  let found = new Set<number | string>(); // hidden routes the profile has found: saved ids, then branch indices found this race

  /** Returns false when the backing store already matches the current pixel scale (resize events often come in pairs). */
  function sizeCanvases(): boolean {
    const next = Math.max(0.5, ctx.pixelScale());
    const px = Math.max(1, Math.round(SIZE * next));
    if (staticCv.width === px && Math.abs(next - ps) < 1e-4 && sprite) return false;
    ps = next;
    for (const cv of [staticCv, ringCv, dynCv]) {
      if (cv.width !== px) cv.width = px;
      if (cv.height !== px) cv.height = px;
    }
    sprite = makeChevronSprite(ps, SPRITE);
    return true;
  }

  function renderStatic(): void {
    if (!sg || !spline || !layout) return;
    hudBStats.minimapStatic++;
    drawStaticMap(sg, ps, {
      spline, layout, mode, fit, width: SIZE, height: SIZE, dead, found,
      ...(tripCourseOf(layout) ? { hazard: TRIP_HAZARD } : {}),
    });
  }

  /** Give used-up hazards that are ready again their diamond back. */
  function restoreReturned(readyAt: Float64Array, now: number): void {
    if (!layout) return;
    let shown = false;
    for (let i = 0; i < dead.length; i++) {
      if (dead[i] !== 1 || !(now >= readyAt[i]!)) continue;
      dead[i] = 0;
      if (hazardShown(layout.hazards[i]!.always, mode, null, i)) shown = true;
    }
    if (shown) renderStatic();
  }

  function rebuildRings(): void {
    ringXY = new Float32Array(0);
    if (!spline || !layout || mode !== 'slalom') return;
    ringXY = new Float32Array(layout.rings.length * 2);
    for (let i = 0; i < layout.rings.length; i++) {
      const r = layout.rings[i]!;
      if (secretHidden(layout, r.branch, found)) { // a bead out in the blue would give the route away: leave a gap
        ringXY[i * 2] = Number.NaN;
        ringXY[i * 2 + 1] = Number.NaN;
        continue;
      }
      plateOf(spline, fit, r.branch, r.s, r.u, ringXY, i * 2);
    }
  }

  function rebuildCatastrophes(): void {
    while (cats.firstChild) cats.removeChild(cats.firstChild);
    catMarkers = [];
    if (!layout) return;
    for (const c of layout.catastrophes) {
      const root2 = el('div', { class: 'hb-cat' },
        el('div', { class: 'hb-cat__ring' }), el('div', { class: 'hb-cat__ring' }), el('div', { class: 'hb-cat__core' }));
      const x = Math.max(6, Math.min(SIZE - 6, plateX(fit, c.x)));
      const y = Math.max(6, Math.min(SIZE - 6, plateY(fit, c.z)));
      root2.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      cats.appendChild(root2);
      catMarkers.push({ root: root2, state: 0 });
    }
  }

  /** Slalom: rings still to come as small beads, the next one emphasised. Only on ring-counter changes. */
  function drawRings(passed: number): void {
    if (!rg) return;
    hudBStats.minimapRings++;
    rg.setTransform(1, 0, 0, 1, 0, 0);
    rg.clearRect(0, 0, ringCv.width, ringCv.height);
    rg.setTransform(ps, 0, 0, ps, 0, 0);
    const n = ringXY.length >> 1;
    let next = -1; // the first ring still to come that is on the plate (one on a hidden route is not)
    for (let i = Math.max(0, passed); i < n; i++) {
      const x = ringXY[i * 2]!;
      const y = ringXY[i * 2 + 1]!;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (next < 0) next = i;
      const isNext = i === next;
      rg.beginPath();
      rg.arc(x, y, isNext ? 4.2 : 2.7, 0, Math.PI * 2);
      rg.fillStyle = 'rgba(3,10,18,.9)';
      rg.fill();
      rg.beginPath();
      rg.arc(x, y, isNext ? 2.6 : 1.4, 0, Math.PI * 2);
      rg.fillStyle = isNext ? '#ffd000' : '#fff3c4';
      rg.fill();
    }
  }

  function redraw(): void {
    if (!dg) return;
    hudBStats.minimapDynamic++;
    dg.setTransform(1, 0, 0, 1, 0, 0);
    dg.clearRect(0, 0, dynCv.width, dynCv.height);
    dg.setTransform(ps, 0, 0, ps, 0, 0);

    // rivals (slot 1..): dark ring + coloured disc
    for (let i = 1; i < SLOTS; i++) {
      if (gate.on[i] === 0) continue;
      const x = gate.x[i]!;
      const y = gate.y[i]!;
      dg.beginPath();
      dg.arc(x, y, 4.6, 0, Math.PI * 2);
      dg.fillStyle = 'rgba(3,10,18,.92)';
      dg.fill();
      dg.beginPath();
      dg.arc(x, y, 3.2, 0, Math.PI * 2);
      dg.fillStyle = lastColor[i]!;
      dg.fill();
      if (lastHuman[i] === 1) {
        dg.beginPath();
        dg.arc(x, y, 6.1, 0, Math.PI * 2);
        dg.strokeStyle = '#ffffff';
        dg.lineWidth = 1.5;
        dg.stroke();
      }
    }

    // player chevron on top
    if (sprite) {
      dg.save();
      dg.translate(gate.x[0]!, gate.y[0]!);
      dg.rotate(gate.angle);
      dg.drawImage(sprite, -SPRITE / 2, -SPRITE / 2, SPRITE, SPRITE);
      dg.restore();
    }
    gate.commit();
  }

  const offResize = ctx.onResize(() => {
    if (!sizeCanvases()) return;
    renderStatic();
    if (mode === 'slalom' && lastRings >= 0) drawRings(lastRings);
    gate.invalidate();
  });

  const offCat = ctx.bus.on('catastrophe', (e) => {
    const idx = e.other;
    const v = e.value;
    const c = catMarkers[idx];
    if (!c) return;
    const next = v >= 1 ? 2 : 1;
    if (next <= c.state) return;
    c.state = next;
    c.root.classList.toggle('is-warn', next === 1);
    c.root.classList.toggle('is-hit', next === 2);
  });

  // The player's own find only (boat 0): the route's branch index joins the found set and the plate is drawn again.
  const offSecret = ctx.bus.on('secret', (e) => {
    if (e.boat !== 0 || !layout || found.has(e.other)) return;
    found.add(e.other);
    renderStatic();
    if (mode === 'slalom') {
      rebuildRings();
      if (lastRings >= 0) drawRings(lastRings);
    }
  });

  // Boat filter: `catastrophe` is a world event (no boat) and `explode` may be set off by any boat (rivals included),
  // so neither is filtered by boat. Per-boat events (pickup / ring / collide) are handled in the other parts, boat 0 only.
  const offExplode = ctx.bus.on('explode', (e) => {
    const i = e.other;
    if (!layout || i < 0 || i >= dead.length || dead[i] === 1) return;
    dead[i] = 1;
    // only redraw if that hazard was actually on the plate
    if (hazardShown(layout.hazards[i]!.always, mode, null, i)) renderStatic();
  });

  sizeCanvases();

  return {
    el: root,
    start(l, sp, md) {
      layout = l;
      spline = sp;
      mode = md;
      fit = fitBounds(courseBounds(sp), SIZE, SIZE, FIT_PAD);
      sizeCanvases(); // no-op when the scale is unchanged; the static layer is redrawn for the new course either way
      dead = new Uint8Array(l.hazards.length); // a new race: every hazard is back
      found = new Set<number | string>(ctx.settings.secretsFound(l.id)); // what the profile has found so far
      renderStatic();
      rebuildRings();
      rebuildCatastrophes();
      lastRings = -1;
      if (rg) rg.clearRect(0, 0, ringCv.width, ringCv.height);
      for (let i = 0; i < SLOTS; i++) lastColor[i] = '';
      lastHuman.fill(0);
      gate.invalidate();
    },
    update(m) {
      if (!spline) return;
      const s = fit.scale;
      const tx = fit.tx;
      const ty = fit.ty;
      // non-finite sim values must never reach the canvas: the player keeps its last spot, rivals drop out
      const px = m.playerX * s + tx;
      const py = m.playerZ * s + ty;
      gate.set(0, Number.isFinite(px) ? px : gate.x[0]!, Number.isFinite(py) ? py : gate.y[0]!, true);
      gate.setAngle(chevronAngle(fin(m.playerYaw, 0)));
      const rivals = m.rivals;
      for (let i = 0; i < SLOTS - 1; i++) {
        const r = rivals[i];
        if (!r) { gate.set(i + 1, 0, 0, false); continue; }
        const rx = r.x * s + tx;
        const ry = r.z * s + ty;
        const ok = r.active && Number.isFinite(rx) && Number.isFinite(ry);
        gate.set(i + 1, ok ? rx : 0, ok ? ry : 0, ok);
        if (ok && r.color !== lastColor[i + 1]) { lastColor[i + 1] = r.color; gate.invalidate(); }
        const human = ok && r.human === true ? 1 : 0;
        if (human !== lastHuman[i + 1]) { lastHuman[i + 1] = human; gate.invalidate(); }
      }
      if (mode === 'slalom') {
        const passed = Math.max(0, Math.floor(fin(m.ringsPassed, 0)));
        if (passed !== lastRings) { lastRings = passed; drawRings(passed); }
      }
      if (m.hazardReadyAt) restoreReturned(m.hazardReadyAt, m.simTime);
      if (gate.dirty) redraw();
    },
    dispose() {
      offResize();
      offCat();
      offExplode();
      offSecret();
      root.remove();
    },
  };
}
