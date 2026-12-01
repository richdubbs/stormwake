/**
 * The Kluver form constants: an endless tunnel that becomes a spiral, a cobweb and a honeycomb funnel.
 *
 * The plane is read in log-polar cells (u rushes into the centre for ever, v goes round), and four lattices live
 * on those cells. Each is periodic around the circle, so the journey can blend one into the next with no seam.
 * The blend also bends the radial law from logarithm toward 1/r, which turns the flat spiral into a deep funnel.
 * Cells are cut into nested jewel frames and every tunnel cell holds a watching eye.
 *
 * p: centred on the vanishing point; radius 1 is about half the screen height.
 */
import { T, type Node } from '../../../vfx/tsl';
import {
  TAU, bands, dmtFn, hexCell, hexEdge, line, perDetail, pick, resolve, settle, toWhole, tri, vortex,
} from '../core';

/** Cells round the circle (even, for the honeycomb) and the matching cells per unit of log radius. */
const SPOKES = 20;
const PER_LOG = SPOKES / TAU;
const ARMS = 5;

export const dmtTunnel = perDetail((detail) => dmtFn(`dmtTunnel_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const zoom = a.y;
  const spin = a.z;
  const morph = b.x;
  const pulse = c.x;

  const r = T.max(T.length(p), 1e-4).toVar();
  const theta = T.atan(p.y, p.x).toVar();
  // how deep the funnel is: 0 flat log-polar spiral, 1 perspective tube
  const deep = T.sin(morph.mul(0.37)).mul(0.5).add(0.5).toVar();
  const flat = T.log(r).mul(PER_LOG);
  const tube = T.float(-1.5).div(r.add(0.16)).add(1.3).mul(PER_LOG * 0.9);
  const depth = T.mix(flat, tube, deep).toVar();
  const slopeFlat = T.float(PER_LOG).div(r);
  const slopeTube = T.float(1.5 * 0.9 * PER_LOG).div(r.add(0.16).mul(r.add(0.16)));
  const along = depth.sub(zoom.mul(0.8)).sub(pulse.mul(0.16)).toVar();
  // twisting walls: the twist is a function of depth, so it stays seamless round the circle
  const twist = T.sin(depth.mul(0.33).add(morph.mul(0.8))).mul(0.55);
  const around = theta.add(spin.mul(0.5)).mul(PER_LOG).add(twist).toVar();
  const cpx = px.mul(T.max(T.mix(slopeFlat, slopeTube, deep), T.float(PER_LOG).div(r))).toVar();

  const form = (which: Node): Node => {
    // 0 tunnel: rings and spokes with an inscribed diamond
    const du = toWhole(along);
    const dv = toWhole(around);
    const frame = T.min(du, dv);
    const diamond = T.abs(tri(along).add(tri(around)).sub(0.5)).mul(0.7071);
    const rings = T.min(frame, diamond);
    // 1 spiral: two counter-winding families of arms
    const armA = toWhole(along.add(around.mul(ARMS / SPOKES)).mul(1));
    const armB = toWhole(around.add(along.mul(0.5)));
    const spiral = T.min(armA.mul(0.93), armB.mul(0.9));
    // 2 cobweb: radial threads and sagging silk between them
    const sag = tri(around);
    const web = T.min(dv, toWhole(along.add(sag.mul(sag).mul(2.2))));
    const silk = T.min(web, toWhole(along.mul(2).add(sag.mul(sag).mul(2.8))).mul(0.5).add(0.04));
    // 3 honeycomb funnel
    const comb = hexEdge(hexCell(T.vec2(around, along)).xy);
    return T.select(which.lessThan(0.5), rings,
      T.select(which.lessThan(1.5), spiral, T.select(which.lessThan(2.5), silk, comb)));
  };

  const journey = morph.mul(0.42);
  const index = T.mod(T.floor(journey), 4).toVar();
  const blend = T.smoothstep(0.5, 1, T.fract(journey)).toVar();
  const d = T.mix(form(index), form(T.mod(index.add(1), 4)), blend).toVar();

  const nest = bands(d, 0.082, 0.011, 0.0085, cpx, flow.mul(-0.5));
  const strap = pulse.mul(0.018).add(0.03);
  // rows of light run down the tube
  const rows = T.cos(along.mul(TAU * 0.25)).mul(0.5).add(0.5);

  // neighbouring facets of the wall are cut from jewels far apart on the wheel
  const facet = T.mod(T.floor(along.add(0.5)).add(T.floor(around.add(0.5))), 2);
  const hue = along.mul(0.088).add(nest.index.mul(0.12)).add(tri(around.mul(0.1)).mul(0.5)).add(facet.mul(0.41))
    .add(pick(index, [0, 0.2, 0.4, 0.6]).mul(T.float(1).sub(blend))
      .add(pick(T.mod(index.add(1), 4), [0, 0.2, 0.4, 0.6]).mul(blend))).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.34).add(0.7)).mul(rows.mul(0.26).add(0.78)).toVar();
  const filament = T.max(line(d, strap.mul(0.45), cpx), line(T.abs(d.sub(strap)), 0.0085, cpx)).toVar();
  const ink = T.max(line(T.abs(d.sub(strap.add(0.028))), 0.015, cpx), nest.seam.mul(0.85)).toVar();
  filament.assign(T.max(filament, nest.thread.mul(rows.mul(0.5).add(0.15))));

  // ── an eye in the middle of every cell ──
  const eyeAt = T.vec2(tri(around.add(0.5)), tri(along.add(0.5))).toVar();
  const eyeR = T.length(eyeAt).toVar();
  const lid = eyeAt.y.add(eyeAt.x.mul(eyeAt.x).mul(2.6)).sub(pulse.mul(0.03).add(0.15)).toVar();
  const almond = T.max(lid, eyeR.sub(0.27)).toVar();
  const inEye = T.step(almond, 0).toVar();
  const irisR = pulse.mul(0.015).add(0.12);
  const inIris = T.step(eyeR, irisR);
  const irisRings = bands(eyeR, 0.03, 0.0045, 0.004, cpx, flow);
  hue.assign(T.mix(hue, T.mix(along.mul(0.088).add(0.12), irisRings.index.mul(0.19).add(0.5), inIris), inEye));
  body.assign(T.mix(body, T.mix(eyeR.mul(2.2).add(0.35), irisRings.relief, inIris), inEye));
  filament.assign(T.mix(filament, line(T.abs(eyeR.sub(irisR)), 0.01, cpx), inEye));
  ink.assign(T.mix(ink, T.max(T.step(eyeR, pulse.mul(0.012).add(0.044)), irisRings.seam.mul(inIris)), inEye));
  filament.assign(T.max(filament, line(T.abs(almond), 0.012, cpx)));
  ink.assign(T.max(ink, line(T.abs(almond.sub(0.027)), 0.014, cpx)));
  filament.assign(T.max(filament, line(T.length(eyeAt.sub(T.vec2(0.035, 0.03))), 0.016, cpx).mul(inEye)));

  if (detail === 'high') {
    // hair-fine lattice woven into the walls
    const fine = T.min(toWhole(along.mul(3).add(around.mul(3))), toWhole(along.mul(3).sub(around.mul(3)))).div(4.24);
    const lace = line(fine, 0.007, cpx).mul(resolve(0.18, cpx, 3, 7)).mul(T.float(1).sub(inEye))
      .mul(T.smoothstep(0.07, 0.11, d));
    filament.assign(T.max(filament, lace.mul(0.55)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  const visible = resolve(1, cpx, 6, 18).toVar();
  const out = settle(along.mul(0.088).add(0.25), signal, visible).toVar();
  const core = T.float(1).sub(visible).mul(T.smoothstep(0.55, 0.3, r));
  out.assign(T.select(core.greaterThan(0.5), vortex(r, theta, px, flow, flow.mul(-0.1).add(0.55), SPOKES), out));
  // the far end of the tunnel is a white-hot point of light
  const exit = T.exp(r.mul(-17)).mul(pulse.mul(0.5).add(0.75));
  out.y.assign(T.mix(out.y, 1, T.clamp(exit.mul(1.5), 0, 1)));
  out.z.assign(T.max(out.z, exit));
  out.w.mulAssign(T.float(1).sub(T.clamp(exit.mul(2), 0, 1)));
  return out;
}));
