/** The server's plausibility rules, including the attacks the protocol review found in the written spec. */
import { describe, expect, it } from 'vitest';
import { FLAG, REC } from '../src/net/protocol/wire';
import {
  CLAIM, CONTACT, ClaimBook, ClaimGap, MOVE, SlotTracker, TOP_SPEED, claimTickAllowed, judgeClaim, judgeContact,
  judgeFinish, type StateFault,
} from '../src/net/room/checks';
import { PositionHistory, RECENT_STATES, SLOW_STATES } from '../src/net/room/history';
import { stateRecord, tickAt, type StateFields } from './net.room.harness';

const GRID = { x: 0, y: 0, z: 0, distance: 0 };
const BRANCHES = 3;
type Fields = Omit<StateFields, 'raceId' | 'x'> & { x?: number };

const send = (t: SlotTracker, f: Fields, serverTick = f.tick): StateFault | null =>
  t.accept(stateRecord({ x: 0, distance: 0, ...f, raceId: 1 }), serverTick, BRANCHES);

/**
 * A cheat that, at every record, claims the most the server will take. `rate` is records per second; `make` builds the
 * record for a step of `size` metres. Returns what it had reached after `secondsFromGo`.
 */
function greedy(
  rate: number, secondsFromGo: number, make: (size: number, tick: number, reached: number, n: number) => Fields,
): number {
  const tracker = new SlotTracker(GRID);
  let reached = 0;
  const records = Math.floor(rate * secondsFromGo);
  for (let n = 1; n <= records; n++) {
    const tick = 480 + Math.round((n * 120) / rate);
    // Try the biggest steps first: a refused record changes nothing, so trying costs the cheat nothing.
    for (const size of [2000, 800, 400, 160, 80, 60, 40, 30, 20, 15, 12, 10, 8, 6, 5, 4, 3, 2.5, 2, 1.5, 1, 0.5, 0.2, 0]) {
      if (send(tracker, make(size, tick, reached, n)) === null) {
        reached += size;
        break;
      }
    }
  }
  return reached;
}

describe('state checks add up over time, not per record', () => {
  it('movement: one slack in all, whatever the record rate', () => {
    for (const rate of [30, 60, 90, 120]) {
      const reached = greedy(rate, 10, (size, tick, x) => ({ tick, x: x + size }));
      expect(reached, `${rate}/s`).toBeLessThanOrEqual(TOP_SPEED * 10 + MOVE.pathSlack + 0.01);
      expect(reached, `${rate}/s`).toBeGreaterThan(TOP_SPEED * 10 * 0.9);
    }
  });

  it('race distance: no faster than the top speed plus one allowance for shortcuts', () => {
    for (const seconds of [1, 5, 20, 60]) {
      const reached = greedy(90, seconds, (size, tick, d) => ({ tick, distance: d + size }));
      expect(reached).toBeLessThanOrEqual(Math.min(350 * seconds + MOVE.distanceSlack, 175 * seconds + MOVE.sustainedSlack) + 0.01);
    }
  });

  it('a full 3 lap race cannot be covered in much less than its length at top speed', () => {
    // The review's model of the written spec covered Solaris' 3 laps in 2.2 s.
    const total = 3 * 4152;
    const floor = (total - MOVE.sustainedSlack) / TOP_SPEED;
    expect(greedy(90, floor - 1, (size, tick, d) => ({ tick, distance: d + size }))).toBeLessThan(total);
  });

  it('teleporting adds only a small, slowly refilled allowance', () => {
    let teleport = 0;
    let accepted = 0;
    const tracker = new SlotTracker(GRID);
    let x = 0;
    for (let n = 1; n <= 1200; n++) {
      const tick = 480 + n;
      for (const size of [4000, 1000, 300, 150, 100, 60, 30, 10, 3, 1.4, 1, 0]) {
        // Jump with a new teleport count whenever it is allowed, else move normally.
        if (send(tracker, { tick, x: x + size, teleport: teleport + 1 }) === null) {
          teleport++;
          x += size;
          accepted++;
          break;
        }
        if (send(tracker, { tick, x: x + size, teleport }) === null) {
          x += size;
          break;
        }
      }
    }
    expect(x).toBeLessThanOrEqual((TOP_SPEED + MOVE.jumpRate) * 10 + MOVE.pathSlack + MOVE.jumpSlack + 0.01);
    expect(accepted).toBeLessThanOrEqual(MOVE.teleports * 5 + MOVE.teleports);
  });

  it('allows at most 4 teleports in any 2 s', () => {
    const tracker = new SlotTracker(GRID);
    for (let i = 1; i <= 4; i++) expect(send(tracker, { tick: 480 + i * 10, teleport: i })).toBeNull();
    expect(send(tracker, { tick: 560, teleport: 5 })).toBe('teleports');
    expect(send(tracker, { tick: 490 + MOVE.teleportTicks - 1, teleport: 5 })).toBe('teleports');
    expect(send(tracker, { tick: 490 + MOVE.teleportTicks, teleport: 5 })).toBeNull();
  });

  it('keeps distance capped across a teleport', () => {
    const tracker = new SlotTracker(GRID);
    expect(send(tracker, { tick: 600, distance: 50 })).toBeNull();
    expect(send(tracker, { tick: 602, teleport: 1, distance: 3000 })).toBe('distance');
    expect(send(tracker, { tick: 602, teleport: 1, distance: 50, x: 100 })).toBeNull();
  });

  it('checks even the first record, against the grid', () => {
    const t = new SlotTracker({ x: 90, y: 2, z: -4, distance: 90 });
    expect(send(t, { tick: 481, x: 3000, z: -4, distance: 90 })).toBe('speed');
    expect(send(t, { tick: 481, x: 90, z: -4, distance: 100000 })).toBe('distance');
    expect(send(t, { tick: 2, x: 120, z: -4, distance: 90 })).toBe('start');
    expect(send(t, { tick: 2, x: 90, y: 60, z: -4, distance: 90 })).toBe('start');
    // The real water height differs from the track's base height, which must not count as movement.
    expect(send(t, { tick: 700, x: 90, y: 14, z: -4, distance: 90 })).toBeNull();
  });

  it('holds boats on the grid until GO and gives no credit for the countdown', () => {
    const t = new SlotTracker(GRID);
    for (let tick = 2; tick <= 480; tick += 2) {
      // Bobbing on the swell for four seconds must not use up the slack.
      expect(send(t, { tick, y: Math.sin(tick / 20) * 1.5, x: tick % 4 === 0 ? 0.3 : 0 })).toBeNull();
    }
    expect(send(t, { tick: 482, x: 400 })).toBe('speed');
    expect(send(t, { tick: 482, x: 2, distance: 2 })).toBeNull();
  });

  it('wants increasing ticks that are not ahead of the server, and a branch the course has', () => {
    const t = new SlotTracker(GRID);
    expect(send(t, { tick: 600 })).toBeNull();
    expect(send(t, { tick: 600 })).toBe('order');
    expect(send(t, { tick: 599 })).toBe('order');
    expect(send(t, { tick: 1061 }, 1000)).toBe('future');
    expect(send(t, { tick: 1060 }, 1000)).toBeNull();
    expect(send(t, { tick: 1062, branch: BRANCHES })).toBe('branch');
  });

  it('lets an honest boat carry on after a long gap, and recovers by itself after a refusal', () => {
    const t = new SlotTracker(GRID);
    expect(send(t, { tick: 600, x: 20, distance: 20 })).toBeNull();
    expect(send(t, { tick: 1200, x: 520, distance: 520 })).toBeNull(); // 100 m/s over a 5 s gap
    expect(send(t, { tick: 1202, x: 900, distance: 900 })).toBe('speed');
    expect(send(t, { tick: 1204, x: 524, distance: 524 })).toBeNull();
  });

  it('accepts small steps back but not a distance far below the best reached', () => {
    const t = new SlotTracker(GRID);
    expect(send(t, { tick: 960, x: 300, distance: 300 })).toBeNull();
    expect(send(t, { tick: 962, x: 299, distance: 250 })).toBeNull();
    expect(send(t, { tick: 964, x: 298, distance: 200 })).toBe('distance');
    // Going back and forth gains nothing: only new ground counts against the allowance.
    expect(send(t, { tick: 966, x: 299, distance: 300 })).toBeNull();
  });
});

describe('position history', () => {
  it('stays the same size and a fast sender cannot push out the recent past', () => {
    const h = new PositionHistory();
    for (let tick = 1; tick <= 100_000; tick++) h.add({ tick, x: tick, y: 0, z: 0, distance: tick, flags: 0 });
    // 150 states two ticks apart, and 72 a second apart.
    expect(h.before(100_000 - 2 * (RECENT_STATES - 2)).x).toBeCloseTo(100_000 - 2 * (RECENT_STATES - 2), -1);
    const oldest = 100_000 - 120 * (SLOW_STATES - 2);
    expect(Math.abs(h.before(oldest).tick - oldest)).toBeLessThanOrEqual(120);
    expect(h.latest().tick).toBe(100_000);
    expect(h.after(100_001)).toBeNull();
  });
});

/** A boat driving along +x at 100 m/s from the origin at GO, its states accepted every `every` ticks. */
function driven(toTick: number, every = 4, z = 0, flags = 0): SlotTracker {
  const t = new SlotTracker({ x: 0, y: 0, z, distance: 0 });
  for (let tick = 480; tick <= toTick; tick += every) {
    const x = ((tick - 480) * 100) / 120;
    expect(send(t, { tick, x, z, distance: x, flags })).toBeNull();
  }
  return t;
}
const at = (x: number, z = 0) => ({ x, y: 0, z });
const xAt = (tick: number): number => ((tick - 480) * 100) / 120;

describe('claims are compared with where the claimant was at that tick', () => {
  const history = driven(480 + 7200).history; // 60 s, 6 km
  const now = 480 + 7200;

  it('accepts an item beside the boat and refuses a far one', () => {
    expect(judgeClaim(history, new ClaimGap(), at(xAt(now), 20), now)).toBe('accept');
    expect(judgeClaim(history, new ClaimGap(), at(xAt(now) + 200), now)).toBe('refuse');
  });

  it('an old tick buys no extra reach: 60 s ago still means the position of 60 s ago', () => {
    // The written rule (60 m + 175 x gap) would reach 10560 m here.
    for (const age of [600, 2400, 4800, 7000]) {
      const tick = now - age;
      expect(judgeClaim(history, new ClaimGap(), at(xAt(tick)), tick), `age ${age}`).toBe('accept');
      expect(judgeClaim(history, new ClaimGap(), at(xAt(tick) + 200), tick), `age ${age}`).toBe('refuse');
      expect(judgeClaim(history, new ClaimGap(), at(xAt(now)), tick), `age ${age}`).toBe('refuse');
    }
  });

  it('counts no driving time before GO, so a gap that starts on the grid buys no extra reach', () => {
    const t = new SlotTracker(GRID);
    // First states 2 s after GO, 100 m on: the gap runs from the grid pose at tick 0.
    expect(send(t, { tick: 720, x: 100, distance: 100 })).toBeNull();
    expect(judgeClaim(t.history, new ClaimGap(), at(500), 600)).toBe('refuse');
    expect(judgeClaim(t.history, new ClaimGap(), at(50), 600)).toBe('accept');
  });

  it('has a tick window', () => {
    expect(claimTickAllowed(now - CLAIM.maxAgeTicks, now)).toBe(true);
    expect(claimTickAllowed(now - CLAIM.maxAgeTicks - 1, now)).toBe(false);
    expect(claimTickAllowed(now + 60, now)).toBe(true);
    expect(claimTickAllowed(now + 61, now)).toBe(false);
    expect(claimTickAllowed(479, 600)).toBe(false); // nothing is touched before GO
  });

  it('waits when the states have not reached the claim yet', () => {
    const h = driven(960).history;
    expect(judgeClaim(h, new ClaimGap(), at(5000), 2000)).toBe('wait');
  });

  it('inside a gap in the states requires reach from both ends and a drivable order', () => {
    const t = driven(960);
    // 10 s without states, then one from further on.
    expect(send(t, { tick: 2160, x: xAt(2160), distance: xAt(2160) })).toBeNull();
    const gap = new ClaimGap();
    expect(judgeClaim(t.history, gap, at(xAt(1400)), 1400)).toBe('accept');
    expect(judgeClaim(t.history, gap, at(xAt(1500)), 1500)).toBe('accept');
    // Reachable from both ends on its own, but not from the previous claim in the time between.
    expect(judgeClaim(t.history, gap, at(xAt(1500), 400), 1501)).toBe('refuse');
    // Going back in time would let the same seconds be spent twice.
    expect(judgeClaim(t.history, gap, at(xAt(1450)), 1450)).toBe('refuse');
    // Unreachable from the far end.
    expect(judgeClaim(t.history, gap, at(xAt(960) - 900), 1900)).toBe('refuse');
  });

  it('two far apart items cannot both be taken at one moment inside a gap', () => {
    const t = driven(960);
    expect(send(t, { tick: 2160, x: xAt(2160), distance: xAt(2160) })).toBeNull();
    const gap = new ClaimGap();
    const middle = xAt(1560);
    expect(judgeClaim(t.history, gap, at(middle, 300), 1560)).toBe('accept');
    expect(judgeClaim(t.history, gap, at(middle, -300), 1560)).toBe('refuse');
  });

  it('keeps bounded books and refuses repeats', () => {
    const book = new ClaimBook();
    book.mark('pickup', 3, 1000);
    expect(book.repeats('pickup', 3, 1000 + CLAIM.repeatTicks - 1)).toBe(true);
    expect(book.repeats('pickup', 3, 1000 + CLAIM.repeatTicks)).toBe(false);
    expect(book.repeats('break', 3, 1000)).toBe(false);
    for (let i = 0; i < 1000; i++) book.wait({ kind: 'break', index: i % 256, tick: i, expiresAt: 1 });
    expect(book.waiting.length).toBe(CLAIM.waitingMax);
  });
});

describe('smash and bump claims need both boats at the point, at that time', () => {
  const now = 1440;
  const sender = driven(now, 4, 0, FLAG.AEGIS).history;
  const target = driven(now, 4, 4).history;
  const judge = (
    point: { x: number; y: number; z: number; tick: number }, smash = false, a = sender, b = target, serverTick = now,
  ) => judgeContact(a, b, point, serverTick, smash);
  const here = { ...at(xAt(now), 2), tick: now };

  it('accepts a real contact', () => {
    expect(judge(here)).toBeNull();
    expect(judge(here, true)).toBeNull();
  });

  it('refuses a sender who is across the map, even with a current tick and the victim’s own position', () => {
    const faraway = driven(now, 4, 900).history;
    expect(judge(here, false, faraway)).toBe('sender');
  });

  it('refuses a target that was not at the point', () => {
    expect(judge(here, false, sender, driven(now, 4, 300).history)).toBe('target');
  });

  it('has a tick window of about 2 s back and half a second ahead', () => {
    const old = now - CONTACT.pastTicks - 1;
    expect(judge({ ...at(xAt(old), 2), tick: old })).toBe('window');
    expect(judge({ ...here, tick: now + 61 })).toBe('window');
    const recent = now - CONTACT.pastTicks;
    expect(judge({ ...at(xAt(recent), 2), tick: recent })).toBeNull();
  });

  it('does not let the radius grow with the gap: no state within 0.5 s means no contact', () => {
    const stale = driven(now - 61, 61).history;
    expect(judge(here, false, stale)).toBe('sender');
    expect(judge(here, false, sender, stale)).toBe('target');
  });

  it('caps how far the sender can be, however it times the claim', () => {
    // Every gap from 0 to 60 ticks past the sender's newest state, with the point and target as far off as will pass.
    let widest = 0;
    for (let off = 0; off <= 200; off++) {
      const there = driven(now, 4, off).history;
      for (let gap = 0; gap <= 60; gap += 3) {
        const point = { ...at(xAt(now), off), tick: now + gap };
        if (judge(point, false, sender, there, now + gap) === null) widest = Math.max(widest, off);
      }
    }
    expect(widest).toBeGreaterThan(CONTACT.radius);
    expect(widest).toBeLessThanOrEqual(CONTACT.radius + TOP_SPEED * CONTACT.senderGapSeconds);
  });

  it('refuses contact with a boat flagged away: it is a ghost', () => {
    expect(judge(here, false, sender, driven(now, 4, 4, FLAG.AWAY).history)).toBe('away');
    expect(judge(here, false, driven(now, 4, 0, FLAG.AWAY).history)).toBe('away');
  });

  it('a smash needs Aegis shown within 120 ticks', () => {
    const plain = driven(now).history;
    expect(judge(here, true, plain)).toBe('aegis');
    expect(judge(here, false, plain)).toBeNull();
    const dropped = driven(now - 128, 4, 0, FLAG.AEGIS);
    for (let tick = now - 124; tick <= now; tick += 4) send(dropped, { tick, x: xAt(tick), distance: xAt(tick) });
    expect(judge(here, true, dropped.history)).toBe('aegis');
  });
});

describe('finish', () => {
  const claim = (time: number, over: Partial<Parameters<typeof judgeFinish>[1]> = {}) =>
    ({ time, best: time / 3, raceNow: time + 0.1, deadline: 0, laps: 3, lapLength: 1000, ...over });
  /** Driving at 100 m/s: crosses the 3000 m line at 30 s. */
  const racer = (to = tickAt(29.9)) => driven(to, 4);

  it('accepts an honest finish', () => {
    expect(judgeFinish(racer(), claim(30))).toBeNull();
  });

  it('refuses the future, the impossibly short, a silly best lap and a late one', () => {
    expect(judgeFinish(racer(), claim(30, { raceNow: 29.7 }))).toBe('future');
    expect(judgeFinish(racer(), claim(9.9))).toBe('short');
    expect(judgeFinish(racer(), claim(30, { best: 0 }))).toBe('lap');
    expect(judgeFinish(racer(), claim(30, { best: 31 }))).toBe('lap');
    expect(judgeFinish(racer(), claim(30, { best: 0.5 }))).toBe('lap');
    expect(judgeFinish(racer(), claim(30, { deadline: 29 }))).toBe('late');
    expect(judgeFinish(racer(), claim(601, { raceNow: 700, best: 100 }))).toBe('late');
  });

  it('must be reachable from where the boat was', () => {
    const early = racer(tickAt(10)); // 1000 m done at 10 s: the line is at least 11.4 s away
    expect(judgeFinish(early, claim(20.8, { raceNow: 40 }))).toBe('unreachable');
    expect(judgeFinish(early, claim(21, { raceNow: 40 }))).toBeNull();
  });

  it('is measured from the grid when a cheat only ever reports itself finished', () => {
    const t = new SlotTracker(GRID);
    for (let tick = 484; tick <= tickAt(12); tick += 4) send(t, { tick, flags: FLAG.FINISHED });
    expect(judgeFinish(t, claim(12, { best: 4 }))).toBe('unreachable');
  });

  it('cannot claim a time that the boat’s own states contradict', () => {
    // At 24 s it was still 600 m short, so it cannot have finished at 24.5 s...
    expect(judgeFinish(racer(), claim(24.5))).toBe('unreachable');
    // ...and a claim from the past is refused when later states are still short of the line.
    expect(judgeFinish(racer(tickAt(28)), claim(24.5, { raceNow: 40 }))).toBe('unreachable');
    // Flagging itself finished hides nothing: states after the claimed time must be past the line.
    const stuck = new SlotTracker(GRID);
    for (let tick = 484; tick <= tickAt(40); tick += 4) {
      const x = Math.min(2990, xAt(tick));
      send(stuck, { tick, x, distance: x, flags: tick > tickAt(30) ? FLAG.FINISHED : 0 });
    }
    expect(judgeFinish(stuck, claim(35, { raceNow: 41, best: 11 }))).toBe('contradicted');
  });

  it('uses the record layout the wire does', () => {
    expect(stateRecord({ tick: 1, x: 2, raceId: 1 })[REC.TICK]).toBe(1);
  });
});
