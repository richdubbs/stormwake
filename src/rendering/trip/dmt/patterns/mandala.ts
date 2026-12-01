/**
 * The chrysanthemum: an endlessly blooming kaleidoscopic mandala.
 *
 * Log-polar rings are born at the centre and flow outward for ever. Each ring has its own symmetry order and
 * counter-rotates; its motif (pointed petal, pearl eye, scalloped arch, interlocking rings, star diamond) melts
 * into the next as the morph advances. Every motif is cut into nested jewel bands, carries an iterated-fold
 * fractal filigree inside it, and is stitched to its neighbours by beads that are themselves tiny rosettes.
 * On every beat the petals swell, the filaments thicken and the whole flower breathes outward.
 *
 * p: plane centred on the mandala; a radius of 1 is a comfortable "whole flower".
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, bands, dmtFn, line, perDetail, pick, resolve, rot, settle } from '../core';

/** Rings per natural-log unit of radius. */
const RINGS = 2.05;

function petalSdf(qx: Node, qy: Node, halfWidth: Node): Node {
  const t = T.clamp(qy.add(0.47).div(0.94), 0, 1);
  const width = halfWidth.mul(0.94).mul(T.sin(T.pow(t, 0.72).mul(Math.PI)));
  return T.max(qx.sub(width), T.abs(qy).sub(0.47));
}

export const dmtMandala = perDetail((detail) => dmtFn(`dmtMandala_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const zoom = a.y;
  const spin = a.z;
  const symmetry = a.w;
  const morph = b.x;
  const pulse = c.x;

  const r = T.max(T.length(p), 1e-4).toVar();
  const angle = T.atan(p.y, p.x).toVar();
  const depth = T.log(r).mul(RINGS).sub(zoom).sub(pulse.mul(0.11)).toVar();
  const ring = T.floor(depth).toVar();
  const radial = depth.sub(ring).sub(0.5).toVar();

  // each ring has its own order; the order table repeats every 8 rings
  const slot = T.mod(ring, 8);
  const order = pick(slot, [12, 9, 14, 7, 16, 10, 12, 8]).toVar();
  const direction = T.mod(ring, 2).mul(2).sub(1);

  // a slow shear makes petals curl like a turning flower; whole turns of spin keep the wheel seamless
  const curl = T.sin(morph.mul(0.9).add(ring.mul(1.3))).mul(0.24);
  const around = angle.div(TAU).mul(order)
    .add(direction.mul(spin.mul(0.5 / TAU)).mul(order))
    .add(T.mod(ring, 2).mul(0.5))
    .add(radial.mul(curl));
  const cell = T.floor(around);
  const across = around.sub(cell).sub(0.5).toVar();

  // conformal cell coordinates in units of one ring's height: circles stay circles
  const toLocal = T.float(TAU * RINGS).div(order);
  const qx = T.abs(across).mul(toLocal).toVar();
  const breathe = T.sin(flow.mul(TAU * 0.35).add(ring.mul(1.9))).mul(0.045);
  const qy = radial.add(breathe.mul(T.cos(across.mul(TAU)))).toVar();
  const half = toLocal.mul(0.5).toVar();
  const q = T.vec2(qx, qy).toVar();
  const lpx = px.div(r).mul(RINGS).toVar();

  // ── motifs ──
  const petal = petalSdf(qx, qy, half);
  const pearl = T.length(q).sub(T.min(half, 0.5).mul(0.82));
  const nx = qx.div(half);
  const arch = T.abs(qy.sub(0.2).add(nx.mul(nx).mul(0.42))).sub(0.19);
  const lens = T.abs(T.length(T.vec2(qx.sub(half), qy)).sub(T.min(half, 0.52))).sub(0.115);
  const star = nx.add(T.abs(qy).div(0.47)).sub(1).mul(T.min(half, 0.47)).mul(0.62)
    .add(T.cos(nx.mul(Math.PI * 3)).mul(0.035));

  const motifs: Node[] = [petal, pearl, arch, lens, star];
  const choose = (index: Node): Node => {
    let out: Node = motifs[4];
    for (let i = 3; i >= 0; i--) out = T.select(index.lessThan(i + 0.5), motifs[i], out);
    return out;
  };
  // motif of this ring, melting into the next one
  const journey = morph.mul(0.55).add(ring.mul(0.2)).add(T.mod(ring, 5).div(5));
  const first = T.mod(ring.add(T.floor(journey)), 5);
  const second = T.mod(first.add(1), 5);
  const melt = T.smoothstep(0.55, 0.95, T.fract(journey));
  const d = T.mix(choose(first), choose(second), melt).sub(pulse.mul(0.035)).toVar();
  const inside = T.step(d, 0).toVar();

  // ── nested jewel bands along the motif ──
  const nest = bands(d, 0.083, 0.009, 0.0065, lpx, flow.mul(0.5));
  const outline = line(T.abs(d), pulse.mul(0.014).add(0.019), lpx);
  const rim = line(T.abs(d.add(0.038)), pulse.mul(0.006).add(0.009), lpx);
  const hue = ring.mul(0.1375)
    .add(inside.mul(0.43))
    .add(nest.index.mul(0.097))
    .add(qx.mul(0.05))
    .toVar();
  // petals are bright, the ground between them is deep: contrast is what makes the flower pop
  const shade = nest.relief.mul(inside.mul(0.45).add(0.55)).toVar();
  const ink = T.max(outline, nest.seam.mul(0.9)).toVar();
  const glint = T.max(rim, nest.thread.mul(inside.mul(0.35).add(0.4))).toVar();

  // ── seam between rings: a scalloped double rule ──
  const edge = T.float(0.5).sub(T.abs(radial)).sub(T.cos(across.mul(TAU)).mul(0.035).add(0.035));
  ink.assign(T.max(ink, line(T.abs(edge), 0.02, lpx)));
  glint.assign(T.max(glint, line(T.abs(edge.sub(0.047)), pulse.mul(0.006).add(0.007), lpx)));

  // ── beads on the corners, each a tiny rosette ──
  const corner = T.vec2(qx.sub(half), T.abs(radial).sub(0.5)).toVar();
  const beadRadius = T.min(half.mul(0.42), 0.17).mul(pulse.mul(0.16).add(1));
  const beadR = T.length(corner);
  const petals = T.abs(T.sin(T.atan(corner.y, corner.x).mul(4).add(flow.mul(TAU * 0.25))));
  const beadD = beadR.sub(beadRadius.mul(petals.mul(0.2).add(0.82))).toVar();
  const beadMask = T.step(beadD, 0).toVar();
  const bead = bands(beadD, 0.046, 0.0055, 0.0065, lpx, flow.negate());
  hue.assign(T.mix(hue, ring.mul(0.1375).add(0.68).add(bead.index.mul(0.15)), beadMask));
  shade.assign(T.mix(shade, bead.relief, beadMask));
  ink.assign(T.max(T.mix(ink, bead.seam, beadMask), line(T.abs(beadD), 0.017, lpx)));
  glint.assign(T.max(T.mix(glint, bead.thread, beadMask), line(T.abs(beadD.add(0.025)), 0.008, lpx)));
  const eyeDot = line(beadR, beadRadius.mul(0.26), lpx).mul(beadMask);
  glint.assign(T.max(glint, eyeDot));

  // ── iterated-fold filigree inside the motif ──
  const steps = detail === 'high' ? 5 : 3;
  const turn = T.float(TAU).div(symmetry).add(T.sin(morph.mul(0.7).add(ring)).mul(0.22));
  const z = T.vec2(qx, qy).mul(2.5).toVar();
  const scale = T.float(2.5).toVar();
  const trap = T.float(10).toVar();
  const trapStep = T.float(0).toVar();
  const foldMask = T.smoothstep(0.02, 0.075, d.negate()).mul(T.float(1).sub(beadMask))
    .mul(resolve(0.07, lpx)).toVar();
  T.If(foldMask.greaterThan(0.01), () => {
    for (let i = 0; i < steps; i++) {
      const shift = T.vec2(
        T.sin(morph.mul(0.73).add(ring.add(i * 1.7))).mul(0.13).add(0.6),
        T.cos(morph.mul(0.91).add(i * 2.3)).mul(0.11).add(0.43),
      );
      z.assign(rot(T.abs(z).sub(shift), turn).mul(1.52));
      scale.mulAssign(1.52);
      const ringTrap = T.abs(T.length(z).sub(0.52)).div(scale);
      const better = T.step(ringTrap, trap);
      trapStep.assign(T.mix(trapStep, T.float(i + 1), better));
      trap.assign(T.min(trap, ringTrap));
    }
  });
  const lace = line(trap, pulse.mul(0.003).add(0.0058), lpx).mul(foldMask).toVar();
  const halo = line(trap, 0.022, lpx).mul(foldMask);
  hue.addAssign(halo.mul(trapStep.mul(0.17).add(0.12)));
  ink.assign(T.max(ink, halo.sub(lace).mul(0.7)));
  glint.assign(T.max(glint, lace));

  const detailSignal = T.vec4(hue, shade, glint, ink);
  // when a ring's cells shrink toward a pixel (the centre, or far away) settle to a smooth rainbow of equal light
  const cellSize = T.min(toLocal, 1);
  const visible = resolve(cellSize, lpx, 6, 18);
  const out = settle(depth.mul(0.1375).add(0.25), detailSignal, visible).toVar();

  // ── the eye of the flower ──
  const heart = T.float(0.115).mul(pulse.mul(0.3).add(1));
  const petalsN = T.abs(T.cos(angle.add(spin).mul(4)));
  const heartD = r.sub(heart.mul(T.pow(petalsN, 0.6).mul(0.3).add(0.78))).toVar();
  const core = bands(heartD, 0.018, 0.0018, 0.0018, px, flow);
  const iris = T.abs(r.sub(heart.mul(0.4)));
  const spoke = line(T.abs(T.fract(angle.div(TAU).mul(24).sub(spin.mul(24 / TAU))).sub(0.5)).mul(r).mul(TAU / 24), 0.0016, px)
    .mul(T.step(heart.mul(0.4), r));
  const pupil = T.step(r, heart.mul(0.22));
  const heartSignal = T.vec4(
    core.index.mul(0.16).add(zoom.mul(0.1).negate()),
    T.mix(core.relief, 0.06, pupil),
    T.max(T.max(core.thread, spoke), line(T.abs(r.sub(heart.mul(0.24))), 0.004, px)),
    T.max(core.seam, line(iris, 0.007, px)),
  );
  out.assign(T.mix(out, heartSignal, T.step(heartD, 0)));
  out.w.assign(T.max(out.w, line(T.abs(heartD), 0.006, px)));
  out.z.assign(T.max(out.z, line(T.abs(heartD.sub(0.013)), 0.0035, px)));
  return out;
}));
