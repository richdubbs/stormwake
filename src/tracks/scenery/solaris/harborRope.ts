/**
 * Allocation-free animated rope / cable tube and a fraying spark emitter for the Barge Drop set-piece.
 *  - RopeMesh: a 4-sided tube through N points rewritten each frame (positions + normals only).
 *  - sparkGeometry/sparkMaterial: bursts of additive sparks flickering randomly by shader time at fixed anchors.
 */
import * as THREE from 'three/webgpu';
import { attribute, float, floor, fract, mix, positionLocal, sin, smoothstep, step, uniform, vec3 } from 'three/tsl';

export class RopeMesh {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly t = new THREE.Vector3();
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly side = new THREE.Vector3(1, 0, 0);

  constructor(readonly n: number, private readonly radius: number, material: THREE.Material) {
    const verts = n * 4;
    this.pos = new Float32Array(verts * 3);
    this.nrm = new Float32Array(verts * 3);
    const uvs = new Float32Array(verts * 2);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        uvs[(i * 4 + k) * 2] = k / 4;
        uvs[(i * 4 + k) * 2 + 1] = i * 0.35;
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < 4; k++) {
        const a = i * 4 + k;
        const b = i * 4 + ((k + 1) % 4);
        const c = (i + 1) * 4 + k;
        const d = (i + 1) * 4 + ((k + 1) % 4);
        idx.push(a, c, b, b, c, d);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.name = 'barge-rope';
  }

  /** pts: n xyz triples in world space. */
  set(pts: Float32Array): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      this.t.set(pts[b * 3]! - pts[a * 3]!, pts[b * 3 + 1]! - pts[a * 3 + 1]!, pts[b * 3 + 2]! - pts[a * 3 + 2]!);
      if (this.t.lengthSq() < 1e-8) this.t.set(0, -1, 0);
      this.t.normalize();
      this.e1.crossVectors(this.t, Math.abs(this.t.y) > 0.9 ? this.side : this.up).normalize();
      this.e2.crossVectors(this.t, this.e1);
      for (let k = 0; k < 4; k++) {
        const c = k === 0 ? 1 : k === 2 ? -1 : 0;
        const s = k === 1 ? 1 : k === 3 ? -1 : 0;
        const nx = this.e1.x * c + this.e2.x * s;
        const ny = this.e1.y * c + this.e2.y * s;
        const nz = this.e1.z * c + this.e2.z * s;
        const o = (i * 4 + k) * 3;
        this.pos[o] = pts[i * 3]! + nx * this.radius;
        this.pos[o + 1] = pts[i * 3 + 1]! + ny * this.radius;
        this.pos[o + 2] = pts[i * 3 + 2]! + nz * this.radius;
        this.nrm[o] = nx; this.nrm[o + 1] = ny; this.nrm[o + 2] = nz;
      }
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
  }
}

export interface SparkAnchor { x: number; y: number; z: number; phase: number; power?: number }

/**
 * Merged spark quads (two crossed diamonds each). Per-vertex attributes: aSeed (cycle phase, burst-group phase, speed,
 * size), aDir (initial direction), aCorner (diamond corner offset). The mesh position is the anchor frame.
 */
export function sparkGeometry(anchors: readonly SparkAnchor[], perAnchor: number, rnd: () => number): THREE.BufferGeometry {
  const pos: number[] = [];
  const seed: number[] = [];
  const dir: number[] = [];
  const corner: number[] = [];
  const idx: number[] = [];
  for (const a of anchors) {
    for (let k = 0; k < perAnchor; k++) {
      const ph = rnd();
      const sp = (1.6 + rnd() * 3.4) * (a.power ?? 1);
      const sz = 0.22 + rnd() * 0.3;
      const th = rnd() * Math.PI * 2;
      const el = -0.5 + rnd() * 1.4;
      const dx = Math.cos(th) * Math.cos(el);
      const dy = Math.sin(el);
      const dz = Math.sin(th) * Math.cos(el);
      const base = pos.length / 3;
      for (const plane of [0, 1]) {
        const c: Array<[number, number, number]> = plane === 0
          ? [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]]
          : [[0, 0, 1], [0, 1, 0], [0, 0, -1], [0, -1, 0]];
        for (const cc of c) {
          pos.push(a.x, a.y, a.z);
          seed.push(ph, a.phase, sp, sz);
          dir.push(dx, dy, dz);
          corner.push(cc[0], cc[1], cc[2]);
        }
      }
      const o = base;
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3, o + 4, o + 5, o + 6, o + 4, o + 6, o + 7);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 4));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 8;
  return g;
}

export type TimeNode = THREE.UniformNode<'float', number>;

/** Additive spark material; `uOn` (0..1) gates every emitter (1 while the cables are still attached). */
export function sparkMaterial(uTime: TimeNode, uOn: TimeNode): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  m.name = 'barge-sparks';
  m.fog = false;
  const seed = attribute('aSeed', 'vec4');
  const dir = attribute('aDir', 'vec3');
  const corner = attribute('aCorner', 'vec3');
  const burstStep = floor(uTime.mul(0.62).add(seed.y.mul(17.3)));
  const burst = step(0.58, fract(sin(burstStep.mul(12.9898).add(seed.y.mul(78.233))).mul(43758.5453)));
  const age = fract(uTime.mul(2.1).add(seed.x));
  const pulse = burst.mul(uOn);
  const grav = vec3(0.0, age.mul(age).mul(-4.6), 0.0);
  const off = dir.mul(seed.z.mul(age).mul(1.5)).add(grav).add(corner.mul(seed.w.mul(float(1.0).sub(age)).mul(pulse)));
  m.positionNode = positionLocal.add(off);
  m.colorNode = mix(vec3(2.4, 2.1, 1.3), vec3(2.2, 0.8, 0.2), smoothstep(0.0, 0.9, age));
  m.opacityNode = pulse.mul(float(1.0).sub(age));
  return m;
}

export const timeUniform = (): TimeNode => uniform(0);
