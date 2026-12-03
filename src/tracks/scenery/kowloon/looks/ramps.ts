/**
 * KOWLOON'S OWN LOOKS FOR THE SHARED RAMPS (opt-in from ../../dynamic/ramps.ts). Each keeps the physics footprint exactly: the
 * deck is the wedge plane, everything laid on it stands no more than 4.5 cm proud and nothing sinks it (what the boat runs on is
 * what is seen), and nothing of the ramp reaches beyond its width but low kerbs, struts under the water and wreckage that stays
 * beneath the deck. (The shared stone ramp's wing walls ran 30-40 m across the channel here.)
 *
 *   stone, s 764    a steel highway off-ramp tipped into the flood: asphalt deck, side girders, braced piles, a lit lip
 *   stone, s 1024   a slab of the collapsed flyover: lane paint, broken thick edges, bent reinforcing bar
 *   railcar         a derailed metro train, the boat on its roofs: lit windows and doors above the water, bellows, cabs; after
 *                   the collapse, the monorail's fallen track beam with its rails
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
  // on wreckage the lamps are turned down: two amber floods at the lip painted the broken slab bright orange
  const gain = broken ? 0.65 : 1;
  const { L: len, H, rnd } = k.r;
  const slope = Math.atan2(H, len);
  const run = Math.hypot(len, H);
  for (const s of [-1, 1]) {
    if (!broken) lamp(k.glow, k.m, edge, 3.0, s * (w + 0.2), H / 2 - 0.06, 0, 0.16, 0.16, run, 0, slope);
    // on wreckage the edge is lit in bent, separate lengths
    else for (let z = len / 2 - 1.2; z > -len / 2 + 1; z -= 2.7) lamp(k.glow, k.m, edge, 3.0 * gain, s * (w + 0.2 + rnd() * 0.18), k.y(z) - 0.05, z, 0.16, 0.14, 1.7 + rnd() * 0.5, (rnd() - 0.5) * 0.14, slope + (rnd() - 0.5) * 0.06);
    for (let z = len / 2 - 0.8; z > -len / 2; z -= len / 4) lamp(k.glow, k.m, PAL.ice, 3.6, s * (w + 0.2), k.y(z) + 0.1, z, 0.3, 0.18, 0.3);
    const p = new THREE.Vector3(s * (w + 0.4), H + 0.2, -len / 2 + 0.4).applyMatrix4(k.m);
    k.r.lamps.push({ x: p.x, y: p.y + 0.4, z: p.z, color: broken ? '#3d3022' : lip });
  }
  // the lit lip, in separate short tubes: the edge is marked from end to end without becoming a bar
  const n = Math.max(3, Math.round((w * 2) / 2.6));
  for (let i = 0; i < n; i++) lamp(k.glow, k.m, lip, 3.4 * gain, ((i + 0.5) / n - 0.5) * w * 2, H - 0.16, -len / 2 - 0.08, (w * 2 / n) * 0.56, 0.2, 0.12);
}

/**
 * Foam where the ramp cuts the water: down both flanks and across the lip; `half` is the half-width of the foam line. Each line
 * runs out to a point at both ends and its width and path wander, so it never ends in a square pale patch.
 */
function wake(k: Kit, w: number, half = 0.7): void {
  const { L: len } = k.r;
  const e = k.m.elements;
  const STEPS = 10;
  const line = (a: [number, number], mid: [number, number], b: [number, number], seed: number): void => {
    const P = new Float32Array((STEPS + 1) * 3); const S = new Float32Array((STEPS + 1) * 3);
    const v = new THREE.Vector3();
    const along = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]);
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const [p, q, f] = t < 0.5 ? [a, mid, t * 2] : [mid, b, t * 2 - 1];
      const wander = Math.sin(seed * 7.3 + i * 2.1) * 0.16;
      v.set(p[0] + (q[0] - p[0]) * f + (along ? 0 : wander), 0.06, p[1] + (q[1] - p[1]) * f + (along ? wander : 0)).applyMatrix4(k.m);
      P.set([v.x, v.y, v.z], i * 3);
      const wide = half * Math.min(1, 0.06 + Math.sin(Math.PI * t) * 1.5) * (0.82 + 0.3 * Math.sin(seed * 3.1 + i * 3.7));
      const sx = along ? 0 : wide; const sz = along ? wide : 0;
      S.set([e[0]! * sx + e[8]! * sz, 0, e[2]! * sx + e[10]! * sz], i * 3);
    }
    k.r.foam.add(P, S, 0.5);
  };
  for (const s of [-1, 1]) line([s * (w + 0.4), len / 2 + 0.6], [s * (w + 0.5), 0], [s * (w + 0.4), -len / 2 - 0.4], s + 2);
  line([-w - 0.7, -len / 2 - 0.45], [0, -len / 2 - 0.85], [w + 0.7, -len / 2 - 0.45], 5);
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

/**
 * A piece broken off the road slab: an uneven wedge, one corner drawn out, its layers showing on every broken face (the black
 * wearing course, the pale fresh concrete under it, the wet dark course at the soffit). Centre (x, y, z) and size in the ramp's
 * frame, tipped as it hangs.
 */
function fragment(k: Kit, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, pitch: number, roll: number): void {
  const { rnd } = k.r;
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  const v = new THREE.Vector3();
  const long = Math.floor(rnd() * 4);
  const top = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b], i) => {
    const out = i === long ? 1.2 + rnd() * 0.45 : 0.5 + rnd() * 0.5;
    return [(a * sx * out) / 2, (b * sz * out) / 2] as const;
  });
  const bot = top.map(([a, b]) => [a * (0.5 + rnd() * 0.45), b * (0.5 + rnd() * 0.45)] as const);
  const thick = top.map(() => sy * (0.5 + rnd() * 0.75));
  /** Corner i, a share f of the way down from the top skin to the soffit. */
  const at = (i: number, f: number): [number, number, number] => {
    v.set(top[i]![0] + (bot[i]![0] - top[i]![0]) * f, thick[i]! * (0.5 - f), top[i]![1] + (bot[i]![1] - top[i]![1]) * f).applyMatrix4(turn);
    return [x + v.x, y + v.y, z + v.z];
  };
  const side = (nx: number, ny: number, nz: number): [number, number, number] => { v.set(nx, ny, nz).transformDirection(turn); return [v.x, v.y, v.z]; };
  const courses: ReadonlyArray<readonly [number, number, PaintName]> = k.draw.lite ? [[0, 0.3, 'black'], [0.3, 1, 'wreckPale']] : [[0, 0.22, 'black'], [0.22, 0.68, 'wreckPale'], [0.68, 1, 'wreck']];
  face(k.draw, k.m, L.plain, 'wreck', at(0, 0), at(1, 0), at(3, 0), at(2, 0), side(0, 1, 0), [0, 0, sx, sz]);
  face(k.draw, k.m, L.plain, 'wreck', at(0, 1), at(1, 1), at(3, 1), at(2, 1), side(0, -1, 0), [0, 0, sx, sz]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const nx = top[i]![0] + top[j]![0]; const nz = top[i]![1] + top[j]![1]; const n = Math.hypot(nx, nz) || 1;
    for (const [f0, f1, paint] of courses) face(k.draw, k.m, L.plain, paint, at(i, f1), at(j, f1), at(i, f0), at(j, f0), side(nx / n, 0, nz / n), [0, 0, 1, 1]);
  }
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
      face(k.draw, k.m, L.plain, rnd() < 0.5 ? 'wreckPale' : 'wreck', [s * w, k.y(z), z], [s * w, k.y(z - step), z - step], [s * (w + reach), k.y(tz) - 0.02, tz], [s * (w + 0.12), k.y(z - step) - 0.03, z - step + 0.2], [0, 1, 0], [0, 0, step, reach]);
      face(k.draw, k.m, L.plain, 'wreck', [s * (w + reach), k.y(tz) - 0.03, tz], [s * w, k.y(z) - 0.5, z], [s * (w + 0.12), k.y(z - step) - 0.03, z - step + 0.2], [s * w, k.y(z - step) - 0.5, z - step], [s, -0.3, 0], [0, 0, step, 0.6]);
      if (rnd() < 0.8) {
        const mz = z - step * 0.5;
        fragment(k, s * (w + 0.75 + rnd() * 0.55), k.y(mz) - 0.95 - rnd() * 0.45, mz, 0.7 + rnd() * 0.7, 0.34 + rnd() * 0.2, 0.9 + rnd() * 1.0, (rnd() - 0.5) * 0.9, slope + (rnd() - 0.5) * 0.5, -s * (0.35 + rnd() * 0.6));
        for (let b = 0; b < 2; b++) {
          const bz = mz + (rnd() - 0.5) * step;
          const y = k.y(bz) - 0.12 - rnd() * 0.3;
          const out: [number, number, number] = [s * (w + 0.5 + rnd() * 0.5), y - 0.08, bz + (rnd() - 0.5) * 0.5];
          member(k.draw, k.m, L.plain, 'rust', [s * w, y, bz], out, 0.045);
          member(k.draw, k.m, L.plain, 'rust', out, [s * (w + 0.75 + rnd() * 0.55), out[1] - 0.35 - 0.6 * rnd(), out[2] + (rnd() - 0.5)], 0.04);
        }
      }
      z -= step;
    }
    // what is left of the parapet: stumps standing and leaning along the edge; and the girders under the slab
    for (let z = len / 2 - 2.4; z > -len / 2 + 2; z -= 3.6) {
      if (rnd() < 0.35) continue;
      const tall = 0.35 + rnd() * 0.4;
      part(k.draw, k.m, L.plain, rnd() < 0.5 ? 'wreckPale' : 'wreck', s * (w + 0.62), k.y(z) - 0.28 + tall * 0.4, z, 0.36, tall + 0.5, 0.9 + rnd() * 1.2, (rnd() - 0.5) * 0.35, slope, s * (0.15 + rnd() * 0.45));
      member(k.draw, k.m, L.plain, 'rust', [s * (w + 0.7), k.y(z) + tall * 0.7, z - 0.3], [s * (w + 0.95 + rnd() * 0.4), k.y(z) + tall + 0.25 + rnd() * 0.35, z - 0.7 - rnd() * 0.6], 0.045);
    }
    flank(k, L.plain, 'concrete', s * (w - 1.4), s, 1.0, 2.3, len / 2 - 1, -len / 2 + 0.6);
  }
  ends(k, L.plain, 'wreck', w, 1.5);
  // the broken end: lumps of the slab still hanging from the lip on their bars, none above the deck line
  for (let i = 0; i < 13; i++) {
    const x = ((i + 0.5) / 13 - 0.5) * W; const drop = 0.25 + rnd() * 1.25; const out = 0.25 + rnd() * 0.8;
    fragment(k, x + (rnd() - 0.5) * 0.3, H - 0.55 - drop, -len / 2 - out, 0.6 + rnd() * 0.65, 0.28 + rnd() * 0.22, 0.45 + rnd() * 0.6, (rnd() - 0.5) * 1.4, -0.35 - rnd() * 0.7, (rnd() - 0.5) * 0.8);
    // two thin bars, kinked, from the broken edge down to the piece
    const knee: [number, number, number] = [x + (rnd() - 0.5) * 0.35, H - 0.26 - rnd() * 0.15, -len / 2 - out * 0.55];
    member(k.draw, k.m, L.plain, 'rust', [x, H - 0.22, -len / 2], knee, 0.045);
    member(k.draw, k.m, L.plain, 'rust', knee, [x + (rnd() - 0.5) * 0.5, H - 0.5 - drop, -len / 2 - out], 0.04);
    face(k.draw, k.m, L.plain, i % 2 ? 'wreckPale' : 'wreck', [x - W / 26, H, -len / 2], [x + W / 26, H, -len / 2], [x + (rnd() - 0.5) * 0.4, H - 0.08 - rnd() * 0.2, -len / 2 - 0.35 - rnd() * 0.75], [x + W / 26, H - 0.01, -len / 2], [0, 1, 0], [0, 0, 0.9, 0.9]);
  }
  // a leaning lamp standard that went down with it
  member(k.draw, k.m, L.plain, 'steel', [w + 1.1, -1, 2], [w + 2.6, 3.8, 0.4], 0.2);
  lamp(k.glow, k.m, PAL.amber, 3.4, w + 2.65, 3.9, 0.35, 0.7, 0.2, 0.4);
  lights(k, PAL.amber, PAL.amber, w, true);
  wake(k, w);
}

/**
 * A derailed metro train in the flood, two trains of cars side by side, nose up: the boat runs over their ROOFS. The deck is
 * dim roof sheet with its ribs, cooler units and pantograph wells; at both sides the roof rolls over its shoulder into the car's
 * flank, with the row of lit windows, the doors and the livery stripe just above the water; the cars part at bellows
 * gangways, the cab with its wrapped screen and head lamps is at the lip, and a bogie thrown clear lies by the foot.
 */
function trainRamp(k: Kit): void {
  const { W, L: len, H, rnd } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  const foot = len / 2; const tip = -len / 2;
  const rich = !k.draw.lite;
  /** The flank's plane beyond the deck, and its bands as depths under the deck. */
  const side = w + 0.55;
  const D = { eave: 0.5, win0: 0.66, win1: 1.42, stripe0: 1.52, stripe1: 1.74, skirt: 2.55, under: 3.5 };
  const CAB = 3.6;
  const strip = (layer: LayerId, paint: PaintName, x0: number, x1: number, z0: number, z1: number, lift = 0, u = 0, v = 0): void => deck(k, layer, paint, x0, x1, z0, z1, lift, u, v);
  /** A lit pane on a flank, between depths d0 and d1 under the deck and from z0 down to z1. */
  const pane = (s: 1 | -1, color: string, intensity: number, d0: number, d1: number, z0: number, z1: number): void => {
    lamp(k.glow, k.m, color, intensity, s * (side + 0.045), k.y((z0 + z1) / 2) - (d0 + d1) / 2, (z0 + z1) / 2, 0.02, d1 - d0, (z0 - z1) * Math.hypot(1, H / len), 0, slope);
  };
  const side1 = (s: 1 | -1, layer: LayerId, paint: PaintName, d0: number, d1: number, z0: number, z1: number, out = 0): void => flank(k, layer, paint, s * (side + out), s, d0, d1, z0, z1);
  // the seam where the two roofs are crushed together: black, a few cm down, with torn cable lying along it
  deck(k, L.plain, 'black', -0.4, 0.4, foot, tip, -0.042);
  for (let z = foot - 1.5, i = 0; z > tip + 4; z -= 4.6, i++) {
    const x = (rnd() - 0.5) * 0.28; const x1 = (rnd() - 0.5) * 0.28;
    member(k.draw, k.m, L.plain, i % 3 === 0 ? 'orange' : 'silver', [x, k.y(z) - 0.012, z], [x1, k.y(z - 3.4) - 0.012, z - 3.4], 0.07);
  }
  for (const s of [-1, 1] as const) {
    const span = (a: number, b: number): [number, number] => [Math.min(s * a, s * b), Math.max(s * a, s * b)];
    /** Where this side's two cars part. */
    const gap = s < 0 ? 1.6 : -2.8;
    // ── the roof: dim sheet, darker toward both gutters, long ribs, the cooler units and a pantograph well on each car
    strip(L.plain, 'silver', ...span(0.4, 0.54), foot, tip, 0.02);
    strip(L.hull, 'charcoal', ...span(0.54, 0.95), foot, tip, 0, 2, s);
    strip(L.hull, 'grey', ...span(0.95, 4.95), foot, tip, 0, 0, s);
    strip(L.plain, 'silver', ...span(4.95, 5.1), foot, tip, 0.016);
    strip(L.hull, 'busRed', ...span(5.1, 5.62), foot, tip, 0.004, 1, s);
    strip(L.hull, 'slate', ...span(5.62, w), foot, tip, 0, 4, s);
    for (const x of [1.35, 4.35]) strip(L.plain, 'charcoal', ...span(x, x + 0.1), foot, tip, 0.012);
    // the red cap of the end car where it dips into the water
    strip(L.plain, 'busRed', ...span(0.54, 4.95), foot, foot - 1.5, 0.014);
    for (const [from, to] of [[foot - 0.5, gap + 0.8], [gap - 0.8, tip + CAB + 0.2]] as const) {
      const room = from - to;
      if (room < 4) continue;
      // two cooler units: a framed block of louvres, flush with the sheet
      for (const f of [0.24, 0.74]) {
        const z = from - room * f; const h = Math.min(2.5, room * 0.3);
        strip(L.plain, 'black', ...span(1.8, 3.95), z + h / 2, z - h / 2, 0.016);
        strip(L.shutter, 'silver', ...span(1.96, 3.79), z + h / 2 - 0.14, z - h / 2 + 0.14, 0.026);
        if (rich) for (const x of [2.3, 3.2]) strip(L.plain, 'black', ...span(x, x + 0.24), z + h / 2 - 0.3, z - h / 2 + 0.3, 0.034);
      }
      // the pantograph's well and what is left of it, folded flat
      const z = from - room * 0.49;
      strip(L.corrugated, 'charcoal', ...span(2.1, 3.65), z + 0.9, z - 0.9, 0.012);
      member(k.draw, k.m, L.plain, 'silver', [s * 2.25, k.y(z + 0.8) + 0.024, z + 0.8], [s * 3.5, k.y(z - 0.75) + 0.024, z - 0.75], 0.09, 0.035);
      member(k.draw, k.m, L.plain, 'silver', [s * 3.5, k.y(z + 0.8) + 0.024, z + 0.8], [s * 2.25, k.y(z - 0.75) + 0.024, z - 0.75], 0.09, 0.035);
    }
    // the bellows between the two cars, across the roof, between the two car ends and their tail marks
    strip(L.plain, 'black', ...span(0.4, w), gap + 0.62, gap - 0.62, 0.034);
    for (const dz of [0.36, 0, -0.36]) strip(L.plain, 'charcoal', ...span(0.5, w - 0.05), gap + dz + 0.08, gap + dz - 0.08, 0.043);
    for (const dz of [0.74, -0.74]) {
      strip(L.plain, 'silver', ...span(0.4, w), gap + dz + 0.1, gap + dz - 0.1, 0.03);
      for (const x of [1.0, 5.35]) lamp(k.glow, k.m, '#ff3a2a', 2.2, s * x, k.y(gap + dz * 1.4) + 0.036, gap + dz * 1.4, 0.34, 0.012, 0.14, 0, slope);
    }
    // ── the shoulder: the roof rolling over into the flank
    const roll: ReadonlyArray<readonly [number, number]> = [[w - 0.02, 0.004], [w + 0.22, 0.07], [w + 0.41, 0.2], [side, D.eave]];
    const turn: PaintName[] = ['grey', 'steel', 'steel'];
    for (let i = 0; i < roll.length - 1; i++) {
      const [x0, d0] = roll[i]!; const [x1, d1] = roll[i + 1]!;
      face(k.draw, k.m, L.hull, turn[i]!, [s * x0, k.y(foot) - d0, foot], [s * x0, k.y(tip) - d0, tip], [s * x1, k.y(foot) - d1, foot], [s * x1, k.y(tip) - d1, tip], [s * (d1 - d0), x1 - x0, 0], [0, i * 0.3, len, i * 0.3 + 0.3]);
    }
    // ── the flank: rain strip, window band, livery stripe, lower panel, skirt and the underframe into the water
    side1(s, L.plain, 'silver', D.eave, D.win0, foot, tip, 0.004);
    side1(s, L.plain, 'black', D.win0, D.win1, foot, tip);
    side1(s, L.hull, 'panelWhite', D.win1, D.stripe0, foot, tip);
    side1(s, L.plain, 'busRed', D.stripe0, D.stripe1, foot, tip, 0.008);
    side1(s, L.hull, 'white', D.stripe1, D.skirt, foot, tip);
    side1(s, L.hull, 'charcoal', D.skirt, D.under, foot, tip, -0.12);
    // windows between the doors, bay by bay: lit, some with a seat back or a hanging strap against the light, some dark or smashed
    const doors = s < 0 ? [foot - 4.2, foot - 10.2, gap - 3.6, gap - 8.2] : [foot - 3.4, foot - 10.4, gap - 3.4, tip + CAB + 2.6];
    const taken: Array<[number, number]> = [[gap + 0.62, gap - 0.62], [tip + CAB, tip], ...doors.map((z) => [z + 0.8, z - 0.8] as [number, number])];
    const free = (a: number, b: number): boolean => taken.every(([t0, t1]) => b >= t0 || a <= t1);
    for (let z = foot - 0.4; z - 1.3 > tip + CAB; z -= 1.55) {
      const z0 = z; const z1 = z - 1.3;
      if (!free(z0, z1)) continue;
      const r = rnd();
      if (r < 0.74) {
        pane(s, r < 0.58 ? '#ffd9a0' : '#bfe9ff', r < 0.58 ? 1.25 : 0.9, D.win0 + 0.09, D.win1 - 0.08, z0 - 0.07, z1 + 0.07);
        side1(s, L.plain, 'charcoal', D.win0 + 0.06, D.win1 - 0.05, (z0 + z1) / 2 + 0.035, (z0 + z1) / 2 - 0.035, 0.07);
        if (rich && r < 0.4) side1(s, L.plain, 'charcoal', D.win1 - 0.34, D.win1 - 0.08, z0 - 0.2, z0 - 0.5, 0.068);
      } else if (rich) {
        // a smashed one: shards of light along its frame
        for (let c = 0; c < 2; c++) member(k.draw, k.m, L.plain, 'silver', [s * (side + 0.02), k.y(z0) - D.win0 - rnd() * 0.7, z0 - 0.1], [s * (side + 0.02), k.y(z1) - D.win0 - rnd() * 0.7, z1 + 0.1], 0.04, 0.025);
      }
    }
    // pairs of sliding doors, a yellow surround, their own tall windows
    for (const z of doors) {
      if (z - 0.8 < tip + CAB || Math.abs(z - gap) < 1.45) continue;
      side1(s, L.plain, 'craneYellow', D.eave + 0.04, D.skirt - 0.02, z + 0.8, z - 0.8, 0.012);
      for (const dz of [0.37, -0.37]) {
        side1(s, L.shutter, 'panelWhite', D.eave + 0.11, D.skirt - 0.08, z + dz + 0.33, z + dz - 0.33, 0.022);
        side1(s, L.plain, 'black', D.win0 + 0.02, D.win1 + 0.12, z + dz + 0.23, z + dz - 0.23, 0.03);
        pane(s, '#fff0c8', 1.35, D.win0 + 0.08, D.win1 + 0.05, z + dz + 0.17, z + dz - 0.17);
      }
    }
    // the bellows on the flank: deep pleats from the shoulder to the skirt
    side1(s, L.plain, 'black', D.eave - 0.04, D.under - 0.5, gap + 0.55, gap - 0.55, 0.03);
    for (const dz of [0.36, 0, -0.36]) side1(s, L.plain, 'grey', D.eave + 0.02, D.skirt, gap + dz + 0.06, gap + dz - 0.06, 0.07);
    // ── the cab at the lip: red nose paint round the corner, the wrapped side screen, the lit route number, head and tail lamps
    const c0 = tip + CAB; const c1 = tip;
    side1(s, L.plain, 'busRed', D.eave, D.skirt, c0, c1, 0.016);
    side1(s, L.plain, 'panelWhite', D.eave - 0.02, D.skirt, c0 + 0.12, c0, 0.034);
    side1(s, L.plain, 'black', D.win0 - 0.1, D.win1 + 0.16, c0 - 0.5, c1 + 0.14, 0.026);
    side1(s, L.curtain, 'slate', D.win0, D.win1 + 0.06, c0 - 0.62, c1 + 0.24, 0.036);
    pane(s, '#ffd9a0', 0.8, D.win1 - 0.16, D.win1 - 0.02, c0 - 0.8, c1 + 0.45);
    pane(s, PAL.amber, 2.2, D.eave + 0.01, D.eave + 0.14, c0 - 1.0, c1 + 1.0);
    for (const [dz, color, intensity] of [[0.36, '#fff4dc', 4.4], [0.98, '#fff4dc', 4.4], [1.55, '#ff3a2a', 3.0]] as const) {
      lamp(k.glow, k.m, color, intensity, s * (side + 0.08), k.y(c1 + dz) - D.stripe1 - 0.34, c1 + dz, 0.08, 0.26, 0.34, 0, slope);
    }
    // the destination arrows of the line along the lower panel
    for (let z = foot - 6.5; z > tip + CAB + 3; z -= 8.4) if (free(z + 1.2, z - 1.2)) side1(s, L.signs, 'neonCyan', D.stripe1 + 0.14, D.stripe1 + 0.6, z + 1.2, z - 1.2, 0.02);
    // ── a bogie thrown clear, lying half under water beside the foot
    const bz = foot - (s < 0 ? 6.4 : 8.2);
    const top = Math.min(0.34, k.y(bz) - 0.04);
    part(k.draw, k.m, L.plain, 'rust', s * (side + 0.75), top - 0.52, bz, 0.5, 0.3, 3.3, 0, slope * 0.5);
    for (const dz of [-1.05, 1.05]) {
      const x = s * (side + 0.42);
      const wheel = (dx: number, r: number, t: number, paint: PaintName, seg: number): void => {
        const p = new THREE.Vector3(x + s * dx, top - 0.58, bz + dz).applyMatrix4(k.m);
        const m = new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().compose(new THREE.Vector3(x + s * dx, top - 0.58, bz + dz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -s * Math.PI / 2)), new THREE.Vector3(1, 1, 1)));
        k.draw.at(L.plain, paint, p.x, p.z).cyl(m, r, r, t, seg, 'both');
      };
      wheel(0, 0.58, 0.26, 'steel', rich ? 14 : 8);
      wheel(0.2, 0.44, 0.1, 'black', rich ? 14 : 8);
      wheel(0.28, 0.15, 0.1, 'silver', 6);
    }
    // faded amber guide chevrons painted on the roofs
    for (let z = foot - 4.5; z > tip + CAB; z -= 5.4) if (Math.abs(z - gap) > 1.6) for (const m of [-1, 1]) lamp(k.glow, k.m, PAL.amber, 1.7, s * 2.9 + m * 0.42, k.y(z + 0.22) + 0.036, z + 0.22, 0.2, 0.012, 1.25, m * 0.7, ...onDeck(slope, m * 0.7));
    // ── toward the foot the flanks run under the flood, so the car shows itself on the roll of its shoulder: a clerestory of
    // lit panes in a black band, two pairs of doors let into it, and the end car's cab: its screen, head lamps and blind
    const flat = (color: string, intensity: number, x: number, z: number, sx: number, sz: number, lift: number): void => lamp(k.glow, k.m, color, intensity, s * x, k.y(z) + lift, z, sx, 0.012, sz, 0, slope);
    const entry: Array<[number, number]> = [[foot - 3.4, foot - 5.1], [foot - 10.0, foot - 11.7]];
    for (let z = foot - 1.7; z > foot - 15; z -= 1.5) {
      if (entry.some(([a, b]) => z - 1.15 < a && z > b) || Math.abs(z - 0.6 - gap) < 1.3) continue;
      strip(L.plain, 'black', ...span(5.08, 5.9), z, z - 1.2, 0.02);
      flat(rnd() < 0.8 ? '#ffd9a0' : '#bfe9ff', 1.35, 5.49, z - 0.6, 0.56, 0.96, 0.032);
    }
    for (const [a, b] of entry) {
      strip(L.plain, 'craneYellow', ...span(4.62, 5.98), a, b, 0.024);
      for (const [p, q] of [[a - 0.12, (a + b) / 2 + 0.05], [(a + b) / 2 - 0.05, b + 0.12]] as const) {
        strip(L.shutter, 'panelWhite', ...span(4.72, 5.88), p, q, 0.032);
        strip(L.plain, 'black', ...span(4.94, 5.62), p - 0.1, q + 0.1, 0.038);
        flat('#fff0c8', 1.3, 5.28, (p + q) / 2, 0.5, p - q - 0.34, 0.0385);
      }
    }
    strip(L.plain, 'black', ...span(0.95, 4.5), foot - 0.4, foot - 1.22, 0.024);
    strip(L.curtain, 'slate', ...span(1.1, 2.62), foot - 0.5, foot - 1.12, 0.032);
    strip(L.curtain, 'slate', ...span(2.82, 4.35), foot - 0.5, foot - 1.12, 0.032);
    flat(PAL.amber, 2.2, 2.72, foot - 1.4, 1.5, 0.16, 0.034);
    for (const x of [0.78, 4.78]) flat('#fff4dc', 3.8, x, foot - 0.32, 0.34, 0.22, 0.034);
  }
  // ── the ends under the lip: each leading cab's face, its wrapped screens, destination blind, head lamps and coupler
  ends(k, L.hull, 'busRed', side, D.under);
  const zl = tip - 0.05;
  for (const s of [-1, 1] as const) {
    const F = (paint: PaintName, layer: LayerId, x0: number, x1: number, d0: number, d1: number, out: number): void => {
      face(k.draw, k.m, layer, paint, [s * x1, H - d1, zl - out], [s * x0, H - d1, zl - out], [s * x1, H - d0, zl - out], [s * x0, H - d0, zl - out], [0, 0, -1], [0, 0, Math.abs(x1 - x0), d1 - d0]);
    };
    F('black', L.plain, 0.5, side - 0.35, 0.36, 1.62, 0.01);
    F('silver', L.carWindows, 0.72, 3.1, 0.5, 1.5, 0.025);
    F('silver', L.carWindows, 3.35, side - 0.55, 0.5, 1.5, 0.025);
    F('panelWhite', L.plain, 0.3, side - 0.15, 1.72, 1.9, 0.015);
    lamp(k.glow, k.m, PAL.amber, 2.4, s * 3.2, H - 0.3, zl - 0.07, 2.2, 0.16, 0.06);
    for (const x of [side - 0.75, side - 1.45]) lamp(k.glow, k.m, '#fff4dc', 4.2, s * x, H - 2.18, zl - 0.07, 0.42, 0.28, 0.08);
    lamp(k.glow, k.m, '#ff2a2a', 2.8, s * 1.0, H - 2.18, zl - 0.07, 0.42, 0.24, 0.08);
    part(k.draw, k.m, L.plain, 'black', s * 2.9, H - 2.55, zl - 0.45, 0.6, 0.4, 0.9);
    for (let i = 0; i < 3; i++) {
      const x = s * (0.3 + rnd() * 5.4); const y = H - 1.9 - rnd() * 0.9;
      member(k.draw, k.m, L.plain, i % 2 ? 'silver' : 'black', [x, y, zl], [x + (rnd() - 0.5) * 0.9, y - rnd() * 0.9, zl - 0.4 - rnd() * 0.7], 0.1);
    }
  }
  lights(k, PAL.amber, PAL.pink, w + 0.02);
  wake(k, side + 0.1, 0.42);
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
    flank(k, L.hull, 'charcoal', s * (w + 0.06), s, 0.34, 2.5, foot, tip);
    // the joint between the walkway and the girder's flange, and the end diaphragm bolted across the foot
    strip(L.plain, 'black', ...span(w - 1.44, w - 1.35), 0.02);
    strip(L.hull, 'steel', ...span(0.66, w), 0.03, foot, foot - 0.62);
    for (let x = 1.0; x < w - 0.2; x += rich ? 0.62 : 1.24) strip(L.plain, 'black', ...span(x, x + 0.16), 0.04, foot - 0.22, foot - 0.4);
    strip(L.hazard, 'concrete', ...span(w - 1.35, w), 0.034, foot - 0.62, foot - 2.6);
    part(k.draw, k.m, L.plain, 'concreteWarm', s * (w + 0.22), H / 2 - 2.62, 0, 0.62, 0.3, run, 0, slope);
    for (let z = foot - 1.2, i = 0; z > tip + 0.6; z -= 2.2, i++) {
      member(k.draw, k.m, L.plain, 'steel', [s * (w + 0.6), k.y(z) - 0.6, z], [s * (w + 0.12), k.y(z) - 1.25, z], 0.16);
      member(k.draw, k.m, L.plain, 'concreteWarm', [s * (w + 0.15), k.y(z) - 0.62, z], [s * (w + 0.15), k.y(z) - 2.5, z], 0.32);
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

/**
 * A shipping container adrift, tipped: its corrugated lid is the deck, framed by the roof rails with a corner casting at each end
 * and in the middle; ribbed sides, the double doors with their locking bars under the lip, oil drums lashed alongside as floats,
 * a snapped lashing chain trailing from a corner and uniform chevrons painted up the lid.
 */
function lidRamp(k: Kit): void {
  const { W, L: len, H } = k.r;
  const w = W / 2;
  const slope = Math.atan2(H, len);
  const run = Math.hypot(len, H);
  const foot = len / 2; const tip = -len / 2;
  const rich = !k.draw.lite;
  const strip = (layer: LayerId, paint: PaintName, x0: number, x1: number, z0: number, z1: number, lift: number): void => deck(k, layer, paint, x0, x1, z0, z1, lift);
  deck(k, L.corrugated, 'orange', -w, w, foot, tip, 0, 0, 0);
  // the lid's own frame, flush: the two roof rails, the end beams and the cross bows between them
  for (const s of [-1, 1] as const) strip(L.plain, 'rust', Math.min(s * (w - 0.34), s * w), Math.max(s * (w - 0.34), s * w), foot, tip, 0.016);
  for (const z of [foot - 0.2, tip + 0.2]) strip(L.plain, 'rust', -w + 0.34, w - 0.34, z + 0.2, z - 0.2, 0.018);
  for (let z = foot - len / 4; z > tip + 1; z -= len / 4) strip(L.plain, 'rust', -w + 0.34, w - 0.34, z + 0.07, z - 0.07, 0.014);
  for (const s of [-1, 1] as const) {
    flank(k, L.container, 'orange', s * (w + 0.03), s, 0.02, 2.55, foot, tip, 0, 2.6);
    // the side's pressed ribs and its bottom rail
    for (let z = foot - 0.75; z > tip + 0.6; z -= rich ? 0.92 : 1.84) part(k.draw, k.m, L.plain, 'orange', s * (w + 0.07), k.y(z) - 1.3, z, 0.09, 2.2, 0.2);
    part(k.draw, k.m, L.plain, 'rust', s * (w + 0.14), H / 2 - 0.12, 0, 0.26, 0.24, run, 0, slope);
    part(k.draw, k.m, L.plain, 'rust', s * (w + 0.12), H / 2 - 2.48, 0, 0.22, 0.26, run, 0, slope);
    // corner castings: a steel block with its slotted eye, flush on top
    for (const z of [foot - 0.32, 0, tip + 0.32]) {
      part(k.draw, k.m, L.plain, 'steel', s * (w + 0.19), k.y(z) - 0.22, z, 0.48, 0.44, 0.66, 0, slope);
      part(k.draw, k.m, L.plain, 'black', s * (w + 0.445), k.y(z) - 0.22, z, 0.04, 0.16, 0.34, 0, slope);
      strip(L.plain, 'silver', Math.min(s * (w - 0.42), s * (w - 0.02)), Math.max(s * (w - 0.42), s * (w - 0.02)), z + 0.3, z - 0.3, 0.026);
      strip(L.plain, 'black', Math.min(s * (w - 0.3), s * (w - 0.14)), Math.max(s * (w - 0.3), s * (w - 0.14)), z + 0.16, z - 0.16, 0.032);
      if (z !== 0) part(k.draw, k.m, L.plain, 'steel', s * (w + 0.19), k.y(z) - 2.4, z, 0.48, 0.4, 0.66, 0, slope);
    }
    // oil drums lashed alongside as floats, each in its two steel straps
    for (let z = foot - 2; z > tip + 2; z -= 3.6) {
      const drum = (r: number, t: number, dz: number, paint: PaintName, seg: number): void => {
        const at = new THREE.Vector3(s * (w + 0.75), -0.2, z + dz);
        const p = at.clone().applyMatrix4(k.m);
        k.draw.at(L.plain, paint, p.x, p.z).cyl(new THREE.Matrix4().multiplyMatrices(k.m, new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1))), r, r, t, seg, 'both');
      };
      drum(0.5, 1.3, -0.65, 'blue', rich ? 10 : 7);
      if (rich) for (const dz of [-0.4, 0.34]) drum(0.53, 0.09, dz, 'steel', 10);
      member(k.draw, k.m, L.plain, 'black', [s * (w + 0.75), 0.34, z], [s * (w + 0.1), Math.max(0.34, k.y(z) - 0.4), z], 0.07);
    }
  }
  // under the lip: the double doors, their four locking bars with cam keepers and handles, hinges at the posts
  ends(k, L.containerEnd, 'orange', w, 2.5);
  const zd = tip - 0.07;
  part(k.draw, k.m, L.plain, 'black', 0, H - 1.28, zd + 0.04, 0.1, 2.26, 0.04);
  for (const x of [-w * 0.68, -w * 0.24, w * 0.24, w * 0.68]) {
    part(k.draw, k.m, L.plain, 'silver', x, H - 1.28, zd - 0.05, 0.1, 2.3, 0.1);
    for (const y of [H - 0.26, H - 2.3]) part(k.draw, k.m, L.plain, 'steel', x, y, zd - 0.06, 0.34, 0.16, 0.16);
    part(k.draw, k.m, L.plain, 'steel', x + (x < 0 ? 0.36 : -0.36), H - 1.45, zd - 0.08, 0.68, 0.1, 0.08);
  }
  for (const x of [-w + 0.12, w - 0.12]) for (const y of [H - 0.6, H - 1.35, H - 2.1]) part(k.draw, k.m, L.plain, 'steel', x, y, zd - 0.06, 0.22, 0.3, 0.14);
  for (const y of [H - 0.13, H - 2.48]) part(k.draw, k.m, L.plain, 'rust', 0, y, zd - 0.02, W + 0.2, 0.24, 0.14);
  // a snapped lashing chain hanging from the lip's corner into the water, its last link opened out
  for (let i = 0, y = H - 0.5; y > -0.7; i++, y -= 0.3) {
    part(k.draw, k.m, L.plain, 'silver', w + 0.52 + i * 0.055, y, tip + 0.28 - i * 0.07, i % 2 ? 0.26 : 0.09, 0.36, i % 2 ? 0.09 : 0.26, 0, 0, -0.16);
  }
  part(k.draw, k.m, L.plain, 'craneYellow', w + 0.5, H - 0.3, tip + 0.3, 0.2, 0.34, 0.2);
  // uniform chevrons painted up the lid, pointing the way
  for (let z = foot - 3.2; z > tip + 2.2; z -= 3.4) {
    for (const m of [-1, 1]) {
      const yaw = Math.atan2(m * 1.5, 1.15);
      lamp(k.glow, k.m, PAL.ice, 1.7, m * 0.75, k.y(z) + 0.03, z, 0.34, 0.012, 1.9, yaw, ...onDeck(slope, yaw));
    }
  }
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
