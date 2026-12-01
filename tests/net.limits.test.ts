import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core/math';
import { normalizeCode } from '../src/net/protocol/text';
import {
  BLOCK_MS, CONTROL_RATE, ConnectionGate, ControlMeter, FAILURES_TO_BLOCK, FAILURE_TABLE_MAX, FailureTable, GATE_LIMITS,
  OVERFLOW_ATTEMPTS, RAW_GRACE_MS, SlidingWindow, TokenBucket, classifyAddress, constantTimeEqual, isLocalHostHeader, leak, randomCode, randomHex, weakCodeReason,
  weakHostKeyReason, type GateEntry, type PeerKind,
} from '../src/net/room/limits';

const random = (seed: number) => {
  const rng = createRng(seed);
  return (out: Uint8Array): void => { for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256); };
};

describe('rate helpers', () => {
  it('a token bucket allows its burst, then its rate', () => {
    const bucket = new TokenBucket([10, 30], 0);
    let taken = 0;
    for (let ms = 0; ms < 10_000; ms++) if (bucket.take(ms)) taken++;
    expect(taken).toBeGreaterThanOrEqual(128);
    expect(taken).toBeLessThanOrEqual(130);
    expect(bucket.takeUpTo(20_000, 100)).toBe(30);
    expect(bucket.takeUpTo(20_000, 100)).toBe(0);
  });

  it('a sliding window fires at the limit-th event inside the window only', () => {
    const burst = new SlidingWindow(5, 1000);
    expect([0, 1, 2, 3, 4, 5].map((t) => burst.hit(t))).toEqual([false, false, false, false, true, true]);
    const spread = new SlidingWindow(5, 1000);
    for (let i = 0; i < 100; i++) expect(spread.hit(i * 300)).toBe(false);
  });

  it('a leaky bucket bounds the total over EVERY window to rate x time plus one slack', () => {
    const rng = createRng(5);
    const accepted: [number, number][] = [];
    let excess = 0;
    let at = 0;
    for (let time = 0, i = 0; i < 4000; i++) {
      time += rng() * 0.03;
      const cost = rng() * 14; // greedy: far more than the rate allows
      const next = leak(excess, cost, 175, time - at);
      if (next > 8) continue;
      excess = next;
      at = time;
      accepted.push([time, cost]);
    }
    for (let i = 0; i < accepted.length; i += 7) {
      let sum = 0;
      for (let j = i + 1; j < accepted.length; j++) {
        sum += accepted[j]![1];
        expect(sum).toBeLessThanOrEqual(175 * (accepted[j]![0] - accepted[i]![0]) + 8 + 1e-9);
      }
    }
  });
});

describe('failed-login table', () => {
  const failTimes = (table: FailureTable, key: string, n: number, from = 0): void => {
    for (let i = 0; i < n; i++) table.fail(key, from + i);
  };

  it('blocks after 5 failures within 60 s, for 600 s', () => {
    const table = new FailureTable();
    failTimes(table, 'a', 4);
    expect(table.isBlocked('a', 10)).toBe(false);
    expect(table.fail('a', 10)).toBe(true);
    expect(table.isBlocked('a', 10 + BLOCK_MS - 1)).toBe(true);
    expect(table.mayAttempt('a', 11)).toBe(false);
    expect(table.isBlocked('a', 10 + BLOCK_MS)).toBe(false);
    for (let i = 0; i < 40; i++) expect(table.fail('slow', i * 20_000)).toBe(false);
  });

  it('never evicts an active block, however many other addresses fail', () => {
    const table = new FailureTable();
    failTimes(table, 'blocked-one', 5);
    for (let i = 0; i < 20_000; i++) table.fail(`key-${i}`, 100 + i);
    expect(table.size).toBeLessThanOrEqual(FAILURE_TABLE_MAX);
    expect(table.isBlocked('blocked-one', 30_000)).toBe(true);
  });

  it('with every place an active block, shares one small allowance among all other addresses', () => {
    const table = new FailureTable();
    for (let i = 0; i < FAILURE_TABLE_MAX; i++) failTimes(table, `b${i}`, 5);
    expect(table.fail('one-more', 10)).toBe(false); // cannot be recorded
    let allowed = 0;
    // 30 s of guesses, a fresh address every millisecond.
    for (let ms = 20; ms < 30_020; ms++) {
      if (table.mayAttempt(`new-${ms}`, ms)) {
        allowed++;
        table.fail(`new-${ms}`, ms);
      }
    }
    expect(allowed).toBeLessThanOrEqual(OVERFLOW_ATTEMPTS[1] + OVERFLOW_ATTEMPTS[0] * 30 + 1);
    expect(allowed).toBeGreaterThan(0); // it is a throttle, not a lockout
    for (let i = 0; i < FAILURE_TABLE_MAX; i++) expect(table.isBlocked(`b${i}`, 31_000)).toBe(true);
    // Once the blocks have expired, nothing is throttled any more.
    expect(table.mayAttempt('later', BLOCK_MS + 100_000)).toBe(true);
  });

  it('rotating through more addresses than the table holds does not reset counts or speed up guessing', () => {
    const table = new FailureTable();
    let allowed = 0;
    // 60 s at 10000 guesses a second, rotating over 2000 addresses, four fewer than would block each one.
    for (let i = 0; i < 600_000; i++) {
      const now = i / 10;
      const key = `rot-${i % 2000}`;
      if (table.mayAttempt(key, now)) {
        allowed++;
        table.fail(key, now);
      }
    }
    // Without the shared allowance this attacker would get all 600000. With it, only the addresses that fill the table
    // and those the allowance admits ever get their 5 guesses.
    const admitted = FAILURE_TABLE_MAX + 1 + OVERFLOW_ATTEMPTS[1] + OVERFLOW_ATTEMPTS[0] * 60;
    expect(allowed).toBeLessThanOrEqual(admitted * FAILURES_TO_BLOCK);
  });
});

describe('secrets', () => {
  it('constant-time compare checks the length first', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', 'a')).toBe(false);
    expect(constantTimeEqual('a', '')).toBe(false);
  });

  it('refuses join codes a person might guess', () => {
    for (const weak of [
      'AAAAAAAA', '00000000', '12345678', '87654321', 'ABCDEFGH', 'ABABABAB', 'ABCDABCD', 'AAAABBBB', '20261130',
      normalizeCode('password')!, normalizeCode('qwerty12')!, normalizeCode('letmein1')!, 'ST0RMWAK', 'SHORT', 'LOWERcas',
    ]) expect(weakCodeReason(weak), weak).not.toBeNull();
    expect(weakCodeReason('K7QM2XWD')).toBeNull();
  });

  it('generates canonical codes that pass its own rule', () => {
    const source = random(11);
    const seen = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      const code = randomCode(source);
      expect(normalizeCode(code)).toBe(code);
      expect(weakCodeReason(code)).toBeNull();
      seen.add(code);
    }
    expect(seen.size).toBe(3000);
    expect(() => randomCode((out) => out.fill(0))).toThrow(/weak/);
  });

  it('checks host keys and renders random hex', () => {
    expect(weakHostKeyReason('0'.repeat(32))).not.toBeNull();
    expect(weakHostKeyReason('0123')).not.toBeNull();
    expect(weakHostKeyReason('zz23456789abcdef0123456789abcdef')).not.toBeNull();
    const key = randomHex(random(2), 16);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(weakHostKeyReason(key)).toBeNull();
  });
});

describe('addresses', () => {
  it('keys IPv4 by address and IPv6 by /64, with mapped addresses treated as IPv4', () => {
    expect(classifyAddress('203.0.113.9')).toEqual({ key: '203.0.113.9', loopback: false });
    expect(classifyAddress('::ffff:203.0.113.9')).toEqual({ key: '203.0.113.9', loopback: false });
    expect(classifyAddress('::FFFF:cb00:7109')).toEqual({ key: '203.0.113.9', loopback: false });
    const a = classifyAddress('2001:db8:1:2:aaaa:bbbb:cccc:dddd')!;
    expect(a).toEqual({ key: '2001:db8:1:2::/64', loopback: false });
    expect(classifyAddress('2001:db8:1:2::1')!.key).toBe(a.key);
    expect(classifyAddress('2001:db8:1:3::1')!.key).not.toBe(a.key);
    expect(classifyAddress('fe80::1%12')!.key).toBe('fe80:0:0:0::/64');
  });

  it('knows loopback in every spelling and refuses what is not an address', () => {
    for (const text of ['127.0.0.1', '127.8.9.10', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']) {
      expect(classifyAddress(text), text).toEqual({ key: 'loopback', loopback: true });
    }
    for (const text of ['', 'localhost', '1.2.3', '1.2.3.256', ':::', '1::2::3', 'g::1', '1:2:3:4:5:6:7:8:9']) {
      expect(classifyAddress(text), text).toBeNull();
    }
  });

  it('tells the host browser from a visitor through a forwarder by the Host header', () => {
    for (const ok of ['localhost', 'localhost:24565', 'LocalHost.:24565', '127.0.0.1:24565', '[::1]:24565']) {
      expect(isLocalHostHeader(ok), ok).toBe(true);
    }
    for (const bad of [
      undefined, '', 'evil.example:24565', 'localhost.evil.example', '10.0.0.5:24565', '127.0.0.1.nip.io', 'localhost@x',
    ]) expect(isLocalHostHeader(bad), String(bad)).toBe(false);
  });
});

describe('connection gate', () => {
  const pending = (gate: ConnectionGate, match: (e: GateEntry) => boolean = () => true): number =>
    gate.list().filter((e) => e.stage !== 'authenticated' && match(e)).length;
  const admit = (gate: ConnectionGate, key: string, kind: PeerKind = 'remote') => gate.admit(key, kind, 0);

  it('keeps two pending sockets per remote address, evicting that address’s oldest', () => {
    const gate = new ConnectionGate();
    const first = admit(gate, 'a').entry!;
    const second = admit(gate, 'a').entry!;
    const third = admit(gate, 'a');
    expect(third.entry).not.toBeNull();
    expect(third.evicted).toEqual([first]);
    expect(gate.has(second)).toBe(true);
  });

  it('keeps four sockets per remote address and refuses a fifth when all four are players', () => {
    const gate = new ConnectionGate();
    for (let i = 0; i < 4; i++) gate.authenticated(admit(gate, 'nat').entry!);
    expect(admit(gate, 'nat')).toEqual({ entry: null, evicted: [] });
    expect(gate.size).toBe(4);
  });

  it('counts raw sockets from accept: many addresses with 4 sockets each cannot fill the server', () => {
    const gate = new ConnectionGate();
    for (let i = 0; i < 40; i++) expect(admit(gate, `attacker-${i % 10}`).entry).not.toBeNull();
    expect(gate.size).toBe(Math.min(GATE_LIMITS.pendingOutside, 10 * GATE_LIMITS.pendingPerKey.remote));
    for (let i = 0; i < 120; i++) expect(admit(gate, `attacker-${i % 30}`).entry).not.toBeNull();
    expect(gate.size).toBe(GATE_LIMITS.pendingOutside);
    // This machine and a guest coming back are still let in.
    expect(admit(gate, 'loopback', 'loopback').entry).not.toBeNull();
    expect(admit(gate, 'friend').entry).not.toBeNull();
    expect(pending(gate, (e) => e.kind === 'remote')).toBe(GATE_LIMITS.pendingOutside);
  });

  it('a friend’s pending hello survives four addresses reconnecting as fast as they like', () => {
    for (const upgrade of [false, true]) {
      const gate = new ConnectionGate();
      const friend = admit(gate, 'friend').entry!;
      if (upgrade) gate.upgraded(friend);
      for (let i = 0; i < 5000; i++) {
        const { entry } = admit(gate, `attacker-${i % 4}`);
        if (i % 3 === 0) gate.upgraded(entry!);
      }
      expect(gate.has(friend), `upgraded=${upgrade}`).toBe(true);
    }
  });

  it('among equals evicts a socket that stayed bare TCP past its grace before an older upgraded one', () => {
    const gate = new ConnectionGate();
    const friend = admit(gate, 'friend').entry!;
    gate.upgraded(friend);
    const idle = admit(gate, 'idle').entry!;
    for (let i = 0; gate.size < GATE_LIMITS.pendingOutside; i++) gate.upgraded(admit(gate, `other-${i}`).entry!);
    expect(gate.admit('newcomer', 'remote', RAW_GRACE_MS).evicted).toEqual([idle]);
    expect(gate.has(friend)).toBe(true);
  });

  it('reserves loopback places that outside connections can neither use nor evict', () => {
    const gate = new ConnectionGate();
    const mine = Array.from({ length: 8 }, () => admit(gate, 'loopback', 'loopback').entry!);
    for (let i = 0; i < 2000; i++) admit(gate, `flood-${i}`);
    expect(mine.every((e) => gate.has(e))).toBe(true);
    const ninth = admit(gate, 'loopback', 'loopback');
    expect(ninth.evicted).toEqual([mine[0]]);
  });

  it('bounds sockets from outside even when they log in', () => {
    const gate = new ConnectionGate();
    let refused = 0;
    for (let i = 0; i < 100; i++) {
      const { entry } = admit(gate, `player-${i}`);
      if (entry) gate.authenticated(entry);
      else refused++;
    }
    expect(gate.size).toBe(GATE_LIMITS.socketsOutside);
    expect(refused).toBe(100 - GATE_LIMITS.socketsOutside);
  });

  it('moves a forwarded connection out of the loopback reserve', () => {
    const gate = new ConnectionGate();
    const host = admit(gate, 'loopback', 'loopback').entry!;
    const forwarded: GateEntry[] = [];
    for (let i = 0; i < 30; i++) {
      const { entry } = admit(gate, 'loopback', 'loopback');
      if (gate.reclassify(entry!, 'forwarded', 'forwarded', 0).ok) forwarded.push(entry!);
    }
    expect(gate.list().filter((e) => e.kind === 'loopback')).toEqual([host]);
    expect(pending(gate, (e) => e.kind === 'forwarded')).toBe(GATE_LIMITS.pendingPerKey.forwarded);
    gate.release(host);
    expect(gate.has(host)).toBe(false);
    expect(gate.reclassify(host, 'forwarded', 'forwarded', 0).ok).toBe(false);
  });
});

describe('ping and pong accounting', () => {
  it('never charges for answering our pings, however long the connection lives', () => {
    const meter = new ControlMeter(0);
    for (let i = 0; i < 5000; i++) {
      const sequence = meter.nextPing();
      expect(meter.pong(sequence, i * 2000)).toBe(true);
    }
    expect(meter.lastAnswerAt).toBe(4999 * 2000);
  });

  it('charges unsolicited and repeated pongs and every ping, and they never prove liveness', () => {
    const meter = new ControlMeter(0);
    const sequence = meter.nextPing();
    expect(meter.pong(sequence, 1)).toBe(true);
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (meter.pong(sequence, 2)) allowed++;
    expect(allowed).toBe(CONTROL_RATE[1]);
    expect(meter.pong(null, 2)).toBe(false);
    expect(meter.ping(2)).toBe(false);
    expect(meter.lastAnswerAt).toBe(1);
  });

  it('remembers only a few unanswered pings', () => {
    const meter = new ControlMeter(0);
    const sent = Array.from({ length: 100 }, () => meter.nextPing());
    let free = 0;
    for (let i = 0; i < CONTROL_RATE[1]; i++) meter.ping(0); // spend the allowance
    for (const sequence of sent) if (meter.pong(sequence, 0)) free++;
    expect(free).toBeLessThanOrEqual(8);
  });
});
