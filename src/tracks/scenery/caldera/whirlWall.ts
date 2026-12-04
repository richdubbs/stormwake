/**
 * CALDERA ABYSS, the long outer wall of the whirlpool: a kilometre of the terrain's own cliff on the right, broken up by what a
 * volcano's wall carries, so no hundred metres of the slingshot looks like the last:
 *
 *   buttress   a stepped bundle of great basalt columns standing proud of the face, from the water to the crest
 *   pour       lava from a notch in the crest running down the face into a splash pool (./lavaFalls.ts)
 *   spout      a thin round jet of lava out of a crack half way up, into a boil on the water
 *   vent       a shelf of sulfur-crusted blocks round a smoking mouth, with a glowing joint climbing to it
 *
 * Nothing stands more than a hand into the channel at water level; nothing flashes.
 */
import type { BuildContext } from '../kit/types';
import { boulder, jointed, talus } from './art/geo';
import type { LavaRow, LavaSet, StrandRow } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute, inMouth } from './clear';
import { PAL, scaled, site } from './common';
import { SWELLS, swellPulse } from './flash';
import { buildSprites, calderaFx, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from './fxKit';
import { wallAt } from './geyserBay';
import { lavaFall } from './lavaFalls';

type Kind = 'buttress' | 'pour' | 'spout' | 'vent';

/** What stands where along the wall (main-loop distance, m). The booster's fires stand at its two ends. */
export const WHIRL_WALL: ReadonlyArray<readonly [s: number, kind: Kind, size: number]> = [
  [2682, 'buttress', 1], [2826, 'vent', 1], [2906, 'pour', 3.6], [3004, 'buttress', 1.15], [3082, 'spout', 1.15], [3166, 'buttress', 0.9],
  [3224, 'vent', 1], [3304, 'pour', 4.3], [3398, 'buttress', 1.2], [3476, 'spout', 1.35], [3562, 'buttress', 1], [3646, 'pour', 3.3], [3712, 'vent', 1],
];

const STEAM = { base: [1.75, 0.88, 0.48] as [number, number, number], top: [0.66, 0.6, 0.58] as [number, number, number], alpha: 0.23 };

function buttress(ctx: BuildContext, s: number, size: number, rnd: () => number, set: LavaSet): void {
  const f = { ...site(ctx, s, 0, 0) };
  const e = { ...site(ctx, s, f.halfWidth, 0) };
  const tl = Math.hypot(f.tx, f.tz) || 1;
  const tx = f.tx / tl;
  const tz = f.tz / tl;
  const fat = ctx.quality === 'low' ? 1.35 : ctx.quality === 'medium' ? 1.2 : 1;
  // [lowest and highest crown, least distance of its axis outside the edge (less its radius), columns, radius, rock]
  // squat fat shafts in three steps: tall thin ones read from the slingshot as a rack of dark slats leaned on the cliff
  const tiers: ReadonlyArray<readonly [h0: number, h1: number, out: number, n: number, r: number, look: 'basalt' | 'ash']> = [
    [4, 13, -0.6, 7, 1.25, 'basalt'], [12, 24, -0.2, 5, 2.0, 'ash'], [23, 38, 1.2, 4, 2.5, 'ash'],
  ];
  for (const [h0, h1, out, n, radius, look] of tiers) {
    const r = radius * fat * (0.85 + 0.15 * size);
    const count = Math.max(3, Math.round(n / fat));
    for (let k = 0; k < count; k++) {
      const mid = (count - 1) / 2;
      const off = Math.abs(k - mid) / (mid || 1);
      const along = (k - mid) * r * 1.68 + (rnd() - 0.5) * 0.8;
      const h = (h0 + (h1 - h0) * (0.25 + rnd() * 0.75) * (1 - 0.45 * off)) * (0.85 + 0.15 * size);
      // most of each shaft stands clear of the cliff half way up it: sunk to its middle in the rock it showed as a flat slat
      const face = Math.min(wallAt(ctx, s + along, 1, h * 0.55), f.halfWidth + 9);
      const u = Math.max(f.halfWidth + r + out, face - r * 0.5) + off * off * 0.7 + rnd() * 0.4;
      const x = f.cx + f.rx * u + tx * along;
      const z = f.cz + f.rz * u + tz * along;
      if (blocksRoute(ctx, x, e.y + 1, z, r + 0.5)) continue;
      jointed(rock(ctx, look, x, z, e.y, h0 > 10 && ctx.q.castShadow), x, e.y - 3, z, r * (0.92 + rnd() * 0.24), h + 3, Math.floor(rnd() * 4), rnd() * 1.05, h0 > 10 ? 2 : 1);
      // a fallen block lodged on some of the low crowns: that step reads by its lit tops, not by its edges
      if (h0 < 10 && k % 2 === 0 && ctx.quality !== 'low') boulder(rock(ctx, 'ash', x, z, e.y, false), x - f.rx * r * 0.2, e.y + h + 0.25, z - f.rz * r * 0.2, r * 0.8, r * 0.42, r * 0.8, k, rnd() * 6);
    }
  }
  const [x, z] = [e.x + f.rx * 0.9, e.z + f.rz * 0.9];
  if (!blocksRoute(ctx, x, e.y, z, 3)) talus(rock(ctx, 'basalt', x, z, e.y, false), x, e.y - 0.9, z, 2.1, 6, 1.15, rnd);
  // a glowing joint at each flank, where it parts from the wall, and a warm light under its face: the shafts stand out of the cliff
  for (const sg of [-1, 1] as const) {
    const reach = 7.4 * size + rnd() * 1.4;
    const climb = 7 + rnd() * 9;
    const rows: LavaRow[] = [];
    let along = rnd() * 30;
    for (let i = 0; i <= 8; i++) {
      const k = i / 8;
      const off = sg * (reach - k * 1.6) + (rnd() - 0.5) * 0.8;
      const y = 0.2 + climb * k;
      const u = Math.max(f.halfWidth - 0.4, wallAt(ctx, s + off, 1, y) - 0.45);
      const w = 0.46 * (1 - k * 0.7);
      along += climb / 8;
      rows.push({ x: f.cx + f.rx * u + tx * off, y: e.y + y, z: f.cz + f.rz * u + tz * off, sx: tx * w, sy: 0, sz: tz * w, along, heat: 0.94 - k * 0.3 });
    }
    if (!blocksRoute(ctx, rows[0]!.x, e.y + 1, rows[0]!.z, 1)) set.of('crack').ribbon(rows, 3, 2);
  }
  const lu = f.halfWidth - 4.5;
  ctx.lights.add({ x: f.cx + f.rx * lu - tx * 8, y: e.y + 7, z: f.cz + f.rz * lu - tz * 8, color: PAL.magmaHot, intensity: 1150, distance: 58 });
}

function vent(ctx: BuildContext, s: number, rnd: () => number, set: LavaSet, steam: SpriteSeed[]): void {
  const f = { ...site(ctx, s, 0, 0) };
  const e = { ...site(ctx, s, f.halfWidth, 0) };
  const tl = Math.hypot(f.tx, f.tz) || 1;
  const tx = f.tx / tl;
  const tz = f.tz / tl;
  const H = 7.5 + rnd() * 3;
  const at = (u: number, along: number): [number, number] => [f.cx + f.rx * u + tx * along, f.cz + f.rz * u + tz * along];
  const face = Math.max(f.halfWidth + 0.2, wallAt(ctx, s, 1, H));
  const [x, z] = at(face, 0);
  if (blocksRoute(ctx, x, e.y + H, z, 2)) return;
  const g = rock(ctx, 'basalt', x, z, e.y, false);
  // a mouth in the face: a broken sill, two cheeks and a hanging brow of rock, a deep glow between them
  for (let k = 0; k < 6; k++) {
    const [bx, bz] = at(face + 0.1 + rnd() * 0.5, (k - 2.5) * 1.35);
    boulder(g, bx, e.y + H - 1.1 - rnd() * 0.7, bz, 1.5 + rnd() * 0.7, 0.9 + rnd() * 0.5, 1.5 + rnd() * 0.6, k, rnd() * 6);
  }
  for (const sg of [-1, 1] as const) {
    const [bx, bz] = at(face + 0.2, sg * 2.5);
    boulder(g, bx, e.y + H + 1.3, bz, 1.4, 2.4 + rnd(), 1.4, sg > 0 ? 2 : 0, rnd() * 6, sg * 0.35);
  }
  const [hx, hz] = at(face + 0.15, 0);
  boulder(g, hx, e.y + H + 3.5, hz, 2.5, 1.1, 2.6, 3, rnd() * 6, 0.18);
  const mouthYaw = Math.atan2(f.rx, f.rz);
  const [mx, mz] = at(face - 0.15, 0);
  ctx.kit.emissive(PAL.magma, 2.6, mx, mz).sphereAt(mx, e.y + H + 0.35, mz, 1.05, 0.62, 1.05, 8, 5);
  const lip = rock(ctx, 'sulfur', mx, mz, e.y, false);
  for (let k = 0; k < 6; k++) {
    const [bx, bz] = at(face - 0.75 + rnd() * 0.35, (k - 2.5) * 0.62);
    boulder(lip, bx, e.y + H - 0.12 - rnd() * 0.2, bz, 0.42 + rnd() * 0.2, 0.24 + rnd() * 0.16, 0.42, k, mouthYaw + rnd());
  }
  ctx.lights.add({ x: x - f.rx * 2.6, y: e.y + H + 1.2, z: z - f.rz * 2.6, color: PAL.magma, intensity: 330, distance: 28 });
  // a glowing joint climbing the face to it from the water
  const rows: LavaRow[] = [];
  let off = 0;
  let along = rnd() * 30;
  for (let i = 0; i <= 8; i++) {
    const k = i / 8;
    off += (rnd() - 0.5) * 1.1;
    const y = 0.25 + (H - 1) * k;
    const u = Math.max(f.halfWidth - 0.35, wallAt(ctx, s + off, 1, y) - 0.45);
    const [px, pz] = at(u, off);
    const w = 0.42 * (1 - k * 0.55);
    along += H / 8;
    rows.push({ x: px, y: e.y + y, z: pz, sx: tx * w, sy: 0, sz: tz * w, along, heat: 0.92 - k * 0.2 });
  }
  set.of('crack').ribbon(rows, 3, 2);
  for (let i = 0; i < scaled(9, ctx.q.density, 4); i++) {
    steam.push({ x: x - f.rx * 0.7, y: e.y + H + 0.4, z: z - f.rz * 0.7, vx: 0.9 + rnd() * 0.9, vy: 2.6 + rnd() * 2.2, vz: 0.5 + rnd() * 0.5, size: 1.5 + rnd() * 2.4, life: 3.4 + rnd() * 2.2, phase: (i + rnd()) / 9, seed: rnd() });
  }
}

function spout(ctx: BuildContext, s: number, size: number, rnd: () => number, set: LavaSet, steam: SpriteSeed[], phase: number): void {
  const f = { ...site(ctx, s, 0, 0) };
  const e = { ...site(ctx, s, f.halfWidth, 0) };
  const tl = Math.hypot(f.tx, f.tz) || 1;
  const tx = f.tx / tl;
  const tz = f.tz / tl;
  const H = 9.5 + 3 * size;
  const at = (u: number, along = 0): [number, number] => [f.cx + f.rx * u + tx * along, f.cz + f.rz * u + tz * along];
  const face = Math.max(f.halfWidth + 0.1, wallAt(ctx, s, 1, H));
  const [x, z] = at(face);
  if (blocksRoute(ctx, x, e.y + H, z, 2)) return;
  // out of the crack, over its lip and down clear of the face into the water
  const out = Math.max(f.halfWidth - 2.0, face - 2.4);
  const path: Array<[u: number, y: number, r: number, heat: number]> = [[face + 0.8, H + 0.5, 0.22, 0.95], [face - 0.2, H + 0.25, 0.42, 0.88]];
  const fall = ctx.quality === 'low' ? 7 : ctx.quality === 'medium' ? 9 : 13;
  for (let i = 1; i <= fall; i++) {
    const t = i / fall;
    const y = H * (1 - t * t) - 0.8 * t;
    const u = Math.min(face - 0.4 - (face - 0.4 - out) * Math.sqrt(t), wallAt(ctx, s, 1, Math.max(0.3, y)) - 0.45);
    path.push([u, y, (0.4 + 0.26 * t) * (0.8 + 0.2 * size), 0.82 - 0.2 * t]);
  }
  let along = phase * 11;
  let prev: [number, number, number] | null = null;
  const rows: StrandRow[] = path.map(([u, y, r, heat]) => {
    const [px, pz] = at(u);
    const p: [number, number, number] = [px, e.y + y, pz];
    if (prev) along += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    prev = p;
    return { x: p[0], y: p[1], z: p[2], r, along, heat };
  });
  set.of('strand').strand(rows, ctx.quality === 'low' || ctx.quality === 'medium' ? 5 : 6, [tx, 0, tz], phase);
  const end = rows[rows.length - 1]!;
  set.of('strand').boil(end.x, e.y, end.z, 1.6 * size, 0.6 * size, 0.74, phase * 3, 10, 3);
  // the broken lips of the crack it leaves
  const lip = rock(ctx, 'obsidian', x, z, e.y, false);
  for (const sg of [-1, 1] as const) {
    const [bx, bz] = at(face, sg * 0.95);
    boulder(lip, bx, e.y + H + 0.3, bz, 0.85, 1.25, 0.85, sg > 0 ? 1 : 3, rnd() * 6, sg * 0.3);
  }
  boulder(lip, x, e.y + H + 1.35, z, 1.5, 0.65, 1.7, 2, rnd() * 6);
  const [lx, lz] = at(f.halfWidth - 5);
  ctx.lights.add({ x: lx, y: e.y + 5, z: lz, color: PAL.magma, intensity: 560, distance: 40, volumetric: 0.35, pulse: swellPulse(SWELLS.lavaFall, phase) });
  for (let i = 0; i < scaled(6, ctx.q.density, 3); i++) {
    steam.push({ x: end.x + (rnd() - 0.5) * 1.6, y: e.y + 0.5, z: end.z + (rnd() - 0.5) * 1.6, vx: 1 + rnd() * 0.8, vy: 3 + rnd() * 2.6, vz: 0.5 + rnd() * 0.4, size: 1.6 + rnd() * 2.2, life: 3.2 + rnd() * 2, phase: rnd(), seed: rnd() });
  }
}

/** Build the dressing of the whirlpool's outer wall into `set`; `boosters` keeps it clear of the booster's fires. */
export function buildWhirlWall(ctx: BuildContext, set: LavaSet, boosters: ReadonlyArray<{ s0: number; s1: number }>): number {
  const rnd = ctx.rng('whirl:wall');
  const steam: SpriteSeed[] = [];
  let n = 0;
  WHIRL_WALL.forEach(([s, kind, size], i) => {
    if (inMouth(s, 1, 16) || boosters.some((b) => Math.abs(s - b.s0) < 20 || Math.abs(s - b.s1) < 20)) return;
    if (kind === 'buttress') buttress(ctx, s, size, rnd, set);
    else if (kind === 'vent') vent(ctx, s, rnd, set, steam);
    else if (kind === 'spout') spout(ctx, s, size, rnd, set, steam, i * 1.3);
    else if (!lavaFall(ctx, set, { s, side: 1, crest: 17 + size * 2, reach: 40, width: size, phase: i * 1.7, rim: true }, steam, rnd)) return;
    n++;
  });
  if (steam.length > 0) {
    const fx = calderaFx(ctx);
    const geo = buildSprites(steam, 8);
    ownedPart(ctx, [spriteMesh(ctx, 'caldera:fallSteam', geo, shared(fx, 'steam:whirlWall', () => createSteamMaterial(fx, STEAM, 'caldera:fallSteam')), { renderOrder: 7, cullDist: 700 })], [geo]);
  }
  return n;
}
