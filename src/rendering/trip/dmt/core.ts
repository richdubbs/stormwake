/**
 * Shared TSL helpers of the DMT patterns.
 *
 * ANTI-ALIASING: no pattern takes a screen derivative. Each receives `px`, the size of one pixel in its own input
 * units (the caller measures it once, in uniform control flow), and carries it through every fold, zoom and
 * inversion. So patterns may branch freely, a fold seam cannot smear a derivative, lines use an exact
 * box-filtered coverage, and anything too fine to resolve fades to its mean instead of shimmering.
 *
 * SIGNAL: every pattern returns vec4(hue turns, body 0..1, filament 0..1, ink 0..1). See palette.ts.
 *
 * Arguments of every pattern:
 *   p  vec2   pattern coordinates          px float  one pixel in the units of p
 *   a  vec4   (flow, zoom, spin, symmetry)
 *   b  vec4   (morph, cymM, cymN, contact)
 *   c  vec4   (pulse, bass, mids, highs)
 */
import { T, type Node } from '../../vfx/tsl';

export const TAU = Math.PI * 2;
export const SQRT3 = Math.sqrt(3);

/** Compile-time detail: 'high' for WebGPU near surfaces; 'low' for WebGL2, distance and the Low preset. */
export type DmtDetail = 'high' | 'low';

export type DmtPatternFn = (p: Node, px: Node, a: Node, b: Node, c: Node) => Node;

/** Wrap a pattern body in a real shader function (one copy of the code however often it is called). */
export function dmtFn(name: string, body: DmtPatternFn): DmtPatternFn {
  const fn = T.Fn(([p, px, a, b, c]: Node[]) => body(p, px, a, b, c)).setLayout({
    name,
    type: 'vec4',
    inputs: [
      { name: 'p', type: 'vec2' }, { name: 'px', type: 'float' },
      { name: 'a', type: 'vec4' }, { name: 'b', type: 'vec4' }, { name: 'c', type: 'vec4' },
    ],
  });
  return (p, px, a, b, c) => fn(p, px, a, b, c);
}

/** One lazily built copy of a pattern per detail level. */
export function perDetail(make: (detail: DmtDetail) => DmtPatternFn): (detail?: DmtDetail) => DmtPatternFn {
  const built = new Map<DmtDetail, DmtPatternFn>();
  return (detail = 'high') => {
    let fn = built.get(detail);
    if (!fn) {
      fn = make(detail);
      built.set(detail, fn);
    }
    return fn;
  };
}

export function rot(p: Node, angle: Node): Node {
  const c = T.cos(angle);
  const s = T.sin(angle);
  return T.vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
}

/** Mirrored saw: 0.5 at whole numbers, 0 half way between. Continuous, slope +-1. */
export function tri(x: Node): Node {
  return T.abs(T.fract(x).sub(0.5));
}

/** Distance from x to the nearest whole number, 0..0.5. */
export function toWhole(x: Node): Node {
  return T.float(0.5).sub(tri(x));
}

/** Exact box-filtered coverage of a line of half width `w` at distance `d` >= 0, for a pixel `px` wide. */
export function line(d: Node, w: Node | number, px: Node): Node {
  const half = T.max(px, 1e-5).mul(0.5);
  return T.clamp(T.min(d.add(half), w).sub(T.max(d.sub(half), T.float(w).negate())).div(half.mul(2)), 0, 1);
}

/** Coverage of the region sd < 0. */
export function fill(sd: Node, px: Node): Node {
  return T.clamp(T.float(0.5).sub(sd.div(T.max(px, 1e-5))), 0, 1);
}

/** 1 while a feature of this size covers more than `hi` pixels, 0 below `lo`. */
export function resolve(size: Node | number, px: Node, lo = 2.2, hi = 5.5): Node {
  return T.smoothstep(lo, hi, T.float(size).div(T.max(px, 1e-6)));
}

/** What a pattern settles to when it cannot be resolved: about the same light, no detail to alias. */
export const MEAN_BODY = 0.48;
export const MEAN_FILAMENT = 0.1;
export const MEAN_INK = 0.18;

export function settle(meanHue: Node, signal: Node, amount: Node): Node {
  // hue is never interpolated between unrelated values: it switches where detail is already half faded
  const hue = T.select(amount.greaterThan(0.5), signal.x, meanHue);
  return T.vec4(
    hue,
    T.mix(MEAN_BODY, signal.y, amount),
    T.mix(MEAN_FILAMENT, signal.z, amount),
    T.mix(MEAN_INK, signal.w, amount),
  );
}

export interface Bands {
  /** Band number (continuous where unresolved, so far-off bands blend instead of flickering). */
  index: Node;
  /** Rounded relief across each band, 0 at its edges to 1 in its middle. */
  relief: Node;
  /** Coverage of the dark seam between bands. */
  seam: Node;
  /** Coverage of the bright thread down each band's middle. */
  thread: Node;
}

/** Nested jewel bands along a distance field. `offset` slides them, in band units. */
export function bands(
  d: Node, spacing: Node | number, seamHalf: Node | number, threadHalf: Node | number, px: Node,
  offset: Node | number = 0,
): Bands {
  const size = T.float(spacing);
  const k = d.div(size).add(offset);
  const index = T.floor(k);
  const f = k.sub(index);
  const sharp = resolve(size, px, 1.8, 4.2);
  const edge = T.min(f, T.float(1).sub(f)).mul(size);
  const middle = T.abs(f.sub(0.5)).mul(size);
  const tube = f.mul(2).sub(1);
  return {
    index: T.mix(k.sub(0.5), index, sharp),
    relief: T.mix(0.62, T.sqrt(T.max(T.float(1).sub(tube.mul(tube)), 0)), sharp),
    seam: T.mix(MEAN_INK, line(edge, seamHalf, px), sharp),
    thread: T.mix(MEAN_FILAMENT, line(middle, threadHalf, px), sharp),
  };
}

/** atan2 wrapped to (-PI, PI] after adding `turn` radians. */
export function angleOf(p: Node, turn: Node | number = 0): Node {
  const raw = T.atan(p.y, p.x).add(turn);
  return raw.sub(T.floor(raw.div(TAU).add(0.5)).mul(TAU));
}

/**
 * Kaleidoscope angle for ANY order, whole or not: mirror about the x axis first, then fold into sectors of
 * TAU / order. Result is 0..PI / order and continuous everywhere, so the order can morph smoothly.
 */
export function foldAngle(angle: Node, order: Node | number): Node {
  const sector = T.float(TAU).div(order);
  const mirrored = T.abs(angle);
  return T.abs(T.mod(mirrored.add(sector.mul(0.5)), sector).sub(sector.mul(0.5)));
}

/** Mirror fold of a point into the first half sector of an n-fold kaleidoscope. */
export function kfold(p: Node, order: Node | number, turn: Node | number = 0): Node {
  const angle = foldAngle(angleOf(p, turn), order);
  return T.vec2(T.cos(angle), T.sin(angle)).mul(T.length(p));
}

const HEX_STEP = [1, SQRT3] as const;

/** Hexagonal cell of unit width (flat sides at x = +-0.5): vec4(local.xy, centre.xy). */
export function hexCell(p: Node): Node {
  const step = T.vec2(HEX_STEP[0], HEX_STEP[1]);
  const half = step.mul(0.5);
  const a = T.mod(p, step).sub(half);
  const b = T.mod(p.sub(half), step).sub(half);
  const local = T.select(T.dot(a, a).lessThan(T.dot(b, b)), a, b);
  return T.vec4(local, p.sub(local));
}

/** Distance from a point of hexCell to its nearest edge (0 at the edge, 0.5 at the centre). */
export function hexEdge(local: Node): Node {
  const q = T.abs(local);
  return T.float(0.5).sub(T.max(q.x, T.dot(q, T.vec2(0.5, SQRT3 / 2))));
}

export function segment(p: Node, from: Node, to: Node): Node {
  const along = to.sub(from);
  const rel = p.sub(from);
  const h = T.clamp(T.dot(rel, along).div(T.max(T.dot(along, along), 1e-6)), 0, 1);
  return T.length(rel.sub(along.mul(h)));
}

/** 0..1 hash of a whole-number cell. Offsets keep the integer conversion away from negative values. */
export function cellHash(cell: Node, salt = 0): Node {
  const x = T.uint(cell.x.add(40000));
  const y = T.uint(cell.y.add(40000));
  return T.hash(x.mul(T.uint(73856093)).bitXor(y.mul(T.uint(19349663))).add(T.uint(salt * 83492791 % 2147483647)));
}

/** Smooth value noise 0..1. */
export const valueNoise: (p: Node) => Node = T.Fn(([p]: Node[]) => {
  const cell = T.floor(p).toVar();
  const f = T.fract(p).toVar();
  const s = f.mul(f).mul(T.vec2(3).sub(f.mul(2)));
  const a = cellHash(cell);
  const b = cellHash(cell.add(T.vec2(1, 0)));
  const c = cellHash(cell.add(T.vec2(0, 1)));
  const d = cellHash(cell.add(T.vec2(1, 1)));
  return T.mix(T.mix(a, b, s.x), T.mix(c, d, s.x), s.y);
}).setLayout({ name: 'dmtValueNoise', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] });

/** Smooth organic domain warp from a few sines: everything breathes and crawls. Amplitude about `amount`. */
export function crawl(p: Node, t: Node, amount: Node | number): Node {
  const x = T.sin(p.y.mul(1.7).add(t.mul(1.3))).add(T.sin(p.y.mul(0.83).add(p.x.mul(1.13)).sub(t.mul(0.9))));
  const y = T.cos(p.x.mul(1.9).sub(t.mul(1.1))).add(T.sin(p.x.mul(0.71).sub(p.y.mul(1.31)).add(t.mul(0.7))));
  return p.add(T.vec2(x, y).mul(T.float(amount).mul(0.5)));
}

/** Select by a whole-number float index, 0..values.length - 1. */
export function pick(index: Node, values: readonly (Node | number)[]): Node {
  let out: Node = T.float(values[values.length - 1] as number);
  for (let i = values.length - 2; i >= 0; i--) {
    out = T.select(index.lessThan(i + 0.5), T.float(values[i] as number), out);
  }
  return out;
}

/**
 * Where a log-polar or hyperbolic pattern runs out of pixels: rings and petals spaced in PIXELS, so they are
 * crisp at any resolution. d is the distance from the singular place, angle runs along it.
 */
export function vortex(d: Node, angle: Node, px: Node, flow: Node, hue: Node, petals: number): Node {
  const spacing = T.max(px.mul(7), 0.0105);
  const scallop = T.cos(angle.mul(petals).add(flow.mul(TAU * 0.1))).mul(spacing).mul(0.34);
  const rings = bands(d.add(scallop), spacing, spacing.mul(0.14), spacing.mul(0.11), px, flow.negate());
  return T.vec4(
    hue.add(rings.index.mul(0.137)),
    rings.relief.mul(T.mod(rings.index, 2).mul(0.4).add(0.6)),
    rings.thread.mul(0.7),
    rings.seam,
  );
}
