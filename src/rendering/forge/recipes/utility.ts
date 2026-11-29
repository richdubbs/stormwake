/**
 * Utility maps shared by many materials, stored as layers of one array texture so that terrain
 * materials spend a single sampled-texture binding on all of them. All values are linear.
 * A recipe can fill two layers at once (they share most of their noise work).
 */
import { clamp, exp, float, pow, step, vec2, vec4 } from 'three/tsl';
import { fbmT, noiseT, ridgedT, warpT, worleyT, type F, type V2, type V4 } from '../noise';
import { fall, rise } from '../recipeKit';

export interface Payload {
  a: V4;
  b?: V4;
}
export type UtilityRecipe = (uv: V2) => Payload;

/** a = wet-streak detail: RG tangent normal of trickling rivulets, B rivulet mask, A droplet beads. */
export const wetStreaks: UtilityRecipe = (st) => {
  // Rivulets: a few meandering threads over broad sheets of running water, stretched along v. Kept
  // sparse and rounded; a dense field of hard ridges reads as hair or scratches, not water.
  const height = (p: V2): F => {
    const meander = noiseT(p, 9, 5, 506).mul(0.03).add(noiseT(p, 21, 13, 507).mul(0.009));
    const q = vec2(p.x.add(meander), p.y);
    const sheets = rise(-0.05, 0.5, fbmT(q, 12, 3, 3, 508, 0.5));
    const threads = pow(ridgedT(q, 17, 2, 2, 509, 0.45), 7);
    return sheets.mul(0.55).add(threads.mul(rise(0.0, 0.34, noiseT(p, 8, 5, 510))).mul(0.75));
  };
  const e = 1 / 384;
  const h = height(st).toVar();
  const hx = height(st.add(vec2(e, 0))).sub(h);
  const hy = height(st.add(vec2(0, e))).sub(h);
  const beadW = worleyT(st, 34, 34, 511, 0.85).toVar();
  const beadR = beadW.w.mul(0.2).add(0.1);
  const bead = fall(beadR.mul(0.55), beadR, beadW.x).mul(step(0.6, beadW.z));
  const nx = clamp(hx.mul(-2.6).add(0.5), 0, 1);
  const ny = clamp(hy.mul(-2.6).add(0.5), 0, 1);
  return { a: vec4(nx, ny, clamp(h, 0, 1), bead) };
};

/**
 * a = caustic filaments: R network A, G network B (different scale and seed), B soft intensity mottle.
 * b = close-range stone detail: RG tangent normal, B albedo variation (0.5 neutral), A cavity.
 */
export const causticsAndGrain: UtilityRecipe = (st) => {
  const network = (freq: number, seed: number): F => {
    const q = warpT(st, 4, 3, seed + 1, 0.055);
    const q2 = warpT(q, 9, 2, seed + 2, 0.016);
    const w = worleyT(q2, freq, freq, seed, 1.0).toVar();
    const edge = w.y.sub(w.x).toVar();
    // A hot filament with a soft skirt; junctions burn brightest.
    const core = exp(edge.mul(-13.0));
    const skirt = exp(edge.mul(-3.6)).mul(0.28);
    const node = rise(0.42, 0.82, w.x).mul(exp(edge.mul(-6.0))).mul(0.55);
    return clamp(core.mul(0.72).add(skirt).add(node), 0, 1);
  };
  const ca = network(7, 521);
  const cb = network(9, 531);
  const mottle = clamp(fbmT(st, 5, 5, 4, 541, 0.55).mul(0.9).add(0.5), 0, 1);

  const grainH = (p: V2): F => {
    const rid = ridgedT(p, 14, 14, 4, 551, 0.6);
    const pit = worleyT(p, 40, 40, 552);
    return rid.mul(0.75).sub(fall(0.12, 0.38, pit.x).mul(step(0.62, pit.z)).mul(0.28)).add(noiseT(p, 96, 96, 553).mul(0.07));
  };
  const e = 1 / 512;
  const h = grainH(st).toVar();
  const hx = grainH(st.add(vec2(e, 0))).sub(h);
  const hy = grainH(st.add(vec2(0, e))).sub(h);
  const albedoVar = clamp(fbmT(st, 24, 24, 5, 554, 0.65).mul(0.7).add(noiseT(st, 128, 128, 555).mul(0.22)).add(0.5), 0, 1);
  const cavity = clamp(h.mul(1.5).add(0.12), 0, 1);
  return {
    a: vec4(ca, cb, mottle, float(1)),
    b: vec4(clamp(hx.mul(-4.0).add(0.5), 0, 1), clamp(hy.mul(-4.0).add(0.5), 0, 1), albedoVar, cavity),
  };
};
