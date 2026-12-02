/**
 * THE BLUE CREVASSE (route 3, 'panel' / level): a slot in the ice behind a false wall of cracked ice on the main's right bank (the
 * three breakable slabs of routes.ts FROST_CREVASSE_PANELS stand flush with the wall; any boat breaks one).
 *
 * WHAT YOU SEE. From the main: the wall above and between the slabs is webbed with thin glowing blue cracks, and blue light leaks
 * out round them: a wall that is lit from behind. Through the break: a narrow blue crevasse, its banded pale-ice walls arching over
 * the water and leaving a slit at the crown where the sky shows, lit rims and a lamp every 12 m, a neon rib every 64 m, four
 * steady cyan lights.
 *
 * CLUE: `frost:crevasse:seam`, the web of glowing cracks over the false wall.
 */
import { FROST_CREVASSE_PANELS } from '../../../layouts/frostmaw/routes';
import { GeoBuilder } from '../../kit/GeoBuilder';
import { ICE, Owned, addLights, buildEdges, buildShell, cullAsRoom, kitSink, makeProp, wallFrame, type RoomBuilder } from './kit';

/** The crevasse's hall: a tall slot, slit at the crown. */
export const CREVASSE_PROFILE = { crownH: 34, spring: 0.5, squareness: 3, closure: 0.8, gap: 1.2 } as const;
/** The seam: how far past the slabs' first and last the web reaches along the wall, its width, and the height it climbs to, m. */
export const CREVASSE_SEAM = { reach: 8, width: 0.4, top: 15 } as const;

export const buildBlueCrevasse: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const from = Math.max(0, room.mouthS - 6);
  const to = room.length - 60;
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z);
  buildShell(ctx, shared.clear, room, sink, { name: 'crevasse', s0: from, s1: to, profile: CREVASSE_PROFILE });
  buildEdges(ctx, shared.clear, room, sink);
  addLights(ctx, room, 4, { s0: from, s1: to, intensity: 1600, height: 12 });

  // the web over the false wall: a ragged horizontal seam over the slabs' tops, and cracks that climb from it
  const rng = ctx.rng('frost:crevasse:seam');
  const slabs = FROST_CREVASSE_PANELS;
  const s0 = slabs.s[0]! - slabs.depth / 2 - CREVASSE_SEAM.reach;
  const s1 = slabs.s[slabs.s.length - 1]! + slabs.depth / 2 + CREVASSE_SEAM.reach;
  const seam = new GeoBuilder();
  const strip = (rows: Array<{ s: number; h: number }>): void => {
    const pts: number[] = [];
    for (const r of rows) {
      const f = wallFrame(ctx, room, r.s, 0.12, r.h);
      for (const c of [-1, 1] as const) pts.push(f.x, f.y + c * CREVASSE_SEAM.width * 0.5, f.z);
    }
    // columns span the crack's thickness (up), rows run along the wall: the face is across the water when `flip` matches the side
    seam.grid(rows.length, 2, pts, { flip: room.side < 0 });
  };
  const horizontal: Array<{ s: number; h: number }> = [];
  for (let s = s0; s <= s1; s += 3) horizontal.push({ s, h: slabs.height + 0.3 + (rng() - 0.5) * 1.2 });
  strip(horizontal);
  for (const s of [slabs.s[0]! - 3, slabs.s[1]!, slabs.s[2]! + 3, (s0 + slabs.s[0]!) / 2, (s1 + slabs.s[2]!) / 2]) {
    const rows: Array<{ s: number; h: number }> = [];
    let drift = 0;
    for (let h = slabs.height + 0.3; h <= CREVASSE_SEAM.top; h += 1.4) {
      drift = Math.max(-2.5, Math.min(2.5, drift + (rng() - 0.5) * 1.6));
      rows.push({ s: s + drift, h });
    }
    // a vertical crack: rows climb, so the strip's thickness runs along the wall
    const pts: number[] = [];
    for (const r of rows) {
      const f = wallFrame(ctx, room, r.s, 0.12, r.h);
      for (const c of [-1, 1] as const) pts.push(f.x + f.tx * c * CREVASSE_SEAM.width * 0.5, f.y, f.z + f.tz * c * CREVASSE_SEAM.width * 0.5);
    }
    seam.grid(rows.length, 2, pts, { flip: room.side > 0 });
  }
  own.group(makeProp('frost:crevasse:seam', [{ builder: seam, material: ctx.materials.emissive(ICE.crack.color, ICE.crack.intensity) }]), ctx.root);
  // light leaking out round the slabs: a steady cyan light behind the wall, over the crevasse's first metres
  const leak = wallFrame(ctx, room, slabs.s[1]!, 4, 3);
  ctx.lights.add({ x: leak.x, y: leak.y, z: leak.z, color: '#7fe6ff', intensity: 1500, distance: 60 });
  cullAsRoom(ctx, own);
};
