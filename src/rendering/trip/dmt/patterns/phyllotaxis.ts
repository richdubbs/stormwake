/**
 * Phyllotaxis: an endless sunflower of jewel eyes.
 *
 * Seeds sit one golden angle apart on a logarithmic spiral. In (log radius, angle) that is a perfect lattice, so
 * the nearest seed of any pixel is found exactly with a reduced lattice basis (computed here once), at every
 * radius from a pinpoint to the screen edge. Every seed is a flower with a Fibonacci number of petals around an
 * eye; seeds are coloured by their number modulo thirteen, so the hidden spiral arms light up and turn.
 *
 * p: centred on the spiral; radius 1 is a comfortable size.
 */
import { T } from '../../../vfx/tsl';
import { TAU, bands, dmtFn, line, perDetail, pick, resolve, settle, tri, vortex } from '../core';

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Distance between neighbouring seeds in (log radius, angle) units. */
const SPACING = 0.36;
const STEP = (SPACING * SPACING * (Math.sqrt(3) / 2)) / TAU;

/** Lagrange-Gauss reduction of the lattice spanned by (0, TAU) and (STEP, GOLDEN). */
export function dmtSeedBasis(step = STEP): { u: [number, number]; v: [number, number] } {
  let u: [number, number] = [0, TAU];
  let v: [number, number] = [step, GOLDEN];
  for (let guard = 0; guard < 64; guard++) {
    if (v[0] * v[0] + v[1] * v[1] < u[0] * u[0] + u[1] * u[1]) [u, v] = [v, u];
    const m = Math.round((u[0] * v[0] + u[1] * v[1]) / (u[0] * u[0] + u[1] * u[1]));
    if (m === 0) break;
    v = [v[0] - m * u[0], v[1] - m * u[1]];
  }
  return { u, v };
}

export const dmtPhyllotaxis = perDetail((detail) => dmtFn(`dmtPhyllotaxis_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const zoom = a.y;
  const spin = a.z;
  const morph = b.x;
  const pulse = c.x;

  const { u, v } = dmtSeedBasis();
  const det = u[0] * v[1] - v[0] * u[1];
  const r = T.max(T.length(p), 1e-4).toVar();
  const point = T.vec2(
    T.log(r).sub(zoom.mul(0.25)).sub(pulse.mul(0.055)),
    T.atan(p.y, p.x).add(spin.mul(0.5)),
  ).toVar();
  const coords = T.vec2(
    point.x.mul(v[1]).sub(point.y.mul(v[0])).div(det),
    point.y.mul(u[0]).sub(point.x.mul(u[1])).div(det),
  );
  const base = T.floor(coords.add(0.5)).toVar();

  const nearest = T.float(1e4).toVar();
  const next = T.float(1e4).toVar();
  const offset = T.vec2(0).toVar();
  const along = T.float(0).toVar();
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const m = base.x.add(i);
      const n = base.y.add(j);
      const seed = T.vec2(m.mul(u[0]).add(n.mul(v[0])), m.mul(u[1]).add(n.mul(v[1])));
      const delta = point.sub(seed).toVar();
      const d2 = T.dot(delta, delta).toVar();
      const closer = d2.lessThan(nearest).toVar();
      next.assign(T.select(closer, nearest, T.min(next, d2)));
      offset.assign(T.select(closer, delta, offset));
      along.assign(T.select(closer, seed.x, along));
      nearest.assign(T.min(nearest, d2));
    }
  }

  const number = T.floor(along.div(STEP).add(0.5)).toVar();
  const local = offset.div(SPACING).toVar();
  const rl = T.length(local).toVar();
  const lpx = px.div(r).div(SPACING).toVar();
  const border = T.sqrt(next).sub(T.sqrt(nearest)).div(SPACING).mul(0.5).toVar();

  const arm = T.mod(number, 13).div(13).toVar();
  const family = T.mod(number, 3).toVar();
  const petals = pick(family, [5, 8, 13]);
  const turning = T.mod(number, 2).mul(2).sub(1);
  const angle = T.atan(local.y, local.x).add(spin.mul(turning).mul(2)).add(T.mod(number, 8).mul(TAU / 8)).toVar();

  // ── the ground: nested polygons running in from the cell walls ──
  const walls = bands(border, 0.058, 0.0085, 0.007, lpx, flow.mul(0.5));
  const hue = arm.mul(1).add(walls.index.mul(0.11)).add(0.45).sub(flow.mul(0.1)).toVar();
  const body = walls.relief.mul(0.62).toVar();
  const filament = T.max(line(border, pulse.mul(0.012).add(0.017), lpx), walls.thread.mul(0.35)).toVar();
  const ink = T.max(walls.seam, line(T.abs(border.sub(0.036)), 0.011, lpx)).toVar();

  // ── the flower ──
  const petalWave = T.cos(angle.mul(petals));
  const bloomR = T.float(0.385).add(T.abs(petalWave).sub(0.5).mul(0.12)).add(pulse.mul(0.035))
    .add(T.sin(morph.mul(1.1).add(number.mul(0.21))).mul(0.022));
  const flower = rl.sub(bloomR).toVar();
  const inFlower = T.step(flower, 0).toVar();
  const petalBands = bands(flower, 0.058, 0.0085, 0.0075, lpx, flow.negate());
  const vein = line(T.abs(T.fract(angle.mul(petals).div(TAU).mul(2)).sub(0.5)).mul(rl).mul(Math.PI).div(petals), 0.0065, lpx);
  hue.assign(T.mix(hue, arm.add(petalBands.index.mul(0.13)).sub(flow.mul(0.1)), inFlower));
  body.assign(T.mix(body, petalBands.relief.mul(0.5).add(0.5), inFlower));
  filament.assign(T.mix(filament, T.max(petalBands.thread.mul(0.65), vein.mul(0.7)), inFlower));
  ink.assign(T.mix(ink, petalBands.seam, inFlower));
  ink.assign(T.max(ink, line(T.abs(flower), 0.02, lpx)));
  filament.assign(T.max(filament, line(T.abs(flower.add(0.032)), pulse.mul(0.006).add(0.0095), lpx)));

  // ── the eye of the seed ──
  const irisR = pulse.mul(0.025).add(0.205);
  const inIris = T.step(rl, irisR).toVar();
  const fibres = tri(angle.mul(30 / TAU).add(T.sin(rl.mul(52)).mul(0.22))).mul(2);
  const fibreSharp = resolve(0.045, lpx, 1.8, 4);
  const irisRings = bands(rl, 0.047, 0.006, 0.0055, lpx, flow.mul(0.5));
  hue.assign(T.mix(hue, arm.add(0.5).add(rl.mul(1.35)), inIris));
  body.assign(T.mix(body, T.mix(0.7, fibres, fibreSharp).mul(0.55).add(irisRings.relief.mul(0.45)), inIris));
  filament.assign(T.mix(filament, irisRings.thread.mul(0.7), inIris));
  ink.assign(T.mix(ink, irisRings.seam, inIris));
  ink.assign(T.max(ink, line(T.abs(rl.sub(irisR)), 0.021, lpx)));
  filament.assign(T.max(filament, line(T.abs(rl.sub(irisR.add(0.032))), 0.0095, lpx)));
  const pupilR = pulse.mul(0.032).add(0.077);
  ink.assign(T.max(ink, T.step(rl, pupilR)));
  body.mulAssign(T.step(pupilR, rl).mul(0.96).add(0.04));
  filament.mulAssign(T.step(pupilR, rl));
  filament.assign(T.max(filament, line(T.abs(rl.sub(pupilR)), 0.0085, lpx)));
  const spark = line(T.length(local.sub(T.vec2(-0.035, 0.04))), 0.021, lpx);
  filament.assign(T.max(filament, spark));
  ink.mulAssign(T.float(1).sub(spark));

  if (detail === 'high') {
    // dew: tiny beads round every flower
    const slot = tri(angle.mul(petals).div(TAU).add(0.5)).mul(rl).mul(TAU).div(petals);
    const dew = T.length(T.vec2(slot, rl.sub(bloomR.add(0.055))));
    filament.assign(T.max(filament, line(dew, 0.016, lpx).mul(resolve(0.05, lpx, 2, 5))));
  }

  const signal = T.vec4(hue, body, filament, ink);
  // the very heart of the spiral and far-off seeds settle to a smooth glow
  const visible = resolve(1, lpx, 5, 13).toVar();
  const out = settle(T.log(r).mul(0.18).sub(flow.mul(0.1)), signal, visible).toVar();
  const core = T.float(1).sub(visible).mul(T.smoothstep(0.55, 0.3, r));
  out.assign(T.select(core.greaterThan(0.5), vortex(r, point.y, px, flow, flow.mul(-0.1).add(0.3), 13), out));
  const exit = T.exp(r.mul(-24));
  out.y.assign(T.mix(out.y, 1, T.clamp(exit.mul(1.4), 0, 1)));
  out.z.assign(T.max(out.z, exit));
  return out;
}));
