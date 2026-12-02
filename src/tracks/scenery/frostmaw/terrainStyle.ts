/**
 * FROSTMAW FJORD terrain style (Arctic Technical): glossy blue-white glacier ice cliffs up to 160 m over the water in the
 * Cathedral (Shelf, Gorge, Glacier), stepped meltwater terraces, low frozen banks along the Icebreaker Strait and the Skerry Bay,
 * a quay in the harbor, and snow fields and peaks closing the horizon.
 *
 * The cliffs follow the water: every crest is an elevation ABOVE THE MAIN-LINE WATER at the same main distance (PLATEAU), so a
 * hidden route that leaves the loop keeps a cliff of the same height beside it. The land function (what the far end of every wall
 * settles on and what the far field meshes) reads the same table through a coarse grid of main-line samples built in `prepare`.
 *
 * Materials (the library's fixed kinds; nothing darker than ice): 'yachtWhite' for ice faces (smooth, clear-coated, takes the cool
 * sky), 'plaster' for snow (ledges, plateau, the land fill), 'rock' for the moraine and the floors, 'concrete' for the quay.
 *
 * Ranges of the main line (landmarks.ts FROST_SECTORS): harbor 0-519, shelf 519-755, gorge 755-1256, glacier 1256-1491,
 * terraces 1491-2011, strait 2011-2481, cavern 2481-3107, bay 3107-3762, cascade 3762-4345, glide 4345-4858.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import type { TrackLayout, TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { fbm3, ridged3 } from '../kit/noise';
import { keyed } from '../terrain/styleKit';
import type {
  FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec,
} from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';
import * as secretOmit from './secrets/omit';

/** Height of the clifftop / snow plateau over the main-line water at main distance s (m). Smoothly interpolated. */
export const PLATEAU: ReadonlyArray<readonly [s: number, rel: number]> = [
  [0, 9], [470, 9], [545, 40], [700, 105], [860, 150], [1256, 158], [1440, 135], [1491, 112],
  [1750, 92], [2011, 66], [2200, 34], [2400, 30], [2481, 56], [2800, 58], [3107, 54], [3250, 30], [3400, 9],
  [3700, 9], [3790, 40], [4000, 48], [4345, 30], [4500, 10], [4858, 9],
];

/** Fractions along the loop where an ice wall needs a lean (hanging ice) rather than a plain face, by sector id. */
interface FaceDesign {
  lean: number; ledge: number; rough: number; uneven: number; upperFrom: number; plateau: number; hill: number;
}

const FACES: ReadonlyArray<readonly [s: number, design: FaceDesign]> = [
  // shelf and gorge: the cathedral. Near-vertical, many fractures (rough), snow ledges (ledge)
  [519, { lean: 0.05, ledge: 3.2, rough: 3.6, uneven: 0.85, upperFrom: 3, plateau: 40, hill: 14 }],
  [900, { lean: 0.02, ledge: 3.8, rough: 4.4, uneven: 0.9, upperFrom: 3, plateau: 46, hill: 16 }],
  // glacier face: a smooth tall wall over the corner
  [1256, { lean: 0.01, ledge: 2.2, rough: 2.6, uneven: 0.55, upperFrom: 4, plateau: 60, hill: 12 }],
  [1500, { lean: 0.07, ledge: 6.5, rough: 2.6, uneven: 0.6, upperFrom: 2, plateau: 38, hill: 10 }], // terrace risers
  [2011, { lean: 0.1, ledge: 4.0, rough: 2.8, uneven: 0.7, upperFrom: 2, plateau: 36, hill: 12 }],
  [3107, { lean: 0.12, ledge: 5.0, rough: 3.0, uneven: 0.75, upperFrom: 2, plateau: 36, hill: 10 }], // cascade
];

function faceAt(m: number): FaceDesign {
  let k = 0;
  while (k < FACES.length - 1 && FACES[k + 1]![0] <= m) k++;
  return FACES[k]![1];
}

interface MainSample { x: number; z: number; y: number; s: number }

let samples: MainSample[] = [];
let cellMap = new Map<number, number[]>();
let mainLength = 4858;
const CELL = 90;
const cellKey = (ix: number, iz: number): number => (ix + 4096) * 8192 + (iz + 4096);

/** Elevation of the main-line water at main distance s (from the samples built in prepare). */
function mainWater(m: number): number {
  if (samples.length === 0) return 0;
  const f = (((m % mainLength) + mainLength) % mainLength) / 40;
  const i = Math.min(samples.length - 1, Math.floor(f));
  const a = samples[i]!;
  const b = samples[Math.min(samples.length - 1, i + 1)]!;
  return a.y + (b.y - a.y) * (f - i);
}

/** Absolute crest of the ice wall at main distance m. */
export function crestAt(m: number): number {
  return mainWater(m) + keyed(PLATEAU, m);
}

/** The snow plateau around (x, z): inverse-distance blend of the plateau of the nearest main-line samples. */
function plateauAround(x: number, z: number): number {
  if (samples.length === 0) return 40;
  const ix = Math.floor(x / CELL);
  const iz = Math.floor(z / CELL);
  let sum = 0;
  let wsum = 0;
  let best = 1e18;
  let bestV = 40;
  for (let r = 1; r <= 3; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const list = cellMap.get(cellKey(ix + dx, iz + dz));
        if (!list) continue;
        for (const k of list) {
          const sm = samples[k]!;
          const d2 = (sm.x - x) * (sm.x - x) + (sm.z - z) * (sm.z - z);
          const v = sm.y + keyed(PLATEAU, sm.s);
          const w = 1 / (d2 + 900);
          sum += v * w;
          wsum += w;
          if (d2 < best) { best = d2; bestV = v; }
        }
      }
    }
    if (wsum > 0 && r >= 2) break;
  }
  return wsum > 0 ? sum / wsum : bestV;
}

/** Mountain mass rising with distance from the course (0 near it): the snow peaks closing the horizon. */
function mountains(x: number, z: number, dist: number): number {
  const t = smoothstep(380, 1500, dist);
  if (t <= 0) return 0;
  const ridge = ridged3(x * 0.0017, 7.1, z * 0.0017, 4);
  const mass = fbm3(x * 0.001 + 31, 3.7, z * 0.001 - 9, 3);
  return t * t * (60 + 480 * (0.2 + 0.8 * ridge) * (0.5 + 0.9 * mass));
}

/** The glossy ice face of the cathedral, to a crest `crestAbs` (absolute elevation). */
function iceFace(q: WallQuery, crestAbs: number): WallSpec {
  const f = faceAt(q.mainS);
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'yachtWhite', upperMaterial: 'plaster', upperFrom: f.upperFrom, landMaterial: 'plaster', H,
    lean: f.lean, ledge: f.ledge, rough: f.rough, uneven: f.uneven, plateau: f.plateau, fall: 150, fallDrop: 0.4 * H, hill: f.hill,
  });
}

/** Frozen bank / beach / quay: low land beside open water (harbor quay, strait banks, skerry shores). */
function bank(q: WallQuery, crestAbs: number): WallSpec {
  const m = q.mainS;
  const harbor = m < 540 || m > 4440;
  const H = crestAbs - q.cy;
  // a banked corner raises the water on its outer edge (up to 14 m in the bay): the shore must stand above THAT edge or the
  // profile turns into a 230 m open shelf and the far nodes of the wall fan out by 90 m between two rows
  const up = Math.max(0, q.yEdge - q.cy);
  if (harbor) {
    // a stone quay with snow over it
    return makeSpec({
      type: 'shelf', material: 'concrete', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster', H: Math.max(Math.min(H, 8), up + 4),
      reach: 15, ledge: 0, plateau: 38, fall: 120, fallDrop: 0.3 * H, hill: 8, rough: 1.4,
    });
  }
  const bay = m > 3107 && m < 3770;
  return makeSpec({
    type: 'shelf', material: bay ? 'rock' : 'yachtWhite', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster',
    H: Math.max(bay ? Math.min(H, 7) : Math.min(H, 24), up + 5), reach: bay ? 24 : 34, ledge: bay ? 0 : 6, plateau: 40, fall: 160,
    fallDrop: 0.5 * H, hill: bay ? 6 : 14, rough: 2,
  });
}

/**
 * A level route's doorway mouth on the main loop (the shape of the secrets agent's `frostmawSecretMouths()` entries): the
 * generic wall is not built over [s0, s1] on `side`.
 */
export interface SecretMouth { key: string; s0: number; s1: number; side: -1 | 0 | 1 }

/**
 * What ./secrets/omit exports as `frostmawSecretMouths`, read through the module namespace so the style also builds while
 * the export does not exist yet (a stub secrets module): then there are no mouths and the wall is whole.
 */
export function secretMouths(): readonly SecretMouth[] {
  const ns = secretOmit as unknown as { frostmawSecretMouths?: () => readonly SecretMouth[] };
  return 'frostmawSecretMouths' in ns && typeof ns.frostmawSecretMouths === 'function' ? ns.frostmawSecretMouths() : [];
}

export const frostmawTerrainStyle: TerrainStyle = {
  seaLevel: -12,
  fill: true,

  prepare(_layout: TrackLayout, spline: TrackSpline): void {
    const s = createTrackSample();
    mainLength = spline.mainLength;
    samples = [];
    cellMap = new Map();
    const n = Math.ceil(mainLength / 40) + 1;
    for (let i = 0; i < n; i++) {
      const at = Math.min(mainLength, i * 40);
      spline.sampleAt(0, at, 0, s);
      const idx = samples.length;
      samples.push({ x: s.cx, z: s.cz, y: s.cy, s: at });
      const key = cellKey(Math.floor(s.cx / CELL), Math.floor(s.cz / CELL));
      const l = cellMap.get(key);
      if (l) l.push(idx); else cellMap.set(key, [idx]);
    }
  },

  land(x: number, z: number, dist: number): number {
    const rolling = (fbm3(x * 0.004, 2.3, z * 0.004, 3) - 0.5) * 2;
    const t = smoothstep(0, 220, dist);
    // near the channels the land is the cliff plateau; away from them it sinks to a snow field before the peaks rise
    const field = plateauAround(x, z) * (1 - 0.28 * t) + 14 * rolling;
    return field + mountains(x, z, dist);
  },

  wall(q: WallQuery, out: WallBlend): void {
    const crest = crestAt(q.mainS);
    out.a = iceFace(q, crest);
    out.b = bank(q, crest);
    out.mix = smoothstep(0.1, 0.9, q.soft);
  },

  floor(q: FloorQuery): FloorSpec {
    const material: MaterialKind = q.wall === 'hard' ? 'rock' : 'sand';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: 0.2 };
  },

  omitRow(branch: number, s: number): boolean {
    return secretOmit.frostmawSecretOmit(branch, s);
  },

  /** The wall is cut over every level route's doorway mouth (a doorway in an uncut wall is a physics window in solid rock). */
  skips(): SkipRange[] {
    return secretMouths().map((m) => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side }));
  },

  tunnel(def: TunnelDef): TunnelStyle {
    if (def.kind === 'cave') {
      // the spiral crosses over its own exit canyon: that canyon's cliff must not stand inside the cave (clearAir)
      return { material: 'yachtWhite', floorMaterial: 'rock', spring: 0.42, rough: 1.8, shape: 'rock', exterior: true, clearAir: true };
    }
    return { material: 'yachtWhite', floorMaterial: 'rock', spring: 0.5, rough: 0.4, shape: 'vault', exterior: true };
  },

  /** Aurora light through the cavern roof: three shafts on the outer half of the spiral, clear of every other channel. */
  skylights(layout: TrackLayout): SkylightSpec[] {
    const out: SkylightSpec[] = [];
    layout.tunnels.forEach((t, i) => {
      if (t.kind !== 'cave') return;
      const len = t.s1 - t.s0;
      [0.3, 0.52, 0.74].forEach((f, k) => out.push({ tunnel: i, s: t.s0 + len * f, u: (k % 2 === 0 ? 0.5 : -0.5), radius: 3.4 + 0.5 * k, rise: 30 }));
    });
    return out;
  },

  backdrop: { kind: 'ring', material: 'plaster', accent: 'rock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};
