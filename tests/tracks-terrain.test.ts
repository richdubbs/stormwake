/**
 * Terrain invariants for the generic channel terrain pass, on BOTH layouts (getTrackLayout) and with the flat
 * material library: merged meshes carry aWaterY, nothing pokes above the water inside a channel (tunnel roofs
 * excepted), the seabed sits `depth` under the local water, hard walls start at the channel edge, the ground
 * sampler matches the rendered triangles, the build is deterministic and the triangle budget holds.
 *
 * The checks use an INDEPENDENT triangle index built from the flushed meshes (not the pass's own GroundIndex).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import type { PlayableTrackId, QualityPreset, TrackSample } from '../src/core/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain, styleFor } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import { altMouths } from '../src/tracks/scenery/terrain/styleKit';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { activeNewCourseIds } from './support/courses';

// Solaris and Ironvale always; frostmaw, kowloon and caldera once they are playable or listed in STORMWAKE_READY
const IDS: PlayableTrackId[] = ['solaris', 'ironvale', ...activeNewCourseIds()];
/** Every heavy test builds the full terrain: generous explicit timeouts (the default 5 s is hit under load). */
const T = 120_000;

/** Column-query index over all triangles of the given meshes. */
class TriIndex {
  private readonly cell = 12;
  private readonly tris: Float32Array;
  private readonly map = new Map<number, number[]>();
  readonly count: number;

  constructor(meshes: readonly THREE.Mesh[]) {
    let n = 0;
    for (const m of meshes) n += m.geometry.getIndex()!.count / 3;
    this.count = n;
    this.tris = new Float32Array(n * 9);
    let t = 0;
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex()!;
      for (let i = 0; i < idx.count; i += 3) {
        const o = t * 9;
        for (let k = 0; k < 3; k++) {
          const v = idx.getX(i + k);
          this.tris[o + k * 3] = pos.getX(v);
          this.tris[o + k * 3 + 1] = pos.getY(v);
          this.tris[o + k * 3 + 2] = pos.getZ(v);
        }
        const x0 = Math.min(this.tris[o]!, this.tris[o + 3]!, this.tris[o + 6]!);
        const x1 = Math.max(this.tris[o]!, this.tris[o + 3]!, this.tris[o + 6]!);
        const z0 = Math.min(this.tris[o + 2]!, this.tris[o + 5]!, this.tris[o + 8]!);
        const z1 = Math.max(this.tris[o + 2]!, this.tris[o + 5]!, this.tris[o + 8]!);
        const ix0 = Math.floor(x0 / this.cell); const ix1 = Math.floor(x1 / this.cell);
        const iz0 = Math.floor(z0 / this.cell); const iz1 = Math.floor(z1 / this.cell);
        if ((ix1 - ix0 + 1) * (iz1 - iz0 + 1) <= 400) {
          for (let ix = ix0; ix <= ix1; ix++) {
            for (let iz = iz0; iz <= iz1; iz++) {
              const key = (ix + 8192) * 16384 + (iz + 8192);
              let l = this.map.get(key);
              if (!l) this.map.set(key, (l = []));
              l.push(t);
            }
          }
        } else this.big.push(t);
        t++;
      }
    }
  }

  private readonly big: number[] = [];

  /** Heights of every surface above (x, z), unsorted. */
  hits(x: number, z: number, out: number[]): number[] {
    out.length = 0;
    const list = this.map.get((Math.floor(x / this.cell) + 8192) * 16384 + (Math.floor(z / this.cell) + 8192));
    const test = (t: number): void => {
      const o = t * 9;
      const a = this.tris;
      const v0x = a[o + 3]! - a[o]!; const v0z = a[o + 5]! - a[o + 2]!;
      const v1x = a[o + 6]! - a[o]!; const v1z = a[o + 8]! - a[o + 2]!;
      const det = v0x * v1z - v1x * v0z;
      if (Math.abs(det) < 1e-9) return;
      const px = x - a[o]!; const pz = z - a[o + 2]!;
      const u = (px * v1z - v1x * pz) / det;
      const v = (v0x * pz - px * v0z) / det;
      if (u < -1e-5 || v < -1e-5 || u + v > 1 + 1e-5) return;
      out.push(a[o + 1]! + (a[o + 4]! - a[o + 1]!) * u + (a[o + 7]! - a[o + 1]!) * v);
    };
    if (list) for (const t of list) test(t);
    for (const t of this.big) test(t);
    return out;
  }
}

/** Footprint index of every channel (all branches) for the stacked-layer legality test. */
class ChannelGrid {
  private readonly cells = new Map<number, Array<[number, number]>>();
  private readonly rows: TrackSample[][] = [];
  constructor(spline: TrackSpline, private readonly tunnels: readonly { branch: number; s0: number; s1: number; height: number }[]) {
    for (let b = 0; b < spline.branchCount; b++) {
      const list: TrackSample[] = [];
      const len = spline.length(b);
      const n = Math.ceil(len / 6);
      for (let i = 0; i <= n; i++) list.push({ ...spline.sampleAt(b, (i / n) * len, 0, createTrackSample()) });
      this.rows.push(list);
      list.forEach((r, i) => {
        const rad = r.halfWidth + 6;
        for (let ix = Math.floor((r.cx - rad) / 24); ix <= Math.floor((r.cx + rad) / 24); ix++) {
          for (let iz = Math.floor((r.cz - rad) / 24); iz <= Math.floor((r.cz + rad) / 24); iz++) {
            const k = (ix + 4096) * 8192 + (iz + 4096);
            let l = this.cells.get(k);
            if (!l) this.cells.set(k, (l = []));
            l.push([b, i]);
          }
        }
      });
    }
  }

  /** Channels (other than branch `own` within 120 m of `ownS`) whose footprint contains (x, z): their water height there. */
  others(x: number, z: number, own: number, ownS: number): Array<{ water: number; depth: number; branch: number; ceiling: number }> {
    const out: Array<{ water: number; depth: number; branch: number; ceiling: number }> = [];
    const l = this.cells.get((Math.floor(x / 24) + 4096) * 8192 + (Math.floor(z / 24) + 4096));
    if (!l) return out;
    const seen = new Set<number>();
    for (const [b, i] of l) {
      const r = this.rows[b]![i]!;
      const u = (x - r.cx) * r.rx + (z - r.cz) * r.rz;
      const along = (x - r.cx) * r.tx + (z - r.cz) * r.tz;
      const tun = this.tunnels.find((t) => t.branch === b && r.s >= t.s0 - 1 && r.s <= t.s1 + 1);
      // a tunnel's exterior skin stands up to 3.5 m outside its shell (SKIN_T): it still belongs to that stacked tube
      void tun;
      // ... and a raised channel's mirrored floor / skirt stands up to its ribbon's own skirt (3.5 / 12 / 18 m) outside its edge
      if (Math.abs(along) > 4 || Math.abs(u) > r.halfWidth + 18) continue;
      if (b === own && Math.abs(r.s - ownS) < 120) continue;
      const key = b * 100000 + Math.round(r.s / 40);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ water: r.cy + u * r.bankTan, depth: r.depth, branch: b, ceiling: tun ? tun.height + 9 : 0.8 });
    }
    return out;
  }
}

interface Built {
  id: PlayableTrackId;
  layout: ReturnType<typeof getTrackLayout>;
  spline: TrackSpline;
  index: TriIndex;
  meshes: THREE.Mesh[];
  triangles: number;
  info: ReturnType<typeof buildChannelTerrain>;
  parts: ReturnType<typeof createBuildContext>;
  checksum: number;
  debug: DebugPatch[];
}

const cache = new Map<string, Built>();

function build(id: PlayableTrackId, quality: QualityPreset): Built {
  const key = `${id}:${quality}`;
  let b = cache.get(key);
  if (b) return b;
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const debug: DebugPatch[] = [];
  const info = buildChannelTerrain(parts.ctx, undefined, debug);
  const group = new THREE.Group();
  parts.kit.flush(group);
  const meshes = group.children as THREE.Mesh[];
  let triangles = 0;
  let checksum = 0;
  for (const m of meshes) {
    triangles += m.geometry.getIndex()!.count / 3;
    const p = m.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i += 97) checksum += p.getX(i) * 1.3 + p.getY(i) * 0.7 + p.getZ(i) * 0.31;
  }
  b = { id, layout, spline, index: new TriIndex(meshes), meshes, triangles, info, parts, checksum, debug };
  cache.set(key, b);
  return b;
}

describe.each(IDS)('%s terrain', (id) => {
  let b!: Built;
  let grid!: ChannelGrid;
  const hits: number[] = [];
  const sm = createTrackSample();
  beforeAll(() => {
    b = build(id, 'high');
    grid = new ChannelGrid(b.spline, b.layout.tunnels);
  }, T);

  it('merges into a modest number of terrain meshes that all carry aWaterY and finite data', () => {
    expect(b.meshes.length).toBeGreaterThan(3);
    expect(b.meshes.length).toBeLessThan(24);
    for (const m of b.meshes) {
      const g = m.geometry;
      const w = g.getAttribute('aWaterY');
      expect(w, m.name).toBeDefined();
      expect(w.count).toBe(g.getAttribute('position').count);
      const p = g.getAttribute('position').array as Float32Array;
      for (let i = 0; i < p.length; i += 11) expect(Number.isFinite(p[i]!)).toBe(true);
      const wa = w.array as Float32Array;
      for (let i = 0; i < wa.length; i += 13) expect(Number.isFinite(wa[i]!)).toBe(true);
    }
  }, T);

  it('keeps far-field / backdrop geometry out of the shadow cascades and out of the main terrain meshes', () => {
    const cast = b.meshes.filter((m) => m.castShadow);
    const noCast = b.meshes.filter((m) => !m.castShadow);
    expect(cast.length).toBeGreaterThan(2);
    expect(noCast.length, 'far field must live in its own non-shadow buckets').toBeGreaterThan(0);
    // the shadow-casting terrain is the course itself: its bounds must not be inflated by the far field
    for (const m of cast) {
      m.geometry.computeBoundingSphere();
      expect(m.geometry.boundingSphere!.radius, m.name).toBeLessThan(1900);
    }
    let farTris = 0;
    for (const m of noCast) farTris += m.geometry.getIndex()!.count / 3;
    expect(farTris).toBeGreaterThan(500);
    if (id === 'solaris') {
      // the generic backdrop islands: about 20, flat shaded (one normal per face), modest triangle count
      for (const m of noCast) {
        const n = m.geometry.getAttribute('normal');
        const idx = m.geometry.getIndex()!;
        let flat = 0;
        let total = 0;
        for (let t = 0; t < idx.count; t += 3 * 7) {
          const a = idx.getX(t); const c = idx.getX(t + 1); const d = idx.getX(t + 2);
          total++;
          if (
            Math.abs(n.getX(a) - n.getX(c)) < 1e-4 && Math.abs(n.getY(a) - n.getY(c)) < 1e-4 && Math.abs(n.getZ(a) - n.getZ(c)) < 1e-4 &&
            Math.abs(n.getX(a) - n.getX(d)) < 1e-4 && Math.abs(n.getY(a) - n.getY(d)) < 1e-4 && Math.abs(n.getZ(a) - n.getZ(d)) < 1e-4
          ) flat++;
        }
        expect(flat / Math.max(1, total), `${m.name} flat shading`).toBeGreaterThan(0.95);
      }
      expect(farTris).toBeLessThan(12_000);
    }
  }, T);

  it('never lets terrain stand above the water inside a channel (tunnel roofs excepted)', () => {
    const bad: string[] = [];
    let probes = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(8, len / 260);
      for (let s = 2; s < len - 2; s += step) {
        if (styleFor(id).omitRow?.(br, s)) continue; // not built (catastrophe-gated Leap stretch over the harbour)
        b.spline.sampleAt(br, s, 0, sm);
        const own = b.layout.tunnels.find((t) => t.branch === br && s >= t.s0 - 14 && s <= t.s1 + 14);
        // a hidden route whose doorway opens inside a main-line hall (Kowloon's culvert and alley) starts under that shell
        const mainS = br > 0 ? b.spline.mainSAt(br, s) : -1;
        const host = br > 0 ? b.layout.tunnels.find((t) => t.branch === 0 && mainS >= t.s0 - 40 && mainS <= t.s1 + 40) : undefined;
        const tun = own ?? host;
        // inside a tunnel the shell is the only ceiling that matters (buried surfaces of overlapping ribbons are hidden
        // behind it and face away); roof clearance is asserted separately below
        if (own && s >= own.s0 && s <= own.s1) continue;
        if (host && mainS >= host.s0 - 40 && mainS <= host.s1 + 40) continue; // the route runs beside the hall for its first 80 m
        for (const f of [-0.85, -0.45, 0, 0.45, 0.85]) {
          const u = f * sm.halfWidth;
          const x = sm.cx + sm.rx * u;
          const z = sm.cz + sm.rz * u;
          const water = sm.cy + u * sm.bankTan;
          b.index.hits(x, z, hits);
          probes++;
          const stacked = grid.others(x, z, br, s);
          for (const y of hits) {
            if (y > water + 0.05) {
              // tunnel roofs and the floors / lower walls of channels stacked above this one are the only legal ceilings
              if (tun && y - water >= 1.0) continue;
              if (stacked.some((o) => o.water >= water + 2.5 && y <= o.water + o.ceiling)) continue;
              if (bad.length < 12) bad.push(`b${br} s${s.toFixed(0)} u${u.toFixed(0)} y${y.toFixed(1)} water${water.toFixed(1)}`);
            }
          }
        }
      }
    }
    expect(probes).toBeGreaterThan(300);
    expect(bad, bad.join('\n')).toHaveLength(0);
  }, T);

  it('places the seabed at water - depth on the centre line and keeps it under the water everywhere', () => {
    const style = styleFor(id);
    const bad: string[] = [];
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(10, len / 200);
      for (let s = 5; s < len - 5; s += step) {
        if (style.omitRow?.(br, s)) continue;
        b.spline.sampleAt(br, s, 0, sm);
        b.index.hits(sm.cx, sm.cz, hits);
        const target = sm.cy - (style.depthAt ? style.depthAt(b.layout, br, s, len, sm.depth) : sm.depth);
        const near = hits.filter((y) => Math.abs(y - target) <= 0.5);
        if (near.length === 0 && bad.length < 12) bad.push(`b${br} s${s.toFixed(0)} want ${target.toFixed(2)} got [${hits.map((h) => h.toFixed(1)).join(',')}]`);
      }
    }
    expect(bad, bad.join('\n')).toHaveLength(0);
  }, T);

  it('starts hard walls at the channel edge (surface within 1 m, already above the water)', () => {
    const skips = styleFor(id).skips(b.layout, b.spline);
    const bad: string[] = [];
    let probes = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(10, len / 220);
      for (let s = 6; s < len - 6; s += step) {
        if (styleFor(id).omitRow?.(br, s)) continue;
        b.spline.sampleAt(br, s, 0, sm);
        if (sm.wall !== 'hard') continue;
        if (skips.some((k) => k.branch === br && s >= k.s0 - 2 && s <= k.s1 + 2)) continue;
        if (b.layout.tunnels.some((t) => t.branch === br && s >= t.s0 - 20 && s <= t.s1 + 20)) continue;
        // sector modules own the wall where the generic one is skipped (cave mouths): such rows are exempt
        for (const side of [-1, 1]) {
          const u = side * (sm.halfWidth + 0.9);
          const x = sm.cx + sm.rx * u;
          const z = sm.cz + sm.rz * u;
          const water = sm.cy + side * sm.halfWidth * sm.bankTan;
          // where another channel's mouth overlaps this wall (junctions) the wall is cut away on purpose
          if (grid.others(x, z, br, s).length > 0 || grid.others(sm.cx + sm.rx * side * (sm.halfWidth + 6), sm.cz + sm.rz * side * (sm.halfWidth + 6), br, s).length > 0) continue;
          // inside a hall the course builds for itself (TerrainStyle.hollow: Frostmaw's cave halls) the generic wall is not drawn
          // above its foot, and this index holds the terrain pass alone: the hall's own ice is the wall there
          if (styleFor(id).hollow?.(x, water + 2, z)) continue;
          b.index.hits(x, z, hits);
          probes++;
          const top = hits.length ? Math.max(...hits) : -1000;
          if (top < water + 0.3 && bad.length < 14) bad.push(`b${br} s${s.toFixed(0)} side${side} top ${top.toFixed(1)} water ${water.toFixed(1)}`);
        }
      }
    }
    expect(probes).toBeGreaterThan(40);
    // a handful of exemptions (skip ranges, junction mouths) are fine; systematic gaps are not
    expect(bad.length, bad.join('\n')).toBeLessThan(Math.max(6, probes * 0.04));
  }, T);

  it('answers ground.heightAt with the highest rendered surface', () => {
    const ground = b.parts.terrain.ground;
    // the outer skirts / mirrored floors of RAISED channels are drawn but are not ground (vertical faces, never walked on)
    const raised = new Set<number>();
    for (const p of b.debug) {
      if (!p.label.startsWith('underside')) continue;
      for (let r = p.r0; r < p.r1; r++) {
        const o = (r * p.cols + (p.cols >> 1)) * 3;
        raised.add(Math.floor(p.pts[o]! / 24) * 100000 + Math.floor(p.pts[o + 2]! / 24));
      }
    }
    const nearRaised = (x: number, z: number): boolean => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (raised.has((Math.floor(x / 24) + i) * 100000 + Math.floor(z / 24) + j)) return true;
      return false;
    };
    let checked = 0;
    let virtual = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      for (let s = 10; s < len; s += len / 40) {
        for (const u of [-1.6, -0.7, 0.3, 1.3]) {
          b.spline.sampleAt(br, s, 0, sm);
          const uu = u * sm.halfWidth;
          const x = sm.cx + sm.rx * uu;
          const z = sm.cz + sm.rz * uu;
          if (nearRaised(x, z)) continue;
          b.index.hits(x, z, hits);
          if (!hits.length) continue;
          const top = Math.max(...hits);
          const g = ground.heightAt(x, z);
          // a wall-skip mouth face is virtual ground: higher than anything rendered there, by design
          if (g > top + 0.02) { virtual++; continue; }
          expect(Math.abs(g - top)).toBeLessThan(0.02);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(virtual).toBeLessThan(checked * 0.1);
  }, T);

  it('never folds a wall between neighbouring rows (no style hand-over jumps, no sliver fans, no short material runs)', () => {
    // the Solaris style once flipped designs between two adjacent rows at the antipode of the start line: far wall nodes of
    // consecutive rows jumped by 100+ m and showed as huge pale slivers
    let worst = 0;
    let worstWhere = '';
    const shortRuns: string[] = [];
    const runs = new Map<string, { kind: string; len: number; first: number }[]>();
    for (const p of b.debug) {
      if (!p.label.startsWith('wall ')) continue;
      // far land nodes (outer fall / apron, the last columns) fan out over hundreds of metres on bends by design
      // (those are the last three of a ribbon, however many strata the course's walls carry: 32 of 35 at the shared high preset)
      for (let c = 0; c < Math.min(p.cols - 3, 32); c += 2) {
        for (let r = p.r0; r < p.r1; r++) {
          const o0 = (r * p.cols + c) * 3;
          const o1 = ((r + 1) * p.cols + c) * 3;
          if (p.skip?.(r, c)) continue; // omitted quads (tunnel rows, skips, culled) are never drawn
          // only DRY nodes matter: wide underwater shelves legitimately fan out on S-bends (seabed, never seen)
          if (p.pts[o0 + 1]! < p.wys[r * p.cols + c]! + 1.5 || p.pts[o1 + 1]! < p.wys[(r + 1) * p.cols + c]! + 1.5) continue;
          // horizontal displacement only: carve notches (where another channel's mouth trenches a cliff) are vertical jumps
          const d = Math.hypot(p.pts[o1]! - p.pts[o0]!, p.pts[o1 + 2]! - p.pts[o0 + 2]!);
          if (d > worst) { worst = d; worstWhere = `${p.label} row ${r} col ${c}`; }
        }
      }
      const list = runs.get(p.label) ?? [];
      list.push({ kind: p.kind, len: p.r1 - p.r0, first: p.r0 });
      runs.set(p.label, list);
    }
    // adjacent rows are 6-13 m apart along the track; on an outer bend the far nodes fan out to at most ~2.5x that + slope
    expect(worst, worstWhere).toBeLessThan(60);
    for (const [label, list] of runs) {
      list.sort((x, y) => x.first - y.first);
      for (const run of list) if (run.len < 5 && run !== list[0] && run !== list[list.length - 1]) shortRuns.push(`${label} ${run.kind} rows ${run.first}+${run.len}`);
    }
    // patches also end at chunk / length limits (long runs of one kind are cut), so only genuinely tiny stray runs count
    expect(shortRuns.length, shortRuns.slice(0, 8).join('\n')).toBeLessThan(8);
  }, T);

  it('has a unit, finite normal on every terrain vertex (the forge triplanar divides by the sum of |n|^4)', () => {
    let bad = 0;
    let vertices = 0;
    for (const m of b.meshes) {
      const n = m.geometry.getAttribute('normal');
      expect(n, m.name).toBeDefined();
      for (let i = 0; i < n.count; i++) {
        const x = n.getX(i); const y = n.getY(i); const z = n.getZ(i);
        const l = Math.hypot(x, y, z);
        vertices++;
        if (!Number.isFinite(l) || Math.abs(l - 1) > 0.02) bad++;
      }
    }
    expect(vertices).toBeGreaterThan(10000);
    expect(bad, `${bad} of ${vertices} terrain normals are zero / non-unit / non-finite`).toBe(0);
  }, T);

  it('closes raised channels from below: a mirrored, never-wet floor under every channel hanging > 4 m over the ground', () => {
    const under = b.debug.filter((p) => p.label.startsWith('underside'));
    // Solaris has raised flumes / canals (Breakwater Leap, the aqueduct, the Grotto exit); Ironvale only the penstock mouth strip
    // and the alt-line mouth sill, and never its main chute / reservoir / gorge floors
    if (id === 'solaris') expect(under.length).toBeGreaterThan(2);
    for (const p of under) expect(p.label, 'main-line floors in Ironvale sit in the ground').not.toBe(id === 'ironvale' ? 'underside b0' : '');
    const caster = new THREE.Raycaster();
    const dir = new THREE.Vector3(0, 1, 0);
    const from = new THREE.Vector3();
    let probes = 0;
    for (const p of under) {
      let tried = 0;
      for (let r = p.r0; r < p.r1 && tried < 6; r += 7) {
        const c = Math.floor((p.cols - 1) / 2);
        if (p.skip?.(r, c)) continue;
        const o = (r * p.cols + c) * 3;
        from.set(p.pts[o]!, p.pts[o + 1]! - 3, p.pts[o + 2]!);
        caster.set(from, dir);
        const hit = caster.intersectObjects(b.meshes, false)[0];
        expect(hit, `${p.label} row ${r}: nothing above a camera 3 m under the floor`).toBeDefined();
        expect(hit!.distance, `${p.label} row ${r}`).toBeGreaterThan(2.4);
        expect(hit!.distance, `${p.label} row ${r}`).toBeLessThan(3.6);
        expect(hit!.face!.normal.y, `${p.label} row ${r}: the underside faces down`).toBeLessThan(-0.5);
        tried++;
        probes++;
      }
    }
    if (id === 'solaris') expect(probes).toBeGreaterThan(8);
    // seen from BESIDE and below, a raised channel shows its outer faces (floor edge up to the water edge), not the ribbon through a gap
    const skirts = b.debug.filter((p) => p.label.startsWith('skirt'));
    if (id === 'solaris') expect(skirts.length).toBeGreaterThan(4);
    let sideProbes = 0;
    for (const p of skirts) {
      const branch = p.label.split(' ')[1]!;
      const under = b.debug.find((q) => q.label === `underside ${branch}` && q.r0 === p.r0 && q.r1 === p.r1);
      expect(under, `${p.label}: matching underside patch`).toBeDefined();
      let tried = 0;
      for (let r = p.r0; r < p.r1 - 1 && tried < 4; r += 3) {
        if (p.skip?.(r, 0)) continue;
        // outward = from the far edge of the floor row to this skirt's edge (the L skirt sits at column 0, the R one at the last)
        const l = (r * under!.cols) * 3;
        const rt = (r * under!.cols + under!.cols - 1) * 3;
        const out = p.label.endsWith('R')
          ? new THREE.Vector3(under!.pts[rt]! - under!.pts[l]!, 0, under!.pts[rt + 2]! - under!.pts[l + 2]!)
          : new THREE.Vector3(under!.pts[l]! - under!.pts[rt]!, 0, under!.pts[l + 2]! - under!.pts[rt + 2]!);
        out.normalize();
        // the middle of the quad between rows r and r + 1 (a ray along a shared edge may slip between two triangles)
        const o0 = (r * 2) * 3;
        const o1 = ((r + 1) * 2) * 3;
        const mid = (p.pts[o0 + 1]! + p.pts[o0 + 4]! + p.pts[o1 + 1]! + p.pts[o1 + 4]!) / 4;
        from.set((p.pts[o0]! + p.pts[o1]!) / 2 + out.x * 7, mid, (p.pts[o0 + 2]! + p.pts[o1 + 2]!) / 2 + out.z * 7);
        caster.set(from, out.clone().multiplyScalar(-1));
        const hit = caster.intersectObjects(b.meshes, false)[0];
        expect(hit, `${p.label} row ${r}: nothing between the floor edge and the water edge`).toBeDefined();
        // the first surface met from outside is the skirt itself (7 m away) or a masonry face in front of it, never the far side
        expect(hit!.distance, `${p.label} row ${r}: the outer face stands at the floor edge`).toBeLessThan(7.4);
        tried++;
        sideProbes++;
      }
    }
    if (id === 'solaris') expect(sideProbes).toBeGreaterThan(10);
  }, T);

  it('is deterministic', () => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildChannelTerrain(parts.ctx);
    const group = new THREE.Group();
    const stats = parts.kit.flush(group);
    expect(stats.triangles).toBe(b.triangles);
    let checksum = 0;
    for (const m of group.children as THREE.Mesh[]) {
      const p = m.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i += 97) checksum += p.getX(i) * 1.3 + p.getY(i) * 0.7 + p.getZ(i) * 0.31;
    }
    expect(checksum).toBe(b.checksum);
  }, T);

  it('exposes every tunnel shell and keeps roof clearance >= 0.9 x height on the centre line', () => {
    const tunnels = b.parts.terrain.tunnels;
    expect(tunnels).toHaveLength(b.layout.tunnels.length);
    const out: number[] = new Array(3 * 33).fill(0);
    tunnels.forEach((shell, i) => {
      const def = b.layout.tunnels[i]!;
      const mid = (def.s0 + def.s1) / 2;
      shell.outline(mid, 32, out);
      for (const v of out) expect(Number.isFinite(v)).toBe(true);
      expect(shell.roofHeightAt(mid, 0)).toBeGreaterThanOrEqual(def.height * 0.9);
      if (def.branch >= b.spline.branchCount) return;
      // and in the rendered mesh: the lowest ceiling above the centre-line water
      for (const f of [0.15, 0.5, 0.85]) {
        const s = def.s0 + (def.s1 - def.s0) * f;
        b.spline.sampleAt(def.branch, s, 0, sm);
        b.index.hits(sm.cx, sm.cz, hits);
        // the shell's roof is one of the surfaces above the centre line, at 0.9 H .. H + roughness above the water
        const roof = hits.filter((y) => y - sm.cy >= def.height * 0.9 && y - sm.cy <= def.height + 8);
        expect(roof.length, `${id} tunnel ${i} s${s.toFixed(0)}: hits ${hits.map((h) => (h - sm.cy).toFixed(1)).join(',')}`).toBeGreaterThan(0);
      }
    });
  }, T);
});

/** Solaris Grotto: skylight funnels, cave skin, open exit flume. Built at EVERY quality (coarse grids used to lose the hole). */
describe.each(['ultra', 'high', 'medium', 'low'] as QualityPreset[])('solaris cave details at %s', (quality) => {
  let b!: Built;
  const hits: number[] = [];
  const sm = createTrackSample();
  beforeAll(() => { b = build('solaris', quality); }, T);

  it('meshes both skylight funnels from the exact roof opening up to the clifftop, outside the lane', () => {
    const sky = b.parts.terrain.skylights;
    expect(sky.length).toBeGreaterThanOrEqual(2);
    const shafts = b.debug.filter((p) => p.label.startsWith('skylight'));
    expect(shafts.length, 'one funnel mesh per skylight').toBe(sky.length);
    const def = b.layout.tunnels[sky[0]!.tunnel]!;
    sky.forEach((k, i) => {
      const p = shafts[i]!;
      const where = `${quality} skylight ${i} at ${k.x.toFixed(0)},${k.z.toFixed(0)}`;
      const nRim = p.cols; // closed ring: first == last
      // every vertex of the funnel is at or above its own rim vertex: the sheet only goes UP and OUT from the opening
      let rimMin = Infinity;
      for (let c = 0; c < nRim; c++) rimMin = Math.min(rimMin, p.pts[c * 3 + 1]!);
      for (let r = 0; r < p.rows; r++) {
        for (let c = 0; c < nRim; c++) {
          const y = p.pts[(r * nRim + c) * 3 + 1]!;
          expect(y, `${where} row ${r} col ${c}`).toBeGreaterThanOrEqual(rimMin - 0.01);
        }
      }
      // the rim is the roof: close to the roof height over the cave water (never down the walls into the lane)
      sm.cy = 0;
      b.spline.sampleAt(def.branch, 200, 0, sm);
      expect(rimMin, where).toBeGreaterThan(k.yRoof - 3.5);
      // clearance of the lane: nothing of the funnel within 0.75 H of the water
      b.spline.sampleAt(def.branch, def.s0 + 1, 0, sm);
      const lowest = rimMin;
      const caveWater = k.yRoof - def.height - 3; // roof is 30 m (+ noise) over the water
      expect(lowest - caveWater, where).toBeGreaterThan(def.height * 0.75);
      // reaches the clifftop: the shaft top is far above the roof and above every surface around its mouth
      expect(k.yTop, where).toBeGreaterThan(k.yRoof + 8);
      expect(k.mouth, where).toBeGreaterThan(k.radius);
      let ringTop = -Infinity;
      for (let a = 0; a < 12; a++) {
        const r = (k.mouth ?? k.radius * 2.4) + 7;
        b.index.hits(k.x + Math.cos(a * 0.5236) * r, k.z + Math.sin(a * 0.5236) * r, hits);
        for (const y of hits) if (y > k.yRoof + 2 && y > ringTop) ringTop = y;
      }
      expect(k.yTop, `${where}: clifftop ${ringTop.toFixed(1)} vs shaft top ${k.yTop.toFixed(1)}`).toBeGreaterThan(ringTop - 10);
      // and the axis is open (no roof, no hillside)
      b.index.hits(k.x, k.z, hits);
      expect(hits.filter((y) => y > k.yRoof - 1), where).toHaveLength(0);
    });
  }, T);

  it('closes the cave from above with a thin exterior skin and keeps the portal opening free', () => {
    const skin = b.debug.filter((p) => p.label.startsWith('skin'));
    expect(skin.length).toBeGreaterThan(0);
    let tris = 0;
    for (const p of skin) {
      for (let r = p.r0; r < p.r1; r++) for (let c = p.c0; c < p.c1; c++) if (!p.skip?.(r, c)) tris += 2;
    }
    expect(tris, `${quality} skin triangles`).toBeGreaterThan(300);
    expect(tris).toBeLessThan(6000);
    const def = b.layout.tunnels.find((t) => t.kind === 'cave')!;
    // mid-cave, away from the skylights: the roof is covered by a surface a few metres above it
    for (const f of [0.3, 0.6, 0.8]) {
      const s = def.s0 + (def.s1 - def.s0) * f;
      b.spline.sampleAt(def.branch, s, 0, sm);
      b.index.hits(sm.cx, sm.cz, hits);
      const above = hits.filter((y) => y - sm.cy > def.height + 1.5);
      if (b.parts.terrain.skylights.some((k) => Math.hypot(k.x - sm.cx, k.z - sm.cz) < 14)) continue;
      expect(above.length, `${quality} cave s${s.toFixed(0)} hits ${hits.map((h) => (h - sm.cy).toFixed(1)).join(',')}`).toBeGreaterThan(0);
    }
    // portal opening: the shell lip is an annulus AROUND the outline, nothing crosses the opening itself
    b.spline.sampleAt(def.branch, def.s0 + 0.5, 0, sm);
    b.index.hits(sm.cx, sm.cz, hits);
    expect(hits.filter((y) => y > sm.cy + 1 && y < sm.cy + def.height * 0.8), 'portal opening must stay free').toHaveLength(0);
  }, T);

  it('shoals the open exit flume so the seabed meets the chute lip instead of ending in mid air', () => {
    const def = b.layout.tunnels.find((t) => t.kind === 'cave')!;
    const len = b.spline.length(def.branch);
    expect(def.s1).toBeLessThan(len - 20);
    b.spline.sampleAt(def.branch, len - 1.5, 0, sm);
    b.index.hits(sm.cx, sm.cz, hits);
    const floor = Math.max(...hits.filter((y) => y < sm.cy));
    expect(sm.cy - floor, `flume end floor ${floor.toFixed(2)} water ${sm.cy.toFixed(2)}`).toBeLessThan(1.1);
    expect(sm.cy - floor).toBeGreaterThan(0.2);
    b.spline.sampleAt(def.branch, def.s1 + 40, 0, sm);
    b.index.hits(sm.cx, sm.cz, hits);
    const mid = Math.max(...hits.filter((y) => y < sm.cy));
    // monotone shoaling: the floor never dips below the tunnel-end depth and never rises above the water
    expect(sm.cy - mid).toBeLessThan(sm.depth + 0.5);
  }, T);
});

describe('solaris terrain neighbours', () => {
  let b!: Built;
  const hits: number[] = [];
  const sm = createTrackSample();
  beforeAll(() => { b = build('solaris', 'high'); }, T);

  /** Rendered surfaces within (lo, hi) m above `water` at (x, z). */
  const above = (x: number, z: number, water: number, lo: number, hi: number): number => {
    b.index.hits(x, z, hits);
    let top = -1000;
    for (const y of hits) if (y > water + lo && y < water + hi && y - water > top) top = y - water;
    return top;
  };

  it('keeps the Inner Temple Run mouth and rejoin clear: nothing stands above the water inside either channel (dense probe)', () => {
    const len = b.spline.length(1);
    const spans: Array<{ br: number; s0: number; s1: number; label: string }> = [
      { br: 0, s0: 425, s1: 515, label: 'main at the mouth' },
      { br: 0, s0: 865, s1: 975, label: 'main at the rejoin' },
      { br: 1, s0: 0, s1: 60, label: 'alt at the mouth' },
      { br: 1, s0: len - 70, s1: len, label: 'alt at the rejoin' },
    ];
    let probes = 0;
    for (const sp of spans) {
      for (let s = sp.s0; s <= sp.s1; s += 2) {
        for (let f = -1; f <= 1.001; f += 0.1) {
          b.spline.sampleAt(sp.br, s, 0, sm);
          const u = f * (sm.halfWidth - 0.4);
          b.spline.sampleAt(sp.br, s, u, sm);
          const top = above(sm.cx + sm.rx * u, sm.cz + sm.rz * u, sm.y, 0.15, 13);
          probes++;
          expect(top, `${sp.label}: s ${s} u ${u.toFixed(1)} has terrain ${top.toFixed(1)} m above the water`).toBeLessThan(0);
        }
      }
    }
    expect(probes).toBeGreaterThan(1000);
  }, T);

  it('keeps the Grotto Vault lane open: no sheet of rock stands across the shortcut', () => {
    const branch = b.layout.branches.findIndex((br) => /grotto/i.test(br.name));
    expect(branch).toBeGreaterThan(0);
    for (const m of b.meshes) (m.material as THREE.Material).side = THREE.DoubleSide;
    const ray = new THREE.Raycaster();
    const a = createTrackSample();
    const c = createTrackSample();
    const from = new THREE.Vector3();
    const along = new THREE.Vector3();
    const end = Math.min(500, b.spline.length(branch));
    const blocked: string[] = [];
    let rays = 0;
    for (let s = 14; s + 6 <= end; s += 6) {
      b.spline.sampleAt(branch, s, 0, a);
      b.spline.sampleAt(branch, s + 6, 0, c);
      for (const f of [-0.5, 0.5]) {
        for (const h of [3, 9]) {
          from.set(a.cx + a.rx * f * a.halfWidth, a.cy + h, a.cz + a.rz * f * a.halfWidth);
          along.set(c.cx + c.rx * f * c.halfWidth, c.cy + h, c.cz + c.rz * f * c.halfWidth).sub(from);
          ray.far = along.length();
          ray.set(from, along.normalize());
          rays++;
          if (ray.intersectObjects(b.meshes, false).length > 0) blocked.push(`s ${s} f ${f} h ${h}`);
        }
      }
    }
    expect(rays).toBeGreaterThan(200);
    expect(blocked).toEqual([]);
  }, T);

  it('builds none of the not-yet-existing Breakwater Leap over the harbour channel (its stone mole there is catastrophe-gated)', () => {
    // branch 3 is "Breakwater Leap": its first ~75 m overlap the right half of the harbour; Lap 1 must show only water there
    const ms = createTrackSample();
    let probes = 0;
    for (let s = 2; s <= 74; s += 4) {
      for (let f = -0.9; f <= 0.91; f += 0.3) {
        b.spline.sampleAt(3, s, 0, sm);
        const u = f * sm.halfWidth;
        b.spline.sampleAt(3, s, u, sm);
        const x = sm.cx + sm.rx * u;
        const z = sm.cz + sm.rz * u;
        // only points inside the harbour channel itself (the quay beyond its edge is real land)
        let best = Infinity;
        let bm = 2300;
        for (let m = 2200; m <= 2500; m += 2) {
          b.spline.sampleAt(0, m, 0, ms);
          const d = Math.hypot(ms.cx - x, ms.cz - z);
          if (d < best) { best = d; bm = m; }
        }
        b.spline.sampleAt(0, bm, 0, ms);
        if (Math.abs((x - ms.cx) * ms.rx + (z - ms.cz) * ms.rz) > ms.halfWidth - 0.5) continue;
        // main water there is the sea (y 0): no surface between the seabed and 14 m up
        const top = above(x, z, 0, 0.15, 14);
        probes++;
        expect(top, `Leap s ${s} u ${u.toFixed(1)}: terrain ${top.toFixed(1)} m over the harbour`).toBeLessThan(0);
      }
    }
    expect(probes).toBeGreaterThan(15);
    // ... and from the first station beyond the channel edge on, the Leap's own terrain exists
    expect(b.debug.some((p) => p.label === 'floor b3')).toBe(true);
  }, T);

  it('keeps 0.2-3 m of clear air above the aqueduct sluice water where the Leap flume crosses it (main s 2880-2980, u -8..+24)', () => {
    let probes = 0;
    for (let s = 2880; s <= 2980; s += 2) {
      for (let u = -8; u <= 24.01; u += 2) {
        b.spline.sampleAt(0, s, u, sm);
        const top = above(sm.cx + sm.rx * u, sm.cz + sm.rz * u, sm.y, 0.2, 3);
        probes++;
        expect(top, `sluice s ${s} u ${u}: a surface ${top.toFixed(2)} m above the water`).toBeLessThan(0);
      }
    }
    expect(probes).toBeGreaterThan(500);
  }, T);
});

describe('ironvale terrain neighbours', () => {
  let b!: Built;
  const hits: number[] = [];
  beforeAll(() => { b = build('ironvale', 'high'); }, T);

  it('leaves no void cells around the wall-skip mouths (the omitted face still answers ground.heightAt as the cliff)', () => {
    const skips = styleFor('ironvale').skips(b.layout, b.spline);
    expect(skips.length).toBeGreaterThan(0);
    const ground = b.parts.terrain.ground;
    const sm = createTrackSample();
    for (const sk of skips) {
      const mid = (sk.s0 + sk.s1) / 2;
      b.spline.sampleAt(sk.branch, mid, 0, sm);
      let voids = 0;
      let n = 0;
      for (let along = -90; along <= 90; along += 10) {
        for (let lat = -20; lat <= 110; lat += 10) {
          const side = sk.side === 0 ? 1 : sk.side;
          const u = side * (sm.halfWidth + lat);
          const x = sm.cx + sm.tx * along + sm.rx * u;
          const z = sm.cz + sm.tz * along + sm.rz * u;
          n++;
          if (ground.heightAt(x, z) < -900) voids++;
        }
      }
      // the omitted face is virtual ground (no triangles, but height queries see the cliff the module cuts into), so the
      // only voids left are the main channel's own water and a few samples past the plateau edge
      expect(voids / n, `skip ${sk.s0.toFixed(0)}-${sk.s1.toFixed(0)}: ${voids}/${n} void samples`).toBeLessThan(0.08);
    }
  }, T);

  it('joins both alt lines to the main channel through a submerged mouth: no wall, no void, no spike, a continuous bed, walls at both ends', () => {
    const mouths = altMouths(b.spline);
    expect(mouths.length).toBe(2); // the Gantry Graveyard inside lane and the Anvil Bend flume
    const ms = createTrackSample();
    const as = createTrackSample();
    /** Highest rendered surface at or under `water + 1` (a tunnel roof overhead does not count), -1000 where nothing is drawn. */
    const topAt = (x: number, z: number, water: number): number => {
      b.index.hits(x, z, hits);
      let top = -1000;
      for (const y of hits) if (y <= water + 1 && y > top) top = y;
      return top;
    };
    for (const k of mouths) {
      const label = `alt b${k.branch} (main s ${k.s0.toFixed(0)}-${k.s1.toFixed(0)})`;
      b.spline.sampleAt(k.branch, 0, 0, as);
      // the opening (full-depth part, tapers excluded) is at least as long as the alt's mouth is wide
      expect(k.s1 - k.s0 - 6, `${label}: opening length`).toBeGreaterThanOrEqual(2 * as.halfWidth);
      let probes = 0;
      for (const r of k.rows) {
        if (r.a < 1 || r.a > k.a1 - 8) continue;
        b.spline.sampleAt(0, r.m, 0, ms);
        b.spline.sampleAt(k.branch, r.a, 0, as);
        const water = ms.y;
        // the strip from the main edge across the gap to the far edge of the alt (along the line between the two centres)
        const dx = as.cx - ms.cx;
        const dz = as.cz - ms.cz;
        const dl = Math.hypot(dx, dz);
        let prev = Number.NaN;
        for (let d = ms.halfWidth + 0.5; d <= dl + as.halfWidth - 0.5; d += 1) {
          const top = topAt(ms.cx + (dx / dl) * d, ms.cz + (dz / dl) * d, water);
          expect(top, `${label} a${r.a} d${d.toFixed(1)}: void in the mouth`).toBeGreaterThan(-900);
          expect(top, `${label} a${r.a} d${d.toFixed(1)}: terrain above the water in the mouth`).toBeLessThanOrEqual(water - 0.5);
          if (Number.isFinite(prev)) expect(Math.abs(top - prev), `${label} a${r.a} d${d.toFixed(1)}: bed step`).toBeLessThan(2.6);
          prev = top;
          probes++;
        }
      }
      expect(probes, label).toBeGreaterThan(100);
      // nothing above the water inside either channel along the whole mouth
      for (let m = k.s0; m <= k.s1; m += 4) {
        for (const u of [-0.9, -0.5, 0, 0.5, 0.9]) {
          b.spline.sampleAt(0, m, 0, ms);
          const uu = u * (ms.halfWidth - 0.6);
          b.spline.sampleAt(0, m, uu, ms);
          const top = topAt(ms.cx + ms.rx * uu, ms.cz + ms.rz * uu, ms.y);
          expect(top, `${label}: main channel s ${m.toFixed(0)} u ${uu.toFixed(0)}`).toBeLessThanOrEqual(ms.y - 0.3);
        }
      }
      for (let a = 0; a <= k.a1; a += 4) {
        for (const u of [-0.9, -0.5, 0, 0.5, 0.9]) {
          b.spline.sampleAt(k.branch, a, 0, as);
          const uu = u * (as.halfWidth - 0.6);
          b.spline.sampleAt(k.branch, a, uu, as);
          const top = topAt(as.cx + as.rx * uu, as.cz + as.rz * uu, as.y);
          expect(top, `${label}: alt s ${a.toFixed(0)} u ${uu.toFixed(0)}`).toBeLessThanOrEqual(as.y - 0.3);
        }
      }
      // the head of the alt is closed: no void north of it and none across its mouth line
      b.spline.sampleAt(k.branch, 0, 0, as);
      for (let along = -10; along <= 1; along += 1) {
        for (let lat = -as.halfWidth - 6; lat <= as.halfWidth + 6; lat += 2) {
          const x = as.cx + as.tx * along + as.rx * lat;
          const z = as.cz + as.tz * along + as.rz * lat;
          b.index.hits(x, z, hits);
          expect(hits.length, `${label}: void at the head (along ${along}, lat ${lat})`).toBeGreaterThan(0);
        }
      }
      // the main wall resumes at both ends: land or wall above the water within 60 m of the channel edge on the alt's side
      for (const m of [k.s0 - 12, k.s1 + 8]) {
        b.spline.sampleAt(0, m, 0, ms);
        let hi = -1000;
        for (let d = 0; d <= 60; d += 2) {
          const u = k.side * (ms.halfWidth + d);
          b.index.hits(ms.cx + ms.rx * u, ms.cz + ms.rz * u, hits);
          for (const y of hits) hi = Math.max(hi, y);
        }
        expect(hi, `${label}: wall at main s ${m.toFixed(0)}`).toBeGreaterThan(ms.y + 5);
      }
    }
  }, T);

  it('keeps the generic chute walls at or below the 100 m plateau the dam module builds on (no walls above the dam deck)', () => {
    // spillwayKit: PLATEAU 100.5, deck CREST_Y 142.5. The generic walls along the chute must not reach the deck.
    const sm = createTrackSample();
    let top = -Infinity;
    for (let s = 1420; s < 2250; s += 30) {
      b.spline.sampleAt(0, s, 0, sm);
      for (const side of [-1, 1]) {
        for (const lat of [4, 12, 24, 40, 70]) {
          const u = side * (sm.halfWidth + lat);
          b.index.hits(sm.cx + sm.rx * u, sm.cz + sm.rz * u, hits);
          for (const y of hits) top = Math.max(top, y);
        }
      }
    }
    expect(top).toBeGreaterThan(85);
    expect(top).toBeLessThan(115);
  }, T);
});

describe.each(IDS)('%s terrain budgets', (id) => {
  it('stays inside the triangle budgets per quality', () => {
    const rows: string[] = [];
    const limits: Record<string, number> = { ultra: 420_000, high: 300_000, medium: 200_000, low: 120_000 };
    for (const q of ['ultra', 'high', 'medium', 'low'] as QualityPreset[]) {
      const r = build(id, q);
      rows.push(`${id} ${q}: ${r.triangles} tris, ${r.meshes.length} meshes (${r.meshes.filter((m) => !m.castShadow).length} without shadows)`);
      expect(r.triangles, rows.join('\n')).toBeLessThan(limits[q]!);
      expect(r.meshes.length).toBeLessThan(24);
    }
    // eslint-disable-next-line no-console
    console.log(rows.join('\n'));
  }, T);
});
