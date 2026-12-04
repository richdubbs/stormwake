/**
 * The public lobby without sockets: the rules of a matched room, the Matchmaker that fills and merges rooms, what a
 * stranger can and cannot do to it, a race of twelve players, and one whole race through two real match sessions.
 * Every message a room sends is read back with the client's own validator (FakePeer).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createRng } from '../src/core/math';
import {
  CLOSE, DEFAULT_LAPS, HOLD_MS, MAX_CLIENT_FRAME, PROTOCOL, RACE_CAP_S, SLOTS, TRACK_IDS,
} from '../src/net/protocol/constants';
import { parseServerMessage, type LobbyInfo } from '../src/net/protocol/messages';
import { MATCH_LIMITS, Matchmaker, type MatchmakerOptions } from '../src/net/room/Matchmaker';
import { HELLO_TIMEOUT_MS, PENDING_LINKS_MAX, Room } from '../src/net/room/Room';
import { ADDRESS_RATES, AddressAllowances } from '../src/net/room/limits';
import { MATCH, ReadyClock, matchedRaceRules, onlineCourses } from '../src/net/room/matchRules';
import { buildRaceSetup } from '../src/net/room/raceSetup';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { AuthorityRace, createRaceAuthority } from '../src/net/sync/AuthorityRace';
import { TRACKS } from '../src/tracks/trackCatalog';
import {
  BUILD, CODE, Client, Driver, FakeAuthority, FakePeer, HOST_KEY, createHarness, fakeFacts, fxPacket, runningRace,
  seconds, startRace, statePacket, type Harness, type Race,
} from './net.room.harness';
import { createNetWorld } from './net.sync.harness';

// ───────────────────────── a lobby on a fake clock ─────────────────────────

/** Every lobby a test made: all that it sent is checked afterwards, and it is closed. */
const lobbies: { lobby: Matchmaker; peers: FakePeer[] }[] = [];

function createLobby(options: Partial<MatchmakerOptions> = {}) {
  let now = 1_000_000;
  const rng = createRng(5);
  /** When set, every four-byte draw (the course, the race seed, a new room's first race id) is this number. */
  let draw: number | null = null;
  const logs: string[] = [];
  const peers: FakePeer[] = [];
  const authorities: FakeAuthority[] = [];
  const lobby = new Matchmaker({
    build: BUILD,
    now: () => now,
    random: (out) => {
      if (draw !== null && out.length === 4) {
        new DataView(out.buffer, out.byteOffset).setUint32(0, draw, true);
        return;
      }
      for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256);
    },
    log: (line) => logs.push(line),
    tracks: () => fakeFacts,
    createAuthority: (o) => {
      const authority = new FakeAuthority(o);
      authorities.push(authority);
      return authority;
    },
    ...options,
  });
  const advance = (ms: number, every = 100): void => {
    let left = ms;
    while (left > 1e-9) {
      const d = Math.min(every, left);
      now += d;
      left -= d;
      lobby.tick();
    }
  };
  /** Gets past the lobby message interval, and lets rooms merge. */
  const settle = (): void => advance(150, 50);
  let addresses = 0;
  const freshAddress = (): string => `198.51.${Math.floor(++addresses / 250)}.${(addresses % 250) + 1}`;
  const connect = (address = freshAddress(), loopback = false): Client => {
    const peer = new FakePeer();
    peers.push(peer);
    return new Client(peer, lobby.connect(peer, address, loopback));
  };
  /** A quick-race player: a name, and nothing else. */
  const join = (name = 'Player', address = freshAddress()): Client => connect(address).hello({ name });
  const joinMany = (n: number, prefix = 'P'): Client[] => Array.from({ length: n }, (_, i) => join(`${prefix}${i}`));

  const h = {
    lobby, logs, peers, authorities, advance, settle, connect, join, joinMany, freshAddress,
    now: () => now,
    jump: (ms: number): void => { now += ms; },
    forceDraw: (value: number | null): void => { draw = value; },
  };
  lobbies.push(h);
  return h;
}
type Lobby = ReturnType<typeof createLobby>;

afterEach(() => {
  for (const h of lobbies.splice(0)) {
    for (const p of h.peers) expect(p.invalid).toEqual([]);
    h.lobby.close();
  }
});

/** The room as this player was last told it is. */
const roomOf = (c: Client): LobbyInfo => c.peer.last('lobby')?.lobby ?? c.welcome.lobby;
const pidsIn = (c: Client): number[] => roomOf(c).players.map((p) => p.pid).sort((a, b) => a - b);
const pidsOf = (clients: Client[]): number[] => clients.map((c) => c.pid).sort((a, b) => a - b);
const rejected = (c: Client) => c.peer.last('reject')?.why;
const ready = (clients: Client[], on = true): void => { for (const c of clients) c.send({ t: 'ready', on }); };
const leave = (clients: Client[]): void => { for (const c of clients) c.send({ t: 'leave' }); };
const resume = (h: Lobby, c: Client, keepRace: boolean, address = h.freshAddress()): Client =>
  h.connect(address).hello({ resume: c.token, keepRace, name: 'Whoever' });

/** Everyone readies and the countdown runs out. */
function launch(h: Lobby, clients: Client[]): void {
  const before = clients[0]!.peer.all('load').length;
  ready(clients);
  h.advance(MATCH.countdownMs + 200);
  expect(clients[0]!.peer.all('load').length, h.logs.join(' | ')).toBe(before + 1);
}

/** Readies, counts down and loads: the race is running. */
function race(h: Lobby, clients: Client[]): Race {
  launch(h, clients);
  // runningRace uses only the clock, the log and the authorities of a harness.
  return runningRace(h as unknown as Harness, clients[0]!, clients.slice(1));
}

const LINE = DEFAULT_LAPS * fakeFacts.mainLength;

/** Every player drives to the line and the computer boats finish: the results are out. */
function finishRace(r: Race): void {
  const order = [...r.drivers].sort((a, b) => b.x - a.x);
  order.forEach((d: Driver, i) => {
    const tick = Math.ceil(Math.max(d.tick, 480) + ((LINE + 1 - d.x) * 120) / 100);
    r.drive(tick - 6, 100, order.slice(i));
    r.goTo(tick);
    d.x += (100 * 6) / 120;
    d.tick = tick;
    d.finish(seconds(tick));
    d.state();
  });
  r.authority.finishAi();
  r.h.advance(200, 4);
  expect(r.host.peer.last('results'), r.h.logs.join(' | ')).toBeDefined();
}

// ───────────────────────── the rules ─────────────────────────

describe('ReadyClock', () => {
  const T = 500_000;

  it('does nothing for one player, or while nobody is ready', () => {
    const clock = new ReadyClock();
    for (const [players, readied] of [[1, 1], [1, 0], [2, 0], [12, 0], [0, 0]] as const) {
      for (const at of [T, T + 100_000, T + 1_000_000]) {
        expect(clock.update(at, players, readied)).toBe('wait');
        expect([clock.counting, clock.startsInS(at), clock.waitLeftS(at), clock.closing(at)]).toEqual([false, 0, 0, false]);
      }
    }
  });

  it('counts 8 s down once two or more are all ready, then launches once and starts afresh', () => {
    const clock = new ReadyClock();
    expect(clock.update(T, 2, 2)).toBe('wait');
    expect([clock.counting, clock.startsInS(T), clock.waitLeftS(T)]).toEqual([true, 8, 0]);
    expect(clock.update(T + 4001, 2, 2)).toBe('wait');
    expect(clock.startsInS(T + 4001)).toBe(4);
    expect(clock.update(T + 7999, 2, 2)).toBe('wait');
    expect(clock.startsInS(T + 7999)).toBe(1);
    expect(clock.update(T + 8000, 2, 2)).toBe('launch');
    expect([clock.counting, clock.startsInS(T + 8000), clock.closing(T + 8000)]).toEqual([false, 0, false]);
  });

  it('cancels the countdown for someone not ready, and starts it again from 8 s', () => {
    const clock = new ReadyClock();
    clock.update(T, 2, 2);
    expect(clock.update(T + 7000, 3, 2)).toBe('wait');
    expect([clock.counting, clock.startsInS(T + 7000), clock.waitLeftS(T + 7000)]).toEqual([false, 0, 60]);
    expect(clock.update(T + 9000, 3, 3)).toBe('wait');
    expect(clock.startsInS(T + 9000)).toBe(8);
    expect(clock.update(T + 17_000, 3, 3)).toBe('launch');
  });

  it('closes to newcomers after 40 s of waiting, and drops the unready after 60 s', () => {
    const clock = new ReadyClock();
    clock.update(T, 2, 1);
    expect(clock.waitLeftS(T)).toBe(60);
    clock.update(T + 39_999, 2, 1);
    expect([clock.closing(T + 39_999), clock.waitLeftS(T + 39_999)]).toEqual([false, 21]);
    clock.update(T + 40_000, 2, 1);
    expect(clock.closing(T + 40_000)).toBe(true);
    expect(clock.update(T + 59_999, 2, 1)).toBe('wait');
    expect(clock.waitLeftS(T + 59_999)).toBe(1);
    expect(clock.update(T + 60_000, 2, 1)).toBe('dropUnready');
    expect(clock.waitLeftS(T + 60_000)).toBe(1);
  });

  it('does not start the minute again when everyone has been ready for a moment', () => {
    const clock = new ReadyClock();
    clock.update(T, 2, 1);
    // Ready, not ready, ready, not ready: never long enough to launch.
    for (let s = 5; s < 60; s += 5) expect(clock.update(T + s * 1000, 2, s % 10 === 5 ? 2 : 1)).toBe('wait');
    expect(clock.update(T + 60_000, 2, 1)).toBe('dropUnready');
  });

  it('starts the minute again only when nobody is ready, too few are left, it launches or it is reset', () => {
    for (const clear of [
      (c: ReadyClock) => c.update(T + 30_000, 3, 0),
      (c: ReadyClock) => c.update(T + 30_000, 1, 0),
      (c: ReadyClock) => c.update(T + 30_000, 1, 1),
      (c: ReadyClock) => c.reset(),
    ]) {
      const clock = new ReadyClock();
      clock.update(T, 3, 1);
      clear(clock);
      clock.update(T + 31_000, 3, 1);
      expect(clock.update(T + 90_999, 3, 1)).toBe('wait');
      expect(clock.update(T + 91_000, 3, 1)).toBe('dropUnready');
    }
    const launched = new ReadyClock();
    launched.update(T, 2, 1);
    launched.update(T + 1000, 2, 2);
    expect(launched.update(T + 9000, 2, 2)).toBe('launch');
    launched.update(T + 59_000, 2, 1);
    expect(launched.closing(T + 59_000)).toBe(false);
  });
});

describe('the courses of quick races', () => {
  it('are exactly the playable courses of the catalog, which the protocol can all name', () => {
    expect(onlineCourses()).toEqual(TRACKS.filter((t) => t.playable).map((t) => t.id));
    // the same set as the protocol's list; the order differs because new ids are appended there for wire compatibility
    const open = TRACK_IDS.filter((id) => TRACKS.some((t) => t.id === id && t.playable));
    expect([...onlineCourses()].sort()).toEqual([...open].sort());
    // five while Synesthesia Rapids is closed for now
    expect(onlineCourses()).toHaveLength(open.length);
  });

  it('are drawn from the random source at the launch, and each can come up', () => {
    const courses = onlineCourses();
    for (let i = 0; i < courses.length; i++) {
      const h = createLobby();
      const players = h.joinMany(2);
      expect(roomOf(players[0]!).track).toBe(courses[0]);
      ready(players);
      h.advance(MATCH.countdownMs - 500);
      h.forceDraw(i);
      h.advance(700);
      const { setup } = players[1]!.peer.last('load')!;
      expect([setup.track, setup.laps, setup.seed]).toEqual([courses[i], DEFAULT_LAPS, i]);
      expect(roomOf(players[0]!)).toMatchObject({ track: courses[i], laps: DEFAULT_LAPS, phase: 'loading' });
    }
  });

  it('can be narrowed, and a lobby with none is refused', () => {
    const h = createLobby({ courses: ['ironvale'] });
    const players = h.joinMany(2);
    launch(h, players);
    expect(players[0]!.peer.last('load')!.setup.track).toBe('ironvale');
    expect(() => createLobby({ courses: [] })).toThrow(/course/);
  });

  it('does not try for ever when a course cannot be read', () => {
    const h = createLobby({ tracks: () => { throw new Error('no such file'); } });
    const players = h.joinMany(2);
    ready(players);
    h.advance(30_000);
    expect(players[0]!.peer.all('load')).toHaveLength(0);
    expect(h.logs.filter((line) => line.includes('could not read the course'))).toHaveLength(1);
    expect(roomOf(players[0]!).players.map((p) => p.ready)).toEqual([false, false]);
  });
});

// ───────────────────────── matching ─────────────────────────

describe('matching', () => {
  it('puts two newcomers into one room with no code, host or address to pass on', () => {
    const h = createLobby();
    const [a, b] = [h.join('Ann'), h.join('Bo')];
    for (const c of [a, b]) {
      expect(c.welcome).toMatchObject({ host: false, hostInfo: null, raceId: 0, slot: -1 });
      expect(c.welcome.lobby.match).toEqual({ startsIn: 0, waitLeft: 0 });
      expect(c.peer.loggedIn).toBe(true);
    }
    h.settle();
    expect(pidsIn(a)).toEqual(pidsOf([a, b]));
    expect(pidsIn(b)).toEqual(pidsOf([a, b]));
    expect(roomOf(a).players.map((p) => p.host)).toEqual([false, false]);
    expect(h.lobby.stats()).toEqual({ connections: 2, pending: 0, players: 2, rooms: 1, racing: 0 });
  });

  it('counts down when both are ready, waits for a third who joins, and races all three', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    ready([a!, b!]);
    h.settle();
    expect(roomOf(a!).match).toEqual({ startsIn: 8, waitLeft: 0 });
    h.advance(4000);
    expect(roomOf(a!).match!.startsIn).toBe(4);
    const c = h.join('Cleo');
    h.settle();
    expect(roomOf(a!).match!.startsIn).toBe(0);
    expect(roomOf(a!).match!.waitLeft).toBeGreaterThanOrEqual(59);
    h.advance(10_000);
    expect(a!.peer.last('load')).toBeUndefined();
    expect(roomOf(a!).match!.waitLeft).toBeGreaterThanOrEqual(49);
    ready([c]);
    h.settle();
    expect(roomOf(c).match).toEqual({ startsIn: 8, waitLeft: 0 });
    h.advance(MATCH.countdownMs - 300);
    expect(a!.peer.last('load')).toBeUndefined();
    h.advance(300);
    for (const player of [a!, b!, c]) {
      const { setup } = player.peer.last('load')!;
      expect(setup.grid.filter((e) => e.pid !== 0).map((e) => e.pid)).toEqual(pidsOf([a!, b!, c]));
      expect(setup.laps).toBe(DEFAULT_LAPS);
    }
    expect(roomOf(a!).match).toEqual({ startsIn: 0, waitLeft: 0 });
    expect(h.lobby.stats().racing).toBe(1);
  });

  it('sends one lobby message a second while a clock runs, and none while nothing changes', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    h.settle();
    a!.peer.clear();
    h.advance(10_000);
    expect(a!.peer.all('lobby')).toHaveLength(0);
    ready([a!]);
    h.settle();
    a!.peer.clear();
    h.advance(10_000);
    expect(a!.peer.all('lobby').length).toBeGreaterThanOrEqual(9);
    expect(a!.peer.all('lobby').length).toBeLessThanOrEqual(11);
    expect(b!.peer.closed).toBeNull();
  });

  it('never starts a lone player', () => {
    const h = createLobby();
    const a = h.join();
    ready([a]);
    h.advance(300_000, 1000);
    expect(a.peer.last('load')).toBeUndefined();
    expect(a.peer.closed).toBeNull();
    expect(roomOf(a).match).toEqual({ startsIn: 0, waitLeft: 0 });
  });

  it('fills a room with 12 players and puts the 13th in another', () => {
    const h = createLobby();
    const first = h.joinMany(SLOTS);
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, players: 12 });
    expect(pidsIn(first[0]!)).toEqual(pidsOf(first));
    const late = h.join('Thirteenth');
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, players: 13 });
    expect(pidsIn(late)).toEqual([late.pid]);
    expect(new Set([...first, late].map((c) => c.pid)).size).toBe(13);
  });

  it('sends newcomers elsewhere while a room races, and says full when it can make no more rooms', () => {
    const h = createLobby({ maxRooms: 2 });
    const first = h.joinMany(2, 'A');
    launch(h, first);
    const second = h.joinMany(2, 'B');
    h.settle();
    expect(pidsIn(second[0]!)).toEqual(pidsOf(second));
    launch(h, second);
    const late = h.join('Late');
    expect(rejected(late)).toBe('full');
    expect(late.peer.closed).toBe(CLOSE.full);
    expect(late.peer.last('reject')).toEqual({ t: 'reject', why: 'full', proto: 0, build: '' });
    expect(h.lobby.stats()).toEqual({ connections: 4, pending: 0, players: 4, rooms: 2, racing: 2 });
  });

  it('holds 16 rooms at most, and 4 unless told otherwise', () => {
    expect(() => createLobby({ maxRooms: 0 })).toThrow(/1 to 16/);
    expect(() => createLobby({ maxRooms: 17 })).toThrow(/1 to 16/);
    expect(() => createLobby({ maxRooms: 1.5 })).toThrow(/1 to 16/);
    expect(() => createLobby({ build: 'two\nlines' })).toThrow(/build/);
    const h = createLobby();
    const everyone = h.joinMany(4 * SLOTS);
    expect(h.lobby.stats()).toMatchObject({ rooms: MATCH_LIMITS.maxRooms, players: 48 });
    expect(everyone.every((c) => c.peer.closed === null)).toBe(true);
    expect(rejected(h.join())).toBe('full');
    expect(h.lobby.stats().rooms).toBe(4);
  });
});

describe('after a race', () => {
  it('goes back to the room as soon as everyone asks, keeps the ready marks and races again', () => {
    const h = createLobby();
    const players = h.joinMany(2);
    const r = race(h, players);
    finishRace(r);
    h.settle();
    expect(roomOf(players[0]!)).toMatchObject({ phase: 'results', match: { startsIn: 0, waitLeft: 0 } });
    expect(roomOf(players[0]!).players.map((p) => p.ready)).toEqual([false, false]);
    ready([players[0]!]);
    h.advance(3000);
    expect(roomOf(players[1]!).phase).toBe('results');
    ready([players[1]!]);
    h.settle();
    expect(roomOf(players[0]!)).toMatchObject({ phase: 'lobby', match: { startsIn: 8 } });
    expect(roomOf(players[0]!).players.map((p) => p.ready)).toEqual([true, true]);
    expect(h.authorities[0]!.disposed).toBe(true);
    h.advance(MATCH.countdownMs);
    expect(players[0]!.peer.all('load')).toHaveLength(2);
    const [first, again] = players[0]!.peer.all('load');
    expect(again!.setup.raceId).not.toBe(first!.setup.raceId);
    expect(pidsIn(players[0]!)).toEqual(pidsOf(players));
  });

  it('goes back by itself after 30 s, never starts from the results, and keeps whoever asked marked ready', () => {
    const h = createLobby();
    const players = h.joinMany(3);
    finishRace(race(h, players));
    ready([players[0]!]);
    h.advance(MATCH.resultsMs - 1000);
    expect(roomOf(players[0]!).phase).toBe('results');
    expect(players[0]!.peer.all('load')).toHaveLength(1);
    h.advance(1200);
    expect(roomOf(players[0]!).phase).toBe('lobby');
    expect(roomOf(players[0]!).players.map((p) => p.ready)).toEqual([true, false, false]);
    expect(roomOf(players[0]!).match!.waitLeft).toBeGreaterThan(55);
    expect(h.authorities[0]!.disposed).toBe(true);
  });

  it('merges two players waiting alone, so that they do not wait apart', () => {
    const h = createLobby();
    const [a, b] = [h.join('Sam'), h.join('Bo')];
    const r = race(h, [a, b]);
    const c = h.join('Sam'); // the first room is racing, so a second one opens
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, racing: 1 });
    expect(roomOf(c).players.map((p) => p.name)).toEqual(['Sam']);
    finishRace(r);
    leave([b]);
    ready([a]);
    h.advance(500);
    // A was alone in the older room, so C moves in, keeping their id.
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, racing: 0, players: 2 });
    expect(pidsIn(a)).toEqual(pidsOf([a, c]));
    expect(pidsIn(c)).toEqual(pidsOf([a, c]));
    expect(roomOf(c).players.map((p) => p.name).sort()).toEqual(['Sam', 'Sam2']);
    expect(roomOf(c).players.find((p) => p.pid === a.pid)!.ready).toBe(true);
    expect(c.peer.closed).toBeNull();

    // What the moved connection sends now reaches the new room: text...
    ready([c]);
    h.settle();
    expect(roomOf(a).match!.startsIn).toBeGreaterThan(0);
    const again = race(h, [a, c]);
    // ...and race data.
    again.drive(900);
    expect(a.peer.states().length).toBeGreaterThan(0);
    expect(c.peer.states().length).toBeGreaterThan(0);
    expect(h.authorities.at(-1)!.states.some((s) => s.slot === again.drivers[1]!.slot)).toBe(true);

    // ...and the token finds the seat in it.
    c.link.gone();
    const back = resume(h, c, true);
    expect(back.welcome).toMatchObject({ pid: c.pid, raceId: again.raceId, slot: again.drivers[1]!.slot });
    expect(h.lobby.stats().rooms).toBe(1);
  });

  it('moves the waiting room into the one that returns, dropping its countdown only for someone not ready', () => {
    const h = createLobby();
    const racers = h.joinMany(3, 'R');
    const r = race(h, racers);
    const waiting = h.join('New');
    finishRace(r);
    ready(racers);
    h.advance(500);
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, players: 4 });
    expect(pidsIn(waiting)).toEqual(pidsOf([...racers, waiting]));
    expect(roomOf(waiting).match!.startsIn).toBe(0);
    ready([waiting]);
    h.advance(MATCH.countdownMs + 300);
    expect(waiting.peer.last('load')!.setup.grid.filter((e) => e.pid !== 0)).toHaveLength(4);
  });

  it('does not move a room that is counting down', () => {
    const h = createLobby();
    const first = h.joinMany(2, 'A');
    const r = race(h, first);
    const second = h.joinMany(2, 'B');
    finishRace(r);
    ready(second);
    h.settle();
    expect(roomOf(second[0]!).match!.startsIn).toBeGreaterThan(0);
    ready(first); // back from the results, and counting at once
    h.advance(1000);
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, racing: 0 });
    expect(pidsIn(first[0]!)).toEqual(pidsOf(first));
    expect(pidsIn(second[0]!)).toEqual(pidsOf(second));
    h.advance(MATCH.countdownMs);
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, racing: 2 });
  });

  it('merges only rooms that fit, and tries each room as the one that stays', () => {
    const h = createLobby();
    const first = h.joinMany(SLOTS, 'A');
    const second = h.joinMany(SLOTS, 'B');
    const third = h.joinMany(5, 'C');
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 3, players: 29 });
    // 8, 5 and 5: nothing fits beside the eight, but the two fives fit together.
    leave(first.slice(8));
    leave(second.slice(5));
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, players: 18 });
    expect(pidsIn(first[0]!)).toEqual(pidsOf(first.slice(0, 8)));
    expect(pidsIn(third[0]!)).toEqual(pidsOf([...second.slice(0, 5), ...third]));
    // 8 and 10 stay apart; at 8 and 4 they become one room of 12.
    leave(third.slice(0, 5));
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, players: 13 });
    leave([second[0]!]);
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, players: 12 });
    const all = [...first.slice(0, 8), ...second.slice(1, 5)];
    expect(pidsIn(all[11]!)).toEqual(pidsOf(all));
    expect(new Set(roomOf(all[0]!).players.map((p) => p.name)).size).toBe(12);
    expect(all.every((c) => c.peer.closed === null)).toBe(true);
  });

  it('carries a disconnected player’s held seat through a merge', () => {
    const h = createLobby();
    const first = h.joinMany(2, 'A');
    const r = race(h, first);
    const [c, d] = h.joinMany(2, 'B');
    finishRace(r);
    d!.link.gone(); // held for 15 s from here
    ready(first);
    h.advance(500);
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, players: 4 });
    const back = resume(h, d!, false);
    expect(back.welcome.pid).toBe(d!.pid);
    expect(pidsIn(c!)).toContain(d!.pid);
    expect(h.lobby.stats().rooms).toBe(1);
  });
});

// ───────────────────────── stalls ─────────────────────────

describe('a room that is kept waiting', () => {
  it('removes whoever is not ready after a minute, and says why', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    ready([a!]);
    h.advance(MATCH.holdMaxMs - 500);
    expect(b!.peer.closed).toBeNull();
    h.advance(700);
    expect(b!.peer.last('notice')).toEqual({ t: 'notice', code: 'idle' });
    expect(b!.peer.closed).toBe(CLOSE.idle);
    expect(a!.peer.closed).toBeNull();
    expect(a!.peer.all('notice')).toHaveLength(0);
    h.settle();
    expect(pidsIn(a!)).toEqual([a!.pid]);
    expect(roomOf(a!).match).toEqual({ startsIn: 0, waitLeft: 0 });
    // The token went with the seat: coming back makes a new one.
    expect(resume(h, b!, false).welcome.pid).not.toBe(b!.pid);
  });

  it('takes no newcomers after 40 s, so each player it removes had at least 20 s', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    ready([a!]);
    h.advance(39_000);
    const intime = h.join('In time');
    h.settle();
    expect(pidsIn(intime)).toContain(a!.pid);
    h.advance(1500);
    const toolate = h.join('Too late');
    h.settle();
    expect(pidsIn(toolate)).toEqual([toolate.pid]);
    h.advance(19_500);
    expect(b!.peer.closed).toBe(CLOSE.idle);
    expect(intime.peer.closed).toBe(CLOSE.idle);
    expect(toolate.peer.closed).toBeNull();
    // With its stall over, A's room takes players again: the one waiting alone joins it.
    h.settle();
    expect(pidsIn(a!)).toEqual(pidsOf([a!, toolate]));
  });

  it('cannot be held up for ever by someone who keeps readying and un-readying', () => {
    const h = createLobby();
    const [a, b, griefer] = h.joinMany(3);
    ready([a!, b!]);
    let seconds2 = 0;
    for (; seconds2 < 120 && !a!.peer.last('load'); seconds2 += 5) {
      ready([griefer!], true);
      h.advance(4000);
      ready([griefer!], false);
      h.advance(1000);
    }
    expect(griefer!.peer.closed).toBe(CLOSE.idle);
    expect(a!.peer.last('load')!.setup.grid.filter((e) => e.pid !== 0).map((e) => e.pid)).toEqual(pidsOf([a!, b!]));
    expect(seconds2).toBeLessThanOrEqual(80);
  });

  it('cannot be held up for ever by players joining and leaving in turn', () => {
    const h = createLobby();
    const players = h.joinMany(2);
    ready(players);
    let waited = 0;
    for (; waited < 120_000 && !players[0]!.peer.last('load'); waited += 7000) {
      const pest = h.join('Pest');
      h.advance(1000);
      leave([pest]);
      h.advance(6000);
    }
    expect(players[0]!.peer.last('load')!.setup.grid.filter((e) => e.pid !== 0)).toHaveLength(2);
    expect(waited).toBeLessThanOrEqual(63_000);
  });

  it('leaves everyone be while nobody is ready, however long', () => {
    const h = createLobby();
    const players = h.joinMany(3);
    h.advance(600_000, 1000);
    expect(players.every((c) => c.peer.closed === null)).toBe(true);
  });
});

// ───────────────────────── leaving, dropping and CPU ─────────────────────────

describe('seats and empty rooms', () => {
  it('holds a lobby seat 15 s for a dropped player, then frees it', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    b!.link.gone();
    h.advance(MATCH.seatHoldMs - 500);
    expect(roomOf(a!).players).toMatchObject([{ connected: true }, { pid: b!.pid, connected: false }]);
    expect(resume(h, b!, false).welcome.pid).toBe(b!.pid);
    const [c] = h.joinMany(1, 'C');
    c!.link.gone();
    h.advance(MATCH.seatHoldMs + 200);
    expect(pidsIn(a!)).not.toContain(c!.pid);
    expect(h.lobby.stats().players).toBe(2);
    expect(resume(h, c!, false).welcome.pid).not.toBe(c!.pid);
  });

  it('holds a racer’s seat as long as a private room does', () => {
    const h = createLobby();
    const players = h.joinMany(3);
    const r = race(h, players);
    r.drive(600);
    const [a, b, c] = r.drivers;
    c!.client.link.gone();
    // The others keep sending, as real players do, for 40 s.
    r.drive(600 + 40 * 120, 5, [a!, b!], 60);
    expect(a!.client.peer.all('retire')).toHaveLength(0);
    const back = resume(h, c!.client, true);
    expect(back.welcome).toMatchObject({ pid: c!.client.pid, raceId: r.raceId, slot: c!.slot });
    expect(HOLD_MS).toBeGreaterThan(40_000);
  });

  it('retires a player who leaves mid-race and tells the others', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(3));
    r.drive(900);
    const [a, b] = r.drivers;
    leave([a!.client]);
    expect(b!.client.peer.last('retire')).toMatchObject({ slot: a!.slot, why: 'left' });
    expect(h.lobby.stats()).toMatchObject({ players: 2, rooms: 1, racing: 1 });
  });

  it('deletes a room everyone has left, and stops simulating its race', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    r.drive(900);
    leave(r.drivers.map((d) => d.client));
    h.settle();
    expect(h.authorities[0]!.disposed).toBe(true);
    expect(h.lobby.stats()).toEqual({ connections: 0, pending: 0, players: 0, rooms: 0, racing: 0 });
  });

  it('ends a race that everyone has dropped out of after 10 s, and then frees the seats', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    r.drive(900);
    for (const d of r.drivers) d.client.link.gone();
    h.advance(MATCH.emptyRaceMs - 500);
    expect(h.authorities[0]!.disposed).toBe(false);
    h.advance(700);
    expect(h.authorities[0]!.disposed).toBe(true);
    expect(h.logs.some((line) => line.includes('everyone disconnected'))).toBe(true);
    const { steps } = h.authorities[0]!;
    h.advance(MATCH.seatHoldMs);
    expect(h.authorities[0]!.steps).toBe(steps);
    expect(h.lobby.stats()).toMatchObject({ players: 0, rooms: 0 });
  });

  it('does not end a race while one player is still connected', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    r.drive(900);
    const [a, b] = r.drivers;
    a!.client.link.gone();
    r.drive(900 + 30 * 120, 5, [b!], 60);
    expect(h.authorities[0]!.disposed).toBe(false);
    expect(h.lobby.stats().racing).toBe(1);
  });

  it('stops simulating a victory lap that nobody is left to see', () => {
    for (const how of ['leave', 'drop'] as const) {
      const h = createLobby();
      const r = race(h, h.joinMany(2));
      finishRace(r);
      expect(h.authorities[0]!.disposed).toBe(false);
      for (const d of r.drivers) {
        if (how === 'leave') leave([d.client]);
        else d.client.link.gone();
      }
      h.advance(how === 'leave' ? 200 : MATCH.emptyRaceMs + 200);
      expect(h.authorities[0]!.disposed, how).toBe(true);
    }
  });

  it('returns the room to its lobby when the race cannot go on, ready marks cleared', () => {
    const h = createLobby({ createAuthority: () => { throw new Error('no memory'); } });
    const players = h.joinMany(2);
    launch(h, players);
    const { raceId } = players[0]!.peer.last('load')!.setup;
    for (const c of players) c.send({ t: 'loaded', raceId });
    expect(players[1]!.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
    h.advance(120_000, 1000);
    expect(players[0]!.peer.all('load')).toHaveLength(1);
    expect(roomOf(players[0]!)).toMatchObject({ phase: 'lobby', match: { startsIn: 0, waitLeft: 0 } });
    expect(players.every((c) => c.peer.closed === null)).toBe(true);
  });
});

// ───────────────────────── strangers ─────────────────────────

describe('nobody is a host', () => {
  it('gives no powers to the host key, even from this PC', () => {
    const h = createLobby();
    const c = h.connect('loopback', true).hello({ hostKey: HOST_KEY, name: 'Me' });
    expect(c.welcome).toMatchObject({ host: false, hostInfo: null });
    expect(roomOf(c).players[0]!.host).toBe(false);
  });

  it('closes whoever sends a host’s command, and carries on', () => {
    const h = createLobby();
    const [victim, other] = h.joinMany(2);
    const commands = [
      { t: 'setup', track: 'ironvale', laps: 1 }, { t: 'start' }, { t: 'kick', pid: victim!.pid }, { t: 'toLobby' },
    ];
    for (const command of commands) {
      const sender = h.join('Cheeky').send(command);
      expect(sender.peer.closed, command.t).toBe(CLOSE.protocol);
    }
    expect(victim!.peer.closed).toBeNull();
    expect(other!.peer.closed).toBeNull();
    expect(roomOf(victim!)).toMatchObject({ track: onlineCourses()[0], laps: DEFAULT_LAPS, phase: 'lobby' });
    expect(victim!.peer.last('load')).toBeUndefined();
  });

  it('closes them during a race too, which goes on', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(3));
    r.drive(900);
    r.guests[0]!.send({ t: 'toLobby' });
    expect(r.guests[0]!.peer.closed).toBe(CLOSE.protocol);
    expect(h.lobby.stats().racing).toBe(1);
  });

  it('turns away someone who typed a join code, rather than putting them with strangers', () => {
    const h = createLobby();
    const c = h.connect().hello({ code: CODE });
    expect(c.peer.last('reject')).toEqual({ t: 'reject', why: 'code', proto: 0, build: '' });
    expect(c.peer.closed).toBe(CLOSE.code);
    expect(h.lobby.stats().rooms).toBe(0);
    // No guesses are counted and nothing is banned: the same address may then ask for a quick race.
    for (let i = 0; i < 6; i++) h.connect('203.0.113.7').hello({ code: CODE });
    h.jump(60_000);
    expect(h.connect('203.0.113.7').hello({ name: 'Honest' }).welcome.host).toBe(false);
  });

  it('keeps names sanitised and unlike each other and the computer pilots', () => {
    const h = createLobby();
    const names = ['  Ann   Lee ', 'ann lee', 'YOU', 'Vance', 'ABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNOP'];
    const joined = names.map((n) => h.join(n));
    h.settle();
    expect(roomOf(joined[0]!).players.map((p) => p.name))
      .toEqual(['Ann Lee', 'ann lee2', 'YOU2', 'Vance2', 'ABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNO2']);
    for (const bad of ['<b>', 'a\nb', '', 'x'.repeat(40), 'café']) {
      const c = h.join(bad);
      expect(rejected(c), JSON.stringify(bad)).toBe('bad');
      expect(c.peer.closed).toBe(CLOSE.protocol);
    }
    expect(h.logs.join('\n')).not.toContain('<b>');
  });
});

describe('the lobby’s limits', () => {
  it('makes no room for a login it refuses', () => {
    const h = createLobby();
    const old = h.connect().hello({ build: 'older-build' });
    expect(old.peer.last('reject')).toEqual({ t: 'reject', why: 'version', proto: PROTOCOL, build: BUILD });
    expect(rejected(h.connect().hello({ proto: PROTOCOL - 1 }))).toBe('version');
    expect(rejected(h.connect().hello({ code: 'ZZZZZZZZ' }))).toBe('code');
    expect(rejected(h.connect().hello({ name: '' }))).toBe('bad');
    expect(rejected(h.connect().hello({ extra: 1 } as object))).toBe('bad');
    expect(h.lobby.stats()).toEqual({ connections: 0, pending: 0, players: 0, rooms: 0, racing: 0 });
  });

  it('closes anything but a hello first, without making a room', () => {
    const h = createLobby();
    expect(h.connect().send({ t: 'ping', id: 1, c: 0, rtt: 0 }).peer.closed).toBe(CLOSE.protocol);
    expect(h.connect().binary(statePacket({ tick: 1, x: 0, raceId: 1 })).peer.closed).toBe(CLOSE.protocol);
    const junk = h.connect();
    junk.link.text('{not json');
    expect(junk.peer.closed).toBe(CLOSE.protocol);
    const long = h.connect();
    long.link.text(JSON.stringify({ t: 'hello' }) + ' '.repeat(MAX_CLIENT_FRAME));
    expect(long.peer.closed).toBe(CLOSE.protocol);
    expect(h.lobby.stats()).toMatchObject({ connections: 0, rooms: 0 });
    // Nothing a closed connection says afterwards is heard.
    junk.hello({ name: 'Again' });
    expect(junk.peer.messages).toEqual([]);
    expect(h.lobby.stats().players).toBe(0);
  });

  it('gives a connection 5 s to say hello, and never holds more than its limit that have not', () => {
    const h = createLobby();
    const silent = Array.from({ length: 500 }, () => h.connect());
    expect(h.lobby.stats()).toMatchObject({ connections: PENDING_LINKS_MAX, pending: PENDING_LINKS_MAX, rooms: 0 });
    expect(silent[0]!.peer.closed).toBe(CLOSE.hello);
    expect(silent.at(-1)!.peer.closed).toBeNull();
    h.advance(HELLO_TIMEOUT_MS - 200);
    expect(silent.at(-1)!.peer.closed).toBeNull();
    h.advance(400);
    expect(silent.at(-1)!.peer.closed).toBe(CLOSE.hello);
    expect(h.lobby.stats().connections).toBe(0);
  });

  it('forgets connections that go away, pending or seated', () => {
    const h = createLobby();
    const silent = h.connect();
    const seated = h.join();
    silent.link.gone();
    seated.link.gone();
    expect(h.lobby.stats().connections).toBe(0);
    h.advance(MATCH.seatHoldMs + 200);
    expect(h.lobby.stats()).toMatchObject({ players: 0, rooms: 0 });
  });

  it('gives one address 6 seats, all in one room, and says blocked to the 7th', () => {
    const h = createLobby();
    h.joinMany(3, 'Filler');
    const mine: Client[] = [];
    for (let i = 0; i < 6; i++) mine.push(h.join(`Mine${i}`, '203.0.113.50'));
    expect(h.lobby.stats()).toMatchObject({ players: 9, rooms: 1 });
    const seventh = h.join('Seventh', '203.0.113.50');
    expect(rejected(seventh)).toBe('blocked');
    expect(seventh.peer.closed).toBe(CLOSE.blocked);
    expect(h.join('Elsewhere', '203.0.113.51').welcome.host).toBe(false);
    leave([mine[0]!]);
    expect(h.join('Replacement', '203.0.113.50').welcome.host).toBe(false);
    // A held seat still counts, and is still its owner's to take back.
    mine[1]!.link.gone();
    expect(rejected(h.join('Over', '203.0.113.50'))).toBe('blocked');
    expect(resume(h, mine[1]!, false, '203.0.113.50').welcome.pid).toBe(mine[1]!.pid);
  });

  it('cannot be given more seats by moving them to a second address with their tokens', () => {
    const h = createLobby();
    const first = Array.from({ length: 6 }, (_, i) => h.join(`A${i}`, '203.0.113.60'));
    const moved = first.map((c) => resume(h, c, false, '203.0.113.61'));
    expect(moved.every((c) => c.welcome.host === false)).toBe(true);
    h.jump(60_000); // past the separate limit on new seats
    const more = Array.from({ length: 6 }, (_, i) => h.join(`B${i}`, '203.0.113.60'));
    expect(more.every((c) => c.peer.closed === null)).toBe(true);
    const overflow = resume(h, more[0]!, false, '203.0.113.61');
    expect(rejected(overflow)).toBe('blocked');
    expect(more[0]!.peer.closed).toBeNull(); // the seat stays where it was
    expect(h.lobby.stats().players).toBe(12);
    // Taking a seat back from where it already counts is always allowed.
    expect(resume(h, moved[0]!, false, '203.0.113.61').welcome.pid).toBe(first[0]!.pid);
  });

  it('holds leaving and joining again to a burst of 8, then one every 5 s', () => {
    const h = createLobby();
    const attempt = (): Client => {
      const c = h.join('Churn', '203.0.113.70');
      if (!rejected(c)) leave([c]);
      return c;
    };
    for (let i = 0; i < 8; i++) expect(rejected(attempt()), `${i}`).toBeUndefined();
    expect(rejected(attempt())).toBe('blocked');
    h.jump(5001);
    expect(rejected(attempt())).toBeUndefined();
    expect(rejected(attempt())).toBe('blocked');
    expect(rejected(h.join('Neighbour', '203.0.113.71'))).toBeUndefined();
  });

  it('does not limit this PC, but does limit everyone behind an untrusted forwarder together', () => {
    const h = createLobby();
    const forwarded = Array.from({ length: 7 }, () => h.connect('forwarded', false).hello({ name: 'Tunnel' }));
    expect(forwarded.slice(0, 6).every((c) => c.peer.closed === null)).toBe(true);
    expect(rejected(forwarded[6]!)).toBe('blocked');
    const local = Array.from({ length: 20 }, () => h.connect('loopback', true).hello({ name: 'Local' }));
    expect(local.every((c) => c.peer.closed === null)).toBe(true);
  });

  it('keeps the old rate allowances with a seat, and closes a flood', () => {
    const h = createLobby();
    const [a, b] = h.joinMany(2);
    for (let i = 0; i < 1000; i++) a!.send({ t: 'ping', id: i, c: 0, rtt: 0 });
    expect(a!.peer.closed).toBe(CLOSE.rate);
    expect(a!.peer.all('pong').length).toBeLessThanOrEqual(31);
    const back = resume(h, a!, false);
    for (let i = 0; i < 30; i++) back.send({ t: 'ping', id: i, c: 0, rtt: 0 });
    expect(back.peer.all('pong').length).toBeLessThanOrEqual(2);
    expect(b!.peer.closed).toBeNull();
  });

  it('shares one allowance of log lines between all rooms', () => {
    const h = createLobby();
    for (let i = 0; i < 60; i++) h.join(`Fill${i}`);
    expect(h.logs.length).toBeLessThanOrEqual(31);
    expect(h.logs[0]).toMatch(/^room 1: Fill0 joined$/);
  });

  it('says goodbye to everyone when it closes, and takes nobody afterwards', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    const waiting = h.join('Waiting');
    const silent = h.connect();
    h.lobby.close();
    for (const c of [...r.drivers.map((d) => d.client), waiting]) {
      expect(c.peer.last('notice')).toEqual({ t: 'notice', code: 'shutdown' });
      expect(c.peer.closed).toBe(CLOSE.shutdown);
    }
    expect(silent.peer.closed).toBe(CLOSE.shutdown);
    expect(h.authorities[0]!.disposed).toBe(true);
    expect(h.join().peer.closed).toBe(CLOSE.shutdown);
    expect(h.lobby.stats()).toEqual({ connections: 0, pending: 0, players: 0, rooms: 0, racing: 0 });
    expect(() => h.lobby.tick()).not.toThrow();
  });

  it('leaves a private room as it was: a host, a code and seats for 7 guests', () => {
    let now = 0;
    const rng = createRng(3);
    const room = new Room({
      build: BUILD, code: CODE, hostKey: HOST_KEY, hostInfo: { code: CODE, addresses: [], port: 24565 },
      now: () => now, random: (out) => { for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256); },
      tracks: () => fakeFacts, createAuthority: (o) => new FakeAuthority(o),
    });
    const connect = (address: string, loopback: boolean): Client => {
      const peer = new FakePeer();
      return new Client(peer, room.connect(peer, address, loopback));
    };
    const host = connect('loopback', true).hello({ hostKey: HOST_KEY, name: 'Host' });
    const guests = Array.from({ length: 8 }, (_, i) => connect(`203.0.113.${i}`, false).hello({ code: CODE }));
    expect(guests.filter((g) => g.peer.last('welcome'))).toHaveLength(7);
    expect(guests[7]!.peer.last('reject')!.why).toBe('full');
    for (const g of guests.slice(0, 7)) g.send({ t: 'ready', on: true });
    for (let i = 0; i < 1000; i++) {
      now += 100;
      room.tick();
    }
    // Nothing starts by itself and nobody is dropped for waiting.
    expect(host.peer.last('load')).toBeUndefined();
    expect(host.peer.last('lobby')!.lobby.match).toBeNull();
    expect(room.accepting()).toBe(false);
    expect(room.takeSeats()).toEqual([]);
    expect(room.stats().players).toBe(8);
  });
});

// ───────────────────────── players who hold a race up ─────────────────────────

/** Sends one state from this player's grid spot, which it has never left: what keeps a parked boat from timing out. */
function park(h: Lobby, c: Client, distanceGained = 0): void {
  const load = c.peer.last('load');
  const go = c.peer.last('go');
  if (!load || !go || go.raceId !== load.setup.raceId) return;
  const grid = fakeFacts.gridStart(load.setup.grid.find((e) => e.pid === c.pid)!.gridSlot);
  const tick = Math.max(0, Math.floor(((h.now() - go.t0) * 120) / 1000));
  c.binary(statePacket({ tick, x: grid.x, z: grid.z, distance: grid.distance + distanceGained, raceId: go.raceId }));
}

const retiredAs = (c: Client, slot: number): string[] =>
  c.peer.all('retire').filter((m) => m.slot === slot).map((m) => m.why);
const leftOut = (c: Client): boolean => c.peer.last('notice')?.code === 'idle' && c.peer.closed === CLOSE.idle;
/** Seconds after the latest race's GO, which is 4 s after its t0. */
const sinceGo = (h: Lobby, c: Client): number => (h.now() - c.peer.last('go')!.t0 - 4000) / 1000;

describe('a player who never loads', () => {
  const stalled = () => {
    const h = createLobby();
    const players = h.joinMany(3) as [Client, Client, Client];
    launch(h, players);
    const { raceId, grid } = players[0].peer.last('load')!.setup;
    const slotOf = (c: Client): number => grid.find((e) => e.pid === c.pid)!.slot;
    const loaded = (...who: Client[]): void => { for (const c of who) c.send({ t: 'loaded', raceId }); };
    return { h, players, slotOf, loaded };
  };

  it('is waited for 30 s once everyone else has loaded, then removed with their seat and token', () => {
    const { h, players: [a, b, staller], slotOf, loaded } = stalled();
    h.advance(5000);
    loaded(a);
    h.advance(10_000);
    loaded(b);
    h.advance(MATCH.lastLoaderMs - 500);
    expect(a.peer.last('go')).toBeUndefined();
    expect(staller.peer.closed).toBeNull();
    h.advance(700);
    expect(a.peer.last('go')).toBeDefined();
    expect(retiredAs(a, slotOf(staller))).toEqual(['noload']);
    expect(leftOut(staller)).toBe(true);
    expect([a.peer.closed, b.peer.closed]).toEqual([null, null]);
    h.settle();
    expect(pidsIn(a)).toEqual(pidsOf([a, b]));
    expect(resume(h, staller, true).welcome.pid).not.toBe(staller.pid);
  });

  it('cannot do it twice: the next race of those who stayed starts as soon as they have loaded', () => {
    const { h, players: [a, b, staller], loaded } = stalled();
    loaded(a, b);
    h.advance(MATCH.lastLoaderMs + 200);
    expect(leftOut(staller)).toBe(true);
    const r = runningRace(h as unknown as Harness, a, [b]);
    finishRace(r);
    ready([a, b]);
    h.advance(MATCH.countdownMs + 400);
    const next = a.peer.last('load')!.setup;
    expect(next.raceId).not.toBe(r.raceId);
    expect(next.grid.filter((e) => e.pid !== 0)).toHaveLength(2);
    const goes = a.peer.all('go').length;
    for (const c of [a, b]) c.send({ t: 'loaded', raceId: next.raceId });
    expect(a.peer.all('go')).toHaveLength(goes + 1);
  });

  it('is waited for up to 90 s, and no longer, while two or more are still loading', () => {
    const { h, players: [a, b, c], slotOf, loaded } = stalled();
    loaded(a);
    h.advance(MATCH.loadTimeoutMs - 1000, 500);
    expect(a.peer.last('go')).toBeUndefined();
    h.advance(1500);
    expect(a.peer.last('go')).toBeDefined();
    expect([retiredAs(a, slotOf(b)), retiredAs(a, slotOf(c))]).toEqual([['noload'], ['noload']]);
    expect([leftOut(b), leftOut(c), a.peer.closed]).toEqual([true, true, null]);
  });

  it('is removed too when nobody loads, which also stops the race', () => {
    const { h, players } = stalled();
    h.advance(MATCH.loadTimeoutMs + 500, 500);
    expect(players.map(leftOut)).toEqual([true, true, true]);
    h.settle();
    expect(h.lobby.stats()).toEqual({ connections: 0, pending: 0, players: 0, rooms: 0, racing: 0 });
  });
});

describe('a boat that goes nowhere', () => {
  it('is out of the race 60 s after GO, however many states it sends, and loses its seat', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(3));
    const [a, b, parked] = r.drivers as [Driver, Driver, Driver];
    // The others race slowly; the parked boat says every 5 s that it is still on its grid spot.
    for (let s = 5; s <= 59; s += s < 55 ? 5 : 4) {
      r.drive(480 + s * 120, 5, [a, b], 60);
      park(h, parked.client);
    }
    expect(a.client.peer.all('retire')).toHaveLength(0);
    expect(parked.client.peer.closed).toBeNull();
    r.drive(480 + 61 * 120, 5, [a, b], 60);
    expect(retiredAs(a.client, parked.slot)).toEqual(['idle']);
    expect(leftOut(parked.client)).toBe(true);
    expect([a.client.peer.closed, b.client.peer.closed, h.lobby.stats().racing]).toEqual([null, null, 1]);
  });

  it('keeps its seat if it had got going before it stopped', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    const [a, stops] = r.drivers as [Driver, Driver];
    r.drive(480 + 3 * 120); // both reach 300 m
    for (let s = 8; s <= 68; s += 5) {
      r.drive(480 + s * 120, 5, [a], 60);
      stops.tick = 480 + s * 120;
      stops.state();
    }
    expect(retiredAs(a.client, stops.slot)).toEqual(['idle']);
    expect(stops.client.peer.closed).toBeNull();
    expect(stops.client.peer.all('notice')).toHaveLength(0);
    h.settle();
    expect(pidsIn(a.client)).toContain(stops.client.pid);
  });

  it('is not confused with a very slow one: 2 m/s is racing', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    r.drive(480 + 125 * 120, 2, r.drivers, 60);
    expect(r.drivers[0]!.client.peer.all('retire')).toHaveLength(0);
    expect(h.lobby.stats().racing).toBe(1);
  });

  it('that only claims to creep forward is ended by the race cap, with the race', () => {
    const h = createLobby();
    const r = race(h, h.joinMany(2));
    const [slow, creeper] = r.drivers as [Driver, Driver];
    const cap = matchedRaceRules(DEFAULT_LAPS, fakeFacts.mainLength).capS;
    expect(cap).toBe(135);
    // It never moves; every 50 s it says it has gained another 110 m, which the checks on distance allow.
    let claimed = 0;
    for (let s = 5; s <= cap; s += 5) {
      r.drive(480 + s * 120, 3, [slow], 60);
      if (s % 50 === 0) claimed += 110;
      park(h, creeper.client, claimed);
    }
    expect(slow.client.peer.all('retire')).toHaveLength(0);
    expect(slow.client.peer.last('results')).toBeUndefined();
    r.goTo(480 + (cap + 2) * 120);
    expect(slow.client.peer.last('results')).toBeDefined();
    expect(creeper.client.peer.closed).toBeNull();
  });

  it('is capped by the length of the course: beyond twice par, and well short of a private race', () => {
    const facts = cachedTrackFacts();
    const courses = TRACKS.filter((t) => t.playable);
    expect(courses.length).toBeGreaterThan(0);
    for (const t of courses) {
      const [minutes, rest] = t.parTime.split(':').map(Number);
      const { capS } = matchedRaceRules(DEFAULT_LAPS, facts(t.id as (typeof TRACK_IDS)[number]).mainLength);
      expect(capS, t.id).toBeGreaterThan(2 * (minutes! * 60 + rest!));
      expect(capS, t.id).toBeLessThanOrEqual(480);
      expect(capS, t.id).toBeLessThan(RACE_CAP_S);
    }
  });

  it('is left alone in a private room, whose host can remove it: no 60 s rule and no shorter cap', () => {
    const t = createHarness();
    const r = startRace(1, t);
    const park2 = (): void => { for (const c of [r.host, ...r.guests]) park(t as unknown as Lobby, c); };
    // Both stay on their grid spots, saying so every 50 s, for longer than a matched race could last.
    const run = (until: number): void => {
      let said = -Infinity;
      while ((t.now() - r.t0) / 1000 - 4 < until) {
        if (t.now() - said >= 50_000) {
          said = t.now();
          park2();
        }
        t.advance(1000);
      }
    };
    run(RACE_CAP_S - 5);
    expect(r.host.peer.all('retire')).toHaveLength(0);
    expect(r.host.peer.last('results')).toBeUndefined();
    run(RACE_CAP_S + 8);
    expect(r.host.peer.last('results')).toBeDefined();
    expect([r.guests[0]!.peer.closed, t.room.stats().players]).toEqual([null, 2]);
    t.room.close();
  });
});

describe('few addresses cannot keep a lobby to themselves', () => {
  /**
   * An address that wants every room: while it has fewer than 6 seats it keeps two of them waiting for a race (so that
   * each pair that races is followed by another), readies them, says each race is loaded and then leaves every boat on
   * its grid spot, with just enough states not to time out.
   */
  function squatter(h: Lobby, address: string, most: number = MATCH_LIMITS.seatsPerAddress) {
    let seats: Client[] = [];
    const all: Client[] = [];
    const answered = new Set<string>();
    let parkedAt = h.now();
    return {
      all,
      get seats(): Client[] { return seats; },
      act(): void {
        seats = seats.filter((c) => c.peer.closed === null);
        const waiting = (): number => seats.filter((c) => roomOf(c).phase === 'lobby').length;
        while (seats.length < most && waiting() < 2) {
          const c = h.join('Squat', address);
          if (rejected(c)) break;
          all.push(c);
          seats.push(c);
        }
        const keepAlive = h.now() - parkedAt >= 50_000;
        if (keepAlive) parkedAt = h.now();
        for (const c of seats) {
          const load = c.peer.last('load');
          const key = `${c.pid} ${load?.setup.raceId}`;
          if (load && !answered.has(key)) {
            answered.add(key);
            c.send({ t: 'loaded', raceId: load.setup.raceId });
          }
          const room = roomOf(c);
          const me = room.players.find((p) => p.pid === c.pid);
          if ((room.phase === 'lobby' || room.phase === 'results') && me && !me.ready) c.send({ t: 'ready', on: true });
          if (keepAlive) park(h, c);
        }
      },
    };
  }

  it('lets a third address in at any time while two squat with parked boats, and takes their boats out', () => {
    const h = createLobby();
    const first = squatter(h, '203.0.113.1');
    const second = squatter(h, '203.0.113.2');
    const run = (ms: number, each?: () => void): void => {
      for (let t = 0; t < ms; t += 500) {
        first.act();
        // The second waits until the first is racing, so that it cannot be put into the same room.
        if (first.all.some((c) => c.peer.last('load'))) second.act();
        h.advance(500);
        each?.();
      }
    };
    run(22_000);
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, racing: 2 });

    // A newcomer every 2 s for 11 minutes. (The review that found this had 329 of 345 of its own refused.)
    let probes = 0;
    let refused = 0;
    let busiest = 0;
    let steps = 0;
    run(11 * 60_000, () => {
      busiest = Math.max(busiest, h.lobby.stats().rooms);
      if (++steps % 4 !== 0) return;
      const probe = h.join('Probe');
      probes++;
      if (rejected(probe)) refused++;
      else leave([probe]);
    });
    expect([probes, refused]).toEqual([330, 0]);
    // Two addresses are in two rooms at most, so a lobby of four always has two left for others.
    expect(busiest).toBeLessThanOrEqual(3);
    // Their boats did not stay: the clock took them out of the races, and out of their seats.
    const removed = [...first.all, ...second.all].filter(leftOut);
    expect(removed.length).toBeGreaterThanOrEqual(8);
    for (const c of removed) {
      const slot = c.peer.last('load')!.setup.grid.find((e) => e.pid === c.pid)!.slot;
      expect(['idle', 'timeout']).toContain(retiredAs(c, slot)[0]);
    }

    // And two honest players meet and race while the squatting goes on, in a room of their own or in one that waits.
    const honest = [h.join('Real'), h.join('Also real')];
    expect(honest.map(rejected)).toEqual([undefined, undefined]);
    h.settle();
    expect(pidsIn(honest[0]!)).toEqual(expect.arrayContaining(pidsOf(honest)));
    ready(honest);
    run(MATCH.countdownMs + 1500);
    const [one, two] = honest.map((c) => c.peer.last('load')?.setup.raceId);
    expect([one !== undefined, two]).toEqual([true, one]);
  });

  it('gives a one-room lobby back within about a minute of GO when one address parks two boats in it', () => {
    const h = createLobby({ maxRooms: 1 });
    const squat = squatter(h, '203.0.113.1', 2);
    while (!squat.seats[0]?.peer.last('go')) {
      squat.act();
      h.advance(500);
    }
    const bots = [...squat.seats];
    expect(rejected(h.join('Early'))).toBe('full');
    let parkedAt = h.now();
    while (!bots.every(leftOut)) {
      h.advance(500);
      if (h.now() - parkedAt >= 20_000) {
        parkedAt = h.now();
        for (const c of bots) park(h, c);
      }
      expect(sinceGo(h, bots[0]!)).toBeLessThan(62);
    }
    h.settle();
    expect(h.lobby.stats()).toMatchObject({ rooms: 0, players: 0 });
    expect(rejected(h.join('Later'))).toBeUndefined();
  });
});

describe('one room for each outside address', () => {
  const HOME = '203.0.113.80';

  it('takes a second player from an address into its room while it races, to wait there for the next race', () => {
    const h = createLobby();
    const a = h.join('Ann', HOME);
    const b = h.join('Bo');
    const r = race(h, [a, b]);
    const c = h.join('Cat', HOME);
    expect(c.welcome).toMatchObject({ raceId: 0, slot: -1, lobby: { phase: 'racing' } });
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, racing: 1, players: 3 });
    // Anyone else still goes elsewhere.
    const other = h.join('Else');
    h.settle();
    expect(pidsIn(other)).toEqual([other.pid]);
    leave([other]);
    finishRace(r);
    ready([a, b]);
    h.settle();
    // Whoever was not in the race is not waited for: they have no button that asks for the next one.
    expect(roomOf(a).phase).toBe('lobby');
    expect(pidsIn(c)).toEqual(pidsOf([a, b, c]));
    ready([c]);
    h.advance(MATCH.countdownMs + 300);
    expect(c.peer.last('load')!.setup.grid.filter((e) => e.pid !== 0)).toHaveLength(3);
  });

  it('never gives it a second room: a full one, or one about to start, turns it away', () => {
    const full = createLobby();
    full.join('Ann', HOME);
    full.joinMany(SLOTS - 1);
    expect(rejected(full.join('Bo', HOME))).toBe('blocked');
    expect(full.lobby.stats()).toMatchObject({ rooms: 1, players: SLOTS });
    expect(rejected(full.join('Stranger'))).toBeUndefined();

    const closing = createLobby();
    closing.join('Ann', HOME);
    ready([closing.join('Bo')]);
    closing.advance(MATCH.joinCloseMs + 500);
    expect(rejected(closing.join('Cat', HOME))).toBe('blocked');
    expect(closing.lobby.stats()).toMatchObject({ rooms: 1, players: 2 });
  });

  it('keeps k addresses to k rooms through resumes: no seat may bring its new address a second room', () => {
    const h = createLobby();
    const mine = [h.join('A1', HOME), h.join('A2', HOME)];
    launch(h, mine);
    const theirs = [h.join('B1', '203.0.113.81'), h.join('B2', '203.0.113.81')];
    launch(h, theirs);
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, racing: 2 });
    expect(rejected(resume(h, mine[0]!, true, '203.0.113.81'))).toBe('blocked');
    expect(mine[0]!.peer.closed).toBeNull(); // the seat stays where it was
    // To an address with no seat elsewhere, or back to the same room, a seat may move.
    expect(resume(h, mine[0]!, true, '203.0.113.82').welcome.pid).toBe(mine[0]!.pid);
    expect(resume(h, theirs[0]!, true, '203.0.113.81').welcome.pid).toBe(theirs[0]!.pid);
  });
});

describe('merging rooms and the ready limit', () => {
  it('cannot hold ready players for ever by moving them from room to room', () => {
    const h = createLobby();
    const honest = [h.join('H1'), h.join('H2')] as [Client, Client];
    const [h1] = honest;
    ready(honest);
    const bots: Client[] = [];
    const bot = (): void => { bots.push(h.join('Bot')); };
    const started = (): boolean => h1.peer.last('load') !== undefined;
    const since = h.now();
    let waitLeft = 61;
    let longest = 0;
    while (!started() && h.now() - since < 600_000) {
      // Fill the victims' room, open another of 7, then empty the victims' room until it is the smaller one.
      for (let i = 0; i < SLOTS && !started() && pidsIn(h1).length < SLOTS; i++) {
        bot();
        h.settle();
      }
      for (let i = 0; i < 7; i++) bot();
      h.settle();
      while (!started() && pidsIn(h1).length > 5) {
        const inRoom = bots.find((c) => c.peer.closed === null && !rejected(c) && pidsIn(h1).includes(c.pid));
        if (!inRoom) break;
        leave([inRoom]);
        h.advance(150, 50);
      }
      for (let t = 0; t < 13_000 && !started(); t += 500) {
        h.advance(500);
        const now = roomOf(h1).match!.waitLeft;
        if (now === 0) continue;
        expect(now, 'the wait started again').toBeLessThanOrEqual(waitLeft);
        waitLeft = now;
      }
      longest = h.now() - since;
    }
    expect(longest).toBeLessThanOrEqual(MATCH.holdMaxMs + MATCH.countdownMs + 2000);
    const { grid } = h1.peer.last('load')!.setup;
    expect(grid.filter((e) => e.pid !== 0).map((e) => e.pid).sort((a, b) => a - b)).toEqual(pidsOf(honest));
  });

  it('moves the younger wait into the older one, though the older room is the smaller', () => {
    const h = createLobby();
    const first = h.joinMany(3, 'A');
    const r = race(h, first);
    const [x, y] = h.joinMany(2, 'B') as [Client, Client];
    finishRace(r);
    ready([x]); // the second room starts waiting now
    const since = h.now();
    ready([first[0]!]); // back in its lobby 30 s after the results, the first room waits too: a younger wait
    h.advance(MATCH.resultsMs + 300);
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, players: 5 });
    expect(pidsIn(y)).toEqual(pidsOf([...first, x, y]));
    const left = roomOf(y).match!.waitLeft;
    expect(left).toBeGreaterThanOrEqual(20);
    expect(left).toBeLessThanOrEqual(Math.ceil((since + MATCH.holdMaxMs - h.now()) / 1000) + 1);
    h.advance(since + MATCH.holdMaxMs + 300 - h.now());
    expect(leftOut(y)).toBe(true);
    expect(x.peer.closed).toBeNull();
  });

  it('keeps two waits apart once the older room takes no more players', () => {
    const h = createLobby();
    const racing = h.joinMany(2, 'A');
    const r = race(h, racing);
    const waiting = h.joinMany(2, 'B');
    r.drive(480 + 15 * 120);
    ready([waiting[0]!]); // some 15 s before the results, so 45 s before the first room is back
    const since = h.now();
    finishRace(r);
    ready([racing[0]!]);
    h.advance(MATCH.resultsMs + 300);
    expect(h.now() - since).toBeGreaterThan(MATCH.joinCloseMs);
    expect(h.now() - since).toBeLessThan(MATCH.holdMaxMs);
    expect(roomOf(racing[0]!).phase).toBe('lobby');
    expect(h.lobby.stats()).toMatchObject({ rooms: 2, players: 4 });
    expect(pidsIn(waiting[0]!)).toEqual(pidsOf(waiting));
  });
});

// ───────────────────────── messages per address ─────────────────────────

describe('what one address may send', () => {
  const six = (h: Lobby, address: (i: number) => string): Client[] =>
    Array.from({ length: 6 }, (_, i) => h.join(`Six${i}`, address(i)));

  /** One second of these players, in 100 ms slices, each sending this many a second of each kind. */
  function send(
    h: Lobby, clients: Client[], rate: { states: number; effects: number; pings: number; claims: number },
  ): void {
    for (let slice = 0; slice < 10; slice++) {
      for (const c of clients) {
        if (c.peer.closed !== null) continue;
        for (let i = 0; i < rate.states / 10; i++) c.binary(statePacket({ tick: 1, x: 0, raceId: 1 }));
        for (let i = 0; i < rate.effects / 10; i++) c.binary(fxPacket(1, [{}]));
        for (let i = 0; i < rate.pings / 10; i++) c.send({ t: 'ping', id: 1, c: 0, rtt: 0 });
        for (let i = 0; i < rate.claims / 10; i++) c.send({ t: 'claim', raceId: 1, kind: 'pickup', index: 0, tick: 1 });
      }
      h.advance(100);
    }
  }

  it('is room enough for six honest racers there, with a network stall that delivers everything at once', () => {
    const h = createLobby();
    const clients = six(h, () => '203.0.113.90');
    const honest = { states: 30, effects: 40, pings: 10, claims: 0 };
    for (let s = 0; s < 90; s++) send(h, clients, honest);
    // Nine seconds of everyone's queue in one go.
    h.advance(9000);
    for (const c of clients) {
      for (let i = 0; i < 9 * 30; i++) c.binary(statePacket({ tick: 1, x: 0, raceId: 1 }));
      for (let i = 0; i < 80; i++) c.binary(fxPacket(1, [{}]));
      for (let i = 0; i < 9; i++) c.send({ t: 'ping', id: i, c: 0, rtt: 0 });
    }
    for (let s = 0; s < 30; s++) send(h, clients, honest);
    expect(clients.map((c) => c.peer.closed)).toEqual(new Array(6).fill(null));
  });

  it('is less than six connections’ own limits: six that send all those allow are cut off, if at one address', () => {
    // 150 a second each, which each connection's own limits allow.
    const flood = { states: 90, effects: 40, pings: 10, claims: 10 };
    const apart = createLobby();
    const spread = six(apart, (i) => `203.0.113.${100 + i}`);
    for (let s = 0; s < 60; s++) send(apart, spread, flood);
    expect(spread.map((c) => c.peer.closed)).toEqual(new Array(6).fill(null));

    const h = createLobby();
    const together = six(h, () => '203.0.113.90');
    const neighbour = h.join('Neighbour', '203.0.113.91');
    for (let s = 0; s < 60; s++) send(h, [...together, neighbour], flood);
    expect(together.filter((c) => c.peer.closed === CLOSE.rate).length).toBeGreaterThanOrEqual(1);
    expect(together.every((c) => c.peer.closed === null || c.peer.closed === CLOSE.rate)).toBe(true);
    expect(neighbour.peer.closed).toBeNull();
  });

  it('is not renewed by reconnecting, and is kept in a small table', () => {
    const table = new AddressAllowances(2);
    const a = table.for('a', 0);
    expect(a.all.take(0, ADDRESS_RATES.all[1])).toBe(true);
    expect(table.for('a', 0)).toBe(a);
    expect(table.for('a', 0).all.take(0)).toBe(false);
    table.for('b', 0);
    table.for('c', 0);
    expect(table.size).toBe(2);
    expect(table.for('a', 0)).not.toBe(a); // forgotten as the oldest: it starts full again
  });
});

// ───────────────────────── twelve players ─────────────────────────

describe('a race of 12 players', () => {
  const twelve = Array.from({ length: SLOTS }, (_, i) => ({
    pid: i + 1, name: `H${i}`, boat: 'valkyrie' as const, livery: 0 as const, gold: false,
  }));

  it('has a grid with no computer boat, which clients accept', () => {
    const setup = buildRaceSetup(9, 'solaris', 3, 4242, twelve);
    expect(setup.grid.map((e) => e.pid)).toEqual(twelve.map((e) => e.pid));
    expect(setup.grid.map((e) => e.rival)).toEqual(new Array(SLOTS).fill(-1));
    expect(setup.grid.map((e) => e.gridSlot).sort((a, b) => a - b)).toEqual(Array.from({ length: SLOTS }, (_, i) => i));
    expect(parseServerMessage(JSON.stringify({ t: 'load', setup }))).not.toBeNull();
  });

  for (const track of onlineCourses()) {
    it(`runs the real race authority on ${track}, which owns no boat and sends no empty packet`, { timeout: 60_000 }, () => {
      const setup = buildRaceSetup(9, track, 3, 4242, twelve);
      const packets: [number, number][] = [];
      const authority = new AuthorityRace(setup, {
        binary: (bytes) => packets.push([bytes[0]!, bytes[1]!]),
        claim: () => {}, smash: () => {}, bump: () => {}, finished: () => {}, catastrophe: () => {},
      });
      for (let tick = 1; tick <= 1200; tick++) {
        authority.step();
        if (tick % 4 === 0) authority.flush();
      }
      // No state packet at all: it has no boat of its own. Effects, if any, must hold at least one.
      expect(packets.filter(([type, count]) => type === 1 || count === 0)).toEqual([]);
      expect(authority.ledger([], 0).rows).toHaveLength(SLOTS);
      const standings = authority.finalStandings();
      expect(standings.map((r) => r.slot).sort((a, b) => a - b)).toEqual(Array.from({ length: SLOTS }, (_, i) => i));
      authority.dispose();
    });
  }

  it('starts from a full lobby room and runs there with the real authority', { timeout: 60_000 }, () => {
    const h = createLobby({ createAuthority: createRaceAuthority, tracks: cachedTrackFacts(), courses: ['solaris'] });
    const players = h.joinMany(SLOTS);
    launch(h, players);
    const { setup } = players[11]!.peer.last('load')!;
    expect(setup.grid.filter((e) => e.pid !== 0)).toHaveLength(SLOTS);
    for (const c of players) c.send({ t: 'loaded', raceId: setup.raceId });
    expect(players[0]!.peer.last('go')).toBeDefined();
    h.advance(14_000, 8);
    expect(h.logs.join('\n')).not.toMatch(/bad packet|failed|internal error|aborted/);
    expect(players[0]!.peer.all('ledger').length).toBeGreaterThanOrEqual(10);
    expect(players.every((c) => c.peer.closed === null && c.peer.binaries.every((b) => b.bytes[1]! > 0))).toBe(true);
    expect(h.lobby.stats()).toMatchObject({ rooms: 1, racing: 1, players: SLOTS });
  });
});

// ───────────────────────── a whole race ─────────────────────────

describe('two players on the multiplayer screen', () => {
  it('are matched, race a random course through the real authority, and the lobby accepts what they send', {
    timeout: 240_000,
  }, () => {
    const rng = createRng(11);
    let lobby: Matchmaker | null = null;
    const net = createNetWorld({
      delayMs: 40, jitterMs: 10,
      server: (env) => (lobby = new Matchmaker({
        build: BUILD, now: env.now, log: env.log, createAuthority: env.createAuthority, tracks: cachedTrackFacts(),
        random: (out) => { for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256); },
      })),
    });
    const ann = net.player('Ann', false, 0);
    const bo = net.player('Bo', false, 123_456);
    net.run(1500);
    expect([ann.session.phase, bo.session.phase]).toEqual(['lobby', 'lobby']);
    expect(ann.session.lobbyInfo!.players.map((p) => p.name).sort()).toEqual(['Ann', 'Bo']);
    expect([ann.session.isHost, bo.session.isHost]).toEqual([false, false]);
    ann.session.setReady(true);
    bo.session.setReady(true);
    net.run(4000);
    expect(bo.session.lobbyInfo!.match!.startsIn).toBeGreaterThan(0);
    // The rest of the countdown, the load, 1.5 s to t0, 4 s on the grid and about 10 s of racing.
    net.run(20_000);
    expect([ann.session.phase, bo.session.phase]).toEqual(['racing', 'racing']);
    expect(onlineCourses()).toContain(ann.setup!.track);
    expect(bo.setup).toEqual(ann.setup);
    expect(ann.setup!.grid.filter((e) => e.pid !== 0)).toHaveLength(2);
    const authority = net.authorities[0]!.peer;
    expect(authority.tick).toBeGreaterThan(480 + 8 * 120);
    for (const p of [ann, bo]) {
      expect(p.peer!.tick).toBeGreaterThan(480 + 8 * 120);
      expect(net.received.states.get(p.slot)!).toBeGreaterThan(200);
      // The other player's boat is where its owner has it, give or take the delay.
      const other = p === ann ? bo : ann;
      const proxy = p.peer!.sim.boats[p.peer!.localOf(other.slot)]!.position;
      const truth = other.peer!.sim.boats[0]!.position;
      expect(Math.hypot(proxy.x - truth.x, proxy.z - truth.z)).toBeLessThan(25);
    }
    expect([ann.serverCloses, bo.serverCloses, ann.ended, bo.ended, ann.aborted, bo.aborted]).toEqual([[], [], [], [], [], []]);
    expect(net.h.logs.join('\n')).not.toMatch(/invalid|refused|bad packet|failed|timeout|retired|internal error/);
    expect(lobby!.stats()).toMatchObject({ rooms: 1, racing: 1, players: 2 });
    lobby!.close();
  });
});
