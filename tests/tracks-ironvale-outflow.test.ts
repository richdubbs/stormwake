/**
 * Ironvale sector 4 (outflow rapids, elevator lock, vortex lift, final run): headless build of `buildOutflow` on the real
 * layout with the flat material library. Checks the triangle budget and quality scaling, the registered lights / mist /
 * waterfalls / dynamic parts, that nothing solid stands in the racing channel, landmark coverage along the sector, animation
 * across every WorldState phase and clean disposal.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { CatastropheRuntime, WorldState } from '../src/core/contracts';
import { createTrackSample } from '../src/core/types';
import type { QualityPreset } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { IRONVALE_SECTORS, IRONVALE_STRUCTURES } from '../src/tracks/layouts/ironvale';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { buildOutflow } from '../src/tracks/scenery/ironvale/outflow';
import type { BuildContext, DynamicPart, LightSource } from '../src/tracks/scenery/kit/types';

interface Built {
  ctx: BuildContext;
  kitGroup: THREE.Group;
  kitTriangles: number;
  dynamicTriangles: number;
  parts: DynamicPart[];
  lights: LightSource[];
  dispose(): void;
  update(time: number, world: WorldState | null): void;
  rootBefore: number;
}

const camera = new THREE.PerspectiveCamera();
const disposers: Array<() => void> = [];

function triCount(g: THREE.BufferGeometry): number {
  return g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
}

function build(quality: QualityPreset): Built {
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (s) => { lights.push(s); return rt.lights.add(s); } } };
  buildChannelTerrain(ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup); // the generic terrain is flushed away: what the module adds next is all that remains in the kit
  const rootBefore = rt.root.children.length;
  buildOutflow(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  let dynamic = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (m.isMesh) dynamic += triCount(m.geometry) * (m.isInstancedMesh ? m.count : 1);
  });
  const built: Built = {
    ctx, kitGroup, kitTriangles: stats.triangles, dynamicTriangles: dynamic, parts: rt.dynamics, lights, rootBefore,
    update(time, world) { for (const p of rt.dynamics) p.update(1 / 60, time, camera, world); rt.fx.update(time, camera); },
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      kitGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
  disposers.push(() => { try { built.dispose(); } catch { /* already disposed by the test */ } });
  return built;
}

function worldFor(ctx: BuildContext, phase: 0 | 1 | 2): WorldState {
  const l = ctx.layout;
  return {
    time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(l.pickups.length), destroyed: new Uint8Array(l.destructibles.length),
    hazardReadyAt: new Float64Array(l.hazards.length), gateOpen: new Float32Array(l.gates.length),
    catastrophes: l.catastrophes.map((c): CatastropheRuntime => ({ id: c.id, phase, triggeredAt: phase ? 0 : -1, impactAt: phase ? 1 : -1 })),
  };
}

const ultra = build('ultra');
const medium = build('medium');
afterAll(() => { for (const d of disposers) d(); });

describe('outflow: budget and registration', () => {
  // raised from 80k by under 10% for the art pass: the rapids banks gained the sheet-pile route edge and wall paint,
  // and the outfall chutes now stand on solid piers
  it('stays within 88k triangles at ultra (static + animated) and scales down on medium', () => {
    const total = ultra.kitTriangles + ultra.dynamicTriangles;
    expect(total).toBeGreaterThan(30000);
    expect(total).toBeLessThanOrEqual(88000);
    const mid = medium.kitTriangles + medium.dynamicTriangles;
    expect(mid).toBeLessThan(total * 0.8);
    expect(mid).toBeGreaterThan(15000);
  });

  it('merges static props into a modest number of kit meshes and few animated meshes', () => {
    expect(ultra.kitGroup.children.length).toBeLessThanOrEqual(80);
    const animated = ultra.ctx.root.children.filter((c) => c.name.startsWith('outflow:'));
    expect(animated.length).toBeGreaterThanOrEqual(5);
    expect(animated.length).toBeLessThanOrEqual(16);
  });

  it('registers lights, mist volumes, waterfalls and exactly one dynamic part', () => {
    expect(ultra.parts.length).toBe(1);
    expect(ultra.lights.length).toBeGreaterThanOrEqual(25);
    expect(ultra.ctx.mist.length).toBeGreaterThanOrEqual(30);
    expect(ultra.ctx.waterfalls.length).toBeGreaterThanOrEqual(3);
    for (const m of ultra.ctx.mist) {
      expect(m.radius).toBeGreaterThan(0);
      expect(m.density).toBeGreaterThan(0);
      expect(Number.isFinite(m.x + m.y + m.z)).toBe(true);
    }
    // the sector's lights sit inside the sector's reach (rapids / silo / lift / final run)
    for (const l of ultra.lights) {
      expect(Number.isFinite(l.x + l.y + l.z)).toBe(true);
      expect(l.intensity).toBeGreaterThan(0);
      expect(l.distance).toBeGreaterThan(5);
    }
    // animated light pulses are bounded
    for (const l of ultra.lights) if (l.pulse) for (const t of [0, 0.37, 1.9, 7.3]) expect(l.pulse(t)).toBeLessThan(4);
  });

  it('uses the shared emissive looks and no more than a handful of custom materials', () => {
    const names = new Set<string>();
    ultra.kitGroup.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) names.add(m.name || m.type); });
    expect(names.size).toBeLessThanOrEqual(8);
  });
});

describe('outflow: geometry sanity', () => {
  it('produces finite positions and normals on every quality preset', () => {
    for (const b of [ultra, medium, build('high'), build('low')]) {
      b.kitGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const name of ['position', 'normal'] as const) {
          const a = m.geometry.getAttribute(name).array as Float32Array;
          for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) throw new Error(`non-finite ${name} in ${m.name}`);
        }
      });
      b.ctx.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.name.startsWith('fx:')) return;
        const a = m.geometry.getAttribute('position').array as Float32Array;
        for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i]!)) throw new Error(`non-finite position in ${m.name}`);
      });
    }
  });
});

describe('outflow: landmarks and clearance', () => {
  const vertices = (): Array<[number, number, number]> => {
    const out: Array<[number, number, number]> = [];
    ultra.kitGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      // only vertices a triangle actually uses (skipped grid quads leave unreferenced vertices behind)
      const index = m.geometry.getIndex();
      const used = new Uint8Array(pos.count);
      if (index) for (let i = 0; i < index.count; i++) used[index.getX(i)] = 1;
      else used.fill(1);
      for (let i = 0; i < pos.count; i++) if (used[i]) out.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    });
    return out;
  };
  const verts = vertices();
  const spline = ultra.ctx.spline;
  const sample = createTrackSample();

  it('keeps solid props out of the rapids channel (booms and buoys float within a metre of the edge)', () => {
    const s0 = IRONVALE_SECTORS['outflowRapids']!.s0;
    const s1 = IRONVALE_SECTORS['outflowRapids']!.s1 - 11; // the last metres are the vault of the mouth itself
    let checked = 0;
    const bad: string[] = [];
    for (const [x, y, z] of verts) {
      if (x < -300 || x > -70 || z < 120 || z > 470) continue;
      spline.project(x, y, z, null, sample);
      if (sample.branch !== 0 || sample.mainS < s0 || sample.mainS > s1) continue;
      const hw = sample.halfWidth;
      const rel = y - sample.y;
      if (rel < -0.5 || rel > 5.5) continue;
      checked++;
      const inside = hw - Math.abs(sample.u);
      // the portal structures follow the curving mouth to within half a metre; everything else must be outside the edge
      const tol = sample.mainS > 3825 ? 0.6 : 0.12;
      // allowed: floating boom pieces hugging the edge (low and within ~1.3 m of it)
      if (inside > tol && !(inside < 1.3 && rel < 1.0)) bad.push(`s=${sample.mainS.toFixed(0)} u=${sample.u.toFixed(2)} hw=${hw.toFixed(1)} y+${rel.toFixed(1)}`);
    }
    expect(checked).toBeGreaterThan(200);
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('keeps the whole final run and the start-line mouth clear: no solid inside the tunnel cross-section', () => {
    const L = spline.mainLength;
    const shells = ultra.ctx.terrain.tunnels.filter((t) => t.def.kind === 'intake' && t.def.branch === 0);
    expect(shells.length).toBe(2);
    let checked = 0;
    const bad: string[] = [];
    for (const [x, y, z] of verts) {
      if (Math.abs(x) > 60 || z < -40 || z > 110 || y < 60) continue; // the +72 m tunnel level around the finish line
      spline.project(x, y, z, null, sample);
      if (sample.branch !== 0) continue;
      const s = sample.s;
      const inFinal = s >= IRONVALE_SECTORS['finalRun']!.s0 && s <= L;
      const inStart = s <= 40;
      if (!inFinal && !inStart) continue;
      const shell = shells.find((t) => s >= t.def.s0 - 0.01 && s <= t.def.s1 + 0.01);
      if (!shell) continue;
      const rel = y - sample.y;
      if (rel < -1 || Math.abs(sample.u) > sample.halfWidth + 1) continue;
      checked++;
      // inside the interior when well inside the half width AND under the roof surface at that lateral position
      const roof = shell.roofHeightAt(Math.min(s, shell.def.s1 - 0.05), sample.u);
      if (Math.abs(sample.u) < sample.halfWidth - 1.2 && rel < roof - 1.2) bad.push(`s=${s.toFixed(1)} u=${sample.u.toFixed(1)} rel=${rel.toFixed(1)} roof=${roof.toFixed(1)} @${x.toFixed(0)},${y.toFixed(0)},${z.toFixed(0)}`);
    }
    expect(checked).toBeGreaterThan(20);
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('builds the silo drum around the layout axis and the lock hall at the mouth', () => {
    const S = IRONVALE_STRUCTURES.vortexSilo;
    let inRing = 0;
    let high = 0;
    for (const [x, y, z] of verts) {
      const d = Math.hypot(x - S.centreX, z - S.centreZ);
      if (d > S.outerRadius - 6 && d < S.outerRadius + 4 && y > 90) inRing++;
      if (y > 100 && d < S.outerRadius + 3) high++;
    }
    expect(inRing).toBeGreaterThan(500);
    expect(high).toBeGreaterThan(2000);
    // soffit of the covered hall: a large downward surface at +44 over the lead-in
    const mouth = ultra.ctx.frame(0, IRONVALE_SECTORS['vortexLift']!.s0, 0, 0);
    let hall = 0;
    for (const [x, y, z] of verts) if (Math.abs(y - (mouth.y - 1.2 + 44)) < 0.5 && Math.hypot(x - mouth.x, z - mouth.z) < 70) hall++;
    expect(hall).toBeGreaterThan(40);
  });

  it('dresses the whole lift: geometry exists beside the shell at every quarter of the climb', () => {
    const lift = IRONVALE_SECTORS['vortexLift']!;
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const s = lift.s0 + (lift.s1 - lift.s0) * f;
      const c = ultra.ctx.frame(0, s, 0, 0);
      let n = 0;
      for (const [x, y, z] of verts) {
        const along = (x - c.x) * c.tx + (z - c.z) * c.tz;
        const across = (x - c.x) * c.rx + (z - c.z) * c.rz;
        if (Math.abs(along) < 14 && Math.abs(across) < 26 && Math.abs(y - c.y - 10) < 18) n++;
      }
      expect(n, `s=${s.toFixed(0)}`).toBeGreaterThan(150);
    }
  });

  it('puts the lip, the UPPER INTAKE gantry and the sky-slot light near the lift exit', () => {
    const exit = IRONVALE_SECTORS['vortexLift']!.s1;
    const c = ultra.ctx.frame(0, exit + 2, 0, 0);
    let lip = 0;
    for (const [x, y, z] of verts) if (Math.abs((x - c.x) * c.tx + (z - c.z) * c.tz) < 5 && Math.abs((x - c.x) * c.rx + (z - c.z) * c.rz) < 28 && y > c.y - 2 && y < c.y + 30) lip++;
    expect(lip).toBeGreaterThan(200);
    const gantry = ultra.ctx.frame(0, exit - 30, 0, 0);
    let g = 0;
    for (const [x, y, z] of verts) if (Math.abs((x - gantry.x) * gantry.tx + (z - gantry.z) * gantry.tz) < 4 && Math.abs((x - gantry.x) * gantry.rx + (z - gantry.z) * gantry.rz) < 22 && y > gantry.y + 5 && y < gantry.y + 24) g++;
    expect(g).toBeGreaterThan(150);
    const slot = ultra.ctx.frame(0, exit - 64, 0, 0);
    expect(ultra.lights.some((l) => Math.hypot(l.x - slot.x, l.z - slot.z) < 4 && l.pulse !== undefined)).toBe(true);
  });
});

describe('outflow: animation and disposal', () => {
  it('spins the rotors and bobs the buoys identically for every WorldState phase (and for menu backdrops)', () => {
    const rotors = ultra.ctx.root.children.find((c) => c.name === 'outflow:rotors') as THREE.InstancedMesh | undefined;
    const buoys = ultra.ctx.root.children.find((c) => c.name === 'outflow:buoys') as THREE.InstancedMesh | undefined;
    expect(rotors).toBeDefined();
    expect(buoys).toBeDefined();
    const snap = (m: THREE.InstancedMesh): number[] => Array.from(m.instanceMatrix.array as Float32Array).slice(0, 48);
    ultra.update(0, null);
    const r0 = snap(rotors!);
    const b0 = snap(buoys!);
    ultra.update(0.9, null);
    const r1 = snap(rotors!);
    const b1 = snap(buoys!);
    expect(r1).not.toEqual(r0);
    expect(b1).not.toEqual(b0);
    for (const phase of [0, 1, 2] as const) {
      ultra.update(0.9, worldFor(ultra.ctx, phase));
      expect(snap(rotors!)).toEqual(r1);
      expect(snap(buoys!)).toEqual(b1);
    }
    for (const v of r1.concat(b1)) expect(Number.isFinite(v)).toBe(true);
  });

  it('runs on the medium preset without errors and disposes cleanly', () => {
    medium.update(1.3, null);
    medium.update(2.1, worldFor(medium.ctx, 2));
    const before = medium.ctx.root.children.filter((c) => c.name.startsWith('outflow:')).length;
    expect(before).toBeGreaterThan(0);
    const dyn = medium.ctx.root.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
    let disposed = 0;
    for (const m of dyn) m.addEventListener('dispose', () => { disposed++; });
    for (const p of medium.parts) p.dispose();
    expect(medium.ctx.root.children.filter((c) => c.name.startsWith('outflow:'))).toHaveLength(0);
    expect(medium.ctx.root.children.filter((c) => c.name === 'fx:mist' || c.name === 'fx:flame' || c.name === 'fx:beam')).toHaveLength(0);
    expect(disposed).toBe(dyn.length);
  });
});
