/**
 * Start Bay: Mediterranean building kit shared by the cliff villas, the waterfront row, the harbor master and the
 * chapel / bell tower. Everything is modelled in a local frame (x right, y up from the floor, -z = the facade that faces
 * the water) and merged into the start bay's static builders: whitewashed `plaster` walls, `terracotta` roofs (hipped,
 * gabled, barrel-vaulted, domed), blue shutters and doors, arched loggias, balconies, chimneys, pergolas with
 * bougainvillea, awnings and outdoor stairways. Detail is gated by `lod` so upper cliff rows stay cheap.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import { CHUNK_X, CHUNK_Z, Env, Frame, TAU, archProfile, facade, quad, strut } from './startBayCommon';
import { cypress, olive, shrub, type Plot } from './worldFlora';
import { P, paintAt, type PaintIndex } from './worldPaint';

export type RoofKind = 'flat' | 'hip' | 'gable' | 'barrel' | 'dome';

export interface HouseSpec {
  w: number; d: number; floors: number;
  roof: RoofKind;
  /** 0.25 .. 1: how much small detail to add. */
  lod: number;
  /** door position along the facade, -1 .. 1 */
  door: number;
  balcony: boolean; chimney: boolean; pergola: boolean; stairs: boolean; awning: boolean; loggia: boolean;
  /** shutter / door colour: 0 turquoise, 1 timber, 2 slate */
  paint: number;
  awningColor: 0 | 1;
  /** limewash tint of the walls (absent: plain white plaster) */
  wall?: PaintIndex;
  /** painted roof tiles (absent: the library terracotta) */
  tiles?: PaintIndex;
  /** a set-back upper room over the roof terrace */
  upper?: boolean;
}

/** The start bay's painted builder for a palette entry. */
export const painted = (env: Env, index: PaintIndex): GeoBuilder => paintAt(env.ctx, index, CHUNK_X, CHUNK_Z);
/** Dressing anchor of the start bay. */
export const plot = (env: Env): Plot => ({ ctx: env.ctx, x: CHUNK_X, z: CHUNK_Z });

const FLOOR_H = 3.0;

/** Hipped roof: 4 flat terracotta faces + ridge cap; eave at y, rising `rise` to a ridge. */
export function hipRoof(env: Env, F: Frame, w: number, d: number, y: number, rise: number, ov: number, cap = true, fascia = true, tiles?: GeoBuilder): void {
  const g = tiles ?? env.g('terracotta');
  const w2 = w / 2 + ov;
  const d2 = d / 2 + ov;
  const rl = Math.max(0.15, w2 - d2 * 0.9);
  quad(g, F, w2, y, -d2, -w2, y, -d2, -rl, y + rise, 0, rl, y + rise, 0);
  quad(g, F, -w2, y, d2, w2, y, d2, rl, y + rise, 0, -rl, y + rise, 0);
  quad(g, F, w2, y, d2, w2, y, -d2, rl, y + rise, 0, rl, y + rise, 0);
  quad(g, F, -w2, y, -d2, -w2, y, d2, -rl, y + rise, 0, -rl, y + rise, 0);
  // eave fascia keeps the underside closed when seen from below
  if (fascia) env.g('plaster').box(F.m(0, y - 0.1, 0, w + 2 * ov - 0.05, 0.2, d + 2 * ov - 0.05));
  if (cap) g.box(F.m(0, y + rise + 0.05, 0, rl * 2 + 0.3, 0.16, 0.22));
}

/** Gable roof (ridge along x): two terracotta planes and plaster gable triangles. */
export function gableRoof(env: Env, F: Frame, w: number, d: number, y: number, rise: number, ov: number, tiles?: GeoBuilder, wall?: GeoBuilder): void {
  const g = tiles ?? env.g('terracotta');
  const p = wall ?? env.g('plaster');
  const w2 = w / 2 + ov;
  const d2 = d / 2 + ov;
  quad(g, F, w2, y, -d2, -w2, y, -d2, -w2, y + rise, 0, w2, y + rise, 0);
  quad(g, F, -w2, y, d2, w2, y, d2, w2, y + rise, 0, -w2, y + rise, 0);
  const hx = w / 2;
  const hd = d / 2;
  const apex = rise * (hd / d2);
  quad(p, F, hx, y, hd, hx, y, -hd, hx, y + apex, 0, hx, y + apex, 0);
  quad(p, F, -hx, y, -hd, -hx, y, hd, -hx, y + apex, 0, -hx, y + apex, 0);
  g.box(F.m(0, y + rise + 0.04, 0, w2 * 2 + 0.1, 0.14, 0.24));
}

/** Barrel-vault roof (axis along x) with plaster end caps. */
export function barrelRoof(env: Env, F: Frame, w: number, d: number, y: number, ov: number, ribs = true, tiles?: GeoBuilder, wall?: GeoBuilder): void {
  const g = tiles ?? env.g('terracotta');
  const R = d / 2 + ov;
  const rise = R * 0.62;
  const n = 7;
  const pts = new Float32Array(2 * (n + 1) * 3);
  for (let i = 0; i < 2; i++) {
    const x = (i === 0 ? -1 : 1) * (w / 2 + ov);
    for (let j = 0; j <= n; j++) {
      const th = (j / n) * Math.PI;
      const k = (i * (n + 1) + j) * 3;
      pts[k] = x; pts[k + 1] = y + rise * Math.sin(th); pts[k + 2] = -R * Math.cos(th);
    }
  }
  g.grid(2, n + 1, pts, {}, F.base);
  const prof: number[] = [];
  for (let j = 0; j <= n; j++) {
    const th = (j / n) * Math.PI;
    prof.push(-(d / 2) * Math.cos(th) * 0.98, (rise - 0.08) * Math.sin(th) * 0.98);
  }
  (wall ?? env.g('plaster')).prism(F.m(0, y, 0, 1, 1, 1, Math.PI / 2), prof, w);
  // terracotta ribs along the vault
  if (ribs) for (let k = 1; k < 4; k++) g.box(F.m(-w / 2 - ov + (k / 4) * (w + 2 * ov), y + rise + 0.03, 0, 0.1, 0.1, R * 0.3));
}

/** Dome on a drum: terracotta, or the blue chapel dome when `blue`. */
export function domeRoof(env: Env, F: Frame, r: number, y: number, blue: boolean, seg: number): void {
  env.g('plaster').cyl(F.m(0, y, 0), r * 0.98, r * 0.98, 0.7, seg, 'none');
  env.g(blue ? 'canvasCyan' : 'terracotta').sphere(F.m(0, y + 0.7, 0, r, r * 0.82, r), seg, Math.max(3, Math.round(seg / 3)), 0, Math.PI / 2);
  env.g('canvasGold').cyl(F.m(0, y + 0.7 + r * 0.82 - 0.05, 0), 0.07, 0.03, 0.75, 4, 'none');
  env.g('canvasGold').box(F.m(0, y + 0.7 + r * 0.82 + 0.45, 0, 0.35, 0.06, 0.06));
}

function paintMaterial(p: number): 'canvasCyan' | 'timber' | 'paintedSteel' {
  return p === 0 ? 'canvasCyan' : p === 1 ? 'timber' : 'paintedSteel';
}

/** One facade's windows with shutters (ground floor skips the door slot). */
function windowsFront(env: Env, F: Frame, o: HouseSpec, rnd: () => number): void {
  const glass = env.g('glass');
  const shut = env.g(paintMaterial(o.paint));
  const doorX = o.door * (o.w / 2 - 1.2);
  const n = Math.max(1, Math.min(3, Math.floor((o.w - 0.6) / 2.6)));
  for (let f = 0; f < o.floors; f++) {
    for (let i = 0; i < n; i++) {
      const x = -o.w / 2 + (o.w / n) * (i + 0.5);
      if (f === 0 && Math.abs(x - doorX) < 1.5) continue;
      if (rnd() < 0.12) continue;
      const y = f * FLOOR_H + 1.75;
      facade(glass, F, 0, -1, x, y, -o.d / 2, 0.8, 1.2, 0.03);
      if (o.lod > 0.7) {
        facade(shut, F, 0, -1, x - 0.62, y, -o.d / 2, 0.42, 1.2, 0.045);
        facade(shut, F, 0, -1, x + 0.62, y, -o.d / 2, 0.42, 1.2, 0.045);
      }
    }
  }
}

function door(env: Env, F: Frame, o: HouseSpec): void {
  const doorX = o.door * (o.w / 2 - 1.2);
  const mat = env.g(paintMaterial(o.paint));
  if (o.lod > 0.75) mat.prism(F.m(doorX, 0, -o.d / 2 - 0.05), archProfile(1.0, 1.55, 3), 0.1);
  else facade(mat, F, 0, -1, doorX, 1.1, -o.d / 2, 1.0, 2.2, 0.04);
}

function balcony(env: Env, F: Frame, o: HouseSpec, rnd: () => number): void {
  if (o.floors < 2) return;
  const bw = Math.min(o.w * 0.6, 4.2);
  const bx = (rnd() - 0.5) * (o.w - bw - 0.6);
  const y = FLOOR_H;
  const dz = -o.d / 2 - 0.85;
  env.g('limestone').box(F.m(bx, y - 0.08, dz, bw, 0.16, 1.7));
  const rail = env.g('paintedSteel');
  const e = -o.d / 2 - 1.7;
  quad(rail, F, bx - bw / 2, y, e, bx + bw / 2, y, e, bx + bw / 2, y + 0.95, e, bx - bw / 2, y + 0.95, e);
  quad(rail, F, bx + bw / 2, y, e, bx - bw / 2, y, e, bx - bw / 2, y + 0.95, e, bx + bw / 2, y + 0.95, e);
  for (const sx of [-1, 1]) {
    const x = bx + sx * bw / 2;
    quad(rail, F, x, y, -o.d / 2, x, y, e, x, y + 0.95, e, x, y + 0.95, -o.d / 2);
    quad(rail, F, x, y, e, x, y, -o.d / 2, x, y + 0.95, -o.d / 2, x, y + 0.95, e);
  }
}

function pergola(env: Env, F: Frame, rnd: () => number, y: number, x: number, z: number, pw: number, pd: number): void {
  const timber = env.g('timber');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) timber.cyl(F.m(x + sx * pw / 2, y, z + sz * pd / 2), 0.07, 0.07, 2.4, 4, 'none');
  for (const k of [0, 3]) timber.box(F.m(x, y + 2.42, z - pd / 2 + (k / 3) * pd, pw + 0.4, 0.08, 0.1));
  timber.box(F.m(x, y + 2.5, z, 0.1, 0.07, pd + 0.2));
  const fol = env.g('foliage');
  fol.sphere(F.m(x + (rnd() - 0.5) * 0.4, y + 2.62, z, pw * 0.5, 0.26, pd * 0.45), 5, 2);
}

function awning(env: Env, F: Frame, o: HouseSpec): void {
  const g = env.g(o.awningColor === 0 ? 'canvasCyan' : 'canvasGold');
  const doorX = o.door * (o.w / 2 - 1.2);
  const aw = Math.min(o.w - 0.4, 3.2);
  const x = Math.abs(doorX) < o.w / 2 - 2 ? doorX : 0;
  const z0 = -o.d / 2;
  const z1 = z0 - 1.5;
  quad(g, F, x + aw / 2, 2.55, z0, x - aw / 2, 2.55, z0, x - aw / 2, 2.1, z1, x + aw / 2, 2.1, z1);
  quad(g, F, x - aw / 2, 2.1, z1, x + aw / 2, 2.1, z1, x + aw / 2, 2.55, z0, x - aw / 2, 2.55, z0);
}

/** Outdoor stairway descending along local -z from (x, 0, z) toward the street (stepped prism on a masonry plinth). */
export function sideStairs(env: Env, F: Frame, x: number, z: number, steps: number, width: number, stepH = 0.2, stepD = 0.32): void {
  const L = steps * stepD;
  const base = steps * stepH + 1.6;
  const poly: number[] = [0, -base, L, -base];
  for (let i = steps - 1; i >= 0; i--) poly.push((i + 1) * stepD, -i * stepH, i * stepD, -i * stepH);
  env.g('limestone').prism(F.m(x, 0, z, 1, 1, 1, Math.PI / 2), poly, width);
}

/** Whole building. Frame origin: floor level at the footprint centre. */
export function buildHouse(env: Env, F: Frame, o: HouseSpec, rnd: () => number): void {
  const plaster = o.wall === undefined ? env.g('plaster') : painted(env, o.wall);
  const tiles = o.tiles === undefined ? undefined : painted(env, o.tiles);
  const lime = env.g('limestone');
  const h = o.floors * FLOOR_H;
  plaster.box(F.m(0, h / 2, 0, o.w, h, o.d));
  if (o.lod > 0.75 && (o.roof === 'flat' || o.roof === 'dome')) lime.box(F.m(0, h - 0.07, 0, o.w + 0.22, 0.16, o.d + 0.22));
  // corner quoins / base band give the white walls a relief
  if (o.lod > 0.85) lime.box(F.m(0, 0.28, 0, o.w + 0.14, 0.5, o.d + 0.14));
  windowsFront(env, F, o, rnd);
  door(env, F, o);
  // side wall windows on the first corner facing the street
  if (o.lod > 0.9) {
    const glass = env.g('glass');
    for (let f = 0; f < o.floors; f++) {
      facade(glass, F, 1, 0, o.w / 2, f * FLOOR_H + 1.75, 0, 0.8, 1.2, 0.03);
      facade(glass, F, -1, 0, -o.w / 2, f * FLOOR_H + 1.75, 0, 0.8, 1.2, 0.03);
    }
  }
  if (o.balcony && o.lod > 0.65) balcony(env, F, o, rnd);
  if (o.awning && o.lod > 0.55) awning(env, F, o);
  if (o.loggia && o.lod > 0.8 && o.w > 6) {
    // arched loggia: three dark arch openings recessed into the upper floor, with limestone columns between
    const glass = env.g('glass');
    const y = (o.floors - 1) * FLOOR_H + 0.3;
    for (let i = -1; i <= 1; i++) glass.prism(F.m(i * 1.6, y, -o.d / 2 - 0.04, 1, 1, 1), archProfile(1.2, 1.2, 4), 0.06);
    for (const x of [-2.4, -0.8, 0.8, 2.4]) lime.cyl(F.m(x, y, -o.d / 2 - 0.1), 0.1, 0.1, 1.6, 4, 'none');
  }
  switch (o.roof) {
    case 'hip': hipRoof(env, F, o.w, o.d, h, Math.min(2.6, o.d * 0.45), 0.35, o.lod > 0.5, o.lod > 0.6, tiles); break;
    case 'gable': gableRoof(env, F, o.w, o.d, h, Math.min(2.4, o.d * 0.42), 0.3, tiles, plaster); break;
    case 'barrel': barrelRoof(env, F, o.w, o.d, h, 0.2, o.lod > 0.85, tiles, plaster); break;
    case 'dome': {
      if (o.lod > 0.5) lime.box(F.m(0, h + 0.1, 0, o.w + 0.25, 0.22, o.d + 0.25));
      domeRoof(env, F, Math.min(o.w, o.d) * 0.46, h + 0.2, rnd() < 0.3, o.lod > 0.6 ? 8 : 6);
      break;
    }
    default: {
      // flat roof terrace: solid parapet block with a limestone cap, sunshade and potted plants
      plaster.box(F.m(0, h + 0.3, 0, o.w + 0.05, 0.6, o.d + 0.05));
      if (o.lod > 0.55) lime.box(F.m(0, h + 0.64, 0, o.w + 0.28, 0.1, o.d + 0.28));
      if (o.lod > 0.5) {
        // sunshade stretched between the roof and a mast: one canvas quad on a slim pole
        const aw = env.g(o.awningColor === 0 ? 'canvasCyan' : 'canvasGold');
        const px = o.w * 0.18;
        strut(env.g('paintedSteel'), F, px, h + 0.6, 0, px, h + 2.3, 0, 0.05);
        quad(aw, F, px + 1.6, h + 1.6, o.d * 0.3, px - 1.6, h + 1.6, o.d * 0.3, px - 1.6, h + 2.3, -o.d * 0.3, px + 1.6, h + 2.3, -o.d * 0.3);
        painted(env, rnd() < 0.5 ? P.bougain : P.leafMaquis).sphere(F.m(o.w * 0.3, h + 0.85, -o.d * 0.25, 0.4, 0.34, 0.4), 5, 2);
      }
    }
  }
  if (o.upper && o.roof === 'flat') {
    // a set-back upper room: its own tint, window, door and a small roof, so no two silhouettes match
    const uw = o.w * (0.44 + rnd() * 0.18);
    const ux = (rnd() < 0.5 ? -1 : 1) * (o.w - uw) / 2;
    const ud = o.d * 0.72;
    const uz = (o.d - ud) / 2;
    const uh = 2.5 + rnd() * 0.7;
    const U = new Frame();
    U.base.copy(F.m(ux, h + 0.6, uz));
    const w2 = painted(env, rnd() < 0.55 ? P.white : rnd() < 0.5 ? P.cream : P.peach);
    w2.box(U.m(0, uh / 2, 0, uw, uh, ud));
    facade(env.g('glass'), U, 0, -1, -uw * 0.18, 1.35, -ud / 2, 0.72, 1.05, 0.03);
    facade(painted(env, P.blue), U, 0, -1, uw * 0.24, 1.0, -ud / 2, 0.78, 1.95, 0.035);
    if (rnd() < 0.6) hipRoof(env, U, uw, ud, uh, 1.1, 0.22, false, false, tiles);
    else w2.box(U.m(0, uh + 0.12, 0, uw + 0.2, 0.28, ud + 0.2));
  }
  if (o.chimney && o.roof !== 'dome') {
    const cx = (rnd() < 0.5 ? -1 : 1) * o.w * 0.28;
    const roofH = o.roof === 'flat' ? 0.6 : o.roof === 'hip' ? 1.1 : 1.5;
    plaster.box(F.m(cx, h + roofH + 0.55, o.d * 0.12, 0.55, 1.5, 0.55));
    if (o.lod > 0.7) env.g('terracotta').box(F.m(cx, h + roofH + 1.35, o.d * 0.12, 0.72, 0.14, 0.72));
  }
  if (o.pergola && o.lod > 0.7) pergola(env, F, rnd, 0, o.w * 0.18, -o.d / 2 - 1.8, 2.6, 2.0);
  if (o.stairs && o.lod > 0.7) sideStairs(env, F, o.w / 2 + 0.6, -o.d / 2 - 0.6, 5, 1.2);
}

/** Cypress, umbrella pine, olive or shrub standing on the terrain at (x, z). */
export function tree(env: Env, x: number, z: number, kind: 'cypress' | 'pine' | 'olive' | 'shrub', sc: number, rnd: () => number): void {
  const h = env.ground(x, z);
  if (h !== h) return;
  const at = plot(env);
  if (kind === 'cypress') cypress(at, x, h - 0.15, z, 5.6 * sc + 1.2, rnd);
  else if (kind === 'olive') olive(at, x, h, z, sc, rnd);
  else if (kind === 'shrub') shrub(at, x, h - 0.1, z, 1.15 * sc, rnd);
  else {
    const F = new Frame(x, h - 0.15, z, rnd() * TAU);
    painted(env, P.bark).cyl(F.m(0, 0, 0, sc, sc, sc, 0, 0.12, 0.08), 0.24, 0.13, 4.4, 4, 'none');
    const crown = painted(env, P.leafDark);
    crown.sphere(F.m(0.3 * sc, 4.7 * sc, 0, 2.6 * sc, 0.85 * sc, 2.4 * sc), 7, 3);
    crown.sphere(F.m(-0.9 * sc, 4.0 * sc, 0.5 * sc, 1.6 * sc, 0.6 * sc, 1.5 * sc), 6, 3);
  }
}

// ───────────────────────────── landmarks: chapel and bell tower ─────────────────────────────

/** Whitewashed Greek-style chapel: nave with a gabled terracotta roof, apse, blue dome, bell gable and a cross. */
export function buildChapel(env: Env, F: Frame): void {
  const plaster = env.g('plaster');
  const lime = env.g('limestone');
  const brass = env.g('canvasGold');
  const nw = 6.6;
  const nd = 10.4;
  const nh = 5.2;
  plaster.box(F.m(0, nh / 2, 0, nw, nh, nd));
  lime.box(F.m(0, 0.3, 0, nw + 0.3, 0.6, nd + 0.3));
  lime.box(F.m(0, nh - 0.08, 0, nw + 0.3, 0.2, nd + 0.3));
  // gabled roof, ridge along z (the nave axis): rotate the helper by 90 degrees
  const R = new Frame();
  R.base.copy(F.m(0, 0, 0, 1, 1, 1, Math.PI / 2));
  gableRoof(env, R, nd, nw, nh, 1.9, 0.35);
  // apse (half drum) at the back with a conical terracotta roof
  plaster.cyl(F.m(0, 0, nd / 2 + 0.4), nw * 0.34, nw * 0.34, nh - 0.9, 8, 'none');
  env.g('terracotta').cyl(F.m(0, nh - 0.9, nd / 2 + 0.4), nw * 0.38, 0.1, 1.6, 8, 'both');
  // dome over the crossing (blue) with drum windows
  const D = new Frame();
  D.base.copy(F.m(0, nh + 1.6, -nd * 0.12));
  plaster.cyl(D.m(0, 0, 0), 1.7, 1.7, 1.1, 10, 'none');
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + 0.4;
    env.g('glass').box(D.m(Math.cos(a) * 1.72, 0.55, Math.sin(a) * 1.72, 0.1, 0.55, 0.3, -a));
  }
  domeRoof(env, D, 1.8, 1.1, true, 10);
  // facade: arched door, round window, bell gable (espadana) with a bronze bell
  const door = env.g('canvasCyan');
  door.prism(F.m(0, 0, -nd / 2 - 0.05), archProfile(1.6, 2.1, 5), 0.12);
  env.g('glass').cyl(F.m(0, nh - 1.1, -nd / 2 - 0.08, 1, 1, 0.05, 0, Math.PI / 2, 0), 0.45, 0.45, 1, 10, 'both');
  lime.box(F.m(0, 0.12, -nd / 2 - 0.7, 3.2, 0.24, 1.2));
  plaster.box(F.m(0, nh + 0.9, -nd / 2 + 0.25, 2.0, 1.8, 0.5));
  env.g('glass').prism(F.m(0, nh + 0.15, -nd / 2 - 0.02), archProfile(0.7, 0.7, 4), 0.06);
  env.g('bronze').sphere(F.m(0, nh + 0.7, -nd / 2 + 0.25, 0.22, 0.28, 0.22), 6, 4);
  lime.prism(F.m(0, nh + 1.8, -nd / 2 + 0.25, 1, 1, 1), [-1.2, 0, 1.2, 0, 0, 0.9], 0.55);
  brass.box(F.m(0, nh + 3.0, -nd / 2 + 0.25, 0.1, 0.9, 0.08));
  brass.box(F.m(0, nh + 3.25, -nd / 2 + 0.25, 0.5, 0.1, 0.08));
  // buttresses
  for (const sx of [-1, 1]) for (const z of [-3, 0, 3]) lime.box(F.m(sx * (nw / 2 + 0.2), 1.6, z, 0.4, 3.2, 0.6));
}

/** Campanile: stepped shaft with string courses, arched belfry with bells, terracotta pyramid and a cross. */
export function buildBellTower(env: Env, F: Frame): void {
  const plaster = env.g('plaster');
  const lime = env.g('limestone');
  const w = 4.4;
  const h1 = 11.5;
  plaster.box(F.m(0, h1 / 2, 0, w, h1, w));
  lime.box(F.m(0, 0.5, 0, w + 0.5, 1.0, w + 0.5));
  for (const y of [3.6, 7.2, h1 - 0.1]) lime.box(F.m(0, y, 0, w + 0.3, 0.22, w + 0.3));
  // narrow slit windows
  for (const [nx, nz] of [[0, -1], [0, 1], [1, 0], [-1, 0]] as const) {
    for (const y of [2.2, 5.4]) facade(env.g('glass'), F, nx, nz, nx * w / 2, y, nz * w / 2, 0.4, 1.1, 0.03);
  }
  // belfry: slimmer drum with one arched opening per side and a bell
  const bw = w - 0.7;
  const bh = 3.2;
  plaster.box(F.m(0, h1 + bh / 2, 0, bw, bh, bw));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) lime.box(F.m(sx * (bw / 2), h1 + bh / 2, sz * (bw / 2), 0.4, bh, 0.4));
  for (const [nx, nz] of [[0, -1], [0, 1], [1, 0], [-1, 0]] as const) {
    const A = new Frame();
    A.base.copy(F.m(nx * (bw / 2 + 0.03), h1 + 0.35, nz * (bw / 2 + 0.03), 1, 1, 1, Math.atan2(-nx, -nz)));
    env.g('glass').prism(A.m(0, 0, 0), archProfile(1.5, 1.35, 5), 0.06);
  }
  env.g('bronze').lathe(F.m(0, h1 + 0.6, 0), [0.01, 0, 0.4, 0.05, 0.5, 0.4, 0.3, 0.9, 0.12, 1.1, 0.01, 1.15], 8);
  lime.box(F.m(0, h1 + bh + 0.1, 0, bw + 0.4, 0.25, bw + 0.4));
  // pyramid roof + cross
  env.g('terracotta').cyl(F.m(0, h1 + bh + 0.2, 0, 1, 1, 1, Math.PI / 4), (bw + 0.4) * 0.74, 0.08, 3.6, 4, 'bottom');
  env.g('canvasGold').box(F.m(0, h1 + bh + 4.5, 0, 0.1, 1.0, 0.1));
  env.g('canvasGold').box(F.m(0, h1 + bh + 4.8, 0, 0.55, 0.1, 0.1));
}
