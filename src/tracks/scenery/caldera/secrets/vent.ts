/**
 * THE SULFUR WORKS (hidden by a TIMED GATE). Entry: level, in the left wall of the first Bay straight, past a steam vent that breathes.
 *
 * Clue (`steam-vent:plume`): two steam plumes 28 m tall rise from glowing vent lips either side of the route's mouth. They swell and
 * thin on the gate's own eight-second cycle (they read `world.gateOpen` of the route's gate, which the shared gate scenery also draws
 * as its floodgate), so a boat that learns the breath knows when the door is open. A plume is shown, never a flash: its size eases at
 * the gate's own 0.35 s ease and its brightness does not change.
 * Interior: the layout's cave shell (a sulfur cavern) lit by magma lamps, with lit edge posts on both water edges.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext } from '../../kit/types';
import { VENT_GATE } from '../../../layouts/caldera/routes';
import { addEdgePosts, addLamps, addPart, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const VENT_CLUE = 'steam-vent';
export const PLUME_H = 28;

export function buildVent(ctx: BuildContext, site: SecretSite): void {
  const g = site.geo;
  const base = routePoint(ctx.spline, site.branch, g.mouthS + 2, 0, 0);
  const half = ctx.frame(site.branch, g.mouthS + 2, 0, 0).halfWidth;
  const group = new THREE.Group();
  nameGroup(group, VENT_CLUE, 'plume');
  group.position.set(base.x, base.y, base.z);
  group.rotation.y = base.yaw;

  // glowing vent lips (a ring of lit rock round a hole) either side of the route, 4 m outside its edge
  const sink = new GroupSink(ctx.materials, ctx.q.castShadow);
  const rock = sink.surface('rock');
  const glow = sink.emissive('#ff8a2a', 2.0);
  const plumes: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const x = side * (half + 5);
    rock.boxAt(x, 1.1, 0, 7.4, 2.2, 7.4);
    rock.boxAt(x, 2.5, 0, 5.4, 1.2, 5.4);
    glow.boxAt(x, 3.2, 0, 3.6, 0.3, 3.6);
    const plume = ctx.fx.mist({ radius: 6.5, height: PLUME_H, density: 0.8, tint: '#f4f1ea', nearFade: 8 });
    plume.name = `${VENT_CLUE}:steam`;
    plume.position.set(x, 3.2, 0);
    group.add(plume);
    plumes.push(plume);
  }
  group.add(sink.flush(`${VENT_CLUE}:lip`));

  const open = site.gate;
  let eased = 1;
  addPart(ctx, group, 520, (dt, time, _cam, world) => {
    // the gate's own openness (0 closed .. 1 open); on a menu backdrop the cycle loops by itself
    const want = world && open >= 0 ? world.gateOpen[open]! : ((time % VENT_GATE.period) < VENT_GATE.period * VENT_GATE.openFraction ? 1 : 0);
    eased += (want - eased) * Math.min(1, dt / 0.35);
    const k = 0.3 + 0.7 * eased;
    for (const p of plumes) p.scale.set(0.8 + 0.2 * eased, k, 0.8 + 0.2 * eased);
  });

  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: base.x, y: base.y + 6, z: base.z, color: '#ff9a3a', intensity: 700, distance: 90 });
  addLamps(ctx, site, [0.3, 0.55, 0.8]);
}
