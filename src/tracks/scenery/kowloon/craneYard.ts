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
import { PAL, TAU, clearOf, edgeAt, type EdgePoint } from './kit';
import { addSwarm, type SwarmItem } from './swarm';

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
      kit.surface('canvasCyan', f.x, f.z).box(m(0, BOOM_Y - 22, -22 - ci * 2, 2.4, 2.6, 12));
      kit.emissive(PAL.sodium, 2.0, f.x, f.z).box(m(1.3, BOOM_Y + 2.6, 5, 0.2, 1.2, 2.4));
      kit.custom(beacon, f.x, f.z).box(m(0, BOOM_Y + 1.6, -BOOM_LEN + 14, 0.7, 0.7, 0.7));
    } else {
      addSwingCrane(ctx, f, ci, ci === TELL_CRANE, beacon);
    }
    if (ci % 2 === 0) {
      const p = m(0, BOOM_Y + 2, -BOOM_LEN + 14, 1, 1, 1).elements;
      ctx.lights.add({ x: p[12]!, y: p[13]!, z: p[14]!, color: PAL.red, intensity: 360, distance: 52, volumetric: 0.6, pulse: (t) => 0.7 + 0.3 * Math.sin(t * TAU * KOW_RATES.beaconBlinkHz + ci) });
    }
  });

  // ── marker lamps along the basin's banks (cosmetic family) ──
  for (const side of [-1, 1] as const) {
    const items: SwarmItem[] = [];
    const e = {} as EdgePoint;
    for (let s = 3745; s < 4585; s += 14) {
      edgeAt(ctx.spline, s, side, 3.0, e);
      const g = ctx.ground.heightAt(e.x, e.z);
      const y = g > -900 ? g : e.water;
      if (clearOf(ctx).blocked(e.x, y + 1, e.z, 0.5, s)) continue;
      items.push({ x: e.x, y: y + 1.4, z: e.z, phase: (s * 0.07) % 1, tint: 0 });
    }
    if (!items.length) continue;
    const mid = items[items.length >> 1]!;
    const geo = new THREE.SphereGeometry(0.5, 7, 5);
    addSwarm(ctx, {
      name: 'kowloon:buoys', geometry: geo, material: ctx.materials.emissive(side < 0 ? PAL.cyan : PAL.pink, 3.0), items, tints: null,
      centre: new THREE.Vector3(mid.x, mid.y, mid.z), radius: 460, wake: 300,
      pose: (it, t, m) => {
        m.makeScale(1, 1, 1);
        m.setPosition(it.x, it.y + 0.12 * Math.sin(t * TAU * 0.3 + it.phase * TAU), it.z);
      },
    });
  }
};

/** A quay crane whose jib sways and whose load swings under it; `tell` ties the sway to the monorail collapse. */
function addSwingCrane(ctx: BuildContext, f: CraneFrame, index: number, tell: boolean, beacon: THREE.Material): void {
  const steelB = new GeoBuilder();
  steelB.boxAt(0, 0, -BOOM_LEN / 2 + 14, 2.4, 2.4, BOOM_LEN);
  steelB.boxAt(0, -1, 14, 6, 5, 6);
  steelB.boxAt(-1.9, 0.6, 7, 3, 3, 3);
  steelB.boxAt(0, 4.2, -2, 1.2, 8, 1.2);
  const steel = new THREE.Mesh(steelB.build(false), ctx.materials.surface('paintedSteel'));
  const loadB = new GeoBuilder();
  loadB.boxAt(0, -22, 0, 0.12, 22, 0.12);
  loadB.boxAt(0, -33.6, 0, 2.4, 2.6, 12);
  const load = new THREE.Mesh(loadB.build(false), ctx.materials.surface(index % 2 ? 'terracotta' : 'canvasCyan'));
  const glowB = new GeoBuilder();
  glowB.boxAt(1.3, 0.6, 7, 0.2, 1.2, 2.4);
  glowB.boxAt(0, 0.1, -BOOM_LEN + 14, 0.2, 0.2, 40);
  const glow = new THREE.Mesh(glowB.build(false), ctx.materials.emissive(PAL.sodium, 2.4));
  const beaconB = new GeoBuilder();
  beaconB.boxAt(0, 1.8, -BOOM_LEN + 14, 0.7, 0.7, 0.7);
  const bcn = new THREE.Mesh(beaconB.build(false), beacon);
  for (const mesh of [steel, glow, bcn, load]) { mesh.castShadow = false; mesh.receiveShadow = false; }
  const jib = new THREE.Group();
  jib.name = `kowloon:crane${index}`;
  jib.position.set(f.x, f.y + BOOM_Y, f.z);
  jib.rotation.y = f.yaw;
  jib.add(steel, glow, bcn);
  // the load hangs from the trolley, 22 m out along the boom
  const hook = new THREE.Group();
  hook.position.set(0, 0, -22);
  hook.add(load);
  jib.add(hook);
  ctx.root.add(jib);
  const phase = index * 1.37;
  const catIndex = ctx.layout.catastrophes.findIndex((c) => c.id === 'monorailCollapse');
  let sway = 0.05;
  let swing = 0.08;
  const part: DynamicPart = {
    update(_dt, time, _cam, world: WorldState | null): void {
      let target = tell ? 0.09 : 0.04;
      let load = tell ? 0.16 : 0.08;
      if (tell && world && catIndex >= 0) {
        const c = world.catastrophes[catIndex];
        if (c && c.phase === 1) { target = 0.2; load = 0.34; }
        else if (c && c.phase === 2) { target = 0.02; load = 0.04; }
      }
      // slow: sway at about 0.14 Hz, load at 0.3 Hz; the amplitude eases toward its target
      sway += (target - sway) * 0.02;
      swing += (load - swing) * 0.02;
      jib.rotation.y = f.yaw + sway * Math.sin(time * TAU * 0.14 + phase);
      hook.rotation.z = swing * Math.sin(time * TAU * 0.3 + phase * 1.7);
      hook.rotation.x = swing * 0.5 * Math.sin(time * TAU * 0.23 + phase);
    },
    dispose(): void {
      jib.removeFromParent();
      steelB.clear(); loadB.clear(); glowB.clear(); beaconB.clear();
      for (const mesh of [steel, glow, bcn, load]) mesh.geometry.dispose();
    },
    bounds: { x: f.x, y: f.y + BOOM_Y, z: f.z, radius: 50, cullDist: 420, objects: [jib] },
  };
  ctx.addDynamic(part);
}
