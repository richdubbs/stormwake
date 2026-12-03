/**
 * What gives the icebreaker her scale, in the ship's own frame: the ice-patrol helicopter tied down on the pad, a few hands in
 * parkas about the decks, and the lifebuoys in their racks on the deckhouse walls.
 */
import type { Hull } from './shipHull';
import type { HousePlan } from './shipHouse';
import { COAT, type Coat } from './shipPaint';
import { GLOW, add, norm, type V, type Yard } from './shipYard';

/** One hand in a parka, standing on (x, at, z) and facing `yaw`. */
function hand(y: Yard, x: number, at: number, z: number, yaw: number, parka: Coat): void {
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const p = (lx: number, ly: number, lz: number): V => [x + c * lx + s * lz, at + ly, z - s * lx + c * lz];
  for (const e of [-1, 1]) {
    y.strut('trim', COAT.black, p(e * 0.15, 0, 0), p(e * 0.11, 0.86, 0), 0.1, 0.12, 5);
    y.strut('trim', parka, p(e * 0.3, 1.38, 0), p(e * 0.4, 0.86, e * 0.08), 0.09, 0.07, 4, 'bottom');
  }
  y.strut('trim', parka, p(0, 0.8, 0), p(0, 1.46, 0), 0.25, 0.28, 7, 'top');
  y.strut('trim', COAT.mark, p(0, 1.06, 0), p(0, 1.14, 0), 0.285, 0.29, 7);
  const head = p(0, 1.63, 0.02);
  y.sphere('trim', parka, head[0], head[1], head[2], 0.165, 0.18, 0.175, 6, 4);
  const face = p(0, 1.61, -0.12);
  y.sphere('trim', COAT.wood, face[0], face[1], face[2], 0.095, 0.1, 0.07, 5, 3);
  // fur ruff and pack
  y.torus('trim', COAT.rime, p(0, 1.615, -0.12), [-s, 0, -c], 0.12, 0.032, 7, 3);
  const pack = p(0, 1.18, 0.29);
  y.box('trim', COAT.dark, pack[0], pack[1], pack[2], 0.32, 0.38, 0.18, yaw);
}

/** A ringed lifebuoy flat on a wall facing +-x. */
function lifebuoy(y: Yard, c: V, side: number): void {
  const n: V = [side, 0, 0];
  y.panel('trim', COAT.dark, add(c, [side * 0.03, 0, 0]), n, 0.86, 0.86);
  y.torus('trim', COAT.orange, add(c, [side * 0.12, 0, 0]), n, 0.29, 0.085, y.seg(12, 8), 4);
  for (const [dy, dz] of [[0.29, 0], [-0.29, 0], [0, 0.29], [0, -0.29]] as const) {
    y.box('trim', COAT.mark, c[0] + side * 0.2, c[1] + dy, c[2] + dz, 0.06, dy === 0 ? 0.16 : 0.1, dy === 0 ? 0.1 : 0.16);
  }
}

/** The ice-patrol helicopter, nose at `yaw` from the bow, blades spread and tied down. */
function helicopter(y: Yard, x: number, deck: number, z: number, yaw: number): void {
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  const p = (lx: number, ly: number, lz: number): V => [x + c * lx + s * lz, deck + ly, z - s * lx + c * lz];
  const seg = y.seg(14, 8);
  // [station along (nose negative), half width, half height, height of the middle]
  const body: ReadonlyArray<readonly [number, number, number, number]> = [
    [-3.05, 0.06, 0.06, 1.18], [-2.85, 0.48, 0.42, 1.2], [-2.35, 0.82, 0.72, 1.34], [-1.55, 0.98, 0.9, 1.48], [-0.4, 1.02, 0.94, 1.52],
    [0.75, 1.0, 0.92, 1.52], [1.45, 0.82, 0.78, 1.6], [2.1, 0.46, 0.48, 1.84],
  ];
  const ring = ([along, w, h, mid]: readonly [number, number, number, number], from = 0, to = 1, grow = 1, n = seg): V[] =>
    Array.from({ length: n + (to - from < 1 ? 1 : 0) }, (_, i): V => {
      const a = (from + ((to - from) * i) / n) * Math.PI * 2;
      const ca = Math.cos(a); const sa = Math.sin(a);
      const px = Math.sign(ca) * Math.pow(Math.abs(ca), 0.74);
      const py = Math.sign(sa) * Math.pow(Math.abs(sa), 0.74);
      return p(px * w * grow, mid + py * h * grow, along);
    });
  y.sheet('shell', COAT.orange, body.map((r) => ring(r)), true);
  // the glazed nose and the cabin windows
  y.sheet('fit', COAT.glass, [body[1]!, body[2]!, body[3]!].map((r) => ring(r, 0.04, 0.46, 1.025, 8)));
  for (const f of [0.15, 0.25, 0.35]) y.strut('fit', COAT.dark, ring(body[1]!, f, f, 1.04, 1)[0]!, ring(body[3]!, f, f, 1.04, 1)[0]!, 0.035, 0.035, 4);
  for (const side of [-1, 1]) {
    for (const dz of [-0.7, 0.05, 0.8]) y.panel('fit', COAT.glass, p(side * 1.035, 1.78, dz), norm([side * c, 0.12, -side * s]), 0.46, 0.38);
    y.bar('fit', COAT.mark, p(side * 1.04, 1.3, -1.6), p(side * 1.03, 1.3, 1.1), 0.05, 0.16);
    // main wheels on their sponsons, and the legs
    y.strut('fit', COAT.dark, p(side * 0.7, 0.95, 0.75), p(side * 1.38, 0.32, 0.85), 0.08, 0.07, 5);
    y.torus('fit', COAT.rubber, p(side * 1.45, 0.3, 0.85), [c, 0, -s], 0.2, 0.1, y.seg(12, 7), 5);
    y.strut('fit', COAT.orange, p(side * 0.92, 0.88, -0.35), p(side * 0.92, 0.9, 1.35), 0.26, 0.2, 7, 'both');
    // the tie-downs
    y.wire(p(side * 0.96, 1.1, 1.1), p(side * 2.2, 0.03, 1.9), 0.025, 0, COAT.grey);
    y.wire(p(side * 0.85, 1.1, -1.6), p(side * 2.0, 0.03, -2.6), 0.025, 0, COAT.grey);
  }
  y.strut('fit', COAT.dark, p(0, 0.75, -2.15), p(0, 0.3, -2.2), 0.07, 0.06, 5);
  y.torus('fit', COAT.rubber, p(0, 0.28, -2.2), [c, 0, -s], 0.18, 0.09, y.seg(12, 7), 5);
  // the engine deck, its intakes and the exhaust
  const cowl: ReadonlyArray<readonly [number, number, number, number]> = [[-1.35, 0.3, 0.1, 2.38], [-0.95, 0.62, 0.34, 2.5], [0.4, 0.66, 0.38, 2.52], [1.4, 0.42, 0.28, 2.42], [1.95, 0.16, 0.14, 2.25]];
  y.sheet('shell', COAT.white, cowl.map((r) => ring(r)), true);
  for (const side of [-1, 1]) {
    y.strut('fit', COAT.dark, p(side * 0.36, 2.58, -1.38), p(side * 0.38, 2.58, -0.86), 0.2, 0.22, 8, 'bottom');
    y.strut('fit', COAT.dark, p(side * 0.45, 2.5, 1.1), p(side * 0.66, 2.55, 1.65), 0.15, 0.18, 7, 'top');
  }
  // the tail boom, stabiliser, fin and tail rotor
  y.strut('shell', COAT.orange, p(0, 1.9, 1.85), p(0, 2.18, 5.15), 0.42, 0.16, y.seg(10, 6), 'top');
  y.bar('shell', COAT.orange, p(-1.15, 2.1, 4.25), p(1.15, 2.1, 4.25), 0.42, 0.07);
  y.faces('shell', COAT.orange, [p(0, 2.2, 4.7), p(0, 2.2, 5.35), p(0, 3.55, 5.7), p(0, 2.2, 4.7), p(0, 3.55, 5.7), p(0, 3.55, 5.32)]);
  y.bar('fit', COAT.mark, p(0.02, 3.0, 5.05), p(0.02, 3.0, 5.52), 0.03, 0.18);
  const hub: V = p(0.2, 2.72, 5.28);
  for (const a of [0.5, 2.07]) {
    y.bar('fit', COAT.black, add(hub, [c * 0.02, Math.sin(a) * 0.82, Math.cos(a) * 0.82]), add(hub, [c * 0.02, -Math.sin(a) * 0.82, -Math.cos(a) * 0.82]), 0.04, 0.13);
  }
  y.strut('fit', COAT.grey, p(0.02, 2.72, 5.28), p(0.3, 2.72, 5.28), 0.1, 0.08, 6, 'top');
  // the main rotor: mast, hub and four drooping blades
  y.strut('fit', COAT.dark, p(0, 2.82, -0.05), p(0, 3.3, -0.05), 0.17, 0.13, 7, 'top');
  y.strut('fit', COAT.grey, p(0, 3.22, -0.05), p(0, 3.38, -0.05), 0.34, 0.3, 9, 'both');
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2 + 0.12;
    const at = (d: number, h: number): V => p(Math.sin(a) * d, h, -0.05 + Math.cos(a) * d);
    y.bar('fit', COAT.dark, at(0.25, 3.31), at(0.9, 3.33), 0.14, 0.08);
    y.bar('shell', COAT.black, at(0.9, 3.33), at(3.2, 3.24), 0.34, 0.06);
    y.bar('shell', COAT.black, at(3.2, 3.24), at(4.7, 3.0), 0.32, 0.05);
    y.bar('shell', COAT.yellow, at(4.7, 3.0), at(5.15, 2.91), 0.32, 0.05);
  }
  y.lamp(GLOW.amber, p(0, 3.5, -0.05), 0.09);
  y.lamp(GLOW.amber, p(0, 3.66, 5.55), 0.09);
}

export function buildLife(y: Yard, hull: Hull, plan: HousePlan, big: boolean): void {
  if (y.tier === 0) return;
  const L = hull.L;
  const D = hull.D;
  const H = plan.level;
  const deckAt = (z: number): number => hull.sheer(z) + 0.12;
  // lifebuoys on the deckhouse walls
  const [a0, , w0] = plan.blocks[0]!;
  const [, a1, w1] = plan.blocks[1]!;
  for (const side of y.tier === 2 ? [-1, 1] : []) {
    lifebuoy(y, [side * (w0 + 0.02), D + 1.45, a0 + 2.2], side);
    lifebuoy(y, [side * (w1 + 0.02), D + H + 1.6, a1 - 2.4], side);
  }
  if (!big) {
    if (y.tier === 2) {
      hand(y, -2.1, deckAt(-0.3 * L), -0.3 * L, 1.2, COAT.orange);
      hand(y, -3.9, deckAt(0.33 * L), 0.33 * L, -1.4, COAT.yellow);
    }
    return;
  }
  const top = D + H + 0.78;
  helicopter(y, -0.5, top, 0.405 * L, 0.34);
  if (y.tier < 2) return;
  hand(y, -3.7, top, 0.37 * L, -0.9, COAT.yellow);
  hand(y, 4.9, top, 0.352 * L, 2.4, COAT.orange);
  hand(y, -2.7, deckAt(-0.375 * L) - 0.04, -0.373 * L, 0.7, COAT.orange);
  hand(y, 3.0, deckAt(-0.397 * L) - 0.05, -0.395 * L, 2.6, COAT.yellow);
  hand(y, -6.0, deckAt(0.052 * L) - 0.16, 0.052 * L, 0.2, COAT.yellow);
  // two on the port bridge wing, watching the ice
  const b = plan.bridge;
  const wingDeck = D + plan.blocks.length * H + 0.17 + 0.06;
  hand(y, -(b.half + 0.75), wingDeck, b.front + b.half * 0.28 + 0.75, 0.15, COAT.orange);
}
