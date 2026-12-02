/**
 * THE COUNTER LOTUS (Splashdown Lagoon): a main-line set piece (part 20).
 *
 * A giant lotus stands in the sea beside the Splashdown Lagoon, between the start straight and the first bend of the Lotus Lift
 * (the lift circles it every lap). It has TEN PETALS, one for each find of the course: its nine hidden routes in the order of the
 * ride (SecretDef.petal 0..8) and Ego's Third Eye, the air-only gold core over the superjump (the tenth, petal 9). What a player has
 * found is saved in the profile (SettingsStore, secrets.synesthesia, by stable secret id), and the lotus reads it out of there
 * when it is built and again at every race start; a find during a race (the `secret` event on ctx.bus, or the pickup of the
 * air-only core) lights its petal there and then. There is NO overlay: the counter is a thing in the world, and its answer is
 * seen the way a boat sees a lotus.
 *
 *  - A LIT PETAL is full colour in its own hue with a bright hair-line edge, a bright tip and a lit lamp at its root.
 *  - AN UNLIT PETAL is a shade dimmer, with a dim edge and lamp, and carries a small PICTOGRAM of its hiding place, a neon drawing on
 *    the outer face of the blade (a cracked panel with a pocket watch, painted falls with one strip running up, an iris, a rail that
 *    twists under, a heart, an oyster around a pearl, a framed mirror, organ pipes with one fallen, a little lotus, a jump arc over
 *    an eye). Finding the secret rubs the drawing out: it fades to a faint engraving as the petal lights, over LIT_EASE_S.
 *  - NEIGHBOURING PETALS NEVER DIFFER IN BODY LUMINANCE BY MORE THAN THE PATTERN RULE (core/flashSafety PATTERN_MAX_CONTRAST): bodies
 *    are held under the wall ceiling of the course and pulled to one luminance whatever their hue (PETAL_EQUALIZE), the lit one at
 *    LIT_BODY_SHARE of it and the unlit one at UNLIT_BODY_SHARE, so the answer is told by the edge, the tip, the lamp and the drawing
 *    (thin lines and points) and not by a bright body (a ring of petals passes a boat at its own pace, and alternate bright and
 *    dim ones would flicker).
 *  - THE BLOOM. On the last lap the same lotus opens (catastrophe 'the-bloom': the petals swing out one after another, a few
 *    degrees apart in time, and the stamens rise) while its petal ramp stands up in the lagoon (neon/ramps.ts) and the room of the
 *    Lotus Crown (interiors/bloom.ts) grows out of the water. It follows the catastrophe's own clock: phase 1 (falling) opens it
 *    over the fall, phase 2 holds it open for the rest of the race. A menu with no world shows the half-open flower.
 *  - It breathes on the beat: the petals lift a few degrees with the course's one beat swell (geometry only, never light).
 *
 * WHERE IT STANDS. At the splash point of the bloom (layout.catastrophes 'the-bloom'): 80 m left of the start straight, a patch of
 * open sea with 29 m of room all round. The note RIDE_LANDMARKS.lagoonLotus (s 120, u -48) proposed a place 18 m from the Lotus
 * Crown's own route, which leaves the lagoon there (its water is 7 to 12 m up and its volume reaches 24 m over that), so the flower
 * stands farther out. The site is checked against every channel of the course, and the whole flower is scaled to fit the free
 * radius it finds, with a margin (planCounterSite); the rest of the rules are checked on the geometry in
 * tests/ride-interior-bloom.test.ts at every opening.
 *
 * CONTRACT with ride/index.ts: export `buildSynCounter`, a SceneryModule (ctx) => void, and keep the name. The registry culls
 * everything it adds to ctx.root by distance as one piece (450 m from its bounding sphere). The fairness rules hold: nothing solid
 * in any channel below 24 m over its water at any opening, no strobe, no overlay, no text. synKit registers the ten petals as
 * SYN_PATTERNS.crownPetals together with the Lotus Crown's own (interiors/bloom.ts, 64 m apart); a ring of ten is only about 8 m
 * between petals, so the counter holds the contrast between neighbours under the pattern rule instead (see above).
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import { clamp, smoothstep } from '../../../../core/math';
import { SettingsStore } from '../../../../core/SettingsStore';
import type { TrackLayout } from '../../../../core/types';
import { LUMA_B, LUMA_G, LUMA_R } from '../../../../core/flashSafety';
import {
  BACKDROP_LIGHT, courseBeat, worldCeiling, worldCeilingUniformNode, worldGradeNode,
} from '../../../../rendering/trip/courseDmt';
import { dmtJewelNode } from '../../../../rendering/trip/dmt/palette';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS } from '../../../layouts/ride/landmarks';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import {
  BLOOM_ID, bloomIndexOf, createBloomState, latheGrid, petalHalfWidth, petalHingeAxis, petalOuterNormal, petalPoint, readBloom,
  rotateAbout, scaledShape, type PetalShape,
} from '../interiors/bloom';
import {
  AttrGrid, BELOW_WATER_OK, CLEAR_H, SYN, SYN_PATTERNS, neonNode, opaqueMaterial, synShared, type SynShared, type V3,
} from '../synKit';

const TAU = Math.PI * 2;

// ───────────────────────────── 1. numbers ─────────────────────────────

export const COUNTER_PETALS = 10;

export const COUNTER = {
  /** The stem lifts the receptacle this far over the sea, m. */
  hubRise: 8,
  /** The ring the petals root in: the outer whorl (even petals) and the inner one (odd), m. */
  rootOuter: 3.2,
  rootInner: 2.6,
  /** How far the petals swing beyond their half-open rest when the flower is fully open, radians, and the breath of the beat. */
  swing: 0.55,
  breath: 0.045,
  /** The petals open one after another: petal k starts at k * stagger of the opening and takes easeSpan of it. */
  stagger: 0.04,
  easeSpan: 0.6,
  /** A pictogram is drawn this big (half size, m), centred this far along the petal (share of its length), its line this wide, m. */
  glyphHalf: 3,
  glyphT: 0.46,
  strokeHalf: 0.22,
  /** The drawing stands this far proud of the petal's outer face, m. */
  lift: 0.14,
  /** The lamp at a petal's root: radius, m, and where it sits (along the radius and up from the root), m. */
  lamp: 0.55,
  lampOut: 0.5,
  lampUp: 1.0,
  /** Seconds a petal takes to light (and its drawing to fade). */
  litEaseS: 1.4,
  /** Free space kept between the open flower and the nearest channel, m, and the least and the most size it is built at. */
  margin: 3,
  minScale: 0.45,
  maxScale: 1.12,
  /** The body of a lit and an unlit petal as shares of the wall ceiling of the course. */
  litBody: 1,
  unlitBody: 0.82,
  /** Rows along a petal and columns across it at full detail. */
  rows: 14,
  cols: 7,
  /** Stamens, lily pads and their sizes. */
  stamens: 28,
  stamenLift: 1.6,
  pads: 6,
} as const;

export const LIT_EASE_S = COUNTER.litEaseS;
export const LIT_BODY_SHARE = COUNTER.litBody;
export const UNLIT_BODY_SHARE = COUNTER.unlitBody;

/**
 * EQUAL-LUMINANCE NEIGHBOURS. A ring of petals in the ten jewel hues would pass a boat at a pace the pattern rule does not allow for
 * unequal neighbours (the jewels run from a dark sapphire to a bright lime, a gap of 0.1 in linear luminance at the top of the
 * wall ceiling, against the 0.095 the rule gives), and the course's hue drift slides every petal through that whole range. So a
 * body is pulled most of the way (PETAL_EQUALIZE) to one luminance, PETAL_TARGET_SHARE of the wall ceiling after its backdrop
 * share, by a factor held to [PETAL_FACTOR_MIN, PETAL_FACTOR_MAX] so a deep blue is not driven pale: whatever the hue and the drift,
 * two neighbours then differ by about a third of what the jewels do, plus the (1 - UNLIT_BODY_SHARE) between a lit and an unlit one.
 */
export const PETAL_EQUALIZE = 0.65;
export const PETAL_TARGET_SHARE = 0.55;
export const PETAL_FACTOR_MIN = 0.5;
export const PETAL_FACTOR_MAX = 1.8;

/** Even petals are the broader outer whorl, odd ones the taller inner one: a lotus is two whorls. */
export const COUNTER_OUTER: PetalShape = { length: 19, halfWidth: 4.1, tilt0: 0.26, tilt1: 1.22, cup: 0.28 };
export const COUNTER_INNER: PetalShape = { length: 18, halfWidth: 3.8, tilt0: 0.12, tilt1: 1.02, cup: 0.3 };

/** The shape of petal `k` at scale `scale`. */
export const counterShape = (k: number, scale = 1): PetalShape => scaledShape(k % 2 === 0 ? COUNTER_OUTER : COUNTER_INNER, scale);
export const counterRoot = (k: number, scale = 1): number => (k % 2 === 0 ? COUNTER.rootOuter : COUNTER.rootInner) * scale;

/** Angle a petal is turned by (about its root's hinge) at flower openness `open` (0..1) and beat swell `beat` (0..1). */
export function petalAngle(k: number, open: number, beat: number): number {
  const start = k * COUNTER.stagger;
  return COUNTER.swing * smoothstep(start, start + COUNTER.easeSpan, open) + COUNTER.breath * beat;
}

// ───────────────────────────── 2. what is found ─────────────────────────────

/** One find of the course as the counter names it. */
export interface CounterFind { readonly petal: number; readonly id: string; readonly name: string }

/** Every find the layout has, in petal order: its hidden routes, then the air-only find. */
export function counterFinds(layout: Pick<TrackLayout, 'branches' | 'airSecret'>): CounterFind[] {
  const out: CounterFind[] = [];
  for (const b of layout.branches) {
    const s = b.secret;
    if (s && Number.isInteger(s.petal) && s.petal >= 0 && s.petal < COUNTER_PETALS) out.push({ petal: s.petal, id: s.id, name: s.name });
  }
  const air = layout.airSecret;
  if (air && Number.isInteger(air.petal) && air.petal >= 0 && air.petal < COUNTER_PETALS) {
    out.push({ petal: air.petal, id: air.id, name: air.name });
  }
  return out.sort((a, b) => a.petal - b.petal);
}

/** The petals the saved ids light, in petal order (a stale id from another build lights nothing). */
export function litPetalsOf(layout: Pick<TrackLayout, 'branches' | 'airSecret'>, found: readonly string[]): number[] {
  return counterFinds(layout).filter((f) => found.includes(f.id)).map((f) => f.petal);
}

/** The ids the profile has saved for `track`: nothing when there is no profile (a test, a blocked store). */
export function savedSecretIds(track: TrackLayout['id']): readonly string[] {
  try {
    return new SettingsStore().secretsFound(track);
  } catch {
    return [];
  }
}

/** The petal a `secret` event lights: the route's own, else the one the event carries. -1: none. */
export function petalOfSecretEvent(layout: Pick<TrackLayout, 'branches'>, branch: number, value: number): number {
  const s = Number.isInteger(branch) ? layout.branches[branch]?.secret : undefined;
  if (s && Number.isInteger(s.petal) && s.petal >= 0 && s.petal < COUNTER_PETALS) return s.petal;
  return Number.isInteger(value) && value >= 0 && value < COUNTER_PETALS ? value : -1;
}

/** How lit each petal is, easing toward what it should be at LIT_EASE_S a petal. Pure: tests drive it. */
export class PetalLights {
  readonly target = new Float32Array(COUNTER_PETALS);
  readonly level = new Float32Array(COUNTER_PETALS);

  /** The petals in `petals` are lit and all others are not; `instant` skips the ease (a build, a new race). */
  setAll(petals: Iterable<number>, instant: boolean): void {
    this.target.fill(0);
    for (const p of petals) if (p >= 0 && p < COUNTER_PETALS) this.target[p] = 1;
    if (instant) this.level.set(this.target);
  }

  light(petal: number): void {
    if (petal >= 0 && petal < COUNTER_PETALS) this.target[petal] = 1;
  }

  /** Moves every level toward its target; true when any changed. Allocates nothing. */
  step(dt: number): boolean {
    let changed = false;
    const d = Math.min(0.1, Math.max(0, dt)) / LIT_EASE_S;
    for (let i = 0; i < COUNTER_PETALS; i++) {
      const want = this.target[i]!;
      const have = this.level[i]!;
      if (have === want) continue;
      this.level[i] = have < want ? Math.min(want, have + d) : Math.max(want, have - d);
      changed = true;
    }
    return changed;
  }
}

// ───────────────────────────── 3. the pictograms ─────────────────────────────

type P2 = readonly [number, number];

/** A drawing is strokes in a unit square (u across, v along the petal, -1..1 each). */
export interface Stroke { readonly pts: readonly P2[]; readonly closed: boolean }

export interface Pictogram { readonly petal: number; readonly name: string; readonly strokes: readonly Stroke[] }

const line = (...pts: P2[]): Stroke => ({ pts, closed: false });
const loop = (...pts: P2[]): Stroke => ({ pts, closed: true });
const curve = (n: number, f: (t: number) => P2, closed = false): Stroke => {
  const pts: P2[] = [];
  const last = closed ? n - 1 : n;
  for (let i = 0; i <= last; i++) pts.push(f(i / n));
  return { pts, closed };
};
const circle = (cx: number, cy: number, r: number, n = 16): Stroke => curve(n, (t) => [cx + r * Math.cos(t * TAU), cy + r * Math.sin(t * TAU)], true);
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 8): Stroke =>
  curve(n, (t) => [cx + r * Math.cos(a0 + (a1 - a0) * t), cy + r * Math.sin(a0 + (a1 - a0) * t)]);
const box = (x0: number, y0: number, x1: number, y1: number): Stroke => loop([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
const turn = (p: P2, a: number): P2 => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
const DEG = Math.PI / 180;

const waterfall = (): Stroke[] => {
  const out: Stroke[] = [];
  for (const x of [-0.8, -0.4, 0.4, 0.8]) out.push(line([x, 0.85], [x, -0.6]), line([x - 0.14, -0.4], [x, -0.62], [x + 0.14, -0.4]));
  // the one strip that runs up
  out.push(line([0, -0.85], [0, 0.85]), line([-0.24, 0.55], [0, 0.88], [0.24, 0.55]));
  return out;
};

const organ = (): Stroke[] => {
  const out: Stroke[] = [];
  [1.5, 1.2, 0.95, 0.7].forEach((h, i) => {
    const x = -0.8 + i * 0.3;
    out.push(box(x - 0.11, -0.9, x + 0.11, -0.9 + h));
  });
  // the fifth has fallen: it lies tilted across the others' feet
  const dir: P2 = [Math.sin(75 * DEG), Math.cos(75 * DEG)];
  const side: P2 = [-dir[1], dir[0]];
  const foot: P2 = [0.27, -0.78];
  const at = (along: number, across: number): P2 => [foot[0] + dir[0] * along + side[0] * across, foot[1] + dir[1] * along + side[1] * across];
  out.push(loop(at(0, -0.11), at(0.72, -0.11), at(0.72, 0.11), at(0, 0.11)));
  return out;
};

const lotus = (): Stroke[] => {
  const petal: P2[] = [[0, 0], [-0.2, 0.35], [-0.17, 0.75], [0, 1.1], [0.17, 0.75], [0.2, 0.35]];
  return [-62, -31, 0, 31, 62].map((deg) => loop(...petal.map((p) => {
    const q = turn([p[0] * 0.95, p[1] * 0.95], -deg * DEG);
    return [q[0], q[1] - 0.85] as P2;
  })));
};

/**
 * The ten drawings, by petal number (the order of the ride): A the Rabbit Hole, B the Lava Lamp Grotto, C the Third Eye, D the Mobius
 * Underside, E the Heart Chamber, F the Pearl, G the Mirror World, H the Organ Pipes, I the Lotus Crown, J Ego's Third Eye.
 */
export const PICTOGRAMS: readonly Pictogram[] = [
  {
    petal: 0, name: 'a cracked panel with a pocket watch',
    strokes: [
      box(-0.62, -0.92, 0.62, 0.92),
      line([0.62, 0.92], [0.2, 0.5], [0.42, 0.2], [-0.05, -0.2], [0.1, -0.5], [-0.62, -0.92]),
      circle(0, 0.05, 0.4), line([0, 0.05], [0, 0.34]), line([0, 0.05], [0.22, -0.05]), line([0, 0.45], [0, 0.62]),
    ],
  },
  { petal: 1, name: 'painted falls, one strip running up', strokes: waterfall() },
  {
    petal: 2, name: 'an iris',
    strokes: [
      curve(14, (t) => [-0.92 + 1.84 * t, 0.52 * Math.sin(Math.PI * t)]),
      curve(14, (t) => [-0.92 + 1.84 * t, -0.52 * Math.sin(Math.PI * t)]),
      circle(0, 0, 0.3), circle(0, 0, 0.12, 10),
    ],
  },
  {
    petal: 3, name: 'a rail that twists under',
    strokes: [
      curve(18, (t) => [0.4 * Math.sin(Math.PI * t) + 0.32 * Math.cos(Math.PI * t), 0.9 - 1.8 * t]),
      curve(18, (t) => [0.4 * Math.sin(Math.PI * t) - 0.32 * Math.cos(Math.PI * t), 0.9 - 1.8 * t]),
      line([-0.2, -0.6], [0, -0.92], [0.2, -0.6]),
    ],
  },
  {
    petal: 4, name: 'a beating heart',
    strokes: [
      curve(32, (t) => {
        const a = t * TAU;
        return [(16 * Math.pow(Math.sin(a), 3)) / 17.5, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17.5 + 0.12];
      }, true),
      line([-0.5, -0.05], [-0.2, -0.05], [-0.05, 0.35], [0.1, -0.4], [0.22, -0.05], [0.5, -0.05]),
    ],
  },
  {
    petal: 5, name: 'an oyster around a pearl',
    strokes: [
      // the upper shell, a fan with ridges, over the lower one, a bowl that holds the pearl
      arc(0, 0.1, 0.88, 8 * DEG, 172 * DEG, 14), line([-0.87, 0.22], [0.87, 0.22]),
      line([0, 0.23], [0.52, 0.85]), line([0, 0.23], [0.2, 0.99]), line([0, 0.23], [-0.2, 0.99]), line([0, 0.23], [-0.52, 0.85]),
      arc(0, 0.12, 0.85, 200 * DEG, 340 * DEG, 12),
      circle(0, -0.42, 0.27), arc(0, -0.42, 0.17, 100 * DEG, 170 * DEG, 5),
    ],
  },
  {
    petal: 6, name: 'a framed mirror',
    strokes: [
      box(-0.52, -0.95, 0.52, 0.95), box(-0.38, -0.8, 0.38, 0.8),
      line([-0.22, 0.28], [0.22, 0.72]), line([-0.22, -0.02], [0.22, 0.42]), line([-0.3, -0.55], [0.3, -0.55]),
    ],
  },
  { petal: 7, name: 'organ pipes, one fallen', strokes: organ() },
  { petal: 8, name: 'a little lotus', strokes: lotus() },
  {
    petal: 9, name: 'a jump arc over an eye',
    strokes: [
      curve(18, (t) => [-0.9 + 1.8 * t, -0.85 + 1.15 * (1 - (2 * t - 1) * (2 * t - 1))]),
      curve(10, (t) => [-0.25 + 0.5 * t, 0.62 + 0.24 * Math.sin(Math.PI * t)]),
      curve(10, (t) => [-0.25 + 0.5 * t, 0.62 - 0.24 * Math.sin(Math.PI * t)]),
      circle(0, 0.62, 0.1, 10), line([0, 0.98], [0, 0.9]), line([-0.3, 0.92], [-0.24, 0.86]), line([0.3, 0.92], [0.24, 0.86]),
    ],
  },
];

// ───────────────────────────── 4. where it stands ─────────────────────────────

export interface CounterSite {
  readonly x: number;
  readonly z: number;
  /** The sea at the site: the stem's feet and the lily pads are here. */
  readonly baseY: number;
  /** Radius free of every channel's volume from the middle of the flower, m. */
  readonly free: number;
  /** The whole flower's size against the design numbers: up to COUNTER.maxScale where there is room, smaller where it is cramped. */
  readonly scale: number;
  /** Azimuth of petal 0: toward the start line, so the first drawing faces the grid. */
  readonly yaw: number;
}

/** The world point the flower is meant to stand at: the bloom's splash point, else the landmark's place on the left of the lagoon. */
export function counterWanted(ctx: Pick<BuildContext, 'layout' | 'frame'>): { x: number; z: number } {
  const bloom = ctx.layout.catastrophes.find((c) => c.id === BLOOM_ID);
  if (bloom) return { x: bloom.x, z: bloom.z };
  const m = RIDE_LANDMARKS.lagoonLotus;
  const f = ctx.frame(m.branch, m.s, m.u, 0, {} as TrackFrame);
  return { x: f.x, z: f.z };
}

/**
 * The radius around (x, z), m, that no channel's volume reaches between heights y0 and y1: the plan distance to the nearest
 * channel edge (half width of its node) among the nodes whose water-and-clear-volume band meets [y0, y1]. Negative inside a channel.
 */
export function clearRadiusAt(ctx: Pick<BuildContext, 'spline'>, x: number, z: number, y0: number, y1: number): number {
  let free = Infinity;
  for (let b = 0; b < ctx.spline.branchCount; b++) {
    for (const n of ctx.spline.samples(b)) {
      const edge = Math.hypot(n.x - x, n.z - z) - n.w;
      if (edge >= free) continue;
      const lean = n.w * Math.abs(n.bankTan);
      if (y1 < n.y - lean - BELOW_WATER_OK || y0 > n.y + lean + CLEAR_H) continue;
      free = edge;
    }
  }
  return free;
}

/**
 * How far the open flower reaches from its middle at scale 1 (the farthest vertex of any petal at full opening and the top of the
 * breath), m, and how high it stands over its base.
 */
export function counterReach(scale = 1): { reach: number; height: number } {
  const root: V3 = [0, 0, 0];
  const rest: V3 = [0, 0, 0];
  const turned: V3 = [0, 0, 0];
  const axis: V3 = [0, 0, 0];
  let reach = 0;
  let height = 0;
  for (let k = 0; k < COUNTER_PETALS; k++) {
    const shape = counterShape(k, scale);
    const az = (k / COUNTER_PETALS) * TAU;
    root[0] = Math.cos(az) * counterRoot(k, scale);
    root[1] = COUNTER.hubRise * scale;
    root[2] = Math.sin(az) * counterRoot(k, scale);
    petalHingeAxis(az, axis);
    // the rest pose at the top of the breath, and the fully open one at the top of the breath: the two extremes
    const angles = [petalAngle(k, 0, 1), petalAngle(k, 1, 1)];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      for (const side of [-1, 0, 1]) {
        petalPoint(shape, root, az, t, side * petalHalfWidth(shape, t), rest);
        for (const angle of angles) {
          rotateAbout(rest, root, axis, angle, turned);
          reach = Math.max(reach, Math.hypot(turned[0], turned[2]));
          height = Math.max(height, turned[1]);
        }
      }
    }
  }
  return { reach, height };
}

/** How far from the wanted point the site is looked for when the point itself is cramped, m. */
export const SITE_SEARCH_M = 48;

/**
 * The site: the wanted point, or when the flower does not fit there at its design size the best place within SITE_SEARCH_M of it (the
 * largest flower, then the most room). null: nowhere has room for even the smallest (COUNTER.minScale), and nothing is built.
 */
export function planCounterSite(ctx: Pick<BuildContext, 'layout' | 'spline' | 'terrain' | 'frame'>): CounterSite | null {
  const want = counterWanted(ctx);
  const sea = Number.isFinite(ctx.terrain.seaLevel) ? ctx.terrain.seaLevel : 0;
  const unit = counterReach(1);
  const y0 = sea - 6;
  const y1 = sea + unit.height * COUNTER.maxScale + 3;
  const fits = (x: number, z: number): { free: number; scale: number } => {
    const free = clearRadiusAt(ctx, x, z, y0, y1);
    return { free, scale: clamp((free - COUNTER.margin) / unit.reach, 0, COUNTER.maxScale) };
  };
  let best = { x: want.x, z: want.z, ...fits(want.x, want.z) };
  // the wanted point first; if it is cramped (a hidden route may pass closer than the design assumed), the best place around it
  if (best.scale < 1) {
    for (let ring = 8; ring <= SITE_SEARCH_M; ring += 8) {
      const n = Math.round((ring * TAU) / 8);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const x = want.x + Math.cos(a) * ring;
        const z = want.z + Math.sin(a) * ring;
        const f = fits(x, z);
        if (f.scale > best.scale + 1e-6 || (f.scale === best.scale && f.free > best.free)) best = { x, z, ...f };
      }
      if (best.scale >= 1) break;
    }
  }
  if (best.scale < COUNTER.minScale) return null;
  // petal 0 faces the start grid
  const grid = ctx.frame(0, RIDE_LANDMARKS.startGrid.s, 0, 0, {} as TrackFrame);
  return { x: best.x, z: best.z, baseY: sea, free: best.free, scale: best.scale, yaw: Math.atan2(grid.z - best.z, grid.x - best.x) };
}

// ───────────────────────────── 5. geometry ─────────────────────────────

/** Vertex attributes of the petals and the marks: aPetal = [petal k, across -1..1 (marks: the edge of a stroke), along 0..1 (marks: 0 stroke, 1 lamp), hue turns]. */
const PETAL_ATTRS: ReadonlyArray<readonly [string, number]> = [['aPetal', 4], ['aHinge', 3], ['aAxis', 3], ['aLit', 1]];

/** Hue of petal k on the jewel wheel (ten jewels, one every 0.1). */
export const petalHue = (k: number): number => k / COUNTER_PETALS;

interface PetalFrame {
  k: number;
  shape: PetalShape;
  az: number;
  root: V3;
  axis: V3;
}

function petalFrames(site: CounterSite): PetalFrame[] {
  const out: PetalFrame[] = [];
  for (let k = 0; k < COUNTER_PETALS; k++) {
    const az = site.yaw + (k / COUNTER_PETALS) * TAU;
    const r = counterRoot(k, site.scale);
    const axis: V3 = [0, 0, 0];
    petalHingeAxis(az, axis);
    out.push({
      k, shape: counterShape(k, site.scale), az, axis,
      root: [site.x + Math.cos(az) * r, site.baseY + COUNTER.hubRise * site.scale, site.z + Math.sin(az) * r],
    });
  }
  return out;
}

/** The ten petals' bodies, one geometry. `aLit` starts at 0 (the part writes it). */
function petalGeometry(frames: readonly PetalFrame[], detail: number): THREE.BufferGeometry | null {
  const rows = Math.max(8, Math.round(COUNTER.rows * detail));
  const cols = detail < 0.6 ? 5 : COUNTER.cols;
  const grid = new AttrGrid(PETAL_ATTRS);
  for (const f of frames) {
    grid.grid(rows + 1, cols + 1, (r, c, out) => {
      const t = r / rows;
      const across = (c / cols) * 2 - 1;
      // across -1..1 is the blade's own width at t
      petalPoint(f.shape, f.root, f.az, t, across * petalHalfWidth(f.shape, t), out);
      return [f.k, across, t, petalHue(f.k), f.root[0], f.root[1], f.root[2], f.axis[0], f.axis[1], f.axis[2], 0];
    });
  }
  return grid.build();
}

/** Corner points of a stroke's ribbon: both edges of every point, mitred. */
export function ribbonEdges(stroke: Stroke, halfWidth: number): Array<readonly [left: P2, right: P2]> {
  const pts = stroke.closed ? [...stroke.pts, stroke.pts[0]!] : stroke.pts;
  const n = pts.length;
  const unit = (a: P2, b: P2): P2 => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const out: Array<readonly [P2, P2]> = [];
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? i - 1 : stroke.closed ? n - 2 : 0;
    const next = i < n - 1 ? i + 1 : stroke.closed ? 1 : n - 1;
    const before = unit(pts[prev]!, pts[i]!);
    const after = unit(pts[i]!, pts[next]!);
    // tangent: the average of the segment before and after (the one segment at an end)
    let tx = prev === i ? after[0] : next === i ? before[0] : before[0] + after[0];
    let ty = prev === i ? after[1] : next === i ? before[1] : before[1] + after[1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const nx = -ty;
    const ny = tx;
    // a corner is mitred so the line keeps its width, within reason
    const seg: P2 = prev === i ? after : before;
    const miter = 1 / Math.max(0.45, nx * -seg[1] + ny * seg[0]);
    const w = halfWidth * miter;
    out.push([[pts[i]![0] + nx * w, pts[i]![1] + ny * w], [pts[i]![0] - nx * w, pts[i]![1] - ny * w]]);
  }
  return out;
}

/** The marks: the ten pictograms as neon ribbons on the outer faces, and a lamp at each petal's root. */
function markGeometry(frames: readonly PetalFrame[], scale: number): THREE.BufferGeometry | null {
  const grid = new AttrGrid(PETAL_ATTRS);
  const G = COUNTER.glyphHalf * scale;
  const n: V3 = [0, 0, 0];
  const p: V3 = [0, 0, 0];
  for (const f of frames) {
    const art = PICTOGRAMS[f.k];
    const attrs = (edge: number, kind: number): number[] => [f.k, edge, kind, petalHue(f.k), f.root[0], f.root[1], f.root[2], f.axis[0], f.axis[1], f.axis[2], 0];
    if (art) {
      const at = (uv: P2, out: V3): V3 => {
        const t = clamp(COUNTER.glyphT + (uv[1] * G) / f.shape.length, 0.02, 0.98);
        petalPoint(f.shape, f.root, f.az, t, uv[0] * G, out);
        petalOuterNormal(f.shape, f.az, t, n);
        out[0] += n[0] * COUNTER.lift * scale;
        out[1] += n[1] * COUNTER.lift * scale;
        out[2] += n[2] * COUNTER.lift * scale;
        return out;
      };
      for (const stroke of art.strokes) {
        const edges = ribbonEdges(stroke, COUNTER.strokeHalf / COUNTER.glyphHalf);
        grid.grid(edges.length, 2, (r, c, out) => {
          at(edges[r]![c]!, p);
          out[0] = p[0];
          out[1] = p[1];
          out[2] = p[2];
          return attrs(c === 0 ? 1 : -1, 0);
        });
      }
    }
    // the lamp: an octahedron just inside the petal's root
    const lamp: V3 = [
      f.root[0] - Math.cos(f.az) * COUNTER.lampOut * scale, f.root[1] + COUNTER.lampUp * scale, f.root[2] - Math.sin(f.az) * COUNTER.lampOut * scale,
    ];
    const r = COUNTER.lamp * scale;
    latheGrid(grid, lamp, [
      { r: 0.001, y: -r, attrs: attrs(0, 1) }, { r, y: 0, attrs: attrs(0, 1) }, { r: 0.001, y: r, attrs: attrs(0, 1) },
    ], 4);
  }
  return grid.build();
}

/** Stem, receptacle, stamens and lily pads: one geometry with `aSolid` = [hue turns, glow share, lift when open, m]. */
function solidGeometry(site: CounterSite, detail: number): THREE.BufferGeometry | null {
  const grid = new AttrGrid([['aSolid', 3]]);
  const k = site.scale;
  const base: V3 = [site.x, site.baseY, site.z];
  const top = COUNTER.hubRise * k;
  const sides = Math.max(8, Math.round(14 * detail));
  const solid = (hue: number, glow: number, lift = 0): readonly number[] => [hue, glow, lift];
  latheGrid(grid, base, [
    { r: 1.25 * k, y: -6, attrs: solid(0.6, 0.7) }, { r: 1.05 * k, y: top * 0.4, attrs: solid(0.6, 0.7) },
    { r: 1.15 * k, y: top - 0.4 * k, attrs: solid(0.65, 0.75) },
  ], sides);
  // the receptacle: a cup the petals root in, dished on top
  latheGrid(grid, base, [
    { r: 1.2 * k, y: top - 0.6 * k, attrs: solid(0.8, 0.85) }, { r: 3.6 * k, y: top, attrs: solid(0.8, 0.95) },
    { r: 3.9 * k, y: top + 0.8 * k, attrs: solid(0.82, 1) }, { r: 3.2 * k, y: top + 1.3 * k, attrs: solid(0.84, 1) },
    { r: 0.001, y: top + 1.1 * k, attrs: solid(0.84, 0.9) },
  ], sides);
  // stamens: slim golden spikes round the middle, which rise when the flower opens
  const count = Math.max(10, Math.round(COUNTER.stamens * detail));
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + 0.11;
    const rr = (1.2 + 1.6 * ((i * 0.618) % 1)) * k;
    const tall = (2.6 + 1.2 * ((i * 0.37) % 1)) * k;
    latheGrid(grid, [site.x + Math.cos(a) * rr, site.baseY, site.z + Math.sin(a) * rr], [
      { r: 0.22 * k, y: top + 1.1 * k, attrs: solid(0.86 + 0.04 * (i % 3), 1.1, 0) },
      { r: 0.04 * k, y: top + 1.1 * k + tall, attrs: solid(0.86 + 0.04 * (i % 3), 1.3, COUNTER.stamenLift * k) },
    ], 4);
  }
  // lily pads on the sea round it, as far out as the free space lets them stand
  for (let i = 0; i < COUNTER.pads; i++) {
    const a = site.yaw + ((i + 0.5) / COUNTER.pads) * TAU + 0.3;
    const radius = (3 + 2.4 * ((i * 0.71) % 1)) * k;
    const out = (11.5 + 4.5 * ((i * 0.43) % 1)) * k;
    if (out + radius > site.free - 1.2) continue;
    latheGrid(grid, [site.x + Math.cos(a) * out, site.baseY, site.z + Math.sin(a) * out], [
      { r: 0.001, y: 0.18, attrs: solid(0.58, 0.6) }, { r: radius * 0.9, y: 0.12, attrs: solid(0.58, 0.55) },
      { r: radius, y: 0.45, attrs: solid(0.62, 0.7) },
    ], Math.max(10, Math.round(18 * detail)));
  }
  return grid.build();
}

// ───────────────────────────── 6. materials ─────────────────────────────

/** The position of a vertex of a petal part: turned about its petal's hinge by the petal's angle (petalAngle, in the shader). */
function turnedPosition(a: Node, hinge: Node, axis: Node, open: Node, beat: Node): Node {
  const start = a.x.mul(COUNTER.stagger);
  const ease = T.smoothstep(start, start.add(COUNTER.easeSpan), open);
  const angle = ease.mul(COUNTER.swing).add(beat.mul(COUNTER.breath));
  const rel = T.positionLocal.sub(hinge);
  const c = T.cos(angle);
  const s = T.sin(angle);
  return hinge.add(rel.mul(c).add(T.cross(axis, rel).mul(s)).add(axis.mul(T.dot(axis, rel).mul(c.oneMinus()))));
}

function petalMaterial(shared: SynShared, open: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:counter:petals', true);
  const a: Node = T.attribute('aPetal', 'vec4'); // petal k, across -1..1, along 0..1, hue turns
  const hinge: Node = T.attribute('aHinge', 'vec3');
  const axis: Node = T.attribute('aAxis', 'vec3');
  const lit: Node = T.attribute('aLit', 'float');
  m.positionNode = turnedPosition(a, hinge, axis, open, courseBeat(trip));
  m.colorNode = T.Fn(() => {
    // the body is held under the wall ceiling like every broad surface; a lit one a little fuller, never much brighter
    const graded = worldGradeNode(trip, dmtJewelNode(a.w.add(trip.dmt.hue)), 'wall');
    // neighbours share one luminance whatever their hue (PETAL_EQUALIZE): the ring never alternates bright and dim
    const luma = T.dot(graded, T.vec3(LUMA_R, LUMA_G, LUMA_B));
    const target = worldCeilingUniformNode(trip, 'wall').mul(BACKDROP_LIGHT * PETAL_TARGET_SHARE);
    const even = T.clamp(T.mix(T.float(1), target.div(T.max(luma, 1e-4)), PETAL_EQUALIZE), PETAL_FACTOR_MIN, PETAL_FACTOR_MAX);
    const paint = graded.mul(even).mul(trip.uGlow);
    const share = T.mix(T.float(UNLIT_BODY_SHARE), T.float(LIT_BODY_SHARE), lit);
    const along = T.mix(T.float(0.7), T.float(1), T.smoothstep(0, 0.75, a.z));
    const veins = T.float(1).sub(T.smoothstep(0.9, 1, T.abs(T.sin(a.y.mul(Math.PI * 3.5).add(a.z.mul(5))))).mul(0.16));
    // the answer is told by a hair-line edge and the tip, not by the body
    const edge = T.smoothstep(0.78, 1, T.abs(a.y));
    const tip = T.smoothstep(0.8, 1, a.z);
    const rim = neonNode(trip, a.w).mul(edge.mul(T.mix(T.float(0.22), T.float(1), lit)).add(tip.mul(lit).mul(0.5)));
    return T.vec4(paint.mul(share).mul(along).mul(veins).add(rim), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function markMaterial(shared: SynShared, open: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:counter:marks', true);
  const a: Node = T.attribute('aPetal', 'vec4'); // petal k, edge of the stroke (+-1), kind (0 stroke, 1 lamp), hue turns
  const hinge: Node = T.attribute('aHinge', 'vec3');
  const axis: Node = T.attribute('aAxis', 'vec3');
  const lit: Node = T.attribute('aLit', 'float');
  m.positionNode = turnedPosition(a, hinge, axis, open, courseBeat(trip));
  m.colorNode = T.Fn(() => {
    // a drawing fades as its petal lights; a lamp comes up with it
    const stroke = T.float(1).sub(lit.mul(0.88)).mul(T.smoothstep(0.55, 1, T.abs(a.y)).oneMinus().mul(0.4).add(0.6));
    const lamp = lit.mul(0.78).add(0.22);
    const strength = T.select(a.z.greaterThan(0.5), lamp, stroke);
    return T.vec4(neonNode(trip, a.w).mul(strength), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

function solidMaterial(shared: SynShared, open: Node): THREE.Material {
  const trip = shared.trip;
  const m = opaqueMaterial('syn:counter:solid', true);
  const a: Node = T.attribute('aSolid', 'vec3'); // hue turns, glow share, lift (m) when the flower is open
  m.positionNode = T.positionLocal.add(T.vec3(0, a.z.mul(open), 0));
  m.colorNode = T.Fn(() => {
    const paint = worldGradeNode(trip, dmtJewelNode(a.x.add(trip.dmt.hue)), 'wall').mul(trip.uGlow);
    const neon = neonNode(trip, a.x).mul(T.smoothstep(1, 1.3, a.y));
    return T.vec4(paint.mul(T.min(a.y, 1)).add(neon.mul(0.6)), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 7. the part ─────────────────────────────

/** A geometry whose `aLit` is written from the petal levels. */
interface LitMesh {
  readonly attr: THREE.BufferAttribute;
  /** The petal number of every vertex. */
  readonly petal: Uint8Array;
}

function litMeshOf(geometry: THREE.BufferGeometry): LitMesh {
  const a = geometry.getAttribute('aPetal') as THREE.BufferAttribute;
  const attr = geometry.getAttribute('aLit') as THREE.BufferAttribute;
  attr.setUsage(THREE.DynamicDrawUsage);
  const petal = new Uint8Array(a.count);
  for (let i = 0; i < a.count; i++) petal[i] = a.getX(i);
  return { attr, petal };
}

/** Writes what each vertex's petal level is (eased) into its `aLit`. */
export function writeLit(mesh: LitMesh, levels: ArrayLike<number>): void {
  const out = mesh.attr.array as Float32Array;
  for (let i = 0; i < mesh.petal.length; i++) out[i] = smoothstep(0, 1, levels[mesh.petal[i]!]!);
  mesh.attr.needsUpdate = true;
}

/** Grows a geometry's bounding sphere by `by` metres (a part that moves a known distance). */
function inflate(geometry: THREE.BufferGeometry, by: number): void {
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += by;
}

/**
 * The bounding box and sphere of a petal geometry over every pose it takes, rest to fully open at the top of the breath: the shader
 * turns the vertices about their hinges, and the sphere is what decides whether the mesh is in the view at all. A vertex moves along
 * an arc from its rest pose to its most open one, so the arc is walked in steps and a little spare is kept.
 */
export function fitSwing(geometry: THREE.BufferGeometry): THREE.Sphere {
  const pos = geometry.getAttribute('position');
  const a = geometry.getAttribute('aPetal');
  const hinge = geometry.getAttribute('aHinge');
  const axis = geometry.getAttribute('aAxis');
  const box = new THREE.Box3();
  const p: V3 = [0, 0, 0];
  const h: V3 = [0, 0, 0];
  const ax: V3 = [0, 0, 0];
  const q: V3 = [0, 0, 0];
  const at = new THREE.Vector3();
  const steps = 8;
  for (let i = 0; i < pos.count; i++) {
    p[0] = pos.getX(i); p[1] = pos.getY(i); p[2] = pos.getZ(i);
    h[0] = hinge.getX(i); h[1] = hinge.getY(i); h[2] = hinge.getZ(i);
    ax[0] = axis.getX(i); ax[1] = axis.getY(i); ax[2] = axis.getZ(i);
    const most = petalAngle(a.getX(i), 1, 1);
    for (let j = 0; j <= steps; j++) {
      rotateAbout(p, h, ax, (most * j) / steps, q);
      box.expandByPoint(at.set(q[0], q[1], q[2]));
    }
  }
  geometry.boundingBox = box;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  sphere.radius += 0.5;
  geometry.boundingSphere = sphere;
  return sphere;
}

export interface CounterHandle {
  readonly lights: PetalLights;
  readonly site: CounterSite;
  /** The uniform the petals are turned by (0 half open .. 1 fully open): the part writes it each frame. */
  readonly open: Node;
}

/** The handle of the last counter built on a runtime's root (tests read it; the runtime does not). */
const handles = new WeakMap<object, CounterHandle>();
export const counterOf = (ctx: Pick<BuildContext, 'root'>): CounterHandle | undefined => handles.get(ctx.root);

export const buildSynCounter: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const site = planCounterSite(ctx);
  if (!site) return;
  const frames = petalFrames(site);
  const open: Node = T.uniform(0);
  const detail = ctx.q.detail;

  const lights = new PetalLights();
  const lit: LitMesh[] = [];
  const petals = petalGeometry(frames, detail);
  if (petals) {
    fitSwing(petals);
    lit.push(litMeshOf(petals));
    shared.addMesh(ctx, new THREE.Mesh(petals, shared.own(petalMaterial(shared, open))), 'syn:counter:petals');
  }
  const marks = markGeometry(frames, site.scale);
  if (marks) {
    fitSwing(marks);
    lit.push(litMeshOf(marks));
    shared.addMesh(ctx, new THREE.Mesh(marks, shared.own(markMaterial(shared, open))), 'syn:counter:marks');
  }
  const solid = solidGeometry(site, detail);
  if (solid) {
    inflate(solid, COUNTER.stamenLift * site.scale + 1);
    shared.addMesh(ctx, new THREE.Mesh(solid, shared.own(solidMaterial(shared, open))), 'syn:counter:solid');
  }
  // two steady lights: gold in the receptacle, magenta low among the pads
  const hub = site.baseY + COUNTER.hubRise * site.scale;
  ctx.lights.add({ x: site.x, y: hub + 6 * site.scale, z: site.z, color: SYN.gold, intensity: 2200, distance: 140 });
  ctx.lights.add({ x: site.x, y: site.baseY + 4, z: site.z, color: SYN.magenta, intensity: 1200, distance: 90 });

  const layout = ctx.layout;
  const found = (): readonly number[] => litPetalsOf(layout, savedSecretIds(layout.id));
  lights.setAll(found(), true);
  const write = (): void => {
    for (const mesh of lit) writeLit(mesh, lights.level);
  };
  write();

  const air = layout.airSecret;
  const offs = [
    // a find this race lights its petal now (only the player's: boat 0)
    ctx.bus.on('secret', (e) => {
      if (e.boat !== 0) return;
      lights.light(petalOfSecretEvent(layout, e.other, e.value));
    }),
    ctx.bus.on('pickup', (e) => {
      if (e.boat !== 0 || !air || e.other !== air.pickup) return;
      lights.light(air.petal);
    }),
    // a new race: whatever the profile says now (it may have been cleared, or have grown elsewhere)
    ctx.bus.on('race:start', () => {
      lights.setAll(found(), true);
      write();
    }),
  ];

  const bloom = bloomIndexOf(layout);
  const state = createBloomState();
  const part: DynamicPart = {
    update(dt: number, _time: number, _camera: THREE.Camera, world: WorldState | null): void {
      open.value = readBloom(world, bloom, state).open;
      if (lights.step(dt)) write();
    },
    dispose(): void {
      for (const off of offs) off();
      handles.delete(ctx.root);
    },
  };
  handles.set(ctx.root, { lights, site, open });
  ctx.addDynamic(part);
};

/** The registered petal rhythm of the course that the counter's ten petals and the Lotus Crown's wall petals share. */
export const COUNTER_PATTERN = SYN_PATTERNS.crownPetals;
/** The brightest a petal body can be at Trip Intensity `i`, in the units of the course's ceilings: the wall ceiling after its backdrop share. */
export const petalBodyCeiling = (i: number): number => worldCeiling('wall', i) * BACKDROP_LIGHT;
