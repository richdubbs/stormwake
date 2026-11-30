/**
 * Grotto Vault: the cave's own light. ONE additive TSL material (`aKind` picks the pattern per vertex) draws
 *   0  shimmering caustic light on the lower cave walls (animated ripple network, world-space noise)
 *   1  bioluminescent turquoise algae veins at the waterline (pulses travelling along the vein)
 *   2  soft discs of light / glowing pools (sun pools on the water, rimstone pools, golden halos)
 *   3  wide soft halo (no ripple)
 * so every glow decal in the cave is one draw call. Drifting dust motes are a second material (SpriteNodeMaterial
 * billboards, all motion in the vertex stage from the shared time uniform). Nothing here allocates per frame.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, fract, length, mix, mx_noise_float, normalize, normalView, positionView, positionWorld, pow,
  sin, smoothstep, step, uv, vec2, vec3,
} from 'three/tsl';

export const GLOW_WALL = 0;
export const GLOW_VEIN = 1;
export const GLOW_POOL = 2;
export const GLOW_HALO = 3;
/** A disc of daylight seen through a roof opening: bright core, soft rim, no ripple. */
export const GLOW_SKY = 4;

export type TimeNode = THREE.UniformNode<'float', number>;

const tmpColor = new THREE.Color();

/** Accumulates glow decals (world space) into one buffer set. */
export class GlowBatch {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly kind: number[] = [];
  private readonly gain: number[] = [];
  private readonly tint: number[] = [];
  private readonly idx: number[] = [];

  get triangleCount(): number { return this.idx.length / 3; }

  /** rows x cols world points; uv from `uvAt` (default u = col fraction, v = row fraction). */
  grid(
    rows: number, cols: number, pts: ArrayLike<number>, kind: number, color: string, gain: number,
    uvAt?: (r: number, c: number) => readonly [number, number],
  ): void {
    tmpColor.set(color);
    const base = this.pos.length / 3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = (r * cols + c) * 3;
        this.pos.push(pts[k]!, pts[k + 1]!, pts[k + 2]!);
        const t = uvAt ? uvAt(r, c) : ([c / Math.max(1, cols - 1), r / Math.max(1, rows - 1)] as const);
        this.uvs.push(t[0], t[1]);
        this.kind.push(kind);
        this.gain.push(gain);
        this.tint.push(tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c;
        this.idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
      }
    }
  }

  /** Flat quad on the horizontal plane: centre, half extents a (along dir A) and b (across), uv 0..1 radial. */
  disc(
    x: number, y: number, z: number, ax: number, az: number, a: number, b: number, kind: number, color: string, gain: number,
  ): void {
    const bx = -az;
    const bz = ax;
    const pts = [
      x - ax * a - bx * b, y, z - az * a - bz * b,
      x + ax * a - bx * b, y, z + az * a - bz * b,
      x - ax * a + bx * b, y, z - az * a + bz * b,
      x + ax * a + bx * b, y, z + az * a + bz * b,
    ];
    this.grid(2, 2, pts, kind, color, gain, (r, c) => [c, r] as const);
  }

  /** Ribbon along a polyline (xyz triples) with half-width vectors; uv.x = metres along, uv.y = 0..1 across. */
  ribbon(points: ArrayLike<number>, sides: ArrayLike<number>, kind: number, color: string, gain: number): void {
    const n = points.length / 3;
    if (n < 2) return;
    const pts = new Float32Array(n * 2 * 3);
    const along = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        along[i] = along[i - 1]! + Math.hypot(
          points[i * 3]! - points[(i - 1) * 3]!, points[i * 3 + 1]! - points[(i - 1) * 3 + 1]!, points[i * 3 + 2]! - points[(i - 1) * 3 + 2]!,
        );
      }
      for (let c = 0; c < 2; c++) {
        const sg = c === 0 ? -1 : 1;
        const k = (i * 2 + c) * 3;
        pts[k] = points[i * 3]! + sides[i * 3]! * sg;
        pts[k + 1] = points[i * 3 + 1]! + sides[i * 3 + 1]! * sg;
        pts[k + 2] = points[i * 3 + 2]! + sides[i * 3 + 2]! * sg;
      }
    }
    this.grid(n, 2, pts, kind, color, gain, (r, c) => [along[r]!, c] as const);
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 1));
    g.setAttribute('aGain', new THREE.Float32BufferAttribute(this.gain, 1));
    g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.tint, 3));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** The one additive glow material (see the file header). The caller owns and disposes it. */
export function createGlowMaterial(uTime: TimeNode): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'grotto-glow';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.fog = false;
  // decals sit a hand's width off the shell: bias them forward so they never z-fight with the rock
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -2;

  const kind = attribute('aKind', 'float');
  const gain = attribute('aGain', 'float');
  const tint = attribute('aTint', 'vec3');
  const p = positionWorld;
  const t = uTime;
  const U = uv().x;
  const V = uv().y;
  const sel = (k: number) => step(abs(kind.sub(k)), 0.5);

  // 0: caustic network on the wall (two drifting ridged noise layers, patchy, strongest at the waterline)
  const n1 = mx_noise_float(vec3(p.z.mul(0.38).add(p.x.mul(0.38)), p.y.mul(0.55), t.mul(0.28)));
  const n2 = mx_noise_float(vec3(p.z.mul(0.71).sub(p.x.mul(0.71)).add(31.7), p.y.mul(0.93), t.mul(0.41).add(9.1)));
  const l1 = pow(clamp(float(1).sub(abs(n1)), 0, 1), 14);
  const l2 = pow(clamp(float(1).sub(abs(n2)), 0, 1), 14);
  const patch = smoothstep(-0.05, 0.5, mx_noise_float(vec3(p.z.mul(0.07), p.y.mul(0.1), 3.1)));
  const vFade = smoothstep(0.0, 0.06, V).mul(float(1).sub(smoothstep(0.12, 0.7, V)));
  const wall = l1.add(l2).mul(0.9).add(0.06).mul(patch).mul(vFade);

  // 1: algae vein: bright core across the ribbon, a slow pulse travelling along it, a little sparkle
  const core = pow(clamp(float(1).sub(abs(V.mul(2).sub(1))), 0, 1), 1.4);
  const pulse = sin(U.mul(1.1).sub(t.mul(1.3)).add(p.x.mul(0.31)).add(p.z.mul(0.47))).mul(0.35).add(0.65);
  const spark = mx_noise_float(vec3(p.x.mul(1.7), p.y.mul(1.7).add(p.z.mul(1.1)), t.mul(0.8))).mul(0.25).add(0.85);
  const vein = core.mul(pulse).mul(spark);

  // 2/3: soft disc (uv is the unit square; shimmer ripples ride on the pools only)
  const d = length(vec2(U.sub(0.5), V.sub(0.5))).mul(2);
  const rad = clamp(float(1).sub(smoothstep(0.0, 1.0, d)), 0, 1);
  const rip = mx_noise_float(vec3(p.x.mul(0.9), p.z.mul(0.9), t.mul(0.5))).mul(0.22).add(0.82);
  const pool = pow(rad, 1.5).mul(rip);
  const halo = pow(rad, 2.4);

  const skyDisc = clamp(pow(rad, 0.55).mul(1.25), 0, 1);

  const mask = sel(GLOW_WALL).mul(wall).add(sel(GLOW_VEIN).mul(vein)).add(sel(GLOW_POOL).mul(pool)).add(sel(GLOW_HALO).mul(halo))
    .add(sel(GLOW_SKY).mul(skyDisc));
  const dist = length(positionView);
  const far = float(1).sub(smoothstep(150.0, 320.0, dist));
  m.colorNode = tint.mul(gain);
  m.opacityNode = clamp(mask.mul(far), 0, 1);
  return m;
}

// ───────────────────────────── god-ray shafts ─────────────────────────────

/**
 * Cyan-white light shafts (one additive material for every shaft of the cave: per-vertex `aGain` sets the strength).
 * Geometry convention: open cylinders from the water (uv.y = 0) up to the roof hole (uv.y = 1). Brightest in the upper
 * half under the hole, soft fresnel edges, drifting dust variation, and the density FALLS OFF near the camera so a boat
 * inside a shaft is not blinded by it (fade between 4 and 20 m).
 */
export function createShaftMaterial(uTime: TimeNode): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'grotto-shafts';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.fog = false;
  const gain = attribute('aGain', 'float');
  const h = uv().y;
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(normalView, viewDir));
  const fres = pow(facing, 1.7);
  const along = smoothstep(0.0, 0.08, h).mul(float(0.3).add(pow(h, 0.9).mul(0.7))).mul(float(1).sub(smoothstep(0.93, 1.0, h)));
  const p = positionWorld;
  const dust = mx_noise_float(vec3(p.x.mul(0.8), p.y.mul(0.3).sub(uTime.mul(0.22)), p.z.mul(0.8))).mul(0.5).add(0.5);
  const dustK = float(0.62).add(dust.mul(0.62));
  const near = smoothstep(4.0, 20.0, length(positionView));
  const white = clamp(gain.sub(0.45), 0, 1);
  m.colorNode = mix(vec3(0.5, 0.86, 1.0), vec3(0.9, 1.0, 1.0), white).mul(gain.mul(1.3).add(0.4));
  m.opacityNode = clamp(fres.mul(along).mul(dustK).mul(near).mul(gain).mul(0.65), 0, 1);
  return m;
}

// ───────────────────────────── dust motes ─────────────────────────────

export interface MoteSpec {
  /** Lower end of the drift path (world). */
  ax: number; ay: number; az: number;
  /** Axis vector up the path. */
  dx: number; dy: number; dz: number;
  /** Radius of the cylinder the motes drift inside (m). */
  radius: number;
  count: number;
  /** Mote size range (m). */
  size: [number, number];
  /** Linear colour (r, g, b) multiplier. */
  color: string;
  /** Upward speed in path-lengths per second. */
  speed: number;
}

/**
 * One Mesh of camera-facing quads (SpriteNodeMaterial). Per mote attributes: aA (path start), aD (path axis),
 * aS (seed, speed, radial, angle), aP (size, phase), aT (colour). Motion: they climb the axis (wrapping) and swirl.
 */
export function buildMotes(specs: readonly MoteSpec[], rnd: () => number, uTime: TimeNode): { mesh: THREE.Mesh; material: THREE.Material } | null {
  let total = 0;
  for (const s of specs) total += s.count;
  if (total === 0) return null;
  const pos = new Float32Array(total * 4 * 3);
  const uvs = new Float32Array(total * 4 * 2);
  const aA = new Float32Array(total * 4 * 3);
  const aD = new Float32Array(total * 4 * 3);
  const aS = new Float32Array(total * 4 * 4);
  const aP = new Float32Array(total * 4 * 2);
  const aT = new Float32Array(total * 4 * 3);
  const idx = new Uint16Array(total * 6);
  const corner = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const;
  const bb = new THREE.Box3();
  let m = 0;
  for (const s of specs) {
    tmpColor.set(s.color);
    for (let i = 0; i < s.count; i++, m++) {
      const seed = rnd();
      const speed = s.speed * (0.5 + rnd());
      const radial = s.radius * Math.sqrt(rnd());
      const angle = rnd() * Math.PI * 2;
      const size = s.size[0] + (s.size[1] - s.size[0]) * rnd();
      const phase = rnd() * 40;
      bb.expandByPoint(new THREE.Vector3(s.ax - s.radius, s.ay, s.az - s.radius));
      bb.expandByPoint(new THREE.Vector3(s.ax + s.dx + s.radius, s.ay + s.dy, s.az + s.dz + s.radius));
      for (let c = 0; c < 4; c++) {
        const v = m * 4 + c;
        pos[v * 3] = corner[c]![0]; pos[v * 3 + 1] = corner[c]![1]; pos[v * 3 + 2] = 0;
        uvs[v * 2] = corner[c]![0] + 0.5; uvs[v * 2 + 1] = corner[c]![1] + 0.5;
        aA[v * 3] = s.ax; aA[v * 3 + 1] = s.ay; aA[v * 3 + 2] = s.az;
        aD[v * 3] = s.dx; aD[v * 3 + 1] = s.dy; aD[v * 3 + 2] = s.dz;
        aS[v * 4] = seed; aS[v * 4 + 1] = speed; aS[v * 4 + 2] = radial; aS[v * 4 + 3] = angle;
        aP[v * 2] = size; aP[v * 2 + 1] = phase;
        aT[v * 3] = tmpColor.r; aT[v * 3 + 1] = tmpColor.g; aT[v * 3 + 2] = tmpColor.b;
      }
      const b = m * 4;
      idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], m * 6);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setAttribute('aA', new THREE.BufferAttribute(aA, 3));
  g.setAttribute('aD', new THREE.BufferAttribute(aD, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(aS, 4));
  g.setAttribute('aP', new THREE.BufferAttribute(aP, 2));
  g.setAttribute('aT', new THREE.BufferAttribute(aT, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  bb.expandByScalar(2);
  g.boundingBox = bb;
  g.boundingSphere = bb.getBoundingSphere(new THREE.Sphere());

  const mat = new THREE.SpriteNodeMaterial();
  mat.name = 'grotto-motes';
  mat.transparent = true;
  mat.depthWrite = false;
  mat.blending = THREE.AdditiveBlending;
  mat.fog = false;
  const sA = attribute('aA', 'vec3');
  const sD = attribute('aD', 'vec3');
  const sS = attribute('aS', 'vec4');
  const sP = attribute('aP', 'vec2');
  const sT = attribute('aT', 'vec3');
  const t = uTime;
  const path = fract(sS.x.add(t.mul(sS.y)));
  const swirl = sS.w.add(t.mul(0.12)).add(sin(t.mul(0.4).add(sP.y)).mul(0.6));
  // lateral drift inside the cylinder: a circle of the mote's own radius plus a slow wobble
  const ox = sin(swirl).mul(sS.z).add(sin(t.mul(0.9).add(sP.y.mul(1.7))).mul(0.12));
  const oz = sin(swirl.add(1.5707963)).mul(sS.z).add(sin(t.mul(0.7).add(sP.y.mul(2.3))).mul(0.12));
  mat.positionNode = sA.add(sD.mul(path)).add(vec3(ox, 0, oz));
  mat.scaleNode = vec2(sP.x, sP.x);
  const d = length(vec2(uv().x.sub(0.5), uv().y.sub(0.5))).mul(2);
  const soft = pow(clamp(float(1).sub(smoothstep(0.0, 1.0, d)), 0, 1), 2.0);
  const endFade = smoothstep(0.0, 0.14, path).mul(float(1).sub(smoothstep(0.82, 1.0, path)));
  const twinkle = sin(t.mul(sS.y.mul(40).add(1.5)).add(sP.y)).mul(0.35).add(0.65);
  const near = smoothstep(1.5, 5.0, length(positionView));
  mat.colorNode = sT;
  mat.opacityNode = clamp(soft.mul(endFade).mul(twinkle).mul(near).mul(0.9), 0, 1);

  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'grotto-motes';
  mesh.frustumCulled = true;
  mesh.renderOrder = 6;
  mesh.userData['nonSolid'] = true;
  return { mesh, material: mat };
}
