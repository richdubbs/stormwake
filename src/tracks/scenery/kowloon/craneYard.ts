/**
 * THE CRANE YARD and the landing basin's quay (main loop s 3740 to 4630): quay cranes on the banks with booms reaching out over the
 * water 40 m up, three of them SWAYING (the one nearest the monorail is the lap-1/2 tell of the collapse and sways harder as the
 * collapse starts), and a row of marker lamps (named `kowloon:buoys`, a cosmetic family the medium and low presets do not draw)
 * along both banks of the basin.
 *
 * Cranes stand on the bank (ground height from the terrain), never in the channel; only their booms and loads reach over it, 30 m or
 * more up. The animated cranes are small groups (steel, load, lit parts); the other cranes are static kit geometry.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { PAL, TAU, clearOf, edgeAt, lean, type EdgePoint } from './kit';
import { addSwarm, createLampMaterial, type SwarmItem } from './swarm';

/** Cranes of the yard: [s, side, animated]. The last (animated, hard) one is the tell crane beside the monorail's start. */
export const CRANES: ReadonlyArray<readonly [number, -1 | 1, boolean]> = [
  [4185, 1, false], [4235, -1, true], [4300, 1, false], [4365, -1, false], [4425, 1, true], [4490, -1, false], [4545, 1, false], [4598, -1, true],
];
/** The crane that tells of the collapse (index into CRANES). */
export const TELL_CRANE = 7;
const LEG_H = 30;
const BOOM_Y = 34;
const BOOM_LEN = 52;

interface CraneFrame { x: number; y: number; z: number; yaw: number }

function craneFrame(ctx: BuildContext, s: number, side: -1 | 1): CraneFrame | null {
  // 17 m behind the water edge, on the bank
  const e = edgeAt(ctx.spline, s, side, 17, {} as EdgePoint);
  const g = ctx.ground.heightAt(e.x, e.z);
  const y = g > -900 ? g : e.water + 6;
  if (clearOf(ctx).blocked(e.x, y + 3, e.z, 4, s)) return null;
  // the boom points at the channel: local -Z toward -side * right
  const dx = -side * Math.cos(e.yaw); const dz = side * Math.sin(e.yaw);
  return { x: e.x, y, z: e.z, yaw: Math.atan2(-dx, -dz) };
}

const _v = new THREE.Vector3();

export const buildKowloonCraneYard: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const beacon = ctx.fx.pulseStrip(PAL.red, KOW_RATES.beaconBlinkHz, 3.8);
  const swingers: SwingCrane[] = [];

  CRANES.forEach(([s, side, animated], ci) => {
    const f = craneFrame(ctx, s, side);
    if (!f) return;
    const m = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): THREE.Matrix4 => {
      const out = new THREE.Matrix4();
      // local to world: yaw about +Y at the base
      return out.compose(
        _v.set(f.x + lx * Math.cos(f.yaw) + lz * Math.sin(f.yaw), f.y + ly, f.z - lx * Math.sin(f.yaw) + lz * Math.cos(f.yaw)),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.yaw), new THREE.Vector3(sx, sy, sz),
      );
    };
    const steel = kit.surface('paintedSteel', f.x, f.z);
    // portal: four legs and the sills
    for (const lx of [-5, 5]) for (const lz of [-5, 5]) steel.box(m(lx, LEG_H / 2, lz, 1.1, LEG_H, 1.1));
    steel.box(m(0, 3, 0, 11, 1.0, 1.0)); steel.box(m(0, LEG_H, 0, 11.5, 1.4, 11.5));
    steel.box(m(0, 12, -5, 10, 0.5, 0.5)); steel.box(m(0, 12, 5, 10, 0.5, 0.5));
    kit.emissive(PAL.amber, 2.2, f.x, f.z).box(m(0, 1.0, -5.7, 10.4, 0.2, 0.2));
    if (!animated) {
      // the boom and its counterweight, fixed
      steel.box(m(0, BOOM_Y, -BOOM_LEN / 2 + 14, 2.4, 2.4, BOOM_LEN));
      kit.surface('concrete', f.x, f.z).box(m(0, BOOM_Y - 1, 14, 6, 5, 6));
      kit.surface(lean(ctx, 'canvasCyan'), f.x, f.z).box(m(0, BOOM_Y - 22, -22 - ci * 2, 2.4, 2.6, 12));
      kit.emissive(PAL.sodium, 2.0, f.x, f.z).box(m(1.3, BOOM_Y + 2.6, 5, 0.2, 1.2, 2.4));
      kit.custom(beacon, f.x, f.z).box(m(0, BOOM_Y + 1.6, -BOOM_LEN + 14, 0.7, 0.7, 0.7));
    } else {
      swingers.push({ f, index: ci, tell: ci === TELL_CRANE, phase: ci * 1.37, sway: 0.05, swing: 0.08 });
    }
    if (ci % 2 === 0) {
      const p = m(0, BOOM_Y + 2, -BOOM_LEN + 14, 1, 1, 1).elements;
      ctx.lights.add({ x: p[12]!, y: p[13]!, z: p[14]!, color: PAL.red, intensity: 360, distance: 52, volumetric: 0.6, pulse: (t) => 0.7 + 0.3 * Math.sin(t * TAU * KOW_RATES.beaconBlinkHz + ci) });
    }
  });

  addSwingCranes(ctx, swingers, beacon);

  // ── marker lamps along the basin's banks (cosmetic family): one instanced mesh, cyan on one bank and pink on the other ──
  const lamps: SwarmItem[] = [];
  for (const side of [-1, 1] as const) {
    const e = {} as EdgePoint;
    for (let s = 3745; s < 4585; s += 14) {
      edgeAt(ctx.spline, s, side, 3.0, e);
      const g = ctx.ground.heightAt(e.x, e.z);
      const y = g > -900 ? g : e.water;
      if (clearOf(ctx).blocked(e.x, y + 1, e.z, 0.5, s)) continue;
      lamps.push({ x: e.x, y: y + 1.4, z: e.z, phase: (s * 0.07) % 1, tint: side < 0 ? 0 : 1 });
    }
  }
  if (lamps.length) {
    addSwarm(ctx, {
      name: 'kowloon:buoys', geometry: new THREE.SphereGeometry(0.5, 7, 5), material: createLampMaterial('kowloon:buoyLamp'), ownsMaterial: true,
      items: lamps, tints: [PAL.cyan, PAL.pink], tintScale: 3.0, wake: 300,
      pose: (it, t, m) => {
        m.makeScale(1, 1, 1);
        m.setPosition(it.x, it.y + 0.12 * Math.sin(t * TAU * 0.3 + it.phase * TAU), it.z);
      },
    });
  }
};

interface SwingCrane { f: CraneFrame; index: number; tell: boolean; phase: number; sway: number; swing: number }

const _p = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _q = new THREE.Quaternion();
const _qh = new THREE.Quaternion();
const _e = new THREE.Euler();
const _jib = new THREE.Matrix4();
const _hook = new THREE.Matrix4();
const _loc = new THREE.Matrix4();
const _yAxis = new THREE.Vector3(0, 1, 0);

/**
 * The quay cranes whose jib sways and whose load swings under it (the one nearest the monorail ties its sway to the collapse),
 * as FOUR instanced meshes for all of them (steel, lit parts, beacon, load): a crane is one instance of each, so the three cranes
 * cost four draws together instead of four each. Every instance matrix is rewritten while the camera is near.
 */
function addSwingCranes(ctx: BuildContext, cranes: SwingCrane[], beacon: THREE.Material): void {
  if (!cranes.length) return;
  const steelB = new GeoBuilder();
  steelB.boxAt(0, 0, -BOOM_LEN / 2 + 14, 2.4, 2.4, BOOM_LEN);
  steelB.boxAt(0, -1, 14, 6, 5, 6);
  steelB.boxAt(-1.9, 0.6, 7, 3, 3, 3);
  steelB.boxAt(0, 4.2, -2, 1.2, 8, 1.2);
  const loadB = new GeoBuilder();
  loadB.boxAt(0, -22, 0, 0.12, 22, 0.12);
  loadB.boxAt(0, -33.6, 0, 2.4, 2.6, 12);
  const glowB = new GeoBuilder();
  glowB.boxAt(1.3, 0.6, 7, 0.2, 1.2, 2.4);
  glowB.boxAt(0, 0.1, -BOOM_LEN + 14, 0.2, 0.2, 40);
  const beaconB = new GeoBuilder();
  beaconB.boxAt(0, 1.8, -BOOM_LEN + 14, 0.7, 0.7, 0.7);
  const specs: Array<[string, GeoBuilder, THREE.Material]> = [
    ['steel', steelB, ctx.materials.surface('paintedSteel')],
    ['glow', glowB, ctx.materials.emissive(PAL.sodium, 2.4)],
    ['beacon', beaconB, beacon],
    ['load', loadB, ctx.materials.surface(lean(ctx, 'canvasCyan'))],
  ];
  const meshes = specs.map(([n, b, mat]) => {
    const mesh = new THREE.InstancedMesh(b.build(false), mat, cranes.length);
    mesh.name = `kowloon:crane:${n}`;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ctx.root.add(mesh);
    b.clear();
    return mesh;
  });
  const [steelM, glowM, beaconM, loadM] = meshes as [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh];
  const catIndex = ctx.layout.catastrophes.findIndex((c) => c.id === 'monorailCollapse');

  const write = (c: SwingCrane, i: number, time: number): void => {
    // jib: yaws about the crane's vertical axis; the load hangs from the trolley, 22 m out along the boom, and swings on two axes
    _q.setFromAxisAngle(_yAxis, c.f.yaw + c.sway * Math.sin(time * TAU * 0.14 + c.phase));
    _jib.compose(_p.set(c.f.x, c.f.y + BOOM_Y, c.f.z), _q, _one);
    steelM.setMatrixAt(i, _jib); glowM.setMatrixAt(i, _jib); beaconM.setMatrixAt(i, _jib);
    _e.set(c.swing * 0.5 * Math.sin(time * TAU * 0.23 + c.phase), 0, c.swing * Math.sin(time * TAU * 0.3 + c.phase * 1.7), 'XYZ');
    _qh.setFromEuler(_e);
    _hook.multiplyMatrices(_jib, _loc.compose(_p.set(0, 0, -22), _qh, _one));
    loadM.setMatrixAt(i, _hook);
  };
  const flush = (): void => { for (const m of meshes) m.instanceMatrix.needsUpdate = true; };
  cranes.forEach((c, i) => write(c, i, 0));
  flush();

  const part: DynamicPart = {
    update(_dt, time, camera, world: WorldState | null): void {
      let near = false;
      for (const c of cranes) if (Math.hypot(camera.position.x - c.f.x, camera.position.z - c.f.z) < 1500) { near = true; break; }
      if (!near) return;
      cranes.forEach((c, i) => {
        let target = c.tell ? 0.09 : 0.04;
        let load = c.tell ? 0.16 : 0.08;
        if (c.tell && world && catIndex >= 0) {
          const cat = world.catastrophes[catIndex];
          if (cat && cat.phase === 1) { target = 0.2; load = 0.34; }
          else if (cat && cat.phase === 2) { target = 0.02; load = 0.04; }
        }
        // slow: sway at about 0.14 Hz, load at 0.3 Hz; the amplitude eases toward its target
        c.sway += (target - c.sway) * 0.02;
        c.swing += (load - c.swing) * 0.02;
        write(c, i, time);
      });
      flush();
    },
    dispose(): void {
      for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); m.dispose(); }
    },
  };
  ctx.addDynamic(part);
}
