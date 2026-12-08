/**
 * AI and minimap for hidden routes (Part 4 of docs/tracks/synesthesia-ride-design.md, change 3).
 *
 *  - Policy: AIWorld says, per route, whether a rival may plan it, and which ramps are feeder ramps the rivals keep off. A
 *    course without hidden routes answers "everything as always" (that is what keeps Solaris and Ironvale unchanged).
 *  - Behaviour, on the real Solaris Cove physics and AI: the same 12-boat race with and without the secret flag on its
 *    three side routes (flagging them changes nothing but the flag). Unflagged, rivals do take them; flagged `never`, no
 *    boat plans one and (all but a boat shoved across the pack) none drives onto a feeder ramp; flagged `hunter`, they
 *    plan the route again.
 *  - On a clean strip, where nothing else moves a boat: a feeder ramp that is listed keeps all 12 off the ramp and off
 *    the ledge behind it (unlisted, the ramp throws 7 onto the ledge), and a level secret behind a one-sided doorway is
 *    neither planned nor entered by rivals, unless it says `hunter`.
 *  - Another deck: a person on a hidden route that passes under the main line is no threat to a rival above.
 *  - Minimap: drawStaticMap leaves an unfound hidden route out (line, hazards) and draws a found one dashed.
 *
 * Solaris keeps its shipped geometry here, including the open wall at the Inner Temple Run mouth, so a hull that hops the
 * mouth can still drift in by accident: the race checks therefore count what the AI PLANS (the director's own
 * approach / shortcut counters), and bound, rather than zero, the boats that end up on a route. The doorway that
 * physically closes the ride's real routes to rivals is the engine's (TrackSpline.doorwayOpen, tested in
 * ride-engine-core); the strip test below only shows that the AI and that doorway agree.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AIWorld, secretPolicy } from '../src/ai/AIWorld';
import { createAIDirector, type AIDirectorDebug } from '../src/ai/AIDirector';
import type { AIRaceInfo, CreateAIDirector, IAIDirector } from '../src/ai/types';
import { BOATS } from '../src/boats/boatCatalog';
import { wrapDelta } from '../src/core/math';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, createBoatInput, type RacerProgress, type RaceConfig, type SecretDef, type SplinePoint, type TrackLayout,
  type WaveSetSpec,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { createFlatLayout, createRig, FLAT_WAVES } from '../src/physics/testing';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';
import { createSolarisLayout } from '../src/tracks/layouts/solaris';
import { createTestLayout } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { MAP_AMBER, MAP_CRIMSON, MAP_CYAN, MAP_SECRET, drawStaticMap, fitCourse, isSecretBranch, secretHidden } from '../src/ui/hud/partsBMapDraw';
import { plateX, plateY } from '../src/ui/hud/partsBLogic';
import { WaterField } from '../src/water/AnalyticalWaves';

// ───────────────────────────── layouts ─────────────────────────────

/** A copy of a layout in which the listed branches carry a SecretDef (everything else shared, nothing mutated). */
function withSecrets(layout: TrackLayout, secrets: Readonly<Record<number, Partial<SecretDef>>>): TrackLayout {
  return {
    ...layout,
    branches: layout.branches.map((b, i) => (secrets[i]
      ? { ...b, secret: { id: `test-${i}`, name: b.name, petal: i, ...secrets[i] } }
      : b)),
  };
}

// Solaris Cove: branch 1 Inner Temple Run (level alt), 2 Grotto Vault (raised shortcut off the reef ramp), 3 Breakwater
// Leap (opened by the Lap-2 barge drop, off the barge ramp). Ramps: 0 reef, 1 and 2 wood hops, 3 barge, 4 stone lip.
const TEMPLE = 1;
const GROTTO = 2;
const LEAP = 3;
const REEF = 0;
const WOOD_A = 1; // the two wood hops lie on the racing line: the rivals use them every lap (the control for "keeps off")
const WOOD_B = 2;
const BARGE = 3;
const STONE = 4;
const solaris = (): TrackLayout => createSolarisLayout();
/** Solaris Cove's water (tracks/trackCatalog.ts, unchanged by the ride; kept here so this file needs no catalogue). */
const SOLARIS_WAVES: WaveSetSpec = { windDirDeg: 35, windSpeed: 11, swellAmp: 0.85, chopAmp: 0.38, choppiness: 1.15, seed: 1101 };

// ───────────────────────────── the AI policy ─────────────────────────────

describe('AIWorld policy for hidden routes', () => {
  it('a course without secrets is answered "as always": every route planned, no ramp barred, no secret flag', () => {
    for (const layout of [solaris(), createIronvaleLayout(), createTestLayout()]) {
      const aw = new AIWorld(layout, new TrackSpline(layout.branches));
      expect(aw.hasSecrets).toBe(false);
      expect(aw.mouths.length).toBe(layout.branches.length - 1);
      expect(aw.mouths.every((m) => m.aiTakes && !m.secret)).toBe(true);
      expect(aw.rampBarred.length).toBe(layout.ramps.length);
      expect([...aw.rampBarred].every((v) => v === 0)).toBe(true);
    }
  });

  it('secretPolicy: never (the default) and a route off a route are not planned; hunter is, but only off the main loop', () => {
    const layout = withSecrets(solaris(), {
      [TEMPLE]: {}, // default: never
      [GROTTO]: { ai: 'hunter' },
      [LEAP]: { ai: 'hunter', parent: GROTTO }, // a route off a route: not even a hunter plans it
    });
    expect(secretPolicy(layout, 0)).toEqual({ secret: false, aiTakes: true, hunter: false });
    expect(secretPolicy(layout, TEMPLE)).toEqual({ secret: true, aiTakes: false, hunter: false });
    expect(secretPolicy(layout, GROTTO)).toEqual({ secret: true, aiTakes: true, hunter: true });
    expect(secretPolicy(layout, LEAP)).toEqual({ secret: true, aiTakes: false, hunter: true });
    expect(secretPolicy(layout, 99)).toEqual({ secret: false, aiTakes: true, hunter: false });
    const aw = new AIWorld(layout, new TrackSpline(layout.branches));
    expect(aw.hasSecrets).toBe(true);
    expect(aw.mouths.map((m) => [m.branch, m.secret, m.aiTakes])).toEqual([[1, true, false], [2, true, true], [3, true, false]]);
  });

  it('an ordinary route stays planned beside secrets, and a parent of 0 means the main loop', () => {
    const layout = withSecrets(solaris(), { [GROTTO]: { parent: 0 } });
    const aw = new AIWorld(layout, new TrackSpline(layout.branches));
    expect(aw.mouths.map((m) => [m.branch, m.secret, m.aiTakes])).toEqual([[1, false, true], [2, true, false], [3, false, true]]);
  });

  it('feeder ramps of a never route are barred; those of a hunter route are not; bad indices are ignored', () => {
    const never = withSecrets(solaris(), { [GROTTO]: { feederRamps: [REEF, 99, -1, 1.5] }, [LEAP]: { feederRamps: [BARGE] } });
    const a = new AIWorld(never, new TrackSpline(never.branches));
    expect([...a.rampBarred]).toEqual([1, 0, 0, 1, 0]);
    const hunter = withSecrets(solaris(), { [GROTTO]: { ai: 'hunter', feederRamps: [REEF] }, [LEAP]: { feederRamps: [BARGE] } });
    const h = new AIWorld(hunter, new TrackSpline(hunter.branches));
    expect([...h.rampBarred]).toEqual([0, 0, 0, 1, 0]);
  });

  it('a barred ramp is no other route\'s run-up ramp, so no mouth is aimed at it', () => {
    const plain = new AIWorld(solaris(), new TrackSpline(solaris().branches));
    expect(plain.mouths.find((m) => m.branch === GROTTO)!.ramp).toBe(REEF); // the reef ramp is the Grotto's run-up as shipped
    const layout = withSecrets(solaris(), { [LEAP]: { feederRamps: [REEF] } }); // barred, by an unrelated secret
    const aw = new AIWorld(layout, new TrackSpline(layout.branches));
    expect(aw.mouths.find((m) => m.branch === GROTTO)!.ramp).toBe(-1);
  });
});

// ───────────────────────────── the real AI on Solaris Cove ─────────────────────────────

interface PackResult {
  /** samples (every 6 ticks, all boats) on side branches 1..3, indexed by branch */
  onBranch: number[];
  /** how many different boats were ever on side branches 1..3 */
  boatsOnBranch: number[];
  /** per ramp: how many different boats ever drove more than 1 m into its wedge */
  rampDeep: number[];
  resets: number;
  approaches: number;
  shortcutsTaken: number;
  vaultsStarted: number;
  finished: number;
}

/** A 12-boat attract race (every boat AI-driven, like the design's own rig) on `layout`, `laps` laps. */
function packRace(layout: TrackLayout, laps: number, seed: number): PackResult {
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, SOLARIS_WAVES);
  const cfg: RaceConfig = {
    trackId: 'solaris', mode: 'arcade', playerBoat: 'valkyrie', playerLivery: 0, goldLivery: false, laps,
    checkpointTimer: false, opponents: 11, attract: true, seed,
  };
  let director: (IAIDirector & AIDirectorDebug) | null = null;
  const createAI: CreateAIDirector = (o) => { director = createAIDirector(o); return director; };
  const ses = createRaceSession(cfg, { layout, spline, water, bus: new EventBus(), createAI });
  const aw = new AIWorld(layout, spline); // geometry of the ramps, for "is this boat on that ramp"
  const boats = ses.sim.boats;
  const onBranch = [0, 0, 0, 0];
  const branchBoats = onBranch.map(() => new Set<number>());
  const rampBoats = layout.ramps.map(() => new Set<number>());
  const wedgeMargin = (b: { position: { x: number; z: number } }, i: number): number => {
    const r = aw.ramps[i]!;
    const dx = b.position.x - r.x;
    const dz = b.position.z - r.z;
    // negative inside the wedge's rectangle: how far in, from the nearest edge
    return Math.max(Math.abs(dx * r.fx + dz * r.fz) - r.def.length * 0.5, Math.abs(dx * r.rx + dz * r.rz) - r.def.width * 0.5);
  };
  const input = createBoatInput();
  ses.begin();
  const cap = Math.round(1000 / FIXED_DT);
  for (let tick = 1; tick <= cap; tick++) {
    ses.fixedStep(input, FIXED_DT);
    for (const b of boats) {
      for (let i = 0; i < aw.ramps.length; i++) {
        if (aw.rampActive(i, ses.sim.world) && wedgeMargin(b, i) < -1) rampBoats[i]!.add(b.id);
      }
    }
    if (tick % 6 === 0) {
      for (const b of boats) {
        const br = b.cursor.branch;
        if (br > 0 && br < onBranch.length) { onBranch[br]!++; branchBoats[br]!.add(b.id); }
      }
    }
    if (tick % 120 === 0 && ses.progress.every((p) => p.lapTimes.length >= laps)) break;
  }
  const d = director as unknown as AIDirectorDebug;
  return {
    onBranch, boatsOnBranch: branchBoats.map((s) => s.size), rampDeep: rampBoats.map((s) => s.size),
    resets: d.stats.stuckResets, approaches: d.stats.approaches, shortcutsTaken: d.stats.shortcutsTaken,
    vaultsStarted: d.stats.vaultsStarted, finished: ses.progress.filter((p) => p.lapTimes.length >= laps).length,
  };
}

// Two laps: the Lap-2 barge drop opens the Breakwater Leap. Each race is about ten seconds of work, shared by the checks.
const LAPS = 2;
const SEED = 11;
const memo = new Map<string, PackResult>();
function race(key: 'plain' | 'never' | 'hunter'): PackResult {
  let r = memo.get(key);
  if (!r) {
    const layout = key === 'plain'
      ? solaris()
      : key === 'never'
        ? withSecrets(solaris(), { [TEMPLE]: {}, [GROTTO]: { feederRamps: [REEF, WOOD_A, WOOD_B] }, [LEAP]: { feederRamps: [BARGE] } })
        : withSecrets(solaris(), { [TEMPLE]: { ai: 'hunter' }, [GROTTO]: { feederRamps: [REEF] }, [LEAP]: { feederRamps: [BARGE] } });
    r = packRace(layout, LAPS, SEED);
    memo.set(key, r);
  }
  return r;
}

describe('the real AI on Solaris Cove with its side routes flagged secret', () => {
  it('unflagged, rivals plan and take the side routes and use the feeder ramps (the control: the checks below can fail)', () => {
    const r = race('plain');
    expect(r.finished).toBe(12);
    expect(r.approaches).toBeGreaterThanOrEqual(10);
    expect(r.shortcutsTaken).toBeGreaterThanOrEqual(5);
    expect(r.boatsOnBranch[TEMPLE]).toBeGreaterThanOrEqual(8); // the Inner Temple Run is on most racing lines
    expect(r.rampDeep[WOOD_A]).toBeGreaterThanOrEqual(4);
    expect(r.rampDeep[WOOD_B]).toBeGreaterThanOrEqual(6);
    expect(r.rampDeep[STONE]).toBeGreaterThanOrEqual(8);
  }, 300_000);

  it('flagged never: no rival plans a route, none touches a feeder ramp (even on its line), the rest of the race is as before', () => {
    const base = race('plain');
    const r = race('never');
    expect(r.approaches).toBe(0);
    expect(r.shortcutsTaken).toBe(0);
    expect(r.vaultsStarted).toBe(0);
    // Reef and barge feed the Grotto and the Leap; here the two wood hops are listed too, only to prove that a barred
    // ramp on the racing line is kept off (the control above: 4 and 6 or more boats drive over them when they are not).
    // Nothing is promised for a boat that a rival has shoved across the course in a 12-boat pack, so a stray is allowed;
    // the clean strip below holds it to none.
    expect(r.rampDeep[REEF]).toBe(0);
    expect(r.rampDeep[BARGE]).toBe(0);
    expect(r.rampDeep[WOOD_A] + r.rampDeep[WOOD_B]).toBeLessThanOrEqual(4);
    // ...and a ramp that feeds nothing hidden is used as ever
    expect(r.rampDeep[STONE]).toBeGreaterThanOrEqual(8);
    // Solaris's open wall at the Temple mouth lets a hull that hops it drift in by accident (the ride's doorways are shut
    // to rivals): bounded to a stray boat, a few per cent of the baseline's traffic, never a route that is taken
    expect(r.boatsOnBranch[TEMPLE]).toBeLessThanOrEqual(2);
    expect(r.onBranch[TEMPLE]).toBeLessThan(base.onBranch[TEMPLE]! * 0.1);
    expect(r.onBranch[GROTTO]).toBe(0);
    expect(r.onBranch[LEAP]).toBe(0);
    // nothing got worse for the pack
    expect(r.finished).toBe(12);
    expect(r.resets).toBeLessThanOrEqual(base.resets + 2);
  }, 300_000);

  it('flagged hunter: the Temple Run is planned and taken again (built, and no course sets it)', () => {
    const r = race('hunter');
    expect(r.approaches).toBeGreaterThanOrEqual(1);
    expect(r.boatsOnBranch[TEMPLE]).toBeGreaterThanOrEqual(1);
    // the other two are still never
    expect(r.onBranch[GROTTO]).toBe(0);
    expect(r.onBranch[LEAP]).toBe(0);
    expect(r.rampDeep[REEF]).toBe(0);
    expect(r.rampDeep[BARGE]).toBe(0);
    expect(r.rampDeep[WOOD_A]).toBeGreaterThanOrEqual(4); // not listed here: used as ever
    expect(r.finished).toBe(12);
  }, 300_000);
});

// ───────────────────────────── a feeder ramp on a clean strip ─────────────────────────────

describe('a feeder ramp and its ledge on a clean strip', () => {
  /**
   * 3 km of glassy straight, a 20 x 22 ramp dead on the racing line at s 900, and a ledge route 8 m up, 40 m past it (the
   * heart chamber in miniature). 12 boats, one run to s 1500. Returns how many different boats drove more than 1 m into
   * the ramp, how many ended on the ledge route, and what the AI planned.
   */
  function ledgeRun(secret: Partial<SecretDef> | null): { onRamp: number; onLedge: number; approaches: number; resets: number } {
    const flat = createFlatLayout(3000, 70);
    const base: TrackLayout = {
      ...flat,
      ramps: [{ branch: 0, s: 900, u: 0, width: 20, length: 22, height: 3.6, kind: 'wood' }],
      branches: [...flat.branches, {
        name: 'Ledge', kind: 'alt', closed: false, risk: 0.5, targetSpeedKt: 120, entryS: 940, exitS: 1100,
        points: [0, 1, 2, 3, 4].map((k): SplinePoint => ({ x: 0, y: 8, z: -(950 + k * 40), w: 14, waves: 0, wall: 'hard' })),
      }],
    };
    const layout = secret ? withSecrets(base, { 1: secret }) : base;
    const ids = BOATS.map((b) => b.id).filter((id) => id !== 'manta'); // computer rivals never drive the Manta
    const boats = Array.from({ length: 12 }, (_, i) => ids[i % ids.length]!);
    const rig = createRig({ layout, boats, waves: FLAT_WAVES });
    rig.boats[0]!.aiDriven = true; // an AI flies the player's slot too: all twelve are rivals to the hidden routes
    const director = createAIDirector({ sim: rig.sim, layout, spline: rig.spline });
    const archetypes = ['apexCarver', 'bruiser', 'draftTactician', 'shortcutHunter'] as const;
    boats.forEach((_, i) => director.addRacer(rig.boats[i]!, archetypes[i % 4]!, 1000 + i * 17 + 3));
    const L = rig.spline.mainLength;
    const progress: RacerProgress[] = boats.map((_, i) => ({
      boat: i, lap: 1, distance: wrapDelta(rig.boats[i]!.cursor.mainS, 0, L), lapTime: 0, lapTimes: [], bestLap: 0,
      totalTime: 0, position: i + 1, finished: false, finishTime: 0, nextCheckpoint: 0,
    }));
    const info: AIRaceInfo = { progress, playerId: 0, racing: true, lapCount: 1, time: 0 };
    const last = rig.boats.map((b) => b.cursor.mainS);
    const ramp = new AIWorld(layout, rig.spline).ramps[0]!;
    const onRamp = new Set<number>();
    const onLedge = new Set<number>();
    for (let tick = 0; tick < 6000 && !progress.every((p) => p.distance >= 1500); tick++) {
      info.time = rig.sim.time;
      director.update(rig.inputs, FIXED_DT, info);
      rig.sim.step(rig.inputs, FIXED_DT);
      rig.boats.forEach((b, i) => {
        progress[i]!.distance += wrapDelta(b.sample.mainS, last[i]!, L);
        last[i] = b.sample.mainS;
        const dx = b.position.x - ramp.x;
        const dz = b.position.z - ramp.z;
        const margin = Math.max(Math.abs(dx * ramp.fx + dz * ramp.fz) - ramp.def.length * 0.5, Math.abs(dx * ramp.rx + dz * ramp.rz) - ramp.def.width * 0.5);
        if (margin < -1) onRamp.add(i);
        if (b.cursor.branch === 1) onLedge.add(i);
      });
    }
    const out = { onRamp: onRamp.size, onLedge: onLedge.size, approaches: director.stats.approaches, resets: director.stuckResets };
    director.dispose();
    return out;
  }

  it('an ordinary route: rivals plan it, and drive the ramp onto it', () => {
    const r = ledgeRun(null);
    expect(r.approaches).toBeGreaterThanOrEqual(1);
    expect(r.onRamp).toBeGreaterThanOrEqual(5);
    expect(r.onLedge).toBeGreaterThanOrEqual(5);
  });

  it('a never route whose feeder ramp is not listed: nobody plans it, the ramp is still driven, and no rival ends up on the route', () => {
    // This is why SecretDef.feederRamps exists: keeping off the route is not enough while the AI drives over its ramp (the
    // hop is wasted air and a slam, and was once the way a rival got onto the ledge). The projector's route guard
    // (TrackSpline.routeGuard) now also keeps a rival's cursor off any hidden route, so none counts as on the ledge.
    const r = ledgeRun({});
    expect(r.approaches).toBe(0);
    expect(r.onRamp).toBeGreaterThanOrEqual(3);
    expect(r.onLedge).toBe(0);
  });

  it('a never route whose feeder ramp is listed: no rival is on the ramp, none lands on the ledge, nobody is stuck', () => {
    const r = ledgeRun({ feederRamps: [0] });
    expect(r.approaches).toBe(0);
    expect(r.onRamp).toBe(0);
    expect(r.onLedge).toBe(0);
    expect(r.resets).toBe(0);
  });

  it('a hunter route with its feeder listed: planned, and the ramp is the way in again', () => {
    const r = ledgeRun({ ai: 'hunter', feederRamps: [0] });
    expect(r.approaches).toBeGreaterThanOrEqual(1);
    expect(r.onLedge).toBeGreaterThanOrEqual(3);
  });
});

// ───────────────────────────── a level doorway ─────────────────────────────

describe('a level secret behind a one-sided doorway on a clean strip', () => {
  /**
   * 3 km of glassy straight with a hard wall, and a level side channel whose mouth lies just outside the right wall at s 900
   * and rejoins at s 1150, entered through a doorway window in that wall (the way the ride's level secrets are). 12 boats,
   * one run to s 1500. The engine lets a rival through that window only for a route that says `ai: 'hunter'`.
   */
  function doorRun(ai: SecretDef['ai']): { onSide: number; approaches: number; resets: number } {
    const flat = createFlatLayout(3000, 70);
    const side: SplinePoint[] = [
      [80, -900], [80, -960], [80, -1020], [70, -1080], [40, -1125], [10, -1155],
    ].map(([x, z]): SplinePoint => ({ x: x!, y: 0, z: z!, w: 12, waves: 0, wall: 'hard' }));
    const base: TrackLayout = {
      ...flat,
      branches: [...flat.branches, {
        name: 'Side', kind: 'alt', closed: false, risk: 0.3, targetSpeedKt: 120, entryS: 900, exitS: 1150,
        points: side, doorway: { s0: 860, s1: 940, side: 1 },
      }],
    };
    const layout = withSecrets(base, { 1: ai ? { ai } : {} });
    const ids = BOATS.map((b) => b.id).filter((id) => id !== 'manta'); // computer rivals never drive the Manta
    const boats = Array.from({ length: 12 }, (_, i) => ids[i % ids.length]!);
    const rig = createRig({ layout, boats, waves: FLAT_WAVES });
    const director = createAIDirector({ sim: rig.sim, layout, spline: rig.spline });
    const archetypes = ['apexCarver', 'bruiser', 'draftTactician', 'shortcutHunter'] as const;
    boats.forEach((_, i) => director.addRacer(rig.boats[i]!, archetypes[i % 4]!, 1000 + i * 17 + 3));
    const L = rig.spline.mainLength;
    const progress: RacerProgress[] = boats.map((_, i) => ({
      boat: i, lap: 1, distance: wrapDelta(rig.boats[i]!.cursor.mainS, 0, L), lapTime: 0, lapTimes: [], bestLap: 0,
      totalTime: 0, position: i + 1, finished: false, finishTime: 0, nextCheckpoint: 0,
    }));
    const info: AIRaceInfo = { progress, playerId: 0, racing: true, lapCount: 1, time: 0 };
    const last = rig.boats.map((b) => b.cursor.mainS);
    const onSide = new Set<number>();
    for (let tick = 0; tick < 6000 && !progress.every((p) => p.distance >= 1500); tick++) {
      info.time = rig.sim.time;
      director.update(rig.inputs, FIXED_DT, info);
      rig.sim.step(rig.inputs, FIXED_DT);
      rig.boats.forEach((b, i) => {
        progress[i]!.distance += wrapDelta(b.sample.mainS, last[i]!, L);
        last[i] = b.sample.mainS;
        if (b.cursor.branch === 1) onSide.add(i);
      });
    }
    const out = { onSide: onSide.size, approaches: director.stats.approaches, resets: director.stuckResets };
    director.dispose();
    return out;
  }

  it('never: no rival plans the route or gets through the doorway', () => {
    const r = doorRun(undefined);
    expect(r.approaches).toBe(0);
    expect(r.onSide).toBe(0);
  });

  it('hunter: rivals plan it and the doorway lets them through (built, and no course sets it)', () => {
    const r = doorRun('hunter');
    expect(r.approaches).toBeGreaterThanOrEqual(1);
    expect(r.onSide).toBeGreaterThanOrEqual(1);
  });
});

// ───────────────────────────── another deck ─────────────────────────────

describe('a person on another deck is no threat', () => {
  /**
   * A 400 m glassy straight with a second channel 18 m under it (the ride's route D runs 18-20 m under the sky ribbon).
   * Boat 0 is a rival on the main at 60 m/s; boat 1 is a person parked 12 m ahead of it, on the main or on the lower deck.
   * Returns the speed the rival decides to hold: a boat dead ahead makes it lift, a boat on another deck must not.
   */
  function targetSpeed(opts: { person: 'none' | 'same' | 'below'; flagged: boolean }): number {
    const lower: SplinePoint[] = [-300, -500, -700, -900].map((z) => ({ x: 0, y: -18, z, w: 30, waves: 0, wall: 'hard' as const }));
    const flat = createFlatLayout(9000, 70);
    const base: TrackLayout = {
      ...flat,
      branches: [...flat.branches, { name: 'Under', kind: 'alt', closed: false, risk: 0.2, targetSpeedKt: 120, points: lower }],
    };
    const layout = opts.flagged ? withSecrets(base, { 1: {} }) : base;
    const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie', 'valkyrie'] });
    const director = createAIDirector({ sim: rig.sim, layout, spline: rig.spline });
    director.addRacer(rig.boats[0]!, 'apexCarver', 1234);
    const place = (i: number, z: number, y: number, speed: number, branch: number): void => {
      const b = rig.boats[i]!;
      b.frozen = false;
      b.position.set(0, y, z);
      b.prevPosition.copy(b.position);
      b.quaternion.set(0, 0, 0, 1); // heading -Z, the way the track runs
      b.prevQuaternion.copy(b.quaternion);
      b.velocity.set(0, 0, -speed);
      b.angularVelocity.set(0, 0, 0);
      b.cursor.branch = branch;
      b.cursor.s = Math.abs(z);
      b.cursor.mainS = Math.abs(z);
    };
    place(0, -400, 0.15, 60, 0);
    if (opts.person === 'same') place(1, -412, 0.15, 0, 0);
    else if (opts.person === 'below') place(1, -412, -17.85, 0, 1);
    else place(1, -4000, 0.15, 0, 0); // far away
    rig.boats[1]!.frozen = true; // a parked person: the physics leaves the pose alone
    rig.boats[0]!.frozen = false;
    rig.run(1);
    const progress: RacerProgress[] = [0, 1].map((i) => ({
      boat: i, lap: 1, distance: 400, lapTime: 0, lapTimes: [], bestLap: 0, totalTime: 0, position: i + 1, finished: false,
      finishTime: 0, nextCheckpoint: 0,
    }));
    const info: AIRaceInfo = { progress, playerId: 1, racing: true, lapCount: 3, time: rig.sim.time };
    director.update(rig.inputs, FIXED_DT, info);
    const vt = director.racerOf(0)!.dbgVt;
    director.dispose();
    return vt;
  }

  it('a person dead ahead on the same deck makes the rival lift; one 18 m below does not (once the course has secrets)', () => {
    const free = targetSpeed({ person: 'none', flagged: true });
    expect(free).toBeGreaterThan(40);
    expect(targetSpeed({ person: 'same', flagged: true })).toBeLessThan(free * 0.5);
    expect(targetSpeed({ person: 'below', flagged: true })).toBeCloseTo(free, 6);
  });

  it('a course without secrets keeps its old plan-view test, so older courses play exactly as before', () => {
    const free = targetSpeed({ person: 'none', flagged: false });
    expect(targetSpeed({ person: 'below', flagged: false })).toBeLessThan(free * 0.5);
  });
});

// ───────────────────────────── the minimap ─────────────────────────────

/** A path that remembers its points, so a stroke can be traced back to the branch it drew. */
class FakePath {
  readonly pts: Array<[number, number]> = [];
  moveTo(x: number, y: number): void { this.pts.push([x, y]); }
  lineTo(x: number, y: number): void { this.pts.push([x, y]); }
  closePath(): void {}
}

interface Stroke { path: FakePath | null; style: string; width: number; dash: number[] }

/** A 2D context that records the strokes (with the dash in force) and the crimson diamonds filled. */
function recorder(): { g: CanvasRenderingContext2D; strokes: Stroke[]; diamonds: () => number } {
  const strokes: Stroke[] = [];
  let diamonds = 0;
  let dash: number[] = [];
  const state: Record<string | symbol, unknown> = { strokeStyle: '', fillStyle: '', lineWidth: 1 };
  const gradient = { addColorStop: (): void => undefined };
  const g = new Proxy(state, {
    get(t, key) {
      if (key === 'setLineDash') return (d: number[]): void => { dash = [...d]; };
      if (key === 'stroke') {
        return (p?: FakePath): void => {
          strokes.push({ path: p ?? null, style: String(t.strokeStyle), width: Number(t.lineWidth), dash });
        };
      }
      if (key === 'fill') return (): void => { if (t.fillStyle === MAP_CRIMSON) diamonds++; };
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return key in t ? t[key] : (): void => undefined;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { g, strokes, diamonds: () => diamonds };
}

describe('the minimap and hidden routes', () => {
  beforeAll(() => { vi.stubGlobal('Path2D', FakePath); });
  afterAll(() => { vi.unstubAllGlobals(); });

  /** Solaris with a drum on each of its three side routes, so a hidden route's hazards can be told from the main's. */
  const withDrums = (secrets: Readonly<Record<number, Partial<SecretDef>>>): TrackLayout => {
    const l = withSecrets(solaris(), secrets);
    return {
      ...l,
      hazards: [
        { branch: 0, s: 300, u: 0, kind: 'drum', always: true },
        { branch: TEMPLE, s: 100, u: 0, kind: 'drum', always: true },
        { branch: GROTTO, s: 100, u: 0, kind: 'drum', always: true },
        { branch: LEAP, s: 100, u: 0, kind: 'drum', always: true },
      ],
    };
  };

  function draw(layout: TrackLayout, found?: Parameters<typeof drawStaticMap>[2]['found']) {
    const spline = new TrackSpline(layout.branches);
    const fit = fitCourse(spline, 196, 196, 15);
    const rec = recorder();
    drawStaticMap(rec.g, 1, { spline, layout, mode: 'arcade', fit, width: 196, height: 196, dead: null, ...(found !== undefined ? { found } : {}) });
    /** the strokes that belong to branch b (a path starting where the branch starts) */
    const of = (b: number): Stroke[] => {
      const n0 = spline.samples(b)[0]!;
      const x = plateX(fit, n0.x);
      const y = plateY(fit, n0.z);
      return rec.strokes.filter((s) => s.path && Math.abs(s.path.pts[0]![0] - x) < 1e-6 && Math.abs(s.path.pts[0]![1] - y) < 1e-6);
    };
    return { rec, of };
  }

  it('draws a course without secrets as it always did: solid alt, dashed amber shortcuts, the main ribbon on top', () => {
    const { rec, of } = draw(withDrums({}));
    expect(of(0).map((s) => s.width)).toEqual([8, 6.6, 4, 1.3]);
    expect(of(0)[2]!.style).toBe(MAP_CYAN);
    expect(of(TEMPLE).map((s) => s.width)).toEqual([4.4, 2]); // alt: casing and body, no dash
    expect(of(TEMPLE).every((s) => s.dash.length === 0)).toBe(true);
    for (const b of [GROTTO, LEAP]) {
      expect(of(b).map((s) => s.width)).toEqual([6, 4.6, 2.6, 1]);
      expect(of(b).map((s) => s.dash.length)).toEqual([0, 0, 2, 2]);
      expect(of(b)[2]!.style).toBe(MAP_AMBER);
    }
    expect(rec.diamonds()).toBe(4);
  });

  it('shows no hidden route before it is found: no line, and no hazard standing on it', () => {
    const layout = withDrums({ [TEMPLE]: {}, [GROTTO]: {}, [LEAP]: {} });
    for (const found of [undefined, null, [], new Set<number | string>(), ['no-such-secret', 99]]) {
      const { rec, of } = draw(layout, found);
      expect(of(TEMPLE)).toEqual([]);
      expect(of(GROTTO)).toEqual([]);
      expect(of(LEAP)).toEqual([]);
      expect(of(0).map((s) => s.width)).toEqual([8, 6.6, 4, 1.3]);
      expect(rec.strokes.some((s) => s.style === MAP_SECRET || s.style === MAP_AMBER)).toBe(false);
      expect(rec.diamonds()).toBe(1); // the main's drum only
    }
  });

  it('draws a found route dashed (long dash, dot), in its own colour, with its hazards, and leaves the others out', () => {
    const layout = withDrums({ [TEMPLE]: {}, [GROTTO]: {}, [LEAP]: {} });
    const { rec, of } = draw(layout, new Set<number | string>([GROTTO]));
    expect(of(TEMPLE)).toEqual([]);
    expect(of(LEAP)).toEqual([]);
    expect(of(GROTTO).map((s) => s.width)).toEqual([5.4, 4.2, 2.4, 0.9]);
    const body = of(GROTTO)[2]!;
    expect(body.style).toBe(MAP_SECRET);
    expect(body.dash).toEqual([6.5, 3, 1.4, 3]);
    expect(of(GROTTO)[0]!.dash).toEqual([]); // the glow pass is solid
    expect(rec.strokes.some((s) => s.style === MAP_AMBER)).toBe(false); // not mistaken for a shortcut
    expect(rec.diamonds()).toBe(2); // the main's drum and the found route's
    // drawn before the main, so the ribbon sits on top where they meet
    expect(rec.strokes.indexOf(body)).toBeLessThan(rec.strokes.indexOf(of(0)[0]!));
  });

  it('a route is found by its branch index or by its id, from a Set or an array; ids of other courses change nothing', () => {
    const layout = withDrums({ [TEMPLE]: {}, [GROTTO]: {}, [LEAP]: {} });
    const bodyOf = (found: Parameters<typeof draw>[1]): number[] => {
      const { of } = draw(layout, found);
      return [TEMPLE, GROTTO, LEAP].filter((b) => of(b).length > 0);
    };
    expect(bodyOf([LEAP])).toEqual([LEAP]);
    expect(bodyOf(['test-1'])).toEqual([TEMPLE]);
    expect(bodyOf(new Set<number | string>(['test-2', 'other-course-secret']))).toEqual([GROTTO]);
    expect(bodyOf(['test-1', 3])).toEqual([TEMPLE, LEAP]);
    expect(bodyOf(new Set<number | string>([1, 2, 3]))).toEqual([TEMPLE, GROTTO, LEAP]);
  });

  it('a found secret that is of kind alt is still drawn dashed, never as a plain alt line', () => {
    const layout = withDrums({ [TEMPLE]: {} });
    const { of } = draw(layout, [TEMPLE]);
    expect(of(TEMPLE).map((s) => s.width)).toEqual([5.4, 4.2, 2.4, 0.9]);
    expect(of(TEMPLE).some((s) => s.width === 2 && s.dash.length === 0)).toBe(false);
  });

  it('secretHidden and isSecretBranch: only a branch with a SecretDef, never the main loop', () => {
    const layout = withDrums({ [GROTTO]: {} });
    expect(isSecretBranch(layout, 0)).toBe(false);
    expect(isSecretBranch(layout, TEMPLE)).toBe(false);
    expect(isSecretBranch(layout, GROTTO)).toBe(true);
    expect(isSecretBranch(layout, 42)).toBe(false);
    expect(secretHidden(layout, 0)).toBe(false);
    expect(secretHidden(layout, TEMPLE)).toBe(false);
    expect(secretHidden(layout, GROTTO)).toBe(true);
    expect(secretHidden(layout, GROTTO, [])).toBe(true);
    expect(secretHidden(layout, GROTTO, [GROTTO])).toBe(false);
    expect(secretHidden(layout, GROTTO, ['test-2'])).toBe(false);
    expect(secretHidden(layout, GROTTO, new Set<number | string>(['test-1']))).toBe(true);
  });
});
