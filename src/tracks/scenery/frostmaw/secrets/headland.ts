/**
 * THE VAULT'S HEADLAND: what carries the ice bridge, so the ledge reads as the lip of a broken cliff and not as a deck on a stalk.
 *
 *  face      a flat-faceted cliff, dark rock below and broken ice above, standing on the bank at the main's edge, stepping out over
 *            the water above nine metres and running in under the ledge to its inner lip;
 *  buttress  stratified ribs standing out of that face, their feet in the water;
 *  belly     ragged masses and icicles hanging under the overhang;
 *  bed       a dark floor under the ledge's water (nothing below shows through it), closed underneath;
 *  rim       broken blocks of very different sizes along both edges of the ledge, with gaps, and taller crags on the bank side;
 *  mouth     crags that bed the hall's mouth into the headland.
 *
 * Nothing here stands lower than nine metres over the main's water inside its lane.
 */
import * as THREE from 'three/webgpu';
import { smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3, ridged3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { CRAG_REACH, cluster, crag, drape, pendant } from '../forms';
import { shared } from '../kit';
import { boulder, facets } from '../shapes';
import { ICE, type Clearance, type Room, type Sink } from './kit';

const IDENTITY = new THREE.Matrix4();

type V = [number, number, number];

/** One cut across the headland at route distance `s`: the ledge there, and where it lies across the main. */
interface Cut {
  s: number;
  cx: number; cy: number; cz: number; rx: number; rz: number; tx: number; tz: number; hw: number; bank: number;
  /** Nearest main station, and the unit vector across it toward the ledge's side. */
  mx: number; mz: number; ox: number; oz: number;
  mhw: number;
  /** The main's water at its edge on that side. */
  yw: number;
}

function cutAt(ctx: BuildContext, room: Room, s: number): Cut {
  const q = createTrackSample();
  const hit = createTrackSample();
  const m = createTrackSample();
  ctx.spline.sampleAt(room.branch, s, 0, q);
  ctx.spline.project(q.cx, q.cy, q.cz, null, hit);
  ctx.spline.sampleAt(0, hit.mainS, 0, m);
  const side = (q.cx - m.cx) * m.rx + (q.cz - m.cz) * m.rz < 0 ? -1 : 1;
  return {
    s, cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, tx: q.tx, tz: q.tz, hw: q.halfWidth, bank: q.bankTan,
    mx: m.cx, mz: m.cz, ox: m.rx * side, oz: m.rz * side, mhw: m.halfWidth, yw: m.cy + side * m.halfWidth * m.bankTan,
  };
}

/** Distance from the main's centre, toward the ledge's side, of the ledge's point at lateral `u`. */
function across(c: Cut, u: number): number {
  return (c.cx + c.rx * u - c.mx) * c.ox + (c.cz + c.rz * u - c.mz) * c.oz;
}

/** The ledge's own lateral sign toward the main's centre. */
function inward(c: Cut): 1 | -1 {
  return across(c, c.hw) < across(c, -c.hw) ? 1 : -1;
}

const waterAt = (c: Cut, u: number): number => c.cy + u * c.bank;

/** The point `d` metres out across the main from the cut's main station at height y, shifted `along` the route. */
function point(c: Cut, d: number, y: number, along = 0): V {
  // keep the cut on the ledge's own station: move from the ledge centre across the main
  const dc = across(c, 0);
  return [c.cx + c.ox * (d - dc) + c.tx * along, y, c.cz + c.oz * (d - dc) + c.tz * along];
}

/** How far past the ledge's channel edge its broken lip stands: the water surface reaches 3.5 m past the edge. */
const LIP = 3.6;

/** Pieces each of the face's seven reaches is cut into (the long undersides most), and the reach each column belongs to. */
const CUTS = [1, 1, 2, 2, 3, 3, 2] as const;
const ZONE: readonly number[] = CUTS.flatMap((n, k) => Array<number>(n).fill(k));
/** The first column of the underside. */
const UNDERSIDE = CUTS[0] + CUTS[1] + CUTS[2] + CUTS[3];

/** The face that looks at the main, bank foot first, ending under the ledge's inner lip: [distance across, height]. */
function faceColumns(c: Cut, belly: number, end: number): Array<[number, number]> {
  const side = inward(c);
  const dIn = across(c, side * c.hw);
  const dLip = across(c, side * (c.hw + LIP - 0.3));
  const dOut = across(c, -side * c.hw);
  // where the face juts out over the water, and how it steps there, wander all along it: no edge of it runs straight
  const jut = (fbm3(c.s * 0.115, 2.2, 7.7, 2) - 0.5) * 2;
  const step = (fbm3(c.s * 0.17, 9.1, 1.3, 2) - 0.5) * 2;
  const over = c.mhw - 2.8 - jut * 4.2;
  const under = c.cy + belly;
  const key: Array<[number, number]> = [
    [Math.max(c.mhw + 8, dOut + 4), c.yw - 3],
    [c.mhw + 1.4, c.yw + 0.3],
    [c.mhw - 0.1 + jut * 0.8, c.yw + 3.4 + step * 1.2],
    [c.mhw + 1.2 - step * 1.8, c.yw + 6.3 + jut * 1.4],
    [over, c.yw + 9.4 + Math.max(0, step) * 4],
    [Math.min(over - 0.5, over + (dIn + 0.6 - over) * (0.5 + jut * 0.2)), c.yw + 9.9 + Math.max(0, -step) * 3.4],
    // the overhang keeps its depth out to the inner lip: a thick brow of a cliff, never a thin plate on a strut
    [Math.min(over - 1, dIn + 0.6), Math.min(under - 1.5, c.yw + 10.6 + 3.6 * (1 - smoothstep(2, 20, c.s)))],
    [Math.min(over - 1.5, dLip), waterAt(c, side * c.hw) - 2.8],
  ];
  // past the hall's mouth the face folds back into the bank
  if (end > 0) {
    for (let i = 3; i < key.length; i++) {
      key[i]![0] += (c.mhw + 2 + (i - 3) * 0.7 - key[i]![0]) * end;
      if (i > 3) key[i]![1] += (c.yw + 5 + (i - 3) * 1.6 - key[i]![1]) * end;
    }
  }
  const out: Array<[number, number]> = [];
  CUTS.forEach((n, k) => {
    const [d0, y0] = key[k]!;
    const [d1, y1] = key[k + 1]!;
    for (let i = 0; i < n; i++) out.push([d0 + ((d1 - d0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  });
  out.push(key[key.length - 1]!);
  return out;
}

/** The face on the bank side, from the ledge's outer lip down into the ground. */
function backColumns(c: Cut): Array<[number, number]> {
  const side = inward(c);
  const dOut = across(c, -side * (c.hw + LIP - 0.3));
  const lip = waterAt(c, -side * c.hw);
  return [
    [dOut, lip - 2.8], [dOut + 1.4, lip - 4.6], [dOut + 3, lip - 9], [dOut + 4, c.yw + 2.4], [dOut + 4.4, c.yw - 3],
  ];
}

/** Rows of a faceted loft: every vertex broken by two scales of noise, none lower than nine metres over the lane. */
function breakRow(c: Cut, cols: ReadonlyArray<readonly [number, number]>, rough: number, fixed: (i: number) => boolean): V[] {
  return cols.map(([d, y], i) => {
    const at = point(c, d, y);
    if (fixed(i)) return at;
    const n1 = ridged3(at[0] * 0.085 + 3.1, y * 0.13, at[2] * 0.085, 3);
    const n2 = fbm3(at[0] * 0.29, y * 0.35 + 7.3, at[2] * 0.29, 2);
    const n3 = fbm3(at[0] * 0.17 + 11, y * 0.19, at[2] * 0.17 - 5, 2);
    let dd = d - ((n1 - 0.45) * 4.4 + (n2 - 0.5) * 2.8) * rough;
    let yy = y + (n3 - 0.5) * 3 * rough;
    if (yy < c.yw + 9) dd = Math.max(dd, c.mhw - 1.1);
    if (dd < c.mhw - 1.4) yy = Math.max(yy, c.yw + 9.6);
    return point(c, dd, yy, (n2 - 0.5) * 3.4 * rough);
  });
}

/** Flat-faceted quads between rows, each handed to the builder `pick` names, all wound to face `want`. */
function loft(
  rows: readonly V[][], pick: (r: number, c: number, mid: V) => GeoBuilder, want: (r: number, c: number) => V,
): void {
  const a = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  let vote = 0;
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let c = 0; c + 1 < rows[r]!.length; c++) {
      a.fromArray(rows[r]![c]!);
      e1.fromArray(rows[r + 1]![c]!).sub(a);
      e2.fromArray(rows[r]![c + 1]!).sub(a);
      e1.cross(e2);
      const w = want(r, c);
      vote += Math.sign(e1.x * w[0] + e1.y * w[1] + e1.z * w[2]);
    }
  }
  const flip = vote < 0;
  const lists = new Map<GeoBuilder, number[]>();
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let c = 0; c + 1 < rows[r]!.length; c++) {
      const p00 = rows[r]![c]!;
      const p10 = rows[r + 1]![c]!;
      const p01 = rows[r]![c + 1]!;
      const p11 = rows[r + 1]![c + 1]!;
      const mid: V = [(p00[0] + p11[0]) / 2, (p00[1] + p11[1]) / 2, (p00[2] + p11[2]) / 2];
      const g = pick(r, c, mid);
      let list = lists.get(g);
      if (!list) lists.set(g, (list = []));
      const turn = fbm3(mid[0] * 0.6, mid[1] * 0.6, mid[2] * 0.6, 1) > 0.5;
      const tris: ReadonlyArray<readonly [V, V, V]> = turn ? [[p00, p10, p01], [p01, p10, p11]] : [[p00, p10, p11], [p00, p11, p01]];
      for (const [x, y, z] of tris) {
        if (flip) list.push(...x, ...z, ...y);
        else list.push(...x, ...y, ...z);
      }
    }
  }
  for (const [g, list] of lists) facets(g, IDENTITY, list);
}

/** The cliff under the ledge, its end at the tip, the dark bed under the ledge's water and what hangs and stands off the face. */
export function buildHeadland(
  ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, s1: number, belly: (s: number) => number,
): number {
  const rnd = ctx.rng('frost:vault:headland');
  const stations: number[] = [];
  for (let s = 3.5; s < s1 + 15; s += 2.3 + rnd() * 1.5) stations.push(s);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  const mid = cuts[cuts.length >> 1]!;
  const wet = (g: GeoBuilder, y: number): GeoBuilder => { g.waterY = y; return g; };
  const rock = wet(ctx.kit.terrain('rock', mid.cx, mid.cz), mid.yw);
  const ice = sink.massif();
  const dark = ctx.kit.terrain('marble', mid.cx, mid.cz);
  const snow = ctx.kit.terrain('plaster', mid.cx, mid.cz);
  const before = rock.triangleCount + ice.triangleCount + dark.triangleCount;
  const faces = cuts.map((c) => faceColumns(c, belly(c.s), smoothstep(s1, s1 + 14, c.s)));
  const rows = cuts.map((c, i) => breakRow(c, faces[i]!, 1.25, (k) => k === 0));
  ice.waterY = mid.yw;
  dark.waterY = -1000;
  loft(rows, (_r, c, p) => {
    const n = fbm3(p[0] * 0.05 + 2, p[1] * 0.085, p[2] * 0.05, 2);
    const k = ZONE[c]!;
    if (k < 3) return rock;
    if (k === 3) return n > 0.5 ? ice : rock;
    if (k >= 5) return n < 0.5 ? dark : n > 0.62 ? rock : ice;
    return n > 0.57 ? rock : ice;
  }, (r, c) => {
    const q = cuts[r]!;
    return ZONE[c]! < 4 ? [-q.ox, 0.15, -q.oz] : [-q.ox * 0.35, -1, -q.oz * 0.35];
  });
  const backs = cuts.map((c) => breakRow(c, backColumns(c), 0.75, (k) => k === 0 || k === 4));
  loft(backs, (_r, c, p) => (fbm3(p[0] * 0.09, p[1] * 0.11 + 4, p[2] * 0.09, 2) > 0.55 || c > 1 ? rock : ice), (r) => [cuts[r]!.ox, 0.1, cuts[r]!.oz]);

  tip(ctx, cuts[0]!, rows[0]!, sink, rock, ice, dark);

  bed(ctx, room, s1 + 4);
  lips(ctx, room, s1 + 6, ice, rock, snow);
  hanging(ctx, sink, cuts, faces, s1, dark, ice, rock);

  // buttresses standing out of the face with their feet in the water
  for (const [s, R] of [[19, 2.7], [34, 3.7], [52, 2.9], [70, 4.1], [92, 3.2], [108, 3.6]] as const) {
    if (s > s1 + 4) continue;
    const c = cutAt(ctx, room, s);
    const d = c.mhw + R * CRAG_REACH - 0.9;
    const f = point(c, d, 0);
    const top = Math.min(c.cy - 2.4, c.yw + 9 + rnd() * 8);
    if (clear.blockedColumn(f[0], f[2], c.yw - 8, c.yw + 8, R * 0.5, room.branch, s, 160, 8)) continue;
    crag(wet(rock, c.yw), {
      x: f[0], z: f[2], y0: c.yw - 4, y1: top, rx: R, rz: R * (0.8 + rnd() * 0.5), yaw: Math.atan2(c.ox, c.oz) + rnd() * 0.5,
      seed: 4100 + Math.round(s), layers: 4, sides: 8, leanX: -c.ox * 2.2, leanZ: -c.oz * 2.2,
    });
    // broken floes and fallen blocks about its foot, on the bank side
    for (let k = 0; k < 4; k++) {
      const p = point(c, d + R * (0.4 + rnd()), c.yw + 0.1 + rnd() * 0.5, (rnd() - 0.5) * R * 4);
      const big = 0.6 + rnd() * rnd() * 2;
      boulder(wet(k % 3 === 0 ? ice : rock, c.yw), compose(p, rnd, big * 1.3, big * 0.6, big), s + k * 3.7, 0.42);
    }
  }

  rim(ctx, clear, room, s1, rock, ice, snow);
  curtains(ctx, room, s1);
  return rock.triangleCount + ice.triangleCount + dark.triangleCount - before;
}

/**
 * The broken end of the headland, closed under the ledge's front edge; over it a thick uneven rind closes that edge from the water
 * down, hung with icicles.
 */
function tip(
  ctx: BuildContext, c: Cut, ring: V[], sink: Sink, rock: GeoBuilder, ice: GeoBuilder, dark: GeoBuilder,
): void {
  const rnd = ctx.rng('frost:vault:tip');
  // a broken wall from every point of the face's first cut up to just under the water, bulging unevenly forward: its facets
  // stay short, where a fan drawn to one point would throw long straight edges across the whole headland
  const levels = 5;
  const wall: V[][] = Array.from({ length: levels }, (_, l) => ring.map((p, i): V => {
    const t = l / (levels - 1);
    const y = p[1] + (c.cy - 2.9 - p[1]) * t;
    if (l === 0) return p;
    const n1 = fbm3(p[0] * 0.19 + l * 1.9, y * 0.23, p[2] * 0.19 + i * 0.7, 2) - 0.45;
    const n2 = fbm3(p[0] * 0.33, y * 0.31 + i * 1.3, p[2] * 0.33 + l, 2) - 0.5;
    const inner = l < levels - 1;
    const out = (inner ? 0.9 + n1 * 5.2 : 0.2 + n1 * 1.2) * smoothstep(0, 3, c.cy - 2.9 - p[1]);
    // never down into the main's lane
    const yy = inner ? Math.max(Math.min(p[1], c.yw + 9.8), Math.min(c.cy - 2.9, y + n2 * 2.4)) : y;
    return [p[0] - c.tx * out + c.rx * n2 * 1.8, yy, p[2] - c.tz * out + c.rz * n2 * 1.8];
  }));
  loft(wall, (r, k, p) => {
    const n = fbm3(p[0] * 0.085, p[1] * 0.14, p[2] * 0.085 + r * 0.3, 2);
    return n > 0.57 ? rock : n < 0.46 || k % 7 === 3 ? dark : ice;
  }, () => [-c.tx, -0.15, -c.tz]);
  // the rind across the ledge's front edge
  const shares = Array.from({ length: 15 }, (_, i) => -1 + i / 7);
  const deep = shares.map(() => rnd() * rnd() * 2.6);
  const row = (at: number, drop: (i: number) => number, jag: number): V[] => shares.map((f, i): V => {
    const u = f * (c.hw + LIP + 0.4);
    const along = at - c.s + (rnd() - 0.5) * jag;
    return [c.cx + c.rx * (u + (rnd() - 0.5) * 0.8) + c.tx * along, waterAt(c, u) - drop(i), c.cz + c.rz * (u + (rnd() - 0.5) * 0.8) + c.tz * along];
  });
  const bottom = row(0, (i) => 3.2 + deep[i]!, 1.8);
  loft(
    [row(0.15, () => 0.03, 0), row(-0.8, (i) => 0.6 + rnd() * 0.9 + deep[i]! * 0.25, 1.8), row(-0.2, (i) => 1.8 + deep[i]! * 0.7, 2), bottom, row(c.s + 0.4, () => 3, 0.6)],
    (r, k, p) => (fbm3(p[0] * 0.16, p[1] * 0.3, p[2] * 0.16 + r * 3 + k * 0.1, 2) > 0.6 ? rock : r >= 2 ? dark : ice), () => [-c.tx, -0.2, -c.tz],
  );
  // broken blocks heaped on the front corners, outside the water: the end of the ledge has no level outline
  for (const [f, big] of [[-1, 1.2], [1, 1.9]] as const) {
    const side = (inward(c) * f) as 1 | -1;
    for (let n = 0; n < 3; n++) {
      const r = big * (n === 0 ? 1 : 0.4 + rnd() * 0.35);
      const u = side * (c.hw + 3.2 + (n === 0 ? r * 0.5 : rnd() * 1.4));
      const along = -1.6 + n * (1.6 + rnd());
      const y = waterAt(c, side * c.hw) - 0.5 + (n === 1 ? big * 0.7 : 0);
      boulder(n === 2 ? ice : rock, compose([c.cx + c.rx * u + c.tx * along, y, c.cz + c.rz * u + c.tz * along], rnd, r * 1.1, r * (0.8 + rnd() * 0.6), r * 1.3, 0.9), 4450 + f * 9 + n, 0.6);
    }
  }
  // ragged masses and icicles under the rind
  for (let i = 1; i < shares.length - 1; i++) {
    const p = bottom[i]!;
    if (rnd() < 0.4) {
      const r = 0.8 + rnd() * 1.3;
      pendant(rnd() < 0.5 ? dark : ice, { x: p[0] + c.tx * 0.8, z: p[2] + c.tz * 0.8, top: p[1] + 1.2, bottom: Math.max(c.yw + 9.8, p[1] - 1 - rnd() * 3.4), rx: r, rz: r * (0.8 + rnd() * 0.6), yaw: rnd() * 3, seed: 4400 + i, sides: 6 });
    }
    if (rnd() < 0.65) {
      const g = sink.paint(ICE.shell[0][2]);
      g.waterY = p[1] - 14;
      cluster(g, p[0], p[1] + 0.2, p[2], c.rx, c.rz, 2 + Math.floor(rnd() * 4), 1.6, 0.7 + rnd() * rnd() * 3.2, c.yw + 9.6, rnd);
    }
  }
}

function compose(p: V, rnd: () => number, sx: number, sy: number, sz: number, tilt = 0.5): THREE.Matrix4 {
  const e = new THREE.Euler((rnd() - 0.5) * tilt, rnd() * Math.PI, (rnd() - 0.5) * tilt);
  return new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(sx, sy, sz));
}

/** The dark floor under the ledge's water, faced both ways: nothing below shows through the water, no hole shows from beneath. */
function bed(ctx: BuildContext, room: Room, s1: number): void {
  const rnd = ctx.rng('frost:vault:bed');
  const shares = [-1.25, -0.62, 0, 0.62, 1.25];
  const stations: number[] = [];
  for (let s = 1; s < s1; s += 4.5) stations.push(s);
  stations.push(s1);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  const mid = cuts[cuts.length >> 1]!;
  const g = ctx.kit.terrain('rock', mid.cx, mid.cz);
  g.waterY = mid.cy;
  const rows = (drop: number): V[][] => cuts.map((c, i) => shares.map((f): V => {
    const u = f * c.hw * (0.82 + 0.18 * smoothstep(1, 14, c.s));
    const along = i === 0 ? -rnd() * 2 : 0;
    const h = drop + (fbm3(c.s * 0.21, f * 4.1, 3.7, 2) - 0.5) * 0.7;
    return [c.cx + c.rx * u + c.tx * along, waterAt(c, u) - h, c.cz + c.rz * u + c.tz * along];
  }));
  loft(rows(2), () => g, () => [0, 1, 0]);
  loft(rows(2.7), () => g, () => [0, -1, 0]);
}

/** Ragged masses and icicles under the overhang. */
function hanging(
  ctx: BuildContext, sink: Sink, cuts: readonly Cut[], faces: ReadonlyArray<ReadonlyArray<readonly [number, number]>>, s1: number,
  dark: GeoBuilder, ice: GeoBuilder, rock: GeoBuilder,
): void {
  const rnd = ctx.rng('frost:vault:hanging');
  for (let i = 1; i + 1 < cuts.length; i++) {
    const c = cuts[i]!;
    if (c.s > s1) break;
    const cols = faces[i]!;
    // the underside's height at distance d across
    const underAt = (d: number): number | null => {
      for (let k = UNDERSIDE; k + 1 < cols.length; k++) {
        const [d0, y0] = cols[k]!;
        const [d1, y1] = cols[k + 1]!;
        if (d <= d0 && d >= d1) return y0 + (y1 - y0) * ((d0 - d) / Math.max(0.01, d0 - d1));
      }
      return null;
    };
    for (let n = 0; n < 2; n++) {
      if (rnd() < 0.3) continue;
      const inner = cols[cols.length - 1]![0];
      const d = inner + rnd() * Math.max(0, cols[UNDERSIDE]![0] - inner - 1);
      const y = underAt(d);
      if (y === null) continue;
      const long = 2.2 + rnd() * rnd() * 7;
      const bottom = Math.max(c.yw + 9.7, y - long);
      if (y - bottom < 0.7) continue;
      const p = point(c, d, 0, (rnd() - 0.5) * 2.4);
      const r = 0.9 + rnd() * rnd() * 2.6 + (y - bottom) * 0.14;
      const g = rnd() < 0.5 ? dark : rnd() < 0.55 ? ice : rock;
      g.waterY = -1000;
      pendant(g, { x: p[0], z: p[2], top: y + 1.7, bottom, rx: r, rz: r * (0.7 + rnd() * 0.8), yaw: rnd() * 3, seed: 4300 + i * 7 + n, sides: 6 });
    }
    // icicles in crowded clumps of very unequal length along the inner lip
    if (rnd() < 0.7) {
      const [d6, y6] = cols[cols.length - 3]!;
      const p = point(c, d6 - 0.5 + (rnd() - 0.5) * 1.2, y6, (rnd() - 0.5) * 1.5);
      const g = sink.paint(ICE.shell[0][2]);
      g.waterY = y6 - 14;
      cluster(g, p[0], y6 + 0.2, p[2], c.tx, c.tz, 3 + Math.floor(rnd() * 4), 2.2, 0.9 + rnd() * rnd() * 4, c.yw + 9.6, rnd);
    }
  }
}

/**
 * The ledge's broken lip, standing over the edge of its water on both sides: a faceted rind of ice and rock whose crest rises and
 * falls, low toward the main so the bay stays in view, higher toward the bank.
 */
function lips(ctx: BuildContext, room: Room, s1: number, ice: GeoBuilder, rock: GeoBuilder, snow: GeoBuilder): void {
  const rnd = ctx.rng('frost:vault:lips');
  const stations: number[] = [];
  for (let s = 0.4; s < s1; s += 1.7 + rnd() * 1.5) stations.push(s);
  const cuts = stations.map((s) => cutAt(ctx, room, s));
  for (const bankSide of [false, true]) {
    const rows = cuts.map((c, i): V[] => {
      const side = inward(c) * (bankSide ? -1 : 1);
      const n = fbm3(c.s * 0.155, bankSide ? 8.3 : 1.7, 4.4, 3);
      // the crest: long low stretches broken by teeth; it starts low at the tip, where the boat comes in
      const tooth = Math.max(0, n - 0.4) * (bankSide ? 13 : 5.5) + (rnd() < 0.2 ? rnd() * (bankSide ? 2 : 0.9) : 0);
      const h = 0.12 + Math.min(bankSide ? 4.2 : 1.7, tooth) * smoothstep(0, 9, c.s);
      const j = (): number => (rnd() - 0.5) * 0.9;
      const along = i === 0 ? -rnd() : 0;
      const at = (o: number, y: number): V => {
        const u = side * (c.hw + o);
        const t = along + (rnd() - 0.5) * 1.1;
        return [c.cx + c.rx * u + c.tx * t, waterAt(c, side * c.hw) + y, c.cz + c.rz * u + c.tz * t];
      };
      return [at(1.9 + j(), -0.8), at(2.75 + j(), 0.1 + h * 0.55), at(3.6 + j(), h), at(4.45 + j(), h * 0.35 - 0.7), at(LIP - 0.4, -2.9)];
    });
    loft(rows, (_r, k, p) => {
      const n = fbm3(p[0] * 0.21, p[1] * 0.3, p[2] * 0.21 + (bankSide ? 9 : 0), 2);
      if (k === 1) return n > 0.66 ? snow : n < 0.47 ? rock : ice;
      if (k === 3) return n > 0.5 ? rock : ice;
      return n > 0.55 ? rock : ice;
    }, (r, k) => {
      const c = cuts[r]!;
      const side = inward(c) * (bankSide ? -1 : 1);
      const out = k >= 2 ? 1 : -0.6;
      return [c.rx * side * out, k === 3 ? -0.4 : 1, c.rz * side * out];
    });
  }
}

/** Blocks broken off and lying along the lip, no two alike, with long gaps; a few heaps stand up on the bank side. */
function rim(
  ctx: BuildContext, clear: Clearance, room: Room, s1: number, rock: GeoBuilder, ice: GeoBuilder, snow: GeoBuilder,
): void {
  const rnd = ctx.rng('frost:vault:rim');
  let k = 0;
  for (const bankSide of [false, true]) {
    for (let s = 4 + rnd() * 5; s < s1 + 4; s += 4 + rnd() * rnd() * 14) {
      const c = cutAt(ctx, room, s);
      const side = (inward(c) * (bankSide ? -1 : 1)) as 1 | -1;
      const big = bankSide ? 0.9 + rnd() * rnd() * 2.1 : 0.5 + rnd() * rnd() * 0.9;
      // a heap: one block lying, one or two smaller ones tipped against it
      const pieces = bankSide ? 3 : 2;
      for (let n = 0; n < pieces; n++) {
        const r = big * (n === 0 ? 1 : 0.35 + rnd() * 0.35);
        const u = side * (c.hw + 3.6 + (n === 0 ? r * 0.5 : rnd() * 1.6 - 0.4));
        const along = n === 0 ? 0 : (rnd() - 0.5) * big * 3.4;
        const x = c.cx + c.rx * u + c.tx * along;
        const z = c.cz + c.rz * u + c.tz * along;
        const y = waterAt(c, side * c.hw) - 0.4 + (n === 0 ? r * 0.1 : rnd() * big * 0.9);
        if (clear.blockedByOthers(x, y, z, r * 1.4, room.branch, s)) continue;
        const g = rnd() < 0.3 ? ice : rock;
        g.waterY = -1000;
        boulder(g, compose([x, y, z], rnd, r * (0.8 + rnd() * 0.5), r * (0.55 + rnd() * 0.75), r * (0.9 + rnd() * 0.9), 0.9), 4500 + (k += 1) * 5.9, 0.62);
        if (n === 0 && big > 1.4 && rnd() < 0.65) {
          snow.waterY = -1000;
          boulder(snow, compose([x, y + r * 0.78, z], rnd, r * 0.6, r * 0.22, r * 0.75, 0.3), 4700 + k * 3.1, 0.4);
        }
      }
    }
  }
}

/** Water from the springs has frozen over the inner lip: a few thick drapes of very different length hang toward the main. */
function curtains(ctx: BuildContext, room: Room, s1: number): void {
  const rnd = ctx.rng('frost:vault:curtains');
  [[9, 4.2], [31, 7], [58, 5], [83, 8], [101, 4.5]].forEach(([s, width], i) => {
    if (s! > s1 - 4) return;
    const c = cutAt(ctx, room, s!);
    const side = inward(c);
    const u = side * (c.hw + 2.9);
    const x = c.cx + c.rx * u;
    const z = c.cz + c.rz * u;
    const water = waterAt(c, side * c.hw);
    const g = ctx.kit.custom(shared(ctx).drape, x, z, false);
    g.waterY = c.yw;
    drape(g, {
      x, z, ax: c.tx, az: c.tz, width: width!, top: () => water - 1.2, low: Math.max(c.yw + 9.6, water - 6.5 - rnd() * 3.5),
      radius: 0.75 + rnd() * 0.35, depth: 1.2, seed: 6100 + i * 17, waterY: c.yw, rows: 7, seg: 6,
    });
  });
}

/**
 * The hall's mouth bedded in the headland: stepped crags stand in front of the ice's end face and up its flanks, heavy on the bank
 * side, a leaning buttress with a ragged root toward the main, and a broken brow of hanging rock over the opening.
 */
export function buildMouthCrags(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink): void {
  const rnd = ctx.rng('frost:vault:mouth');
  const at = room.mouthS;
  const mid = cutAt(ctx, room, at);
  const rock = ctx.kit.terrain('rock', mid.cx, mid.cz);
  const ice = sink.massif();
  rock.waterY = ice.waterY = -1000;
  // [route distance past the mouth, bank side?, lateral beyond the half width, radius, foot under the ledge, top over it, ice?]
  const specs: ReadonlyArray<readonly [number, boolean, number, number, number, number, boolean]> = [
    [-8, true, 7.5, 4.4, 13, 12, false], [-1, true, 13.5, 7.2, 17, 25, true], [-9, true, 19, 6.4, 19, 8, false],
    [10, true, 21, 7.4, 18, 20, false], [26, true, 18, 6.4, 16, 17, true], [41, true, 13, 4.8, 14, 9, false],
    [-7, false, 4.6, 2.1, 7, 5, false],
  ];
  specs.forEach(([ds, bank, off, R, down, up, icy], i) => {
    const c = cutAt(ctx, room, at + ds);
    const side = inward(c) * (bank ? -1 : 1);
    const u = side * (c.hw + off);
    const x = c.cx + c.rx * u;
    const z = c.cz + c.rz * u;
    const y0 = c.cy - down;
    const y1 = c.cy + up;
    if (clear.blockedColumn(x, z, Math.max(y0, c.yw + 9.2), y1, R * 0.55, room.branch, c.s, 160, 9)) return;
    crag(icy ? ice : rock, {
      x, z, y0, y1, rx: R, rz: R * (1 + rnd() * 0.45), yaw: Math.atan2(-c.tz, c.tx) + rnd() * 0.7 - 0.2, seed: 5300 + i * 11, layers: up > 15 ? 5 : 3, sides: 9,
      leanX: -c.rx * side * 2.6, leanZ: -c.rz * side * 2.6,
    });
    // toward the main it has no ground under it: a ragged root closes it from beneath
    if (!bank) pendant(rock, { x, z, top: y0 + 1.6, bottom: Math.max(c.yw + 9.6, y0 - 3.4), rx: R * 1.3, rz: R * 1.3, yaw: rnd() * 3, seed: 5500 + i, sides: 8 });
  });
  // toward the main the flank is hung with ice instead: a crag out there would stand over the lane like a stack of boxes
  [[-5.5, 2.9, 13, 4, 1.2], [-4.5, 5.4, 22, 5.5, 1.45], [-3, 8.4, 11, 4, 1.1]].forEach(([ds, off, up, width, r], i) => {
    const c = cutAt(ctx, room, at + ds!);
    const u = inward(c) * (c.hw + off!);
    const x = c.cx + c.rx * u;
    const z = c.cz + c.rz * u;
    const g = ctx.kit.custom(shared(ctx).drape, x, z, false);
    g.waterY = c.yw;
    drape(g, {
      x, z, ax: c.rx, az: c.rz, width: width!, top: (t) => c.cy + up! - Math.abs(t) * 1.2, low: Math.max(c.yw + 9.6, c.cy - 7 + rnd() * 3),
      radius: r!, depth: 1.8, seed: 5800 + i * 23, waterY: c.yw, rows: 8, seg: 6,
    });
  });
  // the brow: the ice over the opening breaks forward in lumps of no two sizes, hung with icicles
  const front = cutAt(ctx, room, at - 5);
  [[-14, 31, 5.8], [-8, 36.5, 5], [-1.5, 38, 6], [6.5, 36, 4.6], [12.5, 30, 5.2]].forEach(([u, low, R], i) => {
    const back = 1.2 + rnd() * 2.2;
    const x = front.cx + front.rx * u! + front.tx * back;
    const z = front.cz + front.rz * u! + front.tz * back;
    pendant(ice, { x, z, top: front.cy + 43 + rnd() * 3, bottom: front.cy + low!, rx: R!, rz: R! * (0.75 + rnd() * 0.35), yaw: Math.atan2(-front.tz, front.tx), seed: 5600 + i * 7, sides: 9 });
    const g = sink.paint(ICE.shell[0][2]);
    g.waterY = front.cy + low! - 14;
    cluster(g, x - front.tx * 1.5, front.cy + low! + 1.8, z - front.tz * 1.5, front.rx, front.rz, 3 + Math.floor(rnd() * 4), R!, 2.5 + rnd() * 4, front.cy + 24, rnd);
  });
}

/**
 * The hall's way out at route distance `at`: a ragged brow of broken ice and clumps of icicles over the opening, high over the
 * lane, and stepped crags at its feet where no channel runs, so the shell ends in a broken cave mouth and not in a smooth cut ring.
 */
export function buildExitCrags(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, at: number): void {
  const rnd = ctx.rng('frost:vault:wayout');
  const c = cutAt(ctx, room, at);
  const ice = sink.massif();
  ice.waterY = -1000;
  // [lateral, underside over the water, top over the water, radius]
  const brow: ReadonlyArray<readonly [number, number, number, number]> = [
    [-14.5, 25.5, 35, 3.6], [-10, 31, 39.5, 4.6], [-5.5, 28.5, 40, 2.8], [-1, 33.5, 41.5, 4.2], [4.5, 29, 41, 3.4], [9, 32, 39, 4.8], [14, 26.5, 36, 3.2],
  ];
  brow.forEach(([u, low, top, R], i) => {
    const fwd = -0.8 + rnd() * 2.6;
    const x = c.cx + c.rx * u + c.tx * fwd;
    const z = c.cz + c.rz * u + c.tz * fwd;
    if (clear.blockedByOthers(x, c.cy + low, z, R, room.branch, c.s)) return;
    pendant(ice, { x, z, top: c.cy + top + rnd() * 1.5, bottom: c.cy + low, rx: R, rz: R * (0.55 + rnd() * 0.35), yaw: Math.atan2(-c.tz, c.tx), seed: 6100 + i * 13, sides: 8 });
    const g = sink.paint(ICE.shell[0][2]);
    g.waterY = c.cy + low - 14;
    cluster(g, x + c.tx * 1.2, c.cy + low + 1.9, z + c.tz * 1.2, c.rx, c.rz, 2 + Math.floor(rnd() * 5), R * 0.9, 1.6 + rnd() * rnd() * 4, c.cy + 24.4, rnd);
  });
  // [route distance past the cut, side, lateral beyond the half width, radius, top over the water]
  const feet: ReadonlyArray<readonly [number, 1 | -1, number, number, number]> = [
    [1.5, -1, 4.2, 3.4, 21], [4.5, -1, 6.5, 4.2, 13], [-3, -1, 8, 4.8, 29], [1.5, 1, 4.2, 3.4, 18], [-3.5, 1, 7.5, 4.4, 27],
  ];
  feet.forEach(([ds, side, off, R, up], i) => {
    const f = cutAt(ctx, room, at + ds);
    const u = side * (f.hw + off);
    const x = f.cx + f.rx * u;
    const z = f.cz + f.rz * u;
    if (clear.blockedColumn(x, z, f.cy - 5, f.cy + up, R * CRAG_REACH + 0.5, room.branch, f.s)) return;
    crag(ice, {
      x, z, y0: f.cy - 5, y1: f.cy + up, rx: R, rz: R * (0.8 + rnd() * 0.35), yaw: Math.atan2(-f.tz, f.tx) + rnd() * 0.8 - 0.4, seed: 6300 + i * 17, layers: up > 15 ? 5 : 3, sides: 9,
      leanX: -f.rx * side * 1.8, leanZ: -f.rz * side * 1.8,
    });
  });
}
