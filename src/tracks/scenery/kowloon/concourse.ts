/**
 * The Metro Torrent, the FLOODED METRO CONCOURSE and the Escalator Rise (main loop s 1043 to 1914).
 *
 * The torrent and the rise are station stairwells: tiled lower walls and lattice portals overhead; the torrent has flights of
 * steps with handrails running with the water and entrance canopies, the rise its escalator banks (./escalators). The hall (s 1356 to 1715, a vault 24 m high) is a drowned metro station: tiled
 * bays with their line-colour mosaic, tiled pilasters, a platform with its edge strip, benches, ticket gates and vending machines
 * along the left wall, corridor mouths and lit posters, station marks on posts and clocks hung out over the water, a tiled vault with thick
 * ribs, ducts and cable trays, and the derailed train: eight
 * metro cars rolled and half sunk along the right wall, their windows still lit.
 *
 * Everything against a wall is relief of at most 1.25 m: the hall's walls are the generic tunnel shell, which starts exactly at the
 * channel edge. What hangs farther out is 8.5 m and more over the water.
 */
import * as THREE from 'three/webgpu';
import { aimSpot, type BuildContext, type SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { Headroom, PAL, TAU, dressable, edgeAt, hash01, pointAt, spanBeam, type EdgePoint } from './kit';
import { ball, leanBox, leanAt, L, staticDraw, type Draw, type PaintName } from './city/draw';
import { frame, lamp, lampMast, metroCar, type Glow } from './city/models';
import { GROUND_FACE, GROUND_M, NEON_PAINTS, wallBlocked } from './blocks';

export const HALL = { s0: 1356, s1: 1715 } as const;
/** The train's cars lie along the right wall between these distances (the layout puts the derailed train on the right). */
export const TRAIN = { s0: 1368, s1: 1532, cars: 8 } as const;

const ep = (): EdgePoint => ({} as EdgePoint);
type P3 = [number, number, number];

/** A point out metres outside the water's edge at s, dy over that water. */
function P(ctx: BuildContext, s: number, side: -1 | 1, out: number, dy: number): P3 {
  const e = edgeAt(ctx.spline, s, side, out, ep());
  return [e.x, e.water + dy, e.z];
}
const inward = (yaw: number, side: -1 | 1): [number, number] => [-side * Math.cos(yaw), side * Math.sin(yaw)];

/** A tiled wall strip between s0 and s1 on `side`, from dy0 to dy1 over the water, following its slope. */
function tiles(ctx: BuildContext, draw: Draw, s0: number, s1: number, side: -1 | 1, out: number, dy0: number, dy1: number, paint: PaintName, v0 = 0): void {
  const e = edgeAt(ctx.spline, (s0 + s1) / 2, side, out, ep());
  const [nx, nz] = inward(e.yaw, side);
  draw.quad(L.stationTile, paint, P(ctx, s0, side, out, dy0), P(ctx, s1, side, out, dy0), P(ctx, s0, side, out, dy1), P(ctx, s1, side, out, dy1), [nx, 0, nz], [s0, v0, s1, v0 + dy1 - dy0]);
}

/**
 * The station mark of the flooded line (the course's own device: a lit diamond over two ripples, a code board under it), on a
 * plate carried by two arms and a raking strut from the wall, and by its own post out of the water where it stands close to it.
 */
function stationMark(ctx: BuildContext, draw: Draw, glow: Glow, s: number, side: -1 | 1, dy: number, reach: number, ring: string, accent: string): void {
  const e = edgeAt(ctx.spline, s, side, -reach, ep());
  const w = edgeAt(ctx.spline, s, side, 0.1, ep());
  const y = e.water + dy;
  const rx = Math.cos(e.yaw); const rz = -Math.sin(e.yaw);
  const bx = Math.sin(e.yaw); const bz = Math.cos(e.yaw);
  for (const h of [1.5, -1.5]) draw.beam(L.plain, 'grey', w.x, y + h, w.z, e.x, y + h, e.z, 0.2, 0.24);
  draw.beam(L.plain, 'grey', w.x, y - 3.4, w.z, e.x, y - 1.5, e.z, 0.18, 0.22);
  draw.box(L.plain, 'steel', w.x, y - 1, w.z, 0.5, 5.4, 0.5, e.yaw);
  if (reach <= 1.3) {
    draw.box(L.plain, 'steel', e.x, (e.water - 1.5 + y - 1.4) / 2, e.z, 0.26, y - e.water + 0.1, 0.26, e.yaw);
    draw.box(L.hazard, 'concrete', e.x, e.water + 0.4, e.z, 0.7, 1.4, 0.7, e.yaw);
  }
  draw.box(L.plain, 'black', e.x, y, e.z, 2.0, 3.0, 0.2, e.yaw);
  for (const h of [1.55, -1.55]) draw.box(L.plain, 'silver', e.x, y + h, e.z, 2.2, 0.14, 0.3, e.yaw);
  for (const u of [-1.04, 1.04]) draw.box(L.plain, 'silver', e.x + rx * u, y, e.z + rz * u, 0.14, 3.2, 0.3, e.yaw);
  for (const m of [1, -1]) {
    const ox = bx * m * 0.13; const oz = bz * m * 0.13;
    for (const [u, v, roll] of [[0.34, 0.76, 1], [-0.34, 0.76, -1], [0.34, 0.08, -1], [-0.34, 0.08, 1]] as const) {
      leanAt(glow(ring, 2.5, e.x, e.z), e.x + rx * u + ox, y + v, e.z + rz * u + oz, 0.14, 0.96, 0.06, e.yaw, 0, roll * (Math.PI / 4) * m);
    }
    for (const [v, len] of [[0.52, 0.62], [0.28, 0.4]] as const) leanAt(glow(accent, 2.4, e.x, e.z), e.x + ox, y + v, e.z + oz, len, 0.1, 0.06, e.yaw);
    draw.panel(L.signs, side < 0 ? 'neonCyan' : 'neonPink', e.x + ox, y - 1.32, e.z + oz, bx * m, bz * m, 1.8, 0.6, (Math.abs(Math.floor(s)) % 4) + 0.5, 2, 1 / 0.6);
  }
}

/** A station clock hung out from the wall: a lit face, hands, a drop rod. */
function clock(ctx: BuildContext, draw: Draw, glow: Glow, s: number, side: -1 | 1, dy: number): void {
  const e = edgeAt(ctx.spline, s, side, -2.6, ep());
  const w = edgeAt(ctx.spline, s, side, 0, ep());
  const y = e.water + dy;
  draw.beam(L.plain, 'black', w.x, y + 1.4, w.z, e.x, y + 1.4, e.z, 0.14);
  draw.beam(L.plain, 'black', e.x, y + 1.4, e.z, e.x, y + 0.8, e.z, 0.1);
  const c = new THREE.CylinderGeometry(0.85, 0.85, 0.34, 18); c.rotateX(Math.PI / 2);
  draw.at(L.plain, 'black', e.x, e.z).add(c, frame(e.x, y, e.z, e.yaw));
  c.dispose();
  const d = new THREE.CircleGeometry(0.7, 18);
  const back = [Math.sin(e.yaw), Math.cos(e.yaw)] as const;
  for (const m of [1, -1]) glow(PAL.ice, 1.5, e.x, e.z).add(d, frame(e.x + back[0] * m * 0.18, y, e.z + back[1] * m * 0.18, e.yaw + (m < 0 ? Math.PI : 0)));
  d.dispose();
  for (const [len, a] of [[0.5, 0.9], [0.36, -1.9]] as const) draw.boxM(L.plain, 'black', frame(e.x + back[0] * 0.2, y, e.z + back[1] * 0.2, e.yaw, 0, a).multiply(new THREE.Matrix4().compose(new THREE.Vector3(0, len / 2, 0), new THREE.Quaternion(), new THREE.Vector3(0.07, len, 0.04))));
}

/** Flights of steps running with the water along a wall, with a lit nosing, a handrail and a glowing balustrade. */
function stairs(ctx: BuildContext, draw: Draw, glow: Glow, s0: number, s1: number, side: -1 | 1, color: string): void {
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const step = rich ? 1.15 : draw.lite === 2 ? 3 : 2.3;
  let k = 0;
  for (let s = s0; s < s1 - 0.1; s += step, k++) {
    if (!dressable(ctx, s, side, true) || wallBlocked(ctx, s, side)) continue;
    const e = edgeAt(ctx.spline, s + step / 2, side, -0.74, ep());
    const y = Math.floor((e.water + 0.95) / 0.28) * 0.28;
    // one step as the faces that are seen: the tread, the flank over the water and the riser toward the boat
    const [nx, nz] = inward(e.yaw, side);
    const fx = -Math.sin(e.yaw); const fz = -Math.cos(e.yaw);
    draw.top(L.shutter, 'grey', e.x, y + 0.07, e.z, 0.9, step + 0.04, e.yaw);
    draw.panel(L.plain, 'steel', e.x + nx * 0.45, y - 1.1, e.z + nz * 0.45, nx, nz, step + 0.04, 1.17);
    draw.panel(L.plain, 'steel', e.x - fx * (step / 2), y - 0.42, e.z - fz * (step / 2), -fx, -fz, 0.9, 0.49);
    if (k % 3 === 0) leanAt(glow(PAL.amber, 2.2, e.x, e.z), e.x + nx * 0.47, y + 0.04, e.z + nz * 0.47, 0.05, 0.08, step * 0.9, e.yaw);
  }
  for (let s = s0; s < s1 - 6; s += 8) {
    if (!dressable(ctx, s + 4, side, true) || wallBlocked(ctx, s + 4, side)) continue;
    for (const out of [-1.14, -0.3]) {
      const a = P(ctx, s, side, out, 2.15); const b = P(ctx, s + 8, side, out, 2.15);
      draw.beam(L.plain, 'black', a[0], a[1], a[2], b[0], b[1], b[2], 0.16, 0.2);
      draw.box(L.plain, 'steel', a[0], a[1] - 0.6, a[2], 0.09, 1.2, 0.09);
    }
    const a = P(ctx, s + 0.3, side, -1.18, 1.62); const b = P(ctx, s + 7.7, side, -1.18, 1.62);
    leanAt(glow(color, 1.7, a[0], a[2]), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 0.05, 0.1, Math.hypot(b[0] - a[0], b[2] - a[2]), Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])), Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2])));
  }
}

/** The torrent and the rise: tiled stairwell walls, flights, entrance canopies. */
function stairwells(ctx: BuildContext, draw: Draw, glow: Glow): void {
  for (const [from, to] of [[1043, 1346], [1723, 1914]] as const) {
    for (const side of [-1, 1] as const) {
      for (let s = from; s < to - 0.1; s += 6) {
        const b = Math.min(to, s + 6);
        if (![s + 0.2, (s + b) / 2, b - 0.2].every((q) => dressable(ctx, q, side, true) && !wallBlocked(ctx, q, side))) continue;
        tiles(ctx, draw, s, b, side, GROUND_FACE, -0.9, GROUND_M, side < 0 ? 'teal' : 'rose');
        const a = P(ctx, s, side, -0.34, GROUND_M + 0.1); const c = P(ctx, b, side, -0.34, GROUND_M + 0.1);
        draw.beam(L.plain, 'concrete', a[0], a[1], a[2], c[0], c[1], c[2], draw.lite ? 0.36 : 0.44, draw.lite ? 0.34 : 0.42);
      }
      if (from >= 1700) continue; // the rise is escalator banks (./escalators)
      stairs(ctx, draw, glow, from + 6, to - 6, side, side < 0 ? PAL.cyan : PAL.pink);
      // doorways of the station off the stairs, roundels and posters
      const r = ctx.rng(`kowloon:stairwell:${from}:${side}`);
      for (let s = from + 18; s < to - 14; s += 27) {
        if (!dressable(ctx, s, side, true) || wallBlocked(ctx, s, side)) continue;
        const e = edgeAt(ctx.spline, s, side, -0.2, ep());
        const [nx, nz] = inward(e.yaw, side);
        if (r() < 0.5) {
          draw.panel(L.plain, 'black', e.x, e.water + 1.9, e.z, nx, nz, 3.4, 2.9);
          draw.box(L.plain, 'concreteWarm', e.x + nx * 0.1, e.water + 4.95, e.z + nz * 0.1, 0.4, 0.34, 4.2, e.yaw);
          leanAt(glow(PAL.sodium, 2.4, e.x, e.z), e.x + nx * 0.12, e.water + 4.66, e.z + nz * 0.12, 0.1, 0.12, 3.2, e.yaw);
        } else draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, e.x, e.water + 2.3, e.z, nx, nz, 5.2, 2.6, r() * 4, r() * 4, 1 / 1.3);
        if (r() < 0.55) stationMark(ctx, draw, glow, s + 9, side, 10.2, 1.15, PAL.amber, PAL.ice);
      }
    }
  }
  // the entrance canopy over each stairwell's head, hung from a lattice portal
  const arch = ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.gantryChaseHz, 3.0);
  const archPink = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz * 0.8, 3.0);
  let n = 0;
  for (let s = 1075; s < 1330; s += 62, n++) {
    const b = spanBeam(ctx, s, { height: 11.5, strip: n % 2 ? archPink : arch, line: n % 2 ? PAL.pink : PAL.cyan });
    draw.box(L.corrugated, 'slate', b.x, b.y + 3.1, b.z, b.len - 1, 0.24, 4.6, b.yaw, 0.12);
    for (let k = -3; k <= 3; k++) leanAt(glow(PAL.sodium, 2.6, b.x, b.z), b.x + Math.cos(b.yaw) * k * b.len * 0.13, b.y + 2.75, b.z - Math.sin(b.yaw) * k * b.len * 0.13, 0.9, 0.12, 0.5, b.yaw);
  }
  for (let s = 1750; s < 1870; s += 53, n++) spanBeam(ctx, s, { height: 10.5, strip: n % 2 ? archPink : arch, line: n % 2 ? PAL.pink : PAL.cyan });
}

/**
 * One length of a vault rib from a to b, 0.85 m along the tunnel and 0.7 m deep: only the face toward the middle of the hall and
 * the two flanks (the back lies against the lining and the ends against the next length).
 */
function ribSegment(draw: Draw, a: P3, b: P3, centre: P3, along: P3): void {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-3) return;
  // inward: across the segment and across the tunnel, toward the centre
  let nx = dy * along[2] - dz * along[1]; let ny = dz * along[0] - dx * along[2]; let nz = dx * along[1] - dy * along[0];
  const l = Math.hypot(nx, ny, nz) || 1;
  const toward = nx * (centre[0] - a[0]) + ny * (centre[1] - a[1]) + nz * (centre[2] - a[2]) < 0 ? -1 / l : 1 / l;
  nx *= toward; ny *= toward; nz *= toward;
  const V = (p: P3, depth: number, w: number): P3 => [p[0] + nx * depth + along[0] * w, p[1] + ny * depth + along[1] * w, p[2] + nz * depth + along[2] * w];
  draw.quad(L.plain, 'concrete', V(a, 0.35, -0.425), V(b, 0.35, -0.425), V(a, 0.35, 0.425), V(b, 0.35, 0.425), [nx, ny, nz], [0, 0, len, 0.85]);
  for (const w of [-0.425, 0.425]) {
    draw.quad(L.plain, 'concrete', V(a, -0.35, w), V(b, -0.35, w), V(a, 0.35, w), V(b, 0.35, w), [along[0] * w, along[1] * w, along[2] * w], [0, 0, len, 0.7]);
  }
}

/** The tiled vault: ribs, panels, tubes, ducts and cable trays. */
function vault(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const hall = ctx.terrain.tunnels.find((t) => t.def.branch === 0 && t.def.s0 <= HALL.s0 + 6 && t.def.s1 >= HALL.s1 - 6);
  if (!hall) return;
  const SEG = ctx.q.quality === 'low' ? 14 : ctx.q.quality === 'medium' || ctx.q.quality === 'high' ? 16 : 22;
  const outline = (s: number, inset: number): P3[] => {
    const o = new Float32Array(3 * (SEG + 1));
    hall.outline(s, SEG, o);
    let cx = 0; let cy = 0; let cz = 0;
    for (let i = 0; i <= SEG; i++) { cx += o[i * 3]! / (SEG + 1); cy += o[i * 3 + 1]! / (SEG + 1); cz += o[i * 3 + 2]! / (SEG + 1); }
    return Array.from({ length: SEG + 1 }, (_, i): P3 => {
      const x = o[i * 3]!; const y = o[i * 3 + 1]!; const z = o[i * 3 + 2]!;
      const dx = cx - x; const dy = cy - y; const dz = cz - z; const d = Math.hypot(dx, dy, dz) || 1;
      return [x + (dx / d) * inset, y + (dy / d) * inset, z + (dz / d) * inset];
    });
  };
  const SPAN = 14;
  const water = pointAt(ctx.spline, HALL.s0 + 40, 0).y;
  let prev = outline(HALL.s0 + 2, 0.16);
  let k = 0;
  for (let s = HALL.s0 + 2; s < HALL.s1 - 4; s += SPAN, k++) {
    const next = outline(Math.min(HALL.s1 - 2, s + SPAN), 0.16);
    // the lining between two ribs: tile on the haunches, ribbed concrete over the crown
    for (let i = 0; i < SEG; i++) {
      const high = Math.max(prev[i]![1], prev[i + 1]![1]);
      if (high < water + 11.8) continue; // the wall bays below are built separately
      const a = prev[i]!; const b = next[i]!; const c = prev[i + 1]!; const d = next[i + 1]!;
      const crown = high > water + 19;
      const face: P3 = [pointAt(ctx.spline, s + SPAN / 2, 0, 8).x - a[0], water + 8 - a[1], pointAt(ctx.spline, s + SPAN / 2, 0, 8).z - a[2]];
      draw.quad(crown ? L.shutter : L.stationTile, crown ? 'concreteWarm' : i < SEG / 2 ? 'teal' : 'rose', a, b, c, d, face, [s, i * 1.7, s + SPAN, (i + 1) * 1.7]);
    }
    // a thick rib with lamp fixtures on it
    const rib = outline(s, 0.55);
    const yawHere = edgeAt(ctx.spline, s, -1, 0, ep()).yaw;
    const along: P3 = [-Math.sin(yawHere), 0, -Math.cos(yawHere)];
    for (let i = 0; i < SEG; i++) {
      const a = rib[i]!; const b = rib[i + 1]!;
      if (Math.max(a[1], b[1]) < water + 4) continue;
      // no rib across a hidden route's mouth: the hall's vault springs from above it there
      if (Math.min(a[1], b[1]) < water + 9 && [0, 0.5, 1].some((t) => Headroom.of(ctx).ceiling(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t, water - 2, 0.9, 0) < water + 6)) continue;
      ribSegment(draw, a, b, [pointAt(ctx.spline, s, 0, 0).x, water + 8, pointAt(ctx.spline, s, 0, 0).z], along);
    }
    const lit = outline(s, 1.05);
    const col = k % 2 === 0 ? PAL.cyan : PAL.pink;
    for (let i = 1; i < SEG - 1; i++) {
      const a = lit[i]!; const b = lit[i + 1]!;
      if (a[1] < water + 12.5) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      leanBox(glow(col, 1.9, a[0], a[2]), new THREE.Matrix4().lookAt(new THREE.Vector3(...a), new THREE.Vector3(...b), new THREE.Vector3(0, 0, 1)).setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2).scale(new THREE.Vector3(0.12, 0.12, len * 0.96)));
    }
    for (const f of [0.2, 0.8]) {
      const p = rib[Math.round(f * SEG)]!;
      ball(glow(PAL.sodium, 3.0, p[0], p[2]), draw.lite, p[0], p[1] - 0.5, p[2], 0.34, 0.28, 0.34, 6, 3);
    }
    // two ducts and two cable trays running the length of the vault
    const d0 = outline(s, 1.5); const d1 = outline(Math.min(HALL.s1 - 2, s + SPAN), 1.5);
    for (const [f, r, paint] of [[0.3, 0.62, 'steel'], [0.66, 0.46, 'yellow'], [0.4, 0.16, 'black'], [0.58, 0.16, 'black']] as const) {
      const i = Math.round(f * SEG);
      draw.beam(r > 0.3 ? L.corrugated : L.plain, paint, d0[i]![0], d0[i]![1], d0[i]![2], d1[i]![0], d1[i]![1], d1[i]![2], r * 1.6, r * 1.2);
    }
    prev = next;
  }
  // fluorescent tubes in two long rows under the crown, a quarter of them dead
  for (const u of [-11, 11]) {
    for (let s = HALL.s0 + 10; s < HALL.s1 - 6; s += 6) {
      const roof = hall.roofHeightAt(s, u);
      const p = pointAt(ctx.spline, s, u, Math.min(roof - 2.4, 19));
      const yaw = edgeAt(ctx.spline, s, -1, 0, ep()).yaw;
      draw.box(L.plain, 'steel', p.x, p.y + 0.18, p.z, 0.5, 0.16, 3.5, yaw);
      draw.box(L.plain, 'black', p.x, (p.y + Math.min(p.y + 2.2, water + roof)) / 2 + 0.1, p.z, 0.06, Math.max(0.2, Math.min(2.2, water + roof - p.y)), 0.06);
      if (hash01(s * 0.31 + u) < 0.25) continue;
      leanAt(glow(PAL.ice, 2.4, p.x, p.z), p.x, p.y, p.z, 0.32, 0.12, 3.2, yaw);
    }
  }
  // fill light on the walls: warm and cool by turns, high under the haunches
  for (let s = HALL.s0 + 22, i = 0; s < HALL.s1 - 10; s += 34, i++) {
    for (const side of [-1, 1] as const) {
      const at = s + (side > 0 ? 17 : 0);
      // beside the culvert's mouth the fill hangs farther out and dimmer: lights are not stopped by walls, and the drain behind
      // this wall is only a few metres away
      const mouth = side < 0 && at > 1525 && at < 1605;
      const p = P(ctx, at, side, mouth ? -13 : -7, 9.5);
      ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: (i + (side > 0 ? 1 : 0)) % 2 ? '#ffd9ac' : '#bfe6ff', intensity: mouth ? 340 : 620, distance: 34 });
    }
  }
}

/**
 * A corridor mouth with a pair of escalators climbing back into the wall: stepped treads with yellow nosings, sloping steel
 * balustrades with black handrails and lamp newels, a framed lintel and a lit way-out board.
 */
function escalatorMouth(ctx: BuildContext, draw: Draw, glow: Glow, m: number, side: -1 | 1): void {
  const e = edgeAt(ctx.spline, m, side, -0.14, ep());
  const [nx, nz] = inward(e.yaw, side);
  draw.panel(L.stationTile, 'navy', e.x, e.water + 5.2, e.z, nx, nz, 6.4, 5.4);
  const rich = !draw.lite;
  const steps = rich ? 7 : draw.lite === 2 ? 4 : 5;
  for (const q of [-1.4, 1.4]) {
    for (let i = 0; i < steps; i++) {
      const out = 1.0 - (i / steps) * 0.86;
      const y = 5.45 + (i / steps) * 4.2;
      const c = P(ctx, m + q, side, -0.12 - out / 2, y);
      draw.box(L.shutter, 'silver', c[0], c[1], c[2], out, 4.2 / steps, 2.25, e.yaw);
      const f = P(ctx, m + q, side, -0.14 - out, y + 2.1 / steps - 0.04);
      draw.box(L.plain, 'yellow', f[0], f[1], f[2], 0.06, 0.09, 2.25, e.yaw);
    }
  }
  for (const q of [-2.72, 0, 2.72]) {
    const a = P(ctx, m + q, side, -1.16, 5.75); const b = P(ctx, m + q, side, -0.3, 10.0);
    draw.beam(L.plain, 'silver', a[0], a[1], a[2], b[0], b[1], b[2], 0.26, 0.74);
    draw.beam(L.plain, 'black', a[0], a[1] + 0.5, a[2], b[0], b[1] + 0.5, b[2], 0.3, 0.18);
    draw.box(L.plain, 'steel', a[0], a[1] - 0.3, a[2], 0.42, 1.7, 0.42, e.yaw);
    ball(glow(q === 0 ? PAL.amber : side < 0 ? PAL.cyan : PAL.pink, 2.4, a[0], a[2]), draw.lite, a[0], a[1] + 0.75, a[2], 0.16, 0.16, 0.16, 6, 3);
  }
  draw.box(L.plain, 'concreteWarm', e.x + nx * 0.08, e.water + 10.75, e.z + nz * 0.08, 0.5, 0.45, 7.2, e.yaw);
  for (const q of [-3.4, 3.4]) draw.box(L.stationTile, 'cream', e.x - Math.sin(e.yaw) * q, e.water + 7.9, e.z - Math.cos(e.yaw) * q, 0.5, 5.4, 0.55, e.yaw);
  draw.panel(L.plain, 'black', e.x + nx * 0.34, e.water + 11.0, e.z + nz * 0.34, nx, nz, 4.6, 0.86);
  draw.panel(L.signs, 'neonGreen', e.x + nx * 0.36, e.water + 11.06, e.z + nz * 0.36, nx, nz, 4.2, 0.74, (Math.floor(m) % 4) + 0.25, 1, 1 / 0.74);
}

/** The hall's walls: tiled bays between tiled pilasters; the left side a platform, doorways, kiosks, posters. */
function bays(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const BAY = 14;
  const r = ctx.rng('kowloon:station');
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  for (const side of [-1, 1] as const) {
    const line: PaintName = side < 0 ? 'teal' : 'rose';
    for (let s = HALL.s0 + 3, k = 0; s < HALL.s1 - 6; s += BAY, k++) {
      const end = Math.min(HALL.s1 - 3, s + BAY);
      const ok = [s + 0.5, (s + end) / 2, end - 0.5].every((q) => dressable(ctx, q, side, true) && !wallBlocked(ctx, q, side));
      if (!ok) continue;
      const m = (s + end) / 2;
      for (const [a, b] of [[s, m], [m, end]] as const) {
        tiles(ctx, draw, a, b, side, GROUND_FACE, -0.9, 5.1, line);
        tiles(ctx, draw, a, b, side, -0.1, 5.1, 12.4, line, 6);
        const c0 = P(ctx, a, side, -0.42, 12.6); const c1 = P(ctx, b, side, -0.42, 12.6);
        draw.beam(L.plain, 'concreteWarm', c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0.7, 0.6);
        const g0 = P(ctx, a, side, -0.8, 12.25);
        const e = edgeAt(ctx.spline, (a + b) / 2, side, -0.78, ep());
        leanAt(glow(side < 0 ? PAL.cyan : PAL.pink, 1.8, g0[0], g0[2]), e.x, e.water + 12.24, e.z, 0.07, 0.1, b - a - 0.2, e.yaw);
      }
      // the pilaster at the head of the bay
      const p = edgeAt(ctx.spline, s, side, -0.52, ep());
      const [pnx, pnz] = inward(p.yaw, side);
      draw.box(L.stationTile, 'cream', p.x, p.water + 5.8, p.z, 0.8, 13.4, 1.5, p.yaw);
      draw.box(L.plain, 'concreteWarm', p.x + pnx * 0.1, p.water + 12.9, p.z + pnz * 0.1, 1.0, 0.8, 2.1, p.yaw);
      leanAt(glow(PAL.ice, 2.0, p.x, p.z), p.x + pnx * 0.43, p.water + 8.2, p.z + pnz * 0.43, 0.07, 3.4, 0.2, p.yaw);
      // what the bay holds, above head height: a corridor mouth with its stairs, a lit poster, a row of kiosk windows
      const e = edgeAt(ctx.spline, m, side, -0.2, ep());
      const [nx, nz] = inward(e.yaw, side);
      const kind = (k + (side > 0 ? 2 : 0)) % 3;
      if (kind === 0) {
        escalatorMouth(ctx, draw, glow, m, side);
      } else if (kind === 1) {
        draw.box(L.plain, 'silver', e.x, e.water + 7.7, e.z, 0.12, 4.2, 8.4, e.yaw);
        draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, e.x + nx * 0.1, e.water + 5.85, e.z + nz * 0.1, nx, nz, 7.8, 3.7, r() * 4, r() * 4, 1 / 1.85);
      } else {
        draw.panel(L.shopfront, 'cream', e.x, e.water + 5.45, e.z, nx, nz, 10.6, 3.9, Math.floor(r() * 4) * 4, 0, 1);
        draw.box(L.awning, r() < 0.5 ? 'red' : 'blue', e.x + nx * 0.4, e.water + 9.55, e.z + nz * 0.4, 0.9, 0.14, 10.8, e.yaw);
      }
      if (k % 4 === 1) stationMark(ctx, draw, glow, m + 2, side, 10.2, 1.2, PAL.amber, side < 0 ? PAL.cyan : PAL.pink);
      if (k % 7 === 3) clock(ctx, draw, glow, m - 3, side, 10.4);
      // the platform along the left wall: deck, edge strip, front face and its furniture
      if (side < 0) {
        const a = P(ctx, s, side, -0.66, 1.35); const b = P(ctx, end, side, -0.66, 1.35);
        draw.beam(L.deck, 'concrete', a[0], a[1], a[2], b[0], b[1], b[2], 1.14, 0.3);
        const f0 = P(ctx, s, side, -1.16, 0.6); const f1 = P(ctx, end, side, -1.16, 0.6);
        draw.beam(L.stationTile, 'white', f0[0], f0[1], f0[2], f1[0], f1[1], f1[2], 0.14, 1.4);
        const q = edgeAt(ctx.spline, m, side, -1.14, ep());
        leanAt(glow(PAL.amber, 2.4, q.x, q.z), q.x, q.water + 1.53, q.z, 0.14, 0.06, end - s - 0.2, q.yaw);
        const h = edgeAt(ctx.spline, m - 3.4, side, -0.55, ep());
        const tx = -Math.sin(h.yaw); const tz = -Math.cos(h.yaw);
        if (kind === 2) {
          for (let i = 0; i < 3; i++) {
            const x = h.x + tx * i * 1.15; const z = h.z + tz * i * 1.15;
            draw.box(L.plain, i === 1 ? 'blue' : 'red', x, h.water + 2.5, z, 0.7, 2.05, 1.0, h.yaw);
            const [ix, iz] = inward(h.yaw, side);
            draw.panel(L.shopfront, 'white', x + ix * 0.37, h.water + 2.0, z + iz * 0.37, ix, iz, 0.82, 1.35, 0.6 + i * 1.1, 1.0, 1);
          }
        } else if (kind === 0) {
          // ticket gates across the foot of the corridor stairs
          for (let i = 0; i < 4; i++) {
            const x = h.x + tx * (i * 1.5 + 0.6); const z = h.z + tz * (i * 1.5 + 0.6);
            draw.box(L.plain, 'silver', x, h.water + 2.05, z, 0.95, 1.1, 0.34, h.yaw);
            leanAt(glow(i % 2 ? PAL.green : PAL.red, 2.6, x, z), x, h.water + 2.66, z, 0.5, 0.08, 0.2, h.yaw);
          }
        } else if (rich) {
          for (const i of [0, 4.2]) {
            const x = h.x + tx * i; const z = h.z + tz * i;
            draw.box(L.planks, 'bamboo', x, h.water + 1.98, z, 0.52, 0.12, 2.4, h.yaw);
            draw.box(L.planks, 'bamboo', x - inward(h.yaw, side)[0] * 0.27, h.water + 2.38, z - inward(h.yaw, side)[1] * 0.27, 0.1, 0.6, 2.4, h.yaw);
            for (const j of [-1, 1]) draw.box(L.plain, 'black', x + tx * j, h.water + 1.72, z + tz * j, 0.4, 0.46, 0.08, h.yaw);
          }
          const l = edgeAt(ctx.spline, m + 5, side, -0.5, ep());
          lampMast(glow, draw, l.x, l.water + 1.5, l.z, 2.8, ...inward(l.yaw, side), PAL.sodium, 0.35);
        }
      }
    }
  }
}

/** The derailed train: eight cars rolled and half sunk along the right wall, the head car nose toward the oncoming boat. */
function train(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const carLen = (TRAIN.s1 - TRAIN.s0) / TRAIN.cars;
  const r = ctx.rng('kowloon:train');
  for (let c = 0; c < TRAIN.cars; c++) {
    const s = TRAIN.s0 + (c + 0.5) * carLen;
    if (!dressable(ctx, s, 1, true)) continue;
    const e = edgeAt(ctx.spline, s, 1, -0.05, ep());
    const roll = (c % 3 === 1 ? 0.04 : 0.1 + r() * 0.2) * (r() < 0.75 ? 1 : -0.6) * (c < 3 ? 1.35 : 1);
    const yaw = e.yaw + (r() - 0.5) * 0.07;
    const pitch = c === 2 ? 0.11 : c === 5 ? -0.08 : (r() - 0.5) * 0.03;
    const sink = 0.2 + r() * 0.65 + (c === 0 ? 0.15 : 0);
    const lift = c === 4 ? 1.5 : 0;
    const head = c === 0;
    // (a positive roll leans a car on the right wall out over the water)
    const body = frame(e.x, e.water - sink + lift, e.z, head ? yaw + Math.PI : yaw, head ? -pitch : pitch, head ? -roll : roll);
    metroCar(draw, glow, body, {
      len: carLen - 1.3, paint: 'silver', stripe: c === 3 || c === 6 ? 'teal' : 'busRed', lit: c !== 5, head: head || c === 7, seed: c,
    });
    // the roof edge and the sill catch the station's light, so that the whole length of each car is drawn against the wall
    for (const x of [-1.49, 1.49]) {
      lamp(glow, body, '#cfe8ff', 1.5, x, 3.34, 0, 0.05, 0.1, carLen - 2.4);
      lamp(glow, body, '#ffcf8a', 2.3, x, 1.2, 0, 0.05, 0.07, carLen - 2.4);
    }
    // what is left between two cars: a torn gangway and a hanging cable
    if (c < TRAIN.cars - 1) {
      const g = edgeAt(ctx.spline, s + carLen / 2, 1, 0.1, ep());
      draw.box(L.shutter, 'black', g.x, g.water + 1.1, g.z, 1.4, 2.0, 0.7, g.yaw, (r() - 0.5) * 0.4, (r() - 0.5) * 0.4);
      draw.beam(L.plain, 'black', g.x - 0.5, g.water + 3.4, g.z, g.x - 1.0, g.water + 0.2, g.z + 0.8, 0.09);
      leanAt(glow(PAL.amber, 2.8, g.x, g.z), g.x - Math.cos(g.yaw) * 0.85, g.water + 0.5, g.z + Math.sin(g.yaw) * 0.85, 0.2, 0.2, 0.2, g.yaw);
    }
    if (head) {
      const q = edgeAt(ctx.spline, s - carLen / 2 - 1.5, 1, -2.4, ep());
      // her headlamp throws its beam down onto the flood ahead of the nose (an open lamp here burnt a white hole into the wall)
      const w = edgeAt(ctx.spline, s - carLen / 2 - 17, 1, -6, ep());
      ctx.lights.add({ x: q.x, y: q.water + 3.2, z: q.z, color: '#bfeaff', intensity: 1100, distance: 46, spot: aimSpot(q.x, q.water + 3.2, q.z, w.x, w.water, w.z, 0.46, 0.6), volumetric: 0.35, pulse: (t) => 0.82 + 0.18 * Math.sin(t * TAU * KOW_RATES.lanternSwellHz) });
    }
    if (c % 2 === 1) {
      const q = edgeAt(ctx.spline, s, 1, -3.4, ep());
      ctx.lights.add({ x: q.x, y: q.water + 4.6, z: q.z, color: '#ffdfae', intensity: 420, distance: 28 });
    }
  }
}

export const buildKowloonConcourse: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  stairwells(ctx, draw, glow);
  vault(ctx, draw, glow);
  bays(ctx, draw, glow);
  train(ctx, draw, glow);
};
