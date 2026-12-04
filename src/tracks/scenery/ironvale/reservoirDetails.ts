/**
 * Ironvale reservoir: dressing of the layout objects that dynamic/*.ts already builds, so the sector reads as one
 * place: concrete trash-rack frames, ice-breaker collars and rusted warning markers around every intake PYLON
 * obstacle, and mooring cables, fender stacks and cleats around the twin BARGE ramps and their half-sunk hulks.
 * Nothing here touches the gameplay footprint: racks stand 2.2-3 m outside the pylon cylinder, ramp dressing sits
 * outside the ramp's bulwarks.
 */
import * as THREE from 'three/webgpu';
import { createRampPose } from '../../ramps';
import { LFrame } from '../dynamic/propGeo';
import type { BuildContext } from '../kit/types';
import type { LatticeSet } from './reservoirCranes';
import { Rig, bar, tube } from './reservoirKit';

/** Dress every `pylon` obstacle of the layout. */
export function buildPylonDressing(ctx: BuildContext, rig: Rig, L: LatticeSet): number {
  let count = 0;
  const seg = Math.max(8, Math.round(12 * ctx.q.detail));
  ctx.layout.obstacles.forEach((o, idx) => {
    if (o.kind !== 'pylon' || o.branch !== 0) return;
    count++;
    const rnd = ctx.rng(`reservoir:pylon:${idx}`);
    const f = ctx.frame(o.branch, o.s, o.u, o.h ?? 0);
    rig.at(f.x, f.z);
    const F = new LFrame(f.x, f.y, f.z, f.yaw); // local +Z = toward the oncoming boats
    const conc = rig.g('concrete');
    const dark = rig.g('darkConcrete');
    const rust = rig.g('rustSteel');
    const hazard = rig.g('hazard');
    const R = o.radius;
    // ice-breaker collar: a flared concrete ring at the waterline with a cutwater nose upstream
    conc.cyl(F.m(0, -0.9, 0), R * 1.36, R * 1.2, 1.9, seg, 'both');
    dark.cyl(F.m(0, 0.98, 0), R * 1.2, R * 1.12, 0.25, seg, 'none');
    conc.prism(F.m(0, -0.9, R * 1.0, 1, 1, 1, 0), [-R * 0.62, 0, R * 0.62, 0, 0, 0], 1.0);
    conc.prism(F.m(0, -0.9, R * 1.0 + 0.5, 1, 1, 1, Math.PI / 2), [-R * 0.5, 0, 0, 2.9, R * 0.5, 0], 1.0);
    // the shaft above the chevrons: pour rings, rust weeping off them, a lit inspection gallery under the head and its ladder
    const H = o.height ?? 14;
    const rAt = (y: number): number => R - R * 0.08 * Math.min(1, Math.max(0, (y - 1.1) / Math.max(1, H - 1.5)));
    const galY = H - 3.1;
    for (const y of [H * 0.52, H - 1.35]) dark.cyl(F.m(0, y, 0), rAt(y) * 1.03, rAt(y) * 1.03, 0.22, 12, 'none');
    rust.cyl(F.m(0, galY, 0), R * 1.13, R * 1.13, 0.22, 12, 'both');
    for (let k = 0; k < 12; k++) {
      const a0 = (k / 12) * Math.PI * 2;
      const a1 = ((k + 1) / 12) * Math.PI * 2;
      const q = R * 1.12;
      L.yellow.panel(F, [Math.sin(a0) * q, galY + 0.2, Math.cos(a0) * q], [Math.sin(a1) * q, galY + 0.2, Math.cos(a1) * q],
        [Math.sin(a1) * q, galY + 1.25, Math.cos(a1) * q], [Math.sin(a0) * q, galY + 1.25, Math.cos(a0) * q], 2, 1, { mode: 1, member: 0.09 });
    }
    for (const a of [0.55, -0.55, Math.PI]) rig.e('#ffb23a', 3.2).box(F.m(Math.sin(a) * rAt(galY) * 1.02, galY - 0.45, Math.cos(a) * rAt(galY) * 1.02, 0.9, 0.3, 0.16, a));
    for (const a of [0.2, -1.2, 2.1]) {
      const len = 2.2 + rnd() * 2.6;
      rust.box(F.m(Math.sin(a) * rAt(galY - len / 2) * 1.0, galY - len / 2, Math.cos(a) * rAt(galY - len / 2) * 1.0, 0.35 + rnd() * 0.5, len, 0.06, a));
    }
    {
      const a = 2.7;
      const q = R * 1.06;
      const t = 0.42 / q;
      L.rust.panel(F, [Math.sin(a - t) * q, 4.2, Math.cos(a - t) * q], [Math.sin(a + t) * q, 4.2, Math.cos(a + t) * q],
        [Math.sin(a + t) * q, galY, Math.cos(a + t) * q], [Math.sin(a - t) * q, galY, Math.cos(a - t) * q], 1, 9, { mode: 1, member: 0.1 });
    }
    // trash rack: an arc of vertical bars between a bottom beam and a top beam, standing off the pylon
    const rr = R + 2.4;
    const a0 = -1.05;
    const a1 = 1.05;
    const nP = 6;
    const yb = 0.2;
    const yt = 4.6;
    for (let i = 0; i < nP; i++) {
      const ta = a0 + ((a1 - a0) * i) / nP;
      const tb = a0 + ((a1 - a0) * (i + 1)) / nP;
      const ax = Math.sin(ta) * rr;
      const az = Math.cos(ta) * rr;
      const bx = Math.sin(tb) * rr;
      const bz = Math.cos(tb) * rr;
      const len = Math.hypot(bx - ax, bz - az);
      L.rust.panel(F, [ax, yb, az], [bx, yb, bz], [bx, yt, bz], [ax, yt, az], Math.max(6, Math.round(len / 0.32)), 2, { mode: 3, member: 0.06, lo: 0.7, hi: 1.0 });
      rust.box(F.m((ax + bx) / 2, yb - 0.1, (az + bz) / 2, len + 0.1, 0.4, 0.5, -Math.atan2(bz - az, bx - ax)));
      conc.box(F.m((ax + bx) / 2, yt + 0.15, (az + bz) / 2, len + 0.1, 0.55, 0.7, -Math.atan2(bz - az, bx - ax)));
    }
    for (const ta of [a0, a1]) conc.box(F.m(Math.sin(ta) * rr, 2.7, Math.cos(ta) * rr, 0.8, 5.6, 0.8, -ta));
    // struts tying the rack to the pylon shaft
    for (const ta of [a0 * 0.6, 0, a1 * 0.6]) bar(rust, F.base, Math.sin(ta) * rr, yt, Math.cos(ta) * rr, Math.sin(ta) * R * 0.9, yt + 0.5, Math.cos(ta) * R * 0.9, 0.3);
    // rusted warning markers: leaning posts with hazard diamonds and a red/white band
    for (let k = 0; k < 3; k++) {
      const a = Math.PI * (0.62 + k * 0.38) * (k % 2 ? 1 : -1) + (rnd() - 0.5) * 0.3;
      const mx = Math.sin(a) * (R + 3.6);
      const mz = Math.cos(a) * (R + 3.6);
      const lean = (rnd() - 0.5) * 0.18;
      tube(rust, F.base, mx, -0.5, mz, mx + lean * 7, 6.4, mz, 0.16, 0.1, 4, 'none');
      hazard.prism(F.m(mx + lean * 7, 5.6, mz, 1, 1, 1, -a + (rnd() - 0.5) * 0.5), [-0.7, 0, 0, 0.8, 0.7, 0, 0, -0.8], 0.08);
      dark.box(F.m(mx + lean * 4, 3.1, mz, 0.2, 0.5, 0.2));
    }
  });
  return count;
}

/** Mooring lines, fender stacks and cleats around the twin barge ramps. */
export function buildBargeDressing(ctx: BuildContext, rig: Rig): number {
  let count = 0;
  const p0 = new THREE.Vector3();
  ctx.layout.ramps.forEach((def, i) => {
    if (def.kind !== 'barge' || def.branch !== 0) return;
    count++;
    const rnd = ctx.rng(`reservoir:bargeRamp:${i}`);
    const pose = createRampPose(def, ctx.spline);
    rig.at(pose.x, pose.z);
    const steel = rig.g('rustSteel');
    const rubber = rig.g('rubber', false);
    const dark = rig.g('carbon', false);
    const timber = rig.g('timber');
    const F = new LFrame(pose.x, pose.y, pose.z, Math.atan2(-pose.fx, -pose.fz));
    const outward = Math.sign(def.u) || 1; // the side facing the bank
    const hw = def.width / 2 + 0.7;
    // fender stacks (old tyres) chained along the outer hull, hanging just above the water line
    for (let d = -def.length / 2 + 2.5; d < def.length / 2 - 1; d += 4.2) {
      rubber.box(F.m(outward * (hw + 0.55), 0.9, d, 0.55, 1.2, 1.0, 0, 0, outward * 0.05));
      rubber.box(F.m(outward * (hw + 0.5), 0.2, d + 0.2, 0.7, 0.4, 1.1, 0, 0, 0));
      dark.box(F.m(outward * (hw + 0.2), 2.1, d, 0.06, 0.9, 0.06));
    }
    // mooring bitts with cables running out toward the bank, sagging into the water
    for (const d of [-def.length * 0.4, def.length * 0.05]) {
      steel.cyl(F.m(outward * (hw - 0.4), 0.2, d), 0.3, 0.3, 0.6, 7, 'top');
      steel.box(F.m(outward * (hw - 0.4), 0.8, d, 0.9, 0.12, 0.3));
      const f1 = ctx.frame(0, def.s + d * 0.9, def.u + outward * 24, 0);
      F.point(outward * (hw - 0.4), 0.9, d, p0);
      let px = p0.x;
      let py = p0.y;
      let pz = p0.z;
      for (let k = 1; k <= 4; k++) {
        const t = k / 4;
        const x = p0.x + (f1.x - p0.x) * t;
        const z = p0.z + (f1.z - p0.z) * t;
        const y = p0.y + (f1.y + 0.3 - p0.y) * t - 0.7 * 4 * t * (1 - t);
        tube(steel, IDENT, px, py, pz, x, y, z, 0.07, 0.07, 3, 'none');
        px = x; py = y; pz = z;
      }
    }
    // driftwood planks lashed alongside and a rusted rigging mast stub at the stern
    for (let k = 0; k < 3; k++) {
      timber.box(F.m(outward * (hw + 1.6 + rnd() * 0.6), 0.1, -def.length * 0.3 + rnd() * def.length * 0.5, 0.3, 0.1, 2.6 + rnd() * 2, rnd() * 0.3));
    }
    tube(steel, F.base, outward * (hw - 0.2), 1.2, def.length * 0.42, outward * (hw - 0.2), 6.2, def.length * 0.42, 0.18, 0.12, 4, 'none');
    bar(dark, F.base, outward * (hw - 0.2), 6.0, def.length * 0.42, 0, 1.5, def.length * 0.5, 0.06);
  });
  return count;
}

const IDENT = new THREE.Matrix4();
