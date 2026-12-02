/**
 * Glowing petal lotus arches (RIDE_LANDMARKS lotusArchA / B / C: s 60 over the grid, s 300 mid-lift, s 660 at the foot of
 * the Melt Drop). The ones the layout stands on pylons come from SYNESTHESIA_ARCHES, their legs the layout's pylons; the
 * ones it leaves look-only (a pylon inside a soft landing zone is a wall for a boat that lands) are drawn here from the
 * landmarks, as floating rings 30 m or more over the water with no legs at all. Then the petal
 * tunnel inside secret I (The Lotus Crown, found by route id, never by branch number) and the steady buoy light lines
 * along every stretch without a parapet. The arch ribs and buoys are static neon in the kit's one emissive palette.
 * Every petal is a DMT blade, a golden-angle flower with veins spiralling out of it and a burning edge, and it unfurls
 * on every beat; a floating mandala crowns each arch, high above the flight clearance. In the petal tunnel the spiral
 * turns on from arch to arch, one flower throat.
 *
 * The buoy lines leave every doorway of the main loop unmarked on its own side (edges.ts, mainDoorways): a soft wall
 * with a mouth in it must not be outlined.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample, type TrackLayout } from '../../../core/types';
import { courseBeat } from '../../../rendering/trip/courseDmt';
import { dmtPixelNode } from '../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS } from '../../layouts/ride/landmarks';
import { SYNESTHESIA_ARCHES } from '../../layouts/synesthesia';
import type { BuildContext, SceneryModule, TrackFrame } from '../kit/types';
import { inDoorway, mainDoorways } from './edges';
import {
  AttrGrid, SYN, SYN_PATTERNS, SYN_RAINBOW, additiveMaterial, courseMotion, distanceFade, glowBuilder, opaqueMaterial,
  neonNode, paintSurface, polygon, polyline, strut, synShared, trackPoint, CLEAR_H, type CourseMotion, type SynShared,
  type V3,
} from './synKit';

/** The arch curve starts on top of its pylon obstacles. */
const LEG_TOP_H = 30;
const ARCH_RISE = 9;
const TUNNEL_CROWN_H = 31;
/** The tunnel's flanks stand at least this far outside the water wherever they are lower than CLEAR_H, m. */
const TUNNEL_EDGE_CLEAR_M = 0.6;
/** ...and a little more than that in height, m (the clear volume is open at CLEAR_H itself). */
const TUNNEL_HEIGHT_SLACK_M = 1;

/** An arch of the lotus: where it crosses the course, how far out its feet stand and how high its petals clear. */
export interface LotusArch { id: string; branch: number; s: number; legU: number; crownH: number }

/** A look-only arch stands this far outside the channel edge, m. */
const LOOK_ONLY_OUTSIDE_M = 0.5;
/** A layout arch within this many metres of a landmark's s is that landmark's arch. */
const LANDMARK_MATCH_M = 12;

/**
 * Every lotus arch to draw: the layout's (their legs are its pylons) and, for each of the design's three arch landmarks
 * the layout does not stand, a look-only ring over the course (legU = the channel's half width + 0.5 at that s).
 */
export function lotusArches(ctx: BuildContext): LotusArch[] {
  const out: LotusArch[] = SYNESTHESIA_ARCHES.map((a) => ({ ...a }));
  const marks = [
    ['lotusArchA', RIDE_LANDMARKS.lotusArchA], ['lotusArchB', RIDE_LANDMARKS.lotusArchB], ['lotusArchC', RIDE_LANDMARKS.lotusArchC],
  ] as const;
  for (const [id, mark] of marks) {
    if (out.some((a) => a.branch === mark.branch && Math.abs(a.s - mark.s) < LANDMARK_MATCH_M)) continue;
    const f = trackPoint(ctx, mark.branch, mark.s, 0, 0, {} as TrackFrame);
    out.push({ id, branch: mark.branch, s: mark.s, legU: f.halfWidth + LOOK_ONLY_OUTSIDE_M, crownH: mark.h });
  }
  return out;
}

/** How far a petal unfurls (grows from its root) at the top of a beat. */
export const PETAL_UNFURL = 0.24;
/** The mandala crown over each arch: its radius, and how far its centre floats above the arch's crown, m. */
const CROWN_RADIUS_M = 9;
const CROWN_LIFT_M = 13;

/** Half width of a petal at `t` along it, as a share of its width. */
function petalHalf(t: number): number {
  if (t < 0.32) return (t / 0.32) * 0.5;
  if (t < 0.68) return 0.5 - ((t - 0.32) / 0.36) * 0.16;
  return Math.max(0, (0.34 * (1 - t)) / 0.32);
}

/** The blades of a set of petals, collected into one mesh. */
class Petals {
  private readonly grid = new AttrGrid([['aPetal', 4], ['aRoot', 3]]);

  /** One petal from `base` along unit `axis`, `wide` its unit width direction. `hue` is in turns. */
  add(base: Readonly<V3>, axis: Readonly<V3>, wide: Readonly<V3>, length: number, width: number, hue: number): void {
    const ROWS = 8;
    this.grid.grid(ROWS, 3, (r, c, out) => {
      const t = r / (ROWS - 1);
      const side = c - 1;
      const across = side * petalHalf(t) * width;
      for (let k = 0; k < 3; k++) out[k] = base[k]! + axis[k]! * length * t + wide[k]! * across;
      // pattern coordinates in half widths, centred on the broad of the blade
      return [across / (width * 0.5), ((t - 0.42) * length) / (width * 0.5), side, hue, base[0], base[1], base[2]];
    });
  }

  mesh(ctx: BuildContext, shared: SynShared, motion: CourseMotion, name: string, cullDist?: number): void {
    const geometry = this.grid.build();
    if (!geometry) return;
    geometry.boundingSphere!.radius *= 1 + PETAL_UNFURL;
    const material = shared.own(petalMaterial(shared, motion));
    shared.addMesh(ctx, new THREE.Mesh(geometry, material), name, cullDist);
  }
}

function petalMaterial(shared: SynShared, motion: CourseMotion): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const u = trip.dmt;
  const m = opaqueMaterial('syn:petals', true);
  const petal: Node = T.attribute('aPetal', 'vec4'); // across, along (half widths), side -1..1, hue
  const root: Node = T.attribute('aRoot', 'vec3');
  // every beat the flower opens a little further
  m.positionNode = root.add(T.positionLocal.sub(root).mul(courseBeat(trip).mul(PETAL_UNFURL).add(1)));
  m.colorNode = T.Fn(() => {
    const p = petal.xy.mul(0.62).toVar();
    const px = T.max(dmtPixelNode(petal.xy.mul(0.62)), motion.blur.mul(0.12)).toVar();
    const color = paintSurface(shared, 'phyllotaxis', p, px, { hue: petal.w, level: 0.82, glow: 0.3 }).toVar();
    // log-spiral veins running out of the heart of the blade
    const r = T.max(T.length(petal.xy), 0.05);
    const vein = T.abs(T.fract(T.atan(petal.y, petal.x).mul(5 / (Math.PI * 2)).add(T.log(r).mul(1.4))
      .sub(u.a.x.mul(0.25))).sub(0.5));
    color.mulAssign(T.float(1).sub(T.smoothstep(0.43, 0.485, vein).mul(0.55)));
    // a black line, then the burning edge of the blade
    const side = T.abs(petal.z);
    color.mulAssign(T.float(1).sub(T.smoothstep(0.62, 0.72, side).mul(0.92)));
    const edge = T.smoothstep(0.8, 0.88, side);
    const neon = neonNode(trip, petal.w.add(0.2));
    return T.vec4(T.mix(color.mul(trip.uGlow), neon, edge), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** A floating mandala over an arch's crown, facing along the course. */
function crownMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:lotusCrown');
  const a: Node = T.attribute('aCrown', 'vec3'); // angle (turns), radial 0..1, hue
  m.colorNode = T.Fn(() => {
    const angle = a.x.mul(Math.PI * 2).add(shared.trip.dmt.a.z.mul(0.6));
    const p = T.vec2(T.cos(angle), T.sin(angle)).mul(a.y.mul(1.2)).toVar();
    const px = dmtPixelNode(T.vec2(a.x.mul(Math.PI * 2), a.y).mul(1.2)).toVar();
    const color = paintSurface(shared, 'mandala', p, px, { hue: a.z, level: 0.9, glow: 0.45 });
    return T.vec4(color.mul(T.smoothstep(1.0, 0.86, a.y)).mul(distanceFade(520, 800)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function crowns(ctx: BuildContext, shared: SynShared, arches: readonly LotusArch[]): void {
  const grid = new AttrGrid([['aCrown', 3]]);
  const scratch = {} as TrackFrame;
  arches.forEach((arch, i) => {
    const crown = Math.max(arch.crownH + 10, LEG_TOP_H + ARCH_RISE);
    const f = trackPoint(ctx, arch.branch, arch.s, 0, crown + CROWN_LIFT_M, scratch);
    const cx = f.x, cy = f.y, cz = f.z, rx = f.rx, rz = f.rz;
    const ROWS = 5;
    const COLS = 49;
    grid.grid(ROWS, COLS, (r, c, out) => {
      const radial = r / (ROWS - 1);
      const angle = (c / (COLS - 1)) * Math.PI * 2;
      const radius = CROWN_RADIUS_M * (0.03 + 0.97 * radial);
      out[0] = cx + rx * Math.cos(angle) * radius;
      out[1] = cy + Math.sin(angle) * radius;
      out[2] = cz + rz * Math.cos(angle) * radius;
      return [c / (COLS - 1), radial, i * 0.31];
    });
  });
  const geometry = grid.build();
  if (geometry) shared.addMesh(ctx, new THREE.Mesh(geometry, shared.own(crownMaterial(shared))), 'syn:lotusCrown', 800);
}

function unit(x: number, y: number, z: number): V3 {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** World point `h` above the local water at lateral offset u, using the frame's cross-section. */
function crossPoint(ctx: BuildContext, branch: number, s: number, u: number, h: number, scratch: TrackFrame): V3 {
  const f = trackPoint(ctx, branch, s, u, h, scratch);
  return [f.x, f.y, f.z];
}

function lotusArch(ctx: BuildContext, petals: Petals, branch: number, s: number, legU: number, crownH: number): void {
  const scratch = {} as TrackFrame;
  const crown = Math.max(crownH + 10, LEG_TOP_H + ARCH_RISE);
  const curve = (phi: number, lift: number): V3 => crossPoint(
    ctx, branch, s, legU * Math.cos(phi), LEG_TOP_H + (crown - LEG_TOP_H) * Math.sin(phi) + lift, scratch,
  );
  const f = trackPoint(ctx, branch, s, 0, 0, {} as TrackFrame);
  const SEG = 22;
  const inner: V3[] = [];
  const outer: V3[] = [];
  for (let i = 0; i <= SEG; i++) {
    const phi = (Math.PI * i) / SEG;
    inner.push(curve(phi, 0));
    outer.push(curve(phi, 1.8 * Math.sin(phi) + 0.5));
  }
  polyline(glowBuilder(ctx, SYN.magenta, 2.4, f.x, f.z), inner, 0.65);
  polyline(glowBuilder(ctx, SYN.cyan, 2.0, f.x, f.z), outer, 0.36);

  const count = ctx.q.quality === 'low' ? 9 : 13;
  for (let i = 0; i < count; i++) {
    const phi = Math.PI * (0.06 + (0.88 * i) / (count - 1));
    const base = curve(phi, 1.8 * Math.sin(phi) + 0.6);
    const out = Math.cos(phi);
    const up = Math.max(0.18, Math.sin(phi));
    const length = 5 + 7 * Math.sin(phi);
    for (const [lean, scale, hueShift] of [[-0.42, 1, 0], [0.42, 0.74, 1]] as const) {
      const axis = unit(f.rx * out + f.tx * lean, up, f.rz * out + f.tz * lean);
      const wide = unit(-f.rx * Math.sin(phi), Math.cos(phi), -f.rz * Math.sin(phi));
      petals.add(base, axis, wide, length * scale, 4.4 * scale, ((i + hueShift * 3) % 6) / 6 + s * 0.001);
    }
  }
}

/**
 * Exponent of the tunnel's superellipse for a channel of half width `halfWidth` with legs at `legU`: 0.35 where that keeps
 * the flank outside the water below CLEAR_H, flatter (a squarer arch) on the wide stretches of a route, where it would not.
 */
function tunnelExponent(halfWidth: number, legU: number): number {
  const phiClear = Math.asin(Math.min(1, (CLEAR_H + TUNNEL_HEIGHT_SLACK_M - 2) / (TUNNEL_CROWN_H - 2)));
  const need = Math.log((halfWidth + TUNNEL_EDGE_CLEAR_M) / legU) / Math.log(Math.cos(phiClear));
  return Math.max(0.1, Math.min(0.35, need));
}

/** Superellipse cross-section: legs outside the channel, inside |u| <= halfWidth never below CLEAR_H. */
function tunnelPoint(
  ctx: BuildContext, branch: number, s: number, legU: number, phi: number, scratch: TrackFrame, exponent = 0.35,
): V3 {
  const c = Math.cos(phi);
  const u = legU * Math.sign(c) * Math.pow(Math.abs(c), exponent);
  return crossPoint(ctx, branch, s, u, 2 + (TUNNEL_CROWN_H - 2) * Math.max(0, Math.sin(phi)), scratch);
}

/**
 * How the petal tunnel's route is told apart: the id the route's SecretDef carries, the catastrophe that opens it, or
 * its name. The tunnel is the Lotus Crown's (secret I, opened on lap 3 by the-bloom). Never a branch number: routes are
 * added and reordered, and a number would silently move the tunnel onto another one.
 */
export const PETAL_TUNNEL_ROUTE = {
  ids: ['bloom', 'lotusCrown', 'lotus-crown', 'crown', 'the-bloom'] as readonly string[],
  catastrophe: 'the-bloom',
  name: /lotus\s+crown|bloom/i,
};

/** Indices of the branches that are the petal tunnel's route (normally one; none when the course has no such route). */
export function petalTunnelRoutes(layout: Pick<TrackLayout, 'branches'>): number[] {
  const out: number[] = [];
  layout.branches.forEach((def, i) => {
    if (i === 0) return;
    const id = def.secret?.id;
    if (
      (id !== undefined && PETAL_TUNNEL_ROUTE.ids.includes(id)) || def.catastrophe === PETAL_TUNNEL_ROUTE.catastrophe
      || (def.secret !== undefined && PETAL_TUNNEL_ROUTE.name.test(def.name))
    ) out.push(i);
  });
  return out;
}

/** The tunnel stays this far from the route's start (the ledge and the flower) and from its end (the merge), m. */
const TUNNEL_LEAD_M = 40;
const TUNNEL_TAIL_M = 40;

/**
 * Petal arches over route `branch`, one per registered period, wherever they clear every channel (so the stretch
 * that merges back into the main loop, and any place a deck above or below is closer than the arch, is left open).
 */
function petalTunnel(ctx: BuildContext, shared: SynShared, petals: Petals, branch: number): number {
  const spec = SYN_PATTERNS.lotusPetals;
  const length = ctx.spline.length(branch);
  const scratch = {} as TrackFrame;
  const SEG = 26;
  let built = 0;
  let k = 0;
  for (let s = TUNNEL_LEAD_M; s <= length - TUNNEL_TAIL_M; s += spec.periodM, k++) {
    const f = trackPoint(ctx, branch, s, 0, 0, {} as TrackFrame);
    const legU = f.halfWidth + 2.8;
    const pts: V3[] = [];
    const exponent = tunnelExponent(f.halfWidth, legU);
    for (let i = 0; i <= SEG; i++) pts.push(tunnelPoint(ctx, branch, s, legU, (Math.PI * i) / SEG, scratch, exponent));
    let clear = true;
    for (let i = 0; i < SEG && clear; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      for (let j = 0; j <= 4; j++) {
        const t = j / 4;
        if (shared.clear.blocked(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 0.4)) {
          clear = false;
          break;
        }
      }
    }
    if (!clear) continue;
    built++;
    // the arches run through the whole rainbow; neighbours keep one luminance (the pattern's contrast is faint)
    const hex = SYN_RAINBOW[k % SYN_RAINBOW.length]!;
    const luma = 0.9 * (1 + (k % 2 === 0 ? 0.5 : -0.5) * spec.contrast);
    // slim: a leg of these can pass a few metres from the camera on the slipstream line, where a thick tube of flat
    // light looked like a bar laid on the picture
    polyline(glowBuilder(ctx, hex, luma, f.x, f.z), pts, 0.14);
    if (ctx.q.quality === 'low' && k % 2 === 1) continue;
    for (const t of [0.27, 0.38, 0.5, 0.62, 0.73]) {
      const phi = Math.PI * t;
      const base = tunnelPoint(ctx, branch, s, legU, phi, scratch, exponent);
      const out = Math.cos(phi);
      const axis = unit(f.rx * out * 0.8 + f.tx * 0.35, 0.65, f.rz * out * 0.8 + f.tz * 0.35);
      const wide = unit(-f.rx, 0.1 * out, -f.rz);
      // neighbours differ in hue and share one brightness, and the hue turns on from arch to arch
      petals.add(base, axis, wide, 4.8, 2.8, (k * 0.13 + t) % 1);
    }
  }
  return built;
}

const OCTA: ReadonlyArray<V3> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const OCTA_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5],
];

/** A buoy lamp has its plain size up to this half width, m, and grows with wider water to at most this much. */
const BUOY_PLAIN_HALF_WIDTH_M = 30;
const BUOY_MAX_SCALE = 2.2;

/**
 * Steady buoy light lines just outside both edges wherever the main channel has no parapet to carry a neon crest
 * (edges.ts): the splashdown lagoon, the sky ribbon and coaster, and the splashdown after the superjump, where the
 * water has a soft wall and the paint on the water alone did not show where the road went. Cyan on the left, pink on
 * the right, as on the water and the parapets.
 */
function buoyLines(ctx: BuildContext, shared: SynShared): void {
  const spec = SYN_PATTERNS.buoys;
  const scratch = {} as TrackFrame;
  const sample = createTrackSample();
  const length = ctx.spline.length(0);
  const doorways = mainDoorways(ctx.layout);
  for (let s = spec.periodM / 2; s < length; s += spec.periodM) {
    if (ctx.spline.sampleAt(0, s, 0, sample).wall === 'hard') continue;
    trackPoint(ctx, 0, s, 0, 0, scratch);
    const hw = scratch.halfWidth;
    // the farther off the edges are, the bigger the lamps, so that both lines still read from the middle
    const size = Math.min(BUOY_MAX_SCALE, Math.max(1, hw / BUOY_PLAIN_HALF_WIDTH_M));
    for (const side of [-1, 1] as const) {
      if (inDoorway(doorways, side, s)) continue; // a mouth is open and unmarked
      const f = trackPoint(ctx, 0, s, side * (hw + 2.4), 0, scratch);
      if (shared.clear.columnBlocked(f.x, f.z, f.y - 1, f.y + 2.2 * size, 0.7 * size)) continue;
      const base: V3 = [f.x, f.y - 0.9, f.z];
      const lamp: V3 = [f.x, f.y + 1.25 * size, f.z];
      strut(glowBuilder(ctx, SYN.violet, 0.35, f.x, f.z), base, lamp, 0.16 * size);
      const g = glowBuilder(ctx, side < 0 ? SYN.cyan : SYN.magenta, 2.6, f.x, f.z);
      for (const face of OCTA_FACES) {
        polygon(g, face.map((i): V3 => [
          lamp[0] + OCTA[i]![0] * 0.34 * size, lamp[1] + OCTA[i]![1] * 0.45 * size, lamp[2] + OCTA[i]![2] * 0.34 * size,
        ]));
      }
    }
  }
}

export const buildSynLotus: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const motion = courseMotion(ctx, shared);
  const archPetals = new Petals();
  const arches = lotusArches(ctx);
  for (const arch of arches) lotusArch(ctx, archPetals, arch.branch, arch.s, arch.legU, arch.crownH);
  archPetals.mesh(ctx, shared, motion, 'syn:petals:arches');
  const tunnelPetals = new Petals();
  for (const branch of petalTunnelRoutes(ctx.layout)) petalTunnel(ctx, shared, tunnelPetals, branch);
  tunnelPetals.mesh(ctx, shared, motion, 'syn:petals:tunnel', 520);
  crowns(ctx, shared, arches);
  buoyLines(ctx, shared);
  for (const arch of arches) {
    const f = trackPoint(ctx, arch.branch, arch.s, 0, LEG_TOP_H + 4, {} as TrackFrame);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color: SYN.magenta, intensity: 900, distance: 70 });
  }
};
