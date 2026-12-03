/**
 * The main-line set pieces of zone 3 of the ride (src/tracks/scenery/synesthesia/ride/belly.ts, tower.ts and crypt.ts): the
 * whale's belly and its heart, the stained-glass Bell Tower and the Sunken Crypt with its tomb corridor.
 *
 * Headless: it measures what the builders put on the real layout's real spline and cannot see anything on screen. The numbers it
 * holds are the fairness contract of the design (docs/tracks/synesthesia-ride-design.md, 5.3 and AC-20, AC-21) as it touches these
 * three pieces: nothing solid in any channel below 24 m over its water (an independent check, not the kit's own), every hall's
 * ceiling 24 m or more over the water, a repeating pattern only from SYN_PATTERNS and spaced by its registered period, the heart
 * moving only in size and following the bass ramp's climb, no overlay or text, a draw and triangle budget small enough to be culled
 * as one piece each, and every material building to WGSL and GLSL.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { BEAT_S, PHRASE_BEATS, TICKS_PER_BEAT, TICK_HZ, SONG_OFFSET_TICKS, rampLevel } from '../src/core/beatClock';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import {
  PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_TRAVEL_MPS, patternHz, patternIsSafe,
} from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { RIDE_ARC_CENTRES, RIDE_LANDMARKS, RIDE_RIDES } from '../src/tracks/layouts/ride/landmarks';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import {
  ALCOVE_EXTRA_M, ALCOVE_FULL_S, ALCOVE_TAPER_M, BELLY_CROWN_M, BELLY_S0, BELLY_S1, HEART_EDGE_KEEP_M, HEART_H, HEART_RADIUS_M,
  HEART_SWELL, PUMP_RAMP_SHARE, RIB_RELIEF_DEPTH, RIB_RELIEF_M, ROOF_CLOSURE, ROOF_OPEN_S, THROAT_CROWN_M, alcoveShare,
  bellyHeartPlan, bellyProfile, bellyPumpLevel, buildSynBelly, planArteries,
} from '../src/tracks/scenery/synesthesia/ride/belly';
import {
  COLUMN, CORRIDOR_S, CRYPT_CROWN_M, CRYPT_PITCH_M, CRYPT_S0, CRYPT_S1, CRYPT_SLIDE_MAX_M, GALLERY_M, TOMB, buildSynCrypt, footprintFits,
  planElements,
} from '../src/tracks/scenery/synesthesia/ride/crypt';
import {
  ARCH_LEG_OUTSIDE_M, ARCH_RISE_M, ARCH_SPRING_H, ARCH_TUBE_R, BAY_PITCH_DEG, BELFRY, BELFRY_MAX_RADIUS_M, DRUM_BASE_Y, DRUM_GAP_M,
  DRUM_TOP_Y, FOOT_MAX_RADIUS_M, TOWER_CENTRE, TYMPANUM_GAP_M, VEIL_LANDMARKS, WINDOW_W, belfryPassHz, buildSynTower, drumPassHz, planArches, planDrum,
} from '../src/tracks/scenery/synesthesia/ride/tower';
import { withRoomCulling } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { ridePieces } from '../src/tracks/scenery/synesthesia/ride';
import { SYN_PATTERNS, synShared, trackPoint, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';

const T = 240_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

// ───────────────────────────── the pieces, built ─────────────────────────────

interface Built {
  parts: ReturnType<typeof createBuildContext>;
  shared: SynShared;
  meshes: Map<string, THREE.Mesh>;
}

/** Runs one builder on a fresh bare context and collects the meshes it added to the root, by name. */
function build(quality: QualityPreset, make: (ctx: Built['parts']['ctx']) => void): Built {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const shared = synShared(parts.ctx);
  make(parts.ctx);
  const meshes = new Map<string, THREE.Mesh>();
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) meshes.set(mesh.name, mesh);
  });
  return { parts, shared, meshes };
}

const triangles = (m: THREE.Mesh): number => (m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3;
const vertex = (m: THREE.Mesh, i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute('position'), i);

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
  branch: number; s: number; closed: boolean; length: number;
}

/**
 * The rule of the course, written again from the spline (not from synKit's Clearance, which the builders themselves use): a point
 * over any channel's water footprint is an intrusion when it is 0.1 to 23.8 m above that channel's water there, except the
 * thin deck of ANOTHER channel (5 m under its water, 0.6 over it, 2 m past its edges), which is the one thing the two stacks allow.
 */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const s = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let d = 0; d <= length; d += 1.5) {
        spline.sampleAt(b, d, 0, s);
        const h = Math.hypot(s.tx, s.tz) || 1;
        const cut: Cut = {
          x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth, bank: s.bankTan,
          branch: b, s: d, closed: spline.branchInfo(b).closed, length,
        };
        const reach = s.halfWidth + 2;
        for (let ix = Math.floor((cut.x - reach) / 32); ix <= Math.floor((cut.x + reach) / 32); ix++) {
          for (let iz = Math.floor((cut.z - reach) / 32); iz <= Math.floor((cut.z + reach) / 32); iz++) {
            const key = `${ix},${iz}`;
            const list = this.cells.get(key);
            if (list) list.push(cut);
            else this.cells.set(key, [cut]);
          }
        }
      }
    }
  }

  /** Metres over a channel's water that (x, y, z) stands, when that is an intrusion; null when it is not. */
  intrusion(x: number, y: number, z: number): number | null {
    const list = this.cells.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`);
    if (!list) return null;
    for (const c of list) {
      const dx = x - c.x;
      const dz = z - c.z;
      const along = dx * c.tx + dz * c.tz;
      if (Math.abs(along) > 1.05) continue;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(u) > c.hw - 0.1) continue;
      const above = y - (c.y + u * c.bank + along * c.ty);
      if (above > 0.1 && above < 23.8 && !this.isOtherDeck(x, y, z, c, list)) return above;
    }
    return null;
  }

  private static apart(a: Cut, b: Cut): boolean {
    if (a.branch !== b.branch) return true;
    const d = Math.abs(a.s - b.s);
    return Math.min(d, a.closed ? a.length - d : Infinity) >= 160;
  }

  private isOtherDeck(x: number, y: number, z: number, c: Cut, list: readonly Cut[]): boolean {
    for (const o of list) {
      if (o === c || !Channels.apart(c, o)) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const along = dx * o.tx + dz * o.tz;
      if (Math.abs(along) > 1.05) continue;
      const u = dx * o.rx + dz * o.rz;
      if (Math.abs(u) > o.hw + 2) continue;
      const above = y - (o.y + u * o.bank + along * o.ty);
      if (above >= -5 && above <= 0.6) return true;
    }
    return false;
  }
}

/** Vertices plus a lattice over big triangles (so a long face cannot cut a channel between its corners), optionally moved by `shift`. */
function forSurfacePoints(
  geometry: THREE.BufferGeometry, shift: ((i: number) => readonly [number, number, number]) | null,
  visit: (x: number, y: number, z: number) => void,
): void {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const at = (i: number, out: THREE.Vector3): THREE.Vector3 => {
    out.fromBufferAttribute(pos, i);
    if (shift) {
      const d = shift(i);
      out.x += d[0];
      out.y += d[1];
      out.z += d[2];
    }
    return out;
  };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    at(ia, a);
    at(ib, b);
    at(ic, c);
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const n = Math.min(24, Math.max(1, Math.ceil(longest / 2.5)));
    for (let p = 0; p <= n; p++) {
      for (let q = 0; q <= n - p; q++) {
        const u = p / n;
        const v = q / n;
        const w = 1 - u - v;
        visit(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
      }
    }
  }
}

const pushOf = (m: THREE.Mesh): ((i: number) => readonly [number, number, number]) | null => {
  const push = m.geometry.getAttribute('aPush');
  return push ? (i) => [push.getX(i), push.getY(i), push.getZ(i)] : null;
};

/** Lateral offset (m, + right) and height over the centre line of the main loop's route at distance `s`. */
function across(s: number, p: THREE.Vector3, branch = 0): { u: number; dh: number; hw: number; bank: number } {
  const q = createTrackSample();
  spline.sampleAt(branch, s, 0, q);
  return { u: (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz, dh: p.y - q.cy, hw: q.halfWidth, bank: q.bankTan };
}

/** The distance along the main loop of the centre-line point nearest (x, z) within this file's stretch of the lap (1 m steps). */
function mainSOf(p: THREE.Vector3, from = 2500, to = 3800): number {
  const q = createTrackSample();
  let best = from;
  let bestD = Infinity;
  for (let s = from; s <= to; s += 1) {
    spline.sampleAt(0, s, 0, q);
    const d = Math.hypot(q.cx - p.x, q.cz - p.z);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

/** The lowest ceiling over the water of a shell mesh, m: its lowest vertex that is over the channel and not the foot at the water's edge. */
function lowestCeiling(m: THREE.Mesh): number {
  const aShell = m.geometry.getAttribute('aShell');
  let ceiling = Infinity;
  for (let i = 0; i < aShell.count; i++) {
    const a = across(aShell.getY(i), vertex(m, i));
    const over = a.dh - a.u * a.bank;
    if (Math.abs(a.u) <= a.hw && over > 3) ceiling = Math.min(ceiling, over);
  }
  return ceiling;
}

/**
 * Checks every surface point of `meshes` (a mesh with `aPush` at full push too) against the independent channel index.
 * Returns the first few intrusions as text, [] when there is none.
 */
let surfacePointsChecked = 0;
function intrusions(channels: Channels, meshes: Iterable<THREE.Mesh>): string[] {
  const bad: string[] = [];
  for (const mesh of meshes) {
    let found = '';
    for (const shift of [null, pushOf(mesh)]) {
      if (shift === null && pushOf(mesh) !== null && found) continue;
      forSurfacePoints(mesh.geometry, shift, (x, y, z) => {
        surfacePointsChecked++;
        if (found) return;
        const above = channels.intrusion(x, y, z);
        if (above !== null) found = `${mesh.name} at ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}: ${above.toFixed(2)} m over the water${shift ? ' (at full push)' : ''}`;
      });
    }
    if (found) bad.push(found);
  }
  return bad;
}

const channels = new Channels();

/** The names a built piece must expose to the registry's culling and to the shaders. */
const BELLY_MESHES = ['syn:room:belly:shell', 'syn:belly:heart', 'syn:belly:neon'];

let belly: Built;
beforeAll(() => {
  belly = build('high', buildSynBelly);
}, T);
afterAll(() => {
  belly.parts.dynamics.forEach((d) => d.dispose());
});

const bellyMesh = (name: string): THREE.Mesh => {
  const m = belly.meshes.get(name);
  if (!m) throw new Error(`no mesh ${name}; have ${[...belly.meshes.keys()].join(', ')}`);
  return m;
};

// ───────────────────────────── 1. the whale's belly ─────────────────────────────

describe('the whale\'s belly (ride 8, Swallowed)', () => {
  const swallowed = RIDE_RIDES.find((r) => r.id === 'swallowed')!;

  it('is registered in the ride registry under the name the registry imports, with its cull distance', () => {
    const piece = ridePieces.find((p) => p.id === 'belly')!;
    expect(piece.build).toBe(buildSynBelly);
    expect(piece.cullM).toBe(360);
  });

  it('stands on the layout\'s landmarks: from just inside the jaws to just before the blowhole', () => {
    expect(BELLY_S0).toBeGreaterThan(RIDE_LANDMARKS.whaleJaws.s);
    expect(BELLY_S0).toBeLessThan(RIDE_LANDMARKS.whaleJaws.s + 10);
    expect(BELLY_S1).toBeLessThan(RIDE_LANDMARKS.blowhole.s);
    expect(BELLY_S1).toBeGreaterThan(RIDE_LANDMARKS.blowhole.s - 10);
    expect(BELLY_S0).toBeGreaterThanOrEqual(swallowed.s0);
    expect(BELLY_S1).toBeLessThanOrEqual(swallowed.s1);
    expect(ROOF_OPEN_S[0]).toBeGreaterThanOrEqual(RIDE_LANDMARKS.bellyOpens.s1);
    expect(ROOF_OPEN_S[1]).toBeLessThan(BELLY_S1);
  });

  it('builds the shell (both halves in one mesh), the heart and one mesh of neon tubes (rings and arteries): three draws', () => {
    for (const name of BELLY_MESHES) expect(belly.meshes.has(name), name).toBe(true);
    expect(triangles(bellyMesh('syn:room:belly:shell'))).toBeGreaterThan(1200);
    expect(triangles(bellyMesh('syn:belly:heart'))).toBeGreaterThan(1000);
    expect(triangles(bellyMesh('syn:belly:neon'))).toBeGreaterThan(300);
    // one draw each, nothing instanced or extra: the whole piece is three draws (the budget counts every one a camera can see)
    expect([...belly.meshes.keys()].filter((n) => n.startsWith('syn:'))).toHaveLength(BELLY_MESHES.length);
  });

  it('keeps every ceiling 24 m or more over the local water on every station (the dome 30 m up)', () => {
    expect(lowestCeiling(bellyMesh('syn:room:belly:shell'))).toBeGreaterThanOrEqual(24.9);
    // the dome: 30 m over the middle of the channel in the belly; the gullet's arch is the lower one by design (its crown is 27 m,
    // lifted only where the bank of the water needs more: hw x bank + 27 m, which is why the mesh may stand as high as the dome)
    let crown = -Infinity;
    let throatCrown = -Infinity;
    {
      const shell = bellyMesh('syn:room:belly:shell');
      const aShell = shell.geometry.getAttribute('aShell');
      for (let i = 0; i < aShell.count; i++) {
        const s = aShell.getY(i);
        const a = across(s, vertex(shell, i));
        if (Math.abs(a.u) > 3) continue;
        if (s > RIDE_LANDMARKS.bellyOpens.s + 20 && s < ROOF_OPEN_S[0] - 6) crown = Math.max(crown, a.dh);
        if (s < RIDE_LANDMARKS.bellyOpens.s - 25) throatCrown = Math.max(throatCrown, a.dh);
      }
    }
    expect(crown).toBeGreaterThanOrEqual(BELLY_CROWN_M - 0.5);
    expect(crown).toBeLessThanOrEqual(BELLY_CROWN_M + 2.5);
    expect(throatCrown).toBeGreaterThanOrEqual(THROAT_CROWN_M - 0.5);
    expect(bellyProfile(RIDE_LANDMARKS.bellyOpens.s - 30, 1).crownH).toBeCloseTo(THROAT_CROWN_M, 1);
    expect(bellyProfile(RIDE_LANDMARKS.bellyOpens.s + 30, 1).crownH).toBeCloseTo(BELLY_CROWN_M, 1);
    expect(THROAT_CROWN_M).toBeLessThan(BELLY_CROWN_M);
  });

  it('opens the right wall into an alcove for the heart, and only the right wall', () => {
    const q = createTrackSample();
    const widest = (side: 'left' | 'right', s: number): number => {
      const shell = bellyMesh('syn:room:belly:shell');
      const aShell = shell.geometry.getAttribute('aShell');
      let best = 0;
      for (let i = 0; i < aShell.count; i++) {
        if (Math.abs(aShell.getY(i) - s) > 3) continue;
        const a = across(aShell.getY(i), vertex(shell, i));
        if ((side === 'right') === a.u > 0) best = Math.max(best, Math.abs(a.u));
      }
      return best;
    };
    const mid = (ALCOVE_FULL_S[0] + ALCOVE_FULL_S[1]) / 2;
    spline.sampleAt(0, mid, 0, q);
    expect(widest('left', mid)).toBeLessThan(q.halfWidth + 5);
    expect(widest('right', mid)).toBeGreaterThan(q.halfWidth + ALCOVE_EXTRA_M - 0.6);
    // out of the alcove the two walls are the same distance from the water
    const away = ALCOVE_FULL_S[0] - ALCOVE_TAPER_M - 10;
    spline.sampleAt(0, away, 0, q);
    expect(Math.abs(widest('right', away) - widest('left', away))).toBeLessThan(0.8);
    // the alcove is a smooth share of its ends, 0 outside and 1 in the middle
    expect(alcoveShare(ALCOVE_FULL_S[0] - ALCOVE_TAPER_M - 1)).toBe(0);
    expect(alcoveShare(mid)).toBe(1);
    expect(alcoveShare(ALCOVE_FULL_S[1] + ALCOVE_TAPER_M + 1)).toBe(0);
    expect(bellyProfile(mid, 1).wallGap!).toBeGreaterThan(bellyProfile(mid, -1).wallGap! + ALCOVE_EXTRA_M - 1e-6);
    // the heart ramp stands inside the alcove's reach
    expect(RIDE_LANDMARKS.heartRamp.s).toBeGreaterThan(ALCOVE_FULL_S[0]);
    expect(RIDE_LANDMARKS.heartRamp.s).toBeLessThan(ALCOVE_FULL_S[1]);
  });

  it('opens its roof over the last stretch, the blowhole, and keeps the ceiling rule where it still has one', () => {
    expect(bellyProfile(ROOF_OPEN_S[0] - 1, 1).closure).toBe(1);
    expect(bellyProfile(ROOF_OPEN_S[1] + 1, 1).closure).toBeCloseTo(ROOF_CLOSURE, 6);
    expect(bellyProfile(ROOF_OPEN_S[1] + 1, 1).closure!).toBeLessThan(0.5);
  });

  it('puts the heart on the right wall beside the ramp, outside the water at full pump', () => {
    const plan = bellyHeartPlan(belly.parts.ctx);
    expect(plan.s).toBe(RIDE_LANDMARKS.heartRamp.s);
    // it stands past the right edge: its middle farther out than the half width plus its own radius
    expect(plan.u).toBeGreaterThan(plan.halfWidth + HEART_RADIUS_M);
    const heart = bellyMesh('syn:belly:heart');
    const push = pushOf(heart)!;
    let nearest = Infinity;
    let highest = -Infinity;
    let lowest = Infinity;
    const pos = heart.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const d = push(i);
      const p = vertex(heart, i).add(new THREE.Vector3(d[0], d[1], d[2]));
      const a = across(plan.s, p);
      nearest = Math.min(nearest, a.u - a.hw);
      const over = a.dh - a.u * a.bank;
      highest = Math.max(highest, over);
      lowest = Math.min(lowest, over);
    }
    // at full pump the nearest vertex is still outside the water's footprint by at least a metre
    expect(nearest).toBeGreaterThanOrEqual(1);
    expect(nearest).toBeLessThanOrEqual(HEART_EDGE_KEEP_M + 1.2);
    // it hangs in the alcove, well over the water (it is a wall organ, not a floor one) and under the dome
    expect(lowest).toBeGreaterThanOrEqual(HEART_H - HEART_RADIUS_M * 1.5);
    expect(highest).toBeLessThan(BELLY_CROWN_M + 4);
    // twelve metres across or a bit more: a great organ
    expect(HEART_RADIUS_M * 2).toBeGreaterThanOrEqual(12);
  });

  it('moves the heart only in size, by up to 10 %, outward from its middle', () => {
    const heart = bellyMesh('syn:belly:heart');
    const plan = bellyHeartPlan(belly.parts.ctx);
    const push = heart.geometry.getAttribute('aPush');
    const pos = heart.geometry.getAttribute('position');
    const centre = new THREE.Vector3(...plan.centre);
    let biggest = 0;
    for (let i = 0; i < push.count; i++) {
      const move = new THREE.Vector3(push.getX(i), push.getY(i), push.getZ(i));
      const out = vertex(heart, i).sub(centre);
      biggest = Math.max(biggest, move.length());
      // it is the vertex's own offset from the middle, times the swell: a pure scaling about the centre
      expect(move.distanceTo(out.clone().multiplyScalar(HEART_SWELL)), `vertex ${i}`).toBeLessThan(1e-3);
    }
    expect(pos.count).toBe(push.count);
    expect(biggest).toBeGreaterThan(0.4);
    expect(biggest).toBeLessThanOrEqual(HEART_RADIUS_M * 1.4 * HEART_SWELL * 1.2);
  });

  it('two or three arteries climb from the heart and run WITH the travel: their distance along the hall only ever goes one way', () => {
    const plan = bellyHeartPlan(belly.parts.ctx);
    const arteries = planArteries(belly.parts.ctx, belly.shared, plan);
    expect(arteries.length).toBeGreaterThanOrEqual(2);
    const directions = new Set<number>();
    for (const a of arteries) {
      expect(a.path.length).toBeGreaterThanOrEqual(4);
      // each starts at the heart's crown
      expect(Math.hypot(a.path[0]![0] - plan.centre[0], a.path[0]![2] - plan.centre[2])).toBeLessThan(2);
      // and, after its climb up the wall, its distance along the hall changes steadily: it never doubles back across the lane
      const along = a.path.slice(1).map((p) => mainSOf(new THREE.Vector3(p[0], p[1], p[2])));
      let ups = 0;
      let downs = 0;
      for (let i = 1; i < along.length; i++) {
        if (along[i]! > along[i - 1]! + 0.05) ups++;
        if (along[i]! < along[i - 1]! - 0.05) downs++;
      }
      expect(Math.min(ups, downs), 'steps against its direction').toBeLessThanOrEqual(1);
      directions.add(Math.sign(ups - downs));
      // a thick tube is never a thin repeat: its radius is under a metre, and it tapers
      expect(Math.max(...a.radii)).toBeLessThanOrEqual(1);
      expect(a.radii[a.radii.length - 1]!).toBeLessThan(a.radii[0]!);
    }
    // one runs forward toward the throat, one back toward the mouth of the Chamber
    expect(directions.size).toBeGreaterThanOrEqual(2);
  });

  it('uses only registered rhythms: the rib relief is the faint 24 m pattern, the neon ribs the 64 m one', () => {
    expect(RIB_RELIEF_M).toBe(SYN_PATTERNS.roomShell.periodM);
    expect(RIB_RELIEF_DEPTH).toBeLessThanOrEqual(PATTERN_MAX_CONTRAST);
    expect(RIB_RELIEF_DEPTH).toBeLessThanOrEqual(SYN_PATTERNS.roomShell.contrast);
    expect(patternIsSafe(SYN_PATTERNS.roomShell)).toBe(true);
    expect(patternIsSafe(SYN_PATTERNS.roomRibs)).toBe(true);
    expect(patternHz(SYN_PATTERNS.roomRibs)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
  });

  it('has no solid in any channel below 24 m: shell, heart (at full pump) and arteries', () => {
    expect(intrusions(channels, belly.meshes.values())).toEqual([]);
  }, T);
});

describe('the heart pumps with the ramp', () => {
  const timeAt = (beat: number): number => (beat * TICKS_PER_BEAT + SONG_OFFSET_TICKS) / TICK_HZ;

  it('follows the bass ramp\'s own climb: four steps on beats 5 to 8, up while it stands, down over beats 0 to 2', () => {
    for (let b = 0; b < PHRASE_BEATS; b += 0.05) {
      // beatClock.rampLevel has a 12 % sag between the drop kicks that the pump leaves out
      expect(Math.abs(bellyPumpLevel(b) - rampLevel(timeAt(b))), `beat ${b}`).toBeLessThanOrEqual(0.121);
    }
    expect(bellyPumpLevel(3)).toBe(0);
    expect(bellyPumpLevel(5.4)).toBeCloseTo(0.25, 3);
    expect(bellyPumpLevel(6.4)).toBeCloseTo(0.5, 3);
    expect(bellyPumpLevel(7.4)).toBeCloseTo(0.75, 3);
    expect(bellyPumpLevel(9)).toBe(1);
    expect(bellyPumpLevel(14.9)).toBe(1);
    expect(bellyPumpLevel(PHRASE_BEATS + 3)).toBe(0);
  });

  it('never jumps: at most 0.05 of its swing per sim tick, and the phrase wraps without a step', () => {
    let worst = 0;
    let previous = bellyPumpLevel(0);
    for (let tick = 1; tick <= PHRASE_BEATS * TICKS_PER_BEAT; tick++) {
      const level = bellyPumpLevel(tick / TICKS_PER_BEAT);
      worst = Math.max(worst, Math.abs(level - previous));
      previous = level;
    }
    expect(worst).toBeLessThanOrEqual(0.05);
    expect(bellyPumpLevel(PHRASE_BEATS - 1e-6)).toBeCloseTo(bellyPumpLevel(0), 5);
  });

  it('swells by at most a tenth, mostly the ramp\'s and a little the kick\'s', () => {
    expect(HEART_SWELL).toBeLessThanOrEqual(0.1);
    expect(PUMP_RAMP_SHARE).toBeGreaterThan(0.5);
    expect(PUMP_RAMP_SHARE).toBeLessThan(1);
  });
});

// ───────────────────────────── 2. the Bell Tower ─────────────────────────────

let tower: Built;
let crypt: Built;
beforeAll(() => {
  tower = build('high', buildSynTower);
  crypt = build('high', buildSynCrypt);
}, T);
afterAll(() => {
  tower.parts.dynamics.forEach((d) => d.dispose());
  crypt.parts.dynamics.forEach((d) => d.dispose());
});

const towerMesh = (name: string): THREE.Mesh => {
  const m = tower.meshes.get(name);
  if (!m) throw new Error(`no mesh ${name}; have ${[...tower.meshes.keys()].join(', ')}`);
  return m;
};

const TOWER_MESHES = ['syn:tower:glass', 'syn:tower:neon', 'syn:tower:bell'];

describe('the Bell Tower Helix (ride 11)', () => {
  const ride = RIDE_RIDES.find((r) => r.id === 'bellTower')!;

  it('is registered in the ride registry under the name the registry imports, with its cull distance', () => {
    const piece = ridePieces.find((p) => p.id === 'tower')!;
    expect(piece.build).toBe(buildSynTower);
    expect(piece.cullM).toBe(420);
  });

  it('stands on the layout\'s own centre and builds its three meshes, nothing else', () => {
    expect(TOWER_CENTRE).toBe(RIDE_ARC_CENTRES.bellTower);
    for (const name of TOWER_MESHES) expect(tower.meshes.has(name), name).toBe(true);
    expect([...tower.meshes.keys()].filter((n) => n.startsWith('syn:'))).toHaveLength(TOWER_MESHES.length);
    // the centre the pieces are built round is the centre of the helix the main loop really turns round (every sample 78 m from it)
    const q = createTrackSample();
    for (let s = ride.s0 + 10; s < ride.s1 - 10; s += 25) {
      spline.sampleAt(0, s, 0, q);
      expect(Math.abs(Math.hypot(q.cx - TOWER_CENTRE.x, q.cz - TOWER_CENTRE.z) - TOWER_CENTRE.radius), `s ${s}`).toBeLessThan(1.5);
    }
  });

  it('puts a drum of leaded glass windows round the helix, 9 m outside the water, only where nothing else stands', () => {
    const plan = planDrum(tower.parts.ctx, tower.shared);
    const built = plan.bays.filter((b) => b.built);
    // 90 m tall, 9 m outside the widest water of the ride
    let hw = 0;
    const q = createTrackSample();
    for (let s = ride.s0; s <= ride.s1; s += 10) {
      spline.sampleAt(0, s, 0, q);
      hw = Math.max(hw, q.halfWidth);
    }
    expect(plan.radius).toBeCloseTo(TOWER_CENTRE.radius + hw + DRUM_GAP_M, 6);
    expect(DRUM_TOP_Y - DRUM_BASE_Y).toBeGreaterThanOrEqual(80);
    // at least three bays stand, in a row, turning with the helix, and each is a whole bay (42 degrees)
    expect(built.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < built.length; i++) expect(built[i]!.angle).toBeLessThan(built[i - 1]!.angle);
    for (const bay of built) expect(bay.half * 2).toBeCloseTo(BAY_PITCH_DEG * (Math.PI / 180), 9);
    // a bay that is left out says why
    for (const bay of plan.bays.filter((b) => !b.built)) expect(bay.reason).not.toBe('');
    // the glass wall is one mesh: a quad strip a bay, the belfry and the arches in it
    const glass = towerMesh('syn:tower:glass');
    expect(triangles(glass)).toBeGreaterThan(150);
    expect(triangles(glass)).toBeLessThan(2000);
  });

  it('leaves the first bend to the nave\'s monoliths and starts after them: no bay stands over s < RIDE_LANDMARKS.monoliths.s1', () => {
    const plan = planDrum(tower.parts.ctx, tower.shared);
    const q = createTrackSample();
    // the angle of the helix at s 3200 and where the first built bay starts (its end nearest the monoliths)
    spline.sampleAt(0, RIDE_LANDMARKS.monoliths.s1, 0, q);
    const edge = Math.atan2(q.cz - TOWER_CENTRE.z, q.cx - TOWER_CENTRE.x);
    const first = plan.bays.filter((b) => b.built)[0]!;
    expect(first.angle + first.half).toBeLessThanOrEqual(edge + 1e-9);
    // and the helix angle falls with s: every built bay lies beside helix distances past the monoliths
    for (const bay of plan.bays.filter((b) => b.built)) {
      let nearest = 0;
      let nearestD = Infinity;
      for (let s = ride.s0; s <= ride.s1; s += 2) {
        spline.sampleAt(0, s, 0, q);
        const a = Math.atan2(q.cz - TOWER_CENTRE.z, q.cx - TOWER_CENTRE.x);
        const d = Math.abs(Math.atan2(Math.sin(a - bay.angle), Math.cos(a - bay.angle)));
        if (d < nearestD) { nearestD = d; nearest = s; }
      }
      expect(nearest, `bay ${bay.index} stands beside helix distance ${nearest}`).toBeGreaterThanOrEqual(RIDE_LANDMARKS.monoliths.s1);
    }
  });

  it('keeps every window to the registered rhythm of the panes, and the helix\'s turning rate under the 2.5 Hz rule', () => {
    expect(patternIsSafe(SYN_PATTERNS.glassPanes)).toBe(true);
    const plan = planDrum(tower.parts.ctx, tower.shared);
    // a window every 82 m of wall: at least the registered 64 m
    expect(plan.radius * BAY_PITCH_DEG * (Math.PI / 180)).toBeGreaterThanOrEqual(SYN_PATTERNS.glassPanes.periodM);
    // the camera turns round the helix's middle at 125 / 78 rad/s; a bay passes every 42 degrees of it
    expect(drumPassHz()).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(belfryPassHz()).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(PATTERN_TRAVEL_MPS / TOWER_CENTRE.radius / (BAY_PITCH_DEG * (Math.PI / 180))).toBeCloseTo(drumPassHz(), 9);
    expect(WINDOW_W).toBeLessThan(plan.radius * BAY_PITCH_DEG * (Math.PI / 180));
  });

  it('puts a slim belfry of stone and glass in the middle of the helix, clear of every channel, with its bell in the lantern', () => {
    expect(BELFRY.shaft.r0).toBeLessThanOrEqual(BELFRY_MAX_RADIUS_M);
    expect(BELFRY.foot.r0).toBeLessThanOrEqual(FOOT_MAX_RADIUS_M);
    // the foot (26 m round, up to y 34) is clear of every channel; the middle 12 m round the axis is free of every channel at every
    // height (the Organ Pipes pass over it at y 46 and more, 13 m from the axis at the nearest): the foot stays under them
    expect(BELFRY.foot.y1).toBeLessThan(44);
    expect(tower.shared.clear.columnBlocked(TOWER_CENTRE.x, TOWER_CENTRE.z, BELFRY.foot.y0, BELFRY.foot.y1, FOOT_MAX_RADIUS_M + 1.2)).toBe(false);
    expect(tower.shared.clear.columnBlocked(TOWER_CENTRE.x, TOWER_CENTRE.z, BELFRY.shaft.y0, BELFRY.roof.y1 + 10, BELFRY_MAX_RADIUS_M + 1.2)).toBe(false);
    // the whole belfry is in the glass mesh: the highest point near the axis is the tip of its spire
    const glass = towerMesh('syn:tower:glass');
    const pos = glass.geometry.getAttribute('position');
    let top = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (Math.hypot(pos.getX(i) - TOWER_CENTRE.x, pos.getZ(i) - TOWER_CENTRE.z) < 12) top = Math.max(top, pos.getY(i));
    }
    expect(top).toBeCloseTo(BELFRY.roof.y1, 3);
    // the bell hangs under its yoke inside the lantern, on the axis, inside the posts
    const bell = towerMesh('syn:tower:bell');
    const bp = bell.geometry.getAttribute('position');
    let lowest = Infinity;
    let highest = -Infinity;
    let widest = 0;
    for (let i = 0; i < bp.count; i++) {
      lowest = Math.min(lowest, bp.getY(i));
      highest = Math.max(highest, bp.getY(i));
      widest = Math.max(widest, Math.hypot(bp.getX(i) - TOWER_CENTRE.x, bp.getZ(i) - TOWER_CENTRE.z));
    }
    expect(highest).toBeLessThan(BELFRY.bell.pivotY);
    expect(lowest).toBeGreaterThan(BELFRY.lantern.y0);
    expect(widest).toBeLessThan(BELFRY.lantern.radius - BELFRY.lantern.postRadius);
  });

  it('swings its bell once every two beats by 0.14 rad: slower than 2.5 Hz, and at the end of its swing still clear', () => {
    expect(BELFRY.bell.swing).toBeLessThanOrEqual(0.14);
    // sin(pi x songBeat) has a period of two beats: 0.8 s at 150 bpm
    expect(1 / (2 * BEAT_S)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    const bell = towerMesh('syn:tower:bell');
    const bp = bell.geometry.getAttribute('position');
    for (const angle of [-BELFRY.bell.swing, BELFRY.bell.swing]) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      for (let i = 0; i < bp.count; i++) {
        const dx = bp.getX(i) - TOWER_CENTRE.x;
        const dy = bp.getY(i) - BELFRY.bell.pivotY;
        const x = TOWER_CENTRE.x + c * dx - s * dy;
        const y = BELFRY.bell.pivotY + s * dx + c * dy;
        expect(tower.shared.clear.blocked(x, y, bp.getZ(i), 0)).toBe(false);
      }
    }
  });

  it('stands a stained-glass arch over each of the two veils, legs outside the water, the beam 24 m or more up', () => {
    const arches = planArches(tower.parts.ctx, tower.shared);
    expect(arches.map((a) => a.s)).toEqual([RIDE_LANDMARKS.veilTowerA.s, RIDE_LANDMARKS.veilTowerB.s]);
    for (const arch of arches) {
      expect(arch.fits, `arch at ${arch.s}`).toBe(true);
      const q = createTrackSample();
      spline.sampleAt(0, arch.s, 0, q);
      expect(arch.legU - q.halfWidth, `arch at ${arch.s}: its legs stand outside the water`).toBeGreaterThanOrEqual(ARCH_LEG_OUTSIDE_M - 1e-6);
      // the beam and every point of the arch are 24 m or more over the local water, a pointed arch rising ARCH_RISE_M higher
      expect(ARCH_SPRING_H - ARCH_TUBE_R).toBeGreaterThan(24);
      for (const [u, h] of arch.half) expect(h, `arch at ${arch.s}, u ${u}`).toBeGreaterThanOrEqual(ARCH_SPRING_H - 1e-6);
      expect(arch.half[0]![0]).toBeCloseTo(0, 6);
      expect(arch.half[0]![1]).toBeCloseTo(ARCH_SPRING_H + ARCH_RISE_M, 6);
      // pointed: the rise is more than the half span, and the arch only ever climbs toward the apex (no bulge past it)
      expect(ARCH_RISE_M).toBeGreaterThan(arch.legU);
      for (let i = 1; i < arch.half.length; i++) expect(arch.half[i]![1], `arch at ${arch.s}, point ${i}`).toBeLessThan(arch.half[i - 1]![1]);
      expect(arch.half[arch.half.length - 1]![0]).toBeCloseTo(arch.legU, 6);
      // the veil hangs 26 m tall (the layout's curtain): its top is under the beam
      const curtain = layout.curtains.find((c) => c.branch === 0 && Math.abs(c.s - arch.s) < 1e-6)!;
      expect(curtain.style).toBe('veil');
      expect(curtain.height).toBeLessThan(ARCH_SPRING_H);
    }
    // the veils' own landmarks are the two the layout's curtain list has
    expect(VEIL_LANDMARKS.map((v) => v.s)).toEqual(arches.map((a) => a.s));
  });

  it('fills each arch with glass up to a hand under its line, in every column, the middle one too (no notch under the apex)', () => {
    const arches = planArches(tower.parts.ctx, tower.shared);
    const glass = towerMesh('syn:tower:glass');
    const attr = glass.geometry.getAttribute('aGlass');
    for (const arch of arches) {
      // the arch's own heights, without the helper
      const expected = (u: number): number => {
        const au = Math.abs(u);
        for (let i = 0; i + 1 < arch.half.length; i++) {
          if (au >= arch.half[i]![0] - 1e-9 && au <= arch.half[i + 1]![0]) {
            const p = arch.half[i]!;
            const q = arch.half[i + 1]!;
            return p[1] + ((q[1] - p[1]) * (au - p[0])) / (q[0] - p[0]);
          }
        }
        return ARCH_SPRING_H;
      };
      const q = createTrackSample();
      spline.sampleAt(0, arch.s, 0, q);
      let columns = 0;
      let middle = false;
      for (let i = 0; i < attr.count; i++) {
        // the panels of glass are the vertices with W = 0 (the lancets of the drum and the belfry have W > 0, the stone below 0)
        if (attr.getW(i) !== 0) continue;
        const p = vertex(glass, i);
        const a = across(arch.s, p);
        // only this arch's panel (the other is 180 m along the helix)
        if (Math.hypot(p.x - q.cx, p.z - q.cz) > arch.legU + 6) continue;
        const u = attr.getX(i);
        const up = attr.getY(i) + ARCH_SPRING_H;
        if (attr.getY(i) < 1) continue; // the beam row
        columns++;
        if (Math.abs(u) < 0.01) middle = true;
        expect(up, `arch at ${arch.s}, column u ${u.toFixed(1)}`).toBeCloseTo(Math.max(ARCH_SPRING_H + 0.5, expected(u) - TYMPANUM_GAP_M), 3);
        expect(Math.abs(a.u), 'inside the legs').toBeLessThanOrEqual(arch.legU + 0.5);
      }
      expect(columns, `arch at ${arch.s}`).toBeGreaterThanOrEqual(15);
      expect(middle, `arch at ${arch.s}: a column on the axis`).toBe(true);
    }
  });

  it('has nothing solid in any channel below 24 m: the drum, the belfry, the arches and the bell', () => {
    expect(intrusions(channels, tower.meshes.values())).toEqual([]);
  }, T);
});

// ───────────────────────────── 3. the Sunken Crypt and its tomb corridor ─────────────────────────────

const cryptMesh = (name: string): THREE.Mesh => {
  const m = crypt.meshes.get(name);
  if (!m) throw new Error(`no mesh ${name}; have ${[...crypt.meshes.keys()].join(', ')}`);
  return m;
};

/** The hall, the stone, the neon, and the painted rails over the terrain's marble parapets (kit.buildRails): four draws. */
const CRYPT_MESHES = ['syn:room:crypt:hall', 'syn:crypt:stone', 'syn:crypt:neon', 'syn:room:crypt:rails'];

describe('the Sunken Crypt and the tomb corridor (ride 12)', () => {
  const ride = RIDE_RIDES.find((r) => r.id === 'crypt')!;

  it('is registered in the ride registry under the name the registry imports, with its cull distance', () => {
    const piece = ridePieces.find((p) => p.id === 'crypt')!;
    expect(piece.build).toBe(buildSynCrypt);
    expect(piece.cullM).toBe(360);
  });

  it('stands on the layout\'s landmarks: the hall over the whole ride, the corridor where the layout says it begins', () => {
    expect(CRYPT_S0).toBeGreaterThanOrEqual(ride.s0);
    expect(CRYPT_S0).toBeLessThan(ride.s0 + 12);
    expect(CRYPT_S1).toBeLessThanOrEqual(ride.s1);
    expect(CRYPT_S1).toBeGreaterThan(ride.s1 - 8);
    expect(CORRIDOR_S).toBe(RIDE_LANDMARKS.corridorStart.s);
    expect(CORRIDOR_S).toBeGreaterThan(CRYPT_S0);
    expect(CORRIDOR_S).toBeLessThan(CRYPT_S1);
    // the corridor is straight for 150 m
    const q = createTrackSample();
    const a = createTrackSample();
    spline.sampleAt(0, CORRIDOR_S, 0, a);
    for (let s = CORRIDOR_S; s <= CORRIDOR_S + 148; s += 4) {
      spline.sampleAt(0, s, 0, q);
      expect(Math.hypot(q.tx - a.tx, q.tz - a.tz), `s ${s}`).toBeLessThan(0.05);
    }
  });

  it('builds the hall, the stone of the tombs and columns and one mesh of neon (rings, runes, collars), and the rails: four draws', () => {
    for (const name of CRYPT_MESHES) expect(crypt.meshes.has(name), name).toBe(true);
    expect([...crypt.meshes.keys()].filter((n) => n.startsWith('syn:'))).toHaveLength(CRYPT_MESHES.length);
    expect(triangles(cryptMesh('syn:room:crypt:hall'))).toBeGreaterThan(300);
    expect(triangles(cryptMesh('syn:crypt:stone'))).toBeGreaterThan(100);
    expect(triangles(cryptMesh('syn:crypt:neon'))).toBeGreaterThan(50);
  });

  it('is a hall with a vault 24 m or more over the local water everywhere, a gallery along each bank', () => {
    const hall = cryptMesh('syn:room:crypt:hall');
    expect(lowestCeiling(hall)).toBeGreaterThanOrEqual(24.9);
    // the walls stand GALLERY_M outside the water at a station clear of the other channels (in the S, before the corridor)
    const aShell = hall.geometry.getAttribute('aShell');
    const q = createTrackSample();
    const s = CRYPT_S0 + 70;
    spline.sampleAt(0, s, 0, q);
    let widest = 0;
    for (let i = 0; i < aShell.count; i++) {
      if (Math.abs(aShell.getY(i) - s) > 4) continue;
      widest = Math.max(widest, Math.abs(across(aShell.getY(i), vertex(hall, i)).u));
    }
    expect(widest).toBeGreaterThanOrEqual(q.halfWidth + GALLERY_M - 1);
    expect(CRYPT_CROWN_M).toBeGreaterThanOrEqual(26);
  });

  it('puts a tomb or a column on each side no nearer than 64 m (the registered rhythm) to the next, a tomb and a column in turn', () => {
    expect(CRYPT_PITCH_M).toBe(SYN_PATTERNS.tombs.periodM);
    expect(patternIsSafe(SYN_PATTERNS.tombs)).toBe(true);
    const plan = planElements(crypt.parts.ctx, crypt.shared);
    for (const side of [-1, 1] as const) {
      const mine = plan.placed.filter((e) => e.side === side);
      // the right gallery has the Mirror World over it and joining it: it keeps fewer
      expect(mine.length, `side ${side}`).toBeGreaterThanOrEqual(side === -1 ? 3 : 2);
      for (let i = 1; i < mine.length; i++) {
        const gap = mine[i]!.s - mine[i - 1]!.s;
        expect(gap, `side ${side} gap ${i}`).toBeGreaterThanOrEqual(CRYPT_PITCH_M - 1e-6);
        // a place that slides along the gallery to find room stays within CRYPT_SLIDE_MAX_M of its slot (and a skipped slot adds a pitch)
        expect(gap, `side ${side} gap ${i}`).toBeLessThanOrEqual(2 * CRYPT_PITCH_M + CRYPT_SLIDE_MAX_M + 1e-6);
        // neighbours that follow each other at one pitch (nothing skipped between them) alternate
        if (gap < 1.5 * CRYPT_PITCH_M) expect(mine[i]!.kind, `side ${side} ${i}`).not.toBe(mine[i - 1]!.kind);
      }
    }
    // a tomb and a column of each kind stand somewhere, and the stone has what the plan placed
    expect(plan.placed.some((e) => e.kind === 'tomb')).toBe(true);
    expect(plan.placed.some((e) => e.kind === 'column')).toBe(true);
    expect(plan.placed.length).toBeGreaterThanOrEqual(6);
    expect(plan.placed.length + plan.skipped.length).toBeLessThanOrEqual(12);
  });

  it('leaves a place empty rather than touch a channel: every place that stands is clear of every other channel, its whole height', () => {
    const plan = planElements(crypt.parts.ctx, crypt.shared);
    expect(plan.skipped.length).toBeLessThanOrEqual(4);
    // the places along the corridor, where the Organ Pipes (left, s 3660-3724) and the Mirror World (right, 3700-3760) join, are
    // the ones that give way: the elements near them are on the far gallery or slid clear
    for (const e of plan.placed) {
      const f = trackPoint(crypt.parts.ctx, 0, e.s, e.u, 0);
      expect(f.x).toBeCloseTo(e.x, 6);
      const top = e.kind === 'tomb' ? e.y + TOMB.body + TOMB.lid + 0.5 : e.y + CRYPT_CROWN_M + 2;
      const reach = e.kind === 'tomb' ? TOMB.halfLength + TOMB.halfWidth : COLUMN.radius + COLUMN.collar;
      expect(footprintFits(crypt.shared, e.x, e.z, e.y - TOMB.plinthDepth, top, reach, e.s), `${e.kind} at s ${e.s}`).toBe(true);
    }
    // and those mouths are inside the stretch the elements cover
    expect(RIDE_LANDMARKS.exitOrgan.s).toBeGreaterThan(CRYPT_S0);
    expect(RIDE_LANDMARKS.exitMirror.s1).toBeLessThanOrEqual(CRYPT_S1 + 4);
  });

  it('stands every tomb and column on the bank outside the water, none inside the footprint of the water', () => {
    const planned = planElements(crypt.parts.ctx, crypt.shared).placed;
    const q = createTrackSample();
    for (const e of planned) {
      spline.sampleAt(0, e.s, 0, q);
      expect(Math.abs(e.u) - q.halfWidth, `${e.kind} at s ${e.s}`).toBeGreaterThanOrEqual(3);
      expect(Math.abs(e.u) - q.halfWidth, `${e.kind} at s ${e.s}`).toBeLessThan(GALLERY_M);
      expect(Math.sign(e.u)).toBe(e.side);
    }
    // the stone mesh: every vertex belongs to a placed tomb or column (the independent check below puts it outside every channel)
    const stone = cryptMesh('syn:crypt:stone');
    const pos = stone.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const p = vertex(stone, i);
      const near = Math.min(...planned.map((e) => Math.hypot(e.x - p.x, e.z - p.z)));
      expect(near, `stone vertex ${i}`).toBeLessThan(7);
    }
  });

  it('has nothing solid in any channel below 24 m: the hall, the tombs, the columns and their runes', () => {
    expect(intrusions(channels, crypt.meshes.values())).toEqual([]);
  }, T);
});

// ───────────────────────────── 4. all three together ─────────────────────────────

/** Runs `make` on a fresh context through the registry's own culling, as buildSynRide does it for one piece. */
function culled(piece: 'belly' | 'tower' | 'crypt'): { built: Built; cull: ReturnType<typeof withRoomCulling> } {
  const entry = ridePieces.find((p) => p.id === piece)!;
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const shared = synShared(parts.ctx);
  const cull = withRoomCulling(parts.ctx, () => entry.build(parts.ctx), entry.cullM);
  const meshes = new Map<string, THREE.Mesh>();
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) meshes.set(mesh.name, mesh);
  });
  return { built: { parts, shared, meshes }, cull };
}

describe('the three pieces as the registry builds them', () => {
  it.each(['belly', 'tower', 'crypt'] as const)('%s: all its meshes are culled together, by the registry\'s distance, around where it stands', (piece) => {
    const { built, cull } = culled(piece);
    expect(cull).not.toBeNull();
    const entry = ridePieces.find((p) => p.id === piece)!;
    expect(cull!.bounds.cullDist).toBe(entry.cullM);
    expect(cull!.objects.length).toBe(built.meshes.size);
    // the sphere is round the piece, which stands over its ride: its middle is within the ride's reach of the main loop
    const q = createTrackSample();
    let nearest = Infinity;
    for (let s = 2500; s <= 3800; s += 4) {
      spline.sampleAt(0, s, 0, q);
      nearest = Math.min(nearest, Math.hypot(q.cx - cull!.bounds.x, q.cz - cull!.bounds.z));
    }
    expect(nearest).toBeLessThan(cull!.bounds.radius);
    expect(cull!.bounds.radius).toBeLessThan(260);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('builds at every quality (ultra to low) and each has more triangles than the one below it', () => {
    const counts = QUALITIES.map((quality) => {
      let total = 0;
      for (const make of [buildSynBelly, buildSynTower, buildSynCrypt]) {
        const b = build(quality, make);
        for (const m of b.meshes.values()) total += triangles(m);
        b.parts.dynamics.forEach((d) => d.dispose());
      }
      return total;
    });
    // ultra, high, medium, low
    expect(counts[0]!).toBeGreaterThanOrEqual(counts[1]!);
    expect(counts[1]!).toBeGreaterThanOrEqual(counts[2]!);
    expect(counts[2]!).toBeGreaterThanOrEqual(counts[3]!);
    expect(counts[3]!).toBeGreaterThan(5000);
  }, T);

  it('is small enough to be a few draws and tens of thousands of triangles (culled as one piece each)', () => {
    const sums = (b: Built): { draws: number; triangles: number } => {
      let t = 0;
      for (const m of b.meshes.values()) t += triangles(m);
      return { draws: b.meshes.size, triangles: t };
    };
    const a = sums(belly);
    const b = sums(tower);
    const c = sums(crypt);
    // ten draws when a camera can see all three at once (the budget counts every draw a frustum can see): three, three and four
    expect(a.draws + b.draws + c.draws).toBeLessThanOrEqual(10);
    for (const x of [a, b, c]) expect(x.triangles).toBeLessThan(40_000);
    expect(a.triangles + b.triangles + c.triangles).toBeLessThan(80_000);
  });

  it('every mesh is world geometry: opaque, depth tested, drawn in order with the world, named for the piece, never a screen quad', () => {
    for (const b of [belly, tower, crypt]) {
      for (const [name, mesh] of b.meshes) {
        expect(name.startsWith('syn:'), name).toBe(true);
        const material = mesh.material as THREE.Material;
        expect(material.transparent, name).toBe(false);
        expect(material.depthTest, name).toBe(true);
        expect(material.depthWrite, name).toBe(true);
        expect(material.blending, name).toBe(THREE.NormalBlending);
        expect(mesh.renderOrder, name).toBe(0);
        expect(mesh.frustumCulled, name).toBe(true);
        // not a unit quad in clip space: its bounding sphere is a real size in the world and stands where the course is
        mesh.geometry.computeBoundingSphere();
        expect(mesh.geometry.boundingSphere!.radius, name).toBeGreaterThan(1);
        expect(mesh.geometry.boundingSphere!.center.length(), name).toBeGreaterThan(50);
      }
    }
  });

  it('has no text about the visuals and no overlay or screen effect anywhere in the three source files', () => {
    const sources = import.meta.glob('../src/tracks/scenery/synesthesia/ride/{belly,tower,crypt}.ts', { query: '?raw', import: 'default', eager: true });
    const files = Object.entries(sources) as Array<[string, string]>;
    expect(files).toHaveLength(3);
    for (const [file, raw] of files) {
      // without comments: the doc comments say what the code does not do
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/document\.|createElement|innerText|textContent|fillText|CanvasTexture|SpriteMaterial|sprite|Sprite/);
      expect(code, file).not.toMatch(/PostProcessing|passNode|scenePass|renderOutput|fullscreen|ScreenQuad|FullScreenQuad|orthographic/i);
      expect(code, file).not.toMatch(/\b(warning|seizure|epilep|photosensitiv|flashing lights?)\b/i);
      // nothing random at build time (the seeded generator is ctx.rng) and nothing allocated by the clock
      expect(code, file).not.toMatch(/Math\.random|performance\.now|Date\.now/);
    }
  });
});

// ───────────────────────────── 5. the planted-intrusion self check ─────────────────────────────

describe('the independent clearance check', () => {
  it('catches a plank planted in a channel (so a pass above means something) and lets one 26 m up through', () => {
    const q = createTrackSample();
    spline.sampleAt(0, 2650, 0, q);
    const plank = (height: number): THREE.Mesh => {
      const g = new THREE.BufferGeometry();
      const y = q.cy + height;
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        q.cx - 3, y, q.cz, q.cx + 3, y, q.cz, q.cx, y, q.cz - 6,
      ], 3));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      mesh.name = 'plank';
      return mesh;
    };
    expect(intrusions(channels, [plank(6)]).length).toBe(1);
    // (26 m: the plank is level and 6 m long, and the water under its back end climbs a metre and more up the belly drop)
    expect(intrusions(channels, [plank(26)])).toEqual([]);
    // and the check really looks at a lot: tens of thousands of points over the three pieces
    expect(surfacePointsChecked).toBeGreaterThan(50_000);
  });
});

// ───────────────────────────── 6. shader graphs ─────────────────────────────

/** A renderer that is never initialised, stubbed just enough for three's node builders. */
function stubRenderer(webgl: boolean): Any {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {} };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

describe('shader graphs', () => {
  const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
  beforeAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
  });
  afterAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
  });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the three pieces builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const b of [belly, tower, crypt]) {
      for (const m of b.meshes.values()) {
        const material = m.material as THREE.Material;
        if (!seen.has(material.name)) seen.set(material.name, m);
      }
    }
    // the kit's own rim material is shared with the other halls: the ones this file names are the ones it checks by name
    expect([...seen.keys()].filter((n) => n !== 'syn:room:rim' && n !== 'syn:room:rail').sort()).toEqual([
      'syn:belly:heart', 'syn:belly:neon', 'syn:belly:shell', 'syn:crypt:neon', 'syn:crypt:shell', 'syn:crypt:stone',
      'syn:tower:bell', 'syn:tower:glass', 'syn:tower:neon',
    ].sort());
    const renderer = stubRenderer(webgl);
    for (const [name, m] of seen) {
      const problems: string[] = [];
      const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
      const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
      let vertexShader = '';
      try {
        const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
        const builder = new Builder(m, renderer);
        builder.scene = new THREE.Scene();
        builder.camera = new THREE.PerspectiveCamera();
        builder.material = m.material;
        builder.fogNode = null;
        builder.environmentNode = null;
        builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
        renderer._currentRenderContext = builder.renderContext;
        builder.build();
        vertexShader = builder.vertexShader;
        if (!webgl) expect((vertexShader.match(/var<uniform>/g) ?? []).length, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(problems, name).toEqual([]);
      expect(vertexShader.length, name).toBeGreaterThan(200);
    }
  }, T);
});
