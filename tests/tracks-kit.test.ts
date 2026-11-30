import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../src/tracks/scenery/kit/GeoBuilder';
import { SceneKit } from '../src/tracks/scenery/kit/SceneKit';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { fbm3 } from '../src/tracks/scenery/kit/noise';

/** Fraction of triangles whose geometric normal agrees with the stored vertex normal. */
function windingAgreement(geo: THREE.BufferGeometry): number {
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const idx = geo.getIndex()!;
  let ok = 0;
  let total = 0;
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  const e1 = new THREE.Vector3(); const e2 = new THREE.Vector3(); const fn = new THREE.Vector3(); const vn = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    const [i0, i1, i2] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    e1.subVectors(b, a); e2.subVectors(c, a); fn.crossVectors(e1, e2);
    if (fn.lengthSq() < 1e-12) continue;
    vn.fromBufferAttribute(n, i0).add(vn.fromBufferAttribute(n, i1)).add(vn.fromBufferAttribute(n, i2));
    total++;
    if (fn.dot(vn) > 0) ok++;
  }
  return total === 0 ? 1 : ok / total;
}

describe('GeoBuilder', () => {
  it('builds correctly wound closed primitives with unit normals and uvs', () => {
    const shapes: Array<[string, (g: GeoBuilder) => void]> = [
      ['box', (g) => g.boxAt(1, 2, 3, 4, 5, 6, 0.7, 0.2, 0.1)],
      ['cyl', (g) => g.cyl(xf(0, 0, 0, 1, 2, 1, 0.3), 2, 1, 5, 10)],
      ['sphere', (g) => g.sphereAt(0, 0, 0, 3, 2, 3)],
      ['torus', (g) => g.torus(xf(0, 0, 0), 5, 1)],
      ['lathe', (g) => g.lathe(xf(0, 0, 0), [0.01, 0, 1, 0.2, 1.2, 3, 0.6, 4, 0.01, 4.4], 12)],
      ['wedge', (g) => g.wedge(xf(0, 1, 0, 4, 3, 10, 0.4))],
      ['prism', (g) => g.prism(xf(0, 0, 0, 1, 1, 6), [-2, 0, 2, 0, 2, 1, 0, 3, -2, 1], 4)],
    ];
    for (const [name, make] of shapes) {
      const g = new GeoBuilder();
      make(g);
      const geo = g.build(false);
      expect(geo.getIndex()!.count, name).toBeGreaterThan(0);
      expect(windingAgreement(geo), name).toBeGreaterThan(0.99);
      const n = geo.getAttribute('normal');
      for (let i = 0; i < n.count; i++) {
        expect(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1), `${name} normal ${i}`).toBeLessThan(1e-3);
      }
      expect(geo.getAttribute('uv').count).toBe(geo.getAttribute('position').count);
      geo.dispose();
    }
  });

  it('makes outward-facing spheres, cylinders and lathes (normals point away from the axis)', () => {
    const g = new GeoBuilder();
    g.sphereAt(10, 0, 0, 2);
    const geo = g.build(false);
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const dot = (p.getX(i) - 10) * n.getX(i) + p.getY(i) * n.getY(i) + p.getZ(i) * n.getZ(i);
      expect(dot).toBeGreaterThan(1.9);
    }
    const g2 = new GeoBuilder();
    g2.lathe(xf(0, 0, 0), [1, 0, 1, 4], 10);
    const l = g2.build(false);
    const lp = l.getAttribute('position');
    const ln = l.getAttribute('normal');
    for (let i = 0; i < lp.count; i++) expect(lp.getX(i) * ln.getX(i) + lp.getZ(i) * ln.getZ(i)).toBeGreaterThan(0.9);
  });

  it('wedge rises toward local -Z', () => {
    const g = new GeoBuilder();
    g.wedge(xf(0, 0, 0, 2, 3, 8));
    const geo = g.build(false);
    const p = geo.getAttribute('position');
    let topAtFront = -Infinity;
    let topAtBack = -Infinity;
    for (let i = 0; i < p.count; i++) {
      if (p.getZ(i) < -3.9) topAtFront = Math.max(topAtFront, p.getY(i));
      if (p.getZ(i) > 3.9) topAtBack = Math.max(topAtBack, p.getY(i));
    }
    expect(topAtFront).toBeCloseTo(3, 4);
    expect(topAtBack).toBeCloseTo(0, 4);
  });

  it('writes aWaterY only for terrain output and keeps per-vertex values on grids', () => {
    const g = new GeoBuilder();
    g.waterY = 2;
    g.boxAt(0, 0, 0, 1, 1, 1);
    const pts = [0, 0, 0, 1, 0, 0, 0, 0, -1, 1, 0, -1];
    g.grid(2, 2, pts, { waterYs: [5, 6, 7, 8] });
    expect(g.build(false).getAttribute('aWaterY')).toBeUndefined();
    const t = g.build(true);
    const w = t.getAttribute('aWaterY');
    expect(w.count).toBe(t.getAttribute('position').count);
    expect(w.getX(0)).toBe(2);
    expect(w.getX(24)).toBe(5);
    expect(w.getX(27)).toBe(8);
  });

  it('grid front face is colDir x rowDir (terrain ribbons face up)', () => {
    // rows along -Z (travel), cols along +X (right): up-facing.
    const g = new GeoBuilder();
    const pts: number[] = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) pts.push(j * 2, 0, -i * 2);
    g.grid(4, 4, pts);
    const geo = g.build(false);
    const n = geo.getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.99);
    expect(windingAgreement(geo)).toBe(1);
  });
});

describe('SceneKit', () => {
  it('merges props per material and chunk into one mesh each, with terrain attributes', () => {
    const kit = new SceneKit(createFlatMaterialLibrary(), { chunk: 100 });
    for (let i = 0; i < 50; i++) kit.surface('marble', i, 0).boxAt(i, 1, 0, 1, 2, 1);
    for (let i = 0; i < 20; i++) kit.surface('marble', 250 + i, 0).boxAt(250 + i, 1, 0, 1, 2, 1);
    kit.terrain('rock', 10, 10).boxAt(10, 0, 10, 20, 2, 20);
    kit.surface('timber', 10, 10).boxAt(10, 0, 10, 1, 1, 1);
    const group = new THREE.Group();
    const stats = kit.flush(group);
    // marble chunk(0,0), marble chunk(2,0), rock terrain chunk(0,0), timber chunk(0,0)
    expect(stats.meshes).toBe(4);
    expect(group.children).toHaveLength(4);
    const terrain = group.children.find((c) => c.name.includes('rock') || (c as THREE.Mesh).geometry.getAttribute('aWaterY')) as THREE.Mesh;
    expect(terrain.geometry.getAttribute('aWaterY')).toBeDefined();
    expect(stats.triangles).toBe((50 + 20 + 1 + 1) * 12);
    kit.dispose();
    expect(group.children).toHaveLength(0);
  });
});

describe('noise', () => {
  it('is deterministic and bounded', () => {
    for (let i = 0; i < 200; i++) {
      const v = fbm3(i * 0.37, i * 0.11, i * 0.73);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(fbm3(i * 0.37, i * 0.11, i * 0.73)).toBe(v);
    }
  });
});
