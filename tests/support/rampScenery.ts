/**
 * Headless "what is drawn" probe for ramps (used by tests/ramp-scenery.test.ts and the review in docs/review/part1-scenery.md).
 *
 * It builds the REAL scenery of a course (buildTrackRuntime, no renderer) and answers vertical-ray questions over the triangles
 * of every mesh of the runtime group, in world space, the way a camera above the ramp would see them: which surfaces lie over
 * (x, z), how high, which way they face, which mesh they belong to.
 *
 * "Which triangles belong to a ramp" is answered by a DIFFERENTIAL build: the same course is built twice, once as it is and once
 * with `layout.ramps = []`. Whatever the first build has and the second lacks was drawn because of a ramp (the shared kit chunks
 * merge every ramp into big per-material meshes, so no mesh name says it). The two builds are deterministic, so the difference
 * is exact; modules that merely move things away from ramps (ice floes) are kept out by the mesh-name filter in `rampOnly`.
 *
 * Nothing here knows about a particular ramp: poses and heights come from the layout and src/tracks/ramps.ts.
 */
import * as THREE from 'three/webgpu';
import { EventBus } from '../../src/core/EventBus';
import { createFlatMaterialLibrary } from '../../src/core/FlatMaterialLibrary';
import type { WorldState } from '../../src/core/contracts';
import { createTrackCursor, createTrackSample, type PlayableTrackId, type QualityPreset, type RampDef, type TrackLayout } from '../../src/core/types';
import { createWorldState } from '../../src/physics/Simulation';
import { buildTrackRuntime } from '../../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../../src/tracks/layouts';
import { createRampPose, type RampPose } from '../../src/tracks/ramps';
import type { TrackRuntime } from '../../src/tracks/scenery/runtime/TrackRuntime';
import { TrackSpline } from '../../src/tracks/TrackSpline';

// ───────────────────────────── building a course ─────────────────────────────

export interface DrawnCourse {
  id: PlayableTrackId;
  quality: QualityPreset;
  layout: TrackLayout;
  spline: TrackSpline;
  runtime: TrackRuntime;
  /** One pose per layout ramp, exactly what the simulation builds (`height` is the peak; see `poseAt` for the live one). */
  poses: RampPose[];
  world: WorldState;
  /** Run the scenery's dynamic parts at sim time `t` with every catastrophe in `phase` (0 armed, 1 falling, 2 aftermath). */
  setWorld(t: number, phase: 0 | 1 | 2): void;
  dispose(): void;
}

/** A camera far above the whole course: the visibility manager then shows every chunk (observer mode). */
function observerCamera(spline: TrackSpline): THREE.PerspectiveCamera {
  let yMax = -Infinity;
  for (let b = 0; b < spline.branchCount; b++) for (const n of spline.samples(b)) if (n.y > yMax) yMax = n.y;
  const cam = new THREE.PerspectiveCamera(60, 1.7, 0.1, 5000);
  cam.position.set(0, yMax + 400, 0);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  return cam;
}

/**
 * Build a course's scenery headlessly. `ramps` replaces the layout's ramp list (a copy of the layout is built; the shared one is
 * never touched). 'high' is the full set of ramp decoration.
 */
export function buildDrawnCourse(id: PlayableTrackId, opts: { ramps?: readonly RampDef[]; quality?: QualityPreset } = {}): DrawnCourse {
  const base = getTrackLayout(id);
  const layout: TrackLayout = opts.ramps ? { ...base, ramps: opts.ramps.map((r) => ({ ...r })) } : base;
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const runtime = buildTrackRuntime({ layout, spline, materials, quality: opts.quality ?? 'high', bus: new EventBus() });
  const world = createWorldState(layout, 'arcade');
  const camera = observerCamera(spline);
  const poses = layout.ramps.map((def) => createRampPose(def, spline));
  let lastT = 0;
  return {
    id, quality: opts.quality ?? 'high', layout, spline, runtime, poses, world,
    setWorld(t, phase) {
      for (const c of world.catastrophes) { c.phase = phase; c.triggeredAt = phase === 0 ? -1 : 0; c.impactAt = phase === 2 ? 0 : -1; }
      world.time = t;
      runtime.update(Math.max(1 / 60, Math.abs(t - lastT)), t, camera, world);
      lastT = t;
      runtime.group.updateMatrixWorld(true);
    },
    dispose() { runtime.dispose(); materials.dispose(); },
  };
}

// ───────────────────────────── triangle soup over a region ─────────────────────────────

/** One drawn triangle (world space). */
export interface Tri {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  /** y component of the unit geometric normal (three: counter-clockwise faces front): > 0 faces up. */
  ny: number;
  mesh: string;
  /** The mesh's material is blended or additive (foam, glow, haze): not a solid surface. */
  soft: boolean;
}

/** One surface over a query point. */
export interface Hit { y: number; ny: number; mesh: string; soft: boolean }

const _m = new THREE.Matrix4();
const _box = new THREE.Box3();
const _v = new THREE.Vector3();

function visibleInTree(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p !== null; p = p.parent) {
    if (!p.visible) return false;
    if (p === root) return true;
  }
  return true;
}

/**
 * Materials whose blend flags do not say what they are: the Frostmaw ice swell is solid (it is drawn in the transparent pass only so
 * the water's own pass does not ring its foot with shore foam), and the foam curling off its crest is a cut-out sheet of spray.
 */
const SOFT_BY_NAME: Readonly<Record<string, boolean>> = { 'frostmaw:swell': false, 'frostmaw:crestFoam': true };

function isSoft(material: THREE.Material | THREE.Material[]): boolean {
  const m = Array.isArray(material) ? material[0]! : material;
  return SOFT_BY_NAME[m.name] ?? (m.transparent === true || m.blending === THREE.AdditiveBlending);
}

/**
 * Every triangle of every VISIBLE mesh under `root` (instances included, at their current matrices) whose bounding box touches
 * the XZ rectangle. Whole chunks are rejected by their bounding box.
 */
export function trianglesIn(root: THREE.Object3D, x0: number, x1: number, z0: number, z1: number, accept?: (name: string) => boolean): Tri[] {
  const out: Tri[] = [];
  eachTriangle(root, x0, x1, z0, z1, accept, (t) => out.push(t));
  return out;
}

/** `trianglesIn` without keeping the triangles: `visit` sees each one (a fresh object) as it is found. */
export function eachTriangle(
  root: THREE.Object3D, x0: number, x1: number, z0: number, z1: number, accept: ((name: string) => boolean) | undefined, visit: (t: Tri) => void,
): void {
  root.updateMatrixWorld(true);
  const w = new Float64Array(9);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || !visibleInTree(mesh, root)) return;
    if (accept && !accept(mesh.name || mesh.parent?.name || '?')) return;
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos || pos.itemSize < 3) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const soft = isSoft(mesh.material);
    const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
    const count = inst ? inst.count : 1;
    const index = geo.getIndex();
    const nTri = index ? index.count / 3 : pos.count / 3;
    const name = mesh.name || mesh.parent?.name || '?';
    for (let k = 0; k < count; k++) {
      if (inst) { inst.getMatrixAt(k, _m); _m.premultiply(mesh.matrixWorld); } else _m.copy(mesh.matrixWorld);
      _box.copy(geo.boundingBox!).applyMatrix4(_m);
      if (_box.max.x < x0 || _box.min.x > x1 || _box.max.z < z0 || _box.min.z > z1) continue;
      const e = _m.elements;
      for (let t = 0; t < nTri; t++) {
        for (let c = 0; c < 3; c++) {
          const vi = index ? index.getX(t * 3 + c) : t * 3 + c;
          _v.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
          w[c * 3] = e[0]! * _v.x + e[4]! * _v.y + e[8]! * _v.z + e[12]!;
          w[c * 3 + 1] = e[1]! * _v.x + e[5]! * _v.y + e[9]! * _v.z + e[13]!;
          w[c * 3 + 2] = e[2]! * _v.x + e[6]! * _v.y + e[10]! * _v.z + e[14]!;
        }
        if (Math.max(w[0]!, w[3]!, w[6]!) < x0 || Math.min(w[0]!, w[3]!, w[6]!) > x1) continue;
        if (Math.max(w[2]!, w[5]!, w[8]!) < z0 || Math.min(w[2]!, w[5]!, w[8]!) > z1) continue;
        const ux = w[3]! - w[0]!, uy = w[4]! - w[1]!, uz = w[5]! - w[2]!;
        const vx = w[6]! - w[0]!, vy = w[7]! - w[1]!, vz = w[8]! - w[2]!;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-12) continue;
        visit({
          ax: w[0]!, ay: w[1]!, az: w[2]!, bx: w[3]!, by: w[4]!, bz: w[5]!, cx: w[6]!, cy: w[7]!, cz: w[8]!,
          ny: ny / len, mesh: name, soft,
        });
      }
    }
  });
}

/** All surfaces over (x, z), top to bottom. */
function raysAt(tris: readonly Tri[], x: number, z: number, out: Hit[]): Hit[] {
  for (const t of tris) {
    const d = (t.bz - t.cz) * (t.ax - t.cx) + (t.cx - t.bx) * (t.az - t.cz);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((t.bz - t.cz) * (x - t.cx) + (t.cx - t.bx) * (z - t.cz)) / d;
    const l2 = ((t.cz - t.az) * (x - t.cx) + (t.ax - t.cx) * (z - t.cz)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    out.push({ y: l1 * t.ay + l2 * t.by + l3 * t.cy, ny: t.ny, mesh: t.mesh, soft: t.soft });
  }
  out.sort((a, b) => b.y - a.y);
  return out;
}

/** Uniform grid over a triangle list: a vertical ray only tests the triangles of its own cell. */
export class TriIndex {
  private readonly map = new Map<number, Tri[]>();
  constructor(readonly tris: readonly Tri[], private readonly cell = 2) {
    for (const t of tris) {
      const x0 = Math.floor(Math.min(t.ax, t.bx, t.cx) / cell);
      const x1 = Math.floor(Math.max(t.ax, t.bx, t.cx) / cell);
      const z0 = Math.floor(Math.min(t.az, t.bz, t.cz) / cell);
      const z1 = Math.floor(Math.max(t.az, t.bz, t.cz) / cell);
      for (let i = x0; i <= x1; i++) {
        for (let j = z0; j <= z1; j++) {
          const k = (i + 32768) * 65536 + (j + 32768);
          let list = this.map.get(k);
          if (!list) this.map.set(k, (list = []));
          list.push(t);
        }
      }
    }
  }
  /** All surfaces over (x, z), top to bottom. */
  at(x: number, z: number, out: Hit[] = []): Hit[] {
    out.length = 0;
    const list = this.map.get((Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(z / this.cell) + 32768));
    return list ? raysAt(list, x, z, out) : out;
  }
}

// ───────────────────────────── ramp frames ─────────────────────────────

/** World XZ of the point `along` metres up the ramp from its centre and `across` metres to its right. */
export function rampPoint(p: RampPose, along: number, across: number): { x: number; z: number } {
  return { x: p.x + p.fx * along + p.rx * across, z: p.z + p.fz * along + p.rz * across };
}

/** Axis-aligned XZ bounds of the ramp's footprint grown by `margin` metres. */
export function rampBounds(p: RampPose, margin: number): { x0: number; x1: number; z0: number; z1: number } {
  const hl = p.def.length / 2 + margin;
  const hw = p.def.width / 2 + margin;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const a of [-hl, hl]) {
    for (const c of [-hw, hw]) {
      const q = rampPoint(p, a, c);
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
    }
  }
  return { x0, x1, z0, z1 };
}

/** A copy of the pose with the live lip height (beat ramps: the sim writes `pose.height` each tick from beatRampHeight). */
export function poseAt(p: RampPose, height: number): RampPose {
  return { ...p, height };
}

/** Plane height of the ramp at distance `along` from its centre, extended linearly outside [-L/2, L/2] when `clamp` is false. */
export function planeAt(p: RampPose, along: number, clamp = false): number {
  const L = p.def.length;
  const a = clamp ? Math.max(-L / 2, Math.min(L / 2, along)) : along;
  return p.y + p.height * (a / L + 0.5);
}

// ───────────────────────────── what a ramp added ─────────────────────────────

/**
 * Meshes that can be a ramp's own: the shared kit chunks and the ramp groups, and the Frostmaw ice swells, which the static merge
 * folds into one mesh named after their material. Floes, plumes and the like are other modules'.
 */
export const isRampMesh = (name: string): boolean => name.startsWith('kit:') || name.startsWith('ramp:') || name.startsWith('merged:frostmaw:swell:');

export function triKey(t: Tri): string {
  const r = (v: number): number => Math.round(v * 20); // 5 cm: both builds produce bit-identical vertices
  return [`${r(t.ax)},${r(t.ay)},${r(t.az)}`, `${r(t.bx)},${r(t.by)},${r(t.bz)}`, `${r(t.cx)},${r(t.cy)},${r(t.cz)}`].sort().join('|');
}

/**
 * The solid triangles that exist near ramp `i` only because the layout has ramps: the full build's triangles of the kit chunks and
 * ramp groups in the region, minus the same region of the ramp-free build.
 */
export function rampOnly(full: DrawnCourse, bare: DrawnCourse, i: number, margin = 45): Tri[] {
  const b = rampBounds(full.poses[i]!, margin);
  const bareKeys = new Set<string>();
  for (const t of trianglesIn(bare.runtime.group, b.x0, b.x1, b.z0, b.z1)) bareKeys.add(triKey(t));
  return trianglesIn(full.runtime.group, b.x0, b.x1, b.z0, b.z1).filter((t) => isRampMesh(t.mesh) && !t.soft && !bareKeys.has(triKey(t)));
}

/** The keys of those triangles, for "is this still visible in another phase". */
export function keysOf(tris: readonly Tri[]): Set<string> {
  const s = new Set<string>();
  for (const t of tris) s.add(triKey(t));
  return s;
}

/**
 * Number of triangles of `keys` that are drawn (visible) inside the footprint of ramp `i` right now. A triangle counts by its
 * centre, in the ramp's own frame: the world-axis box of a skewed ramp also holds the trim of a ramp that lies beside it
 * (Synesthesia's organ ramp and the fallen pipe).
 */
export function visibleCount(full: DrawnCourse, i: number, keys: ReadonlySet<string>): number {
  const p = full.poses[i]!;
  const b = rampBounds(p, 0.1);
  let n = 0;
  for (const t of trianglesIn(full.runtime.group, b.x0, b.x1, b.z0, b.z1)) {
    const x = (t.ax + t.bx + t.cx) / 3 - p.x;
    const z = (t.az + t.bz + t.cz) / 3 - p.z;
    if (Math.abs(x * p.fx + z * p.fz) > p.def.length / 2 + 0.6 || Math.abs(x * p.rx + z * p.rz) > p.def.width / 2 + 0.6) continue;
    if (keys.has(triKey(t))) n++;
  }
  return n;
}

// ───────────────────────────── measurements ─────────────────────────────

/** Deck tolerance: the module's own contract (src/tracks/scenery/dynamic/ramps.ts) is 5 cm; see tests/ramp-scenery.test.ts. */
export const DECK_BELOW = 0.05;
/** Overlays may stand a little more than that proud: the Frostmaw ice swell is laid 7 cm over the reef mound by design. */
export const DECK_ABOVE = 0.08;

export interface DeckReport {
  samples: number;
  /** Samples with an opaque up-facing surface within [-DECK_BELOW, +DECK_ABOVE] of the collider plane. */
  covered: number;
  /** Largest |drawn - plane| over the covered samples, m. */
  worst: number;
  /** The first uncovered sample, as `along/across` from the ramp centre with the surfaces found there. */
  firstMiss: string | null;
  /** Every uncovered sample, `along` / `across` from the ramp centre (m). */
  misses: Array<{ a: number; c: number }>;
  /** Samples and covered samples in each quarter of the footprint (along x across). */
  quarters: Array<{ samples: number; covered: number }>;
  /** Solid surfaces drawn over the deck inside the lane (above DECK_ABOVE and below `clear` m), grouped by mesh. */
  over: Array<{ mesh: string; n: number; dyMin: number; dyMax: number }>;
}

/**
 * Compare the drawn surfaces over the ramp's footprint (inset `inset` m from every edge, one sample per `step` m) with the
 * collider plane of `pose` (its live `height` included). `below`: how far under the plane a surface still counts as the deck.
 */
export function deckReport(index: TriIndex, pose: RampPose, clear = 6, inset = 0.15, step = 0.5, below = DECK_BELOW): DeckReport {
  const { length: L, width: W } = pose.def;
  const hits: Hit[] = [];
  const over = new Map<string, { mesh: string; n: number; dyMin: number; dyMax: number }>();
  let samples = 0, covered = 0, worst = 0;
  let firstMiss: string | null = null;
  const misses: Array<{ a: number; c: number }> = [];
  const quarters = [0, 1, 2, 3].map(() => ({ samples: 0, covered: 0 }));
  const nA = Math.max(1, Math.round((L - 2 * inset) / step));
  const nC = Math.max(1, Math.round((W - 2 * inset) / step));
  for (let i = 0; i <= nA; i++) {
    const a = -L / 2 + inset + (i / nA) * (L - 2 * inset);
    for (let j = 0; j <= nC; j++) {
      const c = -W / 2 + inset + (j / nC) * (W - 2 * inset);
      const q = rampPoint(pose, a, c);
      const plane = planeAt(pose, a);
      index.at(q.x, q.z, hits);
      samples++;
      const quarter = quarters[(a > 0 ? 2 : 0) + (c > 0 ? 1 : 0)]!;
      quarter.samples++;
      let best = Infinity;
      for (const h of hits) {
        if (h.soft) continue;
        const dy = h.y - plane;
        if (h.ny > 0.5 && dy >= -below && dy <= DECK_ABOVE && Math.abs(dy) < Math.abs(best)) best = dy;
        if (dy > DECK_ABOVE && dy <= clear) {
          const e = over.get(h.mesh) ?? { mesh: h.mesh, n: 0, dyMin: Infinity, dyMax: -Infinity };
          e.n++; e.dyMin = Math.min(e.dyMin, dy); e.dyMax = Math.max(e.dyMax, dy);
          over.set(h.mesh, e);
        }
      }
      if (best !== Infinity) { covered++; quarter.covered++; worst = Math.max(worst, Math.abs(best)); continue; }
      misses.push({ a, c });
      firstMiss ??= `along ${a.toFixed(1)} across ${c.toFixed(1)}: plane ${plane.toFixed(2)}, drawn ${hits.filter((h) => !h.soft).slice(0, 4).map((h) => `${(h.y - plane).toFixed(2)}${h.ny > 0.5 ? 'up' : 'dn'}:${h.mesh}`).join(' ') || 'nothing'}`;
    }
  }
  return { samples, covered, worst, firstMiss, misses, quarters, over: [...over.values()] };
}

export interface ExtentReport {
  /** How far (m) deck-like ramp surfaces reach past the footprint, reading outward from its edges (left/right: across < 0 / > 0). */
  left: number;
  right: number;
  lip: number;
  approach: number;
  /** The flood stopped at the edge of the search area: the true reach is at least this much. */
  open: boolean;
}

/** Band around the (clamped) collider plane in which a drawn up-facing surface still reads as "more ramp": curbs, rails, floats. */
export const EXTENT_BAND: readonly [number, number] = [-0.3, 0.75];

/**
 * How far the ramp's deck-like surfaces reach beyond the collider footprint: a flood fill over 0.5 m cells that starts from the
 * footprint and spreads over every neighbouring cell holding an up-facing ramp surface within EXTENT_BAND of the plane. Curbs,
 * gunwales and outriggers reach a metre or two; a wing wall paved to the channel bank reaches the bank.
 */
export function extentReport(rampIndex: TriIndex, pose: RampPose, search = 30): ExtentReport {
  const { length: L, width: W } = pose.def;
  const cell = 0.5;
  const A = Math.ceil((L / 2 + search) / cell);
  const C = Math.ceil((W / 2 + search) / cell);
  const nA = 2 * A + 1;
  const nC = 2 * C + 1;
  const seen = new Uint8Array(nA * nC);
  const hits: Hit[] = [];
  const stack: number[] = [];
  const inside = (a: number, c: number): boolean => Math.abs(a) <= L / 2 && Math.abs(c) <= W / 2;
  const deckLike = (a: number, c: number): boolean => {
    const q = rampPoint(pose, a, c);
    rampIndex.at(q.x, q.z, hits);
    const plane = planeAt(pose, a, true);
    for (const h of hits) if (h.ny > 0.3 && h.y - plane >= EXTENT_BAND[0] && h.y - plane <= EXTENT_BAND[1]) return true;
    return false;
  };
  for (let i = 0; i < nA; i++) {
    for (let j = 0; j < nC; j++) {
      if (inside((i - A) * cell, (j - C) * cell)) { seen[i * nC + j] = 1; stack.push(i * nC + j); }
    }
  }
  let left = 0, right = 0, lip = 0, approach = 0, open = false;
  while (stack.length > 0) {
    const k = stack.pop()!;
    const i = Math.floor(k / nC);
    const j = k % nC;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= nA || nj >= nC) { open = true; continue; }
        const nk = ni * nC + nj;
        if (seen[nk]) continue;
        const a = (ni - A) * cell, c = (nj - C) * cell;
        if (!deckLike(a, c)) continue;
        seen[nk] = 1;
        stack.push(nk);
        if (c < 0) left = Math.max(left, -c - W / 2);
        else right = Math.max(right, c - W / 2);
        lip = Math.max(lip, a - L / 2);
        approach = Math.max(approach, -a - L / 2);
      }
    }
  }
  return { left: Math.max(0, left), right: Math.max(0, right), lip: Math.max(0, lip), approach: Math.max(0, approach), open };
}

export interface WaterReport {
  /** Collider plane minus the course's base water level (spline y, banking included), over a row across the ramp. */
  foot: { lo: number; hi: number };
  lip: { lo: number; hi: number };
  /** Deepest the deck lies under the base water anywhere in the footprint (>= 0), m. */
  submerged: number;
  /** Share of the footprint samples whose deck is more than 5 cm under the base water. */
  submergedShare: number;
  /** Highest the foot (the first 2 m) stands over the base water, m: a step the boats run into. */
  footStep: number;
}

/**
 * The collider's plane against the water: base water level at each point of the footprint is the spline's `y` at the point's
 * own (s, u), banking included (waves come on top). The wedge is level across and starts from the water at its CENTRE, so a
 * ramp on a bend, a bank or a slope stands off the water at its foot or sinks into it.
 */
export function waterReport(course: DrawnCourse, pose: RampPose): WaterReport {
  const { def } = pose;
  const { length: L, width: W } = def;
  const out = createTrackSample();
  const cursor = createTrackCursor();
  const gap = (a: number, c: number): number => {
    const q = rampPoint(pose, a, c);
    const plane = planeAt(pose, a);
    cursor.branch = def.branch; cursor.s = def.s + a; cursor.mainS = course.spline.mainSAt(def.branch, def.s);
    course.spline.project(q.x, plane + 0.2, q.z, cursor, out);
    return plane - out.y;
  };
  const row = (a: number): { lo: number; hi: number } => {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k <= 8; k++) {
      const g = gap(a, -W / 2 + 0.05 + (k / 8) * (W - 0.1));
      lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    return { lo, hi };
  };
  let submerged = 0, nSub = 0, n = 0, footStep = -Infinity;
  const nA = Math.max(4, Math.round(L / 2));
  const nC = Math.max(4, Math.round(W / 2));
  for (let i = 0; i <= nA; i++) {
    const a = -L / 2 + 0.05 + (i / nA) * (L - 0.1);
    for (let j = 0; j <= nC; j++) {
      const g = gap(a, -W / 2 + 0.05 + (j / nC) * (W - 0.1));
      n++;
      if (g < -0.05) nSub++;
      submerged = Math.max(submerged, -g);
      if (a < -L / 2 + 2) footStep = Math.max(footStep, g);
    }
  }
  return { foot: row(-L / 2 + 0.05), lip: row(L / 2 - 0.05), submerged: Math.max(0, submerged), submergedShare: nSub / n, footStep };
}

/** Distance (m) from the footprint rectangle to the farthest drawn triangle (by centroid) in `tris`; 0 when none lies outside. */
export function farthest(tris: readonly Tri[], pose: RampPose): number {
  const { length: L, width: W } = pose.def;
  let far = 0;
  for (const t of tris) {
    const x = (t.ax + t.bx + t.cx) / 3 - pose.x;
    const z = (t.az + t.bz + t.cz) / 3 - pose.z;
    const a = x * pose.fx + z * pose.fz;
    const c = x * pose.rx + z * pose.rz;
    far = Math.max(far, Math.hypot(Math.max(0, Math.abs(a) - L / 2), Math.max(0, Math.abs(c) - W / 2)));
  }
  return far;
}

/** Half width of the channel the ramp stands in, and the clear water between each footprint edge and its bank (m): left, right. */
export function bankGaps(course: DrawnCourse, pose: RampPose): { left: number; right: number } {
  const { def } = pose;
  const q = course.spline.sampleAt(def.branch, def.s, def.u, createTrackSample());
  return { left: q.halfWidth + def.u - def.width / 2, right: q.halfWidth - def.u - def.width / 2 };
}

export interface CorridorReport {
  /** Triangles whose centroid lies in the take-off corridor (beyond the lip, within the footprint's width) and stands at least `minAbove` over the lip plane. */
  n: number;
  /** Highest such triangle over the lip plane, m. */
  top: number;
  /** Where the first one is: `along` (from the ramp centre) / `across` / height over the lip, with its mesh. */
  first: string | null;
}

/** Solid ramp-owned things standing in the line a boat takes off along: a drawn wall the boat would fly through. */
export function corridorReport(tris: readonly Tri[], pose: RampPose, ahead = 20, from = 0.5, minAbove = 0.3): CorridorReport {
  const { length: L, width: W } = pose.def;
  const lipY = planeAt(pose, L / 2);
  let n = 0, top = -Infinity;
  let first: string | null = null;
  for (const t of tris) {
    const x = (t.ax + t.bx + t.cx) / 3 - pose.x;
    const z = (t.az + t.bz + t.cz) / 3 - pose.z;
    const a = x * pose.fx + z * pose.fz;
    const c = x * pose.rx + z * pose.rz;
    const y = (t.ay + t.by + t.cy) / 3;
    if (a <= L / 2 + from || a > L / 2 + ahead || Math.abs(c) > W / 2 || y < lipY + minAbove) continue;
    n++;
    top = Math.max(top, y - lipY);
    first ??= `along ${a.toFixed(1)} across ${c.toFixed(1)} height ${(y - lipY).toFixed(2)} over the lip (${t.mesh})`;
  }
  return { n, top: n > 0 ? top : 0, first };
}

/**
 * How far (m) inside the footprint's edge the deck samples start. A reef's mound is organic and rounds its outline off: its lip row
 * 0.5 m in already stands 9 cm under the plane at 'high' (the very edge up to 43 cm; sound from 1 m in), and the 'low' mound
 * is coarser (20 cm under at 1 m in, sound from 1.5 m). Everything else is a straight wedge to the edge.
 */
export const deckInset = (kind: RampDef['kind'], quality: QualityPreset = 'high'): number => (kind !== 'reef' ? 0.15 : quality === 'low' ? 1.5 : 1.0);

export interface RampProbe {
  index: number;
  def: RampDef;
  /** The pose with the live lip height the probe was taken at. */
  pose: RampPose;
  /** Solid triangles that exist near the ramp only because the layout has ramps. */
  owned: Tri[];
  /** Deck coverage over everything drawn. */
  deck: DeckReport;
  /** The same coverage counting surfaces down to `below` m under the plane as deck (courses whose art cuts relief into it). */
  deckWithin(below: number): DeckReport;
  /** What the ramp's own meshes put over its deck (above DECK_ABOVE), and what everything else puts there. */
  ownedOver: DeckReport['over'];
  foreignOver: DeckReport['over'];
  extent: ExtentReport;
  corridor: CorridorReport;
  gaps: { left: number; right: number };
  /** The inset (m) the deck samples were taken at (see `deckInset`). */
  inset: number;
}

/**
 * Everything the headless tests know about how ramp `i` is drawn right now. `full` / `bare` must already be at the same sim time and
 * catastrophe phase (`setWorld`); `height` is the live lip height (beat ramps).
 */
export function probeRamp(full: DrawnCourse, bare: DrawnCourse, i: number, height?: number): RampProbe {
  const def = full.layout.ramps[i]!;
  const pose = poseAt(full.poses[i]!, height ?? def.height);
  const b = rampBounds(pose, 6);
  const all = trianglesIn(full.runtime.group, b.x0, b.x1, b.z0, b.z1);
  const owned = rampOnly(full, bare, i);
  const ownedKeys = keysOf(owned);
  const inset = deckInset(def.kind, full.quality);
  const everything = new TriIndex(all);
  const deck = deckReport(everything, pose, 6, inset);
  const deckWithin = (below: number): DeckReport => deckReport(everything, pose, 6, inset, 0.5, below);
  const ownedOver = deckReport(new TriIndex(owned), pose, 6, inset).over;
  const foreignOver = deckReport(new TriIndex(all.filter((t) => !ownedKeys.has(triKey(t)))), pose, 6, inset).over;
  const extent = extentReport(new TriIndex(owned.filter((t) => t.ny > 0.3)), pose);
  return { index: i, def, pose, inset, owned, deck, deckWithin, ownedOver, foreignOver, extent, corridor: corridorReport(owned, pose), gaps: bankGaps(full, pose) };
}

/** A 53-bit hash of the 5 cm key of a triangle (a Set of strings for a whole course would not fit in memory). */
export function triHash(t: Tri): number {
  const r = (v: number): number => Math.round(v * 20);
  const vs = [[r(t.ax), r(t.ay), r(t.az)], [r(t.bx), r(t.by), r(t.bz)], [r(t.cx), r(t.cy), r(t.cz)]].sort((p, q) => p[0]! - q[0]! || p[1]! - q[1]! || p[2]! - q[2]!);
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (const v of vs) {
    for (const x of v) {
      h1 = Math.imul(h1 ^ x, 0x01000193); h1 ^= h1 >>> 15;
      h2 = Math.imul(h2 ^ (x + 0x9e3779b9), 0x85ebca6b); h2 ^= h2 >>> 13;
    }
  }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);
}

export interface OrphanReport {
  /** Solid kit / ramp triangles of the whole course that exist only because the layout has ramps. */
  owned: number;
  /** Distance from the footprint of the nearest ramp to the farthest of them, m. */
  farthest: number;
  /** Their count by distance band from the nearest footprint: [0, 2), [2, 6), [6, 15), [15, 30), 30+. */
  bands: number[];
  /** The farthest one: mesh and where. */
  where: string | null;
  /** Per mesh name: how many of them lie 15 m or more from every footprint, and the farthest, m. */
  far: Record<string, { n: number; max: number }>;
}

/**
 * Whole-course differential: every solid triangle of the kit chunks and ramp groups the full build has and the ramp-free build lacks
 * (hidden catastrophe ramps count only once shown, so call `setWorld(t, 2)` on both first), measured from the nearest ramp footprint.
 * Anything far from every ramp is a ramp drawn where there is none (or leftovers of a ramp that is not there).
 *
 * The emissive kit meshes are left out: lit posts and geysers are planned from the layout's ramps (Caldera puts a geyser on every
 * stone ramp of the bay and spaces its posts by them), so their difference reaches the whole course and says nothing about ramps.
 */
export function orphanReport(full: DrawnCourse, bare: DrawnCourse, ignore: (mesh: string) => boolean = () => false): OrphanReport {
  const bareKeys = new Set<number>();
  const inf = 1e9;
  const accept = (name: string): boolean => isRampMesh(name) && !name.includes(':emissive') && !ignore(name);
  eachTriangle(bare.runtime.group, -inf, inf, -inf, inf, accept, (t) => { if (!t.soft) bareKeys.add(triHash(t)); });
  const poses = full.poses;
  const bands = [0, 0, 0, 0, 0];
  const far: Record<string, { n: number; max: number }> = {};
  let owned = 0, farthest = 0;
  let where: string | null = null;
  eachTriangle(full.runtime.group, -inf, inf, -inf, inf, accept, (t) => {
    if (t.soft || bareKeys.has(triHash(t))) return;
    owned++;
    const x = (t.ax + t.bx + t.cx) / 3, z = (t.az + t.bz + t.cz) / 3;
    let near = Infinity;
    for (const p of poses) {
      const dx = x - p.x, dz = z - p.z;
      const a = dx * p.fx + dz * p.fz, c = dx * p.rx + dz * p.rz;
      near = Math.min(near, Math.hypot(Math.max(0, Math.abs(a) - p.def.length / 2), Math.max(0, Math.abs(c) - p.def.width / 2)));
    }
    bands[near < 2 ? 0 : near < 6 ? 1 : near < 15 ? 2 : near < 30 ? 3 : 4]!++;
    if (near >= 15) { const e = far[t.mesh] ?? (far[t.mesh] = { n: 0, max: 0 }); e.n++; e.max = Math.max(e.max, near); }
    if (near > farthest) { farthest = near; where = `${t.mesh} at (${x.toFixed(1)}, ${t.ay.toFixed(1)}, ${z.toFixed(1)})`; }
  });
  return { owned, farthest, bands, where, far };
}
