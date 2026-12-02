/**
 * CALDERA ABYSS: lava falls draped on a slope beside the channel. A fall runs from where the ground beside the course first reaches
 * `crest` metres over the local water, straight down the slope (the steepest line in the cross-section, so the ribbon never crosses
 * the channel) to the bank. Its foot is a glowing pool with a light and a steam plume (lava meeting the sea). The surface is
 * the shared 'fall' lava material (world-space noise scrolling down); nothing here flashes: the glow swells on the registry.
 */
import type { BuildContext } from '../kit/types';
import { drapeRibbon, type PathPoint } from './drape';
import { PAL, scaled, site } from './common';
import { SWELLS, swellPulse } from './flash';
import { createLavaMaterial, shared, type CalderaFx, type SpriteSeed } from './fxKit';

export interface FallSpec {
  /** Main-loop distance of the cross-section the fall descends along, and the bank it is on (+1 right). */
  s: number;
  side: -1 | 1;
  /** The fall starts where the ground first stands this far over the local water (m). */
  crest: number;
  /** How far from the channel edge the search runs (m). */
  reach: number;
  /** Half width at the foot (m); the fall is 0.7 of it at the crest. */
  width: number;
  /** Flicker-free phase of the light of this fall. */
  phase: number;
  /** Absolute height of the sea the fall runs into (m): the fall ends at the coast, where the ground first dips under it. */
  sea?: number;
}

export interface FallInfo {
  s: number;
  side: -1 | 1;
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
}

const _p = { x: 0, z: 0 };

/** Build one fall; its steam seeds are appended to `steam`. Null when the ground beside the course never rises that high. */
export function lavaFall(ctx: BuildContext, fx: CalderaFx, spec: FallSpec, steam: SpriteSeed[], rnd: () => number): FallInfo | null {
  const f = site(ctx, spec.s, 0, 0);
  const hw = f.halfWidth;
  const base = f.cy;
  const at = (d: number): { x: number; z: number } => {
    _p.x = f.cx + f.rx * spec.side * d;
    _p.z = f.cz + f.rz * spec.side * d;
    return _p;
  };
  const heightAt = (d: number): number => { const p = at(d); return ctx.ground.heightAt(p.x, p.z); };
  let uTop = -1;
  for (let d = hw + 4; d <= hw + spec.reach; d += 3) {
    if (heightAt(d) - base >= spec.crest) { uTop = d; break; }
  }
  if (uTop < 0) return null;
  let uFoot = hw + 2.5;
  if (spec.sea !== undefined) {
    // the coast: the first point coming down the slope where the ground is at the sea (the foot of the fall stands in the shallows)
    for (let d = uTop; d >= hw + 2.5; d -= 3) {
      if (heightAt(d) <= spec.sea + 1) { uFoot = d; break; }
    }
  }
  const n = Math.max(4, Math.ceil((uTop - uFoot) / 5));
  const path: PathPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const p = at(uTop - ((uTop - uFoot) * i) / n);
    path.push({ x: p.x, z: p.z });
  }
  const lava = shared(fx, 'lava:fall', () => createLavaMaterial(fx, 'fall'));
  const first = path[0]!;
  drapeRibbon(ctx.kit.custom(lava, first.x, first.z), path, (x, z) => ctx.ground.heightAt(x, z), {
    halfWidth: (t) => spec.width * (0.7 + 0.3 * t) * (1 + 0.08 * Math.sin(t * 11 + spec.phase)),
    lift: 0.45, cols: 5, crown: 0.25, rows: n * 2 + 1,
  });
  const foot = path[path.length - 1]!;
  const gy = Math.max(ctx.ground.heightAt(foot.x, foot.z), spec.sea ?? -Infinity);
  ctx.kit.emissive(PAL.magmaHot, 3.6, foot.x, foot.z).cylAt(foot.x, gy + 0.1, foot.z, spec.width * 1.15, spec.width * 1.15, 0.5, 9, 'top');
  ctx.lights.add({
    x: foot.x, y: gy + 7, z: foot.z, color: PAL.magma, intensity: 1000, distance: 60, volumetric: 0.45,
    pulse: swellPulse(SWELLS.lavaFall, spec.phase),
  });
  // the steam where the lava meets the sea
  for (let i = 0; i < scaled(8, ctx.q.density, 3); i++) {
    steam.push({
      x: foot.x + (rnd() - 0.5) * spec.width * 1.6, y: gy + 0.6, z: foot.z + (rnd() - 0.5) * spec.width * 1.6,
      vx: 1.4 + rnd() * 0.8, vy: 4.5 + rnd() * 3.5, vz: 0.6 + rnd() * 0.5, size: 5 + rnd() * 5, life: 5 + rnd() * 3, phase: rnd(), seed: rnd(),
    });
  }
  return { s: spec.s, side: spec.side, top: heightAt(uTop) - base, foot: gy - base, length: uTop - uFoot, uTop, uFoot, x: foot.x, y: gy, z: foot.z };
}
