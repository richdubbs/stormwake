/**
 * Putting a pattern on things: UV (arches, creatures, wake ribbons), world space (walls, terrain, props; three
 * planes, so no UVs are needed), the sky dome, and the screen.
 *
 * Every function here measures the pixel footprint with screen derivatives, so call it from uniform control flow:
 * inside a material's colour Fn or at node-graph top level, NOT inside an If.
 */
import { T, type Node } from '../../vfx/tsl';
import type { DmtDetail } from './core';
import { dmtColorNode, dmtGlowNode, type DmtLook } from './palette';
import { DMT_PATTERNS, type DmtPatternId } from './patterns';
import type { DmtUniforms } from './uniforms';

/** Largest change of a 2D coordinate across one pixel: the `px` argument of a pattern. */
export function dmtPixelNode(coord: Node): Node {
  return T.max(T.length(T.dFdx(coord)), T.length(T.dFdy(coord)));
}

/**
 * The footprint for surfaces often seen at a slant (water, walls): between the short and long axis of the pixel,
 * so near-grazing surfaces keep their pattern much further, at the price of a little softness along one axis.
 */
export function dmtSlantPixelNode(coord: Node): Node {
  const dx = T.length(T.dFdx(coord));
  const dy = T.length(T.dFdy(coord));
  return T.max(T.sqrt(dx.mul(dy)), T.max(dx, dy).mul(0.34));
}

export interface DmtLookOptions {
  /** Turns added to every hue, so neighbouring surfaces differ. */
  hueOffset?: Node | number;
  /** Override of the beat swell this surface rides (default: the shared pulse). */
  pulse?: Node;
  /** vec2(centre, span) hue family (default: the shared DmtUniforms.palette). */
  palette?: Node;
}

export interface DmtPaint {
  /** The pattern's signal vec4(hue, body, filament, ink). */
  signal: Node;
  /** Linear HDR colour. */
  color: Node;
  /** The share that should bloom: add it to an emissive target. */
  glow: Node;
}

export function dmtLook(u: DmtUniforms, options: DmtLookOptions = {}): DmtLook {
  return {
    palette: options.palette ?? u.palette,
    hue: u.hue.add(options.hueOffset ?? 0),
    pulse: options.pulse ?? u.c.x,
  };
}

/** The signal of a pattern at coordinates `p` whose pixel footprint is `px`. Safe inside branches. */
export function dmtSignalNode(
  id: DmtPatternId, p: Node, px: Node, u: DmtUniforms, detail: DmtDetail = 'high', a: Node = u.a,
): Node {
  return DMT_PATTERNS[id].make(detail)(p, px, a, u.b, u.c);
}

export function dmtPaintSignal(signal: Node, u: DmtUniforms, options: DmtLookOptions = {}): DmtPaint {
  const shared = T.vec4(signal).toVar();
  const look = dmtLook(u, options);
  return { signal: shared, color: dmtColorNode(shared, look), glow: dmtGlowNode(shared, look) };
}

export interface DmtPlaneOptions extends DmtLookOptions {
  detail?: DmtDetail;
  /** Pattern units per unit of the input coordinate. A vec2 may stretch. */
  scale?: Node | number;
  /** Added after scaling, in pattern units. */
  offset?: Node;
}

/** UV version: arches, creature skins, sails, wake ribbons. */
export function dmtUVNode(id: DmtPatternId, uvNode: Node, u: DmtUniforms, options: DmtPlaneOptions = {}): DmtPaint {
  const p = uvNode.mul(options.scale ?? 1).add(options.offset ?? T.vec2(0)).toVar();
  return dmtPaintSignal(dmtSignalNode(id, p, dmtPixelNode(p), u, options.detail), u, options);
}

export interface DmtWakeOptions extends DmtLookOptions {
  detail?: DmtDetail;
  /** Ribbon width in metres, so that cells stay square. */
  width: Node | number;
  /** Pattern units across the ribbon. */
  across?: number;
}

/**
 * Wake ribbons: u 0..1 across the ribbon, `alongM` metres back from the stern. The pattern streams back with the
 * water, mirrors about the centre line and returns an `edge` fade for the ribbon's alpha.
 */
export function dmtWakeNode(
  id: DmtPatternId, across: Node, alongM: Node, u: DmtUniforms, options: DmtWakeOptions,
): DmtPaint & { edge: Node } {
  const units = options.across ?? 2.2;
  const width = T.float(options.width);
  const side = across.sub(0.5).mul(units);
  const run = alongM.div(width).mul(units).sub(u.a.x.mul(0.8));
  const info = DMT_PATTERNS[id];
  // radial patterns repeat as a chain of blooms down the ribbon; tiling patterns just flow
  const p = (info.radial
    ? T.vec2(side, T.mod(run.add(units * 0.5), units).sub(units * 0.5))
    : T.vec2(side, run)).toVar();
  const px = dmtPixelNode(T.vec2(side, alongM.div(width).mul(units)));
  const paint = dmtPaintSignal(dmtSignalNode(id, p, px, u, options.detail), u, options);
  const edge = T.smoothstep(0.5, 0.36, T.abs(across.sub(0.5)));
  return { ...paint, edge };
}

export interface DmtWorldOptions extends DmtLookOptions {
  detail?: DmtDetail;
  /** Metres per pattern unit. */
  metres?: number;
  position?: Node;
  normal?: Node;
  /** How hard the three planes separate; higher means less blending and fewer double evaluations. */
  sharpness?: number;
}

/**
 * World-space version for surfaces without useful UVs (canyon walls, rock, props): three planar projections
 * blended by the normal. A plane is evaluated only where it has weight, so most pixels cost one or two.
 * With detail 'low' only the dominant plane is used (one call, a visible seam at 45 degrees).
 * Returns colour and glow (planes cannot blend signals).
 */
export function dmtWorldNode(id: DmtPatternId, u: DmtUniforms, options: DmtWorldOptions = {}): {
  color: Node; glow: Node;
} {
  const look = dmtLook(u, options);
  const fn = DMT_PATTERNS[id].make(options.detail);
  const metres = options.metres ?? 6;
  const sharpness = options.sharpness ?? 8;

  const packed: Node = T.Fn(() => {
    const position = (options.position ?? T.positionWorld).toVar();
    const normal = options.normal ?? T.normalWorld;
    const weights = T.pow(T.abs(normal), T.vec3(sharpness)).toVar();
    weights.divAssign(T.max(weights.x.add(weights.y).add(weights.z), 1e-5));
    // a plane under 8% is dropped and the rest renormalised, so the seam stays smooth
    const kept = T.max(weights.sub(0.08), 0).toVar();
    kept.divAssign(T.max(kept.x.add(kept.y).add(kept.z), 1e-5));

    const scaled = position.div(metres).toVar();
    const px = dmtSlantPixelNode(scaled).toVar();
    if (options.detail === 'low') {
      // ONE call: pick the dominant plane first. This is the cheap path for WebGL2 and the Low preset. On
      // Windows, WebGL2 shaders are compiled by a compiler that inlines every call, so call sites are load time.
      const alongX = weights.x.greaterThan(T.max(weights.y, weights.z));
      const alongY = weights.y.greaterThan(weights.z);
      const coords = T.select(alongX, scaled.zy, T.select(alongY, scaled.xz, scaled.xy)).toVar();
      const signal = fn(coords, px, u.a, u.b, u.c).toVar();
      signal.x.addAssign(T.select(alongX.not().and(alongY), T.float(0.29), T.float(0)));
      return T.mat3(dmtColorNode(signal, look), dmtGlowNode(signal, look), T.vec3(0));
    }
    const color = T.vec3(0).toVar();
    const glow = T.vec3(0).toVar();
    const planes: [Node, Node, number][] = [
      [scaled.zy, kept.x, 0.0],
      [scaled.xz, kept.y, 0.29],
      [scaled.xy, kept.z, 0.0],
    ];
    for (const [coords, weight, shift] of planes) {
      T.If(weight.greaterThan(0.001), () => {
        const signal = fn(coords, px, u.a, u.b, u.c).toVar();
        signal.x.addAssign(shift);
        color.addAssign(dmtColorNode(signal, look).mul(weight));
        glow.addAssign(dmtGlowNode(signal, look).mul(weight));
      });
    }
    return T.mat3(color, glow, T.vec3(0));
  })().toVar();

  return { color: packed.element(T.int(0)), glow: packed.element(T.int(1)) };
}

/**
 * Azimuthal-equidistant frame around `axis`: distance from the axis in radians becomes the radius. Smooth
 * everywhere except the single point opposite the axis. vec2 coordinates in radians.
 */
export function dmtDomeCoords(dir: Node, axis: Node): Node {
  const forward = T.normalize(axis);
  const helper = T.select(T.abs(forward.y).greaterThan(0.99), T.vec3(1, 0, 0), T.vec3(0, 1, 0));
  const right = T.normalize(T.cross(forward, helper));
  const up = T.cross(right, forward);
  const local = T.vec2(T.dot(dir, right), T.dot(dir, up));
  const planar = T.max(T.length(local), 1e-5);
  const angle = T.acos(T.clamp(T.dot(dir, forward), -1, 1));
  return local.div(planar).mul(angle);
}

/** Radians covered by one pixel looking along `dir`. */
export function dmtDomePixelNode(dir: Node): Node {
  return T.max(T.length(T.dFdx(dir)), T.length(T.dFdy(dir)));
}

export interface DmtDomeOptions extends DmtLookOptions {
  detail?: DmtDetail;
  /** Direction of the pattern's centre (default: ahead, a little up). */
  axis?: Node;
  /** Pattern units per radian. */
  scale?: number;
}

/** Dome version: one pattern centred on a direction of the sky. dir must be unit length. */
export function dmtDomeNode(id: DmtPatternId, dir: Node, u: DmtUniforms, options: DmtDomeOptions = {}): DmtPaint {
  const unit = T.vec3(dir).toVar();
  const scale = options.scale ?? 1.4;
  const p = dmtDomeCoords(unit, options.axis ?? T.vec3(0, 0.42, -1)).mul(scale).toVar();
  const px = dmtDomePixelNode(unit).mul(scale);
  return dmtPaintSignal(dmtSignalNode(id, p, px, u, options.detail), u, options);
}

/**
 * One pattern consuming another: a geometric dissolve front (interlocking petals and rings) sweeps across,
 * edged with a burning filament. `t` 0 shows signal A, 1 shows signal B; any smooth t gives a smooth change.
 */
export function dmtMorphSignal(signalA: Node, signalB: Node, t: Node, p: Node, px: Node, u: DmtUniforms): Node {
  const radius = T.length(p);
  const angle = T.atan(p.y, p.x);
  const shape = T.sin(angle.mul(6).add(radius.mul(5)).add(u.a.z)).mul(0.22)
    .add(T.sin(angle.mul(-12).add(radius.mul(11)).sub(u.b.x.mul(1.3))).mul(0.12))
    .add(T.fract(radius.mul(0.62).sub(u.a.x.mul(0.1))).sub(0.5).abs().mul(0.9));
  const front = shape.add(0.12).sub(t.mul(1.36).sub(0.36));
  const showA = T.step(0, front);
  const mixed = T.mix(signalB, signalA, showA).toVar();
  const seamPx = px.mul(7);
  const active = T.smoothstep(0, 0.04, t).mul(T.smoothstep(1, 0.96, t));
  const seam = T.smoothstep(seamPx.add(0.045), 0.0, T.abs(front)).mul(active);
  mixed.z.assign(T.max(mixed.z, seam));
  mixed.w.mulAssign(T.float(1).sub(seam));
  return mixed;
}
