/**
 * The four OVERFLOW GATE bays of the mega-spillway: concrete gate piers on the plateau beside the chute, steel radial
 * (tainter) gates with trunnion arms, hoist decks with winch houses and cables, ogee spill aprons with animated
 * white water, and four heavy waterfall sheets (outer foamy sheet + inner aerated sheet, 30-70 m tall) pouring down the
 * chute walls into the flume, each with a boiling mist column, a registered mist volume and an audio source.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { LFrame } from '../dynamic/propGeo';
import { aimSpot } from '../kit/types'; // sector:lights
import { EMI, PLATEAU, loft, numerals, post, strut as lstrut, type Sw } from './spillwayKit';

interface GateDef { side: 1 | -1; s: number; width: number; label: string }

export const GATES: readonly GateDef[] = [
  { side: -1, s: 1472, width: 20, label: '1' },
  { side: -1, s: 1594, width: 17, label: '2' },
  { side: 1, s: 1506, width: 20, label: '3' },
  { side: 1, s: 1634, width: 17, label: '4' },
];

export function buildGates(sw: Sw): void {
  const { ctx, prof } = sw;
  const tmp = new THREE.Vector3();

  for (const g of GATES) {
    const hw = prof.hw(g.s);
    // find the rim of the plateau where the terrain wall tops out
    let rimD = 8;
    for (let d = 1; d < 40; d += 0.5) {
      prof.p(g.s, g.side * (hw + d), 0, tmp);
      if (ctx.ground.heightAt(tmp.x, tmp.z) >= PLATEAU - 2.0) { rimD = d; break; }
    }
    prof.p(g.s, g.side * (hw + rimD), 0, tmp);
    const lipX = tmp.x;
    const lipZ = tmp.z;
    const lipY = Math.max(ctx.ground.heightAt(lipX, lipZ), PLATEAU - 1.0);
    const waterY = prof.water(g.s);
    const yaw = -g.side * (Math.PI / 2);
    const F = new LFrame(lipX, lipY, lipZ, yaw);
    sw.gaps.push({ side: g.side, s0: g.s - g.width / 2 - 6, s1: g.s + g.width / 2 + 6 });
    buildBay(sw, g, F, lipX, lipZ);
    buildFall(sw, g, rimD, lipX, lipY, lipZ, waterY);
  }
}

function buildBay(sw: Sw, g: GateDef, F: LFrame, lx: number, lz: number): void {
  const { ctx } = sw;
  const W = g.width;
  const conc = (): GeoBuilder => ctx.kit.surface('concrete', lx, lz);
  const dark = (): GeoBuilder => ctx.kit.surface('darkConcrete', lx, lz);
  const steel = (): GeoBuilder => ctx.kit.surface('paintedSteel', lx, lz);
  const rust = (): GeoBuilder => ctx.kit.surface('rustSteel', lx, lz);
  const hazard = (): GeoBuilder => ctx.kit.surface('hazard', lx, lz, false);
  const carbon = (): GeoBuilder => ctx.kit.surface('carbon', lx, lz, false);
  const p = new THREE.Vector3();
  const segs = Math.max(8, Math.round(14 * ctx.q.detail));
  const pw = 4.6; // pier width
  const px = W / 2 + pw / 2;
  const pierLen = 38;

  // spill apron: dark wet floor with an ogee lip, inlet flare toward the reservoir
  const floor = dark();
  loft(floor, 5, 2, (i, j, o) => {
    const z = [-2.4, 0, 8, 16, 38][i]!;
    const y = [-1.4, 0, 0.4, 1.0, 1.0][i]!;
    const x = (j === 0 ? -1 : 1) * (W / 2 + 0.3);
    F.point(x, y, z, p);
    o[0] = p.x; o[1] = p.y; o[2] = p.z;
  }, { flip: true });
  // piers: tapered blocks with a rounded upstream nose, cornice and hazard chevron bands
  for (const sgn of [-1, 1]) {
    const x0 = sgn * px;
    // plan polygon (x across, z along) extruded to y: use boxes + a cylinder nose for flat/solid read
    conc().box(F.m(x0, 6.2, 19 - 1.2, pw, 14.4, pierLen - 4.4));
    conc().cyl(F.m(x0, -1.2, 19 - 1.2 + (pierLen - 4.4) / 2), pw / 2, pw / 2, 14.4, Math.max(8, segs), 'both');
    dark().box(F.m(x0, 13.8, 18, pw + 0.9, 0.8, pierLen - 2));
    conc().box(F.m(x0, 14.6, 18, pw + 0.4, 0.7, pierLen - 3));
    // hazard chevrons on the lip face of the pier
    for (let k = 0; k < 3; k++) hazard().box(F.m(x0, 2.0 + k * 1.7, 0.92, pw * 0.8, 0.5, 0.12, 0, 0, sgn * 0.5));
    // pier gallery slot and lamp
    carbon().box(F.m(x0 + -sgn * (pw / 2 + 0.02), 9, 6, 0.1, 3.2, 3.2));
  }
  // huge hazard-striped bay number on the right pier (faces the chute)
  {
    const o0 = F.point(0, 0, 0, new THREE.Vector3());
    const ox = F.point(1, 0, 0, new THREE.Vector3());
    const oz = F.point(0, 0, -1, new THREE.Vector3());
    let dx = ox.x - o0.x; let dz = ox.z - o0.z;
    if (-dz * (oz.x - o0.x) + dx * (oz.z - o0.z) < 0) { dx = -dx; dz = -dz; }
    const hh = 5.2;
    const c = F.point(px, 9.0, 0.93, new THREE.Vector3());
    const wd = hh * 0.55;
    numerals({ hazard: hazard(), plate: carbon() }, g.label, c.x - dx * wd / 2, c.y, c.z - dz * wd / 2, dx, dz, hh, 0.3);
  }
  // service bridge over the gate with hoist house
  conc().box(F.m(0, 14.0, 12, W + pw * 2, 1.0, 7.5));
  for (const sgn of [-1, 1]) {
    steel().box(F.m(0, 15.4, 12 + sgn * 3.6, W + pw * 2 - 0.4, 0.09, 0.09));
    steel().box(F.m(0, 14.9, 12 + sgn * 3.6, W + pw * 2 - 0.4, 0.07, 0.07));
    for (let k = 0; k <= 8; k++) {
      F.point(-(W + pw * 2) / 2 + 0.2 + (k / 8) * (W + pw * 2 - 0.4), 14.5, 12 + sgn * 3.6, p);
      post(steel(), p.x, p.y, p.z, p.y + 1.0, 0.1);
    }
  }
  steel().box(F.m(0, 17.2, 12.5, W * 0.7, 3.2, 4.2));
  dark().box(F.m(0, 19.0, 12.5, W * 0.7 + 0.6, 0.4, 4.8));
  for (const sgn of [-1, 1]) steel().cyl(F.m(sgn * W * 0.28, 15.5, 12.5, 1, 1, 1, 0, 0, Math.PI / 2), 0.9, 0.9, 1.0, 10, 'both');
  ctx.kit.emissive(EMI.amber[0], EMI.amber[1], lx, lz).box(F.m(0, 17.2, 10.2, W * 0.6, 0.5, 0.08));
  ctx.kit.emissive(EMI.red[0], EMI.red[1], lx, lz).sphere(F.m(-W / 2 - pw / 2, 15.7, 3, 0.45, 0.45, 0.45), 8, 6);
  ctx.kit.emissive(EMI.red[0], EMI.red[1], lx, lz).sphere(F.m(W / 2 + pw / 2, 15.7, 3, 0.45, 0.45, 0.45), 8, 6);

  // radial (tainter) gate: skin plate lofted over a circular arc, two trunnion arms, pins and hoist cables
  const zc = 6;
  const yc = 9;
  const Rr = 12;
  const a1 = -0.7298; // -41.8 deg
  const a2 = 0.4363; // +25 deg
  const nA = Math.max(5, Math.round(8 * ctx.q.detail));
  const skinPt = (k: number, x: number, o: number[]): void => {
    const a = a1 + ((a2 - a1) * k) / nA;
    F.point(x, yc + Rr * Math.sin(a) + 0.6, zc + Rr * Math.cos(a), p);
    o[0] = p.x; o[1] = p.y; o[2] = p.z;
  };
  loft(rust(), nA + 1, 2, (i, j, o) => skinPt(i, (j === 0 ? -1 : 1) * (W / 2 - 0.1), o), { flip: false });
  // skin stiffening ribs and hazard band along the bottom edge
  const nRib = ctx.q.density >= 0.7 ? 5 : 3;
  for (let k = 0; k <= nRib; k++) {
    const x = -W / 2 + 0.8 + (k / nRib) * (W - 1.6);
    const o0 = [0, 0, 0]; const o1 = [0, 0, 0];
    skinPt(0, x, o0); skinPt(nA, x, o1);
    lstrut(steel(), o0[0]!, o0[1]!, o0[2]!, o1[0]!, o1[1]!, o1[2]!, 0.3);
  }
  const o0 = [0, 0, 0]; const o1 = [0, 0, 0];
  skinPt(0, 0, o0); skinPt(1, 0, o1);
  hazard().box(F.m(0, yc + Rr * Math.sin(a1 + 0.14) + 0.6, zc + Rr * Math.cos(a1 + 0.14) + 0.05, W - 0.3, 1.0, 0.1, 0, 0, 0));
  for (const sgn of [-1, 1]) {
    const ax = sgn * (W / 2 + 0.2);
    // trunnion pin and arms (triangulated steel frame)
    steel().cyl(F.m(ax, yc, zc, 1, 1, 1, 0, 0, Math.PI / 2), 0.55, 0.55, 1.0, 10, 'both');
    for (const a of [a1, a2]) {
      const tp = [0, 0, 0];
      F.point(ax, yc + Rr * Math.sin(a) + 0.6, zc + Rr * Math.cos(a), p);
      tp[0] = p.x; tp[1] = p.y; tp[2] = p.z;
      const pin = F.point(ax, yc, zc, new THREE.Vector3());
      lstrut(steel(), pin.x, pin.y, pin.z, tp[0]!, tp[1]!, tp[2]!, 0.42);
    }
    const mid = F.point(ax, yc + Rr * Math.sin((a1 + a2) / 2) + 0.6, zc + Rr * Math.cos((a1 + a2) / 2), new THREE.Vector3());
    const pin = F.point(ax, yc, zc, new THREE.Vector3());
    lstrut(steel(), pin.x, pin.y, pin.z, mid.x, mid.y, mid.z, 0.3);
    // hoist cable from the upper skin edge up to the winch
    const top = F.point(sgn * (W * 0.3), yc + Rr * Math.sin(a2) + 0.6, zc + Rr * Math.cos(a2), new THREE.Vector3());
    const drum = F.point(sgn * (W * 0.3), 15.6, 12.2, new THREE.Vector3());
    lstrut(steel(), top.x, top.y, top.z, drum.x, drum.y, drum.z, 0.14);
  }
}

function buildFall(sw: Sw, g: GateDef, rimD: number, lipX: number, lipY: number, lipZ: number, waterY: number): void {
  const { ctx, prof } = sw;
  const fall = lipY - waterY - 0.6;
  const baseD = 0.55;
  // unit horizontal direction from the lip toward the channel centre line
  const toX = prof.x(g.s) - lipX;
  const toZ = 0;
  const l = Math.hypot(toX, toZ) || 1;
  const nx = toX / l;
  const nz = toZ / l;
  const run = Math.max(0, rimD - baseD);
  const tilt = Math.atan2(run, fall);
  const length = Math.hypot(run, fall);
  const yawMesh = Math.atan2(nx, nz);
  const W = g.width;

  const mk = (width: number, flow: number, foam: number, opacity: number, shift: number, tint: string): THREE.Mesh => {
    const m = ctx.fx.waterfall({ width, height: length, steps: 1, flow, foam, opacity, tint });
    m.position.set(lipX + nx * (0.5 + shift), lipY + 0.2, lipZ + nz * (0.5 + shift));
    m.rotation.order = 'YXZ';
    m.rotation.y = yawMesh;
    m.rotation.x = -tilt;
    sw.owned.object(m, ctx.root);
    return m;
  };
  mk(W - 0.6, 1.35, 0.85, 0.88, 0, '#dff3ff');
  mk(W - 3.5, 1.9, 1.0, 0.55, 0.45, '#ffffff');
  mk(Math.max(4, W * 0.4), 0.9, 0.9, 0.5, 0.9, '#cfe8f5');

  // boiling base: foam collar on the chute water, a mist column and the big VFX volume
  const bx = lipX + nx * (rimD - baseD + 0.6 + 1.4);
  const bz = lipZ;
  const bandHalf = W / 2 + 1.5;
  for (let band = 0; band < 1; band++) {
    const n = 12;
    const pts = new Float32Array((n + 1) * 3);
    const sd = new Float32Array((n + 1) * 3);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      pts[k * 3] = lipX + nx * (rimD - baseD + 0.9 + band * 1.2);
      pts[k * 3 + 1] = waterY + 0.18 + band * 0.02;
      pts[k * 3 + 2] = bz + (t - 0.5) * 2 * bandHalf * (g.side > 0 ? 1 : 1);
      sd[k * 3] = nx * (band === 0 ? 1.7 : 1.0);
      sd[k * 3 + 1] = 0;
      sd[k * 3 + 2] = 0;
    }
    sw.foam.add(pts, sd, 0.25);
  }
  const mistH = Math.min(30, 8 + fall * 0.3);
  const m = ctx.fx.mist({ radius: 6.5 + W * 0.28, height: mistH, density: 0.5 });
  m.position.set(bx - nx * 1.5, waterY, bz);
  sw.owned.object(m, ctx.root);
  ctx.mist.push({ x: bx, y: waterY, z: bz, radius: 14 + fall * 0.25, height: Math.min(46, 12 + fall * 0.6), density: 0.85 });
  ctx.waterfalls.push({ x: lipX, y: waterY + fall / 2, z: lipZ, radius: Math.min(120, 2.8 * fall + 30), kind: 'waterfall' });
  // roar light: a soft cold spotlight washing the sheet (shared pool picks the nearest)
  // sector:lights: a SpotLight washing down the sheet toward the boiling base (its beam crosses the spray)
  ctx.lights.add({
    x: lipX + nx * 3, y: lipY - 4, z: lipZ, color: '#bfe4ff', intensity: 900, distance: 60,
    spot: aimSpot(lipX + nx * 3, lipY - 4, lipZ, bx, waterY + 2, bz, 0.6, 0.5), volumetric: 0.8,
  });
}
