/**
 * Secret D, the Mobius Underside (src/tracks/scenery/synesthesia/interiors/underside.ts, part 16 of the ride build):
 * the room's own rules, checked on the real assembled layout. Headless: it cannot see anything on screen.
 *
 *   - the tell is there early enough (200 m before the doorway opens, the rule is 150 m), twists through half a turn on its
 *     way over the edge and never leaves the sky ribbon's water footprints;
 *   - nothing the room draws stands in the clear volume of any channel (the 24 m rule, checked by a channel scan that
 *     is independent of the scenery's own Clearance class), the creatures included at their extremes;
 *   - the creatures are upside down, the geyser grows taller up the climb and stands outside the route, the sigil lights the
 *     route's own petal and faces the oncoming boats;
 *   - every repeating pattern is a registered one, slow enough by the flash rule; nothing is an overlay or text;
 *   - every material of the room builds to WGSL and GLSL;
 *   - the room is culled by distance as one room and costs a handful of draws and well under the triangle budget.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { patternHz, patternIsSafe, registeredPatterns, PATTERN_MAX_HZ, PATTERN_SMALL_AREA } from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { RIDE_ROUTE_BRANCH } from '../src/tracks/layouts/ride/routes';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { INTERIOR_CULL_M } from '../src/tracks/scenery/synesthesia/interiors';
import { roomsOf, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import {
  UNDERSIDE, UNDERSIDE_PATTERNS, buildUndersideInterior, envelopeIsClear, jellyReach, planUndersideJellies,
  planUndersideJets, planUndersideMotes, planUndersideSigil, planUndersideStream, planUndersideWhales, sigilPetalOutline,
  sprayReach,
} from '../src/tracks/scenery/synesthesia/interiors/underside';
import { SYN_PATTERNS, synShared } from '../src/tracks/scenery/synesthesia/synKit';
import { JELLY_TENTACLE_M, whaleExtent, whalePose } from '../src/tracks/scenery/synesthesia/whales';

const T = 240_000;
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const ROUTE = RIDE_ROUTE_BRANCH.underside;

/** Until the catalog has the entry the budget config borrows Ironvale's. */
function runtimeLayout(): TrackLayout {
  return (TRACK_BY_ID as Record<string, unknown>).synesthesia ? layout : { ...layout, id: 'ironvale' };
}

interface Built {
  parts: ReturnType<typeof createBuildContext>;
  shared: ReturnType<typeof synShared>;
  room: RoomInfo;
  cull: ReturnType<typeof withRoomCulling>;
  meshes: THREE.Mesh[];
}

function buildRoom(quality: QualityPreset): Built {
  const parts = createBuildContext({
    layout: runtimeLayout(), spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus(),
  });
  const shared = synShared(parts.ctx);
  const room = roomsOf(layout, spline).find((r) => r.key === 'underside')!;
  const cull = withRoomCulling(parts.ctx, () => buildUndersideInterior(parts.ctx, shared, room), INTERIOR_CULL_M.underside);
  parts.kit.flush(parts.root);
  const meshes: THREE.Mesh[] = [];
  parts.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  return { parts, shared, room, cull, meshes };
}

function triangles(mesh: THREE.Mesh): number {
  const g = mesh.geometry;
  const n = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
  return (mesh as THREE.InstancedMesh).isInstancedMesh ? n * (mesh as THREE.InstancedMesh).count : n;
}

// ───────────────────────────── an independent clearance scan ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
  branch: number; s: number; closed: boolean; length: number;
}

/** A thin deck of another channel (under its water, 5 m deep, 2 m wider than it) is not scenery in the channel below. */
const DECK_UNDER_M = 5;
const DECK_PROUD_M = 0.6;
const DECK_EDGE_M = 2;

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
          x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth,
          bank: s.bankTan, branch: b, s: d, closed: spline.branchInfo(b).closed, length,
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

  /** Metres above the water of the channel whose clear volume (24 m over its water footprint) holds the point; null if none does. */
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
      if (Math.abs(u) > o.hw + DECK_EDGE_M) continue;
      const above = y - (o.y + u * o.bank + along * o.ty);
      if (above >= -DECK_UNDER_M && above <= DECK_PROUD_M) return true;
    }
    return false;
  }
}

/** Vertices plus a lattice over large triangles, so that a big face cannot cut a channel between its corners. */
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

const channels = new Channels();
let high: Built;
beforeAll(() => {
  high = buildRoom('high');
}, T);
afterAll(() => {
  high.parts.dynamics.forEach((d) => d.dispose());
});

// ───────────────────────────── the room exists, and what is in it ─────────────────────────────

describe('the room', () => {
  it('is the route found by its secret id, floating, with a mouth wider than 18 m', () => {
    expect(high.room.branch).toBe(ROUTE);
    expect(layout.branches[ROUTE]!.secret!.id).toBe('mobius-underside');
    const s = createTrackSample();
    spline.sampleAt(ROUTE, 60, 0, s);
    expect(s.halfWidth * 2).toBeGreaterThanOrEqual(18);
    expect(s.cy, 'it floats over the sea').toBeGreaterThan(30);
  });

  it('builds the rims, the stream, the notes, the sigil, the geyser, the jellyfish and the whales', () => {
    const names = high.meshes.map((m) => m.name);
    for (const part of ['rims', 'stream', 'notes', 'geyser', 'jellies', 'whales', 'whaleSkin']) {
      expect(names, part).toContain(`syn:room:underside:${part}`);
    }
    // the sigil and the post are static kit geometry: they flushed into at least one mesh that is not one of the above
    const kit = high.meshes.filter((m) => !m.name.startsWith('syn:room:underside'));
    expect(kit.length, 'static sigil chunks').toBeGreaterThanOrEqual(1);
  });

  it.each(QUALITIES)('%s: a handful of draws and a small triangle count', (quality) => {
    const built = quality === 'high' ? high : buildRoom(quality);
    const draws = built.meshes.length;
    const tris = built.meshes.reduce((n, m) => n + triangles(m), 0);
    expect(draws, 'draw calls of the whole room').toBeLessThanOrEqual(14);
    expect(tris, 'triangles of the whole room').toBeLessThan(quality === 'ultra' ? 60_000 : 45_000);
    if (quality === 'low') expect(built.meshes.map((m) => m.name)).not.toContain('syn:room:underside:whaleSkin');
  }, T);

  it('is culled by distance as one room, and the whales carry their own bounds over every orbit', () => {
    expect(high.cull, 'the registry culls what the builder added').not.toBeNull();
    const objects = new Set<THREE.Object3D>(high.cull!.objects);
    for (const name of ['stream', 'notes', 'geyser', 'jellies', 'whales']) {
      expect(objects.has(high.meshes.find((m) => m.name === `syn:room:underside:${name}`)!), name).toBe(true);
    }
    const mesh = high.meshes.find((m) => m.name === 'syn:room:underside:whales') as THREE.InstancedMesh;
    const part = high.parts.dynamics.find((d) => d.bounds?.objects.includes(mesh))!;
    expect(part, 'a whale part with bounds').toBeTruthy();
    const b = part.bounds!;
    const centre = new THREE.Vector3(b.x, b.y, b.z);
    const p = new THREE.Vector3();
    for (const o of planUndersideWhales(high.parts.ctx, high.shared, high.room)) {
      for (let t = 0; t < 140; t += 3) {
        whalePose(o, t, p);
        expect(p.distanceTo(centre) + whaleExtent(o.length).radius, 'a whale stays inside its bounds').toBeLessThanOrEqual(b.radius + 8);
      }
    }
    expect(INTERIOR_CULL_M.underside).toBeGreaterThan(0);
  });

  it('is deterministic: the same plan every time', () => {
    const again = buildRoom('high');
    const a = planUndersideJellies(high.parts.ctx, high.shared, high.room, 14);
    const b = planUndersideJellies(again.parts.ctx, again.shared, again.room, 14);
    expect(b).toEqual(a);
    expect(planUndersideJets(again.parts.ctx, again.shared, again.room)).toEqual(planUndersideJets(high.parts.ctx, high.shared, high.room));
    expect(again.meshes.map((m) => `${m.name}:${triangles(m)}`)).toEqual(high.meshes.map((m) => `${m.name}:${triangles(m)}`));
    again.parts.dynamics.forEach((d) => d.dispose());
  }, T);
});

// ───────────────────────────── the tell ─────────────────────────────

describe('the light stream, the notes and the sigil', () => {
  const stream = () => planUndersideStream(high.parts.ctx, high.shared, high.room);

  it('is readable 150 m or more before the doorway opens, and starts on the main', () => {
    const points = stream();
    expect(points[0]!.branch).toBe(0);
    const door0 = high.room.door[0];
    expect(door0 - points[0]!.s, 'metres before the doorway opens').toBeGreaterThanOrEqual(150);
    expect(door0 - points[0]!.s).toBeCloseTo(UNDERSIDE.tellLeadM, 0);
    // and it covers the doorway, then follows the route over the edge
    const onMain = points.filter((p) => p.branch === 0);
    expect(onMain[onMain.length - 1]!.s).toBeGreaterThan(door0);
    const onRoute = points.filter((p) => p.branch === ROUTE);
    expect(onRoute.length).toBeGreaterThan(30);
    expect(onRoute[onRoute.length - 1]!.s).toBeCloseTo(UNDERSIDE.streamEndS, -1);
  });

  it('is in plain view of a boat on the main from 150 m out: ahead of it, and wide enough to see', () => {
    // the camera sits behind and above the boat (about 10 m back, 6 m up); a boat may be in any lane of the main
    const points = stream();
    const door0 = high.room.door[0];
    const sigil = planUndersideSigil(high.parts.ctx, high.shared, high.room);
    const s = createTrackSample();
    const deg = 180 / Math.PI;
    for (const lane of [-20, 0, 20]) {
      for (const before of [150, 120, 90]) {
        spline.sampleAt(0, door0 - before, lane, s);
        const px = s.cx + s.rx * lane - s.tx * 10;
        const py = s.cy + 6;
        const pz = s.cz + s.rz * lane - s.tz * 10;
        const flat = Math.hypot(s.tx, s.tz);
        const fx = s.tx / flat;
        const fz = s.tz / flat;
        const distance = (x: number, z: number): number => (x - px) * fx + (z - pz) * fz;
        const bearing = (x: number, z: number): number => Math.abs(Math.atan2((x - px) * -fz + (z - pz) * fx, distance(x, z))) * deg;
        // the stream 100-200 m ahead, and the sigil while it is still 100 m or more ahead, are in the middle 70 degrees of the picture
        const ahead = points.filter((p) => p.branch === 0 && distance(p.x, p.z) > 100 && distance(p.x, p.z) < 200);
        expect(ahead.length, `lane ${lane}, ${before} m out`).toBeGreaterThan(0);
        for (const p of ahead) expect(bearing(p.x, p.z), `stream, lane ${lane}, ${before} m out`).toBeLessThan(35);
        if (distance(sigil.x, sigil.z) > 100) {
          expect(bearing(sigil.x, sigil.z), `sigil, lane ${lane}, ${before} m out`).toBeLessThan(35);
          const up = Math.atan2(sigil.y - py, distance(sigil.x, sigil.z)) * deg;
          expect(up, 'sigil elevation').toBeLessThan(30);
          expect(up, 'sigil elevation').toBeGreaterThan(-10);
        }
      }
    }
    // the ribbon is 4 m wide: 1.5 degrees, 27 pixels on a 1080p screen of 62 degrees, at 150 m
    const apparent = 2 * Math.atan(UNDERSIDE.streamHalfWidthM / 150) * deg;
    expect(apparent).toBeGreaterThan(1.4);
    // and the sigil, 16 m across, is 6 degrees across at 150 m
    expect(2 * Math.atan(sigil.radius / 150) * deg).toBeGreaterThan(5.5);
  });

  it('is one unbroken ribbon: no gap over 10 m, no kink, arcs rising', () => {
    const points = stream();
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      expect(d, `step ${i}`).toBeLessThan(10);
      expect(b.arc).toBeGreaterThan(a.arc);
      // the direction of travel changes gently
      if (i > 1) {
        const p = points[i - 2]!;
        const dot = (a.x - p.x) * (b.x - a.x) + (a.y - p.y) * (b.y - a.y) + (a.z - p.z) * (b.z - a.z);
        expect(dot, `kink at ${i}`).toBeGreaterThan(0);
      }
    }
  });

  it('TWISTS under: half a turn between the doorway and the foot of the drop, never back, and the faces swap', () => {
    const points = stream();
    expect(points[0]!.twist).toBe(0);
    for (let i = 1; i < points.length; i++) expect(points[i]!.twist).toBeGreaterThanOrEqual(points[i - 1]!.twist - 1e-9);
    expect(points[points.length - 1]!.twist).toBeCloseTo(Math.PI, 2);
    // it is flat on its first face until just before the doorway (twistLeadM before it opens) ...
    for (const p of points.filter((q) => q.branch === 0 && q.s < high.room.door[0] - UNDERSIDE.twistLeadM - 12)) {
      expect(p.twist, `main s ${p.s}`).toBeLessThan(0.05);
    }
    // ... and has turned all the way by the time the route is at the foot of its drop (the lowest water of the route)
    const lowest = points.filter((p) => p.branch === ROUTE).reduce((best, p) => (p.y < best.y ? p : best));
    expect(lowest.twist).toBeGreaterThan(Math.PI - 0.1);
    // the face that points up flips: the ribbon's normal (across x tangent) is up at the start and down at the end
    expect(crossY(points[0]!)).toBeGreaterThan(0.9);
    expect(crossY(points[points.length - 1]!)).toBeLessThan(-0.7);
  });

  it('fades in and out, and every station is clear of every channel', () => {
    const points = stream();
    expect(points[0]!.fade).toBe(0);
    expect(points[points.length - 1]!.fade).toBeLessThan(0.02);
    expect(Math.max(...points.map((p) => p.fade))).toBe(1);
    expect(points.filter((p) => p.clear).length / points.length).toBeGreaterThan(0.97);
    const w = UNDERSIDE.streamHalfWidthM;
    for (const p of points) {
      for (const k of [-1, 0, 1]) {
        expect(channels.intrusion(p.x + p.ax * w * k, p.y + p.ay * w * k, p.z + p.az * w * k), `stream at arc ${p.arc.toFixed(0)}`).toBeNull();
      }
    }
  });

  it('sheds one note every 12 m (the registered spacing), drifting toward the mouth, outside every channel', () => {
    const points = stream();
    const motes = planUndersideMotes(high.parts.ctx, high.shared, points);
    expect(SYN_PATTERNS.notes.periodM).toBe(12);
    expect(motes.length).toBeGreaterThanOrEqual(15);
    const arcs = motes.map((m) => {
      let best = 0;
      let bestD = Infinity;
      for (const p of points) {
        const d = Math.hypot(p.x - m.x, p.y - m.y, p.z - m.z);
        if (d < bestD) { bestD = d; best = p.arc; }
      }
      return best;
    });
    for (let i = 1; i < arcs.length; i++) expect(arcs[i]! - arcs[i - 1]!, 'spacing along the stream').toBeLessThan(40);
    for (const m of motes) {
      expect(Math.hypot(m.dx, m.dy, m.dz), 'one drift cycle').toBeCloseTo(12, 3);
      // the drift runs the way the stream runs: toward the mouth (and on over the edge)
      const near = points.reduce((a, p) => (Math.hypot(p.x - m.x, p.z - m.z) < Math.hypot(a.x - m.x, a.z - m.z) ? p : a));
      expect(m.dx * near.tx + m.dy * near.ty + m.dz * near.tz).toBeGreaterThan(0);
      for (const d of [-0.5, 0.5]) {
        expect(channels.intrusion(m.x + m.dx * d, m.y + m.dy * d, m.z + m.dz * d), 'a note along its drift').toBeNull();
        expect(m.size).toBeLessThan(1.6);
      }
    }
  });

  it('stands a lotus sigil in front of the doorway, facing the oncoming boats, with the route\'s own petal lit', () => {
    const sigil = planUndersideSigil(high.parts.ctx, high.shared, high.room);
    expect(sigil.petal, 'the petal the layout gives the route').toBe(layout.branches[ROUTE]!.secret!.petal);
    expect(sigil.petal).toBe(3);
    // in front of the doorway by 50 m, on the right
    const s = createTrackSample();
    spline.sampleAt(0, high.room.door[0] - UNDERSIDE.sigilBeforeDoorM, 0, s);
    const along = (sigil.x - s.cx) * s.tx + (sigil.z - s.cz) * s.tz;
    const across = (sigil.x - s.cx) * s.rx + (sigil.z - s.cz) * s.rz;
    expect(Math.abs(along)).toBeLessThan(2);
    expect(across).toBeGreaterThan(s.halfWidth + 8);
    // it faces back toward the arriving boats: its face normal opposes the direction of travel
    const flat = Math.hypot(s.tx, s.tz);
    expect(sigil.fx * (s.tx / flat) + sigil.fz * (s.tz / flat)).toBeLessThan(-0.99);
    // the ring is readable from a distance: 16 m across, its centre up out of the water
    expect(sigil.radius * 2).toBeGreaterThanOrEqual(16);
    expect(sigil.y - s.cy).toBeGreaterThan(10);
    // ten petals, each a closed outline between the hub and the rim, the lit one in the right place (k = 3 is 108 degrees clockwise of the top)
    for (let k = 0; k < 10; k++) {
      const outline = sigilPetalOutline(sigil, k);
      expect(outline.length).toBeGreaterThanOrEqual(10);
      let far = 0;
      for (const [x, y, z] of outline) {
        const d = Math.hypot(x - sigil.x, y - sigil.y, z - sigil.z);
        far = Math.max(far, d);
        expect(d).toBeGreaterThan(sigil.radius * 0.15);
        expect(d).toBeLessThanOrEqual(sigil.radius * 1.01);
        // flat in the ring's plane
        expect((x - sigil.x) * sigil.fx + (z - sigil.z) * sigil.fz).toBeCloseTo(0, 4);
      }
      expect(far).toBeGreaterThan(sigil.radius * 0.9);
    }
    const lit = sigilPetalOutline(sigil, sigil.petal);
    const tip = lit.reduce((a, p) => (Math.hypot(p[0] - sigil.x, p[1] - sigil.y, p[2] - sigil.z) > Math.hypot(a[0] - sigil.x, a[1] - sigil.y, a[2] - sigil.z) ? p : a));
    const angle = Math.atan2(tip[1] - sigil.y, (tip[0] - sigil.x) * sigil.rx + (tip[2] - sigil.z) * sigil.rz);
    expect(angle).toBeCloseTo(Math.PI / 2 - (3 * Math.PI * 2) / 10, 1);
    // it stands outside every channel, and so do its post and its lights
    for (let k = 0; k < 10; k++) {
      for (const [x, y, z] of sigilPetalOutline(sigil, k)) expect(channels.intrusion(x, y, z), `petal ${k}`).toBeNull();
    }
    for (let y = sigil.footY; y < sigil.y; y += 2) expect(channels.intrusion(sigil.x, y, sigil.z), 'post').toBeNull();
  });
});

/** y component of (across x tangent): the face of the ribbon that points up when it is positive. */
function crossY(p: { ax: number; ay: number; az: number; tx: number; ty: number; tz: number }): number {
  return p.az * p.tx - p.ax * p.tz;
}

// ───────────────────────────── the geyser ─────────────────────────────

describe('the light geyser', () => {
  const jets = () => planUndersideJets(high.parts.ctx, high.shared, high.room);

  it('stands along the outer (left) edge of the climb back up, each jet taller than the last', () => {
    const list = jets();
    expect(list.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < list.length; i++) {
      expect(list[i]!.s).toBeGreaterThan(list[i - 1]!.s);
      expect(list[i]!.height).toBeGreaterThan(list[i - 1]!.height);
    }
    expect(list[0]!.height).toBeGreaterThanOrEqual(UNDERSIDE.jetMinH);
    expect(list[list.length - 1]!.height).toBeGreaterThanOrEqual(30);
    expect(list[list.length - 1]!.height).toBeLessThanOrEqual(UNDERSIDE.jetMaxH);
    const s = createTrackSample();
    for (const jet of list) {
      spline.sampleAt(ROUTE, jet.s, 0, s);
      const across = (jet.x - s.cx) * s.rx + (jet.z - s.cz) * s.rz;
      expect(across, 'left of the route, outside its water').toBeLessThan(-(s.halfWidth + UNDERSIDE.jetOffsetM - 0.5));
      // the spray falls outward, away from the channel
      expect(jet.ox * s.rx + jet.oz * s.rz).toBeLessThan(-0.99);
      // the foot is under the edge water, the climb is real: the water at the top jet is much higher than at the first
      expect(jet.y).toBeCloseTo(s.cy - s.halfWidth * s.bankTan - 1.5, 0);
    }
    spline.sampleAt(ROUTE, list[0]!.s, 0, s);
    const lowWater = s.cy;
    spline.sampleAt(ROUTE, list[list.length - 1]!.s, 0, s);
    expect(s.cy - lowWater, 'the geyser climbs the route back up').toBeGreaterThan(8);
  });

  it('is clear of every channel, column and spray, at full beat swell too', () => {
    for (const jet of jets()) {
      for (let y = jet.y + 1.5; y <= jet.y + jet.height + 3; y += 2) {
        // the column swells 20 % wide on the beat: check it grown
        for (const r of [0, 2.4 * 1.2]) {
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            expect(channels.intrusion(jet.x + Math.cos(a) * r, y, jet.z + Math.sin(a) * r), `jet ${jet.index}`).toBeNull();
          }
        }
      }
      for (const t of [0.25, 0.5, 0.75, 1]) {
        const reach = sprayReach(jet.height) * t * 1.2;
        for (const rise of [-jet.height * 0.4, 0, 3]) {
          expect(channels.intrusion(jet.x + jet.ox * reach, jet.y + jet.height + rise, jet.z + jet.oz * reach), `spray ${jet.index}`).toBeNull();
        }
      }
    }
  });

  it('is built as columns and spray: every jet reaches its height, and the spray falls outward and short of the route', () => {
    const mesh = high.meshes.find((m) => m.name === 'syn:room:underside:geyser')!;
    const pos = mesh.geometry.getAttribute('position');
    const run = mesh.geometry.getAttribute('aJet');
    for (const jet of jets()) {
      let top = -Infinity;
      let columnTop = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (run.getZ(i) !== jet.index) continue;
        top = Math.max(top, pos.getY(i));
        if (run.getW(i) === 0) columnTop = Math.max(columnTop, pos.getY(i));
      }
      expect(columnTop - jet.y, `jet ${jet.index} column`).toBeCloseTo(jet.height, 1);
      expect(top, 'spray rises above the column top').toBeGreaterThan(columnTop);
    }
    // every vertex stays outside the route's own footprint
    const s = createTrackSample();
    for (let i = 0; i < pos.count; i++) {
      const jetIndex = run.getZ(i);
      const jet = jets().find((j) => j.index === jetIndex)!;
      spline.sampleAt(ROUTE, jet.s, 0, s);
      const across = (pos.getX(i) - s.cx) * s.rx + (pos.getZ(i) - s.cz) * s.rz;
      expect(across, 'left of the water edge').toBeLessThan(-s.halfWidth);
    }
  });
});

// ───────────────────────────── upside-down jellyfish and whales ─────────────────────────────

describe('the creatures of the other face', () => {
  it('jellyfish hang with their bells down and their tentacles up, outside every channel at their extremes', () => {
    const jellies = planUndersideJellies(high.parts.ctx, high.shared, high.room, Math.round(18 * 0.75));
    expect(jellies.length).toBeGreaterThanOrEqual(10);
    const mesh = high.meshes.find((m) => m.name === 'syn:room:underside:jellies') as THREE.InstancedMesh;
    expect(mesh.count).toBe(jellies.length);
    const m = new THREE.Matrix4();
    const tip = new THREE.Vector3();
    const apex = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      const j = jellies[i]!;
      // a tentacle tip (it hangs 8.5 m below the rim in the geometry) is above the rim, the bell apex (1.7 m above it) below
      tip.set(0, -JELLY_TENTACLE_M, 0).applyMatrix4(m);
      apex.set(0, 1.7, 0).applyMatrix4(m);
      expect(tip.y - j.y, `tentacle ${i}`).toBeCloseTo(JELLY_TENTACLE_M * j.scale, 3);
      expect(j.y - apex.y, `bell ${i}`).toBeCloseTo(1.7 * j.scale, 3);
      // at its extremes: the full envelope, the curl and the stroke included
      const reach = jellyReach(j.scale);
      for (let y = j.y - 1.7 * j.scale - 1; y <= j.y + (JELLY_TENTACLE_M + 1.5) * j.scale; y += 3) {
        for (let k = 0; k < 8; k++) {
          expect(channels.intrusion(j.x + Math.cos(k) * reach, y, j.z + Math.sin(k) * reach), `jelly ${i}`).toBeNull();
        }
        expect(channels.intrusion(j.x, y, j.z), `jelly ${i} axis`).toBeNull();
      }
      expect(j.y - 1.7 * j.scale - 1).toBeGreaterThan(3);
    }
  });

  it('whales swim belly-up in orbits that stay clear of every channel the whole way round', () => {
    const orbits = planUndersideWhales(high.parts.ctx, high.shared, high.room);
    expect(orbits.length).toBe(2);
    const p = new THREE.Vector3();
    for (const o of orbits) {
      expect(o.length).toBeGreaterThanOrEqual(40);
      expect(o.length).toBeLessThanOrEqual(80);
      const { radius, half } = whaleExtent(o.length);
      for (let t = 0; t < 2 * Math.PI / Math.abs(o.rate); t += 2.3) {
        whalePose(o, t, p);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          for (const r of [0, radius * 0.5, radius]) {
            for (const y of [p.y - half, p.y, p.y + half]) {
              expect(channels.intrusion(p.x + Math.cos(a) * r, y, p.z + Math.sin(a) * r), `whale ${o.length}`).toBeNull();
            }
          }
        }
        expect(p.y - half - o.bob, 'above the sea').toBeGreaterThan(3);
      }
    }
    // the instance matrix turns each whale over: its belly (below the middle in the geometry) is above the middle in the world
    const mesh = high.meshes.find((m) => m.name === 'syn:room:underside:whales') as THREE.InstancedMesh;
    expect(mesh.count).toBe(orbits.length);
    const m = new THREE.Matrix4();
    const belly = new THREE.Vector3();
    const back = new THREE.Vector3();
    const root = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      root.set(0, 0, 0).applyMatrix4(m);
      belly.set(0, -6, 0).applyMatrix4(m);
      back.set(0, 6, 0).applyMatrix4(m);
      expect(belly.y, `belly ${i}`).toBeGreaterThan(root.y);
      expect(back.y, `back ${i}`).toBeLessThan(root.y);
      // the nose still points along the swimming direction: no mirror image
      expect(m.determinant(), 'a proper rotation').toBeGreaterThan(0);
    }
  });

  it('the whales update without a world, at any time, and never produce a bad matrix', () => {
    const mesh = high.meshes.find((m) => m.name === 'syn:room:underside:whales') as THREE.InstancedMesh;
    const part = high.parts.dynamics.find((d) => d.bounds?.objects.includes(mesh))!;
    const m = new THREE.Matrix4();
    for (const t of [0, 0.4, 7.7, 123.4, 3600, 99999]) {
      part.update(1 / 60, t, undefined as unknown as THREE.Camera, null);
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        for (const v of m.elements) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('keeps a margin: no creature envelope reaches a channel footprint closer than 8 m', () => {
    // the planner's own test, reversed: planting a jellyfish in the channel is refused
    const s = createTrackSample();
    spline.sampleAt(ROUTE, 200, 0, s);
    expect(envelopeIsClear(high.shared, s.cx, s.cz, s.cy + 6, s.cy + 20, 4)).toBe(false);
    spline.sampleAt(ROUTE, 200, s.halfWidth + 40, s);
    expect(envelopeIsClear(high.shared, s.cx + s.rx * (s.halfWidth + 60), s.cz + s.rz * (s.halfWidth + 60), s.cy + 6, s.cy + 20, 4)).toBe(true);
    // under the main's deck counts as the main's: nothing within 6 m under the main's water
    const m = createTrackSample();
    spline.sampleAt(0, 1990, 0, m);
    expect(envelopeIsClear(high.shared, m.cx, m.cz, m.cy - 4, m.cy - 2, 2)).toBe(false);
  });
});

// ───────────────────────────── the rules of the owner ─────────────────────────────

describe('the visual rules', () => {
  it('nothing the room draws stands in a channel (24 m rule), checked over every triangle', () => {
    const bad = new Map<string, string>();
    let checked = 0;
    for (const mesh of high.meshes) {
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue; // the creatures are checked by their envelopes above
      forSurfacePoints(mesh.geometry, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above !== null && !bad.has(mesh.name)) bad.set(mesh.name, `${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over the water`);
      });
    }
    expect(checked).toBeGreaterThan(10_000);
    expect([...bad.values()]).toEqual([]);
  });

  it('is built of world geometry only: no sprite, no screen-space layer, no text, no depth trick', () => {
    for (const mesh of high.meshes) {
      const material = mesh.material as THREE.Material;
      expect((mesh as unknown as { isSprite?: boolean }).isSprite, mesh.name).toBeUndefined();
      expect(material.depthTest, mesh.name).toBe(true);
      expect(mesh.renderOrder, mesh.name).toBe(0);
      const sphere = (mesh.geometry.boundingSphere ?? new THREE.Sphere()).radius;
      expect(sphere, `${mesh.name} is a thing in the world`).toBeLessThan(1200);
      expect((material as THREE.MeshBasicMaterial).map ?? null, mesh.name).toBeNull();
    }
    const source = readFileSync(new URL('../src/tracks/scenery/synesthesia/interiors/underside.ts', import.meta.url), 'utf8');
    for (const word of ['Sprite', 'CanvasTexture', 'OrthographicCamera', 'fillText', 'innerText', 'textContent', 'document.', 'strobe(']) {
      expect(source.includes(word), word).toBe(false);
    }
  });

  it('repeats only registered patterns, and each is slow enough by the flash rule', () => {
    const registered = new Set(registeredPatterns().map((p) => p.name));
    for (const spec of UNDERSIDE_PATTERNS) {
      expect(registered.has(spec.name), spec.name).toBe(true);
      expect(patternIsSafe(spec), spec.name).toBe(true);
      // either tiny emitters, or slow enough that no point of it passes a boat more than 2.5 times a second
      if (spec.area > PATTERN_SMALL_AREA) expect(patternHz(spec), spec.name).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    }
    expect(UNDERSIDE_PATTERNS).toContain(SYN_PATTERNS.tubeRibbons);
    expect(UNDERSIDE_PATTERNS).toContain(SYN_PATTERNS.lightRise);
    expect(UNDERSIDE_PATTERNS).toContain(SYN_PATTERNS.notes);
    // the notes are one tiny emitter every 12 m: the exemption holds because their area is tiny
    expect(SYN_PATTERNS.notes.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
  });

  it('brightens nothing on the beat: the jets swell in size (20 % at most), and the notes do not follow the beat at all', () => {
    const source = readFileSync(new URL('../src/tracks/scenery/synesthesia/interiors/underside.ts', import.meta.url), 'utf8');
    // the swell nodes feed positions only
    expect(source).toMatch(/positionNode = base\.add\(/);
    expect(source).toMatch(/positionNode = centre\.add\(/);
    expect(source).not.toMatch(/colorNode[^;]*beatSwellNode/);
    expect(source).toMatch(/swell\.mul\(0\.2\)\.add\(1\)/);
    // the notes (the clue) read the clock and their own phase and nothing of the music
    const notes = source.slice(source.indexOf('function notesMaterial'), source.indexOf('function buildNotes'));
    expect(notes.length).toBeGreaterThan(200);
    expect(notes).not.toMatch(/beatSwell|courseBeat|uSongBeat|uBass|uMids/);
  });
});

// ───────────────────────────── shaders ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for three's node builders (as tests/synesthesia-scenery.test.ts does). */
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

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the room builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const mesh of high.meshes) {
      const material = mesh.material as THREE.Material;
      if (material.name.startsWith('syn:') && !seen.has(material.name)) seen.set(material.name, mesh);
    }
    expect([...seen.keys()].filter((n) => n.startsWith('syn:underside')).sort()).toEqual([
      'syn:undersideGeyser', 'syn:undersideJelly', 'syn:undersideNotes', 'syn:undersideStream', 'syn:undersideWhaleSkin',
      'syn:undersideWhales',
    ]);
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
        if (!webgl) {
          const uniformBuffers = (vertex.match(/var<uniform>/g) ?? []).length;
          expect(uniformBuffers, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
        }
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(problems, name).toEqual([]);
      expect(vertex.length, name).toBeGreaterThan(200);
      expect(fragment.length, name).toBeGreaterThan(100);
    }
  }, T);
});
