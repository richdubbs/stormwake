import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import {
  PhoneHaptics, VIBRATE_MAX_MS, VIBRATE_MIN_GAP_MS, vibrationMs, type VibrationEvent,
} from '../src/ui/touch/haptics';
import {
  angleDelta, leanDeg, requestTiltPermission, screenAngleOf, TILT_FULL_LOCK_DEG, TiltSteer, wheelAngleDeg, worldUpInScreen,
} from '../src/ui/touch/tilt';

const DEG = Math.PI / 180;
/**
 * The orientation the browser would report for a phone held upright like a wheel, turned `theta` degrees clockwise
 * (seen by the player), in a screen orientation `angle`. Built from the rotation matrix, independently of the code
 * under test: R = Rz(alpha) Rx(beta) Ry(gamma), world up in the device frame is the third row of R.
 */
function poseForWheel(thetaDeg: number, angle: number): { beta: number; gamma: number } {
  // up vector in the screen frame for a clockwise roll of theta: tilts toward screen-left
  const ux = -Math.sin(thetaDeg * DEG);
  const uy = Math.cos(thetaDeg * DEG);
  // screen -> device axes (the inverse of worldUpInScreen's basis)
  let d: [number, number];
  switch (((angle / 90) % 4 + 4) % 4) {
    case 1: d = [uy, -ux]; break; // screen up = device +x, screen right = device -y
    case 2: d = [-ux, -uy]; break;
    case 3: d = [-uy, ux]; break;
    default: d = [ux, uy];
  }
  const [dx, dy] = d;
  // invert u = (-sin g cos b, sin b, cos g cos b) with dz = 0: cos g = 0 when cos b != 0, so g = +-90 deg
  const beta = Math.asin(Math.max(-1, Math.min(1, dy))) / DEG;
  const gamma = (dx === 0 ? 0 : (-dx / Math.cos(beta * DEG) > 0 ? 90 : -90));
  return { beta, gamma };
}

describe('tilt maths', () => {
  it('portrait upright is a zero wheel angle; turning clockwise is positive, counter-clockwise negative', () => {
    expect(wheelAngleDeg(90, 0, 0)).toBeCloseTo(0, 6);
    for (const angle of [0, 90, 180, 270]) {
      for (const theta of [-60, -30, -10, 0, 10, 30, 60]) {
        const { beta, gamma } = poseForWheel(theta, angle);
        expect(wheelAngleDeg(beta, gamma, angle), `angle ${angle} theta ${theta}`).toBeCloseTo(theta, 4);
      }
    }
  });

  it('a phone lying flat has no wheel angle', () => {
    expect(wheelAngleDeg(0, 0, 0)).toBeNull();
    expect(wheelAngleDeg(5, 3, 90)).toBeNull();
    expect(wheelAngleDeg(90, 0, 0)).not.toBeNull();
  });

  it('an upright phone has world-up along screen-up in every screen orientation', () => {
    // Held upright with the glass vertical, which device edge points at the sky depends on how the screen is rotated:
    // angle 0 the top edge (beta 90), 90 the right edge (gamma -90), 180 the bottom edge (beta -90), 270 the left edge (gamma 90).
    const poses: [number, number, number][] = [[0, 90, 0], [90, 0, -90], [180, -90, 0], [270, 0, 90]];
    for (const [angle, beta, gamma] of poses) {
      const up = worldUpInScreen(beta, gamma, angle);
      expect(up.up, `angle ${angle}`).toBeCloseTo(1, 6);
      expect(up.right, `angle ${angle}`).toBeCloseTo(0, 6);
      expect(up.normal, `angle ${angle}`).toBeCloseTo(0, 6);
      expect(wheelAngleDeg(beta, gamma, angle)).toBeCloseTo(0, 6);
    }
  });

  it('lean is positive when the glass faces up and zero when upright', () => {
    expect(leanDeg(90, 0, 0)).toBeCloseTo(0, 6);
    expect(leanDeg(0, 0, 0)).toBeCloseTo(90, 6);
    expect(leanDeg(180, 0, 0)).toBeCloseTo(-90, 6);
    expect(leanDeg(60, 0, 0)).toBeCloseTo(30, 6);
  });

  it('angle differences wrap', () => {
    expect(angleDelta(170, -170)).toBe(-20);
    expect(angleDelta(-170, 170)).toBe(20);
    expect(angleDelta(10, 5)).toBe(5);
  });
});

describe('TiltSteer', () => {
  const feed = (t: TiltSteer, theta: number, angle = 90, ms = 0, leanBeta = 0) => {
    const { beta, gamma } = poseForWheel(theta, angle);
    return t.update(beta + leanBeta, gamma, angle, ms);
  };

  it('the first sample is the neutral pose, whatever angle the phone is held at', () => {
    const t = new TiltSteer();
    const out = feed(t, 25, 90, 0);
    expect(out.steer).toBeCloseTo(0, 6);
  });

  it('turning clockwise steers right, full lock at the limit, and it clamps', () => {
    const t = new TiltSteer();
    feed(t, 0, 90, 0);
    let out = { steer: 0, pitch: 0 };
    for (let i = 1; i < 60; i++) out = feed(t, TILT_FULL_LOCK_DEG / 2, 90, i * 16);
    expect(out.steer).toBeGreaterThan(0.45);
    expect(out.steer).toBeLessThan(0.55);
    for (let i = 60; i < 140; i++) out = feed(t, 80, 90, i * 16);
    expect(out.steer).toBeCloseTo(1, 3);
    for (let i = 140; i < 260; i++) out = feed(t, -80, 90, i * 16);
    expect(out.steer).toBeCloseTo(-1, 3);
  });

  it('calibrate() makes the current pose neutral again', () => {
    const t = new TiltSteer();
    feed(t, 0, 0, 0);
    let out = { steer: 0, pitch: 0 };
    for (let i = 1; i < 80; i++) out = feed(t, 20, 0, i * 16);
    expect(out.steer).toBeGreaterThan(0.5);
    t.calibrate();
    for (let i = 80; i < 200; i++) out = feed(t, 20, 0, i * 16);
    expect(Math.abs(out.steer)).toBeLessThan(0.02);
  });

  it('tipping the top edge toward the player is bow up, away from the player bow down', () => {
    const t = new TiltSteer();
    feed(t, 0, 0, 0);
    let out = { steer: 0, pitch: 0 };
    // beta past 90 (upright): the top edge tips toward the player and the glass starts to face the floor
    for (let i = 1; i < 80; i++) out = feed(t, 0, 0, i * 16, 10);
    expect(out.pitch).toBeGreaterThan(0.3);
    expect(Math.abs(out.steer)).toBeLessThan(0.01);
    for (let i = 80; i < 200; i++) out = feed(t, 0, 0, i * 16, -10);
    expect(out.pitch).toBeLessThan(-0.3);
  });

  it('keeps its last value while the phone is flat and ignores missing samples', () => {
    const t = new TiltSteer();
    feed(t, 0, 0, 0);
    let out = { steer: 0, pitch: 0 };
    for (let i = 1; i < 60; i++) out = feed(t, 20, 0, i * 16);
    const keep = out.steer;
    out = t.update(0, 0, 0, 2000);
    expect(out.steer).toBe(keep);
    out = t.update(null, null, 0, 2100);
    expect(out.steer).toBe(keep);
  });
});

describe('tilt permission', () => {
  const fakeWin = (ctor: unknown): Window => ({ DeviceOrientationEvent: ctor } as unknown as Window);
  it('no sensor event at all is "unsupported"; a browser with no permission step is granted', async () => {
    expect(await requestTiltPermission({} as unknown as Window)).toBe('unsupported');
    expect(await requestTiltPermission(fakeWin(function () { /* no requestPermission */ }))).toBe('granted');
  });
  it('iOS style: the answer of requestPermission, and a rejection is denied', async () => {
    expect(await requestTiltPermission(fakeWin({ requestPermission: () => Promise.resolve('granted') }))).toBe('granted');
    expect(await requestTiltPermission(fakeWin({ requestPermission: () => Promise.resolve('denied') }))).toBe('denied');
    expect(await requestTiltPermission(fakeWin({ requestPermission: () => Promise.reject(new Error('needs a tap')) }))).toBe('denied');
  });
  it('the screen angle comes from screen.orientation, else the old window.orientation', () => {
    expect(screenAngleOf({ screen: { orientation: { angle: 90 } } } as unknown as Window)).toBe(90);
    expect(screenAngleOf({ screen: {}, orientation: -90 } as unknown as Window)).toBe(270);
    expect(screenAngleOf({} as unknown as Window)).toBe(0);
  });
});

describe('phone vibration', () => {
  const make = (enabled = true) => {
    const calls: number[] = [];
    let t = 1000;
    const h = new PhoneHaptics({ vibrate: (ms) => { calls.push(ms); return true; }, now: () => t, enabled: () => enabled });
    return { h, calls, advance: (ms: number) => { t += ms; } };
  };

  it('maps events to short bounded pulses', () => {
    const events: VibrationEvent[] = ['press', 'overdrive', 'land', 'slam', 'aegis', 'wall', 'boat', 'explode', 'reset'];
    for (const e of events) {
      for (const v of [0, 0.5, 1, 3, 20]) {
        const ms = vibrationMs(e, v);
        expect(ms).toBeGreaterThanOrEqual(0);
        expect(ms).toBeLessThanOrEqual(VIBRATE_MAX_MS);
      }
    }
    expect(vibrationMs('wall', 0.01)).toBe(0);
    expect(vibrationMs('wall', 1)).toBeGreaterThan(vibrationMs('wall', 0.3));
    expect(vibrationMs('land', 2)).toBeGreaterThan(vibrationMs('land', 0.1));
  });

  it('honours the Rumble setting and a browser without vibrate', () => {
    const off = make(false);
    expect(off.h.pulse('overdrive')).toBe(false);
    expect(off.calls).toEqual([]);
    const none = new PhoneHaptics({ vibrate: undefined, now: () => 0, enabled: () => true });
    expect(none.available).toBe(false);
    expect(none.pulse('overdrive')).toBe(false);
  });

  it('rate-limits scrapes but always lets a landing or an explosion through', () => {
    const { h, calls, advance } = make();
    expect(h.pulse('wall', 0.8)).toBe(true);
    advance(VIBRATE_MIN_GAP_MS / 2);
    expect(h.pulse('wall', 0.8)).toBe(false);
    expect(h.pulse('land', 2)).toBe(true);
    advance(VIBRATE_MIN_GAP_MS + 1);
    expect(h.pulse('wall', 0.8)).toBe(true);
    expect(calls.length).toBe(3);
  });

  it('only the player is felt on the bus', () => {
    const { h, calls, advance } = make();
    const bus = new EventBus();
    const off = h.bind(bus);
    bus.emit('overdrive:on', 3);
    expect(calls).toEqual([]);
    bus.emit('overdrive:on', 0);
    expect(calls.length).toBe(1);
    advance(500);
    bus.emit('collide:wall', 0, 0.9);
    advance(500);
    bus.emit('collide:wall', 5, 0.9);
    expect(calls.length).toBe(2);
    off();
    advance(500);
    bus.emit('overdrive:on', 0);
    expect(calls.length).toBe(2);
  });
});
