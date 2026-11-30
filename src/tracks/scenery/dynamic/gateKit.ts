/**
 * Shared building blocks for gates and gantries (checkpoints.ts, startGantry.ts):
 *  - LocalFrame: gate-local (x = right, y = up, z = backward / local -Z = forward) -> world matrices for GeoBuilder
 *  - struts, elliptical arches and lattice arches
 *  - the holographic "veil / sunburst / frame" quad material with a per-gate pulse uniform
 *  - strobe hoops (emissive tubes that blaze on 'finish' / 'lap')
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  abs, atan, attribute, clamp, cos, exp, float, fract, min, mix, positionGeometry, positionView, pow, sin, smoothstep,
  sqrt, step, uniform, uv, vec3,
} from 'three/tsl';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { smoothstepRev } from '../kit/fxImpl';
import { timeNode } from './gameplayKit';

export type V3 = readonly [number, number, number];

export class LocalFrame {
  readonly base = new THREE.Matrix4();
  private readonly tmp = new THREE.Matrix4();
  private readonly out = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly right = new THREE.Vector3(1, 0, 0);

  constructor(readonly x: number, readonly y: number, readonly z: number, readonly yaw: number) {
    this.base.makeRotationY(yaw);
    this.base.setPosition(x, y, z);
  }

  /** Matrix for GeoBuilder primitives: local translate/scale/yaw/pitch/roll, then the frame. Valid until the next call. */
  xf(lx: number, ly: number, lz: number, sx = 1, sy = sx, sz = sx, ryaw = 0, rpitch = 0, rroll = 0): THREE.Matrix4 {
    xf(lx, ly, lz, sx, sy, sz, ryaw, rpitch, rroll, this.tmp);
    return this.out.multiplyMatrices(this.base, this.tmp);
  }

  /** World position of a local point. */
  world(lx: number, ly: number, lz: number, out: THREE.Vector3 = this.v): THREE.Vector3 {
    return out.set(lx, ly, lz).applyMatrix4(this.base);
  }

  /** Box of size (w, w2, length) stretched between two local points (box long axis = a->b). */
  strut(g: GeoBuilder, a: V3, b: V3, w: number, w2 = w): void {
    const d = this.d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    if (len < 1e-4) return;
    d.divideScalar(len);
    this.q.setFromUnitVectors(this.right, d);
    this.v.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    this.tmp.compose(this.v, this.q, this.s.set(len, w, w2));
    g.box(this.out.multiplyMatrices(this.base, this.tmp));
  }
}

/** Point on a (super)ellipse arch centred (0, cy): angle 0 = +X side, PI = -X side. */
export function archPoint(rx: number, ry: number, cy: number, theta: number, out: [number, number] = [0, 0]): [number, number] {
  out[0] = Math.cos(theta) * rx;
  out[1] = cy + Math.sin(theta) * ry;
  return out;
}

/** Chunky arch (a ring of struts) between two ellipses: used for solid arches and carved lintels. */
export function solidArch(
  g: GeoBuilder, lf: LocalFrame, rx: number, ry: number, cy: number, thickness: number, depth: number, n: number,
): void {
  const a: [number, number] = [0, 0];
  const b: [number, number] = [0, 0];
  for (let i = 0; i < n; i++) {
    archPoint(rx, ry, cy, (i / n) * Math.PI, a);
    archPoint(rx, ry, cy, ((i + 1) / n) * Math.PI, b);
    lf.strut(g, [a[0], a[1], 0], [b[0], b[1], 0], thickness, depth);
  }
}

/** Lattice (truss) arch: two chords `depth` apart with zig-zag bracing. */
export function latticeArch(
  g: GeoBuilder, lf: LocalFrame, rx: number, ry: number, cy: number, depth: number, n: number, member: number, z = 0,
): void {
  const o: [number, number] = [0, 0];
  const i0: [number, number] = [0, 0];
  const o1: [number, number] = [0, 0];
  const i1: [number, number] = [0, 0];
  for (let k = 0; k < n; k++) {
    const t0 = (k / n) * Math.PI;
    const t1 = ((k + 1) / n) * Math.PI;
    archPoint(rx + depth / 2, ry + depth / 2, cy, t0, o);
    archPoint(rx - depth / 2, ry - depth / 2, cy, t0, i0);
    archPoint(rx + depth / 2, ry + depth / 2, cy, t1, o1);
    archPoint(rx - depth / 2, ry - depth / 2, cy, t1, i1);
    lf.strut(g, [o[0], o[1], z], [o1[0], o1[1], z], member * 1.3);
    lf.strut(g, [i0[0], i0[1], z], [i1[0], i1[1], z], member * 1.3);
    lf.strut(g, [o[0], o[1], z], [i0[0], i0[1], z], member * 0.8);
    if (k % 2 === 0) lf.strut(g, [i0[0], i0[1], z], [o1[0], o1[1], z], member * 0.8);
    else lf.strut(g, [o[0], o[1], z], [i1[0], i1[1], z], member * 0.8);
  }
}

/** Plain horizontal truss girder along local X from -half to +half (triangular section). */
export function trussGirder(
  g: GeoBuilder, lf: LocalFrame, half: number, y: number, depth: number, bay: number, chord: number, z = 0,
): void {
  const n = Math.max(2, Math.round((half * 2) / bay));
  const dz = depth * 0.55;
  lf.strut(g, [-half, y + depth, z - dz], [half, y + depth, z - dz], chord);
  lf.strut(g, [-half, y + depth, z + dz], [half, y + depth, z + dz], chord);
  lf.strut(g, [-half, y, z], [half, y, z], chord);
  for (let i = 0; i <= n; i++) {
    const x = -half + (i / n) * half * 2;
    const x1 = -half + (Math.min(n, i + 1) / n) * half * 2;
    lf.strut(g, [x, y + depth, z - dz], [x, y + depth, z + dz], chord * 0.55);
    if (i < n) {
      lf.strut(g, [x, y, z], [x1, y + depth, z - dz], chord * 0.5);
      lf.strut(g, [x, y, z], [x1, y + depth, z + dz], chord * 0.5);
    }
  }
}

// ───────────────────────────── holographic gate material ─────────────────────────────

export type HoloKind = 'veil' | 'sunburst' | 'frame';

export interface HoloOptions {
  kind: HoloKind;
  /** Half width of the veil/frame (m) and its height; for 'sunburst' radius = rx. */
  rx: number;
  ry: number;
  color: string;
  /** Superellipse exponent for 'veil' (2 = ellipse, 4 = rounded rectangle). */
  exponent?: number;
  rays?: boolean;
  /** Second colour (frame hazard stripes). */
  color2?: string;
  gain?: number;
}

export interface HoloMaterial {
  material: THREE.MeshBasicNodeMaterial;
  /** 0..1 pulse blend toward green-white (set from JS). */
  pulse: { value: number };
}

export function createHoloMaterial(time: { value: number }, o: HoloOptions): HoloMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = `gate:holo:${o.kind}`;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const t = timeNode(time);
  const uPulse = uniform(0);
  const x = positionGeometry.x;
  const y = positionGeometry.y;
  const c1 = new THREE.Color(o.color);
  const c2 = new THREE.Color(o.color2 ?? o.color);
  const base = vec3(c1.r, c1.g, c1.b);
  const alt = vec3(c2.r, c2.g, c2.b);
  const gain = o.gain ?? 1.6;
  let col: THREE.Node<'vec3'>;
  let alpha: THREE.Node<'float'>;

  if (o.kind === 'veil') {
    const n = o.exponent ?? 2;
    const ex = abs(x).div(o.rx);
    const ey = y.div(o.ry);
    const e = pow(pow(ex, float(n)).add(pow(ey, float(n))), 1 / n);
    const inside = step(e, float(1));
    const rimW = 0.1;
    const rim = smoothstep(1 - rimW, 1 - rimW * 0.25, e).mul(smoothstepRev(1.0, 1.0 - rimW * 0.15, e));
    const scan = sin(y.mul(2.4).sub(t.mul(2.2))).mul(0.5).add(0.5);
    const fine = sin(y.mul(11.0)).mul(0.5).add(0.5);
    const sweepPos = fract(t.mul(0.2));
    const sweep = exp(pow(ey.sub(sweepPos).mul(5.5), float(2)).negate());
    let fill = float(0.018).add(scan.mul(0.02)).add(fine.mul(0.008)).add(sweep.mul(0.07));
    if (o.rays) {
      const rays = pow(sin(x.mul(0.9).add(t.mul(0.7))).mul(0.5).add(0.5), float(3));
      fill = fill.add(rays.mul(0.07).mul(smoothstep(0.0, 0.7, ey.oneMinus())));
    }
    const baseFade = smoothstep(0.0, 1.2, y);
    alpha = inside.mul(fill.add(rim.mul(0.85))).mul(baseFade);
    col = mix(base, alt, sweep.mul(0.5)).mul(rim.mul(2.4).add(1.0).add(sweep.mul(1.2)));
  } else if (o.kind === 'sunburst') {
    const r = sqrt(x.mul(x).add(y.mul(y))).div(o.rx);
    const ang = atan(y, x);
    const ring = smoothstep(0.5, 0.56, r).mul(smoothstepRev(0.7, 0.62, r));
    const rays = pow(cos(ang.mul(18).add(t.mul(0.55))).mul(0.5).add(0.5), float(4))
      .mul(smoothstep(0.66, 0.78, r)).mul(smoothstepRev(1.0, 0.78, r));
    const rays2 = pow(cos(ang.mul(9).sub(t.mul(0.35))).mul(0.5).add(0.5), float(6))
      .mul(smoothstep(0.7, 0.85, r)).mul(smoothstepRev(1.0, 0.85, r));
    const disc = smoothstepRev(0.52, 0.0, r);
    alpha = clamp(ring.mul(0.95).add(rays.mul(0.55)).add(rays2.mul(0.45)).add(disc.mul(0.3)), 0, 1);
    col = mix(base, vec3(1.0, 0.97, 0.85), ring.mul(0.5).add(disc.mul(0.6))).mul(rays.mul(0.8).add(1.0));
  } else {
    // 'frame': glowing rectangle outline, hazard-striped header, chevrons rising along the sides
    const dx = float(o.rx).sub(abs(x));
    const dy = float(o.ry / 2).sub(abs(y));
    const inner = min(dx, dy);
    const bw = 0.55;
    const border = smoothstepRev(bw * 1.4, bw * 0.7, inner).mul(step(0, inner));
    const header = step(float(o.ry / 2 - 2.2), y).mul(step(y, float(o.ry / 2 - bw * 1.6)));
    const hz = step(0.5, fract(x.add(y).mul(0.22).sub(t.mul(0.4))));
    const chevPhase = fract(abs(x).mul(0.3).add(y.mul(0.55)).sub(t.mul(0.9)));
    const chev = step(0.6, chevPhase).mul(step(0, inner)).mul(smoothstep(0.0, 3.0, inner)).mul(0.28);
    const scan = sin(y.mul(3.0).sub(t.mul(2.0))).mul(0.5).add(0.5);
    alpha = clamp(border.mul(0.95).add(header.mul(0.55)).add(chev).add(step(0, inner).mul(scan.mul(0.02).add(0.03))), 0, 1);
    col = mix(base, alt, header.mul(hz).max(chev.mul(0.4)));
  }

  const flash = vec3(0.7, 1.25, 0.9);
  m.colorNode = mix(col, flash, uPulse).mul(gain).mul(uPulse.mul(2.2).add(1));
  // additive veils fade out close to the camera so driving through a gate never washes the screen
  m.opacityNode = clamp(alpha.add(uPulse.mul(alpha.mul(0.8))), 0, 1).mul(smoothstep(2.5, 8.0, positionView.length()));
  return { material: m, pulse: uPulse };
}

export function holoQuad(kind: HoloKind, rx: number, ry: number): THREE.PlaneGeometry {
  if (kind === 'veil') {
    const g = new THREE.PlaneGeometry(rx * 2, ry, 1, 1);
    g.translate(0, ry / 2, 0);
    return g;
  }
  if (kind === 'sunburst') return new THREE.PlaneGeometry(rx * 2, rx * 2, 1, 1);
  return new THREE.PlaneGeometry(rx * 2, ry, 1, 1);
}

// ───────────────────────────── strobe hoops ─────────────────────────────

export interface StrobeHoops {
  mesh: THREE.Mesh;
  strobe: { value: number };
  geometry: THREE.BufferGeometry;
  material: THREE.MeshBasicNodeMaterial;
}

/**
 * Elliptical hoops standing across the track: each is a half-ellipse tube centred at its (x, y, z) base with a
 * yaw. Idle: steady dim glow in two alternating colours; `strobe.value` (0..1, set from JS) makes them blaze
 * with a chase from the farthest hoop toward the nearest.
 */
export function createStrobeHoops(
  time: { value: number },
  hoops: ReadonlyArray<{ x: number; y: number; z: number; yaw: number; rx: number; ry: number }>,
  colorA: string, colorB: string, tube: number, segments: number,
): StrobeHoops {
  const parts: THREE.BufferGeometry[] = [];
  const m4 = new THREE.Matrix4();
  hoops.forEach((h, idx) => {
    const pts: THREE.Vector3[] = [];
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI;
      pts.push(new THREE.Vector3(Math.cos(a) * h.rx, Math.sin(a) * h.ry, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false);
    const geo = new THREE.TubeGeometry(curve, 48, tube, Math.max(5, segments), false);
    const hoopAttr = new Float32Array(geo.getAttribute('position').count).fill(idx);
    geo.setAttribute('aHoop', new THREE.BufferAttribute(hoopAttr, 1));
    m4.makeRotationY(h.yaw);
    m4.setPosition(h.x, h.y, h.z);
    geo.applyMatrix4(m4);
    geo.deleteAttribute('normal');
    parts.push(geo);
  });
  const geometry = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();

  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gate:strobeHoops';
  const strobe = uniform(0);
  const t = timeNode(time);
  const hoop = attribute('aHoop', 'float');
  const along = uv().x;
  const alt = step(0.5, fract(along.mul(18)));
  const ca = new THREE.Color(colorA);
  const cb = new THREE.Color(colorB);
  const col = mix(vec3(ca.r, ca.g, ca.b), vec3(cb.r, cb.g, cb.b), alt);
  const chase = sin(t.mul(30).sub(hoop.mul(1.9))).mul(0.5).add(0.5);
  const blaze = strobe.mul(chase.mul(5.0).add(2.0));
  m.colorNode = col.mul(blaze.add(0.9));
  const mesh = new THREE.Mesh(geometry, m);
  mesh.userData.strobe = strobe;
  mesh.name = 'gate:strobeHoops';
  mesh.frustumCulled = true;
  return { mesh, strobe, geometry, material: m };
}
