/**
 * KOWLOON'S OWN LOOKS FOR THE SHARED RAMPS (opt-in from ../../dynamic/ramps.ts). Each keeps the physics footprint exactly: the
 * deck is the wedge plane, everything laid on it stands no more than 4.5 cm proud and nothing sinks it (what the boat runs on is
 * what is seen), and nothing of the ramp reaches beyond its width but low kerbs, struts under the water and wreckage that stays
 * beneath the deck. (The shared stone ramp's wing walls ran 30-40 m across the channel here.)
 *
 *   stone, s 764    a steel highway off-ramp tipped into the flood: asphalt deck, side girders, braced piles, a lit lip
 *   stone, s 1024   a slab of the collapsed flyover: lane paint, broken thick edges, bent reinforcing bar
 *   railcar         two derailed metro cars lying on their sides: lit windows, doors, bogies; after the collapse, the
 *                   monorail's fallen track beam with its rails
 *   wood            a floating shipping container, its corrugated lid the deck
 *   barge           a section of the freighter's hatch deck: plate, painted edges, coamings, a lit lip
 */
import * as THREE from 'three/webgpu';
import type { RampDef } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import type { RibbonBatch, Sink, LFrame } from '../../dynamic/propGeo';
import { L, looseDraw, staticDraw, type Draw, type LayerId, type PaintName } from '../city/draw';
import { face, lamp, member, part, type Glow } from '../city/models';
import { PAL } from '../kit';

export interface RampLookSite {
  ctx: BuildContext;
  def: RampDef;
  sink: Sink;
  F: LFrame;
  rnd: () => number;
  W: number; L: number; H: number;
  extras: THREE.Object3D[];
  lamps: Array<{ x: number; y: number; z: number; color: string }>;
  foam: RibbonBatch;
}

interface Kit {
  r: RampLookSite;
  draw: Draw;
  glow: Glow;
  m: THREE.Matrix4;
  /** Height of the deck plane at local z. */
  y(z: number): number;
}

/** A strip of the deck plane between lateral x0 and x1 and along z0 > z1, lifted `lift`. UVs: u up the slope, v across. */
function deck(k: Kit, layer: LayerId, paint: PaintName, x0: number, x1: number, z0: number, z1: number, lift = 0, u0 = 0, v0 = 0): void {
  face(k.draw, k.m, layer, paint, [x0, k.y(z0) + lift, z0], [x0, k.y(z1) + lift, z1], [x1, k.y(z0) + lift, z0], [x1, k.y(z1) + lift, z1], [0, 1, 0], [u0, v0, u0 + (z0 - z1), v0 + (x1 - x0)]);
}

/** A vertical side face at x (facing sign `s`) from `hi` below the deck to `lo` below it, following the slope. */
function flank(k: Kit, layer: LayerId, paint: PaintName, x: number, s: 1 | -1, hi: number, lo: number, z0: number, z1: number, v0 = 0, v1 = hi - lo, u0 = 0): void {
  const a: [number, number, number] = [x, k.y(z0) - lo, z0]; const b: [number, number, number] = [x, k.y(z1) - lo, z1];
  const c: [number, number, number] = [x, k.y(z0) - hi, z0]; const d: [number, number, number] = [x, k.y(z1) - hi, z1];
  face(k.draw, k.m, layer, paint, a, b, c, d, [s, 0, 0], [u0, v0, u0 + (z0 - z1), v1]);
}

/** The face under the lip (looking forward, away from the approach) and the one at the foot. */
function ends(k: Kit, layer: LayerId, paint: PaintName, half: number, depth: number): void {
  const { L: len } = k.r;
  for (const [z, n] of [[-len / 2, -1], [len / 2, 1]] as const) {
    const top = k.y(z) - 0.02;
    face(k.draw, k.m, layer, paint, [-half * n, top - depth, z], [half * n, top - depth, z], [-half * n, top, z], [half * n, top, z], [0, 0, n], [0, 0, half * 2, depth]);
  }
}

/** Lit edge strips beside the deck, a lit lip bar under the lip edge and approach lamps: the ramp reads from 150 m. */
function lights(k: Kit, edge: string, lip: string, w: number, broken = false): void {
  const { L: len, H, rnd } = k.r;
  const slope = Math.atan2(H, len);
  const run = Math.hypot(len, H);
  for (const s of [-1, 1]) {
    if (!broken) lamp(k.glow, k.m, edge, 3.0, s * (w + 0.2), H / 2 - 0.06, 0, 0.16, 0.16, run, 0, slope);
    // on wreckage the edge is lit in bent, separate lengths
    else for (let z = len / 2 - 1.2; z > -len / 2 + 1; z -= 2.7) lamp(k.glow, k.m, edge, 3.0, s * (w + 0.2 + rnd() * 0.18), k.y(z) - 0.05, z, 0.16, 0.14, 1.7 + rnd() * 0.5, (rnd() - 0.5) * 0.14, slope + (rnd() - 0.5) * 0.06);
    for (let z = len / 2 - 0.8; z > -len / 2; z -= len / 4) lamp(k.glow, k.m, PAL.ice, 3.6, s * (w + 0.2), k.y(z) + 0.1, z, 0.3, 0.18, 0.3);
    const p = new THREE.Vector3(s * (w + 0.4), H + 0.2, -len / 2 + 0.4).applyMatrix4(k.m);
    k.r.lamps.push({ x: p.x, y: p.y + 0.4, z: p.z, color: lip });
  }
  // the lit lip, in separate short tubes: the edge is marked from end to end without becoming a bar
  const n = Math.max(3, Math.round((w * 2) / 2.6));
  for (let i = 0; i < n; i++) lamp(k.glow, k.m, lip, 3.4, ((i + 0.5) / n - 0.5) * w * 2, H - 0.16, -len / 2 - 0.08, (w * 2 / n) * 0.56, 0.2, 0.12);
}

/** Foam where the ramp cuts the water: down both flanks and across the lip. */
function wake(k: Kit, w: number): void {
  const { L: len } = k.r;
  const e = k.m.elements;
  const line = (pts: Array<[number, number]>): void => {
    const P = new Float32Array(pts.length * 3); const S = new Float32Array(pts.length * 3);
    const v = new THREE.Vector3();
    pts.forEach(([x, z], i) => {
      v.set(x, 0.06, z).applyMatrix4(k.m);
      P.set([v.x, v.y, v.z], i * 3);
      const along = Math.abs((pts[pts.length - 1]![0] - pts[0]![0])) > Math.abs(pts[pts.length - 1]![1] - pts[0]![1]);
      const sx = along ? 0 : 0.7; const sz = along ? 0.7 : 0;
      S.set([e[0]! * sx + e[8]! * sz, 0, e[2]! * sx + e[10]! * sz], i * 3);
    });
    k.r.foam.add(P, S, 0.5);
  };
  for (const s of [-1, 1]) line([[s * (w + 0.4), len / 2], [s * (w + 0.5), 0], [s * (w + 0.4), -len / 2]]);
  line([[-w - 0.4, -len / 2 - 0.5], [0, -len / 2 - 0.8], [w + 0.4, -len / 2 - 0.5]]);
}

/** The highway off-ramp tipped into the flood. */
function offRamp(k: Kit): void {
  const { W, L: len, H } = k.r;
  const w = W / 2;
  deck(k, L.deck, 'asphalt', -w, w, len / 2, -len / 2, 0, 0, 0.5);
  for (const s of [-1, 1] as const) {
    // the I girder along the edge: web, bottom flange, stiffeners, a low kerb beside the deck
    flank(k, L.hull, 'steel', s * w, s, 0.02, 1.2, len / 2, -len / 2);
    for (let z = len / 2 - 0.6; z > -len / 2; z -= 1.7) part(k.draw, k.m, L.plain, 'steel', s * (w + 0.07), k.y(z) - 0.66, z, 0.14, 1.02, 0.14);
    const slope = Math.atan2(H, len); const run = Math.hypot(len, H);
    part(k.draw, k.m, L.plain, 'steel', s * (w + 0.1), H / 2 - 1.24, 0, 0.36, 0.14, run, 0, slope);
    part(k.draw, k.m, L.hazard, 'concrete', s * (w + 0.18), H / 2 - 0.24, 0, 0.26, 0.22, run, 0, slope);
    // piles and braces down into the water
    for (let z = len / 2 - 3; z > -len / 2; z -= 4.6) {
      const top = k.y(z) - 1.25;
      member(k.draw, k.m, L.plain, 'rust', [s * (w - 0.5), top, z], [s * (w - 0.5), -3, z], 0.5);
      if (top > 0.6) member(k.draw, k.m, L.plain, 'rust', [s * (w - 0.5), top - 0.1, z], [-s * (w - 0.5), -0.2, z], 0.2);
    }
  }
  for (let z = len / 2 - 3; z > -len / 2; z -= 4.6) part(k.draw, k.m, L.plain, 'steel', 0, k.y(z) - 0.62, z, W - 0.2, 0.5, 0.3);
  ends(k, L.hazard, 'concrete', w, 1.2);
  // painted guidance on the deck, a hair proud of the plane
  for (let z = len / 2 - 3.4; z > -len / 2 + 2; z -= 4.2) for (const m of [-1, 1]) {
    const slope = Math.atan2(H, len);
    lamp(k.glow, k.m, PAL.amber, 2.2, m * 1.05, k.y(z + 0.25) + 0.012, z + 0.25, 0.34, 0.012, 2.4, m * 0.66, ...onDeck(slope, m * 0.66));
  }
  lights(k, PAL.cyan, PAL.pink, w);
  wake(k, w);
}

/** A slab of the collapsed flyover lying from the water up to its broken end: cracked concrete, holes down to the bar mat. */
function slabRamp(k: Kit): void {
  const { W, L: len, H, rnd } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  // the running surface in broken pieces of pale concrete, with what asphalt still sticks to it; the cracks wide, dark and wandering
  const paints: PaintName[] = ['rubble', 'rubbleGrey', 'rubble', 'concrete', 'rubbleGrey', 'wet'];
  const rows = 6; const cols = 3;
  const xAt: number[][] = [];
  for (let i = 0; i <= rows; i++) xAt.push(Array.from({ length: cols + 1 }, (_, j) => (j === 0 ? -w : j === cols ? w : -w + (W * j) / cols + (rnd() - 0.5) * 2.2)));
  const zAt: number[][] = [];
  for (let i = 0; i <= rows; i++) zAt.push(Array.from({ length: cols + 1 }, () => (i === 0 ? len / 2 : i === rows ? -len / 2 : len / 2 - (len * i) / rows + (rnd() - 0.5) * 2.1)));
  const corner = (i: number, j: number): [number, number, number] => [xAt[i]![j]!, k.y(zAt[i]![j]!) + 0.004, zAt[i]![j]!];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const p = paints[(i * 2 + j * 3 + Math.floor(rnd() * 2)) % paints.length]!;
      const u = rnd() * 8; const v = rnd() * 8;
      face(k.draw, k.m, p === 'wet' ? L.deck : L.plain, p, corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1), [0, 1, 0], [u, v, u + len / rows, v + W / cols]);
    }
  }
  const crack = (a: [number, number, number], b: [number, number, number], wd: number): void => {
    const mid: [number, number] = [(a[0] + b[0]) / 2 + (rnd() - 0.5) * 1.2, (a[2] + b[2]) / 2 + (rnd() - 0.5) * 1.2];
    const m: [number, number, number] = [mid[0], k.y(mid[1]) + 0.004, mid[1]];
    for (const [p, q] of [[a, m], [m, b]] as const) member(k.draw, k.m, L.plain, 'black', [p[0], p[1] + 0.012, p[2]], [q[0], q[1] + 0.012, q[2]], wd, 0.016);
  };
  for (let i = 1; i < rows; i++) for (let j = 0; j < cols; j++) crack(corner(i, j), corner(i, j + 1), 0.16 + rnd() * 0.24);
  for (let j = 1; j < cols; j++) for (let i = 0; i < rows; i++) crack(corner(i, j), corner(i + 1, j), 0.12 + rnd() * 0.18);
  // three holes where the concrete is gone: a dark pit with the bar mat across it and pale rubble round its edge
  for (const [cx, cz, sc] of [[-w * 0.5, len * 0.14, 1], [w * 0.44, -len * 0.16, 1.1], [-w * 0.12, -len * 0.33, 0.75]] as const) {
    deck(k, L.plain, 'black', cx - 1.1 * sc, cx + 1.2 * sc, cz + 1.5 * sc, cz - 1.6 * sc, 0.012);
    for (let i = -3; i <= 3; i++) {
      member(k.draw, k.m, L.plain, 'orange', [cx + i * 0.34 * sc, k.y(cz + 1.8 * sc) + 0.006, cz + 1.8 * sc], [cx + i * 0.34 * sc + (rnd() - 0.5) * 0.3, k.y(cz - 1.8 * sc) + 0.006, cz - 1.8 * sc], 0.07);
      const bz = cz + i * 0.44 * sc; const bend = (rnd() - 0.5) * 0.35;
      member(k.draw, k.m, L.plain, 'rust', [cx - 1.35 * sc, k.y(bz) + 0.01, bz], [cx + 1.4 * sc, k.y(bz + bend) + 0.01, bz + bend], 0.065);
    }
    for (let i = 0; i < 11; i++) {
      const t = (i / 11) * Math.PI * 2;
      const x = cx + Math.cos(t) * (1.3 + rnd() * 0.3) * sc; const z = cz + Math.sin(t) * (1.65 + rnd() * 0.35) * sc;
      const deep = 0.09 + rnd() * 0.1; const sx = 0.28 + rnd() * 0.5; const sz = 0.28 + rnd() * 0.5; const turn = rnd() * 3;
      part(k.draw, k.m, L.plain, i % 2 ? 'rubble' : 'rubbleGrey', x, k.y(z) + 0.038 - deep / 2, z, sx, deep, sz, turn, ...onDeck(slope, turn));
    }
  }
  // what is left of the road paint, broken and shifted from piece to piece
  for (let i = 0; i < rows; i++) {
    const z = len / 2 - (len * (i + 0.5)) / rows; const shift = (rnd() - 0.5) * 0.9;
    if (z < -len / 2 + 2) continue;
    for (const x of [-w + 0.75, w - 0.75]) lamp(k.glow, k.m, PAL.amber, 1.4, x + shift * 0.6, k.y(z) + 0.034, z, 0.19, 0.012, 1.2 + rnd(), shift * 0.2, slope);
    if (i % 2 === 0) lamp(k.glow, k.m, PAL.ice, 1.2, shift, k.y(z) + 0.034, z, 0.24, 0.012, 1.4, shift * 0.28, slope);
  }
  for (const s of [-1, 1] as const) {
    // the slab's edge: broken off in ragged teeth that stand out sideways at all lengths, bars bent out of the breaks
    for (let z = len / 2; z > -len / 2 + 0.1;) {
      const step = Math.min(z + len / 2, 1.3 + rnd() * 2.1);
      const deep = 0.7 + rnd() * 0.9;
      flank(k, L.plain, rnd() < 0.5 ? 'concreteWarm' : 'concrete', s * (w + rnd() * 0.1), s, 0.02, deep, z, z - step, rnd() * 5, undefined, rnd() * 8);
      const reach = 0.25 + rnd() * 0.85;
      const tz = z - step * (0.25 + rnd() * 0.5);
      face(k.draw, k.m, L.plain, rnd() < 0.5 ? 'rubble' : 'rubbleGrey', [s * w, k.y(z), z], [s * w, k.y(z - step), z - step], [s * (w + reach), k.y(tz) - 0.02, tz], [s * (w + 0.12), k.y(z - step) - 0.03, z - step + 0.2], [0, 1, 0], [0, 0, step, reach]);
      face(k.draw, k.m, L.plain, 'grey', [s * (w + reach), k.y(tz) - 0.03, tz], [s * w, k.y(z) - 0.5, z], [s * (w + 0.12), k.y(z - step) - 0.03, z - step + 0.2], [s * w, k.y(z - step) - 0.5, z - step], [s, -0.3, 0], [0, 0, step, 0.6]);
      if (rnd() < 0.8) {
        const mz = z - step * 0.5;
        part(k.draw, k.m, L.plain, 'concrete', s * (w + 0.7 + rnd() * 0.6), k.y(mz) - 0.75 - rnd() * 0.5, mz, 0.5 + rnd() * 0.8, 0.35 + rnd() * 0.5, 0.6 + rnd() * 1.0, rnd(), rnd() - 0.5, rnd() - 0.5);
        for (let b = 0; b < 3; b++) {
          const bz = mz + (rnd() - 0.5) * step;
          const y = k.y(bz) - 0.1 - rnd() * 0.3;
          const out: [number, number, number] = [s * (w + 0.55 + rnd() * 0.5), y + 0.05, bz + (rnd() - 0.5) * 0.5];
          member(k.draw, k.m, L.plain, 'orange', [s * w, y, bz], out, 0.08);
          member(k.draw, k.m, L.plain, 'rust', out, [s * (w + 0.8 + rnd() * 0.7), out[1] + (rnd() < 0.5 ? 0.45 : -0.8) * rnd(), out[2] + (rnd() - 0.5)], 0.075);
        }
      }
      z -= step;
    }
    // what is left of the parapet: stumps standing and leaning along the edge; and the girders under the slab
    for (let z = len / 2 - 2.4; z > -len / 2 + 2; z -= 3.6) {
      if (rnd() < 0.35) continue;
      const tall = 0.35 + rnd() * 0.4;
      part(k.draw, k.m, L.plain, rnd() < 0.5 ? 'rubble' : 'rubbleGrey', s * (w + 0.62), k.y(z) - 0.28 + tall * 0.4, z, 0.36, tall + 0.5, 0.9 + rnd() * 1.2, (rnd() - 0.5) * 0.35, slope, s * (0.15 + rnd() * 0.45));
      member(k.draw, k.m, L.plain, 'orange', [s * (w + 0.7), k.y(z) + tall * 0.7, z - 0.3], [s * (w + 0.95 + rnd() * 0.4), k.y(z) + tall + 0.35 + rnd() * 0.4, z - 0.7 - rnd() * 0.6], 0.075);
    }
    flank(k, L.plain, 'concrete', s * (w - 1.4), s, 1.0, 2.3, len / 2 - 1, -len / 2 + 0.6);
  }
  ends(k, L.plain, 'concreteWarm', w, 1.5);
  // the broken end: lumps of the slab still hanging from the lip on their bars, none above the deck line
  for (let i = 0; i < 13; i++) {
    const x = ((i + 0.5) / 13 - 0.5) * W; const drop = 0.25 + rnd() * 1.25; const out = 0.2 + rnd() * 0.85;
    part(k.draw, k.m, L.plain, i % 3 === 0 ? 'rubble' : i % 3 === 1 ? 'rubbleGrey' : 'concreteWarm', x + (rnd() - 0.5) * 0.3, H - drop - 0.2, -len / 2 - out, 0.4 + rnd() * 0.6, 0.3 + rnd() * 0.5, 0.35 + rnd() * 0.55, rnd(), rnd() - 0.5, rnd() - 0.5);
    member(k.draw, k.m, L.plain, 'orange', [x, H - 0.22, -len / 2], [x + (rnd() - 0.5) * 0.5, H - drop - 0.1, -len / 2 - out], 0.08);
    face(k.draw, k.m, L.plain, i % 2 ? 'rubble' : 'rubbleGrey', [x - W / 26, H, -len / 2], [x + W / 26, H, -len / 2], [x + (rnd() - 0.5) * 0.4, H - 0.08 - rnd() * 0.2, -len / 2 - 0.35 - rnd() * 0.75], [x + W / 26, H - 0.01, -len / 2], [0, 1, 0], [0, 0, 0.9, 0.9]);
  }
  // a leaning lamp standard that went down with it
  member(k.draw, k.m, L.plain, 'steel', [w + 1.1, -1, 2], [w + 2.6, 3.8, 0.4], 0.2);
  lamp(k.glow, k.m, PAL.amber, 3.4, w + 2.65, 3.9, 0.35, 0.7, 0.2, 0.4);
  lights(k, PAL.amber, PAL.amber, w, true);
  wake(k, w);
}

/**
 * Two cars of a derailed metro train lying on their sides in the flood, side by side, and the boat runs up them: what faces the
 * sky is the whole side of each car (roof edge rolling away at the middle, upper panel, the row of lit windows, the doors,
 * the livery stripe, the underframe), the bogies and their wheels stick out sideways into the water, the driving cab is at the
 * foot and the torn gangway ends with their tail lamps under the lip.
 */
function trainRamp(k: Kit): void {
  const { W, L: len, H, rnd } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  const foot = len / 2; const tip = -len / 2;
  /** The car side's bands across, as distance t from the middle of the ramp. */
  const T = { gut: 0.26, roof: 1.3, glass0: 2.05, glass1: 3.95, stripe: 4.5, skirt: 5.42 };
  const band = (s: 1 | -1, layer: LayerId, paint: PaintName, t0: number, t1: number, z0: number, z1: number, lift = 0, u = 0, v = 0): void => {
    deck(k, layer, paint, Math.min(s * t0, s * t1), Math.max(s * t0, s * t1), z0, z1, lift, u, v);
  };
  const pane = (s: 1 | -1, color: string, intensity: number, t0: number, t1: number, z0: number, z1: number, lift: number): void => {
    lamp(k.glow, k.m, color, intensity, s * (t0 + t1) / 2, k.y((z0 + z1) / 2) + lift, (z0 + z1) / 2, t1 - t0, 0.012, (z0 - z1) * Math.hypot(1, H / len), 0, slope);
  };
  // the seam where the two roofs are crushed together: black, a few cm down, with torn cable lying along it
  deck(k, L.plain, 'black', -T.gut, T.gut, foot, tip, -0.042);
  for (let z = foot - 1.5, i = 0; z > tip + 4; z -= 4.6, i++) {
    const x = (rnd() - 0.5) * 0.3; const x1 = (rnd() - 0.5) * 0.3;
    member(k.draw, k.m, L.plain, i % 3 === 0 ? 'orange' : 'silver', [x, k.y(z) - 0.012, z], [x1, k.y(z - 3.4) - 0.012, z - 3.4], 0.07);
  }
  for (const s of [-1, 1] as const) {
    // the roof turning away into that seam (its curve told by the paint, darker toward the middle), with its ribs
    const roll: ReadonlyArray<readonly [number, number]> = [[T.roof, 0], [0.86, 0.01], [0.54, 0.022], [T.gut, 0.042]];
    const turn: PaintName[] = ['grey', 'steel', 'charcoal'];
    for (let i = 0; i < roll.length - 1; i++) {
      const [x0, d0] = roll[i]!; const [x1, d1] = roll[i + 1]!;
      face(k.draw, k.m, L.hull, turn[i]!, [s * x0, k.y(foot) - d0, foot], [s * x0, k.y(tip) - d0, tip], [s * x1, k.y(foot) - d1, foot], [s * x1, k.y(tip) - d1, tip], [-s * (d1 - d0), x0 - x1, 0], [0, i, len, i + 1]);
    }
    for (let z = foot - 2.2; z > tip + 1; z -= 2.4) member(k.draw, k.m, L.plain, 'black', [s * T.roof, k.y(z) + 0.014, z], [s * 0.4, k.y(z) - 0.012, z], 0.13, 0.05);
    // the side of the car: panels, window band, livery, underframe
    band(s, L.hull, 'panelWhite', T.roof, T.glass0, foot, tip, 0, 0, s);
    band(s, L.plain, 'grey', T.glass0, T.glass1, foot, tip, 0.002);
    band(s, L.plain, 'busRed', T.glass1, T.stripe, foot, tip, 0.004);
    band(s, L.hull, 'panelWhite', T.stripe, T.skirt, foot, tip, 0, 3, s);
    band(s, L.plain, 'black', T.skirt, w, foot, tip, 0.002);
    band(s, L.plain, 'steel', T.roof - 0.05, T.roof + 0.06, foot, tip, 0.03);
    band(s, L.plain, 'yellow', T.stripe + 0.12, T.stripe + 0.24, foot, tip, 0.012);
    // doors in pairs of leaves, windows between them
    const doors = [foot - 7.4, foot - 15.2, foot - 23.0];
    for (const z of doors) {
      band(s, L.plain, 'black', T.roof + 0.14, T.skirt - 0.05, z, z - 2.4, 0.019);
      for (const dz of [0.13, 1.25]) {
        band(s, L.shutter, 'panelWhite', T.roof + 0.26, T.skirt - 0.17, z - dz, z - dz - 1.02, 0.026, dz, 0);
        band(s, L.plain, 'black', T.glass0 + 0.02, T.glass1 - 0.02, z - dz - 0.13, z - dz - 0.89, 0.033);
        pane(s, '#ffd9a0', 0.95, T.glass0 + 0.16, T.glass1 - 0.16, z - dz - 0.23, z - dz - 0.79, 0.039);
      }
      band(s, L.hazard, 'concrete', T.skirt - 0.04, T.skirt + 0.2, z, z - 2.4, 0.04);
    }
    const bays: Array<[number, number]> = [[foot - 3.9, doors[0]! + 0.25], [doors[0]! - 2.65, doors[1]! + 0.25], [doors[1]! - 2.65, doors[2]! + 0.25], [doors[2]! - 2.65, tip + 0.35]];
    for (const [from, to] of bays) {
      const n = Math.max(1, Math.round((from - to) / 2.4));
      const step = (from - to) / n;
      for (let i = 0; i < n; i++) {
        const z0 = from - i * step - 0.16; const z1 = from - (i + 1) * step + 0.16;
        if (z0 - z1 < 0.5) continue;
        band(s, L.plain, 'black', T.glass0 + 0.1, T.glass1 - 0.1, z0, z1, 0.012);
        const roll01 = rnd();
        if (roll01 < 0.72) {
          pane(s, roll01 < 0.55 ? '#ffd9a0' : '#bfe9ff', roll01 < 0.55 ? 0.95 : 0.7, T.glass0 + 0.24, T.glass1 - 0.24, z0 - 0.14, z1 + 0.14, 0.022);
          // the glazing bar and a pair of seat backs against the light
          band(s, L.plain, 'charcoal', (T.glass0 + T.glass1) / 2 - 0.05, (T.glass0 + T.glass1) / 2 + 0.05, z0 - 0.1, z1 + 0.1, 0.032);
          band(s, L.plain, 'charcoal', T.glass1 - 0.72, T.glass1 - 0.26, z0 - 0.4, z0 - 0.72, 0.033);
        } else {
          // a smashed window: black, with shards of light along the frame
          for (let c = 0; c < 3; c++) member(k.draw, k.m, L.plain, 'silver', [s * (T.glass0 + 0.15 + rnd() * 1.5), k.y(z0) + 0.03, z0 - 0.1], [s * (T.glass0 + 0.15 + rnd() * 1.5), k.y(z1) + 0.03, z1 + 0.1], 0.04, 0.012);
        }
      }
    }
    // underframe equipment hanging out of the side, and the two bogies with their wheels lying flat
    flank(k, L.hull, 'charcoal', s * w, s, 0.02, 3.2, foot, tip);
    for (let z = foot - 9.4; z > tip + 8; z -= 3.3) part(k.draw, k.m, L.shutter, 'charcoal', s * (w + 0.34), k.y(z) - 0.52, z, 0.66, 0.62, 2.3, 0, slope);
    for (const z of [foot - 4.6, tip + 4.4]) {
      const y = Math.max(0.32, k.y(z) - 0.18);
      part(k.draw, k.m, L.plain, 'rust', s * (w + 0.55), y - 0.3, z, 0.9, 0.34, 3.5, 0, slope);
      for (const dz of [-1.12, 1.12]) {
        const wheel = (dx: number, r: number, h: number, top: number, paint: PaintName, seg: number): void => {
          const p = new THREE.Vector3(s * (w + dx), y, z + dz).applyMatrix4(k.m);
          k.draw.at(L.plain, paint, p.x, p.z).cyl(new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().makeTranslation(s * (w + dx), y + top - h, z + dz)), r, r, h, seg, 'both');
        };
        wheel(1.08, 0.86, 0.32, 0, 'steel', 14);
        wheel(1.08, 0.66, 0.1, 0.05, 'black', 14);
        wheel(1.08, 0.24, 0.12, 0.12, 'silver', 8);
        member(k.draw, k.m, L.plain, 'silver', [s * (w + 0.1), y - 0.1, z + dz], [s * (w + 1.08), y - 0.1, z + dz], 0.24);
      }
    }
    // the driving cab at the foot: raked screen, destination blind, head lamps
    band(s, L.plain, 'busRed', T.roof, T.skirt, foot, foot - 1.5, 0.022);
    band(s, L.plain, 'black', T.glass0 - 0.2, T.glass1 + 0.2, foot - 1.5, foot - 3.7, 0.022);
    band(s, L.curtain, 'slate', T.glass0, T.glass1, foot - 1.7, foot - 3.5, 0.031, 2, 2);
    pane(s, PAL.amber, 2.0, T.roof + 0.2, T.glass0 - 0.34, foot - 1.9, foot - 3.3, 0.039);
    for (const t of [T.roof + 0.45, T.skirt - 0.45]) {
      part(k.draw, k.m, L.plain, 'black', s * t, k.y(foot - 0.75) + 0.008, foot - 0.75, 0.7, 0.06, 0.62, 0, slope);
      pane(s, '#fff2d8', 3.6, t - 0.23, t + 0.23, foot - 0.55, foot - 0.95, 0.042);
    }
  }
  // the ends under the lip: the torn gangway of each car, its door, couplers and tail lamps
  ends(k, L.hull, 'silver', w, 3.1);
  const zl = tip - 0.05;
  for (const s of [-1, 1] as const) {
    face(k.draw, k.m, L.plain, 'black', [s * 3.9, H - 2.5, zl], [s * 2.1, H - 2.5, zl], [s * 3.9, H - 0.4, zl], [s * 2.1, H - 0.4, zl], [0, 0, -1], [0, 0, 1.8, 2.1]);
    face(k.draw, k.m, L.carWindows, 'silver', [s * 3.7, H - 1.9, zl - 0.02], [s * 2.3, H - 1.9, zl - 0.02], [s * 3.7, H - 0.62, zl - 0.02], [s * 2.3, H - 0.62, zl - 0.02], [0, 0, -1], [0.2, 0.55, 1.6, 1.68]);
    face(k.draw, k.m, L.plain, 'busRed', [s * (w - 0.1), H - 0.62, zl - 0.01], [s * 4.05, H - 0.62, zl - 0.01], [s * (w - 0.1), H - 0.3, zl - 0.01], [s * 4.05, H - 0.3, zl - 0.01], [0, 0, -1], [0, 0, 2, 0.3]);
    lamp(k.glow, k.m, '#ff2a2a', 2.8, s * 4.7, H - 1.05, zl - 0.06, 0.5, 0.28, 0.08);
    part(k.draw, k.m, L.plain, 'black', s * 1.2, H - 1.2, zl - 0.4, 0.6, 0.42, 0.9);
    for (let i = 0; i < 4; i++) {
      const x = s * (0.4 + rnd() * 4.6); const y = H - 0.5 - rnd() * 1.4;
      member(k.draw, k.m, L.plain, i % 2 ? 'silver' : 'black', [x, y, zl], [x + (rnd() - 0.5) * 0.9, y - rnd() * 0.9, zl - 0.4 - rnd() * 0.7], 0.1);
    }
  }
  lights(k, PAL.amber, PAL.pink, w + 0.02);
  wake(k, w + 1.5);
}

/**
 * The monorail's own fallen track beam, so that it cannot be taken for a jetty: a dark track bed with timber ties, two running
 * rails with their worn heads catching the light, the centre guide beam, a covered conductor rail down each side, the gratings
 * and the girder's top flange; below the edges the girder's own section (a stepped flange on brackets, a deep stiffened web, a
 * bottom flange), and at the lip the snapped end with its bent rails, torn beam and two mats of reinforcing bar. Everything on
 * the deck lies within 4.5 cm of the wedge.
 */
function spanRamp(k: Kit): void {
  const { W, L: len, H, rnd } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  const run = Math.hypot(len, H);
  const foot = len / 2; const tip = -len / 2;
  const rich = !k.draw.lite;
  const strip = (layer: LayerId, paint: PaintName, x0: number, x1: number, lift: number, z0 = foot, z1 = tip): void => deck(k, layer, paint, x0, x1, z0, z1, lift, 0, 0);
  /** A thin lit line lying along the whole deck, its top `top` above the plane. */
  const glint = (color: string, intensity: number, x: number, width: number, top: number): void => lamp(k.glow, k.m, color, intensity, x, H / 2 + top - 0.006, 0, width, 0.012, run - 0.3, 0, slope);
  deck(k, L.plain, 'slate', -w, w, foot, tip);
  // the centre guide beam: a steel strip between two bright edges, bolted in lengths
  strip(L.hull, 'steel', -0.55, 0.55, 0.008);
  for (let z = foot - 2.6; z > tip + 1; z -= 3.4) strip(L.plain, 'black', -0.5, 0.5, 0.016, z, z - 0.14);
  for (const s of [-1, 1] as const) {
    const span = (a: number, b: number): [number, number] => [Math.min(s * a, s * b), Math.max(s * a, s * b)];
    strip(L.plain, 'silver', ...span(0.55, 0.66), 0.022);
    // the ties under each rail, close-set: this is a track, not a quay
    for (let z = foot - 0.5; z > tip + 0.5; z -= rich ? 1.12 : 1.9) {
      strip(L.planks, 'timber', ...span(0.82, 2.72), 0.014, z, z - 0.46);
      if (rich) for (const x of [1.46, 1.9]) strip(L.plain, 'black', ...span(x, x + 0.14), 0.024, z - 0.1, z - 0.36);
    }
    // the running rail: a broad rusty foot and a bright head
    strip(L.plain, 'rust', ...span(1.6, 1.9), 0.026);
    strip(L.plain, 'silver', ...span(1.68, 1.82), 0.036);
    glint('#a9cfff', 1.2, s * 1.75, 0.1, 0.043);
    // the conductor rail under its orange cover, on insulators
    for (let z = foot - 1.1; z > tip + 0.8; z -= 2.1) strip(L.plain, 'black', ...span(2.96, 3.56), 0.02, z, z - 0.3);
    strip(L.plain, 'orange', ...span(3.12, 3.4), 0.034);
    // the walkway: grating behind a safety line, and the girder's top flange with its splice plates
    strip(L.plain, 'craneYellow', ...span(3.78, 3.92), 0.018);
    strip(L.shutter, 'steel', ...span(3.92, w - 1.35), 0.012);
    strip(L.plain, 'concreteWarm', ...span(w - 1.35, w), 0.008);
    for (let z = foot - 1.8; z > tip + 1; z -= 3.75) {
      strip(L.plain, 'steel', ...span(w - 1.1, w - 0.25), 0.018, z, z - 0.7);
      strip(L.plain, 'black', ...span(3.92, w), 0.024, z - 1.6, z - 1.72);
    }
    // the girder's section, seen from the water: the flange edge, a stepped ledge on brackets, the stiffened web, the bottom flange
    flank(k, L.plain, 'concreteWarm', s * (w + 0.02), s, 0.02, 0.34, foot, tip);
    face(k.draw, k.m, L.plain, 'concrete', [s * w, k.y(foot) - 0.34, foot], [s * w, k.y(tip) - 0.34, tip], [s * (w + 0.66), k.y(foot) - 0.34, foot], [s * (w + 0.66), k.y(tip) - 0.34, tip], [0, 1, 0], [0, 0, len, 0.66]);
    flank(k, L.hazard, 'concrete', s * (w + 0.66), s, 0.34, 0.5, foot, tip);
    flank(k, L.plain, 'teal', s * (w + 0.66), s, 0.5, 0.72, foot, tip);
    flank(k, L.hull, 'grey', s * (w + 0.06), s, 0.34, 2.5, foot, tip);
    part(k.draw, k.m, L.plain, 'concreteWarm', s * (w + 0.22), H / 2 - 2.62, 0, 0.62, 0.3, run, 0, slope);
    for (let z = foot - 1.2, i = 0; z > tip + 0.6; z -= 2.2, i++) {
      member(k.draw, k.m, L.plain, 'steel', [s * (w + 0.6), k.y(z) - 0.6, z], [s * (w + 0.12), k.y(z) - 1.25, z], 0.16);
      member(k.draw, k.m, L.plain, 'steel', [s * (w + 0.13), k.y(z) - 0.62, z], [s * (w + 0.13), k.y(z) - 2.5, z], 0.2);
      if (rich && i % 2 === 0) member(k.draw, k.m, L.plain, 'charcoal', [s * (w + 0.11), k.y(z) - 2.3, z], [s * (w + 0.11), k.y(z - 2.2) - 0.8, z - 2.2], 0.14);
    }
    // a lamp line in the shade of the ledge: it shows how deep the beam is
    if (rich) lamp(k.glow, k.m, PAL.cyan, 1.5, s * (w + 0.56), H / 2 - 0.8, 0, 0.06, 0.06, run - 1, 0, slope);
    // the snapped end: the running rail bent down and twisted off, the conductor rail hanging, cables trailing to the water
    member(k.draw, k.m, L.plain, 'silver', [s * 1.75, H - 0.04, tip], [s * 1.9, H - 0.34, tip - 1.0], 0.16);
    member(k.draw, k.m, L.plain, 'silver', [s * 1.9, H - 0.34, tip - 1.0], [s * (2.5 + rnd() * 0.5), H - 1.35, tip - 1.75], 0.16);
    member(k.draw, k.m, L.plain, 'orange', [s * 3.26, H - 0.06, tip], [s * (3.1 + rnd() * 0.4), H - 1.5, tip - 0.75], 0.24, 0.14);
    member(k.draw, k.m, L.plain, 'steel', [s * 0.45, H - 0.28, tip], [s * (0.7 + rnd() * 0.3), H - 1.2, tip - 1.4], 0.24, 0.34);
    let px = s * (w - 0.6); let py = H - 0.5; let pz = tip;
    for (let i = 0; i < 4; i++) { const nx = px + s * 0.35; const ny = py - 0.55 - rnd() * 0.3; const nz = pz - 0.5 + rnd() * 0.2; member(k.draw, k.m, L.plain, 'black', [px, py, pz], [nx, ny, nz], 0.11); px = nx; py = ny; pz = nz; }
    lamp(k.glow, k.m, PAL.cyan, 3.0, px, py, pz, 0.22, 0.22, 0.22);
  }
  ends(k, L.plain, 'concrete', w, 2.7);
  // the box section's open end: two dark cells in the broken face, between their webs
  for (const s of [-1, 1] as const) face(k.draw, k.m, L.plain, 'black', [s * 5.4, H - 2.3, tip - 0.03], [s * 1.0, H - 2.15, tip - 0.03], [s * 5.1, H - 0.75, tip - 0.03], [s * 1.3, H - 0.9, tip - 0.03], [0, 0, -1], [0, 0, 4, 1.5]);
  // two mats of bar bent down out of the broken deck, and lumps of its concrete still caught in them
  const bars = rich ? 30 : 14;
  for (let i = 0; i < bars; i++) {
    const x = ((i + 0.5) / bars - 0.5) * (W - 0.5) + (rnd() - 0.5) * 0.3; const y = H - (i % 2 ? 0.46 : 0.18);
    const mx = x + (rnd() - 0.5) * 0.35; const my = y - 0.1 - rnd() * 0.25; const mz = tip - 0.45 - rnd() * 0.45;
    member(k.draw, k.m, L.plain, 'rust', [x, y, tip], [mx, my, mz], 0.07);
    member(k.draw, k.m, L.plain, 'rust', [mx, my, mz], [mx + (rnd() - 0.5) * 0.6, my - 0.35 - rnd() * 0.8, mz - 0.1 - rnd() * 0.4], 0.07);
    if (i % 3 === 0) part(k.draw, k.m, L.plain, i % 2 ? 'concrete' : 'concreteWarm', mx, my - 0.25, mz - 0.1, 0.35 + rnd() * 0.55, 0.25 + rnd() * 0.45, 0.4, rnd(), rnd() - 0.5, rnd() - 0.5);
  }
  for (let z = foot - 5.5; z > tip + 4; z -= 7) for (const m of [-1, 1]) lamp(k.glow, k.m, PAL.cyan, 2.2, m * 4.55, k.y(z + 0.3) + 0.03, z + 0.3, 0.26, 0.012, 1.6, m * 0.66, ...onDeck(slope, m * 0.66));
  lights(k, PAL.cyan, PAL.pink, w);
  wake(k, w + 0.3);
}

/** Pitch and roll of a thing turned `yaw` off the deck's own line, so that it lies flat in a deck of pitch `slope`. */
const onDeck = (slope: number, yaw: number): [pitch: number, roll: number] => [Math.atan(Math.tan(slope) * Math.cos(yaw)), Math.asin(Math.sin(slope) * Math.sin(yaw))];

/** A shipping container adrift, tipped: its corrugated lid is the deck. */
function lidRamp(k: Kit): void {
  const { W, L: len } = k.r;
  const w = W / 2;
  deck(k, L.corrugated, 'orange', -w, w, len / 2, -len / 2, 0, 0, 0);
  for (const s of [-1, 1] as const) {
    flank(k, L.container, 'orange', s * (w + 0.03), s, 0.02, 2.55, len / 2, -len / 2, 0, 2.6);
    // top rail and corner castings, beside the lid
    const slope = Math.atan2(k.r.H, len);
    part(k.draw, k.m, L.plain, 'rust', s * (w + 0.14), k.r.H / 2 - 0.12, 0, 0.26, 0.24, Math.hypot(len, k.r.H), 0, slope);
    for (const z of [len / 2 - 0.35, -len / 2 + 0.35, 0]) part(k.draw, k.m, L.plain, 'black', s * (w + 0.2), k.y(z) - 0.22, z, 0.44, 0.42, 0.6, 0, slope);
    // oil drums lashed alongside as floats
    for (let z = len / 2 - 2; z > -len / 2 + 2; z -= 3.6) {
      const p = new THREE.Vector3(s * (w + 0.75), -0.15, z).applyMatrix4(k.m);
      k.draw.at(L.plain, 'blue', p.x, p.z).cyl(new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().compose(new THREE.Vector3(s * (w + 0.75), -0.2, z - 0.65), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1))), 0.5, 0.5, 1.3, 9, 'both');
    }
  }
  ends(k, L.containerEnd, 'orange', w, 2.5);
  for (let z = len / 2 - 3; z > -len / 2 + 2; z -= 3.6) for (const m of [-1, 1]) lamp(k.glow, k.m, PAL.ice, 2.0, m * 1.3, k.y(z + 0.3) + 0.012, z + 0.3, 0.3, 0.012, 2.3, m * 0.66, ...onDeck(Math.atan2(k.r.H, len), m * 0.66));
  lights(k, PAL.amber, PAL.amber, w);
  wake(k, w);
}

/**
 * A hatch deck torn off the freighter and wedged in the channel: framed hatch covers with their cleats and lifting eyes, red
 * deck plating between transverse stiffeners, a coaming rail along both sides, and hull plating with frames, boot top and
 * anti-fouling under it. The torn end under the lip shows the frames and the plate.
 */
function hatchRamp(k: Kit): void {
  const { W, L: len, H, rnd } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  const run = Math.hypot(len, H);
  deck(k, L.hull, 'shipDeck', -w, w, len / 2, -len / 2);
  // three hatch covers down the middle, each a plate inside a bright coaming with cross ribs
  const hw = w - 3.1;
  const bays = 3; const bay = (len - 3) / bays;
  for (let i = 0; i < bays; i++) {
    const z0 = len / 2 - 1.4 - i * bay; const z1 = z0 - bay + 1.1;
    deck(k, L.shutter, i % 2 ? 'shipSlate' : 'grey', -hw, hw, z0, z1, 0.014, i * 1.7);
    for (const x of [-hw, hw]) part(k.draw, k.m, L.plain, 'shipYellow', x, (k.y(z0) + k.y(z1)) / 2, (z0 + z1) / 2, 0.34, 0.087, Math.hypot(z0 - z1, k.y(z1) - k.y(z0)), 0, slope);
    for (const z of [z0, z1]) part(k.draw, k.m, L.plain, 'shipYellow', 0, k.y(z), z, hw * 2 + 0.34, 0.087, 0.32, 0, slope);
    for (let z = z0 - 1.7; z > z1 + 0.8; z -= 1.7) part(k.draw, k.m, L.plain, 'charcoal', 0, k.y(z) + 0.008, z, hw * 2 - 0.3, 0.06, 0.2, 0, slope);
    for (const x of [-hw * 0.62, hw * 0.62]) for (const z of [z0 - 0.8, z1 + 0.8]) part(k.draw, k.m, L.plain, 'black', x, k.y(z), z, 0.5, 0.087, 0.3, 0, slope);
  }
  for (const s of [-1, 1] as const) {
    // the side deck: a painted edge, stiffeners across it and the coaming rail
    deck(k, L.hazard, 'concrete', s < 0 ? -w : w - 0.7, s < 0 ? -w + 0.7 : w, len / 2, -len / 2, 0.012);
    for (let z = len / 2 - 1.6; z > -len / 2 + 1; z -= 2.1) part(k.draw, k.m, L.plain, 'charcoal', s * (w - 1.75), k.y(z) + 0.008, z, 1.9, 0.06, 0.22, 0, slope);
    part(k.draw, k.m, L.plain, 'steel', s * (w + 0.22), H / 2 + 0.16, 0, 0.3, 0.34, run, 0, slope);
    // bollards, a winch drum and the stanchions of the lost rail beside the deck
    for (let z = len / 2 - 4; z > -len / 2 + 2; z -= 4.2) {
      member(k.draw, k.m, L.plain, 'white', [s * (w + 0.72), k.y(z) - 0.8, z], [s * (w + 0.82), k.y(z) + 0.75, z], 0.12);
      part(k.draw, k.m, L.plain, 'black', s * (w + 0.5), k.y(z - 2) - 0.12, z - 2, 0.42, 0.46, 0.42, 0, slope);
    }
    // the hull below: topsides, a white boot top, red anti-fouling into the water, frames standing proud of the plate
    flank(k, L.hull, 'shipNavy', s * (w + 0.4), s, 0.02, 2.3, len / 2, -len / 2);
    flank(k, L.plain, 'shipWhite', s * (w + 0.42), s, 2.3, 2.68, len / 2, -len / 2);
    flank(k, L.hull, 'shipRed', s * (w + 0.4), s, 2.68, H + 3.5, len / 2, -len / 2);
    for (let z = len / 2 - 3; z > -len / 2 + 0.5; z -= 3.2) {
      part(k.draw, k.m, L.plain, 'steel', s * (w + 0.5), k.y(z) - 1.2, z, 0.2, 2.3, 0.2);
      if (k.y(z) > 1.4) { part(k.draw, k.m, L.plain, 'black', s * (w + 0.46), k.y(z) - 1.25, z - 1.6, 0.09, 0.74, 0.74); lamp(k.glow, k.m, PAL.sodium, 2.2, s * (w + 0.52), k.y(z) - 1.25, z - 1.6, 0.06, 0.44, 0.44); }
    }
  }
  for (let z = len / 2 - 5; z > -len / 2 + 5; z -= 8) for (const m of [-1, 1]) lamp(k.glow, k.m, PAL.amber, 2.4, m * 1.4, k.y(z + 0.4) + 0.041, z + 0.4, 0.4, 0.012, 2.7, m * 0.66, ...onDeck(slope, m * 0.66));
  // the torn end: plate, the ship's frames behind it, a deck beam, hanging plate and a length of chain
  ends(k, L.hull, 'shipNavy', w + 0.4, H + 2.5);
  const zl = -len / 2 - 0.12;
  for (let x = -w; x <= w + 0.01; x += W / 7) {
    part(k.draw, k.m, L.plain, 'rust', x, (H - 0.4) / 2 - 1, zl - 0.12, 0.34, H + 1.4, 0.26);
    member(k.draw, k.m, L.plain, 'rust', [x, H - 1.5, zl - 0.2], [x, H - 0.3, zl - 1.1], 0.2);
  }
  part(k.draw, k.m, L.plain, 'craneYellow', 0, H - 0.5, zl - 0.16, W + 0.9, 0.3, 0.34);
  part(k.draw, k.m, L.plain, 'shipWhite', 0, H - 2.5, zl - 0.04, W + 0.84, 0.34, 0.1);
  part(k.draw, k.m, L.plain, 'shipRed', 0, H / 2 - 2.4, zl - 0.06, W + 0.86, H - 0.5, 0.1);
  for (let i = 0; i < 8; i++) {
    const x = (rnd() - 0.5) * (W - 1);
    part(k.draw, k.m, L.hull, i % 2 ? 'rust' : 'shipSlate', x, H - 1.2 - rnd() * 2.2, zl - 0.5 - rnd() * 0.6, 0.6 + rnd() * 1.2, 0.5 + rnd() * 1.1, 0.12, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
  }
  for (let i = 0; i < 9; i++) {
    const y = H - 0.7 - i * 0.62;
    part(k.draw, k.m, L.plain, 'silver', w * 0.62 + Math.sin(i) * 0.06, y, zl - 0.55, i % 2 ? 0.34 : 0.14, 0.68, i % 2 ? 0.14 : 0.34);
  }
  for (const s of [-1, 1]) lamp(k.glow, k.m, PAL.sodium, 3.2, s * w * 0.8, H - 1.15, zl - 0.34, 0.5, 0.2, 0.1);
  lights(k, PAL.cyan, PAL.pink, w + 0.2);
  wake(k, w + 0.4);
}

/** Builds Kowloon's look for a ramp. Returns true: every ramp kind of this course has one. */
export function kowloonRampLook(r: RampLookSite): boolean {
  const loose = r.def.catastrophe ? looseDraw(r.ctx) : null;
  const draw = loose ? loose.draw : staticDraw(r.ctx);
  const k: Kit = {
    r, draw, m: r.F.base.clone(),
    glow: (color, intensity) => r.sink.emissive(color, intensity),
    y: (z) => r.H * (0.5 - z / r.L),
  };
  switch (r.def.kind) {
    case 'stone': if (r.def.s < 900) offRamp(k); else slabRamp(k); break;
    case 'railcar': if (r.def.catastrophe) spanRamp(k); else trainRamp(k); break;
    case 'wood': lidRamp(k); break;
    case 'barge': hatchRamp(k); break;
    default: return false;
  }
  const mesh = loose?.build('ramp:kowloon:city');
  if (mesh) r.extras.push(mesh);
  return true;
}
