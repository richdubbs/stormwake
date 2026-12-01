/**
 * Whole online races through the real host room and race authority (see net.sync.harness.ts): two players and ten AI.
 * What is checked is what would break an evening: the host accepting what the clients send, both screens agreeing on
 * results, world state and catastrophes, and the proxies staying close to the real boats.
 */
import { describe, expect, it } from 'vitest';
import type { PlayableTrackId } from '../src/core/types';
import type { NetSimulation } from '../src/net/contracts';
import { HAZARD_SPENT } from '../src/physics/world/hazards';
import { createNetWorld, type NetPlayer } from './net.sync.harness';

const quantile = (values: number[], q: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
};

function race(track: PlayableTrackId, laps: number, delayMs: number, jitterMs: number) {
  const net = createNetWorld({ delayMs, jitterMs });
  const host = net.player('Hosty', true, 0);
  const guest = net.player('Friend', false, 123_456);
  net.startRace(track, laps, host, guest);
  const players: NetPlayer[] = [host, guest];
  // Each player's own boat at every tick, to measure the other's proxy of it against.
  const own = players.map(() => new Map<number, [number, number, number]>());
  const errors: number[] = [];
  const impacts = new Map<string, number>();
  const seenTick = [0, 0];
  // Respawns: when each prop came back, per screen (index 2 is the host's authority), in sim seconds.
  const returns: Map<string, number>[] = [new Map(), new Map(), new Map()];
  const used: Uint8Array[] = [];
  const watchProps = (k: number, sim: NetSimulation): void => {
    const world = sim.world;
    const n = world.destroyed.length;
    const before = (used[k] ??= new Uint8Array(n + world.hazardReadyAt.length));
    for (let i = 0; i < before.length; i++) {
      const now = i < n
        ? (world.destroyed[i] === 1 && !sim.isProvisionalBreak(i) ? 1 : 0)
        : (world.hazardReadyAt[i - n]! - sim.time >= HAZARD_SPENT / 2 ? 1 : 0);
      // A provisional break that is undone is not a respawn: only confirmed ones are watched.
      if (before[i] === 1 && now === 0) returns[k]!.set(i < n ? `barricade ${i}` : `drum ${i - n}`, sim.time);
      before[i] = now;
    }
  };
  const sample = (): void => {
    const authority = net.authorities[0];
    if (authority && authority.peer.tick > 0) watchProps(2, authority.peer.sim);
    players.forEach((p, k) => {
      const peer = p.peer;
      if (!peer || peer.tick === seenTick[k]) return;
      seenTick[k] = peer.tick;
      watchProps(k, peer.sim);
      const b = peer.sim.boats[0]!;
      own[k]!.set(peer.tick, [b.position.x, b.position.y, b.position.z]);
      const other = players[1 - k]!;
      const truth = own[1 - k]!.get(peer.tick);
      if (truth && other.slot >= 0 && peer.tick > 600 && !b.finished) {
        const proxy = peer.sim.boats[peer.localOf(other.slot)]!;
        errors.push(Math.hypot(proxy.position.x - truth[0], proxy.position.z - truth[2]));
      }
      peer.sim.world.catastrophes.forEach((c, i) => {
        if (c.phase === 2 && !impacts.has(`${k}:${i}`)) impacts.set(`${k}:${i}`, Math.round(c.impactAt * 1e6));
      });
    });
  };
  // Until both screens have the official results.
  for (let s = 0; s < 640 && !(host.results && guest.results); s++) net.run(1000, sample);
  return { net, players, errors, impacts, returns, sample };
}

/** Let the boats coast to rest so every claim and ledger arrives, then compare each screen's course with the host's. */
function worldsAgree(net: ReturnType<typeof createNetWorld>, players: NetPlayer[]): string[] {
  for (const p of players) p.driving = false;
  net.run(9000);
  const authority = net.authorities[0]!.peer.sim;
  const out: string[] = [];
  const spent = (ready: number, time: number): boolean => ready - time >= HAZARD_SPENT / 2;
  for (const p of players) {
    const sim = p.peer!.sim;
    authority.world.destroyed.forEach((d, i) => {
      if (!authority.isProvisionalBreak(i) && !sim.isProvisionalBreak(i) && sim.world.destroyed[i] !== d) {
        out.push(`${p.name}: barricade ${i} is ${sim.world.destroyed[i]} but the host has ${d}`);
      }
    });
    authority.world.hazardReadyAt.forEach((ready, i) => {
      if (spent(ready, authority.time) !== spent(sim.world.hazardReadyAt[i]!, sim.time)) {
        out.push(`${p.name}: hazard ${i} disagrees`);
      }
    });
    authority.world.pickupReadyAt.forEach((ready, i) => {
      const mine = sim.world.pickupReadyAt[i]!;
      // Canisters still cooling down on the host must be cooling down here, until the same moment.
      if (ready > authority.time + 2 && Math.abs(mine - ready) > 0.02) {
        out.push(`${p.name}: canister ${i} returns at ${mine.toFixed(2)}, the host says ${ready.toFixed(2)}`);
      }
    });
    authority.world.catastrophes.forEach((c, i) => {
      const mine = sim.world.catastrophes[i]!;
      if (mine.phase !== c.phase || mine.impactAt !== c.impactAt) out.push(`${p.name}: catastrophe ${i} differs`);
    });
  }
  return out;
}

describe.each([
  ['solaris' as const, 2, 35, 10],
  ['ironvale' as const, 2, 90, 25],
  // The beat-locked course: bass ramps and the travelling swell follow sim time, and The Drop lands on lap 2.
  ['synesthesia' as const, 2, 60, 20],
])('an online race on %s (%i laps, %i ms each way)', (track, laps, delay, jitter) => {
  it('runs to agreed results with the host accepting what both players send', { timeout: 240_000 }, () => {
    const { net, players, errors, impacts, returns, sample } = race(track, laps, delay, jitter);
    const [host, guest] = players as [NetPlayer, NetPlayer];
    expect([host.serverCloses, guest.serverCloses, host.ended, guest.ended]).toEqual([[], [], [], []]);
    expect([host.aborted, guest.aborted]).toEqual([[], []]);
    expect(host.results).not.toBeNull();
    expect(guest.results).toEqual(host.results);
    const logs = net.h.logs.join('\n');
    expect(logs).not.toMatch(/invalid|refused|bad packet|failed|timeout|retired/);

    // Both players finished with their own times, and every AI finished or has an estimate.
    for (const p of players) {
      const row = host.results!.find((r) => r.slot === p.slot)!;
      const mine = p.peer!.session.progress[0]!;
      expect(mine.finished).toBe(true);
      expect(row.time).toBeCloseTo(mine.finishTime, 6);
      const results = p.peer!.officialResults(p.results!);
      expect(results.standings).toHaveLength(12);
      expect(results.standings.filter((s) => s.isPlayer).map((s) => s.boat)).toEqual([0]);
      expect(results.position).toBe(row.position);
    }
    expect(host.results!.filter((r) => r.time > 0).length).toBeGreaterThanOrEqual(10);

    // The host's checks dropped no state and (nearly) no claim.
    for (const p of players) {
      const got = net.received.states.get(p.slot) ?? 0;
      expect(got).toBeGreaterThan(p.statesAtResults - 40); // the last few were still in flight
      expect(got).toBeLessThanOrEqual(p.sent.states);
    }
    const claimed = players.reduce((n, p) => n + p.sent.claims.length, 0);
    const accepted = net.received.claims.length;
    expect(claimed).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThanOrEqual(claimed - 2);

    const p50 = quantile(errors, 0.5);
    const p95 = quantile(errors, 0.95);
    const worlds = worldsAgree(net, players);
    sample();
    process.stdout.write(
      `[net e2e ${track}] claims ${accepted}/${claimed}; rival proxy error p50 ${p50.toFixed(2)} m p95 `
      + `${p95.toFixed(2)} m; bumps ${host.sent.bumps}+${guest.sent.bumps}, smashes `
      + `${host.sent.smashes}+${guest.sent.smashes}; bumps applied/felt `
      + `${[...players.map((p) => p.peer!), net.authorities[0]!.peer].map((p) => `${p.contactCounts.bumpApplied}/${p.contactCounts.bumpFelt}`).join(' ')}; snaps `
      + `${players.map((p) => p.peer!.proxy(p.peer!.localOf(players[1 - players.indexOf(p)]!.slot))!.snaps)}\n`,
    );
    expect(worlds).toEqual([]);
    // Whatever the host brought back came back on both screens too, within a ledger and the trip.
    const lags: number[] = [];
    for (const [prop, at] of returns[2]!) {
      for (const k of [0, 1]) {
        const mine = returns[k]!.get(prop);
        expect(mine, `${prop} on screen ${k}`).toBeDefined();
        lags.push(mine! - at);
      }
    }
    process.stdout.write(
      `[net e2e ${track}] props the host brought back: ${returns[2]!.size}; a screen followed within `
      + `${lags.length ? Math.max(...lags).toFixed(2) : '-'} s
`,
    );
    for (const lag of lags) expect(lag).toBeLessThan(2);
    expect(p50).toBeLessThan(1.5);
    expect(p95).toBeLessThan(6);

    // Catastrophes impacted at the very same sim time on both screens.
    const cats = host.peer!.sim.world.catastrophes;
    expect(cats.some((c) => c.phase === 2)).toBe(true);
    cats.forEach((c, i) => {
      if (c.phase === 2) {
        expect(guest.peer!.sim.world.catastrophes[i]!.impactAt).toBe(c.impactAt);
        expect(impacts.get(`1:${i}`)).toBe(impacts.get(`0:${i}`));
      }
    });

    // Each screen heard every other boat's finish once.
    for (const p of players) {
      const finishes = p.presented.filter((e) => e.type === 'finish').map((e) => e.boat);
      expect(new Set(finishes).size).toBe(finishes.length);
      expect(finishes.length).toBeGreaterThanOrEqual(10);
    }
  });
});

describe('an online race with a dropped connection', () => {
  it('lets the friend back in, and the course heals', { timeout: 240_000 }, () => {
    const net = createNetWorld({ delayMs: 50, jitterMs: 10 });
    const host = net.player('Hosty', true, 0);
    const guest = net.player('Friend', false, 5000);
    net.startRace('ironvale', 1, host, guest);
    // Half a minute in, the friend's connection is gone for eight seconds, while both keep driving.
    net.run(30_000);
    const tickAtDrop = guest.peer!.tick;
    guest.drop(8000);
    let lostSeen = false;
    net.run(8000, () => {
      if (host.peer!.status(guest.slot) === 'lost') lostSeen = true;
    });
    net.run(6000);
    expect(lostSeen).toBe(true);
    expect(guest.peer!.tick).toBeGreaterThan(tickAtDrop + 12 * 120); // it never stopped simulating
    expect(host.peer!.status(guest.slot)).toBe('ok');
    expect(guest.links).toContain('reconnecting');
    expect(guest.links.at(-1)).toBe('ok');
    for (let s = 0; s < 400 && !(host.results && guest.results); s++) net.run(1000);
    expect([guest.ended, guest.aborted, host.aborted]).toEqual([[], [], []]);
    expect(host.results).not.toBeNull();
    expect(guest.results).toEqual(host.results);
    expect(host.results!.find((r) => r.slot === guest.slot)!.time).toBeGreaterThan(0);
    expect(net.h.logs.join('\n')).not.toMatch(/invalid|bad packet|failed|retired/);
    expect(worldsAgree(net, [host, guest])).toEqual([]);
  });
});
