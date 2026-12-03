/**
 * KOWLOON'S OWN LOOKS FOR THE SHARED SMASHABLES (opt-in from ../../dynamic/destructibles.ts). Box and place are the layout's.
 *
 *   atrium skylight   the mall's glass front: tall bays of dark shop glass in steel frames, mannequins behind: plainly breakable
 *   alley panel       a stall front boarded with planks, amber light through its cracks, a counter, an awning and lanterns
 *   mall foyer        glass doors in a brass frame with push bars, light behind them
 *   market barricade  a vendor's sampan swung across the channel: crates, baskets, an awning and her lantern
 *   street barricade  striped crash barriers lashed to oil drums, with amber lamps
 *   scaffold          bamboo lattice with lamps, hazard tape, planks and netting
 *   raft              pallets, drums and a container lid lashed together
 *   footing           a concrete crane footing with hazard paint and bent steel
 */
import * as THREE from 'three/webgpu';
import type { DestructibleDef } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import type { GroupSink, LFrame } from '../../dynamic/propGeo';
import { L, looseDraw, type Draw, type PaintName } from '../city/draw';
import { at, face, frame, gem, lamp, lantern, loft, member, part, plate, type Glow, type Section } from '../city/models';
import { PAL, TAU } from '../kit';

export interface DestructibleLookSite {
  ctx: BuildContext;
  def: DestructibleDef;
  sink: GroupSink;
  F: LFrame;
  rnd: () => number;
  W: number; Hh: number; Dp: number;
}

export interface DestructibleLook { body: THREE.Mesh[]; debris: THREE.Mesh[] }

interface Kit { d: DestructibleLookSite; draw: Draw; wreck: Draw; glow: Glow; m: THREE.Matrix4; extra: THREE.Mesh[]; loose: THREE.Mesh[] }

const glassBy = new WeakMap<object, THREE.MeshStandardNodeMaterial>();
function glassMaterial(ctx: BuildContext): THREE.MeshStandardNodeMaterial {
  let m = glassBy.get(ctx.kit);
  if (m) return m;
  m = new THREE.MeshStandardNodeMaterial({ color: '#2d6076', roughness: 0.05, metalness: 0.55, transparent: true, opacity: 0.52, depthWrite: false, side: THREE.DoubleSide });
  m.emissive = new THREE.Color('#1c6f90');
  m.emissiveIntensity = 0.42;
  m.name = 'kowloon:glass';
  const made = m;
  glassBy.set(ctx.kit, made);
  ctx.addDynamic({ update() { /* still */ }, dispose() { made.dispose(); glassBy.delete(ctx.kit); } });
  return made;
}

function paneMesh(ctx: BuildContext, quads: number[][], name: string): THREE.Mesh {
  const pos: number[] = []; const idx: number[] = [];
  quads.forEach((q, k) => { pos.push(...q); const b = k * 4; idx.push(b, b + 1, b + 3, b, b + 3, b + 2); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, glassMaterial(ctx));
  mesh.name = name;
  mesh.renderOrder = 6;
  return mesh;
}

const corners = (m: THREE.Matrix4, pts: Array<[number, number, number]>): number[] => pts.flatMap((p) => new THREE.Vector3(...p).applyMatrix4(m).toArray());

/**
 * A shop's display at local x behind the glass: a shallow alcove (dim warm back wall behind timber slats, a downlight, a lit
 * sill) and in it a rounded dress form on a podium: a gown flaring from the waist, bodice, shoulders, neck, a faceless head and
 * two arms, one bent to the hip; the second wears a hat. Round shapes in colour: flat black blocks read as a door pictogram.
 */
function dressForm(k: Kit, x: number, look: 0 | 1): void {
  const Z = -0.78;
  lamp(k.glow, k.m, PAL.amber, 0.3, x, 2.85, -1.1, 2.4, 4.7, 0.05);
  for (const y of [1.3, 2.45, 3.6, 4.75]) part(k.draw, k.m, L.planks, 'timber', x, y, -1.04, 2.4, 0.1, 0.05);
  lamp(k.glow, k.m, '#ffe6c0', 1.7, x, 5.16, -0.86, 1.7, 0.09, 0.2);
  lamp(k.glow, k.m, PAL.amber, 1.2, x, 0.58, -0.45, 2.3, 0.07, 0.09);
  for (const s of [-1, 1]) part(k.draw, k.m, L.plain, 'charcoal', x + s * 1.3, 2.85, -0.8, 0.16, 4.9, 0.66);
  const w = new THREE.Vector3(x, 0, Z).applyMatrix4(k.m);
  const black = (): ReturnType<Draw['at']> => k.draw.at(L.plain, 'black', w.x, w.z);
  const cloth = (): ReturnType<Glow> => k.glow(look ? '#2fd9c4' : '#ff3d6e', 0.55, w.x, w.z);
  const skin = (): ReturnType<Glow> => k.glow('#f4dccb', 0.46, w.x, w.z);
  // (only the ends that can be seen are closed: the others sit inside the next part of the figure)
  const turned = (b: ReturnType<Glow>, y: number, bottom: number, top: number, h: number, caps: 'top' | 'none' = 'none'): void => {
    b.cyl(new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().makeTranslation(x, y, Z)), bottom, top, h, 9, caps);
  };
  turned(black(), 0.46, 0.7, 0.64, 0.22, 'top');
  member(k.draw, k.m, L.plain, 'silver', [x, 0.66, Z], [x, 1.3, Z], 0.09);
  turned(cloth(), 1.2, look ? 0.5 : 0.76, 0.24, 1.48);
  turned(black(), 2.66, 0.27, 0.27, 0.13);
  turned(cloth(), 2.78, 0.24, 0.41, 0.86);
  turned(cloth(), 3.64, 0.41, 0.13, 0.22, 'top');
  turned(skin(), 3.85, 0.1, 0.09, 0.26);
  skin().sphereAt(w.x, new THREE.Vector3(x, 4.37, Z).applyMatrix4(k.m).y, w.z, 0.23, 0.3, 0.23, 8, 5);
  member(k.draw, k.m, L.plain, 'cream', [x - 0.38, 3.62, Z], [x - 0.62, 2.92, Z + 0.04], 0.12);
  member(k.draw, k.m, L.plain, 'cream', [x - 0.62, 2.92, Z + 0.04], [x - 0.58, 2.2, Z + 0.12], 0.1);
  member(k.draw, k.m, L.plain, 'cream', [x + 0.38, 3.62, Z], [x + 0.76, 3.08, Z + 0.04], 0.12);
  member(k.draw, k.m, L.plain, 'cream', [x + 0.76, 3.08, Z + 0.04], [x + 0.3, 2.74, Z + 0.12], 0.1);
  if (look) { turned(black(), 4.55, 0.46, 0.44, 0.06, 'top'); turned(black(), 4.6, 0.25, 0.2, 0.24, 'top'); }
}

/**
 * The glass front the atrium route goes through: four tall bays of dark shop glass in steel frames with a transom, door handles,
 * a painted name band across them, glints, and behind the panes the shop's lit displays. After: shards and bent frame.
 */
function skylightGlass(k: Kit): void {
  const { W, Hh, rnd } = k.d;
  const bays = 4;
  const bay = W / bays;
  const transom = Hh * 0.68;
  const quads: number[][] = [];
  for (let i = 0; i < bays; i++) {
    const x0 = -W / 2 + i * bay + 0.18; const x1 = x0 + bay - 0.36;
    for (const [y0, y1] of [[0.45, transom - 0.16], [transom + 0.16, Hh - 0.3]] as const) {
      quads.push(corners(k.m, [[x0, y0, 0], [x1, y0, 0], [x0, y1, 0], [x1, y1, 0]]));
      // two raking glints on each pane, on both faces of the glass
      for (const [at0, len, wd] of [[0.14, 0.62, 0.07], [0.3, 0.42, 0.028]] as const) {
        const ax = x0 + (x1 - x0) * at0; const run = Math.min((x1 - x0) * 0.4, (y1 - y0) * 0.5) * len * 1.4;
        for (const z of [-0.03, 0.03]) member(k.draw, k.m, L.plain, 'white', [ax, y0 + (y1 - y0) * 0.14, z], [ax + run, y0 + (y1 - y0) * (0.14 + len), z], wd, 0.012);
      }
    }
    // door pulls and the kick plate
    for (const e of [-1, 1]) member(k.draw, k.m, L.plain, 'silver', [(x0 + x1) / 2 + e * 0.35, 1.6, 0.18], [(x0 + x1) / 2 + e * 0.35, 3.2, 0.18], 0.12);
    part(k.draw, k.m, L.plain, 'steel', (x0 + x1) / 2, 0.62, 0.05, x1 - x0, 0.36, 0.12);
    // a lit display behind every other pane
    if (i % 2 === 0) dressForm(k, (x0 + x1) / 2 + (rnd() - 0.5) * 1.4, i === 0 ? 0 : 1);
  }
  k.extra.push(paneMesh(k.d.ctx, quads, 'destructible:kowloon:glass'));
  // the frame: heavy dark steel uprights and rails, a thin lit line only round the outside
  for (let i = 0; i <= bays; i++) part(k.draw, k.m, L.plain, 'charcoal', -W / 2 + i * bay, Hh / 2, 0, i === 0 || i === bays ? 0.5 : 0.34, Hh, 0.46);
  for (const [y, h] of [[0.2, 0.44], [transom, 0.3], [Hh - 0.14, 0.34]] as const) part(k.draw, k.m, L.plain, 'charcoal', 0, y, 0, W, h, 0.44);
  for (const s of [-1, 1]) lamp(k.glow, k.m, PAL.ice, 2.4, s * (W / 2 - 0.34), Hh / 2, 0, 0.08, Hh - 0.7, 0.52);
  for (let i = 0; i < bays; i++) lamp(k.glow, k.m, PAL.cyan, 2.6, -W / 2 + (i + 0.5) * bay, Hh - 0.42, 0, bay - 1.3, 0.1, 0.5);
  // the name band across the doors
  for (const z of [-0.27, 0.27]) face(k.draw, k.m, L.signs, 'neonCyan', [-W * 0.22 * Math.sign(z), transom - 0.4, z], [W * 0.22 * Math.sign(z), transom - 0.4, z], [-W * 0.22 * Math.sign(z), transom + 0.4, z], [W * 0.22 * Math.sign(z), transom + 0.4, z], [0, 0, Math.sign(z)], [2, 3, 12, 4]);
  part(k.draw, k.m, L.hazard, 'concrete', 0, 0.06, 0, W, 0.18, 0.62);
  // after: shards floating and the bent frame
  const shards: number[][] = [];
  for (let i = 0; i < 22; i++) {
    const x = (rnd() - 0.5) * W; const z = (rnd() - 0.5) * 8; const s = 0.3 + rnd() * 0.6; const a = rnd() * TAU;
    shards.push(corners(k.m, [[x, 0.08, z], [x + Math.cos(a) * s, 0.1, z + Math.sin(a) * s], [x - Math.sin(a) * s * 0.6, 0.12, z + Math.cos(a) * s * 0.6], [x - Math.sin(a) * s * 0.6, 0.12, z + Math.cos(a) * s * 0.6]]));
  }
  k.loose.push(paneMesh(k.d.ctx, shards, 'destructible:kowloon:shards'));
  for (let i = 0; i < 7; i++) part(k.wreck, k.m, L.plain, 'charcoal', (rnd() - 0.5) * W * 0.9, 0.06, (rnd() - 0.5) * 6, 0.16, 0.12, 1.6 + rnd() * 2, rnd() * TAU, (rnd() - 0.5) * 0.2, 0);
  for (const s of [-1, 1]) part(k.wreck, k.m, L.plain, 'charcoal', s * (W / 2), Hh * 0.36, 0, 0.5, Hh * 0.72, 0.46, 0, 0, s * 0.12);
}

function planksDebris(k: Kit, paint: PaintName, n: number): void {
  const { W, Dp, rnd } = k.d;
  for (let i = 0; i < n; i++) part(k.wreck, k.m, L.planks, i % 3 === 0 ? 'bamboo' : paint, (rnd() - 0.5) * W * 0.95, 0.03 + rnd() * 0.05, (rnd() - 0.5) * Math.max(Dp, 3), 0.9 + rnd() * 1.8, 0.09, 0.2 + rnd() * 0.18, rnd() * TAU, (rnd() - 0.5) * 0.14, (rnd() - 0.5) * 0.14);
  for (let i = 0; i < 4; i++) part(k.wreck, k.m, L.awning, i % 2 ? 'red' : 'blue', (rnd() - 0.5) * W, 0.02, (rnd() - 0.5) * 3, 0.8 + rnd(), 0.05, 0.7 + rnd(), rnd() * TAU);
}

/** The stall front's two glows (light between and behind its boards, and the splits). Every (colour, intensity) pair is a mesh. */
const BOARD_GLOW = 0.95;
const SPLIT_GLOW = 1.7;

/** The cracked stall front that hides the back lane. */
function alleyPanel(k: Kit): void {
  const { W, Hh, Dp, rnd } = k.d;
  const h = Hh - 0.35;
  // the boards, each of its own width and lean, standing on a sill over the stilts, with the room's light in the gaps between
  // them (seen from either side); one board has gone and one has sprung from its nails at the foot
  const foot = 0.56;
  let n = 0;
  for (let x = -W / 2; x < W / 2 - 0.1; n++) {
    const w = Math.min(W / 2 - x, 0.5 + rnd() * 0.42);
    const gap = rnd() < 0.34 ? 0.14 : 0.06;
    const paint: PaintName = rnd() < 0.3 ? 'rust' : 'timber';
    const tall = h - foot - rnd() * 0.3; const lean = (rnd() - 0.5) * 0.025; const sag = rnd() * 0.08;
    if (n === 7) {
      // the missing board: a stub at the top and at the bottom, the dim room between them
      lamp(k.glow, k.m, PAL.amber, BOARD_GLOW, x + (w - gap) / 2, foot + tall * 0.5, -0.12, w - gap - 0.1, tall * 0.62, 0.04);
      part(k.draw, k.m, L.planks, paint, x + (w - gap) / 2, h - 0.42 - sag, 0.02, w - gap, 0.6, 0.2, 0, 0, 0.05);
      part(k.draw, k.m, L.planks, paint, x + (w - gap) / 2, foot + 0.24, 0.02, w - gap, 0.48, 0.2, 0, 0, -0.09);
    } else if (n === 2) {
      part(k.draw, k.m, L.planks, paint, x + (w - gap) / 2 - 0.2, foot + tall / 2 - 0.06, 0.34, w - gap, tall, 0.14, 0, -0.17, -0.13);
      lamp(k.glow, k.m, PAL.amber, BOARD_GLOW, x + (w - gap) / 2 + 0.12, foot + tall * 0.34, -0.12, (w - gap) * 0.6, tall * 0.52, 0.04);
    } else part(k.draw, k.m, L.planks, paint, x + (w - gap) / 2, foot + tall / 2 - sag, rnd() * 0.06, w - gap, tall, 0.2, 0, 0, lean);
    x += w;
    if (x < W / 2 - 0.2) lamp(k.glow, k.m, PAL.amber, BOARD_GLOW, x - gap / 2, foot + (h - foot) * 0.44, -0.02, gap * 0.7, (h - foot) * 0.76, 0.04);
  }
  // the sill, the stilts under it that stand in the flood, and their cross bracing
  part(k.draw, k.m, L.planks, 'brick', 0, foot - 0.12, 0.16, W + 0.3, 0.3, 0.36);
  const PILES = [-W / 2 + 0.14, -W / 4, 0, W / 4, W / 2 - 0.14];
  for (const x of PILES) part(k.draw, k.m, L.planks, 'timber', x, -0.55, 0.2, 0.26, 1.9, 0.28, 0, 0, (x / W) * 0.05);
  for (let i = 0; i < PILES.length - 1; i++) member(k.draw, k.m, L.planks, 'brick', [PILES[i]!, i % 2 ? 0.34 : -0.4, 0.3], [PILES[i + 1]!, i % 2 ? -0.4 : 0.34, 0.3], 0.16, 0.09);
  // the back of the front: battens, a shelf of jars and baskets, and a boarded return to the bank beside it
  for (const y of [0.55, h - 0.75]) part(k.draw, k.m, L.planks, 'brick', 0, y, -0.18, W - 0.2, 0.28, 0.14);
  member(k.draw, k.m, L.planks, 'brick', [W / 2 - 0.4, 0.7, -0.2], [-0.2, h - 0.9, -0.2], 0.26, 0.12);
  part(k.draw, k.m, L.planks, 'timber', -W * 0.22, 2.15, -0.46, W * 0.42, 0.12, 0.56);
  for (let i = 0; i < 6; i++) part(k.draw, k.m, i % 3 ? L.planks : L.corrugated, (['bamboo', 'teal', 'brick', 'cream'] as const)[i % 4]!, -W * 0.4 + i * 0.58, 2.45 + (i % 2) * 0.06, -0.46, 0.38, 0.5 - (i % 2) * 0.14, 0.36, rnd() * 0.5);
  for (let x = -W / 2 - 1.55; x < -W / 2 - 0.2; x += 0.52) part(k.draw, k.m, L.planks, x < -W / 2 - 1 ? 'brick' : 'rust', x + 0.26, h / 2 - 0.2 - rnd() * 0.3, -0.08, 0.46, h - 0.3 - rnd() * 0.4, 0.16, 0, 0, (rnd() - 0.5) * 0.05);
  member(k.draw, k.m, L.planks, 'timber', [-W / 2 - 1.55, h - 0.7, 0.06], [-W / 2, h - 0.5, 0.06], 0.22, 0.1);
  // the split the eye is led to: a thin ragged crack wandering up the boards, forking as it goes, the room's light low in it
  const split = (pts: ReadonlyArray<readonly [number, number]>, w: number): void => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i]!; const [bx, by] = pts[i + 1]!;
      const t = w * (1 - (0.55 * i) / pts.length);
      lamp(k.glow, k.m, PAL.sodium, SPLIT_GLOW, (ax + bx) / 2, (ay + by) / 2, 0.17, t, Math.hypot(bx - ax, by - ay) + t * 0.6, 0.03, 0, 0, -Math.atan2(bx - ax, by - ay));
    }
  };
  split([[-0.28, 0.62], [-0.16, 0.94], [-0.24, 1.1], [0.06, 1.52], [0.02, 1.84], [0.1, 1.9], [-0.04, 2.34], [0.2, 2.62], [0.16, 2.98], [0.3, h - 0.22]], 0.085);
  split([[0.06, 1.52], [0.42, 1.66], [0.55, 1.94], [0.84, 2.04]], 0.045);
  split([[-0.04, 2.34], [-0.38, 2.46], [-0.5, 2.74]], 0.042);
  split([[-0.16, 0.94], [-0.52, 1.08], [-0.62, 1.34]], 0.038);
  member(k.draw, k.m, L.planks, 'timber', [-W / 2 + 0.2, 0.7, 0.22], [W / 2 - 0.2, h - 0.8, 0.22], 0.34, 0.14);
  member(k.draw, k.m, L.planks, 'rust', [-W / 2 + 0.2, h - 1.5, 0.24], [-0.6, h - 1.2, 0.24], 0.3, 0.12);
  // counter, goods, posts, the striped awning and its lanterns
  part(k.draw, k.m, L.planks, 'brick', -W * 0.27, 0.72, 0.62, W * 0.36, 0.24, 0.8);
  part(k.draw, k.m, L.shopfront, 'cream', -W * 0.27, 0.33, 0.99, W * 0.36, 0.6, 0.06);
  for (let i = 0; i < 6; i++) part(k.draw, k.m, L.planks, i % 2 ? 'bamboo' : 'rust', -W * 0.42 + i * 0.5, 1.04, 0.55 + rnd() * 0.3, 0.34, 0.34 + rnd() * 0.2, 0.34, rnd());
  for (const s of [-1, 1]) part(k.draw, k.m, L.planks, 'brick', s * (W / 2 - 0.12), Hh / 2, 0.1, 0.28, Hh, 0.34);
  part(k.draw, k.m, L.awning, 'green', 0, Hh - 0.12, 0.72, W + 0.2, 0.1, 1.7, 0, 0.24);
  part(k.draw, k.m, L.signs, 'neonGreen', 0, Hh - 0.04, -0.1, W * 0.6, 0.06, 0.3);
  for (let i = 0; i < 5; i++) { const p = new THREE.Vector3(W * 0.06 + i * 0.72, Hh - 0.72 - (i % 2) * 0.22, 1.35).applyMatrix4(k.m); lantern(k.glow, k.draw, p.x, p.y, p.z, PAL.green, 0.27); }
  void Dp;
  planksDebris(k, 'timber', 16);
  stallHouseWreck(k);
}

/**
 * What is left of the stall's upper storey once the boards under it give way (../secrets/alley drops it): roof sheets and a slab
 * of its shuttered wall lying awash, floor beams, a corner post sticking up and its green lanterns bobbing. All of it low.
 */
function stallHouseWreck(k: Kit): void {
  const { W, rnd } = k.d;
  const sheet = (x: number, z: number, w: number, d: number, yaw: number): void => part(k.wreck, k.m, L.corrugated, 'green', x, 0.12, z, w, 0.1, d, yaw, 0.06, -0.08);
  sheet(-W * 0.58, -1.9, 3.1, 2.1, 0.5);
  sheet(W * 0.4, 1.8, 2.7, 1.8, -0.7);
  sheet(W * 0.12, -3.0, 1.9, 1.5, 1.2);
  part(k.wreck, k.m, L.shophouse, 'rose', -W * 0.12, 0.1, 2.5, 3.2, 0.14, 2.1, -0.28, -0.05, 0.04);
  part(k.wreck, k.m, L.shophouse, 'cream', W * 0.48, 0.08, -1.7, 2.0, 0.14, 1.7, 0.9, 0.06, 0.03);
  for (let i = 0; i < 5; i++) part(k.wreck, k.m, L.planks, 'brick', (rnd() - 0.5) * W * 1.15, 0.14 + rnd() * 0.12, (rnd() - 0.5) * 5, 2.4 + rnd() * 1.7, 0.24, 0.28, rnd() * TAU, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.16);
  part(k.wreck, k.m, L.planks, 'timber', -W / 2 - 0.9, 0.32, 0.9, 0.32, 1.0, 0.32, 0, 0.55, 0.2);
  for (let i = 0; i < 3; i++) {
    const p = at(k.m, -W * 0.34 + i * 1.9 + rnd() * 0.8, 0.16, -1.1 - rnd() * 1.6);
    k.wreck.cyl(L.plain, 'neonGreen', p[0], p[1], p[2], 0.3, 0.3, 0.36, 8, 'top');
    k.wreck.cyl(L.plain, 'black', p[0], p[1] + 0.36, p[2], 0.2, 0.13, 0.12, 8, 'top');
  }
}

/**
 * The atrium's foyer doors: two pairs of red lacquer leaves, each glazed, with a gilt moon window (an octagon on four spokes),
 * a studded kick panel and a brass pull on the meeting stile; warm light down the outer jambs, so the meeting line between the
 * leaves stays dark and each pair reads as two doors, not as one lit box.
 */
function foyerDoors(k: Kit): void {
  const { W, Hh, rnd } = k.d;
  const h = Hh - 0.25;
  const half = W / 4;
  const quads: number[][] = [];
  const gold = (): ReturnType<Glow> => { const e = k.m.elements; return k.glow('#ffc861', 1.15, e[12]!, e[14]!); };
  type At = readonly [number, number];
  /** Flat gilt work on the face the boat comes at (+Z): a bottom-left, b bottom-right, c top-left, d top-right. */
  const gilt = (a: At, b: At, c: At, d: At, z: number): void => {
    const pts: number[] = [];
    for (const [x, y] of [a, b, c, d]) { const p = new THREE.Vector3(x, y, z).applyMatrix4(k.m); pts.push(p.x, p.y, p.z); }
    gold().grid(2, 2, pts, { flip: false });
  };
  const bar = (ax: number, ay: number, bx: number, by: number, wd: number, z: number): void => {
    const len = Math.hypot(bx - ax, by - ay); const nx = (-(by - ay) / len) * wd / 2; const ny = ((bx - ax) / len) * wd / 2;
    gilt([ax - nx, ay - ny], [bx - nx, by - ny], [ax + nx, ay + ny], [bx + nx, by + ny], z);
  };
  const stud = (x: number, y: number, r: number, z: number): void => gilt([x - r, y], [x, y - r], [x, y + r], [x + r, y], z);
  for (const s of [-1, 1]) {
    const x = s * half;
    const inner = half - 0.32;
    quads.push(corners(k.m, [[x - inner, 1.05, 0], [x + inner, 1.05, 0], [x - inner, h - 0.3, 0], [x + inner, h - 0.3, 0]]));
    for (const e of [-1, 1]) part(k.draw, k.m, L.plain, 'red', x + e * (half - 0.17), h / 2 + 0.1, 0, 0.3, h - 0.1, 0.42);
    // three brass hinges on the leaf's outer stile, where it hangs on its jamb
    for (const y of [0.95, h / 2 + 0.1, h - 0.7]) part(k.draw, k.m, L.plain, 'dragonGold', s * (W / 2 - 0.07), y, 0.25, 0.2, 0.46, 0.1);
    part(k.draw, k.m, L.plain, 'red', x, 0.6, 0, half * 2 - 0.34, 0.92, 0.2);
    part(k.draw, k.m, L.plain, 'red', x, h - 0.15, 0, half * 2 - 0.04, 0.34, 0.44);
    // the kick panel: a gilt rail along its head and three studs
    bar(x - inner, 1.02, x + inner, 1.02, 0.09, 0.135);
    for (const i of [-1, 0, 1]) stud(x + i * inner * 0.6, 0.52, 0.13, 0.115);
    // the moon window in the glass, held by a spoke to each side of the leaf's frame
    const cy = (1.05 + h - 0.3) / 2; const R = Math.min(inner * 0.74, (h - 1.35) * 0.4);
    const rim = (i: number): At => { const t = ((i + 0.5) / 8) * TAU; return [x + Math.cos(t) * R, cy + Math.sin(t) * R]; };
    for (let i = 0; i < 8; i++) { const p = rim(i); const q = rim(i + 1); bar(p[0], p[1], q[0], q[1], 0.09, 0.03); }
    const flat = R * Math.cos(TAU / 16);
    bar(x - inner, cy, x - flat, cy, 0.07, 0.03); bar(x + flat, cy, x + inner, cy, 0.07, 0.03);
    bar(x, 1.05, x, cy - flat, 0.07, 0.03); bar(x, cy + flat, x, h - 0.3, 0.07, 0.03);
    // the brass pull on the meeting stile
    const px = s * 0.17;
    stud(px, 2.0, 0.24, 0.225);
    face(k.draw, k.m, L.plain, 'black', [px - 0.11, 2.0, 0.235], [px, 1.89, 0.235], [px, 2.11, 0.235], [px + 0.11, 2.0, 0.235], [0, 0, 1], [0, 0, 0.2, 0.2]);
    lamp(k.glow, k.m, PAL.amber, 2.6, s * (W / 2 - 0.05), h / 2 + 0.1, 0.1, 0.1, h - 0.1, 0.1);
  }
  k.extra.push(paneMesh(k.d.ctx, quads, 'destructible:kowloon:glass'));
  lamp(k.glow, k.m, PAL.pink, 2.4, 0, h + 0.1, 0, W - 0.3, 0.09, 0.3);
  const shards: number[][] = [];
  for (let i = 0; i < 12; i++) { const x = (rnd() - 0.5) * W; const z = (rnd() - 0.5) * 5; const a = rnd() * TAU; shards.push(corners(k.m, [[x, 0.08, z], [x + Math.cos(a) * 0.5, 0.1, z + Math.sin(a) * 0.5], [x - Math.sin(a) * 0.35, 0.1, z + Math.cos(a) * 0.35], [x - Math.sin(a) * 0.35, 0.1, z + Math.cos(a) * 0.35]])); }
  k.loose.push(paneMesh(k.d.ctx, shards, 'destructible:kowloon:shards'));
  for (let i = 0; i < 4; i++) part(k.wreck, k.m, L.plain, 'red', (rnd() - 0.5) * W, 0.05, (rnd() - 0.5) * 4, 0.16, 0.12, 1.5 + rnd(), rnd() * TAU);
}

/**
 * A vendor's sampan swung across the channel with her stall aboard: a hull with a raked bow and a high stern and her strakes,
 * slatted crates of produce, round baskets heaped with fruit, a striped awning on bamboo posts with a lit name board under it,
 * the vendor's lantern on a pole, and an amber lamp at stem and stern. All of her stays within the layout's box.
 */
function stallBarricade(k: Kit): void {
  const { W, Hh, Dp, rnd } = k.d;
  const bw = Math.min(Dp, 2.4) / 2;
  const h = W / 2;
  const rich = !k.draw.lite;
  const awning: PaintName = rnd() < 0.5 ? 'red' : 'blue';
  // the hull lies athwart: lofted along its own Z, which is the box's X
  const turned = new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().makeRotationY(Math.PI / 2));
  /** Stations along her: x, beam factor, lift of the sheer. */
  const lines: ReadonlyArray<readonly [number, number, number]> = [[-h, 0.1, 0.72], [-h + 0.55, 0.58, 0.36], [-h + 1.35, 0.93, 0.08], [0, 1, 0], [h - 1.35, 0.95, 0.06], [h - 0.55, 0.72, 0.3], [h, 0.48, 0.6]];
  const sections: Section[] = lines.map(([x, f, lift]) => ({ z: x, pts: [[bw * f, 0.74 + lift], [bw * f * 0.94, 0.24 + lift * 0.5], [bw * f * 0.6, -0.36], [0, -0.52], [-bw * f * 0.6, -0.36], [-bw * f * 0.94, 0.24 + lift * 0.5], [-bw * f, 0.74 + lift]] }));
  loft(k.draw, turned, L.planks, 'timber', sections);
  plate(k.draw, turned, L.planks, 'rust', sections[sections.length - 1]!.pts, h - 0.04, 0.12);
  for (const side of [-1, 1]) for (let i = 0; i < lines.length - 1; i++) {
    const [x0, f0, l0] = lines[i]!; const [x1, f1, l1] = lines[i + 1]!;
    member(k.draw, k.m, L.planks, 'bamboo', [x0, 0.77 + l0, side * bw * f0], [x1, 0.77 + l1, side * bw * f1], 0.17, 0.13);
    if (rich && side > 0) member(k.draw, k.m, L.planks, 'brick', [x0, 0.26 + l0 * 0.5, bw * f0 * 0.95], [x1, 0.26 + l1 * 0.5, bw * f1 * 0.95], 0.11, 0.09);
  }
  part(k.draw, k.m, L.planks, 'bamboo', 0, 0.4, 0, W - 2.3, 0.12, bw * 1.7);
  // her warning strake toward the boats that come at her
  face(k.draw, k.m, L.hazard, 'concrete', [-h + 1.4, 0.4, bw + 0.07], [h - 1.4, 0.4, bw + 0.07], [-h + 1.4, 0.66, bw + 0.07], [h - 1.4, 0.66, bw + 0.07], [0, 0, 1], [0, 0, W - 2.8, 0.26]);
  const produce: readonly PaintName[] = ['orange', 'green', 'yellow', 'red'];
  /** A fruit in its own brighter paint (as if under the vendor's lamp). */
  const FRUIT: Partial<Record<PaintName, PaintName>> = { orange: 'fruitOrange', green: 'fruitGreen', yellow: 'fruitOrange', red: 'fruitRed' };
  const fruit = (p: [number, number, number], paint: PaintName, r: number): void => gem(k.draw.at(L.plain, FRUIT[paint]!, p[0], p[2]), p[0], p[1], p[2], r, r);
  /** A slatted crate on its base at (x, y, z); `open`: heaped with produce. */
  const crate = (x: number, y: number, z: number, size: number, yaw: number, open: boolean): void => {
    const m = new THREE.Matrix4().multiplyMatrices(k.m, frame(x, y, z, yaw));
    part(k.draw, m, L.planks, 'timber', 0, size * 0.42, 0, size, size * 0.84, size * 0.86);
    for (const e of [-1, 1]) part(k.draw, m, L.plain, 'rust', e * size * 0.47, size * 0.43, size * 0.43, 0.09, size * 0.88, 0.09);
    if (rich) for (const f of [0.2, 0.64]) part(k.draw, m, L.planks, 'bamboo', 0, size * f, size * 0.45, size * 1.02, size * 0.17, 0.05);
    if (!open) { part(k.draw, m, L.planks, 'bamboo', 0, size * 0.87, 0, size * 1.04, 0.07, size * 0.9); return; }
    const paint = produce[Math.floor(rnd() * produce.length)]!;
    for (let i = 0; i < (rich ? 4 : 2); i++) fruit(at(m, ((i % 3) - 1) * size * 0.28, size * 0.9 + (i > 2 ? 0.14 : 0), (i % 2 ? 0.14 : -0.1) * size), paint, size * 0.16);
  };
  /** A round basket heaped high. */
  const basket = (x: number, z: number, r: number, paint: PaintName): void => {
    const p = at(k.m, x, 0.45, z);
    k.draw.cyl(L.planks, 'bamboo', p[0], p[1], p[2], r * 0.68, r, 0.5, rich ? 9 : 6, 'top');
    if (rich) k.draw.cyl(L.plain, 'rust', p[0], p[1] + 0.43, p[2], r * 1.06, r * 1.06, 0.09, 9, 'none');
    k.draw.cyl(L.plain, paint, p[0], p[1] + 0.5, p[2], r * 0.86, r * 0.18, 0.26, rich ? 8 : 5, 'top');
    if (rich) for (let i = 0; i < 3; i++) fruit(at(k.m, x + Math.cos(i * 2.1) * r * 0.4, i ? 1.1 : 1.22, z + Math.sin(i * 2.1) * r * 0.4), paint, r * 0.27);
  };
  // forward: crates stacked; amidships under the awning: the counter of baskets; aft: a last crate and the cooking pot
  crate(-h + 1.55, 0.45, -0.12, 0.9, 0.16, false);
  crate(-h + 1.5, 1.24, -0.1, 0.72, -0.24, true);
  crate(-h + 2.55, 0.45, 0.28, 0.78, -0.12, true);
  basket(-W * 0.04, 0.46, 0.46, 'orange');
  basket(W * 0.12, 0.28, 0.42, 'green');
  crate(h - 1.65, 0.45, -0.2, 0.84, -0.3, true);
  if (rich) { const p = at(k.m, h - 1.5, 0.45, 0.55); k.draw.cyl(L.plain, 'black', p[0], p[1], p[2], 0.24, 0.34, 0.46, 9, 'top'); lamp(k.glow, k.m, PAL.sodium, 2.0, h - 1.5, 0.5, 0.86, 0.22, 0.12, 0.04); }
  // the awning on four posts, pitched toward the approach, its valance and the lit name board
  const ax = -W * 0.04; const aw = W * 0.56; const roof = Hh - 0.52;
  for (const e of [-1, 1]) for (const z of [-bw * 0.74, bw * 0.7]) member(k.draw, k.m, L.planks, 'bamboo', [ax + e * aw * 0.46, 0.42, z], [ax + e * aw * 0.46, roof + (z < 0 ? 0.22 : -0.16), z], 0.11);
  part(k.draw, k.m, L.awning, awning, ax, roof + 0.07, 0, aw, 0.09, bw * 1.9, 0, 0.23);
  face(k.draw, k.m, L.awning, awning, [ax - aw / 2, roof - 0.48, bw * 0.94], [ax + aw / 2, roof - 0.48, bw * 0.94], [ax - aw / 2, roof - 0.18, bw * 0.94], [ax + aw / 2, roof - 0.18, bw * 0.94], [0, 0, 1], [0, 0, aw, 0.3]);
  face(k.draw, k.m, L.signs, 'neonAmber', [ax - 0.95, roof - 0.98, bw * 0.84], [ax + 0.95, roof - 0.98, bw * 0.84], [ax - 0.95, roof - 0.5, bw * 0.84], [ax + 0.95, roof - 0.5, bw * 0.84], [0, 0, 1], [1, 2, 5, 3]);
  lamp(k.glow, k.m, PAL.lantern, 1.6, ax, roof - 0.22, bw * 0.8, aw * 0.8, 0.06, 0.08);
  // the vendor's lantern on its pole, and a lamp on a short staff at stem and stern
  const px = h - 1.05;
  member(k.draw, k.m, L.planks, 'bamboo', [px, 0.45, 0.1], [px, Hh - 0.12, 0.1], 0.13);
  member(k.draw, k.m, L.planks, 'bamboo', [px, Hh - 0.16, 0.1], [px - 0.62, Hh - 0.16, 0.5], 0.08);
  { const p = at(k.m, px - 0.62, Hh - 0.62, 0.5); lantern(k.glow, k.draw, p[0], p[1], p[2], PAL.lantern, 0.34); }
  for (const e of [-1, 1]) {
    const x = e * (h - 0.22);
    member(k.draw, k.m, L.plain, 'steel', [x, 1.0, 0], [x, 1.9, 0], 0.09);
    lamp(k.glow, k.m, PAL.amber, 3.2, x, 2.04, 0, 0.3, 0.28, 0.3);
  }
  planksDebris(k, 'timber', 10);
  for (let i = 0; i < 3; i++) { const p = at(k.m, (rnd() - 0.5) * W, -0.14, (rnd() - 0.5) * 3.4); k.wreck.cyl(L.planks, 'bamboo', p[0], p[1], p[2], 0.3, 0.42, 0.36, 7, 'top'); }
}

/**
 * A water-filled road drum standing at (x, y, z): a round shell that swells at two moulded ribs, a domed lid with its filler cap
 * and, where it floats, a dark wet line. Its radius is over the draw's six-sided limit, so it stays round.
 */
function roadDrum(draw: Draw, x: number, y: number, z: number, paint: PaintName, h: number, wet: boolean): void {
  draw.cyl(L.plain, paint, x, y, z, 0.62, 0.61, h, 12, 'none');
  draw.cyl(L.plain, paint, x, y + h, z, 0.61, 0.4, 0.16, 12, 'top');
  draw.cyl(L.plain, 'black', x, y + h + 0.16, z, 0.15, 0.12, 0.1, 6, 'top');
  if (draw.lite) return;
  for (const f of [0.5, 0.86]) draw.cyl(L.plain, paint, x, y + h * f - 0.06, z, 0.665, 0.665, 0.12, 12, 'both');
  if (wet) draw.cyl(L.plain, 'black', x, y + 0.2, z, 0.628, 0.628, 0.24, 12, 'none');
}

/** A police crash barrier: striped boards on lashed drums. */
function streetBarricade(k: Kit): void {
  const { W, Hh, rnd } = k.d;
  const n = Math.max(3, Math.round(W / 1.6));
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + ((i + 0.5) / n) * W;
    const p = new THREE.Vector3(x, -0.35, 0).applyMatrix4(k.m);
    roadDrum(k.draw, p.x, p.y, p.z, i % 2 ? 'red' : 'white', 1.34, true);
    member(k.draw, k.m, L.plain, 'steel', [x, 0.9, 0], [x, Hh - 0.25, 0], 0.14);
    if (i % 2 === 0) lamp(k.glow, k.m, PAL.amber, 3.4, x, Hh - 0.14, 0, 0.34, 0.28, 0.34);
  }
  for (const [y, h] of [[1.55, 0.55], [Hh - 0.85, 0.6]] as const) {
    face(k.draw, k.m, L.hazard, 'concrete', [-W / 2, y, 0.16], [W / 2, y, 0.16], [-W / 2, y + h, 0.16], [W / 2, y + h, 0.16], [0, 0, 1], [0, 0, W, h]);
    face(k.draw, k.m, L.hazard, 'concrete', [W / 2, y, -0.16], [-W / 2, y, -0.16], [W / 2, y + h, -0.16], [-W / 2, y + h, -0.16], [0, 0, -1], [0, 0, W, h]);
    part(k.draw, k.m, L.plain, 'white', 0, y + h + 0.04, 0, W, 0.08, 0.38);
  }
  for (let i = 0; i < 9; i++) part(k.wreck, k.m, L.hazard, 'concrete', (rnd() - 0.5) * W, 0.05, (rnd() - 0.5) * 4, 0.8 + rnd(), 0.1, 0.36, rnd() * TAU, (rnd() - 0.5) * 0.2);
  for (let i = 0; i < 3; i++) { const p = new THREE.Vector3((rnd() - 0.5) * W, -0.3, (rnd() - 0.5) * 3).applyMatrix4(k.m); roadDrum(k.wreck, p.x, p.y, p.z, i % 2 ? 'red' : 'white', 0.62, false); }
}

function bambooScaffold(k: Kit): void {
  const { W, Hh, Dp, rnd } = k.d;
  const d = Math.min(Dp, 2.6) / 2;
  const n = Math.max(3, Math.round(W / 1.7));
  for (let i = 0; i <= n; i++) {
    const x = -W / 2 + (i / n) * W;
    for (const z of [-d, d]) {
      member(k.draw, k.m, L.planks, 'bamboo', [x, -0.8, z], [x + (rnd() - 0.5) * 0.1, Hh - rnd() * 0.25, z], 0.17);
      for (let y = 1.4; y < Hh - 0.4; y += 1.75) part(k.draw, k.m, L.plain, 'black', x, y, z, 0.24, 0.22, 0.24);
    }
    member(k.draw, k.m, L.planks, 'bamboo', [x, Hh - 0.4, -d], [x, Hh - 0.4, d], 0.11);
  }
  let level = 0;
  for (let y = 1.4; y < Hh - 0.4; y += 1.75, level++) {
    for (const z of [-d, d]) member(k.draw, k.m, L.planks, 'bamboo', [-W / 2, y, z], [W / 2, y, z], 0.14);
    if (level % 2 === 0) part(k.draw, k.m, L.planks, 'timber', (rnd() - 0.5) * 1.2, y + 0.13, 0, W * 0.72, 0.09, d * 1.5);
    face(k.draw, k.m, L.hazard, 'concrete', [-W / 2, y - 0.09, d + 0.1], [W / 2, y - 0.09, d + 0.1], [-W / 2, y + 0.11, d + 0.1], [W / 2, y + 0.11, d + 0.1], [0, 0, 1], [0, 0, W, 0.2]);
  }
  for (let i = 0; i < n; i += 2) member(k.draw, k.m, L.planks, 'bamboo', [-W / 2 + (i / n) * W, 0.3, d + 0.03], [-W / 2 + ((i + 1) / n) * W, Hh - 0.7, d + 0.03], 0.1);
  face(k.draw, k.m, L.awning, 'green', [-W / 2 + 0.1, Hh * 0.52, -d - 0.04], [W * 0.1, Hh * 0.52, -d - 0.04], [-W / 2 + 0.1, Hh - 0.5, -d - 0.04], [W * 0.1, Hh - 0.5, -d - 0.04], [0, 0, 1], [0, 0, W * 0.6, Hh * 0.5]);
  for (const x of [-W / 2, 0, W / 2]) lamp(k.glow, k.m, PAL.amber, 3.4, x, Hh - 0.12, d, 0.28, 0.26, 0.28);
  lamp(k.glow, k.m, PAL.sodium, 2.4, W * 0.24, Hh * 0.55, d + 0.06, 0.9, 0.14, 0.08);
  planksDebris(k, 'bamboo', 18);
}

function cargoRaft(k: Kit): void {
  const { W, Hh, Dp, rnd } = k.d;
  part(k.draw, k.m, L.corrugated, 'orange', 0, 0.18, 0, W * 0.98, 0.34, Dp * 0.9);
  for (const s of [-1, 1]) {
    for (let x = -W / 2 + 0.9; x < W / 2 - 0.6; x += 1.75) {
      const p = new THREE.Vector3(x - 0.65, -0.16, s * Dp * 0.46).applyMatrix4(k.m);
      k.draw.at(L.plain, 'blue', p.x, p.z).cyl(new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().compose(new THREE.Vector3(x - 0.65, -0.16, s * Dp * 0.46), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)), new THREE.Vector3(1, 1, 1))), 0.42, 0.42, 1.3, 9, 'both');
    }
    lamp(k.glow, k.m, PAL.amber, 3.2, s * (W / 2 - 0.2), Hh - 0.14, 0, 0.3, 0.28, 0.3);
    member(k.draw, k.m, L.plain, 'steel', [s * (W / 2 - 0.2), 0.3, 0], [s * (W / 2 - 0.2), Hh - 0.25, 0], 0.12);
  }
  for (let x = -W / 2 + 1.1; x < W / 2 - 1; x += 1.5) {
    const h = 0.45 + rnd() * (Hh - 0.8);
    part(k.draw, k.m, rnd() < 0.5 ? L.planks : L.corrugated, (['timber', 'rust', 'green', 'red', 'grey'] as const)[Math.floor(rnd() * 5)]!, x, 0.35 + h / 2, (rnd() - 0.5) * Dp * 0.3, 1.1, h, 1.2 + rnd() * 0.8, (rnd() - 0.5) * 0.4);
  }
  member(k.draw, k.m, L.plain, 'black', [-W / 2 + 0.4, 0.5, Dp * 0.28], [W / 2 - 0.4, 0.9, -Dp * 0.2], 0.07);
  planksDebris(k, 'rust', 12);
}

function craneFooting(k: Kit): void {
  const { W, Hh, Dp, rnd } = k.d;
  part(k.draw, k.m, L.plain, 'concreteWarm', 0, Hh * 0.3, 0, W, Hh * 0.68, Dp);
  part(k.draw, k.m, L.plain, 'concrete', 0, Hh * 0.72, 0, W * 0.76, Hh * 0.3, Dp * 0.84);
  face(k.draw, k.m, L.hazard, 'concrete', [-W / 2, 0.4, Dp / 2 + 0.03], [W / 2, 0.4, Dp / 2 + 0.03], [-W / 2, 1.5, Dp / 2 + 0.03], [W / 2, 1.5, Dp / 2 + 0.03], [0, 0, 1], [0, 0, W, 1.1]);
  for (const s of [-1, 1]) {
    part(k.draw, k.m, L.plain, 'craneYellow', s * W * 0.26, Hh * 0.9, 0, 0.8, Hh * 0.18, 0.8);
    lamp(k.glow, k.m, PAL.amber, 3.4, s * (W / 2 - 0.3), Hh * 0.7, Dp / 2, 0.34, 0.34, 0.14);
  }
  for (let i = 0; i < 10; i++) { const x = (rnd() - 0.5) * W * 0.7; const z = (rnd() - 0.5) * Dp * 0.7; member(k.draw, k.m, L.plain, 'rust', [x, Hh * 0.86, z], [x + (rnd() - 0.5) * 0.7, Hh - 0.02, z + (rnd() - 0.5) * 0.7], 0.08); }
  for (let i = 0; i < 9; i++) { const s = 0.5 + rnd() * 0.7; part(k.wreck, k.m, L.plain, 'concrete', (rnd() - 0.5) * W, 0.02, (rnd() - 0.5) * Dp * 1.5, s * 1.3, s * 0.7, s, rnd() * TAU, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5); }
}

/** Builds Kowloon's look for a smashable: the standing prop and its wreckage. */
export function kowloonDestructibleLook(d: DestructibleLookSite): DestructibleLook {
  const body = looseDraw(d.ctx); const wreck = looseDraw(d.ctx);
  const k: Kit = { d, draw: body.draw, wreck: wreck.draw, glow: (color, intensity) => d.sink.emissive(color, intensity), m: d.F.base.clone(), extra: [], loose: [] };
  const { def } = d;
  if (def.kind === 'masonry') { if (def.branch === 1) skylightGlass(k); else craneFooting(k); }
  else if (def.kind === 'barricade') {
    if (def.branch === 0 && Math.abs(def.s - 2676) < 3) alleyPanel(k);
    else if (def.branch === 1) foyerDoors(k);
    else if (def.branch === 0 && (def.s < 600 || def.s > 4600)) streetBarricade(k);
    else stallBarricade(k);
  } else if (def.kind === 'scaffold') bambooScaffold(k);
  else cargoRaft(k);
  const a = body.build('destructible:kowloon:city'); const b = wreck.build('destructible:kowloon:wreck');
  return { body: [...(a ? [a] : []), ...k.extra], debris: [...(b ? [b] : []), ...k.loose] };
}
