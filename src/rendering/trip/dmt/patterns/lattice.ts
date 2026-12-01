/**
 * Lattices that turn into other tilings.
 *
 * One honeycomb of cells, each folded into a thirty degree wedge. Five line figures live on that wedge: nested
 * hexagons, the flower of life, a star-and-triangle weave, a faceted cube lattice and twelve-petal rosettes.
 * All share the mirrors of the honeycomb, so each is seamless, and the journey blends their distance fields, so
 * one tiling really bends, splits and rejoins into the next. The distance field is cut into nested jewel bands;
 * every crossing grows a node and every cell a spinning mandala heart. A transformation wave runs outward, so
 * neighbouring cells are at different stages of the change.
 *
 * Medallions open across it, folding the lattice into mandalas of itself.
 *
 * p: one unit is one cell.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, bands, dmtFn, hexCell, hexEdge, line, perDetail, pick, resolve, settle, tri } from '../core';
import { medallion } from './medallion';

const S60 = Math.sin(Math.PI / 3);
const S30 = 0.5;
const C30 = Math.cos(Math.PI / 6);

/** Distance to the circle of radius r about (cx, cy). */
function ringAt(q: Node, cx: number, cy: number, r: number | Node): Node {
  return T.abs(T.length(q.sub(T.vec2(cx, cy))).sub(r));
}

function figure(q: Node, local: Node, theta: Node, pulse: Node, which: Node): Node {
  // 0: nested hexagons
  const hexagons = hexEdge(local).mul(1.15);
  // 1: flower of life, circles of one lattice step about the neighbours, and a half-step ring at home
  const flower = T.min(
    T.min(ringAt(q, 1, 0, 0.8660254), ringAt(q, 0.5, S60, 0.5)),
    T.min(T.min(ringAt(q, 0, 0, pulse.mul(0.03).add(0.29)), ringAt(q, 1, 0, 0.5)), ringAt(q, 0, 0, 0.577)),
  );
  // 2: star and triangle weave
  const weave = T.min(
    T.abs(q.x.add(q.y.mul(1.7320508)).sub(0.5)).mul(S30),
    T.min(T.abs(q.x.sub(0.25)), T.abs(q.y.mul(C30).add(q.x.mul(S30)).sub(0.2887))),
  );
  // 3: faceted cubes: spokes to the corners, the half-way hexagon and the edges
  const cubes = T.min(
    T.abs(q.y.mul(C30).sub(q.x.mul(S30))),
    T.min(T.abs(q.x.sub(0.29).add(q.y.mul(0.25))), hexEdge(local)),
  );
  // 4: twelve-petal rosettes with satellites on the corners
  const petals = T.abs(T.cos(theta.mul(6)));
  const rosettes = T.min(
    T.abs(T.length(q).sub(petals.mul(0.13).add(0.27))),
    T.min(ringAt(q, 0.5, 0.288675, 0.17), ringAt(q, 0.5, 0.288675, 0.085)),
  );
  const list: Node[] = [hexagons, flower, weave, cubes, rosettes];
  let out: Node = list[4];
  for (let i = 3; i >= 0; i--) out = T.select(which.lessThan(i + 0.5), list[i], out);
  return out;
}

export const dmtLattice = perDetail((detail) => dmtFn(`dmtLattice_${detail}`, (plane, pixel, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;

  // medallions: places where the lattice folds into mandalas of itself
  const fold = medallion(plane, pixel, a, b, c, 4.4, 1.7);
  const p = fold.p;
  const px = fold.px.toVar();

  const cell = hexCell(p).toVar();
  const local = cell.xy.toVar();
  const centre = cell.zw.toVar();
  const rr = T.length(local).toVar();
  const raw = T.atan(local.y, local.x);
  // fold into the 0..30 degree wedge (six mirrored sectors)
  const sector = T.float(Math.PI / 3);
  const theta = T.abs(T.mod(raw.add(Math.PI / 6), sector).sub(Math.PI / 6)).toVar();
  const q = T.vec2(T.cos(theta), T.sin(theta)).mul(rr).toVar();

  // ── the journey, running outward across the cells as a wave of transformation ──
  const ripple = T.length(centre).mul(0.17);
  const journey = morph.mul(0.5).sub(ripple).add(100).toVar();
  const index = T.floor(journey).toVar();
  const blend = T.smoothstep(0.35, 0.92, T.fract(journey)).toVar();
  const first = T.mod(index, 5).toVar();
  const second = T.mod(index.add(1), 5);
  const d = T.mix(figure(q, local, theta, pulse, first), figure(q, local, theta, pulse, second), blend).toVar();
  // the cell wedge blend is per cell, so fade it to the shared edge figure at the cell border
  const rim = T.smoothstep(0, 0.07, hexEdge(local)).toVar();
  d.assign(T.mix(hexEdge(local).mul(0.9), d, rim));

  // ── straps ──
  const strapHalf = pulse.mul(0.009).add(0.016);
  const nest = bands(d, 0.058, 0.0068, 0.0048, px, flow.mul(-0.5));
  const core = line(d, strapHalf.mul(0.42), px);
  const rails = line(T.abs(d.sub(strapHalf)), 0.0045, px);
  const gutter = line(T.abs(d.sub(strapHalf.add(0.013))), 0.0075, px);

  const row = T.floor(centre.y.mul(1.1547005).add(0.5));
  const column = T.floor(centre.x.sub(row.mul(0.5)).add(0.5));
  const tint = T.mod(column.sub(row), 3);
  const ringHue = T.floor(T.length(centre).add(0.5)).mul(0.11).add(tint.mul(0.27));
  const hue = nest.index.mul(0.12).add(ringHue).add(rr.mul(0.28)).sub(flow.mul(0.15))
    .add(T.mix(pick(first, [0, 0.18, 0.37, 0.55, 0.74]), pick(second, [0, 0.18, 0.37, 0.55, 0.74]), blend)).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.5).add(0.5)).toVar();
  const filament = T.max(core, T.max(rails, nest.thread.mul(0.55))).toVar();
  const ink = T.max(gutter, nest.seam.mul(0.9)).toVar();
  ink.assign(T.mix(ink, T.float(0), core));

  // strap interior: bright dashes streaming along it
  const dashes = tri(theta.mul(24 / Math.PI).add(rr.mul(14)).sub(flow)).mul(2);
  const strapInside = T.step(d, strapHalf);
  body.assign(T.mix(body, dashes.mul(0.6).add(0.4), strapInside));

  // ── mandala heart in every cell ──
  const heartR = T.float(0.155).add(pulse.mul(0.032));
  // whole petals around the circle; the order morphs because the angle is mirrored
  const petalAngle = T.abs(T.atan(local.y, local.x));
  const wobble = T.cos(petalAngle.mul(order).add(T.sin(spin).mul(2.5))).mul(0.026);
  const heart = rr.sub(heartR.add(wobble)).toVar();
  const inHeart = T.step(heart, 0).toVar();
  const heartRings = bands(heart, 0.026, 0.0034, 0.003, px, flow);
  const rays = line(T.abs(T.fract(petalAngle.mul(order).div(TAU).mul(2)).sub(0.5)).mul(rr).mul(Math.PI).div(order), 0.0024, px)
    .mul(T.step(0.055, rr));
  hue.assign(T.mix(hue, heartRings.index.mul(0.17).add(ringHue).add(0.48), inHeart));
  body.assign(T.mix(body, heartRings.relief, inHeart));
  filament.assign(T.mix(filament, T.max(heartRings.thread.mul(0.7), rays), inHeart));
  ink.assign(T.mix(ink, heartRings.seam, inHeart));
  ink.assign(T.max(ink, line(T.abs(heart), 0.012, px)));
  filament.assign(T.max(filament, line(T.abs(heart.sub(0.021)), pulse.mul(0.004).add(0.0055), px)));
  // pupil
  const pupil = rr.sub(pulse.mul(0.014).add(0.032));
  body.assign(T.mix(body, T.float(0.02), T.step(pupil, 0)));
  filament.assign(T.max(filament, line(T.abs(pupil.sub(0.006)), 0.006, px)));
  filament.assign(T.max(filament, line(T.length(local.sub(T.vec2(-0.011, 0.012))), 0.0075, px)));

  // ── nodes on the cell corners ──
  const node = T.length(q.sub(T.vec2(0.5, 0.288675))).toVar();
  const nodeR = pulse.mul(0.018).add(0.062);
  const inNode = T.step(node, nodeR).toVar();
  const nodeRings = bands(node, 0.02, 0.0028, 0.0026, px, flow.negate());
  hue.assign(T.mix(hue, nodeRings.index.mul(0.2).add(ringHue).add(0.2), inNode));
  body.assign(T.mix(body, nodeRings.relief, inNode));
  ink.assign(T.mix(ink, nodeRings.seam, inNode));
  filament.assign(T.mix(filament, nodeRings.thread, inNode));
  filament.assign(T.max(filament, line(T.abs(node.sub(nodeR)), 0.006, px)));
  ink.assign(T.max(ink, line(T.abs(node.sub(nodeR.add(0.014))), 0.007, px)));

  if (detail === 'high') {
    // hair-fine star web over the dark bands
    const web = T.min(
      T.abs(T.fract(q.x.mul(9).add(q.y.mul(5.196))).sub(0.5)),
      T.abs(T.fract(q.y.mul(10.392)).sub(0.5)),
    ).div(10.4);
    const webLine = line(web, 0.0021, px).mul(resolve(0.05, px, 3, 7)).mul(T.float(1).sub(inHeart))
      .mul(T.smoothstep(0.03, 0.06, d));
    filament.assign(T.max(filament, webLine.mul(0.5)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return fold.frame(settle(ringHue.add(rr.mul(0.28)), signal, resolve(1, px, 6, 18)));
}));
