/**
 * Periodic (seamlessly tileable) noise in TSL. Every function takes a lattice position and an
 * integer period; sampling `f(uv * k, k)` for uv in [0,1] therefore wraps without a seam.
 * All are emitted as real shader functions (setLayout) so each recipe compiles quickly.
 */
import { Fn, Loop, float, floor, fract, int, uint, uvec2, vec2, vec4, mix, dot, length, If, cos, sin, abs } from 'three/tsl';
import type { Node } from 'three/webgpu';

export type F = Node<'float'>;
export type V2 = Node<'vec2'>;
export type V3 = Node<'vec3'>;
export type V4 = Node<'vec4'>;

/** Visits the 3x3 neighbourhood of a lattice cell (the TSL typings do not model named loops). */
export function loop3x3(prefix: string, body: (ox: F, oy: F) => void): void {
  type NamedLoop = (cfg: object, fn: (vars: Record<string, Node<'int'>>) => void) => void;
  const loop = Loop as unknown as NamedLoop;
  const x = `${prefix}x`;
  const y = `${prefix}y`;
  loop({ start: int(-1), end: int(1), type: 'int', condition: '<=', name: y }, (outer) => {
    loop({ start: int(-1), end: int(1), type: 'int', condition: '<=', name: x }, (inner) => {
      body(float(inner[x]), float(outer[y]));
    });
  });
}

/** PCG2D hash of a non-negative integer lattice cell. Returns two values in [0,1). */
export const hash22 = /*@__PURE__*/ Fn(([cell]: [V2]) => {
  // The uint bit operators are missing from the TSL typings for VarNode, hence the narrow cast.
  type Bits = { bitXor(v: unknown): Bits; shiftRight(v: unknown): Bits } & Node<'uvec2'>;
  const by = (n: number) => uvec2(uint(n), uint(n));
  const v = uvec2(cell).mul(uint(1664525)).add(uint(1013904223)).toVar();
  const bits = v as unknown as Bits;
  v.x.addAssign(v.y.mul(uint(1664525)));
  v.y.addAssign(v.x.mul(uint(1664525)));
  v.assign(bits.bitXor(bits.shiftRight(by(16))));
  v.x.addAssign(v.y.mul(uint(1664525)));
  v.y.addAssign(v.x.mul(uint(1664525)));
  v.assign(bits.bitXor(bits.shiftRight(by(16))));
  return vec2(bits.shiftRight(by(8))).mul(1 / 16777216);
}).setLayout({ name: 'forgeHash22', type: 'vec2', inputs: [{ name: 'cell', type: 'vec2' }] });

/** Wraps an integer lattice coordinate into [0, period) and offsets it by a seed. */
const wrapCell = /*@__PURE__*/ Fn(([i, period, seed]: [V2, V2, F]) => {
  const w = i.sub(period.mul(floor(i.add(0.5).div(period))));
  return w.add(vec2(seed.mul(1013), seed.mul(1619)));
}).setLayout({
  name: 'forgeWrapCell', type: 'vec2',
  inputs: [{ name: 'i', type: 'vec2' }, { name: 'period', type: 'vec2' }, { name: 'seed', type: 'float' }],
});

/** Hash of a periodic cell, for per-brick / per-plank randomness. */
export const cellHash = /*@__PURE__*/ Fn(([i, period, seed]: [V2, V2, F]) => {
  return hash22(wrapCell(i, period, seed));
}).setLayout({
  name: 'forgeCellHash', type: 'vec2',
  inputs: [{ name: 'i', type: 'vec2' }, { name: 'period', type: 'vec2' }, { name: 'seed', type: 'float' }],
});

/** Periodic gradient noise, roughly in [-1, 1]. */
export const gnoise = /*@__PURE__*/ Fn(([p, period, seed]: [V2, V2, F]) => {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
  const grad = (ox: number, oy: number) => {
    const o = vec2(ox, oy);
    const a = hash22(wrapCell(i.add(o), period, seed)).x.mul(6.28318530718);
    return dot(vec2(cos(a), sin(a)), f.sub(o));
  };
  return mix(mix(grad(0, 0), grad(1, 0), u.x), mix(grad(0, 1), grad(1, 1), u.x), u.y).mul(1.41);
}).setLayout({
  name: 'forgeGNoise', type: 'float',
  inputs: [{ name: 'p', type: 'vec2' }, { name: 'period', type: 'vec2' }, { name: 'seed', type: 'float' }],
});

/** Periodic fractal gradient noise, roughly [-1, 1]. `uv` in tile space, `freq` integer cells per tile. */
export const fbm = /*@__PURE__*/ Fn(([uv, freq, octaves, gain, seed]: [V2, V2, Node<'int'>, F, F]) => {
  const sum = float(0).toVar();
  const amp = float(0.5).toVar();
  const norm = float(0).toVar();
  const f = vec2(freq).toVar();
  Loop({ start: int(0), end: octaves, type: 'int', condition: '<' }, ({ i }: { i: Node<'int'> }) => {
    sum.addAssign(gnoise(uv.mul(f), f, seed.add(float(i).mul(7))).mul(amp));
    norm.addAssign(amp);
    amp.mulAssign(gain);
    f.mulAssign(2);
  });
  return sum.div(norm);
}).setLayout({
  name: 'forgeFbm', type: 'float',
  inputs: [
    { name: 'uvIn', type: 'vec2' }, { name: 'freq', type: 'vec2' }, { name: 'octaves', type: 'int' },
    { name: 'gain', type: 'float' }, { name: 'seed', type: 'float' },
  ],
});

/** Ridged fractal noise in [0, 1]: sharp crests where the underlying noise crosses zero. */
export const ridged = /*@__PURE__*/ Fn(([uv, freq, octaves, gain, seed]: [V2, V2, Node<'int'>, F, F]) => {
  const sum = float(0).toVar();
  const amp = float(0.5).toVar();
  const norm = float(0).toVar();
  const f = vec2(freq).toVar();
  Loop({ start: int(0), end: octaves, type: 'int', condition: '<' }, ({ i }: { i: Node<'int'> }) => {
    const n = float(1).sub(abs(gnoise(uv.mul(f), f, seed.add(float(i).mul(11))))).toVar();
    sum.addAssign(n.mul(n).mul(amp));
    norm.addAssign(amp);
    amp.mulAssign(gain);
    f.mulAssign(2);
  });
  return sum.div(norm);
}).setLayout({
  name: 'forgeRidged', type: 'float',
  inputs: [
    { name: 'uvIn', type: 'vec2' }, { name: 'freq', type: 'vec2' }, { name: 'octaves', type: 'int' },
    { name: 'gain', type: 'float' }, { name: 'seed', type: 'float' },
  ],
});

/**
 * Periodic Worley / Voronoi. Returns (F1, F2, id0, id1) where distances are in cell units and the ids
 * belong to the nearest feature point.
 */
export const worley = /*@__PURE__*/ Fn(([p, period, jitter, seed]: [V2, V2, F, F]) => {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const f1 = float(8).toVar();
  const f2 = float(8).toVar();
  const id = vec2(0).toVar();
  loop3x3('w', (ox, oy) => {
    const o = vec2(ox, oy);
    const wrapped = wrapCell(i.add(o), period, seed).toVar();
    const h = hash22(wrapped);
    const r = o.add(vec2(0.5)).add(h.sub(0.5).mul(jitter)).sub(f);
    const d = length(r).toVar();
    If(d.lessThan(f1), () => {
      f2.assign(f1);
      f1.assign(d);
      id.assign(hash22(wrapped.add(vec2(37, 91))));
    }).ElseIf(d.lessThan(f2), () => {
      f2.assign(d);
    });
  });
  return vec4(f1, f2, id);
}).setLayout({
  name: 'forgeWorley', type: 'vec4',
  inputs: [
    { name: 'p', type: 'vec2' }, { name: 'period', type: 'vec2' }, { name: 'jitter', type: 'float' },
    { name: 'seed', type: 'float' },
  ],
});

// ───────── Convenience wrappers (inline) ─────────

/** fbm at integer frequency (fx, fy) over the tile. */
export const fbmT = (uv: V2, fx: number, fy: number, octaves: number, seed: number, gain = 0.5): F =>
  fbm(uv, vec2(fx, fy), int(octaves), float(gain), float(seed));

export const ridgedT = (uv: V2, fx: number, fy: number, octaves: number, seed: number, gain = 0.5): F =>
  ridged(uv, vec2(fx, fy), int(octaves), float(gain), float(seed));

export const noiseT = (uv: V2, fx: number, fy: number, seed: number): F =>
  gnoise(uv.mul(vec2(fx, fy)), vec2(fx, fy), float(seed));

export const worleyT = (uv: V2, fx: number, fy: number, seed: number, jitter = 0.9): V4 =>
  worley(uv.mul(vec2(fx, fy)), vec2(fx, fy), float(jitter), float(seed));

/** Two independent low-frequency noises used to domain-warp a coordinate. */
export const warpT = (uv: V2, freq: number, octaves: number, seed: number, amount: number): V2 =>
  uv.add(vec2(fbmT(uv, freq, freq, octaves, seed), fbmT(uv, freq, freq, octaves, seed + 31)).mul(amount));
