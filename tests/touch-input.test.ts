import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInputManager, steerCurve, throttleCurve, type InputManager } from '../src/core/InputManager';
import type { BoatInput } from '../src/core/types';
import { TouchController } from '../src/ui/touch/controller';
import { touchLayout, ZERO_INSETS, type Circle, type TouchLayout } from '../src/ui/touch/layout';

/**
 * The real InputManager with a real TouchController behind it, driven by synthetic pointer events and a fake window:
 * what the simulation would read is what is asserted.
 */

type Handler = (e: unknown) => void;

function rig(opts: { auto?: boolean; w?: number; h?: number; mirror?: boolean } = {}) {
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
  const tc = new TouchController({ autoThrottle: opts.auto ?? true, tilt: false });
  const l: TouchLayout = touchLayout(opts.w ?? 844, opts.h ?? 390, ZERO_INSETS, { size: 1, manualThrottle: !(opts.auto ?? true), mirror: opts.mirror ?? false });
  tc.setLayout(l);
  im.setTouchSource(tc);
  const fire = (type: string, e: Record<string, unknown> = {}): void => { for (const fn of [...listeners.get(type) ?? []]) fn({ preventDefault() { /* */ }, ...e }); };
  /** One rendered frame of `ms`, with one fixed step reading the boat. */
  let lastActions = { pause: false, cameraToggle: false, lookBack: false };
  const frame = (ms = 16, airborne = false): BoatInput => {
    im.poll(ms / 1000, airborne);
    const seen = { ...im.boat };
    lastActions = { pause: im.actions.pause, cameraToggle: im.actions.cameraToggle, lookBack: im.actions.lookBack };
    im.endFrame(1);
    clock += ms;
    return seen;
  };
  const settle = (n = 30, airborne = false): BoatInput => { let b = frame(16, airborne); for (let i = 1; i < n; i++) b = frame(16, airborne); return b; };
  let nextId = 1;
  const touch = {
    down: (x: number, y: number): number => { const id = nextId++; tc.pointerDown({ pointerId: id, clientX: x, clientY: y }); return id; },
    move: (id: number, x: number, y: number): void => tc.pointerMove({ pointerId: id, clientX: x, clientY: y }),
    up: (id: number, x: number, y: number): void => tc.pointerUp({ pointerId: id, clientX: x, clientY: y }),
  };
  const c = (k: Circle): [number, number] => [k.cx, k.cy];
  return { im, tc, l, fire, frame, settle, touch, c, actions: () => lastActions, tick: (ms: number) => { clock += ms; } };
}

describe('touch merged into the input manager', () => {
  it('auto throttle: full throttle with no finger down, none while BRAKE is held, and back on release', () => {
    const r = rig();
    expect(r.frame().throttle).toBe(throttleCurve(1));
    const id = r.touch.down(...r.c(r.l.brake));
    const b = r.frame();
    expect(b.brake).toBe(1);
    expect(b.throttle).toBe(0);
    r.touch.up(id, ...r.c(r.l.brake));
    r.frame();
    expect(r.frame().brake).toBe(0);
    expect(r.frame().throttle).toBe(throttleCurve(1));
  });

  it('manual throttle: nothing without a finger; the THROTTLE button holds it', () => {
    const r = rig({ auto: false });
    expect(r.frame().throttle).toBe(0);
    const id = r.touch.down(...r.c(r.l.throttle!));
    expect(r.frame().throttle).toBe(1);
    r.touch.up(id, ...r.c(r.l.throttle!));
    r.frame();
    expect(r.frame().throttle).toBe(0);
  });

  it('steering: the finger position on the slider goes through the keyboard curve and the smoothing', () => {
    const r = rig();
    const p = r.l.steerPill;
    const cx = p.x + p.w / 2;
    const half = (p.w / 2) * 0.92;
    const id = r.touch.down(cx + half * 0.6, p.y + p.h / 2);
    const first = r.frame().steer;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(steerCurve(0.6)); // smoothed, not a jump
    const settled = r.settle(40).steer;
    expect(settled).toBeCloseTo(steerCurve(0.6), 2);
    r.touch.move(id, cx - half * 2, p.y + p.h / 2);
    expect(r.settle(40).steer).toBeCloseTo(-1, 2);
    r.touch.move(id, cx + 2, p.y + p.h / 2); // inside the dead zone
    expect(Math.abs(r.settle(60).steer)).toBeLessThan(0.01);
    r.touch.up(id, cx, p.y);
    expect(r.settle(40).steer).toBe(0);
  });

  it('the keyboard and the touch slider merge by magnitude (the larger wins)', () => {
    const r = rig();
    const p = r.l.steerPill;
    const cx = p.x + p.w / 2;
    r.touch.down(cx - (p.w / 2) * 0.5, p.y + p.h / 2); // gentle left
    r.fire('keydown', { code: 'KeyD', timeStamp: 0, repeat: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false });
    expect(r.settle(40).steer).toBeCloseTo(1, 2); // full right key beats the gentle left finger
  });

  it('BOOST and JUMP are holds that the keyboard path does not need; a tap shorter than a frame is still shown for a frame', () => {
    const r = rig();
    const id = r.touch.down(...r.c(r.l.boost));
    expect(r.frame().boost).toBe(true);
    expect(r.frame().boost).toBe(true);
    r.touch.up(id, ...r.c(r.l.boost));
    expect(r.frame().boost).toBe(false);
    // down and up between two polls
    const j = r.touch.down(...r.c(r.l.jump));
    r.touch.up(j, ...r.c(r.l.jump));
    expect(r.frame().jump).toBe(true);
    expect(r.frame().jump).toBe(false);
  });

  it('pitch counts only while airborne, and a finger above the slider is bow up', () => {
    const r = rig();
    const p = r.l.steerPill;
    const cx = p.x + p.w / 2;
    const id = r.touch.down(cx, p.y + p.h / 2);
    r.touch.move(id, cx, p.y + p.h / 2 - r.l.pitchRange);
    expect(r.settle(40, false).pitch).toBe(0);
    expect(r.settle(40, true).pitch).toBeGreaterThan(0.9);
    r.touch.move(id, cx, p.y + p.h / 2 + r.l.pitchRange);
    expect(r.settle(40, true).pitch).toBeLessThan(-0.5);
  });

  it('RESET needs a hold and then reaches boat.reset once; PAUSE and CAMERA fire on a tap', () => {
    const r = rig();
    const rid = r.touch.down(...r.c(r.l.reset));
    r.frame(100);
    expect(r.im.boat.reset).toBe(false);
    for (let i = 0; i < 20; i++) r.frame(16); // 0.32 s more: past the 0.35 s hold
    expect(r.im.boat.reset).toBe(true);
    r.im.boat.reset = false; // the sim clears it
    r.frame(200);
    expect(r.im.boat.reset).toBe(false);
    r.touch.up(rid, ...r.c(r.l.reset));

    const pid = r.touch.down(...r.c(r.l.pause));
    r.frame();
    expect(r.actions().pause).toBe(false);
    r.touch.up(pid, ...r.c(r.l.pause));
    r.frame();
    expect(r.actions().pause).toBe(true);
    r.frame();
    expect(r.actions().pause).toBe(false);

    const cid = r.touch.down(...r.c(r.l.camera));
    r.touch.up(cid, ...r.c(r.l.camera));
    r.frame();
    expect(r.actions().cameraToggle).toBe(true);
    r.frame();
    expect(r.actions().cameraToggle).toBe(false);
  });

  it('holding CAMERA looks back and does not toggle the camera', () => {
    const r = rig();
    const cid = r.touch.down(...r.c(r.l.camera));
    for (let i = 0; i < 24; i++) r.frame(16); // 0.38 s: the poll step is clamped per frame, so it takes several
    expect(r.actions().lookBack).toBe(true);
    r.touch.up(cid, ...r.c(r.l.camera));
    r.frame();
    expect(r.actions().cameraToggle).toBe(false);
    expect(r.frame().boost).toBe(false);
    expect(r.actions().lookBack).toBe(false);
  });

  it('Dive and Vault: a BOOST press in the same frame as the BRAKE release is shown one frame after the release', () => {
    const r = rig();
    const brake = r.touch.down(...r.c(r.l.brake));
    expect(r.frame().brake).toBe(1);
    r.touch.up(brake, ...r.c(r.l.brake));
    const boost = r.touch.down(...r.c(r.l.boost));
    const f1 = r.frame();
    expect(f1.brake).toBe(0);
    expect(f1.boost).toBe(false);
    const f2 = r.frame();
    expect(f2.boost).toBe(true);
    r.touch.up(boost, ...r.c(r.l.boost));
  });

  it('records press and release stamps for the start rhythm (throttle, brake, boost)', () => {
    const r = rig();
    r.tick(1000);
    const id = r.touch.down(...r.c(r.l.brake));
    r.frame();
    expect(r.im.edges.brakePressAt).toBe(1000);
    r.touch.up(id, ...r.c(r.l.brake));
    r.tick(50);
    r.frame();
    r.frame();
    expect(r.im.edges.brakeReleaseAt).toBeGreaterThan(1000);
    const b = r.touch.down(...r.c(r.l.boost));
    r.frame();
    expect(r.im.edges.boostPressAt).toBeGreaterThan(0);
    r.touch.up(b, ...r.c(r.l.boost));
  });

  it('everything is let go on window blur, when the context leaves drive, and on dispose', () => {
    const r = rig();
    r.touch.down(...r.c(r.l.boost));
    r.touch.down(...r.c(r.l.brake));
    expect(r.frame().boost).toBe(true);
    r.fire('blur');
    const after = r.frame();
    expect(after.boost).toBe(false);
    expect(after.brake).toBe(0);
    expect(after.throttle).toBe(throttleCurve(1));

    const j = r.touch.down(...r.c(r.l.jump));
    expect(j).toBeGreaterThan(0);
    expect(r.frame().jump).toBe(true);
    r.im.setContext('menu');
    r.im.setContext('drive');
    expect(r.frame().jump).toBe(false);

    r.touch.down(...r.c(r.l.boost));
    r.im.dispose();
    expect(r.tc.boost).toBe(false);
  });

  it('removing the source stops the merge and lets go', () => {
    const r = rig();
    r.touch.down(...r.c(r.l.boost));
    r.frame();
    r.im.setTouchSource(null);
    expect(r.tc.boost).toBe(false);
    const b = r.frame();
    expect(b.boost).toBe(false);
    expect(b.throttle).toBe(0);
  });

  it('two thumbs at once: steering and boost together, and a third finger on nothing changes nothing', () => {
    const r = rig();
    const p = r.l.steerPill;
    r.touch.down(p.x + p.w * 0.9, p.y + p.h / 2);
    r.touch.down(...r.c(r.l.boost));
    r.touch.down(422, 195); // the middle of the screen: not a control
    const b = r.settle(40);
    expect(b.steer).toBeGreaterThan(0.5);
    expect(b.boost).toBe(true);
    expect(b.throttle).toBe(throttleCurve(1));
  });
});
