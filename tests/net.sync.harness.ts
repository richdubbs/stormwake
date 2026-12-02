/**
 * A whole online race in one process: the real Room with the real race authority, real MatchSessions and real
 * PeerRaces driven by the autopilot, over SimLinks on a virtual clock (the players' clocks disagree with the host's).
 * No sockets.
 */
import { Autopilot } from '../src/app/Autopilot';
import { EventBus, type GameEvent } from '../src/core/EventBus';
import { FIXED_DT, createBoatInput, type PlayableTrackId } from '../src/core/types';
import {
  MatchSession, type EndReason, type FramePlan, type MatchEnv, type MatchListener, type SocketLike,
} from '../src/net/client/MatchSession';
import type { PeerOutbox } from '../src/net/contracts';
import type { RaceSetup, ResultRow } from '../src/net/protocol/messages';
import type { RoomLink, RoomPeer } from '../src/net/room/Room';
import type { CreateRaceAuthority, RaceAuthority } from '../src/net/room/authority';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { AuthorityRace } from '../src/net/sync/AuthorityRace';
import { PeerRace } from '../src/net/sync/PeerRace';
import { SimLink } from '../src/net/testing/SimLink';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { BUILD, CODE, HOST_KEY, createHarness } from './net.room.harness';

const STEP_MS = 4;
const FRAME_MS = 16;

export interface NetPlayer {
  readonly name: string;
  readonly session: MatchSession;
  peer: PeerRace | null;
  autopilot: Autopilot | null;
  slot: number;
  setup: RaceSetup | null;
  results: ResultRow[] | null;
  ended: EndReason[];
  aborted: string[];
  serverCloses: number[];
  /** The network fails: both ends find out, and no new connection gets through for `offlineMs`. */
  drop(offlineMs: number): void;
  /** Link states the match session reported. */
  links: string[];
  presented: GameEvent[];
  /** false: neutral input (the boat coasts). */
  driving: boolean;
  sent: { states: number; claims: [string, number, number][]; smashes: number; bumps: number };
  /** STATE packets sent when the results arrived: the room takes none after that. */
  statesAtResults: number;
}

/** What the sockets lead to: a Room, or anything else shaped like one, such as a lobby's Matchmaker. */
export interface NetServer {
  connect(peer: RoomPeer, addressKey: string, loopback: boolean): RoomLink;
  tick(): void;
}

export interface NetWorldOptions {
  delayMs: number;
  jitterMs?: number;
  /** A server to use instead of the private room. It runs on the world's clock and logs into h.logs. */
  server?(env: { now(): number; log(line: string): void; createAuthority: CreateRaceAuthority }): NetServer;
}

export function createNetWorld(options: NetWorldOptions) {
  const authorities: AuthorityRace[] = [];
  const received = { states: new Map<number, number>(), claims: [] as [number, string, number, number][] };
  const createAuthority: CreateRaceAuthority = ({ setup, outbox }): RaceAuthority => {
    const real = new AuthorityRace(setup, outbox);
    authorities.push(real);
    const receiveState = real.receiveState.bind(real);
    const receiveClaim = real.receiveClaim.bind(real);
    real.receiveState = (packet) => {
      const slot = packet.getUint8(4);
      received.states.set(slot, (received.states.get(slot) ?? 0) + 1);
      receiveState(packet);
    };
    real.receiveClaim = (slot, kind, index, tick) => {
      received.claims.push([slot, kind, index, tick]);
      receiveClaim(slot, kind, index, tick);
    };
    return real;
  };
  const h = createHarness({ room: { tracks: cachedTrackFacts(), createAuthority } });
  const server: NetServer = options.server?.({ now: () => h.now(), log: (line) => h.logs.push(line), createAuthority })
    ?? h.room;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const links: SimLink<() => void>[] = [];
  const players: (NetPlayer & { go: boolean })[] = [];

  const link = (): SimLink<() => void> => {
    const l = new SimLink<() => void>({ delayMs: options.delayMs, jitterMs: options.jitterMs, seed: links.length + 3 });
    links.push(l);
    return l;
  };

  class Socket implements SocketLike {
    binaryType = '';
    readyState = 0;
    private room: RoomLink | null = null;
    private readonly up = link();
    private readonly down = link();
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(address: string, loopback: boolean, serverCloses: number[], reachable: boolean) {
      if (!reachable) return;
      const peer: RoomPeer = {
        text: (data) => this.down.send(h.now(), () => this.onmessage?.({ data })),
        binary: (bytes) => {
          const data = new Uint8Array(bytes).buffer;
          this.down.send(h.now(), () => this.onmessage?.({ data }));
        },
        close: (code) => this.down.send(h.now(), () => {
          if (this.readyState === 3) return;
          serverCloses.push(code);
          this.readyState = 3;
          this.onclose?.({ code });
        }),
      };
      this.up.send(h.now(), () => {
        this.room = server.connect(peer, address, loopback);
        this.down.send(h.now(), () => {
          this.readyState = 1;
          this.onopen?.();
        });
      });
    }
    send(data: string | ArrayBufferView): void {
      if (typeof data === 'string') {
        this.up.send(h.now(), () => this.room?.text(data));
      } else {
        const copy = new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).buffer;
        this.up.send(h.now(), () => this.room?.binary(copy));
      }
    }
    close(): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.up.send(h.now(), () => this.room?.gone());
    }
    cut(): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.up.disconnect();
      this.down.disconnect();
      this.room?.gone();
      this.onclose?.({ code: 1006 });
    }
    /** No route: the attempt fails after a moment. */
    fail(): void {
      timers.set(nextTimer++, {
        at: h.now() + 20,
        fn: () => {
          if (this.readyState === 3) return;
          this.readyState = 3;
          this.onclose?.({ code: 1006 });
        },
      });
    }
  }

  const player = (name: string, host: boolean, clockSkewMs: number): NetPlayer => {
    const store = new Map<string, string>();
    const serverCloses: number[] = [];
    let current: Socket | null = null;
    let offlineUntil = 0;
    const links2: string[] = [];
    const env: MatchEnv = {
      build: BUILD,
      socket: () => {
        const reachable = h.now() >= offlineUntil;
        current = new Socket(host ? 'loopback' : '192.0.2.77', host, serverCloses, reachable);
        if (!reachable) current.fail();
        return current;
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
    const sent: NetPlayer['sent'] = { states: 0, claims: [], smashes: 0, bumps: 0 };
    let p: NetPlayer & { go: boolean };
    const listener: MatchListener = {
      phase: () => {}, lobby: () => {}, closedRace: () => {}, data: () => {},
      link: (status) => { links2.push(status); },
      load: (setup, slot) => {
        const layout = getTrackLayout(setup.track);
        const spline = new TrackSpline(layout.branches);
        const water = new WaterField(spline, TRACK_BY_ID[setup.track].waves);
        const presentation = new EventBus();
        presentation.onAny((e) => p.presented.push({ ...e }));
        const out = p.session.outbox;
        const outbox: PeerOutbox = {
          ...out,
          binary: (bytes, droppable) => {
            if (bytes[0] === 1) sent.states++;
            out.binary(bytes, droppable);
          },
          claim: (s, kind, index, tick) => {
            sent.claims.push([kind, index, tick]);
            out.claim(s, kind, index, tick);
          },
          smash: (from, to, d) => {
            sent.smashes++;
            out.smash(from, to, d);
          },
          bump: (from, to, d) => {
            sent.bumps++;
            out.bump(from, to, d);
          },
        };
        const peer = new PeerRace({
          setup, mySlot: slot, layout, spline, water, presentation, outbox, rttMs: () => p.session.rttMs,
        });
        p.peer = peer;
        p.slot = slot;
        p.setup = setup;
        p.autopilot = new Autopilot(peer.session, layout, spline);
        p.session.attach(peer);
      },
      go: () => {
        if (!p.go) p.peer?.begin();
        p.go = true;
      },
      results: (rows) => {
        p.results = rows;
        p.statesAtResults = sent.states;
      },
      aborted: (m) => { p.aborted.push(m); },
      ended: (r) => { p.ended.push(r); },
    };
    const session = new MatchSession(env, listener);
    p = {
      name, session, peer: null, autopilot: null, slot: -1, setup: null, results: null, ended: [], aborted: [],
      serverCloses, presented: [], driving: true, sent, statesAtResults: 0, go: false, links: links2,
      drop: (offlineMs) => {
        offlineUntil = h.now() + offlineMs;
        current?.cut();
      },
    };
    players.push(p);
    // Another server is a lobby: no code and no host key, only an address.
    session.connect({
      url: host ? 'ws://localhost:24565/' : 'ws://192.0.2.4:24565/', name, code: host || options.server ? '' : CODE,
      hostKey: host && !options.server ? HOST_KEY : '',
    });
    return p;
  };

  const plan: FramePlan = { steps: 0, alpha: 0 };
  const idle = createBoatInput();
  let sinceFrame = 0;
  const run = (ms: number, each?: () => void): void => {
    for (let t = 0; t < ms; t += STEP_MS) {
      h.jump(STEP_MS);
      for (const l of links) l.deliver(h.now(), (fn) => fn());
      server.tick();
      for (const [id, timer] of [...timers]) {
        if (timer.at <= h.now() && timers.delete(id)) timer.fn();
      }
      sinceFrame += STEP_MS;
      if (sinceFrame >= FRAME_MS) {
        sinceFrame -= FRAME_MS;
        for (const p of players) {
          const peer = p.peer;
          if (!peer || !p.go) continue;
          p.session.plan(peer.tick, 48, plan);
          for (let k = 0; k < plan.steps; k++) {
            const input = p.autopilot!.drive(FIXED_DT);
            peer.step(p.driving ? input : idle);
          }
          peer.flush();
        }
      }
      each?.();
    }
  };

  /** Lobby up to the race loading: the host picks the course, the guest readies, the host starts. */
  const startRace = (track: PlayableTrackId, laps: number, a: NetPlayer, b: NetPlayer): void => {
    run(1500);
    a.session.setCourse(track, laps);
    b.session.setReady(true);
    run(800);
    a.session.start();
    run(3000);
  };

  return { h, run, player, startRace, authorities, received, links, players };
}
