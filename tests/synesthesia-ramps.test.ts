/**
 * Every ramp of Synesthesia Rapids must launch a boat, whatever the music is doing.
 *
 * The bar (docs/review/RAMP-REVIEW.md, as in tests/ramps-launch.test.ts): a player at 70 kt or more who drives onto a ramp is
 * airborne for 0.8 s or more, loses at most 15 % of the speed, comes down inside a channel (the main one or the ledge the ramp
 * feeds) and needs no reset, in at least 90 % of such runs on every ramp. A bass ramp is driven at eight moments of its 6.4 s
 * phrase and none of them may be a bad one. The jump secrets behind the ramps stay reachable, and the ramps that have a
 * ceiling on their flight keep the fastest hulls near the headroom the course was built with. A ramp a catastrophe stands
 * up is driven on three states of the sea, and nothing a boat cannot see stands where a flight comes down. The pilot is the
 * one of tests/support/rampRig.ts (a reaction delay, keyboard steering, a heading error and a wobble off the line) in the real
 * simulation on the real waves. The grid is small on purpose; the full audit is tests/ramp-audit.audit.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { BEAT_S, PHRASE_BEATS } from '../src/core/beatClock';
import { FIXED_DT, KT, createTrackSample, type BoatId } from '../src/core/types';
import { createRig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { drivePilot } from '../src/tracks/layouts/ride/routeBuild';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { JUMP_CATCH_CLEAR_M, JUMP_LAND_REACH_M, JUMP_LAND_UNDER_M, TrackSpline, jumpCatch } from '../src/tracks/TrackSpline';
import { RIDE_LANDMARKS } from '../src/tracks/layouts/ride/landmarks';
import { createRampPose } from '../src/tracks/ramps';
import { cornerLimitKt, runRampTrial, type RampResult, type RampTrial } from './support/rampRig';

const TRACK = 'synesthesia';
const MIN_AIR = 0.8;
const MAX_LOSS = 0.15;
const MIN_WORKING = 0.9;
/** A bass ramp: the least share of working runs at any one of the eight moments of the phrase. */
const MIN_WORKING_PER_MOMENT = 0.75;
const NAMES = ['the Ego Lip', 'the organ ramp', 'the heart ramp', 'the fallen pipe', 'the petal'] as const;
const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
/** How far along a jump mouth its ledge is watched, and how far under its floor a hull that was over it has fallen through, m. */
const LEDGE_M = 90;
const THROUGH_M = 2.5;

const works = (r: Run): boolean =>
  r.ownDeck && r.launched && r.airS >= MIN_AIR && r.speedLoss <= MAX_LOSS && r.landInside && !r.needsReset;

/** A run of the rig, with its own check that the flight left from the ramp's deck. */
type Run = RampResult & { ownDeck: boolean };

/**
 * The rig's run, watched tick by tick: `ownDeck` only when a spell in the air that lasts began on this ramp's own deck (past
 * its foot, inside its width, no farther than 40 m past its lip). A hull that left the water or another ramp before the foot
 * and sailed over this one untouched is not a flight of this ramp, whatever else it did.
 */
function drive(t: RampTrial): Run {
  const def = getTrackLayout(TRACK).ramps[t.ramp]!;
  let ticks = 0;
  let began = false;
  let ownDeck = false;
  const r = runRampTrial({
    ...t,
    onTick: (_k, i) => {
      if (!i.air) { ticks = 0; return; }
      if (ticks === 0) began = i.along >= -def.length / 2 + 2 && i.along <= def.length / 2 + 40 && Math.abs(i.across) <= def.width / 2 + 0.5;
      ticks++;
      if (began && ticks >= 6) ownDeck = true;
    },
  });
  return { ...r, ownDeck };
}

function describeRun(r: RampResult & { ownDeck?: boolean }): string {
  const t = r.trial;
  return `${t.speedKt} kt lane ${(t.lane ?? 0).toFixed(1)} head ${t.headingDeg ?? 0} warm ${(t.warmS ?? 0).toFixed(1)}: launched ${r.launched} own deck ${r.ownDeck ?? '-'} ` +
    `air ${r.airS.toFixed(2)} s loss ${(100 * r.speedLoss).toFixed(0)} % branch ${r.landBranch} inside ${r.landInside} reset ${r.needsReset}`;
}

/**
 * The grid of one ramp: speeds the corner before it allows, three lanes, and the moments it is driven at: eight of the
 * phrase for a bass ramp, three states of the sea for a ramp a catastrophe stands up.
 */
function grid(ramp: number): RampTrial[] {
  const def = getTrackLayout(TRACK).ramps[ramp]!;
  const vmax = Math.max(60, Math.floor(cornerLimitKt(TRACK, ramp)));
  const speeds = [...new Set((def.beat ? [70, 100, 135] : [70, 85, 100, 120, 135]).map((kt) => Math.min(kt, vmax)))];
  const moments = def.beat ? Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8)
    : def.catastrophe ? [0, 2.3, 5.2] : [0];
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
      (def.beat ? ', at every moment of the music' : def.catastrophe ? ', on any sea' : ''), () => {
      const trials = grid(ramp);
      const driven = trials.map((t) => drive(t)).filter((r) => !r.missed && r.onDeck);
      expect(driven.length, `runs that got onto the ramp (of ${trials.length})`).toBeGreaterThanOrEqual(Math.ceil(0.8 * trials.length));
      const bad = driven.filter((r) => !works(r));
      expect(1 - bad.length / driven.length, bad.map(describeRun).join('\n')).toBeGreaterThanOrEqual(MIN_WORKING);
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
        const r = drive({ track: TRACK, ramp, speedKt, pilot: 'rival', seed: 1, warmS: 3.2 });
        if (!(r.ownDeck && r.launched && r.airS >= MIN_AIR && !r.needsReset && r.landInside)) bad.push(describeRun(r));
      }
      expect(bad, bad.join('\n')).toEqual([]);
    }, 120_000);
  });
});

describe('a long approach reaches the heart ramp on the water', () => {
  // The water before the whale's mouth used to throw a boat coming from far back over the ramp into nothing: a bank that
  // rolled out late and fast (43 % of the runs from 200 m back left from the ramp's own deck), then a flat shelf with a sharp
  // fall at the jaws (57 % from 250 m back).
  for (const runUp of [70, 130, 200, 220, 250, 280, 300, 400, 600]) {
    it(`from ${runUp} m back, at least 90 % of the runs fly off the ramp's own deck`, () => {
      const runs: Run[] = [];
      for (const speedKt of [75, 95, 115]) {
        for (const lane of [-5, 0, 5]) {
          for (const warmS of [0.4, 2.0, 3.6, 5.2]) runs.push(drive({ track: TRACK, ramp: 2, speedKt, lane, headingDeg: 0, pilot: 'human', seed: 1, warmS, runUp }));
        }
      }
      const reached = runs.filter((r) => !r.missed && r.onDeck);
      // (from far back the rig starts some hulls in the bends behind the belly, and they never come near the ramp at all)
      expect(reached.length, `runs that got to the ramp (of ${runs.length})`).toBeGreaterThanOrEqual(12);
      const bad = reached.filter((r) => !(r.ownDeck && r.airS >= MIN_AIR));
      expect(1 - bad.length / reached.length, bad.map(describeRun).join('\n')).toBeGreaterThanOrEqual(MIN_WORKING);
    }, 240_000);
  }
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

/**
 * A cylinder counts by height only, whatever level of the course the boat is on. The Bell Tower turns right over the tomb
 * corridor: a 24 m column down there reached the upper water in the middle of the channel, where a boat comes down off the
 * organ ramp, and took it from 97 to 40 kt in one tick against nothing the pilot could see.
 */
describe('nothing a boat cannot see stands where a flight comes down', () => {
  /** The farthest the collision pass reaches from a cylinder: the wedge of one squeezed against a wall, m. */
  const REACH_M = 18;
  /** How far under another level's water the top of a cylinder must stay, m. */
  const UNDER_M = 0.5;

  it('no cylinder of a lower water reaches into the water above it', () => {
    const layout = getTrackLayout(TRACK);
    const spline = new TrackSpline(layout.branches);
    const foot = createTrackSample();
    const q = createTrackSample();
    const bad: string[] = [];
    for (const o of layout.obstacles) {
      spline.sampleAt(o.branch, o.s, o.u, foot);
      const x = foot.cx + foot.rx * o.u;
      const z = foot.cz + foot.rz * o.u;
      const top = foot.y + o.height;
      layout.branches.forEach((_, b) => {
        for (const n of spline.samples(b)) {
          if (b === o.branch && Math.abs(n.s - o.s) < 100) continue;
          spline.sampleAt(b, n.s, 0, q);
          if (q.y < foot.y + 3 || q.y > top + UNDER_M) continue;
          if (Math.hypot(q.cx - x, q.cz - z) > q.halfWidth + REACH_M) continue;
          bad.push(`${o.kind} at b${o.branch} s ${o.s}, top ${top.toFixed(1)}, reaches b${b} s ${n.s.toFixed(0)}, water ${q.y.toFixed(1)}`);
          break;
        }
      });
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('a boat low in the water where it comes down off the organ ramp meets no wall in the middle of the channel', () => {
    const rig = createRig({ layout: getTrackLayout(TRACK), boats: ['valkyrie'], waves: TRACK_BY_ID.synesthesia.waves });
    const boat = rig.boats[0]!;
    const q = createTrackSample();
    let walls = 0;
    const off = rig.bus.onAny((e) => { if (e.type === 'collide:wall') walls++; });
    const hits: string[] = [];
    let probes = 0;
    for (let s = 3040; s <= 3120; s += 3) {
      for (const u of [-9, -4.5, 0, 4.5, 9]) {
        boat.frozen = false;
        boat.cursor.branch = 0;
        boat.cursor.s = s;
        boat.cursor.mainS = s;
        rig.sim.resetBoat(boat, 100);
        rig.spline.sampleAt(0, s, u, q);
        // 0.7 m deep, as a hull is just after a long flight
        boat.position.set(q.cx + q.rx * u, q.y - 0.7, q.cz + q.rz * u);
        boat.prevPosition.copy(boat.position);
        walls = 0;
        for (let i = 0; i < Math.round(0.2 / FIXED_DT); i++) rig.sim.step(rig.inputs, FIXED_DT);
        probes++;
        if (walls > 0) hits.push(`s ${s} u ${u}: ${(boat.speed / KT).toFixed(0)} kt left of 100`);
      }
    }
    off();
    expect(probes).toBe(135);
    expect(hits, hits.join('\n')).toEqual([]);
  }, 120_000);

  it('the ledge of the Organ Pipes stands at least 20 m past the lip of the fallen pipe', () => {
    // at 16 m a pilot steering for the ledge met its floor on the way up in one run of ten, and flew under 0.8 s
    const layout = getTrackLayout(TRACK);
    const spline = new TrackSpline(layout.branches);
    const pipe = layout.ramps.find((r) => r.catastrophe === 'the-drop')!;
    const start = spline.sampleAt(RIDE_ROUTE_BRANCH.organ, 0, 0, createTrackSample());
    expect(start.mainS - (pipe.s + pipe.length / 2)).toBeGreaterThanOrEqual(20);
    expect(RIDE_LANDMARKS.rampOrgan.s).toBe(pipe.s);
  });

  it('the organ ramp and the fallen pipe share no water, so a boat lined up on one does not climb the other', () => {
    // while the organ ramp stood in the middle of the channel, a third to three quarters of the pilots steering for the pipe
    // left from the organ ramp's left edge and flew over the pipe untouched
    const layout = getTrackLayout(TRACK);
    const spline = new TrackSpline(layout.branches);
    const pipe = layout.ramps.find((r) => r.catastrophe === 'the-drop')!;
    const organ = layout.ramps.find((r) => r.s === RIDE_LANDMARKS.organRamp.s)!;
    const pose = createRampPose(pipe, spline);
    const at = spline.sampleAt(0, pipe.s, 0, createTrackSample());
    const gaps: number[] = [];
    for (let along = -pipe.length / 2; along <= pipe.length / 2; along += 1) {
      for (const across of [-pipe.width / 2, pipe.width / 2]) {
        const dx = pose.x + pose.fx * along + pose.rx * across - at.cx;
        const dz = pose.z + pose.fz * along + pose.rz * across - at.cz;
        const s = pipe.s + dx * at.tx + dz * at.tz;
        const u = dx * at.rx + dz * at.rz;
        if (s <= organ.s + organ.length / 2) gaps.push(organ.u - organ.width / 2 - u);
      }
    }
    expect(Math.min(Infinity, ...gaps), 'water between the pipe and the organ ramp, m').toBeGreaterThanOrEqual(3);
  });
});

describe('a jump mouth takes a flight from above only (SecretDef.catchFromAbove)', () => {
  it('not from underneath, nor barely over the floor while still gaining on it; first of all when about to land on it', () => {
    // gaining on the floor: nothing under JUMP_CATCH_CLEAR_M is taken, anything higher is scored as usual
    for (const dy of [-2, 0, JUMP_CATCH_CLEAR_M - 0.01]) expect(jumpCatch(dy, 3, 0), `dy ${dy}`).toBe(-1);
    expect(jumpCatch(JUMP_CATCH_CLEAR_M + 0.5, 3, 0)).toBe(0);
    // coming down onto it, inside the width: the ledge takes the hull
    for (const dy of [-JUMP_LAND_UNDER_M, 0.5, JUMP_LAND_REACH_M]) expect(jumpCatch(dy, -3, 0), `dy ${dy}`).toBe(1);
    // beside it, high over it or already well under it: the usual scoring
    expect(jumpCatch(0.5, -3, 2)).toBe(0);
    expect(jumpCatch(JUMP_LAND_REACH_M + 1, -3, 0)).toBe(0);
    expect(jumpCatch(-JUMP_LAND_UNDER_M - 1, -3, 0)).toBe(0);
  });

  const hulls: BoatId[] = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom'];
  for (const ramp of [2, 3, 4]) {
    // a floor that rose past a flying hull used to leave it under the ledge, down on the main water and into a wall
    it(`${NAMES[ramp]}: no slow arrival passes down through the ledge it feeds`, () => {
      const layout = getTrackLayout(TRACK);
      const def = layout.ramps[ramp]!;
      const spline = new TrackSpline(layout.branches);
      const pose = createRampPose(def, spline);
      const route = layout.branches.findIndex((b) => b.secret?.feederRamps?.includes(ramp));
      expect(route).toBeGreaterThan(0);
      const nodes = spline.samples(route).filter((n) => n.s >= 2 && n.s <= LEDGE_M)
        .map((n) => spline.sampleAt(route, n.s, 0, createTrackSample()));
      const floor = createTrackSample();
      const through: string[] = [];
      let flights = 0;
      for (const boat of hulls) {
        for (const speedKt of [70, 85]) {
          for (const lane of [-4, 0, 4]) {
            let above = false;
            let lipTick = -1;
            let fell = false;
            const r = runRampTrial({
              track: TRACK, ramp, boat, speedKt, lane, headingDeg: 0, pilot: 'human', seed: 1, warmS: 3,
              onTick: (k, i) => {
                if (lipTick < 0 && i.along >= def.length / 2) lipTick = k;
                if (lipTick < 0 || k - lipTick > 3 / FIXED_DT) return;
                const x = pose.x + pose.fx * i.along + pose.rx * i.across;
                const z = pose.z + pose.fz * i.along + pose.rz * i.across;
                let near = nodes[0]!;
                let best = Infinity;
                for (const n of nodes) {
                  const d = Math.hypot(x - n.cx, z - n.cz);
                  if (d < best) { best = d; near = n; }
                }
                const across = (x - near.cx) * near.rx + (z - near.cz) * near.rz;
                const along = Math.abs((x - near.cx) * near.tx + (z - near.cz) * near.tz);
                if (Math.abs(across) > near.halfWidth - 1 || along > 3) { above = false; return; }
                const rel = i.y - spline.sampleAt(route, near.s, across, floor).y;
                if (rel > 0) above = true;
                else if (above && rel < -THROUGH_M) fell = true;
              },
            });
            if (r.missed || !r.launched) continue;
            flights++;
            if (fell) through.push(`${boat} ${speedKt} kt lane ${lane}`);
          }
        }
      }
      expect(flights).toBeGreaterThanOrEqual(36);
      expect(through, through.join('; ')).toEqual([]);
    }, 240_000);
  }
});

describe('what was changed for these ramps is theirs alone', () => {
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
