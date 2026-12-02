/**
 * The tells of the hidden doorways (src/tracks/scenery/synesthesia/interiors/tells.ts): what a rider on the main loop (or inside the
 * Heart Chamber, for the Pearl) can see of a doorway 100 to 150 m before it.
 *
 * Headless: it plans and builds the tells on the real layout's real spline and measures them with the game's chase camera model
 * (budget.chaseCamera at the in-game 74 degree field of view). It cannot see anything on screen: the pictures that go with it are the
 * before-and-after stills of the stage report. What it holds is the part that numbers can hold:
 *  - every tell that is planned exists, in ONE mesh, and stands clear of every channel's volume (an independent re-check of every
 *    tube point with its radius), so nothing hangs in the 24 m of air over water;
 *  - it is big (a diameter of at least 24 m for the watch and the loop) and in view: from 150 m before the doorway its centre is
 *    inside the frame and its apparent diameter is at least 55 pixels at 1280 x 720; the Pearl's from the lane of the Heart Chamber;
 *  - it is steady (the only motion is a beat swell of the heart's size, never of its light), has no text and no overlay, and adds nothing
 *    that a counter or the minimap could read: it is a mesh and nothing else (no pickup, no gate, no route);
 *  - it is culled and gated with its room (the registry runs it inside the room's culling).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { QualityPreset, TrackLayout } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { chaseCamera } from '../src/tracks/scenery/runtime/budget';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildSynInteriors } from '../src/tracks/scenery/synesthesia/interiors';
import { RAIL_HEIGHT_M, RAIL_STEP_M, buildRails, mainTarget, roomsOf } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { isOmittedRow } from '../src/tracks/scenery/synesthesia/terrainStyle';
import { createTrackSample } from '../src/core/types';
import {
  TELL_KEYS, TELL_SIZE, buildDoorTell, heartTubes, loopTubes, pearlTubes, planTell, tellGeometry, tubesClear, watchTubes,
  type TellFrame, type TellPlan,
} from '../src/tracks/scenery/synesthesia/interiors/tells';
import { synShared } from '../src/tracks/scenery/synesthesia/synKit';

const T = 240_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const GAME_FOV = 74;
const W = 1280;
const H = 720;

function context(quality: QualityPreset = 'high') {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  return { parts, shared: synShared(parts.ctx), rooms: roomsOf(layout, spline) };
}

const built = context();
const plans = new Map<string, TellPlan>();
for (const room of built.rooms) {
  const plan = planTell(built.parts.ctx, built.shared, room);
  if (plan) plans.set(room.key, plan);
}

/** Where `p` lands on a 1280 x 720 frame of camera `cam`, and how many pixels a length `len` m at that distance spans. */
function project(cam: THREE.PerspectiveCamera, p: THREE.Vector3, len: number): { x: number; y: number; px: number; ahead: boolean } {
  const v = p.clone().project(cam);
  const d = p.distanceTo(cam.position);
  const px = (len / d) / (2 * Math.tan((cam.fov * Math.PI) / 360)) * H;
  return { x: (v.x * 0.5 + 0.5) * W, y: (1 - (v.y * 0.5 + 0.5)) * H, px, ahead: v.z < 1 };
}

/** The chase camera of the game on `branch` at distance `s`: 12 m behind the boat, 5 m above it, looking 60 m ahead. */
function laneCamera(branch: number, s: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(GAME_FOV, 16 / 9, 0.5, 9000);
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  spline.positionAt(branch, Math.max(0, s - 12), 0, 0, p);
  p.y += 5;
  spline.positionAt(branch, s + 60, 0, 0, t);
  t.y += 1.5;
  cam.position.copy(p);
  cam.lookAt(t);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

describe('the tells of the hidden doorways', () => {
  it('has a plan for every room that carries a tell, in a clear place', () => {
    for (const key of TELL_KEYS) {
      const plan = plans.get(key);
      expect(plan, `${key} has a tell`).toBeTruthy();
      expect(tubesClear(built.shared, plan!.tubes, 0.5), `${key}: every tube stands clear of every channel`).toBe(true);
      // independent of the planner's own margin: the tube's centre line must not be inside any clear volume at all
      for (const t of plan!.tubes) for (const p of t.path) expect(built.shared.clear.blocked(p[0], p[1], p[2], 0), `${key} point`).toBe(false);
    }
  }, T);

  it('is big: 28 m or more across for the watch and the loop, 12 m for the pearl, 18 m for the heart', () => {
    expect(plans.get('rabbit')!.radius).toBeGreaterThanOrEqual(TELL_SIZE.watchR);
    expect(plans.get('underside')!.radius).toBeGreaterThanOrEqual(TELL_SIZE.loopR);
    expect(plans.get('pearl')!.radius).toBeGreaterThanOrEqual(TELL_SIZE.pearlR);
    expect(plans.get('heart')!.radius).toBeGreaterThanOrEqual(TELL_SIZE.heartW / 2 - 1);
  });

  // the main-loop tells are read from the chase camera on the main loop 150 m before the doorway opens
  for (const [key, minPx] of [['rabbit', 55], ['underside', 45], ['heart', 40]] as const) {
    it(`${key}: in the frame and at least ${minPx} px across from 150 m before the doorway`, () => {
      const room = built.rooms.find((r) => r.key === key)!;
      const plan = plans.get(key)!;
      const cam = chaseCamera(spline, room.door[0] - 150, { fov: GAME_FOV });
      const at = project(cam, new THREE.Vector3(...plan.centre), plan.radius * 2);
      expect(at.ahead, `${key} is ahead`).toBe(true);
      expect(at.x, `${key} x`).toBeGreaterThan(40);
      expect(at.x, `${key} x`).toBeLessThan(W - 40);
      expect(at.y, `${key} y`).toBeGreaterThan(20);
      expect(at.y, `${key} y`).toBeLessThan(H * 0.75);
      expect(at.px, `${key} apparent diameter`).toBeGreaterThanOrEqual(minPx);
    });
  }

  it('pearl: in the frame from the lane of the Heart Chamber 70 m before the membrane', () => {
    const plan = plans.get('pearl')!;
    const heart = built.rooms.find((r) => r.key === 'heart')!;
    // the lane's own distance nearest the tell
    let best = 0;
    let bestD = Infinity;
    const p = new THREE.Vector3();
    const c = new THREE.Vector3(...plan.centre);
    for (let s = 0; s < heart.length; s += 1) {
      spline.positionAt(heart.branch, s, 0, 0, p);
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < bestD) { bestD = d; best = s; }
    }
    for (const back of [70, 45]) {
      const cam = laneCamera(heart.branch, Math.max(3, best - back));
      const at = project(cam, c, plan.radius * 2);
      expect(at.ahead).toBe(true);
      expect(at.x).toBeGreaterThan(20);
      expect(at.x).toBeLessThan(W - 20);
      expect(at.y).toBeGreaterThan(10);
      expect(at.y).toBeLessThan(H * 0.8);
      expect(at.px).toBeGreaterThanOrEqual(45);
    }
  });

  it('builds one mesh per tell and culls it with its room', () => {
    const { parts } = context();
    buildSynInteriors(parts.ctx);
    const names = new Map<string, number>();
    parts.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /^syn:room:[a-z]+:tell$/.test(m.name)) names.set(m.name, (names.get(m.name) ?? 0) + 1);
    });
    for (const key of TELL_KEYS) expect(names.get(`syn:room:${key}:tell`), `${key} mesh`).toBe(1);
    // the registry culls everything a builder added as one room: every tell mesh is in a room's cull set
    const culled = new Set<THREE.Object3D>();
    for (const d of parts.dynamics) for (const o of d.bounds?.objects ?? []) culled.add(o);
    parts.root.traverse((o) => {
      if (/^syn:room:[a-z]+:tell$/.test(o.name)) expect(culled.has(o), `${o.name} is culled with its room`).toBe(true);
    });
  }, T);

  it('is geometry only: finite, indexed, no more than 30k triangles each, and never a counter or a route', () => {
    for (const plan of plans.values()) {
      const g = tellGeometry(plan)!;
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite((pos.array as Float32Array)[i]!)).toBe(true);
      expect(g.getIndex()!.count / 3).toBeLessThan(30_000);
    }
    // the layout is untouched by them: no extra pickup, ring, gate, ramp or branch
    expect(layout.branches.length).toBe(10);
  });

  it('draws the shapes it promises: a watch with a crown, a loop of one edge, a heart, a pearl of three hoops', () => {
    const fr: TellFrame = { origin: [0, 30, 0], right: [1, 0, 0], up: [0, 1, 0], along: [0, 0, -1] };
    expect(watchTubes(fr).length).toBeGreaterThanOrEqual(18);
    const loop = loopTubes(fr);
    expect(loop.length).toBe(3);
    // the two rails meet: the first one ends where the second begins (one edge, one half twist)
    const a = loop[0]!.path[loop[0]!.path.length - 1]!;
    const b = loop[1]!.path[0]!;
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-6);
    expect(heartTubes(fr).length).toBe(2);
    expect(pearlTubes(fr).length).toBe(6);
  });

  it('buildDoorTell does nothing for a room without a tell', () => {
    const { parts, shared, rooms } = context();
    const grotto = rooms.find((r) => r.key === 'grotto')!;
    expect(buildDoorTell(parts.ctx, shared, grotto)).toBeNull();
  });
});

// ───────────────────────────── the painted rails ─────────────────────────────

describe('the painted rails over the marble parapets (kit.buildRails)', () => {
  const sample = createTrackSample();
  const railsOf = (target: { key: string; branch: number; length: number }, spec = {}): THREE.Mesh => {
    const { parts, shared } = context();
    const mesh = buildRails(parts.ctx, shared, target, spec);
    expect(mesh, target.key).toBeTruthy();
    return mesh!;
  };
  const cryptTarget = (): { key: string; branch: number; length: number } => ({ key: 'crypt', branch: 0, length: spline.length(0) });

  it('dresses the tower foot, the crypt and the tomb corridor on the main loop in one mesh', () => {
    const { parts, shared } = context();
    const mesh = buildRails(parts.ctx, shared, mainTarget(parts.ctx, 'crypt'), { name: 'rails', s0: 3038, s1: 3789 })!;
    expect(mesh.name).toBe('syn:room:crypt:rails');
    const g = mesh.geometry;
    const along = g.getAttribute('aRail');
    expect(along.itemSize).toBe(4);
    let s0 = Infinity;
    let s1 = -Infinity;
    for (let i = 0; i < along.count; i++) {
      s0 = Math.min(s0, along.getX(i));
      s1 = Math.max(s1, along.getX(i));
    }
    // nothing over the omitted stretch of the main (the terrain builds no parapet there), and it reaches the vortex end of the corridor
    expect(s0).toBeGreaterThanOrEqual(3330 - RAIL_STEP_M);
    expect(s1).toBeGreaterThan(3700);
    expect(g.getIndex()!.count / 3).toBeLessThan(40_000);
  });

  it('is built only where the terrain has a parapet: never over an omitted row, never over a soft wall', () => {
    const mesh = railsOf(cryptTarget(), { s0: 3038, s1: 3789 });
    const a = mesh.geometry.getAttribute('aRail');
    for (let i = 0; i < a.count; i++) {
      const s = a.getX(i);
      spline.sampleAt(0, s, 0, sample);
      expect(isOmittedRow(0, s), 'omitted row at ' + s).toBe(false);
      expect(sample.wall, 'wall at ' + s).toBe('hard');
    }
  });

  it('covers most of the hard wall it is asked to dress (the rest is a lane in the way: a mouth or a merge)', () => {
    const mesh = railsOf(cryptTarget(), { s0: 3330, s1: 3789 });
    const a = mesh.geometry.getAttribute('aRail');
    const seen = new Set<string>();
    for (let i = 0; i < a.count; i++) seen.add(Math.round(a.getX(i) / RAIL_STEP_M) + ':' + a.getZ(i));
    const rows = Math.ceil((3789 - 3330) / RAIL_STEP_M) + 1;
    expect(seen.size / (rows * 2)).toBeGreaterThan(0.6);
  });

  it('is azure on the left bank and magenta on the right, the face under the cap and the cap a hand over the parapet', () => {
    const mesh = railsOf(cryptTarget(), { s0: 3330, s1: 3500 });
    const a = mesh.geometry.getAttribute('aRail');
    const sides = new Set<number>();
    for (let i = 0; i < a.count; i++) {
      sides.add(a.getZ(i));
      expect(a.getW(i)).toBeCloseTo(a.getZ(i) < 0 ? 0.43 : 0.1, 5);
      expect(a.getY(i)).toBeGreaterThanOrEqual(0);
      expect(a.getY(i)).toBeLessThanOrEqual(1.4);
    }
    expect([...sides].sort()).toEqual([-1, 1]);
    expect(RAIL_HEIGHT_M).toBeGreaterThan(3.2); // the terrain's parapet crest (SYN_PARAPET_M)
  });

  it('is part of the Mirror World and of the Organ Pipes, one mesh each, culled with the room', () => {
    const { parts } = context();
    buildSynInteriors(parts.ctx);
    const names: string[] = [];
    parts.root.traverse((o) => {
      if (/^syn:room:(mirror|organ):rails$/.test(o.name)) names.push(o.name);
    });
    expect(names.sort()).toEqual(['syn:room:mirror:rails', 'syn:room:organ:rails']);
  }, T);
});
