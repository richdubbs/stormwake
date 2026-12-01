/**
 * Synesthesia Rapids on-screen controls: no strobing in anything they paint, once-per-lap zone banners,
 * the pad file-picker rule, blur-after-use on the HUD strip and the DROP IN flow. There is no DOM library in
 * this project, so a small stand-in implements the calls the components make.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import {
  HUD_FLASH_MAX_ALPHA, HUD_FLASH_MIN_ATTACK_S, LAMP_MAX_HZ, redRatio, srgbToLinearChannel,
} from '../src/core/flashSafety';
import { SettingsStore } from '../src/core/SettingsStore';
import { createHudModel } from '../src/core/state';
import { TRIP_BAND_COUNT, zoneIndexAt, type ZoneDef } from '../src/core/trip';
import type { TrackLayout } from '../src/core/types';
import type { TrackSpline } from '../src/tracks/TrackSpline';
import { navHandlers } from '../src/ui/kit/nav';
import { DROP_PULSE_S, createDropInScreen } from '../src/ui/trip/DropInScreen';
import { TRIP_ALERT, TRIP_ALERT_RGB, TRIP_SAFE_HUD_CSS, TRIP_WASH } from '../src/ui/trip/flashSafeHud';
import { FLIGHT_CLEAR_AFTER_S, TRIP_HUD_CSS, createTripHud } from '../src/ui/trip/TripHud';
import { createTripPausePanel } from '../src/ui/trip/TripPausePanel';
import { STRIP_INTRO_S, STRIP_LINGER_S, TRIP_STRIP_CSS, createTripStrip } from '../src/ui/trip/TripStrip';
import {
  TRIP_COPY, ZONE_COLOURS, ZoneAnnouncer, canOpenFilePicker, displayMph,
  isAcceptedAudioFile, mphTicks, resolveReduce, spectrumColours, stepSpectrum,
} from '../src/ui/trip/logic';
import { createTripSettingsRows } from '../src/ui/trip/settingsControls';
import type { TripAudioStatus, TripHudSource } from '../src/ui/trip/types';
import type { UIContext } from '../src/ui/types';

// ───────────────────────────── a stand-in DOM ─────────────────────────────

interface FakeEvent { type: string; target: unknown; defaultPrevented: boolean; preventDefault(): void; stopPropagation(): void }
type Fn = (e: FakeEvent) => void;

class FakeTarget {
  parentElement: FakeElement | null = null;
  readonly listeners = new Map<string, Set<Fn>>();
  addEventListener(t: string, fn: Fn): void { (this.listeners.get(t) ?? this.listeners.set(t, new Set()).get(t)!).add(fn); }
  removeEventListener(t: string, fn: Fn): void { this.listeners.get(t)?.delete(fn); }
  /** Dispatch with bubbling, like a real pointer / change event. */
  fire(type: string, extra: object = {}): FakeEvent {
    let stopped = false;
    const e: FakeEvent = Object.assign({
      type, target: this, defaultPrevented: false,
      preventDefault() { e.defaultPrevented = true; }, stopPropagation() { stopped = true; },
    }, extra);
    for (let n: FakeTarget | null = this; n && !stopped; n = n.parentElement) {
      for (const fn of [...(n.listeners.get(type) ?? [])]) fn(e);
    }
    return e;
  }
}
class FakeText { parentElement: FakeElement | null = null; constructor(public data: string) {} }

const log: string[] = []; // order of side effects
const fakeDoc = Object.assign(new FakeTarget(), {
  activeElement: null as FakeElement | null,
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  createTextNode: (data: string) => new FakeText(data),
});

class FakeElement extends FakeTarget {
  readonly children: Array<FakeElement | FakeText> = [];
  readonly attrs = new Map<string, string>();
  private readonly classes = new Set<string>();
  readonly style = { cssText: '', setProperty: (_k: string, _v: string): void => undefined };
  readonly offsetWidth = 0;
  tabIndex = 0;
  value = '';
  files: unknown[] | null = null;
  width = 0;
  height = 0;
  rects = 0;
  constructor(readonly tagName: string) { super(); }
  readonly classList = {
    add: (c: string): void => { this.classes.add(c); },
    remove: (c: string): void => { this.classes.delete(c); },
    contains: (c: string): boolean => this.classes.has(c),
    toggle: (c: string, on?: boolean): boolean => {
      const want = on ?? !this.classes.has(c);
      if (want) this.classes.add(c); else this.classes.delete(c);
      return want;
    },
  };
  get hidden(): boolean { return this.attrs.has('hidden'); }
  set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  get firstChild(): FakeElement | FakeText | null { return this.children[0] ?? null; }
  set textContent(v: string) { this.children.length = 0; this.children.push(new FakeText(v)); }
  get textContent(): string { return this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join(''); }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
    if (k === 'class') for (const c of v.split(/\s+/)) this.classes.add(c);
  }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  appendChild(c: FakeElement | FakeText): void { c.parentElement = this; this.children.push(c); }
  append(...cs: Array<FakeElement | FakeText>): void { for (const c of cs) this.appendChild(c); }
  remove(): void {
    const p = this.parentElement;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(n: unknown): boolean { return n === this || this.children.some((c) => c instanceof FakeElement && c.contains(n)); }
  closest(): null { return null; }
  blur(): void { if (fakeDoc.activeElement === this) fakeDoc.activeElement = null; }
  click(): void { if (this.getAttribute('type') === 'file') log.push('picker'); else this.fire('click'); }
  getContext(): object {
    return { fillStyle: '', clearRect: () => undefined, fillRect: () => { this.rects++; } };
  }
  /** Every element below (and including) this one that carries the class. */
  all(cls: string, out: FakeElement[] = []): FakeElement[] {
    if (this.classes.has(cls)) out.push(this);
    for (const c of this.children) if (c instanceof FakeElement) c.all(cls, out);
    return out;
  }
  one(cls: string): FakeElement { const hit = this.all(cls)[0]; if (!hit) throw new Error(`no .${cls}`); return hit; }
}

beforeAll(() => { vi.stubGlobal('document', fakeDoc); });
afterAll(() => { vi.unstubAllGlobals(); });

const fake = (n: unknown): FakeElement => n as FakeElement;
const nav = (n: unknown) => navHandlers(n as HTMLElement)!;

function rig(status: Partial<TripAudioStatus> = {}) {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  const settings = new SettingsStore(storage);
  const state: TripAudioStatus = { source: 'builtin', muted: false, ...status };
  const source: TripHudSource = { bands: new Float32Array(TRIP_BAND_COUNT).fill(0.8), status: () => state, requestHudFlash: () => true };
  const call = (name: string) => vi.fn((..._args: unknown[]) => { log.push(name); });
  const actions = {
    uiSound: call('sound'), back: call('back'), dropIn: call('dropIn'), prepareAudioDialog: call('prepare'),
    useMicrophone: call('mic'), loadAudioFile: call('load'), toggleMusicMute: call('mute'),
    selectBuiltinAudio: call('builtin'), setTripIntensity: call('intensity'), setReduceFlashing: call('reduce'),
  };
  const styles = new Map<string, string>();
  const frames = new Set<(dt: number, t: number) => void>();
  const focus = vi.fn();
  const ctx = {
    bus: new EventBus(), actions, settings, focus,
    sound: () => undefined, pixelScale: () => 1, onResize: () => () => undefined,
    frame: (fn: (dt: number, t: number) => void) => { frames.add(fn); return () => { frames.delete(fn); }; },
    addStyle: (k: string, css: string) => { styles.set(k, css); },
  } as unknown as UIContext;
  const tick = (dt = 1 / 60): void => { for (const fn of [...frames]) fn(dt, 0); };
  log.length = 0;
  fakeDoc.listeners.clear(); // surfaces left showing by an earlier test must not hear this one
  fakeDoc.activeElement = null;
  return { ctx, actions, settings, storage, state, source, styles, frames, tick, focus };
}
const saved = (s: SettingsStore) => s.settings as unknown as { tripIntensity?: number; reduceFlashing?: unknown };

const ZONES: ZoneDef[] = [
  { s0: 0, key: 'melt', name: 'THE MELTING SPILLWAY' }, { s0: 1300, key: 'mobius', name: 'THE MÖBIUS RAPIDS' },
  { s0: 2720, key: 'cathedral', name: 'THE KALEIDOSCOPE CATHEDRAL' }, { s0: 4330, key: 'ego', name: 'THE EGO-DEATH SUPERJUMP' },
];

// ───────────────────────────── the existing HUD on a trip course ─────────────────────────────

const ratioOf = (r: number, g: number, b: number): number =>
  redRatio({ r: srgbToLinearChannel(r / 255), g: srgbToLinearChannel(g / 255), b: srgbToLinearChannel(b / 255) });
const rgbOf = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

describe('HUD on a trip course', () => {
  const css = TRIP_SAFE_HUD_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

  it('keeps the HUD\'s own colours: nothing is recoloured, and the alert colour is the theme crimson', async () => {
    expect(css).not.toMatch(/--sw-crimson|--fc:|#[0-9a-f]{6}/i);
    const { readFileSync } = await import('node:fs');
    const theme = readFileSync(new URL('../src/ui/kit/theme.ts', import.meta.url), 'utf8');
    expect(theme).toContain(`--sw-crimson: ${TRIP_ALERT};`);
    expect(ratioOf(...rgbOf(TRIP_ALERT))).toBeGreaterThan(0.8);
    expect(TRIP_ALERT_RGB).toBe(rgbOf(TRIP_ALERT).join(','));
  });

  it('shapes a full-screen wash as one strong, smooth pulse', () => {
    expect(TRIP_WASH.seconds * TRIP_WASH.peakAt).toBeGreaterThanOrEqual(HUD_FLASH_MIN_ATTACK_S);
    expect(TRIP_WASH.alpha).toBeLessThanOrEqual(HUD_FLASH_MAX_ALPHA);
    expect(TRIP_WASH.alpha).toBeGreaterThanOrEqual(0.6);
    expect(css).toContain(`0% { opacity: 0; } ${TRIP_WASH.peakAt * 100}% { opacity: ${TRIP_WASH.alpha}; } 100% { opacity: 0; }`);
    expect(css).toContain('.sw-hud.is-trip .hb-ef .hb-ef__f.is-on { animation: tr-wash');
    expect(css).toContain('.sw-hud.is-trip .hb-sg__bflash.is-on { animation: tr-wash');
  });

  it('lays no colour wash round the screen edges while driving: the slipstream keeps its thin streaks only', () => {
    expect(css).toContain('.sw-hud.is-trip .hb-ef .hb-ef__edge { display: none; }');
    expect(css).not.toMatch(/\.hb-ef__s\b|\.hb-ef__slip/);
  });

  it('touches no other course', () => {
    for (const rule of css.split('}')) {
      const selectors = rule.split('{')[0]!.trim();
      if (selectors === '' || selectors.startsWith('@') || /^(\d+%)/.test(selectors)) continue;
      for (const s of selectors.split(',')) expect(s.trim()).toMatch(/^\.sw-hud\.is-trip/);
    }
  });
});

// ───────────────────────────── colour and pulses ─────────────────────────────

describe('trip UI colour and pulses', () => {
  it('paints the full rainbow, swells at most once per beat and never strobes', () => {
    const r = rig();
    createDropInScreen(r.ctx, r.source);
    createTripHud(r.ctx, r.source);
    createTripStrip(r.ctx, r.source);
    createTripPausePanel(r.ctx, r.source);
    createTripSettingsRows(r.ctx);
    expect([...r.styles.keys()].sort()).toEqual([
      'trip-drop', 'trip-hud', 'trip-mph', 'trip-music', 'trip-pause', 'trip-settings', 'trip-strip', 'trip-zone',
    ]);
    const css = [...r.styles.values()].join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const spectrum = spectrumColours().map(rgbOf);
    expect(Math.max(...spectrum.map((c) => ratioOf(...c)))).toBeGreaterThan(0.8); // real red is in the spectrum
    expect(spectrum.some(([r0, g, b]) => g > r0 && g > b)).toBe(true);
    expect(spectrum.some(([r0, g, b]) => b > r0 && b > g)).toBe(true);
    expect(Object.keys(ZONE_COLOURS).length).toBe(4);
    expect(css).not.toMatch(/steps\(|step-start|step-end/); // no square edges anywhere

    const loops = [...css.matchAll(/animation:\s*([^;}]*\binfinite\b[^;}]*)/g)]
      .flatMap((m) => m[1]!.split(',')).filter((part) => part.includes('infinite'));
    expect(loops.length).toBeGreaterThanOrEqual(5);
    for (const loop of loops) {
      const d = /([\d.]+)(m?s)\b/.exec(loop)!;
      expect(Number(d[1]) / (d[2] === 'ms' ? 1000 : 1), loop).toBeGreaterThanOrEqual(1 / LAMP_MAX_HZ - 1e-9);
    }
    expect(DROP_PULSE_S).toBe(0.4); // one swell per beat of the 150 BPM track
    expect(1 / DROP_PULSE_S).toBeLessThanOrEqual(LAMP_MAX_HZ);
    expect(r.styles.get('trip-drop')).toContain('.tr-drop.is-calm .tr-drop__halo { animation: none');
    expect(r.styles.get('trip-zone')).toContain('.tr-hud.is-calm .tr-zone .tr-zone__name { animation: none');
    // the zone banner fades in and out for at least .25 s, including under the kit's reduced-motion override
    const zone = r.styles.get('trip-zone')!;
    const fades = [...zone.matchAll(/(?:transition: opacity|transition-duration:)\s*([\d.]+)s/g)].map((m) => Number(m[1]));
    expect(fades.length).toBe(4);
    for (const f of fades) expect(f).toBeGreaterThanOrEqual(Math.max(0.25, HUD_FLASH_MIN_ATTACK_S));
    expect(zone).toContain('.sw-root .tr-zone.is-on { transition-duration');
  });

  it('only overrides speed-gauge classes that really exist', async () => {
    const { readFileSync } = await import('node:fs');
    const gauge = readFileSync(new URL('../src/ui/hud/SpeedGauge.ts', import.meta.url), 'utf8');
    for (const cls of ['hb-sg__num', 'hb-sg__unit', 'hb-sg__dial', 'hb-sg__tick--tach']) expect(gauge).toContain(cls);
  });
});

// ───────────────────────────── logic ─────────────────────────────

describe('trip UI logic', () => {
  it('converts knots to MPH and puts MPH ticks on the dial', () => {
    expect(displayMph(182)).toBe(209);
    expect(displayMph(234)).toBe(269);
    expect(displayMph(Number.NaN)).toBe(0);
    expect(displayMph(-4)).toBe(0);
    const ticks = mphTicks(190);
    expect(ticks.filter((t) => t.major).map((t) => t.mph)).toEqual([0, 50, 100, 150, 200]);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]!.deg).toBeGreaterThan(ticks[i - 1]!.deg);
    expect(ticks.at(-1)!.deg).toBeLessThanOrEqual(390);
  });

  it('announces each zone once per entry per lap and ignores rocking over a boundary', () => {
    const a = new ZoneAnnouncer();
    const drive = (path: number[]): number[] =>
      path.map((s) => a.update(zoneIndexAt(s, ZONES, 5164), 4)).filter((i) => i >= 0);
    expect(drive([100, 900, 1299, 1301, 1298, 1302, 1299, 1305])).toEqual([0, 1]);
    expect(drive([2721, 4000, 4331, 5160])).toEqual([2, 3]);
    expect(drive([5, 5160, 6, 700, 1400, 2800, 4400])).toEqual([0, 1, 2, 3]); // lap 2, jitter on the line
    expect(drive([10])).toEqual([0]); // lap 3
    a.reset();
    expect(drive([10])).toEqual([0]);
  });

  it('smooths the spectrum, slower under Reduce Flashing, and survives bad input', () => {
    const fast = new Float32Array(TRIP_BAND_COUNT);
    const calm = new Float32Array(TRIP_BAND_COUNT);
    const bands = new Float32Array(TRIP_BAND_COUNT).fill(1);
    bands[1] = Number.NaN;
    bands[2] = 9;
    stepSpectrum(fast, bands, 1 / 60, false);
    stepSpectrum(calm, bands, 1 / 60, true);
    expect(calm[0]!).toBeLessThan(fast[0]! / 2);
    expect(fast[1]).toBe(0);
    expect(fast[2]!).toBeLessThanOrEqual(1);
    stepSpectrum(fast, undefined, Number.NaN, false);
    expect(Number.isFinite(fast[0]!)).toBe(true);
  });

  it('accepts only mp3 / wav, needs a real gesture for the picker and follows the OS for Reduce', () => {
    expect(isAcceptedAudioFile({ name: 'Set.MP3' })).toBe(true);
    expect(isAcceptedAudioFile({ name: 'blob', type: 'audio/x-wav' })).toBe(true);
    expect(isAcceptedAudioFile({ name: 'a.ogg', type: 'audio/ogg' })).toBe(false);
    expect(canOpenFilePicker(false, 'kb')).toBe(false); // gamepad A: no user activation
    expect(canOpenFilePicker(true, 'pad')).toBe(true);
    expect(canOpenFilePicker(undefined, 'pad')).toBe(false);
    expect(resolveReduce('auto', true)).toBe(true);
    expect(resolveReduce(false, true)).toBe(false);
    expect(resolveReduce(undefined, false)).toBe(false);
  });
});

// ───────────────────────────── components ─────────────────────────────

describe('DROP IN screen', () => {
  it('shows no warning text, drops in once per press, and handles pad Start, Enter and back', () => {
    const r = rig();
    const screen = createDropInScreen(r.ctx, r.source);
    screen.show();
    expect(fake(screen.el).textContent).not.toMatch(/sensitive|flashing light/i);
    expect(fake(screen.el).all('tr-drop__warn')).toHaveLength(0);
    expect(TRIP_COPY).not.toHaveProperty('warning');
    expect(screen.defaultFocus!()).toBe(screen.dropButton);
    nav(screen.dropButton).confirm!();
    fake(screen.dropButton).fire('click');
    expect(r.actions.dropIn).toHaveBeenCalledTimes(1);

    screen.show();
    expect(screen.onNav!('start')).toBe(true); // lone Start from a pad
    expect(r.actions.dropIn).toHaveBeenCalledTimes(2);
    screen.show();
    screen.onNav!('confirm'); // Enter on some other control: its trailing 'start' must not drop in
    expect(screen.onNav!('start')).toBe(false);
    expect(r.actions.dropIn).toHaveBeenCalledTimes(2);
    expect(screen.onNav!('back')).toBe(true);
    expect(r.actions.back).toHaveBeenCalledTimes(1);
    screen.hide();
    expect(r.frames.size).toBe(0);
  });

  it('persists Trip Intensity and Reduce Flashing and stills the halo', () => {
    const r = rig({ locked: true });
    const screen = createDropInScreen(r.ctx, r.source);
    screen.show();
    const root = fake(screen.el);
    expect(root.one('tr-drop__locked').hidden).toBe(false);
    r.state.locked = false;
    r.tick();
    expect(root.one('tr-drop__locked').hidden).toBe(true);

    expect(saved(r.settings).reduceFlashing).toBe(false); // off unless the player switches it on
    expect(saved(r.settings).tripIntensity).toBe(0.65); // starts vivid and clearly readable, short of the maximum
    expect(r.storage.getItem('stormwake.save.v1')).toBeNull(); // merely showing it writes nothing
    expect(root.classList.contains('is-calm')).toBe(false);
    nav(root.one('tr-reduce')).confirm!();
    expect(saved(r.settings).reduceFlashing).toBe(true);
    expect(r.actions.setReduceFlashing).toHaveBeenLastCalledWith(true);
    expect(root.classList.contains('is-calm')).toBe(true);

    expect(nav(root.one('tr-int')).left!()).toBe(true);
    expect(saved(r.settings).tripIntensity).toBeCloseTo(0.6, 6);
    expect(r.actions.setTripIntensity).toHaveBeenLastCalledWith(0.6);
    const reloaded = new SettingsStore(r.storage);
    expect(saved(reloaded).tripIntensity).toBeCloseTo(0.6, 6);
    expect(saved(reloaded).reduceFlashing).toBe(true);
    expect(root.textContent).toContain('Groovy');
    expect(root.textContent).toContain('Full Ego Death');
  });
});

describe('music controls', () => {
  it('pauses before a dialog, never fails silently from a pad, and filters files', () => {
    const r = rig();
    const { music } = createTripPausePanel(r.ctx, r.source);
    const { builtin, file, mic, mute } = music.buttons;

    vi.stubGlobal('navigator', { userActivation: { isActive: false } });
    nav(file).confirm!();
    expect(log).not.toContain('picker');
    expect(r.actions.prepareAudioDialog).not.toHaveBeenCalled();
    expect(fake(music.el).textContent).toContain(TRIP_COPY.padFile);

    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    log.length = 0;
    fake(file).fire('click');
    expect(log.filter((l) => l !== 'sound')).toEqual(['prepare', 'picker']);
    expect(fake(music.input).parentElement).toBeNull(); // out of reach of UIRoot's post-switch click lock

    const input = fake(music.input);
    input.files = [{ name: 'noise.ogg', type: 'audio/ogg' }];
    input.fire('change');
    expect(r.actions.loadAudioFile).not.toHaveBeenCalled();
    expect(fake(music.el).textContent).toContain(TRIP_COPY.badFile);
    const track = { name: 'mine.wav', type: 'audio/wav' };
    input.files = [track];
    input.fire('change');
    expect(r.actions.loadAudioFile).toHaveBeenCalledWith(track);

    log.length = 0;
    nav(mic).confirm!();
    expect(log.filter((l) => l !== 'sound')).toEqual(['prepare', 'mic']);
    nav(mute).confirm!();
    nav(builtin).confirm!();
    expect(r.actions.toggleMusicMute).toHaveBeenCalledTimes(1);
    expect(r.actions.selectBuiltinAudio).toHaveBeenCalledTimes(1);
    expect(mute.getAttribute('aria-label')).toBe('Mute music');

    r.state.source = 'file';
    r.state.muted = true;
    music.sync();
    expect(file.getAttribute('aria-pressed')).toBe('true');
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(fake(music.el).textContent).toContain(TRIP_COPY.fileNote);

    r.state.micBlocked = TRIP_COPY.micInsecure;
    r.actions.useMicrophone.mockClear();
    nav(mic).confirm!();
    expect(r.actions.useMicrophone).not.toHaveBeenCalled();
    expect(fake(music.el).textContent).toContain(TRIP_COPY.micInsecure);
  });

  it('takes a dropped file while shown and stops the browser opening it', () => {
    const r = rig();
    const strip = createTripStrip(r.ctx, r.source);
    const track = { name: 'drop.mp3', type: 'audio/mpeg' };
    const dataTransfer = { types: ['Files'], files: [track] };
    strip.show();
    expect(fakeDoc.fire('dragover', { dataTransfer }).defaultPrevented).toBe(true);
    expect(fakeDoc.fire('drop', { dataTransfer }).defaultPrevented).toBe(true);
    expect(r.actions.loadAudioFile).toHaveBeenCalledWith(track);
    strip.hide();
    expect(fakeDoc.fire('drop', { dataTransfer }).defaultPrevented).toBe(false);
  });
});

describe('HUD strip', () => {
  it('does not stay on screen: it tucks away, and returns for the pointer at its corner or a new HUD', () => {
    const r = rig();
    const strip = createTripStrip(r.ctx, r.source);
    const root = fake(strip.el);
    Object.assign(root, { getBoundingClientRect: () => ({ left: 32, right: 456, top: 520, bottom: 676, width: 424 }) });
    const tucked = (): boolean => root.classList.contains('is-tucked');
    const run = (seconds: number): void => { for (let i = 0; i < Math.round(seconds * 60); i++) r.tick(); };
    strip.show();
    run(STRIP_INTRO_S - 0.2);
    expect(tucked()).toBe(false);
    run(0.4);
    expect(tucked()).toBe(true);
    fakeDoc.fire('pointermove', { clientX: 900, clientY: 100 });
    expect(tucked(), 'a pointer far away').toBe(true);
    fakeDoc.fire('pointermove', { clientX: 200, clientY: 600 });
    expect(tucked(), 'a pointer on its corner').toBe(false);
    run(STRIP_LINGER_S + 0.2);
    expect(tucked()).toBe(true);
    strip.hide();
    strip.show();
    expect(tucked(), 'the HUD came back').toBe(false);
    // tucked, it takes no clicks, and the spectrum goes with it; a live microphone's ON AIR chip stays
    expect(TRIP_STRIP_CSS).toMatch(/\.tr-strip\.is-tucked \{[^}]*visibility: hidden; pointer-events: none/);
    expect(TRIP_STRIP_CSS).toContain('.tr-hud__bars');
    expect(TRIP_STRIP_CSS).toContain('.tr-chip:not(.is-live)');
  });

  it('gives up focus after every use so Space and arrows only drive', () => {
    const r = rig();
    const strip = createTripStrip(r.ctx, r.source);
    strip.show();
    const root = fake(strip.el);
    const controls = [...root.all('sw-btn'), root.one('tr-int'), root.one('sw-slider')];
    expect(controls.length).toBe(6);
    for (const control of controls) {
      expect(control.fire('mousedown').defaultPrevented).toBe(true);
      for (const type of ['pointerup', 'change', 'pointercancel']) {
        fakeDoc.activeElement = control;
        control.fire(type);
        expect(fakeDoc.activeElement, type).toBeNull();
      }
    }
    fakeDoc.activeElement = fake(strip.music.buttons.mute);
    fake(strip.music.buttons.mute).fire('click');
    expect(fakeDoc.activeElement).toBeNull();
    expect(r.focus).toHaveBeenLastCalledWith(null);

    const outsider = new FakeElement('button');
    fakeDoc.activeElement = outsider;
    fakeDoc.fire('pointerup');
    expect(fakeDoc.activeElement).toBe(outsider);
  });

  it('leaves the pause menu highlight alone when a press has just hidden the strip', () => {
    const r = rig();
    const strip = createTripStrip(r.ctx, r.source);
    strip.show();
    r.actions.prepareAudioDialog.mockImplementation(() => strip.hide()); // the app pauses a solo race
    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    fake(strip.music.buttons.file).fire('click');
    expect(r.focus).not.toHaveBeenCalled();
    expect(log).toContain('picker');
    expect(r.frames.size).toBe(0);
  });
});

describe('trip HUD', () => {
  const layout = (trip: boolean): TrackLayout =>
    (trip ? { trip: { zones: ZONES, speedUnit: 'mph' } } : {}) as unknown as TrackLayout;
  const spline = { mainLength: 5164 } as TrackSpline;

  it('stays hidden on other courses', () => {
    const r = rig();
    const hud = createTripHud(r.ctx, r.source);
    hud.start(layout(false), spline, 'arcade');
    hud.update(createHudModel(), 1 / 60);
    expect(fake(hud.el).hidden).toBe(true);
    expect(fake(hud.el).one('tr-mph').hidden).toBe(true);
    expect(fake(hud.el).one('tr-zone').classList.contains('is-on')).toBe(false);
  });

  it('turns the top-middle readouts see-through in a long flight, when the boat climbs in behind them', () => {
    const r = rig();
    const hud = createTripHud(r.ctx, r.source);
    hud.start(layout(true), spline, 'arcade');
    const flying = (airborne: boolean, airTime: number): boolean => {
      const m = createHudModel();
      Object.assign(m, { airborne, airTime });
      hud.update(m, 1 / 60);
      return fake(hud.el).classList.contains('is-flying');
    };
    expect(flying(true, FLIGHT_CLEAR_AFTER_S - 0.1), 'a hop off a wake').toBe(false);
    expect(flying(true, FLIGHT_CLEAR_AFTER_S + 0.1)).toBe(true);
    expect(flying(false, 0), 'landed').toBe(false);
    expect(TRIP_HUD_CSS).toContain('.sw-hud.is-trip:has(.tr-hud.is-flying) .hA-ccplate');
  });

  it('holds the banner until GO, fades it out, and reads MPH with a live spectrum', () => {
    const r = rig();
    const hud = createTripHud(r.ctx, r.source);
    hud.start(layout(true), spline, 'arcade');
    const root = fake(hud.el);
    const banner = root.one('tr-zone');
    const m = createHudModel();
    Object.assign(m, { phase: 'countdown', countdown: 3, mainS: 90, speedKt: 182, overdriveKt: 200 });
    hud.update(m, 1 / 60);
    expect(banner.classList.contains('is-on')).toBe(false);
    Object.assign(m, { phase: 'racing', countdown: -1 });
    const before = root.one('tr-spectrum').rects;
    hud.update(m, 1 / 60);
    expect(banner.classList.contains('is-on')).toBe(true);
    expect(banner.textContent).toContain('THE MELTING SPILLWAY');
    expect(root.one('tr-mph__num').textContent).toBe('209');
    expect(root.one('tr-spectrum').rects).toBeGreaterThan(before);
    for (let i = 0; i < 200; i++) hud.update(m, 1 / 60);
    expect(banner.classList.contains('is-on')).toBe(false);
    m.mainS = 1301;
    hud.update(m, 1 / 60);
    expect(banner.textContent).toContain('THE MÖBIUS RAPIDS');
  });
});
