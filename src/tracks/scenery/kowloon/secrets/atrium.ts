/**
 * ROUTE 1, THE ATRIUM SKYLIGHT (secret id 'atrium-skylight', hiding 'jump', entry 'jump'): the course's signature hidden route.
 * A tipped off-ramp on the highway's right bank (main s 764) throws a boat onto a roof deck 9 m up, the deck ends in a pane of
 * glass that shatters (the masonry item on the route), under it is a flooded shopping mall with a neon dragon coiled over its
 * pool, and the front foyer doors (two barricade leaves) let the boat out onto the Metro Torrent.
 *
 * THE CLUE (named `kowloon-clue-skylight:*`, readable from the highway 150 m before the ramp): the MALL'S OWN BUILDING beside the
 * roof deck, on the side that faces the highway: three storeys of lit fronts, a parapet, its sign and emblem, and on top a big
 * pitched glass roof 22 m long lit cyan from inside, with a tall cyan beacon mast ringed with light at its far end. A row of lamp
 * posts along the highway's right wall runs up to the ramp and on over the roof of the low arcade there (../facade
 * SKYLIGHT_COURT) toward it. A lit atrium roof standing by the deck says "there is a room under this deck".
 *
 * THE DECK OVER THE HIGHWAY is dressed from below: girders, cross beams, pipes, a lit fascia and lamps, hung from brackets on the
 * highway's wall.
 *
 * THE MALL: three storeys of shop fronts and railed galleries on both banks, roof trusses with glazing bars overhead, dead
 * escalators, goods adrift, the DRAGON (one long scaled body coiling over the pool, a modelled head with jaws, horns, mane and
 * whiskers, four clawed legs, hung on cables from the trusses: it hangs at least DRAGON_MIN_H_M over the pool's water, so a boat's
 * flight never meets it), and a lit foyer frame at the door leaves. Nothing flashes: the dragon is still, the signs are steady.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../../core/types';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { xf, type GeoBuilder } from '../../kit/GeoBuilder';
import { ATRIUM_RAMP_S } from '../../../layouts/kowloon/routes';
import { leanAt, L, staticDraw, type Draw, type LayerId, type PaintName } from '../city/draw';
import { frame, loft, truss, type Section } from '../city/models';
import { FLOOR, PAL } from './patterns';
import {
  PropBuilder, TAU, bar, clamp, dirOf, edgeFrame, findRoute, frameAt, leavesMainAt, mainIndexOf, offset, post, rightOf, slab, towardMain, wallAt, wallNormal,
} from './kit';
import { routeFaces } from './walls';

export const SKYLIGHT_LENGTH_M = 22;
export const SKYLIGHT_SPAN_M = 13;
export const SKYLIGHT_RIDGE_M = 6;
export const SKYLIGHT_MAST_M = 30;
/** The dragon: body stations, how high over the pool it hangs at the lowest, and its length. */
export const DRAGON_SEGMENTS = 40;
export const DRAGON_MIN_H_M = 18;
export const DRAGON_LENGTH_M = 96;
/** Where the dragon's head hangs, m past the pool's ring distance less 20, how far its coils reach down the mall, and its roof. */
export const DRAGON_HEAD_AHEAD_M = -5;
export const DRAGON_REACH_M = 66;
export const DRAGON_ROOF_M = 31.5;
/** The mall's lit shop signs: one per wall per FRONTAGE_SPACING_M (the registered `frontage` pattern), each this long. */
export const FRONTAGE_SPACING_M = 56;
export const FRONTAGE_LENGTH_M = 14;

interface MarqueeSite { x: number; y: number; z: number; fx: number; fz: number; rx: number; rz: number; half: number; rise: number; yaw: number }

/**
 * The marquee over the foyer doors: a dark backing under a heavy arch sprung from the two pier heads, a fan of coloured glass in
 * eight leaves between steel glazing bars, a row of lamps round the arch, the mall's emblem at the hub, and the pier heads and
 * raking brackets that carry it all. Both faces are finished: it is seen from the mall and from the Metro Torrent.
 */
function marquee(ctx: BuildContext, draw: Draw, m: MarqueeSite, rich: boolean): void {
  const { kit } = ctx;
  /** A point of the marquee: a round the arch (0 right end, PI left end), k of the way out from the hub, `off` toward the mall. */
  const at = (a: number, k: number, off = 0): [number, number, number] => [
    m.x + m.rx * Math.cos(a) * m.half * k - m.fx * off, m.y + Math.sin(a) * m.rise * k, m.z + m.rz * Math.cos(a) * m.half * k - m.fz * off,
  ];
  const beam = (paint: PaintName, a: [number, number, number], b: [number, number, number], w: number, h = w): void => draw.beam(L.plain, paint, a[0], a[1], a[2], b[0], b[1], b[2], w, h);
  const LEAVES = 8;
  const cut = rich ? 2 : 1;
  const colours = ['#ff2d95', '#ffb23a'] as const;
  const glass = colours.map((c) => kit.emissive(c, 0.85, m.x, m.z));
  const heart = kit.emissive('#37d9e8', 0.9, m.x, m.z);
  for (const e of [1, -1] as const) {
    const face: [number, number, number] = [-m.fx * e, 0, -m.fz * e];
    for (let i = 0; i < LEAVES; i++) {
      const a0 = (i / LEAVES) * Math.PI; const a1 = ((i + 1) / LEAVES) * Math.PI;
      for (let j = 0; j < cut; j++) {
        const b0 = a0 + ((a1 - a0) * j) / cut; const b1 = a0 + ((a1 - a0) * (j + 1)) / cut;
        draw.quad(L.stationTile, 'navy', at(b0, 0.12, e * 0.12), at(b1, 0.12, e * 0.12), at(b0, 0.98, e * 0.12), at(b1, 0.98, e * 0.12), face, [b0 * 6, 0, b1 * 6, 5]);
      }
      // a leaf of coloured glass: an inner field and, outside a dark band, the outer light
      for (const [g, k0, k1] of [[heart, 0.2, 0.34], [glass[i % 2]!, 0.42, 0.86]] as const) {
        const cols = cut + 1;
        const pts: number[] = [];
        for (const k of [k0, k1]) for (let j = 0; j < cols; j++) pts.push(...at(a0 + 0.045 + ((a1 - a0 - 0.09) * j) / (cols - 1), k, e * 0.19));
        // the grid's own front runs away from the mall: turned for the mall's face
        g.grid(2, cols, pts, { flip: e > 0 });
      }
    }
    // the glazing bars between the leaves and the ring that divides them
    for (let i = 0; i <= LEAVES; i++) beam('silver', at((i / LEAVES) * Math.PI, 0.12, e * 0.27), at((i / LEAVES) * Math.PI, 0.94, e * 0.27), 0.16);
    for (let i = 0; i < LEAVES * 2; i++) beam('silver', at((i / (LEAVES * 2)) * Math.PI, 0.38, e * 0.27), at(((i + 1) / (LEAVES * 2)) * Math.PI, 0.38, e * 0.27), 0.14);
  }
  // the arch itself, the hub's half drum and the sill beam
  const turns = rich ? 16 : 10;
  for (let i = 0; i < turns; i++) {
    const a = (i / turns) * Math.PI; const b = ((i + 1) / turns) * Math.PI;
    beam('craneYellow', at(a, 1.02), at(b, 1.02), 0.9, 0.55);
    beam('busRed', at(a, 1.13), at(b, 1.13), 0.7, 0.34);
    beam('craneYellow', at(a, 0.13), at(b, 0.13), 0.7, 0.34);
  }
  beam('concreteWarm', at(Math.PI, 1.08), at(0, 1.08), 1.0, 0.4);
  // steady lamps round the arch, in both faces
  const bulbs = kit.emissive('#fff0c8', FLOOR.railIntensity, m.x, m.z);
  const count = rich ? 17 : 9;
  for (let i = 0; i < count; i++) for (const e of [1, -1]) {
    const p = at(((i + 0.5) / count) * Math.PI, 1.02, e * 0.5);
    bulbs.boxAt(p[0], p[1], p[2], 0.28, 0.28, 0.28, m.yaw, 0, Math.PI / 4);
  }
  // the emblem at the hub: a gold ring holding its three balls
  const emblem = kit.emissive(PAL.gold, FLOOR.railIntensity, m.x, m.z);
  for (const e of [1, -1]) for (const [du, dh] of [[0, 0.46], [-0.4, 0.14], [0.4, 0.14]] as const) {
    emblem.sphereAt(m.x + m.rx * du - m.fx * e * 0.36, m.y + dh + 0.06, m.z + m.rz * du - m.fz * e * 0.36, 0.19, 0.19, 0.19, 7, 4);
  }
  // what carries it: a head on each pier with its cap and finial, and a raking strut from the head into the arch
  for (const side of [1, -1] as const) {
    const a = side > 0 ? 0 : Math.PI;
    const foot = at(a, 1.07);
    draw.box(L.stationTile, 'cream', foot[0], m.y - 0.3, foot[2], 1.5, 2.2, 1.5, m.yaw);
    draw.box(L.plain, 'concreteWarm', foot[0], m.y + 0.95, foot[2], 1.9, 0.34, 1.9, m.yaw);
    draw.box(L.plain, 'steel', foot[0], m.y + 1.7, foot[2], 0.34, 1.2, 0.34, m.yaw);
    kit.emissive(PAL.pink, FLOOR.lampIntensity, foot[0], foot[2]).sphereAt(foot[0], m.y + 2.6, foot[2], 0.42, 0.42, 0.42, 8, 5);
    beam('steel', [foot[0], m.y + 0.9, foot[2]], at(side > 0 ? 0.62 : Math.PI - 0.62, 1.1), 0.42);
  }
}

export const buildAtrium: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'atrium-skylight');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
  const items = ctx.layout;
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  const glass = items.destructibles.find((d) => d.branch === r.branch && d.kind === 'masonry');
  const ring = items.rings.find((g) => g.branch === r.branch);
  const leaves = items.destructibles.filter((d) => d.branch === r.branch && d.kind === 'barricade');
  const lipS = glass ? glass.s + 5 : r.length * 0.3;
  const poolS = ring ? ring.s - 20 : r.length * 0.55;
  const foyerS = leaves.length > 0 ? Math.min(...leaves.map((l) => l.s)) : r.length * 0.88;

  // ───────────── THE CLUE: skylight on the deck, beacon mast, lamp posts along the highway ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-skylight');
    const half = SKYLIGHT_SPAN_M / 2;
    const L2 = SKYLIGHT_LENGTH_M / 2;
    // on the deck's side that faces the highway, at the first place where the whole skylight stands clear of the main
    // loop's footprint (in plan: nothing of it may hang over the highway's water)
    const at = (s: number): { side: -1 | 1; c: ReturnType<typeof frameAt> } => {
      const side = towardMain(ctx, r, s);
      return { side, c: frameAt(ctx, r.branch, s, side * (frameAt(ctx, r.branch, s).halfWidth + half + 2.5), 3.4) };
    };
    const clearAt = (s: number): boolean => {
      const { c } = at(s);
      for (const du of [-half, 0, half]) for (const ds of [-L2, 0, L2]) {
        const p = offset(c, du, ds);
        if (main.inside(p.x, c.y, p.z, 3, 80)) return false;
      }
      return true;
    };
    let s0 = clamp(leavesMainAt(ctx, r, 4) + L2 + 2, 20, Math.max(20, lipS - SKYLIGHT_LENGTH_M));
    for (let k = 0; k < 24 && !clearAt(s0) && s0 < lipS - SKYLIGHT_LENGTH_M; k++) s0 += 4;
    const c = at(s0).c;
    const d = dirOf(c);
    const rt = rightOf(d);
    const hs = at(s0).side; // the face of the building that looks at the highway
    const eaves = c.y + 0.6;
    const foot = c.y - 18;
    const W2 = half + 0.4; const D2 = L2 + 0.4;
    /** A point of the building: du across (toward the route's right), ds along it. */
    const P = (du: number, ds: number, y: number): [number, number, number] => { const o = offset(c, du, ds); return [o.x, y, o.z]; };
    const body = clue.textured('house');
    // the walls: shop fronts at the water, a glazed gallery floor, an upper storey of windows, each under its own slab
    const storeys: ReadonlyArray<readonly [number, number, LayerId, PaintName]> = [
      [foot, c.y - 11.2, L.shopfront, 'white'], [c.y - 11.2, c.y - 5.4, L.curtain, 'slate'], [c.y - 5.4, eaves, L.shophouse, 'cream'],
    ];
    const walls: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
      // [du0, ds0, du1, ds1, normal du, normal ds]
      [W2, D2, W2, -D2, 1, 0], [-W2, -D2, -W2, D2, -1, 0], [-W2, D2, W2, D2, 0, 1], [W2, -D2, -W2, -D2, 0, -1],
    ];
    for (const [u0, v0, u1, v1, nu, nv] of walls) {
      const n: [number, number, number] = [rt.x * nu + d.x * nv, 0, rt.z * nu + d.z * nv];
      const len = Math.hypot(u1 - u0, v1 - v0);
      for (const [y0, y1, layer, paint] of storeys) {
        body.quad(layer, paint, P(u0, v0, y0), P(u1, v1, y0), P(u0, v0, y1), P(u1, v1, y1), n, [layer === L.shopfront ? 0 : 2.4, 0, (layer === L.shopfront ? 0 : 2.4) + len, y1 - y0]);
        const mx = (u0 + u1) / 2 + nu * 0.2; const mv = (v0 + v1) / 2 + nv * 0.2;
        const m = P(mx, mv, y1);
        body.box(L.plain, 'concreteWarm', m[0], m[1], m[2], nu ? 0.5 : len + 0.5, 0.45, nu ? len + 0.5 : 0.5, c.yaw);
      }
      // the parapet round the roof
      const pm = P((u0 + u1) / 2, (v0 + v1) / 2, eaves + 0.55);
      body.box(L.plain, 'concrete', pm[0], pm[1], pm[2], nu ? 0.45 : len, 1.1, nu ? len : 0.45, c.yaw);
    }
    const roofAt = P(0, 0, eaves - 0.05);
    body.box(L.roof, 'wet', roofAt[0], roofAt[1], roofAt[2], W2 * 2, 0.2, D2 * 2, c.yaw);
    const sill = clue.lit('sill', PAL.pink, FLOOR.lampIntensity - 0.4);
    for (const du of [-W2, W2]) for (const dv of [-D2, D2]) {
      const q = P(du, dv, (foot + eaves + 1.4) / 2);
      body.box(L.stationTile, 'rose', q[0], q[1], q[2], 1.0, eaves + 1.4 - foot, 1.0, c.yaw);
      sill.boxAt(q[0], eaves + 1.65, q[2], 0.5, 0.5, 0.5, c.yaw);
    }
    // the mall's own sign across the highway face: a framed board under the parapet, and its emblem standing over it
    const sn: [number, number] = [rt.x * hs, rt.z * hs];
    const board = P(hs * (W2 + 0.32), 0, eaves - 0.1);
    body.box(L.plain, 'black', board[0], board[1], board[2], 0.3, 3.6, 16.6, c.yaw);
    const face = P(hs * (W2 + 0.52), 0, eaves - 1.55);
    body.panel(L.signs, 'neonAmber', face[0], face[1], face[2], sn[0], sn[1], 15, 2.9, 4, 6, 1 / 2.9);
    for (const y of [eaves - 2.05, eaves + 1.85]) { const q = P(hs * (W2 + 0.55), 0, y); sill.boxAt(q[0], q[1], q[2], 0.12, 0.14, 16.4, c.yaw); }
    const emblem = clue.lit('lamp', PAL.gold, FLOOR.lampIntensity);
    {
      const q = P(hs * (W2 + 0.1), 0, eaves + 4.1);
      const ring2 = new THREE.TorusGeometry(1.7, 0.22, 6, 28);
      ring2.rotateY(Math.PI / 2);
      emblem.add(ring2, xf(q[0], q[1], q[2], 1, 1, 1, c.yaw));
      ring2.dispose();
      for (const [dv, dy] of [[0, 0.65], [-0.62, -0.42], [0.62, -0.42]] as const) {
        const o = P(hs * (W2 + 0.14), dv, eaves + 4.1 + dy);
        emblem.sphereAt(o[0], o[1], o[2], 0.34, 0.34, 0.34, 8, 5);
      }
      const post0 = P(hs * (W2 + 0.1), 0, eaves + 2.1);
      body.box(L.plain, 'steel', post0[0], post0[1], post0[2], 0.4, 0.8, 0.4, c.yaw);
    }
    for (const dv of [-D2 - 0.2, D2 + 0.2]) {
      const q = P(hs * (W2 + 0.9), dv, c.y - 6.5);
      body.box(L.plain, 'black', q[0], q[1], q[2], 1.9, 8.6, 0.34, c.yaw);
      for (const e of [-1, 1]) body.panel(L.signs, 'neonPink', q[0] + d.x * 0.19 * e, q[1] - 4.0, q[2] + d.z * 0.19 * e, d.x * e, d.z * e, 1.6, 8, 9, 1, 1 / 1.6);
    }
    // the pitched glass roof, lit from inside: panes of different brightness in a grid of dark glazing bars
    const G2 = half - 0.8;
    const dim = clue.lit('glass', '#3f8fc4', 0.95);
    const bright = clue.lit('glasslit', '#86d6ff', 1.45);
    const bars = clue.solid('bars', 'paintedSteel');
    const lines = clue.lit('mullions', PAL.amber, FLOOR.lampIntensity - 0.5);
    const base = eaves + 0.55; const rise = SKYLIGHT_RIDGE_M - 0.3;
    const slopeW = Math.hypot(G2, rise);
    const tilt = Math.atan2(rise, G2);
    const bays = 8; const rows = 3;
    const bay = (D2 * 2 - 1.6) / bays;
    for (const sgn of [-1, 1] as const) {
      for (let i = 0; i < bays; i++) for (let j = 0; j < rows; j++) {
        const f = (j + 0.5) / rows;
        const dv = -D2 + 0.8 + (i + 0.5) * bay;
        const q = P(sgn * G2 * (1 - f), dv, base + rise * f);
        const glow = (i * 5 + j * 3 + (sgn > 0 ? 1 : 0)) % 7 < 2 ? bright : dim;
        glow.box(xf(q[0], q[1], q[2], slopeW / rows - 0.34, 0.12, bay - 0.34, c.yaw, 0, -sgn * tilt));
      }
      for (let i = 0; i <= bays; i++) {
        const dv = -D2 + 0.8 + i * bay;
        const lo = P(sgn * G2, dv, base + 0.1); const hi = P(0, dv, base + rise + 0.1);
        bar(bars, lo[0], lo[1], lo[2], hi[0], hi[1], hi[2], 0.26, 0.3);
      }
      for (let j = 0; j < rows; j++) {
        const f = j / rows;
        const a0 = P(sgn * G2 * (1 - f), -D2 + 0.8, base + rise * f + 0.12); const a1 = P(sgn * G2 * (1 - f), D2 - 0.8, base + rise * f + 0.12);
        bar(j === 0 ? lines : bars, a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0.2, 0.2);
      }
    }
    const r0 = P(0, -D2 + 0.6, base + rise + 0.25); const r1 = P(0, D2 - 0.6, base + rise + 0.25);
    bar(lines, r0[0], r0[1], r0[2], r1[0], r1[1], r1[2], 0.34, 0.3);
    for (const e of [-1, 1] as const) {
      // the glazed gables, in upright lights under the pitch
      const cols = 8;
      for (let i = 0; i < cols; i++) {
        const du = ((i + 0.5) / cols - 0.5) * G2 * 2;
        const h = rise * (1 - (Math.abs(du) + G2 / cols) / G2) + 0.35;
        const q = P(du, e * (D2 - 0.8), base + h / 2);
        (i === 2 || i === 5 ? bright : dim).boxAt(q[0], q[1], q[2], (G2 * 2) / cols - 0.5, h, 0.1, c.yaw);
        // the mullion beside every light, run up to the rafters
        const edge = du + G2 / cols;
        if (i < cols - 1) { const top = rise * (1 - Math.abs(edge) / G2) + 0.2; const m = P(edge, e * (D2 - 0.72), base + top / 2); bars.boxAt(m[0], m[1], m[2], 0.22, top, 0.2, c.yaw); }
      }
      // two transoms across the gable and the sill beam under it
      for (const f of [0, 0.34, 0.66]) {
        const y = base + 0.12 + rise * f;
        const a0 = P(-G2 * (1 - f), e * (D2 - 0.7), y); const a1 = P(G2 * (1 - f), e * (D2 - 0.7), y);
        bar(bars, a0[0], a0[1], a0[2], a1[0], a1[1], a1[2], 0.2, 0.18);
      }
      for (const sgn of [-1, 1] as const) {
        const lo = P(sgn * G2, e * (D2 - 0.72), base); const hi = P(0, e * (D2 - 0.72), base + rise + 0.2);
        bar(bars, lo[0], lo[1], lo[2], hi[0], hi[1], hi[2], 0.36, 0.34);
      }
      const k = P(hs * (G2 + 0.9), e * (D2 - 2.4), eaves + 0.7);
      body.box(L.corrugated, 'grey', k[0], k[1], k[2], 1.2, 1.3, 2.6, c.yaw);
    }
    const legs = clue.solid('legs', 'paintedSteel');
    // the beacon mast at the far end: tall, ringed with light
    const far = offset(c, 0, L2 + 2);
    post(legs, far.x, c.y - 14, far.z, 0.34, SKYLIGHT_MAST_M + 14, 6);
    const beacon = clue.lit('beacon', PAL.cyan, FLOOR.lampIntensity + 0.6);
    beacon.sphereAt(far.x, c.y + SKYLIGHT_MAST_M + 1.2, far.z, 1.7, 1.7, 1.7, 12, 8);
    for (const [h, rad] of [[SKYLIGHT_MAST_M - 3, 2.6], [SKYLIGHT_MAST_M - 7, 2.0], [SKYLIGHT_MAST_M - 11, 1.5]] as const) {
      const geo = new THREE.TorusGeometry(rad, 0.2, 5, 18);
      geo.rotateX(Math.PI / 2);
      beacon.add(geo, xf(far.x, c.y + h, far.z));
      geo.dispose();
    }
    ctx.lights.add({ x: c.x, y: c.y + SKYLIGHT_RIDGE_M + 4, z: c.z, color: '#9fe8ff', intensity: 900, distance: 62 });

    // lamp posts along the highway's right wall running up to the ramp and the deck: 3 m posts with cyan heads
    const heads = clue.lit('posts', PAL.cyan, FLOOR.lampIntensity);
    const stems = clue.solid('stems', 'paintedSteel');
    for (let s = ATRIUM_RAMP_S - 60; s <= ATRIUM_RAMP_S + 24; s += 12) {
      const f = frameAt(ctx, 0, s, frameAt(ctx, 0, s).halfWidth + 0.4, 0);
      post(stems, f.x, f.y - 0.4, f.z, 0.08, 3.4, 5);
      heads.boxAt(f.x, f.y + 3.2, f.z, 0.45, 0.45, 0.45, f.yaw);
    }
    // and on along the roof of the low arcade, a row of lamps that leads the eye from the ramp to the lit building
    for (let s = 856; s <= 892; s += 9) {
      const g = frameAt(ctx, 0, s, frameAt(ctx, 0, s).halfWidth + 1.4, 6.6);
      post(stems, g.x, g.y - 0.6, g.z, 0.07, 2.0, 5);
      heads.boxAt(g.x, g.y + 1.6, g.z, 0.4, 0.4, 0.4, g.yaw);
    }
    clue.commit({ cullDist: 560, pad: 4 });
  }

  // ───────────── THE DECK OVER THE HIGHWAY, seen from below ─────────────
  {
    const mainHw = (s: number): number => frameAt(ctx, 0, s).halfWidth;
    let prev: { l: THREE.Vector3; r: THREE.Vector3; over: boolean; water: number } | null = null;
    for (let s = 0; s <= 72; s += 6) {
      const f = frameAt(ctx, r.branch, s);
      const depth = ctx.spline.sampleAt(r.branch, s, 0, createTrackSample()).depth;
      // a bridge deck's depth: the water is a trough on it, not a block as deep as the route's physics
      const under = f.y - Math.min(depth + 0.45, 1.75);
      // as wide as the water itself is drawn (its ribbon reaches a few metres past the channel's walls)
      const half = f.halfWidth + 3.9;
      const l = frameAt(ctx, r.branch, s, -half); const rr = frameAt(ctx, r.branch, s, half);
      const over = main.inside(l.x, l.y, l.z, 0, 80) || main.inside(rr.x, rr.y, rr.z, 0, 80) || main.inside(f.x, f.y, f.z, 0, 80);
      const cur = { l: new THREE.Vector3(l.x, under, l.z), r: new THREE.Vector3(rr.x, under, rr.z), over, water: f.y };
      if (over) {
        if (!prev || !prev.over) {
          // the end of the trough: a deep girder closed up to just under the water, a hazard band along its foot and lamps
          draw.beam(L.corrugated, 'steel', cur.l.x, (under + f.y) / 2 - 0.05, cur.l.z, cur.r.x, (under + f.y) / 2 - 0.05, cur.r.z, 0.5, f.y - under - 0.16);
          draw.beam(L.hazard, 'concrete', cur.l.x, under - 0.12, cur.l.z, cur.r.x, under - 0.12, cur.r.z, 0.66, 0.34);
          for (let k = 0.08; k < 0.95; k += 0.12) {
            const x = cur.l.x + (cur.r.x - cur.l.x) * k; const z = cur.l.z + (cur.r.z - cur.l.z) * k;
            draw.box(L.plain, 'concreteWarm', x, (under + f.y) / 2 - 0.05, z, 0.3, f.y - under - 0.1, 0.72, f.yaw);
            leanAt(kit.emissive(PAL.sodium, 2.6, x, z), x, under - 0.38, z, 0.5, 0.16, 0.5, f.yaw);
          }
        }
        draw.beam(L.plain, 'concreteWarm', cur.l.x, under, cur.l.z, cur.r.x, under, cur.r.z, 0.7, 0.75);
        const mx = (cur.l.x + cur.r.x) / 2; const mz = (cur.l.z + cur.r.z) / 2;
        for (const k of [0.2, 0.5, 0.8]) {
          // a lamp in a dark housing under every cross girder
          const x = cur.l.x + (cur.r.x - cur.l.x) * k; const z = cur.l.z + (cur.r.z - cur.l.z) * k;
          draw.box(L.plain, 'black', x, under - 0.46, z, 1.9, 0.18, 0.5, f.yaw);
          leanAt(kit.emissive(PAL.sodium, FLOOR.lampIntensity, x, z), x, under - 0.58, z, 1.6, 0.1, 0.3, f.yaw);
        }
        if (s % 24 === 0) ctx.lights.add({ x: mx, y: under - 3.2, z: mz, color: PAL.sodium, intensity: 420, distance: 30 });
        if (prev) {
          // the deck's floor, so that from the highway it is a concrete trough carrying water and never a sheet of water in the air
          const flat = (v: THREE.Vector3): [number, number, number] => [v.x, v.y - 0.12, v.z];
          draw.quad(L.corrugated, 'steel', flat(prev.l), flat(prev.r), flat(cur.l), flat(cur.r), [0, -1, 0], [s, 0, s + 6, half * 2]);
          for (const [a, b, col] of [[prev.l, cur.l, PAL.cyan], [prev.r, cur.r, PAL.pink]] as const) {
            // its walls stand up past the water's edge (from where the boat has landed on the deck)
            const rim = s > 18 ? 0.55 : 0.12;
            const top = (prev.water + cur.water) / 2 + rim; const bottom = (a.y + b.y) / 2 - 0.4;
            draw.beam(L.plain, 'concreteWarm', a.x, (top + bottom) / 2 + (a.y - b.y) / 2, a.z, b.x, (top + bottom) / 2 - (a.y - b.y) / 2, b.z, 0.8, Math.max(1.7, top - bottom));
            draw.beam(L.hazard, 'concrete', a.x, prev.water + rim + 0.02, a.z, b.x, cur.water + rim + 0.02, b.z, 0.92, 0.16);
            leanAt(kit.emissive(col, 2.6, a.x, a.z), (a.x + b.x) / 2, (a.y + b.y) / 2 - 0.5, (a.z + b.z) / 2, 0.12, 0.14, a.distanceTo(b), Math.atan2(-(b.x - a.x), -(b.z - a.z)), Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z)));
            // a stiffener on the outer face with a lit dash beside it, so that the trough reads as plate girders from the highway
            const other = a === prev.l ? prev.r : prev.l;
            const ox = a.x - other.x; const oz = a.z - other.z; const ol = Math.hypot(ox, oz) || 1;
            const px = (a.x + b.x) / 2 + (ox / ol) * 0.48; const pz = (a.z + b.z) / 2 + (oz / ol) * 0.48;
            const yaw = Math.atan2(-(b.x - a.x), -(b.z - a.z));
            draw.box(L.plain, 'concreteWarm', px, (top + bottom) / 2, pz, 0.2, Math.max(1.7, top - bottom), 0.34, yaw);
            leanAt(kit.emissive(col, 2.0, px, pz), px - ((b.x - a.x) / 6) * 1.4, top - 0.42, pz - ((b.z - a.z) / 6) * 1.4, 0.1, 0.16, 2.2, yaw, Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z)));
          }
          const pm = prev.l.clone().add(prev.r).multiplyScalar(0.5);
          // the girders that carry it, edge to edge, with a drain main and a cable tray slung between them
          for (const k of [0.04, 0.36, 0.64, 0.96]) {
            const a = prev.l.clone().lerp(prev.r, k); const b = cur.l.clone().lerp(cur.r, k);
            draw.beam(L.plain, 'concrete', a.x, a.y - 0.32, a.z, b.x, b.y - 0.32, b.z, 0.42, 0.52);
          }
          draw.beam(L.corrugated, 'rust', pm.x - 2.4, pm.y - 0.62, pm.z, mx - 2.4, under - 0.62, mz, 0.7, 0.5);
          draw.beam(L.hazard, 'concrete', pm.x + 2.6, pm.y - 0.5, pm.z, mx + 2.6, under - 0.5, mz, 0.45, 0.16);
        }
        // a raking bracket back to the highway's wall, above head height
        const wall = frameAt(ctx, 0, 790 + s * 0.9, mainHw(790 + s * 0.9) + 0.2, 3.4);
        if (s % 12 === 0) draw.beam(L.plain, 'steel', wall.x, wall.y, wall.z, cur.r.x * 0.4 + cur.l.x * 0.6, under - 0.4, cur.r.z * 0.4 + cur.l.z * 0.6, 0.45, 0.55);
      }
      prev = cur;
    }
  }

  // ───────────── THE MALL FRONT the glass is set in: piers beside the channel, shops over the glass, the sign ─────────────
  if (glass) {
    const f = frameAt(ctx, r.branch, glass.s);
    const d = dirOf(f);
    const hw = f.halfWidth;
    const wide = hw + 6.5;
    const Q = (u: number, h: number, ds = 0): [number, number, number] => { const o = offset(f, u, ds); return [o.x, f.y + h, o.z]; };
    const facing: [number, number, number] = [-d.x, 0, -d.z];
    const wall = (u0: number, u1: number, h0: number, h1: number, layer: LayerId, paint: PaintName, ds = 0): void => {
      for (const [n, e] of [[facing, ds - 0.3], [[d.x, 0, d.z] as [number, number, number], ds + 0.5]] as const) draw.quad(layer, paint, Q(u0, h0, e), Q(u1, h0, e), Q(u0, h1, e), Q(u1, h1, e), n, [u0 + 40, 0, u1 + 40, h1 - h0]);
    };
    const block = (u: number, h: number, w: number, hh: number, dp: number, layer: LayerId, paint: PaintName, ds = 0.1): void => { const p = Q(u, h, ds); draw.box(layer, paint, p[0], p[1], p[2], w, hh, dp, f.yaw); };
    const line = (u0: number, u1: number, h: number, color: string, intensity: number): void => { const p = Q((u0 + u1) / 2, h, -0.72); slab(kit.emissive(color, intensity, p[0], p[2]), p[0], p[1], p[2], u1 - u0, 0.14, 0.12, f.yaw); };
    for (const side of [-1, 1] as const) {
      // the piers stand outside the channel; beside the glass, over head height, hang the corner shops
      const a = side * (hw + 0.2); const b = side * wide;
      wall(Math.min(a, b), Math.max(a, b), -3, 4.6, L.shopfront, 'cream');
      wall(Math.min(a, b), Math.max(a, b), 4.6, 9.7, L.shopfront, 'rose');
      wall(Math.min(side * 11.6, a), Math.max(side * 11.6, a), 4.0, 9.7, L.shopfront, 'teal');
      block(side * ((11.6 + hw) / 2), 3.85, hw - 11.4, 0.4, 1.3, L.plain, 'concreteWarm', -0.2);
      block(side * (hw + 0.9), 7.2, 1.3, 20.6, 1.3, L.stationTile, 'cream');
      block(side * wide, 7.2, 1.0, 20.6, 1.3, L.stationTile, 'rose');
      for (const h of [0.9, 5.2]) line(Math.min(side * (hw + 1.8), side * (wide - 0.8)), Math.max(side * (hw + 1.8), side * (wide - 0.8)), h, side > 0 ? PAL.pink : PAL.cyan, 2.6);
    }
    // over the glass: the lintel, a storey of lit windows, the cornice and the mall's name and emblem
    block(0, 9.75, wide * 2 + 1, 0.9, 1.5, L.plain, 'concreteWarm', -0.05);
    wall(-wide, wide, 10.2, 14.4, L.shophouse, 'cream');
    block(0, 14.7, wide * 2 + 1.4, 0.6, 1.7, L.plain, 'concreteWarm', -0.05);
    wall(-wide, -9.6, 15, 17.2, L.shophouse, 'cream'); wall(9.6, wide, 15, 17.2, L.shophouse, 'cream');
    for (let u = -wide + 4.6; u < wide - 2; u += 4.6) block(u, 12.3, 0.45, 4.2, 0.4, L.plain, 'concreteWarm', -0.5);
    block(0, 16.6, 19, 4.2, 0.7, L.plain, 'black', -0.2);
    const sp = Q(2.2, 15.1, -0.6);
    draw.panel(L.signs, 'neonPink', sp[0], sp[1], sp[2], -d.x, -d.z, 13.5, 3.0, 4, 6, 1 / 3.0);
    const mark = Q(-7, 16.6, -0.75);
    const emblem = kit.emissive(PAL.gold, FLOOR.lampIntensity, mark[0], mark[2]);
    const ring3 = new THREE.TorusGeometry(1.45, 0.2, 6, 24);
    emblem.add(ring3, xf(mark[0], mark[1], mark[2], 1, 1, 1, f.yaw));
    ring3.dispose();
    for (const [du, dh] of [[0, 0.56], [-0.54, -0.36], [0.54, -0.36]] as const) { const p = Q(-7 + du, 16.6 + dh, -0.78); emblem.sphereAt(p[0], p[1], p[2], 0.29, 0.29, 0.29, 8, 5); }
    for (const h of [10.45, 14.35]) line(-wide + 1, wide - 1, h, PAL.violet, 2.4);
    line(-9.2, 9.2, 18.55, PAL.gold, 2.6);
    ctx.lights.add({ x: Q(0, 8, -7)[0], y: f.y + 8, z: Q(0, 8, -7)[2], color: '#ffd9ac', intensity: 520, distance: 34 });
  }

  // ───────────── THE MALL: three storeys of shop fronts and railed galleries ─────────────
  const from = Math.max(lipS + 4, poolS - 74); const to = foyerS - 4;
  for (const side of [-1, 1] as const) {
    const built = routeFaces(ctx, r.branch, side, from, to, [
      { y0: -1.2, y1: 4.4, out: -0.14, layer: L.shopfront, paints: ['cream', 'rose', 'teal'] },
      { y0: 4.9, y1: 9.1, out: -0.04, layer: L.shopfront, paints: ['white', 'cream', 'slate', 'rose'] },
      { y0: 9.6, y1: 13.8, out: 0.2, layer: L.shophouse, paints: ['cream', 'teal', 'brick'], v0: 0.4 },
    ], { salt: 'kowloon:secret:mall' });
    for (const [a, b] of built) {
      for (const [y, out, depth] of [[4.65, -0.5, 0.95], [9.35, -0.38, 0.85], [14.1, 0, 0.7]] as const) {
        const p = wallAt(ctx, r.branch, a, side, out, y); const q = wallAt(ctx, r.branch, b, side, out, y);
        draw.beam(L.plain, 'concreteWarm', p[0], p[1], p[2], q[0], q[1], q[2], depth, 0.5);
        if (y > 14) continue;
        const h0 = wallAt(ctx, r.branch, a, side, out - depth / 2 + 0.06, y + 1.28); const h1 = wallAt(ctx, r.branch, b, side, out - depth / 2 + 0.06, y + 1.28);
        draw.beam(L.plain, 'silver', h0[0], h0[1], h0[2], h1[0], h1[1], h1[2], 0.1, 0.1);
        draw.box(L.plain, 'steel', h0[0], h0[1] - 0.55, h0[2], 0.08, 1.1, 0.08);
        const g0 = wallAt(ctx, r.branch, a, side, out - depth / 2 - 0.02, y); const g1 = wallAt(ctx, r.branch, b, side, out - depth / 2 - 0.02, y);
        leanAt(kit.emissive(y < 6 ? PAL.amber : PAL.violet, 2.4, g0[0], g0[2]), (g0[0] + g1[0]) / 2, (g0[1] + g1[1]) / 2, (g0[2] + g1[2]) / 2, 0.07, 0.1, Math.hypot(g1[0] - g0[0], g1[2] - g0[2]), Math.atan2(-(g1[0] - g0[0]), -(g1[2] - g0[2])));
      }
    }
  }
  // lit shop names: one big board per wall every FRONTAGE_SPACING_M (the left wall's half a period after the right wall's)
  const tints: readonly PaintName[] = ['neonCyan', 'neonPink', 'neonAmber', 'neonGreen', 'neonViolet'];
  const hexes = [PAL.cyan, PAL.pink, PAL.amber, PAL.green, PAL.violet] as const;
  let n = 0;
  for (let s = poolS - 56; s <= to - 8; s += FRONTAGE_SPACING_M / 2, n++) {
    const side: -1 | 1 = n % 2 === 0 ? 1 : -1;
    const f = edgeFrame(ctx, r.branch, s, side, -0.45, 0);
    if (main.inside(f.x, f.y, f.z, 1.5)) continue;
    const [nx, nz] = wallNormal(ctx, r.branch, s, side);
    draw.box(L.plain, 'black', f.x - nx * 0.1, f.y + 7.0, f.z - nz * 0.1, 0.16, 2.9, FRONTAGE_LENGTH_M + 0.4, f.yaw);
    draw.panel(L.signs, tints[n % 5]!, f.x, f.y + 5.75, f.z, nx, nz, FRONTAGE_LENGTH_M, 2.5, n, n * 3, 1 / 2.5);
    slab(kit.emissive(hexes[n % 5]!, FLOOR.railIntensity, f.x, f.z), f.x, f.y + 8.55, f.z, 0.2, 0.18, FRONTAGE_LENGTH_M, f.yaw);
    // a tiled column at each end of the board
    for (const e of [-1, 1] as const) {
      const g = edgeFrame(ctx, r.branch, s + e * (FRONTAGE_LENGTH_M / 2 + 1), side, -0.5, 0);
      if (main.inside(g.x, g.y, g.z, 1.5)) continue;
      draw.box(L.stationTile, 'rose', g.x, g.y + 6.4, g.z, 0.9, 15, 1.0, g.yaw);
      slab(kit.emissive(PAL.ice, FLOOR.railIntensity, g.x, g.z), g.x, g.y + 0.5, g.z, 0.96, 3.6, 0.18, g.yaw);
    }
  }

  // roof trusses with glazing bars, hanging banners, dead escalators and goods adrift
  const rr = ctx.rng('kowloon:secret:mallfit');
  const poolY = frameAt(ctx, r.branch, poolS).y;
  const headS = poolS + DRAGON_HEAD_AHEAD_M;
  for (let s = from + 6, k = 0; s < to - 6; s += 17, k++) {
    // over the dragon the roof is carried high on columns, so that it hangs in clear air under it
    const overDragon = (at: number): boolean => at > headS - 22 && at < headS + DRAGON_REACH_M + 8;
    const high = overDragon(s);
    const lift = high ? poolY + DRAGON_ROOF_M - frameAt(ctx, r.branch, s).y : 15.2;
    const l = wallAt(ctx, r.branch, s, -1, 0.5, lift); const q = wallAt(ctx, r.branch, s, 1, 0.5, lift);
    const mid = frameAt(ctx, r.branch, s, 0, lift);
    if (main.inside(mid.x, mid.y - lift + 1, mid.z, 3, 30)) continue;
    if (high) for (const side of [-1, 1] as const) { const a = wallAt(ctx, r.branch, s, side, 0.5, 13.8); draw.beam(L.plain, 'steel', a[0], a[1], a[2], a[0], a[1] + lift - 12.2, a[2], 0.55); }
    truss(draw, l, q, 1.6, 0.5, rich ? 10 : 6, 'steel', 0.18);
    draw.beam(L.plain, 'steel', l[0], l[1] + 1.6, l[2], mid.x, mid.y + 4.6, mid.z, 0.3);
    draw.beam(L.plain, 'steel', q[0], q[1] + 1.6, q[2], mid.x, mid.y + 4.6, mid.z, 0.3);
    // (no ridge reaches on into the dragon's own air: it would run through her face)
    if (s + 17 < to - 6 && !high && !overDragon(s + 17)) {
      const nx2 = frameAt(ctx, r.branch, s + 17, 0, 19.8);
      draw.beam(L.plain, 'silver', mid.x, mid.y + 4.6, mid.z, nx2.x, nx2.y, nx2.z, 0.34, 0.2);
      leanAt(kit.emissive(PAL.ice, 2.4, mid.x, mid.z), (mid.x + nx2.x) / 2, (mid.y + 4.4 + nx2.y - 0.2) / 2, (mid.z + nx2.z) / 2, 0.3, 0.14, 9, mid.yaw);
    }
    for (const u of high ? [-0.9, 0.9] : [-0.55, 0.55]) {
      const p = frameAt(ctx, r.branch, s, u * mid.halfWidth, 15.0);
      kit.emissive(PAL.sodium, FLOOR.lampIntensity, p.x, p.z).sphereAt(p.x, p.y - 0.3, p.z, 0.4, 0.3, 0.4, 7, 4);
    }
    if (k % 3 === 1) {
      const side: -1 | 1 = k % 2 ? 1 : -1;
      const a = wallAt(ctx, r.branch, s - 5, side, -0.75, -0.6); const b = wallAt(ctx, r.branch, s + 5, side, -0.75, 9.3);
      if (!main.inside(a[0], a[1], a[2], 1.5)) {
        draw.beam(L.shutter, 'silver', a[0], a[1], a[2], b[0], b[1], b[2], 0.8, 0.5);
        draw.beam(L.plain, 'black', a[0], a[1] + 0.95, a[2], b[0], b[1] + 0.95, b[2], 0.16, 0.16);
      }
    }
  }
  if (rich) for (let i = 0; i < 26; i++) {
    const s = from + 4 + rr() * (to - from - 8); const side: -1 | 1 = rr() < 0.5 ? -1 : 1;
    const p = wallAt(ctx, r.branch, s, side, -(0.2 + rr() * 0.7), -0.05);
    if (main.inside(p[0], p[1], p[2], 2)) continue;
    const roll = rr();
    if (roll < 0.5) draw.box(roll < 0.25 ? L.planks : L.corrugated, (['timber', 'red', 'blue', 'cream'] as const)[Math.floor(rr() * 4)]!, p[0], p[1] + 0.2, p[2], 0.5 + rr() * 0.5, 0.5 + rr() * 0.4, 0.5 + rr() * 0.7, rr() * 3, rr() - 0.5, rr() - 0.5);
    else { draw.cyl(L.plain, 'white', p[0], p[1], p[2], 0.2, 0.16, 0.75, 6, 'top'); kit.emissive(PAL.pink, 2.4, p[0], p[2]).sphereAt(p[0], p[1] + 0.95, p[2], 0.17, 0.17, 0.17, 6, 3); }
  }

  // the foyer frame: a glass-door portal over the leaves, lit pink and gold (only where it clears the main loop's channel)
  {
    const s = foyerS - 5;
    const l = edgeFrame(ctx, r.branch, s, -1, 0.5, 0);
    const q = edgeFrame(ctx, r.branch, s, 1, 0.5, 0);
    if (!main.inside(l.x, l.y, l.z, 1.5) && !main.inside(q.x, q.y, q.z, 1.5)) {
      for (const p of [l, q]) {
        draw.box(L.stationTile, 'cream', p.x, p.y + 4.6, p.z, 1.5, 11, 1.5, p.yaw);
        slab(kit.emissive(PAL.gold, FLOOR.lampIntensity, p.x, p.z), p.x, p.y + 0.6, p.z, 0.3, 8, 1.56, p.yaw);
      }
      const top = frameAt(ctx, r.branch, s, 0, 9.2);
      const w = Math.hypot(q.x - l.x, q.z - l.z);
      draw.box(L.plain, 'yellow', top.x, top.y + 0.9, top.z, w, 1.8, 1.2, top.yaw);
      const f = dirOf(top);
      draw.panel(L.signs, 'neonYellow', top.x - f.x * 0.66, top.y + 0.2, top.z - f.z * 0.66, -f.x, -f.z, 9.6, 1.5, 2, 2, 1 / 1.5);
      for (const e of [-1, 1]) slab(kit.emissive(PAL.pink, 1.9, top.x, top.z), top.x - f.x * 0.62 * e, top.y - 0.05, top.z - f.z * 0.62 * e, w - 1.8, 0.09, 0.09, top.yaw);
      slab(kit.emissive(PAL.gold, FLOOR.lampIntensity, top.x, top.z), top.x, top.y + 1.85, top.z, w - 2, 0.26, 1.3, top.yaw);
      // the mall's marquee: an arch sprung from the two piers over the lintel, its fan filled with coloured glass
      marquee(ctx, draw, { x: top.x, y: top.y + 1.95, z: top.z, fx: f.x, fz: f.z, rx: rightOf(f).x, rz: rightOf(f).z, half: w / 2, rise: 5.2, yaw: top.yaw }, rich);
    }
  }

  // ───────────── THE DOORS' OWN WALL, at the leaves' plane: hinge jambs outside them, a head and a lit fanlight over each pair, a
  // high glazed transom across the way through and a canopy back to the marquee's lintel. Nothing of it stands in the opening
  // below the leaves' tops, so a smashed pair leaves the way clear ─────────────
  if (leaves.length > 0) {
    const f = frameAt(ctx, r.branch, foyerS, 0, 0);
    const d = dirOf(f);
    const rt = rightOf(d);
    const inner = Math.min(...leaves.map((l) => Math.abs(l.u) - l.width / 2));
    const jamb = Math.max(...leaves.map((l) => Math.abs(l.u) + l.width / 2)) + 0.38;
    const P = (u: number, y: number, ds = 0): [number, number, number] => [f.x + rt.x * u + d.x * ds, f.y + y, f.z + rt.z * u + d.z * ds];
    const part = (layer: LayerId, paint: PaintName, u: number, y0: number, y1: number, w: number, t: number, ds = 0): void => {
      const p = P(u, (y0 + y1) / 2, ds);
      draw.box(layer, paint, p[0], p[1], p[2], w, y1 - y0, t, f.yaw);
    };
    const lit = (color: string, intensity: number, u: number, y: number, w: number, h: number, t: number, ds = 0): void => {
      const p = P(u, y, ds);
      kit.emissive(color, intensity, p[0], p[2]).boxAt(p[0], p[1], p[2], w, h, t, f.yaw);
    };
    if ([-jamb, jamb].every((u) => { const p = P(u, 4); return !main.inside(p[0], p[1], p[2], 1.2); })) {
      for (const side of [-1, 1]) {
        part(L.plain, 'red', side * jamb, -1.2, 9, 0.72, 0.86);
        part(L.plain, 'dragonGold', side * jamb, 8.35, 8.9, 1.05, 1.1);
        // the head over the pair, the fanlight above it between gilt mullions
        const mid = (side * (inner + jamb)) / 2; const span = jamb - inner + 0.25;
        part(L.plain, 'red', mid, 5.12, 5.52, span, 0.6);
        lit(PAL.amber, 0.85, mid, 6.2, span - 0.4, 1.3, 0.12);
        for (let k = 0; k <= 4; k++) part(L.plain, 'dragonGold', side * (inner + (k / 4) * (jamb - inner)), 5.52, 6.9, 0.14, 0.34);
      }
      part(L.plain, 'red', 0, 6.9, 7.42, jamb * 2, 0.66);
      lit(PAL.gold, FLOOR.railIntensity, 0, 7.16, jamb * 2 - 0.9, 0.09, 0.72);
      for (const face of [-1, 1]) {
        const p = P(0, 7.42, face * 0.12);
        draw.panel(L.curtain, 'navy', p[0], p[1], p[2], d.x * face, d.z * face, jamb * 2 - 0.5, 1.5, 3, 0.4);
      }
      for (let k = 0; k <= 8; k++) part(L.plain, 'dragonGold', -jamb + (k * jamb) / 4, 7.42, 8.92, 0.15, 0.38);
      part(L.stationTile, 'cream', 0, 8.9, 9.18, jamb * 2 + 0.5, 5.5, -2.5);
      for (const u of [-9.5, -3.2, 3.2, 9.5]) lit(PAL.amber, 2.4, u, 8.86, 1.0, 0.08, 1.0, -2.5);
    }
  }

  // ───────────── THE DRAGON ─────────────
  {
    const N = rich ? DRAGON_SEGMENTS : 26;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const s = headS + DRAGON_REACH_M * t;
      const hw = frameAt(ctx, r.branch, s).halfWidth;
      const swing = Math.min(1, t * 5);
      const f = frameAt(ctx, r.branch, s, Math.sin(t * TAU * 1.6) * hw * 0.52 * swing, 0);
      pts.push(new THREE.Vector3(f.x, poolY + DRAGON_MIN_H_M + 4.6 + 2.1 * Math.sin(t * TAU * 2.1) * swing, f.z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const radius = (t: number): number => (t < 0.12 ? 2.1 + t * 4 : 2.58 - 1.7 * Math.pow(Math.max(0, t - 0.16) / 0.84, 1.4));
    const SIDES = rich ? 12 : 8;
    const fin = kit.emissive(PAL.pink, 1.3, pts[0]!.x, pts[0]!.z);
    const seam = kit.emissive('#ff3b2a', 0.9, pts[0]!.x, pts[0]!.z);
    const gold = kit.emissive(PAL.gold, 1.5, pts[0]!.x, pts[0]!.z);
    const rows = N + 1;
    const hide = new Float32Array(rows * (SIDES + 1) * 3); const under = new Float32Array(rows * 4 * 3);
    const frames: Array<{ p: THREE.Vector3; t: THREE.Vector3; s: THREE.Vector3; u: THREE.Vector3; r: number }> = [];
    /** The belly plates cover this much less than a half turn on each side of straight down. */
    const FLANK = 1.04;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = curve.getPoint(t); const tg = curve.getTangent(t).normalize();
      const side = new THREE.Vector3(0, 1, 0).cross(tg).normalize(); const up = tg.clone().cross(side).normalize();
      const rad = radius(t);
      frames.push({ p, t: tg, s: side, u: up, r: rad });
      for (let j = 0; j <= SIDES; j++) {
        // the back and flanks: an arc over the top, open under the belly plates
        const a = -FLANK + (j / SIDES) * (Math.PI + FLANK * 2);
        hide.set([p.x + (side.x * Math.cos(a) + up.x * Math.sin(a)) * rad, p.y + (side.y * Math.cos(a) + up.y * Math.sin(a)) * rad, p.z + (side.z * Math.cos(a) + up.z * Math.sin(a)) * rad], (i * (SIDES + 1) + j) * 3);
      }
      for (let j = 0; j <= 3; j++) {
        const a = Math.PI + FLANK + (j / 3) * (Math.PI - FLANK * 2);
        under.set([p.x + (side.x * Math.cos(a) + up.x * Math.sin(a)) * rad * 0.97, p.y + (side.y * Math.cos(a) + up.y * Math.sin(a)) * rad * 0.97, p.z + (side.z * Math.cos(a) + up.z * Math.sin(a)) * rad * 0.97], (i * 4 + j) * 3);
      }
    }
    const shell = (g: GeoBuilder, cols: number, data: Float32Array, across: number): void => {
      g.grid(rows, cols, data, { flip: false });
      const raw = g.raw();
      const first = raw.vertices - rows * cols;
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { raw.uv[(first + i * cols + j) * 2] = (i / N) * DRAGON_LENGTH_M; raw.uv[(first + i * cols + j) * 2 + 1] = j * across; }
    };
    shell(draw.at(L.scales, 'dragonJade', pts[0]!.x, pts[0]!.z), SIDES + 1, hide, 12.8 / SIDES);
    shell(draw.at(L.plain, 'dragonBelly', pts[0]!.x, pts[0]!.z), 4, under, 0.9);
    for (let i = 1; i <= N; i++) {
      const f = frames[i]!; const e = frames[i - 1]!;
      const P = (q: typeof f, a: number, k: number, along: number): THREE.Vector3 => q.p.clone().addScaledVector(q.s, Math.cos(a) * q.r * k).addScaledVector(q.u, Math.sin(a) * q.r * k).addScaledVector(q.t, along);
      // the belly's plates: a dark red joint across at every half station, bent round the curve of the underside
      for (const along of rich ? [0, 0.5] : [0]) {
        for (let j = 0; j < 3; j++) {
          const a0 = Math.PI + FLANK + (j / 3) * (Math.PI - FLANK * 2); const a1 = a0 + (Math.PI - FLANK * 2) / 3;
          const q = P(f, a0, 0.99, -along * f.p.distanceTo(e.p)); const w = P(f, a1, 0.99, -along * f.p.distanceTo(e.p));
          draw.beam(L.plain, 'brick', q.x, q.y, q.z, w.x, w.y, w.z, 0.22, 0.2);
        }
      }
      // a lit seam where the flanks meet the belly, so the body's outline carries all along its length
      for (const a of [-FLANK, Math.PI + FLANK]) { const q = P(e, a, 1.03, 0); const w = P(f, a, 1.03, 0); bar(seam, q.x, q.y, q.z, w.x, w.y, w.z, 0.16, 0.16); }
      // the dorsal crest: a tall flame-shaped blade at every station, gold at the root, standing on one gilt ridge along the spine
      { const q = P(e, Math.PI / 2, 1.02, 0); const w = P(f, Math.PI / 2, 1.02, 0); draw.beam(L.plain, 'dragonGold', q.x, q.y, q.z, w.x, w.y, w.z, 0.24, 0.3); }
      if (i > 1) {
        const root = P(f, Math.PI / 2, 0.94, -0.6); const tip = P(f, Math.PI / 2, 1.62, 0.8); const mid2 = P(f, Math.PI / 2, 1.28, 0.05);
        draw.beam(L.plain, 'dragonGold', root.x, root.y, root.z, mid2.x, mid2.y, mid2.z, 0.16, f.r * 0.62);
        bar(fin, mid2.x, mid2.y, mid2.z, tip.x, tip.y, tip.z, 0.11, f.r * 0.24);
      }
    }
    // four thick legs with splayed claws
    for (const [i, m] of [[Math.round(N * 0.17), 1], [Math.round(N * 0.17), -1], [Math.round(N * 0.62), 1], [Math.round(N * 0.62), -1]] as const) {
      const f = frames[i]!;
      const hip = f.p.clone().addScaledVector(f.s, m * f.r * 0.8).addScaledVector(f.u, -f.r * 0.35);
      const knee = hip.clone().addScaledVector(f.s, m * 2.6).addScaledVector(f.t, 1.2).add(new THREE.Vector3(0, -0.3, 0));
      const paw = knee.clone().addScaledVector(f.t, -3.0).addScaledVector(f.s, m * 0.4).add(new THREE.Vector3(0, -1.0, 0));
      draw.beam(L.roof, 'dragonJade', hip.x, hip.y, hip.z, knee.x, knee.y, knee.z, 1.25, 1.25);
      draw.beam(L.roof, 'dragonJade', knee.x, knee.y, knee.z, paw.x, paw.y, paw.z, 0.85, 0.85);
      draw.beam(L.shutter, 'dragonGold', paw.x - f.s.x * 0.7, paw.y, paw.z - f.s.z * 0.7, paw.x + f.s.x * 0.7, paw.y, paw.z + f.s.z * 0.7, 0.7, 0.5);
      for (let k = -1.5; k <= 1.5; k++) {
        const mid2 = paw.clone().addScaledVector(f.t, -1.2).addScaledVector(f.s, k * 0.6).add(new THREE.Vector3(0, -0.25, 0));
        const claw = mid2.clone().addScaledVector(f.t, -0.7).add(new THREE.Vector3(0, -0.8, 0));
        draw.beam(L.shutter, 'dragonGold', paw.x, paw.y, paw.z, mid2.x, mid2.y, mid2.z, 0.34, 0.34);
        draw.beam(L.plain, 'panelWhite', mid2.x, mid2.y, mid2.z, claw.x, claw.y, claw.z, 0.18, 0.18);
      }
    }
    // the cables it hangs from, up to the roof trusses: each wound with a warm rope light and beaded with lamps, so the eye
    // follows it from the sling round the body to the steelwork; the last pair carries the tail
    const rope = kit.emissive('#ffb766', 0.8, pts[0]!.x, pts[0]!.z);
    const bead = kit.emissive('#ffd9a0', 2.2, pts[0]!.x, pts[0]!.z);
    const slung: number[] = [];
    for (let i = 3; i <= N - 5; i += Math.round(N / 7)) slung.push(i);
    slung.push(N - 2);
    for (const i of slung) {
      const f = frames[i]!;
      const top = poolY + DRAGON_ROOF_M;
      for (const m of [-1, 1] as const) {
        const a = f.p.clone().addScaledVector(f.s, m * f.r * 1.08);
        const q = new THREE.Vector3(f.p.x + f.s.x * m * f.r * 0.5, top, f.p.z + f.s.z * m * f.r * 0.5);
        draw.beam(L.plain, 'silver', a.x, a.y, a.z, q.x, q.y, q.z, 0.16);
        bar(rope, a.x + f.s.x * m * 0.12, a.y, a.z + f.s.z * m * 0.12, q.x + f.s.x * m * 0.12, q.y, q.z + f.s.z * m * 0.12, 0.09, 0.09);
        // the clamp on the sling with its lamp, the shackle plate on the truss and lamps up the length
        kit.emissive(PAL.sodium, 2.2, f.p.x, f.p.z).sphereAt(a.x, a.y + 0.25, a.z, 0.3, 0.3, 0.3, 6, 4);
        draw.box(L.plain, 'steel', q.x, q.y - 0.2, q.z, 0.55, 0.4, 0.55, 0);
        for (const k of draw.lite ? [0.5] : [0.3, 0.55, 0.8]) { const v = a.clone().lerp(q, k); bead.boxAt(v.x, v.y, v.z, 0.26, 0.34, 0.26, 0.6, 0, 0); }
      }
      // the sling under the belly that carries the weight to both cables
      for (const [a0, a1] of [[-0.1, -0.85], [-0.85, -Math.PI / 2], [-Math.PI / 2, -Math.PI + 0.85], [-Math.PI + 0.85, -Math.PI + 0.1]] as const) {
        const q = f.p.clone().addScaledVector(f.s, Math.cos(a0) * f.r * 1.09).addScaledVector(f.u, Math.sin(a0) * f.r * 1.09);
        const w = f.p.clone().addScaledVector(f.s, Math.cos(a1) * f.r * 1.09).addScaledVector(f.u, Math.sin(a1) * f.r * 1.09);
        draw.beam(L.plain, 'black', q.x, q.y, q.z, w.x, w.y, w.z, 0.34);
      }
    }
    // the head, hung low at the mall's mouth and turned to the oncoming boat, jaws wide
    const h = frames[0]!;
    const fwd = h.t.clone().negate();
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    const HS = 2.35;
    const hm = frame(h.p.x, h.p.y + 0.35, h.p.z, yaw, -0.06).multiply(new THREE.Matrix4().makeScale(HS, HS, HS));
    const jm = hm.clone().multiply(new THREE.Matrix4().makeTranslation(0, -0.6, 0.6)).multiply(new THREE.Matrix4().makeRotationX(-0.44)).multiply(new THREE.Matrix4().makeTranslation(0, 0.6, -0.6));
    const H = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyMatrix4(hm);
    const J = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyMatrix4(jm);
    const line = (g: GeoBuilder, a: THREE.Vector3, b: THREE.Vector3, w: number, t = w): void => bar(g, a.x, a.y, a.z, b.x, b.y, b.z, w * HS, t * HS);
    const limb = (paint: 'dragonGold' | 'dragonRed' | 'panelWhite' | 'dragonJade' | 'black', a: THREE.Vector3, b: THREE.Vector3, w: number, t = w): void => draw.beam(L.plain, paint, a.x, a.y, a.z, b.x, b.y, b.z, w * HS, t * HS);
    const sk = (w: number, y0: number, y1: number): Section['pts'] => [[w, y0], [w * 1.05, (y0 + y1) / 2], [w * 0.7, y1], [0, y1 + 0.2], [-w * 0.7, y1], [-w * 1.05, (y0 + y1) / 2], [-w, y0], [0, y0 - 0.1], [w, y0]];
    const skull: Section[] = [{ z: 1.0, pts: sk(1.35, -0.5, 1.2) }, { z: -1.0, pts: sk(1.75, -0.45, 1.55) }, { z: -2.5, pts: sk(1.1, -0.25, 0.9) }, { z: -4.3, pts: sk(1.0, -0.15, 0.75) }, { z: -4.9, pts: sk(0.55, 0.0, 0.55) }];
    const jw = (w: number, y0: number, y1: number): Section['pts'] => [[w * 0.62, y0 - 0.1], [w, y0 + 0.1], [w * 1.08, (y0 + y1) / 2], [w * 0.7, y1], [0, y1 + 0.2], [-w * 0.7, y1], [-w * 1.08, (y0 + y1) / 2], [-w, y0 + 0.1], [-w * 0.62, y0 - 0.1], [0, y0 - 0.2], [w * 0.62, y0 - 0.1]];
    const JAW: Array<[number, number, number, number]> = [[0.8, 1.2, -1.35, -0.65], [-0.6, 1.16, -1.5, -0.8], [-2.0, 0.95, -1.5, -0.95], [-3.2, 0.78, -1.46, -0.97], [-4.2, 0.6, -1.4, -0.98], [-4.55, 0.3, -1.22, -1.0]];
    const jaw: Section[] = JAW.map(([z, w, y0, y1]) => ({ z, pts: jw(w, y0, y1) }));
    loft(draw, hm, L.scales, 'dragonJade', skull);
    loft(draw, jm, L.scales, 'dragonJade', jaw);
    loft(draw, jm, L.plain, 'dragonBelly', JAW.slice(0, 5).map(([z, w, y0]) => ({ z, pts: [[w * 0.56, y0 - 0.12], [0, y0 - 0.06], [-w * 0.56, y0 - 0.12], [0, y0 - 0.3], [w * 0.56, y0 - 0.12]] as Section['pts'] })));
    // the inside of the mouth: an arched palate, the floor and the throat, a lit red that sinks into the dark toward the back
    const mouth = kit.emissive('#8e0c16', 0.5, h.p.x, h.p.z);
    const gullet = kit.emissive('#4a040c', 0.45, h.p.x, h.p.z);
    const gum = kit.emissive('#c4343c', 0.45, h.p.x, h.p.z);
    const tipGlow = kit.emissive('#ffdf9a', 1.15, h.p.x, h.p.z);
    const lite = draw.lite;
    /** A round tapered piece from a (radius r0) to b (radius r1): fangs, whiskers, the arches of the brows. */
    const taper = (paint: PaintName, a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number, caps: 'bottom' | 'none' = 'bottom'): void => {
      const along = b.clone().sub(a);
      const len = along.length();
      if (len < 1e-4) return;
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.divideScalar(len));
      draw.at(L.plain, paint, a.x, a.z).cyl(new THREE.Matrix4().compose(a, turn, new THREE.Vector3(1, 1, 1)), r0 * HS, r1 * HS, len, seg, caps);
    };
    /** A smooth tapered sweep through `pts`, its radius running from r0 to r1. */
    const sweep = (paint: PaintName, pts: THREE.Vector3[], r0: number, r1: number, parts: number, seg: number): void => {
      const path = new THREE.CatmullRomCurve3(pts).getPoints(parts);
      for (let i = 0; i < parts; i++) taper(paint, path[i]!, path[i + 1]!, r0 + (r1 - r0) * (i / parts), r0 + (r1 - r0) * ((i + 1) / parts), seg, i === 0 ? 'bottom' : 'none');
    };
    /** An ivory fang from its root in the gum to its point, the long ones curved back into the mouth. */
    const fang = (root: THREE.Vector3, tip: THREE.Vector3, r: number, long = false): void => {
      const seg = lite === 2 ? 4 : lite ? 5 : 6;
      if (!long) { taper('ivory', root, tip, r, 0.008, seg); return; }
      const bend = root.clone().lerp(tip, 0.55).addScaledVector(fwd, 0.22 * HS);
      taper('ivory', root, bend, r, r * 0.66, seg);
      taper('ivory', bend, tip, r * 0.66, 0.008, seg);
    };
    const sheet = (a: THREE.Vector3, b: THREE.Vector3, c2: THREE.Vector3, d: THREE.Vector3, into: GeoBuilder = mouth): void => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c2, d].flatMap((v) => [v.x, v.y, v.z]), 3));
      g.setIndex([0, 1, 2, 2, 1, 3, 0, 2, 1, 2, 3, 1]);
      into.add(g);
      g.dispose();
    };
    /** The palate at depth z and a share u (-1..1) of its half width: arched, highest down the middle. */
    const palate = (u: number, z: number): THREE.Vector3 => { const k = (-0.6 - z) / 4; return H(u * (1.15 - 0.53 * k), -0.62 + 0.32 * k + 0.2 * (1 - u * u) * (1 - 0.5 * k), z); };
    const bands = [[-0.6, -1.8, gullet], [-1.8, -3.2, mouth], [-3.2, -4.6, gum]] as const;
    for (const [z0, z1, g] of bands) for (const [u0, u1] of [[-1, -0.45], [-0.45, 0.45], [0.45, 1]] as const) sheet(palate(u0, z0), palate(u1, z0), palate(u0, z1), palate(u1, z1), g);
    sheet(J(-0.85, -0.78, -0.6), J(0.85, -0.78, -0.6), J(-0.42, -0.84, -4.0), J(0.42, -0.84, -4.0));
    sheet(J(-1.0, -0.76, -0.55), J(1.0, -0.76, -0.55), H(-1.15, -0.55, -0.55), H(1.15, -0.55, -0.55), gullet);
    // the ridges of the palate, bent with its arch
    for (let k = 0; k < 4; k++) { const z = -1.7 - k * 0.7; const a = palate(-0.86, z); const b = palate(0, z - 0.2); const c2 = palate(0.86, z); for (const [p, q] of [[a, b], [b, c2]] as const) limb('dragonRed', p, q, 0.08, 0.07); }
    for (let k = -2; k <= 2; k++) { fang(H(k * 0.2, -0.08, -4.8), H(k * 0.2, -0.5, -4.88), 0.072); fang(J(k * 0.19, -1.02, -4.12), J(k * 0.19, -0.64, -4.18), 0.068); }
    // the rounded forms of the muzzle: its blunt end, the full cheeks behind the jaws and the knuckled ridge down the snout
    const round = (layer: LayerId, paint: PaintName, at: THREE.Vector3, rx: number, ry: number, rz: number): void => {
      const ball = new THREE.SphereGeometry(1, lite === 2 ? 6 : lite ? 8 : 11, lite === 2 ? 4 : lite ? 5 : 7);
      draw.at(layer, paint, at.x, at.z).add(ball, new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeRotationY(yaw)), new THREE.Vector3(rx * HS, ry * HS, rz * HS)));
      ball.dispose();
    };
    round(L.scales, 'dragonJade', H(0, 0.46, -4.45), 0.96, 0.46, 0.62);
    for (const m of [-1, 1]) round(L.scales, 'dragonJade', H(m * 1.22, 0.12, -0.62), 0.74, 0.7, 1.02);
    for (let k = 0; k < 4; k++) round(L.plain, 'dragonGold', H(0, 1.66 - k * 0.2, -1.5 - k * 0.7), 0.3 - k * 0.035, 0.22 - k * 0.025, 0.36 - k * 0.035);
    // the tongue lolls out
    loft(draw, jm, L.plain, 'dragonRed', ([[-1.0, 0.34, -0.8], [-2.6, 0.33, -0.7], [-3.9, 0.24, -0.66], [-4.6, 0.16, -0.46], [-5.0, 0.05, -0.18]] as const).map(([z, w, y]) => ({ z, pts: [[w, y], [w * 0.5, y + 0.1], [0, y + 0.05], [-w * 0.5, y + 0.1], [-w, y], [0, y - 0.09], [w, y]] as Section['pts'] })));
    // the lips and the ridge of the snout edged in gold, so the muzzle's shape reads against the dark
    for (const m of [-1, 1] as const) {
      limb('dragonGold', H(m * 1.82, -0.42, -0.9), H(m * 1.12, -0.28, -2.5), 0.2); limb('dragonGold', H(m * 1.12, -0.28, -2.5), H(m * 1.04, -0.2, -4.35), 0.2); limb('dragonGold', H(m * 1.04, -0.2, -4.35), H(m * 0.5, -0.04, -4.95), 0.2);
      line(seam, J(m * 1.22, -0.64, 0.5), J(m * 0.98, -0.93, -2.0), 0.09); line(seam, J(m * 0.98, -0.93, -2.0), J(m * 0.62, -0.95, -4.22), 0.09);
    }
    limb('dragonGold', H(0, 1.72, -1.0), H(0, 1.1, -2.5), 0.24); limb('dragonGold', H(0, 1.1, -2.5), H(0, 0.97, -4.3), 0.2);
    for (const m of [-1, 1] as const) {
      // great round eyes: a gold iris with an upright black slit, ringed in dark, under a heavy brow
      const socket = H(m * 1.34, 1.0, -1.98);
      draw.at(L.plain, 'black', socket.x, socket.z).sphereAt(socket.x, socket.y, socket.z, 0.52 * HS, 0.48 * HS, 0.52 * HS, 12, 8);
      const e = H(m * 1.4, 1.0, -2.2);
      kit.emissive('#ffd531', 1.75, h.p.x, h.p.z).sphereAt(e.x, e.y, e.z, 0.38 * HS, 0.35 * HS, 0.38 * HS, 12, 8);
      limb('black', H(m * 1.47, 0.74, -2.6), H(m * 1.47, 1.26, -2.6), 0.13, 0.08);
      // the heavy brow: a rounded arch over the eye, thickest above it, with a gold roll along its crest and a curl at its end
      const parts = lite === 2 ? 4 : lite ? 6 : 9;
      const sides = lite === 2 ? 5 : lite ? 6 : 7;
      sweep('dragonRed', [H(m * 0.3, 1.5, -2.72), H(m * 1.02, 1.86, -2.62), H(m * 1.7, 1.82, -2.06), H(m * 2.16, 1.46, -1.3)], 0.3, 0.2, parts, sides);
      sweep('dragonGold', [H(m * 0.34, 1.82, -2.72), H(m * 1.08, 2.22, -2.52), H(m * 1.82, 2.12, -1.9), H(m * 2.42, 1.72, -1.02), H(m * 2.5, 2.2, -0.7)], 0.13, 0.025, parts, sides - 2);
      round(L.plain, 'dragonRed', H(m * 0.32, 1.52, -2.72), 0.3, 0.3, 0.3);
      // nostrils on the snout
      const nz = H(m * 0.55, 0.78, -4.7);
      draw.at(L.plain, 'dragonGold', nz.x, nz.z).sphereAt(nz.x, nz.y, nz.z, 0.3 * HS, 0.24 * HS, 0.3 * HS, 8, 6);
      const hole = H(m * 0.58, 0.8, -4.96);
      draw.at(L.plain, 'black', hole.x, hole.z).sphereAt(hole.x, hole.y, hole.z, 0.12 * HS, 0.12 * HS, 0.1 * HS, 6, 4);
      // antlers: bone and gold, two tines each side sweeping back, only their tips lit
      limb('dragonGold', H(m * 0.9, 1.55, -0.2), H(m * 1.9, 3.1, 1.2), 0.34);
      limb('dragonGold', H(m * 1.9, 3.1, 1.2), H(m * 1.75, 4.5, 3.0), 0.23);
      limb('dragonGold', H(m * 1.9, 3.1, 1.2), H(m * 3.0, 3.8, 1.5), 0.19);
      limb('dragonGold', H(m * 1.82, 3.9, 2.15), H(m * 2.7, 4.9, 2.5), 0.15);
      for (const [a, b] of [[H(m * 1.75, 4.5, 3.0), H(m * 1.7, 5.0, 3.6)], [H(m * 3.0, 3.8, 1.5), H(m * 3.6, 4.2, 1.65)], [H(m * 2.7, 4.9, 2.5), H(m * 3.1, 5.45, 2.65)]] as const) line(gold, a, b, 0.1);
      // long thin whiskers from the snout, streaming back along the body in a loose wave
      const w = [H(m * 0.95, 0.35, -4.6), H(m * 2.2, 0.95, -4.7), H(m * 3.1, 0.45, -3.2), H(m * 3.9, 0.95, -1.5), H(m * 4.2, 0.35, 0.4), H(m * 5.0, 0.7, 2.2), H(m * 5.3, 0.1, 4.2)];
      sweep('dragonGold', w, 0.095, 0.014, lite === 2 ? 10 : lite ? 16 : 24, lite === 2 ? 4 : 5);
      tipGlow.sphereAt(w[6]!.x, w[6]!.y, w[6]!.z, 0.16, 0.16, 0.16, 6, 4);
      // teeth in both jaws, the fangs long
      for (let k = 0; k < 6; k++) {
        const x = m * (0.98 - k * 0.08); const z = -2.3 - k * 0.5;
        const gum = -0.14 + Math.max(0, -4.3 - z) * 0.3;
        fang(H(x, gum, z), H(x * 0.96, -0.7 - (k === 4 ? 0.66 : 0), z - 0.08), 0.1 + (k === 4 ? 0.065 : 0), k === 4);
        const low = Math.max(z + 0.1, -4.2 - k * 0.02);
        fang(J(x * 0.88, -1.02, low), J(x * 0.86, -0.48 + (k === 5 ? 0.5 : 0), low - 0.06), 0.088 + (k === 5 ? 0.05 : 0), k === 5);
      }
      // the mane: curling locks raked back behind the cheeks, lit at the tips, and a beard under the jaw
      const locks = lite === 2 ? 2 : 3;
      for (let k = 0; k < 6; k++) {
        const y = 1.35 - k * 0.5; const far = 2.35 + (k % 2) * 0.5;
        const end = H(m * far, y + 0.55, 2.05);
        sweep(k % 2 ? 'dragonGold' : 'dragonRed', [H(m * 1.3, y, 0.35), H(m * (far - 0.15), y - 0.28, 1.05), end], 0.21, 0.025, locks + 1, 4);
        if (k % 2 === 0) line(seam, H(m * (far - 0.08), y + 0.34, 1.8), H(m * (far + 0.16), y + 1.0, 2.7), 0.05, 0.09);
        else line(fin, H(m * (far - 0.15), y - 0.12, 1.2), end, 0.05, 0.08);
      }
      for (let k = 0; k < 3; k++) sweep(k % 2 ? 'dragonRed' : 'dragonGold', [J(m * (0.34 + k * 0.28), -1.5, -2.6 + k * 1.0), J(m * (0.44 + k * 0.38), -2.2 - k * 0.16, -2.2 + k * 1.0), J(m * (0.58 + k * 0.46), -2.35 - k * 0.2, -1.2 + k * 1.0)], 0.11, 0.012, locks, 4);
    }
    // the ribs across the chin plates
    for (let k = 0; k < (lite === 2 ? 4 : 7); k++) {
      const z = 0.3 - k * (lite === 2 ? 1.2 : 0.68); const t = Math.min(1, Math.max(0, (0.8 - z) / 5)); const w = (1.2 - 0.6 * t) * 0.5;
      const y = z > -2 ? -1.43 - 0.15 * Math.min(1, (0.8 - z) / 1.4) : -1.58 + 0.1 * ((-2 - z) / 2.2);
      for (const m of [-1, 1]) limb('dragonRed', J(m * (w + 0.05), y - 0.08, z + 0.12), J(0, y - 0.29, z - 0.1), 0.09, 0.08);
    }
    // the tail's tuft: a gilt collar, long locks curling off the tip in every direction and short lit streamers between them
    {
      const tail = frames[N]!; const before = frames[N - 1]!;
      const out = (along: number, across: number, lift: number): THREE.Vector3 => tail.p.clone().addScaledVector(tail.t, along).addScaledVector(tail.s, across).addScaledVector(tail.u, lift);
      taper('dragonGold', before.p.clone().lerp(tail.p, 0.55), out(0.7, 0, 0), (tail.r * 1.35) / HS, (tail.r * 0.9) / HS, 8, 'bottom');
      const locks = lite === 2 ? 5 : 8;
      for (let k = 0; k < locks; k++) {
        const a = (k / locks) * TAU + 0.35; const cx = Math.cos(a); const cy = Math.sin(a);
        const long = 4.6 + (k % 3) * 1.1;
        sweep(k % 2 ? 'dragonRed' : 'dragonGold', [out(0.3, cx * 0.45, cy * 0.45), out(long * 0.45, cx * 1.55, cy * 1.35), out(long * 0.8, cx * 1.7, cy * 1.3 + 0.5), out(long, cx * 1.25, cy * 0.9 + 1.5)], 0.2, 0.012, lite === 2 ? 3 : 5, 4);
        const b = a + Math.PI / locks; const bx = Math.cos(b); const by = Math.sin(b); const short = 2.5 + (k % 2) * 0.9;
        const m0 = out(0.5, bx * 0.35, by * 0.35); const m1 = out(short * 0.62, bx * 1.0, by * 0.9); const m2 = out(short, bx * 0.95, by * 0.75 + 0.55);
        const flame = k % 2 ? gold : fin;
        bar(flame, m0.x, m0.y, m0.z, m1.x, m1.y, m1.z, 0.13, 0.2); bar(flame, m1.x, m1.y, m1.z, m2.x, m2.y, m2.z, 0.08, 0.11);
      }
    }
    // the pearl it has caught, held up in its right forepaw clear of the face, ringed with little flames
    {
      const f = frames[Math.round(N * 0.17)]!;
      const at = f.p.clone().addScaledVector(f.s, -(f.r * 0.8 + 3.0)).addScaledVector(f.t, -3.6).add(new THREE.Vector3(0, -2.6, 0));
      kit.emissive('#ffc46a', 1.2, at.x, at.z).sphereAt(at.x, at.y, at.z, 1.15, 1.15, 1.15, 12, 8);
      for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; bar(fin, at.x + f.s.x * Math.cos(a) * 1.4, at.y + Math.sin(a) * 1.4, at.z + f.s.z * Math.cos(a) * 1.4, at.x + f.s.x * Math.cos(a) * 2.0, at.y + Math.sin(a) * 2.0, at.z + f.s.z * Math.cos(a) * 2.0, 0.14, 0.14); }
    }
    ctx.lights.add({ x: h.p.x, y: h.p.y - 10.5, z: h.p.z, color: '#e7b4e4', intensity: 340, distance: 52 });
    // and a warm one before the face, off to one side and below, so the muzzle, jaws and brows are modelled by it
    const lamp0 = H(2.6, -0.6, -7.0);
    ctx.lights.add({ x: lamp0.x, y: lamp0.y, z: lamp0.z, color: '#ffd9a0', intensity: 420, distance: 34 });
  }

  // a light over the foyer so the way out is the brightest thing of the last stretch
  const fo = frameAt(ctx, r.branch, foyerS - 12, 0, 7);
  ctx.lights.add({ x: fo.x, y: fo.y, z: fo.z, color: '#ffe0a8', intensity: 520, distance: 52 });
};
