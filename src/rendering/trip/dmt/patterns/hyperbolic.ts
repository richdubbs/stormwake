/**
 * Hyperbolic tessellation: the {8,3} tiling in the Poincare disk, endlessly streaming.
 *
 * A point is folded by the eight mirrors through the centre and inverted in the circle that carries a tile edge
 * until it lands in the fundamental triangle; every inversion magnifies, and the magnification carries the pixel
 * size, so the infinitely small tiles at the rim fade out cleanly. The disk is translated by a true hyperbolic
 * isometry: for an even-sided tiling a translation by one tile spacing is a symmetry, so tiles pour out of one
 * side of the disk and into the other for ever with no seam. Outside the disk its mirror world fills the plane.
 *
 * p: the disk has radius 1.
 */
import { T } from '../../../vfx/tsl';
import { bands, dmtFn, line, perDetail, resolve, rot, settle, tri, vortex } from '../core';

const SIDES = 8;
const MEET = 3;
const HALF = Math.PI / SIDES;
const ROOT = Math.sqrt(Math.cos(Math.PI / MEET) ** 2 - Math.sin(HALF) ** 2);
/** Centre and radius of the circle that carries a tile edge (it meets the unit circle at right angles). */
export const DMT_HYPER_CENTRE = Math.cos(Math.PI / MEET) / ROOT;
export const DMT_HYPER_RADIUS = Math.sin(HALF) / ROOT;
/** Hyperbolic distance between neighbouring tile centres: the translation period. */
export const DMT_HYPER_PERIOD = 2 * Math.atanh(1 / DMT_HYPER_CENTRE);

export const dmtHyperbolic = perDetail((detail) => dmtFn(`dmtHyperbolic_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const morph = b.x;
  const pulse = c.x;

  const radius2 = T.max(T.dot(p, p), 1e-5).toVar();
  const outside = T.step(1, radius2).toVar();
  const w = T.select(radius2.greaterThan(1), p.div(radius2), p).toVar();
  const jacobian = T.select(radius2.greaterThan(1), T.float(1).div(radius2), T.float(1)).toVar();

  w.assign(rot(w, spin.mul(0.3)));
  // hyperbolic translation along x by one tile spacing per cycle: seamless, since 8 is even
  const travel = T.fract(flow.mul(0.15)).sub(0.5).mul(DMT_HYPER_PERIOD);
  const shift = T.exp(travel).sub(1).div(T.exp(travel).add(1)).toVar();
  const numerator = T.vec2(w.x.add(shift), w.y);
  const denominator = T.vec2(w.x.mul(shift).add(1), w.y.mul(shift)).toVar();
  const norm = T.max(T.dot(denominator, denominator), 1e-5).toVar();
  const z = T.vec2(
    numerator.x.mul(denominator.x).add(numerator.y.mul(denominator.y)),
    numerator.y.mul(denominator.x).sub(numerator.x.mul(denominator.y)),
  ).div(norm).toVar();
  jacobian.mulAssign(T.float(1).sub(shift.mul(shift)).div(norm));

  // ── fold into the fundamental triangle ──
  const centre = T.vec2(DMT_HYPER_CENTRE, 0);
  const radiusSq = DMT_HYPER_RADIUS ** 2;
  const mirror = T.vec2(-Math.sin(HALF), Math.cos(HALF));
  const foldEight = (): void => {
    z.assign(T.abs(z));
    z.assign(T.select(z.y.greaterThan(z.x), z.yx, z));
    const side = T.max(T.dot(z, mirror), 0);
    z.subAssign(mirror.mul(side.mul(2)));
    z.y.assign(T.abs(z.y));
  };
  T.Loop(detail === 'high' ? 14 : 8, () => {
    foldEight();
    const rel = z.sub(centre).toVar();
    const d2 = T.dot(rel, rel).toVar();
    T.If(d2.greaterThanEqual(radiusSq), () => {
      T.Break();
    });
    const factor = T.float(radiusSq).div(T.max(d2, 1e-6)).toVar();
    z.assign(centre.add(rel.mul(factor)));
    jacobian.mulAssign(factor);
  });
  foldEight();

  const zpx = px.mul(jacobian).toVar();
  const rho = T.length(z).toVar();
  const theta = T.atan(z.y, z.x).toVar(); // 0 .. PI / 8
  const edge = T.max(T.length(z.sub(centre)).sub(DMT_HYPER_RADIUS), 0).toVar();

  // everything below is measured from the tile itself, so it is the same on every tile and never jumps
  const screen = T.sqrt(radius2);
  const wave = screen.mul(0.5).sub(flow.mul(0.15));

  // ── nested octagons running in from the edges ──
  const nest = bands(edge, 0.036, 0.005, 0.0042, zpx, flow.mul(0.5).add(pulse.mul(0.25)));
  const hue = nest.index.mul(0.115).add(wave).add(outside.mul(0.5)).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.45).add(0.55)).toVar();
  const filament = nest.thread.mul(0.55).toVar();
  const ink = nest.seam.toVar();

  const strap = pulse.mul(0.008).add(0.013);
  filament.assign(T.max(filament, line(edge, strap.mul(0.5), zpx)));
  filament.assign(T.max(filament, line(T.abs(edge.sub(strap)), 0.0045, zpx)));
  ink.assign(T.max(ink, line(T.abs(edge.sub(strap.add(0.012))), 0.0065, zpx)));

  // ── a sixteen-petal flower in every tile ──
  const petalShape = T.abs(T.cos(theta.mul(SIDES)));
  const bloomR = petalShape.mul(0.075).add(0.175).add(pulse.mul(0.022))
    .add(T.sin(morph.mul(0.8)).mul(0.018));
  const flower = rho.sub(bloomR).toVar();
  const inFlower = T.step(flower, 0).toVar();
  const petals = bands(flower, 0.03, 0.0042, 0.0034, zpx, flow.negate());
  hue.assign(T.mix(hue, petals.index.mul(0.16).add(wave).add(0.44), inFlower));
  body.assign(T.mix(body, petals.relief, inFlower));
  filament.assign(T.mix(filament, petals.thread, inFlower));
  ink.assign(T.mix(ink, petals.seam, inFlower));
  ink.assign(T.max(ink, line(T.abs(flower), 0.013, zpx)));
  filament.assign(T.max(filament, line(T.abs(flower.sub(0.022)), pulse.mul(0.003).add(0.0052), zpx)));

  // petal midribs and the spokes to the tile corners
  const ribs = line(T.abs(theta.sub(HALF * 0.5)).mul(rho), 0.0026, zpx).mul(inFlower).mul(T.step(0.08, rho));
  filament.assign(T.max(filament, ribs.mul(0.8)));
  const spoke = line(T.abs(z.x.mul(Math.sin(HALF)).sub(z.y.mul(Math.cos(HALF)))), 0.004, zpx);
  filament.assign(T.max(filament, spoke.mul(T.float(1).sub(inFlower)).mul(0.9)));
  const midline = line(z.y, 0.003, zpx).mul(T.float(1).sub(inFlower));
  ink.assign(T.max(ink, midline));

  // ── the eye of each tile ──
  const eye = rho.sub(pulse.mul(0.016).add(0.085)).toVar();
  const inEye = T.step(eye, 0).toVar();
  const iris = tri(theta.mul(48 / Math.PI).add(rho.mul(22)).sub(flow)).mul(2);
  const irisSharp = resolve(0.02, zpx, 1.8, 4);
  hue.assign(T.mix(hue, wave.add(0.14).add(rho.mul(1.9)), inEye));
  body.assign(T.mix(body, T.mix(0.6, iris, irisSharp).mul(0.65).add(0.35), inEye));
  ink.assign(T.mix(ink, T.step(rho, pulse.mul(0.01).add(0.036)), inEye));
  filament.assign(T.mix(filament, line(T.abs(rho.sub(0.056)), 0.0036, zpx), inEye));
  filament.assign(T.max(filament, line(T.abs(eye), 0.006, zpx)));
  filament.assign(T.max(filament, line(T.length(z.sub(T.vec2(0.016, 0.008))), 0.007, zpx)));

  // ── jewels where three tiles meet ──
  const corner = T.vec2(Math.cos(HALF), Math.sin(HALF));
  const cornerDistance = Math.hypot(DMT_HYPER_CENTRE - Math.cos(HALF) * 0.4062, Math.sin(HALF) * 0.4062);
  const vertexAt = corner.mul(0.4062);
  const jewel = T.length(z.sub(vertexAt)).toVar();
  const jewelR = T.float(Math.min(0.072, Math.abs(cornerDistance))).add(pulse.mul(0.012));
  const inJewel = T.step(jewel, jewelR).toVar();
  const facets = bands(jewel, 0.021, 0.003, 0.0028, zpx, flow);
  hue.assign(T.mix(hue, facets.index.mul(0.21).add(wave).add(0.72), inJewel));
  body.assign(T.mix(body, facets.relief, inJewel));
  ink.assign(T.mix(ink, facets.seam, inJewel));
  filament.assign(T.mix(filament, facets.thread, inJewel));
  filament.assign(T.max(filament, line(T.abs(jewel.sub(jewelR)), 0.0055, zpx)));

  // the horizon of the disk burns
  const horizon = T.abs(T.sqrt(radius2).sub(1));
  filament.assign(T.max(filament, line(horizon, pulse.mul(0.006).add(0.006), px)));

  const signal = T.vec4(hue, body, filament, ink);
  const visible = resolve(0.12, zpx, 0.9, 3.6).toVar();
  const out = settle(wave.add(0.3), signal, visible).toVar();
  // where the tiles shrink past the pixels, the horizon becomes a corona of fine rings
  const corona = T.float(1).sub(visible).mul(T.smoothstep(0.3, 0.12, horizon));
  const rings = vortex(horizon, T.atan(p.y, p.x), px, flow, flow.mul(-0.1).add(0.2), 64);
  out.assign(T.select(corona.greaterThan(0.5), rings, out));
  out.z.assign(T.max(out.z, line(horizon, pulse.mul(0.006).add(0.006), px)));
  return out;
}));
