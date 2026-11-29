/**
 * Falling-water system of the plunge sector: ONE merged mesh and ONE TSL material for every cascade, spill ribbon,
 * lion-spout jet, spout chute and the whitewater sheet on the stepped surface, so they read as water with volume
 * instead of flat planks:
 *
 *  - every fall is a bundle of layers (a wide back veil, a narrower front veil, thin bright foam strands) whose
 *    cross-section is convex (centre bulges toward the viewer), whose edges are jittered by noise per row, and which
 *    widen toward the base;
 *  - spills leave the stone lip on a parabola (a horizontal throw bending into a free-fall tail); the cheek cascades are
 *    simulated down the real terrain profile: water hugs the ledge, leaves convex edges ballistically, lands, splashes
 *    (foam patch + more foam in the rows after the impact) and runs on;
 *  - the material is unlit TSL with fixed-sun wrap shading, fresnel (grazing = milky, facing = thin and see-through),
 *    flowing streak noise in metres along the fall, foam where the flow is fast / has just landed / at the lip and the
 *    ragged edges, soft ragged alpha edges, HDR foam so bloom picks it up.
 *
 * Vertex attributes: uv = (across 0..1, progress 0..1), aF = (metres along the fall, width m, foam 0..1, seed).
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, fract, mix, mx_noise_float, normalize, normalView, normalWorld, positionView, pow,
  smoothstep, uv, vec3,
} from 'three/tsl';
import { fbm3 } from '../kit/noise';
import type { UniformLike } from './plungeFx';

type F = THREE.Node<'float'>;

const G = 9.81;

/** Water material shared by every fall: see the file header. */
export function fallWaterMaterial(time: UniformLike): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'plunge:water';
  const t = time as unknown as F;
  const f = attribute('aF', 'vec4');
  const a = uv().x;
  const along = f.x;
  const wm = f.y;
  const foamIn = f.z;
  const seed = f.w;
  const speed = fract(seed.mul(7.31)).mul(5.0).add(6.5);
  const acrossM = a.mul(wm);
  const n1 = mx_noise_float(vec3(acrossM.mul(1.7).add(seed.mul(31.0)), along.sub(t.mul(speed)).mul(0.16), seed.mul(3.7))).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(acrossM.mul(4.9), along.sub(t.mul(speed.mul(1.4))).mul(0.5), seed.mul(9.1).add(7.3))).mul(0.5).add(0.5);
  const n3 = mx_noise_float(vec3(acrossM.mul(12.0).add(3.1), along.sub(t.mul(speed.mul(1.9))).mul(1.25), seed.mul(5.3))).mul(0.5).add(0.5);
  const streak = n1.mul(0.42).add(n2.mul(0.34)).add(n3.mul(0.24));
  const edgeD = a.min(a.oneMinus());
  const rag = n2.sub(0.5).mul(0.3);
  const edgeFade = smoothstep(0.0, 0.26, edgeD.add(rag));
  const edgeFoam = smoothstep(0.34, 0.06, edgeD.add(rag.mul(0.5))).mul(0.55);
  const foamStreak = smoothstep(0.6, 0.86, streak);
  const lipFoam = smoothstep(2.4, 0.0, along).mul(0.8);
  const foam = clamp(foamStreak.mul(foamIn.mul(0.9).add(0.28)).add(foamIn.mul(n2).mul(0.55)).add(edgeFoam.mul(foamIn.add(0.3))).add(lipFoam), 0, 1);

  const V = normalize(positionView.negate());
  const facing = abs(dot(normalView, V));
  const fres = pow(float(1).sub(facing), 2.2);
  const sun = vec3(0.497, 0.5, 0.709);
  const ndl = abs(dot(normalWorld, sun));
  const shade = ndl.mul(0.5).add(0.62);
  const deep = vec3(0.07, 0.5, 0.56);
  const shallow = vec3(0.36, 0.86, 0.84);
  const water = mix(deep, shallow, streak.mul(0.8).add(0.1)).mul(shade);
  const sparkle = pow(ndl, 6.0).mul(smoothstep(0.55, 0.8, n3)).mul(0.5);
  m.colorNode = mix(water.add(vec3(0.3, 0.4, 0.42).mul(fres.mul(0.5).add(sparkle))), vec3(1.16, 1.2, 1.2), foam);
  const topFade = smoothstep(0.0, 0.7, along.add(0.35));
  const alpha = float(0.52).add(streak.mul(0.3)).add(fres.mul(0.3)).add(foam.mul(0.5));
  m.opacityNode = clamp(alpha.mul(edgeFade).mul(topFade), 0, 0.96);
  return m;
}

// ───────────────────────────── merged geometry builder ─────────────────────────────

/** One sample of a fall path: centre, unit lateral (across the sheet), unit normal (toward the viewer), half width, flow data. */
export interface FallRow {
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number; // unit flow direction (downstream)
  w: number; // half width (m)
  foam: number;
}

interface Layer { lat: number; wScale: number; nOff: number; seed: number; cols: number; foamK: number }

export class WaterBatch {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly aF: number[] = [];
  private readonly idx: number[] = [];
  private seedCounter = 1;

  get triangleCount(): number { return this.idx.length / 3; }

  /**
   * Add one strip along `rows`. `lx,lz` is the horizontal lateral axis (unit, across the flow). The strip's normal is
   * flow x lateral flipped toward `pref` (a unit vector the viewer is expected to be on).
   */
  strip(rows: readonly FallRow[], lx: number, lz: number, pref: readonly [number, number, number], L: Layer, widen: number): void {
    if (rows.length < 2) return;
    const cols = L.cols;
    const base = this.pos.length / 3;
    let along = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (i > 0) along += Math.hypot(r.x - rows[i - 1]!.x, r.y - rows[i - 1]!.y, r.z - rows[i - 1]!.z);
      // normal = flow x lateral (lateral is horizontal), oriented toward pref
      let nx = r.ty * lz;
      let ny = r.tz * lx - r.tx * lz;
      let nz = -r.ty * lx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      if (nx * pref[0] + ny * pref[1] + nz * pref[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const p = i / (rows.length - 1);
      const wHalf = r.w * L.wScale * (1 + widen * p) + 0.04;
      const foam = Math.min(1, r.foam * L.foamK);
      for (let j = 0; j <= cols; j++) {
        const a = j / cols;
        const edge = j === 0 || j === cols;
        // ragged edges: jitter the outer columns by noise per row, interior columns lightly
        const jit = (fbm3(L.seed * 3.1 + along * 0.12, a * 3.0 + L.seed, 1.7, 2) - 0.5) * (edge ? 0.3 : 0.08) * wHalf;
        const lat = (a * 2 - 1) * wHalf + L.lat + jit;
        const bulge = (1 - (2 * a - 1) * (2 * a - 1)) * (0.1 + 0.05 * wHalf) * (0.6 + 0.4 * (1 - p * 0.5));
        this.pos.push(r.x + lx * lat + nx * (L.nOff + bulge), r.y + ny * (L.nOff + bulge), r.z + lz * lat + nz * (L.nOff + bulge));
        this.uvs.push(a, p);
        this.aF.push(along, wHalf * 2, foam, L.seed);
      }
    }
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = 0; j < cols; j++) {
        const a = base + i * (cols + 1) + j;
        this.idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
      }
    }
  }

  /** A bundle (back veil, front veil, foam strands) along one path. `strands` 0 disables them. */
  fall(
    rows: readonly FallRow[], lx: number, lz: number, pref: readonly [number, number, number], widen: number, quality: number,
    strands = 3,
  ): void {
    const seed = this.seedCounter++;
    const c = quality > 0.8 ? 4 : 3;
    this.strip(rows, lx, lz, pref, { lat: 0, wScale: 1, nOff: 0, seed: seed * 1.37, cols: c, foamK: 1 }, widen);
    this.strip(rows, lx, lz, pref, { lat: (seed % 2 === 0 ? 1 : -1) * 0.07 * (rows[0]?.w ?? 1), wScale: 0.86, nOff: 0.2, seed: seed * 2.11, cols: c, foamK: 1.15 }, widen * 1.2);
    for (let k = 0; k < strands; k++) {
      const w0 = rows[0]?.w ?? 1;
      const lat = ((k + 0.5) / strands * 2 - 1) * 0.62 * w0 + (fbm3(seed, k, 0.3, 2) - 0.5) * 0.3 * w0;
      const strandRows = rows.map((r) => ({ ...r, w: Math.max(0.1, r.w * 0.12), foam: 1 }));
      this.strip(strandRows, lx, lz, pref, { lat, wScale: 1, nOff: 0.34 + k * 0.05, seed: seed * 3.7 + k, cols: 1, foamK: 1 }, widen * 0.6);
    }
  }

  /** The whitewater sheet over the stepped surface: custom rows/cols supplied by the caller (positions, uv, aF already laid out). */
  raw(pos: ArrayLike<number>, uv: ArrayLike<number>, aF: ArrayLike<number>, index: ArrayLike<number>): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < pos.length; i++) this.pos.push(pos[i]!);
    for (let i = 0; i < uv.length; i++) this.uvs.push(uv[i]!);
    for (let i = 0; i < aF.length; i++) this.aF.push(aF[i]!);
    for (let i = 0; i < index.length; i++) this.idx.push(base + index[i]!);
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aF', new THREE.Float32BufferAttribute(this.aF, 4));
    g.setIndex(this.pos.length / 3 > 65000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// ───────────────────────────── path generators ─────────────────────────────

/**
 * A spill leaving a lip: horizontal throw `v0` outward (unit horizontal ox, oz) bending into a free fall of `fall` metres.
 * Rows are denser near the lip where the curvature is.
 */
export function spillRows(
  x: number, y: number, z: number, ox: number, oz: number, fall: number, v0: number, w0: number, rows: number,
): FallRow[] {
  const T = Math.sqrt((2 * fall) / G);
  const out: FallRow[] = [];
  for (let i = 0; i < rows; i++) {
    const q = i / (rows - 1);
    const tau = T * Math.pow(q, 0.85);
    const dx = v0 * tau;
    const dy = -0.5 * G * tau * tau;
    const vx = v0;
    const vy = -G * tau;
    const l = Math.hypot(vx, vy) || 1;
    out.push({
      x: x + ox * dx, y: y + dy, z: z + oz * dx, tx: (ox * vx) / l, ty: vy / l, tz: (oz * vx) / l,
      w: w0, foam: q > 0.82 ? (q - 0.82) * 4.5 : 0.1,
    });
  }
  return out;
}

/** A horizontal run along (ox, oz) from (x, y, z) for `len` metres (the chute over the coping and spout). */
export function flatRows(x: number, y: number, z: number, ox: number, oz: number, len: number, w0: number, rows: number): FallRow[] {
  const out: FallRow[] = [];
  for (let i = 0; i < rows; i++) {
    const q = i / (rows - 1);
    out.push({ x: x + ox * len * q, y: y - 0.1 * q, z: z + oz * len * q, tx: ox, ty: -0.03, tz: oz, w: w0, foam: 0.25 + 0.3 * q });
  }
  return out;
}

export interface Splash { x: number; y: number; z: number; hx: number; hz: number; size: number }

/**
 * Simulate water running down a cliff cheek profile (inward distance `du` from the highest point to the channel edge):
 * it hugs the ledges, leaves steep convex edges ballistically, lands with a splash and runs on. `surf(du)` is the terrain
 * height at du metres beyond the edge. Returns rows in (du, y) plus where it landed.
 */
export function cheekRun(
  surf: (du: number) => number, topDu: number, edgeDu: number, spacing = 1.3,
): { pts: Array<{ du: number; y: number; air: boolean; foam: number }>; splashes: Array<{ du: number; y: number }> } {
  const pts: Array<{ du: number; y: number; air: boolean; foam: number }> = [];
  const splashes: Array<{ du: number; y: number }> = [];
  let du = topDu;
  let y = surf(du);
  let v = 1.2; // speed along the surface (m/s)
  let air = false;
  let vx = 0;
  let vy = 0;
  let since = 0;
  let afterSplash = 0;
  let airY = y;
  const dt = 0.04;
  pts.push({ du, y, air: false, foam: 0.9 });
  let lastX = du;
  let lastY = y;
  for (let step = 0; step < 1400 && du > edgeDu + 0.2; step++) {
    if (!air) {
      const h0 = surf(du);
      const h1 = surf(du - 0.4);
      const sl = (h1 - h0) / 0.4; // dy per inward metre (negative = going down)
      const k = Math.sqrt(1 + sl * sl);
      v = Math.max(1.4, Math.min(13, v + (G * (-sl) / k) * dt - 0.6 * dt * v * 0.2));
      du -= (v * dt) / k;
      y = surf(du);
      if (sl < -1.25 && v > 2.2) { air = true; airY = y; vx = v / k; vy = (v * sl) / k; }
    } else {
      du -= vx * dt;
      y += vy * dt;
      vy -= G * dt;
      if (y <= surf(du) + 0.03) {
        y = surf(du);
        air = false;
        v = Math.max(1.6, Math.hypot(vx, vy) * 0.42);
        if (airY - y >= 1.1) { splashes.push({ du, y }); afterSplash = 5; }
      }
    }
    since += Math.hypot(lastX - du, lastY - y);
    lastX = du; lastY = y;
    if (since >= spacing || (!air && afterSplash === 5)) {
      pts.push({ du, y, air, foam: afterSplash > 0 ? Math.min(1, 0.55 + afterSplash * 0.1) : air ? 0.45 : 0.55 });
      if (afterSplash > 0) afterSplash--;
      since = 0;
    }
  }
  pts.push({ du: Math.max(edgeDu, du), y, air: false, foam: 1 });
  return { pts, splashes };
}

// ───────────────────────────── foam batch (strips and splash patches) ─────────────────────────────

/**
 * Foam geometry for foamRibbonMaterial (uv.x = metres along the flow, uv.y = 0..1 across, aEnd = hump that fades the
 * ends): lip / base strips across the channel and the splash patches where falls land. One mesh for everything.
 */
export class FoamBatch {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly end: number[] = [];
  private readonly idx: number[] = [];

  get triangleCount(): number { return this.idx.length / 3; }

  grid(rows: number, cols: number, pos: ArrayLike<number>, uvs: ArrayLike<number>, end: ArrayLike<number>): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < pos.length; i++) this.pos.push(pos[i]!);
    for (let i = 0; i < uvs.length; i++) this.uvs.push(uvs[i]!);
    for (let i = 0; i < end.length; i++) this.end.push(end[i]!);
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i0 = base + r * cols + c;
        this.idx.push(i0, i0 + cols, i0 + 1, i0 + 1, i0 + cols, i0 + cols + 1);
      }
    }
  }

  /** A ragged horizontal foam patch centred on (x, y, z), long axis along (hx, hz), `size` metres long. */
  patch(x: number, y: number, z: number, hx: number, hz: number, size: number, seed: number): void {
    const R = 4;
    const C = 4;
    const pos: number[] = [];
    const uvs: number[] = [];
    const end: number[] = [];
    const lx = -hz;
    const lz = hx;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const a = r / (R - 1) - 0.5;
        const b = c / (C - 1) - 0.5;
        const jr = (fbm3(seed + r * 1.7, c * 2.3, 0.4, 2) - 0.5) * 0.32;
        const jc = (fbm3(seed + 5 + r * 2.9, c * 1.3, 2.4, 2) - 0.5) * 0.32;
        const px = (a + jr) * size;
        const pz = (b + jc) * size * 1.25;
        pos.push(x + hx * px + lx * pz, y, z + hz * px + lz * pz);
        uvs.push((a + 0.5) * size, c / (C - 1));
        end.push(Math.sin((r / (R - 1)) * Math.PI) * 0.98 + 0.02);
      }
    }
    this.grid(R, C, pos, uvs, end);
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aEnd', new THREE.Float32BufferAttribute(this.end, 1));
    g.setIndex(this.pos.length / 3 > 65000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
