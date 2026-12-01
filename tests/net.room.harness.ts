/**
 * Fakes for the room tests: a clock, peers, a straight test course and a race authority. No sockets and no node:
 * imports. Every message the room sends is read back with the client's own validator, so a message a real browser
 * would drop the connection over fails the test that caused it.
 */
import { createRng } from '../src/core/math';
import type { PeerOutbox } from '../src/net/contracts';
import { FX_BYTES, HEADER_BYTES, PROTOCOL, SLOTS, STATE_BYTES } from '../src/net/protocol/constants';
import {
  parseServerMessage, type BumpData, type ClaimKind, type ClientMessage, type Ledger, type RaceSetup,
  type ResultRow, type ServerMessage, type SmashData,
} from '../src/net/protocol/messages';
import {
  FX_KINDS, MSG, REC, readFx, readRecord, writeFx, writeHeader, writeRecord, type FxEvent,
} from '../src/net/protocol/wire';
import { Room, type RoomLink, type RoomOptions, type RoomPeer } from '../src/net/room/Room';
import type { RaceAuthority, RaceAuthorityOptions } from '../src/net/room/authority';
import type { TrackFacts } from '../src/net/room/trackFacts';

export const BUILD = 'test-build-1';
export const CODE = 'K7QM2XWD';
export const HOST_KEY = '0123456789abcdeffedcba9876543210';
export const LAP = 1000;

/** A straight course along +x, so a boat's x is also its race distance. */
export const fakeFacts: TrackFacts = {
  mainLength: LAP,
  branchCount: 3,
  item(kind, index) {
    if (kind === 'pickup') return index < 40 ? { x: 100 + 100 * index, y: 0, z: 0 } : null;
    if (kind === 'break') return index < 10 ? { x: 150 + 100 * index, y: 0, z: 0 } : null;
    // The odd ones stand for hazards that arcade races do not have.
    return index < 6 && index % 2 === 0 ? { x: 175 + 100 * index, y: 0, z: 0 } : null;
  },
  gridStart: (g) => ({ x: -5 * g, y: 0, z: (g % 2) * 6 - 3, distance: -5 * g }),
};

export class FakePeer implements RoomPeer {
  messages: ServerMessage[] = [];
  raw: string[] = [];
  binaries: { bytes: Uint8Array; droppable: boolean }[] = [];
  closed: number | null = null;
  loggedIn = false;
  readonly invalid: string[] = [];

  text(json: string): void {
    this.raw.push(json);
    const message = parseServerMessage(json);
    if (message) this.messages.push(message);
    else this.invalid.push(json);
  }
  binary(bytes: Uint8Array, droppable: boolean): void {
    this.binaries.push({ bytes: new Uint8Array(bytes), droppable }); // a copy, as the contract requires
  }
  close(code: number): void {
    this.closed ??= code;
  }
  authenticated(): void {
    this.loggedIn = true;
  }
  all<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type);
  }
  last<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.all(type).pop();
  }
  clear(): void {
    this.messages = [];
    this.raw = [];
    this.binaries = [];
  }
  /** Every STATE record received. */
  states(): Float64Array[] {
    const out: Float64Array[] = [];
    for (const { bytes } of this.binaries) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint8(0) !== MSG.STATE) continue;
      for (let i = 0; i < view.getUint8(1); i++) {
        const record = new Float64Array(REC.LEN);
        if (!readRecord(view, i, record)) throw new Error('the room sent an unreadable record');
        out.push(record);
      }
    }
    return out;
  }
  /** Every FX record received. */
  effects(): FxEvent[] {
    const out: FxEvent[] = [];
    for (const { bytes } of this.binaries) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint8(0) !== MSG.FX) continue;
      for (let i = 0; i < view.getUint8(1); i++) {
        const fx = emptyFx();
        if (!readFx(view, i, fx)) throw new Error('the room sent an unreadable effect');
        out.push(fx);
      }
    }
    return out;
  }
}

export interface StateFields {
  slot?: number; tick: number; x: number; y?: number; z?: number; distance?: number; flags?: number;
  teleport?: number; branch?: number; raceId: number;
}

export function stateRecord(f: StateFields): Float64Array {
  const record = new Float64Array(REC.LEN);
  record[REC.SLOT] = f.slot ?? 0;
  record[REC.TICK] = f.tick;
  record[REC.X] = f.x;
  record[REC.Y] = f.y ?? 0;
  record[REC.Z] = f.z ?? 0;
  record[REC.S] = 0;
  record[REC.QW] = 1;
  record[REC.DIST] = f.distance ?? f.x;
  record[REC.FLAGS] = f.flags ?? 0;
  record[REC.TELEPORT] = f.teleport ?? 0;
  record[REC.BRANCH] = f.branch ?? 0;
  record[REC.LAP] = 1;
  return record;
}

export function statePacket(f: StateFields, count = 1): ArrayBuffer {
  const buffer = new ArrayBuffer(HEADER_BYTES + count * STATE_BYTES);
  const view = new DataView(buffer);
  writeHeader(view, MSG.STATE, count, f.raceId);
  for (let i = 0; i < count; i++) writeRecord(view, i, stateRecord(f));
  return buffer;
}

export const emptyFx = (): FxEvent => ({ slot: 0, kind: 0, other: -1, tick: 0, value: 0, value2: 0, x: 0, y: 0, z: 0 });

export const fxKind = (name: (typeof FX_KINDS)[number]): number => FX_KINDS.indexOf(name);

export function fxPacket(raceId: number, events: Partial<FxEvent>[]): ArrayBuffer {
  const buffer = new ArrayBuffer(HEADER_BYTES + events.length * FX_BYTES);
  const view = new DataView(buffer);
  writeHeader(view, MSG.FX, events.length, raceId);
  events.forEach((e, i) => writeFx(view, i, { ...emptyFx(), ...e }));
  return buffer;
}

export class FakeAuthority implements RaceAuthority {
  readonly setup: RaceSetup;
  readonly outbox: PeerOutbox;
  steps = 0;
  flushes = 0;
  disposed = false;
  readonly failOn = new Set<keyof RaceAuthority>();
  readonly states: { slot: number; tick: number; x: number }[] = [];
  readonly claims: [number, ClaimKind, number, number][] = [];
  readonly smashes: [number, number, SmashData][] = [];
  readonly bumps: [number, number, BumpData][] = [];
  readonly finishes: [number, number, number][] = [];
  readonly retired: number[] = [];
  standings: ResultRow[] | null = null;
  ledgerOverride: Partial<Ledger> | null = null;
  /** Largest number of steps between two flushes. */
  longestBatch = 0;
  private batch = 0;

  constructor(options: RaceAuthorityOptions) {
    this.setup = options.setup;
    this.outbox = options.outbox;
  }

  private enter(name: keyof RaceAuthority): void {
    if (this.disposed) throw new Error(`${name} called after dispose`);
    if (this.failOn.has(name)) throw new Error(`boom in ${name}`);
  }
  step(): void { this.enter('step'); this.steps++; this.batch++; }
  flush(): void {
    this.enter('flush');
    this.flushes++;
    this.longestBatch = Math.max(this.longestBatch, this.batch);
    this.batch = 0;
  }
  receiveState(packet: DataView): void {
    this.enter('receiveState');
    const record = new Float64Array(REC.LEN);
    if (packet.getUint8(1) !== 1 || !readRecord(packet, 0, record)) throw new Error('bad packet for the authority');
    this.states.push({ slot: record[REC.SLOT]!, tick: record[REC.TICK]!, x: record[REC.X]! });
  }
  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void {
    this.enter('receiveClaim');
    this.claims.push([slot, kind, index, tick]);
  }
  receiveSmash(from: number, to: number, data: SmashData): void {
    this.enter('receiveSmash');
    this.smashes.push([from, to, data]);
  }
  receiveBump(from: number, to: number, data: BumpData): void {
    this.enter('receiveBump');
    this.bumps.push([from, to, data]);
  }
  receiveFinished(slot: number, time: number, best: number): void {
    this.enter('receiveFinished');
    this.finishes.push([slot, time, best]);
  }
  receiveRetire(slot: number): void { this.enter('receiveRetire'); this.retired.push(slot); }
  ledger(retired: readonly number[], deadline: number): Ledger {
    this.enter('ledger');
    return {
      tick: this.steps, destroyed: [], hazards: [], pickups: [], cats: [],
      rows: this.setup.grid.map((e) => ({ slot: e.slot, lap: 1, finish: 0, best: 0 })),
      retired: [...retired], deadline, ...this.ledgerOverride,
    };
  }
  finalStandings(): ResultRow[] {
    this.enter('finalStandings');
    return this.standings
      ?? this.setup.grid.map((e) => ({ slot: e.slot, position: e.slot + 1, time: 0, gap: e.slot, best: 0 }));
  }
  dispose(): void { this.disposed = true; }

  get aiSlots(): number[] { return this.setup.grid.filter((e) => e.pid === 0).map((e) => e.slot); }

  /** Sends one AI boat's state, as the real authority does 30 times a second. */
  sendAi(fields: Omit<StateFields, 'raceId'> & { slot: number }): void {
    this.outbox.binary(new Uint8Array(statePacket({ ...fields, raceId: this.setup.raceId })), true);
  }
  finishAi(time = 40): void {
    for (const slot of this.aiSlots) this.outbox.finished(slot, time + slot / 100, time / 3);
  }
}

export class Client {
  constructor(readonly peer: FakePeer, readonly link: RoomLink) {}

  hello(fields: Partial<Extract<ClientMessage, { t: 'hello' }>> = {}): this {
    return this.send({
      t: 'hello', proto: PROTOCOL, build: BUILD, code: '', hostKey: '', resume: '', name: 'Player', keepRace: false,
      ...fields,
    });
  }
  send(message: ClientMessage | Record<string, unknown>): this {
    this.link.text(JSON.stringify(message));
    return this;
  }
  binary(data: ArrayBuffer): this {
    this.link.binary(data);
    return this;
  }
  get welcome(): Extract<ServerMessage, { t: 'welcome' }> {
    const w = this.peer.last('welcome');
    if (!w) throw new Error(`no welcome: ${this.peer.raw.join(' ')} closed ${this.peer.closed}`);
    return w;
  }
  get pid(): number { return this.welcome.pid; }
  get token(): string { return this.welcome.token; }
}

export interface HarnessOptions {
  room?: Partial<RoomOptions>;
}

export function createHarness(options: HarnessOptions = {}) {
  let now = 1_000_000;
  const rng = createRng(99);
  const logs: string[] = [];
  const peers: FakePeer[] = [];
  const authorities: FakeAuthority[] = [];
  const room = new Room({
    build: BUILD,
    code: CODE,
    hostKey: HOST_KEY,
    hostInfo: { code: CODE, addresses: ['192.0.2.4'], port: 24565 },
    now: () => now,
    random: (out) => { for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256); },
    log: (line) => logs.push(line),
    tracks: () => fakeFacts,
    createAuthority: (o) => {
      const authority = new FakeAuthority(o);
      authorities.push(authority);
      return authority;
    },
    ...options.room,
  });

  /** Moves the clock, ticking the room often enough for the authority to keep up. */
  const advance = (ms: number, every = 100): void => {
    let left = ms;
    while (left > 1e-9) {
      const d = Math.min(every, left);
      now += d;
      left -= d;
      room.tick();
    }
  };
  /** Gets past the lobby coalescing interval. */
  const settle = (): void => advance(150, 50);

  const connect = (address = '203.0.113.10', loopback = false): Client => {
    const peer = new FakePeer();
    peers.push(peer);
    return new Client(peer, room.connect(peer, address, loopback));
  };
  let addresses = 0;
  const freshAddress = (): string => `198.51.100.${++addresses}`;
  const host = (name = 'Hosty'): Client => connect('loopback', true).hello({ hostKey: HOST_KEY, name });
  const guest = (name = 'Guest', address = freshAddress()): Client => connect(address).hello({ code: CODE, name });

  return {
    room, logs, peers, authorities, advance, settle, connect, host, guest, freshAddress,
    now: () => now,
    jump: (ms: number): void => { now += ms; },
  };
}

export type Harness = ReturnType<typeof createHarness>;

/** One human in a running race, driving along the fake course. */
export class Driver {
  tick = 0;
  x: number;
  z: number;
  teleport = 0;

  constructor(readonly client: Client, readonly slot: number, gridSlot: number, readonly raceId: number) {
    const g = fakeFacts.gridStart(gridSlot);
    this.x = g.x;
    this.z = g.z;
  }
  state(fields: Partial<StateFields> = {}): void {
    this.client.binary(statePacket({
      tick: this.tick, x: this.x, z: this.z, teleport: this.teleport, raceId: this.raceId, ...fields,
    }));
  }
  claim(kind: ClaimKind, index: number, tick = this.tick): void {
    this.client.send({ t: 'claim', raceId: this.raceId, kind, index, tick });
  }
  finish(time: number, best = time / 3): void {
    this.client.send({ t: 'finish', raceId: this.raceId, time, best });
  }
  bump(to: number, fields: Partial<BumpData> = {}): void {
    this.client.send({
      t: 'bump', raceId: this.raceId, to, tick: this.tick, dvx: 3, dvz: 1, dyaw: 0.2, x: this.x, y: 0, z: this.z,
      ...fields,
    });
  }
  smash(to: number, fields: Partial<SmashData> = {}): void {
    this.client.send({
      t: 'smash', raceId: this.raceId, to, tick: this.tick, k: 0.8, side: 1, rx: 1, rz: 0, x: this.x, y: 0, z: this.z,
      ...fields,
    });
  }
}

export interface Race {
  h: Harness;
  host: Client;
  guests: Client[];
  setup: RaceSetup;
  raceId: number;
  t0: number;
  authority: FakeAuthority;
  drivers: Driver[]; // the host first, then the guests
  /** Moves the clock until the server's race tick is `tick`. */
  goTo(tick: number): void;
  /**
   * Drives every listed driver to `tick` at `speed` m/s from GO, sending a state every `every` ticks while the clock
   * keeps pace. Boats on the grid hold still.
   */
  drive(tick: number, speed?: number, who?: Driver[], every?: number): void;
}

/** A host and `guestCount` guests, all ready. */
export function lobbyWith(guestCount: number, h: Harness = createHarness()) {
  const host = h.host();
  const guests = Array.from({ length: guestCount }, (_, i) => h.guest(`Friend ${String.fromCharCode(65 + i)}`));
  for (const g of guests) g.send({ t: 'ready', on: true });
  return { h, host, guests };
}

export function startRace(guestCount = 1, h: Harness = createHarness(), laps = 3): Race {
  const { host, guests } = lobbyWith(guestCount, h);
  host.send({ t: 'setup', track: 'solaris', laps });
  host.send({ t: 'start' });
  return runningRace(h, host, guests);
}

/** From 'load' to 'go': everyone reports loaded. */
export function runningRace(h: Harness, host: Client, guests: Client[]): Race {
  const load = host.peer.last('load');
  if (!load) throw new Error('the race did not start');
  const setup = load.setup;
  const clients = [host, ...guests];
  for (const c of clients) c.send({ t: 'loaded', raceId: setup.raceId });
  const go = host.peer.last('go');
  if (!go) throw new Error(`no go; log: ${h.logs.join(' | ')}`);
  const authority = h.authorities[h.authorities.length - 1]!;
  const drivers = clients.map((c) => {
    const entry = setup.grid.find((e) => e.pid === c.pid)!;
    return new Driver(c, entry.slot, entry.gridSlot, setup.raceId);
  });
  const goTo = (tick: number): void => {
    const target = go.t0 + (tick * 1000) / 120 + 0.01;
    if (target > h.now()) h.advance(target - h.now());
  };
  const drive = (tick: number, speed = 100, who: Driver[] = drivers, every = 12): void => {
    for (;;) {
      const behind = who.filter((d) => d.tick < tick);
      if (behind.length === 0) return;
      const next = Math.min(tick, Math.min(...behind.map((d) => d.tick)) + every);
      goTo(next);
      for (const d of behind) {
        if (d.tick >= next) continue;
        d.x += (speed * Math.max(0, next - Math.max(d.tick, 480))) / 120;
        d.tick = next;
        d.state();
      }
    }
  };
  return { h, host, guests, setup, raceId: setup.raceId, t0: go.t0, authority, drivers, goTo, drive };
}

/** Race seconds at a tick. */
export const seconds = (tick: number): number => (tick - 480) / 120;
export const tickAt = (raceSeconds: number): number => Math.round(480 + raceSeconds * 120);

export const everySlot = Array.from({ length: SLOTS }, (_, i) => i);
