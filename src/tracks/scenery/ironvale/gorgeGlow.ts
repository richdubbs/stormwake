/**
 * What the storm and the work lights leave ON the canyon concrete: sodium work lamps with the warm pool each throws down
 * the wet wall, a ragged damp band above the revetment, rust weeping out of anchors and joints, and pale lime runs. Paint
 * and light share ONE mesh and one premultiplied blend (colour added, wall behind dimmed by alpha), so a whole run of
 * canyon is a single draw. Everything lies flat on the real terrain face; the lamp bodies hang above 6 m.
 */
import * as THREE from 'three/webgpu';
import { attribute, clamp, mx_noise_float, positionView, positionWorld, smoothstep, vec3 } from 'three/tsl';
import type { BuildContext, TrackFrame } from '../kit/types';
import { LFrame } from '../dynamic/propGeo';
import { type Canyon, newWallSample } from './gorgeCommon';
import type { RevetmentSink } from './gorgePiles';

type Rgba = readonly [number, number, number, number];

/** Accumulates draped quads grids with a premultiplied colour per vertex. */
export class WallPaint {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  get triangles(): number { return this.idx.length / 3; }

  /** rows x cols grid; `p` xyz triples, `c` premultiplied rgba quadruples (row-major). Double sided. */
  grid(rows: number, cols: number, p: ArrayLike<number>, c: ArrayLike<number>): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < rows * cols * 3; i++) this.pos.push(p[i]!);
    for (let i = 0; i < rows * cols * 4; i++) this.col.push(c[i]!);
    for (let r = 0; r < rows - 1; r++) {
      for (let q = 0; q < cols - 1; q++) {
        const a = base + r * cols + q;
        this.idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
  }

  build(name: string): { mesh: THREE.Mesh; geometry: THREE.BufferGeometry; material: THREE.MeshBasicNodeMaterial } | null {
    if (this.idx.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(this.pos), 3));
    geometry.setAttribute('aRgba', new THREE.BufferAttribute(Float32Array.from(this.col), 4));
    const n = this.pos.length / 3;
    geometry.setIndex(new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(this.idx) : Uint32Array.from(this.idx), 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'gorge:wallPaint';
    material.transparent = true;
    material.depthWrite = false;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.OneFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.fog = false;
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;
    const rgba = attribute('aRgba', 'vec4');
    // fades out into the storm haze; a slow blotchy noise keeps pools and runs from looking like flat stickers
    const fade = smoothstep(150.0, 430.0, positionView.length()).oneMinus();
    const blotch = mx_noise_float(positionWorld.mul(vec3(0.75, 0.28, 0.75))).mul(0.42).add(1);
    const k = fade.mul(blotch);
    material.colorNode = rgba.xyz.mul(k);
    material.opacityNode = clamp(rgba.w.mul(k), 0, 1);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.renderOrder = 1;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return { mesh, geometry, material };
  }
}

export interface DressingStats {
  lamps: number;
  streaks: number;
  /** [s, side, height above the edge water, reach out of the wall] per lamp body. */
  placed: number[];
  triangles: number;
}

export interface DressingOptions {
  s0: number;
  s1: number;
  sink: RevetmentSink;
  lamp: readonly [string, number];
  /** Metres between work lamps (they alternate sides). */
  lampStep: number;
  streakStep: number;
  skip?: (s: number, side: -1 | 1) => boolean;
}

/** How far the paint stands off the analytic wall face, m. */
const LIFT = 0.16;
const SODIUM: readonly [number, number, number] = [0.34, 0.145, 0.034];
const LAMP_H = 7.6;

export function buildWallDressing(ctx: BuildContext, canyon: Canyon, paint: WallPaint, opt: DressingOptions): DressingStats {
  const stats: DressingStats = { lamps: 0, streaks: 0, placed: [], triangles: 0 };
  const rnd = ctx.rng(`gorge:dressing:${Math.round(opt.s0)}`);
  const dens = Math.max(0.45, ctx.q.density);
  // the lowest preset keeps the lamps, their pools and a few rust runs
  const sparse = ctx.q.density < 0.4;
  const f = {} as TrackFrame;
  const e = {} as TrackFrame;
  const before = paint.triangles;
  const out = new THREE.Vector3();

  /** World point on the face at (s, side, h above edge water); false where the wall there stands far back or is missing. */
  const onWall = (s: number, side: -1 | 1, h: number, v: THREE.Vector3): boolean => {
    ctx.frame(0, s, 0, 0, f);
    const hw = f.halfWidth;
    ctx.frame(0, s, side * hw, 0, e);
    const u = canyon.wallU(s, side, e.y + h);
    if (Number.isNaN(u) || u < hw - 0.6 || u > hw + 9) return false;
    const uu = side * (u - LIFT);
    v.set(f.cx + f.rx * uu, e.y + h, f.cz + f.rz * uu);
    return true;
  };

  /** Drape a grid over the wall: ds / h give each vertex, rgba its premultiplied colour. Dropped whole if any miss. */
  const drape = (rows: number, cols: number, side: -1 | 1, at: (r: number, c: number) => readonly [number, number, Rgba]): boolean => {
    const p = new Float32Array(rows * cols * 3);
    const col = new Float32Array(rows * cols * 4);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const [s, h, rgba] = at(r, c);
        if (!onWall(s, side, h, out)) return false;
        const i = r * cols + c;
        p[i * 3] = out.x; p[i * 3 + 1] = out.y; p[i * 3 + 2] = out.z;
        col.set(rgba, i * 4);
      }
    }
    paint.grid(rows, cols, p, col);
    return true;
  };

  const run = (rgb: readonly [number, number, number], a: number): Rgba => [rgb[0] * a, rgb[1] * a, rgb[2] * a, a];

  for (const side of [-1, 1] as const) {
    // damp band: dark wet concrete with a ragged upper edge above the capping beam
    const step = 6 / Math.min(1, dens + 0.25);
    let hiPrev = 1.4;
    for (let s = opt.s0; s < opt.s1 - 1 && !sparse; s += step) {
      const hiNext = 0.5 + rnd() * rnd() * 3.4;
      const s1 = Math.min(opt.s1, s + step);
      const a = hiPrev;
      hiPrev = hiNext;
      if (opt.skip?.(s, side)) continue;
      drape(2, 2, side, (r, c) => {
        const hi = c === 0 ? a : hiNext;
        return [c === 0 ? s : s1, r === 0 ? 2.45 : 3.4 + hi, run([0.003, 0.006, 0.008], r === 0 ? 0.76 : 0)];
      });
    }
    // rust weeping from anchors and joints; now and then a pale lime run
    const gap = (opt.streakStep / dens) * (sparse ? 2.5 : 1);
    for (let s = opt.s0 + rnd() * gap; s < opt.s1 - 3; s += gap * (0.5 + rnd())) {
      if (opt.skip?.(s, side)) continue;
      const top = 7 + rnd() * rnd() * 17;
      const bottom = Math.max(2.5, top - 4 - rnd() * 11);
      const w = 0.35 + rnd() * rnd() * 2.6;
      const lime = rnd() < 0.16;
      const rgb: readonly [number, number, number] = lime ? [0.13, 0.165, 0.175] : rnd() < 0.5 ? [0.17, 0.056, 0.011] : [0.095, 0.03, 0.007];
      const alpha = lime ? 0.4 : 0.68 + rnd() * 0.26;
      const lean = (rnd() - 0.5) * 0.6;
      const ok = drape(3, 3, side, (r, c) => {
        const t = r / 2; // 0 top .. 1 foot
        const half = (w / 2) * (1 - 0.55 * t);
        return [s + lean * t + (c - 1) * half, top + (bottom - top) * t, run(rgb, c === 1 ? alpha * (r === 2 ? 0 : 1 - 0.4 * t) : 0)];
      });
      if (ok) stats.streaks++;
    }
  }

  // the concrete was poured in lifts: two long dark joints with a pale lip, which give the tall faces a scale
  for (const side of [-1, 1] as const) {
    for (const lift of sparse ? [] : [10.8, 16.9]) {
      const step = 9 / Math.min(1, dens + 0.25);
      for (let s = opt.s0; s < opt.s1 - 2; s += step) {
        if (opt.skip?.(s, side)) continue;
        const s1 = Math.min(opt.s1, s + step);
        // pale lip on top fading down into the shadow of the joint
        drape(2, 2, side, (r, c) => [
          c === 0 ? s : s1, lift + (r === 0 ? -0.22 : 0.2),
          r === 0 ? run([0.002, 0.004, 0.006], 0.8) : [0.028, 0.038, 0.046, 0.14],
        ]);
      }
    }
  }

  // painted flood-level gauges: a white post of metre ticks with an amber danger tick every fifth
  for (let s = opt.s0 + 62, i = 0; s < opt.s1 - 30 && !sparse; s += 168 / Math.min(1, dens + 0.25), i++) {
    const side: -1 | 1 = i % 2 === 0 ? 1 : -1;
    if (opt.skip?.(s, side)) continue;
    for (let m = 0; m <= 12; m++) {
      const major = m % 5 === 0;
      const len = major ? 2.9 : 1.5;
      const rgb: readonly [number, number, number] = major ? [0.42, 0.17, 0.02] : [0.2, 0.25, 0.27];
      drape(2, 2, side, (r, c) => [s + (c === 0 ? 0 : len), 3.5 + m * 1.05 + (r === 0 ? 0 : major ? 0.42 : 0.24), run(rgb, 0.85)]);
    }
    drape(5, 2, side, (r, c) => [s - 0.45 + c * 0.3, 3.4 + r * 3.2, run([0.2, 0.25, 0.27], 0.8)]);
  }

  // sodium work lamps, alternating banks, each with its pool down the wet wall
  const wf = new LFrame();
  const smp = newWallSample();
  let k = 0;
  const lampGap = opt.lampStep / Math.min(1, dens + 0.2);
  for (let s = opt.s0 + 12; s < opt.s1 - 8; s += lampGap, k++) {
    const side: -1 | 1 = k % 2 === 0 ? -1 : 1;
    if (opt.skip?.(s, side)) continue;
    ctx.frame(0, s, 0, 0, f);
    const hw = f.halfWidth;
    ctx.frame(0, s, side * hw, 0, e);
    const wy = e.y;
    if (!canyon.wallFrame(s, side, wy + LAMP_H, wf, smp) || smp.u > smp.hw + 6) continue;
    const g = opt.sink.surface('paintedSteel', smp.x, smp.z);
    g.box(wf.m(0, 0.34, 0.22, 1.25, 0.16, 0.62));
    g.box(wf.m(0, 0.05, 0.06, 0.55, 0.62, 0.22));
    opt.sink.emissive(opt.lamp[0], opt.lamp[1], smp.x, smp.z).box(wf.m(0, 0.17, 0.3, 0.95, 0.17, 0.3));
    stats.lamps++;
    stats.placed.push(s, side, LAMP_H, 0.55);
    const hs = [LAMP_H + 0.75, LAMP_H - 0.35, 5.5, 3.9, 2.62];
    const hot = [0.12, 1.0, 0.7, 0.42, 0.2];
    const wide = [0.7, 1.1, 3.0, 4.6, 6.0];
    drape(5, 5, side, (r, c) => {
      const x = (c - 2) / 2;
      const fall = (1 - x * x) * (c === 0 || c === 4 ? 0 : 1);
      const v = hot[r]! * fall;
      return [s + x * wide[r]!, hs[r]!, [SODIUM[0] * v, SODIUM[1] * v, SODIUM[2] * v, 0]];
    });
  }
  stats.triangles = paint.triangles - before;
  return stats;
}
