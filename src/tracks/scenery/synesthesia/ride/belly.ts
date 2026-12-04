/**
 * SWALLOWED: THE WHALE'S BELLY (ride 8, s 2601-2841): a main-line set piece (part 22).
 *
 * Through the jaws (RIDE_LANDMARKS.whaleJaws s 2605, the jaws curtain is neon/curtains.ts), down a ribbed gullet, then the belly
 * opens: 76 m wide (half width 38), a ribcage dome 30 m up, a HEART on the right wall that pumps the bass ramp
 * (RIDE_LANDMARKS.heartRamp s 2708.5, u +24.5) and, a little farther on, the mouth of the Heart Chamber behind a rib (s 2735-2790,
 * secret E: interiors/heart.ts draws the room and the rib). Past the dome the roof opens into the blowhole and the river slides out
 * (RIDE_LANDMARKS.blowhole s 2841; the soft landing zone 2808-2910 and the rose window are not this file's).
 *
 * WHAT IS BUILT: THREE DRAWS (the budget counts every draw a camera can see: three set pieces side by side must stay few)
 *  - THE SHELL, one mesh: the kit's ribbed hall (interiors/kit shellGeometry on mainTarget), built as two halves so that the right wall
 *    can step back into an ALCOVE for the heart (s 2688-2724 fully, 17.5 m deeper, tapering in and out over 14 m), the two merged. The
 *    gullet is a rounder, lower arch (crown 27 m over the water), the belly a boxier dome (crown 30 m), and over the last stretch the
 *    roof opens (closure 0.4). Every ceiling is 24 m or more over the local water on every station (the kit guarantees it). The shell
 *    wears its own paint (bellyShellMaterial): two DMT patterns in 64 m rings in the warm family of hues (magenta through crimson to
 *    orange: hallShellMaterial folds every hue the patterns ask for into it), with the WHALE'S RIBS as
 *    faint bands every 24 m, tone on tone: the registered pattern SYN_PATTERNS.roomShell (24 m, contrast 0.09), so a boat racing down
 *    the gullet sees a ribcage that never flickers. The kit leaves out every quad that would touch the clear volume of another channel, so
 *    the Heart Chamber's doorway opens exactly where its water passes. The edges of the water are marked by edges.ts (cyan on the left,
 *    hot pink on the right, along the whole lap), so the kit's own lit rims are not added: they would double them.
 *  - THE NEON TUBES, one mesh: a ring round the hall every 64 m (SYN_PATTERNS.roomRibs: the kit's own ribs are moved in from the shell and
 *    on a steep bank dip under the 24 m rule between two vertices, so the set pieces draw rings ON the shell's own section: planRings) and
 *    the ARTERIES: three tubes climb from the heart up the back of the alcove, over the right shoulder of the dome and run along it,
 *    forward and back, in long lazy curves. They run WITH the travel and never repeat across it, so nothing in them can flicker
 *    (the rule: a rhythm shorter than 50 m must be faint or tiny).
 *  - THE HEART (bellyHeartPlan), one mesh: a 12 m lumpy organ in the alcove of the right wall beside the ramp, its nearest point 1.5 m
 *    outside the water's edge at full pump. It PUMPS with the ramp: each of the four steps of the climb (beats 5 to 8 of the 16-beat
 *    phrase) swells it, it stays swollen while the ramp stands and falls with it, and every kick adds a small beat of its own. Only
 *    its SIZE moves (a vertex push in the shader), never its light.
 *  - THREE LAMPS in the flesh colours light the water and the boat (the pool lights the nearest few).
 *
 * THE RULES. Nothing solid is in any channel below 24 m over its water: the heart is placed by the layout's numbers and every
 * artery stops at the first point the clearance index says would touch a channel. Nothing is a screen effect, nothing strobes
 * (only the course's own beat swell moves, as geometry), and there is no text. The hall is at least as bright as the river (the
 * kit's floor, ROOM_FLOOR_SHARE).
 *
 * SHARED WITH tower.ts AND crypt.ts (the three set pieces of zone 3): the tube builder, its material, the rings, sectionHeightAt,
 * clearPrefix and the paint floor. They live here, in the first of the three, so the other two import only from their neighbour in the lap.
 *
 * CONTRACT with ride/index.ts: export `buildSynBelly`, a SceneryModule (ctx) => void, and keep the name. The registry culls
 * everything it adds to ctx.root by distance as one piece (360 m from its bounding sphere).
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PHRASE_BEATS } from '../../../../core/beatClock';
import { lerp, smoothstep } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import type { DmtPatternId } from '../../../../rendering/trip/dmt/patterns';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule } from '../../kit/types';
import {
  ROOM_FLOOR_SHARE, ROOM_PROFILE, mainTarget, roomSection, shellGeometry, type RoomProfile, type RoomSection,
} from '../interiors/kit';
import {
  SYN, SYN_PATTERNS, courseMotion, depthHaze, neonNode, opaqueMaterial, synShared, trackPoint, type CourseMotion,
  type SynShared, type V3,
} from '../synKit';

const TAU = Math.PI * 2;

// ───────────────────────────── 1. shared by the three set pieces of zone 3 ─────────────────────────────

/** How far from every channel's footprint a solid of these pieces keeps (m), beyond its own radius. */
export const PIECE_MARGIN_M = 1.2;
/** Sides of a tube. */
const TUBE_SIDES = 6;

/**
 * Smooth neon tubes gathered into ONE geometry (one draw call): `aNeon` = [arc m, across -1..1, hue turns]. A tube is a path of
 * world points with a radius at each; the rings are carried along it by parallel transport, so they never twist.
 */
export class PieceTubes {
  private readonly pos: number[] = [];
  private readonly neon: number[] = [];
  private readonly index: number[] = [];
  private rings = 0;
  private added = 0;

  /** How many tubes were added. */
  get count(): number { return this.added; }

  /** Adds a tube along `path` with radius `radii[i]` at point i. A path of fewer than two points adds nothing. */
  add(path: readonly Readonly<V3>[], radii: readonly number[], hue: number): void {
    const n = path.length;
    if (n < 2) return;
    const tan: V3[] = [];
    for (let i = 0; i < n; i++) {
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(n - 1, i + 1)]!;
      const x = b[0] - a[0];
      const y = b[1] - a[1];
      const z = b[2] - a[2];
      const l = Math.hypot(x, y, z) || 1;
      tan.push([x / l, y / l, z / l]);
    }
    const t0 = tan[0]!;
    const ref: V3 = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let nx = ref[1] * t0[2] - ref[2] * t0[1];
    let ny = ref[2] * t0[0] - ref[0] * t0[2];
    let nz = ref[0] * t0[1] - ref[1] * t0[0];
    const first = this.rings;
    let arc = 0;
    for (let i = 0; i < n; i++) {
      const t = tan[i]!;
      const d = nx * t[0] + ny * t[1] + nz * t[2];
      nx -= t[0] * d;
      ny -= t[1] * d;
      nz -= t[2] * d;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      const bx = t[1] * nz - t[2] * ny;
      const by = t[2] * nx - t[0] * nz;
      const bz = t[0] * ny - t[1] * nx;
      const p = path[i]!;
      if (i > 0) {
        const q = path[i - 1]!;
        arc += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }
      const r = radii[i] ?? radii[radii.length - 1] ?? 0.3;
      for (let j = 0; j < TUBE_SIDES; j++) {
        const ang = (j / TUBE_SIDES) * TAU;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        this.pos.push(p[0] + (nx * c + bx * s) * r, p[1] + (ny * c + by * s) * r, p[2] + (nz * c + bz * s) * r);
        this.neon.push(arc, s, hue);
      }
      this.rings++;
    }
    for (let i = 0; i + 1 < n; i++) {
      for (let j = 0; j < TUBE_SIDES; j++) {
        const j1 = (j + 1) % TUBE_SIDES;
        const a = (first + i) * TUBE_SIDES + j;
        const b = (first + i) * TUBE_SIDES + j1;
        const c = (first + i + 1) * TUBE_SIDES + j;
        const d = (first + i + 1) * TUBE_SIDES + j1;
        this.index.push(a, c, b, b, c, d);
      }
    }
    this.added++;
  }

  /** The geometry of everything added; null when nothing was. */
  build(): THREE.BufferGeometry | null {
    if (this.index.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aNeon', new THREE.Float32BufferAttribute(this.neon, 3));
    g.setIndex(new THREE.BufferAttribute(this.pos.length / 3 < 65536 ? Uint16Array.from(this.index) : Uint32Array.from(this.index), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** How many leading points of a path stand clear of every channel's volume (each with its radius and `margin` m to spare). */
export function clearPrefix(shared: SynShared, path: readonly Readonly<V3>[], radii: readonly number[], margin = PIECE_MARGIN_M): number {
  let n = 0;
  while (n < path.length) {
    const p = path[n]!;
    const r = radii[n] ?? radii[radii.length - 1] ?? 0;
    // the tube's lowest point is what must stay out of every channel's 24 m, and its sides out of the footprint
    if (shared.clear.blocked(p[0], p[1] - r, p[2], margin + r)) break;
    n++;
  }
  return n;
}

/** A steady neon tube (a vein, a rune line): a jewel at its hue, gently swelling with the course's beat. */
export function pieceTubeMaterial(shared: SynShared, name: string): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial(name, true);
  const a: Node = T.attribute('aNeon', 'vec3'); // arc m, across -1..1, hue turns
  m.colorNode = T.Fn(() => {
    const strength = T.smoothstep(0.55, 1, T.abs(a.y)).oneMinus().mul(0.5).add(0.5);
    return T.vec4(neonNode(trip, a.z).mul(strength).mul(courseBeat(trip).mul(0.2).add(0.9)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The neon rings of a hall: the registered period (SYN_PATTERNS.roomRibs, 64 m: 1.95 Hz at 125 m/s) and the thickness of a ring's tube. */
export const RING_PERIOD_M = SYN_PATTERNS.roomRibs.periodM;
export const RING_RADIUS_M = 0.5;
/** How far a ring keeps from the clear volume of any channel that is not the hall's own (m): the kit's own rim margin. */
const RING_MARGIN_M = 1.5;

export interface RingSpec {
  s0: number;
  s1: number;
  /** The hall's profile at distance s on one side: the same function the shell is built with. */
  profile: (s: number, side: -1 | 1) => Partial<RoomProfile>;
  hue: number;
  /** How far each ring's hue turns from the one before it (default 0.173 turns, as the kit's own ribs). */
  hueStep?: number;
  /** Distance of the first ring after s0 (default half a period, as the kit's own ribs). */
  first?: number;
}

export interface Ring {
  s: number;
  /** The runs of the ring that stand clear of every other channel (a ring is cut where a doorway's water passes through it). */
  runs: V3[][];
  hue: number;
}

/**
 * Neon rings that hug a hall's shell, one every RING_PERIOD_M, as tubes ON the shell's own section: they follow the shell's vertices
 * exactly (so, like the shell, they have a vertex on each water edge and never dip under the 24 m rule between two of them: the
 * kit's own ribs are moved inward from the shell and can, on a steep bank, which is why the set pieces build their own). A hall whose
 * roof is open at a ring (closure under 0.99) gets no ring there. Cut at every point inside another channel's volume.
 */
export function planRings(ctx: BuildContext, shared: SynShared, room: { readonly branch: number }, spec: RingSpec): Ring[] {
  const segs = Math.max(8, Math.round(16 * ctx.q.detail));
  const q = createTrackSample();
  const rings: Ring[] = [];
  let k = 0;
  for (let s = spec.s0 + (spec.first ?? RING_PERIOD_M * 0.5); s < spec.s1 - 4; s += RING_PERIOD_M, k++) {
    const left = { ...ROOM_PROFILE, ...spec.profile(s, -1) };
    const right = { ...ROOM_PROFILE, ...spec.profile(s, 1) };
    if (Math.min(left.closure, right.closure) < 0.99) continue;
    ctx.spline.sampleAt(room.branch, s, 0, q);
    const l = roomSection(q.halfWidth, q.bankTan, left, segs).left.slice(3);
    const r = roomSection(q.halfWidth, q.bankTan, right, segs).right;
    const path: V3[] = [...l, ...r.slice(0, r.length - 3)].map((v) => [q.cx + q.rx * v.u, q.cy + v.h, q.cz + q.rz * v.u] as V3);
    const runs: V3[][] = [];
    let run: V3[] = [];
    for (const p of path) {
      // the tube's lowest point is what must stay out of every other channel's 24 m
    if (shared.clear.blockedByOthers(p[0], p[1] - RING_RADIUS_M, p[2], RING_MARGIN_M + RING_RADIUS_M, room.branch, s)) {
        if (run.length >= 3) runs.push(run);
        run = [];
      } else {
        run.push(p);
      }
    }
    if (run.length >= 3) runs.push(run);
    rings.push({ s, runs, hue: spec.hue + k * (spec.hueStep ?? 0.173) });
  }
  return rings;
}

/** Adds every ring's runs to `tubes`, which the piece builds once as one neon mesh with its other tubes. */
export function addRings(tubes: PieceTubes, rings: readonly Ring[]): void {
  for (const ring of rings) for (const run of ring.runs) tubes.add(run, [RING_RADIUS_M], ring.hue);
}

/** The darkest a hall's paint falls: the wall ceiling of the course tinted by `hue` (the kit's brightness floor, same numbers). */
export function pieceFloorNode(shared: SynShared, hue: Node): Node {
  const trip = shared.trip;
  return worldGradeNode(trip, dmtJewelNode(hue.add(trip.dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
}

// ───────────────────────────── 2. numbers ─────────────────────────────

/** The ride this piece dresses (s 2601-2841). */
const SWALLOWED = RIDE_RIDES.find((r) => r.id === 'swallowed')!;
/** The shell starts just inside the jaws and ends a few metres before the blowhole's landmark. */
export const BELLY_S0 = RIDE_LANDMARKS.whaleJaws.s + 3;
export const BELLY_S1 = RIDE_LANDMARKS.blowhole.s - 3;
/** Where the gullet opens into the belly: RIDE_LANDMARKS.bellyOpens, s 2690-2800. */
const OPENS = RIDE_LANDMARKS.bellyOpens;
/** Crown of the ceiling over the centre line: the gullet's lower arch and the belly's dome (design: "a ribcage dome 30 m up"). */
export const THROAT_CROWN_M = 27;
export const BELLY_CROWN_M = 30;
/** How much of the arch the last stretch keeps once the roof opens into the blowhole (1 is closed). */
export const ROOF_CLOSURE = 0.4;
/** The roof opens between these distances. */
export const ROOF_OPEN_S: readonly [s0: number, s1: number] = [OPENS.s1 + 4, BELLY_S1 - 6];
/** Hue of the hall in palette turns (a living crimson), of the heart and of its arteries. */
export const BELLY_HUE = 0.94;
export const HEART_HUE = 0.99;
/** The hue families, [centre, span] in palette turns: the hall's warm crimsons (magenta to orange), the heart's deep crimson. */
export const BELLY_FAMILY: readonly [number, number] = [0.99, 0.3];
export const HEART_FAMILY: readonly [number, number] = [0.99, 0.12];
/** The rib relief: its period is the registered faint pattern's, its depth a share of the paint a little under that pattern's contrast. */
export const RIB_RELIEF_M = SYN_PATTERNS.roomShell.periodM;
export const RIB_RELIEF_DEPTH = 0.8 * SYN_PATTERNS.roomShell.contrast;
/** The paint alternates its two patterns every this many metres: the registered ring of the kit's ribs. */
const BAND_M = SYN_PATTERNS.roomRibs.periodM;
/** Metres per tile of the paint. */
const TILE_M = 15;

/** The heart's alcove: the right wall stands back by this much, over [s0, s1] fully and tapering over ALCOVE_TAPER_M on each side. */
export const ALCOVE_EXTRA_M = 17.5;
export const ALCOVE_FULL_S: readonly [s0: number, s1: number] = [RIDE_LANDMARKS.heartRamp.s - 19, RIDE_LANDMARKS.heartRamp.s + 17];
export const ALCOVE_TAPER_M = 14;

/** Share of the alcove at distance s: 0 outside it, 1 in it. */
export function alcoveShare(s: number): number {
  return smoothstep(ALCOVE_FULL_S[0] - ALCOVE_TAPER_M, ALCOVE_FULL_S[0], s)
    * (1 - smoothstep(ALCOVE_FULL_S[1], ALCOVE_FULL_S[1] + ALCOVE_TAPER_M, s));
}

/** The heart: a body of this radius (m, at rest), swelling by this share at full pump, standing `h` over the water of its place. */
export const HEART_RADIUS_M = 6.2;
export const HEART_SWELL = 0.1;
export const HEART_H = 13;
/** Its nearest point keeps this far (m) from the water's edge at full pump: past the channel's footprint, with room to spare. */
export const HEART_EDGE_KEEP_M = 1.5;
/** Lumps: how far the surface moves in or out of the ellipsoid, as a share of the radius. */
const HEART_LUMP = 0.11;

/** The pump of the heart as a function of the phrase beat: 0..1, the bass ramp's own climb (beatClock.rampLevel without its sag). */
export function bellyPumpLevel(phraseBeat: number): number {
  const b = ((phraseBeat % PHRASE_BEATS) + PHRASE_BEATS) % PHRASE_BEATS;
  if (b < 2) return 1 - smoothstep(0, 2, b);
  let climb = 0;
  for (const step of [5, 6, 7, 8]) climb += smoothstep(step, step + 0.3, b) / 4;
  return climb;
}

function pumpLevelNode(beat: Node): Node {
  const step = (k: number): Node => T.smoothstep(k, k + 0.3, beat).mul(0.25);
  const climb = step(5).add(step(6)).add(step(7)).add(step(8));
  return T.select(beat.lessThan(2), T.smoothstep(0, 2, beat).oneMinus(), climb);
}

/** The share of the heart's swell that is the ramp's (the rest is the kick). */
export const PUMP_RAMP_SHARE = 0.62;

// ───────────────────────────── 3. the hall: profile and paint ─────────────────────────────

/** The profile of the hall at distance s on one side (+1 right, -1 left): lower arch in the gullet, dome in the belly, open roof at the end. */
export function bellyProfile(s: number, side: -1 | 1): Partial<RoomProfile> {
  const throat = 1 - smoothstep(OPENS.s - 12, OPENS.s + 20, s);
  const roof = smoothstep(ROOF_OPEN_S[0], ROOF_OPEN_S[1], s);
  return {
    crownH: lerp(BELLY_CROWN_M, THROAT_CROWN_M, throat),
    spring: 0.62,
    squareness: lerp(2.9, 2.2, throat),
    closure: lerp(1, ROOF_CLOSURE, roof),
    wallGap: ROOM_PROFILE.wallGap + (side === 1 ? ALCOVE_EXTRA_M * alcoveShare(s) : 0),
  };
}

export interface HallPaint {
  /** Material name, `syn:...`. */
  name: string;
  /** The two DMT patterns of the alternating rings. */
  pattern: DmtPatternId;
  accent: DmtPatternId;
  /** The family of hues the paint keeps to, [centre, span] in palette turns: every hue the pattern asks for is folded into it. */
  family: readonly [centre: number, span: number];
  /** The hue (turns) the brightness floor is tinted by. */
  floorHue: number;
  /** The whale's ribs: a faint valley every RIB_RELIEF_M (the belly only). */
  ribs: boolean;
}

/**
 * The paint of a hall of the set pieces: the kit's shell paint (two DMT patterns in alternating rings of BAND_M, lifted to the
 * brightness floor, unlit), confined to a FAMILY of hues so that each hall has a colour of its own (the belly's crimsons, the crypt's
 * indigos) where the kit's own paint runs the whole wheel, and optionally with the whale's ribs on it. The geometry is the kit's
 * (attribute aShell = [arc m, s m, height 0..1, hue turns]). The ribs are VALLEYS between bones: every RIB_RELIEF_M the paint dips by
 * RIB_RELIEF_DEPTH (under the registered contrast of SYN_PATTERNS.roomShell), so a rib reads as bone standing proud; nothing in it
 * brightens past the course's ceilings.
 */
export function hallShellMaterial(shared: SynShared, motion: CourseMotion, spec: HallPaint): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial(spec.name, true);
  const a: Node = T.attribute('aShell', 'vec4');
  const dream = motion.dream(BAND_M);
  const family = T.vec2(spec.family[0], spec.family[1]);
  m.colorNode = T.Fn(() => {
    const along = a.y.sub(dream).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x.div(TILE_M), a.y.div(TILE_M))), motion.blur.div(TILE_M))
      .mul(WORLD_SOFTEN).toVar();
    const band = T.floor(along.div(BAND_M)).toVar();
    const hue = a.w.add(band.mul(0.137)).toVar();
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(T.mod(band, 2).lessThan(0.5), () => {
      signal.assign(dmtSignalNode(
        spec.pattern, T.vec2(a.x.div(TILE_M), along.div(TILE_M).add(dmt.a.x.mul(0.2))), px, dmt, trip.detail,
      ));
    }).Else(() => {
      signal.assign(dmtSignalNode(
        spec.accent, T.vec2(a.x.div(TILE_M).sub(dmt.a.x.mul(0.2)), along.div(TILE_M)), px, dmt, trip.detail,
      ));
      hue.addAssign(0.35);
    });
    const paint = courseColor(trip, signal, { hue, glow: 0.2, level: 0.95, palette: family });
    const lit = T.max(paint, pieceFloorNode(shared, T.float(spec.floorHue)));
    if (!spec.ribs) return T.vec4(depthHaze(shared, lit, 240, 700, 0.25), 1);
    // the ribs: a valley of the paint between two bones, fixed to the hall (not carried by the dream offset)
    const phase = T.fract(a.y.div(RIB_RELIEF_M));
    const valley = T.smoothstep(0.1, 0.26, phase).mul(T.smoothstep(0.5, 0.64, phase).oneMinus());
    const ribbed = lit.mul(valley.mul(RIB_RELIEF_DEPTH).oneMinus());
    return T.vec4(depthHaze(shared, ribbed, 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The belly's paint: phyllotaxis and truchet veins in the warm family (magenta through crimson to orange), with the whale's ribs. */
export function bellyShellMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  return hallShellMaterial(shared, motion, {
    name: 'syn:belly:shell', pattern: 'phyllotaxis', accent: 'truchet', family: BELLY_FAMILY, floorHue: BELLY_HUE, ribs: true,
  });
}

// ───────────────────────────── 4. the heart ─────────────────────────────

export interface HeartPlan {
  /** Distance along the main loop and lateral offset (+ right) of its middle, m. */
  s: number;
  u: number;
  /** World position of its middle. */
  centre: V3;
  /** Radius at rest, and the most any lump reaches at full pump (the number the placement keeps clear of the water), m. */
  radius: number;
  swollen: number;
  /** The water edge's half width at this s. */
  halfWidth: number;
}

/** Where the heart stands: in the alcove, beside the heart ramp, as near the water as HEART_EDGE_KEEP_M allows at full pump. */
export function bellyHeartPlan(ctx: BuildContext): HeartPlan {
  const s = RIDE_LANDMARKS.heartRamp.s;
  const sample = createTrackSample();
  ctx.spline.sampleAt(0, s, 0, sample);
  const hw = sample.halfWidth;
  const swollen = HEART_RADIUS_M * (1 + HEART_LUMP) * (1 + HEART_SWELL);
  const u = hw + HEART_EDGE_KEEP_M + swollen;
  const f = trackPoint(ctx, 0, s, u, HEART_H);
  return { s, u, centre: [f.x, f.y, f.z], radius: HEART_RADIUS_M, swollen, halfWidth: hw };
}

export interface HeartMesh {
  geometry: THREE.BufferGeometry;
  /** Furthest any vertex is from the middle at rest, and at full pump, m. */
  reach: number;
  reachSwollen: number;
}

/**
 * The heart's body: a lumpy ellipsoid, narrowing toward its apex, with a cleft between its two upper chambers, in world
 * coordinates around `plan.centre`. Every vertex carries `aPush`, the way it moves at full pump (outward, from the middle).
 */
export function heartGeometry(ctx: BuildContext, plan: HeartPlan): HeartMesh {
  const rng = ctx.rng('belly:heart');
  const phase = [rng() * TAU, rng() * TAU];
  const detail = Math.max(3, Math.round(10 * ctx.q.detail));
  const base = new THREE.IcosahedronGeometry(1, detail);
  const position = base.getAttribute('position');
  const pos = new Float32Array(position.count * 3);
  const push = new Float32Array(position.count * 3);
  const [cx, cy, cz] = plan.centre;
  let reach = 0;
  let reachSwollen = 0;
  for (let i = 0; i < position.count; i++) {
    const px = position.getX(i);
    const py = position.getY(i);
    const pz = position.getZ(i);
    // lumps over the body, a cleft on top, a narrowing apex below
    const lump = 1 + HEART_LUMP * (
      0.6 * Math.sin(3 * Math.atan2(pz, px) + 1.7 * py + phase[0]!) + 0.4 * Math.cos(4.2 * py + 2 * px + phase[1]!)
    );
    const cleft = py > 0.35 ? 1 - 0.14 * (1 - smoothstep(0, 0.32, Math.abs(px))) * smoothstep(0.35, 0.8, py) : 1;
    const taper = py < 0 ? 1 + 0.38 * py : 1;
    const r = plan.radius * lump * cleft;
    const x = px * r * taper;
    const y = py * r * 1.12;
    const z = pz * r * taper * 0.9;
    pos[i * 3] = cx + x;
    pos[i * 3 + 1] = cy + y;
    pos[i * 3 + 2] = cz + z;
    push[i * 3] = x * HEART_SWELL;
    push[i * 3 + 1] = y * HEART_SWELL;
    push[i * 3 + 2] = z * HEART_SWELL;
    reach = Math.max(reach, Math.hypot(x, y, z));
    reachSwollen = Math.max(reachSwollen, Math.hypot(x, y, z) * (1 + HEART_SWELL));
  }
  base.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPush', new THREE.BufferAttribute(push, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { geometry: g, reach, reachSwollen };
}

/**
 * The heart's skin: veins of a DMT pattern in the heart's crimson, on the accent ceiling (a small bright thing), swelling with
 * the pump: positions move by `aPush` times the pump (the ramp's level and a little kick), brightness never does.
 */
export function heartMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const trip = shared.trip;
  const dmt = trip.dmt;
  const m = opaqueMaterial('syn:belly:heart', true);
  const push: Node = T.attribute('aPush', 'vec3');
  const beat = T.fract(trip.uSongBeat.mul(1 / PHRASE_BEATS)).mul(PHRASE_BEATS);
  const pump = pumpLevelNode(beat).mul(PUMP_RAMP_SHARE).add(courseBeat(trip).mul(1 - PUMP_RAMP_SHARE));
  m.positionNode = T.positionLocal.add(push.mul(pump));
  m.colorNode = T.Fn(() => {
    const g: Node = T.positionGeometry;
    const p = T.vec2(g.x.add(g.z.mul(0.7)).div(5), g.y.div(5).sub(dmt.a.x.mul(0.15)));
    const px = T.max(dmtPixelNode(p), motion.blur.div(5)).mul(WORLD_SOFTEN).toVar();
    const signal = dmtSignalNode('truchet', p, px, dmt, trip.detail);
    const paint = courseColor(trip, signal, {
      hue: HEART_HUE, glow: 0.45, level: 1, surface: 'accent', palette: T.vec2(HEART_FAMILY[0], HEART_FAMILY[1]),
    });
    return T.vec4(depthHaze(shared, paint, 240, 700, 0.2), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 5. the arteries ─────────────────────────────

/** A station of the hall: its centre, right vector, half width and cross-section, for arteries to follow. */
interface Station {
  cx: number; cy: number; cz: number;
  rx: number; rz: number;
  hw: number;
  wall: number;
  section: RoomSection;
}

function stationOf(ctx: BuildContext, s: number): Station {
  const q = createTrackSample();
  ctx.spline.sampleAt(0, s, 0, q);
  const segs = Math.max(8, Math.round(16 * ctx.q.detail));
  const profile = { ...ROOM_PROFILE, ...bellyProfile(s, 1) };
  return {
    cx: q.cx, cy: q.cy, cz: q.cz, rx: q.rx, rz: q.rz, hw: q.halfWidth, wall: q.halfWidth + Math.max(2.5, profile.wallGap),
    section: roomSection(q.halfWidth, q.bankTan, profile, segs),
  };
}

/**
 * Height (over the centre line) of one half of a section at lateral offset u (positive on the right half, negative on the left;
 * |u| up to the wall): on its arch, or the top of its wall.
 */
export function sectionHeightAt(section: RoomSection, u: number, side: -1 | 1 = 1): number {
  // crown, arch (|u| rising), spring, the wall steps down, base, foot
  const pts = side === 1 ? section.right : section.left.slice().reverse();
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (a.u !== b.u && (a.u - u) * (b.u - u) <= 0) return a.h + ((b.h - a.h) * (u - a.u)) / (b.u - a.u);
  }
  return pts[0]!.h;
}

export interface ArteryPlan {
  path: V3[];
  radii: number[];
}

/**
 * Three arteries from the heart up the back of the alcove and along the right shoulder of the dome: one forward toward the throat,
 * one back toward the Heart Chamber's mouth, one short over the alcove. Each follows the shell (half buried in it) with a slow
 * meander and is cut at the first point that would touch any channel's clear volume.
 */
export function planArteries(ctx: BuildContext, shared: SynShared, plan: HeartPlan): ArteryPlan[] {
  const out: ArteryPlan[] = [];
  const specs: ReadonlyArray<{ dir: -1 | 0 | 1; reach: number; shoulder: number; r: number; phase: number }> = [
    { dir: -1, reach: 74, shoulder: 0.78, r: 0.95, phase: 0.3 },
    { dir: 1, reach: 60, shoulder: 0.66, r: 0.8, phase: 1.9 },
    { dir: 0, reach: 26, shoulder: 0.9, r: 0.7, phase: 3.4 },
  ];
  const top: V3 = [plan.centre[0], plan.centre[1] + plan.radius * 1.05, plan.centre[2]];
  const wallU = plan.u + plan.radius + 1.4;
  const home = stationOf(ctx, plan.s);
  for (const spec of specs) {
    const path: V3[] = [top];
    const steps = 22;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const s = plan.s + spec.dir * spec.reach * t * t;
      const st = spec.dir === 0 ? home : stationOf(ctx, s);
      // from the back wall of the alcove up the arch toward the shoulder, a slow meander on top
      const from = Math.min(st.wall, wallU);
      const u = Math.min(st.wall, lerp(from, st.hw * spec.shoulder, smoothstep(0.1, 0.8, t)) + 1.8 * Math.sin(t * 5.2 + spec.phase) * t);
      const h = sectionHeightAt(st.section, u);
      path.push([st.cx + st.rx * u, st.cy + h, st.cz + st.rz * u]);
    }
    const radii = path.map((_, i) => spec.r * (1 - 0.45 * (i / (path.length - 1))));
    const n = clearPrefix(shared, path, radii);
    if (n >= 4) out.push({ path: path.slice(0, n), radii: radii.slice(0, n) });
  }
  return out;
}

// ───────────────────────────── 6. the set piece ─────────────────────────────

export const buildSynBelly: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const target = mainTarget(ctx, 'belly');
  const motion = courseMotion(ctx, shared);
  const paint = shared.own(bellyShellMaterial(shared, motion));
  const step = ctx.q.quality === 'low' ? 12 : ctx.q.quality === 'medium' ? 8 : 6;

  // the hall, in two halves so that the right wall can stand back for the heart, drawn as ONE mesh in the belly's own paint (the
  // water's edges are marked by edges.ts along the whole lap: the kit's lit rims would only double them)
  const halves: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const half = shellGeometry(ctx, shared, target, {
      s0: BELLY_S0, s1: BELLY_S1, step, hue: BELLY_HUE, sides: side === 1 ? 'right' : 'left', profile: (s) => bellyProfile(s, side),
    });
    if (half.geometry) halves.push(half.geometry);
  }
  const hall = halves.length > 0 ? mergeGeometries(halves, false) : null;
  halves.forEach((g) => g.dispose());
  hall?.computeBoundingSphere();
  if (hall) shared.addMesh(ctx, new THREE.Mesh(hall, paint), 'syn:room:belly:shell');

  // the heart in its alcove; the neon rings of the hall (the kit's ribs are replaced: see planRings) and the arteries over the dome
  // are one mesh of tubes
  const plan = bellyHeartPlan(ctx);
  const heart = heartGeometry(ctx, plan);
  shared.addMesh(ctx, new THREE.Mesh(heart.geometry, shared.own(heartMaterial(shared, motion))), 'syn:belly:heart');
  const tubes = new PieceTubes();
  addRings(tubes, planRings(ctx, shared, target, { s0: BELLY_S0, s1: BELLY_S1, profile: bellyProfile, hue: BELLY_HUE, hueStep: 0.04 }));
  for (const a of planArteries(ctx, shared, plan)) tubes.add(a.path, a.radii, HEART_HUE);
  const neon = tubes.build();
  if (neon) shared.addMesh(ctx, new THREE.Mesh(neon, shared.own(pieceTubeMaterial(shared, 'syn:belly:neon'))), 'syn:belly:neon');

  // three lamps in the flesh colours
  const lamp = (s: number, u: number, h: number, color: string): void => {
    const f = trackPoint(ctx, 0, s, u, h);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color, intensity: 1600, distance: 90 });
  };
  lamp(lerp(SWALLOWED.s0, OPENS.s, 0.55), 0, 14, SYN.magenta);
  lamp(plan.s, plan.u - 8, HEART_H + 3, SYN.red);
  lamp(lerp(OPENS.s, OPENS.s1, 0.7), 0, 14, SYN.violet);
};
