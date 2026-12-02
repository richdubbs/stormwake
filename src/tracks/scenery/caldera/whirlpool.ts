/**
 * CALDERA ABYSS, WHIRLPOOL SLINGSHOT (SECTORS.whirlpoolSlingshot: the 270 degree left turn at R 250 m round the island, 88 m wide,
 * a 5 to 9 m/s current and the vortex booster):
 *
 *   - the vortex: a field of foam sprites that ride the arc at the speed of the current (the layout's flowKeys, 8 to 9 m/s through the
 *     turn), thickest where the booster is. After the lap-2 collapse (the catastrophe state of ./fxKit) the same field speeds up, grows
 *     and a second, denser layer fades in: the maelstrom. The flow time is integrated on the CPU, so the speed-up never jumps a phase.
 *   - booster pylons: a pair of tall lit basalt towers on each bank at both ends of the booster range (the layout's 'vortex' boosters;
 *     the landmarks' range when it has none yet)
 *   - the island: a concrete pad under the rig (hazard-striped lip, storage tanks, pipes, a flare stack that burns all race, a control
 *     cabin with a lit window strip, red beacons on the cliff edge), the stumps of the derrick that stay after it falls, fumaroles
 *     and glowing cracks on the ground
 *   - the rig itself (./rig.ts), its splash and its mist
 *
 * No beacon, flare or pylon flashes: every pulse is a registry swell (./flash.ts), and the flare is a column of burning gas
 * sprites, not a flame shader.
 */
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, clamp, cos, float, fract, length, mix, mx_noise_float, pow, sin, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import type { BuildContext, SceneryModule } from '../kit/types';
import { PAL, SECTORS, calderaS, column, lowKind, scaled, site, whirlpoolCentre } from './common';
import { SWELLS, swellPulse } from './flash';
import {
  buildSprites, calderaFx, createSteamMaterial, newUniform, ownedPart, shared, spriteMesh, swellNode, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { PAD, buildRig, rigStand, type RigInfo } from './rig';

type F1 = THREE.Node<'float'>;
const TAU = Math.PI * 2;
const rev = (hi: number | F1, lo: number | F1, x: F1): F1 => smoothstep(lo, hi, x).oneMinus() as F1;

/** The arc of the turn: centre, start angle and signed sweep (rad), radius. */
export interface Arc { cx: number; cz: number; th0: number; sweep: number; radius: number; halfWidth: number; length: number }

export interface WhirlpoolInfo {
  arc: Arc;
  sprites: number;
  boosters: Array<{ s0: number; s1: number; fromLayout: boolean }>;
  pylons: number;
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

// ───────────────────────────── the vortex ─────────────────────────────

/**
 * Per sprite: aOrg = (radius m, height m, start fraction of the arc), aVel = (arc fractions per second at the current's speed,
 * radial wobble m, maelstrom lift m), aInfo = (size m, -, -, seed). Sprites with seed >= 0.5 belong to the maelstrom layer.
 */
function createVortexMaterial(fx: CalderaFx, arc: Arc, flowT: { value: number }, mael: { value: number }): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'caldera:vortex';
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  const org = attribute('aOrg', 'vec3');
  const vel = attribute('aVel', 'vec3');
  const info = attribute('aInfo', 'vec4');
  const t = fx.time as unknown as F1;
  const ft = flowT as unknown as F1;
  const ml = mael as unknown as F1;
  const k = fract(org.z.add(ft.mul(vel.x)));
  const th = k.mul(arc.sweep).add(arc.th0);
  const r = org.x.add(sin(t.mul(0.45).add(info.w.mul(40))).mul(vel.y));
  const bob = sin(t.mul(0.8).add(info.w.mul(23))).mul(0.5).add(0.5);
  const pos = vec3(cos(th).mul(r).add(arc.cx), org.y.add(ml.mul(bob).mul(vel.z)), sin(th).mul(r).add(arc.cz));
  m.positionNode = pos;
  m.scaleNode = vec2(info.x.mul(float(1).add(ml.mul(0.45))).mul(float(0.85).add(bob.mul(0.3))));
  const q = uv().sub(0.5);
  const d = length(q).mul(2);
  const n = mx_noise_float(vec3(q.x.mul(3.0).add(info.w.mul(9)), q.y.mul(3.0).sub(t.mul(0.2)), info.w.mul(5))).mul(0.5).add(0.62);
  const soft = pow(rev(1.0, 0.1, d), 1.5).mul(n);
  const ends = smoothstep(0.0, 0.03, k).mul(rev(1.0, 0.97, k));
  const dist = length(pos.sub(cameraPosition));
  const near = smoothstep(12.0, 38.0, dist);
  const far = rev(560.0, 260.0, dist);
  const extra = step(0.5, info.w);
  const layer = float(1).sub(extra).add(extra.mul(ml));
  const sw = swellNode(SWELLS.maelstrom, t, info.w.mul(TAU));
  const swell = mix(float(1), sw, ml);
  m.colorNode = mix(mix(vec3(1.25, 0.82, 0.55), vec3(0.8, 0.66, 0.6), info.w), vec3(1.6, 0.6, 0.28), ml.mul(0.5));
  m.opacityNode = clamp(soft.mul(ends).mul(0.17).mul(float(1).add(ml.mul(0.8))).mul(layer).mul(swell).mul(near).mul(far), 0, 0.45);
  return m;
}

function vortexSeeds(ctx: BuildContext, arc: Arc, boosters: ReadonlyArray<{ s0: number; s1: number }>, rnd: () => number): SpriteSeed[] {
  const c = whirlpoolCentre(ctx);
  const total = scaled(560, ctx.q.density, 200);
  const seeds: SpriteSeed[] = [];
  // water height by lateral offset: the average of the turn's samples (the water is banked across the channel)
  const hAt = (u: number): number => {
    let y = 0;
    for (const f of [0.2, 0.5, 0.8]) y += site(ctx, calderaS('whirl', f), u, 0).y;
    return y / 3;
  };
  const span = c.s1 - c.s0;
  for (let i = 0; i < total; i++) {
    const u = (rnd() * 2 - 1) * (arc.halfWidth - 3);
    // a share of the field rides the booster ranges (a band of the arc, in fractions)
    let start = rnd();
    if (i % 3 === 0) {
      const b = boosters[i % boosters.length]!;
      start = Math.min(1, Math.max(0, (b.s0 + (b.s1 - b.s0) * rnd() - c.s0) / span));
    }
    const speed = (8.5 * (0.85 + 0.3 * rnd())) / arc.length;
    seeds.push({
      x: arc.radius + u, y: hAt(u) + 0.7, z: start,
      vx: speed, vy: 0.5 + rnd() * 1.4, vz: 0.8 + rnd() * 2.2,
      size: 5 + rnd() * 7, life: 1, phase: 0, seed: rnd(),
    });
  }
  return seeds;
}

// ───────────────────────────── booster pylons ─────────────────────────────

const PYLON_H = 14;

function buildPylons(ctx: BuildContext, boosters: ReadonlyArray<{ s0: number; s1: number }>): number {
  let n = 0;
  const rock = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('rock', x, z, ctx.q.castShadow);
  for (const b of boosters) {
    for (const [s, end] of [[b.s0, 0], [b.s1, 1]] as const) {
      for (const side of [-1, 1] as const) {
        const f = site(ctx, s, 0, 0);
        // the pylon stands on the bank just outside the channel edge, on the water-level of the edge
        const p = site(ctx, s, side * (f.halfWidth + 3.5), 0);
        const e = site(ctx, s, side * f.halfWidth, 0);
        const y = Math.max(ctx.ground.heightAt(p.x, p.z), e.y) - 0.3;
        const g = rock(p.x, p.z);
        column(g, p.x, y, p.z, 2.6, 1.7, PYLON_H, 6, s * 0.01);
        // the glowing crown: a lit cap, and a lit band half way (the booster reads from 300 m)
        ctx.kit.emissive(PAL.core, 5.5, p.x, p.z).boxAt(p.x, y + PYLON_H + 0.7, p.z, 3.1, 1.4, 3.1, f.yaw);
        ctx.kit.emissive(PAL.magmaHot, 3.4, p.x, p.z).boxAt(p.x, y + PYLON_H * 0.5, p.z, 3.4, 0.5, 3.4, f.yaw);
        n++;
      }
      // one light per end, on the right-hand pylon (the other reads from its emissive caps)
      const f = site(ctx, s, 0, 0);
      const p = site(ctx, s, f.halfWidth + 3.5, 0);
      const gy = Math.max(ctx.ground.heightAt(p.x, p.z), site(ctx, s, f.halfWidth, 0).y);
      ctx.lights.add({
        x: p.x, y: gy + PYLON_H + 2, z: p.z, color: PAL.core, intensity: 520, distance: 70, volumetric: 0.35,
        pulse: swellPulse(SWELLS.rigLamp, end * 1.7 + 0.4),
      });
    }
  }
  return n;
}

// ───────────────────────────── the island ─────────────────────────────

function buildIsland(ctx: BuildContext, fx: CalderaFx): void {
  const st = rigStand(ctx);
  const h = st.hinge;
  const P = { x: 0, z: 0 };
  const w = (lx: number, lz: number): { x: number; z: number } => st.at(lx, lz, P);
  const yaw = st.yaw;
  const rnd = ctx.rng('island');
  const concrete = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface(lowKind(ctx, 'concrete'), x, z, ctx.q.castShadow);
  const steel = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('rustSteel', x, z, ctx.q.castShadow);
  const hazard = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('hazard', x, z, false);

  // the pad: a slab over the highest ground under it, a skirt down to the lowest
  const padLx = (PAD.x0 + PAD.x1) / 2;
  const padLz = (PAD.z0 + PAD.z1) / 2;
  const pc = { ...w(padLx, padLz) };
  const depth = Math.max(1.2, h.y - st.low + 1);
  concrete(pc.x, pc.z).boxAt(pc.x, h.y - 0.15 - depth / 2, pc.z, PAD.x1 - PAD.x0, depth, PAD.z1 - PAD.z0, yaw);
  // hazard-striped lip along the cliff edge (a band the width of the pad, left of the hinge side)
  const lip = { ...w(PAD.x1 - 0.8, 0) };
  hazard(lip.x, lip.z).boxAt(lip.x, h.y + 0.12, lip.z, 1.2, 0.3, PAD.z1 - PAD.z0, yaw);

  // the derrick's stumps: four footings under the base plate; they stay when the lower section tips
  for (const [lx, lz] of [[-4.4, -4.4], [4.4, -4.4], [4.4, 4.4], [-4.4, 4.4]] as const) {
    const p = { ...w(lx, lz) };
    steel(p.x, p.z).boxAt(p.x, h.y + 1.1, p.z, 1.9, 2.2, 1.9, yaw);
  }
  // storage tanks (rust steel) and their pipe racks to the well-head
  const tanks: Array<[number, number, number, number]> = [[-20, -17, 5.2, 11], [-20, -4, 4.6, 9], [-27, -12, 5.6, 13]];
  for (const [lx, lz, r, hh] of tanks) {
    const p = { ...w(lx, lz) };
    steel(p.x, p.z).cylAt(p.x, h.y, p.z, r, r, hh, 14, 'both');
    steel(p.x, p.z).cylAt(p.x, h.y + hh, p.z, r, r * 0.55, 1.6, 14, 'both');
    hazard(p.x, p.z).cylAt(p.x, h.y + hh * 0.45, p.z, r + 0.08, r + 0.08, 0.9, 14, 'none');
  }
  const wellhead = { ...w(-9, 5) };
  steel(wellhead.x, wellhead.z).cylAt(wellhead.x, h.y, wellhead.z, 1.4, 1.1, 3.2, 10, 'both');
  for (const [lx, lz] of [[-20, -11], [-14, -2]] as const) {
    const a = { ...w(lx, lz) };
    const b = { ...w(-9, 5) };
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    steel(a.x, a.z).boxAt((a.x + b.x) / 2, h.y + 2.2, (a.z + b.z) / 2, 0.9, 0.9, len, Math.atan2(-(b.x - a.x), -(b.z - a.z)));
  }
  // the control cabin: concrete box, a lit window strip on the side facing the rig
  const cab = { ...w(-26, 15) };
  concrete(cab.x, cab.z).boxAt(cab.x, h.y + 3.2, cab.z, 12, 6.4, 8, yaw);
  const win = { ...w(-26 + 6.05, 15) };
  ctx.kit.emissive('#ffb347', 3.0, win.x, win.z).boxAt(win.x, h.y + 3.8, win.z, 0.2, 1.3, 6.2, yaw);
  ctx.lights.add({ x: win.x, y: h.y + 4, z: win.z, color: '#ffb347', intensity: 260, distance: 34, pulse: swellPulse(SWELLS.rigLamp, 2.2) });
  // red beacons on the cliff edge (steady: only the rig's own lamps pulse as the tell)
  for (const lz of [-24, -14, 14, 24]) {
    const p = { ...w(PAD.x1 - 1.2, lz) };
    steel(p.x, p.z).cylAt(p.x, h.y, p.z, 0.35, 0.3, 4.6, 6, 'both');
    ctx.kit.emissive(PAL.rigLamp, 4.2, p.x, p.z).boxAt(p.x, h.y + 4.9, p.z, 0.9, 0.9, 0.9, yaw);
  }

  // the flare stack: burns all race (burning-gas sprites, a light that swells with the vent swell)
  const fp = { ...w(-31, -22) };
  steel(fp.x, fp.z).cylAt(fp.x, h.y, fp.z, 1.0, 0.55, 34, 8, 'both');
  const fireTop = new THREE.Vector3(fp.x, h.y + 34.5, fp.z);
  ctx.lights.add({
    x: fireTop.x, y: fireTop.y + 1.5, z: fireTop.z, color: '#ff8a30', intensity: 620, distance: 76, volumetric: 0.5,
    pulse: swellPulse(SWELLS.vent, 0.8),
  });
  const fireMat = shared(fx, 'steam:flare', () => createSteamMaterial(fx, { base: [3.4, 1.3, 0.35], top: [0.45, 0.2, 0.12], alpha: 0.5 }, 'caldera:flareFire'));
  const fireSeeds: SpriteSeed[] = [];
  for (let i = 0; i < scaled(14, ctx.q.density, 6); i++) {
    fireSeeds.push({
      x: fireTop.x + (rnd() - 0.5) * 0.8, y: fireTop.y, z: fireTop.z + (rnd() - 0.5) * 0.8,
      vx: 0.5 + rnd() * 0.5, vy: 4.5 + rnd() * 3, vz: 0.3 + rnd() * 0.3, size: 2.4 + rnd() * 2.4, life: 1.8 + rnd(), phase: rnd(), seed: rnd(),
    });
  }
  const fireGeo = buildSprites(fireSeeds, 6);
  const fireMesh = spriteMesh(ctx, 'caldera:flareFire', fireGeo, fireMat, { renderOrder: 8, cullDist: 800 });

  // fumaroles: steam from cracks in the island's ground, glowing cracks beside the pad
  const steamMat = shared(fx, 'steam:fumarole', () => createSteamMaterial(fx, { base: [1.5, 0.85, 0.5], top: [0.65, 0.6, 0.58], alpha: 0.24 }, 'caldera:fumarole'));
  const steamSeeds: SpriteSeed[] = [];
  const fumaroles = 7;
  for (let k = 0; k < fumaroles; k++) {
    const p = { ...w(-55 - rnd() * 60, (rnd() * 2 - 1) * 70) };
    const gy = ctx.ground.heightAt(p.x, p.z);
    for (let i = 0; i < scaled(5, ctx.q.density, 2); i++) {
      steamSeeds.push({
        x: p.x + (rnd() - 0.5), y: gy + 0.5, z: p.z + (rnd() - 0.5), vx: 1.1 + rnd() * 0.6, vy: 3.5 + rnd() * 2.5, vz: 0.5 + rnd() * 0.4,
        size: 3.5 + rnd() * 3.5, life: 5 + rnd() * 2.5, phase: rnd(), seed: rnd(),
      });
    }
    ctx.kit.emissive(PAL.magma, 4.5, p.x, p.z).boxAt(p.x, gy + 0.08, p.z, 0.7, 0.14, 7 + rnd() * 6, rnd() * Math.PI);
  }
  for (let k = 0; k < 9; k++) {
    const p = { ...w(-12 - rnd() * 70, (rnd() < 0.5 ? -1 : 1) * (30 + rnd() * 60)) };
    const gy = ctx.ground.heightAt(p.x, p.z);
    ctx.kit.emissive(PAL.magma, 4.0, p.x, p.z).boxAt(p.x, gy + 0.08, p.z, 0.55, 0.12, 8 + rnd() * 10, rnd() * Math.PI);
  }
  const steamGeo = buildSprites(steamSeeds, 8);
  const steamMesh = spriteMesh(ctx, 'caldera:fumarole', steamGeo, steamMat, { renderOrder: 7, cullDist: 700 });
  ownedPart(ctx, [fireMesh, steamMesh], [fireGeo, steamGeo]);
}

// ───────────────────────────── the module ─────────────────────────────

export const whirlpoolModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const arc = whirlpoolArc(ctx);
  const boosters = vortexBoosters(ctx);

  // the vortex
  const flowT = newUniform(0);
  const mael = newUniform(0);
  const mat = createVortexMaterial(fx, arc, flowT, mael);
  const seeds = vortexSeeds(ctx, arc, boosters, ctx.rng('vortex'));
  const geo = buildSprites(seeds, 0);
  // the sprites ride the arc: the box is the whole basin (the helper's box follows the velocities and would be wrong)
  const R = arc.radius + arc.halfWidth + 30;
  const y0 = seeds.reduce((a, s) => Math.min(a, s.y), Infinity) - 6;
  const y1 = seeds.reduce((a, s) => Math.max(a, s.y), -Infinity) + 12;
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(arc.cx - R, y0, arc.cz - R), new THREE.Vector3(arc.cx + R, y1, arc.cz + R));
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
  const mesh = spriteMesh(ctx, 'caldera:vortex', geo, mat, { renderOrder: 6, cullDist: 700 });
  let last = -1;
  ownedPart(ctx, [mesh], [geo, mat], (dt) => {
    const m = fx.cat.phase === 2 ? Math.min(1, Math.max(0, fx.cat.since / 6)) : 0;
    const e = m * m * (3 - 2 * m);
    mael.value = e;
    // the current's clock: it runs faster in the maelstrom, and never jumps
    const adv = last < 0 ? 0 : Math.min(dt, 0.1);
    flowT.value += adv * (1 + 1.1 * e);
    last = 0;
  });

  const pylons = buildPylons(ctx, boosters);
  buildIsland(ctx, fx);
  const rig = buildRig(ctx, fx);
  lastInfo = { arc, sprites: seeds.length, boosters, pylons, rig, circleError: arc.error };
};
