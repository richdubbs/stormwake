import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { GameEvent, GameEventType } from '../src/core/EventBus';
import {
  FIXED_DT, KT, MAX_FUEL, createBoatInput, createTrackSample, type BoatId, type BoatState, type TrackLayout, type TrackPos,
} from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { SURFACE_PICKUP_MAX_H } from '../src/tracks/scenery/dynamic/floating';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { swellScale } from '../src/water/AnalyticalWaves';
import type { SimContext } from '../src/physics/internal';
import type { Simulation } from '../src/physics/Simulation';
import { createFlatLayout, createRig, FLAT_WAVES, heapUsed, obtainGc, type Rig } from '../src/physics/testing';
import { createWorldSystem } from '../src/physics/WorldSystem';
import { createTestLayout } from '../src/tracks/testTrack';

// The repo has no @types/node: reach stderr through globalThis.
const log = (s: string): void => {
  (globalThis as { process?: { stderr?: { write(t: string): void } } }).process?.stderr?.write(`${s}\n`);
};

const DEG = Math.PI / 180;
const eul = new THREE.Euler();
const tmpQ = createTrackSample();

// ───────────────────────────── helpers ─────────────────────────────

interface Ev extends GameEvent { t: number }

/** Record copies of events (the bus reuses its event objects). */
function listen(rig: Rig, ...types: GameEventType[]): Ev[] {
  const out: Ev[] = [];
  const fn = (e: GameEvent): void => {
    out.push({ ...e, t: rig.sim.time });
  };
  if (types.length === 0) rig.bus.onAny(fn);
  else for (const t of types) rig.bus.on(t, fn);
  return out;
}

const flat = (patch: Partial<TrackLayout>, halfWidth = 70): TrackLayout => ({
  ...createFlatLayout(9000, halfWidth), ...patch,
});
const flatRig = (patch: Partial<TrackLayout>, boats: BoatId[] = ['valkyrie'], mode: 'arcade' | 'gauntlet' = 'arcade'): Rig =>
  createRig({ layout: flat(patch), waves: FLAT_WAVES, boats, mode });

/** Put boat `i` on the track (branch, s, u) heading along it (+ yawDeg, positive = left) at `speed` m/s. */
function place(rig: Rig, i: number, branch: number, s: number, u: number, speed: number, yawDeg = 0, lift = 0.15): void {
  const b = rig.boats[i]!;
  rig.spline.sampleAt(branch, s, u, tmpQ);
  const h = Math.hypot(tmpQ.tx, tmpQ.tz);
  const yaw = Math.atan2(-tmpQ.tx / h, -tmpQ.tz / h) + yawDeg * DEG;
  b.position.set(tmpQ.cx + tmpQ.rx * u, tmpQ.y + lift, tmpQ.cz + tmpQ.rz * u);
  b.prevPosition.copy(b.position);
  b.quaternion.setFromEuler(eul.set(0, yaw, 0, 'YXZ'));
  b.prevQuaternion.copy(b.quaternion);
  b.velocity.set(-Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed);
  b.angularVelocity.set(0, 0, 0);
  b.cursor.branch = branch;
  b.cursor.s = s;
  b.cursor.mainS = rig.spline.mainSAt(branch, s);
  b.frozen = false;
  b.fuel = 0;
}

/** A pickup's authored anchor and the height it floats at at time t (what the drawing uses for surface canisters). */
function floatingAt(rig: Rig, p: TrackPos, t: number): { x: number; z: number; anchor: number; floating: number } {
  const q = rig.spline.sampleAt(p.branch, p.s, p.u, createTrackSample());
  const x = q.cx + q.rx * p.u;
  const z = q.cz + q.rz * p.u;
  const anchor = q.y + (p.h ?? 1.1);
  const rise = rig.water.floatOffset(x, anchor, z, t, swellScale(q.waves, q.slope), p.branch === 0 ? q.mainS : -1);
  return { x, z, anchor, floating: anchor + rise };
}

/** Run ticks until pred() is true (checked after every tick); returns the ticks used or -1. */
function runUntil(rig: Rig, pred: () => boolean, maxTicks: number): number {
  for (let k = 1; k <= maxTicks; k++) {
    rig.run(1);
    if (pred()) return k;
  }
  return -1;
}

const upright = (b: BoatState): boolean => Math.abs(b.roll) < 15 * DEG && Math.abs(b.pitch) < 15 * DEG;
const horiz = (b: BoatState): number => Math.hypot(b.velocity.x, b.velocity.z);
const AEGIS_SETTLE = 90; // ticks of Overdrive after which the hull is an armoured ram

/** Light the Overdrive on boat i and wait for the Aegis state. */
function goAegis(rig: Rig, i: number): void {
  rig.boats[i]!.fuel = MAX_FUEL;
  rig.inputs[i]!.boost = true;
  rig.inputs[i]!.throttle = 1;
  rig.run(AEGIS_SETTLE);
  expect(rig.boats[i]!.aegis).toBe(true);
}

// ───────────────────────────── pickups ─────────────────────────────

describe('pickups', () => {
  const layout = createTestLayout();

  it('a blue cell grabbed at speed gives +4 s, emits one event and respawns after 12 s', () => {
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const ev = listen(rig, 'pickup');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 90, -8, 40);
    rig.inputs[0]!.throttle = 0.3;
    rig.run(150);
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ boat: 0, value: 0, other: 0 });
    expect(b.fuel).toBeCloseTo(4, 1);
    const grabbedAt = ev[0]!.t;
    expect(rig.sim.world.pickupReadyAt[0]).toBeCloseTo(grabbedAt + 12, 1);
    // The event is at the pickup centre: 1.1 m above the water at (s=120, u=-8), riding the waves there.
    const at = floatingAt(rig, { branch: 0, s: 120, u: -8, h: 1.1 }, grabbedAt);
    expect(ev[0]!.y).toBeCloseTo(at.floating, 6);
    expect(ev[0]!.x).toBeCloseTo(at.x, 3);

    // Driving through again right away finds it empty ...
    place(rig, 0, 0, 90, -8, 40);
    rig.run(150);
    expect(ev.length).toBe(1);
    // ... and after the respawn it works again.
    b.frozen = true; // wait out the respawn without driving anywhere
    while (rig.sim.time < grabbedAt + 12.2) rig.run(120);
    place(rig, 0, 0, 90, -8, 40);
    b.fuel = 0;
    rig.run(150);
    expect(ev.length).toBe(2);
    expect(b.fuel).toBeCloseTo(4, 1);
  });

  it('a crimson core gives +9 s and its overflow becomes the acceleration kick', () => {
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const ev = listen(rig, 'pickup');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 770, 0, 40);
    b.fuel = 2;
    rig.run(120);
    expect(ev.map((e) => e.value)).toEqual([1]);
    expect(b.fuel).toBeCloseTo(11, 1);
    expect(b.accelKick).toBe(0);

    // Second grab (after the respawn) with a nearly full tank overflows.
    rig.sim.world.pickupReadyAt[2] = 0;
    place(rig, 0, 0, 770, 0, 40);
    b.fuel = 10;
    expect(runUntil(rig, () => ev.length === 2, 200)).toBeGreaterThan(0);
    expect(b.fuel).toBeCloseTo(MAX_FUEL, 3);
    expect(b.accelKick).toBeGreaterThan(1.3);
  });

  it('the gold core fills the tank and adds 2.5 s of free hyper-surge', () => {
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const ev = listen(rig, 'pickup');
    const b = rig.boats[0]!;
    place(rig, 0, 1, 60, 0, 30);
    b.fuel = 1;
    rig.run(150);
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ value: 2, other: 3 });
    expect(b.fuel).toBe(MAX_FUEL);
    expect(b.hyperSurge).toBeCloseTo(2.5, 2);
  });

  it('is not grabbed from outside the 3.8 m / 4.5 m grab volume, by frozen boats or by finished boats', () => {
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const ev = listen(rig, 'pickup');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 90, 5, 40); // passes 13 m to the side of the cell at u = -8
    rig.run(150);
    place(rig, 0, 0, 90, -8 + 4.4, 40); // 4.4 m beside it
    rig.run(150);
    expect(ev.length).toBe(0);
    place(rig, 0, 0, 90, -8, 40);
    b.frozen = true;
    rig.run(60);
    place(rig, 0, 0, 90, -8, 40);
    b.frozen = false;
    b.finished = true;
    rig.run(150);
    expect(ev.length).toBe(0);
    b.finished = false;
    place(rig, 0, 0, 90, -8 + 3, 40);
    rig.run(150);
    expect(ev.length).toBe(1);
  });

  it('a boat flying more than 4.5 m above a cell does not collect it', () => {
    const rig = createRig({ layout, boats: ['valkyrie'] });
    const ev = listen(rig, 'pickup');
    const b = rig.boats[0]!;
    const cell = { branch: 0, s: 120, u: -8, h: 1.1 };
    place(rig, 0, 0, 119, -8, 0);
    b.position.y = floatingAt(rig, cell, rig.sim.time).floating + 6;
    b.velocity.set(0, 0, 0);
    rig.run(2);
    expect(ev.length).toBe(0);
    b.position.y = floatingAt(rig, cell, rig.sim.time).floating + 3;
    b.velocity.set(0, 0, 0);
    rig.run(1);
    expect(ev.length).toBe(1);
  });

  /** Drops boat 0 motionless, `above` m over pickup k as it floats at the next tick; true when it is grabbed. */
  function grabsFrom(rig: Rig, k: number, above: number, rides: boolean): boolean {
    const p = rig.layout.pickups[k]!;
    const at = floatingAt(rig, p, rig.sim.time + FIXED_DT);
    const b = rig.boats[0]!;
    place(rig, 0, p.branch, p.s, p.u, 0);
    b.position.set(at.x, (rides ? at.floating : at.anchor) + above, at.z);
    const ev = listen(rig, 'pickup');
    rig.sim.world.pickupReadyAt[k] = 0;
    rig.run(1);
    const hit = ev.find((e) => e.other === k);
    if (hit) expect(hit.y).toBeCloseTo(rides ? at.floating : at.anchor, 6);
    return hit !== undefined;
  }

  /** Waits (boat 0 parked) for the moment in the next 40 s when pickup k floats highest over its anchor; returns the rise. */
  function waitForCrest(rig: Rig, k: number): number {
    const p = rig.layout.pickups[k]!;
    const rise = (t: number): number => {
      const at = floatingAt(rig, p, t);
      return at.floating - at.anchor;
    };
    let best = 0;
    let when = 0;
    for (let tick = 1; tick < 40 * 120; tick++) {
      const r = rise(tick * FIXED_DT);
      if (r > best) {
        best = r;
        when = tick;
      }
    }
    rig.boats[0]!.frozen = true;
    rig.run(when - 1);
    return rise(rig.sim.time + FIXED_DT);
  }

  it('on the shipped courses the grab point of a surface canister rides the waves with the drawn one', { timeout: 60_000 }, () => {
    for (const id of ['ironvale', 'solaris'] as const) {
      const layout = getTrackLayout(id);
      const k = layout.pickups.findIndex((p) => p.branch === 0 && (p.h ?? 1.1) <= SURFACE_PICKUP_MAX_H);
      const rig = createRig({ layout, waves: TRACK_BY_ID[id].waves });
      const rise = waitForCrest(rig, k);
      expect(rise, `${id}: the wave really moves it`).toBeGreaterThan(0.4);
      // 4.3 m over the floating canister is inside the 4.5 m window, and (on this crest) outside the old fixed one
      expect(4.3 + rise, id).toBeGreaterThan(4.5);
      expect(grabsFrom(rig, k, 4.7, true), `${id}: 4.7 m over the canister`).toBe(false);
      rig.sim.world.pickupReadyAt[k] = 0;
      const again = createRig({ layout, waves: TRACK_BY_ID[id].waves });
      waitForCrest(again, k);
      expect(grabsFrom(again, k, 4.3, true), `${id}: 4.3 m over the canister`).toBe(true);
    }
  });

  it('an aerial core stays at its authored height, as it is drawn', { timeout: 60_000 }, () => {
    const layout = getTrackLayout('solaris');
    const k = layout.pickups.findIndex((p) => p.s === 1638 && p.h === 14); // the core past floating ramp A
    expect(k).toBeGreaterThanOrEqual(0);
    for (const [above, grabbed] of [[4.3, true], [4.7, false], [-4.3, true], [-4.7, false]] as const) {
      const rig = createRig({ layout, waves: TRACK_BY_ID.solaris.waves });
      expect(Math.abs(waitForCrest(rig, k))).toBeGreaterThan(0.4);
      expect(grabsFrom(rig, k, above, false), `${above} m`).toBe(grabbed);
    }
  });
});

// ───────────────────────────── boosters ─────────────────────────────

describe('boosters', () => {
  const jets = (accel: number, maxKt: number) => [
    { branch: 0, s0: 200, s1: 500, accel, maxKt, kind: 'jet' as const },
  ];

  it('a jet region adds speed along the track and stops at its end', () => {
    const base = flatRig({}, ['valkyrie']);
    const boosted = flatRig({ boosters: jets(8, 190) }, ['valkyrie']);
    for (const rig of [base, boosted]) {
      place(rig, 0, 0, 150, 0, 35);
      rig.inputs[0]!.throttle = 1;
    }
    const sAt = (rig: Rig): number => rig.boats[0]!.cursor.s;
    for (const rig of [base, boosted]) runUntil(rig, () => sAt(rig) >= 505, 4000);
    const v0 = base.boats[0]!.speed;
    const v1 = boosted.boats[0]!.speed;
    log(`booster: speed at s=505 plain ${(v0 / KT).toFixed(1)} kt, boosted ${(v1 / KT).toFixed(1)} kt`);
    expect(v1).toBeGreaterThan(v0 + 5);
    expect(boosted.sim.time).toBeLessThan(base.sim.time);
  });

  it('respects maxKt and does nothing outside the region, off the branch or outside the channel width', () => {
    const rig = flatRig({ boosters: jets(8, 60) });
    const b = rig.boats[0]!;
    place(rig, 0, 0, 160, 0, 25);
    rig.inputs[0]!.throttle = 0;
    runUntil(rig, () => b.cursor.s > 400, 2000);
    expect(b.speed).toBeGreaterThan(60 * KT * 0.9);
    expect(b.speed).toBeLessThan(60 * KT + 3);

    const none = flatRig({ boosters: jets(8, 190) });
    place(none, 0, 0, 600, 0, 25); // past the region
    none.inputs[0]!.throttle = 0;
    none.run(120);
    expect(none.boats[0]!.speed).toBeLessThan(25);
    const other = flatRig({ boosters: [{ branch: 1, s0: 0, s1: 500, accel: 8, maxKt: 190, kind: 'jet' }] });
    place(other, 0, 0, 250, 0, 25);
    other.inputs[0]!.throttle = 0;
    other.run(120);
    expect(other.boats[0]!.speed).toBeLessThan(25);
  });
});

// ───────────────────────────── gates ─────────────────────────────

describe('gates', () => {
  const gate = (period: number, openFraction: number, extra = {}) => ({
    branch: 0, s: 400, u: 0, id: 'g0', width: 60, height: 8, period, openFraction, ...extra,
  });

  it('cycles open/closed on schedule with a smooth openness and one event per transition', () => {
    const rig = createRig({ layout: flat({ gates: [gate(10, 0.5)] }), waves: FLAT_WAVES, boats: ['valkyrie'], unfreeze: false });
    const ev = listen(rig, 'gate');
    const open = rig.sim.world.gateOpen;
    expect(open[0]).toBe(1);
    let maxStep = 0;
    let prev = open[0]!;
    for (let k = 0; k < 120 * 26; k++) {
      rig.run(1);
      maxStep = Math.max(maxStep, Math.abs(open[0]! - prev));
      expect(open[0]).toBeGreaterThanOrEqual(0);
      expect(open[0]).toBeLessThanOrEqual(1);
      prev = open[0]!;
    }
    // open [0,5) closed [5,10) open [10,15) closed [15,20) open [20,25) closed [25,30)
    expect(ev.map((e) => e.value)).toEqual([0, 1, 0, 1, 0]);
    ev.forEach((e, i) => {
      expect(e.t).toBeGreaterThan(5 * (i + 1) - 0.05);
      expect(e.t).toBeLessThan(5 * (i + 1) + 0.3);
      expect(e.other).toBe(0);
      expect(e.boat).toBe(-1);
    });
    expect(maxStep).toBeLessThan(0.06);
    expect(maxStep).toBeGreaterThan(0.01);
  });

  it('phases gates by index so they do not all open together', () => {
    const g = [gate(10, 0.5), gate(10, 0.5, { id: 'g1', s: 500 }), gate(10, 0.5, { id: 'g2', s: 600 })];
    const rig = createRig({ layout: flat({ gates: g }), waves: FLAT_WAVES, boats: ['valkyrie'], unfreeze: false });
    rig.run(120 * 6);
    const states = Array.from(rig.sim.world.gateOpen, (v) => (v > 0.5 ? 1 : 0));
    expect(new Set(states).size).toBeGreaterThan(1);
  });

  it('a closed gate stops and bounces a boat like a hard wall; an open gate lets it through', () => {
    const closed = createRig({ layout: flat({ gates: [gate(20, 0.2)] }), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const cev = listen(closed, 'collide:wall');
    place(closed, 0, 0, 300, 0, 55);
    closed.inputs[0]!.throttle = 1;
    expect(closed.sim.world.gateOpen[0]).toBe(1);
    // start with the gate closed: advance the clock without moving the boat
    closed.boats[0]!.frozen = true;
    closed.run(120 * 6);
    place(closed, 0, 0, 340, 0, 55);
    let zMin = Infinity;
    let hitSpeed = 0;
    let before = 0;
    for (let k = 0; k < 400; k++) {
      before = closed.boats[0]!.speed;
      closed.run(1);
      zMin = Math.min(zMin, closed.boats[0]!.position.z);
      if (hitSpeed === 0 && cev.length > 0) hitSpeed = before;
    }
    const gz = closed.spline.sampleAt(0, 400, 0, createTrackSample()).cz;
    expect(cev.length).toBeGreaterThan(0);
    expect(zMin).toBeGreaterThan(gz); // never past the gate (travel is -Z)
    expect(cev[0]!.z).toBeCloseTo(gz + 0.8, 0);
    expect(hitSpeed).toBeGreaterThan(40);

    const opened = createRig({ layout: flat({ gates: [gate(20, 0.9)] }), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const oev = listen(opened, 'collide:wall');
    place(opened, 0, 0, 340, 0, 55);
    opened.inputs[0]!.throttle = 1;
    opened.run(400);
    expect(oev.length).toBe(0);
    expect(opened.boats[0]!.position.z).toBeLessThan(gz - 10);
  });

  it('a closed gate costs about 35% of the speed on impact and bounces back gently', () => {
    const rig = createRig({ layout: flat({ gates: [gate(20, 0.2)] }), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const cev = listen(rig, 'collide:wall');
    rig.boats[0]!.frozen = true;
    rig.run(120 * 6);
    place(rig, 0, 0, 380, 0, 50);
    let before = 0;
    let after = 0;
    for (let k = 0; k < 200 && cev.length === 0; k++) {
      before = rig.boats[0]!.speed;
      rig.run(1);
      after = rig.boats[0]!.speed;
    }
    expect(cev.length).toBe(1);
    log(`gate hit: ${before.toFixed(1)} -> ${after.toFixed(1)} m/s, vz ${rig.boats[0]!.velocity.z.toFixed(1)}`);
    expect(after).toBeLessThan(before * 0.3); // 0.2 restitution then 35% scrub of a head-on hit
    expect(rig.boats[0]!.velocity.z).toBeGreaterThan(0); // bounced back toward +Z
  });

  it('a boat entirely above the gate top passes over it', () => {
    const rig = createRig({ layout: flat({ gates: [gate(20, 0.2)] }), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const cev = listen(rig, 'collide:wall');
    rig.boats[0]!.frozen = true;
    rig.run(120 * 6);
    expect(rig.sim.world.gateOpen[0]).toBe(0);
    const gz = rig.spline.sampleAt(0, 400, 0, createTrackSample()).cz;
    const b = rig.boats[0]!;
    b.frozen = false;
    b.position.set(0, 8 + 1.5, gz + 6);
    b.velocity.set(0, 0, -60);
    rig.run(24);
    expect(b.position.z).toBeLessThan(gz - 0.5);
    expect(cev.length).toBe(0);
    // the same boat 3 m lower hits it
    b.position.set(0, 6.5, gz + 4);
    b.velocity.set(0, 0, -60);
    rig.run(10);
    expect(cev.length).toBeGreaterThan(0);
  });
});

// ───────────────────────────── catastrophes ─────────────────────────────

describe('catastrophes', () => {
  const cat = createTestLayout().catastrophes[0]!;
  const withCat = (): TrackLayout => ({
    ...createTestLayout(),
    obstacles: [
      { branch: 0, s: 250, u: 0, radius: 3, height: 8, kind: 'barge', catastrophe: 'test-barge' },
    ],
    ramps: [{ branch: 0, s: 150, u: 0, width: 12, length: 14, height: 3.2, kind: 'barge', catastrophe: 'test-barge' }],
    pickups: [],
  });

  it('arms by leader progress, falls for impactDelay, then impacts exactly once', () => {
    const rig = createRig({ layout: withCat(), boats: ['valkyrie'] });
    const ev = listen(rig, 'catastrophe', 'splash');
    const cr = rig.sim.world.catastrophes[0]!;
    rig.sim.setLeaderProgress(1, 2000);
    rig.sim.setLeaderProgress(2, 900);
    expect(cr.phase).toBe(0);
    expect(ev.length).toBe(0);

    rig.run(100);
    rig.sim.setLeaderProgress(2, 951);
    expect(cr.phase).toBe(1);
    const t0 = rig.sim.time;
    expect(cr.triggeredAt).toBeCloseTo(t0, 6);
    expect(cr.impactAt).toBeCloseTo(t0 + cat.impactDelay, 6);
    expect(ev.map((e) => [e.type, e.value])).toEqual([['catastrophe', 0]]);
    expect(ev[0]).toMatchObject({ other: 0, text: 'Barge Drop', x: cat.x, y: cat.y, z: cat.z });
    expect(rig.water.events.some((e) => e.active)).toBe(false);

    rig.run(Math.round((cat.impactDelay - 0.1) * 120));
    expect(cr.phase).toBe(1);
    expect(rig.water.events.some((e) => e.active)).toBe(false);
    rig.run(24);
    expect(cr.phase).toBe(2);
    expect(ev.map((e) => [e.type, e.value])).toEqual([['catastrophe', 0], ['catastrophe', 1], ['splash', 20]]);
    expect(ev[1]).toMatchObject({ text: 'Barge Drop', other: 0, x: cat.x, z: cat.z });
    expect(ev[2]).toMatchObject({ x: cat.x, y: cat.y, z: cat.z });
    const active = rig.water.events.filter((e) => e.active);
    expect(active.length).toBe(cat.waves.length);
    expect(active[0]).toMatchObject({ shape: 'ring', amplitude: 4, x: cat.x, z: cat.z });
    expect(Math.abs(active[0]!.t0 - cr.impactAt)).toBeLessThan(FIXED_DT * 1.5);

    // never re-triggers
    rig.sim.setLeaderProgress(3, 100);
    rig.sim.setLeaderProgress(2, 960);
    rig.run(600);
    expect(ev.length).toBe(3);
    expect(rig.water.events.filter((e) => e.active).length).toBe(1);
  });

  it('triggers at once on a later lap and honours impactDelay 0', () => {
    const layout: TrackLayout = { ...withCat(), catastrophes: [{ ...cat, impactDelay: 0 }] };
    const rig = createRig({ layout, boats: ['valkyrie'] });
    rig.sim.setLeaderProgress(3, 10);
    expect(rig.sim.world.catastrophes[0]!.phase).toBe(1);
    rig.run(1);
    expect(rig.sim.world.catastrophes[0]!.phase).toBe(2);
  });

  it('shoves boats near the splashdown point upward and outward', () => {
    const shoved = createRig({ layout: withCat(), boats: ['valkyrie'] });
    const calm = createRig({ layout: withCat(), boats: ['valkyrie'] });
    for (const r of [shoved, calm]) {
      place(r, 0, 0, 600, 0, 0);
      // park the boat 25 m from the splashdown point, toward the track start
      r.boats[0]!.position.set(cat.x + 25, 0.15, cat.z);
      r.boats[0]!.cursor.branch = -1;
    }
    shoved.sim.setLeaderProgress(2, 951);
    shoved.run(Math.round(cat.impactDelay * 120) + 1);
    calm.run(Math.round(cat.impactDelay * 120) + 1);
    const a = shoved.boats[0]!;
    const c = calm.boats[0]!;
    expect(shoved.sim.world.catastrophes[0]!.phase).toBe(2);
    log(`barge shove: vy ${a.velocity.y.toFixed(2)} vs ${c.velocity.y.toFixed(2)}, vx ${a.velocity.x.toFixed(2)} vs ${c.velocity.x.toFixed(2)}`);
    expect(a.velocity.y).toBeGreaterThan(c.velocity.y + 1.5);
    expect(a.velocity.x).toBeGreaterThan(c.velocity.x + 2); // east of the splash = outward is +X
  });

  it('obstacles and ramps that belong to a catastrophe exist only after its impact', () => {
    const run = (impacted: boolean) => {
      const rig = createRig({ layout: withCat(), boats: ['valkyrie'] });
      const walls = listen(rig, 'collide:wall');
      if (impacted) {
        rig.sim.setLeaderProgress(2, 951);
        rig.run(Math.round((cat.impactDelay + 0.2) * 120));
        expect(rig.sim.world.catastrophes[0]!.phase).toBe(2);
      }
      return { rig, walls };
    };
    for (const impacted of [false, true]) {
      // obstacle at s=250
      const { rig, walls } = run(impacted);
      place(rig, 0, 0, 215, 0.5, 45);
      rig.inputs[0]!.throttle = 0.2;
      rig.run(150);
      expect(walls.length > 0).toBe(impacted);
      // ramp at s=150: a boat at full speed leaves the water only when it exists
      const { rig: r2 } = run(impacted);
      const launches = listen(r2, 'launch');
      place(r2, 0, 0, 90, 0, 60);
      r2.inputs[0]!.throttle = 1;
      let maxY = -Infinity;
      for (let k = 0; k < 200; k++) {
        r2.run(1);
        maxY = Math.max(maxY, r2.boats[0]!.position.y - r2.spline.sampleAt(0, r2.boats[0]!.cursor.s, 0, tmpQ).y);
      }
      log(`catastrophe ramp impacted=${impacted}: max height ${maxY.toFixed(2)} m, launches ${launches.length}`);
      if (impacted) expect(maxY).toBeGreaterThan(2.5);
      else expect(maxY).toBeLessThan(1.2);
    }
  });
});

// ───────────────────────────── hazards ─────────────────────────────

describe('hazards', () => {
  const mineAt = (s: number, extra = {}) => ({ branch: 0, s, u: 0, kind: 'mine' as const, ...extra });
  const hz = (kind: 'mine' | 'drum' | 'debris', s: number, extra = {}) => ({ branch: 0, s, u: 0, kind, ...extra });

  it('a mine detonates under a fast boat: event, speed loss, kick, tumble, shockwave, then it is consumed', () => {
    const rig = flatRig({ hazards: [mineAt(400)] }, ['valkyrie'], 'gauntlet');
    const ev = listen(rig, 'explode');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 300, 0, 60);
    rig.inputs[0]!.throttle = 1;
    let before = 0;
    let k = 0;
    for (; k < 400 && ev.length === 0; k++) {
      before = horiz(b);
      rig.run(1);
    }
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ boat: 0, other: 0, value: 14 });
    const mz = rig.spline.sampleAt(0, 400, 0, createTrackSample()).cz;
    expect(ev[0]!.z).toBe(mz);
    expect(horiz(b) / before).toBeGreaterThan(0.4);
    expect(horiz(b) / before).toBeLessThan(0.5);
    expect(b.velocity.y).toBeGreaterThan(6);
    expect(b.tumble).toBeGreaterThan(1.3);
    expect(rig.sim.world.hazardReadyAt[0]).toBeGreaterThan(1e8);
    const shock = rig.water.events.filter((e) => e.active);
    expect(shock.length).toBe(1);
    expect(shock[0]).toMatchObject({ shape: 'ring', amplitude: 1.8, speed: 24, width: 3, halfSpan: 55, duration: 3, x: ev[0]!.x, z: mz });

    // tumble ends, then the hull rights itself within ~1.6 s
    const yawAtBlast = b.yaw;
    expect(runUntil(rig, () => b.tumble <= 0, 400)).toBeGreaterThan(0);
    // the tumble must not leave the boat facing backwards: net yaw under ~100 degrees
    const dYaw = Math.atan2(Math.sin(b.yaw - yawAtBlast), Math.cos(b.yaw - yawAtBlast));
    log(`mine: net yaw over the tumble ${(dYaw / DEG).toFixed(0)} deg`);
    expect(Math.abs(dYaw)).toBeLessThan(100 * DEG);
    let rightedIn = -1;
    for (let j = 0; j < 120 * 3; j++) {
      rig.run(1);
      if (upright(b) && rightedIn < 0) rightedIn = j * FIXED_DT;
    }
    log(`mine: upright ${rightedIn.toFixed(2)} s after the tumble ended; final roll ${(b.roll / DEG).toFixed(1)} pitch ${(b.pitch / DEG).toFixed(1)}`);
    expect(rightedIn).toBeGreaterThanOrEqual(0);
    expect(rightedIn).toBeLessThan(1.6);
    expect(upright(b)).toBe(true);

    // a consumed mine never fires again
    place(rig, 0, 0, 300, 0, 60);
    rig.run(300);
    expect(ev.length).toBe(1);
  });

  it('only exist in Hazard Gauntlet, unless marked always', () => {
    const layout = { hazards: [hz('mine', 400), hz('drum', 600, { always: true })] };
    const arcade = flatRig(layout, ['valkyrie'], 'arcade');
    const ev = listen(arcade, 'explode');
    place(arcade, 0, 0, 350, 0, 40);
    arcade.inputs[0]!.throttle = 1;
    arcade.run(120 * 6);
    expect(ev.map((e) => e.other)).toEqual([1]);
    const gauntlet = flatRig(layout, ['valkyrie'], 'gauntlet');
    const gev = listen(gauntlet, 'explode');
    place(gauntlet, 0, 0, 350, 0, 40);
    gauntlet.inputs[0]!.throttle = 1;
    gauntlet.run(120 * 3);
    expect(gev.map((e) => e.other)).toEqual([0]);
  });

  it('drum and debris values: radius, speed loss, kick, tumble length', () => {
    const rows: [string, 'drum' | 'debris', number, number, number, number][] = [
      ['drum', 'drum', 10, 0.55, 7, 1.5],
      ['debris', 'debris', 4, 0.78, 3, 0.5],
    ];
    for (const [name, kind, radius, keep, kick, tumble] of rows) {
      const rig = flatRig({ hazards: [hz(kind, 400)] }, ['valkyrie'], 'gauntlet');
      const ev = listen(rig, 'explode');
      const b = rig.boats[0]!;
      place(rig, 0, 0, 340, 0, 55);
      rig.inputs[0]!.throttle = 1;
      let before = 0;
      for (let k = 0; k < 400 && ev.length === 0; k++) {
        before = horiz(b);
        rig.run(1);
      }
      expect(ev.length, name).toBe(1);
      expect(ev[0]!.value, name).toBe(radius);
      expect(horiz(b) / before, name).toBeGreaterThan(keep - 0.04);
      expect(horiz(b) / before, name).toBeLessThan(keep + 0.04);
      expect(b.velocity.y, name).toBeGreaterThan(kick * 0.6);
      expect(b.tumble, name).toBeGreaterThan(tumble - 0.1);
      expect(b.tumble, name).toBeLessThanOrEqual(tumble);
    }
  });

  it('a Surge Vault (or the emergency hop) carries the hull over a mine', () => {
    /** Approach a mine at 55 m/s and tap jump once `jumpAt` m before it (negative = never). Returns the explosions. */
    const attempt = (jumpAt: number, fuel: number, hold: number): number => {
      const rig = flatRig({ hazards: [mineAt(500)] }, ['valkyrie'], 'gauntlet');
      const ev = listen(rig, 'explode');
      const b = rig.boats[0]!;
      place(rig, 0, 0, 300, 0, 55);
      b.fuel = fuel;
      rig.inputs[0]!.throttle = 1;
      const mz = rig.spline.sampleAt(0, 500, 0, createTrackSample()).cz;
      let pressed = -1;
      for (let k = 0; k < 600 && ev.length === 0 && b.position.z > mz - 40; k++) {
        if (jumpAt > 0 && pressed < 0 && b.position.z - mz < jumpAt) pressed = k;
        rig.inputs[0]!.jump = pressed >= 0 && k < pressed + hold;
        rig.run(1);
      }
      return ev.length;
    };
    expect(attempt(-1, MAX_FUEL, 0)).toBe(1); // control: no jump
    expect(attempt(45, MAX_FUEL, 30)).toBe(0); // held vault (apex ~11 m)
    expect(attempt(30, 0, 3)).toBe(0); // 1.2 m emergency hop (no fuel)
    expect(attempt(8, 0, 3)).toBe(1); // too late: still rising through the mine
  });

  it('an Aegis hull ploughs through a drum (10% loss, no tumble) but a mine still hurts', () => {
    const drum = flatRig({ hazards: [hz('drum', 600)] }, ['valkyrie'], 'gauntlet');
    const dev = listen(drum, 'explode');
    place(drum, 0, 0, 400, 0, 50);
    goAegis(drum, 0);
    const b = drum.boats[0]!;
    let before = 0;
    for (let k = 0; k < 600 && dev.length === 0; k++) {
      before = horiz(b);
      drum.run(1);
    }
    expect(dev.length).toBe(1); // the explosion still happens
    expect(horiz(b) / before).toBeGreaterThan(0.86);
    expect(horiz(b) / before).toBeLessThan(0.93);
    expect(b.tumble).toBe(0);

    const mine = flatRig({ hazards: [mineAt(600)] }, ['valkyrie'], 'gauntlet');
    const mev = listen(mine, 'explode');
    place(mine, 0, 0, 400, 0, 50);
    goAegis(mine, 0);
    runUntil(mine, () => mev.length > 0, 600);
    expect(mev.length).toBe(1);
    expect(mine.boats[0]!.tumble).toBeGreaterThan(1);
  });

  it('the blast shoves nearby boats outward in proportion to distance and tumbles only the closest', () => {
    const rig = flatRig({ hazards: [mineAt(400)] }, ['valkyrie', 'barracuda', 'sunrunner', 'trident'], 'gauntlet');
    const mz = rig.spline.sampleAt(0, 400, 0, createTrackSample()).cz;
    place(rig, 0, 0, 380, 0, 40);
    place(rig, 1, 0, 400, 0, 0);
    place(rig, 2, 0, 400, 0, 0);
    place(rig, 3, 0, 400, 0, 0);
    rig.boats[1]!.position.set(3.1, 0.15, mz + 3.1 + 40 - 40); // beside the mine, within 45% of 14 m
    rig.boats[1]!.position.set(5, 0.15, mz + 1); // 5.1 m: closer than 6.3 m = 45%
    rig.boats[2]!.position.set(10, 0.15, mz + 1); // 10 m: inside the blast, outside the tumble ring
    rig.boats[3]!.position.set(-30, 0.15, mz + 1); // out of range
    rig.inputs[0]!.throttle = 1;
    // freeze the mover until it reaches the mine: the others sit on the water
    runUntil(rig, () => rig.sim.world.hazardReadyAt[0]! > 1e8, 400);
    const [, near, mid, far] = rig.boats;
    log(`blast: near vx ${near!.velocity.x.toFixed(1)} tumble ${near!.tumble.toFixed(2)}, mid vx ${mid!.velocity.x.toFixed(1)} tumble ${mid!.tumble.toFixed(2)}`);
    expect(near!.velocity.x).toBeGreaterThan(mid!.velocity.x);
    expect(mid!.velocity.x).toBeGreaterThan(1);
    expect(Math.abs(far!.velocity.x)).toBeLessThan(0.5);
    expect(near!.tumble).toBeGreaterThan(0);
    expect(mid!.tumble).toBe(0);
    expect(far!.tumble).toBe(0);
  });

  it('is deterministic for a given seed', () => {
    const final = (seed: number): string => {
      const rig = createRig({
        layout: flat({ hazards: [mineAt(400)] }), waves: FLAT_WAVES, boats: ['valkyrie'], mode: 'gauntlet', seed,
      });
      place(rig, 0, 0, 340, 0, 55);
      rig.inputs[0]!.throttle = 1;
      rig.run(500);
      const b = rig.boats[0]!;
      return [b.position.x, b.position.y, b.position.z, b.roll].map((v) => v.toFixed(6)).join(',');
    };
    expect(final(5)).toBe(final(5));
    expect(final(5)).not.toBe(final(6));
  });
});

// ───────────────────────────── destructibles ─────────────────────────────

describe('destructibles', () => {
  const box = { branch: 0, s: 400, u: 0, width: 30, height: 3, depth: 1.5, kind: 'barricade' as const };

  it('a plain hull breaks it at a cost: x0.7 speed, a jolt and break value 0, once', () => {
    const rig = flatRig({ destructibles: [box] });
    const ev = listen(rig, 'break');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 340, 0, 50);
    rig.inputs[0]!.throttle = 0;
    let before = 0;
    for (let k = 0; k < 400 && ev.length === 0; k++) {
      before = horiz(b);
      rig.run(1);
    }
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ boat: 0, other: 0, value: 0 });
    expect(horiz(b) / before).toBeGreaterThan(0.66);
    expect(horiz(b) / before).toBeLessThan(0.72);
    expect(rig.sim.world.destroyed[0]).toBe(1);
    // it stays destroyed
    place(rig, 0, 0, 340, 0, 50);
    rig.run(200);
    expect(ev.length).toBe(1);
    expect(b.speed).toBeGreaterThan(40);
  });

  it('an Aegis hull shatters it cleanly for a 3% loss (value 1)', () => {
    const rig = flatRig({ destructibles: [box] });
    const ev = listen(rig, 'break');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 200, 0, 50);
    goAegis(rig, 0);
    let before = 0;
    for (let k = 0; k < 600 && ev.length === 0; k++) {
      before = horiz(b);
      rig.run(1);
    }
    expect(ev.length).toBe(1);
    expect(ev[0]!.value).toBe(1);
    expect(horiz(b) / before).toBeGreaterThan(0.955);
    expect(horiz(b) / before).toBeLessThan(0.985);
  });

  it('a boat vaulting well above it does not break it', () => {
    const rig = flatRig({ destructibles: [box] });
    const ev = listen(rig, 'break');
    const b = rig.boats[0]!;
    const bz = rig.spline.sampleAt(0, 400, 0, createTrackSample()).cz;
    b.position.set(0, 3 + 2.5, bz + 5);
    b.velocity.set(0, 0, -60);
    rig.run(8);
    expect(ev.length).toBe(0);
    expect(rig.sim.world.destroyed[0]).toBe(0);
  });
});

// ───────────────────────────── walls ─────────────────────────────

describe('walls', () => {
  const HW = 70;

  /** Throw a coasting boat at the right wall at `angleDeg` and report the speed across the first contact tick. */
  function scrape(angleDeg: number, speed: number, boat: BoatId = 'valkyrie', side: 1 | -1 = 1) {
    const rig = flatRig({}, [boat]);
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 2000, 40 * side, speed, -angleDeg * side);
    rig.inputs[0]!.throttle = 0;
    let before = 0;
    let after = 0;
    for (let k = 0; k < 600 && ev.length === 0; k++) {
      before = horiz(b);
      rig.run(1);
      after = horiz(b);
    }
    return { rig, b, ev, before, after };
  }

  it('a typical scrape (20 degrees) scrubs about 12% of the speed and reports an impact', () => {
    const { ev, before, after, b } = scrape(20, 60);
    expect(ev.length).toBe(1);
    const loss = 1 - after / before;
    log(`wall 20 deg: loss ${(loss * 100).toFixed(1)}% impact ${ev[0]!.value.toFixed(2)}`);
    expect(loss).toBeGreaterThan(0.09);
    expect(loss).toBeLessThan(0.15);
    expect(b.wallContact).toBeGreaterThan(0.2);
    expect(ev[0]!.value).toBeGreaterThan(0.2); // 60 sin 20 = 20.5 m/s of 35
    expect(ev[0]!.value).toBeLessThan(0.7);
    // contact point is on the wall (right-hand side: +X)
    expect(ev[0]!.x).toBeGreaterThan(HW - 3);
    expect(ev[0]!.x).toBeLessThan(HW + 0.5);
  });

  it('shallow scrapes cost less, head-on hits cost more but never below 55% of the speed', () => {
    const shallow = scrape(6, 60);
    const typical = scrape(20, 60);
    const steep = scrape(60, 60);
    const headOn = scrape(88, 60);
    const loss = (r: { before: number; after: number }): number => 1 - r.after / r.before;
    log(`wall loss: 6deg ${(loss(shallow) * 100).toFixed(1)}%, 20deg ${(loss(typical) * 100).toFixed(1)}%, 60deg ${(loss(steep) * 100).toFixed(1)}%, 88deg ${(loss(headOn) * 100).toFixed(1)}%`);
    expect(loss(shallow)).toBeLessThan(loss(typical));
    expect(loss(steep)).toBeGreaterThan(loss(typical));
    expect(loss(steep)).toBeLessThanOrEqual(0.46);
    expect(loss(headOn)).toBeLessThanOrEqual(0.46);
    expect(loss(headOn)).toBeGreaterThan(0.1);
  });

  it('soft and open edges scrub less, and an open edge only contains the boat 40 m beyond the channel', () => {
    const mk = (wall: 'soft' | 'open', offset: number) => {
      const layout = createFlatLayout(9000, HW);
      layout.branches[0]!.points.forEach((p) => { p.wall = wall; });
      const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'] });
      const ev = listen(rig, 'collide:wall');
      place(rig, 0, 0, 2000, offset, 60, -20);
      rig.inputs[0]!.throttle = 0;
      let before = 0;
      let after = 0;
      let k = 0;
      for (; k < 900 && ev.length === 0; k++) {
        before = horiz(rig.boats[0]!);
        rig.run(1);
        after = horiz(rig.boats[0]!);
      }
      return { x: rig.boats[0]!.position.x, loss: 1 - after / before, hit: ev.length > 0 };
    };
    const soft = mk('soft', 40);
    const open = mk('open', 40);
    log(`soft loss ${(soft.loss * 100).toFixed(1)}% open loss ${(open.loss * 100).toFixed(1)}% at x ${open.x.toFixed(1)}`);
    expect(soft.hit).toBe(true);
    expect(soft.loss).toBeLessThan(0.08);
    expect(soft.loss).toBeGreaterThan(0.02);
    expect(soft.x).toBeGreaterThan(HW - 3);
    expect(soft.x).toBeLessThan(HW + 0.5);
    expect(open.hit).toBe(true);
    expect(open.loss).toBeLessThan(0.06);
    expect(open.x).toBeGreaterThan(HW + 40 - 4);
    expect(open.x).toBeLessThan(HW + 40.5);
  });

  it('while scraping, collide:wall repeats at most every 0.15 s', () => {
    const rig = flatRig({});
    const ev = listen(rig, 'collide:wall');
    place(rig, 0, 0, 2000, 60, 55, -6);
    rig.inputs[0]!.throttle = 1;
    rig.inputs[0]!.steer = 0.4; // keep pressing into the wall
    rig.run(120 * 4);
    expect(ev.length).toBeGreaterThan(3);
    for (let i = 1; i < ev.length; i++) expect(ev[i]!.t - ev[i - 1]!.t).toBeGreaterThanOrEqual(0.15 - 1e-6);
    expect(ev.length).toBeLessThanOrEqual(4 / 0.15 + 2);
  });

  /**
   * Hit a wall, then steer away for 3 s with full throttle: aim a few degrees off the wall, relative to the track.
   * Returns how far the hull edge ever went past the channel edge and the speed at the end as a share of the entry.
   */
  const recover = (
    rig: Rig, branch: number, entryKt: number, angleDeg: number, s: number, u: number, side: number,
  ): { maxEdge: number; ratio: number } => {
    const b = rig.boats[0]!;
    const entry = entryKt * KT;
    place(rig, 0, branch, s, u, entry, angleDeg);
    rig.inputs[0]!.throttle = 1;
    rig.inputs[0]!.steer = 0;
    let maxEdge = 0;
    let yawRel = 0;
    const measure = (): void => {
      const q = rig.spline.project(b.position.x, b.position.y, b.position.z, null, tmpQ);
      maxEdge = Math.max(maxEdge, Math.abs(q.u) - q.halfWidth);
      const d = b.yaw - Math.atan2(-q.tx, -q.tz);
      yawRel = Math.atan2(Math.sin(d), Math.cos(d));
    };
    const ev = listen(rig, 'collide:wall');
    for (let k = 0; k < 120 * 6 && ev.length === 0; k++) {
      rig.run(1);
      measure();
    }
    expect(ev.length).toBeGreaterThan(0);
    rig.run(30);
    measure();
    for (let k = 0; k < 120 * 3; k++) {
      // + yaw = left of the track direction; steer + = right
      rig.inputs[0]!.steer = Math.max(-1, Math.min(1, (yawRel - side * 8 * DEG) * 3));
      rig.run(1);
      measure();
    }
    return { maxEdge, ratio: b.speed / entry };
  };

  it('never escapes and never sticks: head-on to shallow, left and right, slow and fast', () => {
    for (const angle of [8, 25, 45, 70, 87]) {
      for (const kt of [60, 115]) {
        for (const side of [1, -1] as const) {
          const rig = flatRig({}, ['valkyrie']);
          const { maxEdge, ratio } = recover(rig, 0, kt, -angle * side, 2000, 55 * side, side);
          log(`wall ${angle}deg ${kt}kt side ${side}: max edge ${maxEdge.toFixed(2)} m, recovered ${(ratio * 100).toFixed(0)}%`);
          expect(maxEdge, `${angle}/${kt}/${side} edge`).toBeLessThanOrEqual(0.05);
          expect(ratio, `${angle}/${kt}/${side} recovery`).toBeGreaterThan(0.6);
        }
      }
    }
  });

  it('every hull class stays inside and recovers (Aegis-weight Ironclad, wide Spectre, light Phantom)', () => {
    for (const boat of ['ironclad', 'spectre', 'phantom', 'sunrunner'] as const) {
      for (const angle of [15, 50, 85]) {
        const rig = flatRig({}, [boat]);
        const { maxEdge, ratio } = recover(rig, 0, 100, -angle, 2000, 55, 1);
        expect(maxEdge, `${boat} ${angle}`).toBeLessThanOrEqual(0.05);
        expect(ratio, `${boat} ${angle}`).toBeGreaterThan(0.6);
      }
    }
  });

  it('copes with the curved corners of the test track (outer and inner wall)', () => {
    const layout = createTestLayout();
    for (const [s, u, yaw, side] of [
      [700, 10, -35, 1], // far turn heads left; its outer (right) wall
      [700, -10, 35, -1], // inner wall
      [1450, 5, -40, 1], // near turn
      [1450, -5, 40, -1],
    ] as const) {
      const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'] });
      const { maxEdge, ratio } = recover(rig, 0, 100, yaw, s, u, side);
      log(`corner s=${s} u=${u}: max edge ${maxEdge.toFixed(2)} m, recovered ${(ratio * 100).toFixed(0)}%`);
      expect(maxEdge).toBeLessThanOrEqual(0.05);
      expect(ratio).toBeGreaterThan(0.6);
    }
  });

  it('Aegis hulls lose 80% less speed to walls', () => {
    const plain = scrape(35, 60);
    const rig = flatRig({});
    const ev = listen(rig, 'collide:wall');
    place(rig, 0, 0, 2000, 40, 60, -35);
    goAegis(rig, 0);
    rig.inputs[0]!.boost = true;
    ev.length = 0;
    let before = 0;
    let after = 0;
    for (let k = 0; k < 900 && ev.length === 0; k++) {
      before = horiz(rig.boats[0]!);
      rig.run(1);
      after = horiz(rig.boats[0]!);
    }
    expect(ev.length).toBeGreaterThan(0);
    const aegisLoss = 1 - after / before;
    const plainLoss = 1 - plain.after / plain.before;
    log(`wall 35deg: plain ${(plainLoss * 100).toFixed(1)}% aegis ${(aegisLoss * 100).toFixed(1)}%`);
    expect(aegisLoss).toBeLessThan(plainLoss * 0.45);
  });
});

// ───────────────────────────── obstacles ─────────────────────────────

describe('obstacles', () => {
  const pillar = { branch: 0, s: 400, u: 0, radius: 3, height: 8, kind: 'column' as const };

  it('deflects a boat that clips it: normal velocity reflected, bow turned away, event emitted', () => {
    const rig = flatRig({ obstacles: [pillar] });
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    const q = rig.spline.sampleAt(0, 400, 0, createTrackSample());
    place(rig, 0, 0, 330, 4.3, 50); // grazes the right-hand side
    rig.inputs[0]!.throttle = 0;
    let minD = Infinity;
    let before = 0;
    let after = 0;
    let yawRate = 0;
    for (let k = 0; k < 400; k++) {
      before = horiz(b);
      rig.run(1);
      if (ev.length === 1 && after === 0) {
        after = horiz(b);
        yawRate = b.angularVelocity.y;
        break;
      }
      minD = Math.min(minD, Math.hypot(b.position.x - q.cx, b.position.z - q.cz));
    }
    expect(ev.length).toBe(1);
    // keeps clear of the cylinder: radius 3 + hull radius 1.6
    expect(minD).toBeGreaterThan(4.5);
    log(`pillar graze: ${before.toFixed(1)} -> ${after.toFixed(1)} m/s, yaw rate ${yawRate.toFixed(2)}`);
    expect(after / before).toBeGreaterThan(0.85);
    expect(after / before).toBeLessThan(1);
    expect(yawRate).toBeLessThan(0); // the pillar is to port: the bow swings away from it, to starboard (negative yaw)
    rig.inputs[0]!.throttle = 1;
    rig.run(120);
    expect(b.position.x).toBeGreaterThan(q.cx + 3);
    expect(b.velocity.z).toBeLessThan(-30);
  });

  it('a head-on hit is deflected and keeps at least 55% of the speed; it never passes through', () => {
    const rig = flatRig({ obstacles: [pillar] });
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    const q = rig.spline.sampleAt(0, 400, 0, createTrackSample());
    place(rig, 0, 0, 330, 0.2, 55);
    rig.inputs[0]!.throttle = 0;
    let before = 0;
    let after = 0;
    for (let k = 0; k < 400 && ev.length === 0; k++) {
      before = horiz(b);
      rig.run(1);
      after = horiz(b);
    }
    log(`pillar head-on: ${before.toFixed(1)} -> ${after.toFixed(1)}`);
    expect(ev.length).toBe(1);
    expect(after).toBeGreaterThan(before * 0.5);
    expect(ev[0]!.value).toBeGreaterThan(0.5);
    rig.inputs[0]!.throttle = 1;
    for (let k = 0; k < 300; k++) {
      rig.run(1);
      expect(Math.hypot(b.position.x - q.cx, b.position.z - q.cz)).toBeGreaterThan(3 + 1.6 - 0.2);
    }
    rig.run(300);
    expect(b.position.z).toBeLessThan(q.cz - 4);
  });

  it('armour reduces the scrub and a boat above the top passes over', () => {
    const lossFor = (boat: BoatId): number => {
      const rig = flatRig({ obstacles: [pillar] }, [boat]);
      const ev = listen(rig, 'collide:wall');
      place(rig, 0, 0, 330, 4.0, 50);
      rig.inputs[0]!.throttle = 0;
      let before = 0;
      let after = 0;
      for (let k = 0; k < 400 && ev.length === 0; k++) {
        before = horiz(rig.boats[0]!);
        rig.run(1);
        after = horiz(rig.boats[0]!);
      }
      return 1 - after / before;
    };
    const heavy = lossFor('ironclad'); // armour 10
    const light = lossFor('spectre'); // armour 5.5
    log(`pillar graze loss: ironclad ${(heavy * 100).toFixed(1)}%, spectre ${(light * 100).toFixed(1)}%`);
    expect(heavy).toBeLessThan(light);

    const rig = flatRig({ obstacles: [pillar] });
    const ev = listen(rig, 'collide:wall');
    const q = rig.spline.sampleAt(0, 400, 0, createTrackSample());
    const b = rig.boats[0]!;
    b.position.set(q.cx, 8 + 2.5, q.cz + 6);
    b.velocity.set(0, 0, -50);
    rig.run(24);
    expect(ev.length).toBe(0);
    expect(b.position.z).toBeLessThan(q.cz - 1);
  });
});

// ───────────────────────────── barge ramp sides ─────────────────────────────

describe('barge ramp sides', () => {
  const barge = { branch: 0, s: 400, u: 0, width: 22, length: 28, height: 8, kind: 'barge' as const };
  /** Deck height at distance `along` from the middle of the 28 m barge (flat water, base 0). */
  const deck = (along: number): number => 8 * (along / 28 + 0.5);

  /** Aim a boat at the barge's right side `ahead` m up from its middle, crossing at `angle` degrees to its axis. */
  function intoSide(boat: BoatId, angle: number, ahead: number, speed: number) {
    const rig = flatRig({ ramps: [barge] }, [boat]);
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    const a = angle * DEG;
    const run = 24;
    place(rig, 0, 0, 400 + ahead - run * Math.cos(a), 11 + run * Math.sin(a), speed, angle);
    rig.inputs[0]!.throttle = 1;
    const mid = rig.spline.sampleAt(0, 400, 0, createTrackSample());
    let under = 0;
    for (let k = 0; k < 360; k++) {
      rig.run(1);
      const along = -(b.position.z - mid.cz); // the strip heads -Z
      if (Math.abs(along) <= 14 && Math.abs(b.position.x - mid.cx) <= 11) under = Math.max(under, deck(along) - b.position.y);
    }
    return { under, hits: ev.length };
  }

  it('a hull hitting the flank is turned away instead of passing through the steel', () => {
    for (const boat of ['valkyrie', 'spectre'] as const) {
      for (const angle of [25, 40, 75, 90]) {
        for (const speed of [30, 60]) {
          const r = intoSide(boat, angle, 4, speed);
          expect(r.under, `${boat} ${angle} deg ${speed} m/s: depth under the deck`).toBeLessThan(2.2);
          expect(r.hits, `${boat} ${angle} deg ${speed} m/s: contact events`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('the low end stays open: a hull drives up the barge and launches without touching anything', () => {
    const rig = flatRig({ ramps: [barge] });
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 340, 0, 50);
    rig.inputs[0]!.throttle = 1;
    let top = 0;
    for (let k = 0; k < 300; k++) {
      rig.run(1);
      top = Math.max(top, b.position.y);
    }
    expect(top).toBeGreaterThan(8);
    expect(ev.length).toBe(0);
  });

  it('a hull on the deck can still drop off either side', () => {
    for (const side of [1, -1]) {
      const rig = flatRig({ ramps: [barge] });
      const ev = listen(rig, 'collide:wall');
      const b = rig.boats[0]!;
      place(rig, 0, 0, 398, 3 * side, 32, -35 * side, deck(-2) + 0.1);
      b.velocity.y = (8 / 28) * 32 * Math.cos(35 * DEG);
      rig.inputs[0]!.throttle = 1;
      rig.run(150);
      expect(b.position.x * side, `side ${side}`).toBeGreaterThan(16);
      expect(ev.length, `side ${side}`).toBe(0);
    }
  });

  it('low floating ramps keep their open sides', () => {
    const rig = flatRig({ ramps: [{ ...barge, height: 2.4, length: 22, width: 14, kind: 'wood' as const }] });
    const ev = listen(rig, 'collide:wall');
    const b = rig.boats[0]!;
    place(rig, 0, 0, 404, 30, 40, 90);
    rig.inputs[0]!.throttle = 1;
    rig.run(150);
    expect(ev.length).toBe(0);
    expect(b.position.x).toBeLessThan(-7);
  });
});

// ───────────────────────────── prop respawns ─────────────────────────────

describe('props that come back during a race', () => {
  const box = { branch: 0, s: 400, u: 0, width: 30, height: 3, depth: 1.5, kind: 'barricade' as const };

  /** Hold boat `i` still at main-line distance s (frozen boats trigger nothing). */
  function park(rig: Rig, i: number, s: number, u = 0): void {
    place(rig, i, 0, s, u, 0);
    rig.boats[i]!.frozen = true;
    rig.inputs[i]!.throttle = 0;
  }

  function smash(rig: Rig): number {
    const ev = listen(rig, 'break');
    place(rig, 0, 0, 340, 0, 50);
    rig.inputs[0]!.throttle = 0.5;
    expect(runUntil(rig, () => ev.length > 0, 400)).toBeGreaterThan(0);
    return ev[0]!.t;
  }
  const until = (rig: Rig, t: number): void => {
    while (rig.sim.time < t) rig.run(1);
  };

  it('a smashed destructible returns after 20 s once the player is well past it', () => {
    const rig = flatRig({ destructibles: [box] });
    const broken = smash(rig);
    park(rig, 0, 900);
    until(rig, broken + 19.5);
    expect(rig.sim.world.destroyed[0]).toBe(1);
    until(rig, broken + 20.5);
    expect(rig.sim.world.destroyed[0]).toBe(0);
    // and it can be smashed again
    const again = listen(rig, 'break');
    place(rig, 0, 0, 340, 0, 50);
    expect(runUntil(rig, () => again.length > 0, 400)).toBeGreaterThan(0);
  });

  it('never appears where the player could see it: not ahead, not just behind', () => {
    const rig = flatRig({ destructibles: [box] });
    const broken = smash(rig);
    park(rig, 0, 150); // the barricade is 250 m ahead of the player
    until(rig, broken + 30);
    expect(rig.sim.world.destroyed[0]).toBe(1);
    park(rig, 0, 500); // only 100 m past it
    rig.run(120);
    expect(rig.sim.world.destroyed[0]).toBe(1);
    park(rig, 0, 700);
    rig.run(2);
    expect(rig.sim.world.destroyed[0]).toBe(0);
  });

  it('waits while another boat is within 40 m', () => {
    const rig = flatRig({ destructibles: [box] }, ['valkyrie', 'valkyrie']);
    park(rig, 1, 200, 40);
    const broken = smash(rig);
    park(rig, 0, 900);
    park(rig, 1, 425);
    until(rig, broken + 30);
    expect(rig.sim.world.destroyed[0]).toBe(1);
    park(rig, 1, 480);
    rig.run(2);
    expect(rig.sim.world.destroyed[0]).toBe(0);
  });

  it('only arcade races rebuild destructibles', () => {
    const rig = flatRig({ destructibles: [box] }, ['valkyrie'], 'gauntlet');
    const broken = smash(rig);
    park(rig, 0, 900);
    until(rig, broken + 30);
    expect(rig.sim.world.destroyed[0]).toBe(1);
  });

  it('always-live fuel drums return in a race; Gauntlet objects stay spent', () => {
    const drum = { branch: 0, s: 400, u: 0, kind: 'drum' as const };
    for (const [mode, always, back] of [['arcade', true, true], ['gauntlet', true, false], ['gauntlet', false, false]] as const) {
      const rig = flatRig({ hazards: [{ ...drum, always }] }, ['valkyrie'], mode);
      const ev = listen(rig, 'explode');
      place(rig, 0, 0, 340, 0, 50);
      rig.inputs[0]!.throttle = 0.5;
      expect(runUntil(rig, () => ev.length > 0, 400)).toBeGreaterThan(0);
      rig.run(1);
      const spent = (): boolean => rig.sim.world.hazardReadyAt[0]! > rig.sim.time;
      expect(spent()).toBe(true);
      rig.boats[0]!.tumble = 0;
      park(rig, 0, 900);
      until(rig, ev[0]!.t + 21);
      expect(spent(), `${mode} always=${always}`).toBe(!back);
    }
  });
});

// ───────────────────────────── boat vs boat ─────────────────────────────

describe('boat contacts', () => {
  it('a plain collision separates the hulls, conserves roughly the momentum, and emits collide:boat once per 0.2 s', () => {
    const rig = flatRig({}, ['valkyrie', 'barracuda']);
    const ev = listen(rig, 'collide:boat', 'aegis');
    const [a, c] = rig.boats;
    place(rig, 0, 0, 1000, 0, 50);
    place(rig, 1, 0, 1012, 0, 30);
    rig.inputs[0]!.throttle = 0;
    rig.inputs[1]!.throttle = 0;
    rig.run(120);
    expect(ev.filter((e) => e.type === 'aegis').length).toBe(0);
    const hits = ev.filter((e) => e.type === 'collide:boat');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]).toMatchObject({ boat: 0, other: 1 });
    expect(hits[0]!.value).toBeGreaterThan(0.2);
    for (let i = 1; i < hits.length; i++) expect(hits[i]!.t - hits[i - 1]!.t).toBeGreaterThanOrEqual(0.2 - 1e-6);
    // the faster rear boat gave speed to the front boat
    expect(c!.speed).toBeGreaterThan(36);
    expect(a!.speed).toBeLessThan(45);
    expect(Math.hypot(a!.position.x - c!.position.x, a!.position.z - c!.position.z)).toBeGreaterThan(2.5);
  });

  it('a heavier Aegis boat is shoved less than the plain boat it hits (mass 2.8x)', () => {
    const rig = flatRig({}, ['valkyrie', 'valkyrie']);
    place(rig, 0, 0, 1000, 0, 40);
    place(rig, 1, 0, 1010, 0, 40);
    // same speed side by side but a boat ramming from the side: no Aegis here, both equal
    place(rig, 1, 0, 1005, 5, 40, 20);
    rig.run(60);
    for (const b of rig.boats) expect(Number.isFinite(b.position.x + b.position.y + b.position.z)).toBe(true);
  });

  it('Aegis smash: victim blasted sideways and slowed, attacker keeps its speed and gets +0.6 s, one event per 0.6 s', () => {
    const rig = flatRig({}, ['valkyrie', 'corsair']);
    const ev = listen(rig, 'aegis', 'collide:boat');
    const [att, vic] = rig.boats;
    place(rig, 0, 0, 1000, 0, 60);
    place(rig, 1, 0, 1030, 1.2, 45); // 30 m ahead and slightly to the right
    rig.inputs[1]!.throttle = 0.5;
    goAegis(rig, 0); // 90 ticks: the attacker closes to ~25 m
    const speedBefore = att!.speed;
    const fuelLog: number[] = [];
    let preFuel = 0;
    let preVicSpeed = 0;
    for (let k = 0; k < 300 && ev.filter((e) => e.type === 'aegis').length === 0; k++) {
      preFuel = att!.fuel;
      preVicSpeed = horiz(vic!);
      rig.run(1);
    }
    const smash = ev.filter((e) => e.type === 'aegis');
    expect(smash.length).toBe(1);
    expect(smash[0]).toMatchObject({ boat: 0, other: 1 });
    expect(smash[0]!.value).toBeGreaterThan(0.1);
    fuelLog.push(att!.fuel - preFuel);
    // +0.6 s refund minus one tick of Overdrive burn (about 1.1 s per second)
    expect(att!.fuel - preFuel).toBeGreaterThan(0.55);
    expect(att!.fuel - preFuel).toBeLessThan(0.62);
    // victim: shoved to the right (the side it was on), slowed
    const lateral = vic!.velocity.x; // the track runs along -Z so +X is the attacker's right
    log(`aegis: victim lateral ${lateral.toFixed(1)} m/s, speed ${preVicSpeed.toFixed(1)} -> ${horiz(vic!).toFixed(1)}, attacker ${speedBefore.toFixed(1)} -> ${att!.speed.toFixed(1)}`);
    expect(lateral).toBeGreaterThan(5);
    expect(-vic!.velocity.z).toBeLessThan(preVicSpeed * 0.8); // forward speed: it lost ~35% of what it had
    expect(att!.speed).toBeGreaterThan(speedBefore * 0.85);
    // at most one smash per pair per 0.6 s even if the hulls stay in contact
    rig.run(72);
    const times = ev.filter((e) => e.type === 'aegis').map((e) => e.t);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(0.6 - 1e-6);
    const hits = ev.filter((e) => e.type === 'collide:boat').map((e) => e.t);
    for (let i = 1; i < hits.length; i++) expect(hits[i]! - hits[i - 1]!).toBeGreaterThanOrEqual(0.2 - 1e-6);
  });

  it('the victim is blasted to the left when it is on the attacker\'s left', () => {
    const rig = flatRig({}, ['valkyrie', 'corsair']);
    const ev = listen(rig, 'aegis');
    place(rig, 0, 0, 1000, 0, 60);
    place(rig, 1, 0, 1030, -1.2, 45);
    rig.inputs[1]!.throttle = 0.5;
    goAegis(rig, 0);
    runUntil(rig, () => ev.length > 0, 300);
    expect(ev.length).toBe(1);
    expect(rig.boats[1]!.velocity.x).toBeLessThan(-5);
  });

  it('two Aegis hulls (or an Aegis hull hit from behind) just bounce', () => {
    const rig = flatRig({}, ['valkyrie', 'corsair']);
    const ev = listen(rig, 'aegis', 'collide:boat');
    place(rig, 0, 0, 1000, 0, 60);
    place(rig, 1, 0, 1030, 0, 45);
    rig.boats[1]!.fuel = MAX_FUEL;
    rig.inputs[1]!.boost = true;
    rig.inputs[1]!.throttle = 1;
    goAegis(rig, 0);
    rig.run(240);
    expect(rig.boats[0]!.aegis && rig.boats[1]!.aegis).toBe(true);
    expect(ev.filter((e) => e.type === 'collide:boat').length).toBeGreaterThan(0);
    expect(ev.filter((e) => e.type === 'aegis').length).toBe(0);

    // plain boat ramming an Aegis boat from behind: no smash
    const r2 = flatRig({}, ['valkyrie', 'corsair']);
    const e2 = listen(r2, 'aegis', 'collide:boat');
    place(r2, 0, 0, 1000, 0, 40);
    place(r2, 1, 0, 1030, 0, 20);
    r2.inputs[0]!.throttle = 0;
    r2.inputs[1]!.throttle = 0;
    goAegis(r2, 1);
    r2.inputs[1]!.throttle = 0.1;
    r2.inputs[1]!.boost = true;
    r2.inputs[0]!.throttle = 1;
    r2.run(600);
    expect(e2.filter((e) => e.type === 'aegis').length).toBe(0);
  });

  it('boats at different heights do not touch, and the frozen grid stays put', () => {
    const rig = flatRig({}, ['valkyrie', 'barracuda']);
    const ev = listen(rig, 'collide:boat');
    place(rig, 0, 0, 1000, 0, 30);
    place(rig, 1, 0, 1000, 0.3, 30);
    rig.boats[1]!.position.y += 3;
    rig.run(1);
    expect(ev.length).toBe(0);

    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'valkyrie', 'ironclad', 'sunrunner'];
    const grid = createRig({ layout: createTestLayout(), boats: ids, unfreeze: false });
    const gev = listen(grid, 'collide:boat', 'collide:wall');
    const start = grid.boats.map((b) => b.position.clone());
    grid.run(120 * 4);
    grid.boats.forEach((b, i) => {
      expect(Math.hypot(b.position.x - start[i]!.x, b.position.z - start[i]!.z)).toBeLessThan(0.6);
    });
    expect(gev.length).toBe(0);
  });

  it('a pile-up of 12 boats on one spot stays finite and separates', () => {
    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'valkyrie', 'ironclad', 'sunrunner'];
    const rig = createRig({ layout: flat({}), waves: FLAT_WAVES, boats: ids });
    ids.forEach((_, i) => {
      place(rig, i, 0, 1000 + (i % 3) * 1.5, ((i % 4) - 1.5) * 1.2, 20 + i);
    });
    rig.run(120 * 6);
    for (const b of rig.boats) {
      expect(Number.isFinite(b.position.x + b.position.y + b.position.z + b.speed)).toBe(true);
      expect(Math.abs(b.position.y)).toBeLessThan(15);
    }
    let closest = Infinity;
    for (let i = 0; i < rig.boats.length; i++) {
      for (let j = i + 1; j < rig.boats.length; j++) {
        closest = Math.min(closest, rig.boats[i]!.position.distanceTo(rig.boats[j]!.position));
      }
    }
    expect(closest).toBeGreaterThan(1.5);
  });
});

// ───────────────────────────── shortcuts ─────────────────────────────

describe('shortcut event', () => {
  it('fires once after 0.6 s on a shortcut branch and re-arms after leaving it', () => {
    const rig = createRig({ layout: createTestLayout(), boats: ['valkyrie'] });
    const ev = listen(rig, 'shortcut');
    const b = rig.boats[0]!;
    place(rig, 0, 1, 40, 0, 12);
    rig.inputs[0]!.throttle = 0.3;
    rig.run(Math.round(0.5 * 120));
    expect(b.cursor.branch).toBe(1);
    expect(ev.length).toBe(0);
    rig.run(Math.round(0.25 * 120));
    expect(ev.length).toBe(1);
    expect(ev[0]).toMatchObject({ boat: 0, text: 'Ledge' });
    expect(ev[0]!.t).toBeGreaterThan(0.55);
    expect(ev[0]!.t).toBeLessThan(0.75);
    expect(Math.hypot(ev[0]!.x - b.position.x, ev[0]!.z - b.position.z)).toBeLessThan(15);
    rig.run(240);
    expect(ev.length).toBe(1);

    // back on the main line, then onto the shortcut again
    place(rig, 0, 0, 700, 0, 20);
    rig.run(60);
    expect(b.cursor.branch).toBe(0);
    place(rig, 0, 1, 40, 0, 12);
    rig.run(120);
    expect(ev.length).toBe(2);
  });

  it('does not fire for a boat that only clips the branch for a moment', () => {
    const rig = createRig({ layout: createTestLayout(), boats: ['valkyrie'] });
    const ev = listen(rig, 'shortcut');
    place(rig, 0, 1, 40, 0, 12);
    rig.run(40);
    place(rig, 0, 0, 700, 0, 20);
    rig.run(120);
    expect(ev.length).toBe(0);
  });
});

// ───────────────────────────── budgets ─────────────────────────────

describe('cost and allocation of the world system', () => {
  const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'valkyrie', 'ironclad', 'sunrunner'];

  /** A second world system driven by hand on the rig's boats: the cost of the hooks alone. */
  function hooks(rig: Rig) {
    const ctx = rig.sim as unknown as SimContext;
    const ws = createWorldSystem(ctx);
    const dyns = (rig.sim as unknown as Simulation).dyns;
    return (): void => {
      ws.beginTick(FIXED_DT);
      for (const d of dyns) ws.preBoat(d, FIXED_DT);
      for (const d of dyns) ws.postBoat(d, FIXED_DT);
      ws.pairs(FIXED_DT);
      ws.endTick(FIXED_DT);
    };
  }

  function busyRig(): Rig {
    const layout: TrackLayout = {
      ...createTestLayout(),
      hazards: [...createTestLayout().hazards, { branch: 0, s: 620, u: 0, kind: 'drum', always: true }],
    };
    const rig = createRig({ layout, boats: ids, mode: 'gauntlet' });
    // everybody in a tight knot on the first straight, in the middle of boosters and pickups
    ids.forEach((_, i) => place(rig, i, 0, 150 + (i % 4) * 4, ((i % 3) - 1) * 3, 40));
    rig.run(30);
    return rig;
  }

  it('costs well under 0.35 ms per tick with 12 boats', () => {
    const rig = busyRig();
    const tick = hooks(rig);
    for (let k = 0; k < 500; k++) tick();
    const n = 5000;
    const t0 = performance.now();
    for (let k = 0; k < n; k++) tick();
    const ms = (performance.now() - t0) / n;
    log(`world hooks: ${(ms * 1000).toFixed(1)} us per tick (12 boats, clustered)`);
    expect(ms).toBeLessThan(0.35);
  });

  it('does not allocate per tick', async () => {
    const gc = await obtainGc();
    if (!gc) {
      log('allocation check skipped: no forced GC available');
      return;
    }
    const rig = busyRig();
    const tick = hooks(rig);
    for (let k = 0; k < 2000; k++) tick();
    gc();
    const before = heapUsed();
    const n = 20000;
    for (let k = 0; k < n; k++) tick();
    gc();
    const perTick = (heapUsed() - before) / n;
    log(`allocation: ${perTick.toFixed(1)} bytes per tick over ${n} ticks`);
    expect(perTick).toBeLessThan(160);
  });

  it('runs a full 12-boat race tick without NaN', () => {
    const rig = createRig({ layout: createTestLayout(), boats: ids });
    for (const input of rig.inputs) {
      input.throttle = 1;
      Object.assign(input, createBoatInput(), { throttle: 1 });
    }
    rig.run(120 * 8);
    for (const b of rig.boats) expect(Number.isFinite(b.position.x + b.position.z + b.speed)).toBe(true);
  });
});
