/**
 * A player's membership of one match: logging in, keeping the link alive and getting it back, following the lobby and
 * each race through its phases, and carrying traffic between the host and the race's PeerSync. DOM-free.
 *
 * Every listener call may call straight back into the session (disconnect, attach, ...), so after each one the session
 * checks that what it was working on is still current before it goes on.
 */
import type { PlayableTrackId, BoatId } from '../../core/types';
import type { PeerOutbox } from '../contracts';
import { CLOSE, GO_TICK, HOLD_MS, OFFLINE_QUEUE } from '../protocol/constants';
import type {
  BumpData, ClientMessage, HostInfo, Ledger, LiveryIndex, LobbyInfo, RaceSetup, ServerMessage, SmashData,
} from '../protocol/messages';
import { messageRaceId } from '../protocol/wire';
import { ClockSync } from './ClockSync';
import { NetClient } from './NetClient';
import { RaceClock, type FramePlan } from './RaceClock';
import { TokenVault, canonicalServerUrl, hostKeyFor } from './credentials';
import { TEXT, lobbyWording, rejectText, retiredText, terminalClose, unreachableText } from './endMessages';
import {
  bumpMessage, claimMessage, finishMessage, helloMessage, kickMessage, pickMessage, pingMessage, setupMessage,
  smashMessage,
} from './outbound';
import type { ConnectParams, EndReason, MatchEnv, MatchListener, MatchPhase, PeerSync } from './types';

export type { ConnectParams, EndReason, MatchEnv, MatchListener, MatchPhase, PeerSync } from './types';
export type { FramePlan } from './RaceClock';
export type { SocketLike } from './NetClient';

export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];
export const RETRY_MS = 5000;
/** A link that has answered nothing this long, across this many pings, is dead even if the socket has not noticed. */
export const LINK_SILENT_MS = 10000;
export const LINK_SILENT_PINGS = 5;
const PING_BURST = 10, PING_BURST_MS = 100, PING_MS = 1000;
const PING_RING = 32;
/** A finish the host has not echoed this long after it was sent is sent again. The host ignores a repeat. */
export const FINISH_RESEND_MS = 3000;
/** Race data is not queued behind a backed-up socket: old states are worse than none. */
export const BACKLOG_DROPPABLE = 8 * 1024;
export const BACKLOG_MAX = 64 * 1024;
/** Claims and finishes sent this close before the host was last heard may not have arrived, so they are sent again. */
const RESEND_MARGIN_MS = 2000;
const RECENT_MAX = OFFLINE_QUEUE; // a whole replay, in case the link drops again at once
const GO_MS = (GO_TICK * 1000) / 120;

/** The two messages that are worth keeping while the link is down. */
type Reliable = Extract<ClientMessage, { t: 'claim' | 'finish' }>;
type RaceMessage = Exclude<ServerMessage, { t: 'welcome' | 'reject' | 'pong' | 'lobby' | 'load' | 'notice' }>;
type Link = 'off' | 'dialing' | 'online' | 'waiting';

interface ActiveRace {
  readonly raceId: number;
  readonly slot: number;
  peer: PeerSync | null;
  t0: number | null; // from 'go'
  started: boolean; // the clock runs and listener.go() has been called
  resultsSeen: boolean;
  closedSeen: boolean;
  finish: Reliable | null; // my own, as sent
  finishSentAt: number; // local ms of the latest send
  finishConfirmed: boolean;
  // What arrived while the race was still being built.
  readonly retired: Set<number>;
  readonly finished: Map<number, { time: number; best: number }>;
  ledger: Ledger | null;
}

export class MatchSession {
  /** Hand this to the PeerRace. It stays valid for the life of the session. All ids are SLOTS. */
  readonly outbox: PeerOutbox;

  private readonly tokens: TokenVault;
  private params: ConnectParams | null = null;
  private net: NetClient | null = null;
  private link: Link = 'off';
  private welcomed = false; // this connection has been let in at least once, so a drop is worth retrying
  private generation = 0; // bumped by every teardown
  private currentPhase: MatchPhase = 'idle';

  private lobby: LobbyInfo | null = null;
  private host: HostInfo | null = null;
  private myPid = 0;
  private hosting = false;
  private token = ''; // of the seat the latest welcome gave
  private seatReplaced = false;
  private race: ActiveRace | null = null;
  private away = false;

  private sync = new ClockSync();
  private readonly clock = new RaceClock();

  private queue: Reliable[] = [];
  private recent: { message: Reliable; at: number }[] = [];

  private pingTimer: number | null = null;
  private pingId = 0;
  private pingsSent = 0;
  private unanswered = 0;
  private heardAt = 0;
  private readonly pingIds = new Int32Array(PING_RING);
  private readonly pingTimes = new Float64Array(PING_RING);

  private retryTimer: number | null = null;
  private expiryTimer: number | null = null;
  private countdownTimer: number | null = null;
  private attempts = 0;
  private lostAt = 0;

  constructor(private readonly env: MatchEnv, private readonly listener: MatchListener) {
    this.tokens = new TokenVault(env.store);
    this.outbox = {
      binary: (bytes, droppable) => this.sendRaceData(bytes, droppable),
      claim: (slot, kind, index, tick) => {
        const race = this.race;
        if (!race || slot !== race.slot) return;
        const message = claimMessage(race.raceId, kind, index, tick);
        if (message) this.sendReliable(message);
      },
      smash: (from, to, d) => {
        if (this.race && from === this.race.slot) this.send(smashMessage(this.race.raceId, to, d));
      },
      bump: (from, to, d) => {
        if (this.race && from === this.race.slot) this.send(bumpMessage(this.race.raceId, to, d));
      },
      finished: (slot, time, best) => {
        const race = this.race;
        if (!race || slot !== race.slot || race.finish) return;
        const message = finishMessage(race.raceId, time, best);
        if (!message) return;
        race.finish = message;
        race.finishSentAt = this.env.now();
        this.sendReliable(message);
      },
      catastrophe: () => {}, // only the authority speaks of catastrophes
    };
  }

  // ───────────────────────── what the app reads ─────────────────────────

  get phase(): MatchPhase { return this.currentPhase; }
  get lobbyInfo(): LobbyInfo | null { return this.lobby; }
  get hostInfo(): HostInfo | null { return this.host; }
  get pid(): number { return this.myPid; }
  get isHost(): boolean { return this.hosting; }
  /**
   * Whether the latest reconnect got a new seat because the old one was gone. The player id does not tell: a restarted
   * server counts from 1 again. Only a seat's token is its own.
   */
  get newSeat(): boolean { return this.seatReplaced; }
  /** My slot in the current race, or -1. */
  get slot(): number { return this.race?.slot ?? -1; }
  get rttMs(): number { return this.sync.rttMs; }

  // ───────────────────────── what the app asks ─────────────────────────

  connect(p: ConnectParams): void {
    if (this.link !== 'off') {
      this.send({ t: 'leave' });
      this.teardown(true);
    }
    const url = canonicalServerUrl(p.url);
    if (url === null) {
      this.setPhase('idle');
      this.listener.ended('unreachable', p.lobby ? lobbyWording(TEXT.badAddress) : TEXT.badAddress);
      return;
    }
    this.params = { url, name: p.name, code: p.code, hostKey: p.hostKey, lobby: p.lobby === true };
    this.sync = new ClockSync();
    this.dial();
    this.setPhase('connecting');
  }

  /** Leaving on purpose: the seat is given up and its token forgotten. */
  disconnect(): void {
    if (this.link === 'off') return;
    this.send({ t: 'leave' });
    this.end('left', '', true);
  }

  pick(b: BoatId, livery: LiveryIndex, gold: boolean): void {
    this.send(pickMessage(b, livery, gold));
  }

  setReady(on: boolean): void {
    this.send({ t: 'ready', on: on === true });
  }

  // The host closes the connection of a guest who sends one of these four, so a guest never does.
  setCourse(t: PlayableTrackId, laps: number): void {
    if (this.hosting) this.send(setupMessage(t, laps));
  }

  start(): void {
    if (this.hosting) this.send({ t: 'start' });
  }

  kick(pid: number): void {
    if (this.hosting) this.send(kickMessage(pid));
  }

  toLobby(): void {
    if (this.hosting) this.send({ t: 'toLobby' });
  }

  /** After load(): routes the race's traffic into `peer`, then tells the host this player is ready to start. */
  attach(peer: PeerSync): void {
    const race = this.race;
    if (!race || race.peer === peer || peer.raceId !== race.raceId) return;
    race.peer = peer;
    for (const slot of race.retired) peer.receiveRetire(slot);
    for (const [slot, f] of race.finished) peer.receiveFinished(slot, f.time, f.best);
    if (race.ledger) peer.receiveLedger(race.ledger);
    race.retired.clear();
    race.finished.clear();
    race.ledger = null;
    // While the link is down this is not needed: reconnecting with keepRace says the same.
    this.send({ t: 'loaded', raceId: race.raceId });
    if (race.t0 !== null) this.startRace(race);
  }

  detach(): void {
    if (this.race) this.race.peer = null;
  }

  setAway(on: boolean): void {
    this.away = on;
    this.send({ t: 'away', on });
  }

  /** How many ticks to run now and where to render between them. 0 steps before go. Never allocates. */
  plan(done: number, maxSteps: number, out: FramePlan): void {
    const race = this.race;
    if (!race || !race.started || !this.sync.synced) {
      out.steps = 0;
      out.alpha = 0;
      return;
    }
    const local = this.env.now();
    const now = this.sync.serverNow(local);
    // The offset holds still from go until the lights go out, so the countdown cannot hitch.
    if (this.sync.frozen && now - race.t0! >= GO_MS) this.sync.freeze(false);
    this.clock.plan(now, done, maxSteps, out, local);
  }

  // ───────────────────────── the connection ─────────────────────────

  private dial(): void {
    const params = this.params;
    if (!params) return;
    this.link = 'dialing';
    this.net = new NetClient(this.env, params.url, {
      open: () => this.sendHello(),
      message: (m) => this.onMessage(m),
      binary: (v) => this.onBinary(v),
      invalid: () => this.end('protocol', TEXT.protocol, false),
      closed: (code) => this.onClosed(code),
    });
  }

  private sendHello(): void {
    const params = this.params!;
    this.net?.send(helloMessage({
      build: this.env.build,
      code: params.code,
      hostKey: hostKeyFor(params.url, params.hostKey),
      resume: this.tokens.get(params.url),
      name: params.name,
      // This session still has the race, built or being built. A reloaded page has none, and gives its place up.
      keepRace: this.race !== null,
    }));
  }

  private protocolFailure(): void {
    this.net?.close(CLOSE.protocol);
    this.end('protocol', TEXT.protocol, false);
  }

  private onClosed(code: number): void {
    this.net = null;
    const terminal = terminalClose(code);
    if (terminal) this.end(terminal.reason, terminal.message, terminal.forgetToken);
    else if (this.link === 'online') this.lose();
    else if (this.welcomed) this.retryLater();
    else this.end('unreachable', unreachableText(this.params!.url, this.params!.lobby), false);
  }

  /** The link dropped unexpectedly. The race goes on locally while the seat is held for us. */
  private lose(): void {
    this.stopPings();
    this.requeueUnheard();
    this.lostAt = this.env.now();
    this.attempts = 0;
    this.expiryTimer = this.env.setTimeout(() => {
      this.expiryTimer = null;
      this.end('lost', TEXT.lost, true);
    }, HOLD_MS);
    this.countdownTimer = this.env.setTimeout(() => this.countdown(), 1000);
    this.retryLater();
    this.listener.link('reconnecting', this.secondsLeft());
  }

  private retryLater(): void {
    this.link = 'waiting';
    const delay = RETRY_DELAYS_MS[this.attempts] ?? RETRY_MS;
    this.attempts++;
    this.retryTimer = this.env.setTimeout(() => {
      this.retryTimer = null;
      this.dial();
    }, delay);
  }

  private countdown(): void {
    this.countdownTimer = this.env.setTimeout(() => this.countdown(), 1000);
    this.listener.link('reconnecting', this.secondsLeft());
  }

  private secondsLeft(): number {
    return Math.max(0, Math.ceil((this.lostAt + HOLD_MS - this.env.now()) / 1000));
  }

  private stopReconnect(): void {
    for (const timer of [this.retryTimer, this.expiryTimer, this.countdownTimer]) {
      if (timer !== null) this.env.clearTimeout(timer);
    }
    this.retryTimer = this.expiryTimer = this.countdownTimer = null;
  }

  private teardown(forgetToken: boolean): void {
    this.generation++;
    this.stopPings();
    this.stopReconnect();
    this.net?.close();
    this.net = null;
    if (forgetToken && this.params) this.tokens.remove(this.params.url);
    this.params = null;
    this.link = 'off';
    this.welcomed = false;
    this.away = false;
    this.lobby = null;
    this.host = null;
    this.myPid = 0;
    this.hosting = false;
    this.token = '';
    this.seatReplaced = false;
    this.dropRace();
  }

  private end(reason: EndReason, message: string, forgetToken: boolean): void {
    if (this.link === 'off') return;
    const text = this.worded(message); // before the teardown forgets what sort of server this was
    this.teardown(forgetToken);
    this.setPhase('idle');
    this.listener.ended(reason, text);
  }

  private worded(message: string): string {
    return this.params?.lobby ? lobbyWording(message) : message;
  }

  private setPhase(phase: MatchPhase): void {
    if (phase === this.currentPhase) return;
    this.currentPhase = phase;
    this.listener.phase(phase);
  }

  // ───────────────────────── pings ─────────────────────────

  private startPings(): void {
    this.stopPings();
    this.pingsSent = 0;
    this.unanswered = 0;
    this.heardAt = this.env.now();
    this.pingIds.fill(0);
    this.ping();
  }

  private stopPings(): void {
    if (this.pingTimer !== null) this.env.clearTimeout(this.pingTimer);
    this.pingTimer = null;
  }

  private ping(): void {
    this.pingTimer = null;
    if (this.link !== 'online' || !this.net) return;
    const now = this.env.now();
    // Counting unanswered pings too keeps a hidden tab, whose timers run rarely, from looking dead.
    if (this.unanswered >= LINK_SILENT_PINGS && now - this.heardAt >= LINK_SILENT_MS) {
      this.net.close();
      this.net = null;
      this.lose();
      return;
    }
    if (this.pingsSent > 0) this.repeatFinish(now); // on a new link flush() has just sent it
    const id = ++this.pingId;
    this.pingIds[id % PING_RING] = id;
    this.pingTimes[id % PING_RING] = now;
    this.net.send(pingMessage(id, now, this.sync.rttMs));
    this.unanswered++;
    this.pingsSent++;
    this.pingTimer = this.env.setTimeout(() => this.ping(), this.pingsSent < PING_BURST ? PING_BURST_MS : PING_MS);
  }

  /** The send time is our own record: the echo in the pong is not trusted. */
  private onPong(id: number, serverMs: number): void {
    const at = id % PING_RING;
    if (id === 0 || this.pingIds[at] !== id) return;
    this.pingIds[at] = 0;
    this.sync.sample(this.pingTimes[at]!, serverMs, this.env.now());
  }

  // ───────────────────────── sending ─────────────────────────

  /** A finish must not depend on one message arriving: it is repeated until the host confirms it. */
  private repeatFinish(now: number): void {
    const race = this.race;
    if (!race?.finish || race.finishConfirmed || race.resultsSeen || now - race.finishSentAt < FINISH_RESEND_MS) return;
    race.finishSentAt = now;
    this.send(race.finish);
  }

  private send(message: ClientMessage | null): boolean {
    return message !== null && this.link === 'online' && this.net !== null && this.net.send(message);
  }

  private sendReliable(message: Reliable): void {
    if (!this.send(message)) {
      this.enqueue(message);
      return;
    }
    this.recent.push({ message, at: this.env.now() });
    if (this.recent.length > RECENT_MAX) this.recent.shift();
  }

  /** At most OFFLINE_QUEUE messages. The oldest claim makes room; a finish is never pushed out. */
  private enqueue(message: Reliable): void {
    if (this.queue.includes(message)) return;
    if (this.queue.length >= OFFLINE_QUEUE) {
      const oldestClaim = this.queue.findIndex((m) => m.t === 'claim');
      if (oldestClaim < 0) return;
      this.queue.splice(oldestClaim, 1);
    }
    this.queue.push(message);
  }

  private requeueUnheard(): void {
    const since = this.heardAt - RESEND_MARGIN_MS;
    const unheard = this.recent.filter((r) => r.at >= since);
    this.recent = [];
    for (const r of unheard) this.enqueue(r.message);
  }

  private flush(race: ActiveRace): void {
    // The host ignores a repeated finish, so one it has not confirmed is simply sent again.
    if (race.finish && !race.finishConfirmed) {
      this.enqueue(race.finish);
      race.finishSentAt = this.env.now();
    }
    const pending = this.queue;
    this.queue = [];
    for (const message of pending) if (message.raceId === race.raceId) this.sendReliable(message);
  }

  private sendRaceData(bytes: Uint8Array, droppable: boolean): void {
    // Before the welcome the host would take binary as a protocol error.
    if (this.link !== 'online' || !this.net || !this.race) return;
    if (this.net.backlog > (droppable ? BACKLOG_DROPPABLE : BACKLOG_MAX)) return;
    this.net.sendBytes(bytes);
  }

  // ───────────────────────── receiving ─────────────────────────

  private onMessage(m: ServerMessage): void {
    const generation = this.generation;
    this.heard();
    if (this.link === 'dialing') this.onGreeting(m);
    else if (this.link === 'online') this.onLive(m);
    else return;
    if (generation === this.generation) this.listener.data();
  }

  private onBinary(v: DataView): void {
    if (this.link !== 'online') {
      this.protocolFailure();
      return;
    }
    const generation = this.generation;
    this.heard();
    const race = this.race;
    if (race?.peer && messageRaceId(v) === race.raceId && !race.peer.receiveBinary(v)) {
      this.protocolFailure();
      return;
    }
    if (generation === this.generation) this.listener.data();
  }

  private heard(): void {
    this.heardAt = this.env.now();
    this.unanswered = 0;
  }

  /** Before the welcome there are only three things a host can say. */
  private onGreeting(m: ServerMessage): void {
    if (m.t === 'welcome') {
      this.onWelcome(m);
    } else if (m.t === 'reject') {
      const params = this.params!;
      const usedHostKey = hostKeyFor(params.url, params.hostKey) !== '';
      this.end('rejected', rejectText(m, this.env.build, usedHostKey, params.lobby), m.why === 'code');
    } else if (m.t === 'notice' && m.code !== 'aborted') {
      this.onNotice(m.code);
    } else {
      this.protocolFailure();
    }
  }

  private onWelcome(m: Extract<ServerMessage, { t: 'welcome' }>): void {
    this.net!.ready();
    const resumed = this.welcomed;
    this.welcomed = true;
    this.link = 'online';
    this.stopReconnect();
    this.myPid = m.pid;
    this.hosting = m.host;
    this.host = m.hostInfo;
    this.lobby = m.lobby;
    this.seatReplaced = resumed && m.token !== this.token;
    this.token = m.token;
    this.tokens.set(this.params!.url, m.token);
    this.startPings();
    if (this.away) this.send({ t: 'away', on: true });

    const race = this.race;
    let ended = '';
    if (race) {
      if (m.raceId === race.raceId && m.slot === race.slot) {
        // A 'loaded' sent while the link was down never arrived. Still building: attach() will say it.
        if (race.peer) this.send({ t: 'loaded', raceId: race.raceId });
        this.flush(race);
      } else {
        ended = race.peer ? TEXT.lostWhileAway : TEXT.lostPlace;
      }
    }
    const generation = this.generation;
    if (resumed) this.listener.link('ok', 0);
    if (generation !== this.generation) return;
    if (ended) this.endRace(ended);
    else if (!this.race) this.setPhase('lobby');
    if (generation === this.generation) this.listener.lobby(m.lobby);
  }

  private onLive(m: ServerMessage): void {
    switch (m.t) {
      case 'welcome':
      case 'reject':
        this.protocolFailure();
        return;
      case 'pong':
        this.onPong(m.id, m.s);
        return;
      case 'lobby':
        this.onLobby(m.lobby);
        return;
      case 'load':
        this.onLoad(m.setup);
        return;
      case 'notice':
        this.onNotice(m.code);
        return;
      default:
        this.onRaceMessage(m);
    }
  }

  private onNotice(code: Extract<ServerMessage, { t: 'notice' }>['code']): void {
    if (code === 'kicked') this.end('kicked', TEXT.kicked, true);
    else if (code === 'idle') this.end('idle', TEXT.idle, true);
    else if (code === 'shutdown') this.end('shutdown', TEXT.shutdown, true);
    else this.endRace(TEXT.aborted);
  }

  private onLobby(lobby: LobbyInfo): void {
    this.lobby = lobby;
    const generation = this.generation;
    // A matched room goes back to its lobby by itself after a race, which needs no words (and none that would hide the
    // countdown to the next one).
    if (this.race && lobby.phase === 'lobby') this.endRace(lobby.match ? '' : TEXT.returned);
    if (generation === this.generation) this.listener.lobby(lobby);
  }

  private onLoad(setup: RaceSetup): void {
    if (this.race?.raceId === setup.raceId) return;
    const mine = setup.grid.find((e) => e.pid === this.myPid);
    if (!mine) {
      this.endRace(TEXT.leftOut); // does nothing for a spectator, who simply stays in the lobby
      return;
    }
    this.dropRace();
    const race: ActiveRace = {
      raceId: setup.raceId, slot: mine.slot, peer: null, t0: null, started: false, resultsSeen: false,
      closedSeen: false, finish: null, finishSentAt: 0, finishConfirmed: false, retired: new Set(), finished: new Map(),
      ledger: null,
    };
    this.race = race;
    this.setPhase('loading');
    if (this.race === race) this.listener.load(setup, mine.slot);
  }

  private onRaceMessage(m: RaceMessage): void {
    const race = this.race;
    if (!race || m.raceId !== race.raceId) return; // a race that is over, or one we are not in
    const peer = race.peer;
    switch (m.t) {
      case 'go':
        if (race.t0 !== null) return; // repeated to a player who resumes
        race.t0 = m.t0;
        if (peer) this.startRace(race);
        return;
      case 'claim':
        peer?.receiveClaim(m.slot, m.kind, m.index, m.tick);
        return;
      case 'cat':
        peer?.receiveCatastrophe(m.index, m.triggeredAt, m.impactAt);
        return;
      case 'smash': {
        const d: SmashData = { tick: m.tick, k: m.k, side: m.side, rx: m.rx, rz: m.rz, x: m.x, y: m.y, z: m.z };
        peer?.receiveSmash(m.from, m.to, d);
        return;
      }
      case 'bump': {
        const d: BumpData = { tick: m.tick, dvx: m.dvx, dvz: m.dvz, dyaw: m.dyaw, x: m.x, y: m.y, z: m.z };
        peer?.receiveBump(m.from, m.to, d);
        return;
      }
      case 'finished':
        if (m.slot === race.slot) race.finishConfirmed = true;
        if (peer) peer.receiveFinished(m.slot, m.time, m.best);
        else race.finished.set(m.slot, { time: m.time, best: m.best });
        return;
      case 'retire':
        if (m.slot === race.slot) this.endRace(retiredText(m.why));
        else if (peer) peer.receiveRetire(m.slot);
        else race.retired.add(m.slot);
        return;
      case 'ledger':
        if (peer) peer.receiveLedger(m.ledger);
        else race.ledger = m.ledger;
        return;
      case 'results':
        if (race.resultsSeen) return;
        race.resultsSeen = true;
        this.setPhase('results');
        if (this.race === race) this.listener.results(m.rows);
        return;
      case 'closed':
        if (race.closedSeen) return;
        race.closedSeen = true;
        this.listener.closedRace();
    }
  }

  // ───────────────────────── races ─────────────────────────

  private startRace(race: ActiveRace): void {
    if (race.started) return;
    race.started = true;
    this.clock.start(race.t0!);
    this.sync.freeze(true);
    if (this.currentPhase !== 'results') this.setPhase('racing');
    if (this.race === race) this.listener.go();
  }

  private dropRace(): void {
    this.race = null;
    this.clock.stop();
    this.sync.freeze(false);
    this.queue = [];
    this.recent = [];
  }

  /** The race is over for this player, but the connection stays: back to the lobby. */
  private endRace(message: string): void {
    if (!this.race) return;
    this.dropRace();
    const text = this.worded(message);
    const generation = this.generation;
    this.setPhase('lobby');
    if (generation === this.generation) this.listener.aborted(text);
  }
}
