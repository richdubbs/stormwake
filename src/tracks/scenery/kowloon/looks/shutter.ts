/**
 * THE GARAGE SHUTTER, Kowloon's look for the shared timed gate (opt-in from ../../dynamic/gates.ts). The shared gate is a poured
 * concrete flood intake, which in this city read as a blank slab over the garage's doorway. Here the same opening is the mouth of
 * a flooded car park: columns with hazard feet and lit inner edges, three parking decks stacked over the doorway (slab edges,
 * barriers, strip lights, cars nosed up to the rail), a hoarding and a lit P on the roof, a corrugated canopy over the approach
 * and sheet-walled flares to either side; the door is a ribbed roller shutter with a striped foot and a red notice. Opening,
 * travel, canopy line and the places of the beacons, strobes and vents are the shared gate's.
 */
import * as THREE from 'three/webgpu';
import type { GateDef } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import { LFrame, type Owned } from '../../dynamic/propGeo';
import { L, leanBox, looseDraw, staticDraw, type LayerId, type P3, type PaintName } from '../city/draw';
import { PAL } from '../kit';

const CARS: readonly PaintName[] = ['red', 'panelWhite', 'blue', 'yellow', 'silver', 'green'];

/** The frame of the doorway (static). Pushes the shared gate's beacon, strobe and vent places. */
export function kowloonShutterStructure(
  ctx: BuildContext, def: GateDef, F: LFrame, beaconSpots: THREE.Vector3[], strobeSpots: THREE.Vector3[], ventSpots: THREE.Vector3[],
): void {
  const Wg = def.width; const Hg = def.height;
  const pw = Math.max(2.2, Wg * 0.14);
  const px = Wg / 2 + pw / 2;
  const total = Wg + 2 * pw;
  const houseTop = Hg * 2 + 1.2;
  const draw = staticDraw(ctx);
  const o = F.point(0, 0, 0, new THREE.Vector3());
  const ahead = F.point(0, 0, 1, new THREE.Vector3()).sub(o);
  const v = new THREE.Vector3();
  const P = (x: number, y: number, z: number): P3 => { F.point(x, y, z, v); return [v.x, v.y, v.z]; };
  const front: P3 = [ahead.x, 0, ahead.z];
  const box = (layer: LayerId, paint: PaintName, x: number, y: number, z: number, sx: number, sy: number, sz: number, pitch = 0): void => {
    draw.boxM(layer, paint, F.m(x, y, z, sx, sy, sz, 0, pitch));
  };
  /** A flat face looking back along the approach. */
  const face = (layer: LayerId, paint: PaintName, x0: number, x1: number, y0: number, y1: number, z: number, k = 1): void => {
    draw.quad(layer, paint, P(x0, y0, z), P(x1, y0, z), P(x0, y1, z), P(x1, y1, z), front, [x0 * k, 0, x1 * k, (y1 - y0) * k]);
  };
  /** A lit board of `across` by `down` glyph cells of side `size`, its foot centred at (x, y, z), facing the approach. */
  const sign = (paint: PaintName, x: number, y: number, z: number, across: number, down: number, size: number): void => {
    const w = (across * size) / 2; const h = down * size;
    draw.quad(L.signs, paint, P(x - w, y, z), P(x + w, y, z), P(x - w, y + h, z), P(x + w, y + h, z), front, [0, 0, across, down]);
  };
  const lit = (color: string, intensity: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): void => {
    leanBox(ctx.kit.emissive(color, intensity, o.x, o.z), F.m(x, y, z, sx, sy, sz));
  };

  // columns, hazard-banded at the foot, their inner edges lit so the opening reads from far down the channel
  for (const sgn of [-1, 1]) {
    box(L.corrugated, 'slate', sgn * px, (Hg + 0.4) / 2 - 0.6, 0, pw, Hg + 1.4, 3.4);
    face(L.hazard, 'yellow', sgn * px - pw / 2, sgn * px + pw / 2, -0.4, 2.2, 1.72);
    sign(sgn < 0 ? 'neonCyan' : 'neonPink', sgn * px, 3.4, 1.73, 1, 2, 1.6);
    lit(sgn < 0 ? PAL.cyan : PAL.pink, 2.6, sgn * (Wg / 2 + 0.12), Hg / 2, 1.76, 0.16, Hg - 0.3, 0.12);
    // the guides the shutter runs in
    box(L.plain, 'steel', sgn * (Wg / 2 + 0.05), Hg / 2 - 0.3, 0.45, 0.2, Hg + 0.8, 0.2);
  }
  // lintel and the shutter box under it
  box(L.plain, 'charcoal', 0, Hg + 0.45, 0, total, 0.9, 3.4);
  face(L.hazard, 'yellow', -total / 2, total / 2, Hg + 0.02, Hg + 0.62, 1.72);
  lit(PAL.amber, 1.8, 0, Hg - 0.05, 1.45, Wg * 0.86, 0.1, 0.14);

  // the car park over the doorway: three decks, each a slab edge, a barrier, a dim bay with its strip lights and cars
  const floor = Hg + 0.9;
  const deck = (houseTop - floor) / 3;
  box(L.plain, 'charcoal', 0, floor + (houseTop - floor) / 2, -0.05, total, houseTop - floor, 3.1);
  for (let k = 0; k < 3; k++) {
    const y = floor + k * deck;
    face(L.tenement, 'slate', -total / 2, total / 2, y + 0.95, y + deck, 1.53);
    box(L.plain, 'concreteWarm', 0, y + 0.14, 1.55, total + 0.5, 0.3, 0.45);
    face(L.corrugated, k === 1 ? 'teal' : 'grey', -total / 2, total / 2, y + 0.29, y + 0.95, 1.7);
    box(L.plain, 'steel', 0, y + 1.13, 1.72, total, 0.09, 0.09);
    for (let x = -total / 2 + 0.2; x <= total / 2; x += (total - 0.4) / 5) box(L.plain, 'concrete', x, y + deck / 2, 1.6, 0.34, deck, 0.34);
    for (const x of [-7.4, -2.5, 2.5, 7.4]) lit(k === 1 ? PAL.ice : PAL.sodium, 1.5, x, y + deck - 0.16, 1.66, 2.3, 0.09, 0.09);
    for (const [i, x] of [-6.6, 3.2, 8].entries()) {
      if ((k + i) % 3 === 2) continue;
      const paint = CARS[(k * 3 + i) % CARS.length]!;
      box(L.plain, paint, x, y + 1.28, 1.62, 1.9, 0.46, 0.2);
      box(L.carWindows, paint, x - 0.1, y + 1.7, 1.6, 1.35, 0.4, 0.14);
      for (const side of [-0.72, 0.72]) lit(PAL.red, 2.2, x + side, y + 1.3, 1.74, 0.3, 0.14, 0.05);
    }
  }
  box(L.plain, 'concreteWarm', 0, houseTop + 0.2, 0.05, total + 0.6, 0.4, 3.5);

  // the canopy over the approach (its under side clears a vaulting boat as the shared hood does), ribbed and lit at the lip
  const hoodLen = 6; const hoodAng = Math.atan2(3.4, hoodLen); const slope = Math.hypot(hoodLen, 3.4);
  const hy = Hg + 1.7 + 0.25 * Math.cos(hoodAng); const hz = 1.6 + hoodLen / 2 - 0.25 * Math.sin(hoodAng);
  box(L.corrugated, 'slate', 0, hy, hz, total - 0.4, 0.3, slope, -hoodAng);
  for (const x of [-total / 2 + 0.5, -Wg / 6, Wg / 6, total / 2 - 0.5]) box(L.plain, 'steel', x, hy - 0.26, hz + 0.1, 0.3, 0.3, slope, -hoodAng);
  // two lamp tubes under it, between the ribs
  for (const x of [-Wg / 3, Wg / 3]) leanBox(ctx.kit.emissive(PAL.ice, 1.7, o.x, o.z), F.m(x, hy - 0.2, hz, 0.14, 0.1, slope * 0.66, 0, -hoodAng));
  const lipY = Hg + 3.62; const lipZ = 1.6 + hoodLen;
  lit(PAL.amber, 2.2, 0, lipY, lipZ + 0.02, total - 0.8, 0.14, 0.12);
  for (const x of [-total / 2 + 0.8, total / 2 - 0.8]) {
    const a = P(x, lipY + 0.2, lipZ - 0.2); const b = P(x, houseTop - 0.4, 1.7);
    draw.beam(L.plain, 'steel', a[0], a[1], a[2], b[0], b[1], b[2], 0.14, 0.14);
  }
  // the hoarding standing on the canopy's lip
  box(L.plain, 'black', 0, lipY + 1.25, lipZ - 0.16, 11.4, 2.1, 0.22);
  sign('neonAmber', 0, lipY + 0.35, lipZ - 0.03, 6, 1, 1.8);
  for (const x of [-4.6, 4.6]) box(L.plain, 'steel', x, lipY + 0.2, lipZ - 0.2, 0.2, 0.4, 0.2);

  // the lit P on the roof and the plant beside it
  const bx = -total / 2 + 4.4; const by = houseTop + 2.3;
  box(L.plain, 'navy', bx, by, 1.2, 3.4, 3.6, 0.3);
  lit(PAL.ice, 2.4, bx - 0.62, by, 1.4, 0.46, 2.6, 0.1);
  lit(PAL.ice, 2.4, bx + 0.12, by + 1.07, 1.4, 1.1, 0.46, 0.1);
  lit(PAL.ice, 2.4, bx + 0.12, by - 0.05, 1.4, 1.1, 0.46, 0.1);
  lit(PAL.ice, 2.4, bx + 0.84, by + 0.51, 1.4, 0.46, 1.1, 0.1);
  box(L.corrugated, 'grey', total * 0.2, houseTop + 1.1, -0.2, 5.4, 1.4, 2.2);
  box(L.plain, 'steel', total * 0.34, houseTop + 3.4, -0.4, 0.14, 6, 0.14);

  // the flares: sheet walls spreading from the columns, striped at the water, copings lit
  const phi = 0.42; const Lf = Math.max(8, Wg * 0.5);
  for (const sgn of [-1, 1] as const) {
    const x0 = sgn * (Wg / 2 + pw * 0.6);
    const dx = sgn * Math.sin(phi); const dz = Math.cos(phi);
    const nx = -sgn * Math.cos(phi); const nz = Math.sin(phi);
    const at = (t: number, out: number, y: number): P3 => P(x0 + dx * t + nx * out, y, 1.7 + dz * t + nz * out);
    const inward = ((): P3 => { const a = P(0, 0, 0); const b = P(nx, 0, nz); return [b[0] - a[0], 0, b[2] - a[2]]; })();
    const top0 = Hg + 2.2; const top1 = 1.1;
    for (const m of [1, -1] as const) {
      draw.quad(L.corrugated, m > 0 ? 'rust' : 'slate', at(0, m * 0.65, -1.2), at(Lf, m * 0.65, -1.2), at(0, m * 0.65, top0), at(Lf, m * 0.65, top1),
        [inward[0] * m, 0, inward[2] * m], [0, -1.2, Lf, top0]);
    }
    draw.quad(L.plain, 'charcoal', at(Lf, 0.65, -1.2), at(Lf, -0.65, -1.2), at(Lf, 0.65, top1), at(Lf, -0.65, top1), [at(Lf + 1, 0, 0)[0] - at(Lf, 0, 0)[0], 0, at(Lf + 1, 0, 0)[2] - at(Lf, 0, 0)[2]], [0, 0, 1.3, 2.3]);
    draw.quad(L.hazard, 'yellow', at(0, 0.68, -0.3), at(Lf, 0.68, -0.3), at(0, 0.68, 0.85), at(Lf, 0.68, 0.85), inward, [0, 0, Lf, 1.15]);
    const a = at(0, 0, top0); const b = at(Lf, 0, top1 + 0.09);
    draw.beam(L.plain, 'steel', a[0], a[1], a[2], b[0], b[1], b[2], 1.45, 0.18);
    for (const f of [0.16, 0.5, 0.84]) {
      const p = at(Lf * f, 0.5, top0 + (top1 - top0) * f + 0.3);
      ctx.kit.emissive(sgn < 0 ? PAL.cyan : PAL.pink, 2.8, o.x, o.z).boxAt(p[0], p[1], p[2], 0.26, 0.26, 0.26);
    }
    beaconSpots.push(F.point(x0 + dx * Lf, 1.3, 1.7 + dz * Lf, new THREE.Vector3()));
    strobeSpots.push(F.point(x0 + dx * Lf * 0.55, 2.6, 1.7 + dz * Lf * 0.55, new THREE.Vector3()));
    ventSpots.push(F.point(x0 + dx * Lf * 0.3, 2.6, 1.7 + dz * Lf * 0.3, new THREE.Vector3()));
  }
  // roof beacons and the lamps on the columns
  for (const sgn of [-1, 1]) {
    box(L.plain, 'steel', sgn * (total / 2 - 1.0), houseTop + 0.62, 1.1, 0.8, 0.46, 0.8);
    beaconSpots.push(F.point(sgn * (total / 2 - 1.0), houseTop + 0.5, 1.1, new THREE.Vector3()));
    strobeSpots.push(F.point(sgn * (total / 2 - 0.4), Hg + 2.6, 1.8, new THREE.Vector3()));
  }
}

/** The roller shutter (animated by the shared gate: one mesh on the city material in a group at the gate's origin). */
export function kowloonShutterDoor(ctx: BuildContext, def: GateDef, owned: Owned): { group: THREE.Group; y0: number; travel: number } {
  const Wg = def.width; const Hg = def.height;
  const y0 = -0.6; const dh = Hg + 0.7; const dw = Wg + 0.6;
  const loose = looseDraw(ctx);
  const { draw } = loose;
  draw.box(L.shutter, 'steel', 0, dh / 2, 0, dw, dh, 0.4);
  for (const z of [-0.27, 0.27]) {
    for (let y = 1.7; y < dh - 0.3; y += 1.4) draw.box(L.plain, 'grey', 0, y, z, dw - 0.1, 0.13, 0.12);
    const n = Math.sign(z);
    draw.panel(L.hazard, 'yellow', 0, 0.12, z + n * 0.02, 0, n, dw - 0.2, 1.25);
    draw.panel(L.signs, 'neonRed', 0, 3.3, z + n * 0.09, 0, n, 8, 2, 1, 2, 0.5);
    draw.panel(L.signs, 'neonRed', -6.6, 5.9, z + n * 0.09, 0, n, 1.5, 1.5, 3, 1, 1 / 1.5);
    draw.panel(L.signs, 'neonRed', 6.6, 5.9, z + n * 0.09, 0, n, 1.5, 1.5, 3, 1, 1 / 1.5);
  }
  for (const sgn of [-1, 1]) draw.box(L.plain, 'steel', sgn * (dw / 2 - 0.06), dh / 2, 0, 0.14, dh, 0.7);
  draw.box(L.plain, 'black', 0, 0.06, 0, dw, 0.14, 0.62);
  const group = new THREE.Group();
  group.name = 'gate-door';
  const mesh = loose.build('gate-door:shutter');
  if (mesh) group.add(mesh);
  ctx.root.add(group);
  owned.object(group);
  return { group, y0, travel: Hg + 0.95 };
}
