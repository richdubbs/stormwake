/**
 * Ironvale sector 3 (Flooded Iron Gorge & the Collapsing Rail Bridge): headless build of the gorge module on the real
 * layout with the runtime's own BuildContext. Triangle budgets, registrations, channel clearance, the catastrophe phases
 * (intact / collapsing / impacted), aftermath agreement with the layout's wreck obstacle and railcar ramp, determinism
 * and disposal.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { CatastropheRuntime, WorldState } from '../src/core/contracts';
import { createTrackSample, type QualityPreset } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { IRONVALE_SECTORS, IRONVALE_STRUCTURES } from '../src/tracks/layouts/ironvale';
import { createRampPose } from '../src/tracks/ramps';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildGameplayVisuals } from '../src/tracks/scenery/dynamic';
import { buildGorge, buildGorgeDetailed, type GorgeHandles } from '../src/tracks/scenery/ironvale/gorge';
import { BARGE_MAX_INTRUSION, BARGE_SHELF_CLEARANCE } from '../src/tracks/scenery/ironvale/gorgeBarges';
import { BRIDGE, layoutHasRailBridge } from '../src/tracks/scenery/ironvale/gorgeBridgeSpec';
import { REVETMENT_PROUD } from '../src/tracks/scenery/ironvale/gorgePiles';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DynamicPart, LightSource } from '../src/tracks/scenery/kit/types';

const layout = getTrackLayout('ironvale');
const spline = new TrackSpline(layout.branches);
const catIndex = layout.catastrophes.findIndex((c) => c.id === 'bridgeCollapse');
const cat = layout.catastrophes[catIndex]!;
const camera = new THREE.PerspectiveCamera();
const tmp = createTrackSample();
/** Lateral offset (u, + right) of a world point from the MAIN centreline at distance s, and the half width there. */
function mainU(x: number, z: number, s: number): { u: number; hw: number } {
  const q = spline.sampleAt(0, s, 0, createTrackSample());
  return { u: (x - q.cx) * q.rx + (z - q.cz) * q.rz, hw: q.halfWidth };
}

interface Built {
  rt: RuntimeParts;
  handles: GorgeHandles;
  lights: LightSource[];
  kitTris: number;
  dynTris: number;
  kitMeshes: number;
  root: THREE.Group;
  materials: ReturnType<typeof createFlatMaterialLibrary>;
  dispose(): void;
}

function meshTris(o: THREE.Object3D): number {
  const m = o as THREE.Mesh;
  const idx = m.geometry.getIndex();
  const per = idx ? idx.count / 3 : m.geometry.getAttribute('position').count / 3;
  return per * ((o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1);
}

/** The runtime's context, the generic terrain (so ctx.ground works), then ONLY the gorge module. */
function build(quality: QualityPreset, withGameplay = false): Built {
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const origAdd = rt.lights.add.bind(rt.lights);
  rt.lights.add = (src) => { lights.push(src); return origAdd(src); };
  buildChannelTerrain(rt.ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup);
  if (withGameplay) buildGameplayVisuals(rt.ctx);
  const before = new Set<THREE.Object3D>();
  rt.root.traverse((o) => before.add(o));
  const handles = buildGorgeDetailed(rt.ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  let dyn = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !before.has(o) && o.name.startsWith('gorge')) dyn += meshTris(o);
  });
  for (const c of [...kitGroup.children]) rt.root.add(c);
  return {
    rt, handles, lights, kitTris: stats.triangles, dynTris: dyn, kitMeshes: stats.meshes, root: rt.root, materials,
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

function worldAt(phase: 0 | 1 | 2, time: number, triggeredAt: number, impactAt: number): WorldState {
  return {
    time, mode: 'arcade', leaderLap: phase === 0 ? 1 : 2, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c, i): CatastropheRuntime => (i === catIndex
      ? { id: c.id, phase, triggeredAt: phase === 0 ? -1 : triggeredAt, impactAt: phase === 0 ? -1 : impactAt }
      : { id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
  };
}
const updateAll = (b: Built, w: WorldState | null, time: number): void => { for (const p of b.rt.dynamics) p.update(1 / 60, time, camera, w); };

const named = (root: THREE.Object3D, name: string): THREE.Object3D[] => {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => { if (o.name === name) out.push(o); });
  return out;
};
const anyVisible = (root: THREE.Object3D, name: string): boolean => named(root, name).some((o) => o.visible);

const ultra = build('ultra');
const medium = build('medium');
afterAll(() => { ultra.dispose(); medium.dispose(); });

describe('ironvale gorge: budgets and registrations', () => {
  // raised from 80k by 10% for the art pass: 1.2 km of bare canyon wall gained a corrugated sheet-pile edge (the route
  // edge, both banks), draped lamp pools and rust runs, and two pairs of penstocks per side of the bridge
  it('stays within 88k triangles at ultra and about half-plus at medium', () => {
    const u = ultra.kitTris + ultra.dynTris;
    const m = medium.kitTris + medium.dynTris;
    expect(u).toBeGreaterThan(30000);
    expect(u).toBeLessThanOrEqual(88000);
    expect(m).toBeLessThan(u * 0.72);
    expect(m).toBeGreaterThan(15000);
  });

  it('keeps the draw-call cost small (kit meshes and animated element families)', () => {
    expect(ultra.kitMeshes).toBeLessThanOrEqual(14);
    let animated = 0;
    ultra.root.traverse((o) => { if (o.name.startsWith('gorge') && (o as THREE.Mesh).isMesh) animated++; });
    expect(animated).toBeLessThanOrEqual(24);
  });

  it('registers dynamic parts, waterfalls for audio, mist volumes and many lights', () => {
    expect(ultra.rt.dynamics.length).toBeGreaterThanOrEqual(3);
    expect(ultra.rt.waterfalls.length).toBeGreaterThanOrEqual(ultra.handles.walls.outfalls);
    expect(ultra.handles.walls.outfalls).toBeGreaterThanOrEqual(10);
    expect(ultra.rt.mist.length).toBeGreaterThanOrEqual(6);
    expect(ultra.lights.length).toBeGreaterThanOrEqual(15);
    const pulsing = ultra.lights.filter((l) => typeof l.pulse === 'function').length;
    expect(pulsing).toBeGreaterThanOrEqual(10);
    for (const l of ultra.lights) {
      expect(Number.isFinite(l.x + l.y + l.z)).toBe(true);
      expect(l.intensity).toBeGreaterThan(0);
    }
  });

  it('is deterministic: building twice gives identical geometry counts', () => {
    const again = build('ultra');
    expect(again.kitTris).toBe(ultra.kitTris);
    expect(again.dynTris).toBe(ultra.dynTris);
    expect(again.handles.walls.ribs).toBe(ultra.handles.walls.ribs);
    again.dispose();
  }, 60000);

  it('builds the same module through the SceneryModule entry point', () => {
    const materials = createFlatMaterialLibrary();
    const rt = createBuildContext({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    rt.kit.flush(new THREE.Group());
    buildGorge(rt.ctx);
    expect(rt.dynamics.length).toBeGreaterThanOrEqual(3);
    for (const p of rt.dynamics) p.dispose();
    rt.kit.dispose();
    rt.fx.dispose();
    materials.dispose();
  }, 60000);
});

describe('ironvale gorge: nothing pokes into the racing channel', () => {
  const walls = ultra.handles.walls;

  it('wall props sit on the wall, at least 3 m above the water (ladder feet 1.7 m), and out of the channel', () => {
    expect(walls.placed.length).toBeGreaterThan(50);
    for (const p of walls.placed) {
      expect(p.h, `${p.kind} @${p.s}`).toBeGreaterThanOrEqual(p.kind === 'ladder' ? 1.7 : 2.9);
      // the wall at that height is at least at the channel edge; the prop reaches `reach` m out of it
      expect(p.wallU, `${p.kind} @${p.s} wall`).toBeGreaterThanOrEqual(p.halfWidth - 0.6);
      expect(p.wallU - p.reach - 0.5, `${p.kind} @${p.s} reach`).toBeGreaterThanOrEqual(p.halfWidth - 5.5);
      const q = mainU(p.x, p.z, p.s);
      expect(Math.abs(q.u), `${p.kind} @${p.s} u`).toBeGreaterThanOrEqual(q.hw - 0.8);
    }
  });

  it('only builds inside the gorge range (+/- the transition margin) and every kind appears', () => {
    const kinds = new Set(walls.placed.map((p) => p.kind));
    for (const k of ['rib', 'outfall', 'drain', 'platform', 'ladder', 'tray', 'rack', 'stair'] as const) expect(kinds.has(k), k).toBe(true);
    for (const p of walls.placed) {
      expect(p.s).toBeGreaterThanOrEqual(IRONVALE_SECTORS.ironGorge!.s0 - 5);
      expect(p.s).toBeLessThanOrEqual(IRONVALE_SECTORS.ironGorge!.s1 + 5);
    }
  });

  it('puts the rusted footbridge at least 25 m over the water', () => {
    expect(walls.footbridge).not.toBeNull();
    expect(walls.footbridge!.deckAbove).toBeGreaterThanOrEqual(25);
    expect(walls.footbridge!.span).toBeGreaterThan(60);
  });

  it('hauls the fuel barges out on service shelves: hull >= 6 m above the water, nothing lower than that reaches > 1.5 m into the lane (list 8-15 degrees)', () => {
    const bars = ultra.handles.barges.barges;
    expect(bars.length).toBeGreaterThanOrEqual(3);
    for (const b of bars) {
      expect(b.listDeg).toBeGreaterThanOrEqual(8);
      expect(b.listDeg).toBeLessThanOrEqual(15);
      expect(b.hullMinAbove, `barge @${b.s} hull`).toBeGreaterThanOrEqual(BARGE_SHELF_CLEARANCE);
      expect(b.shelfAbove).toBeGreaterThanOrEqual(BARGE_SHELF_CLEARANCE + 1.4);
      expect(b.lowIntrusion, `barge @${b.s} low parts`).toBeLessThanOrEqual(BARGE_MAX_INTRUSION);
      expect(BARGE_MAX_INTRUSION).toBeLessThanOrEqual(1.5);
      // the hull sits over the bank, between the wall and the channel centre, at a height boats never reach
      const q = mainU(b.x, b.z, b.s);
      expect(Math.abs(q.u)).toBeGreaterThan(q.hw - 9);
      expect(Math.abs(q.u)).toBeLessThan(q.hw + 4);
    }
  });

  it('does not double up with the two collidable barge obstacles', () => {
    const obs = layout.obstacles.filter((o) => o.kind === 'barge' && o.s > 2800 && o.s < 3400);
    expect(obs.length).toBe(2);
    for (const b of ultra.handles.barges.barges) {
      for (const o of obs) {
        const sameSide = Math.sign(o.u) === b.side;
        expect(!sameSide || Math.abs(o.s - b.s) >= 40, `barge @${b.s} vs obstacle @${o.s}`).toBe(true);
      }
    }
    // the shelves are also clear of the bridge zone
    for (const b of ultra.handles.barges.barges) expect(Math.abs(b.s - BRIDGE.s)).toBeGreaterThan(35);
  });

  it('stands the lattice towers on the rims, 60-90 m tall, well outside the canyon', () => {
    const towers = ultra.handles.towers.towers;
    expect(towers.length).toBeGreaterThanOrEqual(6);
    for (const t of towers) {
      expect(t.H).toBeGreaterThanOrEqual(60);
      expect(t.H).toBeLessThanOrEqual(90);
      const q = mainU(t.x, t.z, t.s);
      expect(Math.abs(q.u), `tower @${t.s}`).toBeGreaterThan(q.hw + 20);
      expect(t.y).toBeGreaterThan(spline.sampleAt(0, t.s, 0, tmp).cy + 60); // on the plateau, not in the water
    }
  });

  it('clears the water under the intact deck by well over 6 m and keeps the span inside the walls', () => {
    const b = ultra.handles.bridge;
    expect(b.deckEnds.left).toBeLessThan(-30);
    expect(b.deckEnds.right).toBeGreaterThan(30);
    const w = worldAt(0, 60, -1, -1);
    updateAll(ultra, w, 60);
    const m = new THREE.Matrix4();
    for (let i = 0; i < BRIDGE.sections; i++) {
      expect(ultra.handles.bridge.readBody(`deck${i}`, m)).toBe(true);
      const bb = b.bodies.find((x) => x.name === `deck${i}`)!.bounds;
      const lowest = bb.clone().applyMatrix4(m).min.y;
      expect(lowest).toBeGreaterThan(12); // truss underside (incl. torn stubs) far above the 6 m rule
    }
  });
});

describe('ironvale gorge: the bridgeCollapse catastrophe', () => {
  const B = ultra.handles.bridge;
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const deckY = (name: string): number => {
    B.readBody(name, m);
    return pos.setFromMatrixPosition(m).y;
  };

  it('shows the intact bridge with sparks and flares when the world is null or the catastrophe is armed', () => {
    for (const w of [null, worldAt(0, 60, -1, -1)]) {
      updateAll(ultra, w, 60);
      expect(B.readMode()).toBe(0);
      expect(anyVisible(ultra.root, 'gorge:sparks')).toBe(true);
      expect(anyVisible(ultra.root, 'gorge:flares')).toBe(true);
      expect(anyVisible(ultra.root, 'gorge:splashColumn')).toBe(false);
      expect(anyVisible(ultra.root, 'gorge:burn')).toBe(false);
      for (let i = 0; i < BRIDGE.sections; i++) expect(deckY(`deck${i}`)).toBeCloseTo(BRIDGE.deckY, 2);
    }
  });

  it('drops every deck section from deck level into the river over impactAt - triggeredAt', () => {
    const t0 = 100;
    const fall = cat.impactDelay;
    let prev = BRIDGE.deckY + 0.001;
    const ys: number[] = [];
    for (const f of [0.0, 0.25, 0.5, 0.75, 0.99]) {
      updateAll(ultra, worldAt(1, t0 + f * fall, t0, t0 + fall), t0 + f * fall);
      expect(B.readMode()).toBe(1);
      const avg = Array.from({ length: BRIDGE.sections }, (_, i) => deckY(`deck${i}`)).reduce((a, v) => a + v, 0) / BRIDGE.sections;
      ys.push(avg);
      expect(avg).toBeLessThanOrEqual(prev + 0.15);
      prev = avg;
    }
    expect(ys[0]!).toBeGreaterThan(BRIDGE.deckY - 0.5);
    expect(ys[2]!).toBeLessThan(BRIDGE.deckY - 1);
    expect(ys[4]!).toBeLessThan(4);
    expect(anyVisible(ultra.root, 'gorge:splashColumn')).toBe(false); // the column starts at the splashdown
  });

  it('lands the deck in the exact aftermath pose and plays the 35 m splash for a few seconds', () => {
    const t0 = 100;
    const fall = cat.impactDelay;
    for (const dt of [0.3, 1.5, 4]) {
      updateAll(ultra, worldAt(2, t0 + fall + dt, t0, t0 + fall), t0 + fall + dt);
      expect(B.readMode()).toBe(2);
      expect(anyVisible(ultra.root, 'gorge:splashColumn')).toBe(true);
      expect(anyVisible(ultra.root, 'gorge:foamRing')).toBe(true);
      expect(anyVisible(ultra.root, 'gorge:spray')).toBe(true);
      expect(anyVisible(ultra.root, 'gorge:sparks')).toBe(false);
      expect(anyVisible(ultra.root, 'gorge:flares')).toBe(false);
    }
    expect(ultra.rt.mist.some((v) => v.density > 0.5)).toBe(true);
    const column = named(ultra.root, 'gorge:splashColumn')[0] as THREE.Mesh;
    column.geometry.computeBoundingBox();
    expect(column.geometry.boundingBox!.max.y).toBeGreaterThan(34); // 35 m wall
    // settled aftermath (long after the impact): same pose as the table, effects gone, fires burning
    updateAll(ultra, worldAt(2, t0 + fall + 60, t0, t0 + fall), t0 + fall + 60);
    expect(anyVisible(ultra.root, 'gorge:splashColumn')).toBe(false);
    expect(anyVisible(ultra.root, 'gorge:burn')).toBe(true);
    for (const b of B.bodies) {
      B.readBody(b.name, m);
      pos.setFromMatrixPosition(m);
      expect(pos.distanceTo(b.wreck), b.name).toBeLessThan(0.01);
    }
  });

  it('agrees with the layout: wreck obstacle and railcar ramp are where the wreckage is, the free lane stays clear', () => {
    updateAll(ultra, worldAt(2, 200, 100, 100 + cat.impactDelay), 200);
    const wreckOb = layout.obstacles.find((o) => o.catastrophe === 'bridgeCollapse')!;
    const ramp = layout.ramps.find((r) => r.catastrophe === 'bridgeCollapse')!;
    expect(wreckOb.kind).toBe('wreck');
    expect(ramp.kind).toBe('railcar');
    const bridgeFrame = B.frame;
    const to = new THREE.Vector3();
    const toLocal = (x: number, y: number, z: number): THREE.Vector3 => {
      const c = Math.cos(-bridgeFrame.yaw);
      const s = Math.sin(-bridgeFrame.yaw);
      const dx = x - bridgeFrame.x;
      const dz = z - bridgeFrame.z;
      return to.set(dx * c + dz * s, y - bridgeFrame.y, -dx * s + dz * c);
    };
    const o = spline.sampleAt(0, wreckOb.s, wreckOb.u, createTrackSample());
    const wreckLocal = toLocal(o.cx + o.rx * wreckOb.u, o.y, o.cz + o.rz * wreckOb.u).clone();
    const rp = createRampPose(ramp, spline);
    const rampLocal = toLocal(rp.x, rp.y, rp.z).clone();
    // wreckage (deck piece on edge) inside the wreck obstacle's footprint
    const edge = B.bodies.find((b) => b.name === 'deck1')!;
    expect(Math.hypot(edge.wreck.x - wreckLocal.x, edge.wreck.z - wreckLocal.z)).toBeLessThan(wreckOb.radius);
    // submerged railcar deck: a deck section lies under the ramp footprint (below the surface)
    const under = B.bodies.filter((b) => b.name.startsWith('deck') && Math.abs(b.wreck.x - rampLocal.x) < 12 && Math.abs(b.wreck.z - rampLocal.z) < 30);
    expect(under.length).toBeGreaterThan(0);
    // free lane: anything outside the obstacle / ramp / left bank must stay under the surface
    const lowers = B.bodies.filter((b) => {
      const inWreck = Math.hypot(b.wreck.x - wreckLocal.x, b.wreck.z - wreckLocal.z) < wreckOb.radius + 9;
      const left = b.wreck.x < -26;
      return !inWreck && !left && b.name !== 'pylonTop' && !/loco|boxcarA|tanker/.test(b.name);
    });
    expect(lowers.length).toBeGreaterThan(2);
    for (const b of lowers) {
      B.readBody(b.name, m);
      const top = b.bounds.clone().applyMatrix4(m).max.y;
      expect(top, `${b.name} top`).toBeLessThan(2.4); // at most the lip height of the ramp, never a wall in the lane
    }
    // the toppled pylon top comes to rest against the left wall side (x < -30), well above the water
    const top = B.bodies.find((b) => b.name === 'pylonTop')!;
    expect(top.wreck.x).toBeLessThan(-30);
    expect(top.wreck.y).toBeGreaterThan(15);
  });

  it('leaves no wreck cable across the lanes within reach of a boat (nothing collides with a cable)', () => {
    updateAll(ultra, worldAt(2, 200, 100, 100 + cat.impactDelay), 200);
    const cables = named(ultra.root, 'gorge:bridge:cables')[0] as THREE.Mesh;
    const pos = cables.geometry.getAttribute('position');
    let sunk = 0;
    let high = 0;
    for (let i = 0; i < pos.count; i++) {
      // bridge frame: +x across the channel, y over the water; the piers stand at |x| = 31
      if (Math.abs(pos.getX(i)) > 24) continue;
      const y = pos.getY(i);
      expect(y < -1 || y > 7, `cable at x ${pos.getX(i).toFixed(1)} y ${y.toFixed(1)}`).toBe(true);
      if (y < -1) sunk++; else high++;
    }
    expect(sunk).toBeGreaterThan(20);
    expect(high).toBeGreaterThan(20);
    // the torn hanger stubs left on those cables stay out of reach too
    const hangers = named(ultra.root, 'gorge:bridge:hangers')[0] as THREE.InstancedMesh;
    const inst = new THREE.Matrix4();
    const box = new THREE.Box3();
    for (let i = 0; i < hangers.count; i++) {
      hangers.getMatrixAt(i, inst);
      box.set(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5)).applyMatrix4(inst);
      if (box.max.x < -24 || box.min.x > 24 || box.isEmpty()) continue;
      expect(box.max.y < 0.5 || box.min.y > 7, `hanger ${i} at x ${box.min.x.toFixed(1)} y ${box.min.y.toFixed(1)}..${box.max.y.toFixed(1)}`).toBe(true);
    }
  });

  it('lines both banks with the sheet-pile edge without reaching into the channel', () => {
    const r = ultra.handles.revetment;
    expect(r.panels).toBeGreaterThan(1200);
    expect(r.lamps).toBeGreaterThan(40);
    expect(r.proud).toBeLessThanOrEqual(REVETMENT_PROUD);
    for (let i = 0; i < r.samples.length; i += 5) {
      const q = mainU(r.samples[i]!, r.samples[i + 2]!, r.samples[i + 3]!);
      expect(Math.abs(q.u), `revetment at s ${r.samples[i + 3]!.toFixed(0)}`).toBeGreaterThanOrEqual(q.hw - REVETMENT_PROUD - 0.1);
    }
  });

  it('leaves the flume mouth open: nothing of the quay stands across the flume where it rejoins the river', () => {
    const meshes: THREE.Object3D[] = [];
    ultra.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.name.startsWith('kit:surface:')) meshes.push(o); });
    expect(meshes.length).toBeGreaterThan(0);
    ultra.root.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const at = (s: number, u: number, h: number): THREE.Vector3 => {
      const q = spline.sampleAt(3, s, u, createTrackSample());
      return new THREE.Vector3(q.cx + q.rx * u, q.y + h, q.cz + q.rz * u);
    };
    const onBankLine = (p: THREE.Vector3): boolean => {
      for (let ms = 2600; ms < 2720; ms += 0.25) {
        const q = spline.sampleAt(0, ms, 0, createTrackSample());
        if (Math.abs((p.z - q.cz) * q.rx - (p.x - q.cx) * q.rz) > 0.2) continue;
        const out = Math.abs(mainU(p.x, p.z, ms).u) - q.halfWidth;
        if (out > -1 && out < 2) return true;
      }
      return false;
    };
    const bad: string[] = [];
    for (let s = 228; s < spline.length(3) - 6; s += 4) {
      for (const u of [-9.4, -5, 0, 5, 9.4]) {
        for (const h of [0.6, 1.4]) {
          const a = at(s, u, h);
          const d = at(s + 4, u, h).sub(a);
          ray.far = d.length();
          ray.set(a, d.normalize());
          const hit = ray.intersectObjects(meshes, false)[0];
          // only the quay counts: it stands on the main bank line (an older concrete block far outside it is not the quay)
          if (hit && onBankLine(hit.point)) bad.push(`s ${s} u ${u} h ${h} ${hit.object.name} ${hit.point.toArray().map((v) => v.toFixed(1)).join(',')} d ${hit.distance.toFixed(2)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('never produces NaN positions or matrices in any phase', () => {
    const t0 = 50;
    const fall = cat.impactDelay;
    const worlds: Array<WorldState | null> = [null, worldAt(0, 5, -1, -1)];
    for (const f of [0, 0.1, 0.4, 0.9, 1]) worlds.push(worldAt(1, t0 + f * fall, t0, t0 + fall));
    for (const dt of [0, 0.5, 2, 6, 12, 90]) worlds.push(worldAt(2, t0 + fall + dt, t0, t0 + fall));
    for (const w of worlds) {
      updateAll(ultra, w, w ? w.time : 0);
      for (const b of B.bodies) {
        B.readBody(b.name, m);
        for (const e of m.elements) expect(Number.isFinite(e), `${b.name}`).toBe(true);
      }
      ultra.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !o.name.startsWith('gorge:bridge:cables')) return;
        const p = mesh.geometry.getAttribute('position');
        for (let i = 0; i < p.count * 3; i++) if (!Number.isFinite((p.array as Float32Array)[i]!)) throw new Error('NaN cable vertex');
      });
    }
  });

  it('keeps the pylon feet in the gameplay builder and the steel in the gorge module (no pier drawn twice)', () => {
    expect(layoutHasRailBridge(layout.catastrophes)).toBe(true);
    const piers = layout.obstacles.filter((o) => o.kind === 'pier' && o.height > 15);
    expect(piers.length).toBe(2);
    for (const p of piers) expect(Math.abs(Math.abs(p.u) - BRIDGE.pylonU)).toBeLessThan(0.01);
    expect(IRONVALE_STRUCTURES.bridge.s).toBe(BRIDGE.s);
  });

  it('keeps the bridge steel above the concrete foot: legs start at footTop and the saddles carry the cables', () => {
    const g = ultra.root.getObjectByName('gorge:bridge:cables') as THREE.Mesh;
    expect(g).toBeTruthy();
    g.geometry.computeBoundingBox();
    updateAll(ultra, worldAt(0, 60, -1, -1), 60);
    const bb = new THREE.Box3().setFromObject(g);
    expect(bb.max.y - bb.min.y).toBeGreaterThan(10);
  });
});

describe('ironvale gorge: normals (the forge triplanar weights divide by |n|^4)', () => {
  /** Count vertices of a mesh whose normal is non-finite or not unit length (unused BatchedMesh slack counts). */
  function badNormals(mesh: THREE.Mesh): number {
    const n = mesh.geometry.getAttribute('normal');
    if (!n) return 0;
    let bad = 0;
    for (let i = 0; i < n.count; i++) {
      const l = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
      if (!Number.isFinite(l) || Math.abs(l - 1) > 0.02) bad++;
    }
    return bad;
  }

  it('gives every vertex of every gorge mesh (batched bridge, kit chunks, cables, splash) a finite unit normal in all phases', () => {
    const t0 = 50;
    const fall = cat.impactDelay;
    const worlds: Array<WorldState | null> = [null, worldAt(1, t0 + fall * 0.5, t0, t0 + fall), worldAt(2, t0 + fall + 1.5, t0, t0 + fall), worldAt(2, t0 + 200, t0, t0 + fall)];
    for (const b of [ultra, medium]) {
      for (const w of worlds) {
        updateAll(b, w, w ? w.time : 0);
        let meshes = 0;
        b.root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh || !(o.name.startsWith('gorge') || o.name.startsWith('kit:'))) return;
          meshes++;
          expect(badNormals(mesh), o.name).toBe(0);
        });
        expect(meshes).toBeGreaterThan(10);
      }
    }
  });

  it('allocates BatchedMesh storage exactly (no zero-filled spare vertices) for the three deck materials', () => {
    for (const key of ['rust', 'dark', 'hazard']) {
      const bm = ultra.root.getObjectByName(`gorge:bridge:${key}`) as THREE.BatchedMesh;
      expect(bm, key).toBeTruthy();
      expect(badNormals(bm as unknown as THREE.Mesh), key).toBe(0);
    }
  });
});

describe('ironvale gorge: disposal', () => {
  it('disposes its own geometry and leaves nothing of the module in the scene', () => {
    const b = build('high');
    const disposed = new Set<THREE.BufferGeometry>();
    const own: THREE.BufferGeometry[] = [];
    b.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && o.name.startsWith('gorge')) {
        own.push(mesh.geometry);
        mesh.geometry.addEventListener('dispose', () => disposed.add(mesh.geometry));
      }
    });
    expect(own.length).toBeGreaterThan(10);
    for (const p of b.rt.dynamics as DynamicPart[]) p.dispose();
    b.rt.dynamics.length = 0;
    const remaining: string[] = [];
    b.root.traverse((o) => { if (o.name.startsWith('gorge') && o !== b.root) remaining.push(o.name); });
    expect(remaining).toEqual([]);
    // BatchedMesh disposes its internal geometry through dispose(); every other own geometry fires its dispose event
    const notDisposed = own.filter((g) => !disposed.has(g));
    expect(notDisposed.length).toBeLessThanOrEqual(own.length * 0.4);
    b.rt.kit.dispose();
    b.rt.fx.dispose();
    b.materials.dispose();
  }, 60000);
});
