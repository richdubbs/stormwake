/**
 * Triplanar projection shared by prop and terrain materials. Works in any space: world space for
 * merged terrain, object space (instance transform and model scale applied) for props.
 *
 * Every plane keeps a right-handed (tangent, bitangent, normal) frame whose bitangent points "up" the
 * texture, so wall features (strata, streaks) stand upright and nothing is mirrored. Normals use the
 * whiteout blend.
 */
import { abs, dot, float, fwidth, length, max, min, normalize, pow, select, sqrt, step, texture, vec2, vec3 } from 'three/tsl';
import type { Texture } from 'three/webgpu';
import type { F, V2, V3, V4 } from './noise';

export interface PlaneFrame {
  uv: V2; // metres
  weight: F;
  tangent: V3;
  bitangent: V3;
  axis: V3; // signed projection axis
}

export interface TriFrame {
  position: V3; // metres, projection space
  normal: V3; // unit geometry normal, projection space
  weights: V3;
  /** Size of a pixel at this point, in projection-space metres. */
  footprint: F;
  x: PlaneFrame;
  y: PlaneFrame;
  z: PlaneFrame;
}

/**
 * @param slopeAlignedTop rotate the horizontal projection so +v runs up the slope. Use for roof tiles;
 * only valid on faceted geometry.
 */
export function triplanarFrame(position: V3, normal: V3, slopeAlignedTop = false): TriFrame {
  const p = vec3(position).toVar() as V3;
  const n = vec3(normal).toVar() as V3;
  const s = step(vec3(0), n).mul(2).sub(1).toVar() as V3;
  const raw = pow(abs(n), vec3(4)).toVar();
  const w = raw.div(raw.x.add(raw.y).add(raw.z)).toVar() as V3;

  const x: PlaneFrame = {
    uv: vec2(p.z.mul(s.x).negate(), p.y),
    weight: w.x,
    tangent: vec3(0, 0, s.x.negate()),
    bitangent: vec3(0, 1, 0),
    axis: vec3(s.x, 0, 0),
  };
  const z: PlaneFrame = {
    uv: vec2(p.x.mul(s.z), p.y),
    weight: w.z,
    tangent: vec3(s.z, 0, 0),
    bitangent: vec3(0, 1, 0),
    axis: vec3(0, 0, s.z),
  };
  let y: PlaneFrame = {
    uv: vec2(p.x, p.z.mul(s.y).negate()),
    weight: w.y,
    tangent: vec3(1, 0, 0),
    bitangent: vec3(0, 0, s.y.negate()),
    axis: vec3(0, s.y, 0),
  };
  if (slopeAlignedTop) {
    const horiz = vec2(n.x, n.z).toVar();
    const len = horiz.length().toVar();
    const down = select(len.greaterThan(0.05), horiz.div(max(len, 0.001)), vec2(0, 1)).toVar();
    // Up-slope is -down; tangent = up-slope x axis, which stays right-handed seen from above.
    const upSlope = vec3(down.x.negate(), 0, down.y.negate()).toVar() as V3;
    const tangent = vec3(down.y, 0, down.x.negate()).toVar() as V3;
    y = {
      uv: vec2(dot(p, tangent), dot(p, upSlope)),
      weight: w.y,
      tangent,
      bitangent: upSlope,
      axis: vec3(0, s.y, 0),
    };
  }
  const footprint = length(fwidth(p)).toVar() as unknown as F;
  return { position: p, normal: n, weights: w, footprint, x, y, z };
}

export interface SetTextures {
  albedo: Texture;
  packed: Texture;
  tile: number;
}

export interface TriSample {
  albedo: V3;
  rough: F;
  ao: F;
  metal: F;
  /** Perturbed unit normal in projection space. */
  normal: V3;
}

/** Whiteout blend of a tangent-space normal onto the geometry normal, returned in projection space. */
export function planeNormal(frame: TriFrame, plane: PlaneFrame, tangentXY: V2): V3 {
  const n = frame.normal;
  const nz = sqrt(max(float(1).sub(dot(tangentXY, tangentXY)), 0.04));
  const gT = dot(n, plane.tangent);
  const gB = dot(n, plane.bitangent);
  const gN = max(dot(n, plane.axis), 0);
  return plane.tangent.mul(tangentXY.x.add(gT))
    .add(plane.bitangent.mul(tangentXY.y.add(gB)))
    .add(plane.axis.mul(nz.mul(gN).add(0.0001)));
}

/**
 * Specular anti-aliasing: widen the highlight where the shading normal changes faster than the pixel
 * grid can resolve. Without it, glossy wet or polished surfaces sparkle with single-pixel fireflies.
 */
export function antiAliasedRoughness(roughness: F, normal: V3, maxVariance: F | number = 0.2): F {
  const spread = fwidth(normal).toVar();
  const variance = min(dot(spread, spread).mul(0.55), maxVariance);
  return sqrt(roughness.mul(roughness).add(variance)) as F;
}

interface PlaneSample { a: V4; b: V4; normal: V3 }

function samplePlane(frame: TriFrame, plane: PlaneFrame, set: SetTextures, tileScale: number, normalStrength: F): PlaneSample {
  const coord = plane.uv.div(set.tile * tileScale);
  const a = texture(set.albedo, coord).toVar() as unknown as V4;
  const b = texture(set.packed, coord).toVar() as unknown as V4;
  const t = b.xy.mul(2).sub(1).mul(normalStrength);
  return { a, b, normal: planeNormal(frame, plane, t) };
}

export interface MacroSample {
  /** Linear colour of the enlarged maps, blended over the two wall projections. */
  albedo: V3;
  ao: F;
  /** Offset to add to a unit normal, projection space. */
  offset: V3;
}

/** The wall projections only, `scale` times larger: broad relief that does not follow the base tile. */
export function sampleWallsEnlarged(frame: TriFrame, set: SetTextures, scale: number, normalStrength: F | number): MacroSample {
  const metres = set.tile * scale;
  // Offset so the large copy never lines up with the base tile.
  const read = (plane: PlaneFrame) => {
    const coord = plane.uv.div(metres).add(vec2(0.173, 0.409));
    const a = texture(set.albedo, coord).toVar() as unknown as V4;
    const b = texture(set.packed, coord).toVar() as unknown as V4;
    const t = b.xy.mul(2).sub(1).mul(normalStrength);
    return { a, b, offset: plane.tangent.mul(t.x).add(plane.bitangent.mul(t.y)) };
  };
  const x = read(frame.x);
  const z = read(frame.z);
  const w = frame.weights;
  const walls = max(w.x.add(w.z), 0.0001);
  const wx = w.x.div(walls);
  const wz = w.z.div(walls);
  return {
    albedo: x.a.rgb.mul(wx).add(z.a.rgb.mul(wz)) as unknown as V3,
    ao: x.b.z.mul(wx).add(z.b.z.mul(wz)) as unknown as F,
    offset: x.offset.mul(w.x).add(z.offset.mul(w.z)) as unknown as V3,
  };
}

export function sampleTriplanar(
  frame: TriFrame,
  sides: SetTextures,
  top: SetTextures,
  tileScale: number,
  normalStrength: F,
  topTileScale = tileScale,
): TriSample {
  const x = samplePlane(frame, frame.x, sides, tileScale, normalStrength);
  const y = samplePlane(frame, frame.y, top, topTileScale, normalStrength);
  const z = samplePlane(frame, frame.z, sides, tileScale, normalStrength);
  const w = frame.weights;
  const albedoRough = x.a.mul(w.x).add(y.a.mul(w.y)).add(z.a.mul(w.z)).toVar();
  const packed = x.b.mul(w.x).add(y.b.mul(w.y)).add(z.b.mul(w.z)).toVar();
  const normal = normalize(x.normal.mul(w.x).add(y.normal.mul(w.y)).add(z.normal.mul(w.z)));
  return { albedo: albedoRough.rgb as unknown as V3, rough: albedoRough.a, ao: packed.z, metal: packed.w, normal: normal as V3 };
}
