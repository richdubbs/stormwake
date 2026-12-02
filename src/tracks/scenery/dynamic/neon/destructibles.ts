/**
 * Neon destructibles: breakable things filling the physics box (width x height x depth, base at the surface). A
 * destructible has one of five SKINS, chosen from the layout by destructibleSkin():
 *
 *   lattice    the glass-slat crystal lattice every other smashable has (the default)
 *   panel      the cracked parapet panel of the Rabbit Hole: a stone parapet with a spiral pocket watch painted on both
 *              faces and a lightning crack down it, across a doorway in the wall (secret A)
 *   membrane   the Pearl's pearly membrane: a pale iridescent lens with magenta veins in a thin cyan frame (secret F)
 *   petal      a closed lotus bud: five upright petals, pink at the foot to gold at the tips (the lotus lift's cache)
 *   mirror     stained-glass shards in lead (the rose window and the bell tower's caches, and any smashable in the Mirror World)
 *
 * Each skin is ONE InstancedMesh (its geometry is built for the first def that uses it and scaled per instance), and all
 * the shards the destroyed ones leave are a second InstancedMesh shared by every skin: two draw calls for a layout with
 * only lattices, one more per other skin it uses. Hidden when world.destroyed[i] === 1. Rafts and floating shards ride the
 * waves (../floating). Nothing here moves or changes brightness on its own: a fake wall does not breathe. update() allocates
 * nothing.
 */
import * as THREE from 'three/webgpu';
import type { DestructibleDef, TrackLayout } from '../../../../core/types';
import { RIDE_RIDES } from '../../../layouts/ride/landmarks';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { FloatSet } from '../floating';
import { Owner, createInstanced } from '../gameplayKit';
import { NEON, NeonGeo, acquireNeonMaterial, type Vec3 } from './neonKit';

export const SHARDS_PER_PROP = 8;

export type DestructibleSkin = 'lattice' | 'panel' | 'petal' | 'mirror' | 'membrane';
export const DESTRUCTIBLE_SKINS: readonly DestructibleSkin[] = ['lattice', 'panel', 'petal', 'mirror', 'membrane'];

const rideRange = (id: string): readonly [number, number] => {
  const ride = RIDE_RIDES.find((r) => r.id === id);
  return ride ? [ride.s0, ride.s1] : [Infinity, -Infinity];
};

/**
 * The skin of a destructible, from the layout alone.
 *  - On a hidden route: a smashable on a route that has a child route (`secret.parent` points back at it: the Heart Chamber
 *    and its Pearl), or on the child itself, is the Pearl's membrane; a route whose secret names a mirror gets mirror
 *    shards; a lotus route petals; the Rabbit Hole a panel.
 *  - On a parent branch: a smashable standing in the doorway window of a hidden route, on the doorway's side, is that
 *    route's false wall: a panel.
 *  - On Synesthesia Rapids' main loop only: the Lotus Lift's cache is a bud, the Rose Window's and the Bell Tower's are glass.
 *  - Anything else: the lattice.
 */
export function destructibleSkin(layout: TrackLayout, def: DestructibleDef): DestructibleSkin {
  const secret = layout.branches[def.branch]?.secret;
  if (secret) {
    const key = `${secret.id} ${secret.name}`.toLowerCase();
    const hasChild = layout.branches.some((b) => b.secret?.parent === def.branch);
    if (secret.parent !== undefined || hasChild || /pearl|membrane/.test(key)) return 'membrane';
    if (/mirror/.test(key)) return 'mirror';
    if (/lotus|bloom|crown|petal/.test(key)) return 'petal';
    if (/rabbit|panel/.test(key)) return 'panel';
    return 'lattice';
  }
  for (const b of layout.branches) {
    const d = b.doorway;
    if (!d || !b.secret || (b.secret.parent ?? 0) !== def.branch) continue;
    if (def.s >= d.s0 - 4 && def.s <= d.s1 + 4 && Math.sign(def.u) === d.side) return 'panel';
  }
  if (layout.id === 'synesthesia' && def.branch === 0) {
    const [l0, l1] = rideRange('lotusLift');
    if (def.s >= l0 && def.s <= l1) return 'petal';
    const [g0] = rideRange('roseWindow');
    const [, g1] = rideRange('bellTower');
    if (def.s >= g0 && def.s <= g1) return 'mirror';
  }
  return 'lattice';
}

// ───────────────────────────── the lattice ─────────────────────────────

/** Unit lattice: x, z in [-0.5, 0.5], y from just under the water to exactly 1. */
function buildLattice(): THREE.BufferGeometry {
  const g = new NeonGeo();
  // glass slats of uneven height: reads as something you can break, unlike the solid crystal obstacles
  const tops = [0.86, 0.97, 0.78, 0.92, 0.82];
  const w = 1 / tops.length;
  tops.forEach((top, i) => {
    const x0 = -0.5 + i * w + 0.018;
    const x1 = -0.5 + (i + 1) * w - 0.018;
    g.box(x0, x1, 0.04, top, -0.24, 0.24, i % 2 ? NEON.deep : NEON.violet, i % 2 ? 0.55 : 0.16);
  });
  for (const z of [-0.46, 0.46]) {
    g.box(-0.5, 0.5, 0.93, 1, z - 0.04, z + 0.04, NEON.cyan, 1.35);
    g.box(-0.5, 0.5, -0.02, 0.09, z - 0.04, z + 0.04, NEON.teal, 0.9);
    for (const x of [-0.485, 0, 0.485]) g.box(x - 0.015, x + 0.015, 0, 0.93, z - 0.04, z + 0.04, NEON.magenta, 1.05);
    // crossed braces
    for (const dir of [-1, 1]) {
      const bar = (x: number, y: number): Vec3[] => [
        [x, y - 0.025, z - 0.025], [x, y + 0.025, z - 0.025], [x, y + 0.025, z + 0.025], [x, y - 0.025, z + 0.025],
      ];
      g.hexa(bar(-0.47, dir > 0 ? 0.1 : 0.9), bar(0.47, dir > 0 ? 0.9 : 0.1), NEON.magenta, 0.8);
    }
  }
  // floats
  for (const x of [-0.36, 0.36]) g.box(x - 0.11, x + 0.11, -0.15, 0.02, -0.5, 0.5, NEON.ink, 0.1);
  return g.build();
}

/** Flat floating shard, about 2 m long at scale 1. */
function buildShard(): THREE.BufferGeometry {
  const g = new NeonGeo();
  const tips: Vec3[] = [[-1, 0, 0], [0.1, 0, -0.34], [1, 0, 0.06], [-0.1, 0, 0.3]];
  const up: Vec3 = [0.05, 0.13, 0];
  const down: Vec3 = [0, -0.09, 0];
  const mid: Vec3 = [0, 0.01, 0];
  for (let i = 0; i < 4; i++) {
    g.triOut(tips[i]!, tips[(i + 1) % 4]!, up, mid, i % 2 ? NEON.cyan : NEON.magenta, 0.9);
    g.triOut(tips[i]!, tips[(i + 1) % 4]!, down, mid, NEON.violet, 0.3);
  }
  return g.build();
}

// ───────────────────────────── the skins (built in metres for a reference box) ─────────────────────────────

interface Dims { w: number; h: number; d: number }

/** A flat ribbon of width `w` along the polyline `pts` (x, y) standing in the plane z, drawn on both faces. */
function ribbon(g: NeonGeo, pts: ReadonlyArray<readonly [number, number]>, w: number, z: number, colour: string, glow: number): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 1e-6) continue;
    const nx = (-(y1 - y0) / len) * (w / 2);
    const ny = ((x1 - x0) / len) * (w / 2);
    const a: Vec3 = [x0 + nx, y0 + ny, z];
    const b: Vec3 = [x0 - nx, y0 - ny, z];
    const c: Vec3 = [x1 - nx, y1 - ny, z];
    const d: Vec3 = [x1 + nx, y1 + ny, z];
    for (const face of [1, -1]) {
      const inside: Vec3 = [(x0 + x1) / 2, (y0 + y1) / 2, z - face];
      g.triOut(a, b, c, inside, colour, glow);
      g.triOut(a, c, d, inside, colour, glow);
    }
  }
}

const circlePoints = (cx: number, cy: number, r: number, n: number): Array<[number, number]> =>
  Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((i / n) * Math.PI * 2), cy + r * Math.sin((i / n) * Math.PI * 2)]);

/** The cracked parapet panel: stone, a spiral pocket watch on both faces, a crack in gold. */
function buildPanel({ w, h, d }: Dims): THREE.BufferGeometry {
  const g = new NeonGeo();
  const half = d * 0.24;
  g.box(-w / 2, w / 2, 0.04, h * 0.93, -half, half, NEON.deep, 0.6);
  g.box(-w / 2, w / 2, h * 0.93, h, -d * 0.34, d * 0.34, NEON.violet, 0.9); // the coping
  g.box(-w / 2, w / 2, 0, h * 0.1, -d * 0.32, d * 0.32, NEON.ink, 0.35); // the plinth
  for (const y of [0.3, 0.5, 0.7]) g.box(-w / 2, w / 2, y * h - 0.04, y * h + 0.04, -half - 0.03, half + 0.03, NEON.magenta, 0.8);
  const cx = -w * 0.12;
  const cy = h * 0.52;
  const r = Math.min(h * 0.3, w * 0.16);
  for (const face of [1, -1]) {
    const z = face * (half + 0.045);
    ribbon(g, circlePoints(cx, cy, r, 28), r * 0.13, z, NEON.gold, 1.5);
    ribbon(g, circlePoints(cx, cy, r * 1.14, 28), r * 0.05, z, NEON.cyan, 1.3);
    // the spiral of the dial, two and a half turns
    const spiral: Array<[number, number]> = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      const a = t * Math.PI * 5;
      return [cx + r * 0.82 * t * Math.cos(a), cy + r * 0.82 * t * Math.sin(a)];
    });
    ribbon(g, spiral, r * 0.07, z, NEON.magenta, 1.3);
    // the hands
    ribbon(g, [[cx, cy], [cx + r * 0.1, cy + r * 0.62]], r * 0.07, z, NEON.cyan, 1.4);
    ribbon(g, [[cx, cy], [cx + r * 0.45, cy - r * 0.1]], r * 0.07, z, NEON.cyan, 1.4);
    // the crack: gold, down from the coping, jagged
    const crack: Array<[number, number]> = [];
    const x0 = cx + w * 0.3;
    for (let i = 0; i <= 9; i++) crack.push([x0 + (i % 2 ? 0.22 : -0.18) * (w / 9) * (1 + 0.3 * Math.sin(i * 2.1)), h * (0.93 - 0.85 * (i / 9))]);
    ribbon(g, crack, h * 0.035, z, NEON.gold, 1.7);
  }
  return g.build();
}

/** Pearl: ice, pink, mint and lavender, a little under white so that a whole membrane is not a blazing slab. */
const PEARL = ['#9fdcf0', '#f0a8e0', '#a0f0d0', '#b8a8f0'] as const;

/** The pearl colour at phase `p` (0..4): a slow blend from one tint to the next, so that it shimmers instead of checkering. */
function pearlAt(p: number): string {
  const k = Math.floor(p) % PEARL.length;
  return `#${new THREE.Color(PEARL[k]!).lerp(new THREE.Color(PEARL[(k + 1) % PEARL.length]!), p - Math.floor(p)).getHexString()}`;
}

/** The Pearl's membrane: a thin iridescent lens across the whole width, veined, framed in cyan. */
function buildMembrane({ w, h, d }: Dims): THREE.BufferGeometry {
  const g = new NeonGeo();
  const cols = 24;
  const rows = 8;
  const bulge = (x: number, y: number): number =>
    d * 0.45 * Math.pow(Math.max(0, 1 - Math.pow((2 * x) / w, 2)), 0.8) * Math.pow(Math.sin(Math.PI * (y / h)), 0.6);
  const at = (i: number, j: number, side: number): Vec3 => {
    const x = -w / 2 + (w * i) / cols;
    const y = (h * j) / rows;
    return [x, y, side * bulge(x, y)];
  };
  // three veins fanning up from the foot, as cells of magenta
  const veined = (x: number, y: number): boolean => [-0.3, 0, 0.3].some((k) => Math.abs(x - k * w * (y / h)) < (w / cols) * 0.45);
  for (const side of [1, -1]) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = at(i, j, side);
        const b = at(i + 1, j, side);
        const c = at(i + 1, j + 1, side);
        const e = at(i, j + 1, side);
        const cx = (a[0] + c[0]) / 2;
        const cy = (a[1] + c[1]) / 2;
        const inside: Vec3 = [cx, cy, 0];
        const vein = veined(cx, cy);
        const colour = vein ? NEON.magenta : pearlAt(((i * 0.17 + j * 0.31 + (side > 0 ? 0 : 2)) % PEARL.length + PEARL.length) % PEARL.length);
        g.triOut(a, b, c, inside, colour, vein ? 1.25 : 0.9);
        g.triOut(a, c, e, inside, colour, vein ? 1.25 : 0.9);
      }
    }
  }
  // the frame: foot, head and two posts, in cyan
  g.box(-w / 2, w / 2, 0, h * 0.08, -d * 0.12, d * 0.12, NEON.cyan, 1.2);
  g.box(-w / 2, w / 2, h * 0.94, h, -d * 0.08, d * 0.08, NEON.cyan, 1.2);
  for (const x of [-1, 1]) g.box(x * (w / 2) - (x > 0 ? 0.12 : 0), x * (w / 2) + (x > 0 ? 0 : 0.12), 0, h, -d * 0.08, d * 0.08, NEON.cyan, 1);
  return g.build();
}

const BUD = ['#ff5fb0', '#ff4fc4', '#ff6ad0', '#ffa0c8', '#ffc400'] as const;

/** A closed lotus bud: five upright petals, pink at the foot to gold at the tip. */
function buildPetals({ w, h, d }: Dims): THREE.BufferGeometry {
  const g = new NeonGeo();
  const n = 5;
  const rows = 7;
  g.box(-w / 2, w / 2, 0, h * 0.12, -d * 0.12, d * 0.12, NEON.deep, 0.5);
  for (let p = 0; p < n; p++) {
    const cx = -w / 2 + ((p + 0.5) * w) / n;
    const pw = (w / n) * (p % 2 ? 0.58 : 0.7);
    const ph = h * (p === 2 ? 1 : p % 2 ? 0.8 : 0.9);
    const th = d * 0.07;
    const row = (t: number): Vec3[] => {
      const half = (pw / 2) * Math.sin(Math.PI * Math.pow(0.12 + 0.88 * t, 0.7));
      const y = h * 0.1 + (ph - h * 0.1) * t;
      const z = -0.18 * d * t * t;
      return [[cx - half, y, z - th], [cx + half, y, z - th], [cx + half, y, z + th], [cx - half, y, z + th]];
    };
    for (let r = 0; r < rows; r++) {
      const colour = BUD[Math.min(BUD.length - 1, Math.floor((r / rows) * BUD.length))]!;
      g.hexa(row(r / rows), row((r + 1) / rows), colour, 0.85 + 0.6 * (r / rows));
    }
  }
  return g.build();
}

const GLASS = [NEON.cyan, NEON.violet, NEON.gold, NEON.magenta, NEON.lime] as const;

/** Stained-glass shards standing in lead: tall kites of colour, one a hair forward of the next. */
function buildShards({ w, h, d }: Dims): THREE.BufferGeometry {
  const g = new NeonGeo();
  const n = 5;
  g.box(-w / 2, w / 2, 0, h * 0.1, -d * 0.2, d * 0.2, NEON.ink, 0.3);
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + ((i + 0.5) * w) / n;
    const hh = h * (i === 2 ? 1 : 0.68 + 0.09 * ((i * 2) % 4));
    const half = (w / n) * 0.41;
    const z = (i % 2 ? 1 : -1) * d * 0.07;
    const th = d * 0.06;
    const slab = (y: number, hw: number): Vec3[] => [
      [cx - hw, y, z - th], [cx + hw, y, z - th], [cx + hw, y, z + th], [cx - hw, y, z + th],
    ];
    const y0 = h * 0.1;
    const y1 = y0 + (hh - y0) * 0.4;
    g.hexa(slab(y0, half * 0.7), slab(y1, half), GLASS[i]!, 1.25);
    g.hexa(slab(y1, half), slab(hh, half * 0.2), GLASS[(i + 2) % GLASS.length]!, 1.25);
    // the lead between this shard and the next
    if (i < n - 1) g.box(cx + half + 0.02, cx + half + (w / n) * 0.18, y0, hh * 0.9, z - th, z + th, NEON.ink, 0.3);
  }
  return g.build();
}

function buildSkin(skin: DestructibleSkin, dims: Dims): THREE.BufferGeometry {
  switch (skin) {
    case 'panel': return buildPanel(dims);
    case 'membrane': return buildMembrane(dims);
    case 'petal': return buildPetals(dims);
    case 'mirror': return buildShards(dims);
    default: return buildLattice();
  }
}

// ───────────────────────────── module ─────────────────────────────

interface Shard { x: number; y: number; z: number; yaw: number; size: number; phase: number }
interface Group { skin: DestructibleSkin; mesh: THREE.InstancedMesh; count: number; broken: number }
interface Slot { group: Group; k: number }

export const buildNeonDestructibles: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.destructibles;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();
  const solid = acquireNeonMaterial(ctx, 'solid');
  const debris = createInstanced(
    owner, ctx.root, owner.geo(buildShard()), solid.material, n * SHARDS_PER_PROP, 'destructible:neon:debris',
  );

  const skins = defs.map((d) => destructibleSkin(ctx.layout, d));
  const groups: Group[] = [];
  const slots: Slot[] = new Array<Slot>(n);
  const scales: Array<[number, number, number]> = new Array(n);
  for (const skin of DESTRUCTIBLE_SKINS) {
    const ids = defs.map((_, i) => i).filter((i) => skins[i] === skin);
    if (ids.length === 0) continue;
    const ref = defs[ids[0]!]!;
    const geometry = owner.geo(skin === 'lattice'
      ? buildLattice()
      : buildSkin(skin, { w: ref.width, h: ref.height, d: ref.depth }));
    const name = skin === 'lattice' ? 'destructible:neon:body' : `destructible:neon:body:${skin}`;
    const mesh = createInstanced(owner, ctx.root, geometry, solid.material, ids.length, name);
    mesh.castShadow = ctx.q.castShadow;
    mesh.receiveShadow = true;
    const group: Group = { skin, mesh, count: ids.length, broken: 0 };
    groups.push(group);
    ids.forEach((i, k) => {
      slots[i] = { group, k };
      const d = defs[i]!;
      scales[i] = skin === 'lattice' ? [d.width, d.height, d.depth] : [d.width / ref.width, d.height / ref.height, d.depth / ref.depth];
    });
  }

  const full: THREE.Matrix4[] = [];
  const shards: Shard[] = [];
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const float = new FloatSet(ctx, n);
  const rafts: number[] = [];
  defs.forEach((def, i) => {
    ctx.frame(def.branch, def.s, def.u, def.h ?? 0, f);
    float.set(i, def, f.x, f.y, f.z);
    if (def.kind === 'raft') rafts.push(i);
    q.setFromAxisAngle(yAxis, f.yaw);
    const [sx, sy, sz] = scales[i]!;
    const m = new THREE.Matrix4().compose(pos.set(f.x, f.y, f.z), q, sca.set(sx, sy, sz));
    full.push(m);
    const { group, k } = slots[i]!;
    group.mesh.setMatrixAt(k, m);
    const rnd = ctx.rng(`destructible:${i}`);
    const spread = Math.max(def.depth, 2.4);
    for (let s = 0; s < SHARDS_PER_PROP; s++) {
      const lx = (rnd() - 0.5) * def.width * 0.9;
      const lz = (rnd() - 0.5) * spread;
      shards.push({
        x: f.x + Math.cos(f.yaw) * lx + Math.sin(f.yaw) * lz,
        y: f.y + 0.06,
        z: f.z - Math.sin(f.yaw) * lx + Math.cos(f.yaw) * lz,
        yaw: rnd() * Math.PI * 2,
        size: 0.55 + rnd() * 0.8,
        phase: rnd() * Math.PI * 2,
      });
    }
  });
  for (const g of groups) g.mesh.instanceMatrix.needsUpdate = true;
  debris.count = 0;
  debris.visible = false;

  const gone = new Uint8Array(n);
  for (const g of groups) g.mesh.userData.gone = gone;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const m4 = new THREE.Matrix4();
  let broken = 0;

  const part: DynamicPart = {
    update(_dt, time, _camera, world) {
      for (let i = 0; i < n; i++) {
        const now = world !== null && world.destroyed[i] === 1 ? 1 : 0;
        if (now === gone[i]) continue;
        gone[i] = now;
        broken += now ? 1 : -1;
        const { group, k } = slots[i]!;
        group.broken += now ? 1 : -1;
        group.mesh.setMatrixAt(k, now ? zero : full[i]!);
        group.mesh.instanceMatrix.needsUpdate = true;
        group.mesh.visible = group.broken < group.count;
      }
      for (let r = 0; r < rafts.length; r++) {
        const i = rafts[r]!;
        if (gone[i] !== 0) continue;
        m4.copy(full[i]!);
        m4.elements[13] = full[i]!.elements[13]! + float.clamped(i, time);
        const { group, k } = slots[i]!;
        group.mesh.setMatrixAt(k, m4);
        group.mesh.instanceMatrix.needsUpdate = true;
      }
      let w = 0;
      if (broken > 0) {
        for (let i = 0; i < n; i++) {
          if (gone[i] === 0) continue;
          const rise = defs[i]!.kind === 'masonry' ? 0 : float.clamped(i, time);
          for (let k = 0; k < SHARDS_PER_PROP; k++) {
            const s = shards[i * SHARDS_PER_PROP + k]!;
            pos.set(s.x, s.y + rise + 0.05 * Math.sin(time * 1.8 + s.phase), s.z);
            q.setFromAxisAngle(yAxis, s.yaw);
            debris.setMatrixAt(w++, m4.compose(pos, q, sca.setScalar(s.size)));
          }
        }
        debris.instanceMatrix.needsUpdate = true;
      }
      debris.count = w;
      debris.visible = w > 0;
    },
    dispose() {
      owner.dispose();
      solid.release();
    },
  };
  ctx.addDynamic(part);
};
