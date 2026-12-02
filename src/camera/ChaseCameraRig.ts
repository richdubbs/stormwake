/**
 * STORMWAKE camera rig (spec 8.1 / 8.2): three chase modes, spring arm, carve swing and bank,
 * jump / chute framing, speed FOV with Overdrive punch, the Super Start snap-back, trauma shake, look-back,
 * orbit, the results podium, and water / hard-wall / hull clearance. The music-reactive course adds a view-only
 * FOV and roll offset (setTripView); writeProbeView() gives the pose without it.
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
 * The course with a beat swell (and no other: see beatClearance) lifts the chase and look-back views further, so
 * that its near-opaque water never stands between the lens and the boat.
 *
 * Nothing in update() / updateOrbit() allocates.
 */
import * as THREE from 'three/webgpu';
import type { IChaseCameraRig, TripView } from '../core/contracts';
import type { EventBus } from '../core/EventBus';
import { DEG, clamp, lerp, saturate, smoothstep, wrapAngle } from '../core/math';
import {
  KT, createTrackCursor, createTrackSample, createWaterSample,
  type BoatState, type WaterSampler,
} from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';
import { SKIRT } from '../water/WaterMeshBuilder';
import { rivalHullDistance } from './rivalHulls';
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
  /**
   * Radial-blur kick of a PERFECT SUPER START: 1 at the launch, 0 about 0.6 s later. The pipeline's speed argument
   * gives no blur at launch speed, so pass max(morph, launchBlur) as the boost of setSpeedEffects.
   */
  readonly launchBlur: number;
  /**
   * Where the bow camera sits, in boat space: the followed craft's cockpitAnchor.position. The object is read
   * every frame, not copied, so a cockpit that rides a lifting hull (Phantom in Overdrive) carries the lens with
   * it. null restores the generic mount. Set it for every race, before the first update().
   */
  setBowMount(mount: Readonly<{ x: number; y: number; z: number }> | null): void;
  /**
   * The results podium: an orbit at a fixed distance and pitch round `winner`, kept inside the channel. Drive it
   * with updateOrbit(dt, winnerRenderPosition, autoSpin) and leave it with endOrbit().
   */
  startPodium(target: THREE.Vector3, winner: BoatState): void;
  setTripView(view: TripView | null): void;
  writeProbeView(out: THREE.PerspectiveCamera): void;
  /**
   * The music-reactive course only: the drawn boats (their visual roots, boat i at index i), with `followed` the index
   * of the one the camera follows. The chase and look-back lens then keeps CAMERA.rivals.margin from every other boat's
   * hull, eased, so that a rival overtaking through the camera never has a wing under the lens. null (the default, and
   * every other course) leaves the camera exactly as it was.
   */
  setRivals(roots: readonly (THREE.Object3D | undefined)[] | null, followed: number): void;
}

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const fin = (v: number, d = 0): number => (Number.isFinite(v) ? v : d);
const finite3 = (x: number, y: number, z: number): boolean => Number.isFinite(x + y + z);

/** The water of a course with a beat swell (WaterField on the music-reactive course; no other course has one). */
type BeatWater = WaterSampler & {
  readonly beatSwellField: object;
  beatSwellAt(mainS: number, t: number): Readonly<{ h: number }>;
};

const asBeatWater = (water: WaterSampler): BeatWater | null => {
  const w = water as Partial<BeatWater>;
  return w.beatSwellField != null && typeof w.beatSwellAt === 'function' ? (water as BeatWater) : null;
};

/** The most the surface at the boat is believed to lie over its origin, m. */
const MAX_HULL_DEPTH = 3.5;

/** x up to half of room, then bending so that it never exceeds room and never grows faster than x. */
function softLimit(x: number, room: number): number {
  const knee = room * 0.5;
  if (x <= knee) return x;
  return knee > 1e-3 ? knee + knee * Math.tanh((x - knee) / knee) : room;
}

/** Frame-rate independent ease toward target that lands exactly, so a released offset ends at exactly 0. */
function ease(value: number, target: number, rate: number, dt: number): number {
  const next = target + (value - target) * Math.exp(-rate * dt);
  return Math.abs(next - target) < 1e-4 ? target : next;
}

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
  private launchKick = 0;

  private bowMount: Readonly<{ x: number; y: number; z: number }> | null = null;

  // Other boats (setRivals): the drawn hulls and the eased offset that keeps the lens off them.
  private rivals: readonly (THREE.Object3D | undefined)[] | null = null;
  private rivalFollowed = 0;
  private readonly rivalPush = new THREE.Vector3();
  private readonly rivalWant = new THREE.Vector3();
  private readonly rivalDir = new THREE.Vector3();

  // Trip view: targets, eased values, and what is currently on the camera.
  private tripFovTarget = 0;
  private tripRollTarget = 0;
  private tripFov = 0;
  private tripRoll = 0;
  private appliedFov = 0;
  private appliedRoll = 0;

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

  // The music-reactive course's extra clearance (beatClearance): the eased lift and the eased depth of the hull.
  private courseLift = 0;
  private courseSink = 0;
  private readonly courseSample = createTrackSample();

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
  /** The winner while the orbit is the results podium. */
  private podium: BoatState | null = null;
  /** Where the walls have moved the podium camera off its orbit, m (world x, z); eased by fitPodium(). */
  private podiumPullX = 0;
  private podiumPullZ = 0;
  private podiumSnap = true;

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
  get launchBlur(): number { return this.launchKick; }

  setBowMount(mount: Readonly<{ x: number; y: number; z: number }> | null): void {
    this.bowMount = mount;
  }

  setRivals(roots: readonly (THREE.Object3D | undefined)[] | null, followed: number): void {
    this.rivals = roots;
    this.rivalFollowed = followed;
    if (!roots) this.rivalPush.set(0, 0, 0);
  }

  setTripView(view: TripView | null): void {
    const t = CAMERA.trip;
    this.tripFovTarget = view ? clamp(fin(view.fovBoostDeg), 0, t.fovMaxDeg) : 0;
    // Same sign as bankDeg: negative drops the right side.
    this.tripRollTarget = view ? clamp(fin(view.rollDeg), -t.rollMaxDeg, t.rollMaxDeg) * DEG : 0;
  }

  writeProbeView(out: THREE.PerspectiveCamera): void {
    const cam = this.camera;
    out.position.copy(cam.position);
    out.quaternion.copy(cam.quaternion);
    if (this.appliedRoll !== 0) out.quaternion.multiply(this.qTmp.setFromAxisAngle(AXIS_Z, -this.appliedRoll));
    out.fov = cam.fov - this.appliedFov;
    out.aspect = cam.aspect;
    out.near = cam.near;
    out.far = cam.far;
    out.zoom = cam.zoom;
    out.coordinateSystem = cam.coordinateSystem; // the renderer sets it; a frustum built from the probe needs it
    out.updateProjectionMatrix();
    out.updateMatrixWorld();
  }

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
      this.launchKick = 0;
      this.tripFov = this.tripFovTarget;
      this.tripRoll = this.tripRollTarget;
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
      this.launchKick = Math.max(0, this.launchKick - dt / CAMERA.superStart.blurS);
      this.stepTrip(dt);
    }
    // The bow camera is a cut (cockpit-style view change), not a glide through the hull; the chase
    // springs keep tracking underneath so cutting back is already settled.
    const bow = this.modeIndex === 2 && !this.lookBackOn;

    // 5. Camera position (unconstrained).
    let ownMount = false;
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
        const mount = this.bowMount;
        ownMount = mount !== null && finite3(mount.x, mount.y, mount.z);
        if (ownMount) P.set(mount!.x, mount!.y, mount!.z);
        else P.set(0, bw.height, -half * bw.zFraction);
        P.applyQuaternion(this.qB).add(this.B);
      }
    }

    // 6. Clearance: other boats, hard walls, hull, water. A craft's own mount is verified clear of its hull, and
    // some sit nearer the origin than the push-out radius. The other boats first: the walls and the water have the last
    // word on where the lens may end up.
    if (this.rivals !== null && !bow) this.rivalClearance(P, dt, snapping);
    this.constrain(P, boat, spline, water, dt, !ownMount);
    const beat = bow ? null : asBeatWater(water);
    if (beat) this.beatClearance(P, T, boat, spline, beat, dt, snapping, !lookingBack);
    else this.courseLift = this.courseSink = 0;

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
      if (beat) {
        const h = this.sheetHeight(P.x, P.y, P.z, boat, spline, beat);
        if (Number.isFinite(h)) this.minY = h + CAMERA.beatCourse.hardAbove;
      } else {
        water.sample(P.x, P.y, P.z, this.time, this.rigCursor, this.rigWater);
        const h = this.rigWater.height;
        if (Number.isFinite(h)) this.minY = h + CAMERA.clearance.water;
      }
    }
    if (!Number.isNaN(this.minY) && P.y < this.minY) P.y = this.minY;

    // 9. Write the camera. The trip roll goes on last, so writeProbeView() can take it off again exactly.
    this.camera.position.copy(P);
    this.camera.quaternion.copy(q);
    this.appliedRoll = lookingBack ? 0 : this.tripRoll;
    if (this.appliedRoll !== 0) this.camera.quaternion.multiply(this.qTmp.setFromAxisAngle(AXIS_Z, this.appliedRoll));
    this.camera.updateMatrixWorld(); // consumers (VFX, audio listener, culling) may read matrixWorld before render
    // Speed FOV plus the Overdrive punch, never above overdrive + one punch peak (re-ignitions cannot stack).
    const fv = CAMERA.fov;
    const punchNow = Math.min(this.punch.x, fv.punchDeg * 1.05);
    const speedFov = clamp(Math.min(this.sFov.x + punchNow, fv.overdrive + fv.punchDeg), fv.min, fv.max);
    // Look-back is a hard cut to a fixed FOV; on release the FOV eases back (no pop).
    if (lookingBack) this.lookBackBlend = 1;
    else if (dt > 0) this.lookBackBlend *= Math.exp(-fv.lookBackReleaseRate * dt);
    if (this.lookBackBlend < 1e-3) this.lookBackBlend = 0;
    this.applyFov(lerp(speedFov, fv.lookBack, this.lookBackBlend), this.tripFov * (1 - this.lookBackBlend));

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
    this.podium = null;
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
    this.beginOrbit(yaw, pitch, dist, this.orbitFovDeg);
  }

  startPodium(target: THREE.Vector3, winner: BoatState): void {
    const at = finite3(target.x, target.y, target.z) ? target : winner.position;
    if (finite3(at.x, at.y, at.z)) this.orbitTarget.copy(at);
    else this.orbitTarget.copy(this.hasPose ? this.B : this.camera.position);
    const pd = CAMERA.podium;
    const heading = fin(this.eul.setFromQuaternion(winner.quaternion, 'YXZ').y);
    this.podium = winner;
    this.podiumSnap = true; // the first frame is a cut: it goes straight to where the walls allow
    this.podiumPullX = 0;
    this.podiumPullZ = 0;
    // The standard orbit FOV, whatever the photo-mode slider was left on.
    this.beginOrbit(heading + pd.yawFromHeadingDeg * DEG, pd.pitchDeg * DEG, pd.distance, CAMERA.fov.orbit);
    this.updateOrbit(0, this.orbitTarget, 0);
  }

  private beginOrbit(yaw: number, pitch: number, dist: number, fov: number): void {
    // The orbit takes the camera over, so any trip offset comes off first.
    if (this.appliedFov !== 0) this.writeFov(this.camera.fov - this.appliedFov, 0);
    this.appliedFov = 0;
    this.appliedRoll = 0;
    this.launchKick = 0;
    this.oYaw.snap(yaw); this.oYawT = yaw;
    this.oPitch.snap(pitch); this.oPitchT = pitch;
    this.oDist.snap(dist); this.oDistT = dist;
    if (!this.orbitOn) this.preOrbitFov = this.camera.fov;
    this.orbitOn = true;
    this.orbitTime = this.time;
    this.writeFov(fov, 0.001);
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
    const winner = this.podium;
    if (winner && this.ctxSpline) this.fitPodium(P, winner, this.ctxSpline, dt);
    // Never under water (uses the last water sampler seen by update()).
    if (this.ctxWater) {
      this.syncCursor(winner ?? this.ctxBoat);
      this.ctxWater.sample(P.x, P.y, P.z, this.orbitTime, this.rigCursor, this.rigWater);
      const h = this.rigWater.height;
      if (Number.isFinite(h) && P.y < h + CAMERA.clearance.water) P.y = h + CAMERA.clearance.water;
    }
    const aim = this.v2.copy(this.orbitTarget);
    if (winner) aim.y += CAMERA.podium.lookHeight;
    this.m4.lookAt(P, aim, UP);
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
    this.podium = null;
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
    this.podium = null;
    this.bowMount = null;
  }

  // ───────────────────────────── internals ─────────────────────────────

  /**
   * Keep the podium camera inside the winner's channel, clear of its walls and the scenery beyond them (soft walls
   * too). The anchor is the winner: the chase anchors stopped moving at the finish. First the sideways part of the
   * orbit is squeezed, smoothly; then the channel is measured again level with the camera, for bends and narrows.
   * Only the winner's own branch is ever consulted: the camera's own projection can snap to a neighbouring branch
   * between two frames. What is left to jump (a wall that starts part way round the orbit, a winner coasting onto
   * another branch) is eased in at podium.pullSpeed. The height is kept, so a tight spot looks down more steeply.
   */
  private fitPodium(P: THREE.Vector3, winner: BoatState, spline: TrackSpline, dt: number): void {
    const cl = CAMERA.clearance;
    const pd = CAMERA.podium;
    const anchor = this.orbitTarget;
    const rawX = P.x;
    const rawZ = P.z;
    this.syncCursor(winner);
    const s = this.rigSample;
    spline.project(anchor.x, anchor.y, anchor.z, this.rigCursor, s);
    // A winner clearly outside its channel (off course, over land) has no walls to respect.
    if (Math.abs(s.u) <= s.halfWidth + cl.wallBoatSlack) {
      const walled = s.wall !== 'open';
      if (walled) {
        const side = (P.x - anchor.x) * s.rx + (P.z - anchor.z) * s.rz;
        const limit = Math.max(0.5, s.halfWidth - cl.wallMargin);
        const room = Math.max(0, side >= 0 ? limit - s.u : limit + s.u);
        const shift = Math.sign(side) * softLimit(Math.abs(side), room) - side;
        P.x += s.rx * shift;
        P.z += s.rz * shift;
      }
      const branch = s.branch;
      let along = s.s;
      for (let it = 0; it < 3; it++) {
        spline.sampleAt(branch, along, 0, s);
        const flat2 = Math.max(0.25, s.tx * s.tx + s.tz * s.tz);
        const step = ((P.x - s.cx) * s.tx + (P.z - s.cz) * s.tz) / flat2;
        along = s.s + clamp(step, -pd.distance, pd.distance);
      }
      spline.sampleAt(branch, along, 0, s);
      if (walled || s.wall !== 'open') {
        const u = (P.x - s.cx) * s.rx + (P.z - s.cz) * s.rz;
        const excess = Math.abs(u) - Math.max(0.5, s.halfWidth - cl.wallMargin);
        if (excess > 0) {
          P.x -= s.rx * Math.sign(u) * excess;
          P.z -= s.rz * Math.sign(u) * excess;
        }
      }
    }
    const dx = P.x - rawX - this.podiumPullX;
    const dz = P.z - rawZ - this.podiumPullZ;
    const change = Math.hypot(dx, dz);
    const most = pd.pullSpeed * dt;
    const k = this.podiumSnap ? 1 : change > most ? most / change : 1;
    this.podiumSnap = false;
    this.podiumPullX += dx * k;
    this.podiumPullZ += dz * k;
    P.x = rawX + this.podiumPullX;
    P.z = rawZ + this.podiumPullZ;
    // A winner against a wall leaves no room on that side: look down on it from there rather than from inside it.
    const flat = Math.hypot(P.x - anchor.x, P.z - anchor.z);
    if (flat < pd.minDistance) {
      const rise = Math.min(pd.maxRise, Math.sqrt(pd.minDistance * pd.minDistance - flat * flat));
      P.y = Math.max(P.y, anchor.y + rise);
    }
  }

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

  private stepTrip(dt: number): void {
    if (dt <= 0) return;
    const t = CAMERA.trip;
    this.tripFov = ease(this.tripFov, this.tripFovTarget, t.fovRate, dt);
    const limit = t.rollMaxDegPerS * DEG * dt;
    this.tripRoll += clamp(ease(this.tripRoll, this.tripRollTarget, t.rollRate, dt) - this.tripRoll, -limit, limit);
  }

  /** `deg` is the chase FOV; `extra` the trip offset on top of it, which writeProbeView() leaves out. */
  private applyFov(deg: number, extra: number): void {
    if (extra === 0 && this.appliedFov === 0) {
      this.writeFov(deg, CAMERA.fov.apply);
      return;
    }
    let base = this.camera.fov - this.appliedFov;
    if (Math.abs(base - deg) > CAMERA.fov.apply) base = deg;
    this.appliedFov = extra;
    this.writeFov(base + extra, 1e-6);
  }

  /**
   * Keep P CAMERA.rivals.margin away from every other boat's hull (setRivals): the nearest surface of each one pushes the
   * lens away from it by the shortfall. Measured from where the lens would be without the push (nothing feeds back), and
   * eased: a fast step out, a slower return. Mutates P in place.
   */
  private rivalClearance(P: THREE.Vector3, dt: number, snapping: boolean): void {
    const rc = CAMERA.rivals;
    const roots = this.rivals!;
    const want = this.rivalWant.set(0, 0, 0);
    // Surfaces up to this far are searched, so that a lens already inside a hull is found and sent out through its face.
    const search = rc.margin + 1.5;
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      if (!root || i === this.rivalFollowed || !root.visible) continue;
      const rx = root.position.x - P.x;
      const ry = root.position.y - P.y;
      const rz = root.position.z - P.z;
      if (!(rx * rx + ry * ry + rz * rz < rc.reach * rc.reach)) continue;
      const d = rivalHullDistance(root, P, search, this.rivalDir);
      if (d < rc.margin) want.addScaledVector(this.rivalDir, rc.margin - d);
    }
    const push = this.rivalPush;
    if (snapping) {
      push.copy(want);
    } else if (dt > 0) {
      const rate = want.lengthSq() + 1e-9 >= push.lengthSq() ? rc.attackRate : rc.releaseRate;
      push.lerp(want, 1 - Math.exp(-rate * dt));
      if (push.lengthSq() < 1e-8 && want.lengthSq() === 0) push.set(0, 0, 0);
    }
    if (push.x !== 0 || push.y !== 0 || push.z !== 0) P.add(push);
  }

  /**
   * Keep P out of the water, out of hard channel walls and out of the hull. Mutates P in place.
   * Hard-wall pull-in is instant when it grows (never a frame outside) and releases over ~80 ms.
   */
  private constrain(
    P: THREE.Vector3, boat: BoatState, spline: TrackSpline, water: WaterSampler, dt: number, hull: boolean,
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
    if (hull && d2 < cl.minBoatDist * cl.minBoatDist) {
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
   * The music-reactive course only (see CAMERA.beatCourse): lift the lens until it stands well over every sheet of
   * water at its own position and over the surface at the boat, and until its line to the boat clears the water
   * between them. T (the look-at point) rises with a hull that is under the surface. Looking back, the boat is behind
   * the lens (framesBoat false), so only the water at the lens itself counts. Mutates P and T.
   */
  private beatClearance(
    P: THREE.Vector3, T: THREE.Vector3, boat: BoatState, spline: TrackSpline, water: BeatWater, dt: number,
    snapping: boolean, framesBoat: boolean,
  ): void {
    const bc = CAMERA.beatCourse;
    const B = this.B;
    const hCam = this.sheetHeight(P.x, P.y, P.z, boat, spline, water);
    let need = Number.isFinite(hCam) ? hCam + bc.above - P.y : 0;

    // The surface at the boat, as physics has it. It counts only as the hull goes UNDER it: a boat riding on the water,
    // climbing or flying keeps the shared rig's height, which on a climb is level with the boat or under it.
    this.syncCursor(boat);
    water.sample(B.x, B.y, B.z, this.time, this.rigCursor, this.rigWater);
    const raw = this.rigWater.height;
    const surface = Number.isFinite(raw) ? Math.min(raw, B.y + MAX_HULL_DEPTH) : B.y;
    const depth = framesBoat ? surface - B.y : 0;
    const under = smoothstep(bc.underFrom, bc.underFull, depth);
    if (under > 0) need = Math.max(need, (surface + bc.aboveBoatWater - P.y) * under);

    // The line from the lens to the boat. Nearer than hullRadius the water is the boat's own.
    const targetY = Math.max(B.y + bc.targetUp, surface + bc.targetOverWater);
    for (let i = 0; framesBoat && i < bc.lineAt.length; i++) {
      const f = bc.lineAt[i]!;
      const x = P.x + (B.x - P.x) * f;
      const z = P.z + (B.z - P.z) * f;
      if (Math.hypot(x - B.x, z - B.z) < bc.hullRadius) continue;
      const y = P.y + (targetY - P.y) * f;
      const h = this.sheetHeight(x, y, z, boat, spline, water);
      // lifting the lens by n raises this point of the line by n * (1 - f)
      if (Number.isFinite(h)) need = Math.max(need, (h + bc.lineMargin - y) / (1 - f));
    }
    need = clamp(need, 0, bc.maxLift);

    const sink = Math.max(0, depth - bc.underFrom);
    if (snapping) {
      this.courseLift = need;
      this.courseSink = sink;
    } else {
      const lift = need > this.courseLift ? bc.liftAttackRate : bc.liftReleaseRate;
      this.courseLift = need + (this.courseLift - need) * Math.exp(-lift * dt);
      const aim = sink > this.courseSink ? bc.liftAttackRate : bc.liftReleaseRate;
      this.courseSink = sink + (this.courseSink - sink) * Math.exp(-aim * dt);
    }
    const y0 = P.y;
    P.y += this.courseLift;
    if (Number.isFinite(hCam)) {
      const floor = hCam + bc.hardAbove;
      if (P.y < floor) P.y = floor;
      this.minY = Number.isNaN(this.minY) ? floor : Math.max(this.minY, floor);
    }
    T.y += this.courseSink * bc.aimFollow;
    this.shiftAmount += P.y - y0;
  }

  /**
   * The water that can come between the lens and the boat at a world position: what physics reports to a boat on
   * the followed boat's stretch, and, while the boat or that answer is on a side route, the main channel's sheet
   * too, which can lie metres above the route.
   */
  private sheetHeight(
    x: number, y: number, z: number, boat: BoatState, spline: TrackSpline, water: BeatWater,
  ): number {
    this.syncCursor(boat);
    water.sample(x, y, z, this.time, this.rigCursor, this.rigWater);
    let height = this.rigWater.height;
    if (boat.sample.branch !== 0 || this.rigCursor.branch !== 0) {
      const main = this.mainSheetHeight(x, z, fin(boat.sample.mainS), spline, water);
      if (main > height && main <= Math.max(y, this.B.y) + CAMERA.beatCourse.overhead) height = main;
    }
    return height;
  }

  /** Height of the main channel's water at (x, z), searched near main-line distance nearS; -Infinity beside it. */
  private mainSheetHeight(x: number, z: number, nearS: number, spline: TrackSpline, water: BeatWater): number {
    const bc = CAMERA.beatCourse;
    const q = this.courseSample;
    let best = Infinity;
    let along = nearS;
    for (let s = nearS - bc.searchBack; s <= nearS + bc.searchAhead; s += 6) {
      spline.sampleAt(0, s, 0, q);
      const d = (x - q.cx) * (x - q.cx) + (z - q.cz) * (z - q.cz);
      if (d < best) {
        best = d;
        along = s;
      }
    }
    for (let i = 0; i < 2; i++) {
      spline.sampleAt(0, along, 0, q);
      const flat2 = Math.max(0.25, q.tx * q.tx + q.tz * q.tz);
      along += clamp(((x - q.cx) * q.tx + (z - q.cz) * q.tz) / flat2, -6, 6);
    }
    spline.sampleAt(0, along, 0, q);
    const u = (x - q.cx) * q.rx + (z - q.cz) * q.rz;
    if (Math.abs(u) > q.halfWidth + SKIRT[q.wall] || Math.abs((x - q.cx) * q.tx + (z - q.cz) * q.tz) > 6) return -Infinity;
    return q.cy + clamp(u, -q.halfWidth, q.halfWidth) * q.bankTan + water.beatSwellAt(q.mainS, this.time).h;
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
      // A doorway (BranchDef.doorway) is a hole in this wall for the hull, and so for the lens that follows it: inside
      // the route's footprint, in the window, on the doorway's side, the wall is not there.
      if (spline.hasDoorways && spline.doorwayOpen(s.branch, s.s, sign, p.x, p.y, p.z)) return moved;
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
      if (!me(e) || !this.fovPunch()) return;
      sk.addTrauma(0.12);
    }));
    this.unsubs.push(on('superstart', (e) => {
      // 2 = PERFECT SUPER START: thrown back, then the arm spring snaps the camera in again.
      if (!me(e) || e.value < 2) return;
      const ss = CAMERA.superStart;
      this.sz.v = Math.max(this.sz.v, ss.aftImpulse);
      this.fovPunch(); // its cooldown stops a Boost press right at the launch stacking a second punch
      sk.addTrauma(ss.trauma);
      this.launchKick = 1;
    }));
  }

  /**
   * Elastic snap-punch: an impulse into the FOV spring, scaled so the peak is punchDeg. Pulsing
   * Overdrive must give one punch per ignition, never a stack: ignitions inside the cooldown are
   * ignored and the impulse replaces (does not add to) any velocity left in the spring.
   */
  private fovPunch(): boolean {
    if (this.punchCooldown > 0) return false;
    this.punchCooldown = CAMERA.fov.punchCooldown;
    this.punch.v = Math.max(this.punch.v, CAMERA.fov.punchDeg / PUNCH_PEAK_PER_V);
    return true;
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
