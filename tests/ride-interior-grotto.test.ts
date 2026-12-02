/**
 * SECRET B, THE LAVA LAMP GROTTO (build part 14; docs/tracks/synesthesia-ride-design.md, section 3.1 B): the room that
 * src/tracks/scenery/synesthesia/interiors/grotto.ts builds behind the painted falls. Headless: nothing here has seen the room on a
 * screen, so it checks what numbers can check, and says so.
 *
 *  1. THE ROOM IN THE LAYOUT. The registry runs this builder for the route found by its secret id; the stations (mouth, hall, breach)
 *     come out of the route's own geometry; a curtain of falls stands across the doorway.
 *  2. THE SHELL. Ceiling 24 m or more over the water everywhere (the kit's own measure and an independent one over every channel of the
 *     lap), no static surface in any channel's clear volume, the hall's wall never over the half-pipe's river, front faces looking out
 *     (the paint's dark crust relies on it).
 *  3. THE WAX. Every blob, at every phase of its envelope, out of every channel and inside the room; the speeds, the clock and its
 *     mids, the lattice of the walls against the flicker rule.
 *  4. THE PIECES. Pools, molten rings at the kit's rhythm, the lotus sigil (ten petals, petal + 1 lit), the shards of the burst, the
 *     stray notes drifting into the doorway and the embers: where each one is, and that each one is clear.
 *  5. THE COURSE'S RULES. No strobe (registered patterns, the lattice's rhythm and drift, no live audio in a colour), no overlay
 *     (every mesh depth-tests and is world geometry), no text, the budget (a handful of meshes, a few thousand triangles, culled as
 *     one room), every shader builds to WGSL and GLSL.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { PATTERN_MAX_HZ, PATTERN_SMALL_AREA, PATTERN_TRAVEL_MPS, patternHz, patternIsSafe } from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { INTERIOR_CULL_M, interiorBuilders } from '../src/tracks/scenery/synesthesia/interiors';
import * as G from '../src/tracks/scenery/synesthesia/interiors/grotto';
import { roomFloorCeiling, riverCeiling, roomOf, roomsOf, withRoomCulling } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { CLEAR_H, SYN_PATTERNS, synShared } from '../src/tracks/scenery/synesthesia/synKit';
import grottoSource from '../src/tracks/scenery/synesthesia/interiors/grotto.ts?raw';

const T = 120_000;
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

// ───────────────────────────── harness ─────────────────────────────

function build(quality: QualityPreset) {
  const materials = createFlatMaterialLibrary();
  const parts = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx = { ...parts.ctx, lights: { maxLights: parts.lights.maxLights, add: (s: LightSource) => { lights.push(s); return s; } } };
  const shared = synShared(ctx);
  const room = roomOf(ctx, 'grotto');
  if (!room) throw new Error('the layout has no Lava Lamp Grotto');
  const before = new Set<THREE.Object3D>(parts.root.children);
  G.buildGrottoInterior(ctx, shared, room);
  const meshes = parts.root.children.filter((c) => !before.has(c) && (c as THREE.Mesh).isMesh) as THREE.Mesh[];
  return {
    parts, ctx, shared, room, hall: G.makeHall(ctx, shared, room), lights, meshes,
    byName: (name: string): THREE.Mesh | undefined => meshes.find((m) => m.name === name),
    dispose(): void {
      for (const d of parts.dynamics) d.dispose();
      parts.dynamics.length = 0;
      parts.kit.dispose();
      parts.fx.dispose();
      materials.dispose();
    },
  };
}
type Built = ReturnType<typeof build>;

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut { x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number; branch: number }

/**
 * Every channel of the lap as cross-sections 2 m apart (the check of tests/synesthesia-scenery.test.ts, without the thin-deck
 * excuse: this room has no other deck over or under it). A point is in a channel's clear volume when it is over the water, inside
 * the footprint, and less than 24 m above it.
 */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const s = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      for (let d = 0; d <= spline.length(b); d += 2) {
        spline.sampleAt(b, d, 0, s);
        const h = Math.hypot(s.tx, s.tz) || 1;
        const cut: Cut = {
          x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth, bank: s.bankTan, branch: b,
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

  /** Heights of (x, y, z) above the water of every channel whose footprint it is over (lowest water first). */
  above(x: number, y: number, z: number): Array<{ above: number; branch: number }> {
    const list = this.cells.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`) ?? [];
    const out: Array<{ above: number; branch: number }> = [];
    for (const c of list) {
      const dx = x - c.x;
      const dz = z - c.z;
      if (Math.abs(dx * c.tx + dz * c.tz) > 1.05) continue;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(u) > c.hw - 0.1) continue;
      out.push({ above: y - (c.y + u * c.bank + (dx * c.tx + dz * c.tz) * c.ty), branch: c.branch });
    }
    return out;
  }

  /** How far (x, y, z) is inside a clear volume, m above its water; null when it is not. */
  intrusion(x: number, y: number, z: number): number | null {
    for (const w of this.above(x, y, z)) if (w.above > 0.1 && w.above < 23.8) return w.above;
    return null;
  }
}

/** Vertices plus a lattice over large triangles, so a big face cannot cut a channel between its corners. */
function forSurfacePoints(geometry: THREE.BufferGeometry, visit: (x: number, y: number, z: number, vertex: number) => void): void {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2);
    const n = Math.min(24, Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 2.5)));
    for (let p = 0; p <= n; p++) {
      for (let q = 0; q <= n - p; q++) {
        const u = p / n;
        const v = q / n;
        const w = 1 - u - v;
        visit(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v, ia);
      }
    }
  }
}

const channels = new Channels();

/** The main loop's cross-section nearest to (x, z) within a window: lateral offset (+ right) and half width. */
function mainCut(x: number, z: number, s0: number, s1: number): { u: number; hw: number } {
  let best = Infinity;
  let at = spline.samples(0)[0]!;
  for (const n of spline.samples(0)) {
    if (n.s < s0 || n.s > s1) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < best) { best = d; at = n; }
  }
  return { u: (x - at.x) * at.rx + (z - at.z) * at.rz, hw: at.w };
}

const SPHERE_PROBES: ReadonlyArray<readonly [number, number, number]> = (() => {
  const d = 1 / Math.sqrt(3);
  const out: Array<[number, number, number]> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0, 0, 0]];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push([sx * d, sy * d, sz * d]);
  return out;
})();

let high: Built;
beforeAll(() => { high = build('high'); }, T);
afterAll(() => high.dispose());

describe('the checker itself', () => {
  it('catches something planted in the route\'s channel, and lets the air above it be', () => {
    const q = createTrackSample();
    let planted = 0;
    for (let s = 70; s <= 190; s += 23) {
      spline.sampleAt(high.room.branch, s, 0, q);
      expect(channels.intrusion(q.cx, q.cy + 5, q.cz), `s ${s}`).toBeCloseTo(5, 1);
      expect(channels.intrusion(q.cx, q.cy + 30, q.cz), `s ${s}`).toBeNull();
      expect(channels.intrusion(q.cx + q.rx * (q.halfWidth + 3), q.cy + 5, q.cz + q.rz * (q.halfWidth + 3)), 'beside the water is free').toBeNull();
      planted++;
    }
    expect(planted).toBeGreaterThanOrEqual(5);
  });
});

// ═════════════════════════ 1. the room in the layout ═════════════════════════

describe('the room in the layout', () => {
  it('is the route found by its secret id, behind a doorway on the left, hidden by the falls', () => {
    const { room } = high;
    expect(room.key).toBe('grotto');
    expect(room.name).toBe('The Lava Lamp Grotto');
    expect(room.hiding).toBe('waterfall');
    expect(room.parent).toBe(0);
    expect(room.catastrophe, 'it always exists: no gate on its meshes').toBeNull();
    expect(room.door[2], 'the left wall of the half-pipe').toBe(-1);
    expect(layout.branches[room.branch]!.secret!.id).toBe('lava-lamp-grotto');
    expect(room.length).toBeGreaterThan(280);
    expect(room.length).toBeLessThan(360);
  });

  it('is built by the registry from this file, and by nothing else', () => {
    expect(interiorBuilders.grotto).toBe(G.buildGrottoInterior);
    expect(roomsOf(layout, spline).map((r) => r.key)).toContain('grotto');
  });

  it('has a curtain of painted falls across its doorway, on the left of the half-pipe', () => {
    const falls = layout.curtains.filter((c) => c.style === 'waterfall' && c.branch === 0);
    expect(falls.length).toBe(1);
    const c = falls[0]!;
    expect(c.s).toBeGreaterThan(high.room.door[0]);
    expect(c.s).toBeLessThan(high.room.door[1]);
    expect(c.u, 'on the doorway side').toBeLessThan(0);
    expect(c.width, 'a mouth is 18 m or more').toBeGreaterThanOrEqual(18);
  });
});

// ═════════════════════════ 2. where things are along the route ═════════════════════════

describe('stations of the room (read from the route, so they follow a retuned one)', () => {
  it('are in order: shell, mouth, ring, hall, breach, end of the shell', () => {
    const st = high.hall.st;
    expect(st.shellS0).toBeGreaterThanOrEqual(0);
    expect(st.shellS0).toBeLessThan(st.mouthS);
    expect(st.mouthS).toBeLessThan(st.ringS0);
    expect(st.ringS0).toBeLessThan(st.hallS0);
    expect(st.hallS0).toBeLessThan(st.hallS1);
    expect(st.hallS1).toBeLessThan(st.breachS);
    expect(st.breachS).toBeLessThan(st.shellS1);
    expect(st.shellS1).toBeLessThanOrEqual(high.room.length);
  });

  it('put the mouth where the centre line first stands beyond the half-pipe wall, and the breach where it is back inside the water', () => {
    const { st } = high.hall;
    const side = high.room.door[2];
    const at = (s: number) => {
      const q = createTrackSample();
      spline.sampleAt(high.room.branch, s, 0, q);
      return mainCut(q.cx, q.cz, high.room.door[0] - 140, high.room.door[1] + 260);
    };
    expect(at(st.mouthS - 6).u * side, 'before the mouth: inside the water').toBeLessThanOrEqual(at(st.mouthS - 6).hw + 0.5);
    expect(at(st.mouthS + 2).u * side, 'after it: beyond the wall').toBeGreaterThan(at(st.mouthS + 2).hw);
    expect(at(st.hallS1).u * side, 'the hall is beside the water').toBeGreaterThan(at(st.hallS1).hw);
    expect(at(st.breachS + 2).u * side, 'at the breach: back inside').toBeLessThan(at(st.breachS + 2).hw);
    // the design: a mouth near 54 m, a hall of 44 m of water about 110 m long, a breach near 214 m
    expect(st.mouthS).toBeGreaterThan(40);
    expect(st.mouthS).toBeLessThan(70);
    expect(st.hallS1 - st.hallS0).toBeGreaterThan(90);
    expect(st.breachS).toBeGreaterThan(195);
    expect(st.breachS).toBeLessThan(240);
  });

  it('find the hall where the half width is widest: 44 m of water between the rims', () => {
    const { st } = high.hall;
    const q = createTrackSample();
    let widest = 0;
    for (let s = st.hallS0; s <= st.hallS1; s += 4) {
      spline.sampleAt(high.room.branch, s, 0, q);
      widest = Math.max(widest, q.halfWidth);
    }
    expect(widest * 2).toBeGreaterThanOrEqual(40);
    spline.sampleAt(high.room.branch, st.mouthS, 0, q);
    expect(q.halfWidth * 2, 'the throat is narrower').toBeLessThan(widest * 2 - 10);
  });

  it('give a profile with a low throat, a hall crown near 60 m, 13 m of ledge, and a roof that peels back at the breach', () => {
    const { st } = high.hall;
    const p = G.grottoProfile(st);
    const throat = p(st.mouthS + 4, 12);
    const hall = p((st.hallS0 + st.hallS1) / 2, 21);
    const neck = p(st.breachS + 8, 12);
    expect(throat.crownH!).toBeLessThan(42);
    expect(hall.crownH!).toBeGreaterThanOrEqual(58);
    expect(hall.wallGap!).toBeCloseTo(G.GAP_MAX_M, 3);
    expect(hall.closure).toBe(1);
    expect(neck.closure!, 'the roof is open at the lip').toBeLessThan(0.8);
    expect(neck.wallGap!, 'and the walls splay').toBeGreaterThan(throat.wallGap!);
  });
});

// ═════════════════════════ 3. the shell ═════════════════════════

describe('the shell', () => {
  it('has a ceiling 24 m or more over the water at every station (the kit measures it; the sweep reports it)', () => {
    const sweep = G.shellSweep(high.hall);
    expect(sweep.geometry).not.toBeNull();
    expect(sweep.stations).toBeGreaterThan(15);
    expect(sweep.minCeilingM).toBeGreaterThanOrEqual(24);
  });

  it.each(QUALITIES)('%s: no surface of any static mesh is inside any channel below 24 m over its water', (quality) => {
    const b = quality === 'high' ? high : build(quality);
    try {
      expect(b.meshes.length).toBeGreaterThan(5);
      const bad: string[] = [];
      let checked = 0;
      for (const mesh of b.meshes) {
        if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue;
        forSurfacePoints(mesh.geometry, (x, y, z) => {
          checked++;
          const above = channels.intrusion(x, y, z);
          if (above !== null && !bad.some((m) => m.startsWith(mesh.name))) bad.push(`${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
        });
      }
      expect(checked).toBeGreaterThan(5000);
      expect(bad).toEqual([]);
    } finally {
      if (b !== high) b.dispose();
    }
  }, T);

  it('keeps the hall\'s wall off the half-pipe\'s river: no dome floats over the water beside it', () => {
    const { st } = high.hall;
    const sweep = G.shellSweep(high.hall);
    const pos = sweep.geometry!.getAttribute('position');
    const along = sweep.geometry!.getAttribute('aShell');
    let checked = 0;
    for (let i = 0; i < pos.count; i++) {
      const s = along.getY(i);
      if (s < st.hallS0 + 8 || s > st.hallS1 - 8) continue;
      checked++;
      const cut = mainCut(pos.getX(i), pos.getZ(i), high.room.door[0] - 140, high.room.door[1] + 260);
      expect(Math.abs(cut.u), `s ${s.toFixed(0)}`).toBeGreaterThanOrEqual(cut.hw - 0.6);
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('winds its triangles so that the front faces look OUT of the room (the paint shows dark crust to the river and light inside)', () => {
    const g = G.shellSweep(high.hall).geometry!;
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    const aShell = g.getAttribute('aShell');
    const [a, b, c, n, e1, e2, toCentre, centre] = Array.from({ length: 8 }, () => new THREE.Vector3());
    let inward = 0;
    for (let i = 0; i < idx.count; i += 3) {
      a!.fromBufferAttribute(pos, idx.getX(i));
      b!.fromBufferAttribute(pos, idx.getX(i + 1));
      c!.fromBufferAttribute(pos, idx.getX(i + 2));
      n!.crossVectors(e1!.subVectors(b!, a!), e2!.subVectors(c!, a!));
      spline.positionAt(high.room.branch, aShell.getY(idx.getX(i)), 0, 12, centre!);
      if (n!.dot(toCentre!.subVectors(centre!, a!)) > 0) inward++;
    }
    expect(idx.count / 3).toBeGreaterThan(800);
    expect(inward, 'triangles whose front face looks into the room').toBe(0);
  });

  it('follows the kit\'s brightness rule: its paint is held to the floor of the course, which is not under the river\'s ceiling', () => {
    for (const intensity of [0, 0.25, 0.5, 0.75, 1]) {
      expect(roomFloorCeiling(intensity), `Trip Intensity ${intensity}`).toBeGreaterThanOrEqual(riverCeiling(intensity));
    }
    // the shader applies the floor to the lit side of the wall: max(paint, floor)
    expect(grottoSource).toMatch(/T\.max\(T\.mix\(base, wax, core\)\.add\(glow\.mul\(halo\)\), floorNode\(shared, a\.w\)\)/);
    expect(grottoSource).toContain('ROOM_FLOOR_SHARE');
  });
});

// ═════════════════════════ 4. the wax ═════════════════════════

describe('the wax', () => {
  const blobs = () => G.planWax(high.hall);

  it('has columns on the shelf and giants in the dome at the registry rhythm: none nearer than the least a big bright thing may be', () => {
    const plan = blobs();
    const columns = plan.filter((w) => w.kind === 'column');
    const giants = plan.filter((w) => w.kind === 'giant');
    expect(columns.length, 'blobs in columns').toBeGreaterThanOrEqual(2 * G.WAX_PER_COLUMN);
    expect(columns.length % G.WAX_PER_COLUMN).toBe(0);
    expect(giants.length).toBeGreaterThanOrEqual(2);
    expect(G.WAX_MIN_SPACING_M, 'the least: 125 m/s at 2.5 Hz').toBeCloseTo(PATTERN_TRAVEL_MPS / PATTERN_MAX_HZ, 9);
    expect(G.WAX_STEP_M).toBeGreaterThanOrEqual(G.WAX_MIN_SPACING_M);
    // a column is WAX_PER_COLUMN blobs at one place, a stream of one lamp
    const places = new Map<string, number>();
    for (const w of columns) places.set(`${w.x.toFixed(2)},${w.z.toFixed(2)}`, (places.get(`${w.x.toFixed(2)},${w.z.toFixed(2)}`) ?? 0) + 1);
    for (const n of places.values()) expect(n).toBe(G.WAX_PER_COLUMN);
    for (const side of [-1, 1]) {
      const along = [...new Set(columns.filter((w) => Math.sign(w.u) === side).map((w) => w.s))].sort((x, y) => x - y);
      for (let i = 1; i < along.length; i++) expect(along[i]! - along[i - 1]!, `columns on side ${side}`).toBeGreaterThanOrEqual(G.WAX_MIN_SPACING_M);
    }
    const g = giants.map((w) => w.s).sort((x, y) => x - y);
    for (let i = 1; i < g.length; i++) expect(g[i]! - g[i - 1]!, 'giants').toBeGreaterThanOrEqual(G.WAX_MIN_SPACING_M);
    // the same plan at every quality: only the tessellation of the spheres changes with it
    for (const q of ['ultra', 'low'] as QualityPreset[]) {
      const b = build(q);
      try {
        expect(G.planWax(b.hall).length, q).toBe(plan.length);
      } finally {
        b.dispose();
      }
    }
  }, T);

  it('is deterministic', () => {
    expect(blobs()).toEqual(blobs());
  });

  it('keeps the dome in front of the sigil over the mouth free of giants, and every giant inside the hall', () => {
    const { st } = high.hall;
    for (const w of blobs().filter((b) => b.kind === 'giant')) {
      expect(w.s, 'giants start behind the mouth ring').toBeGreaterThanOrEqual(st.ringS0 + G.SIGIL_CLEAR_M);
      expect(w.s).toBeLessThanOrEqual(st.hallS1);
    }
  });

  it('keeps every blob, at every phase of its envelope, out of every channel and inside the room', () => {
    const { hall } = high;
    const pose = { lift: 0, grow: 0, sxz: 1, sy: 1 };
    let probes = 0;
    for (const w of blobs()) {
      const stn = G.stationAt(hall, w.s);
      if (w.kind === 'column') {
        expect(w.rise, 'a column rises at least this far').toBeGreaterThanOrEqual(G.RISE_MIN_M);
        expect(G.columnFits(stn.section, w.u, w.h0, w.rise, w.radius), `column s ${w.s.toFixed(0)} u ${w.u.toFixed(1)} fits the section`).toBe(true);
        for (let k = 0; k <= 24; k++) {
          G.columnPose(k / 24, pose);
          const rxz = w.radius * pose.grow * pose.sxz * G.WAX_BODY_MAX + G.WAX_SWAY_M;
          const ry = w.radius * pose.grow * pose.sy * G.WAX_BODY_MAX;
          const cy = w.y + pose.lift * w.rise;
          for (const [dx, dy, dz] of SPHERE_PROBES) {
            probes++;
            const x = w.x + dx * rxz * stn.rx + dz * rxz * stn.tx;
            const z = w.z + dx * rxz * stn.rz + dz * rxz * stn.tz;
            const y = cy + dy * ry;
            expect(channels.intrusion(x, y, z), `column s ${w.s.toFixed(0)} phase ${k}/24`).toBeNull();
            // and beside the rim: the nearest edge of its body is at least the rim zone from the water edge
            expect(Math.abs((x - stn.cx) * stn.rx + (z - stn.cz) * stn.rz) - stn.hw, `column s ${w.s.toFixed(0)} keeps off the water`).toBeGreaterThanOrEqual(G.WAX_LEDGE_GAP_M - 0.4);
          }
        }
      } else {
        const reach = G.giantReach(w.radius);
        for (const bob of [-G.GIANT_BOB_M, 0, G.GIANT_BOB_M]) {
          for (const [dx, dy, dz] of SPHERE_PROBES) {
            probes++;
            const x = w.x + (dx * stn.rx + dz * stn.tx) * reach;
            const z = w.z + (dx * stn.rz + dz * stn.tz) * reach;
            const y = w.y + bob + dy * reach;
            for (const over of channels.above(x, y, z)) {
              expect(over.above, `giant s ${w.s.toFixed(0)} is ${over.above.toFixed(1)} m over a channel's water`).toBeGreaterThanOrEqual(CLEAR_H);
            }
          }
        }
        expect(w.rise, 'a giant bobs, it does not rise').toBe(G.GIANT_BOB_M);
      }
    }
    expect(probes).toBeGreaterThan(3000);
  });

  it('has an envelope the shader and the plan agree on: the unit sphere grows from nothing, swells, and goes back to nothing', () => {
    const p = { lift: 0, grow: 0, sxz: 1, sy: 1 };
    expect(G.columnPose(0, p).grow).toBe(0);
    expect(G.columnPose(1, p).grow, 'the wrap does not pop: it is nothing at both ends').toBe(0);
    expect(G.columnPose(0.5, p).grow).toBe(1);
    expect(G.columnPose(0.5, p).sy, 'it stretches as it rises').toBeGreaterThan(1.3);
    expect(G.columnPose(0.5, p).sxz * G.columnPose(0.5, p).sy ** 0.5, 'and keeps its volume').toBeCloseTo(1, 6);
    let xz = 0;
    let y = 0;
    for (let i = 0; i <= 2000; i++) {
      G.columnPose(i / 2000, p);
      xz = Math.max(xz, p.grow * p.sxz * G.WAX_BODY_MAX);
      y = Math.max(y, p.grow * p.sy * G.WAX_BODY_MAX);
    }
    expect(G.WAX_EXTENT.xz).toBeGreaterThanOrEqual(xz - 1e-9);
    expect(G.WAX_EXTENT.y).toBeGreaterThanOrEqual(y - 1e-9);
    expect(G.WAX_EXTENT.xz, 'a column is never wider than a radius and a bit').toBeLessThan(1.3);
    expect(G.WAX_EXTENT.y).toBeLessThan(1.9);
  });

  it('moves slowly: nothing travels faster than WAX_SPEED_MAX_MPS even at the fastest clock', () => {
    const fastest = G.WAX_CLOCK_MAX_CYCLES_PER_S;
    let topRise = 0;
    for (const w of blobs()) {
      const v = w.kind === 'column' ? w.rise * fastest : w.rise * 2 * Math.PI * 0.25 * fastest;
      topRise = Math.max(topRise, v);
    }
    expect(topRise).toBeLessThanOrEqual(G.WAX_SPEED_MAX_MPS);
    // at rest a rise takes WAX_RISE_S seconds: a boat at 125 m/s crosses the whole hall in 1 s, the wax is a still picture to it
    expect(G.WAX_RISE_S).toBeGreaterThanOrEqual(20);
  });

  it('runs a clock that follows the mids by speeding up and slowing down, never by jumping', () => {
    const clock: G.WaxClock = { cycles: 0, mids: 0 };
    const quiet = { ...clock };
    for (let i = 0; i < 600; i++) G.stepWaxClock(quiet, 1 / 60, 0);
    expect(quiet.cycles, '10 s at rest: 10 / WAX_RISE_S of a cycle').toBeCloseTo(10 / G.WAX_RISE_S, 6);
    const loud = { cycles: 0, mids: 0 };
    let last = 0;
    let worstStep = 0;
    for (let i = 0; i < 600; i++) {
      G.stepWaxClock(loud, 1 / 60, 1);
      worstStep = Math.max(worstStep, loud.cycles - last);
      last = loud.cycles;
    }
    expect(loud.cycles, 'loud mids make it faster').toBeGreaterThan(quiet.cycles);
    expect(worstStep, 'by at most the cap per second').toBeLessThanOrEqual(G.WAX_CLOCK_MAX_CYCLES_PER_S / 60 + 1e-9);
    // one beat of mids does not move it by more than a rate change: no step of the clock is larger than a frame at the cap
    const before = { ...loud };
    G.stepWaxClock(loud, 1 / 60, 0);
    expect(loud.cycles - before.cycles).toBeGreaterThan(0);
    expect(loud.cycles - before.cycles).toBeLessThanOrEqual(G.WAX_CLOCK_MAX_CYCLES_PER_S / 60 + 1e-9);
  });

  it('ignores bad time and bad mids, caps a long frame at 0.1 s, and wraps at a multiple of 4', () => {
    const c: G.WaxClock = { cycles: 5, mids: 0.5 };
    for (const dt of [NaN, -1, 0, Infinity, -Infinity]) {
      const before = { ...c };
      G.stepWaxClock(c, dt, 1);
      if (!Number.isFinite(dt) || dt <= 0) expect(c, `dt ${dt}`).toEqual(before);
    }
    const a: G.WaxClock = { cycles: 0, mids: 0 };
    const b: G.WaxClock = { cycles: 0, mids: 0 };
    G.stepWaxClock(a, 5, 0);
    G.stepWaxClock(b, 0.1, 0);
    expect(a.cycles).toBeCloseTo(b.cycles, 12);
    const w: G.WaxClock = { cycles: G.WAX_CLOCK_WRAP - 0.001, mids: 0 };
    G.stepWaxClock(w, 0.1, 1);
    expect(w.cycles).toBeLessThan(0.01);
    expect(Number.isFinite(w.mids)).toBe(true);
    expect(G.WAX_CLOCK_WRAP % 4, 'the bob (1/4 cycle per cycle) and the sway (2 and 3) stay continuous across the wrap').toBe(0);
    G.stepWaxClock(c, 0.05, NaN);
    expect(Number.isFinite(c.cycles) && Number.isFinite(c.mids)).toBe(true);
  });
});

// ═════════════════════════ 5. the pieces ═════════════════════════

describe('the pools, rings, sigil and shards', () => {
  it('lays a molten shelf on each side of the hall that has room for one, level with the parapet and clear of every channel', () => {
    const mesh = high.byName('syn:room:grotto:pool')!;
    expect(mesh).toBeDefined();
    const pos = mesh.geometry.getAttribute('position');
    const att = mesh.geometry.getAttribute('aShell');
    const q = createTrackSample();
    let left = 0;
    let right = 0;
    for (let i = 0; i < pos.count; i++) {
      expect(att.getZ(i), 'pool mode').toBe(G.MODE.pool);
      const s = att.getY(i);
      spline.sampleAt(high.room.branch, s, 0, q);
      const u = (pos.getX(i) - q.cx) * q.rx + (pos.getZ(i) - q.cz) * q.rz;
      expect(Math.abs(u) - q.halfWidth, 'it starts beyond the parapet').toBeGreaterThanOrEqual(G.POOL_FROM_M - 0.3);
      expect(pos.getY(i) - (q.cy + u * q.bankTan), 'it is level with the edge plus the lift').toBeCloseTo(G.SHELF_LIFT_M, 1);
      if (u < 0) left++;
      else right++;
    }
    expect(left).toBeGreaterThan(30);
    expect(right, 'the side that runs beside the river has a shorter shelf').toBeGreaterThan(0);
    expect(left).toBeGreaterThan(right);
  });

  it('rings the room at the kit\'s 64 m rib rhythm, the first just inside the mouth, then the lip of the burst', () => {
    const { st } = high.hall;
    const stations = G.ringStations(st);
    expect(stations[0]).toBeCloseTo(st.ringS0, 6);
    expect(stations.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < stations.length; i++) expect(stations[i]! - stations[i - 1]!).toBeCloseTo(SYN_PATTERNS.roomRibs.periodM, 6);
    expect(stations[stations.length - 1]!).toBeLessThan(st.breachS - 10);
    const mesh = high.byName('syn:room:grotto:rings')!;
    expect(mesh).toBeDefined();
    const along = mesh.geometry.getAttribute('aShell');
    const seen = new Set<number>();
    for (let i = 0; i < along.count; i++) {
      expect(along.getZ(i)).toBe(G.MODE.lip);
      seen.add(Math.round(along.getY(i)));
    }
    expect(seen.size, 'every ring is drawn, and the lip').toBeGreaterThanOrEqual(stations.length);
    expect([...seen].some((s) => Math.abs(s - (st.shellS1 - 0.6)) <= 1), 'the lip of the burst').toBe(true);
  });

  it('hangs the lotus sigil over the mouth: ten petals, petal + 1 lit (two for the second secret), facing the river it is approached on', () => {
    expect(G.sigilLit(0)).toBe(1);
    expect(G.sigilLit(1)).toBe(2);
    expect(G.sigilLit(9)).toBe(10);
    expect(G.sigilLit(40)).toBe(10);
    expect(G.sigilLit(-3)).toBe(1);
    const petal = layout.branches[high.room.branch]!.secret!.petal;
    expect(petal).toBe(1);
    const sigil = G.planSigil(high.hall, petal);
    expect(sigil.petals.length).toBe(G.SIGIL_PETALS);
    expect(sigil.petals.filter((p) => p.lit).length).toBe(2);
    expect(sigil.petals.slice(0, 2).every((p) => p.lit), 'the first two from the top, clockwise').toBe(true);
    const stn = G.stationAt(high.hall, high.hall.st.ringS0 - 2.2);
    const water = createTrackSample();
    spline.sampleAt(high.room.branch, stn.s, 0, water);
    const tangent = new THREE.Vector3(stn.tx, 0, stn.tz).normalize();
    expect(new THREE.Vector3(...sigil.normal).dot(tangent), 'it looks back along the river').toBeLessThan(-0.8);
    const roof = G.archHeightAt(stn.section, 0);
    for (const p of sigil.petals) {
      expect(p.points.length).toBe(4);
      for (const [x, y, z] of p.points) {
        expect(y - water.cy, 'every petal is 24 m or more over the water').toBeGreaterThanOrEqual(CLEAR_H);
        expect(y - water.cy, 'and under the roof').toBeLessThanOrEqual(roof);
        expect(channels.intrusion(x, y, z)).toBeNull();
      }
    }
    expect(Math.hypot(sigil.centre[0] - water.cx, sigil.centre[2] - water.cz), 'on the centre line').toBeLessThan(0.5);
    // it is a face of its mesh, in two modes: lit and dim
    const mesh = high.byName('syn:room:grotto:sigil')!;
    const modes = new Set<number>();
    const z = mesh.geometry.getAttribute('aShell');
    for (let i = 0; i < z.count; i++) modes.add(z.getZ(i));
    expect([...modes].sort()).toEqual([G.MODE.lip, G.MODE.sigilDim]);
  });

  it('flings shards out of the last ring, forward and outward, each clear of every channel and none longer than a ring is wide', () => {
    const { hall } = high;
    const shards = G.planShards(hall);
    expect(shards.length).toBeGreaterThanOrEqual(10);
    const stn = G.stationAt(hall, hall.st.shellS1 - 0.6);
    const forward = new THREE.Vector3(stn.tx, stn.ty, stn.tz).normalize();
    const dir = new THREE.Vector3();
    for (const sh of shards) {
      dir.set(sh.tip[0] - sh.base[0], sh.tip[1] - sh.base[1], sh.tip[2] - sh.base[2]);
      const length = dir.length();
      expect(length).toBeGreaterThanOrEqual(4 * 0.6);
      expect(length).toBeLessThanOrEqual(17.01);
      expect(dir.normalize().dot(forward), 'forward').toBeGreaterThan(0.3);
      expect(Math.hypot(sh.base[0] - stn.cx, sh.base[2] - stn.cz), 'rooted in the last ring').toBeLessThan(45);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const x = sh.base[0] + (sh.tip[0] - sh.base[0]) * t;
        const y = sh.base[1] + (sh.tip[1] - sh.base[1]) * t;
        const z = sh.base[2] + (sh.tip[2] - sh.base[2]) * t;
        expect(channels.intrusion(x, y, z), `a shard at ${t}`).toBeNull();
      }
      expect(sh.half).toBeLessThan(2);
    }
    const mesh = high.byName('syn:room:grotto:shards')!;
    expect(mesh.geometry.getAttribute('position').count).toBe(shards.length * 9);
    const att = mesh.geometry.getAttribute('aShell');
    for (let i = 0; i < att.count; i++) {
      expect(att.getZ(i)).toBe(G.MODE.shard);
      expect([0, 1]).toContain(att.getX(i));
    }
  });

  it('breaks the wall outward at the end of the neck: the shell opens and its roof peels back', () => {
    const { st } = high.hall;
    const stn = G.stationAt(high.hall, st.shellS1 - 0.6);
    const mid = G.stationAt(high.hall, (st.hallS0 + st.hallS1) / 2);
    expect(stn.section.hMax, 'a lower crown than the hall').toBeLessThan(mid.section.hMax - 10);
    // the arch does not close: the top of the last ring is open
    const top = G.archHeightAt(stn.section, 0);
    expect(top === -Infinity || top < stn.section.hMax + 1e-6).toBe(true);
    const lastArch = stn.section.left[stn.section.left.length - 1]!;
    expect(Math.abs(lastArch.u), 'the last arch vertex is far from the middle: the roof is a lip, open above').toBeGreaterThan(stn.hw * 0.5);
  });
});

describe('the stray notes and the embers', () => {
  it('drift along a path from the half-pipe\'s water 120 m before the doorway into the mouth', () => {
    const { hall, room } = high;
    const path = G.planNotePath(hall);
    expect(path.count).toBeGreaterThan(20);
    expect(path.length).toBeGreaterThan(150);
    const entry = spline.branchInfo(room.branch).entryMainS;
    const first = mainCut(path.pts[0]!, path.pts[2]!, entry - 160, entry + 60);
    expect(Math.abs(first.u), 'starts on the half-pipe\'s water').toBeLessThanOrEqual(first.hw);
    let nearest = Infinity;
    let at = 0;
    for (const n of spline.samples(0)) {
      const d = Math.hypot(n.x - path.pts[0]!, n.z - path.pts[2]!);
      if (d < nearest) { nearest = d; at = n.s; }
    }
    expect(at, 'about 120 m before the doorway').toBeGreaterThan(entry - 135);
    expect(at).toBeLessThan(entry - 105);
    const q = createTrackSample();
    let deepest = 0;
    for (let s = 0; s <= room.length; s += 2) {
      spline.sampleAt(room.branch, s, 0, q);
      const d = Math.hypot(q.cx - path.pts[path.pts.length - 3]!, q.cz - path.pts[path.pts.length - 1]!);
      if (d < 6) deepest = s;
    }
    expect(deepest, 'and ends inside the mouth').toBeGreaterThanOrEqual(hall.st.mouthS + 24);
    // 1.2 to 2 m over the water of the channel it is in
    const p = { x: 0, y: 0, z: 0, size: 0 };
    for (let i = 0; i < 40; i++) {
      G.notePose(path, i % 8, 8, i * 0.9, p);
      const waters = channels.above(p.x, p.y, p.z).map((w) => w.above).filter((a) => a > -1);
      expect(waters.length).toBeGreaterThan(0);
      const above = Math.min(...waters);
      expect(above, `note at ${i * 0.9} s`).toBeGreaterThan(0.6);
      expect(above).toBeLessThan(3);
    }
  });

  it('are one every SYN_PATTERNS.notes.periodM (4 to 14), tiny, and fade in and out at the ends of the path', () => {
    const path = G.planNotePath(high.hall);
    const n = G.noteCount(path);
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(14);
    expect(path.length / n, 'at least one pattern period apart').toBeGreaterThanOrEqual(SYN_PATTERNS.notes.periodM - 1e-9);
    expect(G.NOTE_SIZE_M).toBeLessThan(1);
    expect(G.NOTE_SPEED_MPS).toBeLessThanOrEqual(6);
    const p = { x: 0, y: 0, z: 0, size: 0 };
    // a note at the very start or end of its path has no size: it never pops
    G.notePose(path, 0, n, 0, p);
    expect(p.size).toBe(0);
    G.notePose(path, 0, n, (path.length * 0.9999) / G.NOTE_SPEED_MPS, p);
    expect(p.size).toBeLessThan(0.01);
    for (let t = 0; t < 120; t += 0.7) {
      for (let i = 0; i < n; i++) {
        G.notePose(path, i, n, t, p);
        expect(Number.isFinite(p.x + p.y + p.z + p.size)).toBe(true);
        expect(p.size).toBeLessThanOrEqual(G.NOTE_SIZE_M + 1e-9);
      }
    }
  });

  it('thrown embers keep above the water of the half-pipe while they can be seen, and shrink away before they land', () => {
    const { hall, room } = high;
    const burst = hall.ctx.frame(room.branch, hall.st.breachS - 4, 0, 7, {} as never);
    const rng = hall.ctx.rng('syn:grotto:motes');
    for (let i = 0; i < 40; i++) rng();
    const water = createTrackSample();
    spline.sampleAt(room.branch, hall.st.breachS - 4, 0, water);
    const p = { x: 0, y: 0, z: 0, size: 0 };
    let visible = 0;
    for (let k = 0; k < 24; k++) {
      const e = { phase: k / 24, jx: ((k * 7) % 11) / 11 - 0.5, jz: ((k * 5) % 13) / 13 - 0.5, speed: 8 + (k % 6) };
      for (let t = 0; t < 12; t += 0.2) {
        G.emberPose(burst, e, t, p);
        expect(Number.isFinite(p.x + p.y + p.z + p.size)).toBe(true);
        expect(p.size).toBeLessThanOrEqual(G.EMBER_SIZE_M + 1e-9);
        if (p.size > 0.05) {
          visible++;
          expect(p.y - water.cy, 'a visible ember is at least 2 m over the water').toBeGreaterThan(2);
          expect(Math.hypot(p.x - burst.x, p.z - burst.z), 'and within 60 m of the burst').toBeLessThan(60);
        }
      }
    }
    expect(visible).toBeGreaterThan(100);
    expect(G.EMBER_COUNT).toBeLessThanOrEqual(24);
  });
});

// ═════════════════════════ 6. the course's rules ═════════════════════════

describe('no strobe, no overlay, no text', () => {
  it('draws its patterns at registered rhythms under the flicker rule: the lattice, the rings, the notes', () => {
    for (const spec of [SYN_PATTERNS.lavaBlobs, SYN_PATTERNS.roomRibs, SYN_PATTERNS.notes, SYN_PATTERNS.roomRims]) {
      expect(patternIsSafe(spec), spec.name).toBe(true);
    }
    // the big ones (the lattice, the rings) are under the rate limit themselves; the notes and rims are tiny thin emitters (area under 2 %)
    for (const spec of [SYN_PATTERNS.lavaBlobs, SYN_PATTERNS.roomRibs]) expect(patternHz(spec), spec.name).toBeLessThanOrEqual(PATTERN_MAX_HZ + 1e-9);
    for (const spec of [SYN_PATTERNS.notes, SYN_PATTERNS.roomRims]) expect(spec.area, spec.name).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
    expect(G.LAVA).toBe(SYN_PATTERNS.lavaBlobs);
    expect(G.LAVA.periodM).toBe(80);
    // two blobs of the wall are never nearer than (1 - jitter) periods along the route: even then they pass a boat at 125 m/s under 2.5 Hz
    expect(PATTERN_TRAVEL_MPS / ((1 - G.BLOB_JITTER_S) * G.LAVA.periodM)).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    // the lattice only drifts across the route, at under 3 m/s: it adds nothing to the rhythm along it
    expect(G.BLOB_DRIFT_MPS).toBeLessThan(3);
    expect(PATTERN_TRAVEL_MPS / SYN_PATTERNS.roomRibs.periodM).toBeLessThanOrEqual(PATTERN_MAX_HZ);
  });

  it('reads no live audio into a colour: the mids drive the wax clock only, and nothing is flagged by the source scan', () => {
    const code = grottoSource.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n').map((l) => l.replace(/\/\/.*$/, ''));
    const flagged = code.filter((l) => /\buBeatImpulse\b/.test(l) || (/\bu(Bass|Mids|Highs|Bands)\b/.test(l) && /emissive|brightness|luminance|exposure|bloom|opacity/i.test(l)));
    expect(flagged).toEqual([]);
    expect(code.filter((l) => /\buMids\b/.test(l)).length, 'one read of the mids, in the clock').toBe(1);
    expect(code.filter((l) => /\bu(Bass|Highs|Bands)\b/.test(l))).toEqual([]);
    expect(grottoSource, 'every pattern comes from the registry').not.toMatch(/registerPattern\s*\(/);
  });

  it('puts no text and no screen-space surface anywhere: no canvas, no sprite, no DOM, no fullscreen quad', () => {
    for (const forbidden of ['fillText', 'CanvasTexture', 'document.', 'Sprite', 'PlaneGeometry', 'screenUV', 'viewportUV', 'renderOrder']) {
      expect(grottoSource.includes(forbidden), forbidden).toBe(false);
    }
  });

  it('draws only world geometry that depth-tests: every mesh near the room, none huge, none with a render order of its own', () => {
    const centre = new THREE.Vector3();
    const sphere = new THREE.Sphere();
    const mouth = new THREE.Vector3();
    spline.positionAt(high.room.branch, high.hall.st.mouthS, 0, 10, mouth);
    for (const mesh of high.meshes) {
      const material = mesh.material as THREE.Material;
      expect(material.depthTest, mesh.name).toBe(true);
      expect(mesh.renderOrder, mesh.name).toBe(0);
      expect(mesh.parent, `${mesh.name} is world geometry in the scene, not on the camera`).toBe(high.parts.root);
      if (mesh.geometry.boundingSphere === null) mesh.geometry.computeBoundingSphere();
      sphere.copy(((mesh as THREE.InstancedMesh).boundingSphere ?? mesh.geometry.boundingSphere)!);
      expect(sphere.radius, `${mesh.name} is not a full-screen anything`).toBeLessThan(400);
      centre.copy(sphere.center);
      expect(centre.distanceTo(mouth), `${mesh.name} stands at the room`).toBeLessThan(400);
      // additive light only where it is a small mote
      if (material.blending === THREE.AdditiveBlending) {
        expect(mesh.name).toBe('syn:room:grotto:motes');
        expect(material.depthWrite).toBe(false);
      }
    }
  });
});

describe('the budget', () => {
  it.each(QUALITIES)('%s: a handful of meshes and a few thousand triangles', (quality) => {
    const b = quality === 'high' ? high : build(quality);
    try {
      expect(b.meshes.length, 'draw calls of the room').toBeLessThanOrEqual(10);
      let triangles = 0;
      for (const m of b.meshes) {
        const g = m.geometry;
        const base = g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3;
        triangles += base * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
      }
      expect(triangles).toBeGreaterThan(1500);
      expect(triangles, 'a few thousand (4 800 at High)').toBeLessThan(9000);
      expect(b.lights.length, 'lights it asks the pool for').toBeLessThanOrEqual(8);
      expect(b.lights.length).toBeGreaterThanOrEqual(5);
    } finally {
      if (b !== high) b.dispose();
    }
  }, T);

  it('is culled by distance as one room by the registry, and the wax\'s whole rise is inside the bound', () => {
    const b = build('high');
    try {
      const cull = withRoomCulling(b.ctx, () => G.buildGrottoInterior(b.ctx, b.shared, b.room), INTERIOR_CULL_M.grotto);
      expect(cull).not.toBeNull();
      const names = cull!.objects.map((o) => o.name);
      for (const name of ['syn:room:grotto:shell', 'syn:room:grotto:wax', 'syn:room:grotto:pool', 'syn:room:grotto:motes']) expect(names).toContain(name);
      const { bounds } = cull!;
      const centre = new THREE.Vector3(bounds.x, bounds.y, bounds.z);
      for (const w of G.planWax(b.hall)) {
        const top = new THREE.Vector3(w.x, w.y + (w.kind === 'column' ? w.rise : w.rise), w.z);
        expect(top.distanceTo(centre), 'the top of a rise').toBeLessThanOrEqual(bounds.radius);
      }
    } finally {
      b.dispose();
    }
  }, T);

  it('lights the room warm along its length, with magenta and gold in the hall and an orange spill outside the falls', () => {
    const { lights, room, hall } = high;
    expect(lights.length).toBe(8);
    const colours = new Set(lights.map((l) => String(l.color).toLowerCase()));
    expect(colours.size).toBeGreaterThanOrEqual(3);
    const q = createTrackSample();
    for (const l of lights) {
      expect(l.intensity).toBeGreaterThan(500);
      expect(l.distance).toBeGreaterThanOrEqual(75);
      expect(l.pulse, 'a lamp of the room does not flicker').toBeUndefined();
      // every light is in or at the room
      let nearest = Infinity;
      for (let s = 0; s <= room.length; s += 6) {
        spline.sampleAt(room.branch, s, 0, q);
        nearest = Math.min(nearest, Math.hypot(q.cx - l.x, q.cz - l.z));
      }
      expect(nearest).toBeLessThan(60);
      expect(l.y).toBeGreaterThan(q.cy - 5);
    }
    // the spill lights the half-pipe outside the falls: its nearest point on the route is before the mouth
    const spill = lights.find((l) => l.y < 30 && l.color === '#ff6a00' && l.intensity === 1800)!;
    expect(spill).toBeDefined();
    let at = 0;
    let best = Infinity;
    for (let s = 0; s <= room.length; s += 2) {
      spline.sampleAt(room.branch, s, 0, q);
      const d = Math.hypot(q.cx - spill.x, q.cz - spill.z);
      if (d < best) { best = d; at = s; }
    }
    expect(at).toBeLessThanOrEqual(hall.st.mouthS + 12);
  });
});

describe('updating it every frame', () => {
  it('moves the motes and the clock with time, survives a bad frame, and never leaves a non-finite matrix', () => {
    const b = build('high');
    try {
      const motes = b.byName('syn:room:grotto:motes') as THREE.InstancedMesh;
      const part = b.parts.dynamics[b.parts.dynamics.length - 1]!;
      const read = () => Array.from(motes.instanceMatrix.array as Float32Array);
      const before = read();
      part.update(1 / 60, 1, new THREE.PerspectiveCamera(), null);
      const after = read();
      expect(after).not.toEqual(before);
      for (const dt of [NaN, -1, 0, Infinity]) {
        const keep = read();
        part.update(dt, 2, new THREE.PerspectiveCamera(), null);
        expect(read(), `dt ${dt}`).toEqual(keep);
      }
      part.update(7, 3, new THREE.PerspectiveCamera(), null);
      for (let i = 0; i < 600; i++) part.update(1 / 60, 4 + i / 60, new THREE.PerspectiveCamera(), null);
      expect(read().every((v) => Number.isFinite(v))).toBe(true);
      expect(motes.instanceMatrix.version).toBeGreaterThan(0);
      expect(() => part.dispose()).not.toThrow();
    } finally {
      b.dispose();
    }
  }, T);
});

// ═════════════════════════ 7. shader graphs ═════════════════════════

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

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
  beforeAll(() => { (THREE as Any).PMREMNode.prototype.updateBefore = function () {}; });
  afterAll(() => { (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem; });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: the shell, the wax and the motes build, with no warning', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const m of high.meshes) {
      const name = (m.material as THREE.Material).name;
      if (name.startsWith('syn:room:grotto:') && !seen.has(name)) seen.set(name, m);
    }
    expect([...seen.keys()].sort()).toEqual(['syn:room:grotto:motes', 'syn:room:grotto:shell', 'syn:room:grotto:wax']);
    const renderer = stubRenderer(webgl);
    for (const [name, mesh] of seen) {
      const problems: string[] = [];
      const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
      const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
      let vertex = '';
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
        if (!webgl) expect((vertex.match(/var<uniform>/g) ?? []).length, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(problems, name).toEqual([]);
      expect(vertex.length, name).toBeGreaterThan(200);
    }
  }, T);
});
