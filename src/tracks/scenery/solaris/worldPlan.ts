/**
 * Composition of the archipelago: where the hand-placed islands of the world module go (north fills the start /
 * finish sightline, east and south are what the aqueduct crest looks over, west is seen from the lagoon), and which
 * of the generic far-field islands (found by scanning `ctx.ground`) are big enough to be dressed with villages.
 */
import type { BuildContext } from '../kit/types';
import type { CourseField } from './worldKit';
import type { IslandSpec } from './worldTerrain';
import { semiAxes } from './worldTerrain';

const DEG = Math.PI / 180;

type Slot = Partial<IslandSpec> & Pick<IslandSpec, 'id' | 'kind' | 'x' | 'z' | 'radius' | 'height'> & { yawDeg?: number };

function slot(s: Slot): IslandSpec {
  return {
    aspect: 1.4, yaw: (s.yawDeg ?? 0) * DEG, seed: 0, terrace: 0, village: 0, chapels: 0, windmills: 0,
    lighthouse: false, monastery: false, mole: false, cypress: 0, caves: 0, ...s,
  };
}

/**
 * Hand-placed islands (world metres; the course lies in x -420..80, z -990..780, boats start heading -Z = north).
 * Distances are chosen so the nearest shores are 450-900 m away (visible, not looming) and the backbone ridges sit at
 * 2.3-3 km where the fog turns them into pale-blue layers.
 */
const SLOTS: readonly IslandSpec[] = [
  // north: straight down the runway from the start gantry and the finish approach
  slot({ id: 'kimolos', kind: 'isle', x: -110, z: -1700, radius: 150, aspect: 1.5, yawDeg: 20, height: 74, terrace: 6.5, village: 76, chapels: 2, windmills: 2, mole: true, cypress: 26 }),
  slot({ id: 'antiparos', kind: 'isle', x: 300, z: -2150, radius: 210, aspect: 1.8, yawDeg: -35, height: 118, terrace: 8, village: 64, chapels: 1, windmills: 1, lighthouse: true, cypress: 30 }),
  slot({ id: 'meteora', kind: 'crag', x: -600, z: -1950, radius: 82, aspect: 1.15, yawDeg: 10, height: 128, terrace: 0, monastery: true, cypress: 8 }),
  slot({ id: 'stackN1', kind: 'stack', x: 60, z: -1450, radius: 30, aspect: 1.2, yawDeg: 30, height: 40, caves: 1 }),
  slot({ id: 'stackN2', kind: 'stack', x: 135, z: -1385, radius: 21, aspect: 1.3, yawDeg: -20, height: 27, caves: 1 }),
  slot({ id: 'stackN3', kind: 'stack', x: 22, z: -1330, radius: 16, aspect: 1.1, yawDeg: 70, height: 19 }),
  slot({ id: 'tinos', kind: 'isle', x: 760, z: -1650, radius: 170, aspect: 1.4, yawDeg: 62, height: 88, terrace: 7, village: 52, chapels: 1, mole: true, cypress: 20 }),
  slot({ id: 'naxia', kind: 'ridge', x: -280, z: -3000, radius: 520, aspect: 2.4, yawDeg: -8, height: 236 }),
  // east: what the aqueduct crest and the cove sprint look over
  slot({ id: 'paros', kind: 'isle', x: 960, z: -230, radius: 205, aspect: 1.6, yawDeg: 78, height: 96, terrace: 7.5, village: 70, chapels: 2, windmills: 2, mole: true, cypress: 28 }),
  slot({ id: 'sifnos', kind: 'isle', x: 1380, z: 640, radius: 290, aspect: 1.7, yawDeg: -20, height: 158, terrace: 9, village: 54, chapels: 1, lighthouse: true, cypress: 24 }),
  slot({ id: 'serifos', kind: 'isle', x: 640, z: 1060, radius: 120, aspect: 1.3, yawDeg: 10, height: 60, terrace: 6, village: 40, chapels: 1, windmills: 1, mole: true, cypress: 12 }),
  slot({ id: 'stackE1', kind: 'stack', x: 520, z: -560, radius: 27, aspect: 1.2, yawDeg: 10, height: 34, caves: 1 }),
  slot({ id: 'stackE2', kind: 'stack', x: 570, z: -500, radius: 17, aspect: 1.3, yawDeg: 40, height: 22 }),
  slot({ id: 'kea', kind: 'ridge', x: 2350, z: -650, radius: 560, aspect: 2.2, yawDeg: 70, height: 244 }),
  // south: behind the canal (seen from the harbour and the sluice)
  slot({ id: 'milos', kind: 'isle', x: -300, z: 1560, radius: 225, aspect: 1.5, yawDeg: -78, height: 104, terrace: 8, village: 58, chapels: 1, windmills: 1, mole: true, cypress: 22 }),
  slot({ id: 'folegandros', kind: 'ridge', x: 520, z: 2450, radius: 400, aspect: 1.9, yawDeg: 30, height: 190 }),
  slot({ id: 'sikinos', kind: 'isle', x: -960, z: 1180, radius: 150, aspect: 1.4, yawDeg: 40, height: 68, terrace: 6.5, village: 36, chapels: 1, cypress: 12 }),
  // west: beyond the lagoon and the sea-arches
  slot({ id: 'andros', kind: 'isle', x: -1200, z: 230, radius: 265, aspect: 1.5, yawDeg: 12, height: 132, terrace: 8.5, village: 66, chapels: 2, windmills: 2, mole: true, cypress: 26 }),
  slot({ id: 'kythnos', kind: 'isle', x: -1380, z: -820, radius: 215, aspect: 1.7, yawDeg: -52, height: 112, terrace: 8, village: 46, chapels: 1, lighthouse: true, cypress: 18 }),
  slot({ id: 'stackW1', kind: 'stack', x: -900, z: -1180, radius: 24, aspect: 1.2, yawDeg: 25, height: 31, caves: 1 }),
  slot({ id: 'anafi', kind: 'ridge', x: -2450, z: -250, radius: 520, aspect: 2.3, yawDeg: 100, height: 214 }),
  slot({ id: 'amorgos', kind: 'isle', x: -840, z: -1500, radius: 115, aspect: 1.5, yawDeg: 80, height: 54, terrace: 6, village: 30, chapels: 1, cypress: 10 }),
];

export interface WorldPlan {
  /** Own islands that survived the placement checks. */
  islands: IslandSpec[];
  /** Slots dropped because they hit a generic island or the course. */
  dropped: string[];
}

export interface GenericIsland {
  x: number;
  z: number;
  /** Radius of the part above water (m). */
  radius: number;
  peak: number;
  /** Footprint (incl. skirt) radius estimate for overlap tests. */
  footprint: number;
}

/** Find the generic far-field islands by scanning the terrain pass's height index. */
export function scanGenericIslands(ctx: BuildContext, course: CourseField): GenericIsland[] {
  const step = 40;
  const span = 3900;
  const cx = course.centerX;
  const cz = course.centerZ;
  const n = Math.round((span * 2) / step) + 1;
  const x0 = cx - span;
  const z0 = cz - span;
  const lab = new Int32Array(n * n);
  const hs = new Float32Array(n * n);
  const ok = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      const h = ctx.ground.heightAt(x, z);
      hs[j * n + i] = h;
      if (h > -900 && course.dist(x, z) > 380) ok[j * n + i] = 1;
    }
  }
  const out: GenericIsland[] = [];
  let id = 0;
  const stack: number[] = [];
  for (let s = 0; s < n * n; s++) {
    if (!ok[s] || lab[s]) continue;
    id++;
    stack.length = 0;
    stack.push(s);
    lab[s] = id;
    let cells = 0;
    let above = 0;
    let sx = 0;
    let sz = 0;
    let peak = -1e9;
    let px = 0;
    let pz = 0;
    let minI = n; let maxI = 0; let minJ = n; let maxJ = 0;
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % n;
      const j = (k - i) / n;
      cells++;
      minI = Math.min(minI, i); maxI = Math.max(maxI, i); minJ = Math.min(minJ, j); maxJ = Math.max(maxJ, j);
      const h = hs[k]!;
      if (h > 1.2) {
        above++; sx += i; sz += j;
        if (h > peak) { peak = h; px = i; pz = j; }
      }
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          const kk = jj * n + ii;
          if (ok[kk] && !lab[kk]) { lab[kk] = id; stack.push(kk); }
        }
      }
    }
    if (above < 3) continue;
    // refine the summit around the highest coarse cell
    for (let dz = -step; dz <= step; dz += 8) {
      for (let dx = -step; dx <= step; dx += 8) {
        const h = ctx.ground.heightAt(x0 + px * step + dx, z0 + pz * step + dz);
        if (h > peak) peak = h;
      }
    }
    out.push({
      x: x0 + (sx / above) * step,
      z: z0 + (sz / above) * step,
      radius: Math.sqrt((above * step * step) / Math.PI),
      peak,
      footprint: (Math.max(maxI - minI, maxJ - minJ) + 2) * step * 0.5,
    });
  }
  return out;
}

/**
 * Keep the hand-placed islands that stand in clear sea: not on a generic island, not near the course, not on each
 * other. A blocked slot is nudged away from the course a few times before it is dropped.
 */
export function planWorld(ctx: BuildContext, course: CourseField, generics: readonly GenericIsland[]): WorldPlan {
  const islands: IslandSpec[] = [];
  const dropped: string[] = [];
  const cx = course.centerX;
  const cz = course.centerZ;
  const clear = (s: IslandSpec): boolean => {
    const { A, B } = semiAxes(s);
    const reach = Math.max(A, B) * (s.kind === 'ridge' ? 1.25 : 1.3);
    if (course.dist(s.x, s.z) - reach < (s.kind === 'ridge' ? 1200 : 430)) return false;
    for (const g of generics) {
      if (Math.hypot(s.x - g.x, s.z - g.z) < reach + g.footprint + 60) return false;
    }
    for (const o of islands) {
      const oa = semiAxes(o);
      if (Math.hypot(s.x - o.x, s.z - o.z) < reach + Math.max(oa.A, oa.B) * 1.2 + 70) return false;
    }
    return true;
  };
  let seed = 7;
  for (const base of SLOTS) {
    let s: IslandSpec = { ...base, seed: seed++ * 13.7 };
    let ok = clear(s);
    for (let attempt = 1; !ok && attempt <= 8; attempt++) {
      const ang = Math.atan2(base.z - cz, base.x - cx) + (attempt % 2 === 0 ? 1 : -1) * Math.ceil(attempt / 2) * 0.09;
      const push = 90 * attempt;
      s = { ...s, x: base.x + Math.cos(ang) * push, z: base.z + Math.sin(ang) * push };
      ok = clear(s);
    }
    if (ok) islands.push(s);
    else dropped.push(base.id);
  }
  return { islands, dropped };
}

export interface DressTarget {
  id: string;
  /** Centre of the land mass. */
  x: number;
  z: number;
  /** Radius of the land above water (m). */
  radius: number;
  peak: number;
  seed: number;
  /** Own island (true) or generic far-field island (false). */
  own: boolean;
  village: number;
  chapels: number;
  windmills: number;
  lighthouse: boolean;
  monastery: boolean;
  mole: boolean;
  cypress: number;
  caves: number;
  /** true when the shore facing the course is carved into a harbour cove (own isles with a mole). */
  cove: boolean;
}

/** Features of a generic island, from its size (the biggest few get a lighthouse). */
export function genericTargets(generics: readonly GenericIsland[]): DressTarget[] {
  const out: DressTarget[] = [];
  const ranked = generics.map((g, i) => ({ g, i })).filter((e) => e.g.radius > 52 && e.g.peak > 26)
    .sort((a, b) => b.g.radius * b.g.peak - a.g.radius * a.g.peak);
  ranked.forEach(({ g }, rank) => {
    const area = Math.PI * g.radius * g.radius;
    out.push({
      id: `generic${rank}`, x: g.x, z: g.z, radius: g.radius, peak: g.peak, seed: 101 + rank * 7.3, own: false,
      village: Math.round(Math.min(60, Math.max(8, area / 420))), chapels: g.radius > 85 ? 1 : 0,
      windmills: g.peak > 45 && g.radius > 75 ? 1 : 0, lighthouse: rank === 1 || rank === 4, monastery: false,
      mole: g.radius > 120, cypress: Math.round(Math.min(26, g.radius / 6)), caves: 0, cove: false,
    });
  });
  return out;
}
