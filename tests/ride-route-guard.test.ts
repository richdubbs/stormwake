/**
 * Where a cursor may move ONTO a hidden route (TrackSpline.routeGuard, mirrored by TrackProjector). Found when the stages
 * of the ride were put together: the last 80 m of a route run level with, and inside, the road it rejoins, and its mouth
 * starts beside the wall it leaves through. A boat that flew over the half-pipe or scraped a wall there had its cursor
 * taken by the route, which announced a find nobody made and, for a rival, put it on a road that is not its to take
 * (26 to 35 boat-laps on secrets in a 12-boat race). The rules:
 *   - a cursor moves onto a hidden route from the main loop only by the route's mouth (its first 40 %), never by its tail;
 *   - a rival (AI) hull never moves onto one (a secret that says ai 'hunter' excepted, built and off);
 *   - a route off a route (the Pearl) is entered from its parent only, and a child hands back to its parent anywhere;
 *   - two routes meet only through the main loop;
 *   - a course without hidden routes is not touched (the guard is off).
 */
import { describe, expect, it } from 'vitest';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, createBoatInput, createTrackCursor, createTrackSample, type BoatInput, type TrackCursor, type TrackSample,
} from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { TrackProjector } from '../src/physics/TrackProjector';
import { RouteGuard, ROUTE_MOUTH_SHARE, TrackSpline } from '../src/tracks/TrackSpline';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { RIDE_ROUTE_BRANCH as B } from '../src/tracks/layouts/ride/routes';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';

const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const projector = new TrackProjector(spline);

interface Where { x: number; y: number; z: number }

/** A point on branch `branch` at distance `s`, `u` off its centre line, `lift` m above its water. */
function at(branch: number, s: number, u = 0, lift = 0.4): Where {
  const q = spline.sampleAt(branch, s, u, createTrackSample());
  return { x: q.cx + q.rx * u, y: q.y + lift, z: q.cz + q.rz * u };
}

function cursorOn(branch: number, s: number): TrackCursor {
  const c = createTrackCursor();
  c.branch = branch;
  c.s = s;
  c.mainS = spline.mainSAt(branch, s);
  return c;
}

/** Which branch a hull at `w` ends up on, asked of the spline and the projector (they must agree). */
function branchOf(w: Where, from: TrackCursor, rival: boolean): number {
  const q1: TrackSample = createTrackSample();
  const q2: TrackSample = createTrackSample();
  const c1 = { ...from };
  const c2 = { ...from };
  spline.project(w.x, w.y, w.z, c1, q1, rival);
  projector.project(w.x, w.y, w.z, c2, q2, rival);
  expect(c2.branch, 'the projector agrees with the spline').toBe(c1.branch);
  expect(c2.s).toBeCloseTo(c1.s, 6);
  return c1.branch;
}

describe('RouteGuard', () => {
  it('is on for the ride and off for the two courses without hidden routes', () => {
    expect(spline.routeGuard.active).toBe(true);
    for (const id of ['solaris', 'ironvale'] as const) {
      expect(new TrackSpline(getTrackLayout(id).branches).routeGuard.active, id).toBe(false);
    }
  });

  it('refuses by rule: tail, rival, route off a route, route to route', () => {
    const g = spline.routeGuard;
    const len = (b: number): number => spline.length(b);
    const mouth = (b: number): number => len(b) * ROUTE_MOUTH_SHARE;
    // from the main loop: the mouth yes, the tail no
    expect(g.refuses(B.rabbit, mouth(B.rabbit) - 1, 0, false)).toBe(false);
    expect(g.refuses(B.rabbit, mouth(B.rabbit) + 1, 0, false)).toBe(true);
    // a rival never, a human always at the mouth
    expect(g.refuses(B.rabbit, 20, 0, true)).toBe(true);
    expect(g.refuses(B.rabbit, 20, 0, false)).toBe(false);
    // the main loop and a route you are already on are never refused
    expect(g.refuses(0, 1000, B.rabbit, false)).toBe(false);
    expect(g.refuses(B.rabbit, 400, B.rabbit, true)).toBe(false);
    // the Pearl: from its parent (the Heart Chamber) only, and it hands back to the parent anywhere
    expect(g.refuses(B.pearl, 10, B.heart, false)).toBe(false);
    expect(g.refuses(B.pearl, 10, 0, false)).toBe(true);
    expect(g.refuses(B.heart, len(B.heart) * 0.9, B.pearl, false)).toBe(false);
    // two routes meet through the main loop only
    expect(g.refuses(B.grotto, 10, B.rabbit, false)).toBe(true);
  });

  it('keeps the cursor on the main loop where a route merges back into it (the tail), whatever the hull does', () => {
    let flipsWithoutGuard = 0;
    for (const [name, route] of [['A', B.rabbit], ['B', B.grotto], ['C', B.eye], ['D', B.underside], ['G', B.mirror]] as const) {
      const len = spline.length(route);
      for (const back of [70, 50, 30, 12]) {
        for (const u of [-8, -4, 0, 4, 8]) {
          for (const lift of [0.4, 2, 4, 6]) {
            const w = at(route, len - back, u, lift);
            const mainS = spline.mainSAt(route, len - back);
            // coming from the main loop it never takes the route's cursor, for a person or a rival
            for (const rival of [false, true]) {
              expect(branchOf(w, cursorOn(0, mainS - 4), rival), `${name} tail at -${back} m u ${u} +${lift} m, rival ${rival}`).toBe(0);
            }
            // a boat already on the route stays on it until it drives off, and the guard has no say in that
            const c = cursorOn(route, len - back - 4);
            spline.project(w.x, w.y, w.z, c, createTrackSample());
            expect(c.branch === route || c.branch === 0, `${name} tail, already on the route`).toBe(true);
            // without the guard (a stateless query is the nearest water) the point is on the route's tail, so the test
            // would have caught the flip: count the points where the unguarded scoring would have taken the route
            if (spline.project(w.x, w.y, w.z, null, createTrackSample()).branch === route) flipsWithoutGuard++;
          }
        }
      }
    }
    expect(flipsWithoutGuard, 'the points tried do lie on the tails of the routes').toBeGreaterThan(50);
  });

  it('lets a person out through the mouth onto the route and never a rival', () => {
    // 70 m in, well past the wall: the route's own water and nothing of the main loop's
    for (const [name, route] of [['A', B.rabbit], ['B', B.grotto], ['G', B.mirror]] as const) {
      const w = at(route, 70, 0, 0.2);
      const mainS = spline.mainSAt(route, 70);
      expect(branchOf(w, cursorOn(0, mainS - 5), false), `${name}: a person`).toBe(route);
      expect(branchOf(w, cursorOn(0, mainS - 5), true), `${name}: a rival`).toBe(0);
    }
  });

  it('hands the Pearl back to the Heart Chamber and never gives it to the main loop', () => {
    const pearl = B.pearl;
    const mid = spline.length(pearl) * 0.5;
    const w = at(pearl, mid, 0, 0.3);
    expect(branchOf(w, cursorOn(B.heart, 30), false), 'from the Heart Chamber').toBe(pearl);
    expect(branchOf(w, cursorOn(0, spline.mainSAt(pearl, mid)), false), 'from the main loop').not.toBe(pearl);
  });

  it('refuses nothing without a cursor (a stateless query, the first placement on the grid)', () => {
    const w = at(B.rabbit, 300, 0, 0.2);
    expect(spline.project(w.x, w.y, w.z, null, createTrackSample()).branch).toBe(B.rabbit);
    const c = createTrackCursor();
    expect(spline.project(w.x, w.y, w.z, c, createTrackSample(), true).branch, 'cursor unknown, even for a rival').toBe(B.rabbit);
  });

  it('is a plain object of data: a spline of a course without secrets builds an inactive guard', () => {
    const guard = new RouteGuard(getTrackLayout('solaris').branches, () => 1000);
    expect(guard.active).toBe(false);
    expect(guard.refuses(1, 5, 0, true)).toBe(false);
  });
});

describe('a person-flagged boat that an AI drives round the lap', () => {
  // The boat is flagged as a person, so the doorways are open to it (a rival meets an ordinary wall there). An AI line scrapes the
  // outside wall of a bend now and then, and where that wall has a doorway the hull leaves through it: that is the doorway working,
  // and whether a given lap does it depends on the exact trajectory (it differs from one platform's floating point to the next:
  // the Mirror World doorway on seed 11 here, the Rabbit Hole on seeds 1 and 2, neither on the 13 others tried). So the lap does not
  // assert that no hull ever finds a route. It asserts what the guard is for: no rival ever has its cursor on a hidden route, and
  // the person-flagged hull's cursor is taken onto a route only through that route's own doorway, never by a tail, a merge or a
  // flight over the wall, and every find announced is one of those.
  it('never puts a rival on a hidden route, and puts this boat there only through a doorway, on a full lap in a field of twelve', () => {
    const water = new WaterField(spline, TRACK_BY_ID.synesthesia.waves);
    const bus = new EventBus();
    const base = defaultRaceConfig('synesthesia', 'arcade', 'valkyrie', 0);
    const config = { ...base, opponents: 11, checkpointTimer: false, laps: 1, seed: 11 };
    const session = createRaceSession(config, { layout, spline, water, bus }) as RaceSession;
    const driver = createAIDirector({ sim: session.sim, layout, spline });
    driver.addRacer(session.player, 'apexCarver', 4242); // isPlayer stays true: this boat meets the projector as a person does
    const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
    const finds: { boat: number; branch: number }[] = [];
    bus.on('secret', (e) => finds.push({ boat: e.boat, branch: e.other }));
    session.begin();
    const info = { progress: session.progress, playerId: 0, racing: false, lapCount: 1, time: 0 };
    let rivalTicksOnRoute = 0;
    const throughDoorway: number[] = [];
    const elsewhere: string[] = [];
    const prevBranch = new Array<number>(12).fill(0);
    const prevMainS = new Array<number>(12).fill(0);
    for (let tick = 0; tick < 200 / FIXED_DT && !session.progress[0]!.finished; tick++) {
      info.racing = session.phase === 'racing';
      info.time = session.sim.time;
      driver.update(inputs, FIXED_DT, info);
      session.fixedStep(inputs[0]!, FIXED_DT);
      session.sim.boats.forEach((b, i) => {
        if (i > 0 && b.cursor.branch > 0) rivalTicksOnRoute++;
        if (i === 0 && prevBranch[0] === 0 && b.cursor.branch > 0) {
          // taken onto a route from the main loop: through that route's doorway window, or not?
          const route = b.cursor.branch;
          const door = layout.branches[route]!.doorway;
          const from = prevMainS[0]!;
          if (door && from >= door.s0 - 3 && from <= door.s1 + 3) throughDoorway.push(route);
          else elsewhere.push(`branch ${route} from main s ${from.toFixed(0)}`);
        }
        prevBranch[i] = b.cursor.branch;
        if (b.cursor.branch === 0) prevMainS[i] = b.cursor.mainS;
      });
    }
    driver.dispose();
    session.dispose();
    expect(session.progress[0]!.finished, 'the lap was driven').toBe(true);
    expect(rivalTicksOnRoute, 'ticks any rival had its cursor on a hidden route').toBe(0);
    expect(elsewhere, 'a route taken by something other than its doorway').toEqual([]);
    for (const f of finds) {
      expect(f.boat, 'only the person-flagged boat can find anything').toBe(0);
      expect(throughDoorway, `find on branch ${f.branch} came through its doorway`).toContain(f.branch);
    }
  }, 240_000);
});
