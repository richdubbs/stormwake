/**
 * The ramps of Frostmaw Fjord, Kowloon Deluge and Caldera Abyss beyond the launch grid of ramps-launch.test.ts: what a
 * review of the first fix round found broken, held here (docs/review/RAMP-REVIEW.md, round two).
 *
 *  - a planar ramp is solid from the side (hulls passed through the flank and under the deck);
 *  - Kowloon's slab ramp takes a boat that comes at it from the right of the canal;
 *  - at top speed, and under Overdrive where a course allows it, the flight stays off the walls (the flight guide);
 *  - the guide rides out a brief touch, ends once the hull stays down, and never runs on a legacy course;
 *  - the ramps before the rain culvert and the garage shutter do not carry a pilot past those mouths.
 */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import { FIXED_DT, KT, createTrackSample, createWaterSample, type PlayableTrackId, type RampDef, type TrackLayout } from '../src/core/types';
import { createRig, type Rig } from '../src/physics/testing';
import { aLatFor } from '../src/physics/tuning';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { flightFaults, runRampTrial, type RampResult, type RampTrial } from './support/rampRig';

const COURSES: readonly PlayableTrackId[] = ['frostmaw', 'kowloon', 'caldera'];
const DEG = Math.PI / 180;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Makes what a catastrophe makes: its ramps and routes stand, long enough ago for its waves to have run. */
function open(rig: Rig, layout: TrackLayout, ...ids: (string | undefined)[]): void {
  const sim = rig.sim as unknown as { applyCatastrophe(i: number, triggeredAt: number, impactAt: number): void };
  for (const id of new Set(ids)) {
    if (!id) continue;
    sim.applyCatastrophe(layout.catastrophes.findIndex((c) => c.id === id), rig.sim.time - 26, rig.sim.time - 25);
  }
}

/** Puts the player's hull on the water at (x, z), heading `heading`, moving that way at `kt`. */
function launchAt(rig: Rig, x: number, z: number, heading: number, kt: number): void {
  const b = rig.boats[0]!;
  const w = createWaterSample();
  const y = rig.water.sample(x, b.position.y + 1, z, rig.sim.time, b.cursor, w, 0).height + 0.15;
  b.position.set(x, y, z);
  b.prevPosition.copy(b.position);
  b.quaternion.setFromEuler(new THREE.Euler(0, heading, 0, 'YXZ'));
  b.prevQuaternion.copy(b.quaternion);
  b.velocity.set(-Math.sin(heading) * kt * KT, 0, -Math.cos(heading) * kt * KT);
}

/**
 * Drives unsteered into one flank of a ramp, `deg` off its axis, through the point of the flank `cross` m along from the
 * ramp's middle. Returns the furthest the hull's centre got under the deck while it was inside the footprint, m.
 */
function flankDrive(track: PlayableTrackId, layout: TrackLayout, def: RampDef, side: 1 | -1, cross: number): number {
  const rig = createRig({ layout, waves: TRACK_BY_ID[track].waves, boats: ['valkyrie'], seed: 3 });
  const b = rig.boats[0]!;
  open(rig, layout, def.catastrophe, layout.branches[def.branch]?.catastrophe);
  const pose = createRampPose(def, rig.spline);
  const a = 18 * DEG;
  const hx = pose.fx * Math.cos(a) - side * pose.rx * Math.sin(a);
  const hz = pose.fz * Math.cos(a) - side * pose.rz * Math.sin(a);
  const px = pose.x + pose.fx * cross + side * pose.rx * (def.width / 2);
  const pz = pose.z + pose.fz * cross + side * pose.rz * (def.width / 2);
  b.cursor.branch = def.branch;
  b.cursor.s = def.s - 40;
  b.cursor.mainS = def.s - 40;
  rig.sim.resetBoat(b, 85);
  launchAt(rig, px - hx * 30, pz - hz * 30, Math.atan2(-hx, -hz), 85);
  let under = 0;
  for (let k = 0; k < 240; k++) {
    rig.inputs[0]!.throttle = 0.8;
    rig.run(1);
    const along = (b.position.x - pose.x) * pose.fx + (b.position.z - pose.z) * pose.fz;
    const across = (b.position.x - pose.x) * pose.rx + (b.position.z - pose.z) * pose.rz;
    if (Math.abs(along) <= def.length / 2 && Math.abs(across) <= def.width / 2 - 1) {
      under = Math.max(under, rampSurfaceHeight(pose, b.position.x, b.position.z) - b.position.y);
    }
  }
  return under;
}

describe('a planar ramp is solid from the side', () => {
  for (const track of COURSES) {
    it(`${track}: a hull driven into either flank never goes under the deck`, () => {
      const layout = getTrackLayout(track);
      const bad: string[] = [];
      layout.ramps.forEach((def, ramp) => {
        for (const side of [1, -1] as const) {
          for (const cross of [-4, 2, 7]) {
            const under = flankDrive(track, layout, def, side, cross);
            if (under >= 1.2) bad.push(`${track}:${ramp} ${side > 0 ? 'right' : 'left'} flank ${cross} m: ${under.toFixed(1)} m under`);
          }
        }
      });
      expect(bad).toEqual([]);
    }, 120_000);
  }
});

describe("Kowloon's slab ramp from the right of the canal", () => {
  it('throws the boats that get onto it, and none goes under it', () => {
    let touched = 0;
    let launched = 0;
    const under: string[] = [];
    for (const speedKt of [75, 90, 105]) {
      for (const startLane of [8, 14, 20]) {
        for (const seed of [1, 2]) {
          const r = runRampTrial({ track: 'kowloon', ramp: 0, speedKt, lane: 0, startLane, pilot: 'human', seed, runUp: 70 });
          if (r.missed || !r.onDeck) continue;
          touched++;
          if (r.underDeck) under.push(`${speedKt} kt from ${startLane} m, seed ${seed}`);
          if (r.launched && r.airS >= 0.8) launched++;
        }
      }
    }
    expect(touched, 'runs that got onto the ramp (of 18)').toBeGreaterThanOrEqual(9);
    expect(under).toEqual([]);
    expect(launched / touched).toBeGreaterThanOrEqual(0.9);
  }, 60_000);
});

/** The runs of a small grid that got onto the ramp. */
function grid(track: PlayableTrackId, ramp: number, speeds: readonly number[], extra: Partial<RampTrial>): RampResult[] {
  const width = getTrackLayout(track).ramps[ramp]!.width;
  const out: RampResult[] = [];
  for (const speedKt of speeds) {
    for (const lane of [-0.2, 0, 0.2]) {
      for (const headingDeg of [-4, 4]) {
        const r = runRampTrial({ track, ramp, speedKt, lane: lane * width, headingDeg, pilot: 'human', seed: 1, ...extra });
        if (!r.missed && r.onDeck && !r.preHits) out.push(r);
      }
    }
  }
  return out;
}

const tell = (rs: readonly RampResult[]): string => rs.map((r) => `${r.trial.speedKt} kt lane ${r.trial.lane?.toFixed(1)} head ${r.trial.headingDeg}: air ${r.airS.toFixed(2)} ${flightFaults(r).join('; ')}`).join(' | ');

describe('at top speed a ramp still throws a clean jump', () => {
  const FAST: readonly (readonly [PlayableTrackId, number])[] = [
    ['frostmaw', 4], ['kowloon', 0], ['kowloon', 1], ['kowloon', 3], ['caldera', 3], ['caldera', 4], ['caldera', 5],
  ];
  for (const [track, ramp] of FAST) {
    it(`${track}:${ramp} at 108 and 118 kt`, () => {
      const runs = grid(track, ramp, [108, 118], {});
      const bad = runs.filter((r) => !r.launched || r.airS < 0.8 || flightFaults(r).length);
      expect(runs.length, 'runs that got onto the ramp (of 12)').toBeGreaterThanOrEqual(5);
      expect(1 - bad.length / runs.length, tell(bad)).toBeGreaterThanOrEqual(0.85);
    }, 60_000);
  }

  it("kowloon:5, the atrium's feeder, at 108 and 118 kt: onto the roof and into the atrium without touching a wall", () => {
    const runs = grid('kowloon', 5, [108, 118], {});
    const bad = runs.filter((r) => !r.launched || !r.reachedSecret || r.hits.length || r.needsReset);
    expect(runs.length, 'runs that got onto the ramp (of 12)').toBeGreaterThanOrEqual(8);
    expect(1 - bad.length / runs.length, tell(bad)).toBeGreaterThanOrEqual(0.85);
  }, 60_000);
});

describe('under Overdrive the flight comes down before it meets anything', () => {
  const OD: readonly (readonly [PlayableTrackId, number])[] = [
    ['frostmaw', 0], ['frostmaw', 4], ['kowloon', 0], ['caldera', 0], ['caldera', 3], ['caldera', 4],
  ];
  /** Something hit while the hull was still in the air: `type@metres past the lip`, short of the touchdown. */
  const midair = (r: RampResult): boolean => r.hits.some((h) => Number(h.slice(h.lastIndexOf('@') + 1)) < r.landAlong - 1);
  for (const [track, ramp] of OD) {
    it(`${track}:${ramp}`, () => {
      const runs = grid(track, ramp, [90, 100, 110], { overdrive: true, runUp: 120 });
      const bad = runs.filter((r) => !r.launched || midair(r));
      expect(runs.length, 'runs that got onto the ramp (of 18)').toBeGreaterThanOrEqual(1);
      // (the pilot comes out of the corner before some of these wider than a ramp can help: one in five may still touch)
      expect(1 - bad.length / runs.length, tell(bad)).toBeGreaterThanOrEqual(0.8);
    }, 60_000);
  }
});

describe('the flight guide', () => {
  /** Flies one trial and reads the ramp each tick's flight is counted to (-1: none). */
  function watch(t: RampTrial): { ramp: number; air: boolean; airTime: number }[] {
    const seen: { ramp: number; air: boolean; airTime: number }[] = [];
    runRampTrial({
      ...t,
      onTick: (_k, i) => {
        const dyn = (i.sim as unknown as { dyns: { rampFrom: number }[] }).dyns[0]!;
        seen.push({ ramp: dyn.rampFrom, air: i.phys!.airborne, airTime: i.phys!.airTime });
      },
    });
    return seen;
  }

  it("stays with a jump through the skip off the edge of the atrium's roof deck", () => {
    const seen = watch({ track: 'kowloon', ramp: 5, speedKt: 95, pilot: 'human', seed: 1, lane: 0, headingDeg: 0 });
    const up = seen.findIndex((x) => x.air);
    const touch = seen.findIndex((x, i) => i > up && !x.air);
    const again = seen.findIndex((x, i) => i > touch && x.air);
    expect(up).toBeGreaterThanOrEqual(0);
    expect(touch).toBeGreaterThan(up);
    expect(again, 'the hull leaves the deck a second time').toBeGreaterThan(touch);
    expect(seen[again]!.ramp, 'the second flight is still the ramp jump').toBe(5);
  });

  it('lets go once the hull has stayed down', () => {
    const seen = watch({ track: 'caldera', ramp: 3, speedKt: 100, pilot: 'human', seed: 1, lane: 0, headingDeg: 0 });
    const flown = seen.findIndex((x) => x.air && x.airTime > 1);
    expect(flown).toBeGreaterThanOrEqual(0);
    expect(seen[flown]!.ramp).toBe(3);
    const down = seen.findIndex((x, i) => i > flown && !x.air);
    expect(down).toBeGreaterThan(flown);
    expect(seen.slice(down + Math.round(1 / FIXED_DT)).filter((x) => !x.air).every((x) => x.ramp === -1)).toBe(true);
  });

  it('never takes up a jump on a course with the old launch model', () => {
    for (const track of ['solaris', 'ironvale'] as const) {
      const seen = watch({ track, ramp: 0, speedKt: 90, pilot: 'human', seed: 1, lane: 0, headingDeg: 0 });
      expect(seen.some((x) => x.air), `${track}: the trial flew`).toBe(true);
      expect(seen.every((x) => x.ramp === -1), track).toBe(true);
    }
  });
});

describe('the hidden mouths after a ramp stay open to a pilot', () => {
  /**
   * A pilot holding `kt` comes up the main loop toward the mouth's side of the canal and turns for the route `turnIn` m
   * before the doorway. True when the hull gets onto the route.
   */
  function turnsIn(track: PlayableTrackId, branch: number, kt: number, turnIn: number, seed: number): boolean {
    const layout = getTrackLayout(track);
    const spline = new TrackSpline(layout.branches);
    const info = spline.branchInfo(branch);
    const door = layout.branches[branch]!.doorway!;
    const rig = createRig({ layout, waves: TRACK_BY_ID[track].waves, boats: ['valkyrie'], seed });
    const b = rig.boats[0]!;
    const inp = rig.inputs[0]!;
    const start = door.s0 - 150;
    b.cursor.branch = 0;
    b.cursor.s = start;
    b.cursor.mainS = start;
    rig.sim.resetBoat(b, kt);
    const q = spline.sampleAt(0, start, 0, createTrackSample());
    const u = door.side * 4;
    launchAt(rig, q.cx + q.rx * u, q.cz + q.rz * u, Math.atan2(-q.tx, -q.tz), kt);
    const aLat = aLatFor(BOAT_BY_ID.valkyrie.handling, BOAT_BY_ID.valkyrie.baseKt) * 0.85;
    // the tightest bend of the first 90 m of the route is what the pilot slows for
    let radius = Infinity;
    const q1 = createTrackSample();
    for (let s = 0; s < 90; s += 8) {
      spline.sampleAt(branch, s, 0, q);
      spline.sampleAt(branch, s + 8, 0, q1);
      const d = wrap(Math.atan2(-q1.tx, -q1.tz) - Math.atan2(-q.tx, -q.tz));
      if (Math.abs(d) > 1e-4) radius = Math.min(radius, 8 / Math.abs(d));
    }
    const hold = Math.min(kt * KT, Math.sqrt(aLat * radius));
    const nodes = spline.samples(branch);
    const delay: [number, number, number][] = [];
    for (let k = 0; k < 120 * 20; k++) {
      delay.push([b.position.x, b.position.z, b.yaw]);
      if (delay.length > 24) delay.shift(); // 0.2 s of reaction
      const [x, z, yaw] = delay[0]!;
      const speed = Math.hypot(b.velocity.x, b.velocity.z);
      const look = Math.max(22, 0.75 * speed);
      let tx: number;
      let tz: number;
      if (b.cursor.mainS < door.s0 - turnIn) {
        spline.sampleAt(0, b.cursor.s + look, 0, q);
        tx = q.cx + q.rx * door.side * 0.35 * q.halfWidth;
        tz = q.cz + q.rz * door.side * 0.35 * q.halfWidth;
      } else {
        let best = Infinity;
        let s = 0;
        for (const n of nodes) {
          if (n.s > 220) break;
          const d = (n.x - b.position.x) ** 2 + (n.z - b.position.z) ** 2;
          if (d < best) { best = d; s = n.s; }
        }
        spline.sampleAt(branch, Math.min(info.length, s + look), 0, q);
        tx = q.cx;
        tz = q.cz;
      }
      inp.steer = Math.max(-1, Math.min(1, -3 * wrap(Math.atan2(-(tx - x), -(tz - z)) - yaw)));
      const target = b.cursor.mainS < door.s0 - turnIn ? kt * KT : hold;
      inp.throttle = speed < target ? 1 : 0.3;
      inp.brake = speed > target + 6 ? 0.8 : 0;
      rig.run(1);
      if (b.cursor.branch === branch) return true;
      if (b.cursor.mainS > info.entryMainS + 250) return false;
    }
    return false;
  }

  for (const [name, branch] of [['the rain culvert', 2], ['the garage shutter', 4]] as const) {
    it(`kowloon: ${name} takes a pilot who turns in 35 m or more before it`, () => {
      const missed: string[] = [];
      let n = 0;
      for (const kt of [65, 75, 85, 95]) {
        for (const turnIn of [35, 55, 80]) {
          n++;
          if (!turnsIn('kowloon', branch, kt, turnIn, n)) missed.push(`${kt} kt, ${turnIn} m before`);
        }
      }
      expect(missed.length / n, missed.join(' | ')).toBeLessThanOrEqual(0.2);
    }, 60_000);
  }
});
