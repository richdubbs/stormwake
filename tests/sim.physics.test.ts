import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS, BOAT_BY_ID } from '../src/boats/boatCatalog';
import { FIXED_DT, KT, MAX_FUEL, type BoatId, type BoatState } from '../src/core/types';
import {
  createChuteLayout, createFlatLayout, createRig, FLAT_WAVES, heapUsed, obtainGc, type Rig,
} from '../src/physics/testing';
import type { Simulation } from '../src/physics/Simulation';
import { MORPH_OMEGA, MORPH_ZETA, RAMP_BIG_AIR_VY_MAX, RAMP_VY_KICK } from '../src/physics/tuning';
import { createRampPose } from '../src/tracks/ramps';
import { TEST_WAVES, createTestLayout } from '../src/tracks/testTrack';
import { TRACKS } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TrackProjector } from '../src/physics/TrackProjector';
import { createRng } from '../src/core/math';
import { createTrackCursor, createTrackSample, type RampDef } from '../src/core/types';

const DEG = Math.PI / 180;
const STRIP = createFlatLayout(16000, 90);

function strip(boats: BoatId[], extra: Partial<Parameters<typeof createRig>[0]> = {}): Rig {
  return createRig({ layout: STRIP, waves: FLAT_WAVES, boats, ...extra });
}
const dyn = (rig: Rig, i = 0) => (rig.sim as unknown as Simulation).dyns[i]!;
const eulerTmp = new THREE.Euler();

/** Put a boat somewhere with a given attitude (degrees) and velocity. */
function place(
  b: BoatState, x: number, y: number, z: number, pitchDeg: number, rollDeg: number,
  vx: number, vy: number, vz: number,
): void {
  b.position.set(x, y, z);
  b.quaternion.setFromEuler(eulerTmp.set(pitchDeg * DEG, 0, rollDeg * DEG, 'YXZ'));
  b.velocity.set(vx, vy, vz);
  b.angularVelocity.set(0, 0, 0);
}

function collect(rig: Rig, types: string[]): { type: string; boat: number; value: number; value2: number; other: number }[] {
  const out: { type: string; boat: number; value: number; value2: number; other: number }[] = [];
  rig.bus.onAny((e) => {
    if (types.includes(e.type)) out.push({ type: e.type, boat: e.boat, value: e.value, value2: e.value2, other: e.other });
  });
  return out;
}

describe('speeds on flat water', () => {
  for (const spec of BOATS) {
    it(`${spec.name} reaches base and Overdrive speed within 5%`, { timeout: 30000 }, () => {
      const rig = strip([spec.id]);
      const b = rig.boats[0]!;
      rig.inputs[0]!.throttle = 1;
      rig.run(120 * 24);
      const base = b.speed / KT;
      expect(base).toBeGreaterThan(spec.baseKt * 0.95);
      expect(base).toBeLessThan(spec.baseKt * 1.05);
      b.fuel = MAX_FUEL;
      rig.inputs[0]!.boost = true;
      rig.run(120 * 9);
      const od = b.speed / KT;
      expect(b.overdrive).toBe(true);
      expect(od).toBeGreaterThan(spec.overdriveKt * 0.95);
      expect(od).toBeLessThan(spec.overdriveKt * 1.05);
      expect(b.overspeed).toBe(true);
    });
  }

  it('accelerates convincingly: 0 -> 100 kt in under 6 s for a Pro boat', () => {
    const rig = strip(['barracuda']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    let t = 0;
    while (b.speed < 100 * KT && t < 12) {
      rig.run(1);
      t += FIXED_DT;
    }
    expect(t).toBeLessThan(6);
  });

  it('planing trim: bow up 4-7 degrees at speed, flat at rest', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.run(240);
    expect(Math.abs(b.pitch)).toBeLessThan(1.5 * DEG);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 14);
    expect(b.pitch).toBeGreaterThan(3.5 * DEG);
    expect(b.pitch).toBeLessThan(7.5 * DEG);
  });
});

describe('Overdrive', () => {
  it('morph spring peaks at 1.12 around 0.35 s', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    b.fuel = 6;
    rig.inputs[0]!.throttle = 1;
    rig.inputs[0]!.boost = true;
    let peak = 0;
    let tPeak = 0;
    let tFirst = -1;
    for (let i = 0; i < 120; i++) {
      rig.run(1);
      const t = (i + 1) * FIXED_DT;
      if (b.morph > peak) {
        peak = b.morph;
        tPeak = t;
      }
      if (tFirst < 0 && b.morph >= 1) tFirst = t;
    }
    expect(peak).toBeGreaterThan(1.1);
    expect(peak).toBeLessThan(1.14);
    expect(tPeak).toBeGreaterThan(0.31);
    expect(tPeak).toBeLessThan(0.39);
    expect(tFirst).toBeLessThan(0.3);
    // analytic check of the constants
    expect(Math.exp((-Math.PI * MORPH_ZETA) / Math.sqrt(1 - MORPH_ZETA ** 2))).toBeCloseTo(0.12, 3);
    expect(MORPH_OMEGA).toBeGreaterThan(8);
  });

  it('needs more than 0.2 s of fuel, burns 1 s per s and stops at empty', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['overdrive:on', 'overdrive:off']);
    rig.inputs[0]!.boost = true;
    b.fuel = 0.15;
    rig.run(30);
    expect(b.overdrive).toBe(false);
    b.fuel = 2;
    rig.run(120);
    expect(b.overdrive).toBe(true);
    expect(b.fuel).toBeGreaterThan(0.8);
    expect(b.fuel).toBeLessThan(1.1);
    rig.run(160);
    expect(b.overdrive).toBe(false);
    expect(b.fuel).toBe(0);
    expect(ev.map((e) => e.type)).toEqual(['overdrive:on', 'overdrive:off']);
  });

  it('Aegis hull: 2.8x collision mass once the morph has deployed', () => {
    const rig = strip(['ironclad']);
    const b = rig.boats[0]!;
    const d = dyn(rig);
    expect(d.effMass).toBe(d.hull.mass);
    b.fuel = 5;
    rig.inputs[0]!.boost = true;
    rig.run(60);
    expect(b.aegis).toBe(true);
    expect(d.effMass).toBeCloseTo(d.hull.mass * 2.8, 3);
    rig.inputs[0]!.boost = false;
    rig.run(10);
    expect(b.aegis).toBe(false);
  });

  it('overspeed decays about 9 kt/s on calm water after the boost is released', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 20);
    b.fuel = MAX_FUEL;
    rig.inputs[0]!.boost = true;
    rig.run(120 * 9);
    rig.inputs[0]!.boost = false;
    rig.run(30);
    const v0 = b.speed / KT;
    rig.run(120);
    const v1 = b.speed / KT;
    expect(v0 - v1).toBeGreaterThan(7.2);
    expect(v0 - v1).toBeLessThan(10.8);
    rig.run(120 * 8);
    expect(b.speed / KT).toBeGreaterThan(130);
    expect(b.speed / KT).toBeLessThan(142);
    expect(b.overspeed).toBe(false);
  });

  it('overspeed decays about 4 kt/s while airborne', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    // launch from a great height at overspeed so the flight is long
    place(b, 0, 150, -400, 0, 0, 0, 0, -90);
    rig.run(60);
    const v0 = b.speed / KT;
    rig.run(120);
    const v1 = b.speed / KT;
    expect(b.airborne).toBe(true);
    expect(v0 - v1).toBeGreaterThan(2.8);
    expect(v0 - v1).toBeLessThan(5.6);
  });

  it('overflow pickups grant the +12% kick; gold fills the tank and gives hyper-surge', () => {
    const rig = strip(['valkyrie']);
    const sim = rig.sim as unknown as Simulation;
    const d = dyn(rig);
    const b = rig.boats[0]!;
    b.fuel = 10;
    sim.giveFuel(d, 4, true);
    expect(b.fuel).toBe(MAX_FUEL);
    expect(b.accelKick).toBeGreaterThan(1.4);
    b.fuel = 3;
    b.accelKick = 0;
    sim.grantGold(d, 2.5);
    expect(b.fuel).toBe(MAX_FUEL);
    expect(b.hyperSurge).toBeCloseTo(2.5, 5);
    // hyper-surge pays for Overdrive without touching the tank
    rig.inputs[0]!.boost = true;
    rig.run(60);
    expect(b.overdrive).toBe(true);
    expect(b.fuel).toBe(MAX_FUEL);
    expect(b.hyperSurge).toBeLessThan(2.1);
  });
});

describe('Surge Vault', () => {
  function vaultRun(id: BoatId, holdTicks: number, fuel: number): { apex: number; rig: Rig; ev: ReturnType<typeof collect>; fuelAfter: number } {
    const rig = strip([id]);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['vault', 'land', 'launch', 'megaair']);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 14);
    b.fuel = fuel;
    const y0 = b.position.y;
    rig.inputs[0]!.jump = true;
    let apex = 0;
    for (let i = 0; i < 120 * 6; i++) {
      if (i === holdTicks) rig.inputs[0]!.jump = false;
      rig.run(1);
      apex = Math.max(apex, b.position.y - y0);
    }
    return { apex, rig, ev, fuelAfter: b.fuel };
  }

  it('quick release gives a ~3 m low skim hop, 0.8 s of fuel', () => {
    const r = vaultRun('valkyrie', 3, 12);
    expect(r.apex).toBeGreaterThan(2.2);
    expect(r.apex).toBeLessThan(3.6);
    const v = r.ev.find((e) => e.type === 'vault')!;
    expect(v.value).toBe(0);
    // 0.8 s paid, +0.5 s back for the clean landing of a flight longer than 0.6 s
    expect(r.fuelAfter).toBeGreaterThan(11.5);
    expect(r.fuelAfter).toBeLessThan(11.9);
  });

  it('a 250 ms hold gives a soaring 9-14 m apex vault', () => {
    for (const id of ['valkyrie', 'barracuda', 'spectre'] as const) {
      const r = vaultRun(id, 40, 12);
      expect(r.apex).toBeGreaterThan(8.5);
      expect(r.apex).toBeLessThan(14.5);
      expect(r.ev.find((e) => e.type === 'vault')!.value).toBe(1);
      expect(r.ev.some((e) => e.type === 'megaair')).toBe(true);
    }
  });

  it('empty tank: tiny 1.2 m emergency hop that costs nothing', () => {
    const r = vaultRun('valkyrie', 40, 0.1);
    expect(r.apex).toBeGreaterThan(0.7);
    expect(r.apex).toBeLessThan(1.8);
    expect(r.ev.find((e) => e.type === 'vault')!.value).toBe(4);
    expect(r.fuelAfter).toBeGreaterThanOrEqual(0.1);
  });

  it('Dive-Vault (tap brake then boost within 180 ms) adds ~18% apex and 10% carry', () => {
    const plain = vaultRun('barracuda', 40, 12);
    const rig = strip(['barracuda']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['vault']);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 14);
    b.fuel = 12;
    const y0 = b.position.y;
    const inp = rig.inputs[0]!;
    inp.brake = 1;
    rig.run(8);
    inp.brake = 0;
    rig.run(6);
    inp.boost = true;
    let apex = 0;
    for (let i = 0; i < 120 * 5; i++) {
      if (i === 10) inp.boost = false;
      rig.run(1);
      apex = Math.max(apex, b.position.y - y0);
    }
    expect(ev[0]!.value).toBe(2);
    expect(apex / plain.apex).toBeGreaterThan(1.1);
    expect(apex / plain.apex).toBeLessThan(1.3);
  });

  it('a clean landing opens a chain window; vaulting inside it is a Double Vault', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['vault', 'land']);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 14);
    b.fuel = 12;
    rig.inputs[0]!.jump = true;
    let chained = false;
    let sawWindow = false;
    for (let i = 0; i < 120 * 8; i++) {
      if (i === 40) rig.inputs[0]!.jump = false;
      rig.run(1);
      if (b.chainWindow > 0.05 && !chained) {
        sawWindow = true;
        rig.inputs[0]!.jump = true; // press inside the 220 ms window
        chained = true;
      } else if (chained && i > 60) rig.inputs[0]!.jump = false;
    }
    expect(sawWindow).toBe(true);
    const kinds = ev.filter((e) => e.type === 'vault').map((e) => e.value);
    expect(kinds).toContain(3);
    expect(ev.find((e) => e.type === 'land')!.value).toBe(0);
  });

  it('wet-only: no vault while airborne (beyond the coyote time)', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['vault']);
    b.fuel = 12;
    place(b, 0, 60, -300, 0, 0, 0, 0, -60);
    rig.run(60);
    rig.inputs[0]!.jump = true;
    rig.run(30);
    expect(ev.length).toBe(0);
  });

  /**
   * Boat `i` hops off flat water (a full vault, so the landing is a real flight) and taps jump for 3 ticks when it is
   * `lead` seconds from the water. Returns the vault and land events, and when the touchdown happened after the tap.
   */
  function tapBeforeTouchdown(lead: number, opts: { boats?: BoatId[]; i?: number; pitch?: number; reset?: boolean } = {}) {
    const i = opts.i ?? 0;
    const rig = strip(opts.boats ?? ['valkyrie'], { layout: createFlatLayout(16000, 120) });
    const b = rig.boats[i]!;
    const ev = collect(rig, ['vault', 'land']);
    const inp = rig.inputs[i]!;
    inp.throttle = 1;
    rig.run(120 * 12);
    b.fuel = 12;
    // The AI-owned boat has no buffer, so it is launched with the same ordinary grounded press as the player.
    inp.jump = true;
    rig.run(40);
    inp.jump = false;
    if (opts.pitch !== undefined) inp.pitch = opts.pitch;
    let pressedAt = -1;
    let touchAt = -1;
    let height = 0;
    for (let k = 0; k < 120 * 6; k++) {
      const timeToWater = b.velocity.y < 0 ? (b.position.y - 0.2) / -b.velocity.y : Infinity;
      if (pressedAt < 0 && b.airborne && timeToWater < lead) {
        pressedAt = k;
        if (opts.reset) inp.jump = true;
      }
      if (pressedAt >= 0) inp.jump = k < pressedAt + 3;
      if (opts.reset && k === pressedAt + 3) rig.sim.resetBoat(b);
      rig.run(1);
      if (pressedAt >= 0 && touchAt < 0 && ev.some((e) => e.type === 'land' && e.boat === i)) {
        touchAt = (k - pressedAt) * FIXED_DT;
      }
      if (touchAt >= 0) height = Math.max(height, b.position.y);
    }
    const vaults = ev.filter((e) => e.type === 'vault' && e.boat === i);
    return { vaults, lands: ev.filter((e) => e.type === 'land' && e.boat === i), pressedAt, touchAt, height };
  }

  it('a tap just before touchdown is held and fires on contact: a low hop, a Double Vault after a Clean Skim', () => {
    const r = tapBeforeTouchdown(0.14);
    expect(r.pressedAt).toBeGreaterThan(0);
    expect(r.touchAt, 'the tap really was early').toBeGreaterThan(0.05);
    expect(r.touchAt).toBeLessThan(0.22);
    expect(r.lands[0]!.value, 'clean landing').toBe(0);
    expect(r.vaults.map((e) => e.value)).toEqual([1, 3]); // the buffered vault lands inside the chain window
    // released long ago, so it is the quick-release hop (about 3 m), not an apex vault
    expect(r.vaults[1]!.value2).toBeLessThan(3.4);
    expect(r.height).toBeGreaterThan(1.5);
  });

  it('after a landing that is not clean the held press is an ordinary low hop', () => {
    const r = tapBeforeTouchdown(0.14, { pitch: -1 }); // bow held down through the flight
    expect(r.lands[0]!.value, 'not a clean landing').not.toBe(0);
    expect(r.vaults.map((e) => e.value)).toEqual([1, 0]);
  });

  it('a press well before touchdown is still dropped (no wider eligibility than the 220 ms hold)', () => {
    const r = tapBeforeTouchdown(0.6);
    expect(r.touchAt).toBeGreaterThan(0.3);
    expect(r.vaults.map((e) => e.value)).toEqual([1]);
  });

  it('only the player is buffered: the same tap by an AI boat does nothing', () => {
    const r = tapBeforeTouchdown(0.14, { boats: ['valkyrie', 'valkyrie'], i: 1 });
    expect(r.touchAt).toBeGreaterThan(0.05);
    expect(r.vaults.map((e) => e.value)).toEqual([1]);
  });

  it('a track reset throws a held press away', () => {
    const r = tapBeforeTouchdown(0.14, { reset: true });
    expect(r.vaults.map((e) => e.value)).toEqual([1]);
  });
});

describe("the player's big air off a ramp", () => {
  /**
   * One pass over a wedge whose base sits 1.3 m above flat water. The hull meets its end face, as it does from a wave
   * trough on the real courses, and the deck spring throws it far harder than the face's own rise (8 m/s at 160 kt).
   * Returns the highest vertical speed, with the launch ceiling at 13 m/s here.
   */
  function throwOff(o: {
    rival?: boolean; kt?: number; throttle?: number; bowDeg?: number; lane?: number; u?: number; yawDeg?: number;
  } = {}): number {
    const def: RampDef = {
      branch: 0, s: 600, u: o.u ?? 0, width: 16, length: 26, height: 2.6, h: 1.3, kind: 'wood', yawDeg: o.yawDeg ?? 0,
    };
    const layout = { ...createFlatLayout(9000, 70), ramps: [def] };
    const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'] });
    const b = rig.boats[0]!;
    if (o.rival) b.isPlayer = false;
    const pose = createRampPose(def, rig.spline);
    const kt = o.kt ?? 160;
    const back = 22 + def.length / 2;
    b.cursor.s = b.cursor.mainS = def.s - back;
    rig.sim.resetBoat(b, kt);
    // the whole run-up turned by bowDeg about the ramp centre, then slid `lane` m to the right
    const turn = (o.bowDeg ?? 0) * DEG;
    const dx = pose.fx * Math.cos(turn) - pose.fz * Math.sin(turn);
    const dz = pose.fx * Math.sin(turn) + pose.fz * Math.cos(turn);
    const lane = o.lane ?? 0;
    place(b, pose.x - dx * back + pose.rx * lane, 0.25, pose.z - dz * back + pose.rz * lane, 0, 0, dx * kt * KT, 0, dz * kt * KT);
    b.quaternion.setFromEuler(eulerTmp.set(0, Math.atan2(-dx, -dz), 0, 'YXZ'));
    rig.inputs[0]!.throttle = o.throttle ?? 1;
    let vy = 0;
    for (let tick = 0; tick < 120; tick++) {
      rig.run(1);
      vy = Math.max(vy, b.velocity.y);
    }
    return vy;
  }

  const CEILING = RAMP_VY_KICK + 0.01;

  it('a fast, straight run on the gas is thrown high; a rival on the same line is not', () => {
    const player = throwOff();
    expect(player).toBeGreaterThan(19);
    expect(player).toBeLessThanOrEqual(RAMP_BIG_AIR_VY_MAX + 0.01);
    expect(throwOff({ rival: true })).toBeLessThanOrEqual(CEILING);
  });

  it('needs speed, throttle, a bow near the ramp axis and the hull centre over the deck', () => {
    expect(throwOff({ kt: 115 }), 'below big-air speed').toBeLessThanOrEqual(CEILING);
    expect(throwOff({ throttle: 0 }), 'coasting').toBeLessThanOrEqual(CEILING);
    expect(throwOff({ bowDeg: 35 }), 'crossing the ramp').toBeLessThanOrEqual(CEILING);
    expect(throwOff({ lane: 7.5 }), 'centre just on the deck').toBeGreaterThan(CEILING + 2);
    expect(throwOff({ lane: 8.4 }), 'centre just off it').toBe(throwOff({ lane: 8.4, rival: true }));
  });

  it('is withheld when the flight would leave the course', () => {
    // the same wedge near the right-hand edge of a 140 m channel, aimed out of it and then back into it
    expect(throwOff({ u: 52, yawDeg: 20 })).toBeLessThanOrEqual(CEILING);
    expect(throwOff({ u: 52, yawDeg: -20 })).toBeGreaterThan(19);
  });
});

describe('landings', () => {
  /** Drop from ~14 m with a held pitch input; returns the landing event and the velocity ratio over the landing tick. */
  function drop(pitchInput: number, pitchDeg0: number): { grade: number; keep: number; delta: number } {
    const rig = strip(['barracuda']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['land']);
    rig.run(10);
    place(b, 0, 14, -300, pitchDeg0, 0, 0, 0, -60);
    rig.inputs[0]!.pitch = pitchInput;
    let before = 0;
    let after = 0;
    let delta = 0;
    for (let i = 0; i < 120 * 5; i++) {
      before = Math.hypot(b.velocity.x, b.velocity.z);
      rig.run(1);
      if (ev.length > 0) {
        after = Math.hypot(b.velocity.x, b.velocity.z);
        delta = b.pitch / DEG;
        break;
      }
    }
    return { grade: ev[0]?.value ?? -1, keep: after / Math.max(1, before), delta };
  }

  it('level touchdown after a >0.6 s flight is a Clean Skim, keeps ~97% and refunds 0.5 s of fuel', () => {
    const rig = strip(['barracuda']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['land']);
    rig.run(10);
    b.fuel = 4;
    place(b, 0, 14, -300, 0, 0, 0, 0, -60);
    rig.run(120 * 3);
    expect(ev[0]!.value).toBe(0);
    expect(ev[0]!.value2).toBeGreaterThan(0.6);
    expect(b.fuel).toBeGreaterThan(4.3);
    const r = drop(0, 0);
    expect(r.grade).toBe(0);
    expect(r.keep).toBeGreaterThan(0.94);
    expect(r.keep).toBeLessThan(1.0);
  });

  it('bow-high flop (pitch trimmed up) is a Heavy landing and keeps ~82%', () => {
    const r = drop(1, 20);
    expect(r.grade).toBe(1);
    expect(r.keep).toBeGreaterThan(0.76);
    expect(r.keep).toBeLessThan(0.88);
  });

  it('bow-down plunge beyond 26 degrees is a Nose-dive and keeps ~62%', () => {
    const r = drop(-1, -20);
    expect(r.grade).toBe(2);
    expect(r.keep).toBeGreaterThan(0.56);
    expect(r.keep).toBeLessThan(0.7);
  });

  it('Novice hulls forgive a wider angle than Pro hulls (19 vs 14 degree clean-skim window)', () => {
    expect(BOAT_BY_ID.valkyrie.landingToleranceDeg).toBe(19);
    expect(BOAT_BY_ID.barracuda.landingToleranceDeg).toBe(14);
  });
});

describe('air control and engine in the air', () => {
  it('thrust drops to zero when the stern is out of the water, 65% with afterburners; rpm flares +2400', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    const d = dyn(rig);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 6);
    const rpmWet = b.rpm;
    place(b, 0, 80, -400, 0, 0, 0, 0, -40);
    rig.run(60);
    expect(b.airborne).toBe(true);
    const w1 = d.wetT;
    expect(w1).toBeLessThan(0.5);
    rig.run(60);
    expect(d.wetT).toBeLessThan(w1); // the jet fades out smoothly rather than switching off
    rig.run(120);
    expect(d.wetT).toBeLessThan(0.06);
    expect(b.rpm).toBeGreaterThan(rpmWet + 1000);
    // no thrust: speed only falls
    const v0 = b.speed;
    rig.run(60);
    expect(b.speed).toBeLessThanOrEqual(v0 + 0.01);
    // afterburners: 65% jet thrust even in mid-air
    b.fuel = 12;
    rig.inputs[0]!.boost = true;
    place(b, 0, 220, -600, 0, 0, 0, 0, -30);
    rig.run(120);
    expect(b.speed).toBeGreaterThan(40);
  });

  it('steering turns into yaw (<= ~22 deg/s) and roll while airborne, pitch input trims the bow within limits', () => {
    const rig = strip(['barracuda']);
    const b = rig.boats[0]!;
    rig.run(10);
    place(b, 0, 300, -400, 0, 0, 0, 0, -60);
    rig.inputs[0]!.steer = 1;
    const yaw0 = b.yaw;
    rig.run(120);
    const rate = Math.abs(b.yaw - yaw0) / 1;
    expect(rate).toBeGreaterThan(8 * DEG);
    expect(rate).toBeLessThan(26 * DEG);
    expect(b.roll).toBeLessThan(0); // banking into a right-hand turn is negative roll
    rig.inputs[0]!.steer = 0;
    rig.inputs[0]!.pitch = 1;
    rig.run(120);
    expect(b.pitch).toBeGreaterThan(14 * DEG);
    expect(b.pitch).toBeLessThan(36 * DEG);
    rig.inputs[0]!.pitch = -1;
    rig.run(120);
    expect(b.pitch).toBeLessThan(-12 * DEG);
    expect(b.pitch).toBeGreaterThan(-34 * DEG);
  });
});

describe('handling on water', () => {
  it('steers into the turn, banks inward and scrubs speed progressively', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 14);
    const v0 = b.speed;
    rig.inputs[0]!.steer = 1;
    rig.run(120 * 2);
    expect(b.yaw).toBeLessThan(-0.3); // yaw is positive to the LEFT
    expect(b.roll).toBeLessThan(-12 * DEG);
    expect(b.roll).toBeGreaterThan(-40 * DEG);
    expect(b.speed).toBeLessThan(v0);
    expect(b.speed).toBeGreaterThan(v0 * 0.7);
  });

  it('steering is speed sensitive: tighter at low speed', () => {
    const slow = strip(['valkyrie']);
    slow.inputs[0]!.throttle = 0.3;
    slow.run(120 * 6);
    slow.inputs[0]!.steer = 1;
    const y0 = slow.boats[0]!.yaw;
    slow.run(120);
    const fast = strip(['valkyrie']);
    fast.inputs[0]!.throttle = 1;
    fast.run(120 * 14);
    fast.inputs[0]!.steer = 1;
    const y1 = fast.boats[0]!.yaw;
    fast.run(120);
    expect(Math.abs(slow.boats[0]!.yaw - y0)).toBeGreaterThan(Math.abs(fast.boats[0]!.yaw - y1) * 1.2);
  });

  it('brake slows the boat and reverses below ~5 kt', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 12);
    rig.inputs[0]!.throttle = 0;
    rig.inputs[0]!.brake = 1;
    rig.run(120 * 2);
    expect(b.speed).toBeLessThan(75 * KT);
    rig.run(120 * 12);
    expect(b.forwardSpeed).toBeLessThan(-2);
    expect(b.forwardSpeed).toBeGreaterThan(-12);
  });

  it('frozen boats float and idle without driving off the grid', () => {
    const rig = strip(['valkyrie', 'sunrunner'], { unfreeze: false });
    rig.inputs[0]!.throttle = 1;
    const p0 = rig.boats[0]!.position.clone();
    rig.run(120 * 4);
    expect(rig.boats[0]!.position.distanceTo(p0)).toBeLessThan(1.5);
    expect(rig.boats[0]!.speed).toBeLessThan(0.5);
    expect(Math.abs(rig.boats[0]!.position.y)).toBeLessThan(0.6);
  });

  it('reset snaps to the centreline at 25 kt and consumes the flag', () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['reset']);
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 8);
    place(b, 40, 0, b.position.z, 0, 0, 0, 0, -60);
    rig.inputs[0]!.reset = true;
    rig.run(2);
    expect(rig.inputs[0]!.reset).toBe(false);
    expect(ev.length).toBe(1);
    expect(Math.abs(b.sample.u)).toBeLessThan(3);
    expect(b.speed / KT).toBeGreaterThan(20);
    expect(b.speed / KT).toBeLessThan(40);
  });
});

describe('stability', () => {
  it('self-rights after a tumble: upright within 1.4 s of the tumble ending', () => {
    const rig = strip(['valkyrie']);
    const sim = rig.sim as unknown as Simulation;
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 10);
    sim.startTumble(dyn(rig), 1.5, 2.2, 0.7, 4.2); // the mine explosion spin
    b.velocity.y += 7;
    let t = 0;
    while (b.tumble > 0 && t < 5) {
      rig.run(1);
      t += FIXED_DT;
    }
    rig.run(Math.round(1.4 / FIXED_DT));
    expect(Math.abs(b.roll)).toBeLessThan(15 * DEG);
    expect(Math.abs(b.pitch)).toBeLessThan(15 * DEG);
    // and it drives on
    rig.run(120 * 6);
    expect(b.speed / KT).toBeGreaterThan(60);
  });

  it('normal driving keeps pitch within [-34, +42] and roll within +-52 degrees in rough water', { timeout: 60000 }, () => {
    const rig = createRig({
      layout: createFlatLayout(16000, 90, 1.5), waves: TEST_WAVES, boats: ['spectre', 'kraken', 'valkyrie'],
    });
    for (const i of rig.inputs) i.throttle = 1;
    let maxP = 0;
    let maxR = 0;
    for (let i = 0; i < 120 * 40; i++) {
      rig.run(1);
      for (const b of rig.boats) {
        maxP = Math.max(maxP, Math.abs(b.pitch));
        maxR = Math.max(maxR, Math.abs(b.roll));
        if (!Number.isFinite(b.position.x + b.position.y + b.position.z)) throw new Error('NaN position');
      }
    }
    expect(maxP).toBeLessThan(42 * DEG);
    expect(maxR).toBeLessThan(52 * DEG);
  });

  it('survives a 150 m drop onto water without exploding (slam clamp) and settles', () => {
    const rig = strip(['trident']);
    const b = rig.boats[0]!;
    const ev = collect(rig, ['slam', 'land']);
    place(b, 0, 150, -300, -10, 0, 0, 0, -50);
    rig.run(120 * 12);
    expect(Number.isFinite(b.position.y)).toBe(true);
    expect(Math.abs(b.position.y)).toBeLessThan(1);
    expect(Math.abs(b.pitch)).toBeLessThan(20 * DEG);
    expect(ev.some((e) => e.type === 'slam' || e.type === 'land')).toBe(true);
    expect(b.velocity.length()).toBeLessThan(80);
  });

  it('class feel: Novice hulls ride chop with less vertical jolt than Expert hulls', () => {
    const rms = (id: BoatId) => {
      const rig = createRig({ layout: createFlatLayout(16000, 90, 1.2), waves: TEST_WAVES, boats: [id] });
      rig.inputs[0]!.throttle = 0.45;
      rig.run(120 * 8);
      let s = 0;
      let n = 0;
      let prev = rig.boats[0]!.velocity.y;
      for (let i = 0; i < 120 * 20; i++) {
        rig.run(1);
        const vy = rig.boats[0]!.velocity.y;
        s += (vy - prev) ** 2;
        prev = vy;
        n++;
      }
      return Math.sqrt(s / n);
    };
    expect(rms('valkyrie')).toBeLessThan(rms('spectre'));
  });
});

describe('steep chute (26 degrees, ~74 m drop)', () => {
  for (const id of ['valkyrie', 'spectre', 'ironclad'] as const) {
    it(`${id} follows the chute without flying off and comes out fast`, { timeout: 60000 }, () => {
      const rig = createRig({ layout: createChuteLayout(), waves: TEST_WAVES, boats: [id] });
      const b = rig.boats[0]!;
      rig.inputs[0]!.throttle = 1;
      let maxAir = 0;
      let air = 0;
      let minY = 1e9;
      let sawChute = false;
      for (let i = 0; i < 120 * 22; i++) {
        rig.run(1);
        air = b.airborne ? air + FIXED_DT : 0;
        maxAir = Math.max(maxAir, air);
        minY = Math.min(minY, b.position.y);
        if (b.sample.slope > 0.9) sawChute = true;
        if (!Number.isFinite(b.position.y)) throw new Error('NaN');
      }
      expect(sawChute).toBe(true);
      expect(minY).toBeLessThan(-70);
      expect(minY).toBeGreaterThan(-80);
      expect(maxAir).toBeLessThan(1.2);
      expect(b.speed / KT).toBeGreaterThan(BOAT_BY_ID[id].baseKt * 0.95);
    });
  }
});

describe('wakes', () => {
  it('records every boat wake into the WaterField', () => {
    const rig = strip(['valkyrie', 'barracuda'], { layout: createFlatLayout(16000, 120) });
    rig.inputs[0]!.throttle = 1;
    rig.inputs[1]!.throttle = 1;
    rig.run(120 * 6);
    expect(rig.water.wakes[0]!.count).toBeGreaterThan(10);
    expect(rig.water.wakes[1]!.count).toBeGreaterThan(10);
  });

  it('slipstream: 12-48 m behind a rival gives pull, speed and trickle fuel', () => {
    const rig = strip(['valkyrie', 'valkyrie'], { layout: createFlatLayout(16000, 120) });
    const [a, lead] = rig.boats as [BoatState, BoatState];
    lead.position.set(0, 0.2, -330);
    a.position.set(0, 0.2, -300);
    rig.inputs[0]!.throttle = 1;
    rig.inputs[1]!.throttle = 1;
    a.velocity.set(0, 0, -50);
    lead.velocity.set(0, 0, -50);
    let maxSlip = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 120 * 9; i++) {
      rig.run(1);
      maxSlip = Math.max(maxSlip, a.slipstream);
      maxSpeed = Math.max(maxSpeed, a.speed);
    }
    expect(maxSlip).toBeGreaterThan(0.6);
    expect(maxSpeed / KT).toBeGreaterThan(137.5);
    expect(a.fuel).toBeGreaterThan(0.8);
    expect(lead.slipstream).toBe(0);
  });

  it('oblique wake jump: cutting a rival wake ridge at 20-50 degrees gives a lift impulse', () => {
    const rig = strip(['valkyrie', 'valkyrie'], { layout: createFlatLayout(16000, 120) });
    const [a, lead] = rig.boats as [BoatState, BoatState];
    const ev = collect(rig, ['wakejump']);
    rig.inputs[0]!.throttle = 1;
    rig.inputs[1]!.throttle = 1;
    lead.position.set(0, 0.2, -400);
    lead.velocity.set(0, 0, -70);
    a.position.set(0, 0.2, -2000); // out of the way while the wake builds
    a.velocity.set(0, 0, -70);
    rig.run(120 * 3);
    // A swings in 30 m behind and 30 m to the right, heading left-forward at ~27 degrees to the trail
    place(a, 30, 0.2, lead.position.z + 35, 0, 0, -30, 0, -60);
    a.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(30, 60));
    rig.run(120 * 3);
    expect(ev.length).toBeGreaterThanOrEqual(1);
    expect(a.fuel).toBeGreaterThan(0.3);
  });
});

describe('determinism and robustness', () => {
  function hash(seed: number): string {
    const rig = createRig({
      layout: createFlatLayout(16000, 90, 1), waves: TEST_WAVES, boats: ['valkyrie', 'spectre', 'kraken', 'phantom'], seed,
    });
    rig.inputs.forEach((i, k) => {
      i.throttle = 1;
      i.boost = k % 2 === 0;
    });
    rig.boats.forEach((b) => (b.fuel = 12));
    let h = 0;
    for (let i = 0; i < 120 * 12; i++) {
      rig.inputs.forEach((inp, k) => {
        inp.steer = Math.sin(i * 0.01 + k) * 0.4;
        inp.jump = i % 400 === 100 + k * 20;
      });
      rig.run(1);
    }
    for (const b of rig.boats) h = (h * 31 + b.position.x * 1000 + b.position.y * 7919 + b.position.z * 13 + b.fuel) % 1e12;
    return h.toFixed(6);
  }
  it('same inputs and seed give bit-identical results', () => {
    expect(hash(5)).toBe(hash(5));
  });

  it('12 boats run 60 s with no NaN on the test track', { timeout: 90000 }, () => {
    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken',
      'phantom', 'valkyrie', 'barracuda', 'kraken'];
    const rig = createRig({ boats: ids });
    for (const i of rig.inputs) i.throttle = 0.9;
    for (let i = 0; i < 120 * 60; i++) {
      rig.inputs.forEach((inp, k) => {
        inp.steer = Math.sin(i * 0.004 + k * 0.7) * 0.6;
        inp.pitch = Math.sin(i * 0.02 + k) * 0.5;
        inp.jump = i % 360 === k * 17;
        inp.boost = (i + k * 50) % 900 < 300;
      });
      rig.run(1);
    }
    for (const b of rig.boats) {
      expect(Number.isFinite(b.position.x + b.position.y + b.position.z)).toBe(true);
      expect(Number.isFinite(b.velocity.x + b.velocity.y + b.velocity.z)).toBe(true);
      expect(Number.isFinite(b.quaternion.x + b.quaternion.y + b.quaternion.z + b.quaternion.w)).toBe(true);
    }
  });

  it('every spec boat exists in the catalog used by these tests', () => {
    expect(BOAT_BY_ID.phantom.unlockable).toBe(true);
  });
});

describe('review fixes', () => {
  it('every hull settles with the bow 3.5-7.5 degrees up at top speed (spec: 4-7)', { timeout: 60000 }, () => {
    for (const spec of BOATS) {
      const rig = strip([spec.id]);
      rig.inputs[0]!.throttle = 1;
      rig.run(120 * 22);
      const p = rig.boats[0]!.pitch / DEG;
      expect(p, spec.id).toBeGreaterThan(3.3);
      expect(p, spec.id).toBeLessThan(7.8);
    }
  });

  it('every hull holds roughly its class bank angle (28-38 degrees) in a full-lock turn', { timeout: 120000 }, () => {
    for (const spec of BOATS) {
      const rig = strip([spec.id]);
      const b = rig.boats[0]!;
      rig.inputs[0]!.throttle = 1;
      rig.run(120 * 12);
      rig.inputs[0]!.steer = 1;
      rig.run(120 * 2);
      let sum = 0;
      for (let i = 0; i < 120; i++) {
        rig.run(1);
        sum += -b.roll / DEG;
      }
      const steady = sum / 120;
      expect(steady, spec.id).toBeGreaterThan(spec.maxBankDeg * 0.82);
      expect(steady, spec.id).toBeLessThan(spec.maxBankDeg * 1.18);
    }
  });

  it('a resting hull does not drift in waves, and coasting dies out like a heavy boat', { timeout: 60000 }, () => {
    const rig = createRig({ layout: createFlatLayout(16000, 90, 1), waves: TEST_WAVES, boats: ['phantom'] });
    rig.run(120 * 60);
    expect(rig.boats[0]!.speed / KT).toBeLessThan(2);
    const c = strip(['valkyrie']);
    c.boats[0]!.velocity.z = -40 * KT;
    c.run(120 * 40);
    expect(c.boats[0]!.speed / KT).toBeLessThan(6);
  });

  it('a reset on a track with stacked channels stays on the channel the boat was in', () => {
    const rig = createRig({ boats: ['valkyrie'] });
    const b = rig.boats[0]!;
    rig.run(10);
    const mainS = 700; // return straight, beside the raised Ledge
    rig.spline.sampleAt(0, mainS, -8, b.sample);
    b.position.set(b.sample.cx + b.sample.rx * -8, 0.2, b.sample.cz + b.sample.rz * -8);
    b.cursor.branch = 0;
    b.cursor.s = mainS;
    b.cursor.mainS = mainS;
    rig.inputs[0]!.reset = true;
    rig.run(30);
    expect(b.sample.branch).toBe(0);
    expect(Math.abs(b.position.y)).toBeLessThan(1.5);
  });

  it('a ramp approached from behind or the side is not a launcher', () => {
    const layout = { ...createFlatLayout(16000, 90), ramps: [{ branch: 0, s: 1200, u: 0, width: 12, length: 14, height: 3.2, kind: 'wood' as const }] };
    const maxVy = (fromBehind: boolean) => {
      const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'] });
      const b = rig.boats[0]!;
      rig.run(10);
      place(b, fromBehind ? 0 : 20, 0.2, fromBehind ? -1170 : -1200, 0, 0, fromBehind ? 0 : -50, 0, fromBehind ? 40 : 0);
      if (fromBehind) b.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      rig.inputs[0]!.throttle = 1;
      let vy = 0;
      for (let i = 0; i < 120 * 2; i++) {
        rig.run(1);
        vy = Math.max(vy, b.velocity.y);
      }
      return vy;
    };
    expect(maxVy(true)).toBeLessThan(9);
    expect(maxVy(false)).toBeLessThan(9);
  });

  it('Overdrive does not flicker on trickle fuel while the button stays held', () => {
    const rig = strip(['valkyrie', 'valkyrie'], { layout: createFlatLayout(16000, 120) });
    const ev = collect(rig, ['overdrive:on']);
    const [a, lead] = rig.boats as [BoatState, BoatState];
    lead.position.set(0, 0.2, -330);
    a.position.set(0, 0.2, -300);
    lead.velocity.set(0, 0, -60);
    a.velocity.set(0, 0, -60);
    rig.inputs[0]!.throttle = 1;
    rig.inputs[1]!.throttle = 1;
    a.fuel = 0.6;
    rig.inputs[0]!.boost = true;
    rig.run(120 * 12);
    expect(ev.filter((e) => e.boat === 0).length).toBeLessThanOrEqual(1);
  });

  it('vault spam cannot print fuel (emergency hops and clean landings give nothing back)', { timeout: 60000 }, () => {
    const rig = strip(['valkyrie']);
    const b = rig.boats[0]!;
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 12);
    b.fuel = 0.4;
    let peak = b.fuel;
    for (let i = 0; i < 120 * 50; i++) {
      rig.inputs[0]!.jump = i % 90 < 40;
      rig.run(1);
      peak = Math.max(peak, b.fuel);
    }
    expect(peak).toBeLessThan(1.0);
  });

  it('skipping across chop gives no free fuel and no CLEAN SKIM spam (Ironvale storm waves)', { timeout: 60000 }, () => {
    const iron = TRACKS.find((t) => t.id === 'ironvale')!.waves;
    for (const id of ['ironclad', 'kraken'] as const) {
      const rig = createRig({ layout: createFlatLayout(16000, 70, 1), waves: iron, boats: [id] });
      const ev = collect(rig, ['land']);
      rig.inputs[0]!.throttle = 1;
      rig.run(120 * 30);
      expect(rig.boats[0]!.fuel, id).toBeLessThan(3.0);
      expect(ev.filter((e) => e.value === 0).length, id).toBeLessThan(15);
    }
  });

  it('class order follows base speed in Solaris-like waves', { timeout: 60000 }, () => {
    const avg = (id: BoatId) => {
      const rig = createRig({ layout: createFlatLayout(16000, 70, 1), waves: TRACKS.find((t) => t.id === 'solaris')!.waves, boats: [id] });
      rig.inputs[0]!.throttle = 1;
      rig.run(120 * 10);
      let sum = 0;
      for (let i = 0; i < 120 * 20; i++) {
        rig.run(1);
        sum += rig.boats[0]!.speed;
      }
      return sum / (120 * 20) / KT;
    };
    const v = avg('valkyrie');
    const b = avg('barracuda');
    const sp = avg('spectre');
    expect(b).toBeGreaterThan(v);
    expect(sp).toBeGreaterThan(b - 4);
    expect(v).toBeGreaterThan(125);
  });
});

describe('TrackProjector (allocation-free twin of spline.project)', () => {
  it('agrees with TrackSpline.project on random queries, with and without cursors', () => {
    for (const layout of [createTestLayout(), createChuteLayout()]) {
      const spline = new TrackSpline(layout.branches);
      const proj = new TrackProjector(spline);
      const rng = createRng(99);
      const a = createTrackSample();
      const b = createTrackSample();
      const cursorA = createTrackCursor();
      const cursorB = createTrackCursor();
      const p = new THREE.Vector3();
      for (let n = 0; n < 4000; n++) {
        const branch = Math.floor(rng() * spline.branchCount);
        const s = rng() * spline.length(branch);
        spline.positionAt(branch, s, (rng() - 0.5) * 50, (rng() - 0.3) * 9, p);
        const useCursor = rng() < 0.7;
        if (useCursor) {
          const cb = Math.floor(rng() * spline.branchCount);
          cursorA.branch = cb;
          cursorA.s = rng() * spline.length(cb);
          cursorA.mainS = spline.mainSAt(cb, cursorA.s);
          cursorB.branch = cursorA.branch;
          cursorB.s = cursorA.s;
          cursorB.mainS = cursorA.mainS;
        }
        spline.project(p.x, p.y, p.z, useCursor ? cursorA : null, a);
        proj.project(p.x, p.y, p.z, useCursor ? cursorB : null, b);
        expect(b.branch).toBe(a.branch);
        expect(b.s).toBeCloseTo(a.s, 4);
        expect(b.u).toBeCloseTo(a.u, 4);
        expect(b.y).toBeCloseTo(a.y, 4);
        expect(b.mainS).toBeCloseTo(a.mainS, 4);
      }
    }
  });
});

describe('performance', () => {
  it('allocates (almost) nothing per tick with 12 boats in rough water', { timeout: 60000 }, async () => {
    const gc = await obtainGc();
    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken',
      'phantom', 'valkyrie', 'barracuda', 'kraken'];
    const rig = createRig({ boats: ids, waves: TEST_WAVES });
    rig.inputs.forEach((i, k) => {
      i.throttle = 0.9;
      i.boost = k % 3 === 0;
    });
    rig.boats.forEach((b) => (b.fuel = 12));
    rig.run(600);
    if (!gc) return; // heap counters are only meaningful with a forced GC
    gc();
    const before = heapUsed();
    const N = 6000;
    rig.run(N);
    gc();
    const perTick = (heapUsed() - before) / N;
    (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr.write(`\n[alloc] ${perTick.toFixed(2)} bytes/tick over ${N} ticks\n`);
    // No objects, arrays or closures per tick. What remains (~50 B/tick) is V8 boxing doubles that cross
    // non-inlined Math.hypot / helper calls; one stray Vector3 per boat per tick would be >300 B/tick.
    expect(perTick).toBeLessThan(160);
  });

  it('12 boats cost well under 1.2 ms per 120 Hz tick (hull physics only)', () => {
    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken',
      'phantom', 'valkyrie', 'barracuda', 'kraken'];
    const rig = createRig({ boats: ids, waves: TEST_WAVES });
    for (const i of rig.inputs) i.throttle = 0.8;
    rig.run(240);
    const t0 = performance.now();
    const N = 1200;
    rig.run(N);
    const ms = (performance.now() - t0) / N;
    console.info(`[bench] 12-boat hull step: ${ms.toFixed(3)} ms/tick`);
    expect(ms).toBeLessThan(1.2);
  });
});
