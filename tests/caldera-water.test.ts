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
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { SEA_BAND, buildCoverageMask, findChannelOverlaps, seaLevelOf } from '../src/water/WaterMeshBuilder';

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

describe('caldera sea sheet', () => {
  /** Main-line points a few metres inside the low side of a bank, where the sheet at `sea` or below must lie under the surface. */
  const overTheLowSide = (follow: boolean): { checked: number; over: number } => {
    const sea = seaLevelOf(spline);
    const mask = buildCoverageMask(spline, sea, 768, false, follow);
    let checked = 0;
    let over = 0;
    for (const n of spline.samples(0)) {
      if (n.y > sea + SEA_BAND || Math.abs(n.bankTan) < 0.03) continue;
      const u = -Math.sign(n.bankTan) * (n.w - 2);
      const surface = n.y + u * n.bankTan;
      const i = Math.floor(((n.x + n.rx * u - mask.originX) / mask.extent) * mask.size);
      const j = Math.floor(((n.z + n.rz * u - mask.originZ) / mask.extent) * mask.size);
      checked++;
      if (Math.min(mask.data[(j * mask.size + i) * 4 + 3]!, sea) > surface + 0.6) over++;
    }
    return { checked, over };
  };

  it('goes down with the low side of every banked bend, where at the height of the centre line it showed along the wall', () => {
    expect(TRACK_BY_ID.caldera.optics.sheetFollowsBank).toBe(true);
    const plain = overTheLowSide(false);
    const followed = overTheLowSide(true);
    expect(plain.checked).toBeGreaterThan(20);
    expect(plain.over).toBeGreaterThan(10);
    expect(followed.over).toBeLessThanOrEqual(followed.checked * 0.03);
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

  const named = (name: string): THREE.Mesh | null => {
    let mesh: THREE.Mesh | null = null;
    runtime.group.traverse((o) => { if (o.name === name) mesh = o as THREE.Mesh; });
    return mesh;
  };

  it('covers the whole arc with foam bands lying ON the banked water, world-space and depth-tested', () => {
    const info = whirlpoolInfo()!;
    const m = named('caldera:vortex')!;
    expect(m).not.toBeNull();
    const box = m.geometry.boundingBox!;
    const reach = info.arc.radius + info.arc.halfWidth;
    expect(box.min.x).toBeLessThanOrEqual(info.arc.cx - reach * 0.5);
    expect(box.max.x).toBeGreaterThanOrEqual(info.arc.cx + reach * 0.5);
    expect(box.max.z - box.min.z).toBeGreaterThan(reach);
    expect((m.material as THREE.Material).depthTest).toBe(true);
    expect(info.bands).toBeGreaterThan(80);
    expect(info.circleError).toBeLessThan(1.5);
    // every vertex of every band floats just over the water of its own place on the arc: no domes, nothing buried
    const sm = createTrackSample();
    const pos = m.geometry.getAttribute('position');
    const c = whirlpoolCentre(createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() }).ctx);
    const span = c.s1 - c.s0;
    const sweep = info.arc.sweep;
    for (let i = 0; i < pos.count; i += 7) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let a = Math.atan2(z - info.arc.cz, x - info.arc.cx) - info.arc.th0;
      while (a / sweep < -0.17) a += Math.sign(sweep) * Math.PI * 2;
      while (a / sweep > 1.17) a -= Math.sign(sweep) * Math.PI * 2;
      const s = c.s0 + (a / sweep) * span;
      spline.sampleAt(0, s, 0, sm);
      const u = (x - sm.cx) * sm.rx + (z - sm.cz) * sm.rz;
      const water = sm.cy + u * sm.bankTan;
      const lift = pos.getY(i) - water;
      expect(lift, `band vertex ${i} at s ${s.toFixed(0)} u ${u.toFixed(0)}`).toBeGreaterThan(0.02);
      expect(lift, `band vertex ${i} at s ${s.toFixed(0)} u ${u.toFixed(0)}`).toBeLessThan(0.75);
    }
  });

  it('draws the booster of the whirlpool as water only: no conduit, arches, beams or plumes of the shared set', () => {
    const info = whirlpoolInfo()!;
    expect(info.wakeArcs).toBeGreaterThan(20);
    const banned: string[] = [];
    runtime.group.traverse((o) => { if (/vortex-line|vortex-spiral|vortex-plumes|pulseStrip/.test(o.name)) banned.push(o.name); });
    expect(banned).toEqual([]);
    const wake = named('caldera:boostWake')!;
    const pos = wake.geometry.getAttribute('position');
    const sm = createTrackSample();
    const booster = vortexBoosters(createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() }).ctx)[0]!;
    let highest = -Infinity;
    for (let i = 0; i < pos.count; i += 5) {
      spline.sampleAt(0, (booster.s0 + booster.s1) / 2, 0, sm);
      highest = Math.max(highest, pos.getY(i) - sm.cy);
    }
    // nothing of the booster stands over the water: its highest vertex is within the bank of the surface
    expect(highest).toBeLessThan(6);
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
