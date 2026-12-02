/**
 * CALDERA ABYSS water and the scenery that sits in it: the channels never cross where boats float, the vortex art follows the layout's
 * circle, the lava meets the sea where the sea is, and nothing the scenery adds banks or draws an edge on the water.
 *
 * The brief says the water is boiling emerald-obsidian: its colour and look are the water package's and the catalog's, NOT VERIFIED here.
 *
 *   STORMWAKE_READY=caldera npx vitest run tests/caldera-water.test.ts --exclude '**\/.claude/**'
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { SECTORS, site, whirlpoolCentre } from '../src/tracks/scenery/caldera/common';
import { gauntletInfo } from '../src/tracks/scenery/caldera/gauntlet';
import { leapInfo } from '../src/tracks/scenery/caldera/leap';
import { calderaTerrainStyle } from '../src/tracks/scenery/caldera/terrainStyle';
import { vortexBoosters, whirlpoolArc, whirlpoolInfo } from '../src/tracks/scenery/caldera/whirlpool';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { findChannelOverlaps } from '../src/water/WaterMeshBuilder';

const T = 120_000;
const layout = getTrackLayout('caldera');
const spline = new TrackSpline(layout.branches);
const isSecret = (b: number): boolean => layout.branches[b]!.secret !== undefined;

describe('caldera channels', () => {
  it('has no channel overlap that is not a hidden route meeting its parent', () => {
    // the main loop crosses nothing; every overlap involves a hidden route (the ledge over the bay, the doorways at the walls)
    const found = findChannelOverlaps(spline);
    for (const o of found) {
      expect(isSecret(o.branch) || isSecret(o.other), `branch ${o.branch} vs ${o.other} s ${o.fromS.toFixed(0)}-${o.toS.toFixed(0)} gap ${o.maxGap.toFixed(1)}`).toBe(true);
    }
  });

  it('keeps the global sea under every channel and its lava falls ending in it', () => {
    const q = createTrackSample();
    let lowest = Infinity;
    for (let b = 0; b < spline.branchCount; b++) {
      for (let s = 0; s <= spline.length(b); s += 10) {
        spline.sampleAt(b, s, 0, q);
        lowest = Math.min(lowest, q.cy);
      }
    }
    // the basin floor is -22 m (layout doc section 3): the sea lies below it, so no ocean floods a channel from outside
    expect(calderaTerrainStyle.seaLevel).toBeLessThan(lowest);
    expect(lowest).toBeLessThan(-15);
  });
});

describe('caldera vortex', () => {
  const materials = createFlatMaterialLibrary();
  const parts = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
  afterAll(() => { parts.kit.dispose(); materials.dispose(); });

  it('draws the whirl as a 270 degree arc of the layout\'s own circle (the sample points sit on it within a metre and a half)', () => {
    const arc = whirlpoolArc(parts.ctx);
    expect(arc.error).toBeLessThan(1.5);
    expect(Math.abs(arc.sweep)).toBeCloseTo(Math.PI * 1.5, 6);
    expect(arc.radius).toBeGreaterThan(150);
    expect(arc.radius).toBeLessThan(400);
    // layout doc section 4: 44 m of half width across the whirl
    expect(arc.halfWidth).toBeGreaterThan(38);
    expect(arc.halfWidth).toBeLessThan(50);
    const c = whirlpoolCentre(parts.ctx);
    // both ends of the arc agree with the course: the start at the entry, the end at the exit of the turn
    for (const [s, th] of [[c.s0, arc.th0], [c.s1, arc.th0 + arc.sweep]] as const) {
      const p = site(parts.ctx, s, 0, 0);
      const ex = arc.cx + Math.cos(th) * arc.radius;
      const ez = arc.cz + Math.sin(th) * arc.radius;
      expect(Math.hypot(p.x - ex, p.z - ez), `end of the arc at s ${s.toFixed(0)}`).toBeLessThan(6);
    }
    // the middle of the turn is on the arc too
    const mid = site(parts.ctx, (c.s0 + c.s1) / 2, 0, 0);
    expect(Math.abs(Math.hypot(mid.x - arc.cx, mid.z - arc.cz) - arc.radius)).toBeLessThan(1.5);
  });

  it('puts the vortex boosters of the layout inside the whirlpool sector', () => {
    const boosters = vortexBoosters(parts.ctx);
    expect(boosters.length).toBeGreaterThan(0);
    for (const b of boosters) {
      expect(b.fromLayout).toBe(true);
      expect(b.s0).toBeGreaterThanOrEqual(SECTORS.whirlpoolSlingshot.s0 - 1);
      expect(b.s1).toBeLessThanOrEqual(SECTORS.whirlpoolSlingshot.s1 + 1);
      expect(b.s1).toBeGreaterThan(b.s0);
    }
  });
});

describe('caldera built water dressing', () => {
  const materials = createFlatMaterialLibrary();
  let runtime!: ReturnType<typeof buildTrackRuntime>;
  beforeAll(() => { runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }); }, T);
  afterAll(() => { runtime.dispose(); materials.dispose(); });

  it('covers the whole arc with the vortex sprite field and keeps it a world-space, depth-tested field', () => {
    const info = whirlpoolInfo()!;
    let mesh: THREE.Mesh | null = null;
    runtime.group.traverse((o) => { if (o.name === 'caldera:vortex') mesh = o as THREE.Mesh; });
    expect(mesh).not.toBeNull();
    const m = mesh as unknown as THREE.Mesh;
    const box = m.geometry.boundingBox!;
    expect(box).not.toBeNull();
    const reach = info.arc.radius + info.arc.halfWidth;
    expect(box.min.x).toBeLessThanOrEqual(info.arc.cx - reach * 0.5);
    expect(box.max.x).toBeGreaterThanOrEqual(info.arc.cx + reach * 0.5);
    expect(box.max.z - box.min.z).toBeGreaterThan(reach);
    expect((m.material as THREE.Material).depthTest).toBe(true);
    expect(info.sprites).toBeGreaterThan(200);
    expect(info.circleError).toBeLessThan(1.5);
  });

  it('lets the lava falls end at the sea or the bank, never in the sea floor', () => {
    const sea = calderaTerrainStyle.seaLevel;
    const falls = [...leapInfo()!.falls, ...gauntletInfo()!.falls];
    expect(falls.length).toBeGreaterThan(8);
    for (const f of falls) {
      expect(f.y, `fall at ${f.s.toFixed(0)}`).toBeGreaterThanOrEqual(sea - 0.5);
      expect(f.length).toBeGreaterThan(5);
      expect(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.z)).toBe(true);
    }
  });

  it('adds no banked or drawn edge on the water (the bank is physics): no scenery mesh is named or built as an edge ribbon', () => {
    runtime.group.traverse((o) => {
      if (!o.name.includes('caldera:')) return;
      expect(o.name).not.toMatch(/edge|bank|rim/i);
    });
  });
});
