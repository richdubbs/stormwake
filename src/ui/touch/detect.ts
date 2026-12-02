/**
 * Is this a touch device, and which kind? Pure functions plus a small observable `TouchMode`.
 *
 * Touch mode is ON when (first match wins):
 *   1. the address says `?touch=1` (forced on) or `?touch=0` (forced off, nothing can switch it on);
 *   2. the primary pointer is coarse (`(pointer: coarse)`) or the device has no hover (a phone or a tablet);
 *   3. a real touch pointer was seen (a touch screen on a laptop switches on at the first touch, and a mouse or key
 *      press switches it off again, unless rule 2 holds).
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
}

export const NO_TOUCH_ENV: TouchEnv = {
  coarsePointer: false, noHover: false, maxTouchPoints: 0, screenShortSide: 1080, dpr: 1, deviceMemory: 0, cores: 0,
};

/** Rule 2: a device whose own pointer is a finger. */
export function isCoarseDevice(env: TouchEnv): boolean {
  return env.coarsePointer || (env.noHover && env.maxTouchPoints > 0);
}

export type DeviceClass = 'desktop' | 'tablet' | 'phone';

/** Phone: a finger device whose short side is at most 600 CSS px. Tablet: a finger device that is bigger. */
export function classifyDevice(env: TouchEnv): DeviceClass {
  if (!isCoarseDevice(env)) return 'desktop';
  return env.screenShortSide > 0 && env.screenShortSide <= 600 ? 'phone' : 'tablet';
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
  const nav = win.navigator as Navigator & { deviceMemory?: number };
  const scr = win.screen;
  const short = scr ? Math.min(scr.width || 0, scr.height || 0) : 0;
  return {
    coarsePointer: mq('(pointer: coarse)'),
    noHover: mq('(hover: none)'),
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    screenShortSide: short > 0 ? short : Math.min(win.innerWidth || 0, win.innerHeight || 0),
    dpr: win.devicePixelRatio || 1,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 0,
  };
}

/**
 * The live answer to "show the touch UI?". `noteTouch` / `notePointer` / `noteKey` are fed from real input events
 * (only trusted ones: a script cannot fake a touch). Observers hear every change.
 */
export class TouchMode {
  private on: boolean;
  private seenTouch = false;
  private readonly listeners = new Set<(on: boolean) => void>();

  constructor(private readonly env: TouchEnv, private readonly override: TouchOverride) {
    this.on = detectTouch(env, override);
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

  /** A real touch pointer went down. */
  noteTouch(): void {
    this.seenTouch = true;
    this.set(this.override !== 'off');
  }

  /** A mouse or pen pointer, or a key, was used: a touch screen on a laptop goes back to the pointer UI. */
  notePointer(type: string): void {
    if (type === 'touch') { this.noteTouch(); return; }
    this.noteOther();
  }

  noteKey(): void { this.noteOther(); }

  private noteOther(): void {
    if (this.override === 'on' || this.coarse) return;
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
