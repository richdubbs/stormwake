import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import type { IRaceSession } from '../src/core/contracts';
import { FIXED_DT, createBoatInput, type BoatInput, type EventMode, type RaceConfig } from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { heapUsed, obtainGc } from '../src/physics/testing';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TEST_WAVES, createTestLayout } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';

type Probe = (session: IRaceSession, tick: number) => void;

interface Run {
  session: IRaceSession;
  bus: EventBus;
  events: string[];
  ticks: number;
  ms: number;
}

/**
 * Runs a session to the end with the player driven by a second, real AI director (so the whole path is exercised:
 * session rules + world + hull + AI for the rivals). `max` is the tick cap in simulated seconds.
 */
function runSession(config: RaceConfig, maxSeconds: number, probe?: Probe): Run {
  const layout = createTestLayout();
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TEST_WAVES);
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => {
    if (e.type !== 'slam' && e.type !== 'splash' && e.type !== 'collide:wall' && e.type !== 'collide:boat') {
      events.push(`${e.type}:${e.boat}:${e.value.toFixed(2)}`);
    }
  });
  const session = createRaceSession(config, { layout, spline, water, bus });
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  if (!config.attract) driver.addRacer(session.player, 'apexCarver', config.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: config.laps, time: 0 };
  let tick = 0;
  const t0 = performance.now();
  const cap = Math.round(maxSeconds / FIXED_DT);
  while (tick < cap && session.phase !== 'finished' && session.phase !== 'failed') {
    info.racing = session.phase === 'racing';
    info.time = session.sim.time;
    if (!config.attract) driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    probe?.(session, tick);
    tick++;
  }
  const ms = performance.now() - t0;
  driver.dispose();
  return { session, bus, events, ticks: tick, ms };
}

function finite(session: IRaceSession): boolean {
  for (const b of session.sim.boats) {
    const v = b.position.x + b.position.y + b.position.z + b.velocity.x + b.velocity.y + b.velocity.z +
      b.quaternion.x + b.quaternion.y + b.quaternion.z + b.quaternion.w;
    if (!Number.isFinite(v)) return false;
  }
  return true;
}

describe('integration: every mode end to end on the test track', () => {
  it('arcade: 12 boats, 3 laps, the driven player finishes; no NaN, nobody stuck, results are consistent', { timeout: 120000 }, () => {
    const cfg = defaultRaceConfig('solaris', 'arcade', 'barracuda', 0);
    cfg.seed = 7;
    let bad = false;
    let backwards = false;
    const last = new Float64Array(12).fill(-1e9); // grid boats start behind the line (negative distance)
    const r = runSession(cfg, 400, (s, tick) => {
      if (tick % 60 === 0 && !finite(s)) bad = true;
      if (tick % 60 === 0) {
        for (let i = 0; i < 12; i++) {
          if (s.progress[i]!.distance < last[i]! - 1) backwards = true;
          last[i] = s.progress[i]!.distance;
        }
      }
    });
    expect(bad).toBe(false);
    expect(backwards).toBe(false);
    expect(r.session.phase).toBe('finished');
    // provisional standings at the moment the player crosses the line: gaps agree with positions
    const early = r.session.results()!;
    for (let i = 1; i < early.standings.length; i++) expect(early.standings[i]!.gap).toBeGreaterThanOrEqual(early.standings[i - 1]!.gap);
    const unfinishedAtLine = early.standings.some((x) => x.totalTime === 0);
    expect((r.session as RaceSession).resultsFinal).toBe(!unfinishedAtLine);
    // let the rivals finish too
    const inp = createBoatInput();
    for (let i = 0; i < 120 * 30; i++) r.session.fixedStep(inp, FIXED_DT);
    expect((r.session as RaceSession).resultsFinal).toBe(true);
    const res = r.session.results()!;
    expect(res).not.toBeNull();
    expect(res.failed).toBe(false);
    expect(res.standings.length).toBe(12);
    expect(res.position).toBeGreaterThanOrEqual(1);
    expect(res.position).toBeLessThanOrEqual(12);
    const finished = res.standings.filter((s) => s.totalTime > 0).length;
    expect(finished).toBeGreaterThanOrEqual(10);
    expect(res.totalTime).toBeGreaterThan(60);
    expect(res.totalTime).toBeLessThan(250);
    expect(res.bestLap).toBeGreaterThan(20);
    const stuck = (r.session as unknown as { director?: { stuckResets: number } }).director?.stuckResets ?? 0;
    expect(stuck).toBeLessThanOrEqual(2);
    expect(r.events.filter((e) => e.startsWith('lap:0')).length).toBe(2); // laps 2 and 3 begin
    expect(r.events.some((e) => e.startsWith('finish:0'))).toBe(true);
    expect(r.events.filter((e) => e.startsWith('countdown')).length).toBe(4);
  });

  for (const mode of ['slalom', 'gauntlet'] as EventMode[]) {
    it(`${mode}: runs to the end with a medal decision and no NaN`, { timeout: 120000 }, () => {
      const cfg = defaultRaceConfig('ironvale', mode, 'valkyrie', 1);
      cfg.seed = 11;
      let bad = false;
      const r = runSession(cfg, 300, (s, tick) => {
        if (tick % 60 === 0 && !finite(s)) bad = true;
      });
      expect(bad).toBe(false);
      expect(['finished', 'failed']).toContain(r.session.phase);
      const res = r.session.results()!;
      expect(res).not.toBeNull();
      expect(res.standings.length).toBe(1);
      expect(res.totalTime).toBeGreaterThan(20);
      if (mode === 'slalom') {
        expect(res.ringsTotal).toBeGreaterThan(20);
        expect(res.ringsPassed).toBeLessThanOrEqual(res.ringsTotal);
        expect(res.totalTime).toBeGreaterThanOrEqual(res.penaltyTime);
      }
    });
  }

  it('attract mode: all twelve boats are AI, the race keeps running, no rule events', { timeout: 60000 }, () => {
    const cfg = defaultRaceConfig('solaris', 'arcade', 'spectre', 2);
    cfg.attract = true;
    cfg.seed = 3;
    const r = runSession(cfg, 40);
    expect(r.session.phase).toBe('racing');
    expect(r.session.sim.boats[0]!.speed).toBeGreaterThan(30);
    expect(r.events.some((e) => e.startsWith('countdown'))).toBe(false);
    expect(finite(r.session)).toBe(true);
  });

  it('arcade checkpoint clock can expire (fail) when the player does not drive', { timeout: 60000 }, () => {
    const cfg = defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0);
    cfg.seed = 5;
    const layout = createTestLayout();
    const spline = new TrackSpline(layout.branches);
    const bus = new EventBus();
    const session = createRaceSession(cfg, { layout, spline, water: new WaterField(spline, TEST_WAVES), bus });
    const seen: string[] = [];
    bus.onAny((e) => {
      if (e.type === 'timeout' || e.type === 'race:over') seen.push(e.type);
    });
    session.begin();
    const idle = createBoatInput();
    for (let i = 0; i < 120 * (layout.initialCountdown + 12) && session.phase !== 'failed'; i++) session.fixedStep(idle, FIXED_DT);
    expect(session.phase).toBe('failed');
    expect(seen).toEqual(['timeout', 'race:over']);
    expect(session.results()!.failed).toBe(true);
    session.dispose();
  });
});

describe('integration: determinism, cost and allocation of the whole step', () => {
  it('same seed gives identical results and event streams; a different seed differs', { timeout: 200000 }, () => {
    const mk = (seed: number) => {
      const cfg = defaultRaceConfig('solaris', 'arcade', 'trident', 0);
      cfg.seed = seed;
      const r = runSession(cfg, 40);
      const b = r.session.sim.boats;
      let h = 0;
      for (const x of b) h = (h * 31 + x.position.x * 17 + x.position.z * 13 + x.velocity.x + x.fuel) % 1e9;
      return `${h.toFixed(5)}|${r.events.join(',')}`;
    };
    expect(mk(21)).toBe(mk(21));
    expect(mk(21)).not.toBe(mk(22));
  });

  it('a full 12-boat step (rules + AI + world + hull) stays under 1.2 ms per 120 Hz tick', { timeout: 120000 }, () => {
    const cfg = defaultRaceConfig('solaris', 'arcade', 'barracuda', 0);
    cfg.attract = true; // all twelve boats AI: the heaviest case
    cfg.seed = 9;
    const layout = createTestLayout();
    const spline = new TrackSpline(layout.branches);
    const session = createRaceSession(cfg, { layout, spline, water: new WaterField(spline, TEST_WAVES), bus: new EventBus() });
    session.begin();
    const inp = createBoatInput();
    for (let i = 0; i < 120 * 12; i++) session.fixedStep(inp, FIXED_DT); // through the countdown and into the pack
    const N = 2400;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) session.fixedStep(inp, FIXED_DT);
    const ms = (performance.now() - t0) / N;
    (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr.write(
      `\n[bench] full 12-boat step: ${ms.toFixed(3)} ms/tick\n`,
    );
    expect(ms).toBeLessThan(1.2);
    session.dispose();
  });

  it('whole-step allocation stays small (no per-tick objects, arrays or closures)', { timeout: 120000 }, async () => {
    const gc = await obtainGc();
    const cfg = defaultRaceConfig('solaris', 'arcade', 'barracuda', 0);
    cfg.attract = true;
    cfg.seed = 9;
    const layout = createTestLayout();
    const spline = new TrackSpline(layout.branches);
    const session = createRaceSession(cfg, { layout, spline, water: new WaterField(spline, TEST_WAVES), bus: new EventBus() });
    session.begin();
    const inp = createBoatInput();
    for (let i = 0; i < 120 * 14; i++) session.fixedStep(inp, FIXED_DT);
    if (!gc) return;
    const samples: number[] = [];
    for (let rep = 0; rep < 4; rep++) {
      gc();
      const before = heapUsed();
      for (let i = 0; i < 3000; i++) session.fixedStep(inp, FIXED_DT);
      gc();
      samples.push((heapUsed() - before) / 3000);
    }
    (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr.write(
      `\n[alloc] full step bytes/tick: ${samples.map((s) => s.toFixed(1)).join(', ')}\n`,
    );
    expect(Math.min(...samples)).toBeLessThan(300);
    session.dispose();
  });
});
