/**
 * Every ramp of Synesthesia Rapids must launch a boat, whatever the music is doing.
 *
 * The bar (docs/review/RAMP-REVIEW.md, as in tests/ramps-launch.test.ts): a player at 70 kt or more who drives onto a ramp is
 * airborne for 0.8 s or more, loses at most 15 % of the speed, comes down inside a channel (the main one or the ledge the ramp
 * feeds) and needs no reset, in at least 90 % of such runs on every ramp. A bass ramp is driven at eight moments of its 6.4 s
 * phrase and none of them may be a bad one. The jump secrets behind the ramps stay reachable, and the ramps that have a
 * ceiling on their flight keep the fastest hulls near the headroom the course was built with. The pilot is the one of
 * tests/support/rampRig.ts (a reaction delay, keyboard steering, a heading error and a wobble off the line) in the real
 * simulation on the real waves. The grid is small on purpose; the full audit is tests/ramp-audit.audit.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { BEAT_S, PHRASE_BEATS } from '../src/core/beatClock';
import type { BoatId } from '../src/core/types';
import { createRig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { drivePilot } from '../src/tracks/layouts/ride/routeBuild';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { jumpStillFlying } from '../src/tracks/TrackSpline';
import { cornerLimitKt, runRampTrial, type RampResult, type RampTrial } from './support/rampRig';

const TRACK = 'synesthesia';
const MIN_AIR = 0.8;
const MAX_LOSS = 0.15;
const MIN_WORKING = 0.9;
/** A bass ramp: the least share of working runs at any one of the eight moments of the phrase. */
const MIN_WORKING_PER_MOMENT = 0.75;
const NAMES = ['the Ego Lip', 'the organ ramp', 'the heart ramp', 'the fallen pipe', 'the petal'] as const;
const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];

const works = (r: RampResult): boolean =>
  r.launched && r.airS >= MIN_AIR && r.speedLoss <= MAX_LOSS && r.landInside && !r.needsReset;

function describeRun(r: RampResult): string {
  const t = r.trial;
  return `${t.speedKt} kt lane ${(t.lane ?? 0).toFixed(1)} head ${t.headingDeg ?? 0} warm ${(t.warmS ?? 0).toFixed(1)}: launched ${r.launched} ` +
    `air ${r.airS.toFixed(2)} s loss ${(100 * r.speedLoss).toFixed(0)} % branch ${r.landBranch} inside ${r.landInside} reset ${r.needsReset}`;
}

/** The grid of one ramp: speeds the corner before it allows, three lanes, and for a bass ramp eight moments of the phrase. */
function grid(ramp: number): RampTrial[] {
  const def = getTrackLayout(TRACK).ramps[ramp]!;
  const vmax = Math.max(60, Math.floor(cornerLimitKt(TRACK, ramp)));
  const speeds = [...new Set((def.beat ? [70, 100, 135] : [70, 85, 100, 120, 135]).map((kt) => Math.min(kt, vmax)))];
  const moments = def.beat ? Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8) : [0];
  const headings = def.beat ? [0] : [-6, 6];
  const trials: RampTrial[] = [];
  for (const warmS of moments) {
    for (const speedKt of speeds) {
      for (const [k, lane] of [-0.25 * def.width, 0, 0.25 * def.width].entries()) {
        for (const headingDeg of headings) {
          const turned = def.beat ? (k - 1) * -5 : headingDeg;
          trials.push({ track: TRACK, ramp, speedKt, flatOut: speedKt >= 135, lane, headingDeg: turned, pilot: 'human', seed: 1, warmS });
        }
      }
    }
  }
  return trials;
}

describe('every Synesthesia ramp launches', () => {
  getTrackLayout(TRACK).ramps.forEach((def, ramp) => {
    it(`${NAMES[ramp]}: at least 90 % of a player's runs at 70 kt and up fly ${MIN_AIR} s and land in a channel` +
      (def.beat ? ', at every moment of the music' : ''), () => {
      const trials = grid(ramp);
      const driven = trials.map((t) => runRampTrial(t)).filter((r) => !r.missed && r.onDeck);
      expect(driven.length, `runs that got onto the ramp (of ${trials.length})`).toBeGreaterThanOrEqual(Math.ceil(0.8 * trials.length));
      const bad = driven.filter((r) => !works(r));
      expect(1 - bad.length / driven.length, bad.map(describeRun).join('\n')).toBeGreaterThanOrEqual(MIN_WORKING);
      if (!def.beat) return;
      for (const warmS of new Set(trials.map((t) => t.warmS))) {
        const at = driven.filter((r) => r.trial.warmS === warmS);
        const good = at.filter(works).length;
        expect(good / at.length, `moment ${warmS?.toFixed(1)} s:\n${at.filter((r) => !works(r)).map(describeRun).join('\n')}`)
          .toBeGreaterThanOrEqual(MIN_WORKING_PER_MOMENT);
      }
    }, 240_000);

    // the heart ramp stands off the rivals' line and feeds a route they never take
    if (ramp === 2) return;
    it(`${NAMES[ramp]}: a rival that drives over it flies and needs no reset`, () => {
      const bad: string[] = [];
      for (const speedKt of [70, 100]) {
        const r = runRampTrial({ track: TRACK, ramp, speedKt, pilot: 'rival', seed: 1, warmS: 3.2 });
        if (!(r.launched && r.airS >= MIN_AIR && !r.needsReset && r.landInside)) bad.push(describeRun(r));
      }
      expect(bad, bad.join('\n')).toEqual([]);
    }, 120_000);
  });
});

describe('the jump secrets behind the catastrophe ramps stay reachable on the real course', () => {
  for (const [key, ramp, catastrophe, lanes] of [['organ', 3, 0, [-4, -8]], ['bloom', 4, 1, [0, -6]]] as const) {
    it(`${NAMES[ramp]}: shut before its catastrophe, and ridden to the end after it`, () => {
      const results: string[] = [];
      let complete = 0;
      let runs = 0;
      for (const boat of HULLS) {
        for (const kt of [70, 95]) {
          for (const [k, off] of lanes.entries()) {
            for (const after of [false, true]) {
              // one run of each hull and speed against the shut wall is enough
              if (!after && k > 0) continue;
              const rig = createRig({ layout: getTrackLayout(TRACK), boats: [boat], waves: TRACK_BY_ID.synesthesia.waves });
              if (after) {
                const c = rig.layout.catastrophes[catastrophe]!;
                rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
                for (let t = 0; t < 120 * 12 && rig.sim.world.catastrophes[catastrophe]!.phase !== 2; t++) rig.run(1);
                expect(rig.sim.world.catastrophes[catastrophe]!.phase, 'the catastrophe has landed').toBe(2);
              } else rig.run(120 * 5);
              const r = drivePilot(rig, {
                boat, kt, route: RIDE_ROUTE_BRANCH[key], start: 'main', approachM: 110 + k * 8, turnInM: 70,
                aimU: rig.layout.ramps[ramp]!.u + off, maxSeconds: 60,
              });
              if (!after) {
                expect(r.entered, `${boat} ${kt} kt before the catastrophe`).toBe(false);
                continue;
              }
              runs++;
              if (r.entered && r.through && r.rejoined && r.resets === 0) complete++;
              else results.push(`${boat} ${kt} kt lane ${off}: ${r.end}`);
            }
          }
        }
      }
      expect(runs).toBe(12);
      expect(complete, results.join('; ')).toBeGreaterThanOrEqual(11);
    }, 240_000);
  }
});

describe('the ceiling on a deck (RampDef.launchMaxVy)', () => {
  it('keeps a hull on a full Overdrive tank within 36 m of the water off the heart ramp and the fallen pipe', () => {
    const hulls: BoatId[] = ['valkyrie', 'barracuda', 'trident', 'sunrunner', 'corsair', 'spectre', 'ironclad', 'phantom', 'kraken'];
    const high: string[] = [];
    let flown = 0;
    for (const ramp of [2, 3]) {
      expect(getTrackLayout(TRACK).ramps[ramp]!.launchMaxVy, NAMES[ramp]).toBeTypeOf('number');
      for (const boat of hulls) {
        const r = runRampTrial({ track: TRACK, ramp, boat, speedKt: 150, overdrive: true, pilot: 'perfect', warmS: 3.2 });
        if (!r.launched) continue;
        flown++;
        if (r.heightM >= 36 || r.needsReset) high.push(`${NAMES[ramp]} ${boat}: ${r.heightM.toFixed(1)} m, reset ${r.needsReset}`);
      }
    }
    expect(flown).toBeGreaterThanOrEqual(12);
    expect(high, high.join('; ')).toEqual([]);
  }, 240_000);
});

describe('what was changed for these ramps is theirs alone', () => {
  it('a jump mouth counts a hull as flying while it climbs and for its first moments in the air', () => {
    expect(jumpStillFlying(false, 8, 0)).toBe(false);
    expect(jumpStillFlying(true, 8, 3)).toBe(true);
    expect(jumpStillFlying(true, -2, 0.4)).toBe(true);
    expect(jumpStillFlying(true, -2, 1.2)).toBe(false);
  });

  it('no other course has a deck off the surface hug, a deck with a ceiling or a jump mouth', () => {
    for (const id of ['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera'] as const) {
      const layout = getTrackLayout(id);
      for (const def of layout.ramps) {
        expect(def.hugOff, `${id} ramp at s ${def.s}`).toBeUndefined();
        expect(def.launchMaxVy, `${id} ramp at s ${def.s}`).toBeUndefined();
      }
      for (const b of layout.branches) expect(b.secret?.catchFromAbove, `${id} ${b.name}`).toBeUndefined();
    }
  });
});
