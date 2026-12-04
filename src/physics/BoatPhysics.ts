/**
 * The hull solver: one rigid body per boat driven by 12 hydrodynamic probes (buoyancy, planing lift, anisotropic
 * drag, wave-entry slam) plus the arcade layer (governed thrust, vectored steering, attitude springs, air control).
 * Allocation free. Pure number math; THREE objects are only written through .set()/.copy().
 */
import * as THREE from 'three/webgpu';
import { clamp, saturate, smoothstep } from '../core/math';
import { GRAVITY, createTrackSample, type BoatInput, type TrackSample } from '../core/types';
import { flightGuideTurn } from './FlightGuide';
import type { HullWater } from './HullWater';
import { PROBE_COUNT, Role } from './hulls';
import type { BoatDyn, SimContext } from './internal';
import { updateOverdrive } from './OverdriveSystem';
import { evaluateLanding, updateVault } from './SurgeVaultSystem';
import {
  FLIGHT_GUIDE_TOUCH,
  AIR_AFTERBURNER_THRUST, AIR_DRAG, airFollowPitch, AIR_PITCH_MAX, AIR_PITCH_MIN, AIR_ROLL_MAX, AIR_YAW_RATE,
  ACCEL_LOW_SPEED_FLOOR, ANG_DAMP_PITCH, ANG_DAMP_ROLL, ANG_DAMP_YAW, ATTITUDE_KD, ATTITUDE_KP, BANK_SPEED_HI,
  BANK_SPEED_LO, BRAKE_DECEL, CAVITATION_RPM, HEAVE_ZETA, HUG_MAX_G, HUG_RIDE, HUG_SPEED_HI, HUG_SPEED_LO, LIFT_SATURATE_H, LOW_SPEED_DRAG, TRIM_GAIN, LIMIT_SPRING, OVERDRIVE_ACCEL_MUL,
  OVERFLOW_KICK_MUL, OVERSPEED_DECAY_AIR_KT, OVERSPEED_DECAY_CHUTE_KEEP, OVERSPEED_DECAY_WATER_KT,
  PITCH_LIMIT_DOWN, PITCH_LIMIT_UP, PLANE_SPEED_HI, PLANE_SPEED_LO, RAMP_BIG_AIR_ALIGN_COS, RAMP_BIG_AIR_EDGE,
  RAMP_BIG_AIR_RUNOUT, RAMP_BIG_AIR_SEARCH_STEPS, RAMP_BIG_AIR_SPEED_HI, RAMP_BIG_AIR_SPEED_LO, RAMP_BIG_AIR_THROTTLE,
  RAMP_BIG_AIR_VY_MAX, RAMP_HUG_OFF_HOLD, RAMP_HUG_OFF_RISE, RAMP_PLANAR_MARGIN, RAMP_PLANAR_SLACK, RAMP_VY_KICK, RAMP_VY_MARGIN, REVERSE_MAX, REVERSE_SWITCH, RIGHTING_TIME,
  ROLL_LIMIT, RPM_IDLE, RPM_MAX, SLAM_EVENT_GAP, SLAM_EVENT_MIN, SLAM_K, SLAM_THRESHOLD, SLIP_DRAG_CUT, SLIP_PULL,
  STEER_RATE, THRUST_DEFLECT, THROTTLE_FALL, THROTTLE_RISE, TRIM_FADE_HI, TRIM_FADE_LO, WAKE_JUMP_COOLDOWN,
  WAKE_JUMP_FUEL, WAKE_JUMP_LIFT, WAKE_JUMP_MAX_DEG, WAKE_JUMP_MIN_DEG, WAVE_FILTER_TAU, YAW_MIN_SPEED, YAW_RATE_LOW,
} from './tuning';
import { DEG, KT } from './units';
import { addFuel } from './OverdriveSystem';

const euler = new THREE.Euler();
const SIN_JUMP_MIN = Math.sin(WAKE_JUMP_MIN_DEG * DEG);
const SIN_JUMP_MAX = Math.sin(WAKE_JUMP_MAX_DEG * DEG);
const MAX_SPEED = 170;
const MAX_SPIN = 14;

/** Run before the hull step: refresh basis, track projection, brake/boost/jump edges. */
export function stepBoat(
  ctx: SimContext, water: HullWater, d: BoatDyn, input: BoatInput, dt: number, eventsActive: boolean,
): void {
  const s = d.state;
  const h = d.hull;
  const t = ctx.time;
  const pos = s.position;
  const vel = s.velocity;
  const om = s.angularVelocity;

  s.prevPosition.copy(pos);
  s.prevQuaternion.copy(s.quaternion);
  d.refreshBasis();
  ctx.projector.project(pos.x, pos.y, pos.z, s.cursor, s.sample, !s.isPlayer || s.aiDriven === true,
    s.airborne ? s.velocity : null);
  const q = s.sample;

  // ── Inputs → applied controls ──
  const frozen = s.frozen;
  const tumbling = s.tumble > 0;
  const thrIn = frozen || tumbling ? 0 : input.throttle;
  const dThr = clamp(thrIn - s.throttle, -THROTTLE_FALL * dt, THROTTLE_RISE * dt);
  s.throttle = clamp(s.throttle + dThr, 0, 1);
  const steerIn = frozen || tumbling ? 0 : input.steer;
  s.steer = clamp(s.steer + clamp(steerIn - s.steer, -STEER_RATE * dt, STEER_RATE * dt), -1, 1);

  updateOverdrive(ctx, d, input, dt);
  updateVault(ctx, d, input, dt);

  // ── Water at the hull ──
  water.prepare(d, t, s.stabilityAssist > 0.5, eventsActive);
  water.centreSlope();
  {
    const inv = 1 / Math.sqrt(water.sx * water.sx + 1 + water.sz * water.sz);
    d.waterNx = water.sx * inv;
    d.waterNy = inv;
    d.waterNz = water.sz * inv;
    d.waterY = q.y + water.centreYDyn;
  }

  // ── Probe loop ──
  const vx = vel.x, vy = vel.y, vz = vel.z;
  const wx = om.x, wy = om.y, wz = om.z;
  const flx = q.flowX, flz = q.flowZ;
  const mass = h.mass;
  const weight = mass * GRAVITY;
  const filterA = 1 - Math.exp(-dt / WAVE_FILTER_TAU);
  const damp = d.spec.waveDamping;
  const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = d;
  const dip = d.vaultDip;
  const diveBow = d.diveKick;

  let Fx = 0, Fy = 0, Fz = 0;
  let Tx = 0, Ty = 0, Tz = 0;
  let wetShare = 0; // weighted share of wet probes
  let sternSum = 0;
  let wetCount = 0;
  let dragLong = 0;
  let slamJ = 0, slamX = 0, slamY = 0, slamZ = 0;
  let rampContact = false;
  let rampRise = 0; // m/s at which the ramp surface under the hull rises at the current horizontal velocity
  let rampGx = 0, rampGz = 0, rampIndex = -1; // slope vector and index of the ramp that rise belongs to

  for (let i = 0; i < PROBE_COUNT; i++) {
    const lx = h.lx[i]!;
    const ly = h.ly[i]!;
    const lz = h.lz[i]!;
    const ox = rx * lx + ux * ly - fx * lz;
    const oy = ry * lx + uy * ly - fy * lz;
    const oz = rz * lx + uz * ly - fz * lz;
    const Px = pos.x + ox;
    const Py = pos.y + oy;
    const Pz = pos.z + oz;

    water.probe(Px, Py, Pz, t);
    // Wave damping: pass the slow part of the chop, scale the rest.
    let filt = d.filterReady ? d.probeFilt[i]! : water.yDyn;
    filt += (water.yDyn - filt) * filterA;
    d.probeFilt[i] = filt;
    let yW = water.yBase + filt + (1 - damp) * (water.yDyn - filt);
    let sx = water.sx;
    let sz = water.sz;
    let onRamp = false;
    if (water.yRamp > yW) {
      yW = water.yRamp;
      sx = water.rampSx;
      sz = water.rampSz;
      onRamp = true;
    }
    const hi = yW - Py;
    const wasWet = d.probeWet[i] === 1;
    const sh = h.share[i]!;

    let Fpx = 0, Fpy = 0, Fpz = 0;
    if (hi > 0) {
      d.probeH[i] = hi;
      d.probeWet[i] = 1;
      wetCount++;
      wetShare += sh;
      sternSum += h.sternW[i]! * (hi >= 0.05 ? 1 : hi * 20);
      const nl = 1 / Math.sqrt(sx * sx + 1 + sz * sz);
      const nx = sx * nl, ny = nl, nz = sz * nl;
      // velocity of the probe relative to the water
      const vpx = vx + (wy * oz - wz * oy) - flx;
      const vpy = vy + (wz * ox - wx * oz);
      const vpz = vz + (wx * oy - wy * ox) - flz;
      const speed = Math.sqrt(vpx * vpx + vpy * vpy + vpz * vpz);
      const vn = vpx * nx + vpy * ny + vpz * nz;
      const vf = vpx * fx + vpy * fy + vpz * fz;
      const vr = vpx * rx + vpy * ry + vpz * rz;
      const m12 = h.mass12[i]!;

      if (onRamp) {
        // sx/sz are the ramp's own slope here: the surface rises by -(sx dx + sz dz) as the hull moves.
        const rise = -(sx * vx + sz * vz);
        if (!rampContact || rise > rampRise) {
          rampRise = rise;
          rampGx = sx;
          rampGz = sz;
          rampIndex = water.rampHit;
        }
        rampContact = true;
        // The ramp is a firm surface: water-like support plus a stiff spring against deep penetration.
        const kr = m12 * 900;
        const pen = Math.max(0, hi - 1.15 * Math.abs(h.draft[i]!));
        let Fn = h.kb[i]! * Math.min(hi, h.hmax[i]!) + kr * pen - 2 * 0.7 * Math.sqrt((h.kb[i]! + kr) * m12) * vn;
        if (Fn < 0) Fn = 0;
        Fpx = nx * Fn;
        Fpy = ny * Fn;
        Fpz = nz * Fn;
        const fd = h.dragF[i]! * 0.5 * vf * speed;
        Fpx -= fx * fd;
        Fpy -= fy * fd;
        Fpz -= fz * fd;
        if (vf > 0) dragLong += fd;
        const fl = h.dragL[i]! * vr * speed;
        Fpx -= rx * fl;
        Fpy -= ry * fl;
        Fpz -= rz * fl;
      } else {
        const hc = Math.min(hi, h.hmax[i]!);
        const Fb = h.kb[i]! * hc;
        const planing = smoothstep(PLANE_SPEED_LO, PLANE_SPEED_HI, speed);
        const wetF = smoothstep(0, LIFT_SATURATE_H, hi);
        const vfp = vf > 0 ? vf : 0;
        const liftTerm = h.lift[i]! * vfp * vfp * planing;
        const Fl = liftTerm * wetF;
        const kEff = h.kb[i]! + (1.5 * liftTerm) / LIFT_SATURATE_H;
        // Water resists a hull driven into it, but lets go of one that is leaving it (vault, ramp, crest).
        const c = 2 * HEAVE_ZETA * Math.sqrt(kEff * m12) * (vn < 0 ? 1 : 0.12);
        // The damping acts straight up/down so that heave in waves cannot rectify into a horizontal push.
        let Fvert = Fb + ny * Fl - c * vn;
        if (Fvert < 0) Fvert = 0; // the water cannot pull the hull down
        Fpx = nx * Fl;
        Fpy = Fvert;
        Fpz = nz * Fl;
        // anisotropic drag: low along the keel, high across it
        const wetD = hi >= 0.15 ? 1 : hi / 0.15;
        // quadratic drag plus a viscous term that gives the hull its heavy, planted feel below planing speed
        const visc = m12 * LOW_SPEED_DRAG * (1 - smoothstep(0, 22, speed));
        const fd = (h.dragF[i]! * speed + visc) * vf * wetD;
        Fpx -= fx * fd;
        Fpy -= fy * fd;
        Fpz -= fz * fd;
        if (vf > 0) dragLong += fd;
        const fl = (h.dragL[i]! * speed + visc) * vr * wetD;
        Fpx -= rx * fl;
        Fpy -= ry * fl;
        Fpz -= rz * fl;
        // wave-entry slam
        if (!wasWet) {
          const down = -vn;
          if (down > SLAM_THRESHOLD) {
            let J = SLAM_K * (mass / 2300) * h.area[i]! * Math.pow(down, 1.6);
            const cap = m12 * down * 0.9;
            if (J > cap) J = cap;
            Fpx += (nx * J) / dt;
            Fpy += (ny * J) / dt;
            Fpz += (nz * J) / dt;
            slamJ += J;
            slamX += Px * J;
            slamY += Py * J;
            slamZ += Pz * J;
          }
        }
      }
    } else {
      d.probeH[i] = hi;
      d.probeWet[i] = 0;
    }

    // Vault anticipation: the stern (and for a Dive-Vault the bow) is driven into the water.
    if (dip > 0) {
      let fdown = dip * 0.9 * weight * h.sternW[i]!;
      if (diveBow > 0 && (i === Role.BOW_KEEL || i === Role.MID_KEEL)) fdown += dip * 0.5 * weight * 0.5;
      Fpy -= fdown;
    }

    Fx += Fpx;
    Fy += Fpy;
    Fz += Fpz;
    Tx += oy * Fpz - oz * Fpy;
    Ty += oz * Fpx - ox * Fpz;
    Tz += ox * Fpy - oy * Fpx;
  }

  d.filterReady = true;

  // ── Contact bookkeeping, flight and landing ──
  s.immersion = wetShare > 1 ? 1 : wetShare;
  d.sternWet = sternSum > 1 ? 1 : sternSum;
  // Drive bite: any real contact keeps the jet fed; it only fades out slowly once the hull has really left the
  // water ("drops smoothly to zero"), so skipping across chop does not cost speed.
  const wetTarget = smoothstep(0, 0.25, Math.max(sternSum, wetShare * 0.8));
  d.wetT += (wetTarget - d.wetT) * (1 - Math.exp(-dt * (wetTarget > d.wetT ? 30 : 1.6)));
  if (d.noHug && !d.inFlight) {
    d.noHugT -= dt;
    if (d.noHugT <= 0) d.noHug = false;
  }
  if (wetCount === 0) d.flightTicks++;
  else d.flightTicks = 0;
  if (!d.inFlight) {
    if (d.flightTicks >= 2) {
      d.inFlight = true;
      s.airTime = 0;
      d.flightStartX = pos.x;
      d.flightStartZ = pos.z;
      d.flightMaxClear = 0;
      if (vy > 3.5) {
        ctx.ev.x = pos.x; ctx.ev.y = pos.y; ctx.ev.z = pos.z;
        ctx.bus.emit('launch', d.id, vy, ctx.ev);
      }
    }
  } else if (wetCount > 0) {
    d.inFlight = false;
    d.noHug = false;
    evaluateLanding(ctx, d);
    s.airTime = 0;
  } else {
    s.airTime += dt;
    const clear = pos.y - d.waterY;
    if (clear > d.flightMaxClear) d.flightMaxClear = clear;
  }
  if (d.inFlight) d.preImpactVy = vy;
  // A ramp jump is over once the hull has stayed down for a moment: a touch on the edge of a deck is not the end of it.
  if (d.rampFrom >= 0) {
    if (d.inFlight || d.noHug) d.rampWetT = 0;
    else if ((d.rampWetT += dt) > FLIGHT_GUIDE_TOUCH) d.rampFrom = -1;
  }
  // Stern-out-of-water hysteresis for the public airborne flag.
  if (sternSum < 0.12) d.sternDry = true;
  else if (sternSum > 0.35) d.sternDry = false;
  s.airborne = d.inFlight || (d.sternDry && s.immersion < 0.5);
  const airFrac = 1 - d.wetT;

  // ── Longitudinal drive ──
  const rvx = vx - flx;
  const rvz = vz - flz;
  const speedRel = Math.sqrt(rvx * rvx + vy * vy + rvz * rvz);
  const vrelF = rvx * fx + vy * fy + rvz * fz;
  const hSpeed = Math.sqrt(vx * vx + vz * vz);

  let thr = s.overdrive ? 1 : s.throttle;
  if (frozen) thr = 0;
  const brake = frozen || tumbling ? 0 : input.brake;
  thr *= 1 - brake;
  const thrustFactor = s.overdrive ? AIR_AFTERBURNER_THRUST + (1 - AIR_AFTERBURNER_THRUST) * d.wetT : d.wetT;
  const baseCeil = s.overdrive ? h.overdriveSpeed : h.baseSpeed;
  const ceil = Math.max(0.5 * h.baseSpeed, baseCeil + s.slipstream * SLIP_PULL + s.rubberBandKt * KT);
  d.ceil = ceil;
  d.thrApplied = thr;

  // aerodynamic drag when the hull is out of the water
  let airDrag = 0;
  if (airFrac > 0.02) {
    airDrag = mass * AIR_DRAG * speedRel * speedRel * airFrac;
    if (speedRel > 0.01) {
      const k = airDrag / speedRel;
      Fx -= rvx * k;
      Fy -= vy * k;
      Fz -= rvz * k;
    }
    dragLong += airDrag;
  }

  const x = vrelF / ceil;
  let Fe = 0; // engine force along the hull axis (deflected by steering)
  let Fo = 0; // other longitudinal forces (overspeed decay, brake, reverse)
  if (x < 1) {
    const taper = x > 0 ? 1 - x * x : 1;
    const odMul = s.overdrive ? 1 + (OVERDRIVE_ACCEL_MUL - 1) * saturate(s.morph) : 1;
    const kick = s.accelKick > 0 ? OVERFLOW_KICK_MUL : 1;
    const slipMul = 1 + SLIP_DRAG_CUT * s.slipstream;
    const low = ACCEL_LOW_SPEED_FLOOR + (1 - ACCEL_LOW_SPEED_FLOOR) * smoothstep(0, 25, speedRel);
    const A = h.accelMax * odMul * kick * slipMul * low;
    Fe = thrustFactor * thr * (mass * A * taper + dragLong);
  } else {
    // Overspeed: coast down along the decay curve, independent of throttle.
    const ex = vrelF - ceil;
    const rateKt = OVERSPEED_DECAY_AIR_KT + (OVERSPEED_DECAY_WATER_KT - OVERSPEED_DECAY_AIR_KT) * d.wetT;
    const chute = 1 - (1 - OVERSPEED_DECAY_CHUTE_KEEP) * saturate(q.slope) * d.wetT;
    Fo = dragLong - mass * rateKt * KT * chute * smoothstep(0, 1.5, ex);
  }

  const wetS = Math.max(smoothstep(0.1, 0.55, Math.max(s.immersion, d.sternWet)), d.wetT * 0.85);
  if (brake > 0.04) {
    if (vrelF > REVERSE_SWITCH) {
      Fo -= mass * BRAKE_DECEL * brake * wetS;
    } else {
      const target = -REVERSE_MAX * brake;
      Fo += mass * clamp((target - vrelF) * 3, -14, 14) * wetS;
    }
  }

  // Apply the drive at the transom; steering deflects the thrust vector.
  {
    const steerEff = s.steer * wetS;
    const sinD = Math.sin(THRUST_DEFLECT * steerEff);
    const Fl = -sinD * Fe;
    const ax = fx * (Fe + Fo) + rx * Fl;
    const ay = fy * (Fe + Fo) + ry * Fl;
    const az = fz * (Fe + Fo) + rz * Fl;
    Fx += ax;
    Fy += ay;
    Fz += az;
    const sb = 0.46 * h.length;
    const ox = -fx * sb - ux * 0.25;
    const oy = -fy * sb - uy * 0.25;
    const oz = -fz * sb - uz * 0.25;
    Tx += oy * az - oz * ay;
    Ty += oz * ax - ox * az;
    Tz += ox * ay - oy * ax;
  }

  // ── Arcade surface hugging: a hull that rises above its ride height over a crest is pulled back onto the
  // water by a spring (class dependent: Novice sticks, Expert skips). Not applied during a vault flight; ramp
  // launches escape it through the vertical-speed and clearance fades. ──
  if (h.feel.hug > 0 && !tumbling && !d.noHug && d.vaultPhase === 0 && speedRel > HUG_SPEED_LO) {
    const dev = pos.y - d.waterY - HUG_RIDE;
    if (dev > 0) {
      const fhl = Math.sqrt(fx * fx + fz * fz) || 1;
      const slopeF = -(d.waterNx * fx + d.waterNz * fz) / fhl / (d.waterNy || 1);
      const vyRel = vy - slopeF * hSpeed;
      const fade = (1 - smoothstep(2.5, 5.0, dev)) * (1 - smoothstep(2.5, 5.5, vyRel)) *
        smoothstep(HUG_SPEED_LO, HUG_SPEED_HI, speedRel);
      const kk = h.feel.hug * (1 + s.stabilityAssist);
      // never accelerate a hull that is already dropping onto the water
      let a = (kk * dev * smoothstep(-2, 0, vyRel) + 1.4 * Math.sqrt(kk) * (vyRel > 0 ? vyRel : 0)) * fade;
      if (a > HUG_MAX_G * GRAVITY) a = HUG_MAX_G * GRAVITY;
      Fy -= mass * a;
    }
  }

  // ── Lateral grip (chine bite) ──
  {
    const vlat = rvx * rx + vy * ry + rvz * rz;
    const aCap = h.aLat * h.feel.gripCap;
    const a = clamp(h.feel.grip * vlat, -aCap, aCap) * wetS;
    Fx -= mass * a * rx;
    Fy -= mass * a * ry;
    Fz -= mass * a * rz;
  }

  // ── Torques in hull axes: pitch about starboard, yaw about up, roll about the stern axis ──
  const wP = wx * rx + wy * ry + wz * rz;
  const wY = wx * ux + wy * uy + wz * uz;
  const wR = -(wx * fx + wy * fy + wz * fz);
  let Tbp = 0;
  let Tby = 0;
  let Tbr = 0;
  const Ip = h.inertiaPitch;
  const Iy = h.inertiaYaw;
  const Ir = h.inertiaRoll;
  const nrx = d.waterNx, nry = d.waterNy, nrz = d.waterNz;
  const nU = nrx * ux + nry * uy + nrz * uz;
  const nR = nrx * rx + nry * ry + nrz * rz;
  const nB = -(nrx * fx + nry * fy + nrz * fz);
  const dPitch = Math.atan2(nB, nU); // pitch needed to put the hull on the surface
  const dRoll = -Math.atan2(nR, nU);

  if (s.tumble <= 0) {
    const wetA = smoothstep(0.12, 0.6, Math.max(s.immersion, d.sternWet * 0.7));
    const righting = d.righting > 0 ? 1 : 0;
    const rt = righting ? 1 : 0;
    // Distant AI boats (stabilityAssist) get a stiffer attitude controller instead of a full-fidelity sea.
    const assist = 1 + 0.8 * s.stabilityAssist;
    const gain = ATTITUDE_KP * (1 + 0.8 * rt) * assist;
    const kd = ATTITUDE_KD * (1 + 0.4 * rt) * assist;
    const aw = Math.max(wetA, rt);
    // planing trim and banking
    const trim = h.trim * TRIM_GAIN * smoothstep(TRIM_FADE_LO, TRIM_FADE_HI, speedRel);
    const bank = -s.steer * d.spec.maxBankDeg * DEG * h.bankGain * smoothstep(BANK_SPEED_LO, BANK_SPEED_HI, speedRel);
    const errP = dPitch + trim * (1 - rt);
    const errR = dRoll + bank * (1 - rt);
    Tbp += Ip * (gain * errP - kd * wP) * aw;
    Tbr += Ir * (gain * errR - kd * wR) * aw;

    // Yaw: speed-sensitive yaw-rate controller.
    const yawMax = Math.min(YAW_RATE_LOW, h.aLat / Math.max(speedRel, YAW_MIN_SPEED));
    const authority = (0.3 + 0.7 * smoothstep(0, 10, speedRel)) * wetS;
    const target = -s.steer * yawMax;
    const aYaw = clamp(h.feel.yawAuthority * (target - wY), -18, 18) * authority;
    Tby += Iy * aYaw;

    // Air control (aero flaps).
    const airA = 1 - wetA;
    if (airA > 0.01) {
      const hs = hSpeed > 1 ? hSpeed : 1;
      const path = Math.atan2(vy, hs);
      const pin = input.pitch;
      const pitchTarget = clamp(
        airFollowPitch(path, ctx.layout.rampLaunch === 'planar') + (pin >= 0 ? pin * AIR_PITCH_MAX : -pin * AIR_PITCH_MIN),
        AIR_PITCH_MIN, AIR_PITCH_MAX,
      );
      Tbp += Ip * (36 * (pitchTarget - s.pitch) - 10.8 * wP) * airA;
      Tbr += Ir * (30 * (-s.steer * AIR_ROLL_MAX - s.roll) - 8 * wR) * airA;
      Tby += Iy * 7 * (-s.steer * AIR_YAW_RATE - wY) * airA;
    }

    // Soft limits [3.4]
    if (s.pitch > PITCH_LIMIT_UP) Tbp -= Ip * LIMIT_SPRING * (s.pitch - PITCH_LIMIT_UP);
    else if (s.pitch < PITCH_LIMIT_DOWN) Tbp += Ip * LIMIT_SPRING * (PITCH_LIMIT_DOWN - s.pitch);
    if (s.roll > ROLL_LIMIT) Tbr -= Ir * LIMIT_SPRING * (s.roll - ROLL_LIMIT);
    else if (s.roll < -ROLL_LIMIT) Tbr += Ir * LIMIT_SPRING * (-ROLL_LIMIT - s.roll);
    if (d.righting > 0) {
      // Rapid self-righting also swings the bow back toward the direction of travel.
      let aY2 = -5 * wY;
      if (hSpeed > 5) aY2 += 16 * clamp(Math.atan2(fz * vx - fx * vz, fx * vx + fz * vz), -1.6, 1.6);
      Tby += Iy * aY2;
    }
  }
  // Angular damping (always on).
  Tbp -= Ip * ANG_DAMP_PITCH * wP;
  Tbr -= Ir * ANG_DAMP_ROLL * wR;
  Tby -= Iy * ANG_DAMP_YAW * wY;

  // ── Slam bookkeeping ──
  if (slamJ > 0) {
    const e = saturate(slamJ / (mass * 6));
    if (e > s.slamEnergy) s.slamEnergy = e;
    if (e >= SLAM_EVENT_MIN && d.slamGap <= 0) {
      d.slamGap = SLAM_EVENT_GAP;
      ctx.ev.x = slamX / slamJ;
      ctx.ev.y = slamY / slamJ;
      ctx.ev.z = slamZ / slamJ;
      ctx.bus.emit('slam', d.id, e, ctx.ev);
    }
  }
  if (d.slamGap > 0) d.slamGap -= dt;
  s.slamEnergy *= Math.exp(-dt * 3.5);

  // ── Wake jump: cutting obliquely up the outer ridge of a rival's wake ──
  if (d.wakeJumpCooldown > 0) d.wakeJumpCooldown -= dt;
  else if (!s.airborne && water.wakeH > 0.22 && hSpeed > 25 && s.tumble <= 0) {
    const gx = water.wgx;
    const gz = water.wgz;
    const gm = Math.sqrt(gx * gx + gz * gz);
    if (gm > 0.05) {
      const fh = Math.sqrt(fx * fx + fz * fz) || 1;
      const along = (fx * gx + fz * gz) / (fh * gm); // > 0 while climbing the ridge
      if (along > SIN_JUMP_MIN && along < SIN_JUMP_MAX) {
        d.wakeJumpCooldown = WAKE_JUMP_COOLDOWN;
        vel.y += WAKE_JUMP_LIFT;
        addFuel(d, WAKE_JUMP_FUEL, false);
        ctx.ev.x = pos.x; ctx.ev.y = pos.y; ctx.ev.z = pos.z;
        ctx.bus.emit('wakejump', d.id, 0, ctx.ev);
      }
    }
  }

  // ── Integrate ──
  const invM = 1 / mass;
  const extX = d.extAx;
  const extY = d.extAy;
  const extZ = d.extAz;
  d.extAx = 0;
  d.extAy = 0;
  d.extAz = 0;
  let nvx = vel.x + (Fx * invM + extX) * dt;
  let nvy = vel.y + (Fy * invM - GRAVITY + extY) * dt;
  let nvz = vel.z + (Fz * invM + extZ) * dt;
  if (rampContact) {
    if (ctx.layout.rampLaunch === 'planar') {
      // A 'planar' deck is continuous at the foot (HullWater), so nothing here has to hold the hull down: the speed and
      // the slope make the launch, for the player and for rivals. The surface hug must not pull a ramp hop back down
      // either: while the hull climbs a deck it stays off until the next landing.
      if (rampRise > RAMP_HUG_OFF_RISE) {
        d.noHug = true;
        d.noHugT = RAMP_HUG_OFF_HOLD;
        d.rampFrom = rampIndex;
      }
      // What is left is the anti-penetration spring of a fast hull that dug into a steep face: held to the face's own rise.
      const planarLimit = Math.max(RAMP_PLANAR_MARGIN * rampRise + RAMP_PLANAR_SLACK, vel.y);
      if (nvy > planarLimit) nvy = planarLimit;
    } else {
      // A ramp launches the hull, but the deck spring may not catapult it (see RAMP_VY_MARGIN); the player's fast,
      // straight run at one may still throw it high (see RAMP_BIG_AIR_SPEED_LO).
      // Single ramps of a legacy course may be let off the surface hug, as every planar deck is (RampDef.hugOff).
      if (rampRise > RAMP_HUG_OFF_RISE && water.hugOff(rampIndex)) {
        d.noHug = true;
        d.noHugT = RAMP_HUG_OFF_HOLD;
      }
      let limit = Math.max(RAMP_VY_MARGIN * rampRise, RAMP_VY_KICK, vel.y);
      if (nvy > limit) {
        limit = bigAirLimit(ctx, water, d, rampIndex, rampGx, rampGz, rampRise, limit, nvx, nvy, nvz);
      }
      if (nvy > limit) nvy = limit;
    }
    // Driving up the face, a climb already under way is not lost again before the lip.
    if (rampRise > 0) {
      const held = Math.min(vel.y, rampRise);
      if (nvy < held) nvy = held;
    }
    d.launchCeil = water.launchMaxVy(rampIndex);
  } else if (wetCount > 0) {
    d.launchCeil = Infinity;
  }
  // A deck with a ceiling of its own keeps it for the whole flight (a raised nose and the afterburner would climb past
  // it in the air); upward speed the hull already has is never taken away.
  if (d.launchCeil !== Infinity) {
    const ceiling = Math.max(d.launchCeil, vel.y);
    if (nvy > ceiling) nvy = ceiling;
  }
  if (frozen) {
    nvx = 0;
    nvz = 0;
  }
  // The flight guide of a 'planar' course turns a ramp flight that would meet a wall (never a legacy course: rampFrom is
  // only ever set on a planar one).
  let turn = 0;
  if (d.rampFrom >= 0 && d.inFlight && !tumbling && !frozen) {
    turn = flightGuideTurn(ctx, d, nvx, nvy, nvz, dt);
    if (turn !== 0) {
      const c = Math.cos(turn), sn = Math.sin(turn);
      const tx = nvx * c + nvz * sn;
      nvz = nvz * c - nvx * sn;
      nvx = tx;
    }
  }
  const sp2 = nvx * nvx + nvy * nvy + nvz * nvz;
  if (sp2 > MAX_SPEED * MAX_SPEED) {
    const k = MAX_SPEED / Math.sqrt(sp2);
    nvx *= k;
    nvy *= k;
    nvz *= k;
  }
  vel.set(nvx, nvy, nvz);
  pos.x += nvx * dt;
  pos.y += nvy * dt;
  pos.z += nvz * dt;

  const aP = (Tx * rx + Ty * ry + Tz * rz + Tbp) / Ip;
  const aY = (Tx * ux + Ty * uy + Tz * uz + Tby) / Iy;
  const aR = (-(Tx * fx + Ty * fy + Tz * fz) + Tbr) / Ir;
  let nwx = wx + (rx * aP + ux * aY - fx * aR) * dt;
  let nwy = wy + (ry * aP + uy * aY - fy * aR) * dt;
  let nwz = wz + (rz * aP + uz * aY - fz * aR) * dt;
  const ws2 = nwx * nwx + nwy * nwy + nwz * nwz;
  if (ws2 > MAX_SPIN * MAX_SPIN) {
    const k = MAX_SPIN / Math.sqrt(ws2);
    nwx *= k;
    nwy *= k;
    nwz *= k;
  }
  if (frozen) {
    nwx *= 0.9;
    nwy *= 0.9;
    nwz *= 0.9;
  }
  om.set(nwx, nwy, nwz);
  const qq = s.quaternion;
  const hdt = 0.5 * dt;
  const qx = qq.x, qy = qq.y, qz = qq.z, qw = qq.w;
  let ox = qx + hdt * (nwx * qw + nwy * qz - nwz * qy);
  let oy = qy + hdt * (nwy * qw + nwz * qx - nwx * qz);
  let oz = qz + hdt * (nwz * qw + nwx * qy - nwy * qx);
  let ow = qw + hdt * (-nwx * qx - nwy * qy - nwz * qz);
  const ql = 1 / Math.sqrt(ox * ox + oy * oy + oz * oz + ow * ow);
  ox *= ql; oy *= ql; oz *= ql; ow *= ql;
  if (turn !== 0) {
    // the guide turns the heading with the velocity, about the world's vertical
    const cy = Math.cos(0.5 * turn), sy = Math.sin(0.5 * turn);
    qq.set(cy * ox + sy * oz, cy * oy + sy * ow, cy * oz - sy * ox, cy * ow - sy * oy);
    const c = Math.cos(turn), sn = Math.sin(turn);
    om.set(nwx * c + nwz * sn, nwy, nwz * c - nwx * sn);
  } else qq.set(ox, oy, oz, ow);

  // Tumble and self-righting timers.
  if (s.tumble > 0) {
    s.tumble -= dt;
    if (s.tumble <= 0) {
      s.tumble = 0;
      d.righting = RIGHTING_TIME;
    }
  } else if (d.righting > 0) {
    d.righting -= dt;
  }
}

/**
 * The player's big air (see RAMP_BIG_AIR_SPEED_LO): this tick's launch ceiling, `limit` or higher. (gx, gz) is the
 * slope vector of the ramp under the hull and `rise` the rate its face rises, both as the probe loop found them;
 * (vx, vy, vz) is the velocity the hull forces ask for. d.state.velocity is still the one the tick started with.
 */
function bigAirLimit(
  ctx: SimContext, water: HullWater, d: BoatDyn, ramp: number, gx: number, gz: number, rise: number, limit: number,
  vx: number, vy: number, vz: number,
): number {
  const s = d.state;
  if (!s.isPlayer || s.tumble > 0 || ctx.water.beatSwellField !== null) return limit;
  if (!s.overdrive && s.throttle < RAMP_BIG_AIR_THROTTLE) return limit;
  const slope = Math.sqrt(gx * gx + gz * gz);
  if (slope < 1e-3) return limit;
  const along = rise / slope; // m/s of travel up the ramp's axis
  const share = smoothstep(RAMP_BIG_AIR_SPEED_LO * KT, RAMP_BIG_AIR_SPEED_HI * KT, along);
  const top = limit + (RAMP_BIG_AIR_VY_MAX - limit) * share;
  if (!(top > limit)) return limit;
  const travel = Math.hypot(s.velocity.x, s.velocity.z);
  const bow = -(gx * d.fx + gz * d.fz) / (slope * (Math.hypot(d.fx, d.fz) || 1));
  if (along < RAMP_BIG_AIR_ALIGN_COS * travel || bow < RAMP_BIG_AIR_ALIGN_COS) return limit;
  if (!water.overRampWidth(ramp, s.position.x, s.position.z)) return limit;

  let tooHigh = Math.min(vy, top);
  if (landsOnCourse(ctx, d, vx, tooHigh, vz)) return top;
  let onCourse = limit;
  for (let i = 0; i < RAMP_BIG_AIR_SEARCH_STEPS; i++) {
    const mid = 0.5 * (onCourse + tooHigh);
    if (landsOnCourse(ctx, d, vx, mid, vz)) onCourse = mid;
    else tooHigh = mid;
  }
  return onCourse;
}

const landing = createTrackSample();

const insideChannel = (q: TrackSample, x: number, z: number): boolean =>
  Math.hypot(x - q.cx, z - q.cz) <= q.halfWidth + RAMP_BIG_AIR_EDGE;

/** Whether the arc from here at (vx, vy, vz) comes down on the course and leaves room to turn. */
function landsOnCourse(ctx: SimContext, d: BoatDyn, vx: number, vy: number, vz: number): boolean {
  const s = d.state;
  const p = s.position;
  // air drag shortens the arc; Overdrive's air thrust makes up for it
  const drag = s.overdrive ? 0 : 0.5 * AIR_DRAG * Math.hypot(vx, vz);
  let surface = s.sample.y;
  let x = p.x;
  let z = p.z;
  // two passes: the second uses the height of the course where the first one came down
  for (let pass = 0; pass < 2; pass++) {
    const t = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * GRAVITY * (p.y - surface)))) / GRAVITY;
    const reach = t * (1 - drag * t);
    x = p.x + vx * reach;
    z = p.z + vz * reach;
    surface = ctx.projector.project(x, surface, z, null, landing).y;
  }
  if (!insideChannel(landing, x, z)) return false;
  x += vx * RAMP_BIG_AIR_RUNOUT;
  z += vz * RAMP_BIG_AIR_RUNOUT;
  return insideChannel(ctx.projector.project(x, surface, z, null, landing), x, z);
}

/** After the world systems ran: derived state, engine model, wake stamping. */
export function finalizeBoat(ctx: SimContext, d: BoatDyn, dt: number): void {
  const s = d.state;
  d.refreshBasis();
  euler.setFromQuaternion(s.quaternion, 'YXZ');
  s.yaw = euler.y;
  s.pitch = euler.x;
  s.roll = euler.z;
  const v = s.velocity;
  s.speed = Math.sqrt(v.x * v.x + v.z * v.z);
  s.forwardSpeed = v.x * d.fx + v.y * d.fy + v.z * d.fz;
  s.overspeed = s.speed > d.hull.baseSpeed * 1.01;
  if (s.wallContact > 0) s.wallContact = Math.max(0, s.wallContact - dt);

  // Engine rpm: tracks speed, spikes when the propeller unloads in the air (cavitation flare).
  const ceil = d.ceil > 1 ? d.ceil : d.hull.baseSpeed;
  let load = clamp(s.forwardSpeed / ceil, 0, 1.25);
  load += (1 - d.wetT) * Math.max(0, 0.85 - load); // an unloaded engine revs freely
  const thr = d.thrApplied;
  let target = RPM_IDLE + (RPM_MAX - CAVITATION_RPM - RPM_IDLE) * clamp(0.14 + 0.86 * Math.pow(load, 0.85) * (0.4 + 0.6 * thr) + 0.12 * thr, 0, 1);
  if (thr > 0.05 || s.overdrive) target += (1 - d.wetT) * CAVITATION_RPM;
  target = Math.min(RPM_MAX, target);
  s.rpm += (target - s.rpm) * (1 - Math.exp(-dt * 11));

  const wetTarget = saturate(
    s.immersion * 0.85 * smoothstep(8, 45, s.speed) + s.slamEnergy * 0.7 + 0.1,
  ) * (s.airborne ? 0.5 : 1);
  s.wetness += (wetTarget - s.wetness) * (1 - Math.exp(-dt * (wetTarget > s.wetness ? 6 : 0.9)));

  // Stamp the Kelvin wake.
  if (!s.airborne && s.speed > 6 && !s.frozen) {
    const hl = Math.sqrt(d.fx * d.fx + d.fz * d.fz) || 1;
    const strength = clamp(d.hull.mass / 2300, 0.7, 1.45) * (s.overdrive ? 1.15 : 1);
    ctx.water.recordWake(
      d.id, s.position.x, d.waterY, s.position.z, d.fx / hl, d.fz / hl, s.speed, d.spec.beam, strength, ctx.time,
    );
  }
}
