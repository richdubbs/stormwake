/**
 * The on-screen driving controls: compact, semi-transparent outline widgets in the lower corners (steering slider on
 * one side, BOOST / JUMP / BRAKE / [THROTTLE] on the other, PAUSE / CAMERA / RESET above the slider). They are plain
 * interactive HUD widgets placed in real CSS px inside the safe area: nothing is full screen, nothing tints or
 * filters the picture, and every hit area is one of the widgets themselves.
 *
 * The DOM only forwards pointer events to the TouchController (which owns every decision) and paints its state.
 */
import { FONT_DISPLAY } from '../kit/theme';
import { Disposer, el, svg } from '../kit/dom';
import { HIT_SLOP_RADII } from './config';
import { TouchController, type ControlId } from './controller';
import { circleRect, touchLayout, type Circle, type Insets, type Rect, type TouchLayout } from './layout';
import type { PhoneHaptics } from './haptics';

const PATH = {
  boost: 'M7 2v11h3v9l7-12h-4l4-8z',
  jump: 'M12 3l8 9h-5v9H9v-9H4z',
  brake: 'M6 6h12v12H6z',
  throttle: 'M12 4l8 14H4z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  camera: 'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z',
  reset: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  turn: 'M16.48 2.52c3.27 1.55 5.61 4.72 5.97 8.48h1.5C23.44 4.84 18.29 0 12 0l-.66.03 3.81 3.81 1.33-1.32zm-6.25-.77c-.59-.59-1.54-.59-2.12 0L1.75 8.11c-.59.59-.59 1.54 0 2.12l12.02 12.02c.59.59 1.54.59 2.12 0l6.36-6.36c.59-.59.59-1.54 0-2.12L10.23 1.75zm4.6 19.44L2.81 9.17l6.36-6.36 12.02 12.02-6.36 6.36zm-7.31.29C4.25 21.15 1.94 18.07 1.58 14.4H.08C.56 20.56 5.71 25.4 12 25.4l.66-.03-3.81-3.81-1.33 1.32z',
} as const;

export const TOUCH_CSS = /* css */ `
.sw-touch { position: fixed; inset: 0; z-index: 4; pointer-events: none; overflow: hidden;
  --tc-u: 1; --tc-cyan: #19e3ff; --tc-amber: #ffb21a; --tc-crimson: #ff4d66; --tc-emerald: #27e08f; --tc-ink: #eaf6ff;
  font-family: ${FONT_DISPLAY}; font-weight: 800; font-style: italic; letter-spacing: .08em; text-transform: uppercase;
  -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; touch-action: none; -webkit-tap-highlight-color: transparent; }
.sw-touch[hidden] { display: none !important; }
.sw-touch[data-racing="false"] .tc-ctl, .sw-touch[data-racing="false"] .tc-turn { display: none; }
.sw-touch[data-hide="true"] .tc-ctl:not(.tc-pause) { display: none; }
.sw-touch[data-tilt="true"] .tc-steer { pointer-events: none; }

.tc-ctl { position: absolute; pointer-events: none; }
.tc-hit { position: absolute; pointer-events: auto; touch-action: none; border-radius: 50%; }
.tc-face { position: absolute; left: 50%; top: 50%; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  border: 2px solid var(--c); color: var(--c); background: rgba(5, 12, 20, .30); transform: translate(-50%, -50%); pointer-events: none;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, .28); transition: transform .08s ease-out, background .08s ease-out; }
.tc-face svg { width: calc(var(--s) * .34); height: calc(var(--s) * .34); fill: currentColor; flex: none; }
.tc-face span { font-size: max(9px, calc(var(--s) * .14)); line-height: 1; text-shadow: 0 1px 2px rgba(0, 0, 0, .8); }
.tc-small .tc-face svg { width: 52%; height: 52%; }
.tc-ctl.is-down .tc-face { background: var(--cd); transform: translate(-50%, -50%) scale(.93); }
.tc-boost { --c: var(--tc-amber); --cd: rgba(255, 178, 26, .38); }
.tc-jump { --c: var(--tc-cyan); --cd: rgba(25, 227, 255, .34); }
.tc-brake { --c: var(--tc-crimson); --cd: rgba(255, 77, 102, .38); }
.tc-throttle { --c: var(--tc-emerald); --cd: rgba(39, 224, 143, .36); }
.tc-small { --c: #bfe9f7; --cd: rgba(190, 233, 247, .30); }
.tc-reset .tc-face { background: conic-gradient(var(--tc-amber) calc(var(--p, 0) * 1turn), rgba(5, 12, 20, .30) 0); }
.tc-reset .tc-face > * { position: relative; }
.tc-reset .tc-face::before { content: ""; position: absolute; inset: 3px; border-radius: 50%; background: rgba(5, 12, 20, .62); }
.tc-reset.is-down .tc-face { background: conic-gradient(var(--tc-amber) calc(var(--p, 0) * 1turn), rgba(5, 12, 20, .30) 0); }

.tc-steer { position: absolute; pointer-events: auto; touch-action: none; }
.tc-pill { position: absolute; border-radius: 999px; border: 2px solid var(--tc-cyan); background: rgba(5, 12, 20, .26); pointer-events: none;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, .28); }
.tc-pill::before { content: ""; position: absolute; left: 50%; top: 22%; bottom: 22%; width: 2px; margin-left: -1px; background: rgba(25, 227, 255, .5); }
.tc-chev { position: absolute; top: 50%; transform: translateY(-50%); color: var(--tc-cyan); font-style: normal; font-size: calc(var(--tc-u) * 15px); opacity: .8; line-height: 1; }
.tc-chev--l { left: 12%; } .tc-chev--r { right: 12%; }
.tc-knob { position: absolute; left: 50%; top: 50%; border-radius: 50%; border: 2px solid #fff; background: rgba(25, 227, 255, .26);
  transform: translate(calc(-50% + var(--kx, 0px)), calc(-50% + var(--ky, 0px))); pointer-events: none; }
.tc-steer.is-down .tc-knob { background: rgba(25, 227, 255, .5); }
.tc-label { position: absolute; left: 0; right: 0; text-align: center; color: var(--tc-cyan); font-size: max(9px, calc(var(--tc-u) * 11px)); line-height: 1;
  text-shadow: 0 1px 2px rgba(0, 0, 0, .8); pointer-events: none; }
.sw-touch[data-tilt="true"] .tc-chev { display: none; }

.tc-turn { position: absolute; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 8px 14px; max-width: calc(100% - 24px);
  font-size: 13px; letter-spacing: .06em; line-height: 1.15; text-align: center; white-space: nowrap; color: var(--tc-ink); pointer-events: none;
  background: rgba(5, 12, 20, .78); border: 1px solid rgba(130, 225, 255, .5); animation: tc-turn-out .6s ease 8s forwards; }
@keyframes tc-turn-out { to { opacity: 0; } }
.tc-turn svg { width: 22px; height: 22px; flex: none; fill: var(--tc-cyan); }
.sw-touch:not([data-portrait="true"]) .tc-turn { display: none; }
@media (prefers-reduced-motion: reduce) { .tc-face { transition: none; } }
`;

export interface TouchControlsOptions {
  host: HTMLElement;
  win: Window;
  controller: TouchController;
  haptics: PhoneHaptics | null;
  readInsets(): Insets;
  /** Size multiplier, manual throttle and handedness; read on every layout. */
  prefs(): { size: number; manualThrottle: boolean; mirror: boolean; hidden: boolean; tilt: boolean };
}

export interface TouchControls {
  readonly el: HTMLElement;
  /** Controls are shown only while a race is on (drive context). */
  setRacing(on: boolean): void;
  /** Re-read the prefs and the viewport and place everything. */
  layout(): void;
  /** Paint from the controller (called by the controller's onChange; coalesced to one frame). */
  repaint(): void;
  /** The current geometry (for tests and for the keep-clear checks). */
  readonly current: TouchLayout;
  dispose(): void;
}

const placeRect = (node: HTMLElement, r: Rect): void => {
  node.style.left = `${r.x}px`; node.style.top = `${r.y}px`; node.style.width = `${r.w}px`; node.style.height = `${r.h}px`;
};

export function createTouchControls(o: TouchControlsOptions): TouchControls {
  const dis = new Disposer();
  const { win, controller } = o;
  const root = el('div', { class: 'sw-touch', data: { racing: 'false', hide: 'false', tilt: 'false', portrait: 'false' } });
  root.hidden = true;

  // ── steering ──
  const knob = el('div', { class: 'tc-knob' });
  const pill = el('div', { class: 'tc-pill' }, el('span', { class: 'tc-chev tc-chev--l' }, '◀'), el('span', { class: 'tc-chev tc-chev--r' }, '▶'), knob);
  const steerLabel = el('div', { class: 'tc-label' }, 'STEER');
  const steerZone = el('div', { class: 'tc-steer tc-ctl', aria: { label: 'Steering' } }, pill, steerLabel);

  // ── buttons ──
  interface Btn { id: ControlId; ctl: HTMLElement; hit: HTMLElement; face: HTMLElement; circle: () => Circle | null }
  const buttons: Btn[] = [];
  let live: TouchLayout = touchLayout(844, 390, { top: 0, right: 0, bottom: 0, left: 0 }, { size: 1, manualThrottle: false, mirror: false });
  const makeBtn = (id: ControlId, cls: string, label: string | null, path: string, circle: () => Circle | null): Btn => {
    const face = el('div', { class: 'tc-face' }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: path })), label ? el('span', {}, label) : null);
    const hit = el('div', { class: 'tc-hit' });
    const ctl = el('div', { class: `tc-ctl ${cls}`, aria: { label: label ?? id } }, hit, face);
    return { id, ctl, hit, face, circle };
  };
  buttons.push(
    makeBtn('boost', 'tc-boost', 'BOOST', PATH.boost, () => live.boost),
    makeBtn('jump', 'tc-jump', 'JUMP', PATH.jump, () => live.jump),
    makeBtn('brake', 'tc-brake', 'BRAKE', PATH.brake, () => live.brake),
    makeBtn('throttle', 'tc-throttle', 'GAS', PATH.throttle, () => live.throttle),
    makeBtn('pause', 'tc-small tc-pause', null, PATH.pause, () => live.pause),
    makeBtn('camera', 'tc-small tc-camera', null, PATH.camera, () => live.camera),
    makeBtn('reset', 'tc-small tc-reset', null, PATH.reset, () => live.reset),
  );
  const turn = el('div', { class: 'tc-turn', role: 'status' }, svg('svg', { viewBox: '0 0 26 26', 'aria-hidden': 'true' }, svg('path', { d: PATH.turn })), 'Turn your phone sideways to race');
  root.append(steerZone, ...buttons.map((b) => b.ctl), turn);
  o.host.appendChild(root);
  dis.add(() => root.remove());

  // ── pointer wiring: every widget forwards to the controller, and keeps its finger (pointer capture) ──
  const feed = (e: PointerEvent): { pointerId: number; clientX: number; clientY: number } => e;
  const wire = (node: HTMLElement): void => {
    dis.listen(node, 'pointerdown', ((e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      const id = controller.pointerDown(feed(e));
      if (id !== null) {
        try { node.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
        if (id !== 'steer') o.haptics?.pulse('press');
      }
    }) as EventListener);
    dis.listen(node, 'pointermove', ((e: PointerEvent) => { controller.pointerMove(feed(e)); }) as EventListener);
    dis.listen(node, 'pointerup', ((e: PointerEvent) => { controller.pointerUp(feed(e)); }) as EventListener);
    dis.listen(node, 'pointercancel', ((e: PointerEvent) => { controller.pointerCancel(feed(e)); }) as EventListener);
    dis.listen(node, 'lostpointercapture', ((e: PointerEvent) => { controller.pointerCancel(feed(e)); }) as EventListener);
    dis.listen(node, 'contextmenu', ((e: Event) => { e.preventDefault(); }) as EventListener);
  };
  wire(steerZone);
  for (const b of buttons) wire(b.hit);

  // ── layout ──
  const placeCircle = (b: Btn, c: Circle | null): void => {
    b.ctl.hidden = c === null;
    if (!c) return;
    const hitR = c.r * HIT_SLOP_RADII;
    placeRect(b.ctl, { x: c.cx - hitR, y: c.cy - hitR, w: 2 * hitR, h: 2 * hitR });
    b.hit.style.left = '0'; b.hit.style.top = '0'; b.hit.style.width = '100%'; b.hit.style.height = '100%';
    b.face.style.width = `${2 * c.r}px`; b.face.style.height = `${2 * c.r}px`;
    b.face.style.setProperty('--s', `${2 * c.r}px`);
  };
  const layout = (): void => {
    const p = o.prefs();
    const vw = win.innerWidth, vh = win.innerHeight;
    live = touchLayout(vw, vh, o.readInsets(), { size: p.size, manualThrottle: p.manualThrottle, mirror: p.mirror });
    controller.setLayout(live);
    root.style.setProperty('--tc-u', String(live.unit));
    root.dataset.hide = String(p.hidden);
    root.dataset.tilt = String(p.tilt);
    root.dataset.portrait = String(live.portrait);
    // steering: the zone is the finger area, the pill sits in it
    placeRect(steerZone, live.steerHit);
    placeRect(pill, { x: live.steerPill.x - live.steerHit.x, y: live.steerPill.y - live.steerHit.y, w: live.steerPill.w, h: live.steerPill.h });
    const kd = live.steerPill.h * 0.74;
    knob.style.width = `${kd}px`; knob.style.height = `${kd}px`;
    // inside the bar, along its lower edge: below it there may be no room (the bar sits in the screen margin)
    steerLabel.style.top = `${live.steerPill.y - live.steerHit.y + live.steerPill.h - 13}px`;
    steerLabel.style.left = `${live.steerPill.x - live.steerHit.x}px`;
    steerLabel.style.width = `${live.steerPill.w}px`;
    steerLabel.style.right = 'auto';
    steerLabel.textContent = p.tilt ? 'TILT' : 'STEER';
    for (const b of buttons) placeCircle(b, b.circle());
    // in the clear sky band: the HUD takes the top rows and the boat is lower down
    turn.style.top = `${live.area.y + live.area.h * 0.33}px`;
    // the HUD (ui/touch/phoneHud.ts) keeps clear of the thumb clusters with these (CSS px from the bottom edge)
    const host = root.parentElement;
    if (host) {
      host.style.setProperty('--tc-lt', String(Math.round(vh - (live.pause.cy - live.pause.r))));
      host.style.setProperty('--tc-on', p.hidden ? '0' : '1');
    }
    repaint();
  };

  // ── painting ──
  let raf = 0;
  const paint = (): void => {
    raf = 0;
    steerZone.classList.toggle('is-down', controller.isDown('steer') && !controller.tiltEnabled);
    const l = live;
    const half = (l.steerPill.w / 2) * 0.92 - (l.steerPill.h * 0.37);
    knob.style.setProperty('--kx', `${controller.steer * Math.max(0, half)}px`);
    knob.style.setProperty('--ky', `${-controller.pitch * l.steerPill.h * 0.3}px`);
    for (const b of buttons) {
      b.ctl.classList.toggle('is-down', controller.isDown(b.id));
    }
    const reset = buttons.find((b) => b.id === 'reset');
    if (reset) reset.ctl.style.setProperty('--p', String(controller.resetProgress));
  };
  const repaint = (): void => {
    if (!raf) raf = win.requestAnimationFrame(paint);
  };
  controller.onChange = repaint;
  dis.add(() => { controller.onChange = null; if (raf) win.cancelAnimationFrame(raf); });

  dis.listen(win, 'resize', layout);
  dis.listen(win, 'orientationchange', () => { win.setTimeout(layout, 120); });

  return {
    el: root,
    setRacing(on: boolean): void {
      root.dataset.racing = String(on);
      root.hidden = !on;
      if (on) layout();
      else controller.releaseAll();
    },
    layout,
    repaint,
    get current(): TouchLayout { return live; },
    dispose(): void { dis.dispose(); },
  };
}

/** Rectangles of every visible control, in CSS px (used by the keep-clear tests and the on-page check). */
export function controlRects(l: TouchLayout, manualThrottle: boolean): { name: string; rect: Rect }[] {
  const out: { name: string; rect: Rect }[] = [
    { name: 'steer', rect: l.steerPill }, { name: 'boost', rect: circleRect(l.boost) }, { name: 'jump', rect: circleRect(l.jump) },
    { name: 'brake', rect: circleRect(l.brake) }, { name: 'pause', rect: circleRect(l.pause) },
    { name: 'camera', rect: circleRect(l.camera) }, { name: 'reset', rect: circleRect(l.reset) },
  ];
  if (manualThrottle && l.throttle) out.push({ name: 'throttle', rect: circleRect(l.throttle) });
  return out;
}
