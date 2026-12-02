/**
 * The tighter claim rules against the real thing: AI boats on every online course, each of which keeps losing its link for
 * 8 s. As the client does, it keeps driving, sends the claims it made while away in order when it is back, and only
 * then sends states again. Everything goes through the real RaceRun, and every claim must get through.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, type PlayableTrackId } from '../src/core/types';
import { TRACK_IDS } from '../src/net/protocol/constants';
import { activeCourseIds } from './support/courses';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import type { ClaimKind, RaceSetup, ServerMessage } from '../src/net/protocol/messages';
import { REC, boatToRecord, writeHeader, writeRecord } from '../src/net/protocol/wire';
import { RaceRun } from '../src/net/room/RaceRun';
import type { RaceAuthority } from '../src/net/room/authority';
import { CLAIM } from '../src/net/room/checks';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';

const facts = cachedTrackFacts();
const BOATS = 12;
/** The online courses that are active (playable, or named in STORMWAKE_READY), in wire order. */
const ONLINE_ACTIVE = TRACK_IDS.filter((id) => activeCourseIds().includes(id));
const SECONDS = 150;
const DROP_EVERY = 22 * 120;
const DROP_FOR = 8 * 120;

const idleAuthority: RaceAuthority = {
  step() {}, flush() {}, receiveState() {}, receiveClaim() {}, receiveSmash() {}, receiveBump() {}, receiveFinished() {},
  receiveRetire() {}, dispose() {},
  ledger: () => ({ tick: 0, destroyed: [], hazards: [], pickups: [], cats: [], rows: [], retired: [], deadline: 0 }),
  finalStandings: () => [],
};

function realRace(track: PlayableTrackId): { session: RaceSession; bus: EventBus } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  const config = {
    ...defaultRaceConfig(track, 'arcade', 'valkyrie', 0), attract: true, checkpointTimer: false, laps: 3, seed: 7,
  };
  return { session: createRaceSession(config, { layout, spline, water, bus }) as RaceSession, bus };
}

describe('honest claims replayed after dropped links are all accepted', () => {
  for (const track of ONLINE_ACTIVE) {
    it(`${track}: 12 boats, each offline for 8 s of every 22 s`, () => {
      const { session, bus } = realRace(track);
      const course = facts(track);
      const grid: RaceSetup['grid'] = session.sim.boats.map((boat, slot) => {
        let gridSlot = -1;
        for (let g = 0; g < BOATS; g++) {
          const at = course.gridStart(g);
          if (Math.hypot(boat.position.x - at.x, boat.position.z - at.z) < 0.01) gridSlot = g;
        }
        return { slot, pid: slot + 1, rival: -1, pilot: `P${slot}`, boat: 'valkyrie', livery: 0, gold: false, gridSlot };
      });

      let now = 0;
      let t0 = 0;
      const accepted = new Set<string>();
      const retired: string[] = [];
      const run = new RaceRun({
        setup: { raceId: 1, track, laps: 3, seed: 7, grid },
        facts: course,
        createAuthority: () => idleAuthority,
        clock: () => now,
        channel: {
          announce: (m: ServerMessage) => {
            if (m.t === 'claim') accepted.add(`${m.slot} ${m.kind} ${m.index} ${m.tick}`);
            if (m.t === 'go') t0 = m.t0;
            if (m.t === 'retire') retired.push(`${m.slot} ${m.why}`);
          },
          tell: () => {}, relay: () => {}, stageChanged: () => {}, abort: (why) => { throw new Error(why); }, log: () => {},
        },
      });
      for (let slot = 0; slot < BOATS; slot++) run.loaded(slot);
      expect(run.stage).toBe('racing');

      const teleports = new Array<number>(BOATS).fill(0);
      const made: { boat: number; kind: ClaimKind; index: number; tick: number }[] = [];
      const queued = session.sim.boats.map(() => [] as typeof made);
      const lastClaim = new Map<string, number>();
      const expected: string[] = [];
      let replayed = 0;
      let tick = 0;
      bus.on('reset', (e) => { teleports[e.boat]!++; });
      for (const [event, kind] of [['pickup', 'pickup'], ['break', 'break'], ['explode', 'hazard']] as const) {
        bus.on(event, (e) => made.push({ boat: e.boat, kind, index: e.other, tick }));
      }

      const wire = new DataView(new ArrayBuffer(64));
      const record = new Float64Array(REC.LEN);
      const inputs = createBoatInput();
      const offline = (boat: number, t: number): boolean => t > 600 && (t + boat * 190) % DROP_EVERY < DROP_FOR;
      session.begin();
      for (tick = 1; tick <= SECONDS * 120; tick++) {
        now = t0 + (tick * 1000) / 120 + 0.01;
        made.length = 0;
        session.fixedStep(inputs, FIXED_DT);
        for (const claim of made) {
          if (tick < 480 || !course.item(claim.kind, claim.index)) continue;
          const key = `${claim.boat} ${claim.kind} ${claim.index}`;
          // The same item again within 5 s is refused by design, wherever it comes from.
          if (tick - (lastClaim.get(key) ?? -1e9) < CLAIM.repeatTicks) continue;
          lastClaim.set(key, tick);
          expected.push(`${key} ${tick}`);
          if (offline(claim.boat, tick)) {
            queued[claim.boat]!.push({ ...claim });
            replayed++;
          } else {
            run.claim(claim.boat, claim.kind, claim.index, tick, now);
          }
        }
        for (let i = 0; i < BOATS; i++) {
          if (offline(i, tick)) continue;
          for (const c of queued[i]!.splice(0)) run.claim(i, c.kind, c.index, c.tick, now);
          if (tick % 2 !== 0) continue;
          const progress = session.progress[i]!;
          boatToRecord(session.sim.boats[i]!, i, teleports[i]!, tick, progress.distance, progress.lap, false, record);
          writeHeader(wire, 1, 1, 1);
          writeRecord(wire, 0, record);
          expect(run.state(i, new DataView(wire.buffer, 0, 64), now)).toBe(true);
        }
        if (tick % 120 === 0) run.tick(now);
      }
      // Claims made during a drop that was still going on at the end were never sent.
      const unsent = new Set(queued.flat().map((c) => `${c.boat} ${c.kind} ${c.index} ${c.tick}`));
      const missing = expected.filter((k) => !accepted.has(k) && !unsent.has(k));
      session.dispose();
      run.dispose();
      console.log(`[${track}] ${expected.length} claims, ${replayed} of them replayed after a drop, ${missing.length} refused`);
      expect(retired).toEqual([]);
      expect(missing).toEqual([]);
      // enough claims fell inside a drop to prove the replay (the ride's rivals take no hidden route, so it has fewer pickups to
      // claim than the first count of 24 that included route pods: 20 to 24 across builds)
      expect(replayed).toBeGreaterThan(10);
    }, 300_000);
  }
});
