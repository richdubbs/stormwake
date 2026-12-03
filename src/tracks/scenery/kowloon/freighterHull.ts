/**
 * THE FREIGHTER'S HULL FORM and what makes her plating read as a wrecked ship rather than a painted shape: welded seams and
 * patches, a bold keel and bilge keel with pale edges, draft figures at bow and stern, three torn gashes with her lit decks
 * behind them, rails torn off the sheer, and boxes and broken guard rail fetched up in the dock beside her. Everything lies on
 * her channel side (+x of her frame) and behind the quay line.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { type Draw, type P3, type PaintName } from './city/draw';
import { L } from './city/draw';
import { CONTAINER, CONTAINER_PAINTS, at, container, face, frame, lamp, member, type Glow } from './city/models';
import { PAL, edgeAt, type EdgePoint } from './kit';

/** Her beam (half) and depth in her own frame. */
export const HULL = { half: 14.5, depth: 15 } as const;

export interface Station { z: number; beam: number; keel: number; rake: number }
/** Stations from stern (+z) to bow (-z): beam factor, height of the keel and rake of the stem. */
export const STATIONS: readonly Station[] = [
  // the counter stern, carried out over the rudder
  { z: 130, beam: 0.28, keel: 11.4, rake: 0 }, { z: 123, beam: 0.43, keel: 10.2, rake: 0 },
  { z: 116, beam: 0.56, keel: 8.2, rake: 0 }, { z: 110, beam: 0.78, keel: 5.2, rake: 0 }, { z: 100, beam: 0.91, keel: 1.9, rake: 0 }, { z: 86, beam: 0.99, keel: 0.3, rake: 0 },
  { z: 60, beam: 1, keel: 0, rake: 0 }, { z: 20, beam: 1, keel: 0, rake: 0 }, { z: -30, beam: 1, keel: 0, rake: 0 }, { z: -70, beam: 1, keel: 0, rake: 0 },
  { z: -88, beam: 0.88, keel: 0, rake: 0.1 }, { z: -100, beam: 0.62, keel: 0.1, rake: 0.3 }, { z: -108, beam: 0.34, keel: 0.5, rake: 0.5 }, { z: -113, beam: 0.04, keel: 1.4, rake: 0.7 },
];

/** The station at any z, interpolated. */
export function stationAt(z: number): Station {
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i]!; const b = STATIONS[i + 1]!;
    if (z <= a.z && z >= b.z) { const k = (a.z - z) / (a.z - b.z); return { z, beam: a.beam + (b.beam - a.beam) * k, keel: a.keel + (b.keel - a.keel) * k, rake: a.rake + (b.rake - a.rake) * k }; }
  }
  return z > 0 ? STATIONS[0]! : STATIONS[STATIONS.length - 1]!;
}

/** Her channel-side section at a station: keel, bottom, turn of the bilge, side, boot top, topsides, sheer. */
function sectionAt(t: Station): ReadonlyArray<readonly [number, number]> {
  const B = HULL.half; const D = HULL.depth;
  return [[0, t.keel], [B * t.beam * 0.76, t.keel + 0.25], [B * t.beam * 0.95, t.keel + 1.9], [B * t.beam, Math.max(4.2, t.keel + 3)], [B * t.beam, Math.max(6.2, t.keel + 3.6)], [B * t.beam + 0.06, Math.max(7.3, t.keel + 4.2)], [B * t.beam, D - 2.4], [B * t.beam + 0.15, D + 1.15]];
}

interface Skin { p: P3; n: P3; roll: number }

/** The point of her plating `arc` metres up the section from the keel at station z, `off` proud of it. */
function skin(z: number, arc: number, off = 0): Skin {
  const t = stationAt(z);
  const rows = sectionAt(t);
  let left = Math.max(0, arc); let i = 0; let len = 1;
  for (; ; i++) {
    const a = rows[i]!; const b = rows[i + 1]!;
    len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (left <= len || i === rows.length - 2) break;
    left -= len;
  }
  const a = rows[i]!; const b = rows[i + 1]!;
  const f = Math.min(1, left / len);
  const tx = (b[0] - a[0]) / len; const ty = (b[1] - a[1]) / len;
  const x = a[0] + (b[0] - a[0]) * f; const y = a[1] + (b[1] - a[1]) * f;
  return { p: [x + ty * off, y - tx * off, z - t.rake * Math.max(0, y - 1) * 0.62], n: [ty, -tx, 0], roll: Math.atan2(-tx, ty) };
}

/** Metres up the section to row `v` (a row number with fraction) at station z. */
function arcAt(z: number, v: number): number {
  const rows = sectionAt(stationAt(z));
  let arc = 0;
  for (let i = 0; i < rows.length - 1 && i < v; i++) arc += Math.hypot(rows[i + 1]![0] - rows[i]![0], rows[i + 1]![1] - rows[i]![1]) * Math.min(1, v - i);
  return arc;
}

/** The torn places: station, metres up the section, half length, half height. */
const GASHES: ReadonlyArray<readonly [number, number, number, number]> = [[63, 9.0, 5.2, 2.5], [17, 8.5, 6.6, 2.9], [-43, 9.1, 5.8, 2.7], [-9, 15.4, 3.8, 1.8]];

/** True where a gash has taken the plating (for fittings that must not stand in the hole). */
export function gashed(z: number, margin = 2): boolean {
  return GASHES.some(([gz, , half]) => Math.abs(z - gz) < half + margin);
}

export function dressFreighterHull(ctx: BuildContext, draw: Draw, glow: Glow, m: THREE.Matrix4, courseYaw: number): void {
  const rnd = ctx.rng('kowloon:freighter:hull');
  const lite = draw.lite;
  const bar = (paint: PaintName, a: P3, b: P3, w: number, h = w): void => member(draw, m, L.plain, paint, a, b, w, h);
  /** A line along her length at row `v`, station to station. */
  const strake = (paint: PaintName, v: number, from: number, to: number, w: number, h: number, off: number): void => {
    const zs = [from, ...STATIONS.map((t) => t.z).filter((z) => z < from && z > to), to];
    for (let i = 0; i < zs.length - 1; i++) bar(paint, skin(zs[i]!, arcAt(zs[i]!, v), off).p, skin(zs[i + 1]!, arcAt(zs[i + 1]!, v), off).p, w, h);
  };

  // ── the keel's pale edge, and the bilge keel: a deep fin with a bright lip on triangular brackets ──
  strake('panelWhite', 0.07, 108, -108, 0.34, 0.2, 0.12);
  const fin = 1.46; const reach = 2.3;
  const zs = [90, 60, 20, -30, -72];
  for (let i = 0; i < zs.length - 1; i++) {
    const za = zs[i]!; const zb = zs[i + 1]!;
    const a = skin(za, arcAt(za, fin)); const b = skin(zb, arcAt(zb, fin));
    const ta = skin(za, arcAt(za, fin), reach); const tb = skin(zb, arcAt(zb, fin), reach);
    const up: P3 = [-a.n[1], a.n[0], 0];
    for (const k of [1, -1]) {
      const off = (p: P3): P3 => [p[0] + up[0] * 0.16 * k, p[1] + up[1] * 0.16 * k, p[2]];
      face(draw, m, L.hull, 'shipBlack', off(a.p), off(b.p), off(ta.p), off(tb.p), [up[0] * k, up[1] * k, 0], [za, 0, zb, reach]);
    }
    bar('panelWhite', ta.p, tb.p, 0.46);
  }
  if (lite < 2) for (let z = -66; z <= 86; z += 9.5) bar('rust', skin(z, arcAt(z, fin) - 1.7, 0.05).p, skin(z, arcAt(z, fin), reach * 0.86).p, 0.26);

  // ── welded plating: seams along her and butts across, and patches of later steel and primer ──
  if (lite === 0) {
    strake('rust', 0.34, 100, -100, 0.2, 0.12, 0.05);
    strake('rust', 0.68, 100, -104, 0.2, 0.12, 0.05);
    strake('rust', 2.5, 108, -108, 0.22, 0.12, 0.05);
    strake('rust', 3.6, 116, -108, 0.18, 0.1, 0.05);
    strake('shipBlack', 5.55, 123, -108, 0.18, 0.1, 0.07);
    for (let z = -83; z <= 97; z += 10.4) {
      if (gashed(z, 0.5)) continue;
      const marks = [0, 3.7, 7.4, arcAt(z, 1), arcAt(z, 2), arcAt(z, 3), arcAt(z, 4)];
      for (let i = 0; i < marks.length - 1; i++) bar('rust', skin(z, marks[i]!, 0.05).p, skin(z, marks[i + 1]!, 0.05).p, 0.13, 0.09);
      bar('shipBlack', skin(z + 3, arcAt(z, 5), 0.07).p, skin(z + 3, arcAt(z, 6), 0.07).p, 0.13, 0.09);
    }
  }
  if (lite < 2) {
    const patches: ReadonlyArray<readonly [number, number, number, number, PaintName]> = [
      [88, 3.0, 6, 2.4, 'shipDeck'], [41, 13.4, 7, 1.9, 'rust'], [33, 3.4, 5, 2.8, 'shipDeck'], [-8, 8.8, 8, 2.2, 'rust'],
      [-22, 15.6, 5, 1.7, 'shipDeck'], [-58, 3.2, 6.5, 2.5, 'rust'], [-64, 14.6, 4.5, 2.1, 'shipDeck'], [75, 14.2, 5.5, 1.6, 'rust'],
    ];
    for (const [z, arc, len, h, paint] of patches) {
      const a = skin(z + len / 2, arc, 0.06); const b = skin(z - len / 2, arc, 0.06); const c = skin(z + len / 2, arc + h, 0.06); const d = skin(z - len / 2, arc + h, 0.06);
      face(draw, m, L.hull, paint, a.p, b.p, c.p, d.p, a.n, [z, 0, z + len, h]);
      if (lite === 0) for (const [p, q] of [[a, b], [c, d], [a, c], [b, d]] as const) bar('shipBlack', p.p, q.p, 0.12, 0.1);
    }
  }

  // ── the gashes: ragged black holes with her lit decks and frames behind, the plating peeled out round them ──
  for (const [z, arc, rz, rv] of GASHES) {
    const centre = skin(z, arc, 0.08);
    const n = 13;
    const ring = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      const r = i % 2 ? 0.7 + rnd() * 0.22 : 0.98 + rnd() * 0.3;
      return { dz: Math.cos(a) * rz * r, da: Math.sin(a) * rv * r };
    });
    const pt = (dz: number, da: number, off: number): P3 => skin(z + dz, arc + da, off).p;
    for (let i = 0; i < n; i++) {
      const p = ring[i]!; const q = ring[(i + 1) % n]!;
      const b = pt(q.dz, q.da, 0.08);
      face(draw, m, L.plain, 'black', centre.p, pt(p.dz, p.da, 0.08), b, b, centre.n, [0, 0, 2, 2]);
      bar('rust', pt(p.dz, p.da, 0.14), pt(q.dz, q.da, 0.14), 0.36, 0.24);
    }
    // the warm dark inside, three lit decks, and bright work lamps still burning
    const warm = skin(z, arc - rv * 0.05, 0.1);
    lamp(glow, m, PAL.amber, 0.32, warm.p[0], warm.p[1], warm.p[2], 0.04, rv * 0.95, rz * 1.0, 0, 0, warm.roll);
    for (const [at01, wide] of [[-0.5, 0.95], [0.02, 1.25], [0.5, 0.85]] as const) {
      const s = skin(z + (rnd() - 0.5) * rz * 0.2, arc + at01 * rv, 0.13);
      lamp(glow, m, PAL.amber, 2.2, s.p[0], s.p[1], s.p[2], 0.08, 0.2, rz * wide, 0, 0, s.roll);
    }
    for (let i = 0; i < (lite ? 2 : 5); i++) {
      const s = skin(z + (rnd() - 0.5) * rz * 1.1, arc + (rnd() - 0.5) * rv * 0.9, 0.15);
      lamp(glow, m, i % 2 ? PAL.ice : PAL.sodium, 2.8, s.p[0], s.p[1], s.p[2], 0.1, 0.32, 0.55, 0, 0, s.roll);
    }
    // her frames across the hole, one girder fallen slantwise
    for (const k of [-0.46, 0.03, 0.5]) bar('black', pt(k * rz, -rv * 0.82, 0.24), pt(k * rz + (rnd() - 0.5), rv * 0.8, 0.24), 0.3);
    bar('rust', pt(-rz * 0.85, rv * 0.35, 0.3), pt(rz * 0.5, -rv * 0.5, 0.34), 0.26);
    // petals of plating torn outward
    for (let i = 0; i < n; i += lite ? 4 : 2) {
      const p = ring[i]!; const q = ring[(i + 1) % n]!;
      const tip = pt((p.dz + q.dz) * 0.66, (p.da + q.da) * 0.66, 0.8 + rnd() * 1.1);
      const a = pt(p.dz, p.da, 0.12); const b = pt(q.dz, q.da, 0.12);
      face(draw, m, L.hull, 'shipRed', a, b, tip, tip, centre.n, [0, 0, 2, 2]);
      face(draw, m, L.hull, 'shipDeck', b, a, tip, tip, [-centre.n[0], -centre.n[1], 0], [0, 0, 2, 2]);
      if (lite === 0) { bar('panelWhite', a, tip, 0.12); }
    }
    // rust weeping down from it toward the keel
    if (lite < 2) for (let i = 0; i < 4; i++) {
      const dz = (rnd() - 0.5) * rz * 1.4; const top = arc - rv * 0.8; const drop = Math.min(top - 0.4, 1.6 + rnd() * 3.4);
      face(draw, m, L.plain, 'rust', pt(dz - 0.22, -rv * 0.8, 0.06), pt(dz + 0.22, -rv * 0.8, 0.06), pt(dz - 0.05, -rv * 0.8 - drop, 0.06), pt(dz + 0.05, -rv * 0.8 - drop, 0.06), centre.n, [0, 0, 1, drop]);
    }
    if (lite === 0) {
      const w = skin(z, arc, 2.8).p; const q = at(m, w[0], w[1], w[2]);
      ctx.lights.add({ x: q[0], y: q[1], z: q[2], color: '#ffb45e', intensity: 650, distance: 24, volumetric: 0 });
    }
  }

  // ── draft figures up the plating at bow and stern ──
  const SEG: Record<string, readonly [number, number, number, number]> = { a: [0, 1, 1, 1], b: [1, 1, 1, 0.5], c: [1, 0.5, 1, 0], d: [0, 0, 1, 0], e: [0, 0.5, 0, 0], f: [0, 1, 0, 0.5], g: [0, 0.5, 1, 0.5] };
  const FIGURES = ['fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg'];
  for (const z of [-80, 90]) {
    FIGURES.forEach((figure, k) => {
      const arc = 8.4 + k * 2.15;
      bar('shipWhite', skin(z + 1.4, arc - 0.65, 0.12).p, skin(z - 0.1, arc - 0.65, 0.12).p, 0.3, 0.12);
      if (lite) return;
      for (const key of figure) {
        const [x0, y0, x1, y1] = SEG[key]!;
        bar('shipWhite', skin(z - 0.65 - x0 * 0.8, arc + (y0 - 0.5) * 1.3, 0.12).p, skin(z - 0.65 - x1 * 0.8, arc + (y1 - 0.5) * 1.3, 0.12).p, 0.22, 0.12);
      }
    });
  }

  // ── rails torn off the sheer and hanging down her side, a parted cable with its block ──
  if (lite < 2) for (const [z, drop] of [[76, 3.4], [33, 4.6], [-12, 2.8], [-55, 5.2]] as const) {
    const sheer = arcAt(z, 7);
    let top: P3 | null = null; let low: P3 | null = null;
    for (let i = 0; i <= 4; i++) {
      const k = i / 4;
      const a = skin(z - k * 7.5, sheer - drop * k * k, 0.35 + k * 1.1).p;
      const b = skin(z - k * 7.5 + 0.3, sheer - drop * k * k - 1.1, 0.5 + k * 1.2).p;
      bar('panelWhite', a, b, 0.17);
      if (top && low) { bar('panelWhite', top, a, 0.17); bar('panelWhite', low, b, 0.13); }
      top = a; low = b;
    }
    const end = skin(z + 2.4, sheer - drop - 3.2, 0.7).p;
    bar('black', skin(z + 2, sheer, 0.4).p, end, 0.14);
    lamp(glow, m, PAL.sodium, 1.6, end[0], end[1] - 0.2, end[2], 0.5, 0.6, 0.5);
  }

  // ── what has fetched up in the dock against her: boxes piled and on end, and lengths of broken guard rail ──
  const piled: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    // distance, behind the quay line, height above the water, yaw off the course, pitch, roll
    [3601, 6.4, -0.7, 0.35, 0.06, -0.1], [3603, 6.9, 1.7, -0.2, -0.12, 0.16], [3631, 5.8, -0.9, -0.55, 0.22, 0.08],
    [3668, 7.2, -0.8, 0.2, -0.05, 0.12], [3669, 7.6, 1.6, 0.62, 0.1, -0.22], [3672, 5.4, 0.9, 1.1, -1.05, 0.15],
    [3716, 6.2, -0.9, -0.3, 0.18, -0.14], [3779, 6.6, -0.7, 0.45, -0.08, 0.1], [3782, 7.4, 1.5, -0.35, 0.2, 0.3],
  ];
  piled.forEach(([s, off, up, yaw, pitch, roll], i) => {
    const p = edgeAt(ctx.spline, s, -1, off, {} as EdgePoint);
    const base = frame(p.x, p.water + up, p.z, courseYaw + yaw, pitch, roll);
    const paint = CONTAINER_PAINTS[(i * 3 + 1) % CONTAINER_PAINTS.length]!;
    const len = i % 3 === 2 ? 6.1 : 8.4; const w = CONTAINER.w / 2;
    container(draw, base, paint, len, rnd() * 9);
    // (tumbled boxes show their floors too)
    face(draw, base, L.corrugated, paint, [-w, 0, -len / 2], [w, 0, -len / 2], [-w, 0, len / 2], [w, 0, len / 2], [0, -1, 0], [0, 0, CONTAINER.w, len]);
  });
  if (lite < 2) for (const s of [3590, 3617, 3649, 3690, 3736, 3779]) {
    const p = edgeAt(ctx.spline, s, -1, 3.2 + rnd() * 0.8, {} as EdgePoint);
    const base = frame(p.x, p.water - 0.35, p.z, courseYaw + (rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.8);
    let last: P3 | null = null;
    for (let i = -2; i <= 2; i++) {
      const tall = i === 2 ? 0.9 : 1.9 + rnd() * 0.3;
      const head: P3 = [(rnd() - 0.5) * 0.7, tall, i * 1.5 + (rnd() - 0.5) * 0.4];
      member(draw, base, L.plain, 'panelWhite', [0, -0.3, i * 1.5], head, 0.17);
      if (last) {
        member(draw, base, L.plain, 'panelWhite', last, head, 0.15);
        member(draw, base, L.plain, 'rust', [last[0] * 0.5, last[1] * 0.52, last[2]], [head[0] * 0.5, head[1] * 0.52, head[2]], 0.12);
      }
      last = head;
    }
  }
}
