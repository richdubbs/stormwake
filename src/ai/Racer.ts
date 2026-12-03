/**
 * One AI driver. Produces a BoatInput from the boat's state, the static course (AIWorld / PathLibrary) and the
 * dynamic world. No allocation per tick: every scratch value is a field.
 *
 * Layers, in order each tick:
 *   1. localisation (branch, s, u) from boat.sample
 *   2. branch plan (shortcut decision, approach corridor, Surge Vault timing, flight control)
 *   3. 3-probe threat scan -> smoothed lateral offset (avoidance / overtake / pickup / draft / ram)
 *   4. pure pursuit steering on the racing line
 *   5. speed control from the curvature profile, boost and fuel logic
 *   6. stuck / recovery
 */
import { DEG, clamp, createRng, saturate, smoothstep, wrapDelta } from '../core/math';
import {
  GRAVITY, KT, MAX_FUEL, createTrackCursor, createTrackSample,
  type BoatClass, type BoatInput, type BoatState, type TrackCursor, type TrackLayout, type TrackSample,
} from '../core/types';
import type { ISimulation } from '../core/contracts';
import type { TrackSpline } from '../tracks/TrackSpline';
import { buildHull, type HullModel } from '../physics/hulls';
import {
  airFollowPitch, AIR_PITCH_MAX, AIR_PITCH_MIN, BRAKE_DECEL, CLASS_FEEL, OVERDRIVE_MIN_FUEL, VAULT_ANTICIPATION,
  VAULT_COST, VAULT_DIVE_APEX_BONUS, VAULT_FULL_HOLD, VAULT_MIN_FUEL, YAW_MIN_SPEED, YAW_RATE_LOW, vaultApexFor,
} from '../physics/tuning';
import type { AIArchetype, AIRaceInfo } from './types';
import { AIWorld, Thr, type BranchMouth } from './AIWorld';
import {
  buildProfile, shapeLine, type BumpEnvelope, type LineData, type LineItem, type LineStyle, type PathLibrary, type ProfileParams,
} from './PathModel';

// ───────────────────────────── tuning knobs ─────────────────────────────

/** Corner-speed factor per class (speed, not acceleration). */
const CORNER_FACTOR: Record<BoatClass, number> = { novice: 0.9, pro: 0.96, expert: 1.0 };
/** Steering noise amplitude (fraction of full lock) per class. */
const STEER_NOISE: Record<BoatClass, number> = { novice: 0.05, pro: 0.026, expert: 0.012 };
/** Probability of attempting an elevated shortcut [novice, pro, expert]. */
const HUNTER_TAKE: readonly number[] = [0.4, 0.75, 0.95];
const OTHER_TAKE: readonly number[] = [0.1, 0.25, 0.45];
const CLS_INDEX: Record<BoatClass, number> = { novice: 0, pro: 1, expert: 2 };

/** Safety multiplier on the hull's lateral acceleration capacity used by the speed profile, per class. */
export const LAT_SAFETY: Record<BoatClass, number> = { novice: 0.9, pro: 0.85, expert: 0.78 };
/** Fraction of the real braking deceleration the profile counts on. */
export const BRAKE_USE = 0.62;
/** Slip-angle governor: degrees of free slip, speed cut per further degree, and the largest cut. */
const SLIP_FREE = 0.95;
const SLIP_GAIN = 0;
const SLIP_MAX_CUT = 0.25;
/** Speed cut while scraping a wall. */
const WALL_SLOW = 0.2;
/** Largest angle (rad) at which the boat may be steered back onto the line: 18 deg at 40 m/s, scaled by 40/v. */
const APPROACH_ANGLE = 18 * Math.PI / 180;
const APPROACH_SPEED = 40;
const APPROACH_MIN = 8 * Math.PI / 180;
const APPROACH_MAX = 40 * Math.PI / 180;
/** The landing must be this far (m along the branch) from its start, and no further than LAND_MAX_S / 62% of it. */
const LAND_MIN_S = 24;
const LAND_MAX_S = 165;
/** Peak height above the ledge the vault aims for, m. Above ~4 m the hull is clear of the main channel wall. */
const VAULT_CLEARANCE = 5.5;
/** Measured vault apex minus vaultApexFor (the stern dip adds a little), m. */
const APEX_BIAS = 0.7;
/** How far toward the wall the run-up line may extend (share of the half width). */
/** Allowed lateral miss of the predicted touch-down, as a share of the branch half width. */
const LAND_LATERAL = 1.0;
const CORRIDOR_U = 0.42;
/** Hull height above the ledge needed when crossing the main wall plane (project() then hands over to the branch). */
const CROSS_CLEAR = 4.2;
/** Run-up steering: cross-track gain (1/s) and course-error gain (1/s). */
const CORR_K = 0.35;
const CORR_GAIN = 2.2;
/** How far (m) the flight line may miss the centre of the branch mouth. */
const MOUTH_LATERAL = 6.5;
/** In-flight bend: hull yaw off the velocity (rad) per metre of predicted touch-down error, its limit, and the error (m)
 * beyond which the afterburner is lit to act on it. */
const AIR_BEND = 0.045;
const AIR_BEND_MAX = 0.5;
const AIR_FIX_ERR = 1.6;
/** Flight shortened by air drag. */
const AIR_DRAG_LOSS = 0.03;
const AIM_FAR = 0;
const AIM_READY = 1;
const AIM_OFF = 2;
const AIM_PASSED = 3;
/** Speed (m/s) of the run-up to a vaulted shortcut, per class. */
const VAULT_RUNUP_SPEED: Record<BoatClass, number> = { novice: 56, pro: 50, expert: 44 };
const PROBE_ANGLE = 30 * Math.PI / 180;

// Overdrive is a commitment: without these a rival lights it, outruns its speed target, brakes, drops it and relights.
/** Shortest burst a rival means to hold, s, and the pause before it lights the next one. */
const OD_COMMIT = 1.2;
const OD_RELIGHT_GAP = 1;
/** Speed (m/s) a boosting hull may carry over its profile before the speed controller starts to brake. */
const OD_SPEED_MARGIN = 3;
/**
 * Excess over the safe speed (m/s) that ends a burst: a real corner while committed, less once the burst has had its
 * time. Looser limits sent more hulls off the chop wide of the Solaris lagoon bend (more stuck resets).
 */
const OD_CUT_COMMITTED = 7;
const OD_CUT = 5;
/** Seconds of travel ahead that must need no braking before a burst is lit. */
const OD_LOOKAHEAD = 1;
/** Longest hop (s airborne) the burst is held through, and how long after touching a ramp a flight is never held. */
const OD_HOP = 0.45;
const OD_RAMP_MEMORY = 1.5;

// Aegis courtesy: a held burst keeps a hull armoured for seconds, and the probes only look along the planned path, so
// an armoured rival used to drift sideways into a person it never saw. A bruiser's ram on its target is exempt.
/** Armed, the line may not move closer than this to a person's line, m sideways. */
const HUMAN_CLEAR = 6.5;
/** That applies from this far astern of the bow to this far ahead, m, plus the closing speed times HUMAN_CLOSING_S. */
const HUMAN_ASTERN = 3;
const HUMAN_AHEAD = 14;
const HUMAN_CLOSING_S = 1.2;
/** Track-lateral window, m: nearer the middle is dead ahead (the probes steer round it), further out cannot touch. */
const HUMAN_DEAD_AHEAD = 1.5;
const HUMAN_FAR_SIDE = 18;
/** No ignition with a person this close beside (m sideways) and no further ahead than this (m). */
const HUMAN_HOLD_SIDE = 9;
const HUMAN_HOLD_AHEAD = 18;
const INF = 1e9;
/**
 * A barred ramp (AIWorld.rampBarred: the feeder ramp of a hidden route) is kept off from this far (m) before it to just
 * past its lip, with this much clear water (m) beside the hull's own radius. See Racer.keepOffRamps.
 */
const RAMP_GUARD_AHEAD = 170;
const RAMP_CLEAR = 2.5;
/**
 * A ground hull more than this far (m) above or below ours is on another deck (a hidden route passing under or over the
 * channel: the ride's secrets run 18-20 m clear of the main line), so it is no threat, no draft and no company. Only
 * ever asked on a course with hidden routes (AIWorld.hasSecrets); older courses keep the plan-view tests they always had.
 */
const OTHER_DECK = 7;

/** A person's boat: the humans of a network race, otherwise the boat the camera follows. */
function isHuman(info: AIRaceInfo, id: number): boolean {
  const humans = info.humans;
  return humans && humans.length > 0 ? humans.includes(id) : id === info.playerId;
}

// Plan states.
const P_NONE = 0;
const P_APPROACH = 1;
const P_DIVE = 2; // dive-vault input sequence
const P_JUMP = 3; // jump held
const P_AIR = 4;

export interface DriverCtx {
  sim: ISimulation;
  layout: TrackLayout;
  spline: TrackSpline;
  paths: PathLibrary;
  aw: AIWorld;
  boats: readonly BoatState[];
  tmp: TrackSample;
  tmp2: TrackSample;
  stats: AIStats;
}

export interface AIStats {
  stuckResets: number;
  vaultsStarted: number;
  vaultLandedOnBranch: number;
  vaultMissed: number;
  shortcutsTaken: number;
  rampsUsed: number;
  /** Shortcut approaches begun / abandoned before a vault (diagnostics). */
  approaches: number;
  aborts: number;
}

/** Racing line character per archetype: bruisers cut and hug the inside, carvers draw wide smooth arcs. */
const LINE_STYLES: Record<AIArchetype, { lambda: number; inside: number }> = {
  bruiser: { lambda: 0.75, inside: 0.25 },
  shortcutHunter: { lambda: 0.9, inside: 0 },
  draftTactician: { lambda: 0.85, inside: 0 },
  apexCarver: { lambda: 1.0, inside: 0 },
};

export class Racer {
  readonly boat: BoatState;
  readonly archetype: AIArchetype;
  readonly cls: BoatClass;
  readonly rng: () => number;
  readonly hull: HullModel;
  readonly selfR: number;
  // personality
  readonly aggression: number;
  readonly linePref: number;
  readonly boostGreed: number;
  readonly cornerFactor: number;
  readonly noiseAmp: number;
  readonly lines: LineData[] = [];
  readonly profs: Float32Array[] = [];
  readonly caps: number[] = [];
  private style: LineStyle | null = null;
  private readonly profParams: ProfileParams[] = [];
  /** Per ramp: 1 when a flight off it at our expected speed lands inside the channel (we may use it). */
  readonly rampOk: Uint8Array;
  /** Debug telemetry: last speed target (m/s). */
  dbgVt = 0;
  dbgAbort = '';
  /** Why the last press check said no (diagnostics): 1 planted, 2 straight, 3 mouth line, 4 wall crossing, 5+ aim state. */
  dbgWhy = 0;
  get dbgPlan(): number { return this.planState; }
  get dbgAimErr(): number { return this.aimErr; }
  get dbgCorr(): number[] { return [this.cpx, this.cpz, this.cdx, this.cdz, this.corrStart, this.corrD]; }

  // localisation
  private readonly ownQ: TrackSample = createTrackSample();
  private readonly ownCursor: TrackCursor = createTrackCursor();
  private hfx = 0; private hfz = -1; private hrx = 1; private hrz = 0;

  // lateral offset state
  private du = 0;
  private duTarget = 0;
  private avoidSide = 0;
  private avoidUntil = 0;
  private noiseVal = 0;
  private noiseTarget = 0;
  private noiseT = 0;
  private lastTargetX = 0; private lastTargetZ = 0;
  private slipF = 0;
  private wallF = 0;
  private readonly gripAcc: number;
  private readonly gripRate: number;

  // threat scan scratch
  private hitL = false; private hitR = false;
  private thrScore = INF; private thrAlong = 0; private thrRad = 0; private thrKind = 0;
  private thrIdx = -1; private thrVAlong = 0; private thrClosing = 0; private thrU = 0;
  private scanGeo: import('./PathModel').BranchGeometry | null = null;
  private scanLine: LineData | null = null;
  private scanS = 0; private scanU = 0;
  private range = 40;
  private vCap = INF;
  private draftId = -1;
  private ramId = -1;
  /** Track-lateral bounds on the steering target that keep an armoured hull off a person. */
  private guardLo = -INF;
  private guardHi = INF;

  // boost / brake bookkeeping
  private odLitAt = -10; // when the burst now running (or last run) was lit
  private odEndAt = -10; // when it was let go
  private odOn = false; // the boost button as this driver left it on the last tick
  private onRampAt = -10;
  private heavyBrakeT = -10;

  // plan
  private planState = P_NONE;
  private planMouth: BranchMouth | null = null;
  private planTimer = 0;
  private planDive = false;
  private planCharged = false;
  private planDiveStep = 0;
  private planRamp = -1;
  private cpx = 0; private cpz = 0; private cdx = 0; private cdz = -1; // corridor
  private cEnd = 0; // corridor coordinate where the corridor hands over to the branch path
  private planFlightStart = 0;
  private aimErr = 0;
  private readonly approachSpeed: number;
  private corrStart = 0; private corrD = 0; private wallSide = 0; private planVyT = 0;
  private readonly decided: Uint8Array;
  private readonly take: Uint8Array;
  private landSlope = 0;
  private landTick = 0;
  private landShort = false;
  private landErr = 0;
  private mouthErr = 0;
  private mouthAhead = 0;
  private rampTarget = -1;
  /** Per ramp: the side of a barred ramp (-1 left, +1 right) this hull has committed to for the pass now under way, or 0. */
  private readonly rampSide: Int8Array;
  /** Per ramp: the room a ramp we do not use takes on each side of its centre (m), and the shape of the line's bump round it. */
  private readonly rampClear: Float64Array;
  private readonly rampEnv: (BumpEnvelope | undefined)[];

  // stuck / recovery
  private slowT = 0;
  private offT = 0;
  private flipT = 0;
  private noProgT = 0;
  private progMark = 0;
  private reverseT = 0;
  private reverseSide = 0;
  private pinnedT = 0;
  private tick = 0;

  constructor(
    boat: BoatState, archetype: AIArchetype, seed: number, ctx: DriverCtx,
  ) {
    this.boat = boat;
    this.archetype = archetype;
    this.cls = boat.spec.cls;
    this.rng = createRng(seed);
    this.hull = buildHull(boat.spec);
    this.selfR = Math.max(this.hull.radius, boat.spec.length * 0.32);
    const r = this.rng;
    this.aggression = (archetype === 'bruiser' ? 0.7 : 0.25) + 0.3 * r();
    this.linePref = (r() - 0.5) * 2; // -1..1
    this.boostGreed = r();
    this.cornerFactor = CORNER_FACTOR[this.cls] * (archetype === 'bruiser' ? 1.015 : archetype === 'apexCarver' ? 1.005 : 1);
    this.noiseAmp = STEER_NOISE[this.cls];
    // Chop makes a hull hop more the faster it goes (outriggers most): run up at a speed where it stays planted.
    this.approachSpeed = VAULT_RUNUP_SPEED[this.cls];
    this.gripAcc = this.hull.aLat * CLASS_FEEL[this.cls].gripCap;
    this.gripRate = CLASS_FEEL[this.cls].grip;
    const nb = ctx.spline.branchCount;
    this.decided = new Uint8Array(nb);
    this.take = new Uint8Array(nb);
    this.rampOk = new Uint8Array(ctx.aw.ramps.length);
    this.rampSide = new Int8Array(ctx.aw.ramps.length);
    // On a planar-launch course the line passes a ramp by its own width, with long run-ins: the enclosing circle of a 30 m
    // deck threw the line 20 m aside in 50 m and the field braked from 170 kt to 70 for a ramp it was only passing.
    const planar = ctx.layout.rampLaunch === 'planar';
    this.rampClear = Float64Array.from(ctx.aw.ramps, (r, i) => {
      if (!planar) return ctx.aw.rampR[i]!;
      const yaw = (r.def.yawDeg ?? 0) * DEG;
      return Math.abs(Math.cos(yaw)) * r.def.width * 0.5 + Math.abs(Math.sin(yaw)) * r.def.length * 0.5;
    });
    this.rampEnv = ctx.aw.ramps.map((r) => {
      if (!planar) return undefined;
      const yaw = (r.def.yawDeg ?? 0) * DEG;
      const along = Math.abs(Math.cos(yaw)) * r.def.length * 0.5 + Math.abs(Math.sin(yaw)) * r.def.width * 0.5;
      return { before: along + 4, lead: 120, after: along + 4, tail: 100 };
    });
    this.buildPaths(ctx);
    this.assessRamps(ctx);
    this.shapePaths(ctx);
  }

  private buildPaths(ctx: DriverCtx): void {
    const nb = ctx.spline.branchCount;
    const ls = LINE_STYLES[this.archetype];
    const margin = this.hull.radius + 1.7;
    const style: LineStyle = {
      lambda: ls.lambda * (this.cls === 'expert' ? 0.8 : 1), inside: ls.inside, bias: Math.round(this.linePref * 0.1 * 20) / 20, margin, cap: 0.82,
    };
    const feel = CLASS_FEEL[this.cls];
    const aCap = this.hull.aLat * Math.min(1, feel.gripCap) * LAT_SAFETY[this.cls];
    const cf = this.cornerFactor;
    this.style = style;
    for (let b = 0; b < nb; b++) {
      const info = ctx.spline.branchInfo(b);
      // Main: no cap (the hull ceiling governs). Branches: honour the suggested speed.
      const cap = b === 0 ? 400 : Math.max(info.targetSpeedKt * KT, 30);
      this.caps.push(cap);
      this.profParams.push({
        aLat: aCap * cf * cf, brake: BRAKE_DECEL * BRAKE_USE,
        cap, floor: 13, yawLow: YAW_RATE_LOW * 0.95, flightSpeed: this.hull.baseSpeed * 1.06,
      });
      const line = ctx.paths.line(b, style);
      this.lines.push(line);
      this.profs.push(buildProfile(ctx.paths.geo(b), line, this.profParams[b]!));
    }
  }

  /** Bake the static course furniture into the racing line (the live probes handle everything that moves). */
  private shapePaths(ctx: DriverCtx): void {
    const aw = ctx.aw;
    const nb = ctx.spline.branchCount;
    const extra = this.selfR + 2.2;
    for (let b = 0; b < nb; b++) {
      const items: LineItem[] = [];
      for (let i = 0; i < aw.obsX.length; i++) {
        if (aw.obsBranch[i] === b && aw.obsCat[i]! < 0) items.push({ s: aw.obsS[i]!, u: aw.obsU[i]!, r: aw.obsR[i]! + 0.8 + extra });
      }
      for (let i = 0; i < aw.desX.length; i++) {
        if (aw.desBranch[i] === b) items.push({ s: aw.desS[i]!, u: aw.desU[i]!, r: aw.desR[i]! + 0.6 + extra });
      }
      for (let i = 0; i < aw.hazX.length; i++) {
        if (aw.hazBranch[i] === b && aw.hazAlways[i]) items.push({ s: aw.hazS[i]!, u: aw.hazU[i]!, r: 3.2 + extra });
      }
      for (let i = 0; i < aw.ramps.length; i++) {
        // A feeder ramp of a hidden route is kept off from the start, even one that a catastrophe has still to raise.
        if (aw.rampBranch[i] === b && (aw.rampCat[i]! < 0 || aw.rampBarred[i] === 1) && !this.rampOk[i]) {
          items.push({ s: aw.rampS[i]!, u: aw.rampU[i]!, r: this.rampClear[i]! + 0.5 + extra, env: this.rampEnv[i] });
        }
      }
      if (items.length === 0) continue;
      items.sort((x, y) => x.s - y.s);
      const geo = ctx.paths.geo(b);
      const line = shapeLine(geo, this.lines[b]!, items, this.style!);
      this.lines[b] = line;
      this.profs[b] = buildProfile(geo, line, this.profParams[b]!);
    }
  }

  /**
   * Decide which ramps this boat may use: the flight must land well inside the channel. The feeder ramp of a hidden
   * route is never one (AIWorld.rampBarred): a rival that hopped it could land on the ledge behind it.
   */
  private assessRamps(ctx: DriverCtx): void {
    const aw = ctx.aw;
    for (let i = 0; i < aw.ramps.length; i++) {
      if (aw.rampBarred[i] === 1) {
        this.rampOk[i] = 0;
        continue;
      }
      const r = aw.ramps[i]!;
      if (r.def.aiTakes) {
        this.rampOk[i] = 1;
        continue;
      }
      const br = r.def.branch;
      const geo = ctx.paths.geo(br);
      const v0 = Math.min(geo.at(this.profs[br]!, r.def.s), this.hull.baseSpeed * 0.97);
      const slope = r.def.height / r.def.length;
      const vy = (v0 * slope) / Math.sqrt(1 + slope * slope);
      const vh = v0 / Math.sqrt(1 + slope * slope);
      const H = r.def.height - (r.def.grade ?? 0) + (r.def.h ?? 0);
      const tf = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * Math.max(H, 0.1))) / GRAVITY;
      // The whole flight has to stay inside the channel (walls are vertical), not just the landing point.
      let ok = tf < 4.2;
      const steps = Math.max(2, Math.ceil((vh * tf) / 8));
      for (let k = 1; k <= steps && ok; k++) {
        const d = r.def.length * 0.5 + (vh * tf * k) / steps;
        const lx = r.x + r.fx * d;
        const lz = r.z + r.fz * d;
        let best = Infinity;
        let bi = 0;
        for (let m = 0; m < geo.n; m++) {
          const dx = lx - geo.cx[m]!;
          const dz = lz - geo.cz[m]!;
          const dd = dx * dx + dz * dz;
          if (dd < best) { best = dd; bi = m; }
        }
        const u = (lx - geo.cx[bi]!) * geo.rx[bi]! + (lz - geo.cz[bi]!) * geo.rz[bi]!;
        if (Math.abs(u) > geo.hw[bi]! * 0.6 || best > 60 * 60) ok = false;
      }
      this.rampOk[i] = ok ? 1 : 0;
    }
  }

  /** Forget every transient control state (after a reset or a restart). */
  resetState(): void {
    this.du = 0;
    this.duTarget = 0;
    this.avoidSide = 0;
    this.slowT = 0;
    this.offT = 0;
    this.flipT = 0;
    this.noProgT = 0;
    this.reverseT = 0;
    this.pinnedT = 0;
    this.planState = P_NONE;
    this.planMouth = null;
    this.odOn = false;
    this.rampSide.fill(0);
  }

  // ───────────────────────────── main entry ─────────────────────────────

  idle(input: BoatInput): void {
    input.throttle = 0;
    input.brake = 0;
    input.steer = 0;
    input.pitch = 0;
    input.boost = false;
    input.jump = false;
    input.reset = false;
  }

  drive(ctx: DriverCtx, input: BoatInput, info: AIRaceInfo, dt: number): void {
    const b = this.boat;
    const world = ctx.sim.world;
    const time = info.time;
    this.tick++;

    input.reset = false;
    input.jump = false;
    input.pitch = 0;
    input.brake = 0;
    input.boost = false;

    // Localise. boat.sample is refreshed by the physics every tick; only the very first call can be stale.
    let q = b.sample;
    {
      const ex = b.position.x - (q.cx + q.rx * q.u);
      const ez = b.position.z - (q.cz + q.rz * q.u);
      if (ex * ex + ez * ez > 36) {
        this.ownCursor.branch = b.cursor.branch;
        this.ownCursor.s = b.cursor.s;
        this.ownCursor.mainS = b.cursor.mainS;
        ctx.spline.project(b.position.x, b.position.y, b.position.z, this.ownCursor, this.ownQ);
        q = this.ownQ;
      }
    }
    const yaw = b.yaw;
    this.hfx = -Math.sin(yaw);
    this.hfz = -Math.cos(yaw);
    this.hrx = Math.cos(yaw);
    this.hrz = -Math.sin(yaw);

    const v = b.speed;
    const prog = info.progress[b.id];
    const lap = prog ? prog.lap : 1;
    const distance = prog ? prog.distance : 0;
    const mainLen = ctx.spline.mainLength;
    const totalDist = info.lapCount * mainLen;
    const remaining = totalDist - distance;
    const finalLap = lap >= info.lapCount;
    const finalSector = finalLap && remaining < 0.5 * mainLen;

    const branch = q.branch;
    const geo = ctx.paths.geo(branch);
    const line = this.lines[branch]!;
    const prof = this.profs[branch]!;
    const s = q.s;

    // ── stuck / recovery ──
    if (this.checkStuck(ctx, input, info, dt, q, v, distance)) return;

    // ── finished boats cruise quietly ──
    const cruise = b.finished;

    // ── flight: no steering panic, align to the landing slope ──
    const airborne = b.airTime > 0.1;
    this.vCap = INF;

    // ── branch plan ──
    this.updatePlan(ctx, input, time, q, v, lap, finalLap, airborne, geo);

    // ── lateral offset: threats, attractors ──
    this.range = clamp(0.62 * v + 16, 30, 70);
    this.duTarget = 0;
    let urgency = 0;
    if (!airborne && this.planState !== P_DIVE) {
      this.attractors(ctx, world, time, q, s, geo, line, finalSector, finalLap, info);
      urgency = this.scanThreats(ctx, world, time, q, s, geo, line, v, finalSector);
    }
    const rate = 2.2 + 6 * urgency;
    this.du += (this.duTarget - this.du) * (1 - Math.exp(-rate * dt));

    // ── pure pursuit target ──
    this.guardLo = -INF;
    this.guardHi = INF;
    if (b.overdrive && !airborne) this.guardHumans(ctx, info, q);
    const Ld = clamp(0.48 * v, 16, 68);
    this.pursuit(ctx, q, s, geo, line, Ld);

    const yawMax = Math.min(YAW_RATE_LOW, this.hull.aLat / Math.max(v, YAW_MIN_SPEED));
    let steer: number;
    if (airborne) {
      steer = this.airSteer(ctx, q, s, geo, line, v);
      input.pitch = this.airPitch(ctx, q, s, geo, b);
    } else {
      const dx = this.lastTargetX - b.position.x;
      const dz = this.lastTargetZ - b.position.z;
      const fwd = dx * this.hfx + dz * this.hfz;
      const lat = dx * this.hrx + dz * this.hrz;
      const dist = Math.max(Math.hypot(fwd, lat), 6);
      const e = Math.atan2(lat, fwd);
      const sinE = Math.abs(e) > 1.5 ? Math.sign(e) : Math.sin(e);
      const vEff = Math.max(v, 12);
      const omega = (2 * vEff * sinE) / dist;
      steer = omega / yawMax;
      const aCap = this.hull.aLat * Math.min(1, CLASS_FEEL[this.cls].gripCap) * 1.0;
      const lim = clamp(aCap / (vEff * yawMax), 0.4, 1);
      steer = clamp(steer, -lim, lim);
      if ((this.planState === P_APPROACH || this.planState === P_JUMP) && this.planMouth && this.planRamp < 0
        && this.isRaised(this.planMouth) && v > 20) {
        steer = this.corridorSteer(v, yawMax);
      }
    }
    // noise
    this.noiseT -= dt;
    if (this.noiseT <= 0) {
      this.noiseT = 0.2 + 0.3 * this.rng();
      this.noiseTarget = (this.rng() * 2 - 1) * this.noiseAmp;
    }
    this.noiseVal += (this.noiseTarget - this.noiseVal) * (1 - Math.exp(-dt * 7));
    steer += this.noiseVal;
    if (this.reverseT > 0) steer = this.reverseSide;
    input.steer = clamp(steer, -1, 1);

    // ── speed ──
    let vt = geo.at(prof, s);
    // Slip-angle governor: a sliding hull has run out of grip, whatever the model said.
    {
      const vx = b.velocity.x;
      const vz = b.velocity.z;
      const vf = vx * this.hfx + vz * this.hfz;
      const vr = vx * this.hrx + vz * this.hrz;
      const slipDeg = v > 25 && !airborne ? Math.abs(Math.atan2(vr, Math.max(vf, 1))) * 57.2958 : 0;
      this.slipF += (slipDeg - this.slipF) * (1 - Math.exp(-dt * 8));
      // Slip at which the lateral grip of this hull saturates: a_cap / (grip * v).
      const satDeg = (this.gripAcc / (this.gripRate * Math.max(v, 25))) * 57.2958;
      const free = satDeg * SLIP_FREE + 1.0;
      if (this.slipF > free) vt *= 1 - clamp(SLIP_GAIN * (this.slipF - free), 0, SLIP_MAX_CUT);
      // Rubbing a wall: lift until clear (a slower boat has the yaw authority to peel away).
      this.wallF += ((b.wallContact > 0 ? 1 : 0) - this.wallF) * (1 - Math.exp(-dt * (b.wallContact > 0 ? 10 : 2.5)));
      vt *= 1 - WALL_SLOW * this.wallF;
    }
    // A hull in Overdrive is given a little more rope, or every burst would end the moment it started to work.
    if (b.overdrive && !airborne && this.planState === P_NONE) vt += OD_SPEED_MARGIN;
    if (cruise) vt = Math.min(vt, this.hull.baseSpeed * 0.5);
    if (this.planState === P_APPROACH && this.planMouth && this.isRaised(this.planMouth) && this.planRamp < 0) {
      // A controlled run-up: keeps the hull planted and shortens the flight.
      vt = Math.min(vt, this.approachSpeed);
    }
    if (this.vCap < vt) vt = this.vCap;
    this.dbgVt = vt;
    if (this.reverseT > 0) {
      input.throttle = 0;
      input.brake = 1;
      input.boost = false;
      this.reverseT -= dt;
      return;
    }
    if (airborne) {
      input.throttle = 1;
      input.brake = 0;
    } else {
      const err = vt - v;
      let thr = clamp(0.45 + err * 0.55, 0, 1);
      let brake = clamp((-err - 1.0) / 2.6, 0, 1);
      if (v < 8 && brake > 0) brake = 0; // never brake a crawling boat into reverse
      input.throttle = thr;
      input.brake = brake;
      if (brake > 0.5) this.heavyBrakeT = time;
      thr = 0;
    }

    // ── boost ──
    if (!cruise) this.boostLogic(ctx, input, info, time, q, s, geo, prof, v, finalLap, finalSector, remaining, airborne);
    else {
      input.boost = false;
    }
    // A heavy brake tap followed by boost within 180 ms is a Dive-Vault: never ignite boost right after braking.
    if (input.boost && !b.overdrive && time - this.heavyBrakeT < 0.5 && this.planState !== P_DIVE) input.boost = false;
    // No lighting up while braking, and planned manoeuvres (run-ups) drop the burst for it. A burst under way is held
    // through light braking instead (the hull still brakes; boostLogic ends it for a real corner), and holding the button
    // makes no new press, so it cannot start a Dive-Vault.
    if (input.brake > 0.3 && !(b.overdrive && this.planState === P_NONE)) input.boost = false;
    if (this.odOn && !input.boost) this.odEndAt = time;
    else if (!this.odOn && input.boost) this.odLitAt = time;
    this.odOn = input.boost;
  }

  /** Remember when the hull was last on a ramp: a flight off one is never boosted (see assessRamps). */
  private noteRamps(ctx: DriverCtx, branch: number, time: number): void {
    const aw = ctx.aw;
    const p = this.boat.position;
    for (let i = 0; i < aw.ramps.length; i++) {
      if (aw.rampBranch[i] !== branch || !aw.rampActive(i, ctx.sim.world)) continue;
      const r = aw.ramps[i]!;
      const dx = p.x - r.x;
      const dz = p.z - r.z;
      const along = dx * r.fx + dz * r.fz;
      const across = dx * r.rx + dz * r.rz;
      const half = r.def.length * 0.5;
      if (along > -half && along < half + 6 && Math.abs(across) < r.def.width * 0.5 + 2) this.onRampAt = time;
    }
  }

  // ───────────────────────────── stuck / recovery ─────────────────────────────

  /** Returns true when the tick was consumed by recovery (input filled). */
  private checkStuck(
    ctx: DriverCtx, input: BoatInput, info: AIRaceInfo, dt: number, q: TrackSample, v: number,
    distance: number,
  ): boolean {
    const b = this.boat;
    if (b.frozen || b.finished) {
      // Finished boats cruise on; their race distance is frozen, which must not look like "no progress".
      this.slowT = this.offT = this.flipT = this.noProgT = 0;
      this.progMark = distance;
      return false;
    }
    // Upside down / tumbling.
    const qq = b.quaternion;
    const upY = 1 - 2 * (qq.x * qq.x + qq.z * qq.z);
    if (upY < 0.15 || b.tumble > 0) this.flipT += dt;
    else this.flipT = Math.max(0, this.flipT - dt * 2);
    // Far from the path.
    const off = Math.abs(q.u) - q.halfWidth;
    if (off > 30) this.offT += dt;
    else this.offT = Math.max(0, this.offT - dt);
    // Too slow.
    if (v < 3 && !b.airborne) this.slowT += dt;
    else this.slowT = 0;
    // No progress along the course for a long while (circling against a wall...).
    if (distance - this.progMark > 8 || b.airborne) {
      this.progMark = distance;
      this.noProgT = 0;
    } else this.noProgT += dt;

    // Pinned against a wall: reverse and steer away for a moment.
    if (b.wallContact > 0 && v < 7 && !b.airborne) this.pinnedT += dt;
    else this.pinnedT = Math.max(0, this.pinnedT - dt * 2);
    if (this.pinnedT > 0.5 && this.reverseT <= 0 && this.slowT < 2.0) {
      this.reverseT = 0.9;
      this.pinnedT = 0;
      this.reverseSide = q.u > 0 ? -1 : 1; // at the right wall: swing the bow left while backing
    }

    if (info.racing && (this.slowT > 2.5 || this.offT > 0.5 || this.flipT > 4 || this.noProgT > 7)) {
      ctx.sim.resetBoat(b);
      ctx.stats.stuckResets++;
      this.resetState();
      this.progMark = distance;
      this.idle(input);
      input.throttle = 1;
      return true;
    }
    return false;
  }

  /**
   * Run-up to a vault: course error plus cross-track term (Stanley), on the velocity rather than the hull heading, with
   * a gentle gain. Pure pursuit to a point up the line over-steers at this speed on chop.
   */
  private corridorSteer(v: number, yawMax: number): number {
    const b = this.boat;
    const vx = b.velocity.x;
    const vz = b.velocity.z;
    const vh = Math.hypot(vx, vz) || 1;
    const hx = vx / vh;
    const hz = vz / vh;
    // Course error: angle from the velocity to the line direction (right positive).
    const th = Math.atan2(hx * this.cdz - hz * this.cdx, hx * this.cdx + hz * this.cdz);
    // Cross-track error: + = right of the line.
    const e = (b.position.x - this.cpx) * -this.cdz + (b.position.z - this.cpz) * this.cdx;
    const a = (b.position.x - this.cpx) * this.cdx + (b.position.z - this.cpz) * this.cdz;
    void a;
    // Course error toward the line direction, less the angle that closes the cross-track error (bounded by the clamp below).
    let cmd = th - Math.atan((CORR_K * e) / Math.max(v, 20));
    cmd = clamp(cmd, -0.5, 0.5);
    return clamp((CORR_GAIN * cmd) / yawMax, -0.75, 0.75);
  }

  // ───────────────────────────── pure pursuit ─────────────────────────────

  private pursuit(ctx: DriverCtx, q: TrackSample, s: number, geo: import('./PathModel').BranchGeometry, line: LineData, Ld: number): void {
    const b = this.boat;
    const tmp = ctx.tmp;
    // Planned corridor (shortcut approach or ramp run-up)?
    if ((this.planState === P_APPROACH || this.planState === P_JUMP) && this.planMouth && this.planRamp < 0
      && this.isRaised(this.planMouth)) {
      // Follow the run-up line: from its entry (still inside the channel) to the launch point and on to the landing.
      const a = (b.position.x - this.cpx) * this.cdx + (b.position.z - this.cpz) * this.cdz;
      const e = (b.position.x - this.cpx) * -this.cdz + (b.position.z - this.cpz) * this.cdx; // + = left of the line
      const look = Math.max(Ld * 1.25, 26);
      const aT = clamp(a + look, -this.corrStart, this.cEnd);
      // Approach the line at a bounded angle, as on the normal path: the target stays beside the line when far off it.
      const theta = clamp(APPROACH_ANGLE * (APPROACH_SPEED / Math.max(b.speed, 20)), APPROACH_MIN, APPROACH_MAX);
      const w = look * Math.tan(theta);
      const off = e - clamp(e, -w, w); // zero once within reach of the line
      this.lastTargetX = this.cpx + this.cdx * aT + -this.cdz * off;
      this.lastTargetZ = this.cpz + this.cdz * aT + this.cdx * off;
      return;
    }
    if (this.planState === P_APPROACH || this.planState === P_JUMP) {
      const a = (b.position.x - this.cpx) * this.cdx + (b.position.z - this.cpz) * this.cdz;
      const aT = a + Ld;
      if (aT <= this.cEnd) {
        this.lastTargetX = this.cpx + this.cdx * aT;
        this.lastTargetZ = this.cpz + this.cdz * aT;
        return;
      }
      const over = aT - this.cEnd;
      if (this.planMouth) {
        const m = this.planMouth;
        const bl = ctx.paths.geo(m.branch);
        const sb = Math.min(over, bl.length);
        const ub = bl.at(this.lines[m.branch]!.u, sb);
        ctx.spline.sampleAt(m.branch, sb, ub, tmp);
        this.lastTargetX = tmp.cx + tmp.rx * ub;
        this.lastTargetZ = tmp.cz + tmp.rz * ub;
        return;
      }
    }
    let sT = s + Ld;
    // About to leave the water at a crest: aim the take-off at the landing point on the line.
    {
      const f0 = geo.fidx(s);
      const i0 = Math.floor(f0);
      const nScan = Math.ceil(90 / geo.ds);
      for (let k = 0; k <= nScan; k++) {
        const i = geo.idx(i0 + k);
        const fl = geo.takeoff[i] ? geo.flightFrom(i, Math.max(this.boat.speed, 30)) : 0;
        if (fl > 0) {
          const ahead = Math.max(0, k * geo.ds - (f0 - i0) * geo.ds);
          const land = ahead + fl;
          if (land > Ld) sT = s + land;
          break;
        }
        if (!geo.closed && i0 + k >= geo.n - 1) break;
      }
    }
    const info = ctx.spline.branchInfo(q.branch);
    if (!geo.closed && sT > info.length) {
      // Past the end of an open branch: continue on the main line at the exit.
      const over = sT - info.length;
      const sm = info.exitMainS + over;
      const mainGeo = ctx.paths.geo(0);
      const mainLine = this.lines[0]!;
      const mouth = this.mouthOf(ctx, q.branch);
      const exitU = mouth ? mouth.exitU : 0;
      const uMain = mainGeo.at(mainLine.u, sm);
      const k = saturate(over / 60);
      let u = exitU * (1 - k) + uMain * k + this.du * 0.5;
      u = this.clampU(mainGeo, sm, u);
      ctx.spline.sampleAt(0, sm, u, tmp);
      this.lastTargetX = tmp.cx + tmp.rx * u;
      this.lastTargetZ = tmp.cz + tmp.rz * u;
      return;
    }
    let u = geo.at(line.u, sT) + this.du;
    u = this.clampU(geo, sT, u);
    if (ctx.aw.hasBarredRamps) u = this.keepOffRamps(ctx, q, s, geo, line, sT, u);
    // Bound the approach angle to the line (a fast boat cannot turn into a big lateral error without overshooting).
    {
      const v = this.boat.speed;
      const theta = clamp(APPROACH_ANGLE * (APPROACH_SPEED / Math.max(v, 20)), APPROACH_MIN, APPROACH_MAX);
      const w = Math.max(Ld, 8) * Math.tan(theta);
      const lo = q.u - w;
      const hi = q.u + w;
      if (u < lo) u = lo;
      else if (u > hi) u = hi;
    }
    if (u < this.guardLo) u = this.clampU(geo, sT, this.guardLo);
    if (u > this.guardHi) u = this.clampU(geo, sT, this.guardHi);
    ctx.spline.sampleAt(q.branch, sT, u, tmp);
    this.lastTargetX = tmp.cx + tmp.rx * u;
    this.lastTargetZ = tmp.cz + tmp.rz * u;
  }

  /**
   * Keep the steering target off every barred ramp (the feeder ramp of a hidden route: a hull that hopped it could land on
   * the ledge behind it). The racing line is already shaped round such a ramp, but it picks its side from the LINE, and a
   * hull that the pack has pushed to the other side would be dragged across the ramp to reach it. So each hull commits to
   * the side of the ramp it is on when the ramp comes within RAMP_GUARD_AHEAD (the other side when there is no room on
   * that one), keeps that side until it is past, and the target is bounded to the clear water beside the ramp while the
   * target lies in front of it or on it. Only ever called on a course with barred ramps; the target is the point at
   * distance sT along the branch, u its lateral offset, and the result is the bounded u.
   */
  private keepOffRamps(
    ctx: DriverCtx, q: TrackSample, s: number, geo: import('./PathModel').BranchGeometry, line: LineData, sT: number, u: number,
  ): number {
    const aw = ctx.aw;
    const L = geo.length;
    for (let i = 0; i < aw.ramps.length; i++) {
      if (aw.rampBarred[i] !== 1 || aw.rampBranch[i] !== q.branch || !aw.rampActive(i, ctx.sim.world)) continue;
      const def = aw.ramps[i]!.def;
      const yaw = (def.yawDeg ?? 0) * DEG;
      const cy = Math.abs(Math.cos(yaw));
      const sy = Math.abs(Math.sin(yaw));
      const alongHalf = cy * def.length * 0.5 + sy * def.width * 0.5;
      const acrossHalf = cy * def.width * 0.5 + sy * def.length * 0.5 + this.selfR + RAMP_CLEAR;
      const rs = aw.rampS[i]!;
      const ru = aw.rampU[i]!;
      const ds = geo.closed ? wrapDelta(rs, s, L) : rs - s; // from the hull to the ramp centre
      if (ds > RAMP_GUARD_AHEAD || ds < -(alongHalf + 6)) {
        this.rampSide[i] = 0; // not yet in range, or past it: forget the side
        continue;
      }
      const hw = geo.at(geo.hw, rs);
      const lim = Math.max(0.5, Math.min(hw * 0.82, hw - this.hull.radius - 1.2));
      const edgeL = ru - acrossHalf;
      const edgeR = ru + acrossHalf;
      let side = this.rampSide[i]!;
      if (side === 0) {
        // Commit: the side the hull is on (the side its line is on when it is dead in the middle), unless that side has no room.
        const here = q.u - ru;
        side = Math.abs(here) > 1.5 ? (here > 0 ? 1 : -1) : (geo.at(line.u, rs) >= ru ? 1 : -1);
        if (side > 0 && edgeR > lim && edgeL >= -lim) side = -1;
        else if (side < 0 && edgeL < -lim && edgeR <= lim) side = 1;
        this.rampSide[i] = side;
      }
      // The target only matters while it is in front of the ramp or on it (not once it is beyond the lip).
      const dT = geo.closed ? wrapDelta(rs, sT, L) : rs - sT;
      if (dT < -(alongHalf + 6)) continue;
      if (side > 0) u = Math.max(u, Math.min(edgeR, lim));
      else u = Math.min(u, Math.max(edgeL, -lim));
    }
    return u;
  }

  private mouthOf(ctx: DriverCtx, branch: number): BranchMouth | null {
    const ms = ctx.aw.mouths;
    for (let i = 0; i < ms.length; i++) if (ms[i]!.branch === branch) return ms[i]!;
    return null;
  }

  private clampU(geo: import('./PathModel').BranchGeometry, s: number, u: number): number {
    const hw = geo.at(geo.hw, s);
    const lim = Math.max(0.5, Math.min(hw * 0.82, hw - this.hull.radius - 1.2));
    return u < -lim ? -lim : u > lim ? lim : u;
  }

  // ───────────────────────────── Aegis courtesy ─────────────────────────────

  /** Armed: never steer across into a person alongside or just ahead. Writes guardLo / guardHi. */
  private guardHumans(ctx: DriverCtx, info: AIRaceInfo, q: TrackSample): void {
    const b = this.boat;
    const boats = ctx.boats;
    for (let i = 0; i < boats.length; i++) {
      const o = boats[i]!;
      if (o === b || o.finished || i === this.ramId || !isHuman(info, i) || o.sample.branch !== q.branch) continue;
      const dx = o.position.x - b.position.x;
      const dz = o.position.z - b.position.z;
      const along = dx * this.hfx + dz * this.hfz;
      const closing = (b.velocity.x - o.velocity.x) * this.hfx + (b.velocity.z - o.velocity.z) * this.hfz;
      if (along < -HUMAN_ASTERN || along > HUMAN_AHEAD + Math.max(closing, 0) * HUMAN_CLOSING_S) continue;
      const side = o.sample.u - q.u;
      if (Math.abs(side) < HUMAN_DEAD_AHEAD || Math.abs(side) > HUMAN_FAR_SIDE) continue;
      // Already closer than the clearance: hold this offset (easing away a little) rather than swerve.
      if (side > 0) this.guardHi = Math.min(this.guardHi, Math.max(o.sample.u - HUMAN_CLEAR, q.u - 1.5));
      else this.guardLo = Math.max(this.guardLo, Math.min(o.sample.u + HUMAN_CLEAR, q.u + 1.5));
    }
    // People on both sides: split the difference.
    if (this.guardLo > this.guardHi) this.guardLo = this.guardHi = (this.guardLo + this.guardHi) * 0.5;
  }

  /** Is a person right beside the hull, or just ahead of it and to one side? */
  private humanBeside(ctx: DriverCtx, info: AIRaceInfo): boolean {
    const b = this.boat;
    const boats = ctx.boats;
    for (let i = 0; i < boats.length; i++) {
      const o = boats[i]!;
      if (o === b || o.finished || i === this.ramId || !isHuman(info, i)) continue;
      if (ctx.aw.hasSecrets && !o.airborne && Math.abs(o.position.y - b.position.y) > OTHER_DECK) continue; // another deck
      const dx = o.position.x - b.position.x;
      const dz = o.position.z - b.position.z;
      const along = dx * this.hfx + dz * this.hfz;
      if (along > -HUMAN_ASTERN && along < HUMAN_HOLD_AHEAD
        && Math.abs(dx * this.hrx + dz * this.hrz) < HUMAN_HOLD_SIDE) return true;
    }
    return false;
  }

  // ───────────────────────────── attractors (pickups, ramps, draft, ram) ─────────────────────────────

  private attractors(
    ctx: DriverCtx, world: import('../core/contracts').WorldState, time: number, q: TrackSample, s: number,
    geo: import('./PathModel').BranchGeometry, line: LineData, finalSector: boolean, finalLap: boolean,
    info: AIRaceInfo,
  ): void {
    const b = this.boat;
    const aw = ctx.aw;
    const branch = q.branch;
    const L = geo.length;
    this.draftId = -1;
    this.ramId = -1;

    // Pickups: gentle lines through reachable canisters.
    if (b.fuel < MAX_FUEL - 0.5) {
      let bestD = 150;
      let bestDu = 0;
      const pb = aw.pickBranch;
      for (let i = 0; i < pb.length; i++) {
        if (pb[i] !== branch) continue;
        if (world.pickupReadyAt[i]! > time) continue;
        if (aw.pickY[i]! > 3.9) continue;
        let ds = aw.pickS[i]! - s;
        if (geo.closed) ds = wrapDelta(aw.pickS[i]!, s, L);
        if (ds < 4 || ds >= bestD) continue;
        const uLine = geo.at(line.u, aw.pickS[i]!);
        const dev = aw.pickU[i]! - uLine;
        const worth = Math.min(aw.pickValue[i]!, MAX_FUEL - b.fuel);
        const maxDev = 4 + 0.9 * worth + 5 * this.boostGreed;
        if (Math.abs(dev) > maxDev) continue;
        bestD = ds;
        bestDu = dev;
      }
      if (bestD < 150) {
        const w = smoothstep(150, 40, bestD);
        this.duTarget = bestDu * w;
      }
    }

    // Ramps on the current branch: line up with the axis when the line already passes over them.
    this.rampTarget = -1;
    if (branch === 0 || true) {
      for (let i = 0; i < aw.ramps.length; i++) {
        const r = aw.ramps[i]!;
        if (r.def.branch !== branch || !aw.rampActive(i, world) || !this.rampOk[i]) continue;
        let ds = r.def.s - s;
        if (geo.closed) ds = wrapDelta(r.def.s, s, L);
        if (ds < -6 || ds > 150) continue;
        const uLine = geo.at(line.u, r.def.s);
        const dev = r.def.u - uLine;
        const half = r.def.width * 0.5;
        if (Math.abs(dev) <= half + this.selfR + 4) {
          // Drive over the ramp: aim at its centre line.
          const w = smoothstep(150, 55, Math.max(ds, 0));
          this.duTarget = dev * w;
          this.rampTarget = i;
        }
      }
    }

    // Draft Tactician: sit in the calm trough behind the nearest rival ahead.
    // Bruiser: line up with a rival to ram it while Overdrive is deployed.
    const arche = this.archetype;
    if (arche === 'draftTactician' || arche === 'bruiser') {
      const boats = ctx.boats;
      let bestAlong = INF;
      let bestU = 0;
      let bestId = -1;
      const px = b.position.x;
      const pz = b.position.z;
      const ramming = arche === 'bruiser' && b.overdrive && b.morph > 0.5;
      for (let i = 0; i < boats.length; i++) {
        const o = boats[i]!;
        if (o === b || o.finished || o.airborne) continue;
        if (aw.hasSecrets && Math.abs(o.position.y - b.position.y) > OTHER_DECK) continue; // another deck
        const dx = o.position.x - px;
        const dz = o.position.z - pz;
        const along = dx * this.hfx + dz * this.hfz;
        const perp = dx * this.hrx + dz * this.hrz;
        if (arche === 'draftTactician') {
          if (along < 14 || along > 90 || Math.abs(perp) > 16 || o.speed < 22) continue;
        } else if (along < 3 || along > 46 || Math.abs(perp) > 15 || !ramming) continue;
        if (along < bestAlong) {
          bestAlong = along;
          bestId = i;
          bestU = (dx * q.rx + dz * q.rz) + q.u;
        }
      }
      if (bestId >= 0) {
        const o = boats[bestId]!;
        const uLineHere = q.u;
        if (arche === 'draftTactician') {
          const passing = finalSector || (finalLap && b.fuel > 6);
          if (!passing) {
            // Follow the wake: lateral = leader's lateral, gap ~ 26 m.
            this.draftId = bestId;
            this.duTarget = clamp(bestU - geo.at(line.u, s + bestAlong), -22, 22);
            const gapErr = bestAlong - 26;
            const cap = o.speed + clamp(gapErr * 0.45, -6, 5);
            if (bestAlong < 60 && cap < this.vCap) this.vCap = cap;
          } else {
            // Slingshot: pull out of the trough to the roomier side.
            const roomL = q.halfWidth * 0.8 + bestU;
            const roomR = q.halfWidth * 0.8 - bestU;
            const side = roomR >= roomL ? 1 : -1;
            this.duTarget = clamp(bestU + side * 7.5 - geo.at(line.u, s + bestAlong), -22, 22);
          }
        } else {
          // Bruiser rams.
          this.ramId = bestId;
          const px2 = o.position.x + o.velocity.x * 0.35;
          const pz2 = o.position.z + o.velocity.z * 0.35;
          const uo = (px2 - q.cx) * q.rx + (pz2 - q.cz) * q.rz;
          this.duTarget = clamp(uo - geo.at(line.u, s + bestAlong), -22, 22);
        }
        void uLineHere;
      }
    }
    void info;
  }

  // ───────────────────────────── 3-probe threat scan ─────────────────────────────

  /**
   * Three probes (centre, left 30 deg, right 30 deg) laid out along the PLANNED PATH rather than the hull heading,
   * so they bend with the course. Everything is evaluated in track coordinates: distance ahead along the branch and
   * lateral offset from where we plan to be. Items without track coordinates (the catastrophe zone, rivals on another
   * branch) fall back to world-space rays. Returns urgency 0..1 (1 = imminent); writes duTarget (override) and vCap.
   */
  private scanThreats(
    ctx: DriverCtx, world: import('../core/contracts').WorldState, time: number, q: TrackSample, s: number,
    geo: import('./PathModel').BranchGeometry, line: LineData, v: number, finalSector: boolean,
  ): number {
    const b = this.boat;
    const aw = ctx.aw;
    const branch = q.branch;
    this.hitL = this.hitR = false;
    this.thrScore = INF;
    this.thrIdx = -1;
    const px = b.position.x;
    const pz = b.position.z;
    void finalSector;
    this.scanGeo = geo;
    this.scanLine = line;
    this.scanS = s;
    this.scanU = q.u;
    const L = geo.length;
    const closed = geo.closed;

    // Rivals.
    const boats = ctx.boats;
    for (let i = 0; i < boats.length; i++) {
      const o = boats[i]!;
      if (o === b || o.finished) continue;
      if (i === this.draftId || i === this.ramId) continue;
      const rad = Math.max(o.spec.beam * 0.5 + 0.3, o.spec.length * 0.32);
      const os = o.sample;
      if (os.branch === branch && !o.airborne) {
        const ds = closed ? wrapDelta(os.s, s, L) : os.s - s;
        const vAl = o.velocity.x * this.hfx + o.velocity.z * this.hfz;
        this.consider(ds, os.u, rad, Thr.Rival, i, vAl, v);
      } else {
        // A person on a hidden route that passes under or over us is on another deck: not in our way.
        if (aw.hasSecrets && !o.airborne && Math.abs(o.position.y - b.position.y) > OTHER_DECK) continue;
        this.probeWorld(px, pz, o.position.x, o.position.z, rad, Thr.Rival, i, o.velocity.x, o.velocity.z, v);
      }
    }
    // Hazards (mines, drums, debris).
    for (let i = 0; i < aw.hazX.length; i++) {
      if (aw.hazBranch[i] !== branch || !aw.hazardActive(i, world)) continue;
      this.consider(closed ? wrapDelta(aw.hazS[i]!, s, L) : aw.hazS[i]! - s, aw.hazU[i]!, 3.2, Thr.Hazard, i, 0, v);
    }
    // Obstacles.
    for (let i = 0; i < aw.obsX.length; i++) {
      if (aw.obsBranch[i] !== branch || !aw.obstacleActive(i, world)) continue;
      this.consider(
        closed ? wrapDelta(aw.obsS[i]!, s, L) : aw.obsS[i]! - s, aw.obsU[i]!, aw.obsR[i]! + 0.8, Thr.Obstacle, i, 0, v,
      );
    }
    // Destructibles: ram them in Overdrive, otherwise steer around.
    if (!(b.overdrive && b.morph > 0.55)) {
      for (let i = 0; i < aw.desX.length; i++) {
        if (aw.desBranch[i] !== branch || world.destroyed[i]) continue;
        this.consider(
          closed ? wrapDelta(aw.desS[i]!, s, L) : aw.desS[i]! - s, aw.desU[i]!, aw.desR[i]! + 0.6, Thr.Destructible, i, 0, v,
        );
      }
    }
    // Closed gates.
    for (let i = 0; i < aw.gateX.length; i++) {
      if (world.gateOpen[i]! >= 0.6 || aw.gateBranch[i] !== branch) continue;
      this.consider(
        closed ? wrapDelta(aw.gateS[i]!, s, L) : aw.gateS[i]! - s, aw.gateU[i]!, aw.gateR[i]! + 1, Thr.Gate, i, 0, v,
      );
    }
    // Ramps we do not use are solid blocks.
    for (let i = 0; i < aw.ramps.length; i++) {
      if (aw.rampBranch[i] !== branch || i === this.rampTarget || !aw.rampActive(i, world)) continue;
      this.consider(
        closed ? wrapDelta(aw.rampS[i]!, s, L) : aw.rampS[i]! - s, aw.rampU[i]!, this.rampClear[i]! + 0.5, Thr.Ramp, i, 0, v,
      );
    }
    // Catastrophe danger zones: stay away from the splashdown point while the set-piece is falling.
    for (let i = 0; i < world.catastrophes.length; i++) {
      if (world.catastrophes[i]!.phase !== 1) continue;
      this.probeWorld(px, pz, aw.catX[i]!, aw.catZ[i]!, 58, Thr.Zone, i, 0, 0, v);
    }

    if (this.thrIdx < 0) {
      // Nothing ahead: release the side lock.
      if (time > this.avoidUntil) this.avoidSide = 0;
      return 0;
    }

    // Primary threat: choose the side with the cheaper detour.
    const along = Math.max(this.thrAlong, 0);
    const sO = s + along;
    const uO = this.thrU;
    const uLineO = geo.at(line.u, sO);
    const hwO = geo.at(geo.hw, sO);
    const lim = Math.max(0.5, Math.min(hwO * 0.82, hwO - this.hull.radius - 1.2));
    const need = this.thrRad + this.selfR + 1.6 + (this.thrKind === Thr.Rival ? 0.6 : 1.2);
    const candL = uO - need;
    const candR = uO + need;
    let costL = Math.abs(candL - uLineO) * 0.6;
    let costR = Math.abs(candR - uLineO) * 0.6;
    if (candL < -lim) costL += 30 + (-lim - candL) * 5;
    if (candR > lim) costR += 30 + (candR - lim) * 5;
    if (this.hitL) costL += 14;
    if (this.hitR) costR += 14;
    if (this.avoidSide < 0) costL -= 7;
    else if (this.avoidSide > 0) costR -= 7;
    // Slight personality preference to break ties.
    costL += this.linePref * 0.8;
    costR -= this.linePref * 0.8;
    const goLeft = costL < costR;
    let cand = goLeft ? candL : candR;
    const blocked = (goLeft ? costL : costR) >= 30;
    cand = clamp(cand, -lim, lim);
    this.avoidSide = goLeft ? -1 : 1;
    this.avoidUntil = time + 1.1;
    this.duTarget = cand - uLineO;

    // Speed response.
    const gap = this.thrAlong - this.thrRad - this.selfR;
    const aBrake = BRAKE_DECEL * BRAKE_USE;
    let ttc = INF;
    if (this.thrClosing > 0.5) ttc = Math.max(gap, 0) / this.thrClosing;
    else if (this.thrKind !== Thr.Rival) ttc = Math.max(gap, 0) / Math.max(v, 8);
    if (blocked) {
      if (this.thrKind === Thr.Rival) {
        const cap = this.thrVAlong + clamp(0.55 * (gap - 9), -10, 6);
        if (cap < this.vCap) this.vCap = Math.max(cap, 6);
      } else {
        const room = Math.max(0, gap - 7);
        const cap = Math.sqrt(2 * aBrake * room) + 3;
        if (cap < this.vCap) this.vCap = cap;
      }
    } else if (this.thrKind === Thr.Rival && gap < 8 && this.thrClosing > 4) {
      // Collision course even with the detour: lift.
      const cap = this.thrVAlong + 2;
      if (cap < this.vCap) this.vCap = Math.max(cap, 6);
    }
    return saturate(1 - ttc / 1.8);
  }

  /**
   * Test one item given in track coordinates. `ds` = path distance ahead, `uObs` = its lateral coordinate.
   * The three probes sit on the planned path: centre on it, the others on the +-30 deg rays from our position.
   */
  private consider(ds: number, uObs: number, rad: number, kind: number, idx: number, vAlong: number, v: number): void {
    if (ds > this.range + rad + 6 || ds < -rad - 3) return;
    const geo = this.scanGeo!;
    const line = this.scanLine!;
    // Where we intend to be when we reach it: blend from where we are now to the racing line.
    const a = ds > 0 ? ds : 0;
    const uPlan = this.scanU + (geo.at(line.u, this.scanS + a) + this.du - this.scanU) * smoothstep(0, 45, a);
    const perp = uObs - uPlan;
    const need = rad + this.selfR + 1.2;
    let closing = v;
    if (kind === Thr.Rival) {
      closing = v - vAlong;
      if (ds > 6 && closing < 0.3 && Math.abs(perp) > need * 0.7) return;
    }
    const r = this.range;
    const off = Math.tan(PROBE_ANGLE) * Math.max(ds, 0); // lateral reach of the +-30 deg probes
    const hC = ds > -rad && ds - rad < r && Math.abs(perp) < need;
    const hL = ds > -rad && ds - rad < r && Math.abs(perp + off) < need;
    const hR = ds > -rad && ds - rad < r && Math.abs(perp - off) < need;
    if (!hC && !hL && !hR) return;
    if (hL) this.hitL = true;
    if (hR) this.hitR = true;
    // The primary threat is the nearest one that is actually in the way (centre probe, or any probe when very close).
    if (!hC && !(ds < 18 && (hL || hR))) return;
    const score = Math.max(ds - rad, -1);
    if (score < this.thrScore) {
      this.thrScore = score;
      this.thrAlong = ds;
      this.thrU = uObs;
      this.thrRad = rad;
      this.thrKind = kind;
      this.thrIdx = idx;
      this.thrVAlong = vAlong;
      this.thrClosing = kind === Thr.Rival ? closing : v;
    }
  }

  /** World-space fallback: straight probes along the hull heading. */
  private probeWorld(
    px: number, pz: number, ox: number, oz: number, rad: number, kind: number, idx: number,
    ovx: number, ovz: number, v: number,
  ): void {
    const dx = ox - px;
    const dz = oz - pz;
    const reach = this.range + rad + 6;
    if (dx * dx + dz * dz > reach * reach) return;
    const along = dx * this.hfx + dz * this.hfz;
    if (along < -rad - 3) return;
    const perp = dx * this.hrx + dz * this.hrz;
    // Convert to track coordinates at the point where the item sits.
    const geo = this.scanGeo!;
    const sO = this.scanS + Math.max(along, 0);
    const uObs = (ox - geo.at(geo.cx, sO)) * geo.at(geo.rx, sO) + (oz - geo.at(geo.cz, sO)) * geo.at(geo.rz, sO);
    void perp;
    this.consider(along, uObs, rad, kind, idx, ovx * this.hfx + ovz * this.hfz, v);
  }

  // ───────────────────────────── branch plan ─────────────────────────────

  private updatePlan(
    ctx: DriverCtx, input: BoatInput, time: number, q: TrackSample, v: number, lap: number,
    finalLap: boolean, airborne: boolean, geo: import('./PathModel').BranchGeometry,
  ): void {
    const aw = ctx.aw;
    void geo;
    void lap;

    // Active plan bookkeeping.
    if (this.planState !== P_NONE && this.planMouth) {
      const m = this.planMouth;
      if (q.branch === m.branch && this.planState !== P_JUMP && this.planState !== P_DIVE) {
        // Landed (or drove) onto the branch.
        if (this.planState === P_AIR) ctx.stats.vaultLandedOnBranch++;
        ctx.stats.shortcutsTaken++;
        this.planState = P_NONE;
        this.planMouth = null;
      }
    }
    switch (this.planState) {
      case P_APPROACH: this.planApproach(ctx, input, time, q, v, airborne); break;
      case P_DIVE: this.planDiveSequence(ctx, input, time, q, v); break;
      case P_JUMP: this.planJump(ctx, input, time, q, airborne); break;
      case P_AIR: this.planAir(ctx, input, time, q, airborne); break;
      default: break;
    }
    if (this.planState !== P_NONE) return;

    // Roll decisions for upcoming mouths (only when travelling on the main loop).
    if (q.branch !== 0) return;
    const mainLen = ctx.spline.mainLength;
    for (let k = 0; k < aw.mouths.length; k++) {
      const m = aw.mouths[k]!;
      // Hidden routes are not a rival's to find, and nothing is planned toward a route off a route (see BranchMouth.aiTakes).
      if (!m.aiTakes) continue;
      const dm = wrapDelta(m.entryMainS, q.mainS, mainLen);
      // Not built by the time we get there: no dice, no approach.
      if (!aw.mouthOpenAt(m, ctx.sim.world, time + Math.max(dm, 0) / Math.max(v, 40))) continue;
      const window = this.approachDistance(m, v);
      if (dm < -25 || dm > window + 120) {
        if (dm > window + 120 || dm < -60) this.decided[m.branch] = 0;
        continue;
      }
      if (dm > window) continue;
      if (this.decided[m.branch]) {
        if (this.take[m.branch] && dm > -10) this.beginApproach(ctx, m, time, q, v, finalLap);
        continue;
      }
      this.decided[m.branch] = 1;
      this.take[m.branch] = this.rollTake(ctx, m, time, dm, v) ? 1 : 0;
      if (this.take[m.branch]) this.beginApproach(ctx, m, time, q, v, finalLap);
    }
  }

  private approachDistance(m: BranchMouth, v: number): number {
    const raised = m.rise > 1.5;
    return raised ? Math.max(170, 3.0 * v + 80) : Math.max(110, 1.8 * v);
  }

  private isRaised(m: BranchMouth): boolean {
    return m.rise > 1.5;
  }

  /** Roll the seeded dice for one mouth. */
  private rollTake(ctx: DriverCtx, m: BranchMouth, time: number, dm: number, v: number): boolean {
    const b = this.boat;
    const ci = CLS_INDEX[this.cls];
    const raised = this.isRaised(m);
    let p: number;
    // A hunter secret (SecretDef.ai) costs distance as often as it saves it, so it is rolled like a raised shortcut: the
    // shortcut hunters go for it, the others mostly do not. (Built, but no course sets it: every secret says 'never'.)
    if (raised || m.requiresBoost || m.secret) {
      p = (this.archetype === 'shortcutHunter' ? HUNTER_TAKE[ci]! : OTHER_TAKE[ci]!);
      if (this.archetype !== 'shortcutHunter') p *= 1 - 0.3 * m.risk;
    } else {
      p = m.gain > 15 ? 0.85 : m.gain > -15 ? 0.5 : 0.12;
      p *= 1 - 0.25 * m.risk * (this.archetype === 'shortcutHunter' ? 0.3 : 1);
    }
    const roll = this.rng();
    if (roll >= p) return false;
    // Affordability: the vault costs fuel; requiresBoost needs Overdrive through the flight.
    if (raised && m.ramp < 0) {
      const apexMax = vaultApexFor(VAULT_FULL_HOLD) * this.hull.loft * VAULT_DIVE_APEX_BONUS;
      if (m.rise + 1.2 > apexMax) return false;
      if (b.fuel < VAULT_MIN_FUEL + 0.35) return false;
    }
    if (m.requiresBoost && b.fuel < VAULT_COST + 2.4) return false;
    // Gates: only if the gate will be open on arrival.
    if (m.gate >= 0 && !this.gateOpenOnArrival(ctx, m, time, Math.max(dm, 0), v)) return false;
    return true;
  }

  private gateOpenOnArrival(ctx: DriverCtx, m: BranchMouth, time: number, dist: number, v: number): boolean {
    const g = ctx.layout.gates[m.gate]!;
    const eta = (dist + g.s) / Math.max(v, 40);
    for (let k = -1; k <= 3; k++) {
      if (!ctx.aw.gateOpenAt(m.gate, time + eta + 0.45 * k)) return false;
    }
    return true;
  }

  private beginApproach(ctx: DriverCtx, m: BranchMouth, time: number, q: TrackSample, v: number, finalLap: boolean): void {
    void time;
    void finalLap;
    void q;
    void v;
    const aw = ctx.aw;
    ctx.stats.approaches++;
    this.planMouth = m;
    this.planState = P_APPROACH;
    this.planTimer = 0;
    this.planDive = false;
    this.planRamp = -1;
    this.cpx = m.ex;
    this.cpz = m.ez;
    this.cdx = m.etx;
    this.cdz = m.etz;
    this.cEnd = 0;
    this.corrD = 0;
    this.wallSide = 0;
    if (this.isRaised(m) && !(m.ramp >= 0 && this.rampOk[m.ramp])) {
      const D = this.vaultSolution(m, this.approachSpeed);
      if (D < 0 || !this.buildCorridor(ctx, m, D)) {
        this.take[m.branch] = 0; // the answer will not change: no retry every tick
        this.planState = P_NONE;
        this.planMouth = null;
        return;
      }
    }
    if (m.ramp >= 0 && this.isRaised(m) && aw.rampActive(m.ramp, ctx.sim.world) && this.rampOk[m.ramp]) {
      const r = aw.ramps[m.ramp]!;
      // Run-up along the ramp axis, aimed through the centre; hands over to the branch after the lip.
      this.planRamp = m.ramp;
      this.cpx = r.x;
      this.cpz = r.z;
      this.cdx = r.fx;
      this.cdz = r.fz;
      this.cEnd = r.def.length * 0.5 + 6;
    }
  }

  /**
   * Lay out the vault run-up: a straight line that ends at the launch point Pl (on the roomy side of the main channel)
   * and points at the landing point A on the branch centre-line at flight distance D. The boat follows that line from
   * where it is still inside the channel, so it arrives at Pl already travelling at A.
   */
  private buildCorridor(ctx: DriverCtx, m: BranchMouth, D: number): boolean {
    const bg = ctx.paths.geo(m.branch);
    const mg = ctx.paths.geo(0);
    const ie = Math.round(m.entryMainS / mg.ds) % mg.n;
    // Which side of the main the entry sits on, and whether the strip pokes through the main wall.
    const uE = (m.ex - mg.cx[ie]!) * mg.rx[ie]! + (m.ez - mg.cz[ie]!) * mg.rz[ie]!;
    const hwM = mg.hw[ie]!;
    const side = uE >= 0 ? 1 : -1;
    this.wallSide = Math.abs(uE) + bg.hw[0]! > hwM - 1 ? side : 0;
    // How far before the mouth the launch has to happen: the hull must be CROSS_CLEAR above the ledge when it passes the
    // mouth (and so the main channel wall), so that project() hands it over to the branch.
    const vy = this.planVyT;
    const need = m.rise + CROSS_CLEAR;
    const disc = vy * vy - 2 * GRAVITY * need;
    const tc = this.wallSide === 0 ? 0.3 : disc > 0 ? (vy - Math.sqrt(disc)) / GRAVITY : vy / GRAVITY;
    const dPre = Math.max(this.approachSpeed * tc, 14);
    // Landing point on the branch: the first node whose distance from the mouth completes the flight.
    const chord = D - dPre;
    let ai = -1;
    for (let i = Math.ceil(24 / bg.ds); i < bg.n; i++) {
      if (Math.hypot(bg.cx[i]! - m.ex, bg.cz[i]! - m.ez) >= chord) {
        ai = i;
        break;
      }
    }
    if (ai < 0 || ai * bg.ds > Math.min(m.length * 0.7, LAND_MAX_S + 20)) return false;
    const ax = bg.cx[ai]!;
    const az = bg.cz[ai]!;
    const cl = Math.hypot(ax - m.ex, az - m.ez) || 1;
    const dx = (ax - m.ex) / cl;
    const dz = (az - m.ez) / cl;
    const px = m.ex - dx * dPre;
    const pz = m.ez - dz * dPre;
    // The launch point must be inside the main channel with room for the hull. In a wide channel that reaches closer to
    // the wall than 80% of the half width (the Grotto's run-up does: its mouth sits at the very edge of the lagoon).
    let nb = ie;
    let bd = Infinity;
    for (let k = -90; k <= 12; k++) {
      const i = (((ie + k) % mg.n) + mg.n) % mg.n;
      const ddx = px - mg.cx[i]!;
      const ddz = pz - mg.cz[i]!;
      const dd = ddx * ddx + ddz * ddz;
      if (dd < bd) {
        bd = dd;
        nb = i;
      }
    }
    const uP = (px - mg.cx[nb]!) * mg.rx[nb]! + (pz - mg.cz[nb]!) * mg.rz[nb]!;
    if (Math.abs(uP) > Math.max(0.8 * mg.hw[nb]!, mg.hw[nb]! - this.hull.radius - 2)) return false;
    this.cpx = px;
    this.cpz = pz;
    this.cdx = dx;
    this.cdz = dz;
    this.cEnd = D + 12;
    this.corrD = D;
    // How far back the line stays comfortably inside the channel.
    let back = 0;
    for (let t = 8; t <= 220; t += 8) {
      const qx = px - this.cdx * t;
      const qz = pz - this.cdz * t;
      let best = Infinity;
      let bi = ie;
      for (let k = -50; k <= 50; k++) {
        const i = (((nb + k) % mg.n) + mg.n) % mg.n;
        const dx = qx - mg.cx[i]!;
        const dz = qz - mg.cz[i]!;
        const dd = dx * dx + dz * dz;
        if (dd < best) {
          best = dd;
          bi = i;
        }
      }
      const u = (qx - mg.cx[bi]!) * mg.rx[bi]! + (qz - mg.cz[bi]!) * mg.rz[bi]!;
      if (Math.abs(u) > CORRIDOR_U * mg.hw[bi]!) break;
      back = t;
    }
    this.corrStart = clamp(back, 40, 110);
    return true;
  }

  private abortPlan(ctx: DriverCtx, why = ''): void {
    ctx.stats.aborts++;
    this.dbgAbort = why;
    if (this.planMouth) this.take[this.planMouth.branch] = 0; // no second try at the same mouth this lap
    this.planState = P_NONE;
    this.planMouth = null;
  }

  private planApproach(
    ctx: DriverCtx, input: BoatInput, time: number, q: TrackSample, v: number, airborne: boolean,
  ): void {
    const b = this.boat;
    const m = this.planMouth!;
    const raised = this.isRaised(m);
    // Position along / across the corridor.
    const a = (b.position.x - this.cpx) * this.cdx + (b.position.z - this.cpz) * this.cdz;
    const across = (b.position.x - this.cpx) * (-this.cdz) + (b.position.z - this.cpz) * this.cdx;
    this.planTimer += 1 / 120;
    if (a > this.cEnd + 40 || (q.branch !== 0 && q.branch !== m.branch)) {
      this.abortPlan(ctx, 'corridor');
      return;
    }
    if (!raised) return; // plain alternate route: just follow the corridor onto the branch

    if (this.planRamp >= 0) {
      // Ramp run-up: nothing to press, the wedge launches us. Move to AIR once flying.
      if (airborne) {
        this.planState = P_AIR;
        this.planFlightStart = time;
        ctx.stats.rampsUsed++;
      }
      return;
    }

    // Vault timing. The vault is sized for the ledge (apex well above it so project() hands the hull over to the
    // branch before the main channel wall gets in the way), then the landing point is predicted: the node of the
    // branch centre-line at flight distance D from here. Press when that point is inside the usable stretch of the
    // branch and the velocity points at it.
    const dE = (m.ex - b.position.x) * m.etx + (m.ez - b.position.z) * m.etz; // along the entry tangent
    if (dE < -15) {
      this.abortPlan(ctx, 'passed');
      return;
    }
    const D = this.vaultSolution(m, v);
    if (D < 0) {
      this.abortPlan(ctx, 'noD');
      return;
    }
    const st = this.solveAim(ctx, m, D);
    if (st === AIM_PASSED) {
      this.abortPlan(ctx, 'aimPassed');
      return;
    }
    if (st !== AIM_READY) {
      this.dbgWhy = 5 + st;
      return;
    } // not at the launch point yet: keep following the run-up line
    // The flight line has to pass through the mouth centre, a launch distance before it (a late or sideways press
    // runs along the strip's outer edge, where project() does not hand the hull over to the branch).
    {
      const vx = b.velocity.x;
      const vz = b.velocity.z;
      const vh = Math.hypot(vx, vz) || 1;
      const ex = m.ex - b.position.x;
      const ez = m.ez - b.position.z;
      const along = (ex * vx + ez * vz) / vh;
      const across = Math.abs((ex * vz - ez * vx) / vh);
      const dPre = Math.hypot(this.cpx - m.ex, this.cpz - m.ez);
      if (across > MOUTH_LATERAL || along < dPre * 0.55 || along > dPre + 60) {
        this.dbgWhy = 3;
        if (along < dPre * 0.55 - 8) this.abortPlan(ctx, 'late');
        return;
      }
    }
    // The branch strip pokes through the main channel's wall: the hull must be high when it crosses that wall plane
    // (project() hands over to the branch only above the ledge), or the wall deflects it.
    if (this.wallSide !== 0 && q.branch === 0) {
      const vlat = (b.velocity.x * q.rx + b.velocity.z * q.rz) * this.wallSide;
      const room = q.halfWidth - 2.0 - this.wallSide * q.u;
      if (vlat > 0.5) {
        const tc = Math.max(room, 0) / vlat;
        const yc = this.planVyT * tc - 0.5 * GRAVITY * tc * tc;
        if (yc < m.rise + CROSS_CLEAR) {
          this.dbgWhy = 4;
          return;
        }
      }
    }
    // The vault needs a wet hull and a settled vertical speed (the launch adds to whatever the hull has).
    if (b.airTime > 0.05 || b.airborne || b.immersion < 0.15 || b.velocity.y > 6 || b.velocity.y < -7) {
      this.dbgWhy = 1;
      return;
    }
    if (v < 26 || b.fuel < VAULT_MIN_FUEL) return;
    // Travelling straight: a turning hull keeps rotating the velocity through the charge and the flight.
    if (Math.abs(b.angularVelocity.y) > 0.3 || Math.abs(b.steer) > 0.6) {
      this.dbgWhy = 2;
      return;
    }
    if (m.gate >= 0 && !this.gateOpenOnArrival(ctx, m, time, Math.max(dE, 0), v)) {
      this.abortPlan(ctx, 'gate');
      return;
    }
    if (this.planDive) {
      this.planState = P_DIVE;
      this.planDiveStep = 0;
      this.planTimer = 0;
    } else {
      this.planState = P_JUMP;
      this.planTimer = 0;
    }
    void input;
    void across;
    void airborne;
  }

  /**
   * Predict where a vault pressed now (flight distance D, velocity direction as it is) would come down, in terms of
   * the branch centre-line. Moves the pursuit carrot (aimX/aimZ) and returns AIM_FAR (landing would be short of the
   * usable stretch), AIM_READY (it lands inside it, lined up), AIM_OFF (right distance, wrong direction) or
   * AIM_PASSED (the window is gone).
   */
  private solveAim(ctx: DriverCtx, m: BranchMouth, D: number): number {
    const b = this.boat;
    const geo = ctx.paths.geo(m.branch);
    const px = b.position.x;
    const pz = b.position.z;
    const ds = geo.ds;
    const n = geo.n;
    const iMin = Math.ceil(LAND_MIN_S / ds);
    const iMax = Math.min(n - 2 - Math.ceil(20 / ds), Math.floor(Math.min(m.length * 0.7, LAND_MAX_S) / ds));
    // First node at distance >= D from here.
    let found = -1;
    const d2 = D * D;
    for (let i = Math.ceil(10 / ds); i <= iMax + 6 && i < n; i++) {
      const dx = geo.cx[i]! - px;
      const dz = geo.cz[i]! - pz;
      if (dx * dx + dz * dz >= d2) {
        found = i;
        break;
      }
    }
    let carrot: number;
    let state: number;
    if (found < 0) {
      // The whole branch is nearer than D: the vault would overshoot it (or it is a long way off, behind us).
      carrot = Math.min(iMax, n - 1);
      state = AIM_PASSED;
    } else if (found < iMin) {
      carrot = iMin + Math.ceil(10 / ds);
      state = AIM_FAR;
    } else if (found > iMax) {
      carrot = iMax;
      state = AIM_PASSED;
    } else {
      carrot = found;
      state = AIM_READY;
    }
    if (state === AIM_READY) {
      // Lined up? Compare the landing point along the velocity direction with the centre-line.
      const vx = b.velocity.x;
      const vz = b.velocity.z;
      const vh = Math.hypot(vx, vz) || 1;
      const lx = px + (vx / vh) * D;
      const lz = pz + (vz / vh) * D;
      let best = Infinity;
      let bj = found;
      for (let j = Math.max(0, found - 14); j <= Math.min(n - 1, found + 14); j++) {
        const dx = lx - geo.cx[j]!;
        const dz = lz - geo.cz[j]!;
        const dd = dx * dx + dz * dz;
        if (dd < best) {
          best = dd;
          bj = j;
        }
      }
      const e = (lx - geo.cx[bj]!) * geo.rx[bj]! + (lz - geo.cz[bj]!) * geo.rz[bj]!;
      this.aimErr = e;
      if (Math.abs(e) > Math.max(1.6, LAND_LATERAL * geo.hw[bj]!) || bj < iMin - 4) state = AIM_OFF;
    }
    void carrot;
    return state;
  }

  /**
   * Size the vault for the entry: the cheapest hold whose apex clears the ledge by VAULT_CLEARANCE (so the hull is well
   * above it when it crosses the near edge), a Dive-Vault if that is not enough. Returns the horizontal flight distance
   * D from the press to the touch-down at ledge height, or -1 when the ledge cannot be reached. Sets planHold / planDive.
   */
  private vaultSolution(m: BranchMouth, v: number): number {
    const b = this.boat;
    const loft = this.hull.loft;
    const plainMax = vaultApexFor(VAULT_FULL_HOLD) * loft;
    // Wanted peak above the launch level; settle for less when the class cannot loft that high (a measured apex is
    // about APEX_BIAS above vaultApexFor).
    const want = Math.min(m.rise + VAULT_CLEARANCE, plainMax * 0.985 + APEX_BIAS);
    const needY = Math.max(want, m.rise + 2.4 + (this.cls === 'novice' ? 0.5 : 0));
    let hold = -1;
    let apex = 0;
    for (let h = 0.11; h <= VAULT_FULL_HOLD + 1e-6; h += 0.01) {
      const a = vaultApexFor(h) * loft + APEX_BIAS;
      if (a >= needY) {
        hold = h;
        apex = a;
        break;
      }
    }
    this.planDive = false;
    if (hold < 0) {
      const a = vaultApexFor(VAULT_FULL_HOLD) * loft * VAULT_DIVE_APEX_BONUS + APEX_BIAS;
      if (a < needY || b.fuel < VAULT_MIN_FUEL + 0.3) return -1;
      this.planDive = true;
      hold = VAULT_FULL_HOLD;
      apex = a;
    }
    this.planVyT = Math.sqrt(2 * GRAVITY * needY);
    // Time to come back down to the ledge height after launch.
    const v0 = Math.sqrt(2 * GRAVITY * apex);
    const disc = Math.max(0, v0 * v0 - 2 * GRAVITY * m.rise);
    const tLand = (v0 + Math.sqrt(disc)) / GRAVITY;
    const tLaunch = this.planDive ? VAULT_ANTICIPATION + 0.17 : Math.max(hold, VAULT_ANTICIPATION);
    const vh = Math.max(v, 20) * (this.planDive ? 1.1 : 1);
    return vh * (tLaunch + tLand) * (1 - AIR_DRAG_LOSS);
  }

  private planDiveSequence(ctx: DriverCtx, input: BoatInput, time: number, q: TrackSample, v: number): void {
    // Tap brake (> 0.5) then release and press boost within 180 ms.
    void v;
    const b = this.boat;
    this.planTimer += 1 / 120;
    if (this.planDiveStep === 0) {
      input.brake = 1;
      input.throttle = 0;
      if (this.planTimer > 0.05) {
        this.planDiveStep = 1;
        this.planTimer = 0;
      }
    } else if (this.planDiveStep === 1) {
      input.brake = 0;
      input.boost = true;
      this.heavyBrakeT = -10;
      this.planDiveStep = 2;
      this.planTimer = 0;
    } else {
      input.boost = true;
      if (this.planTimer > 0.1 || b.airborne) {
        this.planState = P_AIR;
        this.planFlightStart = time;
        ctx.stats.vaultsStarted++;
      }
    }
    void q;
  }

  private planJump(ctx: DriverCtx, input: BoatInput, time: number, q: TrackSample, airborne: boolean): void {
    void q;
    this.planTimer += 1 / 120;
    const b = this.boat;
    // Release when the launch (current vertical speed plus what the vault adds for this hold) reaches the target:
    // a hull that is already rising on a wave needs a shorter hold, one in a trough a longer one.
    const vc = b.vaultCharge;
    if (vc > 0) this.planCharged = true;
    const vyNow = b.velocity.y < 0 ? 0.2 * b.velocity.y : b.velocity.y; // the launch damps a falling hull
    const vyPred = vyNow + Math.sqrt(2 * GRAVITY * vaultApexFor(Math.min(vc + 2 / 120, VAULT_FULL_HOLD)) * this.hull.loft);
    input.jump = !(vc >= VAULT_ANTICIPATION + 0.012 && vyPred >= this.planVyT) && this.planTimer < VAULT_FULL_HOLD + 0.03;
    if (airborne && this.planTimer > VAULT_ANTICIPATION * 0.5) {
      this.planState = P_AIR;
      this.planFlightStart = time;
      ctx.stats.vaultsStarted++;
      return;
    }
    // The physics only accepts the press while the hull is planted: if the charge never started, try again.
    if (this.planTimer > 0.03 && !this.planCharged && !b.airborne && this.planTimer < VAULT_FULL_HOLD) {
      this.planState = P_APPROACH;
      input.jump = false;
      return;
    }
    if (this.planTimer > VAULT_FULL_HOLD + 0.7) {
      // The vault never launched (cooldown or no fuel).
      this.planState = P_NONE;
      this.planMouth = null;
      ctx.stats.vaultMissed++;
    }
  }

  private planAir(ctx: DriverCtx, input: BoatInput, time: number, q: TrackSample, airborne: boolean): void {
    void input;
    const b = this.boat;
    if (!airborne && time - this.planFlightStart > 0.3) {
      // Landed.
      const m = this.planMouth;
      if (m && q.branch === m.branch) {
        ctx.stats.vaultLandedOnBranch++;
        ctx.stats.shortcutsTaken++;
      } else if (m) ctx.stats.vaultMissed++;
      this.planState = P_NONE;
      this.planMouth = null;
      return;
    }
    if (time - this.planFlightStart > 6 && !airborne) this.abortPlan(ctx);
    void b;
  }

  // ───────────────────────────── flight control ─────────────────────────────

  private predictLanding(
    ctx: DriverCtx, q: TrackSample, s: number, geo: import('./PathModel').BranchGeometry, b: BoatState,
  ): void {
    const tmp = ctx.tmp2;
    const vx = b.velocity.x;
    const vz = b.velocity.z;
    const vy = b.velocity.y;
    const m = this.planState === P_AIR ? this.planMouth : null;
    const py = b.position.y;
    let slope = 0;
    this.landShort = false;
    this.landErr = 0;
    if (m) {
      // Heading for a branch: find where the ballistic arc comes down relative to the branch centre-line.
      const bg = ctx.paths.geo(m.branch);
      const mainY = m.ey - m.rise;
      {
        // Where will the flight line cross the mouth? (+ = to the right of the mouth centre)
        const vh0 = Math.hypot(vx, vz) || 1;
        const ex = m.ex - b.position.x;
        const ez = m.ez - b.position.z;
        this.mouthAhead = (ex * vx + ez * vz) / vh0;
        this.mouthErr = (ex * vz - ez * vx) / vh0;
      }
      let near = -1;
      let inside = false;
      for (let k = 1; k <= 40; k++) {
        const t = k * 0.1;
        const x = b.position.x + vx * t;
        const z = b.position.z + vz * t;
        const y = py + vy * t - 0.5 * GRAVITY * t * t;
        let best = Infinity;
        let bj = 0;
        const lo = near < 0 ? 0 : Math.max(0, near - 8);
        const hi = near < 0 ? bg.n - 1 : Math.min(bg.n - 1, near + 8);
        for (let j = lo; j <= hi; j++) {
          const dx = x - bg.cx[j]!;
          const dz = z - bg.cz[j]!;
          const dd = dx * dx + dz * dz;
          if (dd < best) {
            best = dd;
            bj = j;
          }
        }
        near = bj;
        const e = (x - bg.cx[bj]!) * bg.rx[bj]! + (z - bg.cz[bj]!) * bg.rz[bj]!;
        inside = Math.abs(e) < bg.hw[bj]! + 1 && Math.sqrt(best) < bg.hw[bj]! + 12;
        const surface = inside ? bg.cy[bj]! : mainY;
        if (y - 0.3 <= surface) {
          slope = inside ? bg.grade[bj]! : 0;
          this.landErr = e;
          // Short of the strip (still before its start) when it comes down outside it ahead of the mouth.
          this.landShort = !inside && bj <= 2;
          break;
        }
      }
      this.landSlope = slope;
      return;
    }
    const vh = Math.max(Math.hypot(vx, vz), 5);
    const info = ctx.spline.branchInfo(q.branch);
    for (let k = 1; k <= 40; k++) {
      const t = k * 0.1;
      const y = py + vy * t - 0.5 * GRAVITY * t * t;
      const sT = s + vh * t;
      const sc = geo.closed ? sT : clamp(sT, 0, info.length);
      ctx.spline.sampleAt(q.branch, sc, clamp(q.u, -3, 3), tmp);
      const h = Math.hypot(tmp.tx, tmp.tz) || 1;
      slope = tmp.ty / h;
      if (y - 0.3 <= tmp.y) break;
    }
    this.landSlope = slope;
  }

  private airPitch(
    ctx: DriverCtx, q: TrackSample, s: number, geo: import('./PathModel').BranchGeometry, b: BoatState,
  ): number {
    if (this.tick - this.landTick >= 6 || this.landTick === 0) {
      this.landTick = this.tick;
      this.predictLanding(ctx, q, s, geo, b);
    }
    const vh = Math.max(Math.hypot(b.velocity.x, b.velocity.z), 5);
    const path = Math.atan2(b.velocity.y, vh);
    const want = clamp(Math.atan(this.landSlope), AIR_PITCH_MIN * 0.85, AIR_PITCH_MAX * 0.85);
    const delta = want - airFollowPitch(path, ctx.layout.rampLaunch === 'planar');
    const pin = delta >= 0 ? delta / AIR_PITCH_MAX : delta / -AIR_PITCH_MIN;
    return clamp(pin, -1, 1);
  }

  private airSteer(
    ctx: DriverCtx, q: TrackSample, s: number, geo: import('./PathModel').BranchGeometry, line: LineData, v: number,
  ): number {
    void ctx;
    void q;
    void s;
    void geo;
    void line;
    void v;
    // Hull along the velocity: lands without slip. In a vault flight the hull is yawed a little off the velocity to
    // bend the path with the afterburner (the thrust follows the hull) so as to cancel the predicted touch-down error.
    const b = this.boat;
    const vx = b.velocity.x;
    const vz = b.velocity.z;
    const vf = vx * this.hfx + vz * this.hfz;
    const vr = vx * this.hrx + vz * this.hrz;
    const slip = Math.atan2(vr, Math.max(vf, 1));
    const ctrl = this.mouthAhead > 8 ? this.mouthErr : this.landErr;
    const target = this.planState === P_AIR && this.planMouth ? clamp(AIR_BEND * ctrl, -AIR_BEND_MAX, AIR_BEND_MAX) : 0;
    return clamp((slip - target) * 2.2, -0.4, 0.4);
  }

  // ───────────────────────────── boost ─────────────────────────────

  private boostLogic(
    ctx: DriverCtx, input: BoatInput, info: AIRaceInfo, time: number, q: TrackSample, s: number,
    geo: import('./PathModel').BranchGeometry, prof: Float32Array, v: number, finalLap: boolean,
    finalSector: boolean, remaining: number, airborne: boolean,
  ): void {
    const b = this.boat;
    const fuel = b.fuel + (b.hyperSurge > 0 ? 3 : 0);
    const od = b.overdrive;
    const base = this.hull.baseSpeed;
    let want = false;

    // Plan-driven boost: requiresBoost shortcuts need Overdrive from the run-up through the flight.
    const m = this.planMouth;
    if (m && this.planState !== P_NONE && m.requiresBoost && fuel > 0.45) {
      // The vault flight is ballistic: afterburner thrust follows the hull and would bend the path. Use it only to
      // bridge a gap, i.e. when the touch-down is predicted short of the branch (and for the Dive-Vault's press).
      if (this.planState === P_DIVE) want = true;
      else if (this.planState === P_AIR && (this.landShort || Math.abs(this.mouthAhead > 8 ? this.mouthErr : this.landErr) > AIR_FIX_ERR)) want = true;
      if (want) {
        input.boost = true;
        return;
      }
    }
    this.noteRamps(ctx, q.branch, time);
    // A vault run-up is driven at a set speed (see drive()); lighting up there only carries the boat past its launch.
    if ((this.planState === P_APPROACH || this.planState === P_JUMP) && m && this.planRamp < 0 && this.isRaised(m)) {
      input.boost = false;
      return;
    }
    if (airborne) {
      // Hold a burst through a hop off the chop, never ignite one. A longer flight, and any flight off a ramp, drops
      // it: the afterburner lengthens flights, and ramps are judged on unboosted arcs.
      input.boost = od && this.odOn && fuel > 0.3 && this.planState === P_NONE && b.airTime < OD_HOP
        && time - this.onRampAt > OD_RAMP_MEMORY;
      return;
    }

    const vNow = geo.at(prof, s);
    // Ignition wants room to use it: speed in hand now, and no braking due within the commitment.
    let headroom = vNow > Math.max(v + 1.5, base * 1.06);
    for (let k = 1; k <= 4 && headroom; k++) headroom = geo.at(prof, s + v * OD_LOOKAHEAD * k * 0.25) > v + 1;
    let reserve: number;
    switch (this.archetype) {
      case 'shortcutHunter': reserve = 4.5; break;
      case 'draftTactician': reserve = 3.2; break;
      case 'bruiser': reserve = 2.0; break;
      default: reserve = 1.3; break;
    }
    reserve -= (this.boostGreed - 0.5) * 1.6;
    // Burn the tank near the end.
    if (finalLap && remaining < 0.55 * ctx.spline.mainLength + (this.archetype === 'shortcutHunter' ? 0 : 200)) reserve = 0;
    if (finalSector) reserve = 0;
    if (fuel > 10) reserve = Math.min(reserve, 6);
    // Overtake / ram support.
    let overtake = false;
    if (this.thrKind === Thr.Rival && this.thrIdx >= 0 && this.thrScore < 45 && this.thrScore > 4) overtake = true;
    if (this.ramId >= 0 && fuel > 1.6) {
      want = true;
    }
    if (this.archetype === 'bruiser' && this.thrIdx >= 0 && this.thrKind === Thr.Rival && fuel > 2.4 && this.thrScore < 36) {
      overtake = true;
    }
    if (!want) {
      if (od) {
        // Keep burning until a real corner (or something in the way) needs the speed gone. Past the committed second
        // the archetype's reserve is respected again, so there is still fuel for the shortcuts that need it.
        const excess = v - Math.min(vNow, this.vCap);
        const committed = time - this.odLitAt < OD_COMMIT;
        want = fuel > 0.12 && excess < (committed ? OD_CUT_COMMITTED : OD_CUT) && (committed || fuel > reserve - 0.5);
      } else if (time - this.odEndAt >= OD_RELIGHT_GAP && this.vCap > v + 1) {
        const free = fuel > Math.max(reserve, OVERDRIVE_MIN_FUEL + 0.5);
        want = headroom && (free || (overtake && fuel > reserve * 0.5 + 0.6));
        if (this.archetype === 'draftTactician' && !finalSector && !(finalLap && fuel > 6)) {
          want = headroom && fuel > reserve + 2.5 && this.draftId < 0;
        }
        // Never light up right beside a person: the armour would arrive with no room to keep clear.
        if (want && this.humanBeside(ctx, info)) want = false;
      }
    }
    input.boost = want;
    void q;
  }
}
