import { describe, expect, it } from 'vitest';
import { MIN_TARGET_PX } from '../src/ui/touch/config';
import { controlRects } from '../src/ui/touch/TouchControls';
import {
  centreBand, circleHitsRect, circleRect, circlesOverlap, COMPACT_SHORT_SIDE, layoutFits, layoutKindOf, pointInRect, rectInside,
  rectsOverlap, REF_COMPACT_LANDSCAPE, REF_COMPACT_PORTRAIT, stageProfile, touchLayout, ZERO_INSETS, type Insets, type Rect,
} from '../src/ui/touch/layout';

const LANDSCAPE: [number, number][] = [[844, 390], [667, 375], [932, 430], [568, 320], [740, 360], [915, 412], [812, 375]];
const PORTRAIT: [number, number][] = [[390, 844], [375, 667], [360, 640], [430, 932]];
const NOTCH: Insets = { top: 0, right: 47, bottom: 21, left: 47 };
const SIZES = [0.7, 1, 1.25, 1.5];

describe('stage profile', () => {
  it('desktop sizes keep the 1280x720 reference fit exactly as before', () => {
    for (const [w, h] of [[1280, 720], [1920, 1080], [3840, 2160], [1366, 768], [2560, 1080]] as const) {
      const p = stageProfile(w, h);
      expect(p.kind).toBe('standard');
      expect(p.k).toBeCloseTo(Math.max(0.4, Math.min(w / 1280, h / 720)), 12);
      expect(p.stageW).toBeCloseTo(w / p.k, 9);
      expect(p.stageH).toBeCloseTo(h / p.k, 9);
      expect(p.stageW).toBeGreaterThanOrEqual(1280 - 1e-6);
      expect(p.stageH).toBeGreaterThanOrEqual(720 - 1e-6);
    }
  });

  it('phones get the compact references: the stage is never smaller than 960x540 (landscape) or 540x900 (portrait)', () => {
    for (const [w, h] of LANDSCAPE) {
      const p = stageProfile(w, h);
      expect(p.kind).toBe('compact-landscape');
      expect(p.stageW).toBeGreaterThanOrEqual(REF_COMPACT_LANDSCAPE.w - 1e-6);
      expect(p.stageH).toBeGreaterThanOrEqual(REF_COMPACT_LANDSCAPE.h - 1e-6);
      // text is bigger than the old shrunk 1280x720 fit
      expect(p.k).toBeGreaterThan(Math.min(w / 1280, h / 720));
    }
    for (const [w, h] of PORTRAIT) {
      const p = stageProfile(w, h);
      expect(p.kind).toBe('compact-portrait');
      expect(p.orientation).toBe('portrait');
      expect(p.stageW).toBeGreaterThanOrEqual(REF_COMPACT_PORTRAIT.w - 1e-6);
      expect(p.stageH).toBeGreaterThanOrEqual(REF_COMPACT_PORTRAIT.h - 1e-6);
    }
  });

  it('the safe-area insets shrink the stage box and the stage fills exactly that box', () => {
    const p = stageProfile(844, 390, NOTCH);
    expect(p.left).toBe(47);
    expect(p.width).toBe(844 - 94);
    expect(p.height).toBe(390 - 21);
    expect(p.stageW * p.k).toBeCloseTo(p.width, 9);
    expect(p.stageH * p.k).toBeCloseTo(p.height, 9);
  });

  it('classifies by the short side: tablets and desktops stay standard', () => {
    expect(layoutKindOf(1024, 768)).toBe('standard');
    expect(layoutKindOf(768, 1024)).toBe('standard');
    expect(layoutKindOf(COMPACT_SHORT_SIDE, 1000)).toBe('standard');
    expect(layoutKindOf(COMPACT_SHORT_SIDE - 1, 1000)).toBe('compact-portrait');
    expect(layoutKindOf(1000, COMPACT_SHORT_SIDE - 1)).toBe('compact-landscape');
  });
});

describe('touch layout', () => {
  const cases: { name: string; vw: number; vh: number; insets: Insets }[] = [];
  for (const [vw, vh] of [...LANDSCAPE, ...PORTRAIT]) {
    cases.push({ name: `${vw}x${vh}`, vw, vh, insets: ZERO_INSETS });
    cases.push({ name: `${vw}x${vh} + insets`, vw, vh, insets: vw > vh ? NOTCH : { top: 47, right: 0, bottom: 34, left: 0 } });
  }

  for (const { name, vw, vh, insets } of cases) {
    for (const size of SIZES) {
      for (const manualThrottle of [false, true]) {
        for (const mirror of [false, true]) {
          it(`${name} size ${size}${manualThrottle ? ' manual throttle' : ''}${mirror ? ' left-handed' : ''}: inside the safe area, no overlaps, targets >= 44 px`, () => {
            const l = touchLayout(vw, vh, insets, { size, manualThrottle, mirror });
            expect(layoutFits(l), 'fits').toBe(true);
            for (const { name: n, rect } of controlRects(l, manualThrottle)) {
              expect(rectInside(rect, l.area), `${n} inside the safe area`).toBe(true);
              expect(Math.min(rect.w, rect.h), `${n} is at least ${MIN_TARGET_PX} px`).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.01);
            }
            // the finger zone never leaves the safe area either
            expect(rectInside(l.steerHit, l.area)).toBe(true);
            expect(rectInside(l.steerPill, l.steerHit)).toBe(true);
          });
        }
      }
    }
  }

  it('landscape: the widgets stay out of the middle of the screen (the boat and the track ahead)', () => {
    for (const [vw, vh] of LANDSCAPE) {
      for (const size of SIZES) {
        for (const manualThrottle of [false, true]) {
          const l = touchLayout(vw, vh, ZERO_INSETS, { size, manualThrottle, mirror: false });
          const centre: Rect = centreBand({ x: 0, y: 0, w: vw, h: vh });
          for (const { name, rect } of controlRects(l, manualThrottle)) {
            expect(rectsOverlap(rect, centre), `${vw}x${vh} size ${size}: ${name}`).toBe(false);
          }
        }
      }
    }
  });

  it('the steering side and the button side are in opposite lower corners, and swap when left-handed', () => {
    const r = touchLayout(844, 390, ZERO_INSETS, { size: 1, manualThrottle: false, mirror: false });
    expect(r.steerPill.x + r.steerPill.w / 2).toBeLessThan(844 / 2);
    expect(r.boost.cx).toBeGreaterThan(844 / 2);
    expect(r.boost.cy).toBeGreaterThan(390 / 2);
    const m = touchLayout(844, 390, ZERO_INSETS, { size: 1, manualThrottle: false, mirror: true });
    expect(m.steerPill.x + m.steerPill.w / 2).toBeGreaterThan(844 / 2);
    expect(m.boost.cx).toBeLessThan(844 / 2);
  });

  it('a bigger size setting makes bigger widgets (until the screen is full)', () => {
    const a = touchLayout(932, 430, ZERO_INSETS, { size: 0.7, manualThrottle: false, mirror: false });
    const b = touchLayout(932, 430, ZERO_INSETS, { size: 1.25, manualThrottle: false, mirror: false });
    expect(b.boost.r).toBeGreaterThan(a.boost.r);
    expect(b.steerPill.w).toBeGreaterThan(a.steerPill.w);
  });

  it('the geometry helpers agree with each other', () => {
    expect(circlesOverlap({ cx: 0, cy: 0, r: 10 }, { cx: 15, cy: 0, r: 10 })).toBe(true);
    expect(circlesOverlap({ cx: 0, cy: 0, r: 10 }, { cx: 20, cy: 0, r: 10 })).toBe(false);
    expect(circleHitsRect({ cx: 5, cy: 5, r: 3 }, { x: 0, y: 0, w: 10, h: 10 })).toBe(true);
    expect(circleHitsRect({ cx: 20, cy: 5, r: 3 }, { x: 0, y: 0, w: 10, h: 10 })).toBe(false);
    expect(pointInRect(1, 1, { x: 0, y: 0, w: 2, h: 2 })).toBe(true);
    expect(rectInside(circleRect({ cx: 5, cy: 5, r: 3 }), { x: 0, y: 0, w: 10, h: 10 })).toBe(true);
  });
});
