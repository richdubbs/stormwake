/**
 * Neon boost pods: BLUE and RED (true crimson) boost pods plus the Apex Gold core.
 * The shared pickups builder does not fit this course (a flickering gold beam, shimmering cores: flicker strobes).
 *
 * Here: cores, rings and lights that swell on every beat, a blazing beam with flicker 0, and a HUGE collect burst
 * (one smooth ring swelling to BURST_PEAK over BURST_ATTACK_S and blazing, then shrinking away).
 *
 * Same contract as the shared builder: meshes 'pickups:caps' / 'pickups:cores' / 'pickups:rings', index i matches
 * world.pickupReadyAt[i], drawn items are packed at the front (userData.slotOf). Pods ride the waves (../floating) and
 * fly into the grabbing boat (../magnet). update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { smoothstep } from '../../../../core/math';
import type { PickupKind } from '../../../../core/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, LightSource, SceneryModule, TrackFrame } from '../../kit/types';
import { FloatSet, pickupRides } from '../floating';
import { PickupMagnet } from '../magnet';
import {
  Owner, UP, addPhaseAttribute, createInstanced, dist2, frameQuat, holoTubeMaterial, instanceEmissiveMaterial, phaseOf,
  popScale,
} from '../gameplayKit';
import { NEON, beatSwellAt } from './neonKit';

interface Look {
  color: string;
  scale: number;
  rings: readonly number[];
  spin: number;
  bob: number;
}

export const NEON_PICKUP_LOOK: Readonly<Record<PickupKind, Look>> = {
  blue: { color: NEON.cyan, scale: 1.0, rings: [1.25], spin: 1.3, bob: 0.2 },
  crimson: { color: NEON.rose, scale: 1.3, rings: [1.55, 1.25], spin: 1.7, bob: 0.22 },
  gold: { color: NEON.gold, scale: 1.65, rings: [1.95, 1.55], spin: 2.0, bob: 0.22 },
};

export const BURST_ATTACK_S = 0.12;
export const BURST_RELEASE_S = 0.45;
export const BURST_PEAK = 3.4;
/** Extra size of a pod and its rings at the top of a beat. */
const BEAT_CORE = 0.28;
const BEAT_RING = 0.16;
const POP_SECONDS = 0.15;
const CULL = 520;
/** Height of the shaft over a gold pod on a hidden route, m: well under every room's 24 m ceiling. */
export const SECRET_BEAM_M = 14;
/** Tube radius of a unit ring. */
const RING_TUBE = 0.06;
/**
 * A RING FADES AS THE LENS REACHES IT. The ring of a pod just collected swells to over 4 m, and the chase lens flies
 * through it a moment later: a blazing band as wide as the boat lay over the boat. A ring's light is gone within
 * RING_NEAR_ZERO_M of the lens (to its tube) and whole from RING_NEAR_FULL_M on. The ring is only light added to the
 * picture, so it thins away; nothing solid is removed, and the pod itself is not touched.
 */
export const RING_NEAR_ZERO_M = 2.5;
export const RING_NEAR_FULL_M = 9;

/** Share of a ring's light left with its tube `distance` metres from the lens. */
export function ringLensGain(distance: number): number {
  return smoothstep(RING_NEAR_ZERO_M, RING_NEAR_FULL_M, distance);
}

/** Distance from a point to the tube of a ring (centre, unit normal, radius) with the unit ring's proportions. */
export function ringDistance(point: THREE.Vector3, centre: THREE.Vector3, normal: THREE.Vector3, radius: number): number {
  const x = point.x - centre.x;
  const y = point.y - centre.y;
  const z = point.z - centre.z;
  const axial = x * normal.x + y * normal.y + z * normal.z;
  const radial = Math.sqrt(Math.max(0, x * x + y * y + z * z - axial * axial));
  return Math.max(0, Math.hypot(axial, radial - radius) - radius * RING_TUBE);
}

/** Ring scale multiplier `age` seconds after a collect (0 once the burst is over). */
export function burstScale(age: number): number {
  if (age < 0) return 0;
  if (age < BURST_ATTACK_S) return 1 + (BURST_PEAK - 1) * (age / BURST_ATTACK_S);
  return BURST_PEAK * Math.max(0, 1 - (age - BURST_ATTACK_S) / BURST_RELEASE_S);
}

function buildPodFrame(detail: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  for (const y of [0.52, -0.52]) { // the two crystal end caps
    const cap = new THREE.OctahedronGeometry(0.16, 0).scale(1, 0.8, 1).translate(0, y, 0);
    g.add(cap);
    cap.dispose();
  }
  const seg = detail >= 0.85 ? 20 : 12;
  g.torus(xf(0, 0.36, 0), 0.27, 0.028, seg, 4);
  g.torus(xf(0, -0.36, 0), 0.27, 0.028, seg, 4);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    g.boxAt(Math.cos(a) * 0.27, 0, Math.sin(a) * 0.27, 0.035, 0.74, 0.035, -a);
  }
  return g.build(false);
}

function buildCore(): THREE.BufferGeometry {
  const o = new THREE.OctahedronGeometry(0.27, 0);
  o.scale(1, 1.55, 1);
  return o;
}

function buildRing(detail: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const seg = detail >= 0.85 ? 56 : detail >= 0.6 ? 28 : 22;
  const tube = detail >= 0.85 ? 8 : detail >= 0.6 ? 5 : 4;
  g.torus(xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1, RING_TUBE, seg, tube);
  return g.build(false);
}

/** The direction a ring geometry faces: the axis it is thinnest along. */
function ringAxis(geometry: THREE.BufferGeometry): THREE.Vector3 {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  if (size.x <= size.y && size.x <= size.z) return new THREE.Vector3(1, 0, 0);
  return size.y <= size.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
}

export const buildNeonPickups: SceneryModule = (ctx: BuildContext) => {
  const pickups = ctx.layout.pickups;
  const n = pickups.length;
  if (n === 0) return;
  const owner = new Owner();
  const frameGeo = owner.geo(buildPodFrame(ctx.q.detail));
  const coreGeo = owner.geo(buildCore());
  const ringGeo = owner.geo(buildRing(ctx.q.detail));
  let ringCapacity = 0;
  for (const p of pickups) ringCapacity += NEON_PICKUP_LOOK[p.kind].rings.length;
  const corePhase = addPhaseAttribute(coreGeo, n);
  const ringPhase = addPhaseAttribute(ringGeo, ringCapacity);
  const coreMat = owner.mat(instanceEmissiveMaterial(ctx.fx.time, 3.6, 0)); // shimmer 0: random flicker would strobe
  const ringMat = owner.mat(holoTubeMaterial(ctx.fx.time, { gain: 3.2, additive: true, dashes: 6, speed: 1.6 }));
  let beat = 0;

  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const phase = new Float32Array(n);
  const ringMax = new Float32Array(n);
  const vis = new Float32Array(n).fill(1);
  const burst = new Float32Array(n).fill(-1); // seconds since collect; < 0 = none
  const baseQuat: THREE.Quaternion[] = [];
  const float = new FloatSet(ctx, n);
  const rides = new Uint8Array(n);
  const magnet = new PickupMagnet(n, ctx.boats);
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const p = pickups[i]!;
    ctx.frame(p.branch, p.s, p.u, p.h ?? 1.2, f);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    float.set(i, p, f.x, f.y, f.z);
    rides[i] = pickupRides(ctx.water, p.h ?? 1.2) ? 1 : 0;
    phase[i] = phaseOf(i, 3);
    ringMax[i] = Math.max(0.75, (p.h ?? 1.2) - NEON_PICKUP_LOOK[p.kind].bob - 0.08); // lowest arc stays out of the water
    baseQuat.push(frameQuat(f, new THREE.Quaternion()));
  }

  const caps = createInstanced(owner, ctx.root, frameGeo, ctx.materials.surface('titanium'), n, 'pickups:caps');
  const cores = createInstanced(owner, ctx.root, coreGeo, coreMat, n, 'pickups:cores', true);
  const rings = createInstanced(owner, ctx.root, ringGeo, ringMat, ringCapacity, 'pickups:rings', true);
  const slotOf = new Int32Array(n).fill(-1);
  const ringSlotOf = new Int32Array(n).fill(-1);
  caps.userData.slotOf = slotOf;
  cores.userData.slotOf = slotOf;
  rings.userData.slotOf = ringSlotOf;
  for (const m of [caps, cores, rings]) { m.count = 0; m.visible = false; }
  const kindColor: Record<PickupKind, THREE.Color> = {
    blue: new THREE.Color(NEON_PICKUP_LOOK.blue.color),
    crimson: new THREE.Color(NEON_PICKUP_LOOK.crimson.color),
    gold: new THREE.Color(NEON_PICKUP_LOOK.gold.color),
  };
  const coreColors = cores.instanceColor!.array as Float32Array;
  const ringColors = rings.instanceColor!.array as Float32Array;

  const beams: Array<{ mesh: THREE.Mesh; i: number }> = [];
  const lamps: Array<LightSource | undefined> = new Array(n).fill(undefined);
  for (let i = 0; i < n; i++) {
    const kind = pickups[i]!.kind;
    if (kind === 'gold') {
      // a gold pod of a hidden route must not announce the route from across the park: it keeps a short shaft that
      // the room's own walls hide (the clues are the notes, the sigil and each route's own tell)
      const hidden = ctx.layout.branches[pickups[i]!.branch]?.secret !== undefined;
      const beam = ctx.fx.beam({
        radiusBottom: 0.9, radiusTop: hidden ? 1.4 : 2.2, height: hidden ? SECRET_BEAM_M : 220, color: NEON.gold, intensity: 3.4, flicker: 0,
      });
      beam.position.set(px[i]!, py[i]! - 0.5, pz[i]!);
      owner.obj(beam, ctx.root);
      beams.push({ mesh: beam, i });
    }
    if (kind === 'blue') continue;
    const idx = i;
    lamps[i] = ctx.lights.add({
      x: px[i]!, y: py[i]! + 0.3, z: pz[i]!, color: NEON_PICKUP_LOOK[kind].color,
      intensity: kind === 'gold' ? 80 : 55, distance: kind === 'gold' ? 28 : 22,
      pulse: () => vis[idx]! * (1 + 0.9 * beat), moving: true,
    });
  }

  owner.on(ctx.bus.on('pickup', (e) => {
    const k = e.other;
    if (k < 0 || k >= n) return;
    burst[k] = 0;
    if (slotOf[k]! >= 0) magnet.start(k, e.boat); // only a pod that is on screen flies
  }));

  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const can = new THREE.Vector3(); // the pod: at its rest point, or on its way into a boat
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const faces = ringAxis(ringGeo);
  const normal = new THREE.Vector3();
  const cull2 = CULL * CULL;
  let prevCaps = 0;
  let prevRings = 0;

  const part: DynamicPart = {
    update(dt, time, camera, world) {
      const readyAt = world ? world.pickupReadyAt : null;
      const step = dt / POP_SECONDS;
      let wc = 0;
      let wr = 0;
      beat = beatSwellAt(ctx, time);
      for (let i = 0; i < n; i++) {
        const ready = !world || !readyAt || i >= readyAt.length || world.time >= readyAt[i]!;
        const target = ready ? 1 : 0;
        let v = vis[i]!;
        if (v !== target) {
          v += Math.max(-step, Math.min(step, target - v));
          vis[i] = v;
        }
        let age = burst[i]!;
        let swell = 0;
        if (age >= 0) {
          age += dt;
          if (age >= BURST_ATTACK_S + BURST_RELEASE_S) age = -1;
          burst[i] = age;
          swell = burstScale(age);
        }
        slotOf[i] = -1;
        ringSlotOf[i] = -1;
        if ((v <= 0.001 && swell <= 0.001 && !magnet.flying(i)) || dist2(camera, px[i]!, py[i]!, pz[i]!) >= cull2) {
          magnet.cancel(i);
          continue;
        }
        const kind = pickups[i]!.kind;
        const look = NEON_PICKUP_LOOK[kind];
        const col = kindColor[kind];
        const ph = phase[i]!;
        const bob = Math.sin(time * 1.6 + ph) * look.bob;
        const spin = time * look.spin + ph;
        const rise = rides[i] === 1 ? float.offset(i, time) : 0;
        pos.set(px[i]!, py[i]! + bob + rise, pz[i]!);
        const lamp = lamps[i];
        if (lamp) lamp.y = py[i]! + 0.3 + rise;
        can.copy(pos);
        const flight = magnet.step(i, dt, can);
        if (flight === 'arrived') {
          v = 0;
          vis[i] = 0; // it went into the boat: nothing is left behind to shrink
        }
        const shown = popScale(v, target === 1);
        if (v > 0.001 || flight === 'flying') {
          eul.set(Math.sin(time * 1.1 + ph) * 0.06, spin, Math.cos(time * 0.9 + ph) * 0.05, 'YXZ');
          q.setFromEuler(eul);
          m4.compose(can, q, sca.setScalar(
            (flight === 'flying' ? magnet.shrink : shown) * look.scale * (1 + BEAT_CORE * beat),
          ));
          slotOf[i] = wc;
          caps.setMatrixAt(wc, m4);
          cores.setMatrixAt(wc, m4);
          coreColors[wc * 3] = col.r; coreColors[wc * 3 + 1] = col.g; coreColors[wc * 3 + 2] = col.b;
          corePhase.array[wc] = ph;
          wc++;
        }
        ringSlotOf[i] = wr;
        for (let r = 0; r < look.rings.length; r++) {
          const base = Math.min(look.rings[r]!, ringMax[i]! * (r === 0 ? 1 : 0.8));
          const bursting = r === 0 && swell > 0;
          const rs = base * (bursting ? swell : shown * (1 + BEAT_RING * beat));
          // the burst blazes as it grows
          const blaze = bursting ? 1 + 1.4 * Math.max(0, (swell - 1) / (BURST_PEAK - 1)) : 1;
          if (r === 0) {
            eul.set(0, Math.sin(time * 0.9 + ph) * 0.14, Math.sin(time * 1.3 + ph * 2) * 0.1, 'YXZ');
            q2.setFromEuler(eul);
            q.copy(baseQuat[i]!).multiply(q2);
          } else {
            q2.setFromAxisAngle(UP, spin * 0.55 + ph + Math.PI / 2);
            q.copy(baseQuat[i]!).premultiply(q2);
          }
          m4.compose(pos, q, sca.setScalar(rs));
          rings.setMatrixAt(wr, m4);
          const lit = blaze * ringLensGain(ringDistance(camera.position, pos, normal.copy(faces).applyQuaternion(q), rs));
          ringColors[wr * 3] = col.r * lit; ringColors[wr * 3 + 1] = col.g * lit;
          ringColors[wr * 3 + 2] = col.b * lit;
          ringPhase.array[wr] = ph + r * 1.9;
          wr++;
        }
      }
      caps.count = wc;
      cores.count = wc;
      rings.count = wr;
      caps.visible = wc > 0;
      cores.visible = wc > 0;
      rings.visible = wr > 0;
      if (wc > 0 || prevCaps > 0) {
        caps.instanceMatrix.needsUpdate = true;
        cores.instanceMatrix.needsUpdate = true;
        cores.instanceColor!.needsUpdate = true;
        corePhase.attr.needsUpdate = true;
      }
      if (wr > 0 || prevRings > 0) {
        rings.instanceMatrix.needsUpdate = true;
        rings.instanceColor!.needsUpdate = true;
        ringPhase.attr.needsUpdate = true;
      }
      prevCaps = wc;
      prevRings = wr;
      for (let k = 0; k < beams.length; k++) {
        const b = beams[k]!;
        const v = vis[b.i]!;
        b.mesh.visible = v > 0.01;
        b.mesh.scale.set(v, 1, v);
        b.mesh.position.y = py[b.i]! - 0.5 + (rides[b.i] === 1 ? float.offset(b.i, time) : 0);
      }
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
