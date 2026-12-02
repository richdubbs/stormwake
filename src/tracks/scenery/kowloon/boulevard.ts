/**
 * NEON BOULEVARD and its first stretches (the on-ramp's top, the boulevard, the bus-jam chicane, the gantry run, the collapsed
 * overpass): traffic gantries every 95 m with lit sign boards and a pulsing strip under each, elevated expressways cantilevered
 * along both facades, half-sunk double-decker buses in the chicane with a crowd leaning over the balcony rails, paper lanterns
 * drifting down the street, and the broken flyover over the corner.
 *
 * Everything that is NOT overhead hangs on the wall plane (at most 1.2 m proud): the buses are the wall's own bulges, never a
 * thing the boats could meet in the water. Overhead work (gantries, expressways, flyover) stays 9 m or more over the water.
 */
import * as THREE from 'three/webgpu';
import type { SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { PAL, TAU, box, dressable, edgeAt, hash01, panel, pointAt, wrapLap, type EdgePoint } from './kit';
import { addSwarm, type SwarmItem } from './swarm';

/** Gantries of the boulevard (main-loop distances), clear of the finish line (0) and the front grid row (100). */
export const GANTRY_S: readonly number[] = [5094, 40, 145, 240, 335, 806, 830, 854];
const GANTRY_H = 17.5;

export const buildKowloonBoulevard: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const L = {} as EdgePoint; const R = {} as EdgePoint;

  // ── traffic gantries ──
  const strip = ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.gantryChaseHz, 3.0);
  const stripPink = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz * 0.8, 3.0);
  GANTRY_S.forEach((s, gi) => {
    edgeAt(spline, s, -1, -0.5, L); edgeAt(spline, s, 1, -0.5, R);
    const y = Math.max(L.water, R.water) + GANTRY_H;
    const dx = R.x - L.x; const dz = R.z - L.z;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    const mx = (L.x + R.x) / 2; const mz = (L.z + R.z) / 2;
    const steel = kit.surface('paintedSteel', mx, mz);
    // two chords and the web between them
    box(steel, mx, y, mz, len, 0.45, 0.45, yaw);
    box(steel, mx, y - 1.7, mz, len, 0.45, 0.45, yaw);
    const ux = dx / len; const uz = dz / len;
    for (let k = 0; k <= Math.floor(len / 4); k++) {
      const px = L.x + ux * (k * 4 + 0.5); const pz = L.z + uz * (k * 4 + 0.5);
      box(steel, px, y - 0.85, pz, 0.25, 1.7, 0.25, yaw);
    }
    // legs on both walls
    for (const p of [L, R]) box(steel, p.x, (p.water + y) / 2 - 0.5, p.z, 0.9, y - p.water + 1, 0.9, p.yaw);
    // strip under the beam: the boulevard's cyan, the run's pink
    const sb = kit.custom(gi < 5 ? strip : stripPink, mx, mz);
    sb.uvScale = 0.012;
    box(sb, mx, y - 2.05, mz, len - 1.6, 0.14, 0.7, yaw);
    // sign boards hanging under the beam
    const boards = gi < 5 ? 3 : 2;
    for (let b = 0; b < boards; b++) {
      const at = (b + 0.5) / boards;
      const bx = L.x + dx * at; const bz = L.z + dz * at;
      const col = [PAL.pink, PAL.cyan, PAL.amber, PAL.violet][(gi + b) % 4]!;
      const w = Math.min(14, len / boards - 3);
      box(kit.surface('paintedSteel', bx, bz, false), bx, y - 3.4, bz, w + 0.4, 3.2, 0.2, yaw);
      box(kit.emissive(col, 2.6, bx, bz), bx, y - 3.4, bz, w - 0.2, 2.7, 0.3, yaw);
      for (let k = 0; k < 3; k++) {
        box(kit.emissive(PAL.ice, 3.4, bx, bz), bx + ux * (k - 1) * w * 0.25, y - 3.4, bz + uz * (k - 1) * w * 0.25, w * 0.15, 1.6, 0.4, yaw);
      }
    }
    // a green signal head over the middle lane
    kit.emissive(PAL.green, 3.2, mx, mz).sphereAt(mx, y - 2.5, mz, 0.38, 0.38, 0.38, 6, 4);
    ctx.lights.add({
      x: mx, y: y - 3, z: mz, color: gi < 5 ? PAL.cyan : PAL.pink, intensity: 240, distance: 54, volumetric: 0.5,
      pulse: (t) => 0.78 + 0.22 * Math.sin(t * TAU * KOW_RATES.gantryChaseHz + gi),
    });
  });

  // ── elevated expressways along both facades of the boulevard ──
  const S0 = 5100;
  for (const side of [-1, 1] as const) {
    let prev: { x: number; y: number; z: number } | null = null;
    for (let i = 0, s = S0; s <= 5149 + 372; s += 8, i++) {
      // the deck's centre line stands 3.7 m inside the wall edge: 7 m wide, its outer edge on the wall
      const e = edgeAt(spline, s, side, -3.7, {} as EdgePoint);
      const cur = { x: e.x, y: e.water + 15, z: e.z };
      if (prev) {
        const dx = cur.x - prev.x; const dz = cur.z - prev.z;
        const len = Math.hypot(dx, dz);
        const yaw = Math.atan2(-dx, -dz);
        const px = (cur.x + prev.x) / 2; const pz = (cur.z + prev.z) / 2;
        const rx = Math.cos(yaw); const rz = -Math.sin(yaw);
        box(kit.surface('concrete', px, pz), px, cur.y, pz, 7, 1.0, len + 0.15, yaw);
        // carriageway lights: headlights (cold white) in one lane, tail lights in the other
        if (i % 2 === 0) {
          const dir = hash01(i * 0.7 + side) < 0.5 ? -1 : 1;
          box(kit.emissive(dir < 0 ? PAL.ice : PAL.red, 2.4, px, pz), px + rx * 1.7 * dir, cur.y + 0.55, pz + rz * 1.7 * dir, 0.5, 0.18, 1.6, yaw);
        }
        const nearGantry = GANTRY_S.some((g) => Math.abs(wrapLap(s) - g) < 6);
        if (i % 3 === 0 && !nearGantry) {
          // inner parapet with a neon top, and a lamp post
          const ex = px - side * rx * 3.4; const ez = pz - side * rz * 3.4;
          box(kit.surface('concrete', ex, ez, false), ex, cur.y + 0.9, ez, 0.35, 0.8, len * 3, yaw);
          kit.emissive(side < 0 ? PAL.cyan : PAL.pink, 2.8, ex, ez).boxAt(ex, cur.y + 1.35, ez, 0.12, 0.1, len * 3, yaw);
          kit.surface('paintedSteel', ex, ez, false).cylAt(ex, cur.y + 0.5, ez, 0.1, 0.07, 4.2, 5, 'none');
          kit.emissive(PAL.amber, 3.2, ex, ez).sphereAt(ex - side * rx * 0.5, cur.y + 4.9, ez - side * rz * 0.5, 0.38, 0.28, 0.38, 6, 4);
        }
      }
      prev = cur;
    }
  }

  // ── buses of the chicane: bulges of the wall, half in the flood ──
  const busRng = ctx.rng('kowloon:buses');
  const busKinds = ['terracotta', 'paintedSteel', 'terracotta', 'canvasCyan'] as const;
  let busCount = 0;
  for (let s = 372; s < 760; s += 17 + busRng() * 14) {
    const side: -1 | 1 = busRng() < 0.5 ? -1 : 1;
    const e = edgeAt(spline, s, side, -0.6, {} as EdgePoint);
    if (e.wall === 'soft' || !dressable(ctx, s, side) || busRng() < 0.18) continue;
    const pile = s > 620 && s < 720;
    const tilt = (busRng() - 0.5) * (pile ? 0.28 : 0.14);
    const sink = 1.0 + busRng() * 1.4;
    const yaw = e.yaw + tilt;
    const lift = pile && busRng() < 0.5 ? 2.6 : 0;
    const cy = e.water - sink + 2.15 + lift;
    const kind = busKinds[busCount % busKinds.length]!;
    // inward = toward the channel centre
    const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
    const cx = e.x + fx * 0.15; const cz = e.z + fz * 0.15;
    box(kit.surface(kind, cx, cz), cx, cy, cz, 1.2, 4.3, 10.8, yaw, 0, (busRng() - 0.5) * 0.12);
    // lit windows on the visible flank (two decks) and head / tail lamps on the ends
    const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
    for (const dy of [0.2, 2.2]) {
      const wy = cy - 0.9 + dy + 0.9 * 0;
      if (wy < e.water - 0.3) continue;
      panel(kit.emissive(busCount % 3 === 0 ? PAL.sodium : PAL.ice, 1.6, cx, cz), cx + fx * 0.7 + tx * 0.2, wy, cz + fz * 0.7 + tz * 0.2, tx, tz, 9.2, 0.9, fx, fz);
    }
    kit.emissive(PAL.sodium, 3.6, cx, cz).boxAt(cx + tx * 5.3 + fx * 0.1, cy - 0.4 + (lift ? 0 : 0.2), cz + tz * 5.3 + fz * 0.1, 0.7, 0.3, 0.2, yaw);
    kit.emissive(PAL.red, 2.4, cx, cz).boxAt(cx - tx * 5.3 + fx * 0.1, cy - 0.4, cz - tz * 5.3 + fz * 0.1, 0.7, 0.3, 0.2, yaw);
    busCount++;
  }

  // ── balconies with a crowd leaning over the rail (bus jam) ──
  const crowd: SwarmItem[] = [];
  const crowdRng = ctx.rng('kowloon:crowd');
  for (let s = 392; s < 770; s += 41) {
    for (const side of [-1, 1] as const) {
      if (crowdRng() < 0.3) continue;
      const e = edgeAt(spline, s, side, -1.0, {} as EdgePoint);
      if (e.wall === 'soft' || !dressable(ctx, s, side)) continue;
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const y = e.water + 8.5;
      box(kit.surface('concrete', e.x, e.z), e.x, y, e.z, 1.4, 0.4, 14, e.yaw);
      // rail with a lit top
      const rx = e.x + fx * 0.65; const rz = e.z + fz * 0.65;
      box(kit.surface('paintedSteel', rx, rz, false), rx, y + 0.55, rz, 0.08, 0.9, 14, e.yaw);
      kit.emissive(PAL.amber, 2.8, rx, rz).boxAt(rx, y + 1.02, rz, 0.14, 0.1, 14, e.yaw);
      const n = 8 + Math.floor(crowdRng() * 5);
      for (let k = 0; k < n; k++) {
        const along = (k / n - 0.5) * 12.5 + (crowdRng() - 0.5) * 0.6;
        crowd.push({ x: e.x + fx * 0.15 + tx * along, y: y + 0.2, z: e.z + fz * 0.15 + tz * along, phase: crowdRng(), tint: Math.floor(crowdRng() * 5) });
      }
    }
  }
  if (crowd.length) {
    const body = new THREE.CapsuleGeometry(0.22, 0.9, 2, 5);
    body.translate(0, 0.65, 0);
    const mid = pointAt(spline, 570, 0, 20);
    addSwarm(ctx, {
      name: 'kowloon:crowd', geometry: body, material: ctx.materials.surface('plaster'), items: crowd,
      tints: ['#ffb06a', '#6ad7ff', '#ff6aa8', '#c9ff7a', '#e6e0ff'], centre: mid, radius: 240, wake: 320,
      pose: (it, t, m) => {
        // cheering: a bob of 0.9 Hz at most, leaning over the rail
        const bob = 0.5 + 0.5 * Math.sin(t * TAU * 0.8 + it.phase * TAU);
        const sy = 0.92 + 0.14 * bob;
        m.makeScale(1, sy, 1);
        m.setPosition(it.x, it.y, it.z);
      },
    });
  }

  // ── drifting paper lanterns down the street (cosmetic: medium and low do not draw them) ──
  const stretches: Array<[number, number]> = [[5100, 5149 + 360], [360, 780], [780, 1050]];
  const lanternColors = [PAL.lantern, PAL.amber, PAL.pink] as const;
  for (const [a, b] of stretches) {
    const lr = ctx.rng(`kowloon:lanterns:${a}`);
    const n = Math.round(((b - a) / 5) * ctx.q.density);
    const byTint: SwarmItem[][] = [[], [], []];
    for (let i = 0; i < n; i++) {
      const s = a + lr() * (b - a);
      const u = (lr() - 0.5) * 1.5 * 24;
      const p = pointAt(spline, s, u, 3 + lr() * 14);
      const tint = Math.floor(lr() * 3);
      byTint[tint]!.push({ x: p.x, y: p.y, z: p.z, phase: lr(), tint });
    }
    const c = pointAt(spline, wrapLap((a + b) / 2), 0, 10);
    byTint.forEach((items, k) => {
      if (!items.length) return;
      const geo = new THREE.SphereGeometry(0.5, 6, 4);
      geo.scale(1, 1.25, 1);
      addSwarm(ctx, {
        name: 'kowloon:motes', geometry: geo, material: ctx.materials.emissive(lanternColors[k]!, 2.4), items, tints: null,
        centre: c, radius: (b - a) / 2 + 40, wake: 260,
        pose: (it, t, m) => {
          // a slow rise through 18 m and a sideways sway, looping
          const kk = (t * 0.05 + it.phase) % 1;
          m.makeScale(1, 1, 1);
          m.setPosition(it.x + Math.sin(t * 0.35 + it.phase * 9) * 1.6, it.y + kk * 18, it.z + Math.cos(t * 0.3 + it.phase * 7) * 1.6);
        },
      });
    });
  }

  // ── the broken flyover over the overpass corner ──
  {
    const s = 903;
    const l = edgeAt(spline, s, -1, -0.5, {} as EdgePoint); const r = edgeAt(spline, s, 1, -0.5, {} as EdgePoint);
    const y = Math.max(l.water, r.water) + 21;
    const dx = r.x - l.x; const dz = r.z - l.z; const len = Math.hypot(dx, dz);
    const ux = dx / len; const uz = dz / len;
    const yaw = Math.atan2(-dz, dx);
    // left half reaches 58 %, right half starts at 66 %: an 8 m gap with jagged ends
    const halves: Array<[number, number, number]> = [[0, 0.58, 1], [0.66, 1, -1]];
    for (const [a, b, dir] of halves) {
      const x0 = l.x + dx * a; const z0 = l.z + dz * a; const x1 = l.x + dx * b; const z1 = l.z + dz * b;
      const cx = (x0 + x1) / 2; const cz = (z0 + z1) / 2; const hl = (b - a) * len;
      box(kit.surface('concrete', cx, cz), cx, y - dir * 0.0, cz, hl, 1.3, 9, yaw, 0, dir * 0.04);
      box(kit.surface('concrete', cx, cz, false), cx, y + 0.95, cz - 0, hl, 0.7, 0.4, yaw);
      // the broken end: slabs hanging and rebar
      const ex = dir > 0 ? x1 : x0; const ez = dir > 0 ? z1 : z0;
      box(kit.surface('concrete', ex, ez), ex - ux * dir * 0.8, y - 1.6, ez - uz * dir * 0.8, 3.2, 0.8, 8, yaw, 0, dir * 0.5);
      for (let k = 0; k < 5; k++) {
        kit.surface('rustSteel', ex, ez, false).cylAt(ex + ux * dir * (0.4 + k * 0.5) - uz * (k - 2) * 1.5, y - 1.8 - k * 0.15, ez + uz * dir * (0.4 + k * 0.5) + ux * (k - 2) * 1.5, 0.05, 0.05, 2.2 + k * 0.25, 4, 'none');
      }
      kit.emissive(PAL.amber, 2.6, ex, ez).boxAt(ex - ux * dir * 0.2, y + 1.4, ez - uz * dir * 0.2, 0.3, 0.3, 0.3, yaw);
    }
    // a hazard lamp line along the deck, and a slow amber warning at the gap
    ctx.lights.add({
      x: l.x + dx * 0.62, y: y + 2, z: l.z + dz * 0.62, color: PAL.amber, intensity: 640, distance: 52, volumetric: 0.6,
      pulse: (t) => 0.7 + 0.3 * Math.sin(t * TAU * KOW_RATES.neonSwellHz),
    });
  }
};
