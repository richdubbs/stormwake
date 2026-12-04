/**
 * FROSTMAW FJORD terrain style (Arctic Technical): stratified blue glacier ice cliffs up to 160 m over the water in the
 * Cathedral (Shelf, Gorge, Glacier), broken meltwater terraces, frozen banks along the Icebreaker Strait and the Skerry Bay,
 * a stone quay in the harbor, and snow fields and ridged peaks closing the horizon.
 *
 * The cliffs follow the water: every crest is an elevation ABOVE THE MAIN-LINE WATER at the same main distance (PLATEAU), so a
 * hidden route that leaves the loop keeps a cliff of the same height beside it. The land function (what the far end of every wall
 * settles on and what the far field meshes) reads the same table through a coarse grid of main-line samples built in `prepare`.
 *
 * Materials: the course repaints five terrain kinds with its own (./materials, through TerrainStyle.materials): 'yachtWhite' is the
 * glacier ice of the faces, 'plaster' snow (ledges, plateau, the land fill, the peaks, with rock breaking out where it is steep),
 * 'rock' dark layered basalt (moraine, banks, channel beds), 'concrete' the harbor's cut quay stone and 'marble' the cavern's ice.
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
import { frostTerrainMaterials } from './materials';
import { hallAir } from './secrets/halls';
import * as secretOmit from './secrets/omit';
import { Clearance, kerbCrest } from './secrets/kit';
import { faceRelief } from './relief';

/** Height of the clifftop / snow plateau over the main-line water at main distance s (m). Smoothly interpolated. */
export const PLATEAU: ReadonlyArray<readonly [s: number, rel: number]> = [
  [0, 9], [470, 9], [545, 40], [700, 105], [860, 150], [1256, 158], [1440, 135], [1491, 112],
  [1750, 92], [2011, 66], [2200, 34], [2400, 30], [2481, 56], [2800, 58], [3107, 54], [3250, 30], [3400, 9],
  [3700, 9], [3790, 40], [4000, 48], [4345, 30], [4500, 10], [4858, 9],
];

/** Height of the harbor quay's coping over the water, m. */
export const QUAY_H = 3.2;
/**
 * The docked research ship's berth on the right bank (main-line s): there the bank shelves under her instead of a quay face.
 * It reaches 14 m aft of her stern (she lies about s 140, 54 m long: ./harbor) and forward to the Lock Cut's way in.
 */
export const SHIP_BERTH = { s0: 99, s1: 207, side: 1 as const, ease: 9 };

/** Fractions along the loop where an ice wall needs a lean (hanging ice) rather than a plain face, by sector id. */
interface FaceDesign {
  lean: number; ledge: number; rough: number; uneven: number; upperFrom: number; plateau: number; hill: number;
}

const FACES: ReadonlyArray<readonly [s: number, design: FaceDesign]> = [
  // shelf and gorge: the cathedral. Near-vertical, deeply broken (rough), narrow snow ledges
  [519, { lean: 0.08, ledge: 0.95, rough: 5.4, uneven: 0.95, upperFrom: 5, plateau: 40, hill: 16 }],
  [900, { lean: 0.05, ledge: 1.0, rough: 5.8, uneven: 0.95, upperFrom: 5, plateau: 46, hill: 18 }],
  // glacier face: a tall broken wall over the corner
  [1256, { lean: 0.03, ledge: 0.7, rough: 4.4, uneven: 0.7, upperFrom: 6, plateau: 60, hill: 14 }],
  [1500, { lean: 0.2, ledge: 0.9, rough: 5.2, uneven: 0.95, upperFrom: 5, plateau: 38, hill: 12 }], // terrace walls
  [2011, { lean: 0.22, ledge: 0.8, rough: 5.0, uneven: 0.9, upperFrom: 5, plateau: 36, hill: 14 }],
  [3107, { lean: 0.24, ledge: 0.8, rough: 5.0, uneven: 0.9, upperFrom: 5, plateau: 36, hill: 13 }], // cascade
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

/** Mountain mass rising with distance from the course (0 near it): fjord walls, then the snow peaks closing the horizon. */
function mountains(x: number, z: number, dist: number): number {
  // a broken line of fjord walls standing a few hundred metres off the water: they give the open sectors their scale
  // (beyond the reach of the channel walls' own outer aprons, which a bend can drag back to the water's side as thin sheets)
  const wallBand = smoothstep(350, 450, dist) * (1 - smoothstep(560, 860, dist));
  const walls = wallBand <= 0 ? 0 : wallBand * 150 * smoothstep(0.46, 0.7, fbm3(x * 0.0031 - 4, 1.9, z * 0.0031 + 12, 3)) * (0.55 + 0.9 * ridged3(x * 0.0085, 2.2, z * 0.0085, 3));
  const t = smoothstep(380, 1500, dist);
  if (t <= 0) return walls;
  const ridge = ridged3(x * 0.0019, 7.1, z * 0.0019, 4);
  const mass = fbm3(x * 0.001 + 31, 3.7, z * 0.001 - 9, 3);
  const crag = ridged3(x * 0.0075 + 5, 4.4, z * 0.0075, 3);
  return walls + t * t * (60 + 500 * (0.12 + 0.88 * ridge * ridge) * (0.5 + 0.9 * mass) + 90 * crag);
}

/** The main loop every 4 m and the course's spline, for the hidden routes' beds (set by prepare). */
let mainRun: Array<{ x: number; z: number; y: number; hw: number; depth: number }> = [];
let routeSpline: TrackSpline | null = null;
/**
 * Where the home glide, the cascade's last hairpin and the veil's way out meet, the land between them lies low: all three stop
 * short there, and a field filled at clifftop height hung over their ends as sheets in the air, with its rocks floating on them.
 */
const GLIDE_KNOT = { s: 4372, u: 78, height: 25, inner: 60, outer: 130 } as const;
let glideKnot = { x: 1e9, z: 1e9 };
/**
 * The narrow ground between the cascade and the Meltwater Veil's hall: both walls' aprons stop within metres of their crests there,
 * and a field filled at the surrounding clifftop height stood out of that gap as a crown of tall flat snow triangles on the wall.
 */
const VEIL_RIB = { s: 3892, u: 40, height: 36.5, inner: 20, outer: 46 } as const;
let veilRib = { x: 1e9, z: 1e9 };

/** The Blue Crevasse's inner wall where its route (branch 3) closes on the strait again, from route distance s0 on. */
const CREVASSE_JOIN = { branch: 3, side: -1, s0: 292 } as const;

const drownedWall = (): WallSpec => makeSpec({ type: 'shelf', material: 'rock', upperMaterial: 'rock', H: -8, reach: 6, ledge: 0, plateau: 0.6, fall: 3, fallDrop: 2, hill: 0, rough: 0.2 });

/** Metres by which the point (x, z) at water level y lies inside the main channel (negative: outside it). */
function insideMain(x: number, z: number, y: number): { depth: number; cx: number; cz: number } {
  let depth = -Infinity; let cx = x; let cz = z;
  for (const m of mainRun) {
    if (Math.abs(m.y - y) > 3) continue;
    const d = m.hw - Math.hypot(m.x - x, m.z - z);
    if (d > depth) { depth = d; cx = m.x; cz = m.z; }
  }
  return { depth, cx, cz };
}

/**
 * Whether a hidden route's wall on this side would stand in the main channel's own water: either the route has rejoined (the
 * whole of it lies inside the channel), or this edge lies in (or on) the channel and the wall grows from there further in,
 * towards the channel's middle.
 */
function drownedEdge(q: WallQuery): boolean {
  if (q.branch === 0 || !routeSpline) return false;
  if (rejoined(q.branch, q.s)) return true;
  const p = routeSpline.sampleAt(q.branch, q.s, 0, createTrackSample());
  const ox = p.rx * q.side; const oz = p.rz * q.side;
  const x = p.cx + ox * q.hw; const z = p.cz + oz * q.hw;
  const at = insideMain(x, z, q.cy);
  return at.depth > -1 && ox * (x - at.cx) + oz * (z - at.cz) < 0;
}

/** The last rows of a level route, where the whole of it lies inside the main channel: nothing of its own is built there. */
function rejoined(branch: number, s: number): boolean {
  if (branch === 0 || !routeSpline || s < routeSpline.branchInfo(branch).length * 0.6) return false;
  const p = routeSpline.sampleAt(branch, s, 0, createTrackSample());
  return [-1, 1].every((side) => insideMain(p.cx + p.rx * side * p.halfWidth, p.cz + p.rz * side * p.halfWidth, p.cy).depth > 0.5);
}

/** How steeply the glacier's strata step back (metres up per metre back). */
const ICE_TREAD = 1.9;

/** The glossy ice face of the cathedral, to a crest `crestAbs` (absolute elevation). */
function iceFace(q: WallQuery, crestAbs: number): WallSpec {
  const f = faceAt(q.mainS);
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'yachtWhite', upperMaterial: 'plaster', upperFrom: f.upperFrom, landMaterial: 'plaster', H,
    lean: f.lean, ledge: f.ledge, rough: f.rough, uneven: f.uneven, plateau: f.plateau, fall: 150, fallDrop: 0.4 * H, hill: f.hill,
    // no level shelves running the length of the cliff (the columns carry their own ledges, each at its own height)
    tread: ICE_TREAD,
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
    const into = Math.min(m - (SHIP_BERTH.s0 - SHIP_BERTH.ease), SHIP_BERTH.s1 + SHIP_BERTH.ease - m) / SHIP_BERTH.ease;
    if (q.side === SHIP_BERTH.side && into > 0.5) {
      return makeSpec({
        type: 'shelf', material: 'rock', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster', H: Math.max(Math.min(H, 6), up + 4),
        reach: 16, ledge: 0, plateau: 38, fall: 120, fallDrop: 0.3 * H, hill: 5, rough: 0.8,
      });
    }
    // a stone quay: a plumb face to the coping, a snowed-over apron behind it (the harbor module dresses both)
    return makeSpec({
      type: 'rise', material: 'concrete', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster', H: Math.max(QUAY_H, up + 2.4),
      lean: 0.03, ledge: 0, rough: 0.12, uneven: 0.1, plateau: 44, fall: 130, fallDrop: 2, hill: 3.5,
    });
  }
  const bay = m > 3107 && m < 3770;
  return makeSpec({
    type: 'shelf', material: bay ? 'rock' : 'yachtWhite', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster',
    H: Math.max(bay ? Math.min(H, 7) : Math.min(H, 24), up + 5), reach: bay ? 24 : 30, ledge: bay ? 0 : 0.6, plateau: 40, fall: 160,
    fallDrop: 0.5 * H, hill: bay ? 8 : 15, rough: bay ? 2.6 : 4.6,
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

/**
 * Where a level route comes back through the main loop's wall although the terrain cannot cut it for itself: the Calving Flank's
 * rows are omitted (no footprint), so its way out needs its own window, closed by a plug of ice until the glacier calves
 * (secrets/flank.ts). Measured from the spline in `prepare`.
 */
let routeExits: SecretMouth[] = [];
function measureExits(layout: TrackLayout, spline: TrackSpline): SecretMouth[] {
  const branch = layout.branches.findIndex((b) => b.secret?.id === 'calving-flank');
  const door = branch > 0 ? layout.branches[branch]!.doorway : undefined;
  if (!door || branch >= spline.branchCount) return [];
  const side = door.side;
  const main = spline.samples(0);
  const route = spline.samples(branch);
  for (let i = route.length - 1; i >= 0; i--) {
    const n = route[i]!;
    let best = Infinity;
    let at = main[0]!;
    for (const m of main) {
      const d = (m.x - n.x) ** 2 + (m.z - n.z) ** 2 + (m.y - n.y) ** 2 * 4;
      if (d < best) { best = d; at = m; }
    }
    if (((n.x - at.x) * at.rx + (n.z - at.z) * at.rz) * side > at.w) {
      return [{ key: 'flank-exit', s0: Math.floor(at.s - 34), s1: Math.ceil(at.s + 30), side }];
    }
  }
  return [];
}

/** Every opening of the main loop's walls: the hidden routes' doorways and the measured ways out. */
export function openings(): readonly SecretMouth[] {
  return routeExits.length > 0 ? [...secretMouths(), ...routeExits] : secretMouths();
}

/** The measured ways out (empty before the terrain was prepared). */
export function secretExits(): readonly SecretMouth[] { return routeExits; }

/** How far past its mouth the Lock Cut runs flush against the loop's right edge (m of the loop). */
export const LOCK_FLUSH_M = 68;

/** The stretches of the loop whose ice faces stand in fracture columns (shelf to strait, and the cascade). */
export const COLUMN_RANGES: ReadonlyArray<readonly [number, number]> = [[525, 2481], [3770, 4345]];
/**
 * Stretches of the loop whose cliff tops are broken into spurs, towers and deep notches, with the height each may swing, m: seen
 * against the sky an even crest under an even band of land read as a concrete dam carried round the course.
 */
const BROKEN_CRESTS: ReadonlyArray<readonly [s0: number, s1: number, swing: number]> = [[452, 660, 10], [1430, 1900, 15], [3780, 4335, 11]];

/** How far the crest at main distance s on `side` stands above (or below) the sector's level, m. */
export function crestBreak(side: -1 | 1, s: number): number {
  let swing = 0;
  for (const [a, b, h] of BROKEN_CRESTS) swing = Math.max(swing, h * smoothstep(a, a + 45, s) * (1 - smoothstep(b - 45, b, s)));
  if (swing <= 0) return 0;
  const broad = (fbm3(s * 0.019 + side * 17.3, 0.7, side * 3.9, 2) - 0.5) * 2.3;
  const sharp = ridged3(s * 0.043 + side * 5.1, 2.2, 1.9, 2);
  const tower = Math.max(0, sharp - 0.66) * 3.6;
  const notch = Math.max(0, 0.34 - sharp) * 2.6;
  return swing * (broad + tower - notch) * columnsBeside(side, s);
}

/**
 * The frozen banks seen end on down a long straight (the Icebreaker Strait's left, the Home Glide): [side, main s from, to]. At
 * one height and depth with level treads they read as a ruled wall, so each is broken into headlands of tall ice, deep bays and
 * low saddles.
 */
export const BROKEN_BANKS: ReadonlyArray<readonly [side: -1 | 0 | 1, s0: number, s1: number]> = [[-1, 2004, 2425], [0, 4296, 4445]];

/** How much of the broken bank's shape applies at (side, main s): 0 away from it and at a doorway. */
export function bankBreak(side: -1 | 1, s: number): number {
  let k = 0;
  for (const [on, a, b] of BROKEN_BANKS) if (on === 0 || on === side) k = Math.max(k, smoothstep(a, a + 26, s) * (1 - smoothstep(b - 26, b, s)));
  return k <= 0 ? 0 : k * columnsBeside(side, s);
}

/** The broken bank's own shape: how tall (0 a low saddle, 1 a high headland) and how far its foot stands back (0 proud, 1 a bay). */
export function bankShape(side: -1 | 1, s: number): { tall: number; back: number } {
  const head = fbm3(s * 0.027 + side * 9.4, 3.1, side * 2.2, 2);
  const teeth = ridged3(s * 0.071 + side * 3.3, 0.4, 6.6, 2);
  const tall = smoothstep(0.34, 0.68, head) * 0.72 + Math.max(0, teeth - 0.5) * 0.85 - Math.max(0, 0.36 - teeth) * 0.5;
  return { tall: Math.max(0, Math.min(1.15, tall)), back: smoothstep(0.38, 0.64, fbm3(s * 0.041 - side * 5.8, 7.7, 1.3, 2)) };
}

/** The hidden routes' last stretches, past their shells, where their own cliffs stand in the open: [branch, from route distance]. */
const OPEN_ENDS: Readonly<Record<number, number>> = { 3: 405, 4: 432, 5: 325 };
let roomClear: Clearance | null = null;

/** 0 at a doorway or way out in the loop's wall, 1 well away: its MouthWall joins the plain face and breaks it up itself. */
function columnsBeside(side: -1 | 1, s: number): number {
  let k = 1;
  for (const m of openings()) {
    if (m.side !== 0 && m.side !== side) continue;
    k = Math.min(k, smoothstep(9, 22, Math.max(m.s0 - s, s - m.s1, 0)));
  }
  return k;
}

const frostRelief: NonNullable<TerrainStyle['relief']> = {
  strata: 5,
  split(branch: number, _side: -1 | 1, s: number): number {
    if (branch === 0) return COLUMN_RANGES.some(([a, b]) => s > a && s < b) ? 2 : 1;
    const from = OPEN_ENDS[branch];
    return from !== undefined && s > from ? 2 : 1;
  },
  offset(branch: number, side: -1 | 1, s: number, x: number, y: number, z: number, h: number, ox: number, oz: number): number {
    const d = faceRelief(x, y, z, h) * (branch === 0 ? columnsBeside(side, s) : 1);
    // a column never backs into a hidden route that runs behind the face
    if (d > 0.05 && roomClear && roomClear.blockedByOthers(x + ox * (d + 0.5), y, z + oz * (d + 0.5), 0.8, branch, s)) return 0;
    return d;
  },
};

/** The air of the hidden halls (set by `prepare`). */
let inHall: (x: number, y: number, z: number) => boolean = () => false;

export const frostmawTerrainStyle: TerrainStyle = {
  seaLevel: -12,
  relief: frostRelief,
  fill: true,
  materials: frostTerrainMaterials,

  hollow(x: number, y: number, z: number): boolean {
    return inHall(x, y, z);
  },

  prepare(layout: TrackLayout, spline: TrackSpline): void {
    inHall = hallAir(layout, spline);
    routeExits = measureExits(layout, spline);
    roomClear = new Clearance(spline);
    const s = createTrackSample();
    mainLength = spline.mainLength;
    samples = [];
    cellMap = new Map();
    routeSpline = spline;
    spline.sampleAt(0, GLIDE_KNOT.s, 0, s);
    glideKnot = { x: s.cx + s.rx * GLIDE_KNOT.u, z: s.cz + s.rz * GLIDE_KNOT.u };
    spline.sampleAt(0, VEIL_RIB.s, 0, s);
    veilRib = { x: s.cx + s.rx * VEIL_RIB.u, z: s.cz + s.rz * VEIL_RIB.u };
    mainRun = [];
    for (let at = 0; at < spline.mainLength; at += 4) {
      spline.sampleAt(0, at, 0, s);
      mainRun.push({ x: s.cx, z: s.cz, y: s.cy, hw: s.halfWidth, depth: s.depth });
    }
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
    let h = field + mountains(x, z, dist);
    const rib = 1 - smoothstep(VEIL_RIB.inner, VEIL_RIB.outer, Math.hypot(x - veilRib.x, z - veilRib.z));
    h += (Math.min(h, VEIL_RIB.height) - h) * rib;
    const dip = 1 - smoothstep(GLIDE_KNOT.inner, GLIDE_KNOT.outer, Math.hypot(x - glideKnot.x, z - glideKnot.z));
    return h + (Math.min(h, GLIDE_KNOT.height) - h) * dip;
  },

  wall(q: WallQuery, out: WallBlend): void {
    const broke = q.branch === 0 ? crestBreak(q.side, q.s) : 0;
    const crest = crestAt(q.mainS) + broke;
    out.a = iceFace(q, crest);
    out.b = bank(q, crest);
    // and the land behind a broken crest heaps up and sinks away by turns, so the band of snow over the ice is of no one depth
    if (broke !== 0) for (const w of [out.a, out.b]) w.hill *= 0.15 + 2.1 * smoothstep(0.34, 0.66, fbm3(q.s * 0.033, q.side * 4.7, 8.1, 2));
    out.mix = smoothstep(0.1, 0.9, q.soft);
    const torn = q.branch === 0 ? bankBreak(q.side, q.s) : 0;
    if (torn > 0) {
      const shape = bankShape(q.side, q.s);
      const up = Math.max(0, q.yEdge - q.cy);
      for (const w of [out.a, out.b]) {
        if (w.type !== 'shelf') continue;
        w.H += (Math.max(up + 4.5, 8 + 31 * shape.tall) - w.H) * torn;
        w.reach += (9 + 30 * shape.back - w.reach) * torn;
        w.ledge *= 1 - torn;
        w.rough += (5.8 - w.rough) * torn;
        w.uneven += (1 - w.uneven) * torn;
        w.hill += (4 + 24 * (1 - shape.back) - w.hill) * torn;
      }
    }
    // where the two cliffs cross at that corner each is cut against the other's face: both stand smooth and battered there, so
    // the cut is one sloping edge instead of a row of splinters
    const corner = q.branch === 0 && q.side === 1 ? smoothstep(2250, 2285, q.s) * (1 - smoothstep(2345, 2385, q.s))
      : q.branch === CREVASSE_JOIN.branch && q.side === 1 ? smoothstep(375, 400, q.s) : 0;
    if (corner > 0) for (const w of [out.a, out.b]) {
      w.rough *= 1 - 0.85 * corner;
      w.uneven *= 1 - 0.85 * corner;
      w.ledge *= 1 - corner;
      w.lean += (0.55 - w.lean) * corner;
    }
    if (q.branch === CREVASSE_JOIN.branch && q.side === CREVASSE_JOIN.side) {
      // the crevasse swings back into the strait: land behind its inner wall would reach through the strait's own face and be
      // cut there into thin standing shards, so the wall narrows to a plain rib of ice as the two channels close
      const k = smoothstep(CREVASSE_JOIN.s0, CREVASSE_JOIN.s0 + 34, q.s);
      if (k > 0) for (const w of [out.a, out.b]) {
        w.plateau += (0.6 - w.plateau) * k;
        w.fall += (3 - w.fall) * k;
        w.fallDrop += (2 - w.fallDrop) * k;
        w.hill *= 1 - k;
        w.ledge *= 1 - 0.8 * k;
        w.rough *= 1 - 0.6 * k;
        w.lean *= 1 - 0.7 * k;
      }
    }
    // the cascade's hairpins stand over the home glide: their outer land stops short (the land fill carries on from there),
    // or its long aprons are cut against the lower channels into great flat facets
    if (q.branch === 0 && q.side === 1) {
      const k = smoothstep(3720, 3780, q.s) * (1 - smoothstep(4040, 4110, q.s));
      if (k > 0) for (const w of [out.a, out.b]) {
        w.plateau += (Math.min(w.plateau, 14) - w.plateau) * k;
        w.fall += (Math.min(w.fall, 36) - w.fall) * k;
        w.fallDrop += (Math.min(w.fallDrop, 14) - w.fallDrop) * k;
      }
    }
    // the same where the loop doubles back on itself: the bay's long outer slopes on its left reach across the home glide, and the
    // cascade's wall beside the Meltwater Veil reaches into the veil's mouth. Both stop short, or they stand there as flat white sheets
    if (q.branch === 0) {
      const bayBack = q.side === -1 ? smoothstep(3520, 3580, q.s) * (1 - smoothstep(3740, 3800, q.s)) : 0;
      const veilSide = q.side === 1 ? smoothstep(3820, 3850, q.s) * (1 - smoothstep(3985, 4015, q.s)) : 0;
      // past the veil the cascade's apron still hung 10 m over the home glide's snow, an open edge with floes of land floating on it
      const overGlide = q.side === 1 ? smoothstep(3975, 4005, q.s) * (1 - smoothstep(4060, 4100, q.s)) : 0;
      for (const [k, plateau, fall, drop, hill] of [[bayBack, 14, 28, 9, 4], [veilSide, 5, 9, 5, 2], [overGlide, 7, 12, 8, 2]] as const) {
        if (k > 0) for (const w of [out.a, out.b]) {
          w.plateau += (Math.min(w.plateau, plateau) - w.plateau) * k;
          w.fall += (Math.min(w.fall, fall) - w.fall) * k;
          w.fallDrop += (Math.min(w.fallDrop, drop) - w.fallDrop) * k;
          w.hill += (Math.min(w.hill, hill) - w.hill) * k;
        }
      }
    }
    // The Lock Cut runs through the harbour mole: its sides are the harbour's cut stone, never a low cliff of stacked ice slabs
    if (q.branch === 1) {
      const up = Math.max(0, q.yEdge - q.cy);
      out.a = makeSpec({
        type: 'rise', material: 'concrete', upperMaterial: 'plaster', upperFrom: 99, landMaterial: 'plaster', H: QUAY_H + up + 0.6,
        lean: 0.04, ledge: 0, rough: 0.14, uneven: 0.1, plateau: 10, fall: 30, fallDrop: 1.5, hill: 1.2,
      });
      out.b = out.a;
      out.mix = 0;
    }
    // the other hidden routes' cliffs: broken ice without flat terraces, and a short outer land (a long apron from a raised
    // route is cut against the channels below it into great flat white sheets)
    if (q.branch >= 3) for (const w of [out.a, out.b]) {
      w.ledge = Math.min(w.ledge, 0.3);
      w.rough = Math.min(w.rough, 3.8);
      w.plateau = Math.min(w.plateau, 7);
      w.fall = Math.min(w.fall, 24);
      w.fallDrop = Math.min(w.fallDrop, 10);
      w.hill = Math.min(w.hill, 3);
    }
    // inside the vault's hall the ice shell is the wall: the land stops as a low plumb kerb just inside it, or its little treads
    // run in and out through the shell and read as stacked white planks. Short of the hall's mouth it climbs back to a plain face
    // (the crevasse's hall likewise, past its doorway: its cliffs came through the shell in ragged dark panes toward the way out)
    if ((q.branch === 4 || q.branch === 3) && routeSpline) {
      const end = routeSpline.branchInfo(q.branch).length;
      const k = q.branch === 4 ? 1 - smoothstep(end - 118, end - 84, q.s) : smoothstep(60, 110, q.s) * (1 - smoothstep(end - 96, end - 74, q.s));
      const up = Math.max(0, q.yEdge - q.cy);
      for (const w of [out.a, out.b]) {
        w.ledge = 0;
        if (k <= 0) continue;
        w.H += (Math.min(w.H, up + kerbCrest(q.branch, q.s, q.side)) - w.H) * k;
        w.lean *= 1 - k; w.rough += (Math.min(w.rough, 0.6) - w.rough) * k; w.uneven += (0.1 - w.uneven) * k;
        w.plateau += (0.5 - w.plateau) * k; w.fall += (3 - w.fall) * k; w.fallDrop += (2.4 - w.fallDrop) * k; w.hill *= 1 - k;
        // the kerb is the foot of the hall's own ice, not a shelf of snowfield
        if (k > 0.5) { w.material = 'marble'; w.upperMaterial = 'marble'; }
      }
    }
    // where the vault comes down beside the bay its outer land sweeps up from the low kerb to the cliff top in one long ramp,
    // seen broadside from the bay: as snowfield it was a single smooth white loaf, so there it is dark bedded rock that holds
    // snow only on its steps
    if (q.branch === 4 && q.side === -1 && q.s > 318 && q.s < 442) for (const w of [out.a, out.b]) {
      w.landMaterial = 'rock';
      if (w.upperMaterial === 'plaster') w.upperMaterial = 'rock';
    }
    // behind the Meltwater Veil's first reach the cascade runs close by: the rib between them stops short, or its apron is cut
    // against the other channel into a row of flat white shards standing against the sky. At the mouth, where the loop is a few
    // metres off, the rib is only a low sill (the veil's own shell, ridge and the loop's face stand over it): any taller and the
    // parts of it that are cut down to the loop's face fan up to the parts that are not, in single flat panes 17 m high
    if (q.branch === 5 && q.side === -1) {
      // (all the way out: past the hall its apron ran on across to the home glide and hung 8 m over that cliff as a shelf, with
      // the field's rocks seated on it floating in the sky)
      for (const w of [out.a, out.b]) {
        w.plateau = Math.min(w.plateau, 1.2); w.fall = Math.min(w.fall, 5);
        w.fallDrop = Math.min(w.fallDrop, 3); w.hill = 0;
      }
      const sill = 1 - smoothstep(64, 104, q.s);
      const lip = q.yEdge - q.cy + 1.5; // over the water at this edge, which the corner banks far below the middle
      if (sill > 0) for (const w of [out.a, out.b]) {
        w.H += (Math.min(w.H, lip) - w.H) * sill; w.ledge *= 1 - sill; w.lean *= 1 - sill;
        w.rough += (Math.min(w.rough, 0.4) - w.rough) * sill; w.uneven += (0.1 - w.uneven) * sill;
      }
      // and past the hall, on the way out, it dies down to a shoulder: a tall rib there stood as a thin spur whose snow cap and
      // terraces hung beside the loop as flat white slabs
      const tail = smoothstep(296, 330, q.s);
      if (tail > 0) for (const w of [out.a, out.b]) {
        w.H += (Math.min(w.H, lip + 3.5) - w.H) * tail; w.ledge *= 1 - tail; w.lean *= 1 - tail;
        w.rough += (Math.min(w.rough, 0.9) - w.rough) * tail; w.uneven += (0.15 - w.uneven) * tail;
      }
    }
    // inside the veil's hall its cliffs stand a metre or two in front of the ice shell: they are the hall's own ice there, or the
    // lower walls read as pale snowfield under an ice roof
    if (q.branch === 5 && q.s > 104 && q.s < 290) for (const w of [out.a, out.b]) { w.material = 'marble'; w.upperMaterial = 'marble'; }
    // where the veil comes out into the open its right cliff stands without snow terraces: at this height, beside a raised route,
    // a single terrace reads as a grey plank stuck to the ice
    if (q.branch === 5 && q.side === 1 && q.s > 300) for (const w of [out.a, out.b]) w.ledge *= 1 - smoothstep(300, 330, q.s);
    // a hidden route's wall that would stand in the fjord's own water is no wall at all, only dark bed sinking away: anything
    // higher shows through the fjord's banked surface as a pale slab or seam
    if (drownedEdge(q)) { out.a = drownedWall(); out.b = out.a; out.mix = 0; }
  },

  /**
   * The hidden routes run 4 m deep; where one opens out of the main channel that shallow bed would stand inside the deep fjord
   * as a hard-edged pale slab under the clear water. There the route's bed lies as deep as the fjord's.
   */
  depthAt(_layout: TrackLayout, branch: number, s: number, _length: number, depth: number): number {
    if (branch === 0 || !routeSpline) return depth;
    const q = routeSpline.sampleAt(branch, s, 0, createTrackSample());
    // (a height difference counts as distance, and the blend is long: the floor's rows follow it without kinks)
    let best = Infinity;
    let near = mainRun[0]!;
    for (const m of mainRun) {
      const d = Math.hypot(m.x - q.cx, m.z - q.cz) - m.hw - q.halfWidth + Math.max(0, Math.abs(m.y - q.cy) - 2) * 3.5;
      if (d < best) { best = d; near = m; }
    }
    return depth + Math.max(0, near.depth + 0.5 - depth) * (1 - smoothstep(3, 52, best));
  },

  floor(q: FloorQuery): FloorSpec {
    // dark rock everywhere: a pale sand shelf under a shallow stretch reads through the clear water as a hard-edged teal slab
    const material: MaterialKind = 'rock';
    return { material, edge: q.wall === 'hard' ? 0.62 : 0.9, ripple: 0.2 };
  },

  /**
   * The home glide's far skirt reaches back across the bay and is carved down under the vault's raised ledge, where it stood in the
   * sky as a long pale sail with a dark slab under it; the ledge's own apron past the hall's mouth hangs the same way. Further
   * back along the glide the high snow's falling back slopes stand up behind the cascade's rock and showed from there as flat
   * wings and a vertical blade.
   */
  skirtless(branch: number, side: -1 | 1, s: number): number {
    if (side !== -1) return 0;
    // over the Blue Crevasse's mouth one far vertex of the snow climbs alone and stood as a thin grey blade against the sky
    if (branch === 3 && s > 70 && s < 78) return 5;
    if ((branch === 0 && s > 4136 && s < 4172) || (branch === 4 && s > 118 && s < 176)) return 1;
    // the land on top of the cascade's cliff, 50 m over its water, cannot be seen from under it, and from the bay across the way
    // its parts that face that way showed as loose white plates standing in the sky: it is not built there
    return branch === 0 && s > 3964 && s < 4072 ? 6 : 0;
  },

  omitRow(branch: number, s: number): boolean {
    return secretOmit.frostmawSecretOmit(branch, s);
  },

  /**
   * The wall is cut over every level route's doorway mouth (a doorway in an uncut wall is a physics window in solid rock), and
   * past the Lock Cut's mouth for as long as the cut runs flush against the loop's own edge: there is no ground between the two
   * waters there, and what was built of the wall stood out of them as thin broken slabs.
   */
  skips(): SkipRange[] {
    const out: SkipRange[] = openings().map((m) => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side }));
    const lock = openings().find((m) => m.key === 'lock');
    if (lock && lock.side !== 0) out.push({ branch: 0, s0: lock.s1, s1: lock.s1 + LOCK_FLUSH_M, side: lock.side });
    return out;
  },

  tunnel(def: TunnelDef): TunnelStyle {
    if (def.kind === 'cave') {
      // the spiral crosses over its own exit canyon: that canyon's cliff must not stand inside the cave (clearAir)
      return { material: 'marble', skinMaterial: 'plaster', floorMaterial: 'rock', spring: 0.42, rough: 3.8, shape: 'rock', exterior: true, clearAir: true };
    }
    return { material: 'marble', skinMaterial: 'plaster', floorMaterial: 'rock', spring: 0.5, rough: 0.4, shape: 'vault', exterior: true };
  },

  /**
   * Aurora light through the cavern roof: one shaft, where the mountain stands level over the cave for 30 m all round it. Toward
   * either mouth the land above falls away, and a shaft there stands out of the hill as a drum of cave ice.
   */
  skylights(layout: TrackLayout): SkylightSpec[] {
    const out: SkylightSpec[] = [];
    layout.tunnels.forEach((t, i) => {
      if (t.kind !== 'cave') return;
      const len = t.s1 - t.s0;
      out.push({ tunnel: i, s: t.s0 + len * 0.4, u: -0.55, radius: 3.8, rise: 30 });
    });
    return out;
  },

  backdrop: { kind: 'ring', material: 'plaster', accent: 'rock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};
