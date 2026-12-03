/**
 * CALDERA ABYSS breakables (the course's own look for layout.destructibles; each fills the layout's box and is hidden the moment
 * `world.destroyed[i]` says it is smashed, leaving blocks of pumice floating):
 *
 *   slab     (the main loop's four) one connected wall of dark glass with a broken crest, faced with fitted plates of rough rock, lava
 *            in the cracks between them, a clear amber band across its middle on both faces and an iron torch basket on each end
 *   vault    (the long thin one flush with the wall: the Obsidian Vault's door) a ridge of glossy black blades of uneven height; the
 *            fire in their faces is the secret's own clue (../secrets/obsidian.ts)
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { DestructibleDef } from '../../../../core/types';
import { type GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { blade, boulder, MatBatch, pipe } from '../art/geo';
import { LavaBatch, type LavaRow } from '../art/lava';
import { rockMaterial, objectShadows } from '../art/materials';
import { PAL } from '../common';
import { buildSprites, calderaFx, createFlameMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';

/** The vault's wall is the one breakable that is much longer than it is wide. */
export const isVaultWall = (d: DestructibleDef): boolean => d.depth > d.width * 2;

const _p = new THREE.Vector3();

const baseOf = (f: TrackFrame): THREE.Matrix4 => new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);

/** The band across a breakable: a saturated amber, deeper than the marker lamps' pale one. */
const BAND_AMBER = '#ff9526';

/** How far under the water a blade's foot stands (m). */
const FOOT_M = 0.8;

/**
 * A small iron torch basket standing on (x, y, z): a pan, five flared bars under a hoop, a bed of coals and the seeds of its flames.
 * Nothing of it is a ball of light.
 */
function torchBasket(iron: GeoBuilder, coals: GeoBuilder, x: number, y: number, z: number, flames: SpriteSeed[], rnd: () => number): void {
  iron.cylAt(x, y, z, 0.17, 0.26, 0.13, 6, 'both');
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pipe(iron, x + c * 0.22, y + 0.1, z + s * 0.22, x + c * 0.43, y + 0.74, z + s * 0.43, 0.045, 4, 0.025);
  }
  iron.cylAt(x, y + 0.42, z, 0.35, 0.37, 0.07, 8, 'none');
  coals.cylAt(x, y + 0.13, z, 0.19, 0.3, 0.2, 6, 'top');
  for (let i = 0; i < 9; i++) {
    flames.push({ x: x + (rnd() - 0.5) * 0.24, y: y + 0.42, z: z + (rnd() - 0.5) * 0.24, vx: 0.15 + rnd() * 0.25, vy: 0.9 + rnd() * 1.1, vz: 0.05 + rnd() * 0.15, size: 0.46 + rnd() * 0.4, life: 0.55 + rnd() * 0.5, phase: rnd(), seed: rnd() });
  }
}

/**
 * A barrier of the main line: one connected wall of dark volcanic glass with a broken crest, faced on both sides with fitted plates of
 * rough rock whose joints glow, a clear amber band across its middle (it breaks: drive through), blocks heaped at its foot and a torch
 * basket on each end.
 */
function slab(ctx: BuildContext, def: DestructibleDef, f: TrackFrame, i: number, batch: MatBatch, lava: LavaBatch, flames: SpriteSeed[]): void {
  const rnd = ctx.rng(`caldera:slab:${i}`);
  const W = def.width;
  const H = def.height;
  const D = def.depth;
  const base = baseOf(f);
  const at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, yaw = 0, pitch = 0, roll = 0): THREE.Matrix4 =>
    new THREE.Matrix4().multiplyMatrices(base, xf(x, y, z, sx, sy, sz, yaw, pitch, roll));
  const world = (x: number, y: number, z: number): [number, number, number] => { _p.set(x, y, z).applyMatrix4(base); return [_p.x, _p.y, _p.z]; };
  const lean = ctx.quality === 'medium' || ctx.quality === 'low';
  const glass = batch.of(rockMaterial(ctx, 'obsidian'), f.y);
  // (one material per barrier on the lean presets: a draw each. Basalt plates, not pale pumice: a pale face under the barrier's own
  // lamp read as flat pink paper)
  const stone = lean ? glass : batch.of(rockMaterial(ctx, 'basalt'), f.y);
  const cols = Math.max(3, Math.round(W / 2.2));
  const pitch = W / cols;
  const thick = Math.min(1.3, Math.max(0.6, D * 0.46));
  // the broken crest: a height at every joint and a notch or a horn between
  const joints: number[] = [];
  for (let k = 0; k <= cols; k++) joints.push(H * (k === 0 || k === cols ? 0.56 + rnd() * 0.12 : 0.55 + rnd() * 0.3));
  const peaks: number[] = [];
  const tallest = Math.floor(rnd() * cols);
  for (let k = 0; k < cols; k++) peaks.push(H * (k === tallest ? 1.02 : 0.62 + rnd() * 0.36));
  const outline: number[] = [-W / 2, -FOOT_M, W / 2, -FOOT_M];
  for (let k = cols; k >= 0; k--) {
    outline.push(-W / 2 + k * pitch + (k === 0 || k === cols ? 0 : (rnd() - 0.5) * 0.4), joints[k]!);
    if (k > 0) outline.push(-W / 2 + (k - 0.5) * pitch + (rnd() - 0.5) * pitch * 0.4, peaks[k - 1]!);
  }
  glass.prism(at(0, 0, 0), outline, thick);
  const band = H * 0.43;
  const BAND_HALF = 0.2;
  // (burning at a lamp's strength the band bloomed to a white neon strip: at this it stays saturated amber and still reads far off)
  const amber = batch.of(ctx.materials.emissive(BAND_AMBER, 1.45));
  const jitter: number[] = [];
  for (let k = 0; k <= cols; k++) jitter.push((k % 2 === 0 ? 1 : -1) * (0.06 + rnd() * 0.12));
  for (const face of [-1, 1] as const) {
    const z = face * (thick / 2 + 0.08);
    for (let k = 0; k < cols; k++) {
      const x0 = -W / 2 + k * pitch + 0.13;
      const x1 = x0 + pitch - 0.26;
      const y0 = band + jitter[k]!;
      const y1 = band + jitter[k + 1]!;
      const j = (): number => (rnd() - 0.5) * 0.42;
      // the plate under the band and the one over it, each its own cut and standing out its own amount
      stone.prism(at(0, 0, z + face * rnd() * 0.07), [x0 + j(), -FOOT_M, x1 + j(), -FOOT_M, x1 + j() * 0.6, y1 - BAND_HALF - 0.05 + j() * 0.3, (x0 + x1) / 2 + j(), (y0 + y1) / 2 - BAND_HALF - 0.04 - rnd() * 0.14, x0 + j() * 0.6, y0 - BAND_HALF - 0.05 + j() * 0.3], 0.18 + rnd() * 0.1);
      const topL = Math.min(joints[k]!, peaks[k]!) - 0.14 - rnd() * 0.2;
      const topR = Math.min(joints[k + 1]!, peaks[k]!) - 0.14 - rnd() * 0.2;
      stone.prism(at(0, 0, z + face * rnd() * 0.07), [x0 + j() * 0.6, y0 + BAND_HALF + 0.05, (x0 + x1) / 2 + j(), (y0 + y1) / 2 + BAND_HALF + 0.07 + rnd() * 0.16, x1 + j() * 0.6, y1 + BAND_HALF + 0.05, x1 + j(), topR, (x0 + x1) / 2 + j(), (topL + topR) / 2 + rnd() * 0.22, x0 + j(), topL], 0.16 + rnd() * 0.1);
      // the amber band runs unbroken through the whole face, kinked at every joint and half way between, thicker and thinner
      const mid = (y0 + y1) / 2 + (rnd() - 0.5) * 0.24;
      for (const [xa, ya, yb] of [[-W / 2 + k * pitch, y0, mid], [-W / 2 + (k + 0.5) * pitch, mid, y1]] as const) {
        const run = Math.hypot(pitch / 2, yb - ya);
        amber.add(unitBox(), at(xa + pitch / 4, (ya + yb) / 2, face * (thick / 2 + 0.07), run + 0.07, BAND_HALF * (1.05 + rnd() * 0.75), 0.1, 0, 0, Math.atan2(yb - ya, pitch / 2)));
      }
    }
    // lava in the upright joints, from the water to the crest
    for (let k = 1; k < cols; k++) {
      const x = -W / 2 + k * pitch;
      const rows: LavaRow[] = [];
      const top = Math.min(joints[k]!, H) * (0.62 + rnd() * 0.3);
      let drift = 0;
      for (let s = 0; s <= 5; s++) {
        const t = s / 5;
        drift = s === 0 ? 0 : Math.max(-0.16, Math.min(0.16, drift + (rnd() - 0.5) * 0.2));
        const wide = 0.12 * (1 - t * 0.7) * (0.6 + rnd() * 0.8);
        const p = world(x + drift, -0.05 + t * top, face * (thick / 2 + 0.05));
        const q = world(x + drift + wide, -0.05 + t * top, face * (thick / 2 + 0.05));
        rows.push({ x: p[0], y: p[1], z: p[2], sx: q[0] - p[0], sy: 0, sz: q[2] - p[2], along: s * 0.5 + k * 3 + face, heat: 0.95 - t * 0.35 });
      }
      lava.ribbon(rows, 3, 1);
    }
  }
  // splinters leaning out at the ends
  for (const end of ctx.quality === 'low' ? [] : [-1, 1] as const) {
    blade(glass, at(end * (W / 2 - 0.35), -FOOT_M, (rnd() - 0.5) * D * 0.3, 0.38, H * (0.42 + rnd() * 0.2) + FOOT_M, 0.38, rnd() * 6, 0, -end * (0.18 + rnd() * 0.16)), Math.floor(rnd() * 4));
  }
  // rock jammed against both ends, so the wall seen at a slant has no square edge
  for (const end of [-1, 1] as const) {
    boulder(stone, ...world(end * (W / 2 - 0.12), H * (0.12 + rnd() * 0.1), (rnd() - 0.5) * thick * 0.5), 0.34 + rnd() * 0.14, H * (0.22 + rnd() * 0.08), thick * (0.56 + rnd() * 0.16), Math.floor(rnd() * 4), rnd() * 6, end * 0.22);
    boulder(glass, ...world(end * (W / 2 - 0.2), H * (0.42 + rnd() * 0.1), (rnd() - 0.5) * thick * 0.4), 0.28, H * 0.16, thick * 0.56, Math.floor(rnd() * 4), rnd() * 6, -end * 0.3);
  }
  const heaped = ctx.quality === 'low' ? 5 : 8;
  for (let k = 0; k < heaped; k++) {
    const x = (rnd() - 0.5) * (W - 1.4);
    boulder(k % 3 === 0 ? glass : stone, ...world(x, 0.02 + rnd() * 0.12, (k % 2 ? 1 : -1) * D * (0.28 + rnd() * 0.12)), 0.4 + rnd() * 0.35, 0.28 + rnd() * 0.28, 0.38, k, rnd() * 6);
  }
  // an iron torch on each end of the crest
  const iron = batch.of(ctx.materials.surface('rustSteel'));
  for (const end of [-1, 1] as const) {
    const top = end < 0 ? joints[0]! : joints[cols]!;
    const p = world(end * (W / 2 - 0.42), top - 0.1, 0);
    // (the coals burn in the band's own amber: one draw a barrier saved)
    torchBasket(iron, amber, p[0], p[1], p[2], flames, rnd);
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
  const fx = calderaFx(ctx);
  const entries: Entry[] = [];
  const batches: MatBatch[] = [];
  const geos: THREE.BufferGeometry[] = [];
  ctx.layout.destructibles.forEach((def, i) => {
    const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
    const batch = new MatBatch();
    const lava = new LavaBatch();
    const flames: SpriteSeed[] = [];
    batches.push(batch);
    if (isVaultWall(def)) vaultWall(ctx, def, f, i, batch);
    else slab(ctx, def, f, i, batch, lava, flames);
    const group = batch.flush(`destructible:${i}:${def.kind}`, objectShadows(ctx));
    if (flames.length > 0) {
      const geo = buildSprites(flames, 4);
      geos.push(geo);
      const fire = spriteMesh(ctx, `destructible:${i}:${def.kind}:fire`, geo, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 });
      fire.userData.nonSolid = true;
      group.add(fire);
    }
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
