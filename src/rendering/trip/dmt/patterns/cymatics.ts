/**
 * Cymatic figures: the shapes sound draws on a plate, reshaping with the music.
 *
 * The field is a circular plate's standing wave with the fold order of the moment: concentric rings, a rank of
 * petals and a rank of double petals, each with its own wave number. Their sum has exact n-fold symmetry, so its
 * still lines draw crisp flowers within flowers (not the marbled noise that unrelated plane waves give). The mode
 * numbers follow the music, so one flower bends into the next. The exact gradient anti-aliases the contours and,
 * on water, tilts the surface.
 *
 * As a pattern, the plate repeats on a honeycomb, every plate singing its own modes, with a hexagonal standing wave
 * knitting them together. Sand gathers on the still lines as hot filament, the swinging regions are stacked jewel
 * terraces, every antinode opens into a rosette and strings of beads ride the crests.
 *
 * p: one unit is a third of a plate; the central plate is centred on the origin.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, cellHash, dmtFn, hexCell, hexEdge, line, perDetail, resolve, settle, tri } from '../core';

/**
 * vec3(F, dF/dx, dF/dy) of the figure at p. F is about -1.4..1.4.
 * shape = vec4(mode m, mode n, fold order, petalled share 0..1); phase travels the waves.
 */
export const dmtChladniField: (p: Node, shape: Node, phase: Node) => Node = (() => {
  const fn = T.Fn(([p, shape, phase]: Node[]) => {
    const m = shape.x;
    const n = shape.y;
    const order = shape.z;
    const petalled = shape.w;
    const r = T.max(T.length(p), 1e-3).toVar();
    const signed = T.atan(p.y, p.x).toVar();
    // mirrored angle: continuous for every fold order, whole or not, so the order can morph
    const theta = T.abs(signed).toVar();

    const k0 = m.mul(1.55).add(3.4).toVar();
    const k1 = n.mul(1.35).add(2.6).toVar();
    const k2 = m.add(n).mul(0.95).add(4).toVar();
    const w0 = T.mix(0.6, 0.3, petalled).toVar();
    const w2 = T.mix(0.22, 0.48, petalled).toVar();
    const w1 = T.float(0.62);

    // windows hold the angular terms flat at the centre, where they would otherwise spin infinitely fast
    const t1 = T.clamp(r.div(0.36), 0, 1).toVar();
    const s1 = t1.mul(t1).mul(T.float(3).sub(t1.mul(2))).toVar();
    const ds1 = t1.mul(T.float(1).sub(t1)).mul(6 / 0.36);
    const t2 = T.clamp(r.sub(0.18).div(0.62), 0, 1).toVar();
    const s2 = t2.mul(t2).mul(T.float(3).sub(t2.mul(2))).toVar();
    const ds2 = t2.mul(T.float(1).sub(t2)).mul(6 / 0.62);

    // concentric rings
    const a0 = k0.mul(r).sub(phase).toVar();
    const f0 = T.cos(a0).mul(w0);
    const d0 = T.sin(a0).mul(k0).mul(w0).negate();
    // petals
    const a1 = k1.mul(r).add(phase.mul(0.5)).toVar();
    const lobe1 = order.mul(theta).toVar();
    const c1 = T.cos(lobe1).toVar();
    const f1 = T.cos(a1).mul(c1).mul(s1).mul(w1);
    const d1r = T.cos(a1).mul(ds1).sub(T.sin(a1).mul(k1).mul(s1)).mul(c1).mul(w1);
    const d1t = T.cos(a1).mul(T.sin(lobe1)).mul(order).mul(s1).mul(w1).negate();
    // double petals, turned half a step
    const a2 = k2.mul(r).sub(phase.mul(0.5)).toVar();
    const lobe2 = order.mul(theta).mul(2).toVar();
    const c2 = T.cos(lobe2).toVar();
    const f2 = T.sin(a2).mul(c2).mul(s2).mul(w2);
    const d2r = T.sin(a2).mul(ds2).add(T.cos(a2).mul(k2).mul(s2)).mul(c2).mul(w2);
    const d2t = T.sin(a2).mul(T.sin(lobe2)).mul(order).mul(2).mul(s2).mul(w2).negate();

    const radial = p.div(r).toVar();
    const tangent = T.vec2(radial.y.negate(), radial.x);
    const gradient = radial.mul(d0.add(d1r).add(d2r))
      .add(tangent.mul(d1t.add(d2t).mul(T.sign(signed)).div(r)));
    return T.vec3(f0.add(f1).add(f2), gradient);
  }).setLayout({
    name: 'dmtChladniField', type: 'vec3',
    inputs: [{ name: 'p', type: 'vec2' }, { name: 'shape', type: 'vec4' }, { name: 'phase', type: 'float' }],
  });
  return (p, shape, phase) => fn(p, shape, phase);
})();

/** Plate spacing of the pattern, in pattern units. */
const PLATE = 3.7;
/** Reciprocal wave vectors of the honeycomb of hexCell, so the knitting wave matches across every plate wall. */
const KNIT = (4 * Math.PI) / Math.sqrt(3);

export const dmtCymatics = perDetail((detail) => dmtFn(`dmtCymatics_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;

  const cell = hexCell(p.div(PLATE)).toVar();
  const local = cell.xy.mul(PLATE).toVar();
  const centre = cell.zw.toVar();
  const key = T.floor(centre.mul(T.vec2(2, 1.1547)).add(0.5)).toVar();
  const seed = cellHash(key, 11).toVar();
  const wall = hexEdge(cell.xy).toVar();

  const petalled = T.sin(morph.mul(0.62).add(seed.mul(TAU))).mul(0.5).add(0.5);
  const shape = T.vec4(
    b.y.add(seed.sub(0.5).mul(2)), b.z.add(seed.sub(0.5).mul(-1.6)), order, T.smoothstep(0.1, 0.9, petalled),
  ).toVar();
  // the figure swells outward on every beat
  const q = local.mul(T.float(1).sub(pulse.mul(0.085))).toVar();
  const plate = dmtChladniField(q, shape, T.mod(flow.mul(TAU * 0.25), TAU)).toVar();

  const w = cell.xy.mul(KNIT);
  const knit = T.cos(w.y).add(T.cos(w.x.mul(0.8660254).add(w.y.mul(0.5))))
    .add(T.cos(w.x.mul(0.8660254).sub(w.y.mul(0.5)))).mul(0.42);
  const inPlate = T.smoothstep(0.015, 0.17, wall).toVar();
  const value = T.mix(knit, plate.x, inPlate).toVar();
  const steep = T.max(T.mix(2.6, T.length(plate.yz), inPlate), 1.6).toVar();

  // ── jewel terraces ──
  const density = T.float(3.6);
  const levels = value.mul(density).sub(flow.mul(0.5)).sub(pulse.mul(0.3)).toVar();
  const index = T.floor(levels).toVar();
  const f = levels.sub(index).toVar();
  const lpx = px.mul(steep).mul(density).toVar();
  const sharp = resolve(1, lpx, 2.4, 6).toVar();
  const tube = f.mul(2).sub(1);
  const relief = T.sqrt(T.max(T.float(1).sub(tube.mul(tube)), 0));
  const seam = line(T.min(f, T.float(1).sub(f)), 0.11, lpx);
  const thread = line(T.abs(f.sub(0.5)), 0.055, lpx);
  const side = T.step(0, value).toVar();
  const rl = T.length(local).toVar();

  const hue = index.mul(0.137).add(side.mul(0.43)).add(rl.mul(0.09)).add(seed.mul(0.3)).sub(flow.mul(0.15)).toVar();
  const body = T.mix(0.55, relief.mul(T.mod(index, 2).mul(0.55).add(0.45)), sharp).toVar();
  const filament = T.mix(0.1, thread.mul(0.65), sharp).toVar();
  const ink = T.mix(0.2, seam, sharp).toVar();

  // ── the sand: still lines burn, and swell on every beat ──
  const still = T.abs(value).div(steep).toVar(); // distance in p units
  const width = pulse.mul(0.014).add(0.017);
  const sand = line(still, width, px).toVar();
  const gutter = line(T.abs(still.sub(width.add(0.026))), 0.017, px);
  const rails = line(T.abs(still.sub(width.add(0.056))), 0.0055, px);
  const spine = line(still, width.mul(0.28), px).toVar();
  ink.assign(T.max(ink.mul(T.float(1).sub(sand)), T.max(gutter, spine)));
  filament.assign(T.max(filament, T.max(sand, rails.mul(0.9))).mul(T.float(1).sub(spine)));
  hue.assign(T.mix(hue, rl.mul(0.17).sub(flow.mul(0.25)).add(0.13), sand));

  // ── antinodes: the places that swing hardest open into rosettes ──
  const peak = T.smoothstep(0.74, 0.8, T.abs(value)).toVar();
  const rosette = tri(T.abs(value).mul(11).sub(flow.mul(0.5))).mul(2);
  const rosetteSharp = resolve(1 / 11, px.mul(steep), 2, 4.5);
  hue.assign(T.mix(hue, T.abs(value).mul(1.1).add(side.mul(0.46)).add(seed.mul(0.4)), peak));
  body.assign(T.mix(body, T.mix(0.75, rosette, rosetteSharp).mul(0.72).add(0.28), peak));
  filament.assign(T.max(filament, line(T.abs(T.abs(value).sub(0.77)), pulse.mul(0.014).add(0.024), px.mul(steep))));
  filament.assign(T.max(filament, T.smoothstep(1.06, 1.18, T.abs(value))));

  // ── the plate's heart and its rim ──
  const folded = T.abs(T.atan(local.y, local.x));
  const heartD = rl.sub(T.cos(folded.mul(order).add(T.sin(spin).mul(3))).mul(0.05).add(pulse.mul(0.05)).add(0.2)).toVar();
  const heartRings = tri(rl.mul(17).sub(flow)).mul(2);
  const inHeart = T.step(heartD, 0).toVar();
  hue.assign(T.mix(hue, T.floor(rl.mul(17).sub(flow)).mul(0.19).add(seed), inHeart));
  body.assign(T.mix(body, T.mix(0.7, heartRings, resolve(0.06, px, 2, 4.5)), inHeart));
  filament.assign(T.mix(filament, line(rl.sub(0.07), 0.012, px), inHeart));
  ink.assign(T.mix(ink, T.step(rl, pulse.mul(0.012).add(0.045)), inHeart));
  filament.assign(T.max(filament, line(T.abs(heartD), 0.014, px)));
  ink.assign(T.max(ink, line(T.abs(heartD.sub(0.028)), 0.016, px)));
  const wallDistance = wall.mul(PLATE);
  filament.assign(T.max(filament, line(T.abs(wallDistance.sub(0.055)), pulse.mul(0.008).add(0.009), px)));
  ink.assign(T.max(ink, line(wallDistance, 0.03, px)));

  if (detail === 'high') {
    // beads strung round the plate on concentric circles, one to a petal
    const ringStep = 0.31;
    const rk = rl.div(ringStep).sub(flow.mul(0.25));
    const slot = tri(folded.mul(order).div(TAU).mul(4)).mul(rl).mul(TAU).div(order.mul(4));
    const radialAt = tri(rk.add(0.5)).mul(ringStep);
    const bead = T.length(T.vec2(slot, radialAt));
    const show = resolve(0.09, px, 3, 7).mul(inPlate).mul(T.step(0.3, rl)).mul(T.step(0.05, still));
    filament.assign(T.max(filament, line(bead, 0.021, px).mul(show)));
    ink.assign(T.max(ink, line(T.abs(bead.sub(0.038)), 0.011, px).mul(show)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return settle(seed.mul(0.3).sub(flow.mul(0.15)), signal, resolve(0.3, px, 3, 8));
}));
