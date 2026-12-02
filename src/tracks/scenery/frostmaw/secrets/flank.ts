/**
 * THE CALVING FLANK (route 2, 'event' / level, lap 2): a channel through the broken face of the glacier, there only after the
 * lap-2 calving (FROST_CATASTROPHE 'calving'). Before it the water of the route does not exist (the sim and the water hold it back)
 * and nothing of the channel may show; after it a bright ice gorge lies open beside the five new icebergs.
 *
 * WHAT YOU SEE. BEFORE: a thin blue crack, glowing, runs up the glacier's face beside the doorway with steam rising out of it (it is
 * always there, from lap 1: the clue). AFTER (world.catastrophes[calving].phase 2): an open ice gorge, a floor under the water, walls
 * of banded pale ice, lit rims and a lamp every 12 m, three steady cyan lights over the water. The gorge is built from its own
 * meshes (never the kit's merged ones) so that it can stay hidden until the ice has fallen.
 *
 * CLUE: `frost:flank:crack`, the glowing crack up the glacier face (always visible).
 */
import { GeoBuilder } from '../../kit/GeoBuilder';
import {
  ICE, Owned, OwnSink, addLights, buildEdges, buildShell, crossingS, cullAsRoom, makeProp, roomGate, wallFrame, type RoomBuilder,
} from './kit';

/** The crack: height of its top over the water, its width, and the wobble of its zigzag, m. */
export const FLANK_CRACK = { top: 17, width: 0.42, wobble: 0.9, links: 14 } as const;

export const buildCalvingFlank: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const gate = roomGate(ctx, room);

  // the gorge, built from its own meshes and gated by the calving
  const sink = new OwnSink();
  buildShell(ctx, shared.clear, room, sink, {
    name: 'flank', profile: { floor: true, crownH: 24, gap: 1.6 }, ribs: false, below: 8,
  });
  buildEdges(ctx, shared.clear, room, sink);
  const gorge = sink.meshes(ctx, 'frost:flank:gorge', own);
  gate.watch(gorge);
  addLights(ctx, room, 3, { gate, intensity: 1500 });

  // the crack up the glacier's face beside the doorway (always visible): a thin glowing zigzag on the wall, with steam at the top
  const rng = ctx.rng('frost:flank:crack');
  const at = crossingS(room);
  const pts: number[] = [];
  let drift = 0;
  const base = wallFrame(ctx, room, at, 0.12, 0);
  for (let i = 0; i <= FLANK_CRACK.links; i++) {
    const h = 0.4 + (i / FLANK_CRACK.links) * (FLANK_CRACK.top - 0.4);
    drift = Math.max(-3, Math.min(3, drift + (rng() - 0.5) * 2 * FLANK_CRACK.wobble));
    const f = wallFrame(ctx, room, at + drift, 0.12, h);
    for (const c of [-1, 1] as const) {
      const w = (FLANK_CRACK.width * (1 - 0.55 * (i / FLANK_CRACK.links))) * c;
      pts.push(f.x + f.tx * w, f.y, f.z + f.tz * w);
    }
  }
  const crack = new GeoBuilder();
  // rows climb the wall, the two columns run along the travel direction: the face points across the water when `flip` matches the side
  crack.grid(FLANK_CRACK.links + 1, 2, pts, { flip: room.side > 0 });
  const prop = makeProp('frost:flank:crack', [{ builder: crack, material: ctx.materials.emissive(ICE.crack.color, ICE.crack.intensity) }]);
  own.group(prop, ctx.root);
  const steam = ctx.fx.mist({ radius: 4.5, height: 8, density: 0.4, tint: '#e8fbff' });
  steam.name = 'frost:flank:steam';
  steam.position.set(base.x, base.y + FLANK_CRACK.top - 3, base.z);
  steam.userData.alwaysVisible = true;
  steam.userData.nonSolid = true;
  own.fx(steam, ctx.root);
  cullAsRoom(ctx, own);
};
