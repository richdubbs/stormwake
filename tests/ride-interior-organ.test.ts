/**
 * Secret H, the Organ Pipes: the room (src/tracks/scenery/synesthesia/interiors/organ.ts).
 *
 * Headless: it measures what the builder puts on the real layout's real spline and computes the shatter on the CPU with the builder's own
 * twin of the shader's move; it cannot see anything on screen, and it cannot run the shader. The numbers it holds are the fairness
 * contract of the design (docs/tracks/synesthesia-ride-design.md, 5.3) as it touches this room: every ceiling 24 m or more over its
 * water, nothing solid in any channel below 24 m (an independent check, not the kit's own) AT REST AND AT EVERY MOMENT OF THE SHATTER
 * (the standing organ, the fall of every pipe, every shard's flight), nothing of the room on screen before The Drop except the organ, a
 * shatter that follows the layout's own shockwave, a pattern or pulse only from SYN_PATTERNS, no overlay or text, a mesh budget small
 * enough to be culled as one room, and every material building to WGSL and GLSL.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { PATTERN_MAX_CONTRAST, patternHz, patternIsSafe } from '../src/core/flashSafety';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { planDropCones } from '../src/tracks/scenery/synesthesia/dropSet';
import {
  NEON_KIND, ORGAN_BAND_LEVEL_SWING, ORGAN_BASE_Y, ORGAN_DROOP_RAD, ORGAN_GRAVITY, ORGAN_HUE, ORGAN_MIN_LATERAL_M, ORGAN_MIN_PIPES,
  ORGAN_NOTE_LEAD_M, ORGAN_NOTE_SPEED_MPS, ORGAN_PIPE_HUE_SPREAD, ORGAN_REVEAL_FEATHER_M, ORGAN_REVEAL_FROM_S, ORGAN_REVEAL_MPS,
  ORGAN_SHARD_CHECK_S, ORGAN_SHARD_SINK_Y, ORGAN_SIGIL_PETALS, ORGAN_SIGIL_RADIUS_M, ORGAN_SINK_MAX_M, ORGAN_SINK_RAD, ORGAN_TRUNK,
  PIPE_KIND, PIPE_SIDES, buildOrganInterior, mainLateral, organClock, organFacts, organFront, organGeometry, organNoteCount,
  organNotePoint, organProfile, organReveal, organSigilLit, pipeAngle, pipePoint, pipeRestS, pipeSink, planNotes, planOrgan, planSigil,
  planTeeth, shardCentre, shardGeometry, shardScale, type OrganFacts, type OrganPipe, type OrganPlan,
} from '../src/tracks/scenery/synesthesia/interiors/organ';
import { ROOM_CULL_M, roomGate, roomOf, roomsOf, withRoomCulling, type RoomInfo } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { planMonoliths } from '../src/tracks/scenery/synesthesia/monoliths';
import { CLEAR_H, SYN_PATTERNS, synShared, type SynShared } from '../src/tracks/scenery/synesthesia/synKit';

const T = 240_000;
const layout: TrackLayout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

// ───────────────────────────── the room, built ─────────────────────────────

interface Built {
  parts: ReturnType<typeof createBuildContext>;
  shared: SynShared;
  room: RoomInfo;
  plan: OrganPlan;
  facts: OrganFacts;
  meshes: Map<string, THREE.Mesh>;
}

function build(quality: QualityPreset): Built {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const shared = synShared(parts.ctx);
  const room = roomsOf(layout, spline).find((r) => r.key === 'organ')!;
  const plan = planOrgan(parts.ctx, shared, room);
  buildOrganInterior(parts.ctx, shared, room);
  const meshes = new Map<string, THREE.Mesh>();
  parts.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) meshes.set(mesh.name, mesh);
  });
  return { parts, shared, room, plan, facts: plan.facts, meshes };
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

/** Six meshes, six draws: the organ, its shards, the trunk, the neon (rims, ribs, fangs, sigil), the notes and the painted rails of the tail. */
const ORGAN_MESHES = [
  'syn:room:organ:facade', 'syn:room:organ:shards', 'syn:room:organ:trunk', 'syn:room:organ:neon', 'syn:room:organ:notes',
  'syn:room:organ:rails',
];

/** The vertices of the neon mesh of one kind (NEON_KIND). */
function neonOf(kind: number): number[] {
  const aKind = mesh('syn:room:organ:neon').geometry.getAttribute('aKind');
  const out: number[] = [];
  for (let i = 0; i < aKind.count; i++) if (aKind.getX(i) === kind) out.push(i);
  return out;
}

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut { x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number }

/**
 * The rule of the course, written again from the spline (not from synKit's Clearance, which the builder itself uses): a point over any
 * channel's water footprint is an intrusion when it is 0.1 to 23.8 m above that channel's water there.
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
        const cut: Cut = { x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth, bank: s.bankTan };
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
const channels = new Channels();

/** Vertices plus a lattice over big triangles (so a long face cannot cut a channel between its corners). */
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

/** Lateral offset (m, + right) and height over the centre line of the branch's route at distance `s`. */
function across(branch: number, s: number, p: THREE.Vector3): { u: number; dh: number; hw: number; bank: number } {
  const q = createTrackSample();
  spline.sampleAt(branch, s, 0, q);
  return { u: (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz, dh: p.y - q.cy, hw: q.halfWidth, bank: q.bankTan };
}
const vertex = (m: THREE.Mesh, i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute('position'), i);

/** The world as the sim hands it to a DynamicPart: only the clock and the catastrophes matter to this room. */
function worldWith(time: number, phase: 0 | 1 | 2, impactAt: number): WorldState {
  const drop = layout.catastrophes.findIndex((c) => c.id === 'the-drop');
  return {
    time, mode: 'race', leaderLap: 2, leaderMainS: 2700,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length),
    catastrophes: layout.catastrophes.map((c, i) => ({
      id: c.id, phase: i === drop ? phase : 0, triggeredAt: i === drop && phase > 0 ? impactAt - 4 : -1, impactAt: i === drop && phase > 0 ? impactAt : -1,
    })),
  } as unknown as WorldState;
}

// ───────────────────────────── 1. the room the layout has ─────────────────────────────

describe('the room in the layout', () => {
  it('H is the Organ Pipes, a jump route that exists only after The Drop', () => {
    expect(high.room).toMatchObject({ key: 'organ', letter: 'H', hiding: 'event', parent: 0, catastrophe: 'the-drop' });
    expect(high.room.door).toEqual([2952, 3060, -1]);
    expect(roomOf(high.parts.ctx, 'organ')?.branch).toBe(high.room.branch);
    const branch = layout.branches[high.room.branch]!;
    expect(branch.secret?.id).toBe('organ-pipes');
    expect(branch.secret?.petal).toBe(7);
    expect(branch.catastrophe).toBe('the-drop');
    expect(branch.doorway).toEqual({ s0: 2952, s1: 3060, side: -1 });
  });

  it('The Drop is a lap-2 catastrophe on the music, and the fallen-pipe ramp appears with it', () => {
    const drop = layout.catastrophes.find((c) => c.id === 'the-drop')!;
    expect(drop).toMatchObject({ kind: 'drop', triggerLap: 2 });
    expect(drop.waves.length).toBeGreaterThan(0);
    const ramp = layout.ramps.find((r) => r.catastrophe === 'the-drop')!;
    expect(ramp).toMatchObject({ branch: 0, s: 2917.4, u: -17.8 });
    expect(layout.branches[high.room.branch]!.secret?.feederRamps).toContain(layout.ramps.indexOf(ramp));
  });

  it('is registered under the names the interior registry imports', () => {
    const files = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/index.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(files)[0] as string;
    expect(source).toMatch(/import \{ buildOrganInterior \} from '\.\/organ'/);
    expect(source).toMatch(/organ: buildOrganInterior/);
  });

  it('reads its facts from the route: where the trunk starts and ends, the apex over the tower, the shock', () => {
    const f = high.facts;
    expect(f.length).toBeGreaterThan(320);
    expect(f.length).toBeLessThan(380);
    // the jump mouth runs on over the nave's left side on the fallen pipe's line and leaves its wall 70-100 m in (it turned
    // away within 30 m while nearly every flight into it hit a wall); it meets the corridor's water 80-130 m before its end
    expect(f.shellS0).toBeGreaterThanOrEqual(70);
    expect(f.shellS0).toBeLessThanOrEqual(100);
    expect(f.shellS1).toBeGreaterThan(220);
    expect(f.shellS1).toBeLessThan(f.length - 60);
    // the apex is the highest water of the route, about y 45 (the design's "up over the Bell Tower to y 50")
    const q = createTrackSample();
    spline.sampleAt(high.room.branch, f.apexS, 0, q);
    expect(q.cy).toBeGreaterThan(44);
    expect(f.viaduct[0]).toBeGreaterThan(f.shellS0);
    expect(f.viaduct[1]).toBeLessThan(f.shellS1);
    expect(f.viaduct[0]).toBeLessThan(f.apexS + 10);
    expect(f.viaduct[1]).toBeGreaterThan(f.apexS);
    // the shock is the layout's own first wave
    const drop = layout.catastrophes.findIndex((c) => c.id === 'the-drop');
    expect(f.catastrophe).toBe(drop);
    expect(f.waveMps).toBe(layout.catastrophes[drop]!.waves[0]!.speed);
    expect(f.drop).toEqual({ x: layout.catastrophes[drop]!.x, y: layout.catastrophes[drop]!.y, z: layout.catastrophes[drop]!.z });
  });

  it('the trunk starts where the route is first beyond the nave wall and ends where it is back in the corridor', () => {
    const q = createTrackSample();
    const lat = (s: number): { u: number; hw: number } => {
      spline.sampleAt(high.room.branch, s, 0, q);
      return mainLateral(high.parts.ctx, q.cx, q.cy, q.cz);
    };
    expect(Math.abs(lat(high.facts.shellS0).u)).toBeGreaterThanOrEqual(lat(high.facts.shellS0).hw + 1 - 1.5);
    expect(Math.abs(lat(high.facts.shellS0 - 6).u)).toBeLessThan(lat(high.facts.shellS0 - 6).hw + 1);
    expect(Math.abs(lat(high.facts.shellS1 + 30).u)).toBeLessThan(lat(high.facts.shellS1 + 30).hw + 1.5);
    // it leaves on the left of the main (over the tower the nearest main node is the helix's, so only the ends are compared)
    for (const s of [high.facts.shellS0, high.facts.shellS0 + 10, high.facts.shellS0 + 30, high.facts.shellS1 - 10]) expect(lat(s).u, `s ${s}`).toBeLessThan(0);
  });
});

// ───────────────────────────── 2. the organ ─────────────────────────────

describe('the organ: the pipes that stand from the first lap', () => {
  it('three ranks of pipes in towers and flats, 44-106 m tall, standing in the sea north-east of the splash', () => {
    const pipes = high.plan.pipes;
    expect(pipes.length).toBeGreaterThanOrEqual(ORGAN_MIN_PIPES);
    expect(pipes.length).toBeLessThanOrEqual(60);
    for (const rank of [0, 1, 2]) expect(pipes.filter((p) => p.rank === rank).length, `rank ${rank}`).toBeGreaterThanOrEqual(8);
    expect(Math.min(...pipes.map((p) => p.topY))).toBeGreaterThanOrEqual(44);
    expect(Math.max(...pipes.map((p) => p.topY))).toBeLessThanOrEqual(106);
    expect(Math.max(...pipes.map((p) => p.topY))).toBeGreaterThan(90);
    // every pipe stands on the seabed and has a break at least 12 m under its top and above 22 m
    for (const p of pipes) {
      expect(p.baseY).toBe(ORGAN_BASE_Y);
      expect(p.r).toBeGreaterThanOrEqual(1.4);
      expect(p.r).toBeLessThanOrEqual(4.8);
      expect(p.breakY, `pipe ${p.index}`).toBeGreaterThanOrEqual(22);
      expect(p.breakY, `pipe ${p.index}`).toBeLessThanOrEqual(p.topY - 12 + 1e-6);
      expect(p.teeth).toHaveLength(PIPE_SIDES);
      // the broken edge is jagged: its teeth alternate up and down
      for (let j = 0; j < PIPE_SIDES; j++) expect(Math.sign(p.teeth[j]!), `pipe ${p.index} tooth ${j}`).toBe(j % 2 === 0 ? 1 : -1);
    }
    // the middle of the case is on the side of the splash, a good way out from the nave
    const lat = mainLateral(high.parts.ctx, high.plan.centre.x, high.facts.drop.y, high.plan.centre.z);
    const dl = mainLateral(high.parts.ctx, high.facts.drop.x, high.facts.drop.y, high.facts.drop.z);
    expect(Math.sign(lat.u)).toBe(Math.sign(dl.u));
    expect(Math.abs(lat.u)).toBeGreaterThanOrEqual(lat.hw + ORGAN_MIN_LATERAL_M);
    const away = Math.hypot(high.plan.centre.x - high.facts.drop.x, high.plan.centre.z - high.facts.drop.z);
    expect(away).toBeGreaterThan(70);
    expect(away).toBeLessThan(150);
  });

  it('stands only where no channel is: every surface point of the organ at rest is clear of every channel (independent check)', () => {
    const geometry = mesh('syn:room:organ:facade').geometry;
    let checked = 0;
    const bad: string[] = [];
    forSurfacePoints(geometry, (x, y, z) => {
      checked++;
      const above = channels.intrusion(x, y, z);
      if (above !== null && bad.length < 5) bad.push(`${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
    });
    expect(checked).toBeGreaterThan(20_000);
    expect(bad).toEqual([]);
  });

  it('keeps clear of the speaker cones of The Drop, and of the monoliths of the nave', () => {
    const site = planDropCones(high.parts.ctx, high.shared);
    const f = {} as ReturnType<typeof high.parts.ctx.frame>;
    for (const cone of site.cones) {
      high.parts.ctx.frame(0, cone.s, cone.u, cone.height, f);
      for (const p of high.plan.pipes) expect(Math.hypot(p.x - f.x, p.z - f.z) - p.r - cone.radius, `pipe ${p.index} to a cone`).toBeGreaterThan(5);
    }
    const monoliths = planMonoliths(high.parts.ctx, high.shared, 88);
    for (const m of monoliths) {
      for (const p of high.plan.pipes) expect(Math.hypot(p.x - m.x, p.z - m.z) - p.r - 2.2, `pipe ${p.index} to a monolith`).toBeGreaterThan(10);
    }
  });

  it('every pipe has its mouth toward the splash point, a lit slit on the stump below the break', () => {
    const drop = high.facts.drop;
    for (const p of high.plan.pipes) {
      const d = Math.hypot(drop.x - p.x, drop.z - p.z);
      expect(p.faceX * ((drop.x - p.x) / d) + p.faceZ * ((drop.z - p.z) / d), `pipe ${p.index}`).toBeGreaterThan(0.999);
      expect(p.mouthY, `pipe ${p.index}`).toBeLessThan(p.breakY - 3);
      expect(p.mouthY, `pipe ${p.index}`).toBeGreaterThan(0);
    }
  });

  it('neighbours differ in hue, never in brightness: the paint is one jewel family, bands 8 % apart', () => {
    for (const p of high.plan.pipes) {
      expect(Math.abs(p.hue - ORGAN_HUE), `pipe ${p.index}`).toBeLessThanOrEqual(ORGAN_PIPE_HUE_SPREAD / 2 + 1e-9);
    }
    expect(new Set(high.plan.pipes.map((p) => p.hue.toFixed(4))).size).toBeGreaterThanOrEqual(4);
    expect(ORGAN_BAND_LEVEL_SWING).toBeLessThan(PATTERN_MAX_CONTRAST);
    expect(SYN_PATTERNS.monolithFaces.contrast).toBeLessThanOrEqual(PATTERN_MAX_CONTRAST);
  });

  it('the geometry is the plan: every vertex carries its pipe\'s hinge, the way it falls and its paint', () => {
    const g = mesh('syn:room:organ:facade').geometry;
    const pos = g.getAttribute('position');
    const hinge = g.getAttribute('aHinge');
    const fall = g.getAttribute('aFall');
    const paint = g.getAttribute('aPaint');
    expect(pos.count).toBe(hinge.count);
    const byPipe = new Map<number, OrganPipe>();
    for (const p of high.plan.pipes) byPipe.set(Math.round(p.x * 1000), p);
    let upper = 0;
    let stump = 0;
    let mouth = 0;
    for (let i = 0; i < pos.count; i++) {
      const p = byPipe.get(Math.round(hinge.getX(i) * 1000))!;
      expect(p, `vertex ${i}`).toBeDefined();
      expect(hinge.getY(i)).toBeCloseTo(p.breakY, 4);
      expect(hinge.getZ(i)).toBeCloseTo(p.z, 3);
      expect(hinge.getW(i)).toBeCloseTo(p.tBreak, 4);
      expect(Math.hypot(fall.getX(i), fall.getY(i))).toBeCloseTo(1, 4);
      expect(fall.getZ(i)).toBeCloseTo(p.fallS, 4);
      const mode = fall.getW(i);
      expect([0, p.mode]).toContain(mode);
      if (mode === 0) stump++;
      else upper++;
      if (paint.getZ(i) === PIPE_KIND.mouth) {
        mouth++;
        expect(mode, 'the mouth is on the stump').toBe(0);
      }
      // stump vertices never lie above the jagged edge, the upper part's never below it
      const y = pos.getY(i);
      if (mode === 0 && paint.getZ(i) !== PIPE_KIND.mouth) expect(y, `stump vertex ${i}`).toBeLessThanOrEqual(p.breakY + p.r + 1e-3);
      if (mode !== 0) expect(y, `upper vertex ${i}`).toBeGreaterThanOrEqual(p.breakY - p.r - 1e-3);
    }
    expect(mouth).toBe(high.plan.pipes.length * 4);
    expect(stump).toBeGreaterThan(0);
    expect(upper).toBeGreaterThan(stump);
  });
});

// ───────────────────────────── 3. the shatter ─────────────────────────────

describe('the shatter follows the shockwave of The Drop', () => {
  const pipes = (): readonly OrganPipe[] => high.plan.pipes;

  it('each pipe breaks when the layout\'s wave reaches it: distance over speed, plus under half a second of grain', () => {
    const { drop, waveMps } = high.facts;
    for (const p of pipes()) {
      const arrive = Math.hypot(p.x - drop.x, p.z - drop.z) / waveMps;
      expect(p.tBreak - arrive, `pipe ${p.index}`).toBeGreaterThanOrEqual(-1e-9);
      expect(p.tBreak - arrive, `pipe ${p.index}`).toBeLessThanOrEqual(0.36);
    }
    // so the nearer pipes go first: a pipe 10 m or more nearer than another breaks first
    for (const a of pipes()) {
      for (const b of pipes()) {
        const da = Math.hypot(a.x - drop.x, a.z - drop.z);
        const db = Math.hypot(b.x - drop.x, b.z - drop.z);
        if (db - da > 12) expect(a.tBreak, `${a.index} before ${b.index}`).toBeLessThan(b.tBreak);
      }
    }
    // the first one breaks after the impact has been seen (several seconds in), the last in time for the whole thing to be over in about 10 s
    expect(Math.min(...pipes().map((p) => p.tBreak))).toBeGreaterThan(2);
    expect(Math.max(...pipes().map((p) => p.tBreak + p.fallS))).toBeLessThan(10);
  });

  it('the upper part turns smoothly: still before the break, still after the fall, never faster than 0.06 rad a sim tick', () => {
    for (const p of pipes()) {
      expect(pipeAngle(p, 0), `pipe ${p.index}`).toBe(0);
      expect(pipeAngle(p, p.tBreak - 1e-9)).toBe(0);
      expect(pipeAngle(p, -1)).toBe(0);
      const end = p.mode === 1 ? ORGAN_DROOP_RAD : ORGAN_SINK_RAD;
      expect(pipeAngle(p, p.tBreak + p.fallS)).toBeCloseTo(end, 9);
      expect(pipeAngle(p, p.tBreak + p.fallS + 40)).toBeCloseTo(end, 9);
      let previous = 0;
      let worst = 0;
      for (let t = p.tBreak - 0.5; t <= p.tBreak + p.fallS + 0.5; t += 1 / 120) {
        const a = pipeAngle(p, t);
        expect(a, `pipe ${p.index} at ${t.toFixed(2)}`).toBeGreaterThanOrEqual(previous - 1e-12);
        worst = Math.max(worst, a - previous);
        previous = a;
      }
      expect(worst * 2, `pipe ${p.index} per 1/60 s`).toBeLessThan(0.06);
    }
  });

  it('a hanging flute stays where it hangs; a falling one turns up to 83 degrees and then drops, smoothly, into the sea', () => {
    for (const p of pipes()) {
      expect(p.mode === 1 || p.mode === 2).toBe(true);
      if (p.mode === 1) {
        expect(pipeSink(p, p.tBreak + p.fallS + 30)).toBe(0);
        continue;
      }
      expect(pipeSink(p, p.tBreak + p.fallS)).toBeCloseTo(0, 9);
      let previous = 0;
      let worstStep = 0;
      for (let t = p.tBreak + p.fallS; t <= pipeRestS(p) + 3; t += 1 / 120) {
        const d = pipeSink(p, t);
        expect(d).toBeGreaterThanOrEqual(previous);
        expect(d).toBeLessThanOrEqual(ORGAN_SINK_MAX_M);
        worstStep = Math.max(worstStep, d - previous);
        previous = d;
      }
      // free fall: the speed at the end is gravity times the time, and never more than the capped drop allows
      expect(worstStep * 120, `pipe ${p.index}`).toBeLessThan(ORGAN_GRAVITY * 6);
      // the fall is slow at the start: a tenth of a second after the turn it has dropped under 6 cm
      expect(pipeSink(p, p.tBreak + p.fallS + 0.1)).toBeLessThan(0.06);
    }
    // the model has both: some of the pipes droop and some fall
    expect(pipes().filter((p) => p.mode === 1).length).toBeGreaterThanOrEqual(6);
    expect(pipes().filter((p) => p.mode === 2).length).toBeGreaterThanOrEqual(6);
  });

  it('the move is a rigid turn: no point of a falling part is ever nearer or farther from the hinge than it was built', () => {
    const geometry = mesh('syn:room:organ:facade').geometry;
    const pos = geometry.getAttribute('position');
    const hinge = geometry.getAttribute('aHinge');
    const fall = geometry.getAttribute('aFall');
    const byX = new Map<number, OrganPipe>();
    for (const p of pipes()) byX.set(Math.round(p.x * 1000), p);
    const out: [number, number, number] = [0, 0, 0];
    let moved = 0;
    for (let i = 0; i < pos.count; i += 7) {
      if (fall.getW(i) === 0) continue;
      const p = byX.get(Math.round(hinge.getX(i) * 1000))!;
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const r0 = Math.hypot(x - p.x, y - p.breakY, z - p.z);
      for (const t of [0, p.tBreak + p.fallS * 0.3, p.tBreak + p.fallS * 0.7, p.tBreak + p.fallS, pipeRestS(p)]) {
        pipePoint(p, x, y, z, t, out);
        const sink = pipeSink(p, t);
        expect(Math.hypot(out[0] - p.x, out[1] + sink - p.breakY, out[2] - p.z), `vertex ${i} at ${t}`).toBeCloseTo(r0, 6);
      }
      moved++;
    }
    expect(moved).toBeGreaterThan(200);
    // before the shock the organ is as built, at any negative clock
    for (const p of pipes()) {
      pipePoint(p, p.x, p.topY, p.z, -1, out);
      expect(out[0]).toBeCloseTo(p.x, 9);
      expect(out[1]).toBeCloseTo(p.topY, 9);
      expect(out[2]).toBeCloseTo(p.z, 9);
    }
  });

  it('the top of a pipe goes where it should: toward the way it falls, drooping below the level or sunk in the sea', () => {
    const out: [number, number, number] = [0, 0, 0];
    for (const p of pipes()) {
      const rest = pipeRestS(p);
      pipePoint(p, p.x, p.topY, p.z, rest, out);
      const length = p.topY - p.breakY;
      if (p.mode === 1) {
        // 112 degrees: out along dir by sin, and a little below the hinge by -cos
        expect(out[0] - p.x, `pipe ${p.index}`).toBeCloseTo(Math.sin(ORGAN_DROOP_RAD) * length * p.dirX, 5);
        expect(out[2] - p.z).toBeCloseTo(Math.sin(ORGAN_DROOP_RAD) * length * p.dirZ, 5);
        expect(out[1]).toBeCloseTo(p.breakY + Math.cos(ORGAN_DROOP_RAD) * length, 5);
        // it hangs: above the sea by a good margin
        expect(out[1], `pipe ${p.index} hangs clear of the sea`).toBeGreaterThan(5);
      } else {
        // fallen into the sea and out of sight under the seabed's level
        expect(out[1], `pipe ${p.index} sunk`).toBeLessThan(-5);
      }
    }
  });

  it('nothing that falls is ever in a channel below 24 m: the upper part of every pipe, from the break to rest (independent check)', () => {
    const out: [number, number, number] = [0, 0, 0];
    let checked = 0;
    for (const p of pipes()) {
      for (let t = p.tBreak; t <= pipeRestS(p); t += 0.1) {
        for (let k = 0; k <= 8; k++) {
          const y = p.breakY + ((p.topY - p.breakY) * k) / 8;
          // the pipe's rim at four points round it, so a falling tube's width counts
          for (const [dx, dz] of [[0, 0], [p.r, 0], [-p.r, 0], [0, p.r], [0, -p.r]] as const) {
            pipePoint(p, p.x + dx, y, p.z + dz, t, out);
            checked++;
            expect(channels.intrusion(out[0], out[1], out[2]), `pipe ${p.index} at ${t.toFixed(1)} s, height ${k}`).toBeNull();
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(50_000);
  });

  it('the shards start on the break ring, wait for their pipe, and shrink to nothing as they fall into the sea', () => {
    const shards = high.plan.shards;
    expect(shards.length).toBeGreaterThan(pipes().length * 4 - 1);
    const out: [number, number, number] = [0, 0, 0];
    for (const sh of shards) {
      const p = pipes()[sh.pipe]!;
      // on the ring: a pipe radius from the axis, within a radius of the break
      expect(Math.hypot(sh.c[0] - p.x, sh.c[2] - p.z), `shard of pipe ${sh.pipe}`).toBeCloseTo(p.r, 6);
      expect(Math.abs(sh.c[1] - p.breakY)).toBeLessThanOrEqual(p.r / 2 + 1e-9);
      expect(sh.tBreak).toBe(p.tBreak);
      // before the break it is nothing; just after, something; the sea takes it
      expect(shardScale(sh, sh.tBreak - 0.01)).toBe(0);
      expect(shardScale(sh, sh.tBreak + 0.3)).toBeGreaterThan(0.9);
      expect(shardScale(sh, sh.tBreak + 60)).toBe(0);
      // under gravity, from where it was thrown
      shardCentre(sh, sh.tBreak + 1, out);
      expect(out[1]).toBeCloseTo(sh.c[1] + sh.v[1] - 0.5 * ORGAN_GRAVITY, 9);
      expect(Math.hypot(sh.v[0], sh.v[2])).toBeLessThanOrEqual(16);
      expect(sh.v[1]).toBeGreaterThan(0);
      expect(sh.size).toBeGreaterThan(0.6);
      expect(sh.size).toBeLessThan(2);
      expect(Math.hypot(...sh.axis)).toBeCloseTo(1, 9);
      // it shrinks smoothly: never more than a fifth of its size per sim tick
      let previous = 1;
      for (let t = sh.tBreak + 0.3; t < sh.tBreak + 9; t += 1 / 120) {
        const s = shardScale(sh, t);
        expect(previous - s, `shard of pipe ${sh.pipe}`).toBeLessThan(0.2);
        previous = s;
      }
    }
  });

  it('no shard is ever in a channel below 24 m, whole flight (independent check)', () => {
    const out: [number, number, number] = [0, 0, 0];
    let checked = 0;
    for (const sh of high.plan.shards) {
      for (let t = sh.tBreak; t <= sh.tBreak + ORGAN_SHARD_CHECK_S; t += 0.1) {
        shardCentre(sh, t, out);
        if (out[1] < ORGAN_SHARD_SINK_Y[0]) break;
        checked++;
        expect(channels.intrusion(out[0], out[1], out[2]), `shard of pipe ${sh.pipe} at ${t.toFixed(1)}`).toBeNull();
      }
    }
    expect(checked).toBeGreaterThan(5_000);
  });

  it('the geometry of the shards is the plan: three corners each, the flight of each in its attributes', () => {
    const g = shardGeometry(high.plan.shards)!;
    const a0 = g.getAttribute('aShard0');
    const a1 = g.getAttribute('aShard1');
    expect(g.getAttribute('position').count).toBe(high.plan.shards.length * 3);
    const pos = g.getAttribute('position');
    const corner = g.getAttribute('aShardCorner');
    high.plan.shards.forEach((sh, i) => {
      for (let k = 0; k < 3; k++) {
        const v = i * 3 + k;
        [a0.getX(v), a0.getY(v), a0.getZ(v), a0.getW(v)].forEach((value, n) => expect(value).toBeCloseTo([...sh.c, sh.tBreak][n]!, 2));
        expect(a1.getW(v)).toBeCloseTo(sh.size, 4);
        // at rest it lies where it starts: on the break ring, the corner scaled by its size about the centre
        expect(pos.getX(v)).toBeCloseTo(sh.c[0] + sh.corners[k]![0] * sh.size, 2);
        expect(pos.getY(v)).toBeCloseTo(sh.c[1] + sh.corners[k]![1] * sh.size, 2);
        expect(corner.getY(v)).toBeCloseTo(sh.corners[k]![1], 5);
      }
    });
  });
});

// ───────────────────────────── 4. nothing of the room shows before The Drop, except the organ ─────────────────────────────

describe('what is on screen before The Drop has landed', () => {
  function gated(): { parts: ReturnType<typeof createBuildContext>; meshes: THREE.Mesh[]; clock: { value: number }; front: { value: number } } {
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    const shared = synShared(parts.ctx);
    const room = roomsOf(layout, spline).find((r) => r.key === 'organ')!;
    const cull = withRoomCulling(parts.ctx, () => buildOrganInterior(parts.ctx, shared, room), 420)!;
    roomGate(parts.ctx, room).watch(cull.objects);
    const facade = cull.objects.find((o) => o.name === 'syn:room:organ:facade')!;
    return { parts, meshes: cull.objects, clock: facade.userData.clock, front: facade.userData.front };
  }
  const camera = new THREE.PerspectiveCamera();
  const step = (g: ReturnType<typeof gated>, time: number, world: WorldState | null): void => {
    g.parts.dynamics.forEach((d) => d.update(1 / 60, time, camera, world));
  };

  it('only the organ is drawn before the impact: every other mesh of the room is hidden, in a menu, armed and falling', () => {
    const g = gated();
    for (const [label, world] of [['no world', null], ['armed', worldWith(100, 0, -1)], ['falling', worldWith(100, 1, 104)]] as const) {
      step(g, 100, world);
      for (const m of g.meshes) expect(m.visible, `${m.name} (${label})`).toBe(m.userData.alwaysVisible === true);
    }
    expect(g.meshes.filter((m) => m.userData.alwaysVisible === true).map((m) => m.name)).toEqual(['syn:room:organ:facade']);
    g.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the whole room is drawn from the impact on, and stays drawn', () => {
    const g = gated();
    step(g, 104, worldWith(104, 2, 104));
    for (const m of g.meshes) expect(m.visible, m.name).toBe(true);
    step(g, 130, worldWith(130, 2, 104));
    for (const m of g.meshes) expect(m.visible, m.name).toBe(true);
    g.parts.dynamics.forEach((d) => d.dispose());
  });

  it('a boat that joins late, or a world reloaded after the drop, sees the end state at once', () => {
    const g = gated();
    step(g, 500, worldWith(500, 2, 100));
    expect(g.clock.value).toBe(400);
    for (const p of high.plan.pipes) expect(pipeAngle(p, g.clock.value)).toBeGreaterThan(0);
    expect(organReveal(g.front.value, high.facts.shellS1 + ORGAN_REVEAL_FEATHER_M)).toBe(1);
    g.parts.dynamics.forEach((d) => d.dispose());
  });

  it('the clock reads the catastrophe: -1 before the impact and in a menu, then seconds since it; never negative once it has landed', () => {
    const drop = high.facts.catastrophe;
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(organClock(null, drop)).toBe(-1);
    expect(organClock(worldWith(50, 0, -1), drop)).toBe(-1);
    expect(organClock(worldWith(50, 1, 54), drop)).toBe(-1);
    expect(organClock(worldWith(54, 2, 54), drop)).toBe(0);
    expect(organClock(worldWith(56.5, 2, 54), drop)).toBeCloseTo(2.5, 12);
    expect(organClock(worldWith(53.9999, 2, 54), drop)).toBe(0);
    // another catastrophe's phase does not move it
    const world = worldWith(70, 0, -1);
    world.catastrophes[1 - drop === 0 ? 1 : 0]!.phase = 2;
    expect(organClock(world, drop)).toBe(-1);
    expect(organClock(worldWith(70, 2, 54), -1)).toBe(-1);
  });

  it('the dynamic part writes the clock and the front once a frame, and they follow the world', () => {
    const g = gated();
    step(g, 10, null);
    expect(g.clock.value).toBe(-1);
    expect(g.front.value).toBe(organFront(-1));
    step(g, 50, worldWith(52.5, 2, 50));
    expect(g.clock.value).toBeCloseTo(2.5, 12);
    expect(g.front.value).toBeCloseTo(ORGAN_REVEAL_FROM_S + ORGAN_REVEAL_MPS * 2.5, 9);
    g.parts.dynamics.forEach((d) => d.dispose());
  });
});

// ───────────────────────────── 5. the unfurl ─────────────────────────────

describe('the unfurl of the trunk', () => {
  it('nothing is open before the impact, anywhere on the route', () => {
    for (let s = 0; s <= high.facts.length; s += 5) expect(organReveal(organFront(-1), s), `s ${s}`).toBe(0);
    expect(organFront(-1)).toBeLessThanOrEqual(ORGAN_REVEAL_FROM_S - ORGAN_REVEAL_FEATHER_M);
  });

  it('opens along the route behind a front, smoothly, mouth first, and never closes again', () => {
    for (let s = 0; s <= high.facts.length; s += 9) {
      let previous = 0;
      for (let front = -20; front <= high.facts.length + 40; front += 0.5) {
        const k = organReveal(front, s);
        expect(k).toBeGreaterThanOrEqual(previous - 1e-12);
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThanOrEqual(1);
        previous = k;
      }
      expect(organReveal(s, s)).toBe(0);
      expect(organReveal(s + ORGAN_REVEAL_FEATHER_M, s)).toBe(1);
    }
    // a vertex further down the route opens later
    expect(organReveal(60, 100)).toBeLessThan(organReveal(60, 20));
    // the mouth is open within a second, the whole trunk in about 3 s
    expect(organReveal(organFront(1), high.facts.shellS0 + 20)).toBe(1);
    expect(organReveal(organFront(3), high.facts.shellS1)).toBe(1);
  });

  it('the front outruns any boat that can enter the mouth (200 knots, 0.15 s after the impact at the earliest), so no part is half open around one', () => {
    const KNOT = 0.514444;
    expect(ORGAN_REVEAL_MPS).toBeGreaterThan(200 * KNOT);
    // the ramp appears with the impact and its lip is 15 m from the ledge: a boat is at the ledge 0.15 s later at the soonest
    const ENTER_S = 0.15;
    for (let t = ENTER_S; t < 4; t += 0.05) {
      const boat = ORGAN_REVEAL_FROM_S + 200 * KNOT * (t - ENTER_S);
      expect(organReveal(organFront(t), boat), `at ${t.toFixed(2)} s`).toBe(1);
    }
    // while the unfurl itself takes under 3 s from the mouth to the corridor, so it can be seen
    expect(high.facts.shellS1 / ORGAN_REVEAL_MPS).toBeLessThan(3);
    expect(high.facts.shellS1 / ORGAN_REVEAL_MPS).toBeGreaterThan(1.5);
  });

  it('both parts of the trunk unfurl: every vertex carries its collapse point, a point on the route\'s centre line 12 m above its water', () => {
    for (const name of ['syn:room:organ:trunk', 'syn:room:organ:neon']) {
      const g = mesh(name).geometry;
      const centre = g.getAttribute('aCentre');
      expect(centre, name).toBeDefined();
      expect(centre.count, name).toBe(g.getAttribute('position').count);
      const q = createTrackSample();
      const sOf = g.getAttribute('aShell') ? (i: number): number => g.getAttribute('aShell').getY(i) : (i: number): number => g.getAttribute('aNeon').getX(i);
      for (let i = 0; i < centre.count; i += Math.max(1, Math.floor(centre.count / 60))) {
        spline.sampleAt(high.room.branch, sOf(i), 0, q);
        expect(centre.getX(i), `${name} ${i}`).toBeCloseTo(q.cx, 2);
        expect(centre.getZ(i), `${name} ${i}`).toBeCloseTo(q.cz, 2);
        expect(centre.getY(i) - q.cy, `${name} ${i}`).toBeCloseTo(12, 2);
      }
    }
  });
});

// ───────────────────────────── 6. the trunk ─────────────────────────────

describe('the trunk: the broken pipe, the viaduct over the Bell Tower, the plunge', () => {
  const TRUNK = 'syn:room:organ:trunk';

  /** Vertices of the trunk shell between route distances s0 and s1: [u (m, + right), height over the centre water, s]. */
  function shellBetween(s0: number, s1: number): Array<[number, number, number, number]> {
    const m = mesh(TRUNK);
    const aShell = m.geometry.getAttribute('aShell');
    const out: Array<[number, number, number, number]> = [];
    for (let i = 0; i < aShell.count; i++) {
      const s = aShell.getY(i);
      if (s < s0 || s > s1) continue;
      const a = across(high.room.branch, s, vertex(m, i));
      out.push([a.u, a.dh - a.u * a.bank, s, a.hw]);
    }
    return out;
  }

  it('is one ribbed shell, and one neon mesh: a lit rim along both water edges of the whole route, and neon ribs', () => {
    expect(mesh(TRUNK).geometry.getAttribute('aShell')).toBeDefined();
    expect(triangles(mesh(TRUNK))).toBeGreaterThan(1000);
    // the rims, both edges: their vertices stand on both sides of the water, over the whole route
    const neon = mesh('syn:room:organ:neon');
    const rims = neonOf(NEON_KIND.rim);
    expect(rims.length).toBeGreaterThan(200);
    let left = 0;
    let right = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const aNeon = neon.geometry.getAttribute('aNeon');
    for (const i of rims) {
      const a = across(high.room.branch, aNeon.getX(i), vertex(neon, i));
      if (a.u < -a.hw) left++;
      else if (a.u > a.hw) right++;
      lo = Math.min(lo, aNeon.getX(i));
      hi = Math.max(hi, aNeon.getX(i));
    }
    expect(left).toBeGreaterThan(40);
    expect(right).toBeGreaterThan(30); // (no rim where the right edge of the mouth is over the nave's own water)
    expect(lo).toBeLessThan(40);
    expect(hi).toBeGreaterThan(high.facts.length - 60);
    // the ribs of the three stretches: one every 64 m of each (the kit's rhythm)
    expect(neonOf(NEON_KIND.rib).length).toBeGreaterThanOrEqual(12 * 2);
    // every vertex of the neon mesh has a kind of the four
    const aKind = neon.geometry.getAttribute('aKind');
    for (let i = 0; i < aKind.count; i++) expect([0, 1, 2, 3]).toContain(aKind.getX(i));
  });

  it('every ceiling is 24 m or more over the water of the route, everywhere, at rest and unfurled', () => {
    let lowest = Infinity;
    for (const [u, over, , hw] of shellBetween(0, high.facts.length)) {
      if (Math.abs(u) <= hw && over > 3) lowest = Math.min(lowest, over);
    }
    expect(lowest).toBeGreaterThanOrEqual(CLEAR_H);
  });

  it('the viaduct is the right half of the tube only: the left is open to the park and the tower below; the mouth and the plunge are whole', () => {
    const [v0, v1] = high.facts.viaduct;
    const range = (a: Array<[number, number, number, number]>): { min: number; max: number } => ({ min: Math.min(...a.map((p) => p[0])), max: Math.max(...a.map((p) => p[0])) });
    const viaduct = range(shellBetween(v0 + 1, v1 - 1));
    expect(viaduct.min).toBeGreaterThan(-1.5);
    expect(viaduct.max).toBeGreaterThan(10);
    const mouth = range(shellBetween(high.facts.shellS0, v0 - 1));
    const plunge = range(shellBetween(v1 + 1, high.facts.shellS1));
    for (const [name, side] of [['mouth', mouth], ['plunge', plunge]] as const) {
      expect(side.min, name).toBeLessThan(-10);
      expect(side.max, name).toBeGreaterThan(10);
    }
    // and it is over the Bell Tower: the apex of the route is inside the viaduct's stretch
    expect(high.facts.apexS).toBeGreaterThan(v0 - 10);
    expect(high.facts.apexS).toBeLessThan(v1);
  });

  it('runs from the fracture to the corridor, with something of every metre of it, and the profile opens like a funnel', () => {
    const all = shellBetween(0, high.facts.length);
    const lo = Math.min(...all.map((p) => p[2]));
    const hi = Math.max(...all.map((p) => p[2]));
    expect(lo).toBeGreaterThanOrEqual(high.facts.shellS0 - 1e-3);
    expect(hi).toBeLessThanOrEqual(high.facts.shellS1 + 1e-3);
    expect(lo).toBeLessThan(high.facts.shellS0 + 12);
    expect(hi).toBeGreaterThan(high.facts.shellS1 - 12);
    // no gap of 30 m or more anywhere along it (the shell is left out only where it would stand in another channel)
    const ss = [...new Set(all.map((p) => Math.round(p[2] * 10) / 10))].sort((a, b) => a - b);
    for (let i = 1; i < ss.length; i++) expect(ss[i]! - ss[i - 1]!, `gap after s ${ss[i - 1]}`).toBeLessThan(30);
    // the funnel
    const crown = (s: number): number => organProfile(high.facts, s).crownH!;
    expect(crown(high.facts.shellS0)).toBe(ORGAN_TRUNK.mouthCrownH);
    expect(crown(high.facts.shellS0 + ORGAN_TRUNK.rampM)).toBe(ORGAN_TRUNK.crownH);
    expect(crown(high.facts.shellS0 + 10)).toBeGreaterThan(ORGAN_TRUNK.mouthCrownH);
    expect(crown(high.facts.shellS0 + 10)).toBeLessThan(ORGAN_TRUNK.crownH);
    expect(crown(200)).toBe(ORGAN_TRUNK.crownH);
    expect(ORGAN_TRUNK.mouthCrownH).toBeGreaterThanOrEqual(CLEAR_H + 1);
  });

  it('plunges: the water of the last stretch falls at least 25 m, and the route there is the steepest of its length', () => {
    const q = createTrackSample();
    spline.sampleAt(high.room.branch, high.facts.viaduct[1], 0, q);
    const top = q.cy;
    spline.sampleAt(high.room.branch, high.facts.shellS1, 0, q);
    const bottom = q.cy;
    expect(top - bottom).toBeGreaterThan(25);
    let steepest = 0;
    let steepestAt = 0;
    for (let s = 0; s <= high.facts.length; s += 4) {
      spline.sampleAt(high.room.branch, s, 0, q);
      if (-q.ty > steepest) { steepest = -q.ty; steepestAt = s; }
    }
    expect(steepestAt).toBeGreaterThan(high.facts.viaduct[1]);
    expect(steepestAt).toBeLessThan(high.facts.shellS1);
  });
});

// ───────────────────────────── 7. the ragged end, the sigil, the notes ─────────────────────────────

describe('the broken end of the pipe, the lotus sigil over it, and the stray notes', () => {
  it('a ring of fangs at the start of the trunk, pointing back at the nave, 3-8 m long, clear of every channel', () => {
    const fangs = planTeeth(high.parts.ctx, high.shared, high.room, high.facts);
    expect(fangs.length).toBeGreaterThanOrEqual(5);
    const q = createTrackSample();
    spline.sampleAt(high.room.branch, high.facts.shellS0 + 1, 0, q);
    for (const f of fangs) {
      const back = (f.tip[0] - (f.a[0] + f.b[0]) / 2) * q.tx + (f.tip[1] - (f.a[1] + f.b[1]) / 2) * q.ty + (f.tip[2] - (f.a[2] + f.b[2]) / 2) * q.tz;
      expect(back, `fang ${f.k}`).toBeLessThan(-2.5);
      expect(Math.hypot(f.tip[0] - f.a[0], f.tip[1] - f.a[1], f.tip[2] - f.a[2]), `fang ${f.k}`).toBeLessThan(9.5);
      for (const p of [f.a, f.b, f.tip]) expect(channels.intrusion(p[0], p[1], p[2]), `fang ${f.k}`).toBeNull();
    }
    expect(neonOf(NEON_KIND.fang)).toHaveLength(fangs.length * 3);
  });

  it('the sigil is a ten-petal lotus with eight lit (petal 7 of the counter), 24 m or more over the water, facing back at the nave', () => {
    expect(organSigilLit(7)).toBe(8);
    expect(organSigilLit(0)).toBe(1);
    expect(organSigilLit(9)).toBe(10);
    expect(organSigilLit(99)).toBe(ORGAN_SIGIL_PETALS);
    const sigil = planSigil(high.parts.ctx, high.room, high.facts, 7);
    expect(sigil.petals).toHaveLength(ORGAN_SIGIL_PETALS);
    expect(sigil.petals.map((p) => p.lit)).toEqual([true, true, true, true, true, true, true, true, false, false]);
    const q = createTrackSample();
    spline.sampleAt(high.room.branch, sigil.s, 0, q);
    let lowest = Infinity;
    for (const petal of sigil.petals) for (const p of petal.points) lowest = Math.min(lowest, p[1] - q.cy);
    expect(lowest).toBeGreaterThanOrEqual(CLEAR_H);
    expect(Math.hypot(sigil.petals[2]!.points[2]![0] - sigil.centre[0], sigil.petals[2]!.points[2]![1] - sigil.centre[1], sigil.petals[2]!.points[2]![2] - sigil.centre[2])).toBeCloseTo(ORGAN_SIGIL_RADIUS_M, 6);
    // facing against the way the route runs
    expect(sigil.normal[0] * q.tx + sigil.normal[2] * q.tz).toBeLessThan(-0.9);
    expect(sigil.s).toBeLessThan(high.facts.shellS0);
    // clear of every channel, over the main's water too
    for (const petal of sigil.petals) for (const p of petal.points) expect(channels.intrusion(p[0], p[1], p[2])).toBeNull();
    // and it is the layout's petal that is lit
    expect(layout.branches[high.room.branch]!.secret!.petal).toBe(7);
    expect(neonOf(NEON_KIND.sigil)).toHaveLength(ORGAN_SIGIL_PETALS * 6);
    // eight lit petals and two dim: dimness 0 and 1 on the vertices, the lit ones brass and the dim ones cool
    const aNeon = mesh('syn:room:organ:neon').geometry.getAttribute('aNeon');
    const kinds = neonOf(NEON_KIND.sigil);
    expect(kinds.filter((i) => aNeon.getY(i) === 0)).toHaveLength(8 * 6);
    expect(kinds.filter((i) => aNeon.getY(i) === 1)).toHaveLength(2 * 6);
    expect(aNeon.getZ(kinds.find((i) => aNeon.getY(i) === 0)!)).toBeCloseTo(ORGAN_HUE, 5);
  });

  it('stray notes drift along the main\'s water for 140 m before the doorway and up the ledge to the fracture, one every 12 m', () => {
    const path = planNotes(high.parts.ctx, high.room, high.facts);
    expect(path.length).toBeGreaterThan(ORGAN_NOTE_LEAD_M);
    expect(organNoteCount(path)).toBe(Math.floor(path.length / SYN_PATTERNS.notes.periodM));
    expect(organNoteCount(path)).toBeGreaterThanOrEqual(12);
    const out: [number, number, number] = [0, 0, 0];
    organNotePoint(path, 0, out);
    // it starts on the main loop, left of its middle, before the doorway; it ends over the ledge of the route, at the fracture
    const q = createTrackSample();
    spline.sampleAt(0, high.room.door[0] - ORGAN_NOTE_LEAD_M, 0, q);
    expect(Math.hypot(out[0] - q.cx, out[2] - q.cz)).toBeLessThan(q.halfWidth);
    organNotePoint(path, path.length - 0.001, out);
    spline.sampleAt(high.room.branch, high.facts.shellS0, 0, q);
    expect(Math.hypot(out[0] - q.cx, out[2] - q.cz)).toBeLessThan(30);
    // it wraps, and a mote is drawn at 3 m over the water or so
    const a: [number, number, number] = [0, 0, 0];
    const b: [number, number, number] = [0, 0, 0];
    organNotePoint(path, 5, a);
    organNotePoint(path, 5 + path.length * 3, b);
    for (let k = 0; k < 3; k++) expect(a[k]).toBeCloseTo(b[k]!, 3);
    expect(ORGAN_NOTE_SPEED_MPS).toBeLessThan(15);
    expect(mesh('syn:room:organ:notes')).toBeInstanceOf(THREE.InstancedMesh);
    expect((mesh('syn:room:organ:notes') as THREE.InstancedMesh).count).toBe(organNoteCount(path));
  });
});

// ───────────────────────────── 8. the rules of the course ─────────────────────────────

describe('the rules of the course hold in the room', () => {
  it('nothing solid in any channel below 24 m over its water: every static mesh of the room, at rest and fully unfurled', () => {
    for (const [name, m] of high.meshes) {
      if ((m as THREE.InstancedMesh).isInstancedMesh) continue;
      const bad: string[] = [];
      forSurfacePoints(m.geometry, (x, y, z) => {
        const above = channels.intrusion(x, y, z);
        if (above !== null && bad.length < 3) bad.push(`${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
      expect(bad, name).toEqual([]);
    }
  });

  it('adds nothing that is a screen overlay, a filter, text or a warning, and nothing that strobes', () => {
    for (const [name, m] of high.meshes) {
      const material = m.material as THREE.Material;
      expect(name.startsWith('syn:room:organ:'), name).toBe(true);
      // (the rails use the kit's one rail material, shared with the other halls)
      expect(material.name.startsWith('syn:room:organ:') || material.name === 'syn:room:rail', `${name} material ${material.name}`).toBe(true);
      expect(m.frustumCulled || name === 'syn:room:organ:notes', `${name} is culled with the view`).toBe(true);
      expect(m.parent, `${name} is in the world`).toBe(high.parts.root);
      // an additive mesh is only the notes: tiny emitters
      if (material.transparent || material.blending !== THREE.NormalBlending) expect(name).toBe('syn:room:organ:notes');
    }
    const sources = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/organ.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources)).toHaveLength(1);
    for (const [file, source] of Object.entries(sources)) {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const forbidden of [
        /\buBeatImpulse\b/, /\bu(Bass|Mids|Highs|Bands)\b/, /\bSprite\b/, /\bCanvasTexture\b/, /\bTextGeometry\b/, /Math\.random/,
        /document\./, /innerHTML/, /\.camera\b/, /fullscreen/i, /\bfilter\b/i, /\boverlay\b/i, /strobe|flash\(/i, /console\./,
        /Discard\(/, /alphaTest/, /opacityNode/,
      ]) {
        expect(code, `${file} must not contain ${forbidden}`).not.toMatch(forbidden);
      }
      // a warning about the visuals is a string with these words in it
      expect(source, file).not.toMatch(/warning|photosensitiv|epilep|seizure/i);
    }
  });

  it('every pattern the room repeats is registered and safe at the course\'s top speed', () => {
    for (const spec of [
      SYN_PATTERNS.pipeBands, SYN_PATTERNS.roomRibs, SYN_PATTERNS.roomRims, SYN_PATTERNS.notes, SYN_PATTERNS.monolithFaces,
      SYN_PATTERNS.monolithCaps, SYN_PATTERNS.lampRow,
    ]) expect(patternIsSafe(spec), spec.name).toBe(true);
    // the trunk's bands are the registered 64 m rhythm, slow enough for any contrast
    expect(patternHz(SYN_PATTERNS.pipeBands)).toBeLessThanOrEqual(2);
    // the tiny emitters (collars, mouths, notes) are small and thin
    for (const spec of [SYN_PATTERNS.monolithCaps, SYN_PATTERNS.lampRow, SYN_PATTERNS.notes]) expect(spec.area).toBeLessThanOrEqual(0.02);
  });

  it('the paint is never darker than the river: the kit\'s brightness floor, lifted to the share of the wall ceiling', () => {
    const sources = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/organ.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(sources)[0] as string;
    expect(source).toMatch(/T\.max\(painted, floor\)/);
    expect(source).toMatch(/mul\(ROOM_FLOOR_SHARE\)/);
  });

  it('is a function of one clock: the colour of the organ and of the shards never reads it, only their positions do', () => {
    const sources = import.meta.glob('../src/tracks/scenery/synesthesia/interiors/organ.ts', { query: '?raw', import: 'default', eager: true });
    const source = Object.values(sources)[0] as string;
    const colorOf = (from: string, to: string): string => {
      const a = source.indexOf(from);
      const b = source.indexOf(to, a);
      expect(a, from).toBeGreaterThan(-1);
      expect(b, to).toBeGreaterThan(a);
      return source.slice(a, b);
    };
    for (const fn of [
      colorOf('function facadeMaterial', 'function shardMaterial'), colorOf('function shardMaterial', '// ─────────────────────────────'),
    ]) {
      const color = fn.slice(fn.indexOf('m.colorNode'));
      expect(color).not.toMatch(/\bclock\b/);
      expect(color).not.toMatch(/\btau\b/);
    }
  });
});

// ───────────────────────────── 9. the budget ─────────────────────────────

describe('the budget', () => {
  it('six meshes and a few thousand triangles at every quality, culled as one room', () => {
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
      expect(meshes, quality).toBe(ORGAN_MESHES.length);
      if (quality !== 'high') built.parts.dynamics.forEach((d) => d.dispose());
    }
    expect(counts.high!.tris).toBeLessThan(25_000);
    expect(counts.ultra!.tris).toBeLessThan(40_000);
    expect(counts.low!.tris).toBeLessThan(counts.high!.tris);
    expect(counts.medium!.tris).toBeLessThanOrEqual(counts.high!.tris);
    expect(counts.ultra!.tris).toBeGreaterThanOrEqual(counts.high!.tris);
  }, T);

  it('every mesh is registered with the room cull when the registry wraps the builder', () => {
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    const shared = synShared(parts.ctx);
    const room = roomsOf(layout, spline).find((r) => r.key === 'organ')!;
    const cull = withRoomCulling(parts.ctx, () => buildOrganInterior(parts.ctx, shared, room), 420);
    expect(cull).toBeTruthy();
    expect(cull!.objects.map((o) => o.name).sort()).toEqual([...ORGAN_MESHES].sort());
    expect(cull!.bounds.cullDist).toBe(420);
    expect(420).toBeGreaterThan(ROOM_CULL_M);
    // the sphere covers every mesh
    const centre = new THREE.Vector3(cull!.bounds.x, cull!.bounds.y, cull!.bounds.z);
    for (const o of cull!.objects) {
      // an instanced mesh (the notes) has its own sphere, over its instances
      const instanced = o as THREE.InstancedMesh;
      if (instanced.isInstancedMesh) instanced.computeBoundingSphere();
      else o.geometry.computeBoundingSphere();
      const sphere = instanced.isInstancedMesh ? instanced.boundingSphere! : o.geometry.boundingSphere!;
      expect(centre.distanceTo(sphere.center) - sphere.radius, o.name).toBeLessThanOrEqual(cull!.bounds.radius);
    }
    parts.dynamics.forEach((d) => d.dispose());
  });

  it('builds the same room twice (nothing random)', () => {
    const again = build('high');
    for (const name of ORGAN_MESHES) {
      const first = mesh(name).geometry.getAttribute('position').array as Float32Array;
      const second = again.meshes.get(name)!.geometry.getAttribute('position').array as Float32Array;
      expect(second.length, name).toBe(first.length);
      let same = true;
      for (let i = 0; i < first.length && same; i++) same = first[i] === second[i];
      expect(same, name).toBe(true);
    }
    expect(again.plan.pipes.map((p) => [p.x, p.z, p.topY, p.mode, p.tBreak])).toEqual(high.plan.pipes.map((p) => [p.x, p.z, p.topY, p.mode, p.tBreak]));
    again.parts.dynamics.forEach((d) => d.dispose());
  });

  it('plans the organ quickly, the same facts every time, and an empty plan builds no geometry', () => {
    const t0 = performance.now();
    planOrgan(high.parts.ctx, high.shared, high.room);
    expect(performance.now() - t0).toBeLessThan(2_000);
    const f = organFacts(high.parts.ctx, high.room);
    expect(f).toEqual(high.facts);
    expect(organGeometry({ pipes: [] })).toBeNull();
    expect(shardGeometry([])).toBeNull();
  });

  it('where no free ground can be found the organ is simply not built: the trunk, its neon and the notes still are', () => {
    const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
    const real = synShared(parts.ctx);
    // a clearance index in which every column is blocked
    const jammed: SynShared = { ...real, clear: Object.assign(Object.create(real.clear), { columnBlocked: () => true }) };
    const room = roomsOf(layout, spline).find((r) => r.key === 'organ')!;
    const plan = planOrgan(parts.ctx, jammed, room);
    expect(plan.pipes).toHaveLength(0);
    expect(plan.shards).toHaveLength(0);
    buildOrganInterior(parts.ctx, jammed, room);
    const names: string[] = [];
    parts.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) names.push(o.name);
    });
    expect(names.sort()).toEqual(['syn:room:organ:neon', 'syn:room:organ:notes', 'syn:room:organ:rails', 'syn:room:organ:trunk']);
    parts.dynamics.forEach((d) => d.dispose());
  });
});

// ───────────────────────────── 10. shaders ─────────────────────────────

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

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every material of the room builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    for (const m of high.meshes.values()) {
      const material = m.material as THREE.Material;
      if (!seen.has(material.name)) seen.set(material.name, m);
    }
    expect([...seen.keys()].sort()).toEqual([
      'syn:room:organ:facade', 'syn:room:organ:neon', 'syn:room:organ:notes', 'syn:room:organ:shards', 'syn:room:organ:trunk',
      'syn:room:rail',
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
