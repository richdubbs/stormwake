/**
 * The lower breakwater (SOLARIS_STRUCTURES.lowerBreakwater): a stone mole filling the corridor of branch 3 (Breakwater Leap)
 * from the barge-ramp lip (s3 = 0, +8.5 m) to the foot of the canal-lip flume (s3 ~ 226, +15 m). Its paved deck follows the
 * branch's "ghost" surface (a boat that falls short lands on it) and carries paving joints, a stone curb, mooring bollards
 * and a beacon tower with a pulsing lantern light.
 *
 * The first ~75 m of the corridor overlap the right-hand half of the main harbor channel. Branch 3 only exists physically on
 * Laps 2-3, so that stretch is a catastrophe-gated group shown from phase 2 (like the barge ramp and the wreck); the part
 * beyond the channel edge is static.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { GroupSink, KitSink, LFrame, type Owned } from '../dynamic/propGeo';
import { sweep, TAU } from './harborGeo';

export const MOLE_BRANCH = 3;
export const MOLE_S0 = 2;
export const MOLE_S1 = 226;
const BARGE_ID = 'barge-drop';

interface Builders { L: GeoBuilder; D: GeoBuilder; Br: GeoBuilder; Brass: GeoBuilder }

export function buildMole(ctx: BuildContext, owned: Owned): void {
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

  // first station whose both edges are beyond the main channel (|u| >= hw + 0.5 on the main spline)
  const main = ctx.spline.samples(0);
  const outside = (x: number, z: number): boolean => {
    let best = Infinity;
    let bi = -1;
    for (let i = 0; i < main.length; i++) {
      const m = main[i]!;
      if (m.s < 2200 || m.s > 2700) continue;
      const d = (m.x - x) * (m.x - x) + (m.z - z) * (m.z - z);
      if (d < best) { best = d; bi = i; }
    }
    if (bi < 0) return true;
    const m = main[bi]!;
    return Math.abs((x - m.x) * m.rx + (z - m.z) * m.rz) >= m.w + 0.5;
  };
  let k0 = n - 1;
  for (let i = 0; i < n; i++) {
    const w = hws[i]!;
    const ok = [-1, 1].every((sg) => outside(center[i]!.x + right[i]!.x * sg * w, center[i]!.z + right[i]!.z * sg * w));
    if (ok) { k0 = i; break; }
  }
  k0 = Math.min(Math.max(k0, 0), n - 2);

  // ───── geometry emitter for stations [i0, i1] ─────
  const emit = (b: Builders, i0: number, i1: number, capStart: boolean): void => {
    const m = i1 - i0 + 1;
    if (m < 2) return;
    const pts = new Float32Array(m * 2 * 3);
    for (let i = i0; i <= i1; i++) {
      const w = hws[i]! + 0.02;
      for (let c = 0; c < 2; c++) {
        const sgn = c === 0 ? -1 : 1;
        const o = ((i - i0) * 2 + c) * 3;
        pts[o] = center[i]!.x + right[i]!.x * w * sgn;
        pts[o + 1] = center[i]!.y - 0.07;
        pts[o + 2] = center[i]!.z + right[i]!.z * w * sgn;
      }
    }
    b.L.grid(m, 2, pts, {});
    // paving joints every other station, mooring bollards on the curb
    for (let i = i0 + 1; i <= i1; i += 2) {
      const a = center[i]!;
      const w = hws[i]! + 0.02;
      const yawS = Math.atan2(right[i]!.z, right[i]!.x);
      b.D.box(new THREE.Matrix4().compose(
        new THREE.Vector3(a.x, a.y - 0.04, a.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -yawS, 0)),
        new THREE.Vector3(2 * w, 0.05, 0.14),
      ));
      if (i % 8 === 3) {
        for (const sgn of [-1, 1]) {
          const bx = a.x + right[i]!.x * (w + 0.45) * sgn;
          const bz = a.z + right[i]!.z * (w + 0.45) * sgn;
          b.Br.cyl(new THREE.Matrix4().makeTranslation(bx, a.y + 0.7, bz), 0.34, 0.26, 0.75, 8, 'both');
          b.Brass.cyl(new THREE.Matrix4().makeTranslation(bx, a.y + 1.4, bz), 0.4, 0.4, 0.14, 8, 'both');
        }
      }
    }
    // stone curb sweeps along both edges, just outside the channel width
    for (const sgn of [-1, 1]) {
      const cp = new Float32Array(m * 3);
      const ea = new Float32Array(m * 3);
      const eb = new Float32Array(m * 3);
      for (let i = 0; i < m; i++) {
        const j = i0 + (sgn < 0 ? i : m - 1 - i); // keep ea x eb along the sweep direction
        const w = hws[j]! + 0.47;
        cp[i * 3] = center[j]!.x + right[j]!.x * w * sgn;
        cp[i * 3 + 1] = center[j]!.y - 0.07;
        cp[i * 3 + 2] = center[j]!.z + right[j]!.z * w * sgn;
        ea.set([right[j]!.x * sgn, 0, right[j]!.z * sgn], i * 3);
        eb.set([0, 1, 0], i * 3);
      }
      sweep(b.L, new THREE.Matrix4(), cp, ea, eb, [-0.45, -0.7, 0.45, -0.7, 0.45, 0.62, 0.2, 0.78, -0.45, 0.78]);
    }
    if (capStart) {
      // blind end wall where the mole leaves the harbor channel, facing it
      const a = center[i0]!;
      const w = hws[i0]!;
      const yawS = Math.atan2(right[i0]!.z, right[i0]!.x);
      const fwd = new THREE.Vector3(-right[i0]!.z, 0, right[i0]!.x);
      b.L.box(new THREE.Matrix4().compose(
        new THREE.Vector3(a.x - fwd.x * 0.3, a.y - 3.2, a.z - fwd.z * 0.3),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -yawS, 0)),
        new THREE.Vector3(2 * w + 1.0, 6.3, 0.6),
      ));
    }
  };

  // static part (beyond the main channel)
  const mid = center[Math.floor((k0 + n) / 2)]!;
  const k = new KitSink(ctx.kit, mid.x, mid.z);
  emit({ L: k.surface('limestone'), D: k.surface('darkConcrete'), Br: k.surface('bronze'), Brass: k.surface('brass') }, k0, n - 1, k0 > 0);

  // gated part (inside the main channel's right half): present from phase 2 only
  let gated: THREE.Group | null = null;
  if (k0 >= 1) {
    const sink = owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow));
    emit({ L: sink.surface('limestone'), D: sink.surface('darkConcrete'), Br: sink.surface('bronze'), Brass: sink.surface('brass') }, 0, k0, false);
    gated = sink.flush('mole:gated');
    gated.visible = false;
    ctx.root.add(gated);
    owned.object(gated);
  }

  // beacon tower on the east (harbor side) edge around s3 = 90: battered stone shaft, brass gallery, glowing lantern
  {
    const i = Math.min(n - 1, Math.max(k0 + 2, Math.round((90 - MOLE_S0) / step)));
    const w = hws[i]! - 2.4;
    const c = center[i]!;
    const r = right[i]!;
    const F = new LFrame(c.x - r.x * w, c.y - 0.05, c.z - r.z * w, 0);
    const L = k.surface('limestone');
    const Br = k.surface('bronze');
    const Brass = k.surface('brass');
    const lantern = k.emissive('#ffb347', 2.8);
    const seg = Math.max(8, Math.round(12 * det));
    L.box(F.m(0, 0.5, 0, 5.6, 1.0, 5.6));
    L.lathe(F.m(0, 1.0, 0), [0.01, 0, 2.2, 0, 1.85, 4, 1.55, 11, 1.45, 14.6, 0.01, 14.6], seg);
    for (const y of [4.2, 9.0]) Br.cyl(F.m(0, y, 0), 1.9 - y * 0.025, 1.9 - y * 0.025, 0.28, seg, 'none');
    Brass.cyl(F.m(0, 15.6, 0), 2.5, 2.3, 0.4, seg, 'both');
    for (let q = 0; q < 10; q++) {
      const a = (q / 10) * TAU;
      Brass.box(F.m(Math.cos(a) * 2.35, 16.2, Math.sin(a) * 2.35, 0.12, 0.8, 0.12));
    }
    lantern.cyl(F.m(0, 16.0, 0), 1.25, 1.25, 2.2, 8, 'both');
    Br.lathe(F.m(0, 18.2, 0), [0.01, 1.4, 0.5, 1.25, 1.35, 0.5, 1.55, 0.0], seg);
    Brass.sphere(F.m(0, 19.7, 0, 0.3), 5, 4);
    const top = new THREE.Vector3(0, 17.1, 0).applyMatrix4(F.base);
    ctx.lights.add({
      x: top.x, y: top.y, z: top.z, color: '#ffc97a', intensity: 1100, distance: 70, volumetric: 0.8, // sector:lights
      pulse: (t) => 0.5 + 0.5 * Math.pow(Math.max(0, Math.sin(t * 2.0 + 1.2)), 3),
    });
  }

  if (gated) {
    const g = gated;
    let idx = ctx.layout.catastrophes.findIndex((c) => c.id === BARGE_ID);
    const part: DynamicPart = {
      update(_dt, _time, _cam, world: WorldState | null) {
        let vis = false;
        if (world && idx >= 0) {
          let c: CatastropheRuntime | undefined = world.catastrophes[idx];
          if (!c || c.id !== BARGE_ID) {
            c = undefined;
            for (let q = 0; q < world.catastrophes.length; q++) {
              if (world.catastrophes[q]!.id === BARGE_ID) { c = world.catastrophes[q]; idx = q; break; }
            }
          }
          vis = c !== undefined && c.phase === 2;
        }
        if (g.visible !== vis) g.visible = vis;
      },
      dispose() { g.removeFromParent(); },
    };
    ctx.addDynamic(part);
  }
}
