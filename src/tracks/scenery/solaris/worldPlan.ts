/**
 * Composition of the archipelago: where the hand-placed islands of the world module go (north fills the start /
 * finish sightline, east and south are what the aqueduct crest looks over, west is seen from the lagoon), and which
 * of the generic far-field islands (found by scanning `ctx.ground`) are big enough to be dressed with villages.
 */
import type { BuildContext } from '../kit/types';
import type { CourseField } from './worldKit';
import { LandRaster } from './worldKit';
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
  // north: down the runway from the start gantry and the finish approach, behind the U-turn cliffs
  slot({ id: 'kimolos', kind: 'isle', x: -120, z: -1780, radius: 235, aspect: 1.6, yawDeg: 20, height: 94, terrace: 6.5, village: 96, chapels: 2, windmills: 2, mole: true, cypress: 18 }),
  slot({ id: 'antiparos', kind: 'isle', x: 360, z: -2200, radius: 300, aspect: 1.9, yawDeg: -35, height: 138, terrace: 8, village: 84, chapels: 1, windmills: 1, lighthouse: true, cypress: 18 }),
  slot({ id: 'meteora', kind: 'crag', x: -640, z: -1900, radius: 92, aspect: 1.15, yawDeg: 10, height: 128, terrace: 0, monastery: true, cypress: 6 }),
  slot({ id: 'stackN1', kind: 'stack', x: 60, z: -1420, radius: 30, aspect: 1.2, yawDeg: 30, height: 44, caves: 1 }),
  slot({ id: 'stackN2', kind: 'stack', x: -260, z: -1400, radius: 21, aspect: 1.3, yawDeg: -20, height: 30, caves: 1 }),
  slot({ id: 'stackN3', kind: 'stack', x: -350, z: -1500, radius: 16, aspect: 1.1, yawDeg: 70, height: 22 }),
  slot({ id: 'delos', kind: 'isle', x: 560, z: -1280, radius: 190, aspect: 1.5, yawDeg: 40, height: 150, terrace: 8, village: 64, chapels: 1, windmills: 1, mole: true, cypress: 12 }),
  slot({ id: 'tinos', kind: 'isle', x: 800, z: -1500, radius: 250, aspect: 1.5, yawDeg: 62, height: 104, terrace: 7, village: 76, chapels: 1, mole: true, cypress: 14 }),
  slot({ id: 'naxia', kind: 'ridge', x: -380, z: -2750, radius: 420, aspect: 2.3, yawDeg: -8, height: 390 }),
  slot({ id: 'kea', kind: 'ridge', x: 1700, z: -2700, radius: 430, aspect: 2.0, yawDeg: 55, height: 300 }),
  // east: what the aqueduct crest and the cove sprint look over
  slot({ id: 'paros', kind: 'isle', x: 900, z: -240, radius: 300, aspect: 1.7, yawDeg: 78, height: 118, terrace: 7.5, village: 100, chapels: 2, windmills: 2, mole: true, cypress: 18 }),
  slot({ id: 'serifos', kind: 'isle', x: 680, z: 1120, radius: 175, aspect: 1.4, yawDeg: 10, height: 72, terrace: 6, village: 56, chapels: 1, windmills: 1, mole: true, cypress: 10 }),
  slot({ id: 'stackE1', kind: 'stack', x: 610, z: -520, radius: 27, aspect: 1.2, yawDeg: 10, height: 36, caves: 1 }),
  slot({ id: 'stackE2', kind: 'stack', x: 665, z: -465, radius: 17, aspect: 1.3, yawDeg: 40, height: 24 }),
  slot({ id: 'ios', kind: 'ridge', x: 2350, z: -450, radius: 520, aspect: 2.1, yawDeg: 75, height: 330 }),
  // south: behind the canal (seen from the harbour and the sluice)
  slot({ id: 'milos', kind: 'isle', x: -300, z: 1620, radius: 300, aspect: 1.6, yawDeg: -78, height: 118, terrace: 7.5, village: 78, chapels: 1, windmills: 1, mole: true, cypress: 16 }),
  slot({ id: 'folegandros', kind: 'ridge', x: 520, z: 2450, radius: 400, aspect: 1.9, yawDeg: 30, height: 250 }),
  slot({ id: 'sikinos', kind: 'isle', x: -1000, z: 1260, radius: 200, aspect: 1.5, yawDeg: 40, height: 82, terrace: 6.5, village: 52, chapels: 1, cypress: 10 }),
  // west: beyond the lagoon and the sea-arches
  slot({ id: 'andros', kind: 'isle', x: -1260, z: 230, radius: 350, aspect: 1.7, yawDeg: 12, height: 148, terrace: 8.5, village: 90, chapels: 2, windmills: 2, mole: true, cypress: 18 }),
  slot({ id: 'stackW1', kind: 'stack', x: -900, z: -1180, radius: 24, aspect: 1.2, yawDeg: 25, height: 34, caves: 1 }),
  slot({ id: 'anafi', kind: 'ridge', x: -2400, z: -250, radius: 520, aspect: 2.2, yawDeg: 100, height: 300 }),
  slot({ id: 'amorgos', kind: 'isle', x: -860, z: -1520, radius: 160, aspect: 1.5, yawDeg: 80, height: 66, terrace: 6, village: 44, chapels: 1, cypress: 8 }),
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

export interface GenericScan {
  islands: GenericIsland[];
  /** Footprint (any generic terrain beyond the course's own surroundings) and course occupancy, 40 m cells. */
  land: LandRaster;
}

/** Find the generic far-field islands by scanning the terrain pass's height index. */
export function scanGenericIslands(ctx: BuildContext, course: CourseField): GenericScan {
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
  const land = new LandRaster(x0, z0, step, n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      const h = ctx.ground.heightAt(x, z);
      hs[j * n + i] = h;
      const far = course.dist(x, z);
      if (far < 330) land.mark(x, z);
      if (h > -900 && far > 380) { ok[j * n + i] = 1; land.mark(x, z); }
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
  return { islands: out, land };
}

/**
 * Keep the hand-placed islands that stand in clear sea: not on a generic island, not near the course, not on each
 * other. A blocked slot is nudged away from the course a few times before it is dropped.
 */
export function planWorld(course: CourseField, generics: readonly GenericIsland[]): WorldPlan {
  const islands: IslandSpec[] = [];
  const dropped: string[] = [];
  const cx = course.centerX;
  const cz = course.centerZ;
  const clear = (s: IslandSpec): boolean => {
    const { A, B } = semiAxes(s);
    const reach = Math.max(A, B) * (s.kind === 'ridge' ? 1.2 : 1.3);
    if (course.dist(s.x, s.z) - reach < (s.kind === 'ridge' ? 500 : 430)) return false;
    // ridges are far backdrops: they may swallow small generic mounds; everything else keeps clear of them
    if (s.kind !== 'ridge') {
      for (const g of generics) {
        if (Math.hypot(s.x - g.x, s.z - g.z) < reach + g.footprint + 50) return false;
      }
    }
    for (const o of islands) {
      const oa = semiAxes(o);
      if (Math.hypot(s.x - o.x, s.z - o.z) < reach + Math.max(oa.A, oa.B) * 1.2 + 60) return false;
    }
    return true;
  };
  let seed = 7;
  for (const base of SLOTS) {
    let s: IslandSpec = { ...base, village: Math.round(base.village * 0.68), seed: seed++ * 13.7 };
    let ok = clear(s);
    // blocked: slide the slot around a golden-angle spiral, shrinking it a little each step
    for (let attempt = 1; !ok && attempt <= 18; attempt++) {
      const ang = attempt * 2.399963;
      const push = 60 + attempt * 38;
      s = {
        ...s, x: base.x + Math.cos(ang) * push, z: base.z + Math.sin(ang) * push,
        radius: base.radius * (1 - 0.012 * attempt), height: base.height * (1 - 0.006 * attempt),
      };
      ok = clear(s);
    }
    if (ok) islands.push(s);
    else dropped.push(base.id);
  }
  void cx; void cz;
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
  /** Cormorants perched on the rim (stacks). */
  cormorants: number;
  /** true when the shore facing the course is carved into a harbour cove (own isles with a mole). */
  cove: boolean;
}

/** Features of a generic island, from its size (the biggest few get a lighthouse). Islands inside a ridge are skipped. */
export function genericTargets(generics: readonly GenericIsland[], ridges: readonly IslandSpec[], limit: number): DressTarget[] {
  const out: DressTarget[] = [];
  const ranked = generics.map((g, i) => ({ g, i }))
    .filter((e) => e.g.radius > 52 && e.g.peak > 26 && !ridges.some((r) => {
      const { A, B } = semiAxes(r);
      const c = Math.cos(r.yaw); const sn = Math.sin(r.yaw);
      const dx = e.g.x - r.x; const dz = e.g.z - r.z;
      return Math.hypot((dx * c + dz * sn) / A, (-dx * sn + dz * c) / B) < 1.3;
    }))
    .sort((a, b) => b.g.radius * b.g.peak - a.g.radius * a.g.peak)
    .slice(0, limit);
  ranked.forEach(({ g }, rank) => {
    const area = Math.PI * g.radius * g.radius;
    out.push({
      id: `generic${rank}`, x: g.x, z: g.z, radius: g.radius, peak: g.peak, seed: 101 + rank * 7.3, own: false,
      village: Math.round(Math.min(40, Math.max(10, area / 420))), chapels: g.radius > 85 ? 1 : 0,
      windmills: g.peak > 45 && g.radius > 75 ? 1 : 0, lighthouse: rank === 1 || rank === 5, monastery: false,
      mole: g.radius > 120, cypress: Math.round(Math.min(14, g.radius / 8)), caves: 0, cormorants: 0, cove: false,
    });
  });
  return out;
}
