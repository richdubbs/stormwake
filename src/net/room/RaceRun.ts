/**
 * One race, from the load barrier to the end of its results. It runs the authority on the server's clock, checks what
 * players report before any of it is forwarded, applies the end rule and produces the official results.
 *
 * What is forwarded is always rebuilt from checked values, never the bytes or text that arrived, and goes only to
 * those who need it: states, effects and claims to the others still racing, a smash or bump to its target's owner.
 */
import type { PeerOutbox } from '../contracts';
import {
  AI_GRACE_S, FINISH_DEADLINE_S, FX_BYTES, FX_MAX, HEADER_BYTES, HOLD_MS, LOAD_TIMEOUT_MS, RACE_CAP_S, RESULTS_SIM_MS,
  SLOTS, START_LEAD_MS, STATE_BYTES,
} from '../protocol/constants';
import type {
  BumpData, ClaimKind, RaceSetup, ResultRow, RetireReason, ServerMessage, SmashData,
} from '../protocol/messages';
import {
  FX_KINDS, MSG, REC, messageCount, messageRaceId, messageType, readFx, readRecord, writeFx, writeHeader, writeRecord,
  type FxEvent,
} from '../protocol/wire';
import type { CreateRaceAuthority, RaceAuthority } from './authority';
import {
  SIM_SECONDS_MAX, TICK_MAX, TIME_MAX, INDEX_MAX, clamp, cleanBump, cleanLedger, cleanSmash, isIndex, officialRows,
  type SlotRecord,
} from './authorityOutput';
import {
  CLAIM, CONTACT, ClaimBook, MOVE, SlotTracker, TICKS_PER_SECOND, TOP_SPEED, claimTickAllowed, judgeClaim,
  judgeContact, judgeFinish, raceSeconds,
} from './checks';
import { SlidingWindow, TokenBucket } from './limits';
import type { TrackFacts } from './trackFacts';

export type RaceStage = 'loading' | 'racing' | 'results';

/** How a race reaches its players. The room implements it. */
export interface RaceChannel {
  /** To every connected participant ('all'), or only to those not retired ('racing'). */
  announce(message: ServerMessage, audience: 'all' | 'racing', exceptSlot?: number): void;
  tell(slot: number, message: ServerMessage): void;
  /** Race data to every connected participant who is not retired. The bytes are reused: peers copy them. */
  relay(bytes: Uint8Array, droppable: boolean, exceptSlot: number): void;
  /** The race reached its next stage by itself. */
  stageChanged(): void;
  /** The race cannot go on: the room disposes it and returns everyone to the lobby. */
  abort(why: string): void;
  log(line: string): void;
}

export interface RaceRunOptions {
  setup: RaceSetup;
  facts: TrackFacts;
  createAuthority: CreateRaceAuthority;
  channel: RaceChannel;
  clock(): number;
  /** How the race treats players who hold it up (default: as a private race, whose host can remove them). */
  rules?: RaceRules;
}

export interface RaceRules {
  /** The load barrier closes this long after loading began, at the latest... */
  loadTimeoutMs: number;
  /** ...and this long after only one player has been left loading (null: only the limit above). */
  lastLoaderMs: number | null;
  /** A racer who covers less than `metres` of new race distance in `ms` after GO is retired (null: no such rule). */
  progress: { ms: number; metres: number } | null;
  /** The race ends at this race time, whoever is still out. */
  capS: number;
}

export const PRIVATE_RACE_RULES: RaceRules = {
  loadTimeoutMs: LOAD_TIMEOUT_MS, lastLoaderMs: null, progress: null, capS: RACE_CAP_S,
};

export const RACE = {
  stepsPerCall: 24,
  ledgerMs: 1000,
  /** A finish made just before the deadline may still be on its way. */
  deadlineGraceS: 1,
  invalidStates: 120,
  invalidWindowMs: 10_000,
  fxPastTicks: 600,
  fxRadius: 60,
  contactPairRate: [2, 3],
  /** Over all attackers together, so that several cannot gang up on one boat. */
  contactVictimRate: [6, 8],
} as const;

const CONTACT_EFFECTS: ReadonlySet<number> = new Set([FX_KINDS.indexOf('collide:boat'), FX_KINDS.indexOf('aegis')]);

interface Slot {
  readonly slot: number;
  readonly human: boolean;
  readonly pilot: string;
  readonly tracker: SlotTracker;
  loaded: boolean;
  retired: RetireReason | null;
  finish: number; // race s, 0 unfinished
  best: number;
  acceptedAt: number; // server ms of the newest accepted state
  /** For the progress rule: the distance raced at the last mark, and when (server ms) it was made. */
  markedDistance: number;
  markedAt: number;
  readonly faults: SlidingWindow;
  readonly claims: ClaimBook;
  /** Smashes waiting for the state that shows this attacker's Aegis. */
  smashes: { to: number; data: SmashData; expiresAt: number }[];
  finishRefused: boolean;
}

export class RaceRun {
  readonly setup: RaceSetup;
  private readonly facts: TrackFacts;
  private readonly channel: RaceChannel;
  private readonly createAuthority: CreateRaceAuthority;
  private readonly clock: () => number;
  private readonly slots: Slot[];

  private currentStage: RaceStage = 'loading';
  private authority: RaceAuthority | null = null;
  private authorityClosed = false;
  private disposed = false;
  private starting = false;
  private readonly loadStartedAt: number;
  private readonly rules: RaceRules;
  /** Since when one player alone has been left loading, or null. */
  private lastLoaderSince: number | null = null;
  /** Slots retired without ever having raced, until takeStalled(). At most one entry a slot. */
  private stalled: number[] = [];
  private t0 = 0;
  private stepped = 0;
  private nextLedgerAt = Infinity;
  private deadline = 0;
  private humansDoneAt = -1;
  private results: ResultRow[] | null = null;
  private resultsAt = 0;
  private packetRefused = false;
  private readonly catastrophesSent = new Set<number>();
  private readonly pairBuckets = new Map<number, TokenBucket>();
  private readonly victimBuckets = new Map<number, TokenBucket>();

  // Scratch space, and the server's own buffers for what it forwards.
  private readonly record = new Float64Array(REC.LEN);
  private readonly effect: FxEvent = { slot: 0, kind: 0, other: -1, tick: 0, value: 0, value2: 0, x: 0, y: 0, z: 0 };
  private readonly stateBytes = new Uint8Array(HEADER_BYTES + STATE_BYTES);
  private readonly stateView = new DataView(this.stateBytes.buffer);
  private readonly fxBytes = new Uint8Array(HEADER_BYTES + FX_MAX * FX_BYTES);
  private readonly fxView = new DataView(this.fxBytes.buffer);

  constructor(options: RaceRunOptions) {
    this.setup = options.setup;
    this.facts = options.facts;
    this.channel = options.channel;
    this.createAuthority = options.createAuthority;
    this.clock = options.clock;
    this.loadStartedAt = options.clock();
    this.rules = options.rules ?? PRIVATE_RACE_RULES;
    this.slots = this.setup.grid.map((entry): Slot => ({
      slot: entry.slot,
      human: entry.pid !== 0,
      pilot: entry.pilot,
      tracker: new SlotTracker(this.facts.gridStart(entry.gridSlot)),
      loaded: false,
      retired: null,
      finish: 0,
      best: 0,
      acceptedAt: 0,
      markedDistance: 0,
      markedAt: 0,
      faults: new SlidingWindow(RACE.invalidStates, RACE.invalidWindowMs),
      claims: new ClaimBook(),
      smashes: [],
      finishRefused: false,
    }));
  }

  get raceId(): number { return this.setup.raceId; }
  get stage(): RaceStage { return this.currentStage; }

  /** The slot of a player in this race, or -1. */
  slotOf(pid: number): number {
    return pid === 0 ? -1 : this.setup.grid.findIndex((e) => e.pid === pid);
  }

  /** A human's slot that has not been retired. */
  isRacing(slot: number): boolean {
    const s = this.slots[slot];
    return s !== undefined && s.human && s.retired === null;
  }

  /**
   * The slots retired since the last call without ever taking part: they did not load, or the clock retired them before
   * they had covered the progress rule's first distance. It still answers once the race is disposed.
   */
  takeStalled(): number[] {
    const out = this.stalled;
    this.stalled = [];
    return out;
  }

  // ───────────────────────── from players ─────────────────────────
  // The room has already applied the phase and role gates: `slot` is the sender's own, racing, in this raceId.

  loaded(slot: number): void {
    if (this.currentStage !== 'loading' || !this.isRacing(slot)) return;
    this.slots[slot]!.loaded = true;
    this.checkBarrier();
  }

  /** A STATE packet of exactly one record. False when it cannot be decoded. */
  state(slot: number, packet: DataView, now: number): boolean {
    const record = this.record;
    if (!readRecord(packet, 0, record)) return false;
    const s = this.slots[slot]!;
    record[REC.SLOT] = slot; // the sender's own, whatever the packet says
    if (s.tracker.accept(record, this.serverTick(now), this.facts.branchCount) !== null) {
      if (s.faults.hit(now)) this.retire(slot, 'invalid');
      return true;
    }
    s.acceptedAt = now;
    const rule = this.rules.progress;
    if (rule && s.tracker.raced - s.markedDistance >= rule.metres) {
      s.markedDistance = s.tracker.raced;
      s.markedAt = now;
    }
    writeHeader(this.stateView, MSG.STATE, 1, this.raceId);
    writeRecord(this.stateView, 0, record);
    this.channel.relay(this.stateBytes, true, slot);
    if (this.run((a) => a.receiveState(this.stateView))) {
      this.settleWaitingClaims(s, now);
      this.settleWaitingSmashes(s, now);
    }
    return true;
  }

  /**
   * An FX packet of `count` records, of which the rate limit allows the first `allowed`. False when any record cannot
   * be decoded. Records that break a forwarding rule are left out.
   */
  effects(slot: number, packet: DataView, count: number, allowed: number, now: number): boolean {
    const fx = this.effect;
    for (let i = 0; i < count; i++) if (!readFx(packet, i, fx)) return false;
    const serverTick = this.serverTick(now);
    const history = this.slots[slot]!.tracker.history;
    let kept = 0;
    for (let i = 0; i < Math.min(count, allowed); i++) {
      readFx(packet, i, fx);
      if (fx.tick < serverTick - RACE.fxPastTicks || fx.tick > serverTick + MOVE.tickLead) continue;
      if (CONTACT_EFFECTS.has(fx.kind)) {
        // Only between two humans, and only from the lower slot; the authority sends those that involve an AI.
        if (!(fx.other > slot && this.isRacing(fx.other))) continue;
      } else {
        fx.other = -1;
      }
      // A player's effects happen where that player's boat is: nobody can put noise on another's screen from afar.
      const at = history.at(fx.tick, CONTACT.interpolateTicks);
      const reach = RACE.fxRadius + TOP_SPEED * Math.min(at.gap / TICKS_PER_SECOND, 1);
      if (Math.hypot(at.x - fx.x, at.y - fx.y, at.z - fx.z) > reach) continue;
      fx.slot = slot;
      writeFx(this.fxView, kept++, fx);
    }
    if (kept > 0) {
      writeHeader(this.fxView, MSG.FX, kept, this.raceId);
      this.channel.relay(this.fxBytes.subarray(0, HEADER_BYTES + kept * FX_BYTES), true, slot);
    }
    return true;
  }

  claim(slot: number, kind: ClaimKind, index: number, tick: number, now: number): void {
    const s = this.slots[slot]!;
    const item = this.facts.item(kind, index);
    if (!item || !claimTickAllowed(tick, this.serverTick(now)) || s.claims.repeats(kind, index, tick)) return;
    const verdict = judgeClaim(s.tracker.history, s.claims.gap, item, tick);
    if (verdict === 'accept') this.acceptClaim(s, kind, index, tick);
    else if (verdict === 'wait') s.claims.wait({ kind, index, tick, expiresAt: now + CLAIM.waitingMs });
  }

  smash(from: number, to: number, data: SmashData, now: number, expiresAt = now + CONTACT.waitingMs): void {
    // cleanSmash builds a new object with exactly the wire's fields: nothing else the sender wrote travels on.
    const clean = cleanSmash(data);
    const verdict = this.judgeHit(from, to, clean, true, now);
    const waiting = this.slots[from]!.smashes;
    if (verdict === 'wait' && now < expiresAt && waiting.length < CONTACT.waitingMax) {
      waiting.push({ to, data: clean, expiresAt });
    }
    if (verdict !== null || !this.spendHit(from, to, now)) return;
    if (this.slots[to]!.human) this.channel.tell(to, { t: 'smash', raceId: this.raceId, from, to, ...clean });
    else this.run((a) => a.receiveSmash(from, to, clean));
  }

  bump(from: number, to: number, data: BumpData, now: number): void {
    if (this.judgeHit(from, to, data, false, now) !== null || !this.spendHit(from, to, now)) return;
    const clean = cleanBump(data);
    if (this.slots[to]!.human) this.channel.tell(to, { t: 'bump', raceId: this.raceId, from, to, ...clean });
    else this.run((a) => a.receiveBump(from, to, clean));
  }

  finish(slot: number, time: number, best: number, now: number): void {
    const s = this.slots[slot]!;
    if (this.currentStage !== 'racing' || s.finish > 0) return;
    const fault = judgeFinish(s.tracker, {
      time, best, raceNow: this.raceNow(now), deadline: this.deadline, laps: this.setup.laps,
      lapLength: this.facts.mainLength,
    });
    if (fault !== null) {
      if (!s.finishRefused) this.channel.log(`race ${this.raceId}: a finish from ${s.pilot} was refused (${fault})`);
      s.finishRefused = true;
      return;
    }
    s.finish = time;
    s.best = best;
    if (this.deadline === 0) this.deadline = time + FINISH_DEADLINE_S;
    this.channel.announce({ t: 'finished', raceId: this.raceId, slot, time, best }, 'all');
    this.run((a) => a.receiveFinished(slot, time, best));
  }

  /** Takes a human out of the race as DNF. A finish already accepted stands. */
  retire(slot: number, why: RetireReason): void {
    const s = this.slots[slot];
    if (this.disposed || this.currentStage === 'results' || !s || !this.isRacing(slot) || s.finish > 0) return;
    s.retired = why;
    const rule = this.rules.progress;
    const neverRaced = rule !== null && s.tracker.raced < rule.metres;
    // Noted before anything is announced: retiring the last player ends the race inside this call.
    if (why === 'noload' || (neverRaced && (why === 'timeout' || why === 'idle'))) this.stalled.push(slot);
    s.claims.waiting = [];
    s.smashes = [];
    this.channel.announce({ t: 'retire', raceId: this.raceId, slot, why }, 'all');
    this.channel.log(`race ${this.raceId}: ${s.pilot} retired (${why})`);
    this.run((a) => a.receiveRetire(slot));
    if (this.disposed) return;
    if (!this.slots.some((x) => x.human && x.retired === null)) this.channel.abort('every player has retired');
    else this.checkBarrier();
  }

  /** For a player who came back and kept the race: send what may have been missed. */
  catchUp(slot: number): void {
    // While loading there is nothing to send. The client may still be building the course: it says 'loaded' itself.
    if (this.currentStage === 'loading') return;
    this.channel.tell(slot, { t: 'go', raceId: this.raceId, t0: this.t0 }); // harmless if it already had it
    const ledger = this.ledgerMessage();
    if (this.disposed) return;
    if (ledger) this.channel.tell(slot, ledger);
    for (const s of this.slots) {
      if (s.finish > 0) {
        this.channel.tell(slot, { t: 'finished', raceId: this.raceId, slot: s.slot, time: s.finish, best: s.best });
      }
    }
    if (this.results) this.channel.tell(slot, { t: 'results', raceId: this.raceId, rows: this.results });
    if (this.authorityClosed) this.channel.tell(slot, { t: 'closed', raceId: this.raceId });
  }

  // ───────────────────────── the clock ─────────────────────────

  tick(now: number): void {
    if (this.disposed) return;
    if (this.currentStage === 'loading') {
      if (now - this.loadStartedAt >= this.rules.loadTimeoutMs || this.lastLoaderIsLate(now)) this.begin();
      else this.checkBarrier();
      return;
    }
    this.advance(now);
    if (this.disposed) return;
    if (this.currentStage === 'results') {
      if (!this.authorityClosed && now - this.resultsAt >= RESULTS_SIM_MS) this.closeAuthority();
      return;
    }
    for (const s of this.slots) {
      if (s.claims.waiting.length > 0) s.claims.waiting = s.claims.waiting.filter((w) => now < w.expiresAt);
    }
    // 60 s without an accepted state, connected or not.
    for (const s of this.slots) {
      if (this.isRacing(s.slot) && s.finish === 0 && now - Math.max(s.acceptedAt, this.t0) >= HOLD_MS) {
        this.retire(s.slot, 'timeout');
        if (this.disposed) return;
      }
    }
    // States alone are not racing: a boat that sends them and goes nowhere would hold the race to its cap.
    const rule = this.rules.progress;
    if (rule) {
      const goAt = this.t0 - raceSeconds(0) * 1000;
      for (const s of this.slots) {
        if (this.isRacing(s.slot) && s.finish === 0 && now - Math.max(s.markedAt, goAt) >= rule.ms) {
          this.retire(s.slot, 'idle');
          if (this.disposed) return;
        }
      }
    }
    this.checkEnd(now);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseAuthority();
  }

  private serverTick(now: number): number {
    return this.currentStage === 'loading' ? 0 : Math.floor(((now - this.t0) * TICKS_PER_SECOND) / 1000);
  }

  private raceNow(now: number): number {
    return (now - this.t0) / 1000 + raceSeconds(0);
  }

  /** Whether one player alone has kept the others, who have loaded, waiting as long as the rules allow. */
  private lastLoaderIsLate(now: number): boolean {
    const allowed = this.rules.lastLoaderMs;
    if (allowed === null) return false;
    let loading = 0;
    let loaded = 0;
    for (const s of this.slots) {
      if (!this.isRacing(s.slot)) continue;
      if (s.loaded) loaded++;
      else loading++;
    }
    if (loading !== 1 || loaded === 0) {
      this.lastLoaderSince = null;
      return false;
    }
    this.lastLoaderSince ??= now;
    return now - this.lastLoaderSince >= allowed;
  }

  private checkBarrier(): void {
    if (this.disposed || this.starting || this.currentStage !== 'loading') return;
    if (this.slots.every((s) => !this.isRacing(s.slot) || s.loaded)) this.begin();
  }

  /** Retires whoever did not load, builds the authority, and only then names the start time. */
  private begin(): void {
    this.starting = true;
    for (const s of this.slots) {
      if (this.isRacing(s.slot) && !s.loaded) this.retire(s.slot, 'noload');
      if (this.disposed) return;
    }
    try {
      this.authority = this.createAuthority({ setup: this.setup, outbox: this.outbox });
    } catch (error) {
      this.fail(error);
      return;
    }
    for (const s of this.slots) {
      if (s.retired !== null && !this.run((a) => a.receiveRetire(s.slot))) return;
    }
    // Read the clock after construction, which takes time: the full lead is still ahead of every player.
    this.t0 = this.clock() + START_LEAD_MS;
    this.currentStage = 'racing';
    this.nextLedgerAt = this.t0;
    this.channel.announce({ t: 'go', raceId: this.raceId, t0: this.t0 }, 'racing');
    this.channel.log(`race ${this.raceId}: started`);
    this.channel.stageChanged();
  }

  private advance(now: number): void {
    if (!this.authority) return;
    if (now >= this.t0) {
      const due = Math.min(RACE.stepsPerCall, this.serverTick(now) - this.stepped);
      for (let i = 0; i < due; i++) {
        if (!this.run((a) => a.step())) return;
        this.stepped++;
      }
      if (due > 0 && !this.run((a) => a.flush())) return;
    }
    if (now >= this.nextLedgerAt) {
      this.nextLedgerAt = now + RACE.ledgerMs;
      const ledger = this.ledgerMessage();
      if (ledger) this.channel.announce(ledger, 'racing');
    }
  }

  /**
   * Over when every human has finished, retired or missed the deadline, and either every AI boat has finished or 15 s
   * have passed since the last human was done; and in any case at the hard cap.
   */
  private checkEnd(now: number): void {
    const raceNow = this.raceNow(now);
    if (raceNow < 0) return;
    if (raceNow >= this.rules.capS + RACE.deadlineGraceS) {
      this.end(now);
      return;
    }
    const late = this.deadline > 0 && raceNow >= this.deadline + RACE.deadlineGraceS;
    if (!this.slots.every((s) => !s.human || s.retired !== null || s.finish > 0 || late)) return;
    if (this.humansDoneAt < 0) this.humansDoneAt = now;
    // An authority still catching up has not simulated the AI finishes that are due.
    if (this.serverTick(now) - this.stepped > RACE.stepsPerCall) return;
    if (this.slots.every((s) => s.human || s.finish > 0) || now - this.humansDoneAt >= AI_GRACE_S * 1000) {
      this.end(now);
    }
  }

  private end(now: number): void {
    let rows: ResultRow[] = [];
    if (!this.run((a) => { rows = officialRows(a.finalStandings(), this.records()); })) return;
    this.results = rows;
    this.resultsAt = now;
    this.currentStage = 'results';
    for (const s of this.slots) {
      s.claims.waiting = [];
      s.smashes = [];
    }
    this.channel.announce({ t: 'results', raceId: this.raceId, rows }, 'all');
    this.channel.log(`race ${this.raceId}: finished`);
    this.channel.stageChanged();
  }

  // ───────────────────────── the authority ─────────────────────────

  /** Calls into the authority. False when there is none, or it threw (which ends this race and nothing else). */
  private run(call: (authority: RaceAuthority) => void): boolean {
    if (!this.authority || this.disposed) return false;
    try {
      call(this.authority);
    } catch (error) {
      this.fail(error);
      return false;
    }
    return !this.disposed;
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : 'unknown error';
    this.channel.log(`race ${this.raceId}: the race simulation failed: ${message.slice(0, 200)}`);
    // Once the results are out they stand: only the victory lap stops.
    if (this.currentStage === 'results') this.closeAuthority();
    else this.channel.abort('the race simulation failed');
  }

  private releaseAuthority(): void {
    const authority = this.authority;
    this.authority = null;
    try {
      authority?.dispose();
    } catch {
      this.channel.log(`race ${this.raceId}: the race simulation did not shut down cleanly`);
    }
  }

  private closeAuthority(): void {
    if (this.authorityClosed) return;
    this.authorityClosed = true;
    this.releaseAuthority();
    this.channel.announce({ t: 'closed', raceId: this.raceId }, 'all');
  }

  private records(): SlotRecord[] {
    return this.slots.map((s) => ({ finish: s.finish, best: s.best, retired: s.retired !== null }));
  }

  private ledgerMessage(): ServerMessage | null {
    let message: ServerMessage | null = null;
    this.run((a) => {
      const retired = this.slots.filter((s) => s.retired !== null).map((s) => s.slot);
      const ledger = cleanLedger(a.ledger(retired, this.deadline), this.records(), retired, this.deadline);
      message = { t: 'ledger', raceId: this.raceId, ledger };
    });
    return message;
  }

  private readonly outbox: PeerOutbox = {
    binary: (bytes, droppable) => this.authorityPacket(bytes, droppable),
    claim: (slot, kind, index, tick) => {
      if (!this.fromAuthority(slot) || !this.facts.item(kind, index) || !isIndex(tick, TICK_MAX)) return;
      this.channel.announce({ t: 'claim', raceId: this.raceId, kind, index, tick, slot }, 'racing');
    },
    smash: (from, to, data) => {
      if (!this.fromAuthority(from) || !this.isRacing(to)) return;
      this.channel.tell(to, { t: 'smash', raceId: this.raceId, from, to, ...cleanSmash(data) });
    },
    bump: (from, to, data) => {
      if (!this.fromAuthority(from) || !this.isRacing(to)) return;
      this.channel.tell(to, { t: 'bump', raceId: this.raceId, from, to, ...cleanBump(data) });
    },
    finished: (slot, time, best) => {
      if (!this.fromAuthority(slot) || this.currentStage !== 'racing') return;
      const s = this.slots[slot]!;
      if (s.finish > 0 || !(time > 0)) return;
      s.finish = clamp(time, 0, TIME_MAX);
      s.best = clamp(best, 0, TIME_MAX);
      this.channel.announce({ t: 'finished', raceId: this.raceId, slot, time: s.finish, best: s.best }, 'all');
    },
    catastrophe: (index, triggeredAt, impactAt) => {
      if (!this.authority || this.disposed || !isIndex(index, INDEX_MAX) || this.catastrophesSent.has(index)) return;
      this.catastrophesSent.add(index);
      const start = clamp(triggeredAt, 0, SIM_SECONDS_MAX);
      const impact = clamp(impactAt, start, SIM_SECONDS_MAX);
      this.channel.announce(
        { t: 'cat', raceId: this.raceId, index, triggeredAt: start, impactAt: impact }, 'racing',
      );
    },
  };

  /** Whether the live authority may speak for this slot: only for AI boats. */
  private fromAuthority(slot: number): boolean {
    return this.authority !== null && !this.disposed && isIndex(slot, SLOTS - 1) && !this.slots[slot]!.human;
  }

  private authorityPacket(bytes: Uint8Array, droppable: boolean): void {
    if (!this.authority || this.disposed) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const type = messageType(view);
    const count = messageCount(view);
    let sound = type !== 0 && messageRaceId(view) === this.raceId;
    for (let i = 0; sound && i < count; i++) {
      sound = type === MSG.STATE
        ? readRecord(view, i, this.record) && !this.slots[this.record[REC.SLOT]!]!.human
        : readFx(view, i, this.effect);
    }
    if (!sound) {
      if (!this.packetRefused) this.channel.log(`race ${this.raceId}: dropped a bad packet from the race simulation`);
      this.packetRefused = true;
      return;
    }
    if (type === MSG.STATE) {
      for (let i = 0; i < count; i++) {
        readRecord(view, i, this.record);
        this.slots[this.record[REC.SLOT]!]!.tracker.trust(this.record);
      }
    }
    this.channel.relay(bytes, droppable, -1);
  }

  // ───────────────────────── helpers ─────────────────────────

  private acceptClaim(s: Slot, kind: ClaimKind, index: number, tick: number): void {
    s.claims.mark(kind, index, tick);
    this.channel.announce({ t: 'claim', raceId: this.raceId, kind, index, tick, slot: s.slot }, 'racing', s.slot);
    this.run((a) => a.receiveClaim(s.slot, kind, index, tick));
  }

  /** Claims that arrived ahead of their states (a stall, or a replay after reconnecting) can now be judged. */
  private settleWaitingClaims(s: Slot, now: number): void {
    if (s.claims.waiting.length === 0) return;
    const reached = s.tracker.history.latest().tick;
    const due = s.claims.waiting.filter((w) => w.tick <= reached && now < w.expiresAt);
    s.claims.waiting = s.claims.waiting.filter((w) => w.tick > reached && now < w.expiresAt);
    for (const w of due.sort((a, b) => a.tick - b.tick)) {
      const item = this.facts.item(w.kind, w.index)!;
      if (judgeClaim(s.tracker.history, s.claims.gap, item, w.tick) === 'accept') {
        this.acceptClaim(s, w.kind, w.index, w.tick);
        if (this.disposed) return;
      }
    }
  }

  private settleWaitingSmashes(s: Slot, now: number): void {
    if (s.smashes.length === 0) return;
    const waiting = s.smashes;
    s.smashes = [];
    // Judging again puts back those whose tick the attacker's states have still not reached.
    for (const w of waiting) {
      if (now < w.expiresAt && !this.disposed) this.smash(s.slot, w.to, w.data, now, w.expiresAt);
    }
  }

  /** Null when the hit is believable. Nothing is spent. */
  private judgeHit(
    from: number, to: number, data: SmashData | BumpData, smash: boolean, now: number,
  ): ReturnType<typeof judgeContact> | 'target' {
    const target = this.slots[to];
    if (!target || to === from || target.retired !== null) return 'target';
    return judgeContact(
      this.slots[from]!.tracker.history, target.tracker.history, data, this.serverTick(now), smash,
    );
  }

  /** Only believable hits spend these allowances, so refused ones cannot use up a victim's. */
  private spendHit(from: number, to: number, now: number): boolean {
    const bucket = (map: Map<number, TokenBucket>, key: number, rate: readonly [number, number]): TokenBucket => {
      let b = map.get(key);
      if (!b) map.set(key, (b = new TokenBucket(rate, now)));
      return b;
    };
    return bucket(this.pairBuckets, from * SLOTS + to, RACE.contactPairRate).take(now)
      && bucket(this.victimBuckets, to, RACE.contactVictimRate).take(now);
  }
}
