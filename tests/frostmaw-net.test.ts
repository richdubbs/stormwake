/**
 * Frostmaw Fjord: the hidden routes on the real plumbing (the frostmaw-secrets part of the "more tracks" job).
 *
 *  1. DISCOVERY. The simulation's `secret` event, the callout "SECRET FOUND n/5  NAME", and the saved finds under `secrets.frostmaw`
 *     (core/SettingsStore.ts) work on the real layout's five routes, once per profile, and a reload remembers them. The Calving Flank
 *     announces nothing before the lap-2 calving has landed.
 *  2. THE MINIMAP hides every route until it is found (ui/hud/partsBMapDraw.ts): no line, no ring bead; a found route is drawn dashed.
 *  3. ONLINE ALLOWANCES derive from the layout (net/room/trackFacts.ts, net/room/checks.ts): the layout breaks none of the rules the
 *     allowances are derived under, the longest chain of skips a lap allows is measured and fits, an honest scripted lap that takes it
 *     is accepted (the finish stands), a +300 m jump is refused wherever the boat is.
 *  4. RIVALS. A full 12-boat, 3-lap AI race never puts a boat on a hidden route (`ai: 'never'`).
 *
 * Invariants only: no snapshots, no exact traces.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus, type GameEvent, type GameEventType } from '../src/core/EventBus';
import { SECRET_TOTALS, SettingsStore, type StorageLike } from '../src/core/SettingsStore';
import { FIXED_DT, createTrackSample, type TrackLayout } from '../src/core/types';
import { createRig, FLAT_WAVES } from '../src/physics/testing';
import { createFrostmawLayout } from '../src/tracks/layouts/frostmaw';
import { SECRET_COUNT } from '../src/tracks/layouts/frostmaw/meta';
import { FROST_ROUTE_BRANCH, FROST_ROUTE_DEFS } from '../src/tracks/layouts/frostmaw/routes';
import { SECRET_FACTS } from '../src/tracks/layouts/frostmaw/secrets';
import { TrackSpline } from '../src/tracks/TrackSpline';
import {
  DEFAULT_ALLOWANCE, MOVE, SlotTracker, judgeFinish, type Allowance, type StateFault,
} from '../src/net/room/checks';
import {
  HONEST_SPEED, PACE_SLACK_MAX, SKIP_RULE, deriveAllowance, routeChains, trackFactsFromLayout, type RouteFacts,
} from '../src/net/room/trackFacts';
import { plateX, plateY } from '../src/ui/hud/partsBLogic';
import { MAP_SECRET, drawStaticMap, fitCourse, secretHidden } from '../src/ui/hud/partsBMapDraw';
import {
  bindSecretDiscovery, foundCount, litPetals, secretFoundText, secretInfos, secretOfBranch, secretTotal,
} from '../src/ui/hud/partsALogic';
import { aiRaceSummary, expectCleanRace, runAiRace } from './support/aiRace';
import { stateRecord } from './net.room.harness';

const layout: TrackLayout = createFrostmawLayout();
const KEY = 'stormwake.save.v1';

interface Disk extends StorageLike { written: string | null }
function disk(raw: string | null = null): Disk {
  const d: Disk = { written: raw, getItem: (k) => (k === KEY ? d.written : null), setItem: (_k, v) => { d.written = v; } };
  return d;
}
const record = (bus: EventBus, type: GameEventType): GameEvent[] => {
  const out: GameEvent[] = [];
  bus.on(type, (e) => out.push({ ...e }));
  return out;
};

// ───────────────────────────── 1. discovery ─────────────────────────────

describe('frostmaw: finding the hidden routes (real plumbing)', () => {
  it('the layout, the save table and the facts agree: five finds, petals 0 to 4, stable ids', () => {
    expect(SECRET_COUNT).toBe(5);
    expect(layout.secretCount).toBe(SECRET_COUNT);
    expect(SECRET_TOTALS.frostmaw).toBe(SECRET_COUNT);
    expect(secretTotal(layout)).toBe(5);
    const infos = secretInfos(layout);
    expect(infos.map((i) => i.petal)).toEqual([0, 1, 2, 3, 4]);
    expect(infos.map((i) => i.id)).toEqual(FROST_ROUTE_DEFS.map((d) => d.secretId));
    expect(infos.map((i) => i.id)).toEqual(SECRET_FACTS.map((f) => f.id));
    expect(secretOfBranch(layout, 0)).toBeNull();
    for (const d of FROST_ROUTE_DEFS) expect(secretOfBranch(layout, FROST_ROUTE_BRANCH[d.key])).toMatchObject({ id: d.secretId, name: d.name, petal: d.petal });
    expect(litPetals(layout, ['lock-cut', 'calving-flank', 'nope'])).toEqual([0, 1]);
    expect(foundCount(layout, ['lock-cut', 'nope'])).toBe(1);
  });

  /** A boat parked on route `branch` 40 m in (after the lap-2 calving when `after`), 0.9 s of simulation. */
  function park(branch: number, after: boolean): { callouts: GameEvent[]; settings: SettingsStore; d: Disk; secrets: GameEvent[] } {
    const rig = createRig({ layout: createFrostmawLayout(), boats: ['valkyrie'], waves: FLAT_WAVES });
    const d = disk();
    const settings = new SettingsStore(d);
    const callouts = record(rig.bus, 'callout');
    const secrets = record(rig.bus, 'secret');
    bindSecretDiscovery(rig.bus, settings, () => rig.layout);
    if (after) {
      const c = rig.layout.catastrophes[0]!;
      rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
      for (let t = 0; t < 120 * 14 && rig.sim.world.catastrophes[0]!.phase !== 2; t++) rig.run(1);
    }
    const b = rig.boats[0]!;
    const q = rig.spline.sampleAt(branch, 40, 0, createTrackSample());
    b.position.set(q.cx, q.y + 0.15, q.cz);
    b.prevPosition.copy(b.position);
    b.cursor.branch = branch;
    b.cursor.s = 40;
    b.cursor.mainS = q.mainS;
    b.frozen = false;
    rig.run(Math.round(0.9 / FIXED_DT));
    return { callouts, settings, d, secrets };
  }

  for (const def of FROST_ROUTE_DEFS) {
    it(`${def.name}: a boat on it is announced once, saved under secrets.frostmaw, and a reload remembers it`, () => {
      const r = park(FROST_ROUTE_BRANCH[def.key], def.hiding === 'event');
      expect(r.secrets.length, 'secret events').toBeGreaterThanOrEqual(1);
      // (a name that is too long for the callout loses its leading "THE": the vault's does)
      expect(r.callouts.map((c) => c.text)).toEqual([secretFoundText(1, 5, def.name.toUpperCase())]);
      expect(r.callouts[0]!.text).toContain(def.name.toUpperCase().replace(/^THE /, ''));
      expect(r.settings.secretsFound('frostmaw')).toEqual([def.secretId]);
      const save = JSON.parse(r.d.written ?? 'null') as { secrets: Record<string, string[]> };
      expect(save.secrets.frostmaw).toEqual([def.secretId]);
      expect(new SettingsStore(disk(r.d.written)).secretsFound('frostmaw')).toEqual([def.secretId]);
      expect(new SettingsStore(disk(r.d.written)).secretsFound('solaris')).toEqual([]);
    });
  }

  it('a route that has not opened yet announces nothing: the Calving Flank before the lap-2 calving', () => {
    const r = park(FROST_ROUTE_BRANCH.flank, false);
    expect(r.callouts).toEqual([]);
    expect(r.settings.secretsFound('frostmaw')).toEqual([]);
  });
});

// ───────────────────────────── 2. the minimap ─────────────────────────────

class FakePath {
  readonly pts: Array<[number, number]> = [];
  moveTo(x: number, y: number): void { this.pts.push([x, y]); }
  lineTo(x: number, y: number): void { this.pts.push([x, y]); }
  closePath(): void {}
}
interface Stroke { path: FakePath | null; style: string; width: number; dash: number[] }

function recorder(): { g: CanvasRenderingContext2D; strokes: Stroke[] } {
  const strokes: Stroke[] = [];
  let dash: number[] = [];
  const state: Record<string | symbol, unknown> = { strokeStyle: '', fillStyle: '', lineWidth: 1 };
  const gradient = { addColorStop: (): void => undefined };
  const g = new Proxy(state, {
    get(t, key) {
      if (key === 'setLineDash') return (d: number[]): void => { dash = [...d]; };
      if (key === 'stroke') return (p?: FakePath): void => { strokes.push({ path: p ?? null, style: String(t.strokeStyle), width: Number(t.lineWidth), dash }); };
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return key in t ? t[key] : (): void => undefined;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { g, strokes };
}

describe('frostmaw: the minimap hides every hidden route until it is found', () => {
  beforeAll(() => { vi.stubGlobal('Path2D', FakePath); });
  afterAll(() => { vi.unstubAllGlobals(); });

  const spline = new TrackSpline(layout.branches);
  function draw(found?: Parameters<typeof drawStaticMap>[2]['found']) {
    const fit = fitCourse(spline, 196, 196, 15);
    const rec = recorder();
    drawStaticMap(rec.g, 1, { spline, layout, mode: 'arcade', fit, width: 196, height: 196, dead: null, ...(found !== undefined ? { found } : {}) });
    const of = (b: number): Stroke[] => {
      const n0 = spline.samples(b)[0]!;
      const x = plateX(fit, n0.x);
      const y = plateY(fit, n0.z);
      return rec.strokes.filter((s) => s.path && Math.abs(s.path.pts[0]![0] - x) < 1e-6 && Math.abs(s.path.pts[0]![1] - y) < 1e-6);
    };
    return { rec, of };
  }
  const BRANCHES = FROST_ROUTE_DEFS.map((d) => FROST_ROUTE_BRANCH[d.key]);

  it('every route is hidden with nothing found, by index or by id, and the main loop never is', () => {
    expect(secretHidden(layout, 0)).toBe(false);
    for (const b of BRANCHES) {
      expect(secretHidden(layout, b), `branch ${b}`).toBe(true);
      expect(secretHidden(layout, b, []), `branch ${b}`).toBe(true);
      expect(secretHidden(layout, b, [b]), `branch ${b} by index`).toBe(false);
    }
    for (const d of FROST_ROUTE_DEFS) {
      const b = FROST_ROUTE_BRANCH[d.key];
      expect(secretHidden(layout, b, [d.secretId]), `${d.secretId} by id`).toBe(false);
      for (const other of BRANCHES) if (other !== b) expect(secretHidden(layout, other, [d.secretId])).toBe(true);
    }
  });

  it('draws no line of a route before it is found', () => {
    for (const found of [undefined, null, [], new Set<number | string>(), ['no-such-secret', 99]]) {
      const { of } = draw(found);
      for (const b of BRANCHES) expect(of(b), `branch ${b}`).toEqual([]);
      expect(of(0).length).toBeGreaterThan(0);
    }
  });

  it('draws a found route dashed, in its own colour, and the others still not', () => {
    for (const d of FROST_ROUTE_DEFS) {
      const b = FROST_ROUTE_BRANCH[d.key];
      const { of } = draw([d.secretId]);
      const own = of(b);
      expect(own.length, d.secretId).toBeGreaterThan(0);
      expect(own.some((s) => s.style === MAP_SECRET && s.dash.length > 0), `${d.secretId} dashed`).toBe(true);
      for (const other of BRANCHES) if (other !== b) expect(of(other), `${d.secretId} found, branch ${other}`).toEqual([]);
    }
  });

  it('keeps every ring that stands on a hidden route off the map until the route is found', () => {
    const onRoutes = layout.rings.filter((r) => BRANCHES.includes(r.branch));
    expect(onRoutes.length).toBe(5); // one ring on every route
    for (const r of onRoutes) expect(secretHidden(layout, r.branch, [])).toBe(true);
  });
});

// ───────────────────────────── 3. online allowances ─────────────────────────────

const facts = trackFactsFromLayout(layout);
const routes = facts.routes!;
const LAP = facts.mainLength;
const BRANCH_COUNT = facts.branchCount;

interface Piece { t0: number; t1: number; x0: number; x1: number; d0: number; d1: number; branch: number }
interface Script { readonly pieces: Piece[]; readonly lapTimes: number[]; readonly end: number }

/** One boat's race as pieces of constant speed: the main loop at `vMain`, each route taken at `vRoute`, credited what it credits. */
function script(opts: { laps: number; take(lap: number): readonly number[]; vMain: number; vRoute: number; start?: number }): Script {
  const pieces: Piece[] = [];
  const lapTimes: number[] = [];
  const start = opts.start ?? 0;
  let t = 0, x = 0, d = start, lapStart = 0;
  const push = (credit: number, drive: number, speed: number, branch: number): void => {
    if (!(credit > 0) && !(drive > 0)) return;
    const dt = drive / speed;
    pieces.push({ t0: t, t1: t + dt, x0: x, x1: x + drive, d0: d, d1: d + credit, branch });
    t += dt; x += drive; d += credit;
  };
  for (let lap = 1; lap <= opts.laps; lap++) {
    const base = (lap - 1) * LAP;
    const taken = [...opts.take(lap)].map((b) => routes.find((r) => r.branch === b)!);
    let at = lap === 1 ? start : 0;
    for (const r of taken) {
      if (r.entryS < at) continue;
      if (r.entryS > at) push(r.entryS - at, r.entryS - at, opts.vMain, 0);
      push(r.claim, r.drive, opts.vRoute, r.branch);
      at = r.exitS;
    }
    if (LAP > at) push(LAP - at, LAP - at, opts.vMain, 0);
    expect(d).toBeCloseTo(base + LAP, 6);
    lapTimes.push(t - lapStart);
    lapStart = t;
  }
  return { pieces, lapTimes, end: t };
}

interface Run { fault: string | null; tracker: SlotTracker }
function drive(tracker: SlotTracker, s: Script, every = 4, stopAt = Infinity): Run {
  const o = tracker.history.latest();
  let piece = 0;
  for (let tick = 480 + every; ; tick += every) {
    const seconds = (tick - 480) / 120;
    if (seconds >= s.end || seconds > stopAt) break;
    while (s.pieces[piece]!.t1 < seconds) piece++;
    const p = s.pieces[piece]!;
    const f = (seconds - p.t0) / (p.t1 - p.t0);
    const fault: StateFault | null = tracker.accept(
      stateRecord({ raceId: 1, tick, x: o.x + p.x0 + (p.x1 - p.x0) * f, y: o.y, z: o.z, distance: p.d0 + (p.d1 - p.d0) * f, branch: p.branch }),
      tick, BRANCH_COUNT,
    );
    if (fault !== null) return { fault: `${fault} at ${seconds.toFixed(2)} s, distance ${(p.d0 + (p.d1 - p.d0) * f).toFixed(0)}`, tracker };
  }
  return { fault: null, tracker };
}
const finishOf = (run: Run, s: Script, laps: number) =>
  judgeFinish(run.tracker, { time: s.end, best: Math.min(...s.lapTimes), raceNow: s.end + 0.05, deadline: 0, laps, lapLength: LAP });
const skipOf = (chain: readonly number[]): number => chain.reduce((sum, b) => sum + routes.find((r) => r.branch === b)!.skip, 0);

describe('frostmaw: the online allowances derived from the five routes', () => {
  const grid = facts.gridStart(0);
  const derived = deriveAllowance(routes, LAP);
  const allowance: Allowance | undefined = grid.allowance;

  it('knows five routes, all hidden, and the layout breaks none of the rules the allowances are derived under', () => {
    expect(routes.length).toBe(5);
    expect(routes.every((r) => r.secret)).toBe(true);
    expect(facts.allowanceIssues).toEqual([]);
    for (const r of routes) {
      expect(r.skip, `${r.name} skip`).toBeLessThanOrEqual(SKIP_RULE.base + SKIP_RULE.perDrive * r.drive);
      expect(r.claim / r.drive, `${r.name} claim per metre`).toBeLessThanOrEqual(SKIP_RULE.ratio);
      expect(r.claim, `${r.name} claim`).toBeGreaterThanOrEqual(100);
      expect(r.claim, `${r.name} claim`).toBeLessThanOrEqual(1500);
    }
    expect(routes.find((r) => r.name === 'The Calving Flank')!.opensLap).toBe(2);
    expect(routes.filter((r) => r.opensLap !== 1).length).toBe(1);
  });

  it('measures the longest chain of skips a lap allows: it fits the widest allowance the checks will give', () => {
    const chains = routeChains(routes, LAP, 3);
    expect(chains.length).toBeGreaterThan(5);
    const best = chains.reduce((a, c) => (skipOf(c) > skipOf(a) ? c : a));
    // the longest chain is the sum of every route that is a shortcut (the five routes lie far apart in the lap)
    const shortcuts = routes.filter((r) => r.skip > 0).map((r) => r.branch).sort();
    expect([...best].sort()).toEqual(shortcuts);
    expect(derived.lapSkip).toBeCloseTo(skipOf(best), 6);
    expect(derived.lapSkip).toBeLessThanOrEqual(PACE_SLACK_MAX);
    expect(derived.chainPeak).toBeLessThanOrEqual(derived.allowance.paceSlack);
    expect(allowance!.lapSkip).toBeCloseTo(derived.lapSkip, 6);
    expect(allowance!.paceSlack).toBeGreaterThanOrEqual(DEFAULT_ALLOWANCE.paceSlack);
    // no chain is refused by the pace limit at 140 m/s (272 kt), well past the fastest hull's Overdrive
    const fast = deriveAllowance(routes, LAP, 140);
    expect(fast.chainPeak).toBeLessThanOrEqual(derived.allowance.paceSlack);
    for (const r of routes) expect((140 * r.claim) / r.drive, r.name).toBeLessThanOrEqual(MOVE.distanceRate);
  });

  it('keeps every route clear of the start and the finish: it opens after 150 m and ends at least 250 m before the lap closes', () => {
    for (const r of routes) {
      expect(LAP - r.exitS, `${r.name} exit ${r.exitS.toFixed(0)} of ${LAP.toFixed(0)}`).toBeGreaterThanOrEqual(250);
      expect(r.entryS, `${r.name} entry`).toBeGreaterThanOrEqual(150);
    }
  });

  it('accepts honest scripted runs over every chain of routes a lap allows, at three speeds: nothing is refused, the finish stands', () => {
    let runs = 0;
    for (const chain of routeChains(routes, LAP, 3)) {
      for (const [vMain, vRoute] of [[70, 100], [100, HONEST_SPEED], [110, 140]] as const) {
        const s = script({ laps: 3, take: (lap) => (lap === 3 ? chain : []), vMain, vRoute, start: grid.distance });
        const run = drive(new SlotTracker(grid), s, 4);
        expect(run.fault, `chain ${chain.join('>')} at ${vMain}/${vRoute} m/s`).toBeNull();
        expect(finishOf(run, s, 3), `finish of chain ${chain.join('>')} at ${vMain}/${vRoute} m/s`).toBeNull();
        runs++;
      }
    }
    expect(runs).toBeGreaterThan(15);
  });

  it('takes the best chain on every lap it exists in (the flank route only from lap 2), at 60 Hz and 30 Hz', () => {
    const best = routeChains(routes, LAP, 3).reduce((a, c) => (skipOf(c) > skipOf(a) ? c : a));
    for (const every of [2, 4]) {
      const s = script({
        laps: 3, vMain: 100, vRoute: HONEST_SPEED, start: grid.distance,
        take: (lap) => best.filter((b) => routes.find((r) => r.branch === b)!.opensLap <= lap),
      });
      const run = drive(new SlotTracker(grid), s, every);
      expect(run.fault, `every ${every}`).toBeNull();
      expect(finishOf(run, s, 3), `finish every ${every}`).toBeNull();
    }
  });

  it('refuses a dishonest +300 m jump, in one record or in a quarter of a second, wherever the boat is (main loop and inside a route)', () => {
    const where = [
      { name: 'on the grid straight', lap: 1, at: 80, take: [] as number[] },
      { name: 'in the middle of the lap', lap: 2, at: 2600, take: [] },
      { name: 'on the last bends', lap: 3, at: 4400, take: [] },
      ...routes.map((r) => ({
        name: `half way through ${r.name}`, lap: Math.max(2, r.opensLap), at: r.entryS + r.claim / 2, take: [r.branch],
      })),
    ];
    for (const spot of where) {
      for (const records of [1, 8]) {
        const s = script({
          laps: 3, take: (lap) => (lap === spot.lap ? spot.take : []), vMain: 100, vRoute: HONEST_SPEED, start: grid.distance,
        });
        const target = (spot.lap - 1) * LAP + spot.at;
        const reach = s.pieces.find((p) => p.d1 >= target)!;
        const stopAt = reach.t0 + ((target - reach.d0) / (reach.d1 - reach.d0)) * (reach.t1 - reach.t0);
        const tracker = new SlotTracker(grid);
        expect(drive(tracker, s, 4, stopAt).fault, spot.name).toBeNull();
        const last = tracker.history.latest();
        let fault: StateFault | null = null;
        for (let k = 1; k <= records && fault === null; k++) {
          const tick = last.tick + k * 2;
          fault = tracker.accept(
            stateRecord({
              raceId: 1, tick, x: last.x + (100 * (2 * k)) / 120, y: last.y, z: last.z,
              distance: last.distance + (100 * 2 * k) / 120 + (300 * k) / records, branch: reach.branch,
            }),
            tick, BRANCH_COUNT,
          );
        }
        expect(fault, `${spot.name}, ${records} record(s)`).toBe('distance');
      }
    }
  });

  it('refuses a chain the layout does not have: the same route taken twice in a row with no road between', () => {
    const r = routes[0] as RouteFacts;
    const s = script({ laps: 3, take: (lap) => (lap === 3 ? [r.branch] : []), vMain: 100, vRoute: HONEST_SPEED, start: grid.distance });
    const run = drive(new SlotTracker(grid), s, 4);
    expect(run.fault).toBeNull();
    const last = run.tracker.history.latest();
    // right after the route's exit the boat claims the whole route again at once
    const fault = run.tracker.accept(
      stateRecord({ raceId: 1, tick: last.tick + 2, x: last.x + 1.7, y: last.y, z: last.z, distance: last.distance + 1.7 + r.skip + 300 }),
      last.tick + 2, BRANCH_COUNT,
    );
    expect(fault).toBe('distance');
  });
});

// ───────────────────────────── 4. rivals ─────────────────────────────

describe('frostmaw: rivals never take a hidden route', () => {
  it('a full 12-boat, 3-lap AI race (seed 4) finishes clean with nobody on a route', () => {
    const r = runAiRace(createFrostmawLayout(), { seed: 4 });
    // eslint-disable-next-line no-console
    console.log(aiRaceSummary(r, 'secrets'));
    expectCleanRace(r);
    expect(r.secretBranch, 'rivals never take a hidden route').toEqual([]);
  }, 600_000);
});
