import { describe, expect, it } from 'vitest';
import { fmtTime } from '../src/ui/kit/dom';
import {
  CalloutDedup, CalloutQueue, ExtendedSlots, SIZE_HEIGHT, STACK_GAP, STACK_SCALE, T_STEPS, URGENT_BELOW,
  calloutHold, calloutSizeFor, clamp01, clampLap, clampPosition, clampStyle, countdownLabel, extendedBonusText, extendedText,
  fmtClockMs, fmtDeci, inSweetSpot, isPlayerBoat, isUrgent, lapBannerText, medalOf, positionTrend, shouldTick, stackOffsets,
  startPrompt, superStartText, sweepArc, sweetArc, sweetStart, toDeci, toMs, wholeSecond,
} from '../src/ui/hud/partsALogic';

describe('time formatting', () => {
  it('fmtClockMs matches the kit fmtTime(s, 3) byte for byte', () => {
    const samples = [0, 0.001, 0.0099, 1, 9.999, 10, 41.327, 59.999, 60, 60.001, 83.456, 118.652, 599.999, 3599.999, 3600, 7261.123];
    let seed = 12345;
    for (let i = 0; i < 4000; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; samples.push((seed / 0xffffffff) * 4000); }
    for (const s of samples) expect(fmtClockMs(toMs(s))).toBe(fmtTime(s, 3));
  });

  it('toMs truncates like a stopwatch and survives garbage', () => {
    expect(toMs(1.2345)).toBe(1234);
    expect(toMs(4.35)).toBe(4350); // 4.35 * 1000 = 4349.999999999999
    expect(toMs(0.0009)).toBe(0);
    expect(toMs(-3)).toBe(0);
    expect(toMs(Number.NaN)).toBe(0);
    expect(toMs(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('fixed width: always m:ss.mmm', () => {
    expect(fmtClockMs(0)).toBe('0:00.000');
    expect(fmtClockMs(5)).toBe('0:00.005');
    expect(fmtClockMs(59_999)).toBe('0:59.999');
    expect(fmtClockMs(60_000)).toBe('1:00.000');
    expect(fmtClockMs(-5)).toBe('0:00.000');
  });

  it('clock tenths are truncated, one decimal', () => {
    expect(fmtDeci(toDeci(24.83))).toBe('24.8');
    expect(fmtDeci(toDeci(5.99))).toBe('5.9');
    expect(fmtDeci(toDeci(6))).toBe('6.0');
    expect(fmtDeci(toDeci(0))).toBe('0.0');
    expect(fmtDeci(toDeci(0.04))).toBe('0.0');
    expect(fmtDeci(toDeci(100.04))).toBe('100.0');
    expect(fmtDeci(toDeci(-1))).toBe('0.0');
    expect(toDeci(24.8)).toBe(248); // 24.8 * 10 = 248.00000000000003
    expect(toDeci(4.3)).toBe(43);
  });
});

describe('position + lap', () => {
  it('detects gains and losses, ignores unknown and equal', () => {
    expect(positionTrend(5, 4)).toBe('gain');
    expect(positionTrend(4, 7)).toBe('loss');
    expect(positionTrend(4, 4)).toBe('same');
    expect(positionTrend(0, 4)).toBe('same'); // first frame after start()
    expect(positionTrend(4, 0)).toBe('same');
    expect(positionTrend(Number.NaN, 3)).toBe('same');
  });
  it('podium places get a medal', () => {
    expect([1, 2, 3, 4, 12, 0].map(medalOf)).toEqual([1, 2, 3, 0, 0, 0]);
  });
  it('clamps displayed position and lap', () => {
    expect(clampPosition(0, 12)).toBe(1);
    expect(clampPosition(13, 12)).toBe(12);
    expect(clampPosition(4.7, 12)).toBe(4);
    expect(clampPosition(3, 0)).toBe(1);
    expect(clampLap(4, 3)).toBe(3);
    expect(clampLap(0, 3)).toBe(1);
    expect(clampLap(2, 3)).toBe(2);
  });
});

describe('checkpoint clock', () => {
  it('urgent exactly below 6.0 s', () => {
    expect(URGENT_BELOW).toBe(6);
    expect(isUrgent(6)).toBe(false);
    expect(isUrgent(5.99)).toBe(true);
    expect(isUrgent(0)).toBe(true);
    expect(isUrgent(-1)).toBe(false); // disabled clock
  });
  it('ticks when crossing a whole second under 6 s, never on bonus time', () => {
    expect(wholeSecond(5.95)).toBe(5);
    expect(shouldTick(6, 5.95)).toBe(true);
    expect(shouldTick(5, 5.5)).toBe(false);
    expect(shouldTick(7, 6.5)).toBe(false); // above the threshold
    expect(shouldTick(3, 18.2)).toBe(false); // checkpoint bonus: the clock jumps up
    expect(shouldTick(-1, 5.2)).toBe(false); // unknown previous value
    expect(shouldTick(1, 0)).toBe(true); // the final tick at 0.0
    expect(shouldTick(0, 0)).toBe(false);
  });
  it('banner texts', () => {
    expect(extendedBonusText(15)).toBe('+15.0s');
    expect(extendedText(15)).toBe('+15.0s EXTENDED!');
    expect(extendedText(14.25)).toBe('+14.3s EXTENDED!');
    expect(extendedText(0)).toBe('CHECKPOINT!');
    expect(isPlayerBoat(0)).toBe(true);
    expect(isPlayerBoat(-1)).toBe(true);
    expect(isPlayerBoat(4)).toBe(false);
  });
  it('two-slot extended banners alternate, flag the previous as old and expire', () => {
    const e = new ExtendedSlots(1.25);
    expect(e.push()).toBe(0);
    expect(e.on[0]).toBe(true);
    expect(e.push()).toBe(1); // overlapping event
    expect(e.old[0]).toBe(true);
    expect(e.old[1]).toBe(false);
    expect(e.tick(0.7)).toBe(true); // the old one leaves at 55% of the hold
    expect(e.on[0]).toBe(false);
    expect(e.on[1]).toBe(true);
    expect(e.tick(0.4)).toBe(false);
    expect(e.tick(0.2)).toBe(true);
    expect(e.on[1]).toBe(false);
    expect(e.push()).toBe(0); // alternates again
    e.clear();
    expect(e.on[0] || e.on[1]).toBe(false);
  });
});

describe('start sequence geometry', () => {
  it('the sweet spot is the last 180 ms of a 1 s beat', () => {
    expect(sweetStart()).toBeCloseTo(0.82, 6);
    expect(inSweetSpot(0.81)).toBe(false);
    expect(inSweetSpot(0.82)).toBe(true);
    expect(inSweetSpot(1)).toBe(true);
    expect(sweetStart(0.9, 0.18)).toBeCloseTo(0.8, 6);
    expect(sweetStart(0.1, 0.18)).toBe(0); // window longer than the beat: always open
  });
  it('window arc ends at 12 o clock and covers 64.8 degrees', () => {
    const a = sweetArc();
    expect(a.startDeg).toBeCloseTo(295.2, 4);
    expect(a.sweepDeg).toBeCloseTo(64.8, 4);
    expect(a.startDeg + a.sweepDeg).toBeCloseTo(360, 6);
    expect(a.dashArray).toBe('18 182');
    expect(a.dashOffset).toBeCloseTo(-82, 6);
  });
  it('the draining sweep shrinks to nothing exactly at the end of the beat', () => {
    expect(sweepArc(0).sweepDeg).toBe(360);
    expect(sweepArc(0.5).startDeg).toBe(180);
    expect(sweepArc(0.5).dashArray).toBe('50 200');
    expect(sweepArc(1).sweepDeg).toBe(0);
    expect(sweepArc(2).sweepDeg).toBe(0);
    expect(sweepArc(-1).sweepDeg).toBe(360);
    // the head enters the emerald window exactly when inSweetSpot() flips
    expect(sweepArc(sweetStart()).startDeg).toBeCloseTo(sweetArc().startDeg, 6);
  });
  it('labels, prompts and results', () => {
    expect([3, 2, 1, 0, -1].map(countdownLabel)).toEqual(['3', '2', '1', 'GO!', '']);
    expect(startPrompt('brake')).toBe('HOLD BRAKE');
    expect(startPrompt('throttle')).toBe('THROTTLE!');
    expect(startPrompt('none')).toBe('BOOST TAP ON GO');
    expect(superStartText(2, 9)).toBe('SUPER START! +9.0s');
    expect(superStartText(1, 3)).toBe('GOOD START +3.0s');
    expect(superStartText(0, 0)).toBe('MISSED START');
    expect(superStartText(2, 0)).toBe('SUPER START!');
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(0.37)).toBe(0.37);
    expect(clamp01(Number.NaN)).toBe(0); // a bad countdownT must never reach the DOM as 'undefined'
    expect(T_STEPS).toBe(120);
  });
});

describe('callouts', () => {
  it('derived lap banners skip the final lap and single-lap races', () => {
    expect(lapBannerText(2, 3)).toBe('LAP 2');
    expect(lapBannerText(3, 3)).toBe(''); // the finallap event owns this one
    expect(lapBannerText(4, 3)).toBe('');
    expect(lapBannerText(2, 1)).toBe('');
    expect(lapBannerText(1, 3)).toBe('');
  });
  it('styles, sizes and holds', () => {
    expect([0, 1, 2, 3, 9, -1].map(clampStyle)).toEqual([0, 1, 2, 3, 0, 0]);
    expect(calloutSizeFor('final lap')).toBe(2);
    expect(calloutSizeFor('FINISH!')).toBe(2);
    expect(calloutSizeFor('LAP 2')).toBe(0);
    expect(calloutSizeFor('MEGA AIR — 118m!')).toBe(1);
    expect(calloutHold(1)).toBe(1.5);
    expect(calloutHold(2)).toBeGreaterThan(calloutHold(1));
  });

  it('de-duplicates identical text inside one second only', () => {
    const d = new CalloutDedup(1);
    expect(d.accept('FINAL LAP', 10)).toBe(true);
    expect(d.accept('FINAL LAP', 10.4)).toBe(false); // the callout + the derived finallap event
    expect(d.accept('final lap', 10.9)).toBe(false); // case-insensitive
    expect(d.accept('OVERDRIVE!', 10.5)).toBe(true);
    expect(d.accept('FINAL LAP', 11.2)).toBe(true); // window passed
    d.reset();
    expect(d.accept('OVERDRIVE!', 11.3)).toBe(true);
  });
  it('de-dup survives more distinct texts than its ring size', () => {
    const d = new CalloutDedup(1, 4);
    for (let i = 0; i < 10; i++) expect(d.accept(`T${i}`, i * 0.01)).toBe(true);
  });

  it('keeps at most three visible, newest rank 0, evicting the oldest', () => {
    const q = new CalloutQueue(6, 3);
    const a = q.push(1.5); const b = q.push(1.5); const c = q.push(1.5);
    expect([q.rank[c], q.rank[b], q.rank[a]]).toEqual([0, 1, 2]);
    expect(q.activeCount).toBe(3);
    const d = q.push(1.5);
    expect(q.activeCount).toBe(3);
    expect(q.active[a]).toBe(0); // retired
    expect([q.rank[d], q.rank[c], q.rank[b]]).toEqual([0, 1, 2]);
    expect(new Set([a, b, c, d]).size).toBe(4); // distinct nodes, so the fading one is not recycled yet
  });
  it('expires after the hold and re-ranks the rest', () => {
    const q = new CalloutQueue(6, 3);
    const a = q.push(1.0); const b = q.push(3.0); const c = q.push(3.0);
    expect(q.tick(0.5)).toBe(false);
    expect(q.tick(0.6)).toBe(true); // a expired (middle of nothing: it was rank 2)
    expect(q.active[a]).toBe(0);
    expect([q.rank[c], q.rank[b]]).toEqual([0, 1]);
    q.clear();
    expect(q.activeCount).toBe(0);
  });
  it('a middle banner expiring pulls the older ones up', () => {
    const q = new CalloutQueue(6, 3);
    const a = q.push(5); const b = q.push(0.4); const c = q.push(5);
    q.tick(0.5);
    expect(q.active[b]).toBe(0);
    expect([q.rank[c], q.rank[a]]).toEqual([0, 1]);
  });
  it('recycles the longest-idle node first and never reuses an active one', () => {
    const q = new CalloutQueue(4, 3);
    const used = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const idx = q.push(5);
      expect(q.active[idx]).toBe(1);
      used.add(idx);
    }
    expect(used.size).toBe(4);
    expect(q.activeCount).toBe(3);
  });

  it('stacks different-height banners without overlap', () => {
    const q = new CalloutQueue(6, 3);
    const heights = new Float32Array(6);
    const out = new Float32Array(6);
    const a = q.push(2); heights[a] = SIZE_HEIGHT[1]!;
    const b = q.push(2); heights[b] = SIZE_HEIGHT[2]!; // newest is a big one
    stackOffsets(q, heights, out);
    expect(out[b]).toBe(0);
    expect(out[a]).toBeCloseTo(SIZE_HEIGHT[2]! * STACK_SCALE[0]! + STACK_GAP, 4);
    const c = q.push(2); heights[c] = SIZE_HEIGHT[0]!;
    stackOffsets(q, heights, out);
    expect(out[c]).toBe(0);
    expect(out[b]).toBeCloseTo(SIZE_HEIGHT[0]! + STACK_GAP, 4);
    expect(out[a]).toBeCloseTo(out[b]! + SIZE_HEIGHT[2]! * STACK_SCALE[1]! + STACK_GAP, 4);
  });
});
