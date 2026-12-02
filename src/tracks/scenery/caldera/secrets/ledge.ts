/**
 * THE GEYSER LEDGE (hidden by a JUMP). Entry: jump, from a stone kicker on the right of the Great Geyser straight onto a ridge ledge.
 *
 * Clue (`geyser-ledge:beacon`): a tall lit pylon pair at the start of the ledge with a white steam plume rising under it (the geyser
 * that throws a boat), 11 m over the right bank, in line with the stone kicker that waits on the water just before it. Pylons and plume
 * are lit from inside (emissive), so the ledge shows from far down the straight and from above the kicker.
 * The ledge's own rock: where its strip overlaps the main channel (the first `deckEnd` metres) the layout is a shelf over the water, so
 * the secrets scenery builds its underside and two lips itself (omit.ts keeps the generic terrain off those rows); beyond that the
 * generic channel terrain carries the route.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { addEdgePosts, addLamps, addPart, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const LEDGE_CLUE = 'geyser-ledge';
/** How far below the ledge's water the shelf's lips reach: past the main's own water (the ledge is about 11 m up). */
export const SHELF_DROP_M = 13.5;
export const SHELF_STEP_M = 6;

/** Route distance up to which the ledge lies over the main channel and the secrets scenery builds the shelf: the same rows omit.ts leaves out. */
export function shelfEnd(site: SecretSite): number {
  return Math.max(30, site.geo.clearS0);
}

export function buildLedge(ctx: BuildContext, site: SecretSite): void {
  const g = site.geo;
  const end = shelfEnd(site);

  // the shelf: a soffit slab and a lip each side, a short box per step along the route
  const sink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const rock = sink.surface('rock');
  const f: TrackFrame = {} as TrackFrame;
  for (let s = 0; s < end; s += SHELF_STEP_M) {
    const mid = Math.min(end, s + SHELF_STEP_M / 2);
    const w = ctx.frame(site.branch, mid, 0, 0, f).halfWidth;
    const { x, y, z, yaw } = f;
    rock.boxAt(x, y - 0.7, z, w * 2 + 2.4, 1.4, SHELF_STEP_M + 0.6, yaw);
    for (const side of [-1, 1]) {
      ctx.frame(site.branch, mid, side * (w + 0.6), 0, f);
      rock.boxAt(f.x, f.y - SHELF_DROP_M / 2, f.z, 1.8, SHELF_DROP_M, SHELF_STEP_M + 0.6, yaw);
    }
  }
  const shelf = sink.flush(`${LEDGE_CLUE}:shelf`);
  addPart(ctx, shelf, 420);

  // the beacon: two lit pylons and the steam plume of the geyser
  const at = routePoint(ctx.spline, site.branch, 14, 0, 0);
  const w0 = ctx.frame(site.branch, 14, 0, 0).halfWidth;
  const group = new THREE.Group();
  nameGroup(group, LEDGE_CLUE, 'beacon');
  group.position.set(at.x, at.y, at.z);
  group.rotation.y = at.yaw;
  const bs = new GroupSink(ctx.materials, ctx.q.castShadow);
  const stone = bs.surface('rock');
  const lit = bs.emissive('#ffcf7a', 2.4);
  for (const side of [-1, 1]) {
    const x = side * (w0 + 1.5);
    stone.boxAt(x, 6, 0, 3.2, 12, 3.2);
    lit.boxAt(x, 12.6, 0, 2.2, 2.6, 2.2);
    lit.boxAt(x, 6, side * -1.7, 0.5, 9, 0.2);
  }
  group.add(bs.flush(`${LEDGE_CLUE}:pylons`));
  const plume = ctx.fx.mist({ radius: 7, height: 30, density: 0.85, tint: '#f6f3ec', nearFade: 8 });
  plume.name = `${LEDGE_CLUE}:steam`;
  plume.position.set(-(w0 + 8), -SHELF_DROP_M + 2, 0);
  group.add(plume);
  addPart(ctx, group, 560);

  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: at.x, y: at.y + 9, z: at.z, color: '#ffb25a', intensity: 700, distance: 90 });
  addLamps(ctx, site, [0.3, 0.55, 0.8], 6);
}
