/**
 * Interlocking star-polygon tilework (Hankin's "polygons in contact").
 *
 * On a honeycomb, two straps leave the middle of every edge at the contact angle and run on until they meet the
 * straps from the neighbouring edges: the stars, hexagons and kites of Islamic tilework appear, and they join
 * perfectly across cells. Morphing the contact angle turns one star family into another. A second, finer family
 * at the complementary angle is woven through, the regions between straps are filled with nested jewel frames,
 * and each star centre is a rosette.
 *
 * Medallions open across it, folding the tilework into rose windows of itself.
 *
 * p: one unit is one cell.
 */
import { T, type Node } from '../../../vfx/tsl';
import { bands, dmtFn, hexCell, hexEdge, line, perDetail, resolve, segment, settle, tri } from '../core';
import { medallion } from './medallion';

/** Distance to the strap leaving the edge midpoint at contact angle `angle`, continued across the wedge mirror. */
function strapDistance(q: Node, mirrored: Node, angle: Node, reach: number): Node {
  const from = T.vec2(0.5, 0);
  const dir = T.vec2(T.sin(angle).negate(), T.cos(angle));
  // where the ray meets the 30 degree mirror
  const length = T.float(0.5).div(T.sin(angle).add(T.cos(angle).mul(1.7320508)));
  const to = from.add(dir.mul(length.mul(reach)));
  return T.min(segment(q, from, to), segment(mirrored, from, to));
}

export const dmtGirih = perDetail((detail) => dmtFn(`dmtGirih_${detail}`, (plane, pixel, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const morph = b.x;
  const contact = b.w;
  const pulse = c.x;

  // medallions: places where the tilework folds into rose windows of itself
  const fold = medallion(plane, pixel, a, b, c, 3.9, 1.6, 'star');
  const p = fold.p;
  const px = fold.px.toVar();

  const cell = hexCell(p).toVar();
  const local = cell.xy.toVar();
  const centre = cell.zw.toVar();
  const rr = T.length(local).toVar();
  const sector = T.float(Math.PI / 3);
  const theta = T.abs(T.mod(T.atan(local.y, local.x).add(Math.PI / 6), sector).sub(Math.PI / 6)).toVar();
  const q = T.vec2(T.cos(theta), T.sin(theta)).mul(rr).toVar();
  // reflection of q in the 30 degree mirror
  const mirrored = T.vec2(
    q.x.mul(0.5).add(q.y.mul(0.8660254)),
    q.x.mul(0.8660254).sub(q.y.mul(0.5)),
  ).toVar();

  // the contact angle ripples hard from cell to cell: one star family is always turning into the next
  const wave = T.sin(T.length(centre).mul(1.25).sub(morph.mul(1.7))).mul(0.27);
  const angle = T.clamp(contact.add(wave), 0.4, 1.25).toVar();
  const main = strapDistance(q, mirrored, angle, 1.5).toVar();
  const second = strapDistance(q, mirrored, T.float(1.5).sub(angle.mul(0.82)), 1.9).toVar();
  const edge = hexEdge(local).toVar();

  const width = pulse.mul(0.011).add(0.025);
  const ground = main.sub(width).toVar();
  const nest = bands(ground, 0.036, 0.0047, 0.004, px, flow.mul(-0.5));
  // which side of the star: inner star against outer ground
  const starR = T.float(0.5).mul(T.cos(angle)).div(T.sin(angle).add(T.cos(angle).mul(1.7320508))).mul(2);
  const inner = T.step(rr.sub(starR.mul(0.55)), theta.mul(-0.12).add(0.2));
  const ringHue = T.floor(T.length(centre).add(0.5)).mul(0.083);

  const hue = ringHue.add(inner.mul(0.46)).add(nest.index.mul(0.093)).add(rr.mul(0.22)).sub(flow.mul(0.1)).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.4).add(0.6)).toVar();
  const filament = nest.thread.mul(0.45).toVar();
  const ink = nest.seam.mul(0.9).toVar();

  // ── the fine woven family ──
  const fineStrap = line(second, pulse.mul(0.003).add(0.0058), px);
  const fineRim = line(second, 0.016, px);
  filament.assign(T.max(filament, fineStrap));
  ink.assign(T.max(ink, fineRim.sub(fineStrap)));

  // ── the main strap: gold rails, a dark gutter and light running inside ──
  const inStrap = T.step(main, width).toVar();
  const run = tri(q.x.mul(11).add(q.y.mul(6.4)).sub(flow.mul(1.0))).mul(2);
  const strapBody = T.mix(0.7, run.mul(0.55).add(0.45), resolve(0.045, px, 2, 4.5));
  hue.assign(T.mix(hue, ringHue.add(0.19).add(rr.mul(0.4)).sub(flow.mul(0.2)), inStrap));
  body.assign(T.mix(body, strapBody, inStrap));
  filament.assign(T.mix(filament, line(main, 0.0042, px), inStrap));
  ink.assign(T.mix(ink, T.float(0), inStrap));
  filament.assign(T.max(filament, line(T.abs(main.sub(width.mul(0.78))), pulse.mul(0.002).add(0.0048), px)));
  ink.assign(T.max(ink, line(T.abs(main.sub(width.add(0.007))), 0.0085, px)));
  // over and under: where the fine family crosses, the main strap dips beneath it
  const under = line(second, 0.019, px).mul(inStrap).mul(T.step(0.06, edge));
  ink.assign(T.max(ink, under.sub(fineStrap)));
  filament.assign(T.max(filament, fineStrap.mul(under)));

  // ── the rosette at each star's heart ──
  const turn = T.sin(spin).mul(1.5);
  const petal = T.abs(T.cos(T.atan(local.y, local.x).mul(6).add(turn)));
  const rosette = rr.sub(petal.mul(0.052).add(0.096).add(pulse.mul(0.022))).toVar();
  const inRosette = T.step(rosette, 0).toVar();
  const rosetteRings = bands(rosette, 0.022, 0.003, 0.0027, px, flow);
  hue.assign(T.mix(hue, ringHue.add(0.62).add(rosetteRings.index.mul(0.18)), inRosette));
  body.assign(T.mix(body, rosetteRings.relief, inRosette));
  filament.assign(T.mix(filament, rosetteRings.thread, inRosette));
  ink.assign(T.mix(ink, rosetteRings.seam, inRosette));
  filament.assign(T.max(filament, line(T.abs(rosette), 0.006, px)));
  ink.assign(T.max(ink, line(T.abs(rosette.sub(0.015)), 0.008, px)));
  const bead = rr.sub(pulse.mul(0.01).add(0.027));
  body.assign(T.mix(body, T.float(1), T.step(bead, 0)));
  filament.assign(T.max(filament, line(T.abs(bead), 0.006, px)));

  // ── star points on the edge midpoints ──
  const point = T.abs(q.x.sub(0.5)).add(q.y.mul(1.35)).sub(pulse.mul(0.02).add(0.07)).toVar();
  const inPoint = T.step(point, 0).toVar();
  const pointRings = bands(point, 0.024, 0.0034, 0.003, px, flow.negate());
  hue.assign(T.mix(hue, ringHue.add(0.34).add(pointRings.index.mul(0.21)), inPoint));
  body.assign(T.mix(body, pointRings.relief, inPoint));
  ink.assign(T.mix(ink, pointRings.seam, inPoint));
  filament.assign(T.mix(filament, pointRings.thread, inPoint));
  filament.assign(T.max(filament, line(T.abs(point), 0.0055, px)));

  if (detail === 'high') {
    // a tiny rosette lattice engraved in every kite
    const micro = hexCell(q.mul(13)).toVar();
    const dots = T.abs(T.length(micro.xy).sub(0.27)).div(13);
    const engraved = line(dots, 0.0019, px).mul(resolve(1 / 13, px, 5, 11)).mul(T.step(0.05, ground))
      .mul(T.float(1).sub(inRosette));
    filament.assign(T.max(filament, engraved.mul(0.55)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return fold.frame(settle(ringHue.add(rr.mul(0.22)), signal, resolve(1, px, 6, 18)));
}));
