import { describe, expect, it } from 'vitest';
import { fmtTime } from '../src/ui/kit/dom';
import {
  BeatClock, CalloutDedup, CalloutQueue, ClockTicker, EventRing, ExtendedSlots, MAX_CALLOUT_CHARS, GO_HOLD_SEC, RESULT_SEC, SIZE_HEIGHT, STACK_GAP, STACK_SCALE, T_STEPS, URGENT_BELOW,
  calloutHold, calloutSizeFor, clamp01, clampLap, clampPosition, clampStyle, countdownLabel, extendedBonusText, extendedText,
  fmtClockMs, fmtDeci, inSweetSpot, isPlayerBoat, isUrgent, lapBannerText, medalOf, positionTrend, shouldTick, stackOffsets,
  startPrompt, superStartText, sweepArc, sweetArc, sweetStart, toDeci, toMs, wholeSecond, snapAction, ellipsize, isSuperStartText,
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

describe('audible clock tick (ClockTicker)', () => {
  /** Count ticks while counting a clock down from `from` to 0 at 144 fps. */
  function countTicks(from: number, bonusAt?: { at: number; add: number }): number {
    const k = new ClockTicker();
    let t = from;
    let n = 0;
    let bonusDone = false;
    while (t > 0) {
      if (bonusAt && !bonusDone && t <= bonusAt.at) { t += bonusAt.add; bonusDone = true; }
      if (k.feed(t)) n++;
      t -= 1 / 144;
    }
    if (k.feed(0)) n++;
    return n;
  }

  it('ticks once per whole second under 6 s: 5,4,3,2,1,0 = six ticks from 10 s', () => {
    expect(countTicks(10)).toBe(6);
  });
  it('never ticks above the urgent threshold or on the very first frame', () => {
    const k = new ClockTicker();
    expect(k.feed(5.2)).toBe(false); // first frame (e.g. right after start()) is silent
    expect(k.feed(5.1)).toBe(false);
    expect(k.feed(4.95)).toBe(true);
    const k2 = new ClockTicker();
    expect(k2.feed(20)).toBe(false);
    expect(k2.feed(19)).toBe(false);
  });
  it('reset() makes the next frame silent again (clock re-enabled / start())', () => {
    const k = new ClockTicker();
    k.feed(4.5);
    k.reset();
    expect(k.feed(3.5)).toBe(false);
    expect(k.feed(2.9)).toBe(true);
  });
  it('bonus time does not tick, and counting resumes with the new whole seconds', () => {
    // 4.0 -> 3.x ticks, +15 jumps to ~18 (silent), then 6.0 -> 5.x ticks again
    const n = countTicks(5.5, { at: 3.2, add: 15 });
    expect(n).toBe(1 /* 5.5->4.x */ + 1 /* 4->3 */ + 6 /* 5,4,3,2,1,0 after the bonus */);
  });
});

describe('beat measurement (BeatClock)', () => {
  /** Drive a countdown 3,2,1,0 with a beat of `beatSec`, rendering at `fps`, optionally starting mid-beat. */
  function run(beatSec: number, fps = 60, startOffset = 0): BeatClock {
    const c = new BeatClock();
    const dt = 1 / fps;
    let time = startOffset; // seconds since the countdown began
    for (let guard = 0; guard < 20000; guard++) {
      const beatIndex = Math.floor(time / beatSec);
      if (beatIndex > 3) break;
      const beat = 3 - beatIndex;
      const t = (time - beatIndex * beatSec) / beatSec;
      c.feed(beat, t, dt);
      time += dt;
    }
    return c;
  }

  it('is 1 s until something has been measured', () => {
    const c = new BeatClock();
    expect(c.beatSec).toBe(1);
    expect(c.measured).toBe(false);
    c.feed(3, 0, 0.016);
    c.feed(3, 0.016, 0.016);
    expect(c.beatSec).toBe(1);
  });
  it('measures a 0.8 s beat', () => {
    const c = run(0.8);
    expect(c.measured).toBe(true);
    expect(c.beatSec).toBeCloseTo(0.8, 1);
    expect(Math.abs(c.beatSec - 0.8)).toBeLessThan(0.03);
  });
  it('measures a 1.25 s beat', () => {
    const c = run(1.25);
    expect(Math.abs(c.beatSec - 1.25)).toBeLessThan(0.04);
  });
  it('measures at 144 fps and when the first beat is seen part-way through', () => {
    expect(Math.abs(run(0.8, 144).beatSec - 0.8)).toBeLessThan(0.02);
    expect(Math.abs(run(1.25, 144, 0.5).beatSec - 1.25)).toBeLessThan(0.04);
  });
  it('the emerald window fraction follows the measured beat (always 180 ms of it)', () => {
    const fast = run(0.8);
    const slow = run(1.25);
    expect(0.18 / fast.beatSec).toBeCloseTo(0.225, 1);
    expect(sweetStart(fast.beatSec)).toBeCloseTo(0.775, 1);
    expect(sweetStart(slow.beatSec)).toBeCloseTo(0.856, 1);
    // inSweetSpot uses the same fraction: 0.80 is inside a 0.8 s beat's window but outside a 1.25 s beat's
    expect(inSweetSpot(0.8, 0.8)).toBe(true);
    expect(inSweetSpot(0.8, 1.25)).toBe(false);
    expect(inSweetSpot(0.86, 1.25)).toBe(true);
    // the window in seconds is constant
    expect((1 - sweetStart(0.8)) * 0.8).toBeCloseTo(0.18, 6);
    expect((1 - sweetStart(1.25)) * 1.25).toBeCloseTo(0.18, 6);
  });
  it('is refined within the first beat once half of it was seen, and clamped to 0.4..2 s', () => {
    const c = new BeatClock();
    const dt = 1 / 60;
    let changed = false;
    for (let i = 0; i < 40; i++) changed = c.feed(3, (i * dt) / 0.8, dt) || changed; // 0.67 s of a 0.8 s beat
    expect(changed).toBe(true);
    expect(Math.abs(c.beatSec - 0.8)).toBeLessThan(0.03);
    const tiny = run(0.1);
    expect(tiny.beatSec).toBe(0.4);
    const huge = run(5, 30);
    expect(huge.beatSec).toBe(2);
  });
  it('a paused model (t frozen while dt flows) never corrupts the estimate', () => {
    const c = new BeatClock();
    for (let i = 0; i < 300; i++) c.feed(3, 0.2, 1 / 60);
    expect(c.beatSec).toBe(1);
    expect(c.measured).toBe(false);
  });
  it('reset() keeps the measured length but forgets the beat in progress', () => {
    const c = run(0.8);
    const measured = c.beatSec;
    c.reset();
    expect(c.beatSec).toBe(measured);
    expect(c.measured).toBe(true);
  });
  it('the window marks the pedal to snap TO: opposite of what is held now', () => {
    expect(snapAction('brake')).toBe('throttle'); // beat 3: hold brake, snap to throttle
    expect(snapAction('throttle')).toBe('brake'); // beat 2: snap back to brake
    expect(snapAction('none')).toBe('throttle'); // boost tap on GO
  });
  it('result and GO holds are short', () => {
    expect(RESULT_SEC).toBeLessThanOrEqual(1.0);
    expect(GO_HOLD_SEC).toBeLessThanOrEqual(0.6);
  });
});

describe('callout filtering, ellipsis and the event ring', () => {
  it('start results are left to StartSequence', () => {
    expect(isSuperStartText('SUPER START +9s!')).toBe(true);
    expect(isSuperStartText('super start!')).toBe(true);
    expect(isSuperStartText('  GOOD START +3.0s')).toBe(true);
    expect(isSuperStartText('MISSED START')).toBe(true);
    expect(isSuperStartText('SUPER SKIM +0.5s')).toBe(false);
    expect(isSuperStartText('OVERDRIVE!')).toBe(false);
    expect(isSuperStartText('')).toBe(false);
  });
  it('long texts are cut with an ellipsis so the font never falls below its minimum', () => {
    expect(ellipsize('MEGA AIR — 118m!')).toBe('MEGA AIR — 118m!');
    const long = 'A VERY LONG CALLOUT TEXT THAT KEEPS GOING AND GOING FOREVER';
    const cut = ellipsize(long);
    expect(cut.length).toBeLessThanOrEqual(MAX_CALLOUT_CHARS);
    expect(cut.endsWith('…')).toBe(true);
    expect(ellipsize('x'.repeat(MAX_CALLOUT_CHARS))).toBe('x'.repeat(MAX_CALLOUT_CHARS));
    expect(ellipsize('abc', 3)).toBe('abc');
    expect(ellipsize('abcdef', 4)).toBe('abc…');
  });
  it('the font floor: 44 px * 15/len reaches 20 px only beyond the character limit', () => {
    const fontFor = (len: number): number => Math.max(20, 44 * Math.min(1, 15 / len));
    expect(fontFor(MAX_CALLOUT_CHARS)).toBeGreaterThanOrEqual(20);
    expect(fontFor(200)).toBe(20);
  });

  it('EventRing is FIFO, bounded, drops the oldest and never allocates entries', () => {
    const r = new EventRing(3);
    expect(r.oldest()).toBe(-1);
    expect(r.push('a', 1, 1)).toBe(false);
    r.push('b', 2, 2);
    r.push('c', 3, 3);
    expect(r.count).toBe(3);
    expect(r.push('d', 4, 4)).toBe(true); // overflow drops 'a'
    expect(r.count).toBe(3);
    const seen: string[] = [];
    while (r.count > 0) { const i = r.oldest(); seen.push(`${r.texts[i]}${r.nums[i]}${r.flags[i]}`); r.drop(); }
    expect(seen).toEqual(['b22', 'c33', 'd44']);
    r.push('e', 5, 5);
    r.clear();
    expect(r.count).toBe(0);
    expect(r.oldest()).toBe(-1);
  });
  it('a burst of 100 events keeps only the newest 8 and applying 2 per frame drains in 4 frames', () => {
    const r = new EventRing(8);
    for (let i = 0; i < 100; i++) r.push(`E${i}`, i, 0);
    expect(r.count).toBe(8);
    let frames = 0;
    const order: string[] = [];
    while (r.count > 0) {
      frames++;
      for (let n = 0; n < 2 && r.count > 0; n++) { const i = r.oldest(); order.push(r.texts[i]!); r.drop(); }
    }
    expect(frames).toBe(4);
    expect(order).toEqual(['E92', 'E93', 'E94', 'E95', 'E96', 'E97', 'E98', 'E99']);
  });
  it('the 3-banner stack of normal banners stays above the 50% line at 1280x720 (27% top)', () => {
    const q = new CalloutQueue(6, 3);
    const heights = new Float32Array(6);
    const out = new Float32Array(6);
    for (let i = 0; i < 3; i++) { const idx = q.push(2); heights[idx] = SIZE_HEIGHT[1]!; }
    stackOffsets(q, heights, out);
    let bottom = 0;
    for (let i = 0; i < 6; i++) if (q.active[i]) bottom = Math.max(bottom, out[i]! + heights[i]! * STACK_SCALE[q.rank[i]!]!);
    expect(720 * 0.27 + bottom).toBeLessThan(360);
  });
});
