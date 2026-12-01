/**
 * What the room must know about a course to check what players say: its size, where claimable items sit and where the
 * grid is. It reads the same layout data the simulation uses, and needs no race to be running.
 */
import { wrapDelta } from '../../core/math';
import { createTrackSample, type PlayableTrackId } from '../../core/types';
import { GRID_ROW_GAP, GRID_STAGGER } from '../../physics/Simulation';
import { buildPoses } from '../../physics/world/poses';
import { TrackSpline } from '../../tracks/TrackSpline';
import { getTrackLayout } from '../../tracks/layouts';
import type { ClaimKind } from '../protocol/messages';

export interface Point { readonly x: number; readonly y: number; readonly z: number }
export interface GridStart extends Point {
  /** Race distance a boat on this grid position starts with. */
  readonly distance: number;
}

export interface TrackFacts {
  /** Main-line lap length, m. */
  readonly mainLength: number;
  readonly branchCount: number;
  /** Where a claimable item sits, or null: no such index, or an item an arcade race never has. */
  item(kind: ClaimKind, index: number): Point | null;
  /** Where grid position `gridSlot` (0..11) of a full grid starts. */
  gridStart(gridSlot: number): GridStart;
}

export function createTrackFacts(track: PlayableTrackId): TrackFacts {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const poses = buildPoses(layout, spline);
  const points = (set: { n: number; x: Float64Array; y: Float64Array; z: Float64Array }): Point[] =>
    Array.from({ length: set.n }, (_, i) => ({ x: set.x[i]!, y: set.y[i]!, z: set.z[i]! }));
  const items: Record<ClaimKind, (Point | null)[]> = {
    pickup: points(poses.pickups),
    break: points(poses.destructibles),
    // Only the 'always' hazards exist in arcade races, the one mode played online.
    hazard: points(poses.hazards).map((p, i) => (poses.hazards.always[i] === 1 ? p : null)),
  };

  /** The same placement as Simulation.placeOnGrid for 12 boats (tests/net.room.honest.test.ts holds them together). */
  const gridStart = (gridSlot: number): GridStart => {
    const row = gridSlot >> 1;
    const column = gridSlot & 1;
    const s = layout.startS - row * GRID_ROW_GAP - (column === 1 ? GRID_STAGGER : 0);
    const q = createTrackSample();
    spline.sampleAt(0, s, 0, q);
    const half = Math.min(7.5, q.halfWidth * 0.32);
    const u = column === 0 ? -half : half;
    spline.sampleAt(0, s, u, q);
    return { x: q.cx + q.rx * u, y: q.y, z: q.cz + q.rz * u, distance: wrapDelta(q.mainS, 0, spline.mainLength) };
  };

  return {
    mainLength: spline.mainLength,
    branchCount: spline.branchCount,
    item: (kind, index) => items[kind][index] ?? null,
    gridStart,
  };
}

/** One TrackFacts per course, built on first use and kept: only the few courses in TRACK_IDS are ever asked for. */
export function cachedTrackFacts(create = createTrackFacts): (track: PlayableTrackId) => TrackFacts {
  const cache = new Map<PlayableTrackId, TrackFacts>();
  return (track) => {
    let facts = cache.get(track);
    if (!facts) cache.set(track, (facts = create(track)));
    return facts;
  };
}
