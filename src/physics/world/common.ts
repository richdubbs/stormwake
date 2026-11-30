/**
 * Shared helpers of the world systems: event emission, hull extents and the arcade contact resolver
 * used by walls, obstacles and gates. Allocation free.
 */
import type { GameEventType } from '../../core/EventBus';
import { clamp, saturate } from '../../core/math';
import { MAX_BOATS } from '../../core/types';
import { AEGIS_LOSS_REDUCTION } from '../tuning';
import { DEG } from '../units';
import type { BoatDyn, SimContext } from '../internal';

/** Hull reference point to keel / deck, m (the reference point sits at the design waterline). */
export const HULL_KEEL = 0.5;
export const HULL_DECK = 1.3;
/** Largest horizontal reach of any hull capsule from its reference point (radius + half span), m. */
export const BOAT_REACH = 5.5;

export function emit(
  ctx: SimContext, type: GameEventType, boat: number, value: number, x: number, y: number, z: number,
  other = -1, value2 = 0, text = '',
): void {
  const e = ctx.ev;
  e.x = x;
  e.y = y;
  e.z = z;
  ctx.bus.emit(type, boat, value, e, value2, other, text);
}

/** Lowest / highest point of the hull, allowing for pitch and roll. */
export function hullLo(b: BoatDyn): number {
  return b.state.position.y - HULL_KEEL - 0.4 * (Math.abs(b.fy) * b.hull.length + Math.abs(b.ry) * b.hull.beam);
}
export function hullHi(b: BoatDyn): number {
  return b.state.position.y + HULL_DECK + 0.4 * (Math.abs(b.fy) * b.hull.length + Math.abs(b.ry) * b.hull.beam);
}

/**
 * Vertical offset of the water around the boat (swell, wake, wave events) from the track's base surface.
 * Course features sit on the water, so they are shifted by this amount: a boat in a trough cannot slip under a raft.
 */
export function surfaceOffset(b: BoatDyn): number {
  return clamp(b.waterY - b.state.sample.y, -3, 3);
}

/** Add an angular velocity (rad/s) about the hull's own axes. */
export function spin(b: BoatDyn, pitch: number, yaw: number, roll: number): void {
  const w = b.state.angularVelocity;
  w.x += b.rx * pitch + b.ux * yaw - b.fx * roll;
  w.y += b.ry * pitch + b.uy * yaw - b.fy * roll;
  w.z += b.rz * pitch + b.uz * yaw - b.fz * roll;
}

/** Scale horizontal speed so that only (1 - AEGIS_LOSS_REDUCTION) of the loss since `speedBefore` remains. */
export function limitAegisLoss(b: BoatDyn, speedBefore: number): void {
  const v = b.state.velocity;
  const now = Math.sqrt(v.x * v.x + v.z * v.z);
  if (now >= speedBefore || now < 1e-3) return;
  const k = (speedBefore - (speedBefore - now) * (1 - AEGIS_LOSS_REDUCTION)) / now;
  v.x *= k;
  v.z *= k;
}

/** How a hull reacts when it meets a solid surface. */
export interface ContactProfile {
  restitution: number;
  /** Tangential speed fraction lost at the typical scrape angle (or always, when !angleScaled). */
  scrub: number;
  maxScrub: number;
  /** Share of the entry speed that is never lost (shallow scrapes keep more; 0 = no floor). */
  keep: number;
  /** Strength of the heading deflection toward the surface tangent, 0..1. */
  yaw: number;
  angleScaled: boolean;
}

const TYPICAL_ANGLE = 20 * DEG;
const SIN_TYPICAL = Math.sin(TYPICAL_ANGLE);

/** Tangential scrub that makes a scrape at the typical angle cost exactly `loss` of the total speed. */
export function calibrateScrub(restitution: number, loss: number): number {
  const sn = Math.sin(TYPICAL_ANGLE);
  const cs = Math.cos(TYPICAL_ANGLE);
  const ratio = 1 - loss;
  return 1 - Math.sqrt(Math.max(0, ratio * ratio - restitution * restitution * sn * sn)) / cs;
}

/** How long (s) a wall keeps turning the bow along itself after a touch, and how hard. */
const GUIDE_TIME = 0.35;
const GUIDE_GAIN = 28; // 1/s^2 per rad of heading error
const GUIDE_MAX = 40; // rad/s^2

/**
 * After a touch the surface keeps guiding the bow toward its tangent for a moment, so a hull that hit at a steep
 * angle comes out pointing along the wall instead of sideslipping back into it (and never pins itself).
 */
export class BowGuide {
  private readonly t = new Float64Array(MAX_BOATS);
  private readonly nx = new Float64Array(MAX_BOATS);
  private readonly nz = new Float64Array(MAX_BOATS);
  private readonly dir = new Float64Array(MAX_BOATS);
  private readonly strength = new Float64Array(MAX_BOATS);

  arm(id: number, nx: number, nz: number, dir: number, strength: number): void {
    this.t[id] = GUIDE_TIME;
    this.nx[id] = nx;
    this.nz[id] = nz;
    this.dir[id] = dir;
    this.strength[id] = strength;
  }

  apply(b: BoatDyn, dt: number): void {
    const id = b.id;
    if (this.t[id]! <= 0) return;
    this.t[id] = this.t[id]! - dt;
    const k = Math.max(0, this.t[id]!) / GUIDE_TIME;
    const theta = headingError(b, this.nx[id]!, this.nz[id]!, this.dir[id]!);
    if (theta !== 0) spin(b, 0, clamp(theta * GUIDE_GAIN, -GUIDE_MAX, GUIDE_MAX) * dt * this.strength[id]! * k, 0);
  }
}

/** Signed yaw (rad, + = turn left) that would turn the bow onto the surface tangent; 0 if it already points away. */
function headingError(b: BoatDyn, nx: number, nz: number, dir: number): number {
  const fx = b.fx;
  const fz = b.fz;
  const fl2 = fx * fx + fz * fz;
  if (fl2 < 0.04) return 0;
  if ((fx * nx + fz * nz) / Math.sqrt(fl2) > 0.05) return 0;
  const dx = -nz * dir;
  const dz = nx * dir;
  return Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz);
}

/**
 * Resolve a hull against a vertical surface with horizontal normal (nx,nz) pointing from the surface toward the
 * boat. Removes the velocity into the surface (with restitution), scrubs the tangential speed, keeps a floor on
 * the speed so a boat is deflected instead of stopped, and turns the bow toward the surface tangent.
 * Returns the normal impact speed in m/s (0 when the hull was already separating).
 */
export function resolveContact(
  b: BoatDyn, nx: number, nz: number, p: ContactProfile, scrubMul: number, guide: BowGuide,
): number {
  const s = b.state;
  const v = s.velocity;
  const q = s.sample;
  const tx = -nz;
  const tz = nx;
  const sp0 = Math.sqrt(v.x * v.x + v.z * v.z);
  const vn = v.x * nx + v.z * nz;
  const vt = v.x * tx + v.z * tz;
  // The way the boat slides along the surface: with its own tangential motion when it is clearly oblique,
  // otherwise forward along the track (a wall) or past the obstacle on the side the boat is already on.
  const along = tx * q.tx + tz * q.tz;
  let dir: number;
  if (Math.abs(vt) > 1 && Math.abs(vt) > 0.3 * sp0) dir = vt > 0 ? 1 : -1;
  else if (Math.abs(along) > 0.5) dir = along > 0 ? 1 : -1;
  else dir = (nx * q.rx + nz * q.rz >= 0) === (tx * q.rx + tz * q.rz >= 0) ? 1 : -1;
  const loss = s.aegis ? 1 - AEGIS_LOSS_REDUCTION : 1;
  let impact = 0;
  if (vn < 0) {
    impact = -vn;
    const sinA = sp0 > 0.1 ? Math.min(1, impact / sp0) : 1;
    let scrub = p.angleScaled ? Math.min(p.maxScrub, (p.scrub * sinA) / SIN_TYPICAL) : p.scrub;
    scrub *= scrubMul * loss;
    const nvn = p.restitution * impact;
    let nvt = vt * (1 - scrub);
    if (p.keep > 0 && sp0 > 4) {
      const floor = sp0 * (1 - (1 - p.keep) * loss);
      const need2 = floor * floor - nvn * nvn;
      if (need2 > 0 && Math.abs(nvt) * Math.abs(nvt) < need2) nvt = dir * Math.sqrt(need2);
    }
    v.x = nvn * nx + nvt * tx;
    v.z = nvn * nz + nvt * tz;
    // one-shot yaw kick toward the tangent, proportional to the hit
    const theta = headingError(b, nx, nz, dir);
    spin(b, 0, clamp(theta * 1.2, -1.8, 1.8) * saturate(impact / 14) * p.yaw, 0);
  }
  guide.arm(b.id, nx, nz, dir, p.yaw);
  return impact;
}
