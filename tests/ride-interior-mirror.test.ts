/**
 * Secret G, THE MIRROR WORLD (src/tracks/scenery/synesthesia/interiors/mirror.ts): the room of the route, headless.
 *
 * It checks what a headless run can check and says what it cannot: the plan read from the real layout (the coil, the two
 * mirrors, the bars, the panels, the hub), the geometry (counts, finite attributes, outward winding), the clearance rule
 * (nothing solid in any channel below 24 m, the hanging monoliths at full extension included), the ceilings of the shells, the
 * late reflection (the bars follow the spectrum and the beat half a beat behind), that nothing is a screen effect (every mesh is
 * an opaque piece of the world), the flash-safety registry, and that the two materials build to WGSL and GLSL. Nothing was
 * seen on screen: whether it reads well, how bright it is next to the river and how it runs are for the screenshot sheet and a playtest.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { BEAT_S, songBeatAt } from '../src/core/beatClock';
import { beatSwellCurve, patternIsSafe } from '../src/core/flashSafety';
import { TRIP_BAND_COUNT } from '../src/core/trip';
import { createTrackSample, type QualityPreset } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { MIRROR_LATE_BEATS, lateSwellAt } from '../src/tracks/scenery/dynamic/neon/curtains';
import { createBuildContext, type RuntimeParts } from '../src/tracks/scenery/runtime/context';
import { CLEAR_H, SYN_PATTERNS, synShared, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';
import { roomOf, shellGeometry, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import {
  FrameBatch, HALL_CROWN_M, LINTEL_MIN_M, LateBandLine, MIRROR_DECK, MIRROR_DELAY_S, MIRROR_PATTERNS, PANEL_W_M, RING_CROWN_M,
  TIP_CLEAR_M, WALL_GAP_M, buildDeckGeometry, buildFrameGeometry, buildMirrorInterior, findOverpasses, mirrorShellSpecs, outerSide,
  planMirrorRoom, ringWeight, sideProfile, type MirrorPlan,
} from '../src/tracks/scenery/synesthesia/interiors/mirror';
import { slewLevels } from '../src/tracks/scenery/synesthesia/monoliths';

const T = 120_000;
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);

interface Built {
  parts: RuntimeParts;
  shared: SynShared;
  room: RoomInfo;
  plan: MirrorPlan;
  meshes: THREE.Mesh[];
  bounds: { x: number; y: number; z: number; radius: number; cullDist?: number };
}

function build(quality: QualityPreset): Built {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const shared = synShared(parts.ctx);
  const room = roomOf(parts.ctx, 'mirror')!;
  const plan = planMirrorRoom(parts.ctx, shared, room);
  const cull = withRoomCulling(parts.ctx, () => buildMirrorInterior(parts.ctx, shared, room))!;
  return { parts, shared, room, plan, meshes: cull.objects, bounds: cull.bounds };
}

const ultra = build('ultra');
const low = build('low');

const trianglesOf = (m: THREE.Mesh): number => {
  const g = m.geometry;
  const n = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
  return n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
};

// ───────────────────────────── an independent clearance check (the rule of tests/synesthesia-scenery.test.ts) ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
  branch: number; s: number; closed: boolean; length: number;
}

/**
 * Nothing solid-looking inside any channel between its water and 24 m over it, except another channel's own thin deck (up to
 * 5 m under ITS water and 2 m wider than it): the same rule and the same cross-sections (every 2 m) as the course test. `window`
 * is the half thickness of the slab around a cross-section in which a deck is recognised (the course test uses 1.05).
 */
class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor(private readonly window = 1.05) {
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
            if (list) list.push(cut); else this.cells.set(key, [cut]);
          }
        }
      }
    }
  }

  private static apart(a: Cut, b: Cut): boolean {
    if (a.branch !== b.branch) return true;
    const d = Math.abs(a.s - b.s);
    return Math.min(d, a.closed ? a.length - d : Infinity) >= 160;
  }

  private isOtherDeck(x: number, y: number, z: number, c: Cut, list: readonly Cut[], decks: boolean): boolean {
    if (!decks) return false;
    for (const o of list) {
      if (o === c || !Channels.apart(c, o)) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const along = dx * o.tx + dz * o.tz;
      if (Math.abs(along) > this.window) continue;
      const u = dx * o.rx + dz * o.rz;
      if (Math.abs(u) > o.hw + 2) continue;
      const above = y - (o.y + u * o.bank + along * o.ty);
      if (above >= -5 && above <= 0.6) return true;
    }
    return false;
  }

  /** How far (x, y, z) is inside a clear volume, in metres above the water there; null when it is not. */
  intrusion(x: number, y: number, z: number, decks = true): number | null {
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
      if (above > 0.1 && above < 23.8 && !this.isOtherDeck(x, y, z, c, list, decks)) return above;
    }
    return null;
  }
}

const strict = new Channels(1.05);
const wide = new Channels(2.2);

/** Vertices plus a lattice over large triangles, so a big face cannot cut a channel between its corners (as the course test). */
function forSurfacePoints(geometry: THREE.BufferGeometry, visit: (x: number, y: number, z: number) => void): number {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let visited = 0;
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
        visited++;
      }
    }
  }
  return visited;
}

/** Surface points of every plain (non-instanced) mesh that lie inside a clear volume, by mesh name. */
function intrusions(meshes: readonly THREE.Mesh[], channels: Channels): Map<string, string> {
  const bad = new Map<string, string>();
  for (const mesh of meshes) {
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue;
    forSurfacePoints(mesh.geometry, (x, y, z) => {
      const above = channels.intrusion(x, y, z);
      if (above !== null && !bad.has(mesh.name)) bad.set(mesh.name, `${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
    });
  }
  return bad;
}

// ───────────────────────────── the plan ─────────────────────────────

describe('the plan, read from the layout', () => {
  const { plan, room } = ultra;

  it('finds the room by its secret id: branch 7, no catastrophe, a level doorway on the right of the main line', () => {
    expect(room.key).toBe('mirror');
    expect(room.name).toBe('The Mirror World');
    expect(layout.branches[room.branch]!.secret!.id).toBe('mirror-world');
    expect(room.catastrophe).toBeNull();
    expect(room.parent).toBe(0);
    expect(room.door[2]).toBe(1);
  });

  it('has two mirrors: the first across the main line at the doorway, the second across the route 95 m before its end', () => {
    expect(plan.frames.map((f) => f.id)).toEqual(['first', 'second']);
    const [first, second] = plan.frames as [typeof plan.frames[0], typeof plan.frames[0]];
    const curtains = layout.curtains.filter((c) => c.style === 'mirror');
    expect(curtains).toHaveLength(2);
    expect(first.branch).toBe(0);
    expect(first.s).toBeGreaterThanOrEqual(room.door[0]);
    expect(first.s).toBeLessThanOrEqual(room.door[1]);
    expect(second.branch).toBe(room.branch);
    expect(room.length - second.s).toBeGreaterThan(90);
    expect(room.length - second.s).toBeLessThan(100);
    for (const f of plan.frames) {
      const def = curtains.find((c) => c.branch === f.branch)!;
      expect(f.u0).toBeCloseTo(def.u - def.width / 2, 6);
      expect(f.u1).toBeCloseTo(def.u + def.width / 2, 6);
      expect(f.paneH).toBe(def.height);
      // the lintel clears the 24 m rule over the water with a metre to spare and the pane with its own gap
      expect(f.lintelY).toBeGreaterThanOrEqual(LINTEL_MIN_M);
      expect(f.lintelY).toBeGreaterThanOrEqual(f.paneH + 0.5);
      expect(LINTEL_MIN_M).toBeGreaterThan(CLEAR_H + 1);
      // the sigil lights as many petals as the secret's number on the counter lotus (G is the seventh)
      expect(f.petals).toBe(7);
    }
  });

  it('finds the coil from the route\'s own curvature: one turn about 58 m round a centre 58 m from the line', () => {
    const ring = plan.ring!;
    expect(ring).not.toBeNull();
    expect(ring.turnDeg).toBeGreaterThan(290);
    expect(ring.radius).toBeGreaterThan(45); // the design's minimum radius for a route
    expect(ring.radius).toBeLessThan(70);
    expect(ring.hw).toBeGreaterThanOrEqual(15);
    expect(ring.s0).toBeGreaterThan(100);
    expect(ring.s1).toBeLessThan(room.length - 100);
    // every sample of the coil lies at about that radius from the centre
    const q = createTrackSample();
    for (let s = ring.s0 + 20; s < ring.s1 - 20; s += 10) {
      spline.sampleAt(room.branch, s, 0, q);
      expect(Math.hypot(q.cx - ring.cx, q.cz - ring.cz)).toBeGreaterThan(ring.radius - 6);
      expect(Math.hypot(q.cx - ring.cx, q.cz - ring.cz)).toBeLessThan(ring.radius + 6);
    }
    // the carousel falls: the coil's water drops about 20 m
    expect(ring.yMax - ring.yMin).toBeGreaterThan(14);
    expect(ring.yMax - ring.yMin).toBeLessThan(26);
  });

  it('sees the stack under the coil: the upper leg is 21 m over the lower one', () => {
    const decks = findOverpasses({ spline }, room.branch, room.length);
    expect(decks).toHaveLength(1);
    const ring = plan.ring!;
    expect(decks[0]!.s0).toBeLessThan(ring.s0);
    expect(decks[0]!.s1).toBeGreaterThan(ring.s0);
    expect(plan.decks).toEqual(decks);
  });

  it('shapes the hall: roofed both sides in the halls, the carousel roofed on the outside only with a low lip inside', () => {
    const ring = plan.ring!;
    const mid = (ring.s0 + ring.s1) / 2;
    expect(ringWeight(ring, plan.shellS0)).toBe(0);
    expect(ringWeight(ring, mid)).toBe(1);
    expect(ringWeight(ring, plan.shellS1)).toBe(0);
    const outer = outerSide(ring);
    expect(outer).toBe(-ring.inner);
    const roof = sideProfile(ring, true, mid);
    const lip = sideProfile(ring, false, mid);
    expect(roof.crownH).toBeCloseTo(RING_CROWN_M, 6);
    expect(roof.closure!).toBeGreaterThan(0.8);
    expect(lip.closure!).toBeLessThan(0.3);
    expect(lip.spring!).toBeLessThan(0.3);
    expect(sideProfile(ring, true, plan.shellS0).crownH).toBeCloseTo(HALL_CROWN_M, 6);
    expect(sideProfile(ring, false, plan.shellS0)).toEqual(sideProfile(ring, true, plan.shellS0));
    expect(sideProfile(ring, true, plan.shellS0).wallGap).toBe(WALL_GAP_M);
  });

  it('ends in the tomb corridor: the shell stops a short vestibule past the second mirror and rims run on to the end', () => {
    const second = plan.frames[1]!;
    expect(plan.shellS1).toBeGreaterThan(second.s + 10);
    expect(plan.shellS1).toBeLessThanOrEqual(room.length);
    expect(plan.tailS0).toBeGreaterThan(second.s);
    expect(plan.tailS0).toBeLessThan(plan.shellS1);
    // where the route ends it is inside the main line's tomb corridor (main s 3700-3760)
    expect(room.exitMainS).toBeGreaterThan(3690);
    expect(room.exitMainS).toBeLessThan(3770);
  });
});

// ───────────────────────────── the meshes ─────────────────────────────

describe('the meshes', () => {
  it('are ten, named for the room, with finite attributes and sensible bounds', () => {
    const names = ultra.meshes.map((m) => m.name).sort();
    expect(names).toEqual([
      'syn:room:mirror:bars', 'syn:room:mirror:frame', 'syn:room:mirror:left', 'syn:room:mirror:left:ribs',
      'syn:room:mirror:left:rims', 'syn:room:mirror:rails', 'syn:room:mirror:right', 'syn:room:mirror:right:ribs',
      'syn:room:mirror:right:rims', 'syn:room:mirror:tail:rims',
    ]);
    for (const m of ultra.meshes) {
      const g = m.geometry;
      expect(trianglesOf(m), m.name).toBeGreaterThan(0);
      for (const name of Object.keys(g.attributes)) {
        const a = g.getAttribute(name);
        for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i]!)) throw new Error(`${m.name}: ${name} has a non-finite value`);
      }
      expect(Number.isFinite(g.boundingSphere!.radius), m.name).toBe(true);
    }
  });

  it('cost a room\'s share of the budget: under 15 meshes, 40k triangles at Ultra, fewer at Low', () => {
    const tris = (b: Built): number => b.meshes.reduce((n, m) => n + trianglesOf(m), 0);
    expect(ultra.meshes.length).toBeLessThanOrEqual(15);
    expect(tris(ultra)).toBeGreaterThan(5_000);
    expect(tris(ultra)).toBeLessThan(40_000);
    expect(tris(low)).toBeLessThan(tris(ultra));
    expect(low.plan.pendants.length).toBeLessThan(ultra.plan.pendants.length);
    // the frames, panels and hub do not change with quality: the room reads the same at Low
    expect(low.plan.frames).toEqual(ultra.plan.frames);
    expect(low.plan.panels).toEqual(ultra.plan.panels);
    expect(low.plan.crowns.length).toBe(ultra.plan.crowns.length);
  });

  it('are built from the plan alone: the same layout builds the same room', () => {
    const again = build('ultra');
    expect(again.meshes.map((m) => `${m.name}:${trianglesOf(m)}`)).toEqual(ultra.meshes.map((m) => `${m.name}:${trianglesOf(m)}`));
    expect(again.plan.pendants).toEqual(ultra.plan.pendants);
    expect(again.plan.crowns).toEqual(ultra.plan.crowns);
  });

  it('are culled by distance as one room, and the sphere holds the hub, the mirrors and the whole route', () => {
    const { bounds, plan, meshes } = ultra;
    expect(bounds.cullDist).toBeGreaterThan(0);
    const centre = new THREE.Vector3(bounds.x, bounds.y, bounds.z);
    const hub = plan.hub!;
    expect(centre.distanceTo(new THREE.Vector3(hub.cx, hub.yTop + 14, hub.cz))).toBeLessThan(bounds.radius);
    for (const f of plan.frames) {
      const at = ultra.parts.ctx.frame(f.branch, f.s, (f.u0 + f.u1) / 2, f.lintelY);
      expect(centre.distanceTo(new THREE.Vector3(at.x, at.y, at.z))).toBeLessThan(bounds.radius);
    }
    for (const m of meshes) expect(m.userData.noMerge, m.name).toBe(true);
  });

  it('are opaque pieces of the world, never a screen effect: no overlay, no filter, no flipped mesh, nothing on the camera', () => {
    for (const m of ultra.meshes) {
      const material = m.material as THREE.Material;
      expect(material.transparent, m.name).toBe(false);
      expect(material.depthTest, m.name).toBe(true);
      expect(material.depthWrite, m.name).toBe(true);
      expect(m.renderOrder, m.name).toBe(0);
      expect(m.parent, m.name).toBe(ultra.parts.root);
      expect(m.matrixWorld.determinant(), `${m.name}: a mirrored (negative-scale) mesh would be a flip`).toBeGreaterThan(0);
    }
    let cameraChild = false;
    ultra.parts.root.traverse((o) => { if ((o as THREE.Camera).isCamera) cameraChild = true; });
    expect(cameraChild).toBe(false);
  });
});

describe('geometry the room is made of', () => {
  it('a box faces outward on all six sides, and a quad faces away from the point it is given', () => {
    const b = new FrameBatch();
    b.box([5, 7, -3], [1, 0, 0], [0, 1, 0], [0, 0, 1], 2, 1, 3, 0, 0.25);
    b.quad([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [[2, 0, 0, 0], [2, 1, 0, 0], [2, 1, 1, 0], [2, 0, 1, 0]], [0.5, 0.5, -4]);
    b.triangle([0, 0, 10], [1, 0, 10], [0, 1, 10], [[1, 0, 0, 0], [1, 1, 0, 0], [1, 0, 1, 0]], [0, 0, 5], true);
    const g = b.build()!;
    const pos = g.getAttribute('position');
    expect(pos.count / 3).toBe(b.triangles);
    expect(b.triangles).toBe(12 + 2 + 2);
    const a = new THREE.Vector3();
    const c = new THREE.Vector3();
    const d = new THREE.Vector3();
    const centroid = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const toward: Array<[number, THREE.Vector3]> = [];
    for (let t = 0; t < 12; t++) toward.push([t, new THREE.Vector3(5, 7, -3)]);
    for (const [t, from] of toward) {
      a.fromBufferAttribute(pos, t * 3); c.fromBufferAttribute(pos, t * 3 + 1); d.fromBufferAttribute(pos, t * 3 + 2);
      centroid.copy(a).add(c).add(d).divideScalar(3);
      normal.copy(c).sub(a).cross(d.clone().sub(a)).normalize();
      expect(normal.dot(centroid.clone().sub(from)), `box triangle ${t} faces out`).toBeGreaterThan(0.5);
    }
    // the quad faces +z (away from a point at z -4); the 'both' triangle appears once in each winding
    for (const t of [12, 13]) {
      a.fromBufferAttribute(pos, t * 3); c.fromBufferAttribute(pos, t * 3 + 1); d.fromBufferAttribute(pos, t * 3 + 2);
      normal.copy(c).sub(a).cross(d.clone().sub(a)).normalize();
      expect(normal.z, `quad triangle ${t}`).toBeGreaterThan(0.99);
    }
    const sides: number[] = [];
    for (const t of [14, 15]) {
      a.fromBufferAttribute(pos, t * 3); c.fromBufferAttribute(pos, t * 3 + 1); d.fromBufferAttribute(pos, t * 3 + 2);
      normal.copy(c).sub(a).cross(d.clone().sub(a)).normalize();
      sides.push(Math.sign(normal.z));
    }
    expect(sides.sort()).toEqual([-1, 1]);
    g.dispose();
  });

  it('each mirror has its lintel 25 m over the water on the line of its pane, wide enough to cover it', () => {
    const mesh = ultra.parts.root.getObjectByName('syn:room:mirror:frame') as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    for (const f of ultra.plan.frames) {
      const q = spline.sampleAt(f.branch, f.s, 0, createTrackSample());
      const ez = new THREE.Vector3(q.tx, 0, q.tz).normalize();
      let lowest = Infinity;
      let leftmost = Infinity;
      let rightmost = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i) - q.cx;
        const dz = pos.getZ(i) - q.cz;
        if (Math.abs(dx * ez.x + dz * ez.z) > 1.3) continue; // within the lintel's depth of the pane
        const u = dx * q.rx + dz * q.rz;
        const h = pos.getY(i) - (q.cy + u * q.bankTan);
        if (h < f.lintelY - 0.5 || h > f.lintelY + 6 || u < f.u0 - 3 || u > f.u1 + 3) continue;
        lowest = Math.min(lowest, h);
        leftmost = Math.min(leftmost, u);
        rightmost = Math.max(rightmost, u);
      }
      expect(Number.isFinite(lowest), `${f.id}: a lintel stands at the pane`).toBe(true);
      expect(lowest, `${f.id}: its underside is above the 24 m rule`).toBeGreaterThanOrEqual(CLEAR_H + 0.5);
      expect(leftmost, `${f.id}: it spans the pane on the left`).toBeLessThanOrEqual(f.u0);
      expect(rightmost, `${f.id}: and on the right`).toBeGreaterThanOrEqual(f.u1);
    }
  });

  it('the panels face the channel and the drum faces out: no triangle of mirror is wound the wrong way', () => {
    const { plan, room } = ultra;
    const mesh = ultra.parts.root.getObjectByName('syn:room:mirror:frame') as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    const kind = mesh.geometry.getAttribute('aFrame');
    const q = createTrackSample();
    // each panel's own stretch of the route (the lap passes within 15 m of itself under the coil, so the nearest station of the whole route is not always its own)
    const stretches = plan.panels.map((p) => {
      const list: THREE.Vector3[] = [];
      for (let s = p.s - PANEL_W_M; s <= p.s + PANEL_W_M; s += 1) { spline.sampleAt(room.branch, s, 0, q); list.push(new THREE.Vector3(q.cx, q.cy + 12, q.cz)); }
      // the middle of the panel on its wall: the wall stands WALL_GAP_M beyond the water's edge, the panel 0.35 m in front of it
      const at = ultra.parts.ctx.frame(room.branch, p.s, p.side * (ultra.parts.ctx.frame(room.branch, p.s, 0, 0).halfWidth + WALL_GAP_M - 0.35), 12);
      return { centre: new THREE.Vector3(at.x, at.y, at.z), list };
    });
    const hub = plan.hub!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    const mid = new THREE.Vector3();
    let panelTriangles = 0;
    let drumTriangles = 0;
    for (let t = 0; t < pos.count / 3; t++) {
      if (kind.getX(t * 3) !== 2) continue;
      a.fromBufferAttribute(pos, t * 3); b.fromBufferAttribute(pos, t * 3 + 1); c.fromBufferAttribute(pos, t * 3 + 2);
      mid.copy(a).add(b).add(c).divideScalar(3);
      n.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
      const fromHub = Math.hypot(mid.x - hub.cx, mid.z - hub.cz);
      if (fromHub > hub.drumR * 0.96 && fromHub < hub.drumR + 0.05 && mid.y > hub.yFoot && mid.y < hub.yTop) {
        drumTriangles++;
        expect(n.x * (mid.x - hub.cx) + n.z * (mid.z - hub.cz), 'drum facet faces out').toBeGreaterThan(0.9 * hub.drumR);
        continue;
      }
      if (fromHub < hub.canopyR + 1) continue; // the canopy's glass gores are seen from both sides
      const own = stretches.reduce((x, y) => (x.centre.distanceTo(mid) < y.centre.distanceTo(mid) ? x : y));
      let best = Infinity;
      let nearest = own.list[0]!;
      for (const s of own.list) { const d = (s.x - mid.x) ** 2 + (s.z - mid.z) ** 2; if (d < best) { best = d; nearest = s; } }
      expect(Math.sqrt(best), 'a panel stands on a wall, not in the open').toBeLessThan(30);
      panelTriangles++;
      expect(n.x * (nearest.x - mid.x) + n.z * (nearest.z - mid.z), `panel at s ${plan.panels[stretches.indexOf(own)]!.s} side ${plan.panels[stretches.indexOf(own)]!.side} at ${mid.toArray().map((v) => v.toFixed(1)).join(',')} faces the channel`).toBeGreaterThan(0);
    }
    expect(panelTriangles).toBeGreaterThan(150);
    expect(drumTriangles).toBe(28);
  });

  it('every kind of paint is used: stone, neon, glass and the dim petals', () => {
    const mesh = ultra.parts.root.getObjectByName('syn:room:mirror:frame') as THREE.Mesh;
    const kind = mesh.geometry.getAttribute('aFrame');
    const seen = new Set<number>();
    for (let i = 0; i < kind.count; i++) seen.add(kind.getX(i));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });
});

// ───────────────────────────── the clearance rule and the ceilings ─────────────────────────────

describe('the rules of the fairness contract', () => {
  it('nothing solid stands in any channel below 24 m (the course rule, deck off as shipped)', () => {
    expect(MIRROR_DECK.on).toBe(false);
    let checked = 0;
    for (const m of ultra.meshes) if (!(m as THREE.InstancedMesh).isInstancedMesh) checked += forSurfacePoints(m.geometry, () => {});
    expect(checked).toBeGreaterThan(20_000);
    expect([...intrusions(ultra.meshes, strict).values()]).toEqual([]);
    expect([...intrusions(low.meshes, strict).values()]).toEqual([]);
  }, T);

  it('the checker catches something planted in a channel of the route', () => {
    const q = createTrackSample();
    spline.sampleAt(ultra.room.branch, 600, 0, q);
    expect(strict.intrusion(q.cx, q.cy + 5, q.cz)).toBeCloseTo(5, 1);
    expect(strict.intrusion(q.cx, q.cy + 30, q.cz)).toBeNull();
  });

  it('the check would catch the room if it stood in a channel: a lintel dropped to 20 m is flagged, one at 25 m is not', () => {
    const { plan, parts } = ultra;
    const f = plan.frames[1]!;
    const at = parts.ctx.frame(f.branch, f.s, 0, 0);
    const q = spline.sampleAt(f.branch, f.s, 0, createTrackSample());
    const lintel = (height: number): THREE.Mesh => {
      const b = new FrameBatch();
      b.box([at.x, at.y + height, at.z], [q.rx, 0, q.rz], [0, 1, 0], [q.tx, 0, q.tz], 9, 0.9, 1.1, 0, 0);
      const mesh = new THREE.Mesh(b.build()!);
      mesh.name = `lintel at ${height} m`;
      return mesh;
    };
    expect([...intrusions([lintel(20)], strict).keys()]).toEqual(['lintel at 20 m']);
    expect([...intrusions([lintel(f.lintelY)], strict).keys()]).toEqual([]);
  });

  it('the hanging monoliths stay clear at full extension: tips 25.5 m over a channel, 7 m over the wall strip', () => {
    const { plan } = ultra;
    expect(plan.pendants.length).toBeGreaterThan(40);
    let overChannel = 0;
    for (const p of plan.pendants) {
      const tipY = p.y - (p.minLen + p.rangeLen) - 0.55;
      // the column from the tip to the ceiling, on its axis and at the four corners of its footprint
      for (let y = tipY; y <= p.y; y += 1.5) {
        for (const [dx, dz] of [[0, 0], [p.half, 0], [-p.half, 0], [0, p.half], [0, -p.half]] as const) {
          expect(strict.intrusion(p.x + dx, y, p.z + dz), `pendant at ${p.x.toFixed(0)},${p.z.toFixed(0)} y ${y.toFixed(1)}`).toBeNull();
        }
      }
      // over the water of its own channel the tip keeps TIP_CLEAR_M
      const q = createTrackSample();
      let best = Infinity;
      let at = 0;
      for (let s = 0; s <= ultra.room.length; s += 2) {
        spline.sampleAt(ultra.room.branch, s, 0, q);
        const d = Math.hypot(q.cx - p.x, q.cz - p.z);
        if (d < best) { best = d; at = s; }
      }
      spline.sampleAt(ultra.room.branch, at, 0, q);
      const u = (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz;
      const water = q.cy + u * q.bankTan;
      if (Math.abs(u) <= q.halfWidth + 1.5) {
        overChannel++;
        expect(tipY - water, `hangs over the channel at s ${at.toFixed(0)}`).toBeGreaterThanOrEqual(TIP_CLEAR_M - 0.01);
      } else {
        expect(tipY - water).toBeGreaterThanOrEqual(6.9);
      }
      expect(p.minLen).toBeGreaterThan(0);
      expect(p.rangeLen).toBeGreaterThan(0);
    }
    expect(overChannel, 'some hang over the water').toBeGreaterThan(5);
    expect(plan.pendants.some((p) => p.kind === 'ring')).toBe(true);
    expect(plan.pendants.some((p) => p.kind === 'hall')).toBe(true);
  });

  it('the crown of each mirror stands on its lintel, 26 m or more over the water, at full height too', () => {
    const { plan } = ultra;
    expect(plan.crowns.length).toBeGreaterThanOrEqual(12);
    for (const p of plan.crowns) {
      expect(p.dir).toBe(1);
      for (let y = p.y; y <= p.y + p.minLen + p.rangeLen + 0.6; y += 1) {
        expect(strict.intrusion(p.x, y, p.z), `crown bar at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBeNull();
      }
    }
    for (const f of plan.frames) {
      const mine = plan.crowns.filter((p) => Math.hypot(p.x - ultra.parts.ctx.frame(f.branch, f.s, 0, 0).x, p.z - ultra.parts.ctx.frame(f.branch, f.s, 0, 0).z) < 40);
      expect(mine.length, `${f.id} has a crown`).toBeGreaterThanOrEqual(6);
    }
  });

  it('every shell has its ceiling 24 m or more over the water (the kit measures it)', () => {
    const { parts, shared, room, plan } = ultra;
    const specs = mirrorShellSpecs(plan);
    for (const [name, spec] of Object.entries(specs)) {
      const g = shellGeometry(parts.ctx, shared, room, spec);
      expect(g.stations, name).toBeGreaterThan(40);
      expect(g.geometry, name).not.toBeNull();
      // Infinity (an open top over the channel) is fine; anything finite must keep the rule with a metre to spare
      expect(g.minCeilingM, name).toBeGreaterThanOrEqual(CLEAR_H + 1 - 1e-6);
    }
    // the carousel's roofed half is the high one
    const left = shellGeometry(parts.ctx, shared, room, specs.left);
    const right = shellGeometry(parts.ctx, shared, room, specs.right);
    expect(Math.min(left.minCeilingM, right.minCeilingM)).toBeGreaterThan(CLEAR_H);
  });

  it('the hub and its canopy stand in the court, clear of the coil and of every channel', () => {
    const { plan, shared } = ultra;
    const hub = plan.hub!;
    const ring = plan.ring!;
    expect(hub).not.toBeNull();
    expect(hub.canopyR).toBeLessThan(ring.radius - ring.hw - 3);
    expect(hub.canopyR).toBeGreaterThan(hub.drumR + 8);
    expect(hub.yTop).toBeGreaterThan(ring.yMax + 30);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      for (const r of [hub.drumR, hub.canopyR]) {
        expect(shared.clear.columnBlocked(hub.cx + Math.cos(a) * r, hub.cz + Math.sin(a) * r, hub.yFoot, hub.yTop + 20, 1)).toBe(false);
      }
    }
  });

  it('panels: one pair every 64 m in the halls (the registered spacing), the tall outer wall only in the coil, none against the lip', () => {
    const { plan } = ultra;
    const period = SYN_PATTERNS.mirrorPanels.periodM;
    expect(plan.panels.length).toBeGreaterThanOrEqual(8);
    const ring = plan.ring!;
    for (const side of [-1, 1] as const) {
      const own = plan.panels.filter((p) => p.side === side).map((p) => p.s).sort((a, b) => a - b);
      for (let i = 1; i < own.length; i++) expect(own[i]! - own[i - 1]!).toBeGreaterThanOrEqual(period - 1e-6);
    }
    expect(PANEL_W_M).toBeLessThan(period / 2);
    for (const p of plan.panels) {
      if (ringWeight(ring, p.s) > 0.5) expect(p.side).toBe(outerSide(ring));
      expect(ringWeight(ring, p.s) < 0.15 || ringWeight(ring, p.s) > 0.85).toBe(true);
    }
    expect(plan.panels.some((p) => p.side === -outerSide(ring))).toBe(true);
    expect(plan.panels.filter((p) => ringWeight(ring, p.s) > 0.5).length).toBeGreaterThanOrEqual(3);
  });

  it('every pattern it repeats is registered and flicker-free; the bars and the crowns are geometry, not light', () => {
    for (const spec of MIRROR_PATTERNS) {
      expect(patternIsSafe(spec), spec.name).toBe(true);
      expect(spec.scrollMps, `${spec.name}: still`).toBe(0);
    }
    // the only bold repeating thing, the panels, keeps its 64 m
    expect(SYN_PATTERNS.mirrorPanels.periodM).toBeGreaterThanOrEqual(64);
    // the bars are an opaque instanced mesh whose height is the shader's (band level and late swell: geometry, never light)
    const bars = ultra.meshes.find((m) => m.name === 'syn:room:mirror:bars') as THREE.InstancedMesh;
    expect(bars.isInstancedMesh).toBe(true);
    expect(bars.count).toBe(ultra.plan.pendants.length + ultra.plan.crowns.length);
    expect((bars.material as THREE.MeshBasicNodeMaterial).positionNode).toBeTruthy();
  });
});

// ───────────────────────────── the late reflection ─────────────────────────────

describe('the late reflection', () => {
  it('is half a beat: 0.2 s at the song\'s 150 BPM, the same constant the mirror curtains use', () => {
    expect(MIRROR_LATE_BEATS).toBe(0.5);
    expect(MIRROR_DELAY_S).toBeCloseTo(0.2, 9);
    expect(MIRROR_DELAY_S).toBeCloseTo(BEAT_S / 2, 9);
  });

  it('the delay line returns what it was given 0.2 s ago, to within a 60 Hz step, and zeros before it is full', () => {
    const line = new LateBandLine();
    expect(line.delaySteps).toBe(12);
    const out = new Array<number>(TRIP_BAND_COUNT).fill(-1);
    line.read(out);
    expect(out.every((v) => v === 0)).toBe(true);
    const live = new Array<number>(TRIP_BAND_COUNT).fill(0);
    const dt = 1 / 120;
    const seen: Array<[number, number, number]> = [];
    let t = 0;
    for (let i = 0; i < 240; i++) {
      // a ramp on band 3 (rising 0.5 a second) and one impulse on band 9 at t = 0.5 s
      live[3] = (t * 0.5) % 1;
      live[9] = Math.abs(t - 0.5) < dt / 2 ? 1 : 0;
      line.push(dt, live);
      line.read(out);
      seen.push([t, out[3]!, out[9]!]);
      t += dt;
    }
    // the ramp, 0.2 s late: at t the output is the ramp at t - 0.2 (within one 60 Hz step of slope)
    for (const [time, ramp] of seen.slice(60)) expect(Math.abs(ramp - Math.max(0, (time - 0.2) * 0.5)), `t ${time.toFixed(3)}`).toBeLessThan(0.5 / 60 + 0.01);
    // the impulse comes out at 0.7 s, not before
    const first = seen.find(([, , pulse]) => pulse > 0.5)!;
    expect(first[0]).toBeGreaterThan(0.7 - 1 / 60 - 1e-6);
    expect(first[0]).toBeLessThan(0.7 + 1 / 30);
    expect(seen.filter(([time, , pulse]) => time < 0.68 && pulse > 0)).toHaveLength(0);
    // a long stall (a hitch) does not break it, NaN and Infinity read as silence
    line.push(5, live);
    line.push(1 / 60, [Number.NaN, Number.POSITIVE_INFINITY]);
    line.read(out);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('in the world: the bars\' levels stay quiet while the live spectrum jumps, then follow it 0.2 s later', () => {
    const b = build('ultra');
    const bars = b.meshes.find((m) => m.name === 'syn:room:mirror:bars')!;
    const lateLevels = bars.userData.lateLevels as number[];
    expect(lateLevels).toHaveLength(TRIP_BAND_COUNT);
    const dynamics = b.parts.dynamics;
    const trip = b.shared.trip;
    const bands = trip.uBands.array as number[];
    const dt = 1 / 120;
    const step = (time: number): void => { for (const d of dynamics) d.update(dt, time, new THREE.PerspectiveCamera(), null); };
    // what the nave's own monoliths do: the same slew straight from the live bands
    const live = new Array<number>(TRIP_BAND_COUNT).fill(0);
    const early: number[] = [];
    const late: number[] = [];
    let time = 10;
    for (let i = 0; i < 120; i++, time += dt) {
      bands[5] = i >= 12 && i < 24 ? 1 : 0; // 0.1 s of a loud band 5, from t = 0.1 s
      slewLevels(live, bands, dt, false);
      step(time);
      early.push(live[5]!);
      late.push(lateLevels[5]!);
    }
    const at = (list: number[], t: number): number => list[Math.round(t / dt)]!;
    // the live level has risen 0.1 s in, the reflection has not moved until 0.3 s
    expect(at(early, 0.16)).toBeGreaterThan(0.3);
    expect(at(late, 0.16)).toBeLessThan(0.02);
    expect(at(late, 0.29)).toBeLessThan(0.02);
    expect(Math.max(...late.slice(Math.round(0.3 / dt), Math.round(0.45 / dt)))).toBeGreaterThan(0.3);
    // and it is the same shape: the first rise of each is the slew's, shifted by 0.2 s (within two frames of a 60 Hz step)
    const rise = (list: number[]): number => list.findIndex((v) => v > 0.05) * dt;
    expect(rise(late) - rise(early)).toBeGreaterThan(0.2 - 2 / 60);
    expect(rise(late) - rise(early)).toBeLessThan(0.2 + 2 / 60);
    // other bands stay at zero
    expect(lateLevels.filter((v, i) => i !== 5 && v !== 0)).toHaveLength(0);
    b.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the beat swell of the crowns is half a beat behind the one of the nave, and silent under Reduce Flashing', () => {
    const b = build('ultra');
    const bars = b.meshes.find((m) => m.name === 'syn:room:mirror:bars')!;
    const swell = bars.userData.lateSwell as { value: number };
    const trip = b.shared.trip;
    const tick = (time: number): void => { for (const d of b.parts.dynamics) d.update(1 / 120, time, new THREE.PerspectiveCamera(), null); };
    // song beat 1.0: the real swell is at its top, the reflection's is half a beat back, at the bottom of the curve
    const tBeat = 1 * BEAT_S + 0.8; // songBeatAt(0.8 + k * 0.4) = k
    expect(songBeatAt(tBeat)).toBeCloseTo(1, 9);
    trip.uIntensity.value = 1;
    trip.uReduce.value = 0;
    tick(tBeat);
    expect(swell.value).toBeCloseTo(beatSwellCurve(0.5), 9);
    expect(swell.value).toBeCloseTo(0, 9);
    expect(lateSwellAt(trip, tBeat, 0)).toBeCloseTo(1, 9);
    expect(lateSwellAt(trip, tBeat, MIRROR_LATE_BEATS)).toBeCloseTo(swell.value, 9);
    // half a beat on, the reflection peaks
    tick(tBeat + BEAT_S / 2);
    expect(swell.value).toBeCloseTo(1, 9);
    // Reduce Flashing: no swell at all
    trip.uReduce.value = 1;
    tick(tBeat + BEAT_S / 2);
    expect(swell.value).toBe(0);
    trip.uReduce.value = 0;
    b.parts.dynamics.forEach((d) => d.dispose());
  });

});

// ───────────────────────────── wiring, qualities, the exit and the posts

describe('the room in the course', () => {
  it('the registry builds it by name (interiors/index.ts), so the nine rooms and this one are the same code', async () => {
    const registry = await import('../src/tracks/scenery/synesthesia/interiors');
    expect(registry.interiorBuilders.mirror).toBe(buildMirrorInterior);
    expect(registry.INTERIOR_CULL_M.mirror).toBeGreaterThan(0);
  });

  it('builds at every quality, the smaller ones with fewer hanging monoliths and never fewer mirrors', () => {
    const counts: number[] = [];
    for (const q of ['extreme', 'ultra', 'high', 'medium', 'low'] as const) {
      const b = build(q);
      counts.push(b.plan.pendants.length);
      expect(b.plan.frames, q).toHaveLength(2);
      expect(b.plan.crowns.length, q).toBeGreaterThanOrEqual(12);
      expect(b.meshes.map((m) => m.name).sort(), q).toEqual(ultra.meshes.map((m) => m.name).sort());
      expect([...intrusions(b.meshes, strict).values()], q).toEqual([]);
      b.parts.dynamics.forEach((d) => d.dispose());
    }
    // extreme builds what ultra builds; then fewer and fewer
    expect(counts[0]).toBe(counts[1]);
    expect(counts[1]!).toBeGreaterThan(counts[2]!);
    expect(counts[2]!).toBeGreaterThan(counts[3]!);
    expect(counts[3]!).toBeGreaterThan(counts[4]!);
  });

  it('lit rims run from the second mirror\'s vestibule to the end of the route, where it joins the tomb corridor', () => {
    const tail = ultra.meshes.find((m) => m.name === 'syn:room:mirror:tail:rims')!;
    const box = new THREE.Box3().setFromObject(tail);
    const end = spline.sampleAt(ultra.room.branch, ultra.room.length, 0, createTrackSample());
    const start = spline.sampleAt(ultra.room.branch, ultra.plan.tailS0, 0, createTrackSample());
    box.expandByScalar(14); // a rim stands 1.2 m beyond the water's edge and the water is up to 11 m half wide
    expect(box.containsPoint(new THREE.Vector3(end.cx, end.cy, end.cz))).toBe(true);
    expect(box.containsPoint(new THREE.Vector3(start.cx, start.cy, start.cz))).toBe(true);
  });

  it('a mirror whose ground is clear gets stone posts down to the ground, each with a light line, standing outside the channel', () => {
    const { parts, shared, plan } = ultra;
    const without = buildFrameGeometry(parts.ctx, shared, plan);
    const posted: MirrorPlan = { ...plan, frames: plan.frames.map((f) => ({ ...f, posts: [true, true] as [boolean, boolean] })) };
    const withPosts = buildFrameGeometry(parts.ctx, shared, posted);
    // two posts, each a stone box and a neon box of twelve triangles, on each of the two frames
    expect(withPosts.triangles - without.triangles).toBe(2 * 2 * 24);
    const pos = withPosts.geometry!.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    // a post stands from 4 m under the water to the top of the lintel
    const f = plan.frames[1]!;
    const q = spline.sampleAt(f.branch, f.s, f.u1 + 1.4, createTrackSample());
    let lowest = Infinity;
    let highest = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - (q.cx + q.rx * (f.u1 + 1.4));
      const dz = pos.getZ(i) - (q.cz + q.rz * (f.u1 + 1.4));
      if (Math.hypot(dx, dz) > 1.5) continue;
      lowest = Math.min(lowest, pos.getY(i) - q.y);
      highest = Math.max(highest, pos.getY(i) - q.y);
    }
    expect(lowest).toBeCloseTo(-4, 1);
    expect(highest).toBeGreaterThan(f.lintelY + 1);
    without.geometry?.dispose();
    withPosts.geometry?.dispose();
  });
});

// ───────────────────────────── the deck under the stack (off as shipped, held to the wider window) ─────────────────────────────

describe('the deck under the upper leg of the coil', () => {
  it('is a thin slab under the water of the upper leg, held to the wider window of the course rule', () => {
    const { parts, shared, plan } = ultra;
    expect(plan.decks).toHaveLength(1);
    const range = plan.decks[0]!;
    const deck = buildDeckGeometry(parts.ctx, plan);
    expect(deck.triangles).toBeGreaterThan(100);
    const pos = deck.geometry!.getAttribute('position');
    const q = createTrackSample();
    const stretch: Array<{ x: number; z: number; s: number }> = [];
    for (let s = range.s0; s <= range.s1; s += 0.5) { spline.sampleAt(plan.room.branch, s, 0, q); stretch.push({ x: q.cx, z: q.cz, s }); }
    for (let i = 0; i < pos.count; i++) {
      let best = Infinity;
      let at = 0;
      for (const st of stretch) { const d = (st.x - pos.getX(i)) ** 2 + (st.z - pos.getZ(i)) ** 2; if (d < best) { best = d; at = st.s; } }
      spline.sampleAt(plan.room.branch, at, 0, q);
      const u = (pos.getX(i) - q.cx) * q.rx + (pos.getZ(i) - q.cz) * q.rz;
      const below = q.cy + u * q.bankTan - pos.getY(i);
      // 1.2 m under the water at the top edge (its own volume starts there) to 3.5 m: the course rule excuses 5 m
      expect(below, 'under its own water').toBeGreaterThanOrEqual(1.2);
      expect(below, 'a thin slab').toBeLessThanOrEqual(3.6);
      expect(Math.abs(u), 'no wider than the water and the 2 m the rule allows').toBeLessThanOrEqual(q.halfWidth + 2);
    }
    // the soffit faces down, and with the switch on the frame mesh gains exactly these triangles
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    let down = 0;
    for (let t = 0; t < pos.count / 3; t++) {
      a.fromBufferAttribute(pos, t * 3); b.fromBufferAttribute(pos, t * 3 + 1); c.fromBufferAttribute(pos, t * 3 + 2);
      n.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
      if (n.y < -0.9) down++;
    }
    expect(down).toBeGreaterThan(deck.triangles / 3);
    const off = buildFrameGeometry(parts.ctx, shared, plan);
    MIRROR_DECK.on = true;
    let on: ReturnType<typeof buildFrameGeometry>;
    try { on = buildFrameGeometry(parts.ctx, shared, plan); } finally { MIRROR_DECK.on = false; }
    expect(on.triangles).toBe(off.triangles + deck.triangles);
    // with the course rule's window as it is, a few points on the outside of the bend have none; with the wider one the slab passes
    const bad: string[] = [];
    forSurfacePoints(deck.geometry!, (x, y, z) => {
      const above = wide.intrusion(x, y, z);
      if (above !== null && bad.length < 3) bad.push(`${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
    });
    expect(bad).toEqual([]);
    expect(MIRROR_DECK.on).toBe(false);
    deck.geometry!.dispose();
    off.geometry?.dispose();
    on.geometry?.dispose();
  }, T);
});

// ───────────────────────────── shaders ─────────────────────────────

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
  beforeAll(() => { (THREE as Any).PMREMNode.prototype.updateBefore = function () {}; });
  afterAll(() => { (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem; });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: the frame paint and the bars build without a shader error', (_name, webgl) => {
    const renderer = stubRenderer(webgl);
    const names: string[] = [];
    for (const mesh of ultra.meshes) {
      const material = mesh.material as THREE.Material;
      if (!material.name.startsWith('syn:room:mirror:')) continue;
      names.push(material.name);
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
        if (!webgl) expect((vertex.match(/var<uniform>/g) ?? []).length, `${material.name} vertex uniform buffers`).toBeLessThanOrEqual(12);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(problems, material.name).toEqual([]);
      expect(vertex.length, material.name).toBeGreaterThan(200);
    }
    expect(names.sort()).toEqual(['syn:room:mirror:bars', 'syn:room:mirror:frame']);
  }, T);
});
