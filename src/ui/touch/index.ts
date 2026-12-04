/**
 * The touch layer, assembled: detection, the on-screen controls, tilt, haptics, wake lock, fullscreen and the
 * gesture guards (no page scroll, zoom, pull-to-refresh or long-press menu on the game). The App creates one
 * TouchSystem, hands `source` to the InputManager and `ui` (a TouchUiOptions) to the UI.
 */
import type { TouchUiOptions } from '../../core/contracts';
import type { EventBus } from '../../core/EventBus';
import { isTextEntry, type TouchSource } from '../../core/InputManager';
import type { SettingsStore } from '../../core/SettingsStore';
import { TouchController } from './controller';
import { createTouchControls, TOUCH_CSS, type TouchControls } from './TouchControls';
import { enterFullscreen, exitFullscreen, fullscreenAvailable, isFullscreen, WakeLockHolder } from './device';
import { parseTouchOverride, readTouchEnv, TouchMode, type TouchEnv } from './detect';
import { PhoneHaptics } from './haptics';
import { gateTouchSource } from './gate';
import { createInsetProbe, type InsetProbe } from './insets';
import { prefsFromSettings } from './config';
import { requestTiltPermission, screenAngleOf, TiltSteer, tiltSupported, type TiltPermission } from './tilt';

export interface TouchSystemOptions {
  win: Window;
  doc: Document;
  /** The UI host element (#ui): the controls are appended to it. */
  host: HTMLElement;
  settings: SettingsStore;
  bus: EventBus;
  /** Defaults to the page's own environment; tests pass a fake. */
  env?: TouchEnv;
  search?: string;
}

export interface TouchSystem {
  readonly mode: TouchMode;
  readonly env: TouchEnv;
  readonly controller: TouchController;
  readonly source: TouchSource;
  readonly haptics: PhoneHaptics;
  readonly controls: TouchControls;
  /** The UI's view of the touch layer (mode, tilt permission, fullscreen). */
  readonly ui: TouchUiOptions;
  /** A race is on screen and driving: show the controls, hold the wake lock, re-centre tilt. */
  setRacing(on: boolean): void;
  dispose(): void;
}

export function createTouchSystem(o: TouchSystemOptions): TouchSystem {
  const { win, doc, settings } = o;
  const env = o.env ?? readTouchEnv(win);
  const mode = new TouchMode(env, parseTouchOverride(o.search ?? win.location?.search ?? ''));
  const dispose: (() => void)[] = [];
  const listen = <T extends EventTarget>(t: T, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions | boolean): void => {
    t.addEventListener(type, fn as unknown as EventListener, opts);
    dispose.push(() => t.removeEventListener(type, fn as unknown as EventListener, opts));
  };

  const probe: InsetProbe = createInsetProbe(win, doc);
  dispose.push(() => probe.dispose());
  const style = doc.createElement('style');
  style.setAttribute('data-sw', 'touch');
  style.textContent = TOUCH_CSS;
  doc.head.appendChild(style);
  dispose.push(() => style.remove());

  const s0 = prefsFromSettings(settings.settings);
  const controller = new TouchController({ autoThrottle: s0.autoThrottle, tilt: false });
  const haptics = new PhoneHaptics({
    vibrate: typeof win.navigator.vibrate === 'function' ? (ms) => win.navigator.vibrate(ms) : undefined,
    now: () => win.performance.now(),
    enabled: () => mode.active && settings.settings.rumble,
  });
  dispose.push(haptics.bind(o.bus));

  const prefs = (): { size: number; manualThrottle: boolean; mirror: boolean; hidden: boolean; tilt: boolean } => {
    const p = prefsFromSettings(settings.settings);
    return { size: p.size, manualThrottle: !p.autoThrottle, mirror: p.mirror, hidden: p.hidden, tilt: controller.tiltEnabled };
  };
  const controls = createTouchControls({ host: o.host, win, controller, haptics, readInsets: () => probe.read(), prefs });
  dispose.push(() => controls.dispose());

  // ── tilt ──
  const tilt = new TiltSteer();
  let tiltListening = false;
  let tiltLive = false; // a real sample arrived: only then does the slider give way to the tilt
  let tiltGranted = false;
  const onOrientation = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return;
    if (!tiltLive) { tiltLive = true; syncTilt(); }
    if (!controller.tiltEnabled) return;
    const out = tilt.update(e.beta, e.gamma, screenAngleOf(win), win.performance.now());
    controller.feedTilt(out.steer, out.pitch);
    controls.repaint();
  };
  function listenTilt(on: boolean): void {
    if (on === tiltListening) return;
    tiltListening = on;
    if (on) win.addEventListener('deviceorientation', onOrientation);
    else win.removeEventListener('deviceorientation', onOrientation);
  }
  dispose.push(() => listenTilt(false));
  function syncTilt(): void {
    const want = settings.settings.touchTilt && mode.active;
    listenTilt(want);
    const on = want && tiltLive;
    if (on !== controller.tiltEnabled) {
      tilt.reset();
      controller.setTilt(on);
      controls.layout();
    }
  }
  /** From the tap that flips the switch (iOS asks for permission only from a tap). */
  const requestTilt = async (): Promise<TiltPermission> => {
    const result = await requestTiltPermission(win);
    tiltGranted = result === 'granted';
    if (tiltGranted) { tilt.reset(); syncTilt(); }
    return result;
  };
  // A saved "tilt on" on iOS needs the permission again in a new session: ask from the first tap.
  const askOnFirstTap = (e: PointerEvent): void => {
    if (!e.isTrusted || e.pointerType !== 'touch' || tiltGranted || !settings.settings.touchTilt || !tiltSupported(win)) return;
    void requestTilt();
  };
  listen(win, 'pointerdown', askOnFirstTap as (e: never) => void, true);

  // ── wake lock, fullscreen ──
  const wake = new WakeLockHolder(win, doc);
  dispose.push(() => wake.dispose());

  // ── mode: real events decide ──
  listen(win, 'pointerdown', ((e: PointerEvent) => { if (e.isTrusted) mode.notePointer(e.pointerType); }) as (e: never) => void, true);
  listen(win, 'keydown', ((e: KeyboardEvent) => { if (e.isTrusted) mode.noteKey(); }) as (e: never) => void, true);

  // ── gesture guards (only while the touch UI is on, and never inside a text field or a scrolling list) ──
  const scrollable = (node: EventTarget | null): boolean => {
    let n = node !== null && (node as Node).nodeType === 1 ? (node as Element) : null;
    while (n && n !== doc.documentElement) {
      const cs = win.getComputedStyle(n);
      const oy = cs.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return true;
      n = n.parentElement;
    }
    return false;
  };
  listen(doc, 'touchmove', ((e: TouchEvent) => {
    if (!mode.active || !e.cancelable) return;
    if (e.touches.length > 1 || !(isTextEntry(e.target) || scrollable(e.target))) e.preventDefault();
  }) as (e: never) => void, { passive: false });
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    listen(doc, type, ((e: Event) => { if (mode.active && e.cancelable) e.preventDefault(); }) as (e: never) => void, { passive: false });
  }
  listen(doc, 'contextmenu', ((e: Event) => { if (mode.active && !isTextEntry(e.target)) e.preventDefault(); }) as (e: never) => void);
  // fingers must not stay "down" through a rotation or a lost focus
  listen(win, 'orientationchange', (() => { controller.releaseAll(); }) as (e: never) => void);
  listen(win, 'blur', (() => { controller.releaseAll(); }) as (e: never) => void);
  listen(doc, 'visibilitychange', (() => { if (doc.hidden) controller.releaseAll(); }) as (e: never) => void);

  // ── settings and mode changes ──
  const sync = (): void => {
    const p = prefsFromSettings(settings.settings);
    controller.setAutoThrottle(p.autoThrottle);
    syncTilt();
    controls.layout();
  };
  const offSettings = settings.onChange(sync);
  dispose.push(offSettings);
  dispose.push(mode.onChange(() => { sync(); }));

  let wantRacing = false;
  let racing = false;
  const applyRacing = (): void => {
    const show = wantRacing && mode.active;
    if (show === racing) return;
    racing = show;
    controls.setRacing(show);
    if (show) { tilt.calibrate(); wake.acquire(); } else wake.release();
  };
  dispose.push(mode.onChange(applyRacing));
  const system: TouchSystem = {
    mode, env, controller, source: gateTouchSource(controller, () => mode.active), haptics, controls,
    ui: {
      get active(): boolean { return mode.active; },
      get deviceClass(): 'desktop' | 'tablet' | 'phone' { return mode.deviceClass; },
      onChange: (fn) => mode.onChange(fn),
      requestTilt,
      tiltSupported: () => tiltSupported(win),
      insets: () => probe.read(),
      fullscreen: {
        available: () => fullscreenAvailable(doc),
        active: () => isFullscreen(doc),
        toggle: async () => { if (isFullscreen(doc)) await exitFullscreen(doc); else await enterFullscreen(win, doc); },
      },
    },
    setRacing(on: boolean): void {
      wantRacing = on;
      applyRacing();
    },
    dispose(): void {
      controls.setRacing(false);
      for (let i = dispose.length - 1; i >= 0; i--) dispose[i]!();
      dispose.length = 0;
    },
  };
  sync();
  return system;
}

export { TouchMode } from './detect';
export { TouchController } from './controller';
