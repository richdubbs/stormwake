/**
 * Helpers of the hidden-route scenery of Kowloon (everything here is build-time only and deterministic: modules draw from
 * `ctx.rng`, never from Math.random).
 *
 *  - `findRoute` resolves a route by its secret id (a stand-in layout without the route simply builds nothing).
 *  - `edgeFrame` / `frameAt` give a point on a route's channel (u from the centreline, h over the water).
 *  - `bar` is a box between two points (rails, struts, girders), `beamBox` a box along a frame.
 *  - `PropBuilder` makes a NAMED prop (`<clue.prop>:<part>` meshes in ctx.root with explicit bounds): the clue props the tests
 *    find by name. Everything unnamed goes through the shared kit (merged, partitioned by the budget pass).
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../../core/contracts';
import { GeoBuilder } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import { FLOOR } from './patterns';
import { cityGeometry, leanAt, Draw } from '../city/draw';
import { cityMaterial } from '../city/material';

export const TAU = Math.PI * 2;
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** One hidden route of the layout. */
export interface SecretRoute {
  readonly id: string;
  readonly branch: number;
  readonly length: number;
  /** Side of the main loop's wall its doorway is cut into (-1 left, +1 right). */
  readonly side: -1 | 1;
}

export function findRoute(ctx: BuildContext, id: string): SecretRoute | null {
  const branch = ctx.layout.branches.findIndex((b) => b.secret?.id === id);
  if (branch < 1) return null;
  const def = ctx.layout.branches[branch]!;
  return { id, branch, length: ctx.spline.length(branch), side: def.doorway?.side ?? 1 };
}

/** Every route of the layout, in branch order. */
export function allRoutes(ctx: BuildContext): SecretRoute[] {
  const out: SecretRoute[] = [];
  ctx.layout.branches.forEach((b, i) => {
    if (i > 0 && b.secret) out.push({ id: b.secret.id, branch: i, length: ctx.spline.length(i), side: b.doorway?.side ?? 1 });
  });
  return out;
}

/** Frame of the channel at (branch, s, u) lifted `h` over the water there. */
export function frameAt(ctx: BuildContext, branch: number, s: number, u = 0, h = 0): TrackFrame {
  const len = ctx.spline.length(branch);
  return ctx.frame(branch, clamp(s, 0, len), u, h, {} as TrackFrame);
}

/** A point on `side` of the channel: `out` metres outside the water edge (negative: inside it). */
export function edgeFrame(ctx: BuildContext, branch: number, s: number, side: -1 | 1, out = 0, h = 0): TrackFrame {
  const hw = frameAt(ctx, branch, s).halfWidth;
  return frameAt(ctx, branch, s, side * (hw + out), h);
}

/**
 * The stretch of the main loop's wall (on `side`, between main distances `from` and `to`) that a route's water crosses: where a boat
 * on the route goes out through the wall. Null when it crosses nowhere in that range. Props that frame the opening stand outside it.
 */
export function openingOnWall(ctx: BuildContext, branch: number, side: -1 | 1, from: number, to: number): { s0: number; s1: number } | null {
  const nodes = ctx.spline.samples(branch);
  let lo = Infinity; let hi = -Infinity;
  for (let s = from; s <= to; s += 1) {
    const f = frameAt(ctx, 0, s, side * frameAt(ctx, 0, s).halfWidth);
    let best = Infinity; let w = 0;
    for (const c of nodes) {
      const d = (f.x - c.x) ** 2 + (f.z - c.z) ** 2;
      if (d < best) { best = d; w = c.w; }
    }
    if (Math.sqrt(best) <= w + 1) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
  }
  return hi >= lo ? { s0: lo, s1: hi } : null;
}

/** Half width of a route at s. */
export const halfWidthAt = (ctx: BuildContext, branch: number, s: number): number => frameAt(ctx, branch, s).halfWidth;

/** A point `out` metres outside the water edge of a channel (negative: over the water) at (branch, s), dy over that water. */
export function wallAt(ctx: BuildContext, branch: number, s: number, side: -1 | 1, out: number, dy: number): [number, number, number] {
  const f = edgeFrame(ctx, branch, s, side, out, dy);
  return [f.x, f.y, f.z];
}

/** The unit normal of a channel wall at (branch, s), pointing at the water. */
export function wallNormal(ctx: BuildContext, branch: number, s: number, side: -1 | 1): [number, number] {
  const f = frameAt(ctx, branch, s);
  return [-side * f.rx, -side * f.rz];
}

/** A box from point a to point b: `w` wide, `h` thick (its local Y stays up), the long axis along the chord. */
export function bar(
  g: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number,
): void {
  const dx = bx - ax; const dy = by - ay; const dz = bz - az;
  const run = Math.hypot(dx, dz);
  const len = Math.hypot(run, dy);
  if (len < 1e-6) return;
  leanAt(g, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, w, h, len, Math.atan2(-dx, -dz), Math.atan2(dy, run));
}

/** A post standing on (x, y, z) (bottom centre). */
export function post(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, seg = 6): void {
  g.cylAt(x, y, z, r, r, h, seg, 'top');
}

/** A flat vertical panel standing on (x, y, z), `w` wide along the frame's lateral axis `yaw`, `h` tall, `t` thick. */
export function slab(g: GeoBuilder, x: number, y: number, z: number, w: number, h: number, t: number, yaw: number): void {
  g.boxAt(x, y + h / 2, z, w, h, t, yaw);
}

/** Position of lateral offset `du` and forward offset `ds` from a frame, as world x and z. */
export function offset(f: TrackFrame, du: number, ds: number): { x: number; z: number } {
  const hx = f.tx; const hz = f.tz;
  const hl = Math.hypot(hx, hz) || 1;
  return { x: f.x + f.rx * du + (hx / hl) * ds, z: f.z + f.rz * du + (hz / hl) * ds };
}

/** Unit horizontal direction of travel of a frame. */
export function dirOf(f: TrackFrame): { x: number; z: number } {
  const l = Math.hypot(f.tx, f.tz) || 1;
  return { x: f.tx / l, z: f.tz / l };
}

/** Unit right-hand vector of a unit forward direction (forward -Z is right +X). */
export const rightOf = (d: { x: number; z: number }): { x: number; z: number } => ({ x: -d.z, z: d.x });

/** Every name prefix of the secrets' scenery: the clue props are `kowloon-clue-*`, the rest `kowloon-secret:*`. */
export const CLUE_PREFIX = 'kowloon-clue-';

interface PropPart { readonly label: string; readonly geo: GeoBuilder; readonly material: THREE.Material; readonly city?: boolean }

/**
 * A named prop: one mesh per material, named `<name>:<label>`, added to ctx.root with explicit bounds so the budget pass
 * culls it as one piece (and never merges it away: its name is how the tests and the player's eye find it).
 */
export class PropBuilder {
  private readonly parts = new Map<string, PropPart>();
  constructor(private readonly ctx: BuildContext, readonly name: string) {}

  /** An emissive (lit) part: world geometry that is itself the light, never dimmer than the stated floor. */
  lit(label: string, color: string, intensity: number = FLOOR.lampIntensity): GeoBuilder {
    const p = this.parts.get(label);
    if (p) return p.geo;
    const geo = new GeoBuilder();
    this.parts.set(label, { label, geo, material: this.ctx.materials.emissive(color, intensity) });
    return geo;
  }

  /** A textured part on the city material (../city): modelled through the returned Draw. */
  textured(label: string): Draw {
    let p = this.parts.get(label);
    if (!p) {
      p = { label, geo: new GeoBuilder(), material: cityMaterial(this.ctx), city: true };
      this.parts.set(label, p);
    }
    const geo = p.geo;
    return new Draw(() => geo);
  }

  /** A lit surface of the course's own materials (steel, concrete, glass...). */
  solid(label: string, kind: MaterialKind): GeoBuilder {
    const p = this.parts.get(label);
    if (p) return p.geo;
    const geo = new GeoBuilder();
    this.parts.set(label, { label, geo, material: this.ctx.materials.surface(kind) });
    return geo;
  }

  /**
   * Build the meshes (by label). Their joint bounding sphere plus `pad` is the part's bounds; `update` (optional) animates the
   * prop without allocating.
   */
  commit(opts: { cullDist?: number; update?: DynamicPart['update']; pad?: number } = {}): Map<string, THREE.Mesh> {
    const meshes = new Map<string, THREE.Mesh>();
    const geos: THREE.BufferGeometry[] = [];
    const box = new THREE.Box3();
    for (const p of this.parts.values()) {
      if (p.geo.triangleCount === 0) continue;
      const g = p.city ? cityGeometry(p.geo) : p.geo.build(false);
      geos.push(g);
      const mesh = new THREE.Mesh(g, p.material);
      mesh.name = `${this.name}:${p.label}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData['noMerge'] = true;
      this.ctx.root.add(mesh);
      meshes.set(p.label, mesh);
      box.union(g.boundingBox!);
    }
    if (meshes.size === 0) return meshes;
    const c = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2 + (opts.pad ?? 2);
    this.ctx.addDynamic({
      update: opts.update ?? ((): void => { /* a still prop */ }),
      dispose(): void { for (const g of geos) g.dispose(); },
      bounds: { x: c.x, y: c.y, z: c.z, radius, cullDist: opts.cullDist ?? 460, objects: [...meshes.values()] },
    });
    return meshes;
  }
}

/** Anchor cell of the kit's chunking for a point (any point of the prop will do). */
export const cell = (v: number): number => Math.round(v / 40) * 40;

// ───────────────────────────── the main loop's volume ─────────────────────────────

interface MainNode { x: number; y: number; z: number; w: number; tx: number; tz: number; rx: number; rz: number; bank: number }

const CELL_M = 48;
const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

/**
 * Where the main loop's channel is, so that a route's dressing never stands in it: a route's first and last stretch run inside
 * the main channel (its mouth and its rejoin), and a rail or lamp there would sit on the racing water. Built once per spline.
 */
export class MainIndex {
  private readonly cells = new Map<number, MainNode[]>();
  private readonly nodes: MainNode[] = [];
  constructor(ctx: BuildContext) {
    for (const n of ctx.spline.samples(0)) {
      const node: MainNode = { x: n.x, y: n.y, z: n.z, w: n.w, tx: n.tx, tz: n.tz, rx: n.rx, rz: n.rz, bank: n.bankTan };
      this.nodes.push(node);
      const reach = n.w + 30;
      for (let ix = Math.floor((n.x - reach) / CELL_M); ix <= Math.floor((n.x + reach) / CELL_M); ix++) {
        for (let iz = Math.floor((n.z - reach) / CELL_M); iz <= Math.floor((n.z + reach) / CELL_M); iz++) {
          const k = cellKey(ix, iz);
          const l = this.cells.get(k);
          if (l) l.push(node); else this.cells.set(k, [node]);
        }
      }
    }
  }

  /**
   * True when the point (x, y, z) is over the main loop's water: inside its channel widened by `margin`, from 2 m under its
   * water to `above` m over it (default 6: a route deck 9 m over the main is NOT inside).
   */
  inside(x: number, y: number, z: number, margin = 1.5, above = 6): boolean {
    const list = this.cells.get(cellKey(Math.floor(x / CELL_M), Math.floor(z / CELL_M)));
    if (!list) return false;
    for (const n of list) {
      const dx = x - n.x; const dz = z - n.z;
      if (dx * dx + dz * dz > (n.w + margin + 9) * (n.w + margin + 9)) continue;
      const h = Math.hypot(n.tx, n.tz) || 1;
      if (Math.abs((dx * n.tx + dz * n.tz) / h) > 6) continue;
      const u = dx * n.rx + dz * n.rz;
      if (Math.abs(u) > n.w + margin) continue;
      const water = n.y + clamp(u, -n.w, n.w) * n.bank;
      if (y > water - 2 && y < water + above) return true;
    }
    return false;
  }

  /** Distance in plan from (x, z) to the nearest centreline node of the main loop within its cells (a large number when none). */
  distance(x: number, z: number): number {
    const list = this.cells.get(cellKey(Math.floor(x / CELL_M), Math.floor(z / CELL_M))) ?? this.nodes;
    let best = 1e9;
    for (const n of list) {
      const d = Math.hypot(x - n.x, z - n.z);
      if (d < best) best = d;
    }
    return best;
  }
}

const mainIndexes = new WeakMap<object, MainIndex>();
export function mainIndexOf(ctx: BuildContext): MainIndex {
  let m = mainIndexes.get(ctx.spline);
  if (!m) mainIndexes.set(ctx.spline, (m = new MainIndex(ctx)));
  return m;
}

/**
 * First distance along a route from which its channel (hw + `gap` m) is clear of the main loop's in PLAN (a deck 9 m over the
 * main still counts as over it: nothing of the clue may hang over the main's water), scanning from the start.
 */
export function leavesMainAt(ctx: BuildContext, r: SecretRoute, gap = 6): number {
  const main = mainIndexOf(ctx);
  for (let s = 0; s <= r.length; s += 4) {
    const f = frameAt(ctx, r.branch, s);
    let clear = true;
    for (const u of [-f.halfWidth - gap, 0, f.halfWidth + gap]) {
      const g = frameAt(ctx, r.branch, s, u);
      if (main.inside(g.x, g.y, g.z, 0, 80)) { clear = false; break; }
    }
    if (clear) return s;
  }
  return r.length;
}

/**
 * The side (-1 left, +1 right) of a route that faces the place where a rider on the main loop meets it: the main loop's centre
 * line at the route's entry (BranchDef.entryS), so a clue on that side is the one seen from the approach.
 */
export function towardMain(ctx: BuildContext, r: SecretRoute, s: number): -1 | 1 {
  const entry = frameAt(ctx, 0, ctx.layout.branches[r.branch]?.entryS ?? 0);
  const f = frameAt(ctx, r.branch, s);
  const l = Math.hypot(f.cx - f.rx * 30 - entry.cx, f.cz - f.rz * 30 - entry.cz);
  const rr = Math.hypot(f.cx + f.rx * 30 - entry.cx, f.cz + f.rz * 30 - entry.cz);
  return l <= rr ? -1 : 1;
}
