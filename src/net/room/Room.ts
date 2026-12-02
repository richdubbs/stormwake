/**
 * The one room a host runs: logins, the lobby, the phase and role gates, and the life of its races (RaceRun).
 *
 * Pure TypeScript with an injected clock, random source, transport (RoomPeer) and race authority: no node: imports.
 * Everything a peer sends is hostile. Every entry point is guarded so that a failure costs only the sender, received
 * text and bytes are never forwarded (messages are rebuilt from parsed values), nothing peer-chosen is logged except
 * sanitised names, and every collection is bounded.
 */
import type { PlayableTrackId } from '../../core/types';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import {
  CLOSE, DEFAULT_LAPS, FX_BYTES, FX_MAX, HEADER_BYTES, HOLD_MS, MAX_CLIENT_FRAME, MAX_GUESTS, PROTOCOL, STATE_BYTES,
} from '../protocol/constants';
import {
  parseClientMessage, peekHello, type ClientMessage, type HostInfo, type LiveryIndex, type LobbyInfo,
  type RejectReason, type ServerMessage,
} from '../protocol/messages';
import { normalizeCode, sanitizeName, uniqueName } from '../protocol/text';
import { MSG, messageCount, messageRaceId, messageType } from '../protocol/wire';
import { RaceRun, type RaceChannel } from './RaceRun';
import type { CreateRaceAuthority } from './authority';
import {
  CONNECTION_RATES, DROP_LIMIT, DROP_WINDOW_MS, FORWARDED_KEY, FailureTable, SlidingWindow, TokenBucket,
  constantTimeEqual, randomHex, randomUint32, weakCodeReason, weakHostKeyReason, type Rate,
} from './limits';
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

export interface RoomOptions {
  build: string;
  /** Canonical join code (8 characters, no hyphen). Weak codes are refused. */
  code: string;
  hostKey: string;
  hostInfo: HostInfo;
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

const REJECT_CLOSE: Record<RejectReason, number> = {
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
  readonly drops: SlidingWindow;
  player: Player | null;
  open: boolean;
}

interface Player {
  readonly pid: number;
  readonly name: string;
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
  private readonly hostInfo: HostInfo;
  private readonly hostKey: string;
  private readonly connections = new Set<Connection>();
  private readonly players = new Map<number, Player>(); // in pid order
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
    if (normalizeCode(options.code) !== options.code) throw new Error('the join code must be in canonical form');
    const weakCode = weakCodeReason(options.code);
    if (weakCode !== null) throw new Error(`the join code ${weakCode}`);
    const weakKey = weakHostKeyReason(options.hostKey);
    if (weakKey !== null) throw new Error(`the host key ${weakKey}`);
    this.options = options;
    this.hostKey = options.hostKey.toLowerCase();
    // Cut to what a client accepts: a PC with many adapters must not produce a welcome its own browser rejects.
    this.hostInfo = {
      code: options.code,
      addresses: options.hostInfo.addresses.filter((a) => a.length <= 64).slice(0, 12),
      port: options.hostInfo.port,
    };
    this.nextRaceId = 1 + (randomUint32((out) => options.random(out)) % 65535);
    this.peerLines = new TokenBucket(PEER_LOG_RATE, options.now());
  }

  stats(): { connections: number; pending: number; players: number; phase: LobbyInfo['phase'] } {
    let pending = 0;
    for (const c of this.connections) if (!c.player) pending++;
    return {
      connections: this.connections.size, pending, players: this.players.size, phase: this.race?.stage ?? 'lobby',
    };
  }

  /** A new transport connection. `addressKey` and `loopback` come from classifyAddress on the real peer address. */
  connect(peer: RoomPeer, addressKey: string, loopback: boolean): RoomLink {
    const now = this.options.now();
    const meter = (name: keyof typeof CONNECTION_RATES): TokenBucket => new TokenBucket(CONNECTION_RATES[name], now);
    const connection: Connection = {
      peer, address: addressKey, loopback, openedAt: now, player: null, open: !this.closed,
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
    return {
      text: (data) => this.guard(connection, () => this.onText(connection, data)),
      binary: (data) => this.guard(connection, () => this.onBinary(connection, data)),
      gone: () => this.guard(connection, () => this.detach(connection)),
    };
  }

  /** Call every few milliseconds. */
  tick(): void {
    if (this.closed) return;
    const now = this.options.now();
    for (const c of [...this.connections]) {
      if (!c.player && now - c.openedAt >= HELLO_TIMEOUT_MS) this.drop(c, CLOSE.hello);
    }
    // A dropped player's seat is held for a minute.
    for (const p of [...this.players.values()]) {
      if (!p.connection && now - p.lostAt >= HOLD_MS) {
        this.logPeer(`${p.name} did not come back`);
        this.remove(p, 'timeout');
      }
    }
    try {
      this.race?.tick(now);
    } catch (error) {
      // The authority's own failures are caught where it is called; this keeps any other fault from wedging a race.
      this.log(`internal error in the race: ${error instanceof Error ? error.message : 'unknown'}`);
      this.abortRace('internal error');
    }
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

  // ───────────────────────── connections ─────────────────────────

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
    const { allowances } = connection;
    if (!allowances.all.take(now) || !allowances.bytes.take(now, data.length)) {
      this.overLimit(connection, now);
      return;
    }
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
    const { allowances, player } = connection;
    if (!allowances.all.take(now) || !allowances.bytes.take(now, data.byteLength)) {
      this.overLimit(connection, now);
      return;
    }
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
        if (typed === null || !constantTimeEqual(typed, this.hostInfo.code)) {
          if (this.failures.fail(address, now)) {
            this.logPeer(`blocked ${address} for 10 minutes after repeated bad logins`);
          }
          this.refuse(connection, 'code');
          return;
        }
      }
    }

    if (peek.proto !== PROTOCOL || peek.build !== this.options.build) {
      this.refuse(connection, 'version');
      return;
    }
    if (!player && !byHostKey && [...this.players.values()].filter((p) => !p.host).length >= MAX_GUESTS) {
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
        pid: this.nextPid++,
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
    let facts: TrackFacts;
    try {
      facts = this.options.tracks(this.track);
    } catch (error) {
      this.log(`could not read the course: ${error instanceof Error ? error.message : 'unknown error'}`);
      return;
    }
    this.disposeRace();
    const raceId = this.nextRaceId;
    this.nextRaceId = (raceId % 65535) + 1;
    const setup = buildRaceSetup(
      raceId, this.track, this.laps, randomUint32((out) => this.options.random(out)), connected,
    );
    this.race = new RaceRun({
      setup, facts, createAuthority: this.options.createAuthority, channel: this.channel,
      clock: () => this.options.now(),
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
    race?.dispose();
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
    };
  }

  private sendLobby(): void {
    this.revision++;
    this.lobbyDirty = false;
    this.lobbySentAt = this.options.now();
    const text = JSON.stringify({ t: 'lobby', lobby: this.lobbyInfo() } satisfies ServerMessage);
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
      if (this.race?.stage === 'results') this.resetReady();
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
