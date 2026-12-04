/**
 * Secrets E and F, the Heart Chamber and the Pearl: the rooms (src/tracks/scenery/synesthesia/interiors/heart.ts and pearl.ts).
 *
 * Headless: it measures what the builders put on the real layout's real spline and cannot see anything on screen. The
 * numbers it holds are the fairness contract of the design (docs/tracks/synesthesia-ride-design.md, 5.3) as it touches these two rooms:
 * every ceiling 24 m or more over its water (at rest AND at full contraction of the beat), nothing solid in any channel below 24 m
 * (an independent check, not the kit's own), a lamp row that follows the heart ramp's four steps and never flashes, a pattern or
 * pulse only from SYN_PATTERNS, no overlay or text, a mesh budget small enough to be culled as one room, and every material
 * building to WGSL and GLSL.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  BEAT_S, PHRASE_BEATS, RAMP_PEAK_BEAT, SONG_OFFSET_TICKS, TICKS_PER_BEAT, TICK_HZ, rampLevel, rampStepCount,
} from '../src/core/beatClock';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import {
  FLASH_MIN_ONSET_SPACING_S, LAMP_MAX_HZ, PATTERN_MAX_HZ, PATTERN_TRAVEL_MPS, patternHz, patternIsSafe,
} from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import {
  HEART_BODY, HEART_BODY_SWELL, HEART_FRINGE_H, HEART_FRINGE_S, HEART_FRINGE_U, HEART_LAMP_COUNT, HEART_LAMP_H, HEART_LAMP_OUTSIDE,
  HEART_CEILING_KEEP_M, HEART_EDGE_KEEP_M, HEART_LAMP_OUTSIDE_MAX, HEART_LAMP_PITCH_M, HEART_LAMP_R, HEART_PUSH_M, HEART_RIB_INSET_M, HEART_RIB, HEART_SHELL_S, LAMP_EASE_BEATS, LAMP_EMBER, LAMP_LIT,
  buildHeartInterior, heartCrown, heartLampLevel, heartLampPlaces, heartProfile, heartPush, heartRoofAt, pearlWindowShare,
} from '../src/tracks/scenery/synesthesia/interiors/heart';
import { ROOM_CULL_M, roomOf, roomsOf, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import {
  PEARL_CENTRE_H, PEARL_DOOR_S, PEARL_RADIUS_M, PEARL_RING_RADIUS_M, PEARL_SHELL_S, PEARL_SWELL, buildPearlInterior, pearlLens,
  pearlProfile,
} from '../src/tracks/scenery/synesthesia/interiors/pearl';
import { SYN_PATTERNS, synShared, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';

const T = 240_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

// ───────────────────────────── the two rooms, built ─────────────────────────────

interface Built {
  parts: ReturnType<typeof createBuildContext>;
  shared: SynShared;
  heart: RoomInfo;
  pearl: RoomInfo;
  meshes: Map<string, THREE.Mesh>;
}

function build(quality: QualityPreset): Built {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const shared = synShared(parts.ctx);
  const rooms = roomsOf(layout, spline);
  const heart = rooms.find((r) => r.key === 'heart')!;
  const pearl = rooms.find((r) => r.key === 'pearl')!;
  buildHeartInterior(parts.ctx, shared, heart);
  buildPearlInterior(parts.ctx, shared, pearl);
  const meshes = new Map<string, THREE.Mesh>();
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) meshes.set(mesh.name, mesh);
  });
  return { parts, shared, heart, pearl, meshes };
}

let high: Built;
beforeAll(() => {
  high = build('high');
}, T);
afterAll(() => {
  high.parts.dynamics.forEach((d) => d.dispose());
});

const mesh = (name: string): THREE.Mesh => {
  const m = high.meshes.get(name);
  if (!m) throw new Error(`no mesh ${name}; have ${[...high.meshes.keys()].join(', ')}`);
  return m;
};

const triangles = (m: THREE.Mesh): number => (m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3;

const HEART_MESHES = [
  'syn:room:heart:wall', 'syn:room:heart:wall:rims', 'syn:room:heart:wall:ribs', 'syn:room:heart:rib', 'syn:room:heart:lamps',
  'syn:room:heart:muscle', 'syn:room:heart:arteries', 'syn:room:heart:exit',
];
const PEARL_MESHES = ['syn:room:pearl:hall', 'syn:room:pearl:hall:rims', 'syn:room:pearl:hall:ribs', 'syn:room:pearl:pearl', 'syn:room:pearl:rings'];

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
}

/**
 * The rule of the course, written again from the spline (not from synKit's Clearance, which the builders themselves use): a point
 * over any channel's water footprint is an intrusion when it is 0.1 to 23.8 m above that channel's water there.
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
      if (Math.abs(dx * c.tx + dz * c.tz) > 1.0) continue;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(u) > c.hw - 0.1) continue;
      const above = y - (c.y + u * c.bank + (dx * c.tx + dz * c.tz) * c.ty);
      if (above > 0.1 && above < 23.8) return above;
    }
    return null;
  }
}

/** Vertices plus a lattice over big triangles (so a long face cannot cut a channel between its corners). */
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

/** World position of vertex i of a mesh (a swelling mesh is checked at its swollen size by the callers that need it). */
const vertex = (m: THREE.Mesh, i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute('position'), i);

/**
 * The lowest ceiling over the water of a shell mesh, m: its lowest vertex that is over the channel (|u| <= half width) and
 * is not the foot under the water's edge. `sOf` gives the route distance a vertex was built at.
 */
function lowestCeiling(m: THREE.Mesh, branch: number, sOf: (i: number) => number): number {
  let ceiling = Infinity;
  for (let i = 0; i < m.geometry.getAttribute('position').count; i++) {
    const a = across(branch, sOf(i), vertex(m, i));
    const over = a.dh - a.u * a.bank;
    if (Math.abs(a.u) <= a.hw && over > 3) ceiling = Math.min(ceiling, over);
  }
  return ceiling;
}

/** Lateral offset (m, + right) and height over the centre line of the branch's route at distance `s`. */
function across(branch: number, s: number, p: THREE.Vector3): { u: number; dh: number; hw: number; bank: number } {
  const q = createTrackSample();
  spline.sampleAt(branch, s, 0, q);
  return { u: (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz, dh: p.y - q.cy, hw: q.halfWidth, bank: q.bankTan };
}

// ───────────────────────────── 1. the rooms the layout has ─────────────────────────────

describe('the two rooms in the layout', () => {
  it('E is the beat-locked Heart Chamber on the main loop; F is the Pearl, nested inside it', () => {
    expect(high.heart).toMatchObject({ key: 'heart', letter: 'E', hiding: 'beat', parent: 0, catastrophe: null });
    expect(high.pearl).toMatchObject({ key: 'pearl', letter: 'F', hiding: 'nested', parent: high.heart.branch, catastrophe: null });
    expect(roomOf(high.parts.ctx, 'heart')?.branch).toBe(high.heart.branch);
  });

  it('the Pearl doorway this file dresses is the one the layout has, in the Chamber\'s own distance', () => {
    expect([...PEARL_DOOR_S, 1]).toEqual([...high.pearl.door]);
    expect(layout.branches[high.pearl.branch]!.doorway).toEqual({ s0: PEARL_DOOR_S[0], s1: PEARL_DOOR_S[1], side: 1 });
    expect(layout.branches[high.pearl.branch]!.secret?.parent).toBe(high.heart.branch);
  });

  it('is registered under the names the interior registry imports', () => {
    const files = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/index.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(files)[0] as string;
    expect(source).toMatch(/import \{ buildHeartInterior \} from '\.\/heart'/);
    expect(source).toMatch(/import \{ buildPearlInterior \} from '\.\/pearl'/);
    expect(source).toMatch(/heart: buildHeartInterior/);
    expect(source).toMatch(/pearl: buildPearlInterior/);
  });

  it('is built from the layout: its numbers still describe the route they stand on', () => {
    const heartLength = spline.length(high.heart.branch);
    expect(HEART_SHELL_S[1]).toBeLessThan(heartLength);
    expect(HEART_RIB.s).toBeLessThan(HEART_SHELL_S[0]);
    // the rib and the lamp row stand over the ledge: the ledge's mouth is inside the doorway of the main loop's wall
    const mouth = layout.branches[high.heart.branch]!.doorway!;
    for (const [s] of heartLampPlaces()) {
      const main = spline.mainSAt(high.heart.branch, s);
      expect(main, `lamp at route s ${s}`).toBeGreaterThanOrEqual(mouth.s0);
      expect(main).toBeLessThanOrEqual(mouth.s1);
    }
  });
});

// ───────────────────────────── 2. the rib and the lamp row ─────────────────────────────

describe('the rib and the lamp row at the mouth', () => {
  it('a great rib grows from beyond the right wall of the ledge, from under the water, and curls over it', () => {
    const rib = mesh('syn:room:heart:rib');
    const pos = rib.geometry.getAttribute('position');
    const tag = rib.geometry.getAttribute('aTag');
    const q = createTrackSample();
    spline.sampleAt(high.heart.branch, HEART_RIB.s, 0, q);
    let lowest = Infinity;
    let lowestU = 0;
    let highest = -Infinity;
    let innermost = Infinity;
    let count = 0;
    for (let i = 0; i < pos.count; i++) {
      if (tag.getX(i) !== HEART_RIB.s) continue;
      count++;
      const a = across(high.heart.branch, HEART_RIB.s, vertex(rib, i));
      if (a.dh < lowest) { lowest = a.dh; lowestU = a.u; }
      highest = Math.max(highest, a.dh);
      innermost = Math.min(innermost, a.u);
    }
    // ten risers and a curl and a tip, six sides each
    expect(count).toBeGreaterThan(25 * 6);
    // it grows from under the water on the OUTSIDE of the right edge ...
    expect(lowest).toBeLessThan(-2);
    expect(lowestU).toBeGreaterThan(q.halfWidth + 1.5);
    // ... climbs the wall, curls in over the lane and its tip hangs over the middle, 24 m or more over the water
    expect(highest).toBeGreaterThan(HEART_RIB.straight + HEART_RIB.curl - 2);
    expect(innermost).toBeLessThan(0);
  });

  it('four lamps stand 16 m apart (the registered lamp row) just outside the right edge of the ledge, on posts from the water', () => {
    const lamps = mesh('syn:room:heart:lamps');
    const pos = lamps.geometry.getAttribute('position');
    const tag = lamps.geometry.getAttribute('aLamp');
    const sums = Array.from({ length: HEART_LAMP_COUNT }, () => new THREE.Vector3());
    const counts = new Array<number>(HEART_LAMP_COUNT).fill(0);
    for (let i = 0; i < pos.count; i++) {
      const k = tag.getX(i);
      sums[k]!.add(vertex(lamps, i));
      counts[k]!++;
    }
    expect(counts.every((c) => c > 0)).toBe(true);
    expect(HEART_LAMP_PITCH_M).toBe(SYN_PATTERNS.lampRow.periodM);
    const q = createTrackSample();
    const along: number[] = [];
    sums.forEach((sum, k) => {
      const c = sum.clone().divideScalar(counts[k]!);
      // the distance of the lamp along the route, found from where it stands
      let best = 0;
      let bestD = Infinity;
      for (let s = 0; s <= 80; s += 0.25) {
        spline.sampleAt(high.heart.branch, s, 0, q);
        const d = Math.hypot(q.cx - c.x, q.cz - c.z);
        if (d < bestD) { bestD = d; best = s; }
      }
      along.push(best);
      const a = across(high.heart.branch, best, c);
      expect(a.u - a.hw, `lamp ${k} beside the right edge, outside the water`).toBeGreaterThanOrEqual(HEART_LAMP_OUTSIDE - 0.3);
      expect(a.u - a.hw, `lamp ${k} beside the right edge, near it`).toBeLessThanOrEqual(HEART_LAMP_OUTSIDE_MAX + 0.3);
      expect(a.dh, `lamp ${k} over the water`).toBeCloseTo(HEART_LAMP_H, 0);
      // outside every channel by the lamp's own radius (the kit's index: a second opinion beside the independent check below)
      for (let i = 0; i < pos.count; i++) {
        if (tag.getX(i) !== k) continue;
        const p = vertex(lamps, i);
        expect(high.shared.clear.blocked(p.x, p.y, p.z, 0), `lamp ${k} vertex ${i}`).toBe(false);
      }
    });
    // each lamp is 16 m (along the lane) after the one before it
    for (let k = 1; k < along.length; k++) expect(Math.abs(along[k]! - along[k - 1]! - HEART_LAMP_PITCH_M), `pitch ${k}`).toBeLessThanOrEqual(1.5);
    expect(HEART_LAMP_R).toBeLessThan(1);
  });

  it('each stands on a post that reaches down under the water, so none floats', () => {
    const rib = mesh('syn:room:heart:rib');
    const pos = rib.geometry.getAttribute('position');
    const tag = rib.geometry.getAttribute('aTag');
    for (const [s] of heartLampPlaces()) {
      let lowest = Infinity;
      let highest = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (tag.getX(i) !== s) continue;
        const a = across(high.heart.branch, s, vertex(rib, i));
        lowest = Math.min(lowest, a.dh);
        highest = Math.max(highest, a.dh);
      }
      expect(lowest, `post at s ${s}`).toBeLessThan(-2);
      expect(highest, `post at s ${s}`).toBeGreaterThan(HEART_LAMP_H - HEART_LAMP_R);
      expect(highest, `post at s ${s}`).toBeLessThan(HEART_LAMP_H);
    }
  });
});

describe('the lamps follow the heart ramp, on the beat, slowly', () => {
  const tickOf = (beat: number): number => beat * TICKS_PER_BEAT + SONG_OFFSET_TICKS;
  const timeAt = (beat: number): number => tickOf(beat) / TICK_HZ;
  const lit = (beat: number): number => Array.from({ length: HEART_LAMP_COUNT }, (_, k) => k).filter((k) => heartLampLevel(beat, k) > 0.5).length;

  it('light one by one on the four step beats of the ramp, 5, 6, 7 and 8', () => {
    for (let k = 0; k < HEART_LAMP_COUNT; k++) {
      expect(heartLampLevel(5 + k - LAMP_EASE_BEATS / 2 - 0.01, k), `lamp ${k} before its ease`).toBe(0);
      expect(heartLampLevel(5 + k + LAMP_EASE_BEATS / 2, k), `lamp ${k} at the end of its ease`).toBe(1);
      expect(heartLampLevel(5 + k, k), `lamp ${k} half lit on the beat of its ramp step`).toBeCloseTo(0.5, 5);
    }
    // the count of lit lamps on each beat is the count of ramp steps struck (core/beatClock rampStepCount)
    for (const beat of [5.9, 6.9, 7.9, 8.9]) {
      expect(lit(beat), `beat ${beat}`).toBe(rampStepCount(timeAt(beat)));
    }
    expect([5.9, 6.9, 7.9, 8.9].map(lit)).toEqual([1, 2, 3, 4]);
  });

  it('are all dark while the ramp lies at rest and all lit while it stands up', () => {
    // (the first lamp starts its ease half an ease, 0.35 beat or 0.14 s, before the ramp's first step on beat 5)
    for (let b = 2.05; b < 5 - LAMP_EASE_BEATS / 2; b += 0.05) {
      expect(rampLevel(timeAt(b)), `ramp at ${b}`).toBe(0);
      for (let k = 0; k < HEART_LAMP_COUNT; k++) expect(heartLampLevel(b, k), `lamp ${k} at ${b}`).toBe(0);
    }
    // the last lamp is fully lit as the ramp reaches its peak
    expect(5 + 3 + LAMP_EASE_BEATS / 2).toBeLessThanOrEqual(RAMP_PEAK_BEAT + 0.1);
    for (let b = RAMP_PEAK_BEAT + 0.1; b < PHRASE_BEATS; b += 0.05) {
      expect(rampLevel(timeAt(b)), `ramp at ${b}`).toBeGreaterThan(0.85);
      for (let k = 0; k < HEART_LAMP_COUNT; k++) expect(heartLampLevel(b, k), `lamp ${k} at ${b}`).toBe(1);
    }
  });

  it('go out last-first as the ramp falls, and the phrase wraps without a jump', () => {
    for (let k = 0; k < HEART_LAMP_COUNT - 1; k++) {
      let mine = 0;
      let next = 0;
      for (let b = 0; b < 2; b += 0.01) {
        if (heartLampLevel(b, k) < 0.5) { mine = b; break; }
      }
      for (let b = 0; b < 2; b += 0.01) {
        if (heartLampLevel(b, k + 1) < 0.5) { next = b; break; }
      }
      expect(next, `lamp ${k + 1} goes out before lamp ${k}`).toBeLessThan(mine);
    }
    for (let k = 0; k < HEART_LAMP_COUNT; k++) {
      expect(heartLampLevel(PHRASE_BEATS - 1e-6, k)).toBeCloseTo(heartLampLevel(0, k), 6);
      expect(heartLampLevel(-0.2, k)).toBeCloseTo(heartLampLevel(PHRASE_BEATS - 0.2, k), 12);
    }
  });

  it('never flash: at most 0.05 of a lamp\'s light a sim tick, onsets a beat apart, a pulse a phrase', () => {
    for (let k = 0; k < HEART_LAMP_COUNT; k++) {
      let worst = 0;
      let previous = heartLampLevel(0, k);
      for (let tick = 1; tick <= PHRASE_BEATS * TICKS_PER_BEAT; tick++) {
        const level = heartLampLevel(tick / TICKS_PER_BEAT, k);
        worst = Math.max(worst, Math.abs(level - previous));
        previous = level;
      }
      expect(worst, `lamp ${k}`).toBeLessThanOrEqual(0.05);
    }
    // consecutive lamps come on one beat (0.4 s) apart, as far apart as the flash governor lets two onsets be
    expect(BEAT_S).toBeGreaterThanOrEqual(FLASH_MIN_ONSET_SPACING_S);
    // and each lamp rises once and falls once per 16-beat phrase: far under the lamp limit
    expect(1 / (PHRASE_BEATS * BEAT_S)).toBeLessThan(LAMP_MAX_HZ);
    expect(LAMP_EMBER).toBeLessThan(LAMP_LIT);
    expect(LAMP_EMBER).toBeGreaterThan(0);
    // a lit lamp is at most as bright as the accent class's own ceiling (neonNode holds it there)
    expect(LAMP_LIT).toBeLessThanOrEqual(1);
  });
});

// ───────────────────────────── 3. the heart room ─────────────────────────────

describe('the heart room', () => {
  it('has a painted shell, lit rims and ribs; the ceiling is 24 m or more over the water everywhere', () => {
    const wall = mesh('syn:room:heart:wall');
    expect(triangles(wall)).toBeGreaterThan(500);
    expect(triangles(mesh('syn:room:heart:wall:rims'))).toBeGreaterThan(20);
    expect(triangles(mesh('syn:room:heart:wall:ribs'))).toBeGreaterThan(20);
    const aShell = wall.geometry.getAttribute('aShell');
    expect(lowestCeiling(wall, high.heart.branch, (i) => aShell.getY(i))).toBeGreaterThanOrEqual(24.9);
  });

  it('is crimson and tall: a crown of 50 m over the water in the middle, lower at the mouth and the exit', () => {
    expect(heartCrown(96)).toBeCloseTo(50, 6);
    expect(heartCrown(HEART_SHELL_S[0])).toBeLessThan(36);
    expect(heartCrown(HEART_SHELL_S[1])).toBeLessThan(36);
    expect(heartProfile(96).crownH).toBe(heartCrown(96));
    expect(heartProfile(96).wallGap!).toBeGreaterThan(heartProfile(HEART_SHELL_S[0]).wallGap!);
  });

  it('contracts on the kick: the walls and ribs move in by up to 1.8 m, never into the 24 m rule or nearer the water than 2 m', () => {
    let biggest = 0;
    for (const name of ['syn:room:heart:wall', 'syn:room:heart:wall:ribs']) {
      const m = mesh(name);
      const push = m.geometry.getAttribute('aPush');
      expect(push, `${name} carries its move`).toBeDefined();
      const key = name.endsWith('ribs') ? 'aNeon' : 'aShell';
      const at = m.geometry.getAttribute(key);
      // a rib hugs its wall 1.1 m in front of it, so it may keep that much less from the edge
      const keep = HEART_EDGE_KEEP_M - (key === 'aNeon' ? HEART_RIB_INSET_M : 0);
      for (let i = 0; i < push.count; i++) {
        const move = new THREE.Vector3(push.getX(i), push.getY(i), push.getZ(i));
        biggest = Math.max(biggest, move.length());
        expect(move.length()).toBeLessThanOrEqual(HEART_PUSH_M + 1e-5);
        const s = key === 'aNeon' ? at.getX(i) : at.getY(i);
        const p = vertex(m, i);
        const before = across(high.heart.branch, s, p);
        const after = across(high.heart.branch, s, p.clone().add(move));
        if (Math.abs(after.u) <= after.hw + 0.2) {
          // it ends over the water: the ceiling there is 24.5 m or more up (or where it was, for a vertex lower than that)
          const over = after.dh - Math.max(-after.hw, Math.min(after.hw, after.u)) * after.bank;
          expect(over, `${name} vertex ${i} over the water at full contraction`).toBeGreaterThanOrEqual(
            Math.min(HEART_CEILING_KEEP_M, before.dh - Math.max(-before.hw, Math.min(before.hw, before.u)) * before.bank) - 1e-4,
          );
        } else {
          // beside it: never nearer to the water's edge than 2 m (a vertex that was nearer than that does not move toward it)
          expect(Math.abs(after.u) - after.hw, `${name} vertex ${i} beside the water at full contraction`).toBeGreaterThanOrEqual(
            Math.min(keep, Math.abs(before.u) - before.hw) - 1e-4,
          );
        }
        // it goes toward the room's middle, never away from it
        if (Math.abs(before.u) > 1) expect((after.u - before.u) * Math.sign(before.u), `${name} ${i} direction`).toBeLessThanOrEqual(1e-5);
      }
    }
    expect(biggest).toBeGreaterThan(1.2);
  });

  it('the ribs go in and out WITH the wall behind them: each rib vertex moves as the wall vertex nearest it does', () => {
    const wall = mesh('syn:room:heart:wall');
    const ribs = mesh('syn:room:heart:wall:ribs');
    const wallPush = wall.geometry.getAttribute('aPush');
    const ribPush = ribs.geometry.getAttribute('aPush');
    const wallPos = wall.geometry.getAttribute('position');
    const ribPos = ribs.geometry.getAttribute('position');
    let moving = 0;
    let following = 0;
    for (let i = 0; i < ribPos.count; i++) {
      const mine = new THREE.Vector3(ribPush.getX(i), ribPush.getY(i), ribPush.getZ(i));
      if (mine.length() < 0.3) continue;
      moving++;
      let best = Infinity;
      let nearest = new THREE.Vector3();
      for (let j = 0; j < wallPos.count; j++) {
        const d = vertex(ribs, i).distanceTo(vertex(wall, j));
        if (d < best) { best = d; nearest = new THREE.Vector3(wallPush.getX(j), wallPush.getY(j), wallPush.getZ(j)); }
      }
      if (best < 5 && mine.distanceTo(nearest) < 0.8) following++;
    }
    expect(moving, 'rib vertices that move').toBeGreaterThan(10);
    expect(following / moving, 'share of them that move with their wall').toBeGreaterThanOrEqual(0.9);
  });

  it('keeps the water\'s foot still, and fades the move out at both ends of the shell', () => {
    const wall = mesh('syn:room:heart:wall');
    const push = wall.geometry.getAttribute('aPush');
    const aShell = wall.geometry.getAttribute('aShell');
    let feet = 0;
    let ends = 0;
    for (let i = 0; i < push.count; i++) {
      const a = across(high.heart.branch, aShell.getY(i), vertex(wall, i));
      const move = Math.hypot(push.getX(i), push.getY(i), push.getZ(i));
      if (a.dh - Math.max(-a.hw, Math.min(a.hw, a.u)) * a.bank < 2) { feet++; expect(move).toBe(0); }
      const s = aShell.getY(i);
      if (s < HEART_SHELL_S[0] + 1 || s > HEART_SHELL_S[1] - 1) { ends++; expect(move).toBeLessThan(0.05); }
    }
    expect(feet).toBeGreaterThan(10);
    expect(ends).toBeGreaterThan(5);
  });

  it('is a function the shader rides only by the course\'s beat swell: the rest pose is the clear pose', () => {
    // heartPush is the CPU twin of what the vertex shader adds (aPush x courseBeat, 0..1): at swell 0 nothing moves
    const q = createTrackSample();
    spline.sampleAt(high.heart.branch, 96, 0, q);
    const out: [number, number, number] = [9, 9, 9];
    heartPush(q, [q.cx - q.rx * 20.5, q.cy + 20, q.cz - q.rz * 20.5], 96, out);
    expect(Math.hypot(out[0], out[1], out[2])).toBeGreaterThan(1);
    expect(Math.hypot(out[0], out[1], out[2])).toBeLessThanOrEqual(HEART_PUSH_M + 1e-9);
    heartPush(q, [q.cx - q.rx * 20.5, q.cy - 1, q.cz - q.rz * 20.5], 96, out);
    expect(Math.hypot(out[0], out[1], out[2])).toBe(0);
    // the right wall inside the Pearl's window is dead
    heartPush(q, [q.cx + q.rx * 20.5, q.cy + 20, q.cz + q.rz * 20.5], 96, out);
    expect(Math.hypot(out[0], out[1], out[2])).toBe(0);
  });
});

describe('the dead surface that is the Pearl\'s way in', () => {
  it('a stretch of the right wall along the Pearl doorway does not breathe and is nacre; the rest does and is not', () => {
    const wall = mesh('syn:room:heart:wall');
    const fake = wall.geometry.getAttribute('aFake');
    const push = wall.geometry.getAttribute('aPush');
    const aShell = wall.geometry.getAttribute('aShell');
    let dead = 0;
    let alive = 0;
    for (let i = 0; i < fake.count; i++) {
      const s = aShell.getY(i);
      const a = across(high.heart.branch, s, vertex(wall, i));
      const move = Math.hypot(push.getX(i), push.getY(i), push.getZ(i));
      expect(fake.getX(i)).toBeCloseTo(pearlWindowShare(s, a.u, a.hw), 4);
      if (fake.getX(i) > 0.99) {
        dead++;
        expect(move, `window vertex ${i} must not move`).toBeLessThan(0.03);
        expect(a.u, 'the right wall').toBeGreaterThan(0);
        expect(s).toBeGreaterThanOrEqual(PEARL_DOOR_S[0] - 8);
        expect(s).toBeLessThanOrEqual(PEARL_DOOR_S[1] + 8);
      } else if (fake.getX(i) === 0 && move > 1) {
        alive++;
      }
    }
    expect(dead, 'vertices of the window wall').toBeGreaterThan(8);
    expect(alive, 'vertices that breathe').toBeGreaterThan(50);
  });

  it('the window is the doorway of the Pearl, on the right, faded over a few metres', () => {
    expect(pearlWindowShare(80, 12, 15)).toBe(1);
    expect(pearlWindowShare(80, -12, 15)).toBe(0);
    expect(pearlWindowShare(20, 12, 15)).toBe(0);
    expect(pearlWindowShare(150, 12, 15)).toBe(0);
    expect(pearlWindowShare(PEARL_DOOR_S[0] - 8, 12, 15)).toBe(0);
  });
});

describe('the heart and its arteries', () => {
  it('a 13 m organ hangs at the middle of the room, 26 m or more over the water even swollen, well under the roof', () => {
    const body = mesh('syn:room:heart:muscle');
    body.geometry.computeBoundingBox();
    const box = body.geometry.boundingBox!;
    const size = box.getSize(new THREE.Vector3());
    expect(Math.max(size.x, size.z)).toBeGreaterThan(11);
    expect(Math.max(size.x, size.z)).toBeLessThan(17);
    expect(size.y).toBeGreaterThan(11);
    expect(size.y).toBeLessThan(15);
    const q = createTrackSample();
    spline.sampleAt(high.heart.branch, HEART_BODY.s, 0, q);
    const centre = box.getCenter(new THREE.Vector3());
    // swollen: grows about the centre by HEART_BODY_SWELL
    const foot = centre.y - (centre.y - box.min.y) * (1 + HEART_BODY_SWELL) - q.cy;
    expect(foot).toBeGreaterThanOrEqual(25);
    const top = centre.y + (box.max.y - centre.y) * (1 + HEART_BODY_SWELL) - q.cy;
    expect(top).toBeLessThan(heartCrown(HEART_BODY.s) - 6);
    // in the middle of the lane: within a few metres of the route's centre line
    expect(Math.hypot(centre.x - q.cx, centre.z - q.cz)).toBeLessThan(HEART_BODY.radius);
  });

  it('is under the roof of the shell by at least 5 m, straight up (a ray from its middle)', () => {
    const body = mesh('syn:room:heart:muscle');
    const centre = body.geometry.boundingBox!.getCenter(new THREE.Vector3());
    const hits = new THREE.Raycaster(centre, new THREE.Vector3(0, 1, 0)).intersectObject(mesh('syn:room:heart:wall'), false);
    expect(hits.length, 'a roof over the heart').toBeGreaterThan(0);
    const reach = HEART_BODY.radius * 1.07 * (1 + HEART_BODY_SWELL);
    expect(hits[0]!.distance - reach, 'roof clearance over a swollen heart').toBeGreaterThanOrEqual(5);
  });

  it('hangs on five arteries that end a hand past the roof', () => {
    const arteries = mesh('syn:room:heart:arteries');
    // five tubes of ten rings of six
    expect(arteries.geometry.getAttribute('position').count).toBe(5 * 10 * 6);
    const q = createTrackSample();
    for (let k = 0; k < 5; k++) {
      // the last ring of the tube: its middle, over the water at the station it stands at (the chamber's floor is not level)
      const end = new THREE.Vector3();
      for (let i = 54; i < 60; i++) end.add(vertex(arteries, k * 60 + i));
      end.divideScalar(6);
      let near = Infinity;
      let s = 0;
      for (let t = 0; t <= spline.length(high.heart.branch); t += 0.5) {
        spline.sampleAt(high.heart.branch, t, 0, q);
        const d = Math.hypot(end.x - q.cx, end.z - q.cz);
        if (d < near) { near = d; s = t; }
      }
      spline.sampleAt(high.heart.branch, s, 0, q);
      const past = end.y - q.cy - heartCrown(s);
      expect(past, `artery ${k} at s ${s.toFixed(0)}`).toBeGreaterThan(-1);
      expect(past, `artery ${k} at s ${s.toFixed(0)}`).toBeLessThan(3);
    }
  });
});

describe('the flank exit', () => {
  it('three rows of five gold strands hang from the roof, 26.5 m over the water at their tips', () => {
    const exit = mesh('syn:room:heart:exit');
    const pos = exit.geometry.getAttribute('position');
    const tag = exit.geometry.getAttribute('aTag');
    expect(pos.count).toBe(HEART_FRINGE_S.length * HEART_FRINGE_U.length * 3 * 6);
    const neon = exit.geometry.getAttribute('aNeon');
    let lowest = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const a = across(high.heart.branch, tag.getX(i), vertex(exit, i));
      lowest = Math.min(lowest, a.dh - a.u * a.bank);
      expect(neon.getZ(i)).toBeCloseTo(0.08, 6);
    }
    // radius 0.12 at the tip
    expect(lowest).toBeGreaterThanOrEqual(HEART_FRINGE_H - 0.15);
  });

  it('the roof height it hangs from follows the arch of the shell', () => {
    for (const s of HEART_FRINGE_S) {
      const middle = heartRoofAt(spline, high.heart.branch, s, 0);
      expect(middle).toBeCloseTo(heartCrown(s), 0);
      expect(heartRoofAt(spline, high.heart.branch, s, 9)).toBeLessThan(middle);
      expect(heartRoofAt(spline, high.heart.branch, s, 9)).toBeGreaterThan(HEART_FRINGE_H + 1);
    }
  });
});

// ───────────────────────────── 4. the Pearl ─────────────────────────────

describe('the oyster hall and the pearl', () => {
  it('the hall is a ribbed nacre shell, tall in the middle, every ceiling 24 m or more over its water', () => {
    const hall = mesh('syn:room:pearl:hall');
    expect((hall.material as THREE.Material).name).toBe('syn:room:pearl:hall');
    expect(triangles(hall)).toBeGreaterThan(400);
    expect(triangles(mesh('syn:room:pearl:hall:rims'))).toBeGreaterThan(20);
    expect(triangles(mesh('syn:room:pearl:hall:ribs'))).toBeGreaterThan(20);
    const aShell = hall.geometry.getAttribute('aShell');
    expect(lowestCeiling(hall, high.pearl.branch, (i) => aShell.getY(i))).toBeGreaterThanOrEqual(24.9);
    expect(pearlProfile(150).crownH).toBe(56);
    expect(pearlProfile(PEARL_SHELL_S[0]).crownH!).toBeLessThan(42);
  });

  it('the pearl is a 10 m sphere, nacre, 25 m or more over the lens\' water, in the middle between the two lanes', () => {
    const pearl = mesh('syn:room:pearl:pearl');
    pearl.geometry.computeBoundingBox();
    const box = pearl.geometry.boundingBox!;
    const size = box.getSize(new THREE.Vector3());
    for (const d of [size.x, size.y, size.z]) expect(d).toBeCloseTo(2 * PEARL_RADIUS_M, 0);
    expect(2 * PEARL_RADIUS_M).toBe(10);
    const centre = box.getCenter(new THREE.Vector3());
    const lens = pearlLens(spline, high.heart.branch, high.pearl.branch);
    expect(centre.x).toBeCloseTo(lens.x, 3);
    expect(centre.z).toBeCloseTo(lens.z, 3);
    expect(centre.y - lens.y).toBeCloseTo(PEARL_CENTRE_H, 3);
    // the middle of the widest part: both lanes are well away, and it is the widest part of the lens
    expect(lens.separation).toBeGreaterThan(24);
    const hq = createTrackSample();
    const pq = createTrackSample();
    spline.sampleAt(high.heart.branch, lens.heartS, 0, hq);
    spline.sampleAt(high.pearl.branch, lens.pearlS, 0, pq);
    expect(Math.hypot(centre.x - hq.cx, centre.z - hq.cz)).toBeGreaterThan(8);
    expect(Math.hypot(centre.x - pq.cx, centre.z - pq.cz)).toBeGreaterThan(8);
    // 25 m or more over the water of EVERY channel it hangs over (the 24 m rule with a metre to spare)
    const foot = centre.y - PEARL_RADIUS_M * (1 + PEARL_SWELL);
    expect(foot - hq.cy).toBeGreaterThanOrEqual(25);
    expect(foot - pq.cy).toBeGreaterThanOrEqual(25);
    expect(PEARL_CENTRE_H - PEARL_RADIUS_M * (1 + PEARL_SWELL)).toBeGreaterThanOrEqual(25);
  });

  it('hangs well under the roof of the two shells it stands between', () => {
    const pearl = mesh('syn:room:pearl:pearl');
    const centre = pearl.geometry.boundingBox!.getCenter(new THREE.Vector3());
    const roofs = [mesh('syn:room:heart:wall'), mesh('syn:room:pearl:hall')];
    const hits = new THREE.Raycaster(centre, new THREE.Vector3(0, 1, 0)).intersectObjects(roofs, false);
    expect(hits.length, 'a roof over the pearl').toBeGreaterThan(0);
    expect(hits[0]!.distance - PEARL_RADIUS_M * (1 + PEARL_SWELL), 'roof clearance over the pearl').toBeGreaterThanOrEqual(2.5);
  });

  it('two orbit rings hold it, wider than it and clear of every channel', () => {
    const rings = mesh('syn:room:pearl:rings');
    rings.geometry.computeBoundingBox();
    const size = rings.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(Math.max(size.x, size.z)).toBeGreaterThan(2 * PEARL_RING_RADIUS_M - 1);
    // two rings of 64 x 0.85 + 1 points of six (the quality's own count)
    expect(rings.geometry.getAttribute('position').count % 6).toBe(0);
    expect(rings.geometry.getAttribute('position').count).toBeGreaterThan(2 * 40 * 6);
  });

  it('the lens is where the Pearl bulges farthest from the Chamber', () => {
    const lens = pearlLens(spline, high.heart.branch, high.pearl.branch);
    const hq = createTrackSample();
    const pq = createTrackSample();
    spline.sampleAt(high.pearl.branch, lens.pearlS, 0, pq);
    let near = Infinity;
    for (let t = 0; t <= spline.length(high.heart.branch); t += 1) {
      spline.sampleAt(high.heart.branch, t, 0, hq);
      near = Math.min(near, Math.hypot(hq.cx - pq.cx, hq.cz - pq.cz));
    }
    expect(near).toBeCloseTo(lens.separation, 0);
    for (let s = 30; s < spline.length(high.pearl.branch) - 30; s += 6) {
      spline.sampleAt(high.pearl.branch, s, 0, pq);
      let d = Infinity;
      for (let t = 0; t <= spline.length(high.heart.branch); t += 2) {
        spline.sampleAt(high.heart.branch, t, 0, hq);
        d = Math.min(d, Math.hypot(hq.cx - pq.cx, hq.cz - pq.cz));
      }
      expect(d).toBeLessThanOrEqual(lens.separation + 2.5);
    }
  });
});

// ───────────────────────────── 5. the owner's rules ─────────────────────────────

describe('the rules of the course hold in both rooms', () => {
  const channels = new Channels();

  it('the checker itself catches something planted in a channel, and lets what stands 30 m over one go', () => {
    const q = createTrackSample();
    for (const branch of [high.heart.branch, high.pearl.branch]) {
      let planted = 0;
      for (let s = 20; s < spline.length(branch) - 20; s += 17) {
        spline.sampleAt(branch, s, 3, q);
        const x = q.cx + q.rx * 3;
        const z = q.cz + q.rz * 3;
        expect(channels.intrusion(x, q.y + 5, z), `branch ${branch} s ${s}`).not.toBeNull();
        expect(channels.intrusion(x, q.y + 30, z), `branch ${branch} s ${s} high up`).toBeNull();
        planted++;
      }
      expect(planted).toBeGreaterThan(5);
    }
  });

  it.each(['ultra', 'high', 'low'] as QualityPreset[])('%s: nothing solid in any channel below 24 m over its water, at rest and at full contraction', (quality) => {
    const built = quality === 'high' ? high : build(quality);
    let checked = 0;
    const bad: string[] = [];
    for (const [name, m] of built.meshes) {
      for (const contracted of [false, true]) {
        const shift = contracted ? pushOf(m) : null;
        if (contracted && !shift) continue;
        forSurfacePoints(m.geometry, shift, (x, y, z) => {
          checked++;
          const above = channels.intrusion(x, y, z);
          if (above !== null && !bad.some((b) => b.startsWith(name))) bad.push(`${name}${contracted ? ' (contracted)' : ''} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
        });
      }
    }
    expect(checked).toBeGreaterThan(6000);
    expect(bad).toEqual([]);
    if (built !== high) built.parts.dynamics.forEach((d) => d.dispose());
  }, T);

  it('the swollen heart and pearl stay clear too (their size grows about their middles)', () => {
    for (const [name, swell] of [['syn:room:heart:muscle', HEART_BODY_SWELL], ['syn:room:pearl:pearl', PEARL_SWELL]] as const) {
      const m = mesh(name);
      const centre = m.geometry.boundingBox!.getCenter(new THREE.Vector3());
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) {
        const p = vertex(m, i);
        const grown = centre.clone().add(p.sub(centre).multiplyScalar(1 + swell));
        expect(channels.intrusion(grown.x, grown.y, grown.z), `${name} vertex ${i}`).toBeNull();
      }
    }
  });

  it('adds nothing that is a screen overlay, a filter, text or a warning, and nothing that strobes', () => {
    for (const [name, m] of high.meshes) {
      const material = m.material as THREE.Material;
      expect(name.startsWith('syn:room:heart:') || name.startsWith('syn:room:pearl:'), name).toBe(true);
      expect(material.name.startsWith('syn:room:'), `${name} material ${material.name}`).toBe(true);
      expect(material.transparent, `${name} is opaque`).toBe(false);
      expect(material.blending, `${name} does not blend`).toBe(THREE.NormalBlending);
      expect(m.frustumCulled, `${name} is culled with the view`).toBe(true);
      expect(m.parent, `${name} is in the world`).toBe(high.parts.root);
      expect(m.geometry.boundingSphere!.radius, `${name} is local`).toBeLessThan(260);
    }
    // nothing is attached to the camera or the HUD, and the course's one beat swell is the only motion
    const sources = import.meta.glob(
      ['../src/tracks/scenery/synesthesia/interiors/heart.ts', '../src/tracks/scenery/synesthesia/interiors/pearl.ts'],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, source] of Object.entries(sources)) {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const forbidden of [
        /\buBeatImpulse\b/, /\bu(Bass|Mids|Highs|Bands)\b/, /\bSprite\b/, /\bCanvasTexture\b/, /\bTextGeometry\b/, /Math\.random/,
        /document\./, /innerHTML/, /\.camera\b/, /fullscreen/i, /\bfilter\b/i, /\boverlay\b/i, /strobe|flash\(/i, /console\./,
      ]) {
        expect(code, `${file} must not contain ${forbidden}`).not.toMatch(forbidden);
      }
      // a warning about the visuals is a string with these words in it
      expect(source, file).not.toMatch(/warning|photosensitiv|epilep|seizure/i);
    }
  });

  it('every pattern the rooms repeat is registered and safe at the course\'s top speed', () => {
    for (const spec of [SYN_PATTERNS.lampRow, SYN_PATTERNS.heartWall, SYN_PATTERNS.pearlLustre, SYN_PATTERNS.roomRibs, SYN_PATTERNS.roomRims]) {
      expect(patternIsSafe(spec), spec.name).toBe(true);
    }
    // a slow wall paint and a lustre of 64 m: under 2 Hz at 125 m/s
    expect(patternHz(SYN_PATTERNS.heartWall)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(patternHz(SYN_PATTERNS.pearlLustre)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(PATTERN_TRAVEL_MPS / SYN_PATTERNS.pearlLustre.periodM).toBeLessThanOrEqual(2);
    // the lamp row is tiny steady emitters
    expect(SYN_PATTERNS.lampRow.area).toBeLessThanOrEqual(0.01);
  });

  it('wears only registered patterns: the wall paint has the heartWall period, the hall the pearlLustre period, the row the lampRow pitch', () => {
    const sources = import.meta.glob(
      ['../src/tracks/scenery/synesthesia/interiors/heart.ts', '../src/tracks/scenery/synesthesia/interiors/pearl.ts'],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;
    const heartSource = Object.entries(sources).find(([file]) => file.endsWith('/heart.ts'))![1];
    const pearlSource = Object.entries(sources).find(([file]) => file.endsWith('/pearl.ts'))![1];
    expect(heartSource).toMatch(/bandM: SYN_PATTERNS\.heartWall\.periodM/);
    expect(heartSource).toMatch(/HEART_LAMP_PITCH_M = SYN_PATTERNS\.lampRow\.periodM/);
    expect(pearlSource).toMatch(/bandM: SYN_PATTERNS\.pearlLustre\.periodM/);
    expect(pearlSource).toMatch(/1 \/ SYN_PATTERNS\.pearlLustre\.periodM/);
    // and the kit's own rhythm is not used for them
    expect(heartSource).not.toMatch(/roomRibs/);
    expect(pearlSource).not.toMatch(/roomRibs/);
  });

  it('is as bright as the river: the paint is the kit\'s own floor, lifted to the share of the wall ceiling', () => {
    const sources = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/pearl.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(sources)[0] as string;
    // the painted shell takes the max of its paint and the brightness floor (a number the kit holds against the river's ceiling)
    expect(source).toMatch(/T\.max\(body, floor\)/);
    expect(source).toMatch(/mul\(ROOM_FLOOR_SHARE\)/);
  });
});

// ───────────────────────────── 6. the budget ─────────────────────────────

describe('the budget', () => {
  it('both rooms are a handful of meshes and a few thousand triangles at every quality, and culled as one room', () => {
    const counts: Record<string, { meshes: number; tris: number }> = {};
    for (const quality of QUALITIES) {
      const built = quality === 'high' ? high : build(quality);
      let meshes = 0;
      let tris = 0;
      built.parts.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        tris += triangles(m);
      });
      counts[quality] = { meshes, tris };
      expect(meshes, quality).toBeLessThanOrEqual(HEART_MESHES.length + PEARL_MESHES.length);
      expect(meshes, quality).toBeGreaterThanOrEqual(10);
    }
    expect(counts.high!.tris).toBeLessThan(20_000);
    expect(counts.ultra!.tris).toBeLessThan(40_000);
    expect(counts.low!.tris).toBeLessThan(counts.high!.tris);
    expect(counts.medium!.tris).toBeLessThanOrEqual(counts.high!.tris);
    expect(counts.ultra!.tris).toBeGreaterThanOrEqual(counts.high!.tris);
  }, T);

  it('every mesh is registered with the room cull when the registry wraps the builders', () => {
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    const shared = synShared(parts.ctx);
    const rooms = roomsOf(layout, spline);
    const heart = rooms.find((r) => r.key === 'heart')!;
    const pearl = rooms.find((r) => r.key === 'pearl')!;
    const a = withRoomCulling(parts.ctx, () => buildHeartInterior(parts.ctx, shared, heart), ROOM_CULL_M);
    const b = withRoomCulling(parts.ctx, () => buildPearlInterior(parts.ctx, shared, pearl), ROOM_CULL_M);
    expect(a && b).toBeTruthy();
    expect(a!.objects.map((o) => o.name).sort()).toEqual([...HEART_MESHES].sort());
    expect(b!.objects.map((o) => o.name).sort()).toEqual([...PEARL_MESHES].sort());
    expect(a!.bounds.cullDist).toBe(ROOM_CULL_M);
    // the sphere of each covers all of its meshes (no mesh is drawn far outside its room)
    for (const cull of [a!, b!]) {
      const centre = new THREE.Vector3(cull.bounds.x, cull.bounds.y, cull.bounds.z);
      for (const o of cull.objects) {
        o.geometry.computeBoundingSphere();
        const sphere = o.geometry.boundingSphere!;
        expect(centre.distanceTo(sphere.center) - sphere.radius, o.name).toBeLessThanOrEqual(cull.bounds.radius);
      }
    }
    // and the two rooms are two rooms: the Pearl is not culled with the Chamber
    expect(a!.objects.some((o) => o.name.startsWith('syn:room:pearl'))).toBe(false);
    parts.dynamics.forEach((d) => d.dispose());
  });

  it('builds the same rooms twice (nothing random)', () => {
    const again = build('high');
    for (const name of [...HEART_MESHES, ...PEARL_MESHES]) {
      const first = mesh(name).geometry.getAttribute('position').array as Float32Array;
      const second = again.meshes.get(name)!.geometry.getAttribute('position').array as Float32Array;
      expect(second.length, name).toBe(first.length);
      let same = true;
      for (let i = 0; i < first.length && same; i++) same = first[i] === second[i];
      expect(same, name).toBe(true);
    }
    again.parts.dynamics.forEach((d) => d.dispose());
  });

  it('draws every named mesh the registry expects', () => {
    expect([...high.meshes.keys()].sort()).toEqual([...HEART_MESHES, ...PEARL_MESHES].sort());
    expect(TRACK_BY_ID.synesthesia).toBeDefined();
  });
});

// ───────────────────────────── 7. shaders ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for three's node builders (as tests/synesthesia-scenery.test.ts). */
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

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the Chamber and the Pearl builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const m of high.meshes.values()) {
      const material = m.material as THREE.Material;
      if (!seen.has(material.name)) seen.set(material.name, m);
    }
    // the kit's own rim material is shared with the other rooms: this file's materials are the ones it names
    const mine = [...seen.entries()].filter(([name]) => name !== 'syn:room:rim' && name !== 'syn:room:rib');
    expect(mine.map(([name]) => name).sort()).toEqual([
      'syn:room:heart:arteries', 'syn:room:heart:exit', 'syn:room:heart:lamps', 'syn:room:heart:muscle', 'syn:room:heart:rib',
      'syn:room:heart:ribs', 'syn:room:heart:wall', 'syn:room:pearl:hall', 'syn:room:pearl:pearl', 'syn:room:pearl:rings',
    ]);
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
