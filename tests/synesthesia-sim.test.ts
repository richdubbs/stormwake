/**
 * Synesthesia Rapids, the simulation side of the beat: the travelling swell, the bass ramps, the bar-locked Drop, the
 * soft landing zones, wave-riding pickups, and determinism. Mechanics run on small synthetic layouts.
 *
 * On the rebuilt course nine hidden routes leave the main line, and none of them may flatten the swell around its mouth
 * (design change 6: a swell with a flat patch at every mouth would be flat for a third of the lap). Only the three calm
 * spots of the superjump (s 4112, 4242, 4412) do. The mechanics of an ordinary side route are tested on the old test
 * layout, whose side route is not a secret and so still flattens the swell around its mouth exactly as before.
 */
import { describe, expect, it } from 'vitest';
import { BEAT_S, beatRampHeight, beatSwell, nextBarTime } from '../src/core/beatClock';
import { EventBus, type GameEvent } from '../src/core/EventBus';
import { DEG, wrapDelta } from '../src/core/math';
import {
  FIXED_DT, createBoatInput, createTrackCursor, createTrackSample, createWaterSample, type BoatId, type CatastropheDef,
  type RampDef, type TrackLayout, type WaveSetSpec,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { createAIDirector } from '../src/ai/AIDirector';
import { HullWater } from '../src/physics/HullWater';
import { evaluateLanding } from '../src/physics/SurgeVaultSystem';
import type { Simulation } from '../src/physics/Simulation';
import { createFlatLayout, createRig, FLAT_WAVES, heapUsed, obtainGc, type Rig } from '../src/physics/testing';
import { SCRIPTED_SPLASH } from '../src/physics/world/catastrophes';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createRampPose, rampSurfaceHeight, type RampPose } from '../src/tracks/ramps';
import { BEAT_SWELL_CALM_S, createSynesthesiaLayout, SYNESTHESIA_WAVES } from '../src/tracks/layouts/synesthesia';
import { WaterField, junctionWeight, swellJoints } from '../src/water/AnalyticalWaves';

const SWELL = { gain: 1, wavelength: 38.4 };
/** No Gerstner motion at all: the only moving thing is the beat swell. */
const BEAT_ONLY: WaveSetSpec = { ...FLAT_WAVES, beatSwell: SWELL };

const posesOf = (rig: Rig): RampPose[] => (rig.sim as unknown as { ramps: RampPose[] }).ramps;
const bassRamp = (s: number): RampDef => (
  { branch: 0, s, u: 0, width: 20, length: 24, height: 3.6, kind: 'wood', beat: { rest: 1.2, offsetBeats: 0 } }
);

describe('beat swell in the water field', () => {
  it('exists only when the wave set asks for it', () => {
    const spline = new TrackSpline(createTestLayout().branches);
    expect(new WaterField(spline, TEST_WAVES).beatSwellField).toBeNull();
    expect(new WaterField(spline, TEST_WAVES).beatSwellAt(500, 7)).toEqual({ h: 0, dhds: 0 });
    const field = new WaterField(spline, { ...TEST_WAVES, beatSwell: SWELL }).beatSwellField!;
    expect(field.length).toBe(spline.mainLength);
    expect(field.joints).toEqual(swellJoints(spline));
    expect(field.joints).toEqual([spline.branchInfo(1).entryMainS, spline.branchInfo(1).exitMainS]);
    const waves = spline.mainLength / field.wavelength;
    expect(Math.abs(waves - Math.round(waves))).toBeLessThan(1e-9); // a whole number of waves per lap
  });

  it('raises the main line only, flat around the calm spots, and full at every mouth of a hidden route', () => {
    const layout = createSynesthesiaLayout();
    const spline = new TrackSpline(layout.branches);
    const swell = new WaterField(spline, SYNESTHESIA_WAVES);
    const still = new WaterField(spline, { ...SYNESTHESIA_WAVES, beatSwell: undefined });
    const q = createTrackSample();
    const a = createWaterSample();
    const b = createWaterSample();
    const added = (branch: number, s: number, t: number): number => {
      spline.sampleAt(branch, s, 0, q);
      const cursor = createTrackCursor();
      cursor.branch = branch;
      cursor.s = s;
      cursor.mainS = q.mainS;
      const x = q.cx;
      const y = q.y + 0.4;
      const z = q.cz;
      swell.sample(x, y, z, t, { ...cursor }, a);
      still.sample(x, y, z, t, { ...cursor }, b);
      return a.height - b.height;
    };
    const joints = swell.beatSwellField!.joints;
    expect(joints.length, 'hidden routes opt out: only the calm spots flatten the swell').toBe(BEAT_SWELL_CALM_S.length);
    // every mouth of a hidden route that is clear of the calm spots (they lie 100 m or more from the climb's start)
    const mouths: number[] = [];
    for (let br = 1; br < spline.branchCount; br++) {
      const info = spline.branchInfo(br);
      for (const m of [info.entryMainS, info.exitMainS]) {
        if (joints.every((j) => Math.abs(wrapDelta(m, j, spline.mainLength)) > 160)) mouths.push(m);
      }
    }
    expect(mouths.length, 'mouths clear of the calm spots').toBeGreaterThanOrEqual(14);
    const strongest = new Map<number, number>();
    for (let t = 4; t < 10.4; t += 0.1) {
      for (const joint of joints) {
        for (const off of [-79, -40, 0, 40, 79]) expect(Math.abs(added(0, spline.wrapS(0, joint + off), t))).toBeLessThan(0.02);
      }
      for (let br = 1; br < spline.branchCount; br++) {
        // the middle of each hidden route, where the projection cannot hand over to the main line: the route carries no swell
        expect(added(br, spline.length(br) / 2, t)).toBe(0);
      }
      // 2 m either side of each mouth: the swell there is the swell of the rest of the lap
      for (const m of mouths) {
        for (const off of [-8, 0, 8]) strongest.set(m, Math.max(strongest.get(m) ?? 0, Math.abs(added(0, spline.wrapS(0, m + off), t))));
      }
    }
    for (const [m, peak] of strongest) expect(peak, `mouth at s ${m.toFixed(0)}`).toBeGreaterThan(0.2);
  });

  it('keeps the swell on for most of the lap and flat only around the three calm spots of the superjump (AC-25)', () => {
    const layout = createSynesthesiaLayout();
    const spline = new TrackSpline(layout.branches);
    const field = new WaterField(spline, SYNESTHESIA_WAVES).beatSwellField!;
    let full = 0;
    let flat = 0;
    let n = 0;
    for (let s = 0; s < spline.mainLength; s += 5) {
      const w = junctionWeight(s, field.joints, field.length);
      if (w >= 0.999) full++;
      if (w <= 0.001) flat++;
      n++;
    }
    expect(full / n, 'share of the lap at full swell').toBeGreaterThanOrEqual(0.6);
    expect(flat / n, 'share of the lap flat').toBeLessThanOrEqual(0.25);
    // the calm spots of the design stay exactly flat, which keeps the superjump honest
    for (const calm of [4112, 4242, 4412]) expect(junctionWeight(calm, field.joints, field.length), `s ${calm}`).toBe(0);
  });

  it('flattens the beat swell from the vortex exit over the Ego Lip, so the superjump never depends on the music', () => {
    const layout = createSynesthesiaLayout();
    const spline = new TrackSpline(layout.branches);
    const water = new WaterField(spline, SYNESTHESIA_WAVES);
    expect(water.beatSwellField!.joints.slice(-BEAT_SWELL_CALM_S.length)).toEqual([...BEAT_SWELL_CALM_S]);
    const lipS = BEAT_SWELL_CALM_S[BEAT_SWELL_CALM_S.length - 1]!;
    let climb = 0;
    let lip = 0;
    let elsewhere = 0;
    for (let t = 4; t < 10.4; t += 0.05) {
      for (let at = lipS - 300; at <= lipS + 80; at += 3) {
        const h = Math.abs(water.beatSwellAt(at, t).h);
        if (Math.abs(at - lipS) <= 72) lip = Math.max(lip, h);
        else climb = Math.max(climb, h);
      }
      elsewhere = Math.max(elsewhere, Math.abs(water.beatSwellAt(1200, t).h));
    }
    expect(lip).toBe(0);
    expect(climb).toBeLessThan(0.12); // the climb is flat between the calm spots
    expect(elsewhere).toBeGreaterThan(0.25);
  });

  it('adds the swell slope to the normal with the sign of the base gradient', () => {
    const rig = createRig({ layout: createFlatLayout(), waves: BEAT_ONLY });
    const out = createWaterSample();
    const probe = createWaterSample();
    for (const [z, t] of [[-500, 5.1], [-513.7, 6.33], [-731.2, 9.9]] as const) {
      rig.water.sample(0, 0.2, z, t, null, out);
      const e = 0.05;
      const hz = (rig.water.sample(0, 0.2, z + e, t, null, probe).height
        - rig.water.sample(0, 0.2, z - e, t, null, probe).height) / (2 * e);
      expect(-out.nz / out.ny).toBeCloseTo(hz, 2);
      expect(Math.abs(out.nx)).toBeLessThan(1e-6);
    }
  });
});

describe('the hull rides the same surface the water field reports', () => {
  it('matches WaterField.sample in height and slope, centre and probes, undamped', () => {
    // an Expert and a Novice hull: wave damping differs, but the swell is outside the damped channel
    for (const id of ['phantom', 'ironclad'] as BoatId[]) {
      const rig = createRig({ layout: createFlatLayout(), waves: BEAT_ONLY, boats: [id] });
      const boat = rig.boats[0]!;
      const sim = rig.sim as unknown as Simulation;
      const d = sim.dyns[0]!;
      const hull = new HullWater(rig.water, [], () => false);
      const ref = createWaterSample();
      for (const [z, t] of [[-400, 4.2], [-409.3, 5.65], [-777, 12.01]] as const) {
        boat.position.set(0, 0.3, z);
        rig.spline.project(0, 0.3, z, null, boat.sample);
        hull.prepare(d, t, false, false);
        rig.water.sample(0, 0.3, z, t, null, ref);
        expect(boat.sample.y + hull.centreYDyn).toBeCloseTo(ref.height, 3);
        hull.centreSlope();
        expect(hull.sz).toBeCloseTo(ref.nz / ref.ny, 4);
        expect(hull.sx).toBeCloseTo(ref.nx / ref.ny, 4);
        for (const [dx, dz] of [[0, -4], [1.4, -2], [-1.4, 3.5], [0.5, 4.2]] as const) {
          hull.probe(dx, 0.3, z + dz, t);
          rig.water.sample(dx, 0.3, z + dz, t, null, ref);
          expect(hull.yDyn).toBeCloseTo(0, 6); // all of it is in the base channel
          expect(hull.yBase).toBeCloseTo(ref.height, 2);
          expect(hull.sz).toBeCloseTo(ref.nz / ref.ny, 3);
        }
      }
    }
  });
});

describe('bass ramps', () => {
  it('follow the beat clock from sim time alone, per simulation, without touching the layout', () => {
    const course: TrackLayout = {
      ...createFlatLayout(), ramps: [bassRamp(600), { ...bassRamp(900), beat: undefined, height: 2.4 }],
    };
    const rig = createRig({ layout: course, waves: BEAT_ONLY });
    const other = createRig({ layout: course, waves: BEAT_ONLY });
    const [bass, fixed] = posesOf(rig) as [RampPose, RampPose];
    expect(bass.height).toBe(beatRampHeight(course.ramps[0]!, 0));
    let lowest = Infinity;
    let highest = -Infinity;
    for (let tick = 0; tick < 2 * 16 * BEAT_S * 120; tick++) {
      rig.run(1);
      expect(bass.height).toBe(beatRampHeight(course.ramps[0]!, rig.sim.time));
      expect(fixed.height).toBe(2.4);
      lowest = Math.min(lowest, bass.height);
      highest = Math.max(highest, bass.height);
    }
    expect(lowest).toBeCloseTo(1.2, 6);
    expect(highest).toBeCloseTo(3.6, 6);
    expect(course.ramps[0]!.height).toBe(3.6);
    expect(posesOf(other)[0]!.height).toBe(beatRampHeight(course.ramps[0]!, 0)); // its own clock has not moved
  });

  it('give the hull the live deck height and slope', () => {
    const course: TrackLayout = { ...createFlatLayout(), ramps: [bassRamp(600)] };
    const rig = createRig({ layout: course, waves: FLAT_WAVES });
    const sim = rig.sim as unknown as Simulation;
    const pose = createRampPose(course.ramps[0]!, rig.spline);
    const hull = new HullWater(rig.water, [pose], () => true);
    const boat = rig.boats[0]!;
    boat.position.set(pose.x, 2, pose.z);
    boat.velocity.set(0, 0, 0);
    rig.spline.project(pose.x, 2, pose.z, null, boat.sample);
    for (const height of [1.2, 2.45, 3.6]) {
      pose.height = height;
      hull.prepare(sim.dyns[0]!, 1, false, false);
      const x = pose.x + pose.fx * 6;
      const z = pose.z + pose.fz * 6;
      hull.probe(x, 3, z, 1);
      expect(hull.yRamp).toBe(rampSurfaceHeight(pose, x, z));
      expect(hull.yRamp).toBeCloseTo(pose.y + height * 0.75, 6);
      expect(Math.hypot(hull.rampSx, hull.rampSz)).toBeCloseTo(height / 24, 9);
    }
  });
});

describe('The Drop', () => {
  const course = (kind: CatastropheDef['kind']): TrackLayout => {
    const base = createTestLayout();
    return { ...base, catastrophes: [{ ...base.catastrophes[0]!, kind, impactDelay: 2 }] };
  };

  /** Arm after `wait` ticks; return the ticks at which it was armed and landed, and the events of the impact. */
  const drop = (kind: CatastropheDef['kind'], wait: number) => {
    const rig = createRig({ layout: course(kind) });
    const events: { type: string; boat: number; value: number; value2: number }[] = [];
    rig.bus.onAny((e: GameEvent) => {
      if (e.type === 'catastrophe' || e.type === 'splash') {
        events.push({ type: e.type, boat: e.boat, value: e.value, value2: e.value2 });
      }
    });
    rig.run(wait);
    rig.sim.setLeaderProgress(2, 960);
    const armed = Math.round(rig.sim.time * 120);
    const state = rig.sim.world.catastrophes[0]!;
    const due = state.impactAt;
    let landed = -1;
    for (let i = 0; i < 700 && landed < 0; i++) {
      rig.run(1);
      if (state.phase === 2) landed = Math.round(rig.sim.time * 120);
    }
    return { armed, landed, due, events };
  };

  it('lands on the first bar line at or after the trigger plus the delay, on that very tick', () => {
    for (const wait of [0, 7, 95, 96, 97, 191, 192, 240, 479, 1000]) {
      const r = drop('drop', wait);
      expect(r.due).toBe(nextBarTime(r.armed / 120 + 2));
      expect((r.landed - 96) % 192, `armed at tick ${r.armed}`).toBe(0);
      expect(r.landed).toBe(Math.round(r.due * 120));
      expect(r.landed - r.armed).toBeGreaterThanOrEqual(240);
      expect(r.landed - r.armed).toBeLessThan(240 + 192);
    }
  });

  it('leaves the other catastrophes on their plain delay', () => {
    const r = drop('barge', 7);
    expect(r.landed - r.armed).toBeGreaterThanOrEqual(240);
    expect(r.landed - r.armed).toBeLessThanOrEqual(241);
  });

  it('tags the scripted splash so its effects can be skipped, and only that one', () => {
    const r = drop('barge', 0);
    const impact = r.events.filter((e) => e.type === 'splash' && e.boat < 0);
    expect(impact).toEqual([{ type: 'splash', boat: -1, value: 20, value2: SCRIPTED_SPLASH }]);
    expect(r.events.some((e) => e.type === 'catastrophe' && e.value === 1)).toBe(true);
    // a hull's own splash (the vault's stern burst) carries no tag
    const rig = createRig({ layout: createFlatLayout(), waves: FLAT_WAVES });
    const own: number[] = [];
    rig.bus.on('splash', (e) => own.push(e.value2));
    rig.boats[0]!.fuel = 12;
    rig.run(200);
    rig.inputs[0]!.jump = true;
    rig.run(10);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((v) => v === 0)).toBe(true);
  });
});

describe('soft landing zones', () => {
  const course: TrackLayout = {
    ...createFlatLayout(), landingZones: [{ branch: 0, s0: 1000, s1: 1200, heavyFall: 38, toleranceBonusDeg: 8 }],
  };

  /** Grade one touchdown on level water: s along the strip, vertical speed down (m/s) and hull pitch (deg). */
  const land = (
    id: BoatId, s: number, fall: number, pitchDeg: number, branch = 0, airTime = 4.8,
  ): { grade: number; paid: number } => {
    const rig = createRig({ layout: course, waves: FLAT_WAVES, boats: [id] });
    const sim = rig.sim as unknown as Simulation;
    const d = sim.dyns[0]!;
    const boat = rig.boats[0]!;
    boat.cursor.branch = branch;
    boat.cursor.s = s;
    boat.fuel = 2;
    boat.airTime = airTime;
    d.flightMaxClear = 56;
    d.refundCap = 0.8;
    d.refundReadyAt = 0;
    d.vaultFlight = true;
    d.preImpactVy = -fall;
    d.fx = 0;
    d.fy = Math.sin(pitchDeg * DEG);
    d.fz = -Math.cos(pitchDeg * DEG);
    d.waterNx = 0;
    d.waterNy = 1;
    d.waterNz = 0;
    let result = { grade: -1, paid: NaN };
    rig.bus.on('land', (e) => { result = { grade: e.value, paid: e.other }; });
    evaluateLanding(sim, d);
    return result;
  };

  it('forgives the superjump touchdown speed inside the zone, up to its own limit', () => {
    expect(land('barracuda', 1100, 33.8, 0).grade).toBe(0);
    expect(land('barracuda', 1100, 37, 0).grade).toBe(0);
    expect(land('barracuda', 1100, 38.5, 0).grade).toBe(1);
    for (const s of [990, 1210]) expect(land('barracuda', s, 33.8, 0).grade).toBe(1);
    expect(land('barracuda', 1100, 33.8, 0, 1).grade).toBe(1); // another branch
    expect(land('barracuda', 990, 23, 0).grade).toBe(0); // outside, the normal limit still applies
  });

  it('widens only the clean-skim attitude window; the nose-dive limit never moves', () => {
    // Expert tolerance is 14 degrees: a bow-down hands-off landing needs the bonus
    expect(land('phantom', 1100, 33.8, -20).grade).toBe(0);
    expect(land('phantom', 990, 10, -20).grade).toBe(1);
    expect(land('phantom', 1100, 33.8, -23).grade).toBe(1);
    expect(land('phantom', 1100, 10, -27).grade).toBe(2);
    expect(land('phantom', 990, 10, -27).grade).toBe(2);
  });

  it('reports the fuel a graded landing paid back as land.other', () => {
    const clean = land('barracuda', 990, 10, 0);
    expect(clean.grade).toBe(0);
    expect(clean.paid).toBeGreaterThan(0.1);
    expect(land('barracuda', 990, 30, 0).paid).toBe(0);
    expect(land('barracuda', 990, 10, 0, 0, 0.4).paid).toBe(-1); // a skip too short to be graded
  });
});

describe('pickups ride the waves of a beat course', () => {
  const grabHeights = (waves: WaveSetSpec): number[] => {
    const course: TrackLayout = {
      ...createFlatLayout(), pickups: [{ branch: 0, s: 600, u: 0, kind: 'blue', h: 1.1 }],
    };
    const heights: number[] = [];
    for (let start = 0; start < 8; start++) {
      const rig = createRig({ layout: course, waves });
      rig.bus.on('pickup', (e) => heights.push(e.y - 1.1 - rig.water.floatOffset(e.x, 1.1, e.z, rig.sim.time, 0, 600)));
      const boat = rig.boats[0]!;
      rig.run(start * 24);
      boat.cursor.s = boat.cursor.mainS = 570;
      rig.sim.resetBoat(boat, 100);
      rig.inputs[0]!.throttle = 1;
      for (let i = 0; i < 240; i++) rig.run(1);
    }
    return heights;
  };

  it('puts the grabbed canister where WaterField.floatOffset says it floats', () => {
    const errors = grabHeights(BEAT_ONLY);
    expect(errors.length).toBe(8);
    // the event is placed at the floating height used by the grab test (same tick, same formula)
    for (const e of errors) expect(Math.abs(e)).toBeLessThan(1e-9);
  });
});

describe('determinism and cost on the course itself', () => {
  const makeSession = () => {
    const layout = createSynesthesiaLayout();
    const spline = new TrackSpline(layout.branches);
    const water = new WaterField(spline, SYNESTHESIA_WAVES);
    const config = { ...defaultRaceConfig(layout.id, 'arcade', 'barracuda', 0), seed: 4242 };
    const session = createRaceSession(config, { layout, spline, water, bus: new EventBus() });
    const driver = createAIDirector({ sim: session.sim, layout, spline });
    driver.addRacer(session.player, 'apexCarver', 99);
    session.begin();
    const inputs = Array.from({ length: 12 }, createBoatInput);
    const info = { progress: session.progress, playerId: 0, racing: false, lapCount: 3, time: 0 };
    return {
      layout, spline, water, session,
      tick(): void {
        info.racing = session.phase === 'racing';
        info.time = session.sim.time;
        driver.update(inputs, FIXED_DT, info);
        session.fixedStep(inputs[0]!, FIXED_DT);
      },
      state(): number[] {
        const out = [session.sim.time];
        for (const b of session.sim.boats) {
          out.push(b.position.x, b.position.y, b.position.z, b.quaternion.w, b.velocity.x, b.velocity.y, b.fuel);
        }
        return out;
      },
    };
  };

  it('GO is sim tick 480, and renderer reads and camera probes between ticks change nothing for 90 s', () => {
    const plain = makeSession();
    const busy = makeSession();
    const sample = createWaterSample();
    let go = -1;
    let reads = 0;
    for (let tick = 0; tick < 90 * 120; tick++) {
      const begins = Math.round(plain.session.sim.time * 120);
      plain.tick();
      busy.tick();
      if (go < 0 && plain.session.phase === 'racing') go = begins; // the step that begins at this tick
      // What a renderer does, at its own cadence: a camera "probe", and water and swell reads at render times.
      if (tick % 4 === 0) {
        busy.session.setVisibilityProbe((b) => (b.id + tick) % 3 === 0);
        const p = busy.session.sim.boats[tick % 12]!.position;
        busy.water.sample(p.x + 3, p.y + 1, p.z - 2, busy.session.sim.time + 0.0043, null, sample);
        busy.water.beatSwellAt((tick * 7.31) % busy.spline.mainLength, tick * 0.0113);
        busy.water.floatOffset(p.x, p.y, p.z, tick * 0.0091, 1, 100);
        reads++;
      }
      if (tick % 120 === 119) expect(busy.state(), `second ${(tick + 1) / 120}`).toEqual(plain.state());
    }
    expect(go).toBe(480);
    expect(reads).toBeGreaterThan(2000);
    expect(plain.session.sim.boats.every((b) => Number.isFinite(b.position.x))).toBe(true);
  }, 240_000);

  it('allocates (almost) nothing per tick with 12 boats on the swell and the bass ramps', async () => {
    const gc = await obtainGc();
    const ids: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken',
      'phantom', 'valkyrie', 'barracuda', 'kraken'];
    const rig = createRig({ layout: createSynesthesiaLayout(), waves: SYNESTHESIA_WAVES, boats: ids });
    rig.inputs.forEach((i) => { i.throttle = 0.9; });
    rig.run(1200);
    if (!gc) return;
    gc();
    const before = heapUsed();
    const N = 6000;
    rig.run(N);
    gc();
    const perTick = (heapUsed() - before) / N;
    (globalThis as unknown as { process: { stderr: { write(s: string): void } } }).process.stderr
      .write(`\n[alloc synesthesia] ${perTick.toFixed(2)} bytes/tick over ${N} ticks\n`);
    expect(perTick).toBeLessThan(200);
  }, 120_000);

  it('uses the real beat constants of the course', () => {
    const rig = createRig({ layout: createSynesthesiaLayout(), waves: SYNESTHESIA_WAVES });
    const field = rig.water.beatSwellField!;
    // nine hidden routes opt out of the junction rule: only the three calm spots of the superjump are joints
    expect(field.joints).toEqual([...BEAT_SWELL_CALM_S]);
    expect(field.gain).toBe(1);
    expect(Math.abs(field.wavelength - 38.4)).toBeLessThan(0.15);
    const out = beatSwell(3700, 10, field, { h: 0, dhds: 0 });
    expect(rig.water.beatSwellAt(3700, 10).h).toBe(out.h);
  });
});
