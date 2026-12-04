/**
 * The tops of the harbor cuttings (main s 2150-2690): the working town above the quay walls. Small painted houses with
 * tiled roofs, cypress, olive and shrub, and bougainvillea spilling over the lip, so the channel no longer runs between
 * two bare strata walls under an empty skyline.
 *
 * Art only, and all of it back from the route's edge on ground that is already above the water. High presets and up.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { LFrame } from './harborGeo';
import { bougainvillea, crag, cypress, olive, shrub } from './worldFlora';
import { lite, P, paintAt, type PaintIndex } from './worldPaint';

const S0 = 2150;
const S1 = 2690;
/** Ground already taken: [s, half window, side (0 both)] (colossus, lighthouse, cranes, stoa and yard). */
const TAKEN: ReadonlyArray<readonly [number, number, number]> = [
  [2300, 30, 0], [2414, 18, 0], [2432, 18, 1], [2548, 18, 1], [2602, 24, 0], [2645, 26, 1], [2660, 18, -1],
];
const WALLS: readonly PaintIndex[] = [P.white, P.cream, P.ochre, P.peach, P.white, P.rose, P.sand];
const ROOFS: readonly PaintIndex[] = [P.tileRed, P.tileOrange, P.tileBrown];

export function buildRim(ctx: BuildContext): void {
  if (lite(ctx)) return;
  const rnd = ctx.rng('solaris:harbor-rim');
  const nodes: Array<{ x: number; y: number; z: number; w: number; s: number; main: boolean }> = [];
  for (let b = 0; b < ctx.spline.branchCount; b++) {
    for (const n of ctx.spline.samples(b)) nodes.push({ x: n.x, y: n.y, z: n.z, w: n.w, s: n.s, main: b === 0 });
  }
  const nearRoute = (x: number, z: number, s: number): boolean => nodes.some((n) => {
    if (n.main && Math.abs(n.s - s) < 90) return false; // this stretch itself: handled by the lateral offset
    const r = n.w + 13;
    return (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z) < r * r;
  });
  const gap = 15 / Math.max(0.5, ctx.q.density);
  dressScarps(ctx, nodes);
  buildYards(ctx, rnd, nearRoute, gap * 0.66);
  for (const side of [-1, 1] as const) {
    for (let s = S0 + rnd() * 8; s < S1; s += gap * (0.75 + rnd() * 0.5)) {
      if (TAKEN.some(([at, half, sd]) => (sd === 0 || sd === side) && Math.abs(s - at) < half)) continue;
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      const off = 4.4 + rnd() * 4.5; // close behind the lip, so the roofs show from the channel
      const f = ctx.frame(0, s, side * (hw + off), 0);
      const x = f.x;
      const z = f.z;
      const cy = f.cy;
      const yaw = f.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2); // +Z toward the channel
      const hs = [[0, 0], [3.2, 0], [-3.2, 0], [0, 3.2], [0, -3.2]].map(([dx, dz]) => ctx.ground.heightAt(x + dx!, z + dz!));
      const g = Math.min(...hs);
      if (!(g > cy + 4 && g < cy + 24 && Math.max(...hs) - g < 3.5) || nearRoute(x, z, s)) continue;
      const at = { ctx, x, z };
      const kind = rnd();
      if (kind < 0.5) {
        const w = 4.6 + rnd() * 3.4;
        const d = 4 + rnd() * 1.8;
        const h = 3.4 + rnd() * 3.2;
        const F = new LFrame(x, g - 0.2, z, yaw + (rnd() - 0.5) * 0.35);
        const wall = paintAt(ctx, WALLS[Math.floor(rnd() * WALLS.length)]!, x, z);
        wall.box(F.m(0, h / 2 - 1, 0, w, h + 2, d));
        const roof = paintAt(ctx, ROOFS[Math.floor(rnd() * ROOFS.length)]!, x, z);
        roof.prism(F.m(0, h, 0), [-w / 2 - 0.4, 0, w / 2 + 0.4, 0, 0, 1.3 + rnd() * 0.7], d + 0.7);
        const dark = paintAt(ctx, rnd() < 0.55 ? P.blue : P.shadow, x, z, false);
        dark.box(F.m((rnd() - 0.5) * (w - 2.2), 1.0, d / 2, 0.95, 2.0, 0.14));
        for (const wx of [-0.28, 0.28]) dark.box(F.m(wx * w, h - 1.15, d / 2, 0.8, 1.05, 0.14));
        paintAt(ctx, P.stonePale, x, z).box(F.m(0, h - 0.02, 0, w + 0.45, 0.22, d + 0.45)); // eaves course
        if (rnd() < 0.55) {
          const q = F.point((rnd() < 0.5 ? -1 : 1) * (w / 2 + 0.7), 0, d / 2, new THREE.Vector3());
          cypress(at, q.x, g - 0.3, q.z, 4 + rnd() * 3.5, rnd);
        }
      } else if (kind < 0.72) {
        const n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++) cypress(at, x + (rnd() - 0.5) * 5, g - 0.4, z + (rnd() - 0.5) * 5, 4.5 + rnd() * 4.5, rnd);
      } else if (kind < 0.88) olive(at, x, g - 0.3, z, 1.6 + rnd() * 1.1, rnd);
      else shrub(at, x, g - 0.35, z, 1.4 + rnd() * 1.4, rnd);
      // bougainvillea along the lip in front, where the lip is level with the plot
      if (rnd() < 0.4) {
        const lip = ctx.frame(0, s, side * (hw + 1.7), 0);
        const lx = lip.x;
        const lz = lip.z;
        const tx = lip.tx;
        const tz = lip.tz;
        const gl = ctx.ground.heightAt(lx, lz);
        if (gl > cy + 4 && Math.abs(gl - g) < 1.1) bougainvillea(at, lx, gl - 0.2, lz, tx, tz, 3 + rnd() * 3.5, rnd);
      }
    }
  }
}

/**
 * Behind the lip the quay plateau was one bare sheet of ground: long tiled warehouses with arched doors, crate and bale
 * stacks, olive and cypress stand well back from the channel wherever the ground there is level.
 */
function buildYards(ctx: BuildContext, rnd: () => number, nearRoute: (x: number, z: number, s: number) => boolean, gap: number): void {
  for (const side of [-1, 1] as const) {
    for (let s = S0 - 20 + rnd() * 10; s < S1 - 30; s += gap * (0.7 + rnd() * 0.6)) {
      const off = 15 + rnd() * 24;
      // TAKEN[0] is the colossus: its legs claim only the ground nearest the channel
      if (TAKEN.some(([at, half, sd], i) => (sd === 0 || sd === side) && Math.abs(s - at) < half * 0.8 && (i > 0 || off < 22))) continue;
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      const f = ctx.frame(0, s, side * (hw + off), 0);
      const x = f.x;
      const z = f.z;
      const yaw = f.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2) + (rnd() - 0.5) * 0.5;
      const hs = [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]].map(([dx, dz]) => ctx.ground.heightAt(x + dx!, z + dz!));
      const g = Math.min(...hs);
      if (!(g > f.cy + 3 && g < f.cy + 22 && Math.max(...hs) - g < 2.6) || nearRoute(x, z, -999)) continue;
      const at = { ctx, x, z };
      const F = new LFrame(x, g - 0.15, z, yaw);
      const kind = rnd();
      if (kind < 0.46) {
        const w = 8.5 + rnd() * 4;
        const d = 4.6 + rnd() * 1.4;
        const h = 3.3 + rnd() * 1.4;
        paintAt(ctx, WALLS[Math.floor(rnd() * WALLS.length)]!, x, z).box(F.m(0, h / 2 - 0.8, 0, w, h + 1.6, d));
        paintAt(ctx, ROOFS[Math.floor(rnd() * ROOFS.length)]!, x, z)
          .prism(F.m(0, h, 0, 1, 1, 1, Math.PI / 2), [-d / 2 - 0.45, 0, d / 2 + 0.45, 0, 0, 1.5 + rnd() * 0.5], w + 0.6);
        const dark = paintAt(ctx, rnd() < 0.5 ? P.blue : P.shadow, x, z, false);
        const doors = 3;
        for (let i = 0; i < doors; i++) {
          const dx = ((i + 0.5) / doors - 0.5) * (w - 0.8);
          dark.box(F.m(dx, 1.05, d / 2, 1.5, 2.1, 0.14));
          dark.prism(F.m(dx, 2.1, d / 2), [-0.75, 0, 0.75, 0, 0.45, 0.45, -0.45, 0.45], 0.14);
        }
        paintAt(ctx, P.stonePale, x, z).box(F.m(0, h - 0.02, 0, w + 0.4, 0.22, d + 0.4));
      } else if (kind < 0.7) {
        const crate = paintAt(ctx, P.bark, x, z);
        const bale = paintAt(ctx, P.sand, x, z);
        const n = 4 + Math.floor(rnd() * 4);
        for (let i = 0; i < n; i++) {
          const c = 1 + rnd() * 0.8;
          const px = (i % 3 - 1) * 1.9 + (rnd() - 0.5) * 0.4;
          const up = i >= 5 ? 1.4 : 0;
          (rnd() < 0.7 ? crate : bale).box(F.m(px, up + c / 2 - 0.1, Math.floor(i / 3) * 1.8 - 1 + (rnd() - 0.5) * 0.4, c, c, c));
        }
        shrub(at, x + 4.5, g - 0.35, z + 1.5, 1.2 + rnd(), rnd);
      } else if (kind < 0.86) {
        for (let i = 0; i < 3; i++) cypress(at, x + (i - 1) * 3.2 * Math.cos(yaw), g - 0.4, z - (i - 1) * 3.2 * Math.sin(yaw), 5 + rnd() * 3.5, rnd);
      } else {
        olive(at, x, g - 0.3, z, 2 + rnd() * 1.2, rnd);
        shrub(at, x + 3 - rnd() * 6, g - 0.35, z + 3 - rnd() * 6, 1.1 + rnd(), rnd);
      }
    }
  }
}

/** The grassy terraces above the sluice end in sheer, ruler-straight faces: [x0, z0, x1, z1] along each foot. */
const SCARPS: ReadonlyArray<readonly [number, number, number, number]> = [[-136, 468, -204, 477.5], [-208, 509.5, -254, 524.5]];

/** Bedded limestone ledges break each of those faces, and maquis and cypress break the ruled edge along its top. */
function dressScarps(ctx: BuildContext, nodes: ReadonlyArray<{ x: number; y: number; z: number; w: number }>): void {
  const rnd = ctx.rng('solaris:sluice-scarps');
  const clear = (x: number, y: number, z: number): boolean =>
    !nodes.some((n) => Math.abs(y - n.y) < 14 && Math.hypot(n.x - x, n.z - z) < n.w + 5);
  for (const [x0, z0, x1, z1] of SCARPS) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const tx = (x1 - x0) / len;
    const tz = (z1 - z0) / len;
    const flip = tx > 0 ? 1 : -1;
    const nx = tz * flip; // outward from the face (toward -Z)
    const nz = -tx * flip;
    for (let d = 1; d < len + 3; d += 5.5 + rnd() * 3) {
      const x = x0 + tx * d;
      const z = z0 + tz * d;
      const top = ctx.ground.heightAt(x - nx * 3.5, z - nz * 3.5);
      const low = ctx.ground.heightAt(x + nx * 4, z + nz * 4);
      if (!(top - low > 5 && top < 85 && low > -5)) continue;
      const at = { ctx, x, z };
      // three beds running along the face; the ledges of neighbouring columns overlap into strata (buried ones do not show)
      for (const bed of [2.6, 7, 11.4]) {
        if (rnd() < 0.2) continue;
        const h = top - bed + (rnd() - 0.5) * 0.8;
        const bx = x + (rnd() - 0.5) * 1.5;
        // march in from open air to the drawn face at this height, so every ledge is bedded in it
        let o = 6;
        while (o > -5 && ctx.ground.heightAt(bx + nx * o, z + nz * o) < h) o -= 0.4;
        if (o <= -5 || o >= 6) continue;
        const px = bx + nx * (o - 0.5);
        const pz = z + nz * (o - 0.5);
        if (!clear(px, h, pz)) continue;
        crag(at, px, h, pz, 4.4 + rnd() * 2, 0.75 + rnd() * 0.6, 1.05 + rnd() * 0.35, rnd, Math.atan2(-tz, tx) + (rnd() - 0.5) * 0.12, 0, (rnd() - 0.5) * 0.1, 4, 7);
      }
      const edge = rnd();
      const back = 0.8 + rnd() * 2;
      const ex = x - nx * back;
      const ez = z - nz * back;
      const ey = ctx.ground.heightAt(ex, ez);
      if (!(ey > top - 3.5)) continue; // no turf here: leave the edge bare
      if (edge < 0.46) cypress(at, ex, ey - 0.6, ez, 4 + rnd() * 4.5, rnd);
      else if (edge < 0.86) shrub(at, ex, ey - 0.6, ez, 1 + rnd() * rnd() * 3, rnd);
    }
  }
}
