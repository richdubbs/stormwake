/**
 * THE SULFUR WORKS (hidden by a TIMED GATE). Entry: level, in the left wall of the first Bay straight, past a steam vent that breathes.
 *
 * Clue (`steam-vent:plume`): two tall soft plumes of steam rise from sulfur-crusted fumarole cones with glowing throats either side of
 * the route's mouth. They swell and sink on the gate's own eight-second cycle (they read `world.gateOpen` of the route's gate), so a
 * boat that learns the breath knows when the door is open. The steam is soft rising puffs that widen and fade, never a sheet with an
 * edge; its brightness does not change.
 * Interior: the works: yellow crusts and crusted blocks along the walls, pipe runs on brackets with flanges and valve wheels, a railed
 * catwalk high on one wall, breathing fumaroles, magma lamps and lit lanterns on both water edges.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../../kit/GeoBuilder';
import type { BuildContext } from '../../kit/types';
import { VENT_GATE } from '../../../layouts/caldera/routes';
import { boulder, cluster, pipe, talus } from '../art/geo';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { shellPoint } from '../cavern';
import { PAL } from '../common';
import { buildSprites, calderaFx, createPlumeMaterial, createSteamMaterial, shared, spriteMesh, writeVentEnvelope, type SpriteSeed } from '../fxKit';
import { addEdgePosts, addLamps, addPart, boundsOf, nameGroup } from './kit';
import { calderaSecretMouths } from './omit';
import { routePoint, type SecretSite } from './plan';

export const VENT_CLUE = 'steam-vent';
export const PLUME_H = 28;

/** A crusted fumarole cone with a glowing throat, standing from `foot` to `top`. */
function fumarole(ctx: BuildContext, x: number, z: number, foot: number, top: number, waterY: number, r: number, rnd: () => number): void {
  const h = top - foot;
  const g = rock(ctx, 'sulfur', x, z, waterY);
  g.lathe(xf(x, foot, z, 1, 1, 1, rnd() * 6), [r * 1.35, 0, r * 1.15, h * 0.34, r * 1.22, h * 0.4, r * 0.88, h * 0.66, r * 0.96, h * 0.72, r * 0.66, h * 0.96, r * 0.74, h, r * 0.46, h * 0.97, r * 0.4, h * 0.9], 11);
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    boulder(g, x + Math.cos(a) * r * 0.72, top - 0.15, z + Math.sin(a) * r * 0.72, r * 0.24, r * (0.18 + rnd() * 0.26), r * 0.24, k, rnd() * 6);
  }
  talus(g, x, foot + h * 0.3, z, r * 1.5, 5, r * 0.34, rnd);
  ctx.kit.emissive(PAL.magmaHot, 2.6, x, z).cylAt(x, top - h * 0.1, z, r * 0.46, r * 0.46, 0.12, 11, 'top');
}

export function buildVent(ctx: BuildContext, site: SecretSite): void {
  const fx = calderaFx(ctx);
  const g = site.geo;
  const base = routePoint(ctx.spline, site.branch, g.mouthS + 2, 0, 0);
  const mouth = calderaSecretMouths().find((m) => m.key === 'vent')!;
  const rnd = ctx.rng('secret:vent');
  const group = new THREE.Group();
  nameGroup(group, VENT_CLUE, 'plume');

  // ───── the two fumaroles and their breath, on the main's wall either side of the opening (never in anyone's water) ─────
  const seeds: SpriteSeed[] = [];
  for (const ms of [mouth.s0 - 4, mouth.s1 + 3]) {
    const hw = ctx.frame(0, ms, 0, 0).halfWidth;
    const f = { ...ctx.frame(0, ms, mouth.side * (hw + 3.8), 0) };
    // each sits on whatever stands there: the ledge of the wall, or the bank between the two waters
    const foot = Math.max(f.y + 0.6, ctx.ground.heightAt(f.x, f.z) - 0.9);
    const top = foot + 4.6;
    const { x, z } = f;
    const keep = (px: number, pz: number): boolean => blocksRoute(ctx, px, f.y + 1, pz, 0.4);
    cluster(rock(ctx, 'basalt', x, z, f.y), x, f.y - 6, z, 3.1, foot - f.y + 7, rnd, { col: 1.15, taper: 0.75, skip: keep });
    fumarole(ctx, x, z, foot, top, f.y, 2.4, rnd);
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 1.4;
      seeds.push({ x, y: top - 0.2, z, vx: Math.cos(a) * r, vy: 0.5 + rnd() * 0.55, vz: Math.sin(a) * r, size: 2.2 + rnd() * 2.4, life: 3.4 + rnd() * 2, phase: rnd(), seed: rnd(), vent: 0 });
    }
    ctx.lights.add({ x: x - f.rx * mouth.side * 2.8, y: top + 1.6, z: z - f.rz * mouth.side * 2.8, color: '#ffb23a', intensity: 380, distance: 36 });
  }
  const geo = buildSprites(seeds, 8, [PLUME_H]);
  const plume = spriteMesh(ctx, `${VENT_CLUE}:steam`, geo, shared(fx, 'plume:vent', () => createPlumeMaterial(fx, { base: [1.5, 1.05, 0.55], top: [0.86, 0.85, 0.8], alpha: 0.34 })), { renderOrder: 8 });
  group.add(plume);
  addPart(ctx, group, 520);

  const open = site.gate;
  let eased = 1;
  ctx.addDynamic({
    update(dt, time, _cam, world) {
      // the gate's own openness (0 closed .. 1 open); on a menu backdrop the cycle loops by itself
      const want = world && open >= 0 ? world.gateOpen[open]! : ((time % VENT_GATE.period) < VENT_GATE.period * VENT_GATE.openFraction ? 1 : 0);
      eased += (want - eased) * Math.min(1, dt / 0.35);
      writeVentEnvelope(geo, 0, seeds.length * 4, eased);
    },
    dispose() {},
    bounds: boundsOf([], 520),
  });

  // ───── the works inside ─────
  const tun = ctx.terrain.tunnels.find((t) => t.def.branch === site.branch);
  const breath: SpriteSeed[] = [];
  if (tun) {
    const steel = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('rustSteel', x, z, false);
    const paint = (x: number, z: number): ReturnType<typeof ctx.kit.surface> => ctx.kit.surface('paintedSteel', x, z, false);
    const s0 = tun.def.s0 + 4;
    const s1 = tun.def.s1 - 4;
    // two pipe runs on the left wall, one on the right, on brackets with flanges; valve wheels now and then
    for (const [t, r, lift] of [[0.13, 0.52, 0], [0.19, 0.34, 0], [0.88, 0.44, 0]] as const) {
      let prev: [number, number, number] | null = null;
      for (let s = s0, k = 0; s <= s1; s += 8, k++) {
        const p = shellPoint(ctx, tun, s, t, 0.95 + r + lift);
        const wall = shellPoint(ctx, tun, s, t, 0);
        if (prev) {
          pipe(paint(p[0], p[2]), prev[0], prev[1], prev[2], p[0], p[1], p[2], r, 8);
          // a bolted flange at the joint (a collar round the run, not a ball)
          const dx = p[0] - prev[0]; const dy = p[1] - prev[1]; const dz = p[2] - prev[2];
          const k0 = 0.22 / (Math.hypot(dx, dy, dz) || 1);
          pipe(steel(p[0], p[2]), p[0] - dx * k0, p[1] - dy * k0, p[2] - dz * k0, p[0] + dx * k0, p[1] + dy * k0, p[2] + dz * k0, r * 1.32, 8, r * 1.32, true);
        }
        pipe(steel(p[0], p[2]), wall[0], wall[1] - 0.6, wall[2], p[0], p[1] - r, p[2], 0.14, 5);
        if (k % 5 === 2 && prev) {
          const f = ctx.frame(site.branch, s, 0, 0);
          ctx.kit.surface('hazard', p[0], p[2], false).torus(xf(p[0], p[1] + r + 0.62, p[2], 1, 1, 1, f.yaw), 0.55, 0.11, 10, 4);
          pipe(steel(p[0], p[2]), p[0], p[1], p[2], p[0], p[1] + r + 0.62, p[2], 0.13, 5);
        }
        prev = p;
      }
    }
    // the catwalk: grating, rail and struts along the right wall, high over the water
    let last: [number, number, number, number, number, number] | null = null;
    for (let s = s0 + 30; s <= s1 - 30; s += 5) {
      const wall = shellPoint(ctx, tun, s, 0.78, 0.2);
      const inner = shellPoint(ctx, tun, s, 0.78, 2.5);
      const f = ctx.frame(site.branch, s, 0, 0);
      const y = Math.max(wall[1], f.y + 6.5);
      const cx = (wall[0] + inner[0]) / 2;
      const cz = (wall[2] + inner[2]) / 2;
      steel(cx, cz).boxAt(cx, y, cz, 2.4, 0.16, 4.7, f.yaw);
      pipe(steel(cx, cz), inner[0], y, inner[2], inner[0], y + 1.25, inner[2], 0.07, 4);
      pipe(steel(cx, cz), wall[0], y - 2.2, wall[2], inner[0], y - 0.1, inner[2], 0.11, 4);
      if (last) {
        for (const h of [1.25, 0.65]) pipe(steel(cx, cz), last[0], last[1] + h, last[2], inner[0], y + h, inner[2], 0.07, 4);
      }
      last = [inner[0], y, inner[2], cx, y, cz];
      if (Math.floor(s / 5) % 6 === 0) ctx.kit.emissive('#c8d84a', 2.2, cx, cz).boxAt(inner[0], y + 1.5, inner[2], 0.24, 0.34, 0.24, f.yaw);
    }
    // crusted blocks and fumaroles along both walls, outside the water
    for (let s = s0 + 6, k = 0; s < s1; s += 12 + rnd() * 9, k++) {
      const side = k % 2 === 0 ? -1 : 1;
      const f = { ...ctx.frame(site.branch, s, 0, 0) };
      const p = { ...ctx.frame(site.branch, s, side * (f.halfWidth + 1.35), 0) };
      if (blocksRoute(ctx, p.x, f.y + 1, p.z, 0.8)) continue;
      if (k % 3 === 0) {
        fumarole(ctx, p.x, p.z, f.y - 1.2, f.y + 1.9 + rnd(), f.y, 1.05, rnd);
        for (let i = 0; i < 6; i++) breath.push({ x: p.x, y: f.y + 2, z: p.z, vx: (rnd() - 0.5) * 0.8, vy: 1.6 + rnd() * 1.6, vz: (rnd() - 0.5) * 0.8, size: 1 + rnd() * 1.6, life: 3 + rnd() * 2, phase: (i + rnd()) / 6, seed: rnd() });
      } else {
        talus(rock(ctx, 'sulfur', p.x, p.z, f.y, false), p.x, f.y - 0.3, p.z, 1.3, 5, 1.0, rnd);
      }
    }
  }
  if (breath.length > 0) {
    const bgeo = buildSprites(breath, 6);
    const mesh = spriteMesh(ctx, 'caldera:sulfurBreath', bgeo, shared(fx, 'steam:sulfur', () => createSteamMaterial(fx, { base: [1.35, 1.1, 0.36], top: [0.7, 0.72, 0.5], alpha: 0.3 }, 'caldera:sulfurBreath')), { renderOrder: 7 });
    ctx.addDynamic({ update() {}, dispose() { mesh.removeFromParent(); bgeo.dispose(); }, bounds: boundsOf([mesh], 380) });
  }

  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: base.x, y: base.y + 6, z: base.z, color: '#ff9a3a', intensity: 700, distance: 90 });
  addLamps(ctx, site, [0.3, 0.55, 0.8]);
}
