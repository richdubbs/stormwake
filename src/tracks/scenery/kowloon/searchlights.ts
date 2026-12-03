/**
 * HELICOPTER SEARCHLIGHTS through the rain: five helicopters hang over the channel (the boulevard, the market, the harbor, the
 * freighter basin, the crane yard), low enough to be in the driver's view with their beams (two shafts running out of the top of the
 * screen read as poles). Each has a big airframe with a lit cabin, a rotor ring, steady red and green navigation lamps, a chin lamp,
 * a slow orbit and two faint cones sweeping round it (one revolution every 48 to 60 s: two spokes at 0.04 Hz, a hundred times under
 * the 2.5 Hz rotation limit of core/flashSafety.ts). The two beams of a rig are not opposite each other and do not reach equally
 * far: a matched pair drew a great white letter A across the sky. The cones are the fx library's soft additive shafts (no shader
 * term faster than the library's 5 percent dust shimmer; flicker is set to 0 here), named `kowloon:searchlightCone` so the budget
 * pass keeps them with the other beams.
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
import { L } from './city/atlas';
import { cityCode, cityMaterial, type PaintName } from './city/material';
import { cityGeometry } from './city/draw';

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
  { id: 'boulevard', s: 5115, h: 98, revPerS: 1 / 48, phase: 0.4 },
  { id: 'market', s: 2900, h: 84, revPerS: -1 / 56, phase: 2.1 },
  { id: 'harbor', s: 3380, h: 86, revPerS: 1 / 52, phase: 4.0 },
  { id: 'freighter', s: 3880, h: 82, revPerS: -1 / 60, phase: 5.2 },
  { id: 'cranes', s: 4330, h: 92, revPerS: 1 / 50, phase: 1.3 },
];

/** Horizontal reach of the beams' circle on the ground, m. */
export const SEARCHLIGHT_REACH = 70;
/** Beams per rig. */
export const SEARCHLIGHT_BEAMS = KOW_RATES.searchlightBeams;
const ORBIT_R = 16;
const ORBIT_W = 0.07;
const CONE_H = 100;
/** The airframe is drawn this much over life size: at 110 to 135 m up and a few hundred away it has to read as a helicopter. */
const AIRFRAME = 2.2;
/** Per beam of a rig: its share of the reach, and how far it stands off the evenly spaced azimuth. */
const BEAM_REACH = [1, 0.62] as const;
const BEAM_SKEW = [0, 0.85] as const;

const _up = new THREE.Vector3(0, 1, 0);
const _pos = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _frame = new THREE.Vector3(AIRFRAME, AIRFRAME, AIRFRAME);
const _qa = new THREE.Quaternion();
const _cpos = new THREE.Vector3();
const _hullM = new THREE.Matrix4();
const _spin = new THREE.Matrix4();
const _coneM = new THREE.Matrix4();

export const buildKowloonSearchlights: SceneryModule = (ctx) => {
  const { spline } = ctx;

  // the airframe and its lights (one geometry each, shared by every rig): a rounded cabin with its window band, engine housing,
  // a tapering tail boom with fin, tailplane and tail rotor, skids, the mast and two long blades
  const hullB = new GeoBuilder();
  hullB.uvScale = 1;
  const stamp = (layer: number, paint: PaintName): GeoBuilder => { hullB.waterY = cityCode(layer, paint); return hullB; };
  stamp(L.hull, 'shipSlate').sphereAt(0, 0, -0.5, 1.55, 1.35, 3.0, 12, 8);
  stamp(L.corrugated, 'shipBlack').boxAt(0, 1.15, 0.5, 1.7, 0.8, 2.6);
  stamp(L.hull, 'shipSlate').boxAt(0, 0.35, 3.8, 0.62, 0.72, 3.4);
  stamp(L.hull, 'shipSlate').boxAt(0, 0.5, 6.6, 0.36, 0.44, 2.8);
  stamp(L.plain, 'shipRed').boxAt(0, 1.45, 7.9, 0.14, 2.2, 1.0, 0, 0.35);
  stamp(L.plain, 'shipRed').boxAt(0, 0.55, 6.9, 2.6, 0.1, 0.7);
  for (const a of [0.4, 1.97]) stamp(L.plain, 'black').boxAt(0.3, 1.4, 8.1, 0.06, 2.0, 0.18, 0, a);
  for (const sx of [-1.25, 1.25]) {
    stamp(L.plain, 'steel').boxAt(sx, -1.78, -0.3, 0.16, 0.16, 4.4);
    stamp(L.plain, 'steel').boxAt(sx * 0.9, -1.2, -1.2, 0.12, 1.25, 0.12, 0, 0, sx * 0.14);
    stamp(L.plain, 'steel').boxAt(sx * 0.9, -1.2, 0.8, 0.12, 1.25, 0.12, 0, 0, sx * 0.14);
  }
  stamp(L.plain, 'steel').cylAt(0, 1.4, -0.3, 0.2, 0.16, 0.95, 7, 'top');
  stamp(L.plain, 'steel').boxAt(0, 2.38, -0.3, 13.6, 0.07, 0.46, 0.5);
  stamp(L.plain, 'steel').boxAt(0, 2.38, -0.3, 13.6, 0.07, 0.46, -1.07);
  // the turning rotor read as a thin ring at the blade tips, and a pale flank stripe that gives the fuselage its shape
  stamp(L.plain, 'grey').torus(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 2.4, -0.3), 6.8, 0.07, 22, 3);
  for (const sx of [-1, 1]) stamp(L.plain, 'shipWhite').boxAt(sx * 1.5, -0.18, -0.4, 0.1, 0.24, 3.5);
  stamp(L.plain, 'shipWhite').boxAt(0, 0.74, 5.2, 0.66, 0.1, 5.6);
  // navigation lamps: red to port, green to starboard, red on the fin
  stamp(L.plain, 'navRed').boxAt(-2.05, -0.55, -0.4, 0.34, 0.34, 0.34, Math.PI / 4);
  stamp(L.plain, 'navGreen').boxAt(2.05, -0.55, -0.4, 0.34, 0.34, 0.34, Math.PI / 4);
  stamp(L.plain, 'navRed').boxAt(0, 2.68, 7.95, 0.3, 0.3, 0.3, Math.PI / 4);
  for (const sx of [-1.75, 1.75]) stamp(L.plain, 'steel').boxAt(sx, -0.55, -0.4, 0.55, 0.1, 0.2);
  const hullGeo = cityGeometry(hullB);
  hullB.clear();
  const lampB = new GeoBuilder();
  lampB.sphereAt(0, -1.38, -2.5, 0.5, 0.46, 0.5, 8, 5);
  // the lit cabin: a row of windows down each side and the windscreen
  for (const sx of [-1, 1]) for (const z of [-1.9, -0.9, 0.1, 1.05]) lampB.boxAt(sx * (1.54 - Math.abs(z + 0.5) * 0.16), 0.34, z, 0.07, 0.56, 0.7, sx * (z + 0.5) * -0.14);
  lampB.boxAt(0, 0.38, -3.33, 1.35, 0.55, 0.08);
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
  const hullM = make('kowloon:searchlights:hull', hullGeo, cityMaterial(ctx));
  const lampM = make('kowloon:searchlights:lamps', lampGeo, ctx.materials.emissive('#ffe2ae', 2.6));

  // the beams' pivot turns about the helicopter's vertical axis; each cone leans outward by the tilt that reaches the circle
  // (it depends on the rig's height), so the local matrix of beam i of rig ri is built once
  const coneLocal: THREE.Matrix4[][] = SEARCHLIGHT_RIGS.map((rig) => {
    const list: THREE.Matrix4[] = [];
    for (let i = 0; i < SEARCHLIGHT_BEAMS; i++) {
      const reach = SEARCHLIGHT_REACH * BEAM_REACH[i % BEAM_REACH.length]!;
      const t = Math.atan2(reach, rig.h);
      const len = Math.hypot(reach, rig.h);
      const az = (i / SEARCHLIGHT_BEAMS) * TAU + BEAM_SKEW[i % BEAM_SKEW.length]!;
      const d = new THREE.Vector3(Math.sin(t) * Math.cos(az), -Math.cos(t), Math.sin(t) * Math.sin(az));
      list.push(new THREE.Matrix4().compose(new THREE.Vector3(), new THREE.Quaternion().setFromUnitVectors(_up, d), new THREE.Vector3(1, len / CONE_H, 1)));
    }
    return list;
  });
  // the fx library's soft additive shaft, white, with its (cached, shared) geometry and material, drawn as ONE instanced mesh of every
  // beam of every rig: instance k = ri * SEARCHLIGHT_BEAMS + i; the beam colours are instance colours (they multiply the shaft's white)
  const colours = ['#d6ecff', '#ffeccc'];
  // faint and wide: the shaft fades to nothing across its width and along its length, so it is light in the rain, not a solid
  const proto = ctx.fx.beam({ radiusBottom: 0.9, radiusTop: 11, height: CONE_H, color: '#ffffff', intensity: 0.24, flicker: 0, nearFade: 60 });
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
    _hullM.compose(_pos, _qa, _frame);
    hullM.setMatrixAt(ri, _hullM);
    lampM.setMatrixAt(ri, _hullM);
    _qa.setFromAxisAngle(_up, -(rig.phase + TAU * rig.revPerS * time));
    // the shafts leave from under the belly, not from the middle of the cabin
    _spin.compose(_cpos.set(_pos.x, _pos.y - 1.35 * AIRFRAME, _pos.z), _qa, _one);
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
