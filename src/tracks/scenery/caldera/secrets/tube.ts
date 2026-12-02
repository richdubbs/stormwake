/**
 * THE LAVA TUBE (hidden by a CURTAIN). Entry: level, in the left wall of the Cape Sweep, behind a sheet of magma.
 *
 * Clue (`magma-curtain:fall`): a falling sheet of magma, 20 m wide and 17 m tall, hung across the mouth (the fx library's falling sheet
 * tinted to magma, never a screen effect: boats pass through it, nothing drenches the lens), with basalt jambs, two torches on top and a
 * glowing pool at its foot. It is the only lit, moving face on that wall, so it is seen from far down the straight before.
 * Interior: the layout's cave shell (a `cave` tunnel of the route) lit by magma lamps, with lit edge posts on both water edges.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext } from '../../kit/types';
import { SECRET_PATTERNS, addEdgePosts, addLamps, addPart, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const TUBE_CLUE = 'magma-curtain';
export const CURTAIN_H = 17;

export function buildTube(ctx: BuildContext, site: SecretSite): void {
  const g = site.geo;
  const at = routePoint(ctx.spline, site.branch, g.mouthS + 5, 0, 0);
  const half = ctx.frame(site.branch, g.mouthS + 5, 0, 0).halfWidth;
  const width = Math.max(10, half * 2 - 2);
  const group = new THREE.Group();
  nameGroup(group, TUBE_CLUE, 'fall');
  group.position.set(at.x, at.y, at.z);
  group.rotation.y = at.yaw;

  // the sheet itself: slow, shallow shimmer (SECRET_PATTERNS.magmaCurtain: contrast 0.09, 1.4 m/s)
  const sheet = ctx.fx.waterfall({
    width, height: CURTAIN_H, steps: 1, flow: SECRET_PATTERNS.magmaCurtain.scrollMps * 0.5, foam: 0.22, tint: '#ff6a1a', opacity: 0.9,
    sheer: 0.62, nearFade: 6,
  });
  sheet.name = `${TUBE_CLUE}:sheet`;
  sheet.position.set(0, CURTAIN_H, 0);
  group.add(sheet);

  // basalt jambs and a lintel, lit torches on the jambs, a glowing pool across the foot
  const sink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const rock = sink.surface('rock');
  const ember = sink.emissive('#ff8a2a', 2.2);
  const jamb = (side: number): void => {
    rock.boxAt(side * (width / 2 + 2.2), (CURTAIN_H + 3) / 2, 0, 4.4, CURTAIN_H + 3, 5.2);
    rock.boxAt(side * (width / 2 + 4.6), (CURTAIN_H - 4) / 2, 1.2, 3.6, CURTAIN_H - 4, 4);
  };
  jamb(-1);
  jamb(1);
  rock.boxAt(0, CURTAIN_H + 2.6, 0, width + 9.6, 3.2, 5.6);
  ember.boxAt(0, 0.12, 0, width, 0.22, 5.6);
  ember.boxAt(0, CURTAIN_H + 0.95, 2.9, width, 0.3, 0.3);
  group.add(sink.flush(`${TUBE_CLUE}:frame`));
  for (const side of [-1, 1]) {
    const torch = ctx.fx.flame({ height: 5, width: 2.4, color: '#ff7a1c', intensity: 1.1 });
    torch.position.set(side * (width / 2 + 2.2), CURTAIN_H + 4.2, 0);
    group.add(torch);
  }
  addPart(ctx, group, 520);

  // the interior: posts on both edges for the whole route, lamps along it, two more at the curtain
  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: at.x, y: at.y + 9, z: at.z, color: '#ff7a2e', intensity: 900, distance: 110 });
  addLamps(ctx, site, [0.3, 0.5, 0.7]);
}
