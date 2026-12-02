/**
 * Synesthesia Rapids visual files: post nodes, nebula sky, water style and rainbow wakes.
 *
 * CPU rules are tested directly. The TSL graphs are built to WGSL and GLSL with three's own node builders on a
 * renderer that is never initialised, so a wrong API call or a broken graph fails here. That is NOT a GPU
 * compile: shader type errors that only a driver reports, and anything visual, still need a real browser.
 */
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { Fn, float, uv, vec2, vec3, vec4 } from 'three/tsl';
import {
  beatSwell, createBeatSwellField, junctionWeight, SWELL_MAX_M,
} from '../src/core/beatClock';
import {
  BOOST_RAMP_S, GLOW_MAX, MAX_PULSE, NEUTRAL_TRIP_EFFECTS, PATTERN_MAX_HZ, PATTERN_TRAVEL_MPS, createTripEffects,
  linearLuma, rotationIsSafe,
} from '../src/core/flashSafety';
import { createTripFrame, zoneWeights, type ZoneDef, type ZoneWeights } from '../src/core/trip';
import { CEIL_PEAK, WORLD_CEIL, ceilingScale, worldCeiling } from '../src/rendering/trip/courseDmt';
import { createTrackSample } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { createWaterSystem } from '../src/water/WaterSystem';
import { buildRibbons, createHorizonGeometry } from '../src/water/WaterMeshBuilder';
import {
  BASS_RIPPLE_M, HULL_FLOOR, HULL_HOLLOW, SKIRT_TUCK, TripWaterUniforms, WATER_BODY, WATER_CALM, WATER_PATTERN, buildTripAttribute, specRippleWeights,
  tripAttributeNode, tripDetailSlopeNode, tripSurfaceNode, tripSwellHeightCpu, tripSwellSlopeNode, tripVarying,
  tripVertexOffsetNode, tripWaveBound, tripZoneSlots, tripZoneWeightsCpu, hullHollowDepth, hullHollowShare,
  tuckSkirtsUnderRoutes, sheetHollowGrow,
} from '../src/water/TripWaterStyle';
import { AtmosphereUniforms } from '../src/rendering/WeatherFog';
import { createSkyNoiseTexture } from '../src/rendering/SkyNoise';
import { STAR_MAX_ARCS, STAR_REV_PER_S, SkyNebula } from '../src/rendering/SkyNebula';
import { TripUniforms } from '../src/rendering/trip/TripUniforms';
import { BoatRims, RIM_PLAYER_ORDER, RIM_RIVAL_ORDER } from '../src/rendering/trip/BoatRims';
import { LENS_GUARD, buildSynLensGuard, nearPlaneReach } from '../src/tracks/scenery/synesthesia/lensGuard';
import {
  PostTripUniforms, tripBloomNode, tripChromaNode, tripExposureNode, tripFoldNode, tripGradeNode, tripPrismNode,
  tripWarpOffsetNode,
} from '../src/rendering/trip/PostTrip';
import {
  RainbowWakes, WAKE_BOOST_STRETCH, WAKE_HUE_PERIOD_M, WAKE_POINTS, WAKE_RIVAL_LENGTH, WAKE_RIVAL_STRENGTH,
  wakeLength, type WakeBoat,
} from '../src/rendering/trip/RainbowWakes';

const DT = 1 / 60;
const LAP = 5164;
const ZONES: ZoneDef[] = [
  { s0: 0, key: 'melt', name: 'THE MELTING SPILLWAY' },
  { s0: 1300, key: 'mobius', name: 'THE MOBIUS RAPIDS' },
  { s0: 2720, key: 'cathedral', name: 'THE KALEIDOSCOPE CATHEDRAL' },
  { s0: 4330, key: 'ego', name: 'THE EGO-DEATH SUPERJUMP' },
];
const FIELD = createBeatSwellField(LAP, [400, 1900, 2500, 3900], { gain: 1, wavelength: 38.4 });

// ───────────────────────────── post: nothing over the screen ─────────────────────────────

describe('the post hooks', () => {
  const wild = { ...createTripEffects(), pulse: 9, exposureGain: 9, bloomGain: 9, prismAlpha: 9, foldMix: 9, chroma: 9,
    warp: 9, hueRad: 3, saturation: 9, rimTint: 9 };

  it('hold nothing: neutral whatever they are sent, with or without Reduce Flashing', () => {
    const p = new PostTripUniforms();
    for (const reduce of [false, true]) {
      p.setEffects(wild, reduce);
      for (let i = 0; i < 300; i++) p.update(DT);
      expect(p.values).toEqual({ ...NEUTRAL_TRIP_EFFECTS });
    }
    p.setEffects(null);
    p.hardReset();
    expect(p.values).toEqual({ ...NEUTRAL_TRIP_EFFECTS });
    // there is no uniform here that a setting could raise
    expect(Object.keys(p)).toEqual(['values']);
  });

  it('hand every input back unchanged: the very same node, so nothing is added to the shader', () => {
    const p = new PostTripUniforms();
    const color = vec3(0.2, 0.4, 0.6);
    const halo = vec3(0.1);
    const chroma = float(0.004);
    const exposure = float(1);
    const mapped = vec3(0.5);
    const never = (): never => { throw new Error('the screen is never re-sampled'); };
    expect(tripFoldNode(p, color, uv(), float(16 / 9), never)).toBe(color);
    expect(tripBloomNode(p, halo)).toBe(halo);
    expect(tripChromaNode(p, chroma)).toBe(chroma);
    expect(tripExposureNode(p, exposure)).toBe(exposure);
    expect(tripPrismNode(p, color, uv(), float(16 / 9))).toBe(color);
    expect(tripGradeNode(p, mapped)).toBe(mapped);
    const offset = tripWarpOffsetNode(p, uv(), float(16 / 9)) as unknown as { traverse(f: (n: object) => void): void };
    let uniforms = 0;
    offset.traverse((n) => { if ((n as { isUniformNode?: boolean }).isUniformNode) uniforms++; });
    expect(uniforms).toBe(0); // a constant zero: no setting reaches it
  });
});

// ───────────────────────────── the game comes first ─────────────────────────────

describe('the brightness order of the world', () => {
  it('keeps the drivable water darkest, then the sky, the walls and the small accents, at every Trip Intensity', () => {
    for (let i = 0; i <= 1.0001; i += 0.05) {
      const at = (kind: keyof typeof WORLD_CEIL): number => worldCeiling(kind, i);
      expect(at('water')).toBeLessThan(at('sky') * 0.62);
      expect(at('sky')).toBeLessThan(at('wall'));
      expect(at('wall')).toBeLessThan(at('accent'));
    }
    // nothing broad can come near white, and the slider only ever brightens the world
    for (const [low, high] of Object.values(WORLD_CEIL)) {
      expect(high).toBeGreaterThan(low);
      expect(high).toBeLessThan(0.7);
    }
    // the sky stays far below the luminance (0.9) at which a nebula sky starts to bloom
    expect(WORLD_CEIL.sky[1] * GLOW_MAX).toBeLessThan(0.45);
  });

  it('rolls any colour off under its ceiling, keeping its hue and leaving dark colours alone', () => {
    const rng = (n: number): number => (Math.sin(n * 127.1) * 43758.5453) % 1;
    for (let n = 1; n < 400; n++) {
      const c = { r: Math.abs(rng(n)) * 6, g: Math.abs(rng(n + 1000)) * 6, b: Math.abs(rng(n + 2000)) * 6 };
      for (const ceiling of [0.06, 0.2, 0.4]) {
        const k = ceilingScale(linearLuma(c), Math.max(c.r, c.g, c.b), ceiling);
        expect(k).toBeGreaterThan(0);
        expect(k).toBeLessThanOrEqual(1); // never brightens
        expect(linearLuma(c) * k).toBeLessThan(ceiling);
        expect(Math.max(c.r, c.g, c.b) * k).toBeLessThan(ceiling * CEIL_PEAK);
      }
    }
    expect(ceilingScale(0.02, 0.05, 0.2)).toBe(1);
  });

  it('keeps the water\'s own pattern calm: dim light on a very dark body, less of it at a low intensity', () => {
    const rings = WATER_CALM.ring * (1 + WATER_CALM.beat);
    expect(rings).toBeLessThan(0.25);
    expect(WATER_CALM.current).toBeLessThan(WATER_CALM.ring);
    expect(WATER_CALM.beat).toBeLessThanOrEqual(0.25); // a gentle swell on the beat
    expect(WATER_PATTERN[0]).toBeLessThan(WATER_PATTERN[1]);
    for (const [r, g, b] of WATER_BODY) expect(linearLuma({ r, g, b })).toBeLessThan(0.03);
  });
});

// ───────────────────────────── water, CPU ─────────────────────────────

describe('trip water data', () => {
  it('mirrors the physical swell and carries none on side branches', () => {
    for (let t = 0; t < 14; t += 0.137) {
      for (let s = 0; s < LAP; s += 97.3) {
        const weight = junctionWeight(s, FIELD.joints, LAP);
        const physical = beatSwell(s, t, FIELD, { h: 0, dhds: 0 }).h;
        expect(tripSwellHeightCpu(s, weight, t, FIELD)).toBeCloseTo(physical, 6);
      }
    }
    expect(tripSwellHeightCpu(0, 1, 6.3, FIELD)).toBeCloseTo(tripSwellHeightCpu(LAP, 1, 6.3, FIELD), 6);
    expect(tripWaveBound(FIELD)).toBeCloseTo(SWELL_MAX_M + BASS_RIPPLE_M, 9);
    expect(BASS_RIPPLE_M).toBeLessThanOrEqual(0.3);
  });

  it('writes the lap length on the closing seam row and never jumps across the line', { timeout: 60000 }, () => {
    const rows = 11;
    const columns = 3;
    const geo = new Float32Array(rows * columns * 4);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) geo[(r * columns + c) * 4] = r === rows - 1 ? 0 : LAP - 10 + r;
    }
    const spline = {
      sampleAt: (branch: number, s: number, _u: number, out: ReturnType<typeof createTrackSample>) => {
        out.mainS = branch === 0 ? s % LAP : 1000 + s;
        out.tx = 3;
        out.tz = 4;
        out.halfWidth = 12;
        return out;
      },
    };
    const main = buildTripAttribute(spline, { branch: 0, columns, rows, geo }, FIELD, createTrackSample());
    for (let r = 1; r < rows; r++) {
      expect(Math.abs(main[r * columns * 4]! - main[(r - 1) * columns * 4]!)).toBeLessThan(3);
    }
    expect(main[(rows - 1) * columns * 4]).toBe(LAP);
    // the tangent's length carries the channel's half width
    expect(main[2]).toBeCloseTo(0.6 * 12, 5);
    expect(main[3]).toBeCloseTo(0.8 * 12, 5);
    const side = buildTripAttribute(spline, { branch: 2, columns, rows, geo }, FIELD, createTrackSample());
    for (let v = 0; v < rows * columns; v++) expect(side[v * 4 + 1]).toBe(0);
    // a real course: no ribbon triangle spans more than a few metres of mainS
    const real = new TrackSpline(getTrackLayout('solaris').branches);
    const swell = createBeatSwellField(real.mainLength, []);
    for (const data of buildRibbons(real)) {
      const attribute = buildTripAttribute(real, data, swell, createTrackSample());
      for (let r = 1; r < data.rows; r++) {
        for (let c = 0; c < data.columns; c++) {
          const v = r * data.columns + c;
          expect(Math.abs(attribute[v * 4]! - attribute[(v - data.columns) * 4]!)).toBeLessThan(6);
        }
      }
    }
    // a merged vertex takes its owner's data
    const merged = buildTripAttribute(
      spline, { branch: 2, columns, rows, geo }, FIELD, createTrackSample(),
      (v) => (v === 0 ? { branch: 0, s: 700, u: 0 } : null),
    );
    expect(merged[0]).toBe(700);
    expect(merged[1]).toBeCloseTo(junctionWeight(700, FIELD.joints, LAP), 6);
  });

  it('matches the core zone weights across the whole lap, seam included', () => {
    const slots = tripZoneSlots(ZONES, LAP);
    const a: ZoneWeights = [0, 0, 0, 0];
    const b: ZoneWeights = [0, 0, 0, 0];
    for (let s = -45; s <= LAP + 45; s += 0.73) {
      zoneWeights(s, ZONES, 80, LAP, a);
      tripZoneWeightsCpu(s, slots, 80, LAP, b);
      for (let k = 0; k < 4; k++) expect(b[k]).toBeCloseTo(a[k]!, 6);
      expect(b.filter((w) => w > 0.001).length).toBeLessThanOrEqual(2);
    }
    const lone = tripZoneWeightsCpu(2582, tripZoneSlots([ZONES[2]!], LAP), 80, LAP, b);
    expect(lone[2]).toBeCloseTo(1, 9);
  });

  it('keeps the specular ripple energy constant whatever the highs and beats do', () => {
    for (let highs = 0; highs <= 1; highs += 0.05) {
      for (let kick = 0; kick <= 1; kick += 0.1) {
        const [a, b] = specRippleWeights(highs, kick);
        expect(a * a + b * b).toBeCloseTo(1, 12);
      }
    }
  });

  it('turns the sky\'s stars and passes the wake colours slowly enough not to flicker', () => {
    expect(rotationIsSafe(STAR_MAX_ARCS, STAR_REV_PER_S)).toBe(true);
    expect(PATTERN_TRAVEL_MPS / WAKE_HUE_PERIOD_M).toBeLessThanOrEqual(PATTERN_MAX_HZ);
  });
});

// ───────────────────────────── sky ─────────────────────────────

describe('SkyNebula state', () => {
  it('is neutral alone, follows governed values, and holds neutral for the environment capture', () => {
    const noise = createSkyNoiseTexture(32);
    const trip = new TripUniforms();
    const sky = new SkyNebula({ noise, trip });
    sky.update(1);
    expect(sky.state().gain).toBe(1);
    const neutralCloud = sky.state().cloud.getHex();

    const frame = createTripFrame();
    frame.bass = 1;
    frame.mids = 1;
    frame.zone = [0, 0, 0, 1];
    frame.effects = { ...createTripEffects(), pulse: 9, glow: 9 };
    trip.write(frame);
    sky.update(2);
    // the slow governed glow only: even a wild pulse never brightens the whole sky
    expect(MAX_PULSE).toBeGreaterThan(0);
    expect(sky.state().gain).toBeCloseTo(GLOW_MAX, 9);
    expect(sky.state().warpDrive).toBe(1);
    expect(sky.state().cloud.getHex()).not.toBe(neutralCloud);

    const restore = sky.holdNeutral();
    sky.update(3);
    expect(sky.state()).toMatchObject({ gain: 1, warpDrive: 0, hueDrive: 0 });
    expect(sky.state().cloud.getHex()).toBe(neutralCloud);
    restore();
    expect(sky.state().warpDrive).toBe(1);

    sky.setTrip(null);
    expect(sky.state().gain).toBe(1);
    expect(sky.mesh.frustumCulled).toBe(false);
    expect(sky.mesh.renderOrder).toBe(1e6);
    sky.dispose();
  });
});

// ───────────────────────────── wakes ─────────────────────────────

function wakeBoat(id: number, isPlayer: boolean): WakeBoat {
  return {
    id, isPlayer, position: new THREE.Vector3(id * 8, 0, 0), quaternion: new THREE.Quaternion(),
    speed: 60, overdrive: false, hyperSurge: 0, spec: { length: 6, beam: 2.4 },
  };
}

/** Longest distance along -Z/+Z that the visible vertices of one boat's first ribbon span. */
function drawnLength(wakes: RainbowWakes, slot: number): number {
  const position = wakes.mesh.geometry.getAttribute('position');
  const info = wakes.mesh.geometry.getAttribute('aWake');
  const first = slot * 2 * WAKE_POINTS * 2;
  let lo = Infinity;
  let hi = -Infinity;
  for (let v = first; v < first + WAKE_POINTS * 2; v++) {
    if (v !== first && info.getW(v) <= 0 && info.getX(v) < 0.999) continue;
    lo = Math.min(lo, position.getZ(v));
    hi = Math.max(hi, position.getZ(v));
  }
  return hi - lo;
}

describe('boat outlines', () => {
  it('draws every outline after the particle layers, the followed boat\'s over the rivals\'', () => {
    const scene = new THREE.Scene();
    const visual = () => {
      const root = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicNodeMaterial());
      hull.name = 'valkyrie:paint';
      hull.userData.bv = { rig: [new THREE.Matrix4()] };
      root.add(hull);
      scene.add(root);
      return { root };
    };
    const rims = new BoatRims(null);
    rims.sync([{ isPlayer: true }, { isPlayer: false }], [visual(), visual()]);
    const named = (kind: string): THREE.Mesh[] =>
      rims.group.children.filter((c) => c.name.startsWith(`${kind}:`)) as THREE.Mesh[];
    const [mineNeon, theirNeon] = named('rim');
    const [mineInk, theirInk] = named('ink');
    const material = (m: THREE.Mesh): THREE.Material => m.material as THREE.Material;
    // spray is drawn at 22, rain and speed drops at 30; ink goes first so that the neon line lies on it
    expect(RIM_PLAYER_ORDER).toBeGreaterThan(30);
    expect(mineInk!.renderOrder).toBe(RIM_PLAYER_ORDER);
    expect(mineNeon!.renderOrder).toBe(RIM_PLAYER_ORDER + 1);
    expect(material(mineNeon!)).toMatchObject({ transparent: true, depthWrite: false, depthTest: true });
    // rivals read through the spray too: ink under neon, and never over the followed boat's own line
    expect(theirInk!.renderOrder).toBe(RIM_RIVAL_ORDER);
    expect(theirNeon!.renderOrder).toBe(RIM_RIVAL_ORDER + 1);
    expect(RIM_RIVAL_ORDER).toBeGreaterThan(30);
    expect(theirNeon!.renderOrder).toBeLessThan(RIM_PLAYER_ORDER);
    // depth-tested, so water and solid scenery still hide an outline
    expect(material(theirNeon!)).toMatchObject({ transparent: true, depthWrite: false, depthTest: true });
    rims.dispose();
  });
});

// ───────────────────────────── the boat stays in view ─────────────────────────────

describe('the hull hollow', () => {
  const water = (): { trip: TripUniforms; style: TripWaterUniforms } => {
    const trip = new TripUniforms();
    return { trip, style: new TripWaterUniforms({ trip, zones: ZONES, blendM: 80, lapLength: LAP, swell: FIELD }) };
  };
  /** A report as RainbowWakes writes it: a hull `under` metres below its own surface, on a side route (no swell). */
  const report = (trip: TripUniforms, under: number): void => {
    Object.assign(trip.course.player, {
      present: true, branch: 1, x: 12, y: 5 - under, z: -40, fx: 0, fz: -1, baseY: 5, gradX: 0, gradZ: 0,
    });
    trip.course.player.seen++;
  };

  it('opens only while the surface lies over the followed hull, and never deeper than its cap', () => {
    expect(hullHollowDepth(-1)).toBe(0);
    expect(hullHollowDepth(HULL_HOLLOW.freeboard)).toBe(0);
    expect(hullHollowDepth(1.7)).toBeCloseTo(1.7 - HULL_HOLLOW.freeboard, 9);
    expect(hullHollowDepth(40)).toBe(HULL_HOLLOW.maxDepth);
    expect(hullHollowDepth(NaN)).toBe(0);
  });

  it('is a local trough: full round the hull, shallowing astern, gone a few metres off', () => {
    expect(hullHollowShare(0, 0)).toBe(1);
    expect(hullHollowShare(4, 1.5)).toBe(1);
    expect(hullHollowShare(0, HULL_HOLLOW.halfZero + 0.01)).toBe(0);
    expect(hullHollowShare(HULL_HOLLOW.aheadZero + 0.01, 0)).toBe(0);
    expect(hullHollowShare(-HULL_HOLLOW.tailEnd - 0.01, 0)).toBe(0);
    let last = 1;
    for (let aft = HULL_HOLLOW.aftFull; aft <= HULL_HOLLOW.tailEnd; aft += 0.5) {
      const share = hullHollowShare(-aft, 0);
      expect(share).toBeLessThanOrEqual(last + 1e-12);
      last = share;
    }
  });

  it('follows the reported boat, holds through a pause, and closes when the report goes stale', () => {
    const { trip, style } = water();
    expect(style.hollow().depth).toBe(0);
    report(trip, 2);
    style.update(10);
    expect(style.hollow()).toMatchObject({ x: 12, z: -40, surface: 5 });
    expect(style.hollow().depth).toBeCloseTo(2 - HULL_HOLLOW.freeboard, 6);
    style.update(10); // paused: no new report, no time passed
    style.update(10.01);
    expect(style.hollow().depth).toBeGreaterThan(1);
    style.update(11); // the clock has moved on and the boat was never reported again
    expect(style.hollow().depth).toBe(0);
    report(trip, -0.5); // riding on top, or in the air
    style.update(11.02);
    expect(style.hollow().depth).toBe(0);
    report(trip, 2);
    style.update(11.04);
    trip.course.player.present = false;
    style.update(11.06);
    expect(style.hollow().depth).toBe(0);
  });

  it('RainbowWakes reports what the hollow needs: heading and the water under the hull', () => {
    const trip = new TripUniforms();
    const wakes = new RainbowWakes({ trip });
    const sample = createTrackSample();
    new TrackSpline(getTrackLayout('synesthesia').branches).sampleAt(0, 1400, 3, sample);
    const boat = {
      id: 0, isPlayer: true, position: new THREE.Vector3(1, 2, 3), quaternion: new THREE.Quaternion(), speed: 60,
      overdrive: false, hyperSurge: 0, sample, spec: { length: 8.4, beam: 2.6 },
    } as unknown as WakeBoat;
    wakes.update(DT, [boat]);
    const p = trip.course.player;
    expect([p.fx, p.fz]).toEqual([0, -1]);
    expect(p.baseY).toBeCloseTo(sample.y, 9);
    // banked and climbing here: the plane it hands over is the one WaterField takes its normal from
    const run = Math.hypot(sample.tx, sample.tz);
    expect(p.gradX).toBeCloseTo((sample.tx / run) * (sample.ty / run) + sample.rx * sample.bankTan, 9);
    expect(p.gradZ).toBeCloseTo((sample.tz / run) * (sample.ty / run) + sample.rz * sample.bankTan, 9);
    expect(p.seen).toBe(1);
    wakes.dispose();
  });
});

describe('the far water under the hull hollow', () => {
  // The horizon sheet lies a short way under every sea-level channel. Wherever the hollow is dug deeper than that, the
  // sheet showed through it as flat striped slabs round the boat. So the sheet must go down at least as far as any
  // ribbon water over it, triangle for triangle.
  const sheet = createHorizonGeometry();
  const position = sheet.getAttribute('position');
  const spacing = sheet.getAttribute('aSpacing');
  const index = sheet.index!;
  const radiusOf = (v: number): number => Math.hypot(position.getX(v), position.getZ(v));
  /** Triangles of the sheet's middle (hulls are never further out), filed by 10 m cells. */
  const cells = new Map<string, number[]>();
  const near: number[] = [];
  for (let t = 0; t < index.count; t += 3) {
    const v = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (v.some((i) => radiusOf(i) > 300)) continue;
    near.push(t);
    const xs = v.map((i) => Math.floor(position.getX(i) / 10));
    const zs = v.map((i) => Math.floor(position.getZ(i) / 10));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
        const key = `${x},${z}`;
        const list = cells.get(key);
        if (list) list.push(t);
        else cells.set(key, [t]);
      }
    }
  }

  it('allows for the longest ribbon edge drawn near the lens', () => {
    const ribbons = buildRibbons(new TrackSpline(getTrackLayout('synesthesia').branches), { recordOwners: true });
    let longest = 0;
    for (const r of ribbons) {
      for (const chunk of r.chunks) {
        for (const lod of [0, 1]) { // LOD 1 is what LOW and WebGL2 draw close by
          const list = chunk.lods[lod]!;
          for (let t = 0; t < list.length; t += 3) {
            for (let k = 0; k < 3; k++) {
              const a = list[t + k]!;
              const b = list[t + ((k + 1) % 3)]!;
              longest = Math.max(longest, Math.hypot(
                r.position[a * 3]! - r.position[b * 3]!, r.position[a * 3 + 2]! - r.position[b * 3 + 2]!,
              ));
            }
          }
        }
      }
    }
    expect(longest).toBeGreaterThan(3);
    expect(longest).toBeLessThanOrEqual(HULL_FLOOR.ribbonReachM);
  }, 60000);

  it('allows for the longest sheet edge at every vertex', () => {
    let worst = -Infinity;
    for (const t of near) {
      for (let k = 0; k < 3; k++) {
        const a = index.getX(t + k);
        const b = index.getX(t + ((k + 1) % 3));
        const length = Math.hypot(position.getX(a) - position.getX(b), position.getZ(a) - position.getZ(b));
        for (const end of [a, b]) {
          const allowed = sheetHollowGrow(spacing.getX(end)) - HULL_FLOOR.ribbonReachM;
          worst = Math.max(worst, length - allowed);
        }
      }
    }
    expect(near.length).toBeGreaterThan(5000);
    expect(worst).toBeLessThanOrEqual(1e-6);
  });

  it('goes down at least as far as any ribbon water over it, wherever the hull lies', () => {
    /** The sheet's drop (as a share of the hollow's depth) at (x, z): its corners' shares, interpolated. */
    const sheetShare = (x: number, z: number, hull: { x: number; z: number; fx: number; fz: number }): number => {
      for (const t of cells.get(`${Math.floor(x / 10)},${Math.floor(z / 10)}`) ?? []) {
        const v = [index.getX(t), index.getX(t + 1), index.getX(t + 2)] as const;
        const [ax, bx, cx] = v.map((i) => position.getX(i)) as [number, number, number];
        const [az, bz, cz] = v.map((i) => position.getZ(i)) as [number, number, number];
        const area = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(area) < 1e-9) continue;
        const l0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / area;
        const l1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / area;
        const weights = [l0, l1, 1 - l0 - l1];
        if (weights.some((w) => w < -1e-7)) continue;
        return v.reduce((sum, i, k) => {
          const dx = position.getX(i) - hull.x;
          const dz = position.getZ(i) - hull.z;
          return sum + weights[k]! * hullHollowShare(
            dx * hull.fx + dz * hull.fz, -dx * hull.fz + dz * hull.fx, sheetHollowGrow(spacing.getX(i)),
          );
        }, 0);
      }
      return NaN;
    };
    let worst = -Infinity;
    let opened = 0;
    for (const distance of [6, 13, 24, 52]) {
      for (const bearing of [0.1, 1.9, 3.6, 5.2]) {
        for (const heading of [0, 2.2, 4.3]) {
          const hull = {
            x: Math.cos(bearing) * distance, z: Math.sin(bearing) * distance,
            fx: Math.cos(heading), fz: Math.sin(heading),
          };
          for (let along = -22; along <= 12; along += 2.3) {
            for (let across = -9; across <= 9; across += 2.1) {
              const x = hull.x + hull.fx * along - hull.fz * across;
              const z = hull.z + hull.fz * along + hull.fx * across;
              // the most a ribbon triangle over this spot can be dug: its corners are within the ribbon's reach
              let over = hullHollowShare(along, across);
              for (const r of [0.4, 0.75, 1]) {
                for (let a = 0; a < 16; a++) {
                  const turn = (a / 16) * Math.PI * 2;
                  over = Math.max(over, hullHollowShare(
                    along + Math.cos(turn) * r * HULL_FLOOR.ribbonReachM,
                    across + Math.sin(turn) * r * HULL_FLOOR.ribbonReachM,
                  ));
                }
              }
              if (over <= 0) continue;
              opened++;
              const under = sheetShare(x, z, hull);
              expect(Number.isNaN(under)).toBe(false);
              worst = Math.max(worst, over - under);
            }
          }
        }
      }
    }
    expect(opened).toBeGreaterThan(5000);
    expect(worst).toBeLessThanOrEqual(1e-6);
  });

  it('grows the footprint without ever shrinking it', () => {
    for (let along = -30; along <= 20; along += 1.7) {
      for (let across = -14; across <= 14; across += 1.3) {
        expect(hullHollowShare(along, across, 6)).toBeGreaterThanOrEqual(hullHollowShare(along, across) - 1e-12);
      }
    }
    expect(hullHollowShare(0, 0, 6)).toBe(1);
    expect(hullHollowShare(0, 60, 6)).toBe(0);
  });
});

describe('skirts over a lower route', () => {
  const spline = new TrackSpline(getTrackLayout('synesthesia').branches);

  /** Skirt vertices of the main ribbon standing over another route's racing water by more than the tuck allows. */
  const covering = (ribbon: ReturnType<typeof buildRibbons>[number]): number => {
    const q = createTrackSample();
    const probe = createTrackSample();
    let count = 0;
    for (let v = 0; v < ribbon.position.length / 3; v++) {
      const s = ribbon.geo[v * 4]!;
      if (Math.abs(ribbon.geo[v * 4 + 1]!) <= spline.sampleAt(ribbon.branch, s, 0, q).halfWidth) continue;
      const x = ribbon.position[v * 3]!;
      const y = ribbon.position[v * 3 + 1]!;
      const z = ribbon.position[v * 3 + 2]!;
      // branch 3's first 200 m (the Third Eye's chord, level with the coaster), found the slow way
      for (let at = 2; at < 200; at += 2) {
        spline.sampleAt(3, at, 0, probe);
        const along = (x - probe.cx) * probe.tx + (z - probe.cz) * probe.tz;
        const u = (x - probe.cx) * probe.rx + (z - probe.cz) * probe.rz;
        if (Math.abs(along) > 1 || Math.abs(u) > probe.halfWidth - 0.5) continue;
        const over = y - (probe.cy + u * probe.bankTan);
        if (over > SKIRT_TUCK.over + 0.15 && over < SKIRT_TUCK.most - 0.5) count++;
        break;
      }
    }
    return count;
  };

  it('tucks the main channel\'s skirt under a lower route (the Third Eye) and moves nothing inside the main channel', () => {
    const [main] = buildRibbons(spline, { recordOwners: true });
    const before = Float32Array.from(main!.position);
    expect(covering(main!)).toBeGreaterThan(20); // the fault: drawn water over the water boats float on
    const q = createTrackSample();
    const moved = tuckSkirtsUnderRoutes(spline, main!, q);
    expect(moved).toBeGreaterThan(100);
    expect(covering(main!)).toBe(0);
    for (let v = 0; v < before.length / 3; v++) {
      const half = spline.sampleAt(0, main!.geo[v * 4]!, 0, q).halfWidth;
      if (Math.abs(main!.geo[v * 4 + 1]!) > half) {
        expect(main!.position[v * 3 + 1]!).toBeLessThanOrEqual(before[v * 3 + 1]!); // only ever downward
      } else {
        expect(main!.position[v * 3 + 1]!).toBe(before[v * 3 + 1]!);
      }
      expect(main!.position[v * 3]!).toBe(before[v * 3]!);
      expect(main!.position[v * 3 + 2]!).toBe(before[v * 3 + 2]!);
    }
    // a second pass finds nothing left to do, and a source without spline nodes is left alone
    expect(tuckSkirtsUnderRoutes(spline, main!, q)).toBe(0);
    expect(tuckSkirtsUnderRoutes({ sampleAt: spline.sampleAt.bind(spline) }, main!, q)).toBe(0);
  }, 60000);
});

describe('the lens guard', () => {
  /** A craft as BoatVisual builds one: a hull mesh round the origin, an exhaust plume astern, and its outline. */
  const craft = (x: number, y: number, z: number, hull = new THREE.BoxGeometry(2.6, 2.4, 8.4)): {
    root: THREE.Group; rim: THREE.Mesh;
  } => {
    const root = new THREE.Group();
    const paint = new THREE.Mesh(hull, new THREE.MeshBasicNodeMaterial());
    paint.name = 'valkyrie:paint';
    const plume = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.4, 4.4), new THREE.MeshBasicNodeMaterial());
    plume.name = 'valkyrie:plume';
    plume.position.z = 6.7;
    root.add(paint, plume);
    root.position.set(x, y, z);
    const rim = new THREE.Mesh();
    root.userData.rimMeshes = [rim];
    return { root, rim };
  };
  type Part = { update(dt: number, time: number, camera: THREE.Camera, world: null): void; dispose(): void };
  /** The lens is always at (0, 3, 12). */
  const setUp = (boats: { root: THREE.Group }[], trip: TripUniforms): { frame(): void; parts: Part[] } => {
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.4, 1000);
    camera.position.set(0, 3, 12);
    camera.updateMatrixWorld();
    const parts: Part[] = [];
    buildSynLensGuard({
      kit: {}, trip, spline: new TrackSpline(getTrackLayout('synesthesia').branches), boats: { list: boats },
      addDynamic: (part: Part) => parts.push(part),
    } as unknown as Parameters<typeof buildSynLensGuard>[0]);
    return { parts, frame: () => { for (const part of parts) part.update(DT, 1, camera, null); } };
  };
  const shown = (c: { root: THREE.Group; rim: THREE.Mesh }): boolean[] => [c.root.visible, c.rim.visible];
  const racing = { present: true, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -60 };
  const tall = Math.tan((75 * Math.PI) / 360);
  const REACH = 0.4 * Math.hypot(1, tall, tall * (16 / 9));

  it('knows how far from the lens the near plane can cut', () => {
    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.4, 1000);
    expect(nearPlaneReach(camera)).toBeCloseTo(REACH, 9);
    expect(REACH).toBeGreaterThan(0.4);
    expect(REACH).toBeLessThan(1);
  });

  it('keeps a craft that is part of the picture, however near, and never touches the followed boat', () => {
    const trip = new TripUniforms();
    Object.assign(trip.course.player, racing, { y: 3, z: 12 });
    const mine = craft(0, 3, 12); // even with the lens inside it
    const rival = craft(0, 0, 10); // right under the lens, as on the grid: 1.8 m clear of its hull
    const guard = setUp([mine, rival], trip);
    guard.frame();
    expect(shown(mine)).toEqual([true, true]);
    expect(shown(rival)).toEqual([true, true]);
    // alongside, just out of the near plane's reach: still the whole craft, outline and all
    rival.root.position.set(1.3 + REACH + LENS_GUARD.rimMarginM + 0.05, 3, 12);
    guard.frame();
    expect(shown(rival)).toEqual([true, true]);
    // the lens inside its exhaust plume is not inside its hull
    rival.root.position.set(0, 3, 12 - 6.7);
    guard.frame();
    expect(shown(rival)).toEqual([true, true]);
    for (const part of guard.parts) part.dispose();
  });

  it('drops only the outline while the near plane can reach the hull, and the craft only with the lens inside', async () => {
    const trip = new TripUniforms();
    Object.assign(trip.course.player, racing);
    const rival = craft(1.3 + 0.3, 3, 12); // 0.3 m off the lens: the near plane cuts its side
    const mine = craft(0, 0, 0);
    const guard = setUp([mine, rival], trip);
    guard.frame();
    expect(shown(rival)).toEqual([true, false]);
    await Promise.resolve();
    expect(shown(rival)).toEqual([true, true]); // back before anything else can see it
    rival.root.position.set(1.2, 3, 12); // the lens 0.1 m inside its side
    guard.frame();
    expect(shown(rival)).toEqual([false, false]);
    expect(shown(mine)).toEqual([true, true]);
    await Promise.resolve();
    expect(shown(rival)).toEqual([true, true]);
    // it has to get a little further clear than it came, so that it cannot flicker
    rival.root.position.set(1.3 + LENS_GUARD.stayM / 2, 3, 12);
    guard.frame();
    expect(rival.root.visible).toBe(false);
    await Promise.resolve();
    rival.root.position.set(1.3 + LENS_GUARD.stayM + 0.05, 3, 12);
    guard.frame();
    expect(shown(rival)).toEqual([true, false]);
    await Promise.resolve();
    rival.root.position.set(1.3 + LENS_GUARD.stayM / 2, 3, 12); // coming from outside, the same spot keeps it
    guard.frame();
    expect(rival.root.visible).toBe(true);
    for (const part of guard.parts) part.dispose();
  });

  it('keeps a craft whose surface the near plane cannot reach, even with the lens within its bounds', () => {
    const trip = new TripUniforms();
    Object.assign(trip.course.player, racing);
    // a craft so roomy that from its middle every surface is 3 m off: nothing is cut, so nothing is left out
    const rival = craft(0, 3, 12, new THREE.BoxGeometry(6, 6, 9));
    const guard = setUp([craft(0, 0, 0), rival], trip);
    guard.frame();
    expect(shown(rival)).toEqual([true, true]);
    for (const part of guard.parts) part.dispose();
  });

  it('leaves no craft out on the grid or countdown, and nothing at all behind a menu', async () => {
    const trip = new TripUniforms();
    Object.assign(trip.course.player, racing, { vz: -(LENS_GUARD.gridMps - 1) });
    const rival = craft(1.2, 3, 12); // the lens inside it
    const guard = setUp([craft(0, 0, 0), rival], trip);
    guard.frame();
    expect(rival.root.visible).toBe(true);
    expect(rival.rim.visible).toBe(false); // only the outline, which would otherwise flood the picture
    await Promise.resolve();
    trip.course.player.vz = -60;
    guard.frame();
    expect(rival.root.visible).toBe(false);
    await Promise.resolve();
    // with no followed boat to tell apart (a menu backdrop), nothing is left out
    trip.course.player.present = false;
    guard.frame();
    expect(shown(rival)).toEqual([true, true]);
    for (const part of guard.parts) part.dispose();
  });
});

describe('the course\'s thinner spray', () => {
  it('thins the neon spray material only, which no other course draws with', async () => {
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720 });
    const { Stage, TRIP_SPRAY_OPACITY, TRIP_SPRAY_SATURATION } = await import('../src/app/Stage');
    const mesh = (name: string): THREE.Mesh => {
      const material = new THREE.MeshBasicMaterial();
      material.name = name;
      return new THREE.Mesh(new THREE.BufferGeometry(), material);
    };
    const group = new THREE.Group();
    const shipped = mesh('vfx.spray');
    const neon = mesh('vfx.spray.neon');
    const other = mesh('vfx.sparks');
    group.add(shipped, neon, other);
    const stage = new Stage(null as never, { group } as never);
    (stage as unknown as { thinTripSpray(): void }).thinTripSpray();
    expect((neon.material as THREE.Material).opacity).toBe(TRIP_SPRAY_OPACITY);
    expect((shipped.material as THREE.Material).opacity).toBe(1);
    expect((other.material as THREE.Material).opacity).toBe(1);
    expect(TRIP_SPRAY_OPACITY).toBeLessThan(1);
    // the neon variant is only selected while the saturation is above zero, and it carries that name
    expect(TRIP_SPRAY_SATURATION).toBeGreaterThan(0);
    const source = readFileSync(new URL('../src/rendering/vfx/sprayMaterial.ts', import.meta.url), 'utf8');
    expect(source).toContain('\'vfx.spray.neon\'');
    vi.unstubAllGlobals();
  });
});

describe('RainbowWakes', () => {
  const drive = (wakes: RainbowWakes, boats: WakeBoat[], seconds: number, dt = DT): void => {
    for (let t = 0; t < seconds; t += dt) {
      for (const b of boats) b.position.z -= b.speed * dt;
      wakes.update(dt, boats);
    }
  };

  it('is one preallocated draw: the player long and bright, rivals a little shorter and dimmer', () => {
    const wakes = new RainbowWakes();
    const geometry = wakes.mesh.geometry;
    const array = geometry.getAttribute('position').array;
    expect(geometry.getAttribute('position').count).toBe(12 * 2 * WAKE_POINTS * 2);
    const boats = [wakeBoat(0, true), wakeBoat(1, false)];
    drive(wakes, boats, 2);
    expect(geometry.getAttribute('position').array).toBe(array);
    const player = wakes.trailState(0);
    const rival = wakes.trailState(1);
    expect(player.strength).toBeCloseTo(1, 6);
    expect(rival.strength).toBeCloseTo(player.strength * WAKE_RIVAL_STRENGTH, 6);
    expect(rival.length).toBeCloseTo(player.length * WAKE_RIVAL_LENGTH, 6);
    expect(drawnLength(wakes, 0)).toBeCloseTo(player.length, 1);
    expect(drawnLength(wakes, 1)).toBeCloseTo(rival.length, 1);
    expect(Array.from(array).every(Number.isFinite)).toBe(true);
    wakes.dispose();
  });

  it('stretches about 2.2x on Overdrive, eased, and still reaches that length at low frame rates', () => {
    expect(wakeLength(1, true, 0.5) / wakeLength(0, true, 0.5)).toBeCloseTo(WAKE_BOOST_STRETCH, 9);
    for (const dt of [1 / 144, 1 / 30]) {
      const wakes = new RainbowWakes();
      const boats = [wakeBoat(0, true)];
      drive(wakes, boats, 2, dt);
      const base = wakes.trailState(0).length;
      boats[0]!.overdrive = true;
      boats[0]!.speed = 100;
      wakes.update(dt, boats);
      expect(wakes.trailState(0).boost).toBeLessThanOrEqual(dt / BOOST_RAMP_S + 1e-9);
      drive(wakes, boats, 2, dt);
      expect(wakes.trailState(0).length / base).toBeCloseTo(WAKE_BOOST_STRETCH, 6);
      expect(drawnLength(wakes, 0)).toBeCloseTo(wakeLength(1, true, 1), 0);
      // the longest ribbon at full Trip Intensity still fits in the stored history
      for (let i = 0; i < 90; i++) {
        boats[0]!.position.z -= 100 * dt;
        wakes.update(dt, boats, null, 1);
      }
      expect(drawnLength(wakes, 0)).toBeCloseTo(wakeLength(1, true, 1), 0);
      wakes.dispose();
    }
  });

  it('drops its history on teleport, reset and a changed boat, and ignores a paused frame', () => {
    const wakes = new RainbowWakes();
    const boats = [wakeBoat(0, true)];
    drive(wakes, boats, 1);
    const points = wakes.trailState(0).points;
    expect(points).toBeGreaterThan(10);
    wakes.update(0, boats);
    expect(wakes.trailState(0).points).toBe(points);
    boats[0]!.position.set(500, 20, 500);
    wakes.update(DT, boats);
    expect(wakes.trailState(0).points).toBe(1);
    expect(drawnLength(wakes, 0)).toBe(0);
    drive(wakes, boats, 1);
    wakes.reset();
    expect(wakes.trailState(0)).toMatchObject({ points: 0, strength: 0, length: 0 });
    expect(Array.from(wakes.mesh.geometry.getAttribute('aWake').array).every((x) => x === 0)).toBe(true);
    drive(wakes, boats, 1);
    wakes.update(DT, []);
    expect(wakes.trailState(0).points).toBe(0);
    drive(wakes, boats, 1);
    wakes.update(DT, [wakeBoat(7, false)]);
    expect(wakes.trailState(0).points).toBe(1);
    wakes.dispose();
  });
});

// ───────────────────────────── shader graphs ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for the node builders (the plan's recipe). */
function stubRenderer(webgl: boolean): Any {
  const canvas = {
    style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {},
  };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

interface Built { vertex: string; fragment: string; problems: string[] }

function buildShaders(mesh: THREE.Mesh, renderer: Any, webgl: boolean): Built {
  const problems: string[] = [];
  const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
  const spies = [vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect)];
  try {
    const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
    const builder = new Builder(mesh, renderer);
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.PerspectiveCamera();
    builder.material = mesh.material;
    builder.fogNode = null;
    builder.environmentNode = null;
    builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
    renderer._currentRenderContext = builder.renderContext;
    builder.build();
    return { vertex: builder.vertexShader, fragment: builder.fragmentShader, problems };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

const count = (code: string, pattern: RegExp): number => (code.match(pattern) ?? []).length;
const bindings = (code: string) => ({
  uniformBuffers: count(code, /var<uniform>/g),
  textures: count(code, /var\s+\w+\s*:\s*texture_/g),
  samplers: count(code, /var\s+\w+\s*:\s*sampler/g),
});

function testMesh(material: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
}

describe('shader graphs build', () => {
  const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
  (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
  afterAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
  });

  const noise = createSkyNoiseTexture(32);

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: nebula (both fetch counts) and wakes', (_name, webgl) => {
    const renderer = stubRenderer(webgl);
    const trip = new TripUniforms();
    const fetches = [true, false].map((detail) => {
      const sky = new SkyNebula({ noise, trip, atmosphere: new AtmosphereUniforms(), detail });
      const out = buildShaders(sky.mesh, renderer, webgl);
      expect(out.problems).toEqual([]);
      expect(out.fragment.length).toBeGreaterThan(2000);
      sky.dispose();
      return count(out.fragment, webgl ? /\btexture\(\s*nodeU/g : /textureSample\w*\(/g);
    });
    expect(fetches[0]).toBeLessThanOrEqual(5);
    if (!webgl) expect(fetches).toEqual([4, 3]);
    const wakes = new RainbowWakes({ trip });
    const out = buildShaders(wakes.mesh, renderer, webgl);
    expect(out.problems).toEqual([]);
    expect(out.vertex).toContain('aWake');
    wakes.dispose();
  });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: the water style, ribbon and horizon', (_name, webgl) => {
    const water = new TripWaterUniforms({ trip: new TripUniforms(), zones: ZONES, blendM: 80, lapLength: LAP, swell: FIELD });
    water.update(12.5);
    const foam = createSkyNoiseTexture(16, 9);
    for (const horizon of [false, true]) {
      const material = new THREE.MeshBasicNodeMaterial();
      const varying = tripVarying();
      material.positionNode = Fn(() => {
        const aTrip = tripAttributeNode();
        varying.assign(aTrip);
        return (THREE as Any).TSL.positionLocal.add(vec3(0, tripVertexOffsetNode(water, aTrip, float(1)), 0));
      })() as Any;
      material.colorNode = Fn(() => {
        const world = (THREE as Any).TSL.positionWorld;
        const xz = world.xz.toVar();
        const footprint = float(0.05);
        const slope = tripSwellSlopeNode(water, varying, float(1))
          .add(tripDetailSlopeNode(water, xz, footprint));
        const N = vec3(slope.x.negate(), 1, slope.y.negate()).normalize().toVar();
        const V = vec3(0, 0.5, 0.8).normalize();
        const surface = tripSurfaceNode(water, {
          vTrip: varying, across: uv().x.mul(20), xz, footprint, N, V, L: vec3(0, 1, 0), NoV: float(0.6),
          environment: vec3(0.2, 0.2, 0.4), fresnel: float(0.1), refracted: vec3(0.02, 0.05, 0.08),
          sunLight: vec3(1, 1, 1), wakeFoam: float(0.3), foam, horizon,
        });
        return vec4(surface.color.mul(surface.foamTint).add(surface.emissive.mul(surface.gain)), 1);
      })() as Any;
      const mesh = testMesh(material);
      mesh.geometry.setAttribute('aTrip', new THREE.BufferAttribute(new Float32Array(4 * 4), 4));
      const out = buildShaders(mesh, stubRenderer(webgl), webgl);
      expect(out.problems).toEqual([]);
      expect(out.vertex).toContain('aTrip');
      if (!webgl) {
        expect(bindings(out.vertex).uniformBuffers).toBeLessThanOrEqual(2); // the object and render groups only
        expect(bindings(out.fragment).textures).toBe(0); // all of it is procedural
      }
    }
  });

  it('adds no uniform buffer to the real water vertex stage and stays within the fragment limits', async () => {
    const layout = getTrackLayout('solaris');
    const spline = new TrackSpline(layout.branches);
    const info = TRACK_BY_ID.solaris;
    const renderer = stubRenderer(false);
    const system: Any = createWaterSystem({
      renderer, quality: 'high', spline, field: new WaterField(spline, info.waves), optics: info.optics,
      environment: info.environment,
    });
    await system.init();
    const water = new TripWaterUniforms({
      trip: new TripUniforms(), zones: ZONES, blendM: 80, lapLength: spline.mainLength,
      swell: createBeatSwellField(spline.mainLength, [], { gain: 1, wavelength: 38.4 }),
    });
    const mesh = system.group.children.find((c: THREE.Object3D) => c.name === 'water.ribbon0') as THREE.Mesh;
    const base = buildShaders(mesh, renderer, false);

    const material = mesh.material as Any;
    const original = { positionNode: material.positionNode, colorNode: material.colorNode };
    const vertices = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute('aTrip', new THREE.BufferAttribute(new Float32Array(vertices * 4), 4));
    const varying = tripVarying();
    material.positionNode = Fn(() => {
      const aTrip = tripAttributeNode();
      varying.assign(aTrip);
      return (original.positionNode as Any).add(vec3(0, tripVertexOffsetNode(water, aTrip, float(1)), 0));
    })();
    const foam: THREE.Texture = system.textures.foam;
    material.colorNode = Fn(() => {
      const xz = (THREE as Any).TSL.positionWorld.xz.toVar();
      const slope = tripSwellSlopeNode(water, varying, float(1)).add(tripDetailSlopeNode(water, xz, float(0.05)));
      const N = vec3(slope.x.negate(), 1, slope.y.negate()).normalize().toVar();
      const surface = tripSurfaceNode(water, {
        vTrip: varying, across: vec2(xz).x, xz, footprint: float(0.05), N, V: vec3(0, 1, 0), L: vec3(0, 1, 0),
        NoV: float(0.7), environment: vec3(0.2), fresnel: float(0.1), refracted: vec3(0.03), sunLight: vec3(1),
        wakeFoam: float(0), foam, horizon: false,
      });
      return (original.colorNode as Any).add(vec4(surface.color.add(surface.emissive.mul(surface.gain)), 0));
    })();
    const trip = buildShaders(mesh, renderer, false);
    expect(trip.problems).toEqual(base.problems);
    const before = { vertex: bindings(base.vertex), fragment: bindings(base.fragment) };
    const after = { vertex: bindings(trip.vertex), fragment: bindings(trip.fragment) };
    expect(before.vertex.uniformBuffers).toBe(12);
    expect(after.vertex.uniformBuffers).toBe(12);
    expect(after.vertex.textures).toBe(before.vertex.textures);
    expect(after.fragment.uniformBuffers).toBeLessThanOrEqual(12);
    expect(after.fragment.textures).toBe(before.fragment.textures);
    expect(after.fragment.samplers).toBe(before.fragment.samplers);
    material.positionNode = original.positionNode;
    material.colorNode = original.colorNode;
    system.dispose();
  }, 60000);
});
