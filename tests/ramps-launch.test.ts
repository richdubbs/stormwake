/**
 * Every ramp of Frostmaw Fjord, Kowloon Deluge and Caldera Abyss must launch a boat.
 *
 * The bar (docs/review/RAMP-REVIEW.md): a player at 70 kt or more who drives onto a ramp is clearly airborne (0.8 s for a
 * hop, more for a set piece), is not slowed like a wall (15 % of the speed at most), lands inside the course and needs no
 * reset; the same holds for a rival (a boat that is not the player's), and a jump secret's feeder puts the human pilot on the
 * secret route at a fair rate. The pilot is the one of tests/support/rampRig.ts: a reaction delay, keyboard steering, a small
 * heading error and a wobble off the line, in the real simulation on the real waves. The grid is small on purpose (the full
 * audit is tests/ramp-audit.audit.test.ts); it fails the moment any ramp stops launching, whatever the reason: a ramp that
 * is too low for the slope of the track under it, a step at its foot in a wave trough, a ceiling on the launch speed.
 *
 * Solaris Cove, Ironvale Spillway and the test track keep the v0.2.0 launch model (TrackLayout.rampLaunch 'legacy'): this file
 * pins that too, so a change that moves them is a deliberate one.
 */
import { describe, expect, it } from 'vitest';
import type { PlayableTrackId } from '../src/core/types';
import { createFlatLayout } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { cornerLimitKt, flightFaults, runRampTrial, VAULT_FEEDERS, type RampResult, type RampTrial } from './support/rampRig';

const COURSES: readonly PlayableTrackId[] = ['frostmaw', 'kowloon', 'caldera'];

/** Seconds of air a player at 70 kt must get. Set pieces ask for more. */
const MIN_AIR: Readonly<Record<string, number>> = {
  'kowloon:3': 1.5, // the freighter deck (a set piece: 2 s or more at 100 kt, below)
  'caldera:3': 2.0, // the Leap
};
/** Set pieces and the flight a player at 100 kt must get from them. */
const SET_PIECE_AIR_100: Readonly<Record<string, number>> = { 'kowloon:3': 2.0, 'caldera:3': 2.0 };
const HOP_AIR = 0.8;
const MAX_LOSS = 0.15;
/** Share of the runs of the grid below that have to fly and land clean (the audit measures a finer grid). */
const CLEAN_SHARE = 0.85;

function describeTrial(t: RampTrial, r: RampResult): string {
  return `${t.track}:${t.ramp} ${t.pilot ?? 'human'} ${t.speedKt} kt lane ${(t.lane ?? 0).toFixed(1)} head ${t.headingDeg ?? 0} seed ${t.seed ?? 1}: ` +
    `launched ${r.launched} air ${r.airS.toFixed(2)} s height ${r.heightM.toFixed(1)} m loss ${(100 * r.speedLoss).toFixed(0)} % ` +
    `landInside ${r.landInside} walls ${r.wallHits} reset ${r.needsReset} onDeck ${r.onDeck}`;
}

/** A trial's speed, held to what the corner before the ramp lets a hull carry. */
function capped(track: PlayableTrackId, ramp: number, kt: number): number {
  return Math.min(kt, Math.max(60, Math.floor(cornerLimitKt(track, ramp))));
}

/** The branch a jump secret's feeder ramp is meant to put a boat on, or -1 for an ordinary ramp. */
function secretBranchOf(track: PlayableTrackId, ramp: number): number {
  const layout = getTrackLayout(track);
  return layout.branches.findIndex((b) => b.secret?.feederRamps?.includes(ramp));
}

describe('every ramp launches', () => {
  for (const track of COURSES) {
    const layout = getTrackLayout(track);
    layout.ramps.forEach((def, ramp) => {
      const key = `${track}:${ramp}`;
      // (these runs never press the Surge Vault, so a feeder that needs it is an ordinary jump here)
      const secret = VAULT_FEEDERS[key] !== undefined ? -1 : secretBranchOf(track, ramp);
      const minAir = MIN_AIR[key] ?? HOP_AIR;

      it(`${key} (${def.kind} ${def.height.toFixed(1)} x ${def.length}${def.catastrophe ? `, after ${def.catastrophe}` : ''}): a player at 70 kt and up flies at least ${minAir} s, loses little speed and lands on the course`, () => {
        const speeds = [70, 100, 135].map((kt) => capped(track, ramp, kt));
        const trials: RampTrial[] = [];
        for (const kt of [...new Set(speeds)]) {
          for (const seed of [1, 2]) trials.push({ track, ramp, speedKt: kt, flatOut: kt >= 135, pilot: 'human', seed, headingDeg: seed === 1 ? -4 : 4, lane: 0 });
        }
        // off the centre line, a heading error: the ramp is wide enough to be driven onto, not only down the middle
        trials.push({ track, ramp, speedKt: capped(track, ramp, 90), pilot: 'human', seed: 3, lane: 0.25 * def.width, headingDeg: -6 });
        trials.push({ track, ramp, speedKt: capped(track, ramp, 90), pilot: 'human', seed: 4, lane: -0.25 * def.width, headingDeg: 6 });
        const bad: string[] = [];
        let driven = 0;
        let notLaunched = 0;
        for (const t of trials) {
          const r = runRampTrial(t);
          // a pilot that did not get onto the deck (a flat-out run into the corner before it) says nothing about the ramp
          if (!r.onDeck) continue;
          driven++;
          // a jump secret's feeder is held to where it puts the boat (below), not to the length of the flight
          if (secret >= 0) {
            // a feeder sits on the face of a swell or a ledge: it must throw a boat and never strand it, but not every run is long
            if (!r.launched) notLaunched++;
            if (r.needsReset) bad.push(describeTrial(t, r));
            continue;
          }
          const ok = r.launched && r.airS >= minAir && r.speedLoss <= MAX_LOSS && !r.needsReset && r.landInside;
          if (!ok) bad.push(describeTrial(t, r));
        }
        expect(driven, `trials that got onto the ramp (of ${trials.length})`).toBeGreaterThanOrEqual(4);
        expect(notLaunched, `a feeder that did not throw the boat, of ${driven} driven`).toBeLessThanOrEqual(Math.floor(0.1 * driven));
        expect(bad, bad.join('\n')).toEqual([]);
      });

      it(`${key}: a rival (a boat that is not the player's) flies it too`, () => {
        const bad: string[] = [];
        for (const kt of [...new Set([70, 100].map((x) => capped(track, ramp, x)))]) {
          const t: RampTrial = { track, ramp, speedKt: kt, pilot: 'rival', seed: 1 };
          const r = runRampTrial(t);
          if (!r.onDeck) continue;
          const ok = r.launched && (secret >= 0 || r.airS >= Math.min(minAir, 0.8)) && r.speedLoss <= MAX_LOSS && !r.needsReset;
          if (!ok) bad.push(describeTrial(t, r));
        }
        expect(bad, bad.join('\n')).toEqual([]);
      });

      const setPiece = SET_PIECE_AIR_100[key];
      if (setPiece !== undefined) {
        it(`${key}: a set piece, so a player at 100 kt gets ${setPiece} s or more`, () => {
          const t: RampTrial = { track, ramp, speedKt: capped(track, ramp, 100), pilot: 'human', seed: 1, lane: 0 };
          const r = runRampTrial(t);
          expect(r.airS, describeTrial(t, r)).toBeGreaterThanOrEqual(setPiece);
        });
      }
    });
  }
});

describe('the flight and the landing are clean', () => {
  for (const track of COURSES) {
    getTrackLayout(track).ramps.forEach((def, ramp) => {
      const key = `${track}:${ramp}`;
      const minAir = MIN_AIR[key] ?? HOP_AIR;
      // a feeder that needs the Surge Vault is held to both: with it, onto the secret; without it, an ordinary clean jump
      const presses: (number | undefined)[] = VAULT_FEEDERS[key] !== undefined ? [VAULT_FEEDERS[key], undefined] : [undefined];

      for (const press of presses) {
      const secret = VAULT_FEEDERS[key] !== undefined && press === undefined ? -1 : secretBranchOf(track, ramp);
      it(`${key}${press !== undefined ? ' with the Surge Vault' : ''}: from the lip to the water no wall, obstacle or second ramp, no nose-dive, no lost speed${secret >= 0 ? ', and onto the secret' : ''}`, () => {
        const speeds = [...new Set((press === undefined ? [70, 100, 135] : [70, 100, 120]).map((kt) => capped(track, ramp, kt)))];
        let driven = 0;
        let clean = 0;
        const bad: string[] = [];
        for (const kt of speeds) {
          for (const lane of [-0.25, 0, 0.25]) {
            for (const headingDeg of [-6, 6]) {
              const t: RampTrial = { track, ramp, speedKt: kt, flatOut: kt >= 135, pilot: 'human', seed: 1, lane: lane * def.width, headingDeg, vaultPressS: press };
              const r = runRampTrial(t);
              if (!r.onDeck || r.missed) continue;
              driven++;
              const faults = flightFaults(r);
              const arrived = secret >= 0 ? r.reachedSecret : r.airS >= minAir && r.landInside;
              if (r.launched && arrived && r.speedLoss <= MAX_LOSS && !faults.length) clean++;
              else bad.push(`${describeTrial(t, r)} secret ${r.reachedSecret}: ${faults.join('; ')}`);
            }
          }
        }
        expect(driven, 'runs that got onto the ramp').toBeGreaterThanOrEqual(8);
        expect(clean / driven, [`${clean} of ${driven} clean`, ...bad].join(' | ')).toBeGreaterThanOrEqual(CLEAN_SHARE);
      });
      }
    });
  }
});

describe('Kowloon: the flyover slab throws its boat clear of the left wall', () => {
  // the Windows check of the first review saw a landing 2 to 2.5 m off the left wall, with the chase camera inside it
  it('from the lip to the water a human on or left of the centre line stays 3.5 m or more off every wall', () => {
    const def = getTrackLayout('kowloon').ramps[0]!;
    const close: string[] = [];
    let driven = 0;
    for (const kt of [...new Set([90, 100, 135].map((x) => capped('kowloon', 0, x)))]) {
      for (const lane of [-0.25, 0]) {
        for (const headingDeg of [-6, 6]) {
          const t: RampTrial = { track: 'kowloon', ramp: 0, speedKt: kt, pilot: 'human', seed: 1, lane: lane * def.width, headingDeg };
          const r = runRampTrial(t);
          if (!r.onDeck || r.missed) continue;
          driven++;
          if (r.wallGap < 3.5) close.push(`${describeTrial(t, r)} wall gap ${r.wallGap.toFixed(1)} m`);
        }
      }
    }
    expect(driven, 'runs that got onto the ramp').toBeGreaterThanOrEqual(8);
    expect(close, close.join('\n')).toEqual([]);
  });
});

describe('Frostmaw: the calving corner leaves the fallen slab its lane', () => {
  it('no iceberg reaches into the lane of the slab ramp from 150 m before its foot to 100 m past its lip', () => {
    const layout = getTrackLayout('frostmaw');
    const slab = layout.ramps.find((r) => r.branch === 0 && r.catastrophe)!;
    const near = layout.obstacles.filter((o) => o.branch === 0 && o.catastrophe && o.s > slab.s - slab.length / 2 - 150 && o.s < slab.s + slab.length / 2 + 100);
    expect(near.length).toBeGreaterThanOrEqual(3);
    for (const o of near) expect(o.u + o.radius, `iceberg at s ${o.s} u ${o.u}`).toBeLessThanOrEqual(slab.u - slab.width / 2 + 0.5);
  });
});

describe('the ramps are fitted to the track under them', () => {
  it('every ramp of the three courses stands at the water of its foot and its lip stands its authored height above the water at the lip', () => {
    for (const track of COURSES) {
      const layout = getTrackLayout(track);
      for (const def of layout.ramps) {
        if (def.beat) continue;
        expect(def.footDy, `${track} ramp at s ${def.s}: footDy`).toBeTypeOf('number');
        expect(def.grade, `${track} ramp at s ${def.s}: grade`).toBeTypeOf('number');
        // never a deck that falls away at its lip: the wedge always rises
        expect(def.height, `${track} ramp at s ${def.s}: total rise`).toBeGreaterThan(0.5);
        expect(def.height - (def.grade ?? 0), `${track} ramp at s ${def.s}: height above the water at the lip`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('a jump secret is reached by the human pilot at a fair rate somewhere in the speeds a hull can carry', () => {
    const reach: string[] = [];
    for (const [track, ramp, kts] of [['frostmaw', 5, [85, 100]], ['kowloon', 5, [70, 100]], ['caldera', 6, [85, 100]]] as const) {
      const branch = secretBranchOf(track, ramp);
      expect(branch, `${track}:${ramp} is the feeder of a secret`).toBeGreaterThan(0);
      for (const kt of kts) {
        let ok = 0;
        const n = 6;
        for (let i = 0; i < n; i++) {
          const r = runRampTrial({ track, ramp, speedKt: kt, pilot: 'human', seed: 10 + i, lane: ((i % 3) - 1) * 0.15 * getTrackLayout(track).ramps[ramp]!.width, headingDeg: (i % 2 ? 1 : -1) * 3, vaultPressS: VAULT_FEEDERS[`${track}:${ramp}`] });
          if (r.reachedSecret && !r.needsReset) ok++;
        }
        reach.push(`${track}:${ramp} ${kt} kt ${ok}/${n}`);
        expect(ok, reach.join('; ')).toBeGreaterThanOrEqual(Math.ceil(0.6 * n));
      }
    }
  });
});

describe('the other courses keep their launch model', () => {
  it('Solaris Cove, Ironvale Spillway and the test track are on the legacy model, and their ramps carry no grade fit', () => {
    for (const id of ['solaris', 'ironvale'] as const) {
      const layout = getTrackLayout(id);
      expect(layout.rampLaunch ?? 'legacy', id).toBe('legacy');
      for (const def of layout.ramps) {
        expect(def.footDy, `${id} ramp at s ${def.s}`).toBeUndefined();
        expect(def.grade, `${id} ramp at s ${def.s}`).toBeUndefined();
      }
    }
    expect(createFlatLayout().rampLaunch ?? 'legacy').toBe('legacy');
  });

  it('the three new courses and only they are planar', () => {
    for (const track of COURSES) expect(getTrackLayout(track).rampLaunch, track).toBe('planar');
  });
});
