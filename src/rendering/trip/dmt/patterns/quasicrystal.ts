/**
 * Quasicrystals with 5, 7, 9 and 12-fold symmetry: jewel star lattices that never repeat.
 *
 * Families of straight lines, one family to each direction of the symmetry (a de Bruijn multigrid, mirrored so every
 * order keeps its full symmetry), cut the plane into thousands of facets: stars, kites and rhombs nested round
 * centres of perfect symmetry. Every facet is a cut jewel: coloured by how many lines lie behind it, edged in black
 * leading with a neon core, with an inner frame and the contours of the matching wave interference running through
 * it. Where the waves pile up, round rosettes open. The lines stream outward for ever, so the crystal is always
 * rearranging, and a burning front rewrites it from one symmetry into the next. A second lattice, golden-squared
 * finer, is threaded through the first: crystals inside crystals.
 *
 * dmtCrystalField (plain wave interference with an exact gradient) is also used by the water.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, dmtFn, line, perDetail, pick, resolve, rot, settle, tri } from '../core';

export const DMT_CRYSTAL_ORDERS: readonly number[] = [5, 7, 12, 9];
const MAX_WAVES = 12;

/** vec3(F, dF/dx, dF/dy) of `order` waves of wavelength 1. F is scaled to a standard deviation of about 1. */
export const dmtCrystalField: (p: Node, order: Node, phase: Node, turn: Node) => Node = (() => {
  const fn = T.Fn(([p, order, phase, turn]: Node[]) => {
    const step = T.float(TAU).div(order);
    const stepCos = T.cos(step).toVar();
    const stepSin = T.sin(step).toVar();
    const dir = T.vec2(T.cos(turn), T.sin(turn)).toVar();
    const sum = T.vec3(0).toVar();
    T.Loop(MAX_WAVES, ({ i }: { i: Node }) => {
      T.If(T.float(i).greaterThanEqual(order.sub(0.5)), () => {
        T.Break();
      });
      const arg = T.dot(p, dir).mul(TAU).add(phase);
      const slope = T.sin(arg).mul(-TAU);
      sum.addAssign(T.vec3(T.cos(arg), dir.x.mul(slope), dir.y.mul(slope)));
      dir.assign(T.vec2(
        dir.x.mul(stepCos).sub(dir.y.mul(stepSin)),
        dir.x.mul(stepSin).add(dir.y.mul(stepCos)),
      ));
    });
    return sum.div(T.sqrt(order.mul(0.5)));
  }).setLayout({
    name: 'dmtCrystalField', type: 'vec3',
    inputs: [
      { name: 'p', type: 'vec2' }, { name: 'order', type: 'float' }, { name: 'phase', type: 'float' },
      { name: 'turn', type: 'float' },
    ],
  });
  return (p, order, phase, turn) => fn(p, order, phase, turn);
})();

/** The journey through symmetry orders: vec3 of the blended field. Call inside an Fn. */
export function dmtCrystalJourney(p: Node, morph: Node, phase: Node, turn: Node): Node {
  const journey = morph.mul(0.3);
  const index = T.mod(T.floor(journey), 4).toVar();
  const next = T.mod(index.add(1), 4);
  const blend = T.smoothstep(0.55, 1, T.fract(journey)).toVar();
  const field = dmtCrystalField(p, pick(index, DMT_CRYSTAL_ORDERS), phase, turn).toVar();
  T.If(blend.greaterThan(0.001), () => {
    field.assign(T.mix(field, dmtCrystalField(p, pick(next, DMT_CRYSTAL_ORDERS), phase, turn), blend));
  });
  return field;
}

/**
 * vec4(distance to the nearest line, to the second nearest, lines crossed from the centre, wave interference).
 * Lines of family k lie where |dot(p, e_k)| = whole + slide, one apart. An even order needs only half the families.
 */
const multigrid: (p: Node, order: Node, slide: Node, turn: Node) => Node = (() => {
  const fn = T.Fn(([p, order, slide, turn]: Node[]) => {
    const step = T.float(TAU).div(order);
    const stepCos = T.cos(step).toVar();
    const stepSin = T.sin(step).toVar();
    const even = T.step(T.mod(order, 2), 0.5);
    const count = order.mul(T.float(1).sub(even.mul(0.5))).toVar();
    const dir = T.vec2(T.cos(turn), T.sin(turn)).toVar();
    const first = T.float(1).toVar();
    const second = T.float(1).toVar();
    const crossed = T.float(0).toVar();
    const waves = T.float(0).toVar();
    T.Loop(MAX_WAVES, ({ i }: { i: Node }) => {
      T.If(T.float(i).greaterThanEqual(count.sub(0.5)), () => {
        T.Break();
      });
      const along = T.abs(T.dot(p, dir)).toVar();
      const s = along.sub(slide);
      const whole = T.floor(s).toVar();
      const g = s.sub(whole).toVar();
      const d = T.min(g, T.float(1).sub(g)).toVar();
      second.assign(T.min(second, T.max(first, d)));
      first.assign(T.min(first, d));
      crossed.addAssign(whole);
      waves.addAssign(T.cos(along.sub(slide).mul(TAU)));
      dir.assign(T.vec2(
        dir.x.mul(stepCos).sub(dir.y.mul(stepSin)),
        dir.x.mul(stepSin).add(dir.y.mul(stepCos)),
      ));
    });
    return T.vec4(first, second, crossed, waves.div(T.sqrt(count.mul(0.5))));
  }).setLayout({
    name: 'dmtMultigrid', type: 'vec4',
    inputs: [
      { name: 'p', type: 'vec2' }, { name: 'order', type: 'float' }, { name: 'slide', type: 'float' },
      { name: 'turn', type: 'float' },
    ],
  });
  return (p, order, slide, turn) => fn(p, order, slide, turn);
})();

export const dmtQuasicrystal = perDetail((detail) => dmtFn(`dmtQuasicrystal_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const morph = b.x;
  const pulse = c.x;

  const radius = T.length(p).toVar();
  const scale = T.float(1.08);
  const q = p.mul(scale).toVar();

  // ── which symmetry: a burning front sweeps through the plane and rewrites the crystal behind it ──
  const journey = morph.mul(0.3);
  const index = T.mod(T.floor(journey), 4).toVar();
  const blend = T.smoothstep(0.5, 1, T.fract(journey)).toVar();
  const lobes = T.sin(q.x.mul(0.83).add(T.sin(q.y.mul(0.61)).mul(1.7)))
    .mul(T.sin(q.y.mul(0.77).sub(T.sin(q.x.mul(0.53)).mul(1.4)))).mul(0.5).add(0.5);
  const front = blend.mul(1.16).sub(0.08).sub(lobes).toVar();
  const order = T.select(
    front.greaterThan(0), pick(T.mod(index.add(1), 4), DMT_CRYSTAL_ORDERS), pick(index, DMT_CRYSTAL_ORDERS),
  ).toVar();

  // The lines stream outward, and every beat shoves them on: the whole crystal swells. `slide` is never wrapped
  // here, so a facet keeps its colour as it travels (flow itself wraps by a whole number of lines).
  const slide = flow.mul(0.25).add(pulse.mul(0.17)).toVar();
  const grid = multigrid(q, order, slide, spin.mul(0.25).add(Math.PI / 2)).toVar();
  const edge = grid.x.toVar();
  const edgeNext = grid.y.toVar();
  const level = grid.z.toVar();
  const waves = grid.w.toVar();
  const gpx = px.mul(scale).toVar();

  // ── cut jewels ──
  const bevel = T.smoothstep(0.015, 0.16, edge);
  const contourAt = waves.mul(2.3).sub(flow.mul(0.4)).sub(pulse.mul(0.3)).toVar();
  const contour = tri(contourAt).mul(2);
  const contourSharp = resolve(0.14, gpx, 2.2, 5);
  const hue = level.mul(0.0917).add(T.floor(contourAt.add(0.5)).mul(0.045)).add(radius.mul(0.04))
    .sub(flow.mul(0.1)).toVar();
  const body = bevel.mul(T.mix(0.78, contour.mul(0.5).add(0.55), contourSharp))
    .mul(T.mod(level, 2).mul(0.26).add(0.76)).add(0.1).toVar();
  // black leading with a neon core, and a hair frame inside every facet
  const lead = line(edge, pulse.mul(0.012).add(0.05), gpx);
  const core = line(edge, pulse.mul(0.008).add(0.013), gpx);
  const frame = line(T.abs(edge.sub(0.105)), 0.0085, gpx).mul(resolve(0.1, gpx, 3, 7));
  const filament = T.max(core, frame.mul(0.85)).toVar();
  const ink = T.max(lead.sub(core), line(T.abs(edge.sub(0.128)), 0.012, gpx).mul(0.85)).toVar();
  hue.assign(T.mix(hue, hue.add(0.37), T.max(frame, core)));

  // studs where lines cross
  const stud = T.length(T.vec2(edge, edgeNext)).toVar();
  const studMask = T.step(stud, 0.13).toVar();
  filament.assign(T.max(filament, line(T.abs(stud.sub(0.095)), 0.012, gpx)));
  ink.assign(T.mix(ink, line(T.abs(stud.sub(0.125)), 0.016, gpx), studMask));
  body.assign(T.mix(body, T.float(1).sub(stud.mul(5.5)), studMask));

  // ── rosettes where the waves pile up, and black eyes in the deepest wells ──
  const wpx = gpx.mul(TAU * 1.1);
  const atom = T.smoothstep(1.75, 2.0, waves).toVar();
  const atomRings = tri(waves.mul(5.5).sub(flow.mul(0.5))).mul(2);
  const atomSharp = resolve(1 / 5.5, wpx, 2.2, 5);
  hue.assign(T.mix(hue, T.floor(waves.mul(5.5).sub(flow.mul(0.5)).add(0.5)).mul(0.19).add(0.5), atom));
  body.assign(T.mix(body, T.mix(0.75, atomRings, atomSharp).mul(0.62).add(0.38), atom));
  ink.assign(T.mix(ink, line(T.abs(waves.sub(2.08)), 0.07, wpx), atom));
  filament.assign(T.mix(filament, line(T.abs(waves.sub(2.35)), 0.06, wpx), atom));
  filament.assign(T.max(filament, line(T.abs(waves.sub(1.77)), pulse.mul(0.05).add(0.07), wpx)));
  filament.assign(T.max(filament, T.smoothstep(2.75, 3.05, waves).mul(pulse.mul(0.4).add(0.6))));
  const pit = T.smoothstep(-1.75, -2.05, waves);
  ink.assign(T.max(ink, pit));
  filament.assign(T.max(filament, line(T.abs(waves.add(1.72)), 0.06, wpx)));

  if (detail === 'high') {
    // ── a second crystal, golden-squared finer, threaded through the first ──
    const golden = 2.618;
    const fine = multigrid(
      rot(q, T.float(Math.PI / 10)).mul(golden), T.float(5), slide.negate(), spin.mul(-0.4),
    ).toVar();
    const seen = resolve(1 / golden, gpx, 10, 24).mul(T.float(1).sub(atom)).mul(T.step(0.15, edge));
    const web = line(fine.x.div(golden), 0.0055, gpx).mul(seen);
    const webRim = line(fine.x.div(golden), 0.015, gpx).mul(seen);
    hue.assign(T.mix(hue, hue.add(0.52), web));
    filament.assign(T.max(filament, web.mul(0.9)));
    ink.assign(T.max(ink, webRim.sub(web).mul(0.8)));
  }

  // the front itself burns
  const burning = line(T.abs(front), 0.018, gpx.mul(1.2)).mul(T.smoothstep(0.0, 0.06, blend))
    .mul(T.smoothstep(1.0, 0.94, blend));
  filament.assign(T.max(filament, burning));
  ink.mulAssign(T.float(1).sub(burning));

  const signal = T.vec4(hue, body, filament, ink);
  return settle(radius.mul(0.04).sub(flow.mul(0.1)), signal, resolve(0.3, px, 3, 8));
}));
