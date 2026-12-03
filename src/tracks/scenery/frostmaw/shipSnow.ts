/**
 * Snow on the icebreaker's weather deck, in the ship's own frame: the plan of what it banks against (given to the paint, which
 * lays soft drifts there and keeps the walkways trodden clear) and a few shallow modelled wedges so the deepest drifts have
 * thickness: on the windward face of the breakwater, the hatch coamings, the reactor plinth and the deckhouse, and along the
 * forecastle bulwarks.
 */
import type { Hull } from './shipHull';
import type { HousePlan } from './shipHouse';
import { COAT, type DeckBank, type DeckRidge } from './shipPaint';
import { add, lerp3, mul, norm, type V, type Yard } from './shipYard';

export interface SnowPlan {
  banks: DeckBank[];
  ridges: DeckRidge[];
}

export function snowPlan(hull: Hull, plan: HousePlan, big: boolean): SnowPlan {
  const L = hull.L;
  const [z0, z1, w] = plan.blocks[0]!;
  const banks: DeckBank[] = [{ x: 0, z: (z0 + z1) / 2, hx: w, hz: (z1 - z0) / 2 }];
  const ridges: DeckRidge[] = [];
  if (big) {
    banks.push(
      { x: 0, z: -0.016 * L, hx: 6.1, hz: 6.25 }, // the reactor plinth
      { x: 0, z: -0.222 * L, hx: 3.2, hz: 3.2 },
      { x: 0, z: -0.122 * L, hx: 3.2, hz: 3 },
      { x: 4.9, z: -0.17 * L, hx: 0.75, hz: 0.75, mirror: true }, // crane pedestals
      { x: 1.5, z: -0.382 * L, hx: 0.9, hz: 0.75, mirror: true }, // the windlass
      { x: 0, z: -0.347 * L, hx: 0.75, hz: 0.65 },
      { x: 0, z: 0.385 * L, hx: 2.1, hz: 1.25 },
    );
    ridges.push({ x0: 0, z0: -0.29 * L, x1: hull.deckHalf(-0.268 * L) - 0.7, z1: -0.268 * L, mirror: true });
  } else {
    banks.push(
      { x: 0, z: -0.022 * L, hx: 3.15, hz: 2.75 }, // the laboratory
      { x: 0, z: -0.19 * L, hx: 2, hz: 2.2 },
      { x: 3.15, z: -0.12 * L, hx: 0.5, hz: 0.5 },
      { x: 0.98, z: -0.382 * L, hx: 0.65, hz: 0.55, mirror: true },
    );
    ridges.push({ x0: 0, z0: -0.29 * L, x1: hull.deckHalf(-0.268 * L) - 0.7, z1: -0.268 * L, mirror: true });
  }
  return { banks, ridges };
}

/** A wedge of drifted snow against the line a-b, spreading `reach` metres out along `out`, `high` metres at the wall. */
function wedge(y: Yard, a: V, b: V, out: V, high: number, reach: number): void {
  const n = y.tier === 2 ? 7 : 4;
  const dir = norm(out);
  const rows: V[][] = [[], [], [], []];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = lerp3(a, b, t);
    const env = Math.pow(Math.max(0, Math.sin(Math.PI * (0.04 + t * 0.92))), 0.45) * (0.5 + y.rnd() * 0.62);
    const run = reach * (0.75 + y.rnd() * 0.55);
    rows[0]!.push(add(p, [0, high * env * (0.85 + y.rnd() * 0.3), 0]));
    rows[1]!.push(add(add(p, mul(dir, run * (0.22 + y.rnd() * 0.18) * env)), [0, high * env * (0.56 + y.rnd() * 0.34), 0]));
    rows[2]!.push(add(add(p, mul(dir, run * (0.54 + y.rnd() * 0.26) * env)), [0, high * env * (0.14 + y.rnd() * 0.2), 0]));
    rows[3]!.push(add(add(p, mul(dir, run * (0.3 + 0.7 * env))), [0, -0.05, 0]));
  }
  y.sheet('fit', COAT.snow, rows);
}

export function buildDrifts(y: Yard, hull: Hull, plan: HousePlan, big: boolean): void {
  if (y.tier === 0) return;
  const L = hull.L;
  const k = big ? 1 : 0.65;
  /** The deck surface (cambered) at ship x, z. */
  const on = (x: number, z: number): V => {
    const f = Math.min(1, Math.abs(x) / Math.max(0.5, hull.deckHalf(z)));
    return [x, hull.sheer(z) + 0.16 * (1 - f * f), z];
  };
  // along the inside of the forecastle bulwark, in broken lengths
  const runs: ReadonlyArray<readonly [number, number]> = [[-0.455, -0.415], [-0.402, -0.356], [-0.34, -0.296]];
  for (const side of [-1, 1]) {
    for (const [a, b] of runs) {
      const za = a * L; const zb = b * L;
      const xa = side * (hull.deckHalf(za) - 0.3); const xb = side * (hull.deckHalf(zb) - 0.3);
      const out: V = [-side * (zb - za), 0, side * (xb - xa)];
      wedge(y, on(xa, za), on(xb, zb), out, 0.44 * k, 0.95 * k);
    }
    // the breakwater's windward face
    const x = side * (hull.deckHalf(-0.268 * L) - 0.9);
    const out: V = [side * 0.022 * L, 0, -Math.abs(x)];
    wedge(y, on(side * 0.25, -0.2905 * L), on(x, -0.2688 * L), out, 0.46 * k, 1.35 * k);
    // the after bulwark
    const za = 0.44 * L; const zb = 0.48 * L;
    const xa = side * (hull.deckHalf(za) - 0.3); const xb = side * (hull.deckHalf(zb) - 0.3);
    wedge(y, on(xa, za), on(xb, zb), [-side, 0, -0.2], 0.4 * k, 0.8 * k);
  }
  // against the windward faces of the hatches, the casing and the deckhouse
  const face = (z: number, from: number, to: number, high: number, reach: number): void => {
    wedge(y, on(from, z), on(to, z), [0, 0, -1], high * 0.78, reach);
  };
  if (big) {
    face(-0.222 * L - 3.2, -3.1, 2.4, 0.55, 1.25);
    face(-0.122 * L - 3.0, -1.2, 3.1, 0.45, 1.0);
    face(-0.016 * L - 6.3, -3.9, 3.9, 0.52, 1.3);
    const [z0, , w] = plan.blocks[0]!;
    face(z0, -w + 0.9, -2.7, 0.6, 1.15);
    face(z0, 2.7, w - 0.9, 0.72, 1.2);
    face(-0.382 * L - 0.75, -2.3, -0.5, 0.36, 0.8);
  } else {
    face(-0.19 * L - 2.2, -1.9, 1.5, 0.34, 0.8);
    face(-0.022 * L - 2.75, -2.9, 2.9, 0.36, 0.85);
    const [z0, , w] = plan.blocks[0]!;
    face(z0, -w + 0.8, w - 0.8, 0.4, 0.8);
  }
}
