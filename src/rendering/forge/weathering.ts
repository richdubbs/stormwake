/**
 * Large-scale weathering for terrain. A baked tile repeats every few metres; these layers live in
 * world space, never repeat within a track and carry the read of a cliff or dam wall at 200 m:
 * run-off streaks, bleached and stained fields, concrete pour bands and contraction joints.
 */
import { abs, floor, float, fract, fwidth, max, min, mix, smoothstep, vec3 } from 'three/tsl';
import type { Stain, Weathering } from './kinds';
import type { F, V3 } from './noise';
import { streakNoise, volumeAt, worldNoise, type SetLookup } from './resources';
import type { Layer } from './baseLayer';
import type { PlaneFrame, TriFrame } from './triplanar';

/** Multiplies the albedo by the stain's tint where `amount` says so. */
const stain = (albedo: V3, s: Stain, amount: F): V3 =>
  albedo.mul(mix(vec3(1), vec3(s[0], s[1], s[2]), amount.mul(s[3]))) as unknown as V3;

/** Coverage of the vertical joint lines of one wall projection, anti-aliased. */
function jointLine(plane: PlaneFrame, spacing: number): F {
  const u = plane.uv.x.div(spacing);
  const metres = abs(fract(u.add(0.5)).sub(0.5)).mul(spacing);
  const pixel = fwidth(plane.uv.x).toVar();
  const halfWidth = float(0.07);
  // Widen to a pixel but keep the line's total darkness, so it never crawls.
  const spread = max(pixel, halfWidth);
  return smoothstep(0, spread, metres.sub(halfWidth).max(0)).oneMinus().mul(min(halfWidth.div(spread).mul(1.6), 1));
}

export function weathering(def: Weathering, layer: Layer, frame: TriFrame, sets: SetLookup): Layer {
  const wall = smoothstep(0.35, 0.8, frame.weights.x.add(frame.weights.z)).toVar();
  let albedo = layer.albedo;
  let rough = layer.rough;

  if (def.wash) {
    const drift = worldNoise(sets, frame, 17, [0.91, 0.37, 0.19]);
    const amount = smoothstep(0.47, 0.68, drift.y).mul(def.wash[3]);
    const flat = vec3(def.wash[0], def.wash[1], def.wash[2]).mul(drift.z.add(0.5));
    albedo = mix(albedo, flat, amount) as unknown as V3;
    rough = mix(rough, float(0.86), amount) as unknown as F;
  }

  const broad = worldNoise(sets, frame, 43, [0.23, 0.61, 0.87]);
  if (def.field) albedo = stain(albedo, def.field, smoothstep(0.54, 0.74, broad.x));

  if (def.streak || def.pale) {
    // Two widths of run-off: a few metres wide and tens of metres long, with finer threads inside.
    const wide = streakNoise(sets, frame, 9.5, 8, [0.13, 0.41, 0.71]);
    const fine = streakNoise(sets, frame, 3.1, 9, [0.57, 0.23, 0.33]);
    if (def.streak) {
      const run = wide.x.mul(0.66).add(fine.y.mul(0.34)).add(broad.z.sub(0.5).mul(0.18));
      const amount = smoothstep(0.53, 0.72, run).mul(wall).toVar();
      albedo = stain(albedo, def.streak, amount as unknown as F);
      rough = rough.sub(amount.mul(def.streak[3] * 0.1)) as unknown as F;
    }
    if (def.pale) {
      const runs = smoothstep(0.57, 0.75, fine.x.mul(0.5).add(wide.y.mul(0.5))).mul(wall);
      const bleached = smoothstep(0.56, 0.76, broad.y).mul(0.75);
      albedo = stain(albedo, def.pale, max(runs, bleached) as unknown as F);
    }
  }

  if (def.pours) {
    // Each 3 m pour cured to its own tone; the step lands on a baked lift seam.
    const pour = floor(frame.position.y.div(3));
    const tone = volumeAt(sets, vec3(
      frame.position.x.div(190), pour.mul(0.1719), frame.position.z.div(190),
    ) as unknown as V3);
    albedo = albedo.mul(tone.z.sub(0.5).mul(def.pours * 2.2).add(1).mul(mix(float(1), tone.x.add(0.5), def.pours))) as unknown as V3;
  }

  if (def.joints) {
    const line = jointLine(frame.x, def.joints).mul(frame.weights.x)
      .add(jointLine(frame.z, def.joints).mul(frame.weights.z)).mul(wall);
    albedo = albedo.mul(line.mul(0.62).oneMinus()) as unknown as V3;
  }

  return { ...layer, albedo, rough: rough.max(0.04) as unknown as F };
}
