/**
 * One room: logins, the lobby, the phase and role gates, and the life of its races (RaceRun). A private server runs one,
 * with a host and a join code. A lobby server runs several matched ones through its Matchmaker: they have neither, and
 * start their own races. Every difference between the two is behind `matched`.
 *
 * Pure TypeScript with an injected clock, random source, transport (RoomPeer) and race authority: no node: imports.
 * Everything a peer sends is hostile. Every entry point is guarded so that a failure costs only the sender, received
 * text and bytes are never forwarded (messages are rebuilt from parsed values), nothing peer-chosen is logged except
 * sanitised names, and every collection is bounded.
 */
import type { PlayableTrackId } from '../../core/types';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import {
  CLOSE, DEFAULT_LAPS, FX_BYTES, FX_MAX, HEADER_BYTES, HOLD_MS, MAX_CLIENT_FRAME, MAX_GUESTS, PROTOCOL, SLOTS,
  STATE_BYTES,
} from '../protocol/constants';
import {
  parseClientMessage, peekHello, type ClientMessage, type HostInfo, type LiveryIndex, type LobbyInfo, type MatchInfo,
  type RejectReason, type ServerMessage,
} from '../protocol/messages';
import { normalizeCode, sanitizeName, uniqueName } from '../protocol/text';
import { MSG, messageCount, messageRaceId, messageType } from '../protocol/wire';
import { RaceRun, type RaceChannel } from './RaceRun';
import type { CreateRaceAuthority } from './authority';
import {
  CONNECTION_RATES, DROP_LIMIT, DROP_WINDOW_MS, FORWARDED_KEY, FailureTable, SlidingWindow, TokenBucket,
  constantTimeEqual, randomHex, randomUint32, weakCodeReason, weakHostKeyReason, type Rate, type SharedAllowance,
} from './limits';
import { MATCH, ReadyClock, matchedRaceRules } from './matchRules';
import { buildRaceSetup } from './raceSetup';
import type { TrackFacts } from './trackFacts';

export interface RoomPeer {
  text(json: string): void;
  binary(bytes: Uint8Array, droppable: boolean): void; // must copy before returning
  close(code: number): void;
  /** Optional: this peer has logged in, so the transport may move it out of its pool of pending connections. */
  authenticated?(): void;
}

export interface RoomLink {
  text(data: string): void;
  binary(data: ArrayBuffer): void;
  gone(): void;
}

/** What a room of a public lobby gets from its Matchmaker, in place of a join code and a host. */
export interface MatchedOptions {
  /** The courses its races are drawn from. */
  courses: readonly PlayableTrackId[];
  /** A new player id, different from every other room's: waiting rooms are merged, and their players with them. */
  nextPid(): number;
  /** One allowance of log lines for all rooms, so that making rooms does not buy more of them. */
  peerLines?: TokenBucket;
}

export interface RoomOptions {
  build: string;
  /** Canonical join code (8 characters, no hyphen). Weak codes are refused. Required unless the room is matched. */
  code?: string;
  hostKey?: string; // required unless the room is matched
  hostInfo?: HostInfo; // required unless the room is matched
  matched?: MatchedOptions;
  now(): number; // monotonic ms
  random(out: Uint8Array): void; // must be cryptographically secure
  log?(line: string): void;
  /** Course facts for checking what players report (trackFacts.ts). */
  tracks(track: PlayableTrackId): TrackFacts;
  createAuthority: CreateRaceAuthority;
}

export const HELLO_TIMEOUT_MS = 5000;
/**
 * Connections that have not logged in. The transport has tighter limits (its gate holds at most 32 pending sockets);
 * this one holds for any transport, and sits above the gate's so that it never chooses a victim before the gate does.
 */
export const PENDING_LINKS_MAX = 48;
export const BANNED_MAX = 64;
/**
 * Lines that other people can cause (joining, leaving, bad logins) share this allowance. Joining and leaving in a loop
 * wrote hundreds of lines a second: that pushes the join code out of the host's window, and writing to a Windows
 * console can stall the whole process.
 */
export const PEER_LOG_RATE: Rate = [0.5, 30];
/** Lobby updates are coalesced to at most one per interval, so one player toggling cannot multiply traffic. */
export const LOBBY_INTERVAL_MS = 100;
const RTT_NOTABLE_MS = 15;
const RTT_INTERVAL_MS = 2000;
const NORMAL_CLOSE = 1000;
const MAX_BINARY = HEADER_BYTES + Math.max(STATE_BYTES, FX_MAX * FX_BYTES);

export const REJECT_CLOSE: Record<RejectReason, number> = {
  version: CLOSE.version, code: CLOSE.code, full: CLOSE.full, blocked: CLOSE.blocked, bad: CLOSE.protocol,
};

type Allowances = { [K in keyof typeof CONNECTION_RATES]: TokenBucket };

interface Connection {
  readonly peer: RoomPeer;
  readonly address: string;
  readonly loopback: boolean;
  readonly openedAt: number;
  /** Its own until it logs in, then its player's. */
  allowances: Allowances;
  /** What its address may send over all its connections together (a lobby's outside addresses), or null. */
  readonly shared: SharedAllowance | null;
  readonly drops: SlidingWindow;
  player: Player | null;
  open: boolean;
}

/** A player's seat, as one matched room hands it to another. Only a Room looks inside. */
export interface Seat {
  readonly pid: number;
}

interface Player extends Seat {
  name: string; // changes only when a merge brings two of the same name together
  readonly token: string;
  readonly host: boolean;
  boat: LobbyInfo['players'][number]['boat'];
  livery: LiveryIndex;
  gold: boolean;
  ready: boolean;
  away: boolean;
  rttMs: number;
  /** Rate allowances follow the player: with new ones per socket, resuming over and over bought a burst each time. */
  readonly allowances: Allowances;
  connection: Connection | null;
  lostAt: number;
  address: string; // of the latest connection
  loopback: boolean;
}

type HelloLess = Exclude<ClientMessage, { t: 'hello' }>;

export class Room {
  private readonly options: RoomOptions;
  private readonly matched: MatchedOptions | null;
  private readonly hostInfo: HostInfo | null; // null: a matched room
  private readonly hostKey: string; // '' in a matched room, where it is never compared
  /** Matched rooms only: the countdown, what was last said of it, and since when the results or an empty race. */
  private readonly clock = new ReadyClock();
  private sentMatch: MatchInfo = { startsIn: 0, waitLeft: 0 };
  private resultsSince = 0;
  private emptySince: number | null = null;
  private readonly connections = new Set<Connection>();
  private readonly players = new Map<number, Player>(); // in the order they came: a merge need not keep pid order
  private readonly banned = new Set<string>();
  private readonly failures = new FailureTable();
  private race: RaceRun | null = null;
  private track: PlayableTrackId = 'solaris';
  private laps = DEFAULT_LAPS;
  private revision = 0;
  private nextPid = 1;
  private nextRaceId: number;
  private lobbyDirty = false;
  private lobbySentAt = -Infinity;
  private rttSharedAt = -Infinity;
  private closed = false;
  private readonly peerLines: TokenBucket;
  private unshownLines = 0;

  constructor(options: RoomOptions) {
    if (!/^[\x20-\x7e]{1,32}$/.test(options.build)) throw new Error('the build id must be 1 to 32 printable characters');
    this.options = options;
    this.matched = options.matched ?? null;
    if (this.matched) {
      if (this.matched.courses.length === 0) throw new Error('a matched room needs at least one course');
      this.track = this.matched.courses[0]!;
      this.hostKey = '';
      this.hostInfo = null;
    } else {
      const { code = '', hostKey = '', hostInfo } = options;
      if (normalizeCode(code) !== code) throw new Error('the join code must be in canonical form');
      const weakCode = weakCodeReason(code);
      if (weakCode !== null) throw new Error(`the join code ${weakCode}`);
      const weakKey = weakHostKeyReason(hostKey);
      if (weakKey !== null) throw new Error(`the host key ${weakKey}`);
      if (!hostInfo) throw new Error('a private room needs its host information');
      this.hostKey = hostKey.toLowerCase();
      // Cut to what a client accepts: a PC with many adapters must not produce a welcome its own browser rejects.
      this.hostInfo = {
        code,
        addresses: hostInfo.addresses.filter((a) => a.length <= 64).slice(0, 12),
        port: hostInfo.port,
      };
    }
    this.nextRaceId = 1 + (randomUint32((out) => options.random(out)) % 65535);
    this.peerLines = this.matched?.peerLines ?? new TokenBucket(PEER_LOG_RATE, options.now());
  }

  stats(): { connections: number; pending: number; players: number; phase: LobbyInfo['phase'] } {
    let pending = 0;
    for (const c of this.connections) if (!c.player) pending++;
    return {
      connections: this.connections.size, pending, players: this.players.size, phase: this.race?.stage ?? 'lobby',
    };
  }

  /**
   * A new transport connection. `addressKey` and `loopback` come from classifyAddress on the real peer address.
   * `shared` is what this address may send over all its connections together, if that is limited.
   */
  connect(peer: RoomPeer, addressKey: string, loopback: boolean, shared: SharedAllowance | null = null): RoomLink {
    const now = this.options.now();
    const meter = (name: keyof typeof CONNECTION_RATES): TokenBucket => new TokenBucket(CONNECTION_RATES[name], now);
    const connection: Connection = {
      peer, address: addressKey, loopback, openedAt: now, player: null, open: !this.closed, shared,
      allowances: {
        all: meter('all'), bytes: meter('bytes'), state: meter('state'), fx: meter('fx'), claim: meter('claim'),
        contact: meter('contact'), json: meter('json'),
      },
      drops: new SlidingWindow(DROP_LIMIT + 1, DROP_WINDOW_MS),
    };
    if (this.closed) {
      peer.close(CLOSE.shutdown);
    } else {
      const waiting = [...this.connections].filter((c) => !c.player);
      if (waiting.length >= PENDING_LINKS_MAX) this.drop(waiting[0]!, CLOSE.hello);
      this.connections.add(connection);
    }
    return this.linkFor(connection);
  }

  /** Call every few milliseconds. */
  tick(): void {
    if (this.closed) return;
    const now = this.options.now();
    for (const c of [...this.connections]) {
      if (!c.player && now - c.openedAt >= HELLO_TIMEOUT_MS) this.drop(c, CLOSE.hello);
    }
    // A dropped player's seat is held for a minute (in a matched room outside a race, for less).
    for (const p of [...this.players.values()]) {
      if (!p.connection && now - p.lostAt >= this.holdMs(p)) {
        this.logPeer(`${p.name} did not come back`);
        this.remove(p, 'timeout');
      }
    }
    const race = this.race;
    try {
      race?.tick(now);
    } catch (error) {
      // The authority's own failures are caught where it is called; this keeps any other fault from wedging a race.
      this.log(`internal error in the race: ${error instanceof Error ? error.message : 'unknown'}`);
      this.abortRace('internal error');
    }
    // A private room's host can kick whoever holds a race up. A matched room does it itself.
    if (race && this.matched) this.dismissStalled(race);
    if (this.matched) this.tickMatched(now);
    if (this.lobbyDirty && now - this.lobbySentAt >= LOBBY_INTERVAL_MS) this.sendLobby();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.disposeRace();
    for (const c of [...this.connections]) {
      if (c.player) this.send(c, { t: 'notice', code: 'shutdown' });
      this.drop(c, CLOSE.shutdown);
    }
    this.players.clear();
  }

  // ───────────────────────── what the Matchmaker asks of a matched room ─────────────────────────

  /** Seats taken, held ones included. */
  get size(): number { return this.players.size; }

  /** Whether the countdown to a race is running. */
  get counting(): boolean { return this.clock.counting; }

  /** Since when someone ready has been kept waiting here, or null while nobody is. */
  get waitingSince(): number | null { return this.clock.waitingSince; }

  /** No race: the room is in its lobby. */
  waiting(): boolean { return !this.race; }

  /** A newcomer may be put here. */
  accepting(): boolean {
    return !this.race && this.admitsFellow();
  }

  /**
   * Whether another player from an address that already has a seat here may join. That address has no other room to go
   * to, so a race does not keep them out: they wait in the room for the next one.
   */
  admitsFellow(): boolean {
    return this.matched !== null && !this.closed && this.players.size < SLOTS && !this.clock.closing(this.options.now());
  }

  /** The address of the seat that this resume token takes back, or null when no seat here has it. */
  seatAddress(token: string): string | null {
    return this.playerWithToken(token)?.address ?? null;
  }

  seatsAt(addressKey: string): number {
    let n = 0;
    for (const p of this.players.values()) if (p.address === addressKey) n++;
    return n;
  }

  /**
   * For a merge: hands over every seat without closing anything. Only a matched room with no race gives them up. Each
   * must go straight to another room's addSeat.
   */
  takeSeats(): Seat[] {
    if (!this.matched || this.race || this.closed) return [];
    const seats = [...this.players.values()];
    this.players.clear();
    for (const p of seats) if (p.connection) this.connections.delete(p.connection);
    this.clock.reset();
    return seats;
  }

  /**
   * Takes in a seat that another room gave up. The player keeps their id, token, craft, ready mark, rate allowances and
   * held time. Returns the link their transport must use from now on, or null for a seat with no connection.
   */
  addSeat(seat: Seat): { peer: RoomPeer; link: RoomLink } | null {
    const player = seat as Player;
    player.name = uniqueName(player.name, [...this.players.values()].map((p) => p.name));
    this.players.set(player.pid, player);
    this.lobbyDirty = true;
    const old = player.connection;
    if (!old) return null;
    // A new object, so that the old room's link, which still holds the old one, can do nothing.
    const connection: Connection = { ...old, player, open: true };
    old.open = false;
    old.player = null;
    player.connection = connection;
    this.connections.add(connection);
    return { peer: connection.peer, link: this.linkFor(connection) };
  }

  // ───────────────────────── connections ─────────────────────────

  private linkFor(connection: Connection): RoomLink {
    return {
      text: (data) => this.guard(connection, () => this.onText(connection, data)),
      binary: (data) => this.guard(connection, () => this.onBinary(connection, data)),
      gone: () => this.guard(connection, () => this.detach(connection)),
    };
  }

  private guard(connection: Connection, work: () => void): void {
    try {
      work();
    } catch (error) {
      this.logPeer(`dropped a connection after an internal error: ${error instanceof Error ? error.message : 'unknown'}`);
      this.drop(connection, CLOSE.protocol);
    }
  }

  /** The connection is finished with. A player on it keeps their seat for a while. */
  private detach(connection: Connection): void {
    connection.open = false;
    this.connections.delete(connection);
    const player = connection.player;
    connection.player = null;
    if (player && player.connection === connection) {
      player.connection = null;
      player.lostAt = this.options.now();
      this.lobbyDirty = true;
    }
  }

  /** Detaches first, so nothing more from this peer is heard, then closes it. */
  private drop(connection: Connection, code: number): void {
    if (!connection.open) return;
    this.detach(connection);
    try {
      connection.peer.close(code);
    } catch {
      // The transport is already gone.
    }
  }

  private send(connection: Connection, message: ServerMessage): void {
    this.sendText(connection, JSON.stringify(message));
  }

  private sendText(connection: Connection, text: string): void {
    if (!connection.open) return;
    try {
      connection.peer.text(text);
    } catch {
      // One broken transport must not stop a broadcast. It reports itself with gone().
    }
  }

  /**
   * Takes one message of `bytes` from this connection's allowances, then from its address's. A message the connection's
   * own limits refuse takes nothing from the address, so one flooding socket cannot use up its neighbours' share.
   */
  private mayReceive(connection: Connection, now: number, bytes: number): boolean {
    const { allowances, shared } = connection;
    if (!allowances.all.take(now) || !allowances.bytes.take(now, bytes)) return false;
    return shared === null || (shared.all.take(now) && shared.bytes.take(now, bytes));
  }

  private overLimit(connection: Connection, now: number, dropped = 1): void {
    for (let i = 0; i < dropped; i++) {
      if (connection.drops.hit(now)) {
        this.drop(connection, CLOSE.rate);
        return;
      }
    }
  }

  private onText(connection: Connection, data: string): void {
    if (!connection.open) return;
    if (typeof data !== 'string' || data.length > MAX_CLIENT_FRAME) {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    const now = this.options.now();
    if (!this.mayReceive(connection, now, data.length)) {
      this.overLimit(connection, now);
      return;
    }
    const { allowances } = connection;
    if (!connection.player) {
      this.hello(connection, data, now);
      return;
    }
    const message = parseClientMessage(data);
    if (!message || message.t === 'hello') {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    const bucket = message.t === 'claim' ? allowances.claim
      : message.t === 'smash' || message.t === 'bump' ? allowances.contact : allowances.json;
    if (!bucket.take(now)) {
      this.overLimit(connection, now);
      return;
    }
    this.dispatch(connection, connection.player, message, now);
  }

  private onBinary(connection: Connection, data: ArrayBuffer): void {
    if (!connection.open) return;
    if (!(data instanceof ArrayBuffer) || data.byteLength > MAX_BINARY) {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    const now = this.options.now();
    if (!this.mayReceive(connection, now, data.byteLength)) {
      this.overLimit(connection, now);
      return;
    }
    const { allowances, player } = connection;
    const view = new DataView(data);
    const type = messageType(view);
    const count = messageCount(view);
    // A client's STATE packet holds exactly its own one record.
    if (!player || type === 0 || (type === MSG.STATE && count !== 1)) {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    let allowed = count;
    if (type === MSG.STATE) {
      if (!allowances.state.take(now)) {
        this.overLimit(connection, now);
        return;
      }
    } else {
      allowed = allowances.fx.takeUpTo(now, count);
      if (allowed < count) this.overLimit(connection, now, count - allowed);
      if (!connection.open || allowed === 0) return;
    }
    const slot = this.racingSlot(player, messageRaceId(view));
    if (slot < 0) return;
    const race = this.race!;
    const sound = type === MSG.STATE ? race.state(slot, view, now) : race.effects(slot, view, count, allowed, now);
    if (!sound) this.drop(connection, CLOSE.protocol);
  }

  // ───────────────────────── logging in ─────────────────────────

  /**
   * The order matters. Blocked addresses are turned away; then the peer proves who it is (host key from this machine,
   * a resume token, or the join code); only then does it learn anything about this server, such as its version.
   */
  private hello(connection: Connection, text: string, now: number): void {
    const peek = peekHello(text);
    if (!peek) {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    if (this.matched) {
      // No join code, host key or bans: a seat is taken back with its token, and anyone else is a newcomer.
      const seated = this.playerWithToken(peek.resume);
      // Someone who typed a code meant to join a friend, and must not be put with strangers without knowing it.
      if (!seated && peek.code !== '') {
        this.refuse(connection, 'code');
        return;
      }
      this.admit(connection, text, peek, seated, false, now);
      return;
    }
    const { address, loopback } = connection;
    const byHostKey = loopback && constantTimeEqual(peek.hostKey.toLowerCase(), this.hostKey);
    // The real host is never locked out of its own machine, whatever else shares its loopback address.
    if (!byHostKey && ((!loopback && this.banned.has(address)) || this.failures.isBlocked(address, now))) {
      this.refuse(connection, 'blocked');
      return;
    }

    let player: Player | undefined;
    if (byHostKey) {
      player = [...this.players.values()].find((p) => p.host);
    } else {
      player = this.playerWithToken(peek.resume);
      // The host's seat is only ever taken back from the host's own machine, even with its token.
      if (player?.host && !loopback) player = undefined;
      if (!player) {
        if (!this.failures.mayAttempt(address, now)) {
          this.refuse(connection, 'blocked');
          return;
        }
        const typed = normalizeCode(peek.code);
        if (typed === null || !constantTimeEqual(typed, this.hostInfo!.code)) {
          if (this.failures.fail(address, now)) {
            this.logPeer(`blocked ${address} for 10 minutes after repeated bad logins`);
          }
          this.refuse(connection, 'code');
          return;
        }
      }
    }
    this.admit(connection, text, peek, player, byHostKey, now);
  }

  /** The rest of a login, once the peer may be here. `seated` is the player whose seat it takes back, if any. */
  private admit(
    connection: Connection, text: string, peek: { proto: number; build: string }, seated: Player | undefined,
    byHostKey: boolean, now: number,
  ): void {
    const { address, loopback } = connection;
    let player = seated;
    if (peek.proto !== PROTOCOL || peek.build !== this.options.build) {
      this.refuse(connection, 'version');
      return;
    }
    if (!player && !byHostKey && this.isFull()) {
      this.refuse(connection, 'full');
      return;
    }
    const message = parseClientMessage(text);
    const name = message?.t === 'hello' ? sanitizeName(message.name) : null;
    if (message?.t !== 'hello' || name === null) {
      this.refuse(connection, 'bad');
      return;
    }
    if (!player) {
      player = {
        pid: this.matched ? this.matched.nextPid() : this.nextPid++,
        name: uniqueName(name, [...this.players.values()].map((p) => p.name)),
        token: randomHex((out) => this.options.random(out), 16),
        host: byHostKey,
        boat: 'valkyrie', livery: 0, gold: false, ready: false, away: false, rttMs: 0,
        allowances: connection.allowances, connection: null, lostAt: now, address, loopback,
      };
      this.players.set(player.pid, player);
      this.logPeer(`${player.name} joined${player.host ? ' as the host' : ''}`);
    }
    this.welcome(connection, player, message.keepRace);
  }

  /** No seat for a newcomer: a matched room holds a full grid of players, a private one the host and 7 guests. */
  private isFull(): boolean {
    if (this.matched) return this.players.size >= SLOTS;
    return [...this.players.values()].filter((p) => !p.host).length >= MAX_GUESTS;
  }

  private playerWithToken(token: string): Player | undefined {
    const offered = token.toLowerCase();
    let found: Player | undefined;
    // Every player is compared, so the time taken does not say which one matched.
    for (const p of this.players.values()) if (constantTimeEqual(offered, p.token)) found = p;
    return found;
  }

  /**
   * 'version' is only ever sent after a successful login, and is the one refusal that needs to name this server's
   * protocol and build. The others say nothing about it, so a scanner learns nothing.
   */
  private refuse(connection: Connection, why: RejectReason): void {
    const detail = why === 'version';
    this.send(connection, {
      t: 'reject', why, proto: detail ? PROTOCOL : 0, build: detail ? this.options.build : '',
    });
    this.drop(connection, REJECT_CLOSE[why]);
  }

  private welcome(connection: Connection, player: Player, keepRace: boolean): void {
    const old = player.connection;
    if (old) {
      old.player = null;
      player.connection = null;
      this.drop(old, CLOSE.replaced);
    }
    let raceId = 0;
    let slot = -1;
    const race = this.race;
    if (race) {
      const mine = race.slotOf(player.pid);
      if (race.isRacing(mine)) {
        if (keepRace) {
          raceId = race.raceId;
          slot = mine;
        } else {
          race.retire(mine, 'left'); // a reload lost the race; a finish already made stands
        }
      }
    }
    connection.player = player;
    connection.allowances = player.allowances;
    player.connection = connection;
    player.address = connection.address;
    player.loopback = connection.loopback;
    player.away = false;
    connection.peer.authenticated?.();
    this.send(connection, {
      t: 'welcome', pid: player.pid, token: player.token, host: player.host, lobby: this.lobbyInfo(),
      hostInfo: player.host ? this.hostInfo : null, raceId, slot,
    });
    if (raceId !== 0) this.race?.catchUp(slot);
    this.lobbyDirty = true;
  }

  // ───────────────────────── gates ─────────────────────────

  /** The sender's slot when it may send race data now: a participant, not retired, in this race, while racing. */
  private racingSlot(player: Player, raceId: number): number {
    const race = this.race;
    if (!race || race.stage !== 'racing' || race.raceId !== raceId) return -1;
    const slot = race.slotOf(player.pid);
    return race.isRacing(slot) ? slot : -1;
  }

  /** A message in the wrong phase is ignored (it may simply be late); a host command from a guest is not. */
  private dispatch(connection: Connection, player: Player, message: HelloLess, now: number): void {
    if (
      (message.t === 'setup' || message.t === 'start' || message.t === 'kick' || message.t === 'toLobby')
      && !player.host
    ) {
      this.drop(connection, CLOSE.protocol);
      return;
    }
    const race = this.race;
    switch (message.t) {
      case 'ping':
        if (Math.abs(message.rtt - player.rttMs) >= RTT_NOTABLE_MS && now - this.rttSharedAt >= RTT_INTERVAL_MS) {
          this.rttSharedAt = now;
          this.lobbyDirty = true;
        }
        player.rttMs = message.rtt;
        this.send(connection, { t: 'pong', id: message.id, c: message.c, s: now });
        return;
      case 'leave':
        this.logPeer(`${player.name} left`);
        this.remove(player, 'left');
        this.drop(connection, NORMAL_CLOSE);
        return;
      case 'away':
        if (player.away !== message.on) this.lobbyDirty = true;
        player.away = message.on;
        return;
      case 'pick':
        if (race) return;
        player.boat = message.boat;
        player.livery = message.livery;
        player.gold = message.gold;
        this.lobbyDirty = true;
        return;
      case 'ready':
        if (race && race.stage !== 'results') return;
        if (player.ready !== message.on) this.lobbyDirty = true;
        player.ready = message.on;
        return;
      case 'setup':
        if (race) return;
        if (TRACK_BY_ID[message.track].playable !== true) return; // a course the game has not opened yet
        this.track = message.track;
        this.laps = message.laps;
        this.lobbyDirty = true;
        return;
      case 'start':
        if (!race || race.stage === 'results') this.start();
        return;
      case 'kick':
        this.kick(message.pid);
        return;
      case 'toLobby':
        if (!race) return;
        if (race.stage !== 'results') {
          this.abortRace('the host returned everyone to the lobby');
          return;
        }
        this.disposeRace();
        this.resetReady();
        this.sendLobby();
        return;
      case 'loaded':
        if (race && race.raceId === message.raceId) race.loaded(race.slotOf(player.pid));
        return;
      case 'claim':
      case 'smash':
      case 'bump':
      case 'finish': {
        const slot = this.racingSlot(player, message.raceId);
        if (slot < 0) return;
        if (message.t === 'claim') race!.claim(slot, message.kind, message.index, message.tick, now);
        else if (message.t === 'smash') race!.smash(slot, message.to, message, now);
        else if (message.t === 'bump') race!.bump(slot, message.to, message, now);
        else race!.finish(slot, message.time, message.best, now);
      }
    }
  }

  // ───────────────────────── lobby and races ─────────────────────────

  private start(): void {
    const connected = [...this.players.values()].filter((p) => p.connection);
    if (connected.some((p) => !p.host && !p.ready)) {
      this.lobbyDirty = true; // show the host who is not ready
      return;
    }
    // A matched room draws its course only now, so that nobody can un-ready to be dealt another.
    const { matched } = this;
    const track = matched
      ? matched.courses[randomUint32((out) => this.options.random(out)) % matched.courses.length]!
      : this.track;
    let facts: TrackFacts;
    try {
      facts = this.options.tracks(track);
    } catch (error) {
      this.log(`could not read the course: ${error instanceof Error ? error.message : 'unknown error'}`);
      if (matched) {
        this.resetReady(); // or it would try again after every countdown
        this.lobbyDirty = true;
      }
      return;
    }
    this.track = track;
    if (matched) this.laps = DEFAULT_LAPS;
    this.disposeRace();
    const raceId = this.nextRaceId;
    this.nextRaceId = (raceId % 65535) + 1;
    const setup = buildRaceSetup(
      raceId, this.track, this.laps, randomUint32((out) => this.options.random(out)), connected,
    );
    this.race = new RaceRun({
      setup, facts, createAuthority: this.options.createAuthority, channel: this.channel,
      clock: () => this.options.now(),
      rules: matched ? matchedRaceRules(this.laps, facts.mainLength) : undefined,
    });
    this.log(`race ${raceId}: loading ${this.track}, ${this.laps} laps, ${connected.length} player(s)`);
    this.sendLobby();
    this.channel.announce({ t: 'load', setup }, 'racing');
  }

  private kick(pid: number): void {
    const target = this.players.get(pid);
    if (!target || target.host) return;
    // This machine, and an address shared by everyone behind a forwarder, cannot be banned. Their tokens still die.
    if (!target.loopback && target.address !== FORWARDED_KEY) {
      if (this.banned.size >= BANNED_MAX) this.banned.delete(this.banned.values().next().value!);
      this.banned.add(target.address);
    }
    const connection = target.connection;
    if (connection) this.send(connection, { t: 'notice', code: 'kicked' });
    this.log(`${target.name} was kicked`);
    this.remove(target, 'left');
    if (connection) this.drop(connection, CLOSE.kicked);
  }

  /** The player is gone for good: their token no longer works and their seat is free. */
  private remove(player: Player, why: 'left' | 'timeout'): void {
    if (!this.players.delete(player.pid)) return;
    if (player.connection) player.connection.player = null;
    player.connection = null;
    const race = this.race;
    if (race) race.retire(race.slotOf(player.pid), why);
    this.lobbyDirty = true;
  }

  private disposeRace(): void {
    const race = this.race;
    this.race = null;
    this.emptySince = null;
    race?.dispose();
  }

  // ───────────────────────── a matched room runs itself ─────────────────────────

  private holdMs(player: Player): number {
    if (!this.matched) return HOLD_MS;
    const race = this.race;
    const racing = race !== null && race.stage !== 'results' && race.isRacing(race.slotOf(player.pid));
    return racing ? HOLD_MS : MATCH.seatHoldMs;
  }

  private tickMatched(now: number): void {
    if (this.race) this.tickMatchedRace(now);
    if (this.race) {
      this.clock.reset();
    } else {
      const connected = [...this.players.values()].filter((p) => p.connection);
      const action = this.clock.update(now, connected.length, connected.filter((p) => p.ready).length);
      if (action === 'launch') this.start();
      else if (action === 'dropUnready') this.dropUnready();
    }
    // The seconds shown count down, so a running clock sends about one lobby message a second.
    const match = this.matchInfo(now)!;
    if (match.startsIn !== this.sentMatch.startsIn || match.waitLeft !== this.sentMatch.waitLeft) this.lobbyDirty = true;
  }

  private tickMatchedRace(now: number): void {
    const race = this.race!;
    const connected = [...this.players.values()].filter((p) => p.connection);
    if (connected.length > 0) {
      this.emptySince = null;
    } else {
      this.emptySince ??= now;
      // Nobody is there to race or watch: stop simulating.
      if (now - this.emptySince >= MATCH.emptyRaceMs) {
        if (race.stage === 'results') this.reopen();
        else this.abortRace('everyone disconnected');
        return;
      }
    }
    if (race.stage !== 'results') return;
    // Only those still in the race see the button that asks for the next one: the others are not waited for.
    const everyoneReady = connected.length > 0
      && connected.every((p) => p.ready || !race.isRacing(race.slotOf(p.pid)));
    if (everyoneReady || now - this.resultsSince >= MATCH.resultsMs) this.reopen();
  }

  /** From the results back to the room. The ready marks made on the results screen stand. */
  private reopen(): void {
    this.disposeRace();
    this.sendLobby();
  }

  /** The others have waited long enough: whoever is still not ready makes way. */
  private dropUnready(): void {
    for (const p of [...this.players.values()]) {
      if (p.connection && !p.ready) this.leaveOut(p, 'was not ready in time and was left out');
    }
  }

  /** Whoever held the race up without ever taking part makes way too, or they would do it again in the next one. */
  private dismissStalled(race: RaceRun): void {
    for (const slot of race.takeStalled()) {
      const player = this.players.get(race.setup.grid[slot]!.pid);
      if (player) this.leaveOut(player, 'did not take part in the race and was left out');
    }
  }

  /** Removes a player from a matched room and says so. Their token dies with their seat. */
  private leaveOut(player: Player, why: string): void {
    const connection = player.connection;
    if (connection) this.send(connection, { t: 'notice', code: 'idle' });
    this.logPeer(`${player.name} ${why}`);
    this.remove(player, 'left');
    if (connection) this.drop(connection, CLOSE.idle);
  }

  private matchInfo(now: number): MatchInfo | null {
    return this.matched ? { startsIn: this.clock.startsInS(now), waitLeft: this.clock.waitLeftS(now) } : null;
  }

  private abortRace(why: string): void {
    const race = this.race;
    if (!race) return;
    this.log(`race ${race.raceId}: aborted, ${why}`);
    this.channel.announce({ t: 'notice', code: 'aborted' }, 'all');
    this.disposeRace();
    this.resetReady();
    this.sendLobby();
  }

  private resetReady(): void {
    for (const p of this.players.values()) p.ready = false;
  }

  private lobbyInfo(): LobbyInfo {
    return {
      rev: this.revision,
      phase: this.race?.stage ?? 'lobby',
      track: this.track,
      laps: this.laps,
      players: [...this.players.values()].map((p) => ({
        pid: p.pid, name: p.name, boat: p.boat, livery: p.livery, gold: p.gold, ready: p.ready, host: p.host,
        connected: p.connection !== null, away: p.away, rttMs: p.rttMs, slot: this.race?.slotOf(p.pid) ?? -1,
      })),
      match: this.matchInfo(this.options.now()),
    };
  }

  private sendLobby(): void {
    this.revision++;
    this.lobbyDirty = false;
    this.lobbySentAt = this.options.now();
    const lobby = this.lobbyInfo();
    if (lobby.match) this.sentMatch = lobby.match;
    const text = JSON.stringify({ t: 'lobby', lobby } satisfies ServerMessage);
    for (const c of this.connections) if (c.player) this.sendText(c, text);
  }

  private connectionOf(slot: number): Connection | null {
    const entry = this.race?.setup.grid[slot];
    return entry ? this.players.get(entry.pid)?.connection ?? null : null;
  }

  private readonly channel: RaceChannel = {
    announce: (message, audience, exceptSlot = -1) => {
      const race = this.race;
      if (!race) return;
      const text = JSON.stringify(message);
      for (const { slot, pid } of race.setup.grid) {
        if (pid === 0 || slot === exceptSlot || (audience === 'racing' && !race.isRacing(slot))) continue;
        const connection = this.connectionOf(slot);
        if (connection) this.sendText(connection, text);
      }
    },
    tell: (slot, message) => {
      const connection = this.connectionOf(slot);
      if (connection) this.send(connection, message);
    },
    relay: (bytes, droppable, exceptSlot) => {
      const race = this.race;
      if (!race) return;
      for (const { slot } of race.setup.grid) {
        if (slot === exceptSlot || !race.isRacing(slot)) continue;
        const connection = this.connectionOf(slot);
        if (!connection) continue;
        try {
          connection.peer.binary(bytes, droppable);
        } catch {
          // As for text.
        }
      }
    },
    stageChanged: () => {
      if (this.race?.stage === 'results') {
        this.resetReady();
        this.resultsSince = this.options.now();
      }
      this.sendLobby();
    },
    abort: (why) => this.abortRace(why),
    log: (line) => this.log(line),
  };

  /** For lines that other people can cause as often as they like. */
  private logPeer(line: string): void {
    if (!this.peerLines.take(this.options.now())) {
      this.unshownLines++;
      return;
    }
    if (this.unshownLines > 0) this.log(`(${this.unshownLines} lines about players were not shown)`);
    this.unshownLines = 0;
    this.log(line);
  }

  private log(line: string): void {
    try {
      this.options.log?.(line);
    } catch {
      // Logging must never take the room down.
    }
  }
}
