/**
 * Two players' machines against each other over pretend links: side impacts and drafting compared with one sim that
 * owns both boats, how often only one side feels a bump (before and after the bump messages), smashes, stalls, a
 * hidden window and the start. The two PeerRaces talk directly; the ten other slots stay silent.
 */
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvent } from '../src/core/EventBus';
import {
  FIXED_DT, createBoatInput, createWaterSample, type BoatId, type BoatInput, type PlayableTrackId, type TrackLayout, type WaveSetSpec,
} from '../src/core/types';
import { createRng } from '../src/core/math';
import { FADE_AT } from '../src/game/StartRhythm';
import type { PeerOutbox } from '../src/net/contracts';
import { buildRaceSetup } from '../src/net/room/raceSetup';
import { PeerRace } from '../src/net/sync/PeerRace';
import { SimLink } from '../src/net/testing/SimLink';
import { createFlatLayout, createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { buildPoses } from '../src/physics/world/poses';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

const TICK_MS = 1000 / 120;
const MEANT = 1; // m/s

interface Side {
  peer: PeerRace;
  input: BoatInput;
  seen: GameEvent[];
  /** What this side sends to the other. */
  link: SimLink<() => void>;
  claims: [string, number][];
}

function pair(options: {
  delayMs: number; jitterMs?: number; track?: PlayableTrackId; layout?: TrackLayout; waves?: WaveSetSpec;
  boats?: [BoatId, BoatId];
}) {
  const track = options.track ?? 'solaris';
  const boats = options.boats ?? ['valkyrie', 'valkyrie'];
  const setup = buildRaceSetup(7, track, 3, 11, boats.map((boat, i) => ({
    pid: i + 1, name: `P${i + 1}`, boat, livery: 0, gold: false,
  })));
  let now = 0;
  const sides: Side[] = [];
  for (let k = 0; k < 2; k++) {
    const layout = options.layout ?? getTrackLayout(track);
    const spline = new TrackSpline(layout.branches);
    const water = new WaterField(spline, options.waves ?? TRACK_BY_ID[track].waves);
    const presentation = new EventBus();
    const link = new SimLink<() => void>({ delayMs: options.delayMs, jitterMs: options.jitterMs, seed: 21 + k });
    const claims: [string, number][] = [];
    const other = (): PeerRace => sides[1 - k]!.peer;
    const outbox: PeerOutbox = {
      binary: (bytes) => {
        const copy = new Uint8Array(bytes);
        link.send(now, () => { other().receiveBinary(new DataView(copy.buffer)); });
      },
      claim: (slot, kind, index, tick) => {
        claims.push([kind, index]);
        link.send(now, () => other().receiveClaim(slot, kind, index, tick));
      },
      smash: (from, to, d) => link.send(now, () => other().receiveSmash(from, to, { ...d })),
      bump: (from, to, d) => link.send(now, () => other().receiveBump(from, to, { ...d })),
      finished: (slot, time, best) => link.send(now, () => other().receiveFinished(slot, time, best)),
      catastrophe: () => {},
    };
    const peer = new PeerRace({
      setup, mySlot: k, layout, spline, water, presentation, outbox, rttMs: () => options.delayMs * 2,
    });
    const side: Side = { peer, input: createBoatInput(), seen: [], link, claims };
    presentation.onAny((e) => {
      side.seen.push({ ...e });
    });
    sides.push(side);
  }
  for (const s of sides) s.peer.begin();
  const run = (ticks: number, each?: () => void): void => {
    for (let i = 0; i < ticks; i++) {
      now += TICK_MS;
      for (const s of sides) s.link.deliver(now, (fn) => fn());
      for (const s of sides) {
        s.peer.step(s.input);
        s.peer.flush();
      }
      each?.();
    }
  };
  return { sides: sides as [Side, Side], run, now: () => now };
}

type Pair = ReturnType<typeof pair>;
const flat = (delayMs: number, jitterMs = 0, boats?: [BoatId, BoatId]): Pair =>
  pair({ delayMs, jitterMs, boats, layout: createFlatLayout(9000, 70, 0), waves: FLAT_WAVES });

/** Puts a boat on the flat straight (heading -Z) at lateral x, s metres along, at `speed`. */
function place(sim: PeerRace['sim'] | Rig['sim'], id: number, x: number, s: number, speed: number): void {
  const b = sim.boats[id]!;
  b.position.set(x, 0.1, -s);
  b.quaternion.set(0, 0, 0, 1);
  b.velocity.set(0, 0, -speed);
  b.angularVelocity.set(0, 0, 0);
  b.cursor.branch = 0;
  b.cursor.s = s;
  b.cursor.mainS = s;
  b.frozen = false;
}

/** Both boats cruising abreast, each placed by its owner, with the proxies settled and solid again. */
function abreast(p: Pair, gap: number, offset = 0, s = 1500, speeds: [number, number] = [40, 40]): void {
  place(p.sides[0].peer.sim, 0, 0, s, speeds[0]);
  place(p.sides[1].peer.sim, 0, gap, s + offset, speeds[1]);
  for (const side of p.sides) side.input.throttle = 0.6;
  p.run(200);
  // Re-align, close up for the test: small moves the proxies take as corrections.
  for (const [k, side] of p.sides.entries()) {
    const b = side.peer.sim.boats[0]!;
    b.position.x = k === 0 ? 0 : gap;
    b.velocity.x = 0;
    b.angularVelocity.set(0, 0, 0);
    b.quaternion.set(0, 0, 0, 1);
  }
  p.run(60);
}

function controlRig(gap: number, offset: number): Rig {
  const rig = createRig({
    layout: createFlatLayout(9000, 70, 0), waves: FLAT_WAVES, boats: ['valkyrie', 'valkyrie'],
  });
  place(rig.sim, 0, 0, 1500, 40);
  place(rig.sim, 1, gap, 1500 + offset, 40);
  for (const i of rig.inputs) i.throttle = 0.6;
  rig.run(200);
  for (const [k, b] of rig.boats.entries()) {
    b.position.x = k === 0 ? 0 : gap;
    b.velocity.x = 0;
    b.angularVelocity.set(0, 0, 0);
    b.quaternion.set(0, 0, 0, 1);
  }
  rig.run(60);
  return rig;
}

/** The largest sideways speed a boat is given, and in how many separate bursts its sideways speed jumped. */
function watchSideways(read: () => number) {
  let last = read();
  let peak = 0;
  let bursts = 0;
  let quiet = 99;
  return {
    tick(): void {
      const v = read();
      const change = Math.abs(v - last);
      last = v;
      peak = Math.max(peak, Math.abs(v));
      if (change > 0.5) {
        if (quiet > 6) bursts++;
        quiet = 0;
      } else quiet++;
    },
    get peak() { return peak; },
    get bursts() { return bursts; },
  };
}

describe('contacts between two machines', () => {
  it('at no delay push the owned boat like single player, without repeated impulses', () => {
    const rig = controlRig(3.6, 0);
    const alone = watchSideways(() => rig.boats[0]!.velocity.x);
    rig.boats[1]!.velocity.x = -9;
    for (let i = 0; i < 90; i++) {
      rig.run(1);
      alone.tick();
    }
    const p = flat(0);
    p.run(520); // past GO
    abreast(p, 3.6);
    const net = watchSideways(() => p.sides[0].peer.sim.boats[0]!.velocity.x);
    p.sides[1].peer.sim.boats[0]!.velocity.x = -9;
    p.run(90, () => net.tick());
    process.stdout.write(
      `[contact] side impact at 0 ms: single player ${alone.peak.toFixed(2)} m/s in ${alone.bursts} burst(s), `
      + `network ${net.peak.toFixed(2)} m/s in ${net.bursts} burst(s)\n`,
    );
    expect(alone.peak).toBeGreaterThan(2);
    expect(Math.abs(net.peak - alone.peak) / alone.peak).toBeLessThan(0.25);
    expect(net.bursts).toBeLessThanOrEqual(alone.bursts + 1);
  });

  it('give a follower the same slipstream as single player', () => {
    const p = flat(75);
    p.run(520);
    abreast(p, 0.1, -24, 1500, [45, 45]);
    let net = 0;
    // The boat of side 1 started 24 m behind.
    p.run(360, () => { net += p.sides[1].peer.sim.boats[0]!.slipstream / 360; });
    const rig = controlRig(0.1, -24);
    let single = 0;
    for (let i = 0; i < 360; i++) {
      rig.run(1);
      single += rig.boats[1]!.slipstream / 360;
    }
    process.stdout.write(
      `[contact] slipstream from 24 m behind, 3 s average: single ${single.toFixed(2)}, network ${net.toFixed(2)}\n`,
    );
    expect(single).toBeGreaterThan(0.1);
    expect(Math.abs(net - single)).toBeLessThan(0.25);
  });

  it.each([20, 75, 150])('are felt by both sides more often with bump messages (%i ms)', { timeout: 60_000 }, (delay) => {
    const rng = createRng(5);
    const p = flat(delay, delay * 0.2);
    p.run(520);
    let contacts = 0;
    let oneSidedBefore = 0;
    let oneSidedAfter = 0;
    let told = 0;
    let stalls = 0;
    const total = (k: number, which: 'felt' | 'told'): number => p.sides[k]!.peer.contactPush[which][1]!;
    for (let trial = 0; trial < 24; trial++) {
      const gap = 3.3 + rng() * 1.4;
      const offset = (rng() - 0.5) * 5;
      abreast(p, gap, offset, 1200 + (trial % 10) * 500);
      const felt0 = [total(0, 'felt'), total(1, 'felt')];
      const told0 = [total(0, 'told'), total(1, 'told')];
      if (trial % 4 === 3) {
        stalls++;
        p.sides[trial % 2]!.link.stall(p.now(), 250 + rng() * 1750);
      }
      p.sides[1].peer.sim.boats[0]!.velocity.x = -(4 + rng() * 7);
      p.run(150);
      // A side "feels" a contact when its own boat is pushed by at least MEANT m/s.
      const own = [0, 1].map((k) => total(k, 'felt') - felt0[k]!);
      const both = [0, 1].map((k) => own[k]! + total(k, 'told') - told0[k]!);
      if (Math.max(...both) < MEANT) continue;
      contacts++;
      if ((own[0]! >= MEANT) !== (own[1]! >= MEANT)) oneSidedBefore++;
      if ((both[0]! >= MEANT) !== (both[1]! >= MEANT)) oneSidedAfter++;
      told += [0, 1].filter((k) => total(k, 'told') > told0[k]!).length;
    }
    process.stdout.write(
      `[contact] ${delay} ms: ${contacts} contacts in 24 trials (${stalls} with a stall); one-sided `
      + `${oneSidedBefore} before bump messages, ${oneSidedAfter} after; ${told} bumps applied\n`,
    );
    expect(contacts).toBeGreaterThan(8);
    expect(oneSidedAfter).toBeLessThanOrEqual(oneSidedBefore);
  });

  it.each([0, 75, 200])('apply each smash once to the victim (%i ms)', (delay) => {
    const p = flat(delay, delay * 0.1);
    p.run(520);
    abreast(p, 7, 0);
    const [attacker, victim] = p.sides;
    attacker.peer.sim.grantFuel(attacker.peer.sim.boats[0]!, 6);
    attacker.input.boost = true;
    p.run(120);
    expect(attacker.peer.sim.boats[0]!.aegis).toBe(true);
    // Level with the victim again (the boost carried the attacker ahead): only a boat driving into another smashes.
    attacker.peer.sim.boats[0]!.position.x = victim.peer.sim.boats[0]!.position.x - 4.2;
    attacker.peer.sim.boats[0]!.position.z = victim.peer.sim.boats[0]!.position.z;
    attacker.peer.sim.boats[0]!.velocity.z = victim.peer.sim.boats[0]!.velocity.z;
    p.run(1);
    attacker.peer.sim.boats[0]!.velocity.x = 18;
    victim.seen.length = 0;
    attacker.seen.length = 0;
    p.run(150);
    const hits = (s: Side, victimId: number): number =>
      s.seen.filter((e) => e.type === 'aegis' && e.other === victimId).length;
    expect(hits(victim, 0), 'on the victim').toBe(1);
    expect(hits(attacker, 1), 'on the attacker').toBeGreaterThanOrEqual(1);
    expect(victim.peer.contactCounts.smashApplied).toBeLessThanOrEqual(1);
  });

  it('never move a live boat with a stalled or ghosted rival', () => {
    const p = flat(60);
    p.run(520);
    abreast(p, 4.5);
    const [a, b] = p.sides;
    a.link.stall(p.now(), 2000);
    // The rival's real boat swings away during the stall; its proxy here keeps going straight and turns ghost.
    a.peer.sim.boats[0]!.velocity.x = -6;
    b.seen.length = 0;
    p.run(120);
    expect(b.peer.status(0)).toBe('lost');
    expect(b.peer.sim.isGhost(1)).toBe(true);
    b.peer.sim.boats[0]!.velocity.x = -9; // straight through where the ghost is drawn
    p.run(60);
    expect(b.seen.filter((e) => e.type === 'collide:boat' || e.type === 'aegis')).toHaveLength(0);
    p.run(500);
    expect(b.peer.status(0)).toBe('ok');
    expect(b.peer.sim.isGhost(1)).toBe(false);
  });

  it('show an away player as away and stop colliding with them', () => {
    const p = flat(40);
    p.run(520);
    abreast(p, 6);
    p.sides[1].peer.setAway(true);
    p.run(30);
    expect(p.sides[0].peer.status(1)).toBe('away');
    expect(p.sides[0].peer.sim.isGhost(1)).toBe(true);
    p.sides[1].peer.setAway(false);
    p.run(200);
    expect(p.sides[0].peer.status(1)).toBe('ok');
    expect(p.sides[0].peer.sim.isGhost(1)).toBe(false);
  });
});

describe('a hidden window', () => {
  it('still replicates what its boat uses on the course', () => {
    const p = pair({ delayMs: 80, track: 'ironvale' });
    p.run(520);
    const [here, hidden] = p.sides;
    hidden.peer.silent = true;
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const poses = buildPoses(layout, spline);
    const drum = layout.hazards.findIndex((h) => h.always);
    const water = new WaterField(spline, TRACK_BY_ID.ironvale.waves);
    const sample = createWaterSample();
    type Points = { x: Float64Array; y: Float64Array; z: Float64Array };
    const driveTo = (set: Points, i: number, branch: number, s: number): void => {
      const b = hidden.peer.sim.boats[0]!;
      const surface = water.sample(set.x[i]!, set.y[i]! + 1, set.z[i]!, hidden.peer.sim.time, null, sample).height;
      b.position.set(set.x[i]!, surface + 0.1, set.z[i]!);
      b.velocity.set(0, 0, 0);
      b.cursor.branch = branch;
      b.cursor.s = s;
      b.cursor.mainS = spline.mainSAt(branch, s);
    };
    hidden.seen.length = 0;
    driveTo(poses.pickups, 0, layout.pickups[0]!.branch, layout.pickups[0]!.s);
    p.run(40);
    driveTo(poses.hazards, drum, layout.hazards[drum]!.branch, layout.hazards[drum]!.s);
    p.run(40);
    expect(hidden.claims.map((c) => c[0])).toEqual(expect.arrayContaining(['pickup', 'hazard']));
    expect(here.peer.sim.world.pickupReadyAt[0]).toBeGreaterThan(here.peer.sim.time);
    expect(here.peer.sim.world.hazardReadyAt[drum]! - here.peer.sim.time).toBeGreaterThan(1e8);
    expect(hidden.seen).toHaveLength(0);
  });
});

describe('the start', () => {
  it.each([0, 300])('is judged on local ticks whatever the delay (%i ms)', (delay) => {
    const p = flat(delay);
    const [a] = p.sides;
    const input = a.input;
    p.run(1);
    let tick = 1;
    while (tick < 520) {
      const t = tick * FIXED_DT;
      const throttle = (t >= FADE_AT[0] && t < FADE_AT[1]) || t >= FADE_AT[2];
      input.throttle = throttle ? 1 : 0;
      input.brake = throttle ? 0 : 1;
      p.run(1);
      tick++;
    }
    expect(a.seen.find((e) => e.type === 'superstart' && e.boat === 0)?.value).toBe(2);
  });
});
