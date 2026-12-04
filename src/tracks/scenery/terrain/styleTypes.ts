/**
 * Terrain style contracts. A track style (solarisStyle.ts / ironvaleStyle.ts) is DATA + small functions
 * that map (branch, s, side) to wall profiles, floor kinds, skip ranges, tunnel looks and backdrops.
 *
 * Wall profile (`WallSpec`), measured outward from the channel edge (d) and up from the local edge water (h):
 *   rise   cliff / retaining wall to a crest `H` metres above the CENTRE-line water, then a plateau and a
 *          falloff to far land. Strata ledges, lean (negative = overhanging faces above ledges), noise.
 *   drop   the water sits on a ledge / aqueduct: a short coping, then a masonry face down to `groundY`
 *          (absolute), an apron and the seabed/ground sinking away.
 *   shelf  the seabed continues outward (open sea: H < 0) or shelves up into a beach and low land (H > 0).
 *   ramp   a submerged sill joining two channels: the bed eases from this edge's depth to `rampTo` over `reach` metres
 *          (the gap to the other channel), then dives under the other channel's floor (alt-line mouths).
 * Two specs plus a `mix` blend node by node, so profile kinds change smoothly along s with identical topology.
 */
import type * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import type { QualityPreset, TrackLayout, TunnelDef, WallKind } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { BuildContext } from '../kit/types';

export type WallType = 'rise' | 'drop' | 'shelf' | 'ramp';

export interface WallSpec {
  type: WallType;
  /** rise: crest above the centre-line water (m). shelf: land height above the centre-line water (negative = open sea). */
  H: number;
  /** drop: absolute y of the ground the aqueduct/ledge stands on. */
  groundY: number;
  /** shelf: width over which the ground rises from the water to `H` (m); 0 = derived from the depth. ramp: the gap (m). */
  reach: number;
  /** ramp: seabed depth (m under the water) the sill reaches at `reach`, normally the other channel's floor-edge depth. */
  rampTo: number;
  /** shelf: the bed stays level at the edge depth for this many metres before it shoals (the alt channel's mouth lies in it). */
  flat: number;
  /** Outward lean of faces (tan); negative values overhang above the ledges. */
  lean: number;
  /** Mean ledge run between strata faces (m). */
  ledge: number;
  /** Noise displacement amplitude (m). */
  rough: number;
  /** Plateau width beyond the crest (m). */
  plateau: number;
  /** Length over which the far land falls away (m) and how far it falls relative to the crest (m). */
  fall: number;
  fallDrop: number;
  /** Rolling amplitude of the far land (m). */
  hill: number;
  /** drop: outward batter of the masonry face (m per m of drop). */
  batter: number;
  /** 0..1 variation of stratum thickness. */
  uneven: number;
  /** rise: how steeply a ledge's run climbs, metres per metre (default 0.12, a flat shelf that catches the light as a level line). */
  tread?: number;
  material: MaterialKind;
  /** Material from stratum index `upperFrom` upward (and the far land). Equal to `material` for one kind. */
  upperMaterial: MaterialKind;
  upperFrom: number;
  /** Material of the outer land (columns past the crest: plateau, fall-away); absent = the upper material. */
  landMaterial?: MaterialKind;
  /**
   * ADDITIVE, opt-in: the ribbon ends in a steep face of rock dropping far under the ground (the last column) instead of settling
   * onto the land function 90 m further out. For channels that lie beside or above one another: those far heights are squeezed up
   * against them as blades, and where the far end is cut away over lower water the ribbon's edge hangs with sky beneath it.
   */
  shortSkirt?: boolean;
  /**
   * ADDITIVE, opt-in (rise walls): the strata are broken into blocks a couple of dozen metres long, each shifted up or down by up to
   * half of this and standing out or back by as much, so no ledge runs ruler-straight along a cliff. The crest and foot stay put.
   */
  faults?: number;
}

export interface WallBlend {
  a: WallSpec;
  b: WallSpec;
  /** 0 -> a, 1 -> b. */
  mix: number;
  /**
   * Optional third profile blended on top: result = lerp(lerp(a, b, mix), c, softMix). Styles use it to keep 'hard'
   * rows exactly on their hard profile (softMix = 0) while soft / open rows fade to a shore profile.
   */
  c?: WallSpec;
  softMix?: number;
}

export interface FloorSpec {
  material: MaterialKind;
  /** Fraction of the centre-line depth remaining at the channel edge (dish). 1 = flat. */
  edge: number;
  ripple: number;
}

/** Everything the style may look at for one (station, side). */
export interface WallQuery {
  branch: number;
  s: number;
  mainS: number;
  side: -1 | 1;
  hw: number;
  /** Centre-line water elevation and the water elevation at this side's channel edge. */
  cy: number;
  yEdge: number;
  depth: number;
  wall: WallKind;
  slope: number;
  /** Absolute sea / land reference of the style. */
  seaLevel: number;
  /** Fraction (0..1) of rows within ~+-50 m whose wall kind is 'soft' or 'open' / is 'open' (smoothed, no hard steps). */
  soft: number;
  open: number;
  /** Distance to the next/previous change of wall kind is not needed: use these smooth weights for hand-overs. */
}

export interface FloorQuery { branch: number; s: number; mainS: number; hw: number; cy: number; depth: number; wall: WallKind }

export interface TunnelStyle {
  material: MaterialKind;
  floorMaterial: MaterialKind;
  /** Opt-in: the material of the exterior skin and the portal lips when it differs from the interior (default `material`). */
  skinMaterial?: MaterialKind;
  /** Where the vault starts, as a fraction of the roof height (walls below it are vertical). */
  spring: number;
  /** Roof/wall noise amplitude (m); the roof never drops below 0.9 x the nominal height at the centre-line. */
  rough: number;
  /** 'vault' = straight walls + elliptical vault, 'round' = circular pipe, 'rock' = irregular cave. */
  shape: 'vault' | 'round' | 'rock';
  /** Build a thin exterior skin (3.5 m outward, facing out) so the shell is closed from above and from gaps in the cliff. */
  exterior: boolean;
  /** The tube hangs over another channel's water (the penstock over the chute): its skin is not culled by that channel's footprint. */
  stacked?: boolean;
  /**
   * Keep this tunnel's air (its water up to its roof) free of the WALLS of sections that lie BELOW it: a cliff of another stretch
   * that climbs through the inside of the cave is culled, like a wall standing in another channel's water. For a tunnel that
   * passes through the face of a lower section (a spiral over its own exit canyon); off by default (a tunnel is otherwise
   * ignored by the culling and the trenching of terrain around it).
   */
  clearAir?: boolean;
  /**
   * A sector module draws this shell itself (Synesthesia's wide Kaleidoscope Vortex): no generic shell geometry is built.
   * The tunnel still gets its TunnelShellInfo, and the generic walls still stop in its rows.
   */
  custom?: boolean;
}

export interface SkylightSpec {
  tunnel: number; // index into layout.tunnels
  /** Position inside the tunnel. */
  s: number;
  u: number;
  radius: number;
  /** Clifftop opening height above the roof (m). */
  rise: number;
}

/**
 * Main-line (or branch) distance range on one side (0 = both) where the generic wall is omitted. `whole` (opt-in): the land beyond the
 * wall's crest and its fall-away go too, not just the face (a side that runs out into another channel's open water).
 */
export interface SkipRange { branch: number; s0: number; s1: number; side: -1 | 0 | 1; whole?: boolean }

export interface BackdropSpec {
  kind: 'islands' | 'ring';
  material: MaterialKind;
  accent: MaterialKind;
  /** Peak height range above the base level (m). */
  minH: number;
  maxH: number;
  /** Distance range from the course for islands / ring inner margin. */
  near: number;
  far: number;
  count: number;
}

export interface TerrainStyle {
  /** Distance (m) over which a soft / open row fades from the hard design (default 44; hard rows are never softened). */
  readonly softBlend?: number;
  /**
   * Optional per-row seabed depth override for open sections the layout gives a deep floor (e.g. the Solaris Grotto exit
   * flume): returns the depth (m under the local water) at `s` of a branch of length `length`.
   */
  depthAt?(layout: TrackLayout, branch: number, s: number, length: number, depth: number): number;
  readonly seaLevel: number;
  /**
   * Opt-in: the course's own materials for some terrain kinds, used for everything built with those kinds in this course's
   * runtime (the terrain pass disposes them with the runtime). Absent: every kind is the material library's.
   */
  materials?(): Partial<Record<MaterialKind, THREE.Material>>;
  /** Absolute y of an open water plane that lies under raised channels (Solaris' sea); absent when there is none (Ironvale). */
  readonly seaSurface?: number;
  /**
   * Absolute elevation of the surrounding land at (x, z); `dist` = metres to the nearest channel edge, `inside` = 0..1 inside the closed main loop (the infield). Wall profiles settle
   * onto it at their far end; with `fill` the far-field pass also meshes it (mountains, plateaus) under/around the course.
   */
  land(x: number, z: number, dist: number, inside: number): number;
  /** Mesh the land function as a continuous heightfield (Ironvale: closes the canyon; Solaris: false, the sea is below). */
  readonly fill: boolean;
  /** With `fill`: mesh the land everywhere ('all', Ironvale) or only inside the closed main loop ('inside': the Solaris infield island). */
  readonly fillRegion?: 'all' | 'inside';
  wall(q: WallQuery, out: WallBlend): void;
  floor(q: FloorQuery): FloorSpec;
  /**
   * True for rows of a branch that does not exist yet (Solaris' Breakwater Leap before the Lap-2 barge drop) where it overlaps
   * another channel: no floor, wall, skirt or footprint is built there, so nothing stands in the other channel's water. The sector
   * module that owns that stretch builds its own (catastrophe-gated) body.
   */
  omitRow?(branch: number, s: number): boolean;
  /**
   * ADDITIVE: true where one side of a branch's channel gets no wall and no land behind it, because that side lies in another
   * channel's water (a side route leaving or rejoining through it). The floor and the footprint stay.
   */
  sideOpen?(branch: number, s: number, side: -1 | 1): boolean;
  /** ADDITIVE: true for a point where a tunnel's shell is cut open (a doorway through its wall): quads centred there are left out. */
  shellOpen?(x: number, y: number, z: number): boolean;
  /** False where a channel's floor must not get a mirrored underside / outer skirt although it is over lower ground (alt-line mouths). */
  undersideAt?(branch: number, s: number): boolean;
  /**
   * Opt-in: how many of the outermost land columns of the wall are not drawn along the interval starting at `s` (0 = all of
   * them are; 1 = the long apron out to the far field). Beside a raised or neighbouring route such a column is carved down under
   * that channel, or stands up behind its own hill, and shows as a long thin sail or a flat wing in the sky.
   */
  skirtless?(branch: number, side: -1 | 1, s: number): number;
  /**
   * Opt-in: true for a point inside a hollow the course builds for itself (the air of a cave hall). A wall quad that passes
   * through one is not drawn above the foot of the wall, or the land of a bend's inner side folds back into the hall as flat
   * sheets and beams. Called after `prepare`.
   */
  hollow?(x: number, y: number, z: number): boolean;
  /** Called once per terrain build, before anything else: styles that need the layout / spline (alt-line mouths) read it here. */
  prepare?(layout: TrackLayout, spline: TrackSpline): void;
  /**
   * Opt-in (high and above): finer relief on some wall faces. Where `split` answers more than 1 for the interval starting at `s`,
   * the face (water to crest) is drawn with that many rows per interval and each vertex pushed AWAY from the channel by `offset`
   * metres (never negative: the channel is never narrowed). The ground index follows the finer face; the cover index and the land
   * past the crest keep the plain one.
   */
  relief?: {
    /** How many strata of the face (from the water) are refined; the face above joins the plain profile. */
    readonly strata: number;
    split(branch: number, side: -1 | 1, s: number): number;
    offset(branch: number, side: -1 | 1, s: number, x: number, y: number, z: number, h: number, ox: number, oz: number): number;
  };
  /** Extra station rows (branch distances) the style wants exactly, so its design hand-overs start on a row. */
  stationBreaks?(branch: number): readonly number[];
  /**
   * ADDITIVE, opt-in: the absolute height the face of a short skirt (WallSpec.shortSkirt) may not reach below at world (x, z),
   * because something that must stay clear lies under it (a cave). Absent, or -Infinity: the face drops its full depth.
   */
  skirtFloor?(x: number, z: number): number;
  /** Ranges where a sector module builds its own wall: the generic wall is omitted there. */
  skips(layout: TrackLayout, spline: TrackSpline): SkipRange[];
  tunnel(def: TunnelDef, index: number): TunnelStyle;
  skylights(layout: TrackLayout, spline: TrackSpline): SkylightSpec[];
  backdrop: BackdropSpec;
  /**
   * ADDITIVE (opt-in): a course's own material for the terrain of a kind, used for the terrain pass only (null = the library's).
   * Same geometry, same `aWaterY` attribute. Courses without the hook are unchanged.
   */
  surfaceMaterial?(ctx: BuildContext, kind: MaterialKind): THREE.Material | null;
  /**
   * ADDITIVE (opt-in): the cross-section tessellation of this course's terrain on a quality preset: `Ns` wall strata and `Nf`
   * floor columns (null = the shared values). A course whose walls and seabed are hidden behind its own scenery and dark water
   * (Kowloon) spends the triangles there instead. Courses without the hook are unchanged.
   */
  crossSection?(quality: QualityPreset): { readonly Ns: number; readonly Nf: number } | null;
}

export function cloneSpec(s: WallSpec): WallSpec { return { ...s }; }

export function lerpSpec(a: WallSpec, b: WallSpec, t: number, out: WallSpec): WallSpec {
  const l = (x: number, y: number): number => x + (y - x) * t;
  out.type = t < 0.5 ? a.type : b.type;
  out.H = l(a.H, b.H);
  out.reach = l(a.reach, b.reach);
  out.rampTo = l(a.rampTo, b.rampTo);
  out.flat = l(a.flat, b.flat);
  out.groundY = l(a.groundY, b.groundY);
  out.lean = l(a.lean, b.lean);
  out.ledge = l(a.ledge, b.ledge);
  out.rough = l(a.rough, b.rough);
  out.plateau = l(a.plateau, b.plateau);
  out.fall = l(a.fall, b.fall);
  out.fallDrop = l(a.fallDrop, b.fallDrop);
  out.hill = l(a.hill, b.hill);
  out.batter = l(a.batter, b.batter);
  out.uneven = l(a.uneven, b.uneven);
  if (a.tread !== undefined || b.tread !== undefined) out.tread = l(a.tread ?? 0.12, b.tread ?? 0.12);
  else delete out.tread;
  const src = t < 0.5 ? a : b;
  out.material = src.material;
  out.upperMaterial = src.upperMaterial;
  out.upperFrom = src.upperFrom;
  if (src.shortSkirt) out.shortSkirt = true;
  else delete out.shortSkirt;
  return out;
}

export function makeSpec(p: Partial<WallSpec> & Pick<WallSpec, 'type' | 'material'>): WallSpec {
  return {
    H: 40, groundY: 0, lean: 0.06, ledge: 2.5, rough: 1.8, plateau: 40, fall: 160, fallDrop: 30, hill: 6,
    batter: 0.08, uneven: 0.5, reach: 0, rampTo: 0, flat: 0, upperMaterial: p.material, upperFrom: 99, ...p,
  };
}
