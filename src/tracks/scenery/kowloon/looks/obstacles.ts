/**
 * KOWLOON'S OWN LOOKS FOR THE SHARED OBSTACLES (opt-in from ../../dynamic/obstacles.ts). Radius, height and place are the
 * layout's; what stands there is what the stretch calls for, instead of one burning tangle everywhere:
 *
 *   wreck    chicane: a pile of drowned cars · station: a crumpled metro car end · market: a moored sampan ·
 *            monorail canal (after the fall): broken guideway
 *   barge    harbour: a lighter loaded with containers, or (the small one) a lit mooring dolphin
 *   pier     overpass: flyover piers · underpass: the great piers that carry the crossing deck · market: bamboo-lashed piles
 *   pylon    boulevard: neon sign masts · monorail: the guideway's tapered concrete piers
 *   column   station: tiled columns · torrent and on-ramp: ribbed highway columns · mall: lit mall columns
 *   crane    yard: a lattice crane mast with floodlights
 */
import * as THREE from 'three/webgpu';
import type { ObstacleDef } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import type { LFrame, Sink } from '../../dynamic/propGeo';
import { L, looseDraw, staticDraw, type Draw, type LayerId, type PaintName } from '../city/draw';
import { CONTAINER_PAINTS, car, container, frame, lamp, loft, member, metroCar, part, plate, sampan, type Glow } from '../city/models';
import { PAL } from '../kit';

export interface ObstacleLookSite {
  ctx: BuildContext;
  def: ObstacleDef;
  sink: Sink;
  /** At the obstacle, world axes. */
  F: LFrame;
  /** At the obstacle, along the track (local -Z forward). */
  Ft: LFrame;
  /** Sign of the local X (of Ft) that points at the middle of the channel. */
  toward: number;
  R: number; H: number;
  rnd: () => number;
  extras: THREE.Object3D[];
}

interface Kit { o: ObstacleLookSite; draw: Draw; glow: Glow; m: THREE.Matrix4; w: THREE.Matrix4; x: number; y: number; z: number }

const sub = (base: THREE.Matrix4, x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 => new THREE.Matrix4().multiplyMatrices(base, frame(x, y, z, yaw, pitch, roll));

/** An n-sided shaft standing in the water. */
function shaft(k: Kit, layer: LayerId, paint: PaintName, r0: number, r1: number, y0: number, y1: number, seg = 10): void {
  if (k.draw.lite) seg = Math.min(seg, 7);
  k.draw.at(layer, paint, k.x, k.z).cylAt(k.x, k.y + y0, k.z, r0, r1, y1 - y0, seg, 'top');
}
function collar(k: Kit, color: string, intensity: number, r: number, y: number, h = 0.14, seg = 10): void {
  if (k.draw.lite) seg = Math.min(seg, 7);
  k.glow(color, intensity, k.x, k.z).cylAt(k.x, k.y + y, k.z, r, r, h, seg, 'none');
}

/** Drowned cars thrown together. */
function carPile(k: Kit): void {
  const { R, H, rnd } = k.o;
  car(k.draw, k.glow, sub(k.m, -R * 0.3, -0.25, R * 0.28, 0.4 + rnd() * 0.3, 0.06, 0.12), 'yellow');
  car(k.draw, k.glow, sub(k.m, R * 0.22, -0.4, -R * 0.36, -0.7 - rnd() * 0.3, -0.12, -0.18), 'white', true);
  car(k.draw, k.glow, sub(k.m, 0.1, H - 1.75, 0, 1.45 + rnd() * 0.4, 0.2, 0.24), 'red');
  for (let i = 0; i < 5; i++) member(k.draw, k.m, L.plain, 'rust', [(rnd() - 0.5) * R, -0.4, (rnd() - 0.5) * R], [(rnd() - 0.5) * R * 1.6, 0.4 + rnd() * 1.4, (rnd() - 0.5) * R * 1.6], 0.12);
  lamp(k.glow, k.m, PAL.amber, 3.2, 0, H - 0.14, 0, 0.5, 0.22, 0.3);
  lamp(k.glow, k.m, PAL.amber, 2.4, -R * 0.82, 0.35, 0, 0.2, 0.2, 0.2); lamp(k.glow, k.m, PAL.amber, 2.4, R * 0.82, 0.35, 0, 0.2, 0.2, 0.2);
}

/** The torn end of a metro car, jack-knifed and standing out of the flood. */
function trainEnd(k: Kit): void {
  const { R, H, rnd } = k.o;
  const len = R * 1.9;
  const pitch = 0.34;
  const up = H - 3.5 - Math.sin(pitch) * len * 0.5;
  metroCar(k.draw, k.glow, sub(k.m, -0.2, up, 0, (rnd() - 0.5) * 0.35, pitch, k.o.toward * 0.16), { len, paint: 'silver', stripe: 'busRed', lit: true, head: false, crumple: 0.85, seed: Math.floor(rnd() * 90) });
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2; const r = R * (0.5 + rnd() * 0.45);
    part(k.draw, k.m, L.hull, i % 2 ? 'silver' : 'steel', Math.cos(a) * r, rnd() * 0.5 - 0.1, Math.sin(a) * r, 0.5 + rnd() * 1.2, 0.2 + rnd() * 0.3, 0.8 + rnd(), rnd() * 3, rnd() - 0.5, rnd() - 0.5);
    member(k.draw, k.m, L.plain, 'rust', [Math.cos(a) * r * 0.6, 0.1, Math.sin(a) * r * 0.6], [Math.cos(a) * r, 0.7 + rnd() * 1.8, Math.sin(a) * r], 0.09);
  }
  lamp(k.glow, k.m, PAL.amber, 3.0, -R * 0.78, 0.55, 0.4, 0.28, 0.28, 0.28);
  lamp(k.glow, k.m, PAL.amber, 3.0, R * 0.78, 0.55, -0.4, 0.28, 0.28, 0.28);
}

/** A sampan at its mooring, lantern lit. */
function mooredSampan(k: Kit): void {
  const { R, rnd } = k.o;
  sampan(k.draw, k.glow, sub(k.m, 0, -0.05, 0, (rnd() - 0.5) * 0.5), R * 2.05, 'timber', Math.floor(rnd() * 9));
}

/** Broken concrete guideway standing in the canal after the collapse. */
function guidewayDebris(k: Kit): void {
  const { R, H, rnd } = k.o;
  // the standing length of girder
  const tilt = 0.22 + rnd() * 0.1;
  const g = sub(k.m, -R * 0.12, H * 0.42, 0, rnd() * 3, 1.15, tilt);
  const len = H * 1.02;
  part(k.draw, g, L.plain, 'concreteWarm', 0, 0, 0, 2.7, 1.9, len);
  part(k.draw, g, L.plain, 'concrete', 0, 1.12, 0, 3.3, 0.36, len);
  part(k.draw, g, L.hazard, 'concrete', 0, 0, len * 0.18, 2.76, 1.96, 0.7);
  lamp(k.glow, g, PAL.cyan, 2.2, 1.38, -0.4, 0, 0.07, 0.14, len - 0.6);
  for (let i = 0; i < 10; i++) {
    const x = (rnd() - 0.5) * 2.2; const y = (rnd() - 0.5) * 1.5;
    member(k.draw, g, L.plain, 'rust', [x, y, -len / 2], [x + (rnd() - 0.5) * 1.1, y + (rnd() - 0.5) * 1.1, -len / 2 - 0.4 - rnd()], 0.08);
  }
  for (let i = 0; i < 8; i++) {
    const a = rnd() * Math.PI * 2; const r = R * (0.42 + rnd() * 0.5);
    part(k.draw, k.m, L.plain, i % 3 ? 'concrete' : 'concreteWarm', Math.cos(a) * r, rnd() * 0.8 - 0.25, Math.sin(a) * r, 0.8 + rnd() * 1.4, 0.5 + rnd() * 0.9, 0.7 + rnd() * 1.3, rnd() * 3, rnd() - 0.5, rnd() - 0.5);
  }
  member(k.draw, k.m, L.plain, 'steel', [R * 0.3, 0, R * 0.2], [R * 0.55, H - 0.5, R * 0.1], 0.2);
  lamp(k.glow, k.m, PAL.amber, 3.2, R * 0.55, H - 0.35, R * 0.1, 0.34, 0.3, 0.34);
}

/** A lighter: barge hull with a raked bow, containers on deck, a deck house, side lamps and a mast. */
function lighter(k: Kit): void {
  const { R, H, rnd } = k.o;
  const len = R * 1.86; const w = Math.min(4.4, R * 0.52); const h = len / 2;
  const base = sub(k.m, 0, 0, 0, (rnd() - 0.5) * 0.18);
  const sec = (z: number, wd: number, lift: number): { z: number; pts: Array<readonly [number, number]> } => ({ z, pts: [[wd, 1.25 + lift], [wd, 0.25 + lift], [wd * 0.82, -0.9 + lift * 1.6], [-wd * 0.82, -0.9 + lift * 1.6], [-wd, 0.25 + lift], [-wd, 1.25 + lift]] });
  const secs = [sec(-h, w * 0.55, 0.55), sec(-h * 0.72, w, 0.05), sec(h * 0.78, w, 0), sec(h, w * 0.82, 0.25)];
  loft(k.draw, base, L.hull, 'rust', secs);
  plate(k.draw, base, L.hull, 'rust', secs[0]!.pts, -h + 0.05, 0.12);
  plate(k.draw, base, L.hull, 'rust', secs[3]!.pts, h - 0.05, 0.12);
  part(k.draw, base, L.deck, 'asphalt', 0, 1.22, 0.1, w * 2 - 0.1, 0.1, len * 0.72);
  for (const s of [-1, 1]) {
    part(k.draw, base, L.hazard, 'concrete', s * (w + 0.05), 1.18, 0.1, 0.1, 0.26, len * 0.74);
    for (let z = -h * 0.66; z < h * 0.7; z += 3.1) {
      lamp(k.glow, base, PAL.amber, 3.0, s * (w + 0.1), 0.78, z, 0.1, 0.2, 0.36);
      part(k.draw, base, L.plain, 'black', s * (w + 0.16), 0.35, z + 1.5, 0.3, 0.7, 0.55);
    }
    lamp(k.glow, base, s < 0 ? PAL.cyan : PAL.pink, 2.6, s * (w + 0.06), 1.36, 0.1, 0.08, 0.08, len * 0.72);
  }
  const rows = len > 14 ? [-h * 0.34, h * 0.28] : [0];
  rows.forEach((z, i) => {
    const l = len > 14 ? len * 0.28 : len * 0.5;
    container(k.draw, sub(base, -w * 0.42, 1.28, z, (rnd() - 0.5) * 0.08), CONTAINER_PAINTS[Math.floor(rnd() * 10)]!, l, rnd() * 9);
    container(k.draw, sub(base, w * 0.42, 1.28, z, (rnd() - 0.5) * 0.08), CONTAINER_PAINTS[Math.floor(rnd() * 10)]!, l, rnd() * 9);
    if (i === 0 && H > 5.5) container(k.draw, sub(base, 0, 1.28 + 2.6, z + 0.3, 0.12), CONTAINER_PAINTS[Math.floor(rnd() * 10)]!, l * 0.8, rnd() * 9);
  });
  // wheelhouse aft and the mast whose lamp tops the obstacle
  part(k.draw, base, L.corrugated, 'white', 0, 2.2, h * 0.72, w * 1.1, 1.9, 2.2);
  lamp(k.glow, base, PAL.sodium, 2.2, 0, 2.5, h * 0.72 - 1.14, w * 0.86, 0.6, 0.06);
  member(k.draw, base, L.plain, 'steel', [0, 3.1, h * 0.72], [0, H - 0.2, h * 0.72], 0.18);
  member(k.draw, base, L.plain, 'steel', [-1.2, H - 0.8, h * 0.72], [1.2, H - 0.8, h * 0.72], 0.1);
  lamp(k.glow, base, PAL.ice, 4.0, 0, H, h * 0.72, 0.36, 0.34, 0.36);
}

/** A mooring dolphin: raked steel piles, a fender drum, a walkway and a lamp. */
function dolphin(k: Kit): void {
  const { R, H } = k.o;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    member(k.draw, k.w, L.hull, 'rust', [Math.cos(a) * R * 0.88, -3, Math.sin(a) * R * 0.88], [Math.cos(a) * R * 0.42, H - 1.3, Math.sin(a) * R * 0.42], 0.55);
  }
  shaft(k, L.hazard, 'concrete', R * 0.9, R * 0.9, 0.3, 1.7, 10);
  shaft(k, L.plain, 'black', R * 0.98, R * 0.98, 1.0, 1.45, 10);
  shaft(k, L.deck, 'asphalt', R * 0.7, R * 0.7, H - 1.45, H - 1.15, 10);
  collar(k, PAL.amber, 2.6, R * 0.72, H - 1.26, 0.1);
  member(k.draw, k.w, L.plain, 'steel', [0, H - 1.2, 0], [0, H - 0.3, 0], 0.22);
  lamp(k.glow, k.w, PAL.ice, 4.0, 0, H - 0.1, 0, 0.5, 0.4, 0.5);
}

/** A flyover pier: ribbed column on a pile cap, a hammerhead crosshead with bearings, lamps. */
function highwayPier(k: Kit, deckStub: boolean): void {
  const { R, H, rnd } = k.o;
  shaft(k, L.plain, 'concreteWarm', R, R, -4, 1.1, 8);
  shaft(k, L.hazard, 'concrete', R * 0.86, R * 0.86, 1.1, 2.1, 8);
  shaft(k, L.plain, 'concrete', R * 0.74, R * 0.66, 2.1, H - 2.3, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.39;
    k.draw.box(L.plain, 'concreteWarm', k.x + Math.cos(a) * R * 0.72, k.y + H * 0.5, k.z + Math.sin(a) * R * 0.72, 0.34, H - 4.4, 0.34, -a);
  }
  part(k.draw, k.m, L.plain, 'concrete', 0, H - 1.65, 0, R * 2.5, 1.3, R * 1.4);
  for (const s of [-1, 1]) part(k.draw, k.m, L.plain, 'steel', s * R * 0.76, H - 0.8, 0, 0.8, 0.42, R);
  if (deckStub) {
    for (let i = 0; i < 12; i++) member(k.draw, k.w, L.plain, 'rust', [(rnd() - 0.5) * R * 1.4, H - 0.9, (rnd() - 0.5) * R], [(rnd() - 0.5) * R * 2.4, H - 0.15 - rnd() * 0.4, (rnd() - 0.5) * R * 2], 0.09);
  } else part(k.draw, k.m, L.plain, 'concreteWarm', 0, H - 0.3, 0, R * 2.7, 0.6, R * 1.6);
  collar(k, PAL.amber, 2.6, R * 0.9, 2.2, 0.12, 8);
  collar(k, PAL.cyan, 2.2, R * 0.78, H * 0.55, 0.12, 8);
  for (const s of [-1, 1]) lamp(k.glow, k.m, PAL.sodium, 2.8, s * R * 1.1, H - 2.36, 0, 0.5, 0.14, 0.5);
}

/** Lashed timber piles with a lamp: the market's mooring posts. */
function timberPiles(k: Kit): void {
  const { R, H, rnd } = k.o;
  const spots: Array<[number, number, number]> = [[0, 0, H - 0.25], [R * 0.78, 0.15, H * 0.82], [-R * 0.55, R * 0.6, H * 0.7], [-R * 0.36, -R * 0.72, H * 0.9]];
  for (const [x, z, h] of spots) {
    k.draw.cyl(L.planks, 'timber', k.x + x, k.y - 4, k.z + z, 0.34 + rnd() * 0.06, 0.27, h + 4, 8, 'top');
    k.draw.cyl(L.plain, 'black', k.x + x, k.y + h * 0.72, k.z + z, 0.36, 0.36, 0.2, 8, 'none');
  }
  shaft(k, L.planks, 'bamboo', R * 0.82, R * 0.8, H * 0.36, H * 0.36 + 0.34, 8);
  shaft(k, L.hazard, 'concrete', R * 0.9, R * 0.9, 0.35, 0.8, 8);
  k.glow(PAL.lantern, 2.8, k.x, k.z).sphereAt(k.x, k.y + H + 0.2, k.z, 0.34, 0.4, 0.34, 7, 4);
  collar(k, PAL.amber, 2.4, R * 0.92, 0.84, 0.08, 8);
}

/** A neon sign mast: lattice column with sign boards stacked up it and a red lamp on top. */
function signMast(k: Kit): void {
  const { R, H, rnd } = k.o;
  shaft(k, L.plain, 'concrete', R, R, -4, 1.4, 8);
  shaft(k, L.hazard, 'concrete', R * 0.76, R * 0.76, 1.4, 2.2, 8);
  const a = R * 0.44;
  for (const [dx, dz] of [[-a, -a], [a, -a], [-a, a], [a, a]] as const) k.draw.box(L.plain, 'steel', k.x + dx, k.y + H / 2, k.z + dz, 0.2, H - 0.6, 0.2);
  for (let h = 2.2, i = 0; h < H - 3; h += 2.1, i++) {
    for (const s of [-1, 1]) {
      member(k.draw, k.w, L.plain, 'steel', [i % 2 ? -a : a, h, s * a], [i % 2 ? a : -a, h + 2.1, s * a], 0.09);
      member(k.draw, k.w, L.plain, 'steel', [s * a, h, i % 2 ? -a : a], [s * a, h + 2.1, i % 2 ? a : -a], 0.09);
    }
  }
  const paints = ['neonPink', 'neonCyan', 'neonAmber', 'neonViolet', 'neonGreen'] as const;
  const hex = [PAL.pink, PAL.cyan, PAL.amber, PAL.violet, PAL.green] as const;
  let y = 5.2; let i = Math.floor(rnd() * 5);
  while (y < H - 5.5) {
    const h = 4.4 + rnd() * 2.2; const j = i % 5;
    // four faces of boards round the mast: read from both directions
    for (const [nx, nz] of [[0, 1], [0, -1]] as const) {
      const base = k.m;
      part(k.draw, base, L.plain, 'black', 0, y + h / 2, nz * (a + 0.2), R * 1.9, h + 0.2, 0.14);
      const n = new THREE.Vector3(nx, 0, nz).transformDirection(base);
      const p = new THREE.Vector3(0, y + 0.1, nz * (a + 0.29)).applyMatrix4(base);
      k.draw.panel(L.signs, paints[j]!, p.x, p.y, p.z, n.x, n.z, 1.5, h, i % 4, (i * 3) % 4, 1 / 1.5);
      for (const s of [-1, 1]) lamp(k.glow, base, hex[j]!, 2.0, s * R * 0.96, y + h / 2, nz * (a + 0.3), 0.1, h, 0.08);
    }
    y += h + 0.9; i++;
  }
  collar(k, PAL.cyan, 2.4, R * 0.92, 2.3, 0.14, 8);
  member(k.draw, k.w, L.plain, 'steel', [0, H - 1.5, 0], [0, H - 0.3, 0], 0.16);
  k.glow(PAL.red, 3.4, k.x, k.z).sphereAt(k.x, k.y + H - 0.1, k.z, 0.36, 0.36, 0.36, 7, 4);
}

/** A guideway pier: tapered concrete with fluted faces, hazard feet, lamp collars and a saddle. */
function monorailPier(k: Kit): void {
  const { R, H } = k.o;
  shaft(k, L.plain, 'concreteWarm', R, R, -5, 1.6, 8);
  shaft(k, L.hazard, 'concrete', R * 0.84, R * 0.82, 1.6, 3.4, 8);
  shaft(k, L.plain, 'concrete', R * 0.74, R * 0.5, 3.4, H - 4.2, 8);
  shaft(k, L.plain, 'concrete', R * 0.5, R * 0.86, H - 4.2, H - 1.2, 8);
  shaft(k, L.plain, 'concreteWarm', R * 0.94, R * 0.94, H - 1.2, H, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.39;
    member(k.draw, k.w, L.plain, 'steel', [Math.cos(a) * R * 0.76, 3.4, Math.sin(a) * R * 0.76], [Math.cos(a) * R * 0.55, H - 4.4, Math.sin(a) * R * 0.55], 0.16);
  }
  for (const [y, r] of [[3.5, 0.78], [H * 0.5, 0.66]] as const) collar(k, PAL.cyan, 2.4, R * r, y, 0.16, 8);
  collar(k, PAL.amber, 2.8, R * 0.98, H - 0.7, 0.16, 8);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; k.glow(PAL.sodium, 3.0, k.x, k.z).boxAt(k.x + Math.cos(a) * R * 0.9, k.y + H - 1.6, k.z + Math.sin(a) * R * 0.9, 0.4, 0.3, 0.4, -a); }
}

/** A tiled station column with a moulded capital and a lamp band; in the mall and on the roads, its cousins. */
function stationColumn(k: Kit, style: 'station' | 'road' | 'mall'): void {
  const { R, H } = k.o;
  const layer = style === 'road' ? L.plain : L.stationTile;
  const paint: PaintName = style === 'station' ? 'teal' : style === 'mall' ? 'rose' : 'concrete';
  shaft(k, L.plain, 'concreteWarm', R, R, -4, 0.9, 10);
  shaft(k, L.hazard, 'concrete', R * 0.84, R * 0.84, 0.9, 1.5, 10);
  k.draw.at(layer, paint, k.x, k.z).cylAt(k.x, k.y + 1.5, k.z, R * 0.74, R * 0.72, H - 3.3, 12, 'none');
  shaft(k, L.plain, 'concrete', R * 0.72, R * 0.96, H - 1.8, H - 0.6, 12);
  shaft(k, L.plain, 'concreteWarm', R, R, H - 0.6, H, 12);
  for (const f of [0.36, 0.7]) shaft(k, L.plain, 'steel', R * 0.8, R * 0.8, H * f - 0.28, H * f + 0.28, 12);
  const glow = style === 'mall' ? PAL.pink : style === 'road' ? PAL.amber : PAL.cyan;
  collar(k, glow, 2.6, R * 0.82, H * 0.36 - 0.07, 0.14, 12);
  collar(k, glow, 2.6, R * 0.82, H * 0.7 - 0.07, 0.14, 12);
  collar(k, PAL.ice, 2.8, R * 0.98, H - 0.66, 0.1, 12);
  if (style !== 'road') for (const [dx, dz] of [[1, 0], [-1, 0]] as const) {
    const p = new THREE.Vector3(dx * R * 0.78, 0, dz).applyMatrix4(k.m);
    k.draw.panel(L.signs, style === 'mall' ? 'neonPink' : 'neonCyan', p.x, k.y + 3.2, p.z, (p.x - k.x) / (R * 0.78), (p.z - k.z) / (R * 0.78), 0.8, 3.2, 1, 0, 1.25);
  }
}

/** A lattice crane mast standing in the yard's water: braced legs, a ladder, floodlight decks and a red lamp at the top. */
function craneMast(k: Kit): void {
  const { R, H } = k.o;
  shaft(k, L.plain, 'concrete', R * 0.98, R * 0.98, -5, 1.5, 8);
  shaft(k, L.hazard, 'concrete', R * 0.94, R * 0.94, 1.5, 3.0, 8);
  const a = R * 0.52;
  const legs: Array<[number, number]> = [[-a, -a], [a, -a], [a, a], [-a, a]];
  for (const [dx, dz] of legs) k.draw.box(L.plain, 'craneYellow', k.x + dx, k.y + (H - 1) / 2 + 1, k.z + dz, 0.42, H - 3, 0.42);
  const bay = ctxBay(k);
  for (let h = 3, i = 0; h < H - 5; h += bay, i++) {
    for (let e = 0; e < 4; e++) {
      const [ax, az] = legs[e]!; const [bx, bz] = legs[(e + 1) % 4]!;
      member(k.draw, k.w, L.plain, 'craneYellow', [i % 2 ? ax : bx, h, i % 2 ? az : bz], [i % 2 ? bx : ax, h + bay, i % 2 ? bz : az], 0.18);
      member(k.draw, k.w, L.plain, 'craneYellow', [ax, h + bay, az], [bx, h + bay, bz], 0.16);
    }
  }
  for (const f of [0.3, 0.62]) {
    const y = H * f;
    part(k.draw, k.w, L.deck, 'asphalt', 0, y, 0, R * 1.8, 0.24, R * 1.8);
    collar(k, PAL.amber, 2.4, R * 0.96, y - 0.2, 0.12, 4);
    for (const [dx, dz] of [[1, 1], [-1, -1], [1, -1], [-1, 1]] as const) lamp(k.glow, k.w, PAL.ice, 3.8, dx * R * 0.84, y + 0.42, dz * R * 0.84, 0.6, 0.4, 0.6);
  }
  part(k.draw, k.w, L.corrugated, 'grey', 0, H - 2.4, 0, R * 1.4, 2.4, R * 1.4);
  for (const s of [-1, 1]) lamp(k.glow, k.w, PAL.sodium, 2.6, 0, H - 2.2, s * R * 0.72, R, 0.8, 0.08);
  k.glow(PAL.red, 3.8, k.x, k.z).sphereAt(k.x, k.y + H - 0.4, k.z, 0.6, 0.6, 0.6, 8, 5);
}
const ctxBay = (k: Kit): number => (k.o.ctx.q.quality === 'low' ? 9 : k.o.ctx.q.quality === 'medium' ? 7 : 5);

/** Builds Kowloon's look for an obstacle. Returns true: every obstacle kind of this course has one. */
export function kowloonObstacleLook(o: ObstacleLookSite): boolean {
  const loose = o.def.catastrophe ? looseDraw(o.ctx) : null;
  const p = new THREE.Vector3().setFromMatrixPosition(o.F.base);
  const k: Kit = {
    o, draw: loose ? loose.draw : staticDraw(o.ctx), glow: (color, intensity) => o.sink.emissive(color, intensity),
    m: o.Ft.base.clone(), w: o.F.base.clone(), x: p.x, y: p.y, z: p.z,
  };
  const s = o.def.s;
  switch (o.def.kind) {
    case 'wreck':
      if (o.def.catastrophe) guidewayDebris(k);
      else if (s < 800) carPile(k);
      else if (s < 2000) trainEnd(k);
      else mooredSampan(k);
      break;
    case 'barge': if (o.R < 5) dolphin(k); else lighter(k); break;
    case 'pier': if (o.H > 20) highwayPier(k, false); else if (o.H > 10) highwayPier(k, true); else timberPiles(k); break;
    case 'pylon': if (s > 4700 && s < 4800) monorailPier(k); else signMast(k); break;
    case 'column': stationColumn(k, o.def.branch === 1 ? 'mall' : s > 1346 && s < 1730 ? 'station' : 'road'); break;
    case 'crane': craneMast(k); break;
    default: return false;
  }
  const mesh = loose?.build('obstacle:kowloon:city');
  if (mesh) o.extras.push(mesh);
  return true;
}
