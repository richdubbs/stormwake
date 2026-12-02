/**
 * Zone 3, The Kaleidoscope Cathedral (the nave monoliths, the vortex and the drop speakers have their own files):
 *  - pointed nave arches spanning high over the channel, standing in the Organ Nave (RIDE_RIDES organNave, real s
 *    2877-3038): at most one per 80 m, each only where its feet and both ribs clear every channel, so a doorway's
 *    route never meets one;
 *  - the giant rose window, a wheel across the Blowhole slide at RIDE_LANDMARKS.roseWindow (s 2860): the river flies
 *    through the middle of it. A live recursive mandala is set in its leaded band, out of which a face looks while The
 *    Drop lands; and tall lancet windows of quasicrystal stained glass stand behind the monoliths down the nave;
 *  - the mirror portals: frames the boat drives through, ringed with a Droste mandala falling into itself.
 *    The middle is clear, so the route and whatever is on it show through, and the film fades out smoothly well
 *    before the camera reaches it. Nothing happens to the screen on a pass.
 * The tracery, arches and frames are static neon in the kit's emissive palette.
 *
 * Everything is anchored by the ride's named landmarks (tracks/layouts/ride/landmarks.ts) and the layout's own portal
 * list, never by a hard-coded distance. Where a candidate place fails the clearance test it is skipped, not forced.
 */
import * as THREE from 'three/webgpu';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { courseColor } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../../layouts/ride/landmarks';
import { SYNESTHESIA_PORTALS } from '../../layouts/synesthesia';
import type { PortalDef } from '../../../core/trip';
import type { TrackLayout } from '../../../core/types';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, additiveMaterial, courseMotion, depthHaze, distanceFade, glowBuilder, opaqueMaterial, paintSurface,
  polygon, polyline, strut, synShared, trackPoint, type CourseMotion, type SynShared, type V3,
} from './synKit';

export const ARCH_SPRING_H = 27;
const SEA_Y = -4;

/** The Organ Nave: where the free-standing arches and the lancet windows stand (RIDE_RIDES organNave, s 2877-3038). */
const NAVE = RIDE_RIDES.find((ride) => ride.id === 'organNave')!;
/** Arches stand at least this far apart, m, and are tried every ARCH_STEP_M from just after the organ ramp. */
export const ARCH_MIN_GAP_M = 80;
/** A pointed arch is near-symmetric: its two feet stand at most this far (m) from equal distances out of the channel. */
export const ARCH_MAX_LOPSIDE_M = 6;
const ARCH_STEP_M = 5;
const ARCH_FIRST_AFTER_NAVE_START_M = 28;
const ARCH_LAST_BEFORE_NAVE_END_M = 8;
/**
 * Lancet windows stand in a row on the right of the nave, behind the monoliths, 28 m beyond the channel's edge: tried every
 * LANCET_STEP_M from LANCET_FIRST_AFTER_NAVE_START_M into the nave, at least LANCET_MIN_GAP_M apart. A window may stand at
 * most LANCET_MAX_PUSH_M further out than the row to find room (the Heart Chamber comes in beside the start of the nave);
 * where it finds none it is left out, so the row stays a row.
 */
const LANCET_STEP_M = 3;
const LANCET_FIRST_AFTER_NAVE_START_M = 20;
export const LANCET_MIN_GAP_M = 38;
const LANCET_ROW_M = 28;
const LANCET_MAX_PUSH_M = 8;

/** Legs of a free arch: pushed out from the edge until a pillar there clears every channel; NaN when none does. */
function pillarOffset(ctx: BuildContext, shared: SynShared, s: number, side: -1 | 1, margin: number, scratch: TrackFrame): number {
  const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
  const water = trackPoint(ctx, 0, s, side * hw, 0, scratch).y;
  for (let push = 0; push <= 72; push += 3) {
    const u = side * (hw + 5 + push);
    const f = trackPoint(ctx, 0, s, u, 0, scratch);
    if (!shared.clear.columnBlocked(f.x, f.z, SEA_Y, water + ARCH_SPRING_H + 2, margin)) return Math.abs(u);
  }
  return NaN;
}

const ARCH_SEG = 14;

/** One flank of a pointed arch, from its foot on `edge` (lateral m, signed) to the apex, `lift` m above the rib. */
function archFlank(ctx: BuildContext, s: number, edge: number, left: number, right: number, lift: number): V3[] {
  const scratch = {} as TrackFrame;
  const half = (left + right) / 2;
  const apexU = (right - left) / 2;
  const crown = Math.min(64, ARCH_SPRING_H + 4 + half * 0.55);
  const out: V3[] = [];
  for (let i = 0; i <= ARCH_SEG; i++) {
    const t = i / ARCH_SEG;
    const a = (1 - t) * (1 - t);
    const b = 2 * t * (1 - t);
    const c = t * t;
    const f = trackPoint(
      ctx, 0, s,
      a * edge + b * (edge * 0.9 + apexU * 0.1) + c * apexU,
      a * ARCH_SPRING_H + b * (ARCH_SPRING_H + (crown - ARCH_SPRING_H) * 0.82) + c * crown + lift,
      scratch,
    );
    out.push([f.x, f.y, f.z]);
  }
  return out;
}

/** True when both ribs (and the upper rib over them) of an arch at `s` stay out of every channel's clear volume. */
function archFits(ctx: BuildContext, shared: SynShared, s: number, left: number, right: number): boolean {
  for (const edge of [-left, right]) {
    for (const lift of [0, 3.4]) {
      for (const p of archFlank(ctx, s, edge, left, right, lift)) {
        if (shared.clear.blocked(p[0], p[1], p[2], 1.5)) return false;
      }
    }
  }
  return true;
}

export interface NaveArch { s: number; left: number; right: number }

/** The nave arches: first fit every ARCH_STEP_M, at least ARCH_MIN_GAP_M apart. Build time only. */
export function planNaveArches(ctx: BuildContext, shared: SynShared): NaveArch[] {
  const scratch = {} as TrackFrame;
  const out: NaveArch[] = [];
  for (let s = NAVE.s0 + ARCH_FIRST_AFTER_NAVE_START_M; s <= NAVE.s1 - ARCH_LAST_BEFORE_NAVE_END_M; s += ARCH_STEP_M) {
    if (out.length > 0 && s - out[out.length - 1]!.s < ARCH_MIN_GAP_M) continue;
    const left = pillarOffset(ctx, shared, s, -1, 2.2, scratch);
    const right = pillarOffset(ctx, shared, s, 1, 2.2, scratch);
    if (!Number.isFinite(left) || !Number.isFinite(right) || Math.abs(left - right) > ARCH_MAX_LOPSIDE_M) continue;
    if (!archFits(ctx, shared, s, left, right)) continue;
    out.push({ s, left, right });
  }
  return out;
}

function pointedArch(ctx: BuildContext, arch: NaveArch): void {
  const { s, left, right } = arch;
  const scratch = {} as TrackFrame;
  const point = (u: number, h: number): V3 => {
    const f = trackPoint(ctx, 0, s, u, h, scratch);
    return [f.x, f.y, f.z];
  };
  const f = trackPoint(ctx, 0, s, 0, 0, {} as TrackFrame);
  for (const edge of [-left, right]) {
    const rib = archFlank(ctx, s, edge, left, right, 0);
    const upper = archFlank(ctx, s, edge, left, right, 3.4);
    polyline(glowBuilder(ctx, SYN.violet, 2.0, f.x, f.z), rib, 0.8);
    polyline(glowBuilder(ctx, SYN.gold, 1.5, f.x, f.z), upper, 0.36);
    const tracery = glowBuilder(ctx, SYN.cyan, 1.2, f.x, f.z);
    for (let i = 1; i < ARCH_SEG; i += 3) strut(tracery, rib[i]!, upper[i + 1]!, 0.18);
    const foot = point(edge, 0);
    foot[1] = SEA_Y;
    const top = rib[0]!;
    strut(glowBuilder(ctx, SYN.indigo, 0.035, top[0], top[2]), foot, top, 1.7);
    const side = Math.sign(edge);
    const inner = (p: V3): V3 => [p[0] - f.rx * side * 1.8, p[1], p[2] - f.rz * side * 1.8];
    strut(glowBuilder(ctx, SYN.magenta, 1.1, top[0], top[2]), inner(foot), inner(top), 0.24);
  }
}

// ───────────────────────────── glass ─────────────────────────────

interface Plane {
  c: V3;
  /** Unit axes in the window plane (a horizontal, b up) and the unit normal toward the viewer. */
  a: V3;
  n: V3;
}

const onPlane = (p: Plane, x: number, y: number, lift = 0): V3 => [
  p.c[0] + p.a[0] * x + p.n[0] * lift, p.c[1] + y + p.n[1] * lift, p.c[2] + p.a[2] * x + p.n[2] * lift,
];
const polar = (p: Plane, radius: number, angle: number, lift = 0): V3 =>
  onPlane(p, Math.cos(angle) * radius, Math.sin(angle) * radius, lift);

const circle = (p: Plane, radius: number, segments: number, lift: number): V3[] =>
  Array.from({ length: segments }, (_, i) => polar(p, radius, (i / segments) * Math.PI * 2, lift));

/** The glass band of the rose window, m wide, round the opening. */
export const ROSE_BAND_M = 12;
/** Radius of the opening the river flies through is never under this, m (the design's 72 m window). */
export const ROSE_HOLE_MIN_M = 36;
/**
 * Gaps between the opening and the corners of the channel's clear volume (its edges, and the water level), m. The wheel
 * may dip under the water outside the channel and under the water's own level inside it (nothing there is in a channel's
 * clear volume), so the opening only has to hold the volume's top corners and its low corners at the water.
 */
const ROSE_SIDE_GAP_M = 3.5;
const ROSE_UP_GAP_M = 2;

export interface RosePlane extends Plane {
  /** Radius of the opening, m: wide enough to hold the channel at the landmark, with a few metres to spare. */
  hole: number;
}

/**
 * The rose window's plane: across the Blowhole slide at RIDE_LANDMARKS.roseWindow, facing the boats coming out of the
 * whale. The centre stands on the water's middle line, h m up; the opening is the smallest circle (never under
 * ROSE_HOLE_MIN_M) that holds the water's edges and the top of the channel's clear volume with ROSE_SIDE_GAP_M and
 * ROSE_UP_GAP_M to spare, so no glass stands in the channel.
 */
export function rosePlane(ctx: BuildContext): RosePlane {
  const mark = RIDE_LANDMARKS.roseWindow;
  const scratch = {} as TrackFrame;
  const hw = trackPoint(ctx, 0, mark.s, 0, 0, scratch).halfWidth;
  const f = trackPoint(ctx, 0, mark.s, mark.u, mark.h, scratch);
  const t = Math.hypot(f.tx, f.tz) || 1;
  const hole = Math.max(ROSE_HOLE_MIN_M, Math.ceil(Math.hypot(hw + ROSE_SIDE_GAP_M, mark.h + ROSE_UP_GAP_M)));
  return { c: [f.x, f.y, f.z], a: [f.rx, 0, f.rz], n: [-f.tx / t, 0, -f.tz / t], hole };
}

/** The rose window's glass: one live fractal mandala, and a face rising out of it while The Drop lands. */
function roseMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:rose', true);
  const a: Node = T.attribute('aRose', 'vec2'); // angle (turns), radius as a share of the wheel's outer radius
  m.colorNode = T.Fn(() => {
    const angle = a.x.mul(Math.PI * 2).add(u.a.z.mul(0.35));
    const p = T.vec2(T.cos(angle), T.sin(angle)).mul(a.y.mul(1.22)).toVar();
    const px = dmtPixelNode(T.vec2(a.x.mul(Math.PI * 2), a.y).mul(1.22)).toVar();
    const color = paintSurface(shared, 'fractal', p, px, { hue: 0.1, level: 0.9, surface: 'accent' }).toVar();
    T.If(trip.uDrop.greaterThan(0.001), () => {
      const still = a.x.mul(Math.PI * 2);
      const face = T.vec2(T.cos(still), T.sin(still)).mul(a.y).mul(0.62);
      const signal = dmtSignalNode('entity', face, px.mul(0.5), u, trip.detail);
      color.assign(T.mix(color, courseColor(trip, signal, { hue: 0.4, glow: 0.3, surface: 'accent' }), trip.uDrop));
    });
    return T.vec4(depthHaze(shared, color, 220, 640, 0.6), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The glass band: rows from the opening out, columns round the wheel. The pattern keeps the old window's scale. */
function roseGlass(ctx: BuildContext, shared: SynShared, p: RosePlane): void {
  const ROWS = 5;
  const COLS = 97;
  const outer = p.hole + ROSE_BAND_M;
  const grid = new AttrGrid([['aRose', 2]]);
  grid.grid(
    ROWS, COLS,
    (r, c, out) => {
      const radius = p.hole + (ROSE_BAND_M * r) / (ROWS - 1);
      const point = polar(p, radius, (c / (COLS - 1)) * Math.PI * 2, 0.15);
      out[0] = point[0];
      out[1] = point[1];
      out[2] = point[2];
      return [c / (COLS - 1), radius / outer];
    },
    // never inside a channel's clear volume (the opening holds this one; another channel's is left clear too)
    (_r, _c, q) => !shared.clear.blocked(q[0], q[1], q[2], 1.5),
  );
  const geometry = grid.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(roseMaterial(shared))), 'syn:rose', 900);
}

function roseWindow(ctx: BuildContext, shared: SynShared): void {
  const p = rosePlane(ctx);
  const [x, , z] = p.c;
  const inner = p.hole;
  const outer = p.hole + ROSE_BAND_M;
  roseGlass(ctx, shared, p);
  // Wherever another channel's clear volume reaches the wheel (the Heart Chamber runs close by the west side of the
  // slide, a few metres above it) the glass and its lead are left out, so the wheel has a gap there, never an intrusion.
  const free = (q: Readonly<V3>): boolean => !shared.clear.blocked(q[0], q[1], q[2], 1.5);
  // a dark backing under the band, so the glass reads as leaded glass and not as a lit sheet
  const backing = glowBuilder(ctx, SYN.indigo, 0.02, x, z);
  const BACK = 72;
  for (let i = 0; i < BACK; i++) {
    const a0 = (i / BACK) * Math.PI * 2;
    const a1 = ((i + 1) / BACK) * Math.PI * 2;
    const quad = [polar(p, inner * 1.005, a0, -0.3), polar(p, outer * 0.985, a0, -0.3), polar(p, outer * 0.985, a1, -0.3), polar(p, inner * 1.005, a1, -0.3)];
    if (quad.every(free)) polygon(backing, quad);
  }
  const lead = glowBuilder(ctx, SYN.lilac, 1.1, x, z);
  for (const [radius, width] of [
    [outer, 0.8], [outer - 0.9, 0.3], [(inner + outer) / 2, 0.35], [inner + 0.9, 0.3], [inner, 0.8],
  ] as const) {
    const ring = circle(p, radius, 96, 0.4);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (free(a) && free(b)) strut(lead, a, b, width);
    }
  }
  for (let i = 0; i < 24; i++) {
    const angle = ((i + 0.5) / 24) * Math.PI * 2;
    const a = polar(p, inner + 0.9, angle, 0.4);
    const b = polar(p, outer - 0.9, angle, 0.4);
    if (free(a) && free(b)) strut(lead, a, b, 0.28);
  }
  // two feet down into the sea, either side of the bottom of the wheel (far under the water: never in a channel)
  for (const sideways of [-0.35, 0.35]) {
    const top = polar(p, outer * 0.985, -Math.PI / 2 + sideways, -0.6);
    if (!shared.clear.columnBlocked(top[0], top[2], SEA_Y, top[1], 1.5)) {
      strut(glowBuilder(ctx, SYN.indigo, 0.035, x, z), [top[0], SEA_Y, top[2]], top, 1.8);
    }
  }
  // the light stands in the opening, a few metres on the approach side of the glass
  ctx.lights.add({ x: x + p.n[0] * 6, y: p.c[1], z: z + p.n[2] * 6, color: SYN.violet, intensity: 2400, distance: 90 });
}

/** Quasicrystal stained glass: one pattern per window, in black leading. */
function lancetMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const u = shared.trip.dmt;
  const m = opaqueMaterial('syn:lancets', true);
  const a: Node = T.attribute('aPane', 'vec3'); // across m, up m, window
  m.colorNode = T.Fn(() => {
    const p = T.vec2(a.x.div(2.3), a.y.div(2.3).sub(u.a.x.mul(0.3))).toVar();
    const px = T.max(dmtPixelNode(T.vec2(a.x, a.y).div(2.3)), motion.blur.div(2.3)).toVar();
    const color = paintSurface(shared, 'quasicrystal', p, px, { hue: a.z.mul(0.23), level: 0.92 }).toVar();
    // the leading between the three lights
    const course = T.abs(T.fract(a.y.div(7.2)).sub(0.5)).mul(7.2);
    color.mulAssign(T.smoothstep(3.1, 3.3, course).oneMinus().mul(0.95).add(0.05));
    return T.vec4(depthHaze(shared, color, 200, 600, 0.65), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

export interface Lancet { s: number; u: number }

/** Where the lancet windows stand (see LANCET_*). Build time only. */
export function planLancets(ctx: BuildContext, shared: SynShared): Lancet[] {
  const scratch = {} as TrackFrame;
  const out: Lancet[] = [];
  for (let s = NAVE.s0 + LANCET_FIRST_AFTER_NAVE_START_M; s <= NAVE.s1 - 4; s += LANCET_STEP_M) {
    if (out.length > 0 && s - out[out.length - 1]!.s < LANCET_MIN_GAP_M) continue;
    const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
    const water = trackPoint(ctx, 0, s, hw, 0, scratch).y;
    for (let push = 0; push <= LANCET_MAX_PUSH_M; push += 4) {
      const u = hw + LANCET_ROW_M + push;
      const f = trackPoint(ctx, 0, s, u, 0, scratch);
      // the pillar and the glass must clear every channel (a doorway's route, a deck above)
      if (!shared.clear.columnBlocked(f.x, f.z, SEA_Y, water + 36, 6)) {
        out.push({ s, u });
        break;
      }
    }
  }
  return out;
}

function lancets(ctx: BuildContext, shared: SynShared): void {
  const scratch = {} as TrackFrame;
  const glass = new AttrGrid([['aPane', 3]]);
  planLancets(ctx, shared).forEach(({ s, u }, w) => {
    const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
    const water = trackPoint(ctx, 0, s, hw, 0, scratch).y;
    const f = trackPoint(ctx, 0, s, u, 0, scratch);
    const p: Plane = { c: [f.x, water + 4, f.z], a: [f.tx, 0, f.tz], n: [-f.rx, 0, -f.rz] };
    const half = 4.2;
    // the three lights as one sheet, and the pointed head above them
    const pane = (rows: number, from: number, to: number, widthAt: (t: number) => number): void => {
      glass.grid(rows, 2, (r, c, out) => {
        const t = r / (rows - 1);
        const y = from + (to - from) * t;
        const x = (c === 0 ? -1 : 1) * widthAt(t);
        const point = onPlane(p, x, y, 0.05);
        out[0] = point[0];
        out[1] = point[1];
        out[2] = point[2];
        return [x, y, w];
      });
    };
    pane(2, 0.4, 21.8, () => half - 0.4);
    pane(2, 21.8, 29, (t) => (half - 0.4) * (1 - t) + 0.02);
    const frame = glowBuilder(ctx, SYN.lilac, 1.1, f.x, f.z);
    polyline(frame, [
      onPlane(p, -half, 0, 0.3), onPlane(p, -half, 22, 0.3), onPlane(p, 0, 30.5, 0.3), onPlane(p, half, 22, 0.3),
      onPlane(p, half, 0, 0.3),
    ], 0.36, true);
    strut(glowBuilder(ctx, SYN.indigo, 0.035, f.x, f.z), [p.c[0], SEA_Y, p.c[2]], p.c, 1.4);
  });
  const geometry = glass.build();
  if (geometry) {
    const material = shared.own(lancetMaterial(shared, courseMotion(ctx, shared)));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), 'syn:lancets', 900);
  }
}

// ───────────────────────────── mirror portals ─────────────────────────────

function portalDefs(layout: TrackLayout): readonly Readonly<PortalDef>[] {
  return layout.trip?.portals ?? SYNESTHESIA_PORTALS;
}

function filmMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = additiveMaterial('syn:portalFilm');
  const a: Node = T.attribute('aFilm', 'vec2'); // angle (turns), radial 0..1
  m.colorNode = T.Fn(() => {
    const angle = a.x.mul(Math.PI * 2);
    // a mandala falling into itself for ever, as a ring: the middle of the portal is clear glass
    const p = T.vec2(T.cos(angle), T.sin(angle)).mul(a.y.mul(1.2)).toVar();
    const px = dmtPixelNode(T.vec2(angle, a.y).mul(1.2)).toVar();
    const paint = paintSurface(shared, 'mandala', p, px, { hue: u.a.x.mul(0.08), glow: 0.3 });
    const strength = T.smoothstep(0.6, 0.9, a.y).mul(0.55).mul(trip.uReduce.mul(-0.7).add(1));
    // it melts away smoothly before the camera gets there, so passing through never cuts from lit to unlit
    const near = T.smoothstep(14, 60, T.length(T.positionView));
    return T.vec4(paint.mul(strength).mul(distanceFade(500, 800)).mul(near), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function portals(ctx: BuildContext, shared: SynShared): void {
  const defs = portalDefs(ctx.layout);
  if (defs.length === 0) return;
  const film = new AttrGrid([['aFilm', 2]]);
  const scratch = {} as TrackFrame;
  for (const def of defs) {
    const f = trackPoint(ctx, def.branch, def.s, def.u, def.h, scratch);
    const p: Plane = { c: [f.x, f.y, f.z], a: [f.rx, 0, f.rz], n: [-f.tx, 0, -f.tz] };
    const R = def.radius;
    polyline(glowBuilder(ctx, SYN.cyan, 2.4, f.x, f.z), circle(p, R, 40, 0), 0.32, true);
    polyline(glowBuilder(ctx, SYN.magenta, 1.9, f.x, f.z), circle(p, R + 0.9, 40, 0), 0.2, true);
    const tick = glowBuilder(ctx, SYN.gold, 1.9, f.x, f.z);
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      strut(tick, polar(p, R + 0.9, angle), polar(p, R + 2.1, angle + 0.07), 0.12);
    }
    const ROWS = 7;
    const COLS = 49;
    film.grid(ROWS, COLS, (r, c, out) => {
      const radial = r / (ROWS - 1);
      const point = polar(p, R * (0.03 + 0.95 * radial), (c / (COLS - 1)) * Math.PI * 2);
      out[0] = point[0];
      out[1] = point[1];
      out[2] = point[2];
      return [c / (COLS - 1), radial];
    });
  }
  const geometry = film.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(filmMaterial(shared))), 'syn:portalFilm', 800);
}

export const buildSynCathedral: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  for (const arch of planNaveArches(ctx, shared)) pointedArch(ctx, arch);
  roseWindow(ctx, shared);
  lancets(ctx, shared);
  portals(ctx, shared);
};
