/**
 * THE CRANE YARD and the landing basin's marker lamps (main loop s 3740 to 4630): quay cranes on the banks, each a portal on
 * braced legs with hazard feet, a machinery house, an A-frame with its stays, a lattice boom reaching out over the water 40 m up,
 * a lit operator's cab, and a spreader on four cables carrying a corrugated container; three of them SWAYING (the one nearest the
 * monorail is the lap-1/2 tell of the collapse and sways harder as the collapse starts). Behind them the working yard: ranks of
 * containers, crane rails, lit sheds, lamp masts and trucks. A row of marker lamps (named `kowloon:buoys`, a cosmetic family the
 * medium and low presets do not draw) runs along both banks of the basin.
 *
 * Cranes stand on the bank (ground height from the terrain), never in the channel; only their booms and loads reach over it, 28 m or
 * more up. The animated cranes are four instanced meshes (structure, lit parts, beacon, load); the others are static kit geometry.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import { createTrackSample } from '../../../core/types';
import { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot, type BuildContext, type DynamicPart, type SceneryModule } from '../kit/types';
import { KOW_RATES } from './patterns';
import { PAL, TAU, clearOf, edgeAt, type EdgePoint } from './kit';
import { addSwarm, createLampMaterial, type SwarmItem } from './swarm';
import { cityGeometry, leanAt, Draw, L, staticDraw } from './city/draw';
import { cityMaterial, type PaintName } from './city/material';
import { CONTAINER, CONTAINER_PAINTS, at, car, container, face, frame, lamp, lampMast, member, part, truss, type Glow } from './city/models';
import { NEON_PAINTS } from './blocks';

/** Cranes of the yard: [s, side, animated]. The last (animated, hard) one is the tell crane beside the monorail's start. */
export const CRANES: ReadonlyArray<readonly [number, -1 | 1, boolean]> = [
  [4185, 1, false], [4235, -1, true], [4300, 1, false], [4365, -1, false], [4425, 1, true], [4490, -1, false], [4545, 1, false], [4598, -1, true],
];
/** The crane that tells of the collapse (index into CRANES). */
export const TELL_CRANE = 7;
const LEG_H = 30;
const BOOM_Y = 34;
const BOOM_LEN = 52;

interface CraneFrame { x: number; y: number; z: number; yaw: number }

function craneFrame(ctx: BuildContext, s: number, side: -1 | 1): CraneFrame | null {
  // 17 m behind the water edge, on the bank
  const e = edgeAt(ctx.spline, s, side, 17, {} as EdgePoint);
  const g = ctx.ground.heightAt(e.x, e.z);
  const y = g > -900 ? g : e.water + 6;
  if (clearOf(ctx).blocked(e.x, y + 3, e.z, 4, s)) return null;
  // the boom points at the channel: local -Z toward -side * right
  const dx = -side * Math.cos(e.yaw); const dz = side * Math.sin(e.yaw);
  return { x: e.x, y, z: e.z, yaw: Math.atan2(-dx, -dz) };
}

const IDENTITY = new THREE.Matrix4();

/** The portal that every crane stands on (never moves): legs, bracing, sill beams, the machinery deck and its floods. */
function portal(draw: Draw, glow: Glow, m: THREE.Matrix4): void {
  for (const lx of [-5, 5]) {
    for (const lz of [-5, 5]) {
      part(draw, m, L.plain, 'craneYellow', lx, LEG_H / 2, lz, 1.15, LEG_H, 1.15);
      part(draw, m, L.hazard, 'concrete', lx, 2.2, lz, 1.22, 4.4, 1.22);
      part(draw, m, L.plain, 'black', lx, 0.35, lz, 1.9, 0.7, 2.6);
    }
    member(draw, m, L.plain, 'craneYellow', [lx, 4, -5], [lx, 15, 5], 0.4);
    member(draw, m, L.plain, 'craneYellow', [lx, 15, 5], [lx, 26, -5], 0.4);
    part(draw, m, L.plain, 'craneYellow', lx, 15, 0, 0.6, 0.6, 10);
    part(draw, m, L.plain, 'craneYellow', lx, 27, 0, 0.8, 1.1, 11);
    // flood heads on the legs, washing the yard
    for (const lz of [-5.7, 5.7]) { lamp(glow, m, PAL.ice, 4.0, lx, 16.2, lz, 0.9, 0.6, 0.16); lamp(glow, m, PAL.sodium, 3.2, lx, 6.2, lz, 0.4, 0.4, 0.14); }
  }
  for (const lz of [-5, 5]) { part(draw, m, L.plain, 'craneYellow', 0, LEG_H - 0.2, lz, 11.2, 1.5, 0.9); part(draw, m, L.plain, 'craneYellow', 0, 12, lz, 10.4, 0.5, 0.5); }
  lamp(glow, m, PAL.amber, 2.4, 0, 12.4, -5.35, 10.4, 0.16, 0.12);
  part(draw, m, L.deck, 'asphalt', 0, LEG_H + 0.6, 0, 12, 0.4, 12);
  // the ladder tower up one leg
  for (let y = 1; y < LEG_H; y += 3.4) { part(draw, m, L.plain, 'steel', 5.9, y + 1.7, 5.9, 1.1, 0.16, 1.1); member(draw, m, L.plain, 'steel', [6.4, y, 6.4], [5.4, y + 3.4, 6.4], 0.1); }
}

/** The upper works in the crane's own frame (origin on the slew axis at boom height; local -Z out over the water). */
function upper(draw: Draw, glow: Glow, m: THREE.Matrix4, bays: number): void {
  // machinery house aft with windows, counterweight
  part(draw, m, L.corrugated, 'grey', 0, -0.6, 10.5, 6.4, 4.6, 8);
  for (const s of [-1, 1] as const) face(draw, m, L.carWindows, 'steel', [s * 3.23, -0.8, 10.5 + s * 3.4], [s * 3.23, -0.8, 10.5 - s * 3.4], [s * 3.23, 0.8, 10.5 + s * 3.4], [s * 3.23, 0.8, 10.5 - s * 3.4], [s, 0, 0], [1, 0.55, 7.8, 1.7]);
  part(draw, m, L.plain, 'concreteWarm', 0, -0.8, 16.4, 6, 3.6, 3);
  part(draw, m, L.hazard, 'concrete', 0, -0.8, 17.96, 6.04, 3.64, 0.1);
  // the boom: a lattice girder from the house out over the water
  const a = at(m, 0, -1.1, 7); const b = at(m, 0, -1.1, -BOOM_LEN + 13);
  truss(draw, a, b, 2.5, 2.4, bays, 'craneYellow', 0.28);
  // the A frame over the slew and the stays out to the boom's tip and back to the counterweight
  for (const s of [-1, 1]) {
    member(draw, m, L.plain, 'craneYellow', [s * 1.6, 1.4, -2], [s * 0.4, 12.5, 3], 0.55);
    member(draw, m, L.plain, 'craneYellow', [s * 1.6, 1.4, 8], [s * 0.4, 12.5, 3], 0.45);
    member(draw, m, L.plain, 'black', [s * 0.4, 12.5, 3], [s * 1.1, 1.6, -BOOM_LEN + 15], 0.14);
    member(draw, m, L.plain, 'black', [s * 0.4, 12.5, 3], [s * 1.1, 1.6, -18], 0.12);
    member(draw, m, L.plain, 'black', [s * 0.4, 12.5, 3], [s * 2.4, 1.2, 16], 0.14);
  }
  // the operator's cab slung under the boom, lit
  part(draw, m, L.plain, 'white', 2.5, -2.6, -3, 2.1, 2.3, 2.6);
  for (const s of [-1, 1] as const) lamp(glow, m, PAL.sodium, 2.2, 2.5 + s * 1.07, -2.35, -3, 0.06, 1.2, 2.1);
  lamp(glow, m, PAL.sodium, 2.6, 2.5, -2.35, -4.34, 1.8, 1.2, 0.06);
  // flood bar along the boom
  for (let z = 2; z > -BOOM_LEN + 16; z -= 8) lamp(glow, m, PAL.ice, 3.0, 0, -1.4, z, 0.7, 0.14, 0.4);
}

/** The load: four cables, a spreader and a container, in the trolley's frame (hanging from y = 0). */
function load(draw: Draw, glow: Glow, m: THREE.Matrix4, paint: 'orange' | 'blue' | 'red' | 'green', drop: number): void {
  part(draw, m, L.plain, 'black', 0, -0.4, 0, 3.4, 0.8, 4.2);
  for (const x of [-1.1, 1.1]) for (const z of [-1.6, 1.6]) member(draw, m, L.plain, 'black', [x, -0.6, z], [x * 0.95, -drop, z * 3.2], 0.11);
  part(draw, m, L.hazard, 'concrete', 0, -drop - 0.25, 0, 2.7, 0.5, 12.2);
  container(draw, new THREE.Matrix4().multiplyMatrices(m, frame(0, -drop - 0.5 - CONTAINER.h, 0)), paint, 12.2, 2);
  for (const x of [-1.25, 1.25]) for (const z of [-5.8, 5.8]) lamp(glow, m, PAL.amber, 3.0, x, -drop - 0.25, z, 0.24, 0.24, 0.24);
}

export const buildKowloonCraneYard: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, intensity, x, z);
  const beacon = ctx.fx.pulseStrip(PAL.red, KOW_RATES.beaconBlinkHz, 3.8);
  const swingers: SwingCrane[] = [];
  const bays = ctx.q.quality === 'low' ? 7 : ctx.q.quality === 'medium' ? 9 : 13;
  const paints = ['orange', 'blue', 'red', 'green'] as const;

  CRANES.forEach(([s, side, animated], ci) => {
    const f = craneFrame(ctx, s, side);
    if (!f) return;
    const base = frame(f.x, f.y, f.z, f.yaw);
    portal(draw, glow, base);
    const top = frame(f.x, f.y + BOOM_Y, f.z, f.yaw);
    if (!animated) {
      upper(draw, glow, top, bays);
      load(draw, glow, new THREE.Matrix4().multiplyMatrices(top, frame(0, -1.2, -24 - (ci % 3) * 4)), paints[ci % 4]!, 14 + (ci % 3) * 3);
      const p = at(top, 0, 2.2, -BOOM_LEN + 13);
      kit.custom(beacon, p[0], p[2]).boxAt(p[0], p[1], p[2], 0.7, 0.7, 0.7, f.yaw);
    } else {
      swingers.push({ f, index: ci, tell: ci === TELL_CRANE, phase: ci * 1.37, sway: 0.05, swing: 0.08 });
    }
    if (ci % 2 === 0) {
      const p = at(top, 0, 2.6, -BOOM_LEN + 13);
      ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: PAL.red, intensity: 360, distance: 52, volumetric: 0.6, pulse: (t) => 0.7 + 0.3 * Math.sin(t * TAU * KOW_RATES.beaconBlinkHz + ci) });
    }
    // the leg floods: a pool on the water beside the crane
    const lp = at(base, 0, 17, -6.4);
    const hit = at(base, 0, 0, -34);
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: ci % 2 ? '#ffe4bc' : '#d2eaff', intensity: 5200, distance: 92, spot: aimSpot(lp[0], lp[1], lp[2], hit[0], hit[1] - 2, hit[2], 0.78, 0.55), volumetric: 0.45 });
  });

  addSwingCranes(ctx, swingers, beacon, bays);
  yard(ctx, draw, glow);

  // ── marker lamps along the basin's banks (cosmetic family): one instanced mesh, cyan on one bank and pink on the other ──
  const lamps: SwarmItem[] = [];
  for (const side of [-1, 1] as const) {
    const e = {} as EdgePoint;
    for (let s = 3745; s < 4585; s += 14) {
      edgeAt(ctx.spline, s, side, 3.4, e);
      const g = ctx.ground.heightAt(e.x, e.z);
      const y = g > -900 ? Math.max(g, e.water) : e.water;
      if (clearOf(ctx).blocked(e.x, y + 1, e.z, 0.5, s)) continue;
      lamps.push({ x: e.x, y: y + 1.4, z: e.z, phase: (s * 0.07) % 1, tint: side < 0 ? 0 : 1 });
    }
  }
  if (lamps.length) {
    const material = createLampMaterial('kowloon:buoyLamp');
    material.vertexColors = true;
    addSwarm(ctx, {
      name: 'kowloon:buoys', geometry: markerLamp(), material, ownsMaterial: true,
      items: lamps, tints: [PAL.cyan, PAL.pink], tintScale: 3.0, wake: 300,
      pose: (it, t, m) => {
        m.makeScale(1, 1, 1);
        m.setPosition(it.x, it.y + 0.12 * Math.sin(t * TAU * 0.3 + it.phase * TAU), it.z);
      },
    });
  }
};

/**
 * A marker lamp on its stalk: a faceted globe over a dim three-sided post that runs down to the water or the bank it marks (a
 * bare globe a metre and a half up reads as a stray bauble). Vertex colours keep the post dim under the instance's tint.
 */
function markerLamp(): THREE.BufferGeometry {
  const globe = new THREE.IcosahedronGeometry(0.33, 0);
  const post = new THREE.CylinderGeometry(0.075, 0.11, 1.3, 3, 1, true).translate(0, -0.97, 0);
  const flat = post.toNonIndexed();
  const position: number[] = []; const color: number[] = [];
  for (const [g, level] of [[globe, 0], [flat, 0.13]] as const) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      // (the globe is lit from its own cap down, so that it never reads as a flat paper hexagon)
      const k = level || 0.34 + 0.9 * Math.max(0, Math.min(1, p.getY(i) / 0.56 + 0.5)) ** 2;
      position.push(p.getX(i), p.getY(i), p.getZ(i)); color.push(k, k, k);
    }
  }
  for (const g of [globe, post, flat]) g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

/** The working yard behind the cranes: crane rails, ranks of containers, sheds, lamp masts and trucks. */
function yard(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const clear = clearOf(ctx);
  const r = ctx.rng('kowloon:yard');
  const sample = createTrackSample();
  const low = ctx.q.quality === 'low';
  const ground = (x: number, z: number, fallback: number): number => { const g = ctx.ground.heightAt(x, z); return g > -900 ? g : fallback; };
  wharf(ctx, draw, glow);
  /** What a prop of the yard stands on: the wharf deck where it is the higher of the two, else the ground. */
  const floor = (e: EdgePoint): number => {
    const g = ground(e.x, e.z, e.water + 3);
    return e.s >= WHARF[0] && e.s <= WHARF[1] ? Math.max(g, wharfY(e)) : g;
  };
  for (const side of [-1, 1] as const) {
    // the two crane rails, laid along the wharf and on up the bank
    for (let s = 4166; s < 4612; s += 12) {
      for (const out of [12, 22]) {
        const a = edgeAt(spline, s, side, out, {} as EdgePoint); const b = edgeAt(spline, s + 12, side, out, {} as EdgePoint);
        const ya = floor(a); const yb = floor(b);
        draw.beam(L.plain, 'silver', a.x, ya + 0.2, a.z, b.x, yb + 0.2, b.z, 0.34, 0.3);
        if (out === 22 && s % 24 === 14) leanAt(glow(PAL.sodium, 1.2, a.x, a.z), a.x, ya + 0.35, a.z, 0.3, 0.14, 9, a.yaw);
      }
    }
    // ranks of stacked containers
    for (let s = 4162, k = 0; s < 4616; s += low ? 28 : 14.4, k++) {
      for (let row = 0; row < (low ? 2 : 4); row++) {
        const out = 31 + row * 10.5 + (row > 1 ? 6 : 0);
        spline.sampleAt(0, s + (row % 2) * 3, 0, sample);
        const u = side * (sample.halfWidth + out + r() * 1.4);
        const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
        const g = ground(x, z, -1000);
        const roll = r(); const high = 1 + Math.floor(r() * (row > 1 ? 4 : 3));
        if (g < -900 || g > 24 || roll < 0.2 || clear.blocked(x, g + 3, z, 8)) continue;
        const yaw = Math.atan2(-sample.tx, -sample.tz);
        for (let n = 0; n < high; n++) container(draw, frame(x, g - 0.15 + n * 2.65, z, yaw + (r() - 0.5) * 0.04), CONTAINER_PAINTS[(k * 3 + row * 5 + n * 7) % CONTAINER_PAINTS.length]!, 12.2, r() * 9);
        if (roll > 0.9) leanAt(glow(PAL.amber, 2.4, x, z), x, g + high * 2.65 + 0.2, z, 0.4, 0.3, 0.4);
      }
    }
    // lamp masts, trucks on the quay road, and the sheds along the back of the yard
    for (let s = 4175, k = 0; s < 4610; s += 52, k++) {
      const a = edgeAt(spline, s, side, 27, {} as EdgePoint);
      const g = floor(a);
      if (!clear.blocked(a.x, g + 3, a.z, 3, s)) {
        draw.cyl(L.plain, 'steel', a.x, g, a.z, 0.4, 0.18, 20, 7, 'none');
        for (const d of [-1, 1]) leanAt(glow(PAL.ice, 4.2, a.x, a.z), a.x + d * 0.8, g + 20.1, a.z, 0.9, 0.5, 0.9);
        draw.box(L.plain, 'black', a.x, g + 20.5, a.z, 2.8, 0.3, 1.1);
        if (k % 2 === 0) ctx.lights.add({ x: a.x, y: g + 19, z: a.z, color: '#ffe6c4', intensity: 2200, distance: 62 });
      }
      const t = edgeAt(spline, s + 24, side, 7.5, {} as EdgePoint);
      const gt = floor(t);
      if (!clear.blocked(t.x, gt + 2, t.z, 2, s) && r() < 0.8) car(draw, glow, frame(t.x, Math.max(gt, t.water - 0.4), t.z, t.yaw + (r() - 0.5) * 0.4), r() < 0.5 ? 'yellow' : 'orange', true);
      spline.sampleAt(0, s + 10, 0, sample);
      const u = side * (sample.halfWidth + 84 + r() * 16);
      const x = sample.cx + sample.rx * u; const z = sample.cz + sample.rz * u;
      const gs = ground(x, z, -1000);
      if (gs < -900 || gs > 30 || clear.blocked(x, gs + 4, z, 14)) continue;
      const yaw = Math.atan2(-sample.tx, -sample.tz);
      const h = 10 + r() * 8;
      draw.box(L.corrugated, r() < 0.5 ? 'rust' : 'slate', x, gs + h / 2, z, 16, h, 40, yaw);
      draw.box(L.corrugated, 'grey', x, gs + h + 0.8, z, 12, 1.6, 41, yaw);
      const nx = -side * sample.rx; const nz = -side * sample.rz;
      draw.panel(L.shophouse, 'concreteWarm', x + nx * 8.1, gs + 0.4, z + nz * 8.1, nx, nz, 36, 6.4, r() * 12, 0);
      draw.panel(L.signs, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, x + nx * 8.15, gs + h - 3.6, z + nz * 8.15, nx, nz, 10.4, 2.6, r() * 4, r() * 4, 1 / 2.6);
    }
  }
  // the quay edge: a kerb with a hazard coping, so the water's end is plain
  for (const side of [-1, 1] as const) {
    for (let s = 4158; s < 4590; s += 9) {
      const a = edgeAt(spline, s, side, 2.2, {} as EdgePoint); const b = edgeAt(spline, s + 9, side, 2.2, {} as EdgePoint);
      draw.beam(L.plain, 'concreteWarm', a.x, a.water - 0.45, a.z, b.x, b.water - 0.45, b.z, 1.2, 2.1);
      draw.beam(L.hazard, 'concrete', a.x, a.water + 0.68, a.z, b.x, b.water + 0.68, b.z, 1.24, 0.17);
      const i0 = edgeAt(spline, s + 0.2, side, 1.52, {} as EdgePoint); const i1 = edgeAt(spline, s + 8.8, side, 1.52, {} as EdgePoint);
      leanAt(glow(side < 0 ? PAL.cyan : PAL.pink, 2.1, i0.x, i0.z), (i0.x + i1.x) / 2, (i0.water + i1.water) / 2 + 0.34, (i0.z + i1.z) / 2, 0.08, 0.12, Math.hypot(i1.x - i0.x, i1.z - i0.z), Math.atan2(-(i1.x - i0.x), -(i1.z - i0.z)));
      if (s % 45 === 8) lampMast(glow, draw, a.x, a.water + 0.7, a.z, 7, -side * Math.cos(a.yaw), side * Math.sin(a.yaw), PAL.sodium, 0.9);
    }
  }
}

/** The wharf: the stretch of the yard whose apron would otherwise lie under the flood, and its deck's height over the water. */
export const WHARF = [4160, 4538] as const;
const WHARF_IN = 3.0;
const WHARF_OUT = 29.6;
export const wharfY = (e: EdgePoint): number => Math.max(0, e.water) + 0.36;

/** A tractor and trailer carrying a box: cab with a lit screen, bed, wheels, headlamps, tail lamps and an amber roof beacon. */
function truck(draw: Draw, glow: Glow, m: THREE.Matrix4, paint: PaintName, cab: PaintName, laden: boolean): void {
  // nose toward -Z
  part(draw, m, L.plain, cab, 0, 2.0, -6.2, 2.5, 2.5, 2.3);
  part(draw, m, L.plain, 'black', 0, 0.92, -6.2, 2.4, 0.5, 2.5);
  face(draw, m, L.carWindows, 'steel', [1.15, 2.15, -7.37], [-1.15, 2.15, -7.37], [1.15, 3.05, -7.37], [-1.15, 3.05, -7.37], [0, 0, -1], [0.25, 1.15, 1.75, 1.55]);
  part(draw, m, L.plain, 'steel', 0, 1.12, 0.6, 2.2, 0.28, 12.6);
  for (const z of [-6.3, -2.9, 3.6, 5.1]) for (const x of [-1.12, 1.12]) part(draw, m, L.plain, 'black', x, 0.55, z, 0.42, 1.1, 1.1);
  if (laden) container(draw, new THREE.Matrix4().multiplyMatrices(m, frame(0, 1.28, 0.7)), paint, 12.2, 4);
  for (const x of [-0.85, 0.85]) { lamp(glow, m, PAL.ice, 4.0, x, 1.15, -7.4, 0.32, 0.22, 0.1); lamp(glow, m, PAL.red, 3.0, x, 1.12, 6.95, 0.3, 0.18, 0.1); }
  lamp(glow, m, PAL.amber, 2.4, 0, 3.38, -6.2, 0.5, 0.2, 0.3);
}

/** A fork lift: counterweighted body, cage, mast and forks with a box on them. */
function forklift(draw: Draw, glow: Glow, m: THREE.Matrix4): void {
  part(draw, m, L.plain, 'craneYellow', 0, 0.95, 0.3, 1.5, 0.9, 2.3);
  part(draw, m, L.plain, 'black', 0, 1.15, 1.55, 1.56, 1.2, 0.5);
  for (const x of [-0.72, 0.72]) for (const z of [-0.45, 0.45]) part(draw, m, L.plain, 'black', x, 0.42, z * 2.0, 0.3, 0.84, 0.84);
  for (const x of [-0.65, 0.65]) for (const z of [-0.45, 0.95]) part(draw, m, L.plain, 'steel', x, 2.05, z, 0.09, 1.4, 0.09);
  part(draw, m, L.plain, 'black', 0, 2.8, 0.25, 1.5, 0.1, 1.6);
  for (const x of [-0.45, 0.45]) { part(draw, m, L.plain, 'steel', x, 1.9, -0.98, 0.13, 3.2, 0.13); part(draw, m, L.plain, 'silver', x, 0.9, -1.75, 0.16, 0.08, 1.5); }
  part(draw, m, L.planks, 'timber', 0, 1.45, -1.8, 1.25, 1.0, 1.2);
  lamp(glow, m, PAL.amber, 2.4, 0, 2.95, 0.25, 0.26, 0.18, 0.26);
  lamp(glow, m, PAL.ice, 4.0, 0.52, 1.45, -0.86, 0.18, 0.14, 0.08);
}

/**
 * The wharf apron behind the kerb: a deck on piles with a quay edge and bollards, a marked lorry road, the crane track bed with
 * painted stacking bays, boxes, lorries and fork lifts, and a back road under the lamp masts.
 */
function wharf(ctx: BuildContext, draw: Draw, glow: Glow): void {
  const { spline } = ctx;
  const clear = clearOf(ctx);
  const r = ctx.rng('kowloon:wharf');
  const low = ctx.q.quality === 'low';
  const bands: ReadonlyArray<readonly [number, number, (typeof L)[keyof typeof L], PaintName]> = [
    [WHARF_IN, 5.6, L.plain, 'concreteWarm'], [5.6, 11.2, L.deck, 'asphalt'], [11.2, 23.4, L.plain, 'wet'], [23.4, WHARF_OUT, L.deck, 'asphalt'],
  ];
  /** The deck point at (s, out) on `side`, `h` over the deck. */
  const P = (s: number, side: -1 | 1, out: number, h = 0): [number, number, number] => { const e = edgeAt(spline, s, side, out, {} as EdgePoint); return [e.x, wharfY(e) + h, e.z]; };
  /** Whether the wharf stands at s: not where the land already rises over it, nor where another channel needs the room. */
  const stands = (s: number, side: -1 | 1): boolean => {
    const e = edgeAt(spline, s, side, 13, {} as EdgePoint);
    const g = ctx.ground.heightAt(e.x, e.z);
    return !(g > wharfY(e) + 1.2) && !clear.blocked(e.x, wharfY(e) + 1, e.z, 6, s);
  };
  const near = (s: number, side: -1 | 1, room: number): boolean => CRANES.some(([cs, cside]) => cside === side && Math.abs(cs - s) < room);
  for (const side of [-1, 1] as const) {
    for (let s = WHARF[0], k = 0; s < WHARF[1] - 0.1; s += 9, k++) {
      if (!stands(s + 4.5, side)) continue;
      const q = Math.min(WHARF[1], s + 9);
      for (const [o0, o1, layer, paint] of bands) draw.quad(layer, paint, P(s, side, o0), P(q, side, o0), P(s, side, o1), P(q, side, o1), [0, 1, 0], [s, 0, q, o1 - o0]);
      // the deck's outer edge beam, deep enough to close the gap down to the flood
      const a = P(s, side, WHARF_OUT, -0.7); const b = P(q, side, WHARF_OUT, -0.7);
      draw.beam(L.plain, 'concreteWarm', a[0], a[1], a[2], b[0], b[1], b[2], 0.6, 1.4);
      // bollards along the quay edge
      const p = P(s + 4, side, 4.3);
      draw.cyl(L.plain, 'black', p[0], p[1], p[2], 0.26, 0.2, 0.62, 6, 'none');
      draw.cyl(L.plain, 'yellow', p[0], p[1] + 0.6, p[2], 0.33, 0.28, 0.2, 6, 'top');
      // road markings: solid edges and a lit broken centre line
      for (const out of [5.95, 10.85]) { const c = P(s, side, out, 0.03); const d = P(q, side, out, 0.03); draw.beam(L.plain, 'panelWhite', c[0], c[1], c[2], d[0], d[1], d[2], 0.2, 0.04); }
      const mid = edgeAt(spline, s + 3, side, 8.4, {} as EdgePoint);
      leanAt(glow(PAL.sodium, 1.2, mid.x, mid.z), mid.x, wharfY(mid) + 0.06, mid.z, 0.16, 0.05, 3.4, mid.yaw);
      // painted stacking bays between the rails, every other length hatched at its end
      if (!low) {
        const corners = [P(s + 0.8, side, 13.6, 0.04), P(q - 0.8, side, 13.6, 0.04), P(q - 0.8, side, 20.6, 0.04), P(s + 0.8, side, 20.6, 0.04)];
        for (let i = 0; i < 4; i++) { const c = corners[i]!; const d = corners[(i + 1) % 4]!; draw.beam(L.plain, 'yellow', c[0], c[1], c[2], d[0], d[1], d[2], 0.2, 0.04); }
        if (k % 3 === 1) { const c = P(s + 1.4, side, 11.5, 0.05); const d = P(s + 1.4, side, 13.2, 0.05); draw.beam(L.hazard, 'concrete', c[0], c[1], c[2], d[0], d[1], d[2], 0.9, 0.05); }
      }
    }
    // work lamps over the lorry road, their arms out over the deck; every other one lays a pool
    for (let s = WHARF[0] + (side < 0 ? 6 : 24), k = 0; s < WHARF[1] - 6; s += 36, k++) {
      if (!stands(s, side) || near(s, side, 8)) continue;
      const e = edgeAt(spline, s, side, 11.6, {} as EdgePoint);
      const nx = -side * Math.cos(e.yaw); const nz = side * Math.sin(e.yaw);
      lampMast(glow, draw, e.x, wharfY(e), e.z, 8.5, nx, nz, PAL.sodium, 1.2);
      if (k % 2 === 0) ctx.lights.add({ x: e.x + nx * 2, y: wharfY(e) + 8, z: e.z + nz * 2, color: '#ffd9a8', intensity: 900, distance: 34 });
    }
    // boxes in the bays, clear of the crane legs
    for (let s = WHARF[0] + 12, k = side < 0 ? 0 : 3; s < WHARF[1] - 10; s += low ? 40 : 21, k++) {
      const out = k % 2 ? 15.4 : 19.0;
      const roll = r(); const yaw = (r() - 0.5) * 0.05;
      if (near(s, side, 13) || !stands(s, side)) continue;
      const e = edgeAt(spline, s, side, out, {} as EdgePoint);
      const y = wharfY(e);
      if (roll < 0.62) {
        const high = roll < 0.24 ? 2 : 1;
        for (let n = 0; n < high; n++) container(draw, frame(e.x, y + n * 2.62, e.z, e.yaw + yaw), CONTAINER_PAINTS[(k * 5 + n * 3) % CONTAINER_PAINTS.length]!, 12.2, k * 1.7);
        if (roll < 0.3) leanAt(glow(PAL.amber, 2.4, e.x, e.z), e.x, y + high * 2.62 + 0.16, e.z, 0.34, 0.24, 0.34);
      } else if (!draw.lite) {
        forklift(draw, glow, frame(e.x, y, e.z, e.yaw + (r() - 0.5) * 2.4));
        for (let i = 0; i < 4; i++) { const f = edgeAt(spline, s + 3.5 + (i % 2) * 1.7, side, out - 1 + Math.floor(i / 2) * 1.7, {} as EdgePoint); draw.box(i % 2 ? L.planks : L.container, i % 2 ? 'timber' : 'blue', f.x, wharfY(f) + 0.7, f.z, 1.4, 1.4, 1.4, f.yaw + r() * 0.4); }
      }
    }
    // lorries on the quay road
    for (let s = WHARF[0] + (side < 0 ? 21 : 13), k = 0; s < WHARF[1] - 12; s += draw.lite ? 96 : 52, k++) {
      const turn = r(); const roll = r();
      if (!stands(s, side)) continue;
      const e = edgeAt(spline, s, side, 8.5, {} as EdgePoint);
      truck(draw, glow, frame(e.x, wharfY(e), e.z, e.yaw + (turn < 0.5 ? 0 : Math.PI)), CONTAINER_PAINTS[(k * 3 + 1) % CONTAINER_PAINTS.length]!, (['white', 'yellow', 'red', 'blue'] as const)[(k + (side < 0 ? 0 : 2)) % 4]!, roll < 0.78);
    }
  }
}

interface SwingCrane { f: CraneFrame; index: number; tell: boolean; phase: number; sway: number; swing: number }

const _p = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _q = new THREE.Quaternion();
const _qh = new THREE.Quaternion();
const _e = new THREE.Euler();
const _jib = new THREE.Matrix4();
const _hook = new THREE.Matrix4();
const _loc = new THREE.Matrix4();
const _yAxis = new THREE.Vector3(0, 1, 0);

/**
 * The quay cranes whose jib sways and whose load swings under it (the one nearest the monorail ties its sway to the collapse),
 * as FOUR instanced meshes for all of them (structure, lit parts, beacon, load): a crane is one instance of each, so the three
 * cranes cost four draws together instead of four each. Every instance matrix is rewritten while the camera is near.
 */
function addSwingCranes(ctx: BuildContext, cranes: SwingCrane[], beacon: THREE.Material, bays: number): void {
  if (!cranes.length) return;
  const steelB = new GeoBuilder();
  const loadB = new GeoBuilder();
  const glowB = new GeoBuilder();
  // modelled once at the origin: the structure and the load into city builders, every lamp into one lit builder
  const lit: Glow = () => glowB;
  upper(new Draw(() => steelB), lit, IDENTITY, bays);
  load(new Draw(() => loadB), lit, frame(0, -1.2, 0), 'orange', 18);
  const beaconB = new GeoBuilder();
  beaconB.boxAt(0, 2.2, -BOOM_LEN + 13, 0.7, 0.7, 0.7);
  const specs: Array<[string, GeoBuilder, THREE.Material, boolean]> = [
    ['steel', steelB, cityMaterial(ctx), true],
    ['glow', glowB, ctx.materials.emissive(PAL.sodium, 2.4), false],
    ['beacon', beaconB, beacon, false],
    ['load', loadB, cityMaterial(ctx), true],
  ];
  const meshes = specs.map(([n, b, mat, city]) => {
    const mesh = new THREE.InstancedMesh(city ? cityGeometry(b) : b.build(false), mat, cranes.length);
    mesh.name = `kowloon:crane:${n}`;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ctx.root.add(mesh);
    b.clear();
    return mesh;
  });
  const [steelM, glowM, beaconM, loadM] = meshes as [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh];
  const catIndex = ctx.layout.catastrophes.findIndex((c) => c.id === 'monorailCollapse');

  const write = (c: SwingCrane, i: number, time: number): void => {
    // jib: yaws about the crane's vertical axis; the load hangs from the trolley, 22 m out along the boom, and swings on two axes
    _q.setFromAxisAngle(_yAxis, c.f.yaw + c.sway * Math.sin(time * TAU * 0.14 + c.phase));
    _jib.compose(_p.set(c.f.x, c.f.y + BOOM_Y, c.f.z), _q, _one);
    steelM.setMatrixAt(i, _jib); glowM.setMatrixAt(i, _jib); beaconM.setMatrixAt(i, _jib);
    _e.set(c.swing * 0.5 * Math.sin(time * TAU * 0.23 + c.phase), 0, c.swing * Math.sin(time * TAU * 0.3 + c.phase * 1.7), 'XYZ');
    _qh.setFromEuler(_e);
    _hook.multiplyMatrices(_jib, _loc.compose(_p.set(0, 0, -22), _qh, _one));
    loadM.setMatrixAt(i, _hook);
  };
  const flush = (): void => { for (const m of meshes) m.instanceMatrix.needsUpdate = true; };
  cranes.forEach((c, i) => write(c, i, 0));
  flush();

  const part2: DynamicPart = {
    update(_dt, time, camera, world: WorldState | null): void {
      let near = false;
      for (const c of cranes) if (Math.hypot(camera.position.x - c.f.x, camera.position.z - c.f.z) < 1500) { near = true; break; }
      if (!near) return;
      cranes.forEach((c, i) => {
        let target = c.tell ? 0.09 : 0.04;
        let swing = c.tell ? 0.16 : 0.08;
        if (c.tell && world && catIndex >= 0) {
          const cat = world.catastrophes[catIndex];
          if (cat && cat.phase === 1) { target = 0.2; swing = 0.34; }
          else if (cat && cat.phase === 2) { target = 0.02; swing = 0.04; }
        }
        // slow: sway at about 0.14 Hz, load at 0.3 Hz; the amplitude eases toward its target
        c.sway += (target - c.sway) * 0.02;
        c.swing += (swing - c.swing) * 0.02;
        write(c, i, time);
      });
      flush();
    },
    dispose(): void {
      for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); m.dispose(); }
    },
  };
  ctx.addDynamic(part2);
}
