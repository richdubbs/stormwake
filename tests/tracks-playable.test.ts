/**
 * "Is it playable" regression for the real tracks: full AI-driven races through the real RaceSession (grid, countdown,
 * checkpoint clock, laps, finish), with the player boat driven by the same AI as the rivals. Found and pinned:
 *  - the Solaris Inner Temple Run mouth was walled off by a solid buoy line, so the AI pack piled up against it at the harbour
 *    mouth and four of six races timed out before the first checkpoint;
 *  - Ironvale baffle blocks / moored barges left 2-4 m cracks against the chute and gorge walls that wedged wide hulls;
 *  - with no gap at all, a cylinder against a wall still stopped boats dead on its rear wall-side quarter;
 *  - low ramps fired hulls that met them in a wave trough 20-35 m into the air, and boats drove through barge sides.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type BoatState, type EventMode,
  type PlayableTrackId,
} from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { createRig, type Rig } from '../src/physics/testing';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { activeCourseIds, activeNewCourseIds } from './support/courses';

interface Result { phase: string; time: number; lap: number; minClock: number; finite: boolean; catastrophePhase: number }

function race(track: PlayableTrackId, mode: EventMode, boat: BoatId, livery: number): Result {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const cfg = defaultRaceConfig(track, mode, boat, livery);
  const session = createRaceSession(cfg, { layout, spline, water, bus: new EventBus() });
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  const cap = Math.round(420 / FIXED_DT);
  let minClock = 999;
  let finite = true;
  let catastrophePhase = 0;
  for (let tick = 0; tick < cap && session.phase !== 'finished' && session.phase !== 'failed'; tick++) {
    for (const c of session.sim.world.catastrophes) catastrophePhase = Math.max(catastrophePhase, c.phase);
    info.racing = session.phase === 'racing';
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    if (session.phase === 'racing' && session.hud.checkpointTime < minClock) minClock = session.hud.checkpointTime;
    if (tick % 60 === 0 && !Number.isFinite(session.player.position.x + session.player.position.y + session.player.position.z + session.player.speed)) finite = false;
  }
  driver.dispose();
  return { phase: session.phase, time: session.sim.time, lap: session.hud.lap, minClock, finite, catastrophePhase };
}

describe('the real tracks are playable end to end (AI-driven races)', () => {
  const TRACKS: PlayableTrackId[] = activeCourseIds();

  for (const track of TRACKS) {
    // The Kraken is the widest hull: it is the one that wedges into cracks and loses the most time in traffic.
    for (const [boat, livery] of [['valkyrie', 0], ['kraken', 0]] as [BoatId, number][]) {
      it(`${track}: 12-boat 3-lap arcade race with the ${boat} finishes inside the checkpoint clock`, () => {
        const r = race(track, 'arcade', boat, livery);
        expect(r.finite).toBe(true);
        expect(r.phase).toBe('finished');
        expect(r.lap).toBe(3);
        // Never within 3 s of "TIME EXTENDED FAIL" for a competent driver on the pack's pace.
        expect(r.minClock).toBeGreaterThan(3);
      }, 180_000);
    }

    for (const mode of ['slalom', 'gauntlet'] as const) {
      it(`${track}: a one-lap ${mode} run finishes`, () => {
        const r = race(track, mode, 'valkyrie', 0);
        expect(r.finite).toBe(true);
        expect(r.phase).toBe('finished');
        // one lap: the lap-2 set pieces never arm (Synesthesia has two), so the routes they open stay closed
        expect(r.catastrophePhase).toBe(0);
      }, 120_000);
    }
  }

  it('Solaris: the main channel wall is open where the Inner Temple Run leaves it (a solid wall makes the shortcut unreachable)', () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const q = createTrackSample();
    const branch = layout.branches[1]!;
    expect(branch.entryS).toBeDefined();
    spline.sampleAt(0, branch.entryS! + 10, 0, q);
    expect(q.wall).toBe('open');
    // ...and closes again before the first colonnade arches, so the S is still a bounded course.
    spline.sampleAt(0, 700, 0, q);
    expect(q.wall).toBe('soft');
  });

  it('no obstacle leaves a wedge-trap crack (0.6-4.5 m) against a solid wall on Ironvale', () => {
    const layout = getTrackLayout('ironvale');
    const spline = new TrackSpline(layout.branches);
    const q = createTrackSample();
    const bad: string[] = [];
    for (const o of layout.obstacles) {
      if (o.kind !== 'baffle' && o.kind !== 'barge') continue; // piers/cranes are architectural and sit 1-2 m off the wall by design
      spline.sampleAt(o.branch, o.s, o.u, q);
      if (q.wall === 'open') continue;
      const gap = q.halfWidth - (Math.abs(o.u) + o.radius);
      if (gap > 0.6 && gap < 4.5) bad.push(`${o.kind}@${o.s}/u${o.u} gap ${gap.toFixed(1)} m`);
    }
    expect(bad).toEqual([]);
  });
});

// ───────────────────────────── single-boat checks on the real courses ─────────────────────────────

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

/** One boat on a real course, sailing at `kt` from distance s, offset u. `wait` seconds of idling pick the wave phase. */
function launchAt(
  track: PlayableTrackId, boat: BoatId, branch: number, s: number, u: number, kt: number,
  opts: { wait?: number; catastrophe?: string; yaw?: number; x?: number; z?: number } = {},
): { rig: Rig; b: BoatState } {
  const layout = getTrackLayout(track);
  const rig = createRig({ layout, waves: TRACK_BY_ID[track].waves, boats: [boat] });
  const b = rig.boats[0]!;
  if (opts.catastrophe) {
    const c = rig.sim.world.catastrophes.find((x) => x.id === opts.catastrophe)!;
    c.phase = 2;
    c.triggeredAt = 0;
    c.impactAt = 0;
  }
  b.frozen = true;
  rig.run(Math.round((opts.wait ?? 0) / FIXED_DT));
  b.frozen = false;
  b.cursor.branch = branch;
  b.cursor.s = s;
  b.cursor.mainS = rig.spline.mainSAt(branch, s);
  rig.sim.resetBoat(b, kt);
  const q = rig.spline.sampleAt(branch, s, u, createTrackSample());
  b.position.set(opts.x ?? q.cx + q.rx * u, q.y + 0.3, opts.z ?? q.cz + q.rz * u);
  if (opts.yaw !== undefined) {
    b.quaternion.setFromAxisAngle(UP, opts.yaw);
    b.velocity.set(-Math.sin(opts.yaw) * kt * KT, 0, -Math.cos(opts.yaw) * kt * KT);
  }
  return { rig, b };
}

const steerTo = (b: BoatState, yaw: number): number =>
  Math.max(-1, Math.min(1, Math.atan2(Math.sin(b.yaw - yaw), Math.cos(b.yaw - yaw)) * 2.5));

/** The player's hull can earn big air off a ramp; a rival's never does. */
type Pilot = 'player' | 'rival';

/**
 * Fly one ramp straight along its axis with no jump input: highest vertical speed, height over the lip, and how far
 * outside the channel the hull is where the flight ends (negative = inside).
 */
function flyRamp(
  track: PlayableTrackId, index: number, boat: BoatId, kt: number, wait: number, pilot: Pilot,
): { vy: number; overLip: number; outside: number } {
  const layout = getTrackLayout(track);
  const def = layout.ramps[index]!;
  const pose = createRampPose(def, new TrackSpline(layout.branches));
  const back = 55 + def.length / 2;
  const { rig, b } = launchAt(track, boat, def.branch, def.s - back, def.u, kt, {
    wait, catastrophe: def.catastrophe, yaw: Math.atan2(-pose.fx, -pose.fz),
    x: pose.x - pose.fx * back, z: pose.z - pose.fz * back,
  });
  b.isPlayer = pilot === 'player';
  // What is compared is how the pilot's hull flies; where a person's hull may go (onto a hidden route, through a doorway) is
  // not, so the player's boat meets the projector as a rival does (the guard only exists on the ride).
  b.aiDriven = true;
  let vy = 0;
  let overLip = 0;
  let flew = false;
  for (let tick = 0; tick < 120 * 8; tick++) {
    const along = (b.position.x - pose.x) * pose.fx + (b.position.z - pose.z) * pose.fz;
    const inp = rig.inputs[0]!;
    inp.throttle = b.speed < kt * KT ? 1 : 0.6;
    const ax = pose.x + pose.fx * (along + 25) - b.position.x;
    const az = pose.z + pose.fz * (along + 25) - b.position.z;
    inp.steer = along < def.length / 2 ? steerTo(b, Math.atan2(-ax, -az)) : 0;
    rig.run(1);
    if (along <= -def.length / 2) continue;
    vy = Math.max(vy, b.velocity.y);
    overLip = Math.max(overLip, b.position.y - (pose.y + def.height));
    if (b.airTime > 0.25) flew = true;
    if (along > def.length / 2 && (flew ? b.airTime === 0 : along > def.length / 2 + 60)) break;
  }
  return { vy, overLip, outside: Math.abs(b.sample.u) - b.sample.halfWidth };
}

/** Everything the launch ceiling binds: rivals at any speed, and the player below big-air speed. */
const CAPPED: readonly (readonly [Pilot, readonly number[]])[] = [['rival', [100, 135]], ['player', [100, 118]]];

describe('ramps launch, they do not catapult (census over wave phases)', () => {
  for (const track of ['solaris', 'ironvale', ...activeNewCourseIds()] as const) {
    it(`${track}: no wave phase fires a boat off a low ramp much faster than the ramp can explain`, () => {
      const bad: string[] = [];
      getTrackLayout(track).ramps.forEach((r, i) => {
        if (r.height >= 5) return; // the barge mega-ramps throw high by design
        for (const boat of ['valkyrie', 'spectre'] as const) {
          for (const [pilot, speeds] of CAPPED) {
            for (const kt of speeds) {
              // The ceiling is 13 m/s, or 1.15 x the face's own rise rate where that is higher (short steep ramps).
              const limit = Math.max(13, 1.15 * (r.height / r.length) * kt * KT) + 1.5;
              for (let phase = 0; phase < 8; phase++) {
                const f = flyRamp(track, i, boat, kt, phase * 0.73, pilot);
                if (f.vy > limit) {
                  bad.push(`${r.kind}@${r.s} ${pilot} ${boat} ${kt} kt phase ${phase}: vy ${f.vy.toFixed(1)} > ${limit.toFixed(1)}`);
                }
              }
            }
          }
        }
      });
      expect(bad).toEqual([]);
    }, 180_000);
  }

  it('Solaris floating ramp A stays a hop for rivals, and for the player below big-air speed', () => {
    let worst = 0;
    for (const boat of ['valkyrie', 'barracuda', 'spectre'] as const) {
      for (const [pilot, speeds] of [['rival', [100, 135, 165]], ['player', [100, 118]]] as const) {
        for (const kt of speeds) {
          for (let phase = 0; phase < 8; phase++) {
            worst = Math.max(worst, flyRamp('solaris', 1, boat, kt, phase * 0.73, pilot).overLip);
          }
        }
      }
    }
    expect(worst).toBeLessThan(12);
  }, 180_000);

  /** The same 8 wave phases for 3 hulls: flights over 12 m above the lip, and flights ending well off the course. */
  function highFlights(index: number, speeds: readonly number[], pilot: Pilot): { high: number; off: number } {
    let high = 0;
    let off = 0;
    for (const boat of ['valkyrie', 'barracuda', 'spectre'] as const) {
      for (const kt of speeds) {
        for (let phase = 0; phase < 8; phase++) {
          const f = flyRamp('solaris', index, boat, kt, phase * 0.73, pilot);
          if (f.overLip > 12) high++;
          if (f.outside > 10) off++;
        }
      }
    }
    return { high, off };
  }

  it("the player keeps v0.1.0's big air off the reef ramp at racing speed, and lands it on the course", () => {
    const player = highFlights(0, [170], 'player');
    expect(player.high, 'of 24').toBeGreaterThanOrEqual(10);
    expect(player.off).toBe(0);
    expect(highFlights(0, [170], 'rival').high).toBe(0);
  }, 180_000);

  it('floating ramp A throws the player high in some wave phases, still onto the course', () => {
    const player = highFlights(1, [135, 145], 'player');
    expect(player.high, 'of 48').toBeGreaterThanOrEqual(6);
    expect(player.off).toBe(0);
    expect(highFlights(1, [135, 145], 'rival').high).toBe(0);
  }, 180_000);

  it('on the beat course the player flies every ramp exactly as a rival does (the two bass ramps, the lip and the two that a catastrophe raises)', () => {
    getTrackLayout('synesthesia').ramps.forEach((r, i) => {
      for (const kt of [145, 170]) {
        const player = flyRamp('synesthesia', i, 'barracuda', kt, 1.46, 'player');
        expect(player, `${r.kind}@${r.s} ${kt} kt`).toEqual(flyRamp('synesthesia', i, 'barracuda', kt, 1.46, 'rival'));
      }
    });
  }, 180_000);

  it('the reef ramp still leads into the Grotto in most wave phases at racing speed', () => {
    /** Share of Overdrive runs up the left edge that end up in the cave. */
    const share = (kt: number): number => {
      let inside = 0;
      let runs = 0;
      for (const boat of ['valkyrie', 'barracuda', 'phantom'] as const) {
        for (const lane of [-52, -48, -44]) {
          for (let phase = 0; phase < 6; phase++) {
            const { rig, b } = launchAt('solaris', boat, 0, 1342, lane, kt, { wait: phase * 0.87 });
            rig.sim.grantFuel(b, 12);
            rig.inputs[0]!.throttle = 1;
            rig.inputs[0]!.boost = true;
            runs++;
            for (let tick = 0; tick < 120 * 6; tick++) {
              rig.run(1);
              if (b.sample.branch === 2 && !b.airborne && b.sample.s > 60) {
                if (Math.abs(b.sample.u) < b.sample.halfWidth) inside++;
                break;
              }
              if (b.sample.branch === 0 && b.sample.s > 1520) break;
            }
          }
        }
      }
      return inside / runs;
    };
    // A bare "ramp rise rate" ceiling passes the single-wave-phase test elsewhere but drops these to about 0.1 and 0.4.
    expect(share(145)).toBeGreaterThan(0.55);
    expect(share(185)).toBeGreaterThan(0.7);
  }, 180_000);
});

describe('no obstacle can stop a boat dead', () => {
  for (const track of activeCourseIds()) {
    it(`${track}: hulls drive past every cylinder that leaves no room against a wall, at several offsets and speeds`, () => {
      const layout = getTrackLayout(track);
      const spline = new TrackSpline(layout.branches);
      const q = createTrackSample();
      const bad: string[] = [];
      let tested = 0;
      for (const o of layout.obstacles) {
        spline.sampleAt(o.branch, o.s, o.u, q);
        const bound = q.wall === 'hard' ? q.halfWidth - 0.3 : q.wall === 'soft' ? q.halfWidth : q.halfWidth + 40;
        if (bound - (Math.abs(o.u) + o.radius) > 5.3) continue; // even the widest hull fits through
        tested++;
        const side = Math.sign(o.u) || 1;
        const start = spline.sampleAt(o.branch, o.s - 45, 0, createTrackSample());
        for (const boat of ['valkyrie', 'spectre'] as const) {
          const halfBeam = boat === 'valkyrie' ? 1.3 : 2.1;
          for (const inset of [0, 1.2, 2.8]) {
            for (const kt of [45, 135]) {
              for (const driver of ['bow parallel', 'holds lane'] as const) {
                const lane = side * (Math.min(start.halfWidth, bound) - halfBeam - 0.4 - inset);
                const { rig, b } = launchAt(track, boat, o.branch, o.s - 45, lane, kt, { catastrophe: o.catastrophe });
                let slow = 0;
                let passed = false;
                for (let tick = 0; tick < 120 * 14 && !passed; tick++) {
                  const a = spline.sampleAt(o.branch, b.sample.s + 18, lane, createTrackSample());
                  const yaw = driver === 'bow parallel' ? Math.atan2(-a.tx, -a.tz)
                    : Math.atan2(-(a.cx + a.rx * lane - b.position.x), -(a.cz + a.rz * lane - b.position.z));
                  rig.inputs[0]!.throttle = b.speed < kt * KT ? 1 : 0.55;
                  rig.inputs[0]!.steer = steerTo(b, yaw);
                  rig.run(1);
                  if (b.speed < 8 * KT) slow += FIXED_DT;
                  passed = b.sample.branch === o.branch ? b.sample.s > o.s + o.radius + 12
                    : b.sample.mainS > spline.mainSAt(o.branch, o.s) + o.radius + 12;
                }
                if (!passed || slow > 1) {
                  bad.push(`${o.kind}@${o.s}/u${o.u} ${boat} ${kt} kt inset ${inset} ${driver}: ${slow.toFixed(1)} s under 8 kt, passed ${passed}`);
                }
              }
            }
          }
        }
      }
      // Synesthesia's lap is wide open water: the cylinders that sit by a wall are the legs of its lotus and cathedral arches
      // and the columns of the crypt, a handful (the number moves with where the ride's items stand, so only "some" is asserted)
      expect(tested).toBeGreaterThan(track === 'synesthesia' ? 1 : 10);
      expect(bad.slice(0, 12), `${bad.length} runs stalled`).toEqual([]);
    }, 180_000);
  }
});

describe('Ironvale: the sunken barges and the cranes beside them', () => {
  it('leave no pocket that can hold a hull', () => {
    const spline = new TrackSpline(getTrackLayout('ironvale').branches);
    const bad: string[] = [];
    for (const boat of ['ironclad', 'barracuda', 'trident', 'corsair', 'kraken', 'spectre'] as const) {
      for (const lane of [-54, -50, -46, 46, 50, 54]) {
        for (const kt of [45, 90]) {
          const { rig, b } = launchAt('ironvale', boat, 0, 1196, lane, kt);
          let run = 0;
          let longest = 0;
          let passed = false;
          for (let tick = 0; tick < 120 * 14 && !passed; tick++) {
            const a = spline.sampleAt(0, b.sample.s + 18, lane, createTrackSample());
            rig.inputs[0]!.throttle = b.speed < kt * KT ? 1 : 0.55;
            rig.inputs[0]!.steer = steerTo(
              b, Math.atan2(-(a.cx + a.rx * lane - b.position.x), -(a.cz + a.rz * lane - b.position.z)),
            );
            rig.run(1);
            run = b.speed < 8 * KT ? run + FIXED_DT : 0;
            longest = Math.max(longest, run);
            passed = b.sample.s > 1285;
          }
          if (!passed || longest > 1.5) bad.push(`${boat} lane ${lane} ${kt} kt: stalled ${longest.toFixed(1)} s`);
        }
      }
    }
    expect(bad.slice(0, 8), `${bad.length} runs stalled`).toEqual([]);
  }, 120_000);
});

describe('Solaris lodged barge (laps 2 and 3)', () => {
  const CAT = 'barge-drop';

  it('its channel-side flank is solid: crossing it no longer takes a hull under the deck', () => {
    const layout = getTrackLayout('solaris');
    const def = layout.ramps.find((r) => r.catastrophe === CAT)!;
    const pose = createRampPose(def, new TrackSpline(layout.branches));
    for (const boat of ['valkyrie', 'spectre'] as const) {
      for (const angle of [25, 40, 75]) {
        for (const kt of [60, 110]) {
          // aim at the left flank two thirds of the way up
          const tx = pose.x + pose.fx * 4 - pose.rx * (def.width / 2);
          const tz = pose.z + pose.fz * 4 - pose.rz * (def.width / 2);
          const dx = pose.fx * Math.cos(angle * DEG) + pose.rx * Math.sin(angle * DEG);
          const dz = pose.fz * Math.cos(angle * DEG) + pose.rz * Math.sin(angle * DEG);
          const { rig, b } = launchAt('solaris', boat, 0, def.s, def.u, kt, {
            catastrophe: CAT, yaw: Math.atan2(-dx, -dz), x: tx - dx * 24, z: tz - dz * 24,
          });
          let hits = 0;
          let under = 0;
          rig.bus.on('collide:wall', () => hits++);
          for (let tick = 0; tick < 360; tick++) {
            rig.inputs[0]!.throttle = b.speed < kt * KT ? 1 : 0.6;
            rig.run(1);
            under = Math.max(under, rampSurfaceHeight(pose, b.position.x, b.position.z) - b.position.y);
          }
          expect(under, `${boat} ${angle} deg ${kt} kt: depth under the deck`).toBeLessThan(2.2);
          expect(hits, `${boat} ${angle} deg ${kt} kt: contact events`).toBeGreaterThan(0);
        }
      }
    }
  }, 60_000);

  it('nothing around the barge and its wreckage can trap a hull', () => {
    const spline = new TrackSpline(getTrackLayout('solaris').branches);
    const bad: string[] = [];
    for (const boat of ['valkyrie', 'spectre'] as const) {
      for (const s0 of [2225, 2278]) {
        for (const lane of [8, 16, 24, 30, 34, 38]) {
          for (const kt of [30, 140]) {
            for (const drift of [0, 12, -12]) { // degrees the bow is held right of the course
              const { rig, b } = launchAt('solaris', boat, 0, s0, lane, kt, { catastrophe: CAT });
              let run = 0;
              let longest = 0;
              let passed = false;
              for (let tick = 0; tick < 120 * 14 && !passed; tick++) {
                const a = spline.sampleAt(0, b.sample.s + 18, lane, createTrackSample());
                rig.inputs[0]!.throttle = b.speed < kt * KT ? 1 : 0.55;
                rig.inputs[0]!.steer = steerTo(b, Math.atan2(-a.tx, -a.tz) - drift * DEG);
                rig.run(1);
                run = b.speed < 8 * KT ? run + FIXED_DT : 0;
                longest = Math.max(longest, run);
                passed = b.sample.branch !== 0 || b.sample.mainS > 2375;
              }
              if (!passed || longest > 1.5) bad.push(`${boat} from s ${s0} lane ${lane} ${kt} kt drift ${drift}: stalled ${longest.toFixed(1)} s`);
            }
          }
        }
      }
    }
    expect(bad.slice(0, 12), `${bad.length} runs stalled`).toEqual([]);
  }, 120_000);
});

// ───────────────────────────── the Breakwater Leap opens with the barge ─────────────────────────────

describe('Solaris Breakwater Leap exists only once the barge has landed', () => {
  const LEAP = 3;

  it('a Surge Vault along the route before that never puts a boat on it', () => {
    const spline = new TrackSpline(getTrackLayout('solaris').branches);
    const lip = spline.sampleAt(LEAP, 0, 0, createTrackSample());
    const h = Math.hypot(lip.tx, lip.tz);
    const dx = lip.tx / h;
    const dz = lip.tz / h;
    const bad: string[] = [];
    for (const boat of ['valkyrie', 'barracuda', 'phantom'] as const) {
      for (const kt of [120, 150]) {
        for (const back of [35, 50, 65, 80]) {
          const x = lip.cx - dx * back;
          const z = lip.cz - dz * back;
          const onMain = spline.project(x, 1, z, null, createTrackSample());
          const { rig, b } = launchAt('solaris', boat, 0, onMain.mainS, 0, kt, { yaw: Math.atan2(-dx, -dz), x, z });
          rig.sim.grantFuel(b, 12);
          let onRoute = false;
          let moved = 0;
          for (let tick = 0; tick < 120 * 7; tick++) {
            const px = b.position.x;
            const pz = b.position.z;
            rig.inputs[0]!.throttle = b.speed < kt * KT ? 1 : 0.6;
            rig.inputs[0]!.jump = tick >= 6 && tick < 42;
            rig.run(1);
            moved = Math.max(moved, Math.hypot(b.position.x - px, b.position.z - pz));
            if (b.cursor.branch === LEAP || b.sample.branch === LEAP) onRoute = true;
          }
          if (onRoute) bad.push(`${boat} ${kt} kt from ${back} m back: rode the route`);
          if (moved > 2) bad.push(`${boat} ${kt} kt from ${back} m back: jumped ${moved.toFixed(1)} m in one tick`);
        }
      }
    }
    expect(bad.slice(0, 8), `${bad.length} runs`).toEqual([]);
  }, 120_000);

  it('afterwards the lodged barge still flings boats onto it', () => {
    const layout = getTrackLayout('solaris');
    const def = layout.ramps.find((r) => r.kind === 'barge')!;
    const pose = createRampPose(def, new TrackSpline(layout.branches));
    const back = 55 + def.length / 2;
    let landed = 0;
    let runs = 0;
    for (const boat of ['valkyrie', 'barracuda', 'spectre', 'kraken'] as const) {
      for (const kt of [130, 150, 170]) {
        const { rig, b } = launchAt('solaris', boat, 0, def.s - back, def.u, kt, {
          catastrophe: def.catastrophe, yaw: Math.atan2(-pose.fx, -pose.fz),
          x: pose.x - pose.fx * back, z: pose.z - pose.fz * back,
        });
        rig.sim.grantFuel(b, 12);
        rig.inputs[0]!.throttle = 1;
        rig.inputs[0]!.boost = true;
        let onRoute = false;
        for (let tick = 0; tick < 120 * 7 && !onRoute; tick++) {
          const along = (b.position.x - pose.x) * pose.fx + (b.position.z - pose.z) * pose.fz;
          rig.inputs[0]!.steer = along < def.length / 2 ? steerTo(b, Math.atan2(-pose.fx, -pose.fz)) : 0;
          rig.run(1);
          onRoute = b.sample.branch === LEAP && b.sample.s > 60;
        }
        runs++;
        if (onRoute) landed++;
      }
    }
    expect(landed).toBeGreaterThanOrEqual(runs - 1);
  }, 120_000);
});

// ───────────────────────────── how the rivals race ─────────────────────────────

interface PackRace {
  finishers: number; resets: number; grotto: number; leapEarly: number; leapAfter: number; bursts: number[];
  unplannedDives: number;
}

/** A full 12-boat arcade race (until the standings are final), watching what the rivals do. */
function packRace(track: PlayableTrackId, seed: number): PackRace {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[track].waves);
  const cfg = defaultRaceConfig(track, 'arcade', 'valkyrie', 0);
  cfg.seed = seed;
  const bus = new EventBus();
  const session = createRaceSession(cfg, { layout, spline, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const rivals = (session as unknown as {
    director: { stuckResets: number; racerOf(id: number): { dbgPlan: number } };
  }).director;
  const out: PackRace = { finishers: 0, resets: 0, grotto: 0, leapEarly: 0, leapAfter: 0, bursts: [], unplannedDives: 0 };
  const litAt = new Float64Array(12).fill(-1);
  bus.on('overdrive:on', (e) => {
    if (e.boat > 0) litAt[e.boat] = session.sim.time;
  });
  bus.on('overdrive:off', (e) => {
    if (e.boat <= 0 || litAt[e.boat]! < 0) return;
    out.bursts.push(session.sim.time - litAt[e.boat]!);
    litAt[e.boat] = -1;
  });
  // vault style 2 = Dive-Vault; planned ones are pressed in the AI's dive (2) or flight (4) plan states
  bus.on('vault', (e) => {
    if (e.boat > 0 && e.value === 2 && ![2, 4].includes(rivals.racerOf(e.boat).dbgPlan)) out.unplannedDives++;
  });
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  const branchOf = new Int16Array(12);
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  for (let tick = 0; tick < Math.round(420 / FIXED_DT); tick++) {
    if (session.phase === 'failed' || (session.phase === 'finished' && session.resultsFinal)) break;
    info.racing = session.phase === 'racing' || session.phase === 'finished';
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    for (const b of session.sim.boats) {
      const br = b.cursor.branch;
      if (br === branchOf[b.id]) continue;
      branchOf[b.id] = br;
      if (track !== 'solaris') continue;
      if (br === 2 && b.id > 0) out.grotto++;
      if (br === 3) {
        if (session.sim.world.catastrophes[0]!.phase === 2) out.leapAfter++;
        else out.leapEarly++;
      }
    }
  }
  out.finishers = session.progress.filter((x) => x.finished).length;
  out.resets = rivals.stuckResets + driver.stuckResets;
  driver.dispose();
  return out;
}

describe('rivals on the real courses (full 12-boat races)', () => {
  const memo = new Map<string, PackRace[]>();
  // seeds 249 and 360 on Ironvale each left a rival jammed behind the crane at s 1255 until the race closed
  const races = (track: PlayableTrackId): PackRace[] => {
    let list = memo.get(track);
    if (!list) {
      list = (track === 'solaris' ? [101, 138, 175] : [101, 249, 360]).map((seed) => packRace(track, seed));
      memo.set(track, list);
    }
    return list;
  };
  const sum = (list: PackRace[], f: (r: PackRace) => number): number => list.reduce((a, r) => a + f(r), 0);

  for (const track of ['solaris', 'ironvale', ...activeNewCourseIds()] as const) {
    it(`${track}: all twelve boats finish`, () => {
      expect(races(track).map((r) => r.finishers)).toEqual([12, 12, 12]);
    }, 180_000);

    it(`${track}: rival Overdrive comes in bursts that deploy the armour, not in flickers`, () => {
      const bursts = races(track).flatMap((r) => r.bursts).sort((a, b) => a - b);
      expect(bursts.length).toBeGreaterThan(100);
      expect(bursts[bursts.length >> 1]!, 'median burst, s').toBeGreaterThan(1);
      // 0.35 s is how long the transformation takes
      expect(bursts.filter((x) => x < 0.35).length / bursts.length, 'share shorter than the transformation').toBeLessThan(0.2);
      expect(sum(races(track), (r) => r.unplannedDives), 'Dive-Vaults nobody meant to make').toBe(0);
    }, 180_000);
  }

  it('Solaris: rivals race through the Grotto Vault without piling up stuck resets', () => {
    expect(sum(races('solaris'), (r) => r.grotto)).toBeGreaterThanOrEqual(3);
    expect(sum(races('solaris'), (r) => r.resets)).toBeLessThanOrEqual(12);
  }, 180_000);

  it('Solaris: nobody rides the Breakwater Leap before the barge has landed, and rivals still take it afterwards', () => {
    expect(sum(races('solaris'), (r) => r.leapEarly)).toBe(0);
    expect(sum(races('solaris'), (r) => r.leapAfter)).toBeGreaterThanOrEqual(3);
  }, 180_000);
});
