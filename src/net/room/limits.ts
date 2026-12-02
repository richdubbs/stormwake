/**
 * The host's limits and the small pure helpers that enforce them: rate buckets, sliding windows, the failed-login
 * table, the connection gate, ping/pong accounting, secrets and address keys.
 *
 * Pure TypeScript with an injected clock (milliseconds) and no node: imports, so the room and the Node shell share one
 * implementation and tests drive it directly. Every collection here is bounded.
 */
import { CODE_ALPHABET, CODE_LENGTH } from '../protocol/constants';

// ───────────────────────── rates ─────────────────────────

/** [per second, burst] */
export type Rate = readonly [perSecond: number, burst: number];

/**
 * Per player, whichever socket it uses (one that has not logged in has its own). Excess is dropped, and too many drops
 * on one connection close it.
 *
 * The bursts have to hold what an honest player's TCP stack delivers at once after a network hiccup: everything sent
 * while it lasted, for as long as the server tolerates silence (a ping every 2 s, cut off 10 s after the last answer),
 * at 60 states a second. With smaller ones a 7 to 9 s Wi-Fi stall dropped whatever came last, a finish included, and
 * the player was shown a finish that the results recorded as DNF; a slightly longer stall closed them for flooding.
 */
export const CONNECTION_RATES = {
  all: [150, 1200],
  bytes: [24 * 1024, 96 * 1024],
  state: [90, 900],
  fx: [40, 80], // charged per effect record, not per packet: one packet holds up to 16
  claim: [20, 70],
  contact: [4, 8], // smash plus bump
  json: [10, 30],
} as const satisfies Record<string, Rate>;

/** More than 300 drops within 3 s closes the connection. */
export const DROP_LIMIT = 300;
export const DROP_WINDOW_MS = 3000;

/**
 * What all of one outside address's connections to a public lobby may send together, besides each one's own limits. It
 * is sized for the six players an address may seat. Six boats send 30 states a second each (more than four humans race)
 * and at most 40 effects, so honest play stays under 450 messages a second, where six connections at their own limits
 * could send 900. The burst is six players' bursts: a network stall delivers everyone's queue at once.
 */
export const ADDRESS_RATES = {
  all: [600, 6 * CONNECTION_RATES.all[1]],
  bytes: [64 * 1024, 6 * CONNECTION_RATES.bytes[1]],
} as const satisfies Record<string, Rate>;

export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(private readonly rate: Rate, now: number) {
    this.tokens = rate[1];
    this.at = now;
  }

  private refill(now: number): void {
    if (now > this.at) {
      this.tokens = Math.min(this.rate[1], this.tokens + ((now - this.at) / 1000) * this.rate[0]);
      this.at = now;
    }
  }

  /** Takes `n` tokens if all of them are there; otherwise takes nothing. */
  take(now: number, n = 1): boolean {
    this.refill(now);
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }

  /** Takes as many of `n` whole tokens as there are, and returns how many that was. */
  takeUpTo(now: number, n: number): number {
    this.refill(now);
    const taken = Math.max(0, Math.min(n, Math.floor(this.tokens)));
    this.tokens -= taken;
    return taken;
  }
}

/** Fixed memory: the times of the last `limit` events. */
export class SlidingWindow {
  private readonly times: Float64Array;
  private count = 0;

  constructor(limit: number, private readonly windowMs: number) {
    this.times = new Float64Array(limit);
  }

  /** Records an event. True when it is at least the `limit`-th within the window. */
  hit(now: number): boolean {
    const size = this.times.length;
    this.times[this.count % size] = now;
    this.count++;
    return this.count >= size && now - this.times[this.count % size]! <= this.windowMs;
  }
}

/**
 * One step of a leaky bucket. The result is how far recent use runs ahead of `perSecond`. Keeping it at or below a
 * slack bounds the total over ANY window to perSecond * window + slack: the slack is spent once, not once per event.
 */
export const leak = (excess: number, cost: number, perSecond: number, seconds: number): number =>
  Math.max(0, excess + cost - perSecond * seconds);

// ───────────────────────── failed logins ─────────────────────────

export const FAILURES_TO_BLOCK = 5;
export const FAILURE_WINDOW_MS = 60_000;
export const BLOCK_MS = 600_000;
export const FAILURE_TABLE_MAX = 512;
/**
 * Shared by every address the table is not tracking while more addresses are failing than it can hold. It bounds the
 * total guess rate (each address it admits then has its own 5 guesses, so about 25 a second, at which a random
 * 40-bit code takes over a thousand years). The price: during such an attack, someone new with the right code may
 * have to try again.
 */
export const OVERFLOW_ATTEMPTS: Rate = [5, 20];

interface FailureEntry { times: number[]; blockedUntil: number }

/**
 * Blocks an address after repeated failed logins. A live block is never evicted. Once more addresses are failing than
 * the table holds (an entry that still matters had to go, or none could), addresses it is not tracking share one small
 * allowance of attempts, so rotating addresses cannot reset their counts or guess any faster. Strong secrets (the
 * host key, resume tokens) are checked by the room without asking this table for that allowance.
 */
export class FailureTable {
  /** In least-recently-failed order: a Map keeps insertion order. */
  private readonly entries = new Map<string, FailureEntry>();
  private pressureUntil = -Infinity;
  private overflow: TokenBucket | null = null;

  constructor(private readonly capacity = FAILURE_TABLE_MAX) {}

  get size(): number { return this.entries.size; }

  isBlocked(key: string, now: number): boolean {
    const entry = this.entries.get(key);
    return entry !== undefined && now < entry.blockedUntil;
  }

  /** False: refuse this guess without looking at it. Call once per join-code attempt. */
  mayAttempt(key: string, now: number): boolean {
    if (this.isBlocked(key, now)) return false;
    if (this.entries.has(key) || now >= this.pressureUntil) return true;
    this.overflow ??= new TokenBucket(OVERFLOW_ATTEMPTS, now);
    return this.overflow.take(now);
  }

  /** Records a failed login. True when it starts a block. */
  fail(key: string, now: number): boolean {
    let entry = this.entries.get(key);
    if (entry) this.entries.delete(key);
    else {
      if (this.entries.size >= this.capacity && !this.evict(now)) return false;
      entry = { times: [], blockedUntil: -Infinity };
    }
    this.entries.set(key, entry);
    entry.times = entry.times.filter((t) => now - t < FAILURE_WINDOW_MS);
    entry.times.push(now);
    if (entry.times.length < FAILURES_TO_BLOCK) return false;
    entry.times = [];
    entry.blockedUntil = now + BLOCK_MS;
    return true;
  }

  /** Drops the stalest entry that is not an active block. False when every entry is one. */
  private evict(now: number): boolean {
    for (const [key, entry] of this.entries) {
      if (now < entry.blockedUntil) continue;
      const last = entry.times[entry.times.length - 1];
      if (last !== undefined && now - last < FAILURE_WINDOW_MS) this.pressureUntil = now + FAILURE_WINDOW_MS;
      this.entries.delete(key);
      return true;
    }
    this.pressureUntil = now + FAILURE_WINDOW_MS;
    return false;
  }
}

// ───────────────────────── secrets ─────────────────────────

/** Compares in time that depends only on the lengths. Strings of different lengths are unequal. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

export type RandomFill = (out: Uint8Array) => void;

export function randomHex(random: RandomFill, bytes: number): string {
  const out = new Uint8Array(bytes);
  random(out);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomUint32(random: RandomFill): number {
  const out = new Uint8Array(4);
  random(out);
  return ((out[0]! | (out[1]! << 8) | (out[2]! << 16) | (out[3]! << 24)) >>> 0);
}

/** Words a person might type as a join code, after normalizeCode's substitutions (O is 0; I and L are 1). */
const COMMON_CODES: readonly string[] = ['PASSW0RD', 'ST0RMWAK', 'QWERTY12', '1ETME1N1', 'ABCD1234', 'ASDFGHJK', '1Q2W3E4R'];

/** Why a canonical join code is too easy to guess, or null when it is acceptable. */
export function weakCodeReason(code: string): string | null {
  if (code.length !== CODE_LENGTH || [...code].some((ch) => !CODE_ALPHABET.includes(ch))) {
    return `is not ${CODE_LENGTH} characters of the code alphabet`;
  }
  if (new Set(code).size < 5) return 'uses fewer than 5 different characters';
  let steps = 0;
  for (let i = 1; i < code.length; i++) {
    if (Math.abs(CODE_ALPHABET.indexOf(code[i]!) - CODE_ALPHABET.indexOf(code[i - 1]!)) === 1) steps++;
  }
  if (steps >= 5) return 'is mostly a run such as 12345678 or ABCDEFGH';
  for (let period = 1; period <= 4; period++) {
    if ([...code].every((ch, i) => ch === code[i % period])) return 'repeats a short pattern';
  }
  if (/^(19|20)\d{6}$/.test(code)) return 'looks like a date';
  if (COMMON_CODES.includes(code)) return 'is a common word or keyboard pattern';
  return null;
}

/** A fresh join code from a cryptographic source: 5 bits a character, so 40 bits. */
export function randomCode(random: RandomFill): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  for (let attempt = 0; attempt < 64; attempt++) {
    random(bytes);
    // The alphabet has 32 characters, so the low 5 bits of a uniform byte pick one without bias.
    const code = Array.from(bytes, (b) => CODE_ALPHABET[b & 31]!).join('');
    if (weakCodeReason(code) === null) return code;
  }
  throw new Error('the random source keeps producing weak join codes');
}

export function weakHostKeyReason(key: string): string | null {
  if (!/^[0-9a-f]{32}$/i.test(key)) return 'must be 32 hex characters';
  return new Set(key.toLowerCase()).size < 8 ? 'is too repetitive to be a secret' : null;
}

// ───────────────────────── addresses ─────────────────────────

/** Every loopback connection shares one key: it is one machine, and anything forwarding to it looks the same. */
export const LOOPBACK_KEY = 'loopback';
/** Connections that reach the loopback interface but were addressed to some other name: a tunnel or forwarder. */
export const FORWARDED_KEY = 'forwarded';

function parseIPv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    out.push(Number(part));
  }
  return out;
}

/** The eight 16-bit groups of an IPv6 address, or null. */
function parseIPv6(text: string): number[] | null {
  if (text.length > 45 || !text.includes(':')) return null;
  let body = text;
  const lastColon = body.lastIndexOf(':');
  if (body.indexOf('.', lastColon) >= 0) { // a trailing dotted quad stands for the last two groups
    const v4 = parseIPv4(body.slice(lastColon + 1));
    if (!v4) return null;
    const high = ((v4[0]! << 8) | v4[1]!).toString(16);
    const low = ((v4[2]! << 8) | v4[3]!).toString(16);
    body = `${body.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = body.split('::');
  if (halves.length > 2) return null;
  const read = (half: string): number[] | null => {
    if (half === '') return [];
    const groups = half.split(':');
    return groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => parseInt(g, 16)) : null;
  };
  const head = read(halves[0]!);
  const tail = halves.length === 2 ? read(halves[1]!) : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  return [...head, ...new Array<number>(halves.length === 2 ? missing : 0).fill(0), ...tail];
}

/**
 * The key connections are counted and blocked under: an IPv4 address, or an IPv6 /64 (one host can use any address
 * in its /64). ::ffff:a.b.c.d is the IPv4 address a.b.c.d. Null for anything that is not an address.
 */
export function classifyAddress(address: string): { key: string; loopback: boolean } | null {
  const text = address.split('%')[0]!;
  let v4 = parseIPv4(text);
  if (!v4) {
    const g = parseIPv6(text);
    if (!g) return null;
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      v4 = [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255];
    } else {
      if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return { key: LOOPBACK_KEY, loopback: true };
      return { key: `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`, loopback: false };
    }
  }
  return v4[0] === 127 ? { key: LOOPBACK_KEY, loopback: true } : { key: v4.join('.'), loopback: false };
}

/**
 * The player behind a reverse proxy, from its X-Forwarded-For header: the LAST entry, which that proxy wrote. Any before
 * it came with the request, so the player may have written them. Call this only for a proxy that is trusted. Null when
 * the last entry is not a plain address.
 */
export function forwardedClient(header: string | undefined): { key: string; loopback: boolean } | null {
  return header === undefined ? null : classifyAddress(header.slice(header.lastIndexOf(',') + 1).trim());
}

/**
 * Whether the HTTP Host header names this machine. The host's own browser connects to localhost. Someone coming
 * through a TCP forwarder or tunnel typed the forwarder's address, and their browser sends that instead. It is not
 * proof (a hand-written client can send anything), so loopback powers still need the host key.
 */
export function isLocalHostHeader(header: string | undefined): boolean {
  return typeof header === 'string' && /^(localhost\.?|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i.test(header);
}

// ───────────────────────── connection gate ─────────────────────────

export type PeerKind = 'loopback' | 'forwarded' | 'remote';

export interface GateEntry {
  readonly id: number;
  readonly since: number;
  key: string;
  kind: PeerKind;
  /** raw: TCP only. upgraded: a WebSocket that has not logged in. authenticated: a player. */
  stage: 'raw' | 'upgraded' | 'authenticated';
}

export interface GateLimits {
  socketsPerKey: Record<PeerKind, number>;
  pendingPerKey: Record<PeerKind, number>;
  /** Not-yet-logged-in sockets from outside this machine (remote and forwarded together). */
  pendingOutside: number;
  /** Reserved for this machine: connections from outside can never use or evict these places. */
  pendingLoopback: number;
  socketsOutside: number;
}

export const GATE_LIMITS: GateLimits = {
  socketsPerKey: { loopback: 12, forwarded: 12, remote: 4 },
  pendingPerKey: { loopback: 8, forwarded: 4, remote: 2 },
  // The spec's 8 let 10 addresses keep every newcomer out. A pending socket costs a few KB, and pushing a newcomer
  // out now takes this many newer connections within the second or so it needs to log in.
  pendingOutside: 24,
  pendingLoopback: 8,
  socketsOutside: 48,
};

/**
 * The gate of a public lobby of `maxRooms` rooms. One outside address may hold more sockets than at a private server
 * (six seats and two logging in), and there is room for every seat. With a trusted reverse proxy every connection starts
 * as this PC's, and moves to the player's own address once the upgrade request names it, so this PC's share is larger.
 */
export function lobbyGateLimits(maxRooms: number, trustProxy: boolean): GateLimits {
  return {
    socketsPerKey: { loopback: trustProxy ? 40 : 12, forwarded: 12, remote: 8 },
    pendingPerKey: { loopback: trustProxy ? 32 : 8, forwarded: 4, remote: 3 },
    pendingOutside: 24,
    pendingLoopback: trustProxy ? 32 : 8,
    socketsOutside: maxRooms * 12 + 24,
  };
}

/** A browser sends its upgrade request as soon as TCP connects: after this long, a bare TCP socket is just idling. */
export const RAW_GRACE_MS = 1500;

/**
 * Decides which TCP sockets may stay, counting from the moment of accept. When a limit is reached it prefers to
 * evict a socket that has not logged in over refusing the newcomer. The victim comes from the address holding the
 * most pending sockets, so a few addresses reconnecting quickly push out each other and not a friend's one pending
 * hello. Among equals, a socket that has stayed bare TCP past its grace goes first, then the oldest. A newcomer that
 * has simply not had time to upgrade is NOT preferred: if it were, an attacker keeping upgraded sockets waiting
 * would push out every newcomer with its next connection.
 */
export class ConnectionGate {
  private readonly entries = new Set<GateEntry>();
  private nextId = 1;

  constructor(private readonly limits: GateLimits = GATE_LIMITS) {}

  get size(): number { return this.entries.size; }
  list(): GateEntry[] { return [...this.entries]; }
  has(entry: GateEntry): boolean { return this.entries.has(entry); }

  /** `entry` is null when the socket must be refused. Every entry in `evicted` is already removed: destroy it. */
  admit(key: string, kind: PeerKind, now: number): { entry: GateEntry | null; evicted: GateEntry[] } {
    const evicted: GateEntry[] = [];
    if (!this.makeRoom(key, kind, now, evicted)) return { entry: null, evicted };
    const entry: GateEntry = { id: this.nextId++, since: now, key, kind, stage: 'raw' };
    this.entries.add(entry);
    return { entry, evicted };
  }

  /** The Host header showed that a loopback socket is really a forwarder: it moves under the outside limits. */
  reclassify(entry: GateEntry, key: string, kind: PeerKind, now: number): { ok: boolean; evicted: GateEntry[] } {
    const evicted: GateEntry[] = [];
    if (!this.entries.delete(entry)) return { ok: false, evicted };
    if (!this.makeRoom(key, kind, now, evicted)) return { ok: false, evicted };
    entry.key = key;
    entry.kind = kind;
    this.entries.add(entry);
    return { ok: true, evicted };
  }

  upgraded(entry: GateEntry): void { if (entry.stage === 'raw') entry.stage = 'upgraded'; }
  authenticated(entry: GateEntry): void { entry.stage = 'authenticated'; }
  release(entry: GateEntry): void { this.entries.delete(entry); }

  private makeRoom(key: string, kind: PeerKind, now: number, evicted: GateEntry[]): boolean {
    const loopback = kind === 'loopback';
    const sameKey = (e: GateEntry): boolean => e.key === key;
    const samePool = (e: GateEntry): boolean => (e.kind === 'loopback') === loopback;
    const count = (match: (e: GateEntry) => boolean): number => this.list().filter(match).length;
    const evict = (match: (e: GateEntry) => boolean): boolean => {
      const victim = this.victim(match, now);
      if (!victim) return false;
      this.entries.delete(victim);
      evicted.push(victim);
      return true;
    };
    const pending = (e: GateEntry): boolean => e.stage !== 'authenticated';

    while (count(sameKey) >= this.limits.socketsPerKey[kind]) if (!evict(sameKey)) return false;
    while (count((e) => sameKey(e) && pending(e)) >= this.limits.pendingPerKey[kind]) {
      if (!evict(sameKey)) return false;
    }
    const poolLimit = loopback ? this.limits.pendingLoopback : this.limits.pendingOutside;
    while (count((e) => samePool(e) && pending(e)) >= poolLimit) if (!evict(samePool)) return false;
    if (!loopback) {
      while (count(samePool) >= this.limits.socketsOutside) if (!evict(samePool)) return false;
    }
    return true;
  }

  /** The pending socket among those matching that should go first, if any. */
  private victim(match: (e: GateEntry) => boolean, now: number): GateEntry | null {
    const candidates = this.list().filter((e) => e.stage !== 'authenticated' && match(e));
    const held = new Map<string, number>();
    for (const e of candidates) held.set(e.key, (held.get(e.key) ?? 0) + 1);
    const rank = (e: GateEntry): number => (e.stage === 'raw' && now - e.since >= RAW_GRACE_MS ? 0 : 1);
    candidates.sort((a, b) => held.get(b.key)! - held.get(a.key)! || rank(a) - rank(b) || a.id - b.id);
    return candidates[0] ?? null;
  }
}

/**
 * New connections one outside address may open. A browser opens one per attempt and a reconnecting one waits between
 * attempts. Without this, a few addresses reconnecting as fast as they can push every newcomer out of the pending pool.
 */
export const ARRIVAL_RATE: Rate = [2, 12];
export const ARRIVALS_TRACKED = 1024;

/** A rate per address, in bounded memory. The address seen longest ago is forgotten first. */
export class ArrivalLimiter {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(private readonly rate: Rate = ARRIVAL_RATE, private readonly capacity = ARRIVALS_TRACKED) {}

  get size(): number { return this.buckets.size; }

  /** False: this address is opening connections too fast. */
  allow(key: string, now: number): boolean {
    let bucket = this.buckets.get(key);
    if (bucket) this.buckets.delete(key);
    else {
      if (this.buckets.size >= this.capacity) this.buckets.delete(this.buckets.keys().next().value!);
      bucket = new TokenBucket(this.rate, now);
    }
    this.buckets.set(key, bucket);
    return bucket.take(now);
  }
}

/** The two buckets one address's connections draw on together (ADDRESS_RATES). */
export interface SharedAllowance {
  readonly all: TokenBucket;
  readonly bytes: TokenBucket;
}

/**
 * One SharedAllowance per address, in bounded memory. It is kept when the address's connections close, so that
 * reconnecting buys no new burst. The address that asked longest ago is forgotten first.
 */
export class AddressAllowances {
  private readonly table = new Map<string, SharedAllowance>();

  constructor(private readonly capacity = ARRIVALS_TRACKED) {}

  get size(): number { return this.table.size; }

  for(key: string, now: number): SharedAllowance {
    let allowance = this.table.get(key);
    if (allowance) this.table.delete(key);
    else {
      if (this.table.size >= this.capacity) this.table.delete(this.table.keys().next().value!);
      allowance = { all: new TokenBucket(ADDRESS_RATES.all, now), bytes: new TokenBucket(ADDRESS_RATES.bytes, now) };
    }
    this.table.set(key, allowance);
    return allowance;
  }
}

// ───────────────────────── WebSocket control frames ─────────────────────────

/** Browsers send no pings, and pong only when pinged, so the allowance for anything else is small. */
export const CONTROL_RATE: Rate = [1, 8];
const PINGS_REMEMBERED = 8;

/** Accounts for one socket's ping and pong frames, which the message limits never see. */
export class ControlMeter {
  private readonly unanswered: number[] = [];
  private readonly unsolicited: TokenBucket;
  private sequence = 0;
  /** When the peer last answered one of our pings (or connected). */
  lastAnswerAt: number;

  constructor(now: number) {
    this.unsolicited = new TokenBucket(CONTROL_RATE, now);
    this.lastAnswerAt = now;
  }

  /** The number to put in the next ping we send. */
  nextPing(): number {
    this.unanswered.push(++this.sequence);
    if (this.unanswered.length > PINGS_REMEMBERED) this.unanswered.shift();
    return this.sequence;
  }

  /** A pong answering one of our pings is free, once. False: the peer is over its allowance. */
  pong(sequence: number | null, now: number): boolean {
    const at = sequence === null ? -1 : this.unanswered.indexOf(sequence);
    if (at < 0) return this.unsolicited.take(now);
    this.unanswered.splice(0, at + 1);
    this.lastAnswerAt = now;
    return true;
  }

  /** False: the peer is over its allowance. */
  ping(now: number): boolean {
    return this.unsolicited.take(now);
  }
}
