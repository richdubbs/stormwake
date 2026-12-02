import { describe, expect, it } from 'vitest';
import { HOLD_RELEASE_RADII, LOOK_BACK_HOLD_S, PITCH_DEADZONE, RESET_HOLD_S } from '../src/ui/touch/config';
import { TouchController, type ControlId } from '../src/ui/touch/controller';
import { touchLayout, type Circle, type TouchLayout } from '../src/ui/touch/layout';

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const mk = (opts: { auto?: boolean; tilt?: boolean; manual?: boolean; vw?: number; vh?: number } = {}) => {
  const layout: TouchLayout = touchLayout(opts.vw ?? 844, opts.vh ?? 390, NO_INSETS, { size: 1, manualThrottle: opts.manual ?? false, mirror: false });
  const c = new TouchController({ autoThrottle: opts.auto ?? true, tilt: opts.tilt ?? false });
  c.setLayout(layout);
  return { c, l: layout };
};
const at = (id: number, x: number, y: number) => ({ pointerId: id, clientX: x, clientY: y });
const centre = (b: Circle) => [b.cx, b.cy] as const;
const down = (c: TouchController, id: number, b: Circle): ControlId | null => c.pointerDown(at(id, ...centre(b)));

describe('steering', () => {
  it('reads the finger x across the slider: centre 0, ends +-1, clamped, released 0', () => {
    const { c, l } = mk();
    const p = l.steerPill;
    const cy = p.y + p.h / 2;
    const mid = p.x + p.w / 2;
    expect(c.pointerDown(at(1, mid, cy))).toBe('steer');
    expect(c.steer).toBeCloseTo(0, 9);
    c.pointerMove(at(1, mid + p.w / 4, cy));
    expect(c.steer).toBeGreaterThan(0.4);
    expect(c.steer).toBeLessThan(0.6);
    c.pointerMove(at(1, p.x + p.w, cy));
    expect(c.steer).toBe(1);
    c.pointerMove(at(1, p.x - 40, cy));
    expect(c.steer).toBe(-1);
    c.pointerUp(at(1, p.x, cy));
    expect(c.steer).toBe(0);
    expect(c.isDown('steer')).toBe(false);
  });

  it('steering is monotonic across the slider', () => {
    const { c, l } = mk();
    const p = l.steerPill;
    const cy = p.y + p.h / 2;
    c.pointerDown(at(1, p.x + 5, cy));
    let prev = -2;
    for (let x = p.x; x <= p.x + p.w; x += 4) {
      c.pointerMove(at(1, x, cy));
      expect(c.steer).toBeGreaterThanOrEqual(prev);
      prev = c.steer;
    }
  });

  it('vertical drag above the slider is bow-up pitch with a dead zone; below is bow-down; level is 0', () => {
    const { c, l } = mk();
    const p = l.steerPill;
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;
    c.pointerDown(at(1, cx, cy));
    expect(c.pitch).toBe(0);
    c.pointerMove(at(1, cx, cy - l.pitchRange * PITCH_DEADZONE * 0.9));
    expect(c.pitch).toBe(0); // inside the dead zone: sloppy thumbs do not pitch
    c.pointerMove(at(1, cx, cy - l.pitchRange));
    expect(c.pitch).toBe(1);
    c.pointerMove(at(1, cx, cy + l.pitchRange));
    expect(c.pitch).toBe(-1);
    c.pointerMove(at(1, cx, cy - l.pitchRange * 0.64));
    expect(c.pitch).toBeGreaterThan(0.3);
    expect(c.pitch).toBeLessThan(0.7);
  });

  it('with tilt on, a finger on the slider does nothing and the tilt feed steers', () => {
    const { c, l } = mk({ tilt: true });
    const p = l.steerPill;
    expect(c.pointerDown(at(1, p.x + p.w / 2, p.y + p.h / 2))).toBeNull();
    c.feedTilt(0.4, -0.2);
    expect(c.steer).toBeCloseTo(0.4);
    expect(c.pitch).toBeCloseTo(-0.2);
    c.feedTilt(5, 5);
    expect(c.steer).toBe(1);
    c.setTilt(false);
    expect(c.steer).toBe(0);
    c.feedTilt(0.9, 0.9); // ignored while tilt is off
    expect(c.steer).toBe(0);
  });
});

describe('multi-touch and hold buttons', () => {
  it('steering and boost work at the same time, each on its own finger', () => {
    const { c, l } = mk();
    const p = l.steerPill;
    c.pointerDown(at(1, p.x + p.w * 0.9, p.y + p.h / 2));
    expect(down(c, 2, l.boost)).toBe('boost');
    c.poll(0.016);
    expect(c.steer).toBeGreaterThan(0.5);
    expect(c.boost).toBe(true);
    c.pointerUp(at(1, 0, 0));
    expect(c.steer).toBe(0);
    expect(c.boost).toBe(true); // the other finger is still down
    c.pointerUp(at(2, ...centre(l.boost)));
    c.poll(0.016); // the one-frame latch
    c.poll(0.016);
    expect(c.boost).toBe(false);
  });

  it('boost, jump and brake are holds', () => {
    const { c, l } = mk();
    down(c, 1, l.boost);
    down(c, 2, l.jump);
    down(c, 3, l.brake);
    c.poll(0.016);
    expect([c.boost, c.jump, c.brake]).toEqual([true, true, 1]);
    c.pointerUp(at(2, 0, 0));
    c.poll(0.016);
    c.poll(0.016);
    expect([c.boost, c.jump, c.brake]).toEqual([true, false, 1]);
    c.releaseAll();
    expect([c.boost, c.jump, c.brake, c.steer]).toEqual([false, false, 0, 0]);
  });

  it('a press shorter than one frame is still shown for exactly one poll', () => {
    const { c, l } = mk();
    down(c, 1, l.jump);
    c.pointerUp(at(1, ...centre(l.jump)));
    expect(c.isDown('jump')).toBe(false);
    c.poll(0.016);
    expect(c.jump).toBe(true);
    c.poll(0.016);
    expect(c.jump).toBe(false);
  });

  it('a held finger rolls onto the neighbouring hold button, and lets go far from its own', () => {
    const { c, l } = mk();
    down(c, 1, l.boost);
    c.poll(0.016);
    expect(c.boost).toBe(true);
    c.pointerMove(at(1, ...centre(l.jump)));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.boost).toBe(false);
    expect(c.jump).toBe(true);
    // wander far away from every button: the hold is released
    c.pointerMove(at(1, l.jump.cx - l.jump.r * (HOLD_RELEASE_RADII + 1), l.jump.cy - l.jump.r * 3));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.jump).toBe(false);
    // ...and coming back onto a button presses it again
    c.pointerMove(at(1, ...centre(l.brake)));
    expect(c.brake).toBe(1);
  });

  it('drifting a little off a held button keeps it held', () => {
    const { c, l } = mk();
    down(c, 1, l.boost);
    c.pointerMove(at(1, l.boost.cx + l.boost.r * 1.5, l.boost.cy + l.boost.r * 0.2)); // toward the screen edge, away from the neighbours
    c.poll(0.016);
    c.poll(0.016);
    expect(c.boost).toBe(true);
  });

  it('a second finger on a busy hold takes it over, so a lost finger cannot block the button', () => {
    const { c, l } = mk();
    down(c, 1, l.brake);
    down(c, 2, l.brake);
    c.pointerUp(at(1, 0, 0)); // the first finger's lift is now a stale event
    expect(c.brake).toBe(1);
    c.pointerUp(at(2, ...centre(l.brake)));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.brake).toBe(0);
  });

  it('a touch that lands on nothing is not taken', () => {
    const { c, l } = mk();
    expect(c.pointerDown(at(1, l.area.x + l.area.w / 2, l.area.y + 30))).toBeNull();
    expect(c.activePointers).toBe(0);
  });

  it('pointercancel releases', () => {
    const { c, l } = mk();
    down(c, 1, l.boost);
    c.pointerCancel(at(1, 0, 0));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.boost).toBe(false);
    expect(c.activePointers).toBe(0);
  });
});

describe('throttle', () => {
  it('is automatic by default: full, except while braking', () => {
    const { c, l } = mk();
    expect(c.throttle).toBe(1);
    down(c, 1, l.brake);
    c.poll(0.016);
    expect(c.throttle).toBe(0);
    expect(c.brake).toBe(1);
    c.pointerUp(at(1, ...centre(l.brake)));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.throttle).toBe(1);
  });

  it('with auto throttle off, only the THROTTLE button holds it', () => {
    const { c, l } = mk({ auto: false, manual: true });
    expect(l.throttle).not.toBeNull();
    expect(c.throttle).toBe(0);
    expect(down(c, 1, l.throttle!)).toBe('throttle');
    c.poll(0.016);
    expect(c.throttle).toBe(1);
    c.pointerUp(at(1, 0, 0));
    c.poll(0.016);
    c.poll(0.016);
    expect(c.throttle).toBe(0);
  });

  it('the throttle button does not exist while auto throttle is on', () => {
    const { c, l } = mk({ auto: true });
    expect(l.throttle).toBeNull();
    expect(c.buttonAt(l.boost.cx - 200, l.boost.cy)).toBeNull();
    c.setAutoThrottle(false);
    expect(c.throttle).toBe(0);
  });
});

describe('Dive-and-Vault order', () => {
  it('a jump pressed in the same frame as a brake release is shown one frame after the brake', () => {
    const { c, l } = mk();
    down(c, 1, l.brake);
    c.poll(0.016);
    expect(c.brake).toBe(1);
    c.pointerUp(at(1, ...centre(l.brake)));
    down(c, 2, l.jump); // same interval as the release
    c.poll(0.016);
    expect(c.brake).toBe(0);
    expect(c.jump).toBe(false); // withheld: the sim sees the brake first
    c.poll(0.016);
    expect(c.jump).toBe(true);
  });

  it('a jump that was already held is not withheld, and a later press is shown at once', () => {
    const { c, l } = mk();
    down(c, 2, l.jump);
    down(c, 1, l.brake);
    c.poll(0.016);
    c.poll(0.016);
    c.pointerUp(at(1, ...centre(l.brake)));
    c.poll(0.016);
    expect(c.jump).toBe(true);
    c.pointerUp(at(2, ...centre(l.jump)));
    c.poll(0.016);
    c.poll(0.016);
    down(c, 3, l.jump);
    c.poll(0.016);
    expect(c.jump).toBe(true);
  });
});

describe('pause, camera and reset', () => {
  it('PAUSE fires when the finger lifts on the button, once', () => {
    const { c, l } = mk();
    down(c, 1, l.pause);
    expect(c.takePause()).toBe(false); // not on the press
    c.pointerUp(at(1, ...centre(l.pause)));
    expect(c.takePause()).toBe(true);
    expect(c.takePause()).toBe(false);
  });

  it('PAUSE does not fire when the finger is lifted elsewhere or cancelled', () => {
    const { c, l } = mk();
    down(c, 1, l.pause);
    c.pointerUp(at(1, l.pause.cx + 300, l.pause.cy - 100));
    expect(c.takePause()).toBe(false);
    down(c, 2, l.pause);
    c.pointerCancel(at(2, 0, 0));
    expect(c.takePause()).toBe(false);
  });

  it('CAMERA: a tap cycles the camera, a long hold looks back instead', () => {
    const { c, l } = mk();
    down(c, 1, l.camera);
    c.poll(0.1);
    c.pointerUp(at(1, ...centre(l.camera)));
    expect(c.takeCamera()).toBe(true);
    expect(c.lookBack).toBe(false);

    down(c, 2, l.camera);
    c.poll(LOOK_BACK_HOLD_S + 0.05);
    expect(c.lookBack).toBe(true);
    c.pointerUp(at(2, ...centre(l.camera)));
    expect(c.takeCamera()).toBe(false);
    expect(c.lookBack).toBe(false);
  });

  it('RESET needs a hold, fires once per hold and shows its progress', () => {
    const { c, l } = mk();
    down(c, 1, l.reset);
    c.poll(RESET_HOLD_S * 0.5);
    expect(c.takeReset()).toBe(false);
    expect(c.resetProgress).toBeCloseTo(0.5, 1);
    c.pointerUp(at(1, ...centre(l.reset)));
    expect(c.takeReset()).toBe(false); // let go early: nothing
    expect(c.resetProgress).toBe(0);

    down(c, 2, l.reset);
    c.poll(RESET_HOLD_S * 0.6);
    c.poll(RESET_HOLD_S * 0.6);
    expect(c.takeReset()).toBe(true);
    c.poll(1);
    c.poll(1);
    expect(c.takeReset()).toBe(false); // once per hold
    c.pointerUp(at(2, ...centre(l.reset)));
    down(c, 3, l.reset);
    c.poll(RESET_HOLD_S + 0.01);
    expect(c.takeReset()).toBe(true);
  });

  it('releaseAll clears pending one-shots too', () => {
    const { c, l } = mk();
    down(c, 1, l.pause);
    c.pointerUp(at(1, ...centre(l.pause)));
    c.releaseAll();
    expect(c.takePause()).toBe(false);
  });
});

describe('layout changes', () => {
  it('a new layout moves the hit areas (the widgets follow a rotation)', () => {
    const { c } = mk({ vw: 844, vh: 390 });
    const portrait = touchLayout(390, 844, NO_INSETS, { size: 1, manualThrottle: false, mirror: false });
    c.setLayout(portrait);
    expect(c.buttonAt(portrait.boost.cx, portrait.boost.cy)).toBe('boost');
    expect(c.currentLayout?.portrait).toBe(true);
  });
});
