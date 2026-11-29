import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createBoatState } from '../src/core/state';
import { BOATS } from '../src/boats/boatCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';
import { createChaseCameraRig } from '../src/camera/ChaseCameraRig';
const layout = createTestLayout();
for (const b of layout.branches) for (const p of b.points) p.wall = 'open';
const spline = new TrackSpline(layout.branches);
const water = { sample(_x: number, _y: number, _z: number, _t: number, _c: unknown, out: any) { out.height = -100; return out; } };
it('air', () => {
  let out = '';
  for (const mode of [0, 1]) for (const T of [0.41, 0.5, 0.6, 0.8, 1.0, 1.2, 2.0]) {
    const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
    const rig = createChaseCameraRig(camera, new EventBus());
    rig.setMode(mode);
    const boat = createBoatState(0, BOATS[0]!);
    boat.speed = 60; boat.velocity.set(0, 0, -60);
    let t = 0;
    for (let i = 0; i < 90; i++) { t += 1 / 60; rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, water as any); }
    const base = rig.springOffset.z;
    const n = Math.round(T * 60);
    for (let i = 1; i <= n; i++) { t += 1 / 60; boat.airTime = i / 60; boat.airborne = true; rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, water as any); }
    out += `mode ${mode} T=${T}: pull ${(rig.springOffset.z - base).toFixed(2)} m, pitchDown ${rig.pitchDownDeg.toFixed(1)} deg\n`;
  }
  // return smoothness
  const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
  const rig = createChaseCameraRig(camera, new EventBus());
  const boat = createBoatState(0, BOATS[0]!);
  boat.speed = 60; boat.velocity.set(0, 0, -60); boat.airTime = 2; boat.airborne = true;
  let t = 0;
  for (let i = 0; i < 180; i++) { t += 1 / 60; rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, water as any); }
  boat.airTime = 0; boat.airborne = false;
  let prev = camera.position.clone(); let pv = 0; let maxStep = 0; let maxAcc = 0; let maxPitchStep = 0; let pp = rig.pitchDownDeg;
  for (let i = 0; i < 120; i++) { t += 1 / 60; rig.update(1 / 60, t, boat, boat.position, boat.quaternion, spline, water as any);
    const st = camera.position.distanceTo(prev); maxStep = Math.max(maxStep, st); maxAcc = Math.max(maxAcc, Math.abs(st - pv)); pv = st; prev = camera.position.clone();
    maxPitchStep = Math.max(maxPitchStep, Math.abs(rig.pitchDownDeg - pp)); pp = rig.pitchDownDeg; }
  out += `return: max step ${maxStep.toFixed(3)} m/frame, max step change ${maxAcc.toFixed(3)}, max pitch step ${maxPitchStep.toFixed(2)} deg/frame\n`;
  console.log(out);
});
