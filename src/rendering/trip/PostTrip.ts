/**
 * SYNESTHESIA RAPIDS PUTS NOTHING OVER THE SCREEN. Its look lives in the world (sky, water, canyon walls, tunnel,
 * arches, towers, creatures, rings, boat wakes), and the finished picture goes through exactly the same lens pass,
 * bloom, exposure and AgX transform as every other course.
 *
 * The course's screen steps (warp, melt and zoom breathing, extra fringe, kaleidoscope fold, the hallucination layer
 * with its feedback tracers and ornament, bloom and exposure gains, rainbow prism and rings, rim tint, hue cycle,
 * saturation, tone curve) are DELETED, not turned down. No code, uniform, texture or pass is left that Trip
 * Intensity, a saved setting, Reduce Flashing or a governed value could switch back on.
 *
 * rendering/PostEffectsTSL.ts and rendering/RendererPipeline.ts (outside this package) still call the hooks below
 * when their `trip` feature flag is set. Every hook hands back its input unchanged and PostTripUniforms stores
 * nothing, so the shader they build is the other courses' shader. Their owner can delete the calls and these stubs.
 * tests/synesthesia-post.test.ts compares the two lens shaders and fails if anything is ever added here again.
 *
 * What is left besides the stubs: two small colour helpers that world materials use.
 */
import { LUMA_B, LUMA_G, LUMA_R, NEUTRAL_TRIP_EFFECTS, type TripEffects } from '../../core/flashSafety';
import { T, type Node } from '../vfx/tsl';

const TAU = Math.PI * 2;

// ───────────────────────── colour helpers for WORLD materials ─────────────────────────

export function tripLumaNode(color: Node): Node {
  return T.dot(color, T.vec3(LUMA_R, LUMA_G, LUMA_B));
}

/** Mirror of safeRgbLinear: non-negative. Red is not muted. */
export function safeRgbNode(color: Node): Node {
  return T.max(color, T.vec3(0));
}

/** A colour of the given hue whose linear luminance is exactly `luma` (for fine detail that must not flicker). */
export function equalLumaNode(hue: Node, luma: Node | number): Node {
  const safe = safeRgbNode(hue);
  return safe.mul(T.float(luma).div(T.max(tripLumaNode(safe), 1e-4)));
}

/** Mirror of prismTint, a cosine rainbow: channel n = 0.5 + 0.5 cos(2pi (phase - n/3)). */
export function prismTintNode(phase: Node): Node {
  const a = T.float(phase).mul(TAU);
  return T.vec3(
    T.cos(a).mul(0.5).add(0.5),
    T.cos(a.sub(TAU / 3)).mul(0.5).add(0.5),
    T.cos(a.sub((TAU * 2) / 3)).mul(0.5).add(0.5),
  );
}

// ───────────────────────── the post graph's hooks: all of them do nothing ─────────────────────────

/** What the post graph holds for a trip course: nothing. It is always neutral, whatever it is sent. */
export class PostTripUniforms {
  /** What the screen is given: always the neutral set (diagnostics). */
  readonly values: Readonly<TripEffects> = NEUTRAL_TRIP_EFFECTS;

  /** The governed values drive world materials only (TripUniforms). The screen ignores them. */
  setEffects(_effects: Readonly<TripEffects> | null, _reduce?: boolean): void {}

  update(_dt: number): void {}

  hardReset(): void {}
}

/** UV offset added to the lens sampling coordinate: none. */
export function tripWarpOffsetNode(_p: PostTripUniforms, _st: Node, _aspect: Node): Node {
  return T.vec2(0, 0);
}

/** The lens fringe: the ordinary speed fringe every course has. */
export function tripChromaNode(_p: PostTripUniforms, speedChroma: Node): Node {
  return speedChroma;
}

/** Nothing is folded or layered over the picture. */
export function tripFoldNode(
  _p: PostTripUniforms, color: Node, _st: Node, _aspect: Node, _sample: (uvNode: Node) => Node,
): Node {
  return color;
}

/** The ordinary bloom halo. */
export function tripBloomNode(_p: PostTripUniforms, halo: Node): Node {
  return halo;
}

/** No prism, rings or rim tint. */
export function tripPrismNode(_p: PostTripUniforms, color: Node, _st: Node, _aspect: Node): Node {
  return color;
}

/** The track's own exposure. */
export function tripExposureNode(_p: PostTripUniforms, exposure: Node): Node {
  return exposure;
}

/** The ordinary AgX result: no hue cycle, saturation, contrast or other tone curve. */
export function tripGradeNode(_p: PostTripUniforms, mapped: Node): Node {
  return mapped;
}
