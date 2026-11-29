/**
 * Ironvale reservoir: the floating TIMBER DEBRIS BOOM (layout `debrisBoom`, s 1228) between the twin barge ramps.
 *
 * Reads the live layout: the collidable `raft` destructibles (dynamic/destructibles.ts builds the rafts themselves) are
 * flanked upstream and downstream by rows of lashed logs that bridge the raft joints, tied over the joints with steel
 * cross-chains and to anchor piles at the banks; the open boat gap in the middle stays completely clear. Orange float
 * drums ride on the log rows, and jammed flotsam islands (logs, planks, drums) pile up against the banks. Logs, planks
 * and drums are three InstancedMeshes bobbing and rolling on the swell; cables and piles are static kit geometry.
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

  // ── the layout's rafts define the boom (live data, no constants) ──
  const rafts = ctx.layout.destructibles
    .filter((d) => d.kind === 'raft' && d.branch === 0 && d.s > 1150 && d.s < 1330)
    .sort((a, b) => a.u - b.u);
  const S = rafts.length ? rafts.reduce((a, r) => a + r.s, 0) / rafts.length : 1228;
  const depth = rafts.length ? rafts[0]!.depth : 4;
  const hw = ctx.frame(0, S, 0, 0).halfWidth;
  /** |u| of the nearest raft edge to the centre line (the open gap is |u| < gapHalf) and of the outermost raft edge. */
  const gapHalf = rafts.length ? Math.min(...rafts.map((r) => Math.abs(r.u) - r.width / 2)) : 5.5;
  const outerEdge = rafts.length ? Math.max(...rafts.map((r) => Math.abs(r.u) + r.width / 2)) : hw - 0.8;
  const rowDs = depth / 2 + 0.9; // log rows lie just outside the raft's upstream / downstream edges
  const at = (u: number, ds = 0): { x: number; y: number; z: number; yaw: number } => {
    const f = ctx.frame(0, S + ds, u, 0);
    return { x: f.x, y: f.y, z: f.z, yaw: f.yaw };
  };
  // half-sunk barge hulls near the boom (obstacle cylinders): logs stay out of them
  const hulls = ctx.layout.obstacles
    .filter((o) => o.kind === 'barge' && o.branch === 0 && Math.abs(o.s - S) < 40)
    .map((o) => { const f = ctx.frame(o.branch, o.s, o.u, 0); return { x: f.x, z: f.z, r: o.radius }; });
  const inHull = (x: number, z: number, margin: number): boolean => hulls.some((h) => Math.hypot(x - h.x, z - h.z) < h.r + margin);

  // ── log rows flanking the rafts: upstream and downstream of every raft, bridging the joints ──
  if (rafts.length) {
    for (const row of [-1, 1]) {
      for (const side of [-1, 1]) {
        let u = gapHalf + 0.5 + (row > 0 ? 3.2 : 0);
        while (u < outerEdge) {
          const len = 5.8 + rnd() * 4.0;
          if (u + len > outerEdge + 0.8) break;
          const p = at(side * (u + len / 2), row * rowDs);
          if (!inHull(p.x, p.z, len / 2)) {
            logs.push({ x: p.x, y: p.y - 0.05, z: p.z, yaw: p.yaw + (rnd() - 0.5) * 0.05, len, dia: 1.35 + rnd() * 0.5, phase: rnd() * TAU, amp: 1 });
          }
          u += len + 0.1 + rnd() * 0.2;
        }
      }
    }
  }

  // float drums riding on the log rows every ~8 m
  // bright (HDR) float colours so the drums read as orange / yellow / white floats, not black cans
  const drumColors = [new THREE.Color(2.6, 1.0, 0.25), new THREE.Color(2.4, 1.6, 0.3), new THREE.Color(2.6, 1.0, 0.25), new THREE.Color(2.2, 2.2, 2.1)];
  if (rafts.length) {
    for (const side of [-1, 1]) {
      for (let u = gapHalf + 2.5; u < outerEdge - 1.5; u += 4.2 + rnd() * 1.6) {
        const p = at(side * u, (rnd() < 0.5 ? -1 : 1) * rowDs);
        if (inHull(p.x, p.z, 1)) continue;
        drums.push({ x: p.x, y: p.y + 0.9, z: p.z, yaw: rnd() * TAU, len: 1.3, dia: 1.05, phase: rnd() * TAU, amp: 1, color: drumColors[Math.floor(rnd() * drumColors.length)]! });
      }
    }
  }

  // ── jammed flotsam islands: against the banks, upstream of the approach, and clear of the boat gap ──
  const jams: Array<{ u: number; ds: number; r: number; n: number }> = [
    { u: -60.5, ds: -9.5, r: 5, n: 16 }, { u: 60.5, ds: -10, r: 5.5, n: 18 },
    { u: -61, ds: 14, r: 4.5, n: 10 }, { u: 61, ds: 16, r: 4.5, n: 10 },
    { u: -18, ds: -8, r: 3, n: 6 }, { u: 18, ds: -7.5, r: 3, n: 6 },
  ];
  for (const jam of jams) {
    const n = Math.max(3, Math.round(jam.n * dens));
    const c = ctx.frame(0, S + jam.ds, jam.u, 0);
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
  // a few loose planks on the log rows
  if (rafts.length) {
    for (let i = 0; i < Math.round(18 * dens); i++) {
      const u = gapHalf + 1 + rnd() * (outerEdge - gapHalf - 2);
      const side = rnd() < 0.5 ? -1 : 1;
      const p = at(side * u, (rnd() < 0.5 ? -1 : 1) * rowDs);
      if (inHull(p.x, p.z, 1)) continue;
      planks.push({ x: p.x, y: p.y + 0.6 + rnd() * 0.2, z: p.z, yaw: p.yaw + (rnd() - 0.5) * 1.6, len: 2.2 + rnd() * 2.8, dia: 1, phase: rnd() * TAU, amp: 0.8 });
    }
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

  // ── static: flank cables, cross-chains over the raft joints, anchor piles (nothing inside the boat gap) ──
  const joints: number[] = [];
  for (const side of [-1, 1]) {
    const edges = rafts.filter((r) => Math.sign(r.u) === side).map((r) => Math.abs(r.u) + r.width / 2).sort((a, b) => a - b);
    for (let i = 0; i + 1 < edges.length; i++) joints.push(side * edges[i]!);
  }
  for (const side of [-1, 1]) {
    const mid = at(side * (gapHalf + outerEdge) / 2);
    rig.at(mid.x, mid.z);
    const steel = rig.g('rustSteel', false);
    const dark = rig.g('carbon', false);
    const timber = rig.g('timber');
    if (rafts.length) {
      // two cables along the raft flanks, from the inner end to the bank, tying the log rows to the rafts
      for (const sgn of [-1, 1]) {
        let prev = at(side * (gapHalf + 0.2), sgn * (depth / 2 + 0.15));
        for (let u = gapHalf + 3.2; u < outerEdge + 3; u += 3.2) {
          const cur = at(side * Math.min(u, outerEdge), sgn * (depth / 2 + 0.15));
          tube(steel, IDENT, prev.x, prev.y + 0.45, prev.z, cur.x, cur.y + 0.45, cur.z, 0.1, 0.1, 4, 'none');
          prev = cur;
        }
      }
      // end cleats at the inner end of the innermost raft and lashing loops round the log rows
      for (const sgn of [-1, 1]) {
        const c = at(side * (gapHalf + 0.5), sgn * (depth / 2 + 0.2));
        steel.box(xf(c.x, c.y + 0.5, c.z, 0.5, 0.25, 0.5));
      }
      for (let u = gapHalf + 3; u < outerEdge; u += 5.5) {
        for (const sgn of [-1, 1]) {
          const p = at(side * u, sgn * rowDs);
          tube(dark, IDENT, p.x, p.y + 0.5, p.z - 0.9, p.x, p.y + 0.5, p.z + 0.9, 0.09, 0.09, 4, 'none');
        }
      }
    }
    // anchor dolphin: three piles + a steel collar on the bank, just outside the channel edge
    const base = ctx.frame(0, S + 1.2, side * (hw + 2.4), 0);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.3;
      timber.cyl(xf(base.x + Math.cos(a) * 0.55, base.y - 4, base.z + Math.sin(a) * 0.55), 0.34, 0.3, 8.2 + k * 0.2, 7, 'both');
    }
    steel.cyl(xf(base.x, base.y + 1.2, base.z), 1.1, 1.1, 0.16, 8, 'none');
    steel.box(xf(base.x, base.y + 1.45, base.z, 0.5, 0.18, 0.5));
    for (const sgn of [-1, 1]) {
      const end = at(side * (outerEdge - 0.4), sgn * (depth / 2 + 0.15));
      tube(steel, IDENT, base.x, base.y + 1.4, base.z, end.x, end.y + 0.34, end.z, 0.07, 0.07, 3, 'none');
    }
  }
  // boat-gap markers: four tall hazard posts with amber lamps at the inner ends of the innermost rafts (the gap stays open)
  if (rafts.length) {
    const g0 = at(0, 0);
    rig.at(g0.x, g0.z);
    const hz = rig.g('hazard', false);
    for (const side of [-1, 1]) {
      for (const sgn of [-1, 1]) {
        const p = at(side * (gapHalf + 0.9), sgn * (depth / 2 + 1.4));
        tube(hz, IDENT, p.x, p.y - 0.8, p.z, p.x, p.y + 5.2, p.z, 0.3, 0.22, 5, 'none');
        rig.e('#ffb23a', 3.2).box(xf(p.x, p.y + 5.4, p.z, 0.7, 0.7, 0.7));
        rig.e('#ff2a1a', 4.5).box(xf(p.x, p.y + 6.2, p.z, 0.5, 0.5, 0.5));
        if (sgn < 0) ctx.lights.add({ x: p.x, y: p.y + 5.5, z: p.z, color: '#ffb23a', intensity: 600, distance: 40, pulse: (t) => 0.7 + 0.3 * Math.sin(t * 3 + side) });
      }
    }
  }
  // cross-chains over every raft joint (upstream log row to downstream log row), with shackle plates
  if (joints.length) {
    const j0 = at(joints[0]!);
    rig.at(j0.x, j0.z);
    const steel = rig.g('rustSteel', false);
    for (const uj of joints) {
      const a = at(uj, -rowDs);
      const b = at(uj, rowDs);
      const m = at(uj, 0);
      tube(steel, IDENT, a.x, a.y + 0.5, a.z, m.x, m.y + 1.55, m.z, 0.11, 0.11, 4, 'none');
      tube(steel, IDENT, m.x, m.y + 1.55, m.z, b.x, b.y + 0.5, b.z, 0.11, 0.11, 4, 'none');
      steel.box(xf(m.x, m.y + 1.6, m.z, 0.45, 0.2, 0.45));
    }
  }

  const part: DynamicPart = {
    update(_dt, time) { poseAll(time); },
    dispose() { /* owner disposes */ },
  };
  return { part, logCount: logs.length };
}

const IDENT = new THREE.Matrix4();
