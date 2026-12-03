/**
 * FROSTMAW FJORD ramps. The physics wedge of every ramp (src/tracks/ramps.ts) is untouched and every deck's top lies exactly on it
 * (nothing inside the footprint stands more than 3 cm proud); the bodies are the course's own:
 *
 *  'stone'  thick tilted ice floes (the vault feeder, the floe jump, and the slab the calving drops): one broad slab of dark wet
 *           ice with a few narrow blue cracks, wind-driven snow lying across it, broken plates and points heaved up along its
 *           sides, thick fractured flanks, and lamp stakes standing beside it (nothing lit lies on the way up itself).
 *  'reef'   the icebreaker's bow wave and stern wake: heaped dark water, rounded down its flanks, with broken foam sliding off it
 *           and a curling crest of foam breaking over the lip, spray, buoys and brash ice riding alongside.
 *  'wood'   the skerry hop: an old timber jetty ramp on piles and steel floats, planked, drifted with snow.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { RampDef } from '../../../../core/types';
import { createRampPose, type RampPose } from '../../../ramps';
import { LFrame } from '../../dynamic/propGeo';
import { xf, type GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, PATTERNS, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { foamCurlMaterial, foamPadMaterial, swellMaterial } from '../materials';
import { boulder, facets, floeSlab, icicleAt, shard } from '../shapes';
import { PadBatch } from './curtains';
import { lite, member } from './truss';
import { GroupOut, KitOut, type Out } from './out';

interface R {
  ctx: BuildContext;
  def: RampDef;
  pose: RampPose;
  F: LFrame;
  out: Out;
  rnd: () => number;
  W: number; L: number; H: number;
  wy: number;
  pads: PadBatch;
  yaw: number;
}

/** Height of the physics plane at local z (-L/2 the lip, +L/2 the approach). */
const topY = (r: R, z: number): number => r.H * (0.5 - z / r.L);

/** A strip lying on the wedge plane over lateral [x0, x1] and local z [z0 (approach), z1 (lip)], `lift` above it. */
function onPlane(r: R, g: GeoBuilder, x0: number, x1: number, z0: number, z1: number, lift: number, rows = 2, cols = 2): void {
  const pts = new Float32Array(rows * cols * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    const z = z0 + ((z1 - z0) * i) / (rows - 1);
    for (let j = 0; j < cols; j++) {
      const x = x0 + ((x1 - x0) * j) / (cols - 1);
      r.F.point(x, topY(r, z) + lift, z, p);
      pts.set([p.x, p.y, p.z], (i * cols + j) * 3);
    }
  }
  // rows run up the ramp (toward -Z), columns to +X: colDir x rowDir faces up
  g.grid(rows, cols, pts, {});
}

type P3 = [number, number, number];

/** The three ribbons of the deck's cracks: the blue recess, the deeper thread down it, the frost along one lip. */
interface CrackTris { recess: number[]; deep: number[]; frost: number[] }

/**
 * A tongue of wind-driven snow lying across the deck from (x, z) along `angle` (0 = across, toward +x): thin, ragged, tapered
 * to nothing at both ends, never more than 3 cm proud of the wedge.
 */
function windTongue(r: R, out: number[], x: number, z: number, angle: number, length: number, width: number): void {
  const n = 9;
  const ca = Math.cos(angle); const sa = Math.sin(angle);
  const edge: [P3[], P3[]] = [[], []];
  const mid: P3[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const along = (t - 0.5) * length;
    const bend = Math.sin(t * 5.3 + x) * width * 0.4;
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(0.985, Math.max(0.015, t))), 0.6);
    const at = (across: number, lift: number): P3 => {
      const px = Math.max(-r.W / 2 + 0.05, Math.min(r.W / 2 - 0.05, x + ca * along - sa * (across + bend)));
      const pz = Math.max(-r.L / 2 + 0.1, Math.min(r.L / 2 - 0.1, z + sa * along + ca * (across + bend)));
      return [px, topY(r, pz) + lift, pz];
    };
    edge[0].push(at(-w * (0.35 + r.rnd() * 0.45), 0.011));
    mid.push(at((r.rnd() - 0.5) * w * 0.3, 0.025));
    edge[1].push(at(w * (0.35 + r.rnd() * 0.75), 0.011));
  }
  for (let i = 0; i + 1 < n; i++) {
    for (const e of edge) {
      top(out, e[i]!, mid[i]!, mid[i + 1]!);
      top(out, e[i]!, mid[i + 1]!, e[i + 1]!);
    }
  }
}

/** Triangles lying on (or just under) the wedge, wound to face up whatever order their corners come in. */
function top(out: number[], a: P3, b: P3, c: P3): void {
  const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if (up >= 0) out.push(...a, ...b, ...c);
  else out.push(...a, ...c, ...b);
}

/** A broken patch lying on the deck: an irregular fan about (x, z), its rim `rim` and its middle `crown` over the wedge. */
function patch(r: R, out: number[], x: number, z: number, rx: number, rz: number, rim: number, crown: number, sides = 7): void {
  const mid: P3 = [x, topY(r, z) + crown, z];
  const a0 = r.rnd() * 6.28;
  const ring: P3[] = [];
  const n = sides + 5;
  const lobe = r.rnd() * 6.28; const nick = r.rnd() * 6.28;
  for (let k = 0; k < n; k++) {
    const a = a0 + (k / n) * Math.PI * 2;
    // lobed and nicked, so that no drift shows a straight side or reads as a cut-out shape
    const q = 0.78 + 0.24 * Math.sin(a * 2 + lobe) + 0.14 * Math.sin(a * 5 + nick) + (r.rnd() - 0.5) * 0.34;
    const px = Math.max(-r.W / 2, Math.min(r.W / 2, x + Math.cos(a) * rx * q));
    const pz = Math.max(-r.L / 2 + 0.05, Math.min(r.L / 2, z + Math.sin(a) * rz * q));
    ring.push([px, topY(r, pz) + rim, pz]);
  }
  for (let k = 0; k < n; k++) top(out, mid, ring[k]!, ring[(k + 1) % n]!);
}

/** Three lamp stakes standing in the water beside each edge, `out` metres off it: they mark the way up the wedge. */
function stakes(r: R, out: number, wood: 'steel' | 'jetty'): void {
  const p = new THREE.Vector3();
  for (const sd of [-1, 1]) {
    for (const f of [0.31, -0.02, -0.33]) {
      const z = f * r.L + (r.rnd() - 0.5) * 0.7;
      const x = sd * (r.W / 2 + out + r.rnd() * 0.25);
      const h = Math.max(0.5, topY(r, z)) + 0.62;
      r.out.paint(wood).cyl(r.F.m(x, -1.4, z, 1, 1, 1, 0, (r.rnd() - 0.5) * 0.05, (r.rnd() - 0.5) * 0.05), 0.15, 0.11, h + 1.2, 5, 'none');
      r.F.point(x, h + 0.1, z, p);
      lantern({ frame: r.out.paint('steel'), glow: r.out.glow(PAL.lantern, 3.2) }, p.x, p.y, p.z, 0.21, r.yaw);
    }
  }
}

/**
 * A flank of broken ice from the deck edge down under the water: a faceted face along side `sd` (or across the lip / approach).
 * `edge(t)` is the deck edge point, `n` the outward direction, in ramp coordinates.
 */
function flank(r: R, g: GeoBuilder, edge: (t: number) => P3, n: [number, number], steps: number, bulge: number, salt: number): void {
  const out: number[] = [];
  const rows: P3[][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const [x, y, z] = edge(t);
    const k = fbm3(x * 0.33 + salt, z * 0.33, salt * 0.7, 3);
    const k2 = fbm3(z * 0.5, x * 0.5 + salt, 2.1, 2);
    const o = bulge * (0.25 + 1.4 * Math.max(0, k - 0.3)) * (i % 2 === 0 ? 1 : 0.45);
    const mid = Math.min(y - 0.2, y * 0.42 - 0.15 + (k2 - 0.5) * 0.7);
    rows.push([
      [x, y - 0.005, z],
      [x + n[0] * (o * 0.55 + 0.04), y - 0.22 - k2 * 0.28, z + n[1] * (o * 0.55 + 0.04)],
      [x + n[0] * o * 1.25, mid, z + n[1] * o * 1.25],
      [x + n[0] * (o * 0.5), -2.4, z + n[1] * (o * 0.5)],
    ]);
  }
  const push = (a: readonly number[], b: readonly number[], c: readonly number[]): void => {
    // wind every triangle so its face looks outward
    const ux = b[0]! - a[0]!; const uy = b[1]! - a[1]!; const uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!; const vy = c[1]! - a[1]!; const vz = c[2]! - a[2]!;
    const nx = uy * vz - uz * vy; const nz = ux * vy - uy * vx;
    if (nx * n[0] + nz * n[1] >= 0) out.push(...a, ...b, ...c);
    else out.push(...a, ...c, ...b);
  };
  for (let i = 0; i < steps; i++) {
    for (let k = 0; k < 3; k++) {
      const a = rows[i]![k]!; const b = rows[i + 1]![k]!; const c = rows[i]![k + 1]!; const d = rows[i + 1]![k + 1]!;
      push(a, b, c);
      push(b, d, c);
    }
  }
  facets(g, r.F.base, out);
}

/**
 * A crack across the wet top: a narrow blue recess wandering from (x, z) along `heading`, tapering to nothing at both ends, with
 * a thread of deeper blue down it and frost caught along one lip (a plain dark ribbon read as a line painted on the deck).
 */
function crack(r: R, out: CrackTris, x: number, z: number, heading: number, length: number, width: number, branch: boolean): void {
  const steps = Math.max(3, Math.round(length / 0.75));
  const pts: Array<[number, number]> = [[x, z]];
  let a = heading;
  for (let i = 1; i <= steps; i++) {
    a += (r.rnd() - 0.5) * 1.25 + (heading - a) * 0.35;
    const [px, pz] = pts[i - 1]!;
    const step = (length / steps) * (0.6 + r.rnd() * 0.8);
    const nx = px + Math.cos(a) * step;
    const nz = pz + Math.sin(a) * step;
    if (Math.abs(nx) > r.W / 2 - 0.9 || Math.abs(nz) > r.L / 2 - 0.5) break;
    pts.push([nx, nz]);
  }
  if (pts.length < 3) return;
  /** Point `at` half-widths across the crack at node i (-1 .. 1 are its edges). */
  const side = (i: number, at: number, lift: number): P3 => {
    const [px, pz] = pts[i]!;
    const [qx, qz] = pts[Math.min(pts.length - 1, i + 1)]!;
    const [ox, oz] = pts[Math.max(0, i - 1)]!;
    const len = Math.hypot(qx - ox, qz - oz) || 1;
    const half = (width * Math.pow(Math.sin((Math.PI * (i + 0.15)) / (pts.length - 0.7)), 0.7) * (0.7 + 0.6 * ((i * 7) % 3) / 2)) / 2;
    const wx = px - ((qz - oz) / len) * half * at;
    const wz = pz + ((qx - ox) / len) * half * at;
    return [wx, topY(r, wz) + lift, wz];
  };
  const strip = (list: number[], a: number, b: number, lift: number): void => {
    for (let i = 0; i + 1 < pts.length; i++) {
      top(list, side(i, a, lift), side(i, b, lift), side(i + 1, b, lift));
      top(list, side(i, a, lift), side(i + 1, b, lift), side(i + 1, a, lift));
    }
  };
  strip(out.recess, -0.8, 0.8, 0.014);
  strip(out.deep, -0.34, 0.18, 0.018);
  strip(out.frost, 0.8, 1.55, 0.013);
  if (branch) {
    const k = 1 + Math.floor(r.rnd() * (pts.length - 2));
    const [bx, bz] = pts[k]!;
    crack(r, out, bx, bz, heading + (r.rnd() < 0.5 ? -1 : 1) * (0.7 + r.rnd() * 0.6), length * (0.3 + r.rnd() * 0.25), width * 0.6, false);
  }
}

/**
 * A tilted floe, one broad slab: its top exactly on the wedge, swept dark wet ice split by a few narrow cracks and streaked
 * with wind-driven snow; its outline broken and thick, with fractured flanks, slabs heaved on edge into low pressure ridges
 * beside it, snow drifted along both sides and lamp stakes off its edges.
 */
function floeRamp(r: R, salt: number): void {
  const { W, L, H, F, rnd, wy } = r;
  const nx = Math.max(6, Math.round(W / 2.3));
  const nz = Math.max(9, Math.round(L / 2.3));
  const bite = Math.min(0.85, W * 0.06);
  /** How far the broken outline stands out (+) or is bitten in (-) at distance `t` round the edge. */
  const jag = (t: number, k: number): number => {
    const n = (fbm3(t * 0.31 + k, 1.3, salt, 3) - 0.5) * 3.4 + (rnd() - 0.5) * 0.8;
    return Math.max(-bite, Math.min(1.1, n));
  };
  const lattice: Array<Array<[number, number]>> = [];
  for (let j = 0; j <= nz; j++) {
    const row: Array<[number, number]> = [];
    for (let i = 0; i <= nx; i++) {
      const edgeX = i === 0 || i === nx;
      const edgeZ = j === 0 || j === nz;
      let x = -W / 2 + (i / nx) * W + (edgeX ? 0 : (rnd() - 0.5) * 0.6 * (W / nx));
      let z = L / 2 - (j / nz) * L + (edgeZ ? 0 : (rnd() - 0.5) * 0.6 * (L / nz));
      if (edgeX) { x = (i === 0 ? -1 : 1) * (W / 2 + jag(z, i)); z += (rnd() - 0.5) * 0.9; }
      if (edgeZ) z = j === 0 ? L / 2 + jag(x, 40) * 0.8 : -L / 2 + Math.max(-0.08, rnd() * 0.5 - 0.15);
      row.push([x, z]);
    }
    lattice.push(row);
  }
  const at = (i: number, j: number): P3 => { const [x, z] = lattice[j]![i]!; return [x, topY(r, z) - 0.004 + (fbm3(x * 0.7, 2, z * 0.7, 2) - 0.5) * 0.022, z]; };
  const sheet: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = at(i, j); const b = at(i + 1, j); const c = at(i + 1, j + 1); const d = at(i, j + 1);
      if (rnd() < 0.5) { top(sheet, a, b, c); top(sheet, a, c, d); } else { top(sheet, a, b, d); top(sheet, b, c, d); }
    }
  }
  facets(r.out.floe(), F.base, sheet);
  // a few long cracks, no two alike and none of them square to the ramp
  const cracks: CrackTris = { recess: [], deep: [], frost: [] };
  const long = Math.max(4, Math.round((W * L) / 110));
  for (let k = 0; k < long; k++) {
    const fromSide = k % 3 !== 2;
    const sd = k % 2 === 0 ? -1 : 1;
    const z = L / 2 - 2 - ((k + rnd() * 0.7) / long) * (L - 4);
    const x = fromSide ? sd * (W / 2 - 1) : (rnd() - 0.5) * W * 0.5;
    const heading = fromSide ? (sd < 0 ? 0 : Math.PI) + (rnd() - 0.5) * 1.3 : -Math.PI / 2 + (rnd() - 0.5) * 1.1;
    crack(r, cracks, x, z, heading, 4 + rnd() * rnd() * Math.min(14, W * 0.65), 0.09 + rnd() * rnd() * 0.15, rnd() < 0.7);
  }
  facets(r.out.paint('crevice'), F.base, cracks.recess);
  facets(r.out.paint('rift'), F.base, cracks.deep);
  // snow drifted deep along both sides in long uneven tongues (out on the ice the floe material's own rime does the rest)
  const drifts: number[] = [];
  for (const sd of [-1, 1] as const) {
    for (let z = L / 2 - 1.2; z > -L / 2 + 0.8; z -= 1.9 + rnd() * rnd() * 5) {
      const rx = 0.35 + rnd() * rnd() * Math.min(2.4, W * 0.11);
      patch(r, drifts, sd * (W / 2 - 0.25 - rx * 0.5), z, rx, 1 + rnd() * 2.4, 0.012, 0.027 + rnd() * 0.002, 9);
    }
  }
  // broken tongues of it along the foot, where the floe comes out of the water: they draw its leading edge from far off
  for (let x = -W / 2 + 1 + rnd(); x < W / 2 - 1; x += 2.6 + rnd() * 3.2) patch(r, drifts, x, L / 2 - 0.55, 0.8 + rnd() * 1.5, 0.4 + rnd() * 0.6, 0.014, 0.027, 8);
  // and long thin tongues the wind has driven across the deck, all leaning the same way: the sheet reads as ice that lies in
  // the weather, not as a painted ramp
  const wind = 0.35 + rnd() * 0.25;
  const tongues = Math.max(5, Math.round((W * L) / 62));
  for (let k = 0; k < tongues; k++) {
    const z = L / 2 - 2.5 - ((k + rnd() * 0.8) / tongues) * (L - 4.5);
    const x = ((k * 0.618 + rnd() * 0.25) % 1 - 0.5) * (W - 3);
    windTongue(r, drifts, x, z, wind + (rnd() - 0.5) * 0.22, 2.2 + rnd() * rnd() * 6, 0.16 + rnd() * 0.34);
  }
  facets(r.out.terrain('plaster', -1000), F.base, drifts);
  facets(r.out.paint('white'), F.base, cracks.frost);

  const ice = r.out.ice(wy);
  const along = (pts: ReadonlyArray<[number, number]>) => (t: number): P3 => {
    const f = Math.min(pts.length - 1.0001, t * (pts.length - 1));
    const i = Math.floor(f); const k = f - i;
    const x = pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * k;
    const z = pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * k;
    return [x, topY(r, z) - 0.012, z];
  };
  for (const sd of [-1, 1] as const) {
    const rim = lattice.map((row) => row[sd < 0 ? 0 : nx]!);
    flank(r, ice, along(rim), [sd, 0], rim.length * 2 - 2, 1.25, salt + sd * 5);
    // columns of ice shoved up under the edge, none of them reaching the deck
    for (let z = L / 2 - 4; z > -L / 2 + 1; z -= (lite(r.ctx.quality) ? 6.4 : 3.6) + rnd() * 2.4) {
      const h = topY(r, z);
      if (h < 0.55) continue;
      const rad = 0.45 + rnd() * 0.55;
      shard(ice, F.m(sd * (W / 2 + 0.35 + rnd() * 0.5), -2.2, z + (rnd() - 0.5), 1, 1, 1, rnd() * 6), rad, rad * 0.62, h + 2.2 - 0.25 - rnd() * 0.5, 5, rnd, 0.22, 2);
    }
  }
  flank(r, ice, along(lattice[nz]!), [0, -1], nx * 2, 1.5, salt + 11);
  flank(r, r.out.floe(), along(lattice[0]!), [0, 1], nx, 0.22, salt + 17);
  // pressure ridges beside the way up: broken plates and points of ice heaved on edge in uneven heaps, snow banked against them.
  // All of it is the clear ice itself (snow on what faces up): lumps of the snowfield showed bare rock on their steep faces and
  // lay along the ramp like grey dice
  for (const sd of [-1, 1] as const) {
    for (let z = L / 2 - 1.5 - rnd() * 2; z > -L / 2 + 0.6; z -= (lite(r.ctx.quality) ? 4.8 : 2.6) + rnd() * rnd() * 5.5) {
      const h = topY(r, z);
      const plates = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < plates; k++) {
        const rad = 0.4 + rnd() * rnd() * 0.95;
        const zz = z + (k - plates / 2) * rad * 0.9 + (rnd() - 0.5) * 0.5;
        floeSlab(k === 0 ? ice : r.out.ice(wy - 4), F.m(sd * (W / 2 + 0.75 + rad * 0.45 + rnd() * 0.35), topY(r, zz) - 0.22 + rnd() * 0.22, zz, 1, 1, 0.55 + rnd() * 0.5, rnd() * 6, (rnd() - 0.5) * 1.2, sd * (0.35 + rnd() * 0.75)), rad, 0.12 + rnd() * 0.14, 7 + Math.floor(rnd() * 3), rnd);
      }
      // a broken point or two standing out of the heap, leaning every way
      if (rnd() < 0.7) {
        const rad = 0.22 + rnd() * 0.34;
        shard(ice, F.m(sd * (W / 2 + 0.7 + rad + rnd() * 0.5), h - 0.75, z + (rnd() - 0.5) * 1.4, 1, 1, 1, rnd() * 6, (rnd() - 0.5) * 0.8, -sd * (0.15 + rnd() * 0.55)), rad, rad * 0.35, 0.8 + rnd() * rnd() * 1.1, 6, rnd, 0.34, 2);
      }
      if (rnd() < 0.7) {
        const rad = 0.3 + rnd() * 0.4;
        boulder(r.out.ice(wy - 4), F.m(sd * (W / 2 + 0.6 + rad * 0.9), h - 0.46, z + (rnd() - 0.5) * 1.6, rad * 1.5, rad * 0.42, rad * 2.4, rnd() * 0.5, Math.atan2(H, L)), salt + z + sd, 0.52);
      }
    }
  }
  // icicles under the lip and slabs broken off round the foot
  const frost = r.ctx.kit.custom(shared(r.ctx).ice, r.pose.x, r.pose.z, false);
  const p = new THREE.Vector3();
  if (!r.def.catastrophe) {
    for (let x = -W / 2 + 0.8; x < W / 2 - 0.8; x += 0.9 + rnd() * 1.5) {
      const len = 0.35 + rnd() * Math.max(0.4, H * 0.4);
      F.point(x, H - 0.42, -L / 2 - 0.55 - rnd() * 0.3, p);
      icicleAt(frost, p.x, p.y, p.z, 0.08 + len * 0.08, len, 4);
    }
  }
  for (let i = 0; i < 9; i++) {
    const sd = i % 2 === 0 ? -1 : 1;
    const z = -L / 2 - 1.5 + (i / 9) * (L + 3);
    floeSlab(ice, F.m(sd * (W / 2 + 2.4 + rnd() * 1.8), -0.22, z + rnd() * 2, 1, 1, 1, rnd() * 6, (rnd() - 0.5) * 0.14, (rnd() - 0.5) * 0.14), 0.6 + rnd() * 1.1, 0.42 + rnd() * 0.25, 6, rnd);
    F.point(sd * (W / 2 + 1.3), 0.14 + (i % 3) * 0.012, z, p);
    r.pads.add(p.x, p.y, p.z, 2.3, 3.2, r.yaw);
  }
  for (let x = -W / 2; x <= W / 2; x += 3.2) {
    F.point(x, 0.17, -L / 2 - 2.2, p);
    r.pads.add(p.x, p.y + rnd() * 0.02, p.z, 2.4, 2.1, r.yaw);
  }
  stakes(r, 2.05, 'steel');
}

/** A continuous bank of wind-packed snow along one side of the jetty, outside its planks: its height wanders and breaks. */
function snowRidge(r: R, g: GeoBuilder, sd: -1 | 1): void {
  const { W, L, rnd } = r;
  const step = lite(r.ctx.quality) ? 1.5 : 0.75;
  const rows = Math.ceil((L - 0.8) / step) + 1;
  const points: number[] = [];
  let heap = 0.3; let slump = 0;
  for (let i = 0; i < rows; i++) {
    const z = L / 2 - 0.4 - (i / (rows - 1)) * (L - 0.8);
    heap += (0.16 + rnd() * 0.36 - heap) * 0.6;
    slump += (rnd() * 0.16 - slump) * 0.7;
    // a break now and then, where it has fallen away, and both ends run out to nothing
    const gone = i === 0 || i === rows - 1 || (i % 11 === 6 && rnd() < 0.75);
    const h = gone ? 0.02 : heap;
    const y = topY(r, z) - 0.15;
    const section: Array<readonly [out: number, y: number]> = [
      [0.24, y - 0.08], [0.34 + rnd() * 0.05, y + h * 0.75], [0.52 + (rnd() - 0.5) * 0.12, y + h * (1.02 + rnd() * 0.2)],
      [0.74 + slump * 0.5, y + h * 0.6], [0.8 + slump, y - 0.06 - slump * 0.9], [0.62, y - 0.12],
    ];
    // (the columns run toward +x on both sides, so the ridge faces up)
    const ordered = sd > 0 ? section : [...section].reverse();
    for (const [o, sy] of ordered) points.push(sd * (W / 2 + o), sy, z + (rnd() - 0.5) * 0.22);
  }
  g.grid(rows, 6, points, {}, r.F.base);
}

/**
 * The skerry hop: a heavy old timber jetty ramp. Uneven planks on the wedge; a deep fascia and a rubbing strake down each side
 * with snow ridged along them; boarding, braced piles with capped heads and steel floats under it; a bumper log where it meets
 * the water and a thick capping beam hung with icicles at the lip.
 */
function jettyRamp(r: R): void {
  const { W, L, H, F, rnd, wy } = r;
  const tilt = Math.atan2(H, L);
  const stretch = 1 / Math.cos(tilt);
  const low = lite(r.ctx.quality);
  const dark = r.out.paint('rubber');
  // the shadow under the planks, shallow enough that the way up is true to the wedge in the gaps between them too
  onPlane(r, dark, -W / 2 + 0.2, W / 2 - 0.2, L / 2, -L / 2 + 0.05, -0.043, Math.ceil(L / 4), 2);
  const planks: Record<'jetty' | 'jettyPale' | 'jettyDark', number[]> = { jetty: [], jettyPale: [], jettyDark: [] };
  for (let z = L / 2, k = 0; z > -L / 2 + 0.1; k++) {
    // no two boards alike: width, gap, bed and length all wander, a few are split and a few are the old dark wood
    const board = (low ? 1.25 : 0.7) * (0.72 + rnd() * 0.6);
    const z1 = Math.max(-L / 2, z - board + 0.05 + rnd() * 0.07);
    const pick = rnd();
    const key = k % 7 === 3 ? 'jettyDark' : pick < 0.56 ? 'jetty' : 'jettyPale';
    const lift = -rnd() * 0.022 + 0.008;
    const left = -W / 2 - rnd() * 0.3 + (rnd() < 0.12 ? 0.55 : 0);
    const right = W / 2 + rnd() * 0.3 - (rnd() < 0.12 ? 0.55 : 0);
    const cut = rnd() < 0.36 ? (rnd() - 0.5) * W * 0.7 : null;
    const spans: Array<[number, number]> = cut === null ? [[left, right]] : [[left, cut - 0.05], [cut + 0.05, right]];
    for (const [x0, x1] of spans) {
      const skew = (rnd() - 0.5) * 0.09;
      const a: P3 = [x0, topY(r, z) + lift, z]; const b: P3 = [x1, topY(r, z + skew) + lift, z + skew];
      const c: P3 = [x1, topY(r, z1) + lift, z1]; const d: P3 = [x0, topY(r, z1) + lift, z1];
      top(planks[key], a, b, c);
      top(planks[key], a, c, d);
      // the board's front edge
      const e: P3 = [x0, a[1] - 0.2, z]; const f: P3 = [x1, b[1] - 0.2, b[2]];
      planks[key].push(...a, ...e, ...f, ...a, ...f, ...b);
    }
    // the sawn ends, seen from the sides
    for (const [x, sd] of [[left, -1], [right, 1]] as const) {
      const a: P3 = [x, topY(r, z) + lift, z]; const b: P3 = [x, topY(r, z1) + lift, z1];
      const c: P3 = [x, topY(r, z1) - 0.28, z1]; const d: P3 = [x, topY(r, z) - 0.28, z];
      if (sd < 0) planks[key].push(...a, ...d, ...b, ...b, ...d, ...c);
      else planks[key].push(...a, ...b, ...d, ...b, ...c, ...d);
    }
    z -= board;
  }
  facets(r.out.paint('jetty'), F.base, planks.jetty);
  facets(r.out.paint('jettyPale'), F.base, planks.jettyPale);
  facets(r.out.paint('jettyDark'), F.base, planks.jettyDark);

  const snow = r.out.terrain('plaster', -1000);
  const frost = r.ctx.kit.custom(shared(r.ctx).ice, r.pose.x, r.pose.z, false);
  const p = new THREE.Vector3();
  for (const sd of [-1, 1] as const) {
    const run = 3.6;
    for (let z = L / 2; z > -L / 2 + 0.2; z -= run) {
      const z1 = Math.max(-L / 2, z - run);
      const mid = (z + z1) / 2;
      const len = (z - z1) * stretch - 0.05;
      // the fascia under the plank ends and the strake bolted outside them: together most of a metre of solid timber
      r.out.paint('jetty').box(F.m(sd * (W / 2 - 0.1), topY(r, mid) - 0.66, mid, 0.5, 0.74, len + 0.1, 0, tilt));
      r.out.paint(rnd() < 0.5 ? 'jettyDark' : 'jetty').box(F.m(sd * (W / 2 + 0.5), topY(r, mid) - 0.36, mid, 0.42, 0.46, len, 0, tilt));
      for (const k of [0.25, 0.75]) {
        const bz = z + (z1 - z) * k;
        r.out.paint('steel').box(F.m(sd * (W / 2 + 0.73), topY(r, bz) - 0.36, bz, 0.1, 0.62, 0.2, 0, tilt));
      }
      // a pile at each bay, its head standing over the deck outside the strake with a cap of snow, and a brace across the bay
      const h = topY(r, z1);
      const head = h + 0.3 + rnd() * 0.35;
      const px = sd * (W / 2 + 1.02); const pz = z1 + 0.45;
      r.out.paint(rnd() < 0.5 ? 'jetty' : 'jettyDark').cyl(F.m(px, -2.4, pz, 1, 1, 1, rnd(), (rnd() - 0.5) * 0.03, sd * 0.012), 0.42, 0.33, head + 2.4, 7, 'top');
      dark.cyl(F.m(px, Math.max(-0.25, h - 0.55), pz), 0.43, 0.43, 0.18, 7, 'none');
      boulder(snow, F.m(px, head + 0.04, pz, 0.34, 0.17 + rnd() * 0.12, 0.34), 71 + sd * 3 + z, 0.3);
      if (topY(r, z) > 0.9) {
        const a = F.point(sd * (W / 2 + 0.62), topY(r, z) - 0.95, z - 0.1, new THREE.Vector3());
        const b = F.point(sd * (W / 2 + 0.62), -0.35, z1 + 0.6, new THREE.Vector3());
        member(r.out.paint('jettyDark'), a.x, a.y, a.z, b.x, b.y, b.z, 0.26);
      }
    }
    // boarding hung behind the piles, uneven lengths with water seen between: the wedge is a body, not a sheet
    for (let z = L / 2 - 2; z > -L / 2 + 0.3; ) {
      const wide = (low ? 1.2 : 0.55) + rnd() * 0.35;
      const from = topY(r, z - wide / 2) - 0.95;
      if (from > -0.1 && rnd() > 0.1) {
        const to = rnd() < 0.2 ? Math.max(-0.4, from * 0.45) : -0.55;
        r.out.paint(rnd() < 0.5 ? 'jetty' : 'jettyDark').box(F.m(sd * (W / 2 - 0.22), (from + to) / 2, z - wide / 2, 0.14, from - to, wide - 0.06, 0, 0, (rnd() - 0.5) * 0.03));
      }
      z -= wide + (rnd() < 0.18 ? 0.5 : 0.08);
    }
    // snow banked in a raised ridge along the strake, outside the planks: heaped, slumped over the edge, broken here and there
    snowRidge(r, snow, sd);
    for (let z = L / 2 - 1.4; z > -L / 2 + 0.7; z -= 0.9 + rnd() * rnd() * 2.4) {
      if (topY(r, z) <= 0.8) continue;
      F.point(sd * (W / 2 + 0.72 + rnd() * 0.08), topY(r, z) - 0.56, z, p);
      icicleAt(frost, p.x, p.y, p.z, 0.07, 0.25 + rnd() * rnd() * 0.9, 4);
    }
    const float = r.out.paint('orange');
    for (let k = 0; k < 3; k++) {
      const z = L / 2 - 6.5 - k * (L / 3.6);
      const rad = Math.min(0.82, 0.24 + topY(r, z - 2) * 0.3);
      const fx = sd * (W / 2 + rad + 1.05); const fy = Math.min(0.02, topY(r, z) - rad - 0.35);
      float.cyl(F.m(fx, fy, z, 1, 1, 1, 0, -Math.PI / 2), rad, rad, 3.4, 9, 'both');
      for (const at of [0.7, 2.7]) dark.cyl(F.m(fx, fy, z - at, 1, 1, 1, 0, -Math.PI / 2), rad + 0.05, rad + 0.05, 0.2, 9, 'none');
      F.point(sd * (W / 2 + 1.8), 0.13, z - 1.7, p);
      r.pads.add(p.x, p.y + (k % 2) * 0.012, p.z, 2.3, 3.2, r.yaw);
    }
  }
  // where it meets the water: a bumper log bound with iron
  r.out.paint('jettyDark').cyl(F.m(-W / 2 - 0.9, -0.26, L / 2 + 0.36, 1, 1, 1, 0, 0, -Math.PI / 2), 0.38, 0.36, W + 1.8, 8, 'both');
  for (let x = -W / 2 + 0.8; x < W / 2; x += 2.9 + rnd()) dark.cyl(F.m(x, -0.26, L / 2 + 0.36, 1, 1, 1, 0, 0, -Math.PI / 2), 0.42, 0.42, 0.22, 8, 'none');
  // the seaward end: a wall of piles of uneven height under a thick capping beam
  for (let x = -W / 2 + 0.45; x < W / 2 - 0.2; x += low ? 1.7 : 0.86) {
    r.out.paint(rnd() < 0.55 ? 'jetty' : 'jettyDark').cyl(F.m(x + (rnd() - 0.5) * 0.12, -2.4, -L / 2 - 0.3 - rnd() * 0.12), 0.36, 0.3, H + 2.4 - 0.62 - rnd() * 0.35, 6, 'top');
  }
  r.out.paint('jetty').box(F.m(0, H - 0.52, -L / 2 - 0.22, W + 1.5, 0.6, 0.52));
  for (let x = -W / 2 + 1.2; x < W / 2 - 0.5; x += 2.4) r.out.paint('steel').box(F.m(x, H - 0.52, -L / 2 - 0.5, 0.2, 0.68, 0.06));
  for (let x = -W / 2 + 0.3; x < W / 2 - 0.3; x += 0.4 + rnd() * 0.9) {
    const len = 0.25 + rnd() * rnd() * 1.2;
    F.point(x, H - 0.82, -L / 2 - 0.46, p);
    icicleAt(frost, p.x, p.y, p.z, 0.05 + len * 0.08, len, 4);
  }
  // broken ice riding round it, and the sea breaking on the piles
  const ice = r.out.ice(wy);
  for (let i = 0; i < 8; i++) {
    const sd = i % 2 === 0 ? -1 : 1;
    const z = L / 2 - 3 - (i / 8) * (L - 5);
    floeSlab(ice, F.m(sd * (W / 2 + 2.4 + rnd() * 2.6), -0.25, z - 1.8, 1, 1, 1, rnd() * 6, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2), 0.4 + rnd() * 0.65, 0.34, 6, rnd);
  }
  stakes(r, 1.85, 'jetty');
}

// ───────────────────────────── the wake swells ─────────────────────────────

function swellRamp(r: R, material: THREE.Material, curl: THREE.Material, owned: Owned, name: string): void {
  const { ctx, W, L, H, F, rnd, wy } = r;
  const xo = 7.5;
  const front = 6;
  const behind = 7.5;
  const step = ctx.q.quality === 'low' || ctx.q.quality === 'medium' ? 2.6 : 1.7;
  const xs: number[] = [-W / 2 - xo];
  for (let x = -W / 2 - xo + step * 1.2; x < -W / 2; x += step) xs.push(x);
  for (let i = 0; i <= Math.ceil(W / (step * 1.6)); i++) xs.push(-W / 2 + (i / Math.ceil(W / (step * 1.6))) * W);
  for (let x = W / 2 + step; x < W / 2 + xo - 0.4; x += step) xs.push(x);
  xs.push(W / 2 + xo);
  const zs: number[] = [L / 2 + front, L / 2 + front * 0.45, L / 2 + 0.8];
  const nz = Math.ceil(L / (step * 1.7));
  for (let i = 0; i <= nz; i++) zs.push(L / 2 - (i / nz) * L);
  for (const d of [0.55, 1.3, 2.4, 3.8, 5.4, behind]) zs.push(-L / 2 - d);
  const smooth = (t: number): number => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
  const height = (x: number, z: number): number => {
    const dx = Math.max(0, Math.abs(x) - W / 2);
    const dzF = Math.max(0, z - L / 2);
    const dzB = Math.max(0, -L / 2 - z);
    let h = topY(r, Math.max(-L / 2, Math.min(L / 2, z)));
    if (dx === 0 && dzF === 0 && dzB === 0) return h;
    const wave = (fbm3(x * 0.34, 2.2, z * 0.21, 3) - 0.5) * 1.1;
    // the flanks swell out and draw in along the wave, and are heaped in lumps, so its outline is never a block's
    const reach = 4.6 + fbm3(z * 0.19, x > 0 ? 3.1 : 8.4, 0.6, 2) * 3.8;
    const side = smooth(dx / reach);
    const heap = (fbm3(x * 0.71 + 4.2, 6.5, z * 0.52, 2) - 0.5) * 1.15;
    // (calmer toward the foot, where a lump standing clear of the sea would show as a flat fin)
    const stirred = 0.2 + 0.8 * smooth(h / 1.4);
    h = h * (1 - side) ** 1.5 - 1.6 * side + (wave * smooth(dx / 1.6) * (1 - side * 0.6) + heap * smooth(dx / 1.5) * (1 - side)) * stirred;
    // behind the lip the heap curls over and falls
    if (dzB > 0) h = (h + 0.35 * smooth(dzB / 0.8) * (1 - smooth(dx / 4))) * (1 - smooth((dzB - 0.5) / (behind - 1.2))) - 1.7 * smooth(dzB / behind);
    if (dzF > 0) h -= 0.2 * dzF + 0.2 * smooth(dzF);
    return Math.max(h, -1.8);
  };
  const cols = xs.length;
  const rows = zs.length;
  const pos = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const p = new THREE.Vector3();
  zs.forEach((z, i) => {
    xs.forEach((x, j) => {
      F.point(x, height(x, z), z, p);
      pos.set([p.x, p.y, p.z], (i * cols + j) * 3);
      const along = z >= -L / 2 ? (L / 2 - z) / L : 1 - Math.max(0, -L / 2 - z) / behind * 0.5;
      uv.set([x / (W / 2), Math.max(0, Math.min(1, along)) * Math.min(1, Math.max(0.12, (height(x, z) + 0.5) / (H + 0.5) + (along < 0.4 ? 0.3 : 0)))], (i * cols + j) * 2);
    });
  });
  const idx: number[] = [];
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < cols; j++) {
      const a = i * cols + j; const b = a + 1; const c = a + cols; const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.renderOrder = -10;
  owned.add(ctx.root, mesh);
  owned.own(geo);
  // foam where it breaks and where it meets the sea
  for (let x = -W / 2 - 2; x <= W / 2 + 2; x += 1.7 + rnd() * 1.8) {
    F.point(x, 0.16 + rnd() * 0.03, -L / 2 - behind + 1.6 + (rnd() - 0.5) * 3.2, p);
    r.pads.add(p.x, p.y, p.z, 1.8 + rnd() * 2, 1.8 + rnd() * 2.4, r.yaw + (rnd() - 0.5) * 0.8);
  }
  for (const sd of [-1, 1] as const) {
    // (patches of no one size, near and far, with open water between: never a ruled line of foam)
    for (let z = L / 2 + 2; z > -L / 2 - 2; z -= 3 + rnd() * rnd() * 10) {
      const reach = W / 2 + 2.2 + 3.4 * Math.max(0, Math.min(1, (L / 2 - z) / L));
      F.point(sd * (reach + (rnd() - 0.5) * 4.4), 0.13 + rnd() * 0.07, z, p);
      r.pads.add(p.x, p.y, p.z, 0.7 + rnd() * 1.8, 1.2 + rnd() * rnd() * 3.2, r.yaw + sd * 0.12 + (rnd() - 0.5) * 1.1);
    }
    // (thin and well outside the way up: the chase camera passes this lip, and a bank of spray it sat inside washed out the view)
    const mist = ctx.fx.mist({ radius: 2.4, height: 3.2, density: 0.09, tint: '#cfe8fa', nearFade: 22 });
    F.point(sd * (W / 2 + 3.6), H * 0.2, -L / 2 - 3.4, mist.position);
    mist.name = `${name}:spray`;
    owned.add(ctx.root, mist);
    // brash ice shouldered aside by the wave, in knots of a few broken pieces
    const ice = r.out.ice(wy);
    for (let z = L / 2 - 2; z > -L / 2 - 4; z -= 3.5 + rnd() * rnd() * 11) {
      const near = W / 2 + 6.2 + rnd() * 3.4;
      for (let n = Math.floor(rnd() * rnd() * 4); n >= 0; n--) {
        F.point(sd * (near + (rnd() - 0.3) * 2.6), -0.25, z + (rnd() - 0.5) * 4, p);
        const rad = 0.25 + rnd() * rnd() * (n === 0 ? 1.8 : 0.8);
        floeSlab(ice, xf(p.x, wy - 0.22, p.z, 1, 1, 1, rnd() * 6, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4), rad, 0.3 + rnd() * 0.36, 5 + Math.floor(rnd() * 3), rnd);
      }
    }
  }
  crest(r, curl, owned, name, height, xo);
  // a lit buoy riding off each corner of the lip says where the wave breaks (well out, low and soft: the chase camera goes by
  // them at arm's length)
  for (const sd of [-1, 1] as const) {
    const x = sd * (W / 2 + 4.6);
    r.out.paint('orange').cyl(F.m(x, -0.5, -L / 2 + 1.4), 0.62, 0.42, 1.3, 8, 'top');
    r.out.paint('steel').cyl(F.m(x, 0.8, -L / 2 + 1.4), 0.09, 0.07, H * 0.22 + 0.3, 5, 'none');
    F.point(x, H * 0.22 + 1.35, -L / 2 + 1.4, p);
    lantern({ frame: r.out.paint('steel'), glow: r.out.glow(PAL.lantern, 1.5) }, p.x, p.y, p.z, 0.27, r.yaw);
    ctx.lights.add({ x: p.x, y: p.y, z: p.z, color: PAL.lantern, intensity: 62, distance: 26, pulse: slowPulse(0.08, sd) });
  }
}

/**
 * The breaking water of a swell: a rounded roll of foam that leaves the lip, curls over behind it and falls, heaped and torn
 * by turns, and lesser rolls breaking off down both shoulders of the wave outside the way up.
 */
function crest(r: R, material: THREE.Material, owned: Owned, name: string, height: (x: number, z: number) => number, xo: number): void {
  const { ctx, W, L, F } = r;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  /** One lofted strip of `cols` stations, each `n` points round; `flip` turns its triangles over. */
  const loft = (cols: number, n: number, at: (i: number, k: number) => readonly [x: number, y: number, z: number, u: number], flip: boolean): void => {
    const base = pos.length / 3;
    for (let i = 0; i < cols; i++) {
      for (let k = 0; k < n; k++) {
        const [x, y, z, u] = at(i, k);
        F.point(x, y, z, p);
        pos.push(p.x, p.y, p.z);
        uv.push(u, k / (n - 1));
      }
    }
    for (let i = 0; i + 1 < cols; i++) {
      for (let k = 0; k + 1 < n; k++) {
        const a = base + i * n + k; const b = a + n; const c = a + 1; const d = b + 1;
        if (flip) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
  };
  /** [metres behind the lip, metres over it] */
  const roll: ReadonlyArray<readonly [number, number]> = [[0.04, -0.03], [0.3, 0.27], [0.8, 0.46], [1.38, 0.34], [1.88, -0.06], [2.02, -0.55], [1.72, -0.92], [1.1, -0.95]];
  const cols = lite(ctx.quality) ? 24 : 46;
  const half = W / 2 + xo * 0.62;
  loft(cols, roll.length, (i, k) => {
    const x = -half + (i / (cols - 1)) * half * 2;
    const fade = 1 - Math.max(0, Math.min(1, (Math.abs(x) - W / 2 + 0.8) / (half - W / 2 + 0.8)));
    // heaped high here and burst low there. Across the way up it is only a low torn lip (the chase camera passes right over
    // it, and the course ahead is seen over it); it stands up on the shoulders outside
    const surge = Math.max(0, Math.min(1.7, (fbm3(x * 0.55, 5.7, 1.3, 3) - 0.28) * 3.1));
    const outside = Math.max(0, Math.min(1, (Math.abs(x) - W * 0.34) / (W * 0.24)));
    const size = Math.pow(fade, 0.7) * (0.14 + surge * (0.2 + 0.78 * outside));
    const [back, up] = roll[k]!;
    const lump = (fbm3(x * 1.35, k * 1.9, 4.4, 2) - 0.5) * 0.7 * (k === 0 ? 0 : 1);
    const base = height(x, -L / 2);
    const over = k === 0 ? up : (up + lump * 0.7) * size - (1 - fade) * 0.15;
    const behind = k === 0 ? back : (back + lump * 0.8) * Math.max(0.14, Math.min(1.25, size));
    return [x + lump * 0.5, base + over, -L / 2 - behind, (i / (cols - 1)) * 7];
  }, false);
  /** [metres outside the way up, metres over its surface] */
  const shoulder: ReadonlyArray<readonly [number, number]> = [[0.06, -0.07], [0.24, 0.2], [0.6, 0.3], [1.04, 0.04], [1.42, -0.55]];
  const run = L * 0.72;
  const rows = lite(ctx.quality) ? 14 : 27;
  for (const sd of [-1, 1] as const) {
    loft(rows, shoulder.length, (i, k) => {
      const t = i / (rows - 1);
      const z = -L / 2 - 0.5 + t * run;
      // biggest at the lip, running out down the face, bursting and dying by turns on the way
      const surge = Math.max(0, Math.min(1.5, (fbm3(z * 0.47, sd * 4.1, 9.2, 3) - 0.3) * 3.4));
      const size = Math.pow(Math.max(0, 1 - t), 0.6) * (0.12 + surge) * (i === rows - 1 ? 0 : 1);
      const [out, up] = shoulder[k]!;
      const lump = (fbm3(z * 1.2 + sd * 17, k * 2.3, 2.7, 2) - 0.5) * 0.75;
      const x = sd * (W / 2 + (k === 0 ? out : out * (0.45 + Math.min(1, size) * 0.65) + lump * 0.3 * size));
      const surface = topY(r, Math.max(-L / 2, z));
      const sunk = height(x, z) - 0.22;
      const heaped = surface + (up + lump * 0.5 * Math.max(0, up + 0.2)) * Math.min(1.4, size);
      const y = k === 0 ? surface - 0.07 : sunk + (heaped - sunk) * Math.min(1, size * 2.2);
      return [x, y, z + (k === 0 ? 0 : lump * 0.6), z * 0.19 + (sd > 0 ? 3.4 : 0)];
    }, sd < 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `${name}:crestFoam`;
  mesh.receiveShadow = true;
  owned.add(ctx.root, mesh);
  owned.own(geo);
}

export const buildFrostRamps: SceneryModule = (ctx) => {
  const defs = ctx.layout.ramps;
  if (defs.length === 0) return;
  const owned = new Owned();
  const water = owned.own(swellMaterial(ctx.fx.time, PATTERNS.wakeFoam.scrollMps));
  const curl = owned.own(foamCurlMaterial(ctx.fx.time, PATTERNS.wakeFoam.scrollMps));
  const hidden: Array<{ group: THREE.Group; catastrophe: string; index: number }> = [];
  const shown = { value: false };
  const staticPads = new PadBatch();
  const groups: GroupOut[] = [];
  const foam = owned.own(foamPadMaterial(ctx.fx.time, 'frostmaw:rampFoam'));
  const padMesh = (pads: PadBatch, name: string, parent: THREE.Object3D): void => {
    if (pads.empty) return;
    const mesh = new THREE.Mesh(pads.build(), foam);
    mesh.name = name;
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    owned.add(parent, mesh);
    owned.own(mesh.geometry);
  };
  defs.forEach((def, i) => {
    const pose = createRampPose(def, ctx.spline);
    const yaw = Math.atan2(-pose.fx, -pose.fz);
    const group = def.catastrophe ? new GroupOut(ctx, ctx.q.castShadow) : null;
    const r: R = {
      ctx, def, pose, yaw, F: new LFrame(pose.x, pose.y, pose.z, yaw), out: group ?? new KitOut(ctx, pose.x, pose.z),
      rnd: ctx.rng(`frost:ramp:${i}`), W: def.width, L: def.length, H: def.height, wy: pose.y,
      pads: def.catastrophe ? new PadBatch() : staticPads,
    };
    if (def.kind === 'reef') swellRamp(r, water, curl, owned, `ramp:${i}:swell`);
    else if (def.kind === 'wood') jettyRamp(r);
    else floeRamp(r, i * 7.3);
    if (group && def.catastrophe) {
      // two lamp stakes at the corners of the lip, outside the way up: they come with the slab
      const p = new THREE.Vector3();
      for (const sd of [-1, 1]) {
        r.F.point(sd * (def.width / 2 + 2.3), def.height + 0.75, -def.length / 2 + 0.6, p);
        lantern({ frame: r.out.paint('steel'), glow: r.out.glow(PAL.lantern, 3.0) }, p.x, p.y, p.z, 0.28, yaw);
        r.out.paint('steel').cylAt(p.x, pose.y - 1.2, p.z, 0.16, 0.1, p.y - pose.y + 1, 5, 'none');
        ctx.lights.add({ x: p.x, y: p.y, z: p.z, color: PAL.lantern, intensity: 200, distance: 38, pulse: () => (shown.value ? 1 : 0) });
      }
      groups.push(group);
      const built = group.flush(`ramp:${i}:${def.kind}`);
      built.visible = false;
      owned.add(ctx.root, built);
      padMesh(r.pads, `ramp:${i}:foam`, built);
      hidden.push({ group: built, catastrophe: def.catastrophe, index: ctx.layout.catastrophes.findIndex((c) => c.id === def.catastrophe) });

    } else if (def.kind !== 'reef') {
      // short lamps at the lip corners, outside the deck and no taller than a boat
      const p = new THREE.Vector3();
      const rnd = ctx.rng(`frost:ramplamp:${i}`);
      for (const sd of [-1, 1]) {
        r.F.point(sd * (def.width / 2 + 0.9), def.height + 0.62, -def.length / 2 + 0.7, p);
        lantern({ frame: r.out.paint('steel'), glow: r.out.glow(PAL.lantern, 3.4) }, p.x, p.y, p.z, 0.3);
        r.out.paint('steel').cylAt(p.x, r.wy - 1, p.z, 0.15, 0.1, p.y - r.wy + 0.66, 5, 'none');
        ctx.lights.add({ x: p.x, y: p.y, z: p.z, color: PAL.lantern, intensity: 300, distance: 46, pulse: slowPulse(0.08, rnd() * 6.28), volumetric: 0.5 });
      }
    }
  });
  padMesh(staticPads, 'ramp:frost-foam', ctx.root);
  const part: DynamicPart = {
    update(_dt, _time, _camera, world: WorldState | null) {
      let any = false;
      for (const h of hidden) {
        let c: CatastropheRuntime | undefined = world?.catastrophes[h.index];
        if (world && (!c || c.id !== h.catastrophe)) c = world.catastrophes.find((x) => x.id === h.catastrophe);
        const vis = c !== undefined && c.phase === 2;
        if (h.group.visible !== vis) h.group.visible = vis;
        if (vis) any = true;
      }
      shown.value = any;
    },
    dispose() { owned.dispose(); for (const g of groups) g.dispose(); },
  };
  ctx.addDynamic(part);
};
