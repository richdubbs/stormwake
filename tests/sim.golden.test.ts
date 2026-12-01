/**
 * Golden single-player simulation trace (multiplayer plan P1, step 1).
 *
 * Recorded with the post-v0.1.0 bug fixes in, BEFORE the Synesthesia, multiplayer and High Quality wiring. If this
 * snapshot changes, single player on Solaris, Ironvale or the test track behaves differently. Do not run vitest with
 * -u to make it pass; only re-record for a deliberate, agreed gameplay change.
 *
 * RE-RECORDED ONCE, for one such change: which rivals the player can see (it masks the rubber band) is now decided by
 * the race session from sim state (ai/RubberBand.inSightCone, 55 degrees each side of the player's heading). Before,
 * the app passed a camera frustum and this test passed the stand-in rule `boat.id % 2 === 0`. The trace recorded
 * before it was verified unchanged with every other Synesthesia sim change in place.
 *
 * RE-RECORDED for the pickup grab riding the waves with the drawn canister on the shipped courses
 * (physics/world/pickups.ts). Only the Ironvale trace changed, from tick 13440, and only in its event hash (the state
 * hash is the same on every line): rival boat 3, airborne at the top of the 4.5 m grab window over canister 17, now
 * grabs it at tick 13435 instead of 13433, because the canister sits 0.25 m lower in a trough there. The player's big
 * air off ramps (physics/tuning.ts RAMP_BIG_AIR_*), restored in the same change, altered no trace. Each was checked on
 * its own against the previous recording, with the src/ai sources that recording was made with.
 *
 * RE-RECORDED for AI tuning that puts Ironvale Arcade difficulty back near v0.1.0. Only the three arcade traces
 * changed (slalom and gauntlet have no rivals). Test track and Solaris: the Aegis courtesy only (an armoured rival no
 * longer steers across into a person beside it, or lights Overdrive right beside one; ai/Racer.ts). With the courtesy
 * switched off both match the previous recording. Ironvale: also its course pace, a 2 kt top-speed trim and 35% of the
 * catch-up (ai/RubberBand.COURSE_PACE). The physics edits made meanwhile did not cause it: they pass the previous
 * recording with the previous src/ai, and the new one comes out the same with or without them.
 *
 * Every 60 ticks the trace holds two rolling FNV-1a hashes: one over the Float64 bytes of the sim state (every boat's
 * position, quaternion, velocity, angular velocity, fuel; sim time; race progress) and one over the event stream
 * (type, boat, other, value, value2, text). The first differing trace line locates a divergence to within 0.5 s.
 * Left out of the event hash, because cue fixes add them without moving any boat:
 * `other` on 'land' (fuel paid back, for the CLEAN SKIM banner), a 'vault:denied' cue event, and `value2` of the
 * scripted catastrophe 'splash' (boat -1), which carries the tag that stops its effects playing twice.
 */
import { describe, expect, it } from 'vitest';
import { Autopilot } from '../src/app/Autopilot';
import { EventBus, type GameEvent } from '../src/core/EventBus';
import {
  FIXED_DT, createBoatInput, type BoatId, type EventMode, type PlayableTrackId, type TrackLayout, type WaveSetSpec,
} from '../src/core/types';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession } from '../src/game/RaceSession';
import { FADE_AT } from '../src/game/StartRhythm';
import { getTrackLayout } from '../src/tracks/layouts';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

// ───────────────────────────── FNV-1a ─────────────────────────────

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const f64 = new Float64Array(1);
const bytes = new Uint8Array(f64.buffer);

function mixNumber(h: number, v: number): number {
  f64[0] = v;
  let x = h;
  for (let i = 0; i < 8; i++) x = Math.imul(x ^ bytes[i]!, FNV_PRIME);
  return x >>> 0;
}

function mixText(h: number, text: string): number {
  let x = mixNumber(h, text.length);
  for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), FNV_PRIME);
  return x >>> 0;
}

const hex = (h: number): string => h.toString(16).padStart(8, '0');

// ───────────────────────────── scenarios ─────────────────────────────

interface Scenario {
  name: string;
  /** null = the small test course. */
  track: PlayableTrackId | null;
  mode: EventMode;
  boat: BoatId;
  seed: number;
}

const SCENARIOS: readonly Scenario[] = [
  { name: 'test track arcade', track: null, mode: 'arcade', boat: 'barracuda', seed: 7 },
  { name: 'test track slalom', track: null, mode: 'slalom', boat: 'valkyrie', seed: 11 },
  { name: 'test track gauntlet', track: null, mode: 'gauntlet', boat: 'kraken', seed: 13 },
  { name: 'Solaris Cove arcade', track: 'solaris', mode: 'arcade', boat: 'valkyrie', seed: 101 },
  { name: 'Ironvale Spillway arcade', track: 'ironvale', mode: 'arcade', boat: 'trident', seed: 202 },
];

const CAP_S = 260;
const AFTER_IMPACT_S = 15;
const AFTER_FINISH_S = 5;
const TRACE_EVERY = 60;

const ticks = (s: number): number => Math.round(s / FIXED_DT);
/** True during a window of `length` ticks that repeats every `period` ticks from `first`. */
const pulse = (k: number, first: number, period: number, length: number): boolean =>
  k >= first && (k - first) % period < length;

interface Trace {
  ticks: number;
  phase: string;
  startRating: string;
  catastropheImpacts: number;
  events: Record<string, number>;
  trace: string[];
}

/** Everything observed across scenarios, for the coverage assertion. */
const seen = new Map<string, Trace>();
const realImpacts = new Set<PlayableTrackId>();

function record(sc: Scenario): Trace {
  const layout: TrackLayout = sc.track ? getTrackLayout(sc.track) : createTestLayout();
  const waves: WaveSetSpec = sc.track ? TRACK_BY_ID[sc.track].waves : TEST_WAVES;
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, waves);
  const bus = new EventBus();

  let eventHash = FNV_OFFSET;
  const counts = new Map<string, number>();
  let impacts = 0;
  bus.onAny((e: GameEvent) => {
    const type = e.type as string;
    if (type === 'vault:denied') return;
    counts.set(type, (counts.get(type) ?? 0) + 1);
    if (type === 'catastrophe' && e.value === 1) {
      impacts++;
      if (sc.track) realImpacts.add(sc.track);
    }
    eventHash = mixText(eventHash, type);
    eventHash = mixNumber(eventHash, e.boat);
    eventHash = mixNumber(eventHash, type === 'land' ? -1 : e.other);
    eventHash = mixNumber(eventHash, e.value);
    eventHash = mixNumber(eventHash, type === 'splash' && e.boat < 0 ? 0 : e.value2);
    eventHash = mixText(eventHash, e.text);
  });

  const config = { ...defaultRaceConfig(sc.track ?? 'solaris', sc.mode, sc.boat, 0), seed: sc.seed };
  const session = createRaceSession(config, { layout, spline, water, bus });
  const autopilot = new Autopilot(session, layout, spline);

  // Super Start cadence: brake, then snap exactly at the fade of 3, 2 and 1.
  const snap = [ticks(FADE_AT[0]), ticks(FADE_AT[1]), ticks(FADE_AT[2])] as const;
  const input = createBoatInput();
  const trace: string[] = [];
  let stateHash = FNV_OFFSET;
  let impactTick = -1;
  let finishedTick = -1;
  let startRating = 'none';
  let finite = true;
  session.begin();

  let k = 0;
  for (; k < ticks(CAP_S); k++) {
    const auto = autopilot.drive(FIXED_DT);
    if (session.phase === 'countdown') {
      const brake = k < snap[0] || (k >= snap[1] && k < snap[2]);
      Object.assign(input, createBoatInput());
      input.brake = brake ? 1 : 0;
      input.throttle = brake ? 0 : 1;
    } else {
      Object.assign(input, auto);
      // Fixed overlays on top of the autopilot: held Overdrive, Surge Vault presses and two manual resets.
      if (pulse(k, ticks(12), ticks(14), ticks(2.5))) input.boost = true;
      if (pulse(k, ticks(9), ticks(7.5), ticks(0.3))) input.jump = true;
      if (k === ticks(31) || k === ticks(83)) input.reset = true;
    }
    session.fixedStep(input, FIXED_DT);
    if (session.hud.startRating !== 'none') startRating = session.hud.startRating;

    if ((k + 1) % TRACE_EVERY === 0) {
      stateHash = mixNumber(stateHash, session.sim.time);
      for (const b of session.sim.boats) {
        const p = b.position, q = b.quaternion, v = b.velocity, w = b.angularVelocity;
        for (const n of [p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z, b.fuel]) {
          if (!Number.isFinite(n)) finite = false;
          stateHash = mixNumber(stateHash, n);
        }
      }
      for (const progress of session.progress) stateHash = mixNumber(stateHash, progress.distance);
      trace.push(`${k + 1} ${hex(stateHash)} ${hex(eventHash)}`);
    }

    if (impactTick < 0 && session.sim.world.catastrophes.some((c) => c.phase === 2)) impactTick = k;
    if (finishedTick < 0 && (session.phase === 'finished' || session.phase === 'failed')) finishedTick = k;
    if (sc.track) {
      if (impactTick >= 0 && k - impactTick >= ticks(AFTER_IMPACT_S)) break;
    } else if (finishedTick >= 0 && k - finishedTick >= ticks(AFTER_FINISH_S)) break;
  }
  autopilot.dispose();
  session.dispose();
  expect(finite).toBe(true);

  const events: Record<string, number> = {};
  for (const type of [...counts.keys()].sort()) events[type] = counts.get(type)!;
  return { ticks: k, phase: session.phase, startRating, catastropheImpacts: impacts, events, trace };
}

describe('golden single-player simulation', () => {
  for (const sc of SCENARIOS) {
    it(`${sc.name} matches the recorded trace`, { timeout: 300_000 }, () => {
      const result = record(sc);
      seen.set(sc.name, result);
      expect(result.startRating).toBe('super');
      expect(result).toMatchSnapshot();
    });
  }

  it('the scenarios exercise pickups, breakage, explosions, boat contact and both catastrophes', () => {
    expect(seen.size).toBe(SCENARIOS.length);
    const total = (type: string): number => [...seen.values()].reduce((sum, t) => sum + (t.events[type] ?? 0), 0);
    for (const type of ['pickup', 'break', 'explode', 'collide:boat', 'reset', 'vault', 'overdrive:on']) {
      expect(total(type), type).toBeGreaterThan(0);
    }
    expect([...realImpacts].sort()).toEqual(['ironvale', 'solaris']);
  });
});
