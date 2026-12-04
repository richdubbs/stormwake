/**
 * SECRET C, THE THIRD EYE: the room (docs/tracks/synesthesia-ride-design.md, section 3 and appendix C; part 15 of the build).
 *
 * Branch 3 ('third-eye'), 404 m, half width 10, water y 39-55 (it floats over the park inside the coaster's turns; no terrain:
 * SYNESTHESIA_OMIT_RANGES). A level doorway s 2270-2385 on the inner (right) side of the coaster's east leg, closed by a
 * jellyfish iris: the layout gate 'third-eye-iris' (branch 3, s 66, style 'iris'), which never shuts (open for the whole of
 * its 6.4 s period; what follows about opening and closing is how the room answers any gate's openness). The iris itself
 * (blades, arch, lamps) is the neon set's (dynamic/neon/gates.ts); this file builds the jellyfish it is the eye of.
 *
 * WHAT YOU SEE
 *  - FROM THE MAIN. A giant jellyfish bell hovers on the inner side of the east leg: a dome 58 m over the water at its crown and 42 m
 *    wide, 288 m long, highest over the pupil and falling away to the eyelid at the iris and to the tail, painted with the course's
 *    `eyes` and `mandala` shell. Its mouth is a low eyelid round the closed iris (a lotus sigil with three petals lit hangs over
 *    it, glowing motes drift along the water into it). The walls between its pillars are left out, so the whole park (the lagoon,
 *    the lift, the half-pipe, the corkscrew) shows through the windows below the canopy; tentacles hang from the foot of every
 *    pillar, strung with travelling beads.
 *  - THE REVEAL. Past the iris the eyelid opens to a hall twice as wide and twice as high.
 *  - THE PUPIL. High over the gold pod (the route's gold pickup, RIDE_ROUTE_ITEMS) a great eye is painted on the dome, conformed to
 *    its surface: its gold pupil DILATES with the iris at the mouth (the sim's own gate openness, so the picture is what the
 *    gate decided; on a menu backdrop the same schedule) and its colours turn from violet to teal as the gate opens. Six oral
 *    arms hang round it and a gold light stands over the pod. (No shaft of light down to the pod: it would stand in the middle of
 *    the view ahead, and the pod already has its own beacon.)
 *
 * RULES KEPT (the fairness contract and the owner's)
 *  - Everything solid-looking is 24 m or more over the water of EVERY channel (the shell is the kit's, built to that rule and to
 *    the brightness floor; the oculus lies 0.6 m inside the dome, the arms end 4 m over the 24 m line, the sigil is
 *    above the eyelid, the tentacles are cut where they would meet a channel). The motes are tiny intangible lights
 *    (an InstancedMesh, like the iris blades) and drift only along the route's own approach.
 *  - Nothing repeats faster than the registry allows: pillars every 64 m (SYN_PATTERNS.roomRibs, 1.95 Hz at 125 m/s), the tentacle
 *    clusters hang at the pillars (the same 64 m rhythm; each strand is a thin emitter), motes 12 m apart (SYN_PATTERNS.notes), the
 *    spokes of the eye's iris at SYN_PATTERNS.roomShell's own 0.09 contrast (the eye itself, the sigil and the arms are single
 *    objects, not a pattern). The pupil dilates in 0.35 s once per 3.2 s, the beads run down a strand at 0.8 Hz. No overlay, no
 *    screen effect, no text; brightness only through the governed glow.
 *
 * CONTRACT with interiors/index.ts: export `buildThirdEyeInterior` with this signature. Everything it adds to ctx.root is culled
 * by distance as one room; one DynamicPart (the dilation and the motes) allocates nothing per frame.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { clamp, lerp, smoothstep } from '../../../../core/math';
import { createTrackSample, type TrackLayout } from '../../../../core/types';
import { courseBeat, worldGradeNode } from '../../../../rendering/trip/courseDmt';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { TrackSpline } from '../../../TrackSpline';
import { GATE_EASE_S, builtOpen, gateLead, gateOpenAt } from '../../dynamic/neon/gates';
import type { BuildContext, DynamicPart, TrackFrame } from '../../kit/types';
import {
  AttrGrid, CLEAR_H, SYN, SYN_PATTERNS, additiveMaterial, depthHaze, distanceFade, lumaMatched, opaqueMaterial,
  type Clearance, type SynShared, type V3,
} from '../synKit';
import {
  ROOM_CEILING_MIN_M, ROOM_CEILING_SPARE_M, ROOM_FLOOR_SHARE, ROOM_MIN_GAP_M, ROOM_PROFILE, buildShell, roomLights,
  roomSection, sigilPetalLit, type InteriorBuilder, type RoomInfo, type RoomProfile,
} from './kit';

// ───────────────────────────── 1. the numbers ─────────────────────────────

export const EYE = {
  /** The eyelid round the iris and the bell over the pupil: crown over the centre water, wall gap. */
  mouth: { crownH: 27.5, wallGap: 5.5 },
  peak: { crownH: 58, wallGap: 11 },
  /**
   * The bell is a hump about the pupil: 1 - |t|^humpPower, t = distance from the pupil over its distance to the iris. At 2.4 it is
   * steepest at the eyelid (0.54 m of crown per metre of route) and round at the top.
   */
  humpPower: 2.4,
  /** Where the wall turns into the dome, as a share of the climb to the crown. */
  spring: 0.58,
  squareness: 2,
  /** The bell ends this far past the pupil, and starts no more than `mouthLead` m before the iris. */
  tailLength: 96,
  mouthLead: 4,
  /** A pillar is this far each side of its rib; walls between pillars are left out from `windowFrom` m past the iris. */
  pillarHalf: 6,
  windowFrom: 36,
  /** Triangles whose tallest vertex is below this share of the section's height are the water-edge foot, never a window. */
  footShare: 0.09,
  /** The great eye on the dome: radius, the pupil's radius as a share of it closed and open, spokes of the iris. */
  oculusRadius: 13,
  pupilClosed: 0.3,
  pupilOpen: 0.5,
  spokes: 12,
  /** The oculus lies this far inside the dome. */
  oculusDrop: 0.6,
  /** Oral arms: how many hang round the pupil, their ring radius and length, m. */
  arms: 6,
  armRing: 8.5,
  armLength: 22,
  /** The arms stop this far over the 24 m line. */
  armSpare: 4,
  /** Tentacles: strands per pillar and side, their length range, m, and half width at the root and the tip. */
  strands: 5,
  strandLength: [30, 44] as const,
  strandHalf: [0.75, 0.2] as const,
  /** Where the lotus sigil hangs: metres before the iris, and its centre height and radius over the water. */
  sigilBefore: 4,
  sigilHeight: 34,
  sigilRadius: 4.5,
  /** The motes: metres of the main they drift along before the mouth, their speed, m/s, and their size, m. */
  noteLead: 130,
  noteSpeed: 9,
  noteSize: 0.34,
  /** The iris's colours, in turns of the jewel wheel: closed (violet) and open (teal). */
  hueClosed: 0.14,
  hueOpen: 0.44,
} as const;

/** Where the registered patterns put the repeats: pillars (and the tentacle clusters at them) and motes. */
export const EYE_PILLAR_M = SYN_PATTERNS.roomRibs.periodM;
export const EYE_NOTE_M = SYN_PATTERNS.notes.periodM;

// ───────────────────────────── 2. the plan ─────────────────────────────

export interface EyePlan {
  readonly branch: number;
  readonly length: number;
  /** Half width of the route's water at the pupil. */
  readonly hw: number;
  /** The iris gate: its route distance, index in layout.gates (the sim's world.gateOpen), and its box. */
  readonly gateS: number;
  readonly gateIndex: number;
  readonly gateWidth: number;
  readonly gateHeight: number;
  /** The gold pod: route distance. The pupil of the great eye is over it. */
  readonly pupilS: number;
  /** Petal of this secret on the counter lotus (0..9): the lit petal of the sigil. */
  readonly petal: number;
  /** The bell's range on the route. */
  readonly s0: number;
  readonly s1: number;
  /** Pillars: the kit's neon ribs, `EYE_PILLAR_M` apart, placed so that the pupil lies between two of them. */
  readonly ribs: readonly number[];
  /** Route-distance ranges whose walls (below the dome) are left out: the windows on the park. */
  readonly windows: ReadonlyArray<readonly [s0: number, s1: number]>;
}

export function planThirdEye(
  layout: Pick<TrackLayout, 'gates' | 'pickups' | 'branches'>, spline: TrackSpline, room: Pick<RoomInfo, 'branch' | 'length'>,
): EyePlan {
  const gateIndex = layout.gates.findIndex((g) => g.branch === room.branch);
  const gate = gateIndex >= 0 ? layout.gates[gateIndex]! : null;
  const gateS = gate ? gate.s : room.length * 0.16;
  const gold = layout.pickups.filter((p) => p.branch === room.branch && p.kind === 'gold').sort((a, b) => a.s - b.s)[0];
  const pupilS = gold ? gold.s : room.length * 0.5;
  const s1 = Math.min(pupilS + EYE.tailLength, room.length - 80);
  // pillars (the kit's ribs: s0 + P/2 + k P) fall P/2 either side of the pupil, and the bell starts at the iris: the first pillar line
  // that is not more than `mouthLead` m before it (the iris stands in the mouth of the bell, the sigil in clear air over it)
  const n = Math.max(1, Math.floor((pupilS - (gateS - EYE.mouthLead)) / EYE_PILLAR_M));
  let s0 = pupilS - EYE_PILLAR_M * n;
  while (s0 < 0) s0 += EYE_PILLAR_M;
  const ribs: number[] = [];
  for (let s = s0 + EYE_PILLAR_M * 0.5; s < s1 - 4; s += EYE_PILLAR_M) ribs.push(s);
  const windows: Array<[number, number]> = [];
  ribs.forEach((rib, k) => {
    if (rib < gateS + EYE.windowFrom) return;
    const next = k + 1 < ribs.length ? ribs[k + 1]! - EYE.pillarHalf : s1 + 1;
    if (next > rib + EYE.pillarHalf) windows.push([rib + EYE.pillarHalf, next]);
  });
  const q = createTrackSample();
  spline.sampleAt(room.branch, pupilS, 0, q);
  const petal = layout.branches[room.branch]?.secret?.petal ?? 2;
  return {
    branch: room.branch, length: room.length, hw: q.halfWidth, gateS, gateIndex, gateWidth: gate?.width ?? 18,
    gateHeight: gate?.height ?? 12, pupilS, petal, s0, s1, ribs, windows,
  };
}

/** How far into the hump of the bell route distance `s` is: 0 at the iris (and before it), 1 over the pupil, falling past it. */
export function bellShare(plan: Pick<EyePlan, 'gateS' | 'pupilS'>, s: number): number {
  const half = Math.max(1, plan.pupilS - plan.gateS);
  const t = clamp((s - plan.pupilS) / half, -1, 1);
  return 1 - Math.pow(Math.abs(t), EYE.humpPower);
}

/** The bell's cross-section at route distance `s`: an eyelid at the iris, a dome over the pupil, falling away to the tail. */
export function eyeProfile(plan: EyePlan, s: number): RoomProfile {
  const bell = bellShare(plan, s);
  const blend = (key: 'crownH' | 'wallGap'): number => lerp(EYE.mouth[key], EYE.peak[key], bell);
  return {
    ...ROOM_PROFILE, crownH: blend('crownH'), wallGap: blend('wallGap'), spring: EYE.spring, squareness: EYE.squareness, closure: 1,
  };
}

/**
 * Height of the dome over the CENTRE-line water at lateral offset `u` (the superellipse of kit.roomSection, exactly: every arch
 * vertex of the shell lies on it). Beyond the wall it is the spring line.
 */
export function domeHeight(profile: RoomProfile, hw: number, bankTan: number, u: number): number {
  const W = hw + Math.max(ROOM_MIN_GAP_M, profile.wallGap);
  const hCrown = Math.max(profile.crownH, hw * Math.abs(bankTan) + ROOM_CEILING_MIN_M + ROOM_CEILING_SPARE_M + 2);
  const hEdge = (u < 0 ? -1 : 1) * hw * bankTan;
  const hSpring = hEdge + clamp(profile.spring, 0.2, 0.95) * (hCrown - hEdge);
  const n = clamp(profile.squareness, 2, 8);
  const f = Math.min(1, Math.abs(u) / W);
  const arch = hSpring + (hCrown - hSpring) * Math.pow(Math.max(0, 1 - Math.pow(f, n)), 1 / n);
  // over the channel the kit lifts the arch to the 24 m rule (plus its spare) wherever the profile asked for less
  return Math.abs(u) <= hw ? Math.max(arch, u * bankTan + ROOM_CEILING_MIN_M + ROOM_CEILING_SPARE_M) : arch;
}

export function inWindow(plan: Pick<EyePlan, 'windows'>, s: number): boolean {
  for (const [a, b] of plan.windows) if (s >= a && s <= b) return true;
  return false;
}

/** The height share (0..1 of the section, as the shell's `aShell.z`) at which the wall turns into the dome at station `s`. */
export function springShare(spline: TrackSpline, plan: EyePlan, s: number): number {
  const q = createTrackSample();
  spline.sampleAt(plan.branch, s, 0, q);
  const section = roomSection(q.halfWidth, q.bankTan, eyeProfile(plan, s), 8);
  const span = Math.max(1e-6, section.hMax - section.hMin);
  const left = (section.left[4]!.h - section.hMin) / span;
  const right = (section.right[section.right.length - 5]!.h - section.hMin) / span;
  return Math.max(left, right);
}

/**
 * Leave the walls out of the windows: a triangle whose centre is in a window and whose tallest vertex is on or below the spring line
 * (and above the water-edge foot) is dropped, so a window runs from the foot's deck to the canopy. Returns how many were dropped.
 */
export function carveWindows(geometry: THREE.BufferGeometry, plan: Pick<EyePlan, 'windows'>, spring: (s: number) => number): number {
  const index = geometry.getIndex();
  const shell = geometry.getAttribute('aShell');
  if (!index || !shell) return 0;
  const kept: number[] = [];
  let dropped = 0;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    const b = index.getX(i + 1);
    const c = index.getX(i + 2);
    const s = (shell.getY(a) + shell.getY(b) + shell.getY(c)) / 3;
    if (inWindow(plan, s)) {
      const top = Math.max(shell.getZ(a), shell.getZ(b), shell.getZ(c));
      if (top > EYE.footShare && top <= spring(s) + 1e-3) {
        dropped++;
        continue;
      }
    }
    kept.push(a, b, c);
  }
  geometry.setIndex(kept);
  return dropped;
}

/** Radius of the pupil as a share of the oculus, at gate openness 0..1. */
export function pupilShare(open: number): number {
  return lerp(EYE.pupilClosed, EYE.pupilOpen, clamp(open, 0, 1));
}

// ───────────────────────────── 3. geometry ─────────────────────────────

/** Indexed geometry with the glow attributes: aGlow (kind, along 0..1, hue, phase) and aSide (-1..1 across a ribbon). */
class GlowGeometry {
  private readonly pos: number[] = [];
  private readonly glow: number[] = [];
  private readonly side: number[] = [];
  private readonly index: number[] = [];
  private count = 0;

  get triangles(): number { return this.index.length / 3; }

  vertex(p: Readonly<V3>, kind: number, along: number, hue: number, phase: number, side: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.glow.push(kind, along, hue, phase);
    this.side.push(side);
    return this.count++;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }

  /** An upright strip through `points`, `half[i]` wide each side along the unit horizontal `axis`. */
  ribbon(
    points: readonly Readonly<V3>[], half: readonly number[], axis: Readonly<V3>, kind: number, hue: number, phase: number,
  ): void {
    let previous = -1;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      const w = half[i]!;
      const along = i / Math.max(1, points.length - 1);
      const a = this.vertex([p[0] - axis[0] * w, p[1], p[2] - axis[2] * w], kind, along, hue, phase, -1);
      const b = this.vertex([p[0] + axis[0] * w, p[1], p[2] + axis[2] * w], kind, along, hue, phase, 1);
      if (previous >= 0) this.quad(previous, previous + 1, b, a);
      previous = a;
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.index.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 4));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(this.side, 1));
    g.setIndex(this.index);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** aGlow.x of each kind of mark. */
export const EYE_KIND = { tentacle: 0, arm: 1, sigil: 2 } as const;

interface Scratch {
  sample: ReturnType<typeof createTrackSample>;
  frame: TrackFrame;
}

const scratch = (): Scratch => ({ sample: createTrackSample(), frame: {} as TrackFrame });

/** The point of the dome at (s, u), `drop` m inside the shell. */
function domePoint(
  ctx: Pick<BuildContext, 'spline'>, plan: EyePlan, sc: Scratch, s: number, u: number, drop: number, out: V3 = [0, 0, 0],
): V3 {
  const q = sc.sample;
  ctx.spline.sampleAt(plan.branch, s, 0, q);
  const h = domeHeight(eyeProfile(plan, s), q.halfWidth, q.bankTan, u) - drop;
  out[0] = q.cx + q.rx * u;
  out[1] = q.cy + h;
  out[2] = q.cz + q.rz * u;
  return out;
}

/** The great eye: a polar disc on the dome over the pupil. aEye is the place on the disc, -1..1. */
export function oculusGeometry(ctx: BuildContext, plan: EyePlan, detail = ctx.q.detail): THREE.BufferGeometry | null {
  const sc = scratch();
  const rings = Math.max(8, Math.round(12 * detail));
  const around = Math.max(24, Math.round(64 * detail));
  const grid = new AttrGrid([['aEye', 2]]);
  grid.grid(rings + 1, around + 1, (r, c, out) => {
    const rho = r / rings;
    const theta = (c / around) * Math.PI * 2;
    const along = Math.cos(theta) * rho * EYE.oculusRadius;
    const across = Math.sin(theta) * rho * EYE.oculusRadius;
    domePoint(ctx, plan, sc, plan.pupilS + along, across, EYE.oculusDrop, out);
    return [Math.cos(theta) * rho, Math.sin(theta) * rho];
  });
  return grid.build();
}

/** Six oral arms hang from the ring round the pupil, as crossed ribbons that sway; each ends well over the 24 m line. */
function addArms(g: GlowGeometry, ctx: BuildContext, plan: EyePlan, sc: Scratch): number {
  let made = 0;
  const rng = ctx.rng('syn:eye:arms');
  for (let k = 0; k < EYE.arms; k++) {
    const theta = (k / EYE.arms) * Math.PI * 2 + 0.35;
    const s = plan.pupilS + Math.cos(theta) * EYE.armRing;
    const u = Math.sin(theta) * EYE.armRing;
    const top = domePoint(ctx, plan, sc, s, u, EYE.oculusDrop + 0.3);
    const q = sc.sample;
    const floor = q.cy + u * q.bankTan + CLEAR_H + EYE.armSpare;
    const length = Math.min(EYE.armLength, top[1] - floor);
    if (length < 6) continue;
    const links = Math.max(8, Math.round(14 * ctx.q.detail));
    const phase = rng() * Math.PI * 2;
    const radial: V3 = [Math.cos(theta) * q.tx + Math.sin(theta) * q.rx, 0, Math.cos(theta) * q.tz + Math.sin(theta) * q.rz];
    const rl = Math.hypot(radial[0], radial[2]) || 1;
    const out: V3 = [radial[0] / rl, 0, radial[2] / rl];
    const tangential: V3 = [-out[2], 0, out[0]];
    const pts: V3[] = [];
    const half: number[] = [];
    for (let i = 0; i <= links; i++) {
      const t = i / links;
      // the frill: the ribbon waves out of its plane as it falls
      const wave = Math.sin(t * 7 + phase) * 0.6 * t;
      pts.push([top[0] + out[0] * wave, top[1] - t * length, top[2] + out[2] * wave]);
      half.push(lerp(1.7, 0.4, Math.pow(t, 0.8)));
    }
    const hue = 0.82 + k * 0.045;
    g.ribbon(pts, half, tangential, EYE_KIND.arm, hue, phase);
    g.ribbon(pts, half.map((w) => w * 0.8), out, EYE_KIND.arm, hue, phase);
    made++;
  }
  return made;
}

/**
 * Tentacles: a cluster of strands at the foot of every pillar, both sides, crossed ribbons that sway and run with beads. A link
 * that would stand in the clear volume of any channel (or too near the sea) ends the strand there.
 */
function addTentacles(g: GlowGeometry, ctx: BuildContext, plan: EyePlan, clear: Clearance, sc: Scratch): number {
  const rng = ctx.rng('syn:eye:tentacles');
  let made = 0;
  const offsets = [-3.2, -1.6, 0, 1.6, 3.2];
  for (const rib of plan.ribs) {
    if (rib < plan.gateS + EYE.windowFrom) continue;
    for (const side of [-1, 1] as const) {
      for (let j = 0; j < EYE.strands; j++) {
        const s = rib + (offsets[j % offsets.length] ?? 0) * 1.1;
        const q = sc.sample;
        ctx.spline.sampleAt(plan.branch, s, 0, q);
        const W = q.halfWidth + Math.max(ROOM_MIN_GAP_M, eyeProfile(plan, s).wallGap);
        const u = side * (W + 0.5 + (j % 2) * 0.9);
        const baseX = q.cx + q.rx * u;
        const baseZ = q.cz + q.rz * u;
        const baseY = q.cy + u * q.bankTan - 0.8;
        const length = lerp(EYE.strandLength[0], EYE.strandLength[1], rng());
        const links = Math.max(8, Math.round(12 * ctx.q.detail));
        const phase = rng() * Math.PI * 2;
        const pts: V3[] = [];
        for (let i = 0; i <= links; i++) {
          const t = i / links;
          const p: V3 = [baseX + Math.sin(t * 5 + phase) * 0.5 * t, baseY - t * length, baseZ + Math.cos(t * 4 + phase) * 0.5 * t];
          if (p[1] < 8 || clear.blocked(p[0], p[1], p[2], 1.5)) break;
          pts.push(p);
        }
        if (pts.length < 4) continue;
        const half = pts.map((_, i) => lerp(EYE.strandHalf[0], EYE.strandHalf[1], i / Math.max(1, pts.length - 1)));
        const along = Math.hypot(q.tx, q.tz) || 1;
        const hue = 0.5 + (j / EYE.strands) * 0.3 + (side > 0 ? 0 : 0.05);
        g.ribbon(pts, half, [q.rx, 0, q.rz], EYE_KIND.tentacle, hue, phase);
        g.ribbon(pts, half, [q.tx / along, 0, q.tz / along], EYE_KIND.tentacle, hue, phase);
        made++;
      }
    }
  }
  return made;
}

/**
 * The lotus sigil over the mouth: ten petals round a ring, the first petal + 1 of them lit gold (kit.sigilPetalLit), the others a dim cyan, in the
 * upright plane across the route, facing the boats that come along it. No text.
 */
function addSigil(g: GlowGeometry, ctx: BuildContext, plan: EyePlan, sc: Scratch): void {
  const s = Math.max(0, plan.gateS - EYE.sigilBefore);
  const f = ctx.frame(plan.branch, s, 0, EYE.sigilHeight, sc.frame);
  const R = EYE.sigilRadius;
  const point = (r: number, theta: number): V3 => [f.x + f.rx * Math.sin(theta) * r, f.y + Math.cos(theta) * r, f.z + f.rz * Math.sin(theta) * r];
  const petals = 10;
  for (let k = 0; k < petals; k++) {
    const theta = (k / petals) * Math.PI * 2;
    const lit = sigilPetalLit(k, plan.petal) ? 1 : 0;
    const half = (Math.PI / petals) * 0.78;
    const a = g.vertex(point(R * 0.38, theta), EYE_KIND.sigil, 0, 0.8, lit, 0);
    const b = g.vertex(point(R * 0.74, theta - half), EYE_KIND.sigil, 0.5, 0.8, lit, 0);
    const c = g.vertex(point(R, theta), EYE_KIND.sigil, 1, 0.8, lit, 0);
    const d = g.vertex(point(R * 0.74, theta + half), EYE_KIND.sigil, 0.5, 0.8, lit, 0);
    g.quad(a, b, c, d);
  }
  // the ring they stand on: a thin band, half gold (phase 0.5)
  const sides = 20;
  let previous: number[] = [];
  for (const r of [R * 0.18, R * 0.3]) {
    const row: number[] = [];
    for (let k = 0; k <= sides; k++) row.push(g.vertex(point(r, (k / sides) * Math.PI * 2), EYE_KIND.sigil, 0, 0.8, 0.5, 0));
    if (previous.length) for (let k = 0; k < sides; k++) g.quad(previous[k]!, previous[k + 1]!, row[k + 1]!, row[k]!);
    previous = row;
  }
}

// ───────────────────────────── 4. the motes ─────────────────────────────

export interface NotePath {
  /** x, y, z of each point. */
  readonly points: Float32Array;
  /** Distance along the path of each point, m. */
  readonly cumulative: Float32Array;
  readonly length: number;
}

/**
 * The line the stray notes drift along: the main's right side for `noteLead` m before the route leaves it, then the route up to the
 * eyelid. Heights 3-3.5 m over the water.
 */
export function planNotes(ctx: BuildContext, plan: EyePlan, room: Pick<RoomInfo, 'door' | 'entryMainS'>): NotePath {
  const pts: V3[] = [];
  const mainS0 = room.door[0] - EYE.noteLead;
  const mainS1 = room.entryMainS;
  const f = {} as TrackFrame;
  for (let s = mainS0; s < mainS1; s += 10) {
    ctx.frame(0, s, 0, 0, f);
    const u = f.halfWidth * lerp(0.6, 0.3, (s - mainS0) / Math.max(1, mainS1 - mainS0));
    ctx.frame(0, s, u, 3.4, f);
    pts.push([f.x, f.y, f.z]);
  }
  const mouth = Math.max(0, plan.gateS - EYE.sigilBefore);
  for (let s = 0; s < mouth; s += 8) {
    ctx.frame(plan.branch, s, 0, 3.2, f);
    pts.push([f.x, f.y, f.z]);
  }
  // the line ends at the sigil, over the eyelid
  ctx.frame(plan.branch, mouth, 0, 3.2, f);
  pts.push([f.x, f.y, f.z]);
  const points = new Float32Array(pts.length * 3);
  const cumulative = new Float32Array(pts.length);
  pts.forEach((p, i) => {
    points.set(p, i * 3);
    if (i > 0) {
      const q = pts[i - 1]!;
      cumulative[i] = cumulative[i - 1]! + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    }
  });
  return { points, cumulative, length: cumulative[pts.length - 1] ?? 0 };
}

/** How many motes the path carries: one per `EYE_NOTE_M` of it. */
export const noteCount = (path: NotePath): number => Math.max(0, Math.floor(path.length / EYE_NOTE_M));

/** The point at distance `d` along the path (wrapped), written into `out`. Allocation free. */
export function notePointAt(path: NotePath, d: number, out: V3): V3 {
  const L = path.length;
  const dd = L > 0 ? ((d % L) + L) % L : 0;
  const c = path.cumulative;
  let i = 1;
  while (i < c.length - 1 && c[i]! < dd) i++;
  const a = i - 1;
  const span = Math.max(1e-6, c[i]! - c[a]!);
  const t = clamp((dd - c[a]!) / span, 0, 1);
  const p = path.points;
  out[0] = lerp(p[a * 3]!, p[i * 3]!, t);
  out[1] = lerp(p[a * 3 + 1]!, p[i * 3 + 1]!, t);
  out[2] = lerp(p[a * 3 + 2]!, p[i * 3 + 2]!, t);
  return out;
}

function noteGeometry(): THREE.BufferGeometry {
  const r = EYE.noteSize;
  const pos = [r, 0, 0, -r, 0, 0, 0, r * 1.5, 0, 0, -r * 1.5, 0, 0, 0, r, 0, 0, -r];
  const index = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 0, 5, 2, 2, 5, 1, 1, 5, 3, 3, 5, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── 5. materials ─────────────────────────────

const GOLD = lumaMatched(SYN.gold, 0.7);
const CYAN = lumaMatched(SYN.cyan, 0.42);

/** Tentacles, oral arms and the sigil: one additive material, told apart by aGlow.x. */
function glowMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = additiveMaterial('syn:room:eyeGlow');
  const g: Node = T.attribute('aGlow', 'vec4'); // kind, along 0..1, hue (turns), phase
  const side: Node = T.attribute('aSide', 'float');
  // strands and arms sway (geometry only: a slow drift, with the beat's swell on its size); the sigil stands
  const live = T.float(1).sub(T.step(1.5, g.x));
  const arm = T.step(0.5, g.x).mul(live);
  const amplitude = T.mix(T.float(1.5), T.float(0.8), arm).mul(T.pow(g.y, 1.4)).mul(live).mul(courseBeat(trip).mul(0.3).add(1));
  const turn = shared.time.mul(0.8).add(g.w);
  m.positionNode = T.positionLocal.add(
    T.vec3(T.sin(turn.add(g.y.mul(3))), 0, T.cos(turn.mul(0.83).add(g.y.mul(2.4)))).mul(amplitude),
  );
  m.colorNode = T.Fn(() => {
    const color = T.vec3(0).toVar();
    T.If(g.x.lessThan(0.5), () => {
      // a tentacle: jewel beads running down it, slowly
      const run = g.y.mul(-9).sub(shared.time.mul(0.8)).add(g.w).toVar();
      const bead = T.smoothstep(0.12, 0.36, T.abs(T.fract(run).sub(0.5))).oneMinus();
      const jewel = dmtJewelNode(g.z.add(T.floor(run).mul(0.07)));
      const edge = T.float(1).sub(T.smoothstep(0.5, 1, T.abs(side)).mul(0.6));
      color.assign(jewel.mul(bead.mul(1.0).add(0.3)).mul(T.float(1).sub(g.y.mul(0.45))).mul(edge));
    }).ElseIf(g.x.lessThan(1.5), () => {
      // an oral arm: a hue that runs down it, brighter at the root and along its edges
      const edge = T.smoothstep(0.55, 1, T.abs(side)).mul(0.6).add(1);
      color.assign(dmtJewelNode(g.z.add(g.y.mul(0.3))).mul(T.float(1).sub(g.y).mul(0.38).add(0.62)).mul(edge));
    }).Else(() => {
      // the sigil: the lit petals gold (phase 1), the rest a dim cyan (0), the ring between them (0.5)
      const lit = T.clamp(g.w, 0, 1);
      color.assign(T.mix(T.vec3(CYAN), T.vec3(GOLD), lit).mul(T.mix(T.float(0.9), T.float(1.6), lit.mul(lit))));
    });
    return T.vec4(worldGradeNode(trip, color, 'accent').mul(trip.uGlow).mul(distanceFade(500, 900)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

/** The great eye: iris spokes and a collarette in the colours of the gate (violet closed, teal open), and the gold pupil. */
function oculusMaterial(shared: SynShared, open: Node): THREE.MeshBasicNodeMaterial {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:room:eyeOculus', true);
  const d: Node = T.attribute('aEye', 'vec2');
  m.colorNode = T.Fn(() => {
    const r = T.length(d).toVar();
    const a = T.atan(d.y, d.x.add(1e-5)).toVar();
    const pupil = T.mix(T.float(EYE.pupilClosed), T.float(EYE.pupilOpen), open).toVar();
    const spokes = T.sin(a.mul(EYE.spokes)).mul(0.5).add(0.5);
    const hue = T.mix(T.float(EYE.hueClosed), T.float(EYE.hueOpen), open)
      .add(T.sin(a.mul(3)).mul(0.05)).add(r.mul(0.06)).toVar();
    const collarette = T.smoothstep(0.0, 0.18, T.abs(r.sub(0.62))).oneMinus();
    const limbal = T.smoothstep(0.7, 0.97, r);
    const jewel = dmtJewelNode(hue);
    const body = jewel.mul(
      T.float(0.8).add(spokes.mul(SYN_PATTERNS.roomShell.contrast)).add(collarette.mul(0.45)).mul(T.float(1).sub(limbal.mul(0.7))),
    );
    // a ring of gold round the pupil's edge
    const halo = T.smoothstep(0.0, 0.1, T.abs(r.sub(pupil))).oneMinus();
    const iris = T.mix(body, T.vec3(GOLD).mul(0.9), halo.mul(0.55));
    // the brightness rule: never darker than the shell it is painted on
    const floor = worldGradeNode(trip, dmtJewelNode(hue.add(trip.dmt.hue)), 'wall').mul(ROOM_FLOOR_SHARE).mul(trip.uGlow);
    const painted = T.max(worldGradeNode(trip, iris, 'wall').mul(trip.uGlow), floor);
    const core = T.smoothstep(pupil.sub(0.04), pupil.add(0.04), r).oneMinus();
    const centre = T.max(T.float(1).sub(r.div(T.max(pupil, 0.05))), 0).mul(0.5).add(1.1);
    const gold = worldGradeNode(trip, T.vec3(GOLD).mul(centre), 'accent').mul(trip.uGlow);
    return T.vec4(depthHaze(shared, T.mix(painted, gold, core), 240, 700, 0.25), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function noteMaterial(shared: SynShared): THREE.MeshBasicNodeMaterial {
  const m = additiveMaterial('syn:room:eyeNotes');
  m.colorNode = T.vec4(T.vec3(CYAN).mul(shared.trip.uGlow).mul(distanceFade(420, 800)), 1);
  return m;
}

// ───────────────────────────── 6. the builder ─────────────────────────────

export const buildThirdEyeInterior: InteriorBuilder = (ctx, shared, room) => {
  const plan = planThirdEye(ctx.layout, ctx.spline, room);
  const sc = scratch();

  // the bell: the kit's shell with the eyelid-hall-tail profile, its walls between pillars left out
  const shell = buildShell(ctx, shared, room, {
    name: 'bell', s0: plan.s0, s1: plan.s1, hue: 0.55, pattern: 'eyes', accent: 'mandala', profile: (s) => eyeProfile(plan, s),
  });
  const bell = shell.meshes.find((mesh) => mesh.name === `syn:room:${room.key}:bell`);
  if (bell) {
    const shares = new Map<number, number>();
    carveWindows(bell.geometry, plan, (s) => {
      const key = Math.round(s * 1000);
      let v = shares.get(key);
      if (v === undefined) shares.set(key, (v = springShare(ctx.spline, plan, s)));
      return v;
    });
  }

  // the great eye on the dome, dilating with the gate
  const open: Node = T.uniform(0);
  const oculus = oculusGeometry(ctx, plan);
  if (oculus) {
    const eye = shared.addMesh(ctx, new THREE.Mesh(oculus, oculusMaterial(shared, open)), `syn:room:${room.key}:oculus`);
    // the uniform that dilates the pupil (the tests read it back)
    eye.userData.irisOpen = open;
  }

  // tentacles, oral arms, the sigil
  const glow = new GlowGeometry();
  addArms(glow, ctx, plan, sc);
  addTentacles(glow, ctx, plan, shared.clear, sc);
  addSigil(glow, ctx, plan, sc);
  const glowGeometry = glow.build();
  if (glowGeometry) shared.addMesh(ctx, new THREE.Mesh(glowGeometry, glowMaterial(shared)), `syn:room:${room.key}:glow`);

  // stray notes: small lights drifting along the water into the mouth
  const path = planNotes(ctx, plan, room);
  const motes = noteCount(path);
  const noteMesh = motes > 0 ? new THREE.InstancedMesh(noteGeometry(), noteMaterial(shared), motes) : null;
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const here = new THREE.Vector3();
  const size = new THREE.Vector3();
  const spot: V3 = [0, 0, 0];
  const place = (time: number): void => {
    if (!noteMesh) return;
    const spacing = path.length / motes;
    for (let i = 0; i < motes; i++) {
      const d = time * EYE.noteSpeed + i * spacing;
      notePointAt(path, d, spot);
      const at = ((d % path.length) + path.length) % path.length;
      const fade = smoothstep(0, 14, at) * smoothstep(0, 14, path.length - at);
      here.set(spot[0], spot[1] + Math.sin(time * 1.3 + i * 1.7) * 0.4, spot[2]);
      size.setScalar(0.25 + 0.75 * fade);
      matrix.compose(here, quat, size);
      noteMesh.setMatrixAt(i, matrix);
    }
    noteMesh.instanceMatrix.needsUpdate = true;
  };
  if (noteMesh) {
    noteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    place(0);
    // the box of the whole path, whatever the motes are doing
    noteMesh.computeBoundingSphere();
    // a mote bobs and swells a little past the sphere of where they stood at the start
    noteMesh.boundingSphere!.radius += 3;
    noteMesh.frustumCulled = false;
    shared.addMesh(ctx, noteMesh, `syn:room:${room.key}:notes`);
    shared.own(noteMesh);
  }

  // lights: the room's own, and a gold one over the pod that brightens as the iris opens
  roomLights(ctx, room, 3, SYN.cyan, 1400, 110);
  const pod = ctx.frame(plan.branch, plan.pupilS, 0, 9, sc.frame);
  let level = 0;
  ctx.lights.add({ x: pod.x, y: pod.y, z: pod.z, color: SYN.gold, intensity: 900, distance: 70, pulse: () => 0.6 + 0.4 * level });

  const def = plan.gateIndex >= 0 ? ctx.layout.gates[plan.gateIndex]! : null;
  /** Linear openness on a menu backdrop (no world): ramped at the sim's own speed, then drawn on the smoothstep curve. */
  let linear: number = def ? builtOpen(def) : 0;
  const part: DynamicPart = {
    update(dt: number, time: number, _camera: THREE.Camera, world: WorldState | null): void {
      if (world && plan.gateIndex >= 0) {
        level = world.gateOpen[plan.gateIndex] ?? 0;
      } else if (def) {
        const target = gateOpenAt(def, plan.gateIndex, time + gateLead(def)) ? 1 : 0;
        const step = dt / GATE_EASE_S;
        linear = clamp(linear + clamp(target - linear, -step, step), 0, 1);
        level = linear * linear * (3 - 2 * linear);
      }
      open.value = level;
      place(time);
    },
    dispose(): void {},
  };
  part.update(0, 0, undefined as unknown as THREE.Camera, null);
  ctx.addDynamic(part);
};
