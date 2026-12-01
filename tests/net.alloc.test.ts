/**
 * The network race's per-tick cost: a client with its own boat and eleven proxies fed by prebuilt packets must not
 * grow the heap (nothing may be allocated per tick), and its cost is printed next to single player's.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, createTrackSample } from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import type { PeerOutbox } from '../src/net/contracts';
import { HEADER_BYTES, STATE_BYTES } from '../src/net/protocol/constants';
import { FLAG, MSG, REC, boatToRecord, writeHeader, writeRecord } from '../src/net/protocol/wire';
import { buildRaceSetup } from '../src/net/room/raceSetup';
import { PeerRace } from '../src/net/sync/PeerRace';
import { heapUsed, obtainGc } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

const SPEED = 45; // m/s

function course() {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  return { layout, spline, water: new WaterField(spline, TRACK_BY_ID.solaris.waves) };
}

describe('a client with eleven proxies', () => {
  it('keeps the heap flat over 20000 ticks', { timeout: 120_000 }, async () => {
    const { layout, spline, water } = course();
    const setup = buildRaceSetup(3, 'solaris', 5, 4, [
      { pid: 1, name: 'Me', boat: 'valkyrie', livery: 0, gold: false },
    ]);
    let sent = 0;
    const outbox: PeerOutbox = {
      binary: () => { sent++; }, claim: () => {}, smash: () => {}, bump: () => {}, finished: () => {},
      catastrophe: () => {},
    };
    const peer = new PeerRace({
      setup, mySlot: 0, layout, spline, water, presentation: new EventBus(), outbox, rttMs: () => 80,
    });
    peer.begin();

    // One batched STATE for the eleven others, rewritten in place: they circulate the main line.
    const bytes = new Uint8Array(HEADER_BYTES + 11 * STATE_BYTES);
    const view = new DataView(bytes.buffer);
    writeHeader(view, MSG.STATE, 11, 3);
    const record = new Float64Array(REC.LEN);
    for (let k = 0; k < 11; k++) {
      const b = peer.sim.boats[k + 1]!;
      boatToRecord(b, k + 1, 0, 0, 0, 1, false, record);
      writeRecord(view, k, record);
    }
    const at = Float64Array.from({ length: 11 }, (_, k) => layout.startS + 30 + k * 25);
    const q = createTrackSample();
    const feed = (tick: number): void => {
      for (let k = 0; k < 11; k++) {
        const s = (at[k]! + (SPEED * Math.max(0, tick - 480)) / 120) % spline.mainLength;
        const u = ((k % 5) - 2) * 6;
        spline.sampleAt(0, s, u, q);
        const o = HEADER_BYTES + k * STATE_BYTES;
        view.setUint8(o + 1, tick <= 480 ? FLAG.FROZEN : 0);
        view.setUint32(o + 4, tick, true);
        view.setFloat32(o + 8, q.cx + q.rx * u, true);
        view.setFloat32(o + 12, q.y + 0.1, true);
        view.setFloat32(o + 16, q.cz + q.rz * u, true);
        view.setFloat32(o + 20, s, true);
        view.setInt16(o + 32, Math.round(q.tx * SPEED * 100), true);
        view.setInt16(o + 36, Math.round(q.tz * SPEED * 100), true);
        view.setFloat32(o + 44, Math.max(0, (SPEED * (tick - 480)) / 120), true);
      }
    };
    const input = createBoatInput();
    input.throttle = 0.4;
    const run = (ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        const tick = peer.tick;
        if (tick % 2 === 0 && tick > 6) {
          feed(tick - 6); // 50 ms behind
          expect_(peer.receiveBinary(view));
        }
        peer.step(input);
        peer.flush();
      }
    };
    const expect_ = (ok: boolean): void => {
      if (!ok) throw new Error('a prebuilt packet was refused');
    };

    run(3000); // warm up, past GO
    const gc = await obtainGc();
    expect(gc).not.toBeNull();
    gc!();
    gc!();
    const before = heapUsed();
    const started = performance.now();
    run(20_000);
    const cost = (performance.now() - started) / 20_000;
    gc!();
    gc!();
    const grown = heapUsed() - before;

    const single = course();
    const race = createRaceSession({
      trackId: 'solaris', mode: 'arcade', playerBoat: 'valkyrie', playerLivery: 0, goldLivery: false, laps: 5,
      checkpointTimer: false, opponents: 11, attract: false, seed: 4,
    }, { layout: single.layout, spline: single.spline, water: single.water, bus: new EventBus() });
    race.begin();
    for (let i = 0; i < 3000; i++) race.fixedStep(input, FIXED_DT);
    const from = performance.now();
    for (let i = 0; i < 6000; i++) race.fixedStep(input, FIXED_DT);
    const singleCost = (performance.now() - from) / 6000;

    process.stdout.write(
      `[net alloc] heap ${(grown / 1024).toFixed(0)} KB after 20000 ticks (${(grown / 20_000).toFixed(1)} B/tick); `
      + `${cost.toFixed(3)} ms/tick with 11 proxies, ${singleCost.toFixed(3)} ms/tick for single player; `
      + `${sent} packets sent\n`,
    );
    // Retained growth after a forced collection: histories and rings are all preallocated.
    expect(grown).toBeLessThan(1.5 * 1024 * 1024);
    expect(peer.sim.boats[5]!.speed).toBeGreaterThan(20);
    expect(cost).toBeLessThan(Math.max(1, singleCost * 3));
  });
});
