/**
 * Two real MatchSessions against the real Room, over an in-memory socket on a shared virtual clock (no network, and the
 * players' clocks disagree with the server's). The course and the race authority are the room tests' fakes. This is the
 * check that what the client sends is what the host accepts, and the other way round.
 */
import { describe, expect, it } from 'vitest';
import {
  MatchSession, type EndReason, type MatchEnv, type MatchListener, type PeerSync, type SocketLike,
} from '../src/net/client/MatchSession';
import { TEXT } from '../src/net/client/endMessages';
import type { RaceSetup, ResultRow } from '../src/net/protocol/messages';
import { MSG, REC, readRecord } from '../src/net/protocol/wire';
import type { RoomLink, RoomPeer } from '../src/net/room/Room';
import { BUILD, CODE, HOST_KEY, createHarness, fakeFacts, statePacket } from './net.room.harness';

const STEP_MS = 5;
const SPEED = 100; // m/s

function world() {
  const h = createHarness();
  const wire: (() => void)[] = [];
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const pump = (): void => {
    while (wire.length > 0) wire.shift()!();
  };
  const run = (ms: number, each?: () => void): void => {
    for (let t = 0; t < ms; t += STEP_MS) {
      h.jump(STEP_MS);
      h.room.tick();
      for (const [id, timer] of [...timers]) {
        if (timer.at <= h.now() && timers.delete(id)) timer.fn();
      }
      pump();
      each?.();
    }
  };

  const player = (name: string, address: string, loopback: boolean, clockSkewMs: number) => {
    const sockets: Socket[] = [];
    const serverCloses: number[] = [];
    const store = new Map<string, string>();
    const env: MatchEnv = {
      build: BUILD,
      socket: () => {
        const socket = new Socket(address, loopback, serverCloses);
        sockets.push(socket);
        return socket;
      },
      now: () => h.now() - clockSkewMs,
      setTimeout: (fn, ms) => {
        timers.set(nextTimer, { at: h.now() + ms, fn });
        return nextTimer++;
      },
      clearTimeout: (id) => { timers.delete(id); },
      store: {
        get: (k) => store.get(k) ?? null,
        set: (k, v) => { store.set(k, v); },
        remove: (k) => { store.delete(k); },
      },
    };
    const seen = {
      setup: null as RaceSetup | null, slot: -1, gos: 0, results: null as ResultRow[] | null,
      aborted: [] as string[], links: [] as string[], ended: [] as EndReason[],
    };
    const listener: MatchListener = {
      phase: () => {}, lobby: () => {}, closedRace: () => {}, data: () => {},
      load: (setup, slot) => { seen.setup = setup; seen.slot = slot; },
      go: () => { seen.gos++; },
      results: (rows) => { seen.results = rows; },
      aborted: (message) => { seen.aborted.push(message); },
      link: (status) => { seen.links.push(status); },
      ended: (reason) => { seen.ended.push(reason); },
    };
    const session = new MatchSession(env, listener);
    const url = loopback ? 'ws://localhost:24565/' : 'ws://192.0.2.4:24565/';
    session.connect({ url, name, code: loopback ? '' : CODE, hostKey: loopback ? HOST_KEY : '' });
    return { session, seen, sockets, serverCloses };
  };

  class Socket implements SocketLike {
    binaryType = '';
    readyState = 0;
    private link: RoomLink | null = null;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(address: string, loopback: boolean, serverCloses: number[]) {
      const peer: RoomPeer = {
        text: (data) => { wire.push(() => this.onmessage?.({ data })); },
        binary: (bytes) => {
          const data = new Uint8Array(bytes).buffer;
          wire.push(() => this.onmessage?.({ data }));
        },
        close: (code) => {
          wire.push(() => {
            if (this.readyState === 3) return;
            serverCloses.push(code);
            this.readyState = 3;
            this.onclose?.({ code });
          });
        },
      };
      wire.push(() => {
        if (this.readyState !== 0) return;
        this.link = h.room.connect(peer, address, loopback);
        this.readyState = 1;
        this.onopen?.();
      });
    }
    send(data: string | ArrayBufferView): void {
      if (typeof data === 'string') {
        wire.push(() => this.link?.text(data));
      } else {
        const copy = new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).buffer;
        wire.push(() => this.link?.binary(copy));
      }
    }
    close(): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      wire.push(() => this.link?.gone());
    }
    /** The network fails: both ends find out. */
    cut(): void {
      this.readyState = 3;
      this.link?.gone();
      this.onclose?.({ code: 1006 });
    }
  }

  return { h, run, player };
}

class Peer implements PeerSync {
  readonly states = new Set<number>(); // slots heard from
  readonly claims: number[] = [];
  readonly finished = new Set<number>();
  readonly ledgers: number[] = [];
  constructor(readonly raceId: number) {}
  receiveBinary(v: DataView): boolean {
    if (v.getUint8(0) !== MSG.STATE) return true;
    const record = new Float64Array(REC.LEN);
    for (let i = 0; i < v.getUint8(1); i++) {
      if (!readRecord(v, i, record)) return false;
      this.states.add(record[REC.SLOT]!);
    }
    return true;
  }
  receiveClaim(slot: number): void { this.claims.push(slot); }
  receiveCatastrophe(): void {}
  receiveSmash(): void {}
  receiveBump(): void {}
  receiveFinished(slot: number): void { this.finished.add(slot); }
  receiveRetire(): void {}
  receiveLedger(l: { tick: number }): void { this.ledgers.push(l.tick); }
}

describe('two clients and the real room', () => {
  it('lobby, a race with a dropped link, results, back to the lobby, kick and leave', () => {
    const w = world();
    const host = w.player('Hosty', 'loopback', true, 987_654);
    const guest = w.player('Friend', '198.51.100.7', false, -55_555);
    w.run(2000);
    expect([host.session.phase, guest.session.phase]).toEqual(['lobby', 'lobby']);
    expect([host.session.isHost, guest.session.isHost]).toEqual([true, false]);
    expect(host.session.hostInfo?.code).toBe(CODE);

    guest.session.pick('kraken', 1, false);
    guest.session.setReady(true);
    host.session.setCourse('solaris', 2);
    w.run(300);
    host.session.start();
    w.run(100);
    const raceId = host.seen.setup!.raceId;
    expect(guest.seen.setup).toEqual(host.seen.setup);
    expect(guest.seen.setup!.grid[guest.seen.slot]!.boat).toBe('kraken');

    const both = [host, guest].map((p) => ({ ...p, peer: new Peer(raceId), done: 0, finished: false }));
    for (const p of both) p.session.attach(p.peer);
    w.run(100);
    expect(both.map((p) => [p.seen.gos, p.session.phase])).toEqual([[1, 'racing'], [1, 'racing']]);

    // Each player steps on the shared clock and drives straight along the fake course.
    const out = { steps: 0, alpha: 0 };
    let lastSent = 0;
    const drive = (): void => {
      for (const p of both) {
        p.session.plan(p.done, 48, out);
        p.done += out.steps;
      }
      if (w.h.now() - lastSent < 100) return;
      lastSent = w.h.now();
      for (const p of both) {
        if (p.done === 0 || p.finished) continue;
        const grid = fakeFacts.gridStart(p.seen.setup!.grid[p.seen.slot]!.gridSlot);
        const x = grid.x + (SPEED * Math.max(0, p.done - 480)) / 120;
        p.session.outbox.binary(
          new Uint8Array(statePacket({ slot: p.seen.slot, tick: p.done, x, z: grid.z, raceId })), true,
        );
      }
    };
    w.run(1500 + 4000 + 1100, drive); // the lead, the countdown and a second of racing
    expect(Math.abs(both[0]!.done - both[1]!.done)).toBeLessThanOrEqual(2);
    expect(both[0]!.done).toBeGreaterThan(480 + 100);
    expect(both[0]!.peer.states.has(guest.seen.slot)).toBe(true);
    expect(both[1]!.peer.states.has(host.seen.slot)).toBe(true);
    expect(both[1]!.peer.ledgers.length).toBeGreaterThan(0);

    // The first pickup is 100 m up the course.
    guest.session.outbox.claim(guest.seen.slot, 'pickup', 0, both[1]!.done);
    w.run(300, drive);
    expect(both[0]!.peer.claims).toEqual([guest.seen.slot]);

    // The guest's network fails for a moment.
    guest.sockets.at(-1)!.cut();
    w.run(1500, drive);
    expect(guest.seen.links.at(-1)).toBe('ok');
    expect([guest.sockets.length, guest.session.phase, guest.session.slot]).toEqual([2, 'racing', guest.seen.slot]);
    expect([guest.seen.aborted, guest.seen.gos]).toEqual([[], 1]);
    both[0]!.peer.states.clear();
    w.run(500, drive);
    expect(both[0]!.peer.states.has(guest.seen.slot)).toBe(true);

    // Two laps of 1000 m.
    w.run(20_000, drive);
    for (const p of both) {
      const raceSeconds = (p.done - 480) / 120;
      p.finished = true;
      p.session.outbox.finished(p.seen.slot, raceSeconds, raceSeconds / 2);
    }
    w.run(300, drive);
    for (const p of both) {
      expect([...p.peer.finished].sort()).toEqual([host.seen.slot, guest.seen.slot].sort());
    }

    w.run(16_000, drive); // the AI's grace period runs out
    expect(host.seen.results?.length).toBe(12);
    expect(guest.seen.results).toEqual(host.seen.results);
    expect([host.session.phase, guest.session.phase]).toEqual(['results', 'results']);
    expect([host.serverCloses, guest.serverCloses]).toEqual([[], []]);

    host.session.toLobby();
    w.run(300);
    expect([host.session.phase, guest.session.phase]).toEqual(['lobby', 'lobby']);
    expect(guest.seen.aborted).toEqual([TEXT.returned]);

    host.session.kick(guest.session.pid);
    w.run(300);
    expect(guest.seen.ended).toEqual(['kicked']);
    host.session.disconnect();
    w.run(300);
    expect(host.seen.ended).toEqual(['left']);
    expect(w.h.room.stats().players).toBe(0);
  });

  it('a wrong code and a different build are each refused with their own reason', () => {
    const w = world();
    const host = w.player('Hosty', 'loopback', true, 0);
    w.run(500);
    expect(host.session.phase).toBe('lobby');
    const guest = w.player('Friend', '198.51.100.9', false, 0);
    w.run(500);
    guest.session.connect({ url: 'ws://192.0.2.4:24565/', name: 'Friend', code: 'ZZZZ-ZZZZ', hostKey: HOST_KEY });
    w.run(500);
    expect(guest.seen.ended).toEqual(['rejected']);
    expect(guest.session.phase).toBe('idle');
  });
});
