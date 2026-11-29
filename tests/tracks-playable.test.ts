/**
 * "Is it playable" regression for the real tracks: full AI-driven races through the real RaceSession (grid, countdown,
 * checkpoint clock, laps, finish), with the player boat driven by the same AI as the rivals. Found and pinned:
 *  - the Solaris Inner Temple Run mouth was walled off by a solid buoy line, so the AI pack piled up against it at the harbour
 *    mouth and four of six races timed out before the first checkpoint;
 *  - Ironvale baffle blocks / moored barges left 2-4 m cracks against the chute and gorge walls that wedged wide hulls.
 */
import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type EventMode, type PlayableTrackId } from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';

interface Result { phase: string; time: number; lap: number; minClock: number; finite: boolean }

function race(track: PlayableTrackId, mode: EventMode, boat: BoatId, livery: number): Result {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const cfg = defaultRaceConfig(track, mode, boat, livery);
  const session = createRaceSession(cfg, { layout, spline, water, bus: new EventBus() });
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  const cap = Math.round(420 / FIXED_DT);
  let minClock = 999;
  let finite = true;
  for (let tick = 0; tick < cap && session.phase !== 'finished' && session.phase !== 'failed'; tick++) {
    info.racing = session.phase === 'racing';
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    if (session.phase === 'racing' && session.hud.checkpointTime < minClock) minClock = session.hud.checkpointTime;
    if (tick % 60 === 0 && !Number.isFinite(session.player.position.x + session.player.position.y + session.player.position.z + session.player.speed)) finite = false;
  }
  driver.dispose();
  return { phase: session.phase, time: session.sim.time, lap: session.hud.lap, minClock, finite };
}

describe('the real tracks are playable end to end (AI-driven races)', () => {
  const TRACKS: PlayableTrackId[] = ['solaris', 'ironvale'];

  for (const track of TRACKS) {
    // The Kraken is the widest hull: it is the one that wedges into cracks and loses the most time in traffic.
    for (const [boat, livery] of [['valkyrie', 0], ['kraken', 0]] as [BoatId, number][]) {
      it(`${track}: 12-boat 3-lap arcade race with the ${boat} finishes inside the checkpoint clock`, () => {
        const r = race(track, 'arcade', boat, livery);
        expect(r.finite).toBe(true);
        expect(r.phase).toBe('finished');
        expect(r.lap).toBe(3);
        // Never within 3 s of "TIME EXTENDED FAIL" for a competent driver on the pack's pace.
        expect(r.minClock).toBeGreaterThan(3);
      }, 180_000);
    }

    for (const mode of ['slalom', 'gauntlet'] as const) {
      it(`${track}: a one-lap ${mode} run finishes`, () => {
        const r = race(track, mode, 'valkyrie', 0);
        expect(r.finite).toBe(true);
        expect(r.phase).toBe('finished');
      }, 120_000);
    }
  }

  it('Solaris: the main channel wall is open where the Inner Temple Run leaves it (a solid wall makes the shortcut unreachable)', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const q = createTrackSample();
    const branch = layout.branches[1]!;
    expect(branch.entryS).toBeDefined();
    spline.sampleAt(0, branch.entryS! + 10, 0, q);
    expect(q.wall).toBe('open');
    // ...and closes again before the first colonnade arches, so the S is still a bounded course.
    spline.sampleAt(0, 700, 0, q);
    expect(q.wall).toBe('soft');
  });

  it('no obstacle leaves a wedge-trap crack (0.6-4.5 m) against a solid wall on Ironvale', () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const q = createTrackSample();
    const bad: string[] = [];
    for (const o of layout.obstacles) {
      if (o.kind !== 'baffle' && o.kind !== 'barge') continue; // piers/cranes are architectural and sit 1-2 m off the wall by design
      spline.sampleAt(o.branch, o.s, o.u, q);
      if (q.wall === 'open') continue;
      const gap = q.halfWidth - (Math.abs(o.u) + o.radius);
      if (gap > 0.6 && gap < 4.5) bad.push(`${o.kind}@${o.s}/u${o.u} gap ${gap.toFixed(1)} m`);
    }
    expect(bad).toEqual([]);
  });
});
