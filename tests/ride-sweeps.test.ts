/**
 * Synesthesia Rapids as a theme-park ride: the SWEEPS of the assembled course (acceptance AC-11, AC-12 and AC-13 of
 * docs/tracks/synesthesia-ride-design.md). Real physics, real beat swell and the whole layout as createSynesthesiaLayout()
 * builds it (routes, pods, hazards and all). The 12-boat AI races of AC-07 to AC-10 are tests/ride-ai-race.test.ts.
 * Nothing here is a frame-rate measurement; each flight is a few hundred simulation ticks of one boat.
 *
 * AC-11  THE SUPERJUMP. 9 hulls x entry 95 / 110 / 125 kt at the start of the Kaleidoscope Vortex x lateral offsets 0, +-8,
 *        +16 m x Overdrive off and on = 216 flights, plus 48 vaulted flights (4 hulls x 2 entries x Overdrive x 3 vault
 *        timings). A constant-throttle pilot that never brakes. Every flight flies, none tumbles, every one lands inside the
 *        channel and inside a soft landing zone, no landing past the first bend (no vault at most 430 m past the Ego Lip, a
 *        vault at most 520 m), an un-vaulted peak of at most 70 m, at most 80 of the 216 touch a wall in the air, median
 *        airtime 4.2-5.0 s.
 * AC-12  THE AIR-ONLY EYE (secret J). At least 70 % of the vaulted flights collect the gold core, and none of the 432
 *        un-vaulted flights of both pilots does. "Touch" is the simulation's own pickup grab (3.8 m sideways, 4.5 m up), read
 *        from the 'pickup' event, not a distance estimate.
 * AC-13  THE BASS RAMPS. The heart ramp (24 x 26 at s 2708.5, u +24.5) and the organ ramp (20 x 30 at s 2897, u +7): 360 runs (2 ramps x
 *        9 hulls x boost off and on x 10 phases of the 16-beat phrase), every one flies, lands inside the channel, no tumble,
 *        no reset. The Heart Chamber (secret E) opens on every beat: ramp-only entry at least 90 % with the ramp up and with it
 *        down, at least 95 % with a timed vault. (The design locked it to the beat, open with the ramp up only. A player cannot
 *        choose the beat on which they reach a ramp, and a ledge that was a wall on most beats read as a broken ramp.)
 *
 * TWO PILOTS, and why. The design measured AC-11 with one pure-pursuit pilot ('wobble': steer = 3 x the angle to a point
 * 22 m + 0.28 x speed ahead). On the hulls that turn slowly at 140 kt that pilot swings the boat 20 m either side of the
 * line (its steering sits at full lock for 100 m at a time), so after the vortex hairpin it arrives at the lip crooked and its
 * flights fan out 25 m to either side: no 3.8 m pickup could be caught by it, and it is not how anybody drives. 'steady' is the
 * same never-brake, constant-throttle pilot with a damped helm (a heading hold with a cross-track term and yaw-rate damping)
 * that squares up to the lip over its last 150 m. AC-11's limits are held for 'wobble' (the numbers the design gives), and its
 * safety half (everything flies, lands in the channel in a soft zone, no tumble) for both; AC-12 takes its vaulted flights
 * from 'steady' and its un-vaulted flights from both. A vault needs fuel, so a vaulting pilot has at least 1 s in the tank
 * when it presses the button (a boat that burned its tank in the vortex could not vault at all).
 */
import { describe, expect, it } from 'vitest';
import { BEAT_S, PHRASE_BEATS, beatRampHeight } from '../src/core/beatClock';
import { wrap } from '../src/core/math';
import { FIXED_DT, KT, createTrackSample, type BoatId, type BoatState, type RampDef } from '../src/core/types';
import { createRig, type Rig } from '../src/physics/testing';
import { RIDE_EYE, RIDE_EYE_HOOP, RIDE_MANDALAS } from '../src/tracks/layouts/ride/items';
import { RIDE_LANDMARKS } from '../src/tracks/layouts/ride/landmarks';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { SYNESTHESIA_WAVES, createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';

const HULLS: readonly BoatId[] = [
  'valkyrie', 'barracuda', 'trident', 'sunrunner', 'corsair', 'spectre', 'ironclad', 'phantom', 'kraken',
];

const course = createSynesthesiaLayout();
const spline = new TrackSpline(course.branches);
const L = spline.mainLength;
const LIP = RIDE_LANDMARKS.lip.s; // past-the-lip distances are measured from here, the way the design's sweep measured them
const VORTEX_START = RIDE_LANDMARKS.tubeEntry.s + 4;
/** The first bend of the next lap starts at s 150: how far past the lip the straight water runs. */
const FIRST_BEND_PAST = L - LIP + 150;
const EYE_PICKUP = course.airSecret!.pickup;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

/** Put the boat on the water at main distance s, lateral offset u, heading along the course, moving at `kt` knots. */
function placeBoat(rig: Rig, s: number, u: number, kt: number): void {
  const b = rig.boats[0]!;
  const q = spline.sampleAt(0, s, u, createTrackSample());
  const yaw = Math.atan2(-q.tx, -q.tz);
  const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  b.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
  b.yaw = yaw;
  b.pitch = pitch;
  b.roll = 0;
  b.position.set(q.cx + q.rx * u, q.y + 0.2, q.cz + q.rz * u);
  b.velocity.set(q.tx * kt * KT, q.ty * kt * KT, q.tz * kt * KT);
  b.angularVelocity.set(0, 0, 0);
  b.prevPosition.copy(b.position);
  b.prevQuaternion.copy(b.quaternion);
  b.cursor.branch = 0;
  b.cursor.s = s;
  b.cursor.mainS = s;
  b.frozen = false;
}

// ═════════════════════════ 1. the superjump (AC-11) and the air-only eye (AC-12) ═════════════════════════

type Pilot = 'wobble' | 'steady';

interface SuperFlight {
  hull: BoatId; entryKt: number; overdrive: boolean; offset: number; vaultAt: number | null; pilot: Pilot;
  /** left the water off the lip */
  flew: boolean;
  /** touched down again inside the next 1000 m */
  landed: boolean;
  /** m from the lip to the touchdown, along the main line */
  past: number;
  /** main distance of the touchdown */
  landS: number;
  air: number;
  /** highest point over the water below, m */
  peak: number;
  /** |u| - half width at touchdown (negative = inside the channel) */
  edge: number;
  tumbled: boolean;
  wallsBeforeLip: number;
  wallsInAir: number;
  /** the simulation handed this flight the gold core of secret J */
  eyeTouched: boolean;
  /** a Surge Vault of apex height or more fired */
  vaulted: boolean;
}

function flySuperjump(
  hull: BoatId, entryKt: number, overdrive: boolean, offset: number, vaultAt: number | null, pilot: Pilot,
): SuperFlight {
  const rig = createRig({ layout: course, boats: [hull], waves: SYNESTHESIA_WAVES, seed: 7, mode: 'arcade' });
  const b: BoatState = rig.boats[0]!;
  placeBoat(rig, VORTEX_START, 0, entryKt);
  b.fuel = 6;
  const f: SuperFlight = {
    hull, entryKt, overdrive, offset, vaultAt, pilot, flew: false, landed: false, past: 0, landS: 0, air: 0, peak: 0,
    edge: -99, tumbled: false, wallsBeforeLip: 0, wallsInAir: 0, eyeTouched: false, vaulted: false,
  };
  let inAir = false;
  let airSince = 0;
  rig.bus.on('collide:wall', () => { if (inAir) f.wallsInAir++; else if (b.sample.mainS < LIP) f.wallsBeforeLip++; });
  rig.bus.on('pickup', (e) => { if (e.boat === 0 && e.value === 2 && e.other === EYE_PICKUP) f.eyeTouched = true; });
  rig.bus.on('vault', (e) => { if (e.boat === 0 && e.value >= 1) f.vaulted = true; });
  const ahead = createTrackSample();
  const input = rig.inputs[0]!;
  let pressed = -1;
  for (let i = 0; i < 25 / FIXED_DT; i++) {
    const s = b.sample.mainS;
    // the lateral offset blends in over the last 170 m before the lip
    const blend = s > LIP - 170 && s < LIP + 30 ? Math.min(1, (s - (LIP - 170)) / 120) : 0;
    const lane = offset * blend;
    if (pilot === 'wobble') {
      const look = 22 + b.speed * 0.28;
      spline.sampleAt(0, s + look, lane, ahead);
      const tx = ahead.cx + ahead.rx * lane - b.position.x;
      const tz = ahead.cz + ahead.rz * lane - b.position.z;
      const fx = -Math.sin(b.yaw);
      const fz = -Math.cos(b.yaw);
      const err = Math.atan2(fx * tz - fz * tx, fx * tx + fz * tz);
      input.steer = Math.max(-1, Math.min(1, err * 3));
    } else {
      // heading hold on the course tangent 50 m ahead, a cross-track term (dropped to 30 % over the last 150 m before the
      // lip, so the boat leaves it square) and damping on the yaw rate
      spline.sampleAt(0, s + 50, 0, ahead);
      const hold = s > LIP - 150 ? 0.3 : 1;
      const want = Math.atan2(-ahead.tx, -ahead.tz) + Math.max(-0.3, Math.min(0.3, 0.015 * hold * (b.sample.u - lane)));
      input.steer = Math.max(-1, Math.min(1, -4 * wrapAngle(want - b.yaw) + 0.8 * b.angularVelocity.y));
    }
    input.throttle = 1;
    input.boost = overdrive;
    input.brake = 0;
    if (vaultAt !== null && pressed < 0 && s >= LIP + vaultAt && s < LIP + 150) {
      pressed = i;
      if (pilot === 'steady') b.fuel = Math.max(b.fuel, 1);
    }
    input.jump = pressed >= 0 && (i - pressed) * FIXED_DT < 0.5;
    rig.run(1);
    const sm = b.sample.mainS;
    if (b.airborne && sm > LIP - 10 && sm < LIP + 900) {
      if (!inAir) { inAir = true; airSince = i; f.flew = true; }
      f.peak = Math.max(f.peak, b.position.y - b.sample.y);
    }
    if (b.tumble > 0) f.tumbled = true;
    const past = (sm - LIP + L) % L;
    if (inAir && !b.airborne && past > 60 && past < 1000) {
      f.landed = true;
      f.past = past;
      f.landS = sm;
      f.air = (i - airSince) * FIXED_DT;
      f.edge = Math.abs(b.sample.u) - b.sample.halfWidth;
      break;
    }
    if (sm < LIP - 150 && i > 120 * 18) break; // never got there
  }
  return f;
}

interface SuperSweep { normal: SuperFlight[]; vault: SuperFlight[] }
const sweeps = new Map<Pilot, SuperSweep>();

/** 216 flights and 48 vaulted ones, built once per pilot. */
function sweep(pilot: Pilot): SuperSweep {
  let r = sweeps.get(pilot);
  if (!r) {
    const normal: SuperFlight[] = [];
    for (const hull of HULLS) {
      for (const kt of [95, 110, 125]) {
        for (const od of [false, true]) for (const off of [0, 8, -8, 16]) normal.push(flySuperjump(hull, kt, od, off, null, pilot));
      }
    }
    const vault: SuperFlight[] = [];
    for (const hull of ['valkyrie', 'barracuda', 'spectre', 'kraken'] as const) {
      for (const kt of [110, 125]) {
        for (const od of [false, true]) for (const at of [-24, -8, 0]) vault.push(flySuperjump(hull, kt, od, 0, at, pilot));
      }
    }
    r = { normal, vault };
    sweeps.set(pilot, r);
  }
  return r;
}

const tag = (f: SuperFlight): string => `${f.pilot} ${f.hull} ${f.entryKt} kt${f.overdrive ? ' + overdrive' : ''} off ${f.offset}${f.vaultAt === null ? '' : ` vault ${f.vaultAt}`}`;
const soft = (s: number): boolean => course.landingZones!.some((z) => s >= z.s0 && s <= z.s1);

describe('AC-11: the superjump off the Ego Lip, 216 flights and 48 vaulted ones', () => {
  it('has the sweep the design calls for', () => {
    expect(HULLS.length).toBe(9);
    // the lip, the climb and the run-out: the vortex ends 224 m before the lip, 454 m of straight water follow it
    expect(LIP).toBe(4412);
    expect(L - LIP).toBeGreaterThan(440);
    expect(FIRST_BEND_PAST).toBeGreaterThan(590);
  });

  for (const pilot of ['wobble', 'steady'] as const) {
    it(`every flight of the ${pilot} pilot flies, lands inside the channel and a soft landing zone, and does not tumble`, () => {
      const { normal, vault } = sweep(pilot);
      expect(normal.length).toBe(216);
      expect(vault.length).toBe(48);
      const all = [...normal, ...vault];
      const peakOf = (xs: SuperFlight[]): number => Math.max(...xs.map((f) => f.peak));
      const stats = (name: string, xs: SuperFlight[]): string => {
        const past = xs.map((f) => f.past);
        return `${name}: ${xs.length} flights, landing ${Math.min(...past).toFixed(0)}/${median(past).toFixed(0)}/${Math.max(...past).toFixed(0)} m past the lip, ` +
          `airtime median ${median(xs.map((f) => f.air)).toFixed(2)} s, peak median ${median(xs.map((f) => f.peak)).toFixed(0)} max ${peakOf(xs).toFixed(0)} m, ` +
          `walls in the air ${xs.filter((f) => f.wallsInAir > 0).length}, before the lip ${xs.filter((f) => f.wallsBeforeLip > 0).length}`;
      };
      console.log(`SUPERJUMP ${pilot}: ${stats('un-vaulted', normal)}; ${stats('vaulted', vault)}`);
      for (const f of all) {
        expect(f.flew, `${tag(f)} flies`).toBe(true);
        expect(f.landed, `${tag(f)} lands`).toBe(true);
        expect(f.tumbled, `${tag(f)} tumbles`).toBe(false);
        expect(f.edge, `${tag(f)} lands inside the channel`).toBeLessThan(0);
        expect(soft(f.landS), `${tag(f)} lands at s${f.landS.toFixed(0)}, in a soft landing zone`).toBe(true);
        // before the first bend, with the width of the water to spare: 604 m past the lip is where it begins
        expect(f.past, `${tag(f)} lands ${f.past.toFixed(0)} m past the lip`).toBeLessThan(FIRST_BEND_PAST);
      }
      for (const f of normal) expect(f.peak, `${tag(f)} peak`).toBeLessThanOrEqual(70);
    }, 900_000);
  }

  it("holds the design's limits for the pilot it was measured with: 430 m without a vault, 520 with one, 80 wall touches, 4.2-5.0 s", () => {
    const { normal, vault } = sweep('wobble');
    const lands = normal.map((f) => f.past);
    expect(Math.max(...lands), 'furthest un-vaulted landing, m past the lip').toBeLessThanOrEqual(430);
    expect(Math.max(...vault.map((f) => f.past)), 'furthest vaulted landing, m past the lip').toBeLessThanOrEqual(520);
    expect(Math.max(...normal.map((f) => f.peak)), 'un-vaulted peak, m').toBeLessThanOrEqual(70);
    expect(normal.filter((f) => f.wallsInAir > 0).length, 'flights that touch a wall in the air (of 216)').toBeLessThanOrEqual(80);
    expect(median(normal.map((f) => f.air)), 'median airtime, s').toBeGreaterThanOrEqual(4.2);
    expect(median(normal.map((f) => f.air)), 'median airtime, s').toBeLessThanOrEqual(5.0);
    // a vault is a real vault: it carries the flight past the un-vaulted peak
    expect(median(vault.map((f) => f.peak)), 'vaulted peak median').toBeGreaterThan(Math.max(...normal.map((f) => f.peak)));
  }, 900_000);

  it('keeps the steady pilot inside the same envelope where it matters: no landing past the first bend, a vault is a vault', () => {
    const { normal, vault } = sweep('steady');
    expect(Math.max(...normal.map((f) => f.past))).toBeLessThan(FIRST_BEND_PAST - 80);
    expect(Math.max(...vault.map((f) => f.past))).toBeLessThan(FIRST_BEND_PAST);
    expect(vault.filter((f) => f.vaulted).length, 'vault runs where the Surge Vault fired').toBeGreaterThanOrEqual(46);
    expect(median(vault.map((f) => f.peak)), 'vaulted peak median').toBeGreaterThan(Math.max(...normal.map((f) => f.peak)) + 15);
    expect(median(normal.map((f) => f.air)), 'median airtime, s').toBeGreaterThanOrEqual(4.2);
    expect(median(normal.map((f) => f.air)), 'median airtime, s').toBeLessThanOrEqual(5.0);
  }, 900_000);
});

describe('AC-12: the air-only gold eye above the superjump', () => {
  it('hangs in the upper half of the eye hoop, above anything an un-vaulted flight reaches', () => {
    const hoop = RIDE_MANDALAS[RIDE_EYE_HOOP]!;
    const gold = course.pickups[EYE_PICKUP]!;
    expect(gold.kind).toBe('gold');
    expect(gold.branch).toBe(0);
    expect(gold.s).toBe(RIDE_EYE.s);
    expect(gold.h).toBe(RIDE_EYE.h);
    expect(gold.s).toBe(hoop.s);
    expect(gold.h! - hoop.h, 'above the hoop centre').toBeGreaterThan(0);
    expect(gold.h! - hoop.h, 'inside the hoop').toBeLessThan(hoop.radius);
    expect(course.pickups.filter((p) => p.branch === 0 && p.kind === 'gold').length, 'the only main-line gold').toBe(1);
  });

  it('is touched by at least 70 % of the vaulted flights and by none of the 432 un-vaulted ones', () => {
    const wobble = sweep('wobble');
    const steady = sweep('steady');
    const unvaulted = [...wobble.normal, ...steady.normal];
    expect(unvaulted.length).toBe(432);
    const hits = steady.vault.filter((f) => f.eyeTouched);
    const share = hits.length / steady.vault.length;
    console.log(
      `EYE (s${RIDE_EYE.s} h${RIDE_EYE.h}): ${hits.length} of ${steady.vault.length} steady vaulted flights collect it (${(share * 100).toFixed(0)} %), ` +
      `${wobble.vault.filter((f) => f.eyeTouched).length} of ${wobble.vault.length} of the wobble pilot's; un-vaulted ${unvaulted.filter((f) => f.eyeTouched).length} of ${unvaulted.length}`,
    );
    expect(unvaulted.filter((f) => f.eyeTouched).map(tag), 'un-vaulted flights that took the eye').toEqual([]);
    expect(share, `vaulted flights that took the eye (missed: ${steady.vault.filter((f) => !f.eyeTouched).map(tag).join('; ')})`).toBeGreaterThanOrEqual(0.7);
    // the vault is what does it: the flights that took it are vaults
    for (const f of hits) expect(f.vaulted, tag(f)).toBe(true);
  }, 900_000);
});

// ═════════════════════════ 2. the bass ramps (AC-13) ═════════════════════════

const rampIndex = (s: number): number => course.ramps.findIndex((r) => r.branch === 0 && Math.abs(r.s - s) < 1 && !r.catastrophe);

interface RampRun { ramp: string; hull: BoatId; boost: boolean; phase: number; flown: boolean; air: number; clear: number; edge: number; tumbled: boolean; resets: number }

/** A bass ramp at one point of the 16-beat phrase, driven from 110 m before it along its own lane. */
function flyBassRamp(index: number, hull: BoatId, boost: boolean, offsetBeats: number): RampRun {
  const source = course.ramps[index]!;
  const ramps = course.ramps.map((r, i): RampDef => (i === index ? { ...r, beat: { rest: r.beat!.rest, offsetBeats } } : r));
  const rig = createRig({
    layout: { ...course, ramps, hazards: [], obstacles: [], destructibles: [] }, boats: [hull], waves: SYNESTHESIA_WAVES, seed: 7, mode: 'arcade',
  });
  const b = rig.boats[0]!;
  const lipS = source.s + source.length / 2;
  // the organ ramp stands right of centre on a bending run-in: this pilot chases a point on its lane and drifts outward at
  // speed (13 m at 180 kt), so it aims mid-channel to arrive on the deck, as a person who sees the ramp does by steering
  const lane = source.u > 20 ? source.u : 0;
  placeBoat(rig, source.s - 110, lane, boost ? 150 : 120);
  b.fuel = boost ? 12 : 0;
  const run: RampRun = {
    ramp: source.s === RIDE_LANDMARKS.heartRamp.s ? 'heart' : 'organ', hull, boost, phase: offsetBeats, flown: false, air: 0, clear: 0, edge: -99, tumbled: false, resets: 0,
  };
  rig.bus.on('reset', () => { run.resets++; });
  const ahead = createTrackSample();
  const input = rig.inputs[0]!;
  let flying = false;
  let air = 0;
  let clear = 0;
  for (let i = 0; i < 14 / FIXED_DT; i++) {
    const s = b.sample.mainS;
    spline.sampleAt(0, s + 40, lane, ahead);
    const tx = ahead.cx + ahead.rx * lane - b.position.x;
    const tz = ahead.cz + ahead.rz * lane - b.position.z;
    const fx = -Math.sin(b.yaw);
    const fz = -Math.cos(b.yaw);
    input.steer = Math.max(-1, Math.min(1, Math.atan2(fx * tz - fz * tx, fx * tx + fz * tz) * 4));
    input.throttle = 1;
    input.boost = boost;
    input.brake = 0;
    input.jump = false;
    if (boost) b.fuel = 12;
    rig.run(1);
    if (b.tumble > 0) run.tumbled = true;
    let from = wrap(b.sample.mainS - lipS, L);
    if (from > L / 2) from -= L;
    // a skip off the chop just short of the ramp is not its flight
    if (flying && !b.airborne && air < 1 && from < 0) { flying = false; air = 0; clear = 0; }
    if (!flying && b.airborne && from > -25 && from < 30) flying = true;
    if (!flying) continue;
    air += FIXED_DT;
    clear = Math.max(clear, b.position.y - b.sample.y);
    if (!b.airborne && air > 0.15) {
      run.flown = true;
      run.air = air;
      run.clear = clear;
      run.edge = Math.abs(b.sample.u) - b.sample.halfWidth;
      break;
    }
  }
  return run;
}

describe('AC-13: both bass ramps, 360 runs over the phrase', () => {
  it('finds the two bass ramps where the design puts them, on one schedule', () => {
    const heart = course.ramps[rampIndex(RIDE_LANDMARKS.heartRamp.s)]!;
    const organ = course.ramps[rampIndex(RIDE_LANDMARKS.organRamp.s)]!;
    expect([heart.u, heart.width, heart.length]).toEqual([24.5, 24, 26]);
    expect([organ.u, organ.width, organ.length]).toEqual([7, 20, 30]);
    expect(heart.beat!.offsetBeats).toBe(organ.beat!.offsetBeats);
  });

  it('flies every run, lands inside the channel, never tumbles and never resets', () => {
    const runs: RampRun[] = [];
    for (const s of [RIDE_LANDMARKS.heartRamp.s, RIDE_LANDMARKS.organRamp.s]) {
      const index = rampIndex(s);
      for (const hull of HULLS) {
        for (const boost of [false, true]) for (let k = 0; k < 10; k++) runs.push(flyBassRamp(index, hull, boost, (k * PHRASE_BEATS) / 10));
      }
    }
    expect(runs.length).toBe(360);
    for (const ramp of ['heart', 'organ']) {
      const mine = runs.filter((r) => r.ramp === ramp);
      console.log(
        `BASS RAMP ${ramp}: ${mine.length} runs, air ${Math.min(...mine.map((r) => r.air)).toFixed(2)}/${median(mine.map((r) => r.air)).toFixed(2)}/` +
        `${Math.max(...mine.map((r) => r.air)).toFixed(2)} s, clearance max ${Math.max(...mine.map((r) => r.clear)).toFixed(1)} m, edge max ${Math.max(...mine.map((r) => r.edge)).toFixed(1)} m`,
      );
    }
    for (const r of runs) {
      const t = `${r.ramp} ${r.hull}${r.boost ? ' + boost' : ''} phase ${r.phase.toFixed(1)}`;
      expect(r.flown, `${t} flies and lands`).toBe(true);
      expect(r.edge, `${t} lands inside the channel`).toBeLessThan(0);
      expect(r.tumbled, `${t} tumbles`).toBe(false);
      expect(r.resets, `${t} resets`).toBe(0);
      expect(r.clear, `${t} clearance`).toBeLessThan(26);
      expect(r.air, `${t} airtime`).toBeLessThan(4.5);
    }
  }, 900_000);
});

// ───────────────────────────── the beat lock of the Heart Chamber (secret E) ─────────────────────────────

interface HeartArrival { landed: boolean; heightAtRamp: number; resets: number }

/**
 * One arrival at the heart ramp, 110 m before it, `kt` knots, with the song `tOffset` s into its run (the boat is parked until
 * then). `vaultAt` is the metre past the ramp centre where a Surge Vault is held for 0.35 s, or null. It "lands" when the cursor
 * has stayed on the Heart Chamber for 0.75 s and got through 45 % of it.
 */
function arriveAtHeart(hull: BoatId, kt: number, tOffset: number, vaultAt: number | null): HeartArrival {
  const heart = RIDE_ROUTE_BRANCH.heart;
  const ramp = course.ramps[rampIndex(RIDE_LANDMARKS.heartRamp.s)]!;
  const rig = createRig({ layout: { ...course, hazards: [], obstacles: [] }, boats: [hull], waves: SYNESTHESIA_WAVES, seed: 7, mode: 'arcade' });
  const b = rig.boats[0]!;
  b.frozen = true;
  rig.run(Math.round(tOffset / FIXED_DT));
  placeBoat(rig, ramp.s - 110, ramp.u, kt);
  b.velocity.y = 0;
  b.fuel = 4;
  const len = spline.length(heart);
  const entryS = spline.branchInfo(heart).entryMainS;
  const out: HeartArrival = { landed: false, heightAtRamp: NaN, resets: 0 };
  rig.bus.on('reset', () => { out.resets++; });
  const ahead = createTrackSample();
  const input = rig.inputs[0]!;
  let pressed = -1;
  let onRoute = 0;
  let furthest = 0;
  for (let i = 0; i < 14 / FIXED_DT; i++) {
    const cur = b.cursor;
    let branch = 0;
    let at = cur.mainS + 18 + b.speed * 0.3;
    let u = ramp.u;
    if (cur.branch === heart) {
      onRoute++;
      furthest = Math.max(furthest, cur.s);
      branch = heart;
      at = cur.s + 14 + b.speed * 0.3;
      u = 0;
      if (at > len) { branch = 0; at = 3000; }
    } else if (cur.mainS > ramp.s + 6 && cur.mainS < ramp.s + 130) {
      // past the ramp: aim at the Chamber's mouth
      branch = heart;
      at = Math.max(20, cur.mainS - entryS + 14 + b.speed * 0.3);
      u = 0;
    }
    spline.sampleAt(branch, at, u, ahead);
    const dx = ahead.cx + ahead.rx * u - b.position.x;
    const dz = ahead.cz + ahead.rz * u - b.position.z;
    const fx = -Math.sin(b.yaw);
    const fz = -Math.cos(b.yaw);
    input.steer = Math.max(-1, Math.min(1, Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz) * 3));
    input.throttle = b.speed < kt * KT ? 1 : 0;
    input.brake = 0;
    input.pitch = 0;
    if (vaultAt !== null && pressed < 0 && cur.branch === 0 && cur.mainS > ramp.s + vaultAt) pressed = i;
    input.jump = pressed >= 0 && i - pressed < 42;
    if (Number.isNaN(out.heightAtRamp) && cur.branch === 0 && cur.mainS >= ramp.s) out.heightAtRamp = beatRampHeight(ramp, rig.sim.time);
    rig.run(1);
    if (onRoute > 90 && furthest > len * 0.45) { out.landed = true; break; }
  }
  return out;
}

/** The heart ramp counts as up from three quarters of the way between its rest and its peak. */
function heartUpAbove(): number {
  const ramp = course.ramps[rampIndex(RIDE_LANDMARKS.heartRamp.s)]!;
  return ramp.beat!.rest + 0.75 * (ramp.height - ramp.beat!.rest);
}

describe('AC-13: the Heart Chamber opens on every beat', () => {
  it('lets a boat in off the ramp with it up and with it down, and with a timed vault', () => {
    const phases = Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8);
    let up = 0;
    let upIn = 0;
    let down = 0;
    let downIn = 0;
    let cases = 0;
    let vaultIn = 0;
    let resets = 0;
    for (const hull of ['barracuda', 'valkyrie', 'spectre'] as const) {
      for (const kt of [75, 95, 115]) {
        for (const ph of phases) {
          const plain = arriveAtHeart(hull, kt, 6.4 + ph, null);
          resets += plain.resets;
          if (plain.heightAtRamp > heartUpAbove()) { up++; if (plain.landed) upIn++; } else { down++; if (plain.landed) downIn++; }
          cases++;
          // a player picks the moment: any one of four timings counts
          for (const at of [-20, -8, 2, 10]) {
            const timed = arriveAtHeart(hull, kt, 6.4 + ph, at);
            resets += timed.resets;
            if (timed.landed) { vaultIn++; break; }
          }
        }
      }
    }
    console.log(
      `HEART ENTRY: ramp only ${upIn + downIn}/${cases} (ramp up ${upIn}/${up}, ramp down ${downIn}/${down}); with a well-timed vault ${vaultIn}/${cases}; resets ${resets}`,
    );
    expect(cases).toBe(72);
    expect(up, 'arrivals with the ramp up').toBeGreaterThanOrEqual(24);
    expect(down, 'arrivals with the ramp down').toBeGreaterThanOrEqual(24);
    expect(upIn / up, 'ramp-only entry, ramp up').toBeGreaterThanOrEqual(0.9);
    expect(downIn / down, 'ramp-only entry, ramp down').toBeGreaterThanOrEqual(0.9);
    expect(vaultIn / cases, 'entry with a timed vault').toBeGreaterThanOrEqual(0.95);
    expect(resets, 'resets').toBe(0);
  }, 900_000);
});
