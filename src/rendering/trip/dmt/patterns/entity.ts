/**
 * The entity: faces surfacing from the geometry.
 *
 * A mirrored mask is described only by a handful of curves (lids, brows, nose, lips, the outline of the head).
 * The whole plane is then cut into nested jewel contours of the distance to the nearest of them, so the features
 * are not drawn onto the pattern: the pattern itself bends into a face. Two eyes and a third one open, the pupils
 * dilate on the beat, the mouth opens with the bass, and a double crown of petals turns around the head. Faces
 * sit on a honeycomb, and beyond one crown the contours run straight into the next.
 *
 * p: one face is about 2 units across; faces repeat every 3.6 units.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, bands, dmtFn, hexCell, line, perDetail, resolve, rot, segment, settle, tri } from '../core';
import { almond, paintEye } from './eye';

const SPACING = 3.6;

export const dmtEntity = perDetail((detail) => dmtFn(`dmtEntity_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;
  const bass = c.y;

  const cell = hexCell(p.div(SPACING)).mul(SPACING).toVar();
  // the whole head swells toward the viewer on the beat
  const grow = pulse.mul(0.045).add(1);
  const lpx = px.div(grow).toVar();
  const f = cell.xy.div(grow).toVar();
  const x = T.abs(f.x).toVar();
  const y = f.y.toVar();
  const half = T.vec2(x, y).toVar();

  // ── the curves of the face ──
  const chin = T.max(y.negate(), 0).mul(0.34).add(1);
  const headShape = T.length(T.vec2(x.mul(chin).div(0.86), y.div(T.select(y.greaterThan(0), T.float(1.16), T.float(1.2)))));
  const head = headShape.sub(1).mul(0.92).toVar();

  const openWave = T.sin(morph.mul(0.8)).mul(0.28).add(0.76);
  const eyeLocal = rot(half.sub(T.vec2(0.37, 0.13)), T.float(-0.2)).toVar();
  const eyeSd = almond(eyeLocal, 0.285, openWave.mul(0.145).add(pulse.mul(0.018))).toVar();

  const thirdOpen = T.sin(morph.mul(0.53).add(2)).mul(0.45).add(0.6).clamp(0.08, 1);
  const thirdLocal = T.vec2(y.sub(0.64), x).toVar();
  const thirdSd = almond(thirdLocal, 0.235, thirdOpen.mul(0.1).add(pulse.mul(0.012))).toVar();

  const browArc = T.abs(T.length(half.sub(T.vec2(0.37, -0.28))).sub(0.615));
  const brow = T.max(browArc, T.abs(x.sub(0.4)).sub(0.29)).toVar();

  const nose = T.min(
    segment(half, T.vec2(0.045, 0.34), T.vec2(0.058, -0.13)),
    T.min(
      segment(half, T.vec2(0.058, -0.13), T.vec2(0.145, -0.235)),
      segment(half, T.vec2(0.145, -0.235), T.vec2(0, -0.285)),
    ),
  ).toVar();

  const gape = bass.mul(0.055).add(pulse.mul(0.035)).add(0.026);
  const mouthAt = T.vec2(x, y.add(0.555).sub(x.mul(x).mul(0.42))).toVar();
  const mouth = almond(mouthAt, 0.31, gape).toVar();
  const bow = T.cos(x.mul(21)).mul(0.016).mul(T.smoothstep(0.2, 0.0, x));
  const lips = almond(T.vec2(mouthAt.x, mouthAt.y.sub(bow)), 0.405, gape.add(0.098)).toVar();

  // ── contours of the whole drawing: this is what makes the face emerge ──
  const field = T.min(
    T.min(T.abs(head), T.max(eyeSd, 0)),
    T.min(T.min(T.max(thirdSd, 0), brow), T.min(nose, T.abs(lips))),
  ).toVar();
  const inHead = T.step(head, 0).toVar();
  const nest = bands(field, 0.05, 0.0068, 0.0056, lpx, flow.mul(-0.5));
  const tint = y.mul(0.2).add(inHead.mul(0.42));
  const hue = nest.index.mul(0.098).add(tint).sub(flow.mul(0.1)).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.42).add(0.4).add(inHead.mul(0.18))).toVar();
  const filament = nest.thread.mul(inHead.mul(0.3).add(0.28)).toVar();
  const ink = nest.seam.toVar();

  // ── the crown: two counter-turning rows of petals ──
  const bearing = T.atan(x, y.add(0.05)).toVar(); // 0 above, PI below, mirrored
  const petalRow = (count: Node, reach: number, depth: number, phase: Node, shift: number): void => {
    const wave = T.abs(T.cos(bearing.mul(count).add(phase)));
    const tip = T.pow(T.max(wave, 1e-4), 0.55).mul(depth).add(reach).add(pulse.mul(0.06));
    const petal = head.sub(tip).toVar();
    const mask = T.step(petal, 0).mul(T.step(0.045, head)).toVar();
    const inside = bands(petal, 0.047, 0.0066, 0.0058, lpx, flow.negate());
    hue.assign(T.mix(hue, inside.index.mul(0.134).add(shift).add(bearing.mul(0.09)), mask));
    body.assign(T.mix(body, inside.relief, mask));
    filament.assign(T.mix(filament, inside.thread.mul(0.6), mask));
    ink.assign(T.mix(ink, inside.seam, mask));
    ink.assign(T.max(ink, line(T.abs(petal), 0.018, lpx).mul(T.step(0.045, head))));
    filament.assign(T.max(filament, line(T.abs(petal.add(0.03)), 0.0085, lpx).mul(T.step(0.045, head))));
    const midrib = line(T.abs(T.fract(bearing.mul(count).add(phase).div(Math.PI)).sub(0.5)).mul(head.add(1)).mul(Math.PI).div(count), 0.0055, lpx);
    filament.assign(T.max(filament, midrib.mul(mask).mul(0.75)));
  };
  petalRow(order.add(7), 0.36, 0.25, spin.mul(2), 0.05);
  petalRow(order.add(3), 0.17, 0.17, spin.mul(-2).add(1.6), 0.55);

  // ── forehead and cheeks ──
  const jewelAt = half.sub(T.vec2(0, 0.64)).toVar();
  const halo = T.length(jewelAt);
  const crownRays = line(
    T.abs(T.fract(T.atan(jewelAt.x, jewelAt.y).mul(28 / TAU).sub(spin.mul(28 / TAU))).sub(0.5)).mul(halo).mul(TAU / 28),
    0.0045, lpx,
  ).mul(T.smoothstep(0.42, 0.28, halo)).mul(T.step(0.05, thirdSd)).mul(inHead);
  filament.assign(T.max(filament, crownRays));

  const cheek = half.sub(T.vec2(0.53, -0.27)).toVar();
  const cheekR = T.max(T.length(cheek), 1e-3).toVar();
  const spiralPhase = T.log(cheekR).mul(3.4).sub(T.atan(cheek.y, cheek.x).mul(3 / TAU)).sub(flow.mul(0.5));
  const spiralDistance = T.float(0.5).sub(tri(spiralPhase)).mul(cheekR).div(3.5);
  const spiralMask = T.smoothstep(0.24, 0.17, cheekR).mul(inHead).mul(resolve(0.04, lpx, 2, 5));
  filament.assign(T.max(filament, line(spiralDistance, 0.0085, lpx).mul(spiralMask)));
  ink.assign(T.max(ink, line(T.abs(spiralDistance.sub(0.019)), 0.008, lpx).mul(spiralMask)));
  // three whole units of phase per turn, so a third of it is a seamless hue
  hue.assign(T.select(spiralMask.greaterThan(0.4), spiralPhase.div(3), hue));

  // ── lips, teeth of jewels ──
  const inLips = T.step(lips, 0).mul(T.step(0, mouth)).toVar();
  const lipBands = bands(lips, 0.027, 0.004, 0.0035, lpx, flow);
  hue.assign(T.mix(hue, lipBands.index.mul(0.052).add(0.02), inLips));
  body.assign(T.mix(body, lipBands.relief.mul(0.45).add(0.55), inLips));
  filament.assign(T.mix(filament, lipBands.thread.mul(0.55), inLips));
  ink.assign(T.mix(ink, lipBands.seam, inLips));
  const inMouth = T.step(mouth, 0).toVar();
  const teeth = tri(x.mul(15).add(0.5)).mul(2);
  const toothMask = T.step(mouth, -0.006).mul(T.step(gape.mul(0.34), T.abs(mouthAt.y)));
  hue.assign(T.mix(hue, x.mul(1.4).add(flow.mul(-0.2)), inMouth));
  body.assign(T.mix(body, teeth.mul(toothMask).add(0.05), inMouth));
  filament.assign(T.mix(filament, line(T.float(0.5).sub(teeth.mul(0.5)).div(15), 0.004, lpx).mul(toothMask), inMouth));
  ink.assign(T.mix(ink, T.float(1).sub(toothMask), inMouth));
  for (const curve of [lips, mouth]) {
    ink.assign(T.max(ink, line(T.abs(curve), 0.012, lpx)));
    filament.assign(T.max(filament, line(T.abs(curve.sub(0.019)), pulse.mul(0.003).add(0.006), lpx)));
  }

  // ── nose, brows and the outline: black with gold on both sides ──
  const stroke = (distance: Node, weight: number): void => {
    ink.assign(T.max(ink, line(distance, weight, lpx)));
    filament.assign(T.max(filament, line(T.abs(distance.sub(weight + 0.011)), pulse.mul(0.003).add(0.0072), lpx)));
    ink.mulAssign(T.float(1).sub(line(T.abs(distance.sub(weight + 0.011)), 0.0072, lpx)));
  };
  stroke(brow, 0.016);
  stroke(nose, 0.011);
  stroke(T.abs(head), 0.019);

  // ── the eyes ──
  const gaze = T.vec2(T.sin(flow.mul(TAU * 0.05)).mul(0.03), T.cos(flow.mul(TAU * 0.075)).mul(0.012));
  // the left eye is a mirror image, so the gaze is mirrored back to look the same way
  const mirroredGaze = rot(T.vec2(gaze.x.mul(T.sign(f.x)), gaze.y), T.float(-0.2)).toVar();
  paintEye({ hue, body, filament, ink }, {
    p: eyeLocal, sd: eyeSd, gaze: mirroredGaze, iris: 0.112, hue: flow.mul(-0.1).add(0.08),
    flow, spin, pulse, px: lpx,
  });
  paintEye({ hue, body, filament, ink }, {
    p: thirdLocal, sd: thirdSd, gaze: T.vec2(0, 0), iris: 0.082, hue: flow.mul(-0.1).add(0.58),
    flow, spin: spin.negate(), pulse, px: lpx,
  });

  if (detail === 'high') {
    // beadwork along the brow and the outline of the head
    const beadBrow = T.length(T.vec2(tri(bearing.mul(96 / TAU).add(0.5)).mul(TAU / 96), head.add(0.085)));
    const beads = line(T.abs(beadBrow.sub(0.019)), 0.005, lpx).mul(resolve(0.04, lpx, 2.5, 6));
    filament.assign(T.max(filament, beads.mul(T.step(0.15, eyeSd))));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return settle(y.mul(0.2).sub(flow.mul(0.1)), signal, resolve(1.6, lpx, 14, 44));
}));
