/**
 * CALDERA ABYSS breakables (the course's own look for layout.destructibles; each fills the layout's box and is hidden the moment
 * `world.destroyed[i]` says it is smashed, leaving blocks of pumice floating):
 *
 *   slab     (the main loop's four) a barrier of separate shards of obsidian and basalt with gaps between them, fire low in the clefts
 *            and a small fire bowl at each corner
 *   vault    (the long thin one flush with the wall: the Obsidian Vault's door) a ridge of glossy black blades of uneven height; the
 *            fire in their faces is the secret's own clue (../secrets/obsidian.ts)
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { DestructibleDef } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { blade, boulder, MatBatch, shard } from '../art/geo';
import { LavaBatch, type LavaRow } from '../art/lava';
import { rockMaterial, objectShadows } from '../art/materials';
import { PAL } from '../common';
import { calderaFx } from '../fxKit';

/** The vault's wall is the one breakable that is much longer than it is wide. */
export const isVaultWall = (d: DestructibleDef): boolean => d.depth > d.width * 2;

const _p = new THREE.Vector3();

const baseOf = (f: TrackFrame): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);

/** How far under the water a blade's foot stands (m). */
const FOOT_M = 0.8;

/**
 * A barrier of the main line: two staggered ranks of separate shards of obsidian and basalt, every one its own height and lean, with
 * gaps of sky and water between them, blocks of broken rock heaped round their feet and a small fire bowl at each corner.
 */
function slab(ctx: BuildContext, def: DestructibleDef, f: TrackFrame, i: number, batch: MatBatch, lava: LavaBatch): void {
  const rnd = ctx.rng(`caldera:slab:${i}`);
  const W = def.width;
  const H = def.height;
  const D = def.depth;
  const base = baseOf(f);
  const at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 =>
    new THREE.Matrix4().multiplyMatrices(base, xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
  const world = (x: number, y: number, z: number): [number, number, number] => { _p.set(x, y, z).applyMatrix4(base); return [_p.x, _p.y, _p.z]; };
  const glass = batch.of(rockMaterial(ctx, 'obsidian'), f.y);
  // (one material per barrier on the lower presets: a draw each. Basalt, not pale pumice: a pale face under the barrier's own lamp
  // read as a flat pink paper triangle)
  const stone = ctx.quality === 'medium' || ctx.quality === 'low' ? glass : batch.of(rockMaterial(ctx, 'basalt'), f.y);
  const n = Math.max(3, Math.round(W / 1.75));
  const pitch = W / n;
  const tallest = Math.floor(rnd() * n);
  for (const rank of [-1, 1] as const) {
    const count = rank < 0 ? n : n - 1;
    for (let k = 0; k < count; k++) {
      const x = -W / 2 + (k + (rank < 0 ? 0.5 : 1)) * pitch + (rnd() - 0.5) * 0.25;
      const h = rank < 0 && k === tallest ? H : H * (rank < 0 ? 0.5 + rnd() * 0.42 : 0.34 + rnd() * 0.58);
      const half = pitch * (0.4 + rnd() * 0.14);
      // a shard's broad face is its -x side: turned to look up or down the course
      (ctx.quality === 'low' || ctx.quality === 'medium' ? blade : shard)((k + (rank > 0 ? 1 : 0)) % 3 === 1 ? stone : glass,
        at(x, -FOOT_M, rank * D * 0.2 + (rnd() - 0.5) * 0.2, D * (0.17 + rnd() * 0.08), h + FOOT_M, half, rank * (Math.PI / 2) + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.2), Math.floor(rnd() * 4));
    }
  }
  // splinters leaning out at the ends
  for (const end of ctx.quality === 'low' ? [] : [-1, 1] as const) {
    blade(glass, at(end * (W / 2 - 0.55), -FOOT_M, (rnd() - 0.5) * D * 0.3, 0.42, H * (0.3 + rnd() * 0.2) + FOOT_M, 0.42, rnd() * 6, 0, -end * (0.2 + rnd() * 0.16)), Math.floor(rnd() * 4));
  }
  const heaped = ctx.quality === 'low' ? 5 : 9;
  for (let k = 0; k < heaped; k++) {
    const x = (rnd() - 0.5) * (W - 1.4);
    boulder(k % 3 === 0 ? glass : stone, ...world(x, 0.05 + rnd() * 0.15, (k % 2 ? 1 : -1) * D * (0.26 + rnd() * 0.12)), 0.45 + rnd() * 0.35, 0.32 + rnd() * 0.3, 0.42, k, rnd() * 6);
  }
  // fire low in the clefts between the blades
  for (let k = 1; k < n; k++) {
    const x = -W / 2 + k * pitch;
    const rows: LavaRow[] = [];
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const z = (rnd() - 0.5) * 0.3;
      const p = world(x + (rnd() - 0.5) * 0.22, 0.02 + t * (0.7 + (k % 3) * 0.35), z);
      const q = world(x + 0.16 * (1 - t * 0.7), 0.02 + t * (0.7 + (k % 3) * 0.35), z);
      rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: 0, sz: q[2] - p[2], along: s * 0.5 + k * 3, heat: 0.95 - t * 0.35 });
    }
    lava.ribbon(rows, 3, 1);
  }
  // the warning: a small fire bowl on a stump at each corner, never a bar or a sign
  const flame = batch.of(ctx.materials.emissive(PAL.arrow, 2.7));
  for (const side of [-1, 1] as const) {
    for (const face of [-1, 1] as const) {
      const x = side * (W / 2 - 0.34);
      const z = face * (D / 2 - 0.3);
      glass.cyl(at(x, -0.5, z), 0.34, 0.22, 1.55, 6, 'none');
      glass.cyl(at(x, 1.05, z), 0.2, 0.46, 0.32, 7, 'bottom');
      const few = ctx.quality === 'low';
      flame.sphere(at(x, 1.45, z, 0.27, 0.36, 0.27), few ? 5 : 6, few ? 3 : 4);
      if (!few) flame.sphere(at(x + 0.05, 1.78, z - 0.04, 0.11, 0.2, 0.11), 5, 3);
    }
  }
}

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
  calderaFx(ctx);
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
