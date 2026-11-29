/**
 * Ironvale reservoir: the floating TIMBER DEBRIS BOOM (layout `debrisBoom`, s 1228) between the twin barge ramps.
 *
 * A bowed double row of lashed logs runs from bank to bank (leaving the layout's breakable raft at |u| < 9 and the two
 * half-sunk barge hulls untouched), tied off with steel cables and anchor piles; orange float drums ride along it, and
 * jammed flotsam islands (logs, planks, drums) pile up against the banks and barge hulls. Logs, planks and drums are
 * three InstancedMeshes bobbing and rolling on the swell; cables and piles are static kit geometry.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import type { Owner } from '../dynamic/gameplayKit';
import { Rig, TAU, tube } from './reservoirKit';

interface Item {
  x: number; y: number; z: number;
  yaw: number; len: number; dia: number;
  phase: number;
  /** Bobbing amplitude multiplier (jams move less). */
  amp: number;
  color?: THREE.Color;
}

const BOOM_S = 1226.4;
const RAFT_HALF = 9.2;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

function logGeometry(seg: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // unit-length log along +X: slightly rounded ends (chamfer) so lashed logs read as cut timber
  g.cyl(xf(-0.5, 0, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.5, 0.5, 1, seg, 'both');
  return g.build(false);
}

function plankGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.box(xf(0, 0, 0, 1, 0.07, 0.24));
  return g.build(false);
}

function drumGeometry(seg: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.cyl(xf(0, -0.5, 0, 1, 1, 1, 0, 0, 0), 0.5, 0.5, 1, seg, 'both');
  return g.build(false);
}

export function buildDebrisBoom(ctx: BuildContext, rig: Rig, owner: Owner): { part: DynamicPart; logCount: number } {
  const rnd = ctx.rng('reservoir:boom');
  const dens = ctx.q.density;
  const logs: Item[] = [];
  const planks: Item[] = [];
  const drums: Item[] = [];

  const hw = ctx.frame(0, BOOM_S, 0, 0).halfWidth;
  const edge = hw - 0.8;
  // boom centre line: bowed 3.2 m downstream (the swell and the flow push it against the barges)
  const lineAt = (u: number): { x: number; y: number; z: number; yaw: number } => {
    const k = u / edge;
    const f = ctx.frame(0, BOOM_S + 3.2 * (1 - k * k), u, 0);
    // tangent of the bowed line for the log yaw (d s / d u)
    const dsdu = -6.4 * k / edge;
    return { x: f.x, y: f.y, z: f.z, yaw: f.yaw + Math.atan(dsdu) };
  };
  const hulls = [-50, 50];
  const inHull = (u: number, len: number): boolean => hulls.some((h) => Math.abs(u - h) < 8.8 + len / 2);

  // ── main boom: two staggered rows of logs, bank to bank ──
  for (const row of [0, 1]) {
    for (const side of [-1, 1]) {
      let u = RAFT_HALF + 0.6 + row * 3.1;
      while (u < edge) {
        const len = 5.6 + rnd() * 4.2;
        const uc = u + len / 2;
        const dia = 0.9 + rnd() * 0.45;
        if (uc + len / 2 > edge + 0.5) break;
        const uu = side * uc;
        if (!inHull(uu, len)) {
          const p = lineAt(uu);
          // second row lies 1.5 m upstream (north), staggered by the offset above
          const off = row === 0 ? -0.75 : 0.8;
          logs.push({
            x: p.x, y: p.y - 0.05, z: p.z + off,
            yaw: p.yaw + (rnd() - 0.5) * 0.06, len, dia, phase: rnd() * TAU, amp: 1,
          });
        }
        u += len + 0.15 + rnd() * 0.35;
      }
    }
  }

  // float drums riding on top of the boom every ~9 m
  const drumColors = [new THREE.Color(1.0, 0.5, 0.12), new THREE.Color(0.2, 0.42, 0.75), new THREE.Color(1, 0.62, 0.16), new THREE.Color(0.85, 0.85, 0.8)];
  for (const side of [-1, 1]) {
    for (let u = RAFT_HALF + 4; u < edge - 2; u += 7.5 + rnd() * 3) {
      if (inHull(side * u, 1)) continue;
      const p = lineAt(side * u);
      drums.push({ x: p.x, y: p.y + 0.5, z: p.z + 0.1, yaw: rnd() * TAU, len: 0.9, dia: 0.75, phase: rnd() * TAU, amp: 1, color: drumColors[Math.floor(rnd() * drumColors.length)]! });
    }
  }

  // ── jammed flotsam islands ──
  const jams: Array<{ u: number; s: number; r: number; n: number }> = [
    { u: -60.5, s: BOOM_S - 4.5, r: 5.5, n: 16 }, { u: 60.5, s: BOOM_S - 5.5, r: 6, n: 18 },
    { u: -34, s: BOOM_S + 9, r: 4, n: 8 }, { u: 40.5, s: BOOM_S + 8, r: 3.5, n: 7 },
    { u: -61, s: BOOM_S + 21, r: 4.5, n: 10 }, { u: 61, s: BOOM_S + 24, r: 4.5, n: 10 },
    { u: -13, s: BOOM_S - 7, r: 3, n: 6 }, { u: 14, s: BOOM_S - 6.5, r: 3, n: 6 },
  ];
  for (const jam of jams) {
    const n = Math.max(3, Math.round(jam.n * dens));
    const c = ctx.frame(0, jam.s, jam.u, 0);
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * jam.r;
      const len = 2.4 + rnd() * 5.5;
      logs.push({ x: c.x + Math.cos(a) * d, y: c.y - 0.1 + rnd() * 0.25, z: c.z + Math.sin(a) * d, yaw: rnd() * TAU, len, dia: 0.4 + rnd() * 0.5, phase: rnd() * TAU, amp: 0.55 });
    }
    const np = Math.round(jam.n * 1.2 * dens);
    for (let i = 0; i < np; i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * jam.r * 1.1;
      planks.push({ x: c.x + Math.cos(a) * d, y: c.y + 0.3 + rnd() * 0.5, z: c.z + Math.sin(a) * d, yaw: rnd() * TAU, len: 2.5 + rnd() * 3.2, dia: 1, phase: rnd() * TAU, amp: 0.5 });
    }
    for (let i = 0; i < Math.round(jam.n / 5 * dens); i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * jam.r;
      drums.push({ x: c.x + Math.cos(a) * d, y: c.y + 0.2, z: c.z + Math.sin(a) * d, yaw: rnd() * TAU, len: 0.9, dia: 0.75, phase: rnd() * TAU, amp: 0.7, color: drumColors[Math.floor(rnd() * drumColors.length)]! });
    }
  }
  // a few loose planks across the main boom
  for (let i = 0; i < Math.round(18 * dens); i++) {
    const u = (rnd() - 0.5) * 2 * edge;
    if (Math.abs(u) < RAFT_HALF) continue;
    const p = lineAt(u);
    planks.push({ x: p.x, y: p.y + 0.55 + rnd() * 0.2, z: p.z + (rnd() - 0.5) * 2, yaw: p.yaw + (rnd() - 0.5) * 1.6, len: 2.2 + rnd() * 2.8, dia: 1, phase: rnd() * TAU, amp: 0.8 });
  }

  // ── instanced meshes ──
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Item[], name: string, colors: boolean): THREE.InstancedMesh => {
    owner.geo(geo);
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
    mesh.name = name;
    mesh.count = items.length;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (colors) {
      const c = new THREE.Color(1, 1, 1);
      for (let i = 0; i < items.length; i++) mesh.setColorAt(i, items[i]!.color ?? c);
    }
    owner.obj(mesh, ctx.root);
    return mesh;
  };
  const logMesh = mk(logGeometry(ctx.quality === 'low' ? 5 : 6), ctx.materials.surface('timber'), logs, 'reservoir:boomLogs', false);
  const plankMesh = mk(plankGeometry(), ctx.materials.surface('timber'), planks, 'reservoir:boomPlanks', false);
  const drumMesh = mk(drumGeometry(ctx.quality === 'low' ? 6 : 8), ctx.materials.surface('rustSteel'), drums, 'reservoir:boomDrums', true);

  const pose = (mesh: THREE.InstancedMesh, items: Item[], kind: 'log' | 'plank' | 'drum', time: number): void => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const a = it.amp;
      const bob = a * (0.13 * Math.sin(1.45 * time + it.phase) + 0.06 * Math.sin(2.55 * time + 1.7 * it.phase));
      const roll = a * 0.09 * Math.sin(1.2 * time + it.phase * 1.3);
      const pitch = a * 0.05 * Math.sin(0.95 * time + it.phase * 0.7);
      const drift = a * 0.12 * Math.sin(0.4 * time + it.phase * 2.1);
      if (kind === 'drum') {
        _e.set(pitch * 1.5, it.yaw, roll * 1.5, 'YXZ');
        _q.setFromEuler(_e);
        _s.set(it.dia, it.len, it.dia);
      } else {
        // logs/planks lie along local X, rotated by yaw about +Y
        _e.set(pitch, it.yaw, roll, 'YXZ');
        _q.setFromEuler(_e);
        if (kind === 'log') _s.set(it.len, it.dia, it.dia); else _s.set(it.len, 1, 1);
      }
      _p.set(it.x + drift, it.y + bob, it.z + drift * 0.4);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  const poseAll = (time: number): void => {
    pose(logMesh, logs, 'log', time);
    pose(plankMesh, planks, 'plank', time);
    pose(drumMesh, drums, 'drum', time);
  };
  poseAll(0);

  // ── static: cables bank to bank, anchor piles, shackles ──
  for (const side of [-1, 1]) {
    rig.at(lineAt(side * 30).x, lineAt(side * 30).z);
    const steel = rig.g('rustSteel', false);
    const dark = rig.g('carbon', false);
    const timber = rig.g('timber');
    // two cables along the boom, one each side of the log rows, plus lashing loops
    for (const off of [-1.45, 1.55]) {
      let prev = lineAt(side * RAFT_HALF);
      for (let u = RAFT_HALF + 3; u <= edge + 2.6; u += 3) {
        const cur = lineAt(side * Math.min(u, edge + 1.2));
        tube(steel, IDENT, prev.x, prev.y + 0.32, prev.z + off, cur.x, cur.y + 0.32, cur.z + off, 0.05, 0.05, 3, 'none');
        prev = cur;
      }
    }
    for (let u = RAFT_HALF + 2; u < edge; u += 5.5) {
      const p = lineAt(side * u);
      tube(dark, IDENT, p.x, p.y + 0.45, p.z - 1.5, p.x, p.y + 0.45, p.z + 1.55, 0.09, 0.09, 4, 'none');
    }
    // anchor dolphin: three piles + a steel collar on the bank, just outside the channel edge
    const base = ctx.frame(0, BOOM_S + 1.2, side * (hw + 2.4), 0);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.3;
      const px = base.x + Math.cos(a) * 0.55;
      const pz = base.z + Math.sin(a) * 0.55;
      timber.cyl(xf(px, base.y - 4, pz), 0.34, 0.3, 8.2 + k * 0.2, 7, 'both');
    }
    steel.cyl(xf(base.x, base.y + 1.2, base.z), 1.1, 1.1, 0.16, 8, 'none');
    steel.box(xf(base.x, base.y + 1.45, base.z, 0.5, 0.18, 0.5));
    // cable from the pile to the first log
    const first = lineAt(side * (edge - 0.5));
    tube(steel, IDENT, base.x, base.y + 1.4, base.z, first.x, first.y + 0.32, first.z, 0.07, 0.07, 3, 'none');
  }
  // raft shackles: cable stubs from the raft ends to the first logs
  rig.at(ctx.frame(0, BOOM_S, 0, 0).x, ctx.frame(0, BOOM_S, 0, 0).z);
  const rsteel = rig.g('rustSteel', false);
  for (const side of [-1, 1]) {
    const a = lineAt(side * (RAFT_HALF - 0.8));
    const b = lineAt(side * (RAFT_HALF + 1.6));
    tube(rsteel, IDENT, a.x, a.y + 0.35, a.z - 0.9, b.x, b.y + 0.32, b.z - 1.4, 0.06, 0.06, 3, 'none');
    tube(rsteel, IDENT, a.x, a.y + 0.35, a.z + 1.1, b.x, b.y + 0.32, b.z + 1.6, 0.06, 0.06, 3, 'none');
  }

  const part: DynamicPart = {
    update(_dt, time) { poseAll(time); },
    dispose() { /* owner disposes */ },
  };
  return { part, logCount: logs.length };
}

const IDENT = new THREE.Matrix4();
