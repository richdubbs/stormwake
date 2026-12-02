/**
 * Chase-camera clearance from the other boats (music-reactive course only): camera/rivalHulls.ts, ChaseCameraRig.setRivals
 * and CAMERA.rivals. A rival that overtakes through the camera must never leave a hull surface under the lens, nothing
 * may pop in or out (the camera moves, the boat does not), and a rig that was given no rivals behaves exactly as before.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createChaseCameraRig, type ChaseCameraRig } from '../src/camera/ChaseCameraRig';
import { rivalHullDistance, rivalHullMeshes } from '../src/camera/rivalHulls';
import { CAMERA } from '../src/camera/tuning';
import { EventBus } from '../src/core/EventBus';
import { createBoatState } from '../src/core/state';
import { KT, type BoatState, type WaterSampler } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';

const SPEC = BOATS[0]!;
const spline = new TrackSpline(createTestLayout().branches);

const flatWater: WaterSampler = {
  sample(_x, _y, _z, _t, _c, out) {
    out.height = 0;
    out.ny = 1;
    return out;
  },
};

/** A stand-in for a boat visual: a hull box (3 m wide, 1 m high, 8 m long) named as BoatVisual names its paint mesh. */
function makeRival(at: THREE.Vector3, meshName = 'rival:paint'): THREE.Group {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(3, 1, 8), new THREE.MeshBasicMaterial());
  mesh.name = meshName;
  root.add(mesh);
  root.position.copy(at);
  root.updateMatrixWorld(true);
  return root;
}

interface Rig {
  camera: THREE.PerspectiveCamera;
  rig: ChaseCameraRig;
}
function makeRig(): Rig {
  const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
  return { camera, rig: createChaseCameraRig(camera, new EventBus()) };
}

function straightBoat(): BoatState {
  const boat = createBoatState(0, SPEC);
  const speed = 60 * KT;
  boat.speed = speed;
  boat.forwardSpeed = speed;
  boat.velocity.set(0, 0, -speed);
  return boat;
}

/** Run `seconds` of 60 Hz frames on a static boat; returns the next time. */
function run(r: Rig, boat: BoatState, seconds: number, t0 = 0): number {
  let t = t0;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    t += 1 / 60;
    r.rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, flatWater);
  }
  return t;
}

describe('rivalHullDistance', () => {
  it('is the exact distance to the hull surface, with the direction out of it', () => {
    const root = makeRival(new THREE.Vector3(0, 0, 0));
    const dir = new THREE.Vector3();
    // 2 m above a box whose top face is at y 0.5: 1.5 m away, straight up
    expect(rivalHullDistance(root, new THREE.Vector3(0, 2, 0), 5, dir)).toBeCloseTo(1.5, 6);
    expect(dir.y).toBeCloseTo(1, 6);
    // off the end of the nose: the nearest point is the front face, 3 m away along -z
    expect(rivalHullDistance(root, new THREE.Vector3(0, 0, -7), 5, dir)).toBeCloseTo(3, 6);
    expect(dir.z).toBeCloseTo(-1, 6);
  });

  it('reports Infinity when nothing is within the search limit', () => {
    const root = makeRival(new THREE.Vector3(0, 0, 0));
    expect(rivalHullDistance(root, new THREE.Vector3(0, 20, 0), 3, new THREE.Vector3())).toBe(Infinity);
  });

  it('reports a negative distance, and a way out through the face, for a lens inside the hull', () => {
    const root = makeRival(new THREE.Vector3(0, 0, 0));
    const dir = new THREE.Vector3();
    // 0.2 m under the top face, off the boat's origin: the nearest face is the top, and the way out is up
    const d = rivalHullDistance(root, new THREE.Vector3(0.3, 0.3, 0), 3, dir);
    expect(d).toBeLessThan(0);
    expect(dir.y).toBeGreaterThan(0.99);
  });

  it('measures only the solid meshes: paint, trim, glass and emissive', () => {
    const plume = makeRival(new THREE.Vector3(0, 0, 0), 'rival:exhaust');
    expect(rivalHullMeshes(plume)).toHaveLength(0);
    expect(rivalHullDistance(plume, new THREE.Vector3(0, 1, 0), 5, new THREE.Vector3())).toBe(Infinity);
    for (const kind of ['paint', 'trim', 'glass', 'emissive']) {
      expect(rivalHullMeshes(makeRival(new THREE.Vector3(), `x:${kind}`))).toHaveLength(1);
    }
  });

  it('follows the boat: a moved and turned root moves its surface with it', () => {
    const root = makeRival(new THREE.Vector3(10, 0, 0));
    root.rotation.y = Math.PI / 2; // the 8 m length now runs along x
    root.updateMatrixWorld(true);
    // 4 m long half-length along x: the nose face is at x 14, so a lens at x 16 is 2 m off it
    expect(rivalHullDistance(root, new THREE.Vector3(16, 0, 0), 5, new THREE.Vector3())).toBeCloseTo(2, 6);
  });
});

describe('ChaseCameraRig.setRivals', () => {
  it('leaves the camera exactly as it was when no rivals are set', () => {
    const a = makeRig();
    const b = makeRig();
    b.rig.setRivals(null, 0);
    const boatA = straightBoat();
    const boatB = straightBoat();
    run(a, boatA, 2);
    run(b, boatB, 2);
    expect(b.camera.position.distanceTo(a.camera.position)).toBe(0);
    expect(b.camera.quaternion.angleTo(a.camera.quaternion)).toBe(0);
  });

  it('steps the lens out of a rival that overtakes through it, and gives it back afterwards', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 2);
    const home = r.camera.position.clone();

    // a hull around the lens, which sits 0.3 m under its top face
    const rival = makeRival(home.clone().sub(new THREE.Vector3(0, 0.2, 0)));
    r.rig.setRivals([undefined, rival], 0);
    // a few frames: the push eases in fast but not instantly
    let t = run(r, boat, 0.5, 2);
    const clear = rivalHullDistance(rival, r.camera.position, 4, new THREE.Vector3());
    expect(clear).toBeGreaterThan(CAMERA.rivals.margin * 0.85); // out of the hull, near the margin
    expect(r.camera.position.distanceTo(home)).toBeGreaterThan(CAMERA.rivals.margin * 0.5);

    // the rival moves on: the lens comes back to where it was
    rival.position.set(0, 400, 0);
    rival.updateMatrixWorld(true);
    t = run(r, boat, 2, t);
    expect(r.camera.position.distanceTo(home)).toBeLessThan(0.05);
  });

  it('never touches the rival: only the camera moves', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 1);
    const rival = makeRival(r.camera.position.clone());
    const before = rival.position.clone();
    r.rig.setRivals([undefined, rival], 0);
    run(r, boat, 1, 1);
    expect(rival.position.equals(before)).toBe(true);
    expect(rival.visible).toBe(true);
  });

  it('ignores the followed boat and boats beyond reach', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 2);
    const home = r.camera.position.clone();
    const own = makeRival(home);
    const far = makeRival(home.clone().add(new THREE.Vector3(0, 0, -CAMERA.rivals.reach - 5)));
    r.rig.setRivals([own, far], 0);
    run(r, boat, 1, 2);
    expect(r.camera.position.distanceTo(home)).toBeLessThan(0.05);
  });

  it('ignores a hidden rival', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 2);
    const home = r.camera.position.clone();
    const rival = makeRival(home);
    rival.visible = false;
    r.rig.setRivals([undefined, rival], 0);
    run(r, boat, 1, 2);
    expect(r.camera.position.distanceTo(home)).toBeLessThan(0.05);
  });

  it('drops the push at once when the rivals are taken away', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 2);
    const home = r.camera.position.clone();
    r.rig.setRivals([undefined, makeRival(home.clone().sub(new THREE.Vector3(0, 0.2, 0)))], 0);
    const t = run(r, boat, 0.5, 2);
    expect(r.camera.position.distanceTo(home)).toBeGreaterThan(0.3);
    r.rig.setRivals(null, 0);
    run(r, boat, 0.2, t);
    expect(r.camera.position.distanceTo(home)).toBeLessThan(0.05);
  });

  it('stays finite with a rival at every distance, including exactly on the lens', () => {
    const r = makeRig();
    const boat = straightBoat();
    run(r, boat, 1);
    const at = r.camera.position.clone();
    const rivals = [0, 0.25, 0.5, 1, 2].map((d) => makeRival(at.clone().add(new THREE.Vector3(0, d, 0))));
    r.rig.setRivals([undefined, ...rivals], 0);
    let t = 1;
    for (let i = 0; i < 120; i++) {
      t += 1 / 60;
      r.rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, flatWater);
      const p = r.camera.position;
      expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
    }
  });
});
