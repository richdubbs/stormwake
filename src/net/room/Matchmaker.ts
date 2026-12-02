/**
 * The public lobby: one server, many matched rooms. A player who connects is put into a room without a join code or an
 * address to pass around; each room starts its own races (matchRules.ts), and waiting rooms that fit together are
 * merged, so that players waiting alone do not wait apart. To the transport it looks like a single room.
 *
 * Pure TypeScript with an injected clock, random source, transport and race authority, like Room. Anyone on the
 * internet may be on the other end: the number of rooms, of connections not yet logged in, of seats per address and of
 * messages per address are all bounded, a room exists only while someone has a seat in it, and nothing is made for a
 * login that is refused. All the seats of one outside address are in one room, so that few addresses cannot keep many
 * rooms busy: k of them can be in at most k rooms.
 */
import type { PlayableTrackId } from '../../core/types';
import { CLOSE, MAX_CLIENT_FRAME, PROTOCOL, SLOTS } from '../protocol/constants';
import { parseClientMessage, peekHello, type RejectReason, type ServerMessage } from '../protocol/messages';
import { sanitizeName } from '../protocol/text';
import {
  HELLO_TIMEOUT_MS, PEER_LOG_RATE, PENDING_LINKS_MAX, REJECT_CLOSE, Room, type RoomLink, type RoomPeer,
} from './Room';
import type { CreateRaceAuthority } from './authority';
import { AddressAllowances, ArrivalLimiter, TokenBucket, type Rate } from './limits';
import { onlineCourses } from './matchRules';
import type { TrackFacts } from './trackFacts';

export const MATCH_LIMITS = {
  /** Rooms at once, unless the server is told otherwise; and the most it can be told. */
  maxRooms: 4,
  maxRoomsCap: 16,
  /** Seats one address may hold, all in one room: a household or a small LAN, not a whole room. */
  seatsPerAddress: 6,
  /** New seats per address, [per second, burst]: leaving and joining in a loop is held to one in five seconds. */
  newSeats: [0.2, 8] as Rate,
} as const;

export interface MatchmakerOptions {
  build: string;
  now(): number; // monotonic ms
  random(out: Uint8Array): void; // must be cryptographically secure
  log?(line: string): void;
  tracks(track: PlayableTrackId): TrackFacts;
  createAuthority: CreateRaceAuthority;
  /** The courses races are drawn from; by default every playable online course. */
  courses?: readonly PlayableTrackId[];
  maxRooms?: number;
}

interface Entry {
  /** The transport's own peer, and the one rooms are given, which also tells this lobby when they close it. */
  readonly peer: RoomPeer;
  readonly handle: RoomPeer;
  readonly address: string;
  readonly loopback: boolean;
  readonly openedAt: number;
  /** Its room's link, once it has been sent to one. A merge replaces it. */
  link: RoomLink | null;
  open: boolean;
}

interface Table {
  readonly id: number; // in the order the rooms were opened
  readonly room: Room;
}

export class Matchmaker {
  private readonly options: MatchmakerOptions;
  private readonly courses: readonly PlayableTrackId[];
  private readonly maxRooms: number;
  private rooms: Table[] = []; // oldest first
  /** By the peer the rooms see. Open connections only. */
  private readonly entries = new Map<RoomPeer, Entry>();
  private readonly newSeats = new ArrivalLimiter(MATCH_LIMITS.newSeats);
  private readonly messages = new AddressAllowances();
  private readonly peerLines: TokenBucket;
  private nextPid = 1; // one count for all rooms, so that a merge cannot bring two players with one id together
  private nextRoomId = 1;
  private closed = false;

  constructor(options: MatchmakerOptions) {
    // Checked here, and not first when the first player arrives.
    if (!/^[\x20-\x7e]{1,32}$/.test(options.build)) throw new Error('the build id must be 1 to 32 printable characters');
    const maxRooms = options.maxRooms ?? MATCH_LIMITS.maxRooms;
    if (!Number.isInteger(maxRooms) || maxRooms < 1 || maxRooms > MATCH_LIMITS.maxRoomsCap) {
      throw new Error(`a lobby has 1 to ${MATCH_LIMITS.maxRoomsCap} rooms`);
    }
    const courses = options.courses ?? onlineCourses();
    if (courses.length === 0) throw new Error('a lobby needs at least one course');
    this.options = options;
    this.courses = [...courses];
    this.maxRooms = maxRooms;
    this.peerLines = new TokenBucket(PEER_LOG_RATE, options.now());
  }

  stats(): { connections: number; pending: number; players: number; rooms: number; racing: number } {
    let pending = 0;
    for (const e of this.entries.values()) if (!e.link) pending++;
    return {
      connections: this.entries.size,
      pending,
      players: this.rooms.reduce((n, t) => n + t.room.size, 0),
      rooms: this.rooms.length,
      racing: this.rooms.filter((t) => !t.room.waiting()).length,
    };
  }

  /** A new transport connection. `addressKey` and `loopback` come from classifyAddress on the player's own address. */
  connect(peer: RoomPeer, addressKey: string, loopback: boolean): RoomLink {
    const entry: Entry = {
      peer,
      handle: {
        text: (json) => peer.text(json),
        binary: (bytes, droppable) => peer.binary(bytes, droppable),
        close: (code) => {
          this.forget(entry);
          peer.close(code);
        },
        authenticated: () => peer.authenticated?.(),
      },
      address: addressKey, loopback, openedAt: this.options.now(), link: null, open: !this.closed,
    };
    if (this.closed) {
      peer.close(CLOSE.shutdown);
    } else {
      const pending = [...this.entries.values()].filter((e) => !e.link);
      if (pending.length >= PENDING_LINKS_MAX) this.drop(pending[0]!, CLOSE.hello);
      this.entries.set(entry.handle, entry);
    }
    return {
      text: (data) => this.guard(entry, () => {
        if (!entry.open) return;
        if (entry.link) entry.link.text(data);
        else this.route(entry, data);
      }),
      binary: (data) => this.guard(entry, () => {
        if (!entry.open) return;
        if (entry.link) entry.link.binary(data);
        else this.drop(entry, CLOSE.protocol); // nothing but a hello may come first
      }),
      gone: () => this.guard(entry, () => {
        this.forget(entry);
        entry.link?.gone();
      }),
    };
  }

  /** Call every few milliseconds. */
  tick(): void {
    if (this.closed) return;
    const now = this.options.now();
    for (const e of [...this.entries.values()]) {
      if (!e.link && now - e.openedAt >= HELLO_TIMEOUT_MS) this.drop(e, CLOSE.hello);
    }
    for (const table of [...this.rooms]) {
      try {
        table.room.tick();
      } catch (error) {
        // One broken room must not stop the others: it alone goes.
        this.logPeer(`room ${table.id}: closed after an internal error: ${reason(error)}`);
        this.discard(table);
        continue;
      }
      // An empty room costs nothing from here on: it is gone, and with it any race it was still simulating.
      if (table.room.size === 0) this.discard(table);
    }
    this.merge();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const table of [...this.rooms]) this.discard(table);
    for (const e of [...this.entries.values()]) this.drop(e, CLOSE.shutdown);
  }

  // ───────────────────────── the first message ─────────────────────────

  /**
   * Sends a connection to a room by its first message, which must be a hello. The room then reads that same message
   * itself. Whatever would refuse a newcomer is checked before any room is made for them.
   */
  private route(entry: Entry, data: string): void {
    const peek = typeof data === 'string' && data.length <= MAX_CLIENT_FRAME ? peekHello(data) : null;
    if (!peek) {
      this.drop(entry, CLOSE.protocol);
      return;
    }
    // Someone taking a seat back goes to the room that has it, which judges the rest.
    for (const table of this.rooms) {
      const seatedAt = table.room.seatAddress(peek.resume);
      if (seatedAt === null) continue;
      // A seat counts against the address it was last used from. Moving one must fit under the new address's limits
      // too, or two addresses could pile up any number: take seats from one, move them to the other, take more. Nor
      // may it leave the new address with seats in two rooms.
      if (!entry.loopback && seatedAt !== entry.address) {
        const home = this.homeOf(entry.address);
        if ((home && home !== table) || this.seatsAt(entry.address) >= MATCH_LIMITS.seatsPerAddress) {
          this.refuse(entry, 'blocked');
          return;
        }
      }
      this.seat(entry, table, data);
      return;
    }
    if (peek.proto !== PROTOCOL || peek.build !== this.options.build) {
      this.refuse(entry, 'version');
      return;
    }
    // A typed code means "join a friend": that player must not be put with strangers without knowing it.
    if (peek.code !== '') {
      this.refuse(entry, 'code');
      return;
    }
    // This PC is never limited. Everyone behind a forwarder that names nobody shares one address, and its limits.
    // An address that has a seat has its room: it goes there or nowhere.
    const home = entry.loopback ? null : this.homeOf(entry.address);
    if (!entry.loopback && (
      this.seatsAt(entry.address) >= MATCH_LIMITS.seatsPerAddress
      || (home !== null && !home.room.admitsFellow())
      || !this.newSeats.allow(entry.address, this.options.now())
    )) {
      this.refuse(entry, 'blocked');
      return;
    }
    const message = parseClientMessage(data);
    if (message?.t !== 'hello' || sanitizeName(message.name) === null) {
      this.refuse(entry, 'bad');
      return;
    }
    const table = home ?? this.fullestOpenRoom() ?? this.openRoom();
    if (!table) {
      this.refuse(entry, 'full');
      return;
    }
    this.seat(entry, table, data);
  }

  private seat(entry: Entry, table: Table, hello: string): void {
    const shared = entry.loopback ? null : this.messages.for(entry.address, this.options.now());
    const link = table.room.connect(entry.handle, entry.address, entry.loopback, shared);
    entry.link = link;
    link.text(hello);
  }

  private seatsAt(address: string): number {
    return this.rooms.reduce((n, t) => n + t.room.seatsAt(address), 0);
  }

  /** The room with this address's seats, if it has any. */
  private homeOf(address: string): Table | null {
    return this.rooms.find((t) => t.room.seatsAt(address) > 0) ?? null;
  }

  /** Where a newcomer goes: the room with the most players that takes any, the oldest among equals. */
  private fullestOpenRoom(): Table | null {
    let best: Table | null = null;
    for (const table of this.rooms) {
      if (table.room.accepting() && (!best || table.room.size > best.room.size)) best = table;
    }
    return best;
  }

  private openRoom(): Table | null {
    if (this.rooms.length >= this.maxRooms) return null;
    const id = this.nextRoomId++;
    const { build, now, random, tracks, createAuthority } = this.options;
    const room = new Room({
      build, now, random, tracks, createAuthority,
      log: (line) => this.log(`room ${id}: ${line}`),
      matched: { courses: this.courses, nextPid: () => this.nextPid++, peerLines: this.peerLines },
    });
    const table: Table = { id, room };
    this.rooms.push(table);
    return table;
  }

  // ───────────────────────── rooms ─────────────────────────

  private discard(table: Table): void {
    this.rooms = this.rooms.filter((t) => t !== table);
    try {
      table.room.close();
    } catch (error) {
      this.logPeer(`room ${table.id}: did not close cleanly: ${reason(error)}`);
    }
  }

  /** Brings waiting rooms together until no two of them fit into one. */
  private merge(): void {
    for (let pair = this.mergeable(); pair; pair = this.mergeable()) {
      const [from, into] = pair;
      for (const seat of from.room.takeSeats()) {
        const moved = into.room.addSeat(seat);
        if (!moved) continue;
        const entry = this.entries.get(moved.peer);
        if (entry) entry.link = moved.link;
        else moved.link.gone(); // its transport has gone already
      }
      this.discard(from);
      this.logPeer(`room ${from.id} joined room ${into.id}`);
    }
  }

  /**
   * Two waiting rooms that fit into one, as [the one that moves, the one it moves into]. The fullest stays and the
   * smallest moves, unless only the other way keeps every wait (keepsWait). A room that is counting down to its race
   * does not move.
   */
  private mergeable(): [Table, Table] | null {
    if (this.rooms.length < 2) return null;
    const open = this.rooms.filter((t) => t.room.accepting() && t.room.size > 0)
      .sort((a, b) => b.room.size - a.room.size || a.id - b.id);
    // Every room is tried as the one that stays: with 8, 5 and 5 players, the two fives still fit together.
    for (const into of open) {
      for (let i = open.length - 1; i >= 0; i--) {
        const from = open[i]!;
        if (
          from !== into && !from.room.counting && keepsWait(from.room, into.room)
          && from.room.size + into.room.size <= SLOTS
        ) return [from, into];
      }
    }
    return null;
  }

  // ───────────────────────── connections ─────────────────────────

  private forget(entry: Entry): void {
    entry.open = false;
    this.entries.delete(entry.handle);
  }

  /** For a connection this lobby ends itself: one with no room yet, or one an internal error left unusable. */
  private drop(entry: Entry, code: number): void {
    if (!entry.open) return;
    this.forget(entry);
    try {
      entry.peer.close(code);
    } catch {
      // The transport is already gone.
    }
  }

  private refuse(entry: Entry, why: RejectReason): void {
    // As in Room: only a version refusal says anything about this server.
    const detail = why === 'version';
    const message: ServerMessage = {
      t: 'reject', why, proto: detail ? PROTOCOL : 0, build: detail ? this.options.build : '',
    };
    try {
      entry.peer.text(JSON.stringify(message));
    } catch {
      // It reports itself with gone().
    }
    this.drop(entry, REJECT_CLOSE[why]);
  }

  private guard(entry: Entry, work: () => void): void {
    try {
      work();
    } catch (error) {
      this.logPeer(`dropped a connection after an internal error: ${reason(error)}`);
      this.drop(entry, CLOSE.protocol);
    }
  }

  /** For lines that other people can cause as often as they like. */
  private logPeer(line: string): void {
    if (this.peerLines.take(this.options.now())) this.log(line);
  }

  private log(line: string): void {
    try {
      this.options.log?.(line);
    } catch {
      // Logging must never take the lobby down.
    }
  }
}

/**
 * Whether nobody's wait starts again if `from`'s players move into `into`. A merge takes the destination's ready limit,
 * so a room that is keeping someone waiting may only move into one that has waited at least as long: otherwise players
 * who moved rooms for it could hold a ready player for ever, a minute at a time. Whoever arrives still has 20 s or
 * more, because a destination takes players only in the first 40 s of its minute.
 */
function keepsWait(from: Room, into: Room): boolean {
  const waiting = from.waitingSince;
  return waiting === null || (into.waitingSince !== null && into.waitingSince <= waiting);
}

const reason = (error: unknown): string => (error instanceof Error ? error.message.slice(0, 200) : 'unknown');
