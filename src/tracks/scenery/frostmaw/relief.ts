/**
 * FROSTMAW's cliff relief: the glacier faces broken into vertical fracture columns with deep crevices between them and stepped
 * ledges up each one, and cut every score of metres by a far deeper cleft running up the cliff. The columns and the clefts are
 * the cells of one pattern in the world's xz plane (textures.columnCell), so they stand upright on any wall; the glacier material
 * reads the very same pattern, so every crevice and cleft that is carved is also painted.
 * Only ever AWAY from the channel: the racing water is never narrowed (TerrainStyle.relief).
 */
import { smoothstep } from '../../../core/math';
import { columnCell, columnWarp } from './textures';

/** Metres of the deepest setback of a column, of a crevice between two, and of one ledge. */
export const RELIEF = { column: 1.9, crevice: 1.5, ledge: 0.55, ledges: 4 } as const;

/** The great clefts: the column pattern again, `scale` times as large and shifted, cut `depth` m back and dying out up the face. */
export const CLEFT = { scale: 2.6, ox: 31, oz: 57, depth: 3.2, low: 22, high: 36 } as const;

/** Setback (m, >= 0) of a glacier face at world (x, y, z), `h` metres over its water. */
export function faceRelief(x: number, y: number, z: number, h: number): number {
  if (h <= 0.2) return 0;
  const [wx, wz] = columnWarp(y);
  const c = columnCell(x + wx, z + wz);
  const id = c.id;
  const crevice = 1 - smoothstep(0.02, 0.3, c.edge);
  const deep = columnCell((x + wx) / CLEFT.scale + CLEFT.ox, (z + wz) / CLEFT.scale + CLEFT.oz);
  const cleft = (1 - smoothstep(0.02, 0.24, deep.edge)) * (1 - smoothstep(CLEFT.low, CLEFT.high, h));
  // each column breaks back in steps as it rises, at its own heights
  const tall = 7 + ((id * 7.31) % 1) * 11;
  const step = Math.floor((h + ((id * 13.7) % 1) * tall) / tall);
  const ledges = Math.min(RELIEF.ledges, step) * RELIEF.ledge;
  const k = 0.22 + 0.78 * smoothstep(1.5, 8, h);
  return (id * RELIEF.column + crevice * RELIEF.crevice + ledges + cleft * CLEFT.depth) * k;
}
