/** Mutable backing store of `ctx.terrain`; the terrain pass fills it in. */
import { GroundIndex } from './GroundIndex';
import type { Skylight, TerrainApi, TunnelShellInfo } from './api';

export class TerrainModel implements TerrainApi {
  readonly tunnels: TunnelShellInfo[] = [];
  readonly skylights: Skylight[] = [];
  seaLevel = 0;
  /** Triangles of every terrain surface the pass emitted, for height queries. */
  readonly ground = new GroundIndex(16);
  /** Quads the far-field fill must not overlap (ribbons without their hidden aprons; tunnel shells excluded). */
  readonly cover = new GroundIndex(24);
}
