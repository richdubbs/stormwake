import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import {
  AIR_PITCH_UP_SIGN, brakeCurve, createInputManager, KEY_THROTTLE_FALL_S, KEY_THROTTLE_INITIAL, KEY_THROTTLE_RISE_S,
  mergeMaxMagnitude, pitchCurve, rampToward, rescaleDeadzone, smoothAxis, steerCurve, throttleCurve,
  type InputContext, type InputManager,
} from '../src/core/InputManager';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import { FIXED_DT, KT, MAX_FUEL, type BoatId, type BoatInput, type BoatState, type UINav } from '../src/core/types';
import { createFlatLayout, createRig, FLAT_WAVES } from '../src/physics/testing';

// ───────────────────────────── harness: a fake Window, frames and pads ─────────────────────────────

type Handler = (e: unknown) => void;
interface KeyInit {
  code?: string; timeStamp?: number; repeat?: boolean; shiftKey?: boolean; ctrlKey?: boolean;
  altKey?: boolean; metaKey?: boolean; target?: unknown;
}
interface FakeEvent extends KeyInit { defaultPrevented: boolean; preventDefault(): void }
interface FakePad {
  index: number; connected: boolean; mapping: string;
  buttons: Array<{ pressed: boolean; value: number }>; axes: number[];
  vibrationActuator?: { playEffect?: (type: string, p: Record<string, number>) => unknown; reset?: () => unknown } | null;
  hapticActuators?: Array<{ pulse: (v: number, ms: number) => unknown }>;
}
const makePad = (over: Partial<FakePad> = {}): FakePad => ({
  index: 0, connected: true, mapping: 'standard',
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0], ...over,
});
const setBtn = (p: FakePad, i: number, v: number | boolean): void => {
  const value = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  p.buttons[i] = { pressed: value > 0.5, value };
};

const STEP_MS = 1000 / 120;

function harness(context: InputContext | null = 'drive', opts: { document?: boolean } = {}) {
  const bus = new EventBus();
  const winL = new Map<string, Set<Handler>>();
  const docL = new Map<string, Set<Handler>>();
  const reg = (m: Map<string, Set<Handler>>) => ({
    addEventListener: (type: string, fn: Handler) => {
      let s = m.get(type);
      if (!s) m.set(type, (s = new Set()));
      s.add(fn);
    },
    removeEventListener: (type: string, fn: Handler) => { m.get(type)?.delete(fn); },
  });
  const doc = { hidden: false, visibilityState: 'visible', ...reg(docL) };
  let pads: Array<FakePad | null> = [];
  const win = {
    ...reg(winL),
    navigator: { getGamepads: () => pads },
    ...(opts.document === false ? {} : { document: doc }),
  };
  let clock = 0;
  const im: InputManager = createInputManager(bus, win as unknown as Window, { now: () => clock });
  if (context) im.setContext(context);

  const fire = (type: string, init: KeyInit = {}, from: 'win' | 'doc' = 'win'): FakeEvent => {
    const e: FakeEvent = {
      repeat: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...init,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
    };
    for (const fn of [...(from === 'win' ? winL : docL).get(type) ?? []]) fn(e);
    return e;
  };
  const key = (kind: 'down' | 'up', code: string, ts = clock, extra: KeyInit = {}): FakeEvent =>
    fire(kind === 'down' ? 'keydown' : 'keyup', { code, timeStamp: ts, ...extra });
  const poll = (ms: number, airborne = false): void => { im.poll(ms / 1000, airborne); };
  const snap = (b: BoatInput): BoatInput => ({ ...b });
  /** One rendered frame: poll, N fixed steps that each read `boat`, endFrame(N). */
  const frame = (ms: number, airborne = false, steps = Math.round(ms / STEP_MS)): BoatInput[] => {
    poll(ms, airborne);
    const out: BoatInput[] = [];
    for (let i = 0; i < steps; i++) out.push(snap(im.boat));
    im.endFrame(steps);
    clock += ms;
    return out;
  };
  const listenerCount = (): number => {
    let n = 0;
    for (const s of winL.values()) n += s.size;
    for (const s of docL.values()) n += s.size;
    return n;
  };
  return {
    bus, im, win, doc, fire, key, poll, frame, listenerCount,
    setPads: (p: Array<FakePad | null>) => { pads = p; },
    setClock: (t: number) => { clock = t; },
    navNow: (): UINav[] => [...im.actions.nav],
  };
}

const fakeBoat = (over: Record<string, unknown> = {}): BoatState => ({
  id: 0, spec: { baseKt: 140 }, speed: 0, wetness: 0, immersion: 1, airborne: false, overdrive: false,
  frozen: false, finished: false, ...over,
}) as unknown as BoatState;

// ───────────────────────────── curves ─────────────────────────────

describe('response curves', () => {
  it('throttle is x^1.25 on 0..1 and clamps', () => {
    expect(throttleCurve(0)).toBe(0);
    expect(throttleCurve(1)).toBe(1);
    expect(throttleCurve(0.5)).toBeCloseTo(Math.pow(0.5, 1.25), 12);
    expect(throttleCurve(-1)).toBe(0);
    expect(throttleCurve(7)).toBe(1);
    let prev = -1;
    for (let x = 0; x <= 1; x += 0.05) { const y = throttleCurve(x); expect(y).toBeGreaterThanOrEqual(prev); prev = y; }
  });

  it('brake is linear with a small deadzone', () => {
    expect(brakeCurve(0.02)).toBe(0);
    expect(brakeCurve(1)).toBe(1);
    expect(brakeCurve(0.52)).toBeCloseTo(0.5, 12);
    expect(brakeCurve(0.3) - brakeCurve(0.2)).toBeCloseTo(brakeCurve(0.7) - brakeCurve(0.6), 12);
  });

  it('steer: deadzone 0.08 rescaled, continuous from zero, symmetric, |x|^1.65', () => {
    expect(steerCurve(0)).toBe(0);
    expect(steerCurve(0.08)).toBe(0);
    expect(steerCurve(-0.05)).toBe(0);
    expect(steerCurve(0.0801)).toBeLessThan(1e-5);
    expect(steerCurve(1)).toBe(1);
    expect(steerCurve(-1)).toBe(-1);
    expect(steerCurve(-0.5)).toBeCloseTo(-steerCurve(0.5), 12);
    const r = rescaleDeadzone(0.5, 0.08);
    expect(r).toBeCloseTo((0.5 - 0.08) / 0.92, 12);
    expect(steerCurve(0.5)).toBeCloseTo(Math.pow(r, 1.65), 12);
    expect(steerCurve(3)).toBe(1);
    let prev = -2;
    for (let x = -1; x <= 1; x += 0.02) { const y = steerCurve(x); expect(y).toBeGreaterThanOrEqual(prev); prev = y; }
    expect(pitchCurve(0.4)).toBe(steerCurve(0.4));
  });

  it('smoothing is a 45 ms exponential: frame-rate independent and never overshoots', () => {
    expect(smoothAxis(0, 1, 0.045)).toBeCloseTo(1 - Math.exp(-1), 9);
    expect(smoothAxis(0.3, 1, 0)).toBe(0.3);
    expect(smoothAxis(0.3, 1, -1)).toBe(0.3);
    let a = 0;
    for (let i = 0; i < 6; i++) a = smoothAxis(a, 1, 0.01);
    expect(a).toBeCloseTo(smoothAxis(0, 1, 0.06), 12);
    let b = 0;
    for (let i = 0; i < 200; i++) { b = smoothAxis(b, 1, 1 / 240); expect(b).toBeLessThanOrEqual(1); }
    let c = 1;
    for (let i = 0; i < 200; i++) c = smoothAxis(c, 0, 1 / 60);
    expect(c).toBe(0);
  });

  it('ramps and merges', () => {
    expect(rampToward(0, 1, 0.04, 0.08, 0.05)).toBeCloseTo(0.5, 12);
    expect(rampToward(0.9, 1, 1, 0.08, 0.05)).toBe(1);
    expect(rampToward(1, 0, 0.025, 0.08, 0.05)).toBeCloseTo(0.5, 12);
    expect(mergeMaxMagnitude(0.3, -0.6)).toBe(-0.6);
    expect(mergeMaxMagnitude(-0.7, 0.2)).toBe(-0.7);
  });
});

// ───────────────────────────── keyboard bindings ─────────────────────────────

describe('keyboard bindings (drive)', () => {
  it('digital throttle bites at once: the first poll is already >= 0.5 linear, full power within ~50 ms', () => {
    expect(KEY_THROTTLE_INITIAL).toBeGreaterThanOrEqual(0.5);
    for (const dt of [1, 5, 8, 16, 33]) {
      const h = harness();
      h.key('down', 'KeyW');
      h.poll(dt);
      expect(h.im.boat.throttle, `first poll at ${dt} ms`).toBeGreaterThanOrEqual(throttleCurve(0.5) - 1e-12);
      expect(h.im.boat.throttle).toBeCloseTo(throttleCurve(Math.min(1, KEY_THROTTLE_INITIAL + dt / 1000 / KEY_THROTTLE_RISE_S)), 9);
    }
    // five 60 fps frames: >= 0.42 on the very first, 1.0 by the second
    const h = harness();
    h.key('down', 'KeyW');
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) seen.push(h.frame(16)[0]!.throttle);
    expect(seen[0]).toBeGreaterThanOrEqual(0.42);
    expect(seen[1]).toBe(1);
    // ~50 ms of 8 ms frames
    const g = harness();
    g.key('down', 'KeyW');
    let t = 0;
    while (g.frame(8)[0]!.throttle < 1) t += 8;
    expect(t).toBeLessThanOrEqual(24);
  });

  it('digital throttle releases over 50 ms, and a re-press while it is fading bites again', () => {
    const h = harness();
    h.key('down', 'KeyW');
    for (let i = 0; i < 5; i++) h.frame(16);
    h.key('up', 'KeyW');
    h.poll(25);
    expect(h.im.boat.throttle).toBeCloseTo(throttleCurve(1 - 0.025 / KEY_THROTTLE_FALL_S), 9);
    h.im.endFrame();
    h.key('down', 'KeyW');
    h.poll(1);
    expect(h.im.boat.throttle).toBeGreaterThanOrEqual(throttleCurve(KEY_THROTTLE_INITIAL) - 1e-12);
    h.im.endFrame();
    h.key('up', 'KeyW');
    h.poll(100);
    expect(h.im.boat.throttle).toBe(0);
  });

  it('a 5 ms throttle tap is latched and still bites >= 0.42 for the next frame, then fades out within a few frames', () => {
    for (const ms of [8, 16, 33]) {
      const h = harness();
      h.frame(ms);
      h.key('down', 'KeyW', ms * 0.2);
      h.key('up', 'KeyW', ms * 0.2 + 5);
      const f = h.frame(ms, false, 4);
      for (const step of f) expect(step.throttle, `${ms} ms frame`).toBeGreaterThanOrEqual(throttleCurve(0.5) - 1e-12);
      let frames = 0;
      while (h.frame(ms)[0]!.throttle > 0 && frames < 10) frames++;
      expect((frames + 1) * ms).toBeLessThanOrEqual(KEY_THROTTLE_FALL_S * 1000 + ms); // gone within the 50 ms fall
    }
  });

  it('W and ArrowUp, S and ArrowDown, A/D and arrows are alternates', () => {
    for (const [code, field, sign] of [
      ['ArrowUp', 'throttle', 1], ['KeyS', 'brake', 1], ['ArrowDown', 'brake', 1], ['KeyD', 'steer', 1],
      ['ArrowRight', 'steer', 1], ['KeyA', 'steer', -1], ['ArrowLeft', 'steer', -1],
    ] as const) {
      const h = harness();
      h.key('down', code);
      for (let i = 0; i < 20; i++) h.frame(16);
      expect(h.im.boat[field] * sign, code).toBeGreaterThan(0.99);
    }
  });

  it('opposite steering keys cancel; steer smooths with a 45 ms time constant', () => {
    const h = harness();
    h.key('down', 'KeyD');
    h.poll(45);
    expect(h.im.boat.steer).toBeCloseTo(1 - Math.exp(-1), 6);
    h.im.endFrame();
    h.key('down', 'KeyA');
    for (let i = 0; i < 30; i++) h.frame(16);
    expect(Math.abs(h.im.boat.steer)).toBeLessThan(1e-6);
    h.key('up', 'KeyD');
    for (let i = 0; i < 30; i++) h.frame(16);
    expect(h.im.boat.steer).toBeLessThan(-0.99);
  });

  it('steer smoothing does not depend on the frame rate', () => {
    const a = harness(), b = harness();
    a.key('down', 'KeyD');
    b.key('down', 'KeyD');
    for (let i = 0; i < 3; i++) a.frame(15);
    b.frame(45);
    expect(a.im.boat.steer).toBeCloseTo(b.im.boat.steer, 9);
  });

  it('air pitch: W/Up = bow up, S/Down = bow down (one named sign); steering still works in the air', () => {
    const up = harness(), dn = harness(), ground = harness();
    up.frame(16, true); // already flying when the keys go down (one held at take-off does not pitch: see below)
    dn.frame(16, true);
    up.key('down', 'KeyW');
    up.key('down', 'KeyD');
    dn.key('down', 'ArrowDown');
    ground.key('down', 'KeyW');
    for (let i = 0; i < 20; i++) { up.frame(16, true); dn.frame(16, true); ground.frame(16, false); }
    expect(up.im.boat.pitch * AIR_PITCH_UP_SIGN).toBeGreaterThan(0.99);
    expect(dn.im.boat.pitch * AIR_PITCH_UP_SIGN).toBeLessThan(-0.99);
    expect(ground.im.boat.pitch).toBe(0);
    expect(up.im.boat.steer).toBeGreaterThan(0.99);
    expect(up.im.boat.throttle).toBeGreaterThan(0.99); // W still drives the throttle in the air
    for (let i = 0; i < 30; i++) up.frame(16, false);
    expect(up.im.boat.pitch).toBe(0);
  });

  it('overdrive: Shift (either) / J / ControlRight; vault: Space / K', () => {
    for (const code of ['ShiftLeft', 'ShiftRight', 'KeyJ', 'ControlRight']) {
      const h = harness();
      h.key('down', code, 0, code === 'ControlRight' ? { ctrlKey: true } : {});
      expect(h.frame(16)[0]!.boost, code).toBe(true);
      expect(h.im.boat.jump).toBe(false);
      h.key('up', code);
      expect(h.frame(16)[0]!.boost, code).toBe(false);
    }
    for (const code of ['Space', 'KeyK']) {
      const h = harness();
      h.key('down', code);
      const f = h.frame(16);
      expect(f[0]!.jump, code).toBe(true);
      expect(f[0]!.boost).toBe(false);
    }
  });

  it('reset is set on the press edge and stays set until the simulation clears it', () => {
    const h = harness();
    h.key('down', 'KeyR');
    h.frame(16);
    expect(h.im.boat.reset).toBe(true);
    h.frame(16);
    h.frame(16, false, 0);
    expect(h.im.boat.reset).toBe(true); // the manager never clears it by itself
    h.im.boat.reset = false; // the Simulation consumes it
    h.frame(16);
    expect(h.im.boat.reset).toBe(false); // the key is still down: no new edge
    h.key('up', 'KeyR');
    h.key('down', 'KeyR');
    h.frame(16);
    expect(h.im.boat.reset).toBe(true);
    h.im.setContext('menu');
    expect(h.im.boat.reset).toBe(false); // leaving 'drive' drops a pending reset
  });

  it('camera toggle and pause are one-shot edges; look-back is held', () => {
    const h = harness();
    h.key('down', 'KeyC');
    h.key('down', 'KeyP');
    h.key('down', 'KeyV');
    h.poll(16);
    expect(h.im.actions.cameraToggle).toBe(true);
    expect(h.im.actions.pause).toBe(true);
    expect(h.im.actions.lookBack).toBe(true);
    h.im.endFrame();
    expect(h.im.actions.cameraToggle).toBe(false);
    h.poll(16);
    expect(h.im.actions.cameraToggle).toBe(false);
    expect(h.im.actions.pause).toBe(false);
    expect(h.im.actions.lookBack).toBe(true);
    h.im.endFrame();
    h.key('up', 'KeyV');
    h.poll(16);
    expect(h.im.actions.lookBack).toBe(false);
    h.im.endFrame();
    h.key('down', 'KeyQ');
    h.poll(16);
    expect(h.im.actions.lookBack).toBe(true);
    h.im.endFrame();
    h.key('up', 'KeyQ');
    h.key('up', 'KeyP');
    h.im.endFrame();
    h.key('down', 'Escape'); // the alternate key makes the same edge once the first is up
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
  });

  it('OS auto-repeat keydowns do not create new edges', () => {
    const h = harness();
    h.key('down', 'KeyC');
    h.poll(16);
    expect(h.im.actions.cameraToggle).toBe(true);
    h.im.endFrame();
    let toggles = 0;
    for (let i = 0; i < 10; i++) {
      h.key('down', 'KeyC', 0, { repeat: true });
      h.poll(16);
      if (h.im.actions.cameraToggle) toggles++;
      h.im.endFrame();
    }
    expect(toggles).toBe(0);
  });

  it('ignores Ctrl/Alt/Meta chords (Ctrl+R still reloads) but ControlRight boost keeps W working', () => {
    const h = harness();
    const reload = h.key('down', 'KeyR', 0, { ctrlKey: true });
    expect(reload.defaultPrevented).toBe(false);
    h.key('down', 'KeyW', 0, { altKey: true });
    h.key('down', 'KeyS', 0, { metaKey: true });
    h.key('down', 'KeyC', 0, { ctrlKey: true });
    h.frame(16);
    expect(h.im.boat.reset).toBe(false);
    expect(h.im.boat.throttle).toBe(0);
    expect(h.im.boat.brake).toBe(0);
    expect(h.im.actions.cameraToggle).toBe(false);

    const h2 = harness();
    h2.key('down', 'ControlRight', 0, { ctrlKey: true });
    h2.key('down', 'KeyW', 0, { ctrlKey: true });
    h2.key('down', 'KeyD', 0, { ctrlKey: true });
    for (let i = 0; i < 10; i++) h2.frame(16);
    expect(h2.im.boat.boost).toBe(true);
    expect(h2.im.boat.throttle).toBeGreaterThan(0.9);
    expect(h2.im.boat.steer).toBeGreaterThan(0.9);
  });

  it('preventDefault only on consumed bound keys, never on F-keys, chords or unbound keys', () => {
    const h = harness();
    for (const code of ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW']) {
      expect(h.key('down', code).defaultPrevented, code).toBe(true);
      expect(h.key('up', code).defaultPrevented, `${code} up`).toBe(true);
    }
    for (const code of ['F5', 'F11', 'F12', 'KeyZ', 'Tab', 'KeyE', 'Enter']) {
      expect(h.key('down', code).defaultPrevented, code).toBe(false);
      expect(h.key('up', code).defaultPrevented, `${code} up`).toBe(false);
    }
    // keyup of a key whose keydown was ignored is not prevented either
    h.key('down', 'KeyR', 0, { ctrlKey: true });
    expect(h.key('up', 'KeyR').defaultPrevented).toBe(false);
    // repeats of a consumed key keep being prevented (no scrolling while Space is held)
    h.key('down', 'Space');
    expect(h.key('down', 'Space', 0, { repeat: true }).defaultPrevented).toBe(true);
  });

  it('ignores the auto-repeat of a key pressed in a text field until it is released', () => {
    const h = harness('menu');
    const field = { tagName: 'INPUT', type: 'text' };
    h.key('down', 'Enter', 0, { target: field }); // Enter commits and blurs the field...
    h.key('down', 'Enter', 30, { repeat: true }); // ...and its repeats now target the page
    h.frame(16);
    expect(h.navNow()).toEqual([]);
    expect(h.im.actions.anyPressed).toBe(false);
    h.key('up', 'Enter', 60);
    h.key('down', 'Enter', 90); // a fresh press works as before
    h.poll(16);
    expect(h.navNow()).toEqual(['confirm', 'start']);
  });

  it('keeps the UI hotkeys O and G out of "any key" (the title would start the game)', () => {
    for (const code of ['KeyO', 'KeyG']) {
      const h = harness('menu');
      h.key('down', code, 1);
      h.poll(16);
      expect(h.im.actions.anyPressed, code).toBe(false);
      expect(h.navNow(), code).toEqual([]);
    }
  });

  it('does not steal keys typed into text fields (but does for sliders and buttons)', () => {
    const h = harness();
    const e = h.key('down', 'KeyW', 0, { target: { tagName: 'INPUT', type: 'text' } });
    expect(e.defaultPrevented).toBe(false);
    h.key('down', 'KeyS', 0, { target: { tagName: 'TEXTAREA' } });
    h.frame(16);
    expect(h.im.boat.throttle).toBe(0);
    expect(h.im.boat.brake).toBe(0);
    expect(h.key('down', 'KeyD', 0, { target: { tagName: 'INPUT', type: 'range' } }).defaultPrevented).toBe(true);
    expect(h.key('down', 'Space', 0, { target: { tagName: 'BUTTON' } }).defaultPrevented).toBe(true);
  });
});

// ───────────────────────────── air pitch vs. the throttle / brake keys ─────────────────────────────

describe('keys already held at take-off do not pitch the boat', () => {
  const settle = (h: ReturnType<typeof harness>, airborne: boolean): void => {
    for (let i = 0; i < 20; i++) h.frame(16, airborne);
  };
  const up = (h: ReturnType<typeof harness>): number => h.im.boat.pitch * AIR_PITCH_UP_SIGN;

  it('W (or ArrowUp) held through take-off is throttle only; releasing and pressing it again in the air pitches', () => {
    for (const code of ['KeyW', 'ArrowUp']) {
      const h = harness();
      h.key('down', code);
      settle(h, false);
      for (let i = 0; i < 40; i++) {
        h.frame(16, true);
        expect(h.im.boat.pitch, code).toBe(0);
        expect(h.im.boat.throttle, code).toBe(1);
      }
      h.key('up', code);
      settle(h, true);
      expect(h.im.boat.pitch, code).toBe(0);
      h.key('down', code);
      settle(h, true);
      expect(up(h), code).toBeGreaterThan(0.99);
    }
  });

  it('the same goes for a brake key held at take-off', () => {
    const h = harness();
    h.key('down', 'KeyS');
    settle(h, false);
    settle(h, true);
    expect(h.im.boat.pitch).toBe(0);
    expect(h.im.boat.brake).toBe(1);
    h.key('up', 'KeyS');
    h.key('down', 'KeyS'); // released and pressed again between two polls
    settle(h, true);
    expect(up(h)).toBeLessThan(-0.99);
  });

  it('a fresh mid-air press works while the held throttle key stays ignored (no cancelling out)', () => {
    const h = harness();
    h.key('down', 'KeyW');
    settle(h, false);
    settle(h, true);
    h.key('down', 'KeyS');
    settle(h, true);
    expect(up(h)).toBeLessThan(-0.99);
    h.key('up', 'KeyS');
    h.key('down', 'ArrowUp'); // the other bow-up key is a fresh press of its own
    settle(h, true);
    expect(up(h)).toBeGreaterThan(0.99);
  });

  it('every new take-off starts over: a key that trimmed one flight and is held into the next is ignored again', () => {
    const h = harness();
    settle(h, true);
    h.key('down', 'KeyW'); // fresh press in flight one
    settle(h, true);
    expect(up(h)).toBeGreaterThan(0.99);
    settle(h, false);
    settle(h, true);
    expect(h.im.boat.pitch).toBe(0);
  });

  it('OS auto-repeat of the held key is not a fresh press', () => {
    const h = harness();
    h.key('down', 'KeyW');
    settle(h, false);
    for (let i = 0; i < 20; i++) {
      h.key('down', 'KeyW', 0, { repeat: true });
      h.frame(16, true);
    }
    expect(h.im.boat.pitch).toBe(0);
  });

  it('a pause in mid-air changes nothing: a held key stays ignored, a trimming key keeps trimming', () => {
    for (const fresh of [false, true]) {
      const h = harness();
      if (!fresh) h.key('down', 'KeyW');
      settle(h, false);
      settle(h, true);
      if (fresh) h.key('down', 'KeyW');
      settle(h, true);
      h.im.setContext('menu');
      settle(h, true);
      h.im.setContext('drive');
      settle(h, true);
      if (fresh) expect(up(h)).toBeGreaterThan(0.99);
      else expect(h.im.boat.pitch).toBe(0);
    }
  });

  it('the pad is unaffected: a stick already pushed at take-off trims at once', () => {
    const h = harness();
    const pad = makePad();
    h.setPads([pad]);
    pad.axes = [0, -1, 0, 0];
    settle(h, false);
    settle(h, true);
    expect(up(h)).toBeGreaterThan(0.99);
  });

  /** Real InputManager + real simulation on flat water: keyboard throttle held, Surge Vaults with Space. */
  function vaultLandings(boat: BoatId, liftThrottleInAir: boolean, vaults = 6): number[] {
    const h = harness();
    const rig = createRig({ layout: createFlatLayout(16000, 90), waves: FLAT_WAVES, boats: [boat] });
    const player = rig.boats[0]!;
    rig.inputs[0] = h.im.boat;
    const grades: number[] = [];
    rig.bus.on('land', (e) => { if (e.boat === 0) grades.push(e.value); });
    const frame = (): void => {
      h.poll(1000 / 60, player.airborne);
      for (let i = 0; i < 2; i++) rig.sim.step(rig.inputs, FIXED_DT);
      h.im.endFrame(2);
    };
    const seconds = (s: number): void => { for (let i = 0; i < Math.round(s * 60); i++) frame(); };
    h.key('down', 'KeyW');
    seconds(12);
    expect(player.speed, 'at speed').toBeGreaterThan(BOAT_BY_ID[boat].baseKt * KT * 0.9);
    const results: number[] = [];
    for (let n = 0; n < vaults; n++) {
      player.fuel = MAX_FUEL;
      const before = grades.length;
      h.key('down', 'Space');
      seconds(0.35);
      h.key('up', 'Space');
      let lifted = false;
      for (let i = 0; i < 240 && grades.length === before; i++) {
        frame();
        if (liftThrottleInAir && !lifted && player.airborne) { lifted = true; h.key('up', 'KeyW'); }
      }
      expect(grades.length, `vault ${n} landed`).toBeGreaterThan(before);
      results.push(grades[before]!);
      if (lifted) h.key('down', 'KeyW');
      seconds(3);
    }
    return results;
  }

  for (const boat of ['valkyrie', 'trident'] as BoatId[]) {
    it(`${boat}: holding W through a Surge Vault lands as cleanly as lifting off it (no bow-up belly-flop)`, { timeout: 60000 }, () => {
      const clean = (g: number[]): number => g.filter((x) => x === 0).length;
      const lifted = vaultLandings(boat, true);
      const held = vaultLandings(boat, false);
      expect(clean(lifted), `lifted: ${lifted.join()}`).toBeGreaterThanOrEqual(5);
      expect(clean(held), `held: ${held.join()}`).toBeGreaterThanOrEqual(5);
    });
  }
});

// ───────────────────────────── edge handling ─────────────────────────────

describe('sub-frame taps are never lost', () => {
  // steer (45 ms smoothing) and throttle (50 ms release fall) fade rather than switch off: they only get the "shown" half
  const sim: Array<[string, string, (b: BoatInput) => boolean, boolean]> = [
    ['boost', 'ShiftLeft', (b) => b.boost, true],
    ['jump', 'Space', (b) => b.jump, true],
    ['brake', 'KeyS', (b) => b.brake > 0, true],
    ['throttle', 'KeyW', (b) => b.throttle > 0, false],
    ['steer right', 'KeyD', (b) => b.steer > 0, false],
    ['reset', 'KeyR', (b) => b.reset, true],
  ];
  for (const ms of [8, 16, 33, 80]) {
    for (const [name, code, pred, switchesOff] of sim) {
      it(`${name}: a 5 ms tap inside a ${ms} ms interval shows for every step of the next frame only`, () => {
        const h = harness();
        h.frame(ms);
        h.key('down', code, ms * 0.2);
        h.key('up', code, ms * 0.2 + 5);
        const f1 = h.frame(ms, false, 6);
        expect(f1.length).toBe(6);
        for (const s of f1) expect(pred(s), `${name} step`).toBe(true);
        h.im.boat.reset = false;
        if (!switchesOff) return;
        const f2 = h.frame(ms, false, 6);
        for (const s of f2) expect(pred(s), `${name} next frame`).toBe(false);
      });
    }
  }

  it('camera toggle and pause from a sub-frame tap show for exactly one frame', () => {
    for (const [code, field] of [['KeyC', 'cameraToggle'], ['KeyP', 'pause'], ['Escape', 'pause']] as const) {
      const h = harness();
      h.key('down', code, 1);
      h.key('up', code, 6);
      h.poll(16);
      expect(h.im.actions[field], code).toBe(true);
      h.im.endFrame(2);
      expect(h.im.actions[field]).toBe(false);
      h.poll(16);
      expect(h.im.actions[field]).toBe(false);
    }
  });

  it('a tap that lands after poll (before endFrame) is kept for the next frame', () => {
    const h = harness();
    h.poll(16);
    h.key('down', 'Space', 1);
    h.key('up', 'Space', 3);
    h.im.endFrame(2);
    expect(h.frame(16)[0]!.jump).toBe(true);
    expect(h.frame(16)[0]!.jump).toBe(false);
  });
});

describe('frames with no fixed step (endFrame(0))', () => {
  it('keeps the sim-facing latches for the next frame, then releases them', () => {
    for (const [code, pred] of [
      ['ShiftLeft', (b: BoatInput) => b.boost], ['Space', (b: BoatInput) => b.jump],
      ['KeyS', (b: BoatInput) => b.brake > 0], ['KeyW', (b: BoatInput) => b.throttle > 0],
    ] as const) {
      const h = harness();
      h.key('down', code, 1);
      h.key('up', code, 4);
      h.poll(16);
      expect(pred(h.im.boat), `${code} shown`).toBe(true);
      h.im.endFrame(0); // no fixed step ran this frame
      h.poll(16);
      expect(pred(h.im.boat), `${code} survives a zero-step frame`).toBe(true);
      h.im.endFrame(); // this time a step ran
      h.poll(100);
      expect(pred(h.im.boat), `${code} is released after a consumed frame`).toBe(false);
    }
  });

  it('survives several zero-step frames in a row', () => {
    const h = harness();
    h.key('down', 'Space', 1);
    h.key('up', 'Space', 2);
    for (let i = 0; i < 5; i++) {
      h.poll(4);
      expect(h.im.boat.jump).toBe(true);
      h.im.endFrame(0);
    }
    h.poll(4);
    h.im.endFrame(1);
    h.poll(4);
    expect(h.im.boat.jump).toBe(false);
  });

  it('endFrame() with no argument counts as steps having run; one-shot actions are per rendered frame', () => {
    const h = harness();
    h.key('down', 'KeyC', 1);
    h.key('down', 'Space', 1);
    h.key('up', 'Space', 2);
    h.poll(4);
    expect(h.im.actions.cameraToggle).toBe(true);
    h.im.endFrame(0);
    expect(h.im.actions.cameraToggle).toBe(false); // consumers read it right after poll, so it is not carried
    h.poll(4);
    expect(h.im.actions.cameraToggle).toBe(false);
    expect(h.im.boat.jump).toBe(true); // while the sim-facing jump latch is
  });
});

describe('brake -> boost / jump reaches the simulation in order', () => {
  const followers: Array<[string, string, (b: BoatInput) => boolean]> = [
    ['boost', 'ShiftLeft', (b) => b.boost],
    ['jump', 'Space', (b) => b.jump],
  ];
  for (const [name, code, pick] of followers) {
    for (const ms of [16, 33, 80]) {
      it(`${name} after a brake tap inside ONE ${ms} ms poll interval is deferred one frame`, () => {
        const h = harness();
        h.frame(ms);
        h.key('down', 'KeyS', ms * 0.1);
        h.key('up', 'KeyS', ms * 0.3);
        h.key('down', code, ms * 0.5);
        const a = h.frame(ms), b = h.frame(ms), c = h.frame(ms);
        expect(a.length).toBeGreaterThan(0);
        for (const s of a) { expect(s.brake).toBe(1); expect(pick(s)).toBe(false); }
        for (const s of b) { expect(s.brake).toBe(0); expect(pick(s)).toBe(true); }
        for (const s of c) expect(pick(s)).toBe(true); // still held
        const timeline = [...a, ...b, ...c];
        expect(timeline.findIndex((s) => s.brake > 0)).toBeLessThan(timeline.findIndex(pick));
        expect(timeline.some((s) => s.brake > 0 && pick(s))).toBe(false);
      });
    }

    it(`${name}: a brake held for frames, released and followed by ${name} in one interval is also ordered`, () => {
      const h = harness();
      h.key('down', 'KeyS', 0);
      h.frame(33);
      h.frame(33);
      h.key('up', 'KeyS', 5);
      h.key('down', code, 10);
      const a = h.frame(33), b = h.frame(33);
      for (const s of a) { expect(s.brake).toBe(0); expect(pick(s)).toBe(false); }
      for (const s of b) expect(pick(s)).toBe(true);
    });

    it(`${name}: no extra delay when the brake tap and the press land in different frames`, () => {
      const h = harness();
      h.frame(16);
      h.key('down', 'KeyS', 2);
      h.key('up', 'KeyS', 8);
      const a = h.frame(16);
      h.key('down', code, 20);
      const b = h.frame(16);
      expect(a.every((s) => s.brake === 1 && !pick(s))).toBe(true);
      expect(b.every((s) => s.brake === 0 && pick(s))).toBe(true);
    });

    it(`${name}: pressing before the brake is released is not a combo and is not delayed`, () => {
      const h = harness();
      h.frame(33);
      h.key('down', code, 2);
      h.key('down', 'KeyS', 4);
      h.key('up', 'KeyS', 10);
      const a = h.frame(33);
      expect(a.every((s) => s.brake === 1 && pick(s))).toBe(true);
    });

    it(`${name}: a press more than 180 ms after the brake release is not deferred`, () => {
      const h = harness();
      h.frame(16);
      h.key('down', 'KeyS', 10);
      h.key('up', 'KeyS', 20);
      h.key('down', code, 320);
      const a = h.frame(400);
      expect(a.every((s) => s.brake === 1 && pick(s))).toBe(true);
    });

    it(`${name}: the deferral survives a zero-step frame so the brake is still seen first`, () => {
      const h = harness();
      h.frame(16);
      h.key('down', 'KeyS', 2);
      h.key('up', 'KeyS', 5);
      h.key('down', code, 8);
      h.poll(16);
      expect(h.im.boat.brake).toBe(1);
      expect(pick(h.im.boat)).toBe(false);
      h.im.endFrame(0);
      h.poll(16); // nothing ran: the sim has not seen the brake yet
      expect(h.im.boat.brake).toBe(1);
      expect(pick(h.im.boat)).toBe(false);
      h.im.endFrame(2);
      h.poll(16);
      expect(h.im.boat.brake).toBe(0);
      expect(pick(h.im.boat)).toBe(true);
    });
  }
});

describe('edge timestamps (InputManager.edges)', () => {
  it('start at -Infinity and are one stable object', () => {
    const h = harness();
    const e = h.im.edges;
    expect(e).toEqual({
      throttlePressAt: -Infinity, throttleReleaseAt: -Infinity, brakePressAt: -Infinity, brakeReleaseAt: -Infinity,
      boostPressAt: -Infinity,
    });
    h.key('down', 'KeyW', 5);
    h.frame(16);
    expect(h.im.edges).toBe(e);
  });

  it('carry the event timestamp of throttle / brake / boost presses and releases, even for a sub-frame tap', () => {
    const h = harness();
    h.key('down', 'KeyW', 101.25);
    h.key('up', 'KeyW', 106.5); // a 5 ms tap before any poll
    expect(h.im.edges.throttlePressAt).toBe(101.25);
    expect(h.im.edges.throttleReleaseAt).toBe(106.5);
    h.key('down', 'ArrowDown', 120);
    h.key('up', 'ArrowDown', 140.5);
    expect(h.im.edges.brakePressAt).toBe(120);
    expect(h.im.edges.brakeReleaseAt).toBe(140.5);
    h.key('down', 'KeyJ', 150);
    expect(h.im.edges.boostPressAt).toBe(150);
    expect(h.frame(16)[0]!.throttle).toBeGreaterThan(0); // and the tap is still latched for the sim
  });

  it('use control edges: a second key for the same control neither restamps the press nor the release', () => {
    const h = harness();
    h.key('down', 'KeyW', 10);
    h.key('down', 'ArrowUp', 20);
    h.key('up', 'KeyW', 30);
    expect(h.im.edges.throttlePressAt).toBe(10);
    expect(h.im.edges.throttleReleaseAt).toBe(-Infinity);
    h.key('up', 'ArrowUp', 40);
    expect(h.im.edges.throttleReleaseAt).toBe(40);
    h.key('down', 'ShiftLeft', 50);
    h.key('down', 'ShiftRight', 55);
    expect(h.im.edges.boostPressAt).toBe(50);
  });

  it('keep the real times when a boost press is deferred behind a brake tap (the sim still sees brake first)', () => {
    const h = harness();
    h.frame(33);
    h.key('down', 'KeyS', 10);
    h.key('up', 'KeyS', 14);
    h.key('down', 'ShiftLeft', 20);
    const a = h.frame(33), b = h.frame(33);
    expect(a.every((s) => s.brake === 1 && !s.boost)).toBe(true); // ordering unchanged
    expect(b.every((s) => s.brake === 0 && s.boost)).toBe(true);
    expect(h.im.edges.brakeReleaseAt).toBe(14);
    expect(h.im.edges.boostPressAt).toBe(20);
    expect(h.im.edges.boostPressAt - h.im.edges.brakeReleaseAt).toBe(6);
  });

  it('are only written by driving: UI-context presses are not stamped, keys already held on entry are stamped "now"', () => {
    const h = harness('menu');
    h.key('down', 'KeyW', 5); // menu 'up'
    h.key('down', 'ShiftLeft', 6); // not a menu key
    expect(h.im.edges.throttlePressAt).toBe(-Infinity);
    expect(h.im.edges.boostPressAt).toBe(-Infinity);
    h.setClock(500);
    h.im.setContext('drive');
    expect(h.im.edges.boostPressAt).toBe(500);
    expect(h.im.edges.throttlePressAt).toBe(-Infinity); // W was consumed by the menu
  });

  it('a focus loss stamps the release of a held throttle and brake at the current time', () => {
    const h = harness();
    h.key('down', 'KeyW', 100);
    h.key('down', 'KeyS', 110);
    h.setClock(900);
    h.fire('blur');
    expect(h.im.edges.throttleReleaseAt).toBe(900);
    expect(h.im.edges.brakeReleaseAt).toBe(900);
    expect(h.im.edges.throttlePressAt).toBe(100);
  });

  it('come from the pad too: trigger hysteresis, Gamepad.timestamp when given, the clock otherwise', () => {
    const h = harness();
    const pad = makePad() as FakePad & { timestamp?: number };
    h.setPads([pad]);
    h.frame(16);
    pad.timestamp = 777;
    setBtn(pad, 7, 0.5);
    h.poll(16);
    expect(h.im.edges.throttlePressAt).toBe(777);
    h.im.endFrame();
    setBtn(pad, 7, 0.2); // inside the hysteresis band: still down
    h.poll(16);
    h.im.endFrame();
    expect(h.im.edges.throttleReleaseAt).toBe(-Infinity);
    pad.timestamp = 800;
    setBtn(pad, 7, 0.05);
    h.poll(16);
    h.im.endFrame();
    expect(h.im.edges.throttleReleaseAt).toBe(800);
    delete pad.timestamp;
    h.setClock(1234);
    setBtn(pad, 6, 1);
    setBtn(pad, 5, true);
    h.poll(16);
    expect(h.im.edges.brakePressAt).toBe(1234);
    expect(h.im.edges.boostPressAt).toBe(1234);
    h.im.endFrame();
    h.setClock(1300);
    setBtn(pad, 6, 0);
    h.poll(16);
    expect(h.im.edges.brakeReleaseAt).toBe(1300);
  });
});

describe('simultaneous and held keys', () => {
  it('a tap on another key while keys are held neither drops nor disturbs the held ones', () => {
    const h = harness();
    h.key('down', 'KeyW', 0);
    h.key('down', 'ShiftLeft', 0);
    for (let i = 0; i < 10; i++) h.frame(16);
    h.key('down', 'Space', 1);
    h.key('up', 'Space', 5);
    const f = h.frame(16, false, 4);
    for (const s of f) { expect(s.jump).toBe(true); expect(s.boost).toBe(true); expect(s.throttle).toBe(1); }
    const g = h.frame(16, false, 4);
    for (const s of g) { expect(s.jump).toBe(false); expect(s.boost).toBe(true); expect(s.throttle).toBe(1); }
  });

  it('two keys on one control: releasing one while the other is down keeps it held', () => {
    const h = harness();
    h.key('down', 'KeyW', 0);
    for (let i = 0; i < 10; i++) h.frame(16);
    h.key('down', 'ArrowUp', 1);
    h.key('up', 'ArrowUp', 6);
    h.frame(16);
    expect(h.frame(16)[0]!.throttle).toBe(1);
    h.key('down', 'ShiftLeft', 0);
    h.key('down', 'KeyJ', 0);
    h.key('up', 'ShiftLeft', 1);
    expect(h.frame(16)[0]!.boost).toBe(true);
    h.key('up', 'KeyJ', 2);
    expect(h.frame(16)[0]!.boost).toBe(false);
  });

  it('a held key stays held across hundreds of frames and a single press edge is not repeated', () => {
    const h = harness();
    h.key('down', 'KeyD');
    h.key('down', 'ShiftRight');
    h.key('down', 'KeyC');
    let toggles = 0;
    for (let i = 0; i < 400; i++) {
      h.poll(8);
      expect(h.im.boat.boost).toBe(true);
      if (h.im.actions.cameraToggle) toggles++;
      h.im.endFrame(1);
    }
    expect(h.im.boat.steer).toBeGreaterThan(0.999);
    expect(toggles).toBe(1); // one press edge, however long the key is held
    h.key('up', 'ShiftRight');
    expect(h.frame(8)[0]!.boost).toBe(false);
  });

  it('keyboard and pad merge by max magnitude per axis', () => {
    const h = harness();
    const pad = makePad();
    h.setPads([pad]);
    pad.axes = [-0.5, 0, 0, 0];
    setBtn(pad, 7, 0.4);
    h.key('down', 'KeyD');
    for (let i = 0; i < 30; i++) h.frame(16);
    expect(h.im.boat.steer).toBeGreaterThan(0.99); // |+1| beats |-0.3|
    h.key('up', 'KeyD');
    for (let i = 0; i < 80; i++) h.frame(16);
    expect(h.im.boat.steer).toBeCloseTo(steerCurve(-0.5), 6);
    expect(h.im.boat.throttle).toBeCloseTo(throttleCurve(rescaleDeadzone(0.4, 0.03)), 6);
    h.key('down', 'KeyW');
    for (let i = 0; i < 20; i++) h.frame(16);
    expect(h.im.boat.throttle).toBe(1);
  });
});

describe('focus loss', () => {
  it('blur releases every key, latch and request and zeroes the boat immediately', () => {
    const h = harness();
    h.key('down', 'KeyW');
    h.key('down', 'KeyD');
    h.key('down', 'ShiftLeft');
    h.key('down', 'KeyR');
    for (let i = 0; i < 20; i++) h.frame(16);
    h.key('down', 'Space', 1);
    h.key('up', 'Space', 2); // pending latch
    h.key('down', 'KeyC', 3); // pending edge
    h.fire('blur');
    const b = h.im.boat;
    expect([b.throttle, b.brake, b.steer, b.pitch]).toEqual([0, 0, 0, 0]);
    expect([b.boost, b.jump, b.reset]).toEqual([false, false, false]);
    const f = h.frame(16);
    for (const s of f) expect(s).toEqual({ throttle: 0, brake: 0, steer: 0, pitch: 0, boost: false, jump: false, reset: false });
    expect(h.im.actions.cameraToggle).toBe(false);
    h.key('up', 'KeyW'); // late key-ups are harmless
    h.key('up', 'ShiftLeft');
    expect(h.frame(16)[0]!.boost).toBe(false);
    h.key('down', 'KeyW'); // and the keys work again afterwards
    expect(h.frame(16)[0]!.throttle).toBeGreaterThan(0);
  });

  it('visibilitychange to hidden does the same, visible does not', () => {
    const h = harness();
    h.key('down', 'KeyW');
    h.key('down', 'ShiftLeft');
    for (let i = 0; i < 10; i++) h.frame(16);
    h.fire('visibilitychange', {}, 'doc');
    expect(h.im.boat.boost).toBe(true);
    h.doc.visibilityState = 'hidden';
    h.fire('visibilitychange', {}, 'doc');
    expect(h.im.boat.boost).toBe(false);
    expect(h.im.boat.throttle).toBe(0);
    expect(h.frame(16)[0]!.throttle).toBe(0);
  });

  it('pressing Cmd/Meta releases everything (macOS drops the key-up of other keys while Cmd is down)', () => {
    const h = harness();
    h.key('down', 'KeyW');
    h.key('down', 'ShiftLeft');
    for (let i = 0; i < 10; i++) h.frame(16);
    h.key('down', 'MetaLeft', 0, { metaKey: true });
    expect(h.im.boat.boost).toBe(false);
    expect(h.frame(16)[0]!.throttle).toBe(0);
  });

  it('a skipped endFrame cannot replay nav edges', () => {
    const h = harness('menu');
    h.key('down', 'Enter', 1);
    h.poll(16);
    expect(h.navNow()).toEqual(['confirm', 'start']);
    h.key('up', 'Enter', 2);
    h.poll(16); // no endFrame in between
    expect(h.navNow()).toEqual([]);
  });

  it('works on a window with no document', () => {
    const h = harness('drive', { document: false });
    h.key('down', 'KeyW');
    h.frame(16);
    h.fire('blur');
    expect(h.im.boat.throttle).toBe(0);
  });

  it('releaseAll() is public and cancels menu key holds too', () => {
    const h = harness('menu');
    h.key('down', 'ArrowDown');
    h.frame(16);
    h.im.releaseAll();
    let edges = 0;
    for (let i = 0; i < 80; i++) { h.poll(16); edges += h.im.actions.nav.length; h.im.endFrame(); }
    expect(edges).toBe(0);
  });
});

// ───────────────────────────── contexts: menu, photo ─────────────────────────────

describe('menu context', () => {
  const cases: Array<[string, UINav[], KeyInit?]> = [
    ['KeyW', ['up']], ['ArrowUp', ['up']], ['KeyS', ['down']], ['ArrowDown', ['down']], ['KeyA', ['left']],
    ['ArrowLeft', ['left']], ['KeyD', ['right']], ['ArrowRight', ['right']],
    ['Enter', ['confirm', 'start']], ['NumpadEnter', ['confirm', 'start']], ['Space', ['confirm']],
    ['Escape', ['back']], ['Backspace', ['back']], ['Tab', ['tabRight']], ['Tab', ['tabLeft'], { shiftKey: true }],
    ['KeyQ', ['tabLeft']], ['BracketLeft', ['tabLeft']], ['KeyE', ['tabRight']], ['BracketRight', ['tabRight']],
    ['KeyT', ['morph']], ['KeyP', ['start']],
  ];
  for (const [code, expected, extra] of cases) {
    it(`${code}${extra?.shiftKey ? '+Shift' : ''} -> ${expected.join('+')}, even for a tap shorter than a frame`, () => {
      const h = harness('menu');
      h.frame(16);
      const down = h.key('down', code, 1, extra ?? {});
      h.key('up', code, 4);
      expect(down.defaultPrevented).toBe(true);
      h.poll(16);
      expect(h.navNow()).toEqual(expected);
      h.im.endFrame();
      expect(h.im.actions.nav.length).toBe(0);
      h.poll(16);
      expect(h.navNow()).toEqual([]);
    });
  }

  it('P is nav start (never confirm) in menus and photo; Enter still emits confirm then start; Escape stays back', () => {
    for (const ctx of ['menu', 'photo'] as const) {
      const h = harness(ctx);
      h.key('down', 'KeyP', 1);
      h.key('up', 'KeyP', 3);
      h.poll(16);
      expect(h.navNow(), `${ctx} P`).toEqual(['start']);
      h.im.endFrame();
      h.key('down', 'Enter', 5);
      h.key('up', 'Enter', 6);
      h.key('down', 'Escape', 7);
      h.key('up', 'Escape', 8);
      h.poll(16);
      expect(h.navNow(), `${ctx} Enter then Escape`).toEqual(['confirm', 'start', 'back']);
      expect(h.im.actions.pause).toBe(false);
    }
    // held P does not auto-repeat (start is not a repeating nav)
    const h = harness('menu');
    h.key('down', 'KeyP');
    let starts = 0;
    for (let i = 0; i < 100; i++) { h.poll(16); starts += h.navNow().filter((n) => n === 'start').length; h.im.endFrame(); }
    expect(starts).toBe(1);
  });

  it('P pauses in drive and resumes (start) in the pause menu, without re-pausing when the race resumes', () => {
    const h = harness('drive');
    h.key('down', 'KeyP', 1);
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
    expect(h.navNow()).toEqual([]);
    h.im.endFrame();
    h.im.setContext('menu'); // the game opens the pause screen
    h.key('down', 'KeyP', 2, { repeat: true }); // auto-repeat of the same press: ignored
    h.key('up', 'KeyP', 3);
    h.poll(16);
    expect(h.navNow()).toEqual([]);
    h.im.endFrame();
    h.key('down', 'KeyP', 4); // second press: resume
    h.poll(16);
    expect(h.navNow()).toEqual(['start']);
    h.im.endFrame();
    h.im.setContext('drive'); // P is still down
    h.poll(16);
    expect(h.im.actions.pause).toBe(false);
    h.im.endFrame();
    h.key('up', 'KeyP', 5);
    h.key('down', 'KeyP', 6);
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
  });

  it('zeroes the boat input, ignores driving actions, and does not emit pause (Escape is back)', () => {
    const h = harness('drive');
    h.key('down', 'KeyW');
    h.key('down', 'ShiftLeft');
    for (let i = 0; i < 10; i++) h.frame(16);
    h.im.setContext('menu');
    h.key('down', 'KeyC');
    h.key('down', 'Escape');
    h.poll(16);
    const b = h.im.boat;
    expect([b.throttle, b.brake, b.steer, b.pitch, b.boost, b.jump, b.reset]).toEqual([0, 0, 0, 0, false, false, false]);
    expect(h.im.actions.cameraToggle).toBe(false);
    expect(h.im.actions.pause).toBe(false);
    expect(h.navNow()).toEqual(['back']);
  });

  it('Tab is only prevented in menu/photo, never while driving', () => {
    expect(harness('drive').key('down', 'Tab').defaultPrevented).toBe(false);
    expect(harness('menu').key('down', 'Tab').defaultPrevented).toBe(true);
    expect(harness('photo').key('down', 'Tab').defaultPrevented).toBe(true);
    expect(harness('menu').key('down', 'KeyZ').defaultPrevented).toBe(false);
  });

  it('auto-repeats arrows and tabs after 400 ms every 90 ms, never Enter, and stops on release', () => {
    for (const [code, name] of [['ArrowDown', 'down'], ['KeyD', 'right'], ['KeyE', 'tabRight'], ['Tab', 'tabRight']] as const) {
      const h = harness('menu');
      h.key('down', code, 0);
      const times: number[] = [];
      let t = 0;
      for (let i = 0; i < 100; i++) {
        h.poll(16);
        t += 16;
        for (const n of h.navNow()) { expect(n).toBe(name); times.push(t); }
        h.im.endFrame();
      }
      expect(times[0]).toBe(16); // the press itself
      expect(times[1]! - times[0]!, `${code} first repeat`).toBeGreaterThanOrEqual(380);
      expect(times[1]! - times[0]!).toBeLessThanOrEqual(470);
      const gaps = times.slice(2).map((v, i) => v - times[i + 1]!);
      for (const g of gaps) { expect(g).toBeGreaterThanOrEqual(64); expect(g).toBeLessThanOrEqual(112); }
      expect(times.length).toBeGreaterThanOrEqual(1 + 1 + 10); // ~1.6 s: press + repeat at .4 + (1.2/.09)
      h.key('up', code, 0);
      for (let i = 0; i < 40; i++) { h.poll(16); expect(h.navNow()).toEqual([]); h.im.endFrame(); }
    }
    const h = harness('menu');
    h.key('down', 'Enter');
    let confirms = 0;
    for (let i = 0; i < 100; i++) {
      h.poll(16);
      confirms += h.navNow().filter((n) => n === 'confirm').length;
      h.im.endFrame();
    }
    expect(confirms).toBe(1);
  });

  it('a fast tap does not repeat; a second key press restarts nothing it should not', () => {
    const h = harness('menu');
    h.key('down', 'ArrowUp', 1);
    h.key('up', 'ArrowUp', 30);
    let n = 0;
    for (let i = 0; i < 60; i++) { h.poll(16); n += h.im.actions.nav.length; h.im.endFrame(); }
    expect(n).toBe(1);
  });

  it('keeps one stable nav array and actions object (zero allocation)', () => {
    const h = harness('menu');
    const { actions, boat, look } = h.im;
    const nav = actions.nav;
    h.key('down', 'Enter', 1);
    h.poll(16);
    expect(h.im.actions).toBe(actions);
    expect(h.im.actions.nav).toBe(nav);
    expect(nav).toEqual(['confirm', 'start']);
    h.im.endFrame();
    expect(h.im.actions.nav).toBe(nav);
    expect(nav.length).toBe(0);
    h.im.setContext('drive');
    h.frame(16);
    expect(h.im.boat).toBe(boat);
    expect(h.im.look).toBe(look);
  });

  it('keys the UI consumed do not leak into driving (Space that confirmed does not jump)', () => {
    const h = harness('menu');
    h.key('down', 'Space');
    h.key('down', 'Enter');
    h.key('down', 'KeyW'); // 'up' in menus
    h.key('down', 'ShiftLeft'); // not a menu key: counts as held for driving
    h.frame(16);
    h.im.setContext('drive');
    let f = h.frame(16);
    expect(f[0]!.jump).toBe(false);
    expect(f[0]!.throttle).toBe(0);
    expect(f[0]!.boost).toBe(true);
    h.key('up', 'Space');
    h.key('down', 'Space');
    f = h.frame(16);
    expect(f[0]!.jump).toBe(true);
  });

  it('a drive key held across a pause (drive -> menu -> drive) is still held; the pause key does not retrigger', () => {
    const h = harness('drive');
    h.key('down', 'KeyW');
    h.key('down', 'Escape');
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
    h.im.endFrame();
    h.im.setContext('menu');
    h.key('down', 'Escape', 0, { repeat: true }); // OS auto-repeat while the pause screen opens
    h.frame(16);
    expect(h.navNow()).toEqual([]);
    h.key('up', 'Escape');
    h.im.setContext('drive');
    for (let i = 0; i < 10; i++) h.frame(16);
    expect(h.im.boat.throttle).toBe(1);
    expect(h.im.actions.pause).toBe(false);
  });

  it('anyPressed is true for exactly the frame in which any key went down', () => {
    const h = harness('menu');
    h.poll(16);
    expect(h.im.actions.anyPressed).toBe(false);
    h.im.endFrame();
    h.key('down', 'KeyY', 1); // unbound
    h.key('up', 'KeyY', 2);
    h.poll(16);
    expect(h.im.actions.anyPressed).toBe(true);
    h.im.endFrame();
    expect(h.im.actions.anyPressed).toBe(false);
    h.poll(16);
    expect(h.im.actions.anyPressed).toBe(false);
    h.im.endFrame();
    h.key('down', 'KeyY', 1);
    h.key('down', 'KeyY', 1, { repeat: true });
    h.poll(16);
    h.im.endFrame();
    h.poll(16);
    expect(h.im.actions.anyPressed).toBe(false);
  });
});

describe('photo context', () => {
  const orbit = (code: string, field: 'yaw' | 'pitch' | 'zoom'): number => {
    const h = harness('photo');
    h.key('down', code);
    for (let i = 0; i < 40; i++) h.frame(16);
    return h.im.look[field];
  };

  it('exposes continuous orbit axes from arrows, WASD, Q/E and Z/X', () => {
    expect(orbit('ArrowRight', 'yaw')).toBeGreaterThan(0.99);
    expect(orbit('ArrowLeft', 'yaw')).toBeLessThan(-0.99);
    expect(orbit('KeyD', 'yaw')).toBeGreaterThan(0.99);
    expect(orbit('ArrowUp', 'pitch')).toBeGreaterThan(0.99);
    expect(orbit('KeyS', 'pitch')).toBeLessThan(-0.99);
    expect(orbit('KeyE', 'zoom')).toBeGreaterThan(0.99);
    expect(orbit('KeyX', 'zoom')).toBeGreaterThan(0.99);
    expect(orbit('KeyQ', 'zoom')).toBeLessThan(-0.99);
    expect(orbit('KeyZ', 'zoom')).toBeLessThan(-0.99);
  });

  it('setLookEnabled(false) pins look at exactly 0 in every context while nav edges keep flowing', () => {
    const h = harness('photo');
    const pad = makePad();
    h.setPads([pad]);
    expect(h.im.lookEnabled).toBe(true);
    for (const code of ['ArrowRight', 'KeyW']) h.key('down', code);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.look.yaw).toBeGreaterThan(0.99);
    expect(h.im.look.pitch).toBeGreaterThan(0.99);
    h.im.setLookEnabled(false);
    expect(h.im.lookEnabled).toBe(false);
    expect(h.im.look).toEqual({ yaw: 0, pitch: 0, zoom: 0 }); // at once, not smoothed down
    pad.axes = [0, 0, 1, -1];
    setBtn(pad, 6, 1);
    h.key('down', 'KeyE');
    h.key('down', 'KeyX');
    h.key('down', 'KeyZ');
    h.key('down', 'KeyQ');
    let navSeen: UINav[] = [];
    for (let i = 0; i < 40; i++) {
      h.poll(16);
      navSeen = navSeen.concat(h.navNow());
      expect(h.im.look.yaw).toBe(0);
      expect(h.im.look.pitch).toBe(0);
      expect(h.im.look.zoom).toBe(0);
      h.im.endFrame();
    }
    expect(navSeen).toEqual(expect.arrayContaining(['tabRight', 'tabLeft'])); // Q/E nav edges still flow
    h.key('down', 'ArrowDown', 1);
    h.poll(16);
    expect(h.navNow()).toContain('down');
    h.im.endFrame();
    h.im.setLookEnabled(true);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.look.yaw).toBeGreaterThan(0.99);
  });

  it('lookEnabled defaults to true and is restored when the context changes away from photo', () => {
    const h = harness('photo');
    expect(h.im.lookEnabled).toBe(true);
    h.im.setLookEnabled(false);
    h.im.setContext('menu');
    expect(h.im.lookEnabled).toBe(true);
    h.im.setContext('photo');
    h.key('down', 'ArrowLeft');
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.look.yaw).toBeLessThan(-0.99);
    h.im.setLookEnabled(false);
    h.im.setContext('drive');
    expect(h.im.lookEnabled).toBe(true);
    expect(h.im.look).toEqual({ yaw: 0, pitch: 0, zoom: 0 });
    // disabling outside photo is harmless, and a same-context call does not reset it
    h.im.setLookEnabled(false);
    h.im.setContext('drive');
    expect(h.im.lookEnabled).toBe(false);
  });

  it('uses the right stick and triggers, zeroes the boat, still emits nav edges, and is zero outside photo', () => {
    const h = harness('photo');
    const pad = makePad();
    h.setPads([pad]);
    pad.axes = [0, 0, 1, -1];
    setBtn(pad, 6, 1);
    h.key('down', 'KeyW');
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.look.yaw).toBeGreaterThan(0.99);
    expect(h.im.look.pitch).toBeGreaterThan(0.99);
    expect(h.im.look.zoom).toBeGreaterThan(0.9);
    expect(h.im.boat.throttle).toBe(0);
    h.key('up', 'KeyW');
    h.key('down', 'ArrowDown', 1);
    h.poll(16);
    expect(h.navNow()).toContain('down');
    h.im.endFrame();
    h.im.setContext('menu');
    h.frame(16);
    expect(h.im.look).toEqual({ yaw: 0, pitch: 0, zoom: 0 });
    h.im.setContext('drive');
    h.frame(16);
    expect(h.im.look).toEqual({ yaw: 0, pitch: 0, zoom: 0 });
  });
});

// ───────────────────────────── gamepad ─────────────────────────────

describe('gamepad', () => {
  it('triggers, left stick, buttons and gamepadConnected in drive', () => {
    const h = harness();
    const pad = makePad();
    expect(h.im.gamepadConnected).toBe(false);
    h.setPads([pad]);
    setBtn(pad, 7, 0.5);
    setBtn(pad, 6, 0.75);
    pad.axes = [0.6, 0, 0, 0];
    for (let i = 0; i < 80; i++) h.frame(16);
    expect(h.im.gamepadConnected).toBe(true);
    expect(h.im.boat.throttle).toBeCloseTo(throttleCurve(rescaleDeadzone(0.5, 0.03)), 6);
    expect(h.im.boat.brake).toBeCloseTo(brakeCurve(0.75), 6);
    expect(h.im.boat.steer).toBeCloseTo(steerCurve(0.6), 6);
    h.setPads([null]);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.gamepadConnected).toBe(false);
    expect(h.im.boat.throttle).toBe(0);
    expect(h.im.boat.steer).toBe(0);
  });

  it('A jumps, B and RB boost, Y and Back reset (one edge per press), LB camera, Start pause, R3 look back', () => {
    const h = harness();
    const pad = makePad();
    h.setPads([pad]);
    h.frame(16);
    setBtn(pad, 0, true);
    expect(h.frame(16)[0]!.jump).toBe(true);
    setBtn(pad, 0, false);
    expect(h.frame(16)[0]!.jump).toBe(false);
    for (const i of [1, 5]) {
      setBtn(pad, i, true);
      expect(h.frame(16)[0]!.boost, `button ${i}`).toBe(true);
      setBtn(pad, i, false);
      expect(h.frame(16)[0]!.boost).toBe(false);
    }
    for (const i of [3, 8]) {
      setBtn(pad, i, true);
      h.frame(16);
      expect(h.im.boat.reset, `button ${i}`).toBe(true);
      h.im.boat.reset = false;
      h.frame(16);
      expect(h.im.boat.reset).toBe(false); // still held: no second edge
      setBtn(pad, i, false);
      h.frame(16);
    }
    setBtn(pad, 4, true);
    h.poll(16);
    expect(h.im.actions.cameraToggle).toBe(true);
    h.im.endFrame();
    h.poll(16);
    expect(h.im.actions.cameraToggle).toBe(false);
    h.im.endFrame();
    setBtn(pad, 9, true);
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
    expect(h.im.actions.anyPressed).toBe(true);
    h.im.endFrame();
    setBtn(pad, 11, true);
    h.poll(16);
    expect(h.im.actions.lookBack).toBe(true);
    setBtn(pad, 11, false);
    h.poll(16);
    expect(h.im.actions.lookBack).toBe(false);
  });

  it('dpad left/right steers digitally and both together cancel', () => {
    const h = harness();
    const pad = makePad();
    h.setPads([pad]);
    setBtn(pad, 15, true);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.boat.steer).toBeGreaterThan(0.99);
    setBtn(pad, 14, true);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.boat.steer).toBe(0);
    setBtn(pad, 15, false);
    for (let i = 0; i < 40; i++) h.frame(16);
    expect(h.im.boat.steer).toBeLessThan(-0.99);
  });

  it('air pitch from the left stick: stick up is bow up; dpad also works', () => {
    const h = harness();
    const pad = makePad();
    h.setPads([pad]);
    pad.axes = [0, -1, 0, 0];
    for (let i = 0; i < 30; i++) h.frame(16, true);
    expect(h.im.boat.pitch * AIR_PITCH_UP_SIGN).toBeGreaterThan(0.99);
    pad.axes = [0, 0, 0, 0];
    setBtn(pad, 13, true); // dpad down = bow down
    for (let i = 0; i < 30; i++) h.frame(16, true);
    expect(h.im.boat.pitch * AIR_PITCH_UP_SIGN).toBeLessThan(-0.99);
    for (let i = 0; i < 30; i++) h.frame(16, false);
    expect(h.im.boat.pitch).toBe(0);
  });

  it('prefers the first standard-mapped pad, falls back to any, ignores disconnected', () => {
    const h = harness();
    const odd = makePad({ mapping: '' });
    const std = makePad({ index: 1 });
    setBtn(odd, 0, true);
    setBtn(std, 1, true);
    h.setPads([odd, std]);
    expect(h.frame(16)[0]).toMatchObject({ boost: true, jump: false });
    h.setPads([odd]);
    expect(h.frame(16)[0]).toMatchObject({ jump: true });
    h.setPads([makePad({ connected: false }), null]);
    h.frame(16);
    expect(h.im.gamepadConnected).toBe(false);
  });

  it('finds a pad that appears later (gamepadconnected, or a periodic rescan)', () => {
    const h = harness();
    h.frame(16);
    expect(h.im.gamepadConnected).toBe(false);
    h.setPads([makePad()]);
    h.fire('gamepadconnected');
    h.frame(16);
    expect(h.im.gamepadConnected).toBe(true);
    const h2 = harness();
    h2.frame(16);
    h2.setPads([makePad()]);
    for (let i = 0; i < 40; i++) h2.frame(16);
    expect(h2.im.gamepadConnected).toBe(true);
  });

  it('works with no navigator at all and with a navigator that has no getGamepads', () => {
    const bus = new EventBus();
    const bare = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const im = createInputManager(bus, bare as unknown as Window);
    im.setContext('drive');
    im.poll(0.016, false);
    im.endFrame();
    expect(im.gamepadConnected).toBe(false);
    const im2 = createInputManager(bus, { ...bare, navigator: {} } as unknown as Window);
    im2.poll(0.016, false);
    expect(im2.gamepadConnected).toBe(false);
  });

  it('menu: dpad, stick with hysteresis, buttons, auto-repeat; consumed buttons do not leak into driving', () => {
    const h = harness('menu');
    const pad = makePad();
    h.setPads([pad]);
    h.frame(16);
    setBtn(pad, 13, true);
    h.poll(16);
    expect(h.navNow()).toEqual(['down']);
    h.im.endFrame();
    setBtn(pad, 13, false);
    // stick: on at 0.55, stays until below 0.40
    const stick = (y: number): UINav[] => { pad.axes = [0, y, 0, 0]; h.poll(16); const n = h.navNow(); h.im.endFrame(); return n; };
    expect(stick(0.5)).toEqual([]);
    expect(stick(0.6)).toEqual(['down']);
    expect(stick(0.5)).toEqual([]); // inside the hysteresis band: still held, no new edge
    expect(stick(0.45)).toEqual([]);
    expect(stick(0.3)).toEqual([]); // released
    expect(stick(0.5)).toEqual([]);
    expect(stick(0.6)).toEqual(['down']);
    expect(stick(0.5)).toEqual([]);
    expect(stick(0.6)).toEqual([]); // wobbling inside the hysteresis band does not re-trigger
    expect(stick(0.3)).toEqual([]);
    expect(stick(0.6)).toEqual(['down']);
    expect(stick(-0.6)).toEqual(['up']);
    expect(stick(0)).toEqual([]);
    pad.axes = [0.9, 0.7, 0, 0]; // horizontal dominates a diagonal
    h.poll(16);
    expect(h.navNow()).toEqual(['right']);
    h.im.endFrame();
    pad.axes = [0, 0, 0, 0];
    h.frame(16);
    for (const [btn, nav] of [[0, 'confirm'], [1, 'back'], [9, 'start'], [4, 'tabLeft'], [5, 'tabRight'], [2, 'morph'], [3, 'morph']] as const) {
      setBtn(pad, btn, true);
      h.poll(16);
      expect(h.navNow(), `button ${btn}`).toEqual([nav]);
      h.im.endFrame();
      setBtn(pad, btn, false);
      h.frame(16);
    }
    // repeat on a held dpad direction
    setBtn(pad, 15, true);
    let rights = 0;
    for (let i = 0; i < 100; i++) { h.poll(16); rights += h.navNow().length; h.im.endFrame(); }
    expect(rights).toBeGreaterThanOrEqual(10);
    setBtn(pad, 15, false);
    h.frame(16);
    // A pressed in the menu and still held when the race starts is not a jump until it is pressed again
    setBtn(pad, 0, true);
    h.frame(16);
    h.im.setContext('drive');
    expect(h.frame(16)[0]!.jump).toBe(false);
    setBtn(pad, 0, false);
    h.frame(16);
    setBtn(pad, 0, true);
    expect(h.frame(16)[0]!.jump).toBe(true);
  });

  it('a button already held when the menu opens does not fire a nav edge', () => {
    const h = harness('drive');
    const pad = makePad();
    h.setPads([pad]);
    setBtn(pad, 9, true); // Start opened the pause menu and is still held
    h.poll(16);
    expect(h.im.actions.pause).toBe(true);
    h.im.endFrame();
    h.im.setContext('menu');
    h.poll(16);
    expect(h.navNow()).toEqual([]);
    h.im.endFrame();
    setBtn(pad, 9, false);
    h.frame(16);
    setBtn(pad, 9, true);
    h.poll(16);
    expect(h.navNow()).toEqual(['start']);
  });
});

// ───────────────────────────── haptics ─────────────────────────────

interface Call { type: string; strong: number; weak: number; duration: number; at: number }

function rumbleRig(mode: 'effect' | 'reject' | 'throw' | 'legacy' = 'effect') {
  const h = harness('drive');
  let t = 0;
  const calls: Call[] = [];
  const pulses: Array<{ value: number; ms: number }> = [];
  let resets = 0;
  const pad = makePad();
  if (mode === 'legacy') {
    pad.vibrationActuator = null;
    pad.hapticActuators = [{ pulse: (value, ms) => { pulses.push({ value, ms }); return Promise.resolve(true); } }];
  } else {
    pad.vibrationActuator = {
      playEffect: (type, p) => {
        if (mode === 'throw') throw new Error('unsupported');
        calls.push({ type, strong: p.strongMagnitude!, weak: p.weakMagnitude!, duration: p.duration!, at: t });
        return mode === 'reject' ? Promise.reject(new Error('effect refused')) : Promise.resolve('complete');
      },
      reset: () => { resets++; return Promise.resolve('complete'); },
    };
  }
  h.setPads([pad]);
  h.im.poll(0.016, false);
  h.im.endFrame();
  /** Advance haptics by `seconds` at `fps`, optionally with a per-step boat factory. */
  const run = (seconds: number, boat: BoatState | null | ((time: number) => BoatState | null), fps = 60): void => {
    const n = Math.round(seconds * fps);
    for (let i = 0; i < n; i++) {
      t += 1 / fps;
      h.im.updateHaptics(1 / fps, typeof boat === 'function' ? boat(t) : boat);
    }
  };
  return { h, calls, pulses, pad, run, resets: () => resets, now: () => t };
}

describe('haptics', () => {
  it('overdrive ignition is a strong 0.85 pulse of ~140 ms, then a thrum while overdrive stays on', () => {
    const r = rumbleRig();
    r.h.bus.emit('overdrive:on', 0);
    expect(r.calls.length).toBe(1);
    expect(r.calls[0]).toMatchObject({ type: 'dual-rumble', strong: 0.85 });
    expect(r.calls[0]!.duration).toBeLessThanOrEqual(140);
    const boat = fakeBoat({ overdrive: true });
    r.run(0.5, boat);
    const strongCalls = r.calls.filter((c) => c.strong > 0.8);
    const last = strongCalls[strongCalls.length - 1]!;
    expect(last.at + last.duration / 1000).toBeLessThan(0.14 + 0.04);
    const thrum = r.calls[r.calls.length - 1]!;
    expect(thrum.strong).toBeCloseTo(0.3, 6);
    expect(thrum.weak).toBeCloseTo(0.45, 6);
    expect(thrum.duration).toBeGreaterThanOrEqual(100);
    expect(thrum.duration).toBeLessThanOrEqual(200);
    r.run(0.5, fakeBoat({ overdrive: false }));
    const end = r.calls[r.calls.length - 1]!;
    expect(end.strong).toBe(0);
    expect(end.weak).toBe(0);
  });

  it('reacts only to the player: other boats are ignored, victims and attackers both count', () => {
    const r = rumbleRig();
    const bus = r.h.bus;
    const quiet = (): void => { r.run(0.3, null); };
    bus.emit('overdrive:on', 3);
    bus.emit('land', 2, 2);
    bus.emit('slam', 5, 1);
    bus.emit('collide:wall', 1, 1);
    bus.emit('collide:boat', 1, 1, null, 0, 2);
    bus.emit('explode', 4, 10);
    bus.emit('aegis', 1, 1, null, 0, 2);
    quiet();
    expect(r.calls.length).toBe(0);
    bus.emit('aegis', 0, 0.5, null, 0, 3); // player rams
    quiet();
    expect(r.calls.some((c) => c.strong >= 0.5)).toBe(true);
    r.calls.length = 0;
    bus.emit('aegis', 3, 0.5, null, 0, 0); // player is rammed
    quiet();
    expect(r.calls.some((c) => c.strong >= 0.5)).toBe(true);
    r.calls.length = 0;
    bus.emit('collide:boat', 3, 0.8, null, 0, 0);
    quiet();
    expect(r.calls.some((c) => c.strong >= 0.79)).toBe(true);
  });

  it('landings, slams, wall hits and explosions are 1.0/0.7 bursts of 180-320 ms scaled by magnitude', () => {
    const burstOf = (emit: (bus: EventBus) => void): { first: Call; end: number } => {
      const r = rumbleRig();
      emit(r.h.bus);
      r.run(0.6, null);
      const peak = Math.max(...r.calls.map((c) => c.strong));
      const hot = r.calls.filter((c) => c.strong >= peak - 1e-6);
      const lastHot = hot[hot.length - 1]!;
      return { first: r.calls[0]!, end: lastHot.at + lastHot.duration / 1000 };
    };
    const nose = burstOf((b) => b.emit('land', 0, 2, null, 1.2));
    expect(nose.first.strong).toBeCloseTo(1, 6);
    expect(nose.first.weak).toBeCloseTo(0.7, 6);
    expect(nose.end).toBeGreaterThan(0.29);
    expect(nose.end).toBeLessThan(0.36);
    const heavy = burstOf((b) => b.emit('land', 0, 1, null, 1.2));
    expect(heavy.first.strong).toBeGreaterThan(0.6);
    expect(heavy.first.strong).toBeLessThan(nose.first.strong);
    const clean = burstOf((b) => b.emit('land', 0, 0, null, 1.2));
    expect(clean.first.strong).toBeLessThan(0.4);
    expect(clean.end).toBeLessThan(0.18);
    const slam = burstOf((b) => b.emit('slam', 0, 0.5));
    expect(slam.first.strong).toBeCloseTo(0.5, 6);
    expect(slam.first.weak).toBeCloseTo(0.35, 6);
    const big = burstOf((b) => b.emit('collide:wall', 0, 1));
    expect(big.first).toMatchObject({ strong: 1 });
    expect(big.end).toBeGreaterThan(0.3);
    const boom = burstOf((b) => b.emit('explode', 0, 14));
    expect(boom.first.strong).toBe(1);
    const small = rumbleRig();
    small.h.bus.emit('slam', 0, 0.02); // below the noise floor
    small.run(0.3, null);
    expect(small.calls.length).toBe(0);
  });

  it('water texture: weak motor 0.08-0.28 with speed and chop, and instantly 0 while airborne', () => {
    const r = rumbleRig();
    const base = 140 * KT;
    r.run(0.4, fakeBoat({ speed: base, wetness: 1, immersion: 1 }));
    let last = r.calls[r.calls.length - 1]!;
    expect(last.strong).toBe(0);
    expect(last.weak).toBeCloseTo(0.28, 6);
    expect(last.duration).toBeGreaterThanOrEqual(100);
    expect(last.duration).toBeLessThanOrEqual(200);
    r.run(0.4, fakeBoat({ speed: base * 0.4, wetness: 0.3, immersion: 0.5 }));
    last = r.calls[r.calls.length - 1]!;
    expect(last.weak).toBeGreaterThanOrEqual(0.08);
    expect(last.weak).toBeLessThan(0.2);
    r.run(0.2, fakeBoat({ speed: 0 }));
    expect(r.calls[r.calls.length - 1]!.weak).toBe(0); // dead in the water: silent
    r.run(0.4, fakeBoat({ speed: base, wetness: 1 }));
    const before = r.calls.length;
    r.run(0.05, fakeBoat({ speed: base, wetness: 1, airborne: true })); // launch
    expect(r.calls.length).toBeGreaterThan(before);
    expect(r.calls[r.calls.length - 1]).toMatchObject({ strong: 0, weak: 0 });
    const airCalls = r.calls.length;
    r.run(1, fakeBoat({ speed: base, wetness: 1, airborne: true }));
    expect(r.calls.length).toBe(airCalls); // airborne and quiet: no further effects
    r.run(0.2, fakeBoat({ speed: base, wetness: 1 })); // touch down
    expect(r.calls[r.calls.length - 1]!.weak).toBeGreaterThan(0.2);
  });

  it('airborne does not silence the overdrive thrum or a landing pulse', () => {
    const r = rumbleRig();
    r.run(0.3, fakeBoat({ overdrive: true, airborne: true, speed: 100 }));
    const last = r.calls[r.calls.length - 1]!;
    expect(last.strong).toBeCloseTo(0.3, 6);
    expect(last.weak).toBeCloseTo(0.45, 6);
  });

  it('issues at most ~15 effects per second, only on meaningful change, and refreshes a steady rumble', () => {
    const r = rumbleRig();
    const base = 140 * KT;
    // constantly changing chop at 120 Hz for 2 s
    r.run(2, (t) => fakeBoat({ speed: base, wetness: 0.5 + 0.5 * Math.sin(t * 9), immersion: 1 }), 120);
    expect(r.calls.length).toBeLessThanOrEqual(31);
    expect(r.calls.length).toBeGreaterThanOrEqual(8);
    // a perfectly steady rumble is re-issued before each 160 ms effect expires, but not every frame
    const r2 = rumbleRig();
    r2.run(2, fakeBoat({ speed: base, wetness: 1, immersion: 1 }), 120);
    expect(r2.calls.length).toBeGreaterThanOrEqual(15);
    expect(r2.calls.length).toBeLessThanOrEqual(21);
    for (let i = 1; i < r2.calls.length; i++) {
      const gap = r2.calls[i]!.at - r2.calls[i - 1]!.at;
      expect(gap).toBeGreaterThanOrEqual(1 / 15 - 1e-6);
      expect(gap * 1000).toBeLessThan(r2.calls[i - 1]!.duration);
    }
    // output that flips by a lot every single step is still held to the limit
    const flip = rumbleRig();
    flip.run(1, (t) => fakeBoat({ speed: Math.round(t * 120) % 2 === 0 ? base : 0, wetness: 1 }), 120);
    expect(flip.calls.length).toBeLessThanOrEqual(16);
    expect(flip.calls.length).toBeGreaterThanOrEqual(8);
    // launch/touchdown chatter may bypass the 15 Hz limit, but only down to a 40 ms gap
    const chatter = rumbleRig();
    chatter.run(1, (t) => fakeBoat({ speed: base, wetness: 1, airborne: Math.round(t * 120) % 2 === 0 }), 120);
    expect(chatter.calls.length).toBeLessThanOrEqual(26);
    // a burst of events cannot flood the actuator either
    const r3 = rumbleRig();
    for (let i = 0; i < 50; i++) { r3.h.bus.emit('collide:wall', 0, 0.5); r3.run(0.01, null, 100); }
    expect(r3.calls.length).toBeLessThanOrEqual(30);
  });

  it('each issued effect carries the full current mix (pulse over thrum over water)', () => {
    const r = rumbleRig();
    const boat = fakeBoat({ overdrive: true, speed: 140 * KT, wetness: 1 });
    r.run(0.3, boat);
    r.h.bus.emit('land', 0, 2);
    r.run(0.1, boat);
    const mixed = r.calls.filter((c) => c.strong === 1)[0]!;
    expect(mixed.weak).toBeCloseTo(0.7, 6);
    r.run(0.5, boat);
    const settled = r.calls[r.calls.length - 1]!;
    expect(settled.strong).toBeCloseTo(0.3, 6);
    expect(settled.weak).toBeCloseTo(0.45, 6); // thrum (0.45) beats the water layer (0.28)
  });

  it('rumble(strong, weak, ms) plays a pulse', () => {
    const r = rumbleRig();
    r.h.im.rumble(0.6, 0.2, 120);
    expect(r.calls.length).toBe(1);
    expect(r.calls[0]).toMatchObject({ strong: 0.6, weak: 0.2 });
    expect(r.calls[0]!.duration).toBeLessThanOrEqual(120);
  });

  it('setRumbleEnabled(false) stops everything at once and ignores later calls', () => {
    const r = rumbleRig();
    r.h.bus.emit('overdrive:on', 0);
    r.run(0.1, fakeBoat({ overdrive: true, speed: 100 }));
    const before = r.calls.length;
    expect(before).toBeGreaterThan(0);
    r.h.im.setRumbleEnabled(false);
    expect(r.resets()).toBeGreaterThanOrEqual(1);
    r.h.im.rumble(1, 1, 300);
    r.h.bus.emit('collide:wall', 0, 1);
    r.run(1, fakeBoat({ overdrive: true, speed: 140 * KT, wetness: 1 }));
    expect(r.calls.length).toBe(before);
    r.h.im.setRumbleEnabled(true);
    r.run(0.3, fakeBoat({ overdrive: true }));
    expect(r.calls.length).toBeGreaterThan(before);
  });

  it('falls back to hapticActuators[0].pulse and survives rejected or throwing effects', async () => {
    const legacy = rumbleRig('legacy');
    legacy.h.im.rumble(0.5, 0.9, 100);
    expect(legacy.pulses).toEqual([{ value: 0.9, ms: 100 }]);
    legacy.run(0.3, fakeBoat({ speed: 140 * KT, wetness: 1 }));
    expect(legacy.pulses.length).toBeGreaterThan(1);

    const rejecting = rumbleRig('reject');
    rejecting.h.bus.emit('collide:wall', 0, 1);
    rejecting.run(0.3, fakeBoat({ speed: 140 * KT, wetness: 1 }));
    expect(rejecting.calls.length).toBeGreaterThan(1);
    await new Promise((resolve) => setTimeout(resolve, 5)); // an unhandled rejection would fail the run

    const throwing = rumbleRig('throw');
    expect(() => {
      throwing.h.bus.emit('collide:wall', 0, 1);
      throwing.run(0.3, fakeBoat({ speed: 140 * KT, wetness: 1 }));
      throwing.h.im.setRumbleEnabled(false);
    }).not.toThrow();
  });

  it('continuous haptics only follow the player boat (id 0)', () => {
    const r = rumbleRig();
    r.run(0.5, fakeBoat({ id: 3, speed: 140 * KT, wetness: 1, overdrive: true }));
    expect(r.calls.length).toBe(0);
    r.run(0.2, fakeBoat({ id: 0, speed: 140 * KT, wetness: 1 }));
    expect(r.calls.length).toBeGreaterThan(0);
  });

  it('is a no-op without a pad, and picks one up when it appears', () => {
    const h = harness();
    h.bus.emit('collide:wall', 0, 1);
    h.im.updateHaptics(0.016, fakeBoat());
    h.im.rumble(1, 1, 100);
    const calls: number[] = [];
    h.setPads([makePad({ vibrationActuator: { playEffect: () => { calls.push(1); return Promise.resolve('complete'); } } })]);
    for (let i = 0; i < 40; i++) h.im.updateHaptics(0.016, null);
    h.im.rumble(1, 1, 100);
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });

  it('focus loss stops the rumble', () => {
    const r = rumbleRig();
    r.h.bus.emit('collide:wall', 0, 1);
    r.h.fire('blur');
    expect(r.resets()).toBeGreaterThanOrEqual(1);
    const n = r.calls.length;
    r.run(0.5, null);
    expect(r.calls.length).toBe(n); // the interrupted pulse does not resume
  });
});

// ───────────────────────────── dispose ─────────────────────────────

describe('dispose', () => {
  it('removes every listener it added and stops reacting to input and bus events', () => {
    const r = rumbleRig();
    const h = r.h;
    const busListeners = (): number => {
      let n = 0;
      for (const list of (h.bus as unknown as { listeners: Map<string, unknown[]> }).listeners.values()) n += list.length;
      return n;
    };
    expect(h.listenerCount()).toBeGreaterThan(0);
    expect(busListeners()).toBeGreaterThan(0);
    h.im.dispose();
    expect(h.listenerCount()).toBe(0);
    expect(busListeners()).toBe(0);
    h.key('down', 'KeyW');
    h.im.poll(0.016, false);
    expect(h.im.boat.throttle).toBe(0);
    const n = r.calls.length;
    h.bus.emit('collide:wall', 0, 1);
    h.bus.emit('overdrive:on', 0);
    h.im.rumble(1, 1, 100);
    h.im.updateHaptics(0.1, fakeBoat({ speed: 100 }));
    expect(r.calls.length).toBe(n);
    h.im.dispose(); // idempotent
  });

  it('removes the document listener too, with the same options it added them with', () => {
    const added: Array<[string, unknown, unknown]> = [];
    const removed: Array<[string, unknown, unknown]> = [];
    const target = {
      addEventListener: (t: string, f: unknown, c: unknown) => { added.push([t, f, c]); },
      removeEventListener: (t: string, f: unknown, c: unknown) => { removed.push([t, f, c]); },
      document: {
        addEventListener: (t: string, f: unknown, c: unknown) => { added.push([`doc:${t}`, f, c]); },
        removeEventListener: (t: string, f: unknown, c: unknown) => { removed.push([`doc:${t}`, f, c]); },
      },
    };
    const im = createInputManager(new EventBus(), target as unknown as Window);
    im.dispose();
    expect(added.length).toBeGreaterThanOrEqual(5);
    expect(removed.length).toBe(added.length);
    for (const a of added) expect(removed).toContainEqual(a);
  });
});
