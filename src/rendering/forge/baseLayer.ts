/**
 * The dry, above-water appearance of a MaterialKind: triplanar texture sets plus the kind's special
 * layer (moss, chipped paint, hazard chevrons, brass) and macro variation.
 */
import { abs, attribute, clamp, color, dot, float, fract, fwidth, max, mix, normalize, pow, smoothstep, vec3 } from 'three/tsl';
import type { KindDef } from './kinds';
import type { F, V3 } from './noise';
import { worldNoise, type SetLookup } from './resources';
import { sampleTriplanar, type PlaneFrame, type TriFrame, type TriSample } from './triplanar';

export type Layer = TriSample;

const lum = (c: V3): F => dot(c, vec3(0.2126, 0.7152, 0.0722)) as F;
const colourNode = (hex: number): V3 => color(hex) as unknown as V3;

/** Yellow/black chevrons, anti-aliased analytically. Returns the fraction of yellow. */
function chevrons(plane: PlaneFrame): F {
  const period = 0.62; // metres between yellow bands
  const height = 1.3; // metres per chevron arm pair
  const v = plane.uv.y.div(height);
  const arm = abs(fract(v).sub(0.5)).mul(height);
  const x = plane.uv.x.add(arm).div(period);
  const tri = abs(fract(x).sub(0.5)).mul(2); // continuous triangle wave
  // Filter width from the two coordinates separately: fwidth(x) cancels to near zero on the pixel rows
  // that straddle the kink in the arm, which left dashed lines across distant walls.
  const width = fwidth(plane.uv.x).add(fwidth(plane.uv.y)).div(period).toVar();
  const aa = clamp(width.mul(2.2), 0.004, 0.5);
  const crisp = smoothstep(float(0.5).sub(aa), float(0.5).add(aa), tri);
  // Settle to the mean well before the stripes reach a pixel, or they crawl and band at a distance.
  return mix(crisp, float(0.5), smoothstep(0.2, 0.46, width));
}

export function buildBaseLayer(def: KindDef, frame: TriFrame, sets: SetLookup, tileScale: number, normalStrength: F): Layer {
  let layer: Layer;
  if (def.sides === null) {
    const n = worldNoise(sets, frame, 3.1);
    layer = {
      albedo: colourNode(def.tint).mul(n.y.sub(0.5).mul(0.08).add(1)) as V3,
      rough: float(def.rough ?? 0.5).add(n.w.sub(0.5).mul(0.05)),
      ao: float(1),
      metal: float(def.metal ?? 0),
      normal: frame.normal,
    };
  } else {
    const side = sets(def.sides);
    const topName = def.top ?? def.sides;
    const top = sets(topName);
    const s = sampleTriplanar(frame, side, top, tileScale, normalStrength.mul(def.normalStrength));
    let albedo = s.albedo;
    if (def.special === 'none' || def.special === 'moss') {
      let tintNode = colourNode(def.tint);
      if (def.topTint !== undefined) tintNode = mix(tintNode, colourNode(def.topTint), frame.weights.y) as V3;
      albedo = albedo.mul(tintNode).mul(def.gain ?? 1) as V3;
    }
    layer = {
      albedo,
      rough: s.rough.mul(def.roughScale),
      ao: s.ao,
      metal: s.metal.mul(def.metalScale),
      normal: s.normal,
    };
  }

  if (def.special === 'paint' || def.special === 'hazard') layer = paintOver(def, frame, sets, layer);
  else if (def.special === 'brass') layer = polishedBrass(def, layer);
  else if (def.special === 'moss') layer = mossOver(frame, sets, layer, tileScale, normalStrength);

  if (def.macro > 0) {
    const a = worldNoise(sets, frame, 41);
    const b = worldNoise(sets, frame, 13.3, [0.37, 0.71, 0.13]);
    const value = a.x.sub(0.5).mul(0.55).add(b.y.sub(0.5).mul(0.32)).mul(def.macro);
    const warm = a.y.sub(0.5).mul(def.macro * 0.22);
    layer.albedo = layer.albedo.mul(value.add(1)).mul(vec3(warm.add(1), float(1), warm.negate().add(1))) as V3;
  }
  return layer;
}

/** Industrial paint (plain or chevron) over the riveted steel set, chipped back to rust. */
function paintOver(def: KindDef, frame: TriFrame, sets: SetLookup, steel: Layer): Layer {
  const big = worldNoise(sets, frame, 3.7);
  const small = worldNoise(sets, frame, 0.83, [0.19, 0.43, 0.77]);
  // Whole stretches stay sound while others have failed, so chips never read as a regular print.
  const region = worldNoise(sets, frame, 23, [0.71, 0.09, 0.51]);
  // Paint fails first in the crevices around rivets and seams (low AO) and where the noise says so.
  const wear = big.x.sub(0.5).mul(0.75).add(small.w.sub(0.5).mul(0.55)).add(float(1).sub(steel.ao).mul(0.32))
    .add(region.x.sub(0.54).mul(0.62)).toVar();
  const threshold = def.special === 'hazard' ? 0.2 : 0.17;
  const chip = smoothstep(threshold, threshold + 0.025, wear).toVar();
  const primer = smoothstep(threshold - 0.06, threshold, wear).mul(chip.oneMinus()).toVar();

  let paint: V3;
  let paintRough: F;
  if (def.special === 'hazard') {
    // A far narrower blend than the textures use: averaged stripes turn to mud on drums and buoys.
    const sharp = pow(frame.weights, vec3(5)).toVar();
    const w = sharp.div(sharp.x.add(sharp.y).add(sharp.z));
    const yellowness = chevrons(frame.x).mul(w.x).add(chevrons(frame.y).mul(w.y)).add(chevrons(frame.z).mul(w.z));
    paint = mix(colourNode(0x17181b), colourNode(def.tint), yellowness) as V3;
    paintRough = float(0.5);
  } else {
    paint = colourNode(def.tint);
    paintRough = float(0.4);
  }
  // Grime and sun fade keep large painted panels from looking like flat plastic.
  const grime = smoothstep(0.52, 0.78, small.x).mul(0.45);
  paint = mix(paint, paint.mul(0.55).add(colourNode(0x2a1c12).mul(0.25)), grime) as V3;
  paint = paint.mul(big.y.sub(0.5).mul(0.3).add(1)).mul(small.w.sub(0.5).mul(0.14).add(1)) as V3;
  // Rust weeping out of the chips and seams.
  const bleed = smoothstep(0.1, 0.55, lum(steel.albedo).mul(-4).add(0.75)).mul(smoothstep(0.55, 0.75, big.w)).mul(0.5);
  paint = mix(paint, colourNode(0x6b3414), bleed) as V3;
  paint = mix(paint, colourNode(0x3a2418), primer.mul(0.75)) as V3;

  return {
    albedo: mix(paint, steel.albedo, chip) as V3,
    rough: mix(paintRough.add(grime.mul(0.35)).add(bleed.mul(0.3)), steel.rough, chip),
    ao: steel.ao,
    metal: mix(float(0.12), steel.metal, chip),
    normal: steel.normal,
  };
}

/** Brass reuses the bronze relief and its value pattern, recoloured as polished metal. */
function polishedBrass(def: KindDef, bronze: Layer): Layer {
  const v = clamp(lum(bronze.albedo).mul(4.2), 0, 1).toVar();
  const dull = smoothstep(0.55, 0.8, bronze.rough);
  const polished = mix(colourNode(0x7a5a22), colourNode(def.tint), v.mul(0.7).add(0.3)) as V3;
  return {
    albedo: mix(polished, colourNode(0x6d5a2c), dull.mul(0.55)) as V3,
    rough: float(0.24).add(dull.mul(0.24)).add(v.oneMinus().mul(0.1)),
    ao: bronze.ao,
    metal: float(0.97).sub(dull.mul(0.2)),
    normal: bronze.normal,
  };
}

/** Moss grows on upward faces and in noisy colonies that creep down the sides. */
function mossOver(frame: TriFrame, sets: SetLookup, rock: Layer, tileScale: number, normalStrength: F): Layer {
  const moss = sets('moss');
  const m = sampleTriplanar(frame, moss, moss, tileScale, normalStrength);
  const reach = Math.max(tileScale, 0.5);
  const big = worldNoise(sets, frame, 6.3 * reach);
  const small = worldNoise(sets, frame, 1.27 * reach, [0.53, 0.11, 0.29]);
  // Broad colonies and bare stretches, which are what still read from a boat 200 m away.
  const colony = worldNoise(sets, frame, 37 * reach, [0.17, 0.83, 0.61]);
  const up = max(rock.normal.y, 0);
  const cover = up.mul(0.52).add(big.x.sub(0.5).mul(1.1)).add(small.y.sub(0.5).mul(0.6))
    .add(colony.x.sub(0.5).mul(1.25)).add(float(1).sub(rock.ao).mul(0.22)).toVar();
  const k = smoothstep(0.12, 0.3, cover).toVar();
  const damp = smoothstep(-0.02, 0.16, cover).mul(k.oneMinus()); // dark halo where moss is taking hold
  return {
    albedo: mix(rock.albedo.mul(damp.mul(0.35).oneMinus()), m.albedo, k) as V3,
    rough: mix(rock.rough, m.rough, k),
    ao: mix(rock.ao, m.ao, k),
    metal: float(0),
    normal: normalize(mix(rock.normal, m.normal, k)) as V3,
  };
}

/** Float attribute helper (kept here so all attribute reads are in one place). */
export const waterYAttribute = (): F => attribute('aWaterY', 'float') as unknown as F;
