/**
 * JELLYFISH CORKSCREW (ride 5, s 1000-1756): the giant jellyfish in the core of the 540 degree turn, the bell the second tentacle
 * veil hangs from, and a trail of pods that leaps toward the upper turn (docs/tracks/synesthesia-ride-design.md, sections 2 and 4;
 * build part 21).
 *
 * The river climbs 42 m (water y 12 to 54) round a core 55 m wide (RIDE_ARC_CENTRES.corkscrew, radius 80, half width 25). This
 * file fills that core, hangs a bell over a veil, and builds NOTHING that stands in a channel:
 *
 *  THE GIANT. A jellyfish whose bell is GIANT.bellR (46 m, so it stands clear of the river's inner edge, 55 m from the axis, by
 *    9 m) across and GIANT.domeH tall. Its rim is seven tenths of the way up the climb, so a boat rises past it: at the start of the
 *    turn the bell hangs over the core, at the end it lies below. The dome is painted with a twelve-fold DMT mandala in the course's
 *    own light, with sixteen radial canals running down it and a ring of light on the rim, which is scalloped. Twenty-eight
 *    tentacles hang from the rim to the foot of the climb and six frilled oral arms from under the dome, each a ribbon that sways
 *    (period 11 s and more) and whips outward a little on each beat; a bead of light runs down each, one bead to a strand (the
 *    registered 72 m rhythm of SYN_PATTERNS.tentacles, at 6 m/s: 0.08 Hz). The swarm's own jellyfish (whales.ts) keep out of
 *    the core (JELLY_CORE_KEEP_OUT_M), so this is the only creature in it.
 *
 *  THE VEIL BELLS. The corkscrew has two tentacle veils to drive through (the layout's 'veil' curtains, RIDE_LANDMARKS.veilJellyA and
 *    veilJellyB: strands that hang from 26 m over the water down to 2.4 m, drawn by dynamic/neon/curtains.ts). The strands need
 *    something to hang from. Over a veil this file floats a bell as wide as the veil and 13 m tall, whose rim is 0.6 m above the
 *    strands' tops (26.6 m over the water at every lateral offset, the bank included: it is built from the track's own frames), so
 *    the veil reads as the underside of a jellyfish, and a boat that drives through it passes under the bell. The bell lifts a little on
 *    each beat (upward only: the clearance can only grow) and carries a light for the boats. IT ONLY STANDS WHERE IT FITS (canopyFits,
 *    tested against every channel's clear volume with the lift on top): the corkscrew climbs round itself, and the turn above the
 *    first veil (s 1250) is the corkscrew's own last stretch, 29 m over it and 21 m over its banked high edge, so that veil has no
 *    bell and its strands hang from the river above; the second veil (s 1500) has nothing over it and gets the full dome.
 *
 *  THE POD TRAIL. From the cache on the outer wall (RIDE_LANDMARKS.cacheCorkscrew) three leaps of glowing pods run toward the upper
 *    turn: each leap is an arc 72 m long outside the outer edge, and starts where the last ended, 3 m higher (and the river itself
 *    climbs 4.9 m in that distance), so the trail climbs the outside of the turn with it. Pods are 12 m apart along the arc
 *    (SYN_PATTERNS.notes, tiny steady emitters) and outside every channel's footprint. They do not move.
 *
 * TWO DRAWS. The giant's bell and the veil bells are one mesh (their materials are the same shader; an attribute says which is
 * which), the strands and the pods another: the course's draw budget is tight, and this piece is in view for most of a minute.
 *
 * THE RULES OF THE COURSE, KEPT
 *  - Nothing solid in any channel below 24 m over its water. The giant is inside the core (nothing of it, tentacles swaying
 *    included, comes within 4 m of the river's inner edge); the bells' rims are 26.6 m over the local water; the pods are outside
 *    the channels. All of it is checked against Clearance and again by tests/ride-setpieces-a.test.ts, independently. Geometry is
 *    built in WORLD coordinates, as the clearance suites read it.
 *  - No strobe, no overlay, no text. Everything is additive, see-through light on world meshes (they depth-test and write no depth),
 *    in the course's own jewel colours under the governed glow. The domes are a backdrop like the walls (the 'wall' class of ceilings,
 *    BACKDROP_LIGHT), with thin canals and rims in the brighter 'accent' class; a strand or a bell fades out within 16 m of the lens.
 *    The beat moves geometry and size (courseBeat, one smooth swell a beat); it never turns into brightness, and no audio band reaches
 *    the picture.
 *
 * CONTRACT with ride/index.ts: export `buildSynJelly`, a SceneryModule (ctx) => void, and keep the name. The registry culls everything
 * it adds to ctx.root by distance as one piece (560 m from its bounding sphere). Nothing animates on the CPU: the meshes' motion is
 * in their shaders, which read the runtime's time and the course's beat.
 */
import * as THREE from 'three/webgpu';
import { lerp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import { WORLD_SOFTEN, courseBeat, courseColor, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtPixelNode, dmtSignalNode } from '../../../../rendering/trip/dmt/mapping';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_ARC_CENTRES, RIDE_LANDMARKS, RIDE_RIDES } from '../../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule, TrackFrame } from '../../kit/types';
import { AttrGrid, SYN, SYN_PATTERNS, additiveMaterial, distanceFade, synShared, type SynShared } from '../synKit';

const TAU = Math.PI * 2;

const ride = RIDE_RIDES.find((r) => r.id === 'corkscrew');
if (!ride) throw new Error('jelly: RIDE_RIDES has no corkscrew ride');
/** The Jellyfish Corkscrew ride (RIDE_RIDES). */
export const CORKSCREW_S0: number = ride.s0;
export const CORKSCREW_S1: number = ride.s1;

// ───────────────────────────── 1. the numbers ─────────────────────────────

export const GIANT = {
  /** Radius of the bell's rim, m: 9 m inside the river's inner edge (55 m from the axis). */
  bellR: 46,
  /** Height of the dome over the rim, m, and how far the scalloped lappets hang below it. */
  domeH: 24,
  lappetH: 5,
  /** The lappets flare out by this share of the radius. */
  lappetFlare: 0.05,
  /** Where the rim stands on the climb, 0 the start of the turn and 1 its end. */
  rimShare: 0.7,
  /** How far below the climb's start the longest tentacle ends (above the sea), m. */
  footBelow: 6,
  tentacles: 28,
  arms: 6,
  /** Scallops on the rim, canals down the dome, and the fold order of the mandala on it. */
  scallops: 16,
  canals: 16,
  folds: 12,
  /** The tentacles and arms sway by this much at their tips, m, and whip outward by this on the beat. */
  swayM: 2.6,
  whipM: 1.8,
  /** The bell grows by this share of its radius on the beat and bobs by this much, m. */
  swellShare: 0.035,
  bobM: 1.4,
} as const;

/** The veil bells: as wide as the veil, this tall, rim this far over the water, and as long as they are wide. */
export const CANOPY = { domeH: 13, rimH: 26.6, scallopM: 0.4, lift: 1.1, lengthShare: 0.95, folds: 8, canals: 12 } as const;
/** How far inside the river's inner edge the giant's tentacles, swaying, always stay, m. */
export const GIANT_CLEAR_M = 4;

/** The widest a tentacle is at its top, m (an arm is twice that). */
export const STRAND_W0_M = 2.2;
/** A strand or a bell fades out between these distances from the lens, so passing close to one never fills the picture, m. */
export const NEAR_CLEAR_M = 6;
export const NEAR_FULL_M = 16;

/** One bead of light runs down each strand, once every SYN_PATTERNS.tentacles.periodM, at this speed, m/s. */
export const BEAD_M = SYN_PATTERNS.tentacles.periodM;
export const BEAD_MPS = 6;
/** The slowest a strand's sway is, seconds a cycle. */
export const SWAY_PERIOD_S = 11;

/** The pod trail: leaps of this length, each ending this much higher, arching this much, rising from this height over the edge. */
export const POD_TRAIL = { leaps: 3, leapM: 72, riseM: 3, arcM: 7, baseH: 3, outside: 4, belly: 3, radius: 0.95 } as const;
/** Pods are this far apart along the trail (the registered stray-note rhythm). */
export const POD_SPACING_M = SYN_PATTERNS.notes.periodM;

// ───────────────────────────── 2. the plan ─────────────────────────────

export interface Strand {
  /** 0 a tentacle from the rim, 1 an oral arm from under the dome. */
  kind: 0 | 1;
  /** Angle round the axis where it starts, radians, and its distance from the axis, m. */
  angle: number;
  radius: number;
  /** Height of its top, relative to the rim, m, and its length. */
  top: number;
  length: number;
  /** Turns of helix it makes on the way down, and how much it draws in toward the axis by its tip (share of its radius). */
  twist: number;
  draw: number;
  /** Width at the top and at the tip, m, and the ruffle of its edge (share of width). */
  w0: number;
  w1: number;
  frill: number;
  seed: number;
}

export interface GiantPlan {
  /** The axis of the corkscrew. */
  x: number;
  z: number;
  /** Heights of the rim and the crown, and where the longest strand ends (world y). */
  rimY: number;
  crownY: number;
  footY: number;
  strands: Strand[];
}

/** Water height at the start and at the end of the corkscrew, and the river's inner edge (distance from the axis), m. */
export function corkscrewFacts(ctx: BuildContext): { yStart: number; yEnd: number; innerEdge: number } {
  const sample = createTrackSample();
  ctx.spline.sampleAt(0, CORKSCREW_S0, 0, sample);
  const yStart = sample.cy;
  ctx.spline.sampleAt(0, CORKSCREW_S1, 0, sample);
  const yEnd = sample.cy;
  let inner = Infinity;
  const c = RIDE_ARC_CENTRES.corkscrew;
  for (let s = CORKSCREW_S0; s <= CORKSCREW_S1; s += 8) {
    ctx.spline.sampleAt(0, s, 0, sample);
    inner = Math.min(inner, Math.hypot(sample.cx - c.x, sample.cz - c.z) - sample.halfWidth);
  }
  return { yStart, yEnd, innerEdge: inner };
}

export function planGiant(ctx: BuildContext): GiantPlan {
  const { yStart, yEnd } = corkscrewFacts(ctx);
  const c = RIDE_ARC_CENTRES.corkscrew;
  const rimY = lerp(yStart, yEnd, GIANT.rimShare);
  const footY = yStart - GIANT.footBelow;
  const rnd = ctx.rng('syn:jelly:giant');
  const strands: Strand[] = [];
  const hang = rimY - footY;
  for (let k = 0; k < GIANT.tentacles; k++) {
    const angle = ((k + 0.5 + (rnd() - 0.5) * 0.5) / GIANT.tentacles) * TAU;
    const long = k % 2 === 0;
    strands.push({
      kind: 0, angle, radius: GIANT.bellR * (long ? 0.93 : 0.8), top: -1.5,
      length: (hang - 1.5) * (long ? 0.8 + rnd() * 0.2 : 0.45 + rnd() * 0.25),
      twist: (rnd() - 0.5) * 0.9, draw: 0.1 + rnd() * 0.2, w0: long ? STRAND_W0_M : STRAND_W0_M * 0.8, w1: 0.45, frill: 0.15, seed: rnd(),
    });
  }
  for (let k = 0; k < GIANT.arms; k++) {
    const angle = ((k + 0.5) / GIANT.arms) * TAU + rnd() * 0.3;
    strands.push({
      kind: 1, angle, radius: GIANT.bellR * (0.1 + rnd() * 0.1), top: GIANT.domeH * 0.45,
      length: hang * (0.4 + rnd() * 0.2), twist: 0.8 + rnd() * 0.5, draw: 0.2, w0: STRAND_W0_M * 2, w1: 1.2, frill: 0.35, seed: rnd(),
    });
  }
  return { x: c.x, z: c.z, rimY, crownY: rimY + GIANT.domeH, footY, strands };
}

/** The curtains of the layout that are this ride's tentacle veils, in lap order. */
export function veilCurtains(ctx: BuildContext): Array<{ s: number; u: number; width: number; height: number }> {
  return ctx.layout.curtains
    .filter((c) => c.branch === 0 && c.style === 'veil' && c.s >= CORKSCREW_S0 && c.s <= CORKSCREW_S1)
    .map((c) => ({ s: c.s, u: c.u, width: c.width, height: c.height }))
    .sort((a, b) => a.s - b.s);
}

export interface CanopyPlan {
  /** The veil it hangs over: main-loop distance, lateral centre and width, m. */
  s: number;
  u: number;
  width: number;
  /** Half extents of the bell over the river, along and across the track, m. */
  halfAlong: number;
  halfAcross: number;
  /** The rim's height over the local water, m. */
  rimH: number;
  domeH: number;
}

/** The bell each veil would have at full size, fitted or not. */
export function wantedCanopies(ctx: BuildContext): CanopyPlan[] {
  return veilCurtains(ctx).map((v) => ({
    s: v.s, u: v.u, width: v.width,
    halfAcross: v.width / 2 + 1, halfAlong: (v.width / 2 + 1) * CANOPY.lengthShare,
    rimH: v.height + (CANOPY.rimH - 26), domeH: CANOPY.domeH,
  }));
}

/** A point of a bell: (theta round it, phi down from the crown), over the track's own frame, so its height is over the LOCAL water. */
function canopyPoint(ctx: BuildContext, plan: CanopyPlan, theta: number, phi: number, rim: boolean, out: TrackFrame): TrackFrame {
  const rho = Math.sin(phi);
  const scallop = 0.5 + 0.5 * Math.cos(theta * 12);
  const h = plan.rimH + plan.domeH * Math.cos(phi) ** 0.9 - (rim ? scallop * CANOPY.scallopM : 0);
  return ctx.frame(0, plan.s + Math.cos(theta) * rho * plan.halfAlong, plan.u + Math.sin(theta) * rho * plan.halfAcross, h, out);
}

/**
 * Does the bell stand clear of every channel's clear volume, with the beat's lift on top? The corkscrew climbs round itself, so
 * the turn above the first veil is only 29 m over it (21 m over its high edge, which the bank lifts 8 m): a bell there is under that
 * turn's water, in its volume, and cannot be built.
 */
export function canopyFits(ctx: BuildContext, shared: SynShared, plan: CanopyPlan): boolean {
  const frame = {} as TrackFrame;
  for (let r = 0; r <= 8; r++) {
    for (let c = 0; c < 32; c++) {
      const phi = (Math.max(r, 0.2) / 8) * (Math.PI / 2);
      canopyPoint(ctx, plan, (c / 32) * TAU, phi, r === 8, frame);
      if (shared.clear.blocked(frame.x, frame.y + (1 - r / 8) * CANOPY.lift, frame.z, 0.8)) return false;
    }
  }
  return true;
}

/**
 * The bells that can be built: each veil's, at full height, or lower when something is over it (down to a flat disc), or none.
 */
export function planCanopies(ctx: BuildContext, shared: SynShared): CanopyPlan[] {
  const out: CanopyPlan[] = [];
  for (const wanted of wantedCanopies(ctx)) {
    for (const domeH of [wanted.domeH, wanted.domeH * 0.6, wanted.domeH * 0.3]) {
      const plan = { ...wanted, domeH };
      if (canopyFits(ctx, shared, plan)) {
        out.push(plan);
        break;
      }
    }
  }
  return out;
}

export interface Pod {
  /** World position, the track distance it is beside, and its look. */
  x: number; y: number; z: number;
  s: number;
  phase: number;
  hue: number;
}

/** Where a pod of the trail stands: `s` along the main loop, `u` beyond the outer edge and `h` over that edge's water. */
function trailAt(ctx: BuildContext, side: -1 | 1, leap: number, f: number, out: TrackFrame): TrackFrame {
  const s = RIDE_LANDMARKS.cacheCorkscrew.s + (leap + f) * POD_TRAIL.leapM;
  ctx.frame(0, s, 0, 0, out);
  const u = side * (out.halfWidth + POD_TRAIL.outside + POD_TRAIL.belly * Math.sin(Math.PI * f));
  const h = POD_TRAIL.baseH + (leap + f) * POD_TRAIL.riseM + POD_TRAIL.arcM * Math.sin(Math.PI * f);
  return ctx.frame(0, s, u, h, out);
}

export function planPods(ctx: BuildContext, shared: SynShared): Pod[] {
  const side = RIDE_LANDMARKS.cacheCorkscrew.side;
  const frame = {} as TrackFrame;
  // the path at quarter-metre steps, then a pod at every POD_SPACING_M of its length (to within a step)
  const path: Array<{ x: number; y: number; z: number; s: number }> = [];
  const steps = POD_TRAIL.leapM * 4;
  for (let leap = 0; leap < POD_TRAIL.leaps; leap++) {
    for (let i = 0; i <= steps; i++) {
      if (leap > 0 && i === 0) continue;
      trailAt(ctx, side, leap, i / steps, frame);
      path.push({ x: frame.x, y: frame.y, z: frame.z, s: frame.s });
    }
  }
  const rnd = ctx.rng('syn:jelly:pods');
  const out: Pod[] = [];
  let run = 0;
  let next = 0;
  for (let i = 0; i < path.length; i++) {
    if (i > 0) run += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y, path[i]!.z - path[i - 1]!.z);
    if (run + 1e-6 < next) continue;
    next += POD_SPACING_M;
    const p = path[i]!;
    // a pod in a channel's clear volume would be something to hit: it is left out
    if (shared.clear.blocked(p.x, p.y, p.z, POD_TRAIL.radius + 1.5)) continue;
    out.push({ x: p.x, y: p.y, z: p.z, s: p.s, phase: rnd() * TAU, hue: out.length * 0.083 });
  }
  return out;
}

// ───────────────────────────── 3. geometry ─────────────────────────────

/** The domes of the jellyfish piece (the giant's bell and the veil bells) are one mesh; the attributes tell them apart. */
export const DOME_ATTRIBUTES = [['aBell', 4], ['aAng', 1], ['aSty', 3]] as const;

/**
 * The giant's bell added to `grid`, in WORLD coordinates (like everything else a module adds to ctx.root: the clearance tests read
 * the geometry as it stands): rows from the crown down the dome, then the scalloped lappets, about the axis `plan` at the height of
 * its rim. aBell = [disc x, disc y, t 0 crown .. 1 lappet's edge, hue turns]; the disc coordinates are the vertex's offset from the
 * axis in bell radii, so the shader can swell the bell outward with them. aAng = the angle round, in turns. aSty = [fold order of the
 * mandala, canals round it, 1 for the giant].
 */
export function addBell(grid: AttrGrid, plan: Pick<GiantPlan, 'x' | 'z' | 'rimY'>, detail: number): void {
  const rows = Math.max(10, Math.round(18 * detail));
  const cols = Math.max(24, Math.round(64 * detail));
  const domeRows = Math.round(rows * 0.8);
  const R = GIANT.bellR;
  grid.grid(rows + 1, cols + 1, (r, c, out) => {
    const theta = (c / cols) * TAU;
    const scallop = 0.5 + 0.5 * Math.cos(theta * GIANT.scallops);
    let rho: number;
    let y: number;
    let t: number;
    if (r <= domeRows) {
      // the dome: a flattened sphere from the crown to the rim line
      const phi = (Math.max(r, 0.2) / domeRows) * (Math.PI / 2);
      rho = Math.sin(phi);
      y = GIANT.domeH * Math.cos(phi) ** 0.9;
      t = (r / domeRows) * 0.84;
    } else {
      // the lappets: out a little and down, deeper in the middle of each scallop
      const f = (r - domeRows) / (rows - domeRows);
      rho = 1 + GIANT.lappetFlare * f;
      y = -GIANT.lappetH * f * (0.35 + 0.65 * scallop);
      t = 0.84 + 0.16 * f;
    }
    out[0] = plan.x + Math.cos(theta) * rho * R;
    out[1] = plan.rimY + y;
    out[2] = plan.z + Math.sin(theta) * rho * R;
    return [Math.cos(theta) * rho, Math.sin(theta) * rho, t, (theta / TAU) * 0.5 + t * 0.2, c / cols, GIANT.folds, GIANT.canals, 1];
  });
}

/**
 * The veil bells added to `grid`: a dome over a veil, built from the track's own frames, so its rim is `rimH` over the LOCAL water at
 * every point (the bank included). Rows from the crown to a scalloped rim, columns round it; same attributes as the giant's, with 0
 * in the last.
 */
export function addCanopies(grid: AttrGrid, ctx: BuildContext, plans: readonly CanopyPlan[], detail: number): void {
  const rows = Math.max(6, Math.round(10 * detail));
  const cols = Math.max(20, Math.round(40 * detail));
  const frame = {} as TrackFrame;
  plans.forEach((plan, index) => {
    grid.grid(rows + 1, cols + 1, (r, c, out) => {
      const theta = (c / cols) * TAU;
      const phi = (Math.max(r, 0.2) / rows) * (Math.PI / 2);
      const rho = Math.sin(phi);
      canopyPoint(ctx, plan, theta, phi, r === rows, frame);
      out[0] = frame.x;
      out[1] = frame.y;
      out[2] = frame.z;
      const t = r / rows;
      return [Math.cos(theta) * rho, Math.sin(theta) * rho, t, index * 0.37 + (theta / TAU) * 0.3 + t * 0.2, c / cols, CANOPY.folds, CANOPY.canals, 0];
    });
  });
}

/** The geometry of the domes: the giant's bell and the veil bells that fit. Padded for the swell, the bob and the crown's lift. */
export function domeGeometry(ctx: BuildContext, giant: GiantPlan, canopies: readonly CanopyPlan[], detail: number): THREE.BufferGeometry {
  const grid = new AttrGrid(DOME_ATTRIBUTES);
  addBell(grid, giant, detail);
  addCanopies(grid, ctx, canopies, detail);
  const g = grid.build()!;
  g.boundingSphere!.radius += GIANT.bobM + GIANT.bellR * GIANT.swellShare + CANOPY.lift + 1;
  return g;
}

/** Vertices round one pod: a diamond of three rings (the poles and the equator) of this many segments. */
export const POD_SEGMENTS = 4;
export const POD_VERTICES = 3 * (POD_SEGMENTS + 1);

/**
 * The strands and the pods, in world coordinates, as ONE mesh. aTen = [m along, across -1..1, seed, strand length m]; aKind = 0 a
 * tentacle, 1 an arm, 2 a pod; aDir = the horizontal unit vector from the axis out to the strand there (the way it whips on the beat).
 * A pod is a diamond of 3 x (POD_SEGMENTS + 1) vertices with its hue in the seed, m along 0 and length 1: nothing moves it.
 */
export function strandGeometry(plan: GiantPlan, pods: readonly Pod[], detail: number): THREE.BufferGeometry {
  const links = Math.max(8, Math.round(16 * detail));
  const grid = new AttrGrid([['aTen', 4], ['aKind', 1], ['aDir', 2]]);
  for (const st of plan.strands) {
    grid.grid(links + 1, 2, (r, c, out) => {
      const f = r / links;
      const angle = st.angle + st.twist * f * TAU;
      const rho = st.radius * (1 - st.draw * f);
      const cx = Math.cos(angle) * rho;
      const cz = Math.sin(angle) * rho;
      const half = (lerp(st.w0, st.w1, f) * (1 + st.frill * Math.sin(f * st.length * 0.75 + st.seed * TAU))) / 2;
      const side = c === 0 ? -1 : 1;
      out[0] = plan.x + cx - Math.sin(angle) * half * side;
      out[1] = plan.rimY + st.top - f * st.length;
      out[2] = plan.z + cz + Math.cos(angle) * half * side;
      return [f * st.length, side, st.seed, st.length, st.kind, Math.cos(angle), Math.sin(angle)];
    });
  }
  for (const pod of pods) {
    grid.grid(3, POD_SEGMENTS + 1, (r, c, out) => {
      const theta = (c / POD_SEGMENTS) * TAU;
      const ring = r === 1 ? POD_TRAIL.radius : 0;
      out[0] = pod.x + Math.cos(theta) * ring;
      out[1] = pod.y + (r - 1) * POD_TRAIL.radius;
      out[2] = pod.z + Math.sin(theta) * ring;
      return [0, 0, pod.hue, 1, 2, 0, 0];
    });
  }
  const g = grid.build()!;
  // sway and whip move a tip by SWAY + WHIP
  g.boundingSphere!.radius += GIANT.swayM + GIANT.whipM + 1;
  return g;
}

// ───────────────────────────── 4. materials ─────────────────────────────

/**
 * The level of a painted dome. A bell this big fills a corner of the picture and its layers add, so it is a BACKDROP like the walls
 * (courseColor's own 'wall' class: its ceiling and BACKDROP_LIGHT); only its canals and the ring of its rim, thin lines, are 'accent'.
 */
export const DOME_LEVEL = 1;

/** 0 at NEAR_CLEAR_M from the lens, 1 from NEAR_FULL_M on. */
function nearFade(): Node {
  return T.smoothstep(NEAR_CLEAR_M, NEAR_FULL_M, T.length(T.positionView));
}

/**
 * The domes: the course's mandala in its own fold order on a see-through bell, canals of jewel light down it and a ring of light on
 * the rim. Additive, so it can only add light: the river, the boat and the way ahead stay in plain view behind it. The giant swells
 * outward on the beat (by a share of its radius) and bobs; a veil bell only lifts its crown, upward, so its clearance can only grow.
 */
function domeMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = additiveMaterial('syn:jelly:dome');
  const a: Node = T.attribute('aBell', 'vec4'); // disc x, disc y, t, hue
  const ang: Node = T.attribute('aAng', 'float'); // turns round
  const sty: Node = T.attribute('aSty', 'vec3'); // fold order, canals, 1 for the giant
  const swell = courseBeat(trip);
  // the disc coordinates are the vertex's offset from the axis in bell radii: the giant swells outward along them
  const bob = T.sin(shared.time.mul(0.55)).mul(GIANT.bobM);
  const giantMove = T.vec3(a.x, 0, a.y).mul(swell.mul(GIANT.swellShare * GIANT.bellR)).add(T.vec3(0, bob, 0));
  const canopyMove = T.vec3(0, T.float(1).sub(a.z).mul(swell).mul(CANOPY.lift), 0);
  m.positionNode = T.positionLocal.add(T.mix(canopyMove, giantMove, sty.z));
  m.colorNode = T.Fn(() => {
    const p = a.xy.mul(1.18).toVar();
    const px = dmtPixelNode(p).mul(WORLD_SOFTEN).toVar();
    const own = T.vec4(trip.dmt.a.xyz, sty.x);
    const signal = dmtSignalNode('mandala', p, px, trip.dmt, trip.detail, own);
    const dome = courseColor(trip, signal, { hue: a.w, level: T.mix(T.float(DOME_LEVEL * 0.9), T.float(DOME_LEVEL), sty.z), glow: 0.18 })
      .mul(T.smoothstep(0.02, 0.4, a.z).mul(0.4).add(0.6));
    // canals: a line of jewel light every 1 / canals of a turn, from just under the crown to the rim
    const d = T.abs(T.fract(ang.mul(sty.y).add(0.5)).sub(0.5));
    const canal = T.smoothstep(0.06, 0.02, d).mul(T.smoothstep(0.03, 0.14, a.z));
    // the rim: a ring of light where the dome ends
    const ring = T.smoothstep(0.8, 0.85, a.z).mul(T.smoothstep(1.0, 0.94, a.z));
    const jewel = worldGradeNode(trip, dmtJewelNode(a.w.add(a.z.mul(0.3)).add(trip.dmt.hue)), 'accent').mul(trip.uGlow);
    const lit = dome.add(jewel.mul(canal.mul(0.7).add(ring.mul(0.9))));
    return T.vec4(lit.mul(distanceFade(900, 1500)).mul(nearFade()), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/**
 * The strands and the pods: ribbons of see-through jewel light, each with one bead running down it, and small diamonds of jewel
 * light. The strands sway (periods of SWAY_PERIOD_S and more) and whip outward on the beat, more toward the tip; that is geometry
 * and the registered pattern's own period. A pod has no length (f = 0), so nothing moves it; it is steady light.
 * aTen = [m along, across, seed (a pod's hue), length]; aKind 0 tentacle, 1 arm, 2 pod.
 */
function strandMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = additiveMaterial('syn:jelly:strands');
  const a: Node = T.attribute('aTen', 'vec4');
  const kind: Node = T.attribute('aKind', 'float');
  const dir: Node = T.attribute('aDir', 'vec2');
  const swell = courseBeat(trip);
  const f = a.x.div(a.w);
  const tip = T.pow(f, 1.4);
  const phase = a.z.mul(TAU);
  const sway = TAU / SWAY_PERIOD_S;
  const outward = T.vec3(dir.x, 0, dir.y);
  const amp = T.mix(T.float(GIANT.swayM), T.float(GIANT.swayM * 0.55), T.min(kind, 1));
  const dx = T.sin(shared.time.mul(sway).add(phase).add(f.mul(2.2))).mul(amp).mul(tip);
  const dz = T.cos(shared.time.mul(sway * 0.8).add(phase.mul(1.7))).mul(amp).mul(tip);
  m.positionNode = T.positionLocal.add(T.vec3(dx, 0, dz)).add(outward.mul(swell.mul(GIANT.whipM).mul(tip)));
  m.colorNode = T.Fn(() => {
    // one bead to a strand, running down it: BEAD_M is the registered rhythm, BEAD_MPS its speed
    const run = a.x.div(BEAD_M).sub(shared.time.mul(BEAD_MPS / BEAD_M)).add(a.z).toVar();
    const bead = T.smoothstep(0.34, 0.12, T.abs(T.fract(run).sub(0.5)));
    const hue = a.z.mul(0.7).add(T.floor(run).mul(0.19)).add(kind.mul(0.3));
    const across = T.float(1).sub(a.y.mul(a.y));
    const strand = dmtJewelNode(hue.add(trip.dmt.hue)).mul(bead.mul(1.15).add(0.16)).mul(f.mul(-0.4).add(1)).mul(across);
    const pod = dmtJewelNode(a.z.add(trip.dmt.hue)).mul(1.4);
    const light = T.select(kind.greaterThan(1.5), pod, strand);
    return T.vec4(worldGradeNode(trip, light, 'accent').mul(trip.uGlow).mul(distanceFade(900, 1500)).mul(nearFade()), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 5. the module ─────────────────────────────

export const buildSynJelly: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const detail = ctx.q.detail;
  const giant = planGiant(ctx);
  const canopies = planCanopies(ctx, shared);
  const pods = planPods(ctx, shared);

  // ONE mesh for every dome (the giant's bell and the veil bells that fit), one for the strands and the pods: two draws
  shared.addMesh(ctx, new THREE.Mesh(domeGeometry(ctx, giant, canopies, detail), shared.own(domeMaterial(shared))), 'syn:jelly:domes');
  shared.addMesh(ctx, new THREE.Mesh(strandGeometry(giant, pods, detail), shared.own(strandMaterial(shared))), 'syn:jelly:strands');

  // a light in the core for the boats, and one under each veil bell that was built
  ctx.lights.add({ x: giant.x, y: giant.rimY - 8, z: giant.z, color: SYN.cyan, intensity: 2200, distance: 120 });
  const frame = {} as TrackFrame;
  canopies.forEach((plan, i) => {
    ctx.frame(0, plan.s, plan.u, 12, frame);
    ctx.lights.add({ x: frame.x, y: frame.y, z: frame.z, color: i % 2 === 0 ? SYN.teal : SYN.magenta, intensity: 1500, distance: 70 });
  });
};

/**
 * How far from the axis anything of the giant can reach, m: the scalloped rim at the top of a beat, or the farthest tentacle with its
 * sway (a circle of GIANT.swayM in each of two directions at once), its whip and half its width. It stays GIANT_CLEAR_M inside the
 * river's inner edge, and inside the swarm's keep-out (whales.ts JELLY_CORE_KEEP_OUT_M).
 */
export function giantReach(): number {
  const bell = GIANT.bellR * (1 + GIANT.lappetFlare) * (1 + GIANT.swellShare);
  const strand = GIANT.bellR * 0.93 + GIANT.swayM * Math.SQRT2 + GIANT.whipM + STRAND_W0_M / 2;
  return Math.max(bell, strand);
}
