/**
 * The four OVERFLOW GATE bays of the mega-spillway: concrete gate piers on the plateau beside the chute, steel radial
 * (tainter) gates with trunnion arms, hoist decks with winch houses and cables, ogee spill aprons with animated
 * white water, and four heavy waterfall sheets (outer foamy sheet + inner aerated sheet, 30-70 m tall) pouring down the
 * chute walls into the flume, each with a boiling mist column, a registered mist volume and an audio source.
 */
import * as THREE from 'three/webgpu';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import { LFrame } from '../dynamic/propGeo';
import { spillRows, type FallRow } from '../solaris/plungeWater';
import { aimSpot } from '../kit/types'; // sector:lights
import { EMI, PLATEAU, loft, numerals, post, strut as lstrut, type Sw } from './spillwayKit';
import { wallTop } from './spillwayChute';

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

/**
 * The way the water of one bay gets from the gate lip to the flume: down a concrete spill channel on the abutment to the top
 * of the chute wall, over a rounded weir sill, and then free in front of the wall between two wing fins. (A single parabola
 * from the plateau would run behind the wall lining for most of its height and only its foot would poke through it.)
 */
function buildFall(sw: Sw, g: GateDef, rimD: number, lipX: number, lipY: number, lipZ: number, waterY: number): void {
  const { ctx, prof } = sw;
  // unit horizontal direction from the lip toward the channel centre line
  const toX = prof.x(g.s) - lipX;
  const nx = Math.sign(toX) || 1;
  const nz = 0;
  const W = g.width;
  const chan = W * 0.78; // width of the spill channel
  const edgeD = 0.15; // the weir sill stands just outside the lining
  const top = wallTop(sw, g.s, g.side);
  const edgeX = lipX + nx * (rimD - edgeD);
  const edgeY = Math.min(lipY + 0.2, top + 0.7);
  const conc = (): GeoBuilder => ctx.kit.surface('concrete', edgeX, lipZ);
  const darkC = (): GeoBuilder => ctx.kit.surface('darkConcrete', edgeX, lipZ);
  const steel = (): GeoBuilder => ctx.kit.surface('paintedSteel', edgeX, lipZ);
  const hazard = (): GeoBuilder => ctx.kit.surface('hazard', edgeX, lipZ, false);

  // ---- spill channel: an ogee ramp from the gate lip down to the sill, never under the abutment terrain ----
  const n = ctx.q.density >= 0.7 ? 10 : 6;
  const ys = new Float32Array(n + 1);
  const xs = new Float32Array(n + 1);
  ys[n] = edgeY;
  xs[n] = edgeX;
  for (let i = n - 1; i >= 0; i--) {
    const t = i / n; // 0 at the gate lip, 1 at the sill
    const x = lipX + (edgeX - lipX) * t;
    const ogee = lipY + 0.2 + (edgeY - lipY - 0.2) * (0.35 * t + 0.65 * t * t);
    const ground = Math.max(ctx.ground.heightAt(x, lipZ - chan / 2), ctx.ground.heightAt(x, lipZ), ctx.ground.heightAt(x, lipZ + chan / 2));
    xs[i] = x;
    ys[i] = Math.max(ys[i + 1]!, ogee, Math.min(lipY + 0.2, ground > -900 ? ground + 0.45 : -999));
  }
  const flip = nx < 0;
  loft(darkC(), n + 1, 2, (i, j, o) => { o[0] = xs[i]!; o[1] = ys[i]!; o[2] = lipZ + (j === 0 ? -chan / 2 : chan / 2); }, { flip: !flip });
  for (const sgn of [-1, 1]) {
    const zi = lipZ + sgn * (chan / 2);
    const zo = lipZ + sgn * (chan / 2 + 1.1);
    // training wall of the channel: inner face, coping and outer skirt down into the abutment
    const prof3 = [[zi, 0], [zi, 1.5], [zo, 1.5], [zo, -2.6]] as const;
    for (let k = 0; k < 3; k++) {
      loft(k === 1 ? conc() : darkC(), n + 1, 2, (i, j, o) => {
        const v = prof3[k + j]!;
        o[0] = xs[i]!; o[1] = ys[i]! + v[1]; o[2] = v[0];
      }, { flip: (sgn > 0) !== flip });
    }
    // work lamps down the channel wall
    for (let i = 1; i <= n; i += 3) ctx.kit.emissive(EMI.amber[0], EMI.amber[1], edgeX, lipZ).boxAt(xs[i]!, ys[i]! + 1.7, (zi + zo) / 2, 0.45, 0.3, 0.45);
  }

  // water running down the channel
  const run: FallRow[] = [];
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n, i + 1);
    const dx = xs[b]! - xs[a]!;
    const dy = ys[b]! - ys[a]!;
    const l = Math.hypot(dx, dy) || 1;
    run.push({ x: xs[i]!, y: ys[i]! + 0.28, z: lipZ, tx: dx / l, ty: dy / l, tz: 0, w: chan / 2 - 0.5, foam: 0.3 + 0.35 * (i / n) });
  }
  sw.water.fall(run, 0, 1, [0, 1, 0], 0.04, 0.6, ctx.q.density >= 0.7 ? 3 : 1);

  // ---- weir sill, wing fins down the lining and the wet backing behind the sheet ----
  conc().cyl(xf(edgeX - nx * 0.15, edgeY - 0.45, lipZ, 1, 1, 1, 0, Math.PI / 2, 0), 0.55, 0.55, chan + 2.4, 10, 'both');
  const wallH = edgeY - waterY;
  const faceX = prof.x(g.s) - nx * (prof.hw(g.s) + 0.42); // just proud of the lining
  darkC().boxAt(faceX, waterY - 0.5 + (wallH - 0.5) / 2, lipZ, 0.16, wallH - 0.5, chan - 0.2);
  for (const sgn of [-1, 1]) {
    const z = lipZ + sgn * (chan / 2 + 0.75);
    conc().boxAt(faceX + nx * 0.1, waterY - 1 + (wallH + 2.4) / 2, z, 0.5, wallH + 2.4, 1.5);
    hazard().boxAt(faceX + nx * 0.36, edgeY - 1.6, z, 0.06, 2.4, 1.2);
    ctx.kit.emissive(EMI.flood[0], EMI.flood[1], edgeX, lipZ).boxAt(faceX + nx * 0.45, edgeY + 0.1, z, 0.2, 0.4, 0.9);
    steel().boxAt(faceX + nx * 0.2, edgeY + 0.55, z, 0.8, 0.25, 1.4);
  }

  // ---- the free fall in front of the lining ----
  const fall = edgeY - waterY - 0.4;
  const T = Math.sqrt((2 * fall) / 9.81);
  const v0 = 1.7 / T;
  const bx = edgeX + nx * 2.1;
  const bz = lipZ;
  // pouring sheets with thickness (shared with the Solaris plunge): layered convex veils with noise-ragged edges that widen
  // toward the base, foam strands, and a parabolic leave-the-lip path that lands on the wall foot
  const lx = -nz;
  const lz = nx;
  const pref: [number, number, number] = [nx, 0.25, nz];
  const rows = spillRows(edgeX + nx * 0.35, edgeY + 0.15, lipZ, nx, nz, fall, v0, chan * 0.5 - 1.0, 18);
  sw.water.fall(rows, lx, lz, pref, 0.06, ctx.q.density >= 0.7 ? 1 : 0.6, ctx.q.density >= 0.7 ? 5 : 2);
  const rows2 = spillRows(edgeX + nx * 0.55, edgeY + 0.15, lipZ, nx, nz, fall, v0 * 0.96, chan * 0.26, 18);
  sw.water.fall(rows2, lx, lz, pref, 0.2, 0.6, 2);
  // impact foam bank at the base (stream-aligned patches) and a lit slot under the gate leaf is built in the bay
  const bandHalf = W / 2 + 1.0;
  for (let k = 0; k < 2; k++) {
    sw.patches.patch(bx - nx * (0.5 + k * 3.0), waterY + 0.2, bz + (k - 0.5) * W * 0.3, nx, nz, 7 + k * 5, g.s * 0.31 + k * 4.7 + bandHalf);
  }
  const mistH = Math.min(30, 8 + fall * 0.3);
  const m = ctx.fx.mist({ radius: 5 + W * 0.22, height: mistH * 0.7, density: 0.3 });
  m.position.set(bx - nx * 1.5, waterY, bz);
  sw.owned.object(m, ctx.root);
  const total = lipY - waterY - 0.6;
  ctx.mist.push({ x: bx, y: waterY, z: bz, radius: 14 + total * 0.25, height: Math.min(46, 12 + total * 0.6), density: 0.85 });
  ctx.waterfalls.push({ x: lipX, y: waterY + total / 2, z: lipZ, radius: Math.min(120, 2.8 * total + 30), kind: 'waterfall' });
  // roar light: a soft cold spotlight washing the sheet (shared pool picks the nearest)
  // sector:lights: a SpotLight washing down the sheet toward the boiling base (its beam crosses the spray)
  const lyy = edgeY + 3;
  ctx.lights.add({
    x: edgeX + nx * 6, y: lyy, z: lipZ, color: '#bfe4ff', intensity: 900, distance: 60,
    spot: aimSpot(edgeX + nx * 6, lyy, lipZ, edgeX + nx * 1.2, waterY + 4, bz, 0.6, 0.5), volumetric: 0.8,
  });
}
