/**
 * CALDERA ABYSS, THE GEOTHERMAL RIG (the lap-2 catastrophe `rigCollapse`, landmarks CATASTROPHE): a steel derrick on the cliff edge of
 * the island of the whirlpool, hinged over the inner (left) half of the basin.
 *
 *   phase 0  armed   The rig stands. THE TELL (lap 1, and lap 2 until the trigger): its crown lamps swell red once a second
 *                    (flash.ts RIG_LAMP_HZ), the derrick sways a fraction of a degree on slow sines, and the well-head vents steam.
 *   phase 1  falling For `impactDelay` seconds (world.catastrophes[i].triggeredAt -> impactAt) the lower section tips outward over the
 *                    cliff on an accelerating curve while the upper section SNAPS off at a third of the fall and drops, tumbling,
 *                    onto the splash point of the layout (CATASTROPHE.splash): everything is a pure function of the sim clock.
 *   phase 2  impact  A foam wall, an expanding foam ring and a spray of drops rise from the splash point (sprites, ballistic, driven by
 *                    seconds since the impact), two mist volumes surge (the ONLY animated volumes of the course), and the wreck stays:
 *                    the lower section hangs from the cliff edge, the broken top stands in the water at the splash point with a fire,
 *                    steam and a light. The maelstrom (the flow sprites of whirlpool.ts) speeds up and thickens.
 *
 * Wreck and flow: the wreck stands in the INNER third of the basin and leaves the outer two thirds of the channel clear.
 */
import * as THREE from 'three/webgpu';
import { float, mix, positionWorld, vec3 } from 'three/tsl';
import type { MistVolume } from '../../../core/types';
import type { BuildContext, DynamicPart } from '../kit/types';
import { GeoBuilder } from '../kit/GeoBuilder';
import { CATASTROPHE, PAL, beam, scaled, site } from './common';
import { RIG_LAMP_HZ, SWELLS, swell } from './flash';
import {
  buildSprites, createSprayMaterial, createSteamMaterial, newUniform, ownedPart, shared, spriteMesh, swellNode, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { ISLAND } from './terrainStyle';

type F1 = THREE.Node<'float'>;
const DEG = Math.PI / 180;

/** The rig's numbers (metres, degrees). */
export const RIG = {
  lowerH: 22,
  upperH: 26,
  baseW: 9,
  midW: 6.4,
  topW: 3.6,
  /** The hinge stands this far behind the channel edge (on the island top). */
  inset: 4,
  /** Fraction of the fall at which the top section snaps off. */
  snapAt: 0.34,
  /** Resting tilt of the lower section from the vertical (a little under the horizontal) and of the broken top in the water. */
  restLower: 106,
  restUpper: 28,
  /** How deep the broken top sinks (m). */
  sunk: 3,
} as const;

export interface RigInfo {
  hinge: { x: number; y: number; z: number };
  dir: { x: number; z: number };
  splash: { x: number; y: number; z: number };
  crown: { x: number; y: number; z: number };
  wreckTop: { x: number; y: number; z: number };
  mist: readonly MistVolume[];
  /** Bodies of the derrick, in the order they are drawn. */
  bodies: readonly THREE.Object3D[];
  /** Pose at a catastrophe state, without touching the scene (tests): world position of the upper body's base. */
  upperBase(phase: 0 | 1 | 2, fall: number, since: number, out: THREE.Vector3): THREE.Vector3;
}

const _up = new THREE.Vector3(0, 1, 0);

// ───────────────────────────── geometry ─────────────────────────────

/** A four-legged lattice tower between y0 and y1, widths w0 to w1, `stages` bays (legs, rings, one diagonal per face and bay). */
function lattice(g: GeoBuilder, y0: number, y1: number, w0: number, w1: number, stages: number, t = 0.55): void {
  const corners: ReadonlyArray<readonly [number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < stages; i++) {
    const a = i / stages;
    const b = (i + 1) / stages;
    const ya = y0 + (y1 - y0) * a;
    const yb = y0 + (y1 - y0) * b;
    const wa = (w0 + (w1 - w0) * a) / 2;
    const wb = (w0 + (w1 - w0) * b) / 2;
    for (let k = 0; k < 4; k++) {
      const [cx, cz] = corners[k]!;
      const [nx, nz] = corners[(k + 1) % 4]!;
      beam(g, cx * wa, ya, cz * wa, cx * wb, yb, cz * wb, t);
      beam(g, cx * wb, yb, cz * wb, nx * wb, yb, nz * wb, t * 0.7);
      if ((i + k) % 2 === 0) beam(g, cx * wa, ya, cz * wa, nx * wb, yb, nz * wb, t * 0.5);
      else beam(g, nx * wa, ya, nz * wa, cx * wb, yb, cz * wb, t * 0.5);
    }
  }
}

/** Steel of the lower section: footing plates, the lattice and a work platform at two thirds. */
function lowerGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const { lowerH: H, baseW: w0, midW: w1 } = RIG;
  g.boxAt(0, 0.5, 0, w0 + 3, 1, w0 + 3);
  lattice(g, 1, H, w0, w1, 4);
  g.boxAt(0, H * 0.66, 0, w1 + 3.2, 0.4, w1 + 3.2);
  g.boxAt(0, H * 0.66 + 1.1, w1 / 2 + 1.55, w1 + 3.2, 2.2, 0.15);
  return g.build(false);
}

/** Steel of the upper section: lattice, the crown block, the sheave frame and the A-frame. */
function upperGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const { upperH: H, midW: w1, topW: w2 } = RIG;
  lattice(g, 0, H, w1, w2, 5);
  g.boxAt(0, H + 1.3, 0, w2 + 2.4, 2.6, w2 + 2.4);
  g.boxAt(0, H + 3.4, 0, 1.4, 1.6, w2 + 1);
  beam(g, -w2 / 2, H + 2.6, 0, 0, H + 6.5, 0, 0.5);
  beam(g, w2 / 2, H + 2.6, 0, 0, H + 6.5, 0, 0.5);
  g.boxAt(0, H * 0.5, 0, w1 * 0.7 + 1.6, 0.35, w1 * 0.7 + 1.6);
  return g.build(false);
}

/** The lamp cubes of both sections (red, pulsing: the tell). */
function lampGeometry(upper: boolean): THREE.BufferGeometry {
  const g = new GeoBuilder();
  if (upper) {
    const y = RIG.upperH + 2.8;
    const w = RIG.topW / 2 + 1.5;
    for (const [x, z] of [[-w, -w], [w, -w], [w, w], [-w, w]] as const) g.boxAt(x, y, z, 0.9, 0.9, 0.9);
    g.boxAt(0, RIG.upperH + 7, 0, 1.1, 1.1, 1.1);
    for (const [x, z] of [[-1, -1], [1, 1]] as const) g.boxAt(x * RIG.midW * 0.45, RIG.upperH * 0.5 + 0.6, z * RIG.midW * 0.45, 0.8, 0.8, 0.8);
  } else {
    const y = RIG.lowerH * 0.66 + 0.5;
    const w = RIG.midW / 2 + 1.7;
    for (const [x, z] of [[-w, -w], [w, -w], [w, w], [-w, w]] as const) g.boxAt(x, y, z, 0.8, 0.8, 0.8);
  }
  return g.build(false);
}

function lampMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:rigLamp';
  const t = fx.time as unknown as F1;
  // the registry's rig lamp swell: one smooth red pulse a second (0.9 Hz), 45 % deep; each lamp breathes a little apart
  const sw = swellNode(SWELLS.rigLamp, t, positionWorld.x.mul(0.31).add(positionWorld.z.mul(0.27)));
  const c = new THREE.Color(PAL.rigLamp);
  m.colorNode = mix(vec3(c.r, c.g, c.b).mul(1.1), vec3(c.r, c.g, c.b).mul(5.5), sw.sub(0.55).mul(1.1).clamp(0, 1)).mul(float(1));
  return m;
}

// ───────────────────────────── splash sprites ─────────────────────────────

function splashSeeds(rnd: () => number, x: number, y: number, z: number, density: number): SpriteSeed[] {
  const out: SpriteSeed[] = [];
  // the foam wall: big slow puffs shooting up and out of the water
  for (let i = 0; i < scaled(40, density, 16); i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 7;
    out.push({
      x: x + Math.cos(a) * r, y: y + 0.4, z: z + Math.sin(a) * r, vx: Math.cos(a) * (1 + rnd() * 3), vy: 13 + rnd() * 15, vz: Math.sin(a) * (1 + rnd() * 3),
      size: 8 + rnd() * 8, life: 4.2 + rnd() * 2.2, phase: rnd() * 0.5, seed: rnd(),
    });
  }
  // the spray: small fast drops
  for (let i = 0; i < scaled(140, density, 50); i++) {
    const a = rnd() * Math.PI * 2;
    const s = 3 + rnd() * 11;
    out.push({
      x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 10 + rnd() * rnd() * 30, vz: Math.sin(a) * s,
      size: 1.4 + rnd() * 2.4, life: 2.8 + rnd() * 2.4, phase: rnd() * 0.7, seed: rnd(),
    });
  }
  // the ring: foam puffs racing outward across the basin
  for (let i = 0; i < scaled(64, density, 24); i++) {
    const a = (i / 64) * Math.PI * 2 + rnd() * 0.08;
    const s = 15 + rnd() * 9;
    out.push({
      x: x + Math.cos(a) * 5, y: y + 1.1, z: z + Math.sin(a) * 5, vx: Math.cos(a) * s, vy: 1 + rnd() * 2.5, vz: Math.sin(a) * s,
      size: 6 + rnd() * 5, life: 5 + rnd() * 2, phase: 0.1 + rnd() * 0.4, seed: rnd(),
    });
  }
  return out;
}

// ───────────────────────────── the rig ─────────────────────────────

const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** The pad the rig stands on (local frame: +X along the fall, +Z along the course; the hinge is the origin). */
export const PAD = { x0: -40, x1: 3.5, z0: -26, z1: 26 } as const;

export interface RigStand {
  hinge: { x: number; y: number; z: number };
  dir: { x: number; z: number };
  /** Local (lx, lz) to world x / z. */
  at(lx: number, lz: number, out: { x: number; z: number }): { x: number; z: number };
  /** Yaw (about +Y) that turns a box's local +X onto the fall direction. */
  yaw: number;
  /** Lowest ground under the pad (the pad's skirt reaches it). */
  low: number;
  halfWidth: number;
}

/** Where the rig stands: on the island, `inset` m behind the channel's left edge, on a pad that covers the highest ground under it. */
export function rigStand(ctx: BuildContext): RigStand {
  const c = CATASTROPHE;
  const f = site(ctx, c.splash.s, 0, 0);
  const hw = f.halfWidth;
  const hingeP = site(ctx, c.splash.s, -(hw + RIG.inset), 0);
  const dx = c.dir.x;
  const dz = c.dir.z;
  const at = (lx: number, lz: number, out: { x: number; z: number }): { x: number; z: number } => {
    out.x = hingeP.x + dx * lx - dz * lz;
    out.z = hingeP.z + dz * lx + dx * lz;
    return out;
  };
  let top = ISLAND.top;
  let low = Infinity;
  const q = { x: 0, z: 0 };
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 6; j++) {
      at(PAD.x0 + ((PAD.x1 - PAD.x0) * i) / 6, PAD.z0 + ((PAD.z1 - PAD.z0) * j) / 6, q);
      const h = ctx.ground.heightAt(q.x, q.z);
      top = Math.max(top, h);
      low = Math.min(low, h);
    }
  }
  return { hinge: { x: hingeP.x, y: top + 0.15, z: hingeP.z }, dir: { x: dx, z: dz }, at, yaw: Math.atan2(-dz, dx), low: Math.min(low, top), halfWidth: hw };
}

/** Build the rig, its splash, its mist and its wreck. Registered as one dynamic part. */
export function buildRig(ctx: BuildContext, fx: CalderaFx): RigInfo {
  const c = CATASTROPHE;
  const stand = rigStand(ctx);
  const hinge = stand.hinge;
  const dx = c.dir.x;
  const dz = c.dir.z;
  // the frame of the rig: +X along the fall (toward the outer rim), +Y up, +Z = X cross Y
  const G = new THREE.Object3D();
  G.name = 'caldera:rig';
  G.position.set(hinge.x, hinge.y, hinge.z);
  G.matrixAutoUpdate = true;
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(dx, 0, dz), _up, new THREE.Vector3(-dz, 0, dx));
  G.quaternion.setFromRotationMatrix(basis);
  ctx.root.add(G);

  const steel = ctx.materials.surface('rustSteel');
  const lowerGeo = lowerGeometry();
  const upperGeo = upperGeometry();
  const lamps = lampMaterial(fx);
  const lampLowerGeo = lampGeometry(false);
  const lampUpperGeo = lampGeometry(true);
  const lower = new THREE.Object3D();
  const upper = new THREE.Object3D();
  lower.name = 'caldera:rigLower';
  upper.name = 'caldera:rigUpper';
  const meshes: THREE.Mesh[] = [];
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, name: string, parent: THREE.Object3D): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    // the derrick's shadow is worth its draws on the two top presets only (the shadow pass stops casting on low)
    m.castShadow = ctx.quality === 'ultra' || ctx.quality === 'high';
    m.userData.noMerge = true;
    parent.add(m);
    meshes.push(m);
    return m;
  };
  mk(lowerGeo, steel, 'caldera:rigSteelLower', lower);
  mk(upperGeo, steel, 'caldera:rigSteelUpper', upper);
  const lampMeshes = [mk(lampLowerGeo, lamps, 'caldera:rigLampsLower', lower), mk(lampUpperGeo, lamps, 'caldera:rigLampsUpper', upper)];
  for (const l of lampMeshes) l.castShadow = false;
  G.add(lower, upper);

  // landing pose of the broken top, in the rig's frame (x along the fall, y up from the hinge, z along the course)
  const splashRel = new THREE.Vector3(c.splash.x - hinge.x, c.splash.y - hinge.y - RIG.sunk, c.splash.z - hinge.z);
  const Xw = new THREE.Vector3(dx, 0, dz);
  const Zw = new THREE.Vector3(-dz, 0, dx);
  const land = { x: splashRel.dot(Xw), y: splashRel.y, z: splashRel.dot(Zw) };

  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);

  const pose = { lowerTilt: 0, ux: 0, uy: 0, uz: 0, uTilt: 0, uTwist: 0 };
  const steadyTilt = (t: number): number => (0.35 * Math.sin(t * 0.7) + 0.12 * Math.sin(t * 1.9 + 1)) * DEG;
  /** Poses of both sections for a catastrophe state (pure). */
  const poseOf = (phase: 0 | 1 | 2, fall: number, since: number, time: number): void => {
    const L1 = RIG.lowerH;
    if (phase === 0) {
      const e = steadyTilt(time);
      pose.lowerTilt = e;
      pose.ux = L1 * Math.sin(e); pose.uy = L1 * Math.cos(e); pose.uz = 0;
      pose.uTilt = e * 1.8 + 0.25 * DEG * Math.sin(time * 1.3 + 2);
      pose.uTwist = 0;
      return;
    }
    const rest1 = RIG.restLower * DEG;
    let tau = fall;
    let settle = 0;
    if (phase === 2) { tau = 1; settle = Math.exp(-2.4 * since) * Math.sin(8 * since) * 2.2 * DEG; }
    // the lower section tips outward: slow start, accelerating
    pose.lowerTilt = rest1 * Math.pow(tau, 2.1) + settle;
    const snap = RIG.snapAt;
    const aTilt = pose.lowerTilt;
    if (tau <= snap) {
      pose.ux = L1 * Math.sin(aTilt); pose.uy = L1 * Math.cos(aTilt); pose.uz = 0;
      pose.uTilt = aTilt + 6 * DEG * smooth(tau / snap);
      pose.uTwist = 0;
    } else {
      // the top section leaves its mount where it snapped and falls to the splash point, tumbling
      const tb = snap;
      const a1 = rest1 * Math.pow(tb, 2.1);
      const bx = L1 * Math.sin(a1);
      const by = L1 * Math.cos(a1);
      const k = phase === 2 ? 1 : (tau - tb) / (1 - tb);
      const ex = k * k;
      const ez = smooth(k);
      pose.ux = bx + (land.x - bx) * ez;
      pose.uy = by + (land.y - by) * ex;
      pose.uz = land.z * ez;
      pose.uTilt = (a1 + 6 * DEG) + (RIG.restUpper * DEG - (a1 + 6 * DEG)) * ez;
      pose.uTwist = 0.7 * Math.sin(k * 3.2) * (1 - k) + (phase === 2 ? 0.12 : 0);
      if (phase === 2) { pose.uy += 0.3 * Math.exp(-1.3 * since) * Math.sin(5.2 * since); pose.uTilt += 0.025 * Math.exp(-0.8 * since) * Math.sin(3.1 * since); }
    }
  };
  const apply = (): void => {
    q1.setFromAxisAngle(zAxis, -pose.lowerTilt);
    lower.quaternion.copy(q1);
    upper.position.set(pose.ux, pose.uy, pose.uz);
    q1.setFromAxisAngle(zAxis, -pose.uTilt);
    q2.setFromAxisAngle(yAxis, pose.uTwist);
    upper.quaternion.copy(q1).multiply(q2);
  };
  poseOf(0, 0, -1, 0);
  apply();

  // ───── static neighbours: the well-head steam (the tell, and what stays after) ─────
  const steamLook = { base: [1.7, 0.95, 0.5] as [number, number, number], top: [0.7, 0.64, 0.6] as [number, number, number], alpha: 0.26 };
  const steamMat = shared(fx, 'steam:rig', () => createSteamMaterial(fx, steamLook, 'caldera:rigSteam'));
  const rndS = ctx.rng('rig:steam');
  const wellP = new THREE.Vector3(-9, 0, 5).applyQuaternion(G.quaternion).add(G.position);
  const steamSeeds: SpriteSeed[] = [];
  for (let i = 0; i < scaled(18, ctx.q.density, 8); i++) {
    steamSeeds.push({
      x: wellP.x + (rndS() - 0.5) * 2, y: wellP.y + 1, z: wellP.z + (rndS() - 0.5) * 2, vx: 1.2 + rndS(), vy: 6 + rndS() * 4, vz: 0.6 + rndS() * 0.5,
      size: 4 + rndS() * 4, life: 4 + rndS() * 2, phase: rndS(), seed: rndS(),
    });
  }
  const steamGeo = buildSprites(steamSeeds, 8);
  const steamMesh = spriteMesh(ctx, 'caldera:rigSteam', steamGeo, steamMat, { renderOrder: 7, cullDist: 700 });

  // ───── the splash ─────
  const since = newUniform(0);
  const gate = newUniform(0);
  const sprayMat = createSprayMaterial(since, gate);
  const sprays = buildSprites(splashSeeds(ctx.rng('rig:splash'), c.splash.x, c.splash.y, c.splash.z, ctx.q.density), 120);
  const sprayMesh = spriteMesh(ctx, 'caldera:splash', sprays, sprayMat, { renderOrder: 9, cullDist: 900, frustumCulled: false });
  sprayMesh.visible = false;

  // the wreck: a fire and steam at the broken top
  const wreckSteam = shared(fx, 'steam:wreck', () => createSteamMaterial(fx, { base: [1.9, 0.8, 0.3], top: [0.45, 0.4, 0.4], alpha: 0.3 }, 'caldera:wreckSteam'));
  const wreckTop = new THREE.Vector3(land.x, land.y + RIG.upperH * Math.cos(RIG.restUpper * DEG) * 0.9, land.z).applyQuaternion(G.quaternion).add(G.position);
  const wreckSeeds: SpriteSeed[] = [];
  const rndW = ctx.rng('rig:wreck');
  for (let i = 0; i < scaled(22, ctx.q.density, 8); i++) {
    wreckSeeds.push({
      x: wreckTop.x + (rndW() - 0.5) * 4, y: wreckTop.y - 8 + rndW() * 6, z: wreckTop.z + (rndW() - 0.5) * 4, vx: 1.5 + rndW(), vy: 5 + rndW() * 3, vz: 0.6 + rndW(),
      size: 4 + rndW() * 5, life: 4.5 + rndW() * 2, phase: rndW(), seed: rndW(),
    });
  }
  const wreckGeo = buildSprites(wreckSeeds, 10);
  const wreckMesh = spriteMesh(ctx, 'caldera:wreckSteam', wreckGeo, wreckSteam, { renderOrder: 7, cullDist: 800 });
  wreckMesh.visible = false;
  // the fire on the broken top: burning gas, a bright base grading to soot (sprites, no flicker: the glow swells on the registry)
  const fireMat = shared(fx, 'steam:fire', () => createSteamMaterial(fx, { base: [3.6, 1.35, 0.35], top: [0.5, 0.22, 0.12], alpha: 0.55 }, 'caldera:wreckFire'));
  const rndF = ctx.rng('rig:fire');
  const fireSeeds: SpriteSeed[] = [];
  for (let i = 0; i < scaled(16, ctx.q.density, 6); i++) {
    fireSeeds.push({
      x: wreckTop.x + (rndF() - 0.5) * 3, y: wreckTop.y - 7, z: wreckTop.z + (rndF() - 0.5) * 3, vx: 0.6 + rndF() * 0.6, vy: 5 + rndF() * 4, vz: 0.3 + rndF() * 0.4,
      size: 3 + rndF() * 3, life: 2 + rndF() * 1.2, phase: rndF(), seed: rndF(),
    });
  }
  const fireGeo = buildSprites(fireSeeds, 8);
  const fireMesh = spriteMesh(ctx, 'caldera:wreckFire', fireGeo, fireMat, { renderOrder: 8, cullDist: 800 });
  fireMesh.visible = false;

  // ───── mist (the only volumes of the course that move) ─────
  const mA: MistVolume = { x: c.splash.x, y: c.splash.y, z: c.splash.z, radius: 44, height: 30, density: 0 };
  const mB: MistVolume = { x: c.splash.x, y: c.splash.y, z: c.splash.z, radius: 26, height: 16, density: 0 };
  ctx.mist.push(mA, mB);

  // ───── lights ─────
  const crown = new THREE.Vector3(0, RIG.lowerH + RIG.upperH + 4, 0).applyQuaternion(G.quaternion).add(G.position);
  const lit = { crown: 1, wreck: 0 };
  ctx.lights.add({
    x: crown.x, y: crown.y, z: crown.z, color: PAL.rigLamp, intensity: 760, distance: 78, volumetric: 0.6,
    pulse: (t) => lit.crown * (0.4 + 0.6 * ((swell(SWELLS.rigLamp, t, 0) - (1 - SWELLS.rigLamp.depth)) / (2 * SWELLS.rigLamp.depth))),
  });
  ctx.lights.add({
    x: wreckTop.x, y: wreckTop.y - 6, z: wreckTop.z, color: '#ff7a24', intensity: 900, distance: 64, volumetric: 0.5,
    pulse: (t) => lit.wreck * swell(SWELLS.vent, t, 1.1),
  });

  // ───── animation ─────
  const part: DynamicPart = {
    update(_dt: number, time: number): void {
      const cat = fx.cat;
      poseOf(cat.phase, cat.fall, cat.since, time);
      apply();
      const after = cat.phase === 2;
      const falling = cat.phase === 1;
      lampMeshes[0]!.visible = !after;
      lampMeshes[1]!.visible = !after;
      lit.crown = cat.phase === 0 ? 1 : falling ? 1 - smooth(cat.fall / 0.4) : 0;
      lit.wreck = after ? smooth(cat.since / 1.5) : 0;
      const splashing = after && cat.since < 10.5;
      sprayMesh.visible = splashing;
      since.value = after ? cat.since : 0;
      gate.value = splashing ? smooth(cat.since / 0.15) * (1 - smooth((cat.since - 7) / 3.4)) : 0;
      wreckMesh.visible = after;
      fireMesh.visible = after;
      // the surge: a wall of mist at the impact, a lingering haze after it; before the impact the volumes are zero
      if (after) {
        const t = cat.since;
        mA.density = 0.95 * smooth(t / 0.4) * (1 - smooth((t - 4) / 4)) + 0.2;
        mB.density = mA.density * 0.8;
      } else { mA.density = 0; mB.density = 0; }
    },
    dispose(): void {
      G.removeFromParent();
    },
  };
  ctx.addDynamic(part);
  ownedPart(ctx, [steamMesh, sprayMesh, wreckMesh, fireMesh], [lowerGeo, upperGeo, lampLowerGeo, lampUpperGeo, steamGeo, sprays, wreckGeo, fireGeo, sprayMat, lamps]);

  const scratchV = new THREE.Vector3();
  return {
    hinge, dir: { x: dx, z: dz }, splash: { x: c.splash.x, y: c.splash.y, z: c.splash.z },
    crown: { x: crown.x, y: crown.y, z: crown.z }, wreckTop: { x: wreckTop.x, y: wreckTop.y, z: wreckTop.z },
    mist: [mA, mB], bodies: [lower, upper],
    upperBase(phase, fall, since, out): THREE.Vector3 {
      poseOf(phase, fall, since, 0);
      scratchV.set(pose.ux, pose.uy, pose.uz).applyQuaternion(G.quaternion).add(G.position);
      return out.copy(scratchV);
    },
  };
}

export { RIG_LAMP_HZ };
