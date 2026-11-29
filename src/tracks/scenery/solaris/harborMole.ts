/**
 * The lower breakwater (SOLARIS_STRUCTURES.lowerBreakwater): a rock-armoured stone mole filling the corridor of branch 3
 * (Breakwater Leap) from the barge-ramp lip (s3 = 0, +8.5 m) to the foot of the canal-lip flume (s3 ~ 226, +15 m). Its paved
 * deck follows the branch's "ghost" surface (a boat that falls short lands on it) and carries paving joints, a stone curb,
 * mooring bollards and a beacon tower with a pulsing lantern light.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { KitSink } from '../dynamic/propGeo';
import { LFrame, sweep, TAU } from './harborGeo';

export const MOLE_BRANCH = 3;
export const MOLE_S0 = 2;
export const MOLE_S1 = 226;

export function buildMole(ctx: BuildContext): void {
  if (ctx.spline.branchCount <= MOLE_BRANCH) return;
  const det = ctx.q.detail;
  const step = ctx.q.quality === 'ultra' ? 6 : 9;
  const n = Math.floor((MOLE_S1 - MOLE_S0) / step) + 1;
  const center: THREE.Vector3[] = [];
  const right: THREE.Vector3[] = [];
  const hws: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = ctx.frame(MOLE_BRANCH, MOLE_S0 + i * step, 0, 0);
    center.push(new THREE.Vector3(f.cx, f.cy, f.cz));
    right.push(new THREE.Vector3(f.rx, 0, f.rz));
    hws.push(f.halfWidth);
  }
  const mid = center[Math.floor(n / 2)]!;
  const sink = new KitSink(ctx.kit, mid.x, mid.z);
  const L = sink.surface('limestone');
  const D = sink.surface('darkConcrete');
  const Br = sink.surface('bronze');
  const Brass = sink.surface('brass');
  const lantern = sink.emissive('#ffb347', 2.8);

  // paved deck: one lofted strip (left edge -> right edge, forward along s) 6 cm under the physics ghost surface
  const pts = new Float32Array(n * 2 * 3);
  for (let i = 0; i < n; i++) {
    const w = hws[i]! + 0.02;
    for (let c = 0; c < 2; c++) {
      const sgn = c === 0 ? -1 : 1;
      pts[(i * 2 + c) * 3] = center[i]!.x + right[i]!.x * w * sgn;
      pts[(i * 2 + c) * 3 + 1] = center[i]!.y - 0.07;
      pts[(i * 2 + c) * 3 + 2] = center[i]!.z + right[i]!.z * w * sgn;
    }
  }
  L.grid(n, 2, pts, {});

  // paving joints every ~7 m across the deck and a centre line, bronze mooring bollards along both edges
  for (let i = 1; i < n; i += 2) {
    const a = center[i]!;
    const w = hws[i]! + 0.02;
    const yawS = Math.atan2(right[i]!.z, right[i]!.x); // rotation so that box X lies across the deck
    D.box(new THREE.Matrix4().compose(
      new THREE.Vector3(a.x, a.y - 0.04, a.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -yawS, 0)),
      new THREE.Vector3(2 * w, 0.05, 0.14),
    ));
    if (i % 8 === 3) {
      for (const sgn of [-1, 1]) {
        const bx = a.x + right[i]!.x * (w + 0.45) * sgn;
        const bz = a.z + right[i]!.z * (w + 0.45) * sgn;
        Br.cyl(new THREE.Matrix4().makeTranslation(bx, a.y + 0.7, bz), 0.34, 0.26, 0.75, 8, 'both');
        Brass.cyl(new THREE.Matrix4().makeTranslation(bx, a.y + 1.4, bz), 0.4, 0.4, 0.14, 8, 'both');
      }
    }
  }

  // stone curb sweeps along both edges (cross-section 0.9 x 0.7, 25 cm outside the deck edge)
  for (const sgn of [-1, 1]) {
    const cp = new Float32Array(n * 3);
    const ea = new Float32Array(n * 3);
    const eb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const j = sgn < 0 ? i : n - 1 - i; // keep ea x eb along the sweep direction
      const w = hws[j]! + 0.47;
      cp[i * 3] = center[j]!.x + right[j]!.x * w * sgn;
      cp[i * 3 + 1] = center[j]!.y - 0.07;
      cp[i * 3 + 2] = center[j]!.z + right[j]!.z * w * sgn;
      ea.set([right[j]!.x * sgn, 0, right[j]!.z * sgn], i * 3);
      eb.set([0, 1, 0], i * 3);
    }
    sweep(L, new THREE.Matrix4(), cp, ea, eb, [-0.45, -0.7, 0.45, -0.7, 0.45, 0.62, 0.2, 0.78, -0.45, 0.78]);
  }

  // beacon tower on the east (harbor side) edge around s3 = 90: battered stone shaft, brass gallery, glowing lantern
  {
    const i = Math.round((90 - MOLE_S0) / step);
    const w = hws[i]! - 2.4;
    const c = center[i]!;
    const r = right[i]!;
    const bx = c.x - r.x * w;
    const bz = c.z - r.z * w;
    const F = new LFrame(bx, c.y - 0.05, bz, 0);
    const seg = Math.max(8, Math.round(12 * det));
    L.box(F.m(0, 0.5, 0, 5.6, 1.0, 5.6));
    L.lathe(F.m(0, 1.0, 0), [0.01, 0, 2.2, 0, 1.85, 4, 1.55, 11, 1.45, 14.6, 0.01, 14.6], seg);
    for (const y of [4.2, 9.0]) Br.cyl(F.m(0, y, 0), 1.9 - y * 0.025, 1.9 - y * 0.025, 0.28, seg, 'none');
    Brass.cyl(F.m(0, 15.6, 0), 2.5, 2.3, 0.4, seg, 'both');
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU;
      Brass.box(F.m(Math.cos(a) * 2.35, 16.2, Math.sin(a) * 2.35, 0.12, 0.8, 0.12));
    }
    lantern.cyl(F.m(0, 16.0, 0), 1.25, 1.25, 2.2, 8, 'both');
    Br.lathe(F.m(0, 18.2, 0), [0.01, 1.4, 0.5, 1.25, 1.35, 0.5, 1.55, 0.0], seg);
    Brass.sphere(F.m(0, 19.7, 0, 0.3), 5, 4);
    const top = new THREE.Vector3(0, 17.1, 0).applyMatrix4(F.base);
    ctx.lights.add({
      x: top.x, y: top.y, z: top.z, color: '#ffc97a', intensity: 1100, distance: 70,
      pulse: (t) => 0.5 + 0.5 * Math.pow(Math.max(0, Math.sin(t * 2.0 + 1.2)), 3),
    });
  }
}
