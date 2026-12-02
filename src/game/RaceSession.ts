/**
 * createRaceSession(): one event (arcade race, ring slalom or hazard gauntlet) on top of the simulation.
 * Owns the grid, the 3-2-1-GO countdown and Super Start, AI direction, race progress / laps / positions, the arcade
 * checkpoint clock, ring slalom scoring, finishing, the HudModel and the final RaceResults.
 *
 * Per tick (fixedStep): countdown/start rhythm -> AI inputs -> setLeaderProgress -> sim.step -> rules -> HUD.
 * Nothing is allocated per tick; everything is preallocated here. No Math.random: createRng(config.seed).
 *
 * Network races (deps.net, built by net/sync/PeerRace) share this: each machine runs the rules for the boats it owns
 * and takes everyone else's progress from the network. With deps.net absent none of that exists.
 */
import { BOAT_BY_ID } from '../boats/boatCatalog';
import type { EventBus, XYZ } from '../core/EventBus';
import type { IRaceSession, ISimulation } from '../core/contracts';
import { clamp, createRng, wrapDelta } from '../core/math';
import { createHudModel } from '../core/state';
import {
  KT, MAX_BOATS, createBoatInput, type BoatInput, type BoatState, type HudModel, type Medal, type RaceConfig,
  type RacePhase, type RaceResults, type RacerProgress, type StandingRow, type StartRating, type TrackLayout,
} from '../core/types';
import { createAIDirector } from '../ai/AIDirector';
import { inSightCone } from '../ai/RubberBand';
import type { AIArchetype, AIRaceInfo, CreateAIDirector, IAIDirector } from '../ai/types';
import type { NetSimulation, RaceNet } from '../net/contracts';
import { createSimulation } from '../physics/Simulation';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { WaterField } from '../water/AnalyticalWaves';
import { liveryColor, PLAYER_PILOT, RIVALS } from './rivals';
import { RING_MISS, RING_PASS, RingTracker } from './RingTracker';
import {
  BEAT, BOOST_AFTER, EPS, GO_DISPLAY, GO_TIME, GOOD_FUEL, PRE_ROLL, StartRhythm, expectAt, numeralAt,
  numeralProgress,
} from './StartRhythm';

export interface RaceSessionDeps {
  layout: TrackLayout;
  spline: TrackSpline;
  water: WaterField;
  bus: EventBus;
  /** Override the AI director factory (tests). Default: the real createAIDirector. */
  createAI?: CreateAIDirector;
  /** A network race: who sits where, which boats this machine owns, and the others' progress. Arcade only. */
  net?: RaceNet;
}

/** Player's grid slot in a full 12-boat arcade grid (solo modes start in slot 0). */
export const PLAYER_GRID_SLOT = 8;
export const RING_FUEL = 2.5;
export const RING_PENALTY = 2.5;
/** Rivals keep racing this long after the player finished so they can cross the line. */
export const RIVAL_GRACE = 40;
export const PHOTO_FINISH_GAP = 0.25;
const RPM_IDLE = 900;
const RPM_MAX = 9500;
/** Speed floor (m/s) used to extrapolate a DNF boat's finishing time for the standings gap. */
const MIN_ESTIMATE_SPEED = 18;

type CalloutStyle = 0 | 1 | 2 | 3;

const SILENT_AI_ARCHETYPE: AIArchetype = 'apexCarver';

export class RaceSession implements IRaceSession {
  readonly config: RaceConfig;
  readonly sim: ISimulation & NetSimulation;
  readonly player: BoatState;
  readonly hud: HudModel;
  readonly progress: RacerProgress[];

  private readonly layout: TrackLayout;
  private readonly bus: EventBus;
  private readonly director: IAIDirector;
  private readonly boats: readonly BoatState[];
  private readonly n: number;
  private readonly laps: number;
  private readonly length: number; // main-line lap length, m
  private readonly attract: boolean;
  private readonly rng: () => number;

  // Network race (null otherwise). boat 0 is the local human only when localPilot (false on the host's authority).
  private readonly net: RaceNet | null;
  private readonly localPilot: boolean;
  private readonly owned: Uint8Array; // 1: this machine runs this boat's rules (all of them outside a network race)
  private readonly remoteFinished: Uint8Array; // unowned boats whose finish has been announced

  // Per-boat static data.
  private readonly colors: string[];
  private readonly boatNames: string[];

  // Per-boat race state.
  private readonly inputs: BoatInput[];
  private readonly idleInput: BoatInput = createBoatInput();
  private readonly prevMainS: Float64Array;
  private readonly rawDist: Float64Array;
  private readonly lapsDone: Int32Array;
  private readonly lapStart: Float64Array;
  private readonly order: Int32Array; // boat ids by position
  private readonly finishIds: Int32Array;
  private finishCount = 0;
  private readonly info: AIRaceInfo;

  // Phase / clocks.
  private _phase: RacePhase = 'grid';
  private disposed = false;
  private nextNumeral = 0;
  private startRating: StartRating = 'none';
  private goodPending = false;
  private readonly rhythm = new StartRhythm();

  // Checkpoint gates and clock. Arcade announces the gates even with the clock off (classic unlimited time).
  private readonly clockEnabled: boolean;
  private readonly gatesTracked: boolean;
  private readonly cpOrder: Int32Array; // layout indices sorted by in-lap distance, finish line (s = 0) last
  private readonly cpEffS: Float64Array;
  private readonly cpBonus: Float64Array;
  private readonly cpCount: number;
  private readonly cpTotal: number;
  private cpNext = 0;

  // Ring slalom.
  private readonly rings: RingTracker | null;

  // Hot scalar state lives in a typed array: plain double fields can box a fresh HeapNumber on every store.
  private readonly f = new Float64Array(8).fill(0);
  /** s since begin() */
  private get cdTime(): number { return this.f[0]!; }
  private set cdTime(v: number) { this.f[0] = v; }
  /** s since GO */
  private get raceTime(): number { return this.f[1]!; }
  private set raceTime(v: number) { this.f[1] = v; }
  /** checkpoint clock, s (-1 when disabled) */
  private get clock(): number { return this.f[2]!; }
  private set clock(v: number) { this.f[2] = v; }
  /** accumulated ring penalty, s */
  private get penalty(): number { return this.f[3]!; }
  private set penalty(v: number) { this.f[3] = v; }
  /** raceTime when the player finished, -1 before */
  private get playerFinishedAt(): number { return this.f[4]!; }
  private set playerFinishedAt(v: number) { this.f[4] = v; }
  private get prevX(): number { return this.f[5]!; }
  private set prevX(v: number) { this.f[5] = v; }
  private get prevY(): number { return this.f[6]!; }
  private set prevY(v: number) { this.f[6] = v; }
  private get prevZ(): number { return this.f[7]!; }
  private set prevZ(v: number) { this.f[7] = v; }

  // Par times for the HUD / medals.
  private readonly parGold: number;
  private readonly parSilver: number;
  private readonly parBronze: number;

  constructor(config: RaceConfig, deps: RaceSessionDeps) {
    this.config = config;
    this.layout = deps.layout;
    this.bus = deps.bus;
    this.attract = config.attract;
    this.laps = Math.max(1, Math.floor(config.laps));
    this.length = deps.spline.mainLength;
    this.rng = createRng(config.seed);
    this.playerFinishedAt = -1;
    const net = deps.net ?? null;
    this.net = net;
    this.localPilot = net ? net.localPilot : true;
    const solo = config.mode !== 'arcade';
    const opponents = net ? net.seats.length - 1
      : solo ? 0 : clamp(Math.floor(config.opponents), 0, MAX_BOATS - 1);

    const sim = createSimulation({
      layout: deps.layout, spline: deps.spline, water: deps.water, bus: deps.bus, mode: config.mode,
      seed: config.seed,
    });
    this.sim = sim;
    const playerSpec = BOAT_BY_ID[net ? net.seats[0]!.boat : config.playerBoat];
    if (net) {
      for (let i = 0; i < net.seats.length; i++) {
        const seat = net.seats[i]!;
        sim.addBoat(BOAT_BY_ID[seat.boat], {
          pilot: seat.pilot, livery: seat.livery, isPlayer: i === 0 && net.localPilot,
        });
      }
      this.player = sim.boats[0]!;
    } else {
      this.player = sim.addBoat(playerSpec, { pilot: PLAYER_PILOT, livery: config.playerLivery, isPlayer: true });
      for (let i = 0; i < opponents; i++) {
        const r = RIVALS[i]!;
        sim.addBoat(r.spec, { pilot: r.name, livery: r.livery, isPlayer: false });
      }
    }
    this.boats = sim.boats;
    const n = this.boats.length;
    this.n = n;
    this.owned = new Uint8Array(n).fill(1);
    if (net) for (let i = 0; i < n; i++) this.owned[i] = net.owns(i) ? 1 : 0;
    this.remoteFinished = new Uint8Array(n);

    if (net) {
      this.colors = net.seats.map((seat) => liveryColor(seat.boat, seat.livery, seat.gold));
      this.boatNames = net.seats.map((seat) => BOAT_BY_ID[seat.boat].name);
      // The host decided the grid.
      for (let i = 0; i < n; i++) sim.placeOnGrid(this.boats[i]!, net.seats[i]!.gridSlot, n);
    } else {
      this.colors = [liveryColor(config.playerBoat, config.playerLivery, config.goldLivery)];
      this.boatNames = [playerSpec.name];
      for (let i = 0; i < opponents; i++) {
        this.colors.push(RIVALS[i]!.color);
        this.boatNames.push(RIVALS[i]!.spec.name);
      }

      // Grid: the player at slot 8 (arcade) or 0 (solo); rivals fill the rest, quicker pilots toward the front.
      const playerSlot = solo ? 0 : Math.min(PLAYER_GRID_SLOT, n - 1);
      const rivalIds: number[] = [];
      const key: number[] = [0];
      for (let i = 1; i < n; i++) {
        rivalIds.push(i);
        key[i] = 1 - RIVALS[i - 1]!.skill + (this.rng() - 0.5) * 0.6;
      }
      rivalIds.sort((a, b) => key[a]! - key[b]! || a - b);
      const freeSlots: number[] = [];
      for (let s = 0; s < n; s++) if (s !== playerSlot) freeSlots.push(s);
      sim.placeOnGrid(this.player, playerSlot, n);
      for (let k = 0; k < rivalIds.length; k++) sim.placeOnGrid(this.boats[rivalIds[k]!]!, freeSlots[k]!, n);
    }

    // AI.
    const makeAI = deps.createAI ?? createAIDirector;
    this.director = makeAI({ sim, layout: deps.layout, spline: deps.spline });
    // Which rivals the player can see (it masks the rubber band) is decided from sim state, so races replay the same
    // at any frame rate, preset or camera. The host's authority asks the same of every human.
    const humans = net?.humans ?? null;
    this.director.setVisibilityProbe(
      humans ? (boat) => this.seenByAny(humans, boat) : (boat) => inSightCone(this.player, boat),
    );
    if (net) {
      for (let i = 0; i < n; i++) {
        const ai = net.seats[i]!.ai;
        if (ai !== null && this.owned[i]) {
          this.director.addRacer(this.boats[i]!, ai, (this.rng() * 4294967296) >>> 0);
        }
      }
    } else {
      if (this.attract) {
        this.player.aiDriven = true; // the backdrop's boat 0 is a rival to the hidden routes, like the other eleven
        this.director.addRacer(this.player, SILENT_AI_ARCHETYPE, (this.rng() * 4294967296) >>> 0);
      }
      for (let i = 1; i < n; i++) {
        this.director.addRacer(this.boats[i]!, RIVALS[i - 1]!.archetype, (this.rng() * 4294967296) >>> 0);
      }
    }

    // Per-boat state.
    this.inputs = [];
    for (let i = 0; i < n; i++) this.inputs.push(createBoatInput());
    this.prevMainS = new Float64Array(n);
    this.rawDist = new Float64Array(n);
    this.lapsDone = new Int32Array(n);
    this.lapStart = new Float64Array(n);
    this.order = new Int32Array(n);
    this.finishIds = new Int32Array(n);
    this.progress = [];
    for (let i = 0; i < n; i++) {
      const b = this.boats[i]!;
      const d0 = wrapDelta(b.cursor.mainS, 0, this.length);
      this.prevMainS[i] = b.cursor.mainS;
      this.rawDist[i] = d0;
      this.order[i] = i;
      this.progress.push({
        boat: i, lap: 1, distance: d0, lapTime: 0, lapTimes: [], bestLap: 0, totalTime: 0, position: i + 1,
        finished: false, finishTime: 0, nextCheckpoint: 0,
      });
    }
    this.sortPositions();
    this.info = {
      progress: this.progress, playerId: 0, racing: false, cruiseFinished: false, lapCount: this.laps, time: 0, humans,
    };

    // Checkpoint clock. A checkpoint with s = 0 is the finish line: it pays out when a lap completes.
    const cps = deps.layout.checkpoints;
    this.cpCount = cps.length;
    const idx: number[] = cps.map((_, i) => i);
    const eff = (i: number): number => (cps[i]!.s > 0 ? Math.min(cps[i]!.s, this.length) : this.length);
    idx.sort((a, b) => eff(a) - eff(b) || a - b);
    this.cpOrder = Int32Array.from(idx);
    this.cpEffS = Float64Array.from(idx.map(eff));
    this.cpBonus = Float64Array.from(idx.map((i) => cps[i]!.bonus));
    const hasFinishCp = cps.some((c) => c.s <= 0);
    this.cpTotal = Math.max(0, this.laps * this.cpCount - (hasFinishCp ? 1 : 0));
    this.clockEnabled = config.checkpointTimer && !this.attract;
    this.gatesTracked = this.clockEnabled || (config.mode === 'arcade' && !this.attract);
    this.clock = this.clockEnabled ? deps.layout.initialCountdown : -1;

    this.rings = config.mode === 'slalom' && deps.layout.rings.length > 0
      ? new RingTracker(deps.layout, deps.spline, this.laps) : null;

    const par = deps.layout.par;
    if (config.mode === 'slalom') {
      [this.parGold, this.parSilver, this.parBronze] = par.slalom;
    } else if (config.mode === 'gauntlet') {
      [this.parGold, this.parSilver, this.parBronze] = par.gauntlet;
    } else {
      this.parGold = par.race;
      this.parSilver = par.race * 1.06;
      this.parBronze = par.race * 1.14;
    }

    this.hud = createHudModel();
    this.hud.mode = config.mode;
    this.hud.racerCount = n;
    this.hud.lapCount = this.laps;
    this.hud.parGold = this.parGold;
    this.hud.parSilver = this.parSilver;
    this.hud.parBronze = this.parBronze;
    this.hud.baseKt = playerSpec.baseKt;
    this.hud.overdriveKt = playerSpec.overdriveKt;
    this.hud.ringsTotal = this.rings ? this.rings.total : 0;
    this.hud.hazardReadyAt = this.sim.world.hazardReadyAt;
    for (let i = 0; i < this.hud.rivals.length; i++) {
      const r = this.hud.rivals[i]!;
      r.active = i + 1 < n;
      if (i + 1 < n) r.color = this.colors[i + 1]!;
    }
    this.prevX = this.player.position.x;
    this.prevY = this.player.position.y;
    this.prevZ = this.player.position.z;
    this.fillHud();
  }

  get phase(): RacePhase { return this._phase; }

  // ───────────────────────────── control ─────────────────────────────

  begin(): void {
    if (this._phase !== 'grid' || this.disposed) return;
    this._phase = 'countdown';
    this.cdTime = 0;
    this.nextNumeral = 0;
    this.rhythm.reset();
    this.fillHud();
  }

  /**
   * Ignored. The session installs its own pure rule (inSightCone) when it is built; letting a camera frustum replace it
   * made race results depend on how often the screen was drawn. Kept because IRaceSession still declares it.
   */
  setVisibilityProbe(_probe: (boat: BoatState) => boolean): void {
    // deliberately empty
  }

  fixedStep(playerInput: BoatInput, dt: number): void {
    if (this.disposed) return;
    const wasCountdown = this._phase === 'countdown';
    if (wasCountdown) this.stepCountdown(playerInput);
    else if (this.goodPending) this.stepGoodWindow(playerInput);

    // Inputs. Frozen grid boats ignore the player's controls; a pending reset must not teleport them off the grid.
    const phase = this._phase;
    const inputs = this.inputs;
    if (!this.attract && this.localPilot) {
      if (phase === 'grid' || phase === 'countdown') {
        playerInput.reset = false;
        inputs[0] = this.idleInput;
      } else {
        inputs[0] = playerInput;
      }
    }
    const info = this.info;
    // The authority's AI keep racing through the results: players are still watching them.
    info.racing = phase === 'racing' || (phase === 'finished' && (!this.localPilot || this.rivalsMayRace()));
    // Finishers stay under way for the podium shot, which a timed-out race has too.
    info.cruiseFinished = phase === 'finished' || phase === 'failed';
    info.time = this.sim.time;
    this.director.update(inputs, dt, info);

    // In a network race only the authority arms catastrophes; clients are told when.
    if (!this.net || this.net.armsCatastrophes) {
      const leader = this.order[0]!;
      this.sim.setLeaderProgress(this.progress[leader]!.lap, this.boats[leader]!.sample.mainS);
    }
    this.sim.step(inputs, dt);

    if (phase === 'racing' || phase === 'finished') this.updateRules(dt);
    else if (phase !== 'failed') this.integrateProgress();
    if (wasCountdown && this._phase === 'countdown') this.cdTime += dt;
    this.prevX = this.player.position.x;
    this.prevY = this.player.position.y;
    this.prevZ = this.player.position.z;
    this.fillHud();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.director.dispose();
  }

  /** Ends the race as it stands and returns the standings (the host's authority, when the end rule is met). */
  finishNow(): RaceResults {
    if (this._phase !== 'failed') this._phase = 'finished';
    return this.results()!;
  }

  private seenByAny(viewers: readonly number[], boat: BoatState): boolean {
    for (let i = 0; i < viewers.length; i++) {
      const viewer = this.boats[viewers[i]!];
      if (viewer && inSightCone(viewer, boat)) return true;
    }
    return false;
  }

  // ───────────────────────────── countdown / start ─────────────────────────────

  private stepCountdown(input: BoatInput): void {
    const t = this.cdTime;
    if (!this.attract && this.localPilot) this.rhythm.feed(t, input);
    while (this.nextNumeral < 3 && t >= PRE_ROLL + this.nextNumeral * BEAT - EPS) {
      this.emit('countdown', -1, 3 - this.nextNumeral);
      this.nextNumeral++;
    }
    if (t >= GO_TIME - EPS) this.go();
  }

  private go(): void {
    this._phase = 'racing';
    this.raceTime = 0;
    this.emit('race:start');
    this.emit('countdown', -1, 0);
    const player = this.player;
    if (this.attract) {
      this.sim.launchStart(player, this.rng() * 0.5);
    } else if (this.localPilot) {
      const r = this.rhythm;
      let rating = 0;
      let fuel = 0;
      let strength = 0;
      if (r.isSuper()) {
        rating = 2;
        fuel = r.superFuel();
        strength = 1;
      } else if (r.goodBeforeGo()) {
        rating = 1;
        fuel = GOOD_FUEL;
        strength = 0.5;
      } else {
        this.goodPending = true; // a Boost tap in the first 60 ms after GO still earns a Good Start
      }
      this.sim.launchStart(player, strength);
      if (fuel > 0) this.sim.grantFuel(player, fuel);
      if (!this.goodPending) this.announceStart(rating, fuel);
    }
    for (let i = this.localPilot ? 1 : 0; i < this.n; i++) {
      if (this.owned[i]) this.sim.launchStart(this.boats[i]!, this.rng() * 0.5);
    }
    if (this.rings) this.rings.begin(this.progress[0]!.distance);
    // Checkpoints already behind the start position do not pay out.
    while (this.cpNext < this.cpTotal && this.cpThreshold(this.cpNext) < this.progress[0]!.distance) this.cpNext++;
  }

  /** First 60 ms after GO: the Boost-tap half of the accessibility 'good start' window. */
  private stepGoodWindow(input: BoatInput): void {
    const t = GO_TIME + this.raceTime;
    this.rhythm.feed(t, input);
    if (this.rhythm.boostEdge && this.rhythm.throttleHeld && t <= GO_TIME + BOOST_AFTER + EPS) {
      this.goodPending = false;
      this.sim.launchStart(this.player, 0.5);
      this.sim.grantFuel(this.player, GOOD_FUEL);
      this.announceStart(1, GOOD_FUEL);
    } else if (t > GO_TIME + BOOST_AFTER + EPS) {
      this.goodPending = false;
      this.announceStart(0, 0);
    }
  }

  private announceStart(rating: number, fuel: number): void {
    this.startRating = rating === 2 ? 'super' : rating === 1 ? 'good' : 'none';
    this.emit('superstart', 0, rating, this.player.position, fuel);
    if (rating === 2) this.callout(`SUPER START +${Math.round(fuel)}s!`, 1);
    else if (rating === 1) this.callout(`GOOD START +${Math.round(fuel)}s`, 0);
  }

  private rivalsMayRace(): boolean {
    if (this.playerFinishedAt < 0 || this.raceTime - this.playerFinishedAt > RIVAL_GRACE) return false;
    for (let i = 1; i < this.n; i++) if (!this.progress[i]!.finished) return true;
    return false;
  }

  // ───────────────────────────── progress and rules ─────────────────────────────

  /** Distance bookkeeping only (grid / countdown): boats are frozen but may drift a little. */
  private integrateProgress(): void {
    for (let i = 0; i < this.n; i++) if (this.owned[i]) this.advanceDistance(i);
    if (this.net) this.net.writeRemoteProgress(this.progress);
    this.sortPositions();
  }

  /** Returns the distance before this tick. */
  private advanceDistance(i: number): number {
    const p = this.progress[i]!;
    const before = p.distance;
    if (p.finished) return before;
    const ms = this.boats[i]!.sample.mainS;
    if (ms === ms) {
      const inc = wrapDelta(ms, this.prevMainS[i]!, this.length);
      this.prevMainS[i] = ms;
      const raw = this.rawDist[i]! + inc;
      this.rawDist[i] = raw;
      if (raw > before) p.distance = raw; // monotone: jitter and reversing never lose ground
    }
    return before;
  }

  private updateRules(dt: number): void {
    const L = this.length;
    const t1 = this.raceTime + dt;
    const t0 = this.raceTime;
    this.raceTime = t1;
    this.finishCount = 0;
    let playerDone = this.progress[0]!.finished;
    for (let i = 0; i < this.n; i++) {
      const p = this.progress[i]!;
      if (!this.owned[i] || p.finished) continue;
      const prevD = this.advanceDistance(i);
      const d = p.distance;
      const isPlayer = i === 0 && !this.attract && this.localPilot;
      if (isPlayer) this.playerRules(dt, d);

      // Laps and finish.
      let done = this.lapsDone[i]!;
      while ((this.attract || done < this.laps) && d >= (done + 1) * L) {
        const boundary = (done + 1) * L;
        const frac = d > prevD ? clamp((boundary - prevD) / (d - prevD), 0, 1) : 1;
        const tc = t0 + frac * dt;
        const lapTime = tc - this.lapStart[i]!;
        p.lapTimes.push(lapTime);
        if (p.bestLap <= 0 || lapTime < p.bestLap) p.bestLap = lapTime;
        this.lapStart[i] = tc;
        done++;
        this.lapsDone[i] = done;
        if (done >= this.laps && !this.attract) {
          p.finished = true;
          p.lap = this.laps;
          p.finishTime = tc + (isPlayer ? this.penalty : 0);
          p.totalTime = p.finishTime;
          p.lapTime = lapTime;
          this.boats[i]!.finished = true;
          this.finishIds[this.finishCount++] = i;
          break;
        }
        p.lap = Math.min(this.laps, done + 1);
        if (isPlayer) {
          this.emit('lap', 0, p.lap, this.player.position, lapTime);
          if (p.lap === this.laps && this.laps > 1) this.emit('finallap', 0);
        }
      }
      if (!p.finished) {
        p.lap = Math.min(this.laps, done + 1);
        p.lapTime = t1 - this.lapStart[i]!;
        p.totalTime = t1 + (isPlayer ? this.penalty : 0);
      }
    }
    if (this.net) this.takeRemoteProgress(this.net);
    this.sortPositions();

    // Finish events, in finishing order.
    if (this.finishCount > 0) {
      const ids = this.finishIds;
      for (let a = 1; a < this.finishCount; a++) {
        const id = ids[a]!;
        let b = a - 1;
        while (b >= 0 && this.progress[ids[b]!]!.position > this.progress[id]!.position) {
          ids[b + 1] = ids[b]!;
          b--;
        }
        ids[b + 1] = id;
      }
      for (let a = 0; a < this.finishCount; a++) {
        const id = ids[a]!;
        const p = this.progress[id]!;
        const place = this.net ? this.net.announcedPosition(id, p.position) : p.position;
        this.emit('finish', id, place, this.boats[id]!.position, p.finishTime);
        if (id === 0) playerDone = true;
      }
    }

    if (playerDone && this.localPilot && this._phase === 'racing') {
      this._phase = 'finished';
      this.playerFinishedAt = this.raceTime;
      this.emit('race:over', -1, 0);
    } else if (this._phase === 'racing' && this.clockEnabled && this.clock <= 0 && !this.attract) {
      this.clock = 0;
      this._phase = 'failed';
      this.emit('timeout', 0, 0, this.player.position);
      this.emit('race:over', -1, 1);
    }
  }

  /** The boats this machine does not own: their progress from the network, and each new finish noted once. */
  private takeRemoteProgress(net: RaceNet): void {
    net.writeRemoteProgress(this.progress);
    for (let i = 0; i < this.n; i++) {
      if (this.owned[i] || this.remoteFinished[i] || !this.progress[i]!.finished) continue;
      this.remoteFinished[i] = 1;
      this.boats[i]!.finished = true;
      this.finishIds[this.finishCount++] = i;
    }
  }

  /** Player-only rules for this tick: checkpoint gates (and their clock) and ring slalom scoring. */
  private playerRules(dt: number, distance: number): void {
    if (this.gatesTracked) {
      const timed = this.clockEnabled;
      if (timed) this.clock -= dt;
      while (this.cpNext < this.cpTotal && distance >= this.cpThreshold(this.cpNext)) {
        const k = this.cpNext % this.cpCount;
        this.cpNext++;
        const bonus = timed ? this.cpBonus[k]! : 0;
        if (timed) this.clock += bonus;
        const cp = this.layout.checkpoints[this.cpOrder[k]!]!;
        this.emit('checkpoint', 0, bonus, this.player.position, 0, -1, cp.name);
        // Without a clock the HUD clock widget shows its own CHECKPOINT! banner for the zero bonus.
        if (timed) this.callout('CHECKPOINT!', 0);
      }
      this.progress[0]!.nextCheckpoint = this.cpNext >= this.cpTotal ? this.cpCount : this.cpOrder[this.cpNext % this.cpCount]!;
    }
    const rings = this.rings;
    if (rings && !rings.done) {
      const b = this.player;
      rings.update(
        this.prevX, this.prevY, this.prevZ, b.position.x, b.position.y, b.position.z, b.sample.branch,
        distance, distance >= this.laps * this.length,
      );
      for (let k = 0; k < rings.resolved; k++) {
        const kind = rings.kind[k]!;
        if (kind === RING_PASS) {
          this.sim.grantFuel(b, RING_FUEL);
          this.ev.x = rings.px[k]!;
          this.ev.y = rings.py[k]!;
          this.ev.z = rings.pz[k]!;
          const combo = rings.comboAfter[k]!;
          this.emit('ring:pass', 0, combo, this.ev, 0, rings.ringIndex[k]!);
          this.callout(combo >= 3 ? `RING x${combo}` : 'RING!', combo >= 5 && combo % 5 === 0 ? 1 : 0);
        } else if (kind === RING_MISS) {
          b.fuel = 0; // drains 100% of stored surge (free hyper-surge too); Overdrive shuts itself off
          b.hyperSurge = 0;
          this.penalty += RING_PENALTY;
          this.emit('ring:miss', 0, 0, null, 0, rings.ringIndex[k]!);
          this.callout(`RING MISSED +${RING_PENALTY.toFixed(1)}s`, 2);
        }
      }
    }
  }

  private cpThreshold(g: number): number {
    const lap = Math.floor(g / this.cpCount);
    return lap * this.length + this.cpEffS[g - lap * this.cpCount]!;
  }

  /** Finished boats first by finish time, then everyone else by race distance. */
  private sortPositions(): void {
    const ord = this.order;
    const n = this.n;
    for (let i = 1; i < n; i++) {
      const id = ord[i]!;
      let j = i - 1;
      while (j >= 0 && this.ahead(id, ord[j]!)) {
        ord[j + 1] = ord[j]!;
        j--;
      }
      ord[j + 1] = id;
    }
    for (let r = 0; r < n; r++) this.progress[ord[r]!]!.position = r + 1;
  }

  private ahead(a: number, b: number): boolean {
    const pa = this.progress[a]!;
    const pb = this.progress[b]!;
    if (pa.finished !== pb.finished) return pa.finished;
    if (pa.finished) return pa.finishTime < pb.finishTime || (pa.finishTime === pb.finishTime && a < b);
    return pa.distance > pb.distance || (pa.distance === pb.distance && a < b);
  }

  // ───────────────────────────── events ─────────────────────────────

  private readonly ev: XYZ = { x: 0, y: 0, z: 0 };

  private emit(
    type: Parameters<EventBus['emit']>[0], boat = -1, value = 0, pos: XYZ | null = null, value2 = 0,
    other = -1, text = '',
  ): void {
    if (this.attract) return; // the title-screen backdrop must not trigger the announcer or race music
    this.bus.emit(type, boat, value, pos, value2, other, text);
  }

  private callout(text: string, style: CalloutStyle): void {
    this.emit('callout', -1, style, null, 0, -1, text);
  }

  // ───────────────────────────── HUD ─────────────────────────────

  private fillHud(): void {
    const h = this.hud;
    const b = this.player;
    const p = this.progress[0]!;
    const phase = this._phase;
    h.phase = phase;
    h.position = p.position;
    h.lap = p.lap;
    h.lapTime = p.lapTime;
    h.totalTime = p.finished ? p.finishTime : this.raceTime > 0 ? this.raceTime + this.penalty : 0;
    h.bestLap = p.bestLap;
    h.checkpointTime = this.clockEnabled
      ? (phase === 'grid' || phase === 'countdown' ? this.layout.initialCountdown : Math.max(0, this.clock))
      : -1;
    h.speedKt = b.speed / KT;
    h.overspeed = b.overspeed;
    h.fuel = b.fuel;
    h.overdrive = b.overdrive;
    h.hyperSurge = b.hyperSurge;
    h.rpm01 = clamp((b.rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE), 0, 1);
    h.airborne = b.airborne;
    h.airTime = b.airTime;
    h.slipstream = b.slipstream;

    // Countdown gauge.
    let t = -1;
    if (phase === 'countdown') t = this.cdTime;
    else if (phase !== 'grid' && this.raceTime < GO_DISPLAY + 0.5) t = GO_TIME + this.raceTime;
    if (t < 0) {
      h.countdown = -1;
      h.countdownT = 0;
      h.startExpect = 'none';
    } else {
      h.countdown = numeralAt(t);
      h.countdownT = numeralProgress(t);
      h.startExpect = this.attract ? 'none' : expectAt(t);
    }
    h.startRating = this.startRating;

    const rings = this.rings;
    h.ringsPassed = rings ? rings.passed : 0;
    h.ringsTotal = rings ? rings.total : 0;
    h.ringCombo = rings ? rings.combo : 0;
    h.penaltyTime = this.penalty;

    h.playerX = b.position.x;
    h.playerZ = b.position.z;
    h.playerYaw = b.yaw;
    h.mainS = b.sample.mainS;
    h.simTime = this.sim.time;
    const rivals = h.rivals;
    for (let i = 1; i < this.n; i++) {
      const r = rivals[i - 1]!;
      const rb = this.boats[i]!;
      r.x = rb.position.x;
      r.z = rb.position.z;
      r.position = this.progress[i]!.position;
    }
  }

  // ───────────────────────────── results ─────────────────────────────

  /**
   * true once the standings can no longer change: the player failed, or every rival has crossed the line (or the
   * rival grace period ran out). results() is available earlier (provisional, rivals' times are estimates):
   * show the results screen right away, but record championship points and decide `photoFinish` only when this
   * is true.
   */
  get resultsFinal(): boolean {
    return this._phase === 'failed' || (this._phase === 'finished' && !this.rivalsMayRace());
  }

  results(): RaceResults | null {
    const phase = this._phase;
    if (phase !== 'finished' && phase !== 'failed') return null;
    const failed = phase === 'failed';
    const cfg = this.config;
    const p0 = this.progress[0]!;
    const total = this.laps * this.length;

    // Estimated finishing time of everyone (actual for finishers).
    const est: number[] = [];
    for (let i = 0; i < this.n; i++) {
      const p = this.progress[i]!;
      if (p.finished) est.push(p.finishTime);
      else {
        const speed = Math.max(this.boats[i]!.speed, MIN_ESTIMATE_SPEED);
        est.push(this.raceTime + Math.max(0, total - p.distance) / speed);
      }
    }
    // Finished boats keep their finishing order; the rest are ranked by their estimated finishing time so that
    // positions and gaps always agree.
    const rank = Array.from(this.order).slice(0, this.n);
    rank.sort((a, b) => {
      const fa = this.progress[a]!.finished;
      const fb = this.progress[b]!.finished;
      if (fa !== fb) return fa ? -1 : 1;
      return est[a]! - est[b]! || this.progress[a]!.position - this.progress[b]!.position;
    });
    const winner = rank[0]!;
    const winnerTime = est[winner]!;
    const standings: StandingRow[] = [];
    for (let r = 0; r < this.n; r++) {
      const id = rank[r]!;
      const p = this.progress[id]!;
      standings.push({
        boat: id,
        pilot: this.boats[id]!.pilot,
        boatName: this.boatNames[id]!,
        position: r + 1,
        totalTime: p.finished ? p.finishTime : 0,
        gap: Math.max(0, est[id]! - winnerTime),
        bestLap: p.bestLap,
        color: this.colors[id]!,
        isPlayer: id === 0,
      });
    }

    const totalTime = failed ? this.raceTime + this.penalty : p0.finishTime;
    let medal: Medal | null = null;
    if (!failed) {
      if (cfg.mode === 'arcade') {
        medal = p0.position === 1 ? 'gold' : p0.position === 2 ? 'silver' : p0.position === 3 ? 'bronze' : null;
      } else {
        medal = totalTime <= this.parGold ? 'gold' : totalTime <= this.parSilver ? 'silver'
          : totalTime <= this.parBronze ? 'bronze' : null;
      }
    }
    // A photo finish is the player's own: a close pair further up the order does not raise the banner.
    let photo = false;
    if (this.n > 1 && (rank[0] === 0 || rank[1] === 0)) {
      const a = this.progress[rank[0]!]!;
      const b = this.progress[rank[1]!]!;
      photo = a.finished && b.finished && b.finishTime - a.finishTime <= PHOTO_FINISH_GAP;
    }
    return {
      config: cfg,
      failed,
      position: p0.position,
      totalTime,
      bestLap: p0.bestLap,
      medal,
      standings,
      penaltyTime: this.penalty,
      ringsPassed: this.rings ? this.rings.passed : 0,
      ringsTotal: this.rings ? this.rings.total : 0,
      photoFinish: photo,
    };
  }
}

export function createRaceSession(config: RaceConfig, deps: RaceSessionDeps): IRaceSession & RaceSession {
  return new RaceSession(config, deps);
}
