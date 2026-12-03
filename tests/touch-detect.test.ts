import { describe, expect, it } from 'vitest';
import { SettingsStore, TOUCH_SIZE_MAX, TOUCH_SIZE_MIN, type StorageLike } from '../src/core/SettingsStore';
import {
  PHONE_RESOLUTION_SCALE, phoneDefaultsPatch, phoneQuality, TABLET_RESOLUTION_SCALE,
} from '../src/ui/touch/defaults';
import {
  classifyDevice, detectTouch, isCoarseDevice, NO_TOUCH_ENV, parseTouchOverride, TouchMode, type TouchEnv,
} from '../src/ui/touch/detect';
import { parseInsetOverride } from '../src/ui/touch/insets';
import { clampTouchSize, formatTouchSize, snapTouchSize } from '../src/ui/touch/config';

const env = (over: Partial<TouchEnv>): TouchEnv => ({ ...NO_TOUCH_ENV, ...over });
const PHONE = env({ coarsePointer: true, noHover: true, maxTouchPoints: 5, screenShortSide: 390, dpr: 3 });
const TABLET = env({ coarsePointer: true, noHover: true, maxTouchPoints: 5, screenShortSide: 820, dpr: 2 });
const LAPTOP_WITH_TOUCH = env({ coarsePointer: false, noHover: false, maxTouchPoints: 10, screenShortSide: 1080 });

describe('?touch= override', () => {
  it('reads 1/0/true/false/on/off and ignores everything else', () => {
    expect(parseTouchOverride('?touch=1')).toBe('on');
    expect(parseTouchOverride('?x=2&touch=true')).toBe('on');
    expect(parseTouchOverride('?touch')).toBe('on');
    expect(parseTouchOverride('?touch=0')).toBe('off');
    expect(parseTouchOverride('?touch=off&debug')).toBe('off');
    expect(parseTouchOverride('?touch=maybe')).toBeNull();
    expect(parseTouchOverride('')).toBeNull();
    expect(parseTouchOverride('?debug=1')).toBeNull();
    expect(parseTouchOverride('?touchy=1')).toBeNull();
  });

  it('the safe-area override takes four non-negative numbers', () => {
    expect(parseInsetOverride('?inset=0,47,21,47')).toEqual({ top: 0, right: 47, bottom: 21, left: 47 });
    expect(parseInsetOverride('?touch=1&inset=10,0,0,0')).toEqual({ top: 10, right: 0, bottom: 0, left: 0 });
    expect(parseInsetOverride('?inset=1,2,3')).toBeNull();
    expect(parseInsetOverride('?inset=a,b,c,d')).toBeNull();
    expect(parseInsetOverride('?inset=-1,0,0,0')).toBeNull();
    expect(parseInsetOverride('?inset=0,0,0,9999')).toBeNull();
  });
});

describe('detection', () => {
  it('a phone or tablet (coarse pointer, or no hover with touch points) is a touch device', () => {
    expect(detectTouch(PHONE, null)).toBe(true);
    expect(detectTouch(TABLET, null)).toBe(true);
    expect(detectTouch(env({ noHover: true, maxTouchPoints: 2 }), null)).toBe(true);
    expect(isCoarseDevice(env({ noHover: true, maxTouchPoints: 0 }))).toBe(false);
  });

  it('a desktop or a laptop with a touch screen is not, until a touch happens', () => {
    expect(detectTouch(NO_TOUCH_ENV, null)).toBe(false);
    expect(detectTouch(LAPTOP_WITH_TOUCH, null)).toBe(false);
  });

  it('the override wins both ways', () => {
    expect(detectTouch(NO_TOUCH_ENV, 'on')).toBe(true);
    expect(detectTouch(PHONE, 'off')).toBe(false);
  });

  it('classifies phone, tablet and desktop by the short side of the screen', () => {
    expect(classifyDevice(PHONE)).toBe('phone');
    expect(classifyDevice(env({ ...PHONE, screenShortSide: 600 }))).toBe('phone');
    expect(classifyDevice(env({ ...PHONE, screenShortSide: 601 }))).toBe('tablet');
    expect(classifyDevice(TABLET)).toBe('tablet');
    expect(classifyDevice(NO_TOUCH_ENV)).toBe('desktop');
    expect(classifyDevice(LAPTOP_WITH_TOUCH)).toBe('desktop');
  });
});

describe('TouchMode', () => {
  it('a touch screen on a laptop switches on at the first real touch and off again at the next mouse move or key', () => {
    const m = new TouchMode(LAPTOP_WITH_TOUCH, null, { learnFromTouch: true }); // opt-in: the game does not ask for it
    const seen: boolean[] = [];
    m.onChange((on) => seen.push(on));
    expect(m.active).toBe(false);
    m.notePointer('mouse');
    expect(m.active).toBe(false);
    m.notePointer('touch');
    expect(m.active).toBe(true);
    m.notePointer('touch');
    m.notePointer('pen');
    expect(m.active).toBe(false);
    m.noteTouch();
    m.noteKey();
    expect(m.active).toBe(false);
    expect(seen).toEqual([true, false, true, false]);
  });

  it('a phone stays in touch mode whatever else is used (a Bluetooth mouse or keyboard)', () => {
    const m = new TouchMode(PHONE, null);
    m.notePointer('mouse');
    m.noteKey();
    expect(m.active).toBe(true);
    expect(m.coarse).toBe(true);
  });

  it('?touch=1 stays on; ?touch=0 stays off even under real touches', () => {
    const on = new TouchMode(NO_TOUCH_ENV, 'on');
    on.noteKey();
    on.notePointer('mouse');
    expect(on.active).toBe(true);
    const off = new TouchMode(PHONE, 'off');
    off.notePointer('touch');
    expect(off.active).toBe(false);
  });

  it('unsubscribes', () => {
    const m = new TouchMode(LAPTOP_WITH_TOUCH, null, { learnFromTouch: true });
    let n = 0;
    const off = m.onChange(() => { n++; });
    m.noteTouch();
    off();
    m.noteKey();
    expect(n).toBe(1);
  });
});

describe('phone performance defaults', () => {
  const fresh = { quality: 'high' as const, resolutionScale: 1, phoneDefaults: false };

  it('a desktop is never touched', () => {
    expect(phoneDefaultsPatch(fresh, NO_TOUCH_ENV)).toBeNull();
    expect(phoneDefaultsPatch(fresh, LAPTOP_WITH_TOUCH)).toBeNull();
  });

  it('a phone with no saved choice starts on LOW (MEDIUM only where the browser reports a strong device) and a lower resolution', () => {
    const p = phoneDefaultsPatch(fresh, PHONE)!;
    expect(p.quality).toBe('low');
    expect(p.resolutionScale).toBe(PHONE_RESOLUTION_SCALE.low);
    expect(p.phoneDefaults).toBe(true);
    const strong = env({ ...PHONE, deviceMemory: 8, cores: 8 });
    expect(phoneQuality(strong)).toBe('medium');
    expect(phoneDefaultsPatch(fresh, strong)!.quality).toBe('medium');
    expect(phoneDefaultsPatch(fresh, strong)!.resolutionScale).toBe(PHONE_RESOLUTION_SCALE.medium);
    expect(phoneQuality(env({ ...PHONE, deviceMemory: 8, cores: 4 }))).toBe('low');
    expect(phoneQuality(env({ ...PHONE, deviceMemory: 4, cores: 8 }))).toBe('low');
  });

  it('a tablet starts on MEDIUM', () => {
    const p = phoneDefaultsPatch(fresh, TABLET)!;
    expect(p.quality).toBe('medium');
    expect(p.resolutionScale).toBe(TABLET_RESOLUTION_SCALE);
  });

  it('it never overrules a choice: a saved low or medium and a resolution other than 1 stay', () => {
    expect(phoneDefaultsPatch({ ...fresh, quality: 'medium' }, PHONE)!.quality).toBeUndefined();
    expect(phoneDefaultsPatch({ ...fresh, quality: 'low', resolutionScale: 0.9 }, PHONE)).toEqual({ phoneDefaults: true });
    expect(phoneDefaultsPatch({ ...fresh, resolutionScale: 0.7 }, PHONE)!.resolutionScale).toBeUndefined();
  });

  it('it runs once: the mark is saved, so choosing HIGH on a phone later sticks', () => {
    const disk = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => { disk.set(k, v); } };
    const s1 = new SettingsStore(storage);
    const patch = phoneDefaultsPatch(s1.settings, PHONE)!;
    s1.update(patch);
    expect(s1.settings.quality).toBe('low');
    const s2 = new SettingsStore(storage);
    expect(s2.settings.quality).toBe('low');
    expect(s2.settings.phoneDefaults).toBe(true);
    expect(phoneDefaultsPatch(s2.settings, PHONE)).toBeNull();
    s2.update({ quality: 'high', resolutionScale: 1 });
    const s3 = new SettingsStore(storage);
    expect(s3.settings.quality).toBe('high');
    expect(phoneDefaultsPatch(s3.settings, PHONE)).toBeNull();
  });
});

describe('touch settings in the save', () => {
  const KEY = 'stormwake.save.v1';
  const load = (settings: unknown): SettingsStore =>
    new SettingsStore({ getItem: (k) => (k === KEY ? JSON.stringify({ settings }) : null), setItem: () => undefined });

  it('an old save without any touch field loads with the defaults', () => {
    const s = load({ quality: 'medium', rumble: false, volumes: { master: 0.5 } }).settings;
    expect(s.quality).toBe('medium');
    expect(s.rumble).toBe(false);
    expect([s.touchSize, s.touchAutoThrottle, s.touchTilt, s.touchHidden, s.touchMirror, s.phoneDefaults]).toEqual([1, true, false, false, false, false]);
  });

  it('bad values fall back one by one and a good size is clamped', () => {
    const s = load({ touchSize: 'big', touchAutoThrottle: 1, touchTilt: 'yes', touchHidden: null, touchMirror: {}, phoneDefaults: 'x' }).settings;
    expect([s.touchSize, s.touchAutoThrottle, s.touchTilt, s.touchHidden, s.touchMirror, s.phoneDefaults]).toEqual([1, true, false, false, false, false]);
    expect(load({ touchSize: 9 }).settings.touchSize).toBe(TOUCH_SIZE_MAX);
    expect(load({ touchSize: 0.01 }).settings.touchSize).toBe(TOUCH_SIZE_MIN);
    expect(load({ touchSize: 1.2, touchAutoThrottle: false, touchTilt: true, touchHidden: true, touchMirror: true }).settings)
      .toMatchObject({ touchSize: 1.2, touchAutoThrottle: false, touchTilt: true, touchHidden: true, touchMirror: true });
  });

  it('what is written reads back', () => {
    const disk = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => { disk.set(k, v); } };
    new SettingsStore(storage).update({ touchSize: 1.35, touchAutoThrottle: false, touchMirror: true });
    expect(new SettingsStore(storage).settings).toMatchObject({ touchSize: 1.35, touchAutoThrottle: false, touchMirror: true });
  });

  it('the size helpers snap to the slider steps', () => {
    expect(clampTouchSize(undefined)).toBe(1);
    expect(clampTouchSize(NaN)).toBe(1);
    expect(snapTouchSize(1.0499999)).toBe(1.05);
    expect(formatTouchSize(1.25)).toBe('125%');
    expect(formatTouchSize(0)).toBe('70%');
  });
});
