/**
 * CALDERA ABYSS lava: one shader family for every molten surface (falls, magma curtains, rivers, pools, glowing cracks) and the
 * geometry builder that feeds it.
 *
 * The look: near-black crust plates with narrow orange cracks and yellow-white cores in them at a metre or two, a second finer net of
 * cracks where it runs hot, fully molten patches where it runs hottest, everything dragged along the flow and domain warped. The
 * HDR gains are kept low (the tone mapper turns anything brighter into pale peach). Edges are cut ragged by noise, never a straight
 * ribbon outline.
 *
 * Geometry carries `aLava` (vec4): metres across, metres along the flow, closeness to the middle (1 = middle, 0 = edge), heat 0..1
 * (a crack under the water carries it negative).
 * Round pours (`strand` and the `boil` at their feet) also carry `aRad`, the offset of each vertex from the axis of its body.
 * Build time only; the only motion is the shader's flow and the registry's slow swell (../flash.ts SWELLS).
 */
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, dot, float, length, max, mix, normalize, positionGeometry, positionView, positionWorld, sin, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import { calderaFx, shared, swellNode } from '../fxKit';
import { SWELLS, type SwellSpec } from '../flash';
import { rockCoarseness } from './geo';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

export type LavaKind = 'fall' | 'curtain' | 'strand' | 'river' | 'pool' | 'crack' | 'flow';

interface Look { speed: number; tile: number; stretch: number; heat: number; gain: number; swell: SwellSpec }

export const LAVA_LOOK: Readonly<Record<LavaKind, Look>> = {
  fall: { speed: 5.5, tile: 11, stretch: 0.42, heat: 0.08, gain: 1.0, swell: SWELLS.lavaFall },
  curtain: { speed: 7.5, tile: 7, stretch: 0.3, heat: 0.04, gain: 1.0, swell: SWELLS.lavaFall },
  // round pours a boat drives between: the curtain's flow on solid bodies, with beads travelling down them
  strand: { speed: 7.5, tile: 6, stretch: 0.34, heat: 0.05, gain: 1.0, swell: SWELLS.lavaFall },
  river: { speed: 1.4, tile: 13, stretch: 0.75, heat: 0.0, gain: 0.95, swell: SWELLS.lavaRiver },
  pool: { speed: 0.24, tile: 12, stretch: 1.0, heat: -0.07, gain: 0.9, swell: SWELLS.fissure },
  crack: { speed: 0.6, tile: 6, stretch: 1.0, heat: 0, gain: 1.0, swell: SWELLS.fissure },
  // the flows on the far cones: broad plates that read at a kilometre and more, through the haze (no fog)
  flow: { speed: 6, tile: 90, stretch: 0.4, heat: 0.12, gain: 0.8, swell: SWELLS.volcano },
};

function createLava(ctx: BuildContext, kind: LavaKind): THREE.MeshBasicNodeMaterial {
  const fx = calderaFx(ctx);
  const tex = fx.tex().lava;
  const L = LAVA_LOOK[kind];
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = `caldera:lava:${kind}`;
  m.side = THREE.DoubleSide;
  if (kind === 'flow') m.fog = false;
  const a = attribute('aLava', 'vec4');
  const t = fx.time as unknown as F;
  const u = a.x;
  const v = a.y;
  const edge = a.z;
  const heat = a.w;
  const base = vec2(u.div(L.tile), v.sub(t.mul(L.speed)).mul(L.stretch / L.tile));
  const warp = texture(tex, base.mul(0.47).add(vec2(0.17, t.mul(0.011)))).b.sub(0.5);
  const s1 = texture(tex, base.add(vec2(warp, warp.mul(0.7)).mul(0.5))).toVar('lava1');
  const s2 = texture(tex, vec2(u.mul(2.2 / L.tile).add(warp.mul(0.35)), v.sub(t.mul(L.speed * 1.5)).mul((L.stretch * 1.8) / L.tile)).add(0.41)).toVar('lava2');
  const sw = swellNode(L.swell, t, u.mul(0.09).add(v.mul(0.013)));
  if (kind === 'crack') {
    // a thin glowing crack: bright in the middle, a dull red lip, ragged ends; `heat` is how hard it glows
    const c = clamp(edge.add(s2.g.sub(0.5).mul(0.75)).add(s1.b.sub(0.5).mul(0.3)), 0, 1);
    const core = smoothstep(0.55, 0.96, c);
    let col = mix(vec3(0.26, 0.026, 0.004), vec3(1.65, 0.31, 0.01), smoothstep(0.28, 0.68, c)) as unknown as V3;
    col = mix(col, vec3(2.5, 1.0, 0.12), core.mul(smoothstep(0.35, 0.7, s1.g))) as unknown as V3;
    // a negative heat marks a fissure on the bed, under the water. The water takes the red first: in the colours of the open air
    // it showed from a boat as a streak of lime weed. It is drawn far redder, and comes up through the surface as ember orange.
    col = mix(col, col.mul(vec3(1.5, 0.24, 0.16)), step(heat, -0.001)) as unknown as V3;
    m.colorNode = col.mul(abs(heat)).mul(sw);
    m.opacityNode = step(0.2, c);
    m.alphaTest = 0.5;
    return m;
  }
  const hn = clamp(heat.add(L.heat).add(s1.b.sub(0.5).mul(0.55)).add(s2.g.sub(0.5).mul(0.22)), 0, 1).toVar('lavaHeat');
  const crackW = mix(float(0.07), float(0.44), hn);
  const plate = s1.r.add(s2.g.sub(0.5).mul(0.12));
  const main = smoothstep(crackW.mul(0.42), crackW, plate).oneMinus();
  const fine = smoothstep(0.025, 0.13, s2.a).oneMinus().mul(smoothstep(0.3, 0.74, hn.add(s1.g.mul(0.36)).sub(0.15)));
  const glow = max(main, fine.mul(0.72));
  const core = smoothstep(0.0, crackW.mul(0.42), plate).oneMinus().mul(smoothstep(0.42, 0.76, s1.g.add(hn.mul(0.35)).sub(0.14)));
  const molten = smoothstep(0.7, 0.93, hn);
  const skin = smoothstep(crackW, crackW.mul(2.7), plate).oneMinus();
  const crust = vec3(0.017, 0.0075, 0.0065).mul(s2.g.mul(1.5).add(0.42)).add(vec3(0.34, 0.036, 0.003).mul(skin).mul(hn.add(0.28)));
  const hot = mix(vec3(1.5, 0.25, 0.006), vec3(2.65, 1.04, 0.1), core);
  let col = mix(crust, hot, glow) as unknown as V3;
  col = mix(col, mix(vec3(1.7, 0.31, 0.007), vec3(2.75, 1.12, 0.13), smoothstep(0.34, 0.78, s2.g)), molten) as unknown as V3;
  m.colorNode = col.mul(L.gain).mul(sw);
  if (kind === 'strand') {
    const rad = attribute('aRad', 'vec3');
    const axis = positionGeometry.sub(rad);
    // As the camera reaches it every pour draws in to its own axis and is gone: a boat passes through and nothing covers the screen.
    const near = smoothstep(9.0, 24.0, length(axis.sub(cameraPosition)));
    // beads travel down the pour (and the boil at its foot heaves): the body is never still
    const bead = sin(v.mul(1.7).sub(t.mul(8.5))).mul(0.1).add(sin(v.mul(0.63).sub(t.mul(4.1))).mul(0.08)).add(1);
    m.positionNode = axis.add(rad.mul(bead).mul(near));
    // Falling melt, not a crusted body: long streaks of brighter and duller melt drawn down the pour, with a few dark rafts
    // stretched out by the fall (a net of plates and cracks read as black poles with zigzags painted on them)
    const slow = texture(tex, vec2(u.div(3.3).add(warp.mul(0.07)), v.sub(t.mul(L.speed)).div(21))).toVar('pourSlow');
    const quick = texture(tex, vec2(u.div(1.35).add(warp.mul(0.13)), v.sub(t.mul(L.speed * 1.4)).div(11)).add(0.37)).toVar('pourQuick');
    const streak = slow.b.sub(0.5).mul(1.25).add(quick.g.sub(0.5).mul(0.9)).add(heat);
    let melt = mix(vec3(0.46, 0.052, 0.004), vec3(1.68, 0.32, 0.007), smoothstep(0.2, 0.58, streak)) as unknown as V3;
    melt = mix(melt, vec3(2.7, 1.08, 0.12), smoothstep(0.66, 0.96, streak)) as unknown as V3;
    const raft = smoothstep(0.6, 0.74, slow.g.add(quick.b.sub(0.5).mul(0.55)).add(float(0.62).sub(heat).mul(0.34)));
    melt = mix(melt, vec3(0.05, 0.014, 0.009), raft.mul(0.92)) as unknown as V3;
    // a round body: it dulls toward its silhouette
    const facing = abs(dot(normalize(rad.add(vec3(0, 0.0001, 0))), normalize(cameraPosition.sub(positionWorld))));
    m.colorNode = melt.mul(L.gain).mul(sw).mul(mix(float(0.52), float(1.08), smoothstep(0.06, 0.8, facing)));
    m.opacityNode = step(0.1, near);
    m.alphaTest = 0.5;
    return m;
  }
  // ragged outline: the noise eats into the edge, so no ribbon ever ends in a straight line
  let alpha = step(0.34, edge.mul(1.18).add(s2.g.sub(0.5).mul(0.95)).add(s1.b.sub(0.5).mul(0.38))) as unknown as F;
  if (kind === 'curtain') {
    // As the camera reaches it the threads draw thin from their edges and the windows between them open wide, so the pour parts
    // round the view in whole strands (never a scatter of fragments): a boat passes through and nothing covers the screen.
    const near = smoothstep(9.0, 26.0, positionView.length());
    // (the noise that frays the edge shrinks with it, or its peaks would survive on their own as floating scraps)
    alpha = step(0.34, edge.mul(near.mul(0.75).add(0.25)).mul(1.18).add(s2.g.sub(0.5).mul(0.52).add(s1.b.sub(0.5).mul(0.3)).mul(near))) as unknown as F;
    // open windows that slide down with the pour: a magma curtain is threads, not a sheet
    const holes = texture(tex, vec2(u.div(4.6).add(warp.mul(0.25)), v.sub(t.mul(L.speed * 0.82)).div(23))).b;
    alpha = alpha.mul(step(holes, float(0.6).add(edge.sub(0.5).mul(0.28)).sub(near.oneMinus().mul(0.3)))).mul(step(0.22, near)) as unknown as F;
  }
  m.opacityNode = alpha;
  m.alphaTest = 0.5;
  return m;
}

/** The shared lava material of a kind (one per build). */
export function lavaMaterial(ctx: BuildContext, kind: LavaKind): THREE.MeshBasicNodeMaterial {
  const fx = calderaFx(ctx);
  return shared(fx, `lava:${kind}`, () => createLava(ctx, kind));
}

// ───────────────────────────── geometry ─────────────────────────────

/** One cross-section of a ribbon: centre, half-width vector, distance along the flow (m) and heat. */
export interface LavaRow { x: number; y: number; z: number; sx: number; sy: number; sz: number; along: number; heat: number }

/** One cross-section of a round pour: centre, radius (m; `rd` is the half depth of a flattened one), distance along the flow (m)
 *  and heat. */
export interface StrandRow { x: number; y: number; z: number; r: number; along: number; heat: number; rd?: number }

/** Accumulates lava geometry of one kind into one buffer. */
export class LavaBatch {
  private readonly pos: number[] = [];
  private readonly lava: number[] = [];
  private readonly idx: number[] = [];
  /** `aRad` of the round bodies (kind 'strand'), three per vertex. */
  private readonly rad: number[] = [];

  get triangleCount(): number { return this.idx.length / 3; }

  private vertex(x: number, y: number, z: number, u: number, v: number, edge: number, heat: number): number {
    this.pos.push(x, y, z);
    this.lava.push(u, v, edge, heat);
    return this.pos.length / 3 - 1;
  }

  /** A rows x cols grid: `points` xyz triples and `coords` (across, along, edge, heat) quadruples, both row-major. */
  grid(rows: number, cols: number, points: ArrayLike<number>, coords: ArrayLike<number>): this {
    const first = this.pos.length / 3;
    for (let k = 0; k < rows * cols; k++) {
      this.vertex(points[k * 3]!, points[k * 3 + 1]!, points[k * 3 + 2]!, coords[k * 4]!, coords[k * 4 + 1]!, coords[k * 4 + 2]!, coords[k * 4 + 3]!);
    }
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = first + i * cols + j;
        this.idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
    return this;
  }

  /**
   * A ribbon through `rows`, `cols` points across. `ends` is the number of rows at each end over which the ribbon thins out ragged
   * (0 = a square end). `bulge` lifts the middle above the edges (m): lava is a body, not a decal.
   */
  ribbon(rows: readonly LavaRow[], cols = 5, ends = 1, bulge = 0): this {
    if (rows.length < 2) return this;
    const n = rows.length;
    const pts = new Float32Array(n * cols * 3);
    const co = new Float32Array(n * cols * 4);
    for (let i = 0; i < n; i++) {
      const r = rows[i]!;
      const hw = Math.hypot(r.sx, r.sy, r.sz);
      const endK = ends <= 0 ? 1 : Math.min(1, Math.min(i, n - 1 - i) / ends * 0.75 + 0.25);
      for (let j = 0; j < cols; j++) {
        const c = (j / (cols - 1)) * 2 - 1;
        const k = i * cols + j;
        pts[k * 3] = r.x + r.sx * c;
        pts[k * 3 + 1] = r.y + r.sy * c + bulge * (1 - c * c);
        pts[k * 3 + 2] = r.z + r.sz * c;
        co[k * 4] = c * hw;
        co[k * 4 + 1] = r.along;
        co[k * 4 + 2] = Math.max(0, 1 - Math.pow(Math.abs(c), 1.7)) * endK;
        co[k * 4 + 3] = r.heat;
      }
    }
    return this.grid(n, cols, pts, co);
  }

  /**
   * A round pour: rings of `sides` about the path `rows`, squared up by `across` (a direction never along the path), lumpy so that
   * no two sides of it run parallel. For the 'strand' kind only.
   */
  strand(rows: readonly StrandRow[], sides: number, across: readonly [number, number, number], seed = 0): this {
    const n = rows.length;
    if (n < 2) return this;
    const cols = sides + 1;
    const pts = new Float32Array(n * cols * 3);
    const co = new Float32Array(n * cols * 4);
    const rad: number[] = [];
    // the flow map is laid across the body's mean girth: tied to each row's own radius, every swell and neck kinked the streaks
    // into zigzags
    const girth = rows.reduce((sum, r) => sum + r.r, 0) / n;
    for (let i = 0; i < n; i++) {
      const r = rows[i]!;
      const a = rows[Math.max(0, i - 1)]!;
      const b = rows[Math.min(n - 1, i + 1)]!;
      let tx = b.x - a.x;
      let ty = b.y - a.y;
      let tz = b.z - a.z;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const d = across[0] * tx + across[1] * ty + across[2] * tz;
      let ux = across[0] - tx * d;
      let uy = across[1] - ty * d;
      let uz = across[2] - tz * d;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      const vx = ty * uz - tz * uy;
      const vy = tz * ux - tx * uz;
      const vz = tx * uy - ty * ux;
      // (the ridges of a flattened sheet run down it; those of a round body wind round it)
      const sheet = (r.rd ?? r.r) < r.r * 0.7;
      for (let j = 0; j < cols; j++) {
        const th = ((j % sides) / sides) * Math.PI * 2;
        const lump = sheet
          ? 1 + 0.13 * Math.sin(th * 2 + i * 0.27 + seed) + 0.09 * Math.sin(th * 3 - i * 0.41 + seed * 2.1)
          : 1 + 0.17 * Math.sin(th * 2 + i * 0.83 + seed) + 0.1 * Math.sin(th * 3 - i * 1.37 + seed * 2.1);
        const c = Math.cos(th) * r.r * lump;
        const s = Math.sin(th) * (r.rd ?? r.r) * lump;
        const ox = ux * c + vx * s;
        const oy = uy * c + vy * s;
        const oz = uz * c + vz * s;
        const k = i * cols + j;
        pts[k * 3] = r.x + ox; pts[k * 3 + 1] = r.y + oy; pts[k * 3 + 2] = r.z + oz;
        // (across: out and back round the body, so the flow map has no seam)
        co[k * 4] = Math.abs((j / sides) * 2 - 1) * Math.PI * girth + seed * 3.1;
        co[k * 4 + 1] = r.along;
        co[k * 4 + 2] = 1;
        co[k * 4 + 3] = r.heat;
        rad.push(ox, oy, oz);
      }
    }
    return this.round(n, cols, pts, co, rad);
  }

  /** The boil at the foot of a pour: a lumpy low dome of radius about `r` and height `h` whose crusted rim dips under the water. */
  boil(x: number, y: number, z: number, r: number, h: number, heat: number, seed: number, seg = 10, rings = 3): this {
    const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
    const co = new Float32Array((rings + 1) * (seg + 1) * 4);
    const rad: number[] = [];
    for (let i = 0; i <= rings; i++) {
      const f = i / rings;
      for (let j = 0; j <= seg; j++) {
        const a = ((j % seg) / seg) * Math.PI * 2;
        // low harmonics only: ten sides cannot carry more, and drew a stiff spiked star lying on the water
        const wob = 1 + 0.13 * Math.sin(a * 2 + seed) + 0.07 * Math.sin(a * 3 + seed * 2.3);
        const lump = h * 0.26 * Math.sin(a * 2 + seed * 1.7 + i * 2.4) * f * (1 - f * 0.6);
        const py = y + h * (1 - f * f) - 0.34 * f * f * f + lump;
        const k = i * (seg + 1) + j;
        pts[k * 3] = x + Math.cos(a) * r * f * wob; pts[k * 3 + 1] = py; pts[k * 3 + 2] = z + Math.sin(a) * r * f * wob;
        co[k * 4] = Math.abs((j / seg) * 2 - 1) * Math.PI * r + seed * 5.3;
        // (the pour's flow map is drawn out along the fall: undone here, or the dome reads as smeared satin)
        co[k * 4 + 1] = f * r * 4.4 + seed;
        co[k * 4 + 2] = 1;
        co[k * 4 + 3] = heat + 0.12 * (1 - f) - Math.max(0, f - 0.3) * 0.62;
        rad.push(0, py - y, 0);
      }
    }
    return this.round(rings + 1, seg + 1, pts, co, rad);
  }

  private round(rows: number, cols: number, pts: Float32Array, co: Float32Array, rad: readonly number[]): this {
    const first = this.pos.length / 3;
    this.grid(rows, cols, pts, co);
    for (let k = 0; k < rad.length; k++) this.rad[first * 3 + k] = rad[k]!;
    return this;
  }

  /** A ragged flat pool of radius about `r` centred on (x, y, z), squashed by `squash` along the yaw's right axis. */
  pool(x: number, y: number, z: number, r: number, heat: number, seed: number, squash = 1, yaw = 0, segments = 14, bands = 4): this {
    const low = rockCoarseness() > 1.85;
    const seg = low ? Math.max(8, Math.round(segments * 0.7)) : segments;
    const rings = low ? Math.max(2, bands - 1) : bands;
    const pts = new Float32Array((rings + 1) * (seg + 1) * 3);
    const co = new Float32Array((rings + 1) * (seg + 1) * 4);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    for (let i = 0; i <= rings; i++) {
      const f = i / rings;
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        const wob = 1 + 0.22 * Math.sin(a * 3 + seed) + 0.12 * Math.sin(a * 5 + seed * 2.3);
        const lx = Math.cos(a) * r * f * wob * squash;
        const lz = Math.sin(a) * r * f * wob;
        const k = i * (seg + 1) + j;
        pts[k * 3] = x + lx * cy + lz * sy;
        pts[k * 3 + 1] = y + 0.18 * (1 - f * f);
        pts[k * 3 + 2] = z - lx * sy + lz * cy;
        co[k * 4] = lx + seed * 7.1;
        co[k * 4 + 1] = lz + seed * 3.7;
        co[k * 4 + 2] = 1 - f * f * f;
        co[k * 4 + 3] = heat + (1 - f) * 0.2;
      }
    }
    return this.grid(rings + 1, seg + 1, pts, co);
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aLava', new THREE.Float32BufferAttribute(this.lava, 4));
    if (this.rad.length > 0) g.setAttribute('aRad', new THREE.Float32BufferAttribute(Array.from({ length: this.pos.length }, (_, k) => this.rad[k] ?? 0), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.idx), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /** Build a static mesh under the runtime root and hand back the mesh (null when nothing was added). The caller owns its geometry. */
  mesh(ctx: BuildContext, name: string, kind: LavaKind): THREE.Mesh | null {
    const geo = this.build();
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, lavaMaterial(ctx, kind));
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    ctx.root.add(mesh);
    return mesh;
  }
}

/** A set of lava batches (one per kind) for one area: `flush` builds the meshes and registers their disposal. */
export class LavaSet {
  private readonly map = new Map<LavaKind, LavaBatch>();

  constructor(private readonly ctx: BuildContext, private readonly area: string) {}

  of(kind: LavaKind): LavaBatch {
    let b = this.map.get(kind);
    if (!b) { b = new LavaBatch(); this.map.set(kind, b); }
    return b;
  }

  flush(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const [kind, b] of this.map) {
      const mesh = b.mesh(this.ctx, `caldera:magma:${this.area}:${kind}`, kind);
      if (mesh) meshes.push(mesh);
    }
    this.map.clear();
    if (meshes.length > 0) {
      this.ctx.addDynamic({
        update(): void {},
        dispose(): void { for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); } },
      });
    }
    return meshes;
  }
}

export interface CrackOptions {
  /** Half width at the root (m) and total length (m). */
  width: number;
  length: number;
  /** Heading of the crack in plan (radians, 0 = +x). */
  heading: number;
  heat: number;
  /** Branches that fork off the trunk. */
  branches?: number;
}

/**
 * A branching crack lying on a surface: a jagged trunk from (x, z) with a few thinner forks, every vertex at `yAt(x, z)`.
 */
export function crack(b: LavaBatch, x: number, z: number, yAt: (x: number, z: number) => number, rnd: () => number, o: CrackOptions): void {
  const walk = (sx: number, sz: number, heading: number, length: number, width: number, depth: number): void => {
    // (the lean presets draw longer pieces still: the cracks are the same cracks, less finely jagged)
    const coarse = rockCoarseness();
    const steps = Math.max(3, Math.round(length / (1.75 * coarse * (coarse > 1.85 ? 1.38 : 1))));
    const rows: LavaRow[] = [];
    let px = sx;
    let pz = sz;
    let h = heading;
    let along = rnd() * 40;
    const forks: Array<[number, number, number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const w = width * (1 - 0.82 * t) * (0.7 + rnd() * 0.6);
      rows.push({ x: px, y: yAt(px, pz), z: pz, sx: -Math.sin(h) * w, sy: 0, sz: Math.cos(h) * w, along, heat: o.heat });
      if (depth === 0 && forks.length < (o.branches ?? 0) && i > 1 && i < steps - 1 && rnd() < 0.45) forks.push([px, pz, h + (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.6), t]);
      const step = length / steps;
      h += (rnd() - 0.5) * 1.15;
      h += (heading - h) * 0.3;
      px += Math.cos(h) * step;
      pz += Math.sin(h) * step;
      along += step;
    }
    b.ribbon(rows, 3, 2);
    for (const [fx, fz, fh, t] of forks) walk(fx, fz, fh, length * (0.5 - 0.25 * t), width * 0.6 * (1 - t * 0.5), depth + 1);
  };
  walk(x, z, o.heading, o.length, o.width, 0);
}
