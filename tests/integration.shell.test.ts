/** Seams between packages that only the combined game exercises. */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createBoatInput, FIXED_DT } from '../src/core/types';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession } from '../src/game/RaceSession';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { beatPedal, windowFrom, windowTo } from '../src/ui/hud/partsALogic';
import { WaterField } from '../src/water/AnalyticalWaves';

/**
 * Play the countdown by the gauge alone: hold the brake, and on each beat switch to the pedal the window is
 * coloured for when the sweep reaches `at` (0 = the window's opening edge, 1 = its closing edge).
 */
function startByGauge(at: number): string {
  const layout = createTestLayout();
  const spline = new TrackSpline(layout.branches);
  const session = createRaceSession(
    { ...defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0), seed: 11 },
    { layout, spline, water: new WaterField(spline, TEST_WAVES), bus: new EventBus() },
  );
  const input = createBoatInput();
  let pedal: 'brake' | 'throttle' = 'brake';
  session.begin();
  for (let i = 0; i < 6 / FIXED_DT && session.phase === 'countdown'; i++) {
    const beat = session.hud.countdown;
    if (beat > 0) {
      const t = session.hud.countdownT;
      // beat 1 later moves its window to the Boost tap; the pedal snap is judged against the first one
      const from = windowFrom(beat, 0);
      const to = windowTo(beat, 0);
      if (t >= from + (to - from) * at) pedal = beatPedal(beat);
    }
    input.brake = pedal === 'brake' ? 1 : 0;
    input.throttle = pedal === 'throttle' ? 1 : 0;
    session.fixedStep(input, FIXED_DT);
  }
  for (let i = 0; i < 30; i++) session.fixedStep(input, FIXED_DT);
  const rating = session.hud.startRating;
  session.dispose();
  return rating;
}

describe('Super Start gauge and the race rules agree', () => {
  it.each([0.1, 0.5, 0.9])('snapping %s of the way through each drawn window earns a Super Start', (at) => {
    expect(startByGauge(at)).toBe('super');
  });

  it('the window surrounds the fade of the numeral, not the end of the beat', () => {
    expect(windowFrom(3, 0)).toBeCloseTo(0.37, 6);
    expect(windowTo(3, 0)).toBeCloseTo(0.73, 6);
    // only after the last snap does beat 1 show the Boost-tap window before GO
    expect(windowFrom(1, 0.8)).toBeCloseTo(0.82, 6);
    expect(windowTo(1, 0.8)).toBe(1);
    expect(windowFrom(2, 0.8)).toBeCloseTo(0.37, 6);
  });
});

describe('EventBus.muted', () => {
  it('drops events while set and delivers again afterwards', () => {
    const bus = new EventBus();
    let seen = 0;
    bus.on('callout', () => seen++);
    bus.onAny(() => seen++);
    bus.muted = true;
    bus.emit('callout');
    expect(seen).toBe(0);
    bus.muted = false;
    bus.emit('callout');
    expect(seen).toBe(2);
  });
});
