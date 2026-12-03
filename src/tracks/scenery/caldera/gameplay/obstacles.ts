/**
 * CALDERA ABYSS obstacles (the course's own look for layout.obstacles; each is the layout's solid cylinder, filled to its radius and
 * topped out at its height):
 *
 *   pylon    a tapering cluster of jointed hexagonal basalt columns with broken tops of unlike heights, ledges of snapped stubs up the
 *            tall ones (the arch legs), talus at its foot, jagged cracks of lava climbing from the water, and a lit chevron in an iron
 *            frame bracketed off the rock toward the boats that come at it
 *   rock     a jagged crag: three ranks of columns stepping up to a broken spire, the same talus, cracks and chevron
 *   column   a cluster of glossy obsidian blades with violet cracks and a violet glint at the tip
 *   wreck    (after the collapse) a heap of burnt derrick steel and plate, glowing in its heart
 *   crane    (after the collapse) a standing section of the fallen mast with its snapped jib
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { ObstacleDef } from '../../../../core/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { boulder, column, columnBetween, jointed, mast, MatBatch, pipe, rockCoarseness } from '../art/geo';
import { LavaSet, type LavaBatch, type LavaRow } from '../art/lava';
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
  /** Moving lava cracks (only the standing obstacles have them: a fallen one keeps its fire in its embers). */
  cracks: LavaBatch | null;
}

const TAU = Math.PI * 2;

/** A column leaning `lean` radians toward the world direction `toward` (the shared tilts turn with the column's own yaw). */
function leaning(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, variant: number, yaw: number, toward: number, lean: number): void {
  column(g, x, y, z, r, h, variant, yaw, Math.sin(toward + yaw) * lean, -Math.cos(toward + yaw) * lean);
}

/**
 * A jagged crack of light climbing one face of a column set by leaning() (foot at y = base, radius r, height h, turned yaw): the
 * face that looks most nearly toward `look`, from y0 up to y1 (never past the column's top).
 */
function faceCrack(b: LavaBatch, cx: number, base: number, cz: number, r: number, h: number, yaw: number, look: number, y0: number, y1: number, rnd: () => number, toward = 0, lean = 0): void {
  const phi = (Math.round((look + yaw) / (Math.PI / 3) - 0.5) + 0.5) * (Math.PI / 3) - yaw;
  const nx = Math.cos(phi);
  const nz = Math.sin(phi);
  const top = Math.min(y1, base + h * 0.9);
  if (top - y0 < 0.5) return;
  const steps = 5;
  const rows: LavaRow[] = [];
  let lat = (rnd() - 0.5) * r * 0.4;
  let along = rnd() * 40;
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((top - y0) * i) / steps;
    const apothem = r * (1.05 - 0.11 * Math.min(1, Math.max(0, (y - base) / h))) * 0.866 + 0.05;
    const slide = (y - base) * lean;
    const w = (0.19 - 0.13 * (i / steps)) * (0.6 + rnd() * 0.8);
    rows.push({ x: cx + Math.cos(toward) * slide + nx * apothem - nz * lat, y, z: cz + Math.sin(toward) * slide + nz * apothem + nx * lat, sx: -nz * w, sy: w * (rnd() - 0.5), sz: nx * w, along, heat: 0.9 - 0.4 * (i / steps) });
    lat = Math.max(-r * 0.34, Math.min(r * 0.34, lat + (rnd() - 0.5) * r * 0.55));
    along += (top - y0) / steps;
  }
  b.ribbon(rows, 3, 2);
}

/** Broken rock heaped round the foot, in and just out of the water: no two lumps alike, and no ruled line where the stack meets it. */
function foot(o: O, g: GeoBuilder, count: number): void {
  const { f, R, rnd } = o;
  const n = Math.min(count, Math.max(3, Math.round((count * 1.35) / rockCoarseness())));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + rnd() * 0.7;
    const d = R * (0.62 + rnd() * 0.2);
    const r = R * (0.16 + rnd() * 0.22);
    boulder(g, f.x + Math.cos(a) * d, f.y - 0.35 + rnd() * 0.6, f.z + Math.sin(a) * d, r * 1.15, r * (0.6 + rnd() * 0.7), r, k, rnd() * 6, (rnd() - 0.5) * 0.5);
  }
}

/**
 * A lit double chevron on a dark plate in an iron frame, bracketed off the rock toward the boats that approach (they come from local
 * +Z), pointing away from the stack.
 */
function warning(o: O, out: Out, y: number): void {
  const yaw = o.f.yaw;
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const d = o.R + 0.22;
  const x = o.f.x + s * d;
  const z = o.f.z + c * d;
  const w = Math.min(1.45, o.R * 0.6);
  const Y = o.f.y + y;
  const iron = out.surface('rustSteel');
  out.rock('obsidian').boxAt(x - s * 0.08, Y, z - c * 0.08, w * 1.46, 1.58, 0.16, yaw);
  iron.boxAt(x - s * 0.17, Y, z - c * 0.17, w * 1.46 + 0.24, 1.82, 0.1, yaw);
  // two struts down and back into the rock
  for (const side of [-1, 1] as const) {
    const lx = side * w * 0.56;
    pipe(iron, x - s * 0.2 + c * lx, Y + 0.7, z - c * 0.2 - s * lx, x - s * (o.R * 0.62) + c * lx * 0.7, Y - 0.35, z - c * (o.R * 0.62) - s * lx * 0.7, 0.09, 4);
  }
  const em = out.glow(PAL.arrow, 2.5);
  const dir = o.def.u > 0 ? -1 : 1; // point toward the open water
  for (const k of [-0.42, 0.28]) {
    for (const arm of [-1, 1] as const) {
      const lx = dir * k * w;
      em.boxAt(x + c * lx, Y + arm * 0.29, z - s * lx, 0.18, 0.7, 0.07, yaw, 0, arm * dir * 0.72);
    }
  }
}

/**
 * A basalt pylon: a jointed core, a ring of columns that break off at unlike heights and lean in on it (so it tapers), and on the
 * tall ones (the legs under the natural arches) ledges of snapped stubs that break the straight run of the shaft.
 */
function pylon(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('basalt');
  g.waterY = f.y;
  const deep = 4;
  const core = R * 0.5;
  const tall = H >= 18;
  const turn = rnd();
  jointed(g, f.x, f.y - deep, f.z, core, H + deep, 2, turn, tall ? 4 : 2);
  const shares = [0.9, 0.34, 0.66, 0.19, 0.52, 0.42, 0.74];
  // (the first and the sixth column flank the chevron on the face the boats come at, and carry the lava)
  const approach = Math.PI / 2 - f.yaw;
  const spin = approach + 0.85 + rnd() * 0.25;
  for (let k = 0; k < shares.length; k++) {
    const a = spin + (k / shares.length) * TAU + rnd() * 0.2;
    const r = R * (0.31 + rnd() * 0.11);
    const d = R - r * 1.02;
    const h = H * shares[k]! * (0.88 + rnd() * 0.22) + deep;
    const lean = Math.min(0.11, (R * (0.18 + rnd() * 0.22)) / h);
    const yaw = rnd() * 1.05;
    const x = f.x + Math.cos(a) * d;
    const z = f.z + Math.sin(a) * d;
    leaning(g, x, f.y - deep, z, r, h, 1 + (k % 3), yaw, a + Math.PI, lean);
    if (out.cracks && (k === 0 || k === 5)) faceCrack(out.cracks, x, f.y - deep, z, r, h, yaw, a, f.y - 0.15, f.y + Math.min(3.8, H * 0.45) * (0.75 + rnd() * 0.35), rnd, a + Math.PI, lean);
  }
  if (tall) {
    for (const [at, size] of [[0.27, 1], [0.49, 0.86], [0.72, 0.7]] as const) {
      const a = rnd() * TAU;
      const y = f.y + H * (at + (rnd() - 0.5) * 0.07);
      const d = R * 0.52;
      boulder(g, f.x + Math.cos(a) * d, y, f.z + Math.sin(a) * d, R * 0.56 * size, 0.75 + rnd() * 0.5, R * 0.46 * size, Math.floor(rnd() * 4), -a, (rnd() - 0.5) * 0.3);
      // (the lean presets keep the ledge and drop the snapped stubs on and under it)
      if (rockCoarseness() > 1.5) continue;
      column(g, f.x + Math.cos(a + 0.2) * d * 1.15, y - 0.2, f.z + Math.sin(a + 0.2) * d * 1.15, R * 0.2 * size, 1.4 + rnd() * 2.2, 2, rnd() * 3, (rnd() - 0.5) * 0.24, (rnd() - 0.5) * 0.24);
      column(g, f.x + Math.cos(a - 0.34) * d, y - 2.6, f.z + Math.sin(a - 0.34) * d, R * 0.24 * size, 2.8 + rnd(), 1, rnd() * 3, Math.sin(a) * 0.2, -Math.cos(a) * 0.2);
    }
  }
  foot(o, g, 7);
  // (a fallen pylon of the rig route keeps a seam of embers: it has no moving cracks)
  if (!out.cracks) {
    const a = rnd() * TAU;
    for (let i = 0; i < 3; i++) out.glow(PAL.magma, 2.3).boxAt(f.x + Math.cos(a + i * 0.2) * R * 0.8, f.y + 0.2 + i * 0.25, f.z + Math.sin(a + i * 0.2) * R * 0.8, 0.7, 0.12, 0.16, -a + (rnd() - 0.5), 0, (rnd() - 0.5) * 0.9);
  }
  warning(o, out, Math.min(2.5, H * 0.42));
}

function crag(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('basalt');
  g.waterY = f.y;
  const approach = Math.PI / 2 - f.yaw;
  const spin = approach + 0.8 + rnd() * 0.3;
  // the outer rank: low broken stumps that lean out of the water
  for (let k = 0; k < 6; k++) {
    const a = spin + (k / 6) * TAU + rnd() * 0.35;
    const r = R * (0.24 + rnd() * 0.12);
    const flank = k === 0 || k === 4;
    const h = H * (flank ? 0.3 + rnd() * 0.14 : 0.1 + rnd() * rnd() * 0.42) + 3.5;
    const lean = 0.08 + rnd() * 0.16;
    const yaw = rnd() * 3;
    const x = f.x + Math.cos(a) * R * 0.62;
    const z = f.z + Math.sin(a) * R * 0.62;
    leaning(g, x, f.y - 3.5, z, r, h, 1 + (k % 3), yaw, a, lean);
    if (out.cracks && flank) faceCrack(out.cracks, x, f.y - 3.5, z, r, h, yaw, a, f.y - 0.15, f.y + H * 0.3, rnd, a, lean);
  }
  // the middle rank shoulders the spire
  for (let k = 0; k < 4; k++) {
    const a = spin + 0.5 + (k / 4) * TAU + rnd() * 0.6;
    const d = R * (0.3 + rnd() * 0.12);
    const h = H * (0.36 + k * 0.1 + rnd() * 0.12) + 3;
    leaning(g, f.x + Math.cos(a) * d, f.y - 3, f.z + Math.sin(a) * d, R * (0.21 + rnd() * 0.08), h, 1 + ((k + 1) % 3), rnd() * 3, a + Math.PI, 0.04);
  }
  // the spire: a leaning stem and two splinters of it that broke at other heights
  const lean = rnd() * TAU;
  const yaw = rnd() * 3;
  leaning(g, f.x, f.y - 3, f.z, R * 0.37, H * 0.66 + 3, 1, yaw, lean, 0.03);
  if (out.cracks) faceCrack(out.cracks, f.x, f.y - 3, f.z, R * 0.37, H * 0.66 + 3, yaw, approach + 0.55, f.y + H * 0.12, f.y + H * 0.62, rnd, lean, 0.03);
  column(g, f.x + Math.cos(lean) * R * 0.12, f.y + H * 0.5, f.z + Math.sin(lean) * R * 0.12, R * 0.22, H * 0.52, 2, rnd() * 3, Math.sin(lean) * 0.07, -Math.cos(lean) * 0.07);
  column(g, f.x - Math.cos(lean) * R * 0.22, f.y + H * 0.48, f.z - Math.sin(lean) * R * 0.22, R * 0.15, H * 0.34, 3, rnd() * 3, -Math.sin(lean) * 0.16, Math.cos(lean) * 0.16);
  foot(o, g, 8);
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
    const h = H * (0.25 + rnd() * 0.55);
    columnBetween(g, f.x + Math.cos(a) * d, f.y - 2.5, f.z + Math.sin(a) * d, f.x + Math.cos(a) * d * (1.1 + rnd() * 0.2), f.y + h, f.z + Math.sin(a) * d * (1.1 + rnd() * 0.2), R * (0.22 + rnd() * 0.12), 1 + (k % 2), rnd() * 3);
  }
  foot(o, g, 6);
  // violet glass crystals sprouting from the foot toward the boats
  const em = out.glow('#a45cff', 2.2);
  const approach = Math.PI / 2 - f.yaw;
  for (let k = 0; k < 6; k++) {
    const a = approach + (k < 3 ? 1 : -1) * (0.55 + (k % 3) * 0.34 + rnd() * 0.2);
    const h = 0.3 + rnd() * 0.5;
    em.sphere(xf(f.x + Math.cos(a) * R * (0.9 + rnd() * 0.1), f.y + 0.1 + rnd() * 0.5, f.z + Math.sin(a) * R * (0.9 + rnd() * 0.1), 0.1 + rnd() * 0.07, h, 0.1, rnd() * 3, (rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.9), 4, 2);
  }
  out.glow('#a45cff', 2.8).sphere(xf(f.x, f.y + H - 0.1, f.z, 0.2, 0.34, 0.2), 5, 3);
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
  foot(o, base, 5);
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
  const lava = new LavaSet(ctx, 'obstacles');
  ctx.layout.obstacles.forEach((def, i) => {
    const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
    const o: O = { def, f, R: def.radius, H: def.height, rnd: ctx.rng(`caldera:obstacle:${i}`) };
    if (!def.catastrophe) {
      shape(o, {
        rock: (look) => rock(ctx, look, f.x, f.z, f.y),
        surface: (kind) => ctx.kit.surface(kind, f.x, f.z),
        glow: (color, intensity) => ctx.kit.emissive(color, intensity, f.x, f.z),
        cracks: lava.of('crack'),
      });
      return;
    }
    const batch = new MatBatch();
    batches.push(batch);
    shape(o, {
      rock: (look) => batch.of(rockMaterial(ctx, look), f.y),
      surface: (kind) => batch.of(ctx.materials.surface(kind)),
      glow: (color, intensity) => batch.of(ctx.materials.emissive(color, intensity)),
      cracks: null,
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
  lava.flush();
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
