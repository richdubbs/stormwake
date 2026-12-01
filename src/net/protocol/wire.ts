/**
 * Binary race data: STATE and FX packets, little-endian. A 4 byte header (u8 type, u8 count, u16 raceId) is followed
 * by `count` fixed-size records. Nothing here allocates: the callers own every view, record and event.
 *
 * Encoders clamp, so whatever they write can be decoded (an FX kind that does not exist is the one exception: it is
 * written as invalid rather than turned into another effect). Decoders treat the bytes as hostile: they return false
 * for anything out of range, never throw, and leave `out` untouched when they do. The exception is an effect's two
 * numbers, which are also clamped to what that kind of effect can mean (FX_LIMITS).
 * `i` is a record index; the views must start at the header.
 */
import type { GameEventType } from '../../core/EventBus';
import type { BoatState } from '../../core/types';
import { FX_BYTES, FX_MAX, HEADER_BYTES, SLOTS, STATE_BYTES } from './constants';

/** Indices into a record of REC.LEN doubles. Values are in physical units. */
export const REC = {
  SLOT: 0, FLAGS: 1, TELEPORT: 2, BRANCH: 3, TICK: 4, X: 5, Y: 6, Z: 7, S: 8, QX: 9, QY: 10, QZ: 11, QW: 12,
  VX: 13, VY: 14, VZ: 15, WX: 16, WY: 17, WZ: 18, DIST: 19, RPM: 20, STEER: 21, THROTTLE: 22, MORPH: 23,
  IMMERSION: 24, SLAM: 25, WETNESS: 26, FUEL: 27, HYPER: 28, LAP: 29, SLIP: 30, LEN: 31,
} as const;

export const FLAG = {
  FROZEN: 1, AIRBORNE: 2, OVERDRIVE: 4, AEGIS: 8, FINISHED: 16, TUMBLING: 32, AWAY: 64,
} as const;

export const MSG = { STATE: 1, FX: 2 } as const;

export const FX_KINDS = [
  'slam', 'launch', 'land', 'vault', 'overdrive:on', 'overdrive:off', 'collide:wall', 'collide:boat', 'aegis',
  'splash', 'wakejump', 'superstart', 'reset',
] as const satisfies readonly GameEventType[];

/**
 * The most each kind's `value` and `value2` may be; neither goes below 0. Presentation turns some of these numbers
 * into sound volume without capping them (an 'impact' of 100000 asks the audio router for a gain of 60000), so a
 * number from the network must not get through just because it is within +-FX_VALUE_MAX. These are clamped rather
 * than refused: nobody is disconnected over an effect. Each limit is at or above what the simulation emits.
 */
const FX_LIMITS: Readonly<Record<(typeof FX_KINDS)[number], readonly [value: number, value2: number]>> = {
  slam: [1, 0], // energy
  launch: [175, 0], // vertical speed, m/s
  land: [2, 60], // grade; air time, s
  vault: [4, 100], // style; apex, m
  'overdrive:on': [0, 0],
  'overdrive:off': [0, 0],
  'collide:wall': [1, 0], // impact
  'collide:boat': [1, 0], // impact
  aegis: [1, 0], // impact
  splash: [30, 0], // size, m
  wakejump: [0, 0],
  superstart: [2, 12], // rating; fuel granted, s
  reset: [0, 0],
};

export interface FxEvent {
  slot: number;
  kind: number; // index into FX_KINDS
  other: number; // -1 none
  tick: number;
  value: number;
  value2: number;
  x: number;
  y: number;
  z: number;
}

// ───────────────────────── limits ─────────────────────────

const FLAG_MASK = 127; // bit 128 must be 0
const BRANCH_MAX = 31;
const TICK_MAX = 200000;
const LAP_MAX = 5;
const XZ_MAX = 20000;
const Y_MIN = -500, Y_MAX = 2000;
const S_MIN = -100, S_MAX = 20000;
const DISTANCE_MIN = -3000, DISTANCE_MAX = 100000;
const QUAT_NORM_MIN = 0.9, QUAT_NORM_MAX = 1.1;
const SPEED_MAX = 175; // m/s
const SPIN_MAX = 16; // rad/s
// Encoded vectors stop this far inside the limits, so that rounding each component cannot carry them over.
const SPEED_ENCODE_MAX = 174.99;
const SPIN_ENCODE_MAX = 15.999;
const FX_VALUE_MAX = 100000;
const NO_OTHER = 255;
const BAD_KIND = 255;

/** Infinities go to the nearer limit; NaN becomes 0, which is inside every range used here. */
const clampTo = (v: number, min: number, max: number): number =>
  (v >= min ? (v <= max ? v : max) : v < min ? min : 0);
const whole = (v: number, min: number, max: number): number => Math.round(clampTo(v, min, max));
const byte01 = (v: number): number => Math.round(clampTo(v, 0, 1) * 255);
/** False for NaN too. */
const within = (v: number, min: number, max: number): boolean => v >= min && v <= max;
const fits = (v: DataView, i: number, size: number): boolean =>
  Number.isInteger(i) && i >= 0 && HEADER_BYTES + (i + 1) * size <= v.byteLength;

// ───────────────────────── header ─────────────────────────

export function writeHeader(v: DataView, type: 1 | 2, count: number, raceId: number): void {
  v.setUint8(0, type);
  v.setUint8(1, count);
  v.setUint16(2, raceId, true);
}

/** 0 = unknown type, a count outside the type's range, or a length that is not exactly header + count records. */
export function messageType(v: DataView): 0 | 1 | 2 {
  if (v.byteLength < HEADER_BYTES) return 0;
  const type = v.getUint8(0);
  const count = v.getUint8(1);
  if (type === MSG.STATE) {
    return count >= 1 && count <= SLOTS && v.byteLength === HEADER_BYTES + count * STATE_BYTES ? MSG.STATE : 0;
  }
  if (type === MSG.FX) {
    return count >= 1 && count <= FX_MAX && v.byteLength === HEADER_BYTES + count * FX_BYTES ? MSG.FX : 0;
  }
  return 0;
}

export function messageCount(v: DataView): number {
  return v.byteLength >= HEADER_BYTES ? v.getUint8(1) : 0;
}

export function messageRaceId(v: DataView): number {
  return v.byteLength >= HEADER_BYTES ? v.getUint16(2, true) : 0;
}

// ───────────────────────── STATE ─────────────────────────

export function writeRecord(v: DataView, i: number, rec: Float64Array): void {
  const at = HEADER_BYTES + i * STATE_BYTES;
  v.setUint8(at, whole(rec[REC.SLOT]!, 0, SLOTS - 1));
  v.setUint8(at + 1, rec[REC.FLAGS]! & FLAG_MASK);
  v.setUint8(at + 2, rec[REC.TELEPORT]! & 255); // a counter: it wraps, because receivers only look for a change
  v.setUint8(at + 3, whole(rec[REC.BRANCH]!, 0, BRANCH_MAX));
  v.setUint32(at + 4, whole(rec[REC.TICK]!, 0, TICK_MAX), true);
  v.setFloat32(at + 8, clampTo(rec[REC.X]!, -XZ_MAX, XZ_MAX), true);
  v.setFloat32(at + 12, clampTo(rec[REC.Y]!, Y_MIN, Y_MAX), true);
  v.setFloat32(at + 16, clampTo(rec[REC.Z]!, -XZ_MAX, XZ_MAX), true);
  v.setFloat32(at + 20, clampTo(rec[REC.S]!, S_MIN, S_MAX), true);

  let qx = rec[REC.QX]!, qy = rec[REC.QY]!, qz = rec[REC.QZ]!, qw = rec[REC.QW]!;
  let norm = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
  if (!(norm > 1e-6 && norm < Infinity)) { // degenerate: send no rotation
    qx = 0; qy = 0; qz = 0; qw = 1; norm = 1;
  }
  const q = 32767 / norm;
  v.setInt16(at + 24, Math.round(qx * q), true);
  v.setInt16(at + 26, Math.round(qy * q), true);
  v.setInt16(at + 28, Math.round(qz * q), true);
  v.setInt16(at + 30, Math.round(qw * q), true);

  const vx = clampTo(rec[REC.VX]!, -SPEED_MAX, SPEED_MAX);
  const vy = clampTo(rec[REC.VY]!, -SPEED_MAX, SPEED_MAX);
  const vz = clampTo(rec[REC.VZ]!, -SPEED_MAX, SPEED_MAX);
  const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
  const kv = speed > SPEED_ENCODE_MAX ? (100 * SPEED_ENCODE_MAX) / speed : 100;
  v.setInt16(at + 32, Math.round(vx * kv), true);
  v.setInt16(at + 34, Math.round(vy * kv), true);
  v.setInt16(at + 36, Math.round(vz * kv), true);

  const wx = clampTo(rec[REC.WX]!, -SPIN_MAX, SPIN_MAX);
  const wy = clampTo(rec[REC.WY]!, -SPIN_MAX, SPIN_MAX);
  const wz = clampTo(rec[REC.WZ]!, -SPIN_MAX, SPIN_MAX);
  const spin = Math.sqrt(wx * wx + wy * wy + wz * wz);
  const kw = spin > SPIN_ENCODE_MAX ? (1000 * SPIN_ENCODE_MAX) / spin : 1000;
  v.setInt16(at + 38, Math.round(wx * kw), true);
  v.setInt16(at + 40, Math.round(wy * kw), true);
  v.setInt16(at + 42, Math.round(wz * kw), true);

  v.setFloat32(at + 44, clampTo(rec[REC.DIST]!, DISTANCE_MIN, DISTANCE_MAX), true);
  v.setUint16(at + 48, whole(rec[REC.RPM]!, 0, 65535), true);
  v.setInt8(at + 50, Math.round(clampTo(rec[REC.STEER]!, -1, 1) * 127));
  v.setUint8(at + 51, byte01(rec[REC.THROTTLE]!));
  v.setUint8(at + 52, Math.round(clampTo(rec[REC.MORPH]!, 0, 1.275) * 200));
  v.setUint8(at + 53, byte01(rec[REC.IMMERSION]!));
  v.setUint8(at + 54, byte01(rec[REC.SLAM]!));
  v.setUint8(at + 55, byte01(rec[REC.WETNESS]!));
  v.setUint8(at + 56, Math.round(clampTo(rec[REC.FUEL]!, 0, 12.75) * 20));
  v.setUint8(at + 57, Math.round(clampTo(rec[REC.HYPER]!, 0, 6.375) * 40));
  v.setUint8(at + 58, whole(rec[REC.LAP]!, 0, LAP_MAX));
  v.setUint8(at + 59, byte01(rec[REC.SLIP]!));
}

/** Fills `out` (at least REC.LEN long) and returns true, or returns false for an invalid record. */
export function readRecord(v: DataView, i: number, out: Float64Array): boolean {
  if (!fits(v, i, STATE_BYTES)) return false;
  const at = HEADER_BYTES + i * STATE_BYTES;
  const slot = v.getUint8(at);
  const flags = v.getUint8(at + 1);
  const branch = v.getUint8(at + 3);
  const tick = v.getUint32(at + 4, true);
  const lap = v.getUint8(at + 58);
  if (slot >= SLOTS || (flags & ~FLAG_MASK) !== 0 || branch > BRANCH_MAX || tick > TICK_MAX || lap > LAP_MAX) {
    return false;
  }

  const x = v.getFloat32(at + 8, true);
  const y = v.getFloat32(at + 12, true);
  const z = v.getFloat32(at + 16, true);
  const s = v.getFloat32(at + 20, true);
  const distance = v.getFloat32(at + 44, true);
  if (
    !within(x, -XZ_MAX, XZ_MAX) || !within(y, Y_MIN, Y_MAX) || !within(z, -XZ_MAX, XZ_MAX)
    || !within(s, S_MIN, S_MAX) || !within(distance, DISTANCE_MIN, DISTANCE_MAX)
  ) return false;

  const qx = v.getInt16(at + 24, true) / 32767;
  const qy = v.getInt16(at + 26, true) / 32767;
  const qz = v.getInt16(at + 28, true) / 32767;
  const qw = v.getInt16(at + 30, true) / 32767;
  const norm = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
  if (!within(norm, QUAT_NORM_MIN, QUAT_NORM_MAX)) return false;

  const vx = v.getInt16(at + 32, true) / 100;
  const vy = v.getInt16(at + 34, true) / 100;
  const vz = v.getInt16(at + 36, true) / 100;
  if (vx * vx + vy * vy + vz * vz > SPEED_MAX * SPEED_MAX) return false;

  const wx = v.getInt16(at + 38, true) / 1000;
  const wy = v.getInt16(at + 40, true) / 1000;
  const wz = v.getInt16(at + 42, true) / 1000;
  if (wx * wx + wy * wy + wz * wz > SPIN_MAX * SPIN_MAX) return false;

  out[REC.SLOT] = slot;
  out[REC.FLAGS] = flags;
  out[REC.TELEPORT] = v.getUint8(at + 2);
  out[REC.BRANCH] = branch;
  out[REC.TICK] = tick;
  out[REC.X] = x;
  out[REC.Y] = y;
  out[REC.Z] = z;
  out[REC.S] = s;
  out[REC.QX] = qx / norm;
  out[REC.QY] = qy / norm;
  out[REC.QZ] = qz / norm;
  out[REC.QW] = qw / norm;
  out[REC.VX] = vx;
  out[REC.VY] = vy;
  out[REC.VZ] = vz;
  out[REC.WX] = wx;
  out[REC.WY] = wy;
  out[REC.WZ] = wz;
  out[REC.DIST] = distance;
  out[REC.RPM] = v.getUint16(at + 48, true);
  out[REC.STEER] = Math.max(-1, v.getInt8(at + 50) / 127); // -128 is the one byte below -1
  out[REC.THROTTLE] = v.getUint8(at + 51) / 255;
  out[REC.MORPH] = v.getUint8(at + 52) / 200;
  out[REC.IMMERSION] = v.getUint8(at + 53) / 255;
  out[REC.SLAM] = v.getUint8(at + 54) / 255;
  out[REC.WETNESS] = v.getUint8(at + 55) / 255;
  out[REC.FUEL] = v.getUint8(at + 56) / 20;
  out[REC.HYPER] = v.getUint8(at + 57) / 40;
  out[REC.LAP] = lap;
  out[REC.SLIP] = v.getUint8(at + 59) / 255;
  return true;
}

// ───────────────────────── FX ─────────────────────────

export function writeFx(v: DataView, i: number, fx: FxEvent): void {
  const at = HEADER_BYTES + i * FX_BYTES;
  const kind = fx.kind;
  const other = fx.other;
  const name = FX_KINDS[kind]; // undefined for anything that is not an index into the list
  const limit = name === undefined ? undefined : FX_LIMITS[name];
  v.setUint8(at, whole(fx.slot, 0, SLOTS - 1));
  v.setUint8(at + 1, limit ? kind : BAD_KIND);
  v.setUint8(at + 2, Number.isInteger(other) && other >= 0 && other < SLOTS ? other : NO_OTHER);
  v.setUint8(at + 3, 0);
  v.setUint32(at + 4, whole(fx.tick, 0, TICK_MAX), true);
  v.setFloat32(at + 8, limit ? clampTo(fx.value, 0, limit[0]) : 0, true);
  v.setFloat32(at + 12, limit ? clampTo(fx.value2, 0, limit[1]) : 0, true);
  v.setFloat32(at + 16, clampTo(fx.x, -XZ_MAX, XZ_MAX), true);
  v.setFloat32(at + 20, clampTo(fx.y, Y_MIN, Y_MAX), true);
  v.setFloat32(at + 24, clampTo(fx.z, -XZ_MAX, XZ_MAX), true);
}

/** Fills `out` and returns true, or returns false for an invalid record. */
export function readFx(v: DataView, i: number, out: FxEvent): boolean {
  if (!fits(v, i, FX_BYTES)) return false;
  const at = HEADER_BYTES + i * FX_BYTES;
  const slot = v.getUint8(at);
  const kind = v.getUint8(at + 1);
  const other = v.getUint8(at + 2);
  const tick = v.getUint32(at + 4, true);
  if (
    slot >= SLOTS || kind >= FX_KINDS.length || (other >= SLOTS && other !== NO_OTHER) || v.getUint8(at + 3) !== 0
    || tick > TICK_MAX
  ) return false;

  const value = v.getFloat32(at + 8, true);
  const value2 = v.getFloat32(at + 12, true);
  const x = v.getFloat32(at + 16, true);
  const y = v.getFloat32(at + 20, true);
  const z = v.getFloat32(at + 24, true);
  if (
    !within(value, -FX_VALUE_MAX, FX_VALUE_MAX) || !within(value2, -FX_VALUE_MAX, FX_VALUE_MAX)
    || !within(x, -XZ_MAX, XZ_MAX) || !within(y, Y_MIN, Y_MAX) || !within(z, -XZ_MAX, XZ_MAX)
  ) return false;

  const limit = FX_LIMITS[FX_KINDS[kind]!];
  out.slot = slot;
  out.kind = kind;
  out.other = other === NO_OTHER ? -1 : other;
  out.tick = tick;
  out.value = clampTo(value, 0, limit[0]);
  out.value2 = clampTo(value2, 0, limit[1]);
  out.x = x;
  out.y = y;
  out.z = z;
  return true;
}

// ───────────────────────── from the simulation ─────────────────────────

/** Copies what a STATE record replicates out of a boat. `slot` is the wire slot, not the local boat id. */
export function boatToRecord(
  b: BoatState, slot: number, teleport: number, tick: number, distance: number, lap: number, away: boolean,
  out: Float64Array,
): void {
  const known = b.cursor.branch >= 0; // an unsearched cursor has branch -1; the sample always has a real one
  out[REC.SLOT] = slot;
  out[REC.FLAGS] = (b.frozen ? FLAG.FROZEN : 0) | (b.airborne ? FLAG.AIRBORNE : 0)
    | (b.overdrive ? FLAG.OVERDRIVE : 0) | (b.aegis ? FLAG.AEGIS : 0) | (b.finished ? FLAG.FINISHED : 0)
    | (b.tumble > 0 ? FLAG.TUMBLING : 0) | (away ? FLAG.AWAY : 0);
  out[REC.TELEPORT] = teleport;
  out[REC.BRANCH] = known ? b.cursor.branch : b.sample.branch;
  out[REC.TICK] = tick;
  out[REC.X] = b.position.x;
  out[REC.Y] = b.position.y;
  out[REC.Z] = b.position.z;
  out[REC.S] = known ? b.cursor.s : b.sample.s;
  out[REC.QX] = b.quaternion.x;
  out[REC.QY] = b.quaternion.y;
  out[REC.QZ] = b.quaternion.z;
  out[REC.QW] = b.quaternion.w;
  out[REC.VX] = b.velocity.x;
  out[REC.VY] = b.velocity.y;
  out[REC.VZ] = b.velocity.z;
  out[REC.WX] = b.angularVelocity.x;
  out[REC.WY] = b.angularVelocity.y;
  out[REC.WZ] = b.angularVelocity.z;
  out[REC.DIST] = distance;
  out[REC.RPM] = b.rpm;
  out[REC.STEER] = b.steer;
  out[REC.THROTTLE] = b.throttle;
  out[REC.MORPH] = b.morph;
  out[REC.IMMERSION] = b.immersion;
  out[REC.SLAM] = b.slamEnergy;
  out[REC.WETNESS] = b.wetness;
  out[REC.FUEL] = b.fuel;
  out[REC.HYPER] = b.hyperSurge;
  out[REC.LAP] = lap;
  out[REC.SLIP] = b.slipstream;
}
