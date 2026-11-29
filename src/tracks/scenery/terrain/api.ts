/**
 * Public surface of the terrain pass for sector modules (`ctx.terrain`). Everything here is filled in by
 * `buildChannelTerrain(ctx)` before any sector module runs.
 */
import type { MaterialKind } from '../../../core/contracts';
import type { TunnelDef } from '../../../core/types';

/** A tunnel/cave/conduit shell built around one `layout.tunnels` entry. */
export interface TunnelShellInfo {
  /** Index into layout.tunnels. */
  readonly index: number;
  readonly def: TunnelDef;
  /** Wall height above the local water where the vault starts curving inward (m). */
  readonly springH: number;
  /** Interior surface material kind used for the shell. */
  readonly material: MaterialKind;
  /** Clear half width of the shell at distance s (m). */
  halfWidthAt(s: number): number;
  /** Roof height above the local water at (s, u) (m); `u` defaults to the centreline. */
  roofHeightAt(s: number, u?: number): number;
  /**
   * Interior cross-section at distance `s` along the branch, as n + 1 world-space points (xyz triples)
   * running from the left foot (u = -halfWidth at water level) over the crown to the right foot.
   * Use it for ribs, portal frames, strip lights. Writes into `out` (length >= (n + 1) * 3).
   */
  outline(s: number, n: number, out: number[] | Float32Array): void;
}

/** Roof opening of a cave: a funnel shaft rising to the clifftop. */
export interface Skylight {
  x: number; z: number;
  /** World y of the hole in the cave roof and of the clifftop opening. */
  yRoof: number; yTop: number;
  /** Radius of the funnel at the clifftop (m); the funnel widens from the hole rim to it. Set once the shaft is meshed. */
  mouth?: number;
  /** Radius at the roof (m); the shaft widens toward the top. */
  radius: number;
  tunnel: number; // index into layout.tunnels
}

export interface TerrainApi {
  /** One entry per layout.tunnels entry, same order. */
  readonly tunnels: readonly TunnelShellInfo[];
  readonly skylights: readonly Skylight[];
  /** Absolute elevation the style treats as the land level around the course (sea level on Solaris). */
  readonly seaLevel: number;
}
