/**
 * The server's limits against the real thing: AI races on every online course through the real simulation. Every boat's
 * states go through the wire encoding and into the checks, and so does every claim, hit and lap-2 finish. None of it
 * may be refused. This also holds the room's copy of the grid placement to the simulation's.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, type PlayableTrackId } from '../src/core/types';
import { TRACK_IDS } from '../src/net/protocol/constants';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { REC, boatToRecord, readRecord, writeHeader, writeRecord } from '../src/net/protocol/wire';
import { ClaimGap, MOVE, SlotTracker, TOP_SPEED, judgeClaim, judgeContact, judgeFinish, raceSeconds } from '../src/net/room/checks';
import { leak } from '../src/net/room/limits';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { getTrackLayout } from '../src/tracks/layouts';
import { WaterField } from '../src/water/AnalyticalWaves';
import type { ClaimKind } from '../src/net/protocol/messages';

const facts = cachedTrackFacts();
const BOATS = 12;

function realRace(track: PlayableTrackId, seed: number): { session: RaceSession; bus: EventBus } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  // Attract mode: the AI drives boat 0 as well, and laps never end.
  const config = { ...defaultRaceConfig(track, 'arcade', 'valkyrie', 0), attract: true, checkpointTimer: false, laps: 3, seed };
  return { session: createRaceSession(config, { layout, spline, water, bus }) as RaceSession, bus };
}

/** The grid position the simulation put each boat on. */
function gridPositions(track: PlayableTrackId, session: RaceSession): number[] {
  return session.sim.boats.map((boat) => {
    for (let g = 0; g < BOATS; g++) {
      const start = facts(track).gridStart(g);
      if (Math.hypot(boat.position.x - start.x, boat.position.z - start.z) < 0.01) return g;
    }
    throw new Error(`boat ${boat.id} is not on a grid position the room knows`);
  });
}

describe('the room’s course facts', () => {
  for (const track of TRACK_IDS) {
    it(`${track}: the grid matches the simulation, position for position`, () => {
      const { session } = realRace(track, 3);
      const positions = gridPositions(track, session);
      expect(new Set(positions).size).toBe(BOATS);
      session.sim.boats.forEach((boat, i) => {
        const start = facts(track).gridStart(positions[i]!);
        expect(session.progress[i]!.distance).toBeCloseTo(start.distance, 6);
        expect(Math.abs(boat.position.y - start.y)).toBeLessThan(MOVE.startHeight / 2);
      });
      session.dispose();
    });

    it(`${track}: claimable items match the layout, and only live hazards can be claimed`, () => {
      const layout = getTrackLayout(track);
      const f = facts(track);
      expect(f.mainLength).toBeGreaterThan(3000);
      expect(f.item('pickup', layout.pickups.length - 1)).not.toBeNull();
      expect(f.item('pickup', layout.pickups.length)).toBeNull();
      expect(f.item('break', layout.destructibles.length)).toBeNull();
      layout.hazards.forEach((h, i) => expect(f.item('hazard', i) !== null).toBe(h.always === true));
    });
  }
});

describe('honest play is never refused', () => {
  for (const track of TRACK_IDS) {
    it(`${track}: two and a bit laps of 12 boats, with resets, at 60 Hz and 30 Hz`, () => {
      const { session, bus } = realRace(track, 20261130);
      const course = facts(track);
      const positions = gridPositions(track, session);
      const rates = [2, 4].map((every) => ({
        every, trackers: positions.map((g) => new SlotTracker(course.gridStart(g))),
        waiting: [] as { from: number; to: number; point: { x: number; y: number; z: number; tick: number } }[],
      }));
      const teleports = new Array<number>(BOATS).fill(0);
      const claims: { boat: number; kind: ClaimKind; index: number }[] = [];
      const hits: { a: number; b: number; x: number; y: number; z: number; smash: boolean }[] = [];
      const resetAt = new Array<number>(BOATS).fill(-1000);
      let now = 0;
      bus.on('reset', (e) => {
        teleports[e.boat]!++;
        resetAt[e.boat] = now;
      });
      bus.on('pickup', (e) => claims.push({ boat: e.boat, kind: 'pickup', index: e.other }));
      bus.on('break', (e) => claims.push({ boat: e.boat, kind: 'break', index: e.other }));
      bus.on('explode', (e) => claims.push({ boat: e.boat, kind: 'hazard', index: e.other }));
      bus.on('collide:boat', (e) => hits.push({ a: e.boat, b: e.other, x: e.x, y: e.y, z: e.z, smash: false }));
      bus.on('aegis', (e) => hits.push({ a: e.boat, b: e.other, x: e.x, y: e.y, z: e.z, smash: true }));

      const wire = new DataView(new ArrayBuffer(64));
      const record = new Float64Array(REC.LEN);
      const refused: string[] = [];
      const seen = { pickup: 0, break: 0, hazard: 0, hits: 0, smashes: 0, finishes: 0, offMain: 0 };
      // How near honest play comes to each limit, from every tick's true values.
      const near = { path: 0, jump: 0, distance: 0, pace: 0 };
      const meters = positions.map((g) => {
        const start = course.gridStart(g);
        return { x: start.x, y: NaN, z: start.z, high: start.distance, teleport: 0, path: 0, distance: 0, pace: 0 };
      });
      const lapTimes = positions.map(() => [] as number[]);
      const previous = session.progress.map((p) => p.distance);
      const finished = new Set<number>();
      const inputs = createBoatInput();
      session.begin();

      for (let tick = 1; tick <= 120 * 330 && finished.size < BOATS; tick++) {
        now = tick;
        // On top of the AI's own resets, press reset on a different boat every 5 s, twice a quarter second apart.
        if (tick > 960 && (tick % 600 === 0 || tick % 600 === 30)) {
          session.sim.resetBoat(session.sim.boats[Math.floor(tick / 600) % BOATS]!);
        }
        claims.length = 0;
        hits.length = 0;
        session.fixedStep(inputs, FIXED_DT);

        // As on the wire, claims and hits made in a step arrive before that step's state does.
        for (const rate of rates) {
          for (const c of claims) {
            const item = course.item(c.kind, c.index);
            if (!item) continue;
            const verdict = judgeClaim(rate.trackers[c.boat]!.history, new ClaimGap(), item, tick);
            if (verdict !== 'accept') refused.push(`${rate.every}: claim ${c.kind} ${c.index} by ${c.boat} at ${tick}: ${verdict}`);
            if (rate.every === 2) seen[c.kind]++;
          }
          for (const h of hits) {
            // A boat that has just been reset is a ghost for 1 s (architecture, remote boats): it hits nobody.
            if (tick < 480 || tick - resetAt[h.a]! < 120 || tick - resetAt[h.b]! < 120) continue;
            const pairs = h.smash ? [[h.a, h.b]] : [[h.a, h.b], [h.b, h.a]];
            for (const [from, to] of pairs) {
              const point = { x: h.x, y: h.y, z: h.z, tick };
              const fault = judgeContact(rate.trackers[from!]!.history, rate.trackers[to!]!.history, point, tick, h.smash);
              if (fault === 'wait') rate.waiting.push({ from: from!, to: to!, point });
              else if (fault !== null) refused.push(`${rate.every}: ${h.smash ? 'smash' : 'bump'} ${from} on ${to} at ${tick}: ${fault}`);
            }
            if (rate.every === 2) seen[h.smash ? 'smashes' : 'hits']++;
          }
        }

        for (let i = 0; i < BOATS; i++) {
          const boat = session.sim.boats[i]!;
          const progress = session.progress[i]!;
          if (boat.sample.branch !== 0) seen.offMain++;

          const m = meters[i]!;
          const seconds = tick > 480 ? FIXED_DT : 0;
          const moved = Math.hypot(boat.position.x - m.x, Number.isNaN(m.y) ? 0 : boat.position.y - m.y, boat.position.z - m.z);
          const jumped = teleports[i] !== m.teleport;
          if (jumped) near.jump = Math.max(near.jump, moved);
          else if (tick > 480) m.path = leak(m.path, moved, TOP_SPEED, seconds);
          const advance = Math.max(0, progress.distance - m.high);
          m.distance = leak(m.distance, advance, MOVE.distanceRate, seconds);
          m.pace = leak(m.pace, advance, TOP_SPEED, seconds);
          near.path = Math.max(near.path, m.path);
          near.distance = Math.max(near.distance, m.distance);
          near.pace = Math.max(near.pace, m.pace);
          m.x = boat.position.x;
          m.y = boat.position.y;
          m.z = boat.position.z;
          m.high = Math.max(m.high, progress.distance);
          m.teleport = teleports[i]!;

          // Finishing, as RaceSession times it, after one and after two laps.
          const lapsDone = lapTimes[i]!.length;
          const line = (lapsDone + 1) * course.mainLength;
          if (lapsDone < 2 && progress.distance >= line) {
            const fraction = (line - previous[i]!) / Math.max(1e-9, progress.distance - previous[i]!);
            const time = raceSeconds(tick - 1) + fraction * FIXED_DT;
            lapTimes[i]!.push(time);
            if (lapsDone === 1) {
              const best = Math.min(lapTimes[i]![0]!, time - lapTimes[i]![0]!);
              for (const rate of rates) {
                const fault = judgeFinish(rate.trackers[i]!, {
                  time, best, raceNow: raceSeconds(tick) + 0.02, deadline: 0, laps: 2, lapLength: course.mainLength,
                });
                if (fault !== null) refused.push(`${rate.every}: finish by ${i} at ${time.toFixed(2)} s: ${fault}`);
              }
              finished.add(i);
              seen.finishes++;
            }
          }
          previous[i] = progress.distance;

          for (const rate of rates) {
            if (tick % rate.every !== 0) continue;
            boatToRecord(boat, i, teleports[i]!, tick, progress.distance, progress.lap, false, record);
            writeHeader(wire, 1, 1, 1);
            writeRecord(wire, 0, record);
            if (!readRecord(wire, 0, record)) throw new Error('unreadable record');
            const fault = rate.trackers[i]!.accept(record, tick, course.branchCount);
            if (fault !== null) {
              refused.push(`${rate.every}: state of ${i} at ${tick}: ${fault} (flags ${record[REC.FLAGS]!})`);
            }
          }
        }

        // Smashes held for the attacker's next state are judged again once it is in.
        for (const rate of rates) {
          rate.waiting = rate.waiting.filter((w) => {
            if (rate.trackers[w.from]!.history.latest().tick < w.point.tick) return true;
            const fault = judgeContact(rate.trackers[w.from]!.history, rate.trackers[w.to]!.history, w.point, tick, true);
            if (fault !== null) refused.push(`${rate.every}: waiting smash ${w.from} on ${w.to} at ${w.point.tick}: ${fault}`);
            return false;
          });
        }
      }
      session.dispose();

      const resets = teleports.reduce((a, b) => a + b, 0);
      console.log(
        `[${track}] furthest honest values: path ${near.path.toFixed(1)}/${MOVE.pathSlack} m, `
        + `reset jump ${near.jump.toFixed(1)}/${MOVE.jumpSlack} m, distance ${near.distance.toFixed(1)}/${MOVE.distanceSlack} m, `
        + `pace ${near.pace.toFixed(1)}/${MOVE.sustainedSlack} m; resets ${resets}, claims ${seen.pickup}+${seen.break}+${seen.hazard}, `
        + `hits ${seen.hits}, smashes ${seen.smashes}, finishes ${seen.finishes}`,
      );
      expect(refused.slice(0, 25)).toEqual([]);
      // The run must have exercised what it vouches for.
      expect(seen.finishes).toBeGreaterThanOrEqual(10);
      expect(resets).toBeGreaterThan(10);
      expect(seen.pickup).toBeGreaterThan(20);
      expect(seen.hits).toBeGreaterThan(10);
      expect(seen.offMain).toBeGreaterThan(100);
    }, 300_000);
  }
});
