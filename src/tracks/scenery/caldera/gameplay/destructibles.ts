/**
 * CALDERA ABYSS breakables (the course's own look for layout.destructibles; each fills the layout's box and is hidden the moment
 * `world.destroyed[i]` says it is smashed, leaving blocks of pumice floating):
 *
 *   slab     (the main loop's four) a crust of broken plates, black glass and rough basalt, stood up at their own leans in a bank of
 *            rubble, one jagged amber fracture running through them from end to end with forks of fire off it
 *   vault    (the long thin one flush with the wall: the Obsidian Vault's door) a ridge of glossy black blades of uneven height; the
 *            fire in their faces is the secret's own clue (../secrets/obsidian.ts)
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { DestructibleDef } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { blade, boulder, MatBatch } from '../art/geo';
import { LavaBatch, type LavaRow } from '../art/lava';
import { rockMaterial, objectShadows } from '../art/materials';
import { PAL } from '../common';

/** The vault's wall is the one breakable that is much longer than it is wide. */
export const isVaultWall = (d: DestructibleDef): boolean => d.depth > d.width * 2;

const _p = new THREE.Vector3();

const baseOf = (f: TrackFrame): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);

/** The fire in a breakable's fractures: a saturated amber, deeper than the marker lamps' pale one. */
const BAND_AMBER = '#ff9526';

/** How far under the water a blade's foot stands (m). */
const FOOT_M = 0.8;

/**
 * A barrier of the main line: a thin crust of broken plates, black glass and rough basalt, stood up in the water at their own leans
 * with slits of sky between their heads, one jagged fracture of amber running through them all from end to end (it breaks: drive
 * through) with forks of fire off it, and their feet buried in a ragged bank of rubble. No frame, no ruled band, nothing square.
 */
function slab(ctx: BuildContext, def: DestructibleDef, f: TrackFrame, i: number, batch: MatBatch, lava: LavaBatch): void {
  const rnd = ctx.rng(`caldera:slab:${i}`);
  const W = def.width;
  const H = def.height;
  const D = def.depth;
  const base = baseOf(f);
  const lean = ctx.quality === 'medium' || ctx.quality === 'low';
  const glass = batch.of(rockMaterial(ctx, 'obsidian'), f.y);
  // (one rock material per barrier on the lean presets: a draw each)
  const stone = lean ? glass : batch.of(rockMaterial(ctx, 'basalt'), f.y);
  // (burning at a lamp's strength a fracture bloomed to a white neon strip: at this it stays saturated amber and still reads far off)
  const amber = batch.of(ctx.materials.emissive(BAND_AMBER, 1.3));
  const count = Math.max(4, Math.round(W / 1.4));
  const pitch = W / count;
  const tallest = 1 + Math.floor(rnd() * (count - 2));
  /** Height of the running fracture where it crosses from one plate to the next (m over the water). */
  let join = H * (0.2 + rnd() * 0.14);
  for (let k = 0; k < count; k++) {
    const end = k === 0 ? -1 : k === count - 1 ? 1 : 0;
    const w = pitch * (1.04 + rnd() * 0.34);
    const h = H * (k === tallest ? 1.02 : end ? 0.4 + rnd() * 0.18 : (k % 2 ? 0.52 : 0.68) + rnd() * 0.24);
    const thick = 0.34 + rnd() * 0.3;
    const x = -W / 2 + (k + 0.5) * pitch - end * (w - pitch) * 0.5;
    const z = ((k % 2) * 2 - 1) * (0.12 + rnd() * 0.2) * Math.min(2, D * 0.6);
    // the end plates sag outward, the rest stand every which way
    const roll = -end * (0.12 + rnd() * 0.16) + (end ? 0 : (rnd() - 0.5) * 0.3);
    const pitchOver = (rnd() - 0.5) * 0.24;
    const m = new THREE.Matrix4().multiplyMatrices(base, xf(x, 0, z, 1, 1, 1, (rnd() - 0.5) * 0.34, pitchOver, roll));
    const l = -w / 2;
    const r = w / 2;
    const shoulderL = h * (0.55 + rnd() * 0.25);
    const shoulderR = h * (0.5 + rnd() * 0.3);
    const peak = (rnd() - 0.5) * w * 0.5;
    const outline = [
      l * 0.92, -FOOT_M, r * 0.9, -FOOT_M, r * (0.94 + rnd() * 0.12), shoulderR * 0.46, r * (0.7 + rnd() * 0.14), shoulderR,
      peak + w * 0.18, h * (0.66 + rnd() * 0.14), peak, h, peak - w * 0.13, h * (0.7 + rnd() * 0.12),
      l * (0.52 + rnd() * 0.2), shoulderL * (1.02 + rnd() * 0.1), l * (0.98 + rnd() * 0.1), shoulderL * 0.72, l * 0.86, shoulderL * 0.3,
    ];
    const g = k % 2 ? stone : glass;
    g.prism(m, outline, thick);
    const next = H * (0.16 + rnd() * 0.36);
    const from = Math.min(join, shoulderL * 0.8);
    const to = Math.min(next, shoulderR * 0.8);
    join = next;
    const kink = Math.min(h * 0.62, Math.max(0.25, (from + to) / 2 + (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.65)));
    // (its corners fall at their own places across each plate, with a short back-step: no row of like zigzags)
    const bend = (rnd() - 0.5) * w * 0.42;
    const run: ReadonlyArray<readonly [number, number]> = [
      [l * 0.86, from], [bend - w * (0.1 + rnd() * 0.14), from + (kink - from) * (0.35 + rnd() * 0.3) + (rnd() - 0.5) * 0.4], [bend, kink],
      [bend + w * (0.04 + rnd() * 0.16), kink - 0.14 - rnd() * 0.42], [r * 0.86, to],
    ];
    for (const face of [-1, 1] as const) {
      const fz = face * (thick / 2 + 0.025);
      for (let n = 0; n + 1 < run.length; n++) {
        const [x0, y0] = run[n]!;
        const [x1, y1] = run[n + 1]!;
        const len = Math.hypot(x1 - x0, y1 - y0);
        amber.add(unitBox(), new THREE.Matrix4().multiplyMatrices(m, xf((x0 + x1) / 2, (y0 + y1) / 2, fz, len + 0.04, 0.045 + rnd() * rnd() * 0.15, 0.07, 0, 0, Math.atan2(y1 - y0, x1 - x0))));
      }
      // forks of fire running off it, up toward the head of the plate and down into the sea
      for (const [at, up] of [[2, true], [3, false]] as const) {
        if (!up && lean) continue;
        const [sx, sy] = run[at]!;
        const reach = up ? Math.max(0.4, h * 0.88 - sy) * (0.55 + rnd() * 0.45) : -(sy + 0.25);
        const rows: LavaRow[] = [];
        let drift = sx;
        for (let n = 0; n <= 4; n++) {
          const t = n / 4;
          drift = Math.max(l * 0.62, Math.min(r * 0.62, drift + (n === 0 ? 0 : (rnd() - 0.5) * 0.38)));
          const wide = 0.1 * (1 - t * 0.75) * (0.65 + rnd() * 0.7);
          const p = _p.set(drift, sy + reach * t, fz).applyMatrix4(m).clone();
          const q = _p.set(drift + wide, sy + reach * t, fz).applyMatrix4(m);
          rows.push({ x: p.x, y: p.y, z: p.z, sx: q.x - p.x, sy: q.y - p.y, sz: q.z - p.z, along: t * 3 + k * 5 + face * 7 + at, heat: 0.98 - t * 0.4 });
        }
        lava.ribbon(rows, 3, 1);
      }
    }
    // a splinter standing in the slit to its neighbour
    if (k > 0 && ctx.quality !== 'low') blade(glass, new THREE.Matrix4().multiplyMatrices(base, xf(x - pitch * 0.5, -FOOT_M, -z * 0.8, 0.26, H * (0.18 + rnd() * 0.26) + FOOT_M, 0.26, rnd() * 6, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4)), k);
  }
  // the bank of broken crust they are stood up in: unlike lumps along both faces and past both ends, some barely awash
  const world = (x: number, y: number, z: number): [number, number, number] => { _p.set(x, y, z).applyMatrix4(base); return [_p.x, _p.y, _p.z]; };
  const heaped = ctx.quality === 'low' ? 9 : 16;
  for (let k = 0; k < heaped; k++) {
    const x = -W / 2 + ((k + 0.5) / heaped) * W + (rnd() - 0.5) * 0.7;
    const size = 0.28 + rnd() * rnd() * 0.62;
    boulder(k % 3 === 0 ? glass : stone, ...world(Math.max(-W / 2, Math.min(W / 2, x)), -0.12 + rnd() * 0.24, (k % 2 ? 1 : -1) * D * (0.18 + rnd() * 0.24)), size * 1.25, size * (0.5 + rnd() * 0.5), size, k, rnd() * 6, (rnd() - 0.5) * 0.6);
  }
}

let box: THREE.BufferGeometry | null = null;
const unitBox = (): THREE.BufferGeometry => (box ??= new THREE.BoxGeometry(1, 1, 1));

/** One blade of the vault's wall: where it stands in the box (local frame) and how it is cut. */
export interface VaultBlade { m: THREE.Matrix4; sx: number; sz: number; h: number; variant: number }

/** The blades of the Obsidian Vault's wall, front rank (pure: the secret's own fire lies on their faces, ../secrets/obsidian.ts). */
export function vaultBlades(ctx: BuildContext, def: DestructibleDef, f: TrackFrame): VaultBlade[] {
  const rnd = ctx.rng('caldera:vaultBlades');
  const W = def.width;
  const H = def.height;
  const D = def.depth;
  const base = baseOf(f);
  const n = Math.max(6, Math.round(D / 2.15));
  const out: VaultBlade[] = [];
  for (let k = 0; k < n; k++) {
    // the wall breaks down toward both ends, so seen end-on it is a ridge of blades and not the face of a box
    const ended = Math.min(1, 0.6 + Math.min(k, n - 1 - k) * 0.14);
    const h = (k % 5 === 2 ? H * 1.04 : H * (0.56 + rnd() * 0.38)) * ended;
    const sx = W * (0.3 + rnd() * 0.12) * (0.7 + ended * 0.3);
    const sz = (D / n) * (0.46 + rnd() * 0.12);
    const z = -D / 2 + ((k + 0.5) * D) / n + (rnd() - 0.5) * 0.3;
    const local = xf((rnd() - 0.5) * W * 0.18, -FOOT_M, z, sx, h + FOOT_M, sz, (rnd() - 0.5) * 0.28, (rnd() - 0.5) * 0.14, (rnd() - 0.5) * 0.1);
    out.push({ m: new THREE.Matrix4().multiplyMatrices(base, local), sx, sz, h, variant: Math.floor(rnd() * 4) });
  }
  return out;
}

function vaultWall(ctx: BuildContext, def: DestructibleDef, f: TrackFrame, i: number, batch: MatBatch): void {
  const rnd = ctx.rng(`caldera:vault:${i}`);
  const W = def.width;
  const H = def.height;
  const D = def.depth;
  const base = baseOf(f);
  const glass = batch.of(rockMaterial(ctx, 'obsidian'), f.y);
  const pumice = ctx.quality === 'medium' || ctx.quality === 'low' ? glass : batch.of(rockMaterial(ctx, 'ash'), f.y);
  const front = vaultBlades(ctx, def, f);
  for (const b of front) blade(glass, b.m, b.variant);
  const at = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, pitch = 0, roll = 0): THREE.Matrix4 =>
    new THREE.Matrix4().multiplyMatrices(base, xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
  // a lower rank behind, standing in the gaps, and blocks heaped along the water's foot
  const n = front.length;
  for (let k = 0; k < n - 1; k++) {
    const z = -D / 2 + ((k + 1) * D) / n;
    blade(k % 4 === 1 ? pumice : glass, at(W * 0.26, -FOOT_M, z + (rnd() - 0.5) * 0.4, W * 0.22, H * (0.36 + rnd() * 0.36) + FOOT_M, (D / n) * 0.5, rnd() * 0.8 - 0.4, (rnd() - 0.5) * 0.18, (rnd() - 0.5) * 0.18), k);
    if (ctx.quality !== 'low') boulder(k % 2 ? pumice : glass, ..._p.set(-W * 0.34, 0.08, z).applyMatrix4(base).toArray(), 0.34 + rnd() * 0.22, 0.3 + rnd() * 0.3, 0.5 + rnd() * 0.3, k, rnd() * 6);
  }
  // splinters standing out of each end at their own angles
  for (const end of [-1, 1] as const) {
    for (let k = 0; k < 3; k++) {
      blade(glass, at((k / 2 - 0.5) * W * 0.6, -FOOT_M, end * (D / 2 - 0.5 - rnd() * 0.5), 0.34, H * (0.34 + rnd() * 0.34) + FOOT_M, 0.34, rnd() * 6, end * (0.12 + rnd() * 0.2), (rnd() - 0.5) * 0.4), k);
    }
  }
}

function debris(ctx: BuildContext, def: DestructibleDef, f: TrackFrame, i: number, batch: MatBatch): void {
  const rnd = ctx.rng(`caldera:debris:${i}`);
  const pumice = batch.of(rockMaterial(ctx, 'ash'), -1000);
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  for (let k = 0; k < 12; k++) {
    const lx = (rnd() - 0.5) * def.width * 0.9;
    const lz = (rnd() - 0.5) * Math.max(def.depth, 2.6) * 0.9;
    const r = 0.3 + rnd() * 0.45;
    boulder(pumice, f.x + lx * c + lz * s, f.y + 0.04, f.z - lx * s + lz * c, r * 1.3, r * 0.5, r, k, rnd() * 6, (rnd() - 0.5) * 0.4);
  }
}

interface Entry { group: THREE.Group; debris: THREE.Group; phase: number }

export const buildCalderaDestructibles: SceneryModule = (ctx) => {
  const entries: Entry[] = [];
  const batches: MatBatch[] = [];
  const geos: THREE.BufferGeometry[] = [];
  ctx.layout.destructibles.forEach((def, i) => {
    const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
    const batch = new MatBatch();
    const lava = new LavaBatch();
    batches.push(batch);
    if (isVaultWall(def)) vaultWall(ctx, def, f, i, batch);
    else slab(ctx, def, f, i, batch, lava);
    const group = batch.flush(`destructible:${i}:${def.kind}`, objectShadows(ctx));
    const mesh = lava.mesh(ctx, `destructible:${i}:${def.kind}:joints`, 'crack');
    if (mesh) { group.add(mesh); geos.push(mesh.geometry); }
    ctx.root.add(group);
    const wreckage = new MatBatch();
    batches.push(wreckage);
    debris(ctx, def, f, i, wreckage);
    const dg = wreckage.flush(`destructible:${i}:debris`, false);
    dg.visible = false;
    ctx.root.add(dg);
    entries.push({ group, debris: dg, phase: i * 1.7 });
    // a warm lamp over each barrier, out the moment it is smashed
    if (!isVaultWall(def)) ctx.lights.add({ x: f.x, y: f.y + def.height + 1.4, z: f.z, color: PAL.arrow, intensity: 160, distance: 22, pulse: () => (group.visible ? 1 : 0) });
  });
  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const gone = world !== null && world.destroyed[i] === 1;
        if (e.group.visible === gone) e.group.visible = !gone;
        if (e.debris.visible !== gone) e.debris.visible = gone;
        if (gone) e.debris.position.y = 0.06 * Math.sin(time * 1.8 + e.phase);
      }
    },
    dispose() {
      for (const e of entries) { e.group.removeFromParent(); e.debris.removeFromParent(); }
      for (const b of batches) b.dispose();
      for (const g of geos) g.dispose();
    },
  };
  ctx.addDynamic(part);
};
