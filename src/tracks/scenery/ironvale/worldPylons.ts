/**
 * Canyon-rim industry, part 1: high-tension transmission pylons carrying sagging power lines across the gorge, guyed
 * radio masts and a cable car crossing the canyon. All of it is merged steel (kit) plus red aircraft-warning lamps
 * (pulsing glare billboards that flare with the lightning uniform); the two gondolas are instanced and animated by the
 * module's DynamicPart.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import {
  CRIMSON, Course, HALO_AIRCRAFT, HALO_STEADY, HaloField, Own, TAU, concB, emCrimson, findRim, flatSpot, hashN,
  isFree, lerp, linRgb, rotYaw, steelB, strut, strut3, yawOf, type Accum,
} from './worldKit';

const _o = { x: 0, z: 0 };

export interface PylonStats {
  pylons: number;
  spans: number;
  masts: number;
  cableCars: number;
}

export interface PylonSystem {
  stats: PylonStats;
  update(time: number): void;
}

/** Four-legged transmission pylon with three cross-arms. `attach` receives 7 conductor points (3 left, 3 right, 1 earth wire). */
function pylon(g: GeoBuilder, x: number, y: number, z: number, yaw: number, H: number, attach: number[]): void {
  const bw = 2.6 + H * 0.046;
  const lv = [0, 0.32, 0.62, 1].map((k) => k * H);
  const hw = [bw, bw * 0.6, bw * 0.34, bw * 0.22];
  const W = (lx: number, ly: number, lz: number, out: number[]): void => {
    rotYaw(lx, lz, yaw, _o);
    out[0] = x + _o.x; out[1] = y + ly; out[2] = z + _o.z;
  };
  const a: number[] = [0, 0, 0];
  const b: number[] = [0, 0, 0];
  const corners: Array<[number, number]> = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (let k = 0; k < 3; k++) {
    const t0 = 0.34 - k * 0.07;
    const t1 = 0.28 - k * 0.07;
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = corners[c]!;
      W(sx * hw[k]!, lv[k]! - (k === 0 ? 0.6 : 0), sz * hw[k]!, a);
      W(sx * hw[k + 1]!, lv[k + 1]!, sz * hw[k + 1]!, b);
      strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, t0 * 1.1, t1 * 1.1);
      // face diagonal to the next corner, alternating hand
      const [nx, nz] = corners[(c + 1) % 4]!;
      const flip = (c + k) % 2 === 0;
      W((flip ? sx : nx) * hw[k]!, lv[k]!, (flip ? sz : nz) * hw[k]!, a);
      W((flip ? nx : sx) * hw[k + 1]!, lv[k + 1]!, (flip ? nz : sz) * hw[k + 1]!, b);
      strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.13);
    }
    if (k < 3) {
      for (let c = 0; c < 4; c++) {
        const [sx, sz] = corners[c]!;
        const [nx, nz] = corners[(c + 1) % 4]!;
        W(sx * hw[k]!, lv[k]!, sz * hw[k]!, a);
        W(nx * hw[k]!, lv[k]!, nz * hw[k]!, b);
        strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.12);
      }
    }
  }
  // cross arms with braces and insulator strings
  const arms = [0.72, 0.83, 0.94];
  const len = [bw * 2.7, bw * 2.3, bw * 1.9];
  for (let i = 0; i < 3; i++) {
    const ya = H * arms[i]!;
    W(-len[i]!, ya, 0, a);
    W(len[i]!, ya, 0, b);
    strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.16, 0.11);
    for (const sg of [-1, 1]) {
      W(sg * len[i]! * 0.97, ya, 0, a);
      W(sg * hw[3]! * 1.2, ya - 3.4, 0, b);
      strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.07);
      W(sg * len[i]!, ya, 0, a);
      W(sg * len[i]!, ya - 2.5, 0, b);
      strut3(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.09);
      attach[i * 6 + (sg < 0 ? 0 : 3)] = b[0]!;
      attach[i * 6 + (sg < 0 ? 0 : 3) + 1] = b[1]!;
      attach[i * 6 + (sg < 0 ? 0 : 3) + 2] = b[2]!;
    }
  }
  W(0, H, 0, a);
  W(0, H + 3.6, 0, b);
  strut(g, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, 0.12, 0.05);
  attach[18] = b[0]!; attach[19] = b[1]!; attach[20] = b[2]!;
}

/** Sagging conductors between two pylons. */
function span(g: GeoBuilder, a: number[], b: number[]): void {
  const len = Math.hypot(a[18]! - b[18]!, a[20]! - b[20]!);
  const sag = 0.02 * len + 0.8;
  const n = 6;
  for (let k = 0; k < 7; k++) {
    let px = a[k * 3]!;
    let py = a[k * 3 + 1]!;
    let pz = a[k * 3 + 2]!;
    const ex = b[k * 3]!;
    const ey = b[k * 3 + 1]!;
    const ez = b[k * 3 + 2]!;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const qx = lerp(a[k * 3]!, ex, t);
      const qz = lerp(a[k * 3 + 2]!, ez, t);
      const qy = lerp(a[k * 3 + 1]!, ey, t) - 4 * sag * t * (1 - t) * (k === 6 ? 0.8 : 1);
      strut3(g, px, py, pz, qx, qy, qz, k === 6 ? 0.07 : 0.12);
      px = qx; py = qy; pz = qz;
    }
  }
}

/** Candidate stations for the cable car (clear of the rail-bridge zone, 2690-2870). */
const CABLE_STATIONS = [2548, 2530, 2566, 2512, 2584, 2494, 2602, 2476, 2620, 2458, 2638, 2440, 2656, 2422, 2404];

const OFFSETS = [0, 14, -14, 28, -28, 42, -42, 56, -56, 70, -70, 84, -84, 98, -98, 112, -112, 126, -126];

interface LineSite { x: number; y: number; z: number; yaw: number; H: number }

export function buildPylonsAndMasts(ctx: BuildContext, course: Course, acc: Accum, own: Own, dyn: HaloField): PylonSystem {
  const rng = ctx.rng('ironvale:pylons');
  const stats: PylonStats = { pylons: 0, spans: 0, masts: 0, cableCars: 0 };
  const dens = ctx.q.density;

  // ── transmission lines across the gorge ──
  const crossings = dens >= 0.6 ? [2440, 3040] : [3040];
  for (const sCross of crossings) {
    // try a few stations around the intended one until both rims are free
    let pair: [ReturnType<typeof findRim>, ReturnType<typeof findRim>] | null = null;
    for (const dsq of OFFSETS) {
      const a = findRim(ctx, course, sCross + dsq, -1, { dMin: 14, setback: 12, minRise: 30, reach: 0.9 });
      const b = findRim(ctx, course, sCross + dsq, 1, { dMin: 14, setback: 12, minRise: 30, reach: 0.9 });
      if (!a || !b || a.relief > 8 || b.relief > 8) continue;
      if (!isFree(acc, a.x, a.z, 10) || !isFree(acc, b.x, b.z, 10)) continue;
      pair = [a, b];
      break;
    }
    if (!pair) continue;
    const [a, b] = pair as [NonNullable<typeof pair[0]>, NonNullable<typeof pair[1]>];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dl = Math.hypot(dx, dz);
    const ux = dx / dl;
    const uz = dz / dl;
    const sites: LineSite[] = [];
    const place = (x: number, z: number, H: number): void => {
      const y = ctx.ground.heightAt(x, z);
      if (y < -900) return;
      sites.push({ x, y, z, yaw: yawOf(ux, uz), H });
    };
    // corridor pylons beyond both rims: 150 m apart over the plateau
    const reach = 1;
    for (let k = reach; k >= 1; k--) {
      const px = a.x - ux * 155 * k;
      const pz = a.z - uz * 155 * k;
      if (course.clearance(px, pz) > 30 && isFree(acc, px, pz, 14)) place(px, pz, lerp(46, 58, rng()));
    }
    place(a.x, a.z, lerp(54, 66, rng()));
    place(b.x, b.z, lerp(54, 66, rng()));
    for (let k = 1; k <= reach; k++) {
      const px = b.x + ux * 155 * k;
      const pz = b.z + uz * 155 * k;
      if (course.clearance(px, pz) > 30 && isFree(acc, px, pz, 14)) place(px, pz, lerp(46, 58, rng()));
    }
    const g = steelB(ctx, a.x, a.z);
    const attaches: number[][] = [];
    for (const st of sites) {
      const at: number[] = new Array<number>(21).fill(0);
      const gg = steelB(ctx, st.x, st.z);
      pylon(gg, st.x, st.y, st.z, st.yaw, st.H, at);
      concB(ctx, st.x, st.z).box(xf(st.x, st.y - 1.5, st.z, 2.6 + st.H * 0.092 + 2.2, 3.8, 2.6 + st.H * 0.092 + 2.2, st.yaw));
      attaches.push(at);
      acc.taken.push({ x: st.x, z: st.z, r: 12 });
      stats.pylons++;
      acc.halos.add(st.x, st.y + st.H + 3.9, st.z, 3.6, hashN(st.x + st.z) % 1, HALO_AIRCRAFT, 0, ...linRgb(CRIMSON, 3.2));
      emCrimson(ctx, st.x, st.z).sphereAt(st.x, st.y + st.H + 3.9, st.z, 0.3, 0.3, 0.3, 6, 3);
    }
    for (let i = 0; i + 1 < sites.length; i++) {
      if (Math.hypot(sites[i]!.x - sites[i + 1]!.x, sites[i]!.z - sites[i + 1]!.z) > 380) continue;
      span(g, attaches[i]!, attaches[i + 1]!);
      stats.spans++;
    }
  }

  // ── guyed radio masts on the far plateau ──
  const mastAnchors: Array<[number, number, number]> = [[-170, -700, 104], [760, -330, 98], [-470, 880, 96], [560, 1060, 92]];
  const mastCount = Math.max(2, Math.round(mastAnchors.length * Math.min(1, dens + 0.25)));
  for (let i = 0; i < mastCount; i++) {
    const [ax, az, H] = mastAnchors[i]!;
    const sp = flatSpot(ctx, course, ax, az, 6, 5, 90, 200);
    if (!sp || !isFree(acc, sp.x, sp.z, 20)) continue;
    const gg = steelB(ctx, sp.x, sp.z);
    const conc = concB(ctx, sp.x, sp.z);
    const hh = H + rng() * 18;
    conc.box(xf(sp.x, sp.y - 0.8, sp.z, 5, 2.2, 5));
    strut(gg, sp.x, sp.y, sp.z, sp.x, sp.y + hh, sp.z, 0.62, 0.2);
    for (let k = 1; k <= 5; k++) {
      const y = sp.y + (hh * k) / 6;
      gg.cyl(xf(sp.x, y, sp.z), 0.7 - k * 0.07, 0.7 - k * 0.07, 0.16, 6, 'both');
    }
    // guy wires from two levels to three anchors each
    const rot = rng() * TAU;
    for (const [lvl, rad] of [[0.55, 0.5], [0.82, 0.38]] as const) {
      for (let k = 0; k < 3; k++) {
        const a = rot + (k * TAU) / 3;
        const ex = sp.x + Math.cos(a) * hh * rad;
        const ez = sp.z + Math.sin(a) * hh * rad;
        const ey = ctx.ground.heightAt(ex, ez);
        if (ey < -900) continue;
        strut3(gg, sp.x, sp.y + hh * lvl, sp.z, ex, ey, ez, 0.06);
      }
    }
    // dishes and lamps
    gg.cyl(xf(sp.x + 0.9, sp.y + hh * 0.7, sp.z, 1, 1, 1, 0, 0, Math.PI / 2), 1.4, 0.2, 0.7, 8, 'bottom');
    for (const f of [1, 0.52]) {
      const y = sp.y + hh * f + (f === 1 ? 2.2 : 0);
      emCrimson(ctx, sp.x, sp.z).sphereAt(sp.x, y, sp.z, 0.3, 0.3, 0.3, 6, 3);
      acc.halos.add(sp.x, y, sp.z, 4.2, hashN(i * 5 + f * 7), HALO_AIRCRAFT, 0, ...linRgb(CRIMSON, 3.4));
    }
    acc.taken.push({ x: sp.x, z: sp.z, r: 20 });
    stats.masts++;
  }

  // ── cable car across the gorge ──
  const car = buildCableCar(ctx, course, acc, own, dyn, rng);
  if (car) stats.cableCars++;
  return { stats, update: (time: number) => car?.(time) };
}

// ───────────────────────────── cable car ─────────────────────────────

function buildCableCar(
  ctx: BuildContext, course: Course, acc: Accum, own: Own, dyn: HaloField, rng: () => number,
): ((time: number) => void) | null {
  let a = null as ReturnType<typeof findRim>;
  let b = null as ReturnType<typeof findRim>;
  for (const s of CABLE_STATIONS) {
    const l = findRim(ctx, course, s, -1, { dMin: 16, setback: 10, minRise: 30, reach: 0.9 });
    const r = findRim(ctx, course, s, 1, { dMin: 16, setback: 10, minRise: 30, reach: 0.9 });
    if (l && r && l.relief < 8 && r.relief < 8 && isFree(acc, l.x, l.z, 10) && isFree(acc, r.x, r.z, 10)) { a = l; b = r; break; }
  }
  if (!a || !b) return null;
  const towerH = 24;
  const ends: Array<[number, number, number]> = [];
  for (const s of [a, b]) {
    const g = steelB(ctx, s.x, s.z);
    const conc = concB(ctx, s.x, s.z);
    const yaw = yawOf(s.inX, s.inZ);
    conc.box(xf(s.x, s.y - 0.4, s.z, 9, 1.6, 9, yaw));
    // A-frame: two splayed legs, cross-beams and a saddle arm toward the channel
    for (const sg of [-1, 1]) {
      rotYaw(sg * 3.6, 0, yaw, _o);
      const bx = s.x + _o.x;
      const bz = s.z + _o.z;
      rotYaw(sg * 0.9, 0, yaw, _o);
      strut(g, bx, s.y, bz, s.x + _o.x, s.y + towerH, s.z + _o.z, 0.34, 0.2);
    }
    for (const k of [0.3, 0.62]) {
      rotYaw(-(3.6 - 2.7 * k), 0, yaw, _o);
      const x0 = s.x + _o.x;
      const z0 = s.z + _o.z;
      rotYaw(3.6 - 2.7 * k, 0, yaw, _o);
      strut3(g, x0, s.y + towerH * k, z0, s.x + _o.x, s.y + towerH * k, s.z + _o.z, 0.14);
    }
    strut(g, s.x, s.y + towerH, s.z, s.x + s.inX * 2.4, s.y + towerH + 0.4, s.z + s.inZ * 2.4, 0.2, 0.14);
    ends.push([s.x + s.inX * 2.4, s.y + towerH + 0.4, s.z + s.inZ * 2.4]);
    acc.taken.push({ x: s.x, z: s.z, r: 12 });
  }
  const [p0, p1] = ends as [[number, number, number], [number, number, number]];
  const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
  const sag = 0.035 * len;
  const at = (t: number, out: number[]): void => {
    out[0] = lerp(p0[0], p1[0], t);
    out[1] = lerp(p0[1], p1[1], t) - 4 * sag * t * (1 - t);
    out[2] = lerp(p0[2], p1[2], t);
  };
  const g = steelB(ctx, a.x, a.z);
  const q0 = [0, 0, 0];
  const q1 = [0, 0, 0];
  const n = 14;
  at(0, q0);
  for (let i = 1; i <= n; i++) {
    at(i / n, q1);
    strut3(g, q0[0]!, q0[1]!, q0[2]!, q1[0]!, q1[1]!, q1[2]!, 0.1);
    q0[0] = q1[0]!; q0[1] = q1[1]!; q0[2] = q1[2]!;
  }
  // two gondolas, instanced
  const geo = new THREE.BoxGeometry(3.6, 2.3, 2.5);
  geo.translate(0, -3.6, 0);
  const roof = new THREE.BoxGeometry(4.0, 0.3, 2.9);
  roof.translate(0, -2.35, 0);
  const hanger = new THREE.BoxGeometry(0.18, 1.5, 0.18);
  hanger.translate(0, -1.4, 0);
  const merged = mergeBoxes([geo, roof, hanger]);
  own.geo(merged);
  const cars = new THREE.InstancedMesh(merged, ctx.materials.surface('rustSteel'), 2);
  cars.name = 'ironvale:gondolas';
  cars.frustumCulled = false;
  cars.castShadow = false;
  cars.receiveShadow = false;
  cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  own.add(cars, ctx.root);
  const yaw = yawOf(p1[0] - p0[0], p1[2] - p0[2]);
  const m = new THREE.Matrix4();
  const lamp: number[] = [];
  for (let i = 0; i < 2; i++) lamp.push(dyn.add(0, 0, 0, 5.5, rng(), HALO_STEADY, 0, ...linRgb('#FFC46B', 1.1)));
  const period = 70;
  const tmp = [0, 0, 0];
  const ph = rng() * period;
  return (time: number): void => {
    const u = ((time + ph) % period) / period;
    // out and back with a dwell at each station
    const tri = u < 0.5 ? u * 2 : 2 - u * 2;
    const t = Math.min(1, Math.max(0, (tri - 0.08) / 0.84));
    const ease = t * t * (3 - 2 * t);
    for (let i = 0; i < 2; i++) {
      at(i === 0 ? ease : 1 - ease, tmp);
      cars.setMatrixAt(i, xf(tmp[0]!, tmp[1]!, tmp[2]!, 1, 1, 1, yaw, 0, 0, m));
      dyn.move(lamp[i]!, tmp[0]!, tmp[1]! - 3.6, tmp[2]!);
    }
    cars.instanceMatrix.needsUpdate = true;
    dyn.flag();
  };
}

function mergeBoxes(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const uvs: number[] = [];
  for (const g of list) {
    const base = pos.length / 3;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      uvs.push(u.getX(i), u.getY(i));
    }
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}
