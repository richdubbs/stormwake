import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createBoatState } from '../src/core/state';
import { createRng } from '../src/core/math';
import {
  KT, createTrackSample, createWaterSample,
  type BoatState, type TrackSample, type WaterSampler,
} from '../src/core/types';
import { BOATS } from '../src/boats/boatCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { SKIRT } from '../src/water/WaterMeshBuilder';
import { createChaseCameraRig, type ChaseCameraRig } from '../src/camera/ChaseCameraRig';
import { SpringChannel } from '../src/camera/spring';
import { fbm3, valueNoise1D } from '../src/camera/noise';
import { CAMERA, fovForSpeed } from '../src/camera/tuning';

const DEG = Math.PI / 180;
const layout = createTestLayout();
const spline = new TrackSpline(layout.branches);
const SPEC = BOATS[0]!; // Valkyrie GT: 136 / 186 kt, 8.4 m
const BASE_V = SPEC.baseKt * KT;
const OD_V = SPEC.overdriveKt * KT;
const HALF = SPEC.length / 2;

// ───────────────────────────── helpers ─────────────────────────────

function flatWater(height = 0): WaterSampler {
  return {
    sample(_x, _y, _z, _t, _c, out) {
      out.height = height;
      out.ny = 1;
      return out;
    },
  };
}

function fnWater(fn: (x: number, z: number, t: number) => number): WaterSampler {
  return {
    sample(x, _y, z, t, _c, out) {
      out.height = fn(x, z, t);
      out.ny = 1;
      return out;
    },
  };
}

const scratchTrack = createTrackSample();
/** Surface that follows the track elevation plus travelling waves. */
function trackWater(amp: number): WaterSampler {
  return {
    sample(x, y, z, t, _c, out) {
      spline.project(x, y, z, null, scratchTrack);
      out.height = scratchTrack.y + amp * Math.sin(0.31 * x + 0.23 * z - 1.7 * t) + amp * 0.5 * Math.sin(0.9 * x - 0.6 * z + 2.9 * t);
      out.ny = 1;
      return out;
    },
  };
}

interface Rig {
  camera: THREE.PerspectiveCamera;
  bus: EventBus;
  rig: ChaseCameraRig;
}
function makeRig(): Rig {
  const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
  const bus = new EventBus();
  return { camera, bus, rig: createChaseCameraRig(camera, bus) };
}

function makeBoat(id = 0): BoatState {
  return createBoatState(id, SPEC);
}

/** Straight-line boat at the origin heading -Z (yaw 0), identity orientation. */
function straightBoat(speed: number): BoatState {
  const b = makeBoat();
  b.speed = speed;
  b.forwardSpeed = speed;
  b.velocity.set(0, 0, -speed);
  return b;
}

const IDENT_Q = new THREE.Quaternion();
const ORIGIN = new THREE.Vector3();

function step(
  r: Rig, boat: BoatState, dt: number, time: number, water: WaterSampler = flatWater(),
  pos: THREE.Vector3 = boat.position, quat: THREE.Quaternion = boat.quaternion,
): void {
  r.rig.update(dt, time, boat, pos, quat, spline, water);
}

/** Run n frames of dt on a static boat. Returns the next time. */
function settle(r: Rig, boat: BoatState, seconds: number, t0 = 0, dt = 1 / 60, water: WaterSampler = flatWater()): number {
  let t = t0;
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    t += dt;
    step(r, boat, dt, t, water);
  }
  return t;
}

const forwardOf = (c: THREE.Camera): THREE.Vector3 => new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
const rightOf = (c: THREE.Camera): THREE.Vector3 => new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion);

function allFinite(c: THREE.PerspectiveCamera): boolean {
  const p = c.position;
  const q = c.quaternion;
  return Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w + c.fov);
}

/** Drive the boat along the main branch of the test track. */
const trackSample = createTrackSample();
const eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');
function placeOnTrack(
  boat: BoatState, s: number, u: number, speed: number, opts: { heave?: number; roll?: number } = {},
): TrackSample {
  const q = spline.sampleAt(0, s, u, trackSample);
  boat.position.set(q.cx + q.rx * u, q.y + (opts.heave ?? 0), q.cz + q.rz * u);
  const yaw = Math.atan2(-q.tx, -q.tz);
  const pitch = Math.asin(Math.max(-1, Math.min(1, q.ty)));
  eulerTmp.set(pitch, yaw, opts.roll ?? 0, 'YXZ');
  boat.quaternion.setFromEuler(eulerTmp);
  boat.velocity.set(q.tx * speed, q.ty * speed, q.tz * speed);
  boat.speed = speed * Math.hypot(q.tx, q.tz);
  boat.forwardSpeed = speed;
  boat.yaw = yaw;
  boat.pitch = pitch;
  boat.roll = opts.roll ?? 0;
  Object.assign(boat.sample, q);
  boat.cursor.branch = 0;
  boat.cursor.s = q.s;
  boat.cursor.mainS = q.mainS;
  return q;
}

// ───────────────────────────── spring ─────────────────────────────

describe('SpringChannel', () => {
  it('is frame-rate independent for a smoothly moving target', () => {
    const run = (dt: number): number => {
      const s = new SpringChannel(CAMERA.spring.stiffness, CAMERA.spring.damping, 0);
      const target = (t: number): number => 5 * Math.sin(Math.min(t, 1.2) * 1.3) + 2 * Math.min(t, 1.2);
      for (let i = 1; i <= Math.round(2 / dt); i++) s.step(target(i * dt), dt);
      return s.x;
    };
    const ref = run(1 / 4800);
    for (const dt of [1 / 30, 1 / 60, 1 / 144, 0.05, 0.1]) expect(Math.abs(run(dt) - ref)).toBeLessThan(0.02);
  });

  it('settles on a constant target at every dt, whatever the first jump', () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 144, 0.1]) {
      const s = new SpringChannel(CAMERA.spring.stiffness, CAMERA.spring.damping, 0);
      for (let i = 0; i < Math.round(3 / dt); i++) s.step(5, dt);
      expect(s.x).toBeCloseTo(5, 3);
      expect(Math.abs(s.v)).toBeLessThan(1e-3);
    }
  });

  it('matches fine numeric integration with a moving target (first-order hold is exact for ramps)', () => {
    const k = CAMERA.spring.stiffness;
    const c = CAMERA.spring.damping;
    const target = (t: number): number => 3 * t + 0.4 * Math.sin(2 * t);
    const ref = (() => {
      let x = 0; let v = 0;
      const h = 1 / 20000;
      for (let i = 0; i < 40000; i++) {
        const t = i * h;
        // velocity-feed-forward form is NOT what the channel does: it is the plain spring on the target
        const a = -k * (x - target(t)) - c * v;
        v += a * h;
        x += v * h;
      }
      return x;
    })();
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
      const s = new SpringChannel(k, c, 0);
      s.snap(target(0));
      s.x = 0; s.v = 0;
      const n = Math.round(2 / dt);
      for (let i = 1; i <= n; i++) s.step(target(i * dt), dt);
      expect(Math.abs(s.x - ref)).toBeLessThan(0.02);
    }
  });

  it('has the textbook steady-state lag c/k * v on a ramp, and none with matching feed-forward', () => {
    const k = CAMERA.spring.stiffness;
    const c = CAMERA.spring.damping;
    for (const dt of [1 / 30, 1 / 144]) {
      const plain = new SpringChannel(k, c, 0);
      const ff = new SpringChannel(k, c, 0);
      const half = new SpringChannel(k, c, 0);
      for (let i = 1; i <= Math.round(8 / dt); i++) {
        const target = 10 * i * dt;
        plain.step(target, dt);
        ff.step(target, dt, 10);
        half.step(target, dt, 5);
      }
      const t = 80;
      expect(t - plain.x).toBeCloseTo((c / k) * 10, 3);
      expect(t - ff.x).toBeCloseTo(0, 3);
      expect(t - half.x).toBeCloseTo((c / k) * 5, 3);
    }
  });

  it('is unconditionally stable and ignores dt = 0', () => {
    const s = new SpringChannel(CAMERA.spring.stiffness, CAMERA.spring.damping, 1);
    for (const dt of [0, 1e-9, 1e-6, 0.5, 5, 1e4]) {
      s.step(-3, dt);
      expect(Number.isFinite(s.x) && Number.isFinite(s.v)).toBe(true);
    }
    const before = s.x;
    s.step(100, 0);
    expect(s.x).toBe(before);
    s.step(Number.NaN, 0.1);
    expect(Number.isFinite(s.x)).toBe(true);
  });

  it('handles critical and overdamped regimes', () => {
    for (const [k, c] of [[16, 8], [16, 20], [16, 3]] as const) {
      const s = new SpringChannel(k, c, 0);
      for (let i = 0; i < 600; i++) s.step(2, 1 / 60);
      expect(s.x).toBeCloseTo(2, 3);
    }
  });
});

describe('noise', () => {
  it('is deterministic, bounded and smooth', () => {
    expect(fbm3(12.34, 5)).toBe(fbm3(12.34, 5));
    let maxStep = 0;
    let prev = fbm3(0, 3);
    for (let i = 1; i < 4000; i++) {
      const v = fbm3(i * 0.002, 3);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      maxStep = Math.max(maxStep, Math.abs(v - prev));
      prev = v;
    }
    expect(maxStep).toBeLessThan(0.05);
    expect(valueNoise1D(3, 1)).not.toBe(valueNoise1D(3, 2));
  });
});

// ───────────────────────────── modes and pose ─────────────────────────────

describe('camera modes', () => {
  it('chase: 8.2 m aft of the stern, 2.9 m above it, looking forward', () => {
    const r = makeRig();
    const boat = makeBoat();
    settle(r, boat, 1);
    expect(r.camera.position.x).toBeCloseTo(0, 3);
    expect(r.camera.position.z).toBeCloseTo(HALF + 8.2, 2);
    expect(r.camera.position.y).toBeCloseTo(2.9, 2);
    const f = forwardOf(r.camera);
    expect(f.z).toBeLessThan(-0.98);
    expect(f.y).toBeLessThan(0); // looks slightly down at the boat
  });

  it('arm lengths match the spec table at idle, base speed and Overdrive speed (no speed stretch by default)', () => {
    for (const [mode, aft, up] of [[0, 8.2, 2.9], [1, 6.0, 2.1]] as const) {
      for (const speed of [0, BASE_V * 0.5, BASE_V, OD_V, OD_V * 1.2]) {
        const r = makeRig();
        r.rig.setMode(mode);
        const boat = straightBoat(speed);
        settle(r, boat, 4);
        expect(r.camera.position.z - boat.position.z).toBeCloseTo(HALF + aft, 3);
        expect(r.camera.position.y - boat.position.y).toBeCloseTo(up, 3);
        expect(r.rig.springOffset.z).toBeCloseTo(aft, 3);
      }
    }
    expect(CAMERA.modes[0]!.stretch).toBe(0);
    expect(CAMERA.modes[1]!.stretch).toBe(0);
  });

  it('close action: 6.0 m aft, 2.1 m high; cycle() goes 0 -> 1 -> 2 -> 0', () => {
    const r = makeRig();
    const boat = makeBoat();
    expect(r.rig.mode).toBe(0);
    r.rig.cycle();
    expect(r.rig.mode).toBe(1);
    settle(r, boat, 3);
    expect(r.camera.position.z).toBeCloseTo(HALF + 6, 2);
    expect(r.camera.position.y).toBeCloseTo(2.1, 2);
    r.rig.cycle();
    expect(r.rig.mode).toBe(2);
    r.rig.cycle();
    expect(r.rig.mode).toBe(0);
  });

  it('bow waterline: rigid mount 0.9 m above the bow, forward of the stern cams, gain 1.2 on pitch', () => {
    const r = makeRig();
    const boat = makeBoat();
    r.rig.setMode(2);
    settle(r, boat, 2);
    expect(r.camera.position.z).toBeLessThan(0); // ahead of the boat origin (bow = -Z)
    expect(r.camera.position.y).toBeGreaterThan(0.85);
    expect(r.camera.position.y).toBeLessThan(1.6);
    // Pitch the boat nose-up 10 degrees: bow camera follows ~1.2x (plus the small trim bias).
    boat.quaternion.setFromEuler(new THREE.Euler(10 * DEG, 0, 0, 'YXZ'));
    settle(r, boat, 0.2, 2);
    const e = new THREE.Euler().setFromQuaternion(r.camera.quaternion, 'YXZ');
    // 1.2 * 10 deg, minus the 3 deg planing trim.
    expect(e.x / DEG).toBeGreaterThan(8.5);
    expect(e.x / DEG).toBeLessThan(9.5);
  });

  it('chase cameras follow heading fully but pitch/roll only partially', () => {
    const r = makeRig();
    const boat = makeBoat();
    settle(r, boat, 1);
    const base = r.camera.position.clone();
    // 90 degree heading change (positive yaw turns left: bow toward -X): camera swings behind the new heading.
    boat.quaternion.setFromEuler(new THREE.Euler(0, 90 * DEG, 0, 'YXZ'));
    settle(r, boat, 0.6, 1);
    expect(r.camera.position.x).toBeGreaterThan(HALF + 8 - 0.3);
    expect(Math.abs(r.camera.position.z)).toBeLessThan(0.4);
    expect(base.z).toBeGreaterThan(10);
    // 30 degree pitch only moves the arm by a fraction.
    const r2 = makeRig();
    const b2 = makeBoat();
    settle(r2, b2, 1);
    b2.quaternion.setFromEuler(new THREE.Euler(30 * DEG, 0, 0, 'YXZ'));
    settle(r2, b2, 1.5, 1);
    const dy = r2.camera.position.y - 2.9;
    expect(dy).toBeLessThan(0); // arm rotates down as the bow lifts
    expect(Math.abs(dy)).toBeLessThan(12.4 * Math.sin(30 * DEG)); // far less than a rigid mount would give
  });

  it('survives junk setMode input', () => {
    const r = makeRig();
    const rig = r.rig;
    rig.setMode(99);
    expect(rig.mode).toBe(2);
    rig.setMode(-4);
    expect(rig.mode).toBe(0);
    rig.setMode(Number.NaN);
    expect(rig.mode).toBe(0);
    rig.setMode(1.4);
    expect(rig.mode).toBe(1);
    rig.setMode(undefined as unknown as number);
    expect(rig.mode).toBe(0);
    rig.setMode(Infinity);
    expect(rig.mode).toBe(0);
    const boat = makeBoat();
    rig.setMode(2);
    settle(r, boat, 0.5);
    expect(allFinite(r.camera)).toBe(true);
  });

  it('chase <-> close switches glide (no pop); the bow camera is a cut and cutting back is already settled', () => {
    const r = makeRig();
    const boat = straightBoat(30);
    let t = settle(r, boat, 1);
    let prev = r.camera.position.clone();
    let maxJump = 0;
    for (const m of [1, 0, 1, 0]) {
      r.rig.setMode(m);
      for (let i = 0; i < 90; i++) {
        t += 1 / 60;
        step(r, boat, 1 / 60, t);
        maxJump = Math.max(maxJump, r.camera.position.distanceTo(prev));
        prev = r.camera.position.clone();
      }
    }
    expect(maxJump).toBeLessThan(0.12);
    // Into the bow camera and out again: the chase springs kept tracking, so no glide is needed.
    r.rig.setMode(2);
    t = settle(r, boat, 0.5, t);
    expect(r.camera.position.z).toBeLessThan(0);
    r.rig.setMode(0);
    t += 1 / 60;
    step(r, boat, 1 / 60, t);
    expect(r.camera.position.z - boat.position.z).toBeCloseTo(HALF + 8.2 + CAMERA.modes[0]!.stretch * (30 / BASE_V), 1);
  });
});

// ───────────────────────────── frame-rate independence ─────────────────────────────

const openLayout = createTestLayout();
for (const b of openLayout.branches) for (const p of b.points) p.wall = 'open';
const openSpline = new TrackSpline(openLayout.branches);

const FINE = 1 / 1440;
const SCRIPT_SECONDS = 16;
interface ScriptTable { x: Float64Array; z: Float64Array }
function buildScript(): ScriptTable {
  const n = Math.round(SCRIPT_SECONDS / FINE) + 1;
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const yawAt = (t: number): number => 0.35 * Math.sin(0.9 * t);
  const vAt = (t: number): number => 55 + 20 * Math.sin(0.37 * t);
  for (let i = 1; i < n; i++) {
    const tm = (i - 0.5) * FINE;
    x[i] = x[i - 1]! - Math.sin(yawAt(tm)) * vAt(tm) * FINE;
    z[i] = z[i - 1]! - Math.cos(yawAt(tm)) * vAt(tm) * FINE;
  }
  return { x, z };
}
const SCRIPT = buildScript();

function runScripted(fps: number, sampleTimes: number[]): Array<{ rel: THREE.Vector3; fov: number; bank: number; frame: number }> {
  const r = makeRig();
  const boat = makeBoat();
  const dt = 1 / fps;
  const out: Array<{ rel: THREE.Vector3; fov: number; bank: number; frame: number }> = [];
  const frames = Math.round(SCRIPT_SECONDS * fps);
  for (let k = 1; k <= frames; k++) {
    const t = k * dt;
    const idx = Math.round(t / FINE);
    const yaw = 0.35 * Math.sin(0.9 * t);
    const yawRate = 0.35 * 0.9 * Math.cos(0.9 * t);
    const v = 55 + 20 * Math.sin(0.37 * t);
    boat.position.set(SCRIPT.x[idx]!, 0.25 * Math.sin(1.9 * t), SCRIPT.z[idx]!);
    boat.quaternion.setFromEuler(new THREE.Euler(0.05 * Math.sin(1.3 * t), yaw, 0.08 * Math.sin(0.7 * t), 'YXZ'));
    boat.velocity.set(-Math.sin(yaw) * v, 0, -Math.cos(yaw) * v);
    boat.speed = v;
    boat.angularVelocity.set(0, yawRate, 0);
    boat.steer = Math.max(-1, Math.min(1, -yawRate / 0.5));
    boat.airTime = t >= 8 && t < 9.5 ? t - 8 : 0;
    boat.sample.slope = 0;
    r.rig.update(dt, t, boat, boat.position, boat.quaternion, openSpline, flatWater());
    for (const st of sampleTimes) {
      if (Math.abs(t - st) < dt * 0.25) {
        out.push({
          rel: r.camera.position.clone().sub(boat.position),
          fov: r.camera.fov,
          bank: r.rig.bankDeg,
          frame: r.rig.framing,
        });
      }
    }
  }
  return out;
}

describe('frame-rate independence', () => {
  const times = [6, 12, 14, 16];
  const a = runScripted(30, times);
  const b = runScripted(60, times);
  const c = runScripted(144, times);

  it('camera trajectory relative to the boat agrees across 30 / 60 / 144 fps', () => {
    expect(a.length).toBe(times.length);
    expect(b.length).toBe(times.length);
    expect(c.length).toBe(times.length);
    for (let i = 0; i < times.length; i++) {
      // The closed-form first-order-hold spring agrees to well under a millimetre-scale tolerance here.
      expect(a[i]!.rel.distanceTo(c[i]!.rel)).toBeLessThan(0.005);
      expect(b[i]!.rel.distanceTo(c[i]!.rel)).toBeLessThan(0.005);
      expect(Math.abs(a[i]!.fov - c[i]!.fov)).toBeLessThan(0.1);
      expect(Math.abs(b[i]!.fov - c[i]!.fov)).toBeLessThan(0.1);
      expect(Math.abs(a[i]!.bank - c[i]!.bank)).toBeLessThan(0.15);
    }
  });

  it('even through a landing discontinuity the rates stay within a few cm', () => {
    const t = [10];
    const x = runScripted(30, t)[0]!;
    const y = runScripted(60, t)[0]!;
    const z = runScripted(144, t)[0]!;
    expect(x.rel.distanceTo(z.rel)).toBeLessThan(0.08);
    expect(y.rel.distanceTo(z.rel)).toBeLessThan(0.05);
  });

  it('includes a non-trivial motion: the camera really swings and banks', () => {
    const banks = [a, b, c].flatMap((arr) => arr.map((s) => Math.abs(s.bank)));
    expect(Math.max(...banks)).toBeGreaterThan(1);
  });
});

// ───────────────────────────── robustness ─────────────────────────────

describe('robustness', () => {
  it('never produces NaN / Infinity for any dt', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    let t = 0;
    for (const dt of [0, 1e-6, 1 / 60, 0.5, 5, 0, 1e-9, 0.1, 1e3, -1, Number.NaN, Infinity, 1 / 144]) {
      t += Number.isFinite(dt) && dt > 0 ? Math.min(dt, 1) : 0.01;
      boat.position.z -= 0.5;
      step(r, boat, dt, t);
      expect(allFinite(r.camera)).toBe(true);
      expect(Math.abs(r.camera.quaternion.length() - 1)).toBeLessThan(1e-6);
    }
  });

  it('dt = 0 changes no state (pose is a pure function of the boat pose)', () => {
    const r = makeRig();
    const boat = straightBoat(80);
    boat.steer = 0.7;
    boat.angularVelocity.set(0, -0.5, 0);
    let t = settle(r, boat, 0.6);
    const before = r.camera.position.clone();
    const fov = r.camera.fov;
    const offset = r.rig.springOffset.clone();
    for (let i = 0; i < 20; i++) step(r, boat, 0, t);
    t += 0;
    expect(r.camera.position.distanceTo(before)).toBeLessThan(1e-9);
    expect(r.camera.fov).toBe(fov);
    expect(r.rig.springOffset.distanceTo(offset)).toBe(0);
  });

  it('keeps the previous good pose when the boat pose is NaN, and accepts zero / un-normalised quaternions', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    let t = settle(r, boat, 0.5);
    const good = r.camera.position.clone();
    boat.position.set(Number.NaN, 0, 0);
    for (let i = 0; i < 5; i++) { t += 1 / 60; step(r, boat, 1 / 60, t); }
    expect(allFinite(r.camera)).toBe(true);
    expect(r.camera.position.distanceTo(good)).toBeLessThan(4); // stays near the last good pose
    boat.position.set(0, 0, 0);
    const zeroQ = new THREE.Quaternion(0, 0, 0, 0);
    step(r, boat, 1 / 60, t + 1 / 60, flatWater(), boat.position, zeroQ);
    expect(allFinite(r.camera)).toBe(true);
    const big = new THREE.Quaternion(0, 5, 0, 5);
    step(r, boat, 1 / 60, t + 2 / 60, flatWater(), boat.position, big);
    expect(allFinite(r.camera)).toBe(true);
    const nanQ = new THREE.Quaternion(Number.NaN, 0, 0, 1);
    step(r, boat, 1 / 60, t + 3 / 60, flatWater(), boat.position, nanQ);
    expect(allFinite(r.camera)).toBe(true);
    // The original orientation is untouched by the sanitising.
    expect(boat.quaternion.equals(IDENT_Q)).toBe(true);
  });

  it('tolerates NaN boat fields, speed 0 and an unknown cursor', () => {
    const r = makeRig();
    const boat = makeBoat();
    boat.speed = Number.NaN;
    boat.steer = Number.NaN;
    boat.airTime = Number.NaN;
    boat.velocity.set(Number.NaN, Number.POSITIVE_INFINITY, 0);
    boat.angularVelocity.set(Number.NaN, 0, 0);
    boat.sample.slope = Number.NaN;
    boat.sample.ty = Number.NaN;
    boat.cursor.branch = -1;
    boat.cursor.s = Number.NaN;
    boat.cursor.mainS = Number.NaN;
    settle(r, boat, 0.5);
    expect(allFinite(r.camera)).toBe(true);
    // A sampler that returns NaN heights is ignored rather than propagated.
    const nanWater = fnWater(() => Number.NaN);
    settle(r, boat, 0.2, 0.5, 1 / 60, nanWater);
    expect(allFinite(r.camera)).toBe(true);
  });

  it('looks at a still boat from a stable pose (speed 0 does not jitter)', () => {
    const r = makeRig();
    const boat = makeBoat();
    settle(r, boat, 1);
    const p = r.camera.position.clone();
    const t = settle(r, boat, 2, 1);
    expect(t).toBeGreaterThan(2.9);
    expect(r.camera.position.distanceTo(p)).toBeLessThan(1e-3);
  });
});

// ───────────────────────────── carve swing and bank ─────────────────────────────

describe('carve swing and bank', () => {
  function carve(steer: number, yawRate: number, speed: number): { lateral: number; bank: number; r: Rig } {
    const r = makeRig();
    const boat = straightBoat(speed);
    boat.steer = steer;
    boat.angularVelocity.set(0, yawRate, 0);
    settle(r, boat, 2.5);
    return { lateral: r.rig.springOffset.x, bank: r.rig.bankDeg, r };
  }

  it('swings out up to 1.4 m and banks up to 6 deg into a right turn at high speed', () => {
    const { lateral, bank } = carve(1, -1.2, BASE_V);
    expect(lateral).toBeLessThan(-1.3); // outside of a right turn = camera moves left
    expect(lateral).toBeGreaterThanOrEqual(-1.4 - 1e-6);
    expect(bank).toBeLessThan(-5.5); // right side down = into the turn
    expect(bank).toBeGreaterThanOrEqual(-6 - 1e-6);
  });

  it('mirrors for a left turn and never exceeds the limits', () => {
    const { lateral, bank } = carve(-1, 1.2, OD_V * 1.2);
    expect(lateral).toBeGreaterThan(1.3);
    expect(lateral).toBeLessThanOrEqual(1.4 + 1e-6);
    expect(bank).toBeGreaterThan(5.5);
    expect(bank).toBeLessThanOrEqual(6 + 1e-6);
  });

  it('is gentle at low speed and absent when going straight', () => {
    expect(Math.abs(carve(1, -1, 5).lateral)).toBeLessThan(0.05);
    expect(Math.abs(carve(0, 0, BASE_V).lateral)).toBeLessThan(1e-6);
    expect(Math.abs(carve(0, 0, BASE_V).bank)).toBeLessThan(1e-6);
  });

  it('the camera actually sits outside the turn and rolls into it', () => {
    const { r } = carve(1, -1.2, BASE_V);
    expect(r.camera.position.x).toBeLessThan(-1.2);
    const roll = new THREE.Euler().setFromQuaternion(r.camera.quaternion, 'YXZ').z / DEG;
    expect(roll).toBeLessThan(-5);
    // Camera right vector tilts downward on the right side (right-side-down).
    expect(rightOf(r.camera).y).toBeLessThan(-0.05);
  });

  it('uses steer alone (anticipation) as well as yaw rate', () => {
    expect(carve(1, 0, BASE_V).lateral).toBeLessThan(-0.6);
    expect(carve(0, -1.5, BASE_V).lateral).toBeLessThan(-0.5);
  });
});

// ───────────────────────────── jump and chute framing ─────────────────────────────

describe('jump and chute framing', () => {
  it('pulls back +2.8 m and pitches down 8..14 degrees after 0.4 s of airtime, then returns', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    let t = settle(r, boat, 1.5);
    const calm = r.camera.position.clone();
    const calmPitch = new THREE.Euler().setFromQuaternion(r.camera.quaternion, 'YXZ').x / DEG;
    boat.airborne = true;
    boat.airTime = 2.0;
    boat.velocity.y = -12;
    t = settle(r, boat, 2, t);
    expect(r.rig.springOffset.z).toBeGreaterThan(8.2 + 2.6);
    expect(r.rig.pitchDownDeg).toBeGreaterThan(8);
    expect(r.rig.pitchDownDeg).toBeLessThanOrEqual(14 + 1e-6);
    const airPitch = new THREE.Euler().setFromQuaternion(r.camera.quaternion, 'YXZ').x / DEG;
    expect(calmPitch - airPitch).toBeGreaterThan(7);
    expect(r.camera.position.z - calm.z).toBeGreaterThan(2.5);
    // Landing: smooth return, no frame-to-frame pop.
    boat.airborne = false;
    boat.airTime = 0;
    boat.velocity.y = 0;
    let prev = r.camera.position.clone();
    let maxJump = 0;
    for (let i = 0; i < 180; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t);
      maxJump = Math.max(maxJump, r.camera.position.distanceTo(prev));
      prev = r.camera.position.clone();
    }
    expect(maxJump).toBeLessThan(0.2); // 2.8 m eased out over ~0.4 s: well under 0.2 m per frame
    expect(r.rig.framing).toBeLessThan(0.01);
    expect(r.camera.position.distanceTo(calm)).toBeLessThan(0.05);
  });

  /** Boat on flat ground that has been airborne for exactly `air` seconds (airTime ramps at 60 fps). */
  function flyFor(air: number, mode = 0): { pull: number; pitch: number; r: Rig } {
    const r = makeRig();
    r.rig.setMode(mode);
    const boat = straightBoat(60);
    let t = settle(r, boat, 1.5);
    const rest = r.rig.springOffset.z;
    const n = Math.round(air * 60);
    boat.airborne = true;
    for (let i = 1; i <= n; i++) {
      t += 1 / 60;
      boat.airTime = i / 60;
      step(r, boat, 1 / 60, t);
    }
    return { pull: r.rig.springOffset.z - rest, pitch: r.rig.pitchDownDeg, r };
  }

  it('framing is in place at normal airtimes: ~full +2.8 m / 8..14 deg for a 1 s jump (chase)', () => {
    const at041 = flyFor(0.41);
    expect(at041.pull).toBeLessThan(0.05); // starts from nothing at the 0.4 s threshold: no pop
    expect(at041.pitch).toBeLessThan(0.3);
    const at06 = flyFor(0.6);
    expect(at06.pull).toBeGreaterThan(0.9);
    expect(at06.pitch).toBeGreaterThan(2.5);
    const at08 = flyFor(0.8);
    expect(at08.pull).toBeGreaterThan(2.0);
    expect(at08.pull).toBeGreaterThan(at06.pull);
    const at10 = flyFor(1.0);
    expect(at10.pull).toBeGreaterThan(2.5);
    expect(at10.pull).toBeLessThanOrEqual(2.8 + 1e-6);
    expect(at10.pitch).toBeGreaterThanOrEqual(8);
    expect(at10.pitch).toBeLessThanOrEqual(14);
    const at20 = flyFor(2.0);
    expect(at20.pull).toBeCloseTo(2.8, 1);
    expect(at20.pitch).toBeGreaterThanOrEqual(8);
    expect(at20.pitch).toBeLessThanOrEqual(14);
  });

  it('close camera keeps its own, smaller pull-back (x0.7 = 1.96 m) with the same pitch', () => {
    const at10 = flyFor(1.0, 1);
    expect(at10.pull).toBeGreaterThan(1.75);
    expect(at10.pull).toBeLessThanOrEqual(1.96 + 1e-6);
    expect(at10.pitch).toBeGreaterThanOrEqual(8);
    expect(flyFor(2.0, 1).pull).toBeCloseTo(1.96, 1);
  });

  it('a steep downhill chute is framed within about a second of entering it', () => {
    const cases: Array<[string, (b: BoatState) => void]> = [
      ['slope field', (b) => { b.sample.slope = 1; }],
      ['track tangent', (b) => { b.sample.ty = -0.55; }],
      ['velocity pitch', (b) => { b.velocity.y = -35; }],
    ];
    for (const [name, apply] of cases) {
      const r = makeRig();
      const boat = straightBoat(60);
      let t = settle(r, boat, 1.5);
      const rest = r.rig.springOffset.z;
      apply(boat);
      t = settle(r, boat, 1.0, t);
      expect(r.rig.springOffset.z - rest, name).toBeGreaterThan(2.6);
      expect(r.rig.pitchDownDeg, name).toBeGreaterThanOrEqual(8);
      expect(r.rig.pitchDownDeg, name).toBeLessThanOrEqual(14);
    }
  });

  it('leaving the jump / chute eases out with bounded speed and acceleration (no pop)', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    boat.airTime = 2;
    boat.airborne = true;
    let t = settle(r, boat, 3);
    boat.airTime = 0;
    boat.airborne = false;
    let prev = r.camera.position.clone();
    let prevStep = 0;
    let maxStep = 0;
    let maxStepChange = 0;
    let prevPitch = r.rig.pitchDownDeg;
    let maxPitchStep = 0;
    for (let i = 0; i < 120; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t);
      const d = r.camera.position.distanceTo(prev);
      maxStep = Math.max(maxStep, d);
      maxStepChange = Math.max(maxStepChange, Math.abs(d - prevStep));
      prevStep = d;
      prev = r.camera.position.clone();
      maxPitchStep = Math.max(maxPitchStep, Math.abs(r.rig.pitchDownDeg - prevPitch));
      prevPitch = r.rig.pitchDownDeg;
    }
    expect(maxStep).toBeLessThan(0.2);
    expect(maxStepChange).toBeLessThan(0.08);
    expect(maxPitchStep).toBeLessThan(1);
  });

  it('does nothing for short hops (airTime <= 0.4 s)', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    boat.airTime = 0.35;
    settle(r, boat, 1.5);
    expect(r.rig.framing).toBeLessThan(0.01);
    expect(r.rig.springOffset.z).toBeCloseTo(8.2 + CAMERA.modes[0]!.stretch * Math.min(1, 60 / BASE_V), 1);
  });

  it('frames steep spillways from slope, tangent and velocity pitch', () => {
    const cases: Array<(b: BoatState) => void> = [
      (b) => { b.sample.slope = 1; },
      (b) => { b.sample.ty = -0.5; },
      (b) => { b.velocity.y = -35; },
    ];
    for (const apply of cases) {
      const r = makeRig();
      const boat = straightBoat(60);
      apply(boat);
      settle(r, boat, 2.5);
      expect(r.rig.framing).toBeGreaterThan(0.8);
      expect(r.rig.pitchDownDeg).toBeGreaterThan(8);
      expect(r.rig.springOffset.z).toBeGreaterThan(10.4);
    }
  });

  it('scales pitch with how steep and long the fall is', () => {
    const run = (airTime: number, vy: number): number => {
      const r = makeRig();
      const boat = straightBoat(60);
      boat.airTime = airTime;
      boat.velocity.y = vy;
      settle(r, boat, 3);
      return r.rig.pitchDownDeg;
    };
    expect(run(0.9, 0)).toBeLessThan(run(3, -25));
    expect(run(3, -25)).toBeLessThanOrEqual(14 + 1e-6);
  });
});

// ───────────────────────────── FOV ─────────────────────────────

describe('field of view', () => {
  function fovAt(speed: number, mutate?: (b: BoatState) => void): number {
    const r = makeRig();
    const boat = straightBoat(speed);
    mutate?.(boat);
    settle(r, boat, 5);
    return r.camera.fov;
  }

  it('is 66 at idle, 76 at base max speed, 89 at the Overdrive ceiling and beyond', () => {
    expect(fovAt(0)).toBeCloseTo(66, 1);
    expect(fovAt(BASE_V)).toBeCloseTo(76, 1);
    expect(fovAt(OD_V)).toBeCloseTo(89, 1);
    expect(fovAt(215 * KT + 40)).toBeCloseTo(89, 1);
    const mid = fovAt((BASE_V + OD_V) / 2);
    expect(mid).toBeGreaterThan(80);
    expect(mid).toBeLessThan(86);
    expect(fovAt(BASE_V / 2)).toBeCloseTo(71, 1);
  });

  it('fovForSpeed is monotone', () => {
    let prev = -1;
    for (let v = 0; v < 130; v += 1) {
      const f = fovForSpeed(v, BASE_V, OD_V);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
  });

  it('writes fov / projection only when it changed by more than 0.01 degrees', () => {
    const r = makeRig();
    let calls = 0;
    const orig = r.camera.updateProjectionMatrix.bind(r.camera);
    r.camera.updateProjectionMatrix = () => { calls++; orig(); };
    const boat = straightBoat(OD_V);
    let t = settle(r, boat, 6);
    const settledCalls = calls;
    t = settle(r, boat, 3, t);
    expect(calls).toBe(settledCalls);
    // Aspect / near / far untouched.
    expect(r.camera.aspect).toBeCloseTo(16 / 9, 6);
    expect(r.camera.near).toBe(0.1);
    expect(r.camera.far).toBe(6000);
    // And it does not rewrite every frame while moving smoothly: far fewer writes than frames.
    boat.velocity.z = -BASE_V; boat.speed = BASE_V;
    const c0 = calls;
    settle(r, boat, 2, t);
    expect(calls - c0).toBeLessThan(120);
    expect(calls - c0).toBeGreaterThan(5);
  });

  it('Overdrive ignition punches past the target FOV in ~160 ms and settles within ~0.5 s', () => {
    const r = makeRig();
    const boat = straightBoat(OD_V);
    boat.overdrive = true;
    let t = settle(r, boat, 6);
    expect(r.camera.fov).toBeCloseTo(89, 1);
    r.bus.emit('overdrive:on', 0);
    let peak = 0;
    let peakT = 0;
    let firstBackT = -1;
    for (let i = 1; i <= 120; i++) {
      t += 1 / 240;
      step(r, boat, 1 / 240, t);
      const over = r.camera.fov - 89;
      if (over > peak) { peak = over; peakT = i / 240; }
      if (peak > 1 && over < 0.05 && firstBackT < 0 && i / 240 > peakT) firstBackT = i / 240;
    }
    expect(peak).toBeGreaterThan(5);
    expect(peak).toBeLessThan(8);
    expect(peakT).toBeLessThan(0.12);
    expect(firstBackT).toBeGreaterThan(0.1);
    expect(firstBackT).toBeLessThan(0.22);
    // 0.5 s after ignition it has settled.
    expect(Math.abs(r.camera.fov - 89)).toBeLessThan(0.15);
    t = settle(r, boat, 1, t, 1 / 60);
    expect(Math.abs(r.camera.fov - 89)).toBeLessThan(0.02);
  });

  /** Settled at the Overdrive ceiling, then ignite at the given offsets (s); returns the FOV excess over 89 per 1/240 s. */
  function ignite(offsets: number[], seconds = 1.2): { peak: number; max: number; series: number[]; r: Rig } {
    const r = makeRig();
    const boat = straightBoat(OD_V);
    boat.overdrive = true;
    let t = settle(r, boat, 6);
    const series: number[] = [];
    let k = 0;
    const n = Math.round(seconds * 240);
    for (let i = 0; i < n; i++) {
      const now = i / 240;
      while (k < offsets.length && offsets[k]! <= now + 1e-9) { r.bus.emit('overdrive:on', 0); k++; }
      t += 1 / 240;
      step(r, boat, 1 / 240, t);
      series.push(r.camera.fov - 89);
    }
    return { peak: Math.max(...series), max: Math.max(...series.map((v) => v + 89)), series, r };
  }

  it('repeated Overdrive ignitions never stack: one punch, FOV capped at overdrive + punch peak', () => {
    const one = ignite([0]).peak;
    expect(one).toBeGreaterThan(5);
    expect(one).toBeLessThan(8);
    // Two within 64 ms, four within 128 ms (the reviewer's cases), and a same-instant burst.
    for (const offsets of [[0, 0.064], [0, 0.043, 0.086, 0.128], [0, 0, 0, 0], [0, 0.02, 0.1, 0.2]]) {
      const res = ignite(offsets);
      expect(res.peak).toBeLessThanOrEqual(one + 0.3);
      expect(res.max).toBeLessThanOrEqual(89 + CAMERA.fov.punchDeg + 0.3);
      expect(res.max).toBeLessThan(96);
    }
    // And it still settles in time after the last one.
    const burst = ignite([0, 0.043, 0.086, 0.128], 1.5);
    expect(Math.abs(burst.series[burst.series.length - 1]!)).toBeLessThan(0.05);
  });

  it('pulsing Overdrive (ignitions ~0.35 s apart) gives a full punch each time', () => {
    const res = ignite([0, 0.35, 0.7], 1.4);
    const window = (a: number, b: number): number => Math.max(...res.series.slice(Math.round(a * 240), Math.round(b * 240)));
    expect(window(0, 0.3)).toBeGreaterThan(5);
    expect(window(0.35, 0.65)).toBeGreaterThan(5);
    expect(window(0.7, 1.0)).toBeGreaterThan(5);
    expect(res.peak).toBeLessThan(8);
  });

  it('the punch is capped below the Overdrive target when slower too (target + punch peak)', () => {
    const r = makeRig();
    const boat = straightBoat(BASE_V * 0.7);
    boat.overdrive = true;
    let t = settle(r, boat, 6);
    const target = r.rig.targetFov;
    let max = 0;
    for (let i = 0; i < 480; i++) {
      if (i % 20 === 0) r.bus.emit('overdrive:on', 0);
      t += 1 / 240;
      step(r, boat, 1 / 240, t);
      max = Math.max(max, r.camera.fov);
    }
    expect(max).toBeLessThanOrEqual(target + CAMERA.fov.punchDeg + 0.3);
  });

  it('ignores other boats ignition', () => {
    const r = makeRig();
    const boat = straightBoat(OD_V);
    const t = settle(r, boat, 6);
    r.bus.emit('overdrive:on', 3);
    settle(r, boat, 0.2, t);
    expect(Math.abs(r.camera.fov - 89)).toBeLessThan(0.05);
  });

  it('look-back cuts to its fixed FOV instantly and the FOV eases back on release (no pop)', () => {
    const r = makeRig();
    const boat = straightBoat(OD_V);
    let t = settle(r, boat, 5);
    const speedFov = r.camera.fov;
    expect(speedFov).toBeCloseTo(89, 1);
    r.rig.setLookBack(true);
    t += 1 / 60;
    step(r, boat, 1 / 60, t);
    expect(r.camera.fov).toBeCloseTo(CAMERA.fov.lookBack, 6);
    r.rig.setLookBack(false);
    let prev = r.camera.fov;
    let maxStep = 0;
    for (let i = 0; i < 90; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t);
      maxStep = Math.max(maxStep, Math.abs(r.camera.fov - prev));
      prev = r.camera.fov;
      if (i === 0) expect(r.camera.fov - CAMERA.fov.lookBack).toBeLessThan(2.5); // first frame: no jump back to 89
    }
    expect(maxStep).toBeLessThan(2.5);
    expect(Math.abs(r.camera.fov - speedFov)).toBeLessThan(0.1);
    // Frame-rate independent: the same wall-clock easing at 144 fps.
    const r2 = makeRig();
    const b2 = straightBoat(OD_V);
    let t2 = settle(r2, b2, 5);
    r2.rig.setLookBack(true);
    t2 += 1 / 144;
    step(r2, b2, 1 / 144, t2);
    r2.rig.setLookBack(false);
    for (let i = 0; i < 36; i++) { t2 += 1 / 144; step(r2, b2, 1 / 144, t2); }
    const r3 = makeRig();
    const b3 = straightBoat(OD_V);
    let t3 = settle(r3, b3, 5);
    r3.rig.setLookBack(true);
    t3 += 1 / 30;
    step(r3, b3, 1 / 30, t3);
    r3.rig.setLookBack(false);
    for (let i = 0; i < 7.5; i++) { t3 += 1 / 30; step(r3, b3, 1 / 30, t3); }
    expect(Math.abs(r2.camera.fov - r3.camera.fov)).toBeLessThan(1.2);
  });

  it('look-back and orbit use fixed FOVs', () => {
    const r = makeRig();
    const boat = straightBoat(OD_V);
    let t = settle(r, boat, 4);
    r.rig.setLookBack(true);
    t = settle(r, boat, 0.1, t);
    expect(r.camera.fov).toBeCloseTo(CAMERA.fov.lookBack, 6);
    r.rig.setLookBack(false);
    t = settle(r, boat, 0.6, t);
    expect(r.camera.fov).toBeGreaterThan(88);
    r.rig.startOrbit(new THREE.Vector3(0, 0, 0));
    expect(r.camera.fov).toBeCloseTo(50, 6);
    r.rig.setOrbitFov(35);
    expect(r.camera.fov).toBeCloseTo(35, 6);
    r.rig.updateOrbit(1 / 60, ORIGIN, 0.1);
    expect(r.camera.fov).toBeCloseTo(35, 6);
    r.rig.endOrbit();
    expect(r.camera.fov).toBeGreaterThan(80);
    expect(t).toBeGreaterThan(0);
  });
});

// ───────────────────────────── water clearance ─────────────────────────────

describe('water clearance', () => {
  it('never renders below water + 0.45 m even when the surface rises 3 m', () => {
    for (const fps of [30, 60, 144]) {
      const r = makeRig();
      const boat = straightBoat(40);
      const water = fnWater((x, z, t) => 3 * Math.min(1, Math.max(0, (t - 1) / 1)) + 0.2 * Math.sin(0.4 * x + 3 * t + 0.3 * z));
      const dt = 1 / fps;
      for (let k = 1; k <= fps * 6; k++) {
        const t = k * dt;
        step(r, boat, dt, t, water);
        const probe = createWaterSample();
        water.sample(r.camera.position.x, r.camera.position.y, r.camera.position.z, t, null, probe);
        expect(r.camera.position.y).toBeGreaterThanOrEqual(probe.height + 0.45 - 1e-9);
      }
    }
  });

  it('survives a one-frame 3 m surge, and eases back down afterwards without a pop', () => {
    const r = makeRig();
    const boat = straightBoat(30);
    let t = settle(r, boat, 1);
    const calmY = r.camera.position.y;
    const surge = fnWater((_x, _z, tt) => (tt > 1.01 && tt < 1.3 ? 4 : 0));
    t += 1 / 60;
    step(r, boat, 1 / 60, t, surge);
    expect(r.camera.position.y).toBeGreaterThanOrEqual(4.45 - 1e-9);
    let prev = r.camera.position.y;
    let maxDrop = 0;
    for (let i = 0; i < 120; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t, surge);
      maxDrop = Math.max(maxDrop, prev - r.camera.position.y);
      prev = r.camera.position.y;
    }
    expect(maxDrop).toBeLessThan(0.4);
    expect(r.camera.position.y).toBeCloseTo(calmY, 1);
  });

  it('stays above a lumpy surface in every mode, with shake and look-back', () => {
    const water = fnWater((x, z, t) => 1.4 * Math.sin(0.6 * x + 2 * t) * Math.cos(0.5 * z));
    const r = makeRig();
    const boat = straightBoat(70);
    let t = 0;
    for (let k = 0; k < 600; k++) {
      t += 1 / 60;
      boat.position.z -= 70 / 60;
      if (k % 120 === 0) r.rig.cycle();
      r.rig.setLookBack(k > 400 && k < 480);
      if (k % 50 === 0) r.bus.emit('aegis', 0, 1, { x: boat.position.x, y: 0, z: boat.position.z - 3 }, 0, 4);
      step(r, boat, 1 / 60, t, water);
      const probe = createWaterSample();
      water.sample(r.camera.position.x, r.camera.position.y, r.camera.position.z, t, null, probe);
      expect(r.camera.position.y).toBeGreaterThanOrEqual(probe.height + 0.45 - 1e-9);
    }
  });
});

describe('the beat course keeps the boat in view', () => {
  const bc = CAMERA.beatCourse;
  /** The same surface as fnWater, as the beat course's WaterField presents itself. */
  const beatWater = (fn: (x: number, z: number, t: number) => number): WaterSampler => Object.assign(fnWater(fn), {
    beatSwellField: {}, beatSwellAt: () => ({ h: 0 }),
  });
  /** A hull that sinks 2.7 m under a flat surface for two seconds, then comes back up, at 60 kt. */
  const dive = (water: WaterSampler): { y: number[]; pose: number[] } => {
    const r = makeRig();
    const boat = straightBoat(60);
    const y: number[] = [];
    const pose: number[] = [];
    for (let k = 1; k <= 360; k++) {
      const t = k / 60;
      boat.position.z -= 60 / 60;
      boat.position.y = t > 2 && t < 4 ? -2.7 * Math.sin(((t - 2) / 2) * Math.PI) : 0;
      step(r, boat, 1 / 60, t, water);
      y.push(r.camera.position.y);
      pose.push(...r.camera.position.toArray(), ...r.camera.quaternion.toArray(), r.camera.fov);
    }
    return { y, pose };
  };

  it('does not change one bit of the view on a course without a beat swell', () => {
    const plain = dive(fnWater(() => 0));
    const shipped = dive(Object.assign(fnWater(() => 0), { beatSwellField: null, beatSwellAt: () => ({ h: 0 }) }));
    expect(shipped.pose).toEqual(plain.pose);
    // and the beat course really does differ once the hull goes under
    expect(dive(beatWater(() => 0)).pose).not.toEqual(plain.pose);
  });

  it('is the ordinary chase view while the boat rides on flat water', () => {
    const a = makeRig();
    const b = makeRig();
    const boat = straightBoat(60);
    settle(a, boat, 2, 0, 1 / 60, fnWater(() => 0));
    settle(b, boat, 2, 0, 1 / 60, beatWater(() => 0));
    expect(b.camera.position.distanceTo(a.camera.position)).toBeLessThan(1e-9);
    expect(b.camera.quaternion.angleTo(a.camera.quaternion)).toBeLessThan(1e-6);
  });

  it('does not follow a hull under the surface, and moves there and back without a jump', () => {
    const plain = dive(fnWater(() => 0));
    const beat = dive(beatWater(() => 0));
    // the shared rig ends up barely over the water at the bottom of the dive
    expect(Math.min(...plain.y.slice(150, 200))).toBeLessThan(1.2);
    expect(Math.min(...beat.y.slice(150, 200))).toBeGreaterThan(2.1);
    for (let i = 1; i < beat.y.length; i++) expect(Math.abs(beat.y[i]! - beat.y[i - 1]!)).toBeLessThan(0.3);
    expect(beat.y[359]!).toBeCloseTo(plain.y[359]!, 1);
  });

  it('lifts over a crest between the lens and the boat until the line to the boat is clear', () => {
    // a 3.5 m hump of water 6 m behind the boat; the lens is about 12 m behind it
    const hump = (_x: number, z: number): number => 3.5 * Math.exp(-(((z - 6) / 1.6) ** 2));
    const clearance = (water: WaterSampler): number => {
      const r = makeRig();
      const boat = straightBoat(0);
      settle(r, boat, 3, 0, 1 / 60, water);
      const target = boat.position.clone().add(new THREE.Vector3(0, bc.targetUp, 0));
      let least = Infinity;
      for (let f = 0; f < 0.75; f += 0.01) {
        const p = r.camera.position.clone().lerp(target, f);
        least = Math.min(least, p.y - hump(p.x, p.z));
      }
      return least;
    };
    expect(clearance(fnWater(hump))).toBeLessThan(-0.5); // the shared rig looks into the hump
    expect(clearance(beatWater(hump))).toBeGreaterThan(0);
  });

  it('stays out of the water at the lens in every chase mode, looking back included', () => {
    const swell = (x: number, z: number, t: number): number => 1.4 * Math.sin(0.6 * x + 2 * t) * Math.cos(0.5 * z);
    const r = makeRig();
    const boat = straightBoat(70);
    for (let k = 1; k <= 600; k++) {
      const t = k / 60;
      boat.position.z -= 70 / 60;
      if (k % 150 === 0) r.rig.setMode((k / 150) % 2);
      r.rig.setLookBack(k > 400 && k < 480);
      step(r, boat, 1 / 60, t, beatWater(swell));
      const c = r.camera.position;
      expect(c.y).toBeGreaterThanOrEqual(swell(c.x, c.z, t) + bc.hardAbove - 1e-9);
    }
  });

  it('looking back, ignores the boat that is behind the lens', () => {
    const r = makeRig();
    const boat = straightBoat(0);
    boat.position.y = -2.5;
    r.rig.setLookBack(true);
    settle(r, boat, 2, 0, 1 / 60, beatWater(() => 0));
    // only the rule at the lens itself applies: bc.above over the water there
    expect(r.camera.position.y).toBeCloseTo(bc.above, 6);
  });

  it('leaves the bow camera on its mount', () => {
    const a = makeRig();
    const b = makeRig();
    const boat = straightBoat(40);
    boat.position.y = -2;
    for (const r of [a, b]) r.rig.setMode(2);
    settle(a, boat, 1, 0, 1 / 60, fnWater(() => 0));
    settle(b, boat, 1, 0, 1 / 60, beatWater(() => 0));
    expect(b.camera.position.distanceTo(a.camera.position)).toBe(0);
  });

  it('stays over the main channel\'s water when the boat is on a side route beneath it', () => {
    // the real course: the Mirror Aisle runs under the main channel's rising floor and its wide skirt
    const course = new TrackSpline(getTrackLayout('synesthesia').branches);
    const field = new WaterField(course, TRACK_BY_ID.synesthesia.waves);
    const r = makeRig();
    const boat = makeBoat();
    const q = createTrackSample();
    const probe = createTrackSample();
    let worst = Infinity;
    let beside = 0;
    for (let i = 0; i < 360; i++) {
      const s = 60 + i * 0.8;
      // along the side of the route that faces the main channel
      course.sampleAt(3, s, 9, q);
      boat.position.set(q.cx + q.rx * 9, q.y, q.cz + q.rz * 9);
      boat.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-q.tx, -q.tz), 0, 'YXZ'));
      boat.velocity.set(q.tx * 48, q.ty * 48, q.tz * 48);
      boat.speed = 48;
      Object.assign(boat.sample, q);
      Object.assign(boat.cursor, { branch: 3, s, mainS: q.mainS });
      r.rig.update(1 / 60, i / 60, boat, boat.position, boat.quaternion, course, field);
      // the main channel's water, skirt included, where it passes the lens: found the slow way
      const c = r.camera.position;
      for (let at = q.mainS - 50; at < q.mainS + 25; at += 1) {
        course.sampleAt(0, at, 0, probe);
        const along = (c.x - probe.cx) * probe.tx + (c.z - probe.cz) * probe.tz;
        const u = (c.x - probe.cx) * probe.rx + (c.z - probe.cz) * probe.rz;
        if (Math.abs(along) > 0.6 || Math.abs(u) > probe.halfWidth + SKIRT[probe.wall]) continue;
        const h = probe.cy + Math.max(-probe.halfWidth, Math.min(probe.halfWidth, u)) * probe.bankTan;
        if (h > boat.position.y + bc.overhead) continue;
        beside++;
        worst = Math.min(worst, c.y - h);
        break;
      }
    }
    expect(beside).toBeGreaterThan(20); // the case really occurs
    expect(worst).toBeGreaterThan(0.3);
  });
});

describe('waves do not whip the view', () => {
  it('vertical heave of the boat is strongly attenuated at the camera', () => {
    const r = makeRig();
    const boat = straightBoat(0);
    let t = settle(r, boat, 1);
    let minY = Infinity; let maxY = -Infinity; let minB = Infinity; let maxB = -Infinity;
    for (let i = 0; i < 600; i++) {
      t += 1 / 60;
      boat.position.y = 0.4 * Math.sin(2 * Math.PI * 1.5 * t);
      step(r, boat, 1 / 60, t, flatWater(-50));
      if (i > 120) {
        minY = Math.min(minY, r.camera.position.y); maxY = Math.max(maxY, r.camera.position.y);
        minB = Math.min(minB, boat.position.y); maxB = Math.max(maxB, boat.position.y);
      }
    }
    const camAmp = (maxY - minY) / 2;
    const boatAmp = (maxB - minB) / 2;
    expect(camAmp).toBeLessThan(0.6 * boatAmp);
    expect(camAmp).toBeGreaterThan(0.1 * boatAmp);
  });

  it('pitching waves rotate the chase arm by only a fraction of the hull motion', () => {
    const r = makeRig();
    const boat = straightBoat(0);
    let t = settle(r, boat, 1);
    let minPitch = Infinity; let maxPitch = -Infinity;
    for (let i = 0; i < 300; i++) {
      t += 1 / 60;
      boat.quaternion.setFromEuler(new THREE.Euler(15 * DEG * Math.sin(2 * Math.PI * 0.8 * t), 0, 0, 'YXZ'));
      step(r, boat, 1 / 60, t);
      const f = forwardOf(r.camera);
      const p = Math.asin(f.y) / DEG;
      minPitch = Math.min(minPitch, p); maxPitch = Math.max(maxPitch, p);
    }
    expect(maxPitch - minPitch).toBeLessThan(15); // hull swings 30 deg peak to peak
  });
});

describe('slopes', () => {
  it('a steady climb or descent does not drag the camera below / far above the boat', () => {
    for (const ty of [0.3, -0.3]) {
      const r = makeRig();
      const boat = straightBoat(60);
      boat.sample.ty = ty;
      let t = 0;
      for (let i = 0; i < 240; i++) {
        t += 1 / 60;
        boat.position.set(0, 60 * ty * t, -60 * t);
        boat.velocity.set(0, 60 * ty, -60 * 0.95);
        r.rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, flatWater(-500));
      }
      const rel = r.camera.position.y - boat.position.y;
      // Ideal height is 2.9 m; the remaining (30 %) lag is under ~1.5 m either way.
      expect(Math.abs(rel - 2.9)).toBeLessThan(1.6);
      expect(rel).toBeGreaterThan(1);
    }
  });
});

describe('with the real WaterField', () => {
  it('stays above the true surface (waves + wakes) around the test track', () => {
    const field = new WaterField(spline, TEST_WAVES);
    const r = makeRig();
    const boat = makeBoat();
    const probe = createWaterSample();
    let worst = Infinity;
    for (let i = 0; i < 1200; i++) {
      const t = i / 60;
      placeOnTrack(boat, 100 + i * 1.1, 6 * Math.sin(t), 66, { heave: 0.3 * Math.sin(t * 3) });
      field.recordWake(0, boat.position.x, boat.position.y, boat.position.z, 0, -1, 66, 2.6, 1, t);
      r.rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, field);
      field.sample(r.camera.position.x, r.camera.position.y, r.camera.position.z, t, boat.cursor, probe);
      worst = Math.min(worst, r.camera.position.y - probe.height);
      expect(allFinite(r.camera)).toBe(true);
    }
    expect(worst).toBeGreaterThanOrEqual(0.45 - 1e-6);
  });
});

// ───────────────────────────── hard walls and hull ─────────────────────────────

describe('channel walls', () => {
  /** Boat hugging a wall on the straight and through the far turn. */
  function hug(sideSign: number, wallKind: 'hard' | 'soft', steerOut: number): { maxExcess: number; minDist: number } {
    const lay = createTestLayout();
    for (const b of lay.branches) for (const p of b.points) p.wall = wallKind;
    const sp = new TrackSpline(lay.branches);
    const r = makeRig();
    const boat = makeBoat();
    const probe = createTrackSample();
    const water = flatWater(0);
    let maxExcess = -Infinity;
    let minDist = Infinity;
    let t = 0;
    const speed = 60;
    for (let s = 150; s < 1600; s += speed / 60) {
      t += 1 / 60;
      const q = sp.sampleAt(0, s, 0, probe);
      const u = sideSign * Math.max(0, q.halfWidth - 1.4);
      const q2 = sp.sampleAt(0, s, u, probe);
      boat.position.set(q2.cx + q2.rx * u, q2.y, q2.cz + q2.rz * u);
      boat.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-q2.tx, -q2.tz), 0, 'YXZ'));
      boat.velocity.set(q2.tx * speed, 0, q2.tz * speed);
      boat.speed = speed;
      boat.steer = steerOut * sideSign;
      boat.angularVelocity.set(0, 0, 0);
      boat.cursor.branch = 0;
      boat.cursor.s = s;
      boat.cursor.mainS = s;
      Object.assign(boat.sample, q2);
      r.rig.update(1 / 60, t, boat, boat.position, boat.quaternion, sp, water);
      const cam = r.camera.position;
      const cp = sp.project(cam.x, cam.y, cam.z, null, createTrackSample());
      if (cp.wall === 'hard' || wallKind === 'soft') {
        maxExcess = Math.max(maxExcess, Math.abs(cp.u) - (cp.halfWidth - 1.2));
      }
      minDist = Math.min(minDist, cam.distanceTo(boat.position));
    }
    return { maxExcess, minDist };
  }

  it('keeps the camera inside hard walls when the boat hugs the right wall', () => {
    const res = hug(1, 'hard', -1); // steering away from the wall swings the camera TOWARD it
    expect(res.maxExcess).toBeLessThan(0.03);
    expect(res.minDist).toBeGreaterThan(1.5);
  });

  it('keeps the camera inside hard walls when the boat hugs the left wall', () => {
    const res = hug(-1, 'hard', -1);
    expect(res.maxExcess).toBeLessThan(0.03);
    expect(res.minDist).toBeGreaterThan(1.5);
  });

  it('soft walls do not clamp (the same path leaves the channel)', () => {
    const res = hug(1, 'soft', -1);
    expect(res.maxExcess).toBeGreaterThan(0.2);
  });

  it('pulls toward the boat, never through it: boat stays framed', () => {
    const r = makeRig();
    const boat = makeBoat();
    const q = spline.sampleAt(0, 200, 0, createTrackSample());
    const u = q.halfWidth - 1.4;
    const water = flatWater(0);
    for (let i = 0; i < 120; i++) {
      placeOnTrack(boat, 200 + i, u, 60);
      r.rig.update(1 / 60, i / 60, boat, boat.position, boat.quaternion, spline, water);
    }
    const toBoat = boat.position.clone().sub(r.camera.position).normalize();
    expect(forwardOf(r.camera).dot(toBoat)).toBeGreaterThan(0.9);
  });

  it('never sits inside the boat in modes 0 / 1', () => {
    for (const mode of [0, 1]) {
      const r = makeRig();
      const boat = makeBoat();
      r.rig.setMode(mode);
      const q = spline.sampleAt(0, 300, 0, createTrackSample());
      const u = q.halfWidth - 1.3;
      for (let i = 0; i < 200; i++) {
        placeOnTrack(boat, 300 + i * 0.5, u, 20);
        boat.steer = -1;
        r.rig.update(1 / 60, i / 60, boat, boat.position, boat.quaternion, spline, flatWater(-100));
        expect(r.camera.position.distanceTo(boat.position)).toBeGreaterThanOrEqual(1.5 - 1e-9);
      }
    }
  });
});

// ───────────────────────────── look-back ─────────────────────────────

describe('look-back', () => {
  it('is instantaneous and zero-lag: stern-mounted, facing backwards along the heading', () => {
    const r = makeRig();
    const boat = straightBoat(80);
    let t = 0;
    // Hard carve to put the springs well away from rest.
    boat.steer = 1;
    boat.angularVelocity.set(0, -1.1, 0);
    for (let i = 0; i < 60; i++) { t += 1 / 60; boat.position.z -= 80 / 60; step(r, boat, 1 / 60, t); }
    r.rig.setLookBack(true);
    expect(r.rig.lookingBack).toBe(true);
    t += 1 / 60;
    boat.position.z -= 80 / 60;
    step(r, boat, 1 / 60, t);
    const rel = r.camera.position.clone().sub(boat.position);
    expect(rel.x).toBeCloseTo(0, 6);
    expect(rel.y).toBeCloseTo(CAMERA.lookBack.height, 6);
    expect(rel.z).toBeCloseTo(HALF + CAMERA.lookBack.aftOfStern, 6);
    const f = forwardOf(r.camera);
    expect(f.z).toBeGreaterThan(0.99); // looking aft (+Z)
    expect(Math.abs(f.x)).toBeLessThan(1e-6);
    // One frame later it is still exactly rigid to the boat (no spring whip on a moving boat).
    t += 1 / 60;
    boat.position.z -= 80 / 60;
    step(r, boat, 1 / 60, t);
    expect(r.camera.position.clone().sub(boat.position).distanceTo(rel)).toBeLessThan(1e-9);
  });

  it('release returns to the chase pose without a pop larger than a frame of motion', () => {
    const r = makeRig();
    const boat = straightBoat(80);
    let t = 0;
    const advance = (): void => { t += 1 / 60; boat.position.z -= 80 / 60; step(r, boat, 1 / 60, t); };
    for (let i = 0; i < 90; i++) advance();
    const before = r.camera.position.clone().sub(boat.position);
    r.rig.setLookBack(true);
    for (let i = 0; i < 30; i++) advance();
    r.rig.setLookBack(false);
    advance();
    expect(r.camera.position.clone().sub(boat.position).distanceTo(before)).toBeLessThan(0.05);
    expect(forwardOf(r.camera).z).toBeLessThan(-0.95);
    expect(r.camera.fov).toBeGreaterThan(70);
  });

  it('works while the boat is mid-turn, in every mode, and keeps the water / wall guarantees', () => {
    for (const mode of [0, 1, 2]) {
      const r = makeRig();
      r.rig.setMode(mode);
      const boat = makeBoat();
      const q = spline.sampleAt(0, 400, 0, createTrackSample());
      for (let i = 0; i < 60; i++) {
        placeOnTrack(boat, 400 + i, q.halfWidth - 1.4, 60);
        r.rig.setLookBack(i > 20);
        r.rig.update(1 / 60, i / 60, boat, boat.position, boat.quaternion, spline, flatWater(0));
        const cp = spline.project(r.camera.position.x, r.camera.position.y, r.camera.position.z, null, createTrackSample());
        expect(Math.abs(cp.u)).toBeLessThanOrEqual(cp.halfWidth - 1.2 + 0.03);
        expect(r.camera.position.y).toBeGreaterThanOrEqual(0.45 - 1e-9);
      }
    }
  });
});

// ───────────────────────────── snap ─────────────────────────────

describe('snap', () => {
  it('explicit snap() zeroes spring velocity and lands on the ideal pose', () => {
    const r = makeRig();
    const boat = straightBoat(80);
    boat.steer = 1;
    boat.angularVelocity.set(0, -1, 0);
    boat.airTime = 1.5;
    let t = settle(r, boat, 1);
    expect(Math.abs(r.rig.springOffset.x)).toBeGreaterThan(0.3);
    boat.steer = 0;
    boat.angularVelocity.set(0, 0, 0);
    boat.airTime = 0;
    r.rig.snap(); // immediate: uses the previous boat
    t += 1 / 60;
    step(r, boat, 1 / 60, t);
    const so = r.rig.springOffset;
    expect(so.x).toBeCloseTo(0, 6);
    expect(so.y).toBeCloseTo(2.9, 6);
    expect(so.z).toBeCloseTo(8.2 + CAMERA.modes[0]!.stretch * Math.min(1, 80 / BASE_V), 5);
    expect(r.rig.pitchDownDeg).toBeCloseTo(0, 6);
    // Stays put afterwards: velocity really was zero.
    const p = r.camera.position.clone();
    settle(r, boat, 0.5, t);
    expect(r.camera.position.distanceTo(p)).toBeLessThan(1e-6);
  });

  it('snap() before the first update takes effect on the next update', () => {
    const r = makeRig();
    r.rig.snap();
    const boat = straightBoat(0);
    step(r, boat, 1 / 60, 0.016);
    expect(r.camera.position.z).toBeCloseTo(HALF + 8.2, 3);
    expect(r.camera.position.y).toBeCloseTo(2.9, 3);
  });

  it('auto-snaps when the boat teleports more than 60 m (no whip)', () => {
    const r = makeRig();
    const boat = straightBoat(60);
    let t = settle(r, boat, 1);
    boat.position.set(500, 0, -900);
    boat.quaternion.setFromEuler(new THREE.Euler(0, 2.2, 0, 'YXZ'));
    t += 1 / 60;
    step(r, boat, 1 / 60, t);
    const rel = r.camera.position.clone().sub(boat.position);
    expect(Math.hypot(rel.x, rel.z)).toBeGreaterThan(8.2);
    expect(Math.hypot(rel.x, rel.z)).toBeLessThan(HALF + 8.2 + 1.5);
    expect(rel.length()).toBeLessThan(14);
    // A 10 m shift (normal fast frame) does not snap.
    const r2 = makeRig();
    const b2 = straightBoat(60);
    settle(r2, b2, 1);
    b2.steer = 1; b2.angularVelocity.set(0, -1, 0);
    settle(r2, b2, 1, 1);
    const lateral = r2.rig.springOffset.x;
    b2.position.z -= 10;
    step(r2, b2, 1 / 60, 2.1);
    expect(r2.rig.springOffset.x).toBeCloseTo(lateral, 1);
  });
});

// ───────────────────────────── trauma shake ─────────────────────────────

describe('trauma shake', () => {
  const impactAt = { x: 0, y: 0, z: -3 };

  it('slam adds trauma, shakes the camera, and decays at ~1.4 per second', () => {
    const r = makeRig();
    const boat = makeBoat();
    let t = settle(r, boat, 0.5);
    expect(r.rig.trauma).toBe(0);
    r.bus.emit('slam', 0, 1, impactAt);
    expect(r.rig.trauma).toBeGreaterThan(0.5);
    r.rig.addTrauma(0.3); // saturating stack
    const t0 = r.rig.trauma;
    expect(t0).toBeGreaterThan(0.9);
    expect(t0).toBeLessThanOrEqual(1);
    let maxShake = 0;
    for (let i = 0; i < 30; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t);
      maxShake = Math.max(maxShake, r.rig.shakeOffset.length());
    }
    expect(r.rig.trauma).toBeCloseTo(t0 - 1.4 * 0.5, 2);
    expect(maxShake).toBeGreaterThan(0.004);
    expect(maxShake).toBeLessThan(0.1);
    t = settle(r, boat, 1, t);
    expect(r.rig.trauma).toBe(0);
    expect(r.rig.shakeOffset.length()).toBeLessThan(1e-9);
  });

  it('shake uses amplitude ~ trauma^2: half the trauma gives a quarter of the shake', () => {
    const peak = (trauma: number): number => {
      const r = makeRig();
      const boat = makeBoat();
      r.rig.addTrauma(trauma);
      let m = 0;
      for (let i = 1; i <= 6; i++) {
        step(r, boat, 1 / 600, i / 600);
        m = Math.max(m, r.rig.shakeOffset.length());
      }
      return m;
    };
    const ratio = peak(0.5) / peak(1);
    expect(ratio).toBeGreaterThan(0.15);
    expect(ratio).toBeLessThan(0.4);
  });

  it('shake never feeds back into the spring: the pre-shake pose is identical with and without events', () => {
    const run = (events: boolean): THREE.Vector3[] => {
      const r = makeRig();
      const boat = straightBoat(70);
      boat.steer = 0.5;
      boat.angularVelocity.set(0, -0.4, 0);
      const out: THREE.Vector3[] = [];
      for (let i = 1; i <= 120; i++) {
        if (events && i % 15 === 0) {
          r.bus.emit('slam', 0, 1, impactAt);
          r.bus.emit('collide:wall', 0, 1, impactAt);
          r.bus.emit('aegis', 0, 1, impactAt, 0, 2);
        }
        boat.position.z -= 70 / 60;
        step(r, boat, 1 / 60, i / 60);
        out.push(r.rig.basePosition.clone());
      }
      return out;
    };
    const quiet = run(false);
    const shaken = run(true);
    for (let i = 0; i < quiet.length; i++) expect(quiet[i]!.distanceTo(shaken[i]!)).toBeLessThan(1e-9);
  });

  it('player events: land, collide, aegis (attacker or victim), megaair, break all add trauma; other boats do not', () => {
    const fire = (fn: (b: EventBus) => void): number => {
      const r = makeRig();
      fn(r.bus);
      return r.rig.trauma;
    };
    expect(fire((b) => b.emit('land', 0, 1, impactAt, 1.2))).toBeGreaterThan(0.5);
    expect(fire((b) => b.emit('land', 0, 2, impactAt, 1.2))).toBeGreaterThan(fire((b) => b.emit('land', 0, 1, impactAt, 1.2)));
    expect(fire((b) => b.emit('land', 0, 0, impactAt, 0.7))).toBeLessThan(0.1);
    expect(fire((b) => b.emit('collide:wall', 0, 0.8, impactAt))).toBeGreaterThan(0.4);
    expect(fire((b) => b.emit('collide:boat', 3, 0.8, impactAt, 0, 0))).toBeGreaterThan(0.4);
    expect(fire((b) => b.emit('aegis', 0, 1, impactAt, 0, 5))).toBeGreaterThan(0.4);
    expect(fire((b) => b.emit('aegis', 5, 1, impactAt, 0, 0))).toBeGreaterThan(0.4);
    expect(fire((b) => b.emit('megaair', 0, 40))).toBeGreaterThan(0);
    expect(fire((b) => b.emit('megaair', 0, 40))).toBeLessThan(0.2);
    expect(fire((b) => b.emit('break', 0, 1, impactAt, 0, 3))).toBeGreaterThan(0);
    expect(fire((b) => b.emit('slam', 4, 1, impactAt))).toBe(0);
    expect(fire((b) => b.emit('land', 2, 2, impactAt))).toBe(0);
    expect(fire((b) => b.emit('collide:wall', 6, 1, impactAt))).toBe(0);
    expect(fire((b) => b.emit('aegis', 4, 1, impactAt, 0, 5))).toBe(0);
  });

  it('explosions and catastrophes are distance attenuated', () => {
    const run = (type: 'explode' | 'catastrophe', dist: number, value: number): number => {
      const r = makeRig();
      const boat = makeBoat();
      settle(r, boat, 0.2);
      r.bus.emit(type, 0, value, { x: dist, y: 0, z: 0 }, 0, 0);
      return r.rig.trauma;
    };
    const near = run('explode', 5, 6);
    const mid = run('explode', 40, 6);
    const far = run('explode', 600, 6);
    expect(near).toBeGreaterThan(0.6);
    expect(mid).toBeLessThan(near);
    expect(mid).toBeGreaterThan(far);
    expect(far).toBe(0);
    expect(run('catastrophe', 10, 1)).toBeGreaterThan(0.7);
    expect(run('catastrophe', 150, 1)).toBeLessThan(run('catastrophe', 10, 1));
    expect(run('catastrophe', 150, 1)).toBeGreaterThan(0.05);
    expect(run('catastrophe', 900, 1)).toBe(0);
    expect(run('catastrophe', 10, 0)).toBe(0); // triggered, not yet impacted
  });

  it('aegis gives a sharp 45 ms punch and a kick directed away from the impact', () => {
    const r = makeRig();
    const boat = makeBoat();
    let t = settle(r, boat, 0.5);
    const rest = r.camera.position.clone();
    // Impact on the boat's left (-X): camera is kicked toward +X, away from it.
    r.bus.emit('aegis', 0, 1, { x: -2, y: 0.5, z: 0 }, 0, 3);
    t += 1 / 240;
    step(r, boat, 1 / 240, t);
    const kick = r.camera.position.clone().sub(rest);
    expect(kick.x).toBeGreaterThan(0.05);
    // 45 ms time constant: after ~0.3 s the kick is gone.
    t = settle(r, boat, 0.4, t, 1 / 240);
    expect(r.rig.basePosition.distanceTo(rest)).toBeLessThan(1e-6);
    expect(r.camera.position.distanceTo(rest)).toBeLessThan(0.02);
    // Punch decays fast: shake after 100 ms is much smaller than at the hit.
    const r2 = makeRig();
    const b2 = makeBoat();
    let t2 = settle(r2, b2, 0.3);
    r2.bus.emit('aegis', 0, 1, { x: 0, y: 0, z: -3 }, 0, 3);
    r2.rig.addTrauma(0); // no-op
    const amp = (): number => {
      let m = 0;
      for (let i = 0; i < 10; i++) {
        t2 += 1 / 600;
        step(r2, b2, 1 / 600, t2);
        m = Math.max(m, Math.hypot(r2.rig.shakeOffset.x, r2.rig.shakeOffset.y, r2.rig.shakeOffset.z));
      }
      return m;
    };
    const early = amp();
    for (let i = 0; i < 60; i++) { t2 += 1 / 600; step(r2, b2, 1 / 600, t2); }
    const late = amp();
    expect(early).toBeGreaterThan(late);
  });

  it('bow and close cameras shake slightly harder than chase', () => {
    const peak = (mode: number): number => {
      const r = makeRig();
      r.rig.setMode(mode);
      const boat = makeBoat();
      settle(r, boat, 2);
      r.rig.addTrauma(0.8);
      let m = 0;
      for (let i = 1; i <= 30; i++) {
        step(r, boat, 1 / 600, 2 + i / 600);
        m = Math.max(m, r.rig.shakeOffset.length());
      }
      return m;
    };
    // Same noise samples (shake clock is the only driver), larger gain.
    const c0 = peak(0);
    expect(peak(1)).toBeGreaterThan(c0);
    expect(peak(2)).toBeGreaterThan(peak(1));
  });
});

// ───────────────────────────── orbit ─────────────────────────────

describe('orbit', () => {
  const target = new THREE.Vector3(10, 0, -20);

  function startOrbitRig(): Rig {
    const r = makeRig();
    const boat = makeBoat();
    boat.position.copy(target);
    settle(r, boat, 1);
    r.rig.startOrbit(target);
    return r;
  }

  const offsetOf = (r: Rig): THREE.Vector3 => r.camera.position.clone().sub(target);

  it('starts at the current camera yaw / pitch / distance around the target and looks at it', () => {
    const r = makeRig();
    const boat = makeBoat();
    boat.position.copy(target);
    settle(r, boat, 1);
    const before = r.camera.position.clone();
    r.rig.startOrbit(target);
    r.rig.updateOrbit(1 / 60, target, 0);
    expect(r.camera.position.distanceTo(before)).toBeLessThan(1e-6);
    const toTarget = target.clone().sub(r.camera.position).normalize();
    expect(forwardOf(r.camera).dot(toTarget)).toBeGreaterThan(0.9999);
    expect(r.rig.orbiting).toBe(true);
  });

  it('applies yaw / pitch / zoom deltas with critically damped easing (no overshoot)', () => {
    const r = startOrbitRig();
    const d0 = offsetOf(r).length();
    const yaw0 = Math.atan2(offsetOf(r).x, offsetOf(r).z);
    r.rig.orbit(0.8, 0.2, Math.log(1.5));
    let maxYaw = -Infinity;
    for (let i = 0; i < 240; i++) {
      r.rig.updateOrbit(1 / 60, target, 0);
      const o = offsetOf(r);
      const yaw = Math.atan2(o.x, o.z);
      maxYaw = Math.max(maxYaw, yaw - yaw0);
    }
    const o = offsetOf(r);
    expect(Math.atan2(o.x, o.z) - yaw0).toBeCloseTo(0.8, 3);
    expect(maxYaw).toBeLessThan(0.8 + 1e-4);
    expect(o.length()).toBeCloseTo(d0 * 1.5, 2);
    expect(Math.asin(o.y / o.length())).toBeGreaterThan(0.2);
  });

  it('clamps pitch to [-5, 85] deg and distance to [3, 60] m', () => {
    const r = startOrbitRig();
    const lengthOf = (): number => offsetOf(r).length();
    const pitchOf = (): number => { const o = offsetOf(r); return Math.asin(Math.max(-1, Math.min(1, o.y / o.length()))) / DEG; };
    const run = (): void => { for (let i = 0; i < 300; i++) r.rig.updateOrbit(1 / 60, target, 0); };
    // Distance first, at a comfortable pitch.
    r.rig.orbit(0, 0, 10);
    run();
    expect(lengthOf()).toBeLessThanOrEqual(60 + 1e-6);
    expect(lengthOf()).toBeGreaterThan(59.9);
    for (let i = 0; i < 4; i++) r.rig.orbit(0, 0, -10); // each call is limited to e^-2
    run();
    expect(lengthOf()).toBeGreaterThanOrEqual(3 - 1e-6);
    expect(lengthOf()).toBeLessThan(3.05);
    r.rig.orbit(0, 0, Math.log(5));
    run();
    // Pitch.
    r.rig.orbit(0, 10, 0);
    run();
    expect(pitchOf()).toBeLessThanOrEqual(85 + 1e-6);
    expect(pitchOf()).toBeGreaterThan(84.9);
    r.rig.orbit(0, -20, 0);
    run();
    expect(pitchOf()).toBeGreaterThanOrEqual(-5 - 1e-6);
  });

  it('never goes under the water even at the lowest pitch', () => {
    const r = startOrbitRig();
    r.rig.updateOrbit(1 / 60, target, 0); // seeds nothing: no water seen yet
    const boat = makeBoat();
    boat.position.copy(target);
    settle(r, boat, 0, 0);
    // Give the rig a water sampler by running one chase frame first.
    const r2 = makeRig();
    const b2 = makeBoat();
    b2.position.copy(target);
    settle(r2, b2, 1, 0, 1 / 60, flatWater(0));
    r2.rig.startOrbit(target);
    r2.rig.orbit(0, -5, Math.log(0.01));
    for (let i = 0; i < 300; i++) {
      r2.rig.updateOrbit(1 / 60, target, 0);
      expect(r2.camera.position.y).toBeGreaterThanOrEqual(0.45 - 1e-9);
    }
  });

  it('auto-spins, tracks a moving target and keeps its offset', () => {
    const r = startOrbitRig();
    const moving = target.clone();
    r.rig.orbit(0, 0, 0);
    const o0 = offsetOf(r);
    const yaw0 = Math.atan2(o0.x, o0.z);
    for (let i = 0; i < 120; i++) {
      moving.x += 0.5;
      moving.z -= 0.25;
      r.rig.updateOrbit(1 / 60, moving, 0.5);
    }
    const o = r.camera.position.clone().sub(moving);
    expect(o.length()).toBeCloseTo(o0.length(), 3);
    // 2 s * 0.5 rad/s of spin, minus the easing lag (~2 / 9 s of rate).
    const yaw = Math.atan2(o.x, o.z);
    expect(yaw - yaw0).toBeGreaterThan(0.8);
    expect(yaw - yaw0).toBeLessThan(1.0 + 1e-6);
    expect(r.camera.position.clone().sub(moving).length()).toBeCloseTo(o0.length(), 3);
  });

  it('endOrbit returns control to the chase rig and snaps', () => {
    const r = makeRig();
    const boat = straightBoat(70);
    let t = settle(r, boat, 1);
    const chaseFov = r.camera.fov;
    r.rig.startOrbit(boat.position);
    r.rig.orbit(2, 0.5, 0);
    for (let i = 0; i < 60; i++) r.rig.updateOrbit(1 / 60, boat.position, 0.4);
    // update() during orbit does not move the camera.
    const orbitPose = r.camera.position.clone();
    step(r, boat, 1 / 60, t + 1 / 60);
    expect(r.camera.position.distanceTo(orbitPose)).toBeLessThan(1e-12);
    r.rig.endOrbit();
    expect(r.rig.orbiting).toBe(false);
    expect(r.camera.fov).toBeCloseTo(chaseFov, 6);
    t += 2 / 60;
    step(r, boat, 1 / 60, t);
    expect(r.camera.position.z).toBeGreaterThan(HALF + 8);
    expect(Math.abs(r.camera.position.x)).toBeLessThan(0.1);
    expect(forwardOf(r.camera).z).toBeLessThan(-0.95);
  });

  it('orbit calls are safe with junk input and when not orbiting', () => {
    const r = makeRig();
    r.rig.orbit(1, 1, 1); // ignored
    r.rig.endOrbit(); // ignored
    r.rig.startOrbit(target);
    r.rig.orbit(Number.NaN, Infinity, Number.NaN);
    r.rig.updateOrbit(Number.NaN, new THREE.Vector3(Number.NaN, 0, 0), Number.NaN);
    r.rig.updateOrbit(5, target, 100);
    expect(allFinite(r.camera)).toBe(true);
  });
});

// ───────────────────────────── scripted whole-track run ─────────────────────────────

describe('scripted run through the whole test track', () => {
  for (const fps of [30, 60, 144]) {
    it(`60 s at ${fps} fps: finite, above the water, outside the hull, inside hard walls`, () => {
      const r = makeRig();
      const boat = makeBoat();
      const rng = createRng(1234 + fps);
      const water = trackWater(0.7);
      const dt = 1 / fps;
      const probe = createWaterSample();
      const cp = createTrackSample();
      const length = spline.mainLength;
      let s = 60;
      let u = 0;
      let speed = 40;
      let airUntil = -1;
      let airStart = 0;
      let nextEvent = 2;
      let maxFov = 0;
      let minFov = 999;
      let worstWater = Infinity;
      let worstWall = -Infinity;
      let minHull = Infinity;
      let maxAway = 0;
      let modeAt = 5;
      for (let k = 1; k <= 60 * fps; k++) {
        const t = k * dt;
        // Random-ish driving.
        speed = Math.max(10, Math.min(120, speed + (rng() - 0.5) * 60 * dt));
        const steer = Math.sin(t * 0.7) * 0.8 + (rng() - 0.5) * 0.4;
        u += steer * 6 * dt;
        const q0 = spline.sampleAt(0, s, 0, cp);
        const lim = q0.halfWidth - 1.4;
        u = Math.max(-lim, Math.min(lim, u));
        s += speed * dt;
        if (t > nextEvent) {
          nextEvent += 3 + rng() * 5;
          airStart = t;
          airUntil = t + 0.6 + rng() * 1.6;
        }
        const airborne = t < airUntil;
        placeOnTrack(boat, s % length, u, speed, { heave: Math.sin(t * 3.1) * 0.3, roll: -steer * 0.4 });
        if (airborne) boat.position.y += 3 * Math.sin(Math.PI * Math.min(1, (t - airStart) / (airUntil - airStart)));
        boat.airborne = airborne;
        boat.airTime = airborne ? t - airStart : 0;
        boat.steer = Math.max(-1, Math.min(1, steer));
        boat.angularVelocity.set(0, -steer * 0.6, 0);
        if (k % (fps * 7) === 0) r.rig.cycle();
        if (t > modeAt) { r.rig.setLookBack(Math.floor(t) % 9 === 0); modeAt = t; }
        if (rng() < 0.01) r.bus.emit('slam', 0, rng(), boat.position);
        if (rng() < 0.004) r.bus.emit('collide:wall', 0, rng(), boat.position);
        if (rng() < 0.002) r.bus.emit('aegis', 0, rng(), boat.position, 0, 3);
        if (rng() < 0.002) r.bus.emit('overdrive:on', 0);
        if (rng() < 0.002) r.bus.emit('land', 0, 1 + Math.floor(rng() * 2), boat.position, 1);
        r.rig.update(dt, t, boat, boat.position, boat.quaternion, spline, water);

        const cam = r.camera;
        expect(allFinite(cam)).toBe(true);
        water.sample(cam.position.x, cam.position.y, cam.position.z, t, null, probe);
        worstWater = Math.min(worstWater, cam.position.y - probe.height);
        spline.project(cam.position.x, cam.position.y, cam.position.z, null, cp);
        if (cp.wall === 'hard') worstWall = Math.max(worstWall, Math.abs(cp.u) - (cp.halfWidth - 1.2));
        minHull = Math.min(minHull, cam.position.distanceTo(boat.position));
        maxAway = Math.max(maxAway, cam.position.distanceTo(boat.position));
        maxFov = Math.max(maxFov, cam.fov);
        minFov = Math.min(minFov, cam.fov);
      }
      expect(worstWater).toBeGreaterThanOrEqual(0.45 - 1e-9);
      expect(minHull).toBeGreaterThan(1.5 - 1e-9);
      expect(maxAway).toBeLessThan(25);
      expect(minFov).toBeGreaterThanOrEqual(CAMERA.fov.idle - 0.01);
      expect(maxFov).toBeLessThan(CAMERA.fov.overdrive + CAMERA.fov.punchDeg * 1.6);
      expect(worstWall).toBeLessThan(0.05);
      // It actually moved through a big part of the track.
      expect(s - 60).toBeGreaterThan(1500);
    });
  }
});

// ───────────────────────────── dispose ─────────────────────────────

describe('dispose', () => {
  it('unsubscribes every bus listener; events after dispose change nothing', () => {
    const r = makeRig();
    const boat = makeBoat();
    settle(r, boat, 0.3);
    r.rig.dispose();
    r.rig.dispose(); // idempotent
    const types = ['slam', 'land', 'collide:wall', 'collide:boat', 'aegis', 'explode', 'catastrophe', 'megaair', 'break', 'overdrive:on'] as const;
    for (const type of types) r.bus.emit(type, 0, 1, { x: 1, y: 0, z: 1 }, 1, 2);
    expect(r.rig.trauma).toBe(0);
    const listeners = (r.bus as unknown as { listeners: Map<string, unknown[]> }).listeners;
    for (const type of types) expect(listeners.get(type)?.length ?? 0).toBe(0);
    // update after dispose is still safe and finite.
    settle(r, boat, 0.2, 1);
    expect(allFinite(r.camera)).toBe(true);
  });

  it('two rigs on one bus do not interfere, and disposing one leaves the other listening', () => {
    const bus = new EventBus();
    const c1 = new THREE.PerspectiveCamera();
    const c2 = new THREE.PerspectiveCamera();
    const a = createChaseCameraRig(c1, bus);
    const b = createChaseCameraRig(c2, bus);
    a.dispose();
    bus.emit('slam', 0, 1, { x: 0, y: 0, z: 0 });
    expect(a.trauma).toBe(0);
    expect(b.trauma).toBeGreaterThan(0.5);
    b.dispose();
  });
});

// A boat that is not the player id: the rig follows whichever boat it is given.
describe('followed boat id', () => {
  it('shake events are matched against the boat passed to update()', () => {
    const r = makeRig();
    const boat = createBoatState(3, SPEC);
    settle(r, boat, 0.2);
    r.bus.emit('slam', 0, 1, { x: 0, y: 0, z: 0 });
    expect(r.rig.trauma).toBe(0);
    r.bus.emit('slam', 3, 1, { x: 0, y: 0, z: 0 });
    expect(r.rig.trauma).toBeGreaterThan(0.5);
  });
});

// ───────────────────────────── Super Start, bow mount, podium ─────────────────────────────

describe('Super Start camera kick', () => {
  const launch = (value: number, boatId = 0) => {
    const r = makeRig();
    const boat = straightBoat(0);
    let t = settle(r, boat, 2);
    const aft = r.camera.position.z;
    const fov = r.camera.fov;
    r.bus.emit('superstart', boatId, value, boat.position, 8);
    const track: { back: number; fov: number; blur: number }[] = [];
    for (let i = 0; i < 90; i++) {
      t += 1 / 60;
      step(r, boat, 1 / 60, t);
      track.push({ back: r.camera.position.z - aft, fov: r.camera.fov - fov, blur: r.rig.launchBlur });
    }
    return { r, boat, track, t };
  };

  it('a PERFECT SUPER START throws the camera about 2 m back, punches the FOV, and snaps in again', () => {
    const { track } = launch(2);
    const back = track.map((s) => s.back);
    const peak = Math.max(...back);
    expect(peak).toBeGreaterThan(1.5);
    expect(peak).toBeLessThan(2.6);
    expect(back.indexOf(peak)).toBeLessThan(24); // out within 0.4 s
    expect(Math.abs(back[54]!)).toBeLessThan(0.5); // mostly back by 0.9 s
    expect(Math.abs(back[72]!)).toBeLessThan(0.2); // and settled by 1.2 s (the spec spring, 18 / 7.6)
    const punch = Math.max(...track.map((s) => s.fov));
    expect(punch).toBeGreaterThan(CAMERA.fov.punchDeg * 0.85);
    expect(punch).toBeLessThan(CAMERA.fov.punchDeg * 1.1);
  });

  it('gives a blur kick that starts full and is gone after about 0.6 s', () => {
    const { track } = launch(2);
    expect(track[0]!.blur).toBeGreaterThan(0.9);
    expect(track[14]!.blur).toBeGreaterThan(0.5); // above the pipeline's ignition threshold
    expect(track[40]!.blur).toBe(0);
    for (let i = 1; i < track.length; i++) expect(track[i]!.blur).toBeLessThanOrEqual(track[i - 1]!.blur);
  });

  it('a good (not perfect) start, no start and a rival start do nothing', () => {
    for (const [value, id] of [[1, 0], [0, 0], [2, 4]] as const) {
      const { track } = launch(value, id);
      for (const s of track) {
        expect(Math.abs(s.back)).toBeLessThan(0.01);
        expect(Math.abs(s.fov)).toBeLessThan(0.01);
        expect(s.blur).toBe(0);
      }
    }
  });

  it('a Boost press right at the launch does not stack a second punch', () => {
    const r = makeRig();
    const boat = straightBoat(0);
    let t = settle(r, boat, 2);
    const fov = r.camera.fov;
    r.bus.emit('superstart', 0, 2, boat.position, 8);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      t += 1 / 60;
      if (i === 5) r.bus.emit('overdrive:on', 0);
      step(r, boat, 1 / 60, t);
      peak = Math.max(peak, r.camera.fov - fov);
    }
    expect(peak).toBeLessThan(CAMERA.fov.punchDeg * 1.1);
  });

  it('a reset snap clears it', () => {
    const r = makeRig();
    const boat = straightBoat(0);
    const t = settle(r, boat, 1);
    r.bus.emit('superstart', 0, 2, boat.position, 8);
    step(r, boat, 1 / 60, t + 1 / 60);
    r.rig.snap();
    expect(r.rig.launchBlur).toBe(0);
  });
});

describe('bow mount per craft', () => {
  const lensAt = (mount: THREE.Vector3 | null, quat = new THREE.Quaternion()) => {
    const r = makeRig();
    const boat = makeBoat();
    boat.position.set(0, 0, -40);
    boat.quaternion.copy(quat);
    r.rig.setBowMount(mount);
    r.rig.setMode(2);
    settle(r, boat, 1, 0, 1 / 60, flatWater(-5));
    return { r, boat, local: r.camera.position.clone().sub(boat.position).applyQuaternion(quat.clone().invert()) };
  };

  it('puts the lens on the craft mount, rigid with the hull, even inside the hull push-out radius', () => {
    const mount = new THREE.Vector3(0, 1.1, -0.6); // 1.25 m from the origin
    const pitched = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.7, 0.15, 'YXZ'));
    for (const quat of [new THREE.Quaternion(), pitched]) {
      expect(lensAt(mount, quat).local.distanceTo(mount)).toBeLessThan(1e-6);
    }
  });

  it('follows a mount that moves, as a cockpit on a lifting hull does', () => {
    const live = new THREE.Vector3(0, 1.4, -2.95);
    const { r, boat } = lensAt(live);
    live.y = 2;
    settle(r, boat, 0.1, 1, 1 / 60, flatWater(-5));
    expect(r.camera.position.y - boat.position.y).toBeCloseTo(2, 6);
  });

  it('falls back to the generic mount with null or junk', () => {
    const half = HALF * CAMERA.bow.zFraction;
    for (const mount of [null, new THREE.Vector3(Number.NaN, 1, 0)]) {
      const { local } = lensAt(mount);
      expect(local.y).toBeCloseTo(CAMERA.bow.height, 5);
      expect(local.z).toBeCloseTo(-half, 5);
    }
    const r = lensAt(new THREE.Vector3(0, 1.8, -1));
    r.r.rig.setBowMount(null);
    settle(r.r, r.boat, 0.2, 1, 1 / 60, flatWater(-5));
    expect(r.r.camera.position.z - r.boat.position.z).toBeCloseTo(-half, 5);
  });
});

describe('podium shot', () => {
  /** A rival wins far from where the chase camera was left. */
  const finish = (sp: TrackSpline, winnerS: number, winnerU: number) => {
    const r = makeRig();
    const player = makeBoat();
    for (let i = 0; i < 60; i++) {
      placeOnTrack(player, 150 + i, 0, 40);
      r.rig.update(1 / 60, i / 60, player, player.position, player.quaternion, sp, flatWater(-100));
    }
    const winner = createBoatState(5, SPEC);
    const q = sp.sampleAt(0, winnerS, winnerU, createTrackSample());
    winner.position.set(q.cx + q.rx * winnerU, q.y, q.cz + q.rz * winnerU);
    winner.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-q.tx, -q.tz), 0, 'YXZ'));
    winner.cursor.branch = 0;
    winner.cursor.s = winnerS;
    winner.cursor.mainS = winnerS;
    return { r, player, winner, half: q.halfWidth };
  };

  const walled = (kind: 'open' | 'hard' | 'soft') => {
    const lay = createTestLayout();
    for (const b of lay.branches) for (const p of b.points) p.wall = kind;
    return new TrackSpline(lay.branches);
  };

  it('frames the winner from 13.5 m and 15 degrees up, however far away the chase camera was', () => {
    for (const winnerS of [205, 900]) {
      const { r, winner } = finish(walled('open'), winnerS, 0);
      r.rig.startPodium(winner.position, winner);
      for (let i = 0; i < 240; i++) {
        r.rig.updateOrbit(1 / 60, winner.position, 0.22);
        const off = r.camera.position.clone().sub(winner.position);
        expect(off.length()).toBeCloseTo(CAMERA.podium.distance, 3);
        expect(Math.asin(off.y / off.length()) / DEG).toBeCloseTo(CAMERA.podium.pitchDeg, 3);
        const aim = winner.position.clone();
        aim.y += CAMERA.podium.lookHeight;
        expect(forwardOf(r.camera).dot(aim.sub(r.camera.position).normalize())).toBeGreaterThan(0.999);
      }
      expect(r.camera.fov).toBe(CAMERA.fov.orbit);
    }
  });

  it('stays inside walled water, soft walls included, anchored on the winner and not on the player', () => {
    for (const wall of ['hard', 'soft'] as const) {
      const sp = walled(wall);
      for (const side of [-1, 0, 1]) {
        const half = finish(sp, 700, 0).half;
        const { r, winner } = finish(sp, 700, side * Math.max(0, half - 3));
        r.rig.startPodium(winner.position, winner);
        const project = createTrackSample();
        let last: THREE.Vector3 | null = null;
        let worstExcess = -Infinity;
        let nearest = Infinity;
        let farthest = 0;
        let lowest = Infinity;
        let worstStep = 0;
        for (let i = 0; i < 1800; i++) { // a full turn and more
          r.rig.updateOrbit(1 / 60, winner.position, 0.22);
          const cam = r.camera.position;
          sp.project(cam.x, cam.y, cam.z, null, project);
          worstExcess = Math.max(worstExcess, Math.abs(project.u) - (project.halfWidth - 1.2));
          nearest = Math.min(nearest, cam.distanceTo(winner.position));
          farthest = Math.max(farthest, Math.hypot(cam.x - winner.position.x, cam.z - winner.position.z));
          lowest = Math.min(lowest, cam.y - winner.position.y); // the height is kept when pulled in
          if (last) worstStep = Math.max(worstStep, cam.distanceTo(last));
          last = cam.clone();
        }
        const label = `${wall} ${side}`;
        expect(worstExcess, label).toBeLessThan(0.4);
        expect(nearest, label).toBeGreaterThan(6.4);
        expect(farthest, label).toBeLessThanOrEqual(CAMERA.podium.distance + 0.05);
        expect(lowest, label).toBeGreaterThan(3);
        expect(worstStep, label).toBeLessThan(0.4); // no pops while orbiting
      }
    }
  });

  it('never jumps on the real courses, where another branch runs close to the winner', () => {
    // Both spots threw the camera about 9 m in one frame when the walls were read from the camera's own projection:
    // open start-bay water beside a walled side branch, and a hard-walled branch where it rejoins the main one.
    for (const [id, branch, s, share] of [['solaris', 0, 462, -0.85], ['ironvale', 1, 1014, -0.85]] as const) {
      const sp = new TrackSpline(getTrackLayout(id).branches);
      const u = share * sp.sampleAt(branch, s, 0, createTrackSample()).halfWidth;
      const q = sp.sampleAt(branch, s, u, createTrackSample());
      const winner = createBoatState(5, SPEC);
      winner.position.set(q.cx + q.rx * u, q.y, q.cz + q.rz * u);
      winner.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-q.tx, -q.tz), 0, 'YXZ'));
      winner.cursor.branch = branch;
      winner.cursor.s = s;
      winner.cursor.mainS = q.mainS;
      const r = makeRig();
      r.rig.update(1 / 60, 0, winner, winner.position, winner.quaternion, sp, flatWater(-100));
      r.rig.startPodium(winner.position, winner);
      const last = r.camera.position.clone();
      let worstStep = 0;
      let nearest = Infinity;
      for (let i = 0; i < 1800; i++) {
        r.rig.updateOrbit(1 / 60, winner.position, 0.22);
        worstStep = Math.max(worstStep, r.camera.position.distanceTo(last));
        nearest = Math.min(nearest, r.camera.position.distanceTo(winner.position));
        last.copy(r.camera.position);
      }
      expect(worstStep, id).toBeLessThan(0.4);
      expect(nearest, id).toBeGreaterThan(6.4);
    }
  });

  it('leaves the photo-mode orbit as it was, and endOrbit() hands the chase camera back', () => {
    const { r, player, winner } = finish(walled('open'), 900, 0);
    const chase = r.camera.position.clone();
    const fov = r.camera.fov;
    r.rig.startPodium(winner.position, winner);
    r.rig.endOrbit();
    expect(r.camera.fov).toBeCloseTo(fov, 0);
    expect(r.camera.position.distanceTo(chase)).toBeLessThan(0.5);
    r.rig.setOrbitFov(35);
    r.rig.startOrbit(player.position);
    r.rig.updateOrbit(1 / 60, player.position, 0);
    expect(r.camera.fov).toBe(35);
    // Photo mode starts from the chase distance and aims at the target itself.
    const toPlayer = player.position.clone().sub(r.camera.position);
    expect(toPlayer.length()).toBeCloseTo(chase.distanceTo(player.position), 0);
    expect(forwardOf(r.camera).dot(toPlayer.normalize())).toBeGreaterThan(0.9999);
  });
});
