import { describe, expect, it } from 'vitest';
import {
  ActivationGate, AMBIENT_FPS, ArmGate, LOADING_TIPS, ORBIT_RAD_PER_PX, PHOTO_DEFAULTS, PHOTO_RANGES, ProgressEaser,
  SWEEP_DURATION_S, SWEEP_FIRST_S, SWEEP_PERIOD_S, TipRotator, dragToOrbit, pinchToZoom, sameParams, sweepEase,
  sweepEnvelope, sweepPhase, wheelToZoom,
} from '../src/ui/art/titleLogic';
import {
  EMBLEM_WORD, bevelColor, buildFacets, insetContour, layoutWord, pathD, signedArea, type Contour, type Pt,
} from '../src/ui/art/emblem';

const square = (x: number, y: number, s: number): Pt[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

describe('title activation', () => {
  it('collapses click + confirm + start from one press into a single start', () => {
    const g = new ActivationGate(450);
    expect(g.tryFire(1000)).toBe(true);
    expect(g.tryFire(1001)).toBe(false); // the second nav of the same Enter press
    expect(g.tryFire(1300)).toBe(false);
    expect(g.tryFire(1500)).toBe(true); // a new, later activation
    g.reset();
    expect(g.tryFire(1501)).toBe(true); // after show(): fresh
  });
  it('runs the sweep on a fixed timeline and idles in between', () => {
    expect(sweepPhase(0)).toBe(-1);
    expect(sweepPhase(SWEEP_FIRST_S - 0.01)).toBe(-1);
    expect(sweepPhase(SWEEP_FIRST_S)).toBeCloseTo(0, 6);
    expect(sweepPhase(SWEEP_FIRST_S + SWEEP_DURATION_S / 2)).toBeCloseTo(0.5, 6);
    expect(sweepPhase(SWEEP_FIRST_S + SWEEP_DURATION_S + 0.1)).toBe(-1);
    expect(sweepPhase(SWEEP_FIRST_S + SWEEP_PERIOD_S + SWEEP_DURATION_S / 4)).toBeCloseTo(0.25, 6);
  });
  it('eases the sweep monotonically from 0 to 1', () => {
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const v = sweepEase(i / 20);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(sweepEase(0)).toBe(0);
    expect(sweepEase(1)).toBeCloseTo(1, 9);
    expect(sweepEase(0.5)).toBeCloseTo(0.5, 9);
  });
  it('glides: the band takes about half the sweep to cross the middle 60% of its path, and 1.2-1.7 s over the logo', () => {
    const timeAt = (target: number): number => { // invert the ease by bisection
      let lo = 0; let hi = 1;
      for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (sweepEase(m) < target) lo = m; else hi = m; }
      return (lo + hi) / 2;
    };
    const middle = timeAt(0.8) - timeAt(0.2);
    expect(middle).toBeGreaterThan(0.45);
    expect(middle).toBeLessThan(0.62);
    // the logo occupies roughly the central 74% of the band's travel (it starts and ends off the letters)
    const overLogo = (timeAt(0.87) - timeAt(0.13)) * SWEEP_DURATION_S;
    expect(overLogo).toBeGreaterThan(1.2);
    expect(overLogo).toBeLessThan(1.7);
    // no stall at the start: the band is already moving at a useful fraction of its mean speed
    expect((sweepEase(0.02) - sweepEase(0)) / 0.02).toBeGreaterThan(0.4);
  });
  it('fades the band in and out with a long plateau', () => {
    expect(sweepEnvelope(0)).toBe(0);
    expect(sweepEnvelope(1)).toBe(0);
    expect(sweepEnvelope(0.5)).toBe(1);
    expect(sweepEnvelope(0.2)).toBe(1);
    expect(sweepEnvelope(0.05)).toBeGreaterThan(0);
    expect(sweepEnvelope(0.05)).toBeLessThan(1);
    let prev = 0;
    for (let i = 0; i <= 10; i++) { const v = sweepEnvelope(i / 100); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
  });
  it('keeps the idle shimmer well below frame rate', () => {
    expect(AMBIENT_FPS).toBeGreaterThanOrEqual(10);
    expect(AMBIENT_FPS).toBeLessThanOrEqual(20);
  });
});

describe('pause arm-to-confirm', () => {
  it('first press arms, a later press inside the window confirms, a late second press re-arms', () => {
    const a = new ArmGate(3000, 350);
    expect(a.press(0)).toBe('arm');
    expect(a.isArmed(1000)).toBe(true);
    expect(a.press(1200)).toBe('confirm');
    expect(a.isArmed(1300)).toBe(false);
    expect(a.press(2000)).toBe('arm');
    expect(a.press(2000 + 3500)).toBe('arm'); // window lapsed
    a.disarm();
    expect(a.press(6000)).toBe('arm');
  });
  it('a double tap cannot skip the confirmation: presses under 350 ms after arming are ignored', () => {
    const a = new ArmGate(3000, 350);
    expect(a.press(1000)).toBe('arm');
    expect(a.press(1070)).toBe('ignore'); // Enter + Enter 70 ms apart
    expect(a.press(1300)).toBe('ignore');
    expect(a.isArmed(1300)).toBe(true); // still armed: neither confirmed nor re-armed
    expect(a.press(1400)).toBe('confirm'); // a deliberate second press
    // the ignored presses did not move the window: a late press measured from the ORIGINAL arm still expires
    const b = new ArmGate(3000, 350);
    b.press(0);
    expect(b.press(100)).toBe('ignore');
    expect(b.press(3200)).toBe('arm'); // 3.2 s after the arm, not after the ignored tap
  });
  it('ignores a clock that runs backwards (never confirms from the future)', () => {
    const a = new ArmGate(3000, 350);
    a.press(5000);
    expect(a.press(4000)).toBe('arm');
  });
});

describe('loading progress', () => {
  it('eases toward the target, never moves backwards and finishes exactly at 1', () => {
    const p = new ProgressEaser(6);
    p.reset(0.2);
    p.setTarget(0.8);
    let prev = p.current;
    for (let i = 0; i < 400; i++) {
      const v = p.step(1 / 60);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeLessThanOrEqual(0.8 + 1e-9);
      prev = v;
    }
    expect(prev).toBeCloseTo(0.8, 6);
    p.setTarget(0.3); // lower targets are ignored
    expect(p.goal).toBeCloseTo(0.8, 9);
    expect(p.step(1 / 60)).toBeCloseTo(0.8, 6);
    p.setTarget(1);
    for (let i = 0; i < 600; i++) p.step(1 / 60);
    expect(p.current).toBe(1);
    expect(p.done).toBe(true);
  });
  it('is frame-rate independent enough and snaps the last sliver', () => {
    const slow = new ProgressEaser(6); const fast = new ProgressEaser(6);
    slow.setTarget(1); fast.setTarget(1);
    for (let i = 0; i < 30; i++) slow.step(1 / 30);
    for (let i = 0; i < 120; i++) fast.step(1 / 120);
    expect(Math.abs(slow.current - fast.current)).toBeLessThan(0.02);
    const q = new ProgressEaser(6);
    q.reset(0.9995); q.setTarget(1);
    expect(q.step(0.016)).toBe(1);
  });
  it('reset may go backwards (a new loading session) and clamps', () => {
    const p = new ProgressEaser();
    p.reset(0.9);
    p.reset(0.1);
    expect(p.current).toBeCloseTo(0.1, 9);
    p.reset(5);
    expect(p.current).toBe(1);
    p.reset(-2);
    expect(p.current).toBe(0);
  });
  it('rotates tips: fade-out warning first, then swap, wrapping around', () => {
    const t = new TipRotator(3, 4, 0.5, 1);
    expect(t.index).toBe(1);
    const events: string[] = [];
    for (let i = 0; i < 4 * 60 * 3 + 5; i++) {
      const e = t.update(1 / 60);
      if (e) events.push(`${e}:${t.index}`);
    }
    expect(events.slice(0, 4)).toEqual(['out:1', 'swap:2', 'out:2', 'swap:0']);
    expect(events).toContain('swap:1'); // wrapped past the end
    expect(new TipRotator(1).update(100)).toBeNull();
    expect(new TipRotator(5, 4, 0.3, -1).index).toBe(4);
  });
  it('has tips of sane length drawn from the spec', () => {
    expect(LOADING_TIPS.length).toBeGreaterThanOrEqual(8);
    for (const tip of LOADING_TIPS) expect(tip.length).toBeLessThan(150);
    expect(LOADING_TIPS.join(' ')).toMatch(/SUPER START/);
    expect(LOADING_TIPS.join(' ')).toMatch(/Overdrive/);
    expect(LOADING_TIPS.join(' ')).toMatch(/slipstream/);
  });
});

describe('photo mode conversions', () => {
  it('converts a drag to an orbit: right = +yaw, up = +pitch, 0.006 rad per pixel', () => {
    const r = dragToOrbit(100, 0);
    expect(r.yaw).toBeCloseTo(100 * ORBIT_RAD_PER_PX, 9);
    expect(r.yaw).toBeCloseTo(0.6, 9);
    expect(r.pitch).toBeCloseTo(0, 9);
    expect(dragToOrbit(-10, 0).yaw).toBeLessThan(0);
    expect(dragToOrbit(0, -50).pitch).toBeGreaterThan(0);
    expect(dragToOrbit(0, 50).pitch).toBeLessThan(0);
  });
  it('converts wheel input: one notch = +-0.1 (scroll down = dolly out), capped', () => {
    expect(wheelToZoom(100)).toBeCloseTo(0.1, 9);
    expect(wheelToZoom(-100)).toBeCloseTo(-0.1, 9);
    expect(wheelToZoom(3, 1)).toBeCloseTo(0.099, 3); // Firefox line mode
    expect(wheelToZoom(5000)).toBeCloseTo(0.3, 9);
    expect(wheelToZoom(0)).toBe(0);
  });
  it('pinch: fingers apart zoom in, together zoom out', () => {
    expect(pinchToZoom(100, 150)).toBeLessThan(0);
    expect(pinchToZoom(150, 100)).toBeGreaterThan(0);
    expect(pinchToZoom(0, 100)).toBe(0);
  });
  it('defaults sit inside the slider ranges', () => {
    const d = PHOTO_DEFAULTS;
    expect(d).toEqual({ fov: 60, roll: 0, depthOfField: false, focusDistance: 20, aperture: 0.4, exposure: 1 });
    for (const [k, r] of Object.entries(PHOTO_RANGES)) {
      const v = d[k as keyof typeof d] as number;
      expect(v).toBeGreaterThanOrEqual(r.min);
      expect(v).toBeLessThanOrEqual(r.max);
    }
    expect(sameParams(d, { ...d })).toBe(true);
    expect(sameParams(d, { ...d, roll: 1 })).toBe(false);
  });
});

describe('emblem geometry', () => {
  it('signedArea: clockwise (y down) is positive', () => {
    expect(signedArea(square(0, 0, 10))).toBeCloseTo(100, 9);
    expect(signedArea([...square(0, 0, 10)].reverse())).toBeCloseTo(-100, 9);
  });
  it('insets a solid contour inward and a hole outward (into the material), whatever the winding', () => {
    for (const rev of [false, true]) {
      const solid = rev ? [...square(0, 0, 100)].reverse() : square(0, 0, 100);
      expect(Math.abs(signedArea(insetContour(solid, 5, false)))).toBeCloseTo(90 * 90, 6);
      const hole = rev ? [...square(30, 30, 40)].reverse() : square(30, 30, 40);
      expect(Math.abs(signedArea(insetContour(hole, 5, true)))).toBeCloseTo(50 * 50, 6);
    }
  });
  it('clamps sharp mitres so tips never spike', () => {
    const spike: Pt[] = [[0, 0], [100, 4], [0, 8]]; // very acute tip at (100, 4)
    const inner = insetContour(spike, 3, false, 2.4);
    for (let i = 0; i < inner.length; i++) {
      const d = Math.hypot(inner[i]![0] - spike[i]![0], inner[i]![1] - spike[i]![1]);
      expect(d).toBeLessThanOrEqual(2.4 * 3 + 1e-9);
    }
  });
  it('lights facets from the top-left: upward and leftward edges are brighter than downward ones', () => {
    const c: Contour = { pts: square(0, 0, 100), hole: false, letter: 0 };
    const { facets } = buildFacets(c, 4);
    expect(facets).toHaveLength(4);
    const [top, right, bottom, left] = facets.map((f) => f.light) as [number, number, number, number];
    expect(top).toBeGreaterThan(0.7);
    expect(bottom).toBeLessThan(-0.7);
    expect(left).toBeGreaterThan(right);
    // the same square as a hole faces the other way (edges look into the hole)
    const hole = buildFacets({ pts: square(0, 0, 100), hole: true, letter: 0 }, 4).facets.map((f) => f.light);
    expect(hole[0]).toBeLessThan(-0.7); // the top edge of a hole faces down
    expect(hole[2]).toBeGreaterThan(0.7);
  });
  it('maps light to a dark-to-white ramp', () => {
    const lum = (s: string): number => { const m = s.match(/\d+/g)!.map(Number); return m[0]! + m[1]! + m[2]!; };
    expect(lum(bevelColor(-1))).toBeLessThan(lum(bevelColor(0)));
    expect(lum(bevelColor(0))).toBeLessThan(lum(bevelColor(1)));
    expect(bevelColor(1)).toBe('rgb(255,255,255)');
    expect(bevelColor(5)).toBe(bevelColor(1)); // clamped
  });
  it('lays out STORMWAKE: nine letters, counters for O R A, an italic shear, sane bounds', () => {
    const l = layoutWord();
    expect(EMBLEM_WORD).toBe('STORMWAKE');
    const letters = new Set(l.contours.map((c) => c.letter));
    expect(letters.size).toBe(9);
    const holes = l.contours.filter((c) => c.hole).map((c) => c.letter).sort((a, b) => a - b);
    expect(holes).toEqual([2, 3, 6]); // O, R, A
    const w = l.bounds.x1 - l.bounds.x0;
    expect(w).toBeGreaterThan(800);
    expect(w).toBeLessThan(1100);
    expect(l.bounds.y1 - l.bounds.y0).toBeCloseTo(120, 6); // cap height after stretch
    // italic: the top of the S is shifted right of its bottom edge
    const s = l.contours.find((c) => c.letter === 0)!;
    const top = Math.min(...s.pts.map((p) => p[1]));
    const bottom = Math.max(...s.pts.map((p) => p[1]));
    const xTop = Math.max(...s.pts.filter((p) => p[1] === top).map((p) => p[0]));
    const xBottom = Math.max(...s.pts.filter((p) => p[1] === bottom).map((p) => p[0]));
    expect(xTop).toBeGreaterThan(xBottom - 30);
    // letters never overlap: each letter's left edge is right of the previous letter's centre line
    const mid = (i: number): number => {
      const pts = l.contours.filter((c) => c.letter === i && !c.hole).flatMap((c) => c.pts);
      return (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2;
    };
    for (let i = 1; i < 9; i++) expect(mid(i)).toBeGreaterThan(mid(i - 1));
  });
  it('every outline is a simple closed polygon with positive-area facets', () => {
    for (const c of layoutWord().contours) {
      expect(c.pts.length).toBeGreaterThanOrEqual(3);
      expect(Math.abs(signedArea(c.pts))).toBeGreaterThan(50);
      const inner = insetContour(c.pts, 3.6, c.hole);
      // the bevel ring never inverts a contour: the inset of a solid is smaller, a hole's is larger
      const a0 = Math.abs(signedArea(c.pts)); const a1 = Math.abs(signedArea(inner));
      if (c.hole) expect(a1).toBeGreaterThan(a0); else expect(a1).toBeLessThan(a0);
    }
    expect(pathD(square(0, 0, 4))).toBe('M0.00 0.00L4.00 0.00L4.00 4.00L0.00 4.00Z');
  });
});
