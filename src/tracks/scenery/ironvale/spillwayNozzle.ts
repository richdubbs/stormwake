/**
 * The CLIFFSIDE PRESSURE NOZZLE where the penstock shortcut leaves the gorge wall (N-leg, just past the canyon hairpin):
 * patches the cliff and plateau that the generic terrain pass omits around the pipe mouth, then builds the exposed riveted
 * pipe section, a concrete portal collar with thrust blocks, the belled conical steel nozzle housing with an emissive
 * blue emergency lip, catwalk and gangway, floodlights, chevrons and the gushing spray (fx.mist columns + a mist volume).
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { aimSpot } from '../kit/types'; // sector:lights
import { LFrame } from '../dynamic/propGeo';
import { EMI, lerp, loft, post, smooth, strut, type Sw } from './spillwayKit';
import { landPatch } from './spillwayFill';
import { pipeSkin } from './spillwayPipe';

export function buildNozzle(sw: Sw): void {
  const { ctx } = sw;
  const ti = ctx.terrain.tunnels.findIndex((t) => t.def.kind === 'penstock');
  if (ti < 0) return;
  const shell = ctx.terrain.tunnels[ti]!;
  const L = shell.def.s1;
  const f = ctx.frame(1, L, 0, 0);
  const hwMain = ctx.frame(0, 3200, 0, 0);
  const waterY = hwMain.y;

  // ---- 1. the cliff and plateau around the mouth -------------------------------------------------------------------------------------------
  const za = 718;
  const zb = 798;
  const profile = (z: number, x: number): number => ctx.ground.heightAt(x, z);
  const cliff = (x: number, z: number): number => {
    const t = smooth(0, 1, (z - za) / (zb - za));
    const ha = profile(za, x);
    const hb = profile(zb, x);
    const a = ha > -900 ? ha : hb;
    const b = hb > -900 ? hb : ha;
    const taper = Math.sin(Math.PI * Math.min(1, Math.max(0, (z - za) / (zb - za))));
    const crag = (fbm3(x * 0.09, 2.3, z * 0.11, 3) - 0.5) * 5.5 * taper;
    return lerp(a, b, t) + crag;
  };
  landPatch(sw, -206, -98, za, zb, 4, 0.4, { height: cliff, waterY, kind: 'rock' });
  // darker concrete skirt along the foot of the cliff (wet, stained) in front of the patch
  const footX = -196.4;
  loft(ctx.kit.surface('darkConcrete', footX, 757), 2, 2, (i, j, o) => {
    o[0] = footX + (j === 0 ? 0 : 0.6); o[1] = waterY - 1.0 + (j === 0 ? 0 : 9); o[2] = i === 0 ? za + 4 : zb - 4;
  }, { flip: false });

  // ---- 2. exposed riveted pipe section -----------------------------------------------------------------------------------------------------
  pipeSkin(sw, { s0: L - 48, s1: L, step: 4, flangeEvery: 3, gaugeEvery: 5, underside: false, endFlange: 'none' });

  // ---- 3. portal collar, thrust blocks, nozzle cone, lip, catwalk -------------------------------------------------------------------------
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  const N = Math.max(14, Math.round(22 * ctx.q.detail));
  const outl = new Float32Array((N + 1) * 3);
  shell.outline(L, N, outl);
  // local cross-section (x right, y above the frame origin)
  const q = new Float32Array((N + 3) * 2);
  const rx = f.rx;
  const rz = f.rz;
  const feet = -3.2;
  q[0] = (outl[0]! - f.x) * rx + (outl[2]! - f.z) * rz; q[1] = feet;
  for (let i = 0; i <= N; i++) {
    q[(i + 1) * 2] = (outl[i * 3]! - f.x) * rx + (outl[i * 3 + 2]! - f.z) * rz;
    q[(i + 1) * 2 + 1] = outl[i * 3 + 1]! - f.y;
  }
  q[(N + 2) * 2] = (outl[N * 3]! - f.x) * rx + (outl[N * 3 + 2]! - f.z) * rz; q[(N + 2) * 2 + 1] = feet;
  const cols = N + 3;
  const cy = 3.2;
  const pt = (c: number, scale: number, off: number, lz: number, out: THREE.Vector3): THREE.Vector3 => {
    const x = q[c * 2]!;
    const y = q[c * 2 + 1]!;
    let dx = x;
    let dy = y - cy;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    return F.point(x * scale + dx * off, cy + (y - cy) * scale + dy * off, lz, out);
  };
  const tmpV = new THREE.Vector3();
  const mx = f.x;
  const mz = f.z;
  const steel = (): GeoBuilder => ctx.kit.surface('paintedSteel', mx, mz);
  const rust = (): GeoBuilder => ctx.kit.surface('rustSteel', mx, mz);
  const conc = (): GeoBuilder => ctx.kit.surface('concrete', mx, mz);
  const darkC = (): GeoBuilder => ctx.kit.surface('darkConcrete', mx, mz);
  const hazard = (): GeoBuilder => ctx.kit.surface('hazard', mx, mz, false);
  const carbonB = (): GeoBuilder => ctx.kit.surface('carbon', mx, mz, false);
  const blue = (): GeoBuilder => ctx.kit.emissive(EMI.blue[0], EMI.blue[1], mx, mz);
  const flood = (): GeoBuilder => ctx.kit.emissive(EMI.flood[0], EMI.flood[1], mx, mz);

  // belled steel nozzle cone: 5 rings forward, flaring toward the lip
  const lz = [0, -3.2, -6.4, -9.6, -12.6];
  const sc = [1.0, 1.0, 1.03, 1.08, 1.16];
  loft(steel(), lz.length, cols, (i, j, o) => { pt(j, sc[i]!, 0.9, lz[i]!, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
  // underside of the cone
  loft(darkC(), lz.length, 2, (i, j, o) => { pt(j === 0 ? 0 : cols - 1, sc[i]!, 0.9, lz[i]!, tmpV); o[0] = tmpV.x; o[1] = tmpV.y - 0.1; o[2] = tmpV.z; }, {});
  // flange rings on the cone and the portal ring
  for (let r = 1; r < lz.length; r += 1) {
    const l0 = lz[r]! + 0.5;
    const l1 = lz[r]! - 0.5;
    loft(rust(), 2, cols, (i, j, o) => { pt(j, sc[r]!, 1.5, i === 0 ? l0 : l1, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
    loft(rust(), 2, cols, (i, j, o) => { pt(j, sc[r]!, i === 0 ? 0.9 : 1.5, l0, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, {});
    loft(rust(), 2, cols, (i, j, o) => { pt(j, sc[r]!, i === 0 ? 1.5 : 0.9, l1, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, {});
  }
  // lip: thick bolted ring with a blue emergency-strip face and two chasing blue lines along the cone
  const lipZ = lz[lz.length - 1]! - 0.25;
  loft(steel(), 2, cols, (i, j, o) => { pt(j, 1.16, i === 0 ? 0.9 : 2.4, lipZ, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
  loft(blue(), 2, cols, (i, j, o) => { pt(j, 1.16, i === 0 ? 1.25 : 2.05, lipZ - 0.02, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
  for (const c of [Math.round(N * 0.3) + 1, Math.round(N * 0.5) + 1, Math.round(N * 0.7) + 1]) {
    loft(blue(), lz.length, 2, (i, j, o) => { pt(c + (j === 0 ? -1 : 1), sc[i]!, 0.97, lz[i]!, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
  }
  // bolt heads on the lip face
  for (let j = 2; j < cols - 2; j += 2) {
    pt(j, 1.16, 2.3, lipZ - 0.1, tmpV);
    steel().boxAt(tmpV.x, tmpV.y, tmpV.z, 0.4, 0.4, 0.4);
  }
  // concrete portal collar around the pipe at the cliff face (flat face + skin), with chevron bands
  loft(conc(), 2, cols, (i, j, o) => { pt(j, 1.0, i === 0 ? 0.9 : 6.5, 0.0, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, { flip: true });
  loft(conc(), 3, cols, (i, j, o) => { pt(j, 1.0, 6.5, [0, 4, 9][i]!, tmpV); o[0] = tmpV.x; o[1] = tmpV.y; o[2] = tmpV.z; }, {});
  for (let j = 3; j < cols - 3; j += 3) {
    pt(j, 1.0, 6.51, 0.0, tmpV);
    hazard().boxAt(tmpV.x, tmpV.y, tmpV.z, 1.8, 0.9, 0.5, f.yaw + (j % 2 ? 0.6 : -0.6));
  }
  // heavy thrust blocks flanking the portal
  // (same 11 x 16 m plan as the plain blocks they replace): a wet footing, a poured shaft with buttress fins and lift
  // lines, a stepped head with a rail, a lit service door, floodlamps and a rust-bled anchor plate for the pipe ties
  for (const sgn of [-1, 1]) {
    const cx = sgn * 24;
    rust().box(F.m(cx, -4, 6, 11, 12, 16)); // sheet-piled footing: -10 .. 2
    for (let k = -2; k <= 2; k++) darkC().box(F.m(cx + k * 2.2, -3.6, -2.15, 0.6, 11, 0.3));
    conc().box(F.m(cx, 8.6, 6, 10.0, 13.4, 15.0)); // shaft: 1.9 .. 15.3
    rust().box(F.m(cx, 2.2, 6, 11.2, 0.7, 16.2));
    for (const y of [6.6, 11.2]) darkC().box(F.m(cx, y, 6, 10.2, 0.22, 15.2));
    // buttress fins on the face toward the flume mouth, the face toward the water ahead and the outer flank
    for (const fx of [-4.4, 0, 4.4]) conc().box(F.m(cx + fx, 8.2, -1.7, 1.0, 12.6, 0.55));
    for (const fz of [1.2, 6, 10.8]) {
      conc().box(F.m(cx - 5.25, 8.2, fz, 0.55, 12.6, 1.1));
      conc().box(F.m(cx + 5.25, 8.2, fz, 0.55, 12.6, 1.1));
    }
    conc().box(F.m(cx, 16.0, 6, 11.6, 1.4, 16.6));
    darkC().box(F.m(cx, 16.85, 6, 12.4, 0.35, 17.4));
    hazard().box(F.m(cx, 15.35, -2.25, 11.4, 0.55, 0.2));
    for (const rz2 of [-2.5, 14.5]) {
      steel().box(F.m(cx, 18.2, rz2, 12.2, 0.12, 0.12));
      for (let k = 0; k <= 6; k++) steel().box(F.m(cx - 6 + k * 2, 17.6, rz2, 0.12, 1.2, 0.12));
    }
    for (const rx2 of [-6.05, 6.05]) steel().box(F.m(cx + rx2, 18.2, 6, 0.12, 0.12, 17.1));
    // lit door and window slots on the face toward oncoming water
    flood().box(F.m(cx + 2.2, 13.6, -2.02, 1.8, 0.5, 0.1));
    for (const wy of [4.4, 9.0]) {
      carbonB().box(F.m(cx - 2.2, wy, -1.99, 2.6, 1.7, 0.12));
      ctx.kit.emissive(EMI.amber[0], EMI.amber[1], mx, mz).box(F.m(cx - 2.2, wy, -2.07, 1.9, 0.9, 0.08));
    }
    rust().box(F.m(cx - sgn * 5.35, 9.4, 3.4, 0.4, 4.2, 4.0));
    for (const len of [[1.1, 5.2], [3.4, 3.6], [-3.6, 4.4]] as const) rust().box(F.m(cx + len[0], 15.2 - len[1] / 2, -1.86, 0.5, len[1], 0.08));
    flood().box(F.m(cx - sgn * 5.2, 17.4, -2.4, 0.9, 0.5, 0.7));
    // tie rods from the anchor plate to the nozzle's collar
    const a = F.point(cx - sgn * 5.5, 10.8, 2.4, new THREE.Vector3());
    const b = F.point(sgn * 12.5, 12.5, -5.5, new THREE.Vector3());
    const c = F.point(cx - sgn * 5.5, 8.0, 4.4, new THREE.Vector3());
    const d = F.point(sgn * 13.5, 7.0, -6.0, new THREE.Vector3());
    strut(steel(), a.x, a.y, a.z, b.x, b.y, b.z, 0.5);
    strut(steel(), c.x, c.y, c.z, d.x, d.y, d.z, 0.5);
  }

  // catwalk over the cone: grated platform, rails, ladder and a gangway to the cliff
  const yCat = 18.9;
  steel().box(F.m(0, yCat, -6.0, 5.2, 0.25, 13));
  for (const sgn of [-1, 1]) {
    strut(steel(), ...(F.point(sgn * 2.5, yCat + 1.15, 0.4, new THREE.Vector3()).toArray() as [number, number, number]),
      ...(F.point(sgn * 2.5, yCat + 1.15, -12.4, new THREE.Vector3()).toArray() as [number, number, number]), 0.09);
    for (let k = 0; k <= 6; k++) {
      const p = F.point(sgn * 2.5, yCat + 0.1, 0.4 - k * 2.13, new THREE.Vector3());
      post(steel(), p.x, p.y, p.z, p.y + 1.15, 0.1);
    }
  }
  for (let k = 0; k < 8; k++) {
    const p = F.point(0, yCat - 0.1 - k * 1.0, -4.0, new THREE.Vector3());
    steel().boxAt(p.x, p.y - 2.0, p.z, 0.04, 0.04, 0.04);
  }
  // lamp posts on the catwalk with emissive heads, plus registered lights
  for (const sgn of [-1, 1]) {
    const p = F.point(sgn * 2.5, yCat, -11.5, new THREE.Vector3());
    steel().cylAt(p.x, p.y, p.z, 0.12, 0.1, 3.4, 6, 'none');
    const h = F.point(sgn * 2.5, yCat + 3.5, -11.5, new THREE.Vector3());
    flood().boxAt(h.x, h.y, h.z, 0.9, 0.18, 0.7, f.yaw);
  }
  const lp = F.point(0, yCat + 6, -9.0, new THREE.Vector3());
  const aimP = F.point(0, waterY - f.y, -22, new THREE.Vector3()); // sector:lights: where the jet lands
  ctx.lights.add({
    x: lp.x, y: lp.y, z: lp.z, color: '#fff0d0', intensity: 2200, distance: 90,
    spot: aimSpot(lp.x, lp.y, lp.z, aimP.x, aimP.y, aimP.z, 0.5, 0.45), volumetric: 1, // sector:lights
  });
  const bp = F.point(0, 4, -14.5, new THREE.Vector3());
  ctx.lights.add({ x: bp.x, y: bp.y, z: bp.z, color: '#35b8ff', intensity: 1100, distance: 60, volumetric: 0.6, pulse: (t) => 0.8 + 0.2 * Math.sin(t * 3.1) }); // sector:lights

  // ---- 4. the gushing spray plume: fx.mist columns, a big mist volume and an audio source ------------------------------------------------------------
  const spray: Array<[number, number, number, number]> = [[0, -17, 11, 22], [-6, -24, 14, 28], [6, -26, 13, 24]];
  for (const [lx, lzz, r, h] of spray) {
    const p = F.point(lx, 0, lzz, new THREE.Vector3());
    const m = ctx.fx.mist({ radius: r * 0.7, height: h * 0.8, density: 0.3 });
    m.position.set(p.x, waterY + 2, p.z);
    sw.owned.object(m, ctx.root);
  }
  const mp = F.point(0, 0, -20, new THREE.Vector3());
  ctx.mist.push({ x: mp.x, y: waterY, z: mp.z, radius: 48, height: 34, density: 0.75 });
  ctx.mist.push({ x: f.x, y: f.y - 4, z: f.z, radius: 20, height: 18, density: 0.6 });
  ctx.waterfalls.push({ x: f.x, y: f.y, z: f.z, radius: 90, kind: 'waterfall' });
}
