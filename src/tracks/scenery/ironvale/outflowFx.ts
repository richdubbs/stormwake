/**
 * Animated and shader-driven parts of the outflow sector, gathered into a handful of draw calls:
 *  - RotorSet   spinning turbine rotors (lofted aerofoil blades, shaded hub): two InstancedMeshes (body + emissive edges)
 *  - PaneSet    turbine-hall port windows: ONE merged quad mesh with a procedural spinning-rotor shader
 *  - ArcSet     blue transformer discharge lines: ONE additive strip mesh with a flickering shader
 *  - BuoySet    drifting hazard-lane buoys: two InstancedMeshes (bobbing hulls and blinking lamps)
 *  - SheetSet   outfall water sheets (fx.waterfall geometry) merged per material into one mesh
 *  - BeaconMaterial / pulsing emissive helpers
 * Everything allocates at build time only; `update` recomposes matrices with scratch objects.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, atan, float, floor, hash, length, mix, mx_noise_float, saturate, sin, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import type { WaterfallOptions } from '../kit/fx';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { smoothstepRev } from '../kit/fxImpl';
import type { BuildContext } from '../kit/types';
import { Owner, timeNode } from '../dynamic/gameplayKit';
import { RibbonBatch } from '../dynamic/propGeo';
import { HALF_PI, TAU, ringBand } from './outflowKit';

// ───────────────────────────── rotors ─────────────────────────────

/**
 * Unit rotor (radius 1, axis +Z): a shaded lathe hub with a nose cone and `blades` lofted aerofoil blades (cambered, tapering,
 * twisted root to tip). `glow` carries the emissive parts (leading-edge strips, hub ring) for a second instanced mesh.
 */
function buildRotorGeometry(blades: number, detail: number): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const g = new GeoBuilder();
  const gl = new GeoBuilder();
  const hubSeg = Math.max(8, Math.round(14 * detail));
  g.lathe(xf(0, 0, -0.2, 1, 1, 1, 0, HALF_PI), [0.001, 0, 0.15, 0, 0.215, 0.06, 0.215, 0.3, 0.15, 0.4, 0.05, 0.54, 0.001, 0.6], hubSeg);
  gl.torus(xf(0, 0, 0.1, 1, 1, 1, 0, HALF_PI), 0.222, 0.014, 16, 4);
  // aerofoil section (chord u in -0.5..0.5, thickness v) and the radial stations
  const sec: Array<[number, number]> = [[0.5, 0], [0.3, 0.9], [0, 1], [-0.3, 0.7], [-0.5, 0], [-0.3, -0.5], [0, -0.7], [0.3, -0.4]];
  const stations = 6;
  const cols = sec.length + 1;
  const pts = new Float32Array(stations * cols * 3);
  const edge = new Float32Array(stations * 2 * 3);
  const centre: Array<[number, number, number]> = [];
  const point = (k: number, u: number, v: number, a: number): [number, number, number] => {
    const t = k / (stations - 1);
    const r = 0.18 + 0.8 * t;
    const c = 0.2 - 0.12 * t;
    const th = (0.04 - 0.02 * t) / 1;
    const tw = 0.8 - 0.55 * t;
    const y = u * c * Math.cos(tw) - v * th * Math.sin(tw);
    const z = u * c * Math.sin(tw) + v * th * Math.cos(tw);
    return [r * Math.cos(a) - y * Math.sin(a), r * Math.sin(a) + y * Math.cos(a), z];
  };
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * TAU;
    for (let k = 0; k < stations; k++) {
      let cx = 0; let cy = 0; let cz = 0;
      for (let j = 0; j < cols; j++) {
        const q = sec[j % sec.length]!;
        const p = point(k, q[0], q[1], a);
        const o = (k * cols + j) * 3;
        pts[o] = p[0]; pts[o + 1] = p[1]; pts[o + 2] = p[2];
        if (j < sec.length) { cx += p[0]; cy += p[1]; cz += p[2]; }
      }
      centre[k] = [cx / sec.length, cy / sec.length, cz / sec.length];
      const le0 = point(k, 0.5, 0, a);
      const le1 = point(k, 0.42, 0.9, a);
      edge.set(le0, (k * 2) * 3);
      edge.set(le1, (k * 2 + 1) * 3);
    }
    // outward = from the section centre toward the surface: decide the winding from one quad
    const kk = 2; const jj = 2;
    const P = (r: number, c: number, d: number): number => pts[(r * cols + c) * 3 + d]!;
    const cdx = P(kk, jj + 1, 0) - P(kk, jj, 0); const cdy = P(kk, jj + 1, 1) - P(kk, jj, 1); const cdz = P(kk, jj + 1, 2) - P(kk, jj, 2);
    const rdx = P(kk + 1, jj, 0) - P(kk, jj, 0); const rdy = P(kk + 1, jj, 1) - P(kk, jj, 1); const rdz = P(kk + 1, jj, 2) - P(kk, jj, 2);
    const nx = cdy * rdz - cdz * rdy; const ny = cdz * rdx - cdx * rdz; const nz = cdx * rdy - cdy * rdx;
    const ox = P(kk, jj, 0) - centre[kk]![0]; const oy = P(kk, jj, 1) - centre[kk]![1]; const oz = P(kk, jj, 2) - centre[kk]![2];
    g.grid(stations, cols, pts, { flip: nx * ox + ny * oy + nz * oz < 0, closeCols: true });
    // emissive leading-edge strip (both windings so it reads from either side)
    gl.grid(stations, 2, edge, { flip: false });
    gl.grid(stations, 2, edge, { flip: true });
  }
  return { body: g.build(false), glow: gl.build(false) };
}

export interface RotorDef { m: THREE.Matrix4; radius: number; speed: number; phase: number }

export class RotorSet {
  private readonly defs: RotorDef[] = [];
  private mesh: THREE.InstancedMesh | null = null;
  private glow: THREE.InstancedMesh | null = null;
  private readonly mat = new THREE.Matrix4();
  private readonly rot = new THREE.Matrix4();

  /** `base` is the world matrix of the rotor frame (axis = local +Z). */
  add(base: THREE.Matrix4, radius: number, speed: number, phase = 0): void {
    this.defs.push({ m: base.clone(), radius, speed, phase });
  }

  get count(): number { return this.defs.length; }

  build(ctx: BuildContext, owner: Owner): void {
    if (this.defs.length === 0) return;
    const blades = ctx.q.quality === 'low' ? 5 : ctx.q.quality === 'medium' ? 6 : 7;
    const geo = buildRotorGeometry(blades, ctx.q.detail);
    owner.geo(geo.body);
    owner.geo(geo.glow);
    const make = (g: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(g, mat, this.defs.length);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.userData['nonSolid'] = true;
      owner.obj(mesh, ctx.root);
      return mesh;
    };
    this.mesh = make(geo.body, ctx.materials.surface('paintedSteel'), 'outflow:rotors');
    this.glow = make(geo.glow, ctx.materials.emissive('#00F0FF', 3.4), 'outflow:rotorGlow');
    this.update(0);
  }

  update(time: number): void {
    const mesh = this.mesh;
    const glow = this.glow;
    if (!mesh || !glow) return;
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i]!;
      xf(0, 0, 0, d.radius, d.radius, d.radius, 0, 0, d.phase + d.speed * time, this.rot);
      this.mat.multiplyMatrices(d.m, this.rot);
      mesh.setMatrixAt(i, this.mat);
      glow.setMatrixAt(i, this.mat);
    }
    mesh.instanceMatrix.needsUpdate = true;
    glow.instanceMatrix.needsUpdate = true;
  }
}

// ───────────────────────────── turbine window panes ─────────────────────────────

export const PANE_ASPECT = 1.45;

function createPaneMaterial(time: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'outflow:turbinePane';
  const t = timeNode(time);
  const ph = attribute('aPh', 'float');
  const q = uv().sub(0.5).mul(vec2(2 * PANE_ASPECT, 2));
  const r = length(q);
  const a = atan(q.y, q.x);
  const spin = t.mul(mix(float(0.9), float(2.3), ph)).add(ph.mul(6.2831));
  const fan = sin(a.add(spin).mul(5.0));
  const blade = smoothstep(0.05, 0.6, fan).mul(smoothstep(0.17, 0.3, r)).mul(smoothstepRev(0.95, 0.78, r));
  const hub = smoothstepRev(0.2, 0.11, r);
  const ring = smoothstep(0.84, 0.9, r).mul(smoothstepRev(0.97, 0.92, r));
  const glow = smoothstepRev(1.35, 0.0, r);
  const bg = mix(vec3(0.0, 0.025, 0.05), vec3(0.0, 0.34, 0.46), glow.mul(0.75));
  const scan = sin(uv().y.mul(70.0).sub(t.mul(3.0))).mul(0.06).add(0.94);
  m.colorNode = bg.add(vec3(0.0, 0.85, 1.0).mul(blade.mul(0.8).add(hub).add(ring.mul(1.1)))).mul(scan).mul(1.25);
  return m;
}

export class PaneSet {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly ph: number[] = [];
  private readonly idx: number[] = [];
  private readonly v = new THREE.Vector3();
  get count(): number { return this.idx.length / 6; }

  /** A w x (w / PANE_ASPECT) quad in the XY plane of `base`, facing +Z. */
  add(base: THREE.Matrix4, w: number, phase: number): void {
    const h = w / PANE_ASPECT;
    const k = this.pos.length / 3;
    for (const [sx, sy, u, vv] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]] as const) {
      this.v.set((sx * w) / 2, (sy * h) / 2, 0).applyMatrix4(base);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.uvs.push(u, vv);
      this.ph.push(phase);
    }
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  build(ctx: BuildContext, owner: Owner): void {
    if (this.idx.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aPh', new THREE.Float32BufferAttribute(this.ph, 1));
    g.setIndex(this.idx.length > 60000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    owner.geo(g);
    const mesh = new THREE.Mesh(g, owner.mat(createPaneMaterial(ctx.fx.time)));
    mesh.name = 'outflow:panes';
    mesh.castShadow = false;
    owner.obj(mesh, ctx.root);
  }
}

// ───────────────────────────── discharge arcs ─────────────────────────────

/** Flickering electric arcs: strips whose uv.x integer part is the arc id (so each arc flashes on its own clock). */
export class ArcSet {
  private readonly batch = new RibbonBatch();
  private n = 0;
  get count(): number { return this.n; }

  /** Jagged strand between two world points; `jag` is the lateral jitter in metres. */
  add(a: THREE.Vector3, b: THREE.Vector3, jag: number, rnd: () => number, segs = 7): void {
    const pts = new Float32Array((segs + 1) * 3);
    const sides = new Float32Array((segs + 1) * 3);
    const d = b.clone().sub(a);
    const len = d.length();
    const dir = d.clone().divideScalar(len || 1);
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const amp = jag * Math.sin(t * Math.PI) * (i === 0 || i === segs ? 0 : 1);
      const j1 = (rnd() - 0.5) * 2 * amp;
      const j2 = (rnd() - 0.5) * 2 * amp;
      pts[i * 3] = a.x + d.x * t + side.x * j1 + up.x * j2;
      pts[i * 3 + 1] = a.y + d.y * t + side.y * j1 + up.y * j2;
      pts[i * 3 + 2] = a.z + d.z * t + side.z * j1 + up.z * j2;
      sides[i * 3] = up.x * 0.09; sides[i * 3 + 1] = up.y * 0.09; sides[i * 3 + 2] = up.z * 0.09;
    }
    // uv.x = arc id + fraction (< 1)
    this.batch.add(pts, sides, 0.9 / Math.max(1, len), this.n);
    this.n++;
  }

  build(ctx: BuildContext, owner: Owner): void {
    const g = this.batch.build();
    if (!g) return;
    owner.geo(g);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    m.name = 'outflow:arcs';
    m.fog = false;
    const t = timeNode(ctx.fx.time);
    const id = floor(uv().x);
    const slot = floor(t.mul(16.0));
    const on = step(0.62, hash(id.mul(7.31).add(slot.mul(1.713)))).mul(step(0.3, hash(slot.mul(3.1).add(id))));
    const core = float(1).sub(uv().y.mul(2).sub(1).abs());
    m.colorNode = mix(vec3(0.3, 0.55, 1.0), vec3(0.9, 0.97, 1.0), core.mul(core)).mul(3.0);
    m.opacityNode = saturate(on.mul(core.mul(1.4)));
    owner.mat(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.name = 'outflow:arcs';
    mesh.renderOrder = 4;
    mesh.userData['nonSolid'] = true;
    owner.obj(mesh, ctx.root);
  }
}

// ───────────────────────────── drifting buoys ─────────────────────────────

export interface BuoyDef { x: number; y: number; z: number; phase: number; scale: number; yaw: number }

function buildBuoyBody(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.lathe(xf(0, 0, 0), [0.001, -0.5, 0.4, -0.5, 0.44, 0.1, 0.22, 0.95, 0.001, 1.0], 6);
  g.cylAt(0, 0.95, 0, 0.09, 0.09, 0.5, 4, 'both');
  return g.build(false);
}

function buildBuoyLamp(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.sphereAt(0, 1.62, 0, 0.17, 0.17, 0.17, 6, 3);
  return g.build(false);
}

export class BuoySet {
  private readonly defs: BuoyDef[] = [];
  private body: THREE.InstancedMesh | null = null;
  private lamp: THREE.InstancedMesh | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Matrix4();

  get count(): number { return this.defs.length; }
  add(d: BuoyDef): void { this.defs.push(d); }

  build(ctx: BuildContext, owner: Owner): void {
    const n = this.defs.length;
    if (n === 0) return;
    const body = new THREE.InstancedMesh(owner.geo(buildBuoyBody()), ctx.materials.surface('hazard'), n);
    body.name = 'outflow:buoys';
    body.frustumCulled = false;
    body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    body.castShadow = false;
    owner.obj(body, ctx.root);
    const lamp = new THREE.InstancedMesh(owner.geo(buildBuoyLamp()), ctx.materials.emissive('#ff9b26', 6), n);
    lamp.name = 'outflow:buoyLamps';
    lamp.frustumCulled = false;
    lamp.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    lamp.castShadow = false;
    owner.obj(lamp, ctx.root);
    this.body = body;
    this.lamp = lamp;
    this.update(0);
  }

  update(time: number): void {
    const body = this.body;
    const lamp = this.lamp;
    if (!body || !lamp) return;
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i]!;
      const bob = Math.sin(time * 1.55 + d.phase) * 0.2 + Math.sin(time * 2.9 + d.phase * 1.7) * 0.07;
      const rollA = Math.sin(time * 1.2 + d.phase * 2.1) * 0.09;
      const pitchA = Math.sin(time * 0.95 + d.phase * 1.3) * 0.07;
      xf(d.x, d.y + bob, d.z, d.scale, d.scale, d.scale, d.yaw, pitchA, rollA, this.m);
      body.setMatrixAt(i, this.m);
      // blink: the lamp shrinks to nothing between flashes (3 s cycle, one short flash)
      const f = (time * 0.62 + d.phase / TAU) % 1;
      const on = f < 0.18 ? 1 : 0;
      this.s.copy(this.m);
      if (on === 0) this.s.scale(_zero);
      lamp.setMatrixAt(i, this.s);
    }
    body.instanceMatrix.needsUpdate = true;
    lamp.instanceMatrix.needsUpdate = true;
  }
}

const _zero = new THREE.Vector3(0, 0, 0);

// ───────────────────────────── merged water sheets ─────────────────────────────

/** fx.waterfall sheets baked into one mesh per material (flow, foam, tint, opacity). */
export class SheetSet {
  private readonly groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  constructor(private readonly ctx: BuildContext) {}

  add(o: WaterfallOptions, m: THREE.Matrix4): void {
    const proto = this.ctx.fx.waterfall(o);
    const key = `${o.flow ?? 1}|${o.foam ?? 0.55}|${o.tint ?? ''}|${o.opacity ?? 0.85}`;
    let grp = this.groups.get(key);
    if (!grp) { grp = { mat: proto.material as THREE.Material, geos: [] }; this.groups.set(key, grp); }
    const geo = proto.geometry.clone();
    geo.applyMatrix4(m);
    grp.geos.push(geo);
  }

  get count(): number {
    let n = 0;
    for (const g of this.groups.values()) n += g.geos.length;
    return n;
  }

  build(owner: Owner): void {
    for (const grp of this.groups.values()) {
      const merged = mergeGeometries(grp.geos, false);
      for (const g of grp.geos) g.dispose();
      grp.geos.length = 0;
      if (!merged) continue;
      merged.computeBoundingSphere();
      owner.geo(merged);
      const mesh = new THREE.Mesh(merged, grp.mat);
      mesh.name = 'outflow:sheets';
      mesh.renderOrder = 2;
      mesh.castShadow = false;
      mesh.userData['nonSolid'] = true;
      owner.obj(mesh, this.ctx.root);
    }
    this.groups.clear();
  }
}

// ───────────────────────────── foam and flow streaks ─────────────────────────────

/**
 * Thin ribbons lying on the water: `foam` (white broken-water rings around rocks and stream-aligned churn behind them, noise that
 * flows along the strip) and `streak` (additive cyan dashes racing along the lift's current). Each is ONE mesh.
 */
export class StripSet {
  readonly foam = new RibbonBatch();
  readonly streak = new RibbonBatch();

  /** Ring of broken water around (cx, cy, cz). */
  ring(cx: number, cy: number, cz: number, radius: number, width: number, seed: number, n = 16): void {
    const pts = new Float32Array((n + 1) * 3);
    const sides = new Float32Array((n + 1) * 3);
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      const r = radius * (1 + 0.12 * Math.sin(a * 3 + seed));
      pts[i * 3] = cx + Math.cos(a) * r; pts[i * 3 + 1] = cy; pts[i * 3 + 2] = cz + Math.sin(a) * r;
      sides[i * 3] = Math.cos(a) * width * 0.5; sides[i * 3 + 1] = 0; sides[i * 3 + 2] = Math.sin(a) * width * 0.5;
    }
    this.foam.add(pts, sides, 0.35, seed * 7);
  }

  /** Tapering ribbon from (x0, y0, z0) along unit direction (dx, dz), `len` long, wavering slightly sideways. */
  tail(x0: number, y: number, z0: number, dx: number, dz: number, len: number, width: number, seed: number, batch: 'foam' | 'streak', yAt?: (x: number, z: number) => number): void {
    const segs = Math.max(3, Math.round(len / 2.2));
    const pts = new Float32Array((segs + 1) * 3);
    const sides = new Float32Array((segs + 1) * 3);
    const px = -dz;
    const pz = dx;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const wob = Math.sin(t * 5 + seed) * width * 0.9 * t;
      const x = x0 + dx * len * t + px * wob;
      const zz = z0 + dz * len * t + pz * wob;
      pts[i * 3] = x; pts[i * 3 + 1] = yAt ? yAt(x, zz) : y; pts[i * 3 + 2] = zz;
      const w = width * (batch === 'foam' ? (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.2 + 0.1) * Math.PI * 0.85)) : Math.sin(Math.PI * t) * 0.9 + 0.1) * 0.5;
      sides[i * 3] = px * w; sides[i * 3 + 1] = 0; sides[i * 3 + 2] = pz * w;
    }
    (batch === 'foam' ? this.foam : this.streak).add(pts, sides, batch === 'foam' ? 0.2 : 0.25, seed * 3.7);
  }

  build(ctx: BuildContext, owner: Owner): void {
    const t = timeNode(ctx.fx.time);
    const gf = this.foam.build();
    if (gf) {
      owner.geo(gf);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
      m.name = 'outflow:foam';
      const u = uv().x;
      const v = uv().y;
      const n1 = mx_noise_float(vec3(u.mul(2.6).sub(t.mul(0.9)), v.mul(4.0), t.mul(0.25)));
      const n2 = mx_noise_float(vec3(u.mul(7.0).sub(t.mul(1.9)), v.mul(9.0), t.mul(0.5).add(3.0)));
      const f = n1.mul(0.6).add(n2.mul(0.4)).mul(0.5).add(0.5);
      const edge = smoothstep(0.0, 0.35, v).mul(smoothstep(0.6, 1.0, v).oneMinus());
      m.colorNode = vec3(0.95, 0.99, 1.0);
      m.opacityNode = smoothstep(0.34, 0.66, f).mul(edge).mul(0.92);
      owner.mat(m);
      const mesh = new THREE.Mesh(gf, m);
      mesh.name = 'outflow:foam';
      mesh.renderOrder = 3;
      mesh.castShadow = false;
      mesh.userData['nonSolid'] = true;
      owner.obj(mesh, ctx.root);
    }
    const gs = this.streak.build();
    if (gs) {
      owner.geo(gs);
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      m.name = 'outflow:streaks';
      m.fog = false;
      const u = uv().x;
      const v = uv().y;
      const dash = smoothstep(0.45, 0.92, sin(u.mul(TAU).sub(t.mul(3.2))).mul(0.5).add(0.5).mul(sin(u.mul(TAU * 0.37).sub(t.mul(1.1)).add(1.3)).mul(0.25).add(0.8)));
      const edge = float(1).sub(v.mul(2).sub(1).abs());
      m.colorNode = mix(vec3(0.25, 0.85, 1.0), vec3(0.85, 1.0, 1.0), dash).mul(1.7);
      m.opacityNode = saturate(dash.mul(edge).mul(0.85));
      owner.mat(m);
      const mesh = new THREE.Mesh(gs, m);
      mesh.name = 'outflow:streaks';
      mesh.renderOrder = 3;
      mesh.castShadow = false;
      mesh.userData['nonSolid'] = true;
      owner.obj(mesh, ctx.root);
    }
  }
}

// ───────────────────────────── pulsing emissive ─────────────────────────────

/** Emissive material whose brightness breathes (beacon globes, warning lamps). Owned (disposed) by the caller. */
export function createPulseMaterial(ctx: BuildContext, color: string, base: number, peak: number, speed: number, offset = 0): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'outflow:pulse';
  const t = timeNode(ctx.fx.time);
  const k = sin(t.mul(speed).add(offset)).mul(0.5).add(0.5);
  const kk = k.mul(k).mul(k);
  const c = new THREE.Color(color);
  m.colorNode = vec3(c.r, c.g, c.b).mul(mix(float(base), float(peak), kk));
  return m;
}

/** Re-exports used by the sector files. */
export { ringBand };
