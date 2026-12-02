/**
 * HELICOPTER SEARCHLIGHTS through the rain: five helicopters hang over the channel (the boulevard, the market, the harbor, the
 * freighter basin, the crane yard), each with two white cones sweeping slowly round it (one revolution every 48 to 60 s: two spokes at
 * 0.04 Hz, a hundred times under the 2.5 Hz rotation limit of core/flashSafety.ts), a hull dark against the sky, a steady white lamp
 * set (lens and navigation lights) and a slow orbit. The cones are the fx library's soft additive shafts (no shader term faster than the library's 5 percent
 * dust shimmer; flicker is set to 0 here), named `kowloon:searchlightCone` so the budget pass keeps them with the other beams.
 *
 * The whole fleet is THREE instanced meshes (hull, lamps, and the cones of every rig, whose two beams take their colour from the
 * instance colour): a rig is one instance of each (two of the cones). The budget pass judges an instanced mesh by its nearest
 * instance, so a rig far down the channel costs nothing.
 *
 * No pool lights are registered here on purpose: a spot's aim is fixed at build time, and the pool ranks sources by raw
 * intensity over distance squared, so a searchlight bright enough to light the water from 120 m would outrank the edge floods and
 * take their spot slots (tests/tracks-lights.test.ts catches it). The sweeps are cone meshes only; the street, the channel and
 * the walls are lit by the edge floods and rim lights of ./edges.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { TAU, pointAt } from './kit';
import { KOW_RATES } from './patterns';

export interface SearchlightRig {
  readonly id: string;
  /** Main-loop distance of the helicopter's orbit centre (over the channel's middle). */
  readonly s: number;
  /** Height over the water, m. */
  readonly h: number;
  /** Revolutions per second of the beams (negative: the other way); every rig is checked against rotationIsSafe in the flash test. */
  readonly revPerS: number;
  /** Where on the circle the beams start, radians. */
  readonly phase: number;
}

export const SEARCHLIGHT_RIGS: readonly SearchlightRig[] = [
  { id: 'boulevard', s: 5115, h: 135, revPerS: 1 / 48, phase: 0.4 },
  { id: 'market', s: 2900, h: 110, revPerS: -1 / 56, phase: 2.1 },
  { id: 'harbor', s: 3380, h: 120, revPerS: 1 / 52, phase: 4.0 },
  { id: 'freighter', s: 3880, h: 125, revPerS: -1 / 60, phase: 5.2 },
  { id: 'cranes', s: 4330, h: 120, revPerS: 1 / 50, phase: 1.3 },
];

/** Horizontal reach of the beams' circle on the ground, m. */
export const SEARCHLIGHT_REACH = 70;
/** Beams per rig. */
export const SEARCHLIGHT_BEAMS = KOW_RATES.searchlightBeams;
const ORBIT_R = 16;
const ORBIT_W = 0.07;
const CONE_H = 100;

const _up = new THREE.Vector3(0, 1, 0);
const _pos = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _qa = new THREE.Quaternion();
const _hullM = new THREE.Matrix4();
const _spin = new THREE.Matrix4();
const _coneM = new THREE.Matrix4();

export const buildKowloonSearchlights: SceneryModule = (ctx) => {
  const { spline } = ctx;

  // the hull and its lights (one geometry each, shared by every rig)
  const hullB = new GeoBuilder();
  hullB.sphereAt(0, 0, -0.5, 1.5, 1.3, 3.2, 10, 6);
  hullB.boxAt(0, 0.4, 3.6, 0.5, 0.6, 6.0);
  hullB.boxAt(0, 1.3, 6.4, 0.18, 2.0, 1.1);
  for (const sx of [-1.2, 1.2]) {
    hullB.boxAt(sx, -1.7, -0.3, 0.14, 0.14, 4.2);
    hullB.boxAt(sx * 0.92, -1.1, -1.0, 0.1, 1.2, 0.1);
    hullB.boxAt(sx * 0.92, -1.1, 0.6, 0.1, 1.2, 0.1);
  }
  hullB.cylAt(0, 1.2, -0.3, 0.2, 0.2, 0.9, 6, 'top');
  hullB.boxAt(0, 2.2, -0.3, 14, 0.05, 0.5, 0.5);
  hullB.boxAt(0, 2.2, -0.3, 14, 0.05, 0.5, -1.07);
  const hullGeo = hullB.build(false);
  hullB.clear();
  const lampB = new GeoBuilder();
  lampB.sphereAt(0, -1.3, -2.6, 0.38, 0.38, 0.38, 8, 5);
  lampB.sphereAt(-1.5, 0.2, -0.5, 0.2, 0.2, 0.2, 6, 4);
  lampB.sphereAt(1.5, 0.2, -0.5, 0.2, 0.2, 0.2, 6, 4);
  lampB.sphereAt(0, 2.2, 6.9, 0.18, 0.18, 0.18, 6, 4);
  const lampGeo = lampB.build(false);
  lampB.clear();

  const make = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, mat, SEARCHLIGHT_RIGS.length);
    mesh.name = name;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ctx.root.add(mesh);
    return mesh;
  };
  const hullM = make('kowloon:searchlights:hull', hullGeo, ctx.materials.surface('paintedSteel'));
  const lampM = make('kowloon:searchlights:lamps', lampGeo, ctx.materials.emissive('#fff3e0', 4.0));

  // the beams' pivot turns about the helicopter's vertical axis; each cone leans outward by the tilt that reaches the circle
  // (it depends on the rig's height), so the local matrix of beam i of rig ri is built once
  const coneLocal: THREE.Matrix4[][] = SEARCHLIGHT_RIGS.map((rig) => {
    const t = Math.atan2(SEARCHLIGHT_REACH, rig.h);
    const len = Math.hypot(SEARCHLIGHT_REACH, rig.h);
    const list: THREE.Matrix4[] = [];
    for (let i = 0; i < SEARCHLIGHT_BEAMS; i++) {
      const az = (i / SEARCHLIGHT_BEAMS) * TAU;
      const d = new THREE.Vector3(Math.sin(t) * Math.cos(az), -Math.cos(t), Math.sin(t) * Math.sin(az));
      list.push(new THREE.Matrix4().compose(new THREE.Vector3(), new THREE.Quaternion().setFromUnitVectors(_up, d), new THREE.Vector3(1, len / CONE_H, 1)));
    }
    return list;
  });
  // the fx library's soft additive shaft, white, with its (cached, shared) geometry and material, drawn as ONE instanced mesh of every
  // beam of every rig: instance k = ri * SEARCHLIGHT_BEAMS + i; the beam colours are instance colours (they multiply the shaft's white)
  const colours = ['#d6ecff', '#ffeccc'];
  const proto = ctx.fx.beam({ radiusBottom: 0.5, radiusTop: 12, height: CONE_H, color: '#ffffff', intensity: 1.5, flicker: 0, nearFade: 20 });
  const cones = new THREE.InstancedMesh(proto.geometry, proto.material as THREE.Material, SEARCHLIGHT_RIGS.length * SEARCHLIGHT_BEAMS);
  cones.name = 'kowloon:searchlightCone';
  cones.castShadow = false; cones.receiveShadow = false; cones.frustumCulled = false;
  cones.renderOrder = proto.renderOrder;
  cones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const tint = new THREE.Color();
  for (let k = 0; k < SEARCHLIGHT_RIGS.length * SEARCHLIGHT_BEAMS; k++) cones.setColorAt(k, tint.set(colours[(k % SEARCHLIGHT_BEAMS) % colours.length]!));
  ctx.root.add(cones);

  const origins = SEARCHLIGHT_RIGS.map((rig) => pointAt(spline, rig.s, 0, rig.h));

  /** Writes the instance of rig `ri` at time t: the hull orbits slowly and yaws along its orbit, the beams turn about the hull. */
  const write = (ri: number, time: number): void => {
    const rig = SEARCHLIGHT_RIGS[ri]!;
    const o = origins[ri]!;
    const a = ORBIT_W * time + ri * 1.7;
    _pos.set(o.x + Math.cos(a) * ORBIT_R, o.y + Math.sin(time * 0.31 + ri) * 0.8, o.z + Math.sin(a) * ORBIT_R);
    _qa.setFromAxisAngle(_up, Math.PI - a);
    _hullM.compose(_pos, _qa, _one);
    hullM.setMatrixAt(ri, _hullM);
    lampM.setMatrixAt(ri, _hullM);
    _qa.setFromAxisAngle(_up, -(rig.phase + TAU * rig.revPerS * time));
    _spin.compose(_pos, _qa, _one);
    for (let i = 0; i < SEARCHLIGHT_BEAMS; i++) cones.setMatrixAt(ri * SEARCHLIGHT_BEAMS + i, _coneM.multiplyMatrices(_spin, coneLocal[ri]![i]!));
  };
  const flush = (): void => {
    hullM.instanceMatrix.needsUpdate = true;
    lampM.instanceMatrix.needsUpdate = true;
    cones.instanceMatrix.needsUpdate = true;
  };
  SEARCHLIGHT_RIGS.forEach((_rig, ri) => write(ri, 0));
  flush();

  // slow orbit and sway; the beams turn at their own rate. Nothing here allocates.
  const part: DynamicPart = {
    update(_dt, time, camera): void {
      let any = false;
      for (let ri = 0; ri < SEARCHLIGHT_RIGS.length; ri++) {
        const o = origins[ri]!;
        const dx = camera.position.x - o.x; const dy = camera.position.y - o.y; const dz = camera.position.z - o.z;
        if (dx * dx + dy * dy + dz * dz > 1100 * 1100) continue;
        write(ri, time);
        any = true;
      }
      if (any) flush();
    },
    dispose(): void {
      for (const m of [hullM, lampM, cones]) { m.removeFromParent(); m.dispose(); }
      hullGeo.dispose(); lampGeo.dispose();
    },
  };
  ctx.addDynamic(part);
};
