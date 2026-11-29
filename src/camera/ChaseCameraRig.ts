/**
 * STORMWAKE camera rig (spec 8.1 / 8.2): three chase modes, spring arm, carve swing and bank,
 * jump / chute framing, speed FOV with Overdrive punch, trauma shake, look-back, orbit, and
 * water / hard-wall / hull clearance.
 *
 * Pipeline of update():
 *   render pose -> heading frame (yaw rigid, pitch/roll partial) -> spring-smoothed arm offset
 *   -> [bow blend | look-back override] -> wall / hull / water clearance -> aim (look-at, bank,
 *   pitch-down) -> trauma shake (added last, never fed back) -> camera.position / quaternion / fov.
 *
 * The spring state is the camera offset relative to the boat's INTERPOLATED RENDER position in the
 * boat's heading frame, so the camera sticks to the hull at 200+ kt without the tens of metres of
 * lag a world-space spring would have; the spring only softens changes of the arm (speed stretch,
 * carve swing, jump pull-back, mode changes). Vertical heave is additionally low-passed by the same
 * spring so waves do not bob the view. All springs are closed-form (see spring.ts) and every
 * smoothing uses exp(-rate*dt), so trajectories do not depend on the frame rate.
 *
 * Nothing in update() / updateOrbit() allocates.
 */
import * as THREE from 'three/webgpu';
import type { IChaseCameraRig } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import { DEG, clamp, lerp, saturate, smoothstep, wrapAngle } from '../core/math';
import {
  KT, createTrackCursor, createTrackSample, createWaterSample,
  type BoatState, type WaterSampler,
} from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';
import { SpringChannel } from './spring';
import { TraumaShake } from './TraumaShake';
import { CAMERA, fovForSpeed } from './tuning';

/** Additive public surface (tests, debugging, tuning tools). */
export interface ChaseCameraRig extends IChaseCameraRig {
  /** Camera vertical FOV currently written to the camera (degrees). */
  readonly currentFov: number;
  /** FOV the speed model is heading toward, before the Overdrive punch (degrees). */
  readonly targetFov: number;
  /** Shake trauma 0..1. */
  readonly trauma: number;
  /** Camera-local translation currently added by shake and dips (m). */
  readonly shakeOffset: THREE.Vector3;
  /** Pose before shake was added. */
  readonly basePosition: THREE.Vector3;
  readonly baseQuaternion: THREE.Quaternion;
  /** Spring state of the arm in the heading frame: x lateral (+ right), y above stern, z aft of stern. */
  readonly springOffset: THREE.Vector3;
  /** Camera bank applied about the view axis, degrees (negative = right-side down = into a right turn). */
  readonly bankDeg: number;
  /** Jump / chute framing weight 0..1 (spring-smoothed pull-back / 2.8 m). */
  readonly framing: number;
  /** Extra downward pitch from jump / chute framing, degrees. */
  readonly pitchDownDeg: number;
  /** Metres the water / wall / hull clearance moved the camera this frame. */
  readonly clearanceShift: number;
  readonly lookingBack: boolean;
  readonly orbiting: boolean;
  /** Orbit / photo FOV (degrees). Applied immediately when orbiting. */
  setOrbitFov(deg: number): void;
  /** Add shake trauma (0..1, saturating) directly. */
  addTrauma(amount: number): void;
}

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const fin = (v: number, d = 0): number => (Number.isFinite(v) ? v : d);
const finite3 = (x: number, y: number, z: number): boolean => Number.isFinite(x + y + z);

const SPRING_K = CAMERA.spring.stiffness;
const SPRING_C = CAMERA.spring.damping;
const FOV_W = CAMERA.fov.followOmega;
const FRAME_W = CAMERA.framing.omega;
const PUNCH_W = CAMERA.fov.punchOmega;
const PUNCH_Z = CAMERA.fov.punchZeta;
/** Peak of an underdamped impulse response, per unit initial velocity (so punchDeg is the real peak). */
const PUNCH_WD = PUNCH_W * Math.sqrt(1 - PUNCH_Z * PUNCH_Z);
const PUNCH_TPEAK = Math.atan(PUNCH_WD / (PUNCH_Z * PUNCH_W)) / PUNCH_WD;
const PUNCH_PEAK_PER_V = (Math.exp(-PUNCH_Z * PUNCH_W * PUNCH_TPEAK) * Math.sin(PUNCH_WD * PUNCH_TPEAK)) / PUNCH_WD;
const BANK_MAX = CAMERA.carve.bankDeg * DEG;

class ChaseCameraRigImpl implements ChaseCameraRig {
  private modeIndex = 0;
  private chaseIndex = 0;
  private lookBackOn = false;
  private orbitOn = false;
  private disposed = false;
  private readonly unsubs: Array<() => void> = [];

  // Springs (heading frame arm, heave filter, bank, jump pitch, FOV).
  private readonly sx = new SpringChannel(SPRING_K, SPRING_C);
  private readonly sy = new SpringChannel(SPRING_K, SPRING_C);
  private readonly sz = new SpringChannel(SPRING_K, SPRING_C);
  private readonly sHeave = new SpringChannel(SPRING_K, SPRING_C);
  private readonly sBank = new SpringChannel(SPRING_K, SPRING_C);
  // Jump / chute framing uses its own, faster critically damped spring (see CAMERA.framing.omega): the
  // +2.8 m / 8..14 deg must be in place within ~0.5 s of the 0.4 s airtime threshold, not 1.5 s later.
  private readonly sPull = new SpringChannel(FRAME_W * FRAME_W, 2 * FRAME_W);
  private readonly sPitch = new SpringChannel(FRAME_W * FRAME_W, 2 * FRAME_W);
  private readonly sFrame = new SpringChannel(FRAME_W * FRAME_W, 2 * FRAME_W);
  private readonly sFov = new SpringChannel(FOV_W * FOV_W, 2 * FOV_W);
  private readonly punch = new SpringChannel(PUNCH_W * PUNCH_W, 2 * PUNCH_Z * PUNCH_W);

  private readonly shake = new TraumaShake();

  private camYaw = 0;
  private needSnap = true;
  private hasPose = false;
  private followId = 0;
  private time = 0;
  private fovTarget: number = CAMERA.fov.idle;
  private punchCooldown = 0;
  private lookBackBlend = 0;

  // Last good boat render pose.
  private readonly B = new THREE.Vector3();
  private readonly prevB = new THREE.Vector3();
  private readonly qB = new THREE.Quaternion();

  // Last update() context (for snap() and orbit water queries).
  private ctxBoat: BoatState | null = null;
  private ctxPos: THREE.Vector3 | null = null;
  private ctxQuat: THREE.Quaternion | null = null;
  private ctxSpline: TrackSpline | null = null;
  private ctxWater: WaterSampler | null = null;

  // Clearance state.
  private readonly rigCursor = createTrackCursor();
  private readonly rigSample = createTrackSample();
  private readonly rigWater = createWaterSample();
  private readonly pull = new THREE.Vector3();
  private readonly pullRaw = new THREE.Vector3();
  private lift = 0;
  private minY = Number.NaN;
  private shiftAmount = 0;

  // Outputs for getters.
  private readonly baseP = new THREE.Vector3();
  private readonly baseQ = new THREE.Quaternion();
  private readonly shakeOff = new THREE.Vector3();
  private readonly offsetOut = new THREE.Vector3();

  // Scratch.
  private readonly P = new THREE.Vector3();
  private readonly P2 = new THREE.Vector3();
  private readonly T = new THREE.Vector3();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly qPart = new THREE.Quaternion();
  private readonly qTmp = new THREE.Quaternion();
  private readonly eul = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly m4 = new THREE.Matrix4();

  // Orbit.
  private readonly oYaw = new SpringChannel(CAMERA.orbit.omega ** 2, 2 * CAMERA.orbit.omega);
  private readonly oPitch = new SpringChannel(CAMERA.orbit.omega ** 2, 2 * CAMERA.orbit.omega);
  private readonly oDist = new SpringChannel(CAMERA.orbit.omega ** 2, 2 * CAMERA.orbit.omega);
  private oYawT = 0;
  private oPitchT = 0;
  private oDistT = 20;
  private readonly orbitTarget = new THREE.Vector3();
  private orbitFovDeg: number = CAMERA.fov.orbit;
  private preOrbitFov: number = CAMERA.fov.idle;
  private orbitTime = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera, bus: EventBus) {
    this.subscribe(bus);
  }

  // ───────────────────────────── public API ─────────────────────────────

  get mode(): number { return this.modeIndex; }
  get currentFov(): number { return this.camera.fov; }
  get targetFov(): number { return this.fovTarget; }
  get trauma(): number { return this.shake.trauma; }
  get shakeOffset(): THREE.Vector3 { return this.shakeOff; }
  get basePosition(): THREE.Vector3 { return this.baseP; }
  get baseQuaternion(): THREE.Quaternion { return this.baseQ; }
  get springOffset(): THREE.Vector3 { return this.offsetOut.set(this.sx.x, this.sy.x, this.sz.x + this.sPull.x); }
  get bankDeg(): number { return this.sBank.x / DEG; }
  get framing(): number { return saturate(this.sFrame.x); }
  get pitchDownDeg(): number { return this.sPitch.x / DEG; }
  get clearanceShift(): number { return this.shiftAmount; }
  get lookingBack(): boolean { return this.lookBackOn; }
  get orbiting(): boolean { return this.orbitOn; }

  setMode(mode: number): void {
    const m = Number.isFinite(mode) ? clamp(Math.round(mode), 0, 2) : 0;
    this.modeIndex = m;
    if (m < 2) this.chaseIndex = m;
  }

  cycle(): void {
    this.setMode((this.modeIndex + 1) % 3);
  }

  setLookBack(on: boolean): void {
    this.lookBackOn = !!on;
  }

  setOrbitFov(deg: number): void {
    if (!Number.isFinite(deg)) return;
    this.orbitFovDeg = clamp(deg, 5, 150);
    if (this.orbitOn) this.writeFov(this.orbitFovDeg, 0.001);
  }

  addTrauma(amount: number): void {
    this.shake.addTrauma(amount);
  }

  snap(): void {
    this.needSnap = true;
    if (!this.orbitOn && this.ctxBoat && this.ctxPos && this.ctxQuat && this.ctxSpline && this.ctxWater) {
      this.update(0, this.time, this.ctxBoat, this.ctxPos, this.ctxQuat, this.ctxSpline, this.ctxWater);
    }
  }

  update(
    dtIn: number, time: number, boat: BoatState, position: THREE.Vector3, quaternion: THREE.Quaternion,
    spline: TrackSpline, water: WaterSampler,
  ): void {
    this.ctxBoat = boat;
    this.ctxPos = position;
    this.ctxQuat = quaternion;
    this.ctxSpline = spline;
    this.ctxWater = water;
    if (Number.isFinite(time)) this.time = time;
    if (this.orbitOn) return;

    const dt = dtIn > 0 && Number.isFinite(dtIn) ? Math.min(dtIn, CAMERA.maxDt) : 0;

    // 1. Sanitise the render pose. Anything non-finite keeps the previous good pose.
    const okPos = finite3(position.x, position.y, position.z);
    const okQ = Number.isFinite(quaternion.x + quaternion.y + quaternion.z + quaternion.w)
      && quaternion.x * quaternion.x + quaternion.y * quaternion.y + quaternion.z * quaternion.z + quaternion.w * quaternion.w > 1e-10;
    if (!this.hasPose && !okPos) return;
    if (okPos) this.B.copy(position);
    if (okQ) this.qB.copy(quaternion).normalize();

    if (boat.id !== this.followId) {
      this.followId = boat.id;
      this.needSnap = true;
    }
    if (this.hasPose && this.B.distanceToSquared(this.prevB) > CAMERA.teleportDistance * CAMERA.teleportDistance) {
      this.needSnap = true;
    }
    const snapping = this.needSnap || !this.hasPose;

    // 2. Boat scalars (sanitised).
    const spec = boat.spec;
    const length = clamp(fin(spec.length, 8.4), 2, 30);
    const half = length * 0.5;
    const baseV = Math.max(1, fin(spec.baseKt, 140) * KT);
    const odV = Math.max(baseV + 1, fin(spec.overdriveKt, 190) * KT);
    const vx = fin(boat.velocity.x);
    const vy = fin(boat.velocity.y);
    const vz = fin(boat.velocity.z);
    const speedH = Math.max(0, fin(boat.speed, Math.sqrt(vx * vx + vz * vz)));
    const speed3 = Math.max(speedH, Math.sqrt(vx * vx + vy * vy + vz * vz));
    const steer = clamp(fin(boat.steer), -1, 1);
    const yawRate = fin(boat.angularVelocity.y);
    const airTime = Math.max(0, fin(boat.airTime));
    const slope = saturate(fin(boat.sample.slope));
    const ty = fin(boat.sample.ty);

    this.eul.setFromQuaternion(this.qB, 'YXZ');
    const yaw = fin(this.eul.y);
    const pitch = fin(this.eul.x);
    const roll = fin(this.eul.z);

    // Heading used by the arm: rigid, rate-limited only against tumbling spins.
    if (snapping) this.camYaw = yaw;
    else this.camYaw += clamp(wrapAngle(yaw - this.camYaw), -CAMERA.maxYawRate * dt, CAMERA.maxYawRate * dt);

    // 3. Targets.
    const mt = CAMERA.modes[this.chaseIndex]!;
    const speed01 = saturate(speed3 / baseV);

    const cv = CAMERA.carve;
    const turnRight = clamp(cv.steerWeight * steer - (cv.yawWeight * yawRate) / cv.yawRateRef, -1, 1);
    const carve = turnRight * smoothstep(cv.speedLo, cv.speedHi, speed01);
    const lateralT = -carve * cv.lateral; // camera swings to the OUTSIDE of the turn
    const bankT = -carve * BANK_MAX; // roll about the view axis, negative = right side down

    const fr = CAMERA.framing;
    const airF = smoothstep(fr.airStart, fr.airFull, airTime);
    const descent = -vy / Math.max(speedH, 6);
    const chuteF = Math.max(smoothstep(0.3, 0.75, slope), smoothstep(0.1, 0.3, -ty), smoothstep(0.15, 0.4, descent));
    const chuteSteep = Math.max(smoothstep(0.35, 1, slope), smoothstep(0.18, 0.5, -ty), smoothstep(0.25, 0.7, descent));
    const airSteep = 0.5 * saturate(airTime / 2.5) + 0.5 * saturate(-vy / 25);
    const framing = Math.max(airF, chuteF);
    const steep = saturate(Math.max(chuteSteep, airF * airSteep));
    const pitchDownT = framing * lerp(fr.pitchMinDeg, fr.pitchMaxDeg, steep) * DEG;
    const pullBackT = fr.pullBack * framing * mt.pullBackScale;

    const armT = mt.aft + mt.stretch * speed01;

    const fovT = fovForSpeed(speed3, baseV, odV);
    this.fovTarget = fovT;

    // 4. Spring step.
    if (snapping) {
      this.sx.snap(lateralT);
      this.sy.snap(mt.height);
      this.sz.snap(armT);
      this.sPull.snap(pullBackT);
      this.sHeave.snap(this.B.y);
      this.sBank.snap(bankT);
      this.sPitch.snap(pitchDownT);
      this.sFrame.snap(framing);
      this.sFov.snap(fovT);
      this.punch.snap(0);
      this.lookBackBlend = this.lookBackOn ? 1 : 0;
      this.pull.set(0, 0, 0);
      this.lift = 0;
    } else {
      this.sx.step(lateralT, dt);
      this.sy.step(mt.height, dt);
      this.sz.step(armT, dt);
      this.sPull.step(pullBackT, dt);
      this.sHeave.step(this.B.y, dt, CAMERA.slopeFeed * clamp(ty * speedH, -45, 45));
      this.sBank.step(bankT, dt);
      this.sPitch.step(pitchDownT, dt);
      this.sFrame.step(framing, dt);
      this.sFov.step(fovT, dt);
      this.punch.step(0, dt);
      this.punchCooldown = Math.max(0, this.punchCooldown - dt);
    }
    // The bow camera is a cut (cockpit-style view change), not a glide through the hull; the chase
    // springs keep tracking underneath so cutting back is already settled.
    const bow = this.modeIndex === 2 && !this.lookBackOn;

    // 5. Camera position (unconstrained).
    const P = this.P;
    const T = this.T;
    const lookingBack = this.lookBackOn;
    if (lookingBack) {
      this.partialFrame(yaw, pitch, roll, CAMERA.lookBack.pitchGain, CAMERA.lookBack.rollGain);
      P.set(0, CAMERA.lookBack.height, half + CAMERA.lookBack.aftOfStern).applyQuaternion(this.qPart).add(this.B);
      T.set(0, CAMERA.lookBack.lookHeight, half + CAMERA.lookBack.lookAft).applyQuaternion(this.qPart).add(this.B);
    } else {
      this.partialFrame(this.camYaw, pitch, roll, mt.pitchGain, mt.rollGain);
      P.set(this.sx.x, this.sy.x, half * CAMERA.armFromStern + this.sz.x + this.sPull.x).applyQuaternion(this.qPart).add(this.B);
      P.y += CAMERA.heaveReject * (this.sHeave.x - this.B.y);
      const ahead = lerp(mt.lookAhead0, mt.lookAhead1, speed01);
      T.set(0, mt.lookHeight, -ahead).applyQuaternion(this.qPart).add(this.B);
      if (bow) {
        // Rigid hull mount: no spring, the hull pitch / roll shakes the view.
        const bw = CAMERA.bow;
        P.set(0, bw.height, -half * bw.zFraction).applyQuaternion(this.qB).add(this.B);
      }
    }

    // 6. Clearance: hard walls, hull, water.
    this.constrain(P, boat, spline, water, dt);

    // 7. Aim.
    const q = this.q;
    this.m4.lookAt(P, T, UP);
    q.setFromRotationMatrix(this.m4);
    if (!lookingBack) {
      const roll1 = clamp(this.sBank.x + CAMERA.rollFollow * roll, -BANK_MAX, BANK_MAX);
      this.qTmp.setFromAxisAngle(AXIS_Z, roll1);
      q.multiply(this.qTmp);
      this.qTmp.setFromAxisAngle(AXIS_X, -this.sPitch.x);
      q.multiply(this.qTmp);
      if (bow) {
        const bw = CAMERA.bow;
        this.eul.set(
          bw.pitchGain * pitch + bw.pitchBiasDeg * DEG - bw.framingPitchScale * this.sPitch.x,
          yaw, bw.rollGain * roll, 'YXZ',
        );
        q.setFromEuler(this.eul);
      }
    }
    this.baseP.copy(P);
    this.baseQ.copy(q);

    // 8. Shake, added last.
    const shakeGain = bow ? CAMERA.bow.shakeGain : mt.shakeGain;
    this.shake.update(dt, shakeGain);
    const sk = this.shake;
    this.shakeOff.set(sk.tx + sk.dipX, sk.ty + sk.dipY, sk.tz + sk.dipZ);
    this.v1.copy(this.shakeOff).applyQuaternion(q);
    P.add(this.v1);
    P.x += sk.kickX;
    P.y += sk.kickY;
    P.z += sk.kickZ;
    if (sk.rx !== 0 || sk.ry !== 0 || sk.rz !== 0) {
      this.eul.set(sk.rx, sk.ry, sk.rz, 'YXZ');
      this.qTmp.setFromEuler(this.eul);
      q.multiply(this.qTmp);
    }
    // Hard water minimum, after everything. Shake moved the camera sideways, so re-measure the surface there.
    if (Math.abs(P.x - this.baseP.x) + Math.abs(P.z - this.baseP.z) > 1e-9) {
      water.sample(P.x, P.y, P.z, this.time, this.rigCursor, this.rigWater);
      const h = this.rigWater.height;
      if (Number.isFinite(h)) this.minY = h + CAMERA.clearance.water;
    }
    if (!Number.isNaN(this.minY) && P.y < this.minY) P.y = this.minY;

    // 9. Write the camera.
    this.camera.position.copy(P);
    this.camera.quaternion.copy(q);
    this.camera.updateMatrixWorld(); // consumers (VFX, audio listener, culling) may read matrixWorld before render
    // Speed FOV plus the Overdrive punch, never above overdrive + one punch peak (re-ignitions cannot stack).
    const fv = CAMERA.fov;
    const punchNow = Math.min(this.punch.x, fv.punchDeg * 1.05);
    const speedFov = clamp(Math.min(this.sFov.x + punchNow, fv.overdrive + fv.punchDeg), fv.min, fv.max);
    // Look-back is a hard cut to a fixed FOV; on release the FOV eases back (no pop).
    if (lookingBack) this.lookBackBlend = 1;
    else if (dt > 0) this.lookBackBlend *= Math.exp(-fv.lookBackReleaseRate * dt);
    if (this.lookBackBlend < 1e-3) this.lookBackBlend = 0;
    this.applyFov(lerp(speedFov, fv.lookBack, this.lookBackBlend));

    this.prevB.copy(this.B);
    this.hasPose = true;
    this.needSnap = false;
  }

  // ───────────────────────────── orbit (photo mode / podium) ─────────────────────────────

  /**
   * Take over the camera around target, starting from the current camera yaw / pitch / distance
   * (pitch clamped to [-5, 85] deg, distance to [3, 60] m) and switching to the default 50 deg FOV.
   * The chase state is left untouched; endOrbit() hands control back and snaps.
   */
  startOrbit(target: THREE.Vector3): void {
    if (finite3(target.x, target.y, target.z)) this.orbitTarget.copy(target);
    else if (!this.orbitOn) this.orbitTarget.copy(this.hasPose ? this.B : this.camera.position);
    const oc = CAMERA.orbit;
    const v = this.v1.copy(this.camera.position).sub(this.orbitTarget);
    let dist = v.length();
    const horiz = Math.sqrt(v.x * v.x + v.z * v.z);
    let yaw: number;
    let pitch: number;
    if (!(dist > 1e-3) || !Number.isFinite(dist)) {
      dist = 20;
      yaw = this.camYaw + Math.PI;
      pitch = 15 * DEG;
    } else {
      yaw = horiz > 1e-4 ? Math.atan2(v.x, v.z) : this.camYaw + Math.PI;
      pitch = Math.atan2(v.y, horiz);
    }
    dist = clamp(dist, oc.minDist, oc.maxDist);
    pitch = clamp(pitch, oc.minPitchDeg * DEG, oc.maxPitchDeg * DEG);
    this.oYaw.snap(yaw); this.oYawT = yaw;
    this.oPitch.snap(pitch); this.oPitchT = pitch;
    this.oDist.snap(dist); this.oDistT = dist;
    if (!this.orbitOn) this.preOrbitFov = this.camera.fov;
    this.orbitOn = true;
    this.orbitTime = this.time;
    this.writeFov(this.orbitFovDeg, 0.001);
  }

  /**
   * User deltas: yaw in radians (positive moves the camera counter-clockwise seen from above, +Z toward +X),
   * pitch in radians (positive = higher), zoom unit-less: distance is multiplied by exp(deltaZoom)
   * (each call limited to e^2). Ignored unless orbiting; targets are clamped, the view eases toward them.
   */
  orbit(deltaYaw: number, deltaPitch: number, deltaZoom: number): void {
    if (!this.orbitOn) return;
    const oc = CAMERA.orbit;
    this.oYawT += fin(deltaYaw);
    this.oPitchT = clamp(this.oPitchT + fin(deltaPitch), this.minOrbitPitch(), oc.maxPitchDeg * DEG);
    this.oDistT = clamp(this.oDistT * Math.exp(clamp(fin(deltaZoom), -2, 2)), oc.minDist, oc.maxDist);
  }

  /**
   * Per-frame orbit: eases (critically damped) to the orbit state, follows the moving target rigidly,
   * adds autoSpin rad/s of yaw and keeps the camera above the water. Starts the orbit if it was not started.
   */
  updateOrbit(dtIn: number, target: THREE.Vector3, autoSpin: number): void {
    if (!this.orbitOn) this.startOrbit(target);
    const dt = dtIn > 0 && Number.isFinite(dtIn) ? Math.min(dtIn, CAMERA.maxDt) : 0;
    if (finite3(target.x, target.y, target.z)) this.orbitTarget.copy(target);
    const oc = CAMERA.orbit;
    this.oYawT += fin(autoSpin) * dt;
    this.orbitTime += dt;
    this.oPitchT = clamp(this.oPitchT, this.minOrbitPitch(), oc.maxPitchDeg * DEG);
    this.oYaw.step(this.oYawT, dt);
    this.oPitch.step(this.oPitchT, dt);
    this.oDist.step(this.oDistT, dt);
    const yaw = this.oYaw.x;
    const pitch = clamp(this.oPitch.x, this.minOrbitPitch(), oc.maxPitchDeg * DEG);
    const dist = clamp(this.oDist.x, oc.minDist, oc.maxDist);
    const cp = Math.cos(pitch);
    const P = this.P;
    P.set(
      this.orbitTarget.x + Math.sin(yaw) * cp * dist,
      this.orbitTarget.y + Math.sin(pitch) * dist,
      this.orbitTarget.z + Math.cos(yaw) * cp * dist,
    );
    // Never under water (uses the last water sampler seen by update()).
    if (this.ctxWater) {
      this.syncCursor(this.ctxBoat);
      this.ctxWater.sample(P.x, P.y, P.z, this.orbitTime, this.rigCursor, this.rigWater);
      const h = this.rigWater.height;
      if (Number.isFinite(h) && P.y < h + CAMERA.clearance.water) P.y = h + CAMERA.clearance.water;
    }
    this.m4.lookAt(P, this.orbitTarget, UP);
    this.q.setFromRotationMatrix(this.m4);
    this.camera.position.copy(P);
    this.camera.quaternion.copy(this.q);
    this.camera.updateMatrixWorld();
    this.baseP.copy(P);
    this.baseQ.copy(this.q);
    this.shakeOff.set(0, 0, 0);
  }

  endOrbit(): void {
    if (!this.orbitOn) return;
    this.orbitOn = false;
    this.writeFov(this.preOrbitFov, 0.001);
    this.snap();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.unsubs) off();
    this.unsubs.length = 0;
    this.ctxBoat = null;
    this.ctxPos = null;
    this.ctxQuat = null;
    this.ctxSpline = null;
    this.ctxWater = null;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private minOrbitPitch(): number {
    // Without a water sampler the camera must not drop below the target plane.
    return (this.ctxWater ? CAMERA.orbit.minPitchDeg : 0) * DEG;
  }

  /** qPart = Ry(yaw) * Rx(pitchGain * pitch) * Rz(rollGain * roll): heading fully, waves partially. */
  private partialFrame(yaw: number, pitch: number, roll: number, pitchGain: number, rollGain: number): void {
    this.eul.set(pitch * pitchGain, yaw, roll * rollGain, 'YXZ');
    this.qPart.setFromEuler(this.eul);
  }

  private syncCursor(boat: BoatState | null): void {
    const c = this.rigCursor;
    if (boat && Number.isFinite(boat.cursor.s + boat.cursor.mainS)) {
      c.branch = boat.cursor.branch;
      c.s = boat.cursor.s;
      c.mainS = boat.cursor.mainS;
    } else {
      c.branch = -1;
      c.s = 0;
      c.mainS = 0;
    }
  }

  private writeFov(deg: number, threshold: number): void {
    const cam = this.camera;
    if (Math.abs(cam.fov - deg) > threshold) {
      cam.fov = deg;
      cam.updateProjectionMatrix();
    }
  }

  private applyFov(deg: number): void {
    this.writeFov(deg, CAMERA.fov.apply);
  }

  /**
   * Keep P out of the water, out of hard channel walls and out of the hull. Mutates P in place.
   * Hard-wall pull-in is instant when it grows (never a frame outside) and releases over ~80 ms.
   */
  private constrain(
    P: THREE.Vector3, boat: BoatState, spline: TrackSpline, water: WaterSampler, dt: number,
  ): void {
    const cl = CAMERA.clearance;
    const x0 = P.x;
    const y0 = P.y;
    const z0 = P.z;
    this.syncCursor(boat);

    // (a) hard walls.
    if (spline) {
      const raw = this.pullRaw;
      const p2 = this.P2.copy(P);
      this.clampToChannel(p2, spline);
      raw.copy(p2).sub(P);
      const rawLen2 = raw.lengthSq();
      if (rawLen2 >= this.pull.lengthSq()) {
        this.pull.copy(raw);
        P.copy(p2);
      } else {
        const k = Math.exp((-1000 / cl.wallBlendMs) * dt);
        this.pull.sub(raw).multiplyScalar(k).add(raw);
        p2.copy(P).add(this.pull);
        // The relaxing offset may no longer be enough: verify, and fall back to the exact pull-in.
        if (this.clampToChannel(p2, spline)) {
          this.pull.copy(p2).sub(P);
        }
        P.copy(p2);
      }
    }

    // (b) never inside the hull.
    const B = this.B;
    let dx = P.x - B.x;
    let dy = P.y - B.y;
    let dz = P.z - B.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < cl.minBoatDist * cl.minBoatDist) {
      if (d2 > 1e-8) {
        const s = cl.minBoatDist / Math.sqrt(d2);
        dx *= s; dy *= s; dz *= s;
      } else {
        this.v2.set(0, 0.3, 1).applyQuaternion(this.qPart).normalize();
        dx = this.v2.x * cl.minBoatDist; dy = this.v2.y * cl.minBoatDist; dz = this.v2.z * cl.minBoatDist;
      }
      P.set(B.x + dx, B.y + dy, B.z + dz);
    }

    // (c) water: smooth lift plus a hard minimum.
    water.sample(P.x, P.y, P.z, this.time, this.rigCursor, this.rigWater);
    const h = this.rigWater.height;
    if (Number.isFinite(h)) {
      const minY = h + cl.water;
      const need = Math.max(0, minY - P.y);
      if (need > this.lift) this.lift += (need - this.lift) * (1 - Math.exp(-cl.liftAttackRate * dt));
      else this.lift = need + (this.lift - need) * Math.exp(-cl.liftReleaseRate * dt);
      P.y += this.lift;
      if (P.y < minY) P.y = minY;
      this.minY = minY;
    } else {
      this.minY = Number.NaN;
    }
    this.shiftAmount = Math.sqrt((P.x - x0) ** 2 + (P.y - y0) ** 2 + (P.z - z0) ** 2);
  }

  /**
   * If p is outside a hard-walled channel (|u| > halfWidth - margin) pull it toward the boat along
   * the boat->camera segment (keeps the boat framed), then slide it sideways for any remainder.
   * Returns true when p was moved. rigCursor is advanced by the projection.
   */
  private clampToChannel(p: THREE.Vector3, spline: TrackSpline): boolean {
    const cl = CAMERA.clearance;
    const B = this.B;
    const s = this.rigSample;
    let moved = false;
    for (let it = 0; it < 4; it++) {
      spline.project(p.x, p.y, p.z, this.rigCursor, s);
      if (s.wall !== 'hard') return moved;
      const limit = Math.max(0.5, s.halfWidth - cl.wallMargin);
      const uc = s.u;
      const excess = Math.abs(uc) - limit;
      if (!(excess > 1e-3)) return moved;
      const sign = uc >= 0 ? 1 : -1;
      const ub = (B.x - s.cx) * s.rx + (B.z - s.cz) * s.rz;
      // The boat itself is clearly outside this channel (another layer, off course, over land): nothing to protect.
      if (Math.abs(ub) > s.halfWidth + cl.wallBoatSlack) return moved;
      if (it === 0) {
        const du = uc - ub;
        let f: number = cl.minSegment;
        if (Math.abs(ub) < limit && Math.abs(du) > 1e-6) f = (sign * limit - ub) / du;
        f = clamp(f, cl.minSegment, 1);
        p.lerpVectors(B, p, f);
      } else {
        const shift = Math.min(excess, cl.maxWallShift);
        p.x -= s.rx * sign * shift;
        p.z -= s.rz * sign * shift;
      }
      moved = true;
    }
    return moved;
  }

  // ───────────────────────────── shake events ─────────────────────────────

  private subscribe(bus: EventBus): void {
    const on = bus.on.bind(bus);
    const sk = this.shake;
    const me = (e: { boat: number }): boolean => e.boat === this.followId;

    this.unsubs.push(on('slam', (e) => {
      if (!me(e)) return;
      const en = saturate(e.value);
      sk.addTrauma(0.08 + 0.6 * en * Math.sqrt(en));
    }));
    this.unsubs.push(on('land', (e) => {
      if (!me(e)) return;
      const air = Math.min(0.15, Math.max(0, e.value2) * 0.05);
      if (e.value >= 2) {
        sk.addTrauma(0.9 + air);
        sk.addKickLocal(0, -0.28, 0);
      } else if (e.value >= 1) {
        sk.addTrauma(0.55 + air);
        sk.addKickLocal(0, -0.18, 0);
      } else {
        sk.addTrauma(0.06);
      }
    }));
    this.unsubs.push(on('collide:wall', (e) => {
      if (!me(e)) return;
      sk.addTrauma(0.22 + 0.6 * saturate(e.value));
    }));
    this.unsubs.push(on('collide:boat', (e) => {
      if (e.boat !== this.followId && e.other !== this.followId) return;
      sk.addTrauma(0.2 + 0.55 * saturate(e.value));
    }));
    this.unsubs.push(on('aegis', (e) => {
      if (e.boat !== this.followId && e.other !== this.followId) return;
      const imp = 0.35 + 0.65 * saturate(e.value);
      sk.addPunch(0.85 * imp);
      sk.addTrauma(0.3 + 0.4 * imp);
      this.kickAwayFrom(e.x, e.y, e.z, 0.5 * imp);
    }));
    this.unsubs.push(on('explode', (e) => {
      const range = Math.max(60, 40 + 5 * Math.max(0, e.value));
      const att = this.attenuation(e.x, e.y, e.z, range);
      if (att <= 0) return;
      sk.addTrauma(0.85 * att);
      sk.addPunch(0.4 * att);
      this.kickAwayFrom(e.x, e.y, e.z, 0.35 * att);
    }));
    this.unsubs.push(on('catastrophe', (e) => {
      if (e.value < 1) return; // only the impact shakes
      const att = this.attenuation(e.x, e.y, e.z, 280);
      if (att <= 0) return;
      sk.addTrauma(0.95 * att);
      this.kickAwayFrom(e.x, e.y, e.z, 0.3 * att);
    }));
    this.unsubs.push(on('megaair', (e) => {
      if (me(e)) sk.addTrauma(0.1);
    }));
    this.unsubs.push(on('break', (e) => {
      if (me(e)) sk.addTrauma(0.14 + 0.1 * saturate(e.value));
    }));
    this.unsubs.push(on('overdrive:on', (e) => {
      if (!me(e)) return;
      // Elastic snap-punch: an impulse into the FOV spring, scaled so the peak is punchDeg. Pulsing
      // Overdrive must give one punch per ignition, never a stack: ignitions inside the cooldown are
      // ignored and the impulse replaces (does not add to) any velocity left in the spring.
      if (this.punchCooldown > 0) return;
      this.punchCooldown = CAMERA.fov.punchCooldown;
      this.punch.v = Math.max(this.punch.v, CAMERA.fov.punchDeg / PUNCH_PEAK_PER_V);
      sk.addTrauma(0.12);
    }));
  }

  /** 0..1 falloff of an event at (x,y,z) measured from the followed boat (or the camera before the first frame). */
  private attenuation(x: number, y: number, z: number, range: number): number {
    const ref = this.hasPose ? this.B : this.camera.position;
    const d = Math.sqrt((x - ref.x) ** 2 + (y - ref.y) ** 2 + (z - ref.z) ** 2);
    if (!Number.isFinite(d)) return 0;
    const t = saturate(1 - d / range);
    return t * Math.sqrt(t);
  }

  /** World-space kick on the camera away from an impact point (falls back to straight back from the view). */
  private kickAwayFrom(x: number, y: number, z: number, magnitude: number): void {
    const c = this.camera.position;
    const v = this.v1.set(c.x - x, c.y - y, c.z - z);
    const d = v.length();
    if (!(d > 1e-3) || d > 90) v.set(0, 0.2, 1).applyQuaternion(this.camera.quaternion).normalize();
    else v.multiplyScalar(1 / d);
    this.shake.addKickWorld(v.x * magnitude, v.y * magnitude, v.z * magnitude);
  }
}

export function createChaseCameraRig(camera: THREE.PerspectiveCamera, bus: EventBus): ChaseCameraRig {
  return new ChaseCameraRigImpl(camera, bus);
}
