/**
 * AI package tests: lap behaviour of every craft, a 12-boat pack, the shortcut hunter's Surge Vault onto the Ledge,
 * masked rubber banding, the stability assist flag, determinism, cost and allocation.
 * Diagnostics go to stderr (vitest swallows console.log).
 */
import { describe, expect, it } from 'vitest';
import { BOATS } from '../src/boats/boatCatalog';
import { createAIDirector } from '../src/ai/AIDirector';
import {
  COURSE_PACE, RB_CATCH, RB_FINAL_LAP_CATCH, RB_SLOW, RubberBandDirector, inSightCone, rubberBandTarget,
} from '../src/ai/RubberBand';
import type { AIArchetype, AIRaceInfo } from '../src/ai/types';
import { wrapDelta } from '../src/core/math';
import { FIXED_DT, createTrackSample, type BoatId, type BoatState, type RacerProgress } from '../src/core/types';
import { createRig, FLAT_WAVES, heapUsed, obtainGc, type Rig } from '../src/physics/testing';

const log = (s: string): void => {
  (globalThis as unknown as { process?: { stderr: { write(s: string): void } } }).process?.stderr.write(`${s}\n`);
};

const ARCHETYPES: readonly AIArchetype[] = ['apexCarver', 'bruiser', 'draftTactician', 'shortcutHunter'];
const ALL_IDS: readonly BoatId[] = BOATS.map((b) => b.id);
/** A full grid of twelve: the original nine (the craft computer rivals come from, and the Phantom) and three again. */
const PACK: readonly BoatId[] = [...ALL_IDS.filter((id) => id !== 'manta'), 'valkyrie', 'barracuda', 'kraken'];

// ───────────────────────────── harness ─────────────────────────────

interface HarnessOptions {
  boats: readonly BoatId[];
  archetypes?: readonly AIArchetype[];
  seed?: number;
  laps: number;
  playerId?: number;
  flat?: boolean;
  fuel?: number;
  /** Register the AI for every boat (default) or only these ids. */
  ai?: readonly number[];
}

interface Harness {
  rig: Rig;
  director: ReturnType<typeof createAIDirector>;
  progress: RacerProgress[];
  info: AIRaceInfo;
  lapLength: number;
  /** Per boat: lap completion times (sim seconds). */
  lapTimes: number[][];
  finishTime: Float64Array;
  wallTicks: Int32Array;
  maxWallRun: Float64Array;
  wallRun: Float64Array;
  step(): void;
  allFinished(): boolean;
}

function createHarness(o: HarnessOptions): Harness {
  const rig = createRig({ boats: o.boats, waves: o.flat ? FLAT_WAVES : undefined });
  const director = createAIDirector({ sim: rig.sim, layout: rig.layout, spline: rig.spline });
  const n = o.boats.length;
  const aiIds = o.ai ?? o.boats.map((_, i) => i);
  for (const i of aiIds) {
    const arche = o.archetypes ? o.archetypes[i % o.archetypes.length]! : ARCHETYPES[i % ARCHETYPES.length]!;
    director.addRacer(rig.boats[i]!, arche, (o.seed ?? 1) * 1000 + i * 17 + 3);
    if (o.fuel !== undefined) rig.boats[i]!.fuel = o.fuel;
  }
  const L = rig.spline.mainLength;
  const progress: RacerProgress[] = Array.from({ length: n }, (_, i) => ({
    boat: i, lap: 1, distance: wrapDelta(rig.boats[i]!.cursor.mainS, 0, L), lapTime: 0, lapTimes: [], bestLap: 0,
    totalTime: 0, position: i + 1, finished: false, finishTime: 0, nextCheckpoint: 0,
  }));
  const info: AIRaceInfo = {
    progress, playerId: o.playerId ?? 0, racing: true, lapCount: o.laps, time: 0,
  };
  const last = new Float64Array(n);
  for (let i = 0; i < n; i++) last[i] = rig.boats[i]!.cursor.mainS;
  const lapStart = new Float64Array(n);
  const lapTimes: number[][] = Array.from({ length: n }, () => []);
  const finishTime = new Float64Array(n);
  const wallTicks = new Int32Array(n);
  const maxWallRun = new Float64Array(n);
  const wallRun = new Float64Array(n);

  const h: Harness = {
    rig, director, progress, info, lapLength: L, lapTimes, finishTime, wallTicks, maxWallRun, wallRun,
    step() {
      info.time = rig.sim.time;
      director.update(rig.inputs, FIXED_DT, info);
      rig.sim.step(rig.inputs, FIXED_DT);
      const t = rig.sim.time;
      for (let i = 0; i < n; i++) {
        const b = rig.boats[i]!;
        const p = progress[i]!;
        const ms = b.sample.mainS;
        p.distance += wrapDelta(ms, last[i]!, L);
        last[i] = ms;
        const lap = Math.min(o.laps, Math.max(1, Math.floor(p.distance / L) + 1));
        if (lap > p.lap) {
          lapTimes[i]!.push(t - lapStart[i]!);
          lapStart[i] = t;
          p.lap = lap;
        }
        if (!p.finished && p.distance >= o.laps * L) {
          p.finished = true;
          p.finishTime = t;
          finishTime[i] = t;
          b.finished = true;
          lapTimes[i]!.push(t - lapStart[i]!);
        }
        if (b.wallContact > 0) {
          wallTicks[i]!++;
          wallRun[i] = wallRun[i]! + FIXED_DT;
          if (wallRun[i]! > maxWallRun[i]!) maxWallRun[i] = wallRun[i]!;
        } else wallRun[i] = 0;
      }
    },
    allFinished() {
      return progress.every((p) => p.finished);
    },
  };
  return h;
}

function checkFinite(b: BoatState): boolean {
  const p = b.position;
  const v = b.velocity;
  const q = b.quaternion;
  return [p.x, p.y, p.z, v.x, v.y, v.z, q.x, q.y, q.z, q.w].every(Number.isFinite);
}

// ───────────────────────────── 1. every craft, alone ─────────────────────────────

describe('AI solo laps on the test track', () => {
  it('every one of the 9 craft completes 2 laps with no stuck resets and sane lap times', () => {
    const rows: string[] = [];
    for (let k = 0; k < ALL_IDS.length; k++) {
      const id = ALL_IDS[k]!;
      const h = createHarness({ boats: [id], archetypes: [ARCHETYPES[k % ARCHETYPES.length]!], laps: 2, seed: 5 + k });
      const par = h.rig.layout.par.race / h.rig.layout.laps; // s per lap
      let ticks = 0;
      const limit = Math.round((par * 2 * 2.6) / FIXED_DT);
      while (!h.allFinished() && ticks < limit) {
        h.step();
        ticks++;
        if (ticks % 600 === 0) expect(checkFinite(h.rig.boats[0]!)).toBe(true);
      }
      const b = h.rig.boats[0]!;
      expect(checkFinite(b), `${id} finite`).toBe(true);
      expect(h.allFinished(), `${id} finished 2 laps in time`).toBe(true);
      expect(h.director.stuckResets, `${id} stuck resets`).toBe(0);
      for (const lt of h.lapTimes[0]!) {
        expect(lt, `${id} lap time ${lt.toFixed(1)}`).toBeGreaterThan(par * 0.45);
        expect(lt, `${id} lap time ${lt.toFixed(1)}`).toBeLessThan(par * 1.9);
      }
      // No wall deadlocks: never riding a wall for long, and only a small share of the race against one.
      expect(h.maxWallRun[0]!, `${id} longest wall ride`).toBeLessThan(3);
      expect(h.wallTicks[0]! * FIXED_DT, `${id} wall time`).toBeLessThan(0.15 * h.rig.sim.time);
      rows.push(`${id}:${h.lapTimes[0]!.map((x) => x.toFixed(1)).join('/')}s wall=${(h.wallTicks[0]! * FIXED_DT).toFixed(1)}s`);
    }
    log(`[AI solo laps] par ${(110 / 3).toFixed(1)} s/lap  ${rows.join('  ')}`);
  }, 120_000);
});

// ───────────────────────────── 2. a full pack ─────────────────────────────

describe('AI pack race', () => {
  it('12 boats, 3 laps: nobody stuck, nothing non-finite, everybody finishes with a reasonable spread', () => {
    const ids: BoatId[] = [...PACK];
    const h = createHarness({ boats: ids, laps: 3, seed: 3, playerId: 0 });
    const par = h.rig.layout.par.race;
    const limit = Math.round((par * 2.8) / FIXED_DT);
    let ticks = 0;
    while (!h.allFinished() && ticks < limit) {
      h.step();
      ticks++;
      if (ticks % 400 === 0) for (const b of h.rig.boats) expect(checkFinite(b)).toBe(true);
    }
    for (const b of h.rig.boats) expect(checkFinite(b), `boat ${b.id} finite`).toBe(true);
    const finishers = Array.from(h.finishTime).filter((t) => t > 0);
    expect(finishers.length, 'everybody finishes').toBe(ids.length);
    const spread = Math.max(...finishers) - Math.min(...finishers);
    log(`[AI pack] finish ${Math.min(...finishers).toFixed(1)}..${Math.max(...finishers).toFixed(1)} s (par ${par}) spread ${spread.toFixed(1)} s, resets ${h.director.stuckResets}, wall s ${Array.from(h.wallTicks).map((x) => (x * FIXED_DT).toFixed(0)).join(',')}`);
    expect(h.director.stuckResets, 'stuck resets in the pack').toBeLessThanOrEqual(2);
    expect(spread).toBeGreaterThan(0.5);
    expect(spread).toBeLessThan(par * 0.6);
    for (let i = 0; i < ids.length; i++) expect(h.maxWallRun[i]!, `boat ${i} wall ride`).toBeLessThan(6);
  }, 120_000);
});

// ───────────────────────────── 3. the Ledge vault ─────────────────────────────

describe('Shortcut Hunter', () => {
  it('vaults onto the raised Ledge: at least 70% of the attempts of every class end on it, without crashing', () => {
    // Novice / Pro / Expert craft, default chop, four seeds each, six laps with the tank topped up (this test is about
    // the vault, not fuel economy). Everything is seeded: the numbers below are deterministic.
    const classes: BoatId[] = ['valkyrie', 'barracuda', 'spectre', 'phantom'];
    const rows: string[] = [];
    let attempts = 0;
    let landed = 0;
    let approaches = 0;
    for (const id of classes) {
      let cAttempts = 0;
      let cLanded = 0;
      for (const seed of [11, 12, 13, 14]) {
        const h = createHarness({ boats: [id], archetypes: ['shortcutHunter'], laps: 6, seed, fuel: 12 });
        const b = h.rig.boats[0]!;
        let onLedge = false;
        let entries = 0;
        let rejoins = 0;
        let minLedgeSpeed = Infinity;
        let tumbled = false;
        let ticks = 0;
        const limit = Math.round((38 * 6 * 1.8) / FIXED_DT);
        while (!h.allFinished() && ticks < limit) {
          if (b.fuel < 8) h.rig.sim.grantFuel(b, 12 - b.fuel);
          h.step();
          ticks++;
          if (b.sample.branch === 1) {
            if (!onLedge) entries++;
            onLedge = true;
            if (b.speed < minLedgeSpeed) minLedgeSpeed = b.speed;
            if (b.tumble > 0) tumbled = true;
          } else if (onLedge) {
            onLedge = false;
            rejoins++;
          }
        }
        const st = h.director.stats;
        cAttempts += st.vaultsStarted;
        cLanded += st.vaultLandedOnBranch;
        approaches += st.approaches;
        expect(checkFinite(b), `${id}/${seed} finite`).toBe(true);
        expect(h.allFinished(), `${id}/${seed} finishes`).toBe(true);
        expect(h.director.stuckResets, `${id}/${seed} resets`).toBe(0);
        expect(tumbled, `${id}/${seed} tumbled on the ledge`).toBe(false);
        // Every time it got onto the ledge it came back down onto the main line.
        expect(rejoins, `${id}/${seed} rejoins`).toBeGreaterThanOrEqual(entries - (onLedge ? 1 : 0));
        // No crash into the ledge wall: it never nearly stops up there.
        if (entries > 0) expect(minLedgeSpeed, `${id}/${seed} slowest on the ledge`).toBeGreaterThan(22);
        expect(h.maxWallRun[0]!, `${id}/${seed} longest wall ride`).toBeLessThan(4);
      }
      rows.push(`${id}: ${cLanded}/${cAttempts}`);
      expect(cLanded, `${id} lands on the ledge at least once`).toBeGreaterThanOrEqual(1);
      expect(cLanded / Math.max(cAttempts, 1), `${id} success rate`).toBeGreaterThanOrEqual(0.7);
      attempts += cAttempts;
      landed += cLanded;
    }
    log(`[AI hunter] landed/attempts ${rows.join('  ')}  total ${landed}/${attempts}  (${approaches} approaches)`);
    // It must really try: not pass by never vaulting.
    expect(attempts).toBeGreaterThanOrEqual(12);
    expect(attempts).toBeGreaterThanOrEqual(0.5 * approaches);
    expect(landed / attempts).toBeGreaterThanOrEqual(0.7);
  }, 300_000);

  it('does not attempt a vault without enough fuel', () => {
    const h = createHarness({ boats: ['valkyrie'], archetypes: ['shortcutHunter'], laps: 2, seed: 2, fuel: 0 });
    const b = h.rig.boats[0]!;
    let ticks = 0;
    let usedLedge = false;
    while (!h.allFinished() && ticks < 120 * 140) {
      b.fuel = Math.min(b.fuel, 0.1); // pickups on the way must not fund it
      h.step();
      ticks++;
      if (b.sample.branch === 1) usedLedge = true;
    }
    expect(usedLedge).toBe(false);
    expect(h.director.stats.vaultsStarted).toBe(0);
  }, 60_000);
});

// ───────────────────────────── 4. rubber band ─────────────────────────────

function twoBoats(laps = 3): Harness {
  // boat 0 = the player (not driven by the AI), boat 1 = the AI under test. The AI boat is frozen so that the tests
  // can teleport it around without its stuck-recovery stepping in: the director still maintains band and assist.
  const h = createHarness({ boats: ['valkyrie', 'barracuda'], archetypes: ['apexCarver'], laps, ai: [1], playerId: 0 });
  h.rig.boats[1]!.frozen = true;
  return h;
}

function runUpdates(h: Harness, seconds: number): void {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) {
    h.info.time += FIXED_DT;
    h.director.update(h.rig.inputs, FIXED_DT, h.info);
  }
}

describe('Rubber band', () => {
  it('has the specified shape: +catch cap, -slow cap, linear in between, bigger catch on the last lap', () => {
    expect(rubberBandTarget(250, 0, false)).toBeCloseTo(RB_CATCH, 6);
    expect(rubberBandTarget(0, 500, false)).toBeCloseTo(-RB_SLOW, 6);
    expect(rubberBandTarget(100, 0, false)).toBeCloseTo(4, 6); // K = 0.04 kt per metre
    expect(rubberBandTarget(-50, 0, false)).toBeCloseTo(-2, 6);
    expect(rubberBandTarget(1000, 0, true)).toBeCloseTo(RB_CATCH * RB_FINAL_LAP_CATCH, 6);
    expect(rubberBandTarget(1000, 0, true)).toBeGreaterThan(rubberBandTarget(1000, 0, false));
  });

  it('catches an AI that is behind up to the cap and slows one that leads, smoothed over ~1.5 s', () => {
    const h = twoBoats();
    const ai = h.rig.boats[1]!;
    ai.position.x += 600; // far from the player: never masked
    h.progress[0]!.distance = 1000;
    h.progress[1]!.distance = 700; // 300 m behind
    runUpdates(h, 0.5);
    expect(ai.rubberBandKt).toBeGreaterThan(0.5);
    expect(ai.rubberBandKt).toBeLessThan(RB_CATCH - 2); // still ramping
    runUpdates(h, 6);
    expect(ai.rubberBandKt).toBeCloseTo(RB_CATCH, 0);
    h.progress[1]!.distance = 1400; // now 400 m ahead
    runUpdates(h, 8);
    expect(ai.rubberBandKt).toBeCloseTo(-RB_SLOW, 0);
    h.progress[1]!.distance = 1010; // 10 m ahead: tiny
    runUpdates(h, 8);
    expect(Math.abs(ai.rubberBandKt)).toBeLessThan(0.6);
    // The player's own boat is never banded.
    expect(h.rig.boats[0]!.rubberBandKt).toBe(0);
  });

  it('gives a stronger catch-up on the final lap', () => {
    const h = twoBoats(3);
    const ai = h.rig.boats[1]!;
    ai.position.x += 600;
    h.progress[0]!.distance = 5000;
    h.progress[1]!.distance = 4000;
    h.progress[1]!.lap = 1;
    runUpdates(h, 8);
    const normal = ai.rubberBandKt;
    h.progress[1]!.lap = 3;
    runUpdates(h, 8);
    expect(ai.rubberBandKt).toBeGreaterThan(normal + 2);
  });

  it('is masked: a boat the player can see within 90 m gets no rubber band, and gets it back when unseen', () => {
    const h = twoBoats();
    const ai = h.rig.boats[1]!;
    // Place the AI 60 m from the player, 300 m behind in race terms.
    ai.position.copy(h.rig.boats[0]!.position);
    ai.position.x += 60;
    h.progress[0]!.distance = 1000;
    h.progress[1]!.distance = 700;
    // No probe: boats count as visible within 90 m.
    runUpdates(h, 5);
    expect(Math.abs(ai.rubberBandKt), 'no probe, within 90 m').toBeLessThan(0.3);
    // A probe that says "visible".
    h.director.setVisibilityProbe(() => true);
    ai.position.x += 600;
    runUpdates(h, 5);
    expect(ai.rubberBandKt, 'far away: banded').toBeGreaterThan(RB_CATCH - 1);
    ai.position.x -= 600; // back within 90 m and visible
    runUpdates(h, 5);
    expect(Math.abs(ai.rubberBandKt), 'visible within 90 m').toBeLessThan(0.3);
    // The probe says not visible: the band returns.
    h.director.setVisibilityProbe(() => false);
    runUpdates(h, 6);
    expect(ai.rubberBandKt, 'within 90 m but off screen').toBeGreaterThan(RB_CATCH - 2.5);
  });

  it('sees rivals within 55 degrees of the player heading, in plan view, and none behind', () => {
    const rig = createRig({ boats: ['valkyrie', 'barracuda'] });
    const player = rig.boats[0]!;
    const rival = rig.boats[1]!;
    const cases: readonly [number, boolean][] = [
      [0, true], [54, true], [-54, true], [56, false], [-56, false], [90, false], [180, false],
    ];
    for (const yaw of [0, 0.7, 2.9, -2.2]) {
      player.yaw = yaw;
      for (const [deg, seen] of cases) {
        const a = yaw + deg * (Math.PI / 180);
        rival.position.set(
          player.position.x - Math.sin(a) * 60, player.position.y + 25, player.position.z - Math.cos(a) * 60,
        );
        expect(inSightCone(player, rival), `yaw ${yaw} bearing ${deg}`).toBe(seen);
      }
    }
    rival.position.copy(player.position);
    expect(inSightCone(player, rival)).toBe(true);
  });

  it('applies to an attract-mode AI that drives the player\'s own boat (distance term is zero)', () => {
    const rig = createRig({ boats: ['valkyrie', 'barracuda'] });
    const director = createAIDirector({ sim: rig.sim, layout: rig.layout, spline: rig.spline });
    director.addRacer(rig.boats[0]!, 'apexCarver', 1);
    director.addRacer(rig.boats[1]!, 'bruiser', 2);
    const progress: RacerProgress[] = [0, 1].map((i) => ({
      boat: i, lap: 1, distance: i === 0 ? 500 : 800, lapTime: 0, lapTimes: [], bestLap: 0, totalTime: 0,
      position: i + 1, finished: false, finishTime: 0, nextCheckpoint: 0,
    }));
    rig.boats[1]!.position.x += 500;
    rig.boats[1]!.frozen = true;
    const info: AIRaceInfo = { progress, playerId: 0, racing: true, lapCount: 3, time: 0 };
    for (let i = 0; i < 600; i++) {
      info.time += FIXED_DT;
      director.update(rig.inputs, FIXED_DT, info);
    }
    expect(rig.boats[0]!.rubberBandKt).toBe(0);
    expect(rig.boats[1]!.rubberBandKt).toBeLessThan(-RB_SLOW + 0.5); // 300 m ahead of the camera boat
  });
});

describe('Course pace', () => {
  it('Ironvale trims every rival, masked or not, and keeps only part of the catch-up; the player is untouched', () => {
    const pace = COURSE_PACE.ironvale!;
    expect(pace.trimKt).toBeLessThan(0);
    expect(pace.catchShare).toBeGreaterThan(0);
    expect(pace.catchShare).toBeLessThan(1);
    expect(COURSE_PACE.solaris, 'Solaris keeps the plain band').toBeUndefined();
    const rig = createRig({ boats: ['valkyrie', 'barracuda'] });
    const player = rig.boats[0]!;
    const rival = rig.boats[1]!;
    const bands = new RubberBandDirector(pace);
    const run = (metresAway: number, distPlayer: number, distAi: number): number => {
      rival.position.copy(player.position);
      rival.position.x += metresAway;
      for (let i = 0; i < 120 * 10; i++) {
        bands.beginTick();
        bands.update(rival, player, distPlayer, distAi, false, FIXED_DT);
      }
      return rival.rubberBandKt;
    };
    expect(run(600, 1000, 600), 'far behind').toBeCloseTo(RB_CATCH * pace.catchShare + pace.trimKt, 1);
    expect(run(600, 600, 1000), 'far ahead').toBeCloseTo(-RB_SLOW + pace.trimKt, 1);
    expect(run(30, 1000, 600), 'in sight and close: no band, still the course pace').toBeCloseTo(pace.trimKt, 1);
    bands.update(player, player, 1000, 1000, false, FIXED_DT);
    expect(player.rubberBandKt).toBe(0);
  });
});

describe('Aegis courtesy', () => {
  /** One AI tick on a straight: the rival runs left of its line, a boat sits just astern to its right. */
  function steerBeside(armed: boolean, person: boolean): number {
    const rig = createRig({ boats: ['valkyrie', 'barracuda'], waves: FLAT_WAVES });
    const director = createAIDirector({ sim: rig.sim, layout: rig.layout, spline: rig.spline });
    director.addRacer(rig.boats[1]!, 'apexCarver', 9);
    const [other, ai] = rig.boats as [BoatState, BoatState];
    const q = createTrackSample();
    const s = 60;
    const lineU = director.racerOf(1)!.lines[0]!.u[Math.round(s / (rig.spline.mainLength / director.racerOf(1)!.lines[0]!.u.length))]!;
    const place = (b: BoatState, along: number, u: number): void => {
      rig.spline.sampleAt(0, s + along, u, q);
      b.position.set(q.cx + q.rx * u, b.position.y, q.cz + q.rz * u);
      b.yaw = Math.atan2(-q.tx, -q.tz);
      b.velocity.set(q.tx * 45, 0, q.tz * 45);
      b.speed = 45;
      b.cursor.branch = 0;
      b.cursor.s = b.cursor.mainS = s + along;
      b.finished = false;
      b.frozen = false;
      rig.spline.project(b.position.x, b.position.y, b.position.z, b.cursor, b.sample);
    };
    place(ai, 0, lineU - 9);
    place(other, -2, lineU - 3);
    ai.overdrive = armed;
    ai.airTime = 0;
    const progress: RacerProgress[] = [0, 1].map((i) => ({
      boat: i, lap: 1, distance: s, lapTime: 0, lapTimes: [], bestLap: 0, totalTime: 0, position: i + 1,
      finished: false, finishTime: 0, nextCheckpoint: 0,
    }));
    // person = false: nobody in this field is that boat (the one human is the AI's own id).
    director.update(rig.inputs, FIXED_DT, {
      progress, playerId: 0, racing: true, lapCount: 3, time: 20, humans: person ? [0] : [1],
    });
    return rig.inputs[1]!.steer;
  }

  it('an armoured rival does not steer across into a person beside it; otherwise it takes its line', () => {
    const toLine = steerBeside(false, true);
    expect(toLine, 'unarmed: back toward the line, to the right').toBeGreaterThan(0.2);
    expect(steerBeside(true, false), 'armed beside another AI').toBeGreaterThan(0.2);
    expect(steerBeside(true, true), 'armed beside a person').toBeLessThan(0.1);
  });

  it('does not light Overdrive with a person right beside it', () => {
    const lights = (beside: boolean): number => {
      const h = createHarness({ boats: ['valkyrie', 'barracuda'], archetypes: ['apexCarver'], laps: 2, ai: [1] });
      const [person, ai] = h.rig.boats as [BoatState, BoatState];
      person.frozen = true;
      let ignitions = 0;
      for (let i = 0; i < 120 * 12; i++) {
        ai.fuel = 8;
        const side = beside ? 7 : 600;
        const fx = -Math.sin(ai.yaw);
        const fz = -Math.cos(ai.yaw);
        person.position.set(ai.position.x + fx * 8 - fz * side, ai.position.y, ai.position.z + fz * 8 + fx * side);
        const was = h.rig.inputs[1]!.boost;
        h.step();
        if (h.rig.inputs[1]!.boost && !was) ignitions++;
      }
      return ignitions;
    };
    expect(lights(false)).toBeGreaterThanOrEqual(1);
    expect(lights(true)).toBe(0);
  }, 60_000);
});

// ───────────────────────────── 5. stability assist ─────────────────────────────

describe('Stability assist', () => {
  it('switches on beyond 240 m (3D), off below 200 m, and holds in between', () => {
    const h = twoBoats();
    const ai = h.rig.boats[1]!;
    const player = h.rig.boats[0]!;
    const place = (d: number, y = 0): void => {
      ai.position.copy(player.position);
      ai.position.x += d;
      ai.position.y += y;
    };
    place(100);
    runUpdates(h, 1);
    expect(ai.stabilityAssist).toBe(0);
    place(230);
    runUpdates(h, 1);
    expect(ai.stabilityAssist, 'inside the hysteresis band, was near').toBe(0);
    place(260);
    runUpdates(h, 1);
    expect(ai.stabilityAssist).toBeGreaterThan(0.95);
    place(220);
    runUpdates(h, 1);
    expect(ai.stabilityAssist, 'inside the band, was far').toBeGreaterThan(0.95);
    place(190);
    runUpdates(h, 2);
    expect(ai.stabilityAssist).toBe(0);
    // 3D distance counts: 150 m sideways plus 200 m up is 250 m.
    place(150, 200);
    runUpdates(h, 1);
    expect(ai.stabilityAssist).toBeGreaterThan(0.95);
    expect(h.rig.boats[0]!.stabilityAssist).toBe(0);
  });
});

// ───────────────────────────── contract details ─────────────────────────────

describe('Director contract', () => {
  it('outputs idle inputs while not racing and the full set of controls while racing', () => {
    const h = createHarness({ boats: ['valkyrie', 'corsair'], laps: 2 });
    h.info.racing = false;
    for (let i = 0; i < 120; i++) h.step();
    for (const inp of h.rig.inputs) {
      expect(inp.throttle).toBe(0);
      expect(inp.brake).toBe(0);
      expect(inp.boost).toBe(false);
      expect(inp.jump).toBe(false);
    }
    h.info.racing = true;
    for (let i = 0; i < 240; i++) h.step();
    for (const inp of h.rig.inputs) {
      expect(inp.throttle).toBeGreaterThan(0.5);
      expect(Math.abs(inp.steer)).toBeLessThanOrEqual(1);
      expect(Math.abs(inp.pitch)).toBeLessThanOrEqual(1);
    }
    for (const b of h.rig.boats) expect(b.speed).toBeGreaterThan(10);
  });

  it('resets a boat that is pinned (under 3 m/s for 2.5 s), counts it, and the boat drives on afterwards', () => {
    const h = createHarness({ boats: ['sunrunner'], laps: 2 });
    const b = h.rig.boats[0]!;
    for (let i = 0; i < 240; i++) h.step();
    expect(h.director.stuckResets).toBe(0);
    // Hold the boat dead in the water, as a wall pin or a wreck would.
    for (let i = 0; i < 120 * 3.2; i++) {
      b.velocity.set(0, 0, 0);
      b.speed = 0;
      h.step();
    }
    expect(h.director.stuckResets).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 120 * 6; i++) h.step();
    expect(Math.abs(b.sample.u)).toBeLessThan(b.sample.halfWidth);
    expect(b.speed).toBeGreaterThan(20);
  });

  it('keeps its hands off the controls of boats that are not registered', () => {
    const h = createHarness({ boats: ['valkyrie', 'corsair'], laps: 2, ai: [1] });
    h.rig.inputs[0]!.throttle = 0.37;
    h.rig.inputs[0]!.steer = -0.2;
    for (let i = 0; i < 60; i++) {
      h.info.time += FIXED_DT;
      h.director.update(h.rig.inputs, FIXED_DT, h.info);
    }
    expect(h.rig.inputs[0]!.throttle).toBe(0.37);
    expect(h.rig.inputs[0]!.steer).toBe(-0.2);
  });
});

// ───────────────────────────── 6. determinism ─────────────────────────────

function trajectoryHash(seed: number): number {
  const ids: BoatId[] = ['valkyrie', 'barracuda', 'spectre', 'kraken', 'sunrunner', 'corsair'];
  const h = createHarness({ boats: ids, laps: 3, seed });
  let hash = 2166136261;
  const mix = (x: number): void => {
    // Hash the float's bits exactly.
    const f = new Float64Array([x]);
    const u = new Uint32Array(f.buffer);
    hash = Math.imul(hash ^ u[0]!, 16777619);
    hash = Math.imul(hash ^ u[1]!, 16777619);
  };
  for (let i = 0; i < 120 * 22; i++) {
    h.step();
    if (i % 30 === 0) {
      for (const b of h.rig.boats) {
        mix(b.position.x);
        mix(b.position.z);
        mix(b.velocity.x);
        mix(b.fuel);
      }
    }
  }
  return hash >>> 0;
}

describe('Determinism', () => {
  it('the same seeds give the same trajectories, and a different seed does not', () => {
    const a = trajectoryHash(7);
    const b = trajectoryHash(7);
    const c = trajectoryHash(8);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  }, 120_000);
});

// ───────────────────────────── 7. cost ─────────────────────────────

describe('AI cost', () => {
  it('11 AI boats cost well under 0.4 ms per tick and allocate (almost) nothing', async () => {
    const ids: BoatId[] = [...PACK];
    const h = createHarness({ boats: ids, laps: 3, seed: 4, playerId: 0, ai: ids.map((_, i) => i).filter((i) => i > 0) });
    for (let i = 0; i < 120 * 14; i++) h.step(); // get the pack moving and spread out
    const now = (): number => (globalThis as unknown as { performance: { now(): number } }).performance.now();
    // Warm up, then take the best of several batches (a loaded CI machine must not fail a cost bound).
    const batch = 1500;
    for (let i = 0; i < 400; i++) {
      h.info.time += FIXED_DT;
      h.director.update(h.rig.inputs, FIXED_DT, h.info);
    }
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = now();
      for (let i = 0; i < batch; i++) {
        h.info.time += FIXED_DT;
        h.director.update(h.rig.inputs, FIXED_DT, h.info);
      }
      best = Math.min(best, (now() - t0) / batch);
    }
    log(`[AI cost] update() for 11 boats: ${(best * 1000).toFixed(1)} us per tick`);
    expect(best).toBeLessThan(0.4);

    // Allocation per tick.
    const gc = await obtainGc();
    if (gc) {
      for (let i = 0; i < 200; i++) {
        h.info.time += FIXED_DT;
        h.director.update(h.rig.inputs, FIXED_DT, h.info);
      }
      gc();
      const before = heapUsed();
      const n = 3000;
      for (let i = 0; i < n; i++) {
        h.info.time += FIXED_DT;
        h.director.update(h.rig.inputs, FIXED_DT, h.info);
      }
      gc();
      const per = (heapUsed() - before) / n;
      log(`[AI alloc] ${per.toFixed(1)} bytes per tick for 11 boats`);
      expect(per).toBeLessThan(160);
    }
  }, 120_000);
});
