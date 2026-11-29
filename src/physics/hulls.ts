/**
 * 12-probe hydrodynamic hull models (spec 3.3). A model is built once per boat from its catalog spec;
 * every probe has a hull-local position, an effective patch area and coefficients.
 * Hull frame: bow = -Z, starboard = +X, up = +Y, origin at the design waterline amidships.
 */
import { GRAVITY, type BoatSpec, type HullKind } from '../core/types';
import {
  ACCEL_BASE, ACCEL_PER_POINT, CLASS_FEEL, HMAX_FACTOR, VAULT_CLASS_LOFT, aLatFor, type ClassFeel,
} from './tuning';
import { DEG, KT } from './units';

export const PROBE_COUNT = 12;

export const enum Role {
  BOW_KEEL = 0, BOW_STEM = 1, MID_KEEL = 2, CHINE_L = 3, CHINE_R = 4, STEP_L = 5, STEP_R = 6,
  SPONSON_L = 7, SPONSON_R = 8, TRANSOM_L = 9, TRANSOM_C = 10, TRANSOM_R = 11,
}

interface KindParams {
  trimDeg: number; // bow-up planing trim
  lift: number; // share of weight carried by lift at the Overdrive speed ceiling
  draft: number; // design draft multiplier
  centre: number; // buoyancy share multiplier of centreline probes
  sponson: number; // buoyancy share multiplier of sponson probes
  spread: number; // lateral spread multiplier
  sponsonZ: number; // fore/aft station of the sponsons (-1 bow .. +1 stern)
  dragMul: number; // forward drag relative to the standard hull
  bank: number; // command gain so the steady-turn bank angle reaches the class value (fitted)
}

const KINDS: Record<HullKind, KindParams> = {
  deepV: { trimDeg: 5.5, lift: 0.92, draft: 1.0, centre: 1.0, sponson: 0.8, spread: 1.0, sponsonZ: -0.55, dragMul: 1.0, bank: 1.26 },
  cutter: { trimDeg: 5.0, lift: 0.86, draft: 1.15, centre: 1.1, sponson: 0.8, spread: 1.0, sponsonZ: -0.55, dragMul: 1.15, bank: 1.25 },
  sportV: { trimDeg: 6.2, lift: 0.95, draft: 0.9, centre: 1.0, sponson: 0.8, spread: 1.0, sponsonZ: -0.55, dragMul: 0.92, bank: 1.27 },
  canard: { trimDeg: 5.4, lift: 0.95, draft: 0.95, centre: 1.0, sponson: 1.0, spread: 1.0, sponsonZ: -0.7, dragMul: 0.95, bank: 1.14 },
  tunnelCat: { trimDeg: 6.2, lift: 1.0, draft: 0.8, centre: 0.3, sponson: 2.4, spread: 1.15, sponsonZ: -0.4, dragMul: 0.9, bank: 1.34 },
  jetCutter: { trimDeg: 5.4, lift: 0.93, draft: 0.95, centre: 1.0, sponson: 0.9, spread: 1.0, sponsonZ: -0.55, dragMul: 0.92, bank: 1.15 },
  outrigger: { trimDeg: 7.0, lift: 0.97, draft: 0.75, centre: 0.5, sponson: 2.0, spread: 1.4, sponsonZ: -0.72, dragMul: 0.8, bank: 1.26 },
  cyberCat: { trimDeg: 6.0, lift: 0.95, draft: 0.9, centre: 0.3, sponson: 2.2, spread: 1.2, sponsonZ: -0.35, dragMul: 0.95, bank: 1.22 },
  hydrofoil: { trimDeg: 6.4, lift: 1.0, draft: 0.7, centre: 0.8, sponson: 1.0, spread: 1.1, sponsonZ: -0.5, dragMul: 0.75, bank: 1.125 },
};

// x (fraction of beam/2), z (fraction of length/2, -1 = bow), design draft (m), buoyancy share
const BASE: readonly (readonly [number, number, number, number])[] = [
  /* BOW_KEEL  */ [0, -0.78, 0.38, 0.08],
  /* BOW_STEM  */ [0, -0.97, -0.3, 0],
  /* MID_KEEL  */ [0, -0.12, 0.45, 0.12],
  /* CHINE_L   */ [-0.95, -0.35, 0.3, 0.1],
  /* CHINE_R   */ [0.95, -0.35, 0.3, 0.1],
  /* STEP_L    */ [-0.55, 0.3, 0.32, 0.11],
  /* STEP_R    */ [0.55, 0.3, 0.32, 0.11],
  /* SPONSON_L */ [-1.0, -0.55, 0.26, 0.08],
  /* SPONSON_R */ [1.0, -0.55, 0.26, 0.08],
  /* TRANSOM_L */ [-0.8, 0.92, 0.38, 0.07],
  /* TRANSOM_C */ [0, 0.92, 0.38, 0.08],
  /* TRANSOM_R */ [0.8, 0.92, 0.38, 0.07],
];

export interface HullModel {
  readonly kind: HullKind;
  readonly mass: number;
  readonly length: number;
  readonly beam: number;
  readonly inertiaPitch: number; // about hull X
  readonly inertiaYaw: number; // about hull Y
  readonly inertiaRoll: number; // about hull Z
  /** Collision capsule: radius and half the distance between its two end circles. */
  readonly radius: number;
  readonly halfSpan: number;
  readonly lx: Float64Array;
  readonly ly: Float64Array;
  readonly lz: Float64Array;
  readonly draft: Float64Array; // design draft per probe (m); negative = sits above the waterline
  readonly share: Float64Array; // buoyancy share (sums to 1 over wet probes)
  readonly kb: Float64Array; // buoyancy stiffness, N per metre of immersion
  readonly hmax: Float64Array;
  readonly area: Float64Array; // effective patch area, m^2
  readonly lift: Float64Array; // planing lift, N per (m/s)^2
  readonly dragF: Float64Array; // forward drag, N per (m/s)^2
  readonly dragL: Float64Array; // lateral drag, N per (m/s)^2
  readonly mass12: Float64Array; // probe share of the mass (heave damping)
  /** Weights (sum 1) of the probes that must be wet for the drive to bite: steps and transom. */
  readonly sternW: Float64Array;
  readonly trim: number; // rad
  readonly feel: ClassFeel;
  readonly aLat: number;
  readonly accelMax: number; // A: peak thrust acceleration, m/s^2
  readonly baseSpeed: number; // m/s
  readonly overdriveSpeed: number; // m/s
  readonly boostBurn: number; // fuel seconds per second of Overdrive
  readonly bankGain: number; // feed-forward so wide-sponson hulls still reach their class bank angle
  readonly loft: number;
}

export function buildHull(spec: BoatSpec): HullModel {
  const k = KINDS[spec.hull];
  const mass = spec.mass;
  const L2 = spec.length / 2;
  const B2 = spec.beam / 2;
  const lx = new Float64Array(PROBE_COUNT);
  const ly = new Float64Array(PROBE_COUNT);
  const lz = new Float64Array(PROBE_COUNT);
  const draft = new Float64Array(PROBE_COUNT);
  const share = new Float64Array(PROBE_COUNT);
  const kb = new Float64Array(PROBE_COUNT);
  const hmax = new Float64Array(PROBE_COUNT);
  const area = new Float64Array(PROBE_COUNT);
  const lift = new Float64Array(PROBE_COUNT);
  const dragF = new Float64Array(PROBE_COUNT);
  const dragL = new Float64Array(PROBE_COUNT);
  const mass12 = new Float64Array(PROBE_COUNT);
  const sternW = new Float64Array(PROBE_COUNT);

  // Raw shares after hull-kind modifiers.
  let total = 0;
  const raw = new Float64Array(PROBE_COUNT);
  for (let i = 0; i < PROBE_COUNT; i++) {
    const [, , , s] = BASE[i]!;
    let m = 1;
    if (i === Role.BOW_KEEL || i === Role.MID_KEEL || i === Role.TRANSOM_C) m = k.centre;
    else if (i === Role.SPONSON_L || i === Role.SPONSON_R) m = k.sponson;
    raw[i] = s * m;
    total += raw[i]!;
  }
  let zc = 0;
  for (let i = 0; i < PROBE_COUNT; i++) {
    const [xf, zf, d] = BASE[i]!;
    const isSponson = i === Role.SPONSON_L || i === Role.SPONSON_R;
    share[i] = raw[i]! / total;
    lx[i] = xf * B2 * k.spread;
    lz[i] = (isSponson ? k.sponsonZ : zf) * L2;
    draft[i] = d * k.draft;
    zc += share[i]! * lz[i]!;
  }
  // Centre of buoyancy under the centre of mass.
  for (let i = 0; i < PROBE_COUNT; i++) lz[i] = lz[i]! - zc;
  const planform = spec.length * spec.beam * 0.6;
  const baseKt = spec.baseKt * KT;
  const odKt = spec.overdriveKt * KT;
  const weight = mass * GRAVITY;
  // Lift is calibrated so that at the Overdrive ceiling it carries `k.lift` of the weight.
  const liftCoef = (k.lift * weight) / (odKt * odKt);
  // Standard hull drag: ~3.4 m/s^2 of coasting deceleration at base speed.
  const dragTotal = (mass * 3.4 * k.dragMul) / (baseKt * baseKt);
  let sternSum = 0;
  for (let i = 0; i < PROBE_COUNT; i++) {
    ly[i] = -draft[i]!;
    const sh = share[i]!;
    area[i] = Math.max(0.25, sh * planform);
    mass12[i] = mass * Math.max(sh, 0.03);
    if (i === Role.BOW_STEM) {
      // A high probe that only wets in a deep nose-dive and then resists strongly.
      kb[i] = (0.1 * weight) / 0.5;
      hmax[i] = 1.2;
    } else {
      kb[i] = (sh * weight) / draft[i]!;
      hmax[i] = Math.abs(draft[i]!) * HMAX_FACTOR;
    }
    lift[i] = sh * liftCoef;
    dragF[i] = sh * dragTotal;
    dragL[i] = sh * dragTotal * 0.35;
    if (i >= Role.STEP_L && i <= Role.STEP_R) sternW[i] = 1;
    if (i >= Role.TRANSOM_L) sternW[i] = 1;
    sternSum += sternW[i]!;
  }
  for (let i = 0; i < PROBE_COUNT; i++) sternW[i] = sternW[i]! / sternSum;

  const inertiaRoll = mass * ((spec.beam * spec.beam + 2.2) / 12) * 1.6;
  const bankGain = k.bank;
  const feel = CLASS_FEEL[spec.cls];
  const radius = spec.beam * 0.5 + 0.3;
  return {
    kind: spec.hull, mass, length: spec.length, beam: spec.beam,
    inertiaPitch: mass * (spec.length * spec.length / 12) * 1.1,
    inertiaYaw: mass * ((spec.length * spec.length + spec.beam * spec.beam) / 12) * 0.9,
    inertiaRoll,
    radius, halfSpan: Math.max(0, L2 - radius),
    lx, ly, lz, draft, share, kb, hmax, area, lift, dragF, dragL, mass12, sternW,
    trim: k.trimDeg * DEG, feel, aLat: aLatFor(spec.handling, spec.baseKt),
    accelMax: ACCEL_BASE + ACCEL_PER_POINT * spec.accel,
    baseSpeed: baseKt, overdriveSpeed: odKt,
    boostBurn: 1.12 - spec.boostEff * 0.02,
    bankGain,
    loft: VAULT_CLASS_LOFT[spec.cls],
  };
}
