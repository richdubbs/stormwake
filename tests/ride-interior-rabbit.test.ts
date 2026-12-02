/**
 * SECRET A, THE RABBIT HOLE (docs/tracks/synesthesia-ride-design.md, section 3.1 A; build part 13): the room that
 * src/tracks/scenery/synesthesia/interiors/rabbit.ts builds. Headless: it cannot see anything on screen, so it checks what a
 * machine can check about a room that has to be a ride and a clue.
 *
 *  - THE PLAN: the stepping stones of the rabbit lead to the panel, are 150 m or more before it, stand outside the water and out
 *    of the doorway; the five clocks are 64 m apart, one of them a hoop whose lowest point clears the 24 m volume; the notes are
 *    12 m apart and stop where the route's own footprint begins; the lotus mark lights this secret's own petal.
 *  - CLEARANCE: no vertex of anything the room adds stands in the clear volume of any channel (checked independently of the
 *    builder's own checks, over the vertices and a lattice across big faces), at every quality, and neither does the rabbit on
 *    any of its hops (the leap into the panel is the one place it enters the main loop's volume, and it is shrinking there).
 *  - THE RABBIT'S PASS: a pure state machine, driven here like a boat: it leads the camera from cap to cap, never faster than a
 *    hop every HOP_S, dives into the panel, is gone until the next lap and grows back; a slow boat, a still camera, a jump back
 *    and nonsense input are all handled.
 *  - THE RULES OF THE OWNER: every repeating thing keeps to the registered patterns (clocks 64 m apart, notes 12 m apart and
 *    tiny, hands step at most once a beat, lights swell at most once a beat), no overlay (every material depth-tests and is
 *    world geometry, nothing is a full-screen quad), no text about the visuals, and every shader builds to WGSL and GLSL.
 *  - THE BUDGET: a handful of draws, a few thousand triangles, fewer at lower qualities.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { BEAT_S } from '../src/core/beatClock';
import {
  LAMP_MAX_HZ, PATTERN_MAX_HZ, PATTERN_TRAVEL_MPS, patternIsSafe, registeredPatterns, rotationIsSafe,
} from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { RIDE_ROUTE_DEFS } from '../src/tracks/layouts/ride/routes';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import type { BuildContext, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildSynInteriors } from '../src/tracks/scenery/synesthesia/interiors';
import {
  ACTIVE_BEFORE_M, ACTIVE_PAST_M, CLOCK_SPECS, LANE_CAP_TOP_M, CURB_HEIGHT_M, DIVE_AT_M, FOREST_S, GROW_S, HAND_STEP_BEAT, HAND_STEP_TURNS,
  HOOP_CLEAR_M, HOP_S, Hands, LANE_BEFORE_PANEL_M, LEAP_S, NOTE_DRIFT_S, NOTE_SPACING_M, RABBIT_LEAD_M, RABBIT_PARTS,
  RABBIT_SCALE, RabbitHopper, RabbitRoomPart, ROOM_ACTIVE_M, SIGIL_PETALS, SIM_LOOP_S, SIM_SPEED_MPS, STEM_FOOT_Y,
  buildRabbitInterior, handAngles, panelOf, planRabbitRoom, simulatedFocus,
} from '../src/tracks/scenery/synesthesia/interiors/rabbit';
import { roomOf, sigilLitCount, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { SYN_PATTERNS, CLEAR_H, synShared, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';
import { TrackSpline } from '../src/tracks/TrackSpline';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const T = 120_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const ROOM_PREFIX = 'syn:room:rabbit';

// ───────────────────────────── harness ─────────────────────────────

interface Built {
  quality: QualityPreset;
  ctx: BuildContext;
  shared: SynShared;
  room: RoomInfo;
  root: THREE.Group;
  lights: LightSource[];
  parts: ReturnType<typeof createBuildContext>['dynamics'];
  flush(): void;
  camera: THREE.PerspectiveCamera;
  dispose(): void;
}

/** A bare build context for `quality` and the rabbit's room built on it by its own builder, as the registry does. */
function build(quality: QualityPreset): Built {
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = { ...rt.ctx, lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return src; } } };
  const shared = synShared(ctx);
  const room = roomOf(ctx, 'rabbit');
  if (!room) throw new Error('the layout has no Rabbit Hole');
  withRoomCulling(ctx, () => buildRabbitInterior(ctx, shared, room));
  const camera = new THREE.PerspectiveCamera();
  return {
    quality, ctx, shared, room, root: rt.root, lights, parts: rt.dynamics,
    flush: () => { rt.kit.flush(rt.root); },
    camera,
    dispose(): void {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

const builds = new Map<QualityPreset, Built>();
function built(quality: QualityPreset): Built {
  let b = builds.get(quality);
  if (!b) builds.set(quality, (b = build(quality)));
  return b;
}

function roomMeshes(b: Built): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  b.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.name.startsWith(ROOM_PREFIX)) out.push(mesh);
  });
  return out;
}

const trianglesOf = (mesh: THREE.Mesh): number => (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3;

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
}

/** How far a point is inside any channel's clear volume (above its water, below 24 m): sampled every 2 m of every branch. */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const s = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let d = 0; d <= length; d += 2) {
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
      if (above > 0.1 && above < CLEAR_H - 0.2) return above;
    }
    return null;
  }
}

const channels = new Channels();

/** Vertices plus a lattice over big triangles, so a large face cannot cut a channel between its corners. */
function forSurfacePoints(geometry: THREE.BufferGeometry, visit: (x: number, y: number, z: number) => void): void {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(pos, index ? index.getX(i) : i);
    b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2);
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

/** Lateral offset from the main loop's centre line at main distance s of a world point, and that station's half width. */
function lateralOnMain(s: number, x: number, z: number): { u: number; hw: number } {
  const q = createTrackSample();
  spline.sampleAt(0, s, 0, q);
  return { u: (x - q.cx) * q.rx + (z - q.cz) * q.rz, hw: q.halfWidth };
}

// ───────────────────────────── the room and its plan ─────────────────────────────

describe('the room of secret A', () => {
  const b = built('high');
  const plan = planRabbitRoom(b.ctx, b.shared, b.room);
  const def = RIDE_ROUTE_DEFS.find((d) => d.key === 'rabbit')!;

  it('is the Rabbit Hole, found by its secret id, on the main loop\'s right wall', () => {
    expect(b.room.name).toBe('The Rabbit Hole');
    expect(layout.branches[b.room.branch]!.secret?.id).toBe('rabbit-hole');
    expect(b.room.parent).toBe(0);
    expect(b.room.door[2]).toBe(1);
    expect(b.room.catastrophe).toBeNull();
    expect(b.room.length).toBeGreaterThan(440);
  });

  it('finds the cracked panel across its doorway and leaps to the top of it', () => {
    const panel = panelOf(b.ctx, b.room);
    expect(panel, 'a barricade in the doorway window on the right').not.toBeNull();
    expect(panel!.s).toBeGreaterThanOrEqual(b.room.door[0] - 4);
    expect(panel!.s).toBeLessThanOrEqual(b.room.door[1] + 4);
    const top = b.ctx.frame(0, panel!.s, panel!.u, panel!.height);
    expect(plan.panel.s).toBe(panel!.s);
    expect(Math.hypot(plan.panel.x - top.x, plan.panel.z - top.z)).toBeLessThan(0.01);
    expect(plan.panel.y - top.y).toBeGreaterThan(0);
    expect(plan.panel.y - top.y).toBeLessThan(1);
  });

  it('puts four stepping stones 56 m apart, the first 150 m or more before the panel and the last clear of the doorway', () => {
    expect(plan.lane).toHaveLength(LANE_BEFORE_PANEL_M.length);
    plan.lane.forEach((stone, i) => {
      expect(stone.s).toBeCloseTo(plan.panel.s - LANE_BEFORE_PANEL_M[i]!, 6);
      if (i > 0) expect(stone.s - plan.lane[i - 1]!.s).toBeCloseTo(56, 6);
    });
    // readable at least 150 m (about 2 s) before the commit point, which is the panel
    expect(plan.panel.s - plan.lane[0]!.s).toBeGreaterThanOrEqual(150);
    // the last cap's edge stops short of the doorway's window
    const last = plan.lane[plan.lane.length - 1]!;
    expect(last.s + last.capR).toBeLessThan(b.room.door[0]);
  });

  it('keeps every stepping stone outside the water, on the doorway\'s side, with its rabbit facing along the lift', () => {
    for (const stone of plan.lane) {
      const { u, hw } = lateralOnMain(stone.s, stone.x, stone.z);
      expect(u, `stone s ${stone.s}`).toBeGreaterThan(hw + stone.capR + 0.5);
      const f = b.ctx.frame(0, stone.s, 0, 0);
      expect(Math.sin(stone.yaw)).toBeCloseTo(f.tx / Math.hypot(f.tx, f.tz), 5);
      expect(Math.cos(stone.yaw)).toBeCloseTo(f.tz / Math.hypot(f.tx, f.tz), 5);
      // a cap's top stands LANE_CAP_TOP_M over the water's edge, its stem starts under the sea
      const edge = b.ctx.frame(0, stone.s, hw + 5, 0).y;
      expect(stone.y - edge).toBeCloseTo(LANE_CAP_TOP_M, 6);
      expect(stone.stemY).toBe(STEM_FOOT_Y);
    }
  });

  it('hops and leaps along the wall: every waypoint is outside the water until the leap ends, and it ends on the panel', () => {
    for (let i = 0; i + 1 < plan.lane.length; i++) {
      const legs = plan.lane[i]!.legs!;
      expect(legs, `hop ${i}`).toBeDefined();
      expect(legs.length).toBe(2 * 9);
      const a = plan.lane[i]!;
      const next = plan.lane[i + 1]!;
      expect(Math.hypot(legs[0]! - a.x, legs[1]! - a.z)).toBeLessThan(0.01);
      expect(Math.hypot(legs[16]! - next.x, legs[17]! - next.z)).toBeLessThan(0.01);
      for (let j = 0; j < 9; j++) {
        const s = a.s + ((next.s - a.s) * j) / 8;
        const { u, hw } = lateralOnMain(s, legs[j * 2]!, legs[j * 2 + 1]!);
        // the rabbit's body is 2.3 m to a side of its path
        expect(u, `hop ${i} waypoint ${j}`).toBeGreaterThan(hw + 4);
      }
    }
    const leap = plan.panel.legs!;
    expect(leap.length).toBe(2 * 9);
    const last = plan.lane[plan.lane.length - 1]!;
    expect(Math.hypot(leap[0]! - last.x, leap[1]! - last.z)).toBeLessThan(0.01);
    expect(Math.hypot(leap[16]! - plan.panel.x, leap[17]! - plan.panel.z)).toBeLessThan(0.01);
    // forward first, in at the end: still beyond the wall two thirds of the way
    for (let j = 0; j <= 5; j++) {
      const s = last.s + ((plan.panel.s - last.s) * j) / 8;
      const { u, hw } = lateralOnMain(s, leap[j * 2]!, leap[j * 2 + 1]!);
      expect(u, `leap waypoint ${j}`).toBeGreaterThan(hw + 2);
    }
  });

  it('hangs five clocks 64 m apart (the registered clock pattern), one a hoop that clears the 24 m volume', () => {
    expect(plan.clocks).toHaveLength(CLOCK_SPECS.length);
    const spacing = SYN_PATTERNS.clockFaces.periodM;
    expect(spacing).toBe(64);
    const sorted = plan.clocks.map((c) => c.s).sort((x, y) => x - y);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(spacing - 1e-6);
    // two clocks closer than the pattern's own spacing would repeat faster than the rule allows
    expect(spacing).toBeGreaterThanOrEqual(PATTERN_TRAVEL_MPS / PATTERN_MAX_HZ);
    const hoops = plan.clocks.filter((c) => c.side === 0);
    expect(hoops).toHaveLength(1);
    const hoop = hoops[0]!;
    const f = b.ctx.frame(b.room.branch, hoop.s, 0, 0);
    const q = createTrackSample();
    b.ctx.spline.sampleAt(b.room.branch, hoop.s, 0, q);
    const low = hoop.y - hoop.radius;
    expect(low - (f.y + q.halfWidth * Math.abs(q.bankTan))).toBeGreaterThanOrEqual(CLEAR_H + 1.99);
    expect(HOOP_CLEAR_M).toBe(CLEAR_H + 2);
    // a hoop's face looks straight back down the route
    const t = Math.hypot(f.tx, f.tz);
    expect(hoop.nx).toBeCloseTo(-f.tx / t, 4);
    expect(hoop.nz).toBeCloseTo(-f.tz / t, 4);
    // a side clock stands clear of the channel's footprint and turns toward the channel
    for (const c of plan.clocks.filter((k) => k.side !== 0)) {
      const frame = b.ctx.frame(b.room.branch, c.s, 0, 0);
      const u = (c.x - frame.cx) * frame.rx + (c.z - frame.cz) * frame.rz;
      expect(Math.abs(u), `clock s ${c.s}`).toBeGreaterThan(frame.halfWidth + c.radius);
      // normals are unit, horizontal and turned back toward the oncoming boat
      expect(Math.hypot(c.nx, c.nz)).toBeCloseTo(1, 5);
      expect(c.nx * frame.tx + c.nz * frame.tz).toBeLessThan(0);
      // ...and in toward the channel: the normal's lateral part points at the route's centre line
      expect((c.nx * frame.rx + c.nz * frame.rz) * Math.sign(u)).toBeLessThan(0);
    }
  });

  it('plants toadstools in clusters at least 50 m apart, on stems that start under the sea and stand clear of every channel', () => {
    expect(plan.forest.length).toBeGreaterThanOrEqual(12);
    const gaps = [...FOREST_S];
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]! - gaps[i - 1]!).toBeGreaterThanOrEqual(PATTERN_TRAVEL_MPS / PATTERN_MAX_HZ);
    for (const t of plan.forest) {
      expect(t.baseY).toBe(STEM_FOOT_Y);
      expect(t.capBaseY - t.baseY).toBeGreaterThanOrEqual(9);
      expect(t.capR).toBeGreaterThan(2);
      expect(b.shared.clear.columnBlocked(t.x, t.z, t.baseY, t.capBaseY + t.capR * 0.6, t.capR + 1)).toBe(false);
    }
    // cap hues differ: this is a garden, not a row
    expect(new Set(plan.forest.map((t) => t.hue)).size).toBeGreaterThanOrEqual(5);
  });

  it('sheds stray notes 12 m apart (the registered pattern) that stop short of the route\'s footprint', () => {
    expect(NOTE_SPACING_M).toBe(SYN_PATTERNS.notes.periodM);
    expect(plan.motes.length).toBeGreaterThanOrEqual(12);
    for (const stream of [0, 1]) {
      const along = plan.motes.filter((m) => (stream === 0 ? m.hue === plan.motes[0]!.hue : m.hue !== plan.motes[0]!.hue)).map((m) => m.s).sort((x, y) => x - y);
      for (let i = 1; i < along.length; i++) expect(along[i]! - along[i - 1]!).toBeGreaterThanOrEqual(NOTE_SPACING_M - 1e-6);
    }
    for (const m of plan.motes) {
      // the drift goes one spacing forward along the wall, and nowhere in it is a channel
      expect(Math.hypot(m.dx, m.dy, m.dz)).toBeGreaterThan(NOTE_SPACING_M * 0.9);
      // (a bit longer on the outside of the lift's bends, where the wall is a longer way round than the centre line)
      expect(Math.hypot(m.dx, m.dy, m.dz)).toBeLessThan(NOTE_SPACING_M * 1.4);
      for (const k of [0, 0.25, 0.5, 0.75, 1]) {
        expect(b.shared.clear.blocked(m.x + m.dx * k, m.y + m.dy * k, m.z + m.dz * k, 0.5), `mote s ${m.s} at ${k}`).toBe(false);
      }
      // they flow toward the doorway: forward, with the lift
      const f = b.ctx.frame(0, m.s, 0, 0);
      expect(m.dx * f.tx + m.dz * f.tz).toBeGreaterThan(0);
      expect(m.s).toBeLessThan(plan.panel.s);
    }
    expect(NOTE_DRIFT_S).toBeGreaterThanOrEqual(2);
  });

  it('floats a lotus mark of ten petals with petal + 1 of them lit (the first, for this secret), facing the oncoming boat', () => {
    const sig = plan.sigil!;
    expect(sig).not.toBeNull();
    expect(sig.petal).toBe(def.petal);
    expect(SIGIL_PETALS).toBe(10);
    expect(sigilLitCount(sig.petal)).toBe(1);
    const stone = plan.lane[1]!;
    expect(Math.hypot(sig.x - stone.x, sig.z - stone.z)).toBeLessThan(0.01);
    // it clears the rabbit's ears (11.5 m with the rabbit scale) standing on that cap
    const ears = Math.max(...RABBIT_PARTS.map((p) => p.c[1] + p.r[1])) * RABBIT_SCALE;
    expect(sig.y - sig.radius - stone.y).toBeGreaterThan(ears);
    // facing back down the route
    expect(sig.nx * Math.sin(stone.yaw) + sig.nz * Math.cos(stone.yaw)).toBeLessThan(-0.99);
    // exactly one petal is lit in the built geometry: its kite is the only one with glow 1.9
    const neonMesh = roomMeshes(b).find((m) => m.name === `${ROOM_PREFIX}:neon`)!;
    const neon = neonMesh.geometry.getAttribute('aNeon');
    let lit = 0;
    for (let i = 0; i < neon.count; i++) if (Math.abs(neon.getZ(i) - 1.9) < 1e-5) lit++;
    expect(lit).toBe(4);
  });

  it('is deterministic: a second build makes the same plan', () => {
    const other = build('high');
    const again = planRabbitRoom(other.ctx, other.shared, other.room);
    expect(again.lane).toEqual(plan.lane);
    expect(again.forest).toEqual(plan.forest);
    expect(again.clocks).toEqual(plan.clocks);
    expect(again.motes).toEqual(plan.motes);
    other.dispose();
  });

  it('runs the open flume\'s curb as far as the terrain leaves the route open, and lit rims for the rest', () => {
    expect(plan.curbEndS).toBeGreaterThan(150);
    expect(plan.curbEndS).toBeLessThanOrEqual(172);
    expect(CURB_HEIGHT_M).toBeGreaterThan(2);
    const names = roomMeshes(b).map((m) => m.name);
    expect(names).toContain(`${ROOM_PREFIX}:neon`);
    expect(names).toContain(`${ROOM_PREFIX}:flume:rims`);
    // the curb's lip stands CURB_HEIGHT_M over the water's edge at the stations of the build (6 m apart at 'high'), both sides
    const neon = roomMeshes(b).find((m) => m.name === `${ROOM_PREFIX}:neon`)!;
    const stations = Math.ceil(plan.curbEndS / 6);
    const s = (plan.curbEndS * 20) / stations;
    const q = createTrackSample();
    b.ctx.spline.sampleAt(b.room.branch, s, 0, q);
    const pos = neon.geometry.getAttribute('position');
    let curb = 0;
    for (const side of [-1, 1]) {
      const u = side * (q.halfWidth + 1.0);
      const want = new THREE.Vector3(q.cx + q.rx * u, q.cy + side * q.halfWidth * q.bankTan + CURB_HEIGHT_M, q.cz + q.rz * u);
      for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - want.x) < 1e-2 && Math.abs(pos.getY(i) - want.y) < 1e-2 && Math.abs(pos.getZ(i) - want.z) < 1e-2) curb++;
    }
    expect(curb, 'curb lip vertices at one station').toBe(2);
  });
});

// ───────────────────────────── clearance ─────────────────────────────

describe('clearance', () => {
  it('the checker itself catches a vertex planted in the Rabbit Hole\'s own water', () => {
    const q = createTrackSample();
    spline.sampleAt(1, 220, 0, q);
    expect(channels.intrusion(q.cx, q.cy + 5, q.cz)).toBeCloseTo(5, 1);
    expect(channels.intrusion(q.cx, q.cy + 30, q.cz)).toBeNull();
  });

  it.each(QUALITIES)('%s: nothing the room adds stands in any channel below 24 m over the water', (quality) => {
    const b = build(quality);
    b.flush();
    const meshes = roomMeshes(b);
    expect(meshes.length).toBeGreaterThanOrEqual(5);
    const bad: string[] = [];
    let checked = 0;
    for (const mesh of meshes) {
      forSurfacePoints(mesh.geometry, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above !== null && bad.length < 8) bad.push(`${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
    }
    expect(checked).toBeGreaterThan(5000);
    expect(bad).toEqual([]);
    b.dispose();
  }, T);

  it('keeps the rabbit out of every channel on all its hops, and shrinking where it dives into the panel', () => {
    const b = build('high');
    const part = b.parts.find((p) => p instanceof RabbitRoomPart) as RabbitRoomPart;
    const mesh = roomMeshes(b).find((m) => m.name === `${ROOM_PREFIX}:rabbit`)!;
    const plan = planRabbitRoom(b.ctx, b.shared, b.room);
    b.camera.position.set(plan.centre.x, plan.centre.y, plan.centre.z);
    b.shared.trip.course.active = true;
    const position = mesh.geometry.getAttribute('position');
    const v = new THREE.Vector3();
    let focus = plan.lane[0]!.s - ACTIVE_BEFORE_M - 20;
    const dt = 1 / 30;
    let modes = '';
    let laneChecks = 0;
    let leapChecks = 0;
    for (let i = 0; i < 400 && part.hopper.mode !== 'gone'; i++) {
      b.shared.trip.course.focusMainS = focus;
      part.update(dt, i * dt, b.camera);
      focus += SIM_SPEED_MPS * dt;
      if (!mesh.visible) continue;
      const mode = part.hopper.mode;
      if (!modes.endsWith(mode)) modes += `${modes ? '>' : ''}${mode}`;
      for (let k = 0; k < position.count; k += 3) {
        v.fromBufferAttribute(position, k).applyMatrix4(mesh.matrix);
        const above = channels.intrusion(v.x, v.y, v.z);
        if (mode === 'lane') {
          laneChecks++;
          expect(above, `lane: vertex ${k} at frame ${i}`).toBeNull();
        } else {
          leapChecks++;
          // the one place the rabbit meets the main loop's water is the panel, and by then there is little of it
          if (above !== null) expect(part.hopper.pose.scale, `leap frame ${i}`).toBeLessThan(0.4);
        }
      }
    }
    expect(modes).toBe('lane>leap');
    expect(laneChecks).toBeGreaterThan(2000);
    expect(leapChecks).toBeGreaterThan(100);
    b.dispose();
  }, T);
});

// ───────────────────────────── the rabbit's pass ─────────────────────────────

describe('the rabbit\'s pass', () => {
  const b = built('high');
  const plan = planRabbitRoom(b.ctx, b.shared, b.room);
  const fresh = (): RabbitHopper => new RabbitHopper(plan.lane, plan.panel);
  const first = plan.lane[0]!.s;
  const last = plan.lane[plan.lane.length - 1]!;

  /** Drive `h` like a boat that passes at `mps` from `from` to `to` at 120 Hz; `watch` sees every frame. */
  function drive(h: RabbitHopper, from: number, to: number, mps: number, watch?: (focus: number, h: RabbitHopper) => void): void {
    const dt = 1 / 120;
    for (let f = from; f <= to; f += mps * dt) {
      h.step(dt, f);
      watch?.(f, h);
    }
  }

  it('waits out of sight, grows in when the camera is within range, and sits on the first cap', () => {
    const h = fresh();
    expect(h.pose.scale).toBe(0);
    h.step(1 / 60, first - ACTIVE_BEFORE_M - 50);
    expect(h.pose.scale).toBe(0);
    for (let i = 0; i < 60; i++) h.step(1 / 60, first - RABBIT_LEAD_M - 20);
    expect(h.pose.scale).toBe(1);
    expect(h.mode).toBe('lane');
    expect(h.at).toBe(0);
    expect(h.pose.x).toBe(plan.lane[0]!.x);
    expect(h.pose.y).toBe(plan.lane[0]!.y);
    // growing takes GROW_S
    const g = fresh();
    g.step(GROW_S / 8, first - ACTIVE_BEFORE_M + 5);
    expect(g.pose.scale).toBeCloseTo(0.125, 5);
  });

  it('leads a boat that passes at 58 m/s cap to cap, ahead of it all the way, and dives into the panel', () => {
    const h = fresh();
    const hopStarts: number[] = [];
    let wasHopping = false;
    let time = 0;
    let ahead = Infinity;
    const modes: string[] = [];
    drive(h, first - ACTIVE_BEFORE_M - 10, plan.panel.s + 100, SIM_SPEED_MPS, (focus, rabbit) => {
      time += 1 / 120;
      const hopping = rabbit.mode === 'lane' && rabbit.t >= 0;
      if (hopping && !wasHopping) hopStarts.push(time);
      wasHopping = hopping;
      if (!modes.includes(rabbit.mode)) modes.push(rabbit.mode);
      if (rabbit.mode === 'lane' && rabbit.pose.scale > 0.99) {
        // its own place along the lift: the stone it is on, plus the share of the way to the next one
        const k = rabbit.t >= 0 ? rabbit.t / HOP_S : 0;
        const s0 = plan.lane[rabbit.at]!.s;
        const s1 = plan.lane[Math.min(plan.lane.length - 1, rabbit.at + 1)]!.s;
        ahead = Math.min(ahead, s0 + (s1 - s0) * k - focus);
      }
    });
    expect(modes).toEqual(['lane', 'leap', 'gone']);
    expect(h.mode).toBe('gone');
    expect(h.hops).toBe(plan.lane.length - 1);
    expect(h.pose.scale).toBe(0);
    // the rabbit never lets the boat catch it before the last cap
    // (the last cap is where it waits until the boat is DIVE_AT_M from the panel: 34 m short of it)
    expect(ahead).toBeGreaterThan(last.s - (plan.panel.s - DIVE_AT_M) - 1);
    // hops are never closer than one HOP_S apart: at most 1.8 a second, under the lamp rate of the owner's flash rule
    for (let i = 1; i < hopStarts.length; i++) expect(hopStarts[i]! - hopStarts[i - 1]!).toBeGreaterThanOrEqual(HOP_S - 0.02);
    expect(1 / HOP_S).toBeLessThanOrEqual(LAMP_MAX_HZ);
    expect(1 / HOP_S).toBeLessThanOrEqual(2);
  });

  it('starts its leap when the boat is DIVE_AT_M from the panel, and ends it on the panel, nothing left of it', () => {
    const h = fresh();
    let leapAt = NaN;
    let end: { x: number; y: number; z: number; scale: number } | null = null;
    let peak = 0;
    drive(h, first - ACTIVE_BEFORE_M - 10, plan.panel.s + 100, SIM_SPEED_MPS, (focus, rabbit) => {
      if (rabbit.mode === 'leap' && Number.isNaN(leapAt)) leapAt = focus;
      if (rabbit.mode === 'leap') {
        end = { x: rabbit.pose.x, y: rabbit.pose.y, z: rabbit.pose.z, scale: rabbit.pose.scale };
        peak = Math.max(peak, rabbit.pose.y);
      }
    });
    expect(leapAt).toBeGreaterThanOrEqual(plan.panel.s - DIVE_AT_M);
    expect(leapAt).toBeLessThan(plan.panel.s - DIVE_AT_M + SIM_SPEED_MPS / 120 + 1e-6);
    // the last frame of the leap is on its way into the panel, shrunk to a fraction
    expect(end!.scale).toBeLessThan(0.1);
    expect(Math.hypot(end!.x - plan.panel.x, end!.z - plan.panel.z)).toBeLessThan(3);
    expect(Math.abs(end!.y - plan.panel.y)).toBeLessThan(2);
    expect(peak).toBeGreaterThan(Math.max(last.y, plan.panel.y));
    expect(LEAP_S).toBeGreaterThan(HOP_S * 0.9);
  });

  it('never moves faster than a hop between two caps (no jumps between frames)', () => {
    const h = fresh();
    let prev: { x: number; y: number; z: number } | null = null;
    let worst = 0;
    drive(h, first - ACTIVE_BEFORE_M - 10, plan.panel.s + 100, SIM_SPEED_MPS, (_f, rabbit) => {
      if (rabbit.pose.scale > 0.5 && prev) worst = Math.max(worst, Math.hypot(rabbit.pose.x - prev.x, rabbit.pose.y - prev.y, rabbit.pose.z - prev.z));
      prev = rabbit.pose.scale > 0.5 ? { x: rabbit.pose.x, y: rabbit.pose.y, z: rabbit.pose.z } : null;
    });
    // a 56 m hop in HOP_S is 100 m/s: 0.85 m a frame at 120 Hz, a little more up the arc
    expect(worst).toBeLessThan(1.4);
  });

  it('is gone after the dive until the next lap, then starts again from the first cap', () => {
    const h = fresh();
    drive(h, first - ACTIVE_BEFORE_M - 10, plan.panel.s + 100, SIM_SPEED_MPS);
    expect(h.mode).toBe('gone');
    // the boat goes round the lap: still gone while it is anywhere past the panel
    h.step(1 / 60, plan.panel.s + 300);
    expect(h.mode).toBe('gone');
    // ...until the camera is back before the first cap
    h.step(1 / 60, 40);
    expect(h.mode).toBe('lane');
    expect(h.at).toBe(0);
    expect(h.pose.scale).toBe(0);
    // (it dives when the boat is DIVE_AT_M from the panel: stop just short of that)
    drive(h, first - ACTIVE_BEFORE_M + 1, plan.panel.s - DIVE_AT_M - 6, SIM_SPEED_MPS);
    expect(h.mode).toBe('lane');
    expect(h.at).toBe(plan.lane.length - 1);
    expect(h.pose.scale).toBe(1);
  });

  it('keeps pace with a slow boat and does not dive while the boat is far from the panel', () => {
    const h = fresh();
    const seen = new Set<number>();
    drive(h, first - ACTIVE_BEFORE_M - 10, plan.panel.s - DIVE_AT_M - 6, 15, (_f, rabbit) => seen.add(rabbit.at));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
    expect(h.mode).toBe('lane');
    expect(h.pose.scale).toBe(1);
    expect(h.hops).toBe(plan.lane.length - 1);
    // it dives when the slow boat is as near the panel as a fast one was
    drive(h, plan.panel.s - DIVE_AT_M - 6, plan.panel.s - DIVE_AT_M + 10, 15);
    expect(['leap', 'gone']).toContain(h.mode);
  });

  it('sits still for a camera that stands still, wherever it stands in range', () => {
    for (const focus of [first - 100, first + 30, plan.lane[2]!.s - 60, plan.panel.s - DIVE_AT_M - 6]) {
      const h = fresh();
      for (let i = 0; i < 400; i++) h.step(1 / 60, focus);
      expect(h.mode).toBe('lane');
      expect(h.t).toBeLessThan(0);
      expect(h.at).toBe(h.wanted(focus));
    }
  });

  it('ignores a frame with nonsense in it', () => {
    const h = fresh();
    drive(h, first - 100, first + 5, 40);
    const before = { ...h.pose };
    h.step(1 / 60, Number.NaN);
    h.step(-1, first);
    h.step(1 / 60, Number.POSITIVE_INFINITY);
    expect({ ...h.pose }).toEqual(before);
    // a long frame is taken as at most a tenth of a second
    const g = fresh();
    g.step(10, first - 100);
    expect(g.pose.scale).toBeCloseTo(0.1 / GROW_S, 6);
    expect(g.t).toBeLessThan(0);
    const empty = new RabbitHopper([], plan.panel);
    expect(() => empty.step(1 / 60, 300)).not.toThrow();
  });

  it('simulates a boat\'s pass when no race is on screen, so a menu runs the same loop', () => {
    expect(simulatedFocus(0, first)).toBeLessThan(first - ACTIVE_BEFORE_M);
    expect(simulatedFocus(SIM_LOOP_S - 0.01, first)).toBeGreaterThan(plan.panel.s);
    expect(simulatedFocus(SIM_LOOP_S - 0.01, first)).toBeLessThan(plan.panel.s + ACTIVE_PAST_M);
    expect(simulatedFocus(-1, first)).toBeCloseTo(simulatedFocus(SIM_LOOP_S - 1, first), 6);
    const h = fresh();
    let leaps = 0;
    let was = h.mode;
    const dt = 1 / 60;
    for (let i = 0; i < SIM_LOOP_S * 3 * 60; i++) {
      h.step(dt, simulatedFocus(i * dt, first));
      if (h.mode === 'leap' && was !== 'leap') leaps++;
      was = h.mode;
    }
    expect(leaps).toBe(3);
  });

  it('runs inside the real scene part: hidden at first, on the first cap with its mesh at rest, then diving', () => {
    const rig = build('high');
    const part = rig.parts.find((p) => p instanceof RabbitRoomPart) as RabbitRoomPart;
    const mesh = roomMeshes(rig).find((m) => m.name === `${ROOM_PREFIX}:rabbit`)!;
    expect(mesh.visible).toBe(false);
    rig.camera.position.set(plan.centre.x, plan.centre.y, plan.centre.z);
    rig.shared.trip.course.active = true;
    // the swell of the song's beat is nothing half a beat in
    rig.shared.trip.uSongBeat.value = 0.5;
    for (let i = 0; i < 60; i++) {
      rig.shared.trip.course.focusMainS = first - 100;
      part.update(1 / 60, i / 60, rig.camera);
    }
    expect(mesh.visible).toBe(true);
    // at rest the mesh's matrix is the identity up to the model's own breathing with the beat
    const identity = new THREE.Matrix4();
    for (let i = 0; i < 16; i++) expect(mesh.matrix.elements[i]!).toBeCloseTo(identity.elements[i]!, 3);
    // far from the room nothing moves
    rig.camera.position.set(plan.centre.x + ROOM_ACTIVE_M + 100, plan.centre.y, plan.centre.z);
    const held = mesh.matrix.clone();
    rig.shared.trip.course.focusMainS = plan.panel.s;
    part.update(1, 1, rig.camera);
    expect(mesh.matrix.equals(held)).toBe(true);
    // ...and the rabbit is not drawn at all
    expect(mesh.visible).toBe(false);
    rig.camera.position.set(plan.centre.x, plan.centre.y, plan.centre.z);
    part.update(1 / 60, 2, rig.camera);
    expect(mesh.visible).toBe(true);
    rig.dispose();
  });

  it('runs the same loop with no race on screen (a menu): the scene part simulates a boat\'s pass from its own clock', () => {
    const rig = build('high');
    const part = rig.parts.find((p) => p instanceof RabbitRoomPart) as RabbitRoomPart;
    const mesh = roomMeshes(rig).find((m) => m.name === `${ROOM_PREFIX}:rabbit`)!;
    expect(rig.shared.trip.course.active).toBe(false);
    rig.camera.position.set(plan.centre.x, plan.centre.y, plan.centre.z);
    const dt = 1 / 60;
    let shown = 0;
    let leaps = 0;
    let was = part.hopper.mode;
    for (let i = 0; i < SIM_LOOP_S * 2 * 60; i++) {
      part.update(dt, i * dt, rig.camera);
      if (mesh.visible) shown++;
      if (part.hopper.mode === 'leap' && was !== 'leap') leaps++;
      was = part.hopper.mode;
    }
    expect(leaps).toBe(2);
    // it is on screen for most of a loop, and gone for a little of it
    expect(shown).toBeGreaterThan(SIM_LOOP_S * 60 * 2 * 0.6);
    expect(shown).toBeLessThan(SIM_LOOP_S * 60 * 2 * 0.95);
    rig.dispose();
  });

  it('is built, without a panel or a lane to hop along, on a layout that has no barricade (a partial layout): it just has no rabbit to run', () => {
    const bare: TrackLayout = { ...layout, destructibles: [] };
    const rt = createBuildContext({ layout: bare, spline, materials: createFlatMaterialLibrary(), quality: 'low', bus: new EventBus() });
    const shared = synShared(rt.ctx);
    const room = roomOf(rt.ctx, 'rabbit')!;
    expect(panelOf(rt.ctx, room)).toBeNull();
    expect(() => withRoomCulling(rt.ctx, () => buildRabbitInterior(rt.ctx, shared, room))).not.toThrow();
    const made = planRabbitRoom(rt.ctx, shared, room);
    // the leap then aims at the middle of the doorway's window
    expect(made.panel.s).toBeCloseTo((room.door[0] + room.door[1]) / 2, 6);
    for (const p of rt.dynamics) {
      p.update(1 / 60, 0, new THREE.PerspectiveCamera(), null);
      p.dispose();
    }
  });
});

// ───────────────────────────── the clocks' hands ─────────────────────────────

describe('the hands', () => {
  const b = built('high');
  const plan = planRabbitRoom(b.ctx, b.shared, b.room);

  it('step once a beat: the minute hand a sixteenth of a turn, the hour hand a twelfth of that, never backwards', () => {
    const out = { minute: 0, hour: 0 };
    let prev = handAngles(0, 0, { minute: 0, hour: 0 });
    let steps = 0;
    for (let beat = 0; beat < 33; beat += 1 / 240) {
      handAngles(beat, 0, out);
      expect(out.minute).toBeGreaterThanOrEqual(prev.minute - 1e-12);
      expect(out.hour).toBeGreaterThanOrEqual(prev.hour - 1e-12);
      if (out.minute - prev.minute > 1e-9) steps++;
      expect(out.hour * 12).toBeCloseTo(out.minute, 9);
      prev = { ...out };
    }
    expect(steps).toBeGreaterThan(30);
    // one phrase of 16 beats is one turn of the minute hand
    expect(handAngles(16, 0, out).minute - handAngles(0, 0, { minute: 0, hour: 0 }).minute).toBeCloseTo(Math.PI * 2, 6);
    expect(HAND_STEP_TURNS).toBeCloseTo(1 / 16, 9);
    // between ticks it rests
    expect(handAngles(5.6, 0, { minute: 0, hour: 0 }).minute).toBeCloseTo(handAngles(5.9, 0, { minute: 0, hour: 0 }).minute, 9);
    // a nonsense beat is a still hand
    expect(handAngles(Number.NaN, 0, out).minute).toBe(handAngles(0, 0, { minute: 0, hour: 0 }).minute);
  });

  it('turn slowly enough for the owner: a step takes more than the flash rule\'s onset spacing, spokes under 2.5 a second', () => {
    const stepSeconds = HAND_STEP_BEAT * BEAT_S;
    expect(stepSeconds).toBeGreaterThan(0.1);
    // the fastest the minute hand turns, in turns per second, and two hands
    const fastest = HAND_STEP_TURNS / stepSeconds;
    expect(rotationIsSafe(2, fastest)).toBe(true);
  });

  it('rewrite their vertices in place, inside the dial, in front of its face', () => {
    const hands = new Hands(plan.clocks);
    expect(hands.count).toBe(plan.clocks.length);
    const attr = hands.geometry.getAttribute('position') as THREE.BufferAttribute;
    const array = attr.array;
    const before = Float32Array.from(array as Float32Array);
    hands.write(3.1);
    expect(hands.geometry.getAttribute('position').array).toBe(array);
    expect(Float32Array.from(array as Float32Array)).not.toEqual(before);
    const v = new THREE.Vector3();
    const fresh = new Hands(plan.clocks);
    for (let beat = 0; beat < 20; beat += 0.37) {
      fresh.write(beat);
      const pos = fresh.geometry.getAttribute('position');
      for (let h = 0; h < plan.clocks.length * 2; h++) {
        const c = plan.clocks[Math.floor(h / 2)]!;
        for (let k = 0; k < 4; k++) {
          v.fromBufferAttribute(pos, h * 4 + k);
          const dx = v.x - c.x;
          const dy = v.y - c.y;
          const dz = v.z - c.z;
          // within the dial's radius, and not behind the face
          expect(Math.hypot(dx, dy, dz)).toBeLessThanOrEqual(c.radius * 1.0);
          expect(dx * c.nx + dz * c.nz).toBeGreaterThan(0);
          expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
        }
      }
    }
  });
});

// ───────────────────────────── the owner's rules ─────────────────────────────

describe('the owner\'s rules', () => {
  it('every pattern the room repeats is registered and safe, and the room asks for no pattern of its own', () => {
    for (const name of ['clockFaces', 'notes'] as const) {
      expect(registeredPatterns().map((p) => p.name)).toContain(SYN_PATTERNS[name].name);
      expect(patternIsSafe(SYN_PATTERNS[name]), name).toBe(true);
    }
    // the clocks are the registered 64 m apart; the notes tiny and 12 m apart
    expect(SYN_PATTERNS.clockFaces.periodM).toBeGreaterThanOrEqual(PATTERN_TRAVEL_MPS / PATTERN_MAX_HZ);
    expect(SYN_PATTERNS.notes.area).toBeLessThan(0.02);
    // the source registers nothing itself
    const source = readFileSync('src/tracks/scenery/synesthesia/interiors/rabbit.ts', 'utf8');
    expect(source).not.toMatch(/registerPattern\(/);
  });

  it('draws no overlay and no filter: every mesh is a world mesh that depth-tests, and nothing is a full-screen quad', () => {
    const b = built('high');
    for (const mesh of roomMeshes(b)) {
      const material = mesh.material as THREE.Material;
      expect(material.depthTest, mesh.name).toBe(true);
      expect(mesh.frustumCulled, mesh.name).toBe(true);
      expect(mesh.renderOrder, mesh.name).toBe(0);
      mesh.geometry.computeBoundingBox();
      // a world object: it is finite and it stands in the course, never a unit quad in clip space
      const box = mesh.geometry.boundingBox!;
      expect(box.max.x - box.min.x).toBeGreaterThan(1);
      expect(Math.abs(box.max.x) + Math.abs(box.max.z)).toBeGreaterThan(20);
    }
  });

  it('keeps every light steady within a gentle swell (smooth, between 0.8 and 1.1 of its strength, no strobing)', () => {
    const b = build('high');
    const plan = planRabbitRoom(b.ctx, b.shared, b.room);
    const part = b.parts.find((p) => p instanceof RabbitRoomPart) as RabbitRoomPart;
    // the kit's two along the route, the panel's steady lamp, and three toadstool glows
    expect(b.lights.length).toBe(6);
    const pulsing = b.lights.filter((l) => l.pulse);
    expect(pulsing.length).toBe(3);
    // the panel's lamp does not swell: a fake wall does not breathe
    const panelLamp = b.lights.find((l) => Math.hypot(l.x - plan.panel.x, l.z - plan.panel.z) < 0.01)!;
    expect(panelLamp).toBeDefined();
    expect(panelLamp.pulse).toBeUndefined();
    expect(panelLamp.y).toBeGreaterThan(plan.panel.y);
    b.camera.position.set(plan.centre.x, plan.centre.y, plan.centre.z);
    let last = -1;
    let flips = 0;
    let direction = 0;
    for (let i = 0; i < 960; i++) {
      // a song at 150 beats a minute: the swell follows the song's beat
      b.shared.trip.uSongBeat.value = (i / 120) / BEAT_S;
      b.shared.trip.uIntensity.value = 1;
      b.shared.trip.uReduce.value = 0;
      part.update(1 / 120, i / 120, b.camera);
      for (const light of pulsing) {
        const v = light.pulse!(i / 120);
        expect(v).toBeGreaterThan(0.8);
        expect(v).toBeLessThan(1.1);
      }
      const v = pulsing[0]!.pulse!(i / 120);
      if (last >= 0 && Math.abs(v - last) > 1e-9) {
        const d = Math.sign(v - last);
        if (direction !== 0 && d !== direction) flips++;
        direction = d;
      }
      last = v;
    }
    // 8 s of 150 BPM is 20 beats: the swell turns round at most about twice a beat, never faster
    expect(flips).toBeLessThanOrEqual(2 * 21);
    for (const light of b.lights) {
      expect(light.intensity).toBeGreaterThan(0);
      expect(light.distance).toBeGreaterThan(20);
      expect(Number.isFinite(light.x + light.y + light.z)).toBe(true);
    }
  });

  it('says nothing about the visuals: no warning text in the file', () => {
    const source = readFileSync('src/tracks/scenery/synesthesia/interiors/rabbit.ts', 'utf8');
    expect(source).not.toMatch(/seizure|epilep|photosensitiv|flashing lights|strobe warning|viewer discretion/i);
    // and it makes no text at all: no canvas, no sprite, no font
    expect(source).not.toMatch(/fillText|CanvasTexture|THREE\.Sprite|FontLoader|TextGeometry/);
  });

  it('keeps every neon part lit: glow between 0.15 and 2 times the accent colour, white a share from 0 to 1', () => {
    const b = built('high');
    for (const mesh of roomMeshes(b)) {
      if ((mesh.material as THREE.Material).name !== 'syn:rabbit:neon') continue;
      const attr = mesh.geometry.getAttribute('aNeon');
      for (let i = 0; i < attr.count; i++) {
        // glow multiplier: the foot of a stem fades into the sea, never to black (a stem's foot is under the water anyway)
        expect(attr.getZ(i), `${mesh.name} vertex ${i}`).toBeGreaterThanOrEqual(0.15);
        expect(attr.getZ(i)).toBeLessThanOrEqual(2);
        expect(attr.getY(i)).toBeGreaterThanOrEqual(0);
        expect(attr.getY(i)).toBeLessThanOrEqual(1);
      }
    }
  });
});

// ───────────────────────────── budget ─────────────────────────────

describe('the budget', () => {
  it('builds a handful of draws and a few thousand triangles, fewer at lower quality', () => {
    const tris: number[] = [];
    for (const quality of QUALITIES) {
      const b = built(quality);
      const meshes = roomMeshes(b);
      expect(meshes.length, quality).toBeLessThanOrEqual(8);
      const total = meshes.reduce((n, m) => n + trianglesOf(m), 0);
      tris.push(total);
      expect(total, quality).toBeGreaterThan(3000);
      expect(total, quality).toBeLessThan(30_000);
    }
    for (let i = 1; i < tris.length; i++) expect(tris[i]!, QUALITIES[i]).toBeLessThanOrEqual(tris[i - 1]!);
    expect(tris[3]!).toBeLessThan(tris[0]! * 0.6);
  });

  it('is culled by distance as one room (its meshes are registered with one PartBounds)', () => {
    const b = built('high');
    const bounded = b.parts.filter((p) => p.bounds);
    const bounds = bounded.find((p) => p.bounds!.objects.some((o) => o.name.startsWith(ROOM_PREFIX)))!.bounds!;
    // every mesh but the rabbit's: that one moves by its own matrix, so it is left out of the room's region (budgetIgnore) and gates itself
    const names = roomMeshes(b).filter((m) => m.name !== `${ROOM_PREFIX}:rabbit`).map((m) => m.name).sort();
    expect(bounds.objects.map((o) => o.name).sort()).toEqual(names);
    expect(bounds.radius).toBeGreaterThan(100);
    const rabbit = roomMeshes(b).find((m) => m.name === `${ROOM_PREFIX}:rabbit`)!;
    expect(rabbit.userData.budgetIgnore).toBe(true);
    expect(rabbit.userData.noMerge).toBe(true);
  });

  it('is registered with the nine rooms: the registry builds it by its route key and culls it with the others', () => {
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildSynInteriors(rt.ctx);
    const names: string[] = [];
    rt.root.traverse((o) => { if (o.name.startsWith(ROOM_PREFIX)) names.push(o.name); });
    expect(names).toContain(`${ROOM_PREFIX}:neon`);
    expect(names).toContain(`${ROOM_PREFIX}:rabbit`);
    expect(names).toContain(`${ROOM_PREFIX}:dials`);
    expect(names).toContain(`${ROOM_PREFIX}:hands`);
    expect(names).toContain(`${ROOM_PREFIX}:notes`);
    for (const p of rt.dynamics) p.dispose();
  });
});

// ───────────────────────────── shader graphs ─────────────────────────────

/** A renderer that is never initialised, stubbed just enough for three's node builders (as tests/synesthesia-scenery does). */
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
  it('builds every material of the room to WGSL and GLSL, with no audio band reaching the picture', () => {
    const b = build('high');
    const seen = new Map<string, THREE.Mesh>();
    for (const mesh of roomMeshes(b)) {
      const name = (mesh.material as THREE.Material).name;
      if (name.startsWith('syn:rabbit:') && !seen.has(name)) seen.set(name, mesh);
    }
    expect([...seen.keys()].sort()).toEqual(['syn:rabbit:dial', 'syn:rabbit:neon', 'syn:rabbit:notes']);
    const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
    try {
      for (const webgl of [false, true]) {
        const renderer = stubRenderer(webgl);
        for (const [name, mesh] of seen) {
          const problems: string[] = [];
          const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
          const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
          let vertex = '';
          let fragment = '';
          try {
            const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
            const builder = new Builder(mesh, renderer);
            builder.scene = new THREE.Scene();
            builder.camera = new THREE.PerspectiveCamera();
            builder.material = mesh.material;
            builder.fogNode = null;
            builder.environmentNode = null;
            builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
            renderer._currentRenderContext = builder.renderContext;
            builder.build();
            vertex = builder.vertexShader;
            fragment = builder.fragmentShader;
            if (!webgl) expect((vertex.match(/var<uniform>/g) ?? []).length, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
          } finally {
            for (const spy of spies) spy.mockRestore();
          }
          expect(problems, `${webgl ? 'GLSL' : 'WGSL'} ${name}`).toEqual([]);
          expect(vertex.length, name).toBeGreaterThan(200);
          expect(fragment.length, name).toBeGreaterThan(100);
          expect(`${vertex}${fragment}`, name).not.toMatch(/uBeatImpulse/);
        }
      }
    } finally {
      (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
      b.dispose();
    }
  }, T);
});
