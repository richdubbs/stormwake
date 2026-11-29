/**
 * The rear approach (final run, s ~ 4600 - 4680): where boats surface from the Vortex Lift conduit into the intake
 * vault. A concrete collar ring seals the seam between the round lift tube and the wider vault, an amber chase ring
 * circles the tube mouth, and an ENTER portal sign (hazard-framed board, forward chevrons, alarm beacons) hangs across
 * the vault just past it, facing the arriving boats. Ribs, walls, lamps and gantries come from the shared run builders.
 */
import { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import type { Env, V3 } from './intakeKit';
import { TF, drawText, faceGrid } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { BeaconRig } from './intakeLights';
import type { Run } from './intakePlan';
import { roofAt } from './intakePlan';
import { sectionPolyline } from './intakeVault';

export interface RearRefs {
  signS: number;
  collarS: number;
}

/** Upper outline (u, h) of the lift tube at its end, from the generic shell (or an analytic circle). */
function tubeOutline(ctx: BuildContext, s: number, tf: TF, n: number): Array<[number, number]> {
  const info = ctx.terrain.tunnels.find((t) => t.def.branch === 0 && t.def.kind === 'vortex' && Math.abs(t.def.s1 - s) < 6);
  const out: Array<[number, number]> = [];
  if (info) {
    const buf = new Float32Array((n + 1) * 3);
    info.outline(Math.min(s, info.def.s1) - 0.1, n, buf);
    for (let i = 0; i <= n; i++) {
      out.push([(buf[i * 3]! - tf.x) * tf.rx + (buf[i * 3 + 2]! - tf.z) * tf.rz, buf[i * 3 + 1]! - tf.y]);
    }
    return out;
  }
  const hw = tf.hw; const H = 26;
  const R = (hw * hw + H * H) / (2 * H);
  const cy = H - R;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI - (Math.PI * i) / n;
    out.push([R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  return out.filter((p) => p[1] >= -0.2);
}

export function buildRear(env: Env, run: Run, mats: IntakeMats, rig: BeaconRig): RearRefs {
  const ctx = env.ctx;
  const conc = env.g('concrete');
  const dark = env.g('darkConcrete');
  const carbon = env.g('carbon');
  const hazardG = env.g('hazard');
  const steel = env.g('paintedSteel');
  const hazP = env.p('hazard');
  const amberE = env.pe('#ff9b26', 3.6);
  const crim = env.e('#ff1a2b', 5);
  const wallAmber = env.pc(mats.wallAmber);
  const chase = env.c(mats.chaseAmber);
  const refs: RearRefs = { signS: 0, collarS: run.s0 };

  // ── collar ring between the round tube and the vault ──
  {
    const sC = run.s0 + 0.05;
    const tf = new TF(ctx).set(sC + 1.8);
    const buf = new Float32Array(61 * 2);
    const sec = sectionPolyline(run, tf, 30, 0, buf);
    const tube = tubeOutline(ctx, run.s0, tf, 30);
    const prof: number[] = [];
    const HF = 1.3; // the ring starts above the waterline so nothing sits in the lane
    for (let i = 0; i < sec.n; i++) if (sec.h[i]! >= HF) prof.push(sec.u[i]! - sec.nu[i]! * 0.5, Math.max(HF, sec.h[i]! - sec.nh[i]! * 0.5));
    // the inner boundary follows the tube, slightly inside it so the reveal reads as a collar
    for (let i = tube.length - 1; i >= 0; i--) if (tube[i]![1] >= HF) prof.push(tube[i]![0] * 0.985, tube[i]![1] * 0.985 + 0.05);
    conc.prism(tf.m(0, 0, 0, 1, 1, 1), prof, 3.6);
    // amber chase ring around the mouth on the vault-side face
    const ring = new TF(ctx).set(sC + 3.6 + 0.02);
    const Rr = (ring.hw * ring.hw + 26 * 26) / (52);
    const cyc = 26 - Rr; // circle centre height of the round tube
    const pts = new Float32Array(tube.length * 2 * 3);
    tube.forEach(([u, h], i) => {
      if (h < 6) { const q = ring.p(u * 0.985, 6, 0); pts.set(q, (i * 2) * 3); pts.set(q, (i * 2 + 1) * 3); return; }
      const pu = u * 0.985; const ph = h * 0.985 + 0.05;
      const dx = pu; const dy = ph - cyc;
      const l = Math.hypot(dx, dy) || 1;
      pts.set(ring.p(pu, ph, 0), (i * 2) * 3);
      pts.set(ring.p(pu - (dx / l) * 0.35, ph - (dy / l) * 0.35, 0), (i * 2 + 1) * 3);
    });
    faceGrid(chase, tube.length, 2, pts, ring.p(0, 8, 20));
    refs.collarS = sC;
  }

  // ── ENTER portal sign ──
  {
    const bay = (run.ribs[0]! + run.ribs[1]!) / 2;
    refs.signS = bay;
    const tf = new TF(ctx).set(bay);
    const W = 32; const H0 = 20.6; const Hh = 4.4;
    carbon.box(tf.m(0, H0, 0, W, Hh, 0.5));
    for (const dh of [-Hh / 2 - 0.12, Hh / 2 + 0.12]) hazardG.box(tf.m(0, H0 + dh, 0, W + 0.5, 0.26, 0.7));
    for (const sd of [-1, 1]) hazardG.box(tf.m(sd * (W / 2 + 0.1), H0, 0, 0.26, Hh + 0.5, 0.7));
    // amber chase edges on the board face (toward the arriving boats = behind)
    const face: V3 = tf.p(0, H0, -12);
    for (const dh of [-Hh / 2 + 0.28, Hh / 2 - 0.28]) {
      wallAmber.quad(tf.p(-W / 2 + 0.5, H0 + dh - 0.1, -0.27), tf.p(W / 2 - 0.5, H0 + dh - 0.1, -0.27), tf.p(W / 2 - 0.5, H0 + dh + 0.1, -0.27), tf.p(-W / 2 + 0.5, H0 + dh + 0.1, -0.27), face);
    }
    const right: V3 = [-tf.fz, 0, tf.fx];
    const org = (u: number): V3 => tf.p(u, H0 - 1.0, -0.28);
    drawText(amberE, 'ENTER', org(0), right, [0, 1, 0], { size: 2.4, anchor: 0.5, weight: 0.17 }, face);
    for (const u of [-11.5, 11.5]) drawText(hazP, '^^^', org(u), right, [0, 1, 0], { size: 2.4, anchor: 0.5, weight: 0.17 }, face);
    // hanging rods up to the vault, end beacons
    for (const x of [-W / 2 + 1.2, -6, 6, W / 2 - 1.2]) {
      const roof = roofAt(run.shell, tf.hw, x);
      steel.box(tf.m(x, (H0 + Hh / 2 + roof) / 2, 0, 0.14, roof - H0 - Hh / 2 + 0.3, 0.14));
    }
    for (const sd of [-1, 1] as const) {
      const bp = tf.p(sd * (W / 2 + 0.2), H0 + Hh / 2 + 0.9, 0);
      carbon.box(tf.m(sd * (W / 2 + 0.2), H0 + Hh / 2 + 0.5, 0, 0.8, 0.4, 0.8));
      crim.sphere(tf.m(sd * (W / 2 + 0.2), H0 + Hh / 2 + 0.95, 0, 0.32, 0.32, 0.32), 10, 7);
      rig.add(bp[0], bp[1], bp[2], sd * 0.9);
      ctx.lights.add({
        x: bp[0], y: bp[1], z: bp[2], color: '#ff1a2b', intensity: 800, distance: 50,
        pulse: (t) => 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.6 + sd * 0.9), 2),
      });
    }
    const lp = tf.p(0, H0 - 3.4, -4);
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: '#ff9b26', intensity: 900, distance: 55, pulse: (t) => 0.92 + 0.08 * Math.sin(t * 3.1) });
  }
  void dark; void steel; void GeoBuilder;
  return refs;
}
