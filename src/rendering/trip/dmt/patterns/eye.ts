/**
 * The living eye shared by the 'eyes' field and the 'entity' faces: an almond between two lids, a sclera of
 * nested jewel rings, an iris of radial fibres, a black pupil that dilates on the beat and holds a smaller eye,
 * and a double filament along the lids. Lids open and close slowly and smoothly; nothing ever blinks.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, bands, line, resolve, tri } from '../core';

/** Signed distance (about) to an almond of half width `w` and half height `h`; negative inside. */
export function almond(p: Node, w: Node | number, h: Node | number): Node {
  const width = T.float(w);
  const height = T.max(T.float(h), 0.002);
  const x = T.abs(p.x);
  const t = T.clamp(x.div(width), 0, 1);
  const lid = height.mul(T.float(1).sub(t.mul(t)));
  const slope = height.mul(t).mul(2).div(width);
  const stretch = T.sqrt(slope.mul(slope).add(1)).toVar();
  const inside = T.max(p.y.sub(lid), p.y.negate().sub(lid.mul(0.86)));
  const beyond = T.length(T.vec2(T.max(x.sub(width), 0).mul(stretch), p.y));
  return T.select(x.greaterThan(width), beyond, inside).div(stretch);
}

export interface EyeInk {
  hue: Node;
  body: Node;
  filament: Node;
  ink: Node;
}

export interface EyeParams {
  p: Node; // eye-local coordinates, same units as sd
  sd: Node; // almond distance
  gaze: Node; // vec2 iris centre
  iris: Node | number; // iris radius
  hue: Node;
  flow: Node;
  spin: Node;
  pulse: Node;
  px: Node;
}

/** Paints the inside of an eye over an existing signal and draws its lids. All four values are toVar nodes. */
export function paintEye(target: EyeInk, eye: EyeParams): void {
  const { p, sd, gaze, flow, spin, pulse, px } = eye;
  const inside = T.step(sd, 0).toVar();
  const rel = p.sub(gaze).toVar();
  const ri = T.length(rel).toVar();
  const angle = T.atan(rel.y, rel.x).toVar();
  const irisR = T.float(eye.iris).mul(pulse.mul(0.07).add(1)).toVar();
  const unit = irisR.div(0.17).toVar(); // every feature scales with the iris

  // sclera: rings of light spreading from the iris, with fine veins
  const white = bands(ri.sub(irisR), unit.mul(0.03), unit.mul(0.0042), unit.mul(0.0035), px, flow.negate());
  const veins = line(
    T.abs(T.fract(angle.div(TAU).mul(36).add(T.sin(ri.mul(40).div(unit)).mul(0.35))).sub(0.5)).mul(ri).mul(TAU / 36),
    unit.mul(0.002), px,
  );
  target.hue.assign(T.mix(target.hue, eye.hue.add(0.12).add(white.index.mul(0.083)), inside));
  target.body.assign(T.mix(target.body, white.relief.mul(0.42).add(0.52), inside));
  target.filament.assign(T.mix(target.filament, T.max(white.thread.mul(0.45), veins.mul(0.6)), inside));
  target.ink.assign(T.mix(target.ink, white.seam.mul(0.8), inside));

  // iris
  const inIris = T.step(ri, irisR).mul(inside).toVar();
  const radial = tri(angle.add(spin.mul(0.5)).mul(42 / TAU).add(T.sin(ri.mul(58).div(unit).sub(flow.mul(TAU * 0.5))).mul(0.3)))
    .mul(2);
  const radialSharp = resolve(irisR.mul(0.15), px, 1.8, 4);
  const rings = bands(ri, unit.mul(0.029), unit.mul(0.0038), unit.mul(0.0033), px, flow);
  target.hue.assign(T.mix(target.hue, eye.hue.add(0.52).add(ri.div(irisR).mul(0.34)).add(rings.index.mul(0.05)), inIris));
  target.body.assign(T.mix(target.body, T.mix(0.68, radial, radialSharp).mul(0.62).add(rings.relief.mul(0.38)), inIris));
  target.filament.assign(T.mix(
    target.filament, T.max(rings.thread.mul(0.5), line(T.abs(ri.sub(irisR.mul(0.62))), unit.mul(0.0055), px)), inIris,
  ));
  target.ink.assign(T.mix(target.ink, rings.seam.mul(0.75), inIris));
  const limbal = T.abs(ri.sub(irisR));
  target.ink.assign(T.max(target.ink, line(limbal, unit.mul(0.014), px).mul(inside)));
  target.filament.assign(T.max(target.filament, line(T.abs(ri.sub(irisR.add(unit.mul(0.021)))), unit.mul(0.0055), px)
    .mul(inside)));

  // pupil, which breathes with the beat and holds a smaller eye
  const pupilR = unit.mul(pulse.mul(0.024).add(0.058)).toVar();
  const inPupil = T.step(ri, pupilR).mul(inside).toVar();
  target.body.assign(T.mix(target.body, T.float(0.02), inPupil));
  target.filament.assign(T.mix(target.filament, T.float(0), inPupil));
  target.ink.assign(T.mix(target.ink, T.float(0.35), inPupil));
  target.filament.assign(T.max(target.filament, line(T.abs(ri.sub(pupilR)), unit.mul(0.006), px).mul(inside)));
  const small = almond(rel, pupilR.mul(0.74), pupilR.mul(0.36)).toVar();
  const smallIris = T.length(rel).sub(pupilR.mul(0.22));
  const smallLine = T.max(
    line(T.abs(small), unit.mul(0.0035), px),
    line(T.abs(smallIris), unit.mul(0.003), px).mul(T.step(small, 0)),
  ).mul(inPupil);
  target.filament.assign(T.max(target.filament, smallLine));
  target.ink.mulAssign(T.float(1).sub(smallLine));
  target.hue.assign(T.mix(target.hue, eye.hue.add(0.18), T.step(0.2, smallLine)));

  // catchlights
  const glintA = T.length(rel.sub(T.vec2(-0.045, 0.05).mul(unit)));
  const glintB = T.length(rel.sub(T.vec2(0.035, -0.032).mul(unit)));
  const sparks = T.max(line(glintA, unit.mul(0.017), px), line(glintB, unit.mul(0.007), px)).mul(inside);
  target.filament.assign(T.max(target.filament, sparks));
  target.body.assign(T.mix(target.body, T.float(1), sparks));
  target.ink.mulAssign(T.float(1).sub(sparks));

  // lids: black edge between two threads of gold
  target.ink.assign(T.max(target.ink, line(T.abs(sd), unit.mul(0.015), px)));
  target.filament.assign(T.max(
    target.filament,
    T.max(
      line(T.abs(sd.sub(unit.mul(0.024))), unit.mul(pulse.mul(0.003).add(0.0065)), px),
      line(T.abs(sd.add(unit.mul(0.021))), unit.mul(0.0042), px),
    ),
  ));
}
