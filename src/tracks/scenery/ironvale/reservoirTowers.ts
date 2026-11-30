/**
 * Ironvale reservoir: tall landmark structures that read from the far end of the reservoir:
 *  - two guyed lattice RADIO MASTS on the plateaus either side of the dam approach (dishes, panel antennas, aviation
 *    lights, strobe, lightning rod, anemometer),
 *  - the concrete INTAKE TOWER with trash racks on the left bank before the spillway lip, a lattice service bridge to
 *    the cliff, a hoist gantry and control house,
 *  - the steel-pontoon BOOM BARRIER across the spillway approach (instanced, bobbing, with an open boat gap).
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { LFrame } from '../dynamic/propGeo';
import type { Owner } from '../dynamic/gameplayKit';
import type { BuildContext, DynamicPart } from '../kit/types';
import type { LatticeSet } from './reservoirCranes';
import { ChannelGuard, Rig, TAU, bar, groundAt, latticeBeam, lerp, tube } from './reservoirKit';

const _p = new THREE.Vector3();
const IDENT = new THREE.Matrix4();

// ───────────────────────────── radio masts ─────────────────────────────

function findMastSite(ctx: BuildContext, guard: ChannelGuard, tx: number, tz: number): { x: number; z: number; y: number } | null {
  let best: { x: number; z: number; y: number; score: number } | null = null;
  for (let dx = -90; dx <= 90; dx += 10) {
    for (let dz = -90; dz <= 90; dz += 10) {
      const x = tx + dx;
      const z = tz + dz;
      let lo = Infinity;
      let hi = -Infinity;
      let ok = true;
      for (let i = -1; i <= 1 && ok; i++) {
        for (let j = -1; j <= 1 && ok; j++) {
          const gh = groundAt(ctx, x + i * 7, z + j * 7);
          if (Number.isNaN(gh)) { ok = false; break; }
          lo = Math.min(lo, gh); hi = Math.max(hi, gh);
        }
      }
      if (!ok || guard.clearance(x, z) < 35) continue;
      const score = (hi - lo) * 6 + Math.hypot(dx, dz);
      if (hi - lo <= 4.5 && (!best || score < best.score)) best = { x, z, y: hi + 0.1, score };
    }
  }
  return best;
}

function mast(ctx: BuildContext, rig: Rig, L: LatticeSet, x: number, y: number, z: number, H: number, rnd: () => number, seed: number): void {
  rig.at(x, z);
  const F = new LFrame(x, y, z, rnd() * TAU);
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const conc = rig.g('concrete');
  const white = rig.g('yachtWhite');
  const hazard = rig.g('hazard');
  const carbon = rig.g('carbon', false);
  const hw = (t: number): number => lerp(3.4, 0.85, t);
  const sections = 6;
  conc.box(F.m(0, 0.5, 0, 9, 1.0, 9));
  // alternating red-white painted sections (aviation marking), lattice panels + corner chords + ring spacers
  for (let i = 0; i < sections; i++) {
    const t0 = i / sections;
    const t1 = (i + 1) / sections;
    const y0 = 1 + t0 * H;
    const y1 = 1 + t1 * H;
    const w0 = hw(t0);
    const w1 = hw(t1);
    const tint = i % 2 === 0 ? { r: 1.0, g: 0.45, b: 0.38 } : { r: 1.1, g: 1.1, b: 1.05 };
    const nv = Math.max(1, Math.round((y1 - y0) / (w0 + w1)));
    const o = { member: 0.22, lo: 0.85, hi: 1.05, ...tint };
    L.grey.panel(F, [-w0, y0, w0], [w0, y0, w0], [w1, y1, w1], [-w1, y1, w1], 1, nv, o);
    L.grey.panel(F, [-w0, y0, -w0], [w0, y0, -w0], [w1, y1, -w1], [-w1, y1, -w1], 1, nv, o);
    L.grey.panel(F, [w0, y0, -w0], [w0, y0, w0], [w1, y1, w1], [w1, y1, -w1], 1, nv, o);
    L.grey.panel(F, [-w0, y0, -w0], [-w0, y0, w0], [-w1, y1, w1], [-w1, y1, -w1], 1, nv, o);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      tube(i % 2 === 0 ? hazard : white, F.base, sx * w0, y0, sz * w0, sx * w1, y1, sz * w1, 0.2 * (1.2 - t0 * 0.5), 0.2 * (1.2 - t1 * 0.5), 4, 'none');
    }
    bar(steel, F.base, -w1, y1, -w1, w1, y1, -w1, 0.14);
    bar(steel, F.base, -w1, y1, w1, w1, y1, w1, 0.14);
    bar(steel, F.base, -w1, y1, -w1, -w1, y1, w1, 0.14);
    bar(steel, F.base, w1, y1, -w1, w1, y1, w1, 0.14);
  }
  // antenna platforms with dishes and panel arrays
  const levels = [0.5, 0.72, 0.9];
  levels.forEach((t, k) => {
    const yy = 1 + t * H;
    const w = hw(t) + 1.1;
    steel.box(F.m(0, yy, 0, 2 * w, 0.16, 2 * w));
    L.grey.panel(F, [-w, yy + 0.1, w], [w, yy + 0.1, w], [w, yy + 1.2, w], [-w, yy + 1.2, w], 8, 3, { mode: 2, member: 0.05 });
    L.grey.panel(F, [-w, yy + 0.1, -w], [w, yy + 0.1, -w], [w, yy + 1.2, -w], [-w, yy + 1.2, -w], 8, 3, { mode: 2, member: 0.05 });
    const a = rnd() * TAU + k;
    const dish = Math.max(1.4, 3.2 - k * 0.7);
    const px = Math.cos(a) * (w + 0.4);
    const pz = Math.sin(a) * (w + 0.4);
    white.sphere(F.m(px, yy + 1.2, pz, dish, dish * 0.45, dish, -a + Math.PI / 2, Math.PI / 2 - 0.12, 0), Math.max(6, Math.round(9 * ctx.q.detail)), 2, 0, Math.PI / 2);
    bar(carbon, F.base, px, yy + 1.2, pz, px * 0.4, yy + 0.2, pz * 0.4, 0.14);
    for (let j = 0; j < 2; j++) {
      const b = a + Math.PI * (0.6 + j * 0.8);
      paint.box(F.m(Math.cos(b) * (w + 0.3), yy + 1.6, Math.sin(b) * (w + 0.3), 0.3, 2.6, 0.9, -b));
    }
    rig.e('#ff2a1a', 4.2).box(F.m(w * 0.7, yy + 0.4, w * 0.7, 0.45, 0.45, 0.45));
  });
  // lightning rod, anemometer and the strobe at the very top
  const topY = 1 + H;
  tube(steel, F.base, 0, topY, 0, 0, topY + 7.5, 0, 0.08, 0.03, 3, 'none');
  bar(steel, F.base, -0.9, topY + 3.4, 0, 0.9, topY + 3.4, 0, 0.07);
  bar(steel, F.base, 0, topY + 3.4, -0.9, 0, topY + 3.4, 0.9, 0.07);
  for (const [dx, dz] of [[-0.9, 0], [0.9, 0], [0, -0.9], [0, 0.9]] as const) steel.cyl(F.m(dx, topY + 3.5, dz), 0.18, 0.18, 0.25, 5, 'top');
  rig.e('#ff2a1a', 5).box(F.m(0, topY + 0.5, 0, 0.7, 0.7, 0.7));
  F.point(0, topY + 0.6, 0, _p);
  ctx.lights.add({ x: _p.x, y: _p.y, z: _p.z, color: '#ff3a24', intensity: 1600, distance: 80, pulse: (t) => (Math.sin(t * 2.0 + seed) > 0.3 ? 1 : 0.1) });
  // equipment shed and cable run
  conc.box(F.m(8, 1.8, 3, 6.5, 3.6, 4.4));
  steel.box(F.m(8, 3.7, 3, 7, 0.3, 4.9));
  bar(carbon, F.base, 3.4, 1.2, 1.5, 4.8, 3.4, 3, 0.08);
  // guy wires to ground anchors (ground sampled, so they land on the terrain)
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.4;
    const rad = H * 0.62;
    const ax = Math.cos(a) * rad;
    const az = Math.sin(a) * rad;
    F.point(ax, 0, az, _p);
    const gh = groundAt(ctx, _p.x, _p.z);
    if (Number.isNaN(gh) || Math.abs(gh - y) > 14) continue;
    const ay = gh - y;
    conc.box(F.m(ax, ay + 0.4, az, 2.4, 0.9, 2.4));
    for (const t of [0.4, 0.7, 0.92]) {
      const gy = 1 + t * H;
      const gw = hw(t);
      bar(carbon, F.base, ax, ay + 0.8, az, Math.cos(a) * gw, gy, Math.sin(a) * gw, 0.09);
    }
  }
}

export function buildRadioMasts(ctx: BuildContext, rig: Rig, L: LatticeSet, guard: ChannelGuard): number {
  const targets: Array<[number, number, number]> = [[560, -215, 88], [170, -232, 66]];
  let n = 0;
  targets.forEach(([tx, tz, h], i) => {
    const site = findMastSite(ctx, guard, tx, tz);
    if (!site) return;
    mast(ctx, rig, L, site.x, site.y, site.z, h, ctx.rng(`reservoir:mast:${i}`), i);
    n++;
  });
  return n;
}

// ───────────────────────────── intake tower ─────────────────────────────

export function buildIntakeTower(ctx: BuildContext, rig: Rig, L: LatticeSet, guard: ChannelGuard): boolean {
  const rnd = ctx.rng('reservoir:intakeTower');
  const s = 1318;
  const side = -1; // left bank
  const hw = ctx.frame(0, s, 0, 0).halfWidth;
  // search a spot outside the channel edge that stays clear of every channel
  let f = ctx.frame(0, s, side * (hw + 17), 0);
  for (let off = 15; off <= 30; off += 3) {
    f = ctx.frame(0, s, side * (hw + off), 0);
    if (guard.clearance(f.x, f.z) > 8) break;
  }
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  rig.at(f.x, f.z);
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const glass = rig.g('glass', false);
  const hazard = rig.g('hazard');
  const seg = Math.max(10, Math.round(16 * ctx.q.detail));
  const base = groundAt(ctx, f.x, f.z);
  const yb = (Number.isNaN(base) ? f.y - 25 : base) - f.y - 1.5;
  const R = 6.6;
  const Htop = 52;
  // caisson, tapering shaft with pilasters and string courses, operating deck, control house
  conc.cyl(F.m(0, yb, 0), R * 1.4, R * 1.3, -yb + 2.0, seg, 'bottom');
  conc.cyl(F.m(0, 2.0, 0), R * 1.22, R * 1.0, 3.4, seg, 'none');
  conc.cyl(F.m(0, 5.4, 0), R, R * 0.86, Htop - 5.4, seg, 'none');
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + 0.26;
    conc.box(F.m(Math.cos(a) * R * 0.97, 22, Math.sin(a) * R * 0.97, 1.2, 33, 1.0, -a));
  }
  for (const y of [14, 28, 41]) dark.cyl(F.m(0, y, 0), R * lerp(0.98, 0.88, (y - 5.4) / (Htop - 5.4)), R * lerp(0.98, 0.88, (y - 5.4) / (Htop - 5.4)), 0.45, seg, 'none');
  conc.cyl(F.m(0, Htop, 0), R * 1.08, R * 1.22, 1.4, seg, 'both');
  dark.cyl(F.m(0, Htop + 1.4, 0), R * 1.2, R * 1.2, 0.3, seg, 'both');
  conc.box(F.m(-1.5, Htop + 5.0, 0, 8.6, 7.2, 8.6));
  steel.box(F.m(-1.5, Htop + 8.8, 0, 9.4, 0.4, 9.4));
  glass.box(F.m(2.82, Htop + 5.4, 0, 0.08, 2.0, 6.4));
  rig.e('#ffb23a', 2.6).box(F.m(2.88, Htop + 5.4, 0, 0.05, 0.9, 3));
  hazard.box(F.m(-1.5, Htop + 8.4, 0, 9.0, 0.5, 9.0));
  // trash racks: a ring of rack panels around the intake mouths between concrete frames
  const nP = 10;
  const rr = R * 1.25;
  for (let i = 0; i < nP; i++) {
    const a0 = (i / nP) * TAU;
    const a1 = ((i + 1) / nP) * TAU;
    const ax = Math.cos(a0) * rr;
    const az = Math.sin(a0) * rr;
    const bx = Math.cos(a1) * rr;
    const bz = Math.sin(a1) * rr;
    L.rust.panel(F, [ax, 0.5, az], [bx, 0.5, bz], [bx, 15, bz], [ax, 15, az], 10, 6, { mode: 3, member: 0.07, lo: 0.7, hi: 0.95 });
    conc.box(F.m(ax, 7.5, az, 0.7, 15.4, 0.7, -a0));
  }
  for (const y of [0.4, 15.2]) conc.cyl(F.m(0, y, 0), rr + 0.4, rr + 0.4, 0.6, seg, 'none');
  // gate-hoist gantry on the operating deck and a derrick arm with a hanging hook block
  for (const sg of [-1, 1]) tube(hazard, F.base, sg * 4.6 + 1.5, Htop + 1.4, 5.2, sg * 4.6 + 1.5, Htop + 13, 5.2, 0.28, 0.22, 4, 'none');
  latticeBeam(L.yellow, F, [-4.2, Htop + 13.4, 5.2], [9.4, Htop + 13.4, 5.2], [0, 1, 0], 1.5, 1.6, 1.5, 1.6, 5, { member: 0.18, lo: 0.9, hi: 1.1 });
  bar(rig.g('carbon', false), F.base, 6.6, Htop + 12.6, 5.2, 6.6, Htop + 4.6, 5.2, 0.08);
  steel.box(F.m(6.6, Htop + 4.2, 5.2, 0.9, 0.7, 0.7));
  // lightning rods and an anemometer on the control house roof
  for (const [rx, rz] of [[-4.6, -4.0], [1.6, 4.0]] as const) tube(steel, F.base, rx, Htop + 9, rz, rx, Htop + 15, rz, 0.07, 0.03, 3, 'none');
  tube(steel, F.base, -1.5, Htop + 9, 0, -1.5, Htop + 12.5, 0, 0.09, 0.07, 4, 'none');
  bar(steel, F.base, -2.4, Htop + 12.5, 0, -0.6, Htop + 12.5, 0, 0.07);
  bar(steel, F.base, -1.5, Htop + 12.5, -0.9, -1.5, Htop + 12.5, 0.9, 0.07);
  rig.e('#ff2a1a', 4.5).box(F.m(-5.8, Htop + 9.2, 4.2, 0.5, 0.5, 0.5));
  F.point(-5.8, Htop + 9.4, 4.2, _p);
  ctx.lights.add({ x: _p.x, y: _p.y, z: _p.z, color: '#ff3a24', intensity: 1400, distance: 70, pulse: (t) => (Math.sin(t * 2.2 + 1.4) > 0.25 ? 1 : 0.12) });
  // service bridge: a lattice truss from the operating deck to the cliff behind it
  let reach = 20;
  for (; reach < 70; reach += 3) {
    F.point(-reach, 0, 0, _p);
    const gh = groundAt(ctx, _p.x, _p.z);
    if (!Number.isNaN(gh) && gh > f.y + Htop - 6) break;
  }
  const deckY = Htop + 0.9;
  latticeBeam(L.rust, F, [-R, deckY - 1.3, 0], [-reach - 3, deckY - 1.3, 0], [0, 1, 0], 3.0, 2.6, 3.0, 2.6, Math.round(reach / 3.4), { member: 0.22, lo: 0.8, hi: 1.0, chords: paint, chordR: 0.2 });
  steel.box(F.m(-(R + reach + 3) / 2, deckY, 0, reach - R + 3, 0.16, 3.4));
  L.grey.panel(F, [-R, deckY + 0.1, 1.7], [-reach - 3, deckY + 0.1, 1.7], [-reach - 3, deckY + 1.3, 1.7], [-R, deckY + 0.1 + 1.2, 1.7], Math.round(reach / 0.9), 3, { mode: 2, member: 0.05 });
  L.grey.panel(F, [-R, deckY + 0.1, -1.7], [-reach - 3, deckY + 0.1, -1.7], [-reach - 3, deckY + 1.3, -1.7], [-R, deckY + 0.1 + 1.2, -1.7], Math.round(reach / 0.9), 3, { mode: 2, member: 0.05 });
  for (let x = R + 8; x < reach; x += 14) {
    tube(paint, F.base, -x, deckY - 2.6, 1.4, -x - 1.6, deckY - 14 - rnd() * 4, 1.9, 0.3, 0.45, 4, 'none');
    tube(paint, F.base, -x, deckY - 2.6, -1.4, -x - 1.6, deckY - 14 - rnd() * 4, -1.9, 0.3, 0.45, 4, 'none');
  }
  return true;
}

// ───────────────────────────── boom barrier ─────────────────────────────

/** Steel pontoon barrier on each side of the spillway approach (s 1352), leaving an open boat gap in the middle. */
export function buildBoomBarrier(ctx: BuildContext, rig: Rig, owner: Owner): DynamicPart {
  const rnd = ctx.rng('reservoir:boomBarrier');
  const S = 1352;
  const hw = ctx.frame(0, S, 0, 0).halfWidth;
  const gap = 25;
  const items: Array<{ x: number; y: number; z: number; yaw: number; phase: number }> = [];
  for (const side of [-1, 1]) {
    for (let u = gap + 2.5; u < hw - 2; u += 5.3) {
      const f = ctx.frame(0, S, side * u, 0);
      items.push({ x: f.x, y: f.y + 0.05, z: f.z, yaw: f.yaw, phase: rnd() * TAU });
    }
  }
  const g = new GeoBuilder();
  g.cyl(xf(-0.5, 0, 0, 1, 1, 1, 0, 0, -Math.PI / 2), 0.5, 0.5, 1, Math.max(6, Math.round(8 * ctx.q.detail)), 'both');
  const geo = owner.geo(g.build(false));
  const mesh = owner.obj(new THREE.InstancedMesh(geo, ctx.materials.surface('hazard'), Math.max(1, items.length)), ctx.root);
  mesh.name = 'reservoir:boomBarrier';
  mesh.count = items.length;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sc = new THREE.Vector3(4.5, 1.25, 1.25);
  const pose = (time: number): void => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      e.set(0.05 * Math.sin(0.95 * time + it.phase), it.yaw, 0.08 * Math.sin(1.2 * time + it.phase * 1.3), 'YXZ');
      q.setFromEuler(e);
      m.compose(_p.set(it.x, it.y + 0.1 * Math.sin(1.4 * time + it.phase) + 0.04 * Math.sin(2.7 * time + 2 * it.phase), it.z), q, sc);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  // static: a chain along the floats, anchor blocks at the pier faces and warning posts at the gap
  rig.at(items[0]?.x ?? 0, items[0]?.z ?? 0);
  const steel = rig.g('rustSteel', false);
  const hazard = rig.g('hazard', false);
  for (const side of [-1, 1]) {
    let prev = ctx.frame(0, S, side * gap, 0);
    for (let u = gap + 5.3; u < hw + 0.6; u += 5.3) {
      const cur = ctx.frame(0, S, side * Math.min(u, hw + 0.4), 0);
      tube(steel, IDENT, prev.x, prev.y + 0.75, prev.z, cur.x, cur.y + 0.75, cur.z, 0.06, 0.06, 3, 'none');
      prev = cur;
    }
    const post = ctx.frame(0, S, side * (gap - 1.4), 0);
    tube(hazard, IDENT, post.x, post.y - 1, post.z, post.x, post.y + 4.2, post.z, 0.3, 0.22, 5, 'none');
    rig.e('#ffb23a', 3.6).box(xf(post.x, post.y + 4.4, post.z, 0.5, 0.5, 0.5));
    const end = ctx.frame(0, S, side * (hw + 0.5), 0);
    steel.box(xf(end.x, end.y + 0.6, end.z, 0.9, 0.5, 0.9));
  }
  return {
    update(_dt, time) { pose(time); },
    dispose() { /* owner disposes */ },
  };
}
