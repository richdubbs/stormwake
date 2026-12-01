/**
 * Hero rivals (the HIGH QUALITY knob), the dry dock's clean-up and the per-craft bow camera mounts. Headless: no
 * canvas, so livery atlases are the fallback textures and nothing is drawn.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BoatSet } from '../src/app/BoatSet';
import { DryDock } from '../src/app/DryDock';
import type { World } from '../src/app/World';
import { BOATS, BOAT_BY_ID } from '../src/boats/boatCatalog';
import { BoatVisual, createBoatVisual } from '../src/boats/BoatVisual';
import { liveMaterialCount } from '../src/boats/materials/boatMaterials';
import { liveryTextureCount } from '../src/boats/materials/liveryPainter';
import type { BoatVisualFrame } from '../src/core/contracts';
import { createBoatState } from '../src/core/state';
import type { BoatState } from '../src/core/types';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

const field = (n: number): BoatState[] => Array.from({ length: n }, (_, i) => {
  const boat = createBoatState(i, BOATS[i % BOATS.length]!);
  boat.liveryIndex = (i % 3) as BoatState['liveryIndex'];
  return boat;
});

const boost: BoatVisualFrame = {
  dt: 1 / 60, time: 2, morph: 1, overdrive: true, fuel01: 1, wetness: 0.4, steer: 0.2, throttle: 1,
  airborne: false, speed01: 0.9,
};

const visualsOf = (set: BoatSet) => set.visuals as BoatVisual[];
const overdrive = (set: BoatSet) => {
  for (const v of set.visuals) for (let i = 0; i < 40; i++) v.update(boost);
};
const trimCasts = (v: BoatVisual) => v.meshByGroup.trim?.castShadow ?? false;
const hazeShows = (v: BoatVisual) => v.meshByGroup.haze?.visible ?? false;

describe('hero rivals', () => {
  it('leaves the default mount as it was: a hero player, rival-detail rivals', () => {
    const set = new BoatSet();
    const scene = new THREE.Scene();
    set.mount(field(12), false, scene);
    overdrive(set);
    const [player, ...rivals] = visualsOf(set);
    expect(player!.detail).toBe('hero');
    expect(trimCasts(player!)).toBe(true);
    expect(hazeShows(player!)).toBe(true);
    for (const r of rivals) {
      expect(r.detail).toBe('rival');
      expect(r.meshByGroup.haze).toBeUndefined();
      expect(trimCasts(r)).toBe(false);
      expect(r.meshByGroup.paint!.castShadow).toBe(true);
    }
    set.dispose();
    expect(scene.children.length).toBe(0);
  });

  it('gives rivals the player model, but no trim shadows and no heat haze, even in Overdrive', () => {
    const set = new BoatSet();
    set.mount(field(12), false, new THREE.Scene(), true);
    overdrive(set);
    const [player, ...rivals] = visualsOf(set);
    expect(trimCasts(player!)).toBe(true);
    expect(hazeShows(player!)).toBe(true);
    for (const r of rivals) {
      expect(r.detail).toBe('hero');
      expect(trimCasts(r)).toBe(false);
      expect(hazeShows(r)).toBe(false);
      expect(r.meshByGroup.plume!.visible).toBe(true);
    }
    set.dispose();
  });

  it('keeps the rig and anchors of the same craft identical', () => {
    for (const spec of BOATS) {
      const a = createBoatVisual(spec, { livery: 0, detail: 'hero' });
      const b = createBoatVisual(spec, { livery: 0, detail: 'hero', playerExtras: false });
      expect(a.playerExtras).toBe(true); // the dry dock passes nothing, so it keeps the extras
      expect(b.playerExtras).toBe(false);
      expect(b.rig.parts.map((p) => p.name)).toEqual(a.rig.parts.map((p) => p.name));
      for (const key of ['sternAnchor', 'chineLeft', 'chineRight', 'cockpitAnchor'] as const) {
        expect(b[key].position.distanceTo(a[key].position), `${spec.id} ${key}`).toBe(0);
      }
      expect(b.nozzles.length).toBe(a.nozzles.length);
      a.dispose();
      b.dispose();
    }
  });

  it('adds nothing to the shared caches however often it is mounted, and frees it all', () => {
    const textures = liveryTextureCount();
    const materials = liveMaterialCount();
    const set = new BoatSet();
    const scene = new THREE.Scene();
    set.mount(field(12), false, scene, true);
    const afterOne = [liveryTextureCount(), liveMaterialCount()];
    const first = [...set.visuals];
    for (let i = 0; i < 5; i++) set.mount(field(12), false, scene, true);
    expect([liveryTextureCount(), liveMaterialCount()]).toEqual(afterOne);
    for (const v of set.visuals) expect(first).toContain(v); // reused, not rebuilt
    // Switching the knob off rebuilds the rivals and drops the hero ones.
    set.mount(field(12), false, scene, false);
    expect(visualsOf(set)[0]).toBe(first[0]);
    for (const v of visualsOf(set).slice(1)) expect(v.detail).toBe('rival');
    expect(scene.children.length).toBe(12);
    set.dispose();
    expect([liveryTextureCount(), liveMaterialCount()]).toEqual([textures, materials]);
  });

  it('keeps champion gold with the player, or takes one flag per boat id', () => {
    const set = new BoatSet();
    const scene = new THREE.Scene();
    set.mount(field(4), true, scene, true);
    expect(visualsOf(set).map((v) => v.gold)).toEqual([true, false, false, false]);
    set.mount(field(4), [false, false, true, false], scene);
    expect(visualsOf(set).map((v) => v.gold)).toEqual([false, false, true, false]);
    expect(visualsOf(set)[2]!.detail).toBe('rival');
    set.dispose();
  });

  it('never hands a hero rival to the player slot: the extras are part of the reuse key', () => {
    const set = new BoatSet();
    const scene = new THREE.Scene();
    const two = () => [createBoatState(0, BOATS[0]!), createBoatState(1, BOATS[0]!)];
    for (let i = 0; i < 3; i++) {
      set.mount(two(), false, scene, true);
      expect(visualsOf(set).map((v) => v.playerExtras)).toEqual([true, false]);
    }
    set.dispose();
  });

  it('gives the camera the live cockpit of the player, back at rest after a sync even from a craft left deployed', () => {
    const set = new BoatSet();
    const scene = new THREE.Scene();
    expect(set.bowMount()).toBeNull();
    for (const spec of BOATS) {
      const boats = [createBoatState(0, spec)];
      const rest = createBoatVisual(spec, { livery: 0, detail: 'hero' });
      set.mount(boats, false, scene);
      expect(set.bowMount()).toBe(set.visuals[0]!.cockpitAnchor.position);
      expect(set.bowMount()!.distanceTo(rest.cockpitAnchor.position), spec.id).toBe(0);
      overdrive(set);
      set.mount(boats, false, scene);
      set.sync(1, 0, 0);
      expect(set.bowMount()!.distanceTo(rest.cockpitAnchor.position), spec.id).toBeLessThan(1e-9);
      rest.dispose();
    }
    set.dispose();
  });
});

describe('dry dock', () => {
  it('leaves nothing behind in the scene after viewing every craft and livery', () => {
    const layout = createTestLayout();
    const spline = new TrackSpline(layout.branches);
    const scene = new THREE.Scene();
    const world = { scene, layout, spline, field: new WaterField(spline, TEST_WAVES) } as unknown as World;
    const dock = new DryDock();
    dock.show(world);
    for (const spec of BOATS) {
      for (let livery = 0; livery < 3; livery++) {
        dock.setBoat(spec.id, livery, false);
        expect(scene.children.length).toBe(1);
      }
    }
    dock.hide();
    expect(scene.children.length).toBe(0);
  });

  it('dispose() detaches a craft from its scene', () => {
    const scene = new THREE.Scene();
    const v = createBoatVisual(BOAT_BY_ID.valkyrie, { livery: 0, detail: 'rival' });
    scene.add(v.root);
    v.dispose();
    expect(v.root.parent).toBeNull();
    expect(scene.children.length).toBe(0);
  });
});

/**
 * The bow camera sits on the craft's own cockpit anchor, which moves with the part it is built on. From there,
 * stowed or in Overdrive, no surface may be close enough to clip, and the forward view must not start inside the hull (the materials are front-sided, so a back face means
 * the lens is inside a shell and the hull vanishes).
 */
describe('bow camera mounts', () => {
  const near = 2;
  const cases = BOATS.flatMap((b) => [[b.id, 'stowed', b] as const, [b.id, 'in Overdrive', b] as const]);

  it.each(cases)('%s %s: the lens is outside the hull', (_id, pose, spec) => {
    const v = createBoatVisual(spec, { livery: 0, detail: 'hero' });
    if (pose !== 'stowed') for (let i = 0; i < 60; i++) v.update(boost);
    const lens = v.cockpitAnchor.position.clone();
    const triangles: THREE.Triangle[] = [];
    const reach = new THREE.Sphere(lens, near);
    for (const mesh of v.meshes) {
      const group = mesh.name.split(':')[1];
      if (group === 'plume' || group === 'haze') continue;
      const position = mesh.geometry.getAttribute('position');
      const part = mesh.geometry.getAttribute('aPart');
      const index = mesh.geometry.index!;
      for (let i = 0; i < index.count; i += 3) {
        const corner = (k: number) => {
          const j = index.getX(i + k);
          return new THREE.Vector3().fromBufferAttribute(position, j).applyMatrix4(v.rig.matrices[part.getX(j)]!);
        };
        const triangle = new THREE.Triangle(corner(0), corner(1), corner(2));
        if (reach.intersectsBox(new THREE.Box3().setFromPoints([triangle.a, triangle.b, triangle.c]))) {
          triangles.push(triangle);
        }
      }
    }
    const closest = new THREE.Vector3();
    let nearest = Infinity;
    for (const t of triangles) nearest = Math.min(nearest, t.closestPointToPoint(lens, closest).distanceTo(lens));
    expect(nearest).toBeGreaterThan(0.6);

    // The camera's 16:9 view at 76 degrees, with its 3 degree downward trim.
    const tanV = Math.tan((38 * Math.PI) / 180);
    const trim = new THREE.Euler((-3 * Math.PI) / 180, 0, 0);
    const ray = new THREE.Ray(lens, new THREE.Vector3());
    const hit = new THREE.Vector3();
    const normal = new THREE.Vector3();
    let inside = 0;
    for (let iy = 0; iy < 14; iy++) {
      for (let ix = 0; ix < 24; ix++) {
        ray.direction.set(((ix + 0.5) / 12 - 1) * tanV * (16 / 9), (1 - (iy + 0.5) / 7) * tanV, -1).normalize()
          .applyEuler(trim);
        let first = near;
        let back = false;
        for (const t of triangles) {
          if (!ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
          const d = hit.distanceTo(lens);
          if (d < first) {
            first = d;
            back = t.getNormal(normal).dot(ray.direction) > 0;
          }
        }
        if (back) inside++;
      }
    }
    expect(inside).toBe(0);
    v.dispose();
  });
});
