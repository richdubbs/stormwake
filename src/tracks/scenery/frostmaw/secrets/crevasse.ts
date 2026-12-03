/**
 * THE BLUE CREVASSE (route 3, 'panel' / level): a slot in the ice behind a false wall of cracked ice on the main's right bank (the
 * three breakable slabs of routes.ts FROST_CREVASSE_PANELS stand flush with the wall; any boat breaks one).
 *
 * WHAT YOU SEE. From the main: the glacier face stands over the doorway, split round the opening by thin branching fissures with
 * blue light leaking out of them, and the cracked slabs of the false wall stand before it. Through the break: a narrow blue crevasse,
 * broken lit ice arching over the water and leaving a slit at the crown where the sky shows, columns, icicles and snow banks, thin
 * lit rims and an ice lantern every 12 m, a thick ice arch every 64 m, four steady cyan lights. Outside, the slot is a ridge of
 * ice, not a sheet.
 *
 * CLUE: `frost:crevasse:seam`, the web of thin recessed fissures with a faint blue light inside them round the false wall.
 */
import { FROST_CREVASSE_PANELS } from '../../../layouts/frostmaw/routes';
import { GeoBuilder } from '../../kit/GeoBuilder';
import { buildHallDetail, iceColumn, kerbRubble } from './detail';
import { MouthWall, fissure, layFissures, type CrackPoint } from './doorway';
import { buildMassif } from './exterior';
import { CREVASSE_PROFILE, crevasseSpan } from './halls';
import { horn } from './headland';
import {
  CLEAR_H, ICE, Owned, addLights, buildEdges, buildShell, cullAsRoom, kitSink, makeProp, roomMaterials, wallFrame, type RoomBuilder, type ShellOptions,
} from './kit';

/** The crevasse's hall: a tall slot, slit at the crown. */
export { CREVASSE_PROFILE };
/** The seam: how far past the slabs' first and last the web reaches along the wall, its width, and the height it climbs to, m. */
export const CREVASSE_SEAM = { reach: 12, width: 0.4, top: 34 } as const;
/** The ice buttress before the way out: route distance, metres outside the half width, radius, height over the water, m. */
const BUTTRESS: ReadonlyArray<readonly [s: number, out: number, r: number, h: number]> = [[323.4, 1.75, 1.15, 20], [325.6, 1.8, 1.35, 25], [328, 1.95, 1.3, 27], [333.5, 2.35, 1.05, 18]];

/** Where the ridge's face by the way out stands flat through the loop's cliff: [main s, metres outside the half width, height, radius]. */
const SHOULDER: ReadonlyArray<readonly [s: number, out: number, h: number, r: number]> = [[2233, 3.5, 23, 2.9], [2239.5, 3.1, 14, 2.3], [2246, 3.8, 27, 3.1]];

/** Pinnacles standing against the outside of the slot where the loop's air leaves it unwrapped: route distance from and to, side. */
const STANDS: ReadonlyArray<readonly [tag: string, from: number, to: number, side: 1 | -1, out: number]> = [
  ['in', 58, 142, -1, 4.6], ['out', -66, 3, 1, 0],
];

/**
 * At both ends the slot cannot be wrapped (its ridge would stand in the loop's air), and from out on the loop its walls showed
 * as pale cloths hung with a ruled head and hem. Pinnacles of glacier ice of very different height stand up them from under the
 * water. A negative stretch is counted back from `to`.
 */
function standingIce(ctx: Parameters<RoomBuilder>[0], clear: Parameters<RoomBuilder>[2]['clear'], room: Parameters<RoomBuilder>[1], to: number): void {
  for (const [tag, a, b, side, out] of STANDS) {
    const rnd = ctx.rng(`frost:crevasse:pinnacles:${tag}`);
    let k = 0;
    for (let s = a < 0 ? to + a : a; s < (a < 0 ? to + b : b); s += 3.4 + rnd() * 3.6, k++) {
      const tall = k % 3 === 0;
      const r = tall ? 2.2 + rnd() * 1.2 : 0.9 + rnd() * 1.1;
      const high = tall ? 25 + rnd() * 14 : 5 + rnd() * 13;
      const at = Math.min(room.length, s);
      const edge = ctx.frame(room.branch, at, 0, 0);
      const f = ctx.frame(room.branch, at, side * (edge.halfWidth + out + r * 1.15 + 0.2 + rnd() * 0.9), 0);
      if (clear.blockedColumn(f.x, f.z, f.y, f.y + high, r * 1.3, room.branch, s)) continue;
      const g = ctx.kit.terrain('yachtWhite', f.x, f.z);
      g.waterY = f.y;
      // (the tall ones lean toward the slot at their heads, over water nothing passes through, and so close on the wall)
      const lean = tall ? -side * r * 1.5 : 0;
      horn(g, f.x, f.z, f.y - 2, f.y + high, r, (s * 41) | 0, f.rx * lean + (rnd() - 0.5) * 1.6, f.rz * lean + (rnd() - 0.5) * 1.6, tall ? 10 : 6, 8);
    }
  }
}

/** Pinnacles of the loop's own ice before that flat face. */
function shoulderIce(ctx: Parameters<RoomBuilder>[0], clear: Parameters<RoomBuilder>[2]['clear']): void {
  const rnd = ctx.rng('frost:crevasse:shoulder');
  for (const [s, out, h, r] of SHOULDER) {
    const mid = ctx.frame(0, s, 0, 0);
    const f = ctx.frame(0, s, mid.halfWidth + out, 0);
    if (clear.blockedColumn(f.x, f.z, mid.y, mid.y + h, r * 1.2, 0, s)) continue;
    const g = ctx.kit.terrain('yachtWhite', f.x, f.z);
    g.waterY = mid.y;
    horn(g, f.x, f.z, mid.y - 2, mid.y + h, r, (s * 23) | 0, f.rx * 1.8 + (rnd() - 0.5), f.rz * 1.8 + (rnd() - 0.5), 9, 8);
  }
}

export const buildBlueCrevasse: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const [from, to] = crevasseSpan(room.mouthS, room.length);
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  const sink = kitSink(ctx, mid.x, mid.z);
  // over the way in, neither the arch nor the ridge may reach across the loop at any height (from the water that part hung
  // over its right side as a flat-edged awning)
  const opt: ShellOptions = {
    name: 'crevasse', s0: from, s1: to, profile: CREVASSE_PROFILE, massifClearH: 90, clearH: (s) => (s < room.mouthS + 70 ? 90 : CLEAR_H),
  };
  buildShell(ctx, shared.clear, room, sink, opt);
  buildMassif(ctx, shared.clear, room, sink, opt);
  buildHallDetail(ctx, shared.clear, room, sink, opt);
  kerbRubble(ctx, shared.clear, room, sink, 104, room.length - 80);
  // toward the way out the loop's own wall shoulders through the right side of the shell as a dark upright slab: a buttress of
  // broken ice stands in front of it, wholly outside the half width
  for (const [s, out, r, h] of BUTTRESS) {
    const edge = ctx.frame(room.branch, s, 0, 0);
    const f = ctx.frame(room.branch, s, edge.halfWidth + out, 0);
    iceColumn(sink.paint(ICE.shell[0][1]), f.x, f.z, f.y - 1.5, f.y + h, r, s * 0.37, f.y - 3, 9, 7);
  }
  standingIce(ctx, shared.clear, room, to);
  shoulderIce(ctx, shared.clear);
  buildEdges(ctx, shared.clear, room, sink);
  addLights(ctx, room, 4, { s0: from, s1: to, intensity: 1600, height: 12 });

  // the glacier face over the doorway window, open only where the crevasse runs through it
  const slabs = FROST_CREVASSE_PANELS;
  const centre = slabs.s[1]!;
  const face = new MouthWall(ctx, shared.clear, room);
  const here = wallFrame(ctx, room, centre, 0, 0);

  // the web: thin recessed fissures running out of the doorway's two jambs and over its head, carved into the face
  const rng = ctx.rng('frost:crevasse:seam');
  const s0 = slabs.s[0]! - slabs.depth / 2 - CREVASSE_SEAM.reach;
  const s1 = slabs.s[slabs.s.length - 1]! + slabs.depth / 2 + CREVASSE_SEAM.reach;
  const lines: CrackPoint[][] = [
    ...fissure(rng, s0 + 13, 1.2, Math.PI * 0.84, 13, CREVASSE_SEAM.width, 2),
    ...fissure(rng, s0 + 11, 6, Math.PI * 0.62, 17, CREVASSE_SEAM.width * 0.9, 1),
    ...fissure(rng, s1 - 12, 1.4, Math.PI * 0.14, 12, CREVASSE_SEAM.width, 2),
    ...fissure(rng, s1 - 11, 8, Math.PI * 0.42, 15, CREVASSE_SEAM.width * 0.85, 1),
    ...fissure(rng, centre - 15, 25.5, 0.1, 13, CREVASSE_SEAM.width * 0.7, 1),
    ...fissure(rng, centre + 3, 26, Math.PI * 0.55, CREVASSE_SEAM.top - 24, CREVASSE_SEAM.width * 0.7, 1),
  ];
  face.carve(lines, 1.0, 1.3);
  face.build(ctx.kit.terrain('yachtWhite', here.x, here.z), null);
  const core = new GeoBuilder();
  const seam = new GeoBuilder();
  seam.waterY = face.water[0]!;
  layFissures(face, lines, core, seam, true);
  own.group(makeProp('frost:crevasse:seam', [
    { builder: core, material: ctx.materials.emissive(ICE.crack.color, ICE.crack.intensity) },
    { builder: seam, material: roomMaterials(ctx).fissure, terrain: true },
  ]), ctx.root);
  // light leaking out round the slabs: a steady cyan light behind the wall, over the crevasse's first metres
  const leak = wallFrame(ctx, room, slabs.s[1]!, 4, 3);
  ctx.lights.add({ x: leak.x, y: leak.y, z: leak.z, color: '#7fe6ff', intensity: 1500, distance: 60 });
  cullAsRoom(ctx, own, 520);
};
