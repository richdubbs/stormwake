/**
 * A HUMAN-LIKE lap pilot for the course reviews: it plays a whole event (arcade race, slalom, gauntlet) on the real
 * RaceSession, the real physics and the catalog waves, as a mid-skill keyboard player would, and reports what the player
 * would have met: stuck spots, resets and why, the checkpoint clock, wall scrapes by place, the lap times, the
 * catastrophes and the hidden routes entered by chance.
 *
 * What makes it human (all of it switchable):
 *  - the LINE and the obstacle choices come from the game's own AI (it knows where the water and the rocks are), but
 *    every command reaches the boat `delayS` (0.2 s) late, like a person reacting;
 *  - STEERING is a keyboard: full lock either way or none, a key is held at least 0.1 s, then the game's own 45 ms
 *    smoothing (src/core/InputManager.ts). A slowly wandering noise on the wanted steering makes the line imperfect;
 *  - the PACE is held `pace` (0.88 by default) of the AI's own speed at the same place, by lifting and braking, so a lap
 *    is 10-15 percent slower than the AI par; boost is pressed when the AI would press it, 0.2 s late;
 *  - a person RESETS: the AI's stuck rule (under 6 kt for 2.5 s, off the water, upside down) stands for the reset key;
 *    each one is recorded with its place.
 *
 * Nothing here is random but the seeded generators: the same options give the same lap.
 *
 *   const r = runHumanRace({ track: 'frostmaw', mode: 'arcade', boat: 'valkyrie', seed: 1 });
 *   expect(r.resets).toEqual([]);
 */
import { createAIDirector } from '../../src/ai/AIDirector';
import { EventBus } from '../../src/core/EventBus';
import { createRng } from '../../src/core/math';
import {
  FIXED_DT, KT, createBoatInput, type BoatId, type BoatInput, type EventMode, type PlayableTrackId, type TrackLayout,
} from '../../src/core/types';
import { createRaceSession, type RaceSession } from '../../src/game/RaceSession';
import { defaultRaceConfig } from '../../src/game/config';
import { getTrackLayout } from '../../src/tracks/layouts';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';
import { WaterField } from '../../src/water/AnalyticalWaves';

// ───────────────────────────── the human ─────────────────────────────

export interface HumanOptions {
  /** Reaction delay of every command, s. Default 0.2. */
  delayS?: number;
  /** true (default): keyboard steering (full lock, tapped); false: an analogue stick. */
  keyboard?: boolean;
  /** Wanted speed as a fraction of the AI's own speed at the same place. 1 = no governor. Default 0.88. */
  pace?: number;
  /** Amplitude of the wandering steering noise (0 = none). Default 0.25. */
  noise?: number;
  /** Seed of the pilot's own generator (key hold times, noise). Default 1. */
  seed?: number;
}

const STEER_ON = 0.3;
const STEER_OFF = 0.12;
const STEER_TAU = 0.045;
const MIN_HOLD_S = 0.1;

interface Cmd { steer: number; throttle: number; brake: number; pitch: number; boost: boolean; jump: boolean }

/** Turns the AI's wanted input into what a keyboard player's hands would send. One per boat. */
export class HumanHands {
  private readonly delayN: number;
  private readonly ring: Cmd[];
  private head = 0;
  private readonly rng: () => number;
  private key = 0;
  private holdLeft = 0;
  private noise = 0;
  private steer = 0;
  private readonly keyboard: boolean;
  private readonly noiseAmp: number;
  readonly pace: number;

  constructor(o: HumanOptions = {}) {
    const delay = o.delayS ?? 0.2;
    this.delayN = Math.max(1, Math.round(delay / FIXED_DT));
    this.ring = Array.from({ length: this.delayN }, () => ({ steer: 0, throttle: 0, brake: 0, pitch: 0, boost: false, jump: false }));
    this.rng = createRng((o.seed ?? 1) * 104729 + 17);
    this.keyboard = o.keyboard ?? true;
    this.noiseAmp = o.noise ?? 0.25;
    this.pace = o.pace ?? 0.88;
  }

  /** Forget the pending commands (a reset: the person looks again). */
  flush(): void {
    for (const c of this.ring) { c.steer = 0; c.throttle = 1; c.brake = 0; c.pitch = 0; c.boost = false; c.jump = false; }
    this.key = 0;
    this.holdLeft = 0;
    this.steer = 0;
  }

  /**
   * @param want  what the AI would send this tick
   * @param speed boat speed, m/s
   * @param refSpeed the AI's own speed at this place, m/s (0: no governor)
   */
  act(want: BoatInput, speed: number, refSpeed: number, out: BoatInput): void {
    const slot = this.ring[this.head]!;
    // the oldest command is the one about to be overwritten: what the AI wanted `delayN` ticks ago
    const cur: Cmd = { steer: slot.steer, throttle: slot.throttle, brake: slot.brake, pitch: slot.pitch, boost: slot.boost, jump: slot.jump };
    slot.steer = want.steer; slot.throttle = want.throttle; slot.brake = want.brake; slot.pitch = want.pitch;
    slot.boost = want.boost; slot.jump = want.jump;
    this.head = (this.head + 1) % this.delayN;

    // a slowly wandering error in the wanted steering: the imperfect line
    this.noise += (-this.noise * FIXED_DT) / 0.8 + (this.rng() - 0.5) * 2 * this.noiseAmp * 0.28;
    const wanted = cur.steer + this.noise;
    if (this.keyboard) {
      this.holdLeft -= FIXED_DT;
      if (this.holdLeft <= 0) {
        const dir = this.key === 0 ? (wanted > STEER_ON ? 1 : wanted < -STEER_ON ? -1 : 0)
          : this.key > 0 ? (wanted > STEER_OFF ? 1 : wanted < -STEER_ON ? -1 : 0)
            : (wanted < -STEER_OFF ? -1 : wanted > STEER_ON ? 1 : 0);
        if (dir !== this.key) {
          this.key = dir;
          this.holdLeft = MIN_HOLD_S + this.rng() * 0.05;
        }
      }
      this.steer += (this.key - this.steer) * (1 - Math.exp(-FIXED_DT / STEER_TAU));
    } else {
      this.steer = Math.max(-1, Math.min(1, wanted));
    }
    out.steer = this.steer;
    out.pitch = cur.pitch;
    out.boost = cur.boost;
    out.jump = cur.jump;
    out.reset = false;

    // pace: lift above the wanted speed, brake well above it; a keyboard brake is all or nothing
    let throttle = cur.throttle;
    let brake = cur.brake > 0.15 ? 1 : 0;
    if (refSpeed > 0 && this.pace < 1 && !cur.boost) {
      const want = refSpeed * this.pace;
      if (speed > want) throttle = 0;
      if (speed > want + 10 * KT) brake = 1;
    }
    out.throttle = throttle;
    out.brake = brake;
  }
}

// ───────────────────────────── the AI's own pace, per place ─────────────────────────────

interface Profile { bin: number; speed: Float32Array; length: number }
const profiles = new Map<string, Profile>();
const PROFILE_BIN_M = 20;

/** The speed the AI itself holds at each place of the lap (m/s), from one solo AI lap (gauntlet, so the hazards are in). */
export function referenceProfile(track: PlayableTrackId, boat: BoatId): Profile {
  const key = `${track}:${boat}`;
  const have = profiles.get(key);
  if (have) return have;
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const bus = new EventBus();
  const cfg = defaultRaceConfig(track, 'gauntlet', boat, 0);
  const ses = createRaceSession(cfg, { layout, spline, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: ses.sim, layout, spline });
  driver.addRacer(ses.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = [createBoatInput()];
  const L = spline.mainLength;
  const n = Math.ceil(L / PROFILE_BIN_M);
  const sum = new Float64Array(n);
  const cnt = new Float64Array(n);
  ses.begin();
  const info = { progress: ses.progress, playerId: 0, racing: false, lapCount: 1, time: 0 };
  for (let tick = 0; tick < Math.round(400 / FIXED_DT) && ses.phase !== 'failed'; tick++) {
    if (ses.phase === 'finished') break;
    info.racing = ses.phase === 'racing';
    info.time = ses.sim.time;
    driver.update(inputs, FIXED_DT, info);
    ses.fixedStep(inputs[0]!, FIXED_DT);
    if (ses.phase === 'racing') {
      const b = ses.player;
      const k = Math.min(n - 1, Math.max(0, Math.floor(b.sample.mainS / PROFILE_BIN_M)));
      sum[k]! += b.speed;
      cnt[k]! += 1;
    }
  }
  driver.dispose();
  ses.dispose();
  const speed = new Float32Array(n);
  let last = 40;
  for (let i = 0; i < n; i++) {
    if (cnt[i]! > 0) last = sum[i]! / cnt[i]!;
    speed[i] = last;
  }
  const p: Profile = { bin: PROFILE_BIN_M, speed, length: L };
  profiles.set(key, p);
  return p;
}

/** The reference speed `ahead` metres past main distance `s`. */
export function refSpeedAt(p: Profile, s: number, ahead: number): number {
  const x = (((s + ahead) % p.length) + p.length) % p.length;
  return p.speed[Math.min(p.speed.length - 1, Math.floor(x / p.bin))]!;
}

// ───────────────────────────── one event, driven ─────────────────────────────

export interface HumanRaceOptions {
  track: PlayableTrackId;
  mode?: EventMode;
  boat?: BoatId;
  /** The race seed (the grid order, the rivals' choices). Default 1. */
  seed?: number;
  laps?: number;
  /** Rivals next to the player. Default: the mode's own (11 in arcade, 0 solo). */
  opponents?: number;
  /** false: the player's boat is driven by the plain AI (a reference run). Default true. */
  human?: boolean;
  hands?: HumanOptions;
  /** Stop after this many simulated seconds. Default 420. */
  maxSimS?: number;
  /** Replace the layout (a test double). */
  layout?: TrackLayout;
  /** Called every tick after the step (debugging, extra measurement). */
  onTick?: (ses: RaceSession, tick: number) => void;
  /** false: the arcade checkpoint clock is off (the race runs on past a timeout). Default: the mode's own. */
  checkpointTimer?: boolean;
}

export interface ResetRecord { t: number; lap: number; branch: number; s: number; mainS: number; kt: number; reason: string }
export interface StuckRecord { t: number; lap: number; branch: number; mainS: number; seconds: number }
export interface CheckpointRecord { name: string; lap: number; t: number; bonus: number; clockAfter: number }

export interface HumanRaceResult {
  track: PlayableTrackId;
  mode: EventMode;
  boat: BoatId;
  seed: number;
  phase: string;
  /** Finishing time, s (0 when it did not finish). */
  time: number;
  lapTimes: number[];
  position: number;
  simS: number;
  resets: ResetRecord[];
  stuck: StuckRecord[];
  /** Lowest the checkpoint clock went while racing, s, and where. */
  minClock: number;
  minClockAt: string;
  checkpoints: CheckpointRecord[];
  timedOut: boolean;
  timeoutAt: string;
  /** Wall-scrape events by 100 m of the lap, `bin:count`, the busiest first (top 8). */
  wallHot: string[];
  wallEvents: number;
  /** Hard hits: a collide:wall event with an impact value over 0.5, by 100 m. */
  hardHits: string[];
  /** The same hard hits by lap and 100 m, `L<lap>@<bin>:count`, the busiest first (top 12). */
  hardHitsByLap: string[];
  /** Hidden routes the boat was seen on: `branch:lap:name`. */
  secrets: string[];
  /** Catastrophes: `name:triggered@t/impact@t/lap`. */
  catastrophes: string[];
  /** Race seconds at the end of each 100 m of the first lap. */
  lap1At: number[];
  /** Number of AI stuck-resets the driver did (equals resets that came from the stuck rule). */
  stuckResets: number;
  /** Seconds the player boat spent off the main loop. */
  offMainS: number;
  maxPlayerKt: number;
  /** 'boat:other' collisions with rivals, count. */
  boatHits: number;
  breaks: number;
  explodes: number;
}

/** One event of `track` driven by a mid-skill human (or, with `human: false`, by the plain AI as the reference). */
export function runHumanRace(o: HumanRaceOptions): HumanRaceResult {
  const mode: EventMode = o.mode ?? 'arcade';
  const boat: BoatId = o.boat ?? 'valkyrie';
  const layout = o.layout ?? getTrackLayout(o.track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[o.track].waves);
  const bus = new EventBus();
  const cfg = { ...defaultRaceConfig(o.track, mode, boat, 0), seed: o.seed ?? 1 };
  if (o.laps !== undefined) cfg.laps = o.laps;
  if (o.opponents !== undefined) cfg.opponents = o.opponents;
  if (o.checkpointTimer !== undefined) cfg.checkpointTimer = o.checkpointTimer;
  const ses = createRaceSession(cfg, { layout, spline, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: ses.sim, layout, spline });
  driver.addRacer(ses.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const human = o.human !== false;
  const hands = new HumanHands({ seed: cfg.seed, ...(o.hands ?? {}) });
  const ref = human && hands.pace < 1 ? referenceProfile(o.track, boat) : null;
  const want = createBoatInput();
  const act = createBoatInput();
  const player = ses.player;
  const L = spline.mainLength;

  const resets: ResetRecord[] = [];
  const checkpoints: CheckpointRecord[] = [];
  const secrets: string[] = [];
  const catastrophes: string[] = [];
  const walls = new Map<number, number>();
  const hard = new Map<number, number>();
  const hardLap = new Map<string, number>();
  let wallEvents = 0;
  let boatHits = 0;
  let breaks = 0;
  let explodes = 0;
  const bin = (): number => Math.floor(player.sample.mainS / 100) * 100;
  let lastPhaseClock = 999;
  let racingTicks = 0;

  bus.on('reset', (e) => {
    if (e.boat !== 0) return;
    resets.push({
      t: ses.sim.time, lap: ses.progress[0]!.lap, branch: player.cursor.branch, s: player.cursor.s, mainS: player.cursor.mainS,
      kt: player.speed / KT, reason: 'reset',
    });
    hands.flush();
  });
  bus.on('collide:wall', (e) => {
    if (e.boat !== 0) return;
    wallEvents++;
    walls.set(bin(), (walls.get(bin()) ?? 0) + 1);
    if (e.value > 0.5) {
      hard.set(bin(), (hard.get(bin()) ?? 0) + 1);
      const key = `L${ses.progress[0]!.lap}@${bin()}`;
      hardLap.set(key, (hardLap.get(key) ?? 0) + 1);
    }
  });
  bus.on('collide:boat', (e) => { if (e.boat === 0) boatHits++; });
  bus.on('break', (e) => { if (e.boat === 0) breaks++; });
  bus.on('explode', (e) => { if (e.boat === 0) explodes++; });
  bus.on('checkpoint', (e) => {
    if (e.boat !== 0) return;
    checkpoints.push({ name: e.text, lap: ses.progress[0]!.lap, t: ses.hud.totalTime, bonus: e.value, clockAfter: ses.hud.checkpointTime });
  });
  bus.on('secret', (e) => {
    if (e.boat === 0) secrets.push(`${e.other}:${ses.progress[0]!.lap}:${e.text}`);
  });
  const catTimes = new Map<number, { trig: number; imp: number; lap: number }>();
  bus.on('catastrophe', (e) => {
    const rec = catTimes.get(e.other) ?? { trig: -1, imp: -1, lap: 0 };
    if (e.value === 0) { rec.trig = ses.sim.time; rec.lap = ses.progress[0]!.lap; } else rec.imp = ses.sim.time;
    catTimes.set(e.other, rec);
  });

  const stuck: StuckRecord[] = [];
  let slowFor = 0;
  let slowStart = 0;
  let slowMainS = 0;
  let slowLap = 1;
  let minClock = 999;
  let minClockAt = '';
  let timedOut = false;
  let timeoutAt = '';
  const lap1At: number[] = [];
  let offMain = 0;
  let maxKt = 0;
  let stuckResets0 = 0;

  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  ses.begin();
  const info = { progress: ses.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  const cap = Math.round((o.maxSimS ?? 420) / FIXED_DT);
  let tick = 0;
  for (; tick < cap && ses.phase !== 'failed'; tick++) {
    if (ses.phase === 'finished' && ses.resultsFinal) break;
    if (ses.phase === 'finished' && !human) break;
    info.racing = ses.phase === 'racing' || (ses.phase === 'finished' && !ses.resultsFinal);
    info.time = ses.sim.time;
    driver.update(inputs, FIXED_DT, info);
    if (human) {
      const b = player;
      const refV = ref ? refSpeedAt(ref, b.sample.mainS, Math.max(30, b.speed * 0.6)) : 0;
      want.throttle = inputs[0]!.throttle; want.brake = inputs[0]!.brake; want.steer = inputs[0]!.steer;
      want.pitch = inputs[0]!.pitch; want.boost = inputs[0]!.boost; want.jump = inputs[0]!.jump;
      hands.act(want, b.speed, refV, act);
      // the AI's own stuck rule may have teleported the boat this tick: its input.reset stays false (it resets the sim itself)
      ses.fixedStep(act, FIXED_DT);
    } else {
      ses.fixedStep(inputs[0]!, FIXED_DT);
    }
    o.onTick?.(ses, tick);

    if (ses.phase === 'racing') {
      racingTicks++;
      const t = racingTicks * FIXED_DT;
      const clock = ses.hud.checkpointTime;
      if (clock >= 0 && clock < minClock) {
        minClock = clock;
        minClockAt = `lap ${ses.progress[0]!.lap} b${player.cursor.branch}@${player.cursor.mainS.toFixed(0)} t ${t.toFixed(1)}`;
      }
      lastPhaseClock = clock;
      const kt = player.speed / KT;
      if (kt > maxKt) maxKt = kt;
      if (player.cursor.branch !== 0) offMain += FIXED_DT;
      if (kt < 12 && !player.airborne) {
        if (slowFor === 0) { slowStart = t; slowMainS = player.cursor.mainS; slowLap = ses.progress[0]!.lap; }
        slowFor += FIXED_DT;
      } else {
        if (slowFor > 1.5) stuck.push({ t: slowStart, lap: slowLap, branch: player.cursor.branch, mainS: slowMainS, seconds: slowFor });
        slowFor = 0;
      }
      const lap = ses.progress[0]!.lap;
      if (lap === 1) {
        const k = Math.floor(ses.progress[0]!.distance / 100);
        while (lap1At.length <= k && lap1At.length * 100 <= ses.progress[0]!.distance) lap1At.push(ses.hud.totalTime);
      }
    }
  }
  if (slowFor > 1.5) stuck.push({ t: slowStart, lap: slowLap, branch: player.cursor.branch, mainS: slowMainS, seconds: slowFor });
  if (ses.phase === 'failed') {
    timedOut = true;
    timeoutAt = `lap ${ses.progress[0]!.lap} b${player.cursor.branch}@${player.cursor.mainS.toFixed(0)} (clock ${lastPhaseClock.toFixed(1)})`;
  }
  stuckResets0 = driver.stuckResets;
  for (const [i, rec] of catTimes) {
    catastrophes.push(`${layout.catastrophes[i]?.name ?? i}: triggered ${rec.trig.toFixed(1)} s (lap ${rec.lap}), impact ${rec.imp.toFixed(1)} s`);
  }
  const hot = (m: Map<number, number>): string[] => [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k}:${n}`);
  const p0 = ses.progress[0]!;
  const out: HumanRaceResult = {
    track: o.track, mode, boat, seed: cfg.seed, phase: ses.phase, time: p0.finished ? p0.finishTime : 0,
    lapTimes: p0.lapTimes.slice(), position: p0.position, simS: ses.sim.time, resets, stuck,
    minClock: minClock === 999 ? -1 : minClock, minClockAt, checkpoints, timedOut, timeoutAt,
    wallHot: hot(walls), wallEvents, hardHits: hot(hard),
    hardHitsByLap: [...hardLap].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k}:${n}`), secrets, catastrophes, lap1At, stuckResets: stuckResets0,
    offMainS: offMain, maxPlayerKt: maxKt, boatHits, breaks, explodes,
  };
  void L;
  driver.dispose();
  ses.dispose();
  return out;
}

/** One line for the log. */
export function humanRaceSummary(r: HumanRaceResult): string {
  const laps = r.lapTimes.map((t) => t.toFixed(1)).join('/');
  return `${r.track} ${r.mode} ${r.boat} seed ${r.seed}: ${r.phase}${r.timedOut ? ` TIMEOUT ${r.timeoutAt}` : ''} time ${r.time.toFixed(1)} s laps ${laps} pos ${r.position}, ` +
    `resets ${r.resets.length}${r.resets.length ? ` [${r.resets.map((x) => `L${x.lap} b${x.branch}@${x.mainS.toFixed(0)}`).join(' ')}]` : ''}, ` +
    `stuck ${r.stuck.length}${r.stuck.length ? ` [${r.stuck.map((x) => `L${x.lap}@${x.mainS.toFixed(0)} ${x.seconds.toFixed(1)}s`).join(' ')}]` : ''}, ` +
    `min clock ${r.minClock.toFixed(1)} (${r.minClockAt}), wall ${r.wallEvents} hot ${r.wallHot.slice(0, 4).join(' ')}, hard ${r.hardHits.slice(0, 4).join(' ')}, ` +
    `secrets ${r.secrets.join(',') || '-'}, max ${r.maxPlayerKt.toFixed(0)} kt`;
}
