/**
 * THE TELLS: what a rider on the main loop sees of a hidden doorway 100 to 150 m before it (design 5.3: "every mouth is readable
 * at least 150 m before the commit point").
 *
 * The first rebuild's tells were all there, but small: a panel 9 m wide at the foot of a wall seen edge-on from 200 m is 30 pixels
 * of dark slab, a light stream hugging the edge of a ribbon reads as one more neon line, and a heart that hangs 33 m over the
 * water is above the top of the frame from the lane that leads to it. A tell has to be (1) bigger than the clutter round it, (2) in
 * the part of the screen a rider looks at (ahead and a little to the side, up to 25 m over the water, not on the wall's face), and
 * (3) made of the language the course already speaks, so a rider who has learnt one reads the next.
 *
 * So each of the four doors whose tell was too small or not in view gets ONE big landmark that stands OFF the water, outside every
 * channel's clear volume, with its face turned back down the course toward the oncoming boat (sizes in TELL_SIZE):
 *
 *   A  THE WATCH      a pocket watch 32 m across, gold, hanging over the outer wall a little before the cracked panel. Its spiral dial is
 *                     the one painted on the panel, its hands stand at ten past ten, its crown and bow on top.
 *   D  THE LOOP       a Mobius band 28 m across, standing over the right edge of the ribbon where the doorway opens: gold on one rail,
 *                     magenta on the other, a cyan line down its middle, one half twist. It is the right rail of the ribbon, twisted
 *                     under, drawn where the rail does it.
 *   E  THE HEART      a gold heart outline 18 m wide with a ruby heart inside it, in front of the belly's own heart (ride/belly.ts, the
 *                     lumpy organ in the alcove of the right wall beside the ramp), a little farther from the lane than the organ so that no
 *                     part of it is over the water. It swells 7 % on the beat (geometry, never light): the heart that pumps the ramp.
 *   F  THE PEARL      a pearl in an armillary of three nacre hoops, 12 m across, hung 31 m over the membrane (the pearly lens across the
 *                     right of the Heart Chamber's lane), so that the membrane, a pale slab on a pale wall, is marked from the lane.
 *
 * ALL OF IT IS WORLD GEOMETRY: a neon tube is one mesh per tell (the kit's NeonTubes), steady (the only motion is the course's beat
 * swell of the neon, 0.9 to 1.1, and the heart's size), no overlay, no filter, no text. Nothing stands in any channel's clear volume
 * (every tube is checked with its radius and a margin, the place is searched for among candidates) and nothing appears on the
 * minimap or a counter: it is scenery, and a rider who does not look up never learns it is there. The rule of the fairness contract
 * holds: the room is as bright as the river (a tell is an emitter, never a dark object).
 *
 * `planTell` is pure (no scene): the tests read the place and the size back. `buildDoorTell` is what the registry
 * (interiors/index.ts) runs for every room after its own builder, so it is culled and gated with the room.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../../core/types';
import { courseBeat } from '../../../../rendering/trip/courseDmt';
import { T } from '../../../../rendering/vfx/tsl';
import type { BuildContext, TrackFrame } from '../../kit/types';
import type { SynShared, V3 } from '../synKit';
import type { RoomInfo } from './kit';
import { NeonTubes, clearPrefix, neonTubeMaterial } from './pearl';
import { HEART_H, bellyHeartPlan } from '../ride/belly';
import { panelOf } from './rabbit';

const TAU = Math.PI * 2;

/** Jewel hues in palette turns (palette.ts): magenta, azure, turquoise, gold, lilac. */
export const TELL_HUE = { magenta: 0.1, azure: 0.4, turquoise: 0.5, gold: 0.8, lilac: 0.85, ruby: 0.0 } as const;

/** Which rooms carry a tell on top of their own build. */
export const TELL_KEYS: readonly RoomInfo['key'][] = ['rabbit', 'underside', 'heart', 'pearl'];

/** The size of each tell, m: the radius of the watch and the loop, the width of the band, the width of the heart, the radius and height of the pearl. */
export const TELL_SIZE = { watchR: 16, loopR: 14, loopW: 9, heartW: 18, pearlR: 6, pearlHeight: 31 } as const;
/** The tubes of a tell are this thick for a radius of 8 m (the first sketch), scaled with the radius. */
const TUBE_PER_8M = 1;

/** A tube of a tell: points, radius at each point, hue. */
export interface TellTube { readonly path: readonly V3[]; readonly radii: readonly number[]; readonly hue: number }

/** A tell planned: its centre, its tubes, and the bounding radius round the centre. */
export interface TellPlan {
  readonly key: RoomInfo['key'];
  readonly centre: V3;
  /** Distance of its centre over the water of the branch it stands beside, m. */
  readonly height: number;
  /** The main-loop (or parent) distance and the branch it stands beside. */
  readonly branch: number;
  readonly s: number;
  readonly radius: number;
  readonly tubes: readonly TellTube[];
  /** For a tell that swells on the beat: how much of its size, 0 for a steady one. */
  readonly swell: number;
}

/** A vertical plane facing back down the course: `right` is horizontal across the course, `up` the world's, `along` the travel direction. */
export interface TellFrame { readonly origin: V3; readonly right: V3; readonly up: V3; readonly along: V3 }

function frameAt(ctx: BuildContext, branch: number, s: number, side: -1 | 0 | 1, out: number, h: number): TellFrame {
  const sample = createTrackSample();
  ctx.spline.sampleAt(branch, s, 0, sample);
  const f = ctx.frame(branch, s, side * (sample.halfWidth + out), h, {} as TrackFrame);
  const l = Math.hypot(f.tx, f.tz) || 1;
  return { origin: [f.x, f.y, f.z], right: [f.rx, 0, f.rz], up: [0, 1, 0], along: [f.tx / l, 0, f.tz / l] };
}

/** The point at (a across, b up, c along) of a frame. */
function at(fr: TellFrame, a: number, b: number, c = 0): V3 {
  return [
    fr.origin[0] + fr.right[0] * a + fr.up[0] * b + fr.along[0] * c,
    fr.origin[1] + fr.right[1] * a + fr.up[1] * b + fr.along[1] * c,
    fr.origin[2] + fr.right[2] * a + fr.up[2] * b + fr.along[2] * c,
  ];
}

const uniform = (n: number, r: number): number[] => new Array<number>(n).fill(r);

function circle(fr: TellFrame, ca: number, cb: number, r: number, n = 48, a0 = 0, a1 = TAU): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push(at(fr, ca + r * Math.cos(a), cb + r * Math.sin(a)));
  }
  return out;
}

const tube = (path: readonly V3[], radius: number, hue: number): TellTube => ({ path, radii: uniform(path.length, radius), hue });

/** True when every tube stands clear of every channel's volume (radius and a margin of room round it). */
export function tubesClear(shared: SynShared, tubes: readonly TellTube[], margin = 1.5): boolean {
  return tubes.every((t) => clearPrefix(shared, t.path, t.radii, margin) === t.path.length);
}

// ───────────────────────────── A: the watch ─────────────────────────────

/** A pocket watch standing in the plane of `fr`, centred on it: the case, the dial, its spiral, the hands, the crown and the bow. */
export function watchTubes(fr: TellFrame, r = TELL_SIZE.watchR): TellTube[] {
  const tubes: TellTube[] = [];
  const k = (r / 8) * TUBE_PER_8M;
  tubes.push(tube(circle(fr, 0, 0, r, 64), 0.85 * k, TELL_HUE.gold));
  tubes.push(tube(circle(fr, 0, 0, r * 0.86, 56), 0.4 * k, TELL_HUE.azure));
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    const big = k % 3 === 0;
    tubes.push(tube([at(fr, Math.cos(a) * r * (big ? 0.6 : 0.68), Math.sin(a) * r * (big ? 0.6 : 0.68)), at(fr, Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78)], (big ? 0.55 : 0.4) * k, TELL_HUE.gold));
  }
  // the spiral of the dial, two turns
  const spiral: V3[] = [];
  for (let i = 0; i <= 56; i++) {
    const t = i / 56;
    const a = t * TAU * 2;
    spiral.push(at(fr, Math.cos(a) * r * 0.5 * t, Math.sin(a) * r * 0.5 * t));
  }
  tubes.push(tube(spiral, 0.32 * k, TELL_HUE.azure));
  // the hands: ten past ten, the time the rabbit is late for
  for (const [deg, len, w] of [[160, 0.42, 0.6], [55, 0.7, 0.45]] as const) {
    const a = (deg * Math.PI) / 180;
    tubes.push(tube([at(fr, 0, 0), at(fr, Math.cos(a) * r * len, Math.sin(a) * r * len)], w * k, TELL_HUE.magenta));
  }
  // the crown, and the bow it hangs by
  tubes.push(tube([at(fr, 0, r), at(fr, 0, r + 1.8 * k)], 0.8 * k, TELL_HUE.gold));
  tubes.push(tube(circle(fr, 0, r + 3.4 * k, 1.7 * k, 24), 0.45 * k, TELL_HUE.gold));
  return tubes;
}

// ───────────────────────────── D: the loop ─────────────────────────────

/** The boundary of a Mobius band of radius `r` and width `w` standing in the plane of `fr`: two rails and a middle line, one half twist. */
export function loopTubes(fr: TellFrame, r = TELL_SIZE.loopR, w = TELL_SIZE.loopW): TellTube[] {
  const n = 72;
  const k = (r / 8) * TUBE_PER_8M;
  const rail = (sign: 1 | -1): V3[] => {
    const out: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const th = (i / n) * TAU;
      // the band's width direction turns half a revolution about the circle's tangent while it goes once round
      const wr = Math.cos(th / 2);
      const wa = Math.sin(th / 2);
      const across = Math.cos(th) * (r + sign * (w / 2) * wr);
      const up = Math.sin(th) * (r + sign * (w / 2) * wr);
      out.push(at(fr, across, up, sign * (w / 2) * wa));
    }
    return out;
  };
  const gold = rail(1);
  // the second rail goes on round from where the first stopped: one edge, drawn in two colours
  const magenta = rail(-1);
  const middle: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * TAU;
    middle.push(at(fr, Math.cos(th) * r, Math.sin(th) * r));
  }
  return [tube(gold, 0.75 * k, TELL_HUE.gold), tube(magenta, 0.75 * k, TELL_HUE.magenta), tube(middle, 0.45 * k, TELL_HUE.turquoise)];
}

// ───────────────────────────── E: the heart ─────────────────────────────

/** A heart outline `w` m wide in the plane of `fr` (the classic parametric heart), `scale` swelling it about its centre. */
export function heartTubes(fr: TellFrame, w = TELL_SIZE.heartW): TellTube[] {
  const k = w / 32;
  const outline: V3[] = [];
  const n = 72;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * TAU;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    outline.push(at(fr, x * k, (y + 2) * k));
  }
  const inner: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * TAU;
    const x = 16 * Math.pow(Math.sin(t), 3) * 0.62;
    const y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.62;
    inner.push(at(fr, x * k, (y + 2) * k - 0.8));
  }
  return [tube(outline, 0.95, TELL_HUE.gold), tube(inner, 0.5, TELL_HUE.ruby)];
}

// ───────────────────────────── F: the pearl ─────────────────────────────

/**
 * A pearl in its armillary: three orthogonal hoops of nacre round a small pearl, hung over the membrane. Round from every side, so it
 * reads from the lane of the Heart Chamber whatever the angle, and it sits above the 24 m the membrane's channel keeps clear.
 */
export function pearlTubes(fr: TellFrame, r = TELL_SIZE.pearlR): TellTube[] {
  const k = (r / 8) * TUBE_PER_8M;
  const flat: TellFrame = { origin: fr.origin, right: fr.right, up: fr.along, along: fr.up };
  const side: TellFrame = { origin: fr.origin, right: fr.along, up: fr.up, along: fr.right };
  const tubes: TellTube[] = [
    tube(circle(fr, 0, 0, r, 48), 0.9 * k, TELL_HUE.lilac),
    tube(circle(side, 0, 0, r, 48), 0.9 * k, TELL_HUE.turquoise),
    tube(circle(flat, 0, 0, r, 48), 0.9 * k, TELL_HUE.magenta),
  ];
  // the pearl itself: three small hoops
  for (const f of [fr, side, flat]) tubes.push(tube(circle(f, 0, 0, r * 0.3, 24), 0.55 * k, TELL_HUE.gold));
  return tubes;
}

// ───────────────────────────── placing ─────────────────────────────

interface Candidate { readonly back: number; readonly out: number; readonly h: number }

function search(
  ctx: BuildContext, shared: SynShared, key: RoomInfo['key'], branch: number, s0: number, side: -1 | 0 | 1,
  candidates: readonly Candidate[], make: (fr: TellFrame) => TellTube[], swell = 0,
): TellPlan | null {
  for (const c of candidates) {
    const s = s0 - c.back;
    const fr = frameAt(ctx, branch, s, side, c.out, c.h);
    const tubes = make(fr);
    if (!tubesClear(shared, tubes)) continue;
    let radius = 0;
    for (const t of tubes) for (const p of t.path) radius = Math.max(radius, Math.hypot(p[0] - fr.origin[0], p[1] - fr.origin[1], p[2] - fr.origin[2]));
    return { key, centre: fr.origin, height: c.h, branch, s, radius, tubes, swell };
  }
  return null;
}

const grid = (backs: readonly number[], outs: readonly number[], hs: readonly number[]): Candidate[] =>
  backs.flatMap((back) => outs.flatMap((out) => hs.map((h) => ({ back, out, h }))));

/**
 * Where, and of what, the tell of `room` is: the first candidate place whose tubes all stand clear of every channel, nearest the
 * doorway and lowest first. null for a room without a tell, or when no candidate is clear (a layout that crowds the doorway).
 */
export function planTell(ctx: BuildContext, shared: SynShared, room: RoomInfo): TellPlan | null {
  const [d0, d1, side] = room.door;
  switch (room.key) {
    case 'rabbit': {
      const panel = panelOf(ctx, room);
      // the watch hangs beside the panel, a little before it, outside the wall
      return search(ctx, shared, 'rabbit', room.parent, panel?.s ?? (d0 + d1) / 2, side, grid([30, 50, 75], [18, 28, 40, 54], [26, 34, 42]), (fr) => watchTubes(fr));
    }
    case 'underside':
      return search(ctx, shared, 'underside', room.parent, d0, side, grid([10, 30, 55], [16, 24, 34, 46], [20, 28, 36]), (fr) => loopTubes(fr));
    case 'heart': {
      // the belly's heart (ride/belly.ts) stands in an alcove of the right wall beside the ramp: the outline frames it from in front of it,
      // a little farther out than the organ so that no part of it is over the lane
      const hp = bellyHeartPlan(ctx);
      const out = hp.u - hp.halfWidth;
      return search(ctx, shared, 'heart', room.parent, hp.s, side, [14, 20, 10, 26].flatMap((back) => [4, 8, 12].flatMap((du) => [2, 5, 8].map((dh) => ({ back, out: out + du, h: HEART_H + dh })))), (fr) => heartTubes(fr), 0.07);
    }
    case 'pearl': {
      // over the membrane: the pearly lens (a masonry smashable) stands across the right of the Heart Chamber's lane, on its own branch
      const membrane = ctx.layout.destructibles.find((d) => d.branch === room.parent && d.kind === 'masonry')
        ?? ctx.layout.destructibles.find((d) => d.branch === room.branch);
      if (!membrane) return null;
      const branch = membrane.branch;
      // straight over it, then a little to either side and higher
      for (const [du, h] of [[0, TELL_SIZE.pearlHeight], [-4, TELL_SIZE.pearlHeight], [4, TELL_SIZE.pearlHeight], [0, TELL_SIZE.pearlHeight + 6], [-6, TELL_SIZE.pearlHeight + 6]] as const) {
        const f = ctx.frame(branch, membrane.s, membrane.u + du, h, {} as TrackFrame);
        const l = Math.hypot(f.tx, f.tz) || 1;
        const fr: TellFrame = { origin: [f.x, f.y, f.z], right: [f.rx, 0, f.rz], up: [0, 1, 0], along: [f.tx / l, 0, f.tz / l] };
        const tubes = pearlTubes(fr);
        if (!tubesClear(shared, tubes)) continue;
        return { key: 'pearl', centre: fr.origin, height: h, branch, s: membrane.s, radius: TELL_SIZE.pearlR * 1.01, tubes, swell: 0 };
      }
      return null;
    }
    default:
      return null;
  }
}

const materials = new WeakMap<SynShared, THREE.Material>();

function tellMaterial(shared: SynShared): THREE.Material {
  let m = materials.get(shared);
  if (!m) materials.set(shared, (m = shared.own(neonTubeMaterial(shared, 'syn:room:tell'))));
  return m;
}

/** The mesh of a planned tell: all its tubes in one geometry. null when there is nothing to draw. */
export function tellGeometry(plan: TellPlan): THREE.BufferGeometry | null {
  const tubes = new NeonTubes();
  for (const t of plan.tubes) tubes.add(t.path, t.radii, t.hue);
  return tubes.build();
}


/** A tell that swells on the beat: every vertex moves from the centre by up to `swell` of its distance (geometry only, never light). */
function swellMaterial(shared: SynShared, plan: TellPlan): THREE.Material {
  const m = shared.own(neonTubeMaterial(shared, 'syn:room:tell:beat'));
  const c = T.vec3(plan.centre[0], plan.centre[1], plan.centre[2]);
  (m as THREE.MeshBasicNodeMaterial).positionNode = T.positionLocal.sub(c).mul(courseBeat(shared.trip).mul(plan.swell).add(1)).add(c);
  return m;
}

/** What the registry runs after a room's own builder: the room's tell as one mesh (`syn:room:<key>:tell`), when it has one. */
export function buildDoorTell(ctx: BuildContext, shared: SynShared, room: RoomInfo): TellPlan | null {
  if (!TELL_KEYS.includes(room.key)) return null;
  const plan = planTell(ctx, shared, room);
  if (!plan) return null;
  const geometry = tellGeometry(plan);
  if (!geometry) return null;
  const mesh = shared.addMesh(ctx, new THREE.Mesh(geometry, plan.swell > 0 ? swellMaterial(shared, plan) : tellMaterial(shared)), `syn:room:${room.key}:tell`);
  mesh.userData.tell = plan.key;
  return plan;
}
