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
import { ALBEDO_FLOOR, CAVERN_SHELL, NEAR_ROUTE_KINDS } from '../src/tracks/scenery/caldera/common';
import { archipelagoInfo, STREAM_LIFT } from '../src/tracks/scenery/caldera/archipelago';
import { chevronArms, RAMP_SHOULDER_M } from '../src/tracks/scenery/caldera/gameplay/ramps';
import { GATE_LINTEL_Y } from '../src/tracks/scenery/caldera/startBasin';
import { CALDERA_LIP_S } from '../src/tracks/layouts/caldera/landmarks';
import { createRampPose } from '../src/tracks/ramps';
import { LFrame } from '../src/tracks/scenery/dynamic/propGeo';
import { cavernInfo } from '../src/tracks/scenery/caldera/cavern';
import { GAUNTLET_ARCH_CLEARANCE, gauntletArchSites, gauntletInfo } from '../src/tracks/scenery/caldera/gauntlet';
import { geyserBayInfo } from '../src/tracks/scenery/caldera/geyserBay';
import { approachBars, landingDashes, leapInfo, landingPadSites } from '../src/tracks/scenery/caldera/leap';
import { MARKER_H, planMarkers, studBlocked, type StudSpec } from '../src/tracks/scenery/caldera/markers';
import { mouthPlans, mouthsInfo } from '../src/tracks/scenery/caldera/mouths';
import { calderaSecretMouths, calderaSecretOmit, ledgeShelfEnd } from '../src/tracks/scenery/caldera/secrets/omit';
import { geyserSites, inCave, zonesOf } from '../src/tracks/scenery/caldera/sites';
import { startBasinInfo } from '../src/tracks/scenery/caldera/startBasin';
import { THREADS, threadCover } from '../src/tracks/scenery/caldera/gameplay/curtains';
import { coneFlowRows, coneSurface, craterLakeRows, FLOW_LIFT, LAKE_LIFT, volcanoInfo } from '../src/tracks/scenery/caldera/volcanoes';
import { faceGrid } from '../src/tracks/scenery/caldera/mouths';
import { GeoBuilder } from '../src/tracks/scenery/kit/GeoBuilder';
import { mainClearance } from '../src/tracks/scenery/caldera/clear';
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

  it('sets no stud under a hidden route that comes in higher than the main edge (it showed through the water as a lime smear)', () => {
    // measured afresh: a route's water standing 0.5 to 3.5 m over the stud
    const drowned = (st: StudSpec): boolean => {
      for (let b = 1; b < spline.branchCount; b++) {
        for (let s = 0; s <= spline.length(b); s += 1) {
          spline.sampleAt(b, s, 0, sm);
          const dx = st.x - sm.cx;
          const dz = st.z - sm.cz;
          if (Math.abs(dx * sm.tx + dz * sm.tz) > 0.7 * Math.hypot(sm.tx, sm.tz) || Math.abs(dx * sm.rx + dz * sm.rz) > sm.halfWidth) continue;
          if (sm.cy - st.y > 0.5 && sm.cy - st.y < 3.5) return true;
        }
      }
      return false;
    };
    const under = plan.studs.filter(drowned);
    expect(under.length, 'the lap has places where a route lies over the edge row').toBeGreaterThan(0);
    for (const st of under) expect(studBlocked(parts.ctx, st), `stud s ${st.s.toFixed(0)} side ${st.side}`).toBe(true);
    // and the rows stay: hardly any studs are given up for it
    expect(plan.studs.filter((st) => !studBlocked(parts.ctx, st)).length).toBeGreaterThan(plan.studs.length * 0.8);
  }, T);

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
    const all = calderaTerrainStyle.skips(layout, spline);
    const skips = all.filter((k) => k.branch === 0);
    expect(skips).toHaveLength(mouths.length);
    // besides the mouths only the Geyser Ledge's inner side is cut, whole, and only where that side lies in the main's open water
    const ledge = layout.branches.findIndex((b) => b.secret?.id === 'geyser-ledge');
    const open = all.filter((k) => k.branch !== 0);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ branch: ledge, side: -1, whole: true });
    for (let s = open[0]!.s0 + 5; s < spline.length(ledge); s += 6) {
      const q = spline.sampleAt(ledge, s, 0, createTrackSample());
      const u = -(q.halfWidth + 0.6);
      expect(mainClearance(spline, q.cx + q.rx * u, q.cz + q.rz * u), `ledge ${s.toFixed(0)}`).toBeLessThan(-2);
    }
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
    expect(w.bands).toBeGreaterThan(80);
    expect(w.cliffColumns).toBeGreaterThan(200);
    expect(w.pylons).toBeGreaterThanOrEqual(2);
    expect(w.rig).not.toBeNull();
    const g = gauntletInfo()!;
    expect(g.arches).toHaveLength(gauntletArchSites().length);
    expect(g.arches.length).toBeGreaterThanOrEqual(6);
    const leap = leapInfo()!;
    expect(leap.towers).toBe(2);
    expect(leap.falls.length).toBeGreaterThanOrEqual(6);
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

  it('marks every fissure lying under the cave water as sunk: drawn in the colours of the open air it showed as lime weed', () => {
    const line: Array<{ x: number; y: number; z: number; rx: number; rz: number; bank: number; hw: number }> = [];
    const q = createTrackSample();
    for (let s = CAVERN_SHELL.s0; s <= CAVERN_SHELL.s1; s += 1) {
      spline.sampleAt(0, s, 0, q);
      line.push({ x: q.cx, y: q.cy, z: q.cz, rx: q.rx, rz: q.rz, bank: q.bankTan, hw: q.halfWidth });
    }
    const v = new THREE.Vector3();
    let sunk = 0;
    let open = 0;
    runtime.group.updateMatrixWorld(true);
    for (const o of named('caldera:lava:crack')) {
      const mesh = o as THREE.Mesh;
      const pos = mesh.geometry?.getAttribute('position');
      const lava = mesh.geometry?.getAttribute('aLava');
      if (!pos || !lava) continue;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        let best = line[0]!;
        let d = Infinity;
        for (const p of line) {
          const e = (v.x - p.x) ** 2 + (v.z - p.z) ** 2;
          if (e < d) { d = e; best = p; }
        }
        const u = (v.x - best.x) * best.rx + (v.z - best.z) * best.rz;
        if (Math.sqrt(d) > best.hw * 0.7) continue;
        if (v.y < best.y + u * best.bank - 0.7) { if (lava.getW(i) < 0) sunk++; else open++; }
      }
    }
    expect(sunk).toBeGreaterThan(200);
    expect(open, 'fissure vertices under the water drawn in the open-air colours').toBe(0);
  }, T);

  it('leaves the boat 34 m under the bay arches and 28 m under the gauntlet arches', () => {
    for (const a of geyserBayInfo()!.arches) expect(a.clearance, `bay arch ${a.s.toFixed(0)}`).toBeGreaterThanOrEqual(34);
    for (const a of gauntletInfo()!.arches) expect(a.clearance, `gauntlet arch ${a.s.toFixed(0)}`).toBeGreaterThanOrEqual(GAUNTLET_ARCH_CLEARANCE);
    expect(GAUNTLET_ARCH_CLEARANCE).toBeGreaterThanOrEqual(28);
  });

  it('builds a rock face for each doorway mouth and shuts the rig route until the catastrophe has hit', () => {
    const info = mouthsInfo();
    expect(info.map((m) => m.key).sort()).toEqual(calderaSecretMouths().map((m) => m.key).sort());
    for (const m of info) {
      // the face before the arch, over it and after it
      expect(m.pieces).toBe(m.door ? 3 : 1);
      expect(m.studs).toBeGreaterThan(5); // the lit rim of the arch
      expect(m.plug).toBe(m.key === 'rig');
    }
    const plug = named('caldera:mouthPlug');
    expect(plug).toHaveLength(1);
    expect(plug[0]!.visible).toBe(true); // lap 1: the rock is across the opening
  });

  it('leaves no hole beside a doorway: over the rest of the cut, either side of the window, the rock face stands to the water', () => {
    runtime.group.updateMatrixWorld(true);
    const rock: THREE.Mesh[] = [];
    runtime.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.startsWith('kit:') && !m.name.startsWith('kit:emissive')) rock.push(m); });
    const ray = new THREE.Raycaster();
    ray.far = 14;
    const q = createTrackSample();
    const open: string[] = [];
    let looked = 0;
    for (const m of calderaSecretMouths()) {
      const door = layout.branches.find((b) => b.secret?.id === CALDERA_ROUTE_DEFS.find((d) => d.key === m.key)!.secretId)!.doorway!;
      expect(m.s0, m.key).toBeLessThanOrEqual(door.s0);
      expect(m.s1, m.key).toBeGreaterThanOrEqual(door.s1);
      for (const [from, to] of [[m.s0, door.s0], [door.s1, m.s1]] as const) {
        for (let s = from + 0.75; s < to - 0.5; s += 2) {
          for (const h of [1.2, 3]) {
            spline.sampleAt(0, s, 0, q);
            const edge = spline.sampleAt(0, s, m.side * q.halfWidth, createTrackSample()).y;
            const u = m.side * (q.halfWidth - 2.5);
            ray.set(new THREE.Vector3(q.cx + q.rx * u, edge + h, q.cz + q.rz * u), new THREE.Vector3(q.rx * m.side, 0, q.rz * m.side).normalize());
            looked++;
            if (ray.intersectObjects(rock, false).length === 0) open.push(`${m.key} s ${s.toFixed(1)} h ${h}`);
          }
        }
      }
    }
    expect(looked).toBeGreaterThan(60);
    expect(open).toEqual([]);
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

// ───────────────────────────── the shapes (what the first art round found broken, kept from coming back) ─────────────────────────────

describe('caldera art invariants', () => {
  const materials = createFlatMaterialLibrary();
  let runtime!: ReturnType<typeof buildTrackRuntime>;
  const world: WorldState = {
    time: 100, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
  };
  const camera = new THREE.PerspectiveCamera();
  beforeAll(() => {
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    runtime.update(1 / 60, world.time, camera, world);
  }, T);
  afterAll(() => { runtime.dispose(); materials.dispose(); });

  const all = (test: (name: string) => boolean): THREE.Object3D[] => {
    const out: THREE.Object3D[] = [];
    runtime.group.traverse((o) => { if (test(o.name)) out.push(o); });
    return out;
  };

  it('turns the rock face of every doorway mouth toward the channel (a face wound away from it is not drawn at all)', () => {
    const own = createFlatMaterialLibrary();
    const parts = createBuildContext({ layout, spline, materials: own, quality: 'high', bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    const sm = createTrackSample();
    for (const m of calderaSecretMouths()) {
      const g = new GeoBuilder();
      faceGrid(parts.ctx, g, m.side, m.s0, m.s1, () => 0, 0);
      const raw = g.raw();
      let toward = 0;
      let faces = 0;
      for (let i = 0; i < raw.indices; i += 3) {
        const [a, b, c] = [raw.idx[i]!, raw.idx[i + 1]!, raw.idx[i + 2]!];
        const at = (v: number): THREE.Vector3 => new THREE.Vector3(raw.pos[v * 3], raw.pos[v * 3 + 1], raw.pos[v * 3 + 2]);
        const pa = at(a);
        const n = at(b).sub(pa).cross(at(c).sub(pa));
        if (n.lengthSq() < 1e-8) continue;
        n.normalize();
        if (Math.abs(n.y) > 0.8) continue; // the lid behind the crest
        let best = Infinity;
        let dot = 0;
        for (let s = m.s0 - 6; s <= m.s1 + 6; s += 1) {
          spline.sampleAt(0, s, 0, sm);
          const d = (sm.cx - pa.x) ** 2 + (sm.cz - pa.z) ** 2;
          if (d < best) { best = d; dot = -m.side * (n.x * sm.rx + n.z * sm.rz); }
        }
        faces++;
        if (dot > 0) toward++;
      }
      expect(faces, m.key).toBeGreaterThan(20);
      expect(toward / faces, `${m.key} faces into the channel`).toBeGreaterThan(0.95);
    }
    parts.kit.dispose();
    own.dispose();
  });

  it('keeps the water of the hidden routes clear of static scenery (the rig island once lay over the Toppled Rig route)', () => {
    interface P { x: number; z: number; y: number; tx: number; tz: number; rx: number; rz: number; hw: number; bank: number; key: string }
    const CELL = 8;
    const grid = new Map<string, P[]>();
    const sm = createTrackSample();
    for (let b = 1; b < spline.branchCount; b++) {
      // what the layout itself stands in a route (ramps, obstacles, barriers) is not scenery
      const own = [
        ...layout.ramps.filter((r) => r.branch === b).map((r) => [r.s, r.length / 2 + 4] as const),
        ...layout.obstacles.filter((o) => o.branch === b).map((o) => [o.s, 18] as const),
        ...layout.destructibles.filter((d) => d.branch === b).map((d) => [d.s, d.depth / 2 + 4] as const),
      ];
      // the ends of a route lie in the main loop's doorways, where the main's own edge dressing stands; over the last stretch of
      // the Geyser Ledge the cavern's own shell (the shared tunnel builder's) leans across
      const end = layout.branches[b]!.secret?.id.includes('ledge') ? spline.length(b) - 75 : spline.length(b) - 40;
      for (let s = 40; s < end; s += 2) {
        if (own.some(([at, reach]) => Math.abs(at - s) < reach)) continue;
        spline.sampleAt(b, s, 0, sm);
        const l = Math.hypot(sm.tx, sm.tz) || 1;
        const p: P = { x: sm.cx, z: sm.cz, y: sm.y, tx: sm.tx / l, tz: sm.tz / l, rx: sm.rx, rz: sm.rz, hw: sm.halfWidth, bank: sm.bankTan, key: `${b}@${s}` };
        const i = Math.floor(p.x / CELL);
        const j = Math.floor(p.z / CELL);
        for (let di = -3; di <= 3; di++) for (let dj = -3; dj <= 3; dj++) {
          const k = `${i + di},${j + dj}`;
          let list = grid.get(k);
          if (!list) grid.set(k, (list = []));
          list.push(p);
        }
      }
    }
    // The legs of a doorway's own arch stand on the main loop's edge, where the main's water and the route's lie over each other
    // for the whole mouth: that rock IS the doorway.
    const mouths = calderaSecretMouths().map((m) => ({ ...m, line: Array.from({ length: Math.ceil(m.s1 - m.s0) + 9 }, (_, i) => spline.sampleAt(0, m.s0 - 4 + i, 0, createTrackSample())) }));
    const doorway = (x: number, z: number): boolean => mouths.some((m) => m.line.some((q) => {
      if (Math.abs((x - q.cx) * q.tx + (z - q.cz) * q.tz) > 1) return false;
      const out = ((x - q.cx) * q.rx + (z - q.cz) * q.rz) * m.side - q.halfWidth;
      return out > -0.6 && out < 5;
    }));
    const found = new Map<string, string>();
    runtime.group.updateMatrixWorld(true);
    runtime.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      // rock and steel only: the lamps lying flat on the water are marks, not things in the way
      if (!mesh.isMesh || !mesh.name.startsWith('kit:') || mesh.name.startsWith('kit:emissive')) return;
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.getIndex();
      const count = idx ? idx.count : pos.count;
      const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      for (let i = 0; i < count; i += 3) {
        let x = 0; let y = 0; let z = 0;
        for (let k = 0; k < 3; k++) {
          v[k]!.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld);
          x += v[k]!.x / 3; y += v[k]!.y / 3; z += v[k]!.z / 3;
        }
        const list = grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
        if (!list) continue;
        for (const p of list) {
          const along = (x - p.x) * p.tx + (z - p.z) * p.tz;
          if (Math.abs(along) > 1.1) continue;
          const u = (x - p.x) * p.rx + (z - p.z) * p.rz;
          if (Math.abs(u) > p.hw - 2.5) continue;
          const h = y - (p.y + u * p.bank);
          if (h > 0.45 && h < 4.5 && !found.has(p.key) && !doorway(x, z)) found.set(p.key, `${p.key} u ${u.toFixed(1)} h ${h.toFixed(1)} ${mesh.name}`);
        }
      }
    });
    expect([...found.values()].slice(0, 12)).toEqual([]);
  }, T);

  it('lays the lava flows of the far volcanoes on the very surface that is drawn', () => {
    const info = volcanoInfo()!;
    expect(info.cones.length).toBeGreaterThanOrEqual(4);
    expect(info.flows).toBeGreaterThanOrEqual(12);
    for (const c of info.cones) {
      for (let f = 0; f < c.flows.length; f++) {
        const { rows, samples } = coneFlowRows(c, f);
        rows.forEach((row, i) => expect(row.y - coneSurface(c, samples[i]!.angle, samples[i]!.d)).toBeCloseTo(FLOW_LIFT, 6));
      }
      // nor the lava in the crater, on the notch side either
      for (const p of craterLakeRows(c).flat()) expect(p.y - coneSurface(c, p.angle, p.d)).toBeLessThanOrEqual(LAKE_LIFT + 1e-6);
    }
  });

  it('shows a ramp, an obstacle or a barrier of the collapse only once it has happened, and drops a barrier that is smashed', () => {
    const groups = all((n) => /^(ramp|obstacle):\d+:[a-z]+$/.test(n)).filter((o) => !(o as THREE.Mesh).isMesh);
    const late = groups.filter((o) => {
      const [kind, i] = o.name.split(':') as [string, string];
      return Boolean((kind === 'ramp' ? layout.ramps : layout.obstacles)[Number(i)]!.catastrophe);
    });
    expect(late.length).toBeGreaterThan(0);
    for (const o of late) expect(o.visible, o.name).toBe(false);
    const barriers = all((n) => /^destructible:\d+:masonry$/.test(n));
    expect(barriers).toHaveLength(layout.destructibles.length);
    for (const o of barriers) expect(o.visible, o.name).toBe(true);
    const c = world.catastrophes[0]!;
    c.phase = 2; c.triggeredAt = world.time - 10; c.impactAt = world.time - 7;
    world.destroyed.fill(1);
    world.time += 1 / 60;
    runtime.update(1 / 60, world.time, camera, world);
    for (const o of late) expect(o.visible, o.name).toBe(true);
    for (const o of barriers) expect(o.visible, o.name).toBe(false);
    for (const o of all((n) => /^destructible:\d+:debris$/.test(n))) expect(o.visible, o.name).toBe(true);
  });

  it('lifts the sulfur gate with the world, and keeps the way through every magma curtain open', () => {
    const doors = all((n) => n === 'gate-door');
    expect(doors).toHaveLength(layout.gates.length);
    world.gateOpen.fill(0);
    runtime.update(1 / 60, world.time, camera, world);
    const shut = doors.map((d) => d.position.y);
    world.gateOpen.fill(1);
    runtime.update(1 / 60, world.time, camera, world);
    doors.forEach((d, i) => expect(d.position.y - shut[i]!).toBeGreaterThan(layout.gates[i]!.height * 0.9));
    // threads of magma, not a sheet: they cover under two thirds of a curtain's width, and the middle is the thinnest part
    for (const def of layout.curtains) expect(threadCover(def.width), `curtain at ${def.s}`).toBeLessThan(0.66);
    const middle = THREADS.filter(([off]) => Math.abs(off) < 0.4).reduce((a, [, h]) => a + h, 0) / THREADS.filter(([off]) => Math.abs(off) < 0.4).length;
    const edges = THREADS.filter(([off]) => Math.abs(off) >= 0.4).reduce((a, [, h]) => a + h, 0) / THREADS.filter(([off]) => Math.abs(off) >= 0.4).length;
    expect(middle).toBeLessThan(edges * 0.5);
  });

  it('puts no geyser on the kicker that feeds the Geyser Ledge', () => {
    const feeders = layout.branches.flatMap((b) => b.secret?.feederRamps ?? []);
    expect(feeders.length).toBeGreaterThan(0);
    const bay = geyserBayInfo()!;
    for (const i of feeders) {
      const r = layout.ramps[i]!;
      for (const g of bay.geysers) if (Math.abs(g.u - r.u) < 8) expect(Math.abs(g.s - r.s), `geyser at ${g.s.toFixed(0)}`).toBeGreaterThan(20);
    }
  });
});

// ───────────────────────────── nothing hangs in the air ─────────────────────────────

describe('caldera scenery stands on something', () => {
  const materials = createFlatMaterialLibrary();
  let runtime!: ReturnType<typeof buildTrackRuntime>;
  beforeAll(() => {
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    runtime.group.updateMatrixWorld(true);
  }, T);
  afterAll(() => { runtime.dispose(); materials.dispose(); });

  const rockMeshes = (): THREE.Object3D[] => {
    const out: THREE.Object3D[] = [];
    runtime.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && /^kit:(terrain|customTerrain)/.test(o.name)) out.push(o); });
    return out;
  };
  const at = (s: number, u: number): { x: number; y: number; z: number; rx: number; rz: number } => {
    const q = spline.sampleAt(0, ((s % spline.mainLength) + spline.mainLength) % spline.mainLength, 0, createTrackSample());
    return { x: q.cx + q.rx * u, y: q.y + u * q.bankTan, z: q.cz + q.rz * u, rx: q.rx, rz: q.rz };
  };

  it('pours every lava fall from rock: something drawn lies under each crest', () => {
    const rock = rockMeshes();
    const ray = new THREE.Raycaster();
    const falls = [...leapInfo()!.falls, ...gauntletInfo()!.falls, ...archipelagoInfo()!.falls];
    expect(falls.length).toBeGreaterThanOrEqual(10);
    for (const f of falls) {
      // straight down at the crest and a little round it: the pour starts on a lip of rock, not in the air
      let best = Infinity;
      for (const [dx, dz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]] as const) {
        ray.set(new THREE.Vector3(f.lip.x + dx, f.lip.y + 1.5, f.lip.z + dz), new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObjects(rock, false)[0];
        if (hit) best = Math.min(best, hit.distance);
      }
      expect(best, `fall at ${f.x.toFixed(0)},${f.z.toFixed(0)} crest ${f.lip.y.toFixed(1)}`).toBeLessThanOrEqual(4.5);
    }
  }, T);

  it('carries every great brazier on rock that reaches up into it', () => {
    const ray = new THREE.Raycaster();
    const half = (s: number): number => spline.sampleAt(0, s, 0, createTrackSample()).halfWidth;
    const sites: Array<{ name: string; s: number; u: number; under: number }> = [];
    for (const side of [-1, 1]) {
      const hw = half(CALDERA_LIP_S - 3);
      sites.push({ name: `lip tower ${side}`, s: CALDERA_LIP_S - 3, u: side * (hw + 7), under: at(CALDERA_LIP_S - 3, side * hw).y + 37.6 });
      sites.push({ name: `harbour gate ${side}`, s: 0, u: side * (half(0) + 6.8), under: at(0, 0).y + GATE_LINTEL_Y + 5.5 - 1.9 });
    }
    for (const t of sites) {
      const p = at(t.s, t.u);
      const foot = at(t.s, t.u - Math.sign(t.u) * 7).y + 12;
      for (let y = t.under; y > foot; y -= 2.5) {
        // looking in from the water side: the column is there at every height under the bowl
        const from = new THREE.Vector3(p.x - p.rx * Math.sign(t.u) * 11, y, p.z - p.rz * Math.sign(t.u) * 11);
        ray.set(from, new THREE.Vector3(p.rx * Math.sign(t.u), 0, p.rz * Math.sign(t.u)));
        const hit = ray.intersectObjects(runtime.group.children, true).find((h) => (h.object as THREE.Mesh).isMesh && h.object.name.startsWith('kit:'));
        expect(hit?.distance ?? Infinity, `${t.name} at height ${y.toFixed(1)}`).toBeLessThanOrEqual(12.5);
      }
    }
  }, T);

  it('stands every crag of the crest on the lowest ground under it', () => {
    const crags = [...geyserBayInfo()!.crags, ...gauntletInfo()!.crags];
    expect(crags.length).toBeGreaterThan(8);
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    for (const c of crags) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const r = c.r * (k % 2 ? 1 : 0.55);
        expect(parts.ctx.ground.heightAt(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r), `crag ${c.x.toFixed(0)},${c.z.toFixed(0)}`).toBeGreaterThanOrEqual(c.base - 1.5);
      }
    }
    parts.kit.dispose();
  }, T);

  it('runs the lava of the far slopes down the drawn ground, never through the air', () => {
    const streams = archipelagoInfo()!.streams;
    expect(streams.length).toBeGreaterThanOrEqual(2);
    const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    for (const verts of streams) {
      const rows = verts.length / 3;
      expect(rows).toBeGreaterThanOrEqual(7);
      for (let i = 0; i < rows - 1; i++) {
        // the middle of every segment of its spine stands within a few metres of the ground under it
        const a = verts[i * 3 + 1]!;
        const b = verts[(i + 1) * 3 + 1]!;
        const ground = parts.ctx.ground.heightAt((a.x + b.x) / 2, (a.z + b.z) / 2);
        expect((a.y + b.y) / 2 - ground, `stream at ${a.x.toFixed(0)},${a.z.toFixed(0)}`).toBeLessThanOrEqual(STREAM_LIFT + 2.5);
      }
      expect(verts[verts.length - 2]!.y, 'runs downhill').toBeLessThan(verts[1]!.y);
    }
    parts.kit.dispose();
  }, T);

  it('draws every standing ramp as a flow: nothing above its wedge, its front and flanks reaching far under the water', () => {
    const flow: THREE.Mesh[] = [];
    runtime.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).name === 'caldera:rock:flow') flow.push(m); });
    expect(flow.length).toBeGreaterThan(0);
    const v = new THREE.Vector3();
    for (const def of layout.ramps) {
      if (def.catastrophe || def.kind === 'railcar') continue;
      const pose = createRampPose(def, spline);
      const inv = new LFrame(pose.x, pose.y, pose.z, Math.atan2(-pose.fx, -pose.fz)).base.clone().invert();
      const hw = def.width / 2;
      const hl = def.length / 2;
      let deck = 0;
      let above = -Infinity;
      let front = Infinity;
      let side = 0;
      for (const m of flow) {
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
          if (Math.abs(v.x) > hw + 3 || v.z < -hl - 3 || v.z > hl + 9) continue;
          if (Math.abs(v.x) < hw - 0.4 && Math.abs(v.z) < hl - 0.1) {
            above = Math.max(above, v.y - def.height * (0.5 - v.z / def.length));
            deck++;
          }
          if (Math.abs(v.z) < hl) side = Math.max(side, Math.abs(v.x) - hw);
          if (v.z > hl + 1 && Math.abs(v.x) < hw + 1) front = Math.min(front, v.y);
        }
      }
      const name = `ramp at ${def.s.toFixed(0)}`;
      expect(deck, name).toBeGreaterThan(200);
      expect(above, name).toBeLessThanOrEqual(0.02);
      expect(front, name).toBeLessThanOrEqual(-2.5);
      expect(side, name).toBeLessThanOrEqual(RAMP_SHOULDER_M + 0.05);
    }
  }, T);
});

// ───────────────────────────── the GPU check script's stations (run on a machine with a WebGPU browser) ─────────────────────────────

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

// ───────────────────────────── which way the arrows point ─────────────────────────────

describe('caldera lit arrows', () => {
  /** The two ends of a bar of length `len` at yaw `yaw`, as (right, back) offsets: local +x is right, local +z is back down the course. */
  const ends = (yaw: number, len: number): Array<{ right: number; ahead: number }> =>
    ([1, -1] as const).map((k) => ({ right: k * Math.sin(yaw) * len * 0.5, ahead: -k * Math.cos(yaw) * len * 0.5 }));

  it('points every deck chevron over the lip: the two arms meet at the leading end', () => {
    for (const x of [-9, 0, 7.5]) {
      const arms = chevronArms(x, 2, 3.4);
      expect(arms).toHaveLength(2);
      for (const a of arms) {
        const [p, q] = ends(a.yaw, a.len);
        const lead = p!.ahead > q!.ahead ? p! : q!;
        const trail = lead === p ? q! : p!;
        expect(Math.abs(a.x + lead.right - x), 'leading end on the axis').toBeLessThan(Math.abs(a.x + trail.right - x));
        expect(Math.abs(a.x + lead.right - x)).toBeLessThan(0.15);
      }
    }
  });

  it('leads every V on the run up to the leap and on its landing with the tip', () => {
    for (const [name, dashes] of [['landing', landingDashes()], ['approach', approachBars()]] as const) {
      for (const side of [-1, 1] as const) {
        const arm = dashes.filter((d) => Math.sign(d.du) === side).sort((a, b) => Math.abs(a.du) - Math.abs(b.du));
        expect(arm.length, name).toBeGreaterThan(0);
        // further from the middle is further back
        for (let i = 1; i < arm.length; i++) expect(arm[i]!.ds, `${name} arm ${side}`).toBeLessThan(arm[i - 1]!.ds);
        for (const d of arm) {
          // each dash lies along its arm: its leading end swings in toward the middle
          const [p, q] = ends(d.turn, 2.7);
          const lead = p!.ahead > q!.ahead ? p! : q!;
          expect(Math.sign(lead.right), `${name} dash at ${d.du.toFixed(1)}`).toBe(-side);
        }
      }
    }
  });
});
