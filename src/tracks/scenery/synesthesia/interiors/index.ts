/**
 * THE NINE ROOMS of the hidden routes (docs/tracks/synesthesia-ride-design.md, section 3), registered in one place.
 *
 * buildSynInteriors is the one scenery module the course's module list runs for all of them. For every hidden route the
 * layout has it finds the room by the route's secret id (roomsOf, never by branch number), runs that route's builder, and
 * culls everything the builder added to ctx.root by distance as one room (kit.withRoomCulling), so the nine rooms together
 * cost a chase view only the one or two that are near. A room that a catastrophe opens (H after The Drop, I after the bloom)
 * is hidden until it has landed (kit.roomGate): a mesh the builder wants earlier sets `userData.alwaysVisible`. Each builder lives in its own file and is owned by one part:
 *
 *   A rabbit.ts      B grotto.ts     C thirdEye.ts   D underside.ts   E heart.ts
 *   F pearl.ts       G mirror.ts     H organ.ts      I bloom.ts
 *
 * AFTER each room's own builder the registry runs tells.ts (buildDoorTell): the one big landmark that a rider on the main loop (or in
 * the Heart Chamber, for the Pearl) can read 100 to 150 m before the doorway, for the four doors whose own tell was too small or not in
 * view (A the watch, D the Mobius loop, E the heart's outline, F the pearl). It is culled and gated with the room, one mesh each.
 * kit.buildRails paints the terrain's beige marble parapets (kit.ts, 6b) in the rooms that run through them (G, H) and in ride/crypt.ts.
 *
 * Until a part has built its room its file holds a stub (a plain ribbed shell or lit rims, see kit.buildDefaultRoom). A
 * builder keeps the exported name and the signature InteriorBuilder (ctx, shared, room): this file imports it by name.
 */
import type { SceneryModule } from '../../kit/types';
import { synShared } from '../synKit';
import type { RideRouteKey } from '../../../layouts/ride/routes';
import { buildBloomInterior } from './bloom';
import { buildGrottoInterior } from './grotto';
import { buildHeartInterior } from './heart';
import { type InteriorBuilder, ROOM_CULL_M, roomGate, roomsOf, withRoomCulling } from './kit';
import { buildMirrorInterior } from './mirror';
import { buildOrganInterior } from './organ';
import { buildPearlInterior } from './pearl';
import { buildRabbitInterior } from './rabbit';
import { buildDoorTell } from './tells';
import { buildThirdEyeInterior } from './thirdEye';
import { buildUndersideInterior } from './underside';

/** Every room's builder, by route key (the keys of layouts/ride/routes.ts). */
export const interiorBuilders: Readonly<Record<RideRouteKey, InteriorBuilder>> = {
  rabbit: buildRabbitInterior,
  grotto: buildGrottoInterior,
  eye: buildThirdEyeInterior,
  underside: buildUndersideInterior,
  heart: buildHeartInterior,
  pearl: buildPearlInterior,
  mirror: buildMirrorInterior,
  organ: buildOrganInterior,
  bloom: buildBloomInterior,
};

/** How far from its bounding sphere a room is still drawn, m: ROOM_CULL_M unless a room is far bigger than the others. */
export const INTERIOR_CULL_M: Readonly<Record<RideRouteKey, number>> = {
  rabbit: ROOM_CULL_M, grotto: ROOM_CULL_M, eye: 420, underside: ROOM_CULL_M, heart: ROOM_CULL_M, pearl: ROOM_CULL_M,
  mirror: ROOM_CULL_M, organ: 420, bloom: ROOM_CULL_M,
};

export const buildSynInteriors: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  for (const room of roomsOf(ctx.layout, ctx.spline)) {
    const cull = withRoomCulling(ctx, () => {
      interiorBuilders[room.key](ctx, shared, room);
      // the landmark of a doorway that a rider on the main loop must be able to read from 150 m (tells.ts), culled and gated with the room
      buildDoorTell(ctx, shared, room);
    }, INTERIOR_CULL_M[room.key]);
    // a room that a catastrophe opens (the Organ Pipes, the Lotus Crown) is not on screen before it has landed
    if (cull) roomGate(ctx, room).watch(cull.objects);
  }
};

export {
  ROOM_CULL_M, SIGIL_PETAL_COUNT, buildDefaultRoom, buildRails, buildRims, buildShell, cullAsRoom, mainTarget, roomGate, roomLights, roomOf,
  roomSection, roomsOf, shellGeometry, sigilLitCount, sigilPetalLit, withRoomCulling,
} from './kit';
export type { InteriorBuilder, RoomGate, RoomInfo, RoomProfile, ShellResult, ShellSpec, ShellTarget } from './kit';
