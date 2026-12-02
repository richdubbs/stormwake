import { afterEach, describe, expect, it } from 'vitest';
import { createRng } from '../src/core/math';
import { RIVALS } from '../src/game/rivals';
import { CLOSE, HEADER_BYTES, PROTOCOL, STATE_BYTES, TRACK_IDS } from '../src/net/protocol/constants';
import { parseServerMessage, type ResultRow } from '../src/net/protocol/messages';
import { FLAG, REC, writeHeader } from '../src/net/protocol/wire';
import { PENDING_LINKS_MAX, Room, type RoomOptions } from '../src/net/room/Room';
import { unavailableAuthority } from '../src/net/room/authority';
import { MOVE } from '../src/net/room/checks';
import { buildRaceSetup } from '../src/net/room/raceSetup';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import {
  BUILD, CODE, Driver, FakeAuthority, HOST_KEY, createHarness, fakeFacts, fxKind, fxPacket, lobbyWith, runningRace,
  seconds, startRace, statePacket, tickAt, type Client, type Harness, type HarnessOptions, type Race,
} from './net.room.harness';

// Every message any room sends must be one the client accepts.
const harnesses: Harness[] = [];
const make = (options?: HarnessOptions): Harness => {
  const h = createHarness(options);
  harnesses.push(h);
  return h;
};
const race = (guests = 1, laps = 3, h = make()): Race => startRace(guests, h, laps);
afterEach(() => {
  for (const h of harnesses.splice(0)) for (const p of h.peers) expect(p.invalid).toEqual([]);
});

const reason = (c: Client) => c.peer.last('reject')?.why;
/** Drops a client's socket and brings the player back on a new one. */
const reconnect = (h: Harness, c: Client, keepRace: boolean, address = '203.0.113.77', loopback = false): Client => {
  const token = c.token;
  c.link.gone();
  return h.connect(address, loopback).hello({ resume: token, keepRace, name: 'Whoever' });
};
const LINE = 3000;
/** Drives to the line, reports the finish as the owner does, and returns the race time. */
function crossLine(r: Race, d: Driver, speed = 100, along: Driver[] = []): number {
  const tick = Math.ceil(Math.max(d.tick, 480) + ((LINE + 1 - d.x) * 120) / speed);
  r.drive(tick - 6, speed, [d, ...along]);
  r.goTo(tick);
  d.x += (speed * 6) / 120;
  d.tick = tick;
  const time = seconds(tick);
  d.finish(time);
  d.state({ flags: FLAG.FINISHED });
  return time;
}
const rowOf = (rows: ResultRow[], slot: number) => rows.find((x) => x.slot === slot)!;

describe('logging in', () => {
  it('lets a guest in with the code as people type it, and tells it nothing about the host', () => {
    const h = make();
    const c = h.connect().hello({ code: 'k7qm-2xwd', name: 'Ana' });
    expect(c.welcome).toMatchObject({ host: false, hostInfo: null, raceId: 0, slot: -1 });
    expect(c.peer.loggedIn).toBe(true);
    expect(c.welcome.lobby.players.map((p) => p.name)).toEqual(['Ana']);
    expect(c.token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('makes a host only of the right key from this machine', () => {
    const h = make();
    const host = h.host();
    expect(host.welcome.host).toBe(true);
    expect(host.welcome.hostInfo).toMatchObject({ code: CODE, port: 24565 });
    const outsider = h.connect('203.0.113.5').hello({ hostKey: HOST_KEY });
    expect(reason(outsider)).toBe('code');
    expect(outsider.peer.closed).toBe(CLOSE.code);
    const guestWithKey = h.connect('203.0.113.6').hello({ hostKey: HOST_KEY, code: CODE });
    expect(guestWithKey.welcome.host).toBe(false);
    const wrongKey = h.connect('loopback', true).hello({ hostKey: 'f'.repeat(32) });
    expect(reason(wrongKey)).toBe('code');
  });

  it('says nothing about its version or build until the login has succeeded', () => {
    const h = make();
    const wrong = h.connect('203.0.113.1').hello({ code: 'ZZZZZZZZ', build: 'x', proto: 99 });
    expect(wrong.peer.last('reject')).toEqual({ t: 'reject', why: 'code', proto: 0, build: '' });
    for (let i = 0; i < 4; i++) h.connect('203.0.113.1').hello({ code: 'ZZZZZZZZ' });
    const blocked = h.connect('203.0.113.1').hello({ code: CODE });
    expect(blocked.peer.last('reject')).toEqual({ t: 'reject', why: 'blocked', proto: 0, build: '' });
    expect(blocked.peer.closed).toBe(CLOSE.blocked);
    expect(h.peers.every((p) => p.raw.every((text) => !text.includes(BUILD)))).toBe(true);
  });

  it('reports a version mismatch only to someone who could log in, even one whose hello has other fields', () => {
    const h = make();
    const old = h.connect().hello({ code: CODE, build: 'older-build' });
    expect(old.peer.last('reject')).toEqual({ t: 'reject', why: 'version', proto: PROTOCOL, build: BUILD });
    expect(old.peer.closed).toBe(CLOSE.version);
    const newer = h.connect().send({
      t: 'hello', proto: PROTOCOL + 1, build: BUILD, code: CODE, hostKey: '', resume: '', somethingNew: true,
    });
    expect(reason(newer)).toBe('version');
  });

  it('seats 7 guests and keeps the host’s seat free; a held guest still has a seat', () => {
    const h = make();
    const guests = Array.from({ length: 7 }, () => h.guest());
    guests[0]!.link.gone();
    const eighth = h.guest();
    expect(reason(eighth)).toBe('full');
    expect(eighth.peer.closed).toBe(CLOSE.full);
    expect(h.host().welcome.host).toBe(true);
    h.advance(60_100);
    expect(h.guest().welcome.host).toBe(false);
  });

  it('refuses a bad name or a malformed hello after the login', () => {
    const h = make();
    for (const fields of [{ name: 'café' }, { name: '' }, { name: 'x'.repeat(40) }, { extra: 1 } as object]) {
      const c = h.connect().hello({ code: CODE, ...fields });
      expect(reason(c)).toBe('bad');
      expect(c.peer.closed).toBe(CLOSE.protocol);
    }
    expect(h.room.stats().players).toBe(0);
  });

  it('closes on anything but a hello first, and on a second hello', () => {
    const h = make();
    expect(h.connect().send({ t: 'ping', id: 1, c: 0, rtt: 0 }).peer.closed).toBe(CLOSE.protocol);
    expect(h.connect().binary(statePacket({ tick: 1, x: 0, raceId: 1 })).peer.closed).toBe(CLOSE.protocol);
    const junk = h.connect();
    junk.link.text('{not json');
    expect(junk.peer.closed).toBe(CLOSE.protocol);
    expect(h.guest().hello({ code: CODE }).peer.closed).toBe(CLOSE.protocol);
    expect(h.guest().send({ t: 'closed', raceId: 1 }).peer.closed).toBe(CLOSE.protocol);
    const long = h.guest();
    long.link.text(`{"t":"ping","id":1,"c":0,"rtt":0}${' '.repeat(2048)}`);
    expect(long.peer.closed).toBe(CLOSE.protocol);
  });

  it('gives a connection 5 s to say hello', () => {
    const h = make();
    const silent = h.connect();
    h.advance(4900);
    expect(silent.peer.closed).toBeNull();
    h.advance(200);
    expect(silent.peer.closed).toBe(CLOSE.hello);
  });

  it('never holds more than its limit of connections that have not logged in', () => {
    const h = make();
    const silent = Array.from({ length: 500 }, () => h.connect());
    expect(h.room.stats().pending).toBe(PENDING_LINKS_MAX);
    expect(silent[0]!.peer.closed).toBe(CLOSE.hello);
  });

  it('blocks an address for 10 minutes after 5 bad logins, and only that address', () => {
    const h = make();
    for (let i = 0; i < 5; i++) expect(reason(h.connect('203.0.113.9').hello({ code: 'ZZZZZZZZ' }))).toBe('code');
    expect(reason(h.connect('203.0.113.9').hello({ code: CODE }))).toBe('blocked');
    expect(h.guest().welcome.host).toBe(false);
    h.jump(600_001);
    expect(h.connect('203.0.113.9').hello({ code: CODE }).welcome.host).toBe(false);
  });

  it('never locks the real host out, even when its loopback address is blocked', () => {
    const h = make();
    for (let i = 0; i < 5; i++) h.connect('loopback', true).hello({ code: 'ZZZZZZZZ' });
    expect(reason(h.connect('loopback', true).hello({ code: CODE }))).toBe('blocked');
    expect(h.host().welcome.host).toBe(true);
  });

  it('under failures from more than 512 addresses, keeps the host and returning players in and only slows newcomers', () => {
    const h = make();
    const friend = h.guest('Regular', '203.0.113.20');
    const address = (i: number) => `2001:db8:${(i >> 8).toString(16)}:${(i & 255).toString(16)}::/64`;
    let answered = 0;
    for (let i = 0; i < 3000; i++) {
      if (reason(h.connect(address(i)).hello({ code: 'ZZZZZZZZ' })) === 'code') answered++;
    }
    // 512 get an answer while the table fills; after that all unknown addresses share one small allowance.
    expect(answered).toBeLessThanOrEqual(512 + 21);
    expect(h.host().welcome.host).toBe(true);
    friend.link.gone();
    expect(h.connect('203.0.113.21').hello({ resume: friend.token }).welcome.pid).toBe(friend.pid);
    expect(reason(h.connect('203.0.113.22').hello({ code: CODE }))).toBe('blocked');
    h.jump(1000);
    expect(h.connect('203.0.113.22').hello({ code: CODE }).welcome.host).toBe(false); // slowed, not locked out
  });

  it('gives duplicate and reserved names a suffix', () => {
    const h = make();
    const names = ['Ana', 'ana', 'YOU', 'Vance', 'ABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNOP'].map((n) => {
      const c = h.guest(n);
      return c.welcome.lobby.players.find((p) => p.pid === c.pid)!.name;
    });
    expect(names).toEqual(['Ana', 'ana2', 'YOU2', 'Vance2', 'ABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNO2']);
  });

  it('refuses a weak or non-canonical join code and a weak host key', () => {
    const options: RoomOptions = {
      build: BUILD, code: CODE, hostKey: HOST_KEY, hostInfo: { code: CODE, addresses: [], port: 1 }, now: () => 0,
      random: (out) => out.fill(7), tracks: () => fakeFacts, createAuthority: unavailableAuthority,
    };
    expect(() => new Room({ ...options, code: 'AAAAAAAA' })).toThrow(/join code/);
    expect(() => new Room({ ...options, code: 'k7qm2xwd' })).toThrow(/canonical/);
    expect(() => new Room({ ...options, hostKey: '0'.repeat(32) })).toThrow(/host key/);
    expect(() => new Room({ ...options, build: 'two\nlines' })).toThrow(/build/);
    expect(() => new Room(options)).not.toThrow();
  });

  it('cuts the host’s address list to what a client accepts', () => {
    const addresses = ['x'.repeat(65), ...Array.from({ length: 30 }, (_, i) => `192.0.2.${i}`)];
    const h = make({ room: { hostInfo: { code: CODE, addresses, port: 24565 } } });
    expect(h.host().welcome.hostInfo!.addresses).toEqual(addresses.slice(1, 13));
  });
});

describe('tokens and seats', () => {
  it('a token brings the same player back; a newer socket replaces the older one for good', () => {
    const h = make();
    const first = h.guest('Ana');
    const second = h.connect('203.0.113.50').hello({ resume: first.token, name: 'Ana' });
    expect(first.peer.closed).toBe(CLOSE.replaced);
    expect(second.pid).toBe(first.pid);
    first.link.gone(); // the old socket's close arrives late
    h.settle();
    expect(second.peer.last('lobby')!.lobby.players).toMatchObject([{ pid: first.pid, connected: true }]);
    first.send({ t: 'leave' });
    expect(h.room.stats().players).toBe(1);
  });

  it('gives the host’s seat back only to this machine, even with the host’s token', () => {
    const h = make();
    const host = h.host();
    const thief = h.connect('203.0.113.66').hello({ resume: host.token });
    expect(reason(thief)).toBe('code');
    expect(host.peer.closed).toBeNull();
    const back = h.connect('loopback', true).hello({ resume: host.token });
    expect(back.welcome).toMatchObject({ host: true, pid: host.pid });
    expect(host.peer.closed).toBe(CLOSE.replaced);
  });

  it('holds a dropped player’s seat for 60 s, after which the token is dead', () => {
    const h = make();
    const host = h.host();
    const guest = h.guest();
    guest.link.gone();
    h.advance(59_000, 1000);
    expect(h.room.stats().players).toBe(2);
    h.advance(1500, 100);
    h.settle();
    expect(host.peer.last('lobby')!.lobby.players).toHaveLength(1);
    expect(reason(h.connect().hello({ resume: guest.token }))).toBe('code');
  });

  it('leaving frees the seat at once and kills the token', () => {
    const h = make();
    const guest = h.guest();
    guest.send({ t: 'leave' });
    expect(guest.peer.closed).toBe(1000);
    expect(h.room.stats().players).toBe(0);
    expect(reason(h.connect().hello({ resume: guest.token }))).toBe('code');
  });

  it('a kick removes the player, kills the token and bans the address until restart', () => {
    const h = make();
    const host = h.host();
    const guest = h.guest('Rude', '203.0.113.80');
    host.send({ t: 'kick', pid: guest.pid });
    expect(guest.peer.last('notice')).toEqual({ t: 'notice', code: 'kicked' });
    expect(guest.peer.closed).toBe(CLOSE.kicked);
    h.jump(10 * 3_600_000);
    expect(reason(h.connect('203.0.113.80').hello({ code: CODE }))).toBe('blocked');
    expect(reason(h.connect('203.0.113.80').hello({ resume: guest.token }))).toBe('blocked');
    expect(reason(h.connect('203.0.113.81').hello({ resume: guest.token }))).toBe('code');
  });

  it('cannot ban this machine or the shared forwarder address, but still kills the token', () => {
    const h = make();
    const host = h.host();
    for (const [address, loopback] of [['loopback', true], ['forwarded', false]] as const) {
      const guest = h.connect(address, loopback).hello({ code: CODE, name: 'Local' });
      host.send({ t: 'kick', pid: guest.pid });
      expect(guest.peer.closed).toBe(CLOSE.kicked);
      expect(reason(h.connect(address, loopback).hello({ resume: guest.token }))).toBe('code');
      expect(h.connect(address, loopback).hello({ code: CODE }).welcome.host).toBe(false);
    }
    host.send({ t: 'kick', pid: host.pid });
    expect(host.peer.closed).toBeNull();
  });
});

describe('phase and role gates', () => {
  it('closes a guest that sends any host command', () => {
    const h = make();
    h.host();
    const commands = [
      { t: 'setup', track: 'ironvale', laps: 2 }, { t: 'start' }, { t: 'kick', pid: 1 }, { t: 'toLobby' },
    ];
    for (const command of commands) expect(h.guest().send(command).peer.closed, command.t).toBe(CLOSE.protocol);
    expect(h.room.stats().phase).toBe('lobby');
  });

  it('starts only when every other connected player is ready', () => {
    const { h, host, guests } = lobbyWith(2, make());
    guests[1]!.send({ t: 'ready', on: false });
    host.send({ t: 'start' });
    expect(host.peer.last('load')).toBeUndefined();
    guests[1]!.link.gone(); // a held player does not hold up the start, and is not in the race
    host.send({ t: 'start' });
    const setup = host.peer.last('load')!.setup;
    expect(setup.grid.filter((e) => e.pid !== 0).map((e) => e.pid)).toEqual([host.pid, guests[0]!.pid]);
    expect(h.room.stats().phase).toBe('loading');
  });

  it('takes a setup that names an open course and silently ignores one that names a course the game has not opened', () => {
    for (const id of TRACK_IDS) {
      const { h, host, guests } = lobbyWith(1, make());
      host.send({ t: 'setup', track: id, laps: 2 });
      host.send({ t: 'start' });
      h.settle();
      const open = TRACK_BY_ID[id].playable;
      const setup = host.peer.last('load')!.setup;
      expect(setup.track, id).toBe(open ? id : 'solaris'); // a locked course never reaches a race
      expect(setup.laps, id).toBe(open ? 2 : 3); // the whole setup is dropped, not just the course
      expect(host.peer.closed, id).toBeNull();
      expect(guests[0]!.peer.closed, id).toBeNull();
    }
  });

  it('silently ignores race traffic in the lobby', () => {
    const { h, host, guests } = lobbyWith(1, make());
    const g = guests[0]!;
    g.send({ t: 'claim', raceId: 1, kind: 'pickup', index: 0, tick: 600 });
    g.send({ t: 'loaded', raceId: 1 });
    g.send({ t: 'finish', raceId: 1, time: 20, best: 10 });
    g.binary(statePacket({ tick: 600, x: 0, raceId: 1 }));
    g.binary(fxPacket(1, [{ tick: 600 }]));
    host.send({ t: 'toLobby' });
    h.settle();
    expect(g.peer.closed).toBeNull();
    expect(host.peer.binaries).toHaveLength(0);
    expect(h.authorities).toHaveLength(0);
  });

  it('silently ignores lobby commands and race data while loading', () => {
    const { h, host, guests } = lobbyWith(1, make());
    const g = guests[0]!;
    host.send({ t: 'start' });
    const { raceId } = host.peer.last('load')!.setup;
    g.send({ t: 'pick', boat: 'kraken', livery: 2, gold: true });
    g.send({ t: 'ready', on: false });
    host.send({ t: 'setup', track: 'ironvale', laps: 1 });
    host.send({ t: 'start' });
    g.binary(statePacket({ tick: 1, x: 0, raceId }));
    g.send({ t: 'claim', raceId, kind: 'pickup', index: 0, tick: 600 });
    h.settle();
    const lobby = host.peer.last('lobby')!.lobby;
    expect(lobby).toMatchObject({ phase: 'loading', track: 'solaris', laps: 3 });
    expect(lobby.players[1]).toMatchObject({ boat: 'valkyrie', ready: true });
    expect(host.peer.all('load')).toHaveLength(1);
    expect(host.peer.binaries).toHaveLength(0);
    expect(g.peer.closed).toBeNull();
  });

  it('ignores lobby commands while racing', () => {
    const r = race();
    r.guests[0]!.send({ t: 'pick', boat: 'kraken', livery: 2, gold: true });
    r.guests[0]!.send({ t: 'ready', on: true });
    r.host.send({ t: 'setup', track: 'ironvale', laps: 1 });
    r.host.send({ t: 'start' });
    r.h.settle();
    expect(r.host.peer.last('lobby')!.lobby).toMatchObject({ phase: 'racing', track: 'solaris' });
    expect(r.h.authorities).toHaveLength(1);
  });

  it('ignores anything carrying another race id', () => {
    const r = race();
    r.drive(900);
    const [, d] = r.drivers;
    const other = (r.raceId % 65535) + 1;
    r.host.peer.clear();
    d!.client.send({ t: 'claim', raceId: other, kind: 'pickup', index: 3, tick: 900 });
    d!.client.send({ t: 'finish', raceId: other, time: 20, best: 10 });
    d!.client.send({ t: 'bump', raceId: other, to: 0, tick: 900, dvx: 1, dvz: 0, dyaw: 0, x: d!.x, y: 0, z: 0 });
    d!.client.binary(statePacket({ tick: 912, x: d!.x, z: d!.z, raceId: other }));
    d!.client.binary(fxPacket(other, [{ tick: 900, x: d!.x }]));
    expect(r.host.peer.messages.filter((m) => m.t !== 'ledger' && m.t !== 'lobby')).toEqual([]);
    expect(r.host.peer.binaries).toHaveLength(0);
    expect(d!.client.peer.closed).toBeNull();
  });

  it('a newcomer waits in the lobby: it gets no race data and its race traffic is ignored', () => {
    const r = race();
    const late = r.h.guest('Late');
    expect(late.welcome).toMatchObject({ raceId: 0, slot: -1, lobby: { phase: 'racing' } });
    r.drive(960);
    late.binary(statePacket({ tick: 960, x: 0, raceId: r.raceId }));
    late.send({ t: 'claim', raceId: r.raceId, kind: 'pickup', index: 3, tick: 960 });
    expect(late.peer.binaries).toHaveLength(0);
    expect(late.peer.all('ledger')).toHaveLength(0);
    expect(late.peer.closed).toBeNull();
    expect(r.authority.claims).toEqual([]);
  });

  it('ignores a retired player’s race data', () => {
    const r = race(2);
    const d = r.drivers[1]!;
    r.drive(1080);
    expect(r.authority.states.some((s) => s.slot === d.slot)).toBe(true);
    const back = reconnect(r.h, d.client, false);
    expect(r.host.peer.last('retire')).toMatchObject({ slot: d.slot, why: 'left' });
    r.host.peer.clear();
    const count = r.authority.states.length;
    back.binary(statePacket({ tick: 1092, x: d.x, z: d.z, raceId: r.raceId }));
    back.binary(fxPacket(r.raceId, [{ tick: 1080, x: d.x, z: d.z }]));
    back.send({ t: 'claim', raceId: r.raceId, kind: 'pickup', index: 4, tick: 1080 });
    back.send({ t: 'finish', raceId: r.raceId, time: 31, best: 10 });
    expect(r.authority.states).toHaveLength(count);
    expect(r.authority.claims).toEqual([]);
    expect(r.host.peer.binaries).toEqual([]);
    expect(back.peer.closed).toBeNull();
  });

  it('coalesces lobby updates, so one player toggling cannot multiply traffic', () => {
    const h = make();
    const host = h.host();
    const guest = h.guest();
    h.settle();
    host.peer.clear();
    for (let i = 0; i < 25; i++) guest.send({ t: 'ready', on: i % 2 === 0 });
    h.advance(95, 5);
    expect(host.peer.all('lobby').length).toBeLessThanOrEqual(1);
  });
});

describe('the grid', () => {
  it('puts humans together from position min(8, 12 - H) and fills the rest with rivals', () => {
    for (const humans of [1, 2, 5, 8]) {
      const entrants = Array.from({ length: humans }, (_, i) => ({
        pid: 10 - i, name: `H${i}`, boat: 'valkyrie' as const, livery: 0 as const, gold: false,
      }));
      const setup = buildRaceSetup(5, 'ironvale', 2, 1234, entrants);
      expect(parseServerMessage(JSON.stringify({ t: 'load', setup }))).not.toBeNull();
      const people = setup.grid.slice(0, humans);
      expect(people.map((e) => e.pid)).toEqual(entrants.map((e) => e.pid).sort((a, b) => a - b));
      const base = Math.min(8, 12 - humans);
      expect(people.map((e) => e.gridSlot).sort((a, b) => a - b))
        .toEqual(Array.from({ length: humans }, (_, i) => base + i));
      expect(setup.grid.slice(humans).map((e) => e.pilot)).toEqual(RIVALS.slice(0, 12 - humans).map((r) => r.name));
      expect(buildRaceSetup(5, 'ironvale', 2, 1234, entrants)).toEqual(setup);
    }
  });

  it('a full room of 8 humans gets a load message its clients accept', () => {
    const r = race(7);
    const people = r.setup.grid.filter((e) => e.pid !== 0);
    expect(people).toHaveLength(8);
    expect(new Set(people.map((e) => e.pid)).size).toBe(8);
  });
});

describe('the load barrier and the clock', () => {
  it('builds the authority before go, then sets t0 1500 ms ahead and does not step before it', () => {
    let builtAt = -1;
    let goSent = false;
    const h: Harness = make({
      room: {
        createAuthority: (o) => {
          goSent = h.peers.some((p) => p.last('go') !== undefined);
          h.jump(700); // building a track takes a while: the lead must not shrink
          builtAt = h.now();
          const a = new FakeAuthority(o);
          h.authorities.push(a);
          return a;
        },
      },
    });
    const r = startRace(1, h);
    expect(goSent).toBe(false);
    expect(r.t0).toBe(builtAt + 1500);
    r.h.advance(1490, 10);
    expect(r.authority.steps).toBe(0);
    r.h.advance(510, 10);
    expect(r.authority.steps).toBeGreaterThanOrEqual(59);
    expect(r.authority.steps).toBeLessThanOrEqual(61);
  });

  it('steps at most 24 times per call, flushes after each batch and catches up', () => {
    const r = race();
    r.goTo(600);
    const before = r.authority.steps;
    r.h.jump(5000);
    r.h.room.tick();
    expect(r.authority.steps - before).toBe(24);
    expect(r.authority.longestBatch).toBeLessThanOrEqual(24);
    r.h.advance(500, 4);
    expect(r.authority.steps).toBeGreaterThanOrEqual(1260);
    expect(r.authority.flushes).toBeGreaterThan(40);
  });

  it('sends the ledger once a second', () => {
    const r = race();
    r.drive(480);
    r.host.peer.clear();
    r.drive(480 + 600);
    expect(r.host.peer.all('ledger').length).toBeGreaterThanOrEqual(4);
    expect(r.host.peer.all('ledger').length).toBeLessThanOrEqual(6);
  });

  it('retires whoever has not loaded after 120 s, and starts for the rest', () => {
    const { h, host, guests } = lobbyWith(1, make());
    host.send({ t: 'start' });
    const { raceId, grid } = host.peer.last('load')!.setup;
    host.send({ t: 'loaded', raceId });
    // The straggler stays connected, it just never finishes loading.
    h.advance(119_000, 1000);
    expect(host.peer.last('go')).toBeUndefined();
    h.advance(1500, 100);
    expect(host.peer.last('go')).toBeDefined();
    const slot = grid.find((e) => e.pid === guests[0]!.pid)!.slot;
    expect(host.peer.last('retire')).toMatchObject({ slot, why: 'noload' });
    expect(guests[0]!.peer.last('go')).toBeUndefined();
    expect(h.authorities[0]!.retired).toEqual([slot]);
  });

  it('aborts when nobody loads', () => {
    const { h, host } = lobbyWith(1, make());
    host.send({ t: 'start' });
    h.advance(121_000, 500);
    expect(host.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
    expect(h.room.stats().phase).toBe('lobby');
    expect(h.authorities).toHaveLength(0);
  });

  it('does not wait for a player whose held seat has expired', () => {
    const { h, host, guests } = lobbyWith(1, make());
    host.send({ t: 'start' });
    host.send({ t: 'loaded', raceId: host.peer.last('load')!.setup.raceId });
    guests[0]!.link.gone();
    h.advance(61_000, 500);
    expect(host.peer.last('go')).toBeDefined();
  });

  for (const [name, createAuthority] of [
    ['a failing authority', () => { throw new Error('no memory'); }],
    ['the placeholder used until the real one exists', unavailableAuthority],
  ] as const) {
    it(`returns to the lobby with ${name}, and the room keeps working`, () => {
      const h = make({ room: { createAuthority } });
      const { host, guests } = lobbyWith(1, h);
      for (let attempt = 0; attempt < 2; attempt++) {
        host.send({ t: 'start' });
        const { raceId } = host.peer.last('load')!.setup;
        host.send({ t: 'loaded', raceId });
        guests[0]!.send({ t: 'loaded', raceId });
        expect(guests[0]!.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
        expect(host.peer.last('go')).toBeUndefined();
        expect(h.room.stats().phase).toBe('lobby');
        guests[0]!.send({ t: 'ready', on: true });
      }
      expect(h.logs.some((line) => line.includes('race simulation failed'))).toBe(true);
    });
  }
});

describe('human states', () => {
  it('are re-encoded with the sender’s slot and go to the others and the authority only', () => {
    const r = race(2);
    r.drive(960);
    const [host, a, b] = r.drivers;
    for (const p of r.drivers) p.client.peer.clear();
    r.goTo(972);
    a!.tick = 972;
    a!.x += 5;
    a!.state({ slot: host!.slot }); // claims to be the host's boat
    expect(host!.client.peer.states().map((s) => s[REC.SLOT])).toEqual([a!.slot]);
    expect(b!.client.peer.states().map((s) => s[REC.SLOT])).toEqual([a!.slot]);
    expect(a!.client.peer.binaries).toHaveLength(0);
    expect(r.authority.states[r.authority.states.length - 1]).toMatchObject({ slot: a!.slot, tick: 972 });
    expect(host!.client.peer.binaries[0]).toMatchObject({ droppable: true });
    expect(host!.client.peer.binaries[0]!.bytes).toHaveLength(HEADER_BYTES + STATE_BYTES);
  });

  it('close the sender on two records, a wrong length or a record that cannot be decoded', () => {
    const r = race(3);
    r.drive(900);
    const [, a, b, c] = r.drivers;
    a!.client.binary(statePacket({ tick: 912, x: a!.x, raceId: r.raceId }, 2));
    expect(a!.client.peer.closed).toBe(CLOSE.protocol);
    const short = statePacket({ tick: 912, x: b!.x, raceId: r.raceId }).slice(0, 40);
    b!.client.binary(short);
    expect(b!.client.peer.closed).toBe(CLOSE.protocol);
    const bad = statePacket({ tick: 912, x: c!.x, raceId: r.raceId });
    new DataView(bad).setUint8(HEADER_BYTES + 1, 128);
    c!.client.binary(bad);
    expect(c!.client.peer.closed).toBe(CLOSE.protocol);
    expect(r.h.room.stats().phase).toBe('racing');
  });

  it('that are implausible are neither forwarded nor simulated, and 120 in 10 s retire the slot', () => {
    const r = race();
    r.drive(900);
    const d = r.drivers[1]!;
    const seen = r.authority.states.length;
    r.host.peer.clear();
    for (let i = 0; i < 119; i++) d.state({ x: d.x + 5000 });
    expect(r.host.peer.states()).toHaveLength(0);
    expect(r.authority.states).toHaveLength(seen);
    expect(r.host.peer.last('retire')).toBeUndefined();
    d.state({ x: d.x + 5000 });
    expect(r.host.peer.last('retire')).toMatchObject({ slot: d.slot, why: 'invalid' });
  });

  it('are checked from the grid on: a first report cannot be anywhere, or far ahead', () => {
    const r = race();
    r.goTo(482);
    r.host.peer.clear();
    const d = r.drivers[1]!;
    d.tick = 482;
    d.state({ x: 2000 });
    d.tick = 484;
    d.state({ distance: 100000 });
    expect(r.host.peer.states()).toHaveLength(0);
    d.tick = 486;
    d.state();
    expect(r.host.peer.states()).toHaveLength(1);
  });
});

describe('effects', () => {
  const slam = fxKind('slam');

  it('are charged per record, so 16 to a packet buys nothing', () => {
    const r = race();
    r.drive(900);
    const d = r.drivers[1]!;
    r.host.peer.clear();
    const packet = fxPacket(r.raceId, Array.from({ length: 16 }, () => ({ kind: slam, tick: 900, x: d.x, z: d.z })));
    const started = r.h.now();
    let sent = 0;
    while (d.client.peer.closed === null && sent < 200) {
      d.client.binary(packet);
      sent++;
      r.h.advance(25, 25);
    }
    const spent = (r.h.now() - started) / 1000;
    expect(r.host.peer.effects().length).toBeLessThanOrEqual(80 + 40 * spent + 1);
    expect(d.client.peer.closed).toBe(CLOSE.rate);
    expect(sent).toBeLessThan(40);
  });

  it('leave an honest rate alone', () => {
    const r = race();
    r.drive(900);
    const d = r.drivers[1]!;
    r.host.peer.clear();
    for (let i = 0; i < 60; i++) {
      r.h.advance(100);
      d.client.binary(fxPacket(r.raceId, [{ kind: slam, tick: 900 + i * 12, x: d.x, z: d.z, value: 0.5 }]));
      r.drive(912 + i * 12, 100);
    }
    expect(r.host.peer.effects().length).toBeGreaterThanOrEqual(55);
    expect(d.client.peer.closed).toBeNull();
  });

  it('carry the sender’s slot, clamped values and only what may be forwarded', () => {
    const r = race(2);
    r.drive(960);
    const [host, a, b] = r.drivers;
    for (const p of r.drivers) p.client.peer.clear();
    const here = { tick: 960, x: a!.x, y: 0, z: a!.z };
    const packet = fxPacket(r.raceId, [
      { ...here, kind: slam, slot: host!.slot, other: host!.slot, value: 1 },
      { ...here, kind: slam, x: a!.x + 500 }, // far from the sender's boat
      { ...here, kind: slam, tick: 200 }, // long past
      { ...here, kind: slam, tick: 2000 }, // the future
      { ...here, kind: fxKind('collide:boat'), other: b!.slot }, // allowed: a human with a higher slot
      { ...here, kind: fxKind('collide:boat'), other: host!.slot }, // the lower slot sends this one
      { ...here, kind: fxKind('aegis'), other: 7 }, // an AI is involved: the authority sends it
      { ...here, kind: fxKind('aegis'), other: -1 },
    ]);
    // writeFx clamps, so forge the loud value straight into the bytes.
    new DataView(packet).setFloat32(HEADER_BYTES + 8, 100000, true);
    a!.client.binary(packet);
    const got = host!.client.peer.effects();
    expect(got.map((e) => [e.slot, e.kind, e.other])).toEqual([
      [a!.slot, slam, -1], [a!.slot, fxKind('collide:boat'), b!.slot],
    ]);
    expect(got[0]!.value).toBe(1);
    expect(a!.client.peer.effects()).toHaveLength(0);
    expect(r.authority.states.every((s) => s.slot !== -1)).toBe(true);
  });

  it('close the sender when a value is outside what the wire allows at all', () => {
    const r = race();
    r.drive(960);
    const packet = fxPacket(r.raceId, [{ kind: slam, tick: 960 }, { kind: slam, tick: 960 }]);
    new DataView(packet).setFloat32(HEADER_BYTES + 28 + 8, 100001, true);
    r.host.peer.clear();
    r.guests[0]!.binary(packet);
    expect(r.guests[0]!.peer.closed).toBe(CLOSE.protocol);
    expect(r.host.peer.effects()).toHaveLength(0);
  });
});

describe('claims', () => {
  it('that fit are relayed to the others and the authority, rebuilt from checked values', () => {
    const r = race(2);
    r.drive(1080); // 100 m/s from about -40: now near x = 460
    const [host, a, b] = r.drivers;
    for (const p of r.drivers) p.client.peer.clear();
    // JSON keeps the last of a repeated key: what goes out must be built from the parsed values.
    a!.client.link.text(
      `{"t":"claim","raceId":${r.raceId},"kind":"pickup","index":39,"tick":1080,"index":4}`,
    );
    const expected = { t: 'claim', raceId: r.raceId, kind: 'pickup', index: 4, tick: 1080, slot: a!.slot };
    expect(host!.client.peer.last('claim')).toEqual(expected);
    expect(b!.client.peer.last('claim')).toEqual(expected);
    expect(host!.client.peer.raw.some((text) => text.includes('"index":39'))).toBe(false);
    expect(a!.client.peer.last('claim')).toBeUndefined();
    expect(r.authority.claims).toEqual([[a!.slot, 'pickup', 4, 1080]]);
  });

  it('are refused when far away, out of range, not live, stale, repeated or from before GO', () => {
    const r = race();
    r.drive(1080);
    const d = r.drivers[1]!;
    d.claim('pickup', 20); // 1.6 km ahead
    d.claim('pickup', 200); // no such item
    d.claim('hazard', 3); // not live in arcade
    d.claim('pickup', 3, 479);
    d.claim('pickup', 3, 1080 + 61);
    d.claim('pickup', 3, 600); // where the boat was nowhere near it
    expect(r.authority.claims).toEqual([]);
    d.claim('pickup', 4);
    d.claim('pickup', 4);
    d.claim('pickup', 4, 1081);
    expect(r.authority.claims).toHaveLength(1);
  });

  it('replayed after a reconnect are judged once the states reach them, along a drivable path', () => {
    const r = race();
    r.drive(600);
    const [hostDriver, d] = r.drivers;
    d!.client.link.gone();
    r.drive(1800, 100, [hostDriver!]);
    const back = r.h.connect().hello({ resume: d!.client.token, keepRace: true });
    expect(back.welcome.raceId).toBe(r.raceId);
    const offline = new Driver(back, d!.slot, 0, r.raceId);
    const startX = d!.x;
    const tickWhenAt = (x: number): number => Math.round(600 + (x - startX) * 1.2);
    r.host.peer.clear();
    for (const index of [1, 2, 3]) offline.claim('pickup', index, tickWhenAt(100 + 100 * index));
    offline.claim('pickup', 30, 1500); // 3 km away
    offline.claim('pickup', 8, tickWhenAt(400) + 5); // 500 m from the last claim an instant later
    expect(r.authority.claims).toEqual([]); // nothing yet from after the gap
    offline.tick = 1800;
    offline.x = startX + 1000;
    offline.z = d!.z;
    offline.state();
    expect(r.authority.claims.map((c) => c[2])).toEqual([1, 2, 3]);
    expect(r.host.peer.all('claim').map((c) => c.index)).toEqual([1, 2, 3]);
  });

  it('waiting for states that never come expire', () => {
    const r = race();
    r.drive(1080);
    const d = r.drivers[1]!;
    r.goTo(1080 + 60);
    d.claim('pickup', 4, 1080 + 90); // ahead of this boat's states
    r.drive(4000, 100, [r.drivers[0]!]);
    d.tick = 4000;
    d.x += (100 * (4000 - 1080)) / 120;
    d.state();
    expect(r.authority.claims).toEqual([]);
  });
});

describe('smash and bump', () => {
  it('reach only the owner of the target', () => {
    const r = race(2);
    r.drive(960);
    const [host, a, b] = r.drivers;
    for (const p of r.drivers) p.client.peer.clear();
    a!.bump(host!.slot, { x: (a!.x + host!.x) / 2, z: 0 });
    expect(host!.client.peer.last('bump')).toMatchObject({ from: a!.slot, to: host!.slot, dvx: 3 });
    expect(b!.client.peer.last('bump')).toBeUndefined();
    expect(a!.client.peer.last('bump')).toBeUndefined();
    expect(r.authority.bumps).toEqual([]);
  });

  it('on an AI boat reach only the authority, checked against where the authority said it was', () => {
    const r = race();
    r.drive(960);
    const [, a] = r.drivers;
    const ai = r.authority.aiSlots[0]!;
    for (const p of r.drivers) p.client.peer.clear();
    a!.bump(ai); // the room has only seen it on the grid, far behind
    expect(r.authority.bumps).toEqual([]);
    r.authority.sendAi({ slot: ai, tick: 960, x: a!.x + 6, z: a!.z });
    a!.bump(ai);
    expect(r.authority.bumps.map(([from, to]) => [from, to])).toEqual([[a!.slot, ai]]);
    expect(r.drivers.every((d) => d.client.peer.last('bump') === undefined)).toBe(true);
  });

  it('from across the map are dropped, whatever the tick', () => {
    const r = race();
    const [host, a] = r.drivers;
    r.drive(1440, 40, [host!]);
    r.drive(1440, 140, [a!]);
    expect(Math.abs(a!.x - host!.x)).toBeGreaterThan(500);
    host!.client.peer.clear();
    // The victim's real, current position and a current tick, from 800 m away.
    for (const tick of [1440, 1441, 1500, 1440 - 240]) {
      a!.bump(host!.slot, { tick, x: host!.x, z: host!.z });
    }
    expect(host!.client.peer.all('bump')).toHaveLength(0);
  });

  it('outside the tick window, on oneself or on a retired boat are dropped', () => {
    const r = race(2);
    r.drive(1440);
    const [host, a, b] = r.drivers;
    b!.client.send({ t: 'leave' });
    host!.client.peer.clear();
    a!.bump(host!.slot, { tick: 1440 - 241 });
    a!.bump(host!.slot, { tick: 1440 + 61 });
    a!.bump(a!.slot);
    a!.bump(b!.slot);
    expect(host!.client.peer.all('bump')).toHaveLength(0);
    expect(a!.client.peer.all('bump')).toHaveLength(0);
    expect(r.authority.bumps).toEqual([]);
    a!.bump(host!.slot, { x: (a!.x + host!.x) / 2, z: 0 }); // the same hit made properly does arrive
    expect(host!.client.peer.all('bump')).toHaveLength(1);
  });

  it('a smash needs Aegis; one sent just before the state that shows it is held for that state', () => {
    const r = race();
    r.drive(960);
    const [host, a] = r.drivers;
    host!.client.peer.clear();
    a!.smash(host!.slot);
    r.drive(984);
    expect(host!.client.peer.all('smash')).toHaveLength(0);
    r.goTo(996);
    a!.tick = 996;
    a!.x += 10;
    a!.smash(host!.slot, { x: a!.x - 3, z: 0 });
    host!.tick = 996;
    host!.x += 10;
    host!.state();
    expect(host!.client.peer.all('smash')).toHaveLength(0);
    a!.state({ flags: FLAG.AEGIS });
    expect(host!.client.peer.all('smash')).toHaveLength(1);
    expect(host!.client.peer.last('smash')).toMatchObject({ from: a!.slot, k: 0.8, side: 1 });
  });

  it('a held smash does not outlive its half second', () => {
    const r = race();
    r.drive(960);
    const [host, a] = r.drivers;
    r.goTo(972);
    host!.client.peer.clear();
    a!.smash(host!.slot, { tick: 972 });
    r.drive(1200, 100, [host!]);
    a!.tick = 972;
    a!.x += 10;
    a!.state({ flags: FLAG.AEGIS });
    expect(host!.client.peer.all('smash')).toHaveLength(0);
  });

  it('close the sender whose smash direction is longer than a direction', () => {
    const r = race();
    r.drive(960);
    r.drivers[1]!.smash(r.drivers[0]!.slot, { rx: 1.01, rz: 1.01 });
    expect(r.guests[0]!.peer.closed).toBe(CLOSE.protocol);
  });

  it('never push harder than 12 m/s, counting both parts together', () => {
    const r = race();
    r.drive(960);
    const [host, a] = r.drivers;
    a!.bump(host!.slot, { dvx: 12, dvz: -12, x: (a!.x + host!.x) / 2, z: 0 });
    const got = host!.client.peer.last('bump')!;
    expect(Math.hypot(got.dvx, got.dvz)).toBeLessThanOrEqual(12);
    expect(got.dvx).toBeCloseTo(-got.dvz, 9);
  });

  /** Everyone converges on one spot, so every pair is in reach. */
  const huddle = (r: Race): void => {
    const from = r.drivers.map((d) => d.x);
    for (let tick = 492; tick <= 960; tick += 12) {
      r.goTo(tick);
      r.drivers.forEach((d, i) => {
        d.x = from[i]! + (200 - from[i]!) * ((tick - 480) / 480);
        d.tick = tick;
        d.state();
      });
    }
  };

  it('between one pair are limited to 2 a second (burst 3)', () => {
    const r = race();
    huddle(r);
    const [host, a] = r.drivers;
    host!.client.peer.clear();
    for (let i = 0; i < 8; i++) a!.bump(host!.slot);
    expect(host!.client.peer.all('bump')).toHaveLength(3);
  });

  it('on one boat are limited over all attackers together', () => {
    const r = race(7);
    huddle(r);
    const [victim, ...attackers] = r.drivers;
    victim!.client.peer.clear();
    for (const attacker of attackers) for (let i = 0; i < 3; i++) attacker.bump(victim!.slot);
    expect(victim!.client.peer.all('bump')).toHaveLength(8);
    expect(attackers.every((d) => d.client.peer.closed === null)).toBe(true);
  });

  it('flooded close the connection', () => {
    const r = race();
    r.drive(960);
    const a = r.drivers[1]!;
    for (let i = 0; i < 400 && a.client.peer.closed === null; i++) a.bump(r.drivers[0]!.slot);
    expect(a.client.peer.closed).toBe(CLOSE.rate);
  });
});

describe('finishing', () => {
  it('an honest finish is broadcast to everyone and given to the authority', () => {
    const r = race();
    const [host, a] = r.drivers;
    const time = crossLine(r, a!, 100, [host!]);
    for (const d of r.drivers) {
      expect(d.client.peer.last('finished')).toMatchObject({ slot: a!.slot, time });
    }
    expect(r.authority.finishes).toEqual([[a!.slot, time, time / 3]]);
    r.h.advance(1100);
    expect(host!.client.peer.last('ledger')!.ledger).toMatchObject({ deadline: time + 120 });
    expect(rowOf(host!.client.peer.last('ledger')!.ledger.rows as never, a!.slot)).toMatchObject({ finish: time });
    a!.finish(time - 1);
    expect(host!.client.peer.all('finished')).toHaveLength(1);
  });

  it('refuses a finish that could not have happened, noting it once', () => {
    const r = race();
    r.drive(1680); // 10 s in, about 960 m
    const a = r.drivers[1]!;
    a.finish(10.5); // 2 km short
    a.finish(50); // in the future
    a.finish(9);
    a.finish(10, 0);
    expect(r.host.peer.all('finished')).toHaveLength(0);
    expect(r.h.logs.filter((l) => l.includes('a finish from'))).toHaveLength(1);
    expect(a.client.peer.closed).toBeNull();
  });
});

describe('the end of a race', () => {
  const results = (r: Race) => r.host.peer.last('results')?.rows;

  it('is at once when every human and every AI boat has finished', () => {
    const r = race();
    const [host, a] = r.drivers;
    const first = crossLine(r, host!, 101, [a!]);
    r.authority.finishAi(first);
    expect(results(r)).toBeUndefined();
    const second = crossLine(r, a!, 100);
    r.h.advance(200);
    const rows = results(r)!;
    expect(rows).toHaveLength(12);
    expect(rows.map((x) => x.position)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(rowOf(rows, host!.slot)).toMatchObject({ time: first, best: first / 3 });
    expect(rowOf(rows, a!.slot)).toMatchObject({ time: second });
    expect(r.guests[0]!.peer.last('results')!.rows).toEqual(rows);
  });

  it('waits 15 s for the AI after the last human is done', () => {
    const r = race(0);
    crossLine(r, r.drivers[0]!);
    r.h.advance(14_800);
    expect(results(r)).toBeUndefined();
    r.h.advance(400);
    expect(results(r)).toBeDefined();
    expect(results(r)!.filter((x) => x.time === 0)).toHaveLength(11);
  });

  it('comes 120 s after the first human finish for whoever is still out, who is not retired', () => {
    const r = race();
    const [host, a] = r.drivers;
    const time = crossLine(r, host!, 100, [a!]);
    r.authority.finishAi(time);
    r.drive(tickAt(time + 119.5), 4, [a!], 600);
    expect(results(r)).toBeUndefined();
    r.drive(tickAt(time + 122), 4, [a!], 60);
    expect(rowOf(results(r)!, a!.slot)).toMatchObject({ time: 0, position: 12 });
    expect(r.host.peer.all('retire')).toHaveLength(0);
  });

  it('has a hard cap of 600 s', () => {
    const r = race();
    r.drive(tickAt(599), 2, r.drivers, 600);
    expect(results(r)).toBeUndefined();
    r.drive(tickAt(603), 2, r.drivers, 60);
    expect(results(r)).toBeDefined();
  });

  it('waits for a friend who drops just as the other finishes, and takes the finish made while offline', () => {
    const r = race();
    const [host, a] = r.drivers;
    // The friend is a few metres short of the line when the connection goes.
    const almost = Math.ceil(480 + (LINE - 5 - a!.x) * 1.2);
    r.drive(almost, 100, [a!, host!]);
    a!.client.link.gone();
    const hostTime = crossLine(r, host!, 100);
    r.authority.finishAi(hostTime);
    r.h.advance(20_000);
    expect(results(r)).toBeUndefined(); // held players are still racing
    const back = r.h.connect('203.0.113.90').hello({ resume: a!.client.token, keepRace: true });
    const mine = seconds(almost + 8);
    back.send({ t: 'finish', raceId: r.raceId, time: mine, best: mine / 3 });
    r.h.advance(200);
    expect(rowOf(results(r)!, a!.slot)).toMatchObject({ time: mine });
    expect(back.peer.last('results')!.rows).toEqual(results(r));
  });

  it('retires a dropped friend after 60 s and ends', () => {
    const r = race();
    const [host, a] = r.drivers;
    r.drive(2000, 100, [host!, a!]);
    a!.client.link.gone();
    const time = crossLine(r, host!, 100);
    r.authority.finishAi(time);
    r.h.advance(30_000);
    expect(results(r)).toBeUndefined();
    r.h.advance(20_000);
    expect(r.host.peer.last('retire')).toMatchObject({ slot: a!.slot, why: 'timeout' });
    expect(rowOf(results(r)!, a!.slot)).toMatchObject({ time: 0, gap: 0, position: 12 });
  });

  it('retires a connected player who sends no accepted state for 60 s', () => {
    const r = race();
    const [host] = r.drivers;
    r.drive(900);
    r.drive(900 + 59 * 120, 20, [host!], 600);
    expect(r.host.peer.all('retire')).toHaveLength(0);
    r.drive(900 + 62 * 120, 20, [host!], 60);
    expect(r.host.peer.last('retire')).toMatchObject({ slot: r.drivers[1]!.slot, why: 'timeout' });
  });

  it('aborts to the lobby when every human has been retired', () => {
    const r = race();
    r.drive(900);
    r.guests[0]!.send({ t: 'leave' });
    expect(r.h.room.stats().phase).toBe('racing');
    r.drive(900 + 62 * 120, 0, [], 600);
    r.h.advance(62_000, 500);
    expect(r.host.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
    expect(r.h.room.stats().phase).toBe('lobby');
    expect(r.authority.disposed).toBe(true);
  });

  it('keeps its own finish times over the authority’s, and lists retired boats last', () => {
    const r = race(2);
    const [host, a, b] = r.drivers;
    r.drive(960);
    b!.client.send({ t: 'leave' });
    const time = crossLine(r, host!, 100);
    r.authority.finishAi(time + 3);
    // The authority ranks the retired boat first and gets the human's time wrong.
    r.authority.standings = [b!.slot, host!.slot, a!.slot, ...r.authority.aiSlots].map((slot, i) => ({
      slot, position: i + 1, time: 12, gap: 5, best: 4,
    }));
    const second = crossLine(r, a!, 99);
    r.h.advance(200);
    const rows = results(r)!;
    expect(rows[0]).toMatchObject({ slot: host!.slot, time, gap: 0 });
    expect(rowOf(rows, a!.slot).time).toBe(second);
    expect(rows[11]).toMatchObject({ slot: b!.slot, time: 0, gap: 0, position: 12 });
    expect(r.host.peer.last('lobby')!.lobby.players.every((p) => !p.ready)).toBe(true);
  });

  const finishRace = (r: Race): void => {
    const [host, a] = r.drivers;
    const time = crossLine(r, host!, 101, [a!]);
    r.authority.finishAi(time);
    crossLine(r, a!, 100);
    r.h.advance(200);
  };

  it('sends results once, keeps the authority running for up to 180 s, then says closed', () => {
    const r = race();
    finishRace(r);
    const at = r.authority.steps;
    r.h.advance(10_000);
    expect(r.authority.steps - at).toBeGreaterThanOrEqual(1150);
    expect(r.host.peer.all('ledger').length).toBeGreaterThan(5);
    expect(r.host.peer.all('closed')).toHaveLength(0);
    r.h.advance(171_000, 500);
    expect(r.host.peer.all('closed')).toHaveLength(1);
    expect(r.authority.disposed).toBe(true);
    r.h.advance(5000);
    expect(r.host.peer.all('closed')).toHaveLength(1);
    expect(r.host.peer.all('results')).toHaveLength(1);
    const back = reconnect(r.h, r.guests[0]!, true);
    expect(back.peer.messages.map((m) => m.t).filter((t) => t === 'results' || t === 'closed')).toEqual(['results', 'closed']);
  });

  it('rematches with a new race id, and the old race’s packets then mean nothing', () => {
    const r = race();
    finishRace(r);
    r.host.send({ t: 'start' });
    expect(r.host.peer.all('load')).toHaveLength(1); // the guest has not pressed rematch
    r.guests[0]!.send({ t: 'ready', on: true });
    r.host.send({ t: 'start' });
    const again = runningRace(r.h, r.host, r.guests);
    expect(again.raceId).not.toBe(r.raceId);
    expect(again.setup.seed).not.toBe(r.setup.seed);
    expect(r.authority.disposed).toBe(true);
    again.drive(960);
    r.host.peer.clear();
    r.drivers[1]!.state({ tick: 970 });
    r.drivers[1]!.claim('pickup', 3, 960);
    r.drivers[1]!.finish(20);
    expect(r.host.peer.binaries).toHaveLength(0);
    expect(again.authority.claims).toEqual([]);
  });

  it('toLobby during a race aborts it with a notice; after results it just returns', () => {
    const r = race();
    r.drive(900);
    r.host.send({ t: 'toLobby' });
    expect(r.guests[0]!.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
    expect(r.authority.disposed).toBe(true);
    expect(r.guests[0]!.peer.last('lobby')!.lobby.phase).toBe('lobby');
    const r2 = race();
    finishRace(r2);
    r2.host.send({ t: 'toLobby' });
    expect(r2.guests[0]!.peer.all('notice')).toHaveLength(0);
    expect(r2.guests[0]!.peer.last('lobby')!.lobby).toMatchObject({ phase: 'lobby' });
  });
});

describe('leaving and coming back', () => {
  it('leaving mid-race is DNF at once, and the race goes on', () => {
    const r = race(2);
    r.drive(900);
    r.drivers[2]!.client.send({ t: 'leave' });
    expect(r.host.peer.last('retire')).toMatchObject({ slot: r.drivers[2]!.slot, why: 'left' });
    expect(r.authority.retired).toEqual([r.drivers[2]!.slot]);
    expect(r.h.room.stats().phase).toBe('racing');
  });

  it('the host leaving does not end the race', () => {
    const r = race();
    r.drive(900);
    r.host.link.gone();
    r.drive(1800, 100, [r.drivers[1]!]);
    expect(r.h.room.stats().phase).toBe('racing');
    expect(r.authority.steps).toBeGreaterThan(1500);
  });

  it('a reload (the race not kept) retires the slot and returns the player to the lobby', () => {
    const r = race();
    r.drive(900);
    const back = reconnect(r.h, r.guests[0]!, false);
    expect(back.welcome).toMatchObject({ raceId: 0, slot: -1 });
    expect(r.host.peer.last('retire')).toMatchObject({ why: 'left' });
    expect(back.peer.all('go')).toHaveLength(0);
  });

  it('a reconnect that kept the race gets its slot, the clock, the ledger and the finishes', () => {
    const r = race();
    const [host, a] = r.drivers;
    const time = crossLine(r, host!, 100, [a!]);
    const back = reconnect(r.h, r.guests[0]!, true);
    expect(back.welcome).toMatchObject({ raceId: r.raceId, slot: a!.slot });
    expect(back.peer.messages.map((m) => m.t)).toEqual(['welcome', 'go', 'ledger', 'finished']);
    expect(back.peer.last('go')!.t0).toBe(r.t0);
    expect(back.peer.last('finished')).toMatchObject({ slot: host!.slot, time });
  });

  it('a reconnect while loading that kept the race keeps its place, and the start waits for its loaded', () => {
    const { h, host, guests } = lobbyWith(1, make());
    host.send({ t: 'start' });
    const raceId = host.peer.last('load')!.setup.raceId;
    host.send({ t: 'loaded', raceId });
    const back = reconnect(h, guests[0]!, true);
    expect(back.welcome.raceId).toBe(raceId);
    h.advance(200);
    expect(back.peer.last('go')).toBeUndefined(); // the course may still be building
    back.send({ t: 'loaded', raceId });
    expect(back.peer.last('go')).toBeDefined();
    expect(host.peer.all('retire')).toHaveLength(0);
  });

  // What a 60 Hz client queues while its link stalls arrives all at once, behind whatever TCP still holds.
  it.each([4, 7.5, 8, 9, 12])('a link that stalls %d s across the line keeps the connection and the finish', (stall) => {
    const r = race();
    const [host, a] = r.drivers;
    const lineTick = Math.ceil(480 + (LINE + 1 - a!.x) * 1.2);
    const end = lineTick + 60; // the line is crossed half a second before the link comes back
    const from = end - stall * 120;
    r.drive(from, 100, [host!, a!], 2);
    r.drive(end, 100, [host!], 2);
    let time = 0;
    for (let tick = from + 2; tick <= end; tick += 2) {
      a!.x += (100 * 2) / 120;
      a!.tick = tick;
      if (time === 0 && a!.x >= LINE + 1) {
        time = seconds(tick);
        a!.finish(time);
      }
      a!.state(time ? { flags: FLAG.FINISHED } : {});
    }
    expect(a!.client.peer.closed).toBeNull();
    expect(r.authority.finishes.map((f) => [f[0], f[1]])).toEqual([[a!.slot, time]]);
  });

  it('a finish stands when its player reloads or leaves', () => {
    const r = race();
    const [host, a] = r.drivers;
    const time = crossLine(r, a!, 100);
    reconnect(r.h, r.guests[0]!, false);
    expect(r.host.peer.all('retire')).toHaveLength(0);
    crossLine(r, host!, 99);
    r.authority.finishAi(40);
    r.h.advance(200);
    expect(rowOf(r.host.peer.last('results')!.rows, a!.slot)).toMatchObject({ time, position: 1 });
  });
});

describe('a failing or careless authority', () => {
  it('a throwing step ends only that race; the room and a new race keep working', () => {
    const r = race();
    r.drive(900);
    r.authority.failOn.add('step');
    r.h.advance(200);
    expect(r.guests[0]!.peer.last('notice')).toEqual({ t: 'notice', code: 'aborted' });
    expect(r.h.room.stats()).toMatchObject({ phase: 'lobby', players: 2 });
    expect(r.authority.disposed).toBe(true);
    expect(r.host.peer.closed).toBeNull();
    r.guests[0]!.send({ t: 'ready', on: true });
    r.host.send({ t: 'start' });
    const again = runningRace(r.h, r.host, r.guests);
    again.drive(960);
    expect(again.authority.steps).toBeGreaterThan(900);
  });

  for (const method of ['flush', 'receiveState', 'receiveClaim', 'ledger', 'receiveFinished'] as const) {
    it(`a throwing ${method} aborts the race without disconnecting anyone`, () => {
      const r = race();
      r.drive(1080);
      r.authority.failOn.add(method);
      if (method === 'receiveClaim') r.drivers[1]!.claim('pickup', 4);
      if (method === 'receiveFinished') crossLine(r, r.drivers[1]!, 100, [r.drivers[0]!]);
      else r.drive(1320);
      expect(r.h.room.stats().phase).toBe('lobby');
      expect(r.drivers.every((d) => d.client.peer.closed === null)).toBe(true);
    });
  }

  it('after the results, a failure only stops the victory lap', () => {
    const r = race(0);
    crossLine(r, r.drivers[0]!);
    r.authority.finishAi(31);
    r.h.advance(200);
    r.authority.failOn.add('step');
    r.h.advance(200);
    expect(r.h.room.stats().phase).toBe('results');
    expect(r.host.peer.all('closed')).toHaveLength(1);
    expect(r.host.peer.all('notice')).toHaveLength(0);
  });

  it('a ledger as large as its lists allow still fits what a client accepts', () => {
    const r = race();
    r.drive(900);
    const all = Array.from({ length: 256 }, (_, i) => i);
    r.authority.ledgerOverride = {
      tick: 200000, destroyed: all, hazards: all.map((i) => [i, 200000]),
      pickups: all.map((i) => [i, 9999.123456789012]),
      cats: all.map((i) => [i, 9999.123456789012, 9999.923456789012]),
      rows: all.slice(0, 12).map((slot) => ({ slot, lap: 5, finish: 0, best: 0 })),
    };
    r.host.peer.clear();
    r.h.advance(1100);
    // The harness fails the test if any message is one a client would refuse, size included.
    expect(r.host.peer.last('ledger')!.ledger.pickups).toHaveLength(256);
    expect(r.host.peer.last('ledger')!.ledger.cats).toHaveLength(16);
  });

  it('values out of range are clamped before they reach a client', () => {
    const r = race();
    r.drive(960);
    const { outbox } = r.authority;
    const ai = r.authority.aiSlots[0]!;
    const human = r.drivers[1]!.slot;
    r.host.peer.clear();
    const wild = { tick: -5, x: NaN, y: 1e9, z: -1e9 };
    outbox.smash(ai, human, { ...wild, k: 99, side: 5 as 1, rx: 10, rz: 10 });
    outbox.bump(ai, human, { ...wild, dvx: 500, dvz: -Infinity, dyaw: 99 });
    outbox.catastrophe(0, NaN, -3);
    outbox.catastrophe(0, 1, 2);
    outbox.catastrophe(999, 1, 2);
    outbox.claim(ai, 'pickup', 999, 5);
    outbox.claim(human, 'pickup', 1, 5); // the authority does not speak for humans
    outbox.claim(ai, 'pickup', 1, 960);
    outbox.finished(human, 20, 10);
    outbox.finished(ai, 1e9, NaN);
    outbox.finished(ai, 30, 10);
    outbox.finished(55, 30, 10);
    r.authority.ledgerOverride = {
      tick: NaN, destroyed: [1, 1, 2.5, 300], hazards: [[0, 1e12], [999, 1]], pickups: [[1, NaN], [1, 3]],
      cats: [[0, NaN, -3]], rows: [{ slot: 0, lap: 99, finish: 1e9, best: NaN }, { slot: 40, lap: 1, finish: 0, best: 0 }],
    };
    r.h.advance(1100);
    expect(r.guests[0]!.peer.all('smash')).toHaveLength(1);
    expect(r.guests[0]!.peer.all('bump')).toHaveLength(1);
    expect(r.host.peer.all('cat')).toHaveLength(1);
    expect(r.host.peer.all('claim')).toHaveLength(1);
    expect(r.host.peer.all('finished')).toEqual([{ t: 'finished', raceId: r.raceId, slot: ai, time: 700, best: 0 }]);
    expect(r.host.peer.last('ledger')!.ledger.destroyed).toEqual([1]);
    r.authority.standings = [
      { slot: 99, position: 1, time: 1, gap: 1, best: 1 },
      { slot: 1, position: NaN, time: 5, gap: NaN, best: 1e9 },
      { slot: 1, position: 3, time: 5, gap: -4, best: -1 },
    ];
    r.host.send({ t: 'toLobby' });
    const r2 = race(0);
    r2.authority.standings = r.authority.standings;
    crossLine(r2, r2.drivers[0]!);
    r2.h.advance(15_300);
    expect(r2.host.peer.last('results')!.rows).toHaveLength(12);
  });

  it('only whole, well-formed packets of AI boats are forwarded', () => {
    const r = race();
    r.drive(960);
    const ai = r.authority.aiSlots;
    for (const d of r.drivers) d.client.peer.clear();
    r.authority.sendAi({ slot: r.drivers[1]!.slot, tick: 964, x: 0 }); // a human slot
    r.authority.outbox.binary(new Uint8Array(statePacket({ slot: ai[0]!, tick: 964, x: 0, raceId: r.raceId + 1 })), true);
    r.authority.outbox.binary(new Uint8Array([9, 9, 9]), true);
    expect(r.host.peer.binaries).toHaveLength(0);
    // A batch of ten, sent from the middle of a larger buffer.
    const batch = new Uint8Array(7 + HEADER_BYTES + ai.length * STATE_BYTES);
    const view = new DataView(batch.buffer, 7);
    writeHeader(view, 1, ai.length, r.raceId);
    ai.forEach((slot, i) => {
      const one = new Uint8Array(statePacket({ slot, tick: 964, x: i, raceId: r.raceId }));
      batch.set(one.subarray(HEADER_BYTES), 7 + HEADER_BYTES + i * STATE_BYTES);
    });
    r.authority.outbox.binary(batch.subarray(7), true);
    for (const d of r.drivers) expect(d.client.peer.states().map((s) => s[REC.SLOT])).toEqual(ai);
  });

  it('is not heard from once its race is over', () => {
    const r = race();
    r.drive(900);
    const old = r.authority;
    r.host.send({ t: 'toLobby' });
    r.host.peer.clear();
    old.outbox.finished(old.aiSlots[0]!, 30, 10);
    old.outbox.catastrophe(0, 1, 2);
    old.outbox.binary(new Uint8Array(statePacket({ slot: 5, tick: 1, x: 0, raceId: r.raceId })), true);
    expect(r.host.peer.messages).toEqual([]);
    expect(r.host.peer.binaries).toEqual([]);
  });
});

describe('limits and robustness', () => {
  it('drops excess messages and closes a connection that keeps flooding, leaving others alone', () => {
    const h = make();
    const host = h.host();
    const flooder = h.guest();
    let sent = 0;
    while (flooder.peer.closed === null && sent < 2000) flooder.send({ t: 'ping', id: sent++, c: 0, rtt: 0 });
    expect(flooder.peer.closed).toBe(CLOSE.rate);
    expect(flooder.peer.all('pong').length).toBeLessThanOrEqual(30);
    expect(sent).toBeLessThanOrEqual(30 + 301);
    host.send({ t: 'ping', id: 7, c: 123, rtt: 40 });
    expect(host.peer.last('pong')).toEqual({ t: 'pong', id: 7, c: 123, s: h.now() });
  });

  it('answers the clock sync (10 pings 100 ms apart, then 1 a second) forever', () => {
    const h = make();
    const guest = h.guest();
    for (let i = 0; i < 10; i++) {
      guest.send({ t: 'ping', id: i, c: i, rtt: 30 });
      h.advance(100);
    }
    for (let i = 10; i < 300; i++) {
      guest.send({ t: 'ping', id: i, c: i, rtt: 30 });
      h.advance(1000, 1000);
    }
    expect(guest.peer.all('pong')).toHaveLength(300);
  });

  it('survives random and mutated input from many connections', () => {
    const h = make();
    const { host, guests } = lobbyWith(1, h);
    host.send({ t: 'start' });
    const r = runningRace(h, host, guests);
    r.drive(900);
    const rng = createRng(4);
    const samples = [
      '{"t":"hello","proto":1,"build":"b","code":"x","hostKey":"","resume":"","name":"n","keepRace":false}',
      '{"t":"ping","id":1,"c":2,"rtt":3}', '{"t":"claim","raceId":1,"kind":"break","index":1,"tick":600}',
      '{"t":"__proto__"}', '{"t":"constructor"}', '[1,2]', 'null', '{"t":{"toString":1}}',
    ];
    let mutant = h.connect();
    for (let i = 0; i < 4000; i++) {
      if (mutant.peer.closed !== null) {
        mutant = h.connect(`198.18.${i % 250}.${i % 200}`);
        if (i % 2 === 0) mutant.hello({ code: CODE });
      }
      const base = samples[Math.floor(rng() * samples.length)]!;
      if (rng() < 0.5) {
        const cut = Math.floor(rng() * base.length);
        mutant.link.text(base.slice(0, cut) + String.fromCharCode(Math.floor(rng() * 300)) + base.slice(cut + 1));
      } else {
        const data = rng() < 0.5
          ? statePacket({ tick: 900, x: 0, raceId: r.raceId })
          : fxPacket(r.raceId, [{ tick: 900 }]);
        const bytes = new Uint8Array(data);
        for (let k = 0; k < 3; k++) bytes[Math.floor(rng() * bytes.length)] = Math.floor(rng() * 256);
        mutant.link.binary(rng() < 0.1 ? bytes.slice(0, Math.floor(rng() * bytes.length)).buffer : bytes.buffer);
      }
      if (i % 50 === 0) h.advance(100);
    }
    expect(h.room.stats().connections).toBeLessThanOrEqual(2 + 32 + 8);
    expect(host.peer.closed).toBeNull();
    expect(h.logs.some((l) => l.includes('internal error'))).toBe(false);
  });

  it('logs no peer-chosen text except sanitised names', () => {
    const h = make();
    h.connect().hello({ code: 'MARKER-CODE', name: 'MARKER-NAME-1\u001b[2J', build: 'MARKER-BUILD' });
    const junk = h.connect();
    junk.link.text('{"t":"MARKER-TYPE"');
    h.guest('Fine Name');
    h.guest().send({ t: 'MARKER' });
    expect(h.logs.join('\n')).not.toContain('MARKER');
    expect(h.logs.join('\n')).toContain('Fine Name joined');
  });

  it('keeps broadcasting when one transport throws', () => {
    const h = make();
    const host = h.host();
    const broken = h.guest();
    const fine = h.guest();
    broken.peer.text = () => { throw new Error('EPIPE'); };
    fine.send({ t: 'ready', on: true });
    h.settle();
    expect(host.peer.last('lobby')!.lobby.players).toHaveLength(3);
    expect(fine.peer.last('lobby')).toBeDefined();
  });

  it('on shutdown tells everyone, closes everything and accepts nothing more', () => {
    const r = race();
    const waiting = r.h.connect();
    r.h.room.close();
    for (const c of [r.host, ...r.guests]) {
      expect(c.peer.last('notice')).toEqual({ t: 'notice', code: 'shutdown' });
      expect(c.peer.closed).toBe(CLOSE.shutdown);
    }
    expect(waiting.peer.closed).toBe(CLOSE.shutdown);
    expect(r.authority.disposed).toBe(true);
    expect(r.h.connect().hello({ code: CODE }).peer.closed).toBe(CLOSE.shutdown);
    expect(r.h.room.stats()).toMatchObject({ connections: 0, players: 0 });
  });

  it('keeps the path slack the review asked for small next to what a cheat could use', () => {
    expect(MOVE.pathSlack).toBeLessThanOrEqual(40);
  });
});
