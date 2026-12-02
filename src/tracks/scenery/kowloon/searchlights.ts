/**
 * HELICOPTER SEARCHLIGHTS through the rain: five helicopters hang over the channel (the boulevard, the market, the harbor, the
 * freighter basin, the crane yard), each with two white cones sweeping slowly round it (one revolution every 48 to 60 s: two spokes at
 * 0.04 Hz, a hundred times under the 2.5 Hz rotation limit of core/flashSafety.ts), a hull dark against the sky, steady navigation
 * lights and a slow orbit. The cones are the fx library's soft additive shafts (no shader term faster than the library's 5 percent
 * dust shimmer; flicker is set to 0 here), named `kowloon:searchlightCone` so the budget pass keeps them with the other beams.
 *
 * No pool lights are registered here on purpose: a spot's aim is fixed at build time, and the pool ranks sources by raw
 * intensity over distance squared, so a searchlight bright enough to light the water from 120 m would outrank the edge floods and
 * take their spot slots (tests/tracks-lights.test.ts catches it). The sweeps are cone meshes only; the street, the channel and
 * the walls are lit by the edge floods and rim lights of ./edges.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { PAL, TAU, pointAt } from './kit';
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

export const buildKowloonSearchlights: SceneryModule = (ctx) => {
  const { spline } = ctx;
  const up = new THREE.Vector3(0, 1, 0);
  const owned: Array<{ dispose(): void }> = [];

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
  lampB.sphereAt(0, 2.2, 6.9, 0.18, 0.18, 0.18, 6, 4);
  const lampGeo = lampB.build(false);
  lampB.clear();
  const greenB = new GeoBuilder();
  greenB.sphereAt(1.5, 0.2, -0.5, 0.2, 0.2, 0.2, 6, 4);
  const greenGeo = greenB.build(false);
  greenB.clear();
  owned.push(hullGeo, lampGeo, greenGeo);
  const hullMat = ctx.materials.surface('paintedSteel');
  const lampMat = ctx.materials.emissive('#fff3e0', 4.0);
  const greenMat = ctx.materials.emissive(PAL.green, 3.4);

  SEARCHLIGHT_RIGS.forEach((rig, ri) => {
    const o = pointAt(spline, rig.s, 0, rig.h);
    const group = new THREE.Group();
    group.name = `kowloon:searchlights:${rig.id}`;
    ctx.root.add(group);

    // hull: its own group (it yaws along the orbit) holding three meshes
    const hull = new THREE.Group();
    for (const [geo, mat, n] of [[hullGeo, hullMat, 'hull'], [lampGeo, lampMat, 'lamps'], [greenGeo, greenMat, 'green']] as const) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `kowloon:searchlights:${rig.id}:${n}`;
      mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
      hull.add(mesh);
    }
    group.add(hull);
    // the beams' pivot turns about the helicopter's vertical axis; each cone leans outward by the tilt that reaches the circle
    const pivot = new THREE.Group();
    group.add(pivot);
    const tilt = Math.atan2(SEARCHLIGHT_REACH, rig.h);
    const len = Math.hypot(SEARCHLIGHT_REACH, rig.h);
    const colours = ['#d6ecff', '#ffeccc'];
    for (let i = 0; i < SEARCHLIGHT_BEAMS; i++) {
      const cone = ctx.fx.beam({ radiusBottom: 0.5, radiusTop: 12, height: CONE_H, color: colours[i % colours.length]!, intensity: 1.5, flicker: 0, nearFade: 20 });
      cone.name = 'kowloon:searchlightCone';
      const az = (i / SEARCHLIGHT_BEAMS) * TAU;
      const d = new THREE.Vector3(Math.sin(tilt) * Math.cos(az), -Math.cos(tilt), Math.sin(tilt) * Math.sin(az));
      cone.quaternion.setFromUnitVectors(up, d);
      cone.scale.set(1, len / CONE_H, 1);
      cone.frustumCulled = false;
      pivot.add(cone);
    }
    group.position.set(o.x, o.y, o.z);

    const beamAz = (t: number): number => rig.phase + TAU * rig.revPerS * t;

    // slow orbit and sway; the beams turn at their own rate. Nothing here allocates.
    const part: DynamicPart = {
      update(_dt, time, camera): void {
        if (camera.position.distanceToSquared(group.position) > 1100 * 1100) return;
        const a = ORBIT_W * time + ri * 1.7;
        hull.position.set(Math.cos(a) * ORBIT_R, Math.sin(time * 0.31 + ri) * 0.8, Math.sin(a) * ORBIT_R);
        hull.rotation.y = Math.PI - a;
        pivot.position.copy(hull.position);
        pivot.rotation.y = -beamAz(time);
      },
      dispose(): void {
        group.removeFromParent();
        if (ri === SEARCHLIGHT_RIGS.length - 1) { for (const g of owned) g.dispose(); owned.length = 0; }
      },
      bounds: { x: o.x, y: o.y - 55, z: o.z, radius: 175, cullDist: 900, objects: [group] },
    };
    // initial pose (time 0)
    hull.position.set(Math.cos(ri * 1.7) * ORBIT_R, 0, Math.sin(ri * 1.7) * ORBIT_R);
    hull.rotation.y = Math.PI - ri * 1.7;
    pivot.position.copy(hull.position);
    pivot.rotation.y = -beamAz(0);
    ctx.addDynamic(part);
  });
};
