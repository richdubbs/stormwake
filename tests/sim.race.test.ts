import { describe, expect, it } from 'vitest';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import type { AIRaceInfo, CreateAIDirector, IAIDirector } from '../src/ai/types';
import { EventBus, type GameEventType } from '../src/core/EventBus';
import type { IRaceSession } from '../src/core/contracts';
import { clamp } from '../src/core/math';
import {
  FIXED_DT, KT, MAX_BOATS, createBoatInput, createTrackSample, type BoatInput, type BoatState, type EventMode,
  type RaceConfig, type RaceResults, type TrackLayout,
} from '../src/core/types';
import { defaultRaceConfig } from '../src/game/config';
import { createRaceSession, RaceSession } from '../src/game/RaceSession';
import { RIVALS } from '../src/game/rivals';
import { FADE_AT } from '../src/game/StartRhythm';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';

declare const process: { stderr: { write(s: string): boolean } };
const log = (s: string): void => { process.stderr.write(s + '\n'); };

// ───────────────────────────── harness ─────────────────────────────

interface Ev { type: GameEventType; boat: number; other: number; value: number; value2: number; text: string; x: number; y: number; z: number }

interface World {
  layout: TrackLayout;
  spline: TrackSpline;
  water: WaterField;
  bus: EventBus;
  events: Ev[];
  of(type: GameEventType): Ev[];
}

function makeWorld(layout: TrackLayout = createTestLayout()): World {
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TEST_WAVES);
  const bus = new EventBus();
  const events: Ev[] = [];
  bus.onAny((e) => {
    events.push({ type: e.type, boat: e.boat, other: e.other, value: e.value, value2: e.value2, text: e.text, x: e.x, y: e.y, z: e.z });
  });
  return { layout, spline, water, bus, events, of: (type) => events.filter((e) => e.type === type) };
}

function cfg(over: Partial<RaceConfig> = {}, mode: EventMode = 'arcade', boat: RaceConfig['playerBoat'] = 'valkyrie'): RaceConfig {
  return { ...defaultRaceConfig('solaris', mode, boat, 0), ...over };
}

const dt = FIXED_DT;
const T = (s: number): number => Math.round(s / dt); // seconds -> ticks

/** A director that drives every registered racer with a pursuit controller (a stand-in for the real AI). */
function fakeAI(spline: TrackSpline): CreateAIDirector {
  return () => {
    const racers: { boat: BoatState; pace: number; offset: number }[] = [];
    const q = createTrackSample();
    const director: IAIDirector = {
      addRacer(boat, _archetype, seed) {
        racers.push({ boat, pace: 0.82 + ((seed >>> 3) % 1000) / 1000 * 0.18, offset: (((seed >>> 13) % 1000) / 1000 - 0.5) * 16 });
      },
      update(inputs: BoatInput[], _dt: number, info: AIRaceInfo) {
        for (const r of racers) {
          const inp = inputs[r.boat.id]!;
          if (!info.racing || info.progress[r.boat.id]!.finished) {
            inp.throttle = 0; inp.brake = 0; inp.steer = 0; inp.boost = false; inp.jump = false; inp.pitch = 0; inp.reset = false;
            continue;
          }
          pursuit(spline, r.boat, r.offset, q, inp);
          inp.throttle = r.pace;
          inp.brake = 0;
        }
      },
      setVisibilityProbe() {},
      stuckResets: 0,
      dispose() { racers.length = 0; },
    };
    return director;
  };
}

/** Steer toward a point on the main line ahead of the boat (lateral offset u). */
function pursuit(spline: TrackSpline, boat: BoatState, u: number, scratch = createTrackSample(), out: BoatInput = createBoatInput()): BoatInput {
  const look = 22 + boat.speed * 0.45;
  const s = boat.cursor.branch === 0 ? boat.cursor.s : boat.cursor.mainS;
  spline.sampleAt(0, s + look, u, scratch);
  const tx = scratch.cx + scratch.rx * u - boat.position.x;
  const tz = scratch.cz + scratch.rz * u - boat.position.z;
  const fx = -Math.sin(boat.yaw), fz = -Math.cos(boat.yaw);
  const rx = Math.cos(boat.yaw), rz = -Math.sin(boat.yaw);
  const err = Math.atan2(tx * rx + tz * rz, tx * fx + tz * fz);
  out.steer = clamp(err * 2.2, -1, 1);
  out.throttle = 1;
  return out;
}

function newSession(w: World, config: RaceConfig, ai?: CreateAIDirector): RaceSession {
  return createRaceSession(config, { layout: w.layout, spline: w.spline, water: w.water, bus: w.bus, createAI: ai ?? fakeAI(w.spline) }) as RaceSession;
}

/** Run n ticks with a time-indexed input script: fn(t, input) where t = seconds since the first call. */
function run(s: IRaceSession, ticks: number, fn?: (t: number, i: BoatInput) => void, start = 0): number {
  const inp = createBoatInput();
  for (let k = 0; k < ticks; k++) {
    fn?.((start + k) * dt, inp);
    s.fixedStep(inp, dt);
  }
  return start + ticks;
}

/** The Super Start script: brake, then snaps at the fade of 3, 2, 1 plus the given errors (ticks). */
function rhythmScript(errTicks: [number, number, number], boostTapTick = -1) {
  const a = Math.round(FADE_AT[0] / dt) + errTicks[0];
  const b = Math.round(FADE_AT[1] / dt) + errTicks[1];
  const c = Math.round(FADE_AT[2] / dt) + errTicks[2];
  return (t: number, i: BoatInput): void => {
    const k = Math.round(t / dt);
    const brake = k < a || (k >= b && k < c);
    i.brake = brake ? 1 : 0;
    i.throttle = brake ? 0 : 1;
    i.boost = k === boostTapTick;
  };
}

// ───────────────────────────── countdown and Super Start ─────────────────────────────

describe('countdown and Super Start', () => {
  it('stays on the grid, frozen, until begin()', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    expect(s.phase).toBe('grid');
    const p0 = s.player.position.clone();
    run(s, T(1), (_t, i) => { i.throttle = 1; });
    expect(s.phase).toBe('grid');
    expect(s.player.frozen).toBe(true);
    expect(s.player.position.distanceTo(p0)).toBeLessThan(0.5);
    expect(s.hud.countdown).toBe(-1);
    expect(s.hud.startExpect).toBe('none');
    expect(s.hud.phase).toBe('grid');
  });

  it('emits 3, 2, 1, GO on the beat with the HUD gauge following', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    s.begin();
    expect(s.phase).toBe('countdown');
    const seen: { tick: number; value: number }[] = [];
    let tick = 0;
    const hudAt: Record<string, { c: number; ct: number; e: string }> = {};
    const inp = createBoatInput();
    for (; tick < T(4.2); tick++) {
      const n = w.events.length;
      s.fixedStep(inp, dt);
      for (let k = n; k < w.events.length; k++) if (w.events[k]!.type === 'countdown') seen.push({ tick, value: w.events[k]!.value });
      const t = (tick + 1) * dt;
      for (const probe of [0.5, 1.2, 1.5, 1.6, 2.2, 2.6, 3.2, 3.6, 4.2]) {
        if (Math.abs(t - probe) < dt / 2) hudAt[probe.toFixed(1)] = { c: s.hud.countdown, ct: s.hud.countdownT, e: s.hud.startExpect };
      }
    }
    expect(seen.map((x) => x.value)).toEqual([3, 2, 1, 0]);
    expect(seen.map((x) => x.tick)).toEqual([T(1), T(2), T(3), T(4)]);
    expect(w.of('race:start').length).toBe(1);
    expect(s.phase).toBe('racing');
    expect(hudAt['0.5']).toMatchObject({ c: -1, e: 'brake' });
    expect(hudAt['1.2']!.c).toBe(3);
    expect(hudAt['1.2']!.ct).toBeCloseTo(0.2, 1);
    expect(hudAt['1.2']!.e).toBe('brake');
    expect(hudAt['1.6']).toMatchObject({ c: 3, e: 'throttle' });
    expect(hudAt['2.2']!.c).toBe(2);
    expect(hudAt['2.2']!.e).toBe('throttle');
    expect(hudAt['2.6']).toMatchObject({ c: 2, e: 'brake' });
    expect(hudAt['3.2']).toMatchObject({ c: 1, e: 'brake' });
    expect(hudAt['3.6']).toMatchObject({ c: 1, e: 'throttle' });
    expect(hudAt['4.2']!.c).toBe(0);
    expect(hudAt['4.2']!.e).toBe('throttle');
    // the GO numeral leaves after a second
    run(s, T(1.2));
    expect(s.hud.countdown).toBe(-1);
    expect(s.hud.startExpect).toBe('none');
  });

  it('a perfect rhythm is a SUPER START: 9.0 s of fuel, launch, announcement', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    s.begin();
    run(s, T(4) + 1, rhythmScript([0, 0, 0]));
    const ss = w.of('superstart');
    expect(ss).toHaveLength(1);
    expect(ss[0]).toMatchObject({ boat: 0, value: 2 });
    expect(ss[0]!.value2).toBeCloseTo(9.0, 5);
    expect(s.hud.startRating).toBe('super');
    expect(s.player.frozen).toBe(false);
    // the fuel is granted at GO (a tick of Overdrive burn may follow if boost were held; it is not)
    expect(s.player.fuel).toBeCloseTo(9.0, 5);
    const callouts = w.of('callout');
    expect(callouts.some((c) => c.text.startsWith('SUPER START') && c.value === 1)).toBe(true);
    // the hop is visible: a super start is ahead of the same start without the rhythm one second later
    run(s, T(1), rhythmScript([0, 0, 0]), T(4) + 1);
    const w2 = makeWorld();
    const s2 = newSession(w2, cfg());
    s2.begin();
    run(s2, T(4) + 1, (_t, i) => { i.throttle = 1; });
    run(s2, T(1), (_t, i) => { i.throttle = 1; }, T(4) + 1);
    log(`1 s after GO: super ${s.progress[0]!.distance.toFixed(1)} m ${(s.player.speed / KT).toFixed(0)} kt, none ${s2.progress[0]!.distance.toFixed(1)} m ${(s2.player.speed / KT).toFixed(0)} kt`);
    expect(s.progress[0]!.distance).toBeGreaterThan(s2.progress[0]!.distance + 8);
  });

  it('timing errors scale the Super Start fuel from 9 s down to 6 s', () => {
    const cases: { err: [number, number, number]; fuel: number; rating: number }[] = [
      { err: [6, -6, 6], fuel: 6 + 3 * (1 - 0.05 / 0.09), rating: 2 }, // 50 ms each
      { err: [9, -9, 9], fuel: 6 + 3 * (1 - 0.075 / 0.09), rating: 2 }, // 75 ms each
      { err: [0, 6, -12], fuel: 6 + 3 * (1 - ((0 + 0.05 + 0.1) / 3) / 0.09), rating: 2 }, // mean 50 ms
      { err: [11, 11, 11], fuel: 6, rating: 2 }, // >= 90 ms: floor
      { err: [21, -21, 21], fuel: 6, rating: 2 }, // 175 ms: just inside the +-0.18 s window
    ];
    for (const c of cases) {
      const w = makeWorld();
      const s = newSession(w, cfg());
      s.begin();
      run(s, T(4) + 1, rhythmScript(c.err));
      const ss = w.of('superstart')[0]!;
      expect(ss.value).toBe(c.rating);
      expect(ss.value2).toBeCloseTo(c.fuel, 4);
      expect(s.player.fuel).toBeCloseTo(c.fuel, 4);
    }
  });

  it('a snap outside +-0.18 s, a missing brake or a dropped throttle spoils the Super Start', () => {
    const bad: { name: string; script: (t: number, i: BoatInput) => void }[] = [
      { name: 'late snap 3', script: rhythmScript([23, 0, 0]) }, // 191 ms
      { name: 'early snap 2', script: rhythmScript([0, -23, 0]) },
      { name: 'late snap 1', script: rhythmScript([0, 0, 25]) },
      {
        name: 'no brake before the 3',
        script: (t, i) => { rhythmScript([0, 0, 0])(t, i); if (t < 1.2) { i.brake = 0; i.throttle = 0; } },
      },
      {
        name: 'throttle released at GO',
        script: (t, i) => { rhythmScript([0, 0, 0])(t, i); if (t >= 3.9) { i.throttle = 0; i.brake = 0; } },
      },
      { name: 'throttle held the whole time', script: (_t, i) => { i.throttle = 1; i.brake = 0; } },
    ];
    for (const b of bad) {
      const w = makeWorld();
      const s = newSession(w, cfg());
      s.begin();
      run(s, T(4) + 20, b.script);
      const ss = w.of('superstart');
      expect(ss, b.name).toHaveLength(1);
      expect(ss[0]!.value, b.name).toBe(0);
      expect(s.hud.startRating, b.name).toBe('none');
      expect(s.player.fuel, b.name).toBeLessThan(0.5);
    }
  });

  it('accessibility: throttle held and a Boost tap in [GO-0.18, GO+0.06] is a GOOD START (+3 s)', () => {
    const goTick = T(4);
    const taps: { tick: number; good: boolean }[] = [
      { tick: goTick - 21, good: true }, // 175 ms early
      { tick: goTick - 10, good: true },
      { tick: goTick, good: true },
      { tick: goTick + 5, good: true }, // 42 ms late
      { tick: goTick + 7, good: true }, // 58 ms late
      { tick: goTick - 23, good: false }, // 191 ms early
      { tick: goTick + 9, good: false }, // 75 ms late
    ];
    for (const tap of taps) {
      const w = makeWorld();
      const s = newSession(w, cfg());
      s.begin();
      run(s, T(4) + 30, (t, i) => { i.throttle = 1; i.brake = 0; i.boost = Math.round(t / dt) === tap.tick; });
      const ss = w.of('superstart');
      expect(ss, `tap ${tap.tick - goTick}`).toHaveLength(1);
      expect(ss[0]!.value, `tap ${tap.tick - goTick}`).toBe(tap.good ? 1 : 0);
      if (tap.good) {
        expect(ss[0]!.value2).toBe(3);
        expect(s.hud.startRating).toBe('good');
        expect(w.of('callout').some((c) => c.text.startsWith('GOOD START') && c.value === 0)).toBe(true);
      } else {
        expect(s.hud.startRating).toBe('none');
      }
    }
  });

  it('a Boost tap without throttle held is nothing', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    s.begin();
    run(s, T(4) + 20, (t, i) => { i.throttle = 0; i.brake = 0; i.boost = Math.round(t / dt) === T(4); });
    expect(w.of('superstart')[0]!.value).toBe(0);
  });

  it('missing everything is "none": no fuel, no hop, boats still unfrozen at GO', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    s.begin();
    run(s, T(4) + 10);
    expect(w.of('superstart')[0]).toMatchObject({ boat: 0, value: 0, value2: 0 });
    expect(s.player.fuel).toBe(0);
    for (const b of s.sim.boats) expect(b.frozen).toBe(false);
  });

  it('keeps the grid frozen through the countdown and ignores a pending reset there', () => {
    const w = makeWorld();
    const s = newSession(w, cfg());
    const p0 = s.player.position.clone();
    s.begin();
    const inp = createBoatInput();
    inp.throttle = 1;
    for (let k = 0; k < T(3.9); k++) {
      inp.reset = true;
      s.fixedStep(inp, dt);
      expect(inp.reset).toBe(false);
    }
    expect(s.player.frozen).toBe(true);
    expect(Math.hypot(s.player.position.x - p0.x, s.player.position.z - p0.z)).toBeLessThan(0.6);
  });
});

// ───────────────────────────── scripted boats (rules without physics) ─────────────────────────────

interface Script {
  /** Speed (m/s) and lateral line / height of every boat; pos = unwrapped distance along the main line. */
  v: number[];
  u: number[];
  h: number[];
  pos: number[];
  /** Optional per-tick hook (tick index since install) to change the line or speed. */
  tick?: (k: number) => void;
  /** Extra offset added to the reported main-line position (simulates projection jitter). */
  jitter: (k: number) => number;
}

/** Replace sim.step with kinematic motion along the main line so race rules can be tested exactly. */
function installScript(s: RaceSession, w: World): Script {
  const L = w.spline.mainLength;
  const boats = s.sim.boats;
  const sc: Script = {
    v: boats.map(() => 0), u: boats.map(() => 0), h: boats.map(() => 0.4),
    pos: boats.map((b) => { const d = b.cursor.mainS % L; return d > L / 2 ? d - L : d; }),
    jitter: () => 0,
  };
  const q = createTrackSample();
  let k = 0;
  s.sim.step = (_inputs, d) => {
    sc.tick?.(k);
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i]!;
      if (!b.frozen) sc.pos[i] = sc.pos[i]! + sc.v[i]! * d;
      w.spline.sampleAt(0, sc.pos[i]!, sc.u[i]!, q);
      b.position.set(q.cx + q.rx * sc.u[i]!, q.y + sc.h[i]!, q.cz + q.rz * sc.u[i]!);
      const m = (sc.pos[i]! + (i === 0 ? sc.jitter(k) : 0)) % L;
      b.sample.mainS = m < 0 ? m + L : m;
      b.sample.branch = 0;
      b.speed = b.frozen ? 0 : Math.abs(sc.v[i]!);
      b.yaw = Math.atan2(-q.tx, -q.tz);
    }
    k++;
  };
  return sc;
}

/** Step until a predicate holds (or give up); returns ticks run. */
function until(s: IRaceSession, pred: () => boolean, maxTicks: number, fn?: (t: number, i: BoatInput) => void, start = 0): number {
  const inp = createBoatInput();
  let k = 0;
  for (; k < maxTicks && !pred(); k++) {
    fn?.((start + k) * dt, inp);
    s.fixedStep(inp, dt);
  }
  return k;
}

/** Begin and run through the countdown (no rhythm), leaving the session at the first racing tick. */
function startRace(s: RaceSession): void {
  s.begin();
  until(s, () => s.phase === 'racing', T(5));
}

const withLayout = (over: Partial<TrackLayout>): TrackLayout => ({ ...createTestLayout(), ...over });

// ───────────────────────────── progress, laps, positions, finish ─────────────────────────────

describe('progress, laps, positions and finishing (scripted boats)', () => {
  it('a 12-boat 3-lap race: monotone wrap-safe distance, lap events, finish order, standings', () => {
    const w = makeWorld();
    const s = newSession(w, cfg({ checkpointTimer: false }));
    const L = w.spline.mainLength;
    const sc = installScript(s, w);
    const d0 = s.progress.map((p) => p.distance);
    // Grid: the player starts level with the line (slot 8), rows behind it start at negative distance.
    expect(d0[0]).toBeCloseTo(0, 0);
    expect(d0.some((d) => d < -10)).toBe(true);
    expect(d0.every((d) => d > -40 && d < 70)).toBe(true);
    sc.v = s.sim.boats.map((_b, i) => (i === 0 ? 63 : 56 + 1.2 * i));
    startRace(s);
    expect(s.sim.boats.length).toBe(12);

    // 2 s after GO: nobody got a lap for crossing the line at the start
    until(s, () => s.hud.totalTime >= 2, T(3));
    expect(s.progress.every((p) => p.lap === 1)).toBe(true);
    expect(w.of('lap')).toHaveLength(0);

    // run the whole race, checking invariants every tick
    const prevDist = s.progress.map((p) => p.distance);
    let bad = '';
    let firstFinishTick = -1;
    const inp = createBoatInput();
    let k = 0;
    for (; k < T(200) && !s.progress.every((p) => p.finished); k++) {
      s.fixedStep(inp, dt);
      const ranks = new Set<number>();
      s.progress.forEach((p, i) => {
        if (p.distance < prevDist[i]! - 1e-9) bad = `distance of ${i} went backwards`;
        prevDist[i] = p.distance;
        ranks.add(p.position);
        if (!p.finished && Math.abs(p.distance - sc.pos[i]!) > 1e-6) bad = `distance of ${i} drifted from the true progress (${p.distance} vs ${sc.pos[i]})`;
        if (p.finished && firstFinishTick < 0) firstFinishTick = k;
        if (!(p.lap >= 1 && p.lap <= 3)) bad = `lap ${p.lap}`;
      });
      if (ranks.size !== 12 || Math.min(...ranks) !== 1 || Math.max(...ranks) !== 12) bad = 'positions are not a permutation';
      // unfinished boats are ordered by distance, finished ones above them by finish time
      const byPos = s.progress.slice().sort((a, b) => a.position - b.position);
      for (let r = 1; r < byPos.length; r++) {
        const a = byPos[r - 1]!, b = byPos[r]!;
        if (a.finished === b.finished && (a.finished ? a.finishTime > b.finishTime : a.distance < b.distance)) bad = `order broken at ${r}`;
        if (!a.finished && b.finished) bad = 'a finished boat is ranked below an unfinished one';
      }
      expect(s.hud.position).toBe(s.progress[0]!.position);
      if (bad) break;
    }
    expect(bad).toBe('');
    expect(k).toBeLessThan(T(200));

    // exact finishing times: (3L - d0) / v
    const expected = s.progress.map((_p, i) => (3 * L - d0[i]!) / sc.v[i]!);
    s.progress.forEach((p, i) => {
      expect(p.finished).toBe(true);
      expect(p.finishTime).toBeCloseTo(expected[i]!, 4);
      expect(p.lapTimes).toHaveLength(3);
      expect(p.lapTimes.reduce((a, b) => a + b, 0)).toBeCloseTo(p.finishTime, 4);
      expect(p.bestLap).toBeCloseTo(Math.min(...p.lapTimes), 9);
      expect(s.sim.boats[i]!.finished).toBe(true);
    });
    const finishOrder = expected.map((t, i) => ({ t, i })).sort((a, b) => a.t - b.t).map((x) => x.i);
    expect(s.progress.map((p) => p.position)).toEqual(
      s.progress.map((_p, i) => finishOrder.indexOf(i) + 1),
    );

    // events: player lap 2 and 3 with the previous lap time, one finallap, 12 finish events in order
    const laps = w.of('lap');
    expect(laps.map((e) => [e.boat, e.value])).toEqual([[0, 2], [0, 3]]);
    expect(laps[0]!.value2).toBeCloseTo(s.progress[0]!.lapTimes[0]!, 9);
    expect(w.of('finallap')).toHaveLength(1);
    expect(w.of('finallap')[0]!.boat).toBe(0);
    const fin = w.of('finish');
    expect(fin).toHaveLength(12);
    expect(fin.map((e) => e.boat)).toEqual(finishOrder);
    expect(fin.map((e) => e.value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    fin.forEach((e) => expect(e.value2).toBeCloseTo(expected[e.boat]!, 4));
    expect(w.of('race:over')).toHaveLength(1);
    expect(w.of('race:over')[0]!.value).toBe(0);
  });

  it('the race ends for the player when they finish; rivals still on the water are DNF with an estimated gap', () => {
    const w = makeWorld();
    const s = newSession(w, cfg({ checkpointTimer: false }));
    const L = w.spline.mainLength;
    const sc = installScript(s, w);
    sc.v = s.sim.boats.map((_b, i) => (i === 0 ? 63 : 56 + 1.2 * i));
    startRace(s);
    expect(s.results()).toBeNull();
    until(s, () => s.phase === 'finished', T(200));
    expect(s.phase).toBe('finished');
    expect(s.hud.phase).toBe('finished');
    const r = s.results()!;
    expect(r).not.toBeNull();
    expect(r.failed).toBe(false);
    const d0 = s.progress.map((p, i) => (p.finished ? sc.pos[i]! - (sc.pos[i]! - 0) : 0));
    void d0;
    // 12 rows, positions 1..12 in order, exactly one player row, names are the pilots
    expect(r.standings.map((x) => x.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(r.standings.filter((x) => x.isPlayer)).toHaveLength(1);
    const me = r.standings.find((x) => x.isPlayer)!;
    expect(me.pilot).toBe('YOU');
    expect(me.boatName).toBe(BOAT_BY_ID.valkyrie.name);
    expect(me.position).toBe(r.position);
    expect(me.totalTime).toBeCloseTo(r.totalTime, 9);
    expect(new Set(r.standings.map((x) => x.pilot)).size).toBe(12);
    // finishers have a time, the others are DNF (0) with a positive estimated gap that matches the (constant) pace
    const winner = r.standings[0]!;
    expect(winner.gap).toBe(0);
    const winnerTime = winner.totalTime > 0 ? winner.totalTime : s.progress[winner.boat]!.finishTime;
    let dnf = 0;
    for (const row of r.standings) {
      const p = s.progress[row.boat]!;
      if (p.finished) {
        expect(row.totalTime).toBeCloseTo(p.finishTime, 9);
        expect(row.gap).toBeCloseTo(p.finishTime - winnerTime, 6);
      } else {
        dnf++;
        expect(row.totalTime).toBe(0);
        const estimate = (3 * L - p.distance) / sc.v[row.boat]! + s.hud.totalTime;
        expect(row.gap).toBeCloseTo(estimate - winnerTime, 2);
      }
      expect(row.color).toMatch(/^#/);
    }
    expect(dnf).toBeGreaterThan(0);
    expect(r.bestLap).toBeGreaterThan(0);
    expect(r.penaltyTime).toBe(0);
    expect(r.ringsTotal).toBe(0);
    // the session keeps simulating: later the rivals finish and a fresh snapshot has everybody's time
    until(s, () => s.progress.every((p) => p.finished), T(200));
    const r2 = s.results()!;
    expect(r2.standings.every((x) => x.totalTime > 0)).toBe(true);
    expect(r2.position).toBe(r.position);
    expect(r2.standings[0]!.gap).toBe(0);
  });
});
