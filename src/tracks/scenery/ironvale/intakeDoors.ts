/**
 * The blast doors at s = 480: the funnel's concrete wing walls (stepped corbelled buttress piers, cornice, plinth), the
 * twin 40 m steel door leaves swung open against the flanks (stiffener ribs, X-bracing, bolt rows, hazard chevron
 * edge, stencilled BLAST DOOR text, heavy hinge knuckles, hydraulic rams, top and bottom tracks), the storm-light bloom
 * planes and shaft at the opening, rain-lashed edge strands, door-yard mist and the alarm beacons on the piers.
 * Leaves and wing walls keep to |u| >= the water edge (hw(s) + 0.2) below 6 m; the piers start at 6 m.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { Env, Own, V3 } from './intakeKit';
import { Fr, TF, beamWorld, drawText, faceGrid, strutWorld } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { BeaconRig, Pools } from './intakeLights';

export interface DoorRefs {
  leaves: number;
  piers: number;
  /** Door leaf extents for tests (world xz of the free edge per side). */
  freeEdge: Array<{ x: number; z: number }>;
}

const LEAF_H0 = 0.7;
const LEAF_H1 = 40.7;
const WING_TOP = 41.0;
const FLANK_LEN = 26;
const WING_OFF = 0.2;
const POCKET_OFF = 2.85;
const POCKET0 = 0.5;
const POCKET1 = FLANK_LEN + 1.5;

const _m = new THREE.Matrix4();

export function buildDoors(env: Env, endS: number, mats: IntakeMats, own: Own, pools: Pools, rig: BeaconRig): DoorRefs {
  const ctx = env.ctx;
  const steel = env.g('paintedSteel');
  const rust = env.g('rustSteel');
  const dark = env.g('darkConcrete');
  const conc = env.g('concrete');
  const carbonG = env.g('carbon');
  const hazardG = env.g('hazard');
  const ti = env.g('titanium');
  const hazP = env.p('hazard');
  const carbP = env.p('carbon');
  const darkP = env.p('darkConcrete');
  const wallAmber = env.pc(mats.wallAmber);
  const refs: DoorRefs = { leaves: 0, piers: 0, freeEdge: [] };
  const tA = new TF(ctx);
  const tB = new TF(ctx);
  const tm = new TF(ctx);
  const t0 = new TF(ctx).set(endS);
  const rainItems: number[] = [];

  for (const side of [-1, 1] as const) {
    // ── funnel flank: wing wall face with a recessed pocket for the swung-open leaf ──
    const edge = (s: number, off: number, h: number): V3 => { tm.set(s); return tm.p(side * (tm.hw + off), h, 0); };
    const lane0: V3 = t0.p(0, 12, 6);
    const segs: Array<{ a: number; b: number; n: number; off: number }> = [
      { a: 0, b: POCKET0, n: 1, off: WING_OFF },
      { a: POCKET0, b: POCKET1, n: 5, off: POCKET_OFF },
      { a: POCKET1, b: 40, n: 3, off: WING_OFF },
    ];
    const cornP = env.p('concrete');
    for (const sg of segs) {
      const ss: number[] = [];
      for (let i = 0; i <= sg.n; i++) ss.push(endS + sg.a + ((sg.b - sg.a) * i) / sg.n);
      const pts = new Float32Array(ss.length * 2 * 3);
      ss.forEach((s, i) => { pts.set(edge(s, sg.off, -3), (i * 2) * 3); pts.set(edge(s, sg.off, WING_TOP), (i * 2 + 1) * 3); });
      faceGrid(conc, ss.length, 2, pts, lane0);
      const band = (h0: number, h1: number, off: number, pl: typeof darkP): void => {
        for (let i = 0; i + 1 < ss.length; i++) {
          pl.quad(edge(ss[i]!, off, h0), edge(ss[i + 1]!, off, h0), edge(ss[i + 1]!, off, h1), edge(ss[i]!, off, h1), lane0);
        }
      };
      band(-3, 1.3, sg.off - 0.06, darkP);
      for (const h of [11, 22, 33]) band(h, h + 0.22, sg.off - 0.06, darkP);
      for (let i = 0; i + 1 < ss.length; i++) {
        beamWorld(conc, edge(ss[i]!, sg.off - 0.4, WING_TOP + 0.3), edge(ss[i + 1]!, sg.off - 0.4, WING_TOP + 0.3), 1.9, 1.1);
        beamWorld(dark, edge(ss[i]!, sg.off + 0.15, WING_TOP - 0.45), edge(ss[i + 1]!, sg.off + 0.15, WING_TOP - 0.45), 0.5, 0.5);
        const a = edge(ss[i]!, sg.off - 0.1, 1.5); const b = edge(ss[i + 1]!, sg.off - 0.1, 1.5);
        wallAmber.quad(a, b, [b[0], b[1] + 0.33, b[2]], [a[0], a[1] + 0.33, a[2]], lane0);
      }
    }
    // pocket returns: the two end faces of the recess
    for (const [d, dir] of [[POCKET0, 1], [POCKET1, -1]] as const) {
      const toward = tm.set(endS + d + dir * 6).p(side * (tm.hw + POCKET_OFF), 12, 0);
      cornP.quad(edge(endS + d, WING_OFF, -3), edge(endS + d, POCKET_OFF, -3), edge(endS + d, POCKET_OFF, WING_TOP), edge(endS + d, WING_OFF, WING_TOP), toward);
      beamWorld(conc, edge(endS + d, WING_OFF - 0.4, WING_TOP + 0.3), edge(endS + d, POCKET_OFF - 0.4, WING_TOP + 0.3), 1.9, 1.1);
    }

    // stepped buttress piers (corbelled from 6 m), built in a frame rotated to the flank
    const slope = (() => { tA.set(endS + 6); tB.set(endS + 30); return Math.atan2(tB.hw - tA.hw, 24); })();
    const piers = [31.5, 37.5];
    piers.forEach((d, pi) => {
      tm.set(endS + d);
      const o = tm.p(side * (tm.hw + WING_OFF), 0, 0);
      const pf = new Fr(o[0], o[1], o[2], tm.yaw - side * slope);
      const inw = -side; // local x toward the lane
      const mkBox = (g: typeof conc, prot: number, wid: number, h0: number, h1: number): void => {
        pf.box(g, inw * prot / 2, (h0 + h1) / 2, 0, prot, h1 - h0, wid);
      };
      mkBox(conc, 0.8, 5.0, 6, WING_TOP);
      mkBox(conc, 1.5, 3.5, 6, WING_TOP - 3);
      mkBox(conc, 2.1, 2.2, 6, WING_TOP - 6.5);
      mkBox(dark, 2.1, 3.5, 6.0, 7.1);
      pf.box(dark, inw * 1.35, WING_TOP - 6.1, 0, 2.7, 0.7, 2.8);
      // vertical amber chase strip on the nose and a hazard-striped lower face
      const nx = inw * 2.14;
      wallAmber.quad(pf.p(nx, 8, -0.16), pf.p(nx, 8, 0.16), pf.p(nx, WING_TOP - 8, 0.16), pf.p(nx, WING_TOP - 8, -0.16), lane0);
      for (let k = 0; k < 6; k++) {
        const x0 = inw * 2.15;
        hazP.quad(pf.p(x0, 6.2, -1.0 + k * 0.34), pf.p(x0, 6.2, -1.0 + k * 0.34 + 0.17), pf.p(x0, 8.0, -1.0 + k * 0.34 + 0.17), pf.p(x0, 8.0, -1.0 + k * 0.34), lane0);
      }
      // crimson alarm beacon on the pier cap
      if (pi === 0) {
        const bp = pf.p(inw * 0.9, WING_TOP + 1.5, 0);
        carbonG.box(pf.m(inw * 0.9, WING_TOP + 0.95, 0, 0.9, 0.5, 0.9));
        env.e('#ff1a2b', 5).sphere(pf.m(inw * 0.9, WING_TOP + 1.5, 0, 0.42, 0.42, 0.42), 12, 8);
        rig.add(bp[0], bp[1], bp[2], (side > 0 ? 0.6 : 0));
        ctx.lights.add({
          x: bp[0], y: bp[1], z: bp[2], color: '#ff1a2b', intensity: 1100, distance: 70, volumetric: 0.6, // sector:lights
          pulse: (t) => 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.6 + side), 2),
        });
      }
      refs.piers++;
    });

    // ── door leaf, swung open against the flank ──
    tA.set(endS + 0.6); tB.set(endS + FLANK_LEN);
    const A = tA.p(side * (tA.hw + 0.3), 0, 0);
    const B = tB.p(side * (tB.hw + 0.3), 0, 0);
    let ex = B[0] - A[0]; let ez = B[2] - A[2];
    const Lf = Math.hypot(ex, ez);
    ex /= Lf; ez /= Lf;
    const fr = new Fr(A[0], A[1], A[2], Math.atan2(-ex, -ez));
    const out = side; // local +X points outward on the right door, local -X on the left: outward = side * |x|
    const W = Lf - 0.8; const z0 = -0.5; // leaf spans local z from z0 to z0 - W
    const zc = z0 - W / 2;
    const T = 2.4;
    const H = LEAF_H1 - LEAF_H0;
    const hc = (LEAF_H0 + LEAF_H1) / 2;
    steel.box(fr.m(out * T / 2, hc, zc, T, H, W));
    // front stiffeners (toward the lane = -out)
    const nv = ctx.q.density >= 0.7 ? 8 : 5;
    for (let i = 0; i < nv; i++) {
      const z = z0 - 0.5 - ((W - 1) * (i + 0.5)) / nv;
      (i % 2 === 0 ? rust : steel).box(fr.m(-out * 0.17, hc, z, 0.34, H - 0.6, 0.55));
    }
    for (const h of [6, 13.5, 21, 28.5, 36]) steel.box(fr.m(-out * 0.15, h, zc, 0.3, 0.55, W - 0.4));
    // X bracing
    const bx = (lz: number, ly: number): V3 => fr.p(-out * 0.17, ly, lz);
    strutWorld(rust, bx(z0 - 0.6, LEAF_H0 + 1.4), bx(z0 - W + 0.6, LEAF_H1 - 1.4), 0.34, 0.34);
    strutWorld(rust, bx(z0 - W + 0.6, LEAF_H0 + 1.4), bx(z0 - 0.6, LEAF_H1 - 1.4), 0.34, 0.34);
    // hazard chevron band on the free edge and along the bottom
    const zf = z0 - W;
    carbP.quad(fr.p(-out * 0.07, LEAF_H0, zf + 2.2), fr.p(-out * 0.07, LEAF_H0, zf), fr.p(-out * 0.07, LEAF_H1, zf), fr.p(-out * 0.07, LEAF_H1, zf + 2.2), lane0);
    for (let k = 0; k < 20; k++) {
      const y0 = LEAF_H0 + k * 2;
      hazP.quad(
        fr.p(-out * 0.09, y0, zf), fr.p(-out * 0.09, y0 + 2.2, zf + 2.2),
        fr.p(-out * 0.09, y0 + 3.2, zf + 2.2), fr.p(-out * 0.09, y0 + 1.0, zf), lane0,
      );
    }
    carbP.quad(fr.p(-out * 0.07, LEAF_H0, z0), fr.p(-out * 0.07, LEAF_H0, zf + 2.2), fr.p(-out * 0.07, LEAF_H0 + 1.6, zf + 2.2), fr.p(-out * 0.07, LEAF_H0 + 1.6, z0), lane0);
    const nb = Math.max(6, Math.round((W - 2.2) / 2.2));
    for (let k = 0; k < nb; k++) {
      const za = z0 - 0.2 - ((W - 2.6) * k) / nb;
      const zb = za - ((W - 2.6) / nb) * 0.5;
      hazP.quad(
        fr.p(-out * 0.09, LEAF_H0, za), fr.p(-out * 0.09, LEAF_H0, zb),
        fr.p(-out * 0.09, LEAF_H0 + 1.6, zb - 1.0), fr.p(-out * 0.09, LEAF_H0 + 1.6, za - 1.0), lane0,
      );
    }
    // stencilled text
    const inward = fr.p(-out, 0, 0);
    const nx = inward[0] - fr.x; const nz = inward[2] - fr.z; // unit inward normal
    const right: V3 = [nz, 0, -nx];
    const tc = fr.p(-out * 0.1, 24, zc);
    drawText(hazP, side < 0 ? 'BLAST DOOR 1' : 'BLAST DOOR 2', [tc[0], tc[1], tc[2]], right, [0, 1, 0], { size: 2.0, anchor: 0.5, weight: 0.15 }, [tc[0] + nx * 6, tc[1], tc[2] + nz * 6]);
    // bolt rows
    const bolt = (ly: number, lz: number): void => { ti.box(fr.m(-out * 0.1, ly, lz, 0.2, 0.34, 0.34)); };
    const bs = 4.2 / Math.max(0.5, ctx.q.density);
    for (let k = 0; k * bs < H - 3; k++) { bolt(LEAF_H0 + 1.5 + k * bs, z0 - 0.45); bolt(LEAF_H0 + 1.5 + k * bs, zf + 2.65); }
    for (let k = 1; k * bs < W - 3.5; k++) { bolt(LEAF_H1 - 1.2, z0 - 0.45 - k * bs); bolt(LEAF_H0 + 2.2, z0 - 0.45 - k * bs); }
    // tracks above and below, with rollers
    steel.box(fr.m(out * 1.0, LEAF_H1 + 0.95, zc - 1.0, 1.7, 1.0, W + 3.2));
    ti.box(fr.m(-out * 0.0, LEAF_H1 + 0.45, zc - 1.0, 0.4, 0.14, W + 3.4));
    steel.box(fr.m(out * 1.0, LEAF_H0 - 0.55, zc - 1.0, 1.7, 0.7, W + 3.2));
    for (let k = 0; k < 4; k++) {
      steel.cyl(fr.m(out * 1.0, LEAF_H1 + 0.2, z0 - 1.5 - k * (W / 3.2), 1, 1, 1, 0, 0, Math.PI / 2), 0.4, 0.4, 0.5, 10, 'both');
    }
    // hinge knuckles at the jamb: vertical barrels + pin caps + gusset plates
    for (const h of (ctx.q.density >= 0.7 ? [4.5, 14.5, 25.5, 36] : [6, 22, 36])) {
      rust.cyl(fr.m(out * 0.35, h - 1.7, z0 + 0.05, 1, 1, 1), 0.8, 0.8, 3.4, 12, 'both');
      ti.cyl(fr.m(out * 0.35, h + 1.7, z0 + 0.05), 0.4, 0.4, 0.3, 8, 'both');
      dark.box(fr.m(out * 0.2, h, z0 + 0.9, 1.4, 2.6, 1.6));
    }
    // hydraulic rams (barrel + chrome rod + clevises) on the face
    for (const h of [12, 29]) {
      const lx = -out * 1.15;
      const zs = z0 - 1.2;
      carbonG.cyl(fr.m(lx, h, zs, 1, 1, 1, 0, -Math.PI / 2, 0), 0.48, 0.48, 9.5, 12, 'both');
      ti.cyl(fr.m(lx, h, zs - 9.5, 1, 1, 1, 0, -Math.PI / 2, 0), 0.2, 0.2, 5.0, 8, 'both');
      hazardG.box(fr.m(lx, h, zs - 0.6, 1.0, 1.0, 0.22));
      for (const lz of [zs + 0.15, zs - 14.2]) {
        steel.box(fr.m(lx * 0.5, h, lz, Math.abs(lx), 0.7, 0.6));
      }
    }
    // rain-lashed edge strands (instanced family built below)
    for (const z of [zf + 0.4, z0 - 1.2]) {
      const p = fr.p(-out * 0.3, LEAF_H1 + 0.2, z);
      rainItems.push(p[0], p[1], p[2], fr.yaw, side);
    }
    refs.leaves++;
    const fe = fr.p(0, 0, zf);
    refs.freeEdge.push({ x: fe[0], z: fe[2] });
  }

  // ── opening: storm-light bloom plane, shaft, lights, mist ──
  {
    const hw = t0.hw;
    const geo = own.geo(new THREE.PlaneGeometry(hw * 2 - 0.6, 28.5));
    const plane = new THREE.Mesh(geo, mats.bloom);
    plane.name = 'intake:doorBloom';
    plane.renderOrder = 6;
    plane.castShadow = false;
    plane.receiveShadow = false;
    const pc = t0.p(0, 14.0, -0.9);
    plane.position.set(pc[0], pc[1], pc[2]);
    plane.rotation.y = t0.yaw;
    own.obj(plane, ctx.root);
    // a soft additive shaft leaning back into the tunnel
    const shaft = ctx.fx.beam({ radiusBottom: 13, radiusTop: 20, height: 60, color: '#9fc4ff', intensity: 0.12, flicker: 0.1 });
    const sp = t0.p(0, 14, -0.5);
    shaft.position.set(sp[0], sp[1], sp[2]);
    shaft.rotation.set(Math.PI / 2, 0, 0); // axis +Y -> +Z: back along the tunnel toward the grid
    shaft.scale.set(1, 1, 0.58);
    shaft.name = 'intake:doorShaft';
    shaft.userData['nonSolid'] = true;
    own.obj(shaft, ctx.root);
    const lp = t0.p(0, 13, -6);
    ctx.lights.add({
      x: lp[0], y: lp[1], z: lp[2], color: '#a8c8ff', intensity: 1600, distance: 90,
      pulse: (t) => 0.78 + 0.14 * Math.sin(t * 0.9) + (Math.sin(t * 0.47) > 0.97 ? 0.5 : 0),
    });
    const mp = t0.p(0, 0.3, -7);
    ctx.mist.push({ x: mp[0], y: mp[1], z: mp[2], radius: 20, height: 9, density: 0.34 });
    for (const sd of [-1, 1]) {
      const q = t0.p(sd * 14, 0.3, 3);
      ctx.mist.push({ x: q[0], y: q[1], z: q[2], radius: 11, height: 8, density: 0.3 });
    }
    pools.add('crimson', pc[0], t0.y + 0.2, pc[2] + 8 * t0.fz, 10);
    const wp = t0.p(0, 0.3, -2);
    ctx.waterfalls.push({ x: wp[0], y: wp[1], z: wp[2], radius: 16, kind: 'waterfall' });
  }

  // rain-lashed strands along the door edges: one narrow family, fall 40 m
  if (rainItems.length > 0) {
    const proto = ctx.fx.waterfall({ width: 0.7, height: 41, steps: 1, flow: 1.5, foam: 0.35, opacity: 0.6, tint: '#d6e6ee' });
    const n = rainItems.length / 5;
    const mesh = new THREE.InstancedMesh(proto.geometry, proto.material, n);
    mesh.name = 'intake:doorRain';
    mesh.renderOrder = proto.renderOrder;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    for (let i = 0; i < n; i++) {
      xf(rainItems[i * 5]!, rainItems[i * 5 + 1]!, rainItems[i * 5 + 2]!, 1, 1, 1, rainItems[i * 5 + 3]! + Math.PI / 2, 0, 0, _m);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    own.obj(mesh, ctx.root);
  }
  return refs;
}
