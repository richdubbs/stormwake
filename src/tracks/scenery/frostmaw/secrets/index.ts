/**
 * Scenery modules of the hidden routes of Frostmaw: the clues at the entrances and the bright ice places behind them. Owned by the
 * secrets agent; ../index.ts appends them to the course's own modules. One module per route (lock.ts, flank.ts, crevasse.ts,
 * vault.ts, veil.ts), all built from kit.ts (the rules: brightness floor, lit edge markers, clearance, registered patterns).
 *
 * A module finds its route in the layout by the route's secret id, so a layout without that route (a partial test layout) builds
 * nothing. Nothing here is a screen overlay or a filter, nothing pulses, and no text is drawn.
 */
import type { SceneryModule } from '../../kit/types';
import { buildBlueCrevasse } from './crevasse';
import { buildCalvingFlank } from './flank';
import { frostRooms, sharedOf, type RoomBuilder } from './kit';
import { buildLockCut } from './lock';
import { buildIceBridgeVault } from './vault';
import { buildMeltwaterVeil } from './veil';
import type { FrostRouteKey } from '../../../layouts/frostmaw/routes';

/** Every route's builder, by route key. */
export const frostRoomBuilders: Readonly<Record<FrostRouteKey, RoomBuilder>> = {
  lock: buildLockCut,
  flank: buildCalvingFlank,
  crevasse: buildBlueCrevasse,
  vault: buildIceBridgeVault,
  veil: buildMeltwaterVeil,
};

const moduleFor = (key: FrostRouteKey): SceneryModule => (ctx) => {
  const room = frostRooms(ctx.layout, ctx.spline).find((r) => r.key === key);
  if (room) frostRoomBuilders[key](ctx, room, sharedOf(ctx));
};

export const frostmawSecretModules: SceneryModule[] = (Object.keys(frostRoomBuilders) as FrostRouteKey[]).map(moduleFor);

export { frostRooms } from './kit';
export type { Room } from './kit';
