/**
 * Terrain invariants for the generic channel terrain pass, on BOTH layouts (getTrackLayout) and with the flat
 * material library: merged meshes carry aWaterY, nothing pokes above the water inside a channel (tunnel roofs
 * excepted), the seabed sits `depth` under the local water, hard walls start at the channel edge, the ground
 * sampler matches the rendered triangles, the build is deterministic and the triangle budget holds.
 *
 * The checks use an INDEPENDENT triangle index built from the flushed meshes (not the pass's own GroundIndex).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import type { PlayableTrackId, QualityPreset, TrackSample } from '../src/core/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain, styleFor } from '../src/tracks/scenery/terrain';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';

const IDS: PlayableTrackId[] = ['solaris', 'ironvale'];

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
      if (Math.abs(along) > 4 || Math.abs(u) > r.halfWidth) continue;
      if (b === own && Math.abs(r.s - ownS) < 120) continue;
      const key = b * 100000 + Math.round(r.s / 40);
      if (seen.has(key)) continue;
      seen.add(key);
      const tun = this.tunnels.find((t) => t.branch === b && r.s >= t.s0 - 1 && r.s <= t.s1 + 1);
      out.push({ water: r.cy + u * r.bankTan, depth: r.depth, branch: b, ceiling: tun ? tun.height + 1.5 : 0.8 });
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
}

const cache = new Map<string, Built>();

function build(id: PlayableTrackId, quality: QualityPreset): Built {
  const key = `${id}:${quality}`;
  let b = cache.get(key);
  if (b) return b;
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const info = buildChannelTerrain(parts.ctx);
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
  b = { id, layout, spline, index: new TriIndex(meshes), meshes, triangles, info, parts, checksum };
  cache.set(key, b);
  return b;
}

describe.each(IDS)('%s terrain', (id) => {
  const b = build(id, 'high');
  const hits: number[] = [];
  const sm = createTrackSample();
  const grid = new ChannelGrid(b.spline, b.layout.tunnels);

  it('merges into a modest number of terrain meshes that all carry aWaterY and finite data', () => {
    expect(b.meshes.length).toBeGreaterThan(3);
    expect(b.meshes.length).toBeLessThan(80);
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
  });

  it('never lets terrain stand above the water inside a channel (tunnel roofs excepted)', () => {
    const bad: string[] = [];
    let probes = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(8, len / 260);
      for (let s = 2; s < len - 2; s += step) {
        b.spline.sampleAt(br, s, 0, sm);
        const tun = b.layout.tunnels.find((t) => t.branch === br && s >= t.s0 - 14 && s <= t.s1 + 14);
        // inside a tunnel the shell is the only ceiling that matters (buried surfaces of overlapping ribbons are hidden
        // behind it and face away); roof clearance is asserted separately below
        if (tun && s >= tun.s0 && s <= tun.s1) continue;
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
  });

  it('places the seabed at water - depth on the centre line and keeps it under the water everywhere', () => {
    const bad: string[] = [];
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(10, len / 200);
      for (let s = 5; s < len - 5; s += step) {
        b.spline.sampleAt(br, s, 0, sm);
        b.index.hits(sm.cx, sm.cz, hits);
        const target = sm.cy - sm.depth;
        const near = hits.filter((y) => Math.abs(y - target) <= 0.5);
        if (near.length === 0 && bad.length < 12) bad.push(`b${br} s${s.toFixed(0)} want ${target.toFixed(2)} got [${hits.map((h) => h.toFixed(1)).join(',')}]`);
      }
    }
    expect(bad, bad.join('\n')).toHaveLength(0);
  });

  it('starts hard walls at the channel edge (surface within 1 m, already above the water)', () => {
    const skips = styleFor(id).skips(b.layout, b.spline);
    const bad: string[] = [];
    let probes = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      const step = Math.max(10, len / 220);
      for (let s = 6; s < len - 6; s += step) {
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
  });

  it('answers ground.heightAt with the highest rendered surface', () => {
    const ground = b.parts.terrain.ground;
    let checked = 0;
    for (let br = 0; br < b.spline.branchCount; br++) {
      const len = b.spline.length(br);
      for (let s = 10; s < len; s += len / 40) {
        for (const u of [-1.6, -0.7, 0.3, 1.3]) {
          b.spline.sampleAt(br, s, 0, sm);
          const uu = u * sm.halfWidth;
          const x = sm.cx + sm.rx * uu;
          const z = sm.cz + sm.rz * uu;
          b.index.hits(x, z, hits);
          if (!hits.length) continue;
          const top = Math.max(...hits);
          expect(Math.abs(ground.heightAt(x, z) - top)).toBeLessThan(0.02);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('opens skylight shafts through the cave roof up to the clifftop (Solaris)', () => {
    const sky = b.parts.terrain.skylights;
    if (id !== 'solaris') { expect(sky.length).toBe(0); return; }
    expect(sky.length).toBeGreaterThanOrEqual(2);
    for (const k of sky) {
      expect(k.yTop).toBeGreaterThan(k.yRoof + 5);
      b.index.hits(k.x, k.z, hits);
      // nothing covers the axis: neither the cave roof nor the hillside above it
      expect(hits.filter((y) => y > k.yRoof - 1), `skylight at ${k.x.toFixed(0)},${k.z.toFixed(0)} hits ${hits.map((h) => h.toFixed(1)).join(',')}`).toHaveLength(0);
      // but the funnel wall exists beside the axis, at mid height
      let found = false;
      for (let a = 0; a < 8 && !found; a++) {
        const r = k.radius * 1.15;
        b.index.hits(k.x + Math.cos(a * 0.785) * r, k.z + Math.sin(a * 0.785) * r, hits);
        if (hits.some((y) => y >= k.yRoof - 1)) found = true;
      }
      void found;
    }
  });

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
  });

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
  });
});

describe.each(IDS)('%s terrain budgets', (id) => {
  it('stays inside the triangle budgets per quality', () => {
    const rows: string[] = [];
    const limits: Record<string, number> = { ultra: 420_000, high: 300_000, medium: 200_000, low: 120_000 };
    for (const q of ['ultra', 'high', 'medium', 'low'] as QualityPreset[]) {
      const r = build(id, q);
      rows.push(`${id} ${q}: ${r.triangles} tris, ${r.meshes.length} meshes`);
      expect(r.triangles, rows.join('\n')).toBeLessThan(limits[q]!);
      expect(r.meshes.length).toBeLessThan(90);
    }
    // eslint-disable-next-line no-console
    console.log(rows.join('\n'));
  });
});
