/**
 * ROUTE 5, THE MONORAIL COLLAPSE GAP (secret id 'monorail-gap', hiding 'event', entry 'level', lap 3 only): in the monorail canal
 * (main s 4629-4901) a service bay is sealed into the left wall until the last lap's collapse (the catastrophe `monorailCollapse`,
 * main s 4440 trigger, the span falls at 4755). When it has landed the wall opens: the route climbs through the breach onto what
 * is left of the viaduct, runs along its broken girders (a railcar to launch off, a gold core, a jet) and drops back to the canal.
 *
 * THE CLUE (named `kowloon-clue-gapbreach:*`, readable from the canal 100 m before the bay, on every lap): a sealed SERVICE BAY
 * in the left wall, a flooded loading dock of three roller shutters between concrete piers, tyre fenders along its lip, the middle
 * shutter bowed out and split with light leaking through, in a steel frame lit by a row of small AMBER LAMPS along the header (one
 * every 4.4 m: the registered `breachLamps` pattern) with TORN CABLE ENDS hanging from it. The dock is drawn until the collapse
 * has landed (world.catastrophes[i].phase 2) and gone after it; the frame and its lamps stay, now around an opening with torn
 * concrete at its jambs and lit rubble at its foot.
 *
 * THE BROKEN VIADUCT: leaning girders reaching in over the route well above a boat, broken deck slabs overhead with bent steel,
 * an amber hazard lamp on each, walls of the old service galleries on both banks, and the route's rails and lamps (rails.ts).
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { leanAt, L, staticDraw, type LayerId, type PaintName } from '../city/draw';
import { clearOf, edgeAt, type EdgePoint } from '../kit';
import { FLOOR, PAL, SECRET_PATTERNS } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, openingOnWall, slab, wallAt } from './kit';
import { routeFaces } from './walls';

export const SEAL_HEIGHT_M = 8;
export const GIRDER_SPACING_M = 30;
/** The catastrophe that opens the route (main s 4440, lap 3). */
export const GAP_CATASTROPHE_ID = 'monorailCollapse';

interface DockSite {
  s0: number; s1: number; side: -1 | 1;
  /** A point of the bay's wall plane at main distance s, dy over the water, `in_` metres out into the canal. */
  P(s: number, dy: number, in_?: number): [number, number, number];
  wallU(s: number): number;
  front: [number, number, number];
  lite: number;
}

/**
 * THE SEALED DOCK in the bay's mouth: three roller shutters at their own heights between concrete piers, each under its drum, a
 * dock lip at the waterline hung with tyre fenders, louvres, windows and pipe runs over them, stencilled bay numbers and a dock
 * sign. The middle shutter is bowed out and split, with light leaking through the split: this one will give. Everything is in the
 * parts `seal` and `sealGlow`, which go when the collapse has landed.
 */
function dockSeal(ctx: BuildContext, clue: PropBuilder, site: DockSite): void {
  const { s0, s1, side, P, wallU, front, lite } = site;
  const seal = clue.textured('seal');
  const glow = clue.lit('sealGlow', '#c26a16', FLOOR.railIntensity - 0.95);
  const rnd = ctx.rng('kowloon:secret:dock');
  const LIP = 0.85;
  const PIER = 1.4;
  const bay = (s1 - s0 - PIER * 2) / 3;
  /** Screen right, seen from the canal, runs this way along s. */
  const right = side < 0 ? 1 : -1;
  const quad = (layer: LayerId, paint: PaintName, p: number, q: number, y0: number, y1: number, in_ = 0, parts = 1): void => {
    for (let i = 0; i < parts; i++) {
      const a = p + ((q - p) * i) / parts; const b = p + ((q - p) * (i + 1)) / parts;
      seal.quad(layer, paint, P(a, y0, in_), P(b, y0, in_), P(a, y1, in_), P(b, y1, in_), front, [a, y0, b, y1]);
    }
  };
  const rod = (layer: LayerId, paint: PaintName, s: number, y: number, in_: number, s2: number, y2: number, in2: number, w: number, h: number): void => {
    const a = P(s, y, in_); const b = P(s2, y2, in2);
    seal.beam(layer, paint, a[0], a[1], a[2], b[0], b[1], b[2], w, h);
  };
  /** An upright block at s: from y0 to y1, its middle `in_` out of the plane, `depth` through and `width` along the wall. */
  const post = (layer: LayerId, paint: PaintName, s: number, y0: number, y1: number, in_: number, depth: number, width: number): void => {
    const f = frameAt(ctx, 0, s, wallU(s) - side * in_, 0);
    seal.box(layer, paint, f.x, f.y + (y0 + y1) / 2, f.z, depth, y1 - y0, width, f.yaw);
  };
  /** A round thing on the dock face whose axis points out into the canal. */
  const disc = (paint: PaintName, s: number, y: number, in_: number, r: number, t: number, seg: number): void => {
    const at = P(s, y, in_);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(front[0], 0, front[2]).normalize());
    seal.at(L.plain, paint, at[0], at[2]).cyl(new THREE.Matrix4().compose(new THREE.Vector3(...at), turn, new THREE.Vector3(1, 1, 1)), r, r * 0.82, t, seg, 'top');
  };

  // the dock lip along the whole front, its edge striped, and the tyres hung from it
  const n = Math.max(6, Math.round((s1 - s0) / 4));
  for (let i = 0; i < n; i++) {
    const p = s0 + ((s1 - s0) * i) / n; const q = s0 + ((s1 - s0) * (i + 1)) / n;
    quad(L.plain, 'concrete', p, q, -0.6, LIP, 0.42);
    seal.quad(L.plain, 'wet', P(p, LIP, 0.42), P(q, LIP, 0.42), P(p, LIP, 0), P(q, LIP, 0), [0, 1, 0], [p, 0, q, 0.42]);
    quad(L.hazard, 'concrete', p, q, LIP - 0.2, LIP - 0.02, 0.44);
    // the left bank's cyan line carries on along the sill (above the tyres): the edge of the water never goes dark here
    rod(L.plain, 'sillIce', p, LIP + 0.04, 0.47, q, LIP + 0.04, 0.47, 0.11, 0.11);
  }
  for (let t = s0 + 1.8; t < s1 - 1.4; t += lite === 2 ? 4.2 : 2.9) {
    const sag = rnd() * 0.14;
    disc('black', t, 0.2 - sag, 0.46, 0.54, 0.3, lite ? 8 : 14);
    disc('charcoal', t, 0.2 - sag, 0.75, 0.24, 0.04, lite ? 6 : 10);
    if (lite < 2) for (const d of [-0.3, 0.3]) rod(L.plain, 'rust', t + d * 1.4, LIP, 0.47, t + d, 0.58 - sag, 0.66, 0.07, 0.07);
  }

  const HEIGHTS = [5.3, 6.5, 4.4] as const;
  const PAINTS_: readonly PaintName[] = ['slate', 'steel', 'teal'];
  const SEGMENTS: Record<number, string> = { 4: 'fgbc', 5: 'afgcd', 6: 'afgedc' };
  for (let i = 0; i < 3; i++) {
    const p = s0 + i * (bay + PIER); const q = p + bay; const top = HEIGHTS[i]!; const mid = (p + q) / 2;
    const paint = PAINTS_[i]!;
    for (const g of [p + 0.22, q - 0.22]) post(L.plain, 'charcoal', g, LIP, top, 0.1, 0.3, 0.42);
    // the drum over the shutter and its end plates
    for (let k = 0; k < 3; k++) rod(L.corrugated, 'charcoal', p + (bay * k) / 3, top + 0.36, 0.22, p + (bay * (k + 1)) / 3, top + 0.36, 0.22, 0.54, 0.7);
    for (const g of [p + 0.18, q - 0.18]) post(L.plain, 'grey', g, top - 0.05, top + 0.8, 0.24, 0.66, 0.36);
    // the wall over the drum, with its louvres and a lit watchman's window where there is height for them
    quad(L.plain, i === 1 ? 'concrete' : 'concreteWarm', p, q, top + 0.7, SEAL_HEIGHT_M + 0.15, -0.04, 3);
    const room = SEAL_HEIGHT_M - top - 0.7;
    if (room > 1.6) {
      const y0 = top + 1.05; const y1 = Math.min(y0 + 1.1, SEAL_HEIGHT_M - 0.7);
      for (const [at, lit] of [[mid - bay * 0.28, false], [mid + bay * 0.28, i === 2]] as const) {
        quad(L.plain, 'charcoal', at - 1.3, at + 1.3, y0 - 0.12, y1 + 0.12, 0.0);
        quad(lit ? L.carWindows : L.shutter, lit ? 'silver' : 'grey', at - 1.15, at + 1.15, y0, y1, 0.04);
        rod(L.plain, 'concrete', at - 1.4, y0 - 0.18, 0.12, at + 1.4, y0 - 0.18, 0.12, 0.24, 0.14);
      }
    }
    if (i === 1) continue;
    // the shutter: slats, a bottom bar with its lifting eyes, and the bay's number stencilled on it
    quad(L.shutter, paint, p + 0.22, q - 0.22, LIP, top, 0.02, 3);
    for (let k = 0; k < 3; k++) rod(L.plain, 'charcoal', p + 0.22 + ((bay - 0.44) * k) / 3, LIP + 0.14, 0.1, p + 0.22 + ((bay - 0.44) * (k + 1)) / 3, LIP + 0.14, 0.1, 0.18, 0.26);
    for (const d of [-0.22, 0.22]) disc('silver', mid + bay * d, LIP + 0.4, 0.06, 0.16, 0.1, 8);
    const cy = LIP + (top - LIP) * 0.54; const H2 = Math.min(1.25, (top - LIP) * 0.3); const W2 = 0.68; const t = 0.26;
    const bar2 = (x0: number, x1: number, y0: number, y1: number): void => {
      const a = mid + right * x0; const b = mid + right * x1;
      quad(L.plain, 'white', Math.min(a, b), Math.max(a, b), cy + y0, cy + y1, 0.08);
    };
    for (const seg of SEGMENTS[i === 0 ? 4 : 6]!) {
      if (seg === 'a') bar2(-W2 + 0.1, W2 - 0.1, H2 - t, H2);
      if (seg === 'g') bar2(-W2 + 0.1, W2 - 0.1, -t / 2, t / 2);
      if (seg === 'd') bar2(-W2 + 0.1, W2 - 0.1, -H2, -H2 + t);
      if (seg === 'f') bar2(-W2, -W2 + t, 0.08, H2);
      if (seg === 'b') bar2(W2 - t, W2, 0.08, H2);
      if (seg === 'e') bar2(-W2, -W2 + t, -H2, -0.08);
      if (seg === 'c') bar2(W2 - t, W2, -H2, -0.08);
    }
  }

  // the dock's own sign over the first bay, and a goods hoist's beam standing out over the third
  {
    const mid = s0 + bay / 2;
    quad(L.plain, 'black', mid - 2.6, mid + 2.6, 6.28, 7.38, 0.08);
    quad(L.signs, 'white', mid - 2.45, mid + 2.45, 6.4, 7.26, 0.11);
    const hoist = s1 - bay * 0.34;
    rod(L.hull, 'craneYellow', hoist, 7.05, -0.05, hoist, 7.05, 0.92, 0.24, 0.34);
    rod(L.plain, 'steel', hoist, 6.9, 0.84, hoist, 5.55, 0.84, 0.07, 0.07);
    post(L.plain, 'craneYellow', hoist, 5.2, 5.6, 0.82, 0.22, 0.34);
  }

  // the piers between the bays, each with its striped foot and a drain pipe, and the pipe run carried across them
  for (let k = 0; k < 2; k++) {
    const pc = s0 + (k + 1) * bay + k * PIER + PIER / 2;
    post(L.plain, 'concrete', pc, -0.8, SEAL_HEIGHT_M + 0.15, 0.18, 0.86, PIER);
    post(L.hazard, 'concrete', pc, LIP, LIP + 0.95, 0.2, 0.9, PIER + 0.06);
    post(L.plain, 'concreteWarm', pc, 5.75, 6.05, 0.22, 0.98, PIER + 0.14);
    const at = P(pc + 0.34, -0.4, 0.74);
    seal.at(L.plain, 'rust', at[0], at[2]).cyl(new THREE.Matrix4().makeTranslation(at[0], at[1], at[2]), 0.14, 0.14, 8, lite ? 5 : 8, 'none');
    for (const y of [2.5, 4.6, 6.9]) post(L.plain, 'steel', pc + 0.34, y, y + 0.14, 0.7, 0.3, 0.4);
  }
  for (let i = 0; i < n; i++) {
    const p = s0 + 0.7 + ((s1 - s0 - 1.4) * i) / n; const q = s0 + 0.7 + ((s1 - s0 - 1.4) * (i + 1)) / n;
    rod(L.plain, 'orange', p, 7.62, 0.7, q, 7.62, 0.7, 0.24, 0.24);
    rod(L.plain, 'steel', p, 7.3, 0.66, q, 7.3, 0.66, 0.12, 0.12);
  }

  // THE BAY THAT WILL GIVE: the middle shutter bowed out by what is behind it, split from corner to head with light in the split
  const p = s0 + bay + PIER; const q = p + bay; const top = HEIGHTS[1];
  const U = lite === 2 ? 4 : 8; const V = lite === 2 ? 4 : 9;
  const bow = (u: number, v: number): number => 0.58 * Math.sin(Math.PI * Math.pow(u, 0.82)) * Math.sin(Math.PI * Math.pow(v, 0.85));
  const sOf = (u: number): number => p + 0.22 + u * (q - p - 0.44);
  const yOf = (v: number): number => LIP + v * (top - LIP);
  const G = (u: number, v: number): [number, number, number] => P(sOf(u), yOf(v), 0.02 + bow(u, v));
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
    const a = G(i / U, j / V); const b = G((i + 1) / U, j / V); const c = G(i / U, (j + 1) / V); const d = G((i + 1) / U, (j + 1) / V);
    const norm = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
    if (norm.x * front[0] + norm.z * front[2] < 0) norm.negate();
    seal.quad(L.shutter, (i * 3 + j) % 7 === 0 ? 'grey' : 'steel', a, b, c, d, [norm.x, norm.y, norm.z], [sOf(i / U), yOf(j / V), sOf((i + 1) / U), yOf((j + 1) / V)]);
  }
  /**
   * A split torn through the slats along `pts` (u, v and the half width of the opening in metres): ragged, with black torn
   * edges and the light inside showing only through the opening itself.
   */
  const split = (pts: ReadonlyArray<readonly [number, number, number]>): void => {
    const line: Array<[number, number, number]> = [];
    const pieces = lite === 2 ? 2 : 5;
    for (let i = 0; i < pts.length - 1; i++) {
      const [u0, v0, w0] = pts[i]!; const [u1, v1, w1] = pts[i + 1]!;
      for (let k = 0; k < pieces; k++) {
        const t = k / pieces; const jag = k === 0 ? 0 : (rnd() - 0.5) * 0.32;
        line.push([sOf(u0 + (u1 - u0) * t) + jag, yOf(v0 + (v1 - v0) * t) - jag * 0.5, (w0 + (w1 - w0) * t) * (k === 0 ? 0.66 : 0.28 + rnd() * 0.74)]);
      }
    }
    const end = pts[pts.length - 1]!;
    line.push([sOf(end[0]), yOf(end[1]), end[2]]);
    const unit = (x: number): number => Math.min(1, Math.max(0, x));
    const on = (s: number, y: number, lift: number): [number, number, number] => P(s, y, 0.02 + bow(unit((s - p - 0.22) / (q - p - 0.44)), unit((y - LIP) / (top - LIP))) + lift);
    for (let i = 0; i < line.length - 1; i++) {
      const [s, y, w] = line[i]!; const [s2, y2, w2] = line[i + 1]!;
      const d = Math.hypot(s2 - s, y2 - y) || 1; const ps = -(y2 - y) / d; const py = (s2 - s) / d;
      const edge = (k: number, lift: number): [number, number, number][] => [
        on(s - ps * w * k, y - py * w * k, lift), on(s2 - ps * w2 * k, y2 - py * w2 * k, lift),
        on(s + ps * w * k, y + py * w * k, lift), on(s2 + ps * w2 * k, y2 + py * w2 * k, lift),
      ];
      const [a, b, c, e] = edge(1.55, 0.07);
      seal.quad(L.plain, 'black', a!, b!, c!, e!, front, [0, 0, 1, 1]);
      const lit = edge(1, 0.1);
      const col = new THREE.Vector3(...lit[1]!).sub(new THREE.Vector3(...lit[0]!));
      const row = new THREE.Vector3(...lit[2]!).sub(new THREE.Vector3(...lit[0]!));
      const faces = col.cross(row);
      glow.grid(2, 2, lit.flat(), { flip: faces.x * front[0] + faces.z * front[2] < 0 });
    }
  };
  split([[0.33, 0.04, 0.03], [0.42, 0.18, 0.24], [0.43, 0.32, 0.2], [0.54, 0.46, 0.56], [0.55, 0.6, 0.34], [0.64, 0.76, 0.14], [0.68, 0.97, 0.02]]);
  split([[0.54, 0.46, 0.16], [0.4, 0.55, 0.07], [0.28, 0.53, 0.01]]);
  split([[0.64, 0.76, 0.07], [0.76, 0.84, 0.035], [0.79, 0.95, 0.01]]);
  // what is left of the slats still crosses the opening, bent outward: the light shows between them
  for (const [v, u0, u1, out] of [[0.2, 0.3, 0.56, 0.2], [0.37, 0.34, 0.66, 0.3], [0.52, 0.4, 0.7, 0.24], [0.66, 0.5, 0.7, 0.18]] as const) {
    const um = (u0 + u1) / 2 + (rnd() - 0.5) * 0.08; const dv = (rnd() - 0.5) * 0.05;
    rod(L.plain, 'steel', sOf(u0), yOf(v), bow(u0, v) + 0.09, sOf(um), yOf(v + dv), bow(um, v + dv) + out, 0.06, 0.15);
    rod(L.plain, 'grey', sOf(um), yOf(v + dv), bow(um, v + dv) + out, sOf(u1), yOf(v + dv * 2.4), bow(u1, v + dv * 2.4) + 0.09, 0.06, 0.13);
  }
  // slats torn loose and hanging out of the split, the cracked wall over the drum and what has fallen on the lip
  rod(L.plain, 'silver', sOf(0.52), yOf(0.5), 0.62, sOf(0.83), yOf(0.12), 0.86, 0.14, 0.3);
  rod(L.plain, 'grey', sOf(0.4), yOf(0.34), 0.58, sOf(0.13), yOf(0.04), 0.82, 0.12, 0.26);
  rod(L.plain, 'steel', sOf(0.63), yOf(0.7), 0.56, sOf(0.9), yOf(0.58), 0.8, 0.1, 0.22);
  let at: [number, number] = [sOf(0.7), top + 0.74];
  for (let i = 0; i < 4; i++) {
    const next: [number, number] = [at[0] + (i % 2 ? -0.7 : 0.95), at[1] + 0.24];
    rod(L.plain, 'black', at[0], at[1], 0.02, next[0], Math.min(SEAL_HEIGHT_M, next[1]), 0.02, 0.1, 0.12);
    at = next;
  }
  for (let i = 0; i < 9; i++) {
    const t = sOf(0.12 + rnd() * 0.76); const k = 0.22 + rnd() * 0.42;
    const f = P(t, LIP + k * 0.35, 0.18 + rnd() * 0.22);
    seal.box(L.plain, i % 2 ? 'concrete' : 'concreteWarm', f[0], f[1], f[2], k, k * 0.7, k * 1.2, rnd() * 3, rnd() - 0.5, rnd() - 0.5);
  }
}

export const buildGap: SceneryModule = (ctx) => {
  const r = findRoute(ctx, 'monorail-gap');
  if (!r) return;
  const { kit } = ctx;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
  const door = ctx.layout.branches[r.branch]!.doorway;
  const ci = ctx.layout.catastrophes.findIndex((c) => c.id === GAP_CATASTROPHE_ID);

  // ───────────── THE CLUE: the sealed service bay and its amber frame, on the main loop's wall ─────────────
  if (door) {
    const side = door.side;
    const clue = new PropBuilder(ctx, 'kowloon-clue-gapbreach');
    // the seal fills the opening the route's water makes in the wall, and the frame stands 2 m outside it on either end
    const op = openingOnWall(ctx, r.branch, side, door.s0, door.s1) ?? { s0: door.s0 + 16, s1: door.s0 + 34 };
    const s0 = op.s0 - 2;
    const s1 = op.s1 + 2;
    const wallU = (s: number): number => side * (frameAt(ctx, 0, s).halfWidth - 0.2);
    const a = frameAt(ctx, 0, s0, wallU(s0), 0);
    const b = frameAt(ctx, 0, s1, wallU(s1), 0);
    const m = frameAt(ctx, 0, (s0 + s1) / 2, wallU((s0 + s1) / 2), 0);
    const P = (s: number, dy: number, in_ = 0): [number, number, number] => { const f = frameAt(ctx, 0, s, wallU(s) - side * in_, dy); return [f.x, f.y, f.z]; };
    // the sealed loading dock, flush with the wall (it goes with the collapse)
    dockSeal(ctx, clue, { s0, s1, side, P, wallU, front: [-side * m.rx, 0, -side * m.rz], lite: draw.lite });
    const [nx, nz] = [-side * m.rx, -side * m.rz];
    // the steel frame: two uprights and a header, a thin amber line inside it and a row of lamps along its top
    const steel = clue.textured('steelframe');
    const frame = clue.lit('frame', PAL.amber, FLOOR.lampIntensity - 0.6);
    for (const [p, inner] of [[a, 1], [b, -1]] as const) {
      steel.box(L.plain, 'steel', p.x, p.y + SEAL_HEIGHT_M / 2 + 0.5, p.z, 0.9, SEAL_HEIGHT_M + 1.8, 1.3, p.yaw);
      slab(frame, p.x - Math.sin(p.yaw) * inner * 0.72 - side * p.rx * 0.34, p.y + 0.4, p.z - Math.cos(p.yaw) * inner * 0.72 - side * p.rz * 0.34, 0.12, SEAL_HEIGHT_M - 0.4, 0.12, p.yaw);
    }
    const h0 = P(s0, SEAL_HEIGHT_M + 0.7); const h1 = P(s1, SEAL_HEIGHT_M + 0.7);
    steel.beam(L.hull, 'steel', h0[0], h0[1], h0[2], h1[0], h1[1], h1[2], 1.1, 1.2);
    const g0 = P(s0, SEAL_HEIGHT_M + 0.08, 0.5); const g1 = P(s1, SEAL_HEIGHT_M + 0.08, 0.5);
    bar(frame, g0[0], g0[1], g0[2], g1[0], g1[1], g1[2], 0.1, 0.14);
    const lamps = clue.lit('lamps', PAL.amber, FLOOR.lampIntensity + 0.4);
    const lampStep = SECRET_PATTERNS.breachLamps.periodM;
    for (let i = 0; (i + 0.5) * lampStep < s1 - s0; i++) {
      const f = frameAt(ctx, 0, s0 + (i + 0.5) * lampStep, wallU(s0) - side * 0.7, SEAL_HEIGHT_M + 1.6);
      lamps.boxAt(f.x, f.y, f.z, 0.45, 0.4, 0.45, f.yaw);
    }
    // torn cable ends hanging from the header: thin steel with a lit cyan tip
    const cables = clue.solid('cables', 'rubber');
    const tips = clue.lit('tips', PAL.cyan, FLOOR.lampIntensity);
    const rnd = ctx.rng('kowloon:secret:cables');
    for (let i = 0; i < 6; i++) {
      const f = frameAt(ctx, 0, s0 + 2 + rnd() * (s1 - s0 - 4), wallU(s0) - side * 0.9, SEAL_HEIGHT_M + 0.4);
      const len = 1.6 + rnd() * 1.4; // the longest ends 5 m over the water: above any boat
      slab(cables, f.x, f.y - len, f.z, 0.1, len, 0.1, f.yaw);
      tips.boxAt(f.x, f.y - len - 0.1, f.z, 0.16, 0.2, 0.16, f.yaw);
    }
    const meshes = clue.commit({
      cullDist: 460,
      update(_dt, _time, _camera, world): void {
        // before the collapse has landed (or with no race on screen) the bay is sealed
        const landed = ci >= 0 && world !== null && world.catastrophes[ci]?.phase === 2;
        for (const label of ['seal', 'sealGlow']) {
          const mesh = meshes.get(label);
          if (mesh && mesh.visible === landed) mesh.visible = !landed;
        }
      },
    });
    // past the bay the way in has left the loop's water behind the wall line, and nothing marked where the loop ends: the left
    // bank's kerb and cyan nosing carry on along it to where the walls (and their own, ./../edges) begin again
    {
      const clear = clearOf(ctx);
      const end = door.s1 + 6;
      for (let s = s1; s < end - 0.5; s += 3) {
        const q = Math.min(end, s + 3);
        const a = edgeAt(ctx.spline, s, side, -0.26, {} as EdgePoint); const b = edgeAt(ctx.spline, q, side, -0.26, {} as EdgePoint);
        if ([a, b].some((e) => clear.blocked(e.x, e.water + 1, e.z, 0.1, e.s))) continue;
        const front: [number, number, number] = [-side * a.rx, 0, -side * a.rz];
        draw.quad(L.plain, 'concrete', [a.x, a.water - 0.5, a.z], [b.x, b.water - 0.5, b.z], [a.x, a.water + 0.52, a.z], [b.x, b.water + 0.52, b.z], front, [s, 0.4, q, 1.42]);
        draw.quad(L.plain, 'wet', [a.x, a.water + 0.52, a.z], [b.x, b.water + 0.52, b.z], [a.x + a.rx * side * 0.5, a.water + 0.52, a.z + a.rz * side * 0.5], [b.x + b.rx * side * 0.5, b.water + 0.52, b.z + b.rz * side * 0.5], [0, 1, 0], [s, 0, q, 0.5]);
        const lit = (e: EdgePoint, dy: number): [number, number, number] => [e.x - e.rx * side * 0.03, e.water + dy, e.z - e.rz * side * 0.03];
        draw.quad(L.plain, 'sillIce', lit(a, 0.55), lit(b, 0.55), lit(a, 0.67), lit(b, 0.67), front, [s, 0, q, 0.12]);
      }
    }
    // torn concrete round the opening (the shutter hides it until it goes). Every piece is joined to the frame: the jambs are left
    // as ragged stubs growing out of the uprights course by course, and shards hang point-down out of the header with bars
    // trailing from some of them. Nothing floats.
    const tear = ctx.rng('kowloon:secret:tear');
    for (const [end, dir] of [[s0, 1], [s1, -1]] as const) {
      for (let k = 0; k < 10; k++) {
        const y = -0.4 + k * 0.86;
        const reach = 0.25 + tear() * (y > SEAL_HEIGHT_M - 2.6 ? 1.5 : 0.8);
        const s = end + dir * (0.35 + reach / 2);
        const p = P(s, y + 0.45, -0.12 - tear() * 0.3);
        draw.box(L.plain, k % 2 ? 'concrete' : 'concreteWarm', p[0], p[1], p[2], 0.75, 0.92, reach + 0.35, frameAt(ctx, 0, s).yaw, 0, (tear() - 0.5) * 0.1);
        if (k % 3 === 1) { const a = P(s + dir * (reach / 2), y + 0.5, -0.1); const b = P(s + dir * (reach / 2 + 0.5 + tear() * 0.6), y + 0.1 - tear() * 0.5, 0.05); draw.beam(L.plain, 'rust', a[0], a[1], a[2], b[0], b[1], b[2], 0.09); }
      }
    }
    for (let k = 0; k < 8; k++) {
      const s = s0 + 1.3 + ((s1 - s0 - 2.6) * (k + 0.5)) / 8 + (tear() - 0.5) * 0.9;
      const h = 0.45 + tear() * 0.8;
      const p = P(s, SEAL_HEIGHT_M + 0.22 - h, -0.15);
      draw.cyl(L.plain, k % 2 ? 'concrete' : 'concreteWarm', p[0], p[1], p[2], 0.07, 0.4 + tear() * 0.3, h, 5, 'none');
      if (k % 2 === 0) { const b = P(s + (tear() - 0.5) * 1.1, SEAL_HEIGHT_M - h - 0.4 - tear() * 0.8, -0.05); draw.beam(L.plain, 'rust', p[0], p[1] + 0.25, p[2], b[0], b[1], b[2], 0.09); }
    }
    ctx.lights.add({ x: m.x + m.rx * -side * 6, y: m.y + 6.5, z: m.z + m.rz * -side * 6, color: '#ffc27a', intensity: FLOOR.lightCandela, distance: 34 });
    // the service block that stands over the bay: two floors of windows carried across the opening on a plate girder, so that the
    // frame belongs to a building instead of standing against the sky (only where it clears the climbing route by a good margin)
    const base = SEAL_HEIGHT_M + 2.1;
    const routeUnder = (x: number, z: number, y: number): boolean => ctx.spline.samples(r.branch).some((q) => {
      const dx = x - q.x; const dz = z - q.z;
      return Math.abs(dz * q.rx - dx * q.rz) < 3.2 && Math.abs(dx * q.rx + dz * q.rz) < q.w + 0.5 && q.y + 7 > y;
    });
    const count = Math.max(2, Math.round((s1 - s0 + 3) / 4.4));
    for (let i = 0; i < count; i++) {
      const p = s0 - 1.5 + ((s1 - s0 + 3) * i) / count; const q = s0 - 1.5 + ((s1 - s0 + 3) * (i + 1)) / count;
      const mid = P((p + q) / 2, base, -1.6);
      if (routeUnder(mid[0], mid[2], mid[1]) || routeUnder(P((p + q) / 2, base, 0)[0], P((p + q) / 2, base, 0)[2], mid[1])) continue;
      const front: [number, number, number] = [nx, 0, nz];
      const top = 6.4 + (i % 3 === 1 ? 1.6 : 0);
      draw.quad(L.corrugated, 'slate', P(p, base - 0.9, -0.05), P(q, base - 0.9, -0.05), P(p, base + 0.2, -0.05), P(q, base + 0.2, -0.05), front, [p, 0, q, 1.1]);
      draw.quad(L.tenementB, i % 2 ? 'teal' : 'rose', P(p, base + 0.2, -0.2), P(q, base + 0.2, -0.2), P(p, base + top, -0.2), P(q, base + top, -0.2), front, [p, 0, q, top - 0.2]);
      for (const y of [base + 0.2, base + 3.4, base + top]) draw.quad(L.plain, 'concrete', P(p, y - 0.18, 0.2), P(q, y - 0.18, 0.2), P(p, y + 0.12, 0.2), P(q, y + 0.12, 0.2), front, [p, 0, q, 0.3]);
      draw.quad(L.plain, 'concrete', P(p, base - 0.9, -0.05), P(q, base - 0.9, -0.05), P(p, base - 0.9, -3), P(q, base - 0.9, -3), [0, -1, 0], [p, 0, q, 3]);
      draw.quad(L.tenement, 'slate', P(p, base - 0.9, -3), P(q, base - 0.9, -3), P(p, base + top, -3), P(q, base + top, -3), [-nx, 0, -nz], [p, 0, q, top + 0.9]);
      draw.quad(L.roof, 'wet', P(p, base + top, -0.2), P(q, base + top, -0.2), P(p, base + top, -3), P(q, base + top, -3), [0, 1, 0], [p, 0, q, 2.8]);
    }
  }

  // ───────────── THE BROKEN VIADUCT: gallery walls, girders reaching in overhead, broken deck slabs ─────────────
  for (const side of [-1, 1] as const) {
    routeFaces(ctx, r.branch, side, 24, r.length - 6, [
      { y0: -1.2, y1: 3.6, out: -0.14, layer: L.corrugated, paints: ['rust', 'slate'] },
      { y0: 3.6, y1: 9.8, out: -0.08, layer: L.tenement, paints: ['olive', 'concreteWarm', 'slate'] },
    ], { salt: 'kowloon:secret:gapwalls', step: 7, bay: 14 });
  }
  const rnd = ctx.rng('kowloon:secret:girders');
  for (const side of [-1, 1] as const) {
    for (let s = 30 + (side < 0 ? 0 : GIRDER_SPACING_M / 2); s < r.length - 24; s += GIRDER_SPACING_M) {
      const foot = edgeFrame(ctx, r.branch, s, side, 1.0, 1.5);
      const mid = frameAt(ctx, r.branch, s + 5, 0, 0);
      if (main.inside(foot.x, foot.y, foot.z, 1.5) || main.inside(mid.x, mid.y, mid.z, mid.halfWidth + 2, 40)) continue;
      // the girder rakes up and in from the bank, ending high over the water
      const top = frameAt(ctx, r.branch, s + 7, -side * mid.halfWidth * (0.05 + rnd() * 0.3), 9.4 + rnd() * 1.8);
      // it stands up the bank first and only rakes in well over a boat's head
      const knee = edgeFrame(ctx, r.branch, s + 1.5, side, 0.3, 6.4);
      draw.beam(L.hull, 'rust', foot.x, foot.y - 2.5, foot.z, knee.x, knee.y, knee.z, 1.1, 1.3);
      draw.beam(L.hull, 'rust', knee.x, knee.y, knee.z, top.x, top.y, top.z, 0.9, 1.3);
      draw.beam(L.hazard, 'concrete', (knee.x + top.x) / 2, (knee.y + top.y) / 2, (knee.z + top.z) / 2, top.x, top.y, top.z, 0.96, 0.4);
      leanAt(kit.emissive(PAL.amber, FLOOR.lampIntensity, top.x, top.z), top.x, top.y - 0.8, top.z, 0.6, 0.5, 0.6, top.yaw);
      // a length of broken deck still on its crosshead: the pier stands on the bank, the crosshead cantilevers in from it with
      // a raking strut under it, and the deck sits on the crosshead with what is left of its parapet and rail
      const half = mid.halfWidth;
      const sag = 0.05 + rnd() * 0.06;
      /** A point of this bay: a = share of the half width out from the middle toward this bank. */
      const at = (ds: number, a: number, h: number): [number, number, number] => { const f = frameAt(ctx, r.branch, s + ds, side * half * a, h); return [f.x, f.y, f.z]; };
      /** The deck's underside there: it droops toward its broken inner end. */
      const under = (a: number): number => 9.75 - sag * half * Math.max(0, 1.04 - a);
      const beam = (layer: (typeof L)[keyof typeof L], paint: 'concrete' | 'concreteWarm' | 'rust' | 'steel' | 'asphalt', a: [number, number, number], b: [number, number, number], w: number, h: number): void => draw.beam(layer, paint, a[0], a[1], a[2], b[0], b[1], b[2], w, h);
      const pierA = 1.09;
      beam(L.plain, 'concreteWarm', at(11, pierA, -3.5), at(11, pierA, under(1.04) + 0.3), 1.7, 1.7);
      beam(L.hazard, 'concrete', at(11, pierA, 0.2), at(11, pierA, 1.5), 1.82, 1.82);
      beam(L.plain, 'concrete', at(11, pierA, under(1.04) - 0.15), at(11, 0.2, under(0.2) - 0.45), 1.5, 0.95);
      beam(L.plain, 'steel', at(11, 1.06, 6.9), at(11, 0.55, under(0.55) - 0.85), 0.5, 0.6);
      for (const ds of [7.4, 10.1, 12.8, 14.6]) {
        const wide = ds > 14 ? 0.34 + rnd() * 0.2 : 0.14 + rnd() * 0.12; // the broken edge steps in and out
        beam(L.deck, 'asphalt', at(ds, 1.06, under(1.06) + 0.26), at(ds, wide, under(wide) + 0.26), ds > 14 ? 0.95 : 2.75, 0.5);
        // rebar torn out of the broken end
        for (let i = 0; i < 2; i++) beam(L.plain, 'rust', at(ds + (i - 0.5) * 0.8, wide + 0.01, under(wide) + 0.2), at(ds + (i - 0.5) * 1.1, wide - 0.07 - rnd() * 0.05, under(wide) - 0.4 - rnd() * 0.8), 0.09, 0.09);
      }
      // longitudinal stringers under the deck, resting on the crosshead
      for (const a of [0.45, 0.85]) beam(L.hull, 'rust', at(6.6, a, under(a) - 0.12), at(14.9, a, under(a) - 0.12), 0.34, 0.34);
      // the parapet along the bank edge, the rail posts left on the front edge, and the lit soffit strip
      beam(L.plain, 'concrete', at(6.2, 1.03, under(1.03) + 0.95), at(15, 1.03, under(1.03) + 0.95), 0.4, 0.9);
      for (let i = 0; i < 4; i++) { const a = 0.95 - i * 0.19; beam(L.plain, 'steel', at(6.4, a, under(a) + 0.4), at(6.4 - rnd() * 0.4, a - rnd() * 0.05, under(a) + 1.5 - rnd() * 0.5), 0.12, 0.12); }
      const l0 = at(11, 0.96, under(0.96) - 0.72); const l1 = at(11, 0.3, under(0.3) - 0.98);
      bar(kit.emissive(PAL.cyan, FLOOR.railIntensity, l0[0], l0[2]), l0[0], l0[1], l0[2], l1[0], l1[1], l1[2], 0.1, 0.14);
      for (let i = 0; i < 5; i++) {
        const a = 0.2 + rnd() * 0.8;
        beam(L.plain, 'rust', at(14.9, a, under(a) + 0.15), at(15.7 + rnd(), a - 0.06 + rnd() * 0.12, under(a) - 0.9 - rnd() * 1.1), 0.09, 0.09);
      }
      const rub = wallAt(ctx, r.branch, s + 9, side, 0.25, 0);
      for (let i = 0; i < 4; i++) draw.box(L.plain, i % 2 ? 'concrete' : 'concreteWarm', rub[0] + (rnd() - 0.5) * 1.4, rub[1] + rnd() * 0.9 - 0.3, rub[2] + (rnd() - 0.5) * 1.4, 0.6 + rnd(), 0.5 + rnd() * 0.8, 0.6 + rnd(), rnd() * 3, rnd() - 0.5, rnd() - 0.5);
    }
  }
};
