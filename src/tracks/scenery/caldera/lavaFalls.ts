/**
 * CALDERA ABYSS: lava falls beside the channel. Two shapes, both fed from a notch the eye can find, both with a body that has
 * thickness and ragged edges, a glowing splash pool among blocks at the foot, a light and a steam plume where the lava meets the
 * water:
 *
 *   pour     down a wall of the terrain: the lava leaves a notch between two stacks at the crest and runs down the face itself,
 *            across every ledge and over every step (never standing off the rock like a flame), framed by dark blocks of its own
 *            levees, into a pool at the water's edge (the gauntlet, the trickles of the open stretches). With `rim` it leaves
 *            the very top of a tall wall, in levees of the wall's own rock, and ends in a fan of fallen blocks (the whirlpool).
 *   massif   where the banks are low and open (the finale): its own cliff of jointed basalt rising out of the shallows, the lava
 *            welling up behind a notch in its crown and falling down its face in two steps.
 *
 * Nothing here flashes: the glow swells on the registry.
 */
import type { BuildContext } from '../kit/types';
import { boulder, cluster, column, talus } from './art/geo';
import type { LavaRow, LavaSet } from './art/lava';
import { rock } from './art/materials';
import { blocksRoute } from './clear';
import { PAL, scaled, site } from './common';
import { SWELLS, swellPulse } from './flash';
import type { SpriteSeed } from './fxKit';

export interface FallSpec {
  /** Main-loop distance of the cross-section the fall descends along, and the bank it is on (+1 right). */
  s: number;
  side: -1 | 1;
  /** Pour: the fall starts where the ground first stands this far over the local water. Massif: the height of its notch (m). */
  crest: number;
  /** Pour: how far from the channel edge the search for the crest runs (m). Massif: how far past the edge it stands (m). */
  reach: number;
  /** Half width at the foot (m); the fall is narrower at the crest. */
  width: number;
  /** Flicker-free phase of the light of this fall. */
  phase: number;
  /** 'pour' (default) down a wall of the terrain, 'massif' its own cliff in the shallows. */
  shape?: 'pour' | 'massif';
  /** Pour: start at the rim of the wall (where its face stops climbing) when that is higher than `crest`. */
  rim?: boolean;
}

export interface FallInfo {
  s: number;
  side: -1 | 1;
  shape: 'pour' | 'massif';
  /** Heights over the local water: the crest of the fall and its foot. */
  top: number;
  foot: number;
  length: number;
  /** Lateral distance (m) of the crest and the foot from the centreline. */
  uTop: number;
  uFoot: number;
  /** World position of the foot pool. */
  x: number;
  y: number;
  z: number;
  /** World position of the lip: where the lava leaves the rock. */
  lip: { x: number; y: number; z: number };
}

interface Pt { u: number; y: number }

/** The cross-section a fall descends: outward unit (rx, rz) away from the channel, along (tx, tz). */
interface Section { cx: number; cy: number; cz: number; rx: number; rz: number; tx: number; tz: number; hw: number; edgeY: number; yaw: number }

function sectionOf(ctx: BuildContext, s: number, side: -1 | 1): Section {
  const f = { ...site(ctx, s, 0, 0) };
  const l = Math.hypot(f.tx, f.tz) || 1;
  return {
    cx: f.cx, cy: f.cy, cz: f.cz, rx: f.rx * side, rz: f.rz * side, tx: f.tx / l, tz: f.tz / l, hw: f.halfWidth,
    edgeY: site(ctx, s, side * f.halfWidth, 0).y, yaw: Math.atan2(f.rx, f.rz),
  };
}

const at = (F: Section, d: number, along = 0): [number, number] => [F.cx + F.rx * d + F.tx * along, F.cz + F.rz * d + F.tz * along];

/** The lava body along `path` (distance out, absolute height): the main sheet and a brighter core standing a little proud. */
function body(ctx: BuildContext, set: LavaSet, F: Section, spec: FallSpec, path: readonly Pt[], widthAt: (t: number) => number): number {
  const rows: LavaRow[] = [];
  const core: LavaRow[] = [];
  let along = spec.phase * 17;
  let length = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    const t = i / (path.length - 1);
    if (i > 0) { const q = path[i - 1]!; const step = Math.hypot(p.u - q.u, p.y - q.y); along += step; length += step; }
    const w = widthAt(t) * (1 + 0.18 * Math.sin(t * 17 + spec.phase * 3) + 0.12 * Math.sin(t * 37 + spec.phase));
    const sway = Math.sin(t * 9 + spec.phase * 2) * spec.width * 0.2;
    const [x, z] = at(F, p.u, sway);
    rows.push({ x, y: p.y, z, sx: F.tx * w, sy: 0, sz: F.tz * w, along, heat: 0.34 + 0.24 * t });
    const [x2, z2] = at(F, p.u - 0.32, sway * 1.4 + Math.sin(t * 6 + spec.phase) * spec.width * 0.18);
    core.push({ x: x2, y: p.y + 0.12, z: z2, sx: F.tx * w * 0.4, sy: 0, sz: F.tz * w * 0.4, along: along * 1.07 + 5, heat: 0.6 + 0.22 * t });
  }
  const lean = ctx.quality === 'low' || ctx.quality === 'medium';
  set.of('fall').ribbon(rows, ctx.quality === 'low' ? 4 : lean ? 5 : 6, 1, 0.3);
  set.of('fall').ribbon(core, lean ? 3 : 4, 2, 0.25);
  return length;
}

/** The splash pool at the foot, the blocks round it, the light and the steam. */
function splash(ctx: BuildContext, set: LavaSet, F: Section, spec: FallSpec, u: number, y: number, steam: SpriteSeed[], rnd: () => number, squash: number): { x: number; y: number; z: number } {
  const [px, pz] = at(F, u);
  set.of('pool').pool(px, y + 0.3, pz, spec.width * 1.3, 0.68, spec.phase * 2.7, squash, F.yaw);
  for (const sg of [-1, 1] as const) {
    const [x, z] = at(F, u + 1.3, sg * (spec.width * 1.25 + 1.2));
    talus(rock(ctx, 'basalt', x, z, y), x, y, z, 2.4, 5, 1.15, rnd);
  }
  ctx.lights.add({
    x: px - F.rx * 2.5, y: y + 6, z: pz - F.rz * 2.5, color: PAL.magma, intensity: 950, distance: 56, volumetric: 0.45,
    pulse: swellPulse(SWELLS.lavaFall, spec.phase),
  });
  // (a low, thick plume of puffs evenly spread in their lives, each overlapping the next: sent high and at random they hung in the
  // air as a string of separate cotton balls)
  const puffs = scaled(11, ctx.q.density, 4);
  for (let i = 0; i < puffs; i++) {
    steam.push({
      x: px + (rnd() - 0.5) * spec.width * 1.5, y: y + 0.6, z: pz + (rnd() - 0.5) * spec.width * 1.5,
      vx: 0.8 + rnd() * 0.5, vy: 1.9 + rnd() * 1.3, vz: 0.35 + rnd() * 0.3, size: 3.4 + rnd() * 3.2, life: 3.4 + rnd() * 1.6, phase: (i + rnd() * 0.6) / puffs, seed: rnd(),
    });
  }
  return { x: px, y, z: pz };
}

/** The notch at the lip: a stack either side of the stream and blocks heaped behind it, so the lava comes out of the rock. */
function notch(ctx: BuildContext, F: Section, spec: FallSpec, uTop: number, lipY: number, rnd: () => number): void {
  for (const sg of [-1, 1] as const) {
    const [x, z] = at(F, uTop + 1.1, sg * (spec.width * 0.75 + 1.9));
    // (at the rim of a tall wall the stacks are rooted just under it: carried down to the water they stood through the face
    // below as two chimneys of blocks)
    const bottom = spec.rim ? lipY - 9 : Math.min(F.edgeY, ctx.ground.heightAt(x, z)) - 4;
    cluster(rock(ctx, 'basalt', x, z, F.edgeY), x, bottom, z, 2.2, lipY + 3.4 + rnd() * 2.6 - bottom, rnd, { col: 0.85, taper: 0.75, skip: (px, pz) => blocksRoute(ctx, px, null, pz, 1) });
    // a dark lip stone leaning in over the stream from each side
    const [lx, lz] = at(F, uTop + 0.2, sg * (spec.width * 0.62 + 0.6));
    boulder(rock(ctx, 'obsidian', lx, lz, F.edgeY), lx, lipY + 0.2, lz, 1.25, 0.8, 1.15, Math.floor(rnd() * 4), rnd() * 6);
  }
  const [x, z] = at(F, uTop + 3.4);
  talus(rock(ctx, 'basalt', x, z, F.edgeY), x, lipY - 1.2, z, spec.width * 0.8, 6, 1.7, rnd);
}

/**
 * The levees: a continuous crust of dark, broken rock banked up either side of the stream from the notch to the water, standing
 * proud of the face, so the eye follows the lava down the wall it runs on.
 */
function levees(ctx: BuildContext, F: Section, spec: FallSpec, path: readonly Pt[], rnd: () => number): void {
  const step = ctx.quality === 'low' || ctx.quality === 'medium' ? 3 : 1;
  const idx: number[] = [];
  for (let i = 1; i < path.length; i += step) idx.push(i);
  if (idx[idx.length - 1] !== path.length - 1) idx.push(path.length - 1);
  for (const sg of [-1, 1] as const) {
    const cols = 4;
    const pts = new Float32Array(idx.length * cols * 3);
    idx.forEach((i, r) => {
      const p = path[i]!;
      const t = i / (path.length - 1);
      const w = spec.width * (0.5 + 0.42 * t);
      const lump = rnd();
      // across the bank: buried in the wall, its broken shoulder, its crest, the lip over the stream's edge
      const slim = spec.rim ? 0.55 : 1;
      const profile: ReadonlyArray<readonly [out: number, along: number]> = [
        [0.9, w + (2.0 + lump * 0.9) * slim], [(-0.25 - lump * 0.45) * slim, w + (1.25 + rnd() * 0.5) * slim], [(-0.62 - rnd() * 0.5) * slim, w + 0.45 + rnd() * 0.35], [0.1, w * 0.78],
      ];
      profile.forEach(([out, along], c) => {
        const [x, z] = at(F, p.u + out, sg * along);
        const o = (r * cols + c) * 3;
        pts[o] = x; pts[o + 1] = p.y + (c === 1 || c === 2 ? (rnd() - 0.5) * 0.45 : 0); pts[o + 2] = z;
      });
    });
    const [x, z] = at(F, path[0]!.u);
    const g = rock(ctx, spec.rim ? 'basalt' : 'obsidian', x, z, F.edgeY, false);
    // front = across x down: toward the channel on the face, upward on a ledge
    g.grid(idx.length, cols, pts, { flip: (F.rx * F.tz - F.rz * F.tx) * sg < 0 });
  }
}

/** The blocks that have come down with the lava: heaped against the face either side of its foot, thinning as they climb. */
function fan(ctx: BuildContext, F: Section, spec: FallSpec, faceU: (y: number, w: number) => number, rnd: () => number): void {
  const lean = ctx.quality === 'low' || ctx.quality === 'medium';
  for (const sg of [-1, 1] as const) {
    for (let row = 0; row < (lean ? 3 : 5); row++) {
      const y = F.edgeY + row * (lean ? 2.4 : 1.55);
      const n = row < 2 && ctx.quality !== 'low' ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const along = sg * (spec.width * 0.7 + 1.2 + k * 2.5 + (lean ? 2 - row : 4 - row) * 0.35 + rnd() * 1.3);
        const r = (lean ? 1.9 : 1.55) - row * 0.16 + rnd() * 0.6;
        const [x, z] = at(F, Math.max(F.hw + r * 0.2, faceU(y + 0.4, spec.width * 0.5) - r * 0.75), along);
        if (blocksRoute(ctx, x, y + 1, z, r * 0.3)) continue;
        boulder(rock(ctx, row < 2 && k === 0 ? 'obsidian' : 'basalt', x, z, F.edgeY, false), x, y + rnd() * 0.5, z, r * 1.15, r * (0.7 + rnd() * 0.5), r, Math.floor(rnd() * 4), rnd() * 6, (rnd() - 0.5) * 0.6);
      }
    }
  }
}

/** A fall down a wall of the terrain, hugging the face. Null when the ground beside the course never rises that high. */
function pour(ctx: BuildContext, set: LavaSet, spec: FallSpec, steam: SpriteSeed[], rnd: () => number): FallInfo | null {
  const F = sectionOf(ctx, spec.s, spec.side);
  const hw = F.hw;
  const heightAt = (d: number, along = 0): number => { const [x, z] = at(F, d, along); return ctx.ground.heightAt(x, z); };
  let crest = spec.crest;
  if (spec.rim) {
    // the rim: the first height at which the face stops climbing (no ledge is as wide as the run looked across)
    for (let d = hw + 1.5; d <= hw + spec.reach; d += 1) {
      const h = heightAt(d) - F.cy;
      if (h > crest && heightAt(d + 7) - F.cy - h < 2) { crest = h - 0.6; break; }
    }
  }
  let uTop = -1;
  for (let d = hw + 0.5; d <= hw + spec.reach; d += d < hw + 10 ? 0.5 : 1.5) {
    if (heightAt(d) - F.cy >= crest) { uTop = d; break; }
  }
  if (uTop < 0) return null;
  const lipY = heightAt(uTop) + 0.55;
  const footY = F.edgeY + 0.15;
  /** The first distance out where the wall (anywhere across the stream) stands as high as y: the face the lava runs down there. */
  const faceU = (y: number, w: number): number => {
    for (let d = hw - 0.3; d <= uTop; d += 0.35) {
      if (Math.max(heightAt(d), heightAt(d, w * 0.7), heightAt(d, -w * 0.7)) >= y) return d;
    }
    return uTop;
  };
  const path: Pt[] = [{ u: uTop + 0.9, y: lipY + 0.1 }, { u: uTop, y: lipY }];
  const cut = (ctx.quality === 'low' ? 1.42 : ctx.quality === 'medium' ? 1.2 : ctx.quality === 'high' ? 0.98 : 0.9) * (spec.rim ? 1.4 : 1);
  const n = Math.max(16, Math.ceil((lipY - footY) / cut));
  let u = uTop;
  for (let i = 1; i <= n; i++) {
    const y = lipY - ((lipY - footY) * i) / n;
    // on the rock, a hand proud of it; never back up the wall
    u = Math.min(u, faceU(y - 0.2, spec.width * (0.5 + (0.5 * i) / n)) - 0.4);
    path.push({ u: Math.max(hw - 0.2, u), y });
  }
  const uFoot = path[path.length - 1]!.u;
  const length = body(ctx, set, F, spec, path, (t) => spec.width * (0.5 + 0.42 * t));

  notch(ctx, F, spec, uTop, lipY, rnd);
  levees(ctx, F, spec, path, rnd);
  if (spec.rim) fan(ctx, F, spec, faceU, rnd);
  const pool = splash(ctx, set, F, spec, uFoot - 0.4, F.edgeY, steam, rnd, 0.42);
  const [lx, lz] = at(F, uTop);
  return { s: spec.s, side: spec.side, shape: 'pour', top: lipY - F.cy, foot: pool.y - F.cy, length, uTop, uFoot, ...pool, lip: { x: lx, y: lipY, z: lz } };
}

/** The finale's falls: a cliff of jointed basalt of its own in the shallows, the lava pouring from a notch in its crown. */
function massif(ctx: BuildContext, set: LavaSet, spec: FallSpec, steam: SpriteSeed[], rnd: () => number): FallInfo {
  const F = sectionOf(ctx, spec.s, spec.side);
  const D = F.hw + spec.reach;
  const water = F.edgeY;
  const lipY = water + spec.crest;
  const half = 15 + rnd() * 4;
  const notchHalf = spec.width * 0.7 + 0.9;
  const bottomAt = (x: number, z: number): number => Math.min(ctx.ground.heightAt(x, z), water - 3) - 2;
  const coarse = ctx.quality === 'low' ? 1.8 : ctx.quality === 'medium' ? 1.5 : 1;
  // three ranks of columns: the front one stepped down to a ledge, the middle one the crown with the notch cut in it
  for (const [rank, depth, radius, level] of [[0, -3.4, 1.35, 0.74], [1, -0.2, 1.6, 1.0], [2, 3.6, 1.9, 0.86]] as const) {
    const r = radius * coarse;
    for (let a = -half; a <= half; a += r * 1.62) {
      const t = Math.abs(a) / half;
      const inNotch = Math.abs(a) < notchHalf;
      const [x, z] = at(F, D + depth + (rnd() - 0.5) * 0.9 + t * t * 2.4, a + (rnd() - 0.5) * 0.5);
      if (blocksRoute(ctx, x, null, z, 1.5)) continue;
      let h: number;
      if (inNotch) h = rank === 0 ? spec.crest * (0.2 + rnd() * 0.08) : rank === 1 ? spec.crest - 0.5 : spec.crest - 0.9;
      // the shoulders of the notch stand above the stream
      else if (rank > 0 && Math.abs(a) < notchHalf + 3.4) h = spec.crest + 2.2 + rnd() * 3.4;
      else h = spec.crest * level * (1.12 - 0.62 * t * t) * (0.86 + rnd() * 0.28);
      const base = bottomAt(x, z);
      column(rock(ctx, 'basalt', x, z, water, rank === 1 && ctx.q.castShadow), x, base, z, r * (0.9 + rnd() * 0.24), water + h - base, inNotch ? 0 : Math.floor(rnd() * 4), rnd() * 1.05, (rnd() - 0.5) * 0.025, (rnd() - 0.5) * 0.025);
    }
  }
  // the mass behind it, lower shoulders either side and the fallen blocks at their feet
  {
    const [x, z] = at(F, D + 10, (rnd() - 0.5) * 6);
    const base = bottomAt(x, z);
    cluster(rock(ctx, 'basalt', x, z, water, false), x, base, z, 8.5, water + spec.crest * 0.78 - base, rnd, { col: 2.3, taper: 0.4, jitter: 0.35 });
    for (const sg of [-1, 1] as const) {
      const [bx, bz] = at(F, D - 1 + rnd() * 3, sg * (half + 2 + rnd() * 3));
      if (blocksRoute(ctx, bx, null, bz, 4)) continue;
      const low = bottomAt(bx, bz);
      cluster(rock(ctx, 'basalt', bx, bz, water, false), bx, low, bz, 3.6, water + spec.crest * (0.22 + rnd() * 0.2) - low, rnd, { col: 1.3, taper: 0.4, jitter: 0.4 });
      talus(rock(ctx, 'basalt', bx, bz, water, false), bx - F.rx * 3, water - 1.2, bz - F.rz * 3, 4.5, 5, 1.6, rnd);
    }
  }
  // the stream: welling up behind the notch, over the lip, down the face in two steps into the water
  const front = D - 2.4;
  const ledge = spec.crest * (0.24 + rnd() * 0.05);
  const path: Pt[] = [{ u: D + 4.5, y: lipY + 0.25 }, { u: D + 1.5, y: lipY + 0.2 }, { u: front + 0.5, y: lipY + 0.05 }];
  const n = 20;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    path.push({ u: front - 0.55 - 1.5 * Math.sqrt(t), y: lipY - (lipY - water - ledge) * t });
  }
  // across the front ledge and down the last step
  path.push({ u: D - 5.9, y: water + ledge - 0.5 }, { u: D - 6.4, y: water + ledge * 0.55 }, { u: D - 6.9, y: water + 0.2 });
  const length = body(ctx, set, F, spec, path, (t) => spec.width * (0.56 + 0.36 * t));
  const [wx, wz] = at(F, D + 4.2);
  set.of('pool').pool(wx, lipY + 0.35, wz, notchHalf * 1.15, 0.78, spec.phase * 3.1, 1, F.yaw, 14, 3);
  for (const sg of [-1, 1] as const) {
    const [x, z] = at(F, front - 0.6, sg * (notchHalf + 0.2));
    boulder(rock(ctx, 'obsidian', x, z, water), x, lipY - 0.2, z, 1.4, 1.0, 1.3, Math.floor(rnd() * 4), rnd() * 6);
  }
  const pool = splash(ctx, set, F, spec, D - 8, water, steam, rnd, 0.7);
  const [lx, lz] = at(F, front + 0.5);
  return { s: spec.s, side: spec.side, shape: 'massif', top: lipY - F.cy, foot: pool.y - F.cy, length, uTop: front + 0.5, uFoot: D - 6.9, ...pool, lip: { x: lx, y: lipY, z: lz } };
}

/** Build one fall into `set`; its steam seeds are appended to `steam`. Null when a pour finds no wall high enough. */
export function lavaFall(ctx: BuildContext, set: LavaSet, spec: FallSpec, steam: SpriteSeed[], rnd: () => number): FallInfo | null {
  return spec.shape === 'massif' ? massif(ctx, set, spec, steam, rnd) : pour(ctx, set, spec, steam, rnd);
}
