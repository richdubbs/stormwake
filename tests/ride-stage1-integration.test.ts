/**
 * Stage 1 integration of the Synesthesia ride: the three small cross-file changes that tie the engine core (part 1) to
 * the files other parts own, written once so that later parts code against them.
 *
 *  - ISimulation.routeOpen(i): the water layer asks the simulation whether a catastrophe-gated route exists yet
 *  - AIWorld.gateOpenAt follows a song-locked gate (GateDef.phaseBeats) exactly like the world's own gate system
 *  - swellJoints: a hidden route adds no flat joint to the main line's beat swell (SecretDef.swellOptOut, default
 *    true), the calm spots still do, and an ordinary side route (Solaris, Ironvale) keeps its two joints
 */
import { describe, expect, it } from 'vitest';
import { AIWorld } from '../src/ai/AIWorld';
import { BEAT_S, PHRASE_BEATS, SONG_OFFSET_S } from '../src/core/beatClock';
import type { ISimulation } from '../src/core/contracts';
import type { BranchDef, GateDef, TrackLayout } from '../src/core/types';
import { GATE_PHASE, gateIsOpenAt } from '../src/physics/world/gates';
import { createFlatLayout, createRig, FLAT_WAVES } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField, swellJoints } from '../src/water/AnalyticalWaves';

describe('ISimulation.routeOpen', () => {
  it('is on the contract, and a course without a catastrophe-gated route reports every branch open', () => {
    const rig = createRig({ layout: createFlatLayout(2600, 40), waves: FLAT_WAVES });
    const sim: ISimulation = rig.sim;
    expect(typeof sim.routeOpen).toBe('function');
    expect(sim.routeOpen!(0)).toBe(true);
  });
});

describe('AIWorld.gateOpenAt', () => {
  const gate = (id: string, phaseBeats?: number): GateDef => ({
    branch: 0, s: 600, u: 0, id, width: 30, height: 10, period: 6.4, openFraction: 0.5,
    ...(phaseBeats === undefined ? {} : { phaseBeats, style: 'iris' as const }),
  });
  const layout: TrackLayout = { ...createFlatLayout(2600, 40), gates: [gate('plain'), gate('phased', 8), gate('phased-4', 4)] };
  const aw = new AIWorld(layout, new TrackSpline(layout.branches));

  it('keeps the index phase of every gate that has no phaseBeats, to the bit (Ironvale does not move)', () => {
    for (let t = 0; t < 60; t += 0.0625) {
      const phase = (((t + 0 * 6.4 * 0.37) % 6.4) + 6.4) % 6.4;
      expect(aw.gateOpenAt(0, t)).toBe(phase < 0.5 * 6.4);
      expect(aw.gateOpenAt(0, t)).toBe(gateIsOpenAt(6.4, 0.5, 0, t));
    }
    expect(GATE_PHASE).toBe(0.37);
  });

  it('answers a song-locked gate with the world rule, whatever its list index', () => {
    for (let t = 0; t < 60; t += 0.0625) {
      expect(aw.gateOpenAt(1, t)).toBe(gateIsOpenAt(6.4, 0.5, 1, t, 8));
      expect(aw.gateOpenAt(2, t)).toBe(gateIsOpenAt(6.4, 0.5, 2, t, 4));
    }
  });

  it('opens on the beats the phase names (8 to 15, then 4 to 11), and is not the index phase', () => {
    let differs = 0;
    for (let phrase = 0; phrase < 3; phrase++) {
      for (let beat = 0; beat < PHRASE_BEATS; beat++) {
        const t = SONG_OFFSET_S + (phrase * PHRASE_BEATS + beat + 0.5) * BEAT_S;
        expect(aw.gateOpenAt(1, t)).toBe(beat >= 8);
        const inFour = beat >= 4 && beat < 12;
        expect(aw.gateOpenAt(2, t)).toBe(inFour);
        // the old rule with this gate's list index puts the window somewhere else (index 2: 14 beats late)
        const old = (((t + 2 * 6.4 * 0.37) % 6.4) + 6.4) % 6.4 < 0.5 * 6.4;
        if (old !== inFour) differs++;
      }
    }
    expect(differs).toBeGreaterThan(0);
  });
});

describe('swellJoints and the hidden routes', () => {
  const withBranch1 = (patch: Partial<BranchDef>): TrackSpline => {
    const layout = createTestLayout();
    const branches = layout.branches.map((b, i) => (i === 1 ? { ...b, ...patch } : b));
    return new TrackSpline(branches);
  };

  it('an ordinary side route keeps its two joints (every course that ships today)', () => {
    const spline = withBranch1({});
    const info = spline.branchInfo(1);
    expect(info.secret).toBe(false);
    expect(info.swellOptOut).toBe(false);
    expect(swellJoints(spline)).toEqual([info.entryMainS, info.exitMainS]);
    for (const id of ['solaris', 'ironvale'] as const) {
      const sp = new TrackSpline(getTrackLayout(id).branches);
      const expected: number[] = [];
      for (let b = 1; b < sp.branchCount; b++) expected.push(sp.branchInfo(b).entryMainS, sp.branchInfo(b).exitMainS);
      expect(swellJoints(sp), id).toEqual(expected);
      for (let b = 0; b < sp.branchCount; b++) expect(sp.branchInfo(b).secret, `${id} branch ${b}`).toBe(false);
    }
  });

  it('a hidden route opts out by default and adds no joint; swellOptOut false puts them back', () => {
    const hidden = withBranch1({ secret: { id: 'x', name: 'X', petal: 0 } });
    expect(hidden.branchInfo(1).secret).toBe(true);
    expect(hidden.branchInfo(1).swellOptOut).toBe(true);
    expect(swellJoints(hidden)).toEqual([]);
    const kept = withBranch1({ secret: { id: 'x', name: 'X', petal: 0, swellOptOut: false } });
    expect(kept.branchInfo(1).swellOptOut).toBe(false);
    expect(swellJoints(kept)).toEqual([kept.branchInfo(1).entryMainS, kept.branchInfo(1).exitMainS]);
    expect(hidden.branchInfo(0).secret).toBe(false);
  });

  it('the swell field of a course with hidden routes is flat only at the listed calm spots', () => {
    const calmAt = [500, 900];
    const waves = { ...TEST_WAVES, beatSwell: { gain: 1, wavelength: 38.4, calmAt } };
    const hidden = withBranch1({ secret: { id: 'x', name: 'X', petal: 0 } });
    expect(new WaterField(hidden, waves).beatSwellField!.joints).toEqual(calmAt);
    const plain = withBranch1({});
    const info = plain.branchInfo(1);
    expect(new WaterField(plain, waves).beatSwellField!.joints).toEqual([info.entryMainS, info.exitMainS, ...calmAt]);
  });
});
