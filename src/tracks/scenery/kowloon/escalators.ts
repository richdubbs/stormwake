/**
 * THE DEAD ESCALATORS (main loop s 1640 to 1914): the water climbs 26 m out of the flooded station "up the dead escalators", so
 * both walls of the rise are escalator banks:
 *
 *   - along each wall a broad drowned flight running with the water, every step with a lit amber nosing (its sawtooth is the
 *     stair profile seen from the side), a lit glass balustrade behind it rising with the water, under a black handrail;
 *   - steep escalators in a staggered row above it, each a stepped incline silhouetted on its own lit glass wall, running up to
 *     a landing with a lit way out;
 *   - drowned treads at both margins, riding the water: rows of amber step edges that ghost in and out of the surface;
 *   - at the head of the climb, the station exit: a tiled arch across the channel with its sign boards.
 *
 * One more big escalator comes down into the flood on the concourse's right wall before the rise. Everything against a wall is
 * relief of at most 1.3 m; everything across the channel is 9 m and more over the water.
 */
import * as THREE from 'three/webgpu';
import { FloatSet } from '../dynamic/floating';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { wallBlocked } from './blocks';
import { ball, leanAt, L, staticDraw, type Draw, type LayerId, type PaintName } from './city/draw';
import { lantern, railing, type Glow } from './city/models';
import { PAL, dressable, edgeAt, sampleMain, type EdgePoint } from './kit';

/** The flooded climb. */
export const RISE = { s0: 1723, s1: 1910 } as const;
/** The big escalator running down into the flood on the concourse's right wall. */
export const HALL_ESCALATOR = { s0: 1652, s1: 1676 } as const;
/** The steep escalators of the rise: [head of the foot, side]. Each climbs `FLIGHT_RUN` metres from the drowned flight's top. */
export const FLIGHTS: ReadonlyArray<readonly [number, -1 | 1]> = [[1734, 1], [1752, -1], [1778, 1], [1798, -1], [1824, 1], [1844, -1], [1868, 1], [1882, -1]];
const FLIGHT_RUN = 12;
const FLIGHT_LANDING = 4.2;
export const EXIT_ARCH_S = 1908;

const ep = (): EdgePoint => ({} as EdgePoint);
type P3 = [number, number, number];

function P(ctx: BuildContext, s: number, side: -1 | 1, out: number, dy: number): P3 {
  const e = edgeAt(ctx.spline, s, side, out, ep());
  return [e.x, e.water + dy, e.z];
}
const open = (ctx: BuildContext, a: number, b: number, side: -1 | 1): boolean => [a + 0.2, (a + b) / 2, b - 0.2].every((s) => dressable(ctx, s, side, true) && !wallBlocked(ctx, s, side));

interface Flight {
  a: P3; b: P3; side: -1 | 1;
  width: number;
  /** Colour and strength of the lit glass wall behind the steps. */
  glass: string; glassI: number;
  /** Horizontal length of one step, m. */
  tread: number;
}

/** One escalator from a to b (b the higher or lower end): truss, stepped treads with lit nosings, glass wall, handrails. */
function flight(draw: Draw, glow: Glow, f: Flight): void {
  const { a, b, side, width } = f;
  const dx = b[0] - a[0]; const dz = b[2] - a[2]; const dy = b[1] - a[1];
  const run = Math.hypot(dx, dz); const len = Math.hypot(run, dy);
  if (run < 1) return;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, run);
  // local +u is to the right of the heading a -> b; the wall lies on `wall` of it
  const ux = Math.cos(yaw); const uz = -Math.sin(yaw);
  const wall = side;
  const at = (t: number, up: number, u = 0): P3 => [a[0] + dx * t + ux * u, a[1] + dy * t + up, a[2] + dz * t + uz * u];
  const slab = (up: number, u: number, sx: number, sy: number, paint: PaintName, layer: LayerId = L.plain): void => {
    const m = at(0.5, up, u);
    draw.box(layer, paint, m[0], m[1], m[2], sx, sy, len, yaw, pitch);
  };
  const tube = (up: number, u: number, sx: number, sy: number, color: string, intensity: number): void => {
    const m = at(0.5, up, u);
    leanAt(glow(color, intensity, m[0], m[2]), m[0], m[1], m[2], sx, sy, len, yaw, pitch);
  };
  slab(-0.66, 0, width, 0.62, 'steel', L.corrugated);
  slab(-0.22, -wall * (width / 2 - 0.04), 0.09, 0.4, 'silver');
  const n = Math.max(3, Math.round(run / f.tread));
  const rise = Math.abs(dy) / n;
  const climbing = dy > 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const top = a[1] + dy * t + 0.08;
    const m = at(t, 0);
    draw.box(L.shutter, 'grey', m[0], top - (rise + 0.16) / 2, m[2], width - 0.16, rise + 0.16, run / n + 0.03, yaw);
    // the nosing on the edge of the step that is seen from below
    const edge = at(climbing ? i / n : (i + 1) / n, 0);
    leanAt(glow(PAL.amber, 1.75, edge[0], edge[2]), edge[0], top - 0.01, edge[2], width - 0.16, 0.075, 0.09, yaw);
  }
  // the glass wall behind the steps, lit from its foot: the stair profile stands dark against it
  const behind = wall * (width / 2 - 0.05);
  tube(0.78, behind, 0.07, 1.28, f.glass, f.glassI);
  slab(1.5, behind, 0.2, 0.18, 'black');
  const posts = Math.max(1, Math.round(len / 2.1));
  for (let i = 0; i <= posts; i++) { const m = at(i / posts, 0.72, behind - wall * 0.06); draw.box(L.plain, 'steel', m[0], m[1], m[2], 0.1, 1.55, 0.11, yaw); }
  // the front handrail on thin posts, open so that the steps are seen through it
  const front = -wall * (width / 2 - 0.07);
  slab(1.08, front, 0.2, 0.17, 'black');
  for (let i = 0; i <= posts; i++) { const m = at(i / posts, 0.52, front); draw.box(L.plain, 'silver', m[0], m[1], m[2], 0.06, 1.06, 0.06, yaw); }
  for (const t of [0, 1]) { const m = at(t, 1.08, front); draw.cyl(L.plain, 'black', m[0], m[1] - 0.2, m[2], 0.2, 0.2, 0.4, 8, 'both'); }
}

/** A steep escalator from the drowned flight up to a landing with a lit way out. */
function steepEscalator(ctx: BuildContext, draw: Draw, glow: Glow, s: number, side: -1 | 1, k: number): void {
  const end = s + FLIGHT_RUN + FLIGHT_LANDING;
  if (!open(ctx, s - 1, end + 0.5, side)) return;
  const a = P(ctx, s, side, -0.82, 1.25);
  const b = P(ctx, s + FLIGHT_RUN, side, -0.82, 7.7);
  flight(draw, glow, { a, b, side, width: 1.02, glass: k % 2 ? '#bfe2ff' : '#ffd6a6', glassI: 1.05, tread: 0.62 });
  // the landing, level at the head of the flight
  const c = P(ctx, end, side, -0.82, 0);
  const y = b[1];
  draw.beam(L.deck, 'concrete', b[0], y - 0.16, b[2], c[0], y - 0.16, c[2], 1.06, 0.42);
  const lead = P(ctx, s + FLIGHT_RUN, side, -1.2, 0); const tail = P(ctx, end, side, -1.2, 0);
  railing(draw, [[lead[0], y, lead[2]], [tail[0], y, tail[2]]], 1.05, 'yellow', 0.08);
  leanAt(glow(PAL.amber, 1.9, lead[0], lead[2]), (lead[0] + tail[0]) / 2, y - 0.38, (lead[2] + tail[2]) / 2, 0.06, 0.07, FLIGHT_LANDING, Math.atan2(-(tail[0] - lead[0]), -(tail[2] - lead[2])));
  const e = edgeAt(ctx.spline, s + FLIGHT_RUN + FLIGHT_LANDING / 2, side, -0.34, ep());
  const nx = -side * Math.cos(e.yaw); const nz = side * Math.sin(e.yaw);
  draw.panel(L.shopfront, 'cream', e.x, y + 0.1, e.z, nx, nz, 3.5, 2.9, k * 4 + 0.2, 0, 1);
  draw.box(L.plain, 'concreteWarm', e.x + nx * 0.08, y + 3.18, e.z + nz * 0.08, 0.34, 0.34, 4.1, e.yaw);
  for (const q of [-1.9, 1.9]) draw.box(L.stationTile, 'cream', e.x - Math.sin(e.yaw) * q + nx * 0.06, y + 1.6, e.z - Math.cos(e.yaw) * q + nz * 0.06, 0.34, 3.0, 0.36, e.yaw);
  draw.panel(L.plain, 'black', e.x + nx * 0.12, y + 3.42, e.z + nz * 0.12, nx, nz, 3.3, 0.78);
  draw.panel(L.signs, 'neonGreen', e.x + nx * 0.14, y + 3.47, e.z + nz * 0.14, nx, nz, 3.0, 0.66, (k % 4) + 0.2, 1, 1 / 0.66);
  // the landing's column down into the flood
  const q = edgeAt(ctx.spline, s + FLIGHT_RUN + FLIGHT_LANDING - 0.5, side, -1.0, ep());
  draw.box(L.plain, 'steel', q.x, (q.water - 1.5 + y - 0.3) / 2, q.z, 0.26, y - q.water + 1.2, 0.26, q.yaw);
  if (k % 2 === 0) {
    const w = edgeAt(ctx.spline, s + FLIGHT_RUN * 0.6, side, -3.2, ep());
    ctx.lights.add({ x: w.x, y: w.water + 7.4, z: w.z, color: '#ffd2a0', intensity: 360, distance: 24 });
  }
}

/** The broad drowned flight along one wall of the rise, with the lit balustrade rising behind it. */
function bank(ctx: BuildContext, draw: Draw, glow: Glow, side: -1 | 1): void {
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const step = rich ? 0.95 : draw.lite === 2 ? 2.8 : 1.9;
  const OUT = -0.74;
  for (let s = RISE.s0 + 2; s < RISE.s1 - 2; s += step) {
    if (!dressable(ctx, s + step / 2, side, true) || wallBlocked(ctx, s + step / 2, side)) continue;
    const e = edgeAt(ctx.spline, s + step / 2, side, OUT, ep());
    const y = Math.floor((e.water + 1.02) / 0.34) * 0.34;
    const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
    const nx = -side * Math.cos(e.yaw); const nz = side * Math.sin(e.yaw);
    draw.top(L.shutter, 'silver', e.x, y, e.z, 1.04, step + 0.04, e.yaw);
    draw.panel(L.plain, 'steel', e.x + nx * 0.52, y - 1.5, e.z + nz * 0.52, nx, nz, step + 0.04, 1.5);
    const hx = e.x - tx * (step / 2); const hz = e.z - tz * (step / 2);
    draw.panel(L.plain, 'steel', hx, y - 0.4, hz, -tx, -tz, 1.04, 0.4);
    // the step's outline: along its front edge and along the top of its flank
    leanAt(glow(PAL.amber, 1.7, hx, hz), hx, y + 0.005, hz, 1.04, 0.07, 0.09, e.yaw);
    leanAt(glow(PAL.amber, 1.35, e.x, e.z), e.x + nx * 0.53, y - 0.01, e.z + nz * 0.53, 0.04, 0.055, step * 0.92, e.yaw);
  }
  for (let s = RISE.s0 + 2, k = 0; s < RISE.s1 - 8; s += 6, k++) {
    if (!open(ctx, s, s + 6, side)) continue;
    const slant = (dy: number, out: number): [P3, P3] => [P(ctx, s + 0.08, side, out, dy), P(ctx, s + 5.92, side, out, dy)];
    const [g0, g1] = slant(1.55, -0.24);
    const gx = g1[0] - g0[0]; const gz = g1[2] - g0[2]; const gr = Math.hypot(gx, gz);
    leanAt(glow(side < 0 ? '#9fd4ff' : '#ffc59a', 0.62, g0[0], g0[2]), (g0[0] + g1[0]) / 2, (g0[1] + g1[1]) / 2, (g0[2] + g1[2]) / 2, 0.06, 0.82, Math.hypot(gr, g1[1] - g0[1]), Math.atan2(-gx, -gz), Math.atan2(g1[1] - g0[1], gr));
    const [r0, r1] = slant(2.08, -0.3);
    draw.beam(L.plain, 'black', r0[0], r0[1], r0[2], r1[0], r1[1], r1[2], 0.24, 0.2);
    draw.box(L.plain, 'steel', r0[0], r0[1] - 0.58, r0[2], 0.16, 1.2, 0.16);
    if (k % 3 === 1) { const p = P(ctx, s, side, -0.34, 2.35); ball(glow(PAL.ice, 2.2, p[0], p[2]), draw.lite, p[0], p[1], p[2], 0.15, 0.15, 0.15, 6, 3); }
  }
}

/** The big escalator running down into the flood on the concourse's right wall, warmly lit, with its upper landing. */
function hallEscalator(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { s0, s1 } = HALL_ESCALATOR;
  if (!dressable(ctx, s0 - 5, 1, true) || !dressable(ctx, s1, 1, true)) return;
  const a = P(ctx, s0, 1, -0.68, 9.8); const b = P(ctx, s1, 1, -0.68, -1.3);
  flight(draw, glow, { a, b, side: 1, width: 1.2, glass: '#ffc27a', glassI: 1.15, tread: 0.7 });
  // a warm strip under the truss, along the water
  const dx = b[0] - a[0]; const dz = b[2] - a[2]; const run = Math.hypot(dx, dz);
  leanAt(glow('#ffb45a', 1.7, a[0], a[2]), (a[0] + b[0]) / 2 - 0.0, (a[1] + b[1]) / 2 - 1.04, (a[2] + b[2]) / 2, 0.9, 0.06, Math.hypot(run, b[1] - a[1]) * 0.92, Math.atan2(-dx, -dz), Math.atan2(b[1] - a[1], run));
  const top = P(ctx, s0 - 5, 1, -0.68, 0);
  const y = a[1];
  draw.beam(L.deck, 'concrete', top[0], y - 0.2, top[2], a[0], y - 0.2, a[2], 1.22, 0.48);
  const l0 = P(ctx, s0 - 5, 1, -1.22, 0); const l1 = P(ctx, s0, 1, -1.22, 0);
  railing(draw, [[l0[0], y, l0[2]], [l1[0], y, l1[2]]], 1.05, 'yellow', 0.09);
  const e = edgeAt(ctx.spline, s0 - 2.5, 1, -0.34, ep());
  const nx = -Math.cos(e.yaw); const nz = Math.sin(e.yaw);
  draw.panel(L.shopfront, 'cream', e.x, y + 0.1, e.z, nx, nz, 4.4, 2.3, 0.3, 0, 1);
  draw.panel(L.signs, 'neonGreen', e.x + nx * 0.1, y + 2.55, e.z + nz * 0.1, nx, nz, 4.8, 1.2, 1, 3, 1 / 1.2);
  for (const [s, dy] of [[s0 + 3, 8], [s0 + 15, 4.6]] as const) {
    const p = P(ctx, s, 1, -4, dy);
    ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: '#ffbe76', intensity: 520, distance: 26 });
  }
  lantern(glow, draw, ...P(ctx, s1 + 1, 1, -1.0, 2.4), PAL.green, 0.3);
}

/** The station exit at the head of the climb: a tiled arch from wall to wall with its sign board and lamps. */
function exitArch(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const s = EXIT_ARCH_S;
  const q = sampleMain(ctx.spline, s);
  const hw = q.halfWidth;
  const h = Math.hypot(q.tx, q.tz) || 1;
  const tx = q.tx / h; const tz = q.tz / h;
  const yaw = Math.atan2(-q.tx, -q.tz);
  const SPRING = 7.2; const CROWN = 13.6; const THICK = 1.9; const DEPTH = 2.4;
  const span = hw + 0.5;
  const at = (u: number, y: number, ds: number): P3 => [q.cx + q.rx * u + tx * ds, q.cy + y, q.cz + q.rz * u + tz * ds];
  const N = draw.lite ? 14 : 22;
  const curve = (i: number, outer: boolean): [number, number] => {
    const a = Math.PI * (1 - i / N);
    const x = Math.cos(a) * (span + (outer ? THICK * 0.9 : 0));
    return [x, SPRING + Math.sin(a) * (CROWN - SPRING + (outer ? THICK : 0))];
  };
  for (let i = 0; i < N; i++) {
    const [u0, y0] = curve(i, false); const [u1, y1] = curve(i + 1, false);
    const [v0, z0] = curve(i, true); const [v1, z1] = curve(i + 1, true);
    for (const [ds, n] of [[-DEPTH / 2, -1], [DEPTH / 2, 1]] as const) {
      draw.quad(L.stationTile, i % 2 ? 'teal' : 'cream', at(u0, y0, ds), at(u1, y1, ds), at(v0, z0, ds), at(v1, z1, ds), [tx * n, 0, tz * n], [u0, 0, u1, THICK]);
    }
    const mx = (u0 + u1) / 2 / span;
    draw.quad(L.shutter, 'concreteWarm', at(u0, y0, -DEPTH / 2), at(u1, y1, -DEPTH / 2), at(u0, y0, DEPTH / 2), at(u1, y1, DEPTH / 2), [q.rx * -mx, -1, q.rz * -mx], [u0, 0, u1, DEPTH]);
    draw.quad(L.roof, 'wet', at(v0, z0, -DEPTH / 2), at(v1, z1, -DEPTH / 2), at(v0, z0, DEPTH / 2), at(v1, z1, DEPTH / 2), [q.rx * mx, 1, q.rz * mx], [v0, 0, v1, DEPTH]);
    // the lit lines of the arch, on both faces: the shape of the way out reads from the foot of the climb
    for (const ds of [-DEPTH / 2 - 0.08, DEPTH / 2 + 0.08]) {
      for (const [p0, p1, color] of [[at(u0, y0 + 0.18, ds), at(u1, y1 + 0.18, ds), PAL.cyan], [at(v0, z0 - 0.12, ds), at(v1, z1 - 0.12, ds), PAL.amber]] as const) {
        const ex = p1[0] - p0[0]; const ey = p1[1] - p0[1]; const ez = p1[2] - p0[2]; const er = Math.hypot(ex, ez);
        leanAt(glow(color, 2.2, p0[0], p0[2]), (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2, 0.14, 0.14, Math.hypot(er, ey) * 0.9, Math.atan2(-ex, -ez), Math.atan2(ey, er));
      }
    }
    if (i % 3 === 1) { const p = at(u0, y0 - 0.2, 0); ball(glow(PAL.sodium, 2.8, p[0], p[2]), draw.lite, p[0], p[1], p[2], 0.3, 0.2, 0.3, 6, 3); }
  }
  // the piers on the walls
  for (const side of [-1, 1] as const) {
    if (wallBlocked(ctx, s, side)) continue;
    const e = edgeAt(ctx.spline, s, side, -0.55, ep());
    const top = q.cy + SPRING + 1.3;
    draw.box(L.stationTile, 'cream', e.x, (e.water - 1.5 + top) / 2, e.z, 1.25, top - e.water + 1.5, DEPTH + 0.5, e.yaw);
    draw.box(L.hazard, 'concrete', e.x, e.water + 0.55, e.z, 1.34, 0.9, DEPTH + 0.6, e.yaw);
    draw.box(L.plain, 'concreteWarm', e.x, top + 0.2, e.z, 1.4, 0.42, DEPTH + 0.8, e.yaw);
    const f = edgeAt(ctx.spline, s - DEPTH / 2 - 0.34, side, -1.0, ep());
    leanAt(glow(side < 0 ? PAL.cyan : PAL.pink, 2.3, f.x, f.z), f.x, e.water + 3.6, f.z, 0.22, 4.2, 0.1, e.yaw);
    const p = edgeAt(ctx.spline, s - 4, side, -4.5, ep());
    ctx.lights.add({ x: p.x, y: p.water + 7, z: p.z, color: side < 0 ? '#9fe0ff' : '#ffc9a0', intensity: 520, distance: 30 });
  }
  // the station's name over the keystone, facing the climb (and the way back down)
  for (const dir of [-1, 1] as const) {
    const c = at(0, CROWN + THICK * 0.62, dir * (DEPTH / 2 + 0.16));
    draw.box(L.plain, 'black', c[0] - tx * dir * 0.08, c[1], c[2] - tz * dir * 0.08, 11.6, 2.5, 0.14, yaw);
    draw.panel(L.signs, dir < 0 ? 'neonGreen' : 'neonAmber', c[0], c[1] - 1.1, c[2], tx * dir, tz * dir, 11, 2.2, dir < 0 ? 0 : 2, 3, 1 / 2.2);
    for (const u of [-5.9, 5.9]) { const d = at(u, CROWN + THICK * 0.62, dir * (DEPTH / 2 + 0.14)); leanAt(glow(PAL.green, 2.4, d[0], d[2]), d[0], d[1], d[2], 0.14, 2.6, 0.14, yaw); }
    const top = at(0, CROWN + THICK * 0.62 + 1.38, dir * (DEPTH / 2 + 0.14));
    leanAt(glow(PAL.green, 2.4, top[0], top[2]), top[0], top[1], top[2], 11.9, 0.14, 0.14, yaw);
  }
}

/** The drowned treads at both margins of the climb: rows of lit step edges riding the water, ghosting in and out of it. */
function marginTreads(ctx: BuildContext): void {
  const SPACING = ctx.q.quality === 'low' ? 3.6 : 1.9;
  const WIDE = 2.5;
  const spots: Array<{ s: number; u: number; yaw: number; x: number; y: number; z: number; w: number }> = [];
  for (let s = RISE.s0 + 4, k = 0; s < RISE.s1 - 3; s += SPACING, k++) {
    for (const side of [-1, 1] as const) {
      if (!dressable(ctx, s, side, true) || wallBlocked(ctx, s, side)) continue;
      const w = WIDE - (k % 3 === 1 ? 0.7 : 0);
      const e = edgeAt(ctx.spline, s, side, -1.28 - w / 2, ep());
      spots.push({ s, u: side * (e.hw - 1.28 - w / 2), yaw: e.yaw, x: e.x, y: e.water, z: e.z, w });
    }
  }
  if (spots.length === 0) return;
  const float = new FloatSet(ctx, spots.length);
  spots.forEach((p, i) => float.set(i, { branch: 0, s: p.s, u: p.u }, p.x, p.y, p.z));
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = ctx.materials.emissive('#ffb43c', 1.45);
  const mesh = new THREE.InstancedMesh(geometry, material, spots.length);
  mesh.name = 'kowloon:escalator:treads';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData['noMerge'] = true;
  mesh.userData['nonSolid'] = true;
  const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const pos = new THREE.Vector3(); const size = new THREE.Vector3(); const up = new THREE.Vector3(0, 1, 0);
  const place = (time: number): void => {
    for (let i = 0; i < spots.length; i++) {
      const p = spots[i]!;
      q.setFromAxisAngle(up, p.yaw);
      pos.set(p.x, p.y + float.clamped(i, time) + 0.1, p.z);
      size.set(p.w, 0.16, 0.15);
      mesh.setMatrixAt(i, m.compose(pos, q, size));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  place(0);
  mesh.computeBoundingSphere();
  ctx.root.add(mesh);
  const sphere = mesh.boundingSphere!;
  const part: DynamicPart = {
    update(_dt, time) { place(time); },
    dispose() { geometry.dispose(); mesh.dispose(); },
    bounds: { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius + 3, cullDist: 340, objects: [mesh] },
  };
  ctx.addDynamic(part);
}

export const buildKowloonEscalators: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  hallEscalator(ctx, draw, glow);
  for (const side of [-1, 1] as const) bank(ctx, draw, glow, side);
  FLIGHTS.forEach(([s, side], k) => steepEscalator(ctx, draw, glow, s, side, k));
  exitArch(ctx, draw, glow);
  marginTreads(ctx);
};
