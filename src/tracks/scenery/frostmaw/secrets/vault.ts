/**
 * THE ICE-BRIDGE VAULT (route 4, 'jump' / jump): a hot-spring cavern behind a ledge 18 m over the main's water, reached by the feeder
 * ramp plus a timed Surge Vault (routes.ts FROST_VAULT_RAMP, FROST_VAULT_LEDGE_M). The biggest route and the richest.
 *
 * WHAT YOU SEE. From the main: steam plumes rise from the hot springs on the ledge, high over the left wall, far above the water, and the
 * ledge's lit rim glows 18 m up: a place a boat can only reach by flying. The ledge is an ice bridge: a bright deck whose underside
 * (pale blue, unlit) hangs over the main's water. Beyond the wall: a vaulted cavern, banded pale ice with a neon rib every 64 m, lit
 * rims and a lamp every 12 m, steam vents on the banks, three steady cyan lights.
 *
 * CLUE: `frost:vault:plume`, the tall steam plume over the ledge. The deck, the cavern and the other vents are `frost:vault:...` too.
 */
import { FROST_VAULT_LEDGE_M } from '../../../layouts/frostmaw/routes';
import { createTrackSample } from '../../../../core/types';
import { Owned, ICE, addLights, buildEdges, buildShell, cullAsRoom, kitSink, type Room, type Sink, type RoomBuilder } from './kit';
import type { BuildContext } from '../../kit/types';

/** The vents: [route distance relative to the mouth, lateral offset in half widths], and the plume's size. */
export const VAULT_VENTS = {
  at: [[-14, 1.25], [42, -1.2], [118, 1.2]] as ReadonlyArray<readonly [number, number]>,
  radius: 3.6, height: 15, tint: '#f2fdff',
} as const;
/** The deck's section: the slab's half width beyond the water edge, its top and bottom under the water, the underside's half width share. */
export const VAULT_DECK = { beyond: 1.4, top: -0.9, bottom: -3.6, under: -4.4, underShare: 0.5 } as const;
/** The deck and the omitted terrain rows reach this far (m) past the wall's crossing. */
export const VAULT_DECK_OVER_M = 8;
export const VAULT_PROFILE = { crownH: 36, spring: 0.55, squareness: 2.6, closure: 1, gap: 1.4 } as const;

/** The ice-bridge deck under the ledge's water, from the lip to a little past the wall: sides and underside, facing out. */
export function buildDeck(ctx: BuildContext, room: Room, sink: Sink, s1: number): number {
  const n = Math.max(2, Math.ceil(s1 / 6) + 1);
  const cols = 6;
  const pts = new Float32Array(n * cols * 3);
  const q = createTrackSample();
  for (let i = 0; i < n; i++) {
    ctx.spline.sampleAt(room.branch, (s1 * i) / (n - 1), 0, q);
    const hw = q.halfWidth;
    const section: Array<[number, number]> = [
      [-(hw + VAULT_DECK.beyond), VAULT_DECK.top], [-(hw + VAULT_DECK.beyond - 0.4), VAULT_DECK.bottom],
      [-hw * VAULT_DECK.underShare, VAULT_DECK.under], [hw * VAULT_DECK.underShare, VAULT_DECK.under],
      [hw + VAULT_DECK.beyond - 0.4, VAULT_DECK.bottom], [hw + VAULT_DECK.beyond, VAULT_DECK.top],
    ];
    section.forEach(([u, h], c) => {
      const k = (i * cols + c) * 3;
      pts[k] = q.cx + q.rx * u;
      pts[k + 1] = q.cy + u * q.bankTan + h;
      pts[k + 2] = q.cz + q.rz * u;
    });
  }
  const b = sink.paint(ICE.deck);
  const before = b.triangleCount;
  b.grid(n, cols, pts, { flip: true });
  return b.triangleCount - before;
}

export const buildIceBridgeVault: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z);
  buildDeck(ctx, room, sink, room.mouthS + VAULT_DECK_OVER_M);
  const from = Math.max(0, room.mouthS - 4);
  const to = room.length - 70;
  buildShell(ctx, shared.clear, room, sink, { name: 'vault', s0: from, s1: to, profile: VAULT_PROFILE });
  buildEdges(ctx, shared.clear, room, sink);
  addLights(ctx, room, 4, { s0: from, s1: to, intensity: 1700, height: 12 });

  // the steam vents: a tall plume over the ledge (the clue, seen from the main) and two inside the cavern
  VAULT_VENTS.at.forEach(([ds, lateral], i) => {
    const s = Math.max(2, Math.min(room.length - 4, room.mouthS + ds));
    // the first vent stands on the wall side of the ledge (over the left bank, never over the racing line below)
    const fr = ctx.frame(room.branch, s, lateral * room.side * ctx.frame(room.branch, s, 0, 0).halfWidth, 0);
    const steam = ctx.fx.mist({ radius: VAULT_VENTS.radius, height: VAULT_VENTS.height * (i === 0 ? 1.6 : 1), density: 0.5, tint: VAULT_VENTS.tint });
    steam.name = i === 0 ? 'frost:vault:plume' : `frost:vault:vent${i}`;
    steam.position.set(fr.x, fr.y, fr.z);
    steam.userData.alwaysVisible = true;
    steam.userData.nonSolid = true;
    own.fx(steam, ctx.root);
    ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: VAULT_VENTS.radius * 1.4, height: 10, density: 0.5 });
  });
  cullAsRoom(ctx, own);
};

/** The height of the ledge over the main's water, repeated for the tests. */
export const VAULT_LEDGE_M = FROST_VAULT_LEDGE_M;
