import { describe, expect, it, vi } from 'vitest';
import { buildId } from '../scripts/build-id.mjs';
import { EventRouter } from '../src/audio/eventRouter';
import { BOATS, RIVAL_NAMES } from '../src/boats/boatCatalog';
import { createRng } from '../src/core/math';
import type { BoatState } from '../src/core/types';
import { GOOD_FUEL, SUPER_FUEL_BONUS, SUPER_FUEL_MIN } from '../src/game/StartRhythm';
import { BUILD_ID } from '../src/net/buildId';
import {
  BOAT_IDS, CLOSE, CODE_ALPHABET, CODE_LENGTH, DEFAULT_PORT, FX_BYTES, FX_MAX, GO_TICK, HEADER_BYTES, MAX_CLIENT_FRAME,
  MAX_GUESTS, MAX_LAPS, MAX_SERVER_FRAME, NAME_MAX, PROTOCOL, SLOTS, STATE_BYTES, SUBPROTOCOL, TRACK_IDS, humanSendTicks,
  swapSlot,
} from '../src/net/protocol/constants';
import {
  parseClientMessage, parseServerMessage, peekHello, type ClientMessage, type GridEntry, type Ledger,
  type LobbyInfo, type PlayerInfo, type RaceSetup, type ResultRow, type ServerMessage,
} from '../src/net/protocol/messages';
import {
  NAME_PATTERN, formatCode, normalizeCode, parseAddress, sanitizeName, uniqueName,
} from '../src/net/protocol/text';
import {
  FLAG, FX_KINDS, MSG, REC, boatToRecord, messageCount, messageRaceId, messageType, readFx, readRecord, writeFx,
  writeHeader, writeRecord, type FxEvent,
} from '../src/net/protocol/wire';
import { createRig } from '../src/physics/testing';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACKS } from '../src/tracks/trackCatalog';
import { activeCourseIds } from './support/courses';

const FUZZ_ITERATIONS = 100_000;
const FUZZ_TIMEOUT = 120_000;

// ───────────────────────────── sample messages ─────────────────────────────

const HEX32 = '0123456789abcdef0123456789abcdef';

const player = (pid: number): PlayerInfo => ({
  pid, name: `Player ${pid}`, boat: 'valkyrie', livery: 1, gold: false, ready: true, host: pid === 1, connected: true,
  away: false, rttMs: 23.5, slot: -1,
});

const lobby: LobbyInfo = {
  rev: 3, phase: 'lobby', track: 'solaris', laps: 3, players: [player(1), player(2)], match: null,
};
/** A matched room's: no host among its players, and its own clocks. */
const matchedLobby: LobbyInfo = {
  ...lobby, players: [player(2), player(3)], match: { startsIn: 8, waitLeft: 0 },
};

const grid: GridEntry[] = Array.from({ length: SLOTS }, (_, slot): GridEntry => {
  const human = slot < 2;
  return {
    slot,
    pid: human ? slot + 1 : 0,
    rival: human ? -1 : slot - 2,
    pilot: human ? `Player ${slot + 1}` : RIVAL_NAMES[slot - 2]!,
    boat: BOAT_IDS[slot % BOAT_IDS.length]!,
    livery: 2,
    gold: slot === 0,
    gridSlot: (slot * 5 + 3) % SLOTS,
  };
});

const setup: RaceSetup = { raceId: 7, track: 'ironvale', laps: 3, seed: 0xffffffff, grid };

const ledger: Ledger = {
  tick: 5000,
  destroyed: [0, 3, 255],
  hazards: [[1, 900], [2, 4100]],
  pickups: [[4, 51.25]],
  cats: [[0, 30.5, 33.2]],
  rows: [{ slot: 0, lap: 2, finish: 0, best: 41.2 }, { slot: 5, lap: 3, finish: 131.75, best: 40.5 }],
  retired: [1],
  deadline: 251.75,
};

const resultRows: ResultRow[] = [
  { slot: 5, position: 1, time: 131.75, gap: 0, best: 40.5 },
  { slot: 0, position: 2, time: 0, gap: 833.4, best: 41.2 },
];

const smash = { tick: 900, k: 0.8, side: -1 as const, rx: 0.6, rz: -0.8, x: 10.5, y: 1.25, z: -300 };
const bump = { tick: 901, dvx: 2.5, dvz: -3.5, dyaw: 0.4, x: 11, y: 1.5, z: -301 };

type ClientSamples = { [K in ClientMessage['t']]: Extract<ClientMessage, { t: K }> };
type ServerSamples = { [K in ServerMessage['t']]: Extract<ServerMessage, { t: K }> };

const CLIENT: ClientSamples = {
  hello: {
    t: 'hello', proto: PROTOCOL, build: '0123456789ab', code: 'ABCD2345', hostKey: '', resume: HEX32, name: 'Rich',
    keepRace: false,
  },
  ping: { t: 'ping', id: 4, c: 12345.678, rtt: 42 },
  pick: { t: 'pick', boat: 'kraken', livery: 2, gold: true },
  ready: { t: 'ready', on: true },
  setup: { t: 'setup', track: 'ironvale', laps: 5 },
  start: { t: 'start' },
  toLobby: { t: 'toLobby' },
  leave: { t: 'leave' },
  kick: { t: 'kick', pid: 3 },
  loaded: { t: 'loaded', raceId: 7 },
  away: { t: 'away', on: false },
  claim: { t: 'claim', raceId: 7, kind: 'pickup', index: 12, tick: 900 },
  smash: { t: 'smash', raceId: 7, to: 3, ...smash },
  bump: { t: 'bump', raceId: 7, to: 3, ...bump },
  finish: { t: 'finish', raceId: 7, time: 131.75, best: 40.5 },
};

const SERVER: ServerSamples = {
  welcome: {
    t: 'welcome', pid: 1, token: HEX32, host: true, lobby,
    hostInfo: { code: 'ABCD2345', addresses: ['192.168.1.20', '100.101.102.103'], port: DEFAULT_PORT },
    raceId: 0, slot: -1,
  },
  reject: { t: 'reject', why: 'version', proto: 2, build: 'ffffffffffff' },
  pong: { t: 'pong', id: 4, c: 12345.678, s: 99999.5 },
  lobby: { t: 'lobby', lobby },
  load: { t: 'load', setup },
  go: { t: 'go', raceId: 7, t0: 123456.5 },
  claim: { t: 'claim', raceId: 7, kind: 'hazard', index: 2, tick: 900, slot: 4 },
  cat: { t: 'cat', raceId: 7, index: 0, triggeredAt: 30.5, impactAt: 33.2 },
  smash: { t: 'smash', raceId: 7, from: 1, to: 3, ...smash },
  bump: { t: 'bump', raceId: 7, from: 1, to: 3, ...bump },
  finished: { t: 'finished', raceId: 7, slot: 5, time: 131.75, best: 40.5 },
  retire: { t: 'retire', raceId: 7, slot: 1, why: 'timeout' },
  ledger: { t: 'ledger', raceId: 7, ledger },
  results: { t: 'results', raceId: 7, rows: resultRows },
  closed: { t: 'closed', raceId: 7 },
  notice: { t: 'notice', code: 'aborted' },
};

const clientSamples: ClientMessage[] = Object.values(CLIENT);
const serverSamples: ServerMessage[] = [
  ...Object.values(SERVER), { ...SERVER.welcome, hostInfo: null, raceId: 9, slot: 1 },
  { t: 'welcome', pid: 2, token: HEX32, host: false, lobby: matchedLobby, hostInfo: null, raceId: 0, slot: -1 },
  { t: 'lobby', lobby: matchedLobby }, { t: 'notice', code: 'idle' },
];

type Parser = (text: string) => unknown;
const SIDES: readonly [string, Parser, readonly object[]][] = [
  ['client', parseClientMessage, clientSamples],
  ['server', parseServerMessage, serverSamples],
];

// ───────────────────────────── JSON helpers ─────────────────────────────

type Path = (string | number)[];

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Every value inside `root`, root included, with the keys that lead to it. */
function paths(root: unknown, prefix: Path = [], out: { path: Path; value: unknown }[] = []) {
  out.push({ path: prefix, value: root });
  if (Array.isArray(root)) root.forEach((v, i) => paths(v, [...prefix, i], out));
  else if (typeof root === 'object' && root !== null) {
    for (const [k, v] of Object.entries(root)) paths(v, [...prefix, k], out);
  }
  return out;
}

type Bag = Record<string | number, unknown>;
const at = (root: unknown, path: Path): unknown => path.reduce<unknown>((node, key) => (node as Bag)[key], root);

/** A copy of `message` with the value at `path` replaced, as JSON text. */
function replaced(message: object, path: Path, value: unknown): string {
  const copy = clone(message);
  (at(copy, path.slice(0, -1)) as Bag)[path[path.length - 1]!] = value;
  return JSON.stringify(copy);
}

/** Defines a real own property, which a plain assignment would not do for '__proto__'. */
const define = (target: object, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

/** Structural equality of two JSON values; -0 equals 0. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((k) => Object.hasOwn(b, k) && sameJson((a as Bag)[k], (b as Bag)[k]));
}

// ───────────────────────────── JSON messages ─────────────────────────────

describe('JSON messages', () => {
  it('accepts every message type and returns an equal, fresh, plain object', () => {
    for (const [side, parse, samples] of SIDES) {
      for (const message of samples) {
        const parsed = parse(JSON.stringify(message));
        expect(parsed, `${side} ${JSON.stringify(message).slice(0, 60)}`).toStrictEqual(message);
        expect(parsed).not.toBe(message);
      }
    }
  });

  it('keeps the two directions apart', () => {
    const shapes = new Set(serverSamples.map((m) => JSON.stringify(m)));
    for (const m of clientSamples) {
      const text = JSON.stringify(m);
      if (!shapes.has(text)) expect(parseServerMessage(text), m.t).toBeNull();
    }
    const clientTexts = new Set(clientSamples.map((m) => JSON.stringify(m)));
    for (const m of serverSamples) {
      const text = JSON.stringify(m);
      if (!clientTexts.has(text)) expect(parseClientMessage(text), m.t).toBeNull();
    }
  });

  it('rejects a missing key, an extra key and a wrong type at every depth', () => {
    const accepted: string[] = [];
    for (const [side, parse, samples] of SIDES) {
      for (const message of samples) {
        for (const { path, value } of paths(message)) {
          const where = `${side} ${(message as { t: string }).t} ${path.join('.')}`;
          if (path.length > 0) {
            const wrong: unknown[] = [];
            if (typeof value === 'number') wrong.push(String(value), true, null, [value], {});
            else if (typeof value === 'string') wrong.push(12345, false, null, [value], {});
            else if (typeof value === 'boolean') wrong.push(Number(value), String(value), null, []);
            else if (value === null) wrong.push(0, '', false, [], {});
            else if (Array.isArray(value)) wrong.push({}, 'x', 0, null);
            else wrong.push([], 'x', 0);
            // hostInfo and a lobby's match are the fields that may be null.
            if (value !== null && !Array.isArray(value) && typeof value === 'object'
              && path.at(-1) !== 'hostInfo' && path.at(-1) !== 'match') {
              wrong.push(null);
            }
            for (const w of wrong) if (parse(replaced(message, path, w)) !== null) accepted.push(`${where} = ${JSON.stringify(w)}`);
          }
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
          for (const key of Object.keys(value)) {
            const copy = clone(message);
            delete (at(copy, path) as Bag)[key];
            if (parse(JSON.stringify(copy)) !== null) accepted.push(`${where} without ${key}`);
          }
          for (const key of ['extra', '__proto__', 'constructor', 'prototype', 'toString']) {
            const copy = clone(message);
            define(at(copy, path) as object, key, 1);
            const text = JSON.stringify(copy);
            expect(text).toContain(`"${key}":1`);
            if (parse(text) !== null) accepted.push(`${where} with ${key}`);
          }
        }
      }
    }
    expect(accepted).toEqual([]);
  });

  type Range = [side: Parser, base: object, path: string, good: unknown[], bad: unknown[]];
  const c = parseClientMessage;
  const s = parseServerMessage;
  const text = (n: number): string => 'x'.repeat(n);
  const between = (side: Parser, base: object, path: string, min: number, max: number, integer = false): Range => [
    side, base, path, [min, max], integer ? [min - 1, max + 1, min + 0.5] : [min - 0.001, max + 0.001],
  ];

  const RANGES: Range[] = [
    between(c, CLIENT.claim, 'raceId', 1, 65535, true),
    between(c, CLIENT.claim, 'index', 0, 255, true),
    between(c, CLIENT.claim, 'tick', 0, 200000, true),
    [c, CLIENT.claim, 'kind', ['pickup', 'break', 'hazard'], ['constructor', '__proto__', 'toString', 'Pickup', '']],
    between(c, CLIENT.smash, 'to', 0, 11, true),
    between(c, CLIENT.smash, 'k', 0, 1),
    [c, CLIENT.smash, 'side', [-1, 1], [0, 2, -2, 0.5]],
    // One part at a time: the pair also has a limit on its length.
    between(c, { ...CLIENT.smash, rz: 0 }, 'rx', -1.01, 1.01),
    between(c, { ...CLIENT.smash, rx: 0 }, 'rz', -1.01, 1.01),
    between(c, CLIENT.smash, 'x', -20000, 20000),
    between(c, CLIENT.smash, 'y', -500, 2000),
    between(c, CLIENT.smash, 'z', -20000, 20000),
    between(c, CLIENT.bump, 'dvx', -12, 12),
    between(c, CLIENT.bump, 'dvz', -12, 12),
    between(c, CLIENT.bump, 'dyaw', -3, 3),
    between(c, CLIENT.finish, 'time', 0, 700),
    between(c, CLIENT.finish, 'best', 0, 700),
    between(c, CLIENT.ping, 'rtt', 0, 9999),
    between(c, CLIENT.loaded, 'raceId', 1, 65535, true),
    between(c, CLIENT.setup, 'laps', 1, 5, true),
    [c, CLIENT.setup, 'track', [...TRACK_IDS], ['constructor', '__proto__', 'Solaris', 'nowhere', '']],
    [c, CLIENT.pick, 'livery', [0, 1, 2], [-1, 3, 1.5]],
    [c, CLIENT.pick, 'boat', [...BOAT_IDS], ['constructor', '__proto__', 'Valkyrie', '']],
    [c, CLIENT.kick, 'pid', [1, 1000], [0, -1, 1.5, 2 ** 31]],
    [c, CLIENT.hello, 'build', ['', text(32)], [text(33)]],
    [c, CLIENT.hello, 'code', ['', text(16)], [text(17)]],
    [c, CLIENT.hello, 'hostKey', ['', text(32)], [text(33)]],
    [c, CLIENT.hello, 'resume', ['', text(32)], [text(33)]],
    [c, CLIENT.hello, 'name', ['', text(64)], [text(65)]],
    [c, CLIENT.hello, 'proto', [0, 99], [-1, 1.5, 2 ** 31]],
    between(s, { ...SERVER.welcome, slot: 0 }, 'raceId', 0, 65535, true),
    [s, SERVER.welcome, 'raceId', [0], [1]], // a race that is still yours needs a slot
    between(s, { ...SERVER.welcome, raceId: 5, slot: 0 }, 'slot', 0, 11, true),
    [s, SERVER.welcome, 'slot', [-1, 0, 11], [-2, 12]],
    [s, SERVER.welcome, 'token', [HEX32.toUpperCase()], ['', text(32), HEX32.slice(1), `${HEX32}0`, `${HEX32}\n`]],
    [s, SERVER.welcome, 'hostInfo.port', [1, 65535], [0, 65536]],
    [s, SERVER.welcome, 'hostInfo.addresses', [[], Array(12).fill(text(64))], [Array(13).fill('a'), [text(65)]]],
    [s, SERVER.welcome, 'lobby.players', [[], Array(12).fill(player(1))], [Array(13).fill(player(1))]],
    between(s, { t: 'lobby', lobby: matchedLobby }, 'lobby.match.startsIn', 0, 60, true),
    between(s, { t: 'lobby', lobby: matchedLobby }, 'lobby.match.waitLeft', 0, 120, true),
    [s, SERVER.lobby, 'lobby.phase', ['lobby', 'loading', 'racing', 'results'], ['idle', 'constructor']],
    between(s, SERVER.lobby, 'lobby.laps', 1, 5, true),
    between(s, SERVER.lobby, 'lobby.players.0.rttMs', 0, 9999),
    between(s, SERVER.lobby, 'lobby.players.0.slot', -1, 11, true),
    [s, SERVER.lobby, 'lobby.players.0.name', ['a', text(16)], ['', text(17), '<b>', "D'Angelo", 'a\nb', 'a‮b']],
    [s, SERVER.reject, 'why', ['version', 'code', 'full', 'blocked', 'bad'], ['rate', 'constructor']],
    [s, SERVER.reject, 'build', ['', text(32)], [text(33)]],
    between(s, SERVER.load, 'setup.raceId', 1, 65535, true),
    between(s, SERVER.load, 'setup.seed', 0, 0xffffffff, true),
    between(s, SERVER.load, 'setup.laps', 1, 5, true),
    [s, SERVER.load, 'setup.grid.5.rival', [0, 10], [11, -1, -2]],
    [s, SERVER.claim, 'slot', [0, 11], [-1, 12]],
    between(s, SERVER.finished, 'slot', 0, 11, true),
    between(s, SERVER.finished, 'time', 0, 700),
    between(s, SERVER.smash, 'from', 0, 11, true),
    between(s, SERVER.bump, 'to', 0, 11, true),
    between(s, SERVER.cat, 'index', 0, 255, true),
    [s, SERVER.cat, 'impactAt', [30.5, 10000], [30.4, 10000.5, -1]],
    [s, SERVER.cat, 'triggeredAt', [0, 33.2], [-1, 33.3]],
    [s, SERVER.retire, 'why', ['left', 'timeout', 'noload', 'invalid', 'idle'], ['kicked', 'constructor']],
    [s, SERVER.notice, 'code', ['kicked', 'shutdown', 'aborted', 'idle'], ['closed', '__proto__']],
    between(s, SERVER.ledger, 'ledger.tick', 0, 200000, true),
    between(s, SERVER.ledger, 'ledger.deadline', 0, 1000),
    between(s, SERVER.ledger, 'ledger.destroyed.0', 0, 255, true),
    between(s, SERVER.ledger, 'ledger.hazards.0.0', 0, 255, true),
    between(s, SERVER.ledger, 'ledger.hazards.0.1', 0, 200000, true),
    between(s, SERVER.ledger, 'ledger.pickups.0.1', 0, 10000),
    between(s, SERVER.ledger, 'ledger.rows.0.lap', 0, 5, true),
    between(s, SERVER.ledger, 'ledger.rows.0.finish', 0, 700),
    between(s, SERVER.ledger, 'ledger.retired.0', 0, 11, true),
    [s, SERVER.ledger, 'ledger.rows.0.slot', [0, 11], [5, 12]], // 5 is the other row's slot
    [s, SERVER.ledger, 'ledger.hazards.0', [[0, 0]], [[0], [0, 0, 0], []]],
    [s, SERVER.ledger, 'ledger.pickups.0', [[0, 0]], [[0], [0, 0, 0]]],
    [s, SERVER.ledger, 'ledger.cats.0', [[0, 1, 1]], [[0, 1], [0, 1, 2, 3], [0, 2, 1], [256, 1, 2]]],
    [s, SERVER.ledger, 'ledger.destroyed', [Array(256).fill(1)], [Array(257).fill(1)]],
    [s, SERVER.ledger, 'ledger.hazards', [Array(256).fill([1, 1])], [Array(257).fill([1, 1])]],
    [s, SERVER.ledger, 'ledger.pickups', [Array(256).fill([1, 1])], [Array(257).fill([1, 1])]],
    [s, SERVER.ledger, 'ledger.cats', [Array(16).fill([0, 1, 2])], [Array(17).fill([0, 1, 2])]],
    [s, SERVER.ledger, 'ledger.retired', [Array(12).fill(1)], [Array(13).fill(1)]],
    between(s, SERVER.results, 'rows.0.gap', 0, 100000),
    between(s, SERVER.results, 'rows.0.time', 0, 700),
    [s, SERVER.results, 'rows.0.position', [1, 12], [0, 13, 2]], // 2 is the other row's position
    [s, SERVER.results, 'rows.0.slot', [5, 11], [0, 12]], // 0 is the other row's slot
    [s, SERVER.results, 'rows', [[]], [Array.from({ length: 13 }, (_, i) => ({ ...resultRows[0], slot: i % 12, position: (i % 12) + 1 }))]],
  ];

  it('holds every field to its range', () => {
    const wrong: string[] = [];
    for (const [parse, base, dotted, good, bad] of RANGES) {
      const path = dotted.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k));
      const type = (base as { t: string }).t;
      for (const v of good) if (parse(replaced(base, path, v)) === null) wrong.push(`${type} ${dotted} refused ${JSON.stringify(v)}`);
      for (const v of bad) if (parse(replaced(base, path, v)) !== null) wrong.push(`${type} ${dotted} took ${JSON.stringify(v)}`);
    }
    expect(wrong).toEqual([]);
  });

  it('rejects numbers that overflow to infinity and turns -0 into 0', () => {
    for (const huge of ['1e400', '-1e400']) {
      for (const [, parse, samples] of SIDES) {
        for (const message of samples) {
          for (const { path, value } of paths(message)) {
            if (typeof value !== 'number') continue;
            const body = replaced(message, path, '@@').replace('"@@"', huge);
            expect(parse(body), body.slice(0, 120)).toBeNull();
          }
        }
      }
    }
    const parsed = parseClientMessage('{"t":"claim","raceId":7,"kind":"break","index":-0,"tick":-0}');
    expect(parsed).not.toBeNull();
    const claim = parsed as Extract<ClientMessage, { t: 'claim' }>;
    expect(Object.is(claim.index, 0)).toBe(true);
    expect(Object.is(claim.tick, 0)).toBe(true);
  });

  it('checks the grid as a whole', () => {
    const load = (edit: (g: GridEntry[]) => void): unknown => {
      const copy = clone(SERVER.load);
      edit(copy.setup.grid);
      return parseServerMessage(JSON.stringify(copy));
    };
    expect(load(() => {})).not.toBeNull();
    expect(load((g) => { g.pop(); })).toBeNull();
    expect(load((g) => { g.push({ ...g[11]! }); })).toBeNull();
    expect(load((g) => { [g[3], g[4]] = [g[4]!, g[3]!]; })).toBeNull(); // grid[i].slot !== i
    expect(load((g) => { g[3]!.gridSlot = g[4]!.gridSlot; })).toBeNull(); // not a permutation
    expect(load((g) => { [g[3]!.gridSlot, g[4]!.gridSlot] = [g[4]!.gridSlot, g[3]!.gridSlot]; })).not.toBeNull();
    expect(load((g) => { g[0]!.rival = 3; })).toBeNull(); // a human with a rival
    expect(load((g) => { g[5]!.rival = -1; })).toBeNull(); // an AI without one
    expect(load((g) => { g[5]!.pid = 9; })).toBeNull();
    expect(load((g) => { g[0]!.pilot = "D'Angelo"; })).toBeNull(); // only AI names may hold an apostrophe
    expect(load((g) => { g[5]!.pilot = '<img src=x>'; })).toBeNull();
    for (const name of RIVAL_NAMES) expect(load((g) => { g[5]!.pilot = name; }), name).not.toBeNull();
  });

  it('holds a smash direction to the length of a direction', () => {
    const sent = (rx: number, rz: number): unknown[] => [
      parseClientMessage(JSON.stringify({ ...CLIENT.smash, rx, rz })),
      parseServerMessage(JSON.stringify({ ...SERVER.smash, rx, rz })),
    ];
    for (let angle = 0; angle < 2 * Math.PI; angle += 0.01) {
      for (const parsed of sent(Math.cos(angle), Math.sin(angle))) expect(parsed, `angle ${angle}`).not.toBeNull();
    }
    for (const [rx, rz] of [[1.01, 1.01], [-1.01, 1.01], [1, 0.3], [0.72, -0.72]] as const) {
      expect(sent(rx, rz), `${rx}, ${rz}`).toEqual([null, null]);
    }
  });

  it('takes only printable ASCII as a build id, which a player or the server window may be shown', () => {
    const shared = { proto: 1, code: '', hostKey: '', resume: '' };
    const read = (build: string): unknown[] => [
      parseClientMessage(JSON.stringify({ ...CLIENT.hello, build })),
      peekHello(JSON.stringify({ t: 'hello', ...shared, build })),
      parseServerMessage(JSON.stringify({ ...SERVER.reject, build })),
    ];
    for (const build of ['dev', '0123456789ab', 'v1.2 (test)~']) {
      for (const parsed of read(build)) expect(parsed, build).not.toBeNull();
    }
    // Terminal escape, line breaks, NUL, DEL, a C1 control, a text-direction override, a lone surrogate, non-ASCII.
    for (const code of [0x1b, 0x0a, 0x0d, 0x00, 0x7f, 0x9b, 0x202e, 0xd800, 0xe9]) {
      expect(read(`ab${String.fromCharCode(code)}cd`), code.toString(16)).toEqual([null, null, null]);
    }
  });

  it('refuses a grid with more humans than a room holds, or one player twice', () => {
    const humans = (pids: number[]): unknown => parseServerMessage(JSON.stringify({
      t: 'load',
      setup: { ...setup, grid: grid.map((e, i) => (i < pids.length ? { ...e, pid: pids[i], rival: -1, pilot: `P${i}` } : e)) },
    }));
    const ids = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
    // A private room seats MAX_GUESTS and its host; a matched room can fill the whole grid.
    expect(humans(ids(MAX_GUESTS + 1))).not.toBeNull();
    expect(humans(ids(SLOTS))).not.toBeNull();
    expect(humans([1, 1])).toBeNull();
    expect(humans([...ids(SLOTS - 1), 1])).toBeNull();
  });

  it('keeps the last of a repeated key, the same in both readers of hello', () => {
    // JSON.parse does this. It is safe only while the server forwards what it parsed, never the text it received.
    const body = JSON.stringify(CLIENT.hello).replace('"code":', '"code":"ZZZZZZZZ","code":');
    const full = parseClientMessage(body);
    expect(full).toStrictEqual(CLIENT.hello);
    expect(peekHello(body)?.code).toBe(CLIENT.hello.t === 'hello' ? CLIENT.hello.code : '');
    expect(parseClientMessage('{"t":"start","t":"kick","pid":3}')).toStrictEqual({ t: 'kick', pid: 3 });
  });

  it('survives deep nesting and things that are not message objects', () => {
    const nest = (open: string, close: string, depth: number): string => open.repeat(depth) + '1' + close.repeat(depth);
    const client = [
      '', ' ', '{', '}', 'null', 'true', '1', '"start"', '[]', '[{"t":"start"}]', '{}', '{"t":1}', '{"t":null}',
      '{"t":["start"]}', '{"T":"start"}', '{"t":"start"}x', 'NaN', 'undefined', '{"t":"ping","id":NaN,"c":0,"rtt":0}',
      nest('[', ']', 1000), `{"t":"ready","on":${nest('[', ']', 1000)}}`, `{"t":"start","x":${nest('{"a":', '}', 330)}}`,
      '['.repeat(MAX_CLIENT_FRAME), '{"a":'.repeat(400),
    ];
    for (const body of client) {
      expect(body.length).toBeLessThanOrEqual(MAX_CLIENT_FRAME);
      expect(parseClientMessage(body), body.slice(0, 40)).toBeNull();
      expect(peekHello(body)).toBeNull();
    }
    const server = [
      nest('[', ']', 8000), `{"t":"ledger","raceId":1,"ledger":${nest('{"a":', '}', 2500)}}`,
      `{"t":"lobby","lobby":${nest('[', ']', 8000)}}`, '['.repeat(MAX_SERVER_FRAME), '{"a":'.repeat(3000),
    ];
    for (const body of server) {
      expect(body.length).toBeLessThanOrEqual(MAX_SERVER_FRAME);
      expect(parseServerMessage(body), body.slice(0, 40)).toBeNull();
    }
    for (const notText of [undefined, null, 5, {}, ['{"t":"start"}'], new ArrayBuffer(4)]) {
      expect(parseClientMessage(notText as unknown as string)).toBeNull();
      expect(parseServerMessage(notText as unknown as string)).toBeNull();
      expect(peekHello(notText as unknown as string)).toBeNull();
    }
  });

  it('is not fooled by prototype keys', () => {
    const bodies = [
      '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"toString"}', '{"t":"hasOwnProperty"}', '{"t":"valueOf"}',
      '{"__proto__":{"t":"start"}}', '{"constructor":{"prototype":{"t":"start"}}}', '{"t":"start","__proto__":{}}',
      // The right number of keys, with the real field hidden behind __proto__.
      '{"t":"ready","__proto__":{"on":true}}', '{"t":"kick","constructor":3}',
      '{"__proto__":"start","t":"__proto__"}', '{"t":"notice","code":"constructor"}',
      '{"t":"claim","raceId":1,"kind":"__proto__","index":0,"tick":0}',
    ];
    for (const body of bodies) {
      expect(parseClientMessage(body), body).toBeNull();
      expect(parseServerMessage(body), body).toBeNull();
    }
    expect(peekHello('{"__proto__":{"t":"hello","proto":1,"build":"","code":"","hostKey":"","resume":""}}')).toBeNull();
    expect(peekHello('{"t":"hello","__proto__":{"proto":1,"build":"","code":"","hostKey":"","resume":""}}')).toBeNull();
    const probe = {} as Record<string, unknown>;
    for (const key of ['t', 'on', 'proto', 'build']) expect(probe[key]).toBeUndefined();
  });

  it('refuses oversize text before parsing it', () => {
    const pad = (body: string, length: number): string => body + ' '.repeat(length - body.length);
    const start = JSON.stringify(CLIENT.start);
    const hello = JSON.stringify(CLIENT.hello);
    const go = JSON.stringify(SERVER.go);
    expect(parseClientMessage(pad(start, MAX_CLIENT_FRAME))).not.toBeNull();
    expect(peekHello(pad(hello, MAX_CLIENT_FRAME))).not.toBeNull();
    expect(parseServerMessage(pad(go, MAX_SERVER_FRAME))).not.toBeNull();
    const parse = vi.spyOn(JSON, 'parse');
    try {
      expect(parseClientMessage(pad(start, MAX_CLIENT_FRAME + 1))).toBeNull();
      expect(peekHello(pad(hello, MAX_CLIENT_FRAME + 1))).toBeNull();
      expect(parseServerMessage(pad(go, MAX_SERVER_FRAME + 1))).toBeNull();
      expect(parseServerMessage('['.repeat(5_000_000))).toBeNull();
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it('fits the largest legitimate server messages', () => {
    const long = 1666.6666666666667;
    const full: Ledger = {
      tick: 200000,
      destroyed: Array.from({ length: 100 }, (_, i) => 155 + i),
      hazards: Array.from({ length: 100 }, (_, i): [number, number] => [155 + i, 199999]),
      pickups: Array.from({ length: 100 }, (_, i): [number, number] => [155 + i, long]),
      cats: [[0, long, long], [1, long, long]],
      rows: Array.from({ length: SLOTS }, (_, slot) => ({ slot, lap: 5, finish: 599.9999999999999, best: 100.00000000000001 })),
      retired: Array.from({ length: SLOTS }, (_, slot) => slot),
      deadline: 719.9999999999999,
    };
    const body = JSON.stringify({ t: 'ledger', raceId: 65535, ledger: full });
    expect(body.length).toBeLessThan(MAX_SERVER_FRAME);
    expect(parseServerMessage(body)).not.toBeNull();
    const welcome = JSON.stringify({
      ...SERVER.welcome,
      lobby: {
        ...lobby, players: Array.from({ length: SLOTS }, (_, i) => ({ ...player(i + 1), name: 'W'.repeat(NAME_MAX) })),
        match: { startsIn: 60, waitLeft: 120 },
      },
      hostInfo: { code: 'ABCD-2345', addresses: Array(12).fill('a'.repeat(64)), port: 65535 },
    });
    expect(welcome.length).toBeLessThan(MAX_SERVER_FRAME);
    expect(parseServerMessage(welcome)).not.toBeNull();
  });
});

describe('peekHello', () => {
  const shared = { proto: PROTOCOL, build: '0123456789ab', code: 'ABCD2345', hostKey: '', resume: HEX32 };

  it('returns only the five shared fields', () => {
    expect(peekHello(JSON.stringify(CLIENT.hello))).toStrictEqual(shared);
  });

  it('tolerates unknown and extra keys from another version, and missing later ones', () => {
    const newer = { t: 'hello', ...shared, proto: 42, name: { first: 'x' }, keepRace: 'maybe', caps: [1, [2]], zzz: null };
    expect(parseClientMessage(JSON.stringify(newer))).toBeNull();
    expect(peekHello(JSON.stringify(newer))).toStrictEqual({ ...shared, proto: 42 });
    expect(peekHello(JSON.stringify({ t: 'hello', ...shared }))).toStrictEqual(shared);
    const odd = JSON.stringify(newer).replace('"zzz":null', '"__proto__":{"proto":7},"constructor":1');
    expect(peekHello(odd)).toStrictEqual({ ...shared, proto: 42 });
  });

  it('still requires each shared field, typed and bounded', () => {
    const base = { t: 'hello', ...shared };
    for (const key of Object.keys(base)) {
      const copy = clone(base) as Record<string, unknown>;
      delete copy[key];
      expect(peekHello(JSON.stringify(copy)), key).toBeNull();
    }
    const bad: [string, unknown][] = [
      ['t', 'ping'], ['proto', '1'], ['proto', 1.5], ['proto', -1], ['proto', null], ['build', 'x'.repeat(33)],
      ['build', 5], ['code', 'x'.repeat(17)], ['hostKey', 'x'.repeat(33)], ['resume', 'x'.repeat(33)], ['resume', null],
    ];
    for (const [key, value] of bad) expect(peekHello(JSON.stringify({ ...base, [key]: value })), key).toBeNull();
    expect(peekHello(JSON.stringify([base]))).toBeNull();
  });
});

// ───────────────────────────── JSON fuzz ─────────────────────────────

const HOSTILE: readonly unknown[] = [
  null, true, false, 0, -0, 1, -1, 2, 3, 5, 6, 8, 11, 12, 13, 255, 256, 700, 701, 1000, 1001, 2000, 2001, 9999, 10000,
  10001, 20000, 20001, -500, -501, -20001, 65535, 65536, 200000, 200001, 2 ** 31, 2 ** 32, 1e15, 2e15, 1e308, 1.5,
  -0.5, 1.011, -1.011, 12.001, 3.001, 100001, '', 'x', 'a'.repeat(17), 'a'.repeat(33), 'a'.repeat(65), '__proto__',
  'constructor', 'toString', 'valkyrie', 'solaris', 'pickup', 'lobby', 'hello', '<script>', '\u0000', HEX32, [], {},
  [0], [0, 0], [0, 0, 0], [[0, 0]], [null], { t: 'start' }, { __proto__: null },
];
const HOSTILE_KEYS = ['__proto__', 'constructor', 'prototype', 'extra', 't', 'toString', 'slot', 'raceId', 'x', ''];

/** Restated from the protocol spec, apart from the parser, by field name. Returns what is wrong with an output. */
function outOfRange(message: Record<string, unknown>): string | null {
  const type = message.t as string;
  const inside = (v: unknown, min: number, max: number): boolean => typeof v === 'number' && v >= min && v <= max;
  for (const { path, value } of paths(message)) {
    if (typeof value === 'number' && !Number.isFinite(value)) return `${path.join('.')} not finite`;
    if (typeof value === 'string' && value.length > 64) return `${path.join('.')} too long`;
    if (Array.isArray(value) && value.length > 256) return `${path.join('.')} too many`;
    const key = path.at(-1);
    if (typeof key !== 'string') continue;
    const integer = Number.isInteger(value);
    const rules: Record<string, () => boolean> = {
      raceId: () => integer && inside(value, type === 'welcome' ? 0 : 1, 65535),
      slot: () => integer && inside(value, -1, 11),
      to: () => integer && inside(value, 0, 11),
      from: () => integer && inside(value, 0, 11),
      gridSlot: () => integer && inside(value, 0, 11),
      tick: () => integer && inside(value, 0, 200000),
      index: () => integer && inside(value, 0, 255),
      laps: () => integer && inside(value, 1, 5),
      lap: () => integer && inside(value, 0, 5),
      time: () => inside(value, 0, 700),
      best: () => inside(value, 0, 700),
      finish: () => inside(value, 0, 700),
      k: () => inside(value, 0, 1),
      side: () => value === -1 || value === 1,
      rx: () => inside(value, -1.01, 1.01),
      rz: () => inside(value, -1.01, 1.01),
      x: () => inside(value, -20000, 20000),
      z: () => inside(value, -20000, 20000),
      y: () => inside(value, -500, 2000),
      dvx: () => inside(value, -12, 12),
      dvz: () => inside(value, -12, 12),
      dyaw: () => inside(value, -3, 3),
      rtt: () => inside(value, 0, 9999),
      rttMs: () => inside(value, 0, 9999),
      livery: () => value === 0 || value === 1 || value === 2,
      boat: () => (BOAT_IDS as readonly unknown[]).includes(value),
      track: () => (TRACK_IDS as readonly unknown[]).includes(value),
    };
    if (Object.hasOwn(rules, key) && !rules[key]!()) return `${path.join('.')} = ${String(value)}`;
  }
  return null;
}

describe('JSON fuzz', () => {
  it(`takes ${FUZZ_ITERATIONS} mutated messages without throwing or accepting anything out of range`, () => {
    const rng = createRng(0x5707);
    const below = (n: number): number => Math.floor(rng() * n);
    const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
    const everything: object[] = [...clientSamples, ...serverSamples];
    const types = everything.map((m) => (m as { t: string }).t);

    const mutate = (root: object): void => {
      const nodes = paths(root).filter((n) => n.path.length > 0);
      if (nodes.length === 0) {
        define(root, pick(HOSTILE_KEYS), pick(HOSTILE));
        return;
      }
      const { path, value } = pick(nodes);
      const parent = at(root, path.slice(0, -1)) as Bag;
      const key = path.at(-1)!;
      switch (below(7)) {
        case 0: define(parent, String(key), clone(pick(HOSTILE))); break;
        case 1:
          if (Array.isArray(parent)) parent.splice(Number(key), 1);
          else delete parent[key];
          break;
        case 2: define(typeof value === 'object' && value !== null ? value : root, pick(HOSTILE_KEYS), clone(pick(HOSTILE))); break;
        case 3:
          if (typeof value === 'number') parent[key] = pick([value + 1, value - 1, -value, value + 0.5, value * 1000, rng() * 1e6 - 5e5]);
          else if (typeof value === 'string') parent[key] = pick([value + value, value.slice(1), value.toUpperCase(), `${value} `]);
          else if (typeof value === 'boolean') parent[key] = !value;
          break;
        case 4:
          if (Array.isArray(value) && value.length > 0) {
            if (rng() < 0.5) value.push(clone(pick(value) as object));
            else value.length = below(value.length);
          }
          break;
        case 5: define(root, 't', pick(types)); break;
        default:
          // A plausible number in a random place keeps many mutants acceptable, so the range check has work to do.
          if (typeof value === 'number') parent[key] = below(13) - 1;
      }
    };

    const corrupt = (body: string): string => {
      const i = below(body.length);
      const ch = pick(['{', '}', '[', ']', '"', ',', ':', '0', '9', '-', '.', 'e', ' ', '\\', 'n', '\u0000', '\ud800']);
      switch (below(4)) {
        case 0: return body.slice(0, i) + ch + body.slice(i + 1);
        case 1: return body.slice(0, i) + ch + body.slice(i);
        case 2: return body.slice(0, i) + body.slice(i + 1);
        default: return body.slice(0, i);
      }
    };

    const failures: string[] = [];
    let accepted = 0;
    let refused = 0;
    for (let n = 0; n < FUZZ_ITERATIONS && failures.length < 5; n++) {
      const root = clone(pick(everything));
      for (let m = 1 + below(rng() < 0.75 ? 1 : 3); m > 0; m--) mutate(root);
      let body = JSON.stringify(root);
      if (rng() < 0.2) body = corrupt(body);
      try {
        for (const [parse, limit] of [[parseClientMessage, MAX_CLIENT_FRAME], [parseServerMessage, MAX_SERVER_FRAME]] as const) {
          const out = parse(body) as unknown as Record<string, unknown> | null;
          if (out === null) { refused++; continue; }
          accepted++;
          if (body.length > limit) failures.push(`oversize accepted: ${body.slice(0, 80)}`);
          if (!sameJson(out, JSON.parse(body))) failures.push(`output differs from input: ${body.slice(0, 200)}`);
          const problem = outOfRange(out);
          if (problem) failures.push(`${problem}: ${body.slice(0, 200)}`);
        }
        const hello = peekHello(body);
        if (hello && !(Number.isInteger(hello.proto) && hello.build.length <= 32 && hello.code.length <= 16
          && hello.hostKey.length <= 32 && hello.resume.length <= 32 && Object.keys(hello).length === 5)) {
          failures.push(`peekHello: ${body.slice(0, 200)}`);
        }
      } catch (error) {
        failures.push(`threw ${String(error)}: ${body.slice(0, 200)}`);
      }
    }
    expect(failures).toEqual([]);
    expect(accepted).toBeGreaterThan(5000);
    expect(refused).toBeGreaterThan(FUZZ_ITERATIONS);
  }, FUZZ_TIMEOUT);
});

// ───────────────────────────── binary ─────────────────────────────

const view = (type: 1 | 2, count: number, raceId = 7): DataView => {
  const v = new DataView(new ArrayBuffer(HEADER_BYTES + count * (type === MSG.STATE ? STATE_BYTES : FX_BYTES)));
  writeHeader(v, type, count, raceId);
  return v;
};

function randomRecord(rng: () => number, out = new Float64Array(REC.LEN)): Float64Array {
  const span = (min: number, max: number): number => min + rng() * (max - min);
  const whole = (max: number): number => Math.floor(rng() * (max + 1));
  /** A random direction with a random length up to `max`. */
  const vector = (first: number, max: number): void => {
    const x = span(-1, 1), y = span(-1, 1), z = span(-1, 1);
    const k = (rng() * max) / (Math.hypot(x, y, z) || 1);
    out[first] = x * k;
    out[first + 1] = y * k;
    out[first + 2] = z * k;
  };
  out[REC.SLOT] = whole(11);
  out[REC.FLAGS] = whole(127);
  out[REC.TELEPORT] = whole(255);
  out[REC.BRANCH] = whole(31);
  out[REC.TICK] = whole(200000);
  out[REC.X] = span(-20000, 20000);
  out[REC.Y] = span(-500, 2000);
  out[REC.Z] = span(-20000, 20000);
  out[REC.S] = span(-100, 20000);
  let q = [0, 0, 0, 0];
  let norm = 0;
  while (!(norm > 0.1 && norm <= 1)) {
    q = [span(-1, 1), span(-1, 1), span(-1, 1), span(-1, 1)];
    norm = Math.hypot(...q);
  }
  q.forEach((v, i) => { out[REC.QX + i] = v / norm; });
  vector(REC.VX, 174.9);
  vector(REC.WX, 15.99);
  out[REC.DIST] = span(-3000, 100000);
  out[REC.RPM] = span(0, 12000);
  out[REC.STEER] = span(-1, 1);
  for (const i of [REC.THROTTLE, REC.IMMERSION, REC.SLAM, REC.WETNESS, REC.SLIP]) out[i] = rng();
  out[REC.MORPH] = span(0, 1.12);
  out[REC.FUEL] = span(0, 12);
  out[REC.HYPER] = span(0, 6);
  out[REC.LAP] = whole(5);
  return out;
}

/** Largest allowed |decoded - original| per field; fields not listed must come back exactly. */
const TOLERANCE: ReadonlyMap<number, number> = new Map<number, number>([
  [REC.X, 0.0012], [REC.Y, 0.00013], [REC.Z, 0.0012], [REC.S, 0.0012], [REC.DIST, 0.0062],
  [REC.QX, 5e-5], [REC.QY, 5e-5], [REC.QZ, 5e-5], [REC.QW, 5e-5],
  [REC.VX, 0.005], [REC.VY, 0.005], [REC.VZ, 0.005], [REC.WX, 0.0005], [REC.WY, 0.0005], [REC.WZ, 0.0005],
  [REC.RPM, 0.5], [REC.STEER, 0.5 / 127], [REC.THROTTLE, 0.5 / 255], [REC.MORPH, 0.5 / 200],
  [REC.IMMERSION, 0.5 / 255], [REC.SLAM, 0.5 / 255], [REC.WETNESS, 0.5 / 255], [REC.FUEL, 0.025],
  [REC.HYPER, 0.0125], [REC.SLIP, 0.5 / 255],
]);

const quantisationErrors = (sent: Float64Array, got: Float64Array): string[] => {
  const out: string[] = [];
  for (let i = 0; i < REC.LEN; i++) {
    const limit = (TOLERANCE.get(i) ?? 0) + 1e-9;
    if (!(Math.abs(got[i]! - sent[i]!) <= limit)) out.push(`field ${i}: ${sent[i]} -> ${got[i]}`);
  }
  return out;
};

/** The decoder's promises about an accepted record, restated apart from it. */
function badRecord(r: Float64Array): string | null {
  if (!r.every(Number.isFinite)) return 'not finite';
  const range = (i: number, min: number, max: number, integer = false): boolean =>
    r[i]! >= min && r[i]! <= max && (!integer || Number.isInteger(r[i]));
  const checks = [
    range(REC.SLOT, 0, 11, true), range(REC.FLAGS, 0, 127, true), range(REC.TELEPORT, 0, 255, true),
    range(REC.BRANCH, 0, 31, true), range(REC.TICK, 0, 200000, true), range(REC.X, -20000, 20000),
    range(REC.Y, -500, 2000), range(REC.Z, -20000, 20000), range(REC.S, -100, 20000), range(REC.DIST, -3000, 100000),
    Math.abs(Math.hypot(r[REC.QX]!, r[REC.QY]!, r[REC.QZ]!, r[REC.QW]!) - 1) < 1e-9,
    Math.hypot(r[REC.VX]!, r[REC.VY]!, r[REC.VZ]!) <= 175 + 1e-9,
    Math.hypot(r[REC.WX]!, r[REC.WY]!, r[REC.WZ]!) <= 16 + 1e-9,
    range(REC.RPM, 0, 65535, true), range(REC.STEER, -1, 1), range(REC.THROTTLE, 0, 1), range(REC.MORPH, 0, 1.275),
    range(REC.IMMERSION, 0, 1), range(REC.SLAM, 0, 1), range(REC.WETNESS, 0, 1), range(REC.FUEL, 0, 12.75),
    range(REC.HYPER, 0, 6.375), range(REC.LAP, 0, 5, true), range(REC.SLIP, 0, 1),
  ];
  const failed = checks.indexOf(false);
  return failed < 0 ? null : `check ${failed}`;
}

const blankFx = (): FxEvent => ({ slot: 0, kind: 0, other: -1, tick: 0, value: 0, value2: 0, x: 0, y: 0, z: 0 });

/** The most each effect's [value, value2] may be, restated apart from the codec. Neither goes below 0. */
const FX_CAPS: Record<(typeof FX_KINDS)[number], [number, number]> = {
  slam: [1, 0], launch: [175, 0], land: [2, 60], vault: [4, 100], 'overdrive:on': [0, 0], 'overdrive:off': [0, 0],
  'collide:wall': [1, 0], 'collide:boat': [1, 0], aegis: [1, 0], splash: [30, 0], wakejump: [0, 0], superstart: [2, 12],
  reset: [0, 0],
};

const randomFx = (rng: () => number): FxEvent => {
  const kind = Math.floor(rng() * FX_KINDS.length);
  const [most, most2] = FX_CAPS[FX_KINDS[kind]!];
  return {
    slot: Math.floor(rng() * 12),
    kind,
    other: Math.floor(rng() * 13) - 1,
    tick: Math.floor(rng() * 200001),
    value: Math.fround(rng() * most),
    value2: Math.fround(rng() * most2),
    x: Math.fround(rng() * 40000 - 20000),
    y: Math.fround(rng() * 2500 - 500),
    z: Math.fround(rng() * 40000 - 20000),
  };
};

function badFx(fx: FxEvent): boolean {
  const int = (v: number, min: number, max: number): boolean => Number.isInteger(v) && v >= min && v <= max;
  const num = (v: number, min: number, max: number): boolean => v >= min && v <= max;
  if (!(int(fx.kind, 0, FX_KINDS.length - 1) && int(fx.slot, 0, 11) && int(fx.other, -1, 11))) return true;
  const [most, most2] = FX_CAPS[FX_KINDS[fx.kind]!];
  return !(int(fx.tick, 0, 200000) && num(fx.value, 0, most) && num(fx.value2, 0, most2) && num(fx.x, -20000, 20000)
    && num(fx.y, -500, 2000) && num(fx.z, -20000, 20000));
}

describe('binary header', () => {
  it('uses the documented sizes', () => {
    expect([HEADER_BYTES, STATE_BYTES, FX_BYTES, FX_MAX, REC.LEN]).toEqual([4, 60, 28, 16, 31]);
    expect(Object.values(REC).slice(0, -1)).toEqual(Array.from({ length: 31 }, (_, i) => i));
    expect(FX_KINDS).toHaveLength(13);
    expect(FLAG).toEqual({ FROZEN: 1, AIRBORNE: 2, OVERDRIVE: 4, AEGIS: 8, FINISHED: 16, TUMBLING: 32, AWAY: 64 });
  });

  it('writes type, count and a little-endian race id', () => {
    const v = view(MSG.STATE, 2, 0xbeef);
    expect([...new Uint8Array(v.buffer, 0, 4)]).toEqual([1, 2, 0xef, 0xbe]);
    expect([messageType(v), messageCount(v), messageRaceId(v)]).toEqual([1, 2, 0xbeef]);
  });

  it('demands a known type, a count in range and the exact length', () => {
    const packet = (type: number, count: number, length: number): number => {
      const v = new DataView(new ArrayBuffer(length));
      if (length > 0) v.setUint8(0, type);
      if (length > 1) v.setUint8(1, count);
      return messageType(v);
    };
    for (let n = 1; n <= SLOTS; n++) expect(packet(1, n, 4 + n * 60)).toBe(1);
    for (let n = 1; n <= FX_MAX; n++) expect(packet(2, n, 4 + n * 28)).toBe(2);
    expect(packet(1, 0, 4)).toBe(0);
    expect(packet(2, 0, 4)).toBe(0);
    expect(packet(1, 13, 4 + 13 * 60)).toBe(0);
    expect(packet(2, 17, 4 + 17 * 28)).toBe(0);
    for (const off of [-1, 1, 60]) expect(packet(1, 2, 4 + 2 * 60 + off)).toBe(0);
    for (const type of [0, 3, 255]) expect(packet(type, 1, 64)).toBe(0);
    for (let length = 0; length < 4; length++) {
      const v = new DataView(new ArrayBuffer(length));
      expect([messageType(v), messageCount(v), messageRaceId(v)]).toEqual([0, 0, 0]);
    }
  });

  it('refuses a record index outside the buffer instead of throwing', () => {
    const state = view(MSG.STATE, 2);
    const fx = view(MSG.FX, 2);
    const record = randomRecord(createRng(1));
    for (let i = 0; i < 2; i++) {
      writeRecord(state, i, record);
      writeFx(fx, i, randomFx(createRng(i + 1)));
    }
    for (const i of [-1, 2, 3, 0.5, NaN, Infinity, 1e9]) {
      expect(readRecord(state, i, new Float64Array(REC.LEN))).toBe(false);
      expect(readFx(fx, i, blankFx())).toBe(false);
    }
    expect(readRecord(new DataView(new ArrayBuffer(20)), 0, new Float64Array(REC.LEN))).toBe(false);
  });
});

describe('STATE records', () => {
  it('lays the fields out at the documented offsets', () => {
    const r = new Float64Array(REC.LEN);
    const values: [number, number][] = [
      [REC.SLOT, 9], [REC.FLAGS, 85], [REC.TELEPORT, 200], [REC.BRANCH, 3], [REC.TICK, 123456], [REC.X, 100.5],
      [REC.Y, -20.25], [REC.Z, -3000.75], [REC.S, 512.5], [REC.QX, 0.5], [REC.QY, -0.5], [REC.QZ, 0.5], [REC.QW, -0.5],
      [REC.VX, 1.23], [REC.VY, -4.56], [REC.VZ, 78.9], [REC.WX, 0.123], [REC.WY, -0.456], [REC.WZ, 7.89],
      [REC.DIST, 4321.5], [REC.RPM, 9000], [REC.STEER, -1], [REC.THROTTLE, 1], [REC.MORPH, 1], [REC.IMMERSION, 0.2],
      [REC.SLAM, 0.4], [REC.WETNESS, 0.6], [REC.FUEL, 12], [REC.HYPER, 6], [REC.LAP, 4], [REC.SLIP, 0.8],
    ];
    for (const [i, v] of values) r[i] = v;
    const v = view(MSG.STATE, 1);
    writeRecord(v, 0, r);
    const b = (o: number): number => v.getUint8(4 + o);
    const i16 = (o: number): number => v.getInt16(4 + o, true);
    const f32 = (o: number): number => v.getFloat32(4 + o, true);
    expect([b(0), b(1), b(2), b(3), v.getUint32(8, true)]).toEqual([9, 85, 200, 3, 123456]);
    expect([f32(8), f32(12), f32(16), f32(20), f32(44)]).toEqual([100.5, -20.25, -3000.75, 512.5, 4321.5]);
    expect([24, 26, 28, 30].map(i16)).toEqual([16384, -16383, 16384, -16383]);
    expect([32, 34, 36, 38, 40, 42].map(i16)).toEqual([123, -456, 7890, 123, -456, 7890]);
    expect([v.getUint16(52, true), v.getInt8(54)]).toEqual([9000, -127]);
    expect([51, 52, 53, 54, 55, 56, 57, 58, 59].map(b)).toEqual([255, 200, 51, 102, 153, 240, 240, 4, 204]);
  });

  it('writes exactly its own 60 bytes', () => {
    const record = randomRecord(createRng(3));
    const fill = (byte: number): Uint8Array => {
      const bytes = new Uint8Array(HEADER_BYTES + 3 * STATE_BYTES).fill(byte);
      writeRecord(new DataView(bytes.buffer), 1, record);
      return bytes;
    };
    const a = fill(0x00);
    const b = fill(0xff);
    for (let i = 0; i < a.length; i++) {
      const mine = i >= HEADER_BYTES + STATE_BYTES && i < HEADER_BYTES + 2 * STATE_BYTES;
      expect([a[i], b[i]], `byte ${i}`).toEqual(mine ? [a[i], a[i]] : [0x00, 0xff]);
    }
  });

  it('round-trips within the quantisation bounds, also through a view into a larger buffer', () => {
    const rng = createRng(0x1234);
    const backing = new ArrayBuffer(256 + HEADER_BYTES + SLOTS * STATE_BYTES);
    const v = new DataView(backing, 128, HEADER_BYTES + SLOTS * STATE_BYTES);
    writeHeader(v, MSG.STATE, SLOTS, 1);
    const sent = new Float64Array(REC.LEN);
    const got = new Float64Array(REC.LEN);
    const failures: string[] = [];
    for (let n = 0; n < 20_000 && failures.length < 5; n++) {
      randomRecord(rng, sent);
      writeRecord(v, n % SLOTS, sent);
      if (!readRecord(v, n % SLOTS, got)) failures.push(`refused record ${n}`);
      else failures.push(...quantisationErrors(sent, got));
    }
    expect(failures).toEqual([]);
    expect(messageType(v)).toBe(MSG.STATE);
  });

  it('clamps whatever it is given into something decodable', () => {
    const v = view(MSG.STATE, 1);
    const got = new Float64Array(REC.LEN);
    for (const value of [NaN, Infinity, -Infinity, 1e30, -1e30, 1e6, -1e6, 175, -175, 16, 300, -300, 0, -0]) {
      writeRecord(v, 0, new Float64Array(REC.LEN).fill(value));
      expect(readRecord(v, 0, got), String(value)).toBe(true);
      expect(badRecord(got), String(value)).toBeNull();
    }
    const fast = randomRecord(createRng(5));
    fast.set([175, 175, -175], REC.VX);
    fast.set([-16, 16, 16], REC.WX);
    fast.set([0, 0, 0, 0], REC.QX);
    fast[REC.TELEPORT] = 257;
    fast[REC.TICK] = 1e9;
    fast[REC.FUEL] = 40;
    fast[REC.LAP] = 6;
    writeRecord(v, 0, fast);
    expect(readRecord(v, 0, got)).toBe(true);
    expect(Math.hypot(got[REC.VX]!, got[REC.VY]!, got[REC.VZ]!)).toBeCloseTo(175, 1);
    expect(got[REC.VX]).toBeCloseTo(-got[REC.VZ]!, 6); // the direction is kept
    expect(Math.hypot(got[REC.WX]!, got[REC.WY]!, got[REC.WZ]!)).toBeCloseTo(16, 2);
    expect([got[REC.QX], got[REC.QY], got[REC.QZ], got[REC.QW]]).toEqual([0, 0, 0, 1]);
    expect([got[REC.TELEPORT], got[REC.TICK], got[REC.FUEL], got[REC.LAP]]).toEqual([1, 200000, 12.75, 5]);
  });

  it('rejects each out-of-range field and leaves the output untouched', () => {
    const good = view(MSG.STATE, 1);
    writeRecord(good, 0, randomRecord(createRng(9)));
    const f32 = (offset: number, value: number) => (v: DataView): void => v.setFloat32(4 + offset, value, true);
    const u8 = (offset: number, value: number) => (v: DataView): void => v.setUint8(4 + offset, value);
    const i16s = (offset: number, values: number[]) => (v: DataView): void => {
      values.forEach((x, i) => v.setInt16(4 + offset + 2 * i, x, true));
    };
    const edits: [string, (v: DataView) => void][] = [
      ['slot 12', u8(0, 12)], ['flag 128', u8(1, 128)], ['branch 32', u8(3, 32)], ['lap 6', u8(58, 6)],
      ['tick', (v) => v.setUint32(8, 200001, true)], ['x', f32(8, 20001)], ['x low', f32(8, -20001)],
      ['y', f32(12, 2000.5)], ['y low', f32(12, -500.5)], ['z', f32(16, -20001)], ['s', f32(20, -100.5)],
      ['s high', f32(20, 20001)], ['distance', f32(44, 100001)], ['distance low', f32(44, -3001)],
      ['zero quaternion', i16s(24, [0, 0, 0, 0])], ['short quaternion', i16s(24, [0, 0, 0, 29000])],
      ['long quaternion', i16s(24, [32767, 15100, 0, 0])], ['speed', i16s(32, [17501, 0, 0])],
      ['combined speed', i16s(32, [10200, 10200, 10200])], ['spin', i16s(38, [0, -16001, 0])],
      ['combined spin', i16s(38, [9300, 9300, 9300])],
    ];
    for (const offset of [8, 12, 16, 20, 44]) {
      for (const value of [NaN, Infinity, -Infinity]) edits.push([`${value} at ${offset}`, f32(offset, value)]);
    }
    for (const [name, edit] of edits) {
      const v = new DataView(good.buffer.slice(0));
      edit(v);
      const out = new Float64Array(REC.LEN).fill(-7);
      expect(readRecord(v, 0, out), name).toBe(false);
      expect(out.every((x) => x === -7), name).toBe(true);
    }
    const edge = new DataView(good.buffer.slice(0));
    i16s(24, [0, 0, 0, 29600])(edge); // norm 0.903: accepted and renormalised
    i16s(32, [17500, 0, 0])(edge);
    i16s(38, [0, 16000, 0])(edge);
    edge.setInt8(54, -128);
    const out = new Float64Array(REC.LEN);
    expect(readRecord(edge, 0, out)).toBe(true);
    expect([out[REC.QW], out[REC.VX], out[REC.WY], out[REC.STEER]]).toEqual([1, 175, 16, -1]);
  });

  it('maps a boat onto a record', () => {
    const rig = createRig({ boats: ['valkyrie'] });
    const boat: BoatState = rig.sim.boats[0]!;
    const out = new Float64Array(REC.LEN);
    const flags = (away = false): number => {
      boatToRecord(boat, 6, 2, 600, 12.5, 2, away, out);
      return out[REC.FLAGS]!;
    };
    Object.assign(boat, { frozen: false, airborne: false, overdrive: false, aegis: false, finished: false, tumble: 0 });
    expect(flags()).toBe(0);
    for (const [key, bit] of [['frozen', 1], ['airborne', 2], ['overdrive', 4], ['aegis', 8], ['finished', 16]] as const) {
      boat[key] = true;
      expect(flags(), key).toBe(bit);
      boat[key] = false;
    }
    boat.tumble = 0.01;
    expect(flags()).toBe(FLAG.TUMBLING);
    boat.tumble = 0;
    expect(flags(true)).toBe(FLAG.AWAY);
    expect([out[REC.SLOT], out[REC.TELEPORT], out[REC.TICK], out[REC.DIST], out[REC.LAP]]).toEqual([6, 2, 600, 12.5, 2]);
    boat.cursor.branch = -1; // never searched: the sample says where the boat is
    flags();
    expect([out[REC.BRANCH], out[REC.S]]).toEqual([boat.sample.branch, boat.sample.s]);
  });

  it('carries real simulation states without clipping any of them', () => {
    const rig = createRig({ boats: ['valkyrie', 'spectre', 'phantom', 'ironclad'] });
    const v = view(MSG.STATE, 1);
    const sent = new Float64Array(REC.LEN);
    const got = new Float64Array(REC.LEN);
    const failures: string[] = [];
    for (let tick = 0; tick < 2400 && failures.length < 5; tick++) {
      rig.inputs.forEach((input, i) => {
        input.throttle = 1;
        input.boost = (tick + i * 40) % 600 < 420;
        input.jump = (tick + i * 70) % 240 < 40;
        input.steer = Math.sin(tick / 90 + i) * 0.6;
      });
      if (tick % 300 === 0) for (const boat of rig.sim.boats) rig.sim.grantFuel(boat, 12);
      rig.run(1);
      for (const boat of rig.sim.boats) {
        boatToRecord(boat, boat.id, 0, tick, 0, 1, false, sent);
        writeRecord(v, 0, sent);
        if (!readRecord(v, 0, got)) failures.push(`refused at tick ${tick}`);
        else failures.push(...quantisationErrors(sent, got));
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('FX records', () => {
  it('lays the fields out at the documented offsets and round-trips', () => {
    const fx: FxEvent = { slot: 3, kind: 3, other: 11, tick: 4000, value: 0.5, value2: 2.25, x: 1.5, y: 2.5, z: -3.5 };
    const v = view(MSG.FX, 1);
    new Uint8Array(v.buffer, 4).fill(0xff);
    writeFx(v, 0, fx);
    expect([4, 5, 6, 7].map((o) => v.getUint8(o))).toEqual([3, 3, 11, 0]);
    expect(v.getUint32(8, true)).toBe(4000);
    expect([12, 16, 20, 24, 28].map((o) => v.getFloat32(o, true))).toEqual([0.5, 2.25, 1.5, 2.5, -3.5]);
    const got = blankFx();
    expect(readFx(v, 0, got)).toBe(true);
    expect(got).toStrictEqual(fx);

    const rng = createRng(0x99);
    for (let n = 0; n < 5000; n++) {
      const sent = randomFx(rng);
      writeFx(v, 0, sent);
      expect(readFx(v, 0, got)).toBe(true);
      expect(got).toStrictEqual(sent);
    }
  });

  it('writes "no other boat" as 255', () => {
    const v = view(MSG.FX, 1);
    writeFx(v, 0, { ...blankFx(), other: -1 });
    expect(v.getUint8(6)).toBe(255);
  });

  it('clamps numbers, but never turns an unknown kind into a real one', () => {
    const v = view(MSG.FX, 1);
    const got = blankFx();
    for (const value of [NaN, Infinity, -Infinity, 1e30, -1e30]) {
      writeFx(v, 0, { slot: value, kind: 0, other: value, tick: value, value, value2: value, x: value, y: value, z: value });
      expect(readFx(v, 0, got), String(value)).toBe(true);
      expect(badFx(got), String(value)).toBe(false);
    }
    for (const kind of [-1, FX_KINDS.length, 256, 1.5, NaN]) {
      writeFx(v, 0, { ...blankFx(), kind });
      expect(readFx(v, 0, got), String(kind)).toBe(false);
    }
  });

  /** An effect as a modified client would send it: raw bytes, not written by our encoder. */
  const forged = (kind: number, value: number, value2: number): DataView => {
    const v = view(MSG.FX, 1);
    v.setUint8(4, 3);
    v.setUint8(5, kind);
    v.setUint8(6, 255);
    v.setUint32(8, 600, true);
    v.setFloat32(12, value, true);
    v.setFloat32(16, value2, true);
    return v;
  };

  it('keeps a received effect to what its kind can mean, without refusing it', () => {
    const got = blankFx();
    for (const [kind, name] of FX_KINDS.entries()) {
      const [most, most2] = FX_CAPS[name];
      expect(readFx(forged(kind, 100000, 100000), 0, got), name).toBe(true);
      expect([got.value, got.value2], name).toEqual([most, most2]);
      expect(readFx(forged(kind, -100000, -100000), 0, got), name).toBe(true);
      expect([got.value, got.value2], name).toEqual([0, 0]);
      // The encoder applies the same limits, so a relayed copy says no more than the original.
      const v = view(MSG.FX, 1);
      writeFx(v, 0, { ...blankFx(), kind, value: 1e30, value2: 1e30 });
      expect([v.getFloat32(12, true), v.getFloat32(16, true)], name).toEqual([most, most2]);
    }
  });

  it('cannot be used by another player to turn the volume up', () => {
    const loudest = (value: number): number => {
      let peak = 0;
      const hear = (level: number): void => { peak = Math.max(peak, Math.abs(level)); };
      const router = new EventRouter({
        now: () => 100, sfx: (_id, gain) => hear(gain), cue: () => {}, slam: (_boat, energy) => hear(energy),
        music: () => {}, distance: () => 5,
      });
      const got = blankFx();
      for (const [kind, type] of FX_KINDS.entries()) {
        expect(readFx(forged(kind, value, value), 0, got), type).toBe(true);
        // As a rival (boat 3), the way a remote player's effect reaches the presentation bus.
        router.handle({ type, boat: 3, other: -1, value: got.value, value2: got.value2, x: 0, y: 0, z: 0, text: '' });
      }
      return peak;
    };
    for (const value of [100000, -100000]) {
      expect(loudest(value)).toBeGreaterThan(0); // the effects are still heard
      expect(loudest(value)).toBeLessThanOrEqual(1);
    }
  });

  it('carries real simulation effects without clipping any of them', () => {
    const rig = createRig({ boats: ['valkyrie', 'spectre', 'phantom', 'ironclad', 'kraken', 'corsair'] });
    const v = view(MSG.FX, 1);
    const got = blankFx();
    const kinds = new Set<string>();
    const changed: string[] = [];
    rig.bus.onAny((e) => {
      const kind = (FX_KINDS as readonly string[]).indexOf(e.type);
      if (kind < 0 || e.boat < 0) return;
      kinds.add(e.type);
      writeFx(v, 0, { slot: e.boat, kind, other: e.other, tick: 1, value: e.value, value2: e.value2, x: e.x, y: e.y, z: e.z });
      if (!readFx(v, 0, got) || got.value !== Math.fround(e.value) || got.value2 !== Math.fround(e.value2)) {
        changed.push(`${e.type} ${e.value} ${e.value2}`);
      }
    });
    for (let tick = 0; tick < 3600 && changed.length < 5; tick++) {
      rig.inputs.forEach((input, i) => {
        input.throttle = 1;
        input.boost = (tick + i * 40) % 600 < 420;
        input.jump = (tick + i * 70) % 240 < 40;
        input.steer = Math.sin(tick / 90 + i) * 0.6;
      });
      if (tick % 300 === 0) for (const boat of rig.sim.boats) rig.sim.grantFuel(boat, 12);
      rig.run(1);
    }
    expect(changed).toEqual([]);
    for (const kind of ['slam', 'launch', 'land', 'vault', 'overdrive:on', 'overdrive:off']) expect(kinds).toContain(kind);
    // The one kind the race rules emit rather than the simulation.
    expect(FX_CAPS.superstart[1]).toBeGreaterThanOrEqual(Math.max(GOOD_FUEL, SUPER_FUEL_MIN + SUPER_FUEL_BONUS));
  });

  it('rejects each out-of-range field and leaves the output untouched', () => {
    const good = view(MSG.FX, 1);
    writeFx(good, 0, randomFx(createRng(4)));
    const edits: [string, (v: DataView) => void][] = [
      ['slot', (v) => v.setUint8(4, 12)], ['kind', (v) => v.setUint8(5, FX_KINDS.length)],
      ['other', (v) => v.setUint8(6, 12)], ['other 254', (v) => v.setUint8(6, 254)], ['pad', (v) => v.setUint8(7, 1)],
      ['tick', (v) => v.setUint32(8, 200001, true)], ['value', (v) => v.setFloat32(12, 100001, true)],
      ['value2', (v) => v.setFloat32(16, -100001, true)], ['x', (v) => v.setFloat32(20, 20001, true)],
      ['y', (v) => v.setFloat32(24, -501, true)], ['z', (v) => v.setFloat32(28, -20001, true)],
    ];
    for (const offset of [12, 16, 20, 24, 28]) {
      for (const value of [NaN, Infinity, -Infinity]) edits.push([`${value} at ${offset}`, (v) => v.setFloat32(offset, value, true)]);
    }
    for (const [name, edit] of edits) {
      const v = new DataView(good.buffer.slice(0));
      edit(v);
      const out = { ...blankFx(), tick: 77 };
      expect(readFx(v, 0, out), name).toBe(false);
      expect(out, name).toStrictEqual({ ...blankFx(), tick: 77 });
    }
  });
});

describe('binary fuzz', () => {
  it(`takes ${FUZZ_ITERATIONS} random and mutated buffers without throwing or accepting anything out of range`, () => {
    const rng = createRng(0xb1a5);
    const below = (n: number): number => Math.floor(rng() * n);
    const record = new Float64Array(REC.LEN);
    const out = new Float64Array(REC.LEN);
    const again = new Float64Array(REC.LEN);
    const fx = blankFx();
    const fxAgain = blankFx();
    const relayState = view(MSG.STATE, 1);
    const relayFx = view(MSG.FX, 1);
    const failures: string[] = [];
    const seen = { state: 0, badState: 0, fx: 0, badFx: 0, badHeader: 0 };

    const randomBytes = (bytes: Uint8Array, from = 0): void => {
      for (let i = from; i < bytes.length; i++) bytes[i] = below(256);
    };
    const validPacket = (): DataView => {
      const type = rng() < 0.6 ? MSG.STATE : MSG.FX;
      const v = view(type, 1 + below(type === MSG.STATE ? SLOTS : FX_MAX), below(65536));
      for (let i = 0; i < messageCount(v); i++) {
        if (type === MSG.STATE) writeRecord(v, i, randomRecord(rng, record));
        else writeFx(v, i, randomFx(rng));
      }
      return v;
    };
    const make = (): DataView => {
      const shape = below(10);
      if (shape === 0) { // pure noise
        const bytes = new Uint8Array(below(800));
        randomBytes(bytes);
        if (bytes.length > 0 && rng() < 0.5) bytes[0] = 1 + below(2);
        return new DataView(bytes.buffer);
      }
      if (shape === 1) { // a good header over a random body
        const v = view(rng() < 0.5 ? MSG.STATE : MSG.FX, 1 + below(12));
        randomBytes(new Uint8Array(v.buffer), HEADER_BYTES);
        return v;
      }
      const v = validPacket();
      const bytes = new Uint8Array(v.buffer);
      if (shape === 2) { // truncated or padded
        const resized = new Uint8Array(Math.max(0, bytes.length + (rng() < 0.5 ? -1 - below(bytes.length) : 1 + below(70))));
        resized.set(bytes.subarray(0, resized.length));
        return new DataView(resized.buffer);
      }
      for (let n = 1 + below(5); n > 0; n--) { // mutated
        const i = rng() < 0.05 ? below(HEADER_BYTES) : HEADER_BYTES + below(bytes.length - HEADER_BYTES);
        if (rng() < 0.5) bytes[i]! ^= 1 << below(8);
        else bytes[i] = rng() < 0.5 ? below(256) : [0, 1, 0x7f, 0x80, 0xff][below(5)]!;
      }
      return v;
    };

    for (let n = 0; n < FUZZ_ITERATIONS && failures.length < 5; n++) {
      const v = make();
      try {
        const type = messageType(v);
        messageRaceId(v);
        const count = messageCount(v);
        if (type === 0) {
          seen.badHeader++;
          // A reader handed a rejected packet must still stay inside it.
          readRecord(v, below(14) - 1, out);
          readFx(v, below(18) - 1, fx);
          continue;
        }
        const size = type === MSG.STATE ? STATE_BYTES : FX_BYTES;
        if (v.byteLength !== HEADER_BYTES + count * size || count < 1 || count > (type === MSG.STATE ? SLOTS : FX_MAX)) {
          failures.push(`header ${type}/${count}/${v.byteLength}`);
        }
        for (let i = 0; i < count; i++) {
          if (type === MSG.STATE) {
            out.fill(-7);
            if (!readRecord(v, i, out)) {
              seen.badState++;
              if (!out.every((x) => x === -7)) failures.push(`wrote a rejected record, buffer ${n}`);
              continue;
            }
            seen.state++;
            const problem = badRecord(out);
            if (problem) failures.push(`record ${problem}, buffer ${n}`);
            const raw = [24, 26, 28, 30].map((o) => v.getInt16(HEADER_BYTES + i * size + o, true) / 32767);
            const norm = Math.hypot(...raw);
            if (norm < 0.9 - 1e-12 || norm > 1.1 + 1e-12) failures.push(`quaternion norm ${norm}, buffer ${n}`);
            // The server decodes and re-encodes: what it relays must decode again.
            writeRecord(relayState, 0, out);
            if (!readRecord(relayState, 0, again)) failures.push(`relay refused, buffer ${n}`);
          } else {
            fx.tick = -7;
            if (!readFx(v, i, fx)) {
              seen.badFx++;
              if (fx.tick !== -7) failures.push(`wrote a rejected effect, buffer ${n}`);
              continue;
            }
            seen.fx++;
            if (badFx(fx)) failures.push(`effect out of range, buffer ${n}`);
            writeFx(relayFx, 0, fx);
            if (!readFx(relayFx, 0, fxAgain) || !sameJson(fx, fxAgain)) failures.push(`effect relay changed, buffer ${n}`);
          }
        }
      } catch (error) {
        failures.push(`threw ${String(error)}, buffer ${n}`);
      }
    }
    expect(failures).toEqual([]);
    for (const [name, count] of Object.entries(seen)) expect(count, name).toBeGreaterThan(5000);
  }, FUZZ_TIMEOUT);
});

// ───────────────────────────── names, codes, addresses ─────────────────────────────

describe('names', () => {
  it.each<[string, string | null]>([
    ['Rich', 'Rich'], ['  Rich  ', 'Rich'], ['Big    Wake   Bobby Jones', null], ['Big    Wake   Bob', 'Big Wake Bob'],
    ['A_b-c.d 9', 'A_b-c.d 9'], ['ＲＩＣＨ', 'RICH'], ['A B', 'A B'], ['A　　B', 'A B'], ['\tRich\n', 'Rich'],
    ['x'.repeat(16), 'x'.repeat(16)], ['x'.repeat(17), null], [`${' '.repeat(100)}Rich`, 'Rich'], ['x'.repeat(300), null],
    ['', null], ['    ', null], ['a\tb', null], ['a\nb', null], ['a\u0000', null], ['a​b', null],
    ['a‮b', null], ['<script>', null], ['a&b', null], ["D'Angelo", null], ['José', null], ['Ж', null], ['🚤', null],
  ])('sanitizeName(%j)', (raw, expected) => {
    expect(sanitizeName(raw)).toBe(expected);
  });

  it('suffixes reserved and taken names, ignoring case, within the length limit', () => {
    expect(uniqueName('Rich', [])).toBe('Rich');
    expect(uniqueName('Rich', ['rich'])).toBe('Rich2');
    expect(uniqueName('RICH', ['rich', 'Rich2'])).toBe('RICH3');
    expect(uniqueName('YOU', [])).toBe('YOU2');
    expect(uniqueName('you', ['You2'])).toBe('you3');
    for (const rival of RIVAL_NAMES) expect(uniqueName(rival.toUpperCase(), [])).toBe(`${rival.toUpperCase()}2`);
    expect(uniqueName('a'.repeat(16), ['A'.repeat(16)])).toBe(`${'a'.repeat(15)}2`);
    expect(uniqueName('ABCDEFGHIJKLMN O', ['abcdefghijklmn o'])).toBe('ABCDEFGHIJKLMN2');
    const crowd = ['Bo', ...Array.from({ length: 10 }, (_, i) => `Bo${i + 2}`)];
    expect(uniqueName('Bo', crowd)).toBe('Bo12');
    const taken: string[] = [];
    for (let i = 0; i < 40; i++) {
      const name = uniqueName('Sixteen chars ok', taken);
      expect(name).toMatch(NAME_PATTERN);
      expect(taken.map((t) => t.toLowerCase())).not.toContain(name.toLowerCase());
      taken.push(name);
    }
  });
});

describe('join code', () => {
  it.each<[string, string | null]>([
    ['ABCD2345', 'ABCD2345'], ['abcd-2345', 'ABCD2345'], [' ab cd 23-45 ', 'ABCD2345'], ['IiLlOo01', '11110001'],
    ['ABCD234', null], ['ABCD23456', null], ['UUUUUUUU', null], ['ABCD_234', null], ['ABCD234!', null], ['', null],
    ['--------', null], ['ABCDEFß', null], ['ıBCD2345', null], ['ＡＢＣＤ2345', null], ['A'.repeat(100), null],
    [`ABCD2345${' '.repeat(100)}`, null],
  ])('normalizeCode(%j)', (raw, expected) => {
    expect(normalizeCode(raw)).toBe(expected);
  });

  it('covers the whole Crockford alphabet and formats as XXXX-XXXX', () => {
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    for (const ch of 'ILOU') expect(CODE_ALPHABET).not.toContain(ch);
    for (const ch of CODE_ALPHABET) expect(normalizeCode(ch.toLowerCase().repeat(CODE_LENGTH))).toBe(ch.repeat(CODE_LENGTH));
    expect(formatCode('ABCD2345')).toBe('ABCD-2345');
    expect(normalizeCode(formatCode('ZYXW9876'))).toBe('ZYXW9876');
    expect(formatCode('ABC')).toBe('ABC');
  });
});

describe('host address', () => {
  it.each<[string, string, number]>([
    ['localhost', 'localhost', 24565], ['localhost:24565', 'localhost', 24565], ['  192.168.1.20 \n', '192.168.1.20', 24565],
    ['192.168.1.20:5000', '192.168.1.20', 5000], ['100.101.102.103', '100.101.102.103', 24565],
    ['127.0.0.1:1', '127.0.0.1', 1], ['255.255.255.255:65535', '255.255.255.255', 65535], ['My-PC', 'my-pc', 24565],
    ['my_pc.local:80', 'my_pc.local', 80], ['host.example.com.', 'host.example.com.', 24565],
    ['[::1]', '[::1]', 24565], ['[::1]:9000', '[::1]', 9000], ['::1', '[::1]', 24565], ['fe80::1', '[fe80::1]', 24565],
    ['2001:DB8:0:0:0:0:0:1', '[2001:db8::1]', 24565], ['[2001:db8::1]:24565', '[2001:db8::1]', 24565],
    ['::ffff:1.2.3.4', '[::ffff:102:304]', 24565],
  ])('reads %j', (raw, host, port) => {
    expect(parseAddress(raw)).toEqual({ url: `ws://${host}:${port}/`, host, port });
  });

  it.each([
    '', '   ', 'ws://localhost', 'wss://host:1', 'http://host', '//host', 'host/', 'host/path', 'user@host', 'host?x',
    'host#x', 'ho st', 'host :80', 'host: 80', 'host\t:80', 'host\\path', 'ex%41mple', 'host:', 'host:0', 'host:65536',
    'host:123456', 'host:-1', 'host:abc', 'host:80:90x', ':80', 'ws:localhost', '[::1', '::1]', '[]', '[::1]:', '[::1]x',
    '[::1]:0', '[::1]:65536', '[1.2.3.4]', '[localhost]', 'fe80::1%eth0', '[fe80::1%25eth0]', ':::', '1:2:3:4:5:6:7:8:9',
    '12345', '1.2.3', '1.2.3.4.5', '1.2.3.4.', '256.1.1.1', '01.2.3.4', '0x7f.0.0.1', '0x7f000001', '192.168.1.20:',
    '-host', 'host-', 'a..b', '.host', 'münchen.de', 'ｈｏｓｔ', 'a'.repeat(64), 'a.'.repeat(127) + 'a', 'a'.repeat(5000),
  ])('refuses %j', (raw) => {
    expect(parseAddress(raw)).toBeNull();
  });

  it('defaults to port 24565', () => {
    expect(DEFAULT_PORT).toBe(24565);
    expect(parseAddress('friend.example')?.port).toBe(DEFAULT_PORT);
  });
});

// ───────────────────────────── constants and content ─────────────────────────────

describe('constants', () => {
  it('keeps the agreed values', () => {
    expect([PROTOCOL, SUBPROTOCOL, SLOTS, NAME_MAX, GO_TICK]).toEqual([2, 'stormwake', 12, 16, 480]);
    expect(Object.values(CLOSE)).toEqual([4001, 4002, 4003, 4004, 4005, 4006, 4007, 4008, 4009, 4010, 4011]);
    expect([1, 2, 4, 5, 8].map(humanSendTicks)).toEqual([2, 2, 2, 4, 4]);
  });

  it('swaps a slot with local id 0, and is its own inverse', () => {
    for (let mine = -1; mine < SLOTS; mine++) {
      const mapped = new Set<number>();
      for (let id = 0; id < SLOTS; id++) {
        const local = swapSlot(id, mine);
        mapped.add(local);
        expect(swapSlot(local, mine)).toBe(id);
        if (mine < 0 || (id !== 0 && id !== mine)) expect(local).toBe(id);
      }
      expect(mapped.size).toBe(SLOTS);
      if (mine >= 0) expect([swapSlot(mine, mine), swapSlot(0, mine)]).toEqual([0, mine]);
      expect(swapSlot(-1, mine)).toBe(-1); // "no boat" stays "no boat"
    }
  });

  it('lists the same craft as the game, and names every course in append-only wire order', () => {
    expect([...BOAT_IDS]).toEqual(BOATS.map((b) => b.id));
    // the first three keep their places for good; a later course goes at the end
    expect([...TRACK_IDS]).toEqual(['solaris', 'ironvale', 'synesthesia', 'frostmaw', 'kowloon', 'caldera']);
    // every course of the catalog has a wire id, and nothing else has one
    expect([...TRACK_IDS].sort()).toEqual(TRACKS.map((t) => t.id).sort());
    // so every playable one can be picked online (the lobby offers the playable ones in catalog order)
    for (const t of TRACKS.filter((x) => x.playable)) expect(TRACK_IDS as readonly string[]).toContain(t.id);
  });

  it.each(activeCourseIds())('has room on the wire for everything in %s', (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    for (const things of [layout.pickups, layout.destructibles, layout.hazards]) expect(things.length).toBeLessThanOrEqual(256);
    expect(layout.catastrophes.length).toBeLessThanOrEqual(16);
    expect(spline.branchCount).toBeLessThanOrEqual(32);
    for (let b = 0; b < spline.branchCount; b++) expect(spline.length(b)).toBeLessThan(20000);
    expect(spline.mainLength * (MAX_LAPS + 1)).toBeLessThan(100000);
    for (const point of layout.branches.flatMap((branch) => branch.points)) {
      expect(Math.max(Math.abs(point.x), Math.abs(point.z))).toBeLessThan(19000);
      expect(point.y).toBeGreaterThan(-450);
      expect(point.y).toBeLessThan(1900);
    }
  });

  it('has a build id that fits the protocol', () => {
    // The repository root as a plain path; on Windows a file URL's path has a slash before the drive letter.
    const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, '');
    for (const id of [BUILD_ID, buildId(root)]) {
      expect(id.length).toBeGreaterThan(0);
      expect(id.length).toBeLessThanOrEqual(32);
      expect(parseServerMessage(JSON.stringify({ ...SERVER.reject, build: id }))).not.toBeNull();
    }
  });

  it('refuses a build id override that the protocol could not carry', () => {
    try {
      vi.stubEnv('STORMWAKE_BUILD_ID', 'release-7');
      expect(buildId('unused')).toBe('release-7');
      for (const bad of ['x'.repeat(33), 'release-7\n', 'a\tb', 'café']) {
        vi.stubEnv('STORMWAKE_BUILD_ID', bad);
        expect(() => buildId('unused'), JSON.stringify(bad)).toThrow(/printable ASCII/);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
