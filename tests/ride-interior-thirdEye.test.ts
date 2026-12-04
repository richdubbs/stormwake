/**
 * Secret C, The Third Eye (part 15): the room built by interiors/thirdEye.ts. Headless, on the real assembled layout, spline,
 * scenery kit and shader builders, so it checks geometry, numbers and that every material builds to WGSL and GLSL. It cannot see a
 * screen: how the bell, the eye and the park read on a picture is the release gate's screenshot sheet (AC-20), not this file.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { patternIsSafe } from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { RIDE_ROUTE_BRANCH, RIDE_ROUTE_ITEMS } from '../src/tracks/layouts/ride/routes';
import { gateOpenAt } from '../src/tracks/scenery/dynamic/neon/gates';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildSynInteriors, interiorBuilders, roomOf, roomsOf } from '../src/tracks/scenery/synesthesia/interiors';
import { ROOM_PROFILE, roomSection, sigilLitCount } from '../src/tracks/scenery/synesthesia/interiors/kit';
import {
  EYE, EYE_KIND, EYE_NOTE_M, EYE_PILLAR_M, bellShare, buildThirdEyeInterior, carveWindows, domeHeight, eyeProfile, inWindow, noteCount,
  notePointAt, planNotes, planThirdEye, pupilShare, springShare,
} from '../src/tracks/scenery/synesthesia/interiors/thirdEye';
import { CLEAR_H, SYN_PATTERNS, synShared, type V3 } from '../src/tracks/scenery/synesthesia/synKit';
import { TrackSpline } from '../src/tracks/TrackSpline';

const T_MS = 240_000;
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const EYE_BRANCH = RIDE_ROUTE_BRANCH.eye;
const NO_CAMERA = undefined as unknown as THREE.Camera;

// ───────────────────────────── harness ─────────────────────────────

function build(quality: QualityPreset, course = layout) {
  const parts = createBuildContext({ layout: course, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const ctx = parts.ctx;
  const shared = synShared(ctx);
  const room = roomOf(ctx, 'eye')!;
  const lights: Array<{ x: number; y: number; z: number; color: string | number; pulse?: (t: number) => number }> = [];
  const add = ctx.lights.add.bind(ctx.lights);
  vi.spyOn(ctx.lights, 'add').mockImplementation((source) => {
    lights.push(source);
    return add(source);
  });
  const before = new Set<THREE.Object3D>(ctx.root.children);
  buildThirdEyeInterior(ctx, shared, room);
  const added = ctx.root.children.filter((c) => !before.has(c)) as THREE.Mesh[];
  return { parts, ctx, shared, room, plan: planThirdEye(course, spline, room), added, lights };
}

type Built = ReturnType<typeof build>;
const named = (b: Built, suffix: string): THREE.Mesh | undefined => b.added.find((m) => m.name === `syn:room:eye:${suffix}`);
const update = (b: Built, dt: number, time: number, world: WorldState | null): void => {
  for (const d of b.parts.dynamics) d.update(dt, time, NO_CAMERA, world);
};
const worldWith = (openness: Record<number, number>): WorldState => {
  const world = { gateOpen: new Float32Array(layout.gates.length) } as unknown as WorldState;
  for (const [i, v] of Object.entries(openness)) world.gateOpen[Number(i)] = v;
  return world;
};

/** Every surface of a static mesh as points: the vertices plus a lattice over large triangles. */
function forSurfacePoints(geometry: THREE.BufferGeometry, visit: (x: number, y: number, z: number) => void): void {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(pos, index ? index.getX(i) : i);
    b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2);
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const n = Math.min(24, Math.max(1, Math.ceil(longest / 2.5)));
    for (let p = 0; p <= n; p++) {
      for (let q = 0; q <= n - p; q++) {
        const u = p / n, v = q / n, w = 1 - u - v;
        visit(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
      }
    }
  }
}

/**
 * An independent clearance check (it shares no code with the scenery's Clearance): the water of every channel, cut every 2 m,
 * and how high a point is over the water of any channel that covers it. The thin deck of the channel above, where the lap crosses
 * itself, is excused as the scenery test excuses it.
 */
interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
  branch: number; s: number; closed: boolean; length: number;
}

class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const q = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let d = 0; d <= length; d += 2) {
        spline.sampleAt(b, d, 0, q);
        const h = Math.hypot(q.tx, q.tz) || 1;
        const cut: Cut = {
          x: q.cx, z: q.cz, tx: q.tx / h, tz: q.tz / h, ty: q.ty / h, rx: q.rx, rz: q.rz, y: q.cy, hw: q.halfWidth,
          bank: q.bankTan, branch: b, s: d, closed: spline.branchInfo(b).closed, length,
        };
        const reach = q.halfWidth + 2;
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

  /** How far over the water (m) the point is inside a clear volume, or null when it is in none. */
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

const channels = new Channels();
const eyeRoom = roomsOf(layout, spline).find((r) => r.key === 'eye')!;

// ───────────────────────────── the plan ─────────────────────────────

describe('the plan is read from the layout', () => {
  const room = eyeRoom;
  const plan = planThirdEye(layout, spline, room);

  it('finds its iris gate and its gold pod by branch, not by a number of its own', () => {
    expect(room.branch).toBe(EYE_BRANCH);
    expect(plan.gateIndex).toBe(layout.gates.findIndex((g) => g.id === 'third-eye-iris'));
    expect(plan.gateS).toBe(layout.gates[plan.gateIndex]!.s);
    expect(plan.gateWidth).toBe(18);
    const gold = RIDE_ROUTE_ITEMS.pickups.filter((p) => p.branch === EYE_BRANCH && p.kind === 'gold');
    expect(gold).toHaveLength(1);
    expect(plan.pupilS).toBe(gold[0]!.s);
    expect(layout.pickups.filter((p) => p.branch === EYE_BRANCH && p.kind === 'gold').map((p) => p.s)).toEqual([gold[0]!.s]);
    expect(plan.petal).toBe(2);
    expect(plan.hw).toBeCloseTo(10, 1);
  });

  it('puts the pupil between two pillars, 64 m apart, with the bell from the iris to the tail', () => {
    expect(plan.ribs.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < plan.ribs.length; i++) expect(plan.ribs[i]! - plan.ribs[i - 1]!).toBeCloseTo(EYE_PILLAR_M, 6);
    const below = plan.ribs.filter((r) => r < plan.pupilS).pop()!;
    const above = plan.ribs.find((r) => r > plan.pupilS)!;
    expect((below + above) / 2).toBeCloseTo(plan.pupilS, 6);
    // the bell starts at the iris (the first pillar line not more than 4 m before it), so that the iris stands in its mouth
    expect(plan.s0).toBeGreaterThanOrEqual(plan.gateS - EYE.mouthLead - 1e-6);
    expect(plan.s0).toBeLessThan(plan.gateS - EYE.mouthLead + EYE_PILLAR_M);
    expect(plan.s1).toBeGreaterThan(plan.pupilS + 60);
    expect(plan.s1).toBeLessThanOrEqual(room.length - 80);
  });

  it('opens windows between pillars, after the eyelid, and never across a pillar or the iris', () => {
    expect(plan.windows.length).toBeGreaterThanOrEqual(3);
    for (const [a, b] of plan.windows) {
      expect(a).toBeGreaterThan(plan.gateS + EYE.windowFrom);
      expect(b - a).toBeGreaterThan(EYE_PILLAR_M * 0.7);
      expect(plan.ribs.some((rib) => rib > a && rib < b)).toBe(false);
    }
    expect(inWindow(plan, plan.gateS)).toBe(false);
    expect(inWindow(plan, plan.pupilS)).toBe(true);
    for (const rib of plan.ribs) expect(inWindow(plan, rib)).toBe(false);
  });

  it('copes with a layout that has no iris and no gold pod', () => {
    const bare = planThirdEye({ gates: [], pickups: [], branches: layout.branches }, spline, { branch: EYE_BRANCH, length: room.length });
    expect(bare.gateIndex).toBe(-1);
    expect(bare.pupilS).toBeCloseTo(room.length / 2, 6);
    expect(bare.windows.length).toBeGreaterThan(0);
  });
});

describe('carving the windows', () => {
  /** A strip of quads along s with a foot, two wall rows and an arch row: aShell = [arc, s, height share, hue]. */
  function strip(): THREE.BufferGeometry {
    const rows = [0, 0.05, 0.3, 0.6, 0.8, 1];
    const stations = [0, 10, 20, 30, 40];
    const pos: number[] = [];
    const shell: number[] = [];
    for (const s of stations) for (const h of rows) { pos.push(s, h * 50, 0); shell.push(0, s, h, 0); }
    const index: number[] = [];
    for (let r = 0; r + 1 < stations.length; r++) {
      for (let c = 0; c + 1 < rows.length; c++) {
        const a = r * rows.length + c;
        index.push(a, a + 1, a + rows.length, a + 1, a + 1 + rows.length, a + rows.length);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aShell', new THREE.Float32BufferAttribute(shell, 4));
    g.setIndex(index);
    return g;
  }

  it('drops the wall triangles whose centre is in a window, keeps the foot and the dome, and says how many', () => {
    const g = strip();
    const before = g.getIndex()!.count / 3;
    // a window over s 12..28; the wall turns into the dome at a height share of 0.6
    const dropped = carveWindows(g, { windows: [[12, 28]] }, () => 0.6);
    expect(before).toBe(40);
    // centres at s 15 and 25: the rows 0.05-0.3, 0.3-0.6 and the 0.6 line are walls (rows 1 and 2 of 5: two quads each, four triangles
    // of each quad pair): 2 strips x (rows 1 and 2) x 2 triangles
    expect(dropped).toBe(8);
    expect(g.getIndex()!.count / 3).toBe(before - 8);
    // what is left has no wall triangle in the window and keeps every foot and dome triangle there
    const idx = g.getIndex()!;
    const shell = g.getAttribute('aShell');
    let foot = 0;
    let dome = 0;
    for (let i = 0; i < idx.count; i += 3) {
      const ids = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
      const s = ids.reduce((a, v) => a + shell.getY(v), 0) / 3;
      const top = Math.max(...ids.map((v) => shell.getZ(v)));
      if (s < 12 || s > 28) continue;
      expect(top <= EYE.footShare || top > 0.6 + 1e-3).toBe(true);
      if (top <= EYE.footShare) foot++;
      else dome++;
    }
    expect(foot).toBe(4);
    expect(dome).toBe(8);
  });

  it('does nothing without windows or without a shell attribute', () => {
    const g = strip();
    expect(carveWindows(g, { windows: [] }, () => 0.6)).toBe(0);
    expect(g.getIndex()!.count / 3).toBe(40);
    const bare = new THREE.BufferGeometry();
    expect(carveWindows(bare, { windows: [[0, 100]] }, () => 0.6)).toBe(0);
  });

  it('finds the spring line of the real section: where its wall vertex stands, as a share of the height', () => {
    const plan = planThirdEye(layout, spline, eyeRoom);
    for (const s of [plan.pupilS, plan.pupilS - 60, plan.pupilS + 50]) {
      const q = createTrackSample();
      spline.sampleAt(EYE_BRANCH, s, 0, q);
      const crown = Math.max(eyeProfile(plan, s).crownH, q.halfWidth * Math.abs(q.bankTan) + 27);
      // the foot is 2.6 m under the edge water; the spring is at 0.58 of the crown (the bank here is nil)
      const expected = (EYE.spring * crown + 2.6) / (crown + 2.6);
      expect(springShare(spline, plan, s)).toBeCloseTo(expected, 2);
    }
  });
});

describe('the bell profile', () => {
  const plan = planThirdEye(layout, spline, eyeRoom);

  it('is an eyelid at the iris, a dome over the pupil falling away to the tail, and never under the 24 m rule', () => {
    const at = (s: number) => eyeProfile(plan, s);
    expect(at(plan.gateS).crownH).toBeCloseTo(EYE.mouth.crownH, 6);
    expect(at(plan.pupilS).crownH).toBeCloseTo(EYE.peak.crownH, 6);
    expect(at(plan.pupilS).wallGap).toBeCloseTo(EYE.peak.wallGap, 6);
    // a hump about the pupil: the same height the same distance either side of it, lower at the tail than at the crown
    expect(at(plan.pupilS - 50).crownH).toBeCloseTo(at(plan.pupilS + 50).crownH, 6);
    expect(at(plan.s1).crownH).toBeLessThan(EYE.peak.crownH);
    expect(at(plan.s1).crownH).toBeGreaterThan(EYE.mouth.crownH);
    expect(bellShare(plan, plan.gateS - 40)).toBe(0);
    // the hall is twice as high and wider than the eyelid
    expect(at(plan.pupilS).crownH).toBeGreaterThan(at(plan.gateS).crownH * 2);
    expect(at(plan.pupilS).wallGap).toBeGreaterThan(at(plan.gateS).wallGap * 1.5);
    let worst = Infinity;
    let step = 0;
    let last = at(plan.s0).crownH;
    const q = createTrackSample();
    for (let s = plan.s0; s <= plan.s1; s += 2) {
      const profile = { ...ROOM_PROFILE, ...at(s) };
      spline.sampleAt(EYE_BRANCH, s, 0, q);
      worst = Math.min(worst, roomSection(q.halfWidth, q.bankTan, profile, 12).minCeilingM);
      step = Math.max(step, Math.abs(profile.crownH - last) / 2);
      last = profile.crownH;
    }
    // 24 m over the local water at every station, and no wall of a change: under 0.6 m of crown per metre of route
    expect(worst).toBeGreaterThanOrEqual(CLEAR_H - 1e-6);
    expect(step).toBeLessThan(0.6);
  });

  it('domeHeight is the shell\'s own arch, vertex for vertex', () => {
    const q = createTrackSample();
    for (const s of [plan.gateS, plan.gateS + 30, plan.pupilS, plan.pupilS + 70, plan.s1]) {
      spline.sampleAt(EYE_BRANCH, s, 0, q);
      const profile = { ...ROOM_PROFILE, ...eyeProfile(plan, s) };
      const section = roomSection(q.halfWidth, q.bankTan, profile, 16);
      // the arch starts after the five wall vertices of each half
      for (const v of [...section.left.slice(5), ...section.right.slice(0, section.right.length - 5)]) {
        expect(domeHeight(profile, q.halfWidth, q.bankTan, v.u), `s ${s} u ${v.u.toFixed(2)}`).toBeCloseTo(v.h, 6);
      }
    }
  });

  it('pupilShare runs from the closed to the open radius and no further', () => {
    expect(pupilShare(0)).toBe(EYE.pupilClosed);
    expect(pupilShare(1)).toBe(EYE.pupilOpen);
    expect(pupilShare(-3)).toBe(EYE.pupilClosed);
    expect(pupilShare(9)).toBe(EYE.pupilOpen);
    expect(pupilShare(0.5)).toBeCloseTo((EYE.pupilClosed + EYE.pupilOpen) / 2, 9);
  });
});

// ───────────────────────────── what it builds ─────────────────────────────

describe.each(['ultra', 'high', 'medium', 'low'] as QualityPreset[])('the room at %s', (quality) => {
  const built = build(quality);
  const { plan } = built;

  it('adds the bell, its rims and ribs, the oculus, the glow and the notes, all as plain named meshes', () => {
    for (const suffix of ['bell', 'bell:rims', 'bell:ribs', 'oculus', 'glow', 'notes']) {
      expect(named(built, suffix), suffix).toBeDefined();
    }
    for (const mesh of built.added) {
      expect(mesh.isMesh).toBe(true);
      expect(mesh.name.startsWith('syn:room:eye:')).toBe(true);
      // no sprite, no point cloud, no screen-space trick: ordinary meshes in the world with depth testing on
      const material = mesh.material as THREE.Material;
      expect(material.depthTest).toBe(true);
      expect((material as THREE.MeshBasicNodeMaterial).map ?? null).toBeNull();
      expect(mesh.geometry.boundingSphere!.radius).toBeLessThan(260);
    }
    expect(built.added.length).toBeLessThanOrEqual(8);
  });

  it('keeps the triangle budget of one room', () => {
    let triangles = 0;
    for (const mesh of built.added) {
      const index = mesh.geometry.getIndex();
      const n = (index ? index.count : mesh.geometry.getAttribute('position').count) / 3;
      triangles += n * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
    }
    // measured 6.8k / 5.1k / 3.5k / 2.9k at ultra / high / medium / low: a little room, not a regression's worth
    const limit: Record<string, number> = { ultra: 12_000, high: 9_000, medium: 6_500, low: 4_500 };
    expect(triangles).toBeGreaterThan(2000);
    expect(triangles).toBeLessThan(limit[quality]!);
  });

  it('leaves the walls between pillars out and keeps them at the pillars, the foot everywhere and the whole dome', () => {
    const geometry = named(built, 'bell')!.geometry;
    const index = geometry.getIndex()!;
    const attr = geometry.getAttribute('aShell');
    const spring = (s: number): number => springShare(spline, plan, s);
    let wallInWindow = 0;
    let wallAtPillars = 0;
    let domeInWindow = 0;
    let footInWindow = 0;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const s = ids.reduce((sum, v) => sum + attr.getY(v), 0) / 3;
      const top = Math.max(...ids.map((v) => attr.getZ(v)));
      const isWall = top > EYE.footShare && top <= spring(s) + 1e-3;
      if (inWindow(plan, s)) {
        if (isWall) wallInWindow++;
        else if (top > EYE.footShare) domeInWindow++;
        else footInWindow++;
      } else if (isWall && plan.ribs.some((r) => Math.abs(r - s) < EYE.pillarHalf + 9)) wallAtPillars++;
    }
    expect(wallInWindow).toBe(0);
    expect(wallAtPillars).toBeGreaterThan(10);
    expect(domeInWindow).toBeGreaterThan(60);
    expect(footInWindow).toBeGreaterThan(10);
  });

  it('puts nothing solid-looking in any channel below 24 m: shell, oculus, arms, sigil and tentacles', () => {
    let checked = 0;
    const bad: string[] = [];
    for (const mesh of built.added) {
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue;
      forSurfacePoints(mesh.geometry, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above !== null && bad.length < 6) bad.push(`${mesh.name} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
    }
    expect(checked).toBeGreaterThan(8_000);
    expect(bad).toEqual([]);
  }, T_MS);

  it('keeps the great eye 24 m and more over the route\'s own water', () => {
    const q = createTrackSample();
    const pos = new THREE.Vector3();
    const p = named(built, 'oculus')!.geometry.getAttribute('position');
    let lowest = Infinity;
    for (let i = 0; i < p.count; i += 7) {
      pos.fromBufferAttribute(p, i);
      for (let s = plan.pupilS - 30; s <= plan.pupilS + 30; s += 2) {
        spline.sampleAt(EYE_BRANCH, s, 0, q);
        if (Math.hypot(q.cx - pos.x, q.cz - pos.z) < 2.5) lowest = Math.min(lowest, pos.y - q.cy);
      }
    }
    expect(lowest).toBeGreaterThan(CLEAR_H + 20);
  });
});

// ───────────────────────────── the eye ─────────────────────────────

describe('the great eye', () => {
  const built = build('high');
  const { plan } = built;
  const oculus = named(built, 'oculus')!;
  const open = oculus.userData.irisOpen as { value: number };

  it('is painted on the dome 0.6 m inside it, centred over the gold pod', () => {
    const pos = oculus.geometry.getAttribute('position');
    const aEye = oculus.geometry.getAttribute('aEye');
    const q = createTrackSample();
    const pod = RIDE_ROUTE_ITEMS.pickups.find((p) => p.branch === EYE_BRANCH && p.kind === 'gold')!;
    const podAt = new THREE.Vector3();
    spline.positionAt(EYE_BRANCH, pod.s, pod.u, 0, podAt);
    let worstDepth = 0;
    const centre = new THREE.Vector3();
    let edgeRadius = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const rho = Math.hypot(aEye.getX(i), aEye.getY(i));
      if (rho < 1e-6) centre.copy(v);
      if (rho > 0.999) edgeRadius = Math.max(edgeRadius, Math.hypot(v.x - podAt.x, v.z - podAt.z));
      // the dome over this point: the nearest route sample
      let bestS = plan.pupilS;
      let bestD = Infinity;
      for (let s = plan.pupilS - 20; s <= plan.pupilS + 20; s += 0.5) {
        spline.sampleAt(EYE_BRANCH, s, 0, q);
        const d = Math.hypot(q.cx - v.x, q.cz - v.z);
        if (d < bestD) { bestD = d; bestS = s; }
      }
      spline.sampleAt(EYE_BRANCH, bestS, 0, q);
      const u = (v.x - q.cx) * q.rx + (v.z - q.cz) * q.rz;
      const dome = q.cy + domeHeight(eyeProfile(plan, bestS), q.halfWidth, q.bankTan, u);
      worstDepth = Math.max(worstDepth, Math.abs(dome - v.y - EYE.oculusDrop));
    }
    expect(Math.hypot(centre.x - podAt.x, centre.z - podAt.z)).toBeLessThan(0.6);
    expect(centre.y - podAt.y).toBeGreaterThan(CLEAR_H + 20);
    expect(worstDepth).toBeLessThan(0.45);
    expect(edgeRadius).toBeLessThan(EYE.oculusRadius + 0.5);
    expect(edgeRadius).toBeGreaterThan(EYE.oculusRadius * 0.9);
    // and it fits inside the hall (the dome there is 21 m either side of the centre line)
    expect(EYE.oculusRadius).toBeLessThan(plan.hw + EYE.peak.wallGap);
  });

  it('dilates with the sim\'s own gate openness and keeps to its range', () => {
    expect(open).toBeDefined();
    for (const v of [0, 0.25, 1, 0.6, 0]) {
      update(built, 1 / 60, 3, worldWith({ [plan.gateIndex]: v }));
      expect(open.value).toBeCloseTo(v, 6);
    }
  });

  it("is wide open on a menu backdrop from the first frame and stays so: the course's iris never shuts", () => {
    const fresh = build('high');
    const pupil = named(fresh, 'oculus')!.userData.irisOpen as { value: number };
    expect(pupil.value).toBe(1);
    const period = layout.gates[plan.gateIndex]!.period;
    for (let t = 0; t < 2 * period; t += 1 / 120) {
      update(fresh, 1 / 120, t, null);
      expect(pupil.value).toBe(1);
    }
  });

  it("follows a beating iris's schedule on a menu backdrop: a ramp of 0.35 s, never a flash", () => {
    // the room still answers a gate that beats (the course's own is open for all of its period)
    const beating = { ...layout, gates: layout.gates.map((g) => ({ ...g, openFraction: 0.5 })) };
    const built = build('high', beating);
    const open = named(built, 'oculus')!.userData.irisOpen as { value: number };
    const def = beating.gates[plan.gateIndex]!;
    const dt = 1 / 120;
    const lead = 0.35 * 0.5;
    let previous = 0;
    let steepest = 0;
    let changes = 0;
    let direction = 0;
    let openFor = 0;
    let closedFor = 0;
    let sawOpen = false;
    let sawShut = false;
    for (let t = 0; t < 2 * def.period; t += dt) {
      update(built, dt, t, null);
      const level = open.value;
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
      steepest = Math.max(steepest, Math.abs(level - previous) / dt);
      const dir = Math.sign(level - previous);
      if (dir !== 0 && dir !== direction) { changes++; direction = dir; }
      previous = level;
      // it is wide open once the gate's window has been open half a second, and shut once it has been shut for as long
      if (gateOpenAt(def, plan.gateIndex, t + lead)) { openFor += dt; closedFor = 0; } else { closedFor += dt; openFor = 0; }
      if (openFor > 0.5) { expect(level, `t ${t.toFixed(2)}`).toBeGreaterThan(0.99); sawOpen = true; }
      if (closedFor > 0.5) { expect(level, `t ${t.toFixed(2)}`).toBeLessThan(0.01); sawShut = true; }
    }
    expect(sawOpen && sawShut).toBe(true);
    // the steepest slope of a smoothstep that takes 0.35 s is 1.5 / 0.35 per second
    expect(steepest).toBeLessThanOrEqual((1.5 / 0.35) * 1.05);
    // two periods: it opens twice and shuts twice, nowhere near the 2.5 Hz lamp limit
    expect(changes).toBeLessThanOrEqual(6);
    expect(changes / (2 * def.period)).toBeLessThan(2.5);
  });
});

// ───────────────────────────── the clues, the lights ─────────────────────────────

describe('the clues at the mouth', () => {
  const built = build('high');
  const { plan, room } = built;

  it('hangs a ten-petal sigil over the eyelid with three petals lit (petal 2 + 1, from the top, clockwise), in the upright plane across the route', () => {
    const glow = named(built, 'glow')!;
    const g = glow.geometry.getAttribute('aGlow');
    const pos = glow.geometry.getAttribute('position');
    const petals = new Map<number, THREE.Vector3[]>();
    for (let i = 0; i < g.count; i++) {
      if (g.getX(i) !== EYE_KIND.sigil) continue;
      const lit = g.getW(i);
      const list = petals.get(lit) ?? [];
      list.push(new THREE.Vector3().fromBufferAttribute(pos, i));
      petals.set(lit, list);
    }
    // petal 2 of the counter lotus: petals 0, 1 and 2 lit (12 vertices), 7 dim petals (28 vertices), and the ring (phase 0.5)
    expect(sigilLitCount(plan.petal)).toBe(3);
    expect(petals.get(1)).toHaveLength(4 * sigilLitCount(plan.petal));
    expect(petals.get(0)).toHaveLength(4 * (10 - sigilLitCount(plan.petal)));
    expect(petals.get(0.5)!.length).toBeGreaterThan(20);
    const q = createTrackSample();
    spline.sampleAt(EYE_BRANCH, plan.gateS - EYE.sigilBefore, 0, q);
    const all = [...petals.values()].flat();
    const centre = all.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(all.length);
    expect(Math.hypot(centre.x - q.cx, centre.z - q.cz)).toBeLessThan(0.5);
    expect(centre.y - q.cy).toBeCloseTo(EYE.sigilHeight, 0);
    // the plane is across the route: its depth along the tangent is nil
    const along = Math.hypot(q.tx, q.tz) || 1;
    for (const v of all) expect(Math.abs(((v.x - q.cx) * q.tx + (v.z - q.cz) * q.tz) / along)).toBeLessThan(0.3);
    // the lit petals are the first three from the top going clockwise: each lit petal's centre is k * 36 degrees round, the dim ones follow
    const angleOf = (v: THREE.Vector3): number => {
      const a = Math.atan2((v.x - q.cx) * q.rx + (v.z - q.cz) * q.rz, v.y - (q.cy + EYE.sigilHeight));
      return ((a + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 5);
    };
    const litCentres = petals.get(1)!.reduce<THREE.Vector3[]>((out, v, i) => {
      const k = Math.floor(i / 4);
      (out[k] ??= new THREE.Vector3()).add(v.clone().divideScalar(4));
      return out;
    }, []);
    expect(litCentres.map((v) => (Math.round(angleOf(v) * 10) / 10) % 10)).toEqual([0, 1, 2]);
    expect(room.letter).toBe('C');
    // the whole sigil is above the iris's arch and the mouth of the bell, and 24 m over the water
    for (const v of all) expect(v.y - q.cy).toBeGreaterThan(CLEAR_H + 5);
  });

  it('drifts motes along the main and into the eyelid, one per 12 m, ending at the sigil', () => {
    const path = planNotes(built.ctx, plan, room);
    expect(path.length).toBeGreaterThan(EYE.noteLead);
    expect(noteCount(path)).toBe(Math.floor(path.length / EYE_NOTE_M));
    expect(path.length / noteCount(path)).toBeGreaterThanOrEqual(EYE_NOTE_M);
    const p: V3 = [0, 0, 0];
    // the line starts on the main's right side and ends in the eyelid
    notePointAt(path, 0.001, p);
    const q = createTrackSample();
    spline.sampleAt(0, room.door[0] - EYE.noteLead, 0, q);
    const side = (p[0] - q.cx) * q.rx + (p[2] - q.cz) * q.rz;
    expect(side).toBeGreaterThan(0);
    expect(side).toBeLessThan(q.halfWidth);
    notePointAt(path, path.length - 0.001, p);
    spline.sampleAt(EYE_BRANCH, plan.gateS - EYE.sigilBefore, 0, q);
    expect(Math.hypot(p[0] - q.cx, p[2] - q.cz)).toBeLessThan(2);
    // and they ride low over the water, 1-6 m up, wherever they are
    const nodes = [...spline.samples(0).filter((n) => n.s > room.door[0] - EYE.noteLead - 20 && n.s < room.entryMainS + 20), ...spline.samples(EYE_BRANCH).filter((n) => n.s < plan.gateS)];
    for (let d = 0; d < path.length; d += 7) {
      notePointAt(path, d, p);
      let best = Infinity;
      let at = nodes[0]!;
      for (const n of nodes) {
        const dist = Math.hypot(n.x - p[0], n.z - p[2]) + Math.abs(n.y - p[1]) * 0.1;
        if (dist < best) { best = dist; at = n; }
      }
      // over the banked water at the mote's own lateral place
      const u = Math.max(-at.w, Math.min(at.w, (p[0] - at.x) * at.rx + (p[2] - at.z) * at.rz));
      const up = p[1] - (at.y + u * at.bankTan);
      expect(up, `d ${d}`).toBeGreaterThan(0.5);
      expect(up, `d ${d}`).toBeLessThan(6.5);
    }
  });

  it('moves the motes every frame without leaving their sphere, and fades them at both ends', () => {
    const notes = named(built, 'notes') as THREE.InstancedMesh;
    expect(notes.isInstancedMesh).toBe(true);
    const path = planNotes(built.ctx, plan, room);
    expect(notes.count).toBe(noteCount(path));
    const m = new THREE.Matrix4();
    const at = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const first: number[] = [];
    for (const time of [0, 1.7, 4.2]) {
      update(built, 0.1, time, null);
      let faded = 0;
      for (let i = 0; i < notes.count; i++) {
        notes.getMatrixAt(i, m);
        m.decompose(at, quat, scale);
        if (time === 0) first.push(at.x);
        else expect(at.x).not.toBe(first[i]);
        expect(scale.x).toBeGreaterThanOrEqual(0.25 - 1e-6);
        expect(scale.x).toBeLessThanOrEqual(1 + 1e-6);
        if (scale.x < 0.5) faded++;
        expect(at.distanceTo(notes.boundingSphere!.center)).toBeLessThanOrEqual(notes.boundingSphere!.radius);
      }
      expect(faded).toBeLessThan(notes.count);
    }
  });

  it('lights the pod gold from above and the room cyan, the gold following the iris smoothly and never a flash', () => {
    const gold = built.lights.filter((l) => String(l.color).toLowerCase() === '#ffc400');
    expect(gold).toHaveLength(1);
    const pod = new THREE.Vector3();
    const target = RIDE_ROUTE_ITEMS.pickups.find((p) => p.branch === EYE_BRANCH && p.kind === 'gold')!;
    spline.positionAt(EYE_BRANCH, target.s, target.u, 0, pod);
    expect(Math.hypot(gold[0]!.x - pod.x, gold[0]!.z - pod.z)).toBeLessThan(0.6);
    expect(gold[0]!.y - pod.y).toBeGreaterThan(6);
    expect(gold[0]!.y - pod.y).toBeLessThan(CLEAR_H);
    const pulses: number[] = [];
    for (const v of [0, 1, 0.5, 0]) {
      update(built, 1 / 60, 1, worldWith({ [plan.gateIndex]: v }));
      pulses.push(gold[0]!.pulse!(0));
    }
    expect(pulses[0]).toBeCloseTo(0.6, 6);
    expect(pulses[1]).toBeCloseTo(1, 6);
    expect(pulses[2]).toBeCloseTo(0.8, 6);
    expect(pulses[3]).toBeCloseTo(0.6, 6);
    // the gold light never goes out: at its dimmest it still holds 60 % of its peak
    expect(Math.min(...pulses)).toBeGreaterThanOrEqual(0.6 - 1e-9);
    expect(built.lights.length).toBeLessThanOrEqual(4);
  });
});

describe('registered patterns and the owner\'s rules', () => {
  const built = build('high');
  const { plan } = built;

  it('repeats nothing faster than its registered pattern: pillars and clusters 64 m, motes 12 m, all of them safe', () => {
    for (const spec of [SYN_PATTERNS.roomRibs, SYN_PATTERNS.notes, SYN_PATTERNS.roomShell, SYN_PATTERNS.irisPetals, SYN_PATTERNS.tentacles]) {
      expect(patternIsSafe(spec), spec.name).toBe(true);
    }
    expect(EYE_PILLAR_M).toBeGreaterThanOrEqual(64);
    for (let i = 1; i < plan.ribs.length; i++) expect(plan.ribs[i]! - plan.ribs[i - 1]!).toBeGreaterThanOrEqual(SYN_PATTERNS.roomRibs.periodM);
    // each cluster of tentacles hangs at a pillar: its strands fall within a pillar's width of one
    const glow = named(built, 'glow')!;
    const g = glow.geometry.getAttribute('aGlow');
    const pos = glow.geometry.getAttribute('position');
    const q = createTrackSample();
    const stations = new Set<number>();
    for (let i = 0; i < g.count; i++) {
      if (g.getX(i) !== EYE_KIND.tentacle || g.getY(i) !== 0) continue;
      let best = Infinity;
      let at = 0;
      for (let s = plan.s0; s <= plan.s1; s += 1) {
        spline.sampleAt(EYE_BRANCH, s, 0, q);
        const d = Math.hypot(q.cx - pos.getX(i), q.cz - pos.getZ(i));
        if (d < best) { best = d; at = s; }
      }
      const rib = plan.ribs.reduce((a, r) => (Math.abs(r - at) < Math.abs(a - at) ? r : a), plan.ribs[0]!);
      expect(Math.abs(rib - at), `a strand at s ${at}`).toBeLessThan(EYE.pillarHalf);
      stations.add(rib);
    }
    expect(stations.size).toBeGreaterThanOrEqual(3);
    // clusters are one pillar apart or more, so never closer than the registry's 64 m
    const sorted = [...stations].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(SYN_PATTERNS.roomRibs.periodM - 1e-6);
  });

  it('builds the oral arms, the sigil and the tentacles, and all but the tentacles stay over the 24 m line', () => {
    const glow = named(built, 'glow')!;
    const g = glow.geometry.getAttribute('aGlow');
    const pos = glow.geometry.getAttribute('position');
    const kinds = new Map<number, number>();
    const q = createTrackSample();
    for (let i = 0; i < g.count; i++) {
      const kind = g.getX(i);
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (kind === EYE_KIND.tentacle) continue;
      for (let s = Math.max(0, plan.s0 - 60); s <= plan.length; s += 4) {
        spline.sampleAt(EYE_BRANCH, s, 0, q);
        if (Math.hypot(q.cx - pos.getX(i), q.cz - pos.getZ(i)) < q.halfWidth + 1) {
          expect(pos.getY(i) - q.cy, `kind ${kind}`).toBeGreaterThan(CLEAR_H);
        }
      }
    }
    for (const kind of Object.values(EYE_KIND)) expect(kinds.get(kind) ?? 0, `kind ${kind}`).toBeGreaterThan(30);
  });

  it('has no text and no screen overlay of any kind: only world meshes, no map, no sprite, nothing drawn out of order', () => {
    for (const mesh of built.added) {
      const material = mesh.material as THREE.Material & { map?: unknown; alphaMap?: unknown };
      expect(material.map ?? null).toBeNull();
      expect(material.alphaMap ?? null).toBeNull();
      expect((mesh as unknown as { isSprite?: boolean }).isSprite).toBeUndefined();
      expect(mesh.parent).toBe(built.ctx.root);
      expect(mesh.renderOrder).toBe(0);
      expect(mesh.layers.mask).toBe(1);
    }
  });
});

describe('the registry', () => {
  it('culls the whole room as one: one bounds part owns every mesh of this builder', () => {
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    buildSynInteriors(parts.ctx);
    const eyeMeshes = parts.ctx.root.children.filter((c) => c.name.startsWith('syn:room:eye:'));
    expect(eyeMeshes.length).toBeGreaterThanOrEqual(6);
    const owners = parts.dynamics.filter((d) => d.bounds && eyeMeshes.every((m) => d.bounds!.objects.includes(m)));
    expect(owners).toHaveLength(1);
    expect(owners[0]!.bounds!.cullDist).toBe(420);
    // a room 288 m long: its sphere is a hundred metres and more across
    expect(owners[0]!.bounds!.radius).toBeGreaterThan(100);
    expect(eyeMeshes.filter((m) => m.name.endsWith(':oculus'))).toHaveLength(1);
  });

  it('is exported under the name the registry imports', () => {
    expect(interiorBuilders.eye).toBe(buildThirdEyeInterior);
  });
});

// ───────────────────────────── shaders ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for three's node builders (as the scenery test does). */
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
  let built: Built;
  beforeAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
    built = build('high');
  }, T_MS);
  afterAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
  });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the room builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const mesh of built.added) seen.set((mesh.material as THREE.Material).name, mesh);
    // the kit's shell, rims and ribs, and this room's three
    expect([...seen.keys()].filter((n) => n.startsWith('syn:room:eye')).sort()).toEqual(['syn:room:eyeGlow', 'syn:room:eyeNotes', 'syn:room:eyeOculus']);
    expect(seen.size).toBeGreaterThanOrEqual(6);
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
  }, T_MS);
});
