/**
 * Review (part 2b): the phone controls must NEVER show on a desktop: a desktop with a mouse and keyboard, a laptop with a
 * touch screen, a Windows PC with touch support. Real navigator values of the browsers that matter go through the real
 * detection, and the real InputManager is driven with the touch source the game attaches.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInputManager, throttleCurve, type InputManager } from '../src/core/InputManager';
import type { BoatInput } from '../src/core/types';
import { TouchController } from '../src/ui/touch/controller';
import {
  classifyDevice, detectTouch, glyphModeForPointer, isDesktopOs, parseTouchOverride, readTouchEnv, TouchMode,
  type PlatformInfo,
} from '../src/ui/touch/detect';
import { gateTouchSource } from '../src/ui/touch/gate';
import { phoneDefaultsPatch } from '../src/ui/touch/defaults';
import { touchLayout, ZERO_INSETS } from '../src/ui/touch/layout';

// ───────────────────────────── real browsers, as a page sees them ─────────────────────────────

interface Device {
  name: string;
  platform: string;
  userAgent: string;
  maxTouchPoints: number;
  uaData?: { platform: string; mobile: boolean };
  /** matchMedia answers */
  coarse: boolean;
  noHover: boolean;
  screen: [number, number];
  /** What the game must decide. */
  touchUi: boolean;
}

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const CHROME_LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CHROME_CROS = 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const SAFARI_IPAD_DESKTOP = SAFARI_MAC; // iPadOS 13+ asks for the desktop site by default and says "Macintosh"

const DEVICES: Device[] = [
  // desktops: never
  { name: 'Windows desktop, Chrome, mouse', platform: 'Win32', userAgent: CHROME_WIN, maxTouchPoints: 0, uaData: { platform: 'Windows', mobile: false }, coarse: false, noHover: false, screen: [1920, 1080], touchUi: false },
  { name: 'Windows laptop with a touch screen, Chrome (pointer: fine, touch points 10)', platform: 'Win32', userAgent: CHROME_WIN, maxTouchPoints: 10, uaData: { platform: 'Windows', mobile: false }, coarse: false, noHover: false, screen: [1536, 864], touchUi: false },
  { name: 'Windows laptop with a touch screen, Firefox', platform: 'Win32', userAgent: FIREFOX_WIN, maxTouchPoints: 10, coarse: false, noHover: false, screen: [1536, 864], touchUi: false },
  { name: 'Windows convertible in tablet mode, Chrome (coarse pointer, no hover)', platform: 'Win32', userAgent: CHROME_WIN, maxTouchPoints: 10, uaData: { platform: 'Windows', mobile: false }, coarse: true, noHover: true, screen: [1280, 800], touchUi: false },
  { name: 'Windows all-in-one with a touch monitor and no mouse, Edge', platform: 'Win32', userAgent: CHROME_WIN, maxTouchPoints: 10, uaData: { platform: 'Windows', mobile: false }, coarse: true, noHover: false, screen: [1920, 1080], touchUi: false },
  { name: 'Windows PC over remote desktop (touch redirected, no hover)', platform: 'Win32', userAgent: CHROME_WIN, maxTouchPoints: 2, coarse: false, noHover: true, screen: [1920, 1080], touchUi: false },
  { name: 'MacBook, Safari', platform: 'MacIntel', userAgent: SAFARI_MAC, maxTouchPoints: 0, coarse: false, noHover: false, screen: [1512, 982], touchUi: false },
  { name: 'Mac, Chrome', platform: 'MacIntel', userAgent: SAFARI_MAC, maxTouchPoints: 0, uaData: { platform: 'macOS', mobile: false }, coarse: false, noHover: false, screen: [1728, 1117], touchUi: false },
  { name: 'Linux desktop, Chrome', platform: 'Linux x86_64', userAgent: CHROME_LINUX, maxTouchPoints: 0, uaData: { platform: 'Linux', mobile: false }, coarse: false, noHover: false, screen: [2560, 1440], touchUi: false },
  { name: 'Linux touch monitor, no mouse', platform: 'Linux x86_64', userAgent: CHROME_LINUX, maxTouchPoints: 10, uaData: { platform: 'Linux', mobile: false }, coarse: true, noHover: true, screen: [1920, 1080], touchUi: false },
  { name: 'Chromebook, touch screen', platform: 'Linux x86_64', userAgent: CHROME_CROS, maxTouchPoints: 10, uaData: { platform: 'Chrome OS', mobile: false }, coarse: true, noHover: false, screen: [1366, 768], touchUi: false },
  { name: 'ARM Chromebook, touch screen', platform: 'Linux aarch64', userAgent: CHROME_CROS, maxTouchPoints: 10, uaData: { platform: 'Chrome OS', mobile: false }, coarse: true, noHover: true, screen: [1920, 1080], touchUi: false },
  // phones and tablets: yes
  { name: 'Android phone, Chrome', platform: 'Linux armv81', userAgent: CHROME_ANDROID, maxTouchPoints: 5, uaData: { platform: 'Android', mobile: true }, coarse: true, noHover: true, screen: [412, 915], touchUi: true },
  { name: 'Android phone, Chrome, "Desktop site" (the user agent claims Linux)', platform: 'Linux armv81', userAgent: CHROME_LINUX, maxTouchPoints: 5, uaData: { platform: 'Linux', mobile: false }, coarse: true, noHover: true, screen: [412, 915], touchUi: true },
  { name: 'iPhone, Safari', platform: 'iPhone', userAgent: SAFARI_IPHONE, maxTouchPoints: 5, coarse: true, noHover: true, screen: [390, 844], touchUi: true },
  { name: 'iPad, Safari asking for the desktop site (says "Macintosh", five touch points)', platform: 'MacIntel', userAgent: SAFARI_IPAD_DESKTOP, maxTouchPoints: 5, coarse: true, noHover: true, screen: [820, 1180], touchUi: true },
  { name: 'iPad with a trackpad, Safari (hover reported, still a coarse pointer)', platform: 'MacIntel', userAgent: SAFARI_IPAD_DESKTOP, maxTouchPoints: 5, coarse: true, noHover: false, screen: [1024, 1366], touchUi: true },
  { name: 'Android tablet, Chrome', platform: 'Linux armv81', userAgent: CHROME_ANDROID.replace(' Mobile', ''), maxTouchPoints: 10, uaData: { platform: 'Android', mobile: false }, coarse: true, noHover: true, screen: [800, 1280], touchUi: true },
];

function fakeWindow(d: Device): Window {
  const answers: Record<string, boolean> = { '(pointer: coarse)': d.coarse, '(hover: none)': d.noHover };
  return {
    matchMedia: (q: string) => ({ matches: answers[q] ?? false }),
    navigator: {
      platform: d.platform, userAgent: d.userAgent, maxTouchPoints: d.maxTouchPoints, hardwareConcurrency: 8,
      ...(d.uaData ? { userAgentData: d.uaData } : {}),
    },
    screen: { width: d.screen[0], height: d.screen[1] },
    innerWidth: d.screen[0], innerHeight: d.screen[1], devicePixelRatio: 2,
  } as unknown as Window;
}

describe('the touch UI is for phones and tablets only', () => {
  for (const d of DEVICES) {
    it(`${d.name}: ${d.touchUi ? 'touch UI on' : 'no touch UI, whatever its screen senses'}`, () => {
      const env = readTouchEnv(fakeWindow(d));
      expect(detectTouch(env, null)).toBe(d.touchUi);
      const mode = new TouchMode(env, null);
      expect(mode.active).toBe(d.touchUi);
      expect(classifyDevice(env) === 'desktop').toBe(!d.touchUi);
      // no performance defaults for a phone on a machine that is not one
      expect(phoneDefaultsPatch({ quality: 'high', resolutionScale: 1, phoneDefaults: false }, env) === null).toBe(!d.touchUi);
    });
  }

  it('a touch on a touch screen that is not a phone does not switch the touch UI on, however many come', () => {
    for (const d of DEVICES.filter((x) => !x.touchUi)) {
      const mode = new TouchMode(readTouchEnv(fakeWindow(d)), null);
      const seen: boolean[] = [];
      mode.onChange((on) => seen.push(on));
      for (let i = 0; i < 5; i++) { mode.notePointer('touch'); mode.noteTouch(); }
      expect(mode.active, d.name).toBe(false);
      expect(seen, d.name).toEqual([]);
    }
  });

  it('?touch=1 still forces it on for a machine the game does not take for a touch device, and ?touch=0 off for a phone', () => {
    const laptop = readTouchEnv(fakeWindow(DEVICES[1]!));
    expect(detectTouch(laptop, parseTouchOverride('?touch=1'))).toBe(true);
    const phone = readTouchEnv(fakeWindow(DEVICES.find((d) => d.name.startsWith('Android phone, Chrome'))!));
    expect(detectTouch(phone, parseTouchOverride('?touch=0'))).toBe(false);
  });

  it('a browser that reports nothing reads as a desktop, not as a phone', () => {
    const bare = { navigator: {}, screen: undefined } as unknown as Window;
    expect(detectTouch(readTouchEnv(bare), null)).toBe(false);
  });

  it('isDesktopOs: an unknown or empty platform is not a desktop (the pointer decides); the mobile flag wins', () => {
    const p = (over: Partial<PlatformInfo>): PlatformInfo => ({ platform: '', userAgent: '', maxTouchPoints: 0, ...over });
    expect(isDesktopOs(p({}))).toBe(false);
    expect(isDesktopOs(p({ uaMobile: true, platform: 'Win32', userAgent: CHROME_WIN }))).toBe(false);
    expect(isDesktopOs(p({ platform: 'Win32' }))).toBe(true);
    expect(isDesktopOs(p({ platform: 'MacIntel', maxTouchPoints: 1 }))).toBe(true);
    expect(isDesktopOs(p({ platform: 'MacIntel', maxTouchPoints: 5 }))).toBe(false);
  });
});

describe('hint glyphs follow the touch UI, not the finger', () => {
  it('a tap on a laptop screen keeps the keyboard hints; on a phone it shows the touch ones; a mouse is always the keyboard', () => {
    expect(glyphModeForPointer('touch', false)).toBe('kb');
    expect(glyphModeForPointer('touch', true)).toBe('touch');
    expect(glyphModeForPointer('mouse', true)).toBe('kb');
    expect(glyphModeForPointer('pen', false)).toBe('kb');
  });
});

// ───────────────────────────── the input the simulation reads ─────────────────────────────

type Handler = (e: unknown) => void;

function rig(touchOn: boolean) {
  const listeners = new Map<string, Set<Handler>>();
  const win = {
    addEventListener: (t: string, fn: Handler) => { let s = listeners.get(t); if (!s) listeners.set(t, (s = new Set())); s.add(fn); },
    removeEventListener: (t: string, fn: Handler) => { listeners.get(t)?.delete(fn); },
    navigator: { getGamepads: () => [] },
    document: { hidden: false, visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined },
  };
  let clock = 0;
  const im: InputManager = createInputManager(new EventBus(), win as unknown as Window, { now: () => clock });
  im.setContext('drive');
  // exactly what the game attaches: the controller with its default (auto throttle), behind the gate of the touch mode
  const controller = new TouchController({ autoThrottle: true, tilt: false });
  controller.setLayout(touchLayout(844, 390, ZERO_INSETS, { size: 1, manualThrottle: false, mirror: false }));
  let on = touchOn;
  im.setTouchSource(gateTouchSource(controller, () => on));
  const fire = (type: string, e: Record<string, unknown> = {}): void => { for (const fn of [...listeners.get(type) ?? []]) fn({ preventDefault() { /* */ }, ...e }); };
  const key = (type: 'keydown' | 'keyup', code: string): void => {
    fire(type, { code, timeStamp: clock, repeat: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false });
  };
  const frame = (): BoatInput => {
    im.poll(0.016, false);
    const seen = { ...im.boat };
    im.endFrame(1);
    clock += 16;
    return seen;
  };
  return { im, controller, key, frame, setOn: (v: boolean) => { on = v; } };
}

describe('a desktop boat is driven by the keyboard alone', () => {
  it('with no key held there is no throttle, no brake, no boost: the phone auto throttle is not attached to a desktop', () => {
    const r = rig(false);
    for (let i = 0; i < 20; i++) {
      const b = r.frame();
      expect(b.throttle).toBe(0);
      expect(b.brake).toBe(0);
      expect(b.boost).toBe(false);
      expect(b.jump).toBe(false);
      expect(b.steer).toBe(0);
    }
  });

  it('the throttle press the start rhythm reads is the player\'s own key, not the gate opening', () => {
    const r = rig(false);
    r.frame(); r.frame();
    expect(r.im.edges.throttlePressAt).toBeLessThanOrEqual(0);
    r.key('keydown', 'KeyW');
    expect(r.frame().throttle).toBeGreaterThan(0);
    expect(r.im.edges.throttlePressAt).toBeGreaterThan(0);
    r.key('keyup', 'KeyW');
    for (let i = 0; i < 40; i++) r.frame(); // the throttle eases off like a pedal
    expect(r.frame().throttle).toBe(0);
  });

  it('on a phone the auto throttle is still there, and it goes away again when the touch UI does', () => {
    const r = rig(true);
    expect(r.frame().throttle).toBe(throttleCurve(1));
    r.setOn(false);
    expect(r.frame().throttle).toBe(0);
  });

  it('a gated source also drops its one-shot requests', () => {
    const c = new TouchController({ autoThrottle: true, tilt: false });
    let on = false;
    const g = gateTouchSource(c, () => on);
    expect([g.steer, g.pitch, g.throttle, g.brake, g.boost, g.jump, g.lookBack, g.takePause(), g.takeCamera(), g.takeReset()])
      .toEqual([0, 0, 0, 0, false, false, false, false, false, false]);
    on = true;
    expect(g.throttle).toBe(1);
  });
});
