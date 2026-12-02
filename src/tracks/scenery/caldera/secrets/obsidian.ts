/**
 * THE OBSIDIAN VAULT (hidden by a PANEL). Entry: level, through a breakable obsidian slab in the right wall of the second Gauntlet
 * terrace, under a basalt arch.
 *
 * Clue (`obsidian-slab:wall`): the slab is 40 m long and 5 m tall, glossy black, flush with the right wall, with a thin hairline of fire
 * along its seam (a lit line, 0.12 m tall, brighter than the rock around it) and short cracks running down from it, under a basalt arch
 * of two jambs and a lintel that stands clear of the water. It is the only smooth, black face in a wall of rough rock, and the one thing
 * on that wall that glows. The shared destructible scenery draws the breakable box itself; this is its dressing, hidden with it the
 * moment it is smashed (`world.destroyed`).
 * Interior: the layout's cave shell (a glassy vault) lit by magma lamps, with lit edge posts on both water edges.
 */
import * as THREE from 'three/webgpu';
import { GroupSink } from '../../dynamic/propGeo';
import type { BuildContext, TrackFrame } from '../../kit/types';
import { addEdgePosts, addLamps, addPart, nameGroup } from './kit';
import type { SecretSite } from './plan';

export const OBSIDIAN_CLUE = 'obsidian-slab';

export function buildObsidian(ctx: BuildContext, site: SecretSite): void {
  const g = site.geo;
  const def = site.slab >= 0 ? ctx.layout.destructibles[site.slab] : undefined;
  if (def) {
    const f: TrackFrame = ctx.frame(def.branch, def.s, def.u, 0);
    const group = new THREE.Group();
    nameGroup(group, OBSIDIAN_CLUE, 'wall');
    group.position.set(f.x, f.y, f.z);
    group.rotation.y = f.yaw;
    const sink = new GroupSink(ctx.materials, ctx.q.castShadow);
    const glass = sink.surface('carbon');
    const rock = sink.surface('rock');
    const fire = sink.emissive('#ff7a2e', 3.0);
    const W = def.width;
    const D = def.depth;
    const H = def.height;
    // the slab (a hair larger than the breakable box it dresses, so the two never z-fight) and its seam
    glass.boxAt(0, H / 2, 0, W + 0.2, H + 0.15, D + 0.2);
    fire.boxAt(0, H * 0.5, 0, W + 0.3, 0.12, D + 0.3);
    for (let k = -3; k <= 3; k++) fire.boxAt(0, H * 0.28, k * (D / 7), W + 0.3, H * 0.44, 0.07);
    // the basalt arch: two jambs and a lintel standing clear of the water, past each end of the slab
    // (relief in the wall: nothing of it stands inside the channel, whose edge is local x = W / 2 + 0.6)
    const wall = W / 2 + 0.6;
    for (const sgn of [-1, 1]) rock.boxAt(wall + 1.9, (H + 4) / 2, sgn * (D / 2 + 2.2), 3.8, H + 4, 4.4);
    rock.boxAt(wall + 2.4, H + 2.4, 0, 4.8, 2.6, D + 8.8);
    group.add(sink.flush(`${OBSIDIAN_CLUE}:slab`));
    const idx = site.slab;
    addPart(ctx, group, 460, (_dt, _time, _cam, world) => {
      group.visible = !(world && world.destroyed[idx] === 1);
    });
    // a warm light on the seam so the hairline lights the water in front of it
    ctx.lights.add({ x: f.x, y: f.y + H * 0.5, z: f.z, color: '#ff7a2e', intensity: 420, distance: 50 });
  }
  addEdgePosts(ctx, site, 8, g.length - 8);
  addLamps(ctx, site, [0.3, 0.55, 0.8]);
}
