/**
 * THE MAIN-LINE SET PIECES OF ZONES 1 AND 2 (docs/tracks/synesthesia-ride-design.md, sections 2 and 4; build part 21): the
 * tie-dye half-pipe's skirts (src/tracks/scenery/synesthesia/ride/halfPipe.ts) and the jellyfish corkscrew (ride/jelly.ts: the giant
 * jellyfish, the two bells the tentacle veils hang from, and the trail of pods). Headless: it cannot see anything on screen, so it
 * checks what a machine can check about two pieces of scenery that have to be a ride and keep the owner's rules.
 *
 *  - THE PLAN, HALF-PIPE: a skirt on both sides from the start of the pipe to its end, but for the Lava Lamp Grotto's mouth on the
 *    left, which stays open; it grows over the 60 m before the ride and fades over the 70 m after it; where the canyon's wall stands
 *    close to the water the lip hangs from the wall's own crest (checked against the canyon mesh as built), and where it does not
 *    it hangs free, a curtain from a root 36 m over the edge; the two blend smoothly; a rib arches under it every 80 m.
 *  - THE PLAN, JELLYFISH: the giant stands on the corkscrew's axis with its rim two thirds of the way up the climb and nothing of it
 *    (tentacles swaying included) within 4 m of the river's inner edge; the two veil bells are read from the layout's 'veil' curtains
 *    and have their rims 26.6 m over the LOCAL water, bank included; the pods run 12 m apart in three leaps outside the outer edge.
 *  - CLEARANCE: no vertex of anything either piece adds stands in the clear volume of any channel (checked independently of the
 *    builders' own checks, over the vertices and a lattice across big faces, with the shaders' own motion added at its extreme), at
 *    every quality. The only motion that can move a vertex is up (the skirts' tips and the bells' crowns on the beat).
 *  - THE RULES OF THE OWNER: every repeating thing keeps to the registered patterns (paint bands, ripple and ribs every 80 m,
 *    one bead per strand at the 72 m rhythm, pods 12 m apart), no audio band reaches a material, no overlay (every mesh is a world
 *    mesh that depth-tests and the additive ones write no depth), no text, steady lights, and every shader builds to WGSL and GLSL.
 *  - THE BUDGET: a handful of draws and a few thousand triangles, fewer at lower quality; both pieces are registered with the
 *    ride's registry and culled by distance as one piece each.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import {
  LAMP_MAX_HZ, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, PATTERN_TRAVEL_MPS, patternHz, patternIsSafe,
} from '../src/core/flashSafety';
import { clamp } from '../src/core/math';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { RIDE_ARC_CENTRES, RIDE_LANDMARKS, RIDE_RIDES } from '../src/tracks/layouts/ride/landmarks';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import type { BuildContext, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildSynCanyon, pipeShare, planWall } from '../src/tracks/scenery/synesthesia/canyon';
import { withRoomCulling } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { ridePieces } from '../src/tracks/scenery/synesthesia/ride';
import {
  MOUTH_TAPER_M, PIPE_CREST_OFFSET_M, RIB_R, SKIRT_BAND_M, SKIRT_BREATH_M, SKIRT_COLS, SKIRT_CURL_M, SKIRT_CURTAIN_M,
  SKIRT_FREE_GAP_M, SKIRT_FREE_H_M, SKIRT_MIN_SHARE, SKIRT_RIPPLE, SKIRT_SPARE_M, SKIRT_TURN,
  mouthKeepOut, planSkirt, ribRows, skirtSection, skirtStep, type SkirtPlan,
} from '../src/tracks/scenery/synesthesia/ride/halfPipe';
import {
  BEAD_M, BEAD_MPS, CANOPY, CORKSCREW_S0, CORKSCREW_S1, GIANT, GIANT_CLEAR_M, POD_SPACING_M, POD_TRAIL, POD_VERTICES, SWAY_PERIOD_S,
  canopyFits, corkscrewFacts, giantReach, planCanopies, planGiant, planPods, veilCurtains, wantedCanopies,
} from '../src/tracks/scenery/synesthesia/ride/jelly';
import { CLEAR_H, SYN_PATTERNS, synShared, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';
import { TrackSpline } from '../src/tracks/TrackSpline';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const T = 120_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const HALFPIPE_PIECE = ridePieces.find((p) => p.id === 'halfPipe')!;
const JELLY_PIECE = ridePieces.find((p) => p.id === 'jelly')!;
const SKIRT_MESH = 'syn:halfPipe:skirts';
const DOMES = 'syn:jelly:domes';
const STRANDS = 'syn:jelly:strands';
const JELLY_MESHES = [DOMES, STRANDS];

// ───────────────────────────── harness ─────────────────────────────

interface Built {
  quality: QualityPreset;
  ctx: BuildContext;
  shared: SynShared;
  root: THREE.Group;
  lights: LightSource[];
  parts: ReturnType<typeof createBuildContext>['dynamics'];
  dispose(): void;
}

/** A bare build context for `quality` with the half-pipe and the jellyfish built on it as the ride's registry builds them. */
function build(quality: QualityPreset, canyon = false): Built {
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return src; } } };
  const shared = synShared(ctx);
  if (canyon) buildSynCanyon(ctx);
  withRoomCulling(ctx, () => HALFPIPE_PIECE.build(ctx), HALFPIPE_PIECE.cullM);
  withRoomCulling(ctx, () => JELLY_PIECE.build(ctx), JELLY_PIECE.cullM);
  rt.kit.flush(rt.root);
  rt.root.updateMatrixWorld(true);
  return {
    quality, ctx, shared, root: rt.root, lights, parts: rt.dynamics,
    dispose(): void {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

const builds = new Map<string, Built>();
function built(quality: QualityPreset, canyon = false): Built {
  const key = `${quality}:${canyon}`;
  let b = builds.get(key);
  if (!b) builds.set(key, (b = build(quality, canyon)));
  return b;
}

function meshesOf(b: Built, test: (mesh: THREE.Mesh) => boolean): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  b.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && test(mesh)) out.push(mesh);
  });
  return out;
}
const jellyMeshes = (b: Built): THREE.Mesh[] => meshesOf(b, (m) => JELLY_MESHES.includes(m.name));
/** Everything either piece puts on screen: its meshes, and the kit's merged neon of the half-pipe (nothing else is built here). */
const allMeshes = (b: Built): THREE.Mesh[] => meshesOf(b, (m) => m.name === SKIRT_MESH || JELLY_MESHES.includes(m.name) || m.name.startsWith('kit:'));

const trianglesOf = (mesh: THREE.Mesh): number => {
  const per = (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3;
  return per * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
};

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
}

/** How far a point is inside any channel's clear volume (above its water, below 24 m): sampled every 2 m of every branch. */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const s = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let d = 0; d <= length; d += 2) {
        spline.sampleAt(b, d, 0, s);
        const h = Math.hypot(s.tx, s.tz) || 1;
        const cut: Cut = {
          x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth, bank: s.bankTan,
        };
        const reach = s.halfWidth + 2;
        for (let ix = Math.floor((cut.x - reach) / 32); ix <= Math.floor((cut.x + reach) / 32); ix++) {
          for (let iz = Math.floor((cut.z - reach) / 32); iz <= Math.floor((cut.z + reach) / 32); iz++) {
            const key = `${ix},${iz}`;
            const list = this.cells.get(key);
            if (list) list.push(cut);
            else this.cells.set(key, [cut]);
          }
        }
      }
    }
  }

  intrusion(x: number, y: number, z: number): number | null {
    const list = this.cells.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`);
    if (!list) return null;
    for (const c of list) {
      const dx = x - c.x;
      const dz = z - c.z;
      const along = dx * c.tx + dz * c.tz;
      if (Math.abs(along) > 1.05) continue;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(u) > c.hw - 0.1) continue;
      const above = y - (c.y + u * c.bank + along * c.ty);
      if (above > 0.1 && above < CLEAR_H - 0.2) return above;
    }
    return null;
  }
}

const channels = new Channels();

/** The world matrices a mesh is drawn with: its own, or one per instance. */
function matricesOf(mesh: THREE.Mesh): THREE.Matrix4[] {
  const instances = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
  if (!instances) return [mesh.matrixWorld];
  const out: THREE.Matrix4[] = [];
  for (let i = 0; i < instances.count; i++) {
    const m = new THREE.Matrix4();
    instances.getMatrixAt(i, m);
    out.push(m.premultiply(mesh.matrixWorld));
  }
  return out;
}

/** World vertices plus a lattice over big triangles, so a large face cannot cut a channel between its corners. */
function forSurfacePoints(mesh: THREE.Mesh, visit: (x: number, y: number, z: number) => void): void {
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (const matrix of matricesOf(mesh)) {
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(matrix);
      b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1).applyMatrix4(matrix);
      c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2).applyMatrix4(matrix);
      const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      const n = Math.min(24, Math.max(1, Math.ceil(longest / 2.5)));
      for (let p = 0; p <= n; p++) {
        for (let q = 0; q <= n - p; q++) {
          const u = p / n;
          const v = q / n;
          const w = 1 - u - v;
          visit(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
        }
      }
    }
  }
}

/** World vertices only. */
function forVertices(mesh: THREE.Mesh, visit: (x: number, y: number, z: number) => void): void {
  const pos = mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (const matrix of matricesOf(mesh)) {
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      visit(v.x, v.y, v.z);
    }
  }
}

/** The world vertices of `mesh` whose attribute `name` (component `k`) passes `test`: the giant's bell or a veil bell of the domes, a strand or a pod. */
function verticesWhere(mesh: THREE.Mesh, name: string, k: 0 | 1 | 2, test: (value: number) => boolean): THREE.Vector3[] {
  const attr = mesh.geometry.getAttribute(name);
  const pos = mesh.geometry.getAttribute('position');
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    const value = k === 0 ? attr.getX(i) : k === 1 ? attr.getY(i) : attr.getZ(i);
    if (test(value)) out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  }
  return out;
}

/** The main-loop cross-section nearest world (x, z) within `s0..s1`: its distance, lateral offset, half width and local water. */
function mainStationAt(x: number, z: number, s0: number, s1: number): { s: number; u: number; hw: number; water: number; dist: number } {
  const q = createTrackSample();
  let best = { s: s0, u: 0, hw: 0, water: 0, dist: Infinity };
  for (let s = s0; s <= s1; s += 1) {
    spline.sampleAt(0, s, 0, q);
    const dist = Math.hypot(x - q.cx, z - q.cz);
    if (dist < best.dist) {
      const u = (x - q.cx) * q.rx + (z - q.cz) * q.rz;
      best = { s, u, hw: q.halfWidth, water: q.cy + clamp(u, -q.halfWidth, q.halfWidth) * q.bankTan, dist };
    }
  }
  return best;
}

const MOUTH = RIDE_LANDMARKS.mouthGrotto;
const PIPE = RIDE_RIDES.find((r) => r.id === 'halfPipe')!;

// ───────────────────────────── the half-pipe: the plan ─────────────────────────────

describe('the half-pipe skirts: the plan', () => {
  const b = built('high', true);
  const left = planSkirt(b.ctx, b.shared, -1);
  const right = planSkirt(b.ctx, b.shared, 1);

  const coverage = (plan: SkirtPlan, s0: number, s1: number): number => {
    const rows = plan.rows.filter((r) => r.s >= s0 && r.s <= s1);
    return rows.filter((r) => r.share >= 0.5).length / rows.length;
  };

  it('has a skirt on both sides along the whole pipe, but for the grotto\'s mouth on the left', () => {
    // from the end of the growing-in to the start of the fading-out (pipeShare is 1 from s 661 to 930)
    expect(coverage(right, PIPE.s0, 930)).toBeGreaterThanOrEqual(0.97);
    expect(coverage(left, MOUTH.s1 + MOUTH_TAPER_M, 930)).toBeGreaterThanOrEqual(0.97);
    expect(right.runs.length).toBeGreaterThanOrEqual(1);
    expect(left.runs.length).toBeGreaterThanOrEqual(1);
  });

  it('leaves the Lava Lamp Grotto\'s mouth open: nothing over it on the left, and the right side untouched', () => {
    expect(MOUTH.side).toBe(-1);
    for (const row of left.rows) {
      if (row.s >= MOUTH.s && row.s <= MOUTH.s1) expect(row.share, `left s ${row.s}`).toBe(0);
    }
    // the keep-out grows back smoothly after the mouth, and is nothing on the other side
    expect(mouthKeepOut(MOUTH.s, -1)).toBe(0);
    expect(mouthKeepOut(MOUTH.s1, -1)).toBe(0);
    expect(mouthKeepOut(MOUTH.s1 + MOUTH_TAPER_M, -1)).toBe(1);
    expect(mouthKeepOut(MOUTH.s1 + MOUTH_TAPER_M / 2, -1)).toBeGreaterThan(0.2);
    expect(mouthKeepOut(MOUTH.s1 + MOUTH_TAPER_M / 2, -1)).toBeLessThan(0.8);
    for (let s = 600; s <= 1000; s += 7) expect(mouthKeepOut(s, 1)).toBe(1);
    expect(right.rows.filter((r) => r.s >= MOUTH.s && r.s <= MOUTH.s1).every((r) => r.share > 0.5)).toBe(true);
    // no built skirt row stands over the mouth either
    for (const [first, last] of left.runs) {
      for (let r = first; r <= last; r++) expect(left.rows[r]!.s < MOUTH.s || left.rows[r]!.s > MOUTH.s1).toBe(true);
    }
  });

  it('grows over the 60 m before the ride and fades over the 70 m after it, as the canyon\'s own pipe silhouette does', () => {
    for (const plan of [left, right]) {
      for (const row of plan.rows) {
        expect(row.share).toBeLessThanOrEqual(pipeShare(row.s) + 1e-9);
        if (row.s <= 601 || row.s >= 1000) expect(row.share).toBe(0);
        if (row.share > 0) expect(row.share).toBeGreaterThanOrEqual(SKIRT_MIN_SHARE);
      }
      // no run is a stub: every run grows past a share of 0.4 (the approach to the mouth is held back, not left as a sliver)
      for (const [first, last] of plan.runs) {
        expect(last - first + 1).toBeGreaterThanOrEqual(3);
        expect(Math.max(...plan.rows.slice(first, last + 1).map((r) => r.share))).toBeGreaterThanOrEqual(0.4);
      }
    }
    expect(right.rows.find((r) => r.s >= 640 && r.s < 644)!.share).toBeLessThan(0.9);
    expect(right.rows.find((r) => r.s >= 700)!.share).toBeGreaterThan(0.99);
  });

  it('hangs from the canyon\'s crest where the wall stands close to the water (checked against the canyon mesh as built)', () => {
    let attached = 0;
    for (const side of [-1, 1] as const) {
      const plan = side < 0 ? left : right;
      const canyon = meshesOf(b, (m) => m.name === `syn:canyon:${side < 0 ? 'left' : 'right'}`)[0];
      expect(canyon, 'the canyon mesh of that side').toBeDefined();
      const wall: THREE.Vector3[] = [];
      forVertices(canyon!, (x, y, z) => wall.push(new THREE.Vector3(x, y, z)));
      for (const row of plan.rows) {
        if (row.hold < 0.95 || row.share < 0.9) continue;
        attached++;
        const here = new THREE.Vector3(row.ax, row.ay, row.az);
        const near = Math.min(...wall.map((p) => p.distanceTo(here)));
        // a crest vertex is within half a canyon row (4 m) along it, a fold (3.6 m) across it and 1.5 m of its jitter high
        expect(near, `side ${side} s ${row.s.toFixed(0)}`).toBeLessThan(6.5);
      }
    }
    expect(attached).toBeGreaterThan(20);
  });

  it('hangs free where it has no wall: a root SKIRT_FREE_H_M over the edge water, SKIRT_FREE_GAP_M beyond the edge', () => {
    let free = 0;
    for (const plan of [left, right]) {
      for (const row of plan.rows) {
        if (row.share === 0 || row.hold > 1e-9) continue;
        free++;
        expect(row.ay - row.edgeY, `s ${row.s}`).toBeCloseTo(SKIRT_FREE_H_M, 6);
        const u = (row.ax - row.cx) * row.rx + (row.az - row.cz) * row.rz;
        expect(Math.abs(u) - row.hw, `s ${row.s}`).toBeCloseTo(SKIRT_FREE_GAP_M, 6);
        // and a lip over the water, never behind the root: the inward vector points at the centre line
        expect(row.ix * row.rx + row.iz * row.rz).toBeCloseTo(-Math.sign(u), 6);
      }
    }
    expect(free).toBeGreaterThan(60);
  });

  it('blends the two smoothly: the root never jumps from one row to the next', () => {
    for (const plan of [left, right]) {
      for (const [first, last] of plan.runs) {
        for (let r = first + 1; r <= last; r++) {
          const a = plan.rows[r - 1]!;
          const c = plan.rows[r]!;
          const step = c.s - a.s;
          const jump = Math.hypot(c.ax - a.ax, c.ay - a.ay, c.az - a.az);
          expect(jump, `side ${plan.side} s ${a.s.toFixed(0)}`).toBeLessThan(step * 2 + 1);
          expect(Math.abs(c.hold - a.hold), `hold at s ${a.s.toFixed(0)}`).toBeLessThan(0.45);
        }
      }
    }
  });

  it('reads the canyon\'s own wall plan: the roots stand where its base line and the lean of its crest put them', () => {
    const wall = planWall(b.ctx, b.shared, 1, 8);
    expect(wall.stations.length).toBeGreaterThan(40);
    // the crest offset is the canyon's PIPE_PROFILE crest column, a number copied into halfPipe.ts that this test pins to the real wall
    expect(PIPE_CREST_OFFSET_M).toBe(-3.4);
    const row = right.rows.find((r) => r.s >= 860 && r.hold > 0.99)!;
    expect(row).toBeDefined();
    const i = Math.round(((row.s - wall.stations[0]!) / (wall.stations[wall.stations.length - 1]! - wall.stations[0]!)) * (wall.stations.length - 1));
    const q = createTrackSample();
    spline.sampleAt(0, wall.stations[i]!, 0, q);
    const u = (row.ax - q.cx) * q.rx + (row.az - q.cz) * q.rz;
    // within a row's worth of the canyon's own base line + the crest's lean
    expect(Math.abs(u - (wall.offsets[i]! + PIPE_CREST_OFFSET_M))).toBeLessThan(3);
  });

  it('has the same plan twice', () => {
    const again = planSkirt(b.ctx, b.shared, 1);
    expect(again.rows).toEqual(right.rows);
    expect(again.runs).toEqual(right.runs);
  });
});

// ───────────────────────────── the half-pipe: the curl ─────────────────────────────

describe('the half-pipe skirts: the curl', () => {
  const b = built('high', true);
  const right = planSkirt(b.ctx, b.shared, 1);
  const full = right.rows.find((r) => r.s >= 880 && r.share > 0.99 && r.hold > 0.99)!;
  const free = right.rows.find((r) => r.s >= 700 && r.share > 0.99 && r.hold === 0)!;

  it('is a lip that rises, curls in over the water and droops at its tip', () => {
    expect(full).toBeDefined();
    expect(free).toBeDefined();
    for (const row of [full, free]) {
      const section = skirtSection(row);
      expect(section).toHaveLength(SKIRT_COLS);
      const root = section[1]!.p;
      const tip = section[SKIRT_COLS - 1]!.p;
      const highest = Math.max(...section.map((v) => v.p[1]));
      // up past the root by most of the curl's radius (the radius ripples by SKIRT_RIPPLE), the tip a little under the top
      expect(highest - root[1]).toBeGreaterThan(SKIRT_CURL_M * (1 - SKIRT_RIPPLE) * 0.9);
      expect(highest - tip[1]).toBeGreaterThan(0.5);
      // in toward the centre line: the tip is over the water, well inside the root
      const rootU = Math.abs((root[0] - row.cx) * row.rx + (root[2] - row.cz) * row.rz);
      const tipU = Math.abs((tip[0] - row.cx) * row.rx + (tip[2] - row.cz) * row.rz);
      expect(rootU - tipU).toBeGreaterThan(SKIRT_CURL_M * (1 - SKIRT_RIPPLE) * (1 - Math.cos(SKIRT_TURN)) - 0.5);
      expect(rootU - tipU).toBeLessThan(SKIRT_CURL_M * (1 + SKIRT_RIPPLE) * (1 - Math.cos(SKIRT_TURN)) + 0.5);
      // the arc along it only grows, and the paint's lip coordinate runs 0 .. 1 with the hem at 0
      section.forEach((v, k) => {
        if (k > 0) expect(v.arc).toBeGreaterThan(section[k - 1]!.arc);
        if (k > 0) expect(v.lip).toBeGreaterThan(section[k - 1]!.lip - 1e-12);
      });
      expect(section[0]!.lip).toBe(0);
      expect(section[SKIRT_COLS - 1]!.lip).toBe(1);
    }
  });

  it('has a curtain below a free lip (its foot stays 24 m over the edge) and a hidden hem under an attached one', () => {
    const curtain = skirtSection(free);
    expect(curtain[1]!.p[1] - curtain[0]!.p[1]).toBeCloseTo(SKIRT_CURTAIN_M, 6);
    expect(curtain[0]!.p[1] - free.edgeY).toBeGreaterThanOrEqual(CLEAR_H + SKIRT_SPARE_M);
    const held = skirtSection(full);
    expect(held[1]!.p[1] - held[0]!.p[1]).toBeCloseTo(3, 6);
  });

  it('keeps every vertex over a channel at least 24 m + spare over the LOCAL water (the bank counts), on every row of every run', () => {
    let over = 0;
    for (const side of [-1, 1] as const) {
      const plan = planSkirt(b.ctx, b.shared, side);
      for (const [first, last] of plan.runs) {
        for (let r = first; r <= last; r++) {
          const row = plan.rows[r]!;
          for (const v of skirtSection(row)) {
            const u = (v.p[0] - row.cx) * row.rx + (v.p[2] - row.cz) * row.rz;
            if (Math.abs(u) > row.hw + 0.5) continue;
            over++;
            const water = row.cy + clamp(u, -row.hw, row.hw) * row.bankTan;
            expect(v.p[1] - water, `side ${side} s ${row.s.toFixed(0)}`).toBeGreaterThanOrEqual(CLEAR_H + SKIRT_SPARE_M - 1e-9);
          }
        }
      }
    }
    // the lips do reach over the water
    expect(over).toBeGreaterThan(500);
  });

  it('ripples with the registered 80 m rhythm and no faster', () => {
    expect(SKIRT_BAND_M).toBe(SYN_PATTERNS.halfPipeSkirt.periodM);
    expect(SKIRT_BAND_M).toBe(80);
    // a boat at the registry's top speed passes one band in 1.56 s
    expect(patternHz(SYN_PATTERNS.halfPipeSkirt)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(patternIsSafe(SYN_PATTERNS.halfPipeSkirt)).toBe(true);
    // the ripple of the radius has that period: equal radius 80 m apart, and a different one a quarter of a period away
    const at = (s: number): number => {
      const row = { ...full, s, share: 1 };
      const sec = skirtSection(row);
      return Math.hypot(sec[SKIRT_COLS - 1]!.p[0] - sec[1]!.p[0], sec[SKIRT_COLS - 1]!.p[2] - sec[1]!.p[2]);
    };
    expect(at(820)).toBeCloseTo(at(820 + SKIRT_BAND_M), 6);
    expect(Math.abs(at(820) - at(820 + SKIRT_BAND_M / 4))).toBeGreaterThan(0.5);
    // the swing is the registered share and no more
    expect(SKIRT_RIPPLE).toBeLessThanOrEqual(0.25);
  });

  it('puts a rib under the lip in the middle of every 80 m band and no two closer than a band', () => {
    for (const side of [-1, 1] as const) {
      const plan = planSkirt(b.ctx, b.shared, side);
      const rows = ribRows(plan);
      expect(rows.length).toBeGreaterThanOrEqual(side > 0 ? 3 : 2);
      rows.forEach((r, k) => {
        const s = plan.rows[r]!.s;
        const phase = ((s / SKIRT_BAND_M) % 1 + 1) % 1;
        expect(Math.abs(phase - 0.5) * SKIRT_BAND_M, `rib at s ${s}`).toBeLessThanOrEqual(skirtStep(b.ctx) / 2 + 1e-6);
        expect(plan.rows[r]!.share).toBeGreaterThanOrEqual(0.5);
        if (k > 0) expect(s - plan.rows[rows[k - 1]!]!.s).toBeGreaterThanOrEqual(SKIRT_BAND_M - skirtStep(b.ctx));
      });
    }
    // the ribs are thin emitters
    expect(RIB_R).toBeLessThan(1);
  });
});

// ───────────────────────────── the half-pipe: what is built ─────────────────────────────

describe('the half-pipe skirts: clearance of what is built', () => {
  it('the checker itself catches a vertex planted in the main loop\'s water', () => {
    const q = createTrackSample();
    spline.sampleAt(0, 800, 0, q);
    expect(channels.intrusion(q.cx, q.cy + 5, q.cz)).toBeCloseTo(5, 1);
    expect(channels.intrusion(q.cx, q.cy + 30, q.cz)).toBeNull();
  });

  it.each(QUALITIES)('%s: nothing the half-pipe adds (the skirts, their ribs, buttresses and lip lines) stands in any channel below 24 m', (quality) => {
    const b = built(quality);
    const meshes = meshesOf(b, (m) => m.name === SKIRT_MESH || m.name.startsWith('kit:emissive'));
    expect(meshes.some((m) => m.name === SKIRT_MESH)).toBe(true);
    expect(meshes.filter((m) => m.name.startsWith('kit:emissive')).length).toBeGreaterThanOrEqual(2);
    const bad: string[] = [];
    let checked = 0;
    for (const mesh of meshes) {
      // the jellyfish builds no static neon, so every kit mesh here is the half-pipe's
      forSurfacePoints(mesh, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above !== null && bad.length < 8) bad.push(`${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
    }
    expect(checked).toBeGreaterThan(5000);
    expect(bad).toEqual([]);
  }, T);

  it('keeps the skirts out of the clear volume even at the top of a beat (the tips only lift, so it can only grow)', () => {
    const b = built('high');
    const mesh = meshesOf(b, (m) => m.name === SKIRT_MESH)[0]!;
    const a = mesh.geometry.getAttribute('aSkirt');
    const pos = mesh.geometry.getAttribute('position');
    let lifted = 0;
    for (let i = 0; i < pos.count; i++) {
      const lip = a.getZ(i);
      // what the shader adds is lip^2 x swell x SKIRT_BREATH_M in y only: at most SKIRT_BREATH_M, never negative
      const lift = lip * lip * 1 * SKIRT_BREATH_M;
      expect(lift).toBeGreaterThanOrEqual(0);
      expect(lift).toBeLessThanOrEqual(SKIRT_BREATH_M);
      if (lift > 0.5) {
        lifted++;
        expect(channels.intrusion(pos.getX(i), pos.getY(i) + lift, pos.getZ(i))).toBeNull();
      }
    }
    expect(lifted).toBeGreaterThan(100);
    expect(mesh.geometry.boundingSphere!.radius).toBeGreaterThan(SKIRT_BREATH_M);
    // the source adds nothing but a vertical vector to the position
    const source = readFileSync('src/tracks/scenery/synesthesia/ride/halfPipe.ts', 'utf8');
    expect(source).toMatch(/m\.positionNode = T\.positionLocal\.add\(T\.vec3\(0, /);
  });

  it('builds neon on the lips, ribs and buttresses where they are clear of every channel', () => {
    const b = built('high');
    const neon = meshesOf(b, (m) => m.name.startsWith('kit:emissive'));
    const tris = neon.reduce((n, m) => n + trianglesOf(m), 0);
    // several colours: orange and teal lips, the rainbow ribs
    expect(new Set(neon.map((m) => m.name.split(':')[2])).size).toBeGreaterThanOrEqual(4);
    expect(tris).toBeGreaterThan(300);
    expect(tris).toBeLessThan(6000);
  });
});

// ───────────────────────────── the jellyfish: the plan ─────────────────────────────

describe('the jellyfish corkscrew: the plan', () => {
  const b = built('high');
  const facts = corkscrewFacts(b.ctx);
  const plan = planGiant(b.ctx);
  const core = RIDE_ARC_CENTRES.corkscrew;

  it('fills the corkscrew\'s core: on its axis, the rim two thirds of the way up the climb, the tentacles down to the sea', () => {
    expect(CORKSCREW_S0).toBe(1000);
    expect(CORKSCREW_S1).toBe(1756);
    expect(facts.yStart).toBeCloseTo(12, 1);
    expect(facts.yEnd).toBeCloseTo(54, 1);
    expect(plan.x).toBe(core.x);
    expect(plan.z).toBe(core.z);
    expect(plan.rimY).toBeCloseTo(facts.yStart + GIANT.rimShare * (facts.yEnd - facts.yStart), 6);
    expect(plan.rimY).toBeGreaterThan(facts.yStart + 20);
    expect(plan.rimY).toBeLessThan(facts.yEnd);
    expect(plan.crownY - plan.rimY).toBe(GIANT.domeH);
    // the longest strand ends above the sea and below the start of the climb
    expect(plan.footY).toBeGreaterThan(3);
    expect(plan.footY).toBeLessThan(facts.yStart);
    const ends = plan.strands.map((s) => plan.rimY + s.top - s.length);
    expect(Math.min(...ends)).toBeGreaterThanOrEqual(plan.footY - 1e-6);
    expect(Math.min(...ends)).toBeLessThan(plan.footY + 8);
    expect(plan.strands.filter((s) => s.kind === 0)).toHaveLength(GIANT.tentacles);
    expect(plan.strands.filter((s) => s.kind === 1)).toHaveLength(GIANT.arms);
  });

  it('stands clear of the river: its reach is GIANT_CLEAR_M or more inside the inner edge, and inside the swarm\'s keep-out', async () => {
    expect(facts.innerEdge).toBeGreaterThan(54);
    expect(giantReach()).toBeLessThanOrEqual(facts.innerEdge - GIANT_CLEAR_M);
    const whales = await import('../src/tracks/scenery/synesthesia/whales');
    expect(giantReach()).toBeLessThan(whales.JELLY_CORE_KEEP_OUT_M);
    // the same, from the geometry: the farthest vertex of the bell and of every strand, then each one's worst motion on top
    // (the bell swells by a share of its radius; a strand sways in two directions at once and whips outward)
    const farOf = (points: readonly THREE.Vector3[]): number => Math.max(...points.map((p) => Math.hypot(p.x - core.x, p.z - core.z)));
    const domes = meshesOf(b, (m) => m.name === DOMES)[0]!;
    const strandMesh = meshesOf(b, (m) => m.name === STRANDS)[0]!;
    // the giant's bell is the dome vertices with a 1 in aSty.z; a strand is a strand vertex that is not a pod (aKind 2)
    const bell = farOf(verticesWhere(domes, 'aSty', 2, (v) => v > 0.5));
    const strands = farOf(verticesWhere(strandMesh, 'aKind', 0, (v) => v < 1.5));
    expect(bell).toBeLessThanOrEqual(GIANT.bellR * (1 + GIANT.lappetFlare) + 1e-3);
    expect(bell).toBeGreaterThan(GIANT.bellR * 0.99);
    expect(strands).toBeLessThan(bell);
    expect(bell * (1 + GIANT.swellShare)).toBeLessThanOrEqual(facts.innerEdge - GIANT_CLEAR_M);
    expect(strands + GIANT.swayM * Math.SQRT2 + GIANT.whipM).toBeLessThanOrEqual(facts.innerEdge - GIANT_CLEAR_M);
  });

  it('is deterministic: a second plan is the same', () => {
    expect(planGiant(b.ctx)).toEqual(plan);
    expect(planPods(b.ctx, b.shared)).toEqual(planPods(b.ctx, b.shared));
  });

  it('reads its two veil bells from the layout\'s \'veil\' curtains of this ride, at the landmarks', () => {
    const veils = veilCurtains(b.ctx);
    expect(veils.map((v) => v.s)).toEqual([RIDE_LANDMARKS.veilJellyA.s, RIDE_LANDMARKS.veilJellyB.s]);
    for (const v of veils) {
      const def = layout.curtains.find((c) => c.s === v.s && c.style === 'veil')!;
      expect(def).toBeDefined();
      expect(v.width).toBe(def.width);
      expect(v.height).toBe(def.height);
    }
    // the Bell Tower's stained-glass veils are veils too, but not this ride's: they get no jellyfish
    expect(layout.curtains.filter((c) => c.style === 'veil').length).toBeGreaterThan(veils.length);
    const wanted = wantedCanopies(b.ctx);
    expect(wanted).toHaveLength(2);
    wanted.forEach((c, i) => {
      const v = veils[i]!;
      expect(c.s).toBe(v.s);
      expect(c.u).toBe(v.u);
      // as wide as the veil (and a metre over each side), a rim a little over the strands' tops
      expect(c.halfAcross).toBe(v.width / 2 + 1);
      expect(c.rimH).toBeCloseTo(v.height + (CANOPY.rimH - 26), 9);
      expect(c.rimH).toBeGreaterThanOrEqual(CLEAR_H + 2);
      // the bell stays over the river: across the veil but not past the river's edge
      const q = createTrackSample();
      spline.sampleAt(0, c.s, 0, q);
      expect(Math.abs(c.u) + c.halfAcross).toBeLessThanOrEqual(q.halfWidth);
    });
  });

  it('builds the bell over the second veil in full, and none over the first, which stands under the upper turn of the corkscrew itself', () => {
    const wanted = wantedCanopies(b.ctx);
    const canopies = planCanopies(b.ctx, b.shared);
    expect(canopies.map((c) => c.s)).toEqual([RIDE_LANDMARKS.veilJellyB.s]);
    expect(canopies[0]!.domeH).toBe(CANOPY.domeH);
    expect(canopyFits(b.ctx, b.shared, wanted[1]!)).toBe(true);
    // even as a flat disc the first one has no room: the turn above it is the corkscrew's own last stretch
    expect(canopyFits(b.ctx, b.shared, { ...wanted[0]!, domeH: 0.5 })).toBe(false);
    const q = createTrackSample();
    spline.sampleAt(0, wanted[0]!.s, 0, q);
    // the stretch of the corkscrew above it: the nearest cross-section of the last 120 m, over the same spot
    const here = { x: q.cx, z: q.cz, y: q.cy, bank: q.bankTan };
    let above = { y: 0, d: Infinity, hw: 0 };
    for (let s = CORKSCREW_S1 - 120; s <= CORKSCREW_S1; s += 0.5) {
      spline.sampleAt(0, s, 0, q);
      const d = Math.hypot(q.cx - here.x, q.cz - here.z);
      if (d < above.d) above = { y: q.cy, d, hw: q.halfWidth };
    }
    expect(above.d).toBeLessThan(4);
    // 29 m over its centre line, and under 22 m over its high edge (the bank raises that edge 8 m): the bell's rim is 26.6
    expect(above.y - here.y).toBeLessThan(CANOPY.rimH + CANOPY.domeH * 0.1 + 3);
    expect(above.y - here.y - 20 * here.bank).toBeLessThan(CANOPY.rimH);
  });

  it('runs a trail of pods 12 m apart in three leaps outside the outer edge, from the cache toward the upper turn', () => {
    const pods = planPods(b.ctx, b.shared);
    expect(POD_SPACING_M).toBe(SYN_PATTERNS.notes.periodM);
    expect(POD_SPACING_M).toBe(12);
    expect(pods.length).toBeGreaterThanOrEqual(20);
    expect(pods.length).toBeLessThanOrEqual(40);
    // it starts at the cache, on the cache's side of the river
    expect(pods[0]!.s).toBeCloseTo(RIDE_LANDMARKS.cacheCorkscrew.s, 6);
    const q = createTrackSample();
    let apexes = 0;
    let rising = 0;
    let lastRelative = -Infinity;
    let lastTrend = 0;
    pods.forEach((p, k) => {
      if (k > 0) {
        const chord = Math.hypot(p.x - pods[k - 1]!.x, p.y - pods[k - 1]!.y, p.z - pods[k - 1]!.z);
        // 12 m of trail between two pods (to within a quarter-metre step of the path): the chord is shorter where it bends, never longer
        expect(chord, `pod ${k}`).toBeLessThanOrEqual(POD_SPACING_M + 0.3);
        expect(chord, `pod ${k}`).toBeGreaterThan(POD_SPACING_M * 0.7);
      }
      // outside the outer edge, beyond the river's footprint, on the cache's side
      spline.sampleAt(0, p.s, 0, q);
      const u = (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz;
      expect(Math.sign(u)).toBe(RIDE_LANDMARKS.cacheCorkscrew.side);
      expect(Math.abs(u), `pod ${k}`).toBeGreaterThan(q.halfWidth + POD_TRAIL.outside - 0.5);
      expect(channels.intrusion(p.x, p.y, p.z)).toBeNull();
      expect(b.shared.clear.blocked(p.x, p.y, p.z, POD_TRAIL.radius + 1.5)).toBe(false);
      // leaps: count the turns of its height over the outer edge's water
      const edge = q.cy + Math.sign(u) * q.halfWidth * q.bankTan;
      const relative = p.y - edge;
      const trend = Math.sign(relative - lastRelative);
      if (k > 1 && lastTrend > 0 && trend < 0) apexes++;
      if (k > 0 && relative > lastRelative) rising++;
      lastRelative = relative;
      if (trend !== 0) lastTrend = trend;
    });
    expect(apexes).toBeGreaterThanOrEqual(POD_TRAIL.leaps - 1);
    expect(apexes).toBeLessThanOrEqual(POD_TRAIL.leaps);
    expect(rising).toBeGreaterThan(pods.length * 0.35);
    // it climbs: the last pod is higher over the edge than the first, toward the turn above
    const first = pods[0]!;
    const last = pods[pods.length - 1]!;
    spline.sampleAt(0, first.s, 0, q);
    const edge0 = first.y - (q.cy + q.halfWidth * q.bankTan);
    spline.sampleAt(0, last.s, 0, q);
    const edge1 = last.y - (q.cy + q.halfWidth * q.bankTan);
    expect(edge1).toBeGreaterThan(edge0 + POD_TRAIL.riseM);
    // and it ends well before the corkscrew does
    expect(last.s).toBeLessThan(CORKSCREW_S1 - 100);
  });
});

// ───────────────────────────── the jellyfish: what is built ─────────────────────────────

describe('the jellyfish corkscrew: clearance of what is built', () => {
  it.each(QUALITIES)('%s: nothing the jellyfish adds stands in any channel below 24 m, with the shaders\' motion at its worst', (quality) => {
    const b = built(quality);
    const core = RIDE_ARC_CENTRES.corkscrew;
    const meshes = jellyMeshes(b);
    expect(meshes.map((m) => m.name).sort()).toEqual([...JELLY_MESHES].sort());
    const bad: string[] = [];
    let checked = 0;
    for (const mesh of meshes) {
      forSurfacePoints(mesh, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above !== null && bad.length < 8) bad.push(`${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
    }
    expect(checked).toBeGreaterThan(8000);
    // the motion of the shaders at its extreme, vertex by vertex: the giant's bell swells outward and bobs, a strand sways in two
    // directions at once and whips outward, a veil bell's crown lifts (up only); a pod does not move
    const domes = meshesOf(b, (m) => m.name === DOMES)[0]!;
    const strandMesh = meshesOf(b, (m) => m.name === STRANDS)[0]!;
    const dp = domes.geometry.getAttribute('position');
    const dc = domes.geometry.getAttribute('aSty');
    const db = domes.geometry.getAttribute('aBell');
    for (let i = 0; i < dp.count; i++) {
      const x = dp.getX(i);
      const y = dp.getY(i);
      const z = dp.getZ(i);
      let out: number | null;
      if (dc.getZ(i) > 0.5) {
        const d = Math.hypot(x - core.x, z - core.z) || 1;
        const push = GIANT.bellR * GIANT.swellShare;
        out = channels.intrusion(x + ((x - core.x) / d) * push, y + GIANT.bobM, z + ((z - core.z) / d) * push);
      } else {
        out = channels.intrusion(x, y + (1 - db.getZ(i)) * CANOPY.lift, z);
      }
      if (out !== null && bad.length < 8) bad.push(`dome vertex ${i} moved at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}`);
    }
    const sp = strandMesh.geometry.getAttribute('position');
    const sk = strandMesh.geometry.getAttribute('aKind');
    for (let i = 0; i < sp.count; i++) {
      if (sk.getX(i) > 1.5) continue;
      const x = sp.getX(i);
      const z = sp.getZ(i);
      const d = Math.hypot(x - core.x, z - core.z) || 1;
      const push = GIANT.swayM * Math.SQRT2 + GIANT.whipM;
      const out = channels.intrusion(x + ((x - core.x) / d) * push, sp.getY(i), z + ((z - core.z) / d) * push);
      if (out !== null && bad.length < 8) bad.push(`strand vertex ${i} moved at ${x.toFixed(0)},${z.toFixed(0)}`);
    }
    expect(bad).toEqual([]);
  }, T);

  it('builds the veil bells with their rims 26 m or more over the LOCAL water everywhere, the bank included, and over the river', () => {
    const b = built('high');
    const mesh = meshesOf(b, (m) => m.name === DOMES)[0]!;
    const plans = planCanopies(b.ctx, b.shared);
    expect(plans).toHaveLength(1);
    // the vertices of the veil bells: the domes with a 0 in aSty.z
    const bells = verticesWhere(mesh, 'aSty', 2, (v) => v < 0.5);
    let low = Infinity;
    let checked = 0;
    for (const plan of plans) {
      for (const p of bells) {
        const st = mainStationAt(p.x, p.z, plan.s - plan.halfAlong - 4, plan.s + plan.halfAlong + 4);
        // only the vertices of this bell: those within its footprint of the veil
        if (st.dist > plan.halfAcross + 2 || Math.abs(st.s - plan.s) > plan.halfAlong + 3) continue;
        checked++;
        low = Math.min(low, p.y - st.water);
      }
    }
    expect(checked).toBeGreaterThan(300);
    // the rim is CANOPY.rimH less a scallop, and the local water at the nearest station differs from the exact one by under 0.6 m
    expect(low).toBeGreaterThanOrEqual(plans[0]!.rimH - CANOPY.scallopM - 0.6);
    expect(low).toBeGreaterThan(CLEAR_H + 1);
    // it is a dome: higher in the middle than at the rim by its dome height
    const pos = mesh.geometry.getAttribute('position');
    const sty = mesh.geometry.getAttribute('aSty');
    const t = mesh.geometry.getAttribute('aBell');
    let crown = -Infinity;
    for (let i = 0; i < pos.count; i++) if (sty.getZ(i) < 0.5 && t.getZ(i) < 0.01) crown = Math.max(crown, pos.getY(i));
    const q = createTrackSample();
    spline.sampleAt(0, plans[0]!.s, 0, q);
    expect(crown - q.cy).toBeGreaterThan(plans[0]!.rimH + plans[0]!.domeH * 0.9 - 2);
  });

  it('builds the giant\'s bell and strands in world coordinates about the axis, the rim at its height, and the pods among the strands', () => {
    const b = built('high');
    const plan = planGiant(b.ctx);
    const domes = meshesOf(b, (m) => m.name === DOMES)[0]!;
    const strandMesh = meshesOf(b, (m) => m.name === STRANDS)[0]!;
    // world coordinates (the clearance suite reads the raw geometry): the meshes themselves sit at the origin
    for (const mesh of [domes, strandMesh]) {
      expect(mesh.position.length()).toBe(0);
      expect(mesh.matrixWorld.equals(new THREE.Matrix4())).toBe(true);
    }
    const boxOf = (points: readonly THREE.Vector3[]): THREE.Box3 => new THREE.Box3().setFromPoints(points as THREE.Vector3[]);
    // the bell is 46 m across the rim and 24 m tall over it, about the axis; the strands hang below the rim
    const bell = boxOf(verticesWhere(domes, 'aSty', 2, (v) => v > 0.5));
    expect((bell.min.x + bell.max.x) / 2).toBeCloseTo(plan.x, 0);
    expect((bell.min.z + bell.max.z) / 2).toBeCloseTo(plan.z, 0);
    expect(bell.max.y).toBeCloseTo(plan.crownY, 0);
    expect(bell.max.x - plan.x).toBeGreaterThan(GIANT.bellR * 0.95);
    expect(bell.min.y).toBeLessThan(plan.rimY);
    const strands = boxOf(verticesWhere(strandMesh, 'aKind', 0, (v) => v < 1.5));
    expect(strands.min.y).toBeLessThan(plan.rimY - 25);
    expect(strands.min.y).toBeGreaterThanOrEqual(plan.footY - 1e-3);
    expect(strands.max.y).toBeLessThanOrEqual(plan.rimY + GIANT.domeH);
    // the pods are diamonds in the strands' mesh, one POD_VERTICES run each, centred on the planned pods
    const pods = planPods(b.ctx, b.shared);
    const podPoints = verticesWhere(strandMesh, 'aKind', 0, (v) => v > 1.5);
    expect(podPoints).toHaveLength(pods.length * POD_VERTICES);
    pods.forEach((p, k) => {
      const box = boxOf(podPoints.slice(k * POD_VERTICES, (k + 1) * POD_VERTICES));
      const centre = box.getCenter(new THREE.Vector3());
      expect(Math.hypot(centre.x - p.x, centre.y - p.y, centre.z - p.z), `pod ${k}`).toBeLessThan(1e-3);
      expect(box.max.y - box.min.y).toBeCloseTo(2 * POD_TRAIL.radius, 3);
    });
  });
});

// ───────────────────────────── the rules of the owner ─────────────────────────────

describe('the rules of the owner', () => {
  const sources = ['halfPipe', 'jelly'].map((name) => readFileSync(`src/tracks/scenery/synesthesia/ride/${name}.ts`, 'utf8'));

  it('repeats nothing faster than the registered patterns allow', () => {
    // the half-pipe's paint, ripple and ribs: one band per 80 m
    expect(patternIsSafe(SYN_PATTERNS.halfPipeSkirt)).toBe(true);
    expect(patternHz(SYN_PATTERNS.halfPipeSkirt)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    // the tentacles: the registered period is the bead's period, and it runs at 0.08 Hz
    expect(BEAD_M).toBe(SYN_PATTERNS.tentacles.periodM);
    expect(patternIsSafe(SYN_PATTERNS.tentacles)).toBe(true);
    expect((PATTERN_TRAVEL_MPS + BEAD_MPS) / BEAD_M).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(BEAD_MPS / BEAD_M).toBeLessThan(0.1);
    // one bead to a strand: the longest strand is shorter than the bead's period, so no strand carries two
    const b = built('high');
    expect(Math.max(...planGiant(b.ctx).strands.map((s) => s.length))).toBeLessThan(BEAD_M);
    // the pods are tiny steady emitters 12 m apart
    expect(POD_SPACING_M).toBe(SYN_PATTERNS.notes.periodM);
    expect(SYN_PATTERNS.notes.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    expect(patternIsSafe(SYN_PATTERNS.notes)).toBe(true);
    // the strands sway slowly (11 s a cycle), far under the lamp rule
    expect(1 / SWAY_PERIOD_S).toBeLessThan(LAMP_MAX_HZ / 10);
    expect(SWAY_PERIOD_S).toBeGreaterThanOrEqual(9);
    // and neither source registers anything of its own
    for (const source of sources) expect(source).not.toMatch(/registerPattern\(/);
  });

  it('lets no audio band reach a material: only the beat swell, on geometry, and the governed glow', () => {
    for (const source of sources) {
      expect(source).not.toMatch(/\buBeatImpulse\b|\buBass\b|\buMids\b|\buHighs\b|\buBands\b/);
    }
    // the beat is the course's smooth swell, used in position nodes only
    for (const source of sources) {
      for (const line of source.split('\n')) {
        if (/courseBeat\(/.test(line) && !/^\s*(\/\/|\*)/.test(line) && /emissive|opacity|colorNode/i.test(line)) throw new Error(`beat in brightness: ${line}`);
      }
    }
  });

  it('draws no overlay and no filter: every mesh is a world mesh that depth-tests, and the additive ones write no depth', () => {
    const b = built('high');
    const meshes = allMeshes(b);
    expect(meshes.length).toBeGreaterThanOrEqual(6);
    for (const mesh of meshes) {
      const material = mesh.material as THREE.Material;
      expect(material.depthTest, mesh.name).toBe(true);
      expect(mesh.frustumCulled, mesh.name).toBe(true);
      expect(mesh.renderOrder, mesh.name).toBe(0);
      if (material.name.startsWith('syn:jelly')) {
        expect(material.blending, mesh.name).toBe(THREE.AdditiveBlending);
        expect(material.depthWrite, mesh.name).toBe(false);
      }
      // a world object: finite and standing in the course, never a unit quad in clip space
      let box: THREE.Box3;
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        (mesh as THREE.InstancedMesh).computeBoundingBox();
        box = (mesh as THREE.InstancedMesh).boundingBox!;
      } else {
        mesh.geometry.computeBoundingBox();
        box = mesh.geometry.boundingBox!;
      }
      expect(Number.isFinite(box.min.x + box.max.x + box.min.y + box.max.y + box.min.z + box.max.z)).toBe(true);
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z), mesh.name).toBeGreaterThan(1);
      expect(Math.abs(mesh.position.x) + Math.abs(box.max.x) + Math.abs(box.max.z) + Math.abs(box.min.x), mesh.name).toBeGreaterThan(20);
    }
  });

  it('keeps every light steady: no strobe, no pulse, finite and lit', () => {
    const b = built('high');
    // three down the pipe, the giant's, and one under each veil bell that was built
    expect(b.lights).toHaveLength(3 + 1 + planCanopies(b.ctx, b.shared).length);
    for (const light of b.lights) {
      expect(light.pulse).toBeUndefined();
      expect(light.intensity).toBeGreaterThan(0);
      expect(light.distance).toBeGreaterThan(20);
      expect(Number.isFinite(light.x + light.y + light.z)).toBe(true);
    }
    // the three of the pipe stand over its middle
    const pipe = b.lights.filter((l) => l.intensity === 1500 && l.distance === 90);
    expect(pipe).toHaveLength(3);
    for (const l of pipe) {
      const st = mainStationAt(l.x, l.z, 600, 1000);
      expect(st.dist).toBeLessThan(1);
      expect(l.y - st.water).toBeGreaterThan(5);
    }
    const giant = planGiant(b.ctx);
    const core = b.lights.find((l) => l.x === giant.x && l.z === giant.z)!;
    expect(core).toBeDefined();
    expect(core.y).toBeLessThan(giant.rimY);
  });

  it('says nothing about the visuals: no warning text, no text at all', () => {
    for (const source of sources) {
      expect(source).not.toMatch(/seizure|epilep|photosensitiv|flashing lights|strobe warning|viewer discretion/i);
      expect(source).not.toMatch(/fillText|CanvasTexture|THREE\.Sprite|FontLoader|TextGeometry/);
    }
  });

  it('paints in the course\'s own light: every colour is graded by the course and held to the governed glow', () => {
    for (const source of sources) {
      expect(source).toMatch(/uGlow|courseColor|paintSurface/);
      expect(source).not.toMatch(/emissiveIntensity\s*=|toneMapped\s*=\s*false/);
    }
  });
});

// ───────────────────────────── budget and registry ─────────────────────────────

describe('the budget and the registry', () => {
  it('builds a handful of draws and a few thousand triangles, fewer at lower quality', () => {
    const tris: number[] = [];
    for (const quality of QUALITIES) {
      const b = built(quality);
      const meshes = allMeshes(b);
      // the half-pipe's skirts, the jellyfish's two meshes (the domes, the strands and pods) and the kit's merged neon
      expect(meshes.filter((m) => !m.name.startsWith('kit:')).length, quality).toBe(3);
      expect(meshes.length, quality).toBeLessThanOrEqual(16);
      const total = meshes.reduce((n, m) => n + trianglesOf(m), 0);
      tris.push(total);
      expect(total, quality).toBeGreaterThan(1500);
      expect(total, quality).toBeLessThan(20_000);
    }
    for (let i = 1; i < tris.length; i++) expect(tris[i]!, QUALITIES[i]).toBeLessThanOrEqual(tris[i - 1]!);
    expect(tris[3]!).toBeLessThan(tris[0]! * 0.7);
  });

  it('is registered with the ride\'s registry under the names it keeps, each culled as one piece', () => {
    expect(HALFPIPE_PIECE).toBeDefined();
    expect(JELLY_PIECE).toBeDefined();
    expect(HALFPIPE_PIECE.cullM).toBe(400);
    expect(JELLY_PIECE.cullM).toBe(560);
    const b = built('high');
    const bounded = b.parts.filter((p) => p.bounds).map((p) => p.bounds!);
    const pipe = bounded.find((x) => x.objects.some((o) => o.name === SKIRT_MESH))!;
    expect(pipe).toBeDefined();
    expect(pipe.cullDist).toBe(400);
    const jelly = bounded.find((x) => x.objects.some((o) => o.name === DOMES))!;
    expect(jelly).toBeDefined();
    expect(jelly.cullDist).toBe(560);
    expect(jelly.objects.map((o) => o.name).sort()).toEqual([...JELLY_MESHES].sort());
    // the jellyfish's sphere takes in the giant, both bells and the trail
    expect(jelly.radius).toBeGreaterThan(100);
    const core = RIDE_ARC_CENTRES.corkscrew;
    expect(Math.hypot(jelly.x - core.x, jelly.z - core.z)).toBeLessThan(jelly.radius);
    // the half-pipe's sphere takes in the length of the pipe
    expect(pipe.radius).toBeGreaterThan(120);
  });

  it('builds the same twice: identical geometry', () => {
    const sum = (b: Built): number[] => allMeshes(b).map((m) => {
      const p = m.geometry.getAttribute('position');
      let h = p.count;
      for (let i = 0; i < p.count; i++) h += p.getX(i) * 1.3 + p.getY(i) * 0.7 + p.getZ(i) * 0.1;
      return Math.round(h * 1000);
    });
    const a = build('medium');
    const c = build('medium');
    expect(sum(a)).toEqual(sum(c));
    a.dispose();
    c.dispose();
  });
});

// ───────────────────────────── shader graphs ─────────────────────────────

/** A renderer that is never initialised, stubbed just enough for three's node builders (as tests/synesthesia-scenery does). */
function stubRenderer(webgl: boolean): Any {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {} };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

describe('shader graphs', () => {
  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of both pieces builds, with no audio band reaching the picture', (_name, webgl) => {
    const b = built('high');
    const seen = new Map<string, THREE.Mesh>();
    for (const mesh of allMeshes(b)) {
      const name = (mesh.material as THREE.Material).name;
      if (name.startsWith('syn:') && !seen.has(name)) seen.set(name, mesh);
    }
    expect([...seen.keys()].sort()).toEqual(['syn:halfPipe:skirt', 'syn:jelly:dome', 'syn:jelly:strands']);
    const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
    try {
      const renderer = stubRenderer(webgl);
      for (const [name, mesh] of seen) {
        const problems: string[] = [];
        const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
        const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
        let vertex = '';
        let fragment = '';
        try {
          const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
          const builder = new Builder(mesh, renderer);
          builder.scene = new THREE.Scene();
          builder.camera = new THREE.PerspectiveCamera();
          builder.material = mesh.material;
          builder.fogNode = null;
          builder.environmentNode = null;
          builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
          renderer._currentRenderContext = builder.renderContext;
          builder.build();
          vertex = builder.vertexShader;
          fragment = builder.fragmentShader;
          if (!webgl) {
            expect((vertex.match(/var<uniform>/g) ?? []).length, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
            // every vertex attribute the shader reads is on the geometry, with the width the shader expects
            const header = vertex.slice(vertex.indexOf('fn main('));
            const inputs = [...header.matchAll(/@location\(\s*\d+\s*\)\s+(\w+)\s*:\s*(f32|vec[234]<f32>)/g)].filter((m) => m[1] !== 'position');
            expect(inputs.length, `${name} reads its own attributes`).toBeGreaterThanOrEqual(1);
            for (const [, attr, type] of inputs) {
              const a = mesh.geometry.getAttribute(attr!);
              expect(a, `${name} reads ${attr}`).toBeDefined();
              expect(a!.itemSize, `${name} ${attr}`).toBe(type === 'f32' ? 1 : Number(type!.charAt(3)));
            }
          }
        } finally {
          for (const spy of spies) spy.mockRestore();
        }
        expect(problems, `${webgl ? 'GLSL' : 'WGSL'} ${name}`).toEqual([]);
        expect(vertex.length, name).toBeGreaterThan(200);
        expect(fragment.length, name).toBeGreaterThan(100);
        expect(`${vertex}${fragment}`, name).not.toMatch(/uBeatImpulse/);
      }
    } finally {
      (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
    }
  }, T);
});
