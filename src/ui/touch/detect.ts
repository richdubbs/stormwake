/**
 * Is this a touch device, and which kind? Pure functions plus a small observable `TouchMode`.
 *
 * Touch mode is ON when (first match wins):
 *   1. the address says `?touch=1` (forced on) or `?touch=0` (forced off, nothing can switch it on);
 *   2. the device is not a desktop operating system (Windows, macOS, desktop Linux, ChromeOS: see `isDesktopOs`) and its
 *      primary pointer is coarse (`(pointer: coarse)`) or it has no hover while it has touch points (a phone or a tablet).
 * Nothing else switches it on. In particular a touch on a laptop's or a Windows PC's touch screen does NOT: the phone
 * controls must never appear on a desktop, whatever its screen can sense (the owner's rule). `?touch=1` is the way to
 * get them on a machine that is not detected as a touch device.
 * Mouse, keyboard and gamepad keep working in touch mode: the touch layer only adds one more source of BoatInput.
 */

export type TouchOverride = 'on' | 'off' | null;

/** `?touch=1` / `?touch=0` (also true/false/on/off). Anything else, or no value, is no override. */
export function parseTouchOverride(search: string): TouchOverride {
  const q = search.startsWith('?') ? search.slice(1) : search;
  for (const part of q.split('&')) {
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq);
    if (key !== 'touch') continue;
    const value = eq < 0 ? '1' : decodeURIComponent(part.slice(eq + 1)).toLowerCase();
    if (value === '1' || value === 'true' || value === 'on' || value === '') return 'on';
    if (value === '0' || value === 'false' || value === 'off') return 'off';
  }
  return null;
}

/** What the page can tell about the device. Every field is a plain value so tests can fake it. */
export interface TouchEnv {
  /** matchMedia('(pointer: coarse)').matches */
  coarsePointer: boolean;
  /** matchMedia('(hover: none)').matches */
  noHover: boolean;
  /** navigator.maxTouchPoints */
  maxTouchPoints: number;
  /** screen.width / screen.height in CSS px (orientation independent: the short side is used) */
  screenShortSide: number;
  /** window.devicePixelRatio */
  dpr: number;
  /** navigator.deviceMemory in GB when the browser says (Chrome only), else 0 */
  deviceMemory: number;
  /** navigator.hardwareConcurrency, 0 when unknown */
  cores: number;
  /** A desktop operating system (`isDesktopOs`): a touch screen there is a second input, never a phone. */
  desktopOs: boolean;
}

export const NO_TOUCH_ENV: TouchEnv = {
  coarsePointer: false, noHover: false, maxTouchPoints: 0, screenShortSide: 1080, dpr: 1, deviceMemory: 0, cores: 0,
  desktopOs: false,
};

/**
 * What the page can tell about the operating system. `platform` and `userAgent` are navigator.platform and
 * navigator.userAgent; `uaPlatform` and `uaMobile` come from navigator.userAgentData (Chromium only).
 */
export interface PlatformInfo {
  platform: string;
  userAgent: string;
  maxTouchPoints: number;
  uaPlatform?: string;
  uaMobile?: boolean;
}

/**
 * True for Windows, macOS, desktop Linux and ChromeOS. A touch screen on those is a laptop's or a monitor's extra
 * input (and a Windows convertible in tablet mode reports a coarse pointer), so it never turns the phone controls on.
 *  - Android and iOS phones and tablets are never desktops. Android's "desktop site" mode rewrites the user agent to a
 *    Linux desktop one, but navigator.platform keeps naming the ARM machine, so only x86 Linux counts as desktop.
 *  - iPadOS 13+ reports itself as a Mac (`MacIntel`) with five touch points; a Mac has none (or one), so that is a tablet.
 */
export function isDesktopOs(p: PlatformInfo): boolean {
  if (p.uaMobile === true) return false;
  if (/Android|iPhone|iPad|iPod/i.test(p.userAgent)) return false;
  if (p.uaPlatform === 'Windows' || /^Win/i.test(p.platform) || /Windows NT/i.test(p.userAgent)) return true;
  if (p.uaPlatform === 'Chrome OS' || p.uaPlatform === 'ChromeOS' || /\bCrOS\b/.test(p.userAgent)) return true;
  if (p.uaPlatform === 'macOS' || /^Mac/i.test(p.platform) || /Macintosh/.test(p.userAgent)) return p.maxTouchPoints <= 1;
  return /^Linux (x86|i[3-6]86)/i.test(p.platform);
}

/** Rule 2: a device whose own pointer is a finger, and that is not a desktop operating system. */
export function isCoarseDevice(env: TouchEnv): boolean {
  if (env.desktopOs) return false;
  return env.coarsePointer || (env.noHover && env.maxTouchPoints > 0);
}

export type DeviceClass = 'desktop' | 'tablet' | 'phone';

/** Phone: a finger device whose short side is at most 600 CSS px. Tablet: a finger device that is bigger. */
export function classifyDevice(env: TouchEnv): DeviceClass {
  if (!isCoarseDevice(env)) return 'desktop';
  return env.screenShortSide > 0 && env.screenShortSide <= 600 ? 'phone' : 'tablet';
}

/**
 * The hint glyphs a pointer press leaves on screen: a finger shows the touch wording only where the touch UI is on. A
 * tap on a laptop's touch screen keeps the keyboard hints, and a mouse or pen always means the keyboard glyphs.
 */
export function glyphModeForPointer(pointerType: string, touchUiOn: boolean): 'touch' | 'kb' {
  return pointerType === 'touch' && touchUiOn ? 'touch' : 'kb';
}

export function detectTouch(env: TouchEnv, override: TouchOverride): boolean {
  if (override === 'on') return true;
  if (override === 'off') return false;
  return isCoarseDevice(env);
}

/** Reads the environment from the browser. Every access is guarded: a locked-down browser reads as a desktop. */
export function readTouchEnv(win: Window): TouchEnv {
  const mq = (q: string): boolean => {
    try { return typeof win.matchMedia === 'function' && win.matchMedia(q).matches; } catch { return false; }
  };
  const nav = win.navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string; mobile?: boolean } };
  const scr = win.screen;
  const maxTouchPoints = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  let desktopOs = false;
  try {
    const uaData = nav.userAgentData;
    desktopOs = isDesktopOs({
      platform: typeof nav.platform === 'string' ? nav.platform : '',
      userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
      maxTouchPoints,
      uaPlatform: typeof uaData?.platform === 'string' ? uaData.platform : undefined,
      uaMobile: typeof uaData?.mobile === 'boolean' ? uaData.mobile : undefined,
    });
  } catch {
    desktopOs = false; // a locked-down browser: judged by its pointer alone
  }
  const short = scr ? Math.min(scr.width || 0, scr.height || 0) : 0;
  return {
    coarsePointer: mq('(pointer: coarse)'),
    noHover: mq('(hover: none)'),
    maxTouchPoints,
    screenShortSide: short > 0 ? short : Math.min(win.innerWidth || 0, win.innerHeight || 0),
    dpr: win.devicePixelRatio || 1,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 0,
    desktopOs,
  };
}

export interface TouchModeOptions {
  /**
   * A real touch on a device that is not a touch device (a laptop's touch screen) switches the touch UI on, and a mouse
   * or key press switches it off again. OFF unless asked: the phone controls never appear on a desktop, so the game
   * never asks for it.
   */
  learnFromTouch?: boolean;
}

/**
 * The live answer to "show the touch UI?". `noteTouch` / `notePointer` / `noteKey` are fed from real input events
 * (only trusted ones: a script cannot fake a touch). Observers hear every change.
 */
export class TouchMode {
  private on: boolean;
  private seenTouch = false;
  private readonly learn: boolean;
  private readonly listeners = new Set<(on: boolean) => void>();

  constructor(private readonly env: TouchEnv, private readonly override: TouchOverride, options: TouchModeOptions = {}) {
    this.on = detectTouch(env, override);
    this.learn = options.learnFromTouch === true;
  }

  get active(): boolean { return this.on; }
  get forced(): TouchOverride { return this.override; }
  get deviceClass(): DeviceClass { return classifyDevice(this.env); }
  /** The device's own pointer is a finger: the mode never drops back on a mouse move. */
  get coarse(): boolean { return isCoarseDevice(this.env); }

  onChange(fn: (on: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** A real touch pointer went down. It switches the touch UI on only when `learnFromTouch` was asked for. */
  noteTouch(): void {
    this.seenTouch = true;
    if (this.learn) this.set(this.override !== 'off');
  }

  /** A mouse or pen pointer, or a key, was used: with `learnFromTouch`, a touch screen on a laptop goes back to the pointer UI. */
  notePointer(type: string): void {
    if (type === 'touch') { this.noteTouch(); return; }
    this.noteOther();
  }

  noteKey(): void { this.noteOther(); }

  private noteOther(): void {
    if (!this.learn || this.override === 'on' || this.coarse) return;
    this.set(false);
  }

  private set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    for (const fn of Array.from(this.listeners)) fn(on);
  }

  /** True once any touch pointer was seen this session. */
  get touchSeen(): boolean { return this.seenTouch; }
}
