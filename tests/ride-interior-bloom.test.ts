/**
 * Secret I, the Lotus Crown (src/tracks/scenery/synesthesia/interiors/bloom.ts) and the counter lotus in the Splashdown Lagoon
 * (src/tracks/scenery/synesthesia/ride/counter.ts).
 *
 * Headless: it measures what the builders put on the real layout's real spline and cannot see anything on screen. What it
 * holds is the design (docs/tracks/synesthesia-ride-design.md, 5.2 the counter, 5.3 the fairness contract, 3.1 I) as it touches
 * these two files: ten petals read out of the saved profile (no overlay), a drawing on every unlit one, a flower that opens with the
 * 'the-bloom' catastrophe and never reaches into a channel at any opening, a room that is not on screen until the lotus has
 * landed and then grows, the dressing at the petal ramp, no strobe, no overlay, no text, a small budget, and shaders that build.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import {
  LUMA_B, LUMA_G, LUMA_R, PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, patternHz, patternIsSafe,
} from '../src/core/flashSafety';
import { lerp, smoothstep } from '../src/core/math';
import { SettingsStore } from '../src/core/SettingsStore';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import {
  BACKDROP_CONTRAST, BACKDROP_LIGHT, WORLD_LEVEL, WORLD_SATURATION, ceilingScale, worldCeiling,
} from '../src/rendering/trip/courseDmt';
import { DMT_JEWELS } from '../src/rendering/trip/dmt/palette';
import { RIDE_LANDMARKS } from '../src/tracks/layouts/ride/landmarks';
import { RIDE_AIR_EYE, RIDE_BLOOM_TRIGGER_S, RIDE_ROUTE_BRANCH, RIDE_ROUTE_DEFS } from '../src/tracks/layouts/ride/routes';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { BuildContext, DynamicPart, TrackFrame } from '../src/tracks/scenery/kit/types';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import { interiorBuilders } from '../src/tracks/scenery/synesthesia/interiors';
import {
  BLOOM_HUE, BLOOM_ID, BLOOM_REVEAL_S, BLOOM_WALL_HUES, CROWN, RAMP_DRESS, WALL_PETAL, bladeHalfWidth, bloomIndexOf,
  bloomRevealOf, buildBloomInterior, createBloomState, crownPoint, petalCentre, petalHalfWidth, petalHingeAxis, petalOuterNormal,
  petalPoint, petalRampOf, planCrown, planRampDress, planWallPetals, readBloom, revealFront, rotateAbout, scaledShape,
  wallHeight, wallLean, wallPetalPoint, type WallPetal,
} from '../src/tracks/scenery/synesthesia/interiors/bloom';
import { ROOM_CULL_M, roomGate, roomsOf, sigilLitCount, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { ridePieces } from '../src/tracks/scenery/synesthesia/ride';
import {
  COUNTER, COUNTER_INNER, COUNTER_OUTER, COUNTER_PATTERN, COUNTER_PETALS, LIT_BODY_SHARE, LIT_EASE_S, PETAL_EQUALIZE,
  PETAL_FACTOR_MAX, PETAL_FACTOR_MIN, PETAL_TARGET_SHARE, PICTOGRAMS, PetalLights, SITE_SEARCH_M, UNLIT_BODY_SHARE,
  buildSynCounter, clearRadiusAt, counterFinds, counterOf, counterReach, counterRoot, counterShape, counterWanted, litPetalsOf,
  petalAngle, petalHue, petalOfSecretEvent, planCounterSite, ribbonEdges, savedSecretIds, type CounterSite,
} from '../src/tracks/scenery/synesthesia/ride/counter';
import { SYN_PATTERNS, synShared, type SynShared, type V3 } from '../src/tracks/scenery/synesthesia/synKit';

const T = 240_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const PROFILE_KEY = 'stormwake.save.v1';

// ───────────────────────────── a profile in memory (SettingsStore reads localStorage when built with none) ─────────────────────────────

const disk = new Map<string, string>();
const storage = {
  getItem: (k: string): string | null => disk.get(k) ?? null,
  setItem: (k: string, v: string): void => void disk.set(k, v),
  removeItem: (k: string): void => void disk.delete(k),
  clear: (): void => disk.clear(),
};

const save = (track: 'synesthesia' | 'solaris' | 'ironvale', ...ids: string[]): void => {
  const store = new SettingsStore(storage);
  for (const id of ids) store.discoverSecret(track, id);
};

beforeAll(() => {
  vi.stubGlobal('localStorage', storage);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

// ───────────────────────────── the two pieces, built ─────────────────────────────

interface Built {
  parts: RuntimeParts;
  ctx: BuildContext;
  shared: SynShared;
  room: RoomInfo;
  counterMeshes: Map<string, THREE.Mesh>;
  roomMeshes: Map<string, THREE.Mesh>;
  counterCull: ReturnType<typeof withRoomCulling>;
  roomCull: ReturnType<typeof withRoomCulling>;
}

function meshesOf(objects: readonly THREE.Object3D[]): Map<string, THREE.Mesh> {
  const out = new Map<string, THREE.Mesh>();
  for (const o of objects) out.set(o.name, o as THREE.Mesh);
  return out;
}

function build(quality: QualityPreset, where: TrackLayout = layout): Built {
  const parts = createBuildContext({ layout: where, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const shared = synShared(parts.ctx);
  const room = roomsOf(where, spline).find((r) => r.key === 'bloom')!;
  // as the two registries do: every builder's meshes are culled by distance as one piece
  const counterCull = withRoomCulling(parts.ctx, () => buildSynCounter(parts.ctx), 450);
  const roomCull = withRoomCulling(parts.ctx, () => buildBloomInterior(parts.ctx, shared, room), ROOM_CULL_M);
  return {
    parts, ctx: parts.ctx, shared, room, counterCull, roomCull,
    counterMeshes: meshesOf(counterCull?.objects ?? []), roomMeshes: meshesOf(roomCull?.objects ?? []),
  };
}

let high: Built;
beforeAll(() => {
  disk.clear();
  high = build('high');
}, T);
afterAll(() => {
  high.parts.dynamics.forEach((d) => d.dispose());
});

const COUNTER_MESHES = ['syn:counter:petals', 'syn:counter:marks', 'syn:counter:solid'];
const ROOM_MESHES = [
  'syn:room:bloom:rims', 'syn:room:bloom:petals', 'syn:room:bloom:crown', 'syn:room:bloom:ramp', 'syn:room:bloom:notes',
];

const triangles = (m: THREE.Mesh): number => (m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count) / 3;
const camera = new THREE.PerspectiveCamera();

function worldAt(bloomPhase: 0 | 1 | 2, time: number, triggeredAt = 100, impactAt = 104.4): WorldState {
  return {
    time, mode: 'arcade', leaderLap: 3, leaderMainS: 20,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({
      id: c.id, phase: c.id === BLOOM_ID ? bloomPhase : 0,
      triggeredAt: c.id === BLOOM_ID && bloomPhase > 0 ? triggeredAt : -1, impactAt: c.id === BLOOM_ID && bloomPhase > 0 ? impactAt : -1,
    })),
  };
}

function update(built: Built, dt: number, world: WorldState | null, time = 0): void {
  for (const d of built.parts.dynamics) d.update(dt, time, camera, world);
}

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
}

/**
 * The rule of the course, written again from the spline (not from synKit's Clearance, which the builders themselves use): a point
 * over any channel's water footprint is an intrusion when it is 0.1 to 23.8 m above that channel's water there; and the plan
 * distance from a point to the nearest channel edge among the channels whose band of heights it is in.
 */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  private readonly all: Cut[] = [];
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
        this.all.push(cut);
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

  /** The cuts within `reach` m of (x, z) in plan (for a many-point check near one place). */
  near(x: number, z: number, reach: number): Cut[] {
    return this.all.filter((c) => Math.hypot(c.x - x, c.z - z) < reach + c.hw);
  }
}

/** Plan distance from (x, y, z) to the nearest edge of any of `cuts` whose clear volume (water - 1.2 m to water + 24 m) holds y. */
function edgeGap(cuts: readonly Cut[], x: number, y: number, z: number): number {
  let best = Infinity;
  for (const c of cuts) {
    const lean = c.hw * Math.abs(c.bank);
    if (y < c.y - lean - 1.2 || y > c.y + lean + 24) continue;
    best = Math.min(best, Math.hypot(c.x - x, c.z - z) - c.hw);
  }
  return best;
}

const channels = new Channels();

/** Every vertex of `mesh`, turned about its petal's hinge as the shader turns it at the openings in `opens` and the beat swells in `beats`. */
function forTurnedVertices(
  mesh: THREE.Mesh, opens: readonly number[], visit: (x: number, y: number, z: number, k: number) => void, beats: readonly number[] = [0, 1],
): void {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const a = g.getAttribute('aPetal');
  const hinge = g.getAttribute('aHinge');
  const axis = g.getAttribute('aAxis');
  const p: V3 = [0, 0, 0];
  const h: V3 = [0, 0, 0];
  const ax: V3 = [0, 0, 0];
  const q: V3 = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const k = a.getX(i);
    p[0] = pos.getX(i); p[1] = pos.getY(i); p[2] = pos.getZ(i);
    h[0] = hinge.getX(i); h[1] = hinge.getY(i); h[2] = hinge.getZ(i);
    ax[0] = axis.getX(i); ax[1] = axis.getY(i); ax[2] = axis.getZ(i);
    for (const open of opens) {
      for (const beat of beats) {
        rotateAbout(p, h, ax, petalAngle(k, open, beat), q);
        visit(q[0], q[1], q[2], k);
      }
    }
  }
}

// ───────────────────────────── 1. what the layout has ─────────────────────────────

describe('the pieces in the layout', () => {
  it('the Lotus Crown is the lap-3 route a bloom opens, fed by the petal ramp that stands after it', () => {
    const route = layout.branches[RIDE_ROUTE_BRANCH.bloom]!;
    expect(route.secret!.id).toBe('lotus-crown');
    expect(route.catastrophe).toBe(BLOOM_ID);
    expect(high.room.catastrophe).toBe(BLOOM_ID);
    const ramp = petalRampOf(layout)!;
    expect(ramp).toBeDefined();
    expect(ramp.catastrophe).toBe(BLOOM_ID);
    expect(layout.ramps[route.secret!.feederRamps![0]!]).toBe(ramp);
    expect([ramp.branch, ramp.s, ramp.u]).toEqual([0, 70.3, -17.9]);
    expect(bloomIndexOf(layout)).toBe(layout.catastrophes.findIndex((c) => c.id === 'the-bloom'));
    expect(bloomIndexOf(layout)).toBeGreaterThanOrEqual(0);
  });

  it('is the builder the interior registry and the ride registry import', () => {
    expect(interiorBuilders.bloom).toBe(buildBloomInterior);
    const counter = ridePieces.find((p) => p.id === 'counter')!;
    expect(counter.build).toBe(buildSynCounter);
    expect(counter.cullM).toBe(450);
  });

  it('has ten finds for ten petals: nine hidden routes and Ego\'s Third Eye, each petal once', () => {
    const finds = counterFinds(layout);
    expect(finds.map((f) => f.petal)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(finds.map((f) => f.id)).toEqual(RIDE_ROUTE_DEFS.map((d) => d.secretId).concat(RIDE_AIR_EYE.id));
    expect(finds[8]!.id).toBe('lotus-crown');
    expect(finds[9]!.id).toBe(layout.airSecret!.id);
    expect(PICTOGRAMS).toHaveLength(COUNTER_PETALS);
    expect(COUNTER_PETALS).toBe(layout.secretCount);
  });

  it('the bloom arms on lap 2 before the line, so the flower opens as the leader crosses into lap 3', () => {
    const c = layout.catastrophes[bloomIndexOf(layout)]!;
    expect(c.triggerLap).toBe(2);
    expect(c.triggerS).toBe(RIDE_BLOOM_TRIGGER_S);
    expect(spline.length(0) - c.triggerS).toBeGreaterThan(250);
  });
});

// ───────────────────────────── 2. where the counter stands ─────────────────────────────

describe('where the counter lotus stands', () => {
  const site = (): CounterSite => planCounterSite(high.ctx)!;

  it('is at the splash point of the bloom, on the sea left of the lagoon, with room for the whole open flower', () => {
    const s = site();
    expect(s).not.toBeNull();
    const bloom = layout.catastrophes[bloomIndexOf(layout)]!;
    expect(counterWanted(high.ctx)).toEqual({ x: bloom.x, z: bloom.z });
    expect(Math.hypot(s.x - bloom.x, s.z - bloom.z)).toBeLessThan(1);
    // left of the start straight (west), well off the lagoon's water
    const f = high.ctx.frame(0, RIDE_LANDMARKS.lagoonLotus.s, 0, 0, {} as TrackFrame);
    expect((s.x - f.cx) * f.rx + (s.z - f.cz) * f.rz).toBeLessThan(-f.halfWidth - 20);
    expect(s.baseY).toBe(0);
    expect(s.scale).toBeGreaterThanOrEqual(1);
    expect(s.scale).toBeLessThanOrEqual(COUNTER.maxScale);
    expect(counterReach(1).reach * s.scale + COUNTER.margin).toBeLessThanOrEqual(s.free + 1e-6);
  });

  it('agrees with an independent measurement of the free space (the plan distance to the nearest channel edge)', () => {
    const s = site();
    const cuts = channels.near(s.x, s.z, 120);
    // the flower stands from the sea to 25 m: a channel counts at whatever height of it its volume meets
    let free = Infinity;
    for (let y = -4; y <= 26; y += 2) free = Math.min(free, edgeGap(cuts, s.x, y, s.z));
    // the layout's own samples are 3 m apart and these are 1.5 m: a metre or two either way
    expect(Math.abs(free - s.free)).toBeLessThan(2.5);
    expect(free).toBeGreaterThan(counterReach(1).reach * s.scale + COUNTER.margin - 2.5);
  });

  it('is a lotus that faces the start grid with its first petal', () => {
    const s = site();
    const grid = high.ctx.frame(0, RIDE_LANDMARKS.startGrid.s, 0, 0, {} as TrackFrame);
    const d = Math.hypot(grid.x - s.x, grid.z - s.z);
    expect(Math.cos(s.yaw)).toBeCloseTo((grid.x - s.x) / d, 3);
    expect(Math.sin(s.yaw)).toBeCloseTo((grid.z - s.z) / d, 3);
  });

  it('measures a channel as a channel: negative in the lagoon, clear out in the sea, and not blocked by a channel high overhead', () => {
    expect(clearRadiusAt(high.ctx, 0, -100, -6, 30)).toBeLessThan(0);
    expect(clearRadiusAt(high.ctx, -80, -120, -6, 30)).toBeGreaterThan(25);
    // the coaster passes 51 m over the lagoon: a flower up to 30 m high under it does not feel it, one reaching to 60 m does
    expect(clearRadiusAt(high.ctx, 0, -150, 0, 30)).toBeLessThan(0);
    expect(clearRadiusAt(high.ctx, 0, -100, 40, 45)).toBeGreaterThan(-1);
  });

  it('moves to the nearest place with room when the wanted one is cramped, and shrinks when there is none', () => {
    const at = (x: number, z: number): TrackLayout => ({
      ...layout,
      catastrophes: layout.catastrophes.map((c) => (c.id === BLOOM_ID ? { ...c, x, z } : c)),
    });
    // the splash point 12 m off the lagoon's edge: not room enough there, but a few metres out there is, at full size
    const near = planCounterSite({ ...high.ctx, layout: at(-46, -80) })!;
    expect(near).not.toBeNull();
    expect(near.scale).toBeGreaterThanOrEqual(1);
    expect(Math.hypot(near.x + 46, near.z + 80)).toBeGreaterThan(1);
    expect(Math.hypot(near.x + 46, near.z + 80)).toBeLessThanOrEqual(SITE_SEARCH_M);
    expect(counterReach(1).reach * near.scale + COUNTER.margin).toBeLessThanOrEqual(near.free + 1e-6);
    // the splash point in the middle of the lagoon: nowhere within the search has room for the whole flower, so a smaller one stands
    const tight = at(0, -100);
    const cramped = planCounterSite({ ...high.ctx, layout: tight });
    expect(cramped).not.toBeNull();
    expect(cramped!.scale).toBeLessThan(1);
    expect(cramped!.scale).toBeGreaterThanOrEqual(COUNTER.minScale);
    expect(counterReach(1).reach * cramped!.scale + COUNTER.margin).toBeLessThanOrEqual(cramped!.free + 1e-6);
    expect(Math.hypot(cramped!.x, cramped!.z + 100)).toBeLessThanOrEqual(SITE_SEARCH_M);
    // built there it keeps the rule too (every vertex, every opening)
    const built = build('high', tight);
    const handle = counterOf(built.ctx)!;
    expect(handle.site.scale).toBeLessThan(1);
    const cuts = channels.near(handle.site.x, handle.site.z, 120);
    let worst = Infinity;
    for (const name of ['syn:counter:petals', 'syn:counter:marks'] as const) {
      forTurnedVertices(built.counterMeshes.get(name)!, [0, 1], (x, y, z) => { worst = Math.min(worst, edgeGap(cuts, x, y, z)); });
    }
    expect(worst).toBeGreaterThanOrEqual(COUNTER.margin - 0.5);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('falls back to the landmark of the lagoon lotus when the course has no bloom', () => {
    const none: TrackLayout = { ...layout, catastrophes: layout.catastrophes.filter((c) => c.id !== BLOOM_ID) };
    const ctx = { ...high.ctx, layout: none };
    const want = counterWanted(ctx);
    const f = high.ctx.frame(0, RIDE_LANDMARKS.lagoonLotus.s, RIDE_LANDMARKS.lagoonLotus.u, 0, {} as TrackFrame);
    expect([want.x, want.z]).toEqual([f.x, f.z]);
    const s = planCounterSite(ctx);
    expect(s).not.toBeNull();
    expect(Math.hypot(s!.x - want.x, s!.z - want.z)).toBeLessThanOrEqual(SITE_SEARCH_M);
  });
});

// ───────────────────────────── 3. the petal blade ─────────────────────────────

describe('the petal blade', () => {
  it('its centre line is the integral of a curve that leans out more and more: unit speed, and every step goes out and up', () => {
    const o = { r: 0, y: 0 };
    petalCentre(COUNTER_OUTER, 0, o);
    expect([o.r, o.y]).toEqual([0, 0]);
    let prev = { r: 0, y: 0 };
    let length = 0;
    for (let i = 1; i <= 200; i++) {
      petalCentre(COUNTER_OUTER, i / 200, o);
      length += Math.hypot(o.r - prev.r, o.y - prev.y);
      expect(o.r).toBeGreaterThanOrEqual(prev.r - 1e-9);
      expect(o.y).toBeGreaterThanOrEqual(prev.y - 1e-9);
      prev = { ...o };
    }
    expect(length).toBeCloseTo(COUNTER_OUTER.length, 1);
    // a blade with no curl is a straight line
    petalCentre({ ...COUNTER_OUTER, tilt1: COUNTER_OUTER.tilt0 }, 1, o);
    expect(o.r).toBeCloseTo(COUNTER_OUTER.length * Math.sin(COUNTER_OUTER.tilt0), 6);
  });

  it('is narrow at the root, widest near two fifths and a point at the tip, wider in the outer whorl', () => {
    const w = (t: number): number => petalHalfWidth(COUNTER_OUTER, t);
    expect(w(0)).toBeLessThan(0.2 * COUNTER_OUTER.halfWidth);
    expect(w(1)).toBeLessThan(1e-6);
    let widest = 0;
    let at = 0;
    for (let i = 0; i <= 100; i++) {
      if (w(i / 100) > widest) { widest = w(i / 100); at = i / 100; }
    }
    expect(widest).toBeGreaterThan(0.95 * COUNTER_OUTER.halfWidth);
    expect(at).toBeGreaterThan(0.3);
    expect(at).toBeLessThan(0.6);
    expect(bladeHalfWidth(10, 0.4)).toBeCloseTo(10 * (w(0.4) / COUNTER_OUTER.halfWidth), 6);
    expect(COUNTER_OUTER.halfWidth).toBeGreaterThan(COUNTER_INNER.halfWidth);
    expect(scaledShape(COUNTER_OUTER, 0.5).length).toBe(COUNTER_OUTER.length / 2);
  });

  it('the surface lies where the centre line says, curls toward the flower at its edges, and its outer normal points away', () => {
    const root: V3 = [10, 5, -3];
    const az = 0.8;
    const p: V3 = [0, 0, 0];
    const q: V3 = [0, 0, 0];
    const c = { r: 0, y: 0 };
    for (const t of [0.2, 0.5, 0.8]) {
      petalCentre(COUNTER_OUTER, t, c);
      petalPoint(COUNTER_OUTER, root, az, t, 0, p);
      expect(p[0]).toBeCloseTo(root[0] + Math.cos(az) * c.r, 9);
      expect(p[1]).toBeCloseTo(root[1] + c.y, 9);
      expect(p[2]).toBeCloseTo(root[2] + Math.sin(az) * c.r, 9);
      // the edge is across the petal, at its own width, and is bent toward the inner face
      const w = petalHalfWidth(COUNTER_OUTER, t);
      petalPoint(COUNTER_OUTER, root, az, t, w, q);
      expect(Math.hypot(q[0] - p[0], q[2] - p[2])).toBeGreaterThan(0.85 * w);
      const n: V3 = [0, 0, 0];
      petalOuterNormal(COUNTER_OUTER, az, t, n);
      expect(Math.hypot(...n)).toBeCloseTo(1, 9);
      expect((q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1] + (q[2] - p[2]) * n[2]).toBeLessThan(0);
      // the outer face is the one that looks away from the axis (its horizontal part points outward)
      expect(n[0] * Math.cos(az) + n[2] * Math.sin(az)).toBeGreaterThan(0);
    }
  });

  it('hinges about a horizontal axis at its root so that a turn by + angle tips its tip outward', () => {
    for (const az of [0, 0.7, 2.2, 4]) {
      const axis: V3 = [0, 0, 0];
      petalHingeAxis(az, axis);
      expect(axis[1]).toBe(0);
      expect(Math.hypot(...axis)).toBeCloseTo(1, 9);
      // perpendicular to the radial direction
      expect(axis[0] * Math.cos(az) + axis[2] * Math.sin(az)).toBeCloseTo(0, 9);
      const hinge: V3 = [3, 7, -2];
      const tip: V3 = [hinge[0], hinge[1] + 10, hinge[2]];
      const turned: V3 = [0, 0, 0];
      rotateAbout(tip, hinge, axis, 0.3, turned);
      expect((turned[0] - hinge[0]) * Math.cos(az) + (turned[2] - hinge[2]) * Math.sin(az)).toBeCloseTo(10 * Math.sin(0.3), 9);
      expect(turned[1] - hinge[1]).toBeCloseTo(10 * Math.cos(0.3), 9);
    }
  });

  it('rotateAbout is a rotation: it agrees with three.js and keeps the distance to the hinge', () => {
    const hinge: V3 = [4, -2, 9];
    const axis: V3 = [0.6, 0, -0.8];
    for (const angle of [-1.1, 0.2, 0.55, 2.4]) {
      const p: V3 = [11, 6, -3];
      const out: V3 = [0, 0, 0];
      rotateAbout(p, hinge, axis, angle, out);
      const ref = new THREE.Vector3(p[0] - hinge[0], p[1] - hinge[1], p[2] - hinge[2])
        .applyAxisAngle(new THREE.Vector3(...axis), angle).add(new THREE.Vector3(...hinge));
      expect(out[0]).toBeCloseTo(ref.x, 9);
      expect(out[1]).toBeCloseTo(ref.y, 9);
      expect(out[2]).toBeCloseTo(ref.z, 9);
      expect(Math.hypot(out[0] - hinge[0], out[1] - hinge[1], out[2] - hinge[2])).toBeCloseTo(Math.hypot(7, 8, -12), 9);
      // in place
      const same: V3 = [...p];
      rotateAbout(same, hinge, axis, angle, same);
      expect(same[0]).toBeCloseTo(out[0], 9);
      expect(same[2]).toBeCloseTo(out[2], 9);
    }
  });
});

// ───────────────────────────── 4. the ten pictograms ─────────────────────────────

describe('the pictograms', () => {
  it('there is one for each petal, in petal order, and each is a drawing of several strokes inside its square', () => {
    PICTOGRAMS.forEach((g, i) => {
      expect(g.petal).toBe(i);
      expect(g.name.length).toBeGreaterThan(4);
      expect(g.strokes.length).toBeGreaterThanOrEqual(2);
      for (const s of g.strokes) {
        expect(s.pts.length).toBeGreaterThanOrEqual(2);
        for (const [u, v] of s.pts) {
          expect(Number.isFinite(u) && Number.isFinite(v), `${g.name} is finite`).toBe(true);
          expect(Math.abs(u), `${g.name} u`).toBeLessThanOrEqual(1.0001);
          expect(Math.abs(v), `${g.name} v`).toBeLessThanOrEqual(1.0001);
        }
        // no zero-length step (a ribbon turns on the step)
        for (let k = 0; k + 1 < s.pts.length; k++) {
          expect(Math.hypot(s.pts[k + 1]![0] - s.pts[k]![0], s.pts[k + 1]![1] - s.pts[k]![1])).toBeGreaterThan(1e-6);
        }
      }
    });
  });

  it('no two drawings are alike, and each fills a good part of its square', () => {
    const signature = (g: (typeof PICTOGRAMS)[number]): string =>
      g.strokes.map((s) => s.pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')).join('|');
    expect(new Set(PICTOGRAMS.map(signature)).size).toBe(COUNTER_PETALS);
    for (const g of PICTOGRAMS) {
      const us = g.strokes.flatMap((s) => s.pts.map((p) => p[0]));
      const vs = g.strokes.flatMap((s) => s.pts.map((p) => p[1]));
      expect(Math.max(...us) - Math.min(...us), `${g.name} width`).toBeGreaterThan(0.8);
      expect(Math.max(...vs) - Math.min(...vs), `${g.name} height`).toBeGreaterThan(0.8);
    }
  });

  it('a stroke becomes a ribbon of the stroke\'s own width: two edges a line width apart at every point, mitred at corners', () => {
    const half = COUNTER.strokeHalf / COUNTER.glyphHalf;
    for (const g of PICTOGRAMS) {
      for (const s of g.strokes) {
        const edges = ribbonEdges(s, half);
        expect(edges.length).toBe(s.closed ? s.pts.length + 1 : s.pts.length);
        for (const [l, r] of edges) {
          const width = Math.hypot(l[0] - r[0], l[1] - r[1]);
          expect(width).toBeGreaterThanOrEqual(2 * half - 1e-9);
          // a mitre never grows past a little over double (a very sharp turn is held to it)
          expect(width).toBeLessThanOrEqual(2 * half * 2.3);
        }
      }
    }
    // a straight stroke is exactly its width everywhere
    const straight = ribbonEdges({ pts: [[-1, 0], [0, 0], [1, 0]], closed: false }, 0.1);
    for (const [l, r] of straight) expect(Math.hypot(l[0] - r[0], l[1] - r[1])).toBeCloseTo(0.2, 9);
  });

  it('the lines are fat enough to read from the lift: 0.4 m or more across at the design size', () => {
    expect(COUNTER.strokeHalf * 2).toBeGreaterThanOrEqual(0.4);
    expect(COUNTER.glyphHalf * 2).toBeGreaterThanOrEqual(4.5);
  });
});

// ───────────────────────────── 5. the counter, built ─────────────────────────────

describe('the counter lotus, built', () => {
  it('is three meshes: ten petals, their drawings and lamps, and the stem with the receptacle, stamens and lily pads', () => {
    expect([...high.counterMeshes.keys()].sort()).toEqual([...COUNTER_MESHES].sort());
    for (const [name, m] of high.counterMeshes) {
      expect(m.parent, name).toBe(high.parts.root);
      expect(m.geometry.getAttribute('position').count, name).toBeGreaterThan(100);
      const pos = m.geometry.getAttribute('position').array as Float32Array;
      for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i]!)) throw new Error(`${name} has a non-finite vertex`);
    }
  });

  it('every petal has its own vertices, a hinge at its root and a horizontal unit axis that hinges it outward', () => {
    const g = high.counterMeshes.get('syn:counter:petals')!.geometry;
    const a = g.getAttribute('aPetal');
    const hinge = g.getAttribute('aHinge');
    const axis = g.getAttribute('aAxis');
    const per = new Array<number>(COUNTER_PETALS).fill(0);
    const s = counterOf(high.ctx)!.site;
    for (let i = 0; i < a.count; i++) {
      const k = a.getX(i);
      per[k]!++;
      expect(a.getY(i)).toBeGreaterThanOrEqual(-1 - 1e-9);
      expect(a.getY(i)).toBeLessThanOrEqual(1 + 1e-9);
      expect(a.getW(i)).toBeCloseTo(petalHue(k), 6);
      const az = s.yaw + (k / COUNTER_PETALS) * Math.PI * 2;
      const r = counterRoot(k, s.scale);
      expect(hinge.getX(i)).toBeCloseTo(s.x + Math.cos(az) * r, 3);
      expect(hinge.getY(i)).toBeCloseTo(s.baseY + COUNTER.hubRise * s.scale, 3);
      expect(hinge.getZ(i)).toBeCloseTo(s.z + Math.sin(az) * r, 3);
      expect(axis.getY(i)).toBe(0);
      expect(axis.getX(i) * Math.cos(az) + axis.getZ(i) * Math.sin(az)).toBeCloseTo(0, 5);
    }
    for (let k = 0; k < COUNTER_PETALS; k++) expect(per[k], `petal ${k}`).toBeGreaterThan(80);
    expect(Math.max(...per) - Math.min(...per)).toBe(0);
  });

  it('is a lotus of two whorls: the odd petals taller than the even, every petal 14 to 26 m high at rest', () => {
    const s = counterOf(high.ctx)!.site;
    const petals = high.counterMeshes.get('syn:counter:petals')!;
    const top = new Array<number>(COUNTER_PETALS).fill(-Infinity);
    forTurnedVertices(petals, [0], (_x, y, _z, k) => { top[k] = Math.max(top[k]!, y - s.baseY); }, [0]);
    for (let k = 0; k < COUNTER_PETALS; k++) {
      expect(top[k], `petal ${k}`).toBeGreaterThan(14 * s.scale);
      expect(top[k], `petal ${k}`).toBeLessThan(26 * s.scale);
    }
    expect(Math.min(...top.filter((_, k) => k % 2 === 1))).toBeGreaterThan(Math.max(...top.filter((_, k) => k % 2 === 0)));
    expect(counterShape(0, 1)).toEqual(COUNTER_OUTER);
    expect(counterShape(1, 1)).toEqual(COUNTER_INNER);
  });

  it('draws each pictogram on its own petal, a hand proud of the outer face, and puts a lamp at the root of every petal', () => {
    const petals = high.counterMeshes.get('syn:counter:petals')!.geometry;
    const marks = high.counterMeshes.get('syn:counter:marks')!.geometry;
    const bodyAt = new Map<number, V3[]>();
    const bp = petals.getAttribute('position');
    const bk = petals.getAttribute('aPetal');
    for (let i = 0; i < bp.count; i++) {
      const list = bodyAt.get(bk.getX(i)) ?? [];
      list.push([bp.getX(i), bp.getY(i), bp.getZ(i)]);
      bodyAt.set(bk.getX(i), list);
    }
    const mp = marks.getAttribute('position');
    const ma = marks.getAttribute('aPetal');
    const hinge = marks.getAttribute('aHinge');
    const strokes = new Array<number>(COUNTER_PETALS).fill(0);
    const lamps = new Array<number>(COUNTER_PETALS).fill(0);
    const s = counterOf(high.ctx)!.site;
    for (let i = 0; i < mp.count; i++) {
      const k = ma.getX(i);
      if (ma.getZ(i) > 0.5) {
        lamps[k]!++;
        // a lamp is just inside the root of its petal
        expect(Math.hypot(mp.getX(i) - hinge.getX(i), mp.getY(i) - hinge.getY(i), mp.getZ(i) - hinge.getZ(i))).toBeLessThan(2.6 * s.scale);
        continue;
      }
      strokes[k]!++;
      let best = Infinity;
      for (const b of bodyAt.get(k)!) best = Math.min(best, Math.hypot(b[0] - mp.getX(i), b[1] - mp.getY(i), b[2] - mp.getZ(i)));
      // the body's own grid is about a metre and a half apart: a mark is within one cell of a vertex of its petal, never on another
      expect(best, `mark ${i} of petal ${k}`).toBeLessThan(2.6);
    }
    for (let k = 0; k < COUNTER_PETALS; k++) {
      expect(strokes[k], `drawing ${k}`).toBeGreaterThan(30);
      // one lamp: an octahedron of three rings of five vertices
      expect(lamps[k], `lamp ${k}`).toBe(15);
    }
    expect(COUNTER.lift).toBeGreaterThan(0.05);
    expect(COUNTER.lift).toBeLessThan(0.5);
    expect(COUNTER.lamp * 2).toBeLessThan(1.5);
  });

  it('the solid mesh is a stem from under the sea to the receptacle, stamens that rise, and pads on the sea', () => {
    const solid = high.counterMeshes.get('syn:counter:solid')!.geometry;
    const pos = solid.getAttribute('position');
    const a = solid.getAttribute('aSolid');
    const s = counterOf(high.ctx)!.site;
    let lowest = Infinity;
    let highest = -Infinity;
    let lifted = 0;
    for (let i = 0; i < pos.count; i++) {
      lowest = Math.min(lowest, pos.getY(i));
      highest = Math.max(highest, pos.getY(i));
      if (a.getZ(i) > 0) lifted++;
      // a stamen rises by its lift and no more
      expect(a.getZ(i)).toBeLessThanOrEqual(COUNTER.stamenLift * s.scale + 1e-6);
    }
    expect(lowest).toBeLessThanOrEqual(s.baseY - 5);
    expect(highest).toBeGreaterThan(s.baseY + COUNTER.hubRise * s.scale + 3);
    expect(lifted).toBeGreaterThan(20);
    // the pads lie on the sea: their top is within half a metre of it
    let padTop = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (Math.hypot(pos.getX(i) - s.x, pos.getZ(i) - s.z) > 10 && pos.getY(i) < s.baseY + 2) padTop = Math.max(padTop, pos.getY(i));
    }
    expect(padTop).toBeGreaterThan(s.baseY);
    expect(padTop).toBeLessThan(s.baseY + 0.6);
  });

  it('adds six steady lights to the course in all: two for the flower, three for the room and one for the sigil', () => {
    expect(high.parts.lights.count).toBe(6);
  });
});

// ───────────────────────────── 6. the clearance rule at every opening ─────────────────────────────

describe('the flower stays out of every channel at every opening', () => {
  it('the checker itself catches something planted in a channel, and lets what stands 30 m over one go', () => {
    const q = createTrackSample();
    for (const branch of [0, high.room.branch]) {
      let planted = 0;
      // (the main loop passes under itself 21 m up from s 879: that stretch is left out, a point 30 m up there is in a real channel)
      const to = branch === 0 ? 800 : spline.length(branch) - 20;
      for (let s = 20; s < to; s += 31) {
        spline.sampleAt(branch, s, 3, q);
        const x = q.cx + q.rx * 3;
        const z = q.cz + q.rz * 3;
        expect(channels.intrusion(x, q.y + 5, z), `branch ${branch} s ${s}`).not.toBeNull();
        expect(channels.intrusion(x, q.y + 30, z), `branch ${branch} s ${s} high up`).toBeNull();
        planted++;
      }
      expect(planted).toBeGreaterThan(5);
    }
    // and the edge measure: inside the lagoon it is negative, out at the site it is a lot
    expect(edgeGap(channels.near(0, -100, 60), 0, 3, -100)).toBeLessThan(0);
    expect(edgeGap(channels.near(-80, -120, 120), -80, 5, -120)).toBeGreaterThan(25);
  });

  it.each(QUALITIES)('%s: every vertex of the petals and the drawings, at every opening and breath, is 3 m or more from the nearest channel edge', (quality) => {
    const built = quality === 'high' ? high : build(quality);
    const s = counterOf(built.ctx)!.site;
    const cuts = channels.near(s.x, s.z, 120);
    expect(cuts.length).toBeGreaterThan(10);
    let checked = 0;
    let worst = Infinity;
    for (const name of ['syn:counter:petals', 'syn:counter:marks'] as const) {
      forTurnedVertices(built.counterMeshes.get(name)!, [0, 0.2, 0.4, 0.6, 0.8, 1], (x, y, z) => {
        checked++;
        worst = Math.min(worst, edgeGap(cuts, x, y, z));
        expect(channels.intrusion(x, y, z)).toBeNull();
      });
    }
    // the stem, the pads and the stamens (which rise by their lift when the flower is open)
    const solid = built.counterMeshes.get('syn:counter:solid')!.geometry;
    const pos = solid.getAttribute('position');
    const a = solid.getAttribute('aSolid');
    for (let i = 0; i < pos.count; i++) {
      for (const open of [0, 1]) {
        checked++;
        worst = Math.min(worst, edgeGap(cuts, pos.getX(i), pos.getY(i) + a.getZ(i) * open, pos.getZ(i)));
      }
    }
    expect(checked).toBeGreaterThan(5000);
    expect(worst).toBeGreaterThanOrEqual(COUNTER.margin - 0.5);
    expect(worst).toBeGreaterThan(5);
    if (built !== high) built.parts.dynamics.forEach((d) => d.dispose());
  }, T);

  it('the open flower reaches what counterReach says it does, and fits the site with its margin', () => {
    const s = counterOf(high.ctx)!.site;
    const petals = high.counterMeshes.get('syn:counter:petals')!;
    let reach = 0;
    forTurnedVertices(petals, [0, 0.5, 1], (x, _y, z) => { reach = Math.max(reach, Math.hypot(x - s.x, z - s.z)); });
    const expected = counterReach(s.scale);
    expect(reach).toBeLessThanOrEqual(expected.reach + 1e-3);
    expect(reach).toBeGreaterThan(0.9 * expected.reach);
    expect(reach + COUNTER.margin).toBeLessThanOrEqual(s.free);
    // at rest the half-open flower is smaller than the open one
    let rest = 0;
    forTurnedVertices(petals, [0], (x, _y, z) => { rest = Math.max(rest, Math.hypot(x - s.x, z - s.z)); }, [0]);
    expect(rest).toBeLessThan(reach - 3);
  });

  it('opens one petal after another, the beat only lifts them a few degrees, and at rest nothing is turned', () => {
    expect(petalAngle(0, 0, 0)).toBe(0);
    expect(petalAngle(9, 0, 0)).toBe(0);
    for (let k = 0; k < COUNTER_PETALS; k++) expect(petalAngle(k, 1, 0)).toBeCloseTo(COUNTER.swing, 9);
    // petal 0 is ahead of petal 9 while it opens
    expect(petalAngle(0, 0.4, 0)).toBeGreaterThan(petalAngle(9, 0.4, 0));
    let prev = -1;
    for (let o = 0; o <= 1.0001; o += 0.05) {
      const v = petalAngle(4, o, 0);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(petalAngle(3, 0.5, 1) - petalAngle(3, 0.5, 0)).toBeCloseTo(COUNTER.breath, 9);
    expect((COUNTER.breath * 180) / Math.PI).toBeLessThan(3);
    // the last petal has finished by the time the opening is done
    expect(9 * COUNTER.stagger + COUNTER.easeSpan).toBeLessThanOrEqual(1);
  });
});

// ───────────────────────────── 7. what is found ─────────────────────────────

describe('the counter reads the saved profile and lights petals, with no overlay', () => {
  /** Runs the parts for `seconds` in frames of a tenth of a second (the most a frame counts for). */
  const advance = (built: Built, seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 10); i++) update(built, 0.1, null);
  };
  const aLit = (built: Built, petal: number): number[] => {
    const g = built.counterMeshes.get('syn:counter:petals')!.geometry;
    const a = g.getAttribute('aPetal');
    const lit = g.getAttribute('aLit');
    const out = new Set<number>();
    for (let i = 0; i < a.count; i++) if (a.getX(i) === petal) out.add(Math.round(lit.getX(i) * 1000) / 1000);
    return [...out];
  };

  it('lights the petals of the ids the profile has saved, and only those (a stale id lights nothing)', () => {
    expect(litPetalsOf(layout, ['rabbit-hole', 'lotus-crown'])).toEqual([0, 8]);
    expect(litPetalsOf(layout, ['egos-third-eye'])).toEqual([9]);
    expect(litPetalsOf(layout, ['nope', 'rabbit', '', 'the-third-eye-of-another-build'])).toEqual([]);
    expect(litPetalsOf(layout, RIDE_ROUTE_DEFS.map((d) => d.secretId).concat(RIDE_AIR_EYE.id))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    disk.clear();
    save('synesthesia', 'rabbit-hole', 'lotus-crown', 'egos-third-eye');
    expect(savedSecretIds('synesthesia')).toEqual(['rabbit-hole', 'lotus-crown', 'egos-third-eye']);
    const built = build('high');
    expect(aLit(built, 0)).toEqual([1]);
    expect(aLit(built, 8)).toEqual([1]);
    expect(aLit(built, 9)).toEqual([1]);
    for (const k of [1, 2, 3, 4, 5, 6, 7]) expect(aLit(built, k), `petal ${k}`).toEqual([0]);
    // the drawings and the lamps carry the same state
    const marks = built.counterMeshes.get('syn:counter:marks')!.geometry;
    const ma = marks.getAttribute('aPetal');
    const ml = marks.getAttribute('aLit');
    for (let i = 0; i < ma.count; i++) expect(ml.getX(i)).toBe([0, 8, 9].includes(ma.getX(i)) ? 1 : 0);
    built.parts.dynamics.forEach((d) => d.dispose());
    disk.clear();
  });

  it('shows an empty profile as ten unlit petals, a damaged one the same, and another course\'s finds not at all', () => {
    disk.clear();
    let built = build('high');
    for (let k = 0; k < COUNTER_PETALS; k++) expect(aLit(built, k)).toEqual([0]);
    built.parts.dynamics.forEach((d) => d.dispose());
    disk.set(PROFILE_KEY, '{ not json');
    expect(savedSecretIds('synesthesia')).toEqual([]);
    built = build('high');
    for (let k = 0; k < COUNTER_PETALS; k++) expect(aLit(built, k)).toEqual([0]);
    built.parts.dynamics.forEach((d) => d.dispose());
    disk.clear();
    save('solaris', 'rabbit-hole');
    save('ironvale', 'lotus-crown');
    expect(savedSecretIds('synesthesia')).toEqual([]);
    built = build('high');
    for (let k = 0; k < COUNTER_PETALS; k++) expect(aLit(built, k)).toEqual([0]);
    built.parts.dynamics.forEach((d) => d.dispose());
    disk.clear();
  });

  it('a find during a race lights its petal there and then, easing in over LIT_EASE_S, and only the player\'s', () => {
    disk.clear();
    const built = build('high');
    const handle = counterOf(built.ctx)!;
    const bus = built.ctx.bus;
    const organ = RIDE_ROUTE_BRANCH.organ;
    // a rival's find lights nothing; a find with no branch and no value lights nothing
    bus.emit('secret', 3, 7, null, 0, organ, 'The Organ Pipes');
    bus.emit('secret', 0, -1, null, 0, -1, '');
    expect(Array.from(handle.lights.target)).toEqual(new Array(10).fill(0));
    // the player's: the route's own petal (7), lit by its branch even if the value says otherwise
    bus.emit('secret', 0, 99, null, 0, organ, 'The Organ Pipes');
    expect(handle.lights.target[7]).toBe(1);
    expect(handle.lights.level[7]).toBe(0);
    expect(aLit(built, 7)).toEqual([0]);
    advance(built, 0.5);
    expect(handle.lights.level[7]).toBeCloseTo(0.5 / LIT_EASE_S, 5);
    const half = aLit(built, 7)[0]!;
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    advance(built, 1.5);
    expect(handle.lights.level[7]).toBe(1);
    expect(aLit(built, 7)).toEqual([1]);
    // and it stays: a find is not forgotten by the next event
    bus.emit('secret', 0, 7, null, 0, organ, 'The Organ Pipes');
    advance(built, 1);
    expect(aLit(built, 7)).toEqual([1]);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the air-only gold core lights the tenth petal, and no other pickup does', () => {
    disk.clear();
    const built = build('high');
    const handle = counterOf(built.ctx)!;
    const air = layout.airSecret!;
    built.ctx.bus.emit('pickup', 0, 0, null, 0, air.pickup + 1);
    built.ctx.bus.emit('pickup', 2, 0, null, 0, air.pickup);
    expect(handle.lights.target[9]).toBe(0);
    built.ctx.bus.emit('pickup', 0, 0, null, 0, air.pickup);
    expect(handle.lights.target[9]).toBe(1);
    expect(handle.lights.target[8]).toBe(0);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('reads the profile again at every race start: a cleared one unlights, one that has grown lights more', () => {
    disk.clear();
    save('synesthesia', 'rabbit-hole');
    const built = build('high');
    const handle = counterOf(built.ctx)!;
    expect(Array.from(handle.lights.level).filter((v) => v === 1)).toHaveLength(1);
    // found elsewhere since (another tab, another race): the next race shows it at once
    save('synesthesia', 'lava-lamp-grotto');
    built.ctx.bus.emit('race:start');
    expect(Array.from(handle.lights.level).filter((v) => v === 1)).toHaveLength(2);
    expect(aLit(built, 1)).toEqual([1]);
    // a profile that was cleared
    disk.clear();
    built.ctx.bus.emit('race:start');
    for (let k = 0; k < COUNTER_PETALS; k++) expect(aLit(built, k)).toEqual([0]);
    // a find this race lights; the next race start (a new race) shows what the profile says, which is what is saved
    built.ctx.bus.emit('secret', 0, 4, null, 0, RIDE_ROUTE_BRANCH.heart, 'The Heart Chamber');
    advance(built, 2);
    expect(aLit(built, 4)).toEqual([1]);
    built.ctx.bus.emit('race:start');
    expect(aLit(built, 4)).toEqual([0]);
    built.parts.dynamics.forEach((d) => d.dispose());
    disk.clear();
  });

  it('stops listening when the runtime is disposed', () => {
    disk.clear();
    const built = build('high');
    const handle = counterOf(built.ctx)!;
    const bus = built.ctx.bus;
    built.parts.dynamics.forEach((d) => d.dispose());
    expect(counterOf(built.ctx)).toBeUndefined();
    bus.emit('secret', 0, 2, null, 0, RIDE_ROUTE_BRANCH.eye, 'The Third Eye');
    expect(handle.lights.target[2]).toBe(0);
  });

  it('works out which petal an event is for: the route\'s own, else the value, else none', () => {
    expect(petalOfSecretEvent(layout, RIDE_ROUTE_BRANCH.mirror, 0)).toBe(6);
    expect(petalOfSecretEvent(layout, RIDE_ROUTE_BRANCH.bloom, -1)).toBe(8);
    expect(petalOfSecretEvent(layout, 0, 5)).toBe(5);
    expect(petalOfSecretEvent(layout, -1, 12)).toBe(-1);
    expect(petalOfSecretEvent(layout, 99, 1.5)).toBe(-1);
    expect(petalOfSecretEvent(layout, Number.NaN, 3)).toBe(3);
  });

  it('PetalLights eases a petal in a step at a time, never faster than LIT_EASE_S, and never changes what did not change', () => {
    const l = new PetalLights();
    expect(l.step(1)).toBe(false);
    l.setAll([2, 5], true);
    expect(Array.from(l.level)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 0, 0]);
    expect(l.step(1)).toBe(false);
    l.light(7);
    l.light(-1);
    l.light(10);
    expect(l.target[7]).toBe(1);
    let steps = 0;
    let prev = 0;
    while (l.step(1 / 120)) {
      steps++;
      expect(l.level[7]! - prev).toBeLessThanOrEqual(1 / 120 / LIT_EASE_S + 1e-6);
      prev = l.level[7]!;
    }
    expect(steps / 120).toBeCloseTo(LIT_EASE_S, 1);
    // a long frame is taken as at most a tenth of a second: it cannot jump
    const k = new PetalLights();
    k.light(1);
    k.step(5);
    expect(k.level[1]).toBeCloseTo(0.1 / LIT_EASE_S, 6);
    // setAll unlights what is no longer found, easing when it is not instant
    l.setAll([2], false);
    expect(l.target[5]).toBe(0);
    expect(l.level[5]).toBe(1);
    l.step(0.1);
    expect(l.level[5]).toBeLessThan(1);
  });
});

// ───────────────────────────── 8. the bloom ─────────────────────────────

describe('the bloom follows the catastrophe', () => {
  it('reads closed with no world, and half-open before it is armed', () => {
    const out = createBloomState();
    const i = bloomIndexOf(layout);
    expect(readBloom(null, i, out)).toBe(out);
    expect(out).toEqual({ open: 0, reveal: 0, phase: 0 });
    readBloom(worldAt(0, 50), i, out);
    expect(out).toEqual({ open: 0, reveal: 0, phase: 0 });
    // a layout with no bloom, an index out of range
    readBloom(worldAt(2, 50), -1, out);
    expect(out.phase).toBe(0);
    readBloom(worldAt(2, 50), 99, out);
    expect(out.phase).toBe(0);
  });

  it('opens over the fall (phase 1), from the moment it is triggered to the bar-locked impact, on a smooth curve', () => {
    const out = createBloomState();
    const i = bloomIndexOf(layout);
    readBloom(worldAt(1, 100, 100, 104.4), i, out);
    expect(out).toEqual({ open: 0, reveal: 0, phase: 1 });
    readBloom(worldAt(1, 102.2, 100, 104.4), i, out);
    expect(out.open).toBeCloseTo(0.5, 6);
    readBloom(worldAt(1, 104.3, 100, 104.4), i, out);
    expect(out.open).toBeGreaterThan(0.99);
    expect(out.reveal).toBe(0);
    let prev = -1;
    for (let t = 99; t <= 105; t += 0.05) {
      const v = readBloom(worldAt(1, t, 100, 104.4), i, out).open;
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    // a fall of under half a second is taken as half a second (no jump)
    readBloom(worldAt(1, 100.1, 100, 100.05), i, out);
    expect(out.open).toBeCloseTo(smoothstep(0, 1, 0.2), 6);
  });

  it('stays open once it has landed, and the room grows over BLOOM_REVEAL_S from the landing', () => {
    const out = createBloomState();
    const i = bloomIndexOf(layout);
    readBloom(worldAt(2, 104.4, 100, 104.4), i, out);
    expect(out).toEqual({ open: 1, reveal: 0, phase: 2 });
    readBloom(worldAt(2, 104.4 + BLOOM_REVEAL_S / 2, 100, 104.4), i, out);
    expect(out.reveal).toBeCloseTo(0.5, 6);
    readBloom(worldAt(2, 104.4 + BLOOM_REVEAL_S, 100, 104.4), i, out);
    expect(out.reveal).toBe(1);
    readBloom(worldAt(2, 5000, 100, 104.4), i, out);
    expect(out).toEqual({ open: 1, reveal: 1, phase: 2 });
    // a client that joined late has the landing already behind it (no impact time kept)
    readBloom(worldAt(2, 5, -1, -1), i, out);
    expect(out.reveal).toBe(1);
    // nonsense times read as the start, never as NaN
    readBloom({ ...worldAt(2, Number.NaN), time: Number.NaN }, i, out);
    expect(Number.isFinite(out.open + out.reveal)).toBe(true);
  });

  it('turns the flower\'s petals through the world the runtime hands its dynamics', () => {
    const built = build('high');
    const handle = counterOf(built.ctx)!;
    expect(handle.open.value).toBe(0);
    update(built, 0.016, worldAt(0, 50));
    expect(handle.open.value).toBe(0);
    update(built, 0.016, worldAt(1, 102.2, 100, 104.4));
    expect(handle.open.value).toBeCloseTo(0.5, 6);
    update(built, 0.016, worldAt(2, 110, 100, 104.4));
    expect(handle.open.value).toBe(1);
    // a menu has no world: the half-open flower
    update(built, 0.016, null);
    expect(handle.open.value).toBe(0);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the front that grows a wall petal reaches the top of every petal by the end of the reveal, and starts later down the route', () => {
    for (let k = 0; k < 12; k++) {
      expect(revealFront(k, 0)).toBe(0);
      expect(revealFront(k, 1)).toBeGreaterThanOrEqual(1);
      let prev = -1;
      for (let r = 0; r <= 1.0001; r += 0.02) {
        const v = revealFront(k, r);
        expect(v).toBeGreaterThanOrEqual(prev);
        expect(v).toBeLessThanOrEqual(1.05);
        prev = v;
      }
    }
    // a later petal is behind an earlier one at the same moment, by the stagger up to its cap
    expect(revealFront(0, 0.5)).toBeGreaterThan(revealFront(4, 0.5));
    expect(revealFront(20, 0.5)).toBeCloseTo(revealFront(9, 0.5), 9);
    // the front rises smoothly: at most 1.5 petal heights a second (a bright line passes once, never repeats)
    const dt = 1 / 120;
    let fastest = 0;
    for (let t = 0; t < BLOOM_REVEAL_S; t += dt) {
      const a = smoothstep(0, 1, t / BLOOM_REVEAL_S);
      const b = smoothstep(0, 1, (t + dt) / BLOOM_REVEAL_S);
      fastest = Math.max(fastest, Math.abs(revealFront(0, b) - revealFront(0, a)) / dt);
    }
    expect(fastest).toBeLessThan(2.5);
  });
});

// ───────────────────────────── 9. the room ─────────────────────────────

describe('the Lotus Crown', () => {
  it('is five meshes, each named for what it is', () => {
    expect([...high.roomMeshes.keys()].sort()).toEqual([...ROOM_MESHES].sort());
    for (const [name, m] of high.roomMeshes) {
      expect(m.parent, name).toBe(high.parts.root);
      expect(m.geometry.getAttribute('position').count, name).toBeGreaterThan(50);
    }
  });

  it('is not on screen before the lotus has landed, and is on screen after (the registry\'s gate)', () => {
    const built = build('high');
    const gate = roomGate(built.ctx, built.room);
    expect(gate.catastrophe).toBe(BLOOM_ID);
    gate.watch(built.roomCull!.objects);
    for (const m of built.roomCull!.objects) expect(m.visible, m.name).toBe(false);
    update(built, 0.016, worldAt(0, 50));
    for (const m of built.roomCull!.objects) expect(m.visible, `${m.name} armed`).toBe(false);
    update(built, 0.016, worldAt(1, 102, 100, 104.4));
    for (const m of built.roomCull!.objects) expect(m.visible, `${m.name} falling`).toBe(false);
    update(built, 0.016, worldAt(2, 105, 100, 104.4));
    for (const m of built.roomCull!.objects) expect(m.visible, `${m.name} landed`).toBe(true);
    // and no world (a menu) keeps it away
    update(built, 0.016, null);
    for (const m of built.roomCull!.objects) expect(m.visible, `${m.name} menu`).toBe(false);
    // the counter, by contrast, is never gated: it is the clue, it is always there
    for (const m of built.counterCull!.objects) expect(m.visible, m.name).toBe(true);
    built.parts.dynamics.forEach((d) => d.dispose());
  });

  it('grows its petal walls from the water once landed: the reveal uniform follows the world, a menu shows it whole', () => {
    const built = build('high');
    const reveal = bloomRevealOf(built.ctx)!;
    expect(reveal).toBeDefined();
    update(built, 0.016, worldAt(0, 50));
    expect(reveal.value).toBe(0);
    update(built, 0.016, worldAt(2, 104.4 + BLOOM_REVEAL_S / 2, 100, 104.4));
    expect(reveal.value).toBeCloseTo(0.5, 6);
    update(built, 0.016, worldAt(2, 200, 100, 104.4));
    expect(reveal.value).toBe(1);
    update(built, 0.016, null);
    expect(reveal.value).toBe(1);
    built.parts.dynamics.forEach((d) => d.dispose());
    expect(bloomRevealOf(built.ctx)).toBeUndefined();
  });

  it('casts its four lights (three along the route, one at the sigil) only once it exists, and the flower\'s two always', () => {
    const built = build('high');
    const sources = (built.parts.lights as unknown as { sources: Array<{ pulse?: (t: number) => number }> }).sources;
    expect(built.parts.lights.count).toBe(6);
    const gated = sources.filter((s) => s.pulse !== undefined);
    expect(gated).toHaveLength(4);
    expect(sources.filter((s) => s.pulse === undefined)).toHaveLength(2);
    for (const s of gated) expect(s.pulse!(0), 'before the lotus has landed').toBe(0);
    update(built, 0.016, worldAt(1, 102, 100, 104.4));
    for (const s of gated) expect(s.pulse!(0), 'while it falls').toBe(0);
    update(built, 0.016, worldAt(2, 105, 100, 104.4));
    for (const s of gated) expect(s.pulse!(0), 'once it has landed').toBe(1);
    built.parts.dynamics.forEach((d) => d.dispose());
  });
});

// ───────────────────────────── 10. the petal walls ─────────────────────────────

describe('the petal walls', () => {
  const plan = (): WallPetal[] => planWallPetals(high.ctx, high.shared, high.room);

  it('stand along both banks, 64 m apart on a side (the registered pitch) and the two sides half a pitch apart', () => {
    const petals = plan();
    expect(petals.length).toBeGreaterThanOrEqual(5);
    expect(WALL_PETAL.pitchM).toBe(SYN_PATTERNS.crownPetals.periodM);
    expect(WALL_PETAL.sideOffset).toBe(WALL_PETAL.pitchM / 2);
    for (const side of [-1, 1] as const) {
      const mine = petals.filter((p) => p.side === side).map((p) => p.s);
      expect(mine.length, `side ${side}`).toBeGreaterThanOrEqual(2);
      for (let i = 0; i + 1 < mine.length; i++) expect(mine[i + 1]! - mine[i]!).toBeGreaterThanOrEqual(WALL_PETAL.pitchM - 1e-6);
      for (const s of mine) expect((s - WALL_PETAL.firstS - (side === 1 ? WALL_PETAL.sideOffset : 0)) % WALL_PETAL.pitchM).toBeCloseTo(0, 6);
    }
    // in the order of the route, numbered from 0, within the room
    petals.forEach((p, i) => {
      expect(p.k).toBe(i);
      if (i > 0) expect(p.s).toBeGreaterThanOrEqual(petals[i - 1]!.s);
      expect(p.s).toBeGreaterThanOrEqual(14);
      expect(p.s).toBeLessThanOrEqual(high.room.length - 50);
    });
    // the pitch is slow enough that its paint may be as bold as it likes
    expect(patternIsSafe(SYN_PATTERNS.crownPetals)).toBe(true);
    expect(patternHz(SYN_PATTERNS.crownPetals)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
  });

  it('every petal is moved out from the water until it clears every channel, never nearer than 4.5 m', () => {
    for (const p of plan()) {
      expect(p.outside).toBeGreaterThanOrEqual(WALL_PETAL.outside);
      expect(p.outside).toBeLessThanOrEqual(WALL_PETAL.outside + WALL_PETAL.extraMax + 1e-9);
      const f = high.ctx.frame(high.room.branch, p.s, 0, 0, {} as TrackFrame);
      expect(p.hw).toBeCloseTo(f.halfWidth, 6);
    }
  });

  it('rises from under the sea, leans in over the water only above 24 m, and ends in a point', () => {
    expect(wallHeight(0)).toBe(WALL_PETAL.root);
    expect(wallHeight(1)).toBe(WALL_PETAL.height);
    expect(wallHeight(0)).toBeLessThan(-1);
    expect(wallLean(0)).toBe(0);
    expect(wallLean(WALL_PETAL.leanHigh)).toBeCloseTo(WALL_PETAL.leanLow, 9);
    expect(wallLean(WALL_PETAL.height)).toBeCloseTo(WALL_PETAL.leanLow + WALL_PETAL.leanTop, 9);
    for (let h = 0; h <= WALL_PETAL.height; h += 0.5) expect(wallLean(h + 0.5)).toBeGreaterThanOrEqual(wallLean(h) - 1e-9);
    // below 24 m the centre line is always farther out than the water's edge by more than a metre
    expect(WALL_PETAL.outside - WALL_PETAL.leanLow).toBeGreaterThan(1.5);
    expect(WALL_PETAL.height).toBeGreaterThan(30);
    expect(WALL_PETAL.halfWidth * 2).toBeLessThan(WALL_PETAL.pitchM / 4);
  });

  it('keeps every surface point out of every channel below 24 m, and the part that leans over the water is over 24 m up', () => {
    const f = {} as TrackFrame;
    const p: V3 = [0, 0, 0];
    let checked = 0;
    let lowestOver = Infinity;
    for (const petal of plan()) {
      for (let r = 0; r <= 24; r++) {
        for (let c = 0; c <= 20; c++) {
          wallPetalPoint(high.ctx, high.room.branch, petal, r / 24, (c / 20) * 2 - 1, f, p);
          checked++;
          expect(channels.intrusion(p[0], p[1], p[2]), `petal ${petal.k} t ${r / 24}`).toBeNull();
        }
      }
      // the part of the centre line that is over the route's own water is high
      for (let r = 0; r <= 200; r++) {
        const t = r / 200;
        wallPetalPoint(high.ctx, high.room.branch, petal, t, 0, f, p);
        const u = (p[0] - f.cx) * f.rx + (p[2] - f.cz) * f.rz;
        if (Math.abs(u) < petal.hw) lowestOver = Math.min(lowestOver, wallHeight(t));
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(lowestOver).toBeGreaterThanOrEqual(24);
  });

  it('the mesh is exactly the plan: its petals are the plan\'s, every hue is one of the warm run, and the height share runs 0 to 1', () => {
    const m = high.roomMeshes.get('syn:room:bloom:petals')!;
    const a = m.geometry.getAttribute('aPetal');
    const petals = plan();
    const seen = new Set<number>();
    for (let i = 0; i < a.count; i++) {
      seen.add(a.getX(i));
      const k = a.getX(i);
      expect(a.getW(i)).toBeCloseTo(BLOOM_WALL_HUES[k % BLOOM_WALL_HUES.length]! + 0.013 * Math.floor(k / BLOOM_WALL_HUES.length), 6);
      expect(a.getZ(i)).toBeGreaterThanOrEqual(0);
      expect(a.getZ(i)).toBeLessThanOrEqual(1);
    }
    expect([...seen].sort((x, y) => x - y)).toEqual(petals.map((p) => p.k));
    expect(BLOOM_WALL_HUES).toHaveLength(4);
    expect(BLOOM_WALL_HUES[0]).toBe(BLOOM_HUE);
  });
});

// ───────────────────────────── 11. the crown ─────────────────────────────

describe('the crown', () => {
  it('stands over the widest basin of the route, a golden arch with its sides outside the water and its top 36 m over it', () => {
    const plan = planCrown(high.ctx, high.room);
    const f = high.ctx.frame(high.room.branch, plan.s, 0, 0, {} as TrackFrame);
    expect(plan.hw).toBe(f.halfWidth);
    expect(plan.hw).toBeGreaterThanOrEqual(19);
    // the widest of the route (anywhere from CROWN.from to the tail)
    for (let s = CROWN.from; s <= high.room.length - 50; s += 4) {
      expect(high.ctx.frame(high.room.branch, s, 0, 0, f).halfWidth).toBeLessThanOrEqual(plan.hw + 0.05 + 1e-6);
    }
    const top = crownPoint(high.ctx, high.room, plan, Math.PI / 2);
    const mid = high.ctx.frame(high.room.branch, plan.s, 0, 0, {} as TrackFrame);
    expect(top[1] - mid.y).toBeCloseTo(CROWN.top, 6);
    const foot = crownPoint(high.ctx, high.room, plan, 0);
    const toFoot = (foot[0] - mid.cx) * mid.rx + (foot[2] - mid.cz) * mid.rz;
    expect(Math.abs(toFoot)).toBeCloseTo(plan.hw + CROWN.feet, 3);
    expect(CROWN.top).toBeGreaterThanOrEqual(24 + 8);
  });

  it('the whole arch and its spikes keep out of every channel: where it crosses the water it is over 24 m up', () => {
    const plan = planCrown(high.ctx, high.room);
    const mid = high.ctx.frame(high.room.branch, plan.s, 0, 0, {} as TrackFrame);
    let crossing = Infinity;
    for (let i = 0; i <= 200; i++) {
      const p = crownPoint(high.ctx, high.room, plan, (Math.PI * i) / 200);
      expect(channels.intrusion(p[0], p[1], p[2]), `arch ${i}`).toBeNull();
      const u = (p[0] - mid.cx) * mid.rx + (p[2] - mid.cz) * mid.rz;
      if (Math.abs(u) < plan.hw) crossing = Math.min(crossing, p[1] - mid.y);
    }
    expect(crossing).toBeGreaterThanOrEqual(24.5);
    const pos = high.roomMeshes.get('syn:room:bloom:crown')!.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(200);
    for (let i = 0; i < pos.count; i++) expect(channels.intrusion(pos.getX(i), pos.getY(i), pos.getZ(i)), `crown vertex ${i}`).toBeNull();
  });
});

// ───────────────────────────── 12. the petal ramp's dressing ─────────────────────────────

describe('the dressing at the petal ramp', () => {
  const dress = () => planRampDress(high.ctx, high.shared)!;

  it('five buds stand along the lagoon\'s left bank at the ramp, outside the water, 13 m apart', () => {
    const d = dress();
    const ramp = petalRampOf(layout)!;
    expect(d.side).toBe(-1);
    expect(d.buds).toHaveLength(RAMP_DRESS.budOffsets.length);
    d.buds.forEach((b, i) => {
      expect(b.s).toBe(ramp.s + RAMP_DRESS.budOffsets[i]!);
      const f = high.ctx.frame(0, b.s, 0, 0, {} as TrackFrame);
      const u = (b.x - f.cx) * f.rx + (b.z - f.cz) * f.rz;
      expect(u, `bud ${i} is on the left`).toBeLessThan(-f.halfWidth - 2.5);
      expect(channels.intrusion(b.x, b.y + RAMP_DRESS.budHeight, b.z)).toBeNull();
      expect(BLOOM_WALL_HUES).toContain(b.hue);
    });
    for (let i = 0; i + 1 < d.buds.length; i++) expect(d.buds[i + 1]!.s - d.buds[i]!.s).toBe(13);
    // they are along the ramp's own stretch, not far off
    expect(Math.min(...d.buds.map((b) => b.s))).toBeGreaterThan(ramp.s - 40);
    expect(Math.max(...d.buds.map((b) => b.s))).toBeLessThan(ramp.s + 40);
  });

  it('the lotus sigil stands 40 m before the ramp, facing the oncoming boat and the lagoon, ten petals with nine lit (petal 8 + 1)', () => {
    const d = dress();
    const ramp = petalRampOf(layout)!;
    const sigil = d.sigil!;
    expect(sigil).not.toBeNull();
    const f = high.ctx.frame(0, ramp.s - RAMP_DRESS.sigilBefore, 0, 0, {} as TrackFrame);
    // the plane's normal looks back down the lagoon (against travel) and across it (toward the right)
    expect(sigil.nx * f.tx + sigil.nz * f.tz).toBeLessThan(0);
    expect(sigil.nx * f.rx + sigil.nz * f.rz).toBeGreaterThan(0.5);
    expect(Math.hypot(sigil.nx, sigil.nz)).toBeCloseTo(1, 9);
    expect(sigil.y - f.y).toBeCloseTo(RAMP_DRESS.sigilHeight, 6);
    expect(sigil.footY).toBe(f.y - 3);
    expect(RAMP_DRESS.sigilPetals).toBe(COUNTER_PETALS);
    // the lit petal is the Lotus Crown's own on the counter
    expect(RAMP_DRESS.sigilLit).toBe(RIDE_ROUTE_DEFS.find((r) => r.key === 'bloom')!.petal);
    expect(sigilLitCount(RAMP_DRESS.sigilLit)).toBe(9);
    // the whole flower of it, post and buds and all, is out of every channel
    const m = high.roomMeshes.get('syn:room:bloom:ramp')!;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(channels.intrusion(pos.getX(i), pos.getY(i), pos.getZ(i)), `ramp mesh vertex ${i}`).toBeNull();
    // and the lit petal is brighter than the others: it has the glow the rest have not (one number a vertex)
    const a = m.geometry.getAttribute('aTone');
    const glows = new Set<number>();
    for (let i = 0; i < a.count; i++) glows.add(Math.round(a.getY(i) * 100) / 100);
    expect([...glows].some((g) => g >= 1.5)).toBe(true);
  });

  it('two streams of notes, 12 m apart, glide a step toward the ramp every three seconds, tiny, steady and out of every channel', () => {
    const d = dress();
    expect(RAMP_DRESS.notePitch).toBe(SYN_PATTERNS.notes.periodM);
    expect(RAMP_DRESS.noteDriftS).toBe(3);
    expect(d.notes.length).toBeGreaterThanOrEqual(8);
    for (const stage of [0, 1]) {
      const stream = d.notes.filter((n) => n.stage === stage);
      expect(stream.length, `stream ${stage}`).toBeGreaterThanOrEqual(3);
      expect(stream.filter((n) => (n.ends & 1) === 1)).toHaveLength(1);
      expect(stream.filter((n) => (n.ends & 2) === 2)).toHaveLength(1);
    }
    for (const n of d.notes) {
      // a glide is one pitch toward the ramp, forward along the bank
      const run = Math.hypot(n.dx, n.dz);
      expect(run).toBeGreaterThan(8);
      expect(run).toBeLessThan(14);
      for (const t of [0, 0.5, 1]) expect(channels.intrusion(n.x + n.dx * t, n.y + n.dy * t, n.z + n.dz * t)).toBeNull();
      expect(n.phase).toBeGreaterThanOrEqual(0);
      expect(n.phase).toBeLessThan(1);
    }
    // tiny steady emitters: the registered pattern's area is under the exemption for small emitters
    expect(SYN_PATTERNS.notes.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    expect(patternIsSafe(SYN_PATTERNS.notes)).toBe(true);
    expect(RAMP_DRESS.noteRadius * 2).toBeLessThan(1.5);
  });

  it('a mote mesh covers every place its motes glide to', () => {
    const m = high.roomMeshes.get('syn:room:bloom:notes')!;
    const sphere = m.geometry.boundingSphere!;
    const pos = m.geometry.getAttribute('position');
    const drift = m.geometry.getAttribute('aDrift');
    for (let i = 0; i < pos.count; i += 7) {
      for (const t of [0, 1]) {
        const p = new THREE.Vector3(pos.getX(i) + drift.getX(i) * t, pos.getY(i) + drift.getY(i) * t, pos.getZ(i) + drift.getZ(i) * t);
        expect(p.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-6);
      }
    }
  });
});

// ───────────────────────────── 13. the owner's rules ─────────────────────────────

describe('the rules of the course hold', () => {
  const sources = import.meta.glob(
    ['../src/tracks/scenery/synesthesia/interiors/bloom.ts', '../src/tracks/scenery/synesthesia/ride/counter.ts'],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;

  it('adds nothing that is a screen overlay, a filter, text or a warning, and nothing that strobes', () => {
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [name, m] of [...high.counterMeshes, ...high.roomMeshes]) {
      const material = m.material as THREE.Material;
      expect(material.name.startsWith('syn:'), `${name} material ${material.name}`).toBe(true);
      expect(material.transparent, `${name} is opaque`).toBe(false);
      expect(material.blending, `${name} does not blend`).toBe(THREE.NormalBlending);
      expect(material.depthWrite, `${name} writes depth`).toBe(true);
      expect(m.frustumCulled, `${name} is culled with the view`).toBe(true);
      expect(m.parent, `${name} is in the world`).toBe(high.parts.root);
      expect(m.castShadow).toBe(false);
    }
    for (const [file, source] of Object.entries(sources)) {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const forbidden of [
        /\buBeatImpulse\b/, /\bu(Bass|Mids|Highs|Bands)\b/, /\bSprite\b/, /\bCanvasTexture\b/, /\bTextGeometry\b/, /Math\.random/,
        /document\./, /innerHTML/, /\.camera\b/, /fullscreen/i, /\boverlay\b/i, /\bpostprocess/i, /strobe|flash\(/i, /console\./,
        /AdditiveBlending/, /additiveMaterial/, /transparent\s*=\s*true/,
      ]) {
        expect(code, `${file} must not contain ${forbidden}`).not.toMatch(forbidden);
      }
      // a warning about the visuals is a string with these words in it
      expect(source, file).not.toMatch(/warning|photosensitiv|epilep|seizure/i);
      // the flower is a thing in the world: it never draws to a canvas or the HUD
      expect(code, file).not.toMatch(/getContext|createElement|requestAnimationFrame/);
    }
  });

  it('every pattern the pieces repeat is registered and safe at the course\'s top speed', () => {
    for (const spec of [SYN_PATTERNS.crownPetals, SYN_PATTERNS.notes, SYN_PATTERNS.roomRims]) expect(patternIsSafe(spec), spec.name).toBe(true);
    expect(COUNTER_PATTERN).toBe(SYN_PATTERNS.crownPetals);
    expect(patternHz(SYN_PATTERNS.crownPetals)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    const code = Object.values(sources).join('\n');
    expect(code).toMatch(/pitchM: SYN_PATTERNS\.crownPetals\.periodM/);
    expect(code).toMatch(/notePitch: SYN_PATTERNS\.notes\.periodM/);
    expect(code).not.toMatch(/registerPattern/);
  });

  it('the petals pass a boat with equal-luminance neighbours: whatever the hue drift and Trip Intensity, two neighbours differ by far less than the rule\'s limit', () => {
    const jewel = (turns: number): [number, number, number] => {
      const n = DMT_JEWELS.length;
      const x = (((turns % 1) + 1) % 1) * n;
      let c: [number, number, number] = [...DMT_JEWELS[0]!] as [number, number, number];
      for (let i = 0; i < n; i++) {
        const nx = DMT_JEWELS[(i + 1) % n]!;
        const t = smoothstep(0.2, 0.8, x - i);
        c = [c[0] + (nx[0] - c[0]) * t, c[1] + (nx[1] - c[1]) * t, c[2] + (nx[2] - c[2]) * t];
      }
      return c;
    };
    /** The wall grade of the shader on the CPU: the colour's luminance after the ceiling, and its brightest-channel stand-in. */
    const graded = (turns: number, intensity: number): number => {
      const c = jewel(turns);
      const grey = c[0] * LUMA_R + c[1] * LUMA_G + c[2] * LUMA_B;
      const sat = lerp(WORLD_SATURATION[0], WORLD_SATURATION[1], intensity) * BACKDROP_CONTRAST;
      const level = lerp(WORLD_LEVEL[0], WORLD_LEVEL[1], intensity);
      const rich = c.map((v) => (grey * (1 - sat) + v * sat) * level);
      const y = rich[0]! * LUMA_R + rich[1]! * LUMA_G + rich[2]! * LUMA_B;
      return y * ceilingScale(y, Math.max(...rich), worldCeiling('wall', intensity)) * BACKDROP_LIGHT;
    };
    // the shader (ride/counter.ts petalMaterial): the wall grade, the equalising factor, then the lit or unlit share
    const body = (turns: number, intensity: number, share: number): number => {
      const y = graded(turns, intensity);
      const target = worldCeiling('wall', intensity) * BACKDROP_LIGHT * PETAL_TARGET_SHARE;
      const even = Math.min(PETAL_FACTOR_MAX, Math.max(PETAL_FACTOR_MIN, lerp(1, target / Math.max(y, 1e-4), PETAL_EQUALIZE)));
      return y * even * share;
    };
    let worst = 0;
    let worstWithout = 0;
    for (const intensity of [0, 0.35, 0.65, 1]) {
      for (let drift = 0; drift < 1; drift += 0.01) {
        for (let k = 0; k < COUNTER_PETALS; k++) {
          const a = petalHue(k) + drift;
          const b = petalHue((k + 1) % COUNTER_PETALS) + drift;
          for (const [sa, sb] of [[1, 1], [1, UNLIT_BODY_SHARE], [UNLIT_BODY_SHARE, 1], [UNLIT_BODY_SHARE, UNLIT_BODY_SHARE]] as const) {
            worst = Math.max(worst, Math.abs(body(a, intensity, sa) - body(b, intensity, sb)));
          }
          // the same without the equalising (a jewel against a jewel, lit and unlit in every pairing)
          for (const [sa, sb] of [[1, 1], [1, UNLIT_BODY_SHARE], [UNLIT_BODY_SHARE, 1], [UNLIT_BODY_SHARE, UNLIT_BODY_SHARE]] as const) {
            worstWithout = Math.max(worstWithout, Math.abs(graded(a, intensity) * sa - graded(b, intensity) * sb));
          }
        }
      }
    }
    // the uncorrected ring was at the edge of the rule (about 0.1 against 0.095); the equalised one is far under it, glow factor included
    expect(worstWithout).toBeGreaterThan(PATTERN_MAX_CONTRAST - 0.005);
    expect(worst * 1.25).toBeLessThan(PATTERN_MAX_CONTRAST * 0.6);
    expect(worst).toBeLessThan(0.05);
    // the constants the proof stands on
    expect(PETAL_EQUALIZE).toBeGreaterThanOrEqual(0.5);
    expect(PETAL_FACTOR_MIN).toBeGreaterThan(0.3);
    expect(PETAL_FACTOR_MAX).toBeLessThan(2.5);
    expect(LIT_BODY_SHARE - UNLIT_BODY_SHARE).toBeLessThanOrEqual(0.2);
  });

  it('a lit petal is told by hue, a hair-line edge, the tip and its lamp (tiny emitters), not by its body', () => {
    expect(LIT_BODY_SHARE).toBe(1);
    expect(UNLIT_BODY_SHARE).toBeGreaterThanOrEqual(0.8);
    expect(COUNTER.litBody).toBe(LIT_BODY_SHARE);
    // the bright parts are lines and points: a ribbon 0.4 m wide, a lamp 1.1 m across, against a petal 8 m wide and 19 m long
    expect(COUNTER.strokeHalf * 2).toBeLessThan(0.1 * COUNTER_OUTER.halfWidth * 2);
    expect(COUNTER.lamp * 2).toBeLessThan(0.2 * COUNTER_OUTER.length);
    const code = Object.values(sources).join('\n');
    expect(code).toMatch(/PETAL_EQUALIZE/);
    expect(code).toMatch(/worldGradeNode\(trip, dmtJewelNode\(a\.w\.add\(trip\.dmt\.hue\)\), 'wall'\)/);
  });

  it('the opening is smooth: over the fall the layout has no petal turns faster than 60 degrees a second, and over the least readBloom allows, 400', () => {
    expect(LIT_EASE_S).toBeGreaterThanOrEqual(1);
    const fall = layout.catastrophes[bloomIndexOf(layout)]!.impactDelay;
    expect(fall).toBeGreaterThanOrEqual(4);
    // the steepest angle change per unit of openness (the petal's own ease), then the steepest openness change per second (readBloom's smoothstep)
    let perOpen = 0;
    for (let k = 0; k < COUNTER_PETALS; k++) {
      for (let o = 0; o < 1; o += 0.001) perOpen = Math.max(perOpen, Math.abs(petalAngle(k, o + 0.001, 0) - petalAngle(k, o, 0)) / 0.001);
    }
    const openPerSecond = (span: number): number => 1.5 / span;
    expect((perOpen * openPerSecond(fall) * 180) / Math.PI).toBeLessThan(60);
    expect((perOpen * openPerSecond(0.5) * 180) / Math.PI).toBeLessThan(400);
  });

  it('the rims and the lights come from the kit: lit water edges, one rim material shared with the other rooms', () => {
    const rims = high.roomMeshes.get('syn:room:bloom:rims')!;
    expect((rims.material as THREE.Material).name).toBe('syn:room:rim');
    expect(rims.geometry.getAttribute('position').count).toBeGreaterThan(300);
  });
});

// ───────────────────────────── 14. the budget ─────────────────────────────

describe('the budget', () => {
  it('both pieces are eight meshes and a few thousand triangles at every quality, and culled as pieces', () => {
    const counts: Record<string, { meshes: number; tris: number }> = {};
    for (const quality of QUALITIES) {
      const built = quality === 'high' ? high : build(quality);
      let meshes = 0;
      let tris = 0;
      for (const m of [...built.counterMeshes.values(), ...built.roomMeshes.values()]) {
        meshes++;
        tris += triangles(m);
      }
      counts[quality] = { meshes, tris };
      expect(meshes, quality).toBe(COUNTER_MESHES.length + ROOM_MESHES.length);
      if (built !== high) built.parts.dynamics.forEach((d) => d.dispose());
    }
    expect(counts.high!.tris).toBeLessThan(10_000);
    expect(counts.ultra!.tris).toBeLessThan(18_000);
    expect(counts.low!.tris).toBeLessThan(counts.high!.tris);
    expect(counts.medium!.tris).toBeLessThanOrEqual(counts.high!.tris);
    expect(counts.ultra!.tris).toBeGreaterThanOrEqual(counts.high!.tris);
  }, T);

  it('every mesh is registered with its piece\'s cull, and the two are two pieces', () => {
    expect(high.counterCull!.objects.map((o) => o.name).sort()).toEqual([...COUNTER_MESHES].sort());
    expect(high.roomCull!.objects.map((o) => o.name).sort()).toEqual([...ROOM_MESHES].sort());
    expect(high.counterCull!.bounds.cullDist).toBe(450);
    expect(high.roomCull!.bounds.cullDist).toBe(ROOM_CULL_M);
    // the sphere of each covers all its meshes (no mesh is drawn far outside its piece)
    for (const cull of [high.counterCull!, high.roomCull!]) {
      const centre = new THREE.Vector3(cull.bounds.x, cull.bounds.y, cull.bounds.z);
      for (const o of cull.objects) {
        // (the geometry already carries its sphere: the petals' is fitted over their whole swing)
        const sphere = o.geometry.boundingSphere!;
        expect(sphere, o.name).not.toBeNull();
        expect(centre.distanceTo(sphere.center) - sphere.radius, o.name).toBeLessThanOrEqual(cull.bounds.radius);
      }
    }
    // a petal swinging open stays inside its mesh's own bounding sphere (the shader moves it; the sphere decides whether it is drawn)
    for (const name of ['syn:counter:petals', 'syn:counter:marks'] as const) {
      const mesh = high.counterMeshes.get(name)!;
      const sphere = mesh.geometry.boundingSphere!;
      forTurnedVertices(mesh, [0, 0.5, 1], (x, y, z) => {
        expect(new THREE.Vector3(x, y, z).distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-6);
      });
    }
  });

  it('builds the same pieces twice (nothing random)', () => {
    const again = build('high');
    for (const name of [...COUNTER_MESHES, ...ROOM_MESHES]) {
      const a = (high.counterMeshes.get(name) ?? high.roomMeshes.get(name))!.geometry.getAttribute('position').array as Float32Array;
      const b = (again.counterMeshes.get(name) ?? again.roomMeshes.get(name))!.geometry.getAttribute('position').array as Float32Array;
      expect(b.length, name).toBe(a.length);
      let same = true;
      for (let i = 0; i < a.length && same; i++) same = a[i] === b[i];
      expect(same, name).toBe(true);
    }
    again.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the update of the parts only writes uniforms and the lit levels: thousands of frames stay quick and finite', () => {
    const built = build('high');
    const parts: DynamicPart[] = built.parts.dynamics;
    const world = worldAt(1, 102, 100, 104.4);
    const t0 = performance.now();
    for (let i = 0; i < 4000; i++) for (const d of parts) d.update(1 / 120, i / 120, camera, world);
    expect(performance.now() - t0).toBeLessThan(4000);
    expect(Number.isFinite(counterOf(built.ctx)!.open.value as number)).toBe(true);
    built.parts.dynamics.forEach((d) => d.dispose());
  });
});

// ───────────────────────────── 15. shaders ─────────────────────────────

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

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the counter and the Lotus Crown builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const m of [...high.counterMeshes.values(), ...high.roomMeshes.values()]) {
      const material = m.material as THREE.Material;
      if (!seen.has(material.name)) seen.set(material.name, m);
    }
    // the kit's own rim material is shared with the other rooms: this file's materials are the ones it names
    expect([...seen.keys()].filter((name) => name !== 'syn:room:rim').sort()).toEqual([
      'syn:counter:marks', 'syn:counter:petals', 'syn:counter:solid', 'syn:room:bloom:crown', 'syn:room:bloom:neon',
      'syn:room:bloom:notes', 'syn:room:bloom:petals',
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
