/**
 * Ironvale reservoir BANKS. The generic terrain pass leaves one long, even face of rock all round the reservoir and the
 * island inside its U; this turns it into the engineered shore of a hydro reservoir: a toe revetment with a rusted
 * sheet-pile tide band, buttress fins and sodium marker lamps along the waterline, rows of rock-anchor heads up the
 * slope, a rusted raw-water main on saddles, culverts that still pour, and a row of work lamps on
 * the rim. Everything hugs the terrain at or beyond the shore line, well outside every channel.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { Owner } from '../dynamic/gameplayKit';
import { FoamBatch, WaterBatch, fallWaterMaterial, spillRows } from '../solaris/plungeWater';
import { foamRibbonMaterial } from '../solaris/plungeFx';
import { Rig, clamp } from './reservoirKit';

const S0 = 506;
const S1 = 1396;
/** nothing of the shore comes closer to any channel edge than this */
const KEEP_OUT = 1.3;

interface Station {
  s: number;
  water: number;
  /** distance beyond the channel edge of the revetment face */
  d: number;
  ok: boolean;
}

/** Plan-view clearance from every main-line channel at about the reservoir's own level. */
function channelClearance(ctx: BuildContext): (x: number, y: number, z: number) => number {
  const q = createTrackSample();
  const pts: number[] = [];
  const spline = ctx.spline;
  for (let b = 0; b < spline.branchCount; b++) {
    const len = b === 0 ? spline.mainLength : spline.length(b);
    for (let s = 0; s <= len; s += 4) {
      spline.sampleAt(b, s, 0, q);
      pts.push(q.cx, q.cy, q.cz, q.halfWidth);
    }
  }
  return (x, y, z) => {
    let best = Infinity;
    for (let i = 0; i < pts.length; i += 4) {
      if (Math.abs(pts[i + 1]! - y) > 45) continue;
      const d = Math.hypot(pts[i]! - x, pts[i + 2]! - z) - pts[i + 3]!;
      if (d < best) best = d;
    }
    return best;
  };
}

function stations(ctx: BuildContext, side: 1 | -1, step: number, clear: (x: number, y: number, z: number) => number): Station[] {
  const f = ctx.frame(0, S0, 0, 0);
  const raw: Station[] = [];
  for (let s = S0; s <= S1 + 0.01; s += step) {
    ctx.frame(0, s, 0, 0, f);
    const hw = f.halfWidth;
    const water = f.y;
    let shore = -1;
    for (let d = 0; d <= 84; d += 1) {
      const px = f.x + f.rx * side * (hw + d);
      const pz = f.z + f.rz * side * (hw + d);
      const h = ctx.ground.heightAt(px, pz);
      if (h > -500 && h >= water - 0.4) { shore = d; break; }
    }
    raw.push({ s, water, d: Math.max(KEEP_OUT + 0.4, shore - 0.7), ok: shore >= 0 });
  }
  // lean each face toward the water when a neighbour does (so no stretch of it sinks into the rock), then keep it only
  // where it stays clear of every channel
  return raw.map((st, i) => {
    const a = raw[i - 1];
    const b = raw[i + 1];
    const d = Math.min(st.d, a?.ok ? (a.d + st.d) / 2 : st.d, b?.ok ? (b.d + st.d) / 2 : st.d);
    ctx.frame(0, st.s, 0, 0, f);
    const u = side * (f.halfWidth + d - 1.0);
    const ok = st.ok && clear(f.x + f.rx * u, st.water, f.z + f.rz * u) > KEEP_OUT;
    return { ...st, d, ok };
  });
}

export function buildBanks(ctx: BuildContext, rig: Rig, owner: Owner): void {
  const dens = ctx.q.density;
  const step = ctx.quality === 'ultra' ? 8.5 : dens >= 0.7 ? 10 : 15;
  const clear = channelClearance(ctx);
  const water = new WaterBatch();
  const foam = new FoamBatch();
  const f = ctx.frame(0, S0, 0, 0);
  const tmp = new THREE.Vector3();

  /** world point at (s, distance beyond the channel edge, absolute y) */
  const at = (s: number, side: 1 | -1, d: number, y: number, out = tmp): THREE.Vector3 => {
    ctx.frame(0, s, 0, 0, f);
    const u = side * (f.halfWidth + d);
    return out.set(f.x + f.rx * u, y, f.z + f.rz * u);
  };
  const ground = (s: number, side: 1 | -1, d: number): number => {
    const p = at(s, side, d, 0);
    return ctx.ground.heightAt(p.x, p.z);
  };
  /** no vertex of a lofted piece may hang low over any channel (a chord across a bend, a neighbouring lane) */
  const safe = (pts: number[], level: number): boolean => {
    for (let k = 0; k < pts.length; k += 3) {
      if (pts[k + 1]! - level < 9 && clear(pts[k]!, pts[k + 1]!, pts[k + 2]!) < 1.0) return false;
    }
    return true;
  };
  /** a strip between stations i and i+1 with a cross-section given as [distance offset from the face, height above water] */
  const strip = (g: GeoBuilder, side: 1 | -1, a: Station, b: Station, section: ReadonlyArray<readonly [number, number]>): void => {
    const pts: number[] = [];
    for (const st of [a, b]) {
      for (const [dd, h] of section) {
        const p = at(st.s, side, st.d + dd, st.water + h);
        pts.push(p.x, p.y, p.z);
      }
    }
    if (safe(pts, a.water)) g.grid(2, section.length, pts, { flip: side < 0 });
  };

  /** distance beyond the face at which the slope reaches height `h` above the water (-1: it never does) */
  const slopeAt = (s: number, side: 1 | -1, face: number, level: number, h: number): number => {
    for (let dd = 1.6; dd <= 40; dd += 0.5) if (ground(s, side, face + dd) >= level + h) return dd;
    return -1;
  };

  for (const side of [1, -1] as const) {
    const list = stations(ctx, side, step, clear);
    const everyFin = Math.max(1, Math.round(22 / step));
    const everyRib = Math.max(1, Math.round(24 / step));
    const pipeAt: Array<THREE.Vector3 | null> = [];

    for (let i = 0; i < list.length; i++) {
      const st = list[i]!;
      const nx = list[i + 1];
      pipeAt.push(null);
      if (!st.ok) continue;
      const c = at(st.s, side, st.d, st.water, new THREE.Vector3());
      rig.at(c.x, c.z);
      ctx.frame(0, st.s, 0, 0, f);
      const yaw = f.yaw;
      const inX = -f.rx * side;
      const inZ = -f.rz * side;

      if (nx?.ok) {
        // revetment: rusted sheet piling through the tide range, poured concrete above it, a coping to walk on
        strip(rig.g('rustSteel'), side, st, nx, [[0, -3], [0, 1.5]]);
        strip(rig.g('concrete'), side, st, nx, [[0, 1.5], [-0.2, 5.9], [2.4, 5.9]]);
      }
      if (i % everyFin === 0 && clear(c.x + inX * 1.3, st.water, c.z + inZ * 1.3) > 1.2) {
        // buttress fin and the sodium marker lamp on its face: the shore line reads from across the reservoir
        rig.g('concrete').boxAt(c.x + inX * 0.25, st.water + 1.4, c.z + inZ * 0.25, 1.0, 8.6, 1.5, yaw);
        const lx = c.x + inX * 0.8;
        const lz = c.z + inZ * 0.8;
        const ax = -inZ * 0.55;
        const az = inX * 0.55;
        rig.e('#ffb23a', 3.2).grid(2, 2, [lx + ax, st.water + 3.65, lz + az, lx + ax, st.water + 4.15, lz + az, lx - ax, st.water + 3.65, lz - az, lx - ax, st.water + 4.15, lz - az], { flip: true });
      }

      // ── up the slope: staggered rows of rock-anchor heads, each with the rust it has bled ──
      // (long lofted ribs and sheets broke into pale shards wherever the cliff folds, so everything up here is a small,
      // self-contained piece seated in the face)
      if (i % everyRib === 0) {
        const rows = (i / everyRib) % 2 === 0 && dens >= 0.45 ? [14.5, 21] : [17.8];
        for (const h of rows) {
          const dd = slopeAt(st.s, side, st.d, st.water, h);
          if (dd < 0) continue;
          const p = at(st.s, side, st.d + dd - 0.2, st.water + h, new THREE.Vector3());
          if (clear(p.x, st.water, p.z) < 1.6) continue;
          rig.g('concrete').boxAt(p.x, p.y, p.z, 1.5, 1.35, 1.35, yaw);
          const sx = p.x + inX * 0.8;
          const sz = p.z + inZ * 0.8;
          const ax = -inZ * 0.16;
          const az = inX * 0.16;
          rig.g('rustSteel', false).grid(2, 2, [sx + ax, p.y - 2.9, sz + az, sx + ax, p.y + 0.2, sz + az, sx - ax, p.y - 2.9, sz - az, sx - ax, p.y + 0.2, sz - az], { flip: true });
        }
      }

      // raw-water main: find where the slope reaches pipe level
      {
        let dd = 1.5;
        for (; dd < 26; dd += 1) if (ground(st.s, side, st.d + dd) >= st.water + 10.5) break;
        pipeAt[i] = at(st.s, side, st.d + Math.max(1.4, dd - 1.6), st.water + 10.8, new THREE.Vector3());
      }

      // rim: a work lamp on a pole where the face tops out
      if (i % Math.max(1, Math.round(44 / step)) === 2) {
        let dd = 4;
        let g0 = st.water;
        for (; dd < 44; dd += 2) {
          g0 = ground(st.s, side, st.d + dd);
          if (g0 - st.water > 22) break;
        }
        const p = at(st.s, side, st.d + dd + 1, 0);
        const y = Math.max(st.water + 7, ground(st.s, side, st.d + dd + 1));
        if (y - st.water < 70) {
          rig.g('paintedSteel').boxAt(p.x, y + 3.4, p.z, 0.3, 7.2, 0.3, yaw);
          rig.e('#ffb23a', 3.2).boxAt(p.x + inX * 0.5, y + 7.2, p.z + inZ * 0.5, 0.9, 0.55, 1.8, yaw);
        }
      }

      // culvert: a ringed mouth in the revetment still running, its water breaking on the reservoir
      if (i % Math.max(2, Math.round(150 / step)) === (side > 0 ? 5 : 11) && clear(c.x + inX, st.water, c.z + inZ) > 2.6) {
        const mx = c.x + inX * 0.3;
        const mz = c.z + inZ * 0.3;
        const ang = yaw + Math.PI / 2;
        rig.g('rustSteel').torus(xf(mx + inX * 0.2, st.water + 3.6, mz + inZ * 0.2, 1, 1, 1, ang, Math.PI / 2), 1.5, 0.34, 10, 4); // stood up around the bore
        rig.g('carbon', false).cyl(xf(mx, st.water + 3.6, mz, 1, 1, 1, ang, Math.PI / 2), 1.4, 1.4, 0.5, 10, 'both');
        const rows = spillRows(mx + inX * 0.5, st.water + 3.0, mz + inZ * 0.5, inX, inZ, 3.4, 3.2, 1.1, 8);
        water.fall(rows, -inZ, inX, [inX, 0.3, inZ], 0.45, 0.6, dens >= 0.7 ? 1 : 0);
        foam.patch(mx + inX * 4.2, st.water + 0.35, mz + inZ * 4.2, inX, inZ, 5.5, st.s * 0.13);
        ctx.mist.push({ x: mx + inX * 3.5, y: st.water + 0.4, z: mz + inZ * 3.5, radius: 7, height: 3.5, density: 0.4 });
      }

      // a pool of sodium light on the face every so often
      if (i % Math.max(3, Math.round(176 / step)) === (side > 0 ? 3 : 13)) {
        ctx.lights.add({ x: c.x + inX * 5, y: st.water + 9, z: c.z + inZ * 5, color: '#ffa54a', intensity: 900, distance: 55 });
      }
    }

    // ── the raw-water main on its saddles ──
    if (dens >= 0.7) {
      const R = 1.15;
      const sides = 5;
      for (let i = 0; i + 1 < list.length; i++) {
        const a = pipeAt[i];
        const b = pipeAt[i + 1];
        if (!a || !b || a.distanceTo(b) > step * 2.6) continue;
        rig.at(a.x, a.z);
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const l = Math.hypot(dx, dz) || 1;
        const px = -dz / l;
        const pz = dx / l;
        const pts: number[] = [];
        for (const p of [a, b]) {
          for (let k = 0; k <= sides; k++) {
            const th = (k / sides) * Math.PI * 2;
            pts.push(p.x + px * Math.cos(th) * R, p.y + Math.sin(th) * R, p.z + pz * Math.cos(th) * R);
          }
        }
        if (!safe(pts, list[i]!.water)) continue;
        rig.g(i % 9 === 4 ? 'paintedSteel' : 'rustSteel').grid(2, sides + 1, pts, { flip: true });
        if (i % everyRib === 0) rig.g('concrete').boxAt(a.x, a.y - clamp(R * 1.7, 1, 3), a.z, 2.9, 2.0, 1.1, Math.atan2(-pz, px));
      }
    }
  }

  const wg = water.build();
  if (wg) {
    const mesh = new THREE.Mesh(wg, owner.mat(fallWaterMaterial(ctx.fx.time)));
    mesh.name = 'reservoir:culvertWater';
    mesh.renderOrder = 3;
    mesh.userData['nonSolid'] = true;
    owner.obj(mesh, ctx.root);
    owner.geo(wg);
  }
  const fg = foam.build();
  if (fg) {
    const mesh = new THREE.Mesh(fg, owner.mat(foamRibbonMaterial(ctx.fx.time, 0.85, 6)));
    mesh.name = 'reservoir:culvertFoam';
    mesh.renderOrder = 2;
    mesh.userData['nonSolid'] = true;
    owner.obj(mesh, ctx.root);
    owner.geo(fg);
  }
}
