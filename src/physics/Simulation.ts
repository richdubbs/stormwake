/**
 * createSimulation(): the headless 120 Hz boat simulation. Owns the boats, the WorldState and the tick order;
 * the hull physics lives in BoatPhysics, the course features in WorldSystem.
 */
import * as THREE from 'three/webgpu';
import { beatRampHeight } from '../core/beatClock';
import { EventBus, type XYZ } from '../core/EventBus';
import type { ISimulation, SimulationOptions, WorldState } from '../core/contracts';
import type { ExternalDriver, NetSimulation } from '../net/contracts';
import { clamp, createRng } from '../core/math';
import { createBoatState } from '../core/state';
import {
  MAX_BOATS, createTrackSample, createWaterSample, type BoatInput, type BoatSpec, type BoatState,
  type EventMode, type TrackLayout, type WaterSample,
} from '../core/types';
import { createRampPose, type RampPose } from '../tracks/ramps';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { WaterField } from '../water/AnalyticalWaves';
import { finalizeBoat, stepBoat } from './BoatPhysics';
import { createFlightGuide, type FlightGuideData } from './FlightGuide';
import { buildHull } from './hulls';
import { HullWater } from './HullWater';
import { BoatDyn, type SimContext, type SimFeatures } from './internal';
import { finalizeExternal } from './external';
import { addFuel, addGold } from './OverdriveSystem';
import { TrackProjector } from './TrackProjector';
import { updateSlipstream } from './Slipstream';
import { RESET_SPEED_KT } from './tuning';
import { KT } from './units';
import { createWorldSystem } from './WorldSystem';

export const GRID_ROW_GAP = 15; // m between grid rows
export const GRID_STAGGER = 7; // m the right-hand column sits behind the left

export function createWorldState(layout: TrackLayout, mode: EventMode): WorldState {
  return {
    time: 0,
    mode,
    leaderLap: 1,
    leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as const, triggeredAt: -1, impactAt: -1 })),
  };
}

export interface SimulationExtras {
  /** Seed of the deterministic RNG handed to world systems. */
  seed?: number;
}

class Simulation implements NetSimulation, SimContext {
  readonly layout: TrackLayout;
  readonly spline: TrackSpline;
  readonly projector: TrackProjector;
  readonly guide: FlightGuideData;
  readonly water: WaterField;
  readonly bus: EventBus;
  readonly world: WorldState;
  readonly mode: EventMode;
  readonly dyns: BoatDyn[] = [];
  readonly boats: BoatState[] = [];
  readonly ev: XYZ = { x: 0, y: 0, z: 0 };
  readonly rng: () => number;
  time = 0;
  /** Network races only (see SimContext.propViewers); undefined keeps the single-player respawn rule. */
  propViewers: readonly number[] | null | undefined = undefined;

  private readonly features: SimFeatures;
  private readonly hullWater: HullWater;
  private readonly ramps: RampPose[];
  /** The poses of bass ramps (def.beat): their live lip height follows the beat clock of this sim's time. */
  private readonly beatRamps: RampPose[];
  private readonly rampCatastrophe: Int16Array;
  /** Per branch: index of the catastrophe that opens it, -1 for a route that always exists. */
  private readonly branchCatastrophe: Int16Array;
  private readonly sampleScratch: WaterSample = createWaterSample();
  private readonly euler = new THREE.Euler();

  constructor(opts: SimulationOptions & SimulationExtras) {
    this.layout = opts.layout;
    this.spline = opts.spline;
    this.projector = new TrackProjector(opts.spline);
    this.guide = createFlightGuide(opts.layout, opts.spline);
    this.water = opts.water;
    this.bus = opts.bus;
    this.mode = opts.mode;
    this.rng = createRng(opts.seed ?? 12345);
    this.world = createWorldState(opts.layout, opts.mode);
    this.branchCatastrophe = new Int16Array(opts.spline.branchCount).fill(-1);
    opts.layout.branches.forEach((def, i) => {
      if (def.catastrophe) {
        this.branchCatastrophe[i] = opts.layout.catastrophes.findIndex((c) => c.id === def.catastrophe);
      }
    });
    this.updateRoutes();
    this.ramps = opts.layout.ramps.map((r) => createRampPose(r, opts.spline));
    this.beatRamps = this.ramps.filter((r) => r.def.beat !== undefined);
    this.driveBeatRamps();
    this.rampCatastrophe = new Int16Array(this.ramps.length).fill(-1);
    this.ramps.forEach((r, i) => {
      if (r.def.catastrophe) {
        this.rampCatastrophe[i] = opts.layout.catastrophes.findIndex((c) => c.id === r.def.catastrophe);
      }
    });
    this.hullWater = new HullWater(this.water, this.ramps, (i) => this.rampActive(i), opts.layout.rampLaunch === 'planar');
    this.features = createWorldSystem(this);
  }

  rampActive(i: number): boolean {
    const c = this.rampCatastrophe[i]!;
    return c < 0 ? this.ramps[i]!.def.catastrophe === undefined : this.world.catastrophes[c]!.phase === 2;
  }

  // ── ISimulation ──

  addBoat(spec: BoatSpec, opts?: { pilot?: string; livery?: number; isPlayer?: boolean }): BoatState {
    if (this.dyns.length >= MAX_BOATS) throw new Error('Simulation: too many boats');
    const id = this.dyns.length;
    const state = createBoatState(id, spec);
    state.pilot = opts?.pilot ?? '';
    state.liveryIndex = opts?.livery ?? 0;
    state.isPlayer = opts?.isPlayer ?? id === 0;
    const d = new BoatDyn(id, state, spec, buildHull(spec));
    this.dyns.push(d);
    this.boats.push(state);
    this.placeOnGrid(state, id, Math.max(1, this.dyns.length));
    return state;
  }

  placeOnGrid(boat: BoatState, slot: number, count: number): void {
    const d = this.dyns[boat.id]!;
    const row = slot >> 1;
    const col = slot & 1;
    const q = createTrackSample();
    let s = this.layout.startS - row * GRID_ROW_GAP - (col === 1 ? GRID_STAGGER : 0);
    if (count <= 1) s = this.layout.startS;
    this.spline.sampleAt(0, s, 0, q);
    const half = Math.min(7.5, q.halfWidth * 0.32);
    const u = count <= 1 ? 0 : col === 0 ? -half : half;
    this.spline.sampleAt(0, s, u, q);
    const x = q.cx + q.rx * u;
    const z = q.cz + q.rz * u;
    this.placeAt(d, x, q.y, z, q.tx, q.ty, q.tz, 0, 0);
    boat.frozen = true;
    boat.finished = false;
    boat.cursor.branch = 0;
    boat.cursor.s = q.s;
    boat.cursor.mainS = q.mainS;
  }

  resetBoat(boat: BoatState, speedKt: number = RESET_SPEED_KT): void {
    const d = this.dyns[boat.id]!;
    const c = boat.cursor;
    const branch = c.branch >= 0 && c.branch < this.spline.branchCount ? c.branch : 0;
    const s = c.branch >= 0 ? c.s : c.mainS;
    const q = createTrackSample();
    this.spline.sampleAt(branch, s, 0, q);
    this.placeAt(d, q.cx, q.cy, q.cz, q.tx, q.ty, q.tz, speedKt * KT, 0.15);
    c.branch = branch;
    c.s = q.s;
    c.mainS = q.mainS;
    this.water.clearWake(boat.id);
    this.ev.x = boat.position.x;
    this.ev.y = boat.position.y;
    this.ev.z = boat.position.z;
    this.bus.emit('reset', boat.id, 0, this.ev);
  }

  grantFuel(boat: BoatState, seconds: number): void {
    addFuel(this.dyns[boat.id]!, seconds, false);
  }

  giveFuel(b: BoatDyn, seconds: number, overflowKick = false): void {
    addFuel(b, seconds, overflowKick);
  }

  launchStart(boat: BoatState, strength: number): void {
    const d = this.dyns[boat.id]!;
    boat.frozen = false;
    const k = clamp(strength, 0, 1);
    d.refreshBasis();
    const hl = Math.hypot(d.fx, d.fz) || 1;
    const kick = 20 * k;
    boat.velocity.x += (d.fx / hl) * kick;
    boat.velocity.z += (d.fz / hl) * kick;
    boat.velocity.y += 4.5 * k;
  }

  setLeaderProgress(lap: number, mainS: number): void {
    this.world.leaderLap = lap;
    this.world.leaderMainS = mainS;
    this.features.setLeaderProgress(lap, mainS);
  }

  step(inputs: readonly BoatInput[], dt: number): void {
    if (!(dt > 0)) return;
    this.time += dt;
    this.world.time = this.time;
    this.driveBeatRamps(); // before any hull step
    let eventsActive = false;
    const events = this.water.events;
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      if (e.active && this.time <= e.t0 + e.duration) {
        eventsActive = true;
        break;
      }
    }
    const boats = this.dyns;
    const n = boats.length;
    this.features.beginTick(dt);
    this.updateRoutes();
    updateSlipstream(this, dt);
    for (let i = 0; i < n; i++) {
      const d = boats[i]!;
      if (d.external !== null) {
        d.external.drive(d, this.time, dt);
        continue;
      }
      const input = inputs[i]!;
      if (input.reset) {
        input.reset = false;
        this.resetBoat(d.state);
      }
      this.features.preBoat(d, dt);
      stepBoat(this, this.hullWater, d, input, dt, eventsActive);
    }
    for (let i = 0; i < n; i++) {
      const d = boats[i]!;
      if (d.external === null) this.features.postBoat(d, dt);
      else if (!d.ghost) this.features.proxySweep(d);
    }
    this.features.pairs(dt);
    for (let i = 0; i < n; i++) {
      const d = boats[i]!;
      if (d.external === null) {
        finalizeBoat(this, d, dt);
      } else {
        d.external.afterPairs(d, this.time, dt);
        finalizeExternal(this, d, dt);
      }
    }
    this.features.endTick(dt);
  }

  // ── NetSimulation (multiplayer; inert unless a boat is made external) ──

  setExternal(id: number, driver: ExternalDriver | null): void {
    const d = this.dyns[id];
    if (!d) return;
    d.external = driver;
    if (driver === null) d.ghost = false;
  }

  setGhost(id: number, on: boolean): void {
    const d = this.dyns[id];
    if (!d || d.ghost === on) return;
    d.ghost = on;
    if (on) this.water.clearWake(id);
  }

  isGhost(id: number): boolean {
    return this.dyns[id]?.ghost ?? false;
  }

  setPropViewers(viewers: readonly number[] | null | undefined): void {
    this.propViewers = viewers;
  }

  applyPickup(index: number, at: number, by: number): boolean {
    return this.features.net.applyPickup(index, at, by);
  }

  applyBreak(index: number, at: number, by: number): boolean {
    return this.features.net.applyBreak(index, at, by);
  }

  applyHazard(index: number, at: number, by: number): boolean {
    return this.features.net.applyHazard(index, at, by);
  }

  applyCatastrophe(index: number, triggeredAt: number, impactAt: number): void {
    this.features.net.applyCatastrophe(index, triggeredAt, impactAt);
  }

  applySmash(attacker: number, victim: number, k: number, side: 1 | -1, rx: number, rz: number): boolean {
    return this.features.net.applySmash(attacker, victim, k, side, rx, rz);
  }

  applyBump(boat: number, other: number, dvx: number, dvz: number, dyaw: number): void {
    this.features.net.applyBump(boat, other, dvx, dvz, dyaw);
  }

  lastContactAt(a: number, b: number): number {
    return this.features.net.lastContactAt(a, b);
  }

  lastAegisAt(a: number, b: number): number {
    return this.features.net.lastAegisAt(a, b);
  }

  muteContact(a: number, b: number, until: number): void {
    this.features.net.muteContact(a, b, until);
  }

  restoreProp(kind: 'break' | 'hazard', index: number): boolean {
    return this.features.net.restoreProp(kind, index);
  }

  isProvisionalBreak(index: number): boolean {
    return this.features.net.isProvisionalBreak(index);
  }

  /** Write each bass ramp's height for the current sim time. Only the pose changes: the shared def never does. */
  private driveBeatRamps(): void {
    const list = this.beatRamps;
    for (let i = 0; i < list.length; i++) {
      const pose = list[i]!;
      pose.height = beatRampHeight(pose.def, this.time);
    }
  }

  /**
   * Does branch `i` exist yet? A route with no catastrophe always does; one that a catastrophe opens (the Breakwater
   * Leap, the Organ Pipes) does only once it has landed. Until then the hulls cannot project onto it (updateRoutes),
   * and the water layer should not draw its water either: it asks here, per route, on the sim's own clock.
   */
  routeOpen(i: number): boolean {
    const c = this.branchCatastrophe[i];
    return c === undefined || c < 0 || this.world.catastrophes[c]!.phase === 2;
  }

  /** Routes that a catastrophe opens (the Breakwater Leap) are invisible to the hulls until it has landed. */
  private updateRoutes(): void {
    const hidden = this.projector.hidden;
    for (let i = 0; i < hidden.length; i++) {
      if (this.branchCatastrophe[i]! >= 0) hidden[i] = this.routeOpen(i) ? 0 : 1;
    }
  }

  // ── SimContext ──

  grantGold(b: BoatDyn, hyperSeconds: number): void {
    addGold(b, hyperSeconds);
  }

  startTumble(b: BoatDyn, seconds: number, spinPitch: number, spinYaw: number, spinRoll: number): void {
    const s = b.state;
    b.refreshBasis();
    s.tumble = Math.max(s.tumble, seconds);
    s.angularVelocity.x += b.rx * spinPitch + b.ux * spinYaw - b.fx * spinRoll;
    s.angularVelocity.y += b.ry * spinPitch + b.uy * spinYaw - b.fy * spinRoll;
    s.angularVelocity.z += b.rz * spinPitch + b.uz * spinYaw - b.fz * spinRoll;
    b.righting = 0;
  }

  waterHeightAt(x: number, y: number, z: number, b: BoatDyn | null): number {
    return this.water.sample(
      x, y, z, this.time, b ? b.state.cursor : null, this.sampleScratch, b ? b.id : -1,
    ).height;
  }

  // ── helpers ──

  /** Put a boat at (x,z) on the water, heading along the track tangent (tx,ty,tz), speed m/s, extra lift. */
  private placeAt(
    d: BoatDyn, x: number, baseY: number, z: number, tx: number, ty: number, tz: number, speed: number, lift: number,
  ): void {
    const s = d.state;
    const h = Math.hypot(tx, tz) || 1;
    const yaw = Math.atan2(-tx / h, -tz / h);
    const pitch = Math.atan2(ty, h);
    s.quaternion.setFromEuler(this.euler.set(pitch, yaw, 0, 'YXZ'));
    const y = this.waterHeightAt(x, baseY + 1, z, null) + lift;
    s.position.set(x, y, z);
    s.velocity.set((tx / h) * speed * Math.cos(pitch), Math.sin(pitch) * speed, (tz / h) * speed * Math.cos(pitch));
    s.angularVelocity.set(0, 0, 0);
    s.prevPosition.copy(s.position);
    s.prevQuaternion.copy(s.quaternion);
    s.yaw = yaw;
    s.pitch = pitch;
    s.roll = 0;
    s.speed = Math.hypot(s.velocity.x, s.velocity.z);
    s.forwardSpeed = speed;
    s.airborne = false;
    s.airTime = 0;
    s.immersion = 1;
    s.tumble = 0;
    s.slamEnergy = 0;
    s.chainWindow = 0;
    s.vaultCharge = 0;
    s.steer = 0;
    s.throttle = 0;
    s.wallContact = 0;
    d.refreshBasis();
    d.filterReady = false;
    this.hullWater.forget(d.id);
    d.sternWet = 1;
    d.noHug = false;
    d.rampFrom = -1;
    d.launchCeil = Infinity;
    d.refundCap = 0.5;
    d.odLatch = false;
    d.inFlight = false;
    d.flightTicks = 0;
    d.sternDry = false;
    d.wetT = 1;
    d.righting = 0;
    d.vaultPhase = 0;
    d.vaultDip = 0;
    d.vaultCooldown = 0;
    d.jumpHeldUntil = -1;
    d.diveKick = 0;
    d.probeWet.fill(1);
    d.probeWet[1] = 0;
    d.extAx = d.extAy = d.extAz = 0;
  }
}

export function createSimulation(opts: SimulationOptions & SimulationExtras): ISimulation & NetSimulation {
  return new Simulation(opts);
}

export type { Simulation };
