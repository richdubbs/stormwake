/**
 * Start Bay: the monumental twin-pillar marble harbor mouth at main s ~ 420 (landmark `harborMouthPillars`).
 *
 * The two pylon OBSTACLES of the layout (read live from `layout.obstacles`, currently s 420, u +-30, R 3.5, H 40) already exist (dynamic/obstacles.ts builds a
 * banded marble shaft, bronze collars, frieze, cornice and a brass bowl for them and they are what boats collide
 * with). This module DRESSES them instead of duplicating them: a moulded base, a carved fluted shell around the
 * shaft (never wider than the collision radius R), drum-joint bands, a Corinthian-style capital with volutes and an
 * abacus under the existing cornice, a roaring brazier flame + light in the bowl on top,
 * fallen entablature blocks and a toppled drum lying on the mole decks, and two ashlar moles with balustrades, bollards,
 * lamps and colossal guardian statues that frame the mouth OUTSIDE the racing channel.
 */
import * as THREE from 'three/webgpu';
import type { ObstacleDef } from '../../../core/types';
import type { DynamicPart } from '../kit/types';
import type { CrowdSpot } from './startBayCrowd';
import { Env, Frame, Keep, TAU, clamp01, nonSolid, smooth, strut } from './startBayCommon';

interface Pillar { s: number; u: number; R: number; H: number }

const S_MOUTH = 420;

function pillarSpecs(env: Env): Pillar[] {
  const list = env.ctx.layout.obstacles.filter(
    (o: ObstacleDef) => o.branch === 0 && o.kind === 'pylon' && Math.abs(o.s - S_MOUTH) < 8,
  );
  if (list.length >= 2) return list.map((o) => ({ s: o.s, u: o.u, R: o.radius, H: o.height }));
  return [-30, 30].map((u) => ({ s: S_MOUTH, u, R: 3.5, H: 40 })); // layout fallback (no pylons defined)
}

/** Radius of the obstacle pylon's own banded shaft at height y (mirrors dynamic/obstacles.ts pylonMonument). */
function shaftRadius(p: Pillar, y: number): number {
  const y0 = 1.5;
  const y1 = p.H - 3.2;
  const rTop = p.R * 0.74;
  return p.R * 0.96 + (rTop - p.R * 0.96) * clamp01((y - y0) / (y1 - y0));
}

/** Fluted shell radius: ridge radius of my carved shell (>= the shaft, <= the collision radius at the water line). */
function ridgeRadius(p: Pillar, y: number, t: number): number {
  const r = shaftRadius(p, y) * 1.1 * (1 + 0.022 * Math.sin(Math.PI * t));
  return y < 8 ? Math.min(r, p.R) : r; // within boat height the carving never exceeds the collision radius
}

export function buildPillar(env: Env, p: Pillar, keep: Keep): void {
  const { ctx } = env;
  const f = env.at(p.s, p.u, 0);
  const F = new Frame(f.x, f.y, f.z, f.yaw);
  const R = p.R;
  const H = p.H;
  const marble = env.g('marble');
  const lime = env.g('limestone');
  const seg = Math.max(12, Math.round(18 * env.det));
  const y1 = H - 3.2;
  const yA = 2.7;
  const yB = y1 - 3.9;

  // base moulding (torus + scotia) on top of the obstacle's stepped plinth
  const rb = ridgeRadius(p, yA, 0);
  marble.lathe(F.m(0, 0, 0), [
    R * 0.97, 1.46, R * 1.04, 1.62, R * 1.1, 1.82, R * 1.08, 2.02, R * 1.0, 2.14, rb * 0.99, 2.22, rb * 1.06, 2.34,
    rb * 1.02, 2.5, rb, yA,
  ], seg);
  lime.cyl(F.m(0, 1.44, 0), R * 1.03, R * 1.03, 0.1, seg, 'none');

  // fluted shell
  const nFl = Math.max(8, Math.round(14 * env.det));
  const sub = 3;
  const cols = nFl * sub + 1;
  const ts = [0, 0.04, 0.5, 0.96, 1];
  const pts = new Float32Array(ts.length * cols * 3);
  const depth = 0.4;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const y = yA + t * (yB - yA);
    const rr = ridgeRadius(p, y, t);
    const d = depth * smooth(0, 0.05, t) * (1 - smooth(0.95, 1, t)) * (rr / (R * 1.0));
    for (let j = 0; j < cols; j++) {
      const a = (j / (cols - 1)) * TAU;
      const fl = 0.5 - 0.5 * Math.cos(nFl * a); // 0 on the arris, 1 mid-flute
      const r = rr - d * Math.pow(fl, 0.8);
      const k = (i * cols + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = y;
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  marble.grid(ts.length, cols, pts, { closeCols: true, flip: true }, F.base);

  // drum joints (weathered limestone bands)
  const nb = Math.max(3, Math.round(H / 7));
  const y0 = 1.5;
  for (let k = 1; k <= nb; k++) {
    if (k % 2 === 0) continue;
    const yk = y0 + (k / (nb + 1)) * (y1 - y0);
    if (yk < yA + 1 || yk > yB - 1) continue;
    const r = Math.min(ridgeRadius(p, yk, (yk - yA) / (yB - yA)) + 0.07, yk < 8 ? p.R : Infinity);
    lime.cyl(F.m(0, yk - 0.28, 0), r, r, 0.56, seg, 'none');
  }

  // Corinthian-style capital under the existing cornice: astragal, flaring bell, volutes, leaf ribs, abacus
  const rC = ridgeRadius(p, yB, 1);
  marble.lathe(F.m(0, yB, 0), [
    rC * 0.96, 0, rC * 1.02, 0.18, rC * 1.08, 0.3, rC * 1.02, 0.46, rC * 1.0, 0.7, rC * 1.06, 1.3, rC * 1.15, 2.0,
    rC * 1.24, 2.6, rC * 1.29, 3.1, rC * 1.3, 3.55, rC * 0.7, 3.6,
  ], seg);
  const leaves = Math.max(6, Math.round(8 * env.det));
  for (let k = 0; k < leaves; k++) {
    const a = (k / leaves) * TAU;
    const r = rC * 1.1;
    lime.box(F.m(Math.cos(a) * r, yB + 1.35, Math.sin(a) * r, 0.3 * rC, 1.5, 0.12, -a, 0, 0));
  }
  const rv = rC * 1.3;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    marble.sphere(F.m(sx * rv * 0.78, yB + 3.0, sz * rv * 0.78, 0.62, 0.55, 0.62), 6, 4);
  }
  const ab = rv * 2 + 0.9;
  marble.box(F.m(0, y1 - 0.3 - 0.2, 0, ab, 0.4, ab));
  lime.box(F.m(0, y1 - 0.3 - 0.45, 0, ab - 0.5, 0.14, ab - 0.5));

  // brazier flame + light in the brass bowl (the obstacle builds the bowl; fx.flame adds the fire)
  const flame = nonSolid(ctx.fx.flame({ height: 7.5, width: R * 1.5, color: '#ff8a22', intensity: 1.8 }));
  flame.position.set(f.x, f.y + H - 0.7, f.z);
  keep.obj(flame, ctx.root);
  const phase = p.u * 0.37;
  ctx.lights.add({
    x: f.x, y: f.y + H + 3.2, z: f.z, color: '#ffa24a', intensity: 520, distance: 70,
    pulse: (t: number) => 0.86 + 0.09 * Math.sin(t * 6.1 + phase) + 0.05 * Math.sin(t * 13.7 + phase * 2),
  });
}

/** Entablature piece: three fasciae, a triglyph frieze, cornice and sima; one square end, one broken (slanted) end. */
function entablature(
  env: Env, F: Frame, len: number, depth: number, slant: number, brokenRight: boolean,
): void {
  const marble = env.g('marble');
  const lime = env.g('limestone');
  // profile helper: trapezoid in XY, slanted at the broken end by `sl` over its height
  const layer = (y: number, h: number, z: number, d: number): void => {
    const x0 = -len / 2;
    const x1 = len / 2;
    const sl = slant * (h / 3);
    const poly = brokenRight ? [x0, 0, x1, 0, x1 + sl, h, x0, h] : [x0 - sl, 0, x1, 0, x1, h, x0, h];
    marble.prism(F.m(0, y, z), poly, d);
  };
  layer(0, 0.85, 0, depth * 0.86);
  layer(0.85, 0.95, 0.04, depth * 0.92);
  layer(1.8, 1.05, 0.1, depth);
  // frieze + triglyphs on the front face (the broken end keeps its last metre bare)
  layer(2.85, 1.7, 0, depth * 0.9);
  const nT = Math.max(4, Math.floor(len / 1.9));
  const xa = brokenRight ? -len / 2 + 0.9 : -len / 2 + 1.9;
  const xb = brokenRight ? len / 2 - 1.9 : len / 2 - 0.9;
  for (let i = 0; i < nT; i++) lime.box(F.m(xa + (i / (nT - 1)) * (xb - xa), 3.7, -depth * 0.46, 0.55, 1.45, 0.16));
  // cornice with a sloped soffit and sima
  layer(4.55, 0.5, 0, depth * 1.12);
  layer(5.05, 0.55, 0, depth * 1.22);
  layer(5.6, 0.4, 0, depth * 1.04);
}

/**
 * Fallen ruins lying on a mole deck: two broken entablature lengths resting on their sides (one propped on a rubble
 * block), a toppled fluted column drum, a keystone and a few loose blocks. Everything rests ON the deck (no hovering parts).
 */
function fallenRuins(env: Env, Fc: Frame, side: number, x0: number, deck: number, L: number, rnd: () => number): void {
  const marble = env.g('marble');
  const lime = env.g('limestone');
  const place = (lx: number, lz: number, yaw: number, len: number, prop: boolean, brokenRight: boolean): void => {
    // entablature rotated onto its back: its 6 m height becomes the footprint width, its 3.4 m depth the thickness
    const m = new THREE.Matrix4();
    const loc = new THREE.Matrix4().compose(
      new THREE.Vector3(lx, deck + 1.72, lz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 + (prop ? 0.1 : 0.02), yaw, 0, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    m.multiplyMatrices(Fc.base, loc).multiply(new THREE.Matrix4().makeTranslation(0, -3, 0)); // centre the 6 m height
    const FF = new Frame();
    FF.base.copy(m);
    entablature(env, FF, len, 3.4, 1.6, brokenRight);
    if (prop) lime.box(Fc.m(lx + Math.cos(yaw) * len * 0.35, deck + 0.4, lz - Math.sin(yaw) * len * 0.35, 1.6, 0.8, 1.4, yaw + 0.5));
  };
  const xa = x0 + side * 12.5;
  place(xa, -L * 0.22, 0.12 * side, 9.5, true, side > 0);
  place(xa + side * 1.5, L * 0.2, -0.25 * side, 7.2, false, side < 0);
  // toppled fluted drum with its joint rings
  const D = new Frame();
  D.base.copy(Fc.m(x0 + side * 8.6, deck + 1.55, L * 0.05, 1, 1, 1, 0.5, 0, Math.PI / 2));
  marble.cyl(D.m(0, -2.1, 0), 1.55, 1.5, 4.2, 12, 'both');
  lime.cyl(D.m(0, -2.2, 0), 1.62, 1.62, 0.3, 12, 'none');
  lime.cyl(D.m(0, 1.7, 0), 1.58, 1.58, 0.3, 12, 'none');
  // keystone and loose blocks
  marble.prism(Fc.m(x0 + side * 16, deck + 0.25, -L * 0.38, 1, 1, 1, 0.6, Math.PI / 2, 0), [-1.4, 0, 1.4, 0, 1.9, 2.4, -1.9, 2.4], 1.8);
  for (let i = 0; i < 4; i++) {
    const sz = 0.7 + rnd() * 1.0;
    marble.box(Fc.m(x0 + side * (6 + rnd() * 12), deck + sz * 0.45, (rnd() - 0.5) * (L - 6), sz * 1.5, sz * 0.9, sz * 1.2, rnd() * 3, 0, (rnd() - 0.5) * 0.2));
  }
}

/** Colossal harbor guardian statue: plinth, robe lathe, head, raised arm with a torch cup. */
function statue(env: Env, F: Frame, scale: number, face: number): void {
  const marble = env.g('marble');
  const lime = env.g('limestone');
  const bronze = env.g('bronze');
  const s = scale;
  const A = new Frame();
  A.base.copy(F.base);
  // plinth
  lime.box(A.m(0, 0.6 * s, 0, 3.6 * s, 1.2 * s, 3.6 * s, face));
  marble.box(A.m(0, 1.45 * s, 0, 3.0 * s, 0.5 * s, 3.0 * s, face));
  marble.box(A.m(0, 2.3 * s, 0, 2.3 * s, 1.2 * s, 2.3 * s, face));
  // robed body
  const y0 = 2.9 * s;
  marble.lathe(A.m(0, y0, 0, 1, 1, 1, face), [
    0.01, 0, 1.05 * s, 0, 1.0 * s, 0.9 * s, 0.82 * s, 2.3 * s, 0.7 * s, 3.5 * s, 0.86 * s, 4.4 * s, 0.5 * s, 4.9 * s,
    0.26 * s, 5.05 * s, 0.01, 5.1 * s,
  ], 10);
  marble.sphere(A.m(0, y0 + 5.7 * s, 0, 0.5 * s, 0.6 * s, 0.52 * s, face), 8, 6);
  // raised right arm with a torch cup; the left hand grips a bronze trident taller than the figure
  strut(marble, A, 0.6 * s, y0 + 4.5 * s, 0, 1.25 * s, y0 + 7.0 * s, 0.1 * s, 0.34 * s);
  bronze.cyl(A.m(1.25 * s, y0 + 6.95 * s, 0.1 * s), 0.38 * s, 0.55 * s, 0.6 * s, 6, 'both');
  env.e('#ffd9a0', 3.0).sphere(A.m(1.25 * s, y0 + 7.65 * s, 0.1 * s, 0.34 * s, 0.4 * s, 0.34 * s), 6, 4);
  strut(marble, A, -0.62 * s, y0 + 3.6 * s, 0, -1.15 * s, y0 + 3.0 * s, -0.5 * s, 0.3 * s);
  strut(bronze, A, -1.15 * s, y0 + 0.8 * s, -0.5 * s, -1.15 * s, y0 + 9.0 * s, -0.5 * s, 0.13 * s);
  strut(bronze, A, -1.75 * s, y0 + 8.6 * s, -0.5 * s, -0.55 * s, y0 + 8.6 * s, -0.5 * s, 0.1 * s);
  for (const px of [-1.75, -1.15, -0.55]) strut(bronze, A, px * s, y0 + 8.6 * s, -0.5 * s, px * s, y0 + 9.9 * s, -0.5 * s, 0.09 * s);
}

/** Ashlar mole on one side of the mouth with a balustrade, bollards, lamps and a statue podium at its head. */
function buildMole(env: Env, side: -1 | 1, spots: CrowdSpot[]): void {
  const rnd = env.rng(`mole${side}`);
  const { ctx } = env;
  // The Inner Temple Run channel starts at s ~ 424 on the left: the moles end at s 410, well upstream of it.
  const sc = 395;
  // face of the mole: just outside the widest channel edge along it
  let hwMax = 0;
  for (let s = 380; s <= 410; s += 3) hwMax = Math.max(hwMax, env.hw(s));
  const uFace = hwMax + 1.4;
  const deck = 3.4;
  // find where the mole meets the shore: first u where the terrain climbs above the deck level (cap)
  let uEnd = side * 70;
  for (let uu = uFace + 4; uu < 95; uu += 2) {
    let hMax = -Infinity;
    for (const ss of [384, 395, 408]) {
      const f = env.at(ss, side * uu, 0);
      const h = env.ground(f.x, f.z);
      if (h === h) hMax = Math.max(hMax, h);
    }
    if (hMax > deck + 0.8) { uEnd = side * (uu + 3); break; }
  }
  const c = env.at(sc, 0, 0);
  const Fc = new Frame(c.x, c.y, c.z, c.yaw);
  const x0 = side * uFace;
  const w = Math.abs(uEnd - x0);
  const xm = (x0 + uEnd) / 2;
  const L = 30;
  const lime = env.g('limestone');
  const marble = env.g('marble');
  const bronze = env.g('bronze');
  // core and ashlar face
  lime.box(Fc.m(xm, (deck - 14) / 2 - 0.15, 0, w, deck + 14, L));
  for (let k = 0; k < 4; k++) {
    marble.box(Fc.m(x0 - side * 0.08, 0.35 + k * 0.78, 0, 0.16, 0.12, L - 0.4 - k * 0.2));
  }
  // coping slab + balustrade
  marble.box(Fc.m(xm, deck - 0.2, 0, w + 0.3, 0.4, L + 0.5));
  const px = x0 + side * 0.45;
  marble.box(Fc.m(px, deck + 0.55, 0, 0.5, 0.9, L - 1.0));
  marble.box(Fc.m(px, deck + 1.08, 0, 0.7, 0.16, L - 0.6));
  for (let k = 0; k <= 4; k++) {
    const z = -L / 2 + 0.6 + (k / 4) * (L - 1.2);
    marble.box(Fc.m(px, deck + 0.75, z, 0.8, 1.5, 0.8));
    lime.box(Fc.m(px, deck + 1.6, z, 0.9, 0.18, 0.9));
  }
  // bollards along the quay face
  for (let k = 0; k < 4; k++) {
    const z = -L / 2 + 5 + k * ((L - 10) / 3);
    const bx = x0 + side * 2.0;
    bronze.cyl(Fc.m(bx, deck, z), 0.3, 0.22, 0.7, 5, 'top');
  }
  // spectators on the mole deck, cheering the field into the harbor mouth
  for (let row = 0; row < 2; row++) {
    const lx = x0 + side * (1.6 + row * 0.9);
    for (let z = -L / 2 + 6; z < L / 2 - 1.5; z += 1.0) {
      if (rnd() > 0.5 - row * 0.12) continue;
      const wp = Fc.p(lx + (rnd() - 0.5) * 0.3, deck, z + (rnd() - 0.5) * 0.3);
      const yaw = Math.atan2(side * c.rx, side * c.rz);
      spots.push({ x: wp.x, y: wp.y, z: wp.z, yaw, scale: 0.86 + rnd() * 0.26 });
    }
  }
  fallenRuins(env, Fc, side, x0, deck, L, rnd);
  // stepped podium + guardian statue at the head near the pillar
  const px2 = x0 + side * 5.8;
  const FP = new Frame();
  FP.base.copy(Fc.m(px2, deck, 0));
  statue(env, FP, 1.15, side > 0 ? Math.PI * 0.12 : -Math.PI * 0.12);
  // lamp posts (the one at the head of the mole carries a registered warm light)
  [-L / 2 + 3, L / 2 - 3].forEach((z, li) => {
    const lx = x0 + side * 1.4;
    const P = Fc.p(lx, deck, z);
    env.g('bronze').cyl(Fc.m(lx, deck, z), 0.16, 0.1, 4.6, 6, 'both');
    env.g('canvasGold').sphere(Fc.m(lx, deck + 4.9, z, 0.42, 0.52, 0.42), 7, 4);
    env.e('#ffd9a0', 3.2).sphere(Fc.m(lx, deck + 4.9, z, 0.3, 0.4, 0.3), 6, 4);
    if (li === 1) ctx.lights.add({ x: P.x, y: P.y + 4.9, z: P.z, color: '#ffd9a0', intensity: 70, distance: 30 });
  });
}

export function buildHarborMouth(env: Env, spots: CrowdSpot[]): DynamicPart {
  const keep = new Keep();
  const specs = pillarSpecs(env);
  for (const p of specs) buildPillar(env, p, keep);
  buildMole(env, -1, spots);
  buildMole(env, 1, spots);
  const f0 = env.at(S_MOUTH, 0, 0);
  const flames = keep.objs.filter((o) => o.name === 'fx:flame');
  return {
    update(): void { /* flames and lights animate themselves (fx shared time / light pulse) */ },
    dispose(): void { keep.dispose(); },
    // the brazier flames are beacons: never governed away, visible from the whole bay and beyond
    bounds: { x: f0.x, y: f0.y + 40, z: f0.z, radius: 40, cullDist: 3000, objects: flames },
  };
}

