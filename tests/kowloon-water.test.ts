/**
 * KOWLOON DELUGE on the water: the black-obsidian channel is lit by what stands on its edges (wet neon bands on the hard walls,
 * posts on the quay where the bank is soft, floods aimed down onto the water) and the lap-3 monorail collapse is the one
 * thing that falls INTO it. Proved on the CPU: where the lit things are relative to the water level and the channel, and how
 * the collapse behaves in the water (a smooth fall, a wreck that stays on the water and on the right bank, a splash that lasts
 * its eight seconds inside the walls, exactly two mist volumes that rise).
 *
 * NOT proved (no GPU): the reflections themselves, the look of the foam and the mist. Listed as NOT VERIFIED in the report.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { MaterialLibrary, WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { EDGE, RELIEF_M, planEdges } from '../src/tracks/scenery/kowloon/edges';
import { Clear, edgeAt, inDoorway, mainDoorways, omitted, sampleMain } from '../src/tracks/scenery/kowloon/kit';
import { MONORAIL } from '../src/tracks/scenery/kowloon/monorail';

const layout = getTrackLayout('kowloon');
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const clear = new Clear(spline);
const doorways = mainDoorways({ layout } as never);
const plan = planEdges({ spline, doorways, layout, clear });

describe('kowloon: lit edges against the water', () => {
  it('every post stands at the water level of its edge (a hard wall: on the plane at the waterline; a soft bank: on the quay)', () => {
    const q = createTrackSample();
    for (const p of plan.posts) {
      spline.sampleAt(0, p.s, 0, q);
      const water = q.cy + p.side * q.halfWidth * q.bankTan;
      expect(Math.abs(p.y - water), `post ${p.side > 0 ? 'right' : 'left'} at ${p.s.toFixed(0)}`).toBeLessThan(0.6);
    }
  });

  it('the wet neon band runs along every hard wall (every 6 m station of a hard wall is inside a run), soft banks carry posts instead', () => {
    let hard = 0; let covered = 0; let soft = 0; let softPosts = 0; let bare = 0;
    for (const side of [-1, 1] as const) {
      const runs = plan.runs.filter((r) => r.side === side);
      for (let s = 3; s < L - 3; s += 6) {
        const e = edgeAt(spline, s, side, 0);
        if (e.wall === 'soft') {
          soft++;
          if (plan.posts.some((p) => p.side === side && p.soft && Math.abs(p.s - s) <= 14)) softPosts++;
          continue;
        }
        // a wall a doorway, an omitted terrain row or another channel stands at carries no band (it is not there to hang one on)
        const w = edgeAt(spline, s, side, -RELIEF_M);
        if (inDoorway(doorways, side, s) || omitted(s) || clear.blocked(w.x, w.y + 1, w.z, 0.1, s)) { bare++; continue; }
        hard++;
        if (runs.some((r) => r.pts.length > 1 && r.pts[0]!.s - 6.5 <= s && r.pts[r.pts.length - 1]!.s + 6.5 >= s)) covered++;
      }
    }
    expect(hard).toBeGreaterThan(1000);
    // what is left uncovered is where a hidden route or another channel stands (the planner leaves those walls bare)
    expect(covered / hard, 'share of hard-wall stations (where a wall is free) with a wet neon band').toBeGreaterThan(0.99);
    expect(bare / (hard + bare), 'share of hard-wall stations left bare for a doorway or another channel').toBeLessThan(0.1);
    expect(soft).toBeGreaterThan(20);
    expect(softPosts / soft, 'share of soft-bank stations with a post within 14 m').toBeGreaterThan(0.95);
  });

  it('the floodlights hang over the quay or wall and aim at the water inside the channel (the black surface is lit, not the sky)', () => {
    const floods = plan.lights.filter((l) => l.kind === 'flood');
    expect(floods.length).toBeGreaterThan(40);
    const q = createTrackSample();
    for (const f of floods) {
      spline.sampleAt(0, f.s, 0, q);
      const u = (f.tx - q.cx) * q.rx + (f.tz - q.cz) * q.rz;
      expect(Math.abs(u), `flood at ${f.s.toFixed(0)} aims at u ${u.toFixed(1)}`).toBeLessThanOrEqual(q.halfWidth + 1);
      // the target is the water surface (banked corners tilt it: the low edge's flood looks slightly up at the high side's water)
      const len = Math.hypot(f.tx - f.x, f.ty - f.y, f.tz - f.z);
      expect((f.ty - f.y) / len, `flood at ${f.s.toFixed(0)}: vertical component of its aim`).toBeLessThan(0.2);
      expect(f.y - f.ty, 'but not on a mast tall enough to leave the channel dark').toBeLessThan(30);
    }
  });

  it('the posts are tall enough to show above the waves of the course (swell 1.2 m + chop 0.7 m) and the strips are lit', () => {
    expect(EDGE.postHeight).toBeGreaterThan(1.2 + 0.7 + 1);
    expect(EDGE.lineIntensity).toBeGreaterThanOrEqual(3);
    expect(EDGE.glowIntensity).toBeGreaterThan(0.5);
  });
});

describe('kowloon: the monorail collapse in the water', () => {
  const cat = layout.catastrophes.find((c) => c.id === MONORAIL.id)!;
  let materials: MaterialLibrary;
  let runtime: TrackRuntime;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(cat.x, cat.y + 12, cat.z + 60);
  camera.updateMatrixWorld(true);
  const fr = sampleMain(spline, MONORAIL.s + 25, 0);
  const frPier = sampleMain(spline, MONORAIL.s, 0);

  const makeWorld = (): WorldState => ({
    time: 100, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: [{ id: cat.id, phase: 0, triggeredAt: -1, impactAt: -1 }],
  });
  const find = (name: string): THREE.Object3D => {
    let r: THREE.Object3D | undefined;
    runtime.group.traverse((o) => { if (o.name === name && !r) r = o; });
    if (!r) throw new Error(`no object ${name}`);
    return r;
  };
  /** Lateral position (u) of a world point against the channel at the wreck: + is the right bank. */
  const uOf = (p: THREE.Vector3): number => (p.x - fr.cx) * fr.rx + (p.z - fr.cz) * fr.rz;
  // the two halves of the span are instances 0 and 1 of the instanced concrete mesh (and of its strips and lamps)
  const halves = [0, 1];
  const spans = (): THREE.InstancedMesh => find('kowloon:monorail:spans:body') as THREE.InstancedMesh;
  const _half = new THREE.Matrix4();
  /** Origin and far end of a half span (local x 0 and the half length) in the world. */
  const ends = (i: number): THREE.Vector3[] => {
    const o = spans();
    o.updateWorldMatrix(true, false);
    o.getMatrixAt(i, _half);
    _half.premultiply(o.matrixWorld);
    return [new THREE.Vector3(0, 0, 0), new THREE.Vector3(MONORAIL.half, 0, 0)].map((v) => v.applyMatrix4(_half));
  };

  beforeAll(() => {
    materials = createFlatMaterialLibrary();
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
  }, 300000);
  afterAll(() => { runtime?.dispose(); materials?.dispose(); });

  it('before the collapse (laps 1 and 2) the guideway is intact above the water and the tell arcs on a slow schedule', () => {
    const world = makeWorld();
    let tellSeen = 0; let frames = 0;
    for (let t = 0; t < 6; t += 1 / 30) {
      world.time = 100 + t;
      runtime.update(1 / 30, world.time, camera, world);
      frames++;
      if (find('kowloon:monorail:sparksTell').visible) tellSeen++;
    }
    expect(tellSeen, 'frames with sparks at the transformer').toBeGreaterThan(0);
    expect(tellSeen / frames, 'the arc is a short burst, not a constant glow').toBeLessThan(0.7);
    expect(find('kowloon:monorail:splashColumn').visible).toBe(false);
    expect(find('kowloon:monorail:foamRing').visible).toBe(false);
    for (const n of halves) for (const p of ends(n)) expect(p.y - cat.y, `span ${n} deck above the water`).toBeGreaterThan(MONORAIL.girderH);
  });

  it('the fall is smooth (no end of a half span moves more than 0.8 m in a frame) and ends in the water', () => {
    const world = makeWorld();
    const state = world.catastrophes[0]!;
    runtime.update(1 / 60, world.time, camera, world);
    state.phase = 1; state.triggeredAt = 100; state.impactAt = 100 + cat.impactDelay;
    let prev = halves.flatMap(ends).map((p) => p.clone());
    let worst = 0; let at = '';
    const total = cat.impactDelay + MONORAIL.slideS + 1.5;
    for (let t = 1 / 60; t <= total; t += 1 / 60) {
      world.time = 100 + t;
      if (t >= cat.impactDelay) state.phase = 2;
      runtime.update(1 / 60, world.time, camera, world);
      const now = halves.flatMap(ends);
      for (let i = 0; i < now.length; i++) {
        const d = now[i]!.distanceTo(prev[i]!);
        if (d > worst) { worst = d; at = `t ${t.toFixed(3)} point ${i} phase ${state.phase}`; }
      }
      prev = now.map((p) => p.clone());
    }
    expect(worst, `largest step of an end point in one frame, m (${at})`).toBeLessThan(0.8);
    // the wreck: on the water (not hanging, not under), on the right bank, the left bank left open
    for (const n of halves) {
      for (const p of ends(n)) {
        expect(p.y - cat.y, `span ${n} wreck height over the water`).toBeLessThan(6);
        expect(p.y - cat.y, `span ${n} wreck is not sunk through the bed`).toBeGreaterThan(-4);
        expect(uOf(p), `span ${n} wreck lateral position`).toBeGreaterThan(-2);
      }
    }
    const debris = find('kowloon:monorail:debris') as THREE.InstancedMesh;
    const m = new THREE.Matrix4(); const v = new THREE.Vector3();
    for (let i = 0; i < debris.count; i++) {
      debris.getMatrixAt(i, m);
      v.setFromMatrixPosition(m);
      v.applyMatrix4(debris.matrixWorld);
      expect(uOf(v), `debris ${i} lateral position (the left bank stays open)`).toBeGreaterThan(-4);
    }
  });

  it('the splash lasts its eight seconds and stays inside the walls', () => {
    const world = makeWorld();
    const state = world.catastrophes[0]!;
    state.phase = 2; state.triggeredAt = 100; state.impactAt = 100 + cat.impactDelay;
    const hw = frPier.halfWidth;
    const ring = find('kowloon:monorail:foamRing');
    const visibleAt = (t: number): boolean => {
      world.time = state.impactAt + t;
      runtime.update(1 / 60, world.time, camera, world);
      return find('kowloon:monorail:splashColumn').visible;
    };
    expect(visibleAt(0.05)).toBe(true);
    for (let t = 0; t < MONORAIL.splashS - 0.1; t += 0.25) {
      expect(visibleAt(t), `splash at ${t.toFixed(2)} s`).toBe(true);
      expect(ring.scale.x, 'the foam ring never reaches the wall').toBeLessThanOrEqual(hw - 0.6 + 1e-6);
    }
    expect(visibleAt(MONORAIL.splashS + 0.2)).toBe(false);
    expect(find('kowloon:monorail:foamRing').visible).toBe(false);
  });

  it('exactly two mist volumes rise with the impact (peak above 0.5) and settle to a standing mist', () => {
    const world = makeWorld();
    const state = world.catastrophes[0]!;
    runtime.update(1 / 60, 100, camera, world);
    const before = runtime.mistVolumes.map((v) => v.density);
    state.phase = 2; state.triggeredAt = 100; state.impactAt = 100 + cat.impactDelay;
    const peak = new Map<number, number>();
    let last = new Map<number, number>();
    for (let f = 0; f <= 60 * 12; f++) {
      world.time = state.impactAt + f / 60;
      runtime.update(1 / 60, world.time, camera, world);
      runtime.mistVolumes.forEach((v, i) => {
        if (v.density === before[i] && !peak.has(i)) return;
        peak.set(i, Math.max(peak.get(i) ?? 0, v.density));
        last = last.set(i, v.density);
      });
    }
    expect(peak.size, 'mist volumes the impact animates').toBe(2);
    for (const [i, p] of peak) {
      expect(p, `volume ${i} peak`).toBeGreaterThan(0.5);
      expect(last.get(i)!, `volume ${i} settles`).toBeLessThan(0.3);
      expect(runtime.mistVolumes[i]!.x).toBeCloseTo(cat.x, 3);
      expect(runtime.mistVolumes[i]!.z).toBeCloseTo(cat.z, 3);
    }
  });

  it('nothing of the collapse is a screen effect: every part is a mesh or light in the course group, none is attached to the camera', () => {
    const group = find('kowloon:monorail');
    let meshes = 0;
    group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
    expect(meshes).toBeGreaterThan(8);
    expect(camera.children.length).toBe(0);
    let root: THREE.Object3D = group;
    while (root.parent) root = root.parent;
    expect(root, 'the monorail group hangs from the course group').toBe(runtime.group.parent ?? runtime.group);
  });
});
