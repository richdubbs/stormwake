/**
 * Zone 3, The Kaleidoscope Cathedral (the nave monoliths, the vortex and the drop speakers have their own files):
 *  - pointed nave arches spanning high over the channel, the first two standing on the layout's door and nave
 *    columns;
 *  - the giant rose window outside the corner, facing the Mirror Aisle apse: a live recursive mandala set in its
 *    leaded tracery, out of which a face looks while The Drop lands; and tall lancet windows of quasicrystal
 *    stained glass beside it;
 *  - the four mirror portals: frames the boat drives through, ringed with a Droste mandala falling into itself.
 *    The middle is clear, so the route and whatever is on it show through, and the film fades out smoothly well
 *    before the camera reaches it. Nothing happens to the screen on a pass.
 * The tracery, arches and frames are static neon in the kit's emissive palette.
 */
import * as THREE from 'three/webgpu';
import { dmtPixelNode, dmtSignalNode } from '../../../rendering/trip/dmt/mapping';
import { courseColor } from '../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { SYNESTHESIA_LANDMARKS, SYNESTHESIA_PORTALS } from '../../layouts/synesthesia';
import type { PortalDef } from '../../../core/trip';
import type { TrackLayout } from '../../../core/types';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import {
  AttrGrid, SYN, additiveMaterial, courseMotion, depthHaze, distanceFade, glowBuilder, opaqueMaterial, paintSurface,
  polygon, polyline, strut, synShared, trackPoint, type CourseMotion, type SynShared, type V3,
} from './synKit';

/** Arches whose legs are layout obstacles: [main s, leg |u|]. */
const COLUMN_ARCHES: ReadonlyArray<readonly [number, number]> = [[2915, 22], [3420, 23]];
/** Free-standing nave arches, at least 80 m apart. */
const NAVE_ARCHES: readonly number[] = [3320, 3530, 3620, 3710, 3800];
export const ARCH_SPRING_H = 27;
const COLUMN_TOP_H = 24.4;
const SEA_Y = -4;
export const ROSE_RADIUS = 24;
const WINDOWS: readonly number[] = [2975, 3045, 3180, 3250];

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

function pointedArch(ctx: BuildContext, s: number, left: number, right: number, pillars: boolean): void {
  const scratch = {} as TrackFrame;
  const point = (u: number, h: number): V3 => {
    const f = trackPoint(ctx, 0, s, u, h, scratch);
    return [f.x, f.y, f.z];
  };
  const half = (left + right) / 2;
  const apexU = (right - left) / 2;
  const crown = Math.min(64, ARCH_SPRING_H + 4 + half * 0.55);
  const SEG = 14;
  const flank = (edge: number, lift: number): V3[] => {
    const out: V3[] = [];
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      const c = t * t;
      out.push(point(
        a * edge + b * (edge * 0.9 + apexU * 0.1) + c * apexU,
        a * ARCH_SPRING_H + b * (ARCH_SPRING_H + (crown - ARCH_SPRING_H) * 0.82) + c * crown + lift,
      ));
    }
    return out;
  };
  const f = trackPoint(ctx, 0, s, 0, 0, {} as TrackFrame);
  for (const edge of [-left, right]) {
    const rib = flank(edge, 0);
    const upper = flank(edge, 3.4);
    polyline(glowBuilder(ctx, SYN.violet, 2.0, f.x, f.z), rib, 0.8);
    polyline(glowBuilder(ctx, SYN.gold, 1.5, f.x, f.z), upper, 0.36);
    const tracery = glowBuilder(ctx, SYN.cyan, 1.2, f.x, f.z);
    for (let i = 1; i < SEG; i += 3) strut(tracery, rib[i]!, upper[i + 1]!, 0.18);
    if (!pillars) continue;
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

/** The rose window's plane: outside the corner, facing the channel. */
export function rosePlane(ctx: BuildContext, shared: SynShared): Plane {
  const mark = SYNESTHESIA_LANDMARKS.roseWindow!;
  const scratch = {} as TrackFrame;
  let u = mark.u ?? 60;
  const h = mark.h ?? 30;
  for (let tries = 0; tries < 20; tries++) {
    const f = trackPoint(ctx, 0, mark.s, u, h, scratch);
    if (shared.clear.airClear(f.x, f.y - ROSE_RADIUS - 1, f.z, 3, 4)) break;
    u += Math.sign(u) * 4;
  }
  const f = trackPoint(ctx, 0, mark.s, u, h, scratch);
  const side = Math.sign(u);
  return { c: [f.x, f.y, f.z], a: [f.tx, 0, f.tz], n: [-f.rx * side, 0, -f.rz * side] };
}

/** The rose window's glass: one live fractal mandala, and a face rising out of it while The Drop lands. */
function roseMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:rose', true);
  const a: Node = T.attribute('aRose', 'vec2'); // angle (turns), radial 0..1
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

function roseGlass(ctx: BuildContext, shared: SynShared, p: Plane): void {
  const ROWS = 7;
  const COLS = 65;
  const grid = new AttrGrid([['aRose', 2]]);
  grid.grid(ROWS, COLS, (r, c, out) => {
    const radial = r / (ROWS - 1);
    const point = polar(p, ROSE_RADIUS * (0.02 + 0.96 * radial), (c / (COLS - 1)) * Math.PI * 2, 0.15);
    out[0] = point[0];
    out[1] = point[1];
    out[2] = point[2];
    return [c / (COLS - 1), radial];
  });
  const geometry = grid.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(roseMaterial(shared))), 'syn:rose', 900);
}

function roseWindow(ctx: BuildContext, shared: SynShared): void {
  const p = rosePlane(ctx, shared);
  const [x, , z] = p.c;
  const R = ROSE_RADIUS;
  roseGlass(ctx, shared, p);
  polygon(glowBuilder(ctx, SYN.indigo, 0.02, x, z), circle(p, R * 0.985, 48, -0.3));
  const lead = glowBuilder(ctx, SYN.lilac, 1.1, x, z);
  for (const [radius, width] of [[R, 0.8], [R * 0.945, 0.3], [R * 0.665, 0.35], [R * 0.225, 0.3]] as const) {
    polyline(lead, circle(p, radius, 48, 0.4), width, true);
  }
  for (let i = 0; i < 12; i++) {
    const angle = ((i + 0.5) / 12) * Math.PI * 2;
    strut(lead, polar(p, R * 0.225, angle, 0.4), polar(p, R * 0.945, angle, 0.4), 0.28);
  }
  // two buttresses down into the sea
  for (const sideways of [-0.72, 0.72]) {
    const top = onPlane(p, R * sideways, -R * 0.68, -0.6);
    strut(glowBuilder(ctx, SYN.indigo, 0.035, x, z), [top[0], SEA_Y, top[2]], top, 1.8);
  }
  ctx.lights.add({ x: x + p.n[0] * 8, y: p.c[1], z: z + p.n[2] * 8, color: SYN.violet, intensity: 2400, distance: 90 });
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

function lancets(ctx: BuildContext, shared: SynShared): void {
  const scratch = {} as TrackFrame;
  const glass = new AttrGrid([['aPane', 3]]);
  WINDOWS.forEach((s, w) => {
    const hw = trackPoint(ctx, 0, s, 0, 0, scratch).halfWidth;
    const water = trackPoint(ctx, 0, s, hw, 0, scratch).y;
    let u = hw + 28;
    let f = trackPoint(ctx, 0, s, u, 0, scratch);
    for (let tries = 0; tries < 16 && shared.clear.columnBlocked(f.x, f.z, SEA_Y, water + 36, 6); tries++) {
      u += 4;
      f = trackPoint(ctx, 0, s, u, 0, scratch);
    }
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
  const scratch = {} as TrackFrame;
  for (const [s, legU] of COLUMN_ARCHES) {
    pointedArch(ctx, s, legU, legU, false);
    // short necks join the springing to the tops of the column obstacles, all above the 24 m rule
    for (const side of [-1, 1] as const) {
      const f = trackPoint(ctx, 0, s, side * legU, COLUMN_TOP_H, scratch);
      const foot: V3 = [f.x, f.y, f.z];
      const top: V3 = [f.x, f.y + ARCH_SPRING_H - COLUMN_TOP_H, f.z];
      strut(glowBuilder(ctx, SYN.violet, 2.0, f.x, f.z), foot, top, 0.8);
    }
  }
  for (const s of NAVE_ARCHES) {
    const left = pillarOffset(ctx, shared, s, -1, 2.2, scratch);
    const right = pillarOffset(ctx, shared, s, 1, 2.2, scratch);
    if (Number.isFinite(left) && Number.isFinite(right)) pointedArch(ctx, s, left, right, true);
  }
  roseWindow(ctx, shared);
  lancets(ctx, shared);
  portals(ctx, shared);
};
