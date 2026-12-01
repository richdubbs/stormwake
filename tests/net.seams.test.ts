/**
 * The multiplayer seams in the simulation, the race rules and the AI (plan package P2). With none of them in use,
 * single player is covered by tests/sim.golden.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import type { IAIDirector } from '../src/ai/types';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import { EventBus, type GameEvent } from '../src/core/EventBus';
import {
  FIXED_DT, createBoatInput, createTrackSample, type BoatState, type RacerProgress, type TrackLayout,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { RIVALS } from '../src/game/rivals';
import type { ExternalDriver, NetSimulation, RaceNet, RaceSeat } from '../src/net/contracts';
import { createChuteLayout, createFlatLayout, createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { PROP_RESPAWN_DELAY } from '../src/physics/tuning';
import { HAZARD_SPENT } from '../src/physics/world/hazards';
import { getTrackLayout } from '../src/tracks/layouts';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

const net = (rig: Rig): NetSimulation => rig.sim as NetSimulation;

/** A proxy that simply coasts at its velocity, as the first tick after a report does. */
const coasting: ExternalDriver = {
  drive(b, _time, dt) {
    const s = b.state;
    s.prevPosition.copy(s.position);
    s.position.addScaledVector(s.velocity, dt);
    b.refreshBasis();
  },
  afterPairs() {},
};

function events(rig: Rig): GameEvent[] {
  const out: GameEvent[] = [];
  rig.bus.onAny((e) => out.push({ ...e }));
  return out;
}

/** Two boats abreast on a straight, the second moving into the first. */
function sideBySide(rig: Rig, gap: number, closing: number, forward = 0): void {
  const [a, b] = rig.boats as [BoatState, BoatState];
  rig.sim.placeOnGrid(a, 0, 1);
  rig.sim.placeOnGrid(b, 0, 1);
  a.frozen = false;
  b.frozen = false;
  b.position.x += gap;
  b.position.y = a.position.y;
  a.velocity.set(0, 0, -forward);
  b.velocity.set(-closing, 0, -forward);
}

const flatRig = (): Rig => createRig({ layout: createFlatLayout(), waves: FLAT_WAVES, boats: ['valkyrie', 'kraken'] });

/** A proxy that is exactly right: the second boat's state after its own hull step, as a sim without contact has it. */
function perfectProxy(): ExternalDriver {
  const alone = flatRig();
  sideBySide(alone, 2.6, 12);
  alone.boats[0]!.position.x -= 500;
  alone.run(1);
  const truth = alone.boats[1]!;
  return {
    drive(b) {
      const s = b.state;
      s.prevPosition.copy(s.position);
      s.position.copy(truth.position);
      s.quaternion.copy(truth.quaternion);
      s.velocity.copy(truth.velocity);
      s.angularVelocity.copy(truth.angularVelocity);
      b.refreshBasis();
    },
    afterPairs() {},
  };
}

describe('external boats in the simulation', () => {
  it('give the owned boat the same first-tick contact as a sim that owns both', () => {
    const control = flatRig();
    sideBySide(control, 2.6, 12);
    const mirrored = flatRig();
    sideBySide(mirrored, 2.6, 12);
    net(mirrored).setExternal(1, perfectProxy());
    control.run(1);
    mirrored.run(1);
    const a = control.boats[0]!.velocity;
    const b = mirrored.boats[0]!.velocity;
    const push = Math.hypot(a.x, a.z);
    expect(push).toBeGreaterThan(3);
    expect(Math.hypot(a.x - b.x, a.z - b.z) / push).toBeLessThan(0.01);
  });

  it.each([
    ['two remote boats', (s: NetSimulation) => { s.setExternal(0, coasting); s.setExternal(1, coasting); }],
    ['a ghost', (s: NetSimulation) => { s.setExternal(1, coasting); s.setGhost(1, true); }],
    ['a muted pair', (s: NetSimulation) => { s.muteContact(1, 0, 10); }],
  ])('skip contacts with %s', (_name, setUp) => {
    const rig = flatRig();
    sideBySide(rig, 2.6, 12);
    const seen = events(rig);
    setUp(net(rig));
    rig.run(1);
    expect(seen.filter((e) => e.type === 'collide:boat')).toHaveLength(0);
    expect(net(rig).lastContactAt(0, 1)).toBe(-Infinity);
  });

  it('stamp their wake at the water height on a raised section, keeping the replicated engine state', () => {
    const rig = createRig({ layout: createChuteLayout(), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const boat = rig.boats[0]!;
    boat.frozen = false;
    const raised: ExternalDriver = {
      drive(b) {
        const s = b.state;
        s.velocity.set(0, 0, -40);
        s.airborne = false;
        s.rpm = 4321;
        s.wetness = 0.25;
        b.waterY = 12.5;
        b.refreshBasis();
      },
      afterPairs() {},
    };
    net(rig).setExternal(0, raised);
    rig.run(30);
    const trail = rig.water.wakes[0]!;
    expect(trail.count).toBeGreaterThan(1);
    expect(trail.nodes[trail.head]!.y).toBe(12.5);
    expect([boat.rpm, boat.wetness, boat.speed]).toEqual([4321, 0.25, 40]);
    net(rig).setGhost(0, true);
    rig.run(30);
    expect(trail.count).toBe(0);
  });

  it('smash once, and only a boat this sim owns', () => {
    const rig = flatRig();
    sideBySide(rig, 20, 0, 30);
    const sim = net(rig);
    sim.setExternal(0, coasting);
    const seen = events(rig);
    expect(sim.applySmash(1, 0, 1, 1, 1, 0)).toBe(false); // the victim is not owned
    expect(sim.applySmash(0, 1, 1, 1, 1, 0)).toBe(true);
    expect(sim.applySmash(0, 1, 1, 1, 1, 0)).toBe(false); // the shared 0.6 s pair gap
    const v = rig.boats[1]!.velocity;
    expect(v.x).toBeCloseTo(14, 5);
    expect(v.z).toBeCloseTo(-30 * 0.65, 5);
    expect(seen.filter((e) => e.type === 'aegis').map((e) => [e.boat, e.other])).toEqual([[0, 1]]);
    sim.applyBump(1, 0, 3, 0, 0.5);
    expect(v.x).toBeCloseTo(17, 5);
    expect(sim.lastContactAt(0, 1)).toBe(sim.time);
  });
});

describe('claims applied from another machine', () => {
  const courseRig = (): Rig => createRig({ layout: createTestLayout(), boats: ['valkyrie', 'kraken'] });

  it('are idempotent, and silent when old', () => {
    const rig = courseRig();
    rig.run(600);
    const sim = net(rig);
    const seen = events(rig);
    const now = sim.time;
    expect([sim.applyPickup(0, now, 1), sim.applyPickup(0, now, 1)]).toEqual([true, false]);
    expect(sim.world.pickupReadyAt[0]).toBeCloseTo(now + 12, 9);
    expect(sim.applyPickup(0, now - 1, 1)).toBe(false); // never brought forward
    expect([sim.applyBreak(0, now, 1), sim.applyBreak(0, now, 1)]).toEqual([true, false]);
    expect([sim.applyHazard(1, now, 1), sim.applyHazard(1, now, 1)]).toEqual([true, false]);
    expect(seen.map((e) => e.type)).toEqual(['pickup', 'break', 'explode']);
    seen.length = 0;
    expect(sim.applyHazard(0, now - 3, 1)).toBe(true);
    expect(sim.applyPickup(1, now - 3, 1)).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it('push only boats this sim owns', () => {
    const rig = courseRig();
    rig.run(120);
    const sim = net(rig);
    const drum = createTestLayout().hazards.findIndex((h) => h.kind === 'drum');
    const q = rig.spline.sampleAt(0, createTestLayout().hazards[drum]!.s, 0, rig.boats[0]!.sample);
    for (const b of rig.boats) {
      b.position.set(q.cx + 5, q.y, q.cz);
      b.velocity.set(0, 0, 0);
    }
    sim.setExternal(1, coasting);
    sim.applyHazard(drum, sim.time, 1);
    expect(rig.boats[0]!.velocity.length()).toBeGreaterThan(1);
    expect(rig.boats[1]!.velocity.length()).toBe(0);
  });

  it('confirm a provisional break, or let it come back after 0.7 s', () => {
    const layout = createTestLayout();
    for (const confirm of [false, true]) {
      const rig = courseRig();
      const sim = net(rig);
      const d = layout.destructibles[0]!;
      const q = rig.spline.sampleAt(d.branch, d.s, d.u, createTrackSample());
      const through: ExternalDriver = {
        drive(b) {
          b.state.position.set(q.cx + q.rx * d.u, q.y + 0.5, q.cz + q.rz * d.u);
          b.state.velocity.set(0, 0, -30);
          b.state.sample.y = q.y;
          b.waterY = q.y;
          b.refreshBasis();
        },
        afterPairs() {},
      };
      const seen = events(rig);
      sim.setExternal(1, through);
      rig.run(1);
      expect([sim.world.destroyed[0], sim.isProvisionalBreak(0)]).toEqual([1, true]);
      expect(rig.boats[1]!.velocity.z).toBe(-30); // nobody is slowed
      sim.setExternal(1, coasting);
      rig.boats[1]!.position.x += 200;
      if (confirm) expect(sim.applyBreak(0, sim.time, 1)).toBe(true);
      rig.run(100);
      expect(sim.world.destroyed[0]).toBe(confirm ? 1 : 0);
      expect(seen.filter((e) => e.type === 'break')).toHaveLength(1);
    }
  });

  it('land a catastrophe on the arming sim\'s tick, and apply a late one without a shove', () => {
    const layout = getTrackLayout('solaris');
    const waves = TRACK_BY_ID.solaris.waves;
    const rigOf = (): Rig => createRig({ layout, waves, boats: ['valkyrie'] });
    const host = rigOf();
    const client = rigOf();
    const late = rigOf();
    const seen = events(client);
    const def = layout.catastrophes[0]!;
    host.run(600);
    client.run(600);
    host.sim.setLeaderProgress(def.triggerLap, def.triggerS);
    const armed = host.sim.world.catastrophes[0]!;
    client.run(20);
    host.run(20);
    net(client).applyCatastrophe(0, armed.triggeredAt, armed.impactAt);
    net(client).applyCatastrophe(0, armed.triggeredAt, armed.impactAt);
    const impactTick = (rig: Rig): number => {
      for (let i = 0; i < 1000; i++) {
        rig.run(1);
        if (rig.sim.world.catastrophes[0]!.phase === 2) return Math.round(rig.sim.time * 120);
      }
      return -1;
    };
    expect(impactTick(client)).toBe(impactTick(host));
    expect(seen.filter((e) => e.type === 'catastrophe').map((e) => e.value)).toEqual([0, 1]);

    late.run(Math.ceil((armed.impactAt + 2) * 120));
    const boat = late.boats[0]!;
    boat.position.set(def.x + 5, def.y, def.z);
    boat.velocity.set(0, 0, 0);
    const heard = events(late);
    net(late).applyCatastrophe(0, armed.triggeredAt, armed.impactAt);
    expect(boat.velocity.length()).toBe(0);
    expect(heard.map((e) => [e.type, e.value])).toEqual([['catastrophe', 1]]);
    const live = late.water.events.filter((e) => e.active);
    expect(live.map((e) => e.t0)).toEqual(def.waves.map((w) => armed.impactAt + w.delay));
  });
});

describe('props in a network race', () => {
  /** Boat 0 far beyond the broken prop; boat 1 where the test puts it. */
  function broken(viewers: readonly number[] | null, secondAt: 'past' | 'ahead'): number[] {
    // Ironvale has the always-live fuel drums, the hazards an arcade race brings back.
    const layout = getTrackLayout('ironvale');
    const rig = createRig({ layout, waves: TRACK_BY_ID.ironvale.waves, boats: ['valkyrie', 'kraken'] });
    const sim = net(rig);
    sim.setPropViewers(viewers);
    const box = 11; // a barricade close to the drum field, so one place can be past both
    sim.applyBreak(box, 0, -1);
    const d = layout.destructibles[box]!;
    const hz = layout.hazards.findIndex((h) => h.always);
    sim.applyHazard(hz, 0, -1);
    const at = [d, layout.hazards[hz]!].map((p) => rig.spline.mainSAt(p.branch, p.s));
    expect(Math.max(...at) - Math.min(...at)).toBeLessThan(rig.spline.mainLength - 1200); // room for both places
    const far = Math.max(...at) + 600;
    const place = (b: BoatState, s: number): void => {
      const q = rig.spline.sampleAt(0, s, 0, b.sample);
      b.position.set(q.cx, q.y, q.cz);
      b.cursor.branch = 0;
      b.cursor.s = q.s;
      b.cursor.mainS = q.mainS;
    };
    // Held still (frozen boats only float), so the places stay put for the whole delay.
    for (const b of rig.boats) b.frozen = true;
    place(rig.boats[0]!, far);
    place(rig.boats[1]!, secondAt === 'past' ? far + 40 : Math.min(...at) - 300);
    rig.run(Math.ceil((PROP_RESPAWN_DELAY + 1) * 120));
    return [sim.world.destroyed[box]!, sim.world.hazardReadyAt[hz]! - sim.time > HAZARD_SPENT / 2 ? 1 : 0];
  }

  it('never come back by themselves on a client', () => {
    expect(broken(null, 'past')).toEqual([1, 1]);
  });

  it('come back on the host only once every human is past', () => {
    expect(broken([0, 1], 'past')).toEqual([0, 0]);
    expect(broken([0, 1], 'ahead')).toEqual([1, 1]);
    expect(broken([0], 'ahead')).toEqual([0, 0]);
  });
});

// ───────────────────────────── race rules ─────────────────────────────

const seats = (humans: number, authority: boolean): RaceSeat[] =>
  Array.from({ length: 12 }, (_, i) => {
    const rival = RIVALS[Math.max(0, i - humans)]!;
    return {
      boat: i < humans ? 'valkyrie' : rival.boat, livery: 0, gold: false, pilot: i < humans ? `P${i}` : rival.name,
      gridSlot: i, ai: authority && i >= humans ? rival.archetype : null,
    };
  });

/** The race rules with a scripted network: what the tests say the remote boats have done. */
function fakeNet(authority: boolean, humans = 2) {
  const remote = new Map<number, Partial<RacerProgress>>();
  const ids = Array.from({ length: humans }, (_, i) => i);
  const owns = (id: number): boolean => (authority ? id >= humans : id === 0);
  const race: RaceNet = {
    seats: seats(humans, authority),
    localPilot: !authority,
    armsCatastrophes: authority,
    humans: authority ? ids : null,
    owns,
    writeRemoteProgress(progress) {
      for (const [id, values] of remote) Object.assign(progress[id]!, values);
    },
    announcedPosition: (_id, position) => position,
  };
  return { race, remote };
}

function session(net: RaceNet, layout: TrackLayout, laps = 1) {
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TEST_WAVES);
  const bus = new EventBus();
  const seen: GameEvent[] = [];
  bus.onAny((e) => seen.push({ ...e }));
  const race = createRaceSession({
    trackId: 'solaris', mode: 'arcade', playerBoat: 'valkyrie', playerLivery: 0, goldLivery: false, laps,
    checkpointTimer: false, opponents: 11, attract: false, seed: 5,
  }, { layout, spline, water, bus, net });
  race.begin();
  const input = createBoatInput();
  const run = (ticks: number): void => {
    for (let i = 0; i < ticks; i++) race.fixedStep(input, FIXED_DT);
  };
  return { race, run, seen, input };
}

describe('the race session in a network race', () => {
  it('on the host keeps the AI racing after a human finishes, and never finishes by itself', () => {
    const { race: net, remote } = fakeNet(true);
    const { race, run, seen } = session(net, createTestLayout(), 1);
    for (const id of [0, 1]) race.sim.setExternal(id, coasting);
    run(600);
    remote.set(0, { finished: true, finishTime: 1, totalTime: 1, distance: 1e5, lap: 1 });
    const before = race.progress[5]!.distance;
    run(600);
    expect(race.phase).toBe('racing');
    expect(race.progress[5]!.distance).toBeGreaterThan(before + 30);
    expect(race.player.finished).toBe(true);
    expect(seen.filter((e) => e.type === 'finish').map((e) => e.boat)).toEqual([0]);
    const results = race.finishNow();
    expect([race.phase, results.standings.length, results.standings[0]!.boat]).toEqual(['finished', 12, 0]);
    const later = race.progress[5]!.distance;
    run(360);
    expect(race.progress[5]!.distance).toBeGreaterThan(later + 10);
  });

  it('on a client owns only its boat, takes the rest from the network and never arms a catastrophe', () => {
    const layout = createTestLayout();
    layout.catastrophes = [{
      id: 'test', kind: 'bridge', name: 'Test', triggerLap: 1, triggerS: -1e9, impactDelay: 1, x: 0, y: 0, z: 0,
      dirX: 0, dirZ: -1, waves: [],
    }];
    const { race: net, remote } = fakeNet(false);
    const { race, run } = session(net, layout);
    for (let id = 1; id < 12; id++) race.sim.setExternal(id, coasting);
    remote.set(3, { distance: 999 });
    run(700);
    expect(race.sim.world.catastrophes[0]!.phase).toBe(0);
    expect(race.progress[3]!.distance).toBe(999);
    expect(race.progress[3]!.position).toBe(1);
    expect(race.sim.boats[0]!.frozen).toBe(false);
    expect(race.sim.boats[0]!.isPlayer).toBe(true);
    expect(race.phase).toBe('racing');
  });

  it('on the host arms catastrophes', () => {
    const layout = createTestLayout();
    layout.catastrophes = [{
      id: 'test', kind: 'bridge', name: 'Test', triggerLap: 1, triggerS: -1e9, impactDelay: 1, x: 0, y: 0, z: 0,
      dirX: 0, dirZ: -1, waves: [],
    }];
    const { race: net } = fakeNet(true);
    const { race, run } = session(net, layout);
    run(5);
    expect(race.sim.world.catastrophes[0]!.phase).toBe(1);
  });
});

describe('AI pacing with several humans', () => {
  it('uses the nearest human in space for masking and the nearest in race distance for pace', () => {
    const rig = createRig({ boats: ['valkyrie', 'valkyrie', 'kraken'] });
    const [near, ahead, ai] = rig.boats as [BoatState, BoatState, BoatState];
    near.position.set(0, 0, 0);
    ai.position.set(0, 0, -30);
    ahead.position.set(0, 0, -900);
    const progress = [100, 2000, 1900].map((distance, boat) => ({
      boat, lap: 1, distance, lapTime: 0, lapTimes: [], bestLap: 0, totalTime: 0, position: 1, finished: false,
      finishTime: 0, nextCheckpoint: 0,
    }));
    const rubberBand = (humans: number[] | null): number => {
      ai.rubberBandKt = 0;
      const director: IAIDirector = createAIDirector({ sim: rig.sim, layout: rig.layout, spline: rig.spline });
      director.addRacer(ai, 'apexCarver', 1);
      director.setVisibilityProbe(() => false);
      const inputs = rig.boats.map(() => createBoatInput());
      for (let i = 0; i < 360; i++) {
        director.update(inputs, FIXED_DT, { progress, playerId: 0, racing: false, lapCount: 3, time: 0, humans });
      }
      return ai.rubberBandKt;
    };
    // Against boat 0 alone the AI is 1800 m ahead and is slowed; the human 100 m ahead in race distance pulls it on.
    expect(rubberBand(null)).toBeLessThan(-4);
    expect(rubberBand([0, 1])).toBeGreaterThan(2);
    expect(rubberBand([])).toBeLessThan(-4);
  });
});

describe('the seats a session is given', () => {
  it('seat each craft where the host put it', () => {
    const { race: net } = fakeNet(false);
    const { race } = session(net, createTestLayout());
    expect(race.sim.boats.map((b) => b.pilot)).toEqual(net.seats.map((s) => s.pilot));
    expect(race.sim.boats[11]!.spec).toBe(BOAT_BY_ID[net.seats[11]!.boat]);
  });
});
