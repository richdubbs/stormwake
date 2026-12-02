/**
 * THE MELTWATER VEIL (route 5, 'curtain' / level): a cave behind a meltwater fall on the main's right bank that skips both cascade
 * hairpins (the fall itself is the layout's curtain, routes.ts: `curtains`, drawn by dynamic/curtains; a boat drives through it).
 *
 * WHAT YOU SEE. From the main: an arch of pale ice frames a sheet of falling water, white spray rolling off its foot, and a cool cyan
 * glow leaks round the sheet: the fall is lit from behind. Through it: a bright cave, banded pale ice with a neon rib every 64 m,
 * lit rims and a lamp every 12 m, three steady cyan lights, running down toward the foot of the cascade.
 *
 * CLUE: `frost:veil:frame`, the arch of ice round the fall (the spray is `frost:veil:spray`).
 */
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import { ICE, Owned, addLights, buildEdges, buildShell, cullAsRoom, kitSink, makeProp, type RoomBuilder } from './kit';

/** The arch round the fall: posts either side, a lintel over it, icicles hanging from the lintel (sizes in m). */
export const VEIL_FRAME = { postHalf: 0.7, extra: 1.6, over: 2.6, lintel: 1.5, icicles: 7 } as const;
export const VEIL_PROFILE = { crownH: 30, spring: 0.5, squareness: 2.6, closure: 1, gap: 1.3 } as const;

export const buildMeltwaterVeil: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const fall = ctx.layout.curtains.find((c) => c.branch === room.branch);
  const fallS = fall ? fall.s : room.length * 0.1;
  const fallW = fall ? fall.width : 18;
  const fallH = fall ? fall.height : 16;
  const from = Math.max(0, fallS + 3);
  const to = room.length - 110;
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z);
  buildShell(ctx, shared.clear, room, sink, { name: 'veil', s0: from, s1: to, profile: VEIL_PROFILE });
  buildEdges(ctx, shared.clear, room, sink);
  addLights(ctx, room, 3, { s0: from, s1: to, intensity: 1700, height: 11 });

  // the arch round the fall: two posts, a lintel and a row of icicles, bright ice (the rim tint)
  const ice = new GeoBuilder();
  const centre = ctx.frame(room.branch, fallS, 0, 0);
  const yaw = Math.atan2(centre.tx, centre.tz);
  const half = fallW / 2 + VEIL_FRAME.extra;
  const top = fallH + VEIL_FRAME.over;
  for (const side of [-1, 1] as const) {
    const f = ctx.frame(room.branch, fallS, side * half, 0);
    ice.box(xf(f.x, f.y + top / 2 - 1, f.z, VEIL_FRAME.postHalf * 2, top + 2, VEIL_FRAME.postHalf * 2, yaw));
  }
  const lintel = ctx.frame(room.branch, fallS, 0, top);
  ice.box(xf(lintel.x, lintel.y + VEIL_FRAME.lintel / 2, lintel.z, half * 2 + VEIL_FRAME.postHalf * 2, VEIL_FRAME.lintel, VEIL_FRAME.postHalf * 2.4, yaw));
  for (let i = 0; i < VEIL_FRAME.icicles; i++) {
    const u = -half + 0.9 + ((half * 2 - 1.8) * i) / (VEIL_FRAME.icicles - 1);
    const f = ctx.frame(room.branch, fallS, u, top);
    const len = 2.2 + ((i * 7) % 5) * 0.5;
    ice.cylAt(f.x, f.y - len / 2, f.z, 0.45, 0.02, len, 8, 'none');
  }
  own.group(makeProp('frost:veil:frame', [{ builder: ice, material: ctx.materials.emissive(ICE.rim.color, ICE.rim.intensity) }]), ctx.root);

  // spray rolling off the foot of the fall, and a cyan glow behind it
  const foot = ctx.frame(room.branch, fallS, 0, 0);
  const spray = ctx.fx.mist({ radius: fallW * 0.5, height: 7, density: 0.45, tint: '#f2fdff' });
  spray.name = 'frost:veil:spray';
  spray.position.set(foot.x, foot.y, foot.z);
  spray.userData.alwaysVisible = true;
  spray.userData.nonSolid = true;
  own.fx(spray, ctx.root);
  ctx.mist.push({ x: foot.x, y: foot.y, z: foot.z, radius: fallW * 0.6, height: 8, density: 0.5 });
  const glow = ctx.frame(room.branch, fallS + 7, 0, 5);
  ctx.lights.add({ x: glow.x, y: glow.y, z: glow.z, color: '#7fe6ff', intensity: 1800, distance: 70 });
  cullAsRoom(ctx, own);
};
