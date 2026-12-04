/**
 * Boost pickups (spec 2.3): Blue Surge Cell, Crimson Overdrive Core (bigger, double ring), Apex Gold Core
 * (radiant, double ring, vertical beacon shaft visible from 350 m).
 *
 * Draw calls: ONE InstancedMesh each for canister caps (library titanium), glowing cores and holographic
 * rings, covering every pickup of every kind (per-instance colour/scale), plus one fx.beam per gold core.
 * Index i of layout.pickups matches world.pickupReadyAt[i]; pickups scale-pop in/out in ~0.15 s.
 * Surface canisters (with their rings, lights and beams) ride the waves by the simulation's own offset (floating.ts), and a
 * collected canister arcs into the grabbing boat in 120 ms (magnet.ts).
 * update() allocates nothing: phases/orientations are precomputed and scratch objects are shared.
 */
import * as THREE from 'three/webgpu';
import type { PickupKind, PlayableTrackId } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, LightSource, SceneryModule, TrackFrame } from '../kit/types';
import { FloatSet, pickupRides } from './floating';
import { PickupMagnet } from './magnet';
import {
  Owner, UP, addPhaseAttribute, createInstanced, dist2, frameQuat, holoTubeMaterial, instanceEmissiveMaterial, phaseOf, popScale,
} from './gameplayKit';

interface Look {
  color: string;
  scale: number;
  rings: readonly number[];
  spin: number;
  bob: number;
}

const LOOK: Record<PickupKind, Look> = {
  blue: { color: '#00E5FF', scale: 1.0, rings: [1.25], spin: 1.6, bob: 0.22 },
  crimson: { color: '#FF2A4B', scale: 1.3, rings: [1.55, 1.25], spin: 2.2, bob: 0.25 },
  gold: { color: '#FFD000', scale: 1.65, rings: [1.95, 1.55], spin: 2.8, bob: 0.25 },
};

const POP_SECONDS = 0.15;
/**
 * The gold canister's beacon shaft. A course may stand a slim faint one of its own (opt-in) where the tall one draws a solid column
 * across its dark tunnels: `nearFade` thins it away as the camera closes, `underRoofs` stops it short of a tunnel's roof.
 */
type GoldShaft = { radiusBottom: number; radiusTop: number; height: number; color: string; intensity: number; flicker: number; nearFade?: number; underRoofs?: boolean };
const GOLD_SHAFT_DEFAULT: GoldShaft = { radiusBottom: 0.9, radiusTop: 2.2, height: 320, color: '#ffd000', intensity: 2.6, flicker: 0.12 };
const GOLD_SHAFT: Partial<Record<PlayableTrackId, GoldShaft>> = {
  // among towers and under a storm ceiling a 320 m shaft reads as a stray yellow line in the sky; a short one still marks the
  // canister from a long way off
  kowloon: { radiusBottom: 0.7, radiusTop: 1.15, height: 24, color: '#ffd000', intensity: 1.5, flicker: 0.12 },
  caldera: { radiusBottom: 0.26, radiusTop: 0.55, height: 12, color: '#ffd000', intensity: 0.9, flicker: 0.05, nearFade: 26, underRoofs: true },
};
const CULL_PICKUP = 520; // m: canisters/rings beyond this are not drawn (gold beams always are)

function buildCapsGeometry(detail = 1): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const seg = detail >= 0.85 ? 16 : detail >= 0.6 ? 11 : 8; // sector:budget: canister tessellation by quality
  g.cylAt(0, -0.46, 0, 0.2, 0.3, 0.1, seg, 'both');
  g.cylAt(0, 0.36, 0, 0.3, 0.2, 0.1, seg, 'both');
  g.cylAt(0, -0.36, 0, 0.32, 0.32, 0.045, seg, 'both');
  g.cylAt(0, 0.315, 0, 0.32, 0.32, 0.045, seg, 'both');
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    g.boxAt(Math.cos(a) * 0.27, 0, Math.sin(a) * 0.27, 0.045, 0.74, 0.045, -a);
  }
  return g.build(false);
}

function buildCoreGeometry(detail = 1): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const seg = detail >= 0.85 ? 16 : detail >= 0.6 ? 11 : 8; // sector:budget
  g.cylAt(0, -0.38, 0, 0.215, 0.215, 0.76, seg, 'none');
  g.sphereAt(0, 0, 0, 0.17, 0.4, 0.17, seg >= 16 ? 12 : Math.max(8, seg - 4), seg >= 16 ? 8 : Math.max(5, seg / 2 - 1));
  return g.build(false);
}

function buildRingGeometry(detail: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // torus() lies in XZ; pitch 90 deg stands it in the XY plane with its axis along +Z (= the track direction)
  // sector:budget: full tessellation on ultra/high (detail >= 0.85), 36 x 6 on medium, 28 x 5 on low (a pickup ring is ~1 m wide)
  const seg = detail >= 0.85 ? 56 : detail >= 0.6 ? 28 : 22;
  const tube = detail >= 0.85 ? 8 : detail >= 0.6 ? 5 : 4;
  g.torus(xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1, 0.065, seg, tube);
  return g.build(false);
}

export const buildPickups: SceneryModule = (ctx: BuildContext) => {
  const pickups = ctx.layout.pickups;
  const n = pickups.length;
  if (n === 0) return;

  const owner = new Owner();
  const gain = 3.2;
  const capsGeo = owner.geo(buildCapsGeometry(ctx.q.detail));
  const coreGeo = owner.geo(buildCoreGeometry(ctx.q.detail));
  const ringGeo = owner.geo(buildRingGeometry(ctx.q.detail));
  const capsMat = ctx.materials.surface('titanium');
  const corePhase = addPhaseAttribute(coreGeo, n);
  const ringPhaseSrc = (() => { let t = 0; for (const p of pickups) t += LOOK[p.kind].rings.length; return t; })();
  const ringPhase = addPhaseAttribute(ringGeo, ringPhaseSrc);
  const coreMat = owner.mat(instanceEmissiveMaterial(ctx.fx.time, gain, 0.18));
  const ringMat = owner.mat(holoTubeMaterial(ctx.fx.time, { gain: 2.4, additive: true, dashes: 12, speed: 2.8 }));

  // per-pickup tables
  const kinds: PickupKind[] = [];
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const phase = new Float32Array(n);
  const ringBase = new Int32Array(n);
  const ringMax = new Float32Array(n);
  const baseQuat: THREE.Quaternion[] = [];
  const vis = new Float32Array(n); // 0..1 (pop)
  const burst = new Float32Array(n); // collect flash 1..0
  let ringTotal = 0;
  const float = new FloatSet(ctx, n);
  const rides = new Uint8Array(n);
  const magnet = new PickupMagnet(n, ctx.boats);
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const p = pickups[i]!;
    ctx.frame(p.branch, p.s, p.u, p.h ?? 1.2, f);
    kinds.push(p.kind);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    float.set(i, p, f.x, f.y, f.z);
    rides[i] = pickupRides(ctx.water, p.h ?? 1.2) ? 1 : 0;
    phase[i] = phaseOf(i, 3);
    ringMax[i] = Math.max(0.75, (p.h ?? 1.2) - LOOK[p.kind].bob - 0.08); // keep the lowest arc out of the water
    baseQuat.push(frameQuat(f, new THREE.Quaternion()));
    ringBase[i] = ringTotal;
    ringTotal += LOOK[p.kind].rings.length;
    vis[i] = 1;
  }

  const caps = createInstanced(owner, ctx.root, capsGeo, capsMat, n, 'pickups:caps');
  const cores = createInstanced(owner, ctx.root, coreGeo, coreMat, n, 'pickups:cores', true);
  const rings = createInstanced(owner, ctx.root, ringGeo, ringMat, ringTotal, 'pickups:rings', true);
  // Only DRAWN pickups are packed at the front of the instance buffers (mesh.count = how many), so the GPU
  // never processes collected / distant ones. slotOf[i] = instance slot of pickup i, -1 when not drawn.
  const slotOf = new Int32Array(n).fill(-1);
  const ringSlotOf = new Int32Array(n).fill(-1);
  caps.userData.slotOf = slotOf;
  cores.userData.slotOf = slotOf;
  rings.userData.slotOf = ringSlotOf;
  const kindColor: Record<PickupKind, THREE.Color> = {
    blue: new THREE.Color(LOOK.blue.color), crimson: new THREE.Color(LOOK.crimson.color), gold: new THREE.Color(LOOK.gold.color),
  };
  for (const m of [caps, cores, rings]) { m.count = 0; m.visible = false; }
  const coreColors = cores.instanceColor!.array as Float32Array;
  const ringColors = rings.instanceColor!.array as Float32Array;

  // gold beacon shafts + sparing real lights
  const beams: Array<{ mesh: THREE.Mesh; i: number }> = [];
  const lamps: Array<LightSource | undefined> = new Array(n).fill(undefined);
  for (let i = 0; i < n; i++) {
    const kind = kinds[i]!;
    if (kind === 'gold') {
      const { underRoofs, ...shaft } = GOLD_SHAFT[ctx.layout.id] ?? GOLD_SHAFT_DEFAULT;
      const p = pickups[i]!;
      const roof = underRoofs ? ctx.layout.tunnels.find((t) => t.branch === p.branch && p.s >= t.s0 && p.s <= t.s1) : undefined;
      if (roof) shaft.height = Math.max(3, Math.min(shaft.height, ctx.frame(p.branch, p.s, p.u, 0, f).y + roof.height - 1.5 - (py[i]! - 0.5)));
      const beam = ctx.fx.beam(shaft);
      beam.position.set(px[i]!, py[i]! - 0.5, pz[i]!);
      beam.frustumCulled = true;
      owner.obj(beam, ctx.root);
      beams.push({ mesh: beam, i });
    }
    if (kind !== 'blue') {
      const look = LOOK[kind];
      const base = kind === 'gold' ? 60 : 42;
      const ph = phase[i]!;
      const idx = i;
      lamps[i] = ctx.lights.add({
        x: px[i]!, y: py[i]! + 0.3, z: pz[i]!, color: look.color, intensity: base, distance: kind === 'gold' ? 24 : 18,
        moving: true,
        pulse: (time: number) => vis[idx]! * (0.82 + 0.18 * Math.sin(time * 3.1 + ph)),
      });
    }
  }

  // collect flash
  owner.on(ctx.bus.on('pickup', (e) => {
    const k = e.other;
    if (k < 0 || k >= n) return;
    burst[k] = 1;
    if (slotOf[k]! >= 0) magnet.start(k, e.boat); // only a canister that is on screen flies
  }));

  // scratch
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const can = new THREE.Vector3(); // the canister: at its rest point, or on its way into a boat
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const cull2 = CULL_PICKUP * CULL_PICKUP;

  let prevCount = 0;
  const part: DynamicPart = {
    update(dt, time, camera, world) {
      const readyAt = world ? world.pickupReadyAt : null;
      const step = dt / POP_SECONDS;
      let wc = 0; // next free canister slot
      let wr = 0; // next free ring slot
      for (let i = 0; i < n; i++) {
        const ready = !world || !readyAt || i >= readyAt.length || world.time >= readyAt[i]!;
        const target = ready ? 1 : 0;
        let v = vis[i]!;
        if (v !== target) {
          v += Math.max(-step, Math.min(step, target - v));
          vis[i] = v;
        }
        let b = burst[i]!;
        if (b > 0) {
          b = Math.max(0, b - dt * 2.8);
          burst[i] = b;
        }
        const kind = kinds[i]!;
        const look = LOOK[kind];
        const active = (v > 0.001 || b > 0.001 || magnet.flying(i)) && dist2(camera, px[i]!, py[i]!, pz[i]!) < cull2;
        if (!active) {
          magnet.cancel(i);
          slotOf[i] = -1;
          ringSlotOf[i] = -1;
          continue;
        }
        const nr = look.rings.length;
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
        const pop = (flight === 'flying' ? magnet.shrink : popScale(v, target === 1)) * look.scale;
        // canister: spin about the vertical, tiny sway
        eul.set(Math.sin(time * 1.1 + ph) * 0.06, spin, Math.cos(time * 0.9 + ph) * 0.05, 'YXZ');
        q.setFromEuler(eul);
        m4.compose(can, q, sca.set(pop, pop, pop));
        slotOf[i] = wc;
        caps.setMatrixAt(wc, m4);
        cores.setMatrixAt(wc, m4);
        coreColors[wc * 3] = col.r; coreColors[wc * 3 + 1] = col.g; coreColors[wc * 3 + 2] = col.b;
        corePhase.array[wc] = ph;
        wc++;
        // ring A faces the travel direction and rocks; ring B (if any) spins about the vertical
        const flashK = b > 0 ? b * (1 + 1.6 * (1 - b)) : 0;
        ringSlotOf[i] = wr;
        for (let r = 0; r < nr; r++) {
          const rs = Math.min(look.rings[r]!, ringMax[i]! * (r === 0 ? 1 : 0.8)) * Math.max(popScale(v, target === 1), flashK);
          if (r === 0) {
            eul.set(0, Math.sin(time * 0.9 + ph) * 0.14, Math.sin(time * 1.3 + ph * 2) * 0.1, 'YXZ');
            q2.setFromEuler(eul);
            q.copy(baseQuat[i]!).multiply(q2);
          } else {
            q2.setFromAxisAngle(UP, spin * 0.55 + ph + Math.PI / 2);
            q.copy(baseQuat[i]!).premultiply(q2);
          }
          m4.compose(pos, q, sca.set(rs, rs, rs));
          rings.setMatrixAt(wr, m4);
          ringColors[wr * 3] = col.r; ringColors[wr * 3 + 1] = col.g; ringColors[wr * 3 + 2] = col.b;
          ringPhase.array[wr] = ph + r * 1.9;
          wr++;
        }
      }
      caps.count = wc;
      cores.count = wc;
      rings.count = wr;
      const show = wc > 0;
      caps.visible = show;
      cores.visible = show;
      rings.visible = wr > 0;
      if (wc > 0 || prevCount > 0) {
        caps.instanceMatrix.needsUpdate = true;
        cores.instanceMatrix.needsUpdate = true;
        cores.instanceColor!.needsUpdate = true;
        rings.instanceMatrix.needsUpdate = true;
        rings.instanceColor!.needsUpdate = true;
        corePhase.attr.needsUpdate = true;
        ringPhase.attr.needsUpdate = true;
      }
      prevCount = wc;
      for (let k = 0; k < beams.length; k++) {
        const bm = beams[k]!;
        const v = vis[bm.i]!;
        bm.mesh.visible = v > 0.01;
        bm.mesh.scale.set(v, 1, v);
        bm.mesh.position.y = py[bm.i]! - 0.5 + (rides[bm.i] === 1 ? float.offset(bm.i, time) : 0);
      }
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
