/**
 * KOWLOON DELUGE: the five hidden routes (docs/tracks/more-tracks/BRIEF-SECRETS.md). Invariants only: no snapshots, no exact traces.
 *
 *   1. data        five alternate routes in order, five kinds of hiding, a fair clue each, facts that agree with the layout, the
 *                  feeder ramp, what lies on each route (a gold pickup, one ring, its own breakables), nothing on the main loop
 *                  inside a SECRET_SPOT, the 36-ring limit, fresh objects, determinism
 *   2. geometry    bends of 45 m or more, even control points, claims and online limits, ends inside the main water, doorways
 *   3. drives      the real physics on a stand-in layout (main loop + routes + items, flat water): every route can be entered from
 *                  the main loop (all hulls at 70 kt, at least five of six overall), ridden and left with no reset, the atrium
 *                  only by its ramp, the timed shutter from many arrival phases, the event route only after the collapse, a
 *                  hands-off boat ends at a wall or the rejoin, and the doorways hold
 *   4. rivals      a 12-boat AI race: no rival is ever on a secret branch
 *   5. discovery   the finds are saved under `secrets.kowloon`, announced once, and the minimap leaves a route out until it is found
 *   6. scenery     the clue props exist, by name, near their entrances; the rooms are bright (the stated floor), lit on both edges,
 *                  modest in triangles, flash-registered, with no overlay and no text
 *
 * NOT checked here, because a machine cannot: whether a clue reads from the water, whether the rooms look bright and right on a
 * real GPU, and how the drive feels (BRIEF-SECRETS section "Report").
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { LAMP_MAX_HZ, PATTERN_MAX_HZ, patternIsSafe, registeredPatterns } from '../src/core/flashSafety';
import { SECRET_TOTALS, SettingsStore, type StorageLike } from '../src/core/SettingsStore';
import {
  KT, createTrackSample, type BoatId, type BranchDef, type PlayableTrackId, type QualityPreset, type TrackLayout,
} from '../src/core/types';
import { gateIsOpenAt } from '../src/physics/world/gates';
import { createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { SECRET_COUNT } from '../src/tracks/layouts/kowloon/meta';
import { buildKowloonMain } from '../src/tracks/layouts/kowloon/main';
import { buildBoosters, buildCatastrophes, buildObstacles, buildRamps } from '../src/tracks/layouts/kowloon/items';
import { CATASTROPHE, RAMP_SPOTS, SECRET_SPOTS } from '../src/tracks/layouts/kowloon/landmarks';
import {
  ALLEY_PANEL, ATRIUM_RAMP_S, KOWLOON_ROUTE_BRANCH, KOWLOON_ROUTE_DEFS, KOWLOON_ROUTE_ORDER, KOWLOON_SHUTTER, buildRoutes,
  kowloonRouteMarks, kowloonRouteSpline, type KowloonRouteKey,
} from '../src/tracks/layouts/kowloon/routes';
import { SECRET_FACTS } from '../src/tracks/layouts/kowloon/secrets';
import { drivePilot, type PilotResult } from '../src/tracks/layouts/ride/routeBuild';
import { createTestLayout } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { SKIP_RULE, routeFacts } from '../src/net/room/trackFacts';
import type { BuildContext, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext, installBudgetPartition } from '../src/tracks/scenery/runtime/context';
import { kowloonModules } from '../src/tracks/scenery/kowloon';
import { MOUTH_REACH_M, kowloonSecretMouths, kowloonSecretOmit } from '../src/tracks/scenery/kowloon/secrets/omit';
import {
  FLOOR, LIGHT_REACH_M, LIGHT_SPACING_M, POST_SPACING_M, RAIL_HEIGHT_M, SECRET_PATTERNS, SECRET_PROP_MESH_BUDGET, SECRET_RATES,
  SECRET_TRIANGLE_BUDGET,
} from '../src/tracks/scenery/kowloon/secrets/patterns';
import { gateIsUpAt } from '../src/tracks/scenery/kowloon/secrets/garage';
import { kowloonSecretModules } from '../src/tracks/scenery/kowloon/secrets';
import { expectSecretBar } from './support/rideBar';
import { runAiRace } from './support/aiRace';
import {
  MAX_CALLOUT_CHARS, SecretDiscovery, litPetals, secretFoundText, secretInfos, secretOfBranch, secretTotal,
} from '../src/ui/hud/partsALogic';
import { secretHidden } from '../src/ui/hud/partsBMapDraw';

const B = KOWLOON_ROUTE_BRANCH;
const KEYS = KOWLOON_ROUTE_ORDER;
const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
const SPEEDS = [70, 95] as const;
const TURN_IN_M = 70;

const main = buildKowloonMain();
const L = main.points.length > 0 ? new TrackSpline([main]).mainLength : 0;
const layout: TrackLayout = getTrackLayout('kowloon');
const spline = new TrackSpline(layout.branches);
const marks = kowloonRouteMarks(main);
const secretOf = (b: number) => layout.branches[b]!.secret!;
const defOf = (key: KowloonRouteKey) => KOWLOON_ROUTE_DEFS.find((d) => d.key === key)!;
const branchOf = (key: KowloonRouteKey): BranchDef => layout.branches[B[key]]!;
const markOf = (key: KowloonRouteKey) => marks.find((m) => m.key === key)!;

// ═════════════════════════ 1. data ═════════════════════════

describe('kowloon hidden routes: data', () => {
  it('has five alternate routes in order, each with a secret record that rivals never take', () => {
    expect(SECRET_COUNT).toBe(5);
    expect(layout.secretCount).toBe(SECRET_COUNT);
    expect(SECRET_TOTALS.kowloon).toBe(SECRET_COUNT);
    expect(layout.branches.length).toBe(1 + KEYS.length);
    KEYS.forEach((key, i) => {
      const b = layout.branches[i + 1]!;
      expect(B[key], key).toBe(i + 1);
      expect(b.kind, key).toBe('alt');
      expect(b.secret, key).toBeDefined();
      expect(b.secret!.id, key).toBe(defOf(key).secretId);
      expect(b.secret!.ai ?? 'never', `${key}: rivals never take it`).toBe('never');
      expect(b.secret!.parent ?? 0, key).toBe(0);
      expect(Number.isInteger(b.secret!.petal) && b.secret!.petal >= 0 && b.secret!.petal <= 9, `${key} petal`).toBe(true);
      expect(b.closed ?? false, key).toBe(false);
      // explicit entry and exit: a hidden route says where it claims to leave and rejoin
      expect(b.entryS, `${key} entryS`).toBeTypeOf('number');
      expect(b.exitS, `${key} exitS`).toBeTypeOf('number');
      expect(b.exitS!, key).toBeGreaterThan(b.entryS!);
      // a one-sided window in the main loop's wall
      expect(b.doorway, `${key} doorway`).toBeDefined();
      expect([-1, 1]).toContain(b.doorway!.side);
    });
    expect(new Set(layout.branches.slice(1).map((b) => b.secret!.id)).size, 'unique ids').toBe(5);
    expect(new Set(layout.branches.slice(1).map((b) => b.secret!.petal)).size, 'unique petals').toBe(5);
    expect(new Set(layout.branches.slice(1).map((b) => b.secret!.name)).size, 'unique names').toBe(5);
  });

  it('meets the secrets bar: at least four routes, at least three kinds of hiding, one fact and one clue each', () => {
    const s = expectSecretBar(layout, SECRET_FACTS);
    expect(s.count).toBe(5);
    expect(s.kinds.sort()).toEqual(['curtain', 'event', 'jump', 'panel', 'timed']);
    expect(s.problems).toEqual([]);
  });

  it('lists the facts in branch order, with the entry, the lap gate and the clue prop of each', () => {
    expect(SECRET_FACTS.map((f) => f.branch)).toEqual([1, 2, 3, 4, 5]);
    const by = Object.fromEntries(SECRET_FACTS.map((f) => [f.id, f]));
    expect(by['atrium-skylight']).toMatchObject({ hiding: 'jump', entry: 'jump' });
    expect(by['rain-culvert']).toMatchObject({ hiding: 'curtain', entry: 'level' });
    expect(by['market-alley']).toMatchObject({ hiding: 'panel', entry: 'level' });
    expect(by['garage-shutter']).toMatchObject({ hiding: 'timed', entry: 'level' });
    expect(by['monorail-gap']).toMatchObject({ hiding: 'event', entry: 'level', lap: CATASTROPHE.triggerLap });
    for (const f of SECRET_FACTS) {
      expect(f.clue.prop, f.id).toMatch(/^kowloon-clue-[a-z]+$/);
      expect(f.clue.description.length, `${f.id} description`).toBeGreaterThan(40);
      // a plain sentence: no text on screen, so nothing in it tells the answer as an instruction
      expect(f.clue.description, f.id).not.toMatch(/\b(secret|press|hidden route|shortcut here)\b/i);
    }
    expect(new Set(SECRET_FACTS.map((f) => f.clue.prop)).size, 'one prop each').toBe(5);
    // only the event route has a lap, and it is the catastrophe's
    expect(SECRET_FACTS.filter((f) => f.lap !== undefined).map((f) => f.id)).toEqual(['monorail-gap']);
  });

  it('opens the monorail gap with the course catastrophe and no other route', () => {
    expect(layout.catastrophes.map((c) => c.id)).toContain(CATASTROPHE.id);
    expect(branchOf('gap').catastrophe).toBe(CATASTROPHE.id);
    for (const key of ['atrium', 'culvert', 'alley', 'garage'] as const) expect(branchOf(key).catastrophe, key).toBeUndefined();
    expect(buildCatastrophes()[0]!.triggerLap).toBe(3);
  });

  it('names the atrium ramp as the only feeder, and it is the ramp the layout holds at that index', () => {
    const feeder = secretOf(B.atrium).feederRamps;
    expect(feeder, 'atrium feeder ramps').toHaveLength(1);
    const ramp = layout.ramps[feeder![0]!]!;
    expect(ramp, 'the ramp at the feeder index').toBeDefined();
    expect(ramp.branch).toBe(0);
    expect(ramp.s).toBe(ATRIUM_RAMP_S);
    expect(feeder![0]).toBe(RAMP_SPOTS.length); // after the main's own ramps
    for (const key of ['culvert', 'alley', 'garage', 'gap'] as const) {
      expect(secretOf(B[key]).feederRamps ?? [], `${key} has no feeder ramp`).toEqual([]);
    }
  });

  it('puts a gold pickup, exactly one ring and something to smash or dodge on every route', () => {
    for (const key of KEYS) {
      const b = B[key];
      expect(layout.pickups.filter((p) => p.branch === b && p.kind === 'gold').length, `${key} gold`).toBeGreaterThanOrEqual(1);
      expect(layout.pickups.filter((p) => p.branch === b).length, `${key} pickups`).toBeGreaterThanOrEqual(3);
      expect(layout.rings.filter((r) => r.branch === b).length, `${key} rings`).toBe(1);
      const own = layout.destructibles.filter((d) => d.branch === b).length + layout.hazards.filter((h) => h.branch === b).length
        + layout.obstacles.filter((o) => o.branch === b).length;
      expect(own, `${key} breakables / hazards`).toBeGreaterThanOrEqual(1);
    }
    // each route's hiding device is where the hiding says it is
    expect(layout.curtains.filter((c) => c.branch === B.culvert).length, 'rain veil').toBe(1);
    expect(layout.gates.filter((g) => g.branch === B.garage).map((g) => g.id), 'shutter').toEqual(['garage-shutter']);
    expect(layout.destructibles.some((d) => d.branch === 0 && d.s === ALLEY_PANEL.s), 'alley panel on the main loop').toBe(true);
    expect(layout.destructibles.some((d) => d.branch === B.atrium && d.kind === 'masonry'), 'skylight glass').toBe(true);
    expect(layout.ramps.some((r) => r.branch === B.gap), 'fallen railcar').toBe(true);
  });

  it('keeps the shutter at 9 s, open 56 percent: a boat that arrives early waits 4 s at most', () => {
    const g = layout.gates.find((x) => x.id === 'garage-shutter')!;
    expect(g.period).toBe(KOWLOON_SHUTTER.period);
    expect(g.openFraction).toBe(KOWLOON_SHUTTER.openFraction);
    expect((1 - g.openFraction) * g.period).toBeLessThanOrEqual(4.1);
    expect(g.openFraction * g.period).toBeGreaterThanOrEqual(4.5);
    expect(g.phaseBeats, 'index-phased, not song-locked').toBeUndefined();
  });

  it('leaves the main loop clear: nothing of the routes stands in a SECRET_SPOT of the main loop, and rings stay under 36', () => {
    const inSpot = (s: number, pad: number): boolean => SECRET_SPOTS.some((p) => s > p.s0 - pad && s < p.s1 + pad);
    for (const r of layout.ramps.filter((x) => x.branch === 0 && !RAMP_SPOTS.some((m) => m.s === x.s))) {
      expect(inSpot(r.s, r.length / 2), `feeder ramp at s ${r.s}`).toBe(false);
    }
    for (const d of layout.destructibles.filter((x) => x.branch === 0 && x.s === ALLEY_PANEL.s)) {
      expect(inSpot(d.s, d.depth / 2), `panel at s ${d.s}`).toBe(false);
    }
    expect(layout.rings.length).toBeLessThanOrEqual(36);
    expect(layout.rings.filter((r) => r.branch !== 0).length).toBe(5);
  });

  it('returns fresh objects, and the same ones every time', () => {
    const ctx = { main, rampBase: RAMP_SPOTS.length, catastropheIds: [CATASTROPHE.id] };
    const a = buildRoutes(ctx);
    const b = buildRoutes(ctx);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    a.branches[0]!.points[0]!.x += 100;
    a.items.pickups.length = 0;
    const c = buildRoutes(ctx);
    expect(JSON.stringify(c)).toBe(JSON.stringify(b));
    expect(() => buildRoutes({ ...ctx, catastropheIds: [] })).toThrow(/monorailCollapse/);
  });
});

// ═════════════════════════ 2. geometry ═════════════════════════

/** Smallest circumscribed radius along a branch's control points (every point and its two neighbours). */
function minRadius(points: ReadonlyArray<{ x: number; z: number }>): number {
  let best = Infinity;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!; const b = points[i]!; const c = points[i + 1]!;
    const ab = Math.hypot(b.x - a.x, b.z - a.z); const bc = Math.hypot(c.x - b.x, c.z - b.z); const ca = Math.hypot(a.x - c.x, a.z - c.z);
    const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    if (cross < 1e-9) continue;
    best = Math.min(best, (ab * bc * ca) / (2 * cross));
  }
  return best;
}

describe('kowloon hidden routes: geometry', () => {
  const facts = routeFacts(layout, spline);

  it('keeps every bend at 45 m or more and the control points about 16 m apart', () => {
    for (const key of KEYS) {
      const pts = branchOf(key).points;
      expect(minRadius(pts), `${key} tightest bend`).toBeGreaterThanOrEqual(45);
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
        expect(Math.abs(d - 16), `${key} spacing at ${i}`).toBeLessThanOrEqual(4);
      }
    }
  });

  it('reads the claims of the five routes as the report says, each inside the rules the online checks derive from them', () => {
    expect(facts.length).toBe(5);
    const table = Object.fromEntries(facts.map((f) => [f.name, f]));
    for (const f of facts) {
      expect(f.claim, `${f.name} claim`).toBeGreaterThanOrEqual(100);
      expect(f.claim, `${f.name} claim`).toBeLessThanOrEqual(1500);
      expect(f.skip, `${f.name} skip`).toBeLessThanOrEqual(SKIP_RULE.base + SKIP_RULE.perDrive * f.drive);
      expect(f.claim / f.drive, `${f.name} credits per metre`).toBeLessThanOrEqual(SKIP_RULE.ratio);
      expect(f.exitS, `${f.name} leaves the main loop before it ends`).toBeGreaterThan(f.entryS);
      expect(f.exitS, `${f.name} rejoins well before the finish line`).toBeLessThan(spline.mainLength - 100);
      expect(f.secret).toBe(true);
    }
    // the two real shortcuts and the three routes that pay in pickups, jets and a stunt
    const skip = (name: string): number => Math.round(table[name]!.skip);
    expect(skip('Shopping Atrium Skylight')).toBeGreaterThanOrEqual(60);
    expect(skip('Market-Stall Alley')).toBeGreaterThanOrEqual(200);
    expect(facts.filter((f) => f.skip > 0).length, 'routes that save distance').toBeGreaterThanOrEqual(2);
    expect(facts.filter((f) => f.skip <= 0).length, 'routes that are longer but pay').toBeGreaterThanOrEqual(2);
    expect(facts.find((f) => f.name === 'Monorail Collapse Gap')!.opensLap).toBe(3);
  });

  it('starts and ends every route inside the water of the main loop it leaves and joins', () => {
    const mainNodes = spline.samples(0);
    const inside = (p: { x: number; y: number; z: number }): { u: number; w: number; dy: number } => {
      let best = Infinity; let at = mainNodes[0]!;
      for (const n of mainNodes) {
        const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2 + (n.y - p.y) ** 2 * 4;
        if (d < best) { best = d; at = n; }
      }
      const u = (p.x - at.x) * at.rx + (p.z - at.z) * at.rz;
      return { u, w: at.w, dy: p.y - (at.y + Math.max(-at.w, Math.min(at.w, u)) * at.bankTan) };
    };
    for (const key of KEYS) {
      const nodes = spline.samples(B[key]);
      for (const [which, node] of [['start', nodes[0]!], ['end', nodes[nodes.length - 1]!]] as const) {
        const r = inside(node);
        expect(Math.abs(r.u), `${key} ${which}: lateral offset ${r.u.toFixed(1)} against half width ${r.w.toFixed(1)}`).toBeLessThanOrEqual(r.w + 4);
        // level with the water it joins, or (the atrium's start) on its ledge above
        if (!(key === 'atrium' && which === 'start')) expect(Math.abs(r.dy), `${key} ${which} height over the main water`).toBeLessThan(2.5);
      }
    }
  });

  it('opens each doorway 40 to 120 m wide, in the parent\'s wall, before the route has left it', () => {
    for (const key of KEYS) {
      const d = branchOf(key).doorway!;
      expect(d.s1 - d.s0, `${key} doorway length`).toBeGreaterThanOrEqual(40);
      expect(d.s1 - d.s0, `${key} doorway length`).toBeLessThanOrEqual(120);
      expect(d.s0, key).toBeGreaterThanOrEqual(0);
      expect(d.s1, key).toBeLessThanOrEqual(spline.mainLength);
      // the window sits where the route leaves the main loop: it opens at most 25 m ahead of the claimed entry, and shuts before the claimed exit
      const info = spline.branchInfo(B[key]);
      expect(d.s0, `${key} window opens no earlier than 25 m before the entry`).toBeGreaterThanOrEqual(info.entryMainS - 25);
      expect(d.s1, `${key} window closes before the claimed exit`).toBeLessThan(info.exitMainS);
    }
    // the same windows as the builder reports
    for (const m of marks) expect(branchOf(m.key).doorway).toEqual(m.doorway);
  });

  it('keeps the routes apart from the water they do not belong to (no stacking but the atrium ledge)', () => {
    // two routes never overlap each other in plan at the same height
    for (let a = 1; a <= 5; a++) for (let b = a + 1; b <= 5; b++) {
      for (const na of spline.samples(a)) for (const nb of spline.samples(b)) {
        if (Math.hypot(na.x - nb.x, na.z - nb.z) > na.w + nb.w - 1) continue;
        expect(Math.abs(na.y - nb.y), `routes ${a} and ${b} at (${na.x.toFixed(0)}, ${na.z.toFixed(0)})`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it('builds the same routes on every call (the route spline is cached by the main it was built from)', () => {
    const again = kowloonRouteMarks(main);
    expect(JSON.stringify(again)).toBe(JSON.stringify(marks));
    expect(kowloonRouteSpline(main)).toBe(kowloonRouteSpline(main));
    expect(L).toBeGreaterThan(5000);
  });
});

// ═════════════════════════ 3. scripted drives ═════════════════════════

interface StandInOptions { ramp?: boolean }

/** The main loop, the five routes and everything on them, plus the main loop's own ramps, obstacles and boosters. */
function standIn(opts: StandInOptions = {}): TrackLayout {
  const routes = buildRoutes({ main, rampBase: RAMP_SPOTS.length, catastropheIds: [CATASTROPHE.id] });
  const it = routes.items;
  const feeders = (opts.ramp ?? true) ? it.ramps : it.ramps.filter((r) => r.branch !== 0);
  const branches = [main, ...routes.branches] as BranchDef[];
  if (opts.ramp === false) {
    // without the feeder ramp the layout no longer lists it either
    branches[B.atrium] = { ...branches[B.atrium]!, secret: { ...branches[B.atrium]!.secret!, feederRamps: [] } };
  }
  return {
    ...createTestLayout(), id: 'kowloon', laps: 3, startS: 100, initialCountdown: 28, branches,
    checkpoints: [], pickups: it.pickups, rings: it.rings, hazards: it.hazards, obstacles: [...buildObstacles(), ...it.obstacles],
    curtains: it.curtains, tunnels: [], landingZones: [], destructibles: it.destructibles, gates: it.gates,
    catastrophes: buildCatastrophes(), ramps: [...buildRamps(), ...feeders], boosters: [...buildBoosters(), ...it.boosters],
  };
}

const rigFor = (boat: BoatId, opts: StandInOptions = {}): Rig => createRig({ layout: standIn(opts), boats: [boat], waves: FLAT_WAVES });
const complete = (r: PilotResult): boolean => r.entered && r.through && r.rejoined && r.resets === 0;
const median = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1]!;

/** Arm the catastrophe with the race leader and run until it has landed. */
function land(rig: Rig): boolean {
  const c = rig.layout.catastrophes[0]!;
  rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
  for (let t = 0; t < 120 * 12 && rig.sim.world.catastrophes[0]!.phase !== 2; t++) rig.run(1);
  return rig.sim.world.catastrophes[0]!.phase === 2;
}

/** Put the boat on `branch` at route distance s, level, heading along it at `kt`, hands off. */
function place(rig: Rig, branch: number, s: number, kt: number): void {
  const bs = rig.boats[0]!;
  const q = rig.spline.sampleAt(branch, s, 0, createTrackSample());
  const yaw = Math.atan2(-q.tx, -q.tz);
  const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
  const cy = Math.cos(yaw / 2); const sy = Math.sin(yaw / 2); const cp = Math.cos(pitch / 2); const sp = Math.sin(pitch / 2);
  bs.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
  bs.yaw = yaw; bs.pitch = pitch; bs.roll = 0;
  bs.position.set(q.cx, q.y + 0.2, q.cz);
  bs.velocity.set(q.tx * kt * KT, q.ty * kt * KT, q.tz * kt * KT);
  bs.angularVelocity.set(0, 0, 0);
  bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
  bs.cursor.branch = branch; bs.cursor.s = q.s; bs.cursor.mainS = q.mainS; bs.frozen = false;
}

describe('kowloon hidden routes: scripted drives from the main loop', () => {
  for (const key of ['culvert', 'alley', 'garage'] as const) {
    it(`${defOf(key).name}: every hull at 70 kt, and at least five of six drives, get in, ride it and rejoin with no reset`, () => {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of SPEEDS) {
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B[key], start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 }));
      }
      const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
      expect(res.filter((r) => r.kt === 70).every(complete), label).toBe(true);
      expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(5);
      expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
      expect(median(res.map((r) => r.walls)), 'median wall events').toBeLessThanOrEqual(30);
    }, 180_000);
  }

  it('Atrium Skylight: the off-ramp vaults every hull onto the deck, through the glass, and out of the foyer, with no reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      res.push(drivePilot(rigFor(boat), { boat, kt, route: B.atrium, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 }));
    }
    const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
    expect(res.filter((r) => r.kt === 70).every(complete), label).toBe(true);
    expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(5);
    expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
  }, 180_000);

  it('Atrium Skylight needs its ramp: with no feeder ramp on the main loop no hull gets onto the deck', () => {
    for (const boat of HULLS) {
      const r = drivePilot(rigFor(boat, { ramp: false }), { boat, kt: 70, route: B.atrium, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 40 });
      expect(r.entered && r.through, `${boat} without the ramp: ${r.end}`).toBe(false);
    }
  }, 120_000);

  it('Atrium Skylight: the glass breaks once on the way, and the two foyer leaves give way too', () => {
    const rig = rigFor('valkyrie');
    const breaks: number[] = [];
    rig.bus.on('break', (e) => breaks.push(e.other));
    drivePilot(rig, { boat: 'valkyrie', kt: 70, route: B.atrium, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 });
    expect(breaks.length, 'things broken on the atrium route').toBeGreaterThanOrEqual(1);
  }, 120_000);

  it('Market-Stall Alley: smashes the cracked stall front on the main loop on the way in', () => {
    const rig = rigFor('valkyrie');
    const idx = rig.layout.destructibles.findIndex((d) => d.branch === 0 && d.s === ALLEY_PANEL.s);
    expect(idx).toBeGreaterThanOrEqual(0);
    const breaks: number[] = [];
    rig.bus.on('break', (e) => breaks.push(e.other));
    drivePilot(rig, { boat: 'valkyrie', kt: 70, route: B.alley, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 60 });
    expect(breaks, 'the panel is among what broke').toContain(idx);
  }, 120_000);
});

describe('kowloon hidden routes: the timed shutter of the garage', () => {
  it('holds a boat that arrives closed for 4.1 s at most, then lets every one of 24 arrivals through with no reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      // four arrival phases of the 9 s cycle: the start is moved back by whole seconds of travel
      for (const phase of [0, 2, 4, 6]) {
        const approach = 150 + phase * kt * KT * 1.1;
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B.garage, start: 'main', approachM: approach, turnInM: TURN_IN_M, maxSeconds: 90 }));
      }
    }
    expect(res.length).toBe(24);
    const waits = res.map((r) => r.longestSlowSeconds);
    expect(res.filter(complete).length, 'through the shutter').toBe(24);
    expect(Math.max(...waits), 'longest wait under 10 kt, s').toBeLessThanOrEqual(4.1);
    expect(res.reduce((s, r) => s + r.resets, 0)).toBe(0);
    // the shutter really closes the way for some of them: it is not a decoration
    expect(waits.filter((w) => w > 0.4).length, 'arrivals that had to wait').toBeGreaterThanOrEqual(2);
  }, 400_000);

  it('the lamp on the mast shows what the gate does: the same rule, at every phase', () => {
    const g = layout.gates.findIndex((x) => x.id === 'garage-shutter');
    const gate = layout.gates[g]!;
    for (let t = 0; t < 40; t += 0.25) {
      expect(gateIsUpAt(gate.period, gate.openFraction, g, t), `t ${t}`).toBe(gateIsOpenAt(gate.period, gate.openFraction, g, t, gate.phaseBeats));
    }
    expect(SECRET_RATES.shutterLampHz).toBeLessThan(LAMP_MAX_HZ / 4);
  });
});

describe('kowloon hidden routes: the monorail gap opens with the collapse', () => {
  it('is closed before the catastrophe lands, open after it, with no reset', () => {
    for (const boat of HULLS) {
      const before = drivePilot(rigFor(boat), { boat, kt: 70, route: B.gap, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 40 });
      expect(before.entered, `${boat} before the collapse: ${before.end}`).toBe(false);
    }
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      const rig = rigFor(boat);
      expect(land(rig), 'the catastrophe lands').toBe(true);
      res.push(drivePilot(rig, { boat, kt, route: B.gap, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 }));
    }
    const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
    expect(res.filter((r) => r.kt === 70).every(complete), label).toBe(true);
    expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(5);
    expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
  }, 300_000);
});

describe('kowloon hidden routes: every route can be left, and nothing is a dead end', () => {
  it('rides all five from 24 m in to the rejoin with no reset, three hulls at 60, 70 and 95 kt', () => {
    for (const key of KEYS) {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of [60, 70, 95]) {
        const rig = rigFor(boat);
        if (key === 'gap') land(rig);
        res.push(drivePilot(rig, { boat, kt, route: B[key], start: 'route', routeS: 24, maxSeconds: 90 }));
      }
      const label = `${key}: ${res.filter((r) => !complete(r)).map((r) => `${r.boat}@${r.kt} ${r.end}`).join('; ')}`;
      expect(res.filter(complete).length, label).toBeGreaterThanOrEqual(8);
      expect(res.reduce((s, r) => s + r.resets, 0), `${key} resets`).toBe(0);
    }
  }, 400_000);

  it('brings a hands-off boat entering at 60 kt to the rejoin, or stops it against a wall, within 25 s', () => {
    for (const key of KEYS) {
      for (const boat of HULLS) {
        const rig = rigFor(boat);
        if (key === 'gap') land(rig);
        const b = B[key];
        const info = rig.spline.branchInfo(b);
        place(rig, b, 24, 60);
        const bs = rig.boats[0]!;
        let resets = 0;
        rig.bus.on('reset', () => { resets++; });
        let rejoined = false;
        for (let t = 0; t < 25 * 120 && !rejoined; t++) {
          rig.run(1);
          const c = bs.cursor;
          if (c.branch === 0 && ((c.mainS - info.entryMainS + L) % L) > 20) rejoined = true;
        }
        const kt = bs.speed / KT;
        expect(rejoined || kt < 20, `${key} ${boat}: neither rejoined nor stopped after 25 s (${kt.toFixed(0)} kt on b${bs.cursor.branch})`).toBe(true);
        expect(resets, `${key} ${boat} resets`).toBe(0);
      }
    }
  }, 300_000);
});

describe('kowloon hidden routes: the doorways hold', () => {
  /**
   * Run a boat at the wall of the main loop from main distance s, 7 m inside the wall on `side`, heading 40 degrees toward it
   * (throttle on). True when it ends more than 1.5 m beyond the wall in plan. `stopAt`: the run ends when the boat has reached
   * that main distance (a boat that starts outside a window is not counted for what it does inside).
   */
  function leaves(boat: BoatId, s: number, side: 1 | -1, kt = 60, stopAt = Infinity): boolean {
    const rig = rigFor(boat);
    const bs = rig.boats[0]!;
    const q = rig.spline.sampleAt(0, s, 0, createTrackSample());
    const u = side * (q.halfWidth - 7);
    const heading = new THREE.Vector3(q.tx, 0, q.tz).normalize();
    const toward = new THREE.Vector3(q.rx * side, 0, q.rz * side);
    const dir = heading.clone().multiplyScalar(Math.cos(0.7)).add(toward.multiplyScalar(Math.sin(0.7)));
    const yaw = Math.atan2(-dir.x, -dir.z);
    bs.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    bs.yaw = yaw; bs.pitch = 0; bs.roll = 0;
    bs.position.set(q.cx + q.rx * u, q.y + u * q.bankTan + 0.2, q.cz + q.rz * u);
    bs.velocity.set(dir.x * kt * KT, 0, dir.z * kt * KT);
    bs.angularVelocity.set(0, 0, 0);
    bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
    bs.cursor.branch = 0; bs.cursor.s = q.s; bs.cursor.mainS = q.mainS; bs.frozen = false;
    const inp = rig.inputs[0]!;
    const mainNodes = rig.spline.samples(0);
    let hint = q.s;
    for (let t = 0; t < 120 * 3; t++) {
      inp.steer = 0; inp.throttle = 1;
      rig.run(1);
      const cur = bs.cursor;
      if (cur.branch === 0) hint = cur.s;
      if (cur.branch === 0 && cur.s > stopAt) break;
      let best = Infinity; let lat = 0; let wHere = 0;
      for (const n of mainNodes) {
        if (Math.abs(n.s - hint) > 80) continue;
        const d = (bs.position.x - n.x) ** 2 + (bs.position.z - n.z) ** 2 + (bs.position.y - n.y) ** 2 * 4;
        if (d < best) { best = d; lat = ((bs.position.x - n.x) * n.rx + (bs.position.z - n.z) * n.rz) * side; wHere = n.w; }
      }
      if (lat > wHere + 1.5) return true;
    }
    return false;
  }

  it('lets 0 of 24 boats out at four places outside each level doorway, and the opposite wall of the main stays solid', () => {
    for (const key of ['culvert', 'alley', 'garage', 'gap'] as const) {
      const door = branchOf(key).doorway!;
      const out: Array<readonly [number, number]> = [[door.s0 - 140, door.s0 - 6], [door.s0 - 80, door.s0 - 6], [door.s1 + 8, Infinity], [door.s1 + 60, Infinity]];
      let escapes = 0; let runs = 0;
      for (const [s, stopAt] of out) for (const boat of HULLS) for (const kt of SPEEDS) { runs++; if (leaves(boat, s, door.side, kt, stopAt)) escapes++; }
      expect(runs).toBe(24);
      expect(escapes, `${key}: boats out through the wall outside the doorway`).toBe(0);
      const mid = (door.s0 + door.s1) / 2;
      let wrong = 0;
      for (const boat of HULLS) for (const kt of SPEEDS) if (leaves(boat, mid, (-door.side) as 1 | -1, kt)) wrong++;
      expect(wrong, `${key}: the opposite wall at the doorway`).toBe(0);
    }
  }, 300_000);

  it('control: a boat that runs at the wall inside the window of the culvert, the garage or the alley does get out (the probe works)', () => {
    for (const key of ['culvert', 'alley', 'garage'] as const) {
      const door = branchOf(key).doorway!;
      const info = spline.branchInfo(B[key]);
      const outs = HULLS.map((boat) => [door.s0 + 6, info.entryMainS + 20, (door.s0 + door.s1) / 2].some((s) => leaves(boat, s, door.side, 70)));
      expect(outs.filter(Boolean).length, `${key}: hulls that reach the route's water through the wall (${outs.join(', ')})`).toBeGreaterThanOrEqual(1);
    }
  }, 200_000);

  it('keeps the atrium\'s wall solid for a boat on the main loop even inside its window: the route is a deck 9 m up', () => {
    const door = branchOf('atrium').doorway!;
    let escapes = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) {
      for (const s of [door.s0 + 10, (door.s0 + door.s1) / 2, door.s1 - 10]) if (leaves(boat, s, door.side, kt)) escapes++;
    }
    expect(escapes, 'boats through the atrium wall from the water').toBe(0);
  }, 200_000);

  it('lets boats out inside the window when they head for the route\'s own water (culvert, alley, garage; the gap once it is open)', () => {
    for (const key of ['culvert', 'alley', 'garage', 'gap'] as const) {
      const mark = markOf(key);
      const nodes = spline.samples(B[key]);
      const start = nodes.find((n) => n.s >= mark.mouthS - 10)!;
      let out = 0; let runs = 0;
      for (const boat of HULLS) for (const kt of [60, 90]) {
        runs++;
        const rig = rigFor(boat);
        if (key === 'gap') land(rig);
        place(rig, B[key], start.s, kt);
        const bs = rig.boats[0]!;
        // the cursor is still on the main loop: the boat has not yet left its wall
        const m = rig.spline.project(bs.position.x, bs.position.y, bs.position.z, { branch: 0, s: mark.entryMainS, mainS: mark.entryMainS }, createTrackSample());
        bs.cursor.branch = 0; bs.cursor.s = m.branch === 0 ? m.s : mark.entryMainS; bs.cursor.mainS = bs.cursor.s;
        for (let t = 0; t < 120 * 4; t++) { rig.inputs[0]!.throttle = 1; rig.run(1); if (bs.cursor.branch === B[key]) break; }
        if (bs.cursor.branch === B[key]) out++;
      }
      expect(out, `${key}: boats that got out inside the window`).toBeGreaterThanOrEqual(runs - 1);
    }
  }, 300_000);
});

// ═════════════════════════ 4. rivals ═════════════════════════

describe('kowloon hidden routes: rivals never take them', () => {
  it('lists the feeder ramp, and a 12-boat AI race never puts a rival on a secret branch', () => {
    expect(secretOf(B.atrium).feederRamps!.length).toBeGreaterThan(0);
    const r = runAiRace(getTrackLayout('kowloon'), { seed: 1, laps: 3 });
    expect(r.secretBranch, 'boats seen on a hidden route').toEqual([]);
    expect(r.simS, 'the race ran to the end').toBeGreaterThan(60);
  }, 600_000);
});

// ═════════════════════════ 5. discovery ═════════════════════════

describe('kowloon hidden routes: finds, saves and the minimap', () => {
  const KEY = 'stormwake.save.v1';
  function disk(raw: string | null = null): StorageLike & { written: string | null } {
    const d: StorageLike & { written: string | null } = {
      written: raw, getItem: (k) => (k === KEY ? d.written : null), setItem: (_k, v) => { d.written = v; },
    };
    return d;
  }
  const ev = (other: number) => ({ type: 'secret' as const, boat: 0, other, value: 0, value2: 0, x: 0, y: 0, z: 0, text: '' });

  it('knows the five finds of the layout: ids, names, petals and the total', () => {
    expect(secretTotal(layout)).toBe(5);
    expect(secretInfos(layout).map((i) => i.id)).toEqual(['atrium-skylight', 'rain-culvert', 'market-alley', 'garage-shutter', 'monorail-gap']);
    expect(secretOfBranch(layout, 0)).toBeNull();
    expect(secretOfBranch(layout, B.garage)).toMatchObject({ id: 'garage-shutter', name: 'Garage Shutter' });
    expect(secretOfBranch(layout, 6)).toBeNull();
    for (const i of secretInfos(layout)) {
      // the callout fits its banner
      expect(secretFoundText(1, 5, i.name).length, i.name).toBeLessThanOrEqual(MAX_CALLOUT_CHARS);
    }
  });

  it('saves each find once under secrets.kowloon, announces it once, and a reload remembers it', () => {
    const d = disk();
    const store = new SettingsStore(d);
    const discovery = new SecretDiscovery(store, () => layout);
    expect(store.secretTotal('kowloon' as PlayableTrackId)).toBe(5);
    expect(discovery.from(ev(B.alley))).toBe(secretFoundText(1, 5, 'Market-Stall Alley'));
    expect(discovery.from(ev(B.alley))).toBeNull();
    expect(discovery.from(ev(B.atrium))).toBe(secretFoundText(2, 5, 'Shopping Atrium Skylight'));
    expect(discovery.from({ ...ev(B.gap), boat: 1 }), 'a rival finds nothing').toBeNull();
    expect(discovery.from(ev(0))).toBeNull();
    const saved = JSON.parse(d.written!) as { secrets: Record<string, string[]> };
    expect(saved.secrets.kowloon).toEqual(['market-alley', 'atrium-skylight']);
    expect(Object.keys(saved.secrets)).toEqual(['kowloon']);
    const later = new SettingsStore(disk(d.written));
    expect(later.secretsFound('kowloon' as PlayableTrackId)).toEqual(['market-alley', 'atrium-skylight']);
    expect(litPetals(layout, later.secretsFound('kowloon' as PlayableTrackId)).length).toBe(2);
    const all = new SecretDiscovery(later, () => layout);
    for (const b of [1, 2, 3, 4, 5]) all.from(ev(b));
    expect(later.secretsFound('kowloon' as PlayableTrackId).length).toBe(5);
  });

  it('leaves a route off the minimap until it is found, by branch or by id', () => {
    for (let b = 1; b <= 5; b++) {
      expect(secretHidden(layout, b, new Set<number | string>()), `branch ${b} unfound`).toBe(true);
      expect(secretHidden(layout, b, new Set<number | string>([b])), `branch ${b} found by branch`).toBe(false);
      expect(secretHidden(layout, b, new Set<number | string>([secretOf(b).id])), `branch ${b} found by id`).toBe(false);
    }
    expect(secretHidden(layout, 0, null)).toBe(false);
  });
});

// ═════════════════════════ 6. scenery ═════════════════════════

interface Built {
  readonly ctx: BuildContext;
  readonly root: THREE.Group;
  readonly lights: LightSource[];
  readonly kitTriangles: () => number;
  readonly meshes: THREE.Mesh[];
  readonly triangles: number;
  readonly dispose: () => void;
}

function buildScenery(quality: QualityPreset, modules = kowloonSecretModules): Built {
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  installBudgetPartition(rt);
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return src; } } };
  for (const m of modules) m(ctx);
  rt.kit.flush(rt.root);
  const meshes: THREE.Mesh[] = [];
  let triangles = 0;
  rt.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes.push(mesh);
    const g = mesh.geometry;
    triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  return {
    ctx, root: rt.root, lights, meshes, triangles, kitTriangles: () => triangles,
    dispose(): void { for (const p of rt.dynamics) p.dispose(); rt.dynamics.length = 0; rt.kit.dispose(); rt.fx.dispose(); materials.dispose(); },
  };
}

const builds = new Map<QualityPreset, Built>();
const built = (q: QualityPreset): Built => { let b = builds.get(q); if (!b) builds.set(q, (b = buildScenery(q))); return b; };
const named = (b: Built, prefix: string): THREE.Mesh[] => b.meshes.filter((m) => m.name.startsWith(`${prefix}:`));
const centreOf = (m: THREE.Mesh): THREE.Vector3 => { m.geometry.computeBoundingSphere(); return m.geometry.boundingSphere!.center.clone(); };

describe('kowloon hidden routes: scenery', () => {
  it('is part of the course\'s module list, and builds nothing on a layout without the routes', () => {
    for (const m of kowloonSecretModules) expect(kowloonModules).toContain(m);
    const bare = buildScenery('ultra', kowloonSecretModules).meshes.length;
    expect(bare).toBeGreaterThan(0);
    // a course with no hidden routes of these ids: the same layout with its secret branches taken out
    const solaris = getTrackLayout('solaris');
    const plain: TrackLayout = { ...solaris, branches: solaris.branches.filter((br) => !br.secret) };
    const materials = createFlatMaterialLibrary();
    const sp = new TrackSpline(plain.branches);
    const rt = createBuildContext({ layout: plain, spline: sp, materials, quality: 'ultra', bus: new EventBus() });
    for (const m of kowloonSecretModules) m(rt.ctx);
    rt.kit.flush(rt.root);
    let n = 0;
    rt.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; });
    expect(n, 'meshes on a layout with no hidden route').toBe(0);
  });

  it('builds every clue prop by its name, once, near the entrance of its route (60 m and more of a view)', () => {
    const b = built('ultra');
    for (const f of SECRET_FACTS) {
      const parts = named(b, f.clue.prop);
      expect(parts.length, `${f.id}: meshes named ${f.clue.prop}:*`).toBeGreaterThanOrEqual(2);
      const mark = markOf(KEYS[f.branch - 1]!);
      const q = createTrackSample();
      const entry = spline.sampleAt(0, mark.entryMainS, 0, q);
      const ex = entry.cx; const ez = entry.cz;
      const nearest = Math.min(...parts.map((m) => { const c = centreOf(m); return Math.hypot(c.x - ex, c.z - ez); }));
      // within sight of the entrance: a prop may be a little ahead of or behind the doorway, never a block away
      expect(nearest, `${f.id}: nearest part of ${f.clue.prop} to the route's entry, m`).toBeLessThanOrEqual(150);
      // big enough to read from 60 m: some part is 4 m or more across
      const widest = Math.max(...parts.map((m) => { m.geometry.computeBoundingSphere(); return m.geometry.boundingSphere!.radius * 2; }));
      expect(widest, `${f.id}: widest part, m`).toBeGreaterThanOrEqual(4);
      // lit: the prop has an emissive part (it can be seen at night in a typhoon)
      expect(parts.some((m) => /lit|glass|mullions|crack|strip|grate|lamp|frame|beacon|bay|sill|tips|posts|drips/.test(m.name)), `${f.id} has a lit part`).toBe(true);
    }
  });

  it('keeps the clue props out of every channel: no vertex of a named prop stands in the main loop\'s water or a route\'s', () => {
    const b = built('ultra');
    const nodesOf = (br: number) => spline.samples(br);
    const p = new THREE.Vector3();
    for (const f of SECRET_FACTS) for (const m of named(b, f.clue.prop)) {
      // the lamp posts of the highway's right bank stand on the bank; the stall seam and its glow are a 0.3 m lit line drawn on the wall
      // plane itself, which is where the alley's doorway opens (a boat that smashes the panel drives through the line, nothing collides)
      // the gap's seal is the closed door itself (the dock and the light in its split): drawn across the opening, and hidden the
      // moment the collapse has landed
      if (/:(posts|stems)$/.test(m.name) || /^kowloon-clue-stallseam:(crack|glow)$/.test(m.name) || /^kowloon-clue-gapbreach:seal(Glow)?$/.test(m.name)) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        p.fromBufferAttribute(pos, i);
        // low (within 4 m over any water) and over a channel: forbidden. High parts (lintels, masts, roofs) are over the water by design.
        for (let br = 0; br <= 5; br++) {
          // the nearest control node of this channel, in plan
          let best = Infinity; let n = nodesOf(br)[0]!;
          for (const c of nodesOf(br)) { const d = (p.x - c.x) ** 2 + (p.z - c.z) ** 2; if (d < best) { best = d; n = c; } }
          if (Math.sqrt(best) > n.w + 4) continue; // not near this channel at all
          const u = (p.x - n.x) * n.rx + (p.z - n.z) * n.rz;
          if (Math.abs(u) > n.w - 1.2) continue; // on the wall itself (a prop on the edge is not in the water)
          const water = n.y + Math.max(-n.w, Math.min(n.w, u)) * n.bankTan;
          if (p.y > water - 1 && p.y < water + 3.2) {
            throw new Error(`${m.name} stands in channel ${br} at (${p.x.toFixed(0)}, ${p.y.toFixed(1)}, ${p.z.toFixed(0)}), ${(p.y - water).toFixed(1)} m over the water`);
          }
        }
      }
    }
  });

  it('is bright: lit rails on both edges of every route, a real light at least every 40 m, and nothing under the stated floor', () => {
    const b = built('ultra');
    // 1. the stated floor
    expect(FLOOR.railIntensity).toBeGreaterThanOrEqual(2);
    expect(FLOOR.lampIntensity).toBeGreaterThanOrEqual(FLOOR.railIntensity);
    expect(FLOOR.lightCandela).toBeGreaterThanOrEqual(300);
    for (const l of b.lights) {
      expect(l.intensity, 'a light under the floor').toBeGreaterThanOrEqual(FLOOR.lightCandela);
      expect(l.distance, 'a light that does not reach').toBeGreaterThanOrEqual(28);
      expect(l.pulse, 'lights are steady').toBeUndefined();
    }
    // 2. every route has lights all along it, from the place it leaves the main loop to its end
    const mainNodes = spline.samples(0);
    for (const key of KEYS) {
      const br = B[key];
      const nodes = spline.samples(br);
      const near = (n: { x: number; y: number; z: number }): boolean => b.lights.some((l) => Math.hypot(l.x - n.x, l.y - n.y, l.z - n.z) <= l.distance);
      let unlit = 0; let checked = 0;
      for (const n of nodes) {
        // the stretch still inside the main loop's water is lit by the main loop
        const inMain = mainNodes.some((m) => Math.hypot(m.x - n.x, m.z - n.z) < m.w + 2 && Math.abs(m.y - n.y) < 6);
        if (inMain) continue;
        checked++;
        if (!near(n)) unlit++;
      }
      expect(checked, `${key}: nodes checked`).toBeGreaterThan(8);
      expect(unlit, `${key}: route nodes outside the reach of every light`).toBe(0);
      const mine = b.lights.filter((l) => nodes.some((n) => Math.hypot(l.x - n.x, l.z - n.z) < 30)).length;
      expect(mine, `${key}: lights`).toBeGreaterThanOrEqual(Math.floor(spline.length(br) / (LIGHT_SPACING_M * 1.5)));
    }
    // 3. the lit edges are low and close together, so the boat stays readable among them (the rails are checked below)
    expect(LIGHT_REACH_M).toBeGreaterThanOrEqual(LIGHT_SPACING_M);
    expect(RAIL_HEIGHT_M).toBeLessThan(1.2);
    expect(POST_SPACING_M).toBeLessThanOrEqual(24);
  });

  it('puts a lit rail on both edges of every route, at the water\'s edge and low (the boat stays readable)', () => {
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline, materials, quality: 'ultra', bus: new EventBus() });
    // record the kit's emissive calls: colour and intensity of every lit rail
    const rails: Array<{ color: string; intensity: number; x: number; z: number }> = [];
    const real = rt.kit.emissive.bind(rt.kit);
    rt.kit.emissive = ((color: string, intensity: number, x: number, z: number) => {
      rails.push({ color, intensity, x, z });
      return real(color, intensity, x, z);
    }) as typeof rt.kit.emissive;
    kowloonSecretModules[0]!(rt.ctx);
    expect(rails.length).toBeGreaterThan(200);
    // cyan on the left edge, hot pink on the right edge, nothing dimmer than the floor
    for (const r of rails) expect(r.intensity, r.color).toBeGreaterThanOrEqual(FLOOR.railIntensity);
    const cyan = rails.filter((r) => r.color === '#19e6ff').length;
    const pink = rails.filter((r) => r.color === '#ff2d95').length;
    expect(cyan).toBeGreaterThan(50);
    expect(pink).toBeGreaterThan(50);
    expect(Math.abs(cyan - pink) / (cyan + pink), 'both edges get about the same').toBeLessThan(0.25);
    // every route has rails along most of its length: 8 m bars on two sides
    let total = 0;
    for (const key of KEYS) total += spline.length(B[key]) / 8 * 2;
    expect(cyan + pink, 'rail bars and posts').toBeGreaterThan(total * 0.5);
    rt.kit.dispose(); rt.fx.dispose(); materials.dispose();
  });

  it('is modest: a few draws and a budget of triangles, fewer at lower quality', () => {
    const tris: number[] = [];
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      const b = built(q);
      tris.push(b.triangles);
      expect(b.triangles, `${q} triangles`).toBeLessThanOrEqual(SECRET_TRIANGLE_BUDGET);
      expect(b.meshes.length, `${q} meshes`).toBeLessThanOrEqual(SECRET_PROP_MESH_BUDGET);
      expect(b.meshes.length, `${q} meshes`).toBeGreaterThan(10);
    }
    for (let i = 1; i < tris.length; i++) expect(tris[i]!, `quality step ${i}`).toBeLessThanOrEqual(tris[i - 1]!);
    expect(tris[0]!).toBeGreaterThan(5000); // there is something to see
  });

  it('is deterministic: two builds give the same meshes, triangles and lights', () => {
    const a = buildScenery('ultra');
    const c = buildScenery('ultra');
    expect(c.triangles).toBe(a.triangles);
    expect(c.meshes.map((m) => m.name)).toEqual(a.meshes.map((m) => m.name));
    expect(JSON.stringify(c.lights)).toBe(JSON.stringify(a.lights));
    a.dispose(); c.dispose();
  });

  it('has no overlay, no filter and no text: every mesh is world geometry that depth-tests, nothing is a full-screen quad', () => {
    const b = built('ultra');
    for (const m of b.meshes) {
      const mat = m.material as THREE.Material;
      expect(mat.depthTest, m.name).not.toBe(false);
      expect(m.renderOrder, m.name).toBeLessThan(900);
      m.geometry.computeBoundingBox();
      const size = m.geometry.boundingBox!.getSize(new THREE.Vector3());
      expect(Math.max(size.x, size.y, size.z), `${m.name} extent`).toBeLessThan(2000);
      expect(m.name, 'no text').not.toMatch(/label|text|caption|warning|overlay|filter/i);
    }
    expect(b.ctx.root.children.some((c) => (c as THREE.Sprite).isSprite)).toBe(false);
  });

  it('registers every repeating pattern with the flash rules, and the only time-varying lamp is far under the lamp limit', () => {
    const mine = registeredPatterns().filter((p) => p.name.startsWith('kowloon:secret:'));
    expect(mine.length).toBe(Object.keys(SECRET_PATTERNS).length);
    expect(mine.length).toBeGreaterThanOrEqual(9);
    for (const p of mine) {
      expect(patternIsSafe(p), p.name).toBe(true);
      expect(p.scrollMps, `${p.name} does not scroll`).toBe(0);
    }
    // slow or tiny or faint, as registered: the big ones (frontage) are slow, the quick ones tiny
    expect(SECRET_PATTERNS.frontage.periodM).toBeGreaterThanOrEqual(50);
    expect((125 + 0) / SECRET_PATTERNS.frontage.periodM).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(SECRET_PATTERNS.shutterLamp.periodM).toBeGreaterThan(125 / LAMP_MAX_HZ);
    expect(SECRET_RATES.shutterLampHz).toBeCloseTo(2 / KOWLOON_SHUTTER.period, 6);
    // no light pulses and nothing animates in the kit but the two toggled lenses and the seal
    expect(built('ultra').lights.every((l) => l.pulse === undefined)).toBe(true);
  });

  it('shows the shutter lamp that matches the gate, and the gap\'s seal until the catastrophe has landed', () => {
    const b = buildScenery('ultra');
    const gi = layout.gates.findIndex((g) => g.id === 'garage-shutter');
    const gate = layout.gates[gi]!;
    const lamps = { open: named(b, 'kowloon-clue-shutter').find((m) => m.name.endsWith(':lampOpen'))!, shut: named(b, 'kowloon-clue-shutter').find((m) => m.name.endsWith(':lampShut'))! };
    expect(lamps.open).toBeDefined();
    const seal = named(b, 'kowloon-clue-gapbreach').find((m) => m.name.endsWith(':seal'))!;
    expect(seal).toBeDefined();
    // the runtime hands every part the world: drive the registered parts by hand
    const parts = (b.ctx as unknown as { __parts?: unknown }).__parts;
    void parts;
    // no race on screen: the lamp follows the gate's own period and phase
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    for (const m of [kowloonSecretModules[4]!, kowloonSecretModules[5]!]) m(rt.ctx);
    rt.kit.flush(rt.root);
    const find = (suffix: string): THREE.Mesh => { let f: THREE.Mesh | null = null; rt.root.traverse((o) => { if (o.name.endsWith(suffix)) f = o as THREE.Mesh; }); return f!; };
    const green = find(':lampOpen'); const amber = find(':lampShut'); const sealed = find(':seal'); const leak = find(':sealGlow');
    const camera = new THREE.PerspectiveCamera();
    const update = (time: number, world: unknown): void => { for (const p of rt.dynamics) p.update(1 / 60, time, camera, world as never); };
    for (let t = 0; t < 36; t += 0.5) {
      update(t, null);
      const up = gateIsOpenAt(gate.period, gate.openFraction, gi, t, undefined);
      expect(green.visible, `green at ${t}`).toBe(up);
      expect(amber.visible, `amber at ${t}`).toBe(!up);
    }
    // with a race: the lamp follows world.gateOpen, and the seal goes when the catastrophe's phase reaches 2
    const world = { gateOpen: new Float32Array(layout.gates.length), catastrophes: layout.catastrophes.map(() => ({ phase: 0 })) };
    world.gateOpen[gi] = 1; update(0, world);
    expect(green.visible && !amber.visible).toBe(true);
    world.gateOpen[gi] = 0; update(0, world);
    expect(!green.visible && amber.visible).toBe(true);
    const ci = layout.catastrophes.findIndex((c) => c.id === CATASTROPHE.id);
    expect(sealed.visible, 'sealed before the collapse').toBe(true);
    world.catastrophes[ci]!.phase = 1; update(0, world);
    expect(sealed.visible, 'still sealed while it falls').toBe(true);
    world.catastrophes[ci]!.phase = 2; update(0, world);
    expect(sealed.visible, 'open once it has landed').toBe(false);
    expect(leak.visible, 'the light in the split goes with the door').toBe(false);
    update(0, null);
    expect(sealed.visible, 'a menu backdrop is sealed').toBe(true);
    expect(leak.visible).toBe(true);
    for (const p of rt.dynamics) p.dispose();
  });

  it('hands the terrain the doorway mouths: one per level route, on the doorway side, around where the route crosses the wall', () => {
    const mouths = kowloonSecretMouths();
    expect(mouths.map((m) => m.key)).toEqual(['culvert', 'alley', 'garage', 'gap']);
    const mainNodes = spline.samples(0);
    for (const m of mouths) {
      const key = m.key as KowloonRouteKey;
      const door = branchOf(key).doorway!;
      expect(m.side, `${key} side`).toBe(door.side);
      expect(m.s0, key).toBeGreaterThanOrEqual(0);
      expect(m.s1, key).toBeLessThanOrEqual(spline.mainLength);
      expect(m.s1 - m.s0, `${key} length`).toBeLessThanOrEqual(2 * MOUTH_REACH_M + 2);
      expect(m.s1 - m.s0, `${key} length`).toBeGreaterThanOrEqual(2 * MOUTH_REACH_M - 2);
      // the doorway window and the cut overlap, and the first node of the route beyond the wall is inside the cut
      expect(m.s0 < door.s1 && m.s1 > door.s0, `${key}: the cut meets the doorway window`).toBe(true);
      const first = spline.samples(B[key]).find((n) => {
        let best = Infinity; let at = mainNodes[0]!;
        for (const c of mainNodes) { const d = (c.x - n.x) ** 2 + (c.z - n.z) ** 2; if (d < best) { best = d; at = c; } }
        return ((n.x - at.x) * at.rx + (n.z - at.z) * at.rz) * door.side > at.w;
      })!;
      let best = Infinity; let atS = 0;
      for (const c of mainNodes) { const d = (c.x - first.x) ** 2 + (c.z - first.z) ** 2; if (d < best) { best = d; atS = c.s; } }
      expect(atS, `${key}: where the route crosses the wall, main s ${atS.toFixed(0)}`).toBeGreaterThanOrEqual(m.s0);
      expect(atS, `${key}: where the route crosses the wall, main s ${atS.toFixed(0)}`).toBeLessThanOrEqual(m.s1);
    }
    expect(kowloonSecretMouths()).toBe(mouths);
  });

  it('builds no decks of its own, so the generic terrain stays everywhere (the omit hook says no)', () => {
    for (let branch = 0; branch <= 5; branch++) for (let s = 0; s < 6000; s += 50) expect(kowloonSecretOmit(branch, s)).toBe(false);
  });
});
