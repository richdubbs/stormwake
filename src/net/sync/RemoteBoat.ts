/**
 * The proxy of a boat another machine owns: an ExternalDriver that predicts it to this machine's present tick from the
 * owner's latest STATE record. Horizontal motion holds the turn rate, flight is ballistic, and on the water the boat
 * keeps its height over the surface while the surface moves under it. Corrections fade in as a visual offset. Past
 * 0.3 s without news it slides on along the course. Contacts felt here are held as a short "reaction" until the owner's
 * own report of them arrives.
 *
 * No allocation per tick: hot numbers live in typed arrays.
 */
import * as THREE from 'three/webgpu';
import { clamp, wrapDelta } from '../../core/math';
import { createTrackSample, type TrackSample } from '../../core/types';
import type { TrackProjector } from '../../physics/TrackProjector';
import type { TrackSpline } from '../../tracks/TrackSpline';
import { swellScale, type WaterField } from '../../water/AnalyticalWaves';
import type { ExternalBody, ExternalDriver } from '../contracts';
import { GO_TICK } from '../protocol/constants';
import { FLAG, REC } from '../protocol/wire';

/** s: the furthest the last report is carried with its own turn rate and speed. */
export const PREDICT_MAX_S = 0.3;
const PREDICT_MIN_S = -0.05;
const ORIENT_MAX_S = 0.15;
/**
 * How much of the surface's own motion a hull follows is 1 - WATER_FOLLOW_K * waveDamping (the heavier the damping,
 * the steadier it rides). Calibrated by tests/net.predict.test.ts on recorded races, where it matters little.
 */
export const WATER_FOLLOW_K = 1;
/**
 * A bouncing hull keeps this share of its climb relative to the surface, for at most CARRY_MAX_S. On the recorded
 * races it cut the 95th percentile of the vertical error by about a quarter.
 */
const CLIMB_CARRY = 0.75;
const CARRY_MAX_S = 0.15;
const RATE_STEP_S = 0.03;
const HEIGHT_MIN = -0.6;
const HEIGHT_MAX = 1.2;
/** m over the water: a hull higher than this is on a deck or leaving the water, and follows its own climb. */
const DECK_HEIGHT = 1.2;
const SMOOTH_TAU = 0.1;
export const SNAP_ERROR_M = 12;
const COAST_TAU = 2; // s: speed decay while coasting without news
const TURN_ONTO_COURSE_S = 0.3;
const BLEND_TAU = 0.3;
const BLEND_RANGE = 80;
/** s without news before a proxy stops touching anything. */
export const GHOST_AGE_S = 0.5;
const GHOST_AFTER_TICKS = 120; // after a reset or a gap
const REACTION_TAU = 0.1;
const REACTION_MAX_M = 6;
const REACTION_MAX_SPEED = 30;
const AEGIS_JOIN_TICKS = 12;
const HZ = 120;
const GRAVITY = 9.81;
const LAUNCH_MAX_S = 0.6;

// Indices of a predicted pose.
const PX = 0, PY = 1, PZ = 2, QX = 3, QY = 4, QZ = 5, QW = 6, VX = 7, VY = 8, VZ = 9, WX = 10, WY = 11, WZ = 12;
const BRANCH = 13, S = 14, POSE = 15;

// Indices of the hot per-proxy scalars.
const RPX = 0, RPY = 1, RPZ = 2, RVX = 3, RVY = 4, RVZ = 5, RYAW = 6, RYAWRATE = 7; // the contact reaction
const OX = 8, OY = 9, OZ = 10; // the visual offset
const BDS = 11, BDU = 12, BDH = 13; // the recovery blend, in track coordinates
const BASE0 = 14, DYN0 = 15, H0 = 16; // water terms at the snapshot
const WROTE = 17; // 9 numbers: what drive() wrote (position, velocity, angular velocity)
const DVX = 26, DVZ = 27, DYAW = 28; // the last contact's change
const MAINS = 29; // main-line distance of the report
const CLIMB = 30; // m/s: the hull's climb at the report, relative to the surface it rides
const SCALARS = 31;

/** What the proxy needs to know about this race. */
export interface ProxyHost {
  readonly spline: TrackSpline;
  readonly water: WaterField;
  readonly projector: TrackProjector;
  /** Round-trip time to the host, ms (0 on the host's authority). */
  rttMs(): number;
  /** True when no owned hull overlaps this one, so it may touch things again. */
  clearOfOwned(b: ExternalBody): boolean;
  ghost(id: number, on: boolean): void;
  isGhost(id: number): boolean;
}

export class RemoteBoat implements ExternalDriver {
  readonly snap = new Float64Array(REC.LEN);
  hasSnap = false;
  /** Counts snaps (teleports and errors too large to blend), for tests and telemetry. */
  snaps = 0;
  retired = false;
  /** Set by the owner's report of this boat's finish: it stays finished whatever a late record says. */
  finished = false;
  /** Tick of this machine's last drive(). */
  tick = 0;
  /** Tick of the last contact this machine felt on the proxy, and what it did to it. */
  contactTick = -1000;

  private readonly f = new Float64Array(SCALARS);
  private readonly pred = new Float64Array(POSE);
  private readonly far = new Float64Array(POSE);
  private snapTick = -1;
  private fresh = false;
  private teleported = false;
  private coasting = false;
  private blending = false;
  private ghostUntil = 0;
  private stale = false;
  private aegisFrom = -1e9;
  private aegisTo = -1e9;
  private priorAegisFrom = -1e9;
  private priorAegisTo = -1e9;
  private cachedTick = -1;
  private justBlended = false;
  private blendX = 0;
  private blendY = 0;
  private blendZ = 0;

  private readonly sample: TrackSample = createTrackSample();
  private readonly other: TrackSample = createTrackSample();
  private readonly cursor = { branch: 0, s: 0, mainS: 0 };
  private readonly qPred = new THREE.Quaternion();
  private readonly qOff = new THREE.Quaternion();
  private readonly qTmp = new THREE.Quaternion();
  private readonly conj = new THREE.Quaternion();
  private readonly identity = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    private readonly host: ProxyHost,
    /** 0..1, the craft's share of chop it does not feel. */
    private readonly waveDamping: number,
    /** Calibration only (tests). */
    private readonly follow: number = WATER_FOLLOW_K,
  ) {}

  /** Seconds since the tick the newest report describes. */
  get age(): number {
    return this.hasSnap ? (this.tick - this.snapTick) / HZ : this.tick > GO_TICK ? (this.tick - GO_TICK) / HZ : 0;
  }
  get away(): boolean {
    return this.hasSnap && (this.snap[REC.FLAGS]! & FLAG.AWAY) !== 0;
  }
  get lap(): number {
    return this.hasSnap ? this.snap[REC.LAP]! : 1;
  }

  /** A decoded STATE record of this boat. Records no newer than the last are dropped. */
  push(record: Float64Array): void {
    const tick = record[REC.TICK]!;
    if (tick <= this.snapTick) return;
    if (this.hasSnap && record[REC.TELEPORT] !== this.snap[REC.TELEPORT]) this.teleported = true;
    this.snap.set(record);
    this.snapTick = tick;
    this.hasSnap = true;
    this.fresh = true;
    const spline = this.host.spline;
    const branch = record[REC.BRANCH]!;
    const s = clamp(record[REC.S]!, 0, spline.length(branch));
    this.snap[REC.S] = s;
    this.f[MAINS] = spline.mainSAt(branch, s);
    if ((record[REC.FLAGS]! & FLAG.AEGIS) !== 0) {
      if (tick - this.aegisTo > AEGIS_JOIN_TICKS) {
        this.priorAegisFrom = this.aegisFrom;
        this.priorAegisTo = this.aegisTo;
        this.aegisFrom = tick;
      }
      this.aegisTo = tick;
    }
  }

  /** Whether the owner reported its armour up within `window` ticks of `tick`. */
  aegisNear(tick: number, window: number): boolean {
    return (tick >= this.aegisFrom - window && tick <= this.aegisTo + window)
      || (tick >= this.priorAegisFrom - window && tick <= this.priorAegisTo + window);
  }

  /** Race distance: the owner's figure carried to where the proxy is shown. Never latched. */
  raceDistance(proxyMainS: number): number {
    return this.snap[REC.DIST]! + wrapDelta(proxyMainS, this.f[MAINS]!, this.host.spline.mainLength);
  }

  /** The speed change and yaw-rate change the last contact gave the proxy, if it was at `tick`. */
  contactChange(tick: number, out: { dvx: number; dvz: number; dyaw: number }): boolean {
    if (this.contactTick !== tick) return false;
    out.dvx = this.f[DVX]!;
    out.dvz = this.f[DVZ]!;
    out.dyaw = this.f[DYAW]!;
    return true;
  }

  // ───────────────────────── ExternalDriver ─────────────────────────

  drive(b: ExternalBody, time: number, dt: number): void {
    const s = b.state;
    const f = this.f;
    const tick = Math.round(time * HZ);
    this.tick = tick;
    s.prevPosition.copy(s.position);
    s.prevQuaternion.copy(s.quaternion);

    if (!this.hasSnap) {
      // Nothing heard yet: hold the grid pose, but keep the sample and water height live.
      s.velocity.set(0, 0, 0);
      s.angularVelocity.set(0, 0, 0);
      s.frozen = tick <= GO_TICK;
      this.settle(b, time, s.cursor.branch < 0 ? 0 : s.cursor.branch, s.cursor.s);
      this.updateGhost(b, tick);
      return;
    }

    const fresh = this.fresh;
    const teleported = this.teleported;
    this.fresh = false;
    this.teleported = false;
    const rtt = this.host.rttMs();
    this.advanceReaction(tick, dt, rtt);
    if (fresh && this.contactTick > 0 && this.snapTick >= this.contactTick + Math.ceil((rtt / 2000 + 0.1) * HZ)) {
      // The owner has reported the contact: its own account takes over, and the difference fades as an offset.
      this.clearReaction();
    }

    const age = (tick - this.snapTick) / HZ;
    const wasCoasting = this.coasting;
    const pred = this.pred;
    this.coasting = false;
    if (tick <= GO_TICK) {
      this.predict(clamp(age, PREDICT_MIN_S, PREDICT_MAX_S), time, pred);
    } else if (this.snapTick <= GO_TICK) {
      this.launch(tick, time, pred);
    } else if (age > PREDICT_MAX_S) {
      this.coasting = true;
      this.coast(age - PREDICT_MAX_S, time, pred);
    } else {
      this.predict(Math.max(age, PREDICT_MIN_S), time, pred);
    }

    // The target: the prediction plus what contacts here have done to it.
    let x = pred[PX]! + f[RPX]!;
    let y = pred[PY]! + f[RPY]!;
    let z = pred[PZ]! + f[RPZ]!;
    this.qPred.set(pred[QX]!, pred[QY]!, pred[QZ]!, pred[QW]!);
    if (f[RYAW] !== 0) this.qPred.premultiply(this.qTmp.setFromAxisAngle(this.up, f[RYAW]!));

    const decay = Math.exp(-dt / SMOOTH_TAU);
    if (fresh) {
      // Where the proxy would have been without this news: the difference becomes the offset that fades away.
      const ex = s.position.x + s.velocity.x * dt;
      const ey = s.position.y + s.velocity.y * dt;
      const ez = s.position.z + s.velocity.z * dt;
      this.qTmp.copy(s.quaternion);
      const error = Math.hypot(ex - x, ey - y, ez - z);
      if ((wasCoasting || this.blending) && !teleported && error <= BLEND_RANGE && this.startBlend(ex, ey, ez, pred)) {
        f[OX] = 0;
        f[OY] = 0;
        f[OZ] = 0;
        this.qOff.copy(this.qTmp).multiply(this.inverseOf(this.qPred));
      } else if (teleported || error > SNAP_ERROR_M) {
        this.snaps++;
        this.ghostUntil = tick + GHOST_AFTER_TICKS;
        this.host.water.clearWake(b.id);
        this.snapTo(b, x, y, z);
      } else {
        this.blending = false;
        f[OX] = ex - x;
        f[OY] = ey - y;
        f[OZ] = ez - z;
        this.qOff.copy(this.qTmp).multiply(this.inverseOf(this.qPred));
      }
    } else {
      f[OX] = f[OX]! * decay;
      f[OY] = f[OY]! * decay;
      f[OZ] = f[OZ]! * decay;
      this.qOff.slerp(this.identity, 1 - decay);
    }
    if (this.blending) {
      this.applyBlend(dt, pred);
      x += this.blendX;
      y += this.blendY;
      z += this.blendZ;
    }

    s.position.set(x + f[OX]!, y + f[OY]!, z + f[OZ]!);
    s.quaternion.copy(this.qOff).multiply(this.qPred).normalize();
    s.velocity.set(pred[VX]! + f[RVX]!, pred[VY]! + f[RVY]!, pred[VZ]! + f[RVZ]!);
    s.angularVelocity.set(pred[WX]!, pred[WY]! + f[RYAWRATE]!, pred[WZ]!);
    this.writeReplicated(b, tick, dt);
    this.settle(b, time, pred[BRANCH]!, pred[S]!);
    this.updateGhost(b, tick);
  }

  afterPairs(b: ExternalBody): void {
    const s = b.state;
    const f = this.f;
    const dx = s.position.x - f[WROTE]!;
    const dy = s.position.y - f[WROTE + 1]!;
    const dz = s.position.z - f[WROTE + 2]!;
    const dvx = s.velocity.x - f[WROTE + 3]!;
    const dvy = s.velocity.y - f[WROTE + 4]!;
    const dvz = s.velocity.z - f[WROTE + 5]!;
    const dwx = s.angularVelocity.x - f[WROTE + 6]!;
    const dwy = s.angularVelocity.y - f[WROTE + 7]!;
    const dwz = s.angularVelocity.z - f[WROTE + 8]!;
    if (dx * dx + dy * dy + dz * dz < 1e-12 && dvx * dvx + dvy * dvy + dvz * dvz < 1e-12
      && dwx * dwx + dwy * dwy + dwz * dwz < 1e-12) return;
    // Yaw about the hull's own up axis, which is how contacts spin a hull.
    b.refreshBasis();
    this.axis.set(0, 1, 0).applyQuaternion(s.quaternion);
    const dyaw = dwx * this.axis.x + dwy * this.axis.y + dwz * this.axis.z;
    f[RPX] = f[RPX]! + dx;
    f[RPY] = f[RPY]! + dy;
    f[RPZ] = f[RPZ]! + dz;
    f[RVX] = f[RVX]! + dvx;
    f[RVY] = f[RVY]! + dvy;
    f[RVZ] = f[RVZ]! + dvz;
    f[RYAWRATE] = clamp(f[RYAWRATE]! + dyaw, -6, 6);
    this.limitReaction();
    this.contactTick = this.tick;
    f[DVX] = dvx;
    f[DVZ] = dvz;
    f[DYAW] = dyaw;
  }

  // ───────────────────────── reaction ─────────────────────────

  private advanceReaction(tick: number, dt: number, rtt: number): void {
    const f = this.f;
    const holdTicks = Math.ceil(clamp(rtt / 1000 + 0.15, 0.15, 0.35) * HZ);
    if (tick - this.contactTick <= holdTicks) {
      f[RPX] = f[RPX]! + f[RVX]! * dt;
      f[RPY] = f[RPY]! + f[RVY]! * dt;
      f[RPZ] = f[RPZ]! + f[RVZ]! * dt;
      f[RYAW] = f[RYAW]! + f[RYAWRATE]! * dt;
    } else {
      const k = Math.exp(-dt / REACTION_TAU);
      for (let i = RPX; i <= RYAWRATE; i++) f[i] = Math.abs(f[i]!) < 1e-6 ? 0 : f[i]! * k;
    }
    this.limitReaction();
  }

  /** Sustained pushing must not run away with a proxy. */
  private limitReaction(): void {
    const f = this.f;
    const p = Math.hypot(f[RPX]!, f[RPY]!, f[RPZ]!);
    if (p > REACTION_MAX_M) {
      const k = REACTION_MAX_M / p;
      f[RPX] = f[RPX]! * k;
      f[RPY] = f[RPY]! * k;
      f[RPZ] = f[RPZ]! * k;
    }
    const v = Math.hypot(f[RVX]!, f[RVY]!, f[RVZ]!);
    if (v > REACTION_MAX_SPEED) {
      const k = REACTION_MAX_SPEED / v;
      f[RVX] = f[RVX]! * k;
      f[RVY] = f[RVY]! * k;
      f[RVZ] = f[RVZ]! * k;
    }
  }

  private clearReaction(): void {
    for (let i = RPX; i <= RYAWRATE; i++) this.f[i] = 0;
    this.contactTick = -1000;
  }

  // ───────────────────────── prediction ─────────────────────────

  /** The course under (x, y, z), found from a report's branch and distance. */
  private surface(x: number, y: number, z: number, branch: number, s: number, out: TrackSample): void {
    const spline = this.host.spline;
    const c = this.cursor;
    c.branch = branch;
    c.s = s;
    c.mainS = spline.mainSAt(branch, s);
    this.host.projector.project(x, y, z, c, out, false, this.reportedFlight());
  }

  private readonly flightVel = { x: 0, y: 0, z: 0 };

  /**
   * The reported velocity of a boat that says it is airborne, else null. A jump mouth takes it from above only, as it
   * takes the owner's own hull (SecretDef.catchFromAbove).
   */
  private reportedFlight(): { x: number; y: number; z: number } | null {
    if ((this.snap[REC.FLAGS]! & FLAG.AIRBORNE) === 0) return null;
    const v = this.flightVel;
    v.x = this.snap[REC.VX]!;
    v.y = this.snap[REC.VY]!;
    v.z = this.snap[REC.VZ]!;
    return v;
  }

  private baseOf(q: TrackSample, t: number): number {
    const water = this.host.water;
    return q.y + (water.beatSwellField && q.branch === 0 ? water.beatSwellAt(q.mainS, t).h : 0);
  }

  private dynOf(x: number, base: number, z: number, t: number, q: TrackSample): number {
    return this.host.water.floatOffset(x, base, z, t, swellScale(q.waves, q.slope), -1);
  }

  /** The water terms at the report itself, found once per report. */
  private cacheSnapshotWater(): void {
    const rec = this.snap;
    const t0 = this.snapTick / HZ;
    const q = this.other;
    this.surface(rec[REC.X]!, rec[REC.Y]!, rec[REC.Z]!, rec[REC.BRANCH]!, rec[REC.S]!, q);
    const base = this.baseOf(q, t0);
    const dyn = this.dynOf(rec[REC.X]!, base, rec[REC.Z]!, t0, q);
    this.f[BASE0] = base;
    this.f[DYN0] = dyn;
    this.f[H0] = rec[REC.Y]! - (base + dyn);
    // How fast the surface under the moving hull rises, a moment ahead.
    const x1 = rec[REC.X]! + rec[REC.VX]! * RATE_STEP_S;
    const z1 = rec[REC.Z]! + rec[REC.VZ]! * RATE_STEP_S;
    const t1 = t0 + RATE_STEP_S;
    this.surface(x1, rec[REC.Y]!, z1, rec[REC.BRANCH]!, rec[REC.S]!, q);
    const base1 = this.baseOf(q, t1);
    const rise = base1 - base + (1 - this.follow * this.waveDamping) * (this.dynOf(x1, base1, z1, t1, q) - dyn);
    this.f[CLIMB] = rec[REC.VY]! - rise / RATE_STEP_S;
    this.cachedTick = this.snapTick;
  }

  /** The report carried `a` seconds forward, onto the water as it is at time t. Leaves its sample in this.sample. */
  private predict(a: number, t: number, out: Float64Array): void {
    if (this.cachedTick !== this.snapTick) this.cacheSnapshotWater();
    const rec = this.snap;
    const f = this.f;
    const vx = rec[REC.VX]!;
    const vy = rec[REC.VY]!;
    const vz = rec[REC.VZ]!;
    // Horizontal: a constant turn rate, integrated at its mid heading.
    const turn = rec[REC.WY]! * a;
    const hc = Math.cos(turn * 0.5);
    const hs = Math.sin(turn * 0.5);
    const x = rec[REC.X]! + (vx * hc + vz * hs) * a;
    const z = rec[REC.Z]! + (-vx * hs + vz * hc) * a;
    const c = Math.cos(turn);
    const sn = Math.sin(turn);

    this.qPred.set(rec[REC.QX]!, rec[REC.QY]!, rec[REC.QZ]!, rec[REC.QW]!);
    const wx = rec[REC.WX]!;
    const wy = rec[REC.WY]!;
    const wz = rec[REC.WZ]!;
    const spin = Math.sqrt(wx * wx + wy * wy + wz * wz);
    const angle = spin * clamp(a, PREDICT_MIN_S, ORIENT_MAX_S);
    if (Math.abs(angle) > 1e-6) {
      this.axis.set(wx / spin, wy / spin, wz / spin);
      this.qPred.premultiply(this.qTmp.setFromAxisAngle(this.axis, angle));
    }

    const airborne = (rec[REC.FLAGS]! & FLAG.AIRBORNE) !== 0;
    const onDeck = !airborne && f[H0]! > DECK_HEIGHT;
    let y = rec[REC.Y]!;
    let vyOut = vy;
    if (airborne) {
      y += vy * a - 0.5 * GRAVITY * a * a;
      vyOut = vy - GRAVITY * a;
    } else if (onDeck) {
      y += vy * Math.min(a, ORIENT_MAX_S);
    }
    this.surface(x, y, z, rec[REC.BRANCH]!, rec[REC.S]!, this.sample);
    const base = this.baseOf(this.sample, t);
    const dyn = this.dynOf(x, base, z, t, this.sample);
    const surf = base + dyn;
    if (airborne) {
      if (y < surf - 0.3) {
        y = surf - 0.3;
        if (vyOut < 0) vyOut = 0;
      }
    } else if (!onDeck) {
      y += (base - f[BASE0]!) + (1 - this.follow * this.waveDamping) * (dyn - f[DYN0]!)
        + CLIMB_CARRY * f[CLIMB]! * clamp(a, 0, CARRY_MAX_S);
      y = surf + clamp(y - surf, Math.min(HEIGHT_MIN, f[H0]!), Math.max(HEIGHT_MAX, f[H0]!));
    }

    out[PX] = x;
    out[PY] = y;
    out[PZ] = z;
    out[QX] = this.qPred.x;
    out[QY] = this.qPred.y;
    out[QZ] = this.qPred.z;
    out[QW] = this.qPred.w;
    out[VX] = vx * c + vz * sn;
    out[VY] = vyOut;
    out[VZ] = -vx * sn + vz * c;
    out[WX] = wx;
    out[WY] = wy;
    out[WZ] = wz;
    out[BRANCH] = this.sample.branch;
    out[S] = this.sample.s;
  }

  /** Past the prediction limit: slide on along the course from the last predicted point, slowing down. */
  private coast(excess: number, t: number, out: Float64Array): void {
    const far = this.far;
    this.predict(PREDICT_MAX_S, t, far);
    const spline = this.host.spline;
    const q = this.sample; // the sample of `far`
    const h = Math.sqrt(q.tx * q.tx + q.tz * q.tz) || 1;
    const along = (far[VX]! * q.tx + far[VZ]! * q.tz) / h;
    const u = (far[PX]! - q.cx) * q.rx + (far[PZ]! - q.cz) * q.rz;
    const height = far[PY]! - (this.baseOf(q, t) + this.dynOf(far[PX]!, this.baseOf(q, t), far[PZ]!, t, q));
    let branch = q.branch;
    let s = q.s + along * COAST_TAU * (1 - Math.exp(-excess / COAST_TAU));
    const info = spline.branchInfo(branch);
    if (!info.closed && (s > info.length || s < 0)) {
      s = spline.mainSAt(branch, s < 0 ? 0 : info.length) + (s < 0 ? s : s - info.length);
      branch = 0;
    }
    s = spline.wrapS(branch, s);
    const to = spline.sampleAt(branch, s, u, this.other);
    const x = to.cx + to.rx * u;
    const z = to.cz + to.rz * u;
    const base = this.baseOf(to, t);
    const y = base + this.dynOf(x, base, z, t, to) + clamp(height, HEIGHT_MIN, HEIGHT_MAX);
    const th = Math.sqrt(to.tx * to.tx + to.tz * to.tz) || 1;
    const speed = along * Math.exp(-excess / COAST_TAU);

    // Ease the heading onto the course.
    this.qPred.set(far[QX]!, far[QY]!, far[QZ]!, far[QW]!);
    this.axis.set(0, 0, -1).applyQuaternion(this.qPred);
    const yaw = Math.atan2(-this.axis.x, -this.axis.z);
    const goal = Math.atan2(-to.tx, -to.tz);
    const delta = wrapDelta(goal, yaw, Math.PI * 2) * Math.min(1, excess / TURN_ONTO_COURSE_S);
    this.qPred.premultiply(this.qTmp.setFromAxisAngle(this.up, delta));

    out[PX] = x;
    out[PY] = y;
    out[PZ] = z;
    out[QX] = this.qPred.x;
    out[QY] = this.qPred.y;
    out[QZ] = this.qPred.z;
    out[QW] = this.qPred.w;
    out[VX] = (to.tx / th) * speed;
    out[VY] = 0;
    out[VZ] = (to.tz / th) * speed;
    out[WX] = 0;
    out[WY] = 0;
    out[WZ] = 0;
    out[BRANCH] = branch;
    out[S] = s;
  }

  /** After GO with only pre-GO reports: a nominal launch from the grid pose. */
  private launch(tick: number, t: number, out: Float64Array): void {
    if (this.cachedTick !== this.snapTick) this.cacheSnapshotWater();
    const rec = this.snap;
    const T = clamp((tick - GO_TICK) / HZ, 0, LAUNCH_MAX_S);
    this.qPred.set(rec[REC.QX]!, rec[REC.QY]!, rec[REC.QZ]!, rec[REC.QW]!);
    this.axis.set(0, 0, -1).applyQuaternion(this.qPred);
    const h = Math.hypot(this.axis.x, this.axis.z) || 1;
    const fx = this.axis.x / h;
    const fz = this.axis.z / h;
    const d = 5 * T + 5 * T * T;
    const v = 5 + 10 * T;
    const x = rec[REC.X]! + fx * d;
    const z = rec[REC.Z]! + fz * d;
    this.surface(x, rec[REC.Y]!, z, rec[REC.BRANCH]!, rec[REC.S]!, this.sample);
    const base = this.baseOf(this.sample, t);
    const dyn = this.dynOf(x, base, z, t, this.sample);
    const y = rec[REC.Y]! + (base - this.f[BASE0]!)
      + (1 - this.follow * this.waveDamping) * (dyn - this.f[DYN0]!);
    out[PX] = x;
    out[PY] = y;
    out[PZ] = z;
    out[QX] = this.qPred.x;
    out[QY] = this.qPred.y;
    out[QZ] = this.qPred.z;
    out[QW] = this.qPred.w;
    out[VX] = fx * v;
    out[VY] = 0;
    out[VZ] = fz * v;
    out[WX] = 0;
    out[WY] = 0;
    out[WZ] = 0;
    out[BRANCH] = this.sample.branch;
    out[S] = this.sample.s;
  }

  // ───────────────────────── corrections ─────────────────────────

  /** New reports after coasting, on the same stretch of course: close the gap along the track, not across it. */
  private startBlend(x: number, y: number, z: number, pred: Float64Array): boolean {
    const spline = this.host.spline;
    const branch = pred[BRANCH]!;
    const q = this.other;
    this.surface(x, y, z, branch, pred[S]!, q);
    if (q.branch !== branch) return false;
    const info = spline.branchInfo(branch);
    const ds = info.closed ? wrapDelta(q.s, pred[S]!, info.length) : q.s - pred[S]!;
    if (Math.abs(ds) > BLEND_RANGE) return false;
    const shownU = (x - q.cx) * q.rx + (z - q.cz) * q.rz;
    const shownH = y - q.y;
    const p = spline.sampleAt(branch, pred[S]!, 0, this.sample);
    const predU = (pred[PX]! - p.cx) * p.rx + (pred[PZ]! - p.cz) * p.rz;
    spline.sampleAt(branch, pred[S]!, predU, p);
    this.f[BDS] = ds;
    this.f[BDU] = shownU - predU;
    this.f[BDH] = shownH - (pred[PY]! - p.y);
    this.blending = true;
    this.justBlended = true;
    return true;
  }

  private applyBlend(dt: number, pred: Float64Array): void {
    const f = this.f;
    if (this.justBlended) {
      this.justBlended = false;
    } else {
      const k = Math.exp(-dt / BLEND_TAU);
      f[BDS] = f[BDS]! * k;
      f[BDU] = f[BDU]! * k;
      f[BDH] = f[BDH]! * k;
    }
    if (Math.abs(f[BDS]!) + Math.abs(f[BDU]!) + Math.abs(f[BDH]!) < 0.02) {
      this.blending = false;
      this.blendX = this.blendY = this.blendZ = 0;
      return;
    }
    const spline = this.host.spline;
    const branch = pred[BRANCH]!;
    const from = spline.sampleAt(branch, pred[S]!, 0, this.other);
    const u = (pred[PX]! - from.cx) * from.rx + (pred[PZ]! - from.cz) * from.rz;
    spline.sampleAt(branch, pred[S]!, u, from);
    const fromX = from.cx + from.rx * u;
    const fromY = from.y;
    const fromZ = from.cz + from.rz * u;
    const w = u + f[BDU]!;
    const to = spline.sampleAt(branch, spline.wrapS(branch, pred[S]! + f[BDS]!), w, this.other);
    this.blendX = to.cx + to.rx * w - fromX;
    this.blendY = to.y - fromY + f[BDH]!;
    this.blendZ = to.cz + to.rz * w - fromZ;
  }

  private inverseOf(q: THREE.Quaternion): THREE.Quaternion {
    return this.conj.copy(q).conjugate();
  }

  private snapTo(b: ExternalBody, x: number, y: number, z: number): void {
    this.f[OX] = 0;
    this.f[OY] = 0;
    this.f[OZ] = 0;
    this.qOff.identity();
    this.blending = false;
    this.clearReaction();
    // No interpolation across a jump.
    b.state.prevPosition.set(x, y, z);
    b.state.prevQuaternion.copy(this.qPred);
  }

  // ───────────────────────── writing the boat ─────────────────────────

  private writeReplicated(b: ExternalBody, tick: number, dt: number): void {
    const s = b.state;
    const r = this.snap;
    const flags = r[REC.FLAGS]!;
    s.frozen = tick <= GO_TICK || (this.snapTick > GO_TICK && (flags & FLAG.FROZEN) !== 0);
    s.airborne = (flags & FLAG.AIRBORNE) !== 0;
    s.airTime = s.airborne ? s.airTime + dt : 0;
    s.overdrive = (flags & FLAG.OVERDRIVE) !== 0;
    s.aegis = (flags & FLAG.AEGIS) !== 0;
    s.finished = this.finished || (flags & FLAG.FINISHED) !== 0;
    s.tumble = (flags & FLAG.TUMBLING) !== 0 ? 0.1 : 0;
    s.steer = r[REC.STEER]!;
    s.throttle = r[REC.THROTTLE]!;
    s.morph = r[REC.MORPH]!;
    s.morphVelocity = 0;
    s.rpm = r[REC.RPM]!;
    s.immersion = r[REC.IMMERSION]!;
    s.slamEnergy = r[REC.SLAM]!;
    s.wetness = r[REC.WETNESS]!;
    s.fuel = r[REC.FUEL]!;
    s.hyperSurge = r[REC.HYPER]!;
    s.slipstream = r[REC.SLIP]!;
    s.rubberBandKt = 0;
    s.stabilityAssist = 0;
    s.accelKick = 0;
    s.vaultCharge = 0;
    s.chainWindow = 0;
  }

  /** The sample, cursor, water height and basis at the final position; also notes what was written. */
  private settle(b: ExternalBody, time: number, branch: number, s: number): void {
    const st = b.state;
    const spline = this.host.spline;
    const c = st.cursor;
    c.branch = branch;
    c.s = s;
    c.mainS = spline.mainSAt(branch, s);
    const p = st.position;
    const q = this.host.projector.project(p.x, p.y, p.z, c, st.sample, false, st.airborne ? st.velocity : null);
    const base = this.baseOf(q, time);
    b.waterY = base + this.dynOf(p.x, base, p.z, time, q);
    b.refreshBasis();
    const f = this.f;
    f[WROTE] = p.x;
    f[WROTE + 1] = p.y;
    f[WROTE + 2] = p.z;
    f[WROTE + 3] = st.velocity.x;
    f[WROTE + 4] = st.velocity.y;
    f[WROTE + 5] = st.velocity.z;
    f[WROTE + 6] = st.angularVelocity.x;
    f[WROTE + 7] = st.angularVelocity.y;
    f[WROTE + 8] = st.angularVelocity.z;
  }

  private updateGhost(b: ExternalBody, tick: number): void {
    const silent = tick > GO_TICK && this.age > GHOST_AGE_S;
    // Back after a gap: still a ghost for a second, and then until no owned hull overlaps it.
    if (this.stale && !silent) this.ghostUntil = Math.max(this.ghostUntil, tick + GHOST_AFTER_TICKS);
    this.stale = silent;
    const wants = this.retired || this.away || silent || tick < this.ghostUntil;
    const host = this.host;
    if (wants) host.ghost(b.id, true);
    else if (host.isGhost(b.id) && host.clearOfOwned(b)) host.ghost(b.id, false);
  }
}
