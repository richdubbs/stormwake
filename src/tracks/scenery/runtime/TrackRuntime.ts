/**
 * The ITrackRuntime implementation: owns the scenery group and everything animated in it.
 *
 *  - update(): fx -> LightPool -> every DynamicPart. No allocation.
 *  - setMode(): forwarded to every DynamicPart ('championship' is treated as 'arcade').
 *  - ambience(): returns ONE reused object; read it before the next call.
 *  - flyover(): see Flyover.ts. `flyoverPeriod` (seconds) is exposed for callers that want to loop it.
 *  - dispose(): disposes parts, kit geometry, fx, lights; removes the group. The MaterialLibrary's shared
 *    materials are never touched.
 */
import * as THREE from 'three/webgpu';
import type { ITrackRuntime, WorldState } from '../../../core/contracts';
import type { GameMode, MistVolume, PlayableTrackId, TrackLayout } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import type { FxLibrary } from '../kit/fx';
import type { KitChunk, SceneKit } from '../kit/SceneKit';
import type { AmbienceSource, DynamicPart } from '../kit/types';
import type { GroundIndex } from '../terrain/GroundIndex';
import { AmbienceProbe } from './Ambience';
import { Flyover } from './Flyover';
import type { RuntimeLightPool } from './LightPool';
import type { VisibilityManager } from './Visibility';

export interface TrackRuntimeStats {
  meshes: number;
  triangles: number;
  vertices: number;
}

export class TrackRuntime implements ITrackRuntime {
  readonly id: PlayableTrackId;
  readonly group: THREE.Group;
  readonly mistVolumes: readonly MistVolume[];
  readonly flyoverPeriod: number;
  private readonly flight: Flyover;
  private readonly probe: AmbienceProbe;
  private disposed = false;

  constructor(
    layout: TrackLayout, spline: TrackSpline, root: THREE.Group, private readonly kit: SceneKit,
    private readonly fx: FxLibrary, private readonly lights: RuntimeLightPool,
    private readonly dynamics: DynamicPart[], mist: MistVolume[], waterfalls: readonly AmbienceSource[],
    ground: GroundIndex, readonly visibility: VisibilityManager | null = null, private readonly leftovers: readonly THREE.BufferGeometry[] = [],
  ) {
    this.id = layout.id;
    this.group = root;
    this.mistVolumes = mist;
    this.flight = new Flyover(spline, layout.tunnels, ground);
    this.flyoverPeriod = this.flight.period;
    this.probe = new AmbienceProbe(spline, layout.tunnels, waterfalls);
  }

  setMode(mode: GameMode): void {
    const m: GameMode = mode === 'championship' ? 'arcade' : mode;
    for (let i = 0; i < this.dynamics.length; i++) this.dynamics[i]!.setMode?.(m);
  }

  update(dt: number, time: number, camera: THREE.Camera, world: WorldState | null): void {
    this.fx.update(time, camera);
    this.visibility?.update(camera);
    this.lights.update(dt, time, camera);
    for (let i = 0; i < this.dynamics.length; i++) this.dynamics[i]!.update(dt, time, camera, world);
  }

  flyover(t: number, outPosition: THREE.Vector3, outTarget: THREE.Vector3): void {
    this.flight.evaluate(t, outPosition, outTarget);
  }

  ambience(position: THREE.Vector3): { tunnel: number; waterfall: number } {
    return this.probe.query(position.x, position.y, position.z);
  }

  get flyoverClamps(): number { return this.flight.clamped; }

  /** Static kit chunks (one mesh per material and sector window): diagnostics and tests. */
  get staticChunks(): readonly KitChunk[] { return this.kit.chunks; }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const p of this.dynamics) p.dispose();
    this.dynamics.length = 0;
    this.lights.dispose();
    this.visibility?.dispose();
    for (const g of this.leftovers) g.dispose(); // meshes the budget pass merged away (idempotent with their modules' own disposal)
    this.kit.dispose();
    this.fx.dispose();
    // Anything a part left behind: free its geometry (never materials) and detach.
    this.group.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (g && typeof g.dispose === 'function') g.dispose();
    });
    this.group.clear();
    this.group.removeFromParent();
  }
}
