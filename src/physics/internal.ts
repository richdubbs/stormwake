/**
 * Simulation internals shared between the hull solver (BoatPhysics, OverdriveSystem, SurgeVaultSystem)
 * and the world systems (WorldSystem, CollisionSystem). Nothing here is part of the public package API.
 *
 * TICK ORDER (Simulation.step):
 *   world.beginTick  -> for each boat: world.preBoat, hull step (forces + integration) ->
 *   for each boat: world.postBoat (walls, obstacles, gates, destructibles, hazards, pickups) ->
 *   world.pairs (boat-boat) -> finalize each boat (Euler angles, speeds, wake, events) -> world.endTick
 *
 * A boat another machine owns (BoatDyn.external, multiplayer) is driven by its ExternalDriver instead of preBoat and
 * the hull step; postBoat is only a provisional prop sweep (none for a ghost); after pairs the driver reads the contact
 * result and finalizeExternal derives the rest. No walls, containment, hazards or shoves act on it, and pairs of two
 * external boats or with a ghost are skipped.
 */
import type { EventBus, XYZ } from '../core/EventBus';
import type { ExternalDriver } from '../net/contracts';
import type { FlightGuideData } from './FlightGuide';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { WaterField } from '../water/AnalyticalWaves';
import type { WorldState } from '../core/contracts';
import type { BoatSpec, BoatState, EventMode, TrackLayout } from '../core/types';
import { PROBE_COUNT, type HullModel } from './hulls';
import type { TrackProjector } from './TrackProjector';

export class BoatDyn {
  readonly id: number;
  /** Public per-boat state shared with the rest of the game. */
  readonly state: BoatState;
  readonly spec: BoatSpec;
  readonly hull: HullModel;

  // World-space orthonormal hull axes, refreshed by refreshBasis() at the start of the hull step and again
  // in the finalize pass (so world systems running after the hull step see current axes).
  fx = 0; fy = 0; fz = -1; // forward (bow)
  rx = 1; ry = 0; rz = 0; // starboard
  ux = 0; uy = 1; uz = 0; // up

  /** External acceleration (m/s^2) applied by world systems in preBoat (boosters). Cleared by the hull step. */
  extAx = 0; extAy = 0; extAz = 0;

  // Surface under the hull centre (smoothed normal + height), valid after the hull step.
  waterY = 0; waterNx = 0; waterNy = 1; waterNz = 0;

  // Per-probe working data.
  readonly probeH = new Float64Array(PROBE_COUNT); // immersion depth, m
  readonly probeWet = new Uint8Array(PROBE_COUNT); // wet last tick
  readonly probeFilt = new Float64Array(PROBE_COUNT); // low-passed dynamic water height (wave damping)

  // Hull-step results.
  wetT = 1; // smoothed drive thrust factor 0..1 (stern in the water)
  sternWet = 1;
  inFlight = false; // every probe dry (landing is evaluated on first contact)
  flightTicks = 0;
  sternDry = false;
  flightStartX = 0; flightStartZ = 0;
  preImpactVy = 0;
  landKeepSpeed = 0; // horizontal speed before the last landing penalty (chain-vault momentum)

  // Input edge tracking.
  prevJump = false; prevBoost = false; prevBrake = false;
  brakeDownAt = -1; diveUntil = -1;

  // Vault state machine.
  vaultPhase = 0; // 0 idle, 1 charging (stern dip), 2 cooldown
  vaultKind = 0; // 0 normal, 2 dive, 3 double, 4 emergency
  vaultCooldown = 0;
  vaultDip = 0; // 0..1 stern-compression factor for the hull step
  airSince = 0; // s since the boat last had water contact (coyote time)
  jumpHeldUntil = -1; // sim time until which a jump pressed off the water still fires on contact (player only)
  diveKick = 0; // bow-down then rebound torque envelope

  // Timers.
  slamGap = 0;
  wakeJumpCooldown = 0;
  righting = 0; // s of rapid self-righting left
  noHugT = 0;
  noHug = false; // hull is on a deliberate vault flight: no surface hugging until it lands
  rampFrom = -1; // 'planar' courses: the ramp whose deck the hull is climbing or flying from, -1 none (FlightGuide)
  rampWetT = 0; // s the hull has stayed down since that jump
  launchCeil = Infinity; // upward speed ceiling, m/s, of a flight off a deck with RampDef.launchMaxVy, until it lands
  filterReady = false; // wave-damping filter seeded
  ceil = 0; // speed ceiling used by the drive this tick, m/s
  thrApplied = 0; // throttle actually applied this tick
  flightMaxClear = 0; // highest the hull rose above the surface during the current flight, m
  refundCap = 0.5; // largest clean-skim fuel refund the next landing may pay (a vault only gives back what it cost)
  vaultFlight = false; // the current flight was started by a Surge Vault
  refundReadyAt = 0; // sim time before which a natural (non-vault) flight pays no clean-skim refund
  odLatch = false; // Overdrive burned out while the button was held: needs a fresh press

  // Multiplayer seam. With both at their defaults every branch that reads them is inert.
  /** Non-null: another machine owns this boat. The driver replaces input, hull step and world hooks (see external.ts). */
  external: ExternalDriver | null = null;
  /** A ghost takes no part in contacts, slipstream, wakes or prop sweeps (a stale or just-teleported remote boat). */
  ghost = false;

  constructor(id: number, state: BoatState, spec: BoatSpec, hull: HullModel) {
    this.id = id;
    this.state = state;
    this.spec = spec;
    this.hull = hull;
  }

  /** Effective collision mass: Aegis hulls count 2.8x. */
  get effMass(): number {
    return this.hull.mass * (this.state.aegis ? 2.8 : 1);
  }

  /** True while the hull is an armoured ram (Overdrive active and the morph has deployed). */
  get ramming(): boolean {
    return this.state.aegis;
  }

  refreshBasis(): void {
    const q = this.state.quaternion;
    const x = q.x, y = q.y, z = q.z, w = q.w;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    // Columns of the rotation matrix: local +X (starboard), +Y (up), +Z (stern).
    this.rx = 1 - (yy + zz); this.ry = xy + wz; this.rz = xz - wy;
    this.ux = xy - wz; this.uy = 1 - (xx + zz); this.uz = yz + wx;
    this.fx = -(xz + wy); this.fy = -(yz - wx); this.fz = -(1 - (xx + yy));
  }

  /**
   * Instantaneous impulse (N s) at world point (px,py,pz). Changes velocity and angular velocity directly.
   * Safe to call from any world-system hook.
   */
  impulse(jx: number, jy: number, jz: number, px: number, py: number, pz: number): void {
    const s = this.state;
    const m = this.hull.mass;
    s.velocity.x += jx / m;
    s.velocity.y += jy / m;
    s.velocity.z += jz / m;
    const ox = px - s.position.x, oy = py - s.position.y, oz = pz - s.position.z;
    // torque impulse = o x J in world space, divided by the hull inertia about each hull axis
    const tx = oy * jz - oz * jy;
    const ty = oz * jx - ox * jz;
    const tz = ox * jy - oy * jx;
    const h = this.hull;
    const lp = (tx * this.rx + ty * this.ry + tz * this.rz) / h.inertiaPitch;
    const ly = (tx * this.ux + ty * this.uy + tz * this.uz) / h.inertiaYaw;
    const lr = (-tx * this.fx - ty * this.fy - tz * this.fz) / h.inertiaRoll;
    s.angularVelocity.x += this.rx * lp + this.ux * ly - this.fx * lr;
    s.angularVelocity.y += this.ry * lp + this.uy * ly - this.fy * lr;
    s.angularVelocity.z += this.rz * lp + this.uz * ly - this.fz * lr;
  }
}

/** The world systems' view of the simulation. */
export interface SimContext {
  readonly layout: TrackLayout;
  readonly spline: TrackSpline;
  /** Allocation-free spline.project() for per-tick use (same results). Prefer it over spline.project in hot paths. */
  readonly projector: TrackProjector;
  /** What the flight guide of a 'planar' course knows about it (physics/FlightGuide.ts). */
  readonly guide: FlightGuideData;
  readonly water: WaterField;
  readonly bus: EventBus;
  readonly world: WorldState;
  readonly mode: EventMode;
  /** Internal boat records, parallel to ISimulation.boats (same index = boat id). */
  readonly dyns: readonly BoatDyn[];
  /** Simulation clock (seconds), identical to world.time. */
  readonly time: number;
  /** Scratch position for bus.emit; fill it right before emitting. */
  readonly ev: XYZ;
  /** Deterministic RNG seeded per simulation. */
  readonly rng: () => number;
  /** Add Overdrive fuel (clamped to MAX_FUEL). overflowKick=true converts any excess into the +12% accel kick. */
  giveFuel(b: BoatDyn, seconds: number, overflowKick?: boolean): void;
  /** Gold core: fill the tank and add free hyper-surge seconds. */
  grantGold(b: BoatDyn, hyperSeconds: number): void;
  /** Start an explosion tumble: relaxed attitude limits for `seconds`, then rapid self-righting. */
  startTumble(b: BoatDyn, seconds: number, spinPitch: number, spinYaw: number, spinRoll: number): void;
  /** Surface height (world Y, includes swell/wake/events, excludes ramps) for scenery-independent queries. */
  waterHeightAt(x: number, y: number, z: number, b: BoatDyn | null): number;
  /**
   * Who must not see a used-up prop come back (world/respawn.ts). undefined: the single-player rule (the player's
   * boat). null: this sim never brings a prop back (a network client: the host's ledger does). A list of boat ids:
   * every one of them (the network authority, with its human boats).
   */
  readonly propViewers: readonly number[] | null | undefined;
}

/** What a network race applies from other machines (see ISimulation's net extension in net/contracts). */
export interface NetFeatures {
  applyPickup(index: number, at: number, by: number): boolean;
  applyBreak(index: number, at: number, by: number): boolean;
  applyHazard(index: number, at: number, by: number): boolean;
  applyCatastrophe(index: number, triggeredAt: number, impactAt: number): void;
  applySmash(attacker: number, victim: number, k: number, side: 1 | -1, rx: number, rz: number): boolean;
  applyBump(boat: number, other: number, dvx: number, dvz: number, dyaw: number): void;
  lastContactAt(a: number, b: number): number;
  lastAegisAt(a: number, b: number): number;
  muteContact(a: number, b: number, until: number): void;
  restoreProp(kind: 'break' | 'hazard', index: number): boolean;
  isProvisionalBreak(index: number): boolean;
}

/** Everything that is not the hull itself. Implemented by WorldSystem.ts. */
export interface SimFeatures {
  beginTick(dt: number): void;
  preBoat(b: BoatDyn, dt: number): void;
  postBoat(b: BoatDyn, dt: number): void;
  pairs(dt: number): void;
  endTick(dt: number): void;
  setLeaderProgress(lap: number, mainS: number): void;
  /** postBoat for an external boat: it breaks props it drives through, provisionally and without any speed effect. */
  proxySweep(b: BoatDyn): void;
  readonly net: NetFeatures;
}

export type SimFeaturesFactory = (ctx: SimContext) => SimFeatures;
