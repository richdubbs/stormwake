import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFxLibrary, type ClothPlacement } from '../src/tracks/scenery/kit/fxImpl';
import { qualityScale } from '../src/tracks/scenery/kit/types';
import type { QualityPreset } from '../src/core/types';

const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

describe.each(QUALITIES)('FxLibrary (%s)', (quality) => {
  const camera = new THREE.PerspectiveCamera();

  it('constructs every effect headlessly as node materials with valid geometry', () => {
    const fx = createFxLibrary(qualityScale(quality));
    const meshes: THREE.Mesh[] = [
      fx.waterfall({ width: 12, height: 30 }),
      fx.waterfall({ width: 20, height: 45, steps: 4, bow: 3, foam: 0.8, flow: 1.4, tint: '#9fe', opacity: 0.8 }),
      fx.beam({ radiusBottom: 1, radiusTop: 4, height: 30, color: '#ffd000', intensity: 2, flicker: 0.3 }),
      fx.flame({ height: 3, width: 1.2 }) as THREE.Mesh,
      fx.flame({ height: 5, width: 2, color: '#3aa0ff', intensity: 2 }) as THREE.Mesh,
      fx.cloth({ width: 3, height: 6, colorA: '#17c4e0', colorB: '#e6b422', stripes: 6, flutter: 1.2 }),
      fx.mist({ radius: 6, height: 14, density: 0.8, tint: '#eef' }),
    ];
    for (const m of meshes) {
      expect(m.isMesh).toBe(true);
      expect((m.material as THREE.Material & { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true);
      const pos = m.geometry.getAttribute('position');
      expect(pos.count).toBeGreaterThan(3);
      expect(m.geometry.getIndex()!.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
    }
    const strip = fx.pulseStrip('#ff9b26', 0.6, 3) as THREE.MeshBasicNodeMaterial;
    const rb = fx.rainbow(1.2) as THREE.MeshBasicNodeMaterial;
    expect(strip.isNodeMaterial).toBe(true);
    expect(rb.isNodeMaterial).toBe(true);
    expect(rb.transparent).toBe(true);
    fx.update(12.5, camera);
    fx.dispose();
  });

  it('shares materials per option signature and geometry per size', () => {
    const fx = createFxLibrary(qualityScale(quality));
    const a = fx.waterfall({ width: 10, height: 20, steps: 3 });
    const b = fx.waterfall({ width: 10, height: 20, steps: 3 });
    const c = fx.waterfall({ width: 30, height: 50, steps: 5 });
    const d = fx.waterfall({ width: 10, height: 20, foam: 0.9 });
    expect(a.material).toBe(b.material);
    expect(a.material).toBe(c.material); // steps/size do not change the material
    expect(a.material).not.toBe(d.material);
    expect(a.geometry).toBe(b.geometry);
    expect(a.geometry).not.toBe(c.geometry);
    expect(fx.pulseStrip('#fff', 1, 1)).toBe(fx.pulseStrip('#fff', 1, 1));
    expect(fx.beam({ radiusBottom: 1, radiusTop: 1, height: 9, color: '#f00', intensity: 1 }).material)
      .toBe(fx.beam({ radiusBottom: 0.5, radiusTop: 1.4, height: 40, color: '#f00', intensity: 1 }).material);
    // the near-camera fade distance grows with the shaft radius (quantised), so a fat shaft gets its own shared variant
    expect(fx.beam({ radiusBottom: 1, radiusTop: 1, height: 9, color: '#f00', intensity: 1 }).material)
      .not.toBe(fx.beam({ radiusBottom: 6, radiusTop: 9, height: 40, color: '#f00', intensity: 1 }).material);
    // sheer / nearFade / thin options: additive, default look unchanged in API
    expect(fx.waterfall({ width: 6, height: 10, sheer: 0.9 }).material).not.toBe(fx.waterfall({ width: 6, height: 10 }).material);
    expect(fx.waterfall({ width: 6, height: 10, nearFade: 3 }).material).not.toBe(fx.waterfall({ width: 6, height: 10 }).material);
    expect(fx.waterfall({ width: 0.7, height: 10 }).geometry).not.toBe(fx.waterfall({ width: 0.7, height: 10, thin: false }).geometry);
    // every cloth shares the single lit cloth material
    expect(fx.cloth({ width: 2, height: 3, colorA: '#f00', colorB: '#00f' }).material)
      .toBe(fx.cloth({ width: 5, height: 9, colorA: '#0f0', colorB: '#ff0' }).material);
    fx.dispose();
  });

  it('stepped waterfalls add terrace ledges and bow only moves the sheet outward (+Z)', () => {
    const fx = createFxLibrary(qualityScale(quality));
    const flat = fx.waterfall({ width: 10, height: 20 });
    const stepped = fx.waterfall({ width: 10, height: 20, steps: 4 });
    const bowed = fx.waterfall({ width: 10, height: 20, bow: 4 });
    expect(stepped.geometry.getAttribute('position').count).toBeGreaterThan(flat.geometry.getAttribute('position').count);
    stepped.geometry.computeBoundingBox();
    flat.geometry.computeBoundingBox();
    bowed.geometry.computeBoundingBox();
    expect(flat.geometry.boundingBox!.max.y).toBeCloseTo(0, 5);
    expect(flat.geometry.boundingBox!.min.y).toBeCloseTo(-20, 5);
    expect(flat.geometry.boundingBox!.max.z).toBeCloseTo(0, 5);
    expect(stepped.geometry.boundingBox!.max.z).toBeGreaterThan(1);
    expect(bowed.geometry.boundingBox!.max.z).toBeCloseTo(4, 3);
    expect(bowed.geometry.boundingBox!.min.z).toBeGreaterThanOrEqual(-1e-6);
    fx.dispose();
  });

  it('clothBatch merges many banners into one mesh with per-vertex styling and padded bounds', () => {
    const fx = createFxLibrary(qualityScale(quality));
    const list: ClothPlacement[] = [];
    for (let i = 0; i < 200; i++) {
      list.push({ x: i * 3, y: 10, z: -5, yaw: (i % 7) * 0.3, width: 2.4, height: 6, colorA: i % 2 ? '#17c4e0' : '#e6b422', colorB: '#fff', stripes: 4 + (i % 3) });
    }
    const mesh = fx.clothBatch(list);
    const g = mesh.geometry;
    const per = g.getAttribute('position').count / list.length;
    expect(Number.isInteger(per)).toBe(true);
    for (const name of ['aStyle', 'aSize', 'aCA', 'aCB', 'uv', 'normal']) expect(g.getAttribute(name), name).toBeDefined();
    // banner hangs from its top edge: y spans [4, 10]
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(10, 4);
    expect(g.boundingBox!.min.y).toBeCloseTo(4, 4);
    // the culling sphere was padded for the flutter
    expect(g.boundingSphere!.radius).toBeGreaterThan(0);
    // top-edge vertices have zero hang (uv.y == 1) and sit at y = 10
    const uv = g.getAttribute('uv');
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) if (uv.getY(i) === 1) expect(pos.getY(i)).toBeCloseTo(10, 4);
    expect(g.getAttribute('position').count).toBeLessThan(65536 * 4);
    fx.dispose();
  });

  it('rainbowArc builds an upright band and the shared time advances without allocation errors', () => {
    const fx = createFxLibrary(qualityScale(quality));
    const arc = fx.rainbowArc({ radius: 10, thickness: 3 });
    arc.geometry.computeBoundingBox();
    expect(arc.geometry.boundingBox!.max.y).toBeGreaterThan(9);
    for (let i = 0; i < 100; i++) fx.update(i * 0.016, camera);
    expect(fx.time.value).toBeCloseTo(1.584, 3);
    fx.update(7300, camera);
    expect(fx.time.value).toBeLessThan(7200);
    fx.dispose();
    fx.dispose(); // idempotent
  });
});
