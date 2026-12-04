/**
 * CALDERA ABYSS, WHIRLPOOL SLINGSHOT (SECTORS.whirlpoolSlingshot: the 270 degree left turn at R 250 m round the island, 88 m wide,
 * a 5 to 9 m/s current and the vortex booster):
 *
 *   - the current: spiral bands of foam lying ON the water (they follow the banked surface), drawn toward the inner side and running
 *     with the layout's flow; a dark swirl with a glowing vent sunk in it on the inner third (./vortex.ts); spray sheared off at the
 *     outer rim.
 *     After the lap-2 collapse (the catastrophe state of ./fxKit) the bands double, brighten and race, the swirl swells and the rim
 *     smokes: the maelstrom. The flow time is integrated on the CPU, so the speed-up never jumps a phase.
 *   - the booster (drawn only here: no conduit, no arches over the water): ember-lit foam chevrons on the water over the booster's
 *     range with a slow wave running forward along them, and at both of its ends a pair of iron fire baskets, on a basalt stack
 *     where there is room and on a bracket out of the wall where there is none
 *   - the long outer wall broken up: column buttresses, lava pouring down it, vent ledges (./whirlWall.ts)
 *   - the island: a cliff of basalt columns round its shore with glowing joints at the waterline, and the rig's works on top: a
 *     trussed deck, domed tanks, pipe racks and valves, a control house, a flare mast that burns all race, fumaroles and cracks
 *   - the rig itself (./rig.ts)
 *
 * Nothing flashes: every pulse is a registry swell or pattern (./flash.ts). Nothing of the island stands in any water.
 */
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, clamp, float, length, mix, normalize, positionLocal, positionWorld, pow, sin, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, SceneryModule } from '../kit/types';
import { boulder, cluster, column, mast, pipe, talus } from './art/geo';
import { crack, LavaSet, type LavaRow } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute, inMouth, mainClearance, routeClearance } from './clear';
import { PAL, SECTORS, calderaS, lowKind, scaled, site, whirlpoolCentre } from './common';
import { PATTERNS, SWELLS, swellPulse } from './flash';
import {
  buildSprites, calderaFx, createEmberMaterial, createFlameMaterial, createSteamMaterial, newUniform, ownedPart, shared, spriteMesh, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { wallAt } from './geyserBay';
import { PAD, buildRig, rigStand, type RigInfo } from './rig';
import { buildVortex } from './vortex';
import { buildWhirlWall } from './whirlWall';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;
const TAU = Math.PI * 2;

/** The arc of the turn: centre, start angle and signed sweep (rad), radius. */
export interface Arc { cx: number; cz: number; th0: number; sweep: number; radius: number; halfWidth: number; length: number }

export interface WhirlpoolInfo {
  arc: Arc;
  /** Foam bands of the current (both states). */
  bands: number;
  boosters: Array<{ s0: number; s1: number; fromLayout: boolean }>;
  wakeArcs: number;
  pylons: number;
  cliffColumns: number;
  rig: RigInfo | null;
  /** Largest deviation (m) of the arc's samples from the circle of the arc. */
  circleError: number;
}

let lastInfo: WhirlpoolInfo | null = null;
/** What the last build made (tests). */
export const whirlpoolInfo = (): WhirlpoolInfo | null => lastInfo;

/** The arc of the whirlpool turn as the layout draws it (pure). */
export function whirlpoolArc(ctx: BuildContext): Arc & { error: number } {
  const c = whirlpoolCentre(ctx);
  const a0 = site(ctx, c.s0, 0, 0);
  const th0 = Math.atan2(a0.z - c.z, a0.x - c.x);
  // which way round: the sign of (centre -> boat) x tangent
  const cross = (a0.x - c.x) * a0.tz - (a0.z - c.z) * a0.tx;
  const sign = cross >= 0 ? 1 : -1;
  const sweep = sign * Math.PI * 1.5;
  let error = 0;
  for (let k = 0; k <= 12; k++) {
    const f = site(ctx, c.s0 + ((c.s1 - c.s0) * k) / 12, 0, 0);
    error = Math.max(error, Math.abs(Math.hypot(f.x - c.x, f.z - c.z) - c.radius));
  }
  const mid = site(ctx, (c.s0 + c.s1) / 2, 0, 0);
  return { cx: c.x, cz: c.z, th0, sweep, radius: c.radius, halfWidth: mid.halfWidth, length: c.radius * Math.abs(sweep), error };
}

/** The vortex boosters of the turn: the layout's, or the landmarks' range where it has none yet. */
export function vortexBoosters(ctx: BuildContext): Array<{ s0: number; s1: number; fromLayout: boolean }> {
  const sec = SECTORS.whirlpoolSlingshot;
  const out: Array<{ s0: number; s1: number; fromLayout: boolean }> = [];
  for (const b of ctx.layout.boosters) {
    if (b.branch !== 0 || b.kind !== 'vortex' || b.s1 < sec.s0 || b.s0 > sec.s1) continue;
    out.push({ s0: b.s0, s1: b.s1, fromLayout: true });
  }
  if (out.length === 0) out.push({ s0: calderaS('whirl', 0.12), s1: calderaS('whirl', 0.42), fromLayout: false });
  return out;
}

// ───────────────────────────── geometry on the water ─────────────────────────────

/** Strips lying on the water: positions plus aBand (metres along, -1..1 across, 0..1 along the strip, tint) and aSeed (seed, layer). */
class WaterStrips {
  readonly pos: number[] = [];
  readonly band: number[] = [];
  readonly seed: number[] = [];
  readonly idx: number[] = [];
  count = 0;
  /** `halves` are [dx, dz, dy]: half the strip's width in plan and how much the water rises across that half (it is banked). */
  add(points: ReadonlyArray<readonly [number, number, number]>, halves: ReadonlyArray<readonly [number, number, number]>, along0: number, tint: (k: number) => number, seed: number, layer: number): void {
    const n = points.length;
    const first = this.pos.length / 3;
    let along = along0;
    for (let i = 0; i < n; i++) {
      const p = points[i]!;
      const h = halves[i]!;
      if (i > 0) along += Math.hypot(p[0] - points[i - 1]![0], p[2] - points[i - 1]![2]);
      const k = i / (n - 1);
      for (const c of [-1, 0, 1]) {
        this.pos.push(p[0] + h[0] * c, p[1] + h[2] * c, p[2] + h[1] * c);
        this.band.push(along, c, k, tint(k));
        this.seed.push(seed, layer);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = first + i * 3;
      for (const o of [0, 1]) this.idx.push(a + o, a + o + 3, a + o + 1, a + o + 1, a + o + 3, a + o + 4);
    }
    this.count++;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aBand', new THREE.Float32BufferAttribute(this.band, 4));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(this.seed, 2));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** A decal on the water, drawn a little toward the eye so the small waves do not chop it (its place on the screen is unchanged). */
function onWater(m: THREE.MeshBasicNodeMaterial, pull = 0.6): void {
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.positionNode = positionLocal.add(normalize(cameraPosition.sub(positionLocal)).mul(pull));
}

function createCurrentMaterial(fx: CalderaFx, flowT: { value: number }, mael: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:current';
  onWater(m);
  const tex = fx.tex().lava;
  const b = attribute('aBand', 'vec4');
  const s = attribute('aSeed', 'vec2');
  const t = flowT as unknown as F;
  const ml = mael as unknown as F;
  // foam drawn out by the current: long thin streaks of unlike lengths that tear into flecks, never a net or a ladder
  const a = texture(tex, vec2(b.x.sub(t.mul(8.5)).div(165).add(s.x), b.y.mul(0.11).add(s.x.mul(3.7)))).g;
  const c = texture(tex, vec2(b.x.sub(t.mul(11.5)).div(62).add(s.x.mul(2.1)), b.y.mul(0.2).add(s.x))).g;
  const fine = texture(tex, vec2(b.x.sub(t.mul(9.5)).div(21).add(s.x.mul(5.3)), b.y.mul(0.34).add(c.mul(0.1)))).g;
  const across = clamp(float(1).sub(b.y.mul(b.y)), 0, 1);
  const ends = smoothstep(0.0, 0.3, b.z).mul(smoothstep(0.5, 1.0, b.z).oneMinus());
  const streak = smoothstep(0.47, 0.76, a.mul(0.52).add(c.mul(0.48)).add(across.mul(0.18)).sub(0.07));
  const flecks = smoothstep(0.4, 0.74, fine);
  // open water through them in patches: a long band left whole read as a ruled line across the basin
  const clot = texture(tex, positionWorld.xz.mul(1 / 13).add(vec2(t.mul(0.09), t.mul(-0.07)))).g;
  const gaps = smoothstep(0.36, 0.66, clot);
  const layer = mix(float(1), ml, s.y);
  const strength = mix(float(0.6), float(0.92), ml);
  m.colorNode = mix(vec3(0.44, 0.57, 0.6), vec3(1.12, 0.48, 0.18), b.w).mul(fine.mul(0.55).add(0.7)) as unknown as V3;
  // the strips are flat and the sea under them is not: right under the bow one stood out of a trough like a pale fin, so they
  // thin to a trace there
  const near = smoothstep(9, 44, length(positionWorld.sub(cameraPosition))).mul(0.82).add(0.18);
  m.opacityNode = streak.mul(flecks.mul(0.7).add(0.36)).mul(gaps.mul(0.88).add(0.12)).mul(across).mul(ends).mul(layer).mul(strength).mul(near);
  return m;
}

function createWakeMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:boostWake';
  onWater(m, 0.65);
  const tex = fx.tex().lava;
  const b = attribute('aBand', 'vec4');
  const s = attribute('aSeed', 'vec2');
  const t = fx.time as unknown as F;
  const p = PATTERNS.whirlWake;
  // the wave runs forward with the current at the registered speed and spacing
  const wave = sin(b.w.mul(1000).sub(t.mul(p.scrollMps)).mul(TAU / p.periodM)).mul(0.5).add(0.5);
  const n = texture(tex, vec2(b.x.sub(t.mul(7)).div(43).add(s.x), b.y.mul(0.24))).g;
  const fine = texture(tex, vec2(b.x.sub(t.mul(8)).div(14).add(s.x.mul(3.1)), b.y.mul(0.62).add(n.mul(0.2)))).g;
  const grain = texture(tex, vec2(b.x.sub(t.mul(9)).div(4.6).add(s.x.mul(7.7)), b.y.mul(1.25))).g;
  const clot = texture(tex, positionWorld.xz.mul(1 / 7.5).add(vec2(t.mul(0.12), t.mul(-0.09)))).g;
  const across = clamp(float(1).sub(b.y.mul(b.y)), 0, 1);
  const ends = smoothstep(0.0, 0.36, b.z).mul(smoothstep(0.68, 1.0, b.z).oneMinus());
  // pale foam with the ember light caught in it, warmer as the wave passes: never a gold stroke
  m.colorNode = mix(vec3(0.42, 0.42, 0.4), vec3(0.96, 0.66, 0.4), wave).mul(grain.mul(0.75).add(0.5));
  // torn into clots and flecks, with open water through them
  const streak = smoothstep(0.52, 0.78, n.mul(0.3).add(fine.mul(0.4)).add(clot.mul(0.34)).add(across.mul(0.15)).sub(0.08));
  const torn = smoothstep(0.34, 0.72, grain.mul(0.65).add(clot.mul(0.35)));
  m.opacityNode = streak.mul(torn.mul(0.8).add(0.2)).add(pow(across, float(3)).mul(0.035)).mul(across).mul(ends)
    .mul(wave.mul(p.contrast * 1.6).add(0.56)).mul(s.y).mul(0.82);
  return m;
}

/** World point on the basin at arc fraction k and lateral offset u, `lift` over the banked water. */
function onArc(ctx: BuildContext, s0: number, s1: number, k: number, u: number, lift: number): [number, number, number] {
  const f = site(ctx, s0 + (s1 - s0) * k, u, lift);
  return [f.x, f.y, f.z];
}

function buildCurrent(ctx: BuildContext, fx: CalderaFx, flowT: { value: number }, mael: { value: number }): { mesh: THREE.Mesh; bands: number } {
  const c = whirlpoolCentre(ctx);
  const rnd = ctx.rng('vortex');
  const strips = new WaterStrips();
  const span = c.s1 - c.s0;
  for (const [layer, total] of [[0, scaled(90, ctx.q.density, 40)], [1, scaled(110, ctx.q.density, 48)]] as const) {
    for (let i = 0; i < total; i++) {
      const k0 = ((i + rnd() * 0.8) / total) * 0.96;
      const lenM = 26 + rnd() * 52;
      const hw = site(ctx, c.s0 + span * k0, 0, 0).halfWidth;
      // mostly the inner two thirds: the line stays readable
      const u0 = -hw + 3 + rnd() * rnd() * (hw * 1.75);
      const inward = 4 + rnd() * 12;
      const width = (0.9 + rnd() * rnd() * 2.4) * (layer === 1 ? 1.2 : 1);
      const wob = rnd() * TAU;
      const pts: Array<[number, number, number]> = [];
      const halves: Array<[number, number, number]> = [];
      const rows = 12;
      for (let r = 0; r <= rows; r++) {
        const t = r / rows;
        const k = Math.min(1, k0 + (lenM / span) * t);
        const u = Math.max(-hw + 1.5, u0 - inward * t * t + Math.sin(wob + t * 8.5) * 2.3 + Math.sin(wob * 2 + t * 17) * 0.9);
        pts.push(onArc(ctx, c.s0, c.s1, k, u, 0.24 + layer * 0.05));
        const f = site(ctx, c.s0 + span * k, 0, 0);
        const w = width * Math.sin(Math.PI * (0.12 + 0.8 * t));
        halves.push([f.rx * w, f.rz * w, site(ctx, c.s0 + span * k, u + w, 0).y - site(ctx, c.s0 + span * k, u, 0).y]);
      }
      const inner = Math.max(0, Math.min(1, (-u0 - 12) / 24));
      strips.add(pts, halves, rnd() * 400, (t) => inner * (0.55 + 0.45 * t), rnd(), layer);
    }
  }
  const mesh = new THREE.Mesh(strips.build(), createCurrentMaterial(fx, flowT, mael));
  mesh.name = 'caldera:vortex';
  mesh.renderOrder = 6;
  mesh.userData.cullDist = 800;
  ctx.root.add(mesh);
  return { mesh, bands: strips.count };
}

/**
 * The booster's water: broken V's of ember-lit foam across the outer half of the lane, pointing down the course. No two alike: their
 * spacing, length, width, sweep and strength all differ, and some have lost an arm, so they read as water drawn out by the push and
 * never as marks stamped on a road.
 */
function buildWake(ctx: BuildContext, fx: CalderaFx, boosters: ReadonlyArray<{ s0: number; s1: number }>): { mesh: THREE.Mesh; arcs: number } {
  const strips = new WaterStrips();
  const rnd = ctx.rng('wake');
  for (const b of boosters) {
    for (let s = b.s0 + 6 + rnd() * 8; s < b.s1 - 14; s += 13 + rnd() * rnd() * 34) {
      const hw = site(ctx, s, 0, 0).halfWidth;
      const apex = hw * (0.24 + rnd() * 0.22);
      const lost = rnd() < 0.24 ? (rnd() < 0.5 ? -1 : 1) : 0;
      const strength = 0.4 + rnd() * 0.6;
      for (const arm of [-1, 1] as const) {
        if (arm === lost) continue;
        const spread = hw * (0.22 + rnd() * 0.24);
        const tip = apex + arm * spread;
        const length = 7 + rnd() * 12;
        const girth = 0.45 + rnd() * rnd() * 1.9;
        const sweep = 1.3 + rnd() * 0.9;
        const lead = (rnd() - 0.5) * 5;
        const wob = rnd() * TAU;
        const pts: Array<[number, number, number]> = [];
        const halves: Array<[number, number, number]> = [];
        const rows = 12;
        const at = (t: number): [number, number] => [
          // bowed arms, swept back like the wake a boat leaves, wandering as they go: no ruled lines on the water
          Math.min(b.s1 - 2, s + lead + length * Math.pow(t, sweep) + Math.sin(wob + t * 9) * 0.7),
          tip + (apex - tip) * (1 - (1 - t) * (1 - t)) + Math.sin(wob * 2 + t * 13) * 0.65,
        ];
        for (let r = 0; r <= rows; r++) {
          const t = r / rows;
          const [so, uo] = at(t);
          const f = site(ctx, so, uo, 0.3);
          pts.push([f.x, f.y, f.z]);
          const w = girth * (0.25 + 0.9 * Math.pow(t, 1.2)) * (0.7 + 0.5 * Math.abs(Math.sin(wob + t * 6.3)));
          const l = Math.hypot(f.tx, f.tz) || 1;
          halves.push([(f.tx / l) * w, (f.tz / l) * w, site(ctx, so + w, uo, 0).y - site(ctx, so, uo, 0).y]);
        }
        // aBand.w carries the main distance (in km) so the wave runs along the course; aSeed.y how strong this arm is
        strips.add(pts, halves, rnd() * 100, (t) => at(t)[0] / 1000, rnd(), strength * (0.7 + rnd() * 0.3));
      }
    }
  }
  const mesh = new THREE.Mesh(strips.build(), createWakeMaterial(fx));
  mesh.name = 'caldera:boostWake';
  mesh.renderOrder = 7;
  mesh.userData.cullDist = 700;
  ctx.root.add(mesh);
  return { mesh, arcs: strips.count };
}

// ───────────────────────────── booster stacks ─────────────────────────────

const PYLON_H = 15;
/** Height of the basket on a bracket, where the wall stands too near the water for a stack. */
const BRACKET_H = 9;

/**
 * An iron fire basket standing on (x, y, z), mouth radius r: a pan, flared bars, two hoops and a bed of coals deep inside, with
 * tongues of flame (seeds for the course's fire sprites) standing out of it. Nothing of it is a ball of light.
 */
function fireBasket(ctx: BuildContext, x: number, y: number, z: number, r: number, flames: SpriteSeed[], rnd: () => number): void {
  const iron = ctx.kit.surface(lowKind(ctx, 'rustSteel'), x, z, false);
  const bars = ctx.quality === 'low' ? 7 : 10;
  iron.cylAt(x, y, z, r * 0.46, r * 0.6, 0.34, bars, 'both');
  for (let k = 0; k < bars; k++) {
    const a = (k / bars) * TAU;
    const c = Math.cos(a);
    const v = Math.sin(a);
    pipe(iron, x + c * r * 0.56, y + 0.3, z + v * r * 0.56, x + c * r * 0.88, y + r * 0.95, z + v * r * 0.88, 0.1, 4);
    // every other bar ends in a point over the top hoop
    pipe(iron, x + c * r * 0.88, y + r * 0.95, z + v * r * 0.88, x + c * r * 1.08, y + r * (k % 2 === 0 ? 1.85 : 1.45), z + v * r * 1.08, 0.09, 4, 0.03);
  }
  for (const [h, rr] of [[0.72, 0.8], [1.34, 0.98]] as const) iron.torus(xf(x, y + r * h, z), r * rr, 0.11, bars, 3);
  const coals = ctx.kit.emissive(PAL.core, 3.2, x, z);
  coals.cylAt(x, y + 0.34, z, r * 0.52, r * 0.62, 0.2, bars, 'top');
  const embers = ctx.kit.emissive(PAL.magmaHot, 2.4, x, z);
  for (let k = 0; k < 5; k++) boulder(embers, x + (rnd() - 0.5) * r * 0.8, y + 0.62, z + (rnd() - 0.5) * r * 0.8, r * 0.2, r * 0.16, r * 0.2, k, rnd() * 6);
  for (let i = 0; i < scaled(24, ctx.q.density, 12); i++) {
    flames.push({
      x: x + (rnd() - 0.5) * r * 0.9, y: y + r * 0.9, z: z + (rnd() - 0.5) * r * 0.9, vx: 0.35 + rnd() * 0.5, vy: 2.6 + rnd() * 2.8, vz: 0.15 + rnd() * 0.3,
      size: r * (0.8 + rnd() * 0.95), life: 0.7 + rnd() * 0.75, phase: rnd(), seed: rnd(),
    });
  }
}

function buildPylons(ctx: BuildContext, boosters: ReadonlyArray<{ s0: number; s1: number }>, flames: SpriteSeed[]): number {
  let n = 0;
  const rnd = ctx.rng('whirl:pylons');
  for (const b of boosters) {
    for (const [s, end] of [[b.s0, 0], [b.s1, 1]] as const) {
      for (const side of [-1, 1] as const) {
        const f = { ...site(ctx, s, 0, 0) };
        const hw = f.halfWidth;
        const p = { ...site(ctx, s, side * (hw + 3.6), 0) };
        const e = { ...site(ctx, s, side * hw, 0) };
        if (blocksRoute(ctx, p.x, e.y, p.z, 3)) continue;
        const face = wallAt(ctx, s, side, BRACKET_H);
        if (face < hw + 3.2) {
          // the wall stands at the water here (a stack would be swallowed by it): a basket held out over the water's edge on an
          // iron bracket, a beam and a strut from a stone corbel
          const at = (u: number): [number, number] => [f.cx + f.rx * side * u, f.cz + f.rz * side * u];
          const out = Math.max(hw - 1.7, face - 2.3);
          const y = e.y + BRACKET_H;
          const [bx, bz] = at(out);
          const [wx, wz] = at(face + 1.6);
          const [kx, kz] = at(face + 0.5);
          const iron = ctx.kit.surface(lowKind(ctx, 'rustSteel'), bx, bz, false);
          const tl = Math.hypot(f.tx, f.tz) || 1;
          for (const o of [-0.55, 0.55]) {
            const ox = (f.tx / tl) * o;
            const oz = (f.tz / tl) * o;
            pipe(iron, wx + ox, y - 0.18, wz + oz, bx + ox, y - 0.18, bz + oz, 0.24, 6, 0.2, true);
            pipe(iron, kx + ox, y - 4.2, kz + oz, bx + ox * 0.5, y - 0.4, bz + oz * 0.5, 0.18, 5);
          }
          const g = rock(ctx, 'obsidian', kx, kz, e.y, false);
          boulder(g, kx, y - 4.5, kz, 1.5, 1.0, 2.0, 1 + end, Math.atan2(f.tx, f.tz));
          boulder(g, wx, y + 0.1, wz, 1.4, 0.9, 2.2, 2 + end, Math.atan2(f.tx, f.tz));
          fireBasket(ctx, bx, y, bz, 1.55, flames, rnd);
        } else {
          const g = rock(ctx, 'basalt', p.x, p.z, e.y, ctx.q.castShadow);
          cluster(g, p.x, e.y - 8, p.z, 3.1, 8 + PYLON_H * 0.82, rnd, { col: 1.0, taper: 0.66, jitter: 0.16, crown: -0.2 });
          talus(g, p.x, e.y - 0.5, p.z, 4, 5, 1.2, rnd);
          const top = e.y + PYLON_H * 0.82 - 0.2;
          fireBasket(ctx, p.x, top, p.z, 2.1, flames, rnd);
          ctx.kit.emissive(PAL.magmaHot, 2.6, p.x, p.z).cylAt(p.x, e.y + PYLON_H * 0.4, p.z, 3.2, 3.2, 0.22, 12, 'none');
        }
        n++;
      }
      // one light per end, over the water in front of the right-hand fire
      const f = site(ctx, s, 0, 0);
      const p = site(ctx, s, f.halfWidth - 3.5, 0);
      ctx.lights.add({
        x: p.x, y: p.y + BRACKET_H + 3, z: p.z, color: PAL.core, intensity: 620, distance: 70, volumetric: 0.35,
        pulse: swellPulse(SWELLS.rigLamp, end * 1.7 + 0.4),
      });
    }
  }
  return n;
}

// ───────────────────────────── the island ─────────────────────────────

/** The island's shore: a cliff of jointed columns round the basin's inner wall, with glowing joints at the waterline. */
function islandCliff(ctx: BuildContext, set: LavaSet): number {
  const rnd = ctx.rng('island:cliff');
  const sec = SECTORS.whirlpoolSlingshot;
  const cracks = set.of('crack');
  let columns = 0;
  const step = ctx.quality === 'low' ? 11 : 6.5;
  for (let s = sec.s0 + 14; s < sec.s1 - 10; s += step) {
    if (inMouth(s, -1, 12)) continue;
    const f = { ...site(ctx, s, 0, 0) };
    const e = { ...site(ctx, s, -f.halfWidth, 0) };
    const u = Math.max(wallAt(ctx, s, -1, 5), f.halfWidth);
    if (u > f.halfWidth + 22) continue;
    const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
    const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
    // stepped bundles: tall ones reaching for the crest, short ones standing in the water at their feet
    const tall = 14 + 17 * Math.abs(Math.sin(s * 0.031) * Math.sin(s * 0.0117 + 1)) + rnd() * 7;
    for (let k = 0; k < 4; k++) {
      const back = k < 2 ? 1.7 : 0.55;
      const p = site(ctx, s + (k % 2) * step * 0.5 + (k - 1.5) * 0.7, -(u + back + rnd() * 0.5), 0);
      if (blocksRoute(ctx, p.x, e.y + 1, p.z, 2)) continue;
      const h = k < 2 ? tall * (0.72 + rnd() * 0.36) : tall * (0.18 + rnd() * 0.3);
      column(rock(ctx, 'basalt', p.x, p.z, e.y, k < 2 && ctx.q.castShadow), p.x, e.y - 3, p.z, 1.35 + rnd() * 0.45, h + 3, Math.floor(rnd() * 4), rnd() * 1.05, (rnd() - 0.5) * 0.045, (rnd() - 0.5) * 0.045);
      columns++;
    }
    if (rnd() < 0.5) {
      const p = site(ctx, s + 2, -(u - 0.2), 0);
      if (!blocksRoute(ctx, p.x, e.y, p.z, 3)) talus(rock(ctx, 'basalt', p.x, p.z, e.y, false), p.x, e.y - 0.7, p.z, 2.2, 3, 1.3, rnd);
    }
    // a glowing joint climbing out of the water
    if (rnd() < 0.6) {
      const rows: LavaRow[] = [];
      let along = rnd() * 40;
      let off = 0;
      const climb = 2.2 + rnd() * 5;
      for (let i = 0; i <= 7; i++) {
        const k = i / 7;
        off += (rnd() - 0.5) * 0.9;
        const q = site(ctx, s + 1 + off, -(u - 0.55), 0);
        if (blocksRoute(ctx, q.x, e.y + 1, q.z, 1)) break;
        const w = 0.34 * (1 - k * 0.75);
        along += climb / 7;
        rows.push({ x: q.x, y: e.y + 0.2 + climb * k, z: q.z, sx: tx * w, sy: 0, sz: tz * w, along, heat: 0.95 - k * 0.4 });
      }
      cracks.ribbon(rows, 3, 2);
    }
  }
  return columns;
}

/** A horizontal storage tank on saddles, with domed ends, straps and a manway. */
function lyingTank(ctx: BuildContext, x: number, y: number, z: number, yaw: number, r: number, len: number): void {
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const body = ctx.kit.surface('paintedSteel', x, z, ctx.q.castShadow);
  const iron = ctx.kit.surface('rustSteel', x, z, ctx.q.castShadow);
  const cy = y + r + 1.3;
  pipe(body, x - (dx * len) / 2, cy, z - (dz * len) / 2, x + (dx * len) / 2, cy, z + (dz * len) / 2, r, 16);
  for (const e of [-1, 1]) body.sphere(xf(x + dx * e * len * 0.5, cy, z + dz * e * len * 0.5, r, r, r * 0.55, yaw), 14, 8);
  for (const k of [-0.34, 0, 0.34]) pipe(iron, x + dx * (k * len - 0.18), cy, z + dz * (k * len - 0.18), x + dx * (k * len + 0.18), cy, z + dz * (k * len + 0.18), r + 0.1, 16);
  for (const k of [-0.28, 0.28]) {
    const sx = x + dx * k * len;
    const sz = z + dz * k * len;
    rock(ctx, 'ash', sx, sz, -1000).prism(xf(sx, y, sz, 1, 1, 1, yaw), [-r * 1.05, 0, r * 1.05, 0, r * 0.72, r * 0.9 + 1.3, 0, 1.35, -r * 0.72, r * 0.9 + 1.3], 1.1);
  }
  iron.cylAt(x, cy + r - 0.1, z, 0.7, 0.62, 0.5, 10, 'both');
  pipe(iron, x, cy + r + 0.3, z, x, cy + r + 1.6, z, 0.2, 6);
}

/** A standing tank with a domed roof, bands and a ladder. */
function standingTank(ctx: BuildContext, x: number, y: number, z: number, r: number, h: number): void {
  const body = ctx.kit.surface('paintedSteel', x, z, ctx.q.castShadow);
  const iron = ctx.kit.surface('rustSteel', x, z, ctx.q.castShadow);
  body.cylAt(x, y, z, r, r, h, 18, 'none');
  body.sphere(xf(x, y + h, z, r, r * 0.42, r), 18, 6, 0, Math.PI / 2);
  for (const k of [0.04, 0.36, 0.68, 0.98]) iron.cylAt(x, y + h * k, z, r + 0.12, r + 0.12, 0.34, 18, 'none');
  ctx.kit.surface('hazard', x, z, false).cylAt(x, y + h * 0.5, z, r + 0.07, r + 0.07, 0.7, 18, 'none');
  for (const o of [-0.35, 0.35]) pipe(iron, x + r + 0.3, y, z + o, x + r + 0.3, y + h + 0.9, z + o, 0.07, 4);
  for (let k = 0.5; k < h + 0.6; k += 0.55) pipe(iron, x + r + 0.3, y + k, z - 0.35, x + r + 0.3, y + k, z + 0.35, 0.04, 3);
  iron.torus(xf(x, y + h + r * 0.42 + 0.35, z), r * 0.3, 0.07, 14, 4);
}

function buildIsland(ctx: BuildContext, fx: CalderaFx, set: LavaSet): void {
  const st = rigStand(ctx);
  const h = st.hinge;
  const P = { x: 0, z: 0 };
  const w = (lx: number, lz: number): { x: number; z: number } => ({ ...st.at(lx, lz, P) });
  const yaw = st.yaw;
  const rnd = ctx.rng('island');
  const steel = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('rustSteel', x, z, ctx.q.castShadow);
  const paint = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('paintedSteel', x, z, ctx.q.castShadow);
  const ground = (x: number, z: number): number => ctx.ground.heightAt(x, z);

  // ───── the deck: grating on a trussed substructure, a hazard-striped edge and rails ─────
  const cx = (PAD.x0 + PAD.x1) / 2;
  const cz = (PAD.z0 + PAD.z1) / 2;
  const centre = w(cx, cz);
  const deckY = h.y - 0.3;
  paint(centre.x, centre.z).boxAt(centre.x, deckY, centre.z, PAD.x1 - PAD.x0, 0.55, PAD.z1 - PAD.z0, yaw);
  for (let lx = PAD.x0 + 1.4; lx < PAD.x1; lx += 2.1) {
    const q = w(lx, cz);
    steel(q.x, q.z).boxAt(q.x, deckY + 0.31, q.z, 0.16, 0.08, PAD.z1 - PAD.z0 - 0.3, yaw);
  }
  const hz = ctx.kit.surface('hazard', centre.x, centre.z, false);
  for (const [lx, lz, sx, sz] of [[cx, PAD.z0 + 0.25, PAD.x1 - PAD.x0, 0.5], [cx, PAD.z1 - 0.25, PAD.x1 - PAD.x0, 0.5], [PAD.x1 - 0.25, cz, 0.5, PAD.z1 - PAD.z0], [PAD.x0 + 0.25, cz, 0.5, PAD.z1 - PAD.z0]] as const) {
    const q = w(lx, lz);
    hz.boxAt(q.x, deckY, q.z, sx, 0.62, sz, yaw);
  }
  const legs: Array<[number, number, number]> = [];
  for (const lx of [PAD.x0 + 1, cx, PAD.x1 - 1]) {
    for (const lz of [PAD.z0 + 1, cz, PAD.z1 - 1]) {
      const q = w(lx, lz);
      const gy = ground(q.x, q.z);
      // a leg that would reach down into a water is a short corbel instead
      const foot = blocksRoute(ctx, q.x, null, q.z, 2) || mainClearance(ctx.spline, q.x, q.z) < 1 ? deckY - 3 : Math.max(gy - 0.8, deckY - 34);
      pipe(steel(q.x, q.z), q.x, foot, q.z, q.x, deckY, q.z, 0.52, 8);
      if (foot < deckY - 2) rock(ctx, 'ash', q.x, q.z, -1000).cylAt(q.x, foot - 0.4, q.z, 1.3, 1.0, 1.3, 8, 'top');
      legs.push([q.x, foot, q.z]);
    }
  }
  for (let i = 0; i < 9; i++) {
    for (const j of [i + 1, i + 3]) {
      if (j >= 9 || (j === i + 1 && i % 3 === 2)) continue;
      const a = legs[i]!;
      const b = legs[j]!;
      const m = Math.max(a[1], b[1]);
      if (deckY - m < 3) continue;
      pipe(steel(a[0], a[2]), a[0], m + 0.4, a[2], b[0], deckY - 0.6, b[2], 0.2, 5);
      pipe(steel(a[0], a[2]), a[0], deckY - 0.6, a[2], b[0], m + 0.4, b[2], 0.2, 5);
    }
  }
  const rail = (ax: number, az: number, bx: number, bz: number): void => {
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const q = w(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
      pipe(steel(q.x, q.z), q.x, deckY, q.z, q.x, deckY + 1.5, q.z, 0.09, 4);
    }
    const a = w(ax, az);
    const b = w(bx, bz);
    for (const o of [1.5, 0.85]) pipe(steel(a.x, a.z), a.x, deckY + o, a.z, b.x, deckY + o, b.z, 0.09, 4);
  };
  rail(PAD.x0 + 0.2, PAD.z0 + 0.2, PAD.x1 - 0.2, PAD.z0 + 0.2);
  rail(PAD.x0 + 0.2, PAD.z1 - 0.2, PAD.x1 - 0.2, PAD.z1 - 0.2);
  rail(PAD.x0 + 0.2, PAD.z0 + 0.2, PAD.x0 + 0.2, PAD.z1 - 0.2);
  // lamps along the cliff edge of the deck
  for (const lz of [PAD.z0 + 0.6, PAD.z1 - 0.6]) {
    for (const lx of [PAD.x1 - 0.6, cx]) {
      const q = w(lx, lz);
      pipe(steel(q.x, q.z), q.x, deckY, q.z, q.x, deckY + 3.4, q.z, 0.16, 6);
      ctx.kit.emissive('#ffb347', 3.4, q.x, q.z).cylAt(q.x, deckY + 3.4, q.z, 0.34, 0.5, 0.65, 8, 'both');
    }
  }
  // the well-head: a stack of flanged valves with hand wheels, beside the derrick
  const wh = w(-10, 6);
  const whs = steel(wh.x, wh.z);
  let y = h.y;
  for (const [r, hh] of [[1.25, 0.5], [0.72, 0.9], [1.05, 0.28], [0.68, 0.9], [0.98, 0.26], [0.5, 0.8], [0.78, 0.24]] as const) {
    whs.cylAt(wh.x, y, wh.z, r, r, hh, 12, 'both');
    y += hh;
  }
  for (const o of [-1.2, 1.2]) {
    pipe(whs, wh.x, h.y + 1.6, wh.z, wh.x + o, h.y + 1.6, wh.z, 0.28, 7);
    ctx.kit.surface('hazard', wh.x, wh.z, false).torus(xf(wh.x + o * 1.25, h.y + 1.6, wh.z, 1, 1, 1, 0, 0, Math.PI / 2), 0.52, 0.11, 14, 5);
  }

  // ───── the works on the island behind the deck ─────
  const onGround = (lx: number, lz: number, margin = 6): { x: number; z: number; y: number } | null => {
    const q = w(lx, lz);
    if (routeClearance(ctx.spline, q.x, q.z) < margin || mainClearance(ctx.spline, q.x, q.z) < 3) return null;
    return { x: q.x, z: q.z, y: ground(q.x, q.z) };
  };
  const along = Math.atan2(-st.dir.z, st.dir.x);
  const tanks: Array<[number, number, number, number]> = [[-24, -12, 3.3, 11], [-24, 3, 3.3, 11]];
  for (const [lx, lz, r, len] of tanks) {
    const p = onGround(lx, lz);
    if (!p) continue;
    rock(ctx, 'ash', p.x, p.z, -1000).boxAt(p.x, p.y - 0.6, p.z, len + 3, 1.8, r * 2.6, yaw);
    lyingTank(ctx, p.x, p.y + 0.2, p.z, along + Math.PI / 2, r, len);
    const a = { x: p.x, z: p.z };
    const elbow = w(-17, lz);
    pipe(paint(a.x, a.z), a.x, p.y + 3, a.z, elbow.x, p.y + 3, elbow.z, 0.42, 9);
    pipe(paint(a.x, a.z), elbow.x, p.y + 3, elbow.z, wh.x, h.y + 1.6, wh.z, 0.42, 9);
    steel(elbow.x, elbow.z).sphereAt(elbow.x, p.y + 3, elbow.z, 0.55, 0.55, 0.55, 8, 5);
    pipe(steel(elbow.x, elbow.z), elbow.x, ground(elbow.x, elbow.z) - 0.5, elbow.z, elbow.x, p.y + 2.8, elbow.z, 0.22, 6);
  }
  for (const [lx, lz, r, hh] of [[-22, 21, 4.6, 11], [-35, 17, 3.7, 8.5]] as const) {
    const p = onGround(lx, lz);
    if (!p) continue;
    rock(ctx, 'ash', p.x, p.z, -1000).cylAt(p.x, p.y - 1.5, p.z, r + 0.9, r + 0.7, 2, 14, 'top');
    standingTank(ctx, p.x, p.y + 0.5, p.z, r, hh);
  }
  // pipe racks running inland
  for (const lz of [-3, -4.4]) {
    for (let lx = -62; lx < -16; lx += 7.5) {
      const a = onGround(lx, lz, 5);
      const b = onGround(lx + 7.5, lz, 5);
      if (!a || !b) continue;
      pipe(paint(a.x, a.z), a.x, a.y + 2.3, a.z, b.x, b.y + 2.3, b.z, 0.45, 9);
      pipe(steel(a.x, a.z), a.x, a.y - 0.6, a.z, a.x, a.y + 2.1, a.z, 0.24, 6);
      steel(a.x, a.z).sphereAt(a.x, a.y + 2.3, a.z, 0.62, 0.62, 0.62, 8, 5);
    }
  }
  // the control house: walls, a pitched roof, lit windows toward the rig, a railed walk and a door
  {
    const p = onGround(-17, -24);
    if (p) {
      const wall = paint(p.x, p.z);
      rock(ctx, 'ash', p.x, p.z, -1000).boxAt(p.x, p.y - 0.4, p.z, 14, 1.6, 10, yaw);
      wall.boxAt(p.x, p.y + 3.2, p.z, 11, 5.6, 7.4, yaw);
      const roof = steel(p.x, p.z);
      roof.prism(xf(p.x, p.y + 6, p.z, 1, 1, 1, yaw + Math.PI / 2), [-4.3, 0, 4.3, 0, 0, 2.2], 11.8);
      roof.boxAt(p.x, p.y + 6.05, p.z, 12, 0.22, 8.8, yaw);
      const face = (lx: number, lz: number): { x: number; z: number } => ({ x: p.x + st.dir.x * lx - st.dir.z * lz, z: p.z + st.dir.z * lx + st.dir.x * lz });
      for (const lz of [-2.3, 0.1, 2.5]) {
        const q = face(5.56, lz);
        ctx.kit.emissive('#ffb347', 2.4, q.x, q.z).boxAt(q.x, p.y + 4.1, q.z, 0.14, 1.35, 1.6, yaw);
        roof.boxAt(q.x, p.y + 4.1, q.z, 0.22, 1.4, 0.12, yaw);
      }
      const d = face(5.56, -0.1);
      roof.boxAt(d.x, p.y + 1.6, d.z, 0.18, 2.4, 1.4, yaw);
      const walk = face(6.6, 0);
      roof.boxAt(walk.x, p.y + 0.55, walk.z, 2.2, 0.2, 8, yaw);
      for (let lz = -4; lz <= 4; lz += 1.6) {
        const q = face(7.65, lz);
        pipe(roof, q.x, p.y + 0.6, q.z, q.x, p.y + 1.8, q.z, 0.07, 4);
      }
      const a = face(7.65, -4);
      const b = face(7.65, 4);
      pipe(roof, a.x, p.y + 1.8, a.z, b.x, p.y + 1.8, b.z, 0.08, 4);
      pipe(roof, p.x, p.y + 8, p.z, p.x, p.y + 13.5, p.z, 0.12, 5);
      ctx.kit.emissive(PAL.rigLamp, 3.8, p.x, p.z).boxAt(p.x, p.y + 13.8, p.z, 0.55, 0.55, 0.55, yaw);
      ctx.lights.add({ x: walk.x, y: p.y + 4.4, z: walk.z, color: '#ffb347', intensity: 300, distance: 34, pulse: swellPulse(SWELLS.rigLamp, 2.2) });
    }
  }
  // the flare mast: burns all race
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  {
    const p = onGround(-33, -17) ?? onGround(-40, 28);
    if (p) {
      const m = steel(p.x, p.z);
      mast(m, [p.x, p.y - 0.5, p.z], [p.x, p.y + 32, p.z], 5, 1.6, 6, 0.46);
      pipe(m, p.x, p.y, p.z, p.x, p.y + 35, p.z, 0.55, 10);
      m.cylAt(p.x, p.y + 34.4, p.z, 0.75, 1.15, 1.3, 10, 'none');
      const top = p.y + 35.8;
      ctx.lights.add({ x: p.x, y: top + 2, z: p.z, color: '#ff8a30', intensity: 900, distance: 80, volumetric: 0.5, pulse: swellPulse(SWELLS.vent, 0.8) });
      const seeds: SpriteSeed[] = [];
      for (let i = 0; i < scaled(22, ctx.q.density, 9); i++) {
        seeds.push({ x: p.x + (rnd() - 0.5) * 0.8, y: top, z: p.z + (rnd() - 0.5) * 0.8, vx: 0.8 + rnd() * 0.8, vy: 5 + rnd() * 3.5, vz: 0.4 + rnd() * 0.4, size: 2.1 + rnd() * 2.4, life: 1.2 + rnd(), phase: rnd(), seed: rnd() });
      }
      const geo = buildSprites(seeds, 6);
      geos.push(geo);
      meshes.push(spriteMesh(ctx, 'caldera:flareFire', geo, shared(fx, 'flame:flare', () => createFlameMaterial(fx, { base: [4.4, 1.7, 0.3], top: [1.1, 0.22, 0.04], alpha: 0.84 }, 'caldera:flareFire')), { renderOrder: 8, cullDist: 900 }));
    }
  }
  // fumaroles: crusted cones breathing steam, and cracks in the ground between them
  const steam: SpriteSeed[] = [];
  const cracks = set.of('crack');
  let placed = 0;
  for (let k = 0; k < 40 && placed < 9; k++) {
    const p = onGround(-22 - rnd() * 80, (rnd() * 2 - 1) * 62, 9);
    if (!p || p.y < h.y - 12) continue;
    placed++;
    const g = rock(ctx, 'sulfur', p.x, p.z, -1000, false);
    g.lathe(xf(p.x, p.y - 0.5, p.z, 1, 1, 1, rnd() * 6), [3.2, 0, 2.2, 0.8, 1.5, 1.25, 1.1, 2.3, 0.85, 2.35, 0.55, 1.8], 9);
    talus(g, p.x, p.y - 0.2, p.z, 3.4, 4, 0.75, rnd);
    ctx.kit.emissive(PAL.magma, 3.2, p.x, p.z).cylAt(p.x, p.y + 1.35, p.z, 0.6, 0.6, 0.1, 8, 'top');
    for (let i = 0; i < scaled(7, ctx.q.density, 3); i++) {
      steam.push({ x: p.x, y: p.y + 2, z: p.z, vx: 1.2 + rnd() * 0.8, vy: 3 + rnd() * 2.5, vz: 0.6 + rnd() * 0.4, size: 2.4 + rnd() * 3, life: 4.5 + rnd() * 2.5, phase: (i + rnd()) / 7, seed: rnd() });
    }
  }
  for (let k = 0, made = 0; k < 80 && made < 20; k++) {
    const p = onGround(-18 - rnd() * 92, (rnd() * 2 - 1) * 74, 14);
    if (!p || p.y < h.y - 10) continue;
    made++;
    const heading = rnd() * TAU;
    crack(cracks, p.x, p.z, (x, z) => ctx.ground.heightAt(x, z) + 0.2, rnd, { width: 0.5 + rnd() * 0.35, length: 7 + rnd() * 9, heading, heat: 0.85, branches: 3 });
  }
  // column outcrops and fallen blocks on the island's top
  for (let k = 0, made = 0; k < 60 && made < 13; k++) {
    const p = onGround(-46 - rnd() * 100, (rnd() * 2 - 1) * 100, 16);
    if (!p) continue;
    made++;
    const g = rock(ctx, 'basalt', p.x, p.z, -1000, ctx.q.castShadow);
    cluster(g, p.x, p.y - 3, p.z, 3 + rnd() * 5, 6 + rnd() * 12, rnd, { col: 1.3 + rnd(), taper: 0.3, jitter: 0.45, yaw: rnd() * 3 });
    boulder(g, p.x + 7, p.y, p.z - 5, 2.6, 1.8, 2.2, k, rnd() * 6);
  }
  const sgeo = buildSprites(steam, 8);
  geos.push(sgeo);
  meshes.push(spriteMesh(ctx, 'caldera:fumarole', sgeo, shared(fx, 'steam:fumarole', () => createSteamMaterial(fx, { base: [1.45, 0.95, 0.65], top: [0.7, 0.68, 0.7], alpha: 0.36 }, 'caldera:fumarole')), { renderOrder: 7, cullDist: 700 }));
  ownedPart(ctx, meshes, geos);
}

// ───────────────────────────── the module ─────────────────────────────

export const whirlpoolModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const arc = whirlpoolArc(ctx);
  const boosters = vortexBoosters(ctx);
  const set = new LavaSet(ctx, 'island');

  const flowT = newUniform(0);
  const mael = newUniform(0);
  const current = buildCurrent(ctx, fx, flowT, mael);
  const wake = buildWake(ctx, fx, boosters);
  // the swirl with the sunken vent, on the inner third of the basin, clear of the line (./vortex.ts)
  const swirlAt = { s: calderaS('whirl', 0.52), u: -22 };
  const swirl = buildVortex(ctx, fx, swirlAt.s, swirlAt.u, flowT, mael);
  // the sunken vent boils: steam and sparks stand over the throat, so the swirl is found from far off
  const throatSteam: SpriteSeed[] = [];
  const throatEmbers: SpriteSeed[] = [];
  {
    const p = site(ctx, swirlAt.s, swirlAt.u, 0);
    // (a dim glow only: a bright lamp over the throat lit it up as a disc and took the depth out of it)
    ctx.lights.add({ x: p.x, y: p.y + 2.6, z: p.z, color: PAL.magma, intensity: 170, distance: 40, volumetric: 0.2, pulse: swellPulse(SWELLS.maelstrom, 0.9) });
    const vent = ctx.rng('swirl:vent');
    // a standing column of overlapping puffs, evenly spread in their lives, leaning with the wind: a mark seen from the far end
    const puffs = scaled(40, ctx.q.density, 18);
    for (let i = 0; i < puffs; i++) {
      throatSteam.push({ x: p.x + (vent() - 0.5) * 5, y: p.y + 0.2, z: p.z + (vent() - 0.5) * 5, vx: 1.0 + vent() * 0.7, vy: 2.3 + vent() * 1.3, vz: 0.55 + vent() * 0.45, size: 1.8 + vent() * 2.4, life: 4.4 + vent() * 1.6, phase: (i + vent() * 0.8) / puffs, seed: vent() });
    }
    for (let i = 0; i < scaled(40, ctx.q.density, 16); i++) {
      throatEmbers.push({ x: p.x + (vent() - 0.5) * 6, y: p.y + 0.3, z: p.z + (vent() - 0.5) * 6, vx: (vent() - 0.5) * 3, vy: 2.5 + vent() * 5, vz: (vent() - 0.5) * 3, size: 0.15 + vent() * 0.25, life: 1.4 + vent() * 2, phase: vent(), seed: vent() });
    }
  }
  const throatGeo = buildSprites(throatSteam, 8);
  const sparkGeo = buildSprites(throatEmbers, 8);
  const throatMesh = spriteMesh(ctx, 'caldera:swirlSteam', throatGeo, shared(fx, 'steam:swirl', () => createSteamMaterial(fx, { base: [1.25, 0.66, 0.38], top: [0.6, 0.6, 0.66], alpha: 0.15 }, 'caldera:swirlSteam')), { renderOrder: 7, cullDist: 700 });
  const sparkMesh = spriteMesh(ctx, 'caldera:swirlMotes', sparkGeo, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9, cullDist: 500 });

  // spray sheared off the outer rim: light on lap 1, a wall of it in the maelstrom
  const rnd = ctx.rng('rim:spray');
  const c = whirlpoolCentre(ctx);
  const calm: SpriteSeed[] = [];
  const wild: SpriteSeed[] = [];
  for (const [list, n, lift, size] of [[calm, scaled(120, ctx.q.density, 50), 1.8, 1.1], [wild, scaled(220, ctx.q.density, 90), 4.4, 2.1]] as const) {
    for (let i = 0; i < n; i++) {
      const s = c.s0 + ((i + rnd()) / n) * (c.s1 - c.s0);
      const f = site(ctx, s, 0, 0);
      const p = site(ctx, s, f.halfWidth - 1.2 - rnd() * 3.4, 0);
      const v = 4 + rnd() * 5;
      list.push({ x: p.x, y: p.y + 0.3, z: p.z, vx: p.tx * v + p.rx * rnd() * 1.4, vy: lift * (0.5 + rnd()), vz: p.tz * v + p.rz * rnd() * 1.4, size: size * (0.6 + rnd()), life: 0.9 + rnd() * 1.1, phase: rnd(), seed: rnd() });
    }
  }
  const spray = shared(fx, 'steam:outerSpray', () => createSteamMaterial(fx, { base: [0.95, 0.7, 0.55], top: [0.8, 0.82, 0.86], alpha: 0.5 }, 'caldera:outerSpray'));
  const calmGeo = buildSprites(calm, 10);
  const wildGeo = buildSprites(wild, 14);
  const calmMesh = spriteMesh(ctx, 'caldera:outerSpray', calmGeo, spray, { renderOrder: 8, cullDist: 600 });
  const wildMesh = spriteMesh(ctx, 'caldera:maelstromSpray', wildGeo, spray, { renderOrder: 8, cullDist: 600 });
  wildMesh.visible = false;

  let last = -1;
  ownedPart(ctx, [current.mesh, wake.mesh, throatMesh, sparkMesh, calmMesh, wildMesh], [current.mesh.geometry, current.mesh.material as THREE.Material, wake.mesh.geometry, wake.mesh.material as THREE.Material, swirl, throatGeo, sparkGeo, calmGeo, wildGeo], (dt, time, camera) => {
    const m = fx.cat.phase === 2 ? Math.min(1, Math.max(0, fx.cat.since / 6)) : 0;
    const e = m * m * (3 - 2 * m);
    mael.value = e;
    // the current's clock: it runs faster in the maelstrom, and never jumps
    const adv = last < 0 ? 0 : Math.min(dt, 0.1);
    flowT.value += adv * (1 + 0.9 * e);
    last = 0;
    swirl.update(time, flowT.value, e, camera);
    wildMesh.visible = e > 0.05;
  });

  // the fires at both ends of the booster
  const flames: SpriteSeed[] = [];
  const pylons = buildPylons(ctx, boosters, flames);
  const flameGeo = buildSprites(flames, 5);
  ownedPart(ctx, [spriteMesh(ctx, 'caldera:brazierFire', flameGeo, shared(fx, 'flame:brazier', () => createFlameMaterial(fx, { base: [5.4, 2.1, 0.34], top: [1.5, 0.28, 0.04], alpha: 0.92 }, 'caldera:brazierFire')), { renderOrder: 8, cullDist: 800 })], [flameGeo]);
  // the long outer wall, broken up
  buildWhirlWall(ctx, set, boosters);
  const cliffColumns = islandCliff(ctx, set);
  buildIsland(ctx, fx, set);
  set.flush();
  const rig = buildRig(ctx, fx);
  lastInfo = { arc, bands: current.bands, boosters, wakeArcs: wake.arcs, pylons, cliffColumns, rig, circleError: arc.error };
};
