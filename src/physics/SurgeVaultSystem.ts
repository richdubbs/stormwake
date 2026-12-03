/**
 * Surge Vault: hold-duration loft, Dive-Vault combo, chain double vault, emergency hop (spec 2.4), the player's
 * early-press buffer, and the three landing grades (Clean Skim / Heavy Belly-flop / Nose-dive).
 */
import { clamp } from '../core/math';
import { GRAVITY, type BoatInput, type LandingZone, type TrackCursor } from '../core/types';
import type { BoatDyn, SimContext } from './internal';
import { addFuel } from './OverdriveSystem';
import {
  LAND_CLEAN_FUEL, LAND_CLEAN_KEEP, LAND_HEAVY_DEG, LAND_HEAVY_FALL, LAND_HEAVY_KEEP, LAND_MIN_AIRTIME, LAND_MIN_CLEARANCE,
  LAND_NOSE_KEEP, MEGA_AIR_DISTANCE, MEGA_AIR_TIME, VAULT_ANTICIPATION, VAULT_BUFFER, VAULT_CHAIN_MOMENTUM,
  VAULT_CHAIN_WINDOW, VAULT_COOLDOWN, VAULT_COST, VAULT_COYOTE, VAULT_DIVE_APEX_BONUS, VAULT_DIVE_CARRY,
  VAULT_DIVE_WINDOW, VAULT_EMERGENCY_APEX, VAULT_FULL_HOLD, VAULT_MAX_VY, VAULT_MIN_FUEL, vaultApexFor,
} from './tuning';
import { DEG } from './units';

const KIND_NORMAL = 0;
const KIND_DIVE = 2;
const KIND_DOUBLE = 3;
const KIND_EMERGENCY = 4;

export function updateVault(ctx: SimContext, d: BoatDyn, input: BoatInput, dt: number): void {
  const s = d.state;
  const t = ctx.time;

  const brakeDown = input.brake > 0.5;
  if (brakeDown && !d.prevBrake) d.brakeDownAt = t;
  if (!brakeDown && d.prevBrake && t - d.brakeDownAt <= 0.35) d.diveUntil = t + VAULT_DIVE_WINDOW;
  d.prevBrake = brakeDown;
  const boostEdge = input.boost && !d.prevBoost;
  d.prevBoost = input.boost;
  const jumpEdge = input.jump && !d.prevJump;
  d.prevJump = input.jump;

  if (d.vaultCooldown > 0) d.vaultCooldown -= dt;
  if (s.chainWindow > 0) s.chainWindow = Math.max(0, s.chainWindow - dt);
  d.airSince = s.airborne ? d.airSince + dt : 0;

  const idle = d.vaultPhase === 0 && d.vaultCooldown <= 0 && !s.frozen && !s.finished && s.tumble <= 0;
  const chain = s.chainWindow > 0;
  const grounded = !s.airborne || d.airSince <= VAULT_COYOTE || chain;
  const hasFuel = s.fuel >= VAULT_MIN_FUEL || s.hyperSurge > 0;

  // A press while the hull is off the water would be lost even if it touches down a moment later, so the player's is
  // held briefly. Not the AI's: it takes an ignored press as "not yet", and a late launch would fire a dropped plan.
  if (d.vaultPhase !== 0 || s.frozen || s.finished || s.tumble > 0) d.jumpHeldUntil = -1;
  else if (jumpEdge && !grounded && s.isPlayer) d.jumpHeldUntil = t + VAULT_BUFFER;

  if (idle && grounded) {
    if (boostEdge && t < d.diveUntil && hasFuel) {
      startVault(ctx, d, KIND_DIVE);
    } else if (jumpEdge || t <= d.jumpHeldUntil) {
      startVault(ctx, d, !hasFuel ? KIND_EMERGENCY : chain ? KIND_DOUBLE : KIND_NORMAL);
    }
  }

  if (d.vaultPhase === 1) {
    s.vaultCharge += dt;
    const hold = s.vaultCharge;
    const ready = hold >= VAULT_ANTICIPATION;
    d.vaultDip = Math.min(1, hold / VAULT_ANTICIPATION);
    const autoRelease = d.vaultKind === KIND_DIVE || d.vaultKind === KIND_EMERGENCY;
    if (ready && (autoRelease || !input.jump || hold >= VAULT_FULL_HOLD)) launch(ctx, d);
  } else if (d.vaultDip > 0) {
    d.vaultDip = Math.max(0, d.vaultDip - dt * 12);
  }
  if (d.diveKick > 0) d.diveKick = Math.max(0, d.diveKick - dt * 5);
}

function startVault(ctx: SimContext, d: BoatDyn, kind: number): void {
  const s = d.state;
  d.vaultPhase = 1;
  d.jumpHeldUntil = -1;
  d.vaultKind = kind;
  s.vaultCharge = 0;
  d.vaultDip = 0;
  if (kind === KIND_DIVE) d.diveKick = 1;
  // Whitewater burst at the stern.
  const h = d.hull;
  ctx.ev.x = s.position.x - d.fx * h.length * 0.45;
  ctx.ev.y = s.position.y;
  ctx.ev.z = s.position.z - d.fz * h.length * 0.45;
  ctx.bus.emit('splash', d.id, 2.4, ctx.ev);
}

function launch(ctx: SimContext, d: BoatDyn): void {
  const s = d.state;
  const kind = d.vaultKind;
  const hold = Math.min(s.vaultCharge, VAULT_FULL_HOLD);
  let apex: number;
  if (kind === KIND_EMERGENCY) apex = VAULT_EMERGENCY_APEX;
  else {
    apex = vaultApexFor(kind === KIND_DIVE ? VAULT_FULL_HOLD : hold) * d.hull.loft;
    if (kind === KIND_DIVE) apex *= VAULT_DIVE_APEX_BONUS;
  }
  // Pay for it; a clean landing can only give back what the vault cost (no free-fuel loops).
  let paid = 0;
  if (kind !== KIND_EMERGENCY) {
    if (s.hyperSurge > 0) {
      s.hyperSurge = Math.max(0, s.hyperSurge - 0.3);
      paid = 0.3;
    } else {
      paid = Math.min(VAULT_COST, s.fuel);
      s.fuel = Math.max(0, s.fuel - paid);
    }
  }
  d.refundCap = paid;
  d.vaultFlight = true;
  // Launch along the (damped) surface normal blended with world up.
  let nx = 0.6 * d.waterNx;
  let ny = 0.6 * d.waterNy + 0.4;
  let nz = 0.6 * d.waterNz;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  const v0 = Math.sqrt(2 * GRAVITY * apex);
  const v = s.velocity;
  if (v.y < 0) v.y *= 0.2; // wave troughs: do not waste the launch
  v.x += nx * v0;
  v.y += ny * v0;
  v.z += nz * v0;
  if (v.y > VAULT_MAX_VY) v.y = VAULT_MAX_VY; // a vault off a ramp tops out around 35 m
  if (kind === KIND_DIVE) {
    v.x *= VAULT_DIVE_CARRY;
    v.z *= VAULT_DIVE_CARRY;
    s.angularVelocity.x += d.rx * 1.6; // spring rebound: bow kicks up
    s.angularVelocity.y += d.ry * 1.6;
    s.angularVelocity.z += d.rz * 1.6;
  } else if (kind === KIND_DOUBLE) {
    const hs = Math.hypot(v.x, v.z) || 1;
    const want = d.landKeepSpeed * VAULT_CHAIN_MOMENTUM;
    const k = clamp(want / hs, 1, 1.16);
    v.x *= k;
    v.z *= k;
  }
  s.chainWindow = 0;
  s.vaultCharge = 0;
  d.vaultPhase = 0;
  d.vaultCooldown = VAULT_COOLDOWN;
  d.vaultDip = 0;
  // The boat is leaving the water: skip the coyote grace.
  d.airSince = VAULT_COYOTE + 1;
  d.inFlight = false; // flight counting restarts when every probe has actually dried
  d.noHug = true;
  d.noHugT = 0.8; // expires if the hull never actually leaves the water
  d.launchCeil = Infinity; // a vault is the pilot's own push, not the deck's

  const style = kind === KIND_EMERGENCY ? 4 : kind === KIND_DIVE ? 2 : kind === KIND_DOUBLE ? 3 : apex < 5.5 ? 0 : 1;
  ctx.ev.x = s.position.x;
  ctx.ev.y = s.position.y;
  ctx.ev.z = s.position.z;
  ctx.bus.emit('vault', d.id, style, ctx.ev, apex);
}

/** The course's soft landing zone under the cursor, if any. */
function landingZoneAt(zones: readonly LandingZone[] | undefined, c: TrackCursor): LandingZone | null {
  if (zones === undefined) return null;
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i]!;
    if (c.branch === z.branch && c.s >= z.s0 && c.s <= z.s1) return z;
  }
  return null;
}

/**
 * Called on the first tick any probe touches water after a flight. Uses the hull attitude and velocities of this
 * instant (before the contact forces are integrated) and applies the velocity retention.
 */
export function evaluateLanding(ctx: SimContext, d: BoatDyn): void {
  const s = d.state;
  const airTime = s.airTime;
  const fall = Math.max(0, -d.preImpactVy);
  const hullPitch = Math.asin(clamp(d.fy, -1, 1));
  const fh = Math.hypot(d.fx, d.fz) || 1;
  const slope = -(d.waterNx * d.fx + d.waterNz * d.fz) / fh / (d.waterNy || 1);
  const delta = (hullPitch - Math.atan(slope)) / DEG;
  // A soft landing zone (a superjump's splashdown) forgives a harder, less level touchdown. Only the clean-skim test
  // changes: the nose-dive limit is the same everywhere.
  const zone = landingZoneAt(ctx.layout.landingZones, s.cursor);
  const maxFall = zone ? zone.heavyFall : LAND_HEAVY_FALL;
  const tolerance = d.spec.landingToleranceDeg + (zone ? zone.toleranceBonusDeg : 0);
  let grade: number;
  if (delta < -LAND_HEAVY_DEG) grade = 2;
  else if (Math.abs(delta) <= tolerance && fall <= maxFall) grade = 0;
  else grade = 1;

  const v = s.velocity;
  const hs = Math.hypot(v.x, v.z);
  const flown = Math.hypot(s.position.x - d.flightStartX, s.position.z - d.flightStartZ);
  ctx.ev.x = s.position.x;
  ctx.ev.y = s.position.y;
  ctx.ev.z = s.position.z;

  // Only real flights are graded: chop skips (hull never rose 1.5 m) pay and cost nothing.
  const graded = airTime > LAND_MIN_AIRTIME && d.flightMaxClear >= LAND_MIN_CLEARANCE;
  const refund = d.refundCap;
  d.refundCap = LAND_CLEAN_FUEL;
  const wasVault = d.vaultFlight;
  d.vaultFlight = false;
  let paidBack = -1; // land.other: s of fuel a graded landing paid back; -1 = not graded
  if (graded) {
    paidBack = 0;
    const keep = grade === 0 ? LAND_CLEAN_KEEP : grade === 1 ? LAND_HEAVY_KEEP : LAND_NOSE_KEEP;
    d.landKeepSpeed = hs;
    v.x *= keep;
    v.z *= keep;
    if (grade === 0) {
      // A vault only gives back what it cost; natural flights (ramps, swell) pay at most every 3 s, and small ones half.
      const natural = !wasVault;
      if (!natural || ctx.time >= d.refundReadyAt) {
        const before = s.fuel;
        addFuel(d, Math.min(LAND_CLEAN_FUEL, refund) * (natural && d.flightMaxClear < 4 ? 0.5 : 1), false);
        paidBack = s.fuel - before;
        if (natural) d.refundReadyAt = ctx.time + 3;
      }
      s.chainWindow = VAULT_CHAIN_WINDOW;
    } else {
      s.slamEnergy = Math.max(s.slamEnergy, grade === 2 ? 1 : 0.75);
      if (grade === 2) {
        // High-buoyancy recovery pops the bow back onto plane.
        s.angularVelocity.x += d.rx * 1.7;
        s.angularVelocity.y += d.ry * 1.7;
        s.angularVelocity.z += d.rz * 1.7;
      }
    }
    if (flown >= MEGA_AIR_DISTANCE && airTime >= MEGA_AIR_TIME) ctx.bus.emit('megaair', d.id, flown, ctx.ev, airTime);
  }
  if (airTime > 0.3 && d.flightMaxClear >= 0.8) ctx.bus.emit('land', d.id, grade, ctx.ev, airTime, paidBack);
}
