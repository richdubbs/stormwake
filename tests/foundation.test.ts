import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { WaterField } from '../src/water/AnalyticalWaves';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { createTrackCursor, createTrackSample, createWaterSample } from '../src/core/types';
import { BOATS } from '../src/boats/boatCatalog';
import { TRACKS } from '../src/tracks/trackCatalog';
import { anisotropyFor, utilitySizeFor } from '../src/rendering/forge/sets';
import { SHADOW_CONFIG } from '../src/rendering/SkySunRig';
import { BUDGETS } from '../src/rendering/vfx/constants';
import { getTrackLayout } from '../src/tracks/layouts';
import { createIronvaleLayout } from '../src/tracks/layouts/ironvale';
import { createSolarisLayout } from '../src/tracks/layouts/solaris';
import { qualityScale } from '../src/tracks/scenery/kit/types';
import { LIGHT_POOL_BY_QUALITY } from '../src/tracks/scenery/runtime/LightPool';
import { synesthesiaTerrainStyle } from '../src/tracks/scenery/synesthesia/terrainStyle';
import { styleFor } from '../src/tracks/scenery/terrain';
import { ironvaleStyle } from '../src/tracks/scenery/terrain/ironvaleStyle';
import { solarisStyle } from '../src/tracks/scenery/terrain/solarisStyle';
import { TRACK_CARD_SCENES } from '../src/ui/art/trackCards';
import { WATER_QUALITY } from '../src/water/WaterSystem';

const layout = createTestLayout();
const spline = new TrackSpline(layout.branches);

describe('TrackSpline', () => {
  it('builds a closed loop of plausible length', () => {
    expect(spline.mainLength).toBeGreaterThan(1800);
    expect(spline.mainLength).toBeLessThan(2600);
  });

  it('uses boat conventions: heading -Z puts +u toward +X', () => {
    const q = spline.sampleAt(0, 60, 10, createTrackSample());
    expect(q.tz).toBeLessThan(-0.99);
    expect(q.rx).toBeGreaterThan(0.99);
    expect(q.cx + q.rx * q.u).toBeGreaterThan(q.cx);
  });

  it('round-trips sampleAt -> project along every branch with a following cursor', () => {
    const out = createTrackSample();
    const p = new THREE.Vector3();
    for (let b = 0; b < spline.branchCount; b++) {
      const cursor = createTrackCursor();
      cursor.branch = b;
      cursor.s = 0;
      cursor.mainS = spline.mainSAt(b, 0);
      for (let s = 2; s < spline.length(b) - 2; s += 4) {
        const u = Math.sin(s * 0.05) * 5;
        spline.positionAt(b, s, u, 0, p);
        spline.project(p.x, p.y, p.z, cursor, out);
        // Where a branch overlaps the main line near its mouth either answer is valid.
        if (b === 0) expect(out.branch).toBe(0);
        if (out.branch === b) {
          const d = Math.abs(out.s - s);
          expect(Math.min(d, spline.length(b) - d)).toBeLessThan(2.5);
          expect(out.u).toBeCloseTo(u, 0);
        }
      }
    }
  });

  it('does not let a boat at sea level climb onto the raised ledge', () => {
    const p = spline.positionAt(1, 120, 0, -6, new THREE.Vector3());
    const cursor = { branch: 0, s: spline.mainSAt(1, 120), mainS: spline.mainSAt(1, 120) };
    const out = spline.project(p.x, p.y, p.z, cursor, createTrackSample());
    expect(out.branch).toBe(0);
  });

  it('puts a boat that is high enough onto the ledge', () => {
    const p = spline.positionAt(1, 100, 0, 0.5, new THREE.Vector3());
    const mainS = spline.mainSAt(1, 100);
    const out = spline.project(p.x, p.y, p.z, { branch: 0, s: mainS, mainS }, createTrackSample());
    expect(out.branch).toBe(1);
  });

  it('marks the plunge as a chute', () => {
    let maxSlope = 0;
    for (const n of spline.samples(0)) maxSlope = Math.max(maxSlope, n.slope);
    expect(maxSlope).toBeGreaterThan(0.5);
  });
});

describe('WaterField', () => {
  const water = new WaterField(spline, TEST_WAVES);

  it('is finite with a unit normal everywhere on the course', () => {
    const out = createWaterSample();
    const p = new THREE.Vector3();
    for (let s = 0; s < spline.mainLength; s += 13) {
      spline.positionAt(0, s, 3, 0, p);
      water.sample(p.x, p.y, p.z, s * 0.1, null, out);
      expect(Number.isFinite(out.height)).toBe(true);
      expect(Math.hypot(out.nx, out.ny, out.nz)).toBeCloseTo(1, 5);
      expect(Math.abs(out.height - p.y)).toBeLessThan(4);
    }
  });

  it('inverts the horizontal Gerstner motion closely', () => {
    const d = water.displacement(10, -80, 3, 1);
    const x = 10 + d.x;
    const z = -80 + d.z;
    const y = d.y;
    const out = water.sample(x, 0, z, 3, null, createWaterSample());
    const base = spline.project(x, 0, z, null, createTrackSample()).y;
    expect(out.height - base).toBeCloseTo(y, 1);
  });

  it('raises Kelvin arms beside a trail and leaves the owner unaffected', () => {
    water.clear();
    for (let i = 0; i < 24; i++) water.recordWake(1, 0, 0, -i * 5, 0, -1, 55, 2.6, 1, i * 0.09);
    const t = 23 * 0.09;
    const headZ = -23 * 5;
    const behind = 20;
    const arm = 2.6 / 2 + Math.tan((19.47 * Math.PI) / 180) * behind;
    expect(water.wakeHeight(arm, 0, headZ + behind, t)).toBeGreaterThan(0.15);
    expect(water.wakeHeight(0, 0, headZ + behind, t)).toBeLessThan(0);
    expect(water.wakeHeight(arm, 0, headZ + behind, t, 1)).toBe(0);
  });

  it('propagates a ring event outward after its delay', () => {
    water.clear();
    water.addEvent(layout.catastrophes[0]!.waves[0]!, 100);
    const e = layout.catastrophes[0]!.waves[0]!;
    expect(water.eventHeight(e.x + 48, 0, e.z, 102)).toBeGreaterThan(1);
    expect(water.eventHeight(e.x + 48, 40, e.z, 102)).toBe(0);
    expect(water.eventHeight(e.x + 48, 0, e.z, 99)).toBe(0);
  });
});

describe('data', () => {
  it('ramps rise from water level to their lip', () => {
    const pose = createRampPose(layout.ramps[0]!, spline);
    const lo = rampSurfaceHeight(pose, pose.x - pose.fx * 6.9, pose.z - pose.fz * 6.9);
    const hi = rampSurfaceHeight(pose, pose.x + pose.fx * 6.9, pose.z + pose.fz * 6.9);
    expect(hi - lo).toBeGreaterThan(3);
    expect(rampSurfaceHeight(pose, pose.x + 40, pose.z)).toBe(-Infinity);
  });

  it('has 9 boats and 6 tracks; Solaris, Ironvale and Synesthesia are playable, the other three as the catalog opens them', () => {
    expect(BOATS).toHaveLength(9);
    expect(TRACKS).toHaveLength(6);
    expect(TRACKS.map((t) => t.index)).toEqual([1, 2, 3, 4, 5, 6]);
    const opened = (['frostmaw', 'kowloon', 'caldera'] as const).filter((id) => TRACKS.some((t) => t.id === id && t.playable));
    expect(TRACKS.filter((t) => t.playable).map((t) => t.id)).toEqual(['solaris', 'ironvale', ...opened, 'synesthesia']);
  });
});

describe('per-course and per-preset tables', () => {
  it('resolves every course id to its own layout and terrain style; the shipped ids are unchanged', () => {
    for (const id of ['solaris', 'ironvale', 'synesthesia'] as const) {
      expect(getTrackLayout(id).id).toBe(id);
      expect(TRACK_CARD_SCENES[id]).toBeDefined();
    }
    expect(getTrackLayout('solaris')).toEqual(createSolarisLayout());
    expect(getTrackLayout('ironvale')).toEqual(createIronvaleLayout());
    expect(styleFor('solaris')).toBe(solarisStyle);
    expect(styleFor('ironvale')).toBe(ironvaleStyle);
    expect(styleFor('synesthesia')).toBe(synesthesiaTerrainStyle);
  });

  it("gives 'extreme' a row equal to 'ultra' in every preset table", () => {
    expect(WATER_QUALITY.extreme).toEqual(WATER_QUALITY.ultra);
    expect(SHADOW_CONFIG.extreme).toEqual(SHADOW_CONFIG.ultra);
    expect(BUDGETS.extreme).toEqual(BUDGETS.ultra);
    expect(LIGHT_POOL_BY_QUALITY.extreme).toEqual(LIGHT_POOL_BY_QUALITY.ultra);
    expect(anisotropyFor('extreme')).toBe(anisotropyFor('ultra'));
    expect(utilitySizeFor('extreme')).toBe(utilitySizeFor('ultra'));
    expect(qualityScale('extreme')).toEqual(qualityScale('ultra'));
  });

  it('starts every ramp pose at the authored lip height', () => {
    for (const def of layout.ramps) expect(createRampPose(def, spline).height).toBe(def.height);
  });
});
