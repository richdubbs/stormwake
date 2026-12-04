/**
 * Frostmaw Fjord is playable end to end: the arcade race, the one-lap slalom and gauntlet, the medal pars and the flights the
 * ramps give, all on the real physics, the real RaceSession and the catalog's wave field. The player's boat is driven by the
 * same AI as the rivals, so this checks the course, not a person: NOT a feel test (nothing here has been played by a human).
 *
 *  1. ARCADE. 12 boats, 3 laps, the narrowest-margin hulls: it finishes, never comes within 3 s of "TIME EXTENDED FAIL", the
 *     lap-2 glacier calving fires, and the player boat never has to be reset on the main loop.
 *  2. SOLO ONE-LAP MODES. Slalom and gauntlet finish and the lap-2 catastrophe never arms (one lap).
 *  3. MEDAL PARS. Ordered, in the layout rule's range, and neither out of reach nor given away for the fastest, a middle and
 *     the slowest hulls (the way they were set is in docs/tracks/frostmaw-layout.md).
 *  4. RAMPS AND CRESTS. The two wake ramps, the floe jump and the calving slab, flown at cruise and at Overdrive by three hulls:
 *     no reset, no hard landing, and the gold at each wake apex is collected by a boat that takes the ramp at 100-135 kt.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type BoatState, type EventMode,
} from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { createRig, type Rig } from '../src/physics/testing';
import { createFrostmawLayout } from '../src/tracks/layouts/frostmaw';
import { frostPars } from '../src/tracks/layouts/frostmaw/items';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';

const MAIN = 0;

interface Run { phase: string; time: number; clean: number; lap: number; minClock: number; finite: boolean; catastrophePhase: number; resets: number }

/** One AI-driven run of `mode` on the assembled course, the player boat driven by the same AI as the rivals. */
function run(mode: EventMode, hull: BoatId, capS: number): Run {
  const layout = createFrostmawLayout();
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID.frostmaw.waves);
  const cfg = defaultRaceConfig('frostmaw', mode, hull, 0);
  const bus = new EventBus();
  const session = createRaceSession(cfg, { layout, spline, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  let resets = 0;
  // only a reset on the main loop counts: an AI-driven PLAYER boat may drift through a hidden route's doorway (it opens for a
  // human's hull, not for a rival's), where the AI cannot drive. That is the AI's and the routes' business, not the main loop's.
  bus.on('reset', (e) => { if (session.sim.boats[e.boat]!.cursor.branch === MAIN) resets++; });
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  let minClock = 999;
  let finite = true;
  let catastrophePhase = 0;
  for (let tick = 0; tick < Math.round(capS / FIXED_DT) && session.phase !== 'failed'; tick++) {
    if (session.phase === 'finished' && session.resultsFinal) break;
    for (const c of session.sim.world.catastrophes) catastrophePhase = Math.max(catastrophePhase, c.phase);
    info.racing = session.phase === 'racing' || (session.phase === 'finished' && !session.resultsFinal);
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    if (session.phase === 'racing' && session.hud.checkpointTime < minClock) minClock = session.hud.checkpointTime;
    if (tick % 60 === 0 && !Number.isFinite(session.player.position.x + session.player.position.y + session.player.position.z + session.player.speed)) finite = false;
  }
  const time = session.progress[0]!.finishTime;
  const out: Run = {
    phase: session.phase, time, clean: time - session.hud.penaltyTime, lap: session.hud.lap, minClock, finite, catastrophePhase, resets,
  };
  driver.dispose();
  session.dispose();
  return out;
}

describe('frostmaw arcade race (AI-driven player)', () => {
  // The Kraken is the widest hull: it is the one that wedges into cracks and loses the most time in traffic.
  for (const hull of ['valkyrie', 'kraken'] as BoatId[]) {
    it(`a 12-boat 3-lap race with the ${hull} finishes inside the checkpoint clock and sees the calving`, () => {
      const r = run('arcade', hull, 420);
      expect(r.finite).toBe(true);
      expect(r.phase).toBe('finished');
      expect(r.lap).toBe(3);
      expect(r.resets, 'player resets on the main loop').toBe(0);
      // never within 3 s of "TIME EXTENDED FAIL" for a competent driver on the pack's pace
      expect(r.minClock).toBeGreaterThan(3);
      // the lap-2 calving fires on a full race
      expect(r.catastrophePhase).toBeGreaterThan(0);
    }, 240_000);
  }
});

describe('frostmaw one-lap solo modes (AI-driven player)', () => {
  for (const mode of ['slalom', 'gauntlet'] as const) {
    it(`a one-lap ${mode} run finishes and the lap-2 calving never arms`, () => {
      const r = run(mode, 'valkyrie', 300);
      expect(r.finite).toBe(true);
      expect(r.phase).toBe('finished');
      expect(r.resets).toBe(0);
      expect(r.catastrophePhase).toBe(0);
    }, 180_000);
  }
});

describe('frostmaw medal pars', () => {
  const par = frostPars();

  it('are the layout\'s pars, ordered, and in the rule\'s range', () => {
    expect(createFrostmawLayout().par).toEqual(par);
    expect(par.race).toBe(193);
    for (const arr of [par.slalom, par.gauntlet]) {
      expect(arr[0]).toBeLessThan(arr[1]);
      expect(arr[1]).toBeLessThan(arr[2]);
      expect(arr[0]).toBeGreaterThan(35);
      expect(arr[2]).toBeLessThan(120);
    }
    // the shipped ratio to the field's pace: the race par is under the AI field's three-lap median (about 250 s) by 15-30%
    expect(par.race).toBeGreaterThan(250 * 0.7);
    expect(par.race).toBeLessThan(250 * 0.85);
  });

  it('are within reach of the headless driver and not given away, for the fastest, a middle and the slowest hulls', () => {
    const hulls: BoatId[] = ['sunrunner', 'barracuda', 'spectre', 'kraken'];
    for (const mode of ['slalom', 'gauntlet'] as const) {
      const medals = par[mode];
      for (const hull of hulls) {
        const t = run(mode, hull, 300);
        const tag = `${mode} ${hull}: ${t.time.toFixed(1)} s (clean ${t.clean.toFixed(1)}) against ${medals.join('/')}`;
        expect(t.phase, tag).toBe('finished');
        expect(t.resets, tag).toBe(0);
        // a slalom lap is judged without the +2.5 s a missed ring costs the headless driver, which chases no rings
        expect(mode === 'slalom' ? t.clean : t.time, tag).toBeLessThanOrEqual(medals[2]);
        // a driver that neither boosts nor aims is not a gold medal
        expect(t.clean, tag).toBeGreaterThan(medals[0]);
      }
    }
  }, 600_000);
});

// ───────────────────────────── ramps and crests ─────────────────────────────

const UP = new THREE.Vector3(0, 1, 0);

function launch(boat: BoatId, s: number, u: number, kt: number, catastrophe: boolean): { rig: Rig; b: BoatState } {
  const layout = createFrostmawLayout();
  const rig = createRig({ layout, waves: TRACK_BY_ID.frostmaw.waves, boats: [boat] });
  const b = rig.boats[0]!;
  if (catastrophe) {
    // the slab is only there once the calving has hit: arm it as already landed
    const c = rig.sim.world.catastrophes.find((x) => x.id === 'calving')!;
    c.phase = 2; c.triggeredAt = 0; c.impactAt = 0;
  }
  b.frozen = true;
  rig.run(Math.round(3 / FIXED_DT));
  b.frozen = false;
  b.cursor.branch = MAIN; b.cursor.s = s; b.cursor.mainS = s;
  rig.sim.resetBoat(b, kt);
  const q = rig.spline.sampleAt(MAIN, s, u, createTrackSample());
  b.position.set(q.cx + q.rx * u, q.y + 0.3, q.cz + q.rz * u);
  const yaw = Math.atan2(-q.tx, -q.tz);
  b.quaternion.setFromAxisAngle(UP, yaw);
  b.velocity.set(-Math.sin(yaw) * kt * KT, 0, -Math.cos(yaw) * kt * KT);
  return { rig, b };
}

const steerTo = (b: BoatState, yaw: number): number =>
  Math.max(-1, Math.min(1, Math.atan2(Math.sin(b.yaw - yaw), Math.cos(b.yaw - yaw)) * 2.5));

interface Flight { endS: number; resets: number; heavy: string[]; gold: boolean; airborneMax: number; tag: string }

/** Drives lane `u` from `s0` to `s1` at cruise `kt` (or at Overdrive), counting resets, landings and the pickups on the way. */
function fly(boat: BoatId, s0: number, s1: number, u: number, kt: number, overdrive: boolean, catastrophe: boolean): Flight {
  const { rig, b } = launch(boat, s0, u, kt, catastrophe);
  let resets = 0;
  let gold = false;
  const heavy: string[] = [];
  rig.bus.on('reset', () => { resets++; });
  rig.bus.on('pickup', (e) => { if (e.value === 2) gold = true; });
  rig.bus.on('land', (e) => { if (e.value !== 0) heavy.push(e.value === 1 ? 'heavy' : 'nose-dive'); });
  let airborneMax = 0;
  let airborne = 0;
  const tmp = createTrackSample();
  let endS = s0;
  for (let tick = 0; tick < 120 * 30; tick++) {
    const a = rig.spline.sampleAt(MAIN, b.sample.s + 25, u, tmp);
    const yaw = Math.atan2(-(a.cx + a.rx * u - b.position.x), -(a.cz + a.rz * u - b.position.z));
    const inp = rig.inputs[0]!;
    inp.throttle = overdrive || b.speed < kt * KT ? 1 : 0.6;
    inp.boost = overdrive;
    if (overdrive) b.fuel = Math.max(b.fuel, 5);
    inp.steer = steerTo(b, yaw);
    rig.run(1);
    endS = b.sample.s;
    airborne = b.airborne ? airborne + FIXED_DT : 0;
    airborneMax = Math.max(airborneMax, airborne);
    if (b.sample.s > s1 || resets > 0) break;
  }
  return { endS, resets, heavy, gold, airborneMax, tag: `${boat} ${overdrive ? 'OD' : kt + 'kt'} u${u} from ${s0}` };
}

describe('frostmaw ramps and crests', () => {
  const hulls: BoatId[] = ['valkyrie', 'barracuda', 'spectre'];
  // [name, from, to, lane, catastrophe, the apex carries a gold]
  const sites: Array<[string, number, number, number, boolean, boolean]> = [
    ['bow wave', 2100, 2330, 8, false, true],
    ['stern wake', 2300, 2475, -10.5, false, true],
    // the floe's gold sits past the lip: a fast Spectre jumps it and lands beyond, so it is not asserted here
    ['floe jump', 4590, 4800, 0, false, false],
    ['calving slab', 1330, 1470, 4, true, false],
  ];

  for (const [name, a, b, u, catastrophe, goldApex] of sites) {
    it(`${name}: no reset, no hard landing, at cruise and at Overdrive`, () => {
      for (const hull of hulls) {
        for (const [kt, od] of [[100, false], [135, false], [190, true]] as const) {
          const f = fly(hull, a, b, u, kt, od, catastrophe);
          expect(f.resets, f.tag).toBe(0);
          expect(f.endS, f.tag).toBeGreaterThan(b);
          expect(f.heavy, f.tag).toEqual([]);
          // a lip meant for pace is a hop, not a launch: never airborne for more than 2 s
          expect(f.airborneMax, f.tag).toBeLessThan(2);
          // a boat on the apex lane at 135 kt or less takes the gold on the ramp (Overdrive skims the lip and may miss it)
          if (goldApex && !od) expect(f.gold, f.tag).toBe(true);
        }
      }
    }, 300_000);
  }
});
