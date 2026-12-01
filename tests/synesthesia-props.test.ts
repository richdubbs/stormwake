/**
 * Headless tests for the NEON gameplay-object theme (src/tracks/scenery/dynamic/neon): the beat ramps and static wedges
 * match physics, solid props fill their physics volumes, nothing hangs low over any channel, and the one rule the props
 * can be checked for: they pulse hard and smoothly, and never strobe (pulse rates, attack times, patterns, no flicker).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { beatRampHeight, rampStepCount, TICKS_PER_PHRASE } from '../src/core/beatClock';
import {
  FLASH_ATTACK_S, LAMP_MAX_HZ, STROBE_MAX_HZ, patternIsSafe, redRatio, registeredPatterns,
} from '../src/core/flashSafety';
import type { WorldState } from '../src/core/contracts';
import type { QualityPreset, RampDef, TrackLayout } from '../src/core/types';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { createTestLayout } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import type { BuildContext, LightSource, SceneryModule } from '../src/tracks/scenery/kit/types';
import {
  buildNeonBoosters, buildNeonCheckpoints, buildNeonCurtains, buildNeonDestructibles, buildNeonGameplayVisuals,
  buildNeonHazards, buildNeonObstacles, buildNeonPickups, buildNeonRamps, buildNeonRings, buildNeonStartGantry,
  GAMEPLAY_SLOTS, NEON_GAMEPLAY_BUILDERS,
} from '../src/tracks/scenery/dynamic/neon';
import { boosterHoopStations } from '../src/tracks/scenery/dynamic/neon/boosters';
import { CHECKPOINT_ATTACK_S, PETALS_PER_GATE } from '../src/tracks/scenery/dynamic/neon/checkpoints';
import {
  DECK_APPROACH_RGB, DECK_LIP_RGB, DECK_RGB, NEON, NEON_CLEARANCE_M, NEON_PATTERNS, WEDGE_BASE, WEDGE_GLOW_SCALE,
} from '../src/tracks/scenery/dynamic/neon/neonKit';
import { WATER_BODY } from '../src/water/TripWaterStyle';
import {
  BURST_ATTACK_S, BURST_PEAK, RING_NEAR_FULL_M, RING_NEAR_ZERO_M, burstScale, ringDistance, ringLensGain,
} from '../src/tracks/scenery/dynamic/neon/pickups';
import {
  MINE_LAMP_HZ, WARNING_MARKER_HALF_M, WARNING_MARKER_Y, mineLampGain,
} from '../src/tracks/scenery/dynamic/neon/hazards';
import { RING_PASS_ATTACK_S, RING_PASS_PEAK } from '../src/tracks/scenery/dynamic/neon/rings';
import {
  APPROACH_BAND_GLOW, DECK_LANES, DECK_LANE_SHADE, LIP_BAND_GLOW, LIP_BEAM_GLOW, RAMP_LAMPS, crossDashes,
} from '../src/tracks/scenery/dynamic/neon/ramps';

const BEAT = { rest: 1.2, offsetBeats: 0 };
const beatRamp = (s: number, u: number): RampDef =>
  ({ branch: 0, s, u, width: 30, length: 30, height: 3.6, kind: 'wood', beat: BEAT }) as RampDef;

/** The stadium test course dressed with every kind of prop this track uses. */
function neonLayout(patch?: (l: TrackLayout) => void): TrackLayout {
  const layout: TrackLayout = {
    ...createTestLayout(),
    checkpoints: [
      { s: 0, bonus: 0, name: 'Basin Line' }, { s: 700, bonus: 14, name: 'Tie-Dye Gate' },
      { s: 1320, bonus: 14, name: 'Beside The Ledge' },
    ],
    ramps: [
      beatRamp(140, 3),
      { branch: 0, s: 430, u: -8, width: 16, length: 26, height: 3.4, yawDeg: -1.5, kind: 'reef' },
      beatRamp(880, -2),
      { branch: 0, s: 1750, u: 0, width: 30, length: 32, height: 2.4, kind: 'stone' },
    ],
    obstacles: [
      { branch: 0, s: 290, u: 24, radius: 1.8, height: 30, kind: 'pylon' },
      { branch: 0, s: 790, u: 12, radius: 2.2, height: 3, kind: 'rock' },
      { branch: 0, s: 1000, u: -22, radius: 1.8, height: 24, kind: 'column' },
      { branch: 0, s: 1060, u: 4, radius: 1.6, height: 3, kind: 'column' },
      { branch: 0, s: 1200, u: -9, radius: 2.4, height: 3, kind: 'rock' },
    ],
    destructibles: (['scaffold', 'barricade', 'raft', 'masonry', 'pier'] as const).map((kind, i) => (
      { branch: 0, s: 500 + i * 60, u: i % 2 ? 12 : -12, width: 8 + i * 2.5, height: kind === 'raft' ? 1.4 : 4, depth: 3 + i, kind }
    )),
    boosters: [{ branch: 0, s0: 150, s1: 425, accel: 7, maxKt: 150, kind: 'vortex' }],
    gates: [],
    curtains: [{ branch: 1, s: 14, u: 0, width: 24, height: 18 }],
  };
  patch?.(layout);
  return layout;
}

function makeHarness(layout: TrackLayout = neonLayout(), quality: QualityPreset = 'ultra') {
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const bus = new EventBus();
  const rt = createBuildContext({ layout, spline, materials, quality, bus });
  const lights: LightSource[] = [];
  const beams: Array<number | undefined> = [];
  const beam = rt.fx.beam.bind(rt.fx);
  const fx = Object.assign(Object.create(rt.fx) as typeof rt.fx, {
    beam: (o: Parameters<typeof beam>[0]) => { beams.push(o.flicker); return beam(o); },
  });
  const ctx: BuildContext = {
    ...rt.ctx, fx,
    lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return src; } },
  };
  const camera = new THREE.PerspectiveCamera();
  return {
    ctx, layout, spline, bus, lights, beams, camera,
    root: rt.root, parts: rt.dynamics, mist: rt.mist, waterfalls: rt.waterfalls,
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

/** What the modules put under the root (the runtime's light pool keeps its real lights there too). */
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

function instanced(h: Harness, name: string): THREE.InstancedMesh {
  const found = h.root.getObjectByName(name) as THREE.InstancedMesh | undefined;
  if (!found?.isInstancedMesh) throw new Error(`no instanced mesh ${name}`);
  return found;
}

/** World-space triangles (9 numbers each) of a mesh; one instance of it when `instance` is given. */
function triangles(mesh: THREE.Mesh, instance?: number): number[][] {
  mesh.updateMatrixWorld(true);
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

function allTriangles(root: THREE.Object3D): number[][] {
  const out: number[][] = [];
  root.traverse((o) => {
    const mesh = o as THREE.InstancedMesh;
    if (!mesh.isMesh || o.name.startsWith('fx:')) return;
    if (!mesh.isInstancedMesh) out.push(...triangles(mesh));
    else for (let i = 0; i < mesh.instanceMatrix.count; i++) out.push(...triangles(mesh, i));
  });
  return out;
}

/** Highest point of the triangles straight above (x, z); -Infinity when none covers it. */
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

/** Worst |visual deck - physics wedge| over a 9 x 9 grid of the footprint, with the lip at `height`. */
function wedgeError(tris: number[][], def: RampDef, spline: TrackSpline, height: number): number {
  const live = { ...def, height };
  const pose = { ...createRampPose(live, spline), height };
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

/** Number of times a sampled signal changes direction. */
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

describe('neon theme table', () => {
  it('has a builder for every gameplay slot', () => {
    expect(Object.keys(NEON_GAMEPLAY_BUILDERS).sort()).toEqual([...GAMEPLAY_SLOTS].sort());
  });

  it.each(['low', 'medium', 'high', 'ultra'] as const)('builds, runs every mode and disposes at %s', (quality) => {
    const h = makeHarness(neonLayout(), quality);
    expect(h.build(buildNeonGameplayVisuals)).toBeGreaterThan(1000);
    const world = worldFor(h.layout);
    for (const mode of ['arcade', 'slalom', 'gauntlet'] as const) {
      for (const p of h.parts) p.setMode?.(mode);
      for (let i = 0; i < 20; i++) h.step(1 / 60, 5 + i / 60, i < 10 ? null : world);
    }
    const dynamic: THREE.Object3D[] = [];
    h.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.name.startsWith('kit:')) dynamic.push(o); });
    expect(dynamic.length).toBeLessThanOrEqual(18); // gameplay draw calls stay low
    expect(h.root.getObjectByName('gate:strobeHoops')).toBeUndefined();

    // one shared crystal and one shared solid material across all modules, released with them
    const shared = new Map<string, Set<THREE.Material>>();
    h.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m?.name === 'neon:crystal' || m?.name === 'neon:solid') {
        shared.set(m.name, (shared.get(m.name) ?? new Set()).add(m));
      }
    });
    expect([...shared.values()].map((s) => s.size)).toEqual([1, 1]);
    let released = 0;
    for (const s of shared.values()) for (const m of s) m.addEventListener('dispose', () => { released++; });
    h.dispose();
    expect(released).toBe(2);
    expect(drawn(h)).toHaveLength(0);
  });
});

describe('neon ramps', () => {
  it('never bakes a beat ramp into static geometry', () => {
    const h = makeHarness(neonLayout((l) => { l.ramps = [beatRamp(140, 3), beatRamp(880, -2)]; }));
    expect(h.build(buildNeonRamps)).toBe(0);
    expect(instanced(h, 'ramp:beat:deck').count).toBe(2);
    expect(instanced(h, 'ramp:beat:lamps').count).toBe(2 * RAMP_LAMPS);
    expect(drawn(h)).toHaveLength(2);
    h.dispose();
  });

  it('dashes the cross bands of a static ramp, so that no solid bar lies across the view at take-off', () => {
    const span = 39.9; // the Ego Lip
    const dashes: Array<[number, number]> = [];
    crossDashes(span, (x, w) => dashes.push([x - w / 2, x + w / 2]));
    expect(dashes[0]![0]).toBeCloseTo(-span / 2, 6);
    expect(dashes[dashes.length - 1]![1]).toBeCloseTo(span / 2, 6);
    for (let i = 0; i < dashes.length; i++) {
      expect(dashes[i]![1] - dashes[i]![0]).toBeLessThan(3);
      if (i > 0) expect(dashes[i]![0] - dashes[i - 1]![1]).toBeGreaterThan(0.8);
    }
    for (const glow of [LIP_BAND_GLOW, APPROACH_BAND_GLOW, LIP_BEAM_GLOW]) expect(glow).toBeLessThanOrEqual(2);
  });

  it('static wedges match the physics wedge within 5 cm', () => {
    const h = makeHarness(neonLayout((l) => { l.ramps = l.ramps.filter((r) => r.kind !== 'wood'); }));
    h.build(buildNeonRamps);
    const tris = allTriangles(h.root);
    for (const def of h.layout.ramps) expect(wedgeError(tris, def, h.spline, def.height), def.kind).toBeLessThanOrEqual(0.05);
    h.dispose();
  });

  it('beat wedges follow beatRampHeight within 5 cm through rest, steps and pumps, with one lamp per step', () => {
    const h = makeHarness(neonLayout((l) => { l.ramps = [beatRamp(140, 3), beatRamp(880, -2)]; }));
    h.build(buildNeonRamps);
    const deck = instanced(h, 'ramp:beat:deck');
    const lamps = instanced(h, 'ramp:beat:lamps');
    const colour = new THREE.Color();
    const ticks = Array.from({ length: 40 }, (_, i) => 480 + Math.round((i * TICKS_PER_PHRASE) / 40) + (i % 3) * 5);
    const heights: number[] = [];
    const counts = new Set<number>();
    for (const tick of ticks) {
      const t = tick / 120;
      h.step(1, t); // a long frame so the lamp fades settle
      const height = beatRampHeight(h.layout.ramps[0]!, t);
      heights.push(height);
      h.layout.ramps.forEach((def, i) => {
        expect(wedgeError(triangles(deck, i), def, h.spline, height), `tick ${tick}`).toBeLessThanOrEqual(0.05);
        let lit = 0;
        for (let k = 0; k < RAMP_LAMPS; k++) {
          lamps.getColorAt(i * RAMP_LAMPS + k, colour);
          if (Math.max(colour.r, colour.g, colour.b) > 1) lit++;
        }
        expect(lit, `lamps at tick ${tick}`).toBe(rampStepCount(t, 0));
        counts.add(lit);
      });
    }
    expect(Math.min(...heights)).toBeCloseTo(BEAT.rest, 3);
    expect(Math.max(...heights)).toBeCloseTo(3.6, 3);
    expect(counts.has(0) && counts.has(4) && counts.size >= 3).toBe(true);
    h.dispose();
  });
});

describe('a ramp deck reads as a surface, not as a hole', () => {
  const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  /** The dimmest water the course draws, before any pattern: painted darker than this, a deck reads as a hole. */
  const darkestWater = Math.min(...WATER_BODY.map((c) => luma(c[0], c[1], c[2])));
  const floor = darkestWater * 1.5;

  it('paints the standing and the beat decks clearly lighter than the darkest water', () => {
    expect(luma(...(DECK_RGB as [number, number, number]))).toBeGreaterThan(floor);
    for (const colour of [DECK_APPROACH_RGB, DECK_LIP_RGB]) {
      expect(luma(colour[0], colour[1], colour[2]) * DECK_LANE_SHADE).toBeGreaterThan(floor);
    }
  });

  it('shows that paint all over the top of a beat ramp, running from the water to the lip', () => {
    const h = makeHarness(neonLayout((l) => { l.ramps = [beatRamp(140, 3)]; }));
    h.build(buildNeonRamps);
    const g = instanced(h, 'ramp:beat:deck').geometry;
    const position = g.getAttribute('position');
    const colour = g.getAttribute('color');
    const glow = g.getAttribute('aGlow');
    let area = 0;
    const ends = { approach: 0, lip: 0 };
    for (let v = 0; v + 2 < position.count; v += 3) {
      // the deck's top face lies on the unit physics plane y = 0.5 - z
      if (![v, v + 1, v + 2].every((i) => Math.abs(position.getY(i) - (0.5 - position.getZ(i))) < 1e-6)) continue;
      area += Math.abs((position.getX(v + 1) - position.getX(v)) * (position.getZ(v + 2) - position.getZ(v))
        - (position.getX(v + 2) - position.getX(v)) * (position.getZ(v + 1) - position.getZ(v))) / 2;
      for (let i = v; i < v + 3; i++) {
        const k = glow.getX(i) * WEDGE_GLOW_SCALE + WEDGE_BASE;
        expect(luma(colour.getX(i), colour.getY(i), colour.getZ(i)) * k).toBeGreaterThan(floor);
        if (position.getZ(i) > 0.49) ends.approach += colour.getY(i) > colour.getX(i) ? 1 : 0;
        if (position.getZ(i) < -0.49) ends.lip += colour.getX(i) > colour.getY(i) ? 1 : 0;
      }
    }
    expect(area).toBeCloseTo(1, 6); // the whole unit deck, once: nothing lies over it to fight it
    expect(ends.approach).toBeGreaterThanOrEqual(DECK_LANES);
    expect(ends.lip).toBeGreaterThanOrEqual(DECK_LANES);
    h.dispose();
  });
});

describe('pickup rings at the lens', () => {
  it('are whole at a distance, gone at the lens, and fade smoothly between', () => {
    expect(ringLensGain(0)).toBe(0);
    expect(ringLensGain(RING_NEAR_ZERO_M)).toBe(0);
    expect(ringLensGain(RING_NEAR_FULL_M)).toBe(1);
    expect(ringLensGain(60)).toBe(1);
    let last = 0;
    for (let d = RING_NEAR_ZERO_M; d <= RING_NEAR_FULL_M; d += 0.25) {
      const g = ringLensGain(d);
      expect(g).toBeGreaterThanOrEqual(last);
      expect(g - last).toBeLessThan(0.1);
      last = g;
    }
  });

  it('measure to the ring itself: its tube, not its middle', () => {
    const centre = new THREE.Vector3(3, 2, -7);
    const normal = new THREE.Vector3(0, 0, 1);
    const on = centre.clone().add(new THREE.Vector3(4, 0, 0));
    expect(ringDistance(on, centre, normal, 4)).toBe(0);
    expect(ringDistance(centre.clone(), centre, normal, 4)).toBeCloseTo(4 - 4 * 0.06, 9);
    const ahead = centre.clone().add(new THREE.Vector3(0, 4, 12));
    expect(ringDistance(ahead, centre, normal, 4)).toBeCloseTo(12 - 4 * 0.06, 9);
  });
});

describe('neon solid props', () => {
  it('obstacles fill their cylinder, never reach past it and top out at their height', () => {
    const h = makeHarness();
    h.build(buildNeonObstacles);
    const tris = allTriangles(h.root);
    for (const def of h.layout.obstacles) {
      const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      let top = -Infinity;
      let reach = 0;
      for (const t of tris) {
        for (let k = 0; k < 9; k += 3) {
          const r = Math.hypot(t[k]! - f.x, t[k + 2]! - f.z);
          if (r > def.radius * 2) continue;
          reach = Math.max(reach, r);
          top = Math.max(top, t[k + 1]! - f.y);
        }
      }
      expect(top, `${def.kind} top`).toBeLessThanOrEqual(def.height + 0.1);
      expect(top, `${def.kind} top`).toBeGreaterThanOrEqual(def.height - 0.1);
      expect(reach, `${def.kind} reach`).toBeGreaterThanOrEqual(def.radius * 0.95);
      expect(reach, `${def.kind} reach`).toBeLessThanOrEqual(def.radius * 1.08);
    }
    h.dispose();
  });

  it('destructibles fill their box, vanish when destroyed and leave shards; two draw calls in all', () => {
    const h = makeHarness();
    h.build(buildNeonDestructibles);
    const body = instanced(h, 'destructible:neon:body');
    const debris = instanced(h, 'destructible:neon:debris');
    expect(drawn(h)).toHaveLength(2);
    h.layout.destructibles.forEach((def, i) => {
      const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      let top = -Infinity;
      let half = 0;
      for (const t of triangles(body, i)) {
        for (let k = 0; k < 9; k += 3) {
          top = Math.max(top, t[k + 1]! - f.y);
          half = Math.max(half, Math.abs((t[k]! - f.x) * f.rx + (t[k + 2]! - f.z) * f.rz));
        }
      }
      expect(top).toBeCloseTo(def.height, 2);
      expect(half * 2).toBeGreaterThan(def.width * 0.95);
    });
    const world = worldFor(h.layout);
    world.destroyed[1] = 1;
    h.step(0.02, 1, world);
    const m = new THREE.Matrix4();
    body.getMatrixAt(1, m);
    expect(m.determinant()).toBe(0);
    expect(debris.visible).toBe(true);
    expect(debris.count).toBeGreaterThan(0);
    expect(debris.count).toBe(debris.instanceMatrix.count / h.layout.destructibles.length);
    h.step(0.02, 2, null);
    body.getMatrixAt(1, m);
    expect(Math.abs(m.determinant())).toBeGreaterThan(1);
    expect(debris.count).toBe(0);
    h.dispose();
  });
});

describe('neon hazard markers', () => {
  it('stands an upright marker over every kind of hazard, findable from far off', () => {
    const h = makeHarness();
    h.build(buildNeonHazards);
    for (const name of ['hazards:mines', 'hazards:drums', 'hazards:debris']) {
      const geometry = instanced(h, name).geometry;
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.max.y, name).toBeGreaterThanOrEqual(WARNING_MARKER_Y + WARNING_MARKER_HALF_M - 0.01);
    }
    h.dispose();
  });
});

describe('neon overhead structures', () => {
  it(`keep everything over any channel at least ${NEON_CLEARANCE_M} m above its water`, () => {
    const h = makeHarness();
    h.build(buildNeonStartGantry, buildNeonCheckpoints, buildNeonBoosters, buildNeonCurtains);
    const nodes = Array.from({ length: h.spline.branchCount }, (_, b) => h.spline.samples(b)).flat();
    let over = 0;
    let lowest = Infinity;
    const check = (x: number, y: number, z: number): void => {
      for (const n of nodes) {
        const dx = x - n.x;
        const dz = z - n.z;
        if (Math.abs(dx) > n.w + 2 || Math.abs(dz) > n.w + 2) continue;
        const along = (dx * n.tx + dz * n.tz) / Math.hypot(n.tx, n.tz);
        const u = dx * n.rx + dz * n.rz;
        if (Math.abs(along) > 1.5 || Math.abs(u) > n.w - 0.5) continue;
        const above = y - (n.y + u * n.bankTan + (along * n.ty) / Math.hypot(n.tx, n.tz));
        if (above < -0.05) continue; // under the water
        over++;
        lowest = Math.min(lowest, above);
      }
    };
    for (const t of allTriangles(h.root)) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = t as [number, number, number, number, number, number, number, number, number];
      const edge = Math.max(
        Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - ax, cy - ay, cz - az), Math.hypot(cx - bx, cy - by, cz - bz),
      );
      const n = Math.max(1, Math.min(80, Math.ceil(edge / 1.5)));
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          const a = i / n;
          const b = j / n;
          check(ax + (bx - ax) * a + (cx - ax) * b, ay + (by - ay) * a + (cy - ay) * b, az + (bz - az) * a + (cz - az) * b);
        }
      }
    }
    expect(over).toBeGreaterThan(1000); // there really are spans over the water
    expect(lowest).toBeGreaterThanOrEqual(NEON_CLEARANCE_M - 0.1);
    h.dispose();
  });

  it('draws the curtain as a jaw portal: no water sheet, mist or waterfall ambience', () => {
    const h = makeHarness();
    expect(h.build(buildNeonCurtains)).toBeGreaterThan(300);
    expect(h.waterfalls).toHaveLength(0);
    expect(h.mist).toHaveLength(0);
    expect(drawn(h).every((c) => c.name.startsWith('kit:'))).toBe(true);
    h.dispose();
  });
});

describe('neon props pulse hard and never strobe', () => {
  it('uses true reds, flicker-free patterns, beat-rate lights at most, and every beam has flicker 0', () => {
    expect(redRatio(new THREE.Color(NEON.rose))).toBeGreaterThan(0.8);
    expect(NEON_PATTERNS.crystalBands.contrast).toBeGreaterThanOrEqual(0.8);
    expect(MINE_LAMP_HZ).toBeLessThanOrEqual(STROBE_MAX_HZ);
    const mine = registeredPatterns().filter((p) => p.name.startsWith('neon:'));
    expect(mine.length).toBe(Object.keys(NEON_PATTERNS).length);
    for (const p of mine) expect(patternIsSafe(p), p.name).toBe(true);
    const stations = boosterHoopStations({ s0: 1285, s1: 1560 });
    expect(stations.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < stations.length; i++) {
      expect(stations[i]! - stations[i - 1]!).toBeCloseTo(NEON_PATTERNS.boosterHoops.periodM, 6);
    }
    expect(NEON_PATTERNS.boosterHoops.periodM).toBeGreaterThanOrEqual(50);

    const h = makeHarness();
    h.build(buildNeonGameplayVisuals);
    expect(h.beams.length).toBeGreaterThan(0);
    expect(h.beams.every((f) => f === 0)).toBe(true);
    expect(h.lights.length).toBeGreaterThan(0);
    const traces = h.lights.map((): number[] => []);
    for (let i = 0; i < 600; i++) {
      h.step(1 / 120, i / 120);
      h.lights.forEach((light, k) => traces[k]!.push(light.pulse ? light.pulse(i / 120) : 1));
    }
    // at most one swell per beat over the 5 s
    for (const samples of traces) expect(reversals(samples)).toBeLessThanOrEqual(2 * LAMP_MAX_HZ * 5 + 1);
    expect(traces.some((samples) => Math.max(...samples) > Math.min(...samples) * 1.5)).toBe(true);
    h.dispose();
  });

  it('swells a hot red mine lamp smoothly and deeply, once on every beat', () => {
    expect(MINE_LAMP_HZ).toBe(2.5); // the beat of the 150 BPM track
    for (let beat = 0; beat < 8; beat++) expect(mineLampGain(0.8 + beat * 0.4, 0)).toBeCloseTo(mineLampGain(0.8, 0), 6);
    expect(mineLampGain(0.8, 0)).toBeGreaterThan(mineLampGain(1.0, 0) * 5);
    const h = makeHarness();
    h.build(buildNeonHazards);
    for (const p of h.parts) p.setMode?.('gauntlet');
    const index = h.layout.hazards.findIndex((x) => x.kind === 'mine');
    const def = h.layout.hazards[index]!;
    const f = h.ctx.frame(def.branch, def.s, def.u, 0);
    h.camera.position.set(f.x, f.y + 4, f.z + 20);
    const lamp = instanced(h, 'hazards:mineTips');
    const colour = new THREE.Color();
    const samples: number[] = [];
    for (let i = 0; i < 600; i++) {
      h.step(1 / 120, i / 120);
      lamp.getColorAt((lamp.userData.slotOf as Int32Array)[index]!, colour);
      expect(redRatio(colour)).toBeGreaterThan(0.8);
      samples.push(colour.r);
    }
    expect(reversals(samples)).toBeLessThanOrEqual(2 * LAMP_MAX_HZ * 5 + 1);
    expect(reversals(samples)).toBeGreaterThanOrEqual(2 * LAMP_MAX_HZ * 5 - 2);
    const swing = Math.max(...samples) - Math.min(...samples);
    expect(Math.max(...samples) / Math.min(...samples)).toBeGreaterThan(5);
    for (let i = 1; i < samples.length; i++) {
      expect(Math.abs(samples[i]! - samples[i - 1]!)).toBeLessThan(swing * 0.08); // no step: a swell, not a blink
    }
    for (const name of ['hazards:mines', 'hazards:drums', 'hazards:debris']) expect(instanced(h, name)).toBeDefined();
    h.dispose();
  });

  it('eases a red countdown into a green GO, and erupts once, smoothly, on the player\'s lap or finish', () => {
    const h = makeHarness();
    h.build(buildNeonStartGantry);
    const lamps = instanced(h, 'gantry:startLamps');
    const c = new THREE.Color();
    const read = (): number[] => {
      const out: number[] = [];
      for (let i = 0; i < 5; i++) { lamps.getColorAt(i, c); out.push(c.r, c.g, c.b); }
      return out;
    };
    h.bus.emit('countdown', -1, 1);
    h.step(0.06, 1);
    lamps.getColorAt(2, c);
    const early = c.r;
    for (let i = 0; i < 20; i++) h.step(0.016, 1);
    lamps.getColorAt(2, c);
    expect(early).toBeLessThan(c.r * 0.6); // not at full brightness within 60 ms
    expect(redRatio(c)).toBeGreaterThan(0.8);
    h.bus.emit('countdown', -1, 0);
    for (let i = 0; i < 20; i++) h.step(0.016, 2);
    lamps.getColorAt(2, c);
    expect(c.g).toBeGreaterThan(c.r * 2);
    for (let i = 0; i < 220; i++) h.step(0.016, 3);
    const before = read();
    const lit = h.lights.map((l) => l.pulse?.(0) ?? 1);
    // a rival's lap does nothing
    h.bus.emit('lap', 3, 2, null, 60);
    for (let i = 0; i < 10; i++) h.step(0.016, 4);
    expect(read()).toEqual(before);
    // the player's does, and a burst of repeated events cannot make it flicker
    const levels: number[] = [];
    for (let i = 0; i < 200; i++) {
      if (i % 5 === 0 && i < 100) h.bus.emit(i % 10 === 0 ? 'lap' : 'finish', 0, 2, null, 60);
      h.step(0.01, 4 + i * 0.01);
      levels.push(read().reduce((sum, v) => sum + v, 0));
    }
    expect(Math.max(...levels)).toBeGreaterThan(levels[levels.length - 1]! * 5);
    expect(reversals(levels)).toBe(1); // one swell: up, then down
    expect(read()).toEqual(before);
    expect(h.lights.map((l) => l.pulse?.(0) ?? 1)).toEqual(lit);
    h.dispose();
  });

  it('erupts only the nearest checkpoint, with an attack of at least 0.12 s', () => {
    const h = makeHarness();
    h.build(buildNeonCheckpoints);
    const petals = instanced(h, 'checkpoint:neon:petals');
    expect(petals.count).toBe(2 * PETALS_PER_GATE);
    const levels = petals.userData.levels as Float32Array;
    const f = h.ctx.frame(0, 1320, 0, 0);
    h.bus.emit('checkpoint', 0, 14, { x: f.x, y: f.y, z: f.z }, 0, -1, 'Beside The Ledge');
    let t = 0;
    let peakAt = -1;
    while (t < 1.2) {
      h.step(0.01, t);
      t += 0.01;
      expect(levels[0]).toBe(0);
      if (t <= 0.061) expect(levels[1]).toBeLessThan(0.55);
      if (peakAt < 0 && levels[1]! >= 0.999) peakAt = t;
    }
    expect(CHECKPOINT_ATTACK_S).toBeGreaterThanOrEqual(0.12);
    expect(peakAt).toBeGreaterThanOrEqual(0.12);
    expect(levels[1]).toBe(0);
    h.dispose();
  });

  it('bursts a passed ring huge and bright, over a smooth attack', () => {
    expect(RING_PASS_PEAK).toBeGreaterThanOrEqual(2);
    expect(RING_PASS_ATTACK_S).toBeGreaterThanOrEqual(FLASH_ATTACK_S);
    let largest = 0;
    let brightest = 0;
    const h = makeHarness();
    h.build(buildNeonRings);
    for (const p of h.parts) p.setMode?.('slalom');
    const r = h.layout.rings[2]!;
    const f = h.ctx.frame(r.branch, r.s, r.u, r.h);
    h.camera.position.set(f.x, f.y + 3, f.z + 20);
    const tubes = instanced(h, 'rings:tubes');
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    h.bus.emit('ring:pass', 0, 1, null, 0, 2);
    for (let i = 1; i <= 90; i++) {
      h.step(0.01, i * 0.01);
      const slot = (tubes.userData.slotOf as Int32Array)[2]!;
      tubes.getMatrixAt(slot, m);
      const scale = new THREE.Vector3().setFromMatrixColumn(m, 0).length() / r.radius;
      expect(scale).toBeLessThanOrEqual(RING_PASS_PEAK + 1e-6);
      if (i <= 5) expect(scale).toBeLessThan(1 + (RING_PASS_PEAK - 1) * 0.5);
      if (slot >= 0) {
        largest = Math.max(largest, scale);
        tubes.getColorAt(slot, c);
        brightest = Math.max(brightest, c.r, c.g, c.b);
      }
    }
    expect(largest).toBeGreaterThan(RING_PASS_PEAK * 0.95);
    expect(brightest).toBeGreaterThan(2);
    h.dispose();
  });

  it('makes the pickup collect burst huge but smooth, and still hides the collected pod', () => {
    for (let age = 0; age < 0.7; age += 0.005) {
      expect(burstScale(age)).toBeLessThanOrEqual(BURST_PEAK);
      if (age > 0) expect(Math.abs(burstScale(age) - burstScale(age - 0.005))).toBeLessThan(0.15);
    }
    expect(BURST_PEAK).toBeGreaterThanOrEqual(3);
    expect(BURST_ATTACK_S).toBeGreaterThanOrEqual(FLASH_ATTACK_S);
    expect(burstScale(0.02)).toBeLessThan(1.5);
    const h = makeHarness();
    h.build(buildNeonPickups);
    const p = h.layout.pickups[0]!;
    const f = h.ctx.frame(p.branch, p.s, p.u, p.h ?? 1.2);
    h.camera.position.set(f.x, f.y + 3, f.z + 20);
    const caps = instanced(h, 'pickups:caps');
    const world = worldFor(h.layout);
    for (let i = 0; i < 10; i++) h.step(0.02, i * 0.02, world);
    expect((caps.userData.slotOf as Int32Array)[0]).toBeGreaterThanOrEqual(0);
    world.pickupReadyAt[0] = 1e9;
    h.bus.emit('pickup', 0, 0, null, 0, 0);
    for (let i = 0; i < 40; i++) h.step(0.02, 1 + i * 0.02, world);
    expect((caps.userData.slotOf as Int32Array)[0]).toBe(-1);
    h.dispose();
  });
});
