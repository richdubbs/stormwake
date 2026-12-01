/**
 * Shared pieces of the NEON gameplay-object theme (Synesthesia Rapids).
 *
 *  - NEON: the palette: full-strength spectrum, true reds included.
 *  - NEON_PATTERNS: every pattern a boat drives past, registered with the no-flicker rule. Builders take period and
 *    contrast from the registered objects.
 *  - Two materials shared by all neon modules: 'neon:crystal' (merged static props, blazing colour bands) and
 *    'neon:solid' (colour + glow from vertex attributes, for instanced props). Both swell gently with the governed
 *    glow and beat pulse when the runtime has TripUniforms.
 *  - beatSwellAt: the once-per-beat size swell of the animated props.
 *  - NeonGeo: small flat-shaded, vertex-coloured geometry builder.
 *  - ChannelIndex / planArch: nothing solid may stand over ANY channel (main or branch) lower than NEON_CLEARANCE_M.
 *
 * Build-time only except where noted: nothing here is called per frame.
 */
import * as THREE from 'three/webgpu';
import { abs, attribute, dot, float, mix, normalView, normalize, positionView, positionWorld, pow, sin, vec3 } from 'three/tsl';
import { songBeatAt } from '../../../../core/beatClock';
import { beatSwellCurve, hexToLinear, LUMA_B, LUMA_G, LUMA_R, registerPattern } from '../../../../core/flashSafety';
import { clamp } from '../../../../core/math';
import { WORLD_PULSE_SHARE } from '../../../../rendering/trip/courseDmt';
import type { TrackSpline } from '../../../TrackSpline';
import type { SceneKit } from '../../kit/SceneKit';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { LocalFrame } from '../gateKit';

export const NEON = {
  cyan: '#00f0ff',
  teal: '#00ffb3',
  violet: '#8a2bff',
  magenta: '#ff12c8',
  gold: '#ffc400',
  lime: '#7dff1a',
  orange: '#ff6a00',
  rose: '#ff1744', // the red boost pod: true crimson
  ice: '#c9f4ff',
  mineLamp: '#ff1050', // hot red
  countdown: '#ff1744',
  go: '#00ff6a',
  deep: '#1b1240',
  ink: '#0d0a24',
} as const;

/** The hue wheel, for props that should run through the whole rainbow. */
export const NEON_RAINBOW: readonly string[] = [
  NEON.magenta, NEON.rose, NEON.orange, NEON.gold, NEON.lime, NEON.teal, NEON.cyan, NEON.violet,
];

/**
 * A smooth 0..1 swell on every beat of the track pulse at sim time `time`, for the size of props. It follows Trip
 * Intensity and is still under Reduce Flashing. Allocates nothing.
 */
export function beatSwellAt(ctx: BuildContext, time: number): number {
  const trip = ctx.trip;
  const strength = trip ? (trip.uIntensity.value as number) * (1 - (trip.uReduce.value as number)) : 1;
  return beatSwellCurve(songBeatAt(time)) * strength;
}

export const NEON_PATTERNS = {
  /** Booster hoops over the jet climb: still scenery, one every `periodM`. */
  boosterHoops: registerPattern({ name: 'neon:boosterHoops', periodM: 56, scrollMps: 0, contrast: 0.6, area: 0.12 }),
  /** Blazing hue and brightness bands across the shared crystal material (world space). */
  crystalBands: registerPattern({ name: 'neon:crystalBands', periodM: 96, scrollMps: 0, contrast: 0.85, area: 0.3 }),
} as const;

/** Solid-looking geometry over any channel stays at least this far above the local water. */
export const NEON_CLEARANCE_M = 24;

// ───────────────────────────── shared materials ─────────────────────────────

function lumaMatched(hex: string, luma: number): THREE.Vector3 {
  const c = hexToLinear(hex);
  const k = luma / Math.max(1e-4, LUMA_R * c.r + LUMA_G * c.g + LUMA_B * c.b);
  return new THREE.Vector3(c.r * k, c.g * k, c.b * k);
}

/** The governed glow and beat pulse; 1 without trip uniforms. */
function governedGain(trip: BuildContext['trip']) {
  return trip ? trip.uGlow.mul(trip.uPulse.mul(WORLD_PULSE_SHARE).add(1)) : float(1);
}

function createCrystalMaterial(trip: BuildContext['trip']): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'neon:crystal';
  m.roughness = 0.24;
  m.metalness = 0.4;
  const spec = NEON_PATTERNS.crystalBands;
  const k = (Math.PI * 2) / spec.periodM;
  const p = positionWorld;
  // |(0.8, 0.6)| = 1, so the period along any horizontal direction of travel is at least periodM
  const wave = sin(p.x.mul(0.8 * k).add(p.z.mul(0.6 * k)).add(p.y.mul(0.11)));
  // hot magenta against electric cyan, burning from dim to bright across the registered contrast
  const hue = mix(vec3(lumaMatched(NEON.magenta, 0.28)), vec3(lumaMatched(NEON.cyan, 0.4)), wave.mul(0.5).add(0.5));
  const band = wave.mul(spec.contrast).add(1);
  const facing = abs(dot(normalView, normalize(positionView.negate())));
  const rim = pow(float(1).sub(facing).max(0), float(3));
  m.colorNode = hue.mul(0.28);
  // the glancing rim is modest: rails and cheeks pass close beside the camera, and a hot rim there floods the bloom
  m.emissiveNode = hue.mul(band).mul(rim.mul(0.8).add(0.45)).mul(governedGain(trip));
  return m;
}

function createSolidMaterial(trip: BuildContext['trip']): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'neon:solid';
  m.roughness = 0.34;
  m.metalness = 0.3;
  const col = attribute('color', 'vec3');
  m.colorNode = col;
  m.emissiveNode = col.mul(attribute('aGlow', 'float')).mul(1.15).mul(governedGain(trip));
  return m;
}

/**
 * A ramp deck must read as a SOLID SURFACE. A ramp is nearly as wide as the channel, so while it is near it fills the
 * lower half of the view: painted near black, with straight edges and violet rails, it read as a hole in the course.
 * So every deck is about as light as the water round it, in colours the water does not use side by side.
 * Linear light. DECK_RGB is the standing ramps' flat deck; a beat ramp runs from DECK_APPROACH_RGB at the water to
 * DECK_LIP_RGB at its lip, in lanes that lie along the direction of travel (nothing crosses the view at speed).
 */
export const DECK_RGB: Vec3 = [0.052, 0.034, 0.145];
export const DECK_APPROACH_RGB: Vec3 = [0.02, 0.078, 0.15];
export const DECK_LIP_RGB: Vec3 = [0.14, 0.034, 0.2];

/**
 * Ramp surfaces are UNLIT. A ramp is as wide as the channel and the chase camera looks along it at a glancing angle,
 * where any lit surface mirrors the sky and turns pale grey right across the route. Flat decks with bright inlays
 * keep the ramp's shape and edges plain to see.
 */
function createDeckMaterial(): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'neon:deck';
  m.colorNode = vec3(...DECK_RGB);
  return m;
}

/** The wedge material shows a vertex's colour times (aGlow * WEDGE_GLOW_SCALE + WEDGE_BASE). */
export const WEDGE_BASE = 0.3;
export const WEDGE_GLOW_SCALE = 0.95;
/** The aGlow at which the wedge shows a vertex colour exactly as written. */
export const WEDGE_TRUE_GLOW = (1 - WEDGE_BASE) / WEDGE_GLOW_SCALE;

/** The beat ramps' wedge: colour and glow from the vertices, unlit like the static deck. */
function createWedgeMaterial(trip: BuildContext['trip']): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'neon:wedge';
  m.colorNode = attribute('color', 'vec3').mul(attribute('aGlow', 'float').mul(WEDGE_GLOW_SCALE).add(WEDGE_BASE))
    .mul(governedGain(trip));
  return m;
}

export type NeonMaterialKind = 'crystal' | 'solid' | 'deck' | 'wedge';

interface MaterialSlot { material: THREE.Material; refs: number }
const materialCache = new WeakMap<SceneKit, Partial<Record<NeonMaterialKind, MaterialSlot>>>();

/** One material per kind per track runtime, so every neon module's geometry merges together. Release on dispose. */
export function acquireNeonMaterial(
  ctx: BuildContext, kind: NeonMaterialKind,
): { material: THREE.Material; release(): void } {
  let slots = materialCache.get(ctx.kit);
  if (!slots) materialCache.set(ctx.kit, (slots = {}));
  let slot = slots[kind];
  if (!slot) {
    const material = kind === 'crystal' ? createCrystalMaterial(ctx.trip)
      : kind === 'solid' ? createSolidMaterial(ctx.trip)
        : kind === 'deck' ? createDeckMaterial() : createWedgeMaterial(ctx.trip);
    slot = slots[kind] = { material, refs: 0 };
  }
  const held = slot;
  const owner = slots;
  held.refs++;
  let released = false;
  return {
    material: held.material,
    release() {
      if (released) return;
      released = true;
      if (--held.refs <= 0) {
        held.material.dispose();
        if (owner[kind] === held) delete owner[kind];
      }
    },
  };
}

// ───────────────────────────── vertex-coloured geometry ─────────────────────────────

export type Vec3 = readonly [number, number, number];

const _colour = new THREE.Color();

/** Non-indexed, flat-shaded triangles with `color` (linear) and `aGlow` attributes, for the 'neon:solid' material. */
export class NeonGeo {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly glow: number[] = [];

  get triangleCount(): number { return this.pos.length / 9; }

  tri(a: Vec3, b: Vec3, c: Vec3, color: string, glow: number): this {
    _colour.set(color);
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2]);
      this.col.push(_colour.r, _colour.g, _colour.b);
      this.glow.push(glow);
    }
    return this;
  }

  /** Triangle wound so its front faces away from `inside`. */
  triOut(a: Vec3, b: Vec3, c: Vec3, inside: Vec3, color: string, glow: number): this {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const out = nx * ((a[0] + b[0] + c[0]) / 3 - inside[0]) + ny * ((a[1] + b[1] + c[1]) / 3 - inside[1])
      + nz * ((a[2] + b[2] + c[2]) / 3 - inside[2]);
    return out >= 0 ? this.tri(a, b, c, color, glow) : this.tri(a, c, b, color, glow);
  }

  /** triOut with its own linear colour at each corner. */
  triShaded(corners: readonly [Vec3, Vec3, Vec3], colours: readonly [Vec3, Vec3, Vec3], inside: Vec3, glow: number): this {
    const first = this.col.length;
    const [a, b, c] = corners;
    this.triOut(a, b, c, inside, '#000000', glow);
    // triOut may have swapped two corners: colour each vertex by the corner it was written from
    const at = this.pos.length - 9;
    for (let v = 0; v < 3; v++) {
      const k = corners.findIndex((p) => p[0] === this.pos[at + v * 3] && p[1] === this.pos[at + v * 3 + 1]
        && p[2] === this.pos[at + v * 3 + 2]);
      const colour = colours[Math.max(k, 0)]!;
      for (let n = 0; n < 3; n++) this.col[first + v * 3 + n] = colour[n]!;
    }
    return this;
  }

  /** Closed convex six-sided solid from two quads listed in the same order around; `lid` false leaves off the top. */
  hexa(bottom: readonly Vec3[], top: readonly Vec3[], color: string, glow: number, lid = true): this {
    const mid: [number, number, number] = [0, 0, 0];
    for (const v of [...bottom, ...top]) { mid[0] += v[0] / 8; mid[1] += v[1] / 8; mid[2] += v[2] / 8; }
    const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): void => {
      this.triOut(a, b, c, mid, color, glow);
      this.triOut(a, c, d, mid, color, glow);
    };
    quad(bottom[0]!, bottom[1]!, bottom[2]!, bottom[3]!);
    if (lid) quad(top[0]!, top[1]!, top[2]!, top[3]!);
    for (let i = 0; i < 4; i++) quad(bottom[i]!, bottom[(i + 1) % 4]!, top[(i + 1) % 4]!, top[i]!);
    return this;
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: string, glow: number): this {
    return this.hexa(
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
      [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
      color, glow,
    );
  }

  /** Copy of any BufferGeometry, transformed by m (positive determinant). */
  add(source: THREE.BufferGeometry, m: THREE.Matrix4, color: string, glow: number): this {
    const flat = source.index ? source.toNonIndexed() : source;
    const p = flat.getAttribute('position');
    const v = new THREE.Vector3();
    _colour.set(color);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      this.col.push(_colour.r, _colour.g, _colour.b);
      this.glow.push(glow);
    }
    if (flat !== source) flat.dispose();
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// ───────────────────────────── clearance over the channels ─────────────────────────────

/** Along-tangent half length each 3 m spline node stands for (generous, so the outsides of bends have no gaps). */
const NODE_REACH = 2.7;

/** "Which channels' water lies under this point?" over every branch. Build-time only (linear scan with an early out). */
export class ChannelIndex {
  constructor(private readonly spline: TrackSpline) {}

  private visit(x: number, z: number, margin: number, found: (waterY: number) => void): void {
    for (let b = 0; b < this.spline.branchCount; b++) {
      const nodes = this.spline.samples(b);
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!;
        const dx = x - n.x;
        const dz = z - n.z;
        const reach = n.w + margin + NODE_REACH;
        if (dx * dx + dz * dz > reach * reach) continue;
        const h = Math.hypot(n.tx, n.tz) || 1;
        const along = (dx * n.tx + dz * n.tz) / h;
        if (Math.abs(along) > NODE_REACH) continue;
        const u = dx * n.rx + dz * n.rz;
        if (Math.abs(u) > n.w + margin) continue;
        found(n.y + clamp(u, -n.w, n.w) * n.bankTan + (along * n.ty) / h);
      }
    }
  }

  /** Highest water at or below `ceiling` of any channel covering (x, z) widened by `margin`; -Infinity when none. */
  waterAt(x: number, z: number, margin = 0, ceiling = Infinity): number {
    let best = -Infinity;
    this.visit(x, z, margin, (y) => { if (y <= ceiling && y > best) best = y; });
    return best;
  }

  /** True when something standing at (x, z) from world y0 up to y1 would be inside a channel's clear volume. */
  intrudes(x: number, z: number, y0: number, y1: number, margin = 0): boolean {
    let hit = false;
    this.visit(x, z, margin, (y) => { if (y1 > y - 0.5 && y0 < y + NEON_CLEARANCE_M) hit = true; });
    return hit;
  }
}

export interface ArchPlan {
  /** Frame at (branch, s, 0); `lf` has the same origin and yaw (local -Z = forward, +X = right). */
  frame: TrackFrame;
  lf: LocalFrame;
  /** Local x of the two sides (left < 0 < right), outside every channel. */
  xl: number;
  xr: number;
  /** False when no clear spot was found for that post: leave it out (the span then floats). */
  postL: boolean;
  postR: boolean;
  /** Local y of the water beside each post. */
  baseL: number;
  baseR: number;
  /** Local y of the lowest anything spanning the channels may reach. */
  deck: number;
}

export interface ArchOptions {
  /** Post centre distance beyond the channel edge (m). */
  margin: number;
  postRadius: number;
  /** Along-track thickness of the structure (m). */
  depth: number;
  /** Smallest allowed half span (m). */
  minHalfSpan?: number;
}

const PUSH_STEP = 2;
const PUSH_TRIES = 24;
/** Water further than this above the arch origin belongs to a channel passing well overhead. */
const OVERHEAD_LIMIT = 45;

/** Where the posts of a gate across (branch, s) can stand, and how high its span has to be. */
export function planArch(ctx: BuildContext, index: ChannelIndex, branch: number, s: number, o: ArchOptions): ArchPlan {
  const frame = ctx.frame(branch, s, 0, 0, {} as TrackFrame);
  const lf = new LocalFrame(frame.x, frame.y, frame.z, frame.yaw);
  const side = ctx.frame(branch, s, 0, 0, {} as TrackFrame);
  const p = new THREE.Vector3();
  const half = Math.max(o.minHalfSpan ?? 0, frame.halfWidth + o.margin);
  const zs = [-o.depth / 2, 0, o.depth / 2];

  const place = (sign: -1 | 1): { x: number; clear: boolean; base: number } => {
    for (let k = 0; k <= PUSH_TRIES; k++) {
      const x = sign * (half + k * PUSH_STEP);
      const base = ctx.frame(branch, s, x, 0, side).y - frame.y;
      let blocked = false;
      for (const z of zs) {
        lf.world(x, 0, z, p);
        if (index.intrudes(p.x, p.z, frame.y + base - 2, frame.y + base + NEON_CLEARANCE_M + 6, o.postRadius)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return { x, clear: true, base };
    }
    return { x: sign * half, clear: false, base: ctx.frame(branch, s, sign * half, 0, side).y - frame.y };
  };

  const l = place(-1);
  const r = place(1);
  let top = 0;
  const n = Math.max(2, Math.ceil((r.x - l.x) / 1.5));
  for (let i = 0; i <= n; i++) {
    const x = l.x + ((r.x - l.x) * i) / n;
    for (const z of [-o.depth / 2 - 2, -o.depth / 4, 0, o.depth / 4, o.depth / 2 + 2]) {
      lf.world(x, 0, z, p);
      const y = index.waterAt(p.x, p.z, 1, frame.y + OVERHEAD_LIMIT) - frame.y;
      if (y > top) top = y;
    }
  }
  return {
    frame, lf, xl: l.x, xr: r.x, postL: l.clear, postR: r.clear, baseL: l.base, baseR: r.base,
    deck: top + NEON_CLEARANCE_M + 0.4,
  };
}
