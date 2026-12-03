/**
 * CALDERA ABYSS curtains (the course's own look for layout.curtains; the same position, width and height, passed through exactly
 * like the shared water curtains): MAGMA, not water. Round pours of lava spill from notches in a lintel of rock, with wide dark
 * gaps between them (the middle of the line most open of all, so the route reads straight through), welling crust-rimmed boils at
 * their feet, drops of fire, a thread of dark smoke and a lamp. The pours draw in to nothing within a few metres of the camera,
 * nothing is drawn on the lens, and the app gives no lens drench for them (App.lensEffects skips this course's curtains).
 */
import * as THREE from 'three/webgpu';
import type { CurtainDef } from '../../../../core/types';
import type { TunnelShellInfo } from '../../terrain/api';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { cluster, columnBetween, talus } from '../art/geo';
import { LavaSet, type StrandRow } from '../art/lava';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { shellPoint } from '../cavern';
import { PAL, scaled } from '../common';
import { SWELLS, swellPulse } from '../flash';
import { buildSprites, calderaFx, createEmberMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from '../fxKit';

/** [offset from the middle as a share of the half width, half width of the thread (m)]: sparse and thin in the middle. */
export const THREADS: ReadonlyArray<readonly [number, number]> = [
  [-0.93, 1.25], [-0.72, 0.62], [-0.47, 0.9], [-0.2, 0.3], [0.06, 0.2], [0.33, 0.34], [0.55, 0.95], [0.76, 0.55], [0.94, 1.15],
];

/** Share of a curtain's width the threads cover (before their ragged edges and windows take more). */
export const threadCover = (width: number): number => THREADS.reduce((a, [, h]) => a + h * 2, 0) / width;

function curtain(ctx: BuildContext, def: CurtainDef, i: number, set: LavaSet, embers: SpriteSeed[], smoke: SpriteSeed[]): void {
  const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
  const rnd = ctx.rng(`caldera:curtain:${i}`);
  const W = def.width;
  const H = def.height;
  const tl = Math.hypot(f.tx, f.tz) || 1;
  const tx = f.tx / tl;
  const tz = f.tz / tl;
  const at = (u: number, y: number, d = 0): [number, number, number] => [f.x + f.rx * u + tx * d, f.y + y, f.z + f.rz * u + tz * d];
  const channel = ctx.frame(def.branch, def.s, 0, 0);
  const hw = channel.halfWidth;
  const tun: TunnelShellInfo | undefined = ctx.terrain.tunnels.find((t) => t.def.branch === def.branch && def.s >= t.def.s0 && def.s <= t.def.s1);

  // ── the lintel the lava spills from: columns laid wall to wall above it ──
  const left = -(hw + 2.2) - def.u;
  const right = hw + 2.2 - def.u;
  const segs = ctx.quality === 'ultra' || ctx.quality === 'high' ? 22 : 15;
  for (let k = 0; k < segs; k++) {
    const u0 = left + ((right - left) * k) / segs;
    const u1 = left + ((right - left) * (k + 1.2)) / segs;
    const y = (u: number): number => H + 1.5 + Math.pow(Math.abs((2 * (u - left)) / (right - left) - 1), 3) * 2.4;
    for (const d of [0.5, 2.0]) {
      const a = at(u0, y(u0) + rnd() * 0.9, d + rnd() * 0.5);
      const b = at(u1, y(u1) + rnd() * 0.9, d + rnd() * 0.5);
      columnBetween(rock(ctx, 'basalt', a[0], a[2], f.y), a[0], a[1], a[2], b[0], b[1], b[2], 1.0 + rnd() * 0.55, k, rnd() * 2);
    }
  }
  // hanging it: from the vault in the cave, on legs at the walls in the open
  if (tun) {
    for (let k = 1; k < 8; k++) {
      const u = left + ((right - left) * k) / 8;
      const a = at(u, H + 2.4, 1.6);
      // the roof above this point of the span
      let best: [number, number, number] | null = null;
      let near = Infinity;
      for (let t = 0.2; t <= 0.8; t += 0.04) {
        const p = shellPoint(ctx, tun, def.s + 1.6, t, 0);
        const d = Math.hypot(p[0] - a[0], p[2] - a[2]);
        if (d < near) { near = d; best = p; }
      }
      if (best && best[1] > a[1] + 0.5) columnBetween(rock(ctx, 'basalt', a[0], a[2], f.y), a[0], a[1], a[2], best[0], best[1] + 0.8, best[2], 1.1 + rnd() * 0.7, k, rnd() * 2);
    }
  }
  for (const u of [left - 0.6, right + 0.6]) {
    const p = at(u, 0, 1.2);
    const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, f.y + 1, z, 0.5);
    cluster(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 6, p[2], 2.4, H + 9, rnd, { col: 0.95, taper: 0.7, skip: keep });
    talus(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 0.4, p[2], 2.4, 4, 1, rnd);
  }

  // ── the pours ──
  const falls = set.of('strand');
  const hi = ctx.quality === 'ultra' || ctx.quality === 'high';
  const sides = ctx.quality === 'ultra' ? 6 : ctx.quality === 'low' ? 4 : 5;
  const n = ctx.quality === 'ultra' ? 17 : ctx.quality === 'high' ? 14 : ctx.quality === 'medium' ? 11 : 9;
  THREADS.forEach(([off, half], k) => {
    const u = off * (W / 2) + (rnd() - 0.5) * 0.7;
    const rows: StrandRow[] = [];
    const radius = half * (0.68 + rnd() * 0.22);
    const hot = half > 0.8 ? 0.44 : 0.64;
    let foot = { u, d: 0 };
    // out of the throat in the lintel, over the edge, and down into the sea
    for (const [y, d, m, heat] of [[H + 3.1, 2.0, 0.45, 0.2], [H + 2.7, 1.0, 0.75, 0.22], [H + 2.0, 0.35, 0.95, 0.2]] as const) {
      const p = at(u, y, d);
      rows.push({ x: p[0], y: p[1], z: p[2], r: radius * m, along: k * 11 - (H + 3.1 - y), heat: hot + heat });
    }
    for (let r = 1; r <= n; r++) {
      const t = r / n;
      const sway = Math.sin(t * 7 + k * 2.3) * 0.26 * t + Math.sin(t * 17 + k) * 0.09;
      const y = H + 1.2 - (H + 2.1) * t;
      const d = Math.sin(t * 3 + k) * 0.25 - t * 0.45;
      // necking as it stretches, beads where it breaks up, splayed where it strikes
      const beads = Math.pow(Math.max(0, Math.sin(t * 19 + k * 2.1)), 3) * 0.3;
      const m = 1.04 - 0.48 * Math.min(1, t / 0.4) + t * 0.14 + beads + Math.max(0, t - 0.88) * 3.4;
      const p = at(u + sway, y, d);
      rows.push({ x: p[0], y: p[1], z: p[2], r: radius * m, along: k * 11 + t * (H + 2.1), heat: hot + Math.max(0, t - 0.8) * 0.9 });
      foot = { u: u + sway, d };
    }
    falls.strand(rows, sides, [f.rx, 0, f.rz], k * 2.7 + i);
    // the notch: a tooth of black rock hanging either side of the pour
    for (const side of [-1, 1]) {
      const a = at(u + side * (radius * 1.25 + 0.45), H + 2.6, 0.55);
      const b = at(u + side * (radius * 1.05 + 0.3), H + 0.25 - rnd() * 1.2, -0.15 - rnd() * 0.25);
      columnBetween(rock(ctx, 'obsidian', a[0], a[2], f.y), a[0], a[1], a[2], b[0], b[1], b[2], 0.34 + rnd() * 0.16, k + side, rnd() * 2);
    }
    if (half > 0.5) {
      const at0 = at(foot.u, 0.02, foot.d - 0.1);
      falls.boil(at0[0], at0[1], at0[2], radius * 1.95, 0.4 + radius * 0.55, 0.5, k * 3.7 + i, hi ? 10 : 8, hi ? 3 : 2);
      for (let e = 0; e < scaled(7, ctx.q.density, 3); e++) {
        embers.push({ x: at0[0], y: at0[1] + 0.5, z: at0[2], vx: (rnd() - 0.5) * 5, vy: 1.5 + rnd() * 3.5, vz: (rnd() - 0.5) * 5, size: 0.14 + rnd() * 0.26, life: 0.8 + rnd(), phase: rnd(), seed: rnd() });
      }
      for (let e = 0; e < scaled(3, ctx.q.density, 1); e++) {
        smoke.push({ x: at0[0], y: at0[1] + 1.5 + rnd() * 3, z: at0[2], vx: 0.5, vy: 2.2 + rnd() * 1.5, vz: 0.3, size: 1.6 + rnd() * 2, life: 3.4 + rnd() * 2, phase: rnd(), seed: rnd() });
      }
    }
  });
  const lamp = at(0, H * 0.62, -3.5);
  ctx.lights.add({ x: lamp[0], y: lamp[1], z: lamp[2], color: PAL.magmaHot, intensity: 900, distance: 56, volumetric: 0.4, pulse: swellPulse(SWELLS.lavaFall, i * 1.7) });
  ctx.waterfalls.push({ x: f.x, y: f.y + H / 2, z: f.z, radius: Math.min(80, 2.2 * H), kind: 'waterfall' });
}

export const buildCalderaCurtains: SceneryModule = (ctx) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const fx = calderaFx(ctx);
  const embers: SpriteSeed[] = [];
  const smoke: SpriteSeed[] = [];
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  defs.forEach((def, i) => {
    // one set per curtain, so each culls on its own and is one sheet of the layout's
    const set = new LavaSet(ctx, `curtain:${i}`);
    curtain(ctx, def, i, set, embers, smoke);
    for (const m of set.flush()) m.name = `curtain:${i}:${m.name.slice(m.name.lastIndexOf(':') + 1)}`;
  });
  if (embers.length > 0) {
    const g = buildSprites(embers, 6);
    geos.push(g);
    meshes.push(spriteMesh(ctx, 'curtain:drops', g, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9 }));
  }
  if (smoke.length > 0) {
    const g = buildSprites(smoke, 8);
    geos.push(g);
    meshes.push(spriteMesh(ctx, 'curtain:smoke', g, shared(fx, 'steam:curtain', () => createSteamMaterial(fx, { base: [0.6, 0.22, 0.08], top: [0.09, 0.07, 0.075], alpha: 0.3 }, 'caldera:curtainSmoke')), { renderOrder: 7 }));
  }
  ownedPart(ctx, meshes, geos);
};
