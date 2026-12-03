/**
 * Caldera Abyss is playable end to end, and its big moments behave on the real physics (the shape of tests/tracks-playable.test.ts).
 *
 *  1. ARCADE, SLALOM, GAUNTLET. The player boat is driven by the AI through the real RaceSession: the 12-boat 3-lap arcade race
 *     finishes inside the checkpoint clock with the rig collapse on lap 2 and not before; the one-lap slalom and gauntlet
 *     finish with a clean time between the gold and the bronze par (the pars are shares of the AI's own time, see
 *     docs/tracks/caldera-layout.md).
 *  2. THE MAGMA FALLS LEAP. From the run-up of the plateau every hull, at 105 and 125 kt, with and without Overdrive, on the line
 *     and 14 m to either side, flies over 25 m high, lands clean (grade 0, no tumble) inside the landing zone and inside the
 *     track, with no wall touched in the air.
 *  3. NO ACCIDENTAL LAUNCHER. The centre line has no crest sharper than a hull at Overdrive speed can ride (vertical curvature
 *     under g / v^2 for 175 kt), except the lip of the Leap; the three hop ramps are hops (a few metres, a second or two,
 *     down again on their own straight); and in a 12-boat AI race no flight outside the Leap is longer than 4.5 s or higher
 *     than 30 m.
 *  4. THE DATA. The layout is deterministic and a fresh copy every call; the pars are ordered and keep the shares of the AI field.
 *
 * Invariants only: no traces, no golden numbers.
 */
import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type BoatState, type EventMode,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { createRig, type Rig } from '../src/physics/testing';
import { createCalderaLayout } from '../src/tracks/layouts/caldera';
import { RAMP_INDEX } from '../src/tracks/layouts/caldera/items';
import { CALDERA_LIP_S, SECTORS, calderaS } from '../src/tracks/layouts/caldera/landmarks';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

const ALL_HULLS: BoatId[] = ['valkyrie', 'barracuda', 'trident', 'sunrunner', 'corsair', 'spectre', 'ironclad', 'phantom', 'kraken'];
const course = createCalderaLayout();
const spline = new TrackSpline(course.branches);
const LAP = spline.mainLength;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

// ───────────────────────────── 1. arcade, slalom, gauntlet ─────────────────────────────

interface Run { phase: string; time: number; clean: number; lap: number; minClock: number; resets: number; impactLap: number; firstFallLap: number; finite: boolean }

/** The player boat is driven by the AI ('apexCarver'), the rest of the field by the director, as in tests/tracks-playable.test.ts. */
function play(mode: EventMode, hull: BoatId, capS: number): Run {
  const layout = createCalderaLayout();
  const line = new TrackSpline(layout.branches);
  const water = new WaterField(line, TRACK_BY_ID.caldera.waves);
  const cfg = defaultRaceConfig('caldera', mode, hull, 0);
  const bus = new EventBus();
  const session = createRaceSession(cfg, { layout, spline: line, water, bus });
  const driver = createAIDirector({ sim: session.sim, layout, spline: line });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  let resets = 0;
  bus.on('reset', () => { resets++; });
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  let minClock = 999;
  let finite = true;
  let impactLap = 0;
  let firstFallLap = 0;
  for (let tick = 0; tick < Math.round(capS / FIXED_DT); tick++) {
    if (session.phase === 'failed' || (session.phase === 'finished' && session.resultsFinal)) break;
    for (const c of session.sim.world.catastrophes) {
      if (c.phase >= 1 && !firstFallLap) firstFallLap = session.hud.lap;
      if (c.phase >= 2 && !impactLap) impactLap = session.hud.lap;
    }
    info.racing = session.phase === 'racing' || (session.phase === 'finished' && !session.resultsFinal);
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    if (session.phase === 'racing' && session.hud.checkpointTime < minClock) minClock = session.hud.checkpointTime;
    if (tick % 60 === 0 && !Number.isFinite(session.player.position.x + session.player.position.y + session.player.position.z + session.player.speed)) finite = false;
  }
  const time = session.progress[0]!.finishTime;
  const out: Run = {
    phase: session.phase, time, clean: time - session.hud.penaltyTime, lap: session.hud.lap, minClock, resets, impactLap, firstFallLap, finite,
  };
  driver.dispose();
  session.dispose();
  return out;
}

describe('caldera: arcade, slalom and gauntlet run end to end', () => {
  it('the 12-boat 3-lap arcade race finishes inside the checkpoint clock, and the rig falls on lap 2 and not before', () => {
    const r = play('arcade', 'barracuda', 420);
    expect(r.phase, 'phase').toBe('finished');
    expect(r.finite, 'every position and speed stayed finite').toBe(true);
    expect(r.resets, 'resets').toBe(0);
    expect(r.minClock, 'the lowest the arcade clock got (s)').toBeGreaterThan(3);
    expect(r.firstFallLap, 'lap on which the rig began to fall').toBe(2);
    expect(r.impactLap, 'lap on which the rig hit the water').toBeGreaterThanOrEqual(2);
    expect(r.impactLap, 'lap on which the rig hit the water').toBeLessThanOrEqual(3);
  }, 600_000);

  for (const mode of ['slalom', 'gauntlet'] as const) {
    it(`a one-lap ${mode} run finishes with a clean time between gold and bronze, for a light, a middle and a heavy hull`, () => {
      const par = course.par[mode];
      for (const hull of ['sunrunner', 'valkyrie', 'kraken'] as BoatId[]) {
        const r = play(mode, hull, 300);
        expect(r.phase, `${mode} ${hull}`).toBe('finished');
        expect(r.finite, `${mode} ${hull} finite`).toBe(true);
        expect(r.resets, `${mode} ${hull} resets`).toBe(0);
        expect(r.clean, `${mode} ${hull}: the AI beats gold by too much`).toBeGreaterThanOrEqual(par[0] * 0.9);
        expect(r.clean, `${mode} ${hull}: the AI cannot reach bronze`).toBeLessThanOrEqual(par[2] * 1.05);
      }
    }, 600_000);
  }
});

// ───────────────────────────── 2. the Magma Falls Leap ─────────────────────────────

function placeBoat(rig: Rig, s: number, u: number, kt: number): void {
  const b = rig.boats[0]!;
  const q = spline.sampleAt(0, s, u, createTrackSample());
  const yaw = Math.atan2(-q.tx, -q.tz);
  const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  b.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
  b.yaw = yaw; b.pitch = pitch; b.roll = 0;
  b.position.set(q.cx + q.rx * u, q.y + 0.2, q.cz + q.rz * u);
  b.velocity.set(q.tx * kt * KT, q.ty * kt * KT, q.tz * kt * KT);
  b.angularVelocity.set(0, 0, 0);
  b.prevPosition.copy(b.position);
  b.prevQuaternion.copy(b.quaternion);
  b.cursor.branch = 0; b.cursor.s = s; b.cursor.mainS = s;
  b.frozen = false;
}

interface Flight { flew: boolean; landed: boolean; landS: number; peak: number; edge: number; tumbled: boolean; wallsInAir: number; grade: number; air: number }

/** A heading-hold pilot on `lane` metres from the centre from the start of the run-up to the landing. */
function flyLeap(hull: BoatId, entryKt: number, overdrive: boolean, lane: number): Flight {
  const rig = createRig({ layout: course, boats: [hull], waves: TRACK_BY_ID.caldera.waves, seed: 7, mode: 'arcade' });
  const b: BoatState = rig.boats[0]!;
  const startS = SECTORS.lavaFallsApproach.s0 + 4;
  placeBoat(rig, startS, 0, entryKt);
  b.fuel = 6;
  const f: Flight = { flew: false, landed: false, landS: 0, peak: 0, edge: -99, tumbled: false, wallsInAir: 0, grade: -1, air: 0 };
  let inAir = false;
  let airSince = 0;
  rig.bus.on('collide:wall', () => { if (inAir) f.wallsInAir++; });
  rig.bus.on('land', (e) => { if (e.boat === 0 && f.grade < 0) f.grade = e.value; });
  const ahead = createTrackSample();
  const input = rig.inputs[0]!;
  for (let i = 0; i < 40 / FIXED_DT; i++) {
    const s = b.sample.mainS;
    const aim = lane * Math.min(1, Math.max(0, (s - startS) / 100));
    const hold = s > CALDERA_LIP_S - 150 ? 0.3 : 1;
    spline.sampleAt(0, s + 50, 0, ahead);
    const want = Math.atan2(-ahead.tx, -ahead.tz) + Math.max(-0.3, Math.min(0.3, 0.015 * hold * (b.sample.u - aim)));
    input.steer = Math.max(-1, Math.min(1, -4 * wrapAngle(want - b.yaw) + 0.8 * b.angularVelocity.y));
    input.throttle = 1;
    input.boost = overdrive;
    input.brake = 0;
    rig.run(1);
    const sm = b.sample.mainS;
    const past = (sm - CALDERA_LIP_S + LAP) % LAP;
    if (b.airborne && sm > CALDERA_LIP_S - 12 && past < 700) {
      if (!inAir) { inAir = true; airSince = i; f.flew = true; }
      f.peak = Math.max(f.peak, b.position.y - b.sample.y);
    }
    if (b.tumble > 0) f.tumbled = true;
    if (inAir && !b.airborne && past > 40 && past < 700) {
      f.landed = true;
      f.landS = sm;
      f.air = (i - airSince) * FIXED_DT;
      f.edge = Math.abs(b.sample.u) - b.sample.halfWidth;
      break;
    }
    if (sm < CALDERA_LIP_S - 200 && i > 120 * 25) break;
  }
  return f;
}

describe('caldera: the Magma Falls Leap', () => {
  it('every hull flies it high, lands it clean inside the landing zone and the track, from a normal run-up with and without Overdrive', () => {
    const zone = course.landingZones![0]!;
    expect(zone.s0, 'the zone starts at the foot of the face, after the lip').toBeGreaterThan(CALDERA_LIP_S);
    expect(zone.s0 - CALDERA_LIP_S, 'and within 200 m of it').toBeLessThan(200);
    expect(zone.s1, 'the zone runs to the line').toBeGreaterThanOrEqual(LAP - 1);
    let n = 0;
    for (const hull of ALL_HULLS) {
      for (const kt of [105, 125]) {
        for (const od of [false, true]) {
          for (const lane of [0, 14, -14]) {
            const f = flyLeap(hull, kt, od, lane);
            const tag = `${hull} ${kt} kt${od ? ' + Overdrive' : ''} lane ${lane}`;
            n++;
            expect(f.flew, `${tag}: flies`).toBe(true);
            expect(f.landed, `${tag}: lands`).toBe(true);
            expect(f.peak, `${tag}: peak height over the water (m)`).toBeGreaterThan(25);
            expect(f.landS, `${tag}: lands inside the zone (s ${f.landS.toFixed(0)})`).toBeGreaterThanOrEqual(zone.s0);
            expect(f.landS, `${tag}: lands before the line (s ${f.landS.toFixed(0)})`).toBeLessThan(LAP - 20);
            expect(f.edge, `${tag}: lands inside the track (m past the edge)`).toBeLessThan(0);
            expect(f.tumbled, `${tag}: tumbles`).toBe(false);
            expect(f.grade, `${tag}: landing grade (0 = clean)`).toBe(0);
            expect(f.wallsInAir, `${tag}: walls touched in the air`).toBe(0);
          }
        }
      }
    }
    expect(n).toBe(ALL_HULLS.length * 12);
  }, 600_000);
});

// ───────────────────────────── 3. no accidental launcher ─────────────────────────────

describe('caldera: nothing launches a boat by accident', () => {
  it('no crest of the centre line is sharper than a hull at 175 kt can ride, except the lip of the Leap', () => {
    const q = createTrackSample();
    const h = 20;
    const y = (s: number): number => spline.sampleAt(0, ((s % LAP) + LAP) % LAP, 0, q).y;
    const limit = -9.81 / (175 * KT) ** 2; // vertical curvature above which a hull at 175 kt leaves the water, 1/m
    const sharp: string[] = [];
    for (let s = 0; s < LAP; s += 10) {
      const past = Math.abs((s - CALDERA_LIP_S + LAP * 1.5) % LAP - LAP / 2);
      const k = (y(s + h) - 2 * y(s) + y(s - h)) / (h * h);
      if (k < limit && past > 60) sharp.push(`s ${s}: ${(k * 1000).toFixed(2)}e-3`);
    }
    expect(sharp, `crests under ${(limit * 1000).toFixed(2)}e-3 (1/m)`).toEqual([]);
    // and the lip is a real one: a hull at 125 kt leaves the water there
    const kLip = (y(CALDERA_LIP_S + h) - 2 * y(CALDERA_LIP_S) + y(CALDERA_LIP_S - h)) / (h * h);
    expect(kLip, 'the Leap lip is a crest').toBeLessThan(-9.81 / (125 * KT) ** 2);
  });

  it('the grades of the main line stay under 15 degrees outside the face of the Leap (the climbs are climbs, the drops are drops)', () => {
    const q = createTrackSample();
    let worst = 0;
    for (let s = 0; s < SECTORS.magmaFallsLeap.s0 - 5; s += 10) {
      spline.sampleAt(0, s, 0, q);
      worst = Math.max(worst, Math.abs(Math.atan2(q.ty, Math.hypot(q.tx, q.tz))));
    }
    expect(worst * 180 / Math.PI, 'steepest grade before the face, degrees').toBeLessThan(15);
  });

  it('the hop ramps are hops: a second or two, a few metres, down again on their own straight, at 100 and 130 kt with Overdrive', () => {
    const zones: Array<{ name: string; rampS: number; endS: number; f: number; straight: boolean }> = [
      { name: 'first mound', rampS: calderaS('mound', 0.05), endS: calderaS('bayB', 0), f: 0.55, straight: true },
      // (the geyser's place is read from the layout: a boat on its old line, f 0.65, now meets the Geyser Ledge's kicker)
      { name: 'Great Geyser', rampS: course.ramps[RAMP_INDEX.greatGeyser]!.s, endS: calderaS('bayC', 0), f: course.ramps[RAMP_INDEX.greatGeyser]!.u / 22, straight: true },
      { name: 'arch hop', rampS: course.ramps[RAMP_INDEX.archHop]!.s, endS: calderaS('gauntB', 0), f: -0.4, straight: false },
    ];
    for (const z of zones) {
      for (const hull of ['valkyrie', 'barracuda', 'kraken'] as BoatId[]) {
        for (const kt of [100, 130]) {
          for (const od of [false, true]) {
            const rig = createRig({ layout: course, boats: [hull], waves: TRACK_BY_ID.caldera.waves, seed: 7, mode: 'arcade' });
            const b = rig.boats[0]!;
            const lane = z.f * 22;
            placeBoat(rig, Math.max(5, z.rampS - 120), lane, kt);
            b.fuel = 6;
            const input = rig.inputs[0]!;
            const ahead = createTrackSample();
            let airSince = -1, from = 0, clear = 0, longest = 0, peak = 0, landAfterEnd = -1e9;
            for (let i = 0; i < 25 / FIXED_DT; i++) {
              const s = b.sample.mainS;
              spline.sampleAt(0, s + 50, 0, ahead);
              const want = Math.atan2(-ahead.tx, -ahead.tz) + Math.max(-0.3, Math.min(0.3, 0.015 * (b.sample.u - lane)));
              input.steer = Math.max(-1, Math.min(1, -4 * wrapAngle(want - b.yaw) + 0.8 * b.angularVelocity.y));
              input.throttle = 1; input.boost = od; input.brake = 0;
              rig.run(1);
              const sm = b.sample.mainS;
              if (b.airborne && sm >= z.rampS - 12) {
                if (airSince < 0) { airSince = i; from = sm; clear = 0; }
                clear = Math.max(clear, b.position.y - b.sample.y);
              } else if (airSince >= 0) {
                const air = (i - airSince) * FIXED_DT;
                // the flight off the ramp only: farther down the Great Geyser's shelf the swell throws a heavy hull by itself
                // (2.8 s for a Kraken at 100 kt on the flat water beside the ramp); the AI race below bounds those
                if (from <= z.rampS + 30 && air > longest) { longest = air; peak = clear; landAfterEnd = sm - z.endS; }
                airSince = -1;
              }
              if (sm > z.endS + 60) break;
            }
            const tag = `${z.name} ${hull} ${kt} kt${od ? ' + Overdrive' : ''}`;
            expect(longest, `${tag}: longest flight (s)`).toBeLessThan(2.6);
            expect(peak, `${tag}: highest point over the water (m)`).toBeLessThan(9);
            if (z.straight && longest > 0) expect(landAfterEnd, `${tag}: lands this far past the end of its straight (m)`).toBeLessThan(30);
          }
        }
      }
    }
  }, 600_000);

  it('in a 12-boat AI race no flight outside the Leap lasts over 4.5 s or climbs over 30 m, and the Leap is flown', () => {
    const layout = createCalderaLayout();
    const line = new TrackSpline(layout.branches);
    const water = new WaterField(line, TRACK_BY_ID.caldera.waves);
    const bus = new EventBus();
    const cfg = { ...defaultRaceConfig('caldera', 'arcade', 'barracuda', 0), opponents: 11, checkpointTimer: false, laps: 2, attract: true, seed: 2 };
    const session = createRaceSession(cfg, { layout, spline: line, water, bus });
    const boats = session.sim.boats;
    const idle = createBoatInput();
    session.begin();
    const open = boats.map(() => -1);
    const info = boats.map(() => ({ s: 0, clear: 0 }));
    const flights: Array<{ s: number; air: number; clear: number }> = [];
    for (let tick = 1; tick < Math.round(420 / FIXED_DT); tick++) {
      session.fixedStep(idle, FIXED_DT);
      for (let i = 0; i < boats.length; i++) {
        const b = boats[i]!;
        if (b.airborne) {
          if (open[i]! < 0) { open[i] = tick; info[i] = { s: b.sample.mainS, clear: 0 }; }
          info[i]!.clear = Math.max(info[i]!.clear, b.position.y - b.sample.y);
        } else if (open[i]! >= 0) {
          flights.push({ s: info[i]!.s, air: (tick - open[i]!) * FIXED_DT, clear: info[i]!.clear });
          open[i] = -1;
        }
      }
      if (tick % 120 === 0 && session.progress.every((p) => p.lapTimes.length >= 2)) break;
    }
    const nearLip = (s: number): boolean => s > CALDERA_LIP_S - 40 && s < CALDERA_LIP_S + 60;
    const others = flights.filter((f) => !nearLip(f.s));
    const leap = flights.filter((f) => nearLip(f.s) && f.clear > 25);
    const worstAir = others.reduce((m, f) => Math.max(m, f.air), 0);
    const worstClear = others.reduce((m, f) => Math.max(m, f.clear), 0);
    expect(worstAir, 'longest flight off the Leap (s)').toBeLessThan(4.5);
    expect(worstClear, 'highest flight off the Leap (m)').toBeLessThan(30);
    expect(leap.length, 'boat-laps that flew the Leap').toBeGreaterThanOrEqual(12);
    session.dispose();
  }, 600_000);
});

// ───────────────────────────── 4. the data ─────────────────────────────

describe('caldera: the layout is data', () => {
  it('is deterministic and a fresh copy every call', () => {
    const a = createCalderaLayout();
    const b = createCalderaLayout();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    a.ramps[0]!.height = 99;
    a.par.race = 1;
    a.branches[0]!.points[0]!.w = 1;
    const c = createCalderaLayout();
    expect(c.ramps[0]!.height).not.toBe(99);
    expect(c.par.race).not.toBe(1);
    expect(c.branches[0]!.points[0]!.w).not.toBe(1);
  });

  it('has medal pars in order, a race par under the field, and the run-up of the course on the clock', () => {
    for (const mode of ['slalom', 'gauntlet'] as const) {
      const [gold, silver, bronze] = course.par[mode];
      expect(gold, `${mode} gold`).toBeLessThan(silver);
      expect(silver, `${mode} silver`).toBeLessThan(bronze);
      expect(bronze / gold, `${mode} bronze over gold`).toBeGreaterThan(1.15);
      expect(bronze / gold, `${mode} bronze over gold`).toBeLessThan(1.35);
    }
    // the race par is 0.77 of the field's median three-lap time (252-254 s on three seeds): 195 s
    expect(course.par.race).toBeGreaterThan(170);
    expect(course.par.race).toBeLessThan(225);
    expect(course.initialCountdown, 'arcade clock at GO').toBeGreaterThanOrEqual(24);
    expect(course.initialCountdown, 'arcade clock at GO').toBeLessThanOrEqual(40);
  });
});
