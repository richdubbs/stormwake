/**
 * Hazard Gauntlet objects in the neon theme: mine = "bad-trip orb" (spiked faceted orb with a soft hot-red
 * lamp), drum = psychedelic drum cluster, debris = floating crystal shards.
 *
 * On this course's dark, patterned water every hazard also floats inside a WARNING RING: a bright orange-red hoop
 * just above the waterline, with a red diamond on a post standing up from the middle. They are part of the hazard's
 * own mesh, so they add no draw call and go when the hazard goes.
 * The lamp is hot red, soft-edged and swells smoothly on every beat (MINE_LAMP_HZ is the track's beat rate): a
 * deep pulse, never the shared on-off blink.
 * Same contract as the shared builder: meshes 'hazards:mines' / 'hazards:mineTips' / 'hazards:drums' /
 * 'hazards:debris' (4 draw calls), shown in 'gauntlet' mode or when `always`, hidden while exploded, drawn items packed
 * at the front (userData.slotOf). update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { abs, dot, normalView, normalize, positionView, pow, vec3 } from 'three/tsl';
import { LAMP_MAX_HZ } from '../../../../core/flashSafety';
import type { GameMode } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { FloatSet } from '../floating';
import { Owner, UP, createInstanced, dist2, phaseOf, popScale } from '../gameplayKit';
import { NEON, NeonGeo, acquireNeonMaterial } from './neonKit';

export const MINE_LAMP_HZ = LAMP_MAX_HZ;
const LAMP_MEAN = 2.4;
const LAMP_SWING = 1.8;
const ORB_RADIUS = 0.6;
const POP_SECONDS = 0.12;
const CULL = 520;

/** Lamp brightness multiplier at `time`. With phase 0 the peaks fall on the beats of the track pulse. */
export function mineLampGain(time: number, phase: number): number {
  return LAMP_MEAN + LAMP_SWING * Math.cos(time * Math.PI * 2 * MINE_LAMP_HZ + phase);
}

/** Height of a warning ring over its hazard's origin (which floats at the waterline), and its colour's glow. */
const WARNING_Y = 0.42;
const WARNING_GLOW = 2.3;

/** A flat orange-red hoop of radius (rx, rz) round a hazard, with a black one inside it so that it reads anywhere. */
function warningRing(g: NeonGeo, rx: number, rz: number): void {
  const m = new THREE.Matrix4();
  const hoop = (scale: number, thickness: number, colour: string, glow: number): void => {
    const torus = new THREE.TorusGeometry(1, thickness, 5, 36);
    g.add(torus, xf(0, WARNING_Y, 0, rx * scale, rz * scale, 1, 0, Math.PI / 2, 0, m), colour, glow);
    torus.dispose();
  };
  hoop(1, 0.1, NEON.mineLamp, WARNING_GLOW);
  hoop(1.15, 0.05, NEON.orange, WARNING_GLOW * 0.8);
  hoop(0.87, 0.05, NEON.ink, 0.05);
  warningMarker(g);
}

/** The upright marker over every hazard: the height of its middle and its half height, m. */
export const WARNING_MARKER_Y = 2.5;
export const WARNING_MARKER_HALF_M = 0.7;

/**
 * A red diamond on a thin post. Seen from a boat some 40 or 50 m away the flat hoop is a sliver a few pixels tall,
 * lost among the reds in the walls and sky; an upright shape stays findable. Visual only, part of the hazard's own
 * mesh like the hoop.
 */
function warningMarker(g: NeonGeo): void {
  const m = new THREE.Matrix4();
  const diamond = new THREE.OctahedronGeometry(1, 0);
  g.add(diamond, xf(0, WARNING_MARKER_Y, 0, 0.48, WARNING_MARKER_HALF_M, 0.48, 0, 0, 0, m), NEON.mineLamp, WARNING_GLOW);
  diamond.dispose();
  const foot = ORB_RADIUS + 0.6;
  const top = WARNING_MARKER_Y - WARNING_MARKER_HALF_M;
  g.box(-0.05, 0.05, foot, top, -0.05, 0.05, NEON.orange, WARNING_GLOW * 0.7);
}

function buildOrb(): THREE.BufferGeometry {
  const g = new NeonGeo();
  warningRing(g, 1.7, 1.7);
  const body = new THREE.IcosahedronGeometry(ORB_RADIUS, 1);
  g.add(body, new THREE.Matrix4(), NEON.deep, 0.35);
  body.dispose();
  // spikes toward the corners of an icosahedron (skipping the top, where the lamp sits)
  const corners = new THREE.IcosahedronGeometry(1, 0);
  const cp = corners.getAttribute('position');
  const seen = new Set<string>();
  const dir = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const spike = new THREE.ConeGeometry(0.11, 0.42, 5);
  spike.translate(0, 0.21, 0);
  let i = 0;
  for (let k = 0; k < cp.count; k++) {
    dir.fromBufferAttribute(cp, k).normalize();
    const key = `${dir.x.toFixed(3)},${dir.y.toFixed(3)},${dir.z.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (dir.y > 0.8) continue;
    q.setFromUnitVectors(UP, dir);
    m.compose(dir.clone().multiplyScalar(ORB_RADIUS * 0.9), q, new THREE.Vector3(1, 1, 1));
    g.add(spike, m, i++ % 3 === 0 ? NEON.orange : NEON.mineLamp, 1.35);
  }
  spike.dispose();
  corners.dispose();
  // sickly equator band, lamp stalk, anchor stub
  const band = new THREE.TorusGeometry(ORB_RADIUS * 1.01, 0.035, 5, 24);
  g.add(band, xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0, m), NEON.orange, 1.8);
  band.dispose();
  g.box(-0.06, 0.06, ORB_RADIUS * 0.9, ORB_RADIUS + 0.2, -0.06, 0.06, NEON.deep, 0.3);
  g.box(-0.07, 0.07, -ORB_RADIUS - 0.5, -ORB_RADIUS * 0.9, -0.07, 0.07, NEON.ink, 0.1);
  return g.build();
}

function buildDrumCluster(): THREE.BufferGeometry {
  const g = new NeonGeo();
  warningRing(g, 2.2, 2.2);
  const shell = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 14);
  const band = new THREE.CylinderGeometry(0.302, 0.302, 0.09, 14, 1, true);
  const lid = new THREE.CylinderGeometry(0.2, 0.2, 0.04, 12);
  const place: Array<[number, number, number, number, number, number]> = [
    // x, y, z, yaw, pitch, roll (the shared drum cluster's footprint)
    [0, 0.28, 0, 0, 0, 0],
    [0.62, 0.2, 0.34, 0.9, 0.55, 0.25],
    [-0.5, 0.24, 0.46, -0.4, 1.45, 0.1],
  ];
  const bands: ReadonlyArray<readonly [number, string]> = [[-0.23, NEON.cyan], [0, NEON.magenta], [0.23, NEON.gold]];
  const base = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const m = new THREE.Matrix4();
  for (const [x, y, z, yaw, pitch, roll] of place) {
    xf(x, y, z, 1.3, 1.3, 1.3, yaw, pitch, roll, base);
    g.add(shell, base, NEON.deep, 0.3);
    for (const [by, colour] of bands) g.add(band, m.multiplyMatrices(base, local.makeTranslation(0, by, 0)), colour, 1.25);
    g.add(lid, m.multiplyMatrices(base, local.makeTranslation(0, 0.45, 0)), NEON.teal, 0.8);
  }
  shell.dispose();
  band.dispose();
  lid.dispose();
  return g.build();
}

function buildShards(): THREE.BufferGeometry {
  const g = new NeonGeo();
  warningRing(g, 3.9, 1.9);
  const shard = new THREE.OctahedronGeometry(1, 0);
  // x, y, z, half length, half width, yaw, roll, colour
  const items: Array<[number, number, number, number, number, number, number, string]> = [
    [-2.4, 0.12, 0.0, 1.15, 0.24, 0.1, 0.06, NEON.cyan],
    [-0.9, 0.34, 0.3, 0.55, 0.3, -0.5, 0.9, NEON.magenta],
    [0.2, 0.1, -0.3, 1.2, 0.2, 0.35, -0.08, NEON.violet],
    [1.35, 0.42, 0.05, 0.7, 0.28, 1.2, 1.15, NEON.teal],
    [2.45, 0.14, 0.35, 0.95, 0.22, -0.2, 0.1, NEON.magenta],
    [-1.55, 0.08, -0.6, 0.65, 0.16, 1.1, 0.0, NEON.violet],
    [0.9, 0.22, 0.62, 0.45, 0.2, -1.0, 0.55, NEON.cyan],
  ];
  const m = new THREE.Matrix4();
  for (const [x, y, z, len, wid, yaw, roll, colour] of items) {
    g.add(shard, xf(x, y, z, len, wid, wid, yaw, 0, roll, m), colour, 0.55);
  }
  shard.dispose();
  return g.build();
}

/** Additive halo whose opacity falls to zero at the silhouette, so the lamp has no hard edge. */
function lampMaterial(owner: Owner): THREE.MeshBasicNodeMaterial {
  const m = owner.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'neon:mineLamp';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const facing = abs(dot(normalView, normalize(positionView.negate())));
  m.colorNode = vec3(1);
  m.opacityNode = pow(facing, 2.2);
  return m;
}

type Kind = 'mine' | 'drum' | 'debris';

export const buildNeonHazards: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.hazards;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();
  const solid = acquireNeonMaterial(ctx, 'solid');

  const kindOf: Kind[] = [];
  const counts: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };
  for (let i = 0; i < n; i++) {
    const k = defs[i]!.kind;
    kindOf.push(k);
    counts[k]++;
  }

  const meshes: Partial<Record<Kind, THREE.InstancedMesh>> = {};
  let lamps: THREE.InstancedMesh | null = null;
  if (counts.mine > 0) {
    meshes.mine = createInstanced(owner, ctx.root, owner.geo(buildOrb()), solid.material, counts.mine, 'hazards:mines');
    const halo = new THREE.SphereGeometry(0.55, 16, 12);
    halo.translate(0, ORB_RADIUS + 0.3, 0);
    lamps = createInstanced(
      owner, ctx.root, owner.geo(halo), lampMaterial(owner), counts.mine, 'hazards:mineTips', true,
    );
  }
  if (counts.drum > 0) {
    meshes.drum = createInstanced(
      owner, ctx.root, owner.geo(buildDrumCluster()), solid.material, counts.drum, 'hazards:drums',
    );
  }
  if (counts.debris > 0) {
    meshes.debris = createInstanced(
      owner, ctx.root, owner.geo(buildShards()), solid.material, counts.debris, 'hazards:debris',
    );
  }

  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const yaw0 = new Float32Array(n);
  const phase = new Float32Array(n);
  const vis = new Float32Array(n);
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  const rng = ctx.rng('hazards');
  const float = new FloatSet(ctx, n);
  const sineShare = ctx.water ? 0.35 : 1; // on real waves the prop's own bob is only a shiver
  for (let i = 0; i < n; i++) {
    const d = defs[i]!;
    ctx.frame(d.branch, d.s, d.u, d.h ?? 0, f);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    float.set(i, d, f.x, f.y, f.z);
    yaw0[i] = rng() * Math.PI * 2;
    phase[i] = phaseOf(i, 11);
  }
  const floatY: Record<Kind, number> = { mine: 0.16, drum: 0.05, debris: 0.02 };
  const spinRate: Record<Kind, number> = { mine: 0.18, drum: 0.1, debris: 0.06 };
  const wobble: Record<Kind, number> = { mine: 0.05, drum: 0.09, debris: 0.05 };
  const bobAmp: Record<Kind, number> = { mine: 0.16, drum: 0.2, debris: 0.12 };

  const slotOf = new Int32Array(n).fill(-1);
  for (const m of [meshes.mine, meshes.drum, meshes.debris, lamps]) {
    if (!m) continue;
    m.userData.slotOf = slotOf;
    m.count = 0;
    m.visible = false;
  }
  const lampBase = new THREE.Color(NEON.mineLamp);
  const lampColour = new THREE.Color();
  let gauntlet = false;
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const cull2 = CULL * CULL;
  const used: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };
  const prevUsed: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };
  const KINDS = ['mine', 'drum', 'debris'] as const;

  const part: DynamicPart = {
    setMode(mode: GameMode) {
      gauntlet = mode === 'gauntlet';
    },
    update(dt, time, camera, world) {
      const readyAt = world ? world.hazardReadyAt : null;
      const step = dt / POP_SECONDS;
      used.mine = 0; used.drum = 0; used.debris = 0;
      for (let i = 0; i < n; i++) {
        const kind = kindOf[i]!;
        const exploded = !!world && !!readyAt && i < readyAt.length && world.time < readyAt[i]!;
        const want = (defs[i]!.always || gauntlet) && !exploded ? 1 : 0;
        let v = vis[i]!;
        if (v !== want) {
          v += Math.max(-step, Math.min(step, want - v));
          vis[i] = v;
        }
        slotOf[i] = -1;
        if (v <= 0.001 || dist2(camera, px[i]!, py[i]!, pz[i]!) > cull2) continue;
        const s = used[kind]++;
        slotOf[i] = s;
        const ph = phase[i]!;
        const bob = Math.sin(time * 1.25 + ph) * bobAmp[kind] * sineShare + float.clamped(i, time);
        const w = wobble[kind];
        eul.set(Math.sin(time * 0.9 + ph * 1.3) * w, yaw0[i]! + time * spinRate[kind], Math.sin(time * 1.1 + ph) * w, 'YXZ');
        q.setFromEuler(eul);
        pos.set(px[i]!, py[i]! + floatY[kind] + bob, pz[i]!);
        m4.compose(pos, q, sca.setScalar(popScale(v, want === 1)));
        meshes[kind]!.setMatrixAt(s, m4);
        if (kind === 'mine' && lamps) {
          lamps.setMatrixAt(s, m4);
          // all lamps beat together, with the music
          lamps.setColorAt(s, lampColour.copy(lampBase).multiplyScalar(mineLampGain(time, 0)));
        }
      }
      for (let k = 0; k < KINDS.length; k++) {
        const kind = KINDS[k]!;
        const mesh = meshes[kind];
        if (!mesh) continue;
        const c = used[kind];
        mesh.count = c;
        mesh.visible = c > 0;
        if (c > 0 || prevUsed[kind] > 0) mesh.instanceMatrix.needsUpdate = true;
        if (kind === 'mine' && lamps) {
          lamps.count = c;
          lamps.visible = c > 0;
          if (c > 0 || prevUsed[kind] > 0) {
            lamps.instanceMatrix.needsUpdate = true;
            lamps.instanceColor!.needsUpdate = true;
          }
        }
        prevUsed[kind] = c;
      }
    },
    dispose() {
      owner.dispose();
      solid.release();
    },
  };
  ctx.addDynamic(part);
};
