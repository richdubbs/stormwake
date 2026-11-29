/**
 * Booster visuals over layout.boosters (s0..s1 on their branch).
 *
 *  jet      Solaris aqueduct: stone pedestals with bronze nozzles on both banks angled forward and inward,
 *           animated white-water plumes (one merged additive mesh, per-plume phase), mist volumes and
 *           travelling foam chevrons on the water.
 *  vortex   Ironvale lift conduit: neon-cyan ring ribs every ~12 m (static emissive), steel collars, light
 *           lines and spiral stripes with pulses running forward (fx.pulseStrip, uv.x = s / 12), titanium
 *           jet nozzles with cyan plumes.
 *  penstock steel pipe interior: flange ribs with bolts, emergency blue strips, pressure-ring chevrons whose
 *           pulse travels forward.
 *
 * Static glow/steel is merged into the kit; the only moving things are shader-driven (one shared time
 * uniform per module), so update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { attribute, cos, mix, mx_noise_float, saturate, sin, smoothstep, uv, vec3 } from 'three/tsl';
import type { BoosterDef, TunnelDef } from '../../../core/types';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import {
  ellipseTube, hash01, Owned, RibbonBatch, timeUniform, TAU, type TimeUniform,
} from './propGeo';

// ───────────────────────────── conduit sections ─────────────────────────────

interface Sec {
  s: number;
  x: number; y: number; z: number; // centreline point at water level
  tx: number; ty: number; tz: number;
  rx: number; rz: number;
  ux: number; uy: number; uz: number; // ring-plane up = right x tangent
  hw: number;
}

function sections(ctx: BuildContext, def: BoosterDef, step: number, margin = 0): Sec[] {
  const out: Sec[] = [];
  const len = def.s1 - def.s0 - margin * 2;
  const n = Math.max(1, Math.floor(len / step));
  for (let i = 0; i <= n; i++) {
    const s = def.s0 + margin + (i / n) * len;
    const f = ctx.frame(def.branch, s, 0, 0);
    let ux = -f.rz * f.ty;
    let uy = f.rz * f.tx - f.rx * f.tz;
    let uz = f.rx * f.ty;
    const l = Math.hypot(ux, uy, uz) || 1;
    ux /= l; uy /= l; uz /= l;
    out.push({ s, x: f.x, y: f.y, z: f.z, tx: f.tx, ty: f.ty, tz: f.tz, rx: f.rx, rz: f.rz, ux, uy, uz, hw: f.halfWidth });
  }
  return out;
}

interface Dims { a: number; b: number; cy: number }

/** Ellipse of the conduit cross-section: bottom 1.4 m under the water, top at the tunnel ceiling. */
function conduitDims(layoutTunnels: readonly TunnelDef[], def: BoosterDef, hw: number, kind: TunnelDef['kind']): Dims {
  let t = layoutTunnels.find((c) => c.branch === def.branch && c.kind === kind && c.s0 <= def.s1 && c.s1 >= def.s0);
  t ??= layoutTunnels.find((c) => c.branch === def.branch && c.s0 <= def.s1 && c.s1 >= def.s0);
  const ht = t ? t.height : Math.max(14, hw * 1.6);
  const b = (ht + 1.0) / 2;
  return { a: hw + 0.5, b, cy: b - 1.4 };
}

const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _z = new THREE.Vector3();

function ringMatrix(sec: Sec, dims: Dims, out: THREE.Matrix4): THREE.Matrix4 {
  _r.set(sec.rx, 0, sec.rz);
  _u.set(sec.ux, sec.uy, sec.uz);
  _z.set(-sec.tx, -sec.ty, -sec.tz);
  out.makeBasis(_r, _u, _z);
  out.setPosition(sec.x + sec.ux * dims.cy, sec.y + sec.uy * dims.cy, sec.z + sec.uz * dims.cy);
  return out;
}

/** World point and inward normal on the conduit wall at ellipse parameter t. */
function wallPoint(sec: Sec, d: Dims, t: number, p: THREE.Vector3, n: THREE.Vector3, inset = 0): void {
  const ca = Math.cos(t);
  const sb = Math.sin(t);
  const lx = d.a * ca;
  const ly = d.cy + d.b * sb;
  const nl = Math.hypot(ca / d.a, sb / d.b) || 1;
  const nx = -(ca / d.a) / nl;
  const ny = -(sb / d.b) / nl;
  p.set(
    sec.x + sec.rx * lx + sec.ux * ly + (sec.rx * nx + sec.ux * ny) * inset,
    sec.y + sec.uy * ly + (sec.uy * ny) * inset,
    sec.z + sec.rz * lx + sec.uz * ly + (sec.rz * nx + sec.uz * ny) * inset,
  );
  n.set(sec.rx * nx + sec.ux * ny, sec.uy * ny, sec.rz * nx + sec.uz * ny);
}

/** Ribbon polylines hugging the conduit wall (faces inward): add points, flush to end a run. */
class WallRibbons {
  readonly batch = new RibbonBatch();
  private pts: number[] = [];
  private nrm: number[] = [];
  private u0 = 0;
  private readonly d = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly side = new THREE.Vector3();

  constructor(private readonly halfWidth: number, private readonly uScale: number) {}

  /** Append a wall point with inward normal n at track distance s. */
  add(p: THREE.Vector3, n: THREE.Vector3, s: number): void {
    if (this.pts.length === 0) this.u0 = s * this.uScale;
    this.pts.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
  }

  flush(): void {
    const k = this.pts.length / 3;
    if (k >= 2) {
      const side = new Float32Array(k * 3);
      for (let i = 0; i < k; i++) {
        const a = Math.max(0, i - 1);
        const b = Math.min(k - 1, i + 1);
        this.d.set(this.pts[b * 3]! - this.pts[a * 3]!, this.pts[b * 3 + 1]! - this.pts[a * 3 + 1]!, this.pts[b * 3 + 2]! - this.pts[a * 3 + 2]!).normalize();
        this.n.set(this.nrm[i * 3]!, this.nrm[i * 3 + 1]!, this.nrm[i * 3 + 2]!);
        // n x d keeps the (forward x side) face normal pointing inward
        this.side.crossVectors(this.n, this.d).normalize().multiplyScalar(this.halfWidth);
        side[i * 3] = this.side.x; side[i * 3 + 1] = this.side.y; side[i * 3 + 2] = this.side.z;
      }
      this.batch.add(Float32Array.from(this.pts), side, this.uScale, this.u0);
    }
    this.pts = [];
    this.nrm = [];
  }
}

// ───────────────────────────── plumes ─────────────────────────────

/** Merged cone shells with per-plume phase: uv = (around, along), aPh = phase. */
class PlumeBatch {
  private readonly pos: number[] = [];
  private readonly uvs: number[] = [];
  private readonly ph: number[] = [];
  private readonly idx: number[] = [];
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();
  private readonly c = new THREE.Vector3();

  get count(): number { return this.idx.length / 3; }

  add(tip: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, r1: number, phase: number, seg = 8, rings = 3): void {
    this.e1.set(-dir.z, 0, dir.x);
    if (this.e1.lengthSq() < 1e-6) this.e1.set(1, 0, 0);
    this.e1.normalize();
    this.e2.crossVectors(dir, this.e1).normalize();
    const base = this.pos.length / 3;
    for (let j = 0; j <= rings; j++) {
      const v = j / rings;
      const r = r0 + (r1 - r0) * Math.pow(v, 0.75);
      this.c.copy(tip).addScaledVector(dir, len * v);
      this.c.y -= 0.07 * len * v * v;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * TAU;
        const ca = Math.cos(a) * r;
        const sa = Math.sin(a) * r;
        this.pos.push(
          this.c.x + this.e1.x * ca + this.e2.x * sa,
          this.c.y + this.e1.y * ca + this.e2.y * sa,
          this.c.z + this.e1.z * ca + this.e2.z * sa,
        );
        this.uvs.push(i / seg, v);
        this.ph.push(phase);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * (seg + 1) + i;
        const b = a + 1;
        const c = a + seg + 1;
        const d = c + 1;
        this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aPh', new THREE.Float32BufferAttribute(this.ph, 1));
    g.setIndex(new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Animated additive spray plume (cone shell): noise scrolls down the plume, fades in at the nozzle and out at the tip. */
function createPlumeMaterial(uTime: TimeUniform, tint: [number, number, number], strength: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  m.name = 'booster-plume';
  const v = uv().y;
  const ang = uv().x.mul(TAU);
  const ph = attribute('aPh', 'float');
  const n = mx_noise_float(vec3(cos(ang).mul(1.7), sin(ang).mul(1.7), v.mul(2.6).sub(uTime.mul(2.6)).add(ph.mul(11.0))));
  const body = smoothstep(0.0, 0.12, v).mul(smoothstep(0.3, 1.0, v).oneMinus());
  m.opacityNode = saturate(body.mul(n.mul(0.5).add(0.62))).mul(strength);
  m.colorNode = mix(vec3(1.0, 1.0, 1.0), vec3(tint[0], tint[1], tint[2]), smoothstep(0.1, 0.85, v));
  return m;
}

/** Forward-chasing foam chevrons (uv.x = track distance / 12, uv.y across): additive white-cyan. */
function createChevronMaterial(uTime: TimeUniform): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  m.name = 'booster-chevron';
  const phase = uv().x.mul(1.0).sub(uTime.mul(0.55));
  const wave = sin(phase.mul(TAU)).mul(0.5).add(0.5);
  const edge = smoothstep(0.0, 0.3, uv().y).mul(smoothstep(0.7, 1.0, uv().y).oneMinus());
  m.colorNode = vec3(0.8, 0.97, 1.0);
  m.opacityNode = wave.mul(wave).mul(edge).mul(0.7);
  return m;
}

// ───────────────────────────── nozzle geometry ─────────────────────────────

const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();
const _dv = new THREE.Vector3();
const _cv = new THREE.Vector3();
const _sv = new THREE.Vector3();

/** Cone / cylinder along direction d starting at p (GeoBuilder cylinders stand on local +Y). */
function coneAlong(g: GeoBuilder, p: THREE.Vector3, d: THREE.Vector3, rb: number, rt: number, h: number, seg: number, caps: 'both' | 'top' | 'bottom' | 'none' = 'both'): void {
  _q.setFromUnitVectors(_up, d);
  _m.compose(p, _q, _one);
  g.cyl(_m, rb, rt, h, seg, caps);
}

// ───────────────────────────── jet (Solaris aqueduct) ─────────────────────────────

function jetBooster(ctx: BuildContext, def: BoosterDef, idx: number, plumes: PlumeBatch, chevrons: RibbonBatch): void {
  const spacing = 15 / Math.sqrt(Math.max(0.3, ctx.q.density));
  const secs = sections(ctx, def, spacing, 4);
  const seg = Math.max(8, Math.round(12 * ctx.q.detail));
  const rnd = ctx.rng(`booster:${idx}`);
  const tip = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const base = new THREE.Vector3();
  const pos = new THREE.Vector3();

  secs.forEach((sec, k) => {
    for (const sgn of [-1, 1]) {
      const f = ctx.frame(def.branch, sec.s + (sgn > 0 ? 0 : spacing * 0.5), sgn * (sec.hw - 0.25), 0);
      const bronze = ctx.kit.surface('bronze', f.x, f.z);
      const stone = ctx.kit.surface('limestone', f.x, f.z);
      const brass = ctx.kit.surface('brass', f.x, f.z, false);
      // direction: forward, slightly inward and down onto the water
      dir.set(f.tx * 0.92 - f.rx * sgn * 0.24, -0.3 + f.ty * 0.9, f.tz * 0.92 - f.rz * sgn * 0.24).normalize();
      // stone pedestal block and bronze housing
      stone.boxAt(f.x, f.y + 0.4, f.z, 1.9, 1.5, 1.9, f.yaw);
      stone.boxAt(f.x - f.rx * sgn * 0.1, f.y + 1.25, f.z - f.rz * sgn * 0.1, 2.2, 0.28, 2.2, f.yaw);
      pos.set(f.x, f.y + 1.1, f.z);
      base.copy(pos);
      coneAlong(brass, base, dir, 0.78, 0.78, 0.22, seg, 'both'); // flange
      coneAlong(bronze, pos.addScaledVector(dir, 0.2), dir, 0.6, 0.32, 1.9, seg, 'none'); // nozzle
      tip.copy(pos).addScaledVector(dir, 1.9);
      // spray plume + a small lingering cloud near the impact
      plumes.add(tip, dir, 9 + rnd() * 3, 0.3, 2.2 + rnd() * 0.5, hash01(k * 2 + (sgn > 0 ? 1 : 0) + idx * 977));
      if (k % 3 === 0) {
        ctx.mist.push({ x: tip.x + dir.x * 6, y: f.y, z: tip.z + dir.z * 6, radius: 10, height: 7, density: 0.4 });
      }
    }
  });

  // chevron wave marks drifting forward along the channel
  const sd = new Float32Array(5 * 3);
  const pts = new Float32Array(5 * 3);
  for (let sc = def.s0 + 12; sc < def.s1 - 6; sc += 20) {
    const hw = ctx.frame(def.branch, sc, 0, 0).halfWidth;
    const a = Math.min(hw * 0.55, 9);
    for (const sgn of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const t = i / 4; // 0 outer .. 1 apex
        const f = ctx.frame(def.branch, sc - a * 0.9 * (1 - t), sgn * a * (1 - t), 0.2);
        pts[i * 3] = f.x; pts[i * 3 + 1] = f.y; pts[i * 3 + 2] = f.z;
      }
      for (let i = 0; i < 5; i++) {
        const p0 = Math.max(0, i - 1);
        const p1 = Math.min(4, i + 1);
        const dx = pts[p1 * 3]! - pts[p0 * 3]!;
        const dz = pts[p1 * 3 + 2]! - pts[p0 * 3 + 2]!;
        const l = Math.hypot(dx, dz) || 1;
        sd[i * 3] = (-dz / l) * 0.5; sd[i * 3 + 1] = 0; sd[i * 3 + 2] = (dx / l) * 0.5;
      }
      chevrons.add(pts, sd, 1 / 12, (sc - a * 0.9) / 12);
    }
  }
}

// ───────────────────────────── vortex lift conduit ─────────────────────────────

function vortexBooster(ctx: BuildContext, def: BoosterDef, plumes: PlumeBatch, owned: Owned): void {
  const secs = sections(ctx, def, 12, 3);
  const hw0 = secs[0]!.hw;
  const dims = conduitDims(ctx.layout.tunnels, def, hw0, 'vortex');
  const seg = Math.max(20, Math.round(36 * ctx.q.detail));
  const m = new THREE.Matrix4();

  // neon ring ribs (every ~12 m) and steel collars (every third)
  secs.forEach((sec, k) => {
    const d: Dims = { a: sec.hw + 0.5, b: dims.b, cy: dims.cy };
    ringMatrix(sec, d, m);
    const neon = ctx.kit.emissive('#00F0FF', 3.2, sec.x, sec.z);
    ellipseTube(neon, m, d.a, d.b, 0.17, seg, 5);
    if (k % 3 === 1) {
      const steel = ctx.kit.surface('titanium', sec.x, sec.z);
      ellipseTube(steel, m, d.a + 0.15, d.b + 0.15, 0.42, seg, 6);
      const rim = ctx.kit.emissive('#00F0FF', 1.6, sec.x, sec.z);
      ellipseTube(rim, m, d.a - 0.2, d.b - 0.2, 0.06, seg, 4);
    }
  });

  // light lines (low both sides, high both sides) with forward pulses, and two spiral strands
  const line = (tParam: (sec: Sec) => number, halfW: number, mat: THREE.Material, step: number): void => {
    const wr = new WallRibbons(halfW, 1 / 12);
    const fine = sections(ctx, def, step, 3);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const dd: Dims = { ...dims };
    for (const sec of fine) {
      dd.a = sec.hw + 0.5;
      const t = tParam(sec);
      wallPoint(sec, dd, t, p, n, 0.12);
      const rel = (p.x - sec.x) * sec.ux + (p.y - sec.y) * sec.uy + (p.z - sec.z) * sec.uz;
      if (rel >= -0.1) wr.add(p, n, sec.s); else wr.flush();
    }
    wr.flush();
    const g = wr.batch.build();
    if (!g) return;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'vortex-line';
    mesh.renderOrder = 2;
    mesh.userData['nonSolid'] = true;
    owned.object(mesh, ctx.root);
  };
  const lowT = Math.asin(Math.max(-0.9, Math.min(0.9, (1.0 - dims.cy) / dims.b)));
  const pulse = ctx.fx.pulseStrip('#00F0FF', 0.9, 2.6);
  const pulse2 = ctx.fx.pulseStrip('#6af4ff', 1.3, 2.0);
  line(() => lowT, 0.18, pulse, 3);
  line(() => Math.PI - lowT, 0.18, pulse, 3);
  line(() => Math.PI / 2 - 0.72, 0.16, pulse2, 3);
  line(() => Math.PI / 2 + 0.72, 0.16, pulse2, 3);
  const period = 90;
  line((sec) => (sec.s / period) * TAU, 0.28, pulse2, 2);
  line((sec) => (sec.s / period) * TAU + Math.PI, 0.28, pulse2, 2);

  // titanium jet-booster nozzles on both lower walls with cyan plumes
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const nozzles = sections(ctx, def, 24, 8);
  nozzles.forEach((sec, k) => {
    const d: Dims = { a: sec.hw + 0.5, b: dims.b, cy: dims.cy };
    for (const sgn of [-1, 1]) {
      wallPoint(sec, d, sgn > 0 ? lowT : Math.PI - lowT, p, n, 0.05);
      const ti = ctx.kit.surface('titanium', p.x, p.z);
      const glow = ctx.kit.emissive('#00F0FF', 3.0, p.x, p.z);
      dir.set(sec.tx + n.x * 0.22, sec.ty + n.y * 0.22, sec.tz + n.z * 0.22).normalize();
      coneAlong(ti, p, dir, 0.7, 0.7, 0.3, 10, 'both');
      const q = p.clone().addScaledVector(dir, 0.3);
      coneAlong(ti, q, dir, 0.55, 0.3, 1.5, 10, 'none');
      const tip = q.clone().addScaledVector(dir, 1.5);
      coneAlong(glow, tip, dir, 0.3, 0.3, 0.05, 10, 'top');
      plumes.add(tip, dir, 8, 0.28, 1.9, hash01(k * 2 + (sgn > 0 ? 1 : 0) + 501));
    }
  });
}

// ───────────────────────────── penstock ─────────────────────────────

function penstockBooster(ctx: BuildContext, def: BoosterDef, owned: Owned): void {
  const secs = sections(ctx, def, 8, 2);
  const dims = conduitDims(ctx.layout.tunnels, def, secs[0]!.hw, 'penstock');
  const seg = Math.max(20, Math.round(32 * ctx.q.detail));
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const lowT = Math.asin(Math.max(-0.9, Math.min(0.9, (1.2 - dims.cy) / dims.b)));

  // flange ribs with bolt heads
  secs.forEach((sec, k) => {
    const d: Dims = { a: sec.hw + 0.5, b: dims.b, cy: dims.cy };
    ringMatrix(sec, d, m);
    const steel = ctx.kit.surface(k % 2 ? 'rustSteel' : 'paintedSteel', sec.x, sec.z);
    ellipseTube(steel, m, d.a, d.b, 0.3, seg, 6);
    const bolts = ctx.kit.surface('titanium', sec.x, sec.z, false);
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * TAU;
      wallPoint(sec, d, t, p, n, -0.05);
      const rel = (p.x - sec.x) * sec.ux + (p.y - sec.y) * sec.uy + (p.z - sec.z) * sec.uz;
      if (rel < 0.3) continue;
      bolts.boxAt(p.x, p.y, p.z, 0.2, 0.2, 0.2, Math.atan2(-sec.tx, -sec.tz));
    }
  });

  // emergency blue strips along both lower walls (merged emissive boxes following the track)
  const strips = sections(ctx, def, 3, 2);
  const lowL = Math.PI - lowT;
  for (const t of [lowT, lowL]) {
    for (let i = 0; i < strips.length - 1; i++) {
      const a = strips[i]!;
      const b = strips[i + 1]!;
      const d: Dims = { a: a.hw + 0.5, b: dims.b, cy: dims.cy };
      wallPoint(a, d, t, p, n, 0.09);
      const px = p.x; const py = p.y; const pz = p.z;
      wallPoint(b, { a: b.hw + 0.5, b: dims.b, cy: dims.cy }, t, p, n, 0.09);
      const g = ctx.kit.emissive('#2a6bff', 2.4, px, pz);
      const dx = p.x - px; const dy = p.y - py; const dz = p.z - pz;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.01) continue;
      _q.setFromUnitVectors(_up, _dv.set(dx / len, dy / len, dz / len));
      _m.compose(_cv.set((px + p.x) / 2, (py + p.y) / 2, (pz + p.z) / 2), _q, _sv.set(0.14, len * 1.02, 0.07));
      g.box(_m);
    }
  }

  // pressure-ring chevrons on both walls: V marks pointing forward, pulsing in sequence (uv.x = s / 24)
  const chev = new RibbonBatch();
  const pulse = ctx.fx.pulseStrip('#3a8bff', 1.0, 2.6);
  const sd = new Float32Array(3 * 3);
  const pts = new Float32Array(3 * 3);
  const nrm = new Float32Array(3 * 3);
  const dp = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const rows: Array<[number, number]> = [[-1.0, 2.3], [1.0, 1.5], [-1.0, 0.7]]; // [forward offset (m), height above water]
  for (const sec of sections(ctx, def, 6, 3)) {
    const d: Dims = { a: sec.hw + 0.5, b: dims.b, cy: dims.cy };
    for (const sgn of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const [fwd, y] = rows[i]!;
        const as = Math.asin(Math.max(-0.95, Math.min(0.95, (y - d.cy) / d.b)));
        wallPoint(sec, d, sgn > 0 ? as : Math.PI - as, p, n, 0.1);
        pts[i * 3] = p.x + sec.tx * fwd; pts[i * 3 + 1] = p.y + sec.ty * fwd; pts[i * 3 + 2] = p.z + sec.tz * fwd;
        nrm[i * 3] = n.x; nrm[i * 3 + 1] = n.y; nrm[i * 3 + 2] = n.z;
      }
      for (let i = 0; i < 3; i++) {
        const a = Math.max(0, i - 1);
        const b = Math.min(2, i + 1);
        dp.set(pts[b * 3]! - pts[a * 3]!, pts[b * 3 + 1]! - pts[a * 3 + 1]!, pts[b * 3 + 2]! - pts[a * 3 + 2]!).normalize();
        n.set(nrm[i * 3]!, nrm[i * 3 + 1]!, nrm[i * 3 + 2]!);
        sv.crossVectors(n, dp).normalize().multiplyScalar(0.22);
        sd[i * 3] = sv.x; sd[i * 3 + 1] = sv.y; sd[i * 3 + 2] = sv.z;
      }
      chev.add(pts, sd, 1 / 24, sec.s / 24);
    }
  }
  const g = chev.build();
  if (g) {
    const mesh = new THREE.Mesh(g, pulse);
    mesh.name = 'penstock-chevrons';
    mesh.renderOrder = 2;
    mesh.userData['nonSolid'] = true;
    owned.object(mesh, ctx.root);
  }
}

// ───────────────────────────── module ─────────────────────────────

export const buildBoosters: SceneryModule = (ctx) => {
  const defs = ctx.layout.boosters;
  if (defs.length === 0) return;
  const owned = new Owned();
  const uTime = timeUniform();
  const jetPlumes = new PlumeBatch();
  const vortexPlumes = new PlumeBatch();
  const chevrons = new RibbonBatch();

  defs.forEach((def, i) => {
    if (def.s1 - def.s0 < 8) return;
    switch (def.kind) {
      case 'jet': jetBooster(ctx, def, i, jetPlumes, chevrons); break;
      case 'vortex': vortexBooster(ctx, def, vortexPlumes, owned); break;
      case 'penstock': penstockBooster(ctx, def, owned); break;
    }
  });

  let used = false;
  const addMesh = (g: THREE.BufferGeometry | null, mat: THREE.Material, name: string, order: number): void => {
    if (!g) return;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = name;
    mesh.renderOrder = order;
    mesh.userData['nonSolid'] = true;
    owned.object(mesh, ctx.root);
    used = true;
  };
  addMesh(jetPlumes.build(), owned.material(createPlumeMaterial(uTime, [0.62, 0.86, 1.0], 0.85)), 'jet-plumes', 3);
  addMesh(vortexPlumes.build(), owned.material(createPlumeMaterial(uTime, [0.0, 0.94, 1.0], 0.95)), 'vortex-plumes', 3);
  addMesh(chevrons.build(), owned.material(createChevronMaterial(uTime)), 'jet-chevrons', 2);

  const part: DynamicPart = {
    update(_dt, time) { if (used) uTime.value = time; },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
