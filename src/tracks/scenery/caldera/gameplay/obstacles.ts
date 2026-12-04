/**
 * CALDERA ABYSS obstacles (the course's own look for layout.obstacles; each is the layout's solid cylinder, filled to its radius and
 * topped out at its height):
 *
 *   pylon    a tapering cluster of jointed hexagonal basalt columns with broken tops of unlike heights, ledges of snapped stubs up the
 *            tall ones (the arch legs), talus at its foot, jagged cracks of lava climbing from the water, and a lit chevron in an iron
 *            frame bracketed off the rock toward the boats that come at it
 *   rock     a jagged crag: a bundle of slender columns stepping up to broken splinters, the same talus and cracks, and the chevron
 *            on a post footed in the rock
 *   column   a cluster of glossy obsidian blades with violet cracks and a violet glint at the tip
 *   wreck    (after the collapse) a heap of burnt derrick steel and plate, glowing in its heart
 *   crane    (after the collapse) what is left standing of the fallen mast: broken a third of the way up, its upper length folded
 *            over toward the bank, platform and jib hanging into churned water
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { ObstacleDef } from '../../../../core/types';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { boulder, column, columnBetween, jointed, mast, MatBatch, pipe, rockCoarseness } from '../art/geo';
import { LavaSet, type LavaBatch, type LavaRow } from '../art/lava';
import { boilGeometry, createBoilFoamMaterial } from '../art/laneFoam';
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
function warning(o: O, out: Out, y: number, post = false): void {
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
  if (post) {
    // a post footed in the rock under it, so the sign stands on something
    pipe(iron, x - s * 0.34, o.f.y - 1.2, z - c * 0.34, x - s * 0.26, Y - 0.72, z - c * 0.26, 0.19, 7, 0.15);
    iron.cylAt(x - s * 0.34, o.f.y + 0.28, z - c * 0.34, 0.34, 0.27, 0.3, 8, 'both');
    const footing = out.rock('basalt');
    footing.waterY = o.f.y;
    boulder(footing, x - s * 0.5, o.f.y - 0.15, z - c * 0.5, 0.85, 0.62, 0.8, 1, yaw + 0.4);
  }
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

/**
 * A jagged crag: a tight bundle of slender jointed columns, tallest near its middle and stepping down to broken stumps at the rim,
 * with a few long splinters that reach its full height, two columns come down against its flanks, and talus heaped round its foot.
 */
function crag(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const g = out.rock('basalt');
  g.waterY = f.y;
  const approach = Math.PI / 2 - f.yaw;
  // the body: columns packed side by side, their heights over the water stepping down from the middle to broken stumps at the rim
  const thick = R * 0.185 * rockCoarseness();
  const turn = rnd() * 3;
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) {
      const lx = (j + (i & 1) * 0.5) * thick * 1.68;
      const lz = i * thick * 1.46;
      const d = Math.hypot(lx, lz) / (R * 0.8);
      if (d > 1) continue;
      const over = H * Math.max(0.1, 0.72 - 0.56 * Math.pow(d, 1.25)) * (0.68 + rnd() * 0.44);
      column(g, f.x + lx * Math.cos(turn) + lz * Math.sin(turn), f.y - 3, f.z - lx * Math.sin(turn) + lz * Math.cos(turn), thick * (0.88 + rnd() * 0.24), over + 3, Math.floor(rnd() * 4), turn + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.07);
    }
  }
  // the splinters of the summit, each broken off at its own height
  const summit = rnd() * TAU;
  [[0.04, 1.0, 0.19], [0.27, 0.84, 0.16], [0.34, 0.71, 0.14]].forEach(([out_, share, thick], k) => {
    const a = summit + k * 2.3 + rnd() * 0.6;
    const x = f.x + Math.cos(a) * R * out_!;
    const z = f.z + Math.sin(a) * R * out_!;
    const h = H * share! + 3;
    leaning(g, x, f.y - 3, z, R * thick!, h, 1 + (k % 3), rnd() * 3, a + Math.PI, k === 0 ? 0.025 : 0.055 + rnd() * 0.05);
  });
  // two columns proud of the face the boats come at, carrying the lava
  for (const side of [-1, 1] as const) {
    const a = approach + side * (0.72 + rnd() * 0.2);
    const r = R * (0.2 + rnd() * 0.05);
    const h = H * (0.34 + rnd() * 0.18) + 3;
    const x = f.x + Math.cos(a) * R * 0.74;
    const z = f.z + Math.sin(a) * R * 0.74;
    const yaw = rnd() * 3;
    const lean = 0.05 + rnd() * 0.07;
    leaning(g, x, f.y - 3, z, r, h, 1 + (side > 0 ? 1 : 0), yaw, a + Math.PI, lean);
    if (out.cracks) faceCrack(out.cracks, x, f.y - 3, z, r, h, yaw, a, f.y - 0.15, f.y + H * 0.34, rnd, a + Math.PI, lean);
  }
  // columns that came down and lie against it
  for (let k = 0; k < 2; k++) {
    const a = approach + Math.PI * 0.6 + k * 2.1 + rnd() * 0.7;
    columnBetween(g, f.x + Math.cos(a) * R * 0.98, f.y - 0.9, f.z + Math.sin(a) * R * 0.98, f.x + Math.cos(a + 0.5) * R * 0.24, f.y + H * (0.34 + rnd() * 0.18), f.z + Math.sin(a + 0.5) * R * 0.24, R * 0.13, 1 + k, rnd() * 3);
  }
  foot(o, g, 10);
  warning(o, out, Math.min(2.1, H * 0.38), true);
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

/** A flat steel piece of section w x h from a to b (world). */
function plank(g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, roll = 0): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-3) g.boxAt((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, w, h, len, Math.atan2(dx, dz), -Math.asin(dy / len), roll);
}

/** Where the top of the broken mast hangs, from its footing: out over the bank, along the course, and up (shares of R, R and H). */
export const CRANE_BREAK = { out: 0.28, along: 0.1, up: 0.4 } as const;

/**
 * What is left standing of the fallen mast, broken a third of the way up: a stout lower bay leaning off true, the legs torn open at
 * the break, the upper length folded over toward the bank on one hinge of steel, its platform hanging, the jib snapped down into
 * the sea, cables, and a snarl of pipe and plate round the foot in churned water. Never a whole tower standing upright.
 */
function crane(o: O, out: Out): void {
  const { f, R, H, rnd } = o;
  const steel = out.surface('rustSteel');
  const side = o.def.u < 0 ? -1 : 1;
  // unit vectors away from the channel (toward the bank) and along the course
  const ox = f.rx * side;
  const oz = f.rz * side;
  const ax = Math.sin(f.yaw);
  const az = Math.cos(f.yaw);
  const at = (outward: number, along: number, y: number): [number, number, number] => [f.x + ox * outward + ax * along, f.y + y, f.z + oz * outward + az * along];
  const w = R * 1.2;
  const brk = at(R * CRANE_BREAK.out, R * CRANE_BREAK.along, H * CRANE_BREAK.up);
  const base = at(-0.15, 0, -3);
  mast(steel, base, brk, w * 1.2, w * 0.8, 4, 0.62);
  pipe(steel, base[0], base[1], base[2], brk[0], brk[1] + 0.6, brk[2], 0.55, 8);
  // the torn legs at the break, each of its own length, splayed
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + 0.78;
    const hx = Math.cos(a) * w * 0.4;
    const hz = Math.sin(a) * w * 0.4;
    const rise = 0.5 + rnd() * rnd() * 3.4;
    const x = brk[0] + hx;
    const z = brk[2] + hz;
    const tx = x + hx * (0.2 + rnd() * 0.5) + (rnd() - 0.5) * 0.6;
    const tz = z + hz * (0.2 + rnd() * 0.5) + (rnd() - 0.5) * 0.6;
    pipe(steel, x, brk[1] - 0.2, z, tx, brk[1] + rise, tz, 0.29, 6, 0.2);
    if (rnd() < 0.6) pipe(steel, tx, brk[1] + rise, tz, tx + (rnd() - 0.5) * 1.6, brk[1] + rise - 0.4 - rnd(), tz + (rnd() - 0.5) * 1.6, 0.14, 4);
  }
  // the upper length, folded over toward the bank: it hangs from one leg and comes down across the gap
  const knee = at(R * 0.92, R * 0.36, H * 0.74);
  const tip = at(R * 2.05, R * 0.95, H * 0.88);
  const hinge = at(R * 0.5, R * 0.18, H * 0.48);
  mast(steel, hinge, knee, w * 0.66, w * 0.52, 3, 0.46);
  mast(steel, knee, tip, w * 0.52, w * 0.36, 3, 0.36);
  pipe(steel, brk[0], brk[1] - 0.4, brk[2], hinge[0], hinge[1] + 0.2, hinge[2], 0.34, 6);
  // legs snapped off at its head, none alike
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + 0.4;
    const x = tip[0] + Math.cos(a) * w * 0.18;
    const z = tip[2] + Math.sin(a) * w * 0.18;
    const run = 0.3 + rnd() * 1.9;
    pipe(steel, x, tip[1] - 0.2, z, x + ox * run * 0.8 + (rnd() - 0.5) * 0.9, tip[1] + run * 0.55 - rnd(), z + oz * run * 0.8 + (rnd() - 0.5) * 0.9, 0.16, 5, 0.1);
  }
  // the platform it carried, torn half off at the break and hanging: grating bars, an edge beam, a bent rail
  const p0 = at(-R * 0.18, R * 0.5, H * CRANE_BREAK.up + 0.2);
  const p1 = at(-R * 0.52, R * 1.02, H * CRANE_BREAK.up - 2.1);
  for (let k = 0; k < 7; k++) {
    const t = (k - 3) * 0.46;
    const short = k > 4 ? rnd() * 0.5 : 0;
    plank(steel, p0[0] + ox * t, p0[1], p0[2] + oz * t, p1[0] + ox * t, p1[1] + short, p1[2] + oz * t, 0.13, 0.08);
  }
  for (const [q, y] of [[p0, 0], [p1, -0.04]] as const) plank(steel, q[0] - ox * 1.6, q[1] + y, q[2] - oz * 1.6, q[0] + ox * 1.6, q[1] + y - 0.12, q[2] + oz * 1.6, 0.22, 0.26);
  let rail: [number, number, number] | null = null;
  for (let k = 0; k <= 3; k++) {
    const t = k / 3;
    const x = p0[0] - ox * 1.55 + (p1[0] - p0[0]) * t;
    const y = p0[1] + (p1[1] - p0[1]) * t;
    const z = p0[2] - oz * 1.55 + (p1[2] - p0[2]) * t;
    const top: [number, number, number] = [x - ox * (0.2 + t * t * 0.9), y + 1 - t * 0.35, z - oz * (0.2 + t * t * 0.9)];
    pipe(steel, x, y, z, top[0], top[1], top[2], 0.07, 4);
    if (rail) pipe(steel, rail[0], rail[1], rail[2], top[0], top[1], top[2], 0.065, 4);
    rail = top;
  }
  // the jib, snapped off and run down into the sea along the course
  const elbow = at(R * 0.2, -R * 0.95, H * 0.2);
  mast(steel, brk, elbow, 1.15, 0.95, 2, 0.28);
  mast(steel, elbow, at(-R * 0.1, -R * 1.65, -1.6), 0.95, 0.7, 2, 0.24);
  // cables fallen from the head to the water
  for (const [from, to] of [[tip, at(R * 1.35, -R * 0.4, -0.6)], [knee, at(R * 0.5, R * 1.5, -0.8)], [tip, at(R * 2.4, R * 1.2, -0.5)]] as const) {
    const mid: [number, number, number] = [(from[0] + to[0]) / 2, from[1] * 0.38 + to[1] * 0.62, (from[2] + to[2]) / 2];
    pipe(steel, from[0], from[1], from[2], mid[0], mid[1], mid[2], 0.055, 4);
    pipe(steel, mid[0], mid[1], mid[2], to[0], to[1], to[2], 0.055, 4);
  }
  // round the foot: lengths of pipe stood on end and plates tipped over, all inside the footing's own round
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + rnd() * 0.6;
    const d = R * (0.5 + rnd() * 0.36);
    const x = f.x + Math.cos(a) * d;
    const z = f.z + Math.sin(a) * d;
    const lean = rnd() * TAU;
    const tall = 0.6 + rnd() * rnd() * 2.6;
    pipe(steel, x, f.y - 1.2, z, x + Math.cos(lean) * tall * 0.45, f.y + tall, z + Math.sin(lean) * tall * 0.45, 0.13 + rnd() * 0.12, 6);
    if (k % 2 === 0) plank(steel, x - Math.sin(a) * 1.1, f.y - 0.5, z + Math.cos(a) * 1.1, x + Math.sin(a) * 1.1, f.y + 0.2 + rnd() * 0.9, z - Math.cos(a) * 1.1, 1 + rnd(), 0.12, (rnd() - 0.5) * 0.8);
  }
  // torn hazard striping on the break, and the one lamp still lit, hanging off the head
  plank(out.surface('hazard'), brk[0] - ax * 0.2 - ox * 1.5, brk[1] - 0.35, brk[2] - az * 0.2 - oz * 1.5, brk[0] + ax * 0.2 + ox * 0.9, brk[1] - 0.75, brk[2] + az * 0.2 + oz * 0.9, 0.34, 0.5);
  const lamp = at(R * 1.98, R * 1.12, H * 0.82);
  pipe(steel, tip[0], tip[1], tip[2], lamp[0], lamp[1] + 0.2, lamp[2], 0.045, 4);
  out.glow(PAL.rigLamp, 3).sphere(xf(lamp[0], lamp[1], lamp[2], 0.28, 0.36, 0.28), 7, 4);
  const rubble = out.rock('basalt');
  rubble.waterY = f.y;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + rnd();
    boulder(rubble, f.x + Math.cos(a) * R * 0.66, f.y - 0.45, f.z + Math.sin(a) * R * 0.66, R * 0.34, 0.6 + rnd() * 0.5, R * 0.34, k, rnd() * 6);
  }
  foot(o, rubble, 5);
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
    // the broken mast stands in white water
    if (def.kind === 'crane') {
      const geo = boilGeometry(ctx, def.branch, def.s, def.u, def.radius * 0.55, def.radius * 2.5, 0.8, 8, 36);
      geos.push(geo);
      const churn = new THREE.Mesh(geo, shared(fx, 'foam:boil', () => createBoilFoamMaterial(fx)));
      churn.name = `obstacle:${i}:churn`;
      churn.renderOrder = 5;
      churn.userData.noMerge = true;
      churn.userData.nonSolid = true;
      group.add(churn);
      // oil burning in the break, and the glow that picks the steel out of the dark cliff behind it
      const seeds: SpriteSeed[] = [];
      for (let k = 0; k < 12; k++) {
        const out_ = def.radius * CRANE_BREAK.out + (o.rnd() - 0.5) * 2.2;
        seeds.push({ x: f.x + f.rx * Math.sign(def.u || 1) * out_ + (o.rnd() - 0.5), y: f.y + def.height * CRANE_BREAK.up - 0.4 + o.rnd() * 0.6, z: f.z + f.rz * Math.sign(def.u || 1) * out_ + (o.rnd() - 0.5), vx: 0.5, vy: 1.6 + o.rnd() * 1.8, vz: 0.25, size: 0.9 + o.rnd() * 1.2, life: 0.8 + o.rnd() * 0.7, phase: o.rnd(), seed: o.rnd() });
      }
      const geoFire = buildSprites(seeds, 5);
      geos.push(geoFire);
      const fire = spriteMesh(ctx, `obstacle:${i}:fire`, geoFire, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 });
      fire.userData.nonSolid = true;
      group.add(fire);
      const toward = -Math.sign(def.u || 1) * (def.radius + 2.6);
      ctx.lights.add({ x: f.x + f.rx * toward, y: f.y + def.height * 0.34, z: f.z + f.rz * toward, color: '#ff9a48', intensity: 520, distance: 34, pulse: () => (group.visible ? 1 : 0) });
    }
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
