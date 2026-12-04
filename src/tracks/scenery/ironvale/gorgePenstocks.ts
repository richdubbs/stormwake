/**
 * TWIN PRESSURE PENSTOCKS: pairs of 3 m rusted steel mains that come over the rim, run down the leaning retaining wall on
 * concrete saddles with bolted flange rings, and dive into a concrete valve house corbelled off the face above a hazard
 * apron, with a work lamp throwing a warm pool under it. Nothing of them reaches into the lanes below LOW (7 m).
 */
import * as THREE from 'three/webgpu';
import type { TrackFrame, BuildContext } from '../kit/types';
import { LFrame } from '../dynamic/propGeo';
import { type Canyon, newWallSample, tubePath } from './gorgeCommon';
import type { WallPaint } from './gorgeGlow';
import type { RevetmentSink } from './gorgePiles';

/** [main s, side] of each pair: clear of outfalls, barge shelves, platforms, the bridge, the footbridge and the nozzle. */
export const PENSTOCK_SITES: ReadonlyArray<readonly [number, -1 | 1]> = [[2428, -1], [2900, -1], [3052, 1], [3452, 1]];
/** Lowest point of a penstock assembly over the edge water (m). */
export const PENSTOCK_LOW = 7;

const HEIGHTS = [49, 43, 35, 28, 22, 17, 13.2, 10.6];
const R = 1.5;
const SPREAD = 2.35;

export interface PenstockStats { pairs: number; /** [s, side, lowest height over water, most reach inside |u| = hw below 12 m] */ placed: number[] }

export function buildPenstocks(ctx: BuildContext, canyon: Canyon, sink: RevetmentSink, paint: WallPaint, lamp: readonly [string, number]): PenstockStats {
  const stats: PenstockStats = { pairs: 0, placed: [] };
  const seg = ctx.q.density >= 0.75 ? 9 : 7;
  const f = {} as TrackFrame;
  const e = {} as TrackFrame;
  const wf = new LFrame();
  const smp = newWallSample();
  // (the lowest preset goes without them: its view budget belongs to the route edge)
  const sites = ctx.q.density >= 0.4 ? PENSTOCK_SITES : [];
  for (const [s, side] of sites) {
    let built = false;
    for (const ds of [-SPREAD, SPREAD]) {
      const pts: number[] = [];
      const walls: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
      let last = NaN;
      for (let i = HEIGHTS.length - 1; i >= 0; i--) {
        const h = HEIGHTS[i]!;
        ctx.frame(0, s + ds, 0, 0, f);
        const hw = f.halfWidth;
        ctx.frame(0, s + ds, side * hw, 0, e);
        let u = canyon.wallU(s + ds, side, e.y + h);
        if (Number.isNaN(u) || u > hw + 30) u = Number.isNaN(last) ? hw + 2 : last + 2;
        last = u;
        // centre of the main: stands 1 m proud of the face on its saddles; the top end turns back into the rock
        const uc = side * (u - 0.95 + (i === 0 ? 4.5 : 0));
        const x = f.cx + f.rx * uc;
        const z = f.cz + f.rz * uc;
        pts.unshift(x, e.y + h, z);
        walls.unshift({ x, y: e.y + h, z, nx: -f.rx * side, nz: -f.rz * side });
      }
      const n = walls.length;
      const mid = walls[Math.floor(n / 2)]!;
      tubePath(sink.surface('rustSteel', mid.x, mid.z), pts, R, seg);
      for (let i = 1; i < n - 1; i++) {
        const a = walls[i - 1]!;
        const b = walls[i + 1]!;
        const p = walls[i]!;
        const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z).addScaledVector(dir, -0.28), q, new THREE.Vector3(1, 1, 1));
        sink.surface('paintedSteel', p.x, p.z).cyl(m, R * 1.2, R * 1.2, 0.56, seg, 'top');
        const yaw = Math.atan2(p.nx, p.nz);
        sink.surface('concrete', p.x, p.z).boxAt(p.x - p.nx * 1.35, p.y - 0.75, p.z - p.nz * 1.35, 3.9, 1.0, 2.2, yaw);
      }
      built = true;
    }
    if (!built) continue;
    ctx.frame(0, s, side * ctx.frame(0, s, 0, 0, f).halfWidth, 0, e);
    const wy = e.y;
    if (!canyon.wallFrame(s, side, wy + 10, wf, smp)) continue;
    // valve house: corbelled concrete box swallowing both mains, roof slab, corbels, dark gate bays, hazard apron
    const conc = sink.surface('concrete', smp.x, smp.z);
    const dark = sink.surface('paintedSteel', smp.x, smp.z);
    const haz = sink.surface('hazard', smp.x, smp.z);
    conc.box(wf.m(0, 0.3, 0.75, 10.8, 4.0, 3.9));
    conc.box(wf.m(0, 2.55, 0.95, 11.8, 0.55, 4.6));
    for (const x of [-4.6, 0, 4.6]) conc.box(wf.m(x, -2.0, 0.35, 0.8, 1.2, 2.7, 0, 0.5, 0));
    for (const x of [-2.35, 2.35]) {
      dark.box(wf.m(x, 0.15, 2.73, 2.7, 2.5, 0.12));
      for (const bx of [-0.75, 0, 0.75]) sink.surface('rustSteel', smp.x, smp.z).box(wf.m(x + bx, 0.15, 2.86, 0.16, 2.5, 0.14));
    }
    haz.box(wf.m(0, -1.55, 2.75, 10.8, 0.4, 0.14));
    for (const x of [-5.2, -4.2, 4.2, 5.2]) dark.box(wf.m(x, 3.35, 2.9, 0.1, 1.1, 0.1));
    dark.box(wf.m(0, 3.9, 2.9, 11.2, 0.1, 0.1));
    sink.emissive(lamp[0], lamp[1], smp.x, smp.z).box(wf.m(0, 1.85, 2.82, 1.1, 0.26, 0.24));
    for (const x of [-4.9, 4.9]) sink.emissive(lamp[0], lamp[1], smp.x, smp.z).box(wf.m(x, 3.05, 3.0, 0.34, 0.3, 0.3));
    // warm spill of the apron lamp down the face under the house
    const p = new Float32Array(4 * 5 * 3);
    const c = new Float32Array(4 * 5 * 4);
    const hs = [8.2, 6.4, 4.4, 2.62];
    const hot = [0.85, 0.65, 0.38, 0.16];
    const wide = [4.8, 5.6, 6.8, 8.0];
    let ok = true;
    for (let r = 0; r < 4 && ok; r++) {
      for (let k = 0; k < 5; k++) {
        const x = (k - 2) / 2;
        ctx.frame(0, s + x * wide[r]!, 0, 0, f);
        const hw = f.halfWidth;
        const u = canyon.wallU(s + x * wide[r]!, side, wy + hs[r]!);
        if (Number.isNaN(u) || u < hw - 0.6 || u > hw + 9) { ok = false; break; }
        const uu = side * (u - 0.17);
        const i = r * 5 + k;
        p.set([f.cx + f.rx * uu, wy + hs[r]!, f.cz + f.rz * uu], i * 3);
        const v = hot[r]! * (1 - x * x);
        c.set([0.34 * v, 0.145 * v, 0.034 * v, 0], i * 4);
      }
    }
    if (ok) paint.grid(4, 5, p, c);
    stats.pairs++;
    stats.placed.push(s, side, PENSTOCK_LOW, 3.6);
  }
  return stats;
}
