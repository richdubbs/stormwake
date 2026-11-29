/** Small-scale surfaces: foliage, woven canvas, carbon twill, brushed titanium, rubber. */
import { Fn, If, abs, clamp, cos, float, floor, fract, max, min, mix, mod, select, sin, sqrt, step, vec2, vec4 } from 'three/tsl';
import { cellHash, fbmT, loop3x3, noiseT, warpT, worleyT, type F, type V2, type V3, type V4 } from '../noise';
import { col, edge01, fall, ramp, rise, tint, type SurfaceRecipe } from '../recipeKit';

const TAU = Math.PI * 2;

// ───────────────────────── Foliage: layered pointed leaves (1.6 m tile) ─────────────────────────

/** One scattered layer of leaves. Returns (priority or 0 where empty, dome, midrib, colour id). */
const leafLayer = /*@__PURE__*/ Fn(([p, period, seed]: [V2, V2, F]) => {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const best = float(0).toVar();
  const dome = float(0).toVar();
  const rib = float(0).toVar();
  const pick = float(0).toVar();
  loop3x3('l', (ox, oy) => {
    const o = vec2(ox, oy);
    const cell = i.add(o);
    const a = cellHash(cell, period, seed).toVar();
    const b = cellHash(cell, period, seed.add(7)).toVar();
    const d = f.sub(o.add(vec2(0.5)).add(a.sub(0.5).mul(0.8))).toVar();
    const ang = b.x.mul(TAU);
    const c = cos(ang).toVar();
    const s = sin(ang).toVar();
    const along = d.x.mul(c).add(d.y.mul(s)).div(b.y.mul(0.3).add(0.72)).toVar();
    const across = d.y.mul(c).sub(d.x.mul(s)).toVar();
    const taper = float(1).sub(along.mul(along)).toVar();
    const width = max(taper, 0).mul(a.y.mul(0.14).add(0.3)).toVar();
    const inside = abs(across).lessThan(width).and(abs(along).lessThan(1.0));
    const priority = a.x.mul(0.9).add(0.1).add(along.mul(0.06));
    If(inside.and(priority.greaterThan(best)), () => {
      const q = across.div(max(width, 0.001));
      best.assign(priority);
      dome.assign(sqrt(max(float(1).sub(q.mul(q)), 0)));
      rib.assign(fall(0.012, 0.035, abs(across)).add(fall(0.04, 0.12, abs(fract(along.mul(3.2).sub(abs(across).mul(4.0))).sub(0.5))).mul(0.4)));
      pick.assign(b.y);
    });
  });
  return vec4(best, dome, rib, pick);
}).setLayout({
  name: 'forgeLeafLayer', type: 'vec4',
  inputs: [{ name: 'p', type: 'vec2' }, { name: 'period', type: 'vec2' }, { name: 'seed', type: 'float' }],
});

export const foliage: SurfaceRecipe = (st) => {
  const w = warpT(st, 6, 3, 401, 0.02).toVar();
  const layer = (freq: number, seed: number): V4 =>
    (leafLayer as unknown as (p: V2, per: V2, s: F) => V4)(w.mul(freq), vec2(freq, freq), float(seed)).toVar() as V4;
  const l0 = layer(9, 402);
  const l1 = layer(11, 403);
  const l2 = layer(14, 404);
  const on0 = step(0.001, l0.x).toVar();
  const on1 = step(0.001, l1.x).toVar();
  const on2 = step(0.001, l2.x).toVar();
  // Layer 2 sits on top, then 1, then 0.
  const top = select(on2.greaterThan(0.5), l2, select(on1.greaterThan(0.5), l1, l0)).toVar() as V4;
  const depth = select(on2.greaterThan(0.5), float(1.0), select(on1.greaterThan(0.5), float(0.66), select(on0.greaterThan(0.5), float(0.36), float(0.0)))).toVar();
  const any = step(0.1, depth).toVar();
  const fine = fbmT(st, 48, 48, 4, 405, 0.6).toVar();
  let albedo: V3 = ramp(top.w, [0x3c5e24, 0x4f7a2b, 0x2f4f22, 0x6c8c30, 0x587f35, 0x86953a], 0.2);
  albedo = tint(albedo, 0xa8b25a, top.z.mul(0.55));
  albedo = albedo.mul(top.y.mul(0.28).add(0.8)).mul(fine.mul(0.22).add(1.0)).mul(depth.mul(0.55).add(0.46));
  albedo = tint(albedo, 0x9a7b34, rise(0.2, 0.46, fbmT(st, 5, 5, 4, 406)).mul(0.45));
  const gapCol = tint(col(0x16210f), 0x2b3319, rise(-0.2, 0.3, fine));
  albedo = mix(gapCol, albedo, any) as V3;
  const height = clamp(depth.mul(0.62).add(top.y.mul(any).mul(0.22)).add(top.x.mul(any).mul(0.1)).sub(top.z.mul(0.04)).add(fine.mul(0.04)), 0, 1);
  return {
    albedo,
    rough: clamp(mix(float(0.92), float(0.58).add(fine.mul(0.2)), any), 0.45, 0.95),
    height,
    ao: mix(float(0.45), float(1), depth),
  };
};

// ───────────────────────── Woven canvas, neutral so materials can tint it (1 m tile) ─────────────────────────

export const canvas: SurfaceRecipe = (st) => {
  const N = 100; // 1 cm threads
  const p = st.mul(N).toVar();
  const ix = floor(p.x).toVar();
  const iy = floor(p.y).toVar();
  const over = mod(ix.add(iy), 2.0).toVar(); // plain weave
  const fx = fract(p.x).toVar();
  const fy = fract(p.y).toVar();
  const warpProfile = sin(fx.mul(Math.PI)).toVar();
  const weftProfile = sin(fy.mul(Math.PI)).toVar();
  const warpH = warpProfile.mul(mix(float(0.55), float(1.0), over));
  const weftH = weftProfile.mul(mix(float(1.0), float(0.55), over));
  const thread = max(warpH, weftH).toVar();
  const slubX = noiseT(vec2(st.x, st.y), N, 6, 411);
  const slubY = noiseT(vec2(st.x, st.y), 6, N, 412);
  const slub = mix(slubY, slubX, over).toVar();
  const wrinkle = fbmT(warpT(st, 3, 3, 413, 0.09), 3, 5, 4, 414, 0.55).toVar();
  // Double-stitched hem every half metre.
  const seamD = edge01(st.y.mul(2)).div(2).toVar();
  const seam = fall(0.006, 0.012, seamD).toVar();
  const stitchRow = fall(0.0016, 0.003, abs(seamD.sub(0.017)));
  const stitch = stitchRow.mul(step(0.38, fract(st.x.mul(90)))).toVar();
  const soil = rise(0.1, 0.45, fbmT(st, 5, 5, 5, 415, 0.6)).toVar();
  let albedo: V3 = col(0xe6e4de);
  albedo = albedo.mul(thread.mul(0.2).add(0.82)).mul(slub.mul(0.14).add(1.0)).mul(wrinkle.mul(0.12).add(1.0));
  albedo = tint(albedo, 0xb6ab92, soil.mul(0.4));
  albedo = tint(albedo, 0xcfccc2, seam.mul(0.35));
  albedo = tint(albedo, 0xf7f5ee, stitch.mul(0.8));
  const height = clamp(float(0.35).add(wrinkle.mul(0.3)).add(thread.mul(0.07)).add(seam.mul(0.09)).add(stitch.mul(0.06)).add(slub.mul(0.015)), 0, 1);
  return { albedo, rough: clamp(float(0.84).add(slub.mul(0.08)), 0.7, 0.95), height };
};

// ───────────────────────── 2x2 twill carbon fibre (6.4 cm tile, 8 mm tows) ─────────────────────────

export const carbon: SurfaceRecipe = (st) => {
  const N = 8;
  const p = st.mul(N).toVar();
  const ix = floor(p.x).toVar();
  const iy = floor(p.y).toVar();
  const fx = fract(p.x).toVar();
  const fy = fract(p.y).toVar();
  const phase = mod(ix.add(iy), 4.0).toVar();
  const warpTop = phase.lessThan(1.5).toVar(); // vertical tow on top for two cells, then horizontal for two
  // Position along the visible two-cell float, 0..1.
  const floatPos = select(warpTop, phase.add(fy).mul(0.5), phase.sub(2.0).add(fx).mul(0.5)).toVar();
  const acrossT = select(warpTop, fx, fy).toVar();
  const crown = sqrt(max(float(1).sub(abs(acrossT.mul(2).sub(1)).pow(3)), 0)).toVar();
  const arch = sin(clamp(floatPos, 0, 1).mul(Math.PI)).pow(0.35).toVar();
  const fibreFreq = 11.0;
  const jit = noiseT(st, 24, 24, 421);
  const fibre = sin(acrossT.mul(fibreFreq).add(jit.mul(1.4)).mul(TAU)).toVar();
  const streak = select(warpTop, noiseT(st, 96, 5, 422), noiseT(st, 5, 96, 423)).toVar();
  const groove = fall(0.03, 0.12, min(acrossT, acrossT.oneMinus())).toVar();
  const base = select(warpTop, col(0x15171b), col(0x2b2f36)) as unknown as V3;
  let albedo: V3 = base.mul(arch.mul(0.4).add(0.66)).mul(crown.mul(0.35).add(0.7));
  albedo = albedo.mul(fibre.mul(0.16).add(1.0)).mul(streak.mul(0.35).add(1.0));
  albedo = albedo.mul(groove.mul(0.55).oneMinus());
  const height = clamp(float(0.1).add(crown.mul(arch).mul(0.78)).add(fibre.mul(0.025)).sub(groove.mul(0.08)), 0, 1);
  const rough = clamp(select(warpTop, float(0.27), float(0.43)).add(streak.mul(0.08)).add(groove.mul(0.2)), 0.2, 0.8);
  return { albedo, rough, height, metal: float(0.22) };
};

// ───────────────────────── Brushed anodised titanium (0.6 m tile) ─────────────────────────

export const titanium: SurfaceRecipe = (st) => {
  const a = noiseT(st, 3, 300, 431).toVar();
  const b = noiseT(st, 9, 170, 432).toVar();
  const c = noiseT(st, 24, 380, 433).toVar();
  const brush = a.mul(0.55).add(b.mul(0.3)).add(c.mul(0.35)).toVar();
  const hue = fbmT(st, 3, 3, 4, 434).toVar();
  const smudge = rise(0.0, 0.4, fbmT(st, 5, 5, 5, 435, 0.6)).toVar();
  const nick = worleyT(warpT(st, 20, 2, 436, 0.01), 26, 70, 437).toVar();
  const nicks = fall(0.05, 0.16, nick.x).mul(step(0.9, nick.z)).toVar();
  let albedo: V3 = col(0xa2a6ad);
  albedo = tint(albedo, 0x8e97a8, rise(-0.05, 0.4, hue).mul(0.42));
  albedo = tint(albedo, 0xb0a592, rise(0.05, 0.45, hue.negate()).mul(0.3));
  albedo = albedo.mul(brush.mul(0.2).add(1.0));
  albedo = albedo.mul(smudge.mul(0.12).oneMinus());
  albedo = tint(albedo, 0xd5d8dd, nicks.mul(0.6));
  const height = clamp(float(0.5).add(brush.mul(0.3)).sub(nicks.mul(0.3)), 0, 1);
  return {
    albedo,
    rough: clamp(float(0.34).add(brush.mul(0.14)).add(smudge.mul(0.07)), 0.22, 0.65),
    height,
    metal: float(1),
  };
};

// ───────────────────────── Pebbled rubber (0.5 m tile) ─────────────────────────

export const rubber: SurfaceRecipe = (st) => {
  const w = worleyT(warpT(st, 20, 2, 441, 0.008), 52, 52, 442).toVar();
  const bump = clamp(float(1).sub(w.x.mul(w.x).mul(2.0)), 0, 1).toVar();
  const fine = fbmT(st, 90, 90, 3, 443, 0.6).toVar();
  const scuff = rise(0.12, 0.45, fbmT(st, 5, 7, 5, 444, 0.62)).toVar();
  let albedo: V3 = col(0x1a1b1f);
  albedo = albedo.mul(w.z.mul(0.25).add(0.88)).mul(bump.mul(0.3).add(0.8)).mul(fine.mul(0.25).add(1.0));
  albedo = tint(albedo, 0x4a4a4c, scuff.mul(0.6));
  return {
    albedo,
    rough: clamp(float(0.9).sub(scuff.mul(0.08)).add(fine.mul(0.08)), 0.75, 0.98),
    height: clamp(bump.mul(0.7).add(fine.mul(0.1)).add(0.1), 0, 1),
  };
};
