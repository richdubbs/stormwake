/**
 * Jewelled recursion: a kaleidoscopic fractal mandala that zooms inward for ever.
 *
 * The plane is mapped to log-polar cells (so the macro structure is a wheel of shells and spokes whose cells all
 * look alike at every size), each cell is mirrored, and inside it an iterated fold (mirror, swap, turn, magnify)
 * grows lace within lace. Orbit traps give rings (jewels) and axes (lattice) at every depth. The fold order is
 * continuous, so the wheel morphs between 5-fold and 12-fold without a seam.
 *
 * p: plane centred on the vortex; radius 1 is about the middle shell.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, angleOf, dmtFn, foldAngle, line, perDetail, resolve, rot, settle, tri, vortex } from '../core';

export const dmtFractal = perDetail((detail) => dmtFn(`dmtFractal_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const zoom = a.y;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;

  const r = T.max(T.length(p), 1e-4).toVar();
  const theta = angleOf(p, spin.mul(0.5)).toVar();
  // cells per radian: one whole fold sector spans two cells, so cells are square (conformal)
  const k = order.div(Math.PI).toVar();
  const v = foldAngle(theta, order).mul(k).toVar(); // 0..1, mirrored
  const u = T.log(r).mul(k).sub(zoom.mul(0.5)).sub(pulse.mul(0.09)).toVar();
  const cpx = px.div(r).mul(k).toVar();

  // each cell: x runs through the shell (mirrored), y across the half sector
  const x = tri(u.mul(0.5)).mul(2).toVar(); // 0..1, mirrored every shell
  const y = v;
  const fpx = cpx.toVar();

  // ── iterated fold ──
  const steps = detail === 'high' ? 6 : 4;
  const z = T.vec2(x, y).toVar();
  const scale = T.float(1).toVar();
  const ringTrap = T.float(10).toVar();
  const axisTrap = T.float(10).toVar();
  const ringAt = T.float(0).toVar();
  const nearRing = T.float(10).toVar();
  const turn = T.sin(morph.mul(0.31)).mul(0.42).add(0.55);
  const shiftX = T.cos(morph.mul(0.23)).mul(0.1).add(0.56);
  const shiftY = T.sin(morph.mul(0.19)).mul(0.1).add(0.34);
  for (let i = 0; i < steps; i++) {
    z.assign(T.abs(z.sub(T.vec2(shiftX, shiftY))));
    const swapped = T.select(z.x.lessThan(z.y), z.yx, z).toVar();
    z.assign(rot(swapped, turn.add(i * 0.47)).mul(1.62));
    scale.mulAssign(1.62);
    // a jewel ring and a lattice axis at every depth, finer each time
    const radius = T.float(0.46).add(pulse.mul(0.05));
    const ring = T.abs(T.length(z).sub(radius)).div(scale).toVar();
    const weighted = ring.mul(1 + i * 0.22);
    const better = T.step(weighted, ringTrap);
    ringAt.assign(T.mix(ringAt, T.float(i), better));
    nearRing.assign(T.mix(nearRing, ring, better));
    ringTrap.assign(T.min(ringTrap, weighted));
    axisTrap.assign(T.min(axisTrap, T.abs(z.x.add(z.y.mul(0.15))).div(scale).mul(1 + i * 0.35)));
  }

  const lace = line(ringTrap, pulse.mul(0.0035).add(0.0075), fpx).toVar();
  const laceRim = line(ringTrap, 0.021, fpx);
  const wire = line(axisTrap, pulse.mul(0.0022).add(0.0045), fpx).toVar();
  const wireRim = line(axisTrap, 0.014, fpx);
  // soft bloom of light around every jewel ring: the body of the pattern
  const aura = T.exp(nearRing.mul(ringAt.mul(-9).sub(24))).toVar();
  const contour = tri(nearRing.mul(ringAt.add(2).mul(13)).sub(flow.mul(0.5))).mul(2).toVar();
  const contourSharp = resolve(T.float(0.04).div(ringAt.add(1)), fpx, 1.4, 3.5);

  // every shell, every depth of the fold and every band of the lace has its own jewel
  const hue = u.mul(0.23)
    .add(ringAt.mul(0.267))
    .add(aura.mul(0.34))
    .add(x.mul(0.21))
    .add(y.mul(0.13))
    .add(T.floor(nearRing.mul(ringAt.add(2).mul(13)).sub(flow.mul(0.5)).add(0.5)).mul(0.061).mul(contourSharp))
    .toVar();
  const body = T.clamp(
    aura.mul(0.78).add(T.mix(0.5, contour, contourSharp).mul(0.5)).add(0.2), 0, 1,
  ).toVar();
  const filament = T.max(lace, wire.mul(0.85)).toVar();
  const ink = T.max(laceRim.sub(lace), wireRim.sub(wire).mul(0.75)).toVar();
  hue.addAssign(wire.mul(0.41));

  // ── macro structure: rosettes where the cells meet, and a double rule between shells ──
  const corner = T.vec2(x.sub(1), y.sub(1)).toVar();
  const cornerR = T.length(corner).toVar();
  const cornerA = T.atan(corner.y, corner.x);
  const rosette = cornerR.sub(
    T.float(0.36).add(T.cos(cornerA.mul(12)).mul(0.035)).add(pulse.mul(0.05)),
  ).toVar();
  const inRosette = T.step(rosette, 0).toVar();
  const rings = tri(cornerR.mul(13).sub(flow.mul(0.5))).mul(2);
  const spokes = line(tri(cornerA.mul(12 / TAU).add(0.5)).mul(cornerR).mul(TAU / 12), 0.008, fpx);
  const rosetteBody = T.mix(0.55, rings, resolve(0.075, fpx, 1.6, 3.5)).mul(0.75).add(0.2);
  const rosetteHue = u.mul(0.1).add(0.52).add(T.floor(cornerR.mul(13).sub(flow.mul(0.5)).add(0.5)).mul(0.13));
  hue.assign(T.mix(hue, rosetteHue, inRosette));
  body.assign(T.mix(body, rosetteBody, inRosette));
  filament.assign(T.mix(filament, T.max(spokes.mul(T.step(0.1, cornerR)), lace), inRosette));
  ink.assign(T.mix(ink, ink.mul(0.35), inRosette));
  ink.assign(T.max(ink, line(T.abs(rosette), 0.026, fpx)));
  filament.assign(T.max(filament, line(T.abs(rosette.add(0.042)), pulse.mul(0.008).add(0.012), fpx)));
  // pearl in the middle of the rosette
  const pearl = fill(cornerR.sub(pulse.mul(0.03).add(0.085)), fpx);
  body.assign(T.mix(body, T.float(1).sub(cornerR.mul(5)), pearl));
  filament.assign(T.max(filament, line(T.abs(cornerR.sub(pulse.mul(0.03).add(0.1))), 0.012, fpx)));

  // petals along the shell boundary, pointing into each shell
  const petal = x.sub(T.abs(T.cos(y.mul(Math.PI * 1.5))).mul(0.16).add(0.05));
  ink.assign(T.max(ink, line(T.abs(petal), 0.024, fpx)));
  filament.assign(T.max(filament, line(T.abs(petal.sub(0.04)), pulse.mul(0.006).add(0.009), fpx)));

  const signal = T.vec4(hue, body, filament, ink);
  const visible = resolve(1, cpx, 7, 22).toVar();
  const out = settle(u.mul(0.1).add(0.3), signal, visible).toVar();
  const core = T.float(1).sub(visible).mul(T.smoothstep(0.55, 0.3, r));
  out.assign(T.select(core.greaterThan(0.5), vortex(r, theta, px, flow, flow.mul(-0.1).add(0.1), 12), out));
  out.z.assign(T.max(out.z, T.exp(r.mul(-26)).mul(pulse.mul(0.5).add(0.7))));
  return out;
}));

function fill(sd: Node, px: Node): Node {
  return T.clamp(T.float(0.5).sub(sd.div(T.max(px, 1e-5))), 0, 1);
}
