/**
 * FROSTMAW FJORD's five hidden routes (the frostmaw-secrets part of the "more tracks" job): the data in layouts/frostmaw/routes.ts
 * and secrets.ts, the scripted drives on the real physics, and the scenery of src/tracks/scenery/frostmaw/secrets built headless.
 *
 *  1. THE DATA. Five routes, five facts, five kinds of hiding; names, doorways, feeder ramp, the items on the routes (gold, one ring
 *     each, the crevasse slabs on the main, the lock gate, the veil curtain), the measured lengths and savings.
 *  2. THE DRIVES. Lock, crevasse and veil entered and driven by three hulls at two speeds; the lock gate from seven arrival phases;
 *     the crevasse panel is always broken; the Flank closed before the calving and open after it; the Vault reached by ramp plus a
 *     timed Surge Vault at 70-95 kt (and not by the ramp alone); the doorways hold outside their windows.
 *  3. THE SCENERY. The clue prop of every route stands at its entrance, every route has lit edge markers, every shell is above the
 *     brightness floor and over the clear-height rule, the Flank is hidden until the calving, every pattern is registered and safe,
 *     nothing pulses, nothing is an overlay, and the build is deterministic and disposes clean.
 *
 * NOT VERIFIED HERE: how any of it LOOKS. Nothing in this file renders a frame; the bright-ice rule is checked in numbers (tint
 * luminance, the clear height, where the rims stand), not on a screen.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { LAMP_MAX_HZ, patternHz, patternIsSafe, registeredPatterns } from '../src/core/flashSafety';
import { wrapDelta } from '../src/core/math';
import {
  KT, createTrackSample, type BoatId, type QualityPreset,
} from '../src/core/types';
import { createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { createFrostmawLayout } from '../src/tracks/layouts/frostmaw';
import { SECRET_COUNT } from '../src/tracks/layouts/frostmaw/meta';
import {
  FROST_CREVASSE_PANELS, FROST_LOCK_GATE, FROST_ROUTE_BRANCH, FROST_ROUTE_DEFS, FROST_ROUTE_ORDER, FROST_VAULT_LEDGE_M,
  FROST_VAULT_RAMP, frostRouteMarks, type FrostRouteKey,
} from '../src/tracks/layouts/frostmaw/routes';
import { SECRET_FACTS } from '../src/tracks/layouts/frostmaw/secrets';
import { drivePilot, type PilotResult } from '../src/tracks/layouts/ride/routeBuild';
import type { BuildContext, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { frostmawSecretModules } from '../src/tracks/scenery/frostmaw/secrets';
import {
  BAND_M, CEILING_SPARE_M, CLEAR_H, FROST_PATTERNS, ICE, ICE_CEIL_LUMA, ICE_FLOOR_LUMA, ICE_SHELL_TINTS, LAMP_M, OwnSink, Owned, RIB_M, SHELL,
  buildShell, crossSection, frostRooms, sharedOf, tintLuma, wallFrame,
} from '../src/tracks/scenery/frostmaw/secrets/kit';
import { frostmawSecretMouths, frostmawSecretOmit, vaultOmitEnd } from '../src/tracks/scenery/frostmaw/secrets/omit';
import { VAULT_DECK_OVER_M } from '../src/tracks/scenery/frostmaw/secrets/vault';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { expectSecretBar } from './support/rideBar';

vi.setConfig({ testTimeout: 300_000 });

const HULLS: BoatId[] = ['barracuda', 'valkyrie', 'spectre'];
const SPEEDS = [70, 95];
const B = FROST_ROUTE_BRANCH;
const layout = createFrostmawLayout();
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const marks = frostRouteMarks(layout.branches[0]!);
const markOf = (k: FrostRouteKey) => marks.find((m) => m.key === k)!;
const rigFor = (boat: BoatId): Rig => createRig({ layout: createFrostmawLayout(), boats: [boat], waves: FLAT_WAVES });
const complete = (r: PilotResult): boolean => r.entered && r.through && r.rejoined && r.resets === 0;
const NO_CAMERA = undefined as unknown as THREE.Camera;

// ═════════════════════════ 1. the data ═════════════════════════

describe('the five hidden routes as data', () => {
  it('has five routes, a fact each, five kinds of hiding, and the shared bar\'s counts', () => {
    expect(SECRET_COUNT).toBe(5);
    expect(layout.secretCount).toBe(5);
    expect(FROST_ROUTE_ORDER).toEqual(['lock', 'flank', 'crevasse', 'vault', 'veil']);
    const bar = expectSecretBar(layout, SECRET_FACTS);
    expect(bar.count).toBe(5);
    expect([...bar.kinds].sort()).toEqual(['curtain', 'event', 'jump', 'panel', 'timed']);
    expect(SECRET_FACTS.map((f) => f.branch)).toEqual([1, 2, 3, 4, 5]);
    expect(layout.branches.slice(1).map((b) => b.secret!.name)).toEqual(FROST_ROUTE_DEFS.map((d) => d.name));
    for (const f of SECRET_FACTS) expect(f.clue.prop.startsWith('frost:'), f.id).toBe(true);
    expect(SECRET_FACTS.find((f) => f.id === 'calving-flank')!.lap).toBe(layout.catastrophes[0]!.triggerLap);
    expect(SECRET_FACTS.filter((f) => f.lap !== undefined).length).toBe(1);
  });

  it('keeps every route a rival-proof side route: kind alt, ai never, a one-sided doorway on the main\'s wall (61 m about the crossing for a level route, 90 m for the jump)', () => {
    layout.branches.slice(1).forEach((b, i) => {
      const def = FROST_ROUTE_DEFS[i]!;
      expect(b.kind).toBe('alt');
      expect(b.secret!.ai).toBe('never');
      expect(b.doorway!.side).toBe(def.side);
      const m = markOf(def.key);
      expect(m.doorway).toEqual(b.doorway);
      if (def.entry === 'level') {
        // a level route's window is the cut in the wall: 30 m either side of where its centre line crosses it (layouts/secretMouth.ts;
        // tests/review-frostmaw-doorways.test.ts holds it to the drawn gap)
        expect(b.doorway!.s1 - b.doorway!.s0, `${def.key} window`).toBeGreaterThanOrEqual(60);
        expect(b.doorway!.s1 - b.doorway!.s0, `${def.key} window`).toBeLessThanOrEqual(62);
        expect(m.mouthMainS).toBeGreaterThan(b.doorway!.s0 + 28);
        expect(m.mouthMainS).toBeLessThan(b.doorway!.s1 - 28);
      } else {
        // the jump route keeps its measured window; the route's own distance where it leaves the channel lies inside it
        expect(b.doorway!.s1 - b.doorway!.s0).toBe(90);
        expect(b.entryS).toBeGreaterThanOrEqual(b.doorway!.s0);
        expect(b.entryS).toBeLessThan(b.doorway!.s1);
      }
      expect(b.catastrophe === undefined, def.key).toBe(def.key !== 'flank');
    });
    expect(layout.branches[B.flank]!.catastrophe).toBe(layout.catastrophes[0]!.id);
    // the main's wall is never open where a doorway is cut (the wall rule needs a wall to open)
    const tmp = createTrackSample();
    for (const m of marks) for (let s = m.doorway.s0; s <= m.doorway.s1; s += 6) expect(spline.sampleAt(0, s, 0, tmp).wall, `${m.key} @${s}`).not.toBe('open');
  });

  it('holds the measured lengths, claims and savings (the veil is the one real shortcut, the others are treasure or timing)', () => {
    const want: Record<FrostRouteKey, { len: [number, number]; saving: [number, number] }> = {
      lock: { len: [250, 310], saving: [10, 45] },
      flank: { len: [320, 370], saving: [-110, -60] },
      crevasse: { len: [440, 500], saving: [-40, 10] },
      vault: { len: [480, 540], saving: [-70, -25] },
      veil: { len: [440, 490], saving: [280, 340] },
    };
    for (const m of marks) {
      expect(m.length, `${m.key} length`).toBeGreaterThanOrEqual(want[m.key].len[0]);
      expect(m.length, `${m.key} length`).toBeLessThanOrEqual(want[m.key].len[1]);
      expect(m.saving, `${m.key} saving`).toBeGreaterThanOrEqual(want[m.key].saving[0]);
      expect(m.saving, `${m.key} saving`).toBeLessThanOrEqual(want[m.key].saving[1]);
      // every route is over the shared layout rule's 320 m only where it matters: it leaves and rejoins the claimed stretch
      expect(m.exitMainS).toBeGreaterThan(m.entryMainS);
      expect(m.mouthS).toBeLessThan(m.length * 0.5);
    }
    // entries lie in the sectors the plan gave them, in lap order, and none stands near the finish line
    expect(marks.map((m) => Math.round(m.entryMainS / 100) * 100)).toEqual([200, 1300, 1900, 3300, 3800]);
    for (const m of marks) expect(L - m.exitMainS, `${m.key} keeps off the finish`).toBeGreaterThan(200);
  });

  it('carries the items on the routes: gold on every route, one ring each, the slabs, the lock gate, the veil curtain, the vault ramp', () => {
    const gold = layout.pickups.filter((p) => p.branch >= 1 && p.kind === 'gold');
    expect(gold.map((p) => p.branch).sort()).toEqual([1, 2, 3, 4, 5]);
    const rings = layout.rings.filter((r) => r.branch >= 1);
    expect(rings.map((r) => r.branch).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(layout.rings.length).toBeGreaterThanOrEqual(28);
    expect(layout.rings.length).toBeLessThanOrEqual(36);
    for (const r of rings) expect(r.radius).toBeLessThanOrEqual(8);
    // the slabs: three breakables on the main loop (branch 0), between its centre and its right wall, in the line of the false wall
    const slabs = layout.destructibles.filter((d) => FROST_CREVASSE_PANELS.s.includes(d.s as never) && d.branch === 0);
    expect(slabs.length).toBe(3);
    const tmp = createTrackSample();
    for (const d of slabs) {
      const hw = spline.sampleAt(0, d.s, 0, tmp).halfWidth;
      expect(d.u + d.width / 2, 'inside the wall').toBeLessThanOrEqual(hw);
      expect(d.u - d.width / 2, 'on the doorway side of the lane').toBeGreaterThan(0);
      expect(hw - (d.u + d.width / 2), 'near the wall').toBeLessThanOrEqual(8);
    }
    expect(Math.max(...FROST_CREVASSE_PANELS.s) - Math.min(...FROST_CREVASSE_PANELS.s) + FROST_CREVASSE_PANELS.depth).toBeGreaterThanOrEqual(2 * FROST_CREVASSE_PANELS.depth);
    // the gate is gate 0 of the course (phase by list index), closed at most 3.15 s of a 7 s cycle
    expect(layout.gates.length).toBe(1);
    const g = layout.gates[0]!;
    expect(g.id).toBe(FROST_LOCK_GATE.id);
    expect(g.branch).toBe(B.lock);
    expect(g.period * (1 - g.openFraction)).toBeLessThanOrEqual(3.2);
    expect(g.style).toBe('floodgate');
    // the curtain and the feeder ramp
    expect(layout.curtains.filter((c) => c.branch === B.veil)).toHaveLength(1);
    const feeder = layout.branches[B.vault]!.secret!.feederRamps!;
    expect(feeder).toEqual([5]);
    const ramp = layout.ramps[feeder[0]!]!;
    expect(ramp.branch).toBe(0);
    expect(ramp.s).toBe(FROST_VAULT_RAMP.s);
    // `height` is the authored lip height plus the rise of the track under the ramp (fitRampsToGrade)
    expect(ramp.height - (ramp.grade ?? 0)).toBeCloseTo(FROST_VAULT_RAMP.height, 6);
    expect(FROST_VAULT_LEDGE_M).toBe(18);
    // nothing else on a route: no obstacle, hazard, booster, tunnel
    for (const list of [layout.obstacles, layout.hazards, layout.boosters]) for (const o of list) expect((o as { branch: number }).branch).toBe(0);
  });

  it('keeps every item on a route inside its channel', () => {
    const tmp = createTrackSample();
    const half = (b: number, s: number): number => spline.sampleAt(b, s, 0, tmp).halfWidth;
    for (const p of layout.pickups.filter((x) => x.branch >= 1)) expect(Math.abs(p.u) + 1.5, `pickup ${p.branch}@${p.s}`).toBeLessThanOrEqual(half(p.branch, p.s));
    for (const r of layout.rings.filter((x) => x.branch >= 1)) expect(Math.abs(r.u) + r.radius, `ring ${r.branch}@${r.s}`).toBeLessThanOrEqual(half(r.branch, r.s));
    for (const c of layout.curtains.filter((x) => x.branch >= 1)) expect(Math.abs(c.u) + c.width / 2, 'curtain').toBeLessThanOrEqual(half(c.branch, c.s));
    for (const g of layout.gates) expect(Math.abs(g.u) + g.width / 2, 'gate').toBeLessThanOrEqual(half(g.branch, g.s));
  });
});

// ═════════════════════════ 2. scripted drives ═════════════════════════

describe('scripted drives: the level routes from the main loop', () => {
  for (const key of ['lock', 'crevasse', 'veil'] as const) {
    it(`${key}: every hull at 70 and 95 kt gets in, rides it, rejoins, with no reset and no backward lurch`, () => {
      const res: PilotResult[] = [];
      for (const boat of HULLS) for (const kt of SPEEDS) {
        res.push(drivePilot(rigFor(boat), { boat, kt, route: B[key], start: 'main', approachM: 150, turnInM: 70, maxSeconds: 90 }));
      }
      const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
      expect(res.filter(complete).length, label).toBe(res.length);
      expect(res.reduce((s, r) => s + r.resets, 0)).toBe(0);
      expect(Math.min(...res.map((r) => r.worstProgressStep)), 'worst step').toBeGreaterThanOrEqual(-8);
      // the Veil's handover credits its skip in one step; the others do not lurch
      expect(Math.max(...res.map((r) => r.bestProgressStep)), 'best step').toBeLessThanOrEqual(key === 'veil' ? 25 : 15);
      expect([...res.map((r) => r.walls)].sort((a, b) => a - b)[res.length >> 1]!, 'median wall events').toBeLessThanOrEqual(12);
    });
  }

  it('lock: from seven arrival phases of the 7 s cycle every hull gets through, waiting at the closed gate at most 3.2 s, never reset', () => {
    let good = 0;
    let total = 0;
    let longest = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) for (const phase of [0, 1, 2, 3, 4, 5, 6]) {
      const rig = rigFor(boat);
      rig.run(Math.round(phase * 120));
      const r = drivePilot(rig, { boat, kt, route: B.lock, start: 'main', approachM: 150, turnInM: 70, maxSeconds: 90 });
      total++;
      if (complete(r)) good++;
      longest = Math.max(longest, r.longestSlowSeconds);
    }
    expect(good, 'drives that got through').toBe(total);
    expect(longest, 'longest wait').toBeLessThanOrEqual(3.2);
  });

  it('crevasse: the false wall is always broken on the way in (any hull, any lane of the doorway)', () => {
    let broke = 0;
    let total = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) for (const du of [-6, 0, 6, 12]) {
      const rig = rigFor(boat);
      let breaks = 0;
      rig.bus.on('break', () => { breaks++; });
      const r = drivePilot(rig, { boat, kt, route: B.crevasse, start: 'main', approachM: 150, turnInM: 70, maxSeconds: 90, aimU: du + 8 });
      total++;
      if (complete(r)) { if (breaks >= 1) broke++; }
    }
    expect(broke).toBe(total);
  });
});

/** Arm catastrophe i with the race leader and run until it has landed (as the race does on lap 2). */
function land(rig: Rig, i: number): boolean {
  const c = rig.layout.catastrophes[i]!;
  rig.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
  for (let t = 0; t < 120 * 14 && rig.sim.world.catastrophes[i]!.phase !== 2; t++) rig.run(1);
  return rig.sim.world.catastrophes[i]!.phase === 2;
}

describe('scripted drives: the Calving Flank, before and after the lap-2 calving', () => {
  it('is closed before it: no hull gets in or even reaches the route, and none is reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      const rig = rigFor(boat);
      rig.run(120 * 5);
      res.push(drivePilot(rig, { boat, kt, route: B.flank, start: 'main', approachM: 150, turnInM: 70, maxSeconds: 50 }));
    }
    expect(res.filter((r) => r.entered || r.furthest > 0.02).length).toBe(0);
  });

  it('is open after it: every hull at 70 and 95 kt gets in, rides it and rejoins, with no reset', () => {
    const res: PilotResult[] = [];
    for (const boat of HULLS) for (const kt of SPEEDS) {
      const rig = rigFor(boat);
      expect(land(rig, 0), 'the calving lands').toBe(true);
      res.push(drivePilot(rig, { boat, kt, route: B.flank, start: 'main', approachM: 150, turnInM: 70, maxSeconds: 90 }));
    }
    const label = res.map((r) => `${r.boat}@${r.kt} ${complete(r) ? 'ok' : `miss ${(r.furthest * 100).toFixed(0)}% ${r.end}`}`).join('; ');
    expect(res.filter(complete).length, label).toBe(res.length);
  });
});

describe('scripted drives: the Ice-Bridge Vault (ramp plus a timed Surge Vault)', () => {
  /** One try: the ramp's lane, fuel for a vault, Surge Vault pressed `at` metres from the ramp's centre on the main. */
  function attempt(boat: BoatId, kt: number, at: number | null, aimU = FROST_VAULT_RAMP.u): PilotResult {
    const rig = rigFor(boat);
    rig.boats[0]!.fuel = 4;
    let pressed = -1;
    return drivePilot(rig, {
      boat, kt, route: B.vault, start: 'main', approachM: 130, turnInM: 60, aimU, maxSeconds: 40,
      onTick: (t, rg) => {
        const c = rg.boats[0]!.cursor;
        if (at !== null && pressed < 0 && c.branch === 0 && c.mainS > FROST_VAULT_RAMP.s + at) pressed = t;
        rg.inputs[0]!.jump = pressed >= 0 && t - pressed < 42;
      },
    });
  }

  /**
   * Through the route, no reset, and back on the main loop. Past 90 kt the hull leaves the ledge with enough sideways way on to
   * carry across the main into the mouth of the Meltwater Veil, which opens 32 m after the vault's exit (the next secret: a chain);
   * the scripted pilot, which steers for the main's centre, ends its run wedged there, so a run that ends on branch 5 counts as
   * having rejoined.
   */
  const vaultDone = (r: PilotResult): boolean => r.entered && r.through && r.resets === 0 && (r.rejoined || r.end.startsWith(`b${B.veil}@`));

  it('is reached by every hull at 70 and 95 kt with ramp plus vault in some press, and left with no reset', () => {
    const lines: string[] = [];
    let got = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) {
      let ok = false;
      for (const at of [-8, -20, -40, 2, -30, 10, -55]) {
        const r = attempt(boat, kt, at);
        if (vaultDone(r)) { ok = true; lines.push(`${boat}@${kt} in@${at}`); break; }
      }
      if (ok) got++;
      else lines.push(`${boat}@${kt} miss`);
    }
    expect(got, lines.join('; ')).toBe(HULLS.length * SPEEDS.length);
  });

  it('is not reached by the ramp alone, at any of the speeds (the ledge wants the vault\'s fuel as well)', () => {
    let in_ = 0;
    for (const boat of HULLS) for (const kt of SPEEDS) {
      const r = attempt(boat, kt, null);
      if (r.entered || r.furthest > 0.2) in_++;
    }
    expect(in_).toBe(0);
  });
});

describe('scripted drives: the doorways hold', () => {
  /**
   * Run a boat at the wall of the main loop from main distance s, 7 m inside the wall on `side`, heading 40 degrees toward it. True
   * when it ends more than 1.5 m beyond the wall in plan, whichever branch its cursor is on. `stopAt`: the run ends when the boat
   * has reached that main distance.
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

  it('lets 0 of 12 boats out at four places outside each doorway window, and the opposite wall of the main stays solid', () => {
    for (const m of marks) {
      const door = m.doorway;
      const out: Array<readonly [number, number]> = [[door.s0 - 140, door.s0 - 6], [door.s0 - 80, door.s0 - 6], [door.s1 + 8, Infinity], [door.s1 + 60, Infinity]];
      let escapes = 0;
      let runs = 0;
      for (const [s, stopAt] of out) for (const boat of HULLS) { runs++; if (leaves(boat, s, door.side, 70, stopAt)) escapes++; }
      expect(runs).toBe(12);
      expect(escapes, `${m.key}: boats out through the wall outside the doorway`).toBe(0);
      const mid = (door.s0 + door.s1) / 2;
      let wrong = 0;
      for (const boat of HULLS) if (leaves(boat, mid, (-door.side) as 1 | -1, 70)) wrong++;
      expect(wrong, `${m.key}: the opposite wall at the doorway`).toBe(0);
    }
  });
});

// ═════════════════════════ 3. the scenery ═════════════════════════

interface Env {
  ctx: BuildContext;
  rt: ReturnType<typeof createBuildContext>;
  lights: LightSource[];
  kitGroup: THREE.Group;
  /** The meshes the modules added to ctx.root (names start `frost:`). */
  added: THREE.Object3D[];
  update(time: number, world: WorldState | null): void;
  dispose(): void;
}

function buildEnv(quality: QualityPreset, only?: readonly FrostRouteKey[]): Env {
  const lay = createFrostmawLayout();
  const sp = new TrackSpline(lay.branches);
  const rt = createBuildContext({ layout: lay, spline: sp, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return rt.lights.add(src); } } };
  const modules = only ? only.map((k) => frostmawSecretModules[FROST_ROUTE_ORDER.indexOf(k)]!) : frostmawSecretModules;
  for (const m of modules) m(ctx);
  const kitGroup = new THREE.Group();
  rt.kit.flush(kitGroup);
  const added = [...rt.root.children];
  return {
    ctx, rt, lights, kitGroup, added,
    update(time, world) { for (const p of rt.dynamics) p.update(1 / 60, time, NO_CAMERA, world); },
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      kitGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
    },
  };
}

const named = (env: Env, prefix: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  env.rt.root.traverse((o) => { if (o.name.startsWith(prefix)) out.push(o); });
  return out;
};

const centreOf = (o: THREE.Object3D): THREE.Vector3 => {
  o.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(o);
  return box.getCenter(new THREE.Vector3());
};

describe('the scenery of the hidden routes', () => {
  const env = buildEnv('high');
  const rooms = frostRooms(env.ctx.layout, env.ctx.spline);

  it('has a module for each route, finds the five routes by their secret ids and builds nothing for a layout without them', () => {
    expect(frostmawSecretModules).toHaveLength(5);
    expect(rooms.map((r) => r.key)).toEqual(FROST_ROUTE_ORDER);
    expect(rooms.map((r) => r.branch)).toEqual([1, 2, 3, 4, 5]);
    const bare = frostRooms({ branches: [layout.branches[0]!] }, new TrackSpline([layout.branches[0]!]));
    expect(bare).toEqual([]);
    for (const r of rooms) {
      expect(r.mouthS).toBeGreaterThan(5);
      expect(r.mouthS).toBeLessThan(r.length * 0.5);
      expect(r.door).toEqual(marks.find((m) => m.key === r.key)!.doorway);
    }
  });

  it('stands every route\'s clue prop at its entrance, on the wall side, in view of the main loop', () => {
    const tmp = createTrackSample();
    for (const f of SECRET_FACTS) {
      const room = rooms.find((r) => r.branch === f.branch)!;
      const found = named(env, f.clue.prop);
      expect(found.length, `${f.id}: an object named ${f.clue.prop}`).toBeGreaterThanOrEqual(1);
      const c = centreOf(found[0]!);
      // within reach of the entrance: the place where the route's centre line crosses the wall
      const at = wallFrame(env.ctx, room, markOf(room.key).mouthMainS, 0, 0);
      const hw = spline.sampleAt(0, markOf(room.key).mouthMainS, 0, tmp).halfWidth;
      expect(Math.hypot(c.x - at.x, c.z - at.z), `${f.id}: ${f.clue.prop} is ${Math.hypot(c.x - at.x, c.z - at.z).toFixed(0)} m from the mouth`).toBeLessThan(75);
      expect(hw).toBeGreaterThan(20);
      // alwaysVisible: the clue shows from lap 1 (the flank's crack is there before the calving)
      expect(found[0]!.userData.alwaysVisible, `${f.id} clue visible`).toBe(true);
      expect(found[0]!.visible).toBe(true);
    }
  });

  it('gives every route lit edge markers on both banks and a lamp every 12 m (the rims stand within 1.5 m of the water edge along the route)', () => {
    const tmp = createTrackSample();
    for (const room of rooms) {
      const own = buildEnv('high', [room.key]);
      // the rim's tint: collect its vertices from the kit's meshes and, for the Flank, the gorge's own meshes
      const rimColor = ICE.rim.color.toLowerCase();
      const pts: THREE.Vector3[] = [];
      const collect = (mesh: THREE.Mesh): void => {
        const pos = mesh.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i));
      };
      own.kitGroup.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.toLowerCase().includes(rimColor)) collect(m); });
      own.rt.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.toLowerCase().includes(rimColor)) collect(m); });
      expect(pts.length, `${room.key}: rim vertices`).toBeGreaterThan(40);
      let wanted = 0;
      let met = 0;
      const misses: string[] = [];
      for (let s = Math.max(20, room.mouthS + 14); s < room.length - 30; s += 9) {
        const q = own.ctx.spline.sampleAt(room.branch, s, 0, tmp);
        for (const side of [-1, 1]) {
          const x = q.cx + q.rx * side * (q.halfWidth - 0.04);
          const z = q.cz + q.rz * side * (q.halfWidth - 0.04);
          const y = q.cy + side * q.halfWidth * q.bankTan + 0.6;
          // a rim over another channel's clear volume is left out on purpose: count only places where none of the other channels is near
          if (own.ctx.spline.samples(0).some((n) => (n.x - x) ** 2 + (n.z - z) ** 2 < (n.w + 6) ** 2 && Math.abs(n.y - y) < 40) && room.key !== 'veil') continue;
          wanted++;
          if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 3.2 && Math.abs(p.y - y) < 1.5)) met++;
          else misses.push(`${side > 0 ? 'R' : 'L'}${s.toFixed(0)}`);
        }
      }
      expect(wanted, `${room.key}: stations checked`).toBeGreaterThan(10);
      expect(met / wanted, `${room.key}: ${met} of ${wanted} edge stations carry a rim (missing ${misses.join(' ')})`).toBeGreaterThanOrEqual(0.9);
      own.dispose();
    }
  });

  it('lights the boat: steady cyan lights over the water of every route, none pulsing but the Flank\'s gate switch', () => {
    const perBranch = new Map<number, number>();
    for (const l of env.lights) {
      let at = -1;
      let near = 60 ** 2;
      for (const r of rooms) for (const n of env.ctx.spline.samples(r.branch)) {
        const d = (n.x - l.x) ** 2 + (n.z - l.z) ** 2 + (n.y + 10 - l.y) ** 2;
        if (d < near) { near = d; at = r.branch; }
      }
      if (at >= 0) perBranch.set(at, (perBranch.get(at) ?? 0) + 1);
    }
    for (const r of rooms) expect(perBranch.get(r.branch) ?? 0, `${r.key} lights`).toBeGreaterThanOrEqual(2);
    expect(env.lights.length).toBeLessThanOrEqual(24);
    // cyan-white over every route; the only warm lights are the Lock Cut's amber lamps, its clue
    const cyan = (c: string): boolean => /^#[5-b][0-9a-f][e-f][0-9a-f]{3}$/.test(c);
    for (const l of env.lights) {
      const c = String(l.color).toLowerCase();
      if (!cyan(c)) expect(/^#f[a-f][c-f][0-9a-f]{3}$|^#ff[a-f0-9]{4}$/.test(c) && parseInt(c.slice(5, 7), 16) < 0xc0, `${c} is an amber lock lamp`).toBe(true);
    }
    expect(env.lights.filter((l) => !cyan(String(l.color).toLowerCase())).length, 'amber lamps').toBeLessThanOrEqual(3);
    // a pulse, where there is one, is a function of the gate only: constant in time (so it cannot flicker)
    for (const l of env.lights) if (l.pulse) {
      const vals = [0, 0.1, 0.37, 1, 5.3, 40].map((t) => l.pulse!(t));
      expect(new Set(vals).size).toBe(1);
    }
  });

  it('paints every shell at or above the brightness floor and below the white-out ceiling, in bands too close to ever flicker', () => {
    for (const t of ICE_SHELL_TINTS) {
      expect(tintLuma(t), t.color).toBeGreaterThanOrEqual(ICE_FLOOR_LUMA);
      expect(tintLuma(t), t.color).toBeLessThanOrEqual(ICE_CEIL_LUMA);
    }
    for (const t of [ICE.rim, ICE.rib, ICE.lamp, ICE.crack]) expect(tintLuma(t), t.color).toBeGreaterThan(tintLuma(ICE.shell[0][0]));
    // the two parities of a band differ by less than the registered contrast
    for (let g = 0; g < 3; g++) {
      const a = tintLuma(ICE.shell[0][g]!);
      const b = tintLuma(ICE.shell[1][g]!);
      expect(Math.abs(a - b) / Math.max(a, b), `group ${g}`).toBeLessThanOrEqual(FROST_PATTERNS.iceBands.contrast);
    }
    // every emissive colour the modules put in the kit is one of the palette's
    const palette = new Set([...ICE_SHELL_TINTS, ICE.rim, ICE.rib, ICE.lamp, ICE.crack].map((t) => t.color.toLowerCase()));
    env.kitGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.name.includes('emissive:')) return;
      const color = /emissive:(#[0-9a-f]{6})/i.exec(m.name)?.[1]?.toLowerCase();
      expect(color && palette.has(color), `${m.name} is a palette colour`).toBe(true);
    });
    // and nothing the routes add paints darker: the props' emissive materials too
    for (const o of named(env, 'frost:')) o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardNodeMaterial;
      if (mat.emissive && mat.emissiveIntensity > 0) expect(mat.emissiveIntensity, m.name).toBeGreaterThanOrEqual(1);
    });
  });

  it('registers every pattern it repeats with core/flashSafety, safe: ice bands 24 m, ribs 64 m, lamps 12 m', () => {
    const reg = registeredPatterns().filter((p) => p.name.startsWith('frost:'));
    expect(reg.map((p) => p.name).sort()).toEqual(['frost:iceBands', 'frost:lamps', 'frost:ribs']);
    for (const p of reg) expect(patternIsSafe(p), p.name).toBe(true);
    expect(FROST_PATTERNS.iceBands.periodM).toBe(BAND_M * 2);
    expect(FROST_PATTERNS.ribs.periodM).toBe(RIB_M);
    expect(FROST_PATTERNS.lamps.periodM).toBe(LAMP_M);
    // the ribs are the slowest full-contrast rhythm the rule allows; the lamps are tiny; the bands faint
    expect(patternHz(FROST_PATTERNS.ribs)).toBeLessThanOrEqual(LAMP_MAX_HZ);
    expect(FROST_PATTERNS.lamps.area).toBeLessThanOrEqual(0.02);
    expect(FROST_PATTERNS.iceBands.contrast).toBeLessThanOrEqual(0.095);
  });

  it('keeps the ceiling at least 24 m over the local water everywhere in a channel, on straight and banked sections', () => {
    for (const hw of [8, 11, 16]) for (const bank of [-0.12, 0, 0.1]) for (const profile of [{}, { closure: 0.8 }, { crownH: 30 }]) {
      const sec = crossSection(hw, bank, { ...SHELL, ...profile }, 16);
      expect(sec.minCeilingM, `hw ${hw} bank ${bank} ${JSON.stringify(profile)}`).toBeGreaterThanOrEqual(CLEAR_H + CEILING_SPARE_M - 1e-6);
      for (const v of sec.verts) if (Math.abs(v.u) <= hw && v.group === 2) expect(v.h - v.u * bank).toBeGreaterThanOrEqual(CLEAR_H + CEILING_SPARE_M - 1e-6);
    }
    // the same number of vertices at every station of a route
    const a = crossSection(9, 0.05, SHELL, 16).verts.length;
    expect(crossSection(14, -0.08, SHELL, 16).verts.length).toBe(a);
    // a slit crevasse and a gorge keep the topology rules too
    expect(crossSection(9, 0, { ...SHELL, closure: 0.8 }, 16).slitAfter).toBeGreaterThan(0);
    expect(crossSection(9, 0, { ...SHELL, floor: true, crownH: 24 }, 12).verts.some((v) => v.group === 3)).toBe(true);
  });

  it('builds shells that face the water, with a sane triangle count and the clear height over the channel', () => {
    const shared = sharedOf(env.ctx);
    for (const room of rooms) {
      const sink = new OwnSink();
      const stats = buildShell(env.ctx, shared.clear, room, sink, {
        name: room.key, s0: Math.max(0, room.mouthS - 6), s1: room.length - 60,
        profile: room.key === 'flank' ? { floor: true, crownH: 24, gap: 1.6 } : { closure: room.key === 'crevasse' ? 0.8 : 1 },
        ribs: room.key !== 'flank', ...(room.key === 'flank' ? { below: 8 } : {}),
      });
      expect(stats.triangles, `${room.key} triangles`).toBeGreaterThan(300);
      expect(stats.triangles, `${room.key} triangles`).toBeLessThan(60_000);
      if (room.key !== 'flank') expect(stats.minCeilingM, `${room.key} ceiling`).toBeGreaterThanOrEqual(CLEAR_H + CEILING_SPARE_M - 1e-6);
      const holder = new Owned();
      const meshes = sink.meshes(env.ctx, `t:${room.key}`, holder);
      let inward = 0;
      let total = 0;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
      for (const mesh of meshes) {
        const pos = mesh.geometry.getAttribute('position');
        const index = mesh.geometry.getIndex()!;
        for (let i = 0; i < index.count; i += 3) {
          a.fromBufferAttribute(pos, index.getX(i)); b.fromBufferAttribute(pos, index.getX(i + 1)); c.fromBufferAttribute(pos, index.getX(i + 2));
          n.copy(b).sub(a).cross(c.clone().sub(a));
          if (n.lengthSq() < 1e-9) continue;
          n.normalize();
          const mid = a.clone().add(b).add(c).divideScalar(3);
          // the nearest route node: the triangle must face the water's centre line
          let best = Infinity;
          let node = env.ctx.spline.samples(room.branch)[0]!;
          for (const m of env.ctx.spline.samples(room.branch)) {
            const d = (m.x - mid.x) ** 2 + (m.z - mid.z) ** 2;
            if (d < best) { best = d; node = m; }
          }
          const toward = new THREE.Vector3(node.x - mid.x, node.y + 3 - mid.y, node.z - mid.z);
          total++;
          if (toward.dot(n) > 0) inward++;
        }
      }
      expect(total, `${room.key} triangles checked`).toBeGreaterThan(300);
      expect(inward / total, `${room.key}: share of triangles facing the water`).toBeGreaterThanOrEqual(0.97);
      holder.dispose();
    }
  });

  it('hides the Flank\'s gorge, its lights and nothing else until the calving has landed, and shows it at phase 2', () => {
    const e = buildEnv('high', ['flank']);
    const gorge = named(e, 'frost:flank:gorge') as THREE.Mesh[];
    expect(gorge.length).toBeGreaterThanOrEqual(3);
    const world = (phase: number): WorldState => ({ catastrophes: [{ phase }] } as unknown as WorldState);
    for (const w of [null, world(0), world(1)]) {
      e.update(0, w);
      for (const m of gorge) expect(m.visible, `gorge hidden at ${w ? `phase ${w.catastrophes[0]!.phase}` : 'no world'}`).toBe(false);
      expect(e.lights.filter((l) => l.pulse).length, 'gated lights').toBeGreaterThanOrEqual(3);
      for (const l of e.lights) if (l.pulse) expect(l.pulse(0), 'its lights are off').toBe(0);
      // the clue stays: the crack and its steam show from the start
      expect(named(e, 'frost:flank:crack')[0]!.visible).toBe(true);
      expect(named(e, 'frost:flank:steam')[0]!.visible).toBe(true);
    }
    e.update(1, world(2));
    for (const m of gorge) expect(m.visible).toBe(true);
    for (const l of e.lights) if (l.pulse) expect(l.pulse(0), 'its lights are on').toBe(1);
    for (const m of gorge) {
      expect(m.userData.noMerge, 'never merged away by the budget pass').toBe(true);
      expect(m.castShadow).toBe(false);
    }
    e.dispose();
  });

  it('dresses the vault with an ice-bridge deck under the ledge, plumes of steam, and omits only the terrain rows it replaces', () => {
    const vaultMouth = markOf('vault').mouthS;
    expect(vaultOmitEnd()).toBeCloseTo(vaultMouth + VAULT_DECK_OVER_M, 1);
    expect(frostmawSecretOmit(B.vault, 3)).toBe(true);
    expect(frostmawSecretOmit(B.vault, vaultMouth)).toBe(true);
    expect(frostmawSecretOmit(B.vault, vaultMouth + VAULT_DECK_OVER_M + 30)).toBe(false);
    for (const s of [0, 40, 200, 300]) expect(frostmawSecretOmit(B.flank, s), `flank ${s}`).toBe(true);
    for (const b of [0, B.lock, B.crevasse, B.veil]) for (const s of [0, 60, 250]) expect(frostmawSecretOmit(b, s), `branch ${b} @${s}`).toBe(false);
    expect(named(env, 'frost:vault:plume')).toHaveLength(1);
    expect(named(env, 'frost:vault:vent').length).toBe(2);
    expect(env.ctx.mist.length).toBeGreaterThanOrEqual(4);
  });

  it('names the doorway mouths the terrain must leave open: the four level routes, on their own side, over their own window', () => {
    const mouths = frostmawSecretMouths();
    expect(mouths.map((m) => m.key).sort()).toEqual(['crevasse', 'flank', 'lock', 'veil']);
    for (const m of mouths) {
      const mark = marks.find((x) => x.key === m.key)!;
      const door = mark.doorway;
      expect(m.side).toBe(door.side);
      expect(Number.isInteger(m.s0) && Number.isInteger(m.s1), `${m.key}: whole metres`).toBe(true);
      expect(m.s1 - m.s0).toBeGreaterThanOrEqual(60);
      expect(Math.min(m.s1, door.s1) - Math.max(m.s0, door.s0), `${m.key}: the cut lies over the doorway window`).toBeGreaterThan(30);
      // the cut is centred on the main's own distance at the mouth (where the centre line crosses the wall)
      expect((m.s0 + m.s1) / 2, m.key).toBeCloseTo(mark.mouthMainS, -1);
    }
    // a route that is entered by a jump has no doorway to cut
    expect(mouths.some((m) => m.key === 'vault')).toBe(false);
  });

  it('builds with no overlay, no text and no screen effect: only groups and meshes of the world, none a sprite or a camera child', () => {
    // (the light pool's own spots and points are the runtime's, not the modules')
    const mine = env.added.filter((o) => !(o as THREE.Light).isLight);
    expect(mine.length).toBeGreaterThanOrEqual(10);
    for (const o of mine) {
      expect(o.parent, o.name).toBe(env.rt.root);
      expect(o.name.startsWith('frost:'), `a top-level object of the routes is named: ${o.name} (${o.type})`).toBe(true);
      o.traverse((c) => {
        expect((c as THREE.Sprite).isSprite, c.name).not.toBe(true);
        expect((c as THREE.Camera).isCamera, c.name).not.toBe(true);
        expect((c as THREE.Light).isLight, c.name).not.toBe(true);
      });
    }
    const bounds = env.rt.dynamics.filter((d) => d.bounds);
    expect(bounds.length).toBeGreaterThanOrEqual(5);
    for (const d of bounds) expect(d.bounds!.radius).toBeLessThan(500);
  });

  it('is deterministic (same geometry twice), within the budget, and disposes clean', () => {
    const sum = (e: Env): { meshes: number; verts: number; checksum: number } => {
      let meshes = 0, verts = 0, checksum = 0;
      const visit = (o: THREE.Object3D): void => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        const pos = m.geometry.getAttribute('position');
        verts += pos.count;
        for (let i = 0; i < pos.count; i += 7) checksum += pos.getX(i) * 1.3 + pos.getY(i) * 0.7 + pos.getZ(i) * 0.31;
      };
      e.kitGroup.traverse(visit);
      e.rt.root.traverse(visit);
      return { meshes, verts, checksum: Math.round(checksum * 1000) / 1000 };
    };
    const a = sum(env);
    const e2 = buildEnv('high');
    const b = sum(e2);
    expect(b).toEqual(a);
    // (60 until the interiors were told apart: the vault's stacked ice and the veil's water-hollowed ice are materials of their
    // own, each a mesh more in the chunks they share with the crevasse's; the lightest setting keeps to one ice)
    expect(a.meshes).toBeLessThanOrEqual(64);
    expect(a.verts).toBeLessThanOrEqual(260_000);
    e2.dispose();
    expect(e2.rt.root.children.filter((c) => c.name.startsWith('frost:'))).toHaveLength(0);
    // low quality builds too, with fewer vertices
    const low = buildEnv('low');
    expect(sum(low).verts).toBeLessThan(a.verts);
    low.dispose();
  });
});

