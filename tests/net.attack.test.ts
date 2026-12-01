/**
 * Attacks that worked against the first version of the room when it was run and attacked, each reproduced here with
 * fake peers and a fake clock. The socket-level ones are in server/test/wsHost.attack.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CLAIM, ClaimBook, ClaimGap, judgeClaim } from '../src/net/room/checks';
import { PositionHistory } from '../src/net/room/history';
import {
  ARRIVALS_TRACKED, ARRIVAL_RATE, ArrivalLimiter, CONNECTION_RATES, ConnectionGate, GATE_LIMITS, RAW_GRACE_MS,
  type GateEntry,
} from '../src/net/room/limits';
import { PEER_LOG_RATE, PENDING_LINKS_MAX } from '../src/net/room/Room';
import { CODE, createHarness, fxKind, fxPacket, startRace, type Client, type Harness, type Race } from './net.room.harness';

const harnesses: Harness[] = [];
const make = (): Harness => {
  const h = createHarness();
  harnesses.push(h);
  return h;
};
afterEach(() => {
  for (const h of harnesses.splice(0)) for (const p of h.peers) expect(p.invalid).toEqual([]);
});

/** The claims of `slot` that reached the other players. */
const relayed = (r: Race, slot: number) => r.host.peer.all('claim').filter((c) => c.slot === slot);

describe('one claim per item per 5 s, however the ticks are chosen', () => {
  it('alternating two ticks 700 apart does not take the same item again and again', () => {
    const r = startRace(1, make());
    const [host, cheat] = [r.drivers[0]!, r.drivers[1]!];
    // Drive to the first pickup (x = 100) and sit on it for long enough that old and new ticks are both near it.
    const arrive = 480 + Math.ceil(((100 - cheat.x) * 120) / 100);
    r.drive(arrive, 100, [cheat, host]);
    r.drive(arrive + 1200, 0, [cheat, host], 30);
    const now = cheat.tick;
    for (let i = 0; i < 30; i++) {
      cheat.claim('pickup', 0, now - 5 + (i % 4));
      cheat.claim('pickup', 0, now - 705 + (i % 4));
    }
    expect(relayed(r, cheat.slot)).toHaveLength(1);
    expect(r.authority.claims.filter((c) => c[0] === cheat.slot)).toHaveLength(1);
    // The item is claimable again once 5 s of race time have really passed.
    r.drive(now + CLAIM.repeatTicks, 0, [cheat, host], 30);
    cheat.claim('pickup', 0);
    expect(relayed(r, cheat.slot)).toHaveLength(2);
    expect(host.client.peer.closed).toBeNull();
  });

  it('accepted claims of an item only move forward, with other items unaffected', () => {
    const book = new ClaimBook();
    book.mark('hazard', 2, 5000);
    for (const tick of [5000 - CLAIM.repeatTicks, 5000 - 5 * CLAIM.repeatTicks, 480, 5000 + CLAIM.repeatTicks - 1]) {
      expect(book.repeats('hazard', 2, tick), String(tick)).toBe(true);
    }
    expect(book.repeats('hazard', 2, 5000 + CLAIM.repeatTicks)).toBe(false);
    expect(book.repeats('hazard', 4, 480)).toBe(false);
  });
});

describe('the drivable-path rule inside gaps in the states', () => {
  /** Alternates claims between the middles of two gaps, always asking for items far apart. */
  it('cannot be restarted by alternating between two gaps', () => {
    const r = startRace(1, make());
    const [host, cheat] = [r.drivers[0]!, r.drivers[1]!];
    const [a, b, c] = [500, 2000, 3500];
    for (const tick of [a, b, c]) {
      r.goTo(tick);
      host.tick = tick;
      host.state();
      cheat.tick = tick;
      cheat.state();
    }
    const first = a + 750;
    const second = b + 750;
    // Pickup i sits at x = 100 + 100 i: every one is within reach of both ends of both gaps.
    [0, 9, 1, 8, 2, 7, 3, 6, 4, 5].forEach((item, n) => cheat.claim('pickup', item, n % 2 === 0 ? first : second));
    const taken = relayed(r, cheat.slot);
    // At one instant a path is only 120 m of slack long: two neighbouring items at most in each gap.
    for (const tick of [first, second]) expect(taken.filter((x) => x.tick === tick).length).toBeLessThanOrEqual(2);
    expect(taken.length).toBeLessThanOrEqual(4);
    expect(taken.length).toBeGreaterThanOrEqual(2);
  });

  /** Straight along x at 100 m/s, with states only at the given ticks. */
  const sparse = (ticks: number[]): PositionHistory => {
    const history = new PositionHistory();
    history.start(0, 0, 0, 0);
    for (const tick of ticks) {
      const x = ((tick - 480) * 100) / 120;
      history.add({ tick, x, y: 0, z: 0, distance: x, flags: 0 });
    }
    return history;
  };
  const along = (tick: number) => ({ x: ((tick - 480) * 100) / 120, y: 0, z: 0 });

  it('still accepts an honest replay across two separate drops, in the order the claims happened', () => {
    const history = sparse([600, 2400, 2520, 4300]);
    const gap = new ClaimGap();
    for (const tick of [900, 900, 1300, 1900, 2100, 2900, 3300, 4000]) {
      expect(judgeClaim(history, gap, along(tick), tick), String(tick)).toBe('accept');
    }
    // Going back to the first gap after the second is what only an alternating cheat does.
    expect(judgeClaim(history, gap, along(1500), 1500)).toBe('refuse');
  });

  it('keeps the same path when the older state it started from has been forgotten', () => {
    const gap = new ClaimGap();
    const start = { tick: 1000, x: 0, y: 0, z: 0, distance: 0, flags: 0 };
    expect(gap.extend(start, { x: 500, y: 0, z: 0 }, 1600)).toBe(true);
    // The history now answers with an earlier state: still the same gap, so the path carries on from the last claim.
    const older = { ...start, tick: 900, x: -100 };
    expect(gap.extend(older, { x: -100, y: 0, z: 0 }, 1600)).toBe(false);
    expect(gap.extend(older, { x: 550, y: 0, z: 0 }, 1600)).toBe(true);
  });

  it('is not moved on by a claim it refuses', () => {
    const gap = new ClaimGap();
    const at = (tick: number, x = 0) => ({ tick, x, y: 0, z: 0, distance: x, flags: 0 });
    expect(gap.extend(at(1000), { x: 10, y: 0, z: 0 }, 1200)).toBe(true);
    expect(gap.extend(at(3000), { x: 19_000, y: 0, z: 0 }, 3200)).toBe(false);
    expect(gap.extend(at(1000), { x: 60, y: 0, z: 0 }, 1300)).toBe(true);
  });
});

describe('pushing a newcomer out of the pool of pending connections', () => {
  it('takes more newer connections than the old limits did, not just the very next one', () => {
    const gate = new ConnectionGate();
    // Attackers, one address each, keep the pool full of upgraded sockets that never log in.
    for (let i = 0; i < GATE_LIMITS.pendingOutside; i++) gate.upgraded(gate.admit(`a${i}`, 'remote', 0).entry!);
    const friend: GateEntry = gate.admit('friend', 'remote', 10).entry!;
    // Each further arrival from an attacking address takes the OLDEST place, not the friend's bare socket.
    for (let i = 0; i < GATE_LIMITS.pendingOutside - 1; i++) {
      gate.upgraded(gate.admit(`b${i}`, 'remote', 10 + i).entry!);
      expect(gate.has(friend), `after ${i + 1} newer connections`).toBe(true);
    }
    expect(GATE_LIMITS.pendingOutside).toBeGreaterThanOrEqual(24);
  });

  it('only after the grace is an idle bare socket the first to go', () => {
    const gate = new ConnectionGate();
    for (let i = 0; i < GATE_LIMITS.pendingOutside - 1; i++) gate.upgraded(gate.admit(`a${i}`, 'remote', 0).entry!);
    const idle = gate.admit('idle', 'remote', 0).entry!;
    expect(gate.admit('x', 'remote', RAW_GRACE_MS - 1).evicted).not.toContain(idle);
    expect(gate.admit('y', 'remote', RAW_GRACE_MS).evicted).toEqual([idle]);
  });

  it('keeps the room’s own backstop above what the gate lets through', () => {
    expect(PENDING_LINKS_MAX).toBeGreaterThan(GATE_LIMITS.pendingOutside + GATE_LIMITS.pendingLoopback);
  });

  it('limits how fast one address may open connections: a burst, then the rate', () => {
    const arrivals = new ArrivalLimiter();
    const [rate, burst] = ARRIVAL_RATE;
    let allowed = 0;
    for (let i = 0; i < 1000; i++) if (arrivals.allow('fast', 0)) allowed++;
    expect(allowed).toBe(burst);
    allowed = 0;
    for (let ms = 1; ms <= 10_000; ms++) if (arrivals.allow('fast', ms)) allowed++;
    expect(allowed).toBeLessThanOrEqual(rate * 10 + 1);
    expect(allowed).toBeGreaterThanOrEqual(rate * 10 - 1);
    expect(arrivals.allow('someone else', 10_000)).toBe(true);
  });

  it('remembers a bounded number of addresses, forgetting the longest unseen', () => {
    const arrivals = new ArrivalLimiter([1, 1]);
    for (let i = 0; i < 20 * ARRIVALS_TRACKED; i++) arrivals.allow(`k${i}`, 0);
    expect(arrivals.size).toBe(ARRIVALS_TRACKED);
    const small = new ArrivalLimiter([1, 1], 2);
    expect([small.allow('a', 0), small.allow('b', 0), small.allow('a', 0), small.allow('c', 0)])
      .toEqual([true, true, false, true]);
    expect(small.allow('a', 0)).toBe(false); // still remembered: 'b' was the one forgotten
  });
});

describe('resuming does not buy a fresh rate allowance', () => {
  const [rate, burst] = CONNECTION_RATES.fx;

  it('reconnecting over and over sends no more effects than staying connected', () => {
    const r = startRace(1, make());
    const cheat = r.drivers[1]!;
    r.goTo(600);
    const at = { kind: fxKind('slam'), tick: 600, x: cheat.x, y: 0, z: cheat.z, value: 1 };
    let client: Client = cheat.client;
    const { token } = client;
    const started = r.h.now();
    for (let session = 0; session < 40; session++) {
      for (let packet = 0; packet < 5; packet++) {
        client.binary(fxPacket(r.raceId, Array.from({ length: 16 }, () => at)));
      }
      expect(client.peer.closed).toBeNull();
      client.link.gone();
      r.h.advance(25);
      client = r.h.connect().hello({ resume: token, keepRace: true });
      expect(client.welcome.raceId).toBe(r.raceId);
    }
    const seconds = (r.h.now() - started) / 1000;
    expect(r.host.peer.effects().length).toBeGreaterThanOrEqual(burst);
    expect(r.host.peer.effects().length).toBeLessThanOrEqual(burst + rate * seconds + 1);
  });

  it('refills while a player is away, so an honest reconnect has its full allowance', () => {
    const r = startRace(1, make());
    const friend = r.drivers[1]!;
    r.goTo(600);
    const fx = () => fxPacket(r.raceId, Array.from({ length: 16 }, () => (
      { kind: fxKind('slam'), tick: r.drivers[1]!.tick, x: friend.x, y: 0, z: friend.z, value: 1 }
    )));
    friend.tick = 600;
    for (let packet = 0; packet < 5; packet++) friend.client.binary(fx());
    const before = r.host.peer.effects().length;
    expect(before).toBe(burst);
    const { token } = friend.client;
    friend.client.link.gone();
    r.h.advance(5000);
    friend.tick = 1200;
    const back = r.h.connect().hello({ resume: token, keepRace: true });
    for (let packet = 0; packet < 5; packet++) back.binary(fx());
    expect(r.host.peer.effects().length - before).toBe(burst);
  });
});

describe('flooding the host’s console', () => {
  const playerLines = (h: Harness) => h.logs.filter((l) => /Spammer|blocked/.test(l));

  it('writes a bounded number of lines however often a player joins and leaves', () => {
    const h = make();
    for (let i = 0; i < 600; i++) {
      h.connect().hello({ code: CODE, name: 'Spammer' }).send({ t: 'leave' });
    }
    expect(playerLines(h).length).toBeLessThanOrEqual(PEER_LOG_RATE[1]);
    // Later lines get through again, and say how many were left out.
    h.advance(10_000);
    h.guest('Spammer');
    expect(h.logs.at(-2)).toMatch(/^\(\d+ lines about players were not shown\)$/);
    expect(h.logs.at(-1)).toBe('Spammer joined');
    const left = Number(/\d+/.exec(h.logs.at(-2)!)![0]);
    expect(left + playerLines(h).length).toBe(1201);
  });

  it('counts blocked-address lines too, and never holds back the race’s own lines', () => {
    const h = make();
    for (let i = 0; i < 100; i++) {
      for (let n = 0; n < 5; n++) h.connect(`203.0.113.${i}`).hello({ code: 'ZZZZZZZZ' });
    }
    expect(playerLines(h).length).toBeLessThanOrEqual(PEER_LOG_RATE[1]);
    // A fresh harness cannot be used here: the same room, its allowance spent, must still report the race.
    const host = h.host();
    host.send({ t: 'start' });
    host.send({ t: 'loaded', raceId: host.peer.last('load')!.setup.raceId });
    expect(h.logs.some((l) => /race \d+: loading/.test(l))).toBe(true);
    expect(h.logs.some((l) => /race \d+: started/.test(l))).toBe(true);
  });
});
