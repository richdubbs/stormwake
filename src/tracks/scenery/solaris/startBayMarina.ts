/**
 * Start Bay: the marina shore on the starboard side (u > 0): a pile-supported timber promenade along the waterline,
 * floating spectator docks (steel-framed timber pontoons with railings, bollards, guide piles, pennant poles and
 * bunting), finger piers, crates / barrels / rope coils, lamp posts, a fuel dock with pumps, beach umbrellas, mooring
 * and course-edge buoys that bob on the swell (one InstancedMesh), and the spectator spots the crowd is built from.
 * Everything stays outside the racing channel (docks start >= 7 m beyond the channel edge, buoys 2.5 m).
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { ClothPlacement } from '../kit/fx';
import type { DynamicPart, PartBounds } from '../kit/types';
import type { CrowdSpot } from './startBayCrowd';
import { buildHouse, sideStairs, tree, type HouseSpec } from './startBayHouse';
import { yachtSlots } from './startBayYachts';
import {
  Env, Frame, Keep, TAU, clamp01, groundStats, nonSolid, quad, strut,
} from './startBayCommon';

// ───────────────────────────── shoreline ─────────────────────────────

export interface Shore { u(s: number): number }

/** u of the waterline (terrain crossing water level) scanning outward from the channel edge, smoothed along s. */
export function makeShore(env: Env, side: 1 | -1): Shore {
  const ss: number[] = [];
  const us: number[] = [];
  for (let s = -30; s <= 470; s += 10) {
    const hw = env.hw(s);
    let u = side * (hw + 40);
    for (let k = hw + 6; k < hw + 80; k += 1) {
      const f = env.at(s, side * k, 0);
      const h = env.ground(f.x, f.z);
      if (h === h && h >= -0.1 && k > hw + 14) { u = side * k; break; }
    }
    ss.push(s); us.push(u);
  }
  const sm = us.map((_, i) => {
    let a = 0;
    let n = 0;
    for (let d = -2; d <= 2; d++) { const j = i + d; if (j >= 0 && j < us.length) { a += us[j]!; n++; } }
    return a / n;
  });
  return {
    u(s: number): number {
      const t = clamp01((s + 30) / 500) * (ss.length - 1);
      const i = Math.min(ss.length - 2, Math.floor(t));
      return sm[i]! + (sm[i + 1]! - sm[i]!) * (t - i);
    },
  };
}

interface DockSpec {
  s0: number; s1: number;
  /** distance of the channel-side edge beyond the channel edge */
  off: number;
  depth: number;
  rows: number;
  fuel?: boolean;
}

const DOCKS: DockSpec[] = [
  { s0: 98, s1: 148, off: 7.5, depth: 15, rows: 3 },
  { s0: 160, s1: 204, off: 7.5, depth: 14, rows: 3 },
  { s0: 292, s1: 320, off: 8, depth: 12, rows: 2, fuel: true },
  { s0: 354, s1: 372, off: 6.5, depth: 9, rows: 2 },
];

const BUNTING = ['#17c4e0', '#ffffff', '#e6b422', '#ffffff', '#e8553d', '#ffffff', '#1f4f9c', '#ffffff'];

/** The sand spit: wrack line along the tide mark, driftwood, rock clusters, dune-grass tufts and beached dinghies. */
function beachDressing(env: Env, rnd: () => number, shore: Shore): void {
  const dens = env.dens;
  const fol = env.g('foliage');
  const timber = env.g('timber');
  const lime = env.g('limestone');
  // wrack / seaweed line draped on the terrain along the waterline (a darker, irregular band: breaks the flat cream sand)
  const step = 7;
  let prev: [number, number, number, number, number, number] | null = null;
  for (let s = 6; s < 400; s += step) {
    const u0 = shore.u(s) + 2.5 + Math.sin(s * 0.11) * 1.2;
    const f0 = env.at(s, u0, 0);
    const ax = f0.x;
    const az = f0.z;
    const a0 = env.ground(ax, az);
    const f1 = env.at(s, u0 + 0.7 + (Math.sin(s * 0.37) + 1) * 0.6, 0);
    const bx = f1.x;
    const bz = f1.z;
    const b0 = env.ground(bx, bz);
    if (a0 !== a0 || b0 !== b0) { prev = null; continue; }
    const cur: [number, number, number, number, number, number] = [ax, a0 + 0.07, az, bx, b0 + 0.07, bz];
    if (prev && rnd() < 0.8) {
      quad(fol, null, prev[0], prev[1], prev[2], cur[0], cur[1], cur[2], cur[3], cur[4], cur[5], prev[3], prev[4], prev[5]);
    }
    prev = cur;
  }
  // driftwood logs and rock clusters near the tide line, tufts of dune grass on the higher sand
  const place = (nMin: number, nMax: number, uMin: number, uMax: number, fn: (x: number, y: number, z: number) => void): void => {
    const n = Math.round((nMin + rnd() * (nMax - nMin)) * dens);
    for (let i = 0; i < n; i++) {
      const s = 10 + rnd() * 385;
      const f = env.at(s, shore.u(s) + uMin + rnd() * (uMax - uMin), 0);
      const h = env.ground(f.x, f.z);
      if (h === h) fn(f.x, h, f.z);
    }
  };
  place(10, 14, 2, 14, (x, y, z) => {
    const F = new Frame(x, y + 0.14, z, rnd() * TAU);
    timber.cyl(F.m(0, 0, 0, 1, 1, 1, 0, Math.PI / 2 + (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.4), 0.14 + rnd() * 0.1, 0.1, 2.4 + rnd() * 3, 4, 'none');
  });
  place(10, 14, 2, 30, (x, y, z) => {
    const F = new Frame(x, y, z, rnd() * TAU);
    const r = 0.5 + rnd() * 0.9;
    lime.sphere(F.m(0, r * 0.25, 0, r * 1.3, r * 0.7, r), 5, 2);
    if (rnd() < 0.6) lime.sphere(F.m(r * 1.3, r * 0.15, 0.4, r * 0.7, r * 0.4, r * 0.6), 5, 2);
  });
  place(24, 32, 14, 70, (x, y, z) => {
    const F = new Frame(x, y, z, rnd() * TAU);
    const sc = 0.7 + rnd() * 0.8;
    fol.lathe(F.m(0, 0, 0, sc, sc, sc), [0.01, 0, 0.35, 0.35, 0.28, 0.9, 0.01, 1.1], 5);
    fol.lathe(F.m(0.5 * sc, 0, 0.2 * sc, sc * 0.8, sc * 0.7, sc * 0.8), [0.01, 0, 0.3, 0.3, 0.01, 0.8], 4);
  });
  // beached dinghies, bows toward the sea
  place(3, 4, 3, 9, (x, y, z) => {
    const F = new Frame(x, y + 0.2, z, Math.atan2(-1, 0) + (rnd() - 0.5) * 0.6, 0.08, 0.12);
    env.g(rnd() < 0.5 ? 'canvasCyan' : 'canvasGold').sphere(F.m(0, 0.15, 0, 0.62, 0.32, 1.7), 7, 3);
    timber.box(F.m(0, 0.4, 0.2, 1.0, 0.07, 0.22));
    timber.box(F.m(0, 0.4, -0.6, 0.9, 0.07, 0.2));
    strut(timber, F, -0.5, 0.45, 0.3, -1.4, 0.2, 0.9, 0.05);
  });
}

/** Everything static on the marina shore: promenade, docks, piers, sheds, lamps, umbrellas, details. Fills `spots` and `cloth`. */
function buildShoreStatics(env: Env, rnd: () => number, shore: Shore, spots: CrowdSpot[], cloth: ClothPlacement[]): void {
  const { ctx } = env;
  const promY = 1.25;
  const lime = env.g('limestone');
  const timber = env.g('timber');
  const bronze = env.g('bronze');
  const steel = env.g('paintedSteel'); // thin rails / posts / poles (no big metallic slabs: they render black without reflections)
  const conc = env.g('concrete');

  // ── promenade boardwalk along the waterline (pile-supported), s 4 .. 378 (the mole takes over beyond)
  for (let s = 4; s < 378; s += 40) {
    const segL = Math.min(40, 378 - s);
    if (segL < 6) break;
    const sc = s + segL / 2;
    const us = shore.u(sc);
    const wd = 6.2;
    const uc = us - 1.2;
    const f = env.at(sc, uc, 0);
    const F = new Frame(f.x, f.y, f.z, f.yaw);
    timber.box(F.m(0, promY - 0.12, 0, wd, 0.2, segL - 0.1));
    lime.box(F.m(-wd / 2 + 0.2, promY - 0.02, 0, 0.45, 0.4, segL));
    const nP = Math.max(2, Math.round(segL / 10));
    for (let k = 0; k < nP; k++) {
      const z = -segL / 2 + 2 + (k / (nP - 1)) * (segL - 4);
      const wp = F.p(-wd / 2 + 0.6, 0, z);
      const gh = env.ground(wp.x, wp.z);
      const yb = gh === gh ? Math.min(gh - 0.2, promY - 2) : -4;
      timber.cyl(F.m(-wd / 2 + 0.6, yb - f.y, z), 0.19, 0.17, promY - yb + f.y + 0.1, 5, 'none');
    }
  }

  // ── spectator docks
  DOCKS.forEach((d, di) => {
    const sc = (d.s0 + d.s1) / 2;
    const L = d.s1 - d.s0;
    const hw = env.hw(sc);
    const u0 = hw + d.off;
    const u1 = u0 + d.depth;
    const uc = (u0 + u1) / 2;
    const f = env.at(sc, uc, 0);
    const F = new Frame(f.x, f.y, f.z, f.yaw);
    const W = d.depth;
    const deckY = 0.55;
    const xr = -W / 2 + 0.22; // railing line on the channel side
    // pontoon floats, deck, steel edge frame
    conc.box(F.m(-W * 0.27, -0.2, 0, W * 0.42, 1.0, L - 0.5));
    conc.box(F.m(W * 0.27, -0.2, 0, W * 0.42, 1.0, L - 0.5));
    timber.box(F.m(0, deckY - 0.09, 0, W, 0.18, L));
    for (const sx of [-1, 1]) timber.box(F.m(sx * (W / 2 - 0.08), deckY - 0.04, 0, 0.16, 0.3, L + 0.04));
    for (const sz of [-1, 1]) timber.box(F.m(0, deckY - 0.04, sz * (L / 2 - 0.08), W + 0.04, 0.3, 0.16));
    // railing: channel side and both ends
    const postStep = 3.3;
    const nPost = Math.max(2, Math.round(L / postStep));
    for (let k = 0; k <= nPost; k++) {
      const z = -L / 2 + 0.3 + (k / nPost) * (L - 0.6);
      steel.cyl(F.m(xr, deckY, z), 0.035, 0.035, 1.1, 4, 'none');
    }
    strut(steel, F, xr, deckY + 1.1, -L / 2 + 0.3, xr, deckY + 1.1, L / 2 - 0.3, 0.07, 0.05);
    strut(steel, F, xr, deckY + 0.58, -L / 2 + 0.3, xr, deckY + 0.58, L / 2 - 0.3, 0.035, 0.035);
    for (const sz of [-1, 1]) {
      const z = sz * (L / 2 - 0.3);
      strut(steel, F, xr, deckY + 1.1, z, xr + 4, deckY + 1.1, z, 0.06, 0.05);
      strut(steel, F, xr, deckY + 0.58, z, xr + 4, deckY + 0.58, z, 0.035, 0.035);
      steel.cyl(F.m(xr + 2, deckY, z), 0.035, 0.035, 1.1, 4, 'none');
      steel.cyl(F.m(xr + 4, deckY, z), 0.035, 0.035, 1.1, 4, 'none');
    }
    // bollards, timber guide piles with caps
    const nBol = Math.max(2, Math.round(4 * env.dens));
    for (let k = 0; k < nBol; k++) {
      const z = -L / 2 + 3 + (k / (nBol - 1)) * (L - 6);
      bronze.cyl(F.m(xr + 0.5, deckY, z), 0.2, 0.15, 0.55, 5, 'top');
    }
    for (const sz of [-1, 1]) {
      timber.cyl(F.m(xr - 0.5, -5, sz * (L / 2 - 0.1)), 0.22, 0.2, 9.2, 6, 'top');
      steel.cyl(F.m(xr - 0.5, deckY + 0.1, sz * (L / 2 - 0.1)), 0.3, 0.3, 0.18, 6, 'none');
    }
    // benches along the shore edge + a crate stack
    for (let k = 0; k < 2; k++) {
      const z = -L / 2 + 6 + k * (L - 12);
      timber.box(F.m(W / 2 - 1.3, deckY + 0.5, z, 0.5, 0.08, 2.6));
      timber.box(F.m(W / 2 - 1.05, deckY + 0.78, z, 0.08, 0.5, 2.6));
    }
    for (let k = 0; k < Math.max(1, Math.round(2 * env.dens)); k++) {
      const z = -L / 2 + 3 + rnd() * (L - 6);
      const x = W / 2 - 2.4 + rnd() * 0.6;
      timber.box(F.m(x, deckY + 0.3, z, 0.7, 0.6, 0.7, rnd() * 3));
      if (rnd() < 0.6) timber.box(F.m(x + 0.1, deckY + 0.85, z + 0.05, 0.55, 0.5, 0.55, rnd() * 3));
      bronze.cyl(F.m(x - 1.0, deckY, z + 0.3), 0.3, 0.28, 0.8, 6, 'top');
    }
    // gangway to the promenade
    const us = shore.u(sc) - 1.2 - 3.1; // promenade channel-side edge
    const gx0 = u1 - uc; // dock shore edge in local x
    const gx1 = us - uc;
    const gl = Math.max(2, gx1 - gx0);
    const pitch = Math.atan2(promY - deckY, gl);
    const gm = F.m((gx0 + gx1) / 2, (promY + deckY) / 2 - 0.05, 0, 1, 1, 1, 0, 0, 0);
    const G = new Frame();
    G.base.copy(gm);
    timber.box(G.m(0, 0, 0, gl / Math.cos(pitch), 0.12, 2.4, 0, 0, pitch));
    for (const sz of [-1.2, 1.2]) {
      steel.box(G.m(0, 0.55, sz, gl / Math.cos(pitch), 0.06, 0.06, 0, 0, pitch));
    }

    // pennant poles at the channel-side corners: crossarm banner + bunting string between pole tops
    const poleTop = 6.6;
    const tops: Array<[number, number]> = [];
    for (const sz of [-1, 1]) {
      const z = sz * (L / 2 - 0.35);
      steel.cyl(F.m(xr - 0.1, deckY, z), 0.08, 0.05, poleTop, 6, 'top');
      env.g('canvasGold').sphere(F.m(xr - 0.1, deckY + poleTop + 0.06, z, 0.12), 6, 4);
      tops.push([xr - 0.1, z]);
      const bp = F.p(xr - 0.1, deckY + poleTop - 0.4, z);
      if (sz > 0) {
        cloth.push({
          x: bp.x, y: bp.y, z: bp.z, yaw: f.yaw, width: 1.7, height: 3.4,
          colorA: di % 2 === 0 ? '#17c4e0' : '#e6b422', colorB: '#ffffff', stripes: 3, flutter: 1.1 + 0.1 * di,
        });
      }
    }
    const [a, b] = tops as [[number, number], [number, number]];
    const nSeg = 3;
    const pr: Array<[number, number, number]> = [];
    for (let k = 0; k <= nSeg; k++) {
      const t = k / nSeg;
      const sag = 1.0 * 4 * t * (1 - t);
      pr.push([a[0], deckY + poleTop - 0.5 - sag, a[1] + (b[1] - a[1]) * t]);
    }
    for (let k = 0; k < nSeg; k++) strut(steel, F, pr[k]![0], pr[k]![1], pr[k]![2], pr[k + 1]![0], pr[k + 1]![1], pr[k + 1]![2], 0.025);
    const nFlag = 3;
    for (let k = 0; k < nFlag; k++) {
      const t = (k + 0.7) / (nFlag + 0.4);
      const z = a[1] + (b[1] - a[1]) * t;
      const y = deckY + poleTop - 0.5 - 1.0 * 4 * t * (1 - t) - 0.02;
      const wp = F.p(a[0], y, z);
      cloth.push({
        x: wp.x, y: wp.y, z: wp.z, yaw: f.yaw - Math.PI / 2, width: 0.78, height: 0.85,
        colorA: BUNTING[(k + di) % BUNTING.length]!, colorB: BUNTING[(k + di + 3) % BUNTING.length]!, stripes: 2, flutter: 0.8 + 0.05 * k,
      });
    }

    // fuel dock kit: two pumps and a kiosk
    if (d.fuel) {
      for (const pz of [-4, 4]) {
        env.g('paintedSteel').box(F.m(W / 2 - 2.6, deckY + 0.75, pz, 0.55, 1.5, 0.45));
        env.g('canvasGold').box(F.m(W / 2 - 2.6, deckY + 1.52, pz, 0.62, 0.12, 0.52));
        env.g('canvasGold').box(F.m(W / 2 - 2.88, deckY + 1.1, pz, 0.03, 0.4, 0.3));
        strut(steel, F, W / 2 - 2.9, deckY + 0.9, pz, W / 2 - 3.4, deckY + 0.35, pz + 0.3, 0.04);
        env.g('paintedSteel').cyl(F.m(W / 2 - 3.45, deckY + 0.02, pz + 0.3), 0.07, 0.07, 0.4, 5, 'top');
      }
      env.g('plaster').box(F.m(-W / 2 + 4.2, deckY + 1.3, 0, 2.6, 2.6, 3.2));
      env.g('terracotta').prism(F.m(-W / 2 + 4.2, deckY + 2.6, 0, 1, 1, 1, Math.PI / 2), [-1.9, 0, 1.9, 0, 0, 0.9], 3.0);
      env.g('canvasCyan').box(F.m(-W / 2 + 5.5, deckY + 2.1, 0, 0.9, 0.05, 3.2, 0, 0, 0.35));
    }

    // crowd along the channel-side rail
    for (let row = 0; row < d.rows; row++) {
      const x = xr + 0.95 + row * 0.8;
      const step = 0.86;
      for (let z = -L / 2 + 1.0; z < L / 2 - 0.8; z += step) {
        if (rnd() > 0.62 - row * 0.1) continue;
        const wp = F.p(x + (rnd() - 0.5) * 0.3, deckY, z + (rnd() - 0.5) * 0.4);
        spots.push({ x: wp.x, y: wp.y, z: wp.z, yaw: Math.atan2(f.rx, f.rz), scale: 0.86 + rnd() * 0.26 });
      }
    }
  });

  // ── harbor master's building: whitewashed two-storey capitaneria + signal tower with a flag mast
  {
    const s = 84;
    const f = env.at(s, shore.u(s) + 9, 0);
    const yaw = Math.atan2(f.rx, f.rz);
    const st = groundStats(env, f.x, f.z, yaw, 26, 9, 5, 4);
    const floorY = Math.max(Number.isNaN(st.max) ? 1.5 : st.max + 0.15, promY + 0.2);
    const F = new Frame(f.x, floorY, f.z, yaw);
    const base = (Number.isNaN(st.min) ? -1 : st.min) - 1.2;
    env.g('plaster').box(F.m(0, (base - floorY) / 2, 0, 14.0, floorY - base, 8.4));
    env.g('plaster').box(F.m(9.5, (base - floorY) / 2, 0, 4.4, floorY - base, 4.4));
    buildHouse(env, F, {
      w: 13, d: 7.6, floors: 2, roof: 'hip', lod: 1, door: 0, balcony: true, chimney: true, pergola: false, stairs: false,
      awning: true, loggia: true, paint: 0, awningColor: 0,
    }, rnd);
    sideStairs(env, F, -3.6, -3.8 - 0.6, 5, 2.2);
    const T = new Frame();
    T.base.copy(F.m(9.5, 0, 0));
    env.g('plaster').box(T.m(0, 3.6, 0, 3.4, 7.2, 3.4));
    env.g('limestone').box(T.m(0, 7.3, 0, 4.0, 0.3, 4.0));
    env.g('glass').box(T.m(0, 6.4, -1.72, 2.4, 0.9, 0.05));
    env.g('terracotta').cyl(T.m(0, 7.45, 0, 1, 1, 1, Math.PI / 4), 2.8, 0.1, 1.9, 4, 'bottom');
    steel.cyl(T.m(0, 9.2, 0), 0.07, 0.04, 8.0, 5, 'top');
    steel.box(T.m(0, 14.2, 0, 0.1, 0.1, 1.8));
    const signal: Array<[string, string, number, number]> = [
      ['#17c4e0', '#ffffff', 2.4, 1.6], ['#e6b422', '#e8553d', 1.5, 1.0],
    ];
    signal.forEach(([a, b, w, h], i) => {
      const wp = T.p(0.08, 16.4 - i * 1.15 - (i === 0 ? 0 : 0.5), 0);
      cloth.push({ x: wp.x, y: wp.y, z: wp.z, yaw: yaw + Math.PI / 2, width: w, height: h, colorA: a, colorB: b, stripes: 3, flutter: 1.2 });
    });
  }

  // ── boat sheds / tavernas behind the promenade, pines and shrubs on the beach
  for (const s of env.dens > 0.6 ? [128, 190, 262, 330, 368] : [190, 330]) {
    const w = 7 + rnd() * 3;
    const d = 5.2;
    const f = env.at(s, shore.u(s) + 8.5 + rnd() * 3, 0);
    const yaw = Math.atan2(f.rx, f.rz);
    const st = groundStats(env, f.x, f.z, yaw, w, d, 4, 3);
    if (st.n < 6) continue;
    const floorY = Math.max(st.max + 0.15, promY + 0.1);
    const F = new Frame(f.x, floorY, f.z, yaw);
    const base = st.min - 1.0;
    env.g('plaster').box(F.m(0, (base - floorY) / 2, 0, w + 0.3, floorY - base, d + 0.3));
    const spec: HouseSpec = {
      w, d, floors: rnd() < 0.5 ? 1 : 2, roof: rnd() < 0.5 ? 'gable' : 'hip', lod: 0.7, door: (rnd() - 0.5), balcony: false,
      chimney: false, pergola: rnd() < 0.5, stairs: false, awning: true, loggia: false, paint: 0, awningColor: rnd() < 0.5 ? 0 : 1,
    };
    buildHouse(env, F, spec, rnd);
  }
  for (let k = 0; k < Math.round(10 * env.dens); k++) {
    const s = 12 + rnd() * 380;
    const f = env.at(s, shore.u(s) + 15 + rnd() * 16, 0);
    tree(env, f.x, f.z, rnd() < 0.6 ? 'pine' : 'shrub', 0.8 + rnd() * 0.6, rnd);
  }

  beachDressing(env, rnd, shore);

  // ── promenade crowd, lamp posts, umbrellas
  const lampS = env.dens > 0.6 ? [40, 110, 180, 250, 320, 390] : [60, 180, 320];
  lampS.forEach((s, li) => {
    const us = shore.u(s) - 1.2;
    const f = env.at(s, us + 2.4, 0);
    const F = new Frame(f.x, f.y, f.z, f.yaw);
    bronze.cyl(F.m(0, promY, 0), 0.16, 0.11, 4.4, 6, 'top');
    bronze.cyl(F.m(0, promY, 0), 0.28, 0.2, 0.5, 6, 'top');
    env.g('canvasGold').box(F.m(0, promY + 4.7, 0, 0.5, 0.6, 0.5));
    env.g('canvasGold').cyl(F.m(0, promY + 5.0, 0, 1, 1, 1), 0.5, 0.05, 0.28, 4, 'top');
    env.e('#ffd9a0', 3.0).box(F.m(0, promY + 4.7, 0, 0.36, 0.46, 0.36));
    if (li % 2 === 0) {
      ctx.lights.add({ x: f.x, y: f.y + promY + 4.7, z: f.z, color: '#ffd9a0', intensity: 60, distance: 28 });
    }
  });
  for (let s = 20; s < 400; s += 10) {
    if (rnd() > 0.34) continue;
    const us = shore.u(s) - 1.2;
    for (let k = 0; k < 2; k++) {
      const f = env.at(s + rnd() * 6, us - 0.9 + k * 1.2 + 2.2, 0);
      spots.push({ x: f.x, y: f.y + promY, z: f.z, yaw: Math.atan2(f.rx, f.rz), scale: 0.85 + rnd() * 0.25 });
    }
  }
  // beach umbrellas behind the promenade
  for (let k = 0; k < Math.round(16 * env.dens); k++) {
    const s = 10 + rnd() * 390;
    const us = shore.u(s) + 6 + rnd() * 12;
    const f = env.at(s, us, 0);
    const gh = env.ground(f.x, f.z);
    if (gh !== gh) continue;
    const yaw = rnd() * TAU;
    const col = rnd() < 0.5 ? 'canvasCyan' : 'canvasGold';
    env.g('paintedSteel').cyl(new Frame(f.x, gh, f.z).m(0, 0, 0), 0.03, 0.03, 2.3, 4, 'none');
    env.g(col).cyl(new Frame(f.x, gh + 1.95, f.z).m(0, 0, 0, 1, 1, 1, yaw), 1.55, 0.04, 0.5, 8, 'top');
  }

  // ── finger piers (timber, on piles) between the docks and yachts
  for (const s of env.dens > 0.6 ? [88, 238, 330] : [238]) {
    const us = shore.u(s) - 1.2 - 3.1;
    const hw = env.hw(s);
    const uOut = Math.max(hw + 14, us - 20);
    const len = us - uOut;
    if (len < 5) continue;
    const f = env.at(s, (us + uOut) / 2, 0);
    const F = new Frame(f.x, f.y, f.z, f.yaw);
    timber.box(F.m(0, 0.4, 0, len, 0.14, 1.8));
    for (const sz of [-1, 1]) timber.box(F.m(0, 0.28, sz * 0.9, len, 0.2, 0.08));
    for (let k = 0; k < 3; k++) {
      const x = -len / 2 + 1 + (k / 2) * (len - 2);
      timber.cyl(F.m(x, -4, 1.0), 0.15, 0.13, 5.0, 4, 'top');
      timber.cyl(F.m(x, -4, -1.0), 0.15, 0.13, 5.0, 4, 'top');
    }
    bronze.cyl(F.m(-len / 2 + 0.3, 0.47, 0.6), 0.14, 0.1, 0.4, 4, 'top');
  }

  // ── rope coils, barrels and crates along the promenade
  for (let k = 0; k < Math.round(22 * env.dens); k++) {
    const s = 12 + rnd() * 385;
    const us = shore.u(s) - 1.2 + (rnd() - 0.5) * 3;
    const f = env.at(s, us, 0);
    const F = new Frame(f.x, f.y + promY, f.z, rnd() * TAU);
    const t = rnd();
    if (t < 0.4) timber.box(F.m(0, 0.28, 0, 0.7, 0.56, 0.7));
    else if (t < 0.7) timber.cyl(F.m(0, 0, 0), 0.32, 0.3, 0.8, 8, 'top');
    else env.g('paintedSteel').torus(F.m(0, 0.09, 0), 0.3, 0.09, 8, 4);
  }
}

class MarinaPart implements DynamicPart {
  private readonly keep = new Keep();
  private readonly buoys: THREE.InstancedMesh;
  private readonly buoyBase: Float32Array;
  private readonly buoyPhase: Float32Array;
  private readonly n: number;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly cx: number;
  private readonly cz: number;
  /** Explicit bounds (buoys + bunting): small set dressing that must not be governed away inside the bay. */
  readonly bounds: PartBounds;

  constructor(env: Env, spots: CrowdSpot[]) {
    const { ctx } = env;
    const rnd = env.rng('marina');
    const keep = this.keep;
    const cloth: ClothPlacement[] = [];
    const shore = makeShore(env, 1);

    buildShoreStatics(env, rnd, shore, spots, cloth);

    // ── buoys: mooring buoys at each yacht + a marker line along the channel edge (instanced, bobbing)
    const bl: Array<{ x: number; y: number; z: number; ph: number; col: number; sc: number }> = [];
    const edgeStep = Math.max(34, Math.round(38 / Math.max(0.5, env.dens)));
    for (let s = 12; s < 420; s += edgeStep) {
      for (const side of [-1, 1]) {
        const f = env.at(s + (side > 0 ? 0 : 11), side * (env.hw(s) + 2.6), 0);
        bl.push({ x: f.x, y: f.y, z: f.z, ph: rnd() * TAU, col: (Math.floor(s / edgeStep) + (side > 0 ? 0 : 1)) % 2, sc: 1 });
      }
    }
    for (const sl of yachtMoorings(env)) bl.push({ ...sl, ph: rnd() * TAU, col: 2 + Math.floor(rnd() * 2), sc: 0.8 });
    this.n = bl.length;
    this.buoyBase = new Float32Array(this.n * 3);
    this.buoyPhase = new Float32Array(this.n * 2);
    const bg = new GeoBuilder();
    bg.lathe(new THREE.Matrix4(), [0.01, -0.5, 0.46, -0.05, 0.36, 0.34, 0.1, 0.55, 0.09, 1.25, 0.2, 1.4], 5);
    const geo = keep.geo(bg.build(false));
    const buoys = new THREE.InstancedMesh(geo, ctx.materials.surface('yachtWhite'), this.n);
    this.buoys = buoys;
    buoys.name = 'startBay:buoys';
    buoys.castShadow = false;
    buoys.receiveShadow = false;
    buoys.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const cols = [new THREE.Color('#ff7a1a'), new THREE.Color('#fafafa'), new THREE.Color('#e8553d'), new THREE.Color('#e6b422')];
    let cx = 0;
    let cz = 0;
    bl.forEach((b, i) => {
      this.buoyBase[i * 3] = b.x; this.buoyBase[i * 3 + 1] = b.y; this.buoyBase[i * 3 + 2] = b.z;
      this.buoyPhase[i * 2] = b.ph; this.buoyPhase[i * 2 + 1] = b.sc;
      buoys.setColorAt(i, cols[b.col]!);
      cx += b.x; cz += b.z;
    });
    this.cx = cx / Math.max(1, this.n);
    this.cz = cz / Math.max(1, this.n);
    keep.obj(buoys, ctx.root);
    this.update(0, 0, null);
    buoys.computeBoundingSphere();
    if (buoys.boundingSphere) buoys.boundingSphere.radius += 3;

    // ── bunting and banners: one cloth batch
    // buoys are a cosmetic family dropped on medium / low (budgetConfig): keep them out of the explicit bounds there
    const objs: THREE.Object3D[] = ctx.q.quality === 'ultra' || ctx.q.quality === 'high' ? [buoys] : [];
    if (cloth.length) {
      const batch = nonSolid(ctx.fx.clothBatch(cloth));
      batch.name = 'startBay:cloth';
      keep.obj(batch, ctx.root);
      objs.push(batch);
    }
    let rad = 0;
    for (let i = 0; i < this.n; i++) rad = Math.max(rad, Math.hypot(this.buoyBase[i * 3]! - this.cx, this.buoyBase[i * 3 + 2]! - this.cz));
    this.bounds = { x: this.cx, y: 2, z: this.cz, radius: Math.max(rad, 200) + 20, cullDist: 650, objects: objs };
  }

  update(_dt: number, time: number, camera: THREE.Camera | null): void {
    if (camera) {
      const dx = camera.position.x - this.cx;
      const dz = camera.position.z - this.cz;
      if (dx * dx + dz * dz > 900 * 900) return;
    }
    for (let i = 0; i < this.n; i++) {
      const ph = this.buoyPhase[i * 2]!;
      const sc = this.buoyPhase[i * 2 + 1]!;
      const heave = 0.16 * Math.sin(time * 1.5 + ph);
      this.e.set(0.09 * Math.sin(time * 1.1 + ph * 1.3), 0, 0.12 * Math.sin(time * 1.3 + ph * 0.7));
      this.q.setFromEuler(this.e);
      this.p.set(this.buoyBase[i * 3]!, this.buoyBase[i * 3 + 1]! + heave, this.buoyBase[i * 3 + 2]!);
      this.s.setScalar(sc);
      this.m.compose(this.p, this.q, this.s);
      this.buoys.setMatrixAt(i, this.m);
    }
    this.buoys.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { this.keep.dispose(); }
}

/** Mooring buoy positions just ahead of each anchored yacht (computed from the same slots as the fleet). */
function yachtMoorings(env: Env): Array<{ x: number; y: number; z: number }> {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const sl of yachtSlots(env)) {
    const f = env.at(sl.s - 21, sl.u, 0);
    out.push({ x: f.x, y: f.y, z: f.z });
  }
  return out;
}

export function buildMarina(env: Env, spots: CrowdSpot[]): DynamicPart {
  return new MarinaPart(env, spots);
}

