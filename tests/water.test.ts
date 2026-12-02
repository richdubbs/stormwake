import { describe, expect, it } from 'vitest';
import { createRng } from '../src/core/math';
import { createTrackCursor, createTrackSample, createWaterSample } from '../src/core/types';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { MOLE_S1 } from '../src/tracks/scenery/solaris/harborMole';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { MacroSurfaceData } from '../src/water/MacroSurfaceData';
import {
  CASCADE_PATCH, FFT_SIZE, buildCascadeSpectrum, cascadeHeightRms, jacobianThreshold,
} from '../src/water/OceanSpectrum';
import {
  DRY_RANGES, LOD_STRIDES, RibbonMesh, SEA_BAND, buildCoverageMask, buildRibbons, createHorizonGeometry,
  findChannelOverlaps, seaLevelOf,
  type CoverageMask, type RibbonData,
} from '../src/water/WaterMeshBuilder';
import * as THREE from 'three/webgpu';
import { NEW_COURSE_IDS } from './support/courses';

const layout = createTestLayout();
const spline = new TrackSpline(layout.branches);
const ribbons = buildRibbons(spline);

function maskAt(mask: CoverageMask, x: number, z: number): { sd: number; y: number } {
  const i = Math.floor(((x - mask.originX) / mask.extent) * mask.size);
  const j = Math.floor(((z - mask.originZ) / mask.extent) * mask.size);
  const o = (j * mask.size + i) * 4;
  return { sd: mask.data[o + 2]!, y: mask.data[o + 3]! };
}

/**
 * XZ area of a triangle list. Folds (triangles facing down) are only tolerated outside the racing
 * corridor, where the skirt of a bend tighter than its own width overlaps itself; the GPU culls them.
 */
function area(r: RibbonData, list: Uint32Array): { total: number; flipped: number; corridorFlips: number } {
  let total = 0;
  let flipped = 0;
  let corridorFlips = 0;
  const q = createTrackSample();
  for (let t = 0; t < list.length; t += 3) {
    const [a, b, c] = [list[t]!, list[t + 1]!, list[t + 2]!];
    const ax = r.position[a * 3]!;
    const az = r.position[a * 3 + 2]!;
    const signed =
      ((r.position[b * 3 + 2]! - az) * (r.position[c * 3]! - ax) -
        (r.position[b * 3]! - ax) * (r.position[c * 3 + 2]! - az)) / 2;
    total += Math.abs(signed);
    if (signed < -0.02) {
      flipped++;
      spline.sampleAt(r.branch, r.geo[a * 4]!, 0, q);
      if (Math.min(...[a, b, c].map((v) => Math.abs(r.geo[v * 4 + 1]!))) < q.halfWidth) corridorFlips++;
    }
  }
  return { total, flipped, corridorFlips };
}

describe('water ribbons', () => {
  it('builds one ribbon per branch with finite attributes', () => {
    expect(ribbons).toHaveLength(spline.branchCount);
    for (const r of ribbons) {
      expect(r.chunks.length).toBeGreaterThan(0);
      for (const array of [r.position, r.wave, r.geo, r.base]) {
        expect(array.every((v) => Number.isFinite(v))).toBe(true);
      }
    }
  });

  it('covers at least the full channel width plus a skirt on every row', () => {
    const q = createTrackSample();
    for (const r of ribbons) {
      for (let row = 0; row < r.rows; row += 17) {
        const first = row * r.columns;
        const last = first + r.columns - 1;
        spline.sampleAt(r.branch, r.geo[first * 4]!, 0, q);
        expect(-r.geo[first * 4 + 1]!).toBeGreaterThan(q.halfWidth + 3);
        expect(r.geo[last * 4 + 1]!).toBeGreaterThan(q.halfWidth + 3);
      }
    }
  });

  it('keeps about 0.75 m cross-section spacing in the racing corridor', () => {
    const main = ribbons[0]!;
    const row = 40 * main.columns;
    const mid = row + (main.columns - 1) / 2;
    const gap = main.geo[(mid + 1) * 4 + 1]! - main.geo[mid * 4 + 1]!;
    expect(gap).toBeGreaterThan(0.3);
    expect(gap).toBeLessThan(1.3);
  });

  it('carries the exact base height and swell scale that physics uses', () => {
    const field = new WaterField(spline, TEST_WAVES);
    const rng = createRng(11);
    const q = createTrackSample();
    let checked = 0;
    let worst = 0;
    for (const r of ribbons) {
      const total = r.position.length / 3;
      for (let n = 0; n < 4000; n++) {
        const v = Math.floor(rng() * total);
        if (r.covered[v] || r.base[v * 4 + 3]! < 0.999) continue;
        const s = r.geo[v * 4]!;
        spline.sampleAt(r.branch, s, 0, q);
        if (Math.abs(r.geo[v * 4 + 1]!) > q.halfWidth) continue;
        const x = r.position[v * 3]!;
        const y = r.position[v * 3 + 1]!;
        const z = r.position[v * 3 + 2]!;
        const cursor = createTrackCursor();
        cursor.branch = r.branch;
        cursor.s = s;
        cursor.mainS = spline.mainSAt(r.branch, s);
        spline.project(x, y, z, cursor, q);
        if (cursor.branch !== r.branch) continue;
        worst = Math.max(worst, Math.abs(q.y - y));
        expect(r.wave[v * 4]!).toBeCloseTo(q.waves * (1 - 0.7 * Math.min(1, Math.max(0, q.slope))), 3);
        // With every wave time-independent part removed, base height is all that remains.
        const sample = field.sample(x, y, z, 3, cursor, createWaterSample());
        expect(Number.isFinite(sample.height)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect(worst).toBeLessThan(0.02);
  });

  it('matches physics on a banked, climbing spiral (interpolated projection stays exact)', () => {
    const spiral = createTestLayout();
    spiral.branches = [spiral.branches[0]!];
    spiral.branches[0]!.points = Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return {
        x: Math.cos(a) * 190, z: -Math.sin(a) * 150, y: 14 + Math.sin(a * 2) * 13,
        w: 22 + Math.sin(a * 3) * 6, bank: Math.sin(a * 2 + 1) * 9, waves: 1 + Math.sin(a) * 0.3,
      };
    });
    const course = new TrackSpline(spiral.branches);
    const [ribbon] = buildRibbons(course);
    const rng = createRng(5);
    const q = createTrackSample();
    const errors: number[] = [];
    for (let n = 0; n < 6000; n++) {
      const v = Math.floor(rng() * (ribbon!.position.length / 3));
      const s = ribbon!.geo[v * 4]!;
      course.sampleAt(0, s, 0, q);
      if (Math.abs(ribbon!.geo[v * 4 + 1]!) > q.halfWidth) continue;
      const x = ribbon!.position[v * 3]!;
      const y = ribbon!.position[v * 3 + 1]!;
      const z = ribbon!.position[v * 3 + 2]!;
      const cursor = { branch: 0, s, mainS: s };
      course.project(x, y, z, cursor, q);
      errors.push(Math.abs(q.y - y));
    }
    errors.sort((a, b) => a - b);
    expect(errors.length).toBeGreaterThan(3000);
    expect(errors[Math.floor(errors.length * 0.99)]!).toBeLessThan(0.025);
    expect(errors[errors.length - 1]!).toBeLessThan(0.06);
  });

  it('draws the raised ledge shortcut at its own height', () => {
    const ledge = ribbons[1]!;
    const covered = ledge.covered.reduce((a, b) => a + b, 0);
    expect(covered / ledge.covered.length).toBeLessThan(0.3);
    // The middle row of the ledge must be present in the index and sit about 6 m up.
    const row = Math.floor(ledge.rows / 2);
    const centre = row * ledge.columns + (ledge.columns - 1) / 2;
    expect(ledge.position[centre * 3 + 1]!).toBeGreaterThan(5);
    expect(ledge.chunks.some((c) => c.lods[0]!.includes(centre))).toBe(true);
  });

  it('stitches every LOD without holes, flips or out-of-range indices', () => {
    const r = ribbons[0]!;
    for (const chunk of r.chunks) {
      const full = area(r, chunk.lods[0]!);
      for (let level = 0; level < LOD_STRIDES.length; level++) {
        const list = chunk.lods[level]!;
        let max = 0;
        for (const i of list) max = Math.max(max, i);
        expect(max).toBeLessThan(r.position.length / 3);
        const here = area(r, list);
        // At full resolution nothing inside the corridor may fold (coarse LODs span the kink).
        if (level === 0) expect(here.corridorFlips).toBe(0);
        expect(here.flipped).toBeLessThanOrEqual(6);
        // Coarser meshes cover the same footprint (up to chord error on the curves).
        expect(Math.abs(here.total - full.total) / full.total).toBeLessThan(0.03);
      }
      // Both boundary rows stay at full resolution at every LOD, so neighbours cannot crack.
      for (const row of [chunk.rowStart, chunk.rowEnd]) {
        for (const list of chunk.lods) {
          const used = new Set<number>();
          for (const i of list) if (Math.floor(i / r.columns) === row) used.add(i % r.columns);
          expect(used.size).toBe(r.columns);
        }
      }
    }
  });

  it('packs visible chunks into one index range and only rewrites it on change', () => {
    const mesh = new RibbonMesh(ribbons[0]!, new THREE.MeshBasicNodeMaterial());
    mesh.update(null, new THREE.Vector3(0, 3, 0), [80, 200, 480]);
    expect(mesh.visibleChunks).toBe(ribbons[0]!.chunks.length);
    const version = mesh.geometry.index!.version;
    mesh.update(null, new THREE.Vector3(0.01, 3, 0), [80, 200, 480]);
    expect(mesh.geometry.index!.version).toBe(version);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.PerspectiveCamera(60, 1.6, 0.5, 400).projectionMatrix,
    );
    mesh.update(frustum, new THREE.Vector3(), [80, 200, 480]);
    expect(mesh.visibleChunks).toBeLessThan(ribbons[0]!.chunks.length);
    expect(mesh.geometry.drawRange.count).toBe(mesh.indexCount);
    mesh.dispose();
  });

  it('uploads only what moved, and the GPU copy still matches when frames are skipped', () => {
    const data = [...ribbons].sort((a, b) => b.chunks.length - a.chunks.length)[0]!;
    const mesh = new RibbonMesh(data, new THREE.MeshBasicNodeMaterial());
    const index = mesh.geometry.index!;
    const cpu = index.array as Uint32Array;
    const gpu = new Uint32Array(cpu.length).fill(0xffffffff);
    let sentVersion = -1;
    let sent = 0;
    let whole = 0;
    /** What the renderer does when it draws the mesh: send the listed ranges, then forget them. */
    const draw = (): void => {
      if (index.version === sentVersion) return;
      for (const r of index.updateRanges) {
        gpu.set(cpu.subarray(r.start, r.start + r.count), r.start);
        sent += r.count;
      }
      index.clearUpdateRanges();
      sentVersion = index.version;
      whole += mesh.indexCount;
    };
    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.5, 3000);
    const frustum = new THREE.Frustum();
    const view = new THREE.Matrix4();
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const lodOf = (i: number): number => {
      const d = data.chunks[i]!.box.distanceToPoint(camera.position);
      return d < 80 ? 0 : d < 200 ? 1 : d < 480 ? 2 : 3;
    };
    for (let step = 0; step < 600; step++) {
      const chunk = data.chunks[Math.floor(step / 4) % data.chunks.length]!;
      chunk.box.getCenter(camera.position);
      camera.position.y += 6;
      // mostly looking along the course; now and then away, so that the list empties or jumps
      const turn = random() < 0.06 ? random() * Math.PI * 2 : Math.sin(step / 9) * 0.4;
      camera.rotation.set(random() < 0.02 ? Math.PI / 2 : 0, turn, 0, 'YXZ');
      camera.updateMatrixWorld();
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(view);
      mesh.update(frustum, camera.position, [80, 200, 480]);
      if (random() < 0.35) continue; // updated, but not drawn
      draw();
      const want: number[] = [];
      data.chunks.forEach((c, i) => {
        if (frustum.intersectsBox(c.box)) for (const v of c.lods[lodOf(i)]!) want.push(v);
      });
      expect(mesh.indexCount).toBe(want.length);
      let wrong = 0;
      for (let k = 0; k < want.length; k++) if (gpu[k] !== want[k]) wrong++;
      expect(wrong, `step ${step}`).toBe(0);
    }
    expect(sent).toBeGreaterThan(0);
    // (this camera jerks about on purpose; on a chase camera along the course about half is saved)
    expect(sent).toBeLessThan(whole * 0.95);
    mesh.dispose();
  });
});

describe('dry ranges', () => {
  const solaris = new TrackSpline(getTrackLayout('solaris').branches);
  const LEAP = 3;

  /** Lowest and highest along-branch distance of every triangle of one LOD. */
  function spans(r: RibbonData, lod: number): { low: number; high: number; centre: number }[] {
    return r.chunks.flatMap((chunk) => {
      const list = chunk.lods[lod]!;
      return Array.from({ length: list.length / 3 }, (_, t) => {
        const s = [0, 1, 2].map((k) => r.geo[list[t * 3 + k]! * 4]!);
        return { low: Math.min(...s), high: Math.max(...s), centre: (s[0]! + s[1]! + s[2]!) / 3 };
      });
    });
  }

  it('names a real stretch: the Breakwater Leap up to where the mole ends', () => {
    expect(DRY_RANGES).toEqual([{ branch: 'Breakwater Leap', s0: 0, s1: MOLE_S1 }]);
    expect(solaris.branchInfo(LEAP).name).toBe(DRY_RANGES[0]!.branch);
    expect(getTrackLayout('solaris').branches[LEAP]!.catastrophe).toBeDefined();
  });

  it('draws no water hanging over the Solaris harbor, at any LOD', () => {
    const leap = buildRibbons(solaris)[LEAP]!;
    LOD_STRIDES.forEach((_, lod) => {
      const drawn = spans(leap, lod);
      expect(drawn.length).toBeGreaterThan(0);
      for (const t of drawn) {
        expect(t.high).toBeGreaterThanOrEqual(MOLE_S1 - 0.01); // no triangle lies wholly in the dry stretch
        expect(t.low).toBeGreaterThan(MOLE_S1 - 8); // a coarse stride may straddle the boundary
      }
    });
    // the canal-lip flume beyond it is still water, to its end
    const far = Math.max(...spans(leap, 0).map((t) => t.centre));
    expect(far).toBeGreaterThan(solaris.length(LEAP) - 3);

    // without the range, the sheet is back over the main channel, more than 7 m above it
    const wet = buildRibbons(solaris, { dryRanges: [] })[LEAP]!;
    const early = spans(wet, 0).filter((t) => t.high < 40);
    expect(early.length).toBeGreaterThan(100);
    const lowest = Math.min(...Array.from({ length: wet.columns * 40 }, (_, v) => wet.position[v * 3 + 1]!));
    expect(lowest).toBeGreaterThan(7);
  }, 60000);

  it('changes only triangle lists: vertices match, and other branches keep every triangle', () => {
    const dry = buildRibbons(solaris);
    const wet = buildRibbons(solaris, { dryRanges: [] });
    const recorded = buildRibbons(solaris, { recordOwners: true });
    dry.forEach((r, b) => {
      for (const key of ['position', 'wave', 'geo', 'base', 'sea', 'covered'] as const) {
        expect(r[key]).toEqual(wet[b]![key]);
        expect(r[key]).toEqual(recorded[b]![key]);
      }
      expect(recorded[b]!.chunks.map((c) => c.lods)).toEqual(r.chunks.map((c) => c.lods));
      expect(r.owners).toBeUndefined();
      expect(r.trip).toBeUndefined();
      if (b !== LEAP) expect(r.chunks.map((c) => c.lods)).toEqual(wet[b]!.chunks.map((c) => c.lods));
    });
  }, 60000);
});

describe('horizon coverage', () => {
  it('hides the sea under sea-level ribbons and nowhere else', () => {
    const sea = seaLevelOf(spline);
    const mask = buildCoverageMask(spline, sea, 512);
    const p = new THREE.Vector3();
    spline.positionAt(0, 60, 0, 0, p);
    expect(maskAt(mask, p.x, p.z).sd).toBeLessThan(-20);
    expect(maskAt(mask, 700, -300).sd).toBeGreaterThan(40);
  });

  it('keeps the sea running underneath an elevated reservoir', () => {
    const raised = createTestLayout();
    for (const point of raised.branches[0]!.points) {
      if (point.x === 0 && point.z <= -340 && point.z >= -420) point.y = 72;
      if (point.x === 0 && point.z === -220) point.y = 24;
    }
    const high = new TrackSpline(raised.branches);
    const mask = buildCoverageMask(high, seaLevelOf(high), 512);
    expect(maskAt(mask, 0, -380).sd).toBeGreaterThan(0);
    expect(maskAt(mask, 0, -40).sd).toBeLessThan(-10);
  });

  it('is only hidden where every LOD of the ribbons draws water over it', () => {
    const sea = seaLevelOf(spline);
    const mask = buildCoverageMask(spline, sea);
    const texel = mask.extent / mask.size;
    for (let level = 0; level < LOD_STRIDES.length; level++) {
      const drawn = new Uint8Array(mask.size * mask.size);
      for (const r of ribbons) {
        for (const chunk of r.chunks) {
          const list = chunk.lods[level]!;
          for (let i = 0; i < list.length; i += 3) {
            const ids = [list[i]!, list[i + 1]!, list[i + 2]!];
            // Texel-centre coordinates.
            const [ax, bx, cx] = ids.map((v) => (r.position[v * 3]! - mask.originX) / texel - 0.5) as [number, number, number];
            const [az, bz, cz] = ids.map((v) => (r.position[v * 3 + 2]! - mask.originZ) / texel - 0.5) as [number, number, number];
            const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
            if (Math.abs(den) < 1e-12) continue;
            for (let tz = Math.ceil(Math.min(az, bz, cz)); tz <= Math.max(az, bz, cz); tz++) {
              for (let tx = Math.ceil(Math.min(ax, bx, cx)); tx <= Math.max(ax, bx, cx); tx++) {
                const a = ((bz - cz) * (tx - cx) + (cx - bx) * (tz - cz)) / den;
                const b = ((cz - az) * (tx - cx) + (ax - cx) * (tz - cz)) / den;
                if (a >= -1e-6 && b >= -1e-6 && a + b <= 1 + 1e-6) drawn[tz * mask.size + tx] = 1;
              }
            }
          }
        }
      }
      let hidden = 0;
      let bare = 0;
      for (let k = 0; k < drawn.length; k++) {
        // The shader's discard rule (RIM_OVERLAP 3.8 m, nothing that has started to climb).
        if (!(mask.data[k * 4 + 2]! < -3.8 && mask.data[k * 4 + 3]! - sea <= 0.35)) continue;
        hidden++;
        if (!drawn[k]) bare++;
      }
      expect(hidden).toBeGreaterThan(5000);
      expect(bare).toBe(0);
    }
  });

  it('does not let a low channel hide the sea far up the ramp it climbs', () => {
    // One straight sea-level channel that climbs steeply to 20 m.
    const ramp = createTestLayout();
    for (const point of ramp.branches[0]!.points) {
      if (point.x === 0 && point.z <= -220 && point.z >= -420) point.y = 20;
    }
    const course = new TrackSpline(ramp.branches);
    const sea = seaLevelOf(course);
    const mask = buildCoverageMask(course, sea, 768);
    // Well up the ramp, nothing may claim the ground as a sea-level footprint.
    for (let z = -240; z >= -400; z -= 10) {
      const hit = maskAt(mask, 0, z);
      expect(hit.sd < -3.8 && hit.y - sea <= 0.35).toBe(false);
    }
  });

  it('tucks a rim under sea-level outer edges only, and never over a lower channel', () => {
    const sea = seaLevelOf(spline);
    const q = createTrackSample();
    for (const r of ribbons) {
      for (let row = 0; row < r.rows; row += 3) {
        for (let c = 0; c < r.columns; c++) {
          const v = row * r.columns + c;
          const rim = r.sea[v * 2 + 1]!;
          if (c > 0 && c < r.columns - 1) expect(rim).toBe(0);
          if (r.position[v * 3 + 1]! > sea + SEA_BAND) expect(rim).toBe(0);
        }
      }
    }
    // The main loop keeps its rim beneath the raised ledge shortcut: a channel overhead must not
    // open a gap in the sea below it.
    const main = ribbons[0]!;
    let under = 0;
    let rimmed = 0;
    for (let row = 0; row < main.rows; row++) {
      for (const c of [0, main.columns - 1]) {
        const v = row * main.columns + c;
        if (main.position[v * 3 + 1]! > sea + 0.5) continue;
        const cursor = { branch: 1, s: 0, mainS: 0 };
        let best = Infinity;
        for (let s = 0; s <= spline.length(1); s += 2) {
          spline.sampleAt(1, s, 0, q);
          const d = Math.hypot(q.cx - main.position[v * 3]!, q.cz - main.position[v * 3 + 2]!);
          if (d < best && q.y > 2) { best = d; cursor.s = s; }
        }
        if (best > 8) continue;
        under++;
        rimmed += main.sea[v * 2 + 1]!;
      }
    }
    expect(under).toBeGreaterThan(5);
    expect(rimmed).toBe(under);
  });

  it('reports where the ledge crosses the main channel at another height', () => {
    const overlaps = findChannelOverlaps(spline);
    // The test course's ledge comes down across the edge of the return straight.
    expect(overlaps.some((o) => o.branch === 1 && o.other === 0 && o.maxGap > 0.4)).toBe(true);
    for (const o of overlaps) {
      expect(o.toS).toBeGreaterThanOrEqual(o.fromS);
      expect(o.maxGap).toBeLessThanOrEqual(4);
    }
    // One channel on its own cannot clash with anything.
    const alone = createTestLayout();
    alone.branches = [alone.branches[0]!];
    expect(findChannelOverlaps(new TrackSpline(alone.branches))).toHaveLength(0);
  });

  it('keeps the swell beside open water and lets it die only beside walls and raised channels', () => {
    // The test course is walled all round, so open up its far turn.
    const mixed = createTestLayout();
    for (const point of mixed.branches[0]!.points) if (point.z < -530) point.wall = 'open';
    const course = new TrackSpline(mixed.branches);
    const sea = seaLevelOf(course);
    const q = createTrackSample();
    let open = 0;
    let walled = 0;
    const main = buildRibbons(course)[0]!;
    for (let row = 0; row < main.rows; row += 2) {
      const v = row * main.columns;
      const s = main.geo[v * 4]!;
      // Ignore the stretches where the wall kind is blending.
      const kinds = [-24, -12, 0, 12, 24].map((d) => course.sampleAt(0, s + d, 0, q).wall);
      const factor = main.sea[v * 2]!;
      if (Math.abs(main.position[v * 3 + 1]! - sea) > 0.5 || main.covered[v]) continue;
      if (kinds.every((k) => k === 'hard')) { expect(factor).toBeLessThan(0.01); walled++; }
      else if (kinds.every((k) => k !== 'hard')) { expect(factor).toBeGreaterThan(0.99); open++; }
    }
    expect(open).toBeGreaterThan(50);
    expect(walled).toBeGreaterThan(50);
  });

  it('is 64 rings by 128 segments out to 8 km, all triangles facing up', () => {
    const g = createHorizonGeometry();
    const position = g.getAttribute('position');
    expect(position.count).toBe(1 + 64 * 128);
    let reach = 0;
    for (let i = 0; i < position.count; i++) reach = Math.max(reach, Math.hypot(position.getX(i), position.getZ(i)));
    expect(reach).toBeCloseTo(8000, -1);
    const index = g.getIndex()!;
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const ny = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a)) -
        (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
      expect(ny).toBeGreaterThan(0);
    }
  });
});

describe('macro surface packing (CPU side of the GPU mirror)', () => {
  const field = new WaterField(spline, TEST_WAVES);
  const rng = createRng(23);
  const time = 12.4;
  for (let boat = 0; boat < 7; boat++) {
    const lane = (boat - 3) * 9;
    for (let k = 0; k < 40; k++) {
      const t = time - (39 - k) * 0.085 - boat * 0.3;
      field.recordWake(boat, lane + Math.sin(k * 0.3) * 3, 0, -30 - k * 3.4 - boat * 5, 0.05, -1, 30 + boat * 6, 2.6, 1, t);
    }
  }
  // A teleport in the middle of a trail must truncate it, as on the CPU.
  field.wakes[2]!.nodes[(field.wakes[2]!.head + 14) % 24]!.x += 300;
  field.addEvent({ shape: 'ring', x: 4, z: -110, baseY: 0, dirX: 0, dirZ: 0, speed: 22, amplitude: 4, width: 6, halfSpan: 180, duration: 8, delay: 0 }, 10.6);
  field.addEvent({ shape: 'bore', x: 0, z: -190, baseY: 0, dirX: 0, dirZ: 1, speed: 18, amplitude: 3, width: 4, halfSpan: 40, duration: 9, delay: 0 }, 9.8);
  const data = new MacroSurfaceData();
  data.pack(field, time);

  it('reproduces WaterField wake and event heights from the packed arrays', () => {
    let wakeHits = 0;
    let eventHits = 0;
    for (let i = 0; i < 6000; i++) {
      const x = (rng() - 0.5) * 110;
      const z = -20 - rng() * 220;
      const y = rng() < 0.9 ? 0 : 9;
      const wake = field.wakeHeight(x, y, z, time);
      const event = field.eventHeight(x, y, z, time);
      expect(data.wakeHeightPacked(x, y, z)).toBeCloseTo(wake, 6);
      expect(data.eventHeightPacked(x, y, z)).toBeCloseTo(event, 6);
      if (Math.abs(wake) > 0.05) wakeHits++;
      if (Math.abs(event) > 0.2) eventHits++;
    }
    expect(wakeHits).toBeGreaterThan(300);
    expect(eventHits).toBeGreaterThan(300);
  });

  it('wraps wave phases so late-race times keep float32 precision', () => {
    const late = new MacroSurfaceData();
    late.pack(field, 5000.25);
    for (let i = 0; i < 8; i++) {
      const w = field.waves[i]!;
      const phase = late.waveB[i]!.y;
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(Math.PI * 2);
      expect(Math.cos(phase)).toBeCloseTo(Math.cos(w.phase - w.omega * 5000.25), 8);
    }
  });

  it('never packs a non-finite number, whatever the simulation hands it', () => {
    const broken = new WaterField(spline, TEST_WAVES);
    for (let k = 0; k < 20; k++) broken.recordWake(0, 0, 0, -k * 4, 0, -1, 40, 2.6, 1, k * 0.1);
    broken.wakes[0]!.nodes[(broken.wakes[0]!.head + 24 - 6) % 24]!.z = Number.NaN;
    const ring = { shape: 'ring' as const, x: 0, z: 0, baseY: 0, dirX: 0, dirZ: 0, speed: 10, amplitude: 2, width: 3, halfSpan: 60, duration: 5, delay: 0 };
    broken.addEvent({ ...ring, speed: Number.NaN }, 1.8);
    broken.addEvent({ ...ring, x: Number.POSITIVE_INFINITY }, 1.8);
    broken.addEvent(ring, 1.8);
    const packed = new MacroSurfaceData();
    packed.pack(broken, 2);
    expect(packed.eventCount).toBe(1);
    expect(packed.trailCount).toBe(1);
    expect(packed.trailInfo[0]!.x).toBe(6);
    for (let i = 0; i < 6; i++) {
      for (const v of [packed.nodeA[i]!, packed.nodeB[i]!]) expect(Number.isFinite(v.x + v.y + v.z + v.w)).toBe(true);
    }
    expect(Number.isFinite(packed.eventHeightPacked(3, 0, 4))).toBe(true);
  });

  it('drops trails and events that can no longer contribute', () => {
    const later = new MacroSurfaceData();
    later.pack(field, time + 30);
    expect(later.trailCount).toBe(0);
    expect(later.eventCount).toBe(0);
  });
});

describe('ocean spectrum', () => {
  // the waves of every course are catalog data, so the three that are still locked are held to the same limit
  for (const id of ['solaris', 'ironvale', ...NEW_COURSE_IDS] as const) {
    const spec = TRACK_BY_ID[id].waves;
    it(`keeps the ${id} FFT detail small enough for hulls`, () => {
      let variance = 0;
      for (let c = 0; c < 3; c++) {
        const cascade = buildCascadeSpectrum(spec, c, 3);
        expect(cascade.rmsHeight).toBeCloseTo(cascadeHeightRms(spec, c), 6);
        expect(cascade.h0.every((v) => Number.isFinite(v))).toBe(true);
        expect(cascade.slopeGain).toBeGreaterThan(0);
        expect(cascade.sigmaDivergence).toBeGreaterThan(0);
        variance += cascade.rmsHeight ** 2;
      }
      expect(Math.sqrt(variance)).toBeLessThan(0.09);
    });
  }

  it('is Hermitian, so the inverse transform is real', () => {
    const c = buildCascadeSpectrum(TRACK_BY_ID.solaris.waves, 1, 3);
    const n = FFT_SIZE;
    for (let z = 0; z < n; z += 7) {
      for (let x = 0; x < n; x += 5) {
        const o = (z * n + x) * 4;
        const m = (((n - z) % n) * n + ((n - x) % n)) * 4;
        expect(c.h0[o + 2]!).toBe(c.h0[m]!);
        expect(c.h0[o + 3]!).toBe(-c.h0[m + 1]!);
      }
    }
    expect(c.patch).toBe(CASCADE_PATCH[1]);
  });

  it('throws more whitecaps in a gale than in a breeze', () => {
    expect(jacobianThreshold(TRACK_BY_ID.ironvale.waves)).toBeGreaterThan(
      jacobianThreshold(TRACK_BY_ID.solaris.waves),
    );
  });
});
