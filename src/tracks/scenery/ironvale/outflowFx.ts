/**
 * Animated and shader-driven parts of the outflow sector, gathered into a handful of draw calls:
 *  - RotorSet   spinning turbine rotors: ONE InstancedMesh, a few matrices recomposed per frame
 *  - PaneSet    turbine-hall port windows: ONE merged quad mesh with a procedural spinning-rotor shader
 *  - ArcSet     blue transformer discharge lines: ONE additive strip mesh with a flickering shader
 *  - BuoySet    drifting hazard-lane buoys: two InstancedMeshes (bobbing hulls and blinking lamps)
 *  - SheetSet   outfall water sheets (fx.waterfall geometry) merged per material into one mesh
 *  - BeaconMaterial / pulsing emissive helpers
 * Everything allocates at build time only; `update` recomposes matrices with scratch objects.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, atan, float, floor, hash, length, mix, saturate, sin, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import type { WaterfallOptions } from '../kit/fx';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { smoothstepRev } from '../kit/fxImpl';
import type { BuildContext } from '../kit/types';
import { Owner, timeNode } from '../dynamic/gameplayKit';
import { RibbonBatch } from '../dynamic/propGeo';
import { HALF_PI, TAU, ringBand } from './outflowKit';

// ───────────────────────────── rotors ─────────────────────────────

/** Unit rotor (radius 1, axis +Z): hub, nose cone, twisted blades and a fixed-width tip ring. Built once per set. */
function buildRotorGeometry(blades: number, detail: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const m = new THREE.Matrix4();
  // hub drum along Z and a nose cone
  g.cyl(xf(0, 0, -0.14, 1, 1, 1, 0, HALF_PI), 0.17, 0.17, 0.28, Math.max(8, Math.round(14 * detail)), 'both');
  g.cyl(xf(0, 0, 0.14, 1, 1, 1, 0, HALF_PI), 0.17, 0.02, 0.2, Math.max(8, Math.round(14 * detail)), 'top');
  // swept, tapered blade planform in XY (root at x = 0.15, tip at x = 0.98)
  const planform = [0.15, -0.075, 0.55, -0.12, 0.98, -0.05, 0.98, 0.07, 0.55, 0.13, 0.15, 0.085];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * TAU;
    xf(0, 0, 0, 1, 1, 1, 0, 0, a, m);
    const twist = new THREE.Matrix4();
    xf(0, 0, 0, 1, 1, 1, 0, 0.5, 0, twist);
    g.prism(m.clone().multiply(twist), planform, 0.028);
  }
  g.cyl(xf(0, 0, 0, 1, 1, 1, 0, HALF_PI), 0.06, 0.06, 0.3, 8, 'none');
  return g.build(false);
}

export interface RotorDef { m: THREE.Matrix4; radius: number; speed: number; phase: number }

export class RotorSet {
  private readonly defs: RotorDef[] = [];
  private mesh: THREE.InstancedMesh | null = null;
  private readonly mat = new THREE.Matrix4();
  private readonly rot = new THREE.Matrix4();

  /** `base` is the world matrix of the rotor frame (axis = local +Z). */
  add(base: THREE.Matrix4, radius: number, speed: number, phase = 0): void {
    this.defs.push({ m: base.clone(), radius, speed, phase });
  }

  get count(): number { return this.defs.length; }

  build(ctx: BuildContext, owner: Owner): void {
    if (this.defs.length === 0) return;
    const blades = ctx.q.quality === 'low' ? 6 : ctx.q.quality === 'medium' ? 7 : 8;
    const geo = owner.geo(buildRotorGeometry(blades, ctx.q.detail));
    const mesh = new THREE.InstancedMesh(geo, ctx.materials.surface('titanium'), this.defs.length);
    mesh.name = 'outflow:rotors';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.userData['nonSolid'] = true;
    owner.obj(mesh, ctx.root);
    this.mesh = mesh;
    this.update(0);
  }

  update(time: number): void {
    const mesh = this.mesh;
    if (!mesh) return;
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i]!;
      xf(0, 0, 0, d.radius, d.radius, d.radius, 0, 0, d.phase + d.speed * time, this.rot);
      this.mat.multiplyMatrices(d.m, this.rot);
      mesh.setMatrixAt(i, this.mat);
    }
    mesh.instanceMatrix.needsUpdate = true;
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
