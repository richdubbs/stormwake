/**
 * THE SITES: where each hidden route of Caldera stands, read OUT OF THE LAYOUT by the route's secret id (never by branch number),
 * so the scenery follows its route wherever the assembler put it. Pure: no scene, no materials; the tests read it back.
 */
import { createTrackSample, type TrackLayout } from '../../../../core/types';
import {
  CALDERA_ROUTE_DEFS, LEDGE_FEEDER, OBSIDIAN_SLAB, VENT_GATE, routeGeometry, type CalderaRouteDef, type CalderaRouteKey, type RouteGeo,
} from '../../../layouts/caldera/routes';
import type { TrackSpline } from '../../../TrackSpline';

export interface SecretSite {
  readonly key: CalderaRouteKey;
  readonly def: CalderaRouteDef;
  readonly branch: number;
  readonly geo: RouteGeo;
  /** Layout index of the route's cave shell (`tunnels`), or -1 (the ledge and the rig lie open to the sky). */
  readonly tunnel: number;
  /** Layout index of the steam gate (vent only), of the obsidian slab (obsidian only), of the feeder ramp (ledge only); else -1. */
  readonly gate: number;
  readonly slab: number;
  readonly feederRamp: number;
  /** Index of the catastrophe that opens the route (rig only), else -1. */
  readonly catastrophe: number;
}

/** The sites of every hidden route the layout carries, in route order. A layout without them (a stand-in) gives an empty list. */
export function secretSites(layout: TrackLayout, spline: TrackSpline): SecretSite[] {
  const out: SecretSite[] = [];
  for (const def of CALDERA_ROUTE_DEFS) {
    const branch = layout.branches.findIndex((b) => b.secret?.id === def.secretId);
    if (branch < 1) continue;
    const b = layout.branches[branch]!;
    out.push({
      key: def.key, def, branch, geo: routeGeometry(spline, def.key, branch),
      tunnel: layout.tunnels.findIndex((t) => t.branch === branch && t.kind === 'cave'),
      gate: def.key === 'vent' ? layout.gates.findIndex((g) => g.id === VENT_GATE.id) : -1,
      slab: def.key === 'obsidian'
        ? layout.destructibles.findIndex((d) => d.branch === 0 && d.kind === OBSIDIAN_SLAB.kind && d.depth === OBSIDIAN_SLAB.depth) : -1,
      feederRamp: def.key === 'ledge' ? (b.secret?.feederRamps?.[0] ?? -1) : -1,
      catastrophe: def.key === 'rig' && b.catastrophe ? layout.catastrophes.findIndex((c) => c.id === b.catastrophe) : -1,
    });
  }
  return out;
}

export interface SitePoint { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }

/** A world point on the route at distance s, lateral u, h above its water, with the yaw that faces a local -Z object along the route. */
export function routePoint(spline: TrackSpline, branch: number, s: number, u = 0, h = 0): SitePoint {
  const q = spline.sampleAt(branch, s, u, createTrackSample());
  return { x: q.cx + q.rx * u, y: q.y + h, z: q.cz + q.rz * u, yaw: Math.atan2(-q.tx, -q.tz) };
}

/** Where the clue of a route stands, as a point of its own branch (the mouth, or for the ledge the lip of its feeder), and how far out. */
export interface ClueSpot { readonly branch: number; readonly s: number; readonly u: number }

/**
 * The clue stands beside the doorway on the main loop's water side: for a level route at the route's mouth (where its centre
 * crosses the main's wall); the Geyser Ledge's at the start of the ledge; the Obsidian Vault's on the slab. All are measured on the
 * route, so a retune moves them with it.
 */
export function clueSpot(site: SecretSite): ClueSpot {
  const g = site.geo;
  switch (site.key) {
    case 'ledge': return { branch: site.branch, s: 14, u: 0 };
    case 'obsidian': return { branch: site.branch, s: Math.max(6, g.mouthS - 6), u: 0 };
    default: return { branch: site.branch, s: g.mouthS, u: 0 };
  }
}

export { LEDGE_FEEDER };
