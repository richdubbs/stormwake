/**
 * THE DRESSING OF A HIDDEN ROUTE'S HALL: broken ice columns against the walls, clusters of icicles under the spring of the arch
 * and from the crown (their tips stay above the clear height), and snow banked along the water behind the lit rim. Everything
 * stands outside the water or above the clear height, so nothing changes what a boat can reach.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { xf, type GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { boulder } from '../shapes';
import { CLEAR_H, ICE, kerbCrest, SHELL, span, type Clearance, type Room, type ShellOptions, type ShellProfile, type Sink } from './kit';

/** A tapering hanging icicle: thick end at (x, y, z), tip `len` below, `seg` sides. */
export function hangIcicle(g: GeoBuilder, x: number, y: number, z: number, r: number, len: number, seg: number, tilt = 0, yaw = 0): void {
  g.cyl(xf(x, y, z, 1, 1, 1, yaw, Math.PI + tilt), r, 0.02, len, seg, 'none');
}

/** A broken ice column: rings of noisy radius from `h0` to `h1`, centred on (x, z). */
export function iceColumn(
  g: GeoBuilder, x: number, z: number, y0: number, y1: number, r: number, seed: number, waterY: number, rows = 6, seg = 6,
): void {
  const pts = new Float32Array(rows * (seg + 1) * 3);
  const wy = new Float32Array(rows * (seg + 1)).fill(waterY);
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const waist = 0.62 + 0.9 * (t - 0.52) * (t - 0.52) * 2;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const n = fbm3(Math.cos(a) * 1.7 + seed, t * 4.2 + seed * 0.31, Math.sin(a) * 1.7 - seed, 3);
      const rr = r * waist * (0.55 + n * 0.95);
      const k = (i * (seg + 1) + (j % (seg + 1))) * 3;
      pts[k] = x + Math.cos(a) * rr;
      pts[k + 1] = y0 + (y1 - y0) * t;
      pts[k + 2] = z + Math.sin(a) * rr;
    }
  }
  g.grid(rows, seg + 1, pts, { closeCols: true, flip: true, waterYs: wy });
}

/**
 * Fallen ice and drifted snow heaped along the low kerb a hall's land stops as: bare, it ran beside the water as a straight grey
 * plank. Every lump stands wholly outside the half width.
 */
export function kerbRubble(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, from: number, to: number): void {
  if (ctx.quality === 'low') return;
  const rnd = ctx.rng(`frost:kerb:${room.key}`);
  const q = createTrackSample();
  const m = new THREE.Matrix4(); const quat = new THREE.Quaternion(); const e = new THREE.Euler();
  const sparse = ctx.quality === 'medium' ? 1.6 : 1;
  for (const side of [-1, 1] as const) {
    for (let s = from + rnd() * 3; s < to; s += (2 + rnd() * rnd() * 4) * sparse) {
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const a = 0.45 + rnd() * rnd() * 0.85;
      // sitting on the kerb's top, narrow across and long along: none of it reaches inside the half width
      const u = side * (q.halfWidth + 0.2 + a * 1.1 + rnd() * 0.15);
      const x = q.cx + q.rx * u; const z = q.cz + q.rz * u;
      const water = q.cy + side * q.halfWidth * q.bankTan;
      // (the land behind the crest runs a little higher than the crest itself)
      const y = Math.max(water, q.cy) + kerbCrest(room.branch, s, side) + 0.35 + a * (0.05 + rnd() * 0.25);
      if (clear.blockedByOthers(x, y, z, a * 1.7, room.branch, s)) continue;
      const g = sink.paint(ICE.shell[0][rnd() < 0.6 ? 0 : 1]);
      g.waterY = water;
      e.set(rnd() * 0.4 - 0.2, Math.atan2(-q.rz, q.rx) + rnd() * 0.24 - 0.12, rnd() * 0.4 - 0.2);
      boulder(g, m.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(e), new THREE.Vector3(a * 0.62, a * (0.6 + rnd() * 0.45), a * (1.2 + rnd() * 0.8))), s * 5.1 + side, 0.5);
    }
  }
}

export function buildHallDetail(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, opt: ShellOptions): void {
  const s0 = clamp(opt.s0 ?? 0, 0, room.length);
  const s1 = clamp(opt.s1 ?? room.length, s0, room.length);
  const profile: ShellProfile = { ...SHELL, ...(typeof opt.profile === 'function' ? {} : opt.profile) };
  const rnd = ctx.rng(`frost:detail:${room.key}`);
  const q = createTrackSample();
  const dense = ctx.q.quality === 'low' ? 0.55 : ctx.q.quality === 'medium' ? 0.75 : 1;
  const free = (x: number, y: number, z: number, s: number, m: number): boolean => !clear.blockedByOthers(x, y, z, m, room.branch, s);
  const W = (hw: number): number => hw + Math.max(1, profile.gap);

  // columns against the walls, alternating sides, and the icicles that hang from the shoulder of the arch
  let side: 1 | -1 = 1;
  for (let s = s0 + 9; s < s1 - 6; s += (19 + rnd() * 10) / dense) {
    side = side === 1 ? -1 : 1;
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const hw = q.halfWidth;
    const edge = side * hw * q.bankTan;
    const u = side * (W(hw) + 0.25);
    const x = q.cx + q.rx * u; const z = q.cz + q.rz * u;
    const water = q.cy + edge;
    const top = profile.floor ? water + 9 + rnd() * 9 : water + 10 + rnd() * 8;
    if (free(x, water + 2, z, s, 2.2) && free(x, top, z, s, 2.2)) {
      iceColumn(sink.paint(ICE.shell[0][rnd() < 0.5 ? 1 : 2]), x, z, water - 1.5, top, 0.95 + rnd() * 0.45, rnd() * 40, water - rnd() * 3);
    }
    // a second, shorter stump a little further along
    if (rnd() < 0.65) {
      ctx.spline.sampleAt(room.branch, Math.min(s1, s + 4 + rnd() * 3), 0, q);
      const x2 = q.cx + q.rx * side * (W(q.halfWidth) + 0.2); const z2 = q.cz + q.rz * side * (W(q.halfWidth) + 0.2);
      if (free(x2, water + 1, z2, s, 1.8)) iceColumn(sink.paint(ICE.shell[1][0]), x2, z2, water - 1.5, water + 2.5 + rnd() * 3.5, 0.9 + rnd() * 0.4, rnd() * 40, water, 4);
    }
  }
  for (let s = s0 + 5; s < s1 - 3; s += (11 + rnd() * 7) / dense) {
    for (const sd of [-1, 1] as const) {
      if (rnd() < 0.3) continue;
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const hw = q.halfWidth;
      const edge = sd * hw * q.bankTan;
      const crown = profile.crownH;
      const h = profile.floor ? edge + crown - 1.5 - rnd() * 2 : edge + profile.spring * (crown - edge) - rnd() * 4;
      const count = 2 + Math.floor(rnd() * 4);
      const g = sink.paint(ICE.shell[0][2]);
      for (let k = 0; k < count; k++) {
        const along = (k - count / 2) * (0.55 + rnd() * 0.35);
        const u = sd * (W(hw) - 0.05 - rnd() * 0.5);
        const x = q.cx + q.rx * u + q.tx * along; const z = q.cz + q.rz * u + q.tz * along;
        const len = 1.2 + rnd() * rnd() * 6.5;
        if (!free(x, q.cy + h - len, z, s, 1.6)) continue;
        g.waterY = q.cy + edge - 8;
        hangIcicle(g, x, q.cy + h + 0.35, z, 0.16 + len * 0.055, len, 4);
      }
    }
  }
  // crown clusters over the channel: short, tips above the clear height
  if (!profile.floor && profile.closure >= 0.99) {
    for (let s = s0 + 14; s < s1 - 10; s += (23 + rnd() * 14) / dense) {
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const hw = q.halfWidth;
      const uc = (rnd() - 0.5) * hw * 0.9;
      const W2 = W(hw);
      const spring = profile.spring * profile.crownH;
      const g = sink.paint(ICE.shell[1][2]);
      for (let k = 0; k < 4; k++) {
        const u = uc + (rnd() - 0.5) * 3.5;
        const f = Math.min(1, Math.abs(u) / W2);
        const h = spring + (profile.crownH - spring) * Math.pow(Math.max(0, 1 - Math.pow(f, profile.squareness)), 1 / profile.squareness);
        const room2 = h - u * q.bankTan - CLEAR_H - 0.2;
        if (room2 < 0.6) continue;
        const len = Math.min(room2 + 0.5, 0.9 + rnd() * 3);
        const along = (rnd() - 0.5) * 4;
        const x = q.cx + q.rx * u + q.tx * along; const z = q.cz + q.rz * u + q.tz * along;
        if (!free(x, q.cy + h - len, z, s, 1.5)) continue;
        g.waterY = q.cy - 14;
        hangIcicle(g, x, q.cy + h + 0.5, z, 0.22 + len * 0.1, len + 0.5, 4);
      }
    }
  }
  // snow banked along both water edges, behind the rim
  const stations = span(s0, s1, ctx.q.quality === 'low' ? 14 : 7.5);
  for (const sd of [-1, 1] as const) {
    const cols = 4;
    const pts = new Float32Array(stations.length * cols * 3);
    const wy = new Float32Array(stations.length * cols);
    stations.forEach((s, i) => {
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const hw = q.halfWidth;
      const edge = q.cy + sd * hw * q.bankTan;
      const n = fbm3(s * 0.11, sd * 3.1, room.branch * 1.7, 3);
      const section: Array<[number, number]> = [[hw + 0.12, -0.4], [hw + 0.42, 0.35 + n * 0.3], [hw + 0.85, 0.65 + n * 1.5], [W(hw) + 0.5, 0.35 + n * 2.3]];
      section.forEach(([uu, h], c) => {
        const k = (i * cols + c) * 3;
        pts[k] = q.cx + q.rx * uu * sd; pts[k + 1] = edge + h; pts[k + 2] = q.cz + q.rz * uu * sd;
        wy[i * cols + c] = edge;
      });
    });
    const b = sink.paint(ICE.shell[0][0]);
    // columns run outward from the water, rows along the route: the bank faces up whatever the side
    b.grid(stations.length, cols, pts, {
      flip: sd > 0, waterYs: wy,
      skipQuad: (row) => !free(pts[(row * cols + 3) * 3]!, pts[(row * cols + 3) * 3 + 1]!, pts[(row * cols + 3) * 3 + 2]!, stations[row]!, 1.2)
        || !free(pts[((row + 1) * cols + 1) * 3]!, pts[((row + 1) * cols + 1) * 3 + 1]!, pts[((row + 1) * cols + 1) * 3 + 2]!, stations[row + 1]!, 1.2),
    });
  }
}
