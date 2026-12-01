/**
 * The one colouriser of the DMT library. Every pattern returns a neutral SIGNAL
 *
 *     vec4(hue in turns, body 0..1, filament 0..1, ink 0..1)
 *
 * and this turns it into light: deep black to rich jewel in the body, neon filaments a little above 1, black
 * leading, and a complementary glow in the shadows so that even the dark parts are coloured. The beat swell lifts
 * body, filaments and glow together, gently.
 */
import { T, type Node } from '../../vfx/tsl';

export type Triple = readonly [number, number, number];

/** The jewel wheel in linear light, fully saturated, in hue order (it wraps). */
export const DMT_JEWELS: readonly Triple[] = [
  [1.0, 0.0, 0.05], //    ruby
  [1.0, 0.0, 0.55], //    magenta
  [0.45, 0.0, 1.0], //    violet
  [0.03, 0.06, 1.0], //   sapphire
  [0.0, 0.5, 1.0], //     azure
  [0.0, 1.0, 0.7], //     turquoise
  [0.0, 0.85, 0.07], //   emerald
  [0.52, 1.0, 0.0], //    acid lime
  [1.0, 0.7, 0.0], //     gold
  [1.0, 0.18, 0.0], //    vermilion
];

const jewelFn = T.Fn(([turns]: Node[]) => {
  const n = DMT_JEWELS.length;
  const x = T.fract(turns).mul(n).toVar();
  let color: Node = T.vec3(...DMT_JEWELS[0]!);
  for (let i = 0; i < n; i++) {
    const next = DMT_JEWELS[(i + 1) % n]!;
    // each key is held a moment, so the wheel reads as separate jewels and not as a smear
    color = T.mix(color, T.vec3(...next), T.smoothstep(0.2, 0.8, x.sub(i)));
  }
  return color;
}).setLayout({ name: 'dmtJewel', type: 'vec3', inputs: [{ name: 'turns', type: 'float' }] });

/** Saturated jewel colour at `turns` (any real number). */
export function dmtJewelNode(turns: Node): Node {
  return jewelFn(turns);
}

/** Squeeze the wheel into a family: palette = vec2(centre, span). Continuous for every span below 1. */
const schemeFn = T.Fn(([turns, palette]: Node[]) => {
  const triangle = T.abs(T.fract(turns).mul(2).sub(1));
  const family = palette.x.add(triangle.sub(0.5).mul(palette.y));
  return T.select(palette.y.greaterThan(0.999), turns, family);
}).setLayout({
  name: 'dmtScheme', type: 'float', inputs: [{ name: 'turns', type: 'float' }, { name: 'palette', type: 'vec2' }],
});

/** look = vec4(palette centre, palette span, hue offset, pulse). */
const colorFn = T.Fn(([signal, look]: Node[]) => {
  const hue = schemeFn(signal.x.add(look.z), look.xy).toVar();
  const body = T.clamp(signal.y, 0, 1).toVar();
  const filament = T.clamp(signal.z, 0, 1).toVar();
  const ink = T.clamp(signal.w, 0, 1).toVar();
  const pulse = look.w;
  const pure = jewelFn(hue);
  // dim yellow is mud: golds fall toward crimson and limes toward emerald as they darken
  const yellow = T.max(T.min(pure.x, pure.y).sub(pure.z), 0).toVar();
  const lean = T.clamp(T.fract(hue).sub(0.755).mul(22), -1, 1);
  const jewel = jewelFn(hue.add(lean.mul(yellow).mul(T.float(1).sub(body)).mul(0.3)));
  // shadows glow in the opposite colour, so black is never dead
  const shadow = jewelFn(hue.add(0.47)).mul(T.float(1).sub(body).mul(0.012));
  // a steep curve: most of the range is deep, saturated colour and only the crests blaze
  const gamma = T.float(2.35).sub(yellow.mul(0.55));
  const lit = jewel.mul(T.pow(T.max(body, 1e-4), gamma).mul(1.3).add(body.mul(0.015)));
  // the swell is GENTLE, and nothing turns pearly or white: every crest stays a jewel colour
  const base = lit.add(shadow).mul(T.float(1).sub(ink.mul(0.985))).mul(pulse.mul(0.28).add(0.9));
  // a filament REPLACES the body under it: adding two jewels would wash both out toward white
  const neon = jewelFn(hue.add(0.19));
  return T.mix(base, neon.mul(pulse.mul(0.45).add(1.15)), filament.mul(0.9));
}).setLayout({
  name: 'dmtColor', type: 'vec3', inputs: [{ name: 'signal', type: 'vec4' }, { name: 'look', type: 'vec4' }],
});

const glowFn = T.Fn(([signal, look]: Node[]) => {
  const hue = schemeFn(signal.x.add(look.z), look.xy).toVar();
  const body = T.clamp(signal.y, 0, 1);
  const filament = T.clamp(signal.z, 0, 1);
  const pulse = look.w;
  const open = T.float(1).sub(T.clamp(signal.w, 0, 1));
  const neon = jewelFn(hue.add(0.19)).mul(filament).mul(pulse.mul(0.4).add(0.55));
  const bright = jewelFn(hue).mul(T.smoothstep(0.55, 1, body).mul(open)).mul(pulse.mul(0.22).add(0.18));
  return neon.add(bright);
}).setLayout({
  name: 'dmtGlow', type: 'vec3', inputs: [{ name: 'signal', type: 'vec4' }, { name: 'look', type: 'vec4' }],
});

export interface DmtLook {
  /** vec2(centre, span): DmtUniforms.palette. */
  palette: Node;
  /** Added to every hue, turns: usually DmtUniforms.hue plus a per-surface offset. */
  hue: Node;
  /** The beat swell 0..1: DmtUniforms.c.x. */
  pulse: Node;
}

function lookVector(look: DmtLook): Node {
  return T.vec4(look.palette.x, look.palette.y, look.hue, look.pulse);
}

/** Signal to linear HDR colour. */
export function dmtColorNode(signal: Node, look: DmtLook): Node {
  return colorFn(signal, lookVector(look));
}

/** The part of a signal that should bloom, for an emissive target. */
export function dmtGlowNode(signal: Node, look: DmtLook): Node {
  return glowFn(signal, lookVector(look));
}

/**
 * Display transform for DMT light: linear HDR in, linear 0..1 out. It rolls the brightest channel off and keeps
 * the hue, so neon stays saturated instead of washing out; only extreme energy turns white hot.
 */
export const dmtDisplayNode: (color: Node) => Node = T.Fn(([color]: Node[]) => {
  const c = T.max(color, T.vec3(0));
  const peak = T.max(T.max(c.x, c.y), T.max(c.z, 1e-5)).toVar();
  const knee = 0.72;
  const rolled = T.float(1).sub(T.exp(peak.sub(knee).div(-(1 - knee) * 1.6))).mul(1 - knee).add(knee);
  const mapped = T.select(peak.greaterThan(knee), rolled, peak).toVar();
  const hot = T.smoothstep(2.4, 7, peak).mul(0.5);
  return T.mix(c.mul(mapped.div(peak)), T.vec3(mapped), hot);
}).setLayout({ name: 'dmtDisplay', type: 'vec3', inputs: [{ name: 'color', type: 'vec3' }] });
