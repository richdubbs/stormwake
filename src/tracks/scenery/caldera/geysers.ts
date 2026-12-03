/**
 * CALDERA ABYSS: the geysers of Geyser Bay, drawn as objects that read from the far end of the straight.
 *
 * The plumes stand at the layout's jet boosters of the bay and as bank vents (./sites.ts). Each is:
 *   - a JET: three nested billowing columns of water and steam (a dense white core, a torn middle, thin wisps), lit orange from the
 *     vent at the base, flared and falling apart at the top; the booster is always on, so it idles low and swells in the smooth
 *     eruption of flash.ts geyserEnvelope (SIM time, the same on every client)
 *   - a billowing crown, falling spray thrown off it, drops flung round the vent, churned water spreading from its foot and dying
 *     into the sea, a glow, a light and a mist volume
 *   - at the banks: wet sinter terraces built up against the wall, with a hot pool on each step; on the line: a low sinter cone
 *     breaking the water, stepped basins with broken rims round a jagged throat (it stands under the flight off the ramp)
 *
 * Nothing flashes, nothing is a screen effect; a jet thins out when the camera is almost inside it so it never veils the view.
 */
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, clamp, cos, float, fract, length, mix, mx_noise_float, normalView, positionLocal, positionView, positionWorld,
  pow, sin, smoothstep, uv, vec2, vec3,
} from 'three/tsl';
import type { BuildContext } from '../kit/types';
import { boulder, spike, talus } from './art/geo';
import { boilFoam, boilGeometry } from './art/laneFoam';
import { rock } from './art/materials';
import { PAL, scaled, site, xf } from './common';
import { GEYSER_IDLE, SWELLS, geyserEnvelope } from './flash';
import {
  buildSprites, createEmberMaterial, createGlowPadMaterial, createPlumeMaterial, ownedPart, shared, spriteMesh, writeVentEnvelope,
  type CalderaFx, type SpriteSeed,
} from './fxKit';
import { geyserSites, type GeyserSite } from './sites';
import { WIND } from './world';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;
const TAU = Math.PI * 2;

/** Height of the sinter terraces of a bank vent over the water (m). */
export const TERRACE_H = 3.4;
/** The cone on the racing line never stands higher than this over the water (m): the flight off the ramp passes well above it. */
export const CONE_TOP_M = 2.1;

// ───────────────────────────── the jet ─────────────────────────────

/** Segments round and rows up a jet on each preset: the billows are the material's, so the lean presets need few. */
const JET_CUT: Record<string, readonly [number, number]> = { extreme: [15, 18], ultra: [15, 18], high: [13, 16], medium: [11, 14], low: [10, 12] };

/** Nested open tubes of unit radius and height: uv = (around, up), aLayer = 0 core, 1 body, 2 wisps. */
export function jetGeometry(quality = 'ultra'): THREE.BufferGeometry {
  const [seg, rows] = JET_CUT[quality] ?? JET_CUT.ultra!;
  const layers: ReadonlyArray<readonly [number, number]> = [[0.34, 0.78], [0.66, 1.45], [0.95, 2.1]];
  const pos: number[] = [];
  const uvs: number[] = [];
  const layer: number[] = [];
  const idx: number[] = [];
  layers.forEach(([r0, r1], l) => {
    const first = pos.length / 3;
    for (let i = 0; i <= rows; i++) {
      const v = i / rows;
      const r = (r0 + (r1 - r0) * Math.pow(v, 1.6)) * (v > 0.86 ? 1 - Math.pow((v - 0.86) / 0.14, 2) * 0.82 : 1);
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * TAU;
        pos.push(Math.cos(a) * r, v * (l === 0 ? 0.97 : l === 1 ? 1 : 0.92), Math.sin(a) * r);
        uvs.push(j / seg, v);
        layer.push(l);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < seg; j++) {
        const a = first + i * (seg + 1) + j;
        idx.push(a, a + seg + 1, a + 1, a + 1, a + seg + 1, a + seg + 2);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_v, i) => (i % 3 === 1 ? 0 : pos[i]!)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export function createJetMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:geyserJet';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  const t = fx.time as unknown as F;
  const l = attribute('aLayer', 'float');
  const v = uv().y;
  const a = uv().x.mul(TAU);
  // billows climbing the column: the silhouette is never a smooth tube
  const nq = vec3(cos(a).mul(2.3).add(l.mul(7)), v.mul(9).sub(t.mul(4.2)), sin(a).mul(2.3).add(positionWorld.x.mul(0.013)));
  const n1 = mx_noise_float(nq);
  const n2 = mx_noise_float(nq.mul(vec3(2.4, 2.1, 2.4)).add(vec3(3.1, t.mul(-3.4), 1.7)));
  const billow = float(1).add(n1.mul(0.42).add(n2.mul(0.2)).mul(v.mul(0.9).add(0.35)));
  m.positionNode = positionLocal.mul(vec3(billow, 1, billow)).add(vec3(0, n2.mul(0.018), 0));
  const white = vec3(0.93, 0.97, 1.02);
  const lit = vec3(1.75, 0.72, 0.24);
  let col = mix(lit, white, smoothstep(0.015, 0.3, v)) as unknown as V3;
  col = col.mul(n1.mul(0.24).add(n2.mul(0.16)).add(0.92)) as unknown as V3;
  // ropes of water rushing up inside the steam: long bright strands and the shadowed gaps between them
  const ropes = mx_noise_float(vec3(cos(a).mul(6.5).add(l.mul(3)), v.mul(3.1).sub(t.mul(5.6)), sin(a).mul(6.5)));
  col = col.mul(ropes.mul(0.42).add(0.96)) as unknown as V3;
  // a cool shade on the side turned from the fire
  col = mix(col, vec3(0.42, 0.46, 0.6), smoothstep(0.1, 0.9, normalView.x.mul(0.5).add(0.5)).mul(0.42).mul(smoothstep(0.1, 0.4, v))) as unknown as V3;
  m.colorNode = col;
  const facing = normalView.dot(positionView.negate().normalize()).abs();
  const soft = mix(float(1), smoothstep(0.02, 0.5, facing), smoothstep(0, 1, l));
  const torn = smoothstep(-0.34, 0.2, n1.add(n2.mul(0.55)).sub(v.mul(v).mul(0.9)).add(l.oneMinus().mul(0.5)).sub(l.mul(0.12)));
  const layerAlpha = mix(float(0.97), mix(float(0.84), float(0.46), l.sub(1).max(0)), l.min(1));
  const top = smoothstep(0.72, 1.0, v.add(n1.mul(0.16))).oneMinus();
  const foot = smoothstep(0.0, 0.018, v);
  const near = smoothstep(7, 26, length(positionWorld.sub(cameraPosition)));
  m.opacityNode = clamp(soft.mul(torn).mul(layerAlpha).mul(top).mul(foot).mul(near), 0, 0.96);
  return m;
}

/** Spray thrown off the crown of each jet: it rises a little, spreads and falls. aVent = (full height, envelope). */
function createFallMaterial(fx: CalderaFx): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'caldera:geyserFall';
  m.transparent = true;
  m.depthWrite = false;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const vent = attribute('aVent', 'vec2');
  const t = fx.time as unknown as F;
  const h = vent.x.mul(float(GEYSER_IDLE).add(vent.y.mul(1 - GEYSER_IDLE)));
  const k = fract(t.div(info.y).add(info.z));
  const age = k.mul(info.y);
  const pos = org.add(vec3(0, h.mul(0.86), 0)).add(vel.mul(age)).add(vec3(0, -4.6, 0).mul(age.mul(age)));
  m.positionNode = pos;
  // taller than wide: water on its way down draws out into streaks
  const grow = info.x.mul(float(0.62).add(k.mul(1.1)));
  m.scaleNode = vec2(grow.mul(0.72), grow.mul(float(1.0).add(k.mul(1.1))));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  const n = mx_noise_float(vec3(q.x.mul(7).add(info.w.mul(9)), q.y.mul(3.2).add(t.mul(0.7)), t.mul(0.3)));
  const body = smoothstep(0.0, 1.0, d).oneMinus().mul(smoothstep(-0.45, 0.55, n).mul(0.85).add(0.15));
  const above = smoothstep(0, 3, pos.y.sub(org.y));
  const near = smoothstep(6, 22, length(pos.sub(cameraPosition)));
  m.colorNode = mix(vec3(0.95, 0.74, 0.58), vec3(0.74, 0.8, 0.9), smoothstep(0, 9, pos.y.sub(org.y)));
  m.opacityNode = body.mul(smoothstep(0.0, 0.12, k)).mul(smoothstep(0.55, 1.0, k).oneMinus()).mul(0.5).mul(above).mul(near).mul(vent.y.mul(0.75).add(0.25));
  return m;
}

/** A ring of foam racing out over the water (the rig's splash): a flat annulus of radius 1. */
export function createRingMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:geyserRing';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  const t = fx.time as unknown as F;
  const r = length(positionLocal.xz);
  const n = mx_noise_float(vec3(positionWorld.x.mul(0.55), positionWorld.z.mul(0.55), t.mul(0.9)));
  const wave = pow(sin(r.mul(21).sub(t.mul(5)).add(n.mul(2.4))).mul(0.5).add(0.5), float(2.2));
  const band = smoothstep(0.12, 0.34, r).mul(smoothstep(0.62, 1.0, r).oneMinus());
  m.colorNode = mix(vec3(1.5, 0.82, 0.46), vec3(0.86, 0.92, 0.95), smoothstep(0.2, 0.55, r));
  m.opacityNode = clamp(band.mul(wave.mul(0.72).add(0.12)).mul(n.mul(0.6).add(0.78)), 0, 0.85);
  return m;
}

// ───────────────────────────── sinter ─────────────────────────────

/** Terraces of wet sinter built up against the wall under a bank vent: stacked stepped discs with hot pools. */
function terraces(ctx: BuildContext, g: GeyserSite, wy: number, side: -1 | 1, rnd: () => number): { x: number; y: number; z: number } {
  const f = { ...site(ctx, g.s, 0, 0) };
  const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
  const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
  const at = (u: number, along: number): [number, number] => [f.cx + f.rx * side * u + tx * along, f.cz + f.rz * side * u + tz * along];
  const hw = f.halfWidth;
  const sinter = (x: number, z: number): ReturnType<typeof rock> => rock(ctx, 'sinter', x, z, wy);
  const steps: ReadonlyArray<readonly [u: number, along: number, r: number, top: number]> = [
    [hw + 1.5, 0, 2.8, TERRACE_H], [hw + 0.7, -3.1, 2.1, 2.3], [hw + 0.8, 3.0, 2.2, 2.0], [hw + 0.2, -5.2, 1.4, 1.15], [hw + 0.15, 1.1, 1.5, 0.95], [hw + 0.3, 5.5, 1.3, 0.7],
  ];
  for (const [u, along, r, top] of steps) {
    const [x, z] = at(u, along);
    const gx = sinter(x, z);
    // a flared lip over a ribbed drum: water has built it layer on layer
    gx.lathe(xf(x, wy - 4, z, 1, 1, 1, rnd() * 6), [r * 1.1, 0, r * 0.96, 4, r * 0.86, 4 + top * 0.45, r * 1.04, 4 + top * 0.56, r * 0.86, 4 + top * 0.7, r * 0.9, 4 + top * 0.9, r * 1.08, 4 + top, r * 0.86, 4 + top + 0.18, r * 0.62, 4 + top - 0.06], 11);
    ctx.kit.emissive(PAL.magmaHot, 1.5, x, z).cylAt(x, wy + top - 0.16, z, r * 0.66, r * 0.66, 0.14, 11, 'top');
  }
  const [vx, vz] = at(hw + 1.5, 0);
  // the vent's throat: a knot of crusted blocks round the top pool
  const blocks = sinter(vx, vz);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    boulder(blocks, vx + Math.cos(a) * 1.85, wy + TERRACE_H + 0.2, vz + Math.sin(a) * 1.85, 0.62, 0.42 + rnd() * 0.45, 0.62, k, rnd() * 6);
  }
  const [bx, bz] = at(hw + 4.2, 0);
  talus(rock(ctx, 'sulfur', bx, bz, wy), bx, wy + 1.4, bz, 3.4, 6, 1.5, rnd);
  return { x: vx, y: wy + TERRACE_H - 0.1, z: vz };
}

/**
 * The cone of the vent that stands in the race's own water: sinter built up in low steps out of the sea, two rings of shallow basins
 * with scalloped, broken rims and dams between them, a ragged throat of upstanding crust and the glow down its neck. Nothing of it is
 * a circle: every radius and rim wanders with the angle.
 */
function sinterCone(ctx: BuildContext, x: number, y: number, z: number, rnd: () => number): void {
  const SEG = 44;
  const ph = [rnd() * TAU, rnd() * TAU, rnd() * TAU, rnd() * TAU, rnd() * TAU, rnd() * TAU];
  const wander = (a: number, k: number): number => 0.5 * Math.sin(3 * a + ph[k]!) + 0.3 * Math.sin(5 * a + ph[(k + 1) % 6]!) + 0.22 * Math.sin(11 * a + ph[(k + 2) % 6]!);
  /** -1 where a rim has broken away, 0 where it stands. */
  const broken = (a: number, k: number): number => (Math.sin(4 * a + ph[(k + 3) % 6]!) + Math.sin(7 * a + ph[(k + 4) % 6]!) < -1.05 ? -1 : 0);
  const dams = Array.from({ length: 7 }, (_, i) => ((i + 0.25 + rnd() * 0.5) / 7) * TAU);
  const outerDams = Array.from({ length: 9 }, (_, i) => ((i + 0.2 + rnd() * 0.6) / 9) * TAU);
  const onDam = (a: number, list: readonly number[], half: number): boolean => list.some((d) => Math.abs(Math.atan2(Math.sin(a - d), Math.cos(a - d))) < half);
  type Ring = (a: number) => readonly [r: number, h: number];
  const throatR: Ring = (a) => [1.38 + 0.14 * wander(a, 0), 1.65 + 0.38 * wander(a * 2, 1)];
  const bR = (a: number): number => 3.1 + 0.42 * wander(a, 1);
  const cR = (a: number): number => 4.55 + 0.55 * wander(a, 2);
  const dR = (a: number): number => 5.85 + 0.62 * wander(a, 3);
  const rim1: Ring = (a) => [bR(a), 1.26 + 0.17 * wander(a * 3, 2) + broken(a, 0) * 0.55];
  const rim2: Ring = (a) => [cR(a), 0.8 + 0.14 * wander(a * 3, 3) + broken(a, 1) * 0.46];
  const rim3: Ring = (a) => [dR(a), 0.42 + 0.16 * wander(a * 2, 4) + broken(a, 2) * 0.55];
  const floor1 = (a: number): number => (onDam(a, dams, 0.1) ? 1.16 : 0.52);
  const floor2 = (a: number): number => (onDam(a, outerDams, 0.075) ? 0.7 : 0.16);
  const bands: Ring[][] = [
    [() => [0.72, -0.8], (a) => [1.02 + 0.08 * wander(a, 5), 0.7], throatR],
    [throatR, (a) => [1.72 + 0.1 * wander(a, 4), 1.34], (a) => [2.05, 1.06 + 0.1 * wander(a * 3, 0)], (a) => [bR(a) - 0.34, 0.99], rim1],
    [rim1, (a) => [bR(a) + 0.17, 0.82 + broken(a, 0) * 0.4], (a) => [bR(a) + 0.3, floor1(a)]],
    [(a) => [bR(a) + 0.3, floor1(a)], (a) => [cR(a) - 0.34, floor1(a) - 0.03], rim2],
    [rim2, (a) => [cR(a) + 0.18, 0.44 + broken(a, 1) * 0.32], (a) => [cR(a) + 0.32, floor2(a)]],
    [(a) => [cR(a) + 0.32, floor2(a)], (a) => [dR(a) - 0.34, floor2(a) - 0.03], rim3],
    [rim3, (a) => [dR(a) + 0.36, -0.36], (a) => [dR(a) + 1.1, -1.7]],
  ];
  const g = rock(ctx, 'sinter', x, z, y);
  for (const band of bands) {
    const pts: number[] = [];
    for (const ring of band) {
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * TAU;
        const [r, h] = ring(a % TAU);
        pts.push(x + Math.cos(a) * r, y + Math.min(CONE_TOP_M, h), z + Math.sin(a) * r);
      }
    }
    g.grid(band.length, SEG + 1, pts, { closeCols: true });
  }
  // the throat: upstanding teeth of crust leaning out
  for (let k = 0; k < 15; k++) {
    const a = ((k + rnd() * 0.6) / 15) * TAU;
    const r = 1.34 + rnd() * 0.3;
    spike(g, x + Math.cos(a) * r, y + 1.0, z + Math.sin(a) * r, 0.2 + rnd() * 0.24, 0.5 + rnd() * 0.7, k, Math.atan2(Math.cos(a), Math.sin(a)), 0.3 + rnd() * 0.45);
  }
  // knobs of crust on the outer steps and blocks broken off them lying in the shallows
  for (let k = 0; k < 18; k++) {
    const a = rnd() * TAU;
    const r = k < 8 ? bR(a) + 0.5 + rnd() * 0.6 : dR(a) + 0.25 + rnd() * 1.1;
    const size = 0.22 + rnd() * (k < 8 ? 0.2 : 0.46);
    boulder(g, x + Math.cos(a) * r, y + (k < 8 ? 0.62 : -0.02), z + Math.sin(a) * r, size * 1.2, size * 0.7, size, k, rnd() * 6, rnd() * 0.5);
  }
  // hot water standing in the basins: warm over the inner ring, mineral green in the outer one
  const pool = (r0: (a: number) => number, r1: (a: number) => number, level: number, list: readonly number[], half: number, color: string, gain: number): void => {
    const em = ctx.kit.emissive(color, gain, x, z);
    for (let i = 0; i < list.length; i++) {
      const from = list[i]! + half + 0.03;
      let to = list[(i + 1) % list.length]! - half - 0.03;
      if (to < from) to += TAU;
      // a basin whose rim has broken away has drained
      if (broken(((from + to) / 2) % TAU, list === dams ? 1 : 2) < 0 || to - from < 0.12) continue;
      const cols = Math.max(3, Math.ceil((to - from) / 0.14));
      const pts: number[] = [];
      for (const edge of [0, 1] as const) {
        for (let j = 0; j <= cols; j++) {
          const a = from + ((to - from) * j) / cols;
          const am = a % TAU;
          const end = j === 0 || j === cols ? 0.28 : 0;
          const r = edge === 0 ? r0(am) + end : r1(am) - end;
          pts.push(x + Math.cos(a) * r, y + level, z + Math.sin(a) * r);
        }
      }
      em.grid(2, cols + 1, pts);
    }
  };
  pool((a) => bR(a) + 0.4, (a) => cR(a) - 0.4, 0.66, dams, 0.1, PAL.magmaHot, 0.8);
  pool((a) => cR(a) + 0.42, (a) => dR(a) - 0.4, 0.26, outerDams, 0.075, '#3fae9a', 0.42);
  // the glow far down the neck
  ctx.kit.emissive(PAL.magmaHot, 2.6, x, z).cylAt(x, y - 0.25, z, 0.86, 0.86, 0.1, 14, 'top');
}

// ───────────────────────────── build ─────────────────────────────

const PLUME_LOOK = { base: [1.7, 0.85, 0.42] as [number, number, number], top: [0.8, 0.8, 0.86] as [number, number, number], alpha: 0.17 };

export interface GeyserArt { sites: GeyserSite[]; jets: Array<{ index: number; x: number; y: number; z: number; height: number }> }

export function buildGeysers(ctx: BuildContext, fx: CalderaFx): GeyserArt {
  const sites = geyserSites(ctx);
  const rnd = ctx.rng('bay:geysers');
  const plumes: SpriteSeed[] = [];
  const falling: SpriteSeed[] = [];
  const embers: SpriteSeed[] = [];
  const heights: number[] = [];
  const plumeRanges: Array<[number, number]> = [];
  const fallRanges: Array<[number, number]> = [];
  const dropRanges: Array<[number, number]> = [];
  const jetMat = shared(fx, 'geyser:jet', () => createJetMaterial(fx));
  const jetGeo = jetGeometry(ctx.quality);
  const padGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const padMat = shared(fx, 'pad:vent', () => createGlowPadMaterial(fx, SWELLS.vent, PAL.magma, 1.35));
  const meshes: THREE.Mesh[] = [];
  const jets: Array<{ mesh: THREE.Mesh; index: number; height: number; radius: number }> = [];
  const art: GeyserArt = { sites, jets: [] };
  sites.forEach((g, vi) => {
    const f = { ...site(ctx, g.s, 0, 0) };
    const p = { ...site(ctx, g.s, g.u, 0) };
    const side: -1 | 1 = g.u < 0 ? -1 : 1;
    let mouth = { x: p.x, y: p.y + 0.15, z: p.z };
    if (!g.onLine) {
      const wy = site(ctx, g.s, side * f.halfWidth, 0).y;
      mouth = terraces(ctx, g, wy, side, rnd);
    } else {
      // on the line the spout rises from the water itself, through a low cone of sinter it has built for itself
      sinterCone(ctx, p.x, p.y, p.z, ctx.rng(`bay:cone:${vi}`));
      mouth = { x: p.x, y: p.y + 0.3, z: p.z };
    }
    const waterY = g.onLine ? p.y : site(ctx, g.s, side * f.halfWidth, 0).y;
    heights.push(g.height);
    const radius = g.great ? 3.9 : g.onLine ? 2.8 : 2.05;
    const jet = new THREE.Mesh(jetGeo, jetMat);
    jet.name = 'caldera:geyserJet';
    jet.position.set(mouth.x, mouth.y, mouth.z);
    jet.scale.set(radius, g.height * GEYSER_IDLE, radius);
    jet.renderOrder = 7;
    jet.userData.cullDist = 900;
    jet.frustumCulled = false;
    ctx.root.add(jet);
    const rx = g.onLine ? mouth.x : mouth.x - f.rx * side * 3.2;
    const rz = g.onLine ? mouth.z : mouth.z - f.rz * side * 3.2;
    // churned water spreading from the foot (round the cone on the line; out from the terraces at a bank)
    const bu = g.onLine ? g.u : g.u - side * 3.2;
    boilFoam(ctx, `geyserFoam:${vi}`, boilGeometry(ctx, 0, g.s, bu, g.onLine ? 5.2 : 0.8, g.onLine ? 13.5 : 8.5, g.onLine ? 1 : 0.9, 8, 40));
    meshes.push(jet);
    jets.push({ mesh: jet, index: g.index, height: g.height, radius });
    art.jets.push({ index: g.index, x: mouth.x, y: mouth.y, z: mouth.z, height: g.height });

    const from = plumes.length;
    const n = scaled(g.onLine ? 34 : 22, ctx.q.density, 10);
    for (let i = 0; i < n; i++) {
      const ang = rnd() * TAU;
      const rad = Math.sqrt(rnd()) * radius;
      plumes.push({
        x: mouth.x, y: mouth.y, z: mouth.z, vx: Math.cos(ang) * rad, vy: 0.5 + rnd() * 0.58, vz: Math.sin(ang) * rad,
        size: radius * (1.25 + rnd() * 1.2), life: 3.4 + rnd() * 2.2, phase: rnd(), seed: rnd(), vent: vi,
      });
    }
    plumeRanges.push([from, plumes.length]);
    const from2 = falling.length;
    for (let i = 0; i < scaled(g.great ? 80 : 44, ctx.q.density, 16); i++) {
      const ang = rnd() * TAU;
      const out = 0.7 + rnd() * (g.great ? 4.2 : 3.0);
      falling.push({
        x: mouth.x, y: mouth.y, z: mouth.z, vx: Math.cos(ang) * out + WIND.x * 0.35, vy: 2.0 + rnd() * 5, vz: Math.sin(ang) * out + WIND.z * 0.35,
        size: 0.8 + rnd() * 1.5, life: 1.8 + rnd() * 1.9, phase: rnd(), seed: rnd(), vent: vi,
      });
    }
    // the crown: big torn billows rolling off the top of the column and sagging away on every side
    for (let i = 0; i < scaled(g.great ? 40 : 14, ctx.q.density, 8); i++) {
      const ang = rnd() * TAU;
      const out = 1.2 + rnd() * (g.great ? 4.6 : 2.4);
      falling.push({
        x: mouth.x, y: mouth.y + g.height * 0.02, z: mouth.z, vx: Math.cos(ang) * out + WIND.x * 0.7, vy: 1.2 + rnd() * 3.4, vz: Math.sin(ang) * out + WIND.z * 0.7,
        size: radius * (0.75 + rnd() * 0.9), life: 1.5 + rnd() * 1.3, phase: rnd(), seed: rnd(), vent: vi,
      });
    }
    fallRanges.push([from2, falling.length]);
    // drops flung out round the vent (their own short "height", so they leave from the throat)
    const low = heights.push(g.onLine ? 2.4 : 1.6) - 1;
    const from3 = falling.length;
    for (let i = 0; i < scaled(g.great ? 90 : 20, ctx.q.density, 8); i++) {
      const ang = rnd() * TAU;
      const out = 1.4 + rnd() * 4.2;
      falling.push({
        x: mouth.x, y: mouth.y, z: mouth.z, vx: Math.cos(ang) * out, vy: 4.5 + rnd() * 6, vz: Math.sin(ang) * out,
        size: 0.2 + rnd() * 0.36, life: 1.1 + rnd() * 1.0, phase: rnd(), seed: rnd(), vent: low,
      });
    }
    dropRanges.push([from3, falling.length]);
    // the updraft: embers rising with the plume (over the Great Geyser it leads the eye up to the chain of cores)
    for (let i = 0; i < scaled(g.great ? 46 : 18, ctx.q.density, 8); i++) {
      embers.push({
        x: mouth.x + (rnd() - 0.5) * 6, y: mouth.y + rnd() * 6, z: mouth.z + (rnd() - 0.5) * 6,
        vx: WIND.x * 0.8 + (rnd() - 0.5) * 2, vy: 5 + rnd() * 7, vz: WIND.z * 0.8 + (rnd() - 0.5) * 2,
        size: 0.16 + rnd() * 0.2, life: 4 + rnd() * 3, phase: rnd(), seed: rnd(),
      });
    }
    // the vent glow lying on the water round a bank vent (the cone on the line has its own pools for that)
    if (!g.onLine) {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.name = 'caldera:ventPad';
      pad.position.set(rx, waterY + 0.18, rz);
      pad.scale.setScalar(15);
      pad.renderOrder = 4;
      pad.userData.cullDist = 520;
      ctx.root.add(pad);
      meshes.push(pad);
    }
    ctx.lights.add({
      x: rx, y: mouth.y + (g.onLine ? 7.5 : 4.5), z: rz, color: PAL.magmaHot, intensity: g.onLine ? 520 : 720, distance: g.onLine ? 54 : 46, volumetric: g.onLine ? 0.4 : 0.55,
      pulse: () => 0.62 + 0.38 * geyserEnvelope(fx.sim, g.index),
    });
    ctx.mist.push({ x: rx, y: waterY, z: rz, radius: g.onLine ? 13 : 11, height: g.onLine ? 18 : 14, density: g.onLine ? 0.24 : 0.24 });
  });

  const plumeGeo = buildSprites(plumes, 10, heights);
  const fallGeo = buildSprites(falling, 14, heights);
  const emberGeo = buildSprites(embers, 6);
  meshes.push(
    // a hand-set distance: the plumes are what the eye finds down the straight (also keeps them out of the cosmetic governor)
    spriteMesh(ctx, 'caldera:geyserPlume', plumeGeo, shared(fx, 'plume', () => createPlumeMaterial(fx, PLUME_LOOK)), { renderOrder: 8, cullDist: 900 }),
    spriteMesh(ctx, 'caldera:geyserSpray', fallGeo, shared(fx, 'geyser:fall', () => createFallMaterial(fx)), { renderOrder: 8, cullDist: 700 }),
    spriteMesh(ctx, 'caldera:motes', emberGeo, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9, cullDist: 620 }),
  );
  ownedPart(ctx, meshes, [plumeGeo, fallGeo, emberGeo, jetGeo, padGeo], (_dt, time) => {
    for (let i = 0; i < jets.length; i++) {
      const j = jets[i]!;
      const env = geyserEnvelope(fx.sim, j.index);
      const col = GEYSER_IDLE + (1 - GEYSER_IDLE) * env;
      // the jet shivers a little in height, a few per cent, on slow sines (no brightness moves)
      const shiver = 1 + 0.025 * Math.sin(time * 5.1 + j.index * 2) + 0.018 * Math.sin(time * 8.3 + j.index);
      j.mesh.scale.set(j.radius * (0.68 + 0.32 * env), j.height * col * shiver, j.radius * (0.68 + 0.32 * env));
      const [a, b] = plumeRanges[i]!;
      writeVentEnvelope(plumeGeo, a * 4, b * 4, env);
      const [c, d] = fallRanges[i]!;
      writeVentEnvelope(fallGeo, c * 4, d * 4, env);
      const [e, h] = dropRanges[i]!;
      writeVentEnvelope(fallGeo, e * 4, h * 4, env);
    }
  });
  return art;
}
