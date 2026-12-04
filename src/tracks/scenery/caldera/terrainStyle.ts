/**
 * CALDERA ABYSS terrain style (terrain/styleTypes.ts): a flooded volcanic caldera of black basalt.
 *
 *   Ash Basin / Cape Sweep   soft ash beach at the grid and the landing, then low basalt cape (inside) and sea cliff (outside)
 *   Geyser Bay               columnar basalt sea cliffs 40-58 m, strata ledges, little lean (the sea arches and stacks are
 *                            geyserBay.ts's)
 *   Magma Tube Cavern        the generic 'rock' cave shell round the channel, closed from above
 *   Whirlpool Slingshot      an outer caldera wall on the right, a low flat island on the left (the rig stands on it)
 *   Basalt Arch Gauntlet     terrace walls 22-34 m above each terrace water
 *   Lava Falls Approach      plateau cliffs, then the soft ash banks of the leap (the lava falls drape the slope behind them)
 *
 * The land function is a caldera bowl: a rim at about 50 m, a flat island in the whirlpool, a massif over the cavern, volcano cones
 * rising with distance from the course (never near it), so the horizon is volcanic and the infinite ocean is never seen.
 * Heights are ABSOLUTE crest elevations turned into `H = crest - cy`.
 *
 * Hidden routes: `omitRow` is the secrets agent's (./secrets/omit); `skips` is the generic mouth rule.
 */
import type { MaterialKind } from '../../../core/contracts';
import { smoothstep } from '../../../core/math';
import { createTrackSample, type TrackLayout, type TunnelDef } from '../../../core/types';
import type { TrackSpline } from '../../TrackSpline';
import { fbm3, ridged3 } from '../kit/noise';
import type { FloorQuery, FloorSpec, SkipRange, SkylightSpec, TerrainStyle, TunnelStyle, WallBlend, WallQuery, WallSpec } from '../terrain/styleTypes';
import { makeSpec } from '../terrain/styleTypes';
import { calderaSecretMouths, calderaSecretOmit, ledgeShelfEnd } from './secrets/omit';
import { CALDERA_ROUTE_BRANCH } from '../../layouts/caldera/routes';
import { CAVERN_SHELL, SECTORS, calderaS, calderaWorld } from '../../layouts/caldera/landmarks';

/** Geyser Ledge distance from which the route's left half lies out in the main channel (measured against the layout's water). */
const LEDGE_OPEN_FROM_S = 319.5;

/** The island of the whirlpool: centre and top height (the rig stands on it, whirlpool.ts / rig.ts read these). */
export const ISLAND = (() => {
  const a = calderaWorld(SECTORS.whirlpoolSlingshot.s0 + 4);
  return { x: a.x - a.rx * 250, z: a.z - a.rz * 250, top: 8, radius: 196 };
})();

/** The volcano cones of the horizon: [x, z, radius, height]. The big one stands east of the course and is the sky's glow. */
export const VOLCANOES: ReadonlyArray<readonly [number, number, number, number]> = [
  [860, 900, 540, 360],
  [-1250, 520, 600, 270],
  [-260, 2750, 680, 300],
  [700, -520, 480, 210],
  [-1000, 2000, 520, 240],
];

/** The cavern massif: points along the cave axis the land is lifted around, so the shell lies inside a hill. */
const CAVE_AXIS: ReadonlyArray<readonly [number, number]> = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
  const w = calderaWorld(CAVERN_SHELL.s0 + (CAVERN_SHELL.s1 - CAVERN_SHELL.s0) * f);
  return [w.x, w.z] as const;
});

/** Ridged mountain mass rising with distance from the course (0 near it). The volcano cones are not part of the land: they are the
 * course's own meshes (./volcanoes.ts), so their lava lies on exactly the surface that is drawn. */
function mountains(x: number, z: number, dist: number): number {
  const t = smoothstep(230, 760, dist);
  if (t <= 0) return 0;
  const ridge = ridged3(x * 0.0021, 3.3, z * 0.0021, 4);
  const fine = ridged3(x * 0.0071 + 7, 1.2, z * 0.0071 - 4, 3);
  const mass = fbm3(x * 0.0009 + 20, 8.1, z * 0.0009 - 5, 3);
  const far = smoothstep(430, 1500, dist);
  // drowned channels between the ridges: the far land breaks into islands of the archipelago
  const drowned = smoothstep(0.34, 0.46, fbm3(x * 0.0016 - 11, 4.4, z * 0.0016 + 8, 3));
  // sharp crags along the ridges, so no hill of the middle distance draws one smooth line against the sky
  const crag = ridged3(x * 0.0064 + 3.1, 5.7, z * 0.0064 - 9.3, 3);
  const craggy = 46 * (crag * crag - 0.3) * smoothstep(250, 520, dist);
  return t * (22 * (fine - 0.35) + craggy + far * (140 * ridge * ridge * (0.35 + 1.1 * mass) - 92 * (1 - drowned)));
}

/** Height of one lava bed of the far hills (m). */
const BED_M = 19;

/** Far off the hills stand in beds of lava rock, each a bench and a face (never within 240 m of the course). */
function bedded(x: number, z: number, h: number, dist: number): number {
  const k = smoothstep(240, 470, dist);
  if (k <= 0) return h;
  const warp = (fbm3(x * 0.0043 + 2, 6.6, z * 0.0043 - 7, 2) - 0.5) * BED_M * 1.6;
  const at = (h + warp) / BED_M;
  const i = Math.floor(at);
  return h + ((i + smoothstep(0.5, 0.95, at - i)) * BED_M - warp - h) * 0.72 * k;
}

/** The finale's amphitheatre: the land rises steeply 80 to 170 m out from the leap's channel (the lava falls drape that slope). */
function finaleRim(x: number, z: number, dist: number): number {
  const zone = smoothstep(-260, -160, z) * (1 - smoothstep(480, 560, z)) * (1 - smoothstep(380, 520, Math.abs(x)));
  return zone <= 0 ? 0 : 66 * zone * smoothstep(80, 170, dist);
}

function massif(x: number, z: number): number {
  let d = Infinity;
  for (const [ax, az] of CAVE_AXIS) d = Math.min(d, Math.hypot(x - ax, z - az));
  return 46 * (1 - smoothstep(60, 230, d));
}

/** Basalt sea cliff / caldera wall: a columnar face, small ledges, almost no lean, rough crest. */
function basalt(crestAbs: number, q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  const H = crestAbs - q.cy;
  return makeSpec({
    type: 'rise', material: 'rock', upperMaterial: 'mossRock', upperFrom: 6, H, lean: 0.035, ledge: 1.9, rough: 2.4, plateau: 36,
    fall: 130, fallDrop: 0.45 * H, hill: 9, uneven: 0.8, faults: 4.2, ...o,
  });
}

/** The ash bank of a soft row: pale volcanic sand a few metres over the water, rising to the rim behind. */
function ashBank(q: WallQuery, o: Partial<WallSpec> = {}): WallSpec {
  return makeSpec({
    type: 'shelf', material: 'sand', upperMaterial: 'rock', upperFrom: 2, H: 3.5 + (q.side < 0 ? 0 : 1.5), reach: 46, plateau: 40,
    fall: 170, hill: 5, rough: 1.1, ...o,
  });
}

/** What lies behind a hidden route's walls (m): a short shelf and a short slope. */
const ROUTE_BACK = { reach: 14, plateau: 12, fall: 16, hill: 1.5, shortSkirt: true } as const;

/**
 * THE LAND NEVER OVERHANGS A LOWER STRETCH. The far end of every wall ribbon settles on the land function a hundred and fifty
 * metres or more behind its crest, and on this course that is often over the banks of another stretch that lies far lower: the
 * land there then hung over that water as thin sheets with sky under them (the fin over the start line, the lava spout and the
 * spire that floated). So near a stretch the land may stand no higher than `lift` over that water within `reach` of its edge,
 * rising `rise` metres per metre beyond. The cave and its massif, the whirlpool's island and the hill over every hidden tube
 * keep their own heights.
 */
export const LAND_CAP = { lift: 9, reach: 22, rise: 0.55, step: 14 } as const;
interface CapPoint { x: number; z: number; y: number; hw: number }
let capPoints: CapPoint[] = [];
let roofPoints: CapPoint[] = [];

function prepareLandCap(layout: TrackLayout, spline: TrackSpline): void {
  const q = createTrackSample();
  capPoints = [];
  roofPoints = [];
  const covered = (s: number): boolean => (s > SECTORS.magmaTubeCavern.s0 - 20 && s < SECTORS.whirlpoolSlingshot.s1 - 60);
  for (let s = 0; s < spline.mainLength; s += LAND_CAP.step) {
    if (covered(s)) continue;
    spline.sampleAt(0, s, 0, q);
    capPoints.push({ x: q.cx, z: q.cz, y: q.cy, hw: q.halfWidth });
  }
  for (const t of layout.tunnels) {
    if (t.branch === 0) continue;
    for (let s = t.s0 - 8; s <= t.s1 + 8; s += 10) {
      spline.sampleAt(t.branch, s, 0, q);
      roofPoints.push({ x: q.cx, z: q.cz, y: q.cy + t.height + 9, hw: q.halfWidth + 22 });
    }
  }
}

/** Over the cavern: points along its axis, each with the height above its water that its air reaches and the reach around it. */
let caveAir: CapPoint[] = [];

function prepareCaveAir(layout: TrackLayout, spline: TrackSpline): void {
  const q = createTrackSample();
  caveAir = [];
  for (const t of layout.tunnels) {
    if (t.branch !== 0) continue;
    for (let s = t.s0 - 12; s <= t.s1 + 12; s += 8) {
      spline.sampleAt(0, s, 0, q);
      caveAir.push({ x: q.cx, z: q.cz, y: q.cy + t.height * 1.1 + 1.5, hw: q.halfWidth + 18 });
    }
  }
}

/** The land at (x, z) held down near every lower stretch (see LAND_CAP). */
export function capLand(x: number, z: number, h: number): number {
  let cap = Infinity;
  for (let i = 0; i < capPoints.length; i++) {
    const p = capPoints[i]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const c = p.y + LAND_CAP.lift;
    if (c >= cap) continue;
    const reach = p.hw + LAND_CAP.reach;
    const room = (cap - c) / LAND_CAP.rise + reach;
    const d2 = dx * dx + dz * dz;
    if (d2 >= room * room) continue;
    cap = c + Math.max(0, Math.sqrt(d2) - reach) * LAND_CAP.rise;
  }
  if (cap >= h) return h;
  for (let i = 0; i < roofPoints.length; i++) {
    const p = roofPoints[i]!;
    if ((x - p.x) * (x - p.x) + (z - p.z) * (z - p.z) < p.hw * p.hw) cap = Math.max(cap, p.y);
  }
  const low = Math.min(h, cap);
  // the massif that covers the cave keeps its height
  return low + (h - low) * smoothstep(0, 14, massif(x, z));
}

/** Absolute crest of the hard wall of main-loop row `m` on `q.side` (-1 left of travel). */
function crestAbs(m: number, q: WallQuery): number {
  const left = q.side < 0;
  const wob = Math.sin(m * 0.011 + (left ? 0 : 2.1)) * 7 + Math.sin(m * 0.029 + 0.7) * 3;
  const S = SECTORS;
  // the Toppled Rig route is a cut through the low island: both its banks are island, whatever side of the main they face
  // (given the main's outer wall they stood 46 m tall, and what the main's water cut away left blades standing over the basin)
  if (q.branch === CALDERA_ROUTE_BRANCH.rig) return ISLAND.top + 1.5 + 0.8 * wob / 7;
  if (m < S.emberSweep.s1) {
    // the cape inside the sweep is a low smoking headland, the outside a sea cliff
    return left ? 15 + 12 * smoothstep(S.emberSweep.s0 + 40, S.emberSweep.s0 + 330, m) + 0.6 * wob : 36 + wob;
  }
  if (m < S.geyserBay.s1) return (left ? 42 : 52) + wob;
  if (m < S.magmaTubeCavern.s1) return 60 + wob * 0.5;
  if (m < S.whirlpoolSlingshot.s1) {
    // inside of the basin turn (left) is the low island, the outside the caldera wall
    return left ? ISLAND.top + 1.5 + 0.8 * wob / 7 : 46 + wob;
  }
  // the gauntlet climbs four terraces and the plateau runs level: walls a fixed height over the local water
  return q.cy + (left ? 24 : 28) + 0.9 * wob;
}

/** Main-loop distance over which the Geyser Ledge lies along the main's right wall (docs/tracks/caldera-layout.md; measured: mainS 1596-1882). */
const LEDGE_BAND = { s0: 1590, s1: 1890 } as const;

/** Depth of the seabed at the water's edge of a soft shore (m). */
export const SOFT_EDGE_DEPTH_M = 4.5;

export const calderaTerrainStyle: TerrainStyle = {
  seaLevel: -26,
  fill: true,
  fillRegion: 'all',

  land(x: number, z: number, dist: number): number {
    const rolling = (fbm3(x * 0.0035, 1.7, z * 0.0035, 3) - 0.5) * 2;
    let h = 50 + 14 * rolling + massif(x, z);
    // the whirlpool island: a flat disc (the rig's pad) that gives way to the caldera rim beyond the water
    const r = Math.hypot(x - ISLAND.x, z - ISLAND.z);
    const island = 1 - smoothstep(ISLAND.radius + 4, ISLAND.radius + 104, r);
    const lumps = r > 90 ? 4 * (fbm3(x * 0.02 + 4, 2, z * 0.02 - 3, 3) - 0.5) * 2 * smoothstep(90, 170, r) : 0;
    h = h + (ISLAND.top + lumps - h) * island;
    return capLand(x, z, bedded(x, z, h + finaleRim(x, z, dist) + mountains(x, z, dist), dist));
  },

  wall(q: WallQuery, out: WallBlend): void {
    const m = q.mainS;
    out.a = basalt(crestAbs(m, q), q, { shortSkirt: true });
    out.b = ashBank(q, { shortSkirt: true });
    // the leap's banks stand in front of the lava falls: a steep rise to the plateau rim
    if (m > SECTORS.lavaFallsApproach.s1 - 60) out.b = ashBank(q, { reach: 62, plateau: 18, fall: 150, shortSkirt: true });
    // A hidden route is a narrow cut beside the main loop, whose own ribbons already carry the land round it: its walls end a
    // little way back. With the main's long outer slopes they reached across the course (the whirlpool, the start basin), and
    // what stood over lower water stayed there as thin blades of rock.
    if (q.branch !== 0) {
      Object.assign(out.a, ROUTE_BACK);
      Object.assign(out.b, ROUTE_BACK);
    }
    out.mix = smoothstep(0.1, 0.9, q.soft);
    // the Geyser Ledge runs along the main's right side, over the wall's own footprint: there the main's right wall is a low ash bank
    // (the ledge's channel cuts its own cliff into the land), so no 40 m rock face of the main stands inside the ledge's water
    if (q.branch === 0 && q.side > 0) {
      const band = smoothstep(LEDGE_BAND.s0 - 50, LEDGE_BAND.s0, m) * (1 - smoothstep(LEDGE_BAND.s1, LEDGE_BAND.s1 + 50, m));
      if (band > 0) {
        out.b = ashBank(q, { shortSkirt: true });
        out.mix = Math.max(out.mix, band);
      }
    }
  },

  floor(q: FloorQuery): FloorSpec {
    const material: MaterialKind = q.wall === 'hard' ? 'rock' : 'sand';
    // The soft shores (the grid, the landing of the leap) shoal to a few metres at the water's edge: with the deep basin's own
    // depth carried out to the edge the beaches began forty metres down, and the water stood over a dry trench on both sides.
    const edge = q.wall === 'hard' ? 0.62 : Math.min(0.9, SOFT_EDGE_DEPTH_M / Math.max(1, q.depth));
    return { material, edge, ripple: q.wall === 'hard' ? 0.3 : 0.2 };
  },

  prepare(layout: TrackLayout, spline: TrackSpline): void {
    prepareLandCap(layout, spline);
    prepareCaveAir(layout, spline);
  },

  /**
   * The low island's ribbons, on the inside of the basin turn, end two hundred metres in from the turn on top of the cave's massif.
   * The face of rock that closes such an end drops far under any ground and so stood through the cave's bends as a smooth sheet a
   * hundred and sixty metres tall: over the cave it stops above the roof.
   */
  skirtFloor(x: number, z: number): number {
    let floor = -Infinity;
    for (const p of caveAir) if (p.y > floor && (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z) < p.hw * p.hw) floor = p.y;
    return floor;
  },

  omitRow(branch: number, s: number): boolean {
    return calderaSecretOmit(branch, s);
  },

  /**
   * A station just past where the Geyser Ledge's own shelf ends (`ledgeShelfEnd`): rows before it are the secrets scenery's, so the
   * generic floor, walls and footprint begin within a metre of that distance and no unbuilt stretch is left between the two (a row
   * 0.75 m or less before a break swallows it, so the break sits 0.8 m on).
   */
  stationBreaks(branch: number): readonly number[] {
    return branch === CALDERA_ROUTE_BRANCH.ledge ? [ledgeShelfEnd() + 0.8] : [];
  },

  /**
   * The main's wall face is cut over each level route's doorway mouth (the secrets agent's `calderaSecretMouths`); ./mouths.ts stands
   * rock there. And the Geyser Ledge's inner face is cut where the route has run out into the main channel: from there on it stood in
   * the cavern's open water as a thin upright panel of rock with nothing to hold it.
   */
  skips(): SkipRange[] {
    return [
      ...calderaSecretMouths().map((m): SkipRange => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side })),
      { branch: CALDERA_ROUTE_BRANCH.ledge, s0: LEDGE_OPEN_FROM_S, s1: 10_000, side: -1, whole: true },
    ];
  },

  tunnel(def: TunnelDef): TunnelStyle {
    void def;
    return { material: 'rock', floorMaterial: 'rock', spring: 0.5, rough: 2.6, shape: 'rock', exterior: true };
  },

  skylights(): SkylightSpec[] { return []; },

  backdrop: { kind: 'ring', material: 'rock', accent: 'mossRock', minH: 170, maxH: 480, near: 650, far: 1500, count: 0 },
};

/** Real s of a fraction along a plan segment (re-export for the sector modules). */
export { calderaS };
