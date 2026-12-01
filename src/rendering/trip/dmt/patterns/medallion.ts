/**
 * Medallions: mandalas made OUT OF a tiling, which is what stops a tiling being wallpaper.
 *
 * On a coarse honeycomb, petalled discs open in the pattern. Inside one, the plane is folded into a turning
 * kaleidoscope of the tiling itself, zig-zagging through scales toward its middle, so the same stars, eyes or knots
 * reappear smaller and smaller as ever changing flowers: lattice inside mandala inside lattice. The window the
 * kaleidoscope looks through drifts, so no two moments match. Between medallions the tiling runs untouched.
 *
 * It is a warp of the pattern's input, so it costs no second evaluation. Use: warp first, evaluate the pattern at the
 * warped `p` with the warped `px`, then `frame` the signal. The fold is continuous inside a medallion (a mirror
 * fold and a triangle wave), and the one seam, at the rim, lies under the black leading of the frame.
 */
import { T, type Node } from '../../../vfx/tsl';
import { cellHash, foldAngle, hexCell, line, tri } from '../core';

export interface Medallion {
  /** Where to evaluate the tiling, in its own units. */
  p: Node;
  /** One pixel in those units there. */
  px: Node;
  /** Draws the rim, the inner rules and the medallion's own hues over the tiling's signal (four toVar nodes). */
  frame: (signal: Node) => Node;
}

/**
 * Call inside a pattern body. `spacing` is the distance between medallion centres, `reach` how far out in the tiling
 * the kaleidoscope's window extends (both in pattern units). `shape` is the rim: round petals or a pointed star.
 */
export function medallion(
  p: Node, px: Node, a: Node, b: Node, c: Node, spacing: number, reach = 1.5, shape: 'petals' | 'star' = 'petals',
): Medallion {
  const flow = a.x;
  const zoom = a.y;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;

  const cell = hexCell(p.div(spacing)).toVar();
  const local = cell.xy.mul(spacing).toVar();
  const key = T.floor(cell.zw.mul(T.vec2(2, 1.1547)).add(0.5)).toVar();
  const seed = cellHash(key, 29).toVar();
  const rl = T.max(T.length(local), 1e-4).toVar();
  const radius = T.float(spacing * 0.37).mul(pulse.mul(0.075).add(1));
  // petals counted by the fold order of the moment; whole turns of spin keep them seamless
  const sides = T.clamp(order.add(T.floor(seed.mul(3)).sub(1)), 5, 12).toVar();
  const turn = spin.mul(T.step(0.5, seed).mul(2).sub(1)).mul(0.5);
  const wedge = foldAngle(T.atan(local.y, local.x).add(turn), sides).toVar();
  const petal = shape === 'star'
    ? T.pow(T.max(T.float(1).sub(wedge.mul(sides).div(Math.PI)), 1e-4), 1.5).mul(1.35)
    : T.pow(T.max(T.cos(wedge.mul(sides).mul(0.5)), 1e-4), 0.6);
  const rim = rl.sub(radius.mul(petal.mul(0.17).add(shape === 'star' ? 0.86 : 0.9))).toVar();
  const inside = T.step(rim, 0).toVar();

  // zig-zag through scales: continuous, and every pass shows the tiling again at another size
  const depth = T.log(rl.div(radius).add(0.07)).mul(2.1).sub(zoom.mul(0.5)).sub(pulse.mul(0.12)).toVar();
  const swing = T.float(1).sub(tri(depth.mul(0.5)).mul(2)).toVar(); // 0..1..0, slope 1 per unit of depth
  const far = swing.mul(reach).add(0.12).toVar();
  const drift = T.vec2(
    T.sin(morph.mul(0.37).add(seed.mul(6))).mul(0.55), flow.mul(0.11).add(seed.mul(7)),
  );
  const folded = T.vec2(T.cos(wedge), T.sin(wedge)).mul(far).add(drift);
  const stretch = T.max(far.div(rl), T.float(2.1 * reach).div(rl.add(radius.mul(0.07))));
  const warped = T.select(inside.greaterThan(0.5), folded, p).toVar();
  const warpedPx = T.select(inside.greaterThan(0.5), px.mul(stretch), px).toVar();

  const frame = (signal: Node): Node => {
    const out = T.vec4(signal).toVar();
    // the medallion has its own place on the wheel, sliding with depth
    out.x.addAssign(inside.mul(depth.mul(0.17).add(seed.mul(0.6)).add(0.31)));
    const black = T.max(line(T.abs(rim), 0.06, px), line(T.abs(rim.add(0.15)), 0.028, px)).toVar();
    const gold = T.max(
      line(T.abs(rim.add(0.088)), pulse.mul(0.012).add(0.022), px),
      line(T.abs(rim.sub(0.092)), pulse.mul(0.008).add(0.017), px),
    ).toVar();
    out.w.assign(T.max(out.w.mul(T.float(1).sub(gold)), black));
    out.z.assign(T.max(out.z.mul(T.float(1).sub(black)), gold));
    // a second flower inside, and a burning heart
    const inner = rl.sub(radius.mul(petal.mul(-0.1).add(0.52))).toVar();
    out.w.assign(T.max(out.w, line(T.abs(inner), 0.038, px).mul(inside)));
    out.z.assign(T.max(out.z, line(T.abs(inner.add(0.062)), pulse.mul(0.008).add(0.016), px).mul(inside)));
    const heart = rl.sub(pulse.mul(0.05).add(0.13)).toVar();
    const hearted = T.step(heart, 0).toVar();
    const beat = tri(rl.mul(19).sub(flow)).mul(2);
    out.x.assign(T.mix(out.x, T.floor(rl.mul(19).sub(flow)).mul(0.19).add(seed), hearted));
    out.y.assign(T.mix(out.y, beat.mul(0.65).add(0.35), hearted));
    out.w.assign(T.mix(out.w, T.step(rl, 0.035), hearted));
    out.z.assign(T.max(T.mix(out.z, 0, hearted), line(T.abs(heart), 0.018, px)));
    return out;
  };

  return { p: warped, px: warpedPx, frame };
}
