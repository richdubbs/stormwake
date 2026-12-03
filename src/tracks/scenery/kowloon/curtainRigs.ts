/**
 * WHERE THE WATER COMES FROM: the rig above each of the course's curtains (./looks/curtains draws the pours at the same places).
 *
 *   concourse mouth (main s 1352)   a burst water main carried on a lattice pipe bridge, with valve wheels and torn flanges
 *   freighter spray (main s 3588)   the freighter's ruptured ballast main, slung across the channel on riveted brackets
 *   market veils (s 2575, 3090)     sagging stall awnings strung across the lane, their gutters overflowing
 *   rain culvert (its own route)    a row of storm-drain mouths in a concrete header
 *
 * Everything stands at or above the top of its curtain (10 m and more over the water).
 */
import type { CurtainDef } from '../../../core/types';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import { L, staticDraw, type Draw, type P3 } from './city/draw';
import { frame as baseFrame, railing, truss } from './city/models';
import { curtainPours } from './looks/curtains';
import { PAL } from './kit';
import * as THREE from 'three/webgpu';

interface Rig { ctx: BuildContext; draw: Draw; def: CurtainDef; i: number; f: TrackFrame; at(u: number, y: number, along?: number): P3; yaw: number; hw: number }

/** A fat pipe between two points: an octagonal barrel with collars. */
function pipe(r: Rig, a: P3, b: P3, radius: number, paint: 'rust' | 'steel' | 'hullRed' | 'green'): void {
  const va = new THREE.Vector3(...a); const vb = new THREE.Vector3(...b);
  const d = vb.clone().sub(va); const len = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  const g = r.draw.at(L.plain, paint, (a[0] + b[0]) / 2, (a[2] + b[2]) / 2);
  g.cyl(new THREE.Matrix4().compose(va, q, new THREE.Vector3(1, 1, 1)), radius, radius, len, 9, 'both');
  for (let t = 0; t <= len + 0.01; t += Math.max(3.2, len / 8)) {
    const p = va.clone().addScaledVector(d, Math.min(t, len - 0.3));
    g.cyl(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)), radius * 1.22, radius * 1.22, 0.26, 9, 'both');
  }
}

/** The spouts under a pipe at height y: a torn stub per pour, with a lip of bent plate. */
function spouts(r: Rig, y: number, paint: 'rust' | 'hullRed' | 'steel'): void {
  for (const p of curtainPours(r.def, r.i)) {
    const q = r.at(p.x, y);
    r.draw.cyl(L.plain, paint, q[0], r.f.y + r.def.height - 0.05, q[2], p.width * 0.34 + 0.12, 0.24, y - r.f.y - r.def.height + 0.1, 8, 'none');
    r.draw.box(L.plain, 'steel', q[0], r.f.y + r.def.height + 0.04, q[2], p.width + 0.16, 0.12, 0.44, r.yaw);
  }
}

function pipeBridge(r: Rig): void {
  const H = r.def.height; const y = r.f.y + H;
  const ends = [-1, 1].map((s) => r.at(s * (r.hw - 0.4), y + 1.5));
  truss(r.draw, ends[0]!, ends[1]!, 2.2, 2.6, Math.round((r.hw * 2) / 3.4), 'grey', 0.22);
  pipe(r, r.at(-r.hw + 0.2, y + 0.95), r.at(r.hw - 0.2, y + 0.95), 0.72, 'rust');
  pipe(r, r.at(-r.hw + 0.2, y + 2.5, 0.8), r.at(r.hw - 0.2, y + 2.5, 0.8), 0.32, 'green');
  spouts(r, y + 0.5, 'rust');
  for (const s of [-1, 1]) {
    // legs, a service walkway and valve wheels on each bank
    const top = r.at(s * (r.hw - 0.35), y + 1.5);
    r.draw.box(L.plain, 'steel', top[0], (r.f.y - 2 + top[1] + 2.2) / 2, top[2], 0.7, top[1] + 4.2 - r.f.y, 1.1, r.yaw);
    r.draw.box(L.hazard, 'concrete', top[0], r.f.y + 0.7, top[2], 1.0, 2.2, 1.6, r.yaw);
    for (const u of [0.42, 0.7]) {
      const c = r.at(s * r.hw * u, y + 2.3, -1.45);
      const ring = new THREE.TorusGeometry(0.55, 0.1, 5, 12);
      r.draw.at(L.plain, 'red', c[0], c[2]).add(ring, baseFrame(c[0], c[1], c[2], r.yaw));
      ring.dispose();
      for (const a of [0, 1.05, 2.1]) r.draw.at(L.plain, 'red', c[0], c[2]).boxAt(c[0], c[1], c[2], 1.0, 0.09, 0.08, r.yaw, 0, a);
    }
    r.ctx.kit.emissive(PAL.red, 2.8, top[0], top[2]).sphereAt(top[0], y + 4.0, top[2], 0.3, 0.3, 0.3, 7, 4);
  }
  railing(r.draw, Array.from({ length: 11 }, (_, k) => r.at((k / 10 - 0.5) * 2 * (r.hw - 0.6), y + 3.7, -1.35)), 1.0, 'yellow', 0.1);
  for (let k = -3; k <= 3; k++) { const p = r.at(k * r.hw * 0.27, y + 3.5, -1.3); r.ctx.kit.emissive(PAL.sodium, 2.6, p[0], p[2]).boxAt(p[0], p[1], p[2], 0.5, 0.18, 0.18, r.yaw); }
}

function ballastMain(r: Rig): void {
  const H = r.def.height; const y = r.f.y + H;
  pipe(r, r.at(-r.hw - 9, y + 1.15), r.at(r.hw - 0.3, y + 1.15), 0.95, 'hullRed');
  pipe(r, r.at(-r.hw - 9, y + 2.9, 0.4), r.at(r.hw * 0.4, y + 2.9, 0.4), 0.3, 'steel');
  spouts(r, y + 0.5, 'hullRed');
  // brackets: a deep plate girder behind the pipe with lightening holes, and raking struts down to both banks
  truss(r.draw, r.at(-r.hw + 0.5, y + 2.2, 1.3), r.at(r.hw - 0.5, y + 2.2, 1.3), 1.9, 0.9, Math.round((r.hw * 2) / 4), 'steel', 0.22);
  for (let u = -r.hw + 6; u < r.hw - 4; u += 9.5) {
    const a = r.at(u, y + 0.2, 1.3); const b = r.at(u, y + 2.4, 0.2);
    r.draw.beam(L.plain, 'steel', a[0], a[1], a[2], b[0], b[1], b[2], 0.3, 0.5);
  }
  for (const s of [-1, 1]) {
    const foot = r.at(s * (r.hw - 0.5), r.f.y - 2, 1.3); const top = r.at(s * (r.hw - 0.5), y + 4.1, 1.3);
    r.draw.beam(L.plain, 'grey', foot[0], foot[1], foot[2], top[0], top[1], top[2], 0.9);
    const k = r.at(s * (r.hw - 9), y + 2.2, 1.3);
    const low = r.at(s * (r.hw - 0.6), y - 7, 1.3);
    r.draw.beam(L.plain, 'grey', low[0], low[1], low[2], k[0], k[1], k[2], 0.45);
    r.ctx.kit.emissive(PAL.amber, 3.0, top[0], top[2]).sphereAt(top[0], top[1] + 0.3, top[2], 0.34, 0.34, 0.34, 7, 4);
  }
  for (let u = -r.hw + 5; u < r.hw; u += 8) { const p = r.at(u, y + 4.35, 1.3); r.ctx.kit.emissive(PAL.sodium, 2.4, p[0], p[2]).boxAt(p[0], p[1], p[2], 0.46, 0.16, 0.2, r.yaw); }
}

function awningRow(r: Rig): void {
  const H = r.def.height; const y = r.f.y + H;
  const plan = curtainPours(r.def, r.i);
  const edge = r.hw - 0.2;
  // the awnings hang from cables; each sags toward the gutter its pour falls from
  const cuts = [-edge, ...plan.slice(1).map((p, k) => (p.x + plan[k]!.x) / 2), edge];
  for (let k = 0; k < plan.length; k++) {
    const p = plan[k]!;
    const u0 = cuts[k]!; const u1 = cuts[k + 1]!;
    const paint = (['red', 'blue', 'green', 'orange', 'teal'] as const)[(k + r.i) % 5]!;
    for (const [ua, ub] of [[u0 + 0.12, p.x], [p.x, u1 - 0.12]] as const) {
      const ya = y + (ua === p.x ? 0.1 : 1.15); const yb = y + (ub === p.x ? 0.1 : 1.15);
      for (const [d0, d1, h0, h1, face] of [[0, 2.1, 0, 0.95, 1], [-1.25, 0, -0.3, 0, -1]] as const) {
        const a = r.at(ua, ya + h0, d0); const b = r.at(ub, yb + h0, d0); const c = r.at(ua, ya + h1, d1); const d = r.at(ub, yb + h1, d1);
        r.draw.quad(L.awning, paint, a, b, c, d, [0, 1, 0], [ua, 0, ub, 2.2]);
        r.draw.quad(L.awning, paint, a, b, c, d, [0, -1, 0], [ua, 0, ub, 2.2]);
        void face;
      }
      const g0 = r.at(ua, ya - 0.34, -1.25); const g1 = r.at(ub, yb - 0.34, -1.25);
      r.draw.beam(L.plain, 'steel', g0[0], g0[1], g0[2], g1[0], g1[1], g1[2], 0.2);
      const f0 = r.at(ua, ya - 0.34, -1.27); const f1 = r.at(ub, yb - 0.34, -1.27);
      r.draw.quad(L.awning, paint, [f0[0], f0[1] - 0.46, f0[2]], [f1[0], f1[1] - 0.46, f1[2]], f0, f1, [-Math.sin(r.yaw) * -1, 0, -Math.cos(r.yaw) * -1], [ua, 0, ub, 0.46]);
    }
    const q = r.at(p.x, y - 0.1, -1.25);
    r.draw.box(L.plain, 'steel', q[0], q[1], q[2], p.width + 0.2, 0.18, 0.3, r.yaw);
    // a lantern under every other seam
    if (k % 2 === 0) { const s = r.at(u0 + 0.2, y + 0.2, -0.6); r.ctx.kit.emissive(PAL.lantern, 2.6, s[0], s[2]).sphereAt(s[0], s[1], s[2], 0.3, 0.36, 0.3, 7, 4); }
  }
  for (const d of [-1.25, 2.1]) {
    const a = r.at(-edge, y + (d > 0 ? 2.1 : 0.95), d); const b = r.at(edge, y + (d > 0 ? 2.1 : 0.95), d);
    r.draw.beam(L.plain, 'black', a[0], a[1], a[2], b[0], b[1], b[2], 0.09);
  }
}

function drainHeader(r: Rig): void {
  const H = r.def.height; const y = r.f.y + H;
  const c = r.at(0, y + 1.15, 0.2);
  r.draw.box(L.plain, 'concreteWarm', c[0], c[1], c[2], r.hw * 2 + 1.2, 1.5, 1.7, r.yaw);
  for (const p of curtainPours(r.def, r.i)) {
    const a = r.at(p.x, y + 0.5, 0.4); const b = r.at(p.x, y + 0.5, -0.95);
    pipe(r, a, b, p.width * 0.3 + 0.18, 'rust');
  }
  for (const s of [-1, 1]) { const q = r.at(s * (r.hw - 0.4), y + 2.2, -0.7); r.ctx.kit.emissive(PAL.cyan, 2.8, q[0], q[2]).boxAt(q[0], q[1], q[2], 0.7, 0.24, 0.2, r.yaw); }
}

export const buildKowloonCurtainRigs: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  ctx.layout.curtains.forEach((def, i) => {
    const f = ctx.frame(def.branch, def.s, def.u, def.h ?? 0, {} as TrackFrame);
    const hl = Math.hypot(f.tx, f.tz) || 1;
    const r: Rig = {
      ctx, draw, def, i, f, yaw: f.yaw, hw: f.halfWidth,
      at: (u, y, along = 0) => [f.x + f.rx * u + (f.tx / hl) * along, y, f.z + f.rz * u + (f.tz / hl) * along],
    };
    if (def.branch !== 0) drainHeader(r);
    else if (def.s < 2000) pipeBridge(r);
    else if (def.s < 3300) awningRow(r);
    else ballastMain(r);
  });
};
