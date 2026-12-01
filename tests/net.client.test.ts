/**
 * The multiplayer client against a scripted host: a fake socket and fake timers. Every message the client sends is
 * read back with the host's own validator (a message it refuses would drop a real connection), and every message the
 * script sends is checked with the client's, so the script cannot drift from the protocol.
 */
import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core/math';
import { ClockSync, SYNC_SLEW_PER_MS } from '../src/net/client/ClockSync';
import {
  BACKLOG_DROPPABLE, MatchSession, type EndReason, type MatchEnv, type MatchListener, type MatchPhase,
  type PeerSync, type SocketLike,
} from '../src/net/client/MatchSession';
import { RaceClock, type FramePlan } from '../src/net/client/RaceClock';
import { canonicalServerUrl, hostKeyFor } from '../src/net/client/credentials';
import { LOBBY_TEXT, TEXT } from '../src/net/client/endMessages';
import {
  bumpMessage, claimMessage, finishMessage, helloMessage, pickMessage, pingMessage, setupMessage, smashMessage,
} from '../src/net/client/outbound';
import {
  CLOSE, DEFAULT_PORT, HEADER_BYTES, OFFLINE_QUEUE, PROTOCOL, SLOTS, STATE_BYTES,
} from '../src/net/protocol/constants';
import {
  parseClientMessage, parseServerMessage, type ClientMessage, type Ledger, type LobbyInfo, type RaceSetup,
  type ServerMessage,
} from '../src/net/protocol/messages';
import { parseAddress, parseLobbyAddress } from '../src/net/protocol/text';
import { MSG, REC, writeHeader, writeRecord } from '../src/net/protocol/wire';

const URL_REMOTE = 'ws://192.0.2.4:24565/';
const URL_LOCAL = 'ws://localhost:24565/';
const TOKEN = 'a1'.repeat(16);
const HOST_KEY = '0123456789abcdeffedcba9876543210';
const SERVER_OFFSET = 5_000_000; // server ms minus local ms
const RACE = 7;
const MY_PID = 2;
const MY_SLOT = 1;

type Sent<T extends ClientMessage['t']> = Extract<ClientMessage, { t: T }>;

class FakeTime {
  now = 10_000;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void; script: boolean }>();

  set(fn: () => void, ms: number, script = false): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + Math.max(0, ms), fn, script });
    return id;
  }
  clear(id: number): void {
    this.timers.delete(id);
  }
  /** Timers the client still has running. */
  get pending(): number {
    return [...this.timers.values()].filter((t) => !t.script).length;
  }
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let id = 0;
      let at = Infinity;
      for (const [key, timer] of this.timers) {
        if (timer.at < at) { id = key; at = timer.at; }
      }
      if (at > end) break;
      const { fn } = this.timers.get(id)!;
      this.timers.delete(id);
      this.now = at;
      fn();
    }
    this.now = end;
  }
}

class FakeSocket implements SocketLike {
  binaryType = '';
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: ClientMessage[] = [];
  readonly packets: Uint8Array[] = [];
  readonly invalid: string[] = [];
  closedWith: number | null = null;
  answerPings = true;
  rtt = 20;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string, readonly protocol: string, private readonly time: FakeTime) {}

  send(data: string | ArrayBufferView): void {
    if (typeof data !== 'string') {
      this.packets.push(new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)));
      return;
    }
    const message = parseClientMessage(data);
    if (!message) {
      this.invalid.push(data);
      return;
    }
    this.sent.push(message);
    if (message.t === 'ping' && this.answerPings) {
      const server = this.time.now + this.rtt / 2 + SERVER_OFFSET;
      this.time.set(() => {
        if (this.readyState === 1) this.say({ t: 'pong', id: message.id, c: message.c, s: server });
      }, this.rtt, true);
    }
  }
  close(code?: number): void {
    this.closedWith ??= code ?? 1000;
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  /** A well-formed message from the host. */
  say(message: ServerMessage): void {
    const text = JSON.stringify(message);
    if (!parseServerMessage(text)) throw new Error(`the script sent an invalid message: ${text}`);
    this.onmessage?.({ data: text });
  }
  raw(data: unknown): void {
    this.onmessage?.({ data });
  }
  drop(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  of<T extends ClientMessage['t']>(type: T): Sent<T>[] {
    return this.sent.filter((m): m is Sent<T> => m.t === type);
  }
}

class FakePeer implements PeerSync {
  readonly calls: unknown[][] = [];
  accept = true;
  constructor(readonly raceId = RACE) {}
  receiveBinary(v: DataView): boolean { this.calls.push(['binary', v.byteLength]); return this.accept; }
  receiveClaim(...a: unknown[]): void { this.calls.push(['claim', ...a]); }
  receiveCatastrophe(...a: unknown[]): void { this.calls.push(['cat', ...a]); }
  receiveSmash(...a: unknown[]): void { this.calls.push(['smash', ...a]); }
  receiveBump(...a: unknown[]): void { this.calls.push(['bump', ...a]); }
  receiveFinished(...a: unknown[]): void { this.calls.push(['finished', ...a]); }
  receiveRetire(...a: unknown[]): void { this.calls.push(['retire', ...a]); }
  receiveLedger(...a: unknown[]): void { this.calls.push(['ledger', ...a]); }
  get names(): unknown[] { return this.calls.map((c) => c[0]); }
}

interface Log {
  events: string[];
  phases: MatchPhase[];
  links: [string, number][];
  aborted: string[];
  ended: [EndReason, string][];
  loads: [RaceSetup, number][];
  lobbies: LobbyInfo[];
  data: number;
}

function rig(store = new Map<string, string>()) {
  const time = new FakeTime();
  const sockets: FakeSocket[] = [];
  const log: Log = { events: [], phases: [], links: [], aborted: [], ended: [], loads: [], lobbies: [], data: 0 };
  const env: MatchEnv = {
    build: 'mine-123',
    socket: (url, protocol) => {
      const socket = new FakeSocket(url, protocol, time);
      sockets.push(socket);
      return socket;
    },
    now: () => time.now,
    setTimeout: (fn, ms) => time.set(fn, ms),
    clearTimeout: (id) => time.clear(id),
    store: {
      get: (k) => store.get(k) ?? null,
      set: (k, v) => { store.set(k, v); },
      remove: (k) => { store.delete(k); },
    },
  };
  const listener: MatchListener = {
    phase: (p) => { log.phases.push(p); log.events.push(`phase:${p}`); },
    lobby: (l) => { log.lobbies.push(l); log.events.push('lobby'); },
    load: (setup, slot) => { log.loads.push([setup, slot]); log.events.push('load'); },
    go: () => { log.events.push('go'); },
    results: (rows) => { log.events.push(`results:${rows.length}`); },
    aborted: (m) => { log.aborted.push(m); log.events.push('aborted'); },
    link: (status, left) => { log.links.push([status, left]); },
    closedRace: () => { log.events.push('closed'); },
    ended: (reason, message) => { log.ended.push([reason, message]); log.events.push(`ended:${reason}`); },
    data: () => { log.data++; },
  };
  const session = new MatchSession(env, listener);
  const socket = (): FakeSocket => sockets[sockets.length - 1]!;
  const connect = (url = URL_REMOTE, hostKey = ''): FakeSocket => {
    session.connect({ url, name: 'Ada', code: 'K7QM-2XWD', hostKey });
    socket().open();
    return socket();
  };
  const join = (over: Partial<Extract<ServerMessage, { t: 'welcome' }>> = {}, url = URL_REMOTE): FakeSocket => {
    const s = connect(url);
    s.say(welcome(over));
    return s;
  };
  const count = (name: string): number => log.events.filter((e) => e === name).length;
  return { time, sockets, socket, log, env, store, session, connect, join, count };
}

type Rig = ReturnType<typeof rig>;

const lobbyInfo = (phase: LobbyInfo['phase'] = 'lobby', rev = 1): LobbyInfo => ({
  rev, phase, track: 'solaris', laps: 3, match: null,
  players: [{
    pid: MY_PID, name: 'Ada', boat: 'valkyrie', livery: 0, gold: false, ready: false, host: false, connected: true,
    away: false, rttMs: 0, slot: -1,
  }],
});

const welcome = (
  over: Partial<Extract<ServerMessage, { t: 'welcome' }>> = {},
): Extract<ServerMessage, { t: 'welcome' }> => ({
  t: 'welcome', pid: MY_PID, token: TOKEN, host: false, lobby: lobbyInfo(), hostInfo: null, raceId: 0, slot: -1, ...over,
});

const raceSetup = (raceId = RACE, myPid = MY_PID): RaceSetup => ({
  raceId, track: 'solaris', laps: 3, seed: 5,
  grid: Array.from({ length: SLOTS }, (_, slot) => ({
    slot, pid: slot === 0 ? 1 : slot === MY_SLOT ? myPid : 0, rival: slot <= MY_SLOT ? -1 : 0,
    pilot: slot <= MY_SLOT ? `P${slot}` : `R${slot}`, boat: 'valkyrie' as const, livery: 0 as const, gold: false,
    gridSlot: slot,
  })),
});

const ledger: Ledger = { tick: 9, destroyed: [1], hazards: [], pickups: [], cats: [], rows: [], retired: [], deadline: 0 };

function statePacket(raceId = RACE): ArrayBuffer {
  const buffer = new ArrayBuffer(HEADER_BYTES + STATE_BYTES);
  const view = new DataView(buffer);
  const record = new Float64Array(REC.LEN);
  record[REC.QW] = 1;
  writeHeader(view, MSG.STATE, 1, raceId);
  writeRecord(view, 0, record);
  return buffer;
}

const sync = (r: Rig): void => r.time.advance(200); // a few pings round trip

/** Joined, loaded, attached and sent 'go' with the lights 1.5 s away. */
function racing(r: Rig = rig()) {
  const s = r.join();
  sync(r);
  s.say({ t: 'load', setup: raceSetup() });
  const peer = new FakePeer();
  r.session.attach(peer);
  const t0 = r.time.now + SERVER_OFFSET + 1500;
  s.say({ t: 'go', raceId: RACE, t0 });
  return { r, s, peer, t0 };
}

/** The next socket the session makes, after letting the retry timer run. */
function retry(r: Rig, ms: number): FakeSocket {
  const before = r.sockets.length;
  r.time.advance(ms - 1);
  expect(r.sockets.length).toBe(before);
  r.time.advance(1);
  expect(r.sockets.length).toBe(before + 1);
  return r.socket();
}

describe('handshake', () => {
  it('says hello, joins the lobby and stores the token under this server', () => {
    const r = rig();
    const s = r.connect();
    expect([s.url, s.protocol, s.binaryType]).toEqual([URL_REMOTE, 'stormwake', 'arraybuffer']);
    expect(r.session.phase).toBe('connecting');
    expect(s.of('hello')[0]).toMatchObject({ build: 'mine-123', code: 'K7QM2XWD', hostKey: '', resume: '', name: 'Ada', keepRace: false });
    s.say(welcome());
    expect([r.session.phase, r.session.pid, r.session.isHost, r.session.slot]).toEqual(['lobby', MY_PID, false, -1]);
    expect(r.log.events).toEqual(['phase:connecting', 'phase:lobby', 'lobby']);
    expect([...r.store.values()]).toEqual([TOKEN]);
    expect([...r.store.keys()][0]).toContain(URL_REMOTE);
    expect(r.log.data).toBe(1);
  });

  it('pings 10 times 100 ms apart, then once a second, and reports the round trip', () => {
    const r = rig();
    const s = r.join();
    r.time.advance(899);
    expect(s.of('ping').length).toBe(9);
    r.time.advance(1);
    expect(s.of('ping').length).toBe(10);
    r.time.advance(999);
    expect(s.of('ping').length).toBe(10);
    r.time.advance(1);
    expect(s.of('ping').length).toBe(11);
    expect(r.session.rttMs).toBeCloseTo(20, 6);
    expect(s.of('ping').at(-1)!.rtt).toBe(20);
    expect(s.invalid).toEqual([]);
  });

  it('ignores a pong it never asked for', () => {
    const r = rig();
    const s = r.join();
    s.say({ t: 'pong', id: 999, c: 0, s: 0 });
    expect(r.session.rttMs).toBe(0);
  });

  it.each([
    ['version', CLOSE.version], ['code', CLOSE.code], ['full', CLOSE.full], ['blocked', CLOSE.blocked], ['bad', CLOSE.protocol],
  ] as const)('reject %s ends with its own message and no retry', (why, code) => {
    const r = rig();
    const s = r.connect();
    s.say({ t: 'reject', why, proto: why === 'version' ? 9 : 0, build: why === 'version' ? 'theirs-9' : '' });
    s.drop(code);
    r.time.advance(120_000);
    expect(r.sockets.length).toBe(1);
    expect(r.log.ended.length).toBe(1);
    const [reason, message] = r.log.ended[0]!;
    expect(reason).toBe('rejected');
    if (why === 'version') {
      for (const part of ['theirs-9', 'protocol 9', 'mine-123', `protocol ${PROTOCOL}`]) expect(message).toContain(part);
    } else {
      expect(message).toBe(TEXT[why]);
    }
    expect([r.session.phase, r.time.pending]).toEqual(['idle', 0]);
  });

  it('is unreachable on an early close, after 8 seconds of silence, or when the socket cannot be made', () => {
    const early = rig();
    early.connect().drop(1006);
    expect(early.log.ended[0]![0]).toBe('unreachable');
    expect(early.log.ended[0]![1]).toContain('firewall');

    const silent = rig();
    silent.session.connect({ url: URL_REMOTE, name: 'Ada', code: '', hostKey: '' });
    silent.time.advance(7999);
    expect(silent.log.ended).toEqual([]);
    silent.time.advance(1);
    expect(silent.log.ended[0]![0]).toBe('unreachable');
    expect(silent.socket().closedWith).not.toBeNull();

    const thrown = rig();
    thrown.env.socket = () => { throw new Error('SecurityError'); };
    thrown.session.connect({ url: URL_REMOTE, name: 'Ada', code: '', hostKey: '' });
    expect(thrown.log.ended).toEqual([]);
    thrown.time.advance(0);
    expect(thrown.log.ended[0]![0]).toBe('unreachable');

    const bad = rig();
    bad.session.connect({ url: 'https://evil.example/', name: 'Ada', code: '', hostKey: '' });
    expect(bad.log.ended).toEqual([['unreachable', TEXT.badAddress]]);
    expect(bad.sockets.length).toBe(0);
  });

  it.each([
    ['notice kicked', 'kicked', (s: FakeSocket) => s.say({ t: 'notice', code: 'kicked' })],
    ['close 4004', 'kicked', (s: FakeSocket) => s.drop(CLOSE.kicked)],
    ['notice shutdown', 'shutdown', (s: FakeSocket) => s.say({ t: 'notice', code: 'shutdown' })],
    ['close 4007', 'shutdown', (s: FakeSocket) => s.drop(CLOSE.shutdown)],
    ['close 4009', 'lost', (s: FakeSocket) => s.drop(CLOSE.replaced)],
    ['close 4006', 'protocol', (s: FakeSocket) => s.drop(CLOSE.protocol)],
    ['notice idle', 'idle', (s: FakeSocket) => s.say({ t: 'notice', code: 'idle' })],
    ['close 4011', 'idle', (s: FakeSocket) => s.drop(CLOSE.idle)],
  ] as const)('%s ends the session without a retry', (_name, reason, act) => {
    const r = rig();
    act(r.join());
    r.time.advance(120_000);
    expect(r.log.ended.map((e) => e[0])).toEqual([reason]);
    expect([r.sockets.length, r.time.pending]).toEqual([1, 0]);
  });

  it('says why when a quick room goes on without this player, and forgets the seat', () => {
    for (const act of [(s: FakeSocket) => s.say({ t: 'notice', code: 'idle' }), (s: FakeSocket) => s.drop(CLOSE.idle)]) {
      const r = rig();
      act(r.join());
      expect(r.log.ended).toEqual([['idle', TEXT.idle]]);
      expect([r.store.size, r.session.phase]).toEqual([0, 'idle']);
    }
  });

  it('leaving on purpose says so and forgets the token', () => {
    const r = rig();
    const s = r.join();
    r.session.disconnect();
    expect(s.of('leave').length).toBe(1);
    expect(s.closedWith).toBe(1000);
    expect(r.log.ended).toEqual([['left', '']]);
    expect([r.store.size, r.time.pending, r.session.phase]).toEqual([0, 0, 'idle']);
    r.session.disconnect();
    expect(r.log.ended.length).toBe(1);
  });
});

describe('credentials', () => {
  it('sends the host key only to this machine', () => {
    for (const url of [URL_LOCAL, 'ws://127.0.0.1:24565/', 'ws://[::1]:24565/']) {
      expect(rig().connect(url, HOST_KEY).of('hello')[0]!.hostKey).toBe(HOST_KEY);
    }
    for (const url of [URL_REMOTE, 'ws://localhost.example.com:24565/', 'ws://127.0.0.2:24565/', 'ws://[::2]:24565/', 'ws://localhost.:24565/']) {
      expect(rig().connect(url, HOST_KEY).of('hello')[0]!.hostKey).toBe('');
      expect(hostKeyFor(url, HOST_KEY)).toBe('');
    }
  });

  it('sends a resume token only to the server that issued it, and never stores the key or code', () => {
    const store = new Map<string, string>();
    rig(store).join(); // then the page reloads without leaving
    expect(rig(store).connect(URL_REMOTE).of('hello')[0]!.resume).toBe(TOKEN);
    for (const other of ['ws://192.0.2.5:24565/', 'ws://192.0.2.4:24566/', URL_LOCAL]) {
      expect(rig(store).connect(other).of('hello')[0]!.resume).toBe('');
    }
    const host = rig(store);
    host.connect(URL_LOCAL, HOST_KEY).say(welcome({ token: 'b2'.repeat(16) }));
    const everything = [...store.entries()].flat().join(' ');
    expect(everything).not.toContain(HOST_KEY);
    expect(everything).not.toContain('K7QM');
  });

  it('only takes plain ws and wss server addresses', () => {
    expect(canonicalServerUrl('ws://HOST.example:24565/')).toBe('ws://host.example:24565/');
    expect(canonicalServerUrl('wss://LOBBY.example:443/')).toBe('wss://lobby.example/');
    expect(canonicalServerUrl('wss://lobby.example:8443')).toBe('wss://lobby.example:8443/');
    for (const bad of ['http://a/', 'https://a/', 'ws://u@a/', 'wss://u:p@a/', 'wss://a/path', 'ws://a/?q=1', 'nonsense']) {
      expect(canonicalServerUrl(bad)).toBeNull();
    }
  });

  it('does not send a token issued over wss to the plain address of the same host, or the other way', () => {
    const store = new Map<string, string>();
    rig(store).join({}, 'wss://lobby.example:443/');
    expect(rig(store).connect('wss://lobby.example/').of('hello')[0]!.resume).toBe(TOKEN);
    expect(rig(store).connect('ws://lobby.example:443/').of('hello')[0]!.resume).toBe('');
  });

  it('copes with storage that throws', () => {
    const r = rig();
    r.env.store.get = r.env.store.set = r.env.store.remove = () => { throw new Error('denied'); };
    r.join();
    expect(r.session.phase).toBe('lobby');
    r.session.disconnect();
    expect(r.log.ended[0]![0]).toBe('left');
  });
});

describe('reconnecting', () => {
  it('retries after 1, 2, 4 and then every 5 seconds with the token, and gives up at 60', () => {
    const r = rig();
    r.join().drop();
    const lostAt = r.time.now;
    expect(r.log.links[0]).toEqual(['reconnecting', 60]);
    for (const delay of [1000, 2000, 4000, 5000, 5000]) {
      const s = retry(r, delay);
      s.open();
      expect(s.of('hello')[0]).toMatchObject({ resume: TOKEN, code: 'K7QM2XWD', keepRace: false });
      s.drop();
    }
    expect(r.log.ended).toEqual([]);
    expect(r.session.phase).toBe('lobby');
    r.time.advance(lostAt + 59_999 - r.time.now);
    expect(r.log.ended).toEqual([]);
    expect(r.log.links.at(-1)![1]).toBeLessThanOrEqual(2);
    r.time.advance(1);
    expect(r.log.ended).toEqual([['lost', TEXT.lost]]);
    expect([r.store.size, r.time.pending]).toEqual([0, 0]);
  });

  it('counts a connect timeout as a failed attempt and comes back when the host answers', () => {
    const r = rig();
    r.join().drop();
    retry(r, 1000); // never opens
    r.time.advance(8000);
    const s = retry(r, 2000);
    s.open();
    s.say(welcome());
    expect(r.log.links.at(-1)).toEqual(['ok', 0]);
    r.time.advance(120_000);
    expect(r.log.ended).toEqual([]);
    expect(s.of('ping').length).toBeGreaterThan(100);
  });

  it('a refusal while reconnecting ends it', () => {
    const r = rig();
    r.join().drop();
    const s = retry(r, 1000);
    s.open();
    s.say({ t: 'reject', why: 'code', proto: 0, build: '' });
    expect(r.log.ended).toEqual([['rejected', TEXT.code]]);
    expect(r.time.pending).toBe(0);
  });

  it('notices a link that has gone silent, but not a tab whose timers are slow', () => {
    const r = rig();
    const s = r.join();
    sync(r);
    s.answerPings = false;
    r.time.advance(9000);
    expect(r.log.links).toEqual([]);
    r.time.advance(3000);
    expect(r.log.links[0]).toEqual(['reconnecting', 60]);
    expect(s.closedWith).not.toBeNull();

    // Timers once a minute, every ping answered: nothing is wrong.
    const hidden = rig();
    const h = hidden.join();
    h.answerPings = false;
    const timers: (() => void)[] = [];
    hidden.env.setTimeout = (fn) => timers.push(fn);
    sync(hidden);
    for (let i = 0; i < 20; i++) {
      hidden.time.now += 60_000;
      const ping = h.of('ping').at(-1)!;
      h.say({ t: 'pong', id: ping.id, c: ping.c, s: hidden.time.now });
      timers.shift()?.();
    }
    expect(hidden.log.links).toEqual([]);
  });

  it('keeps the race, queues claims and the finish, and replays them without ever evicting the finish', () => {
    const { r, s, peer } = racing();
    r.time.advance(5000);
    s.drop();
    expect(r.session.phase).toBe('racing');
    const { outbox } = r.session;
    outbox.claim(MY_SLOT, 'pickup', 0, 100);
    outbox.finished(MY_SLOT, 95.5, 30.25);
    for (let i = 1; i <= 80; i++) outbox.claim(MY_SLOT, 'break', i, 100 + i);
    outbox.binary(new Uint8Array(statePacket()), true);
    outbox.smash(MY_SLOT, 3, { tick: 1, k: 1, side: 1, rx: 1, rz: 0, x: 0, y: 0, z: 0 });
    const out: FramePlan = { steps: 0, alpha: 0 };
    r.session.plan(0, 240, out);
    expect(out.steps).toBeGreaterThan(0); // still driving while disconnected

    const next = retry(r, 1000);
    next.open();
    expect(next.of('hello')[0]!.keepRace).toBe(true);
    outbox.binary(new Uint8Array(statePacket()), true); // not before the welcome
    expect(next.packets).toEqual([]);
    next.say(welcome({ raceId: RACE, slot: MY_SLOT, lobby: lobbyInfo('racing') }));
    const replayed = next.sent.filter((m) => m.t === 'claim' || m.t === 'finish');
    expect(replayed.length).toBe(OFFLINE_QUEUE);
    expect(next.of('finish')).toEqual([{ t: 'finish', raceId: RACE, time: 95.5, best: 30.25 }]);
    expect(next.of('claim')[0]!.index).toBe(80 - 62); // the oldest claims made room
    expect(next.of('claim').at(-1)!.index).toBe(80);
    expect([next.of('smash').length, next.packets.length]).toEqual([0, 0]);

    // The host repeats 'go' to a player who resumes: the race does not start twice.
    next.say({ t: 'go', raceId: RACE, t0: r.time.now + SERVER_OFFSET });
    expect(r.count('go')).toBe(1);
    next.say({ t: 'ledger', raceId: RACE, ledger });
    expect(peer.names).toEqual(['ledger']);
    expect([r.session.phase, r.log.aborted]).toEqual(['racing', []]);
    expect(next.invalid).toEqual([]);
  });

  it('sends again what may never have arrived, and a finish until the host confirms it', () => {
    const { r, s } = racing();
    r.time.advance(5000);
    const { outbox } = r.session;
    outbox.claim(MY_SLOT, 'pickup', 1, 100); // long before the link died
    r.time.advance(5000);
    s.answerPings = false;
    outbox.claim(MY_SLOT, 'pickup', 2, 200);
    r.time.advance(8000);
    outbox.finished(MY_SLOT, 40, 12);
    r.time.advance(4000);
    expect(r.log.links[0]![0]).toBe('reconnecting');
    expect(r.sockets.length).toBe(2);
    const next = r.socket();
    next.open();
    next.say(welcome({ raceId: RACE, slot: MY_SLOT }));
    expect(next.of('claim').map((c) => c.index)).toEqual([2]);
    expect(next.of('finish').length).toBe(1);

    next.say({ t: 'finished', raceId: RACE, slot: MY_SLOT, time: 40, best: 12 });
    r.time.advance(30_000);
    next.drop();
    const third = retry(r, 1000);
    third.open();
    third.say(welcome({ raceId: RACE, slot: MY_SLOT }));
    expect(third.of('finish')).toEqual([]);
  });

  it('learns that the race ended while it was away', () => {
    const { r, s } = racing();
    s.drop();
    r.session.outbox.claim(MY_SLOT, 'pickup', 3, 10);
    const next = retry(r, 1000);
    next.open();
    next.say(welcome());
    expect(r.log.aborted).toEqual(['The race ended while you were disconnected.']);
    expect([r.session.phase, r.session.slot, next.of('claim').length]).toEqual(['lobby', -1, 0]);
  });

  it('a drop while the course is still building keeps the place, and says loaded only when it is built', () => {
    const r = rig();
    const s = r.join();
    s.say({ t: 'load', setup: raceSetup() });
    s.drop();
    const next = retry(r, 1000);
    next.open();
    expect(next.of('hello')[0]!.keepRace).toBe(true);
    next.say(welcome({ raceId: RACE, slot: MY_SLOT, lobby: lobbyInfo('loading') }));
    expect([r.session.phase, r.log.aborted, next.of('loaded')]).toEqual(['loading', [], []]);
    r.session.attach(new FakePeer()); // the build finishes
    expect(next.of('loaded')).toEqual([{ t: 'loaded', raceId: RACE }]);
  });

  it('says loaded again after a resume, for one that was lost with the old link', () => {
    const { r, s } = racing();
    s.drop();
    const next = retry(r, 1000);
    next.open();
    next.say(welcome({ raceId: RACE, slot: MY_SLOT, lobby: lobbyInfo('loading') }));
    expect(next.of('loaded')).toEqual([{ t: 'loaded', raceId: RACE }]);
  });

  it('gives up a race the host no longer holds for it, built or not', () => {
    const r = rig();
    const s = r.join();
    s.say({ t: 'load', setup: raceSetup() });
    s.drop();
    const next = retry(r, 1000);
    next.open();
    next.say(welcome());
    expect(r.log.aborted).toEqual([TEXT.lostPlace]);
    r.session.attach(new FakePeer()); // the build finishes late
    expect(next.of('loaded')).toEqual([]);
  });

  it('repeats a finish every few seconds until the host echoes it', () => {
    const { r, s } = racing();
    r.session.outbox.finished(MY_SLOT, 95.5, 30.25);
    expect(s.of('finish')).toHaveLength(1);
    r.time.advance(2000);
    expect(s.of('finish')).toHaveLength(1);
    r.time.advance(5000);
    expect(s.of('finish').length).toBeGreaterThanOrEqual(2);
    expect(s.of('finish').length).toBeLessThanOrEqual(3);
    expect(new Set(s.of('finish').map((m) => JSON.stringify(m))).size).toBe(1);
    s.say({ t: 'finished', raceId: RACE, slot: MY_SLOT, time: 95.5, best: 30.25 });
    const sentBy = s.of('finish').length;
    r.time.advance(20_000);
    expect(s.of('finish')).toHaveLength(sentBy);
    expect(s.invalid).toEqual([]);
  });

  it('tells the host again that the player is away', () => {
    const r = rig();
    const s = r.join();
    r.session.setAway(true);
    expect(s.of('away')).toEqual([{ t: 'away', on: true }]);
    s.drop();
    const next = retry(r, 1000);
    next.open();
    next.say(welcome());
    expect(next.of('away')).toEqual([{ t: 'away', on: true }]);
  });
});

describe('a race', () => {
  it('runs from load to results to the lobby, handing everything to the peer', () => {
    const r = rig();
    const s = r.join();
    sync(r);
    s.say({ t: 'lobby', lobby: lobbyInfo('loading', 2) });
    s.say({ t: 'load', setup: raceSetup() });
    expect([r.session.phase, r.session.slot, r.log.loads[0]![1]]).toEqual(['loading', MY_SLOT, MY_SLOT]);

    // While the course is being built.
    s.say({ t: 'retire', raceId: RACE, slot: 5, why: 'noload' });
    s.raw(statePacket()); // nowhere to go yet
    const wrong = new FakePeer(RACE + 1);
    r.session.attach(wrong);
    expect(s.of('loaded')).toEqual([]);
    const peer = new FakePeer();
    r.session.attach(peer);
    r.session.attach(peer);
    expect(s.of('loaded')).toEqual([{ t: 'loaded', raceId: RACE }]);
    expect(peer.calls).toEqual([['retire', 5]]);

    const out: FramePlan = { steps: 9, alpha: 9 };
    r.session.plan(0, 48, out);
    expect(out).toEqual({ steps: 0, alpha: 0 });
    const t0 = r.time.now + SERVER_OFFSET + 1500;
    s.say({ t: 'go', raceId: RACE, t0 });
    s.say({ t: 'go', raceId: RACE, t0: t0 + 999 });
    expect([r.count('go'), r.session.phase]).toEqual([1, 'racing']);
    r.session.plan(0, 48, out);
    expect(out.steps).toBe(0); // still before t0
    r.time.advance(2500);
    r.session.plan(0, 240, out);
    expect(out.steps).toBe(120);

    peer.calls.length = 0;
    const contact = { tick: 700, x: 1, y: 2, z: 3 };
    s.say({ t: 'claim', raceId: RACE, kind: 'break', index: 4, tick: 700, slot: 0 });
    s.say({ t: 'cat', raceId: RACE, index: 0, triggeredAt: 30, impactAt: 32.5 });
    s.say({ t: 'smash', raceId: RACE, from: 0, to: MY_SLOT, k: 0.5, side: -1, rx: 0.6, rz: 0.8, ...contact });
    s.say({ t: 'bump', raceId: RACE, from: 0, to: MY_SLOT, dvx: 1, dvz: -1, dyaw: 0.1, ...contact });
    s.say({ t: 'finished', raceId: RACE, slot: 0, time: 90, best: 29 });
    s.say({ t: 'retire', raceId: RACE, slot: 6, why: 'left' });
    s.say({ t: 'ledger', raceId: RACE, ledger });
    s.raw(statePacket());
    expect(peer.calls).toEqual([
      ['claim', 0, 'break', 4, 700], ['cat', 0, 30, 32.5],
      ['smash', 0, MY_SLOT, { ...contact, k: 0.5, side: -1, rx: 0.6, rz: 0.8 }],
      ['bump', 0, MY_SLOT, { ...contact, dvx: 1, dvz: -1, dyaw: 0.1 }],
      ['finished', 0, 90, 29], ['retire', 6], ['ledger', ledger], ['binary', HEADER_BYTES + STATE_BYTES],
    ]);

    // An earlier race's stragglers are ignored.
    peer.calls.length = 0;
    s.say({ t: 'claim', raceId: RACE - 1, kind: 'break', index: 4, tick: 700, slot: 0 });
    s.say({ t: 'results', raceId: RACE - 1, rows: [] });
    s.say({ t: 'closed', raceId: RACE - 1 });
    s.raw(statePacket(RACE - 1));
    expect([peer.calls, r.session.phase, r.count('closed')]).toEqual([[], 'racing', 0]);

    const rows = [{ slot: MY_SLOT, position: 1, time: 90, gap: 0, best: 29 }];
    s.say({ t: 'results', raceId: RACE, rows });
    s.say({ t: 'results', raceId: RACE, rows });
    expect([r.count('results:1'), r.session.phase]).toEqual([1, 'results']);
    r.session.plan(240, 48, out);
    expect(out.steps).toBeGreaterThanOrEqual(0);
    s.say({ t: 'closed', raceId: RACE });
    s.say({ t: 'closed', raceId: RACE });
    expect(r.count('closed')).toBe(1);

    s.say({ t: 'lobby', lobby: lobbyInfo('lobby', 3) });
    expect([r.session.phase, r.session.slot, r.log.aborted]).toEqual(['lobby', -1, [TEXT.returned]]);
    r.session.plan(240, 48, out);
    expect(out.steps).toBe(0);
    expect(s.invalid).toEqual([]);
  });

  it('a rematch replaces the old race, whose packets no longer reach anyone', () => {
    const { r, s, peer } = racing();
    s.say({ t: 'results', raceId: RACE, rows: [] });
    s.say({ t: 'load', setup: raceSetup(RACE + 1) });
    expect([r.session.phase, r.log.loads.length]).toEqual(['loading', 2]);
    const second = new FakePeer(RACE + 1);
    r.session.attach(second);
    s.raw(statePacket(RACE));
    s.say({ t: 'ledger', raceId: RACE, ledger });
    expect([peer.calls, second.calls]).toEqual([[], []]);
    s.say({ t: 'go', raceId: RACE + 1, t0: r.time.now + SERVER_OFFSET });
    expect(r.count('go')).toBe(2);
  });

  it('starts when the course is ready if go somehow came first', () => {
    const r = rig();
    const s = r.join();
    s.say({ t: 'load', setup: raceSetup() });
    s.say({ t: 'go', raceId: RACE, t0: SERVER_OFFSET });
    expect(r.count('go')).toBe(0);
    r.session.attach(new FakePeer());
    expect(r.count('go')).toBe(1);
  });

  it('keeps a player without a slot in the lobby', () => {
    const r = rig();
    const s = r.join();
    s.say({ t: 'load', setup: raceSetup(RACE, 77) });
    expect([r.session.phase, r.log.loads, r.log.aborted, r.session.slot]).toEqual(['lobby', [], [], -1]);
  });

  it('returns to the lobby when stopped, or when its own boat is retired', () => {
    const stopped = racing();
    stopped.s.say({ t: 'notice', code: 'aborted' });
    stopped.s.say({ t: 'lobby', lobby: lobbyInfo() });
    expect(stopped.r.log.aborted).toEqual([TEXT.aborted]);
    expect(stopped.r.session.phase).toBe('lobby');

    const retired = racing();
    retired.s.say({ t: 'retire', raceId: RACE, slot: MY_SLOT, why: 'noload' });
    expect(retired.r.log.aborted[0]).toContain('Loading took too long');
    retired.s.say({ t: 'results', raceId: RACE, rows: [] });
    expect([retired.r.session.phase, retired.r.count('results:0')]).toEqual(['lobby', 0]);
  });

  it('lets a listener disconnect from inside any callback', () => {
    for (const stopOn of ['phase', 'load', 'go'] as const) {
      const r = rig();
      let session: MatchSession | null = null;
      const ended: string[] = [];
      const noop = (): void => {};
      let armed = false;
      const stop = (name: string) => () => { if (armed && name === stopOn) session!.disconnect(); };
      session = new MatchSession(r.env, {
        phase: stop('phase'), load: stop('load'), go: stop('go'), lobby: noop, results: noop, aborted: noop,
        link: noop, closedRace: noop, data: noop, ended: (reason) => { ended.push(reason); },
      });
      session.connect({ url: URL_REMOTE, name: 'Ada', code: '', hostKey: '' });
      r.socket().open();
      r.socket().say(welcome());
      armed = true;
      r.socket().say({ t: 'load', setup: raceSetup() });
      if (stopOn === 'go') {
        session.attach(new FakePeer());
        r.socket().say({ t: 'go', raceId: RACE, t0: 1 });
      }
      expect(ended).toEqual(['left']);
      expect([session.phase, r.time.pending]).toEqual(['idle', 0]);
    }
  });

  it('never sends a command only the host may give from a guest', () => {
    const r = rig();
    const s = r.join();
    r.session.start();
    r.session.kick(3);
    r.session.toLobby();
    r.session.setCourse('ironvale', 2);
    r.session.pick('kraken', 2, true);
    r.session.setReady(true);
    expect(s.sent.map((m) => m.t).filter((t) => t !== 'hello' && t !== 'ping')).toEqual(['pick', 'ready']);

    const host = rig();
    const h = host.join({ host: true, hostInfo: { code: 'K7QM2XWD', addresses: ['192.0.2.4'], port: 24565 } });
    host.session.setCourse('ironvale', 99);
    host.session.start();
    host.session.kick(3);
    host.session.kick(-1);
    host.session.toLobby();
    expect(h.sent.map((m) => m.t).filter((t) => t !== 'hello' && t !== 'ping')).toEqual(['setup', 'start', 'kick', 'toLobby']);
    expect(h.of('setup')[0]!.laps).toBe(5);
    expect(host.session.hostInfo!.code).toBe('K7QM2XWD');
    expect(h.invalid).toEqual([]);
  });

  it('holds race data back from a backed-up socket and ignores boats that are not its own', () => {
    const { r, s } = racing();
    const bytes = new Uint8Array(statePacket());
    r.session.outbox.binary(bytes, true);
    s.bufferedAmount = BACKLOG_DROPPABLE + 1;
    r.session.outbox.binary(bytes, true);
    r.session.outbox.binary(bytes, false);
    s.bufferedAmount = 1 << 20;
    r.session.outbox.binary(bytes, false);
    expect(s.packets.length).toBe(2);
    r.session.outbox.claim(5, 'pickup', 1, 1);
    r.session.outbox.finished(5, 50, 20);
    r.session.outbox.bump(5, 0, { tick: 1, dvx: 1, dvz: 1, dyaw: 0, x: 0, y: 0, z: 0 });
    r.session.outbox.catastrophe(0, 1, 2);
    expect(s.sent.filter((m) => m.t === 'claim' || m.t === 'finish' || m.t === 'bump')).toEqual([]);
  });
});

describe('hostile host', () => {
  const badStateRecord = (): ArrayBuffer => {
    const buffer = statePacket();
    new DataView(buffer).setFloat32(HEADER_BYTES + 8, NaN, true);
    return buffer;
  };

  it.each<[string, unknown]>([
    ['not JSON', '{"t":'],
    ['an unknown type', '{"t":"constructor"}'],
    ['an extra key', '{"t":"closed","raceId":7,"x":1}'],
    ['a value out of range', '{"t":"go","raceId":7,"t0":-1}'],
    ['an oversized frame', ' '.repeat(16385)],
    ['an empty binary frame', new ArrayBuffer(0)],
    ['a truncated packet', statePacket().slice(0, 40)],
    ['an oversized binary frame', new ArrayBuffer(100_000)],
    ['an unreadable record', badStateRecord()],
    ['something else entirely', { size: 4 }],
    ['a second welcome', JSON.stringify(welcome())],
    ['a reject after the welcome', '{"t":"reject","why":"full","proto":0,"build":""}'],
  ])('is dropped for sending %s', (_name, data) => {
    const { r, s, peer } = racing();
    s.raw(data);
    expect(r.log.ended).toEqual([['protocol', TEXT.protocol]]);
    expect(s.closedWith).toBe(CLOSE.protocol);
    expect(peer.calls).toEqual([]);
    r.time.advance(120_000);
    expect([r.sockets.length, r.time.pending]).toEqual([1, 0]);
  });

  it('is dropped for talking about anything before the welcome', () => {
    for (const data of ['{"t":"closed","raceId":7}', statePacket(), JSON.stringify({ t: 'lobby', lobby: lobbyInfo() })]) {
      const r = rig();
      const s = r.connect();
      s.raw(data);
      expect(r.log.ended[0]![0]).toBe('protocol');
      expect(s.closedWith).toBe(CLOSE.protocol);
    }
  });

  it('is dropped when the packet does not fit the course', () => {
    const { r, s, peer } = racing();
    peer.accept = false;
    s.raw(statePacket());
    expect(r.log.ended[0]![0]).toBe('protocol');
    expect(s.closedWith).toBe(CLOSE.protocol);
  });
});

describe('outgoing values', () => {
  /** As the host reads it: after JSON, where NaN and Infinity have become null. */
  const accepted = (m: ClientMessage | null): void => {
    expect(m).not.toBeNull();
    expect(parseClientMessage(JSON.stringify(m))).toEqual(m);
  };

  it('are brought into range before sending', () => {
    const wild = [Infinity, -Infinity, 1e300, -1e300, 12.0001, -0, 1.5];
    for (const v of wild) {
      accepted(smashMessage(1, 3, { tick: v, k: v, side: 1, rx: v, rz: v, x: v, y: v, z: v }));
      accepted(bumpMessage(1, 3, { tick: v, dvx: v, dvz: -v, dyaw: v, x: v, y: v, z: v }));
      accepted(pingMessage(1, Math.abs(v), v));
    }
    accepted(pingMessage(2, NaN, NaN));
    const diagonal = smashMessage(1, 0, { tick: 5, k: 2, side: -1, rx: 1.01, rz: -1.01, x: 0, y: 0, z: 0 })!;
    accepted(diagonal);
    expect(Math.hypot(diagonal.rx, diagonal.rz)).toBeCloseTo(1, 9);
    accepted(claimMessage(1, 'hazard', 255, 1e9));
    accepted(finishMessage(1, 9999, NaN));
    accepted(setupMessage('solaris', -4));
    accepted(pickMessage('trident', 9 as 2, 1 as unknown as boolean));
    accepted(helloMessage({ build: 'a\nb'.repeat(30), code: 'not a code at all, far too long', hostKey: 'x', resume: 'y', name: 'z'.repeat(500), keepRace: false }));
  });

  it('are not sent at all when there is nothing honest to send', () => {
    expect(smashMessage(1, 12, { tick: 1, k: 1, side: 1, rx: 1, rz: 0, x: 0, y: 0, z: 0 })).toBeNull();
    expect(bumpMessage(1, 1, { tick: 1, dvx: NaN, dvz: 0, dyaw: 0, x: 0, y: 0, z: 0 })).toBeNull();
    expect(claimMessage(1, 'pickup', 256, 1)).toBeNull();
    expect(claimMessage(1, 'pickup', 1.5, 1)).toBeNull();
    expect(finishMessage(1, NaN, 1)).toBeNull();
    expect(setupMessage('nowhere' as 'solaris', 3)).toBeNull();
  });
});

describe('ClockSync', () => {
  const OFFSET = 123_456;

  it('converges under lopsided jitter by trusting the quickest round trip', () => {
    const rng = createRng(4);
    for (let trial = 0; trial < 20; trial++) {
      const clock = new ClockSync();
      let local = 1000;
      for (let i = 0; i < 40; i++) {
        // 30 ms each way, plus queueing that is heavier on the way back and sometimes huge.
        const up = 30 + rng() ** 3 * 40;
        const down = 30 + rng() ** 3 * 150;
        clock.sample(local, local + up + OFFSET, local + up + down);
        local += 1000;
      }
      expect(Math.abs(clock.serverNow(local) - local - OFFSET)).toBeLessThan(15);
    }
  });

  it('follows freely before the first race, holds while frozen, then slews at most 2 ms a second', () => {
    const clock = new ClockSync();
    const offsetAt = (t: number): number => clock.serverNow(t) - t;
    clock.sample(0, 140 + 1000, 80);
    expect(offsetAt(100)).toBe(1100);
    clock.sample(100, 1000 + 120, 140); // a quicker round trip: step to it
    expect(offsetAt(140)).toBe(1000);

    clock.freeze(true);
    clock.sample(1000, 1005 + 1200, 1010); // quicker still, 200 ms away
    expect(offsetAt(5000)).toBe(1000);
    clock.freeze(false);
    expect(offsetAt(5000)).toBe(1000);
    let previous = 1000;
    for (let t = 6000; t <= 15_000; t += 1000) {
      const now = offsetAt(t);
      expect(now - previous).toBeCloseTo(1000 * SYNC_SLEW_PER_MS, 9);
      previous = now;
    }
    expect(offsetAt(500_000)).toBeCloseTo(1200, 9);
  });

  it('follows a host clock that has stepped at once, as after a server restart, even while frozen', () => {
    const clock = new ClockSync();
    for (let t = 0; t < 20_000; t += 1000) clock.sample(t, t + 20 + OFFSET, t + 40);
    clock.freeze(true);
    // The restarted host counts from nearly zero. Its round trips are slower than the best of the old ones.
    clock.sample(30_000, 4000 + 45, 30_090);
    expect(clock.serverNow(30_090) - 30_090).toBeCloseTo(4045 - 30_045, 6);
  });

  it('does not take a slow or lopsided round trip for a step', () => {
    const clock = new ClockSync();
    for (let t = 0; t < 5000; t += 1000) clock.sample(t, t + 20 + OFFSET, t + 40);
    clock.freeze(true);
    // 9 s up and nothing down, then the reverse: each is within half its own round trip of the truth.
    clock.sample(6000, 15_000 + OFFSET, 15_000);
    clock.sample(16_000, 16_000 + OFFSET, 25_000);
    expect(clock.serverNow(26_000) - 26_000).toBe(OFFSET);
  });

  it('takes its first sample even while frozen, and ignores nonsense', () => {
    const clock = new ClockSync();
    clock.freeze(true);
    expect(clock.synced).toBe(false);
    clock.sample(10, NaN, 20);
    clock.sample(30, 5, 20);
    expect(clock.synced).toBe(false);
    clock.sample(0, 510, 20);
    expect([clock.synced, clock.serverNow(100)]).toEqual([true, 600]);
  });
});

describe('RaceClock', () => {
  const T0 = 50_000;
  const planned = (clock: RaceClock, ms: number, done: number, max: number): FramePlan => {
    const out = { steps: -1, alpha: -1 };
    clock.plan(ms, done, max, out);
    return out;
  };

  it('does nothing before t0 or while stopped, then follows the server clock', () => {
    const clock = new RaceClock();
    expect(planned(clock, T0 + 100, 0, 48)).toEqual({ steps: 0, alpha: 0 });
    clock.start(T0);
    expect(planned(clock, T0 - 500, 0, 48)).toEqual({ steps: 0, alpha: 0 });
    let done = 0;
    for (let ms = T0 + 5; ms < T0 + 20_000; ms += 1000 / 60) {
      const out = planned(clock, ms, done, 48);
      expect(out.alpha).toBeGreaterThanOrEqual(0);
      expect(out.alpha).toBeLessThanOrEqual(1);
      done += out.steps;
      expect(Math.abs(done - (ms - T0) * 0.12)).toBeLessThan(2);
    }
    clock.stop();
    expect(planned(clock, T0 + 30_000, done, 48)).toEqual({ steps: 0, alpha: 0 });
  });

  it('never goes negative or past maxSteps, however the estimate jumps about', () => {
    const rng = createRng(11);
    const clock = new RaceClock();
    clock.start(T0);
    let ms = T0 - 300;
    let done = 0;
    for (let i = 0; i < 5000; i++) {
      ms += rng() < 0.05 ? (rng() - 0.5) * 3000 : rng() * 40;
      const max = rng() < 0.5 ? 48 : 3;
      const out = planned(clock, ms, done, max);
      expect(out.steps).toBeGreaterThanOrEqual(0);
      expect(out.steps).toBeLessThanOrEqual(max);
      expect(Number.isInteger(out.steps)).toBe(true);
      expect(out.alpha >= 0 && out.alpha <= 1).toBe(true);
      done += out.steps;
    }
  });

  it('catches a 60 second gap up a batch at a time', () => {
    const clock = new RaceClock();
    clock.start(T0);
    let done = planned(clock, T0 + 1000, 0, 240).steps;
    expect(done).toBe(120);
    let ms = T0 + 61_000;
    let calls = 0;
    for (; done < Math.floor((ms - T0) * 0.12) - 2; calls++, ms += 1000 / 60) {
      const out = planned(clock, ms, done, 240);
      expect(out.steps).toBeLessThanOrEqual(240);
      done += out.steps;
    }
    expect(calls).toBeLessThan(40);
  });

  it('takes out a small error at no more than 2 percent, jumps a large one, and waits when far ahead', () => {
    const clock = new RaceClock();
    clock.start(T0);
    let local = 700;
    let offset = T0 + 10_000 - local; // the estimate of the server's clock
    let done = 0;
    const run = (frames: number, ms: number): number => {
      const before = done;
      for (let i = 0; i < frames; i++) {
        const out = { steps: 0, alpha: 0 };
        local += ms;
        clock.plan(local + offset, done, 100_000, out, local);
        done += out.steps;
      }
      return done - before;
    };
    const behind = (): number => (local + offset - T0) * 0.12 - done;
    run(1, 0);

    offset += 50; // 6 ticks: run slightly fast until it is taken out
    const second = run(10, 100);
    expect(second).toBeGreaterThan(120);
    expect(second).toBeLessThanOrEqual(Math.ceil(120 * 1.02));
    run(90, 100);
    expect(Math.abs(behind())).toBeLessThan(2.5);

    offset += 500; // 60 ticks: jump
    expect(run(1, 16)).toBeGreaterThanOrEqual(60);

    offset -= 500; // 60 ticks the other way: no steps until the target arrives
    expect(run(20, 16)).toBe(0);
    expect(run(100, 16)).toBeGreaterThan(100);
    run(600, 16);
    expect(Math.abs(behind())).toBeLessThan(2.5);
  });
});

describe('a lobby address', () => {
  it.each([
    ['wss://lobby.example.com', 'wss://lobby.example.com:443/', 443, true],
    ['  WSS://Lobby.Example.com/  ', 'wss://lobby.example.com:443/', 443, true],
    ['wss://lobby.example.com:8443', 'wss://lobby.example.com:8443/', 8443, true],
    ['wss://[2001:db8::1]:8443/', 'wss://[2001:db8::1]:8443/', 8443, true],
    ['ws://192.168.1.20', 'ws://192.168.1.20:24565/', DEFAULT_PORT, false],
    ['ws://127.0.0.1:5000/', 'ws://127.0.0.1:5000/', 5000, false],
    ['192.168.1.20', 'ws://192.168.1.20:24565/', DEFAULT_PORT, false],
    ['lobby.example.com:9000', 'ws://lobby.example.com:9000/', 9000, false],
    ['2001:db8::1', 'ws://[2001:db8::1]:24565/', DEFAULT_PORT, false],
  ] as const)('%j is read', (raw, url, port, secure) => {
    const read = parseLobbyAddress(raw)!;
    expect([read.url, read.port, read.secure]).toEqual([url, port, secure]);
    expect(canonicalServerUrl(read.url)).not.toBeNull();
  });

  it.each([
    '', '   ', 'wss://', 'ws:///', 'http://lobby.example.com', 'https://lobby.example.com', 'ftp://a',
    'wss://lobby.example.com/path', 'wss://lobby.example.com//', 'wss://lobby.example.com?x=1',
    'wss://lobby.example.com#a', 'wss://user@lobby.example.com', 'wss://a b', 'wss://lobby.example.com:0',
    'wss://lobby.example.com:99999', 'lobby.example.com/', '//lobby.example.com', 'wss:lobby.example.com',
    'wss://127.1', `wss://${'a'.repeat(300)}`,
  ])('%j is refused', (raw) => {
    expect(parseLobbyAddress(raw)).toBeNull();
  });

  it('leaves a friend’s address as it was: no scheme, and port 24565', () => {
    expect(parseAddress('192.168.1.20'))
      .toEqual({ url: 'ws://192.168.1.20:24565/', host: '192.168.1.20', port: 24565 });
    for (const raw of ['ws://192.168.1.20', 'wss://192.168.1.20', '192.168.1.20/']) expect(parseAddress(raw)).toBeNull();
  });
});

describe('at a lobby server', () => {
  const LOBBY_URL = 'wss://lobby.example/';
  const quick = (r: Rig): FakeSocket => {
    r.session.connect({ url: LOBBY_URL, name: 'Ada', code: '', hostKey: '', lobby: true });
    r.socket().open();
    return r.socket();
  };
  const matchedLobby = (phase: LobbyInfo['phase'] = 'lobby', rev = 1): LobbyInfo =>
    ({ ...lobbyInfo(phase, rev), match: { startsIn: 0, waitLeft: 0 } });
  const admit = (r: Rig): FakeSocket => {
    const s = quick(r);
    s.say(welcome({ lobby: matchedLobby() }));
    return s;
  };

  it('says hello with no join code and no host key', () => {
    const s = quick(rig());
    expect(s.url).toBe(LOBBY_URL);
    expect(s.of('hello')[0]).toMatchObject({ code: '', hostKey: '', name: 'Ada' });
    expect(s.invalid).toEqual([]);
  });

  it.each(['code', 'full', 'blocked', 'bad'] as const)('words a "%s" refusal for a lobby', (why) => {
    const r = rig();
    quick(r).say({ t: 'reject', why, proto: 0, build: '' });
    expect(r.log.ended).toEqual([['rejected', LOBBY_TEXT[why]]]);
  });

  it('gives both builds when they differ, and says nothing of a zip or a host', () => {
    const r = rig();
    quick(r).say({ t: 'reject', why: 'version', proto: 9, build: 'theirs-9' });
    const [, message] = r.log.ended[0]!;
    for (const part of ['lobby server', 'theirs-9', 'protocol 9', 'mine-123', `protocol ${PROTOCOL}`]) {
      expect(message).toContain(part);
    }
    expect(message).not.toMatch(/zip|host/i);
  });

  it('says the lobby server could not be reached, without a friend’s firewall or router', () => {
    const r = rig();
    quick(r).drop();
    expect(r.log.ended).toEqual([['unreachable', LOBBY_TEXT.unreachable]]);
    expect(LOBBY_TEXT.unreachable).toContain('wss://');
    for (const text of Object.values(LOBBY_TEXT)) expect(text).not.toMatch(/zip|firewall|forward|the host\b/i);
  });

  it.each([
    ['a close for a full server', (s: FakeSocket) => s.drop(CLOSE.full), LOBBY_TEXT.full],
    ['a shutdown notice', (s: FakeSocket) => s.say({ t: 'notice', code: 'shutdown' }), LOBBY_TEXT.shutdown],
    ['bad data', (s: FakeSocket) => s.raw('nonsense'), LOBBY_TEXT.protocol],
    ['being left out', (s: FakeSocket) => s.say({ t: 'notice', code: 'idle' }), TEXT.idle],
  ] as const)('words %s for a lobby', (_name, act, message) => {
    const r = rig();
    act(admit(r));
    expect(r.log.ended[0]![1]).toBe(message);
    expect(r.session.phase).toBe('idle');
  });

  it('says it lost the lobby server after a minute', () => {
    const r = rig();
    admit(r).drop();
    r.time.advance(60_000);
    expect(r.log.ended).toEqual([['lost', LOBBY_TEXT.lost]]);
  });

  it('words an address it cannot use for a lobby', () => {
    const r = rig();
    r.session.connect({ url: 'http://nope/', name: 'Ada', code: '', hostKey: '', lobby: true });
    expect(r.log.ended).toEqual([['unreachable', LOBBY_TEXT.badAddress]]);
  });

  it('keeps a private host’s words for a private match', () => {
    const r = rig();
    r.connect().say({ t: 'reject', why: 'full', proto: 0, build: '' });
    expect(r.log.ended).toEqual([['rejected', TEXT.full]]);
  });

  it('goes back to the room after the results with nothing to explain', () => {
    const r = rig();
    const s = admit(r);
    sync(r);
    s.say({ t: 'load', setup: raceSetup() });
    r.session.attach(new FakePeer());
    s.say({ t: 'results', raceId: RACE, rows: [] });
    s.say({ t: 'lobby', lobby: matchedLobby('lobby', 3) });
    expect([r.session.phase, r.log.aborted]).toEqual(['lobby', ['']]);
  });

  it('says a race was stopped, in a room rather than a lobby, and that the server lost a boat', () => {
    const stopped = rig();
    const a = admit(stopped);
    a.say({ t: 'load', setup: raceSetup() });
    a.say({ t: 'notice', code: 'aborted' });
    expect(stopped.log.aborted).toEqual([LOBBY_TEXT.aborted]);
    const retired = rig();
    const b = admit(retired);
    b.say({ t: 'load', setup: raceSetup() });
    b.say({ t: 'retire', raceId: RACE, slot: MY_SLOT, why: 'timeout' });
    expect(retired.log.aborted).toEqual([LOBBY_TEXT.timeout]);
  });
});
