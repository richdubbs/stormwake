/**
 * JSON control messages and their validators. Everything from the network is hostile, in both directions:
 *  - the text length is capped before JSON.parse;
 *  - every object must have exactly the expected own keys, and every field is typed and ranged;
 *  - message types and enum values are looked up in fixed lists, so '__proto__' or 'constructor' match nothing;
 *  - the result is built field by field. Parsed objects are never returned, merged or spread.
 * The parsers never throw: anything unacceptable is null.
 * Senders must keep their values inside these ranges, or the receiver drops the connection.
 */
import { RIVAL_NAMES } from '../../boats/boatCatalog';
import type { BoatId, PlayableTrackId } from '../../core/types';
import { BOAT_IDS, MAX_CLIENT_FRAME, MAX_LAPS, MAX_SERVER_FRAME, MIN_LAPS, SLOTS, TRACK_IDS } from './constants';
import { NAME_PATTERN } from './text';

export type RoomPhase = 'lobby' | 'loading' | 'racing' | 'results';
export type LiveryIndex = 0 | 1 | 2;
export type RejectReason = 'version' | 'code' | 'full' | 'blocked' | 'bad';
export type ClaimKind = 'pickup' | 'break' | 'hazard';
/** 'idle' is only ever sent by a matched room: it has no host to remove a boat that goes nowhere. */
export type RetireReason = 'left' | 'timeout' | 'noload' | 'invalid' | 'idle';

export interface PlayerInfo {
  pid: number;
  name: string;
  boat: BoatId;
  livery: LiveryIndex;
  gold: boolean;
  ready: boolean;
  host: boolean;
  connected: boolean;
  away: boolean;
  rttMs: number;
  slot: number; // -1 not in the current race
}
/** A matched room's own clocks. It has no host, so these are what tells its players what happens next. */
export interface MatchInfo {
  startsIn: number; // whole seconds to the start of the race, 0 = no countdown
  waitLeft: number; // whole seconds until players who are not ready are removed, 0 = no such deadline
}
export interface LobbyInfo {
  rev: number;
  phase: RoomPhase;
  track: PlayableTrackId;
  laps: number;
  players: PlayerInfo[]; // <=12 (a private room holds 8)
  match: MatchInfo | null; // null: a private room, run by its host
}
export interface HostInfo { code: string; addresses: string[] /* <=12 strings <=64 */; port: number }
export interface GridEntry {
  slot: number;
  pid: number; // 0 AI
  rival: number; // -1 human
  pilot: string;
  boat: BoatId;
  livery: LiveryIndex;
  gold: boolean;
  gridSlot: number;
}
export interface RaceSetup {
  raceId: number;
  track: PlayableTrackId;
  laps: number;
  seed: number; // u32
  grid: GridEntry[]; // exactly 12, grid[i].slot === i, gridSlot a permutation of 0..11
}
export interface LedgerRow { slot: number; lap: number; finish: number /* 0 = unfinished */; best: number }
export interface Ledger {
  tick: number;
  destroyed: number[];
  hazards: [number, number][]; // index, tick
  pickups: [number, number][]; // index, readyAt sim s; only future ones
  cats: [number, number, number][]; // index, triggeredAt, impactAt
  rows: LedgerRow[];
  retired: number[];
  deadline: number; // race s, 0 none
}
export interface ResultRow { slot: number; position: number; time: number /* 0 = DNF */; gap: number; best: number }
export interface SmashData { tick: number; k: number; side: -1 | 1; rx: number; rz: number; x: number; y: number; z: number }
export interface BumpData { tick: number; dvx: number; dvz: number; dyaw: number; x: number; y: number; z: number }

export type ClientMessage =
  | { t: 'hello'; proto: number; build: string; code: string; hostKey: string; resume: string; name: string; keepRace: boolean }
  | { t: 'ping'; id: number; c: number; rtt: number }
  | { t: 'pick'; boat: BoatId; livery: LiveryIndex; gold: boolean }
  | { t: 'ready'; on: boolean }
  | { t: 'setup'; track: PlayableTrackId; laps: number }
  | { t: 'start' }
  | { t: 'toLobby' }
  | { t: 'leave' }
  | { t: 'kick'; pid: number }
  | { t: 'loaded'; raceId: number }
  | { t: 'away'; on: boolean }
  | { t: 'claim'; raceId: number; kind: ClaimKind; index: number; tick: number }
  | ({ t: 'smash'; raceId: number; to: number } & SmashData)
  | ({ t: 'bump'; raceId: number; to: number } & BumpData)
  | { t: 'finish'; raceId: number; time: number; best: number };

export type ServerMessage =
  | {
    t: 'welcome'; pid: number; token: string; host: boolean; lobby: LobbyInfo; hostInfo: HostInfo | null;
    raceId: number; /* >0: your slot in it is still yours */ slot: number;
  }
  | { t: 'reject'; why: RejectReason; proto: number; build: string }
  | { t: 'pong'; id: number; c: number; s: number }
  | { t: 'lobby'; lobby: LobbyInfo }
  | { t: 'load'; setup: RaceSetup }
  | { t: 'go'; raceId: number; t0: number }
  | { t: 'claim'; raceId: number; kind: ClaimKind; index: number; tick: number; slot: number }
  | { t: 'cat'; raceId: number; index: number; triggeredAt: number; impactAt: number }
  | ({ t: 'smash'; raceId: number; from: number; to: number } & SmashData)
  | ({ t: 'bump'; raceId: number; from: number; to: number } & BumpData)
  | { t: 'finished'; raceId: number; slot: number; time: number; best: number }
  | { t: 'retire'; raceId: number; slot: number; why: RetireReason }
  | { t: 'ledger'; raceId: number; ledger: Ledger }
  | { t: 'results'; raceId: number; rows: ResultRow[] }
  | { t: 'closed'; raceId: number }
  | { t: 'notice'; code: 'kicked' | 'shutdown' | 'aborted' | 'idle' };

// ───────────────────────── readers ─────────────────────────
// A reader returns a fresh, checked value, or undefined (which JSON cannot produce) when the input is not acceptable.

type Reader<T> = (value: unknown) => T | undefined;
type Shape<T> = { [K in keyof T]-?: Reader<T[K]> };
type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: JsonObject, key: string): unknown => (Object.hasOwn(object, key) ? object[key] : undefined);

/** `+ 0` turns -0 into 0. NaN fails both comparisons and infinities fail the finite bounds. */
const num = (min: number, max: number): Reader<number> => (v) =>
  (typeof v === 'number' && v >= min && v <= max ? v + 0 : undefined);
const int = (min: number, max: number): Reader<number> => {
  const ranged = num(min, max);
  return (v) => (Number.isInteger(v) ? ranged(v) : undefined);
};
const str = (maxLength: number): Reader<string> => (v) =>
  (typeof v === 'string' && v.length <= maxLength ? v : undefined);
const matching = (pattern: RegExp): Reader<string> => (v) =>
  (typeof v === 'string' && pattern.test(v) ? v : undefined);
const bool: Reader<boolean> = (v) => (typeof v === 'boolean' ? v : undefined);
const oneOf = <const T extends readonly unknown[]>(list: T): Reader<T[number]> => (v) => {
  const i = list.indexOf(v);
  return i < 0 ? undefined : list[i];
};
const nullable = <T>(read: Reader<T>): Reader<T | null> => (v) => (v === null ? null : read(v));

/** Exactly the keys of `shape`, as own properties: nothing missing, nothing extra. */
function record<T>(shape: Shape<T>): Reader<T> {
  const keys = Object.keys(shape) as (keyof T & string)[];
  return (v) => {
    if (!isObject(v) || Object.keys(v).length !== keys.length) return undefined;
    const out: Partial<T> = {};
    for (const key of keys) {
      if (!Object.hasOwn(v, key)) return undefined;
      const field = shape[key](v[key]);
      if (field === undefined) return undefined;
      out[key] = field;
    }
    return out as T;
  };
}

function list<T>(item: Reader<T>, maxLength: number, minLength = 0): Reader<T[]> {
  return (v) => {
    if (!Array.isArray(v) || v.length > maxLength || v.length < minLength) return undefined;
    const out: T[] = [];
    for (let i = 0; i < v.length; i++) {
      const element = item(v[i]);
      if (element === undefined) return undefined;
      out.push(element);
    }
    return out;
  };
}

const pair = (a: Reader<number>, b: Reader<number>): Reader<[number, number]> => (v) => {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const x = a(v[0]);
  const y = b(v[1]);
  return x === undefined || y === undefined ? undefined : [x, y];
};

const triple = (a: Reader<number>, b: Reader<number>, c: Reader<number>): Reader<[number, number, number]> => (v) => {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  const x = a(v[0]);
  const y = b(v[1]);
  const z = c(v[2]);
  return x === undefined || y === undefined || z === undefined ? undefined : [x, y, z];
};

/** A cross-field rule on a value whose fields have already passed. */
const where = <T>(read: Reader<T>, rule: (value: T) => boolean): Reader<T> => (v) => {
  const value = read(v);
  return value !== undefined && rule(value) ? value : undefined;
};

const distinct = <T>(items: readonly T[], key: (item: T) => number): boolean => new Set(items.map(key)).size === items.length;

// ───────────────────────── field types ─────────────────────────

const ID_MAX = 0x7fffffff; // pid, lobby revision, ping id, protocol number
const TICK_MAX = 200000;
const INDEX_MAX = 255;
const INDEX_COUNT = INDEX_MAX + 1;
const CATASTROPHE_COUNT = 16;
const CLOCK_MS_MAX = 1e15; // a monotonic or epoch clock in ms
const SIM_S_MAX = 10000; // sim seconds; TICK_MAX ticks are under 1700 s
const TIME_MAX = 700; // race and lap times, s
const GAP_MAX = 100000; // s; the gap of an unfinished boat is an estimate and can be long
const DEADLINE_MAX = 1000; // race s: up to FINISH_DEADLINE_S after a finish just before RACE_CAP_S

const raceId = int(1, 65535);
const slot = int(0, SLOTS - 1);
const slotOrNone = int(-1, SLOTS - 1);
const pid = int(1, ID_MAX);
const tick = int(0, TICK_MAX);
const index = int(0, INDEX_MAX);
const laps = int(MIN_LAPS, MAX_LAPS);
const raceTime = num(0, TIME_MAX);
const simTime = num(0, SIM_S_MAX);
const clockMs = num(0, CLOCK_MS_MAX);
const rtt = num(0, 9999);
const proto = int(0, ID_MAX);
/**
 * Printable ASCII only. The peer chooses it, and it ends up in the version-mismatch message and perhaps the server
 * window, where control or text-direction characters could rewrite what is shown. 'hello' and 'reject' are frozen, so
 * this cannot be tightened later.
 */
const build = matching(/^[\x20-\x7e]{0,32}$/);
const joinCode = str(16);
const secret = str(32); // hostKey and resume as a client sends them; '' when unused
const token = matching(/^[0-9a-f]{32}$/i);
const posXZ = num(-20000, 20000);
const posY = num(-500, 2000);
const unit = num(-1.01, 1.01);
const deltaV = num(-12, 12);
const boat = oneOf(BOAT_IDS);
const track = oneOf(TRACK_IDS);
const livery = oneOf([0, 1, 2]);
const claimKind = oneOf(['pickup', 'break', 'hazard']);
const playerName = matching(NAME_PATTERN);
/** Rival names are fixed data and one holds an apostrophe, which human names may not. */
const AI_PILOT_PATTERN = /^[A-Za-z0-9 _.'-]{1,16}$/;

// ───────────────────────── structures ─────────────────────────

const playerInfo = record<PlayerInfo>({
  pid, name: playerName, boat, livery, gold: bool, ready: bool, host: bool, connected: bool, away: bool,
  rttMs: rtt, slot: slotOrNone,
});

const matchInfo = record<MatchInfo>({ startsIn: int(0, 60), waitLeft: int(0, 120) });

const lobbyInfo = record<LobbyInfo>({
  rev: int(0, ID_MAX),
  phase: oneOf(['lobby', 'loading', 'racing', 'results']),
  track,
  laps,
  players: list(playerInfo, SLOTS),
  match: nullable(matchInfo),
});

const hostInfo = record<HostInfo>({ code: joinCode, addresses: list(str(64), 12), port: int(1, 65535) });

const gridEntry = where(
  record<GridEntry>({
    slot, pid: int(0, ID_MAX), rival: int(-1, RIVAL_NAMES.length - 1), pilot: matching(AI_PILOT_PATTERN),
    boat, livery, gold: bool, gridSlot: slot,
  }),
  // AI entries have pid 0 and a rival; humans have a pid, no rival and a sanitised name.
  (e) => (e.pid === 0 ? e.rival >= 0 : e.rival === -1 && NAME_PATTERN.test(e.pilot)),
);

/** Every human a different player. A matched room can fill the whole grid with them. */
function humansFit(grid: readonly GridEntry[]): boolean {
  return distinct(grid.filter((e) => e.pid !== 0), (e) => e.pid);
}

const raceSetup = where(
  record<RaceSetup>({ raceId, track, laps, seed: int(0, 0xffffffff), grid: list(gridEntry, SLOTS, SLOTS) }),
  (s) => s.grid.every((e, i) => e.slot === i) && distinct(s.grid, (e) => e.gridSlot) && humansFit(s.grid),
);

const ledger = record<Ledger>({
  tick,
  destroyed: list(index, INDEX_COUNT),
  hazards: list(pair(index, tick), INDEX_COUNT),
  pickups: list(pair(index, simTime), INDEX_COUNT),
  cats: list(where(triple(index, simTime, simTime), (c) => c[2] >= c[1]), CATASTROPHE_COUNT),
  rows: where(
    list(record<LedgerRow>({ slot, lap: int(0, MAX_LAPS), finish: raceTime, best: raceTime }), SLOTS),
    (rows) => distinct(rows, (r) => r.slot),
  ),
  retired: list(slot, SLOTS),
  deadline: num(0, DEADLINE_MAX),
});

const resultRows = where(
  list(
    record<ResultRow>({ slot, position: int(1, SLOTS), time: raceTime, gap: num(0, GAP_MAX), best: raceTime }),
    SLOTS,
  ),
  (rows) => distinct(rows, (r) => r.slot) && distinct(rows, (r) => r.position),
);

const smashShape: Shape<SmashData> = {
  tick, k: num(0, 1), side: oneOf([-1, 1]), rx: unit, rz: unit, x: posXZ, y: posY, z: posXZ,
};
/** (rx, rz) is a direction. Holding only each part to 1.01 would let a diagonal pair shove 43% harder than any hit. */
const isDirection = (s: SmashData): boolean => Math.hypot(s.rx, s.rz) <= 1.01;
const bumpShape: Shape<BumpData> = {
  tick, dvx: deltaV, dvz: deltaV, dyaw: num(-3, 3), x: posXZ, y: posY, z: posXZ,
};

// ───────────────────────── messages ─────────────────────────

type Table<M extends { t: string }> = { [K in M['t']]: Reader<Extract<M, { t: K }>> };
type Of<M extends { t: string }, K extends M['t']> = Extract<M, { t: K }>;
type Client<K extends ClientMessage['t']> = Of<ClientMessage, K>;
type Server<K extends ServerMessage['t']> = Of<ServerMessage, K>;

const CLIENT: Table<ClientMessage> = {
  hello: record<Client<'hello'>>({
    t: oneOf(['hello']), proto, build, code: joinCode, hostKey: secret, resume: secret, name: str(64), keepRace: bool,
  }),
  ping: record<Client<'ping'>>({ t: oneOf(['ping']), id: int(0, ID_MAX), c: clockMs, rtt }),
  pick: record<Client<'pick'>>({ t: oneOf(['pick']), boat, livery, gold: bool }),
  ready: record<Client<'ready'>>({ t: oneOf(['ready']), on: bool }),
  setup: record<Client<'setup'>>({ t: oneOf(['setup']), track, laps }),
  start: record<Client<'start'>>({ t: oneOf(['start']) }),
  toLobby: record<Client<'toLobby'>>({ t: oneOf(['toLobby']) }),
  leave: record<Client<'leave'>>({ t: oneOf(['leave']) }),
  kick: record<Client<'kick'>>({ t: oneOf(['kick']), pid }),
  loaded: record<Client<'loaded'>>({ t: oneOf(['loaded']), raceId }),
  away: record<Client<'away'>>({ t: oneOf(['away']), on: bool }),
  claim: record<Client<'claim'>>({ t: oneOf(['claim']), raceId, kind: claimKind, index, tick }),
  smash: where(record<Client<'smash'>>({ t: oneOf(['smash']), raceId, to: slot, ...smashShape }), isDirection),
  bump: record<Client<'bump'>>({ t: oneOf(['bump']), raceId, to: slot, ...bumpShape }),
  finish: record<Client<'finish'>>({ t: oneOf(['finish']), raceId, time: raceTime, best: raceTime }),
};

const SERVER: Table<ServerMessage> = {
  welcome: where(
    record<Server<'welcome'>>({
      t: oneOf(['welcome']), pid, token, host: bool, lobby: lobbyInfo, hostInfo: nullable(hostInfo),
      raceId: int(0, 65535), slot: slotOrNone,
    }),
    (m) => m.raceId === 0 || m.slot >= 0,
  ),
  // The shape of 'reject' is frozen forever: any version must be able to read why it was refused.
  reject: record<Server<'reject'>>({
    t: oneOf(['reject']), why: oneOf(['version', 'code', 'full', 'blocked', 'bad']), proto, build,
  }),
  pong: record<Server<'pong'>>({ t: oneOf(['pong']), id: int(0, ID_MAX), c: clockMs, s: clockMs }),
  lobby: record<Server<'lobby'>>({ t: oneOf(['lobby']), lobby: lobbyInfo }),
  load: record<Server<'load'>>({ t: oneOf(['load']), setup: raceSetup }),
  go: record<Server<'go'>>({ t: oneOf(['go']), raceId, t0: clockMs }),
  claim: record<Server<'claim'>>({ t: oneOf(['claim']), raceId, kind: claimKind, index, tick, slot }),
  cat: where(
    record<Server<'cat'>>({ t: oneOf(['cat']), raceId, index, triggeredAt: simTime, impactAt: simTime }),
    (m) => m.impactAt >= m.triggeredAt,
  ),
  smash: where(
    record<Server<'smash'>>({ t: oneOf(['smash']), raceId, from: slot, to: slot, ...smashShape }), isDirection,
  ),
  bump: record<Server<'bump'>>({ t: oneOf(['bump']), raceId, from: slot, to: slot, ...bumpShape }),
  finished: record<Server<'finished'>>({ t: oneOf(['finished']), raceId, slot, time: raceTime, best: raceTime }),
  retire: record<Server<'retire'>>({
    t: oneOf(['retire']), raceId, slot, why: oneOf(['left', 'timeout', 'noload', 'invalid', 'idle']),
  }),
  ledger: record<Server<'ledger'>>({ t: oneOf(['ledger']), raceId, ledger }),
  results: record<Server<'results'>>({ t: oneOf(['results']), raceId, rows: resultRows }),
  closed: record<Server<'closed'>>({ t: oneOf(['closed']), raceId }),
  notice: record<Server<'notice'>>({ t: oneOf(['notice']), code: oneOf(['kicked', 'shutdown', 'aborted', 'idle']) }),
};

/** The length is checked before parsing, so JSON.parse never sees more than `maxLength` characters. */
function parseObject(text: string, maxLength: number): JsonObject | null {
  if (typeof text !== 'string' || text.length > maxLength) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function parseMessage<M extends { t: string }>(text: string, maxLength: number, table: Table<M>): M | null {
  const object = parseObject(text, maxLength);
  if (!object) return null;
  const type = own(object, 't');
  // hasOwn, so that no inherited name ('constructor', '__proto__', 'toString') selects a reader.
  if (typeof type !== 'string' || !Object.hasOwn(table, type)) return null;
  const read = table[type as M['t']] as Reader<M>;
  return read(object) ?? null;
}

export function parseClientMessage(text: string): ClientMessage | null {
  return parseMessage<ClientMessage>(text, MAX_CLIENT_FRAME, CLIENT);
}

export function parseServerMessage(text: string): ServerMessage | null {
  return parseMessage<ServerMessage>(text, MAX_SERVER_FRAME, SERVER);
}

/**
 * The part of 'hello' that every protocol version shares (its shape is frozen forever). Other keys are ignored, so a
 * newer client can still be authenticated and then told that the versions differ.
 */
export function peekHello(
  text: string,
): { proto: number; build: string; code: string; hostKey: string; resume: string } | null {
  const object = parseObject(text, MAX_CLIENT_FRAME);
  if (!object || own(object, 't') !== 'hello') return null;
  const p = proto(own(object, 'proto'));
  const b = build(own(object, 'build'));
  const c = joinCode(own(object, 'code'));
  const h = secret(own(object, 'hostKey'));
  const r = secret(own(object, 'resume'));
  if (p === undefined || b === undefined || c === undefined || h === undefined || r === undefined) return null;
  return { proto: p, build: b, code: c, hostKey: h, resume: r };
}
