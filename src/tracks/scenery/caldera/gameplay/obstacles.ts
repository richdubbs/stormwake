/**
 * CALDERA ABYSS obstacles (the course's own look for layout.obstacles; each is the layout's solid cylinder, filled to its radius and
 * topped out at its height):
 *
 *   pylon    a stack of jointed hexagonal basalt columns with broken tops, a warm line at the waterline and a lit chevron facing the
 *            boats that come at it
 *   rock     a jagged crag: stepped blocks and columns round a tapering finger with a glowing split in its crown
 *   column   a cluster of glossy obsidian blades with a violet glint at the tip
 *   wreck    (after the collapse) a heap of burnt derrick steel and plate, glowing in its heart
 *   crane    (after the collapse) a standing section of the fallen mast with its snapped jib
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { ObstacleDef } from '../../../../core/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { boulder, column, columnBetween, jointed, mast, MatBatch, pipe } from '../art/geo';
import { rock, rockMaterial, type RockLook, objectShadows } from '../art/materials';
import { PAL } from '../common';
import { buildSprites, calderaFx, createFlameMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';

interface O {
  def: ObstacleDef;
  f: TrackFrame;
  R: number;
  H: number;
  rnd: () => number;
}

interface Out {
  rock(look: RockLook): GeoBuilder;
  surface(kind: 'rustSteel' | 'paintedSteel' | 'hazard'): GeoBuilder;
  glow(color: string, intensity: number): GeoBuilder;
}

const TAU = Math.PI * 2;

/** A glowing ring lying at the waterline round the stack. */
function waterline(o: O, out: Out, color: string = PAL.magma): void {
  out.glow(color, 2.1).cylAt(o.f.x, o.f.y + 0.12, o.f.z, o.R * 1.03, o.R * 1.03, 0.16, 18, 'none');
}

/** A lit double chevron on a dark plate, facing the boats that approach (they come from local +Z), pointing away from the stack. */
function warning(o: O, out: Out, y: number): void {
  const yaw = o.f.yaw;
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const d = o.R * 0.98;
  const x = o.f.x + s * d;
  const z = o.f.z + c * d;
  const w = Math.min(1.5, o.R * 0.62);
  out.rock('obsidian').boxAt(x - s * 0.18, o.f.y + y, z - c * 0.18, w * 1.5, 1.7, 0.3, yaw);
  const em = out.glow(PAL.arrow, 3.1);
  const dir = o.def.u > 0 ? -1 : 1; // point toward the open water
  for (const k of [-0.42, 0.28]) {
    for (const arm of [-1, 1] as const) {
      const lx = dir * k * w;
      em.boxAt(x + c * lx, o.f.y + y + arm * 0.3, z - s * lx, 0.2, 0.74, 0.07, yaw, 0, arm * dir * 0.72);
    }
  }
}

function pylon(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('basalt');
  g.waterY = f.y;
  const deep = 4;
  const core = R * 0.5;
  jointed(g, f.x, f.y - deep, f.z, core, H + deep, 2, rnd() * 1, H > 16 ? 3 : 2);
  const ring = 6;
  for (let k = 0; k < ring; k++) {
    const a = (k / ring) * TAU + 0.3 + rnd() * 0.25;
    const r = R * (0.36 + rnd() * 0.06);
    const d = R - r * 0.98;
    const h = H * (k === 0 ? 0.97 : 0.38 + rnd() * 0.52);
    jointed(g, f.x + Math.cos(a) * d, f.y - deep, f.z + Math.sin(a) * d, r, h + deep, 1 + (k % 3), rnd() * 1.05, h > H * 0.72 ? 2 : 1);
  }
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + rnd();
    boulder(g, f.x + Math.cos(a) * R * 0.72, f.y - 0.1 + rnd() * 0.5, f.z + Math.sin(a) * R * 0.72, R * 0.28, R * 0.22 + rnd() * 0.4, R * 0.28, k, rnd() * 6);
  }
  // a glowing joint climbing one face and an ember in the broken crown
  const em = out.glow(PAL.magma, 2.3);
  const a = rnd() * TAU;
  let y = 0.3;
  let off = 0;
  for (let i = 0; i < 4; i++) {
    const h = 1 + rnd() * 1.4;
    off += (rnd() - 0.5) * 0.4;
    em.boxAt(f.x + Math.cos(a) * R * 0.9 - Math.sin(a) * off, f.y + y + h / 2, f.z + Math.sin(a) * R * 0.9 + Math.cos(a) * off, 0.13, h, 0.13, 0, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5);
    y += h;
  }
  out.glow(PAL.magmaHot, 2.6).cylAt(f.x, f.y + H - 0.12, f.z, core * 0.45, core * 0.3, 0.22, 7, 'top');
  waterline(o, out);
  warning(o, out, Math.min(2.5, H * 0.42));
}

function crag(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('basalt');
  g.waterY = f.y;
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + rnd() * 0.5;
    const d = R * 0.58;
    const h = H * (0.16 + rnd() * 0.36);
    column(g, f.x + Math.cos(a) * d, f.y - 3.5, f.z + Math.sin(a) * d, R * (0.3 + rnd() * 0.1), h + 3.5, Math.floor(rnd() * 4), rnd() * 3, Math.sin(a) * 0.12, -Math.cos(a) * 0.12);
    boulder(g, f.x + Math.cos(a + 0.45) * R * 0.68, f.y + 0.1, f.z + Math.sin(a + 0.45) * R * 0.68, R * 0.32, R * 0.24, R * 0.32, k, rnd() * 6);
  }
  // the finger: three leaning stacked pieces, each slimmer
  let y = f.y - 3;
  let x = f.x;
  let z = f.z;
  const lean = rnd() * TAU;
  const parts: ReadonlyArray<readonly [number, number]> = [[0.56, 0.52], [0.42, 0.3], [0.25, 0.25]];
  parts.forEach(([r, share], i) => {
    const h = (H + (i === 0 ? 3 : 0)) * share * 1.04;
    column(g, x, y, z, R * r, h, i === 2 ? 2 : 1, rnd() * 3, Math.sin(lean) * 0.05 * i, Math.cos(lean) * 0.05 * i);
    y += h * 0.95;
    x += Math.cos(lean) * R * 0.1;
    z += Math.sin(lean) * R * 0.1;
  });
  out.glow(PAL.magmaHot, 2.7).boxAt(x - Math.cos(lean) * R * 0.1, f.y + H - H * 0.12, z - Math.sin(lean) * R * 0.1, R * 0.4, H * 0.18, 0.16, lean, 0.12, 0.2);
  waterline(o, out);
  warning(o, out, Math.min(2.1, H * 0.38));
}

function blades(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('obsidian');
  g.waterY = f.y;
  columnBetween(g, f.x, f.y - 3, f.z, f.x + (rnd() - 0.5) * 0.4, f.y + H, f.z + (rnd() - 0.5) * 0.4, R * 0.42, 2, rnd());
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + rnd() * 0.4;
    const d = R * 0.66;
    const h = H * (0.35 + rnd() * 0.45);
    columnBetween(g, f.x + Math.cos(a) * d, f.y - 2.5, f.z + Math.sin(a) * d, f.x + Math.cos(a) * d * (1.1 + rnd() * 0.2), f.y + h, f.z + Math.sin(a) * d * (1.1 + rnd() * 0.2), R * (0.22 + rnd() * 0.12), 1 + (k % 2), rnd() * 3);
  }
  out.glow('#a45cff', 2.8).sphere(xf(f.x, f.y + H - 0.1, f.z, 0.3, 0.34, 0.3), 6, 4);
  waterline(o, out, '#a45cff');
  warning(o, out, Math.min(2.2, H * 0.4));
}

function wreck(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const steel = out.surface('rustSteel');
  const paint = out.surface('paintedSteel');
  const reach = R * 0.86;
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + rnd();
    const b = a + 2.4 + rnd();
    const top = k === 0 ? H - 0.3 : H * (0.3 + rnd() * 0.45);
    mast(steel, [f.x + Math.cos(a) * reach, f.y - 1.4, f.z + Math.sin(a) * reach], [f.x + Math.cos(b) * R * 0.35, f.y + top, f.z + Math.sin(b) * R * 0.35], Math.min(2.2, R * 0.34), 1.1, 3, 0.34);
  }
  for (let k = 0; k < 5; k++) {
    const a = rnd() * TAU;
    const d = R * rnd() * 0.5;
    paint.boxAt(f.x + Math.cos(a) * d, f.y + rnd() * H * 0.22, f.z + Math.sin(a) * d, R * (0.4 + rnd() * 0.4), 0.22, R * (0.3 + rnd() * 0.3), rnd() * 3, (rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.9);
  }
  out.surface('hazard').boxAt(f.x, f.y + H * 0.4, f.z, 0.7, 0.7, R * 1.1, rnd() * 3, 0.5, 0.3);
  const em = out.glow(PAL.magmaHot, 2.8);
  for (let k = 0; k < 8; k++) {
    const a = rnd() * TAU;
    const d = R * rnd() * 0.62;
    em.boxAt(f.x + Math.cos(a) * d, f.y + 0.2 + rnd() * 0.5, f.z + Math.sin(a) * d, 0.5 + rnd() * 0.8, 0.18, 0.4, rnd() * 3);
  }
  waterline(o, out);
}

function crane(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const steel = out.surface('rustSteel');
  const w = R * 1.2;
  mast(steel, [f.x, f.y - 3, f.z], [f.x + 0.5, f.y + H - 0.8, f.z - 0.3], w * 1.25, w * 0.62, 5, 0.6);
  pipe(steel, f.x, f.y - 2, f.z, f.x + 0.4, f.y + H * 0.8, f.z - 0.2, 0.5, 8);
  const rx = f.rx * (o.def.u < 0 ? -1 : 1);
  const rz = f.rz * (o.def.u < 0 ? -1 : 1);
  mast(steel, [f.x, f.y + H * 0.62, f.z], [f.x + rx * R * 1.1, f.y + H * 0.34, f.z + rz * R * 1.1], 1.2, 0.8, 2, 0.26);
  out.surface('hazard').boxAt(f.x + 0.5, f.y + H - 0.7, f.z - 0.3, w * 0.8, 0.9, w * 0.8, f.yaw);
  out.glow(PAL.rigLamp, 4).boxAt(f.x + 0.5, f.y + H - 0.05, f.z - 0.3, 0.55, 0.55, 0.55, 0.78);
  const base = out.rock('basalt');
  base.waterY = f.y;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + rnd();
    boulder(base, f.x + Math.cos(a) * R * 0.66, f.y - 0.2, f.z + Math.sin(a) * R * 0.66, R * 0.38, 0.7 + rnd() * 0.5, R * 0.38, k, rnd() * 6);
  }
  waterline(o, out);
  warning(o, out, 2.6);
}

function shape(o: O, out: Out): void {
  switch (o.def.kind) {
    case 'rock': crag(o, out); break;
    case 'column': blades(o, out); break;
    case 'wreck': wreck(o, out); break;
    case 'crane': crane(o, out); break;
    default: pylon(o, out); break;
  }
}

export const buildCalderaObstacles: SceneryModule = (ctx: BuildContext) => {
  const fx = calderaFx(ctx);
  const hidden: Array<{ group: THREE.Group; catastrophe: string }> = [];
  const batches: MatBatch[] = [];
  const geos: THREE.BufferGeometry[] = [];
  ctx.layout.obstacles.forEach((def, i) => {
    const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
    const o: O = { def, f, R: def.radius, H: def.height, rnd: ctx.rng(`caldera:obstacle:${i}`) };
    if (!def.catastrophe) {
      shape(o, {
        rock: (look) => rock(ctx, look, f.x, f.z, f.y),
        surface: (kind) => ctx.kit.surface(kind, f.x, f.z),
        glow: (color, intensity) => ctx.kit.emissive(color, intensity, f.x, f.z),
      });
      return;
    }
    const batch = new MatBatch();
    batches.push(batch);
    shape(o, {
      rock: (look) => batch.of(rockMaterial(ctx, look), f.y),
      surface: (kind) => batch.of(ctx.materials.surface(kind)),
      glow: (color, intensity) => batch.of(ctx.materials.emissive(color, intensity)),
    });
    const group = batch.flush(`obstacle:${i}:${def.kind}`, objectShadows(ctx));
    if (def.kind === 'wreck') {
      const seeds: SpriteSeed[] = [];
      for (let k = 0; k < 18; k++) seeds.push({ x: f.x + (o.rnd() - 0.5) * o.R, y: f.y + 0.4, z: f.z + (o.rnd() - 0.5) * o.R, vx: 0.6, vy: 2 + o.rnd() * 2, vz: 0.3, size: 1.2 + o.rnd() * 1.6, life: 0.9 + o.rnd() * 0.8, phase: o.rnd(), seed: o.rnd() });
      const geo = buildSprites(seeds, 6);
      geos.push(geo);
      const fire = spriteMesh(ctx, `obstacle:${i}:fire`, geo, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 });
      fire.userData.nonSolid = true;
      group.add(fire);
    }
    group.visible = false;
    ctx.root.add(group);
    hidden.push({ group, catastrophe: def.catastrophe });
  });
  const part: DynamicPart = {
    update(_dt, _time, _camera, w: WorldState | null) {
      for (let k = 0; k < hidden.length; k++) {
        const h = hidden[k]!;
        let c: CatastropheRuntime | undefined;
        if (w) for (let n = 0; n < w.catastrophes.length; n++) if (w.catastrophes[n]!.id === h.catastrophe) { c = w.catastrophes[n]; break; }
        h.group.visible = c !== undefined && c.phase === 2;
      }
    },
    dispose() {
      for (const h of hidden) h.group.removeFromParent();
      for (const b of batches) b.dispose();
      for (const g of geos) g.dispose();
    },
  };
  ctx.addDynamic(part);
};
