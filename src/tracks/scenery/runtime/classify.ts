/**
 * Importance classes and apparent-size rules shared by the budget pass (BudgetPass.ts) and the static merge (StaticMerge.ts).
 */
import type * as THREE from 'three/webgpu';
import type { BudgetConfig } from './budgetConfig';

const MIN_CULL = 250;

export type ObjectClass = 'solid' | 'gameplay' | 'water' | 'beam' | 'fx';
const GAMEPLAY = /^(checkpoint|gate|gantry|rings|pickups|hazards|ramp|obstacle|destructible|curtain|jet-|booster|barge-drop|mole:)/;
const WATER = /sheet|waterfall|cascade|wallWater|:fall|grotto-water|outflow:sheets/i;
const BEAM = /beam|shaft|searchlight|floodBeams|grotto-cores|grotto-streaks/i;

/** Importance class of a non-kit mesh: decides how far it is drawn. */
export function classifyObject(name: string, mat: THREE.Material): ObjectClass {
  if (GAMEPLAY.test(name)) return 'gameplay';
  if (mat.name === 'fx:waterfall' || WATER.test(name)) return 'water';
  if (mat.name === 'fx:beam' || BEAM.test(name)) return 'beam';
  if (mat.transparent) return 'fx';
  return 'solid';
}

/**
 * Cull distance of an object of class `cls` and apparent size `size` (metres: see `apparentSize`): the distance at which it
 * projects to `objectPixelFloor` pixels, capped per class.
 */
export function objectCull(cls: ObjectClass, size: number, cfg: BudgetConfig): number {
  const bySize = (size * cfg.pixelsPerRadian) / cfg.objectPixelFloor;
  const cap = cls === 'fx' ? cfg.fxCull : cls === 'beam' ? cfg.beamCull : cls === 'gameplay' ? cfg.gameplayCull : cfg.staticCull;
  // gameplay objects are announced early (obstacles, gates, pickups): never hidden before gameplayMinCull
  const floor = cls === 'gameplay' ? cfg.gameplayMinCull : MIN_CULL;
  return Math.min(cfg.staticCull, cap, Math.max(floor, bySize));
}

/**
 * Apparent size of a geometry: the geometric mean of its two largest bounding-box extents, so a 0.7 m wide, 40 m tall
 * water thread counts as ~5 m (what reads at a distance), not as its 40 m diagonal.
 */
export function apparentSize(geo: THREE.BufferGeometry): number {
  if (!geo.boundingBox) geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const d = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((x, y) => y - x);
  return Math.sqrt(Math.max(d[0]!, 0.1) * Math.max(d[1]!, 0.1));
}

/** The mesh's own name, or its nearest named ancestor below the runtime root (fx meshes inside a gameplay group inherit its name). */
export function namePath(o: THREE.Object3D): string {
  let n = o.name;
  let p = o.parent;
  while ((n === '' || n.startsWith('fx:')) && p && !p.name.startsWith('track:')) { n = n === '' ? p.name : `${p.name}/${n}`; p = p.parent; }
  return n;
}
