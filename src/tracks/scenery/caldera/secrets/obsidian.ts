/**
 * THE OBSIDIAN VAULT (hidden by a PANEL). Entry: level, through a breakable wall of obsidian in the right wall of the second Gauntlet
 * terrace, under a basalt arch.
 *
 * Clue (`obsidian-slab:wall`): the wall of glossy black blades (drawn by ../gameplay/destructibles.ts as the breakable box itself) is
 * 40 m long and 5 m tall, and fire runs through it: forked ember cracks climbing the faces of its blades, under a real arch of fanned
 * basalt columns that stands in the wall behind. It is the only glassy black face in a wall of rough rock,
 * and the one thing on that wall that glows. The cracks go the moment the wall is smashed (`world.destroyed`); the arch stays over
 * the open vault.
 * Interior: the layout's cave shell as a vault of glass: faceted obsidian blades standing from both walls and hanging from the roof,
 * violet and orange glints, magma lamps and lit lanterns on both water edges.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { bladeScale, boulder, cluster, column, columnBetween, shardBetween, spike, talus } from '../art/geo';
import { crack, LavaBatch, type LavaRow } from '../art/lava';
import { rock } from '../art/materials';
import { blocksRoute, mainClearance } from '../clear';
import { shellPoint } from '../cavern';
import { vaultBlades } from '../gameplay/destructibles';
import { calderaFx } from '../fxKit';
import { addEdgePosts, addLamps, addPart, nameGroup } from './kit';
import type { SecretSite } from './plan';

export const OBSIDIAN_CLUE = 'obsidian-slab';

export function buildObsidian(ctx: BuildContext, site: SecretSite): void {
  calderaFx(ctx);
  const g = site.geo;
  const rnd = ctx.rng('secret:obsidian');
  const def = site.slab >= 0 ? ctx.layout.destructibles[site.slab] : undefined;
  if (def) {
    const f: TrackFrame = { ...ctx.frame(def.branch, def.s, def.u, 0) };
    const rx = f.rx;
    const rz = f.rz;
    const tx = f.tx / (Math.hypot(f.tx, f.tz) || 1);
    const tz = f.tz / (Math.hypot(f.tx, f.tz) || 1);
    const W = def.width;
    const D = def.depth;
    const H = def.height;
    const point = (u: number, y: number, along: number): [number, number, number] => [f.x + rx * u + tx * along, f.y + y, f.z + rz * u + tz * along];
    // ── the fire in the faces of the blades: a forked crack climbing every one but each fourth ──
    const batch = new LavaBatch();
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    vaultBlades(ctx, def, f).forEach((b, k) => {
      if (k % 4 === 3) return;
      const tall = b.h + 0.8;
      const climb = (from: number, to: number, lane: number, drift: number, wide: number, heat: number): void => {
        const rows: LavaRow[] = [];
        let off = lane;
        for (let i = 0; i <= 7; i++) {
          const t = from + ((to - from) * i) / 7;
          off = Math.max(-0.45, Math.min(0.45, off + (rnd() - 0.5) * 0.28 + drift));
          const sc = bladeScale(t);
          const w = wide * (1 - (i / 7) * 0.75) * (0.7 + rnd() * 0.6);
          p.set(-sc - 0.025 / b.sx, t, off * sc).applyMatrix4(b.m);
          q.set(-sc - 0.025 / b.sx, t, off * sc + w / b.sz).applyMatrix4(b.m);
          rows.push({ x: p.x, y: p.y, z: p.z, sx: q.x - p.x, sy: q.y - p.y, sz: q.z - p.z, along: t * tall + k * 3, heat: heat * (1 - (i / 7) * 0.35) });
        }
        batch.ribbon(rows, 3, 1);
      };
      const lane = (rnd() - 0.5) * 0.4;
      climb(0.1, 0.5 + rnd() * 0.24, lane, (rnd() - 0.5) * 0.04, 0.15, 1.02);
      if (k % 2 === 0) climb(0.26 + rnd() * 0.1, 0.5 + rnd() * 0.1, lane, k % 4 ? 0.09 : -0.09, 0.09, 0.8);
    });
    const group = new THREE.Group();
    nameGroup(group, OBSIDIAN_CLUE, 'wall');
    group.add(batch.mesh(ctx, `${OBSIDIAN_CLUE}:cracks`, 'crack')!);
    const idx = site.slab;
    addPart(ctx, group, 460, (_dt, _time, _cam, world) => {
      group.visible = !(world && world.destroyed[idx] === 1);
    });
    // ── the arch over it, in the wall behind: fanned columns and a bundle at each jamb (none of it inside the channel) ──
    const wall = W / 2 + 1.4;
    const span = D / 2 + 2.5;
    for (let k = 0; k <= 30; k++) {
      const th = (Math.PI * k) / 30;
      const a0 = Math.cos(th) * (span - 1);
      const y0 = H + 0.6 + Math.sin(th) * 5.2;
      const a1 = Math.cos(th) * (span + 3.5 + rnd() * 3);
      const y1 = H + 2.4 + Math.sin(th) * (9 + rnd() * 4.5);
      const from = point(wall + 0.3 + rnd() * 0.5, y0, a0);
      const to = point(wall + 1.4 + rnd(), y1, a1);
      columnBetween(rock(ctx, 'basalt', from[0], from[2], f.y), from[0], from[1], from[2], to[0], to[1], to[2], 1.1 + rnd() * 0.5, k, rnd() * 2);
      if (k % 5 === 2) {
        const p = point(wall + 0.5, y0 + 0.2, a0);
        spike(rock(ctx, 'obsidian', p[0], p[2]), p[0], p[1], p[2], 0.5, 1.2 + rnd() * 1.6, k, rnd() * 6);
      }
    }
    for (const end of [-1, 1]) {
      const p = point(wall + 2.4, 0, end * (span + 1.6));
      const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, f.y + 1, z, 0.3);
      cluster(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 6, p[2], 3.1, H + 12, rnd, { col: 1.1, taper: 0.55, skip: keep });
      talus(rock(ctx, 'obsidian', p[0], p[2], f.y), p[0] - rx * 2.4, f.y - 0.3, p[2] - rz * 2.4, 2, 4, 0.8, rnd);
    }
    const lamp = point(-W / 2 - 3, H * 0.6, 0);
    ctx.lights.add({ x: lamp[0], y: lamp[1], z: lamp[2], color: '#ff7a2e', intensity: 420, distance: 50 });
  }

  // ───── the vault of glass ─────
  const tun = ctx.terrain.tunnels.find((t) => t.def.branch === site.branch);
  if (tun) {
    const glow = new LavaBatch();
    for (let s = tun.def.s0 + 6, k = 0; s < tun.def.s1 - 5; s += 7 + rnd() * 5, k++) {
      const side = k % 2;
      const t = side ? 0.9 - rnd() * 0.08 : 0.1 + rnd() * 0.08;
      const root = shellPoint(ctx, tun, s, side ? 0.985 : 0.015, 0);
      const frame = ctx.frame(site.branch, s, 0, 0);
      if (blocksRoute(ctx, root[0], frame.y + 1, root[2], 0.2)) continue;
      // a fan of blades from the foot of the wall: broad at the root, fractured into facets and run out to a broken point (the
      // plain prisms stood here as black planks), with short splinters crowded about their feet
      for (let b = 0; b < 3; b++) {
        const tip = shellPoint(ctx, tun, s + (b - 1) * 2.4 + rnd(), t + (side ? -1 : 1) * rnd() * 0.07, 0.9 + rnd() * 1.1);
        const wide = 0.62 + rnd() * 0.58;
        shardBetween(rock(ctx, 'obsidian', root[0], root[2], frame.y), root[0], frame.y - 1.4, root[2], tip[0], tip[1] + (b === 1 ? 2 : 0), tip[2], wide, wide * (0.5 + rnd() * 0.3), 1 + (b % 3), rnd() * 6);
      }
      for (let b = 0; b < 2 && ctx.quality !== 'low'; b++) {
        const tip = shellPoint(ctx, tun, s + (b ? 1.9 : -1.7) + rnd(), t + (side ? -1 : 1) * rnd() * 0.015, 0.7 + rnd() * 0.8);
        const reach = 1.6 + rnd() * 2.4;
        const dx = tip[0] - root[0];
        const dy = tip[1] - frame.y + 2.5;
        const dz = tip[2] - root[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        shardBetween(rock(ctx, 'obsidian', root[0], root[2], frame.y), root[0] + (b ? 0.5 : -0.5), frame.y - 0.9, root[2], root[0] + (dx / l) * reach, frame.y - 0.9 + (dy / l) * reach, root[2] + (dz / l) * reach, 0.5 + rnd() * 0.4, 0.3 + rnd() * 0.24, b + k, rnd() * 6);
      }
      if (k % 2 === 0) {
        const top = shellPoint(ctx, tun, s + 2, 0.34 + rnd() * 0.32, 0.1);
        for (let b = 0; b < 3; b++) spike(rock(ctx, 'obsidian', top[0], top[2]), top[0] + (rnd() - 0.5) * 2.6, top[1] + 0.4, top[2] + (rnd() - 0.5) * 2.6, 0.4 + rnd() * 0.5, 2 + rnd() * 4.5, b + k, rnd() * 6, (rnd() - 0.5) * 0.34);
      }
      if (k % 3 === 0) {
        const p = shellPoint(ctx, tun, s + 3, side ? 0.74 : 0.26, 0.5);
        ctx.kit.emissive(k % 6 === 0 ? '#a45cff' : '#ff8a30', 2.6, p[0], p[2]).sphereAt(p[0], p[1], p[2], 0.3, 0.46, 0.3, 5, 3);
        const w = shellPoint(ctx, tun, s + 1, side ? 0.995 : 0.005, 0.3);
        crack(glow, w[0], w[2], () => frame.y + 0.5, rnd, { width: 0.22, length: 5 + rnd() * 5, heading: Math.atan2(frame.tz, frame.tx), heat: 0.8, branches: 2 });
      }
    }
    const mesh = glow.mesh(ctx, 'caldera:obsidianVeins', 'crack');
    if (mesh) {
      const holder = new THREE.Group();
      nameGroup(holder, 'caldera:vault', 'veins');
      holder.add(mesh);
      addPart(ctx, holder, 420);
    }
  }
  sealExit(ctx, site, ctx.rng('secret:obsidian:exit'));
  addEdgePosts(ctx, site, 8, g.length - 8);
  addLamps(ctx, site, [0.3, 0.55, 0.8]);
}

/**
 * The way out of the vault runs hard by the main loop behind a thin wall that had a slot clean through it, and the main loop's lamps,
 * which cast no shadow, lit the undersides of its overhang into bare yellow beams. Stacks of basalt columns stand along that wall from
 * the water up: the slot is shut, the lit slivers are behind rock and the wall is rock in relief.
 */
function sealExit(ctx: BuildContext, site: SecretSite, rnd: () => number): void {
  const fat = ctx.quality === 'low' ? 1.5 : ctx.quality === 'medium' ? 1.25 : 1;
  const from = site.geo.clearS1 - 19;
  const to = site.geo.clearS1 + 19;
  const f: TrackFrame = {} as TrackFrame;
  let k = 0;
  for (let s = from; s <= to; s += 2.35 * fat, k++) {
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    const swell = Math.min(1, Math.min(s - from, to - s) / 9 + 0.3);
    for (const back of [0, 1] as const) {
      const radius = (1.3 + rnd() * 0.7) * fat;
      const u = -(w + radius * 0.94 + 0.2 + back * 2.3 + rnd() * 0.4);
      const p = { ...ctx.frame(site.branch, s + back * 1.1 + (rnd() - 0.5) * 0.8, u, 0, f) };
      if (mainClearance(ctx.spline, p.x, p.z) < radius * 0.35) continue;
      const rise = ((back ? 9.5 : 5.5) + rnd() * 7.5) * swell;
      const rockHere = rock(ctx, 'basalt', p.x, p.z, p.y);
      column(rockHere, p.x, p.y - 6, p.z, radius, rise + 6, k + back, rnd() * 1.05, (rnd() - 0.5) * 0.09, (rnd() - 0.5) * 0.09);
      if (back === 0 && k % 3 === 1) talus(rockHere, p.x, p.y - 0.35, p.z, 1.7, 3, 0.65, rnd);
    }
  }
  // knobs of broken rock under the lip that leans out over the water just before: its flat underside is lumpy rock, high overhead
  for (const [back, in_, h, size] of [[5.2, 1.9, 7.4, 1.55], [3.4, 0.5, 7.8, 1.3]] as const) {
    const s = site.geo.clearS1 - back;
    const w = ctx.frame(site.branch, s, 0, 0, f).halfWidth;
    const p = ctx.frame(site.branch, s, -(w - in_), h, f);
    boulder(rock(ctx, 'basalt', p.x, p.z, p.y - h), p.x, p.y, p.z, size * 1.25, size * 0.7, size * 1.5, Math.floor(rnd() * 4), rnd() * 6, (rnd() - 0.5) * 0.5);
  }
}
