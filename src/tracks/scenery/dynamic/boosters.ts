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
import { attribute, cos, float, fract, mix, mx_noise_float, normalView, positionView, positionViewDirection, saturate, sin, smoothstep, uv, vec3 } from 'three/tsl';
import type { BoosterDef, TunnelDef } from '../../../core/types';
import type { TunnelShellInfo } from '../terrain/api';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import {
  hash01, Owned, RibbonBatch, strut, timeUniform, TAU, type TimeUniform,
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

/** A stretch of a branch (a booster's span, or the part of a penstock that only gets decor). */
type Span = Pick<BoosterDef, 'branch' | 's0' | 's1'>;

function sections(ctx: BuildContext, def: Span, step: number, margin = 0): Sec[] {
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

/**
 * Cross-section of a conduit at one section: a polyline of world points from the left foot (1.4 m under the
 * water) over the crown to the right foot, with inward normals. It follows the real tunnel shell from the
 * terrain pass (ctx.terrain.tunnels[].outline) when one covers the section, else a built-in stadium shape
 * (vertical walls to the spring line, elliptical vault).
 */
class Cross {
  static readonly CROWN_N = 24;
  readonly pts = new Float32Array((Cross.CROWN_N + 5) * 3);
  readonly nrm = new Float32Array((Cross.CROWN_N + 5) * 3);
  count = 0;
  sec!: Sec;
  private readonly tmp = new Float32Array((Cross.CROWN_N + 1) * 3);
  private readonly cum = new Float32Array(Cross.CROWN_N + 5);
  private total = 0;
  private readonly a3 = new THREE.Vector3();
  private readonly b3 = new THREE.Vector3();

  constructor(private readonly shell: TunnelShellInfo | null, private readonly fallbackRoof: number) {}

  fill(sec: Sec): this {
    this.sec = sec;
    const P = this.pts;
    const N = Cross.CROWN_N;
    const shell = this.shell;
    if (shell && sec.s >= shell.def.s0 && sec.s <= shell.def.s1) {
      shell.outline(sec.s, N, this.tmp);
      this.count = N + 3;
      P[0] = this.tmp[0]!; P[1] = this.tmp[1]! - 1.4; P[2] = this.tmp[2]!;
      for (let i = 0; i <= N; i++) { P[(i + 1) * 3] = this.tmp[i * 3]!; P[(i + 1) * 3 + 1] = this.tmp[i * 3 + 1]!; P[(i + 1) * 3 + 2] = this.tmp[i * 3 + 2]!; }
      const e = (N + 2) * 3;
      P[e] = this.tmp[N * 3]!; P[e + 1] = this.tmp[N * 3 + 1]! - 1.4; P[e + 2] = this.tmp[N * 3 + 2]!;
    } else {
      const a = sec.hw + 0.3;
      const roof = this.fallbackRoof;
      const spring = Math.min(roof * 0.55, 7);
      const ry = Math.max(1, roof - spring);
      // feet, spring points and the elliptical crown
      this.count = 0;
      const put = (x: number, y: number): void => {
        const k = this.count++ * 3;
        P[k] = sec.x + sec.rx * x + sec.ux * y;
        P[k + 1] = sec.y + sec.uy * y;
        P[k + 2] = sec.z + sec.rz * x + sec.uz * y;
      };
      put(-a, -1.4);
      for (let i = 0; i <= N; i++) {
        const t = Math.PI - (i / N) * Math.PI; // left spring -> crown -> right spring
        put(Math.cos(t) * a, spring + Math.sin(t) * ry);
      }
      put(a, -1.4);
    }
    // inward normals: perpendicular to the polyline and the track direction, flipped toward the section centre
    const n = this.count;
    this.total = 0;
    this.cum[0] = 0;
    const cx = sec.x + sec.ux * 3;
    const cy = sec.y + sec.uy * 3;
    const cz = sec.z + sec.uz * 3;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      this.a3.set(P[b * 3]! - P[a * 3]!, P[b * 3 + 1]! - P[a * 3 + 1]!, P[b * 3 + 2]! - P[a * 3 + 2]!);
      this.b3.set(sec.tx, sec.ty, sec.tz).cross(this.a3).normalize();
      if (this.b3.x * (cx - P[i * 3]!) + this.b3.y * (cy - P[i * 3 + 1]!) + this.b3.z * (cz - P[i * 3 + 2]!) < 0) this.b3.negate();
      this.nrm[i * 3] = this.b3.x; this.nrm[i * 3 + 1] = this.b3.y; this.nrm[i * 3 + 2] = this.b3.z;
      if (i > 0) {
        this.total += Math.hypot(P[i * 3]! - P[(i - 1) * 3]!, P[i * 3 + 1]! - P[(i - 1) * 3 + 1]!, P[i * 3 + 2]! - P[(i - 1) * 3 + 2]!);
        this.cum[i] = this.total;
      }
    }
    return this;
  }

  /** Height of point i above the section's water level, measured along the ring-plane up axis. */
  rel(i: number): number {
    const s = this.sec;
    return (this.pts[i * 3]! - s.x) * s.ux + (this.pts[i * 3 + 1]! - s.y) * s.uy + (this.pts[i * 3 + 2]! - s.z) * s.uz;
  }

  /** Wall point on one side (-1 left, +1 right) at height h above the water; false when the wall is lower than h. */
  atHeight(side: number, h: number, p: THREE.Vector3, nOut: THREE.Vector3): boolean {
    const n = this.count;
    const step = side < 0 ? 1 : -1;
    let i = side < 0 ? 0 : n - 1;
    for (let k = 0; k < n - 1; k++, i += step) {
      const j = i + step;
      const r0 = this.rel(i);
      const r1 = this.rel(j);
      if (r0 <= h && r1 >= h && r1 > r0) {
        const f = (h - r0) / (r1 - r0);
        this.lerpAt(i, j, f, p, nOut);
        return true;
      }
    }
    return false;
  }

  /** Point at arc-length fraction f (0 = left foot, 1 = right foot). */
  atFrac(f: number, p: THREE.Vector3, nOut: THREE.Vector3): void {
    const d = Math.min(Math.max(f, 0), 1) * this.total;
    let i = 0;
    while (i < this.count - 2 && this.cum[i + 1]! < d) i++;
    const seg = this.cum[i + 1]! - this.cum[i]!;
    this.lerpAt(i, i + 1, seg > 1e-6 ? (d - this.cum[i]!) / seg : 0, p, nOut);
  }

  private lerpAt(i: number, j: number, f: number, p: THREE.Vector3, nOut: THREE.Vector3): void {
    const P = this.pts;
    const Nn = this.nrm;
    p.set(P[i * 3]! + (P[j * 3]! - P[i * 3]!) * f, P[i * 3 + 1]! + (P[j * 3 + 1]! - P[i * 3 + 1]!) * f, P[i * 3 + 2]! + (P[j * 3 + 2]! - P[i * 3 + 2]!) * f);
    nOut.set(Nn[i * 3]! + (Nn[j * 3]! - Nn[i * 3]!) * f, Nn[i * 3 + 1]! + (Nn[j * 3 + 1]! - Nn[i * 3 + 1]!) * f, Nn[i * 3 + 2]! + (Nn[j * 3 + 2]! - Nn[i * 3 + 2]!) * f).normalize();
  }

  /**
   * Band hugging the wall (inward-facing), `width` along the track, standing `ridge` m out from the wall
   * (0 = flat band: 2 triangles per segment; > 0 = a raised rib with sloped flanks: 4 per segment).
   */
  band(g: GeoBuilder, width: number, offset: number, ridge = 0): void {
    const n = this.count;
    const s = this.sec;
    const rows = ridge > 0 ? 3 : 2;
    const pts = new Float32Array(rows * n * 3);
    const hw = width / 2;
    for (let i = 0; i < n; i++) {
      const px = this.pts[i * 3]!; const py = this.pts[i * 3 + 1]!; const pz = this.pts[i * 3 + 2]!;
      const nx = this.nrm[i * 3]!; const ny = this.nrm[i * 3 + 1]!; const nz = this.nrm[i * 3 + 2]!;
      for (let r = 0; r < rows; r++) {
        const along = rows === 2 ? (r === 0 ? -hw : hw) : (r - 1) * hw;
        const out = offset + (rows === 3 && r === 1 ? ridge : 0);
        const k = (r * n + i) * 3;
        pts[k] = px + nx * out + s.tx * along;
        pts[k + 1] = py + ny * out + s.ty * along;
        pts[k + 2] = pz + nz * out + s.tz * along;
      }
    }
    g.grid(rows, n, pts, { flip: true });
  }
}

/** The shell (terrain pass) covering this booster, if any: same kind first, then any overlapping tunnel. */
function findShell(ctx: BuildContext, def: Span, kind: TunnelDef['kind']): TunnelShellInfo | null {
  const list = ctx.terrain.tunnels;
  const overlaps = (t: TunnelShellInfo): boolean => t.def.branch === def.branch && t.def.s0 <= def.s1 && t.def.s1 >= def.s0;
  return list.find((t) => overlaps(t) && t.def.kind === kind) ?? list.find(overlaps) ?? null;
}

function fallbackRoof(ctx: BuildContext, def: Span, kind: TunnelDef['kind']): number {
  const ts = ctx.layout.tunnels;
  const t = ts.find((c) => c.branch === def.branch && c.kind === kind && c.s0 <= def.s1 && c.s1 >= def.s0)
    ?? ts.find((c) => c.branch === def.branch && c.s0 <= def.s1 && c.s1 >= def.s0);
  return t ? t.height : 16;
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

  build(normals = false): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('aPh', new THREE.Float32BufferAttribute(this.ph, 1));
    g.setIndex(new THREE.Uint16BufferAttribute(this.idx, 1));
    if (normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Animated additive spray plume (cone shell): noise scrolls down the plume, fades in at the nozzle and out at the tip.
 * `soft` (opt-in, needs vertex normals): the shell breaks into ragged streaks of foam and dies away toward its own outline, so
 * that against a night sky it never reads as a pale board.
 */
function createPlumeMaterial(uTime: TimeUniform, tint: [number, number, number], strength: number, soft = false): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  m.name = 'booster-plume';
  m.fog = false; // additive: fog colour would be added on top
  const v = uv().y;
  const ang = uv().x.mul(TAU);
  const ph = attribute('aPh', 'float');
  const n = mx_noise_float(vec3(cos(ang).mul(1.7), sin(ang).mul(1.7), v.mul(2.6).sub(uTime.mul(2.6)).add(ph.mul(11.0))));
  const body = smoothstep(0.0, 0.12, v).mul(smoothstep(0.3, 1.0, v).oneMinus());
  if (soft) {
    const streak = mx_noise_float(vec3(cos(ang).mul(5.2), sin(ang).mul(5.2), v.mul(4.4).sub(uTime.mul(3.4)).add(ph.mul(7.0))));
    const facing = normalView.dot(positionViewDirection).abs();
    m.opacityNode = saturate(body.mul(smoothstep(-0.05, 0.75, streak.add(n.mul(0.4)))).mul(smoothstep(0.05, 0.8, facing))).mul(strength);
  } else m.opacityNode = saturate(body.mul(n.mul(0.5).add(0.62))).mul(strength);
  m.colorNode = mix(vec3(1.0, 1.0, 1.0), vec3(tint[0], tint[1], tint[2]), smoothstep(0.1, 0.85, v));
  if (soft) m.colorNode = mix(vec3(0.62, 0.92, 1.0), vec3(tint[0], tint[1], tint[2]), smoothstep(0.0, 0.55, v));
  return m;
}

/** Forward-chasing foam chevrons (uv.x = track distance / 12, uv.y across): additive white-cyan. `neon`: saturated lit arrows. */
function createChevronMaterial(uTime: TimeUniform, neon = false): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  m.name = 'booster-chevron';
  m.fog = false;
  const phase = uv().x.mul(1.0).sub(uTime.mul(0.55));
  const wave = sin(phase.mul(TAU)).mul(0.5).add(0.5);
  const edge = smoothstep(0.0, 0.3, uv().y).mul(smoothstep(0.7, 1.0, uv().y).oneMinus());
  m.colorNode = vec3(0.8, 0.97, 1.0);
  m.opacityNode = wave.mul(wave).mul(edge).mul(0.7);
  if (neon) {
    // a cyan core with a soft skirt; the chase never lets an arrow go out altogether. Each arm is a row of separate lit floats
    // and dims as it passes under the lens, so that from the helm it never reads as one bright bar lying across the water.
    const across = sin(uv().y.mul(Math.PI));
    const core = smoothstep(0.82, 0.99, across);
    const range = positionView.z.negate();
    const cell = fract(uv().x.mul(7.0));
    const float1 = smoothstep(0.05, 0.2, cell).mul(smoothstep(0.55, 0.7, cell).oneMinus());
    const dashed = mix(float1, float(0.6), smoothstep(45.0, 95.0, range));
    m.colorNode = mix(vec3(0.02, 0.62, 1.0), vec3(0.55, 1.0, 1.0), core).mul(1.6);
    m.opacityNode = across.pow(3.0).mul(0.5).add(core.mul(0.45)).mul(wave.mul(0.55).add(0.45)).mul(dashed)
      .mul(smoothstep(6.0, 26.0, range).mul(0.62).add(0.38));
  }
  return m;
}

// ───────────────────────────── nozzle geometry ─────────────────────────────

const IDENTITY = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4();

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

  // (Kowloon: drain pumps on steel plinths with a lamp on each, in place of the aqueduct's stone and bronze; shorter, ragged jets)
  const pump = ctx.id === 'kowloon';
  secs.forEach((sec, k) => {
    for (const sgn of [-1, 1]) {
      const f = ctx.frame(def.branch, sec.s + (sgn > 0 ? 0 : spacing * 0.5), sgn * (sec.hw - 0.25), 0);
      const bronze = ctx.kit.surface(pump ? 'rustSteel' : 'bronze', f.x, f.z);
      const stone = ctx.kit.surface(pump ? 'paintedSteel' : 'limestone', f.x, f.z);
      const brass = ctx.kit.surface(pump ? 'paintedSteel' : 'brass', f.x, f.z, false);
      if (pump) ctx.kit.emissive('#19e6ff', 2.6, f.x, f.z).boxAt(f.x - f.rx * sgn * 0.35, f.y + 1.52, f.z - f.rz * sgn * 0.35, 0.34, 0.2, 0.34, f.yaw);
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
      plumes.add(tip, dir, (13 + rnd() * 4) * (pump ? 0.72 : 1), 0.35, (3.0 + rnd() * 0.6) * (pump ? 0.7 : 1), hash01(k * 2 + (sgn > 0 ? 1 : 0) + idx * 977), pump ? 14 : 8, pump ? 4 : 3);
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
        sd[i * 3] = (-dz / l) * (pump ? 0.42 : 0.5); sd[i * 3 + 1] = 0; sd[i * 3 + 2] = (dx / l) * (pump ? 0.42 : 0.5);
      }
      chevrons.add(pts, sd, 1 / 12, (sc - a * 0.9) / 12);
    }
  }
}

// ───────────────────────────── vortex lift conduit ─────────────────────────────

function wallRibbonMesh(owned: Owned, ctx: BuildContext, wr: WallRibbons, mat: THREE.Material, name: string): void {
  wr.flush();
  const g = wr.batch.build();
  if (!g) return;
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = name;
  mesh.renderOrder = 2;
  mesh.userData['nonSolid'] = true;
  owned.object(mesh, ctx.root);
}

function vortexBooster(ctx: BuildContext, def: BoosterDef, plumes: PlumeBatch, owned: Owned): void {
  const cross = new Cross(findShell(ctx, def, 'vortex'), fallbackRoof(ctx, def, 'vortex'));
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const q = new THREE.Vector3();
  const tip = new THREE.Vector3();

  // neon ring ribs every ~12 m (flat emissive bands hugging the wall) and titanium collars on every third
  const thin = 1 / Math.sqrt(Math.max(0.35, ctx.q.density)); // sparser ribs on lower quality presets
  const ringSecs = sections(ctx, def, 12 * thin, 3);
  ringSecs.forEach((sec, k) => {
    cross.fill(sec);
    cross.band(ctx.kit.emissive('#00F0FF', 3.4, sec.x, sec.z), 0.8, 0.06);
    if (k % 3 === 1) {
      cross.band(ctx.kit.surface('titanium', sec.x, sec.z), 1.3, 0.02, 0.32);
      cross.band(ctx.kit.emissive('#00F0FF', 1.8, sec.x, sec.z), 0.16, 0.36);
    }
  });

  // light lines (low + high on both sides) and two spiral strands, with pulses chasing forward
  const pulse = ctx.fx.pulseStrip('#00F0FF', 2.0, 2.6);
  const pulse2 = ctx.fx.pulseStrip('#6af4ff', 2.8, 2.0);
  const fine = sections(ctx, def, 3, 3);
  const lines: Array<[WallRibbons, (sec: Sec) => boolean]> = [
    [new WallRibbons(0.18, 1 / 12), () => cross.atHeight(-1, 1.0, p, n)],
    [new WallRibbons(0.18, 1 / 12), () => cross.atHeight(1, 1.0, p, n)],
    [new WallRibbons(0.16, 1 / 12), () => { cross.atFrac(0.36, p, n); return true; }],
    [new WallRibbons(0.16, 1 / 12), () => { cross.atFrac(0.64, p, n); return true; }],
  ];
  const period = 90;
  const spiral = [new WallRibbons(0.28, 1 / 12), new WallRibbons(0.28, 1 / 12)];
  for (const sec of fine) {
    cross.fill(sec);
    for (const [wr, get] of lines) {
      if (get(sec)) wr.add(q.copy(p).addScaledVector(n, 0.1), n, sec.s);
      else wr.flush();
    }
    for (let k = 0; k < 2; k++) {
      cross.atFrac(0.5 + 0.5 * Math.sin((sec.s / period) * TAU + k * Math.PI), p, n);
      const rel = (p.x - sec.x) * sec.ux + (p.y - sec.y) * sec.uy + (p.z - sec.z) * sec.uz;
      if (rel > -0.1) spiral[k]!.add(q.copy(p).addScaledVector(n, 0.12), n, sec.s);
      else spiral[k]!.flush();
    }
  }
  lines.forEach(([wr], i) => wallRibbonMesh(owned, ctx, wr, i < 2 ? pulse : pulse2, 'vortex-line'));
  spiral.forEach((wr) => wallRibbonMesh(owned, ctx, wr, pulse2, 'vortex-spiral'));

  // titanium jet-booster nozzles on both lower walls with cyan plumes
  const nozzles = sections(ctx, def, 24 * thin, 8);
  nozzles.forEach((sec, k) => {
    cross.fill(sec);
    for (const sgn of [-1, 1]) {
      if (!cross.atHeight(sgn, 1.2, p, n)) continue;
      const ti = ctx.kit.surface('titanium', p.x, p.z);
      const glow = ctx.kit.emissive('#00F0FF', 3.0, p.x, p.z);
      dir.set(sec.tx + n.x * 0.22, sec.ty + n.y * 0.22, sec.tz + n.z * 0.22).normalize();
      p.addScaledVector(n, 0.05);
      coneAlong(ti, p, dir, 0.7, 0.7, 0.3, 10, 'both');
      q.copy(p).addScaledVector(dir, 0.3);
      coneAlong(ti, q, dir, 0.55, 0.3, 1.5, 10, 'none');
      tip.copy(q).addScaledVector(dir, 1.5);
      coneAlong(glow, tip, dir, 0.3, 0.3, 0.05, 10, 'top');
      plumes.add(tip, dir, 8, 0.28, 1.9, hash01(k * 2 + (sgn > 0 ? 1 : 0) + 501));
    }
  });
}

// ───────────────────────────── penstock ─────────────────────────────

/**
 * Penstock interior dressing over `def` (flange ribs, blue emergency strips, forward chevrons).
 * decor = false: the booster span, chevrons are pulsing ribbons (the pulse chases toward the apex, i.e. forward).
 * decor = true: the rest of the pipe: sparser ribs/strips and STATIC chevrons (no pulse: it is not boosting there),
 * all from the same kit materials so no extra draw calls.
 */
function penstockBooster(ctx: BuildContext, def: Span, owned: Owned, decor = false): void {
  const cross = new Cross(findShell(ctx, def, 'penstock'), fallbackRoof(ctx, def, 'penstock'));
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const q = new THREE.Vector3();
  const thin = 1 / Math.sqrt(Math.max(0.35, ctx.q.density));
  const ribStep = (decor ? 22 : 10) * thin;
  const stripStep = decor ? 8 : 3;
  const chevStep = (decor ? 30 : 6) * (decor ? thin : 1);
  // Kowloon's "penstocks" are an open stairwell flood and a drain its own scenery roofs: no pipe is there for hoops, strips or
  // ring lamps to sit on (they read as wires in the air). The course keeps the flow chevrons and the booster's lights.
  const open = ctx.id === 'kowloon';

  // flange ribs (raised bands) with bolt heads at the spring line
  if (!open) sections(ctx, def, ribStep, 2).forEach((sec, k) => {
    cross.fill(sec);
    cross.band(ctx.kit.surface(k % 2 ? 'rustSteel' : 'paintedSteel', sec.x, sec.z), 0.9, 0.02, 0.3);
    const bolts = ctx.kit.surface('titanium', sec.x, sec.z, false);
    const nb = decor ? 0 : 10; // decor ribs carry no bolt heads
    for (let i = 0; i < nb; i++) {
      cross.atFrac(0.12 + (i / (nb - 1)) * 0.76, p, n);
      const rel = (p.x - sec.x) * sec.ux + (p.y - sec.y) * sec.uy + (p.z - sec.z) * sec.uz;
      if (rel < 0.3) continue;
      p.addScaledVector(n, 0.34);
      bolts.boxAt(p.x, p.y, p.z, 0.2, 0.2, 0.2, Math.atan2(-sec.tx, -sec.tz));
    }
  });

  // emergency blue strips along both lower walls: merged emissive boxes
  const strips = sections(ctx, def, stripStep, 2);
  const left: THREE.Vector3[] = [];
  const right: THREE.Vector3[] = [];
  for (const sec of strips) {
    cross.fill(sec);
    left.push(cross.atHeight(-1, 1.2, p, n) ? p.clone().addScaledVector(n, 0.09) : new THREE.Vector3(sec.x, sec.y, sec.z));
    right.push(cross.atHeight(1, 1.2, p, n) ? p.clone().addScaledVector(n, 0.09) : new THREE.Vector3(sec.x, sec.y, sec.z));
  }
  // upper glow lines on both shoulders (the pipe must read as lit from low AND high)
  const upL: THREE.Vector3[] = [];
  const upR: THREE.Vector3[] = [];
  for (const sec of strips) {
    cross.fill(sec);
    cross.atFrac(0.3, p, n);
    upL.push(p.clone().addScaledVector(n, 0.1));
    cross.atFrac(0.7, p, n);
    upR.push(p.clone().addScaledVector(n, 0.1));
  }
  for (const line of open ? [] : [left, right, upL, upR]) {
    const th = line === left || line === right ? 0.3 : 0.22;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      strut(ctx.kit.emissive('#2a6bff', 2.4, a.x, a.z), IDENTITY, a.x, a.y, a.z, b.x, b.y, b.z, th);
    }
  }

  // emissive ring lamps (housing + glowing lens) on both shoulders and the crown every ~20 m, and a few spot lights
  sections(ctx, def, 20 * thin, 3).forEach((sec, k) => {
    cross.fill(sec);
    const yaw = Math.atan2(-sec.tx, -sec.tz);
    for (const f of open ? [] : [0.3, 0.5, 0.7]) {
      cross.atFrac(f, p, n);
      ctx.kit.surface('paintedSteel', sec.x, sec.z).boxAt(p.x + n.x * 0.2, p.y + n.y * 0.2, p.z + n.z * 0.2, 0.9, 0.9, 0.5, yaw);
      ctx.kit.emissive('#2a6bff', 2.4, sec.x, sec.z).boxAt(p.x + n.x * 0.5, p.y + n.y * 0.5, p.z + n.z * 0.5, 0.65, 0.65, 0.3, yaw);
    }
    if (k % Math.max(1, Math.round(6 / thin)) === 0) {
      cross.atFrac(0.5, p, n);
      ctx.lights.add({
        x: p.x + n.x * 1.2, y: p.y + n.y * 1.2, z: p.z + n.z * 1.2, color: '#6a9bff', intensity: 1100, distance: 70,
        spot: { dx: sec.tx, dy: sec.ty - 0.3, dz: sec.tz, angle: 0.55 }, volumetric: 0.5,
      });
    }
  });

  // chevrons on both walls: V marks whose apex points FORWARD (along increasing s)
  const chev = new RibbonBatch();
  const sd = new Float32Array(2 * 3);
  const pts = new Float32Array(3 * 3);
  const nrm = new Float32Array(3 * 3);
  const dp = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const rows: Array<[number, number]> = [[-1.0, 2.3], [1.0, 1.5], [-1.0, 0.7]]; // [forward offset (m), height above water]
  const arm = new Float32Array(2 * 3);
  for (const sec of sections(ctx, def, chevStep, 3)) {
    cross.fill(sec);
    for (const sgn of [-1, 1]) {
      let ok = true;
      for (let i = 0; i < 3 && ok; i++) {
        const [fwd, y] = rows[i]!;
        if (!cross.atHeight(sgn, y, p, n)) { ok = false; break; }
        p.addScaledVector(n, 0.1);
        pts[i * 3] = p.x + sec.tx * fwd; pts[i * 3 + 1] = p.y + sec.ty * fwd; pts[i * 3 + 2] = p.z + sec.tz * fwd;
        nrm[i * 3] = n.x; nrm[i * 3 + 1] = n.y; nrm[i * 3 + 2] = n.z;
      }
      if (!ok) continue;
      if (decor) {
        const g = ctx.kit.emissive('#2a6bff', 2.4, pts[3]!, pts[5]!);
        strut(g, IDENTITY, pts[0]!, pts[1]!, pts[2]!, pts[3]!, pts[4]!, pts[5]!, 0.16);
        strut(g, IDENTITY, pts[6]!, pts[7]!, pts[8]!, pts[3]!, pts[4]!, pts[5]!, 0.16);
        continue;
      }
      // two ribbons, each running tail -> apex, so the pulse (uv.x increasing) always moves forward
      for (const tail of [0, 2]) {
        arm[0] = pts[tail * 3]!; arm[1] = pts[tail * 3 + 1]!; arm[2] = pts[tail * 3 + 2]!;
        arm[3] = pts[3]!; arm[4] = pts[4]!; arm[5] = pts[5]!;
        dp.set(arm[3]! - arm[0]!, arm[4]! - arm[1]!, arm[5]! - arm[2]!).normalize();
        for (let i = 0; i < 2; i++) {
          const ni = i === 0 ? tail : 1;
          q.set(nrm[ni * 3]!, nrm[ni * 3 + 1]!, nrm[ni * 3 + 2]!);
          sv.crossVectors(q, dp).normalize().multiplyScalar(0.22);
          sd[i * 3] = sv.x; sd[i * 3 + 1] = sv.y; sd[i * 3 + 2] = sv.z;
        }
        chev.add(arm, sd, 1 / 24, sec.s / 24);
      }
    }
  }
  const g = chev.build();
  if (g) {
    const mesh = new THREE.Mesh(g, ctx.fx.pulseStrip('#3a8bff', 1.4, 2.6));
    mesh.name = 'penstock-chevrons';
    mesh.renderOrder = 2;
    mesh.userData['nonSolid'] = true;
    owned.object(mesh, ctx.root);
  }
}

/** Parts of every penstock tunnel that no penstock booster covers get the decor-only dressing. */
function penstockDecor(ctx: BuildContext, owned: Owned): void {
  const boosters = ctx.layout.boosters.filter((b) => b.kind === 'penstock');
  for (const t of ctx.layout.tunnels) {
    if (t.kind !== 'penstock') continue;
    const covered = boosters.filter((b) => b.branch === t.branch).map((b) => [b.s0, b.s1] as const).sort((a, b) => a[0] - b[0]);
    let lo = t.s0 + 6; // just after the mouth
    const hi = t.s1 - 4; // up to the nozzle lip
    const gaps: Array<[number, number]> = [];
    for (const [a, b] of covered) {
      if (b <= lo) continue;
      if (a >= hi) break;
      if (a > lo) gaps.push([lo, a]);
      lo = Math.max(lo, b);
    }
    if (lo < hi) gaps.push([lo, hi]);
    for (const [a, b] of gaps) {
      if (b - a >= 20) penstockBooster(ctx, { branch: t.branch, s0: a, s1: b }, owned, true);
    }
  }
}

// ───────────────────────────── module ─────────────────────────────

export const buildBoosters: SceneryModule = (ctx) => {
  const defs = ctx.layout.boosters;
  if (defs.length === 0 && !ctx.layout.tunnels.some((t) => t.kind === 'penstock')) return;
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
  penstockDecor(ctx, owned);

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
  // (Kowloon at night: a dim, ragged blue plume reads as a foam jet and cyan arrows read as lamps on the water; the shared pale
  // ones read as white boards)
  const soft = ctx.id === 'kowloon';
  addMesh(jetPlumes.build(soft), owned.material(createPlumeMaterial(uTime, soft ? [0.1, 0.55, 1.0] : [0.62, 0.86, 1.0], soft ? 0.62 : 1.1, soft)), 'jet-plumes', 3);
  addMesh(vortexPlumes.build(), owned.material(createPlumeMaterial(uTime, [0.0, 0.94, 1.0], 0.95)), 'vortex-plumes', 3);
  addMesh(chevrons.build(), owned.material(createChevronMaterial(uTime, soft)), 'jet-chevrons', 2);

  const part: DynamicPart = {
    update(_dt, time) { if (used) uTime.value = time; },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
