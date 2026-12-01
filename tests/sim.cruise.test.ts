/**
 * Finished rivals keep cruising under the podium shot. Real simulation and real AI on the test course.
 * The flag that does it (AIRaceInfo.cruiseFinished) must not move any boat before the results are final.
 */
import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import type { AIRaceInfo, CreateAIDirector } from '../src/ai/types';
import { Autopilot } from '../src/app/Autopilot';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, type BoatInput, type RaceConfig } from '../src/core/types';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';

const T = (s: number): number => Math.round(s / FIXED_DT);

interface Hooks {
  /** false: the director is told what it was told before the fix. */
  cruise?: boolean;
  /** A rival whose engine is cut, so it cannot finish. */
  stalled?: number;
  /** Sees what the real director decided, before the stall is applied. */
  seen?: (inputs: BoatInput[], info: AIRaceInfo) => void;
}

function race(over: Partial<RaceConfig>, hooks: Hooks = {}) {
  const layout = createTestLayout();
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TEST_WAVES);
  const createAI: CreateAIDirector = (opts) => {
    const real = createAIDirector(opts);
    const update = real.update.bind(real);
    real.update = (inputs, dt, info) => {
      if (hooks.cruise === false) info.cruiseFinished = false;
      update(inputs, dt, info);
      hooks.seen?.(inputs, info);
      if (hooks.stalled !== undefined) inputs[hooks.stalled]!.throttle = 0;
    };
    return real;
  };
  const config: RaceConfig = {
    ...defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0), laps: 1, opponents: 3, checkpointTimer: false, seed: 7, ...over,
  };
  const session = createRaceSession(config, { layout, spline, water, bus: new EventBus(), createAI }) as RaceSession;
  const reset = session.sim.resetBoat.bind(session.sim);
  session.sim.resetBoat = (boat) => {
    if (boat.id !== hooks.stalled) reset(boat); // or the AI's stuck recovery walks a stalled rival home
  };
  return { session, pilot: new Autopilot(session, layout, spline) };
}

type Race = ReturnType<typeof race>;

const step = (r: Race): void => r.session.fixedStep(r.pilot.drive(FIXED_DT), FIXED_DT);
const isFinal = (s: RaceSession): boolean => s.phase === 'finished' && s.resultsFinal;
const snapshot = (s: RaceSession): number[] =>
  s.sim.boats.flatMap((b) => [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.z, b.fuel]);

/** Runs to the moment the app shows the results (see App.settleStandings). */
function toFinal(r: Race): void {
  r.session.begin();
  for (let k = 0; k < T(240) && !isFinal(r.session); k++) step(r);
  expect(isFinal(r.session)).toBe(true);
}

/** Ticks on as the results screen does; returns the metres each boat covered. */
function podium(r: Race, seconds: number): number[] {
  const covered = r.session.sim.boats.map(() => 0);
  const last = r.session.sim.boats.map((b) => b.position.clone());
  for (let k = 0; k < T(seconds); k++) {
    step(r);
    for (const b of r.session.sim.boats) {
      const d = b.position.distanceTo(last[b.id]!);
      if (d < 5) covered[b.id]! += d; // a reset teleport is not travel
      last[b.id]!.copy(b.position);
    }
  }
  return covered;
}

describe('finished rivals under the podium shot', () => {
  it('race, standings and medal are bit-identical up to the final results; then the finishers keep going', { timeout: 120_000 }, () => {
    const now = race({});
    const before = race({}, { cruise: false });
    now.session.begin();
    before.session.begin();
    for (let k = 0; k < T(240) && !isFinal(now.session); k++) {
      step(now);
      step(before);
      if (k % 30 === 0 || isFinal(now.session)) expect(snapshot(now.session)).toEqual(snapshot(before.session));
    }
    expect(isFinal(now.session)).toBe(true);
    expect(isFinal(before.session)).toBe(true);
    const results = now.session.results()!;
    expect(results).toEqual({ ...before.session.results()!, config: results.config });
    const finishTimes = now.session.progress.map((p) => p.finishTime);
    expect(now.session.progress.every((p) => p.finished)).toBe(true);

    const covered = podium(now, 40);
    const stopped = podium(before, 40);
    for (let id = 1; id < 4; id++) {
      expect(covered[id]!, `rival ${id} distance`).toBeGreaterThan(900);
      expect(now.session.sim.boats[id]!.speed, `rival ${id} speed`).toBeGreaterThan(15);
      // what the finding described: without the flag they coast to a halt
      expect(before.session.sim.boats[id]!.speed, `rival ${id} speed before`).toBeLessThan(5);
      expect(stopped[id]!).toBeLessThan(covered[id]!);
    }
    // nothing that was decided moves
    expect(now.session.progress.map((p) => p.finishTime)).toEqual(finishTimes);
    const later = now.session.results()!;
    expect(later.standings).toEqual(results.standings);
    expect([later.position, later.medal, later.totalTime]).toEqual([results.position, results.medal, results.totalTime]);
  });

  it('a rival that never finished is still told to idle once the grace period is over', { timeout: 120_000 }, () => {
    const stalled = 2;
    let after = 0;
    let driven = 0;
    let finisherThrottle = 0;
    let live = true;
    const r: Race = race({}, {
      stalled,
      seen: (inputs, info) => {
        if (live || info.racing) return;
        after++;
        const i = inputs[stalled]!;
        if (i.throttle !== 0 || i.brake !== 0 || i.steer !== 0 || i.boost || i.jump || i.reset) driven++;
        finisherThrottle = Math.max(finisherThrottle, inputs[1]!.throttle);
      },
    });
    toFinal(r);
    expect(r.session.progress[stalled]!.finished).toBe(false);
    expect(r.session.progress[1]!.finished).toBe(true);
    live = false;
    const covered = podium(r, 5);
    expect(after).toBe(T(5));
    expect(driven).toBe(0);
    expect(finisherThrottle).toBeGreaterThan(0);
    expect(covered[1]!).toBeGreaterThan(80);
  });

  it('rivals that finished before the player timed out cruise too', { timeout: 120_000 }, () => {
    const r = race({ checkpointTimer: true });
    r.session.begin();
    const idle = createBoatInput();
    // The player never leaves the grid. The checkpoint clock is held until the rivals are home, then runs out.
    for (let k = 0; k < T(240) && r.session.phase !== 'failed'; k++) {
      if (!r.session.progress.slice(1).every((p) => p.finished)) (r.session as unknown as { clock: number }).clock = 10;
      r.session.fixedStep(idle, FIXED_DT);
    }
    expect(r.session.phase).toBe('failed');
    const results = r.session.results()!;
    const covered = podium(r, 15);
    for (let id = 1; id < 4; id++) {
      expect(r.session.progress[id]!.finished).toBe(true);
      expect(covered[id]!, `rival ${id} distance`).toBeGreaterThan(250);
    }
    const finishers = results.standings.filter((s) => s.totalTime > 0);
    expect(r.session.results()!.standings.slice(0, finishers.length)).toEqual(finishers);
  });
});
