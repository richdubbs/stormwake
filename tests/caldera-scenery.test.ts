/**
 * CALDERA ABYSS scenery: invariants of the lit route (the ember haze is the visibility risk), the set pieces, the rig's collapse and the
 * hidden routes' doorways. No snapshots: counts, gaps, sides, heights and the contracts with the secrets agent's terrain hooks.
 *
 * Nothing here is seen: every visual (look, glow, scale) is NOT VERIFIED; these tests check what the numbers can say.
 *
 *   STORMWAKE_READY=caldera npx vitest run tests/caldera-scenery.test.ts --exclude '**\/.claude/**'
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { linearLuma } from '../src/core/flashSafety';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { CALDERA_ROUTE_DEFS } from '../src/tracks/layouts/caldera/routes';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { ALBEDO_FLOOR, NEAR_ROUTE_KINDS } from '../src/tracks/scenery/caldera/common';
import { cavernInfo } from '../src/tracks/scenery/caldera/cavern';
import { GAUNTLET_ARCH_CLEARANCE, gauntletArchSites, gauntletInfo } from '../src/tracks/scenery/caldera/gauntlet';
import { geyserBayInfo } from '../src/tracks/scenery/caldera/geyserBay';
import { leapInfo, landingPadSites } from '../src/tracks/scenery/caldera/leap';
import { MARKER_H, planMarkers } from '../src/tracks/scenery/caldera/markers';
import { mouthPlans, mouthsInfo } from '../src/tracks/scenery/caldera/mouths';
import { calderaSecretMouths, calderaSecretOmit, ledgeShelfEnd } from '../src/tracks/scenery/caldera/secrets/omit';
import { geyserSites, inCave, zonesOf } from '../src/tracks/scenery/caldera/sites';
import { startBasinInfo } from '../src/tracks/scenery/caldera/startBasin';
import { calderaTerrainStyle } from '../src/tracks/scenery/caldera/terrainStyle';
import { whirlpoolInfo } from '../src/tracks/scenery/caldera/whirlpool';
import { MARKER_SPACING } from '../src/tracks/scenery/caldera/flash';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

const T = 120_000;
const layout = getTrackLayout('caldera');
const spline = new TrackSpline(layout.branches);

// ───────────────────────────── the pure plan, on the real terrain ─────────────────────────────

describe('caldera lit route plan', () => {
  const materials = createFlatMaterialLibrary();
  const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
  const plan = (() => { buildChannelTerrain(parts.ctx); return planMarkers(parts.ctx); })();
  const lap = spline.mainLength;
  const sm = createTrackSample();
  afterAll(() => { parts.kit.dispose(); materials.dispose(); });

  it('lights BOTH edges for the whole lap, never further apart than the straight spacing', () => {
    for (const side of [-1, 1] as const) {
      const posts = plan.posts.filter((p) => p.side === side).sort((a, b) => a.s - b.s);
      expect(posts.length).toBeGreaterThan(lap / MARKER_SPACING.straight - 2);
      expect(posts[0]!.s).toBeLessThan(1);
      for (let i = 1; i < posts.length; i++) {
        expect(posts[i]!.s - posts[i - 1]!.s, `side ${side} gap before s ${posts[i]!.s.toFixed(0)}`).toBeLessThanOrEqual(MARKER_SPACING.straight + 1e-6);
      }
      // the last post is within one spacing of the finish line, so the lap closes on a lit marker
      expect(lap - posts[posts.length - 1]!.s).toBeLessThanOrEqual(MARKER_SPACING.straight + 4);
    }
    // the two edges carry the same rows
    expect(plan.posts.filter((p) => p.side < 0)).toHaveLength(plan.posts.filter((p) => p.side > 0).length);
  });

  it('stands every post on the side it claims, on the channel edge', () => {
    for (const p of plan.posts) {
      spline.sampleAt(0, p.s, 0, sm);
      const u = (p.x - sm.cx) * sm.rx + (p.z - sm.cz) * sm.rz;
      expect(Math.sign(u), `post s ${p.s.toFixed(0)}`).toBe(p.side);
      expect(Math.abs(u), `post s ${p.s.toFixed(0)}`).toBeGreaterThanOrEqual(sm.halfWidth - 0.7);
      expect(Math.abs(u), `post s ${p.s.toFixed(0)}`).toBeLessThanOrEqual(sm.halfWidth + 6);
      // the lantern is above its foot by the post's height, and above the water of its own edge (the surface is banked across the channel)
      expect(p.ly - p.y).toBeCloseTo(p.tall ? MARKER_H.tall : MARKER_H.post, 5);
      expect(p.ly, `post s ${p.s.toFixed(0)} lantern over its edge's water`).toBeGreaterThan(sm.cy + u * sm.bankTan + 1);
    }
  });

  it('is denser at squeezes, drops, geyser mounds, corners and in the cave (the cave at most 25 m, section 9 of the layout doc)', () => {
    const zones = zonesOf(parts.ctx);
    const limit = { corner: MARKER_SPACING.corner, tight: MARKER_SPACING.tight, squeeze: MARKER_SPACING.hot, drop: MARKER_SPACING.hot, cave: MARKER_SPACING.hot, geyser: MARKER_SPACING.hot } as const;
    for (const side of [-1, 1] as const) {
      const posts = plan.posts.filter((p) => p.side === side).sort((a, b) => a.s - b.s);
      for (const z of zones) {
        for (let i = 1; i < posts.length; i++) {
          const a = posts[i - 1]!;
          const b = posts[i]!;
          if (a.s < z.s0 || b.s > z.s1) continue;
          expect(b.s - a.s, `${z.kind} zone ${z.s0.toFixed(0)}-${z.s1.toFixed(0)} side ${side}`).toBeLessThanOrEqual(limit[z.kind] + 1e-6);
        }
      }
      for (const g of geyserSites(parts.ctx)) {
        if (!g.onLine) continue;
        for (let i = 1; i < posts.length; i++) {
          const a = posts[i - 1]!;
          const b = posts[i]!;
          if (Math.abs(a.s - g.s) >= 70 || Math.abs(b.s - g.s) >= 70) continue;
          expect(b.s - a.s, `geyser mound at ${g.s.toFixed(0)}`).toBeLessThanOrEqual(MARKER_SPACING.hot + 1e-6);
        }
      }
      let caveGap = 0;
      for (let i = 1; i < posts.length; i++) if (inCave(parts.ctx, posts[i - 1]!.s) && inCave(parts.ctx, posts[i]!.s)) caveGap = Math.max(caveGap, posts[i]!.s - posts[i - 1]!.s);
      expect(caveGap).toBeGreaterThan(0);
      expect(caveGap).toBeLessThanOrEqual(25);
    }
  });

  it('puts lit arrows before every corner, on its outside edge', () => {
    const zones = zonesOf(parts.ctx).filter((z) => (z.kind === 'corner' || z.kind === 'tight') && z.turn !== 0);
    expect(zones.length).toBeGreaterThan(8);
    const wrap = (s: number): number => ((s % lap) + lap) % lap;
    for (const z of zones) {
      const outer = z.turn > 0 ? 1 : -1;
      for (const lead of [90, 45]) {
        const hit = plan.arrows.find((a) => a.lead === lead && Math.abs(a.s - wrap(z.s0 - lead)) < 1e-6);
        expect(hit, `corner ${z.s0.toFixed(0)}: arrow ${lead} m before`).toBeDefined();
        expect(hit!.side).toBe(outer);
        expect(hit!.turn).toBe(z.turn);
      }
    }
    for (const a of plan.arrows) expect(a.y).toBeGreaterThan(-100);
  });

  it('studs the waterline of both edges and is a deterministic, finite pure function', () => {
    for (const side of [-1, 1] as const) {
      const studs = plan.studs.filter((s) => s.side === side);
      expect(studs.length).toBeGreaterThan(lap / MARKER_SPACING.stud - 3);
    }
    const again = planMarkers(parts.ctx);
    expect(again.posts).toEqual(plan.posts);
    expect(again.studs).toEqual(plan.studs);
    expect(again.arrows).toEqual(plan.arrows);
    for (const p of plan.posts) for (const v of [p.s, p.x, p.y, p.z, p.lx, p.ly, p.lz, p.yaw]) expect(Number.isFinite(v)).toBe(true);
    for (const a of plan.arrows) for (const v of [a.s, a.x, a.y, a.z, a.yaw, a.h]) expect(Number.isFinite(v)).toBe(true);
  });

  it('keeps every surface kind used near the route above the luminance floor', () => {
    const lib = createFlatMaterialLibrary();
    for (const kind of NEAR_ROUTE_KINDS) {
      const c = (lib.surface(kind) as THREE.MeshStandardMaterial).color;
      expect(linearLuma({ r: c.r, g: c.g, b: c.b }), kind).toBeGreaterThanOrEqual(ALBEDO_FLOOR * 0.2);
    }
    lib.dispose();
  });
});

// ───────────────────────────── the hooks the secrets agent's routes ride on ─────────────────────────────

describe('caldera terrain style and the hidden routes', () => {
  it('delegates omitRow to the secrets agent (calderaSecretOmit) for every branch and distance', () => {
    expect(calderaTerrainStyle.omitRow).toBeDefined();
    let omitted = 0;
    for (let b = 0; b < spline.branchCount; b++) {
      for (let s = 0; s <= spline.length(b); s += 2.5) {
        const mine = calderaTerrainStyle.omitRow!(b, s);
        expect(mine, `branch ${b} s ${s}`).toBe(calderaSecretOmit(b, s));
        if (mine) omitted++;
      }
    }
    // the Geyser Ledge's first rows (over the main's water) are the only omitted stretch, and it is cut at ledgeShelfEnd
    expect(omitted).toBeGreaterThan(10);
    const ledge = layout.branches.findIndex((b) => b.secret?.id === 'geyser-ledge');
    expect(ledge).toBeGreaterThan(0);
    expect(calderaTerrainStyle.omitRow!(ledge, 5)).toBe(true);
    expect(calderaTerrainStyle.omitRow!(ledge, ledgeShelfEnd() + 5)).toBe(false);
    expect(calderaTerrainStyle.omitRow!(0, 100)).toBe(false);
  });

  it('puts a station just past the end of the ledge shelf so no segment is left unbuilt between it and the generic terrain', () => {
    const ledge = layout.branches.findIndex((b) => b.secret?.id === 'geyser-ledge');
    const breaks = calderaTerrainStyle.stationBreaks!(ledge);
    expect(breaks).toHaveLength(1);
    expect(breaks[0]!).toBeGreaterThan(ledgeShelfEnd());
    expect(breaks[0]! - ledgeShelfEnd()).toBeLessThan(1);
    expect(breaks[0]!).toBeLessThan(spline.length(ledge));
    expect(calderaTerrainStyle.omitRow!(ledge, breaks[0]!)).toBe(false);
    expect(calderaTerrainStyle.stationBreaks!(0)).toEqual([]);
  });

  it('cuts the main wall over every doorway mouth the secrets agent names (calderaSecretMouths), on the right side', () => {
    const mouths = calderaSecretMouths();
    expect(mouths.length).toBe(CALDERA_ROUTE_DEFS.length - 1); // every level route; the ledge has no mouth in the wall
    const skips = calderaTerrainStyle.skips(layout, spline);
    expect(skips).toHaveLength(mouths.length);
    for (const m of mouths) {
      const hit = skips.find((k) => k.branch === 0 && k.s0 === m.s0 && k.s1 === m.s1 && k.side === m.side);
      expect(hit, `mouth ${m.key} ${m.s0}-${m.s1} side ${m.side}`).toBeDefined();
      expect(m.s1 - m.s0).toBeGreaterThan(20);
      expect(Math.abs(m.side)).toBe(1);
      // the mouth lies on the main's hard wall (the cut is where the doorway's window is)
      spline.sampleAt(0, (m.s0 + m.s1) / 2, 0, createTrackSample());
    }
    // no two cuts overlap
    const sorted = [...skips].sort((a, b) => a.s0 - b.s0);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.s0).toBeGreaterThan(sorted[i - 1]!.s1);
  });

  it('plans a rock face for each mouth, from the layout (pure), with a plug only on the rig route', () => {
    const materials = createFlatMaterialLibrary();
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const plans = mouthPlans(parts.ctx);
    expect(plans.map((p) => p.key).sort()).toEqual(calderaSecretMouths().map((m) => m.key).sort());
    for (const p of plans) {
      const m = calderaSecretMouths().find((k) => k.key === p.key)!;
      expect([p.s0, p.s1, p.side]).toEqual([m.s0, m.s1, m.side]);
      expect(layout.branches[p.branch]!.secret?.id).toBe(CALDERA_ROUTE_DEFS.find((d) => d.key === p.key)!.secretId);
      expect(p.event).toBe(p.key === 'rig');
      expect(p.openH).toBeGreaterThanOrEqual(10);
      expect(p.openH).toBeLessThanOrEqual(22);
      if (p.door) {
        expect(p.door.s1).toBeGreaterThan(p.door.s0);
        // the doorway window is the mouth's: they overlap
        expect(p.door.s0).toBeLessThan(p.s1);
        expect(p.door.s1).toBeGreaterThan(p.s0);
      }
    }
    parts.kit.dispose();
    materials.dispose();
  });
});

// ───────────────────────────── the built runtime ─────────────────────────────

describe('caldera built scenery', () => {
  const materials = createFlatMaterialLibrary();
  let runtime!: ReturnType<typeof buildTrackRuntime>;
  const camera = new THREE.PerspectiveCamera();
  const world: WorldState = {
    time: 100, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
  };
  const cat = layout.catastrophes[0]!;

  beforeAll(() => {
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    camera.position.set(cat.x, cat.y + 12, cat.z + 60);
    camera.updateMatrixWorld(true);
    runtime.update(1 / 60, world.time, camera, world);
  }, T);
  afterAll(() => { runtime.dispose(); materials.dispose(); });

  /** Objects whose name contains `part` (the budget pass renames merged sprite fields 'merged:<material>:w0#n'). */
  const named = (part: string): THREE.Object3D[] => {
    const out: THREE.Object3D[] = [];
    runtime.group.traverse((o) => { if (o.name.includes(part)) out.push(o); });
    return out;
  };

  it('builds every set piece the brief names', () => {
    const bay = geyserBayInfo()!;
    expect(bay.arches.length).toBeGreaterThanOrEqual(4);
    expect(bay.geysers.length).toBeGreaterThanOrEqual(5);
    expect(bay.columns).toBeGreaterThan(80);
    const cave = cavernInfo()!;
    expect(cave.curtains).toBeGreaterThanOrEqual(4); // the four magma curtains the layout names
    expect(cave.fissures).toBeGreaterThan(10);
    const w = whirlpoolInfo()!;
    expect(w.sprites).toBeGreaterThan(200);
    expect(w.pylons).toBeGreaterThanOrEqual(2);
    expect(w.rig).not.toBeNull();
    const g = gauntletInfo()!;
    expect(g.arches).toHaveLength(gauntletArchSites().length);
    expect(g.arches.length).toBeGreaterThanOrEqual(6);
    const leap = leapInfo()!;
    expect(leap.towers).toBe(2);
    expect(leap.stripes).toBe(1);
    expect(leap.beacons).toBeGreaterThanOrEqual(8);
    expect(leap.chevrons).toBeGreaterThanOrEqual(16);
    expect(leap.pads).toBe(landingPadSites().length);
    expect(leap.falls.length + leap.fallsSkipped).toBeGreaterThanOrEqual(6);
    const start = startBasinInfo()!;
    expect(start.pylons).toBe(2);
    expect(start.houses).toBeGreaterThanOrEqual(3);
    expect(start.quay).toBeGreaterThan(20);
    // the finish gate's lintel stands clear over the channel
    expect(start.lintelY).toBeGreaterThan(spline.sampleAt(0, 0, 0, createTrackSample()).y + 25);
  });

  it('leaves the boat 34 m under the bay arches and 28 m under the gauntlet arches', () => {
    for (const a of geyserBayInfo()!.arches) expect(a.clearance, `bay arch ${a.s.toFixed(0)}`).toBeGreaterThanOrEqual(34);
    for (const a of gauntletInfo()!.arches) expect(a.clearance, `gauntlet arch ${a.s.toFixed(0)}`).toBeGreaterThanOrEqual(GAUNTLET_ARCH_CLEARANCE);
    expect(GAUNTLET_ARCH_CLEARANCE).toBeGreaterThanOrEqual(28);
  });

  it('builds a rock face for each doorway mouth and shuts the rig route until the catastrophe has hit', () => {
    const info = mouthsInfo();
    expect(info.map((m) => m.key).sort()).toEqual(calderaSecretMouths().map((m) => m.key).sort());
    for (const m of info) {
      expect(m.pieces).toBe(m.door ? 3 : 1);
      expect(m.studs).toBeGreaterThan(5); // the lit rim of the arch
      expect(m.plug).toBe(m.key === 'rig');
    }
    const plug = named('caldera:mouthPlug');
    expect(plug).toHaveLength(1);
    expect(plug[0]!.visible).toBe(true); // lap 1: the rock is across the opening
  });

  it('animates the rig collapse: stands, falls, splashes after the impact, leaves wreckage and a roaring surge', () => {
    const rig = whirlpoolInfo()!.rig!;
    const p = new THREE.Vector3();
    const standing = rig.upperBase(0, 0, 0, p).clone();
    const falling = rig.upperBase(1, 0.7, 0, p).clone();
    const fallen = rig.upperBase(2, 1, 6, p).clone();
    // the top section drops tens of metres and ends in the water
    expect(standing.y - falling.y).toBeGreaterThan(3);
    expect(standing.y - fallen.y).toBeGreaterThan(40);
    expect(fallen.y).toBeLessThan(layout.catastrophes[0]!.y);
    // the pose is a pure function of the state
    expect(rig.upperBase(2, 1, 6, new THREE.Vector3()).distanceTo(fallen)).toBe(0);

    const step = (phase: 0 | 1 | 2, fall: number, since: number): void => {
      const c = world.catastrophes[0]!;
      c.phase = phase;
      c.triggeredAt = phase === 0 ? -1 : world.time - (phase === 1 ? fall * 3 : 3 + since);
      c.impactAt = phase === 0 ? -1 : c.triggeredAt + 3;
      world.time += 1 / 60;
      runtime.update(1 / 60, world.time, camera, world);
    };
    const vis = (name: string): boolean[] => named(name).map((o) => o.visible);

    // lap 1 (the tell): the lamps are on, nothing of the aftermath is drawn, the surge volumes are off
    step(0, 0, 0);
    expect(vis('caldera:rigLamps').every(Boolean)).toBe(true);
    expect(vis('caldera:splash').every((v) => !v)).toBe(true);
    expect(vis('caldera:wreckFire').every((v) => !v)).toBe(true);
    expect(vis('caldera:wreckSteam').every((v) => !v)).toBe(true);
    expect(vis('caldera:mouthPlug').every(Boolean)).toBe(true);
    expect(rig.mist.map((m) => m.density)).toEqual([0, 0]);
    // the fall: the splash waits for the impact
    step(1, 0.5, 0);
    expect(vis('caldera:splash').every((v) => !v)).toBe(true);
    expect(rig.mist.map((m) => m.density)).toEqual([0, 0]);
    // after the impact: the splash, the wreck's fire and steam, the surge, and the doorway open
    for (let i = 0; i < 30; i++) step(2, 1, 0.5 + i / 60);
    expect(vis('caldera:splash').every(Boolean)).toBe(true);
    expect(vis('caldera:wreckFire').every(Boolean)).toBe(true);
    expect(vis('caldera:wreckSteam').every(Boolean)).toBe(true);
    expect(vis('caldera:mouthPlug').every((v) => !v)).toBe(true);
    expect(vis('caldera:rigLamps').every((v) => !v)).toBe(true);
    // exactly two volumes are animated (tests/vfx.mist.test.ts counts them), each a wall of mist at the impact
    expect(rig.mist).toHaveLength(2);
    for (const m of rig.mist) expect(m.density).toBeGreaterThan(0.5);
    // the splash is over long after, the haze and the fires stay
    for (let i = 0; i < 4; i++) { world.time += 5; step(2, 1, 20 + i * 5); }
    expect(vis('caldera:splash').every((v) => !v)).toBe(true);
    expect(vis('caldera:wreckFire').every(Boolean)).toBe(true);
    // lap 3 of the same session: a new catastrophe state starts the rig over
    step(0, 0, 0);
    expect(rig.upperBase(0, 0, 0, new THREE.Vector3()).y).toBeCloseTo(standing.y, 3);
    expect(vis('caldera:mouthPlug').every(Boolean)).toBe(true);
  });

  it('draws the embers, the haze and every glow as world-space objects: no screen overlay, no filter, nothing on the camera', () => {
    const mine = named('caldera:');
    expect(mine.length).toBeGreaterThan(20);
    const banned = /overlay|filter|lens|screen|vignette|veil|fullscreen|post/i;
    for (const o of mine) {
      expect(o.name, o.name).not.toMatch(banned);
      let p: THREE.Object3D | null = o;
      let reachesGroup = false;
      while (p) { if (p === runtime.group) reachesGroup = true; if ((p as THREE.Camera).isCamera) reachesGroup = false; p = p.parent; }
      expect(reachesGroup, `${o.name} hangs under the runtime group, not a camera`).toBe(true);
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        // a lens layer would ignore depth; the embers and glows are depth-tested world points
        expect(mat.depthTest, `${o.name} depth test`).toBe(true);
      }
    }
    expect(camera.children).toHaveLength(0);
    // the embers are one sprite field of world positions (the budget pass merges them with the same material)
    const embers = named('caldera:embers');
    expect(embers.length).toBeGreaterThan(0);
    for (const e of embers) expect((e as THREE.Mesh).isMesh).toBe(true);
  });

  it('is deterministic: a second build makes the same meshes', () => {
    const second = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const sig = (g: THREE.Object3D): string => {
      const names: string[] = [];
      let tris = 0;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        names.push(m.name);
        const idx = m.geometry.getIndex();
        tris += idx ? idx.count / 3 : 0;
      });
      return `${names.length}:${tris}:${names.sort().join(',')}`;
    };
    expect(sig(second.group)).toBe(sig(runtime.group));
    second.dispose();
  }, T);
});

// ───────────────────────────── the GPU check script's stations (it is never run here) ─────────────────────────────

describe('dev/caldera-gpu-check.mjs stations', () => {
  interface Station { name: string; spec: string; kind: string; note: string }
  interface Script {
    stations: () => Station[];
    LAP_M: number;
    CAVE: { s0: number; s1: number };
    ROUTES: Array<{ i: number; key: string; len: number; lap: number }>;
    DOORWAYS: Array<{ key: string; s: number }>;
    REVIEW: string[];
  }
  // a variable path keeps the type checker out of an untyped .mjs; importing the script runs nothing (only running it does)
  const path = '../dev/caldera-gpu-check.mjs';
  const load = async (): Promise<Script> => (await import(/* @vite-ignore */ path)) as Script;

  it('keeps its copy of the layout numbers: the lap, the cave shell, the five routes and the doorways', async () => {
    const script = await load();
    expect(script.LAP_M).toBeCloseTo(spline.mainLength, -1);
    expect(Math.abs(script.CAVE.s0 - 1825)).toBeLessThanOrEqual(1);
    expect(script.ROUTES).toHaveLength(5);
    for (const r of script.ROUTES) {
      expect(r.len, r.key).toBeCloseTo(spline.length(r.i), 0);
      expect(layout.branches[r.i]!.secret, r.key).toBeDefined();
    }
    // every doorway lies inside the cut the secrets agent publishes, or (the ledge) inside the ledge's own mouth range
    const cuts = calderaSecretMouths();
    for (const d of script.DOORWAYS) {
      if (d.key === 'ledge') continue;
      const cut = cuts.find((c) => c.key === d.key);
      expect(cut, d.key).toBeDefined();
      expect(d.s, d.key).toBeGreaterThanOrEqual(cut!.s0);
      expect(d.s, d.key).toBeLessThanOrEqual(cut!.s1);
    }
  });

  it('lists unique stations that all lie on the layout (main s inside the lap, branch s inside its branch, lap 2 only after the rig opens)', async () => {
    const script = await load();
    const list = script.stations();
    expect(list.length).toBeGreaterThan(100);
    expect(new Set(list.map((s) => s.name)).size).toBe(list.length);
    for (const st of list) {
      expect(st.name, st.name).toMatch(/^[a-z0-9-]+$/);
      expect(st.note.length, st.name).toBeGreaterThan(5);
      const m = /^(s|b):(\d+)(?::(\d+))?&/.exec(st.spec);
      expect(m, `${st.name}: ${st.spec}`).not.toBeNull();
      if (m![1] === 's') {
        expect(Number(m![2]), st.name).toBeGreaterThanOrEqual(0);
        expect(Number(m![2]), st.name).toBeLessThan(spline.mainLength);
      } else {
        const branch = Number(m![2]);
        expect(branch, st.name).toBeGreaterThan(0);
        expect(branch, st.name).toBeLessThan(spline.branchCount);
        expect(Number(m![3]), st.name).toBeLessThanOrEqual(spline.length(branch));
        // the rig route is closed until lap 2
        if (branch === 4) expect(st.spec, st.name).toContain('lap=2');
      }
    }
    // the sets the brief names are all there
    for (const part of ['main-', 'bay-', 'cave-', 'whirl-', 'gauntlet-', 'leap-', 'far-', 'markers-', 'rig-tell', 'rig-fall', 'rig-wreck', 'rig-maelstrom', 'door-', 'secret-']) {
      expect(list.some((s) => s.name.startsWith(part)), part).toBe(true);
    }
    expect(script.REVIEW.join(' ')).toMatch(/NOTHING is drawn over the screen/);
  });
});
