/**
 * The intake monolith exterior: one poured-concrete block (x -70..70, top +112 m) over the whole tunnel with the vault
 * as a notch cut 0.3 m outside the shell (so no face ever shows inside the tunnel), the headwall at the blast doors
 * with three stepped archivolt bands and the TURBINE INTAKE sign, a parapet with merlons, ventilation stacks, a
 * machine hall, a transformer yard, the deck crane, and the huge portal gantry above the doors (lattice towers,
 * box-truss girder, machine house, hoist ropes, sodium floodlights, crimson beacons).
 */
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { Env, V3 } from './intakeKit';
import { TF, beamWorld, drawText } from './intakeKit';
import { aimSpot } from '../kit/types'; // sector:lights
import type { IntakeMats } from './intakeFx';
import type { BeaconRig } from './intakeLights';
import { AMBER } from './intakeDecals';
import type { Decals } from './intakeDecals';
import type { Run } from './intakePlan';
import { sectionPolyline } from './intakeVault';

export interface FacadeRefs {
  stacks: number;
  /** Z range of the monolith block (world). */
  z0: number; z1: number;
  topY: number;
}

const TOP_H = 40;
const HALF_W = 70;

function notch(run: Run, tf: TF, N: number, off: number, hFoot: number): Array<[number, number]> {
  const buf = new Float32Array((N + 1) * 2);
  const sec = sectionPolyline(run, tf, N, 0, buf);
  const pts: Array<[number, number]> = [];
  pts.push([sec.u[0]! - off, hFoot]);
  for (let i = 0; i < sec.n; i++) pts.push([sec.u[i]! - sec.nu[i]! * off, sec.h[i]! - sec.nh[i]! * off]);
  pts.push([sec.u[sec.n - 1]! + off, hFoot]);
  return pts;
}

export function buildFacade(env: Env, run: Run, mats: IntakeMats, rig: BeaconRig, decals: Decals): FacadeRefs {
  const ctx = env.ctx;
  const conc = env.g('concrete');
  const dark = env.g('darkConcrete');
  const steel = env.g('paintedSteel');
  const rust = env.g('rustSteel');
  const carbon = env.g('carbon');
  const hazardG = env.g('hazard');
  const hazP = env.p('hazard');
  const wallAmber = env.pc(mats.wallAmber);
  const amberE = env.pe('#ff9b26', 3.6);
  const glowE = env.e('#ff9b26', 3.6);
  const crim = env.e('#ff1a2b', 5);
  const rnd = ctx.rng('intake:facade');
  const tfD = new TF(ctx).set(run.s1);
  const tf = new TF(ctx).set((run.s0 + run.s1) / 2);
  const baseY = tfD.y;
  const N = 40;

  // ── the block: cross-section polygon (x = u, y = world y) with the vault notch, extruded along z ──
  const zFront = tfD.z - 0.4; // headwall face plane (just beyond the shell end)
  const z1 = ctx.frame(0, 0, 0, 0).z + 6; // south end: 6 m behind the start line
  const nt = notch(run, tf, N, 0.3, -14);
  const prof: number[] = [];
  const push = (x: number, y: number): void => { prof.push(x, y); };
  push(-HALF_W, baseY - 14);
  for (const [u, h] of nt) push(u, baseY + h);
  push(HALF_W, baseY - 14);
  push(HALF_W, baseY + TOP_H - 3);
  push(HALF_W - 4, baseY + TOP_H);
  push(-HALF_W + 4, baseY + TOP_H);
  push(-HALF_W, baseY + TOP_H - 3);
  const zc = (zFront + z1) / 2;
  conc.prism(xf(0, 0, zc), prof, z1 - zFront);

  // ── headwall: three stepped archivolt bands standing proud of the face ──
  const nt6 = (off0: number, off1: number): number[] => {
    const buf = new Float32Array((N + 1) * 2);
    const sec = sectionPolyline(run, tfD, N, 6, buf);
    const out: number[] = [];
    const outerFirst: Array<[number, number]> = [];
    const inner: Array<[number, number]> = [];
    for (let i = 0; i < sec.n; i++) {
      outerFirst.push([sec.u[i]! - sec.nu[i]! * off1, sec.h[i]! - sec.nh[i]! * off1]);
      inner.push([sec.u[i]! - sec.nu[i]! * off0, sec.h[i]! - sec.nh[i]! * off0]);
    }
    for (const [u, h] of outerFirst) out.push(u, h);
    for (let i = inner.length - 1; i >= 0; i--) out.push(inner[i]![0], inner[i]![1]);
    return out;
  };
  const bands: Array<[number, number, number, GeoBuilder]> = [[0.3, 1.9, 0.55, conc], [1.9, 3.6, 1.1, dark], [3.6, 5.6, 1.6, conc]];
  for (const [o0, o1, prot, g] of bands) {
    g.prism(tfD.m(0, 0, 0.4 + prot / 2, 1, 1, 1), nt6(o0, o1), prot);
  }
  // amber chase strip riding the face just above the outer band, plus the sign
  const topEdge = (u: number, h: number, d: number): V3 => tfD.p(u, h, d);
  wallAmber.quad(topEdge(-34, 38.9, 0.42), topEdge(34, 38.9, 0.42), topEdge(34, 39.3, 0.42), topEdge(-34, 39.3, 0.42), topEdge(0, 20, 30));
  const rightV: V3 = [tfD.fz, 0, -tfD.fx];
  drawText(amberE, 'TURBINE INTAKE', topEdge(0, 34.6, 0.46), rightV, [0, 1, 0], { size: 3.5, anchor: 0.5, weight: 0.16 }, topEdge(0, 36, 30));
  drawText(hazP, '01', topEdge(-31.5, 36.4, 0.46), rightV, [0, 1, 0], { size: 1.6, anchor: 0.5 }, topEdge(0, 36, 30));
  drawText(hazP, '01', topEdge(31.5, 36.4, 0.46), rightV, [0, 1, 0], { size: 1.6, anchor: 0.5 }, topEdge(0, 36, 30));

  // ── parapet with merlons around the roof edge ──
  const roofY = baseY + TOP_H;
  const x0 = -HALF_W + 1.2; const x1 = HALF_W - 1.2;
  const zA = zFront + 1.0; const zB = z1 - 1.0;
  const wall = (ax: number, az: number, bx: number, bz: number): void => beamWorld(conc, [ax, roofY + 0.7, az], [bx, roofY + 0.7, bz], 0.7, 1.4);
  wall(x0, zA, x1, zA); wall(x0, zB, x1, zB); wall(x0, zA, x0, zB); wall(x1, zA, x1, zB);
  const merlonStep = 24 / Math.max(0.6, ctx.q.density);
  const merlon = (x: number, z: number): void => { conc.box(xf(x, roofY + 1.75, z, 1.2, 0.7, 1.2)); };
  for (let x = x0 + 4; x < x1 - 2; x += merlonStep) { merlon(x, zA); merlon(x, zB); }
  for (let z = zA + merlonStep; z < zB - 2; z += merlonStep) { merlon(x0, z); merlon(x1, z); }

  // ── ventilation stacks, machine hall, transformer yard, deck crane ──
  const stacks = ctx.q.density >= 0.7 ? 6 : ctx.q.density >= 0.4 ? 4 : 2;
  for (let i = 0; i < stacks; i++) {
    const z = zFront + 50 + (i * (zB - zFront - 100)) / Math.max(1, stacks - 1) + (rnd() - 0.5) * 8;
    const x = (i % 2 === 0 ? -1 : 1) * (38 + rnd() * 6);
    const hgt = 11 + rnd() * 5;
    conc.box(xf(x, roofY + hgt / 2, z, 7.2, hgt, 7.2));
    conc.box(xf(x, roofY + hgt * 0.7, z, 6.2, hgt * 0.6, 6.2));
    dark.box(xf(x, roofY + hgt + 0.5, z, 8.4, 1.0, 8.4));
    steel.box(xf(x, roofY + hgt + 1.3, z, 6.0, 0.6, 6.0));
    for (let k = 0; k < 2; k++) {
      carbon.box(xf(x, roofY + hgt * 0.55 + k * 1.2, z, 7.5, 0.4, 7.5));
    }
    hazardG.box(xf(x, roofY + 1.0, z, 7.6, 1.2, 7.6));
    glowE.sphere(xf(x, roofY + hgt + 2.0, z, 0.35, 0.35, 0.35), 8, 6);
  }
  // machine hall: long low building with a pitched roof and a lit window band
  {
    const hz0 = zFront + 120; const hz1 = zFront + 215;
    const hx = -53; const hw2 = 22; const hh = 10;
    const cz = (hz0 + hz1) / 2; const len = hz1 - hz0;
    conc.box(xf(hx, roofY + hh / 2, cz, hw2, hh, len));
    steel.prism(xf(hx, roofY + hh, cz), [-hw2 / 2 - 0.8, 0, hw2 / 2 + 0.8, 0, 0, 3.6], len + 1.6);
    for (let k = 0; k < 6; k++) {
      const wz = hz0 + 8 + (k * (len - 16)) / 5;
      amberE.quad(
        [hx + hw2 / 2 + 0.05, roofY + 4.2, wz - 1.4], [hx + hw2 / 2 + 0.05, roofY + 4.2, wz + 1.4],
        [hx + hw2 / 2 + 0.05, roofY + 6.4, wz + 1.4], [hx + hw2 / 2 + 0.05, roofY + 6.4, wz - 1.4], [0, roofY + 5, wz],
      );
    }
    dark.box(xf(hx + hw2 / 2 + 0.1, roofY + 1.0, cz, 0.3, 2.0, len));
  }
  // transformer yard: blocks with cooling fins and bushings
  for (let i = 0; i < (ctx.q.density >= 0.7 ? 4 : 2); i++) {
    const tx = 44 + (i % 2) * 14; const tz = zFront + 150 + Math.floor(i / 2) * 22;
    steel.box(xf(tx, roofY + 2.2, tz, 8, 4.4, 10));
    for (let k = 0; k < 4; k++) steel.box(xf(tx + 4.6, roofY + 2.2, tz - 3.5 + k * 2.3, 0.5, 3.6, 0.3));
    for (let k = 0; k < 3; k++) {
      rust.cyl(xf(tx - 2.5 + k * 2.5, roofY + 4.4, tz), 0.45, 0.28, 2.2, 8, 'both');
      hazardG.box(xf(tx - 2.5 + k * 2.5, roofY + 5.2, tz, 0.7, 0.25, 0.7));
    }
  }
  // deck crane: portal on two rails along z
  {
    const cz = zFront + 260; const span = 30;
    for (const sx of [-1, 1]) {
      beamWorld(dark, [sx * span / 2, roofY + 0.2, zFront + 12], [sx * span / 2, roofY + 0.2, zB - 12], 0.9, 0.4);
      steel.box(xf(sx * span / 2, roofY + 7.5, cz, 1.6, 14.6, 2.2));
      carbon.box(xf(sx * span / 2, roofY + 0.9, cz, 2.4, 1.4, 4.0));
    }
    steel.box(xf(0, roofY + 15.3, cz, span + 3, 1.6, 2.0));
    steel.box(xf(0, roofY + 16.6, cz, span + 3, 0.2, 1.4));
    carbon.box(xf(4, roofY + 14.0, cz, 4, 1.8, 3));
    steel.box(xf(4, roofY + 10, cz, 0.2, 6, 0.2));
    rust.box(xf(4, roofY + 6.8, cz, 1.2, 0.9, 1.2));
    crim.sphere(xf(-span / 2, roofY + 14.8, cz, 0.3, 0.3, 0.3), 8, 6);
  }
  // service road: dark ribbon with hazard dashes down the middle of the deck
  {
    const rz0 = zFront + 8; const rz1 = zB - 8;
    dark.box(xf(0, roofY + 0.04, (rz0 + rz1) / 2, 7, 0.08, rz1 - rz0));
    for (let z = rz0 + 3; z < rz1 - 3; z += 14) hazardG.box(xf(0, roofY + 0.1, z, 0.35, 0.04, 5));
  }

  // ── flood washes on the side faces so the block is not a black wall: a fixture and an amber wash every 38 m ──
  for (const sx of [-1, 1]) {
    for (let z = zFront + 30; z < z1 - 14; z += 38) {
      glowE.box(xf(sx * (HALF_W - 1.0), roofY - 0.2, z, 1.6, 0.5, 1.2));
      decals.wash(sx * (HALF_W + 0.1), z - 11, sx * (HALF_W + 0.1), z + 11, baseY + TOP_H - 3, baseY + TOP_H - 22, AMBER);
    }
  }
  for (const u of [-28, -14, 14, 28]) {
    const a = tfD.p(u - 9, 0, 0.45); const b = tfD.p(u + 9, 0, 0.45);
    decals.wash(a[0], a[2], b[0], b[2], baseY + 40, baseY + 27, AMBER);
  }

  // ── huge portal gantry above the doors ──
  buildGantry(env, tfD, roofY - baseY, rig);
  return { stacks, z0: zFront, z1, topY: roofY };
}

function buildGantry(env: Env, tfD: TF, h0: number, rig: BeaconRig): void {
  const ctx = env.ctx;
  const steel = env.g('paintedSteel');
  const rust = env.g('rustSteel');
  const carbon = env.g('carbon');
  const hazardG = env.g('hazard');
  const dark = env.g('darkConcrete');
  const glow = env.e('#ff9b26', 3.6);
  const crim = env.e('#ff1a2b', 5);
  const d0 = -3.5; // along travel from the door plane
  const UT = 33; // tower centre
  const hT = 24; // tower height above the deck
  const W2 = 2.6; // half footprint
  const tf = tfD;
  // lattice towers
  for (const sd of [-1, 1] as const) {
    const cx = sd * UT;
    for (const px of [-1, 1]) for (const pz of [-1, 1]) {
      tf.box(steel, cx + px * W2, h0 + hT / 2, d0 + pz * W2, 0.7, hT, 0.7);
    }
    const lv = ctx.q.density >= 0.7 ? 4 : 3;
    for (let k = 0; k <= lv; k++) {
      const y = h0 + (hT * k) / lv;
      for (const pz of [-1, 1]) tf.box(steel, cx, y, d0 + pz * W2, W2 * 2, 0.4, 0.4);
      for (const px of [-1, 1]) tf.box(steel, cx + px * W2, y, d0, 0.4, 0.4, W2 * 2);
      if (k < lv) {
        const y1 = h0 + (hT * (k + 1)) / lv;
        // diagonals on the four faces
        const a = (k % 2 === 0 ? -1 : 1);
        tf.strut(rust, [cx - W2 * a, y, d0 - W2], [cx + W2 * a, y1, d0 - W2], 0.28);
        tf.strut(rust, [cx - W2 * a, y, d0 + W2], [cx + W2 * a, y1, d0 + W2], 0.28);
        tf.strut(rust, [cx - W2, y, d0 - W2 * a], [cx - W2, y1, d0 + W2 * a], 0.28);
        tf.strut(rust, [cx + W2, y, d0 - W2 * a], [cx + W2, y1, d0 + W2 * a], 0.28);
      }
    }
    tf.box(dark, cx, h0 + 0.5, d0, W2 * 2 + 2.2, 1.0, W2 * 2 + 2.2);
    tf.box(hazardG, cx, h0 + 1.15, d0, W2 * 2 + 2.4, 0.3, W2 * 2 + 2.4);
    // crimson alarm beacon at the tower head
    const bp = tf.p(cx, h0 + hT + 1.9, d0);
    tf.box(carbon, cx, h0 + hT + 0.8, d0, 2.2, 0.6, 2.2);
    crim.sphere(tf.m(cx, h0 + hT + 1.6, d0, 0.55, 0.55, 0.55), 12, 8);
    rig.add(bp[0], bp[1], bp[2], sd * 1.3);
    ctx.lights.add({
      x: bp[0], y: bp[1], z: bp[2], color: '#ff1a2b', intensity: 1400, distance: 85, volumetric: 0.6, // sector:lights
      pulse: (t) => 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.6 + sd * 1.3), 2),
    });
  }
  // box-truss girder between the tower heads
  const gy = h0 + hT - 1.2; const gh = 3.6; const gw = 2.6;
  const span = UT * 2 + W2 * 2;
  for (const dy of [0, gh]) for (const dz of [-gw / 2, gw / 2]) tf.box(steel, 0, gy + dy, d0 + dz, span, 0.55, 0.55);
  const bays = ctx.q.density >= 0.7 ? 11 : 8;
  for (let k = 0; k <= bays; k++) {
    const x = -span / 2 + (span * k) / bays;
    for (const dz of [-gw / 2, gw / 2]) tf.box(steel, x, gy + gh / 2, d0 + dz, 0.4, gh, 0.4);
    if (k < bays) {
      const x1 = -span / 2 + (span * (k + 1)) / bays;
      const a = k % 2 === 0 ? 0 : gh; const b = k % 2 === 0 ? gh : 0;
      for (const dz of [-gw / 2, gw / 2]) tf.strut(rust, [x, gy + a, d0 + dz], [x1, gy + b, d0 + dz], 0.3);
      tf.strut(steel, [x, gy + gh, d0 - gw / 2], [x1, gy + gh, d0 + gw / 2], 0.2);
    }
  }
  tf.box(hazardG, 0, gy - 0.4, d0, span, 0.3, gw + 0.8);
  // machine house on the girder with sheave drums and hoist ropes down to the lifting beam over the opening
  tf.box(steel, 0, gy + gh + 2.4, d0, 10, 4.2, 5.2);
  tf.box(dark, 0, gy + gh + 4.7, d0, 10.6, 0.5, 5.8);
  tf.box(carbon, 0, gy + gh + 2.6, d0 + 2.65, 6, 1.4, 0.1);
  for (const x of [-3.2, 3.2]) {
    steel.cyl(tf.m(x, gy - 0.9, d0 + 1.6, 1, 1, 1, 0, 0, Math.PI / 2), 1.0, 1.0, 1.1, 14, 'both');
    steel.cyl(tf.m(x, gy - 0.9, d0 - 1.6, 1, 1, 1, 0, 0, Math.PI / 2), 1.0, 1.0, 1.1, 14, 'both');
    for (const dz of [-1.6, 1.6]) tf.box(carbon, x, gy - 7.6, d0 + dz, 0.1, 13.4, 0.1);
  }
  tf.box(rust, 0, gy - 14.4, d0 + 0, 12, 0.9, 2.2);
  for (const x of [-5, 5]) tf.box(carbon, x, gy - 15.5, d0, 0.2, 1.4, 0.2);
  // sodium floodlights under the girder, aimed down at the water
  const fl = [-26, -12, 12, 26];
  fl.forEach((x, i) => {
    tf.box(carbon, x, gy - 1.2, d0 + 1.4, 2.2, 1.0, 1.5, 0, -0.45, 0);
    tf.box(glow, x, gy - 1.55, d0 + 2.2, 1.9, 0.12, 0.1, 0, -0.45, 0);
    tf.strut(steel, [x, gy - 0.4, d0 + 1.4], [x, gy - 1.0, d0 + 1.4], 0.2);
    if (i === 1 || i === 2) {
      const p = tf.p(x, gy - 2.4, d0 + 3.0);
      // sector:lights: the girder floods are pitched 26 deg down and forward: a spot toward the lane, ~2 m ahead per metre of height
      const aim = tf.p(x * 0.3, 0, d0 + 3.0 + (gy - 2.4) * 2);
      ctx.lights.add({
        x: p[0], y: p[1], z: p[2], color: '#ff9b26', intensity: 1900, distance: 105,
        spot: aimSpot(p[0], p[1], p[2], aim[0], aim[1], aim[2], 0.46, 0.45), volumetric: 1, // sector:lights
        pulse: (t) => 0.95 + 0.05 * Math.sin(t * 7 + i),
      });
    }
  });
}
