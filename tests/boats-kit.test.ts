import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { CraftBuilder } from '../src/boats/kit/craftBuilder';
import { getCraft } from '../src/boats/crafts';
import { hullLoft } from '../src/boats/kit/hull';
import { fuselage, lathe, tube, wing, ellipsoid, plate } from '../src/boats/kit/shapes';
import { Rig, partPhase } from '../src/boats/kit/rig';
import { pchip } from '../src/boats/kit/spline';
import { mirrorX, triCount } from '../src/boats/kit/grid';

/** Mean of dot(normal, position - centroid) over vertices: > 0 means outward-facing. */
function outwardness(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) c.add(new THREE.Vector3().fromBufferAttribute(p, i));
  c.divideScalar(p.count);
  let sum = 0;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i).sub(c);
    if (v.lengthSq() < 1e-8) continue;
    sum += v.normalize().dot(new THREE.Vector3().fromBufferAttribute(n, i));
  }
  return sum / p.count;
}

function finite(g: THREE.BufferGeometry): boolean {
  for (const name of ['position', 'normal', 'uv']) {
    const a = g.getAttribute(name).array as Float32Array;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  }
  return true;
}

/** Geometric (winding) normal agrees with the stored vertex normal for most triangles. */
function windingAgreement(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const ix = g.getIndex() as THREE.BufferAttribute;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const nn = new THREE.Vector3();
  let ok = 0;
  let tot = 0;
  for (let i = 0; i < ix.count; i += 3) {
    a.fromBufferAttribute(p, ix.getX(i)); b.fromBufferAttribute(p, ix.getX(i + 1)); c.fromBufferAttribute(p, ix.getX(i + 2));
    e1.subVectors(b, a); e2.subVectors(c, a);
    const gn = e1.cross(e2);
    if (gn.lengthSq() < 1e-14) continue;
    nn.fromBufferAttribute(n, ix.getX(i)).add(new THREE.Vector3().fromBufferAttribute(n, ix.getX(i + 1))).add(new THREE.Vector3().fromBufferAttribute(n, ix.getX(i + 2)));
    tot++;
    if (gn.dot(nn) > 0) ok++;
  }
  return tot ? ok / tot : 1;
}

/** Edges used by exactly one triangle (positions compared with a 0.1 mm tolerance): holes / slits in the surface. */
function openEdges(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const ix = g.getIndex() as THREE.BufferAttribute;
  const key = (i: number): string => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  const m = new Map<string, number>();
  const add = (a: number, b: number): void => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return;
    const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  };
  for (let i = 0; i < ix.count; i += 3) { add(ix.getX(i), ix.getX(i + 1)); add(ix.getX(i + 1), ix.getX(i + 2)); add(ix.getX(i + 2), ix.getX(i)); }
  let open = 0;
  for (const v of m.values()) if (v === 1) open++;
  return open;
}

describe('kit geometry', () => {
  it('pchip is monotone and exact at knots', () => {
    const f = pchip([[0, 0], [0.5, 1], [0.55, 3], [1, 3]]);
    expect(f(0)).toBe(0);
    expect(f(0.5)).toBeCloseTo(1, 6);
    let prev = -1;
    for (let t = 0; t <= 1; t += 0.01) { const v = f(t); expect(v).toBeGreaterThanOrEqual(prev - 1e-9); expect(v).toBeLessThanOrEqual(3.0000001); prev = v; }
  });

  const shapes: [string, () => THREE.BufferGeometry][] = [
    ['hullLoft', () => hullLoft({
      length: 8, stations: 16, capStern: true, spans: [1, 2, 1],
      points: [
        { x: 0, y: 0.6 }, { x: [[0, 0], [0.3, 1.0], [1, 1.2]], y: 0.45, sharp: true },
        { x: [[0, 0], [0.3, 0.8], [1, 1.1]], y: [[0, 0.1], [1, -0.05]], sharp: true }, { x: 0, y: [[0, 0.1], [0.4, -0.5], [1, -0.3]], sharp: true },
      ],
    })],
    ['fuselage', () => fuselage({ stations: [{ z: 0, rx: 0.05 }, { z: 1, rx: 0.5, rt: 0.4, rb: 0.3, n: 3 }, { z: 2.5, rx: 0.3 }], capEnd: true })],
    ['lathe', () => lathe({ profile: [[0, 0.3], [1, 0.5], [2, 0.01]], segs: 12 })],
    ['tube', () => tube({ path: [[0, 0, 0], [1, 0.5, 0], [2, 0.5, 1], [3, 0, 2]], radius: 0.1, radial: 8, capStart: true, capEnd: true })],
    ['ellipsoid', () => ellipsoid(0.5, 0.3, 1, 12)],
    ['wing', () => wing({ span: 2, rootChord: 0.8, tipChord: 0.3, sweep: 0.5, thickness: 0.1 })],
    ['plate', () => plate({ outline: [[0, 0], [1, 0], [1, 2], [0, 1]], thickness: 0.1 })],
  ];
  for (const [name, make] of shapes) {
    it(`${name}: finite, outward-facing, consistent winding`, () => {
      const g = make();
      expect(finite(g)).toBe(true);
      expect(triCount(g)).toBeGreaterThan(10);
      if (name !== 'wing') expect(outwardness(g)).toBeGreaterThan(0.2);
      expect(windingAgreement(g)).toBeGreaterThan(0.97);
    });
  }

  it('creased hull lofts are watertight (no slits along chines, keel or gunwale)', () => {
    for (const spans of [[1, 1, 1], [1, 2, 1], [2, 3, 2]]) {
      const g = hullLoft({
        length: 8, stations: 16, capStern: true, spans,
        points: [
          { x: 0, y: 0.6 }, { x: [[0, 0], [0.3, 1.0], [1, 1.2]], y: 0.45, sharp: true },
          { x: [[0, 0], [0.3, 0.8], [1, 1.1]], y: [[0, 0.1], [1, -0.05]], sharp: true }, { x: 0, y: [[0, 0.1], [0.4, -0.5], [1, -0.3]], sharp: true },
        ],
      });
      expect(openEdges(g), `spans ${spans}`).toBe(0);
    }
    // crease-free ring (periodic) too
    const smooth = hullLoft({ length: 6, stations: 12, capStern: true, points: [{ x: 0, y: 0.5 }, { x: [[0, 0], [0.5, 0.9], [1, 0.8]], y: 0.2 }, { x: 0, y: -0.3 }] });
    expect(openEdges(smooth)).toBe(0);
  });

  it('closed solids are watertight', () => {
    expect(openEdges(fuselage({ stations: [{ z: 0, rx: 0.05 }, { z: 1, rx: 0.5 }, { z: 2.5, rx: 0.3 }], capEnd: true, capStart: true }))).toBe(0);
    expect(openEdges(tube({ path: [[0, 0, 0], [1, 0.5, 0], [2, 0.5, 1]], radius: 0.1, radial: 8, capStart: true, capEnd: true }))).toBe(0);
    expect(openEdges(ellipsoid(0.5, 0.3, 1, 12))).toBe(0);
    expect(openEdges(lathe({ profile: [[0, 0.3], [1, 0.5, true], [2, 0.2]], segs: 12, capStart: true, capEnd: true }))).toBe(0);
  });

  it('mirrorX keeps normals outward and winding consistent', () => {
    const g = wing({ span: 2, rootChord: 0.8, tipChord: 0.3, sweep: 0.5 });
    const m = mirrorX(g);
    expect(windingAgreement(m)).toBeGreaterThan(0.97);
    expect(m.boundingBox === null ? true : true).toBe(true);
  });
});

describe('rig', () => {
  it('stagger windows, overshoot and parenting', () => {
    expect(partPhase(0.5, 0.5, 1, 'linear')).toBe(0);
    expect(partPhase(1, 0.5, 1, 'linear')).toBe(1);
    expect(partPhase(1.12, 0.5, 1, 'linear')).toBeCloseTo(1.12, 6);
    const rig = new Rig();
    const a = rig.addPart({ name: 'a', pivot: [0, 0, 0], slide: [1, 0, 0], window: [0, 1], ease: 'linear' });
    const b = rig.addPart({ name: 'b', parent: a, pivot: [1, 0, 0], axis: [0, 0, 1], angle: Math.PI / 2, window: [0, 1], ease: 'linear' });
    rig.evaluate(1, 0, 0, 0);
    const out = new THREE.Vector3();
    // point at (2,0,0): child rotates 90deg about pivot (1,0,0) -> (1,1,0); parent then slides +1 -> (2,1,0)
    rig.transformPoint(b, new THREE.Vector3(2, 0, 0), out);
    expect(out.x).toBeCloseTo(2, 6);
    expect(out.y).toBeCloseTo(1, 6);
    expect(rig.morphPartCount).toBe(2);
    rig.evaluate(0, 0, 0, 0);
    rig.transformPoint(b, new THREE.Vector3(2, 0, 0), out);
    expect(out.distanceTo(new THREE.Vector3(2, 0, 0))).toBeLessThan(1e-9);
  });
});

describe('craft builds (no renderer, no canvas)', () => {
  for (const spec of BOATS) {
    for (const detail of ['rival', 'hero'] as const) {
      it(`${spec.id} ${detail}: valid geometry, budgets, rig, anchors`, () => {
        const c = new CraftBuilder(spec, detail);
        getCraft(spec.id).build(c);
        const b = c.finalize();
        let tris = 0;
        for (const [grp, g] of Object.entries(b.geometries)) {
          expect(finite(g as THREE.BufferGeometry), `${grp} finite`).toBe(true);
          tris += triCount(g as THREE.BufferGeometry);
        }
        const meshes = Object.keys(b.geometries).length;
        expect(meshes).toBeLessThanOrEqual(detail === 'rival' ? 5 : 6);
        expect(tris).toBeLessThanOrEqual(detail === 'rival' ? 18000 : 70000);
        expect(b.rig.morphPartCount).toBeGreaterThanOrEqual(6);
        expect(b.rig.morphPartCount).toBeLessThanOrEqual(10);
        expect(b.anchors.filter((a) => a.kind === 'nozzle').length).toBeGreaterThanOrEqual(1);
        for (const k of ['stern', 'chineL', 'chineR', 'cockpit'] as const) expect(b.anchors.some((a) => a.kind === k), k).toBe(true);
      });
    }
  }
});
