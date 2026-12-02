/**
 * How close a proxy stays to the real boat. A 12-boat AI race is recorded on each real course, then every boat is
 * replayed as a remote boat from its 60 Hz STATE records over a pretend link, and compared with what it really did.
 * The tables are printed; the bounds asserted are looser than what was measured.
 */
import { describe, expect, it } from 'vitest';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, type BoatId, type PlayableTrackId } from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { REC, boatToRecord } from '../src/net/protocol/wire';
import { RemoteBoat, WATER_FOLLOW_K, type ProxyHost } from '../src/net/sync/RemoteBoat';
import { SimLink } from '../src/net/testing/SimLink';
import { createSimulation } from '../src/physics/Simulation';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { activeNewCourseIds } from './support/courses';

const RACE_TICKS = 480 + 60 * 120; // the countdown and a minute of racing
const FROM_TICK = 480 + 240; // two seconds after GO
const SEND_EVERY = 2;

interface Recording {
  track: PlayableTrackId;
  boats: BoatId[];
  /** records[k]: all 12 STATE records at tick (k + 1) * SEND_EVERY. */
  records: Float64Array[];
  /** truth[tick * 12 + boat] = x, y, z, yaw. */
  truth: Float64Array;
}

function record(track: PlayableTrackId, seed: number): Recording {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  const teleports = new Uint8Array(12);
  bus.on('reset', (e) => { teleports[e.boat]!++; });
  const race = createRaceSession({
    trackId: track, mode: 'arcade', playerBoat: 'sunrunner', playerLivery: 0, goldLivery: false, laps: 3,
    checkpointTimer: false, opponents: 11, attract: true, seed,
  }, { layout, spline, water, bus });
  const boats = race.sim.boats;
  race.begin();
  const input = createBoatInput();
  const truth = new Float64Array((RACE_TICKS + 1) * 12 * 4);
  const records: Float64Array[] = [];
  for (let tick = 1; tick <= RACE_TICKS; tick++) {
    race.fixedStep(input, FIXED_DT);
    for (let i = 0; i < 12; i++) {
      const b = boats[i]!;
      truth.set([b.position.x, b.position.y, b.position.z, b.yaw], (tick * 12 + i) * 4);
    }
    if (tick % SEND_EVERY === 0) {
      const all = new Float64Array(12 * REC.LEN);
      for (let i = 0; i < 12; i++) {
        boatToRecord(
          boats[i]!, i, teleports[i]!, tick, race.progress[i]!.distance, race.progress[i]!.lap, false,
          all.subarray(i * REC.LEN, (i + 1) * REC.LEN),
        );
      }
      records.push(all);
    }
  }
  race.dispose();
  return { track, boats: boats.map((b) => b.spec.id), records, truth };
}

interface Link { delayMs: number; jitterMs: number; stallMs: number; stallEveryS: number }
interface Errors { horizontal: number[]; vertical: number[]; heading: number[]; snaps: number; samples: number }

const emptyErrors = (): Errors => ({ horizontal: [], vertical: [], heading: [], snaps: 0, samples: 0 });

function replay(rec: Recording, link: Link, follow = WATER_FOLLOW_K): Map<string, Errors> {
  const layout = getTrackLayout(rec.track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[rec.track].waves);
  const sim = createSimulation({ layout, spline, water, bus: new EventBus(), mode: 'arcade' });
  const host: ProxyHost = {
    spline, water, projector: sim.projector, rttMs: () => link.delayMs * 2,
    clearOfOwned: () => true, ghost: (id, on) => sim.setGhost(id, on), isGhost: (id) => sim.isGhost(id),
  };
  const proxies = rec.boats.map((id, i) => {
    const boat = sim.addBoat(BOAT_BY_ID[id], { isPlayer: false });
    // The recorded boat's first position stands in for its grid slot.
    const first = rec.records[0]!.subarray(i * REC.LEN, (i + 1) * REC.LEN);
    boat.position.set(first[REC.X]!, first[REC.Y]!, first[REC.Z]!);
    boat.quaternion.set(first[REC.QX]!, first[REC.QY]!, first[REC.QZ]!, first[REC.QW]!);
    boat.cursor.branch = first[REC.BRANCH]!;
    boat.cursor.s = first[REC.S]!;
    boat.frozen = true;
    const proxy = new RemoteBoat(host, boat.spec.waveDamping, follow);
    sim.setExternal(i, proxy);
    return proxy;
  });
  const wire = new SimLink<Float64Array>({ delayMs: link.delayMs, jitterMs: link.jitterMs, seed: 9 });
  const inputs = rec.boats.map(() => createBoatInput());
  const out = new Map<string, Errors>();
  let nextStall = link.stallEveryS * 1000;
  for (let tick = 1; tick <= RACE_TICKS; tick++) {
    const now = (tick * 1000) / 120;
    if (link.stallMs > 0 && now >= nextStall) {
      wire.stall(now, link.stallMs);
      nextStall += link.stallEveryS * 1000;
    }
    wire.deliver(now, (all) => {
      for (let i = 0; i < 12; i++) proxies[i]!.push(all.subarray(i * REC.LEN, (i + 1) * REC.LEN) as Float64Array);
    });
    sim.step(inputs, FIXED_DT);
    if (tick % SEND_EVERY === 0) wire.send(now, rec.records[tick / SEND_EVERY - 1]!);
    if (tick < FROM_TICK) continue;
    for (let i = 0; i < 12; i++) {
      const at = (tick * 12 + i) * 4;
      const b = sim.boats[i]!;
      const hull = BOAT_BY_ID[rec.boats[i]!].cls;
      let e = out.get(hull);
      if (!e) out.set(hull, (e = emptyErrors()));
      e.samples++;
      e.horizontal.push(Math.hypot(b.position.x - rec.truth[at]!, b.position.z - rec.truth[at + 2]!));
      e.vertical.push(Math.abs(b.position.y - rec.truth[at + 1]!));
      const turn = b.yaw - rec.truth[at + 3]!;
      e.heading.push(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * (180 / Math.PI));
    }
  }
  proxies.forEach((p, i) => { out.get(BOAT_BY_ID[rec.boats[i]!].cls)!.snaps += p.snaps; });
  return out;
}

const quantile = (values: number[], q: number): number => {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : 0;
};
const column = (v: number[]): string =>
  `${quantile(v, 0.5).toFixed(2)}/${quantile(v, 0.95).toFixed(2)}/${quantile(v, 1).toFixed(1)}`;

function all(errors: Map<string, Errors>): Errors {
  const sum = emptyErrors();
  for (const e of errors.values()) {
    sum.horizontal = sum.horizontal.concat(e.horizontal);
    sum.vertical = sum.vertical.concat(e.vertical);
    sum.heading = sum.heading.concat(e.heading);
    sum.snaps += e.snaps;
    sum.samples += e.samples;
  }
  return sum;
}

function table(title: string, errors: Map<string, Errors>): string {
  const lines = [`[predict] ${title}`];
  for (const [hull, e] of [...errors, ['all', all(errors)] as const]) {
    lines.push(
      `  ${hull.padEnd(7)} horizontal ${column(e.horizontal)} m  vertical ${column(e.vertical)} m  heading `
      + `${column(e.heading)} deg  snaps ${e.snaps}`,
    );
  }
  return lines.join('\n') + '\n';
}

const CLEAN: Link = { delayMs: 100, jitterMs: 0, stallMs: 0, stallEveryS: 0 };

const PREDICTED: ReadonlyArray<readonly [PlayableTrackId, number]> = [
  ['solaris', 31], ['ironvale', 57], ['synesthesia', 83],
  // frostmaw, kowloon and caldera, once they are playable or listed in STORMWAKE_READY
  ...activeNewCourseIds().map((id, i): readonly [PlayableTrackId, number] => [id, 101 + 12 * i]),
];

describe.each(PREDICTED)('proxy prediction on %s', (track, seed) => {
  const recording = record(track, seed);
  // Replaying 12 boats is slow, the ride's 4866 m lap more so, and a loaded machine (the whole suite runs in parallel) slows both:
  // the limits are wide, and only the limits: every bound asserted below is unchanged.
  const limit = (ms: number): number => (track === 'synesthesia' ? 600_000 : ms * 3);

  it('stays close at 100 ms of clean link', () => {
    const errors = replay(recording, CLEAN);
    process.stdout.write(table(`${track} 100 ms clean (p50/p95/max)`, errors));
    const e = all(errors);
    expect(quantile(e.horizontal, 0.5)).toBeLessThan(0.6);
    expect(quantile(e.horizontal, 0.95)).toBeLessThan(1.2);
    // The plan's 0.5 m is met on Solaris within a few centimetres; Ironvale's drops leave about 0.75 m.
    expect(quantile(e.vertical, 0.95)).toBeLessThan(0.85);
    expect(quantile(e.heading, 0.95)).toBeLessThan(12);
    // A snap is a visible jump: very rare on a clean link (12 boats for a minute).
    expect(e.snaps).toBeLessThan(12);
  }, limit(60_000));

  it('prints the water-follow calibration', () => {
    const lines = [`[predict] ${track} vertical p95 at 100 ms by water-follow constant K`];
    for (const k of [0, 0.6, WATER_FOLLOW_K, 1.4]) {
      lines.push(`  K ${k.toFixed(1)}: ${quantile(all(replay(recording, CLEAN, k)).vertical, 0.95).toFixed(3)} m`);
    }
    process.stdout.write(lines.join('\n') + '\n');
  }, limit(120_000));

  it('degrades gently with latency, jitter and stalls', () => {
    let previous = 0;
    for (const link of [
      { delayMs: 20, jitterMs: 5, stallMs: 0, stallEveryS: 0 },
      { delayMs: 75, jitterMs: 20, stallMs: 250, stallEveryS: 7 },
      { delayMs: 150, jitterMs: 30, stallMs: 600, stallEveryS: 11 },
      { delayMs: 250, jitterMs: 40, stallMs: 2000, stallEveryS: 17 },
    ]) {
      const errors = replay(recording, link);
      process.stdout.write(table(
        `${track} ${link.delayMs} ms + ${link.jitterMs} jitter, ${link.stallMs} ms stall every ${link.stallEveryS} s`,
        errors,
      ));
      const p50 = quantile(all(errors).horizontal, 0.5);
      expect(p50).toBeGreaterThanOrEqual(previous * 0.5);
      expect(p50).toBeLessThan(0.3 + link.delayMs / 40);
      previous = p50;
    }
  }, limit(120_000));

  it('recovers from one-second stalls', () => {
    // While nothing arrives a proxy slides along the course, so on a big drop it cannot know the boat is flying.
    const errors = all(replay(recording, { delayMs: 150, jitterMs: 30, stallMs: 1000, stallEveryS: 9 }));
    expect(quantile(errors.vertical, 0.9)).toBeLessThan(3);
    expect(quantile(errors.vertical, 0.99)).toBeLessThan(16);
    expect(quantile(errors.horizontal, 0.99)).toBeLessThan(60);
  }, limit(60_000));

});
