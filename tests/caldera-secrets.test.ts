/**
 * Caldera Abyss: the FIVE HIDDEN ROUTES (docs/tracks/more-tracks/BRIEF-SECRETS.md). Layout in
 * src/tracks/layouts/caldera/{routes,secrets}.ts, scenery in src/tracks/scenery/caldera/secrets.
 *
 *  1. DATA. Five routes in the brief's order, five kinds of hiding (curtain, timed, jump, event, panel), the shared secret bar, facts that
 *     agree with the layout, a gold core and one ring on every route, route-only items, the feeder ramp, the slab, the cave shells.
 *  2. GEOMETRY. Radius, ends inside the water they join, doorway windows where each route's own water crosses the wall, the omit hook
 *     of the stacked ledge, the doorway mouths the terrain must leave open.
 *  3. SCRIPTED DRIVES on the real physics (flat water, the real layout), three hulls at 70 and 95 kt with a pure-pursuit pilot:
 *     the level routes from the main loop; the steam gate from many arrival phases; the ledge over its kicker (and not without it);
 *     the rig route after the collapse (and not before); a hands-off boat; the doorways hold.
 *  4. RIVALS. `ai: 'never'` on every route, and three 12-boat races (seeds 1 to 3) in which no rival ever sets a wheel on one.
 *  5. SCENERY (headless build): the named clue prop at every entrance and big enough to read, lit edge markers on both edges of every
 *     route, the stated brightness floor, nothing that flashes, no screen effect, a modest triangle count.
 *
 * Every visual quality (how the interiors read against the glow, whether a clue is seen from 60 m) is NOT VERIFIED here: the tests check
 * the numbers the pictures are built from, never the pictures.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { wrapDelta } from '../src/core/math';
import { KT, createTrackSample, type BoatId, type TrackLayout } from '../src/core/types';
import { patternHz, patternIsSafe, registeredPatterns } from '../src/core/flashSafety';
import { createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { createCalderaLayout } from '../src/tracks/layouts/caldera';
import { CALDERA_ROUTE_BRANCH, CALDERA_ROUTE_DEFS, LEDGE_FEEDER, OBSIDIAN_SLAB, RIG_OPENS_LAP, ROUTE_RING_H, ROUTE_RING_RADIUS, VENT_GATE, calderaRouteGeo, type CalderaRouteKey } from '../src/tracks/layouts/caldera/routes';
import { buildCalderaMain } from '../src/tracks/layouts/caldera/main';
import { SECRET_FACTS } from '../src/tracks/layouts/caldera/secrets';
import { drivePilot, tightestBend, type PilotResult } from '../src/tracks/layouts/ride/routeBuild';
import { DOORWAY_MARGIN, TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import { calderaSecretModules } from '../src/tracks/scenery/caldera/secrets';
import {
  BRIGHTNESS_FLOOR_CD, LAMP_CD, LAMP_COLOR, LAMP_MAX_HZ, LAMP_PULSE_HZ, LAMP_REACH_M, MARKER_INTENSITY, MARKER_LEFT, MARKER_RIGHT,
  MARKER_SPACING_M, MIN_LAMPS, SECRET_PATTERNS, SECRET_TRIANGLE_BUDGET,
} from '../src/tracks/scenery/caldera/secrets/kit';
import { calderaSecretMouths, calderaSecretOmit, ledgeShelfEnd } from '../src/tracks/scenery/caldera/secrets/omit';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { aiRaceSummary, expectCleanRace, runAiRace } from './support/aiRace';
import { expectSecretBar, measureBar } from './support/rideBar';

const layout: TrackLayout = createCalderaLayout();
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const B = CALDERA_ROUTE_BRANCH;
const KEYS: readonly CalderaRouteKey[] = ['tube', 'vent', 'ledge', 'rig', 'obsidian'];
const LEVEL_KEYS: readonly CalderaRouteKey[] = ['tube', 'vent', 'rig', 'obsidian'];
const defOf = (key: CalderaRouteKey) => CALDERA_ROUTE_DEFS.find((d) => d.key === key)!;
const branchOf = (key: CalderaRouteKey) => layout.branches[B[key]]!;
const geo = calderaRouteGeo(buildCalderaMain());
const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
const SPEEDS = [70, 95] as const;
const TURN_IN_M = 70;
/** The vault's claimed entry lies 5 m after its first node (routes.ts ENTRY_SHIFT_M), so its pilot turns in 5 m earlier to turn in at the same place. */
const TURN_IN: Readonly<Partial<Record<CalderaRouteKey, number>>> = { obsidian: TURN_IN_M + 5 };

/** The main node nearest a route node (3D, heights count double) and the node's lateral distance from the main's centre line (+ right). */
function againstMain(n: { x: number; y: number; z: number }) {
  const pn = spline.samples(0);
  let best = Infinity;
  let at = pn[0]!;
  for (const m of pn) {
    const d = (m.x - n.x) ** 2 + (m.z - n.z) ** 2 + (m.y - n.y) ** 2 * 4;
    if (d < best) { best = d; at = m; }
  }
  return { at, u: (n.x - at.x) * at.rx + (n.z - at.z) * at.rz };
}

// ═════════════════════════ 1. data ═════════════════════════

describe('caldera: the five hidden routes (data)', () => {
  it('has five routes as branches 1 to 5 in the brief\'s order, all alternate lines with a secret record', () => {
    expect(layout.branches.length).toBe(6);
    expect(layout.branches.slice(1).map((b) => b.name)).toEqual(['The Lava Tube', 'The Sulfur Works', 'The Geyser Ledge', 'The Toppled Rig', 'The Obsidian Vault']);
    expect(KEYS.map((k) => B[k])).toEqual([1, 2, 3, 4, 5]);
    layout.branches.slice(1).forEach((b, i) => {
      expect(b.kind, b.name).toBe('alt');
      expect(b.closed, b.name).toBe(false);
      expect(b.secret, b.name).toBeDefined();
      expect(b.secret!.name).toBe(b.name);
      expect(b.secret!.id).toBe(CALDERA_ROUTE_DEFS[i]!.secretId);
      expect(b.secret!.petal, `${b.name} petal`).toBe(i);
      expect(b.secret!.ai ?? 'never', `${b.name}: rivals never take it`).toBe('never');
      expect(b.secret!.parent ?? 0, `${b.name} leaves the main loop`).toBe(0);
      expect(b.risk).toBeGreaterThanOrEqual(0);
      expect(b.risk).toBeLessThanOrEqual(1);
      for (const p of b.points) {
        for (const v of [p.x, p.y, p.z, p.w]) expect(Number.isFinite(v)).toBe(true);
        expect(p.w).toBeGreaterThanOrEqual(6);
        expect(p.wall).toBe('hard');
      }
    });
    expect(new Set(layout.branches.map((b) => b.secret?.id).filter(Boolean)).size).toBe(5);
    expect(layout.secretCount).toBe(5);
  });

  it('passes the shared secret bar: at least four routes, at least three kinds of hiding, a clue for each, no rival route', () => {
    const bar = expectSecretBar(layout, SECRET_FACTS);
    expect(bar.count).toBe(5);
    expect(bar.kinds.length).toBeGreaterThanOrEqual(3);
    expect(measureBar(layout, SECRET_FACTS).secrets.problems).toEqual([]);
  });

  it('hides each route its own way: curtain, timed gate, jump, event and panel; one entered by a jump, four along the water', () => {
    expect(SECRET_FACTS.map((f) => f.hiding)).toEqual(['curtain', 'timed', 'jump', 'event', 'panel']);
    expect(new Set(SECRET_FACTS.map((f) => f.hiding)).size).toBe(5);
    expect(SECRET_FACTS.filter((f) => f.entry === 'jump').map((f) => f.id)).toEqual(['geyser-ledge']);
    expect(SECRET_FACTS.filter((f) => f.entry === 'level').length).toBe(4);
  });

  it('keeps the facts in step with the layout: ids, names, entries, the event route\'s lap and its catastrophe', () => {
    for (const f of SECRET_FACTS) {
      const b = layout.branches[f.branch]!;
      expect(b.secret!.id).toBe(f.id);
      expect(b.secret!.name).toBe(f.name);
      expect(f.clue.prop.trim()).not.toBe('');
      expect(f.clue.description.length).toBeGreaterThan(60);
    }
    expect(new Set(SECRET_FACTS.map((f) => f.clue.prop)).size).toBe(5);
    const rig = branchOf('rig');
    expect(rig.catastrophe).toBe('rigCollapse');
    const c = layout.catastrophes.find((x) => x.id === rig.catastrophe);
    expect(c, 'the layout carries the catastrophe that opens the rig route').toBeDefined();
    expect(SECRET_FACTS.find((f) => f.id === 'toppled-rig')!.lap, 'the fact names the catastrophe\'s trigger lap').toBe(c!.triggerLap);
    expect(c!.triggerLap).toBe(RIG_OPENS_LAP);
    for (const k of KEYS) if (k !== 'rig') expect(branchOf(k).catastrophe, `${k} is open from the start`).toBeUndefined();
    for (const f of SECRET_FACTS) if (f.id !== 'toppled-rig') expect(f.lap, `${f.id} opens every lap`).toBeUndefined();
  });

  it('names the stone kicker of the Geyser Ledge by its index in the layout\'s ramp list', () => {
    const feeders = branchOf('ledge').secret!.feederRamps!;
    expect(feeders.length).toBe(1);
    const r = layout.ramps[feeders[0]!]!;
    expect(r, 'the feeder ramp exists').toBeDefined();
    expect(r.branch).toBe(0);
    expect(r.s).toBe(LEDGE_FEEDER.s);
    expect(r.u).toBe(LEDGE_FEEDER.u);
    expect(r.width).toBe(LEDGE_FEEDER.width);
    expect(r.catastrophe).toBeUndefined();
    for (const k of KEYS) if (k !== 'ledge') expect(branchOf(k).secret!.feederRamps, `${k} has no feeder`).toBeUndefined();
  });

  it('has explicit entry and exit on the main loop, in lap order, with a claim and a drive the allowances accept', () => {
    let lastExit = 0;
    for (const k of KEYS) {
      const b = branchOf(k);
      expect(b.entryS, `${k} entry`).toBeDefined();
      expect(b.exitS, `${k} exit`).toBeDefined();
      expect(b.exitS!, k).toBeGreaterThan(b.entryS! + 200);
      expect(b.entryS!, `${k} starts after the one before it ends`).toBeGreaterThan(lastExit);
      lastExit = b.exitS!;
      const info = spline.branchInfo(B[k]);
      expect(info.entryMainS).toBeCloseTo(b.entryS!, 3);
      expect(info.exitMainS).toBeCloseTo(b.exitS!, 3);
      const len = spline.length(B[k]);
      expect(len, `${k} length`).toBeGreaterThan(250);
      expect(len, `${k} length`).toBeLessThan(700);
    }
    expect(lastExit).toBeLessThan(L - 300);
  });

  it('opens each doorway one-sided, where the route\'s own water (half width + 2 m) first lies beyond the main\'s wall', () => {
    for (const k of KEYS) {
      const def = defOf(k);
      const door = branchOf(k).doorway!;
      expect(door, `${k} doorway`).toBeDefined();
      expect(door.side, `${k} side`).toBe(def.side);
      expect([-1, 1]).toContain(door.side);
      expect(door.s1 - door.s0, `${k} window length`).toBeGreaterThanOrEqual(40);
      expect(door.s1 - door.s0, `${k} window length`).toBeLessThanOrEqual(130);
      let first = NaN;
      let sawSide = 0;
      let sawOther = 0;
      for (const n of spline.samples(B[k])) {
        const { at, u } = againstMain(n);
        if (u * def.side > at.w) sawSide++;
        if (u * def.side < -at.w) sawOther++;
        if (Number.isNaN(first) && u * def.side + n.w + DOORWAY_MARGIN > at.w + 0.3) first = at.s;
      }
      expect(sawSide, `${k}: the route does leave on its doorway side`).toBeGreaterThan(0);
      expect(sawOther, `${k}: and never on the other`).toBe(0);
      expect(door.s0, `${k}: the window opens by where the footprint first crosses (${first.toFixed(0)})`).toBeLessThanOrEqual(first + 25);
      expect(door.s1, `${k}: and stays open 30 m past it`).toBeGreaterThanOrEqual(first + 30);
    }
  });

  /** Items of the layout that stand on `branch`. */
  const itemsOn = (branch: number) => ({
    pickups: layout.pickups.filter((p) => p.branch === branch),
    rings: layout.rings.filter((r) => r.branch === branch),
    obstacles: layout.obstacles.filter((o) => o.branch === branch),
    hazards: layout.hazards.filter((h) => h.branch === branch),
    boosters: layout.boosters.filter((o) => o.branch === branch),
    gates: layout.gates.filter((g) => g.branch === branch),
    ramps: layout.ramps.filter((r) => r.branch === branch),
    tunnels: layout.tunnels.filter((t) => t.branch === branch),
    curtains: layout.curtains.filter((c) => c.branch === branch),
  });

  it('puts one gold core, two more pickups and exactly one ring on every route, none within 40 m of an end', () => {
    for (const k of KEYS) {
      const b = B[k];
      const len = spline.length(b);
      const it = itemsOn(b);
      expect(it.pickups.filter((p) => p.kind === 'gold').length, `${k} gold`).toBe(1);
      expect(it.pickups.length, `${k} pickups`).toBeGreaterThanOrEqual(3);
      expect(it.rings.length, `${k} rings`).toBe(1);
      expect(it.rings[0]!.radius).toBe(ROUTE_RING_RADIUS);
      expect(it.rings[0]!.h).toBe(ROUTE_RING_H);
      for (const p of [...it.pickups, ...it.rings]) {
        expect(p.s, `${k} item at ${p.s}`).toBeGreaterThan(40);
        expect(p.s, `${k} item at ${p.s}`).toBeLessThan(len - 40);
        expect(Math.abs(p.u), `${k} item lateral`).toBeLessThanOrEqual(spline.sampleAt(b, p.s, 0, createTrackSample()).halfWidth - 3);
      }
    }
    expect(layout.pickups.filter((p) => p.branch >= 1).length).toBe(15);
    expect(layout.rings.filter((r) => r.branch >= 1).length).toBe(5);
  });

  it('gives every route its own pieces of the ride: obstacles, and route-only hazards, a gate, ramps, breakables, jets or a cave shell', () => {
    for (const k of KEYS) {
      const it = itemsOn(B[k]);
      expect(it.obstacles.length, `${k} obstacles`).toBeGreaterThanOrEqual(2);
      const feeders = branchOf(k).secret!.feederRamps?.length ?? 0; // the ledge's kicker stands on the main loop, named by the route
      const own = [it.hazards.length > 0, it.gates.length > 0, it.ramps.length + feeders > 0, it.boosters.length > 0, it.tunnels.length > 0].filter(Boolean).length;
      expect(own, `${k}: kinds of route-only piece`).toBeGreaterThanOrEqual(2);
      expect(it.curtains, `${k}: no water curtain (it would drench the lens)`).toEqual([]);
      for (const o of it.obstacles) {
        expect(o.s).toBeGreaterThan(40);
        expect(o.s).toBeLessThan(spline.length(B[k]) - 40);
      }
    }
    // the sulfur gate: just inside the mouth, across the whole width of the route's water, on its own cycle
    const gate = layout.gates.find((g) => g.id === VENT_GATE.id)!;
    expect(gate.branch).toBe(B.vent);
    expect(gate.period).toBe(VENT_GATE.period);
    expect(gate.openFraction).toBe(VENT_GATE.openFraction);
    expect(gate.s).toBeGreaterThan(geo.vent.mouthS);
    expect(gate.s - geo.vent.mouthS).toBeLessThan(30);
    expect(gate.width).toBeGreaterThan(geo.vent.w * 1.8);
    // the toppled derrick's railcar and the wrecks exist only once the rig has fallen; the feeder is a ramp on the main loop
    const railcar = itemsOn(B.rig).ramps[0]!;
    expect(railcar.catastrophe).toBe('rigCollapse');
    expect(itemsOn(B.rig).obstacles.every((o) => o.catastrophe === 'rigCollapse')).toBe(true);
    // the obsidian slab: a breakable box flush with the main's right wall across the vault's doorway
    const slab = layout.destructibles.find((d) => d.depth === OBSIDIAN_SLAB.depth && d.kind === OBSIDIAN_SLAB.kind)!;
    expect(slab, 'the slab').toBeDefined();
    expect(slab.branch).toBe(0);
    expect(slab.u).toBeGreaterThan(0);
    expect(Math.abs(slab.s - geo.obsidian.mouthMainS)).toBeLessThan(30);
    // the cave shells: tube, sulfur cavern and vault, from where the footprint has left the main's wall to where it returns
    const caves = layout.tunnels.filter((t) => t.kind === 'cave' && t.branch >= 1);
    expect(caves.map((t) => t.branch).sort()).toEqual([B.tube, B.vent, B.obsidian]);
    for (const t of caves) {
      expect(t.s1 - t.s0, `cave of branch ${t.branch}`).toBeGreaterThan(150);
      expect(t.height).toBeGreaterThanOrEqual(18);
    }
  });

  it('has the clue props of the facts spelled the way the scenery names them, one per route', () => {
    expect(SECRET_FACTS.map((f) => f.clue.prop)).toEqual(['magma-curtain', 'steam-vent', 'geyser-ledge', 'creaking-rig', 'obsidian-slab']);
  });
});

// ═════════════════════════ 2. geometry ═════════════════════════

describe('caldera: the geometry of the routes', () => {
  it('turns no tighter than a 45 m radius, and every route is its own smooth line', () => {
    for (const k of KEYS) {
      const pts = spline.samples(B[k]);
      const bend = tightestBend(pts);
      expect(bend.radius, `${k}: tightest bend`).toBeGreaterThan(45);
    }
  });

  it('starts and ends inside the water it joins: no dead end, no step', () => {
    for (const k of KEYS) {
      const nodes = spline.samples(B[k]);
      const last = nodes[nodes.length - 1]!;
      const { at, u } = againstMain(last);
      expect(Math.abs(u) + last.w, `${k}: the last node (u ${u.toFixed(1)}, w ${last.w}) lies inside the channel it joins (hw ${at.w.toFixed(1)})`).toBeLessThanOrEqual(at.w + 4);
      const surface = at.y + Math.max(-at.w, Math.min(at.w, u)) * at.bankTan;
      expect(Math.abs(last.y - surface), `${k}: and level with its banked water`).toBeLessThan(2);
      if (k === 'ledge') continue; // the ledge is entered by a jump: it starts 11 m up, over the water, on purpose
      const first = nodes[0]!;
      const f = againstMain(first);
      expect(Math.abs(f.u), `${k}: the first node lies inside the main's channel`).toBeLessThanOrEqual(f.at.w);
      const surface0 = f.at.y + Math.max(-f.at.w, Math.min(f.at.w, f.u)) * f.at.bankTan;
      expect(Math.abs(first.y - surface0), `${k}: and level with its water`).toBeLessThan(2);
    }
  });

  it('puts the ledge 8 to 14 m over the water it starts above, so a kicker is what reaches it', () => {
    const first = spline.samples(B.ledge)[0]!;
    const { at, u } = againstMain(first);
    const surface = at.y + Math.max(-at.w, Math.min(at.w, u)) * at.bankTan;
    expect(first.y - surface).toBeGreaterThan(8);
    expect(first.y - surface).toBeLessThan(14);
  });

  it('leaves the stacked ledge to its own shelf: the generic terrain omits exactly its overlapping rows, and no other route\'s', () => {
    const end = ledgeShelfEnd();
    expect(end).toBeGreaterThanOrEqual(30);
    expect(end).toBeLessThan(spline.length(B.ledge) / 2);
    expect(calderaSecretOmit(B.ledge, 0)).toBe(true);
    expect(calderaSecretOmit(B.ledge, end - 1)).toBe(true);
    expect(calderaSecretOmit(B.ledge, end + 1)).toBe(false);
    for (let s = 0; s <= 700; s += 10) {
      for (const k of KEYS) if (k !== 'ledge') expect(calderaSecretOmit(B[k], s), `${k} s ${s}`).toBe(false);
      expect(calderaSecretOmit(0, s), `main s ${s}`).toBe(false);
    }
    // the 12 m / 18 m stacking rules: every ledge row that lies over the main channel (and so stacks on it within 18 m) is omitted
    const len = spline.length(B.ledge);
    let stacked = 0;
    for (const n of spline.samples(B.ledge)) {
      const { at, u } = againstMain(n);
      // (the last 80 m is the junction where the route comes down onto the main, built by the generic terrain like every other merge)
      const over = Math.abs(u) < at.w + n.w - 1 && Math.abs(n.y - at.y) < 18 && n.s < len - 80;
      if (over) stacked++;
      if (over) expect(calderaSecretOmit(B.ledge, n.s), `ledge row s ${n.s.toFixed(0)} stacked ${Math.abs(n.y - at.y).toFixed(1)} m over the main`).toBe(true);
    }
    expect(stacked, 'the ledge does start over the main channel').toBeGreaterThan(3);
  });

  it('names the doorway mouths the terrain must leave open: the four level routes, on their own side, over their own window', () => {
    const mouths = calderaSecretMouths();
    expect(mouths.map((m) => m.key).sort()).toEqual(['obsidian', 'rig', 'tube', 'vent']);
    for (const m of mouths) {
      const door = branchOf(m.key as CalderaRouteKey).doorway!;
      expect(m.side).toBe(door.side);
      expect(m.s1 - m.s0).toBeGreaterThanOrEqual(40);
      expect(Math.min(m.s1, door.s1) - Math.max(m.s0, door.s0), `${m.key}: the cut lies over the doorway window`).toBeGreaterThan(30);
    }
  });
});

// ═════════════════════════ 3. scripted drives ═════════════════════════

const rigFor = (boat: BoatId): Rig => createRig({ layout: createCalderaLayout(), boats: [boat], waves: FLAT_WAVES });

/** Arm the rig catastrophe with the race leader and run until it has landed. */
function land(rig: Rig): boolean {
  const c = rig.layout.catastrophes.find((x) => x.id === 'rigCollapse')!;
  const i = rig.layout.catastrophes.indexOf(c);
  rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
  for (let t = 0; t < 120 * 12 && rig.sim.world.catastrophes[i]!.phase !== 2; t++) rig.run(1);
  return rig.sim.world.catastrophes[i]!.phase === 2;
}

const complete = (r: PilotResult): boolean => r.entered && r.through && r.rejoined && r.resets === 0;
const median = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[a.length >> 1]!;
const label = (res: readonly PilotResult[]): string =>
  res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');

describe('caldera: scripted drives of the level routes from the main loop', () => {
  for (const key of ['tube', 'obsidian'] as const) {
    it(`${defOf(key).name}: every hull at 70 kt and at least five of six drives get in, ride it and rejoin, with no reset`, () => {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of SPEEDS) {
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B[key], start: 'main', approachM: 150, turnInM: TURN_IN[key] ?? TURN_IN_M, maxSeconds: 90 }));
      }
      expect(res.filter((r) => r.kt === 70).every(complete), label(res)).toBe(true);
      expect(res.filter(complete).length, label(res)).toBeGreaterThanOrEqual(5);
      expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
      expect(median(res.map((r) => r.walls)), 'median wall events').toBeLessThanOrEqual(12);
      // the claimed race distance never lurches at a handover (and the session keeps the best it has seen)
      expect(Math.min(...res.map((r) => r.worstProgressStep)), 'worst one-tick step, m').toBeGreaterThanOrEqual(-10);
      expect(Math.max(...res.map((r) => r.bestProgressStep)), 'best one-tick step, m').toBeLessThanOrEqual(15);
    }, 120_000);
  }

  it('The Sulfur Works: the steam gate holds a boat that arrives closed for at most one closed phase, then lets all 24 through with no reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      // four arrival phases of the 8 s cycle: the start is moved back by whole seconds of travel
      for (const phase of [0, 2, 4, 6]) {
        const approach = 150 + phase * kt * KT;
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B.vent, start: 'main', approachM: approach, turnInM: TURN_IN_M, maxSeconds: 90 }));
      }
    }
    expect(res.length).toBe(24);
    const waits = res.map((r) => r.longestSlowSeconds);
    const closed = VENT_GATE.period * (1 - VENT_GATE.openFraction);
    expect(res.filter(complete).length, `through the gate: ${label(res)}`).toBe(24);
    expect(Math.max(...waits), `longest wait under 10 kt, s (the gate is shut ${closed.toFixed(1)} s of every ${VENT_GATE.period})`).toBeLessThanOrEqual(closed + 1);
    expect(res.reduce((s, r) => s + r.resets, 0)).toBe(0);
    // the gate really does close the way in for some of them (it is not a decoration), and others sail through
    expect(waits.filter((w) => w > 0.4).length, 'arrivals that had to wait').toBeGreaterThanOrEqual(2);
    expect(waits.filter((w) => w <= 0.4).length, 'arrivals that did not').toBeGreaterThanOrEqual(2);
    expect(Math.min(...res.map((r) => r.worstProgressStep))).toBeGreaterThanOrEqual(-6);
  }, 200_000);
});

describe('caldera: scripted drives of the Geyser Ledge (a jump)', () => {
  /** The pilot aims at the kicker's lane on the main; a vault (Surge Vault) is timed at the kicker's middle when `vault`. */
  function ledge(boat: BoatId, kt: number, vault: boolean, lane = LEDGE_FEEDER.u): PilotResult {
    const rig = rigFor(boat);
    rig.boats[0]!.fuel = 4;
    let pressed = -1;
    return drivePilot(rig, {
      boat, kt, route: B.ledge, start: 'main', approachM: 110, turnInM: 0, aimU: lane, maxSeconds: 60,
      onTick: (t, rg) => {
        const c = rg.boats[0]!.cursor;
        if (vault && pressed < 0 && c.branch === 0 && c.mainS > LEDGE_FEEDER.s + LEDGE_FEEDER.length / 2 - 6) pressed = t;
        rg.inputs[0]!.jump = pressed >= 0 && t - pressed < 42;
      },
    });
  }

  it('is reached over the kicker: ramp alone at 95 kt, ramp and a timed vault at 70 kt, every hull, and the ride out rejoins the main loop', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) { res.push(ledge(boat, 95, false)); res.push(ledge(boat, 70, true)); }
    expect(res.filter(complete).length, label(res)).toBeGreaterThanOrEqual(5);
    expect(res.filter((r) => r.kt === 95).every(complete), label(res)).toBe(true);
    expect(res.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
    expect(Math.min(...res.map((r) => r.worstProgressStep))).toBeGreaterThanOrEqual(-3);
  }, 120_000);

  it('is NOT reached by driving the water: a boat that misses the kicker finds the wall shut under the ledge', () => {
    for (const boat of HULLS) {
      const r = ledge(boat, 95, false, -20);
      expect(r.entered, `${boat}: got on the ledge without the kicker (${r.end})`).toBe(false);
      expect(r.furthest, boat).toBeLessThan(0.2);
      expect(r.resets, `${boat} resets`).toBe(0);
    }
  }, 120_000);
});

describe('caldera: scripted drives of the Toppled Rig (an event)', () => {
  it('opens only after the rig has fallen: 0 of 6 get in before the collapse, every hull at 70 kt and five of six after it', () => {
    const before: PilotResult[] = [];
    const after: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      before.push(drivePilot(rigFor(boat), { boat, kt, route: B.rig, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 40 }));
      const rig = rigFor(boat);
      expect(land(rig), 'the catastrophe lands').toBe(true);
      after.push(drivePilot(rig, { boat, kt, route: B.rig, start: 'main', approachM: 150, turnInM: TURN_IN_M, maxSeconds: 90 }));
    }
    expect(before.filter((r) => r.entered || r.furthest > 0.1).length, `before the collapse: ${label(before)}`).toBe(0);
    expect(after.filter((r) => r.kt === 70).every(complete), label(after)).toBe(true);
    expect(after.filter(complete).length, label(after)).toBeGreaterThanOrEqual(5);
    expect(after.reduce((s, r) => s + r.resets, 0), 'resets').toBe(0);
    expect(Math.min(...after.map((r) => r.worstProgressStep)), 'worst step').toBeGreaterThanOrEqual(-10);
  }, 200_000);
});

describe('caldera: a hands-off boat and the doorways', () => {
  it('brings a hands-off boat entering at 60 kt to the rejoin, or stops it against a wall, within 25 s', () => {
    for (const key of KEYS) {
      for (const boat of HULLS) {
        const rig = rigFor(boat);
        if (key === 'rig') land(rig);
        const b = B[key];
        const info = rig.spline.branchInfo(b);
        const bs = rig.boats[0]!;
        const start = 24;
        const q = rig.spline.sampleAt(b, start, 0, createTrackSample());
        const yaw = Math.atan2(-q.tx, -q.tz);
        const pitch = Math.atan2(q.ty, Math.hypot(q.tx, q.tz));
        const cy = Math.cos(yaw / 2); const sy = Math.sin(yaw / 2); const cp = Math.cos(pitch / 2); const sp = Math.sin(pitch / 2);
        bs.quaternion.set(cy * sp, sy * cp, -sy * sp, cy * cp);
        bs.yaw = yaw; bs.pitch = pitch; bs.roll = 0;
        bs.position.set(q.cx, q.y + 0.2, q.cz);
        bs.velocity.set(q.tx * 60 * KT, q.ty * 60 * KT, q.tz * 60 * KT);
        bs.angularVelocity.set(0, 0, 0);
        bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
        bs.cursor.branch = b; bs.cursor.s = q.s; bs.cursor.mainS = q.mainS; bs.frozen = false;
        let resets = 0;
        rig.bus.on('reset', () => { resets++; });
        let rejoined = false;
        for (let t = 0; t < 25 * 120 && !rejoined; t++) {
          rig.run(1);
          const c = bs.cursor;
          if (c.branch === 0 && wrapDelta(c.mainS, info.entryMainS, L) > 20) rejoined = true;
        }
        const kt = bs.speed / KT;
        expect(rejoined || kt < 20, `${key} ${boat}: neither rejoined nor stopped after 25 s (${kt.toFixed(0)} kt on b${bs.cursor.branch})`).toBe(true);
        expect(resets, `${key} ${boat} resets`).toBe(0);
      }
    }
  }, 300_000);

  /**
   * Run a boat at the wall of the main loop from main distance s, 7 m inside the wall on `side`, heading 40 degrees toward it (throttle
   * on). True when it ends more than 1.5 m beyond the wall in plan, whichever branch its cursor is on. `stopAt`: the run ends when the
   * boat has reached that main distance (so a boat that starts outside a window is not counted for what it does inside).
   */
  function leaves(boat: BoatId, s: number, side: 1 | -1, kt = 60, stopAt = Infinity, collapse = false): boolean {
    const rig = rigFor(boat);
    if (collapse) land(rig);
    const bs = rig.boats[0]!;
    const q = rig.spline.sampleAt(0, s, 0, createTrackSample());
    const hw = q.halfWidth;
    const u = side * (hw - 7);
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
      let best = Infinity;
      let lat = 0;
      let wHere = 0;
      for (const n of mainNodes) {
        if (Math.abs(wrapDelta(n.s, hint, L)) > 80) continue;
        const d = (bs.position.x - n.x) ** 2 + (bs.position.z - n.z) ** 2 + (bs.position.y - n.y) ** 2 * 4;
        if (d < best) { best = d; lat = ((bs.position.x - n.x) * n.rx + (bs.position.z - n.z) * n.rz) * side; wHere = n.w; }
      }
      if (lat > wHere + 1.5) return true;
    }
    return false;
  }

  it('lets 0 of 24 boats out at four places outside each level doorway, and the opposite wall of the main stays solid inside it', () => {
    for (const key of LEVEL_KEYS) {
      const door = branchOf(key).doorway!;
      const out: Array<readonly [number, number]> = [[door.s0 - 140, door.s0 - 6], [door.s0 - 80, door.s0 - 6], [door.s1 + 8, Infinity], [door.s1 + 60, Infinity]];
      let escapes = 0;
      let runs = 0;
      for (const [s, stopAt] of out) for (const boat of HULLS) for (const kt of SPEEDS) { runs++; if (leaves(boat, s, door.side, kt, stopAt, key === 'rig')) escapes++; }
      expect(runs).toBe(24);
      expect(escapes, `${key}: boats out through the wall outside the doorway`).toBe(0);
      const mid = (door.s0 + door.s1) / 2;
      let wrong = 0;
      for (const boat of HULLS) for (const kt of SPEEDS) if (leaves(boat, mid, (-door.side) as 1 | -1, kt, Infinity, key === 'rig')) wrong++;
      expect(wrong, `${key}: the opposite wall at the doorway`).toBe(0);
      // the control: the same push at the route's own mouth DOES get a boat out (so "0 of 24" means the wall holds, not that the probe is blind)
      let through = 0;
      for (const boat of HULLS) if (leaves(boat, geo[key].mouthMainS - 20, door.side, 60, Infinity, key === 'rig')) through++;
      expect(through, `${key}: boats pushed into the wall at its mouth that got out`).toBeGreaterThanOrEqual(2);
    }
  }, 300_000);

  it('keeps the wall shut in front of the rig route until the collapse, and in front of the ledge always (a jump is the way in)', () => {
    const rigDoor = branchOf('rig').doorway!;
    const ledgeDoor = branchOf('ledge').doorway!;
    let before = 0;
    let ledgeWalk = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) {
      // heading for the route's own water is the strongest case: the middle of the window, pushing into the wall on its side
      if (leaves(boat, (rigDoor.s0 + rigDoor.s1) / 2, rigDoor.side, kt)) before++;
      if (leaves(boat, (ledgeDoor.s0 + ledgeDoor.s1) / 2, ledgeDoor.side, kt)) ledgeWalk++;
    }
    expect(before, 'boats through the rig wall before the collapse').toBe(0);
    expect(ledgeWalk, 'boats through the wall under the ledge').toBe(0);
  }, 120_000);

  it('lets boats out inside the window when they head for the route\'s own water (the four level routes, the rig after its collapse)', () => {
    for (const key of LEVEL_KEYS) {
      const g = geo[key];
      const nodes = spline.samples(B[key]);
      const start = nodes.find((n) => n.s >= g.mouthS - 10)!;
      const info = spline.branchInfo(B[key]);
      let out = 0;
      let runs = 0;
      for (const boat of HULLS) for (const kt of [60, 90]) {
        runs++;
        const rig = rigFor(boat);
        if (key === 'rig') land(rig);
        const bs = rig.boats[0]!;
        const q = rig.spline.sampleAt(B[key], start.s, 0, createTrackSample());
        const yaw = Math.atan2(-q.tx, -q.tz);
        bs.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        bs.yaw = yaw; bs.pitch = 0; bs.roll = 0;
        bs.position.set(q.cx, q.y + 0.2, q.cz);
        bs.velocity.set(q.tx * kt * KT, 0, q.tz * kt * KT);
        bs.angularVelocity.set(0, 0, 0);
        bs.prevPosition.copy(bs.position); bs.prevQuaternion.copy(bs.quaternion);
        // the cursor is still on the main loop: the boat has not yet left its wall
        const m = rig.spline.project(bs.position.x, bs.position.y, bs.position.z, { branch: 0, s: info.entryMainS, mainS: info.entryMainS }, createTrackSample());
        bs.cursor.branch = 0; bs.cursor.s = m.branch === 0 ? m.s : info.entryMainS; bs.cursor.mainS = bs.cursor.s; bs.frozen = false;
        for (let t = 0; t < 120 * 4; t++) { rig.inputs[0]!.throttle = 1; rig.run(1); if (bs.cursor.branch === B[key]) break; }
        if (bs.cursor.branch === B[key]) out++;
      }
      expect(out, `${key}: boats that got out inside the window`).toBeGreaterThanOrEqual(runs - 1);
    }
  }, 200_000);
});

// ═════════════════════════ 4. rivals ═════════════════════════

describe('caldera: rivals never take a hidden route', () => {
  it('marks every route ai never (or leaves it unset, which means never), so no rival\'s cursor is ever moved onto one', () => {
    for (const k of KEYS) expect(branchOf(k).secret!.ai ?? 'never').toBe('never');
    expect(spline.hasDoorways).toBe(true);
    // a rival hull gets no hole in the wall: the doorway test refuses it wherever the window is
    for (const k of KEYS) {
      const g = geo[k];
      const door = branchOf(k).doorway!;
      const n = spline.samples(B[k]).find((x) => x.s >= g.mouthS + 6)!;
      const mid = (door.s0 + door.s1) / 2;
      expect(spline.doorwayOpen(0, mid, door.side, n.x, n.y, n.z, undefined, true), `${k}: a rival at the mouth`).toBe(false);
    }
  });

  for (const seed of [1, 2, 3]) {
    it(`finishes a 12-boat, 3-lap race on seed ${seed} with nobody on a hidden route, no reset and nobody stuck`, () => {
      const r = runAiRace(createCalderaLayout(), { seed });
      // eslint-disable-next-line no-console
      console.log(aiRaceSummary(r, 'caldera'));
      expect(r.secretBranch, 'rivals seen on a hidden route (boat:branch:lap)').toEqual([]);
      expectCleanRace(r);
    }, 300_000);
  }
});

// ═════════════════════════ 5. scenery ═════════════════════════

interface Post { readonly color: string; readonly intensity: number; readonly x: number; readonly y: number; readonly z: number }

/** Build the hidden routes' scenery headlessly, recording the lights and the lit posts as the modules add them. */
function buildScenery() {
  const sp = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline: sp, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const lamps: LightSource[] = [];
  const pool = parts.ctx.lights;
  const addLight = pool.add.bind(pool);
  pool.add = (source: LightSource): LightSource => { lamps.push(source); return addLight(source); };
  const posts: Post[] = [];
  const kit = parts.ctx.kit;
  const emissive = kit.emissive.bind(kit);
  const watched = new WeakSet<object>();
  kit.emissive = (color: string, intensity: number, x: number, z: number) => {
    const sink = emissive(color, intensity, x, z);
    if (watched.has(sink)) return sink;
    watched.add(sink);
    // a lantern's glass is placed with add(shape, matrix): the matrix carries where it stands
    const add = sink.add.bind(sink);
    sink.add = ((shape: THREE.BufferGeometry, at: THREE.Matrix4) => {
      posts.push({ color, intensity, x: at.elements[12]!, y: at.elements[13]!, z: at.elements[14]! });
      return add(shape, at) as never;
    }) as typeof sink.add;
    return sink;
  };
  for (const m of calderaSecretModules) m(parts.ctx);
  parts.kit.flush(parts.root);
  parts.root.updateMatrixWorld(true);
  let triangles = 0;
  const named: THREE.Object3D[] = [];
  parts.root.traverse((o) => {
    if (o.name) named.push(o);
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      const g = m.geometry as THREE.BufferGeometry;
      triangles += g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
    }
  });
  return { parts, spline: sp, lamps, posts, triangles, named };
}

describe('caldera: the scenery of the hidden routes (headless build)', () => {
  const built = buildScenery();
  const nearestRoute = (x: number, y: number, z: number, branch: number): { s: number; u: number; d: number } => {
    let best = Infinity;
    let at = built.spline.samples(branch)[0]!;
    for (const n of built.spline.samples(branch)) {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2 + (n.y - y) ** 2 * 0.25;
      if (d < best) { best = d; at = n; }
    }
    return { s: at.s, u: (x - at.x) * at.rx + (z - at.z) * at.rz, d: Math.sqrt(best) };
  };

  it('builds a named clue prop at the entrance of every route, standing within reach of it', () => {
    for (const f of SECRET_FACTS) {
      const key = KEYS[SECRET_FACTS.indexOf(f)]!;
      const props = built.named.filter((o) => o.name.startsWith(`${f.clue.prop}:`) && !o.name.includes(':route:'));
      expect(props.length, `scenery named "${f.clue.prop}:..."`).toBeGreaterThanOrEqual(1);
      // the entrance: the mouth of a level route; the kicker of the jump route (the ridge it throws a boat onto starts 56 m past it)
      const g = geo[key];
      const entrance = key === 'ledge'
        ? (() => { const q = built.spline.sampleAt(0, LEDGE_FEEDER.s, LEDGE_FEEDER.u, createTrackSample()); return new THREE.Vector3(q.cx + q.rx * LEDGE_FEEDER.u, q.y, q.cz + q.rz * LEDGE_FEEDER.u); })()
        : (() => { const n = built.spline.samples(B[key]).find((x) => x.s >= g.mouthS)!; return new THREE.Vector3(n.x, n.y, n.z); })();
      const reach = key === 'ledge' ? 90 : 40;
      let nearest = Infinity;
      for (const o of props) {
        const box = new THREE.Box3().setFromObject(o);
        if (box.isEmpty()) continue;
        nearest = Math.min(nearest, box.distanceToPoint(entrance));
      }
      expect(nearest, `${f.clue.prop}: distance from the entrance to the nearest clue object, m`).toBeLessThanOrEqual(reach);
    }
  });

  it('makes every clue big enough to read from 60 m: a lit or moving face at least 8 m across or tall', () => {
    for (const f of SECRET_FACTS) {
      const box = new THREE.Box3();
      for (const o of built.named.filter((x) => x.name.startsWith(`${f.clue.prop}:`) && !x.name.includes(':route:'))) box.union(new THREE.Box3().setFromObject(o));
      const size = box.getSize(new THREE.Vector3());
      expect(Math.max(size.x, size.y, size.z), `${f.clue.prop} largest extent, m`).toBeGreaterThanOrEqual(8);
      // at 60 m, 8 m subtends 7.6 degrees: ten times the eye's resolution of a lit shape
      expect(Math.atan2(Math.max(size.x, size.y, size.z), 60) * (180 / Math.PI), `${f.clue.prop} angle at 60 m`).toBeGreaterThan(7);
    }
  });

  it('names the rig\'s clue twice (standing derrick, fallen derrick) and shows each only in its own phase of the collapse', () => {
    const up = built.named.find((o) => o.name === 'creaking-rig:derrick')!;
    const down = built.named.find((o) => o.name === 'creaking-rig:fallen')!;
    expect(up).toBeDefined();
    expect(down).toBeDefined();
    const rig = rigFor('valkyrie');
    const ci = rig.layout.catastrophes.findIndex((c) => c.id === 'rigCollapse');
    const camera = new THREE.PerspectiveCamera();
    const tick = (): void => { for (const d of built.parts.dynamics) d.update(1 / 60, rig.sim.time, camera, rig.sim.world); };
    tick();
    expect(rig.sim.world.catastrophes[ci]!.phase).toBe(0);
    expect(up.visible, 'standing before the collapse').toBe(true);
    expect(down.visible, 'fallen is not there before').toBe(false);
    expect(land(rig)).toBe(true);
    tick();
    expect(up.visible, 'standing derrick gone after').toBe(false);
    expect(down.visible, 'fallen derrick lies across the bank after').toBe(true);
  });

  it('dresses the obsidian slab with its own clue and takes the dressing away the moment the slab is smashed', () => {
    const slabIdx = layout.destructibles.findIndex((d) => d.depth === OBSIDIAN_SLAB.depth && d.kind === OBSIDIAN_SLAB.kind);
    const wall = built.named.find((o) => o.name === 'obsidian-slab:wall')!;
    expect(wall).toBeDefined();
    const rig = rigFor('valkyrie');
    const camera = new THREE.PerspectiveCamera();
    for (const d of built.parts.dynamics) d.update(1 / 60, 0, camera, rig.sim.world);
    expect(wall.visible).toBe(true);
    rig.sim.world.destroyed[slabIdx] = 1;
    for (const d of built.parts.dynamics) d.update(1 / 60, 0, camera, rig.sim.world);
    expect(wall.visible, 'hidden once smashed').toBe(false);
    rig.sim.world.destroyed[slabIdx] = 0;
  });

  it('lights both edges of every route for its whole length: a post every 14 m or less, cool white left and amber right', () => {
    for (const k of ['tube', 'vent', 'ledge', 'obsidian'] as const) {
      const b = B[k];
      const len = built.spline.length(b);
      for (const [color, side] of [[MARKER_LEFT, -1], [MARKER_RIGHT, 1]] as const) {
        const mine = built.posts.filter((p) => p.color === color && nearestRoute(p.x, p.y, p.z, b).d < geo[k].w + 3);
        expect(mine.length, `${k} ${side < 0 ? 'left' : 'right'} posts`).toBeGreaterThanOrEqual(Math.floor((len - 16) / MARKER_SPACING_M) - 1);
        const at = mine.map((p) => nearestRoute(p.x, p.y, p.z, b));
        for (const a of at) {
          expect(a.u * side, `${k}: a ${side < 0 ? 'left' : 'right'} post stands on its own edge`).toBeGreaterThan(0);
          expect(Math.abs(a.u), `${k}: and just inside the water`).toBeGreaterThan(geo[k].w - 6);
        }
        const ss = at.map((a) => a.s).sort((x, y) => x - y);
        expect(ss[0]!, `${k}: first post`).toBeLessThanOrEqual(20);
        expect(ss[ss.length - 1]!, `${k}: last post`).toBeGreaterThanOrEqual(len - 8 - MARKER_SPACING_M - 2);
        for (let i = 1; i < ss.length; i++) expect(ss[i]! - ss[i - 1]!, `${k}: gap between posts at ${ss[i]!.toFixed(0)} m`).toBeLessThanOrEqual(MARKER_SPACING_M * 1.3);
        for (const p of mine) expect(p.intensity).toBeGreaterThanOrEqual(MARKER_INTENSITY);
      }
    }
    // the rig's posts exist only after the collapse: a hidden group of meshes, not part of the always-drawn kit
    const posts = built.named.find((o) => o.name === 'creaking-rig:route:posts')!;
    expect(posts, 'the rig route\'s posts').toBeDefined();
    let tris = 0;
    posts.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) tris += (m.geometry as THREE.BufferGeometry).index!.count / 3; });
    expect(tris, 'two rows of boxes every 14 m').toBeGreaterThanOrEqual(12 * 2 * Math.floor((built.spline.length(B.rig) - 16) / MARKER_SPACING_M) * 0.9);
  });

  it('keeps every interior above the stated brightness floor: at least three magma lamps per route, none dimmer than the floor', () => {
    expect(BRIGHTNESS_FLOOR_CD).toBeGreaterThan(300);
    const rig = rigFor('valkyrie');
    const camera = new THREE.PerspectiveCamera();
    expect(land(rig)).toBe(true);
    for (const d of built.parts.dynamics) d.update(1 / 60, 0, camera, rig.sim.world);
    for (const k of KEYS) {
      const b = B[k];
      const mine = built.lamps.filter((l) => l.color === LAMP_COLOR && l.distance === LAMP_REACH_M && nearestRoute(l.x, l.y, l.z, b).d < 14);
      expect(mine.length, `${k} lamps`).toBeGreaterThanOrEqual(MIN_LAMPS);
      for (const l of mine) {
        expect(l.intensity, `${k} lamp level`).toBeGreaterThanOrEqual(LAMP_CD);
        // the dimmest the lamp ever is (its pulse never drops below 1 - depth), once the route is live (the rig's burn only after the collapse)
        let lowest = Infinity;
        for (let t = 0; t < 12; t += 0.02) lowest = Math.min(lowest, l.intensity * (l.pulse ? l.pulse(t) : 1));
        expect(lowest, `${k} dimmest lamp, cd`).toBeGreaterThanOrEqual(BRIGHTNESS_FLOOR_CD - 1e-6);
      }
    }
  });

  it('burns no light of the rig route until the collapse: nothing of it is on screen beforehand', () => {
    const fresh = buildScenery();
    const mine = fresh.lamps.filter((l) => l.color === LAMP_COLOR && nearestRoute(l.x, l.y, l.z, B.rig).d < 14 && l.pulse);
    expect(mine.length).toBeGreaterThanOrEqual(MIN_LAMPS);
    for (const l of mine) for (let t = 0; t < 10; t += 0.5) expect(l.pulse!(t), 'a lamp of the closed rig route').toBe(0);
    const posts = fresh.named.find((o) => o.name === 'creaking-rig:route:posts')!;
    expect(posts.visible, 'its posts are hidden until the collapse').toBe(false);
  });

  it('pulses nothing fast: lamps breathe at 0.35 Hz, every registered pattern is safe, no light is a strobe', () => {
    expect(LAMP_PULSE_HZ).toBeLessThan(LAMP_MAX_HZ);
    for (const l of built.lamps) {
      if (!l.pulse) continue;
      // count the rises of the level over 20 s: a smooth breath, well under 2.5 per second
      let peaks = 0;
      let prev = l.pulse(0);
      let prevD = 0;
      for (let t = 0.01; t < 20; t += 0.01) {
        const v = l.pulse(t);
        const d = v - prev;
        if (prevD > 0 && d <= 0) peaks++;
        prevD = d;
        prev = v;
      }
      expect(peaks / 20, 'lamp pulses per second').toBeLessThan(LAMP_MAX_HZ);
    }
    const mine = Object.values(SECRET_PATTERNS);
    expect(mine.length).toBeGreaterThanOrEqual(5);
    for (const p of mine) {
      expect(registeredPatterns().some((r) => r.name === p.name), `${p.name} registered with core/flashSafety`).toBe(true);
      expect(patternIsSafe(p), `${p.name} is within the limits (contrast ${p.contrast}, area ${p.area}, ${patternHz(p).toFixed(2)} Hz)`).toBe(true);
    }
  });

  it('adds no screen effect: no sprite, no overlay drawn over the scene, no water curtain, nothing that is text', () => {
    expect(layout.curtains.filter((c) => c.branch >= 1)).toEqual([]);
    built.parts.root.traverse((o) => {
      expect((o as THREE.Sprite).isSprite, `${o.name} is a sprite`).not.toBe(true);
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) expect((mat as THREE.Material).depthTest, `${o.name || m.type} draws over the scene`).not.toBe(false);
      }
      expect(o.name.toLowerCase(), 'overlay / text names').not.toMatch(/overlay|vignette|filter|label|warning|text/);
    });
  });

  it('stays modest: the hidden routes\' scenery is under 30 % of the course\'s scenery budget, and every group is culled by distance', () => {
    expect(built.triangles, `triangles (${built.triangles.toFixed(0)}) against the ceiling`).toBeLessThan(SECRET_TRIANGLE_BUDGET);
    expect(built.triangles).toBeGreaterThan(2000);
    expect(built.parts.dynamics.length).toBeGreaterThanOrEqual(5);
    for (const d of built.parts.dynamics) {
      expect(d.bounds, 'a dynamic part carries its bounds').toBeDefined();
      expect(d.bounds!.cullDist).toBeGreaterThanOrEqual(300);
    }
  });

  it('builds nothing on a layout without the routes (a stand-in course)', () => {
    const bare: TrackLayout = { ...layout, branches: [layout.branches[0]!] };
    const sp = new TrackSpline(bare.branches);
    const parts = createBuildContext({ layout: bare, spline: sp, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    for (const m of calderaSecretModules) m(parts.ctx);
    expect(parts.dynamics.length).toBe(0);
  });
});
