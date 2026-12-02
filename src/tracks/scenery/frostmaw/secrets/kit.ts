/**
 * THE KIT of the Frostmaw hidden routes: what the five route builders (lock.ts, flank.ts, crevasse.ts, vault.ts, veil.ts) build with,
 * so that parts written side by side agree on the rules of the owner and of the sim.
 *
 *  1. ROOMS. frostRooms() reads the five routes OUT OF THE LAYOUT by their secret id (never by branch number), with the doorway the
 *     layout holds and the place where the centre line crosses the main loop's wall (`mouthS`, measured from the spline).
 *  2. BRIGHTNESS RULE (the owner's: THE GAME MUST BE CLEARLY VISIBLE). Every interior is a bright cyan-lit ice place, painted UNLIT
 *     (kit.emissive), so it is as bright in a cave as under the open sky and needs no lamp to be read:
 *       - the dimmest shell tint is ICE_FLOOR_LUMA (0.30) in linear luminance times its intensity, the brightest ICE_CEIL_LUMA (1.10):
 *         never darker than the fjord's own water, never a white-out that would swallow the boat;
 *       - the water edge of every route carries a lit rim and a lamp every 12 m (the lit edge markers), and a few steady cyan lights
 *         shine on the boat (the boat is a lit PBR model, the shell is not: it always reads against the pale ice);
 *       - there is NO screen overlay, NO filter, NO text and NO pulse: every light is steady and every pattern is registered below.
 *  3. THE SHELL. buildShell() sweeps a cross-section along a route: a foot under the water edge, a wall, and an arch that is closed
 *     (a cavern), slit at the crown (a crevasse: the sky shows through) or absent (an open gorge with a floor). The ceiling is at
 *     least CLEAR_H over the local water at every point of the channel, and a quad that would touch the clear volume of ANY other
 *     channel (the main under a mouth, a neighbour) is left out, so a shell opens exactly where another channel passes through it.
 *  4. GATES. A room that a catastrophe opens (the Calving Flank) is built from its own meshes (never the kit, which merges them) and
 *     is hidden until world.catastrophes[i].phase is 2.
 *  5. THE BUDGET. Static parts go through ctx.kit (merged into a few draws); the clue props are single named groups; every room is
 *     culled by distance as one object (cullAsRoom).
 *
 * Nothing here repeats faster than the registry allows: ice bands 24 m apart at 8 % contrast, ribs 64 m apart (1.95 Hz at 125 m/s),
 * tiny lamps 12 m apart (FROST_PATTERNS, registered with core/flashSafety).
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { hexToLinear, linearLuma, registerPattern } from '../../../../core/flashSafety';
import { clamp } from '../../../../core/math';
import { createTrackSample, type DoorwayDef, type TrackLayout } from '../../../../core/types';
import { FROST_ROUTE_DEFS, type FrostRouteDef, type FrostRouteKey } from '../../../layouts/frostmaw/routes';
import type { SplineNode, TrackSpline } from '../../../TrackSpline';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, PartBounds, TrackFrame } from '../../kit/types';

// ───────────────────────────── 1. rooms ─────────────────────────────

/** Everything a route's builder is told about its route. */
export interface Room {
  readonly key: FrostRouteKey;
  readonly def: FrostRouteDef;
  readonly name: string;
  /** Branch index of the route in THIS layout (found by its secret id). */
  readonly branch: number;
  readonly length: number;
  /** Doorway side in the main's wall (+1 right of travel). */
  readonly side: 1 | -1;
  /** The doorway the layout holds (the main loop's own distance). */
  readonly door: DoorwayDef;
  /** Route distance at which the centre line first lies beyond the main's wall (the mouth). */
  readonly mouthS: number;
  readonly entryMainS: number;
  readonly exitMainS: number;
  /** The catastrophe that opens it ('calving'), or null for a route that always exists. */
  readonly catastrophe: string | null;
}

/** First route distance whose centre line lies beyond the main's wall on `side` (nearest main node, 3D). */
export function mouthOf(spline: TrackSpline, branch: number, side: 1 | -1): number {
  const main = spline.samples(0);
  const route = spline.samples(branch);
  for (let i = 0; i < route.length; i += 1) {
    const n = route[i]!;
    let best = Infinity;
    let at = main[0]!;
    for (let k = 0; k < main.length; k += 2) {
      const q = main[k]!;
      const d = (q.x - n.x) ** 2 + (q.z - n.z) ** 2 + (q.y - n.y) ** 2 * 4;
      if (d < best) { best = d; at = q; }
    }
    if (((n.x - at.x) * at.rx + (n.z - at.z) * at.rz) * side > at.w) return n.s;
  }
  return Math.max(0, spline.length(branch) - 20);
}

/** The rooms `layout` has, in the order of FROST_ROUTE_DEFS. A route the layout lacks gets none (a partial test layout). */
export function frostRooms(layout: Pick<TrackLayout, 'branches'>, spline: TrackSpline): Room[] {
  const rooms: Room[] = [];
  for (const def of FROST_ROUTE_DEFS) {
    const branch = layout.branches.findIndex((b) => b.secret?.id === def.secretId);
    if (branch < 1 || branch >= spline.branchCount) continue;
    const route = layout.branches[branch]!;
    const info = spline.branchInfo(branch);
    rooms.push({
      key: def.key, def, name: def.name, branch, length: info.length, side: def.side,
      door: route.doorway ?? { s0: info.entryMainS, s1: info.entryMainS + 90, side: def.side },
      mouthS: mouthOf(spline, branch, def.side), entryMainS: info.entryMainS, exitMainS: info.exitMainS,
      catastrophe: route.catastrophe ?? null,
    });
  }
  return rooms;
}

// ───────────────────────────── 2. the numbers ─────────────────────────────

/** The least ceiling over the local water at any point of a channel, m (the rule of the course's interiors). */
export const CLEAR_H = 24;
/** Spare height the section keeps over that rule everywhere (a swell's trough, the camera's eye). */
export const CEILING_SPARE_M = 1;
/** Water may be covered by geometry this far below it (feet, decks) without counting as an intrusion, m. */
export const BELOW_WATER_OK = 1.2;
/** Metres past the water edge of a shell wall (the gap keeps the water ribbon's skirt inside the shell). */
export const WALL_GAP_M = 1.3;
/** A room is drawn up to this far from its own bounding sphere (budget), m. */
export const ROOM_CULL_M = 360;
/** Metres between the lamps on the water edge, and between the neon ribs of a shell (the registered periods). */
export const LAMP_M = 12;
export const RIB_M = 64;
/** An ice band of the shell is this long, m (two bands, one of each tint, are one registered period). */
export const BAND_M = 12;

/**
 * The paint of the ice. Linear luminance times intensity of every shell tint lies in [ICE_FLOOR_LUMA, ICE_CEIL_LUMA]: the
 * brightness floor of the course's interiors (a room is never darker than the daylit fjord it leaves). Two parities alternate every
 * BAND_M along the route (8 % apart at most: SAFE under the pattern rule), three groups climb the section (lower wall, upper wall, arch).
 */
export interface IceTint { readonly color: string; readonly intensity: number }
export const ICE_FLOOR_LUMA = 0.3;
export const ICE_CEIL_LUMA = 1.1;
export const ICE = {
  shell: [
    [{ color: '#58bfe9', intensity: 1 }, { color: '#86dcfa', intensity: 1 }, { color: '#b4f0ff', intensity: 1 }],
    [{ color: '#5bc2ec', intensity: 1 }, { color: '#8adffb', intensity: 1 }, { color: '#b9f2ff', intensity: 1 }],
  ] as const,
  /** The floor of a gorge, under the water: a deep blue-white. */
  deck: { color: '#6fd0f3', intensity: 1 } as IceTint,
  /** Lit rims and neon ribs: the brightest things in a room (tiny, thin, steady). */
  rim: { color: '#d9fbff', intensity: 2 } as IceTint,
  rib: { color: '#c8f7ff', intensity: 1.7 } as IceTint,
  lamp: { color: '#f2feff', intensity: 2.4 } as IceTint,
  /** The cracks of a clue: a blue that glows. */
  crack: { color: '#7fe6ff', intensity: 1.8 } as IceTint,
} as const;

/** Linear luminance times intensity of a tint: the number the brightness rule is stated in. */
export function tintLuma(t: IceTint): number {
  return linearLuma(hexToLinear(t.color)) * t.intensity;
}

/** Every shell tint, flat (for the brightness check). */
export const ICE_SHELL_TINTS: readonly IceTint[] = [...ICE.shell[0], ...ICE.shell[1], ICE.deck];

/** The patterns this module repeats, registered with core/flashSafety (a builder takes period and contrast from these objects). */
export const FROST_PATTERNS = {
  /** The alternating ice bands of a shell: faint, huge. */
  iceBands: registerPattern({ name: 'frost:iceBands', periodM: BAND_M * 2, scrollMps: 0, contrast: 0.08, area: 0.6 }),
  /** Neon ribs across a shell: one every 64 m, the slowest full-contrast rhythm the rule allows. */
  ribs: registerPattern({ name: 'frost:ribs', periodM: RIB_M, scrollMps: 0, contrast: 0.9, area: 0.12 }),
  /** The lamps on the water edge: tiny steady emitters every 12 m. */
  lamps: registerPattern({ name: 'frost:lamps', periodM: LAMP_M, scrollMps: 0, contrast: 0.8, area: 0.01 }),
} as const;

// ───────────────────────────── 3. clearance ─────────────────────────────

const NODE_REACH = 2.7;
const CELL = 24;
const MAX_MARGIN = 16;
const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

/** Which parts of space lie in a channel's clear volume (over its water footprint, below the water + CLEAR_H). */
export class Clearance {
  private readonly cells = new Map<number, SplineNode[]>();
  private readonly owner = new Map<SplineNode, number>();
  private readonly lengths: number[] = [];

  constructor(spline: TrackSpline) {
    for (let b = 0; b < spline.branchCount; b++) {
      this.lengths.push(spline.length(b));
      for (const node of spline.samples(b)) {
        const n = node as SplineNode;
        this.owner.set(n, b);
        const reach = n.w + MAX_MARGIN + NODE_REACH;
        for (let ix = Math.floor((n.x - reach) / CELL); ix <= Math.floor((n.x + reach) / CELL); ix++) {
          for (let iz = Math.floor((n.z - reach) / CELL); iz <= Math.floor((n.z + reach) / CELL); iz++) {
            const k = cellKey(ix, iz);
            let list = this.cells.get(k);
            if (!list) this.cells.set(k, (list = []));
            list.push(n);
          }
        }
      }
    }
  }

  private visit(x: number, z: number, margin: number, found: (waterY: number, node: SplineNode) => boolean): boolean {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    const m = Math.min(margin, MAX_MARGIN);
    for (let i = 0; i < list.length; i++) {
      const n = list[i]!;
      const dx = x - n.x;
      const dz = z - n.z;
      const reach = n.w + m + NODE_REACH;
      if (dx * dx + dz * dz > reach * reach) continue;
      const h = Math.hypot(n.tx, n.tz) || 1;
      const along = (dx * n.tx + dz * n.tz) / h;
      if (Math.abs(along) > NODE_REACH) continue;
      const u = dx * n.rx + dz * n.rz;
      if (Math.abs(u) > n.w + m) continue;
      if (found(n.y + clamp(u, -n.w, n.w) * n.bankTan + (along * n.ty) / h, n)) return true;
    }
    return false;
  }

  /**
   * True when the point lies in the clear volume of a channel OTHER than `own` near distance `s` (the stretch of `own` within `reach`
   * m of `s` is built clear of itself and is not counted; a far part of the same branch is). `clearH` is how high the volume stands.
   */
  blockedByOthers(
    x: number, y: number, z: number, margin: number, own: number, s: number, clearH = CLEAR_H, reach = 160, below = BELOW_WATER_OK,
  ): boolean {
    return this.visit(x, z, margin, (w, n) => {
      if (!(y > w - below && y < w + clearH)) return false;
      if (this.owner.get(n) !== own) return true;
      return Math.abs(n.s - s) >= reach;
    });
  }

  /** The lowest water of any channel (other than `own` near `s`) whose footprint covers (x, z); Infinity when there is none. */
  lowestOther(x: number, z: number, own: number, s: number, margin = 0): number {
    let best = Infinity;
    this.visit(x, z, margin, (w, n) => {
      if (this.owner.get(n) === own && Math.abs(n.s - s) < 160) return false;
      if (w < best) best = w;
      return false;
    });
    return best;
  }
}

// ───────────────────────────── 4. where the paint goes ─────────────────────────────

/** Where a builder's emissive geometry lands: the kit (merged, static) or the room's own meshes (gated by a catastrophe). */
export interface Sink {
  paint(tint: IceTint): GeoBuilder;
  /** A short name for tests and logs. */
  readonly kind: 'kit' | 'own';
}

export function kitSink(ctx: BuildContext, x: number, z: number): Sink {
  return { kind: 'kit', paint: (t) => ctx.kit.emissive(t.color, t.intensity, x, z) };
}

/** A sink that collects geometry per tint and turns it into plain meshes (named `<name>:<colour>`), hidden until a gate opens. */
export class OwnSink implements Sink {
  readonly kind = 'own' as const;
  private readonly builders = new Map<string, { tint: IceTint; builder: GeoBuilder }>();

  paint(t: IceTint): GeoBuilder {
    const key = `${t.color}:${t.intensity}`;
    let e = this.builders.get(key);
    if (!e) this.builders.set(key, (e = { tint: t, builder: new GeoBuilder() }));
    return e.builder;
  }

  /** The meshes (one per tint with any triangle), added to ctx.root; geometries are returned to the owner for disposal. */
  meshes(ctx: BuildContext, name: string, own: Owned): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const { tint, builder } of this.builders.values()) {
      if (builder.triangleCount === 0) continue;
      const geometry = builder.build(false);
      const mesh = new THREE.Mesh(geometry, ctx.materials.emissive(tint.color, tint.intensity));
      mesh.name = `${name}:${tint.color}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.noMerge = true;
      mesh.userData.nonSolid = true;
      own.mesh(mesh, ctx.root);
      out.push(mesh);
    }
    for (const e of this.builders.values()) e.builder.clear();
    return out;
  }
}

/** Disposal bookkeeping of everything a room creates outside the SceneKit. */
export class Owned {
  readonly objects: THREE.Object3D[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  mesh<T extends THREE.Mesh>(m: T, parent: THREE.Object3D): T {
    parent.add(m);
    this.objects.push(m);
    this.geometries.push(m.geometry);
    return m;
  }

  /** An fx object (its geometry and material belong to the fx library). */
  fx<T extends THREE.Object3D>(o: T, parent: THREE.Object3D): T {
    parent.add(o);
    this.objects.push(o);
    return o;
  }

  group<T extends THREE.Group>(g: T, parent: THREE.Object3D): T {
    parent.add(g);
    this.objects.push(g);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) this.geometries.push(m.geometry);
    });
    return g;
  }

  dispose(): void {
    for (const o of this.objects) o.removeFromParent();
    for (const g of this.geometries) g.dispose();
    this.objects.length = 0;
    this.geometries.length = 0;
  }
}

// ───────────────────────────── 5. the cross-section ─────────────────────────────

export interface ShellProfile {
  /** Crown of the ceiling over the CENTRE-line water, m (lifted where the bank or the clear rule needs more). */
  crownH: number;
  /** Where the wall turns into the arch, as a share of the climb from the edge water to the crown. */
  spring: number;
  /** Clear width between the water edge and the wall, m. */
  gap: number;
  /** Superellipse exponent of the arch (2 round, 4 boxy). */
  squareness: number;
  /** 1 a closed ceiling; below it the arch stops short and leaves a slit at the crown (the sky shows); 0 no arch at all. */
  closure: number;
  /** A gorge: an open channel with a floor under the water, no arch. */
  floor: boolean;
  /** Depth of the floor under the local water, m. */
  floorDepth: number;
}

export const SHELL: Readonly<ShellProfile> = {
  crownH: 34, spring: 0.55, gap: WALL_GAP_M, squareness: 2.6, closure: 1, floor: false, floorDepth: 3.2,
};

export interface SectionVertex {
  /** Lateral offset from the centre line, m (+ right). */
  u: number;
  /** Height over the CENTRE-line water, m. */
  h: number;
  /** 0 lower wall, 1 upper wall, 2 arch, 3 deck (a gorge's floor and feet): the paint group. */
  group: 0 | 1 | 2 | 3;
}

export interface Section {
  readonly verts: SectionVertex[];
  /** Index of the column after which a slit is open (the arch stopped short), or -1. */
  readonly slitAfter: number;
  /** Lowest ceiling over the LOCAL water at |u| <= hw, m; Infinity when no arch reaches the channel. */
  readonly minCeilingM: number;
}

/**
 * The section at a station of half width `hw` and bank `bankTan`: from the left foot up the left wall, over the arch, and down the
 * right wall (a closed hall, a slit crevasse) - or, for a gorge (`floor`), from the right wall top down to the floor and up the left.
 * Every arch vertex over the channel is at least CLEAR_H + CEILING_SPARE_M over the local water. The same vertex count at every station.
 */
export function crossSection(hw: number, bankTan: number, p: Readonly<ShellProfile>, segs: number): Section {
  const W = hw + Math.max(1, p.gap);
  const need = (u: number): number => u * bankTan + CLEAR_H + CEILING_SPARE_M;
  const crown = Math.max(p.crownH, hw * Math.abs(bankTan) + CLEAR_H + CEILING_SPARE_M + 2);
  const n = clamp(p.squareness, 2, 8);
  let minCeilingM = Infinity;
  if (p.floor) {
    const top = Math.max(p.crownH, 8);
    const half = (side: -1 | 1): SectionVertex[] => {
      const edge = side * hw * bankTan;
      return [
        { u: side * W, h: edge + top, group: 2 },
        { u: side * W, h: edge + top * 0.62, group: 1 },
        { u: side * W, h: edge + top * 0.3, group: 1 },
        { u: side * W, h: edge - 0.5, group: 0 },
        { u: side * (hw - 0.3), h: edge - 2.4, group: 3 },
      ];
    };
    const floorPts: SectionVertex[] = [];
    for (let k = 1; k <= 2; k++) {
      const u = hw - (2 * hw * k) / 3;
      floorPts.push({ u, h: u * bankTan - p.floorDepth, group: 3 });
    }
    // right top down to the right foot, across the floor to the left foot, up the left wall
    return { verts: [...half(1), ...floorPts, ...half(-1).reverse()], slitAfter: -1, minCeilingM };
  }
  const left: SectionVertex[] = [];
  const right: SectionVertex[] = [];
  const closure = clamp(p.closure, 0, 1);
  for (const side of [-1, 1] as const) {
    const edge = side * hw * bankTan;
    const spring = edge + clamp(p.spring, 0.2, 0.95) * (crown - edge);
    const half: SectionVertex[] = [
      { u: side * (hw - 0.3), h: edge - 2.4, group: 0 },
      { u: side * W, h: edge - 0.5, group: 0 },
      { u: side * W, h: edge - 0.5 + (spring - edge + 0.5) / 3, group: 0 },
      { u: side * W, h: edge - 0.5 + (2 * (spring - edge + 0.5)) / 3, group: 1 },
      { u: side * W, h: spring, group: 1 },
    ];
    if (closure > 0.01) {
      const ux: number[] = [];
      for (let k = 1; k <= segs; k++) ux.push(W * Math.pow(Math.cos((k / segs) * closure * (Math.PI / 2)), 2 / n));
      // one arch vertex stands exactly on the channel edge
      if (ux[0]! > hw && ux[ux.length - 1]! < hw) {
        let snap = 0;
        for (let k = 1; k < ux.length; k++) if (Math.abs(ux[k]! - hw) < Math.abs(ux[snap]! - hw)) snap = k;
        ux[snap] = hw;
      }
      for (const x of ux) {
        const f = Math.min(1, x / W);
        let h = spring + (crown - spring) * Math.pow(Math.max(0, 1 - Math.pow(f, n)), 1 / n);
        if (x <= hw + 1e-6) {
          h = Math.max(h, need(side * x));
          minCeilingM = Math.min(minCeilingM, h - side * x * bankTan);
        }
        half.push({ u: side * x, h, group: 2 });
      }
    }
    (side < 0 ? left : right).push(...half);
  }
  right.reverse();
  // the two arches meet at the crown when it is closed (the crown vertex is shared), else they leave a slit
  const closed = closure >= 0.999;
  if (closed) right.shift();
  return { verts: [...left, ...right], slitAfter: closed ? -1 : left.length - 1, minCeilingM };
}

// ───────────────────────────── 6. sweeping it along a route ─────────────────────────────

const qualityStep = (ctx: BuildContext): number => {
  const q = ctx.q.quality;
  return q === 'ultra' ? 6 : q === 'high' ? 8 : 12;
};
const archSegs = (ctx: BuildContext): number => Math.max(8, Math.round(16 * ctx.q.detail));

export function span(a: number, b: number, step: number): number[] {
  const out: number[] = [];
  if (b < a) return out;
  const n = Math.max(1, Math.ceil((b - a) / step));
  for (let i = 0; i <= n; i++) out.push(a + ((b - a) * i) / n);
  return out;
}

export interface ShellOptions {
  /** Mesh/stat name. */
  name: string;
  s0?: number;
  s1?: number;
  profile?: Partial<ShellProfile> | ((s: number, hw: number) => Partial<ShellProfile>);
  /** Neon ribs every RIB_M (default true). */
  ribs?: boolean;
  /** How far under another channel's water a quad still counts as inside it, m (a gorge's floor under the main: 8). */
  below?: number;
}

export interface ShellStats {
  triangles: number;
  rows: number;
  /** Lowest ceiling over the local water among the stations, m (Infinity when no station has a ceiling over its channel). */
  minCeilingM: number;
  /** The route-distance range the shell covers. */
  s0: number;
  s1: number;
}

interface Row {
  s: number;
  cx: number; cy: number; cz: number;
  rx: number; rz: number;
  hw: number;
  bank: number;
  section: Section;
}

function rowAt(ctx: BuildContext, branch: number, s: number, profile: ShellOptions['profile'], segs: number): Row {
  const q = createTrackSample();
  ctx.spline.sampleAt(branch, s, 0, q);
  const given = typeof profile === 'function' ? profile(s, q.halfWidth) : profile ?? {};
  return {
    s, cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, hw: q.halfWidth, bank: q.bankTan,
    section: crossSection(q.halfWidth, q.bankTan, { ...SHELL, ...given }, segs),
  };
}

/** Sweep the shell of a route into `sink`: banded ice, with neon ribs. Quads that touch another channel's clear volume are left out. */
export function buildShell(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, opt: ShellOptions): ShellStats {
  const s0 = clamp(opt.s0 ?? 0, 0, room.length);
  const s1 = clamp(opt.s1 ?? room.length, s0, room.length);
  const segs = archSegs(ctx);
  const step = Math.min(qualityStep(ctx), BAND_M);
  const rows = span(s0, s1, step).map((s) => rowAt(ctx, room.branch, s, opt.profile, segs));
  const stats: ShellStats = { triangles: 0, rows: rows.length, minCeilingM: Infinity, s0, s1 };
  if (rows.length < 2) return stats;
  for (const r of rows) stats.minCeilingM = Math.min(stats.minCeilingM, r.section.minCeilingM);
  const cols = rows[0]!.section.verts.length;
  const margin = clamp(step * 0.75 + 1, 2, MAX_MARGIN);
  const pts = new Float32Array(rows.length * cols * 3);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    for (let j = 0; j < cols; j++) {
      const v = r.section.verts[j]!;
      const k = (i * cols + j) * 3;
      pts[k] = r.cx + r.rx * v.u;
      pts[k + 1] = r.cy + v.h;
      pts[k + 2] = r.cz + r.rz * v.u;
    }
  }
  const blockedAt = (i: number, j: number): boolean => {
    const k = (Math.min(i, rows.length - 1) * cols + Math.min(j, cols - 1)) * 3;
    return clear.blockedByOthers(
      pts[k]!, pts[k + 1]!, pts[k + 2]!, margin, room.branch, rows[Math.min(i, rows.length - 1)]!.s, CLEAR_H, 160, opt.below ?? BELOW_WATER_OK,
    );
  };
  const slit = rows[0]!.section.slitAfter;
  const skip = (r0: number, c0: number) => (row: number, col: number): boolean => {
    const i = r0 + row;
    const j = c0 + col;
    if (j === slit) return true;
    return blockedAt(i, j) || blockedAt(i + 1, j) || blockedAt(i, j + 1) || blockedAt(i + 1, j + 1);
  };
  // column runs of one paint group (extended by one column so neighbouring runs share their edge)
  const groups = rows[0]!.section.verts.map((v) => v.group);
  const runs: Array<[number, number, 0 | 1 | 2 | 3]> = [];
  for (let j = 0; j < cols; j++) {
    const last = runs[runs.length - 1];
    if (last && last[2] === groups[j]) last[1] = j;
    else runs.push([j, j, groups[j]!]);
  }
  // row runs of one band parity (the segment between row i and i + 1)
  const parity = (i: number): number => Math.floor((rows[i]!.s + rows[i + 1]!.s) / 2 / BAND_M) & 1;
  const bands: Array<[number, number, number]> = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    const last = bands[bands.length - 1];
    if (last && last[2] === parity(i)) last[1] = i + 1;
    else bands.push([i, i + 1, parity(i)]);
  }
  for (const [r0, r1, par] of bands) {
    for (const [c0, c1, grp] of runs) {
      const c1e = Math.min(cols - 1, c1 + 1);
      const nr = r1 - r0 + 1;
      const nc = c1e - c0 + 1;
      if (nc < 2) continue;
      const sub = new Float32Array(nr * nc * 3);
      for (let i = 0; i < nr; i++) {
        for (let j = 0; j < nc; j++) {
          const from = ((r0 + i) * cols + (c0 + j)) * 3;
          const to = (i * nc + j) * 3;
          sub[to] = pts[from]!; sub[to + 1] = pts[from + 1]!; sub[to + 2] = pts[from + 2]!;
        }
      }
      const tint = grp === 3 ? ICE.deck : ICE.shell[par]![grp]!;
      const b = sink.paint(tint);
      const before = b.triangleCount;
      b.grid(nr, nc, sub, { flip: true, skipQuad: skip(r0, c0) });
      stats.triangles += b.triangleCount - before;
    }
  }
  if (opt.ribs !== false) stats.triangles += addRibs(ctx, clear, room, sink, opt, margin, s0, s1, segs);
  return stats;
}

/** Neon ribs that hug the shell every RIB_M: a thin band across the section, set 0.4 m in. Returns the triangles added. */
function addRibs(
  ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, opt: ShellOptions, margin: number, s0: number, s1: number, segs: number,
): number {
  const b = sink.paint(ICE.rib);
  const before = b.triangleCount;
  const lift = 0.4;
  for (let s = s0 + RIB_M * 0.5; s < s1 - 4; s += RIB_M) {
    const pair = [s - 0.9, s + 0.9].map((row) => rowAt(ctx, room.branch, row, opt.profile, segs));
    const cols = pair[0]!.section.verts.length;
    const mid = pair.map((r) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of r.section.verts) { lo = Math.min(lo, v.h); hi = Math.max(hi, v.h); }
      return lo + 0.45 * (hi - lo);
    });
    // the wall and the arch, without the foot and the first wall step (a gorge: the walls only)
    const first = 2;
    const last = cols - 3;
    const nc = last - first + 1;
    if (nc < 2) continue;
    const pts = new Float32Array(2 * nc * 3);
    for (let i = 0; i < 2; i++) {
      const r = pair[i]!;
      for (let j = 0; j < nc; j++) {
        const v = r.section.verts[first + j]!;
        const dx = -v.u;
        const dy = mid[i]! - v.h;
        const len = Math.hypot(dx, dy) || 1;
        const u = v.u + (dx / len) * lift;
        const h = v.h + (dy / len) * lift;
        const k = (i * nc + j) * 3;
        pts[k] = r.cx + r.rx * u; pts[k + 1] = r.cy + h; pts[k + 2] = r.cz + r.rz * u;
      }
    }
    const slit = pair[0]!.section.slitAfter - first;
    b.grid(2, nc, pts, {
      flip: true,
      skipQuad: (_row, col) => {
        if (col === slit) return true;
        for (let c = col; c <= col + 1; c++) for (let i = 0; i < 2; i++) {
          const k = (i * nc + Math.min(c, nc - 1)) * 3;
          if (clear.blockedByOthers(pts[k]!, pts[k + 1]!, pts[k + 2]!, margin, room.branch, s)) return true;
        }
        return false;
      },
    });
  }
  return b.triangleCount - before;
}

// ───────────────────────────── 7. the lit edge markers ─────────────────────────────

export interface EdgeOptions {
  s0?: number;
  s1?: number;
  /** Metres between the rim's rows (a chord on an R56 bend cuts in 0.07 m at 5 m). */
  step?: number;
}

/**
 * LIT EDGE MARKERS on every route: a glowing rim, a hand high, standing just inside the water edge on both sides (a strip 0.15..1.1 m
 * over the edge water, so it reads against the dark water and the paler bank), and a small lamp every LAMP_M. Quads and lamps in the
 * clear volume of another channel are left out. Returns the number of lamps.
 */
export function buildEdges(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, opt: EdgeOptions = {}): number {
  const s0 = clamp(opt.s0 ?? 0, 0, room.length);
  const s1 = clamp(opt.s1 ?? room.length, s0, room.length);
  const stations = span(s0, s1, Math.min(opt.step ?? 5, 5));
  const q = createTrackSample();
  const rim = sink.paint(ICE.rim);
  const lampBuilder = sink.paint(ICE.lamp);
  let lamps = 0;
  const blocked = (x: number, y: number, z: number, s: number, margin: number): boolean => clear.blockedByOthers(x, y, z, margin, room.branch, s);
  for (const side of [-1, 1] as const) {
    const pts = new Float32Array(stations.length * 2 * 3);
    const sAt: number[] = [];
    for (let i = 0; i < stations.length; i++) {
      ctx.spline.sampleAt(room.branch, stations[i]!, 0, q);
      const u = side * (q.halfWidth - 0.04);
      const edge = side * q.halfWidth * q.bankTan;
      for (let c = 0; c < 2; c++) {
        const k = (i * 2 + c) * 3;
        pts[k] = q.cx + q.rx * u;
        pts[k + 1] = q.cy + edge + (c === 0 ? 0.15 : 1.1);
        pts[k + 2] = q.cz + q.rz * u;
      }
      sAt.push(stations[i]!);
    }
    rim.grid(stations.length, 2, pts, {
      flip: side < 0,
      skipQuad: (row) => {
        for (let r = row; r <= row + 1; r++) for (let c = 0; c < 2; c++) {
          const k = (Math.min(r, stations.length - 1) * 2 + c) * 3;
          if (blocked(pts[k]!, pts[k + 1]!, pts[k + 2]!, sAt[Math.min(r, sAt.length - 1)]!, 1.5)) return true;
        }
        return false;
      },
    });
    // the lamps: a small bright block on the bank, one every LAMP_M
    for (let s = s0 + LAMP_M * 0.5; s < s1; s += LAMP_M) {
      ctx.spline.sampleAt(room.branch, s, 0, q);
      const u = side * (q.halfWidth + 0.35);
      const x = q.cx + q.rx * u;
      const z = q.cz + q.rz * u;
      const y = q.cy + side * q.halfWidth * q.bankTan + 1.5;
      if (blocked(x, y, z, s, 1.5)) continue;
      lampBuilder.box(xf(x, y, z, 0.5, 0.9, 0.5, Math.atan2(q.tx, q.tz)));
      lamps++;
    }
  }
  return lamps;
}

// ───────────────────────────── 8. lights, gates, culling, props ─────────────────────────────

/** Steady cyan lights over the water of a route (the pool lights the nearest few of everything), `count` at even fractions of s0..s1. */
export function addLights(
  ctx: BuildContext, room: Room, count: number, opt: { s0?: number; s1?: number; height?: number; color?: string; intensity?: number; distance?: number; gate?: Gate | null } = {},
): void {
  const s0 = opt.s0 ?? 0;
  const s1 = opt.s1 ?? room.length;
  const f = {} as TrackFrame;
  for (let i = 0; i < count; i++) {
    ctx.frame(room.branch, s0 + ((s1 - s0) * (i + 0.5)) / count, 0, opt.height ?? 10, f);
    const gate = opt.gate;
    ctx.lights.add({
      x: f.x, y: f.y, z: f.z, color: opt.color ?? '#9be8ff', intensity: opt.intensity ?? 1500, distance: opt.distance ?? 90,
      ...(gate ? { pulse: () => (gate.open ? 1 : 0) } : {}),
    });
  }
}

/** Is a route's catastrophe over? Hides what it watches until world.catastrophes[i].phase is 2 (no world, as in a menu, is closed). */
export interface Gate {
  readonly catastrophe: string | null;
  readonly open: boolean;
  watch(objects: readonly THREE.Object3D[]): void;
}

class GateImpl implements Gate {
  open: boolean;
  private readonly watched: THREE.Object3D[] = [];
  constructor(readonly catastrophe: string | null) { this.open = catastrophe === null; }
  watch(objects: readonly THREE.Object3D[]): void {
    if (this.catastrophe === null) return;
    for (const o of objects) {
      if (o.userData.alwaysVisible === true) continue;
      this.watched.push(o);
      o.visible = this.open;
    }
  }
  set(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    for (const o of this.watched) o.visible = open;
  }
}

const OPEN_GATE = new GateImpl(null);
const gates = new WeakMap<object, Map<string, GateImpl>>();

/** The gate of `room`: one per catastrophe per runtime. A room without a catastrophe has an always-open gate. */
export function roomGate(ctx: BuildContext, room: { readonly catastrophe: string | null }): Gate {
  const id = room.catastrophe;
  if (id === null) return OPEN_GATE;
  let map = gates.get(ctx.root);
  if (!map) gates.set(ctx.root, (map = new Map()));
  let gate = map.get(id);
  if (!gate) {
    const made = new GateImpl(id);
    map.set(id, (gate = made));
    const index = ctx.layout.catastrophes.findIndex((c) => c.id === id);
    ctx.addDynamic({
      update(_dt: number, _time: number, _camera: THREE.Camera, world: WorldState | null): void {
        made.set(index >= 0 && world !== null && world.catastrophes[index]?.phase === 2);
      },
      dispose(): void { map?.delete(id); },
    });
  }
  return gate;
}

/** Cull `owned` objects by distance as one room (budget PartBounds). null when there is nothing to cull. */
export function cullAsRoom(ctx: BuildContext, owned: Owned, cullDist: number = ROOM_CULL_M): PartBounds | null {
  const objects: THREE.Mesh[] = [];
  for (const root of owned.objects) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) objects.push(mesh);
    });
  }
  if (objects.length === 0) return null;
  ctx.root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const one = new THREE.Box3();
  for (const o of objects) {
    one.setFromObject(o);
    if (!one.isEmpty()) box.union(one);
  }
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const bounds: PartBounds = { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius + 2, cullDist, objects };
  const part: DynamicPart = { update(): void {}, dispose(): void { owned.dispose(); }, bounds };
  ctx.addDynamic(part);
  return bounds;
}

/** A named clue prop: one group, one mesh per (geometry, material). Everything solid keeps `noMerge` so its name survives the budget pass. */
export function makeProp(
  name: string, parts: ReadonlyArray<{ builder: GeoBuilder; material: THREE.Material; terrain?: boolean }>,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  parts.forEach((p, i) => {
    if (p.builder.triangleCount === 0) return;
    const mesh = new THREE.Mesh(p.builder.build(p.terrain === true), p.material);
    mesh.name = `${name}:${i}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noMerge = true;
    mesh.userData.nonSolid = true;
    group.add(mesh);
  });
  group.userData.alwaysVisible = true;
  return group;
}

/** A frame on the main loop at distance s, lateral u, height h over the surface there. */
export function mainFrame(ctx: BuildContext, s: number, u: number, h = 0): TrackFrame {
  return ctx.frame(0, s, u, h, {} as TrackFrame);
}

// ───────────────────────────── 9. shared state and the builder signature ─────────────────────────────

/** What the five builders share inside one runtime: the clearance index (built once). */
export interface Shared { readonly clear: Clearance }

const sharedByKit = new WeakMap<object, Shared>();

export function sharedOf(ctx: BuildContext): Shared {
  let s = sharedByKit.get(ctx.kit);
  if (!s) sharedByKit.set(ctx.kit, (s = { clear: new Clearance(ctx.spline) }));
  return s;
}

export type RoomBuilder = (ctx: BuildContext, room: Room, shared: Shared) => void;

/** The surface point on the main's wall side at distance s, `past` m beyond the water edge, `h` up. */
export function wallFrame(ctx: BuildContext, room: Room, s: number, past: number, h: number): TrackFrame {
  const hw = ctx.frame(0, s, 0, 0, {} as TrackFrame).halfWidth;
  return ctx.frame(0, s, room.side * (hw + past), h, {} as TrackFrame);
}

/** Where the route's centre line first lies beyond the main's wall, as a distance on the main (the doorway's own `first`). */
export function crossingS(room: Room): number {
  return room.door.s0 + 30;
}
