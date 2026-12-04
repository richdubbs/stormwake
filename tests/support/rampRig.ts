/**
 * Ramp measurement rig: drives one boat over one ramp of a real course in the real simulation and measures what
 * happened. Used by the ramp regression tests and by the audit (tests/ramp-audit.audit.test.ts).
 *
 * The pilot is not the scripted autopilot. `human` has a reaction delay, steers like a keyboard (full lock either way,
 * tapped), starts off the line with a small heading error and holds a chosen approach speed. `perfect` has no delay and
 * analogue steering. `rival` flies the same line with the same inputs but the boat is not the player's (rivals get no
 * player-only physics).
 */
import * as THREE from 'three/webgpu';
import { BOAT_BY_ID } from '../../src/boats/boatCatalog';
import { beatRampHeight } from '../../src/core/beatClock';
import { createRng } from '../../src/core/math';
import {
  FIXED_DT, KT, MAX_FUEL, createTrackSample, createWaterSample, type BoatId, type PlayableTrackId, type RampDef,
  type TrackLayout,
} from '../../src/core/types';
import { aLatFor } from '../../src/physics/tuning';
import { createRig, type Rig } from '../../src/physics/testing';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { getTrackLayout } from '../../src/tracks/layouts';
import { createRampPose, rampSurfaceHeight, type RampPose } from '../../src/tracks/ramps';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';

const DEG = Math.PI / 180;

export type VaultTiming = 'none' | 'early' | 'good' | 'late' | 'tooLate';
export type PilotKind = 'human' | 'perfect' | 'rival';

/** Seconds relative to the moment the hull centre crosses the lip at which the Surge Vault button goes down. */
export const VAULT_PRESS_AT: Record<Exclude<VaultTiming, 'none'>, number> = {
  early: -0.7, good: -0.1, late: 0.08, tooLate: 0.4,
};

export interface RampTrial {
  /** Called each tick with the boat state (debugging). */
  onTick?: (k: number, info: { along: number; across: number; speedKt: number; y: number; vy: number; air: boolean; u: number; steer: number; waterY: number; deckY: number }) => void;
  track: PlayableTrackId;
  ramp: number;
  boat?: BoatId;
  /** Speed (kt) the pilot holds on the way in. With `flatOut` it is only the speed the hull starts at. */
  speedKt: number;
  /** Full throttle all the way (cruise speed). Default: the pilot holds `speedKt` with the throttle. */
  flatOut?: boolean;
  /** Metres right of the ramp's centre line that the pilot is aiming for. */
  lane?: number;
  /** Metres right of the line the hull starts. Default: `lane` plus a human wobble. */
  startLane?: number;
  /** Heading error at the start, degrees (+ right of the ramp's axis). */
  headingDeg?: number;
  overdrive?: boolean;
  vault?: VaultTiming;
  pilot?: PilotKind;
  /** Metres between the start and the foot of the ramp. */
  runUp?: number;
  /** Seconds of idle simulation first: moves the beat phase, lets a catastrophe's waves play out. */
  warmS?: number;
  seed?: number;
  /** Reaction delay (s) of the human pilot. */
  delayS?: number;
}

export interface RampResult {
  trial: RampTrial;
  rampKind: RampDef['kind'];
  rampHeight: number;
  rampLength: number;
  /** Horizontal speed (kt) 25 m before the foot of the ramp. */
  approachKt: number;
  /** Horizontal speed (kt) at the moment the hull left the ramp. */
  leaveKt: number;
  /** Fraction of the approach speed lost between the approach point and leaving the ramp. */
  speedLoss: number;
  /** A flight started at the ramp (within the footprint or 1 s past the lip). */
  launched: boolean;
  /** Seconds of that flight, until the hull has been wet for 0.1 s. */
  airS: number;
  /** Highest point of that flight above the water under the hull, m. */
  heightM: number;
  /** Horizontal distance flown, m. */
  distM: number;
  /** Peak vertical speed seen on the ramp or at the lip, m/s. */
  peakVy: number;
  landed: boolean;
  /** Where it came down: lateral offset from the track centre (m), the channel half width there, branch. */
  landU: number;
  landHalfWidth: number;
  landBranch: number;
  landInside: boolean;
  /** Land event grade 0 clean | 1 heavy | 2 nose-dive, -1 none. */
  landGrade: number;
  /** Hull rolled over or started a tumble. */
  tumbled: boolean;
  /** Hits on the way in (wall, boat, smashable, mine) before the hull reached the ramp: they cost speed that is not the ramp's. */
  preHits: number;
  /** Wall hits (collide:wall events) from the start of the ramp to 6 s after the lip. */
  wallHits: number;
  /** Lowest hull height below the ramp surface while over the footprint (m); large = the hull went through it. */
  maxSink: number;
  /** The run would end in a reset: off the course, upside down, or stopped. */
  needsReset: boolean;
  /** Metres from the lip to the landing, along the ramp axis. */
  landAlong: number;
  /** The hull's centre was on the deck (inside its width) at some point: a hull that missed the ramp is not a ramp failure. */
  onDeck: boolean;
  /** Speed (kt) 4 s after landing. */
  exitKt: number;
  vaultFired: boolean;
  ticks: number;
  /** The hull never reached the ramp (steered off, hit something first). */
  missed: boolean;
}

/**
 * The fastest a hull can honestly arrive: the tightest corner on the 150 m before the ramp's lip limits the speed (the
 * hull's lateral grip, aLat, over the corner's radius). A pilot who is flat out into a corner it cannot take is in the
 * wall, and that is the corner's doing, not the ramp's.
 */
export function cornerLimitKt(track: PlayableTrackId, ramp: number, boat: BoatId = 'valkyrie'): number {
  const layout = getTrackLayout(track);
  const def = layout.ramps[ramp]!;
  const spline = new TrackSpline(layout.branches);
  const a = aLatFor(BOAT_BY_ID[boat].handling, BOAT_BY_ID[boat].baseKt) * 0.9;
  const q0 = createTrackSample();
  const q1 = createTrackSample();
  let rMin = Infinity;
  const end = def.s + def.length / 2;
  for (let s = end - 150; s < end - 10; s += 5) {
    spline.sampleAt(def.branch, s, 0, q0);
    spline.sampleAt(def.branch, s + 5, 0, q1);
    let dh = Math.atan2(-q1.tx, -q1.tz) - Math.atan2(-q0.tx, -q0.tz);
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    if (Math.abs(dh) > 1e-4) rMin = Math.min(rMin, 5 / Math.abs(dh));
  }
  return Math.sqrt(a * rMin) / KT;
}

export function trackWaves(track: PlayableTrackId) {
  return TRACK_BY_ID[track].waves;
}

interface Ring { x: Float64Array; z: Float64Array; yaw: Float64Array; n: number; head: number }

/** The ramps (and routes) that a catastrophe makes: open the catastrophe `ago` seconds in the past so that they exist. */
function openCatastrophes(rig: Rig, def: RampDef, layout: TrackLayout, ago: number): void {
  const ids = new Set<string>();
  if (def.catastrophe) ids.add(def.catastrophe);
  const route = layout.branches[def.branch]?.catastrophe;
  if (route) ids.add(route);
  const sim = rig.sim as unknown as { applyCatastrophe(i: number, triggeredAt: number, impactAt: number): void };
  for (const id of ids) {
    const i = layout.catastrophes.findIndex((c) => c.id === id);
    if (i < 0) throw new Error(`ramp or route names unknown catastrophe ${id}`);
    const now = rig.sim.time;
    sim.applyCatastrophe(i, now - ago - 1, now - ago);
  }
}

export function runRampTrial(t: RampTrial): RampResult {
  const layout = getTrackLayout(t.track);
  const def = layout.ramps[t.ramp]!;
  const boatId = t.boat ?? 'valkyrie';
  const pilot = t.pilot ?? 'human';
  const rig = createRig({ layout, waves: trackWaves(t.track), boats: [boatId], seed: t.seed ?? 1 });
  const b = rig.boats[0]!;
  const inp = rig.inputs[0]!;
  const rng = createRng((t.seed ?? 1) * 7919 + t.ramp);
  const pose: RampPose = createRampPose(def, rig.spline);
  const L = def.length;
  const W = def.width;
  const runUp = t.runUp ?? 70;

  // The wake of other boats does not exist; the clock does. Idle (frozen on the grid) to move the beat phase.
  const warm = t.warmS ?? 0;
  const ticksWarm = Math.round(warm / FIXED_DT);
  b.frozen = true;
  for (let k = 0; k < ticksWarm; k++) rig.sim.step(rig.inputs, FIXED_DT);
  b.frozen = false;
  openCatastrophes(rig, def, layout, 25);
  if (!rig.sim.time) rig.sim.step(rig.inputs, FIXED_DT);

  // ── Place the hull: on the track runUp metres before the ramp's foot, off the line by startLane, heading off ──
  const lane = t.lane ?? 0;
  const wobble = pilot === 'human' ? (rng() - 0.5) * 2 * Math.min(4, W * 0.3) : 0;
  const startLane = t.startLane ?? lane + wobble;
  const headingErr = (t.headingDeg ?? (pilot === 'human' ? (rng() - 0.5) * 6 : 0)) * DEG;
  // Start runUp metres of track before the ramp's foot, on the track tangent, off the line by startLane.
  const s0 = def.s - L / 2 - runUp;
  b.cursor.branch = def.branch;
  b.cursor.s = s0;
  b.cursor.mainS = s0;
  rig.sim.resetBoat(b, Math.max(30, t.speedKt));
  const q0 = rig.spline.sampleAt(def.branch, s0, 0, createTrackSample());
  const uStart = def.u + startLane;
  const x0 = q0.cx + q0.rx * uStart;
  const z0 = q0.cz + q0.rz * uStart;
  const tmpW = createWaterSample();
  const y0 = rig.water.sample(x0, b.position.y + 1, z0, rig.sim.time, b.cursor, tmpW, 0).height + 0.15;
  const th = Math.hypot(q0.tx, q0.tz) || 1;
  const heading = Math.atan2(-q0.tx / th, -q0.tz / th) - headingErr; // turned right by headingErr
  b.position.set(x0, y0, z0);
  b.prevPosition.copy(b.position);
  const fxh = -Math.sin(heading), fzh = -Math.cos(heading);
  b.quaternion.setFromEuler(new THREE.Euler(0, heading, 0, 'YXZ'));
  b.prevQuaternion.copy(b.quaternion);
  const v0 = t.speedKt * KT;
  b.velocity.set(fxh * v0, 0, fzh * v0);
  b.cursor.branch = def.branch;
  // Let the hull settle on the water for 0.5 s at the held speed before the clock for the pilot starts.
  const fuel = t.overdrive ? MAX_FUEL : b.fuel;
  b.fuel = fuel;
  if (pilot === 'rival') b.isPlayer = false;

  const events: { type: string; value: number; value2: number; t: number }[] = [];
  let walls = 0;
  let preHits = 0;
  let enteredAt = -1;
  const off = rig.bus.onAny((e) => {
    if (e.boat !== 0) return;
    if (e.type === 'collide:wall') walls++;
    if (enteredAt < 0 && (e.type === 'collide:wall' || e.type === 'break' || e.type === 'explode' || e.type === 'collide:boat')) preHits++;
    if (e.type === 'land' || e.type === 'launch' || e.type === 'vault' || e.type === 'reset') {
      events.push({ type: e.type, value: e.value, value2: e.value2, t: rig.sim.time });
    }
  });

  // ── The pilot ──
  const delay = pilot === 'perfect' ? 0 : t.delayS ?? 0.2;
  const ringN = Math.max(2, Math.ceil(delay / FIXED_DT) + 2);
  const ring: Ring = { x: new Float64Array(ringN), z: new Float64Array(ringN), yaw: new Float64Array(ringN), n: ringN, head: 0 };
  for (let i = 0; i < ringN; i++) { ring.x[i] = x0; ring.z[i] = z0; ring.yaw[i] = heading; }
  const keyboard = pilot !== 'perfect';
  let keyDir = 0; // -1, 0, +1
  let keyHold = 0; // s left before the key may change
  let noise = 0;
  const odLead = 2.6; // s before the ramp foot the boost goes down
  const vaultAt = t.vault && t.vault !== 'none' ? VAULT_PRESS_AT[t.vault] : null;
  let vaultDown = -1;
  let vaultFired = false;

  // measurements
  let approachKt = -1;
  let leaveKt = -1;
  let lipAt = -1;
  let flightStart = -1;
  let flightEnd = -1;
  let flying = false;
  let dryRun = 0;
  let wetRun = 0;
  let leftDeck = false; // the current run in the air began on the ramp itself (not before it: that hull flew over)
  let airS = 0;
  let heightM = 0;
  let peakVy = 0;
  let flightStartX = 0, flightStartZ = 0;
  let distM = 0;
  let landed = false;
  let landU = 0, landHalf = 0, landBranch = -1, landInside = false, landAlong = 0, landGrade = -1;
  let tumbled = false;
  let maxSink = 0;
  let wallsAtEnd = 0;
  let wallsFrom = -1;
  let landTick = -1;
  let exitKt = -1;
  let everNear = false;
  let onDeck = false;
  let slowTicks = 0;
  let upsideDown = false;
  const water = createWaterSample();
  const aimSample = createTrackSample();
  const maxTicks = Math.round((runUp / Math.max(20, t.speedKt * KT) + 14) / FIXED_DT) + 400;

  let k = 0;
  for (; k < maxTicks; k++) {
    // sense (delayed)
    const hx = b.position.x, hz = b.position.z;
    ring.x[ring.head] = hx;
    ring.z[ring.head] = hz;
    ring.yaw[ring.head] = b.yaw;
    ring.head = (ring.head + 1) % ringN;
    const oldest = ring.head; // the slot about to be overwritten holds the oldest sample
    const sx = delay > 0 ? ring.x[oldest]! : hx;
    const sz = delay > 0 ? ring.z[oldest]! : hz;
    const sYaw = delay > 0 ? ring.yaw[oldest]! : b.yaw;

    // geometry relative to the ramp (true state, for measurement)
    const dx = hx - pose.x, dz = hz - pose.z;
    const along = dx * pose.fx + dz * pose.fz; // 0 = ramp centre
    const across = dx * pose.rx + dz * pose.rz;
    const hs = Math.hypot(b.velocity.x, b.velocity.z);
    if (Math.abs(across) < W && Math.abs(along) < L) everNear = true;

    // perceived geometry (delayed): aim at a point on the line, a little way ahead along the track; the last stretch
    // aims straight down the ramp's axis
    const toFootNow = -(along + L / 2);
    const look = Math.max(35, 1.1 * hs);
    let aimX: number, aimZ: number;
    if (lipAt >= 0 && b.sample.branch !== def.branch) {
      // the flight took the hull onto another branch (a jump secret's ledge): follow that branch's middle from there
      const qa = rig.spline.sampleAt(b.sample.branch, b.sample.s + look, 0, aimSample);
      aimX = qa.cx;
      aimZ = qa.cz;
    } else if (lipAt >= 0 && along > L / 2) {
      const qa = rig.spline.sampleAt(def.branch, b.sample.s + look, 0, aimSample);
      aimX = qa.cx + qa.rx * Math.max(-8, Math.min(8, 0.5 * def.u));
      aimZ = qa.cz + qa.rz * Math.max(-8, Math.min(8, 0.5 * def.u));
    } else if (toFootNow < 35 || k < 3) {
      const a = along + look; // ramp-axis coordinate of the aim point
      aimX = pose.x + pose.fx * a + pose.rx * lane;
      aimZ = pose.z + pose.fz * a + pose.rz * lane;
    } else {
      const qa = rig.spline.sampleAt(def.branch, Math.min(def.s - L / 2 - 12, b.sample.s + look), 0, aimSample);
      aimX = qa.cx + qa.rx * (def.u + lane);
      aimZ = qa.cz + qa.rz * (def.u + lane);
    }
    const fxp = -Math.sin(sYaw), fzp = -Math.cos(sYaw);
    const bearing = Math.atan2(-(aimX - sx), -(aimZ - sz)); // yaw that points at the aim point
    let psiErr = bearing - sYaw; // + = aim point is to the left
    while (psiErr > Math.PI) psiErr -= 2 * Math.PI;
    while (psiErr < -Math.PI) psiErr += 2 * Math.PI;
    void fxp; void fzp;
    let steerWant = -2.6 * psiErr;
    if (pilot === 'human') {
      noise += (rng() - 0.5) * 0.02;
      noise *= 0.98;
      steerWant += noise;
    }
    steerWant = Math.max(-1, Math.min(1, steerWant));

    if (keyboard) {
      keyHold -= FIXED_DT;
      if (keyHold <= 0) {
        const dir = steerWant > 0.22 ? 1 : steerWant < -0.22 ? -1 : 0;
        if (dir !== keyDir) {
          keyDir = dir;
          keyHold = 0.1 + rng() * 0.08; // a key is held at least this long
        }
      }
      inp.steer = keyDir;
    } else {
      inp.steer = steerWant;
    }

    // throttle, boost, jump
    const hsKt = hs / KT;
    if (t.flatOut || t.overdrive) inp.throttle = 1;
    else inp.throttle = Math.max(0, Math.min(1, 0.55 + (t.speedKt - hsKt) * 0.06));
    inp.brake = !t.flatOut && !t.overdrive && hsKt > t.speedKt + 12 ? 0.6 : 0;
    const toFoot = -(along + L / 2); // m to the foot (negative once on the ramp)
    inp.boost = !!t.overdrive && toFoot / Math.max(15, hs) < odLead + 1 && lipAt < 0 ||
      (!!t.overdrive && lipAt >= 0 && rig.sim.time - lipAt < 3);
    if (t.overdrive) b.fuel = Math.max(b.fuel, 4);
    if (vaultAt !== null && vaultDown < 0) {
      // time to the lip at the current speed along the axis
      const toLip = (L / 2 - along) / Math.max(10, hs);
      if (toLip <= -vaultAt) vaultDown = k;
    }
    inp.jump = vaultDown >= 0 && k - vaultDown <= Math.round(0.3 / FIXED_DT);
    inp.pitch = 0;

    rig.run(1);
    if (t.onTick) {
      const wy = rig.water.sample(b.position.x, b.position.y, b.position.z, rig.sim.time, b.cursor, water, 0).height;
      pose.height = def.beat ? beatRampHeight(def, rig.sim.time) : def.height;
      const dk = rampSurfaceHeight(pose, b.position.x, b.position.z);
      t.onTick(k, { along, across, speedKt: hsKt, y: b.position.y, vy: b.velocity.y, air: b.airborne, u: b.sample.u, steer: inp.steer, waterY: wy, deckY: dk });
    }

    // ── measure ──
    const now = rig.sim.time;
    const hs2 = Math.hypot(b.velocity.x, b.velocity.z);
    const along2 = (b.position.x - pose.x) * pose.fx + (b.position.z - pose.z) * pose.fz;
    const across2 = (b.position.x - pose.x) * pose.rx + (b.position.z - pose.z) * pose.rz;
    if (approachKt < 0 && along2 >= -L / 2 - 25) approachKt = hs2 / KT;
    if (enteredAt < 0 && along2 >= -L / 2) { enteredAt = now; wallsFrom = walls; }
    if (lipAt < 0 && along2 >= L / 2) lipAt = now;
    if (Math.abs(across2) <= W / 2 - 0.5 && along2 >= -L / 2 + 1 && along2 <= L / 2) onDeck = true;
    if (b.tumble > 0) tumbled = true;
    if (b.roll > 1.8 || b.roll < -1.8) upsideDown = true;
    // vault
    if (vaultDown >= 0 && events.some((ev) => ev.type === 'vault')) vaultFired = true;
    // sink into the ramp
    if (Math.abs(along2) <= L / 2 && Math.abs(across2) <= W / 2) {
      pose.height = def.beat ? beatRampHeight(def, now) : def.height;
      const surf = rampSurfaceHeight(pose, b.position.x, b.position.z);
      if (surf > -1e8) maxSink = Math.max(maxSink, surf - b.position.y);
    }
    if (b.velocity.y > peakVy && enteredAt >= 0 && (lipAt < 0 || now - lipAt < 1)) peakVy = b.velocity.y;

    // flight detection
    const air = b.airborne;
    if (air) { dryRun++; wetRun = 0; } else { wetRun++; dryRun = 0; }
    if (dryRun === 1) leftDeck = Math.abs(across2) <= W / 2 + 0.5 && along2 >= -L / 2 + 2.5;
    if (!flying && enteredAt >= 0 && dryRun >= 6 && leftDeck && (lipAt < 0 || now - lipAt < 1.0)) {
      flying = true;
      flightStart = now - dryRun * FIXED_DT;
      leaveKt = hs2 / KT;
      flightStartX = b.position.x; flightStartZ = b.position.z;
      heightM = 0;
    }
    if (flying) {
      rig.water.sample(b.position.x, b.position.y, b.position.z, now, b.cursor, water, 0);
      const hgt = b.position.y - water.height;
      if (hgt > heightM) heightM = hgt;
      if (wetRun >= 12) {
        flying = false;
        flightEnd = now - wetRun * FIXED_DT;
        airS = flightEnd - flightStart;
        distM = Math.hypot(b.position.x - flightStartX, b.position.z - flightStartZ);
        landed = true;
        landTick = k;
        landU = b.sample.u;
        landHalf = b.sample.halfWidth;
        landBranch = b.sample.branch;
        landInside = Math.abs(landU) <= landHalf + 0.5;
        landAlong = along2 - L / 2;
        const ev = events.filter((x) => x.type === 'land').pop();
        landGrade = ev ? ev.value : -1;
        wallsAtEnd = walls;
      }
    }
    if (landTick >= 0 && k - landTick > Math.round(4 / FIXED_DT)) {
      exitKt = hs2 / KT;
      break;
    }
    if (landTick < 0 && lipAt >= 0 && now - lipAt > 8) break; // never took off: stop eight seconds after the lip
    if (b.speed < 6 * KT && enteredAt >= 0) slowTicks++;
    else slowTicks = 0;
    if (everNear === false && k > Math.round(25 / FIXED_DT)) break;
  }
  off();
  if (!landed && flying) {
    airS = rig.sim.time - flightStart; // still up when the run ended
    distM = Math.hypot(b.position.x - flightStartX, b.position.z - flightStartZ);
  }
  const launched = flightStart >= 0;
  if (exitKt < 0) exitKt = b.speed / KT;
  const wallHits = (landed ? wallsAtEnd : walls) - (wallsFrom >= 0 ? wallsFrom : 0);
  const speedLoss = approachKt > 0 && leaveKt > 0 ? 1 - leaveKt / approachKt : approachKt > 0 ? 1 - (b.speed / KT) / approachKt : 0;
  const offCourse = landed ? !landInside : Math.abs(b.sample.u) > b.sample.halfWidth + 0.5;
  return {
    trial: t, rampKind: def.kind, rampHeight: def.height, rampLength: L,
    approachKt, leaveKt, speedLoss, launched, airS, heightM, distM, peakVy, landed, landU, landHalfWidth: landHalf,
    landBranch, landInside, landGrade, tumbled, wallHits, preHits, maxSink,
    needsReset: tumbled || upsideDown || offCourse || slowTicks > Math.round(2 / FIXED_DT),
    landAlong, exitKt, vaultFired, ticks: k, missed: !everNear || enteredAt < 0, onDeck,
  };
}
