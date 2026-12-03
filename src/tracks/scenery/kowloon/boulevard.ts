/**
 * NEON BOULEVARD and its first stretches (the on-ramp's top, the boulevard, the bus-jam chicane, the gantry run, the collapsed
 * overpass): lattice traffic gantries hung with neon signboards and lane signals, elevated expressways bracketed to both blocks
 * with traffic stranded on them, drowned double-decker buses and cars along the chicane walls, lit balconies with a crowd leaning
 * over the rail, paper sky lanterns rising beside the walls, and the broken flyover with a car hanging off its torn end.
 *
 * Everything that is NOT overhead keeps to the wall plane (at most 1.25 m proud). Overhead work stays 9 m or more over the water,
 * and over a hidden route's own water it stays 12 m or more over that.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildContext, SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { PAL, TAU, box, clearOf, dressable, edgeAt, hash01, pointAt, wrapLap, type EdgePoint } from './kit';
import { addSwarm, createLampMaterial, type SwarmItem } from './swarm';
import { ball, leanAt, L, staticDraw, type Draw, type PaintName } from './city/draw';
import { bus, car, frame, lampMast, railing, truss, type Glow } from './city/models';
import { NEON_HEX, NEON_PAINTS, bladeSign, wallSign } from './blocks';

/** Gantries of the boulevard (main-loop distances), clear of the finish gantry (0), the grid's front row (100) and each other. */
export const GANTRY_S: readonly number[] = [5030, 150, 245, 340, 806, 830, 854];
const GANTRY_H = 17.5;
/** Where a hidden route passes under a gantry, the gantry rides high enough to leave its boards 12 m over that water. */
const GANTRY_HIGH = 26.5;

const ep = (): EdgePoint => ({} as EdgePoint);

/** The lateral reach of a gantry leg on `side` at s: the wall, or beyond whatever other channel stands beside it. */
function legOut(ctx: BuildContext, s: number, side: -1 | 1): number {
  const clear = clearOf(ctx);
  for (let out = -0.6; out < 34; out += 1) {
    const e = edgeAt(ctx.spline, s, side, out, ep());
    if (![3, 9, 13, 19, 23].some((dy) => clear.blocked(e.x, e.water + dy, e.z, 1.2, s))) return out;
  }
  return -0.6;
}

function gantries(ctx: BuildContext, draw: Draw): void {
  const { kit, spline } = ctx;
  const strip = ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.gantryChaseHz, 3.0);
  const stripPink = ctx.fx.pulseStrip(PAL.pink, KOW_RATES.gantryChaseHz * 0.8, 3.0);
  GANTRY_S.forEach((s, gi) => {
    const outL = legOut(ctx, s, -1); const outR = legOut(ctx, s, 1);
    const high = outL > -0.5 || outR > -0.5 || (s > 790 && s < 870);
    const l = edgeAt(spline, s, -1, outL, ep()); const r = edgeAt(spline, s, 1, outR, ep());
    const y = Math.max(l.water, r.water) + (high ? GANTRY_HIGH : GANTRY_H);
    const dx = r.x - l.x; const dz = r.z - l.z;
    const len = Math.hypot(dx, dz);
    const ux = dx / len; const uz = dz / len;
    const yaw = Math.atan2(-dz, dx);
    const w0 = edgeAt(spline, s, -1, 0, ep());
    // the viewer coming along the course sees the faces that look back down it
    const nx = Math.sin(w0.yaw); const nz = Math.cos(w0.yaw);
    truss(draw, [l.x, y - 1.7, l.z], [r.x, y - 1.7, r.z], 1.9, 1.3, Math.max(8, Math.round(len / 3.4)), 'grey', 0.2);
    // legs: lattice towers on both banks with a ladder
    for (const p of [l, r]) {
      for (const du of [-0.55, 0.55]) for (const dv of [-0.55, 0.55]) {
        draw.box(L.plain, 'steel', p.x + ux * du + nx * dv, (p.water - 2 + y) / 2, p.z + uz * du + nz * dv, 0.22, y - p.water + 2.4, 0.22, p.yaw);
      }
      for (let h = p.water + 1, k = 0; h < y - 1; h += 2.4, k++) {
        const s1 = k % 2 ? -0.55 : 0.55;
        for (const dv of [-0.55, 0.55]) draw.beam(L.plain, 'steel', p.x + ux * s1 + nx * dv, h, p.z + uz * s1 + nz * dv, p.x - ux * s1 + nx * dv, h + 2.4, p.z - uz * s1 + nz * dv, 0.11);
      }
      draw.box(L.hazard, 'concrete', p.x, p.water + 0.5, p.z, 1.6, 2.2, 1.6, p.yaw);
    }
    // the pulsing strip under the beam
    const sb = kit.custom(gi < 4 ? strip : stripPink, (l.x + r.x) / 2, (l.z + r.z) / 2);
    sb.uvScale = 0.012;
    box(sb, (l.x + r.x) / 2, y - 1.95, (l.z + r.z) / 2, len - 2.4, 0.14, 0.5, yaw);
    // boards under the beam: neon shop and road signs, and a board of green lane signals over the middle
    const slots = len > 54 ? 3 : 2;
    for (let b = 0; b < slots; b++) {
      const at = (b + 0.5) / slots;
      const bx = l.x + dx * at; const bz = l.z + dz * at;
      const w = Math.min(13.2, len / slots - 4);
      const top = y - 2.2; const bh = 3.0;
      for (const k of [-1, 1]) draw.box(L.plain, 'steel', bx + ux * k * w * 0.38, top - 0.15, bz + uz * k * w * 0.38, 0.16, 0.6, 0.16, yaw);
      draw.box(L.plain, 'black', bx, top - 0.4 - bh / 2, bz, w + 0.3, bh + 0.3, 0.3, yaw);
      const lanes = slots === 3 ? b === 1 : b === 0;
      if (lanes) {
        draw.panel(L.plain, 'navy', bx + nx * 0.17, top - 0.4 - bh, bz + nz * 0.17, nx, nz, w - 0.2, bh);
        for (let k = -1; k <= 1; k++) {
          const cx = bx + ux * k * w * 0.3 + nx * 0.24; const cz = bz + uz * k * w * 0.3 + nz * 0.24;
          const g = kit.emissive(PAL.green, 2.6, cx, cz);
          const cy = top - 0.4 - bh / 2;
          leanAt(g, cx, cy + 0.35, cz, 0.28, 1.2, 0.08, yaw);
          for (const m of [-1, 1]) leanAt(g, cx + ux * m * 0.36, cy - 0.46, cz + uz * m * 0.36, 0.25, 1.05, 0.08, yaw, 0, -m * 0.72);
        }
        leanAt(kit.emissive(PAL.ice, 1.8, bx, bz), bx + nx * 0.2, top - 0.34, bz + nz * 0.2, w, 0.09, 0.06, yaw);
      } else {
        const paint = NEON_PAINTS[(gi * 3 + b * 2) % NEON_PAINTS.length]!;
        const size = 2.35; const n = Math.max(2, Math.floor((w - 1) / size));
        draw.panel(L.signs, paint, bx + nx * 0.17, top - 0.4 - bh + 0.32, bz + nz * 0.17, nx, nz, n * size, size, (gi + b) % 4, (gi * 2 + b) % 4, 1 / size);
        const hex = NEON_HEX[paint] ?? PAL.ice;
        const frameG = kit.emissive(hex, 2.1, bx, bz);
        for (const fy of [top - 0.34, top - 0.46 - bh]) leanAt(frameG, bx + nx * 0.2, fy, bz + nz * 0.2, w, 0.11, 0.08, yaw);
        for (const k of [-1, 1]) leanAt(frameG, bx + ux * k * w * 0.5 + nx * 0.2, top - 0.4 - bh / 2, bz + uz * k * w * 0.5 + nz * 0.2, 0.11, bh, 0.08, yaw);
      }
    }
    // amber hazard lamps on the beam ends
    for (const p of [l, r]) ball(kit.emissive(PAL.amber, 3.0, p.x, p.z), draw.lite, p.x, y + 0.45, p.z, 0.34, 0.34, 0.34, 7, 4);
    ctx.lights.add({
      x: (l.x + r.x) / 2, y: y - 3.4, z: (l.z + r.z) / 2, color: gi < 4 ? PAL.cyan : PAL.pink, intensity: 280, distance: 56, volumetric: 0.5,
      pulse: (t) => 0.78 + 0.22 * Math.sin(t * TAU * KOW_RATES.gantryChaseHz + gi),
    });
  });
}

/** Elevated expressways along both facades of the boulevard: a box girder deck on wall brackets, barriers, stranded traffic. */
function expressways(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { kit, spline } = ctx;
  const S0 = 5100;
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  for (const side of [-1, 1] as const) {
    const r = ctx.rng(`kowloon:expressway:${side}`);
    let prev: { x: number; y: number; z: number } | null = null;
    for (let i = 0, s = S0; s <= 5149 + 368; s += 8, i++) {
      // the deck's centre line stands 3.7 m inside the wall edge: 7 m wide, its outer edge on the wall
      const e = edgeAt(spline, s, side, -3.5, ep());
      const cur = { x: e.x, y: e.water + 15, z: e.z };
      if (prev) {
        const dx = cur.x - prev.x; const dz = cur.z - prev.z;
        const len = Math.hypot(dx, dz);
        const yaw = Math.atan2(-dx, -dz);
        const px = (cur.x + prev.x) / 2; const pz = (cur.z + prev.z) / 2;
        const rx = Math.cos(yaw); const rz = -Math.sin(yaw);
        // toward the channel
        const ix = -side * rx; const iz = -side * rz;
        // (the road surface 15 m up is seen only as an edge: its slab's flanks carry that)
        draw.top(L.deck, 'asphalt', px, cur.y + 0.51, pz, 7, len + 0.2, yaw);
        draw.box(L.plain, 'concrete', px, cur.y + 0.06, pz, 6.9, 0.56, len + 0.1, yaw);
        // two girders under the deck and a cross rib
        for (const u of [-2.1, 1.9]) draw.box(L.plain, 'concreteWarm', px + ix * u, cur.y - 0.62, pz + iz * u, 0.75, 0.82, len + 0.15, yaw);
        if (ctx.q.quality !== 'low') draw.box(L.plain, 'steel', px, cur.y - 0.45, pz, 6.6, 0.45, 0.35, yaw);
        // barriers: the one over the water carries a neon line
        draw.box(L.plain, 'concrete', px + ix * 3.35, cur.y + 0.98, pz + iz * 3.35, 0.34, 0.95, len + 0.2, yaw);
        leanAt(kit.emissive(side < 0 ? PAL.cyan : PAL.pink, 2.6, px, pz), px + ix * 3.55, cur.y + 0.1, pz + iz * 3.55, 0.07, 0.12, len + 0.2, yaw);
        const nearGantry = GANTRY_S.some((g) => Math.abs(wrapLap(s) - g) < 7);
        if (i % 3 === 0) {
          // a bracket back to the wall: corbel and diagonal strut
          const ex = px - ix * 3.9; const ez = pz - iz * 3.9;
          draw.beam(L.plain, 'steel', px + ix * 2.2, cur.y - 0.95, pz + iz * 2.2, ex, cur.y - 4.2, ez, 0.34, 0.42);
          draw.beam(L.plain, 'steel', px + ix * 2.2, cur.y - 0.95, pz + iz * 2.2, ex, cur.y - 0.95, ez, 0.3, 0.3);
          leanAt(glow(PAL.sodium, 2.4, px, pz), px, cur.y - 1.12, pz, 0.7, 0.12, 0.36, yaw);
          if (!nearGantry) lampMast(glow, draw, px + ix * 3.35, cur.y + 1.4, pz + iz * 3.35, 3.6, -ix, -iz, PAL.amber, 1.0);
        }
        if (rich && i % 4 === 1 && r() < 0.7 * ctx.q.density) {
          const u = (r() < 0.5 ? -1.55 : 1.5) + (r() - 0.5) * 0.4;
          const skew = (r() - 0.5) * 0.24 + (u > 0 ? Math.PI : 0);
          car(draw, glow, frame(px + ix * u, cur.y + 0.5, pz + iz * u, yaw + skew), (['yellow', 'red', 'white', 'blue', 'silver', 'green'] as const)[Math.floor(r() * 6)]!, r() < 0.3);
        }
      }
      prev = cur;
    }
  }
}

/** The drowned traffic of the chicane: double-deckers and cars against both walls, some stacked where the jam piled up. */
function busJam(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const r = ctx.rng('kowloon:buses');
  const paints: ReadonlyArray<readonly [PaintName, PaintName]> = [['busRed', 'cream'], ['cream', 'busRed'], ['yellow', 'black'], ['busRed', 'cream'], ['teal', 'cream'], ['white', 'red']];
  let n = 0;
  for (let s = 366; s < 758; s += 13.4 + r() * 7) {
    for (const side of [-1, 1] as const) {
      if (r() < 0.34) continue;
      const q = s + (side > 0 ? 6 : 0);
      const e = edgeAt(spline, q, side, 0.06, ep());
      if (e.wall === 'soft' || !dressable(ctx, q, side)) continue;
      const pile = q > 612 && q < 724;
      const [paint, trim] = paints[n % paints.length]!;
      const nose = r() < 0.5 ? 0 : Math.PI;
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const wreck = (pitch: number, roll: number, sink: number, yaw: number, lift: number, along: number): void => {
        const m = frame(e.x + tx * along, e.water - sink + lift, e.z + tz * along, yaw, pitch, roll);
        if (r() < 0.76 || lift > 0) bus(draw, glow, m, { paint, trim, decks: r() < 0.72 ? 2 : 1, lit: r() < 0.7, seed: n });
        else { car(draw, glow, m, paint, r() < 0.5); car(draw, glow, frame(e.x + tx * (along + 5.4), e.water - sink + 0.2, e.z + tz * (along + 5.4), yaw + 0.2, 0.16, roll * -1), trim, false); }
      };
      wreck((r() - 0.5) * 0.12, (r() - 0.5) * 0.16, 0.35 + r() * 0.7, e.yaw + nose + (r() - 0.5) * 0.06, 0, 0);
      // the pile: a second vehicle thrown on top of the first
      if (pile && r() < 0.55) wreck((r() - 0.5) * 0.3, (r() - 0.5) * 0.3, 0.3, e.yaw + nose + (r() - 0.5) * 0.08, 3.7, (r() - 0.5) * 5);
      // hazard flashers glow steady in the water beside the wreck
      leanAt(glow(PAL.amber, 2.6, e.x, e.z), e.x - side * Math.cos(e.yaw) * 1.18, e.water + 0.35, e.z + side * Math.sin(e.yaw) * 1.18, 0.16, 0.16, 0.5, e.yaw);
      n++;
    }
  }
}

/** One cheering figure: legs and coat, shoulders, a head and a raised arm, 1.7 m. */
function figureGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.2, 0.27, 0.95, 5, 1, true); body.translate(0, 0.6, 0);
  const chest = new THREE.CylinderGeometry(0.25, 0.2, 0.34, 5); chest.translate(0, 1.23, 0);
  const head = new THREE.SphereGeometry(0.17, 5, 3); head.translate(0, 1.6, 0);
  const arm = new THREE.BoxGeometry(0.1, 0.62, 0.1); arm.rotateZ(-0.5); arm.translate(0.36, 1.55, 0);
  const g = mergeGeometries([body, chest, head, arm])!;
  body.dispose(); chest.dispose(); head.dispose(); arm.dispose();
  return g;
}

/** Lit balconies over the bus jam, with the crowd that came out to watch. */
function balconies(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const crowd: SwarmItem[] = [];
  const r = ctx.rng('kowloon:crowd');
  const rich = ctx.q.quality !== 'low';
  for (let s = 396; s < 766; s += 39) {
    for (const side of [-1, 1] as const) {
      if (r() < 0.24) continue;
      const e = edgeAt(spline, s, side, -0.62, ep());
      if (e.wall === 'soft' || !dressable(ctx, s, side)) continue;
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const y = e.water + 7.4;
      const len = 11;
      draw.box(L.plain, 'concrete', e.x, y, e.z, 1.15, 0.34, len, e.yaw);
      draw.box(L.awning, r() < 0.5 ? 'red' : 'teal', e.x + fx * 0.1, y + 3.15, e.z + fz * 0.1, 1.2, 0.12, len + 0.3, e.yaw);
      // the lit doorway wall behind the crowd
      draw.panel(L.shopfront, 'cream', e.x - fx * 0.02, y + 0.17, e.z - fz * 0.02, fx, fz, len - 0.3, 2.85, hash01(s + side) * 12, 0.15, 1);
      leanAt(glow(PAL.sodium, 1.5, e.x, e.z), e.x + fx * 0.1, y + 2.98, e.z + fz * 0.1, 0.5, 0.1, len - 0.6, e.yaw);
      // railing with a thin lit hand rail
      const rx = e.x + fx * 0.54; const rz = e.z + fz * 0.54;
      railing(draw, [-0.5, -0.25, 0, 0.25, 0.5].map((k) => [rx + tx * k * len, y + 0.16, rz + tz * k * len] as const), 0.95, 'steel', 0.08);
      leanAt(glow(PAL.amber, 1.6, rx, rz), rx, y + 1.16, rz, 0.07, 0.06, len, e.yaw);
      const n = 9 + Math.floor(r() * 5);
      for (let k = 0; k < n; k++) {
        const along = ((k + 0.5) / n - 0.5) * (len - 0.8) + (r() - 0.5) * 0.4;
        const px = e.x + fx * (0.18 + r() * 0.14) + tx * along; const pz = e.z + fz * (0.18 + r() * 0.14) + tz * along;
        crowd.push({ x: px, y: y + 0.17, z: pz, phase: r(), tint: Math.floor(r() * 6) });
        if (rich && r() < 0.17) { draw.cyl(L.awning, r() < 0.5 ? 'red' : 'blue', px, y + 2.02, pz, 0.72, 0.06, 0.34, 8, 'none'); draw.box(L.plain, 'black', px, y + 1.7, pz, 0.04, 0.7, 0.04); }
        else if (r() < 0.22) leanAt(glow(PAL.ice, 3.0, px, pz), px + fx * 0.3, y + 1.5 + r() * 0.3, pz + fz * 0.3, 0.07, 0.13, 0.07, e.yaw);
      }
    }
  }
  if (crowd.length) {
    addSwarm(ctx, {
      name: 'kowloon:crowd', geometry: figureGeometry(), material: ctx.materials.surface('plaster'), items: crowd,
      tints: ['#ff9a50', '#58c8ff', '#ff5a98', '#b6f06a', '#d8d0f0', '#f4e060'], wake: 300,
      pose: (it, t, m) => {
        // cheering: a bob of 0.9 Hz at most
        const bob = 0.5 + 0.5 * Math.sin(t * TAU * 0.8 + it.phase * TAU);
        m.makeRotationY(it.phase * TAU);
        m.elements[5] = 0.94 + 0.1 * bob;
        m.setPosition(it.x, it.y, it.z);
      },
    });
  }
}

/**
 * The shape of a sky lantern: a tall paper bag, wider at the shoulder, open at the foot, shaded by its own vertex colours: hot at
 * the mouth where the flame is, darker toward the crown, the ribs of the frame darker than the panels, a black wire ring below.
 */
function skyLanternGeometry(): THREE.BufferGeometry {
  const profile = [[0.19, -0.04], [0.2, 0.02], [0.2, 0.025], [0.3, 0.2], [0.36, 0.52], [0.31, 0.72], [0.17, 0.82], [0.0, 0.85]] as const;
  const shade = [0.06, 0.08, 1.5, 1.2, 0.92, 0.7, 0.45, 0.3];
  const seg = 9;
  const geo = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), seg);
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const column = Math.floor(i / profile.length);
    const k = shade[i % profile.length]! * (column % 3 === 0 ? 0.55 : 1);
    colors.set([k, k * (i % profile.length < 4 ? 1.04 : 0.96), k * 0.95], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.translate(0, -0.4, 0);
  return geo;
}

/** Paper sky lanterns drifting up beside the walls (cosmetic: low does not draw them): ONE instanced mesh. */
function skyLanterns(ctx: BuildContext): void {
  const { spline } = ctx;
  const stretches: Array<[number, number]> = [[5100, 5149 + 360], [360, 780], [780, 1050]];
  const lanterns: SwarmItem[] = [];
  for (const [a, b] of stretches) {
    const lr = ctx.rng(`kowloon:lanterns:${a}`);
    const n = Math.round(((b - a) / 16) * ctx.q.density);
    for (let i = 0; i < n; i++) {
      const s = a + lr() * (b - a);
      const side = lr() < 0.5 ? -1 : 1;
      const e = edgeAt(spline, s, side as -1 | 1, -(1.6 + lr() * 3.4), ep());
      lanterns.push({ x: e.x, y: e.water + 5 + lr() * 6, z: e.z, phase: lr(), tint: Math.floor(lr() * 3) });
    }
  }
  if (!lanterns.length) return;
  const geo = skyLanternGeometry();
  const paper = createLampMaterial('kowloon:lantern');
  paper.vertexColors = true;
  addSwarm(ctx, {
    name: 'kowloon:motes', geometry: geo, material: paper, ownsMaterial: true, items: lanterns,
    tints: ['#ff6a2a', '#ffa03a', '#ff5a70'], tintScale: 1.7, wake: 240,
    pose: (it, t, m) => {
      // a slow rise through 16 m and a small sway, looping
      const k = (t * 0.035 + it.phase) % 1;
      const grow = Math.min(1, Math.min(k, 1 - k) * 12);
      m.makeScale(grow, grow, grow);
      m.setPosition(it.x + Math.sin(t * 0.35 + it.phase * 9) * 0.5, it.y + k * 16, it.z + Math.cos(t * 0.3 + it.phase * 7) * 0.5);
    },
  });
}

/** The broken flyover over the overpass corner: a ribbed box-girder deck torn through, with a car hanging off one end. */
function flyover(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const s = 903;
  const l = edgeAt(spline, s, -1, 0.4, ep()); const r = edgeAt(spline, s, 1, 0.4, ep());
  const y = Math.max(l.water, r.water) + 19.5;
  const dx = r.x - l.x; const dz = r.z - l.z; const len = Math.hypot(dx, dz);
  const ux = dx / len; const uz = dz / len;
  const vx = -uz; const vz = ux;
  const yaw = Math.atan2(-dz, dx);
  const rnd = ctx.rng('kowloon:flyover');
  const halves: Array<[number, number, number]> = [[0, 0.55, 1], [0.68, 1, -1]];
  for (const [a, b, dir] of halves) {
    const n = Math.max(2, Math.round(((b - a) * len) / 7));
    // each half sags toward its torn end
    const drop = (k: number): number => { const f = dir > 0 ? (k - a) / (b - a) : (b - k) / (b - a); return -2.2 * f * f; };
    const P = (k: number, v: number, up: number): [number, number, number] => [l.x + dx * k + vx * v, y + drop(k) + up, l.z + dz * k + vz * v];
    for (let i = 0; i < n; i++) {
      const k0 = a + ((b - a) * i) / n; const k1 = a + ((b - a) * (i + 1)) / n;
      const span = (v: number, up: number, w: number, h: number, layer: typeof L.plain | typeof L.deck, paint: PaintName): void => {
        const p = P(k0, v, up); const q = P(k1, v, up);
        draw.beam(layer, paint, p[0], p[1], p[2], q[0], q[1], q[2], w, h);
      };
      span(0, 0, 9.4, 0.5, L.deck, 'asphalt');
      for (const v of [-3.1, 0, 3.1]) span(v, -0.95, 0.9, 1.45, L.plain, 'concrete');
      for (const v of [-4.55, 4.55]) { span(v, 0.72, 0.3, 0.9, L.plain, 'concreteWarm'); span(v, 1.5, 0.09, 0.09, L.plain, 'steel'); }
      const p = P(k0, 0, -0.9);
      draw.box(L.plain, 'steel', p[0], p[1], p[2], 0.3, 0.7, 9.2, yaw);
      for (const v of [-4.8, 4.8]) { const q = P((k0 + k1) / 2, v, 0.55); leanAt(glow(PAL.amber, 2.2, q[0], q[2]), q[0], q[1], q[2], 0.55, 0.16, 0.16, yaw); }
      const u = P((k0 + k1) / 2, i % 2 ? -1.6 : 1.6, -1.75);
      leanAt(glow(PAL.sodium, 2.6, u[0], u[2]), u[0], u[1], u[2], 0.7, 0.14, 0.4, yaw);
      if (i % 2 === 0) { const q = P(k0, 4.4, 0.4); lampMast(glow, draw, q[0], q[1], q[2], 3.4, -vx, -vz, PAL.ice, 1.0); }
    }
    // the torn end: hanging slabs and a thicket of bent reinforcing bars
    const end = dir > 0 ? b : a;
    for (let k = 0; k < 5; k++) {
      const v = -3.8 + k * 1.9 + (rnd() - 0.5) * 0.6;
      const p = P(end, v, -0.35);
      draw.box(L.plain, 'concrete', p[0] + ux * dir * (0.5 + rnd()), p[1] - rnd() * 1.4, p[2] + uz * dir * (0.5 + rnd()), 1.2 + rnd(), 0.4 + rnd() * 0.4, 1.0 + rnd() * 0.7, yaw + (rnd() - 0.5), 0, dir * -(0.3 + rnd() * 0.6));
    }
    for (let k = 0; k < 16; k++) {
      const v = -4.2 + rnd() * 8.4; const p = P(end, v, -0.1 - rnd() * 1.5);
      const reach = 0.7 + rnd() * 1.8;
      const mx = p[0] + ux * dir * reach * 0.6; const my = p[1] - rnd() * 0.5; const mz = p[2] + uz * dir * reach * 0.6;
      draw.beam(L.plain, 'rust', p[0], p[1], p[2], mx, my, mz, 0.09);
      draw.beam(L.plain, 'rust', mx, my, mz, mx + ux * dir * reach * 0.35 + (rnd() - 0.5), my - 0.5 - rnd() * 1.3, mz + uz * dir * reach * 0.35 + (rnd() - 0.5), 0.07);
    }
    // the wall pylon that still holds this half
    const root = dir > 0 ? l : r;
    const px = root.x + ux * dir * 0.8; const pz = root.z + uz * dir * 0.8;
    draw.box(L.plain, 'concrete', px, (root.water - 4 + y - 1.6) / 2, pz, 1.9, y - root.water + 2.4, 3.2, yaw);
    draw.box(L.plain, 'concreteWarm', px + ux * dir * 1.2, y - 2.1, pz + uz * dir * 1.2, 4.2, 1.0, 7.6, yaw);
    draw.beam(L.plain, 'concrete', px, y - 7.5, pz, px + ux * dir * 4.5, y - 2.4, pz + uz * dir * 4.5, 1.2, 1.2);
  }
  // a taxi teetering over the break
  const k = 0.535;
  car(draw, glow, frame(l.x + dx * k + vx * 1.4, y - 2.45, l.z + dz * k + vz * 1.4, yaw - Math.PI / 2, -0.5, 0.12), 'yellow');
  ctx.lights.add({
    x: l.x + dx * 0.61, y: y + 1.4, z: l.z + dz * 0.61, color: PAL.amber, intensity: 700, distance: 54, volumetric: 0.6,
    pulse: (t) => 0.7 + 0.3 * Math.sin(t * TAU * KOW_RATES.neonSwellHz),
  });
}

export const buildKowloonBoulevard: SceneryModule = (ctx) => {
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  gantries(ctx, draw);
  expressways(ctx, draw, glow);
  busJam(ctx, draw, glow);
  balconies(ctx, draw, glow);
  skyLanterns(ctx);
  flyover(ctx, draw, glow);
  // big hanging signs where the chicane turns, under the expressway's height
  if (ctx.q.quality !== 'low') {
    for (const [s, side, g] of [[436, 1, 3], [498, -1, 8], [566, 1, 5], [702, -1, 2], [668, 1, 6]] as const) bladeSign(ctx, draw, s, side, edgeAt(ctx.spline, s, side, 0, ep()).water + 12.5, 2.1, 4, NEON_PAINTS[g % NEON_PAINTS.length]!, g);
    wallSign(ctx, draw, 760, -1, pointAt(ctx.spline, 760, 0).y + 11.5, 2.6, 4, 2, 'neonPink', 4, -0.95);
  }
};
