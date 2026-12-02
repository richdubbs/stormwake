/**
 * Ride engine core (build part 1 of the Synesthesia ride): the contract types, the grid-trap fix behind the layout
 * flag, the one-sided doorway, the song-locked gate phase, routeOpen(i), and the proof that the courses without hidden
 * routes (Solaris Cove, Ironvale Spillway) project exactly as before.
 *
 *  - AC-17  doorway: outside a doorway 0 of 24+ boats leave the channel, inside one at least 23 of 24 do, and the
 *           opposite wall stays solid (minimap hiding is the AI/minimap part's test)
 *  - AC-23  differential: TrackSpline.project and TrackProjector.project agree with a frozen copy of the pre-ride
 *           algorithm on 100000 random queries in all (50000 on each course), Solaris and Ironvale
 *  - AC-24  grid trap: the engine-report capture (an unrelated deck 25 m and 60 m above, level, and 20 m below an open
 *           edge) reproduces without the flag and never happens with it
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createChaseCameraRig } from '../src/camera/ChaseCameraRig';
import {
  BAR_S, BEAT_S, BEATS_PER_BAR, PHRASE_BEATS, SONG_OFFSET_S, TICKS_PER_BEAT, TICK_HZ, songBeatAt,
} from '../src/core/beatClock';
import { EventBus, type GameEvent, type GameEventType } from '../src/core/EventBus';
import { DEG, clamp, createRng, lerp, smoothstep, wrap, wrapAngle, wrapDelta } from '../src/core/math';
import { createBoatState } from '../src/core/state';
import {
  KT, createTrackCursor, createTrackSample, createWaterSample,
  type BoatId, type BoatState, type BranchDef, type CatastropheDef, type CurtainDef, type DoorwayDef, type GateDef,
  type SecretDef, type SplinePoint, type TrackCursor, type TrackLayout, type TrackSample, type WallKind,
  type WaterSampler,
} from '../src/core/types';
import type { NetSimulation } from '../src/net/contracts';
import type { Simulation } from '../src/physics/Simulation';
import { GATE_EASE, GATE_PASSABLE, GATE_PHASE, gateIsOpenAt } from '../src/physics/world/gates';
import { TrackProjector } from '../src/physics/TrackProjector';
import { createFlatLayout, createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import {
  CURSOR_SCAN_NODES, DOORWAY_ABOVE, DOORWAY_BELOW, DOORWAY_MARGIN, TrackSpline, type SplineNode,
} from '../src/tracks/TrackSpline';

// ───────────────────────────── shared synthetic courses ─────────────────────────────

/** Half width of the doorway test channel, m. The main loop is a straight along -Z (x = u, z = -s) closed by two turns. */
const HW = 26;
const STRIP_M = 2600;
/** The doorway route leaves the main at s = ROUTE_S0 and moves out to u = 70 over ROUTE_RUN metres. */
const ROUTE_S0 = 1000;
const ROUTE_RUN = 260;
const ROUTE_LEN = 700;
const routeU = (s: number): number => 6 + 64 * smoothstep(0, 1, (s - ROUTE_S0) / ROUTE_RUN);

const SECRET: SecretDef = { id: 'test-route', name: 'Test Route', petal: 0 };

interface DoorOpts {
  wall?: WallKind;
  door?: DoorwayDef | null; // null: no doorway field at all
  secret?: boolean; // default true
  catastrophe?: boolean; // the route opens only once a catastrophe has landed
  hunter?: boolean; // rivals may use it (SecretDef.ai)
}

const DOOR: DoorwayDef = { s0: 1020, s1: 1130, side: 1 };

/** The straight strip with one route leaving its right-hand wall (the main loop is walled with `wall`). */
function doorLayout(o: DoorOpts = {}): TrackLayout {
  const base = createFlatLayout(STRIP_M, HW);
  const wall = o.wall ?? 'hard';
  const main: BranchDef = { ...base.branches[0]!, points: base.branches[0]!.points.map((p) => ({ ...p, wall })) };
  const points: SplinePoint[] = [];
  for (let s = ROUTE_S0; s <= ROUTE_S0 + ROUTE_LEN; s += 20) points.push({ x: routeU(s), y: 0, z: -s, w: 11, wall: 'soft', waves: 0 });
  const route: BranchDef = {
    name: 'Door Route', kind: 'alt', closed: false, risk: 0.5, targetSpeedKt: 120, points,
    entryS: ROUTE_S0, exitS: ROUTE_S0 + ROUTE_LEN,
    ...(o.secret === false ? {} : { secret: o.hunter ? { ...SECRET, ai: 'hunter' as const } : SECRET }),
    ...(o.door === null ? {} : { doorway: o.door ?? DOOR }),
    ...(o.catastrophe ? { catastrophe: 'door-opens' } : {}),
  };
  const layout: TrackLayout = { ...base, branches: [main, route] };
  if (o.catastrophe) {
    const far: CatastropheDef = {
      id: 'door-opens', name: 'Door Opens', kind: 'barge', triggerLap: 9, triggerS: 0, impactDelay: 1,
      x: 4000, y: 0, z: 4000, dirX: 1, dirZ: 0, waves: [],
    };
    layout.catastrophes = [far];
  }
  return layout;
}

// ───────────────────────────── a scripted pilot ─────────────────────────────

const HULLS: readonly BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
const SPEEDS_KT: readonly number[] = [70, 95];
const LOOKAHEAD = 40;
const tmpQ = createTrackSample();

interface Trial {
  hull: BoatId;
  kt: number;
  s: number; // main distance to start at
  u: number; // lateral start
  /** Lateral coordinate of the point the pilot steers at, `LOOKAHEAD` m further along. */
  aim: (s: number) => number;
  /** The trial ends when the boat's main-line distance passes this. */
  endS: number;
  /** Initial heading off the track, degrees, + = toward the left. */
  yawDeg?: number;
}

interface Outcome { out: boolean; outS: number; branchAtEnd: number; maxU: number; scrapeTicks: number }

/** Pure pursuit on the straight: x is u, -z is s. */
function drive(layout: TrackLayout, t: Trial, prep?: (rig: Rig) => void): Outcome {
  const rig = createRig({ layout, waves: FLAT_WAVES, boats: [t.hull] });
  prep?.(rig);
  const b = rig.boats[0]!;
  const input = rig.inputs[0]!;
  rig.spline.sampleAt(0, t.s, t.u, tmpQ);
  const yaw = Math.atan2(-tmpQ.tx, -tmpQ.tz) + (t.yawDeg ?? 0) * DEG;
  b.position.set(tmpQ.cx + tmpQ.rx * t.u, tmpQ.y + 0.15, tmpQ.cz + tmpQ.rz * t.u);
  b.prevPosition.copy(b.position);
  b.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
  b.prevQuaternion.copy(b.quaternion);
  b.velocity.set(-Math.sin(yaw) * t.kt * KT, 0, -Math.cos(yaw) * t.kt * KT);
  b.angularVelocity.set(0, 0, 0);
  b.cursor.branch = 0;
  b.cursor.s = t.s;
  b.cursor.mainS = t.s;
  b.frozen = false;
  b.fuel = 0;
  const target = t.kt * KT;
  const out: Outcome = { out: false, outS: 0, branchAtEnd: 0, maxU: -Infinity, scrapeTicks: 0 };
  const maxTicks = 20 * TICK_HZ;
  for (let k = 0; k < maxTicks; k++) {
    const sB = -b.position.z;
    if (sB > t.endS) break;
    const dx = t.aim(sB + LOOKAHEAD) - b.position.x;
    const dz = -LOOKAHEAD;
    const heading = b.speed > 5 ? Math.atan2(-b.velocity.x, -b.velocity.z) : b.yaw;
    input.steer = clamp(-wrapAngle(Math.atan2(-dx, -dz) - heading) * 2.5, -1, 1);
    input.throttle = clamp(0.55 + (target - b.speed) * 0.2, 0, 1);
    input.brake = b.speed > target + 6 ? 0.6 : 0;
    rig.run(1);
    out.maxU = Math.max(out.maxU, b.position.x);
    if (b.wallContact > 0) out.scrapeTicks++;
    if (!out.out && (b.cursor.branch !== 0 || Math.abs(b.sample.u) > b.sample.halfWidth + 0.02)) {
      out.out = true;
      out.outS = -b.position.z;
    }
  }
  out.branchAtEnd = b.cursor.branch;
  return out;
}

/** Follow the route's own centreline from the main, from four lateral starts: 3 hulls x 2 speeds x 4 = 24 trials. */
function followRoute(layout: TrackLayout, lateral: readonly number[] = [-14, -5, 5, 14], prep?: (rig: Rig) => void): Outcome[] {
  const res: Outcome[] = [];
  for (const hull of HULLS) {
    for (const kt of SPEEDS_KT) {
      for (const u of lateral) {
        res.push(drive(layout, { hull, kt, s: 940, u, aim: routeU, endS: 1240 }, prep));
      }
    }
  }
  return res;
}

/** Start beside a wall and steer hard into it, from each of `starts`, until the main distance passes `stop(start)`. */
function hitWall(
  layout: TrackLayout, side: 1 | -1, starts: readonly number[], stop: (s: number) => number,
  prep?: (rig: Rig) => void,
): Outcome[] {
  const res: Outcome[] = [];
  for (const s of starts) {
    for (const hull of HULLS) {
      for (const kt of SPEEDS_KT) {
        res.push(drive(layout, {
          hull, kt, s, u: side * (HW - 6), aim: () => side * (HW + 60), endS: stop(s), yawDeg: -side * 14,
        }, prep));
      }
    }
  }
  return res;
}

const exits = (r: readonly Outcome[]): number => r.filter((o) => o.out).length;
/** Every one of these boats really was driven into the wall (it scraped for at least 12 ticks, a tenth of a second). */
const allScraped = (r: readonly Outcome[]): boolean => r.every((o) => o.scrapeTicks >= 12);

/** Land the route's catastrophe at once (the host's own call: the sim applies it on its next tick). */
const openDoor = (rig: Rig): void => {
  (rig.sim as unknown as NetSimulation).applyCatastrophe(0, 0, 0);
};

// ───────────────────────────── the contract types ─────────────────────────────

describe('contract types (written once for every part of the ride)', () => {
  it('describe a hidden route, a doorway, a song-locked gate, a styled curtain and a versioned course', () => {
    const door = { s0: 440, s1: 505, side: 1 } satisfies DoorwayDef;
    const secret = {
      id: 'rabbit', name: 'The Rabbit Hole', petal: 0, ai: 'never', parent: 0, feederRamps: [1], swellOptOut: true,
    } satisfies SecretDef;
    const gate = {
      branch: 1, s: 6, u: 0, id: 'iris', width: 20, height: 14, period: 6.4, openFraction: 0.5, phaseBeats: 8, style: 'iris',
    } satisfies GateDef;
    const curtain = { branch: 1, s: 12, u: 0, width: 18, height: 9, style: 'waterfall' } satisfies CurtainDef;
    const versioned = { recordVersion: 2, secretCount: 10 } satisfies Pick<TrackLayout, 'recordVersion' | 'secretCount'>;
    const branch: BranchDef = {
      name: 'x', kind: 'alt', closed: false, points: [], risk: 0, targetSpeedKt: 100, secret, doorway: door,
    };
    expect(branch.secret?.petal).toBe(0);
    expect(branch.doorway?.side).toBe(1);
    expect(gate.phaseBeats).toBe(8);
    expect(curtain.style).toBe('waterfall');
    expect(versioned.recordVersion).toBe(2);
    // an older layout needs none of it
    for (const id of ['solaris', 'ironvale'] as const) {
      const layout = getTrackLayout(id);
      expect(layout.recordVersion).toBeUndefined();
      expect(layout.secretCount).toBeUndefined();
      for (const br of layout.branches) {
        expect(br.secret).toBeUndefined();
        expect(br.doorway).toBeUndefined();
      }
      for (const g of layout.gates) expect(g.phaseBeats).toBeUndefined();
      for (const c of layout.curtains) expect(c.style).toBeUndefined();
    }
  });

  it("the event bus carries 'secret' (value = petal, other = branch, text = name)", () => {
    const bus = new EventBus();
    const seen: GameEvent[] = [];
    bus.on('secret', (e) => seen.push({ ...e }));
    const type: GameEventType = 'secret';
    bus.emit(type, 0, 3, { x: 1, y: 2, z: 3 }, 0, 4, 'The Third Eye');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ type: 'secret', boat: 0, value: 3, other: 4, text: 'The Third Eye', x: 1, y: 2, z: 3 });
  });

  it('the layout flag (cursorAssist) is on for a course with a secret or a doorway and off for Solaris and Ironvale', () => {
    for (const id of ['solaris', 'ironvale'] as const) {
      const spline = new TrackSpline(getTrackLayout(id).branches);
      expect(spline.cursorAssist).toBe(false);
      expect(spline.hasDoorways).toBe(false);
    }
    expect(new TrackSpline(doorLayout({ secret: true, door: null }).branches).cursorAssist).toBe(true);
    expect(new TrackSpline(doorLayout({ secret: false, door: DOOR }).branches).cursorAssist).toBe(true);
    const plain = new TrackSpline(doorLayout({ secret: false, door: null }).branches);
    expect(plain.cursorAssist).toBe(false);
    expect(plain.hasDoorways).toBe(false);
    expect(new TrackSpline(doorLayout().branches).hasDoorways).toBe(true);
  });

  it('refuses a doorway that cannot work', () => {
    const bad = (door: DoorwayDef, secret?: SecretDef): (() => TrackSpline) => () => {
      const layout = doorLayout({ door });
      const route = layout.branches[1]!;
      layout.branches[1] = { ...route, secret: secret ?? route.secret! };
      return new TrackSpline(layout.branches);
    };
    expect(bad({ s0: 1020, s1: 1130, side: 0 as unknown as 1 })).toThrow(/side/);
    expect(bad(DOOR, { ...SECRET, parent: 1 })).toThrow(/parent/); // its own parent
    expect(bad(DOOR, { ...SECRET, parent: 7 })).toThrow(/parent/);
    expect(bad(DOOR)).not.toThrow();
    // a window on the main loop may wrap past the start line; one on an open route (a route off a route) may not
    expect(bad({ s0: 1130, s1: 1020, side: 1 })).not.toThrow();
    const child = (door: DoorwayDef): (() => TrackSpline) => () => {
      const layout = doorLayout();
      const parent = layout.branches[1]!;
      const route: BranchDef = {
        ...parent, name: 'Child', secret: { ...SECRET, id: 'child', parent: 1 }, doorway: door,
        points: parent.points.map((p) => ({ ...p, x: p.x + 40 })),
      };
      return new TrackSpline([layout.branches[0]!, parent, route]);
    };
    expect(child({ s0: 100, s1: 200, side: 1 })).not.toThrow();
    expect(child({ s0: 200, s1: 100, side: 1 })).toThrow(/s0 < s1/);
  });
});

// ───────────────────────────── AC-23: the old courses project as before ─────────────────────────────

/**
 * A frozen copy of TrackSpline.project() as it was at v0.2.0 (before the grid-trap fix and doorways), on the public
 * node lists. The new code must agree with it exactly on every course without hidden routes.
 */
class LegacyProjector {
  private readonly grid = new Map<number, number[]>();
  private readonly lists: readonly (readonly Readonly<SplineNode>[])[];
  readonly out = { branch: 0, s: 0, u: 0, mainS: 0 };

  constructor(private readonly spline: TrackSpline) {
    const lists: (readonly Readonly<SplineNode>[])[] = [];
    const key = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);
    for (let b = 0; b < spline.branchCount; b++) {
      const list = spline.samples(b);
      lists.push(list);
      for (let i = 0; i < list.length; i++) {
        const node = list[i]!;
        const r = node.w + 18;
        const x0 = Math.floor((node.x - r) / 32);
        const x1 = Math.floor((node.x + r) / 32);
        const z0 = Math.floor((node.z - r) / 32);
        const z1 = Math.floor((node.z + r) / 32);
        for (let ix = x0; ix <= x1; ix++) {
          for (let iz = z0; iz <= z1; iz++) {
            let cell = this.grid.get(key(ix, iz));
            if (!cell) this.grid.set(key(ix, iz), (cell = []));
            cell.push((b << 20) | i);
          }
        }
      }
    }
    this.lists = lists;
  }

  project(x: number, y: number, z: number, cursor: TrackCursor | null): typeof this.out {
    const spline = this.spline;
    const cell = this.grid.get((Math.floor(x / 32) + 4096) * 8192 + (Math.floor(z / 32) + 4096));
    let bestScore = Infinity;
    let bestBranch = 0;
    let bestIndex = 0;
    let bestT = 0;
    let bestU = 0;
    const consider = (branch: number, i: number): void => {
      const list = this.lists[branch]!;
      const info = spline.branchInfo(branch);
      const a = list[i]!;
      const isLast = i === list.length - 1;
      if (isLast && !info.closed) return;
      const b = isLast ? list[0]! : list[i + 1]!;
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 1e-9 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
      const dx = x - (a.x + abx * t);
      const dz = z - (a.z + abz * t);
      const rx = lerp(a.rx, b.rx, t);
      const rz = lerp(a.rz, b.rz, t);
      const w = lerp(a.w, b.w, t);
      const u = dx * rx + dz * rz;
      const along = Math.sqrt(Math.max(0, dx * dx + dz * dz - u * u));
      const outside = Math.max(0, Math.abs(u) - w) + along;
      const baseY = lerp(a.y, b.y, t) + clamp(u, -w, w) * lerp(a.bankTan, b.bankTan, t);
      const dy = y - baseY;
      let score = outside * 4 + (Math.abs(u) / (w || 1)) * 0.4;
      score += dy > 4 ? (dy - 4) * 0.35 : dy < -2.5 ? (-dy - 2.5) * 3 : 0;
      if (cursor && cursor.branch >= 0) {
        const s = isLast ? lerp(a.s, info.length, t) : lerp(a.s, b.s, t);
        if (cursor.branch === branch) {
          const d = Math.abs(info.closed ? wrapDelta(s, cursor.s, info.length) : s - cursor.s);
          score += Math.max(0, d - 20) * 0.6;
        } else {
          const d = Math.abs(wrapDelta(spline.mainSAt(branch, s), cursor.mainS, spline.mainLength));
          score += Math.max(0, d - 40) * 0.6 + 1.5;
          if (dy < -2.5) score += 1000;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestBranch = branch;
        bestIndex = i;
        bestT = t;
        bestU = u;
      }
    };
    if (cell) {
      for (let k = 0; k < cell.length; k++) {
        const ref = cell[k]!;
        consider(ref >>> 20, ref & 0xfffff);
      }
    }
    if (bestScore === Infinity) {
      for (let b = 0; b < this.lists.length; b++) {
        for (let i = 0; i < this.lists[b]!.length; i++) consider(b, i);
      }
    }
    const list = this.lists[bestBranch]!;
    const a = list[bestIndex]!;
    const isLast = bestIndex === list.length - 1;
    const b = isLast ? list[0]! : list[bestIndex + 1]!;
    const s = spline.wrapS(bestBranch, lerp(a.s, isLast ? spline.length(bestBranch) : b.s, bestT));
    this.out.branch = bestBranch;
    this.out.s = s;
    this.out.u = bestU;
    this.out.mainS = spline.mainSAt(bestBranch, s);
    if (cursor) {
      cursor.branch = bestBranch;
      cursor.s = s;
      cursor.mainS = this.out.mainS;
    }
    return this.out;
  }
}

interface Query { x: number; y: number; z: number; cursor: TrackCursor | null }

/** Random queries around the course: inside and beside channels, above and below them, far away, with and without cursors. */
function makeQueries(spline: TrackSpline, count: number, seed: number): Query[] {
  const rng = createRng(seed);
  const counts: number[] = [];
  let total = 0;
  for (let b = 0; b < spline.branchCount; b++) {
    total += spline.samples(b).length;
    counts.push(total);
  }
  const out: Query[] = [];
  for (let n = 0; n < count; n++) {
    const pick = Math.floor(rng() * total);
    let branch = 0;
    while (pick >= counts[branch]!) branch++;
    const list = spline.samples(branch);
    const node = list[pick - (branch === 0 ? 0 : counts[branch - 1]!)]!;
    const far = rng() < 0.08;
    const lat = (rng() - 0.5) * 2 * (far ? 400 : node.w + 70);
    const along = (rng() - 0.5) * 24;
    const dy = rng() < 0.1 ? (rng() - 0.5) * 240 : (rng() - 0.5) * 70;
    const x = node.x + node.rx * lat + node.tx * along;
    const z = node.z + node.rz * lat + node.tz * along;
    let cursor: TrackCursor | null = null;
    if (rng() < 0.65) {
      cursor = createTrackCursor();
      cursor.branch = rng() < 0.7 ? branch : Math.floor(rng() * spline.branchCount);
      cursor.s = cursor.branch === branch ? node.s + (rng() - 0.5) * 80 : rng() * spline.length(cursor.branch);
      cursor.s = spline.wrapS(cursor.branch, cursor.s);
      cursor.mainS = spline.mainSAt(cursor.branch, cursor.s);
    }
    out.push({ x, y: node.y + dy, z, cursor });
  }
  return out;
}

const cloneCursor = (c: TrackCursor | null): TrackCursor | null => (c ? { branch: c.branch, s: c.s, mainS: c.mainS } : null);

describe('AC-23: courses without hidden routes project exactly as before', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    it(`${id}: TrackSpline.project and TrackProjector.project equal the v0.2.0 algorithm on 50000 random queries`, { timeout: 120_000 }, () => {
      const spline = new TrackSpline(getTrackLayout(id).branches);
      expect(spline.cursorAssist).toBe(false);
      const legacy = new LegacyProjector(spline);
      const projector = new TrackProjector(spline);
      const qs = makeQueries(spline, 50_000, id === 'solaris' ? 2301 : 2302);
      const a = createTrackSample();
      const b = createTrackSample();
      let bad = 0;
      let first = '';
      let withCursor = 0;
      for (const q of qs) {
        if (q.cursor) withCursor++;
        const c0 = cloneCursor(q.cursor);
        const c1 = cloneCursor(q.cursor);
        const c2 = cloneCursor(q.cursor);
        const l = legacy.project(q.x, q.y, q.z, c0);
        spline.project(q.x, q.y, q.z, c1, a);
        projector.project(q.x, q.y, q.z, c2, b);
        const same = a.branch === l.branch && a.s === l.s && a.u === l.u && a.mainS === l.mainS
          && b.branch === l.branch && b.s === l.s && b.u === l.u && b.mainS === l.mainS
          && (!c0 || (c1!.branch === c0.branch && c1!.s === c0.s && c1!.mainS === c0.mainS
            && c2!.branch === c0.branch && c2!.s === c0.s && c2!.mainS === c0.mainS));
        if (!same) {
          bad++;
          if (!first) first = JSON.stringify({ q: { x: q.x, y: q.y, z: q.z, cursor: q.cursor }, legacy: { ...l }, spline: { branch: a.branch, s: a.s, u: a.u }, projector: { branch: b.branch, s: b.s, u: b.u } });
        }
      }
      expect(withCursor).toBeGreaterThan(25_000);
      expect(first).toBe('');
      expect(bad).toBe(0);
    });
  }
});

// ───────────────────────────── AC-24: the grid trap ─────────────────────────────

/**
 * The engine-report capture. The main (half width 24, open walls) is shifted so that its grid cells end 18.5 m past
 * its edge; an unrelated route runs 100 m to the right of its centre line, claiming a race distance thousands of
 * metres away. A hull that drifts through the open wall (40 m of invisible containment) stands in a cell that lists only
 * the unrelated route's nodes, which then wins however bad its score.
 */
const TRAP_DX = 21.5;
const TRAP_HW = 24;
function trapCourse(otherDy: number, flagged: boolean): TrackSpline {
  const base = createFlatLayout(2600, TRAP_HW);
  const main: BranchDef = {
    ...base.branches[0]!,
    points: base.branches[0]!.points.map((p) => ({ ...p, x: p.x + TRAP_DX, wall: 'open' as const })),
  };
  const points: SplinePoint[] = [];
  for (let s = 900; s <= 1300; s += 100) points.push({ x: TRAP_DX + 100, y: otherDy, z: -s, w: 14, wall: 'soft', waves: 0 });
  const other: BranchDef = {
    name: 'Unrelated Deck', kind: 'alt', closed: false, risk: 0.5, targetSpeedKt: 120, points,
    entryS: 5000, exitS: 5400, // far from where it lies
    ...(flagged ? { secret: { id: 'deck', name: 'Deck', petal: 1 } } : {}),
  };
  return new TrackSpline([main, other]);
}

describe('AC-24: the grid trap', () => {
  const heights = [25, 60, 0, -20]; // the unrelated deck: above, far above, level, below
  const lateral = [45, 50, 55, 60]; // inside the 40 m of open-wall containment, past the main's last grid cell
  /** Captures by the unrelated deck over every height and lateral position, for both implementations. */
  function captures(flagged: boolean): { spline: number; projector: number; total: number } {
    let spline = 0;
    let projector = 0;
    let total = 0;
    const out = createTrackSample();
    for (const dy of heights) {
      const sp = trapCourse(dy, flagged);
      const proj = new TrackProjector(sp);
      for (const u of lateral) {
        for (const z of [-1050, -1100, -1150]) {
          const x = TRAP_DX + u;
          const cursor = (): TrackCursor => ({ branch: 0, s: -z, mainS: -z });
          total++;
          if (sp.project(x, 0, z, cursor(), out).branch !== 0) spline++;
          if (proj.project(x, 0, z, cursor(), out).branch !== 0) projector++;
        }
      }
    }
    return { spline, projector, total };
  }

  it('reproduces without the flag: the unrelated deck captures a boat that drifted out of the main', () => {
    const c = captures(false);
    expect(c.total).toBe(48);
    expect(c.spline).toBe(c.total);
    expect(c.projector).toBe(c.total);
  });

  it('never captures with the flag (above at 25 m and 60 m, level, and 20 m below)', () => {
    const c = captures(true);
    expect(c.spline).toBe(0);
    expect(c.projector).toBe(0);
  });

  it('still hands the boat to the route it is really on, and only a stateless query ignores the fix', () => {
    const sp = trapCourse(0, true);
    const proj = new TrackProjector(sp);
    const out = createTrackSample();
    // inside the unrelated route's own channel (u = 100): its cell lists only it, the cursor's branch is 100 m away
    // (score 4 x 76 = 304), and the route's claimed distance is 3900 m off, so the cursor's branch wins. A cursor
    // that is on the route itself keeps it.
    const onRoute: TrackCursor = { branch: 1, s: 200, mainS: 5100 };
    expect(sp.project(TRAP_DX + 100, 0, -1100, onRoute, out).branch).toBe(1);
    expect(proj.project(TRAP_DX + 100, 0, -1100, { branch: 1, s: 200, mainS: 5100 }, out).branch).toBe(1);
    // a stateless query has no cursor: the old rule, nearest cell candidate
    expect(sp.project(TRAP_DX + 50, 0, -1100, null, out).branch).toBe(1);
    expect(proj.project(TRAP_DX + 50, 0, -1100, null, out).branch).toBe(1);
  });

  it('the spline and the allocation-free projector stay equal on a flagged course (20000 queries)', { timeout: 60_000 }, () => {
    const layout = doorLayout();
    const sp = new TrackSpline(layout.branches);
    const proj = new TrackProjector(sp);
    expect(sp.cursorAssist).toBe(true);
    let bad = 0;
    const a = createTrackSample();
    const b = createTrackSample();
    for (const q of makeQueries(sp, 20_000, 2401)) {
      const ca = cloneCursor(q.cursor);
      const cb = cloneCursor(q.cursor);
      sp.project(q.x, q.y, q.z, ca, a);
      proj.project(q.x, q.y, q.z, cb, b);
      if (a.branch !== b.branch || a.s !== b.s || a.u !== b.u || a.mainS !== b.mainS || a.y !== b.y) bad++;
      if (ca && (ca.branch !== cb!.branch || ca.s !== cb!.s || ca.mainS !== cb!.mainS)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('changes nothing for a boat inside its own channel (the flag only helps boats that drifted out)', { timeout: 60_000 }, () => {
    const withFlag = new TrackSpline(doorLayout({ secret: true, door: null }).branches);
    const without = new TrackSpline(doorLayout({ secret: false, door: null }).branches);
    expect(withFlag.cursorAssist).toBe(true);
    expect(without.cursorAssist).toBe(false);
    const rng = createRng(2402);
    const a = createTrackSample();
    const b = createTrackSample();
    let same = 0;
    for (let n = 0; n < 20_000; n++) {
      const branch = rng() < 0.7 ? 0 : 1;
      const s = rng() * (branch === 0 ? withFlag.length(0) : withFlag.length(1));
      const q = withFlag.sampleAt(branch, s, 0, createTrackSample());
      const u = (rng() * 2 - 1) * (q.halfWidth - 0.5);
      const x = q.cx + q.rx * u;
      const z = q.cz + q.rz * u;
      const y = q.y + (rng() * 2 - 0.5);
      const c1: TrackCursor = { branch, s: s + (rng() - 0.5) * 20, mainS: 0 };
      c1.mainS = withFlag.mainSAt(branch, c1.s);
      const c2 = { ...c1 };
      withFlag.project(x, y, z, c1, a);
      without.project(x, y, z, c2, b);
      if (a.branch === b.branch && a.s === b.s && a.u === b.u) same++;
    }
    expect(same).toBe(20_000);
  });

  it('nodeIndexAt finds the node at or before a distance, on open and closed branches, wrapping like sampleAt', () => {
    const sp = new TrackSpline(doorLayout().branches);
    for (const branch of [0, 1]) {
      const list = sp.samples(branch);
      for (const f of [0, 0.123, 0.5, 0.987]) {
        const s = f * sp.length(branch);
        const i = sp.nodeIndexAt(branch, s);
        expect(list[i]!.s).toBeLessThanOrEqual(s);
        if (i + 1 < list.length) expect(list[i + 1]!.s).toBeGreaterThan(s);
      }
    }
    expect(sp.nodeIndexAt(0, sp.length(0) + 5)).toBe(sp.nodeIndexAt(0, 5)); // a closed loop wraps
    expect(sp.nodeIndexAt(1, -10)).toBe(0); // an open branch clamps
    expect(CURSOR_SCAN_NODES).toBeGreaterThanOrEqual(16); // a window of at least 16 nodes (40+ m) each way
  });

});

// ───────────────────────────── the doorway: direct tests ─────────────────────────────

describe('TrackSpline.doorwayOpen', () => {
  const sp = new TrackSpline(doorLayout().branches);
  const route = sp.samples(1);
  /** A point on the route at distance s along it, `lat` m to its right, `dy` above its water. */
  const at = (s: number, lat: number, dy = 0): [number, number, number] => {
    const q = sp.sampleAt(1, s, lat, createTrackSample());
    return [q.cx + q.rx * lat, q.y + dy, q.cz + q.rz * lat];
  };
  const mid = 100; // 100 m along the route: s about 1100 on the main, inside the window and the footprint

  it('is open inside the window, on the doorway side, over the route footprint (half width + 2 m)', () => {
    expect(DOORWAY_MARGIN).toBe(2);
    const [x, y, z] = at(mid, 0);
    expect(sp.doorwayOpen(0, 1100, 1, x, y, z)).toBe(true);
    const half = 11 + DOORWAY_MARGIN;
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, half - 0.2))).toBe(true);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, half + 0.2))).toBe(false);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, -(half - 0.2)))).toBe(true);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, -(half + 0.2)))).toBe(false);
  });

  it('is shut outside the window, on the opposite side, on another branch, and while the route is hidden', () => {
    const [x, y, z] = at(mid, 0);
    expect(sp.doorwayOpen(0, 1019, 1, x, y, z)).toBe(false);
    expect(sp.doorwayOpen(0, 1020, 1, x, y, z)).toBe(true);
    expect(sp.doorwayOpen(0, 1130, 1, x, y, z)).toBe(true);
    expect(sp.doorwayOpen(0, 1131, 1, x, y, z)).toBe(false);
    expect(sp.doorwayOpen(0, 1100, -1, x, y, z)).toBe(false); // the other wall
    expect(sp.doorwayOpen(1, 1100, 1, x, y, z)).toBe(false); // the doorway belongs to the main's wall
    const hidden = new Uint8Array(2);
    expect(sp.doorwayOpen(0, 1100, 1, x, y, z, hidden)).toBe(true);
    hidden[1] = 1;
    expect(sp.doorwayOpen(0, 1100, 1, x, y, z, hidden)).toBe(false);
  });

  it('wants the hull no further than a lip below the route and a vault height above it', () => {
    expect(DOORWAY_BELOW).toBe(2.5);
    expect(DOORWAY_ABOVE).toBe(40);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, 0, -2.4))).toBe(true);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, 0, -2.6))).toBe(false); // under a deck is not an exit
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, 0, 39))).toBe(true);
    expect(sp.doorwayOpen(0, 1100, 1, ...at(mid, 0, 41))).toBe(false);
  });

  it('works on the nodes it was built from, and a wrapped window on a closed parent', () => {
    expect(route.length).toBeGreaterThan(100);
    // a window that straddles the main loop's start line
    const layout = doorLayout({ door: { s0: 1020, s1: 1130, side: 1 } });
    const main = sp.length(0);
    const wrapped = new TrackSpline([
      layout.branches[0]!,
      { ...layout.branches[1]!, doorway: { s0: main - 50, s1: 1130 - 0, side: 1 } },
    ]);
    const [x, y, z] = [route[40]!.x, route[40]!.y, route[40]!.z];
    expect(wrapped.doorwayOpen(0, main - 10, 1, x, y, z)).toBe(true);
    expect(wrapped.doorwayOpen(0, 400, 1, x, y, z)).toBe(true);
    expect(wrapped.doorwayOpen(0, 1131, 1, x, y, z)).toBe(false);
    expect(wrapped.doorwayOpen(0, main - 60, 1, x, y, z)).toBe(false);
  });
});

// ───────────────────────────── AC-17: the doorway in the physics ─────────────────────────────

describe('AC-17: a doorway lets a boat out of a walled channel, one way, and nothing else does', () => {
  it('the baseline: without a doorway a hard wall holds every boat (24 of 24 stay in)', { timeout: 120_000 }, () => {
    const res = followRoute(doorLayout({ door: null }));
    expect(res).toHaveLength(24);
    expect(exits(res)).toBe(0);
  });

  it('hard wall: inside the doorway at least 23 of 24 boats get out onto the route, and stay on it', { timeout: 120_000 }, () => {
    const res = followRoute(doorLayout());
    expect(res).toHaveLength(24);
    expect(exits(res)).toBeGreaterThanOrEqual(23);
    for (const o of res.filter((r) => r.out)) {
      expect(o.outS).toBeGreaterThan(1020);
      expect(o.outS).toBeLessThan(1130);
      expect(o.branchAtEnd).toBe(1);
    }
  });

  it('soft wall: the same, at least 23 of 24', { timeout: 120_000 }, () => {
    const res = followRoute(doorLayout({ wall: 'soft' }));
    expect(exits(res)).toBeGreaterThanOrEqual(23);
    for (const o of res.filter((r) => r.out)) expect(o.branchAtEnd).toBe(1);
  });

  it('outside the doorway: 0 of 30 boats driven at the wall at five places before it get out', { timeout: 120_000 }, () => {
    const res = hitWall(doorLayout(), 1, [400, 600, 800, 900, 980], () => 1012);
    expect(res).toHaveLength(30);
    expect(allScraped(res)).toBe(true);
    expect(exits(res)).toBe(0);
    for (const o of res) expect(o.maxU).toBeLessThan(HW);
  });

  it('outside the doorway: 0 of 18 boats driven at the wall at three places past it get out', { timeout: 120_000 }, () => {
    const res = hitWall(doorLayout(), 1, [1160, 1300, 1450], (s) => s + 150);
    expect(res).toHaveLength(18);
    expect(allScraped(res)).toBe(true);
    expect(exits(res)).toBe(0);
  });

  it('the window matters, not only the footprint: the same boats get out of a wide window but not a short one', { timeout: 120_000 }, () => {
    const wide = doorLayout();
    const short = doorLayout({ door: { s0: 1065, s1: 1095, side: 1 } });
    // The route's footprint reaches a boat at the wall between s 1040 and s 1125. These start before and after the short window.
    const before = (l: TrackLayout): Outcome[] => hitWall(l, 1, [1015], () => 1060);
    const after = (l: TrackLayout): Outcome[] => hitWall(l, 1, [1099], () => 1140);
    // control: with the wide window these boats leave at once
    expect(exits(before(wide))).toBe(6);
    expect(exits(after(wide))).toBe(6);
    // with the short window the same boats, at the same places, stay in
    const stayed = [...before(short), ...after(short)];
    expect(allScraped(stayed)).toBe(true);
    expect(exits(stayed)).toBe(0);
    // and a short window around where boats following the route reach the wall (s 1095-1106) still lets them out
    const ahead = doorLayout({ door: { s0: 1085, s1: 1112, side: 1 } });
    expect(exits(followRoute(ahead, [-5, 5]))).toBeGreaterThanOrEqual(11);
  });

  it('the footprint matters, not only the window: a window the length of the course lets out only where the route is', { timeout: 120_000 }, () => {
    const long = doorLayout({ door: { s0: 100, s1: 2400, side: 1 } });
    const away = [...hitWall(long, 1, [300, 600, 900], (s) => s + 100), ...hitWall(long, 1, [1300, 1700, 2100], (s) => s + 100)];
    expect(allScraped(away)).toBe(true);
    expect(exits(away)).toBe(0); // before the route exists, and where it runs 45 m or more from the wall
    expect(exits(hitWall(long, 1, [1050], () => 1140))).toBe(6); // against its mouth
  });

  it('the opposite wall stays solid: 0 of 24 boats driven at the left wall along the doorway get out', { timeout: 120_000 }, () => {
    const res = hitWall(doorLayout(), -1, [980, 1050, 1090, 1130], (s) => s + 160);
    expect(res).toHaveLength(24);
    expect(allScraped(res)).toBe(true);
    expect(exits(res)).toBe(0);
    for (const o of res) expect(o.maxU).toBeLessThan(HW);
  });

  it('a doorway on the wrong side (-1) leaves the right wall solid: 0 of 12', { timeout: 120_000 }, () => {
    const res = followRoute(doorLayout({ door: { s0: 1020, s1: 1130, side: -1 } }), [-5, 5]);
    expect(res).toHaveLength(12);
    expect(exits(res)).toBe(0);
  });

  it('a route that a catastrophe has still to open keeps its wall shut, and opens it when the catastrophe lands', { timeout: 120_000 }, () => {
    const layout = doorLayout({ catastrophe: true });
    const shut = followRoute(layout, [-5, 5]);
    expect(exits(shut)).toBe(0);
    const open = followRoute(layout, [-5, 5], openDoor);
    expect(exits(open)).toBeGreaterThanOrEqual(11);
    for (const o of open.filter((r) => r.out)) expect(o.branchAtEnd).toBe(1);
  });

  it('a rival (AI) hull meets an ordinary wall at a doorway, unless the route is a hunter one', { timeout: 120_000 }, () => {
    const asRival = (rig: Rig): void => {
      rig.boats[0]!.isPlayer = false;
    };
    const shut = followRoute(doorLayout(), [-14, -5, 5, 14], asRival);
    expect(shut).toHaveLength(24);
    expect(exits(shut)).toBe(0);
    // the same boats at the same places as the human who got out (23 or more of 24 above)
    expect(exits(followRoute(doorLayout({ hunter: true }), [-14, -5, 5, 14], asRival))).toBeGreaterThanOrEqual(23);
  });

  it('routeOpen(i): always for a route without a catastrophe, only after impact for one with it', () => {
    const rig = createRig({ layout: doorLayout({ catastrophe: true }), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const sim = rig.sim as unknown as Simulation;
    expect(sim.routeOpen(0)).toBe(true);
    expect(sim.routeOpen(1)).toBe(false);
    rig.run(10);
    expect(sim.routeOpen(1)).toBe(false);
    sim.setLeaderProgress(9, 10); // arms it
    expect(sim.world.catastrophes[0]!.phase).toBe(1);
    expect(sim.routeOpen(1)).toBe(false);
    rig.run(200); // impactDelay 1 s
    expect(sim.world.catastrophes[0]!.phase).toBe(2);
    expect(sim.routeOpen(1)).toBe(true);
    // the projector hides and shows the route with it
    expect(sim.projector.hidden[1]).toBe(0);
    const plain = createRig({ layout: doorLayout(), waves: FLAT_WAVES, boats: ['valkyrie'] });
    expect((plain.sim as unknown as Simulation).routeOpen(1)).toBe(true);
    expect((plain.sim as unknown as Simulation).routeOpen(0)).toBe(true);
  });
});

describe('the chase camera honours the doorway', () => {
  const SPEC = BOATS[0]!;
  const flatWater = (): WaterSampler => ({
    sample(_x, _y, _z, _t, _c, out) {
      out.height = 0;
      out.ny = 1;
      return out;
    },
  });

  /** A boat hugging the right wall with the camera swung toward it; the most the lens goes beyond the main's wall (m) per stretch. */
  function reach(layout: TrackLayout, from: number, to: number): number {
    const sp = new TrackSpline(layout.branches);
    const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
    const rig = createChaseCameraRig(camera, new EventBus());
    const boat: BoatState = createBoatState(0, SPEC);
    const probe = createTrackSample();
    const water = flatWater();
    const speed = 60;
    let worst = -Infinity;
    let t = 0;
    for (let s = 900; s < 1500; s += speed / 60) {
      t += 1 / 60;
      const u = HW - 1.4;
      const q = sp.sampleAt(0, s, u, probe);
      boat.position.set(q.cx + q.rx * u, q.y, q.cz + q.rz * u);
      boat.quaternion.setFromEuler(new THREE.Euler(0, Math.atan2(-q.tx, -q.tz), 0, 'YXZ'));
      boat.velocity.set(q.tx * speed, 0, q.tz * speed);
      boat.speed = speed;
      boat.steer = -1;
      boat.angularVelocity.set(0, 0, 0);
      boat.cursor.branch = 0;
      boat.cursor.s = s;
      boat.cursor.mainS = s;
      Object.assign(boat.sample, q);
      rig.update(1 / 60, t, boat, boat.position, boat.quaternion, sp, water);
      if (s < from || s > to) continue;
      const cam = camera.position;
      const m = sp.sampleAt(0, s, 0, createTrackSample());
      worst = Math.max(worst, (cam.x - m.cx) * m.rx + (cam.z - m.cz) * m.rz - (HW - 1.2));
    }
    rig.dispose?.();
    return worst;
  }

  it('keeps clamping the lens inside a hard wall, except where a doorway is open to it', () => {
    const none = reach(doorLayout({ door: null }), 1060, 1110);
    expect(none).toBeLessThan(0.03);
    const door = reach(doorLayout(), 1060, 1110);
    expect(door).toBeGreaterThan(0.2);
    // outside the window it is the same hard wall as anywhere
    expect(reach(doorLayout(), 1300, 1450)).toBeLessThan(0.03);
    expect(reach(doorLayout(), 900, 1000)).toBeLessThan(0.03);
  });
});

// ───────────────────────────── the song-locked gate ─────────────────────────────

describe('gate phaseBeats', () => {
  it('without it the phase is the list index (every older course)', () => {
    for (const period of [14, 6.4, 9]) {
      for (let index = 0; index < 4; index++) {
        for (let t = 0; t < 40; t += 0.37) {
          const old = ((t + index * period * GATE_PHASE) % period) < 0.6 * period;
          expect(gateIsOpenAt(period, 0.6, index, t)).toBe(old);
        }
      }
    }
  });

  it('with it the window is locked to the bar line, whatever the list index', () => {
    // 6.4 s = one 16-beat phrase; phaseBeats 8 opens on the two drop bars (song beat 8, 12.. of every phrase)
    for (const index of [0, 1, 5]) {
      for (let phrase = 0; phrase < 4; phrase++) {
        for (let beat = 0; beat < PHRASE_BEATS; beat++) {
          for (const frac of [0.05, 0.5, 0.95]) {
            const t = SONG_OFFSET_S + (phrase * PHRASE_BEATS + beat + frac) * BEAT_S;
            expect(gateIsOpenAt(6.4, 0.5, index, t, 8)).toBe(beat >= 8);
          }
        }
      }
    }
    // any other phase shifts the window by that many beats
    for (const phase of [0, 3, 4, 12, 15]) {
      for (let beat = 0; beat < PHRASE_BEATS; beat++) {
        const t = SONG_OFFSET_S + (2 * PHRASE_BEATS + beat + 0.5) * BEAT_S;
        expect(gateIsOpenAt(6.4, 0.5, 0, t, phase)).toBe(wrap(beat - phase, PHRASE_BEATS) < 8);
      }
    }
    // bar-length windows too: a 1.6 s period opens on every bar line for half a bar
    for (let bar = 0; bar < 6; bar++) {
      expect(gateIsOpenAt(BAR_S, 0.5, 0, SONG_OFFSET_S + bar * BAR_S + 0.01, 0)).toBe(true);
      expect(gateIsOpenAt(BAR_S, 0.5, 0, SONG_OFFSET_S + bar * BAR_S + BAR_S * 0.6, 0)).toBe(false);
    }
    expect(BEATS_PER_BAR).toBe(4);
  });

  function gateRig(): { rig: Rig; opened: number[]; closed: number[]; plain: number[] } {
    const gate = (id: string, phaseBeats?: number): GateDef => ({
      branch: 0, s: 600, u: 0, id, width: 30, height: 10, period: 6.4, openFraction: 0.5,
      ...(phaseBeats === undefined ? {} : { phaseBeats, style: 'iris' as const }),
    });
    const layout: TrackLayout = { ...createFlatLayout(2600, 40), gates: [gate('phased', 8), gate('plain')] };
    const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'] });
    rig.boats[0]!.frozen = true; // nobody drives; the gates cycle on their own
    const opened: number[] = [];
    const closed: number[] = [];
    const plain: number[] = [];
    rig.bus.on('gate', (e) => {
      if (e.other === 0) (e.value === 1 ? opened : closed).push(rig.sim.time);
      else plain.push(rig.sim.time);
    });
    return { rig, opened, closed, plain };
  }

  it('a song-locked gate becomes passable on the bar line and shuts on the next, to within a tick', () => {
    const { rig, opened, closed } = gateRig();
    rig.run(Math.round(30 * TICK_HZ));
    // phrase beat 8 is song tick 384 of 768 = sim tick 480 = 4.0 s; the window lasts 3.2 s
    expect(opened.length).toBeGreaterThanOrEqual(4);
    expect(closed.length).toBeGreaterThanOrEqual(4);
    const tick = 1 / TICK_HZ;
    opened.forEach((t, k) => expect(Math.abs(t - (4 + 6.4 * k)) <= 1.5 * tick).toBe(true));
    // the initial window (song beats -8..0, still open at time 0) closes at the first phrase's beat 0 = 0.8 s
    expect(Math.abs(closed[0]! - SONG_OFFSET_S) <= 1.5 * tick).toBe(true);
    closed.slice(1).forEach((t, k) => expect(Math.abs(t - (7.2 + 6.4 * k)) <= 1.5 * tick).toBe(true));
    expect(songBeatAt(opened[0]!) % PHRASE_BEATS).toBeCloseTo(8, 1);
  });

  it('while the other gate keeps the index phase it had before (gate 1: 0.37 of a period late)', () => {
    const { rig, plain } = gateRig();
    rig.run(Math.round(20 * TICK_HZ));
    // gate 1 of period 6.4 is open while (t + 0.37 * 6.4) % 6.4 < 3.2: closes at 0.832 s, opens again at 4.032 s
    expect(plain.length).toBeGreaterThanOrEqual(4);
    const tick = 1 / TICK_HZ;
    expect(Math.abs(plain[0]! - 0.832) <= 1.5 * tick + GATE_EASE * 0.5).toBe(true);
    const world = (rig.sim as unknown as Simulation).world;
    expect(world.gateOpen.length).toBe(2);
    expect(GATE_PASSABLE).toBe(0.5);
  });
});

// ───────────────────────────── helpers used above that tsc must see used ─────────────────────────────

describe('test helpers', () => {
  it('know the angle convention (a target to the right gives a positive steer)', () => {
    const err = wrapAngle(Math.atan2(-20, -40) - 0); // heading -Z, target 20 m to the right
    expect(-err * 2.5).toBeGreaterThan(0);
    expect(DEG).toBeCloseTo(Math.PI / 180, 12);
    expect(TICKS_PER_BEAT).toBe(48);
    const w = createWaterSample();
    expect(w.height).toBe(0);
    const q: TrackSample = createTrackSample();
    expect(q.branch).toBe(0);
  });
});
