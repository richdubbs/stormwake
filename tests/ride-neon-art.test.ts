/**
 * The neon ART SET of the rebuilt Synesthesia Rapids (docs/tracks/synesthesia-ride-design.md, change 9; build part 11):
 * the waterfall, veil and mirror curtains, the iris gate, the panel / membrane / petal / mirror destructible skins, and the
 * petal and fallen-pipe ramps. Headless: it cannot see anything on screen.
 *
 * It checks what can be checked without a screen: that each piece is built from the layout alone, fills the physics volume
 * it dresses, is gone or moves exactly when the simulation says, never draws a screen overlay (every material depth-tests
 * and is world geometry), only ever adds light (curtains), obeys the flash rules (every pattern registered and safe, the
 * pulses once a beat at most) and that every new shader builds to WGSL and GLSL.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { BEAT_S, songBeatAt } from '../src/core/beatClock';
import {
  FLASH_ATTACK_S, LAMP_MAX_HZ, PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, beatSwellCurve, patternHz, patternIsSafe,
  registeredPatterns, rotationIsSafe,
} from '../src/core/flashSafety';
import type { DestructibleDef, GateDef, QualityPreset, RampDef, TrackLayout } from '../src/core/types';
import { gateIsOpenAt } from '../src/physics/world/gates';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../src/tracks/layouts/ride/landmarks';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import type { BuildContext, LightSource, SceneryModule } from '../src/tracks/scenery/kit/types';
import {
  GAMEPLAY_SLOTS, NEON_GAMEPLAY_BUILDERS, buildNeonCurtains, buildNeonDestructibles, buildNeonGameplayVisuals,
  buildNeonGates, buildNeonRamps,
} from '../src/tracks/scenery/dynamic/neon';
import {
  ART_PATTERNS, FALLS_COLUMN_M, MIRROR_FOOT_M, MIRROR_LATE_BEATS, TIE_DYE_LUMA, VEIL_FOOT_M, VEIL_STRAND_PITCH_M,
  curtainStyle, fallsColumns, lateSwellAt, lumaColour, veilIsGlass,
} from '../src/tracks/scenery/dynamic/neon/curtains';
import {
  DESTRUCTIBLE_SKINS, SHARDS_PER_PROP, destructibleSkin, type DestructibleSkin,
} from '../src/tracks/scenery/dynamic/neon/destructibles';
import {
  GATE_EASE_S, IRIS_BLADES, IRIS_EDGES, IRIS_HALF_ANGLE, IRIS_LAMPS, IRIS_SPIN_REV_PER_S, IRIS_TWIST, beatsToOpen, gateLead,
  gateOpenAt,
  irisAperture, irisBlade, irisPlan,
} from '../src/tracks/scenery/dynamic/neon/gates';
import { DECK_LANE_SHADE, EVENT_RAMP_PALETTES, EVENT_UNFURL_S, eventRampSkin } from '../src/tracks/scenery/dynamic/neon/ramps';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';
import { WATER_BODY } from '../src/water/TripWaterStyle';

// ───────────────────────────── harness ─────────────────────────────

function makeHarness(layout: TrackLayout, quality: QualityPreset = 'high') {
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = {
    ...rt.ctx,
    lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return src; } },
  };
  const camera = new THREE.PerspectiveCamera();
  return {
    ctx, layout, spline, lights, camera, root: rt.root, parts: rt.dynamics, mist: rt.mist, waterfalls: rt.waterfalls,
    build(...modules: SceneryModule[]): number {
      for (const m of modules) m(ctx);
      return rt.kit.flush(rt.root).triangles;
    },
    step(dt: number, time: number, world: WorldState | null = null): void {
      for (const p of rt.dynamics) p.update(dt, time, camera, world);
    },
    dispose(): void {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      rt.fx.dispose();
      materials.dispose();
    },
  };
}
type Harness = ReturnType<typeof makeHarness>;

const drawn = (h: Harness): THREE.Object3D[] =>
  h.root.children.filter((c) => (c as THREE.Mesh).isMesh || (c as THREE.Group).isGroup);

function worldFor(layout: TrackLayout): WorldState {
  return {
    time: 10, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as const, triggeredAt: -1, impactAt: -1 })),
  };
}

function byName<T extends THREE.Object3D>(h: Harness, name: string): T {
  const found = h.root.getObjectByName(name);
  if (!found) throw new Error(`no object ${name}`);
  return found as T;
}
const instanced = (h: Harness, name: string): THREE.InstancedMesh => byName<THREE.InstancedMesh>(h, name);

/** Number of times a signal changes direction. */
function reversals(samples: number[]): number {
  let dir = 0;
  let n = 0;
  for (let i = 1; i < samples.length; i++) {
    const d = samples[i]! - samples[i - 1]!;
    if (Math.abs(d) < 1e-7) continue;
    const now = Math.sign(d);
    if (dir !== 0 && now !== dir) n++;
    dir = now;
  }
  return n;
}

/** World-space triangles (9 numbers each) of a mesh, or of one instance of it. */
function triangles(mesh: THREE.Mesh, instance?: number): number[][] {
  mesh.updateWorldMatrix(true, false);
  const m = mesh.matrixWorld.clone();
  if (instance !== undefined) {
    const im = new THREE.Matrix4();
    (mesh as THREE.InstancedMesh).getMatrixAt(instance, im);
    m.multiply(im);
  }
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const count = g.index ? g.index.count : pos.count;
  const out: number[][] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const t: number[] = [];
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, g.index ? g.index.getX(i + k) : i + k).applyMatrix4(m);
      t.push(v.x, v.y, v.z);
    }
    out.push(t);
  }
  return out;
}

function topAt(tris: number[][], x: number, z: number): number {
  let best = -Infinity;
  for (const t of tris) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t as [number, number, number, number, number, number, number, number, number];
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-9) continue;
    const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
    const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
    best = Math.max(best, w0 * ay + w1 * by + w2 * cy);
  }
  return best;
}

function wedgeError(tris: number[][], def: RampDef, spline: TrackSpline): number {
  const pose = createRampPose(def, spline);
  let worst = 0;
  for (let i = 0; i < 9; i++) {
    for (let j = 0; j < 9; j++) {
      const along = (-0.49 + (0.98 * i) / 8) * def.length;
      const across = (-0.49 + (0.98 * j) / 8) * def.width;
      const x = pose.x + pose.fx * along + pose.rx * across;
      const z = pose.z + pose.fz * along + pose.rz * across;
      worst = Math.max(worst, Math.abs(topAt(tris, x, z) - rampSurfaceHeight(pose, x, z)));
    }
  }
  return worst;
}

// ───────────────────────────── a test course dressed with the art set ─────────────────────────────

const IRIS: GateDef = {
  id: 'iris', branch: 0, s: 300, u: 0, width: 18, height: 12, period: 6.4, openFraction: 0.5, phaseBeats: 8, style: 'iris',
};

/**
 * The stadium test course, with: one curtain of each style, the iris on the main, a hidden route (branch 1) with a doorway
 * in the main's right wall and a child route (branch 2) off it, a mirror route (3) and a lotus route (4), one smashable of
 * every skin, and the two event ramps.
 */
function artLayout(): TrackLayout {
  const base = createTestLayout();
  const ledge = base.branches[1]!;
  const route = (name: string, secret: NonNullable<TrackLayout['branches'][number]['secret']>, doorway?: { s0: number; s1: number; side: 1 | -1 }) => ({
    ...ledge, name, kind: 'alt' as const, secret, ...(doorway ? { doorway } : {}),
  });
  const branches = [
    base.branches[0]!,
    route('The Rabbit Hole', { id: 'rabbit-hole', name: 'The Rabbit Hole', petal: 0 }, { s0: 180, s1: 260, side: 1 }),
    route('The Pearl', { id: 'pearl', name: 'The Pearl', petal: 5, parent: 1 }),
    route('The Mirror World', { id: 'mirror-world', name: 'The Mirror World', petal: 6 }),
    route('The Lotus Crown', { id: 'lotus-crown', name: 'The Lotus Crown', petal: 8 }),
  ];
  const smash = (branch: number, s: number, u: number, kind: DestructibleDef['kind'] = 'barricade'): DestructibleDef =>
    ({ branch, s, u, width: 8, height: 4, depth: 3, kind });
  return {
    ...base,
    branches,
    curtains: [
      { branch: 0, s: 400, u: 0, width: 40, height: 26, style: 'veil' },
      { branch: 0, s: 520, u: -8, width: 18, height: 22, style: 'waterfall' },
      { branch: 0, s: 640, u: 6, width: 20, height: 24, style: 'mirror' },
      { branch: 0, s: 760, u: 0, width: 36, height: 30, style: 'jaws' },
    ],
    gates: [{ ...IRIS }],
    destructibles: [
      smash(0, 700, -20, 'scaffold'), // lattice
      smash(0, 220, 20), // panel: in the doorway window, on its side
      smash(1, 60, 0, 'masonry'), // the child's parent route: membrane
      smash(3, 60, 0), // mirror
      smash(4, 60, 0), // petal
    ],
    ramps: [
      { branch: 0, s: 1500, u: -6, width: 22, length: 24, height: 3.6, kind: 'reef', yawDeg: -8, catastrophe: 'the-bloom' },
      { branch: 0, s: 1200, u: 4, width: 20, length: 26, height: 3.8, kind: 'wood', yawDeg: -14, catastrophe: 'the-drop' },
    ],
    catastrophes: ['the-drop', 'the-bloom'].map((id) => ({ ...base.catastrophes[0]!, id, name: id })),
  };
}

// ───────────────────────────── the registered patterns ─────────────────────────────

describe('the art set repeats nothing that could flicker', () => {
  it('registers every pattern it draws, and is granted every contrast it asks for (the registry clamps what could flicker)', () => {
    // contrast asked for = contrast granted: a pattern the registry had to clamp would show here as a different number
    const asked: Record<string, number> = {
      'rideArt:fallsSeams': 0.09, 'rideArt:fallsStreaks': 0.09, 'rideArt:fallsUpStrip': 0.09, 'rideArt:irisBlades': 0.09,
      'rideArt:irisEdges': 0.7, 'rideArt:mirrorBars': 0.09, 'rideArt:mirrorBarTops': 0.8, 'rideArt:mirrorSheen': 0.5,
      'rideArt:veilBeads': 0.09,
    };
    const mine = registeredPatterns().filter((p) => p.name.startsWith('rideArt:'));
    expect(mine.map((p) => p.name).sort()).toEqual(Object.keys(asked).sort());
    for (const p of mine) {
      expect(p.contrast, p.name).toBe(asked[p.name]);
      expect(patternIsSafe(p), p.name).toBe(true);
      // bold only where it cannot flicker: slow (the sheen) or a thin emitter (the caps of the bars, the edges of the iris)
      if (p.contrast > PATTERN_MAX_CONTRAST) expect(p.area <= PATTERN_SMALL_AREA || patternHz(p) <= PATTERN_MAX_HZ, p.name).toBe(true);
    }
    // the sheets of light are all held to the flicker-free contrast
    for (const p of [ART_PATTERNS.veilBeads, ART_PATTERNS.fallsStreaks, ART_PATTERNS.fallsSeams, ART_PATTERNS.mirrorBars]) {
      expect(p.contrast).toBeLessThanOrEqual(PATTERN_MAX_CONTRAST);
    }
    expect(patternHz(ART_PATTERNS.mirrorSheen)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(ART_PATTERNS.mirrorBarTops.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    expect(IRIS_EDGES.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
  });

  it('is not counted with the `neon:` patterns of neonKit (a registry another test pins to its own table)', () => {
    expect(registeredPatterns().filter((p) => p.name.startsWith('neon:')).every((p) => !p.name.startsWith('rideArt:'))).toBe(true);
  });

  it('turns the iris slower than the rotation limit, and opens in the sim\'s own 0.35 s', () => {
    expect(rotationIsSafe(IRIS_BLADES, IRIS_SPIN_REV_PER_S)).toBe(true);
    expect(IRIS_BLADES * IRIS_SPIN_REV_PER_S).toBeLessThan(LAMP_MAX_HZ);
    expect(IRIS_TWIST / (Math.PI * 2) / GATE_EASE_S).toBeCloseTo(IRIS_SPIN_REV_PER_S, 12);
  });

  it('colours the tie-dye at one luminance, whatever the hue', () => {
    const luma = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    for (const hex of ['#00f0ff', '#ff12c8', '#ffc400', '#8a2bff', '#7dff1a']) {
      expect(luma(lumaColour(hex, TIE_DYE_LUMA))).toBeCloseTo(TIE_DYE_LUMA, 6);
    }
  });
});

// ───────────────────────────── curtains ─────────────────────────────

describe('neon curtains', () => {
  it('draws a curtain without a style as the whale jaws, and every style by its own name', () => {
    expect(curtainStyle({ branch: 0, s: 1, u: 0, width: 1, height: 1 })).toBe('jaws');
    for (const style of ['jaws', 'waterfall', 'veil', 'mirror'] as const) {
      expect(curtainStyle({ branch: 0, s: 1, u: 0, width: 1, height: 1, style })).toBe(style);
    }
  });

  it('builds one mesh per style used, no solid geometry in the channel, no ambience, no mist, nothing that hides the view', () => {
    const h = makeHarness(artLayout());
    const kitTriangles = h.build(buildNeonCurtains);
    expect(kitTriangles).toBeGreaterThan(300); // the jaws, as ever
    for (const style of ['waterfall', 'veil', 'mirror']) expect(h.root.getObjectByName(`curtain:${style}`)).toBeDefined();
    expect(h.waterfalls).toHaveLength(0);
    expect(h.mist).toHaveLength(0);
    for (const name of ['curtain:waterfall', 'curtain:veil', 'curtain:mirror']) {
      const mesh = byName<THREE.Mesh>(h, name);
      const m = mesh.material as THREE.MeshBasicNodeMaterial;
      expect(m.blending, name).toBe(THREE.AdditiveBlending); // can only add light
      expect(m.transparent && !m.depthWrite && m.depthTest, name).toBe(true); // world geometry, no overlay
      expect(mesh.parent, name).toBe(h.root);
      expect(mesh.geometry.boundingSphere!.radius, name).toBeGreaterThan(5);
    }
    h.dispose();
  });

  it('builds the three new styles with NO static geometry at all (nothing stands in a channel)', () => {
    const layout = artLayout();
    layout.curtains = layout.curtains.filter((c) => curtainStyle(c) !== 'jaws');
    const h = makeHarness(layout);
    expect(h.build(buildNeonCurtains)).toBe(0);
    expect(drawn(h).map((o) => o.name).sort()).toEqual(['curtain:mirror', 'curtain:veil', 'curtain:waterfall']);
    h.dispose();
  });

  it('hangs the veil strands from the curtain\'s height to 2.4 m over the water, in its plane, spread over its width', () => {
    const layout = artLayout();
    layout.curtains = [layout.curtains[0]!];
    const h = makeHarness(layout);
    h.build(buildNeonCurtains);
    const def = layout.curtains[0]!;
    const geo = byName<THREE.Mesh>(h, 'curtain:veil').geometry;
    const pos = geo.getAttribute('position');
    const a = geo.getAttribute('aVeil');
    const f = h.ctx.frame(def.branch, def.s, 0, 0);
    let tops = 0;
    let top = -Infinity;
    let foot = Infinity;
    let along = 0;
    let wide = 0;
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
      const dx = pos.getX(i) - f.x;
      const dz = pos.getZ(i) - f.z;
      along = Math.max(along, Math.abs(dx * -Math.sin(f.yaw) + dz * -Math.cos(f.yaw)));
      wide = Math.max(wide, Math.abs(dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)));
      if (a.getX(i) === 0) { tops++; top = Math.max(top, pos.getY(i) - f.y); }
      foot = Math.min(foot, pos.getY(i) - f.y);
    }
    expect(tops / 2).toBe(Math.max(5, Math.round(def.width / VEIL_STRAND_PITCH_M)));
    expect(top).toBeCloseTo(def.height, 1);
    expect(foot).toBeGreaterThanOrEqual(VEIL_FOOT_M - 0.01);
    expect(along).toBeLessThanOrEqual(2.2);
    expect(wide).toBeLessThanOrEqual(def.width / 2 + 1);
    expect(wide).toBeGreaterThan(def.width / 2 - 3);
    h.dispose();
  });

  it('paints the falls in columns, every one running down but ONE strip of two columns that runs up', () => {
    expect(fallsColumns(18)).toEqual({ count: 24, up: 14 });
    for (const width of [4, 10, 18, 40]) {
      const { count, up } = fallsColumns(width);
      expect(count).toBeGreaterThanOrEqual(6);
      expect(up + 1).toBeLessThan(count);
      expect(width / count).toBeLessThanOrEqual(FALLS_COLUMN_M * 1.8);
    }
    const layout = artLayout();
    layout.curtains = [layout.curtains[1]!];
    const h = makeHarness(layout);
    h.build(buildNeonCurtains);
    const geo = byName<THREE.Mesh>(h, 'curtain:waterfall').geometry;
    const a = geo.getAttribute('aFall');
    const upSeeds = new Set<number>();
    const allSeeds = new Set<number>();
    for (let i = 0; i < a.count; i++) {
      allSeeds.add(Math.round(a.getX(i) * 1e6));
      if (a.getZ(i) < 0) upSeeds.add(Math.round(a.getX(i) * 1e6));
      expect(Math.abs(a.getZ(i))).toBe(1);
      expect(a.getY(i)).toBeGreaterThanOrEqual(0);
      expect(a.getY(i)).toBeLessThanOrEqual(1);
    }
    expect(upSeeds.size).toBe(2);
    expect(allSeeds.size).toBe(fallsColumns(layout.curtains[0]!.width).count);
    h.dispose();
  });

  it('frames the mirror with four bands and a pane that starts 1 m over the water, and tells the two kinds apart', () => {
    const layout = artLayout();
    layout.curtains = [layout.curtains[2]!];
    const h = makeHarness(layout);
    h.build(buildNeonCurtains);
    const a = byName<THREE.Mesh>(h, 'curtain:mirror').geometry.getAttribute('aMir');
    let pane = 0;
    let frame = 0;
    for (let i = 0; i < a.count; i++) {
      if (a.getZ(i) === 1) frame++;
      else pane++;
    }
    expect(pane).toBe(5 * 11);
    expect(frame).toBe(16);
    const f = h.ctx.frame(0, layout.curtains[0]!.s, 0, 0);
    let low = Infinity;
    const pos = byName<THREE.Mesh>(h, 'curtain:mirror').geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) low = Math.min(low, pos.getY(i) - f.y);
    expect(low).toBeGreaterThanOrEqual(MIRROR_FOOT_M - 1.5); // the water banks; never under it by more than the lane's lean
    h.dispose();
  });

  it('swells the mirror\'s monoliths once a beat, half a beat late, and not at all under Reduce Flashing', () => {
    // the swell peaks half a beat after the song beat does
    for (let k = 0; k < 8; k++) {
      const t = 1 + k * BEAT_S;
      const beat = songBeatAt(t);
      expect(lateSwellAt(undefined, t, MIRROR_LATE_BEATS)).toBeCloseTo(beatSwellCurve(beat - 0.5), 12);
    }
    let peak = 0;
    let at = 0;
    for (let i = 0; i < 400; i++) {
      const t = 10 + i * 0.001;
      const v = lateSwellAt(undefined, t, MIRROR_LATE_BEATS);
      if (v > peak) { peak = v; at = songBeatAt(t); }
    }
    expect(peak).toBeCloseTo(1, 2);
    expect(Math.abs(((at % 1) + 1) % 1 - 0.5)).toBeLessThan(0.01); // the swell peaks on the off-beat
    const trip = (i: number, r: number) => ({ uIntensity: { value: i }, uReduce: { value: r } }) as unknown as BuildContext['trip'];
    expect(lateSwellAt(trip(1, 1), 10.3, MIRROR_LATE_BEATS)).toBe(0);
    expect(lateSwellAt(trip(0, 0), 10.3, MIRROR_LATE_BEATS)).toBe(0);
    expect(lateSwellAt(trip(0.5, 0), 10.2, MIRROR_LATE_BEATS)).toBeCloseTo(0.5 * lateSwellAt(undefined, 10.2, MIRROR_LATE_BEATS), 12);
    // once per beat: the swell of five seconds at 120 Hz turns round twice per beat at most
    const samples = Array.from({ length: 600 }, (_, i) => lateSwellAt(undefined, i / 120, MIRROR_LATE_BEATS));
    expect(reversals(samples)).toBeLessThanOrEqual(2 * LAMP_MAX_HZ * 5 + 1);
  });

  it('tells the tower\'s stained-glass veils from the corkscrew\'s jellyfish ones, by landmark', () => {
    const veil = (s: number) => ({ branch: 0, s, u: 0, width: 40, height: 26, style: 'veil' as const });
    expect(veilIsGlass(veil(RIDE_LANDMARKS.veilTowerA.s))).toBe(true);
    expect(veilIsGlass(veil(RIDE_LANDMARKS.veilTowerB.s))).toBe(true);
    expect(veilIsGlass(veil(RIDE_LANDMARKS.veilJellyA.s))).toBe(false);
    expect(veilIsGlass(veil(RIDE_LANDMARKS.veilJellyB.s))).toBe(false);
  });
});

// ───────────────────────────── the iris ─────────────────────────────

describe('the iris gate', () => {
  it('keeps the schedule of the simulation, song-locked or by list index, at every tick of 12 s', () => {
    for (const def of [IRIS, { ...IRIS, phaseBeats: undefined, period: 14, openFraction: 0.6 }, { ...IRIS, phaseBeats: 3.5, period: 9.6, openFraction: 0.35 }]) {
      for (const index of [0, 1, 3]) {
        for (let tick = 0; tick < 1440; tick++) {
          const t = tick / 120;
          expect(gateOpenAt(def, index, t), `${def.period} ${def.phaseBeats} i${index} t${t}`)
            .toBe(gateIsOpenAt(def.period, def.openFraction, index, t, def.phaseBeats));
        }
      }
    }
  });

  it('lights the count-in lamps one per beat: 4 beats out is 1 lamp, 1 beat out is 4, open or far is none/all', () => {
    const lead = gateLead(IRIS);
    // find the first moment the window opens, at tick precision
    let opens = 0;
    for (let tick = 1; tick < 2000; tick++) {
      if (!gateOpenAt(IRIS, 0, (tick - 1) / 120 + lead) && gateOpenAt(IRIS, 0, tick / 120 + lead)) { opens = tick / 120; break; }
    }
    expect(opens).toBeGreaterThan(0);
    for (let b = 1; b <= IRIS_LAMPS; b++) {
      // b beats (less a hair) before the window opens
      expect(beatsToOpen(IRIS, 0, opens - b * BEAT_S + 0.02)).toBe(b);
    }
    expect(beatsToOpen(IRIS, 0, opens - 5.2 * BEAT_S)).toBe(0); // further out than four beats
    expect(beatsToOpen(IRIS, 0, opens + 0.3)).toBe(0); // open
  });

  it('covers the whole opening when closed and clears its corners when open', () => {
    for (const def of [IRIS, { ...IRIS, width: 12, height: 8 }, { ...IRIS, width: 24, height: 10 }]) {
      const plan = irisPlan(def);
      const inside = (px: number, py: number, open: number): boolean => {
        const { k, twist } = irisBlade(plan, open);
        for (let i = 0; i < IRIS_BLADES; i++) {
          const theta = (i / IRIS_BLADES) * Math.PI * 2 + twist;
          const inner = plan.length * (1 - k);
          const dx = px - Math.cos(theta) * inner;
          const dy = py - plan.cy - Math.sin(theta) * inner;
          // into the blade's own frame, then undo the shortening
          const lx = (dx * Math.cos(theta) + dy * Math.sin(theta)) / k;
          const ly = -dx * Math.sin(theta) + dy * Math.cos(theta);
          if (lx < 0 || lx > plan.length || Math.hypot(lx, ly) > plan.length) continue;
          if (Math.abs(Math.atan2(ly, lx)) <= IRIS_HALF_ANGLE) return true;
        }
        return false;
      };
      let covered = 0;
      let clear = 0;
      let n = 0;
      for (let ix = 0; ix <= 12; ix++) {
        for (let iy = 0; iy <= 8; iy++) {
          const x = -def.width / 2 + (def.width * ix) / 12;
          const y = (def.height * iy) / 8;
          n++;
          if (inside(x, y, 0)) covered++;
          if (!inside(x, y, 1)) clear++;
        }
      }
      expect(covered, `${def.width}x${def.height} closed`).toBe(n);
      expect(clear, `${def.width}x${def.height} open`).toBe(n);
      expect(irisAperture(plan, 0)).toBe(0);
      expect(irisAperture(plan, 1)).toBeGreaterThanOrEqual(plan.corner + 0.25);
      // a boat is let through from openness 0.5: the aperture is then nearly its whole size
      expect(irisAperture(plan, 0.5)).toBeGreaterThanOrEqual(plan.corner * 0.85);
    }
  });

  function gateHarness(): Harness {
    const layout = artLayout();
    const h = makeHarness(layout);
    h.build(buildNeonGates);
    return h;
  }
  /** Distance of each blade's inner tip from the centre of the eye. */
  function apertureOf(h: Harness): number[] {
    const blades = instanced(h, 'gate:iris:0');
    const plan = irisPlan(h.layout.gates[0]!);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    return Array.from({ length: IRIS_BLADES }, (_, i) => {
      blades.getMatrixAt(i, m);
      p.set(0, 0, 0).applyMatrix4(m);
      return Math.hypot(p.x, p.y - plan.cy);
    });
  }

  it('is one instanced mesh of blades, four lamps and one light per gate, drawn in the world', () => {
    const h = gateHarness();
    expect(instanced(h, 'gate:iris:0').count).toBe(IRIS_BLADES);
    expect(instanced(h, 'gate:irisLamps:0').count).toBe(IRIS_LAMPS);
    expect(drawn(h).filter((o) => (o as THREE.Mesh).isMesh && !o.name.startsWith('kit:'))).toHaveLength(2);
    expect(h.lights).toHaveLength(1);
    const m = instanced(h, 'gate:iris:0').material as THREE.MeshBasicNodeMaterial;
    expect(m.depthTest).toBe(true);
    expect(m.transparent).toBe(true);
    h.dispose();
    expect(drawn(h)).toHaveLength(0);
  });

  it('follows world.gateOpen exactly: closed apexes at the centre, open ones out at the aperture', () => {
    const h = gateHarness();
    const plan = irisPlan(IRIS);
    const world = worldFor(h.layout);
    world.gateOpen[0] = 0;
    h.step(1 / 60, 1, world);
    for (const d of apertureOf(h)) expect(d).toBeCloseTo(0, 6);
    for (const open of [0.25, 0.5, 0.75, 1]) {
      world.gateOpen[0] = open;
      h.step(1 / 60, 1.1, world);
      for (const d of apertureOf(h)) expect(d).toBeCloseTo(irisAperture(plan, open), 4);
    }
    h.dispose();
  });

  it('builds the course\'s own iris drawn back before its first update, and never moves it on a menu backdrop', () => {
    const h = makeHarness(createSynesthesiaLayout());
    h.build(buildNeonGameplayVisuals);
    const open = irisAperture(irisPlan(h.layout.gates[0]!), 1);
    const drawnBack = (): void => { for (const d of apertureOf(h)) expect(d).toBeCloseTo(open, 4); };
    drawnBack();
    for (let i = 0; i < 400; i++) {
      h.step(1 / 30, i / 30, null);
      drawnBack();
    }
    h.dispose();
  });

  it('on a menu backdrop opens and shuts on the same schedule, eased, with no jump', () => {
    const h = gateHarness();
    const dt = 1 / 60;
    const trace: number[] = [];
    let sawOpen = false;
    let sawShut = false;
    for (let i = 0; i < 60 * 14; i++) {
      h.step(dt, 20 + i * dt, null);
      const d = apertureOf(h)[0]!;
      trace.push(d);
      if (d > irisPlan(IRIS).corner) sawOpen = true;
      if (sawOpen && d < 0.01) sawShut = true;
    }
    expect(sawOpen && sawShut).toBe(true);
    const aperture = irisAperture(irisPlan(IRIS), 1);
    // the sim's own ease is 0.35 s and most of the aperture opens in the first half of it: a frame at 60 Hz moves a fifth at most
    for (let i = 1; i < trace.length; i++) expect(Math.abs(trace[i]! - trace[i - 1]!)).toBeLessThan(aperture * 0.2);
    h.dispose();
  });

  it('warms its blades smoothly before it opens and lights its lamps one by one: nothing flashes', () => {
    const h = gateHarness();
    const def = h.layout.gates[0]!;
    const blades = instanced(h, 'gate:iris:0');
    const lamps = instanced(h, 'gate:irisLamps:0');
    const world = worldFor(h.layout);
    let level = 0;
    const dt = 1 / 120;
    const warm: number[] = [];
    const lit: number[] = [];
    const wanted: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < 120 * 13; i++) {
      const t = 20 + i * dt;
      // the sim's own easing
      const target = gateOpenAt(def, 0, t + gateLead(def)) ? 1 : 0;
      level += Math.max(-dt / GATE_EASE_S, Math.min(dt / GATE_EASE_S, target - level));
      world.gateOpen[0] = level * level * (3 - 2 * level);
      h.step(dt, t, world);
      blades.getColorAt(0, c);
      warm.push(c.g - c.r);
      let n = 0;
      for (let k = 0; k < IRIS_LAMPS; k++) {
        lamps.getColorAt(k, c);
        if (Math.max(c.r, c.g, c.b) > 1) n++;
      }
      lit.push(n);
      const b = world.gateOpen[0]! > 0.5 ? 0 : beatsToOpen(def, 0, t);
      wanted.push(world.gateOpen[0]! > 0.5 ? IRIS_LAMPS : b === 0 ? 0 : IRIS_LAMPS + 1 - b);
    }
    // two windows in 13 s (6.4 s period): the blades' warmth rises and falls twice, each way once
    expect(reversals(warm)).toBeLessThanOrEqual(4);
    expect(Math.max(...warm)).toBeGreaterThan(Math.min(...warm));
    // the lamps agree with the schedule, except for the 0.2 s a lamp takes to rise or fall
    let off = 0;
    for (let i = 0; i < lit.length; i++) {
      const near = [...Array(30).keys()].some((k) => wanted[Math.max(0, i - k)] !== wanted[i]);
      if (!near && lit[i] !== wanted[i]) off++;
    }
    expect(off).toBe(0);
    expect(new Set(lit).size).toBeGreaterThanOrEqual(4);
    // each lamp comes on in FLASH_ATTACK_S or more, never faster
    expect(FLASH_ATTACK_S).toBeGreaterThanOrEqual(0.11);
    h.dispose();
  });

  it('lights the eye at most once a beat', () => {
    const h = gateHarness();
    const world = worldFor(h.layout);
    const light = h.lights[0]!;
    const trace: number[] = [];
    let level = 0;
    for (let i = 0; i < 600; i++) {
      const t = 3 + i / 120;
      level += Math.max(-1 / 120 / GATE_EASE_S, Math.min(1 / 120 / GATE_EASE_S, (gateOpenAt(IRIS, 0, t) ? 1 : 0) - level));
      world.gateOpen[0] = level;
      h.step(1 / 120, t, world);
      trace.push(light.pulse!(t));
    }
    expect(reversals(trace)).toBeLessThanOrEqual(2 * LAMP_MAX_HZ * 5 + 1);
    expect(Math.max(...trace)).toBeGreaterThan(Math.min(...trace));
    h.dispose();
  });
});

// ───────────────────────────── destructible skins ─────────────────────────────

describe('neon destructible skins', () => {
  it('picks a skin from the layout alone', () => {
    const layout = artLayout();
    const skins = layout.destructibles.map((d) => destructibleSkin(layout, d));
    expect(skins).toEqual(['lattice', 'panel', 'membrane', 'mirror', 'petal']);
    // a smashable on the other side of the doorway's wall, or outside its window, is a lattice like any other
    expect(destructibleSkin(layout, { branch: 0, s: 220, u: -20, width: 8, height: 4, depth: 3, kind: 'barricade' })).toBe('lattice');
    expect(destructibleSkin(layout, { branch: 0, s: 400, u: 20, width: 8, height: 4, depth: 3, kind: 'barricade' })).toBe('lattice');
    // the same heart-chamber rule on a route that HAS a child (the pearl hangs off it)
    expect(destructibleSkin(layout, { branch: 1, s: 30, u: 0, width: 8, height: 4, depth: 3, kind: 'masonry' })).toBe('membrane');
  });

  it('knows the ride\'s own places only on the ride (a layout that is not the ride gets lattices)', () => {
    const real = createSynesthesiaLayout();
    const at = (s: number): DestructibleDef => ({ branch: 0, s, u: -10, width: 6, height: 4.5, depth: 3, kind: 'barricade' });
    const lotus = RIDE_RIDES.find((r) => r.id === 'lotusLift')!;
    const tower = RIDE_RIDES.find((r) => r.id === 'bellTower')!;
    const rose = RIDE_RIDES.find((r) => r.id === 'roseWindow')!;
    expect(destructibleSkin(real, at((lotus.s0 + lotus.s1) / 2 + 60))).toBe('petal');
    expect(destructibleSkin(real, at((tower.s0 + tower.s1) / 2))).toBe('mirror');
    expect(destructibleSkin(real, at((rose.s0 + rose.s1) / 2))).toBe('mirror');
    expect(destructibleSkin(real, at(1380))).toBe('lattice');
    expect(destructibleSkin({ ...real, id: 'solaris' }, at((tower.s0 + tower.s1) / 2))).toBe('lattice');
  });

  it('draws one body mesh per skin used and one debris mesh, each filling its box, none moving by itself', () => {
    const h = makeHarness(artLayout());
    h.build(buildNeonDestructibles);
    const used = new Set(h.layout.destructibles.map((d) => destructibleSkin(h.layout, d)));
    expect(used.size).toBe(DESTRUCTIBLE_SKINS.length);
    expect(drawn(h)).toHaveLength(DESTRUCTIBLE_SKINS.length + 1);
    const counts = new Map<DestructibleSkin, number>();
    h.layout.destructibles.forEach((def) => {
      const skin = destructibleSkin(h.layout, def);
      const name = skin === 'lattice' ? 'destructible:neon:body' : `destructible:neon:body:${skin}`;
      const mesh = instanced(h, name);
      const k = counts.get(skin) ?? 0;
      counts.set(skin, k + 1);
      const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      let top = -Infinity;
      let half = 0;
      let low = Infinity;
      for (const t of triangles(mesh, k)) {
        for (let q = 0; q < 9; q += 3) {
          top = Math.max(top, t[q + 1]! - f.y);
          low = Math.min(low, t[q + 1]! - f.y);
          half = Math.max(half, Math.abs((t[q]! - f.x) * f.rx + (t[q + 2]! - f.z) * f.rz));
        }
      }
      expect(top, `${skin} top`).toBeCloseTo(def.height, 2);
      expect(half * 2, `${skin} width`).toBeGreaterThan(def.width * 0.95);
      expect(half * 2, `${skin} width`).toBeLessThanOrEqual(def.width * 1.001);
      // only the lattice's two floats dip under the water (as they always did)
      expect(low, `${skin} stays out of the water`).toBeGreaterThanOrEqual(skin === 'lattice' ? -0.16 * def.height : -1e-6);
    });
    // nothing moves by itself: a skin's matrices are the same at any time (rafts excepted: there are none here)
    const m = new THREE.Matrix4();
    const before = DESTRUCTIBLE_SKINS.map((skin) => {
      const mesh = instanced(h, skin === 'lattice' ? 'destructible:neon:body' : `destructible:neon:body:${skin}`);
      mesh.getMatrixAt(0, m);
      return m.toArray();
    });
    for (let i = 0; i < 100; i++) h.step(0.02, 5 + i * 0.02, worldFor(h.layout));
    const after = DESTRUCTIBLE_SKINS.map((skin) => {
      const mesh = instanced(h, skin === 'lattice' ? 'destructible:neon:body' : `destructible:neon:body:${skin}`);
      mesh.getMatrixAt(0, m);
      return m.toArray();
    });
    expect(after).toEqual(before);
    h.dispose();
    expect(drawn(h)).toHaveLength(0);
  });

  it('breaks one smashable at a time, in its own mesh, and hides a mesh only when all of its own are gone', () => {
    const h = makeHarness(artLayout());
    h.build(buildNeonDestructibles);
    const world = worldFor(h.layout);
    const m = new THREE.Matrix4();
    const debris = instanced(h, 'destructible:neon:debris');
    expect(debris.instanceMatrix.count / h.layout.destructibles.length).toBe(SHARDS_PER_PROP);
    world.destroyed[1] = 1; // the panel
    h.step(0.02, 1, world);
    const panel = instanced(h, 'destructible:neon:body:panel');
    panel.getMatrixAt(0, m);
    expect(m.determinant()).toBe(0);
    expect(panel.visible).toBe(false); // it was the only one
    expect(instanced(h, 'destructible:neon:body').visible).toBe(true);
    expect(instanced(h, 'destructible:neon:body:membrane').visible).toBe(true);
    expect(debris.count).toBe(SHARDS_PER_PROP);
    // a pearl that is still whole keeps its matrix
    instanced(h, 'destructible:neon:body:membrane').getMatrixAt(0, m);
    expect(Math.abs(m.determinant())).toBeGreaterThan(0.5);
    // the sim brings it back (a new race): shown again
    world.destroyed[1] = 0;
    h.step(0.02, 2, world);
    expect(panel.visible).toBe(true);
    panel.getMatrixAt(0, m);
    expect(Math.abs(m.determinant())).toBeGreaterThan(0.5);
    expect(debris.count).toBe(0);
    h.dispose();
  });

  it('keeps two draw calls for a layout of plain lattices, and lets rafts ride the water', () => {
    const layout = artLayout();
    layout.destructibles = [
      { branch: 0, s: 700, u: -20, width: 8, height: 4, depth: 3, kind: 'scaffold' },
      { branch: 0, s: 800, u: 0, width: 8, height: 1.4, depth: 6, kind: 'raft' },
    ];
    const h = makeHarness(layout);
    h.build(buildNeonDestructibles);
    expect(drawn(h)).toHaveLength(2);
    h.step(0.02, 1, worldFor(layout));
    h.dispose();
  });
});

// ───────────────────────────── event ramps ─────────────────────────────

describe('the petal and the fallen-pipe ramps', () => {
  it('chooses the art from the catastrophe that stands the ramp up', () => {
    const layout = artLayout();
    const [petal, pipe] = layout.ramps;
    expect(eventRampSkin(layout, petal!)).toBe('petal');
    expect(eventRampSkin(layout, pipe!)).toBe('pipe');
    expect(eventRampSkin(layout, { ...petal!, catastrophe: undefined })).toBeNull();
    expect(eventRampSkin(layout, { ...petal!, catastrophe: 'test-barge' })).toBeNull();
  });

  function rampHarness(): Harness {
    const h = makeHarness(artLayout());
    h.build(buildNeonRamps);
    return h;
  }
  const phaseOf = (world: WorldState, id: string, phase: 0 | 1 | 2): void => {
    world.catastrophes.find((c) => c.id === id)!.phase = phase;
  };

  it('stays hidden until the catastrophe has landed, then shows its deck at once and grows its trim over EVENT_UNFURL_S', () => {
    const h = rampHarness();
    const world = worldFor(h.layout);
    const groups = h.root.children.filter((c) => (c as THREE.Group).isGroup && c.name.startsWith('ramp:'));
    expect(groups.map((g) => g.name).sort()).toEqual(['ramp:0:petal', 'ramp:1:pipe']);
    h.step(0.02, 1, world);
    for (const g of groups) expect(g.visible).toBe(false);
    phaseOf(world, 'the-bloom', 1);
    h.step(0.02, 2, world);
    expect(groups.some((g) => g.visible)).toBe(false); // armed, not landed
    phaseOf(world, 'the-bloom', 2);
    phaseOf(world, 'the-drop', 2);
    const sizes: number[] = [];
    const petal = byName<THREE.Group>(h, 'ramp:0:petal');
    const trim = byName<THREE.Mesh>(h, 'ramp:0:petal:trim');
    for (let i = 0; i <= 120; i++) {
      h.step(0.02, 10 + i * 0.02, world);
      if (i === 0) {
        expect(petal.visible).toBe(true);
        expect(byName<THREE.Group>(h, 'ramp:1:pipe').visible).toBe(true);
      }
      sizes.push(trim.scale.y);
    }
    expect(sizes[0]).toBeLessThan(0.1);
    expect(sizes[sizes.length - 1]).toBeCloseTo(1, 6);
    expect(Math.max(...sizes)).toBeLessThan(1.2); // a little past full, no more
    expect(reversals(sizes)).toBeLessThanOrEqual(2); // grows, settles back once
    // grown by EVENT_UNFURL_S
    expect(sizes[Math.ceil(EVENT_UNFURL_S / 0.02)]).toBeCloseTo(1, 6);
    // landing again (a new race) unfurls again
    phaseOf(world, 'the-bloom', 0);
    h.step(0.02, 20, world);
    expect(petal.visible).toBe(false);
    phaseOf(world, 'the-bloom', 2);
    h.step(0.02, 30, world);
    expect(trim.scale.y).toBeLessThan(0.1);
    h.dispose();
    expect(h.root.children.filter((c) => c.name.startsWith('ramp:'))).toHaveLength(0);
  });

  it('lies its deck on the physics wedge within 5 cm, and keeps every trim outside the footprint', () => {
    const h = rampHarness();
    for (const [i, def] of h.layout.ramps.entries()) {
      const skin = eventRampSkin(h.layout, def)!;
      const group = byName<THREE.Group>(h, `ramp:${i}:${skin}`);
      group.updateMatrixWorld(true);
      const tris: number[][] = [];
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) tris.push(...triangles(o as THREE.Mesh)); });
      expect(wedgeError(tris, def, h.spline), `${skin} deck`).toBeLessThanOrEqual(0.05);
      // nothing at all stands over the footprint: the deck and the beam behind the lip are all there is
      const pose = createRampPose(def, h.spline);
      const trim = byName<THREE.Mesh>(h, `ramp:${i}:${skin}:trim`);
      for (const t of triangles(trim)) {
        for (let q = 0; q < 9; q += 3) {
          const across = (t[q]! - pose.x) * pose.rx + (t[q + 2]! - pose.z) * pose.rz;
          expect(Math.abs(across), `${skin} trim`).toBeGreaterThanOrEqual(def.width / 2 - 1e-6);
        }
      }
    }
    h.dispose();
  });

  it('paints every deck lane clearly lighter than the darkest water, so that it reads as a surface', () => {
    const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const floor = Math.min(...WATER_BODY.map((c) => luma(c))) * 1.5;
    for (const [skin, p] of Object.entries(EVENT_RAMP_PALETTES)) {
      expect(luma(p.approach) * DECK_LANE_SHADE, `${skin} approach`).toBeGreaterThan(floor);
      expect(luma(p.lip) * DECK_LANE_SHADE, `${skin} lip`).toBeGreaterThan(floor);
    }
  });

  it('draws a plain catastrophe ramp as before (the generic neon wedge, a group of its own)', () => {
    const layout = artLayout();
    layout.ramps = [{ ...layout.ramps[0]!, catastrophe: 'test-barge' }];
    layout.catastrophes = [{ ...layout.catastrophes[0]!, id: 'test-barge' }];
    const h = makeHarness(layout);
    h.build(buildNeonRamps);
    expect(h.root.getObjectByName('ramp:0:petal')).toBeUndefined();
    expect(h.root.getObjectByName('ramp:0:reef')).toBeDefined();
    h.dispose();
  });
});

// ───────────────────────────── the table, the ride, the shaders ─────────────────────────────

describe('the neon table', () => {
  it('has one builder per slot, and the gates slot is the iris', () => {
    expect(Object.keys(NEON_GAMEPLAY_BUILDERS).sort()).toEqual([...GAMEPLAY_SLOTS].sort());
    expect(NEON_GAMEPLAY_BUILDERS.gates).toBe(buildNeonGates);
  });
});

describe('the whole art set on the real ride', () => {
  const layout = createSynesthesiaLayout();

  it('builds, runs through both catastrophes and both laps of the iris, and disposes', () => {
    const h = makeHarness(layout, 'ultra');
    h.build(buildNeonGameplayVisuals);
    const styles = new Set(layout.curtains.map(curtainStyle));
    for (const s of styles) if (s !== 'jaws') expect(h.root.getObjectByName(`curtain:${s}`), s).toBeDefined();
    expect(h.root.getObjectByName('gate:iris:0')).toBeDefined();
    for (const skin of new Set(layout.destructibles.map((d) => destructibleSkin(layout, d)))) {
      expect(h.root.getObjectByName(skin === 'lattice' ? 'destructible:neon:body' : `destructible:neon:body:${skin}`), skin).toBeDefined();
    }
    const world = worldFor(layout);
    for (let i = 0; i < 240; i++) {
      for (const c of world.catastrophes) c.phase = i > 120 ? 2 : 0;
      world.gateOpen[0] = (i % 80) / 80;
      world.destroyed[i % layout.destructibles.length] = i > 100 ? 1 : 0;
      h.step(1 / 60, 5 + i / 60, i % 7 === 0 ? null : world);
    }
    for (const r of layout.ramps) {
      const skin = eventRampSkin(layout, r);
      if (skin) expect(byName<THREE.Group>(h, `ramp:${layout.ramps.indexOf(r)}:${skin}`).visible).toBe(true);
    }
    // the pieces that stand in the world, never on the screen
    const bad: string[] = [];
    h.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && (o as THREE.Mesh).isMesh && !m.depthTest) bad.push(o.name);
    });
    expect(bad).toEqual([]);
    h.dispose();
  });

  it('puts its iris, its falls and its pane where the layout says', () => {
    const h = makeHarness(layout);
    h.build(buildNeonGameplayVisuals);
    const gate = layout.gates[0]!;
    const f = h.ctx.frame(gate.branch, gate.s, gate.u, gate.h ?? 0);
    const blades = instanced(h, 'gate:iris:0');
    expect(blades.position.x).toBeCloseTo(f.x, 6);
    expect(blades.position.y).toBeCloseTo(f.y, 6);
    expect(blades.position.z).toBeCloseTo(f.z, 6);
    expect(blades.rotation.y).toBeCloseTo(f.yaw, 6);
    h.dispose();
  });

  it('builds every shader of the art set to WGSL and GLSL', () => {
    const h = makeHarness(layout, 'high');
    h.build(buildNeonGameplayVisuals);
    const seen = new Map<string, THREE.Mesh>();
    h.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const name = (mesh.material as THREE.Material | undefined)?.name;
      if (mesh.isMesh && name && (name.startsWith('ride:') || name === 'neon:wedge' || name === 'neon:solid') && !seen.has(name)) seen.set(name, mesh);
    });
    expect([...seen.keys()].sort()).toEqual(
      ['neon:solid', 'neon:wedge', 'ride:falls', 'ride:iris', 'ride:irisLamps', 'ride:mirror', 'ride:veil'],
    );
    const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
    try {
      for (const webgl of [false, true]) {
        const renderer = stubRenderer(webgl);
        for (const [name, mesh] of seen) {
          const problems: string[] = [];
          const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
          const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
          let vertex = '';
          let fragment = '';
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
            vertex = builder.vertexShader;
            fragment = builder.fragmentShader;
            if (!webgl) expect((vertex.match(/var<uniform>/g) ?? []).length, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
          } finally {
            for (const spy of spies) spy.mockRestore();
          }
          expect(problems, `${webgl ? 'GLSL' : 'WGSL'} ${name}`).toEqual([]);
          expect(vertex.length, name).toBeGreaterThan(200);
          expect(fragment.length, name).toBeGreaterThan(100);
          // no audio band reaches the picture
          expect(`${vertex}${fragment}`, name).not.toMatch(/uBeatImpulse/);
        }
      }
    } finally {
      (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
      h.dispose();
    }
  }, 120_000);
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for three's node builders (as tests/synesthesia-scenery does). */
function stubRenderer(webgl: boolean): Any {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {} };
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
