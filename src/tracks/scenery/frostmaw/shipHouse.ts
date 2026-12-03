/**
 * The icebreaker's superstructure, in the ship's own frame: stepped accommodation decks with rows of framed lit windows, doors,
 * stairs and rails; the angled bridge with its raked glazing, open wings, wing cabins and searchlights; the tripod mainmast with
 * its platforms, radar scanners, radome, yard, whips and stays; and the raked oval funnel with bands, walkway, louvres, ladder,
 * exhaust pipes and (on the nuclear ship) the trefoil.
 */
import type { Hull } from './shipHull';
import { COAT, type Coat } from './shipPaint';
import { GLOW, add, faceBasis, lerp3, mul, norm, cross, sub, type V, type Yard } from './shipYard';

export interface HousePlan {
  /** Deck height of one accommodation level. */
  level: number;
  /** [front z, aft z, half width] of each stacked block, bottom first. */
  blocks: ReadonlyArray<readonly [number, number, number]>;
  bridge: { front: number; aft: number; half: number; height: number; wingTip: number };
  funnel: { z: number; height: number; rx: number; rz: number; rake: number };
  mast: { first: number; second: number; top: number };
}

export function housePlan(hull: Hull, big: boolean): HousePlan {
  const L = hull.L;
  const w = hull.Bd;
  if (big) {
    return {
      level: 2.9,
      blocks: [[0.075 * L, 0.312 * L, w - 1.55], [0.084 * L, 0.292 * L, w - 2.25], [0.092 * L, 0.188 * L, w - 2.8]],
      bridge: { front: 0.083 * L, aft: 0.158 * L, half: w - 2.25, height: 3.15, wingTip: hull.beam / 2 - 0.14 },
      funnel: { z: 0.244 * L, height: 10, rx: 2.55, rz: 3.4, rake: 1.35 },
      mast: { first: 5.4, second: 10, top: 15.4 },
    };
  }
  return {
    level: 2.5,
    blocks: [[0.062 * L, 0.3 * L, w - 1.1], [0.078 * L, 0.262 * L, w - 1.65]],
    bridge: { front: 0.072 * L, aft: 0.152 * L, half: w - 1.5, height: 2.7, wingTip: hull.beam / 2 - 0.2 },
    funnel: { z: 0.218 * L, height: 5.6, rx: 1.45, rz: 2.05, rake: 0.7 },
    mast: { first: 3.4, second: 6.2, top: 9.6 },
  };
}

export interface HouseResult {
  /** Searchlight lens positions on the two bridge wings (port first), ship-local. */
  wings: V[];
  funnelTop: V;
  mastTop: V;
  /** Where the main radar scanner turns. */
  radar: V;
  /** Mast head for the stays. */
  yard: V;
  bridgeRoof: number;
}

type Outline = Array<[number, number]>;

function outline(z0: number, z1: number, w: number, front: number, aft: number): Outline {
  return [[-w + front, z0], [w - front, z0], [w, z0 + front], [w, z1 - aft], [w - aft, z1], [-w + aft, z1], [-w, z1 - aft], [-w, z0 + front]];
}

const ringOf = (o: Outline, at: number): V[] => o.map(([x, z]) => [x, at, z]);

function windowGlow(y: Yard): Coat | null {
  const r = y.rnd();
  return r < 0.6 ? GLOW.cabin : r < 0.76 ? GLOW.work : r < 0.86 ? GLOW.dim : null;
}

function door(y: Yard, c: V, n: V): void {
  y.panel('fit', COAT.dark, add(c, mul(n, 0.04)), n, 1.15, 2.2);
  y.panel('fit', COAT.red, add(c, mul(n, 0.07)), n, 0.9, 1.98);
  y.litDisc(GLOW.dim, add(add(c, [0, 0.45, 0]), mul(n, 0.09)), n, 0.17, 6);
  y.lamp(GLOW.amber, add(add(c, [0, 1.32, 0]), mul(n, 0.2)), 0.09);
  y.bar('fit', COAT.grey, add(add(c, [0, 1.18, 0]), mul(n, 0.02)), add(add(c, [0, 1.18, 0]), mul(n, 0.42)), 1.3, 0.07);
}

/** A flight of stairs from a to b (a is the foot), `wide` across the ship's x. */
export function stair(y: Yard, a: V, b: V, wide: number): void {
  const n = y.tier === 2 ? 9 : 4;
  for (const s of [-1, 1]) {
    y.bar('fit', COAT.dark, [a[0] + (s * wide) / 2, a[1], a[2]], [b[0] + (s * wide) / 2, b[1], b[2]], 0.08, 0.24);
    y.strut('fit', COAT.grey, [a[0] + (s * wide) / 2, a[1] + 1.05, a[2]], [b[0] + (s * wide) / 2, b[1] + 1.05, b[2]], 0.045, 0.045, 3);
    y.strut('fit', COAT.grey, [a[0] + (s * wide) / 2, a[1], a[2]], [a[0] + (s * wide) / 2, a[1] + 1.05, a[2]], 0.045, 0.045, 3);
    y.strut('fit', COAT.grey, [b[0] + (s * wide) / 2, b[1], b[2]], [b[0] + (s * wide) / 2, b[1] + 1.05, b[2]], 0.045, 0.045, 3);
  }
  for (let i = 1; i <= n; i++) {
    const p = lerp3(a, b, i / (n + 1));
    y.box('fit', COAT.grey, p[0], p[1], p[2], wide, 0.06, 0.3);
  }
}

function accommodation(y: Yard, hull: Hull, plan: HousePlan): void {
  const D = hull.D;
  const H = plan.level;
  const sp = y.tier === 2 ? 1.62 : y.tier === 1 ? 2.5 : 3.4;
  plan.blocks.forEach(([z0, z1, w], k) => {
    const y0 = D + k * H + (k === 0 ? 0 : 0.17);
    const y1 = D + (k + 1) * H;
    const cf = 1.0; const ca = 0.45;
    y.prism('shell', COAT.white, outline(z0, z1, w, cf, ca), y0, y1);
    // the deck above, proud of the walls: its lip casts the line that separates the levels
    const lip = outline(z0 - 0.34, z1 + 0.34, w + 0.34, cf + 0.1, ca + 0.1);
    y.prism('shell', COAT.white, lip, y1, y1 + 0.17);
    y.prism('fit', COAT.red, outline(z0 - 0.04, z1 + 0.04, w + 0.04, cf, ca), y0 + 0.02, y0 + 0.2);
    const sill = y0 + 1.52;
    for (const side of [-1, 1]) {
      let i = 0;
      for (let z = z0 + cf + 0.75; z <= z1 - ca - 0.65; z += sp, i++) {
        if ((i + k) % 6 === 4) door(y, [side * w, y0 + 1.1, z], [side, 0, 0]);
        else y.window([side * w, sill, z], [side, 0, 0], 0.74, 0.82, windowGlow(y));
      }
      // chamfer windows
      y.window([side * (w - cf / 2), sill, z0 + cf / 2], norm([side, 0, -1]), 0.66, 0.82, windowGlow(y));
      // icicles under the lip
      y.icicles([side * (w + 0.32), y1, z0 + cf], [side * (w + 0.32), y1, z1 - ca], 0.36, 0.55, 0.7);
    }
    const front = w - cf - 0.55;
    const n = Math.max(2, Math.round((front * 2) / (sp * 0.92)) + 1);
    for (let i = 0; i < n; i++) y.window([-front + (i / (n - 1)) * front * 2, sill, z0], [0, 0, -1], 0.7, 0.82, windowGlow(y));
    if (k > 0) {
      for (let x = -w + 1.3; x <= w - 1.3; x += sp * 1.5) y.window([x, sill, z1], [0, 0, 1], 0.7, 0.8, windowGlow(y));
    }
    y.icicles([-w + cf, y1, z0 - 0.32], [w - cf, y1, z0 - 0.32], 0.34, 0.5, 0.65);
    y.rail(ringOf(outline(z0 - 0.24, z1 + 0.24, w + 0.24, cf, ca), y1 + 0.17), { closed: true });
  });
  // stairs up the sides, forward of the boats
  const [z0, , w0] = plan.blocks[0]!;
  for (const side of [-1, 1]) {
    stair(y, [side * (w0 + 0.62), D + 0.05, z0 + 6.6], [side * (w0 + 0.62), D + H + 0.17, z0 + 3.4], 0.72);
  }
  // pipe runs, vent louvres and lockers along the lowest walls
  if (y.tier === 2) {
    const [a, b, w] = plan.blocks[0]!;
    for (const side of [-1, 1]) {
      y.strut('fit', COAT.grey, [side * (w + 0.12), D + 0.5, a + 1.4], [side * (w + 0.12), D + 0.5, b - 1], 0.09, 0.09, 5);
      y.strut('fit', COAT.red, [side * (w + 0.12), D + 2.55, a + 1.4], [side * (w + 0.12), D + 2.55, b - 1], 0.07, 0.07, 4);
      for (let z = a + 9; z < b - 2; z += 6.4) {
        y.box('fit', COAT.grey, side * (w + 0.36), D + 0.62, z, 0.6, 1.1, 1.3);
        y.box('fit', COAT.dark, side * (w + 0.68), D + 0.62, z, 0.05, 0.75, 0.95);
      }
    }
  }
}

/** The raked bridge on the top block, with its glazing, wings and searchlights. */
function bridge(y: Yard, hull: Hull, plan: HousePlan, aims: ReadonlyArray<V>): { wings: V[]; roof: number } {
  const b = plan.bridge;
  const y0 = hull.D + plan.blocks.length * plan.level + 0.17;
  const y1 = y0 + b.height;
  const rake = b.height * 0.34;
  const c = b.half * 0.28;
  const w = b.half;
  const foot: Outline = [[-w + c, b.front], [w - c, b.front], [w, b.front + c], [w, b.aft], [-w, b.aft], [-w, b.front + c]];
  const head: Outline = [[-w + c - 0.16, b.front - rake], [w - c + 0.16, b.front - rake], [w + 0.22, b.front + c - rake],
    [w + 0.22, b.aft], [-w - 0.22, b.aft], [-w - 0.22, b.front + c - rake]];
  y.prism('shell', COAT.white, outline(b.front - 0.25, b.aft + 0.5, w + 0.38, c, 0.4), y0 - 0.17, y0 + 0.02);
  const lo = ringOf(foot, y0);
  const hi = ringOf(head, y1);
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    const bl = lo[j]!; const br = lo[i]!; const tr = hi[i]!; const tl = hi[j]!;
    y.quad('shell', COAT.white, bl, br, tr, tl);
    if (i === 3) continue; // the aft wall carries its own windows below
    const n = norm(cross(sub(br, bl), sub(tl, bl)));
    const at = (s: number, t: number, off: number): V => add(lerp3(lerp3(bl, br, s), lerp3(tl, tr, s), t), mul(n, off));
    // sides are glazed on their forward part only
    const s0 = i === 2 ? 0.48 : 0.02;
    const s1 = i === 4 ? 0.52 : 0.98;
    const t0 = 0.36; const t1 = 0.8;
    y.quad('fit', COAT.dark, at(s0, t0 - 0.05, 0.035), at(s1, t0 - 0.05, 0.035), at(s1, t1 + 0.05, 0.035), at(s0, t1 + 0.05, 0.035));
    const len = Math.hypot(br[0] - bl[0], br[2] - bl[2]) * (s1 - s0);
    const panes = Math.max(1, Math.round(len / (y.tier === 2 ? 1.02 : 1.9)));
    for (let k = 0; k < panes; k++) {
      const a = s0 + ((k + 0.07) / panes) * (s1 - s0);
      const d = s0 + ((k + 0.93) / panes) * (s1 - s0);
      const glow = y.rnd() < 0.78 ? GLOW.bridge : GLOW.dim;
      const q =[at(a, t0, 0.07), at(d, t0, 0.07), at(d, t1, 0.07), at(a, t1, 0.07)] as const;
      const mid = mul(add(add(q[0], q[1]), add(q[2], q[3])), 0.25);
      y.litPanel(glow, mid, n, Math.hypot(q[1][0] - q[0][0], q[1][2] - q[0][2]), Math.hypot(q[3][1] - q[0][1], q[3][2] - q[0][2]));
    }
    // a sunshade above the glass
    y.bar('fit', COAT.white, at(s0, t1 + 0.1, 0.18), at(s1, t1 + 0.1, 0.18), 0.4, 0.1);
  }
  for (let x = -w + 1.1; x <= w - 1.1; x += 2.1) y.window([x, y0 + 1.55, b.aft], [0, 0, 1], 0.8, 0.85, windowGlow(y));
  // the roof, overhanging as a visor
  const roof = outline(b.front - rake - 0.45, b.aft + 0.35, w + 0.55, c + 0.1, 0.35);
  y.prism('shell', COAT.white, roof, y1, y1 + 0.24);
  y.prism('fit', COAT.red, outline(b.front - rake - 0.47, b.aft + 0.37, w + 0.57, c + 0.1, 0.35), y1 + 0.06, y1 + 0.18);
  y.icicles([-w + c, y1, b.front - rake - 0.43], [w - c, y1, b.front - rake - 0.43], 0.3, 0.45, 0.8);
  y.rail(ringOf(outline(b.front - rake - 0.35, b.aft + 0.25, w + 0.45, c, 0.3), y1 + 0.24), { closed: true });

  const wings: V[] = [];
  const zw = b.front + c - 0.4;
  const deep = hull.D < 8 ? 2.4 : 3.3;
  [-1, 1].forEach((side, k) => {
    const inner = w + 0.05;
    const tip = b.wingTip;
    const mid = (inner + tip) / 2;
    y.box('shell', COAT.white, side * mid, y0 - 0.05, zw + deep / 2, tip - inner, 0.22, deep);
    y.box('shell', COAT.white, side * mid, y0 + 0.62, zw + 0.06, tip - inner, 1.12, 0.12);
    y.box('fit', COAT.white, side * mid, y0 + 0.62, zw + deep - 0.06, tip - inner, 1.12, 0.12);
    y.box('fit', COAT.dark, side * mid, y0 + 1.22, zw + 0.06, tip - inner + 0.04, 0.09, 0.22);
    // the wing cabin at the tip
    const cw = Math.min(1.5, tip - inner - 0.3);
    const cx = side * (tip - cw / 2);
    const ch = 2.25;
    y.box('shell', COAT.white, cx, y0 + ch / 2, zw + deep / 2, cw, ch, deep - 0.18);
    y.box('shell', COAT.red, cx, y0 + ch + 0.09, zw + deep / 2, cw + 0.14, 0.18, deep + 0.1);
    y.window([cx, y0 + 1.5, zw + 0.09], [0, 0, -1], cw - 0.34, 0.8, GLOW.bridge);
    y.window([side * tip, y0 + 1.5, zw + deep / 2], [side, 0, 0], deep - 0.8, 0.8, GLOW.bridge, false);
    y.window([cx, y0 + 1.5, zw + deep - 0.09], [0, 0, 1], cw - 0.34, 0.8, GLOW.dim);
    // knee braces under the wing
    for (const dz of [0.35, deep - 0.35]) {
      y.strut('fit', COAT.white, [side * (tip - 0.35), y0 - 0.15, zw + dz], [side * (inner - 0.25), y0 - 2.3, zw + dz], 0.13, 0.13, 5);
    }
    y.icicles([side * inner, y0 - 0.17, zw + 0.05], [side * tip, y0 - 0.17, zw + 0.05], 0.26, 0.7, 0.85);
    y.lamp(side < 0 ? GLOW.port : GLOW.starboard, [side * (tip - 0.03), y0 + 1.05, zw - 0.03], 0.15);

    // the searchlight on the cabin roof, trained on its target
    const seat: V = [cx, y0 + ch + 0.18, zw + 0.75];
    const aim = aims[k] ?? [side * 30, 0, -120];
    const pivot: V = [seat[0], seat[1] + 0.85, seat[2]];
    const dir = norm(sub(aim, pivot));
    const r = hull.D < 8 ? 0.36 : 0.52;
    y.cyl('fit', COAT.dark, seat[0], seat[1], seat[2], 0.2, 0.15, 0.45, 8);
    const { r: across } = faceBasis(dir);
    for (const s of [-1, 1]) y.bar('fit', COAT.dark, add([seat[0], seat[1] + 0.42, seat[2]], mul(across, s * (r + 0.1))), add(pivot, mul(across, s * (r + 0.1))), 0.12, 0.2);
    y.bar('fit', COAT.dark, add([seat[0], seat[1] + 0.42, seat[2]], mul(across, -r - 0.1)), add([seat[0], seat[1] + 0.42, seat[2]], mul(across, r + 0.1)), 0.16, 0.12);
    y.strut('fit', COAT.grey, sub(pivot, mul(dir, 0.42)), add(pivot, mul(dir, 0.4)), r * 0.72, r, y.seg(14, 8), 'bottom');
    y.ring('fit', COAT.black, add(pivot, mul(dir, 0.41)), dir, r * 0.86, r * 1.08, y.seg(14, 8));
    y.litDisc(GLOW.lamp, add(pivot, mul(dir, 0.405)), dir, r * 0.86, y.seg(14, 8));
    wings.push(add(pivot, mul(dir, 0.48)));
  });
  return { wings, roof: y1 + 0.24 };
}

function mast(y: Yard, hull: Hull, plan: HousePlan, roof: number): { top: V; radar: V; yard: V } {
  const b = plan.bridge;
  const k = hull.D < 8 ? 0.65 : 1;
  const z = (b.front + b.aft) / 2 + 0.9 * k;
  const h1 = roof + plan.mast.first;
  const h2 = roof + plan.mast.second;
  const top = roof + plan.mast.top;
  const seg = y.seg(7, 4);
  const feet: V[] = [[-2.1 * k, roof, z - 1.2 * k], [2.1 * k, roof, z - 1.2 * k], [0, roof, z + 2.6 * k]];
  const heads: V[] = [[-0.34 * k, h1, z - 0.2], [0.34 * k, h1, z - 0.2], [0, h1, z + 0.4 * k]];
  feet.forEach((f, i) => y.strut('shell', COAT.white, f, heads[i]!, 0.3 * k, 0.2 * k, seg));
  if (y.tier > 0) {
    for (const t of [0.34, 0.68]) {
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        y.strut('fit', COAT.grey, lerp3(feet[i]!, heads[i]!, t), lerp3(feet[j]!, heads[j]!, t), 0.07, 0.07, 4);
        y.strut('fit', COAT.grey, lerp3(feet[i]!, heads[i]!, t - 0.34), lerp3(feet[j]!, heads[j]!, t), 0.05, 0.05, 3);
      }
    }
  }
  const platform = (h: number, wide: number, long: number, at: number): void => {
    y.box('shell', COAT.grey, 0, h, at, wide, 0.2, long);
    y.rail([[-wide / 2, h + 0.1, at - long / 2], [wide / 2, h + 0.1, at - long / 2], [wide / 2, h + 0.1, at + long / 2], [-wide / 2, h + 0.1, at + long / 2]], { height: 0.8 * k, closed: true });
  };
  platform(h1, 4 * k, 3 * k, z + 0.15);
  y.strut('shell', COAT.white, [0, h1, z], [0, top, z + 0.35], 0.31 * k, 0.11, seg, 'top');
  platform(h2, 2.4 * k, 1.9 * k, z + 0.22);
  // scanners: the main one turns (the ship module places it), a second one above stands still
  const radar: V = [0, h1 + 1.25 * k, z - 1.05 * k];
  y.cyl('fit', COAT.dark, 0, h1 + 0.1, radar[2], 0.34 * k, 0.24 * k, 0.9 * k, 8);
  y.cyl('fit', COAT.dark, 0, h2 + 0.1, z - 0.3, 0.2, 0.16, 0.55, 6);
  y.box('fit', COAT.white, 0, h2 + 0.8, z - 0.3, 2.5 * k, 0.24, 0.34, 0.5);
  // the yard with its halyards and signal lamps
  const yardH = h1 + (h2 - h1) * 0.52;
  const arm = 4.3 * k;
  y.strut('shell', COAT.white, [-arm, yardH, z + 0.15], [arm, yardH, z + 0.15], 0.11 * k, 0.11 * k, 5, 'both');
  for (const s of [-1, 1]) {
    y.strut('fit', COAT.grey, [s * arm * 0.96, yardH, z + 0.15], [s * 0.15, yardH + 1.9 * k, z + 0.25], 0.04, 0.04, 3);
    y.lamp(GLOW.amber, [s * arm, yardH + 0.22, z + 0.15], 0.14);
    y.lamp(s < 0 ? GLOW.port : GLOW.starboard, [s * arm * 0.55, yardH - 0.24, z + 0.15], 0.1);
    y.strut('fit', COAT.white, [s * arm * 0.8, yardH, z + 0.15], [s * arm * 0.8, yardH + 1.9 * k, z + 0.15], 0.05, 0.015, 3);
    y.wire([s * arm * 0.94, yardH, z + 0.15], [s * (b.half + 0.3), roof + 0.9, b.aft], 0.025, 0.12);
    y.wire([s * arm * 0.55, yardH, z + 0.15], [s * (b.half * 0.7), roof + 0.9, b.aft + 0.2], 0.02, 0.1);
  }
  // a radome on its own bracket, and whips
  y.strut('fit', COAT.grey, [0, h1 + 2.1 * k, z + 0.2], [-2.35 * k, h1 + 2.5 * k, z + 0.5], 0.12 * k, 0.1 * k, 5);
  y.cyl('fit', COAT.grey, -2.35 * k, h1 + 2.45 * k, z + 0.5, 0.42 * k, 0.5 * k, 0.3 * k, 10);
  y.sphere('shell', COAT.white, -2.35 * k, h1 + 3.45 * k, z + 0.5, 0.86 * k, 0.95 * k, 0.86 * k, y.seg(14, 8), y.seg(9, 5));
  y.strut('fit', COAT.white, [0.9 * k, h2 + 0.1, z + 0.8 * k], [1.05 * k, h2 + 3.4 * k, z + 0.9 * k], 0.045, 0.012, 3);
  y.strut('fit', COAT.white, [-0.9 * k, h2 + 0.1, z + 0.8 * k], [-1.05 * k, h2 + 2.6 * k, z + 0.9 * k], 0.045, 0.012, 3);
  const head: V = [0, top + 0.3, z + 0.35];
  y.lamp(GLOW.amber, head, 0.42 * k + 0.08);
  y.strut('fit', COAT.grey, [0, top, z + 0.35], [0, top + 2.2 * k, z + 0.4], 0.04, 0.01, 3);
  // monkey island clutter: satellite domes, a compass platform, vents
  const dome = (x: number, dz: number, r: number): void => {
    y.cyl('fit', COAT.white, x, roof, dz, r * 0.5, r * 0.42, r * 0.9, 8);
    y.sphere('shell', COAT.white, x, roof + r * 1.65, dz, r, r * 1.06, r, y.seg(12, 7), y.seg(8, 5));
  };
  dome(b.half * 0.62, b.aft - 1.2 * k, 0.8 * k);
  dome(-b.half * 0.64, b.aft - 0.8 * k, 0.55 * k);
  y.cyl('fit', COAT.grey, 0, roof, b.front + 0.1, 0.28, 0.22, 1.1 * k, 8);
  y.sphere('fit', COAT.dark, 0, roof + 1.25 * k, b.front + 0.1, 0.26, 0.26, 0.26, 8, 5);
  for (const s of [-1, 1]) {
    y.box('fit', COAT.grey, s * 1.6 * k, roof + 0.3, b.front - 0.2, 0.8 * k, 0.6, 0.6);
    y.strut('fit', COAT.white, [s * (b.half + 0.1), roof, b.aft - 0.2], [s * (b.half + 0.35), roof + 4.4 * k, b.aft + 0.1], 0.05, 0.012, 3);
    y.floodlight([s * (b.half - 0.4), roof + 0.42, b.front - b.height * 0.34 + 0.1], [s * 0.2, -0.35, -1], 0.46);
  }
  return { top: head, radar, yard: [0, top - 0.3, z + 0.35] };
}

/** A filled annular sector on a surface facing n (angles in radians, counter-clockwise from the viewer's right). */
function sector(y: Yard, coat: Coat, c: V, n: V, r0: number, r1: number, a0: number, a1: number, seg: number): void {
  const { r, u } = faceBasis(n);
  const arc = (rad: number): V[] => Array.from({ length: seg + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / seg;
    return add(c, add(mul(r, Math.cos(a) * rad), mul(u, Math.sin(a) * rad)));
  });
  y.sheet('fit', coat, [arc(r0), arc(r1)], false, true);
}

/** The radiation trefoil on a yellow plate. */
export function trefoil(y: Yard, c: V, n: V, r: number): void {
  const seg = y.seg(22, 12);
  y.ring('fit', COAT.black, add(c, mul(n, 0.01)), n, r, r * 1.14, seg);
  y.ring('fit', COAT.yellow, add(c, mul(n, 0.015)), n, r * 0.02, r, seg);
  const face = add(c, mul(n, 0.04));
  for (let i = 0; i < 3; i++) {
    const mid = -Math.PI / 2 + (i * Math.PI * 2) / 3;
    sector(y, COAT.black, face, n, r * 0.3, r * 0.84, mid - Math.PI / 6, mid + Math.PI / 6, y.tier === 2 ? 5 : 3);
  }
  y.ring('fit', COAT.black, face, n, r * 0.015, r * 0.18, 10);
}

/** The research ship's funnel badge: a six-armed snow crystal on a blue disc, facing +-x. */
function snowflake(y: Yard, c: V, side: number, r: number): void {
  y.ring('fit', COAT.tarp, c, [side, 0, 0], r * 0.03, r * 1.12, y.seg(18, 10));
  y.ring('fit', COAT.mark, add(c, [side * 0.012, 0, 0]), [side, 0, 0], r * 1.02, r * 1.14, y.seg(18, 10));
  const at = (a: number, d: number): V => [c[0] + side * 0.05, c[1] + Math.sin(a) * d, c[2] + Math.cos(a) * d];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 2;
    y.bar('fit', COAT.mark, at(a, 0), at(a, r * 0.9), r * 0.13, r * 0.13);
    for (const s of [-1, 1]) y.bar('fit', COAT.mark, at(a, r * 0.52), add(at(a, r * 0.52), sub(at(a + s * 0.85, r * 0.3), at(0, 0))), r * 0.09, r * 0.09);
  }
}

function funnel(y: Yard, hull: Hull, plan: HousePlan, nuclear: boolean): V {
  const f = plan.funnel;
  const base = hull.D + 2 * plan.level + 0.17;
  const seg = y.seg(22, 12);
  const centre = (t: number): number => f.z + f.rake * t;
  const ring = (t: number, grow = 1): V[] => Array.from({ length: seg }, (_, i) => {
    const a = -(i / seg) * Math.PI * 2;
    const shrink = (1 - 0.14 * t) * grow;
    return [Math.cos(a) * f.rx * shrink, base + f.height * t, centre(t) + Math.sin(a) * f.rz * shrink];
  });
  const tube = (coat: Coat, rows: Array<readonly [number, number]>): void => y.sheet('shell', coat, rows.map(([t, g]) => ring(t, g)), true);
  tube(COAT.dark, [[0, 1.2], [0.09, 1.03]]);
  tube(COAT.red, [[0.09, 1], [0.34, 1], [0.58, 1]]);
  tube(COAT.white, [[0.58, 1.012], [0.69, 1.012]]);
  tube(COAT.red, [[0.69, 1], [0.84, 1]]);
  tube(COAT.black, [[0.84, 1.05], [1, 1.05]]);
  tube(COAT.black, [[1, 1.05], [1, 0.05]]);
  for (const t of [0.09, 0.345, 0.84, 1]) y.sheet('fit', COAT.grey, [ring(t - 0.006, 1.065), ring(t + 0.006, 1.065)], true);
  // the walkway under the cap
  y.sheet('shell', COAT.grey, [ring(0.815, 1.28), ring(0.815, 1.0)], true);
  const walk = ring(0.815, 1.24);
  y.rail(walk.filter((_, i) => i % 2 === 0), { height: 0.85, closed: true });
  // exhaust pipes raked aft out of the cap
  let high: V = [0, base + f.height, centre(1)];
  const pipes: Array<readonly [number, number, number, number]> = [[-0.42, -0.34, 0.2, 1.7], [0.42, -0.34, 0.2, 1.7], [-0.34, 0.28, 0.24, 2.35], [0.34, 0.28, 0.24, 2.35], [0, -0.02, 0.15, 1.2]];
  for (const [px, pz, r, len] of pipes) {
    const a: V = [px * f.rx, base + f.height - 0.1, centre(1) + pz * f.rz];
    const k = hull.D < 8 ? 0.65 : 1;
    const b: V = [a[0], a[1] + len * k, a[2] + len * 0.24 * k];
    y.strut('shell', COAT.black, a, b, r * f.rx * 0.78, r * f.rx * 0.7, y.seg(9, 6));
    y.ring('fit', COAT.grey, add(b, [0, 0.01, 0]), norm(sub(b, a)), r * f.rx * 0.5, r * f.rx * 0.8, y.seg(9, 6));
    if (b[1] > high[1]) high = [0, b[1] + 0.3, b[2]];
  }
  // louvres low on the flanks, a ladder up the after side, whistles on the front
  const k = hull.D < 8 ? 0.62 : 1;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const t = 0.12 + i * 0.026;
      y.box('fit', COAT.dark, side * f.rx * (1 - 0.14 * t) * 1.005, base + f.height * t, centre(t), 0.14, 0.13 * k, f.rz * 0.95);
    }
    const t = 0.455;
    const x = side * (f.rx * (1 - 0.14 * t) + 0.12);
    if (nuclear) trefoil(y, [x, base + f.height * t, centre(t)], [side, 0, 0], 1.08);
    else snowflake(y, [x + side * 0.03, base + f.height * t, centre(t)], side, 1.05 * k);
  }
  const aft = (t: number, x: number): V => [x, base + f.height * t, centre(t) + f.rz * (1 - 0.14 * t) + 0.14];
  for (const x of [-0.28, 0.28]) y.strut('fit', COAT.grey, aft(0.02, x), aft(0.82, x), 0.045, 0.045, 3);
  if (y.tier === 2) for (let t = 0.05; t < 0.82; t += 0.035) y.strut('fit', COAT.grey, aft(t, -0.28), aft(t, 0.28), 0.025, 0.025, 3);
  for (const x of [-0.5, 0.5]) {
    const t = 0.74;
    const a: V = [x * k, base + f.height * t, centre(t) - f.rz * (1 - 0.14 * t) - 0.05];
    y.strut('fit', COAT.yellow, a, add(a, [0, 0.05, -0.9 * k]), 0.09, 0.24 * k, 8, 'top');
  }
  return high;
}

export function buildHouse(y: Yard, hull: Hull, plan: HousePlan, nuclear: boolean, aims: ReadonlyArray<V>): HouseResult {
  accommodation(y, hull, plan);
  const br = bridge(y, hull, plan, aims);
  const m = mast(y, hull, plan, br.roof);
  const funnelTop = funnel(y, hull, plan, nuclear);
  // satellite domes and deck clutter on the roofs abaft the funnel
  const [, z1, w] = plan.blocks[plan.blocks.length - 1]!;
  const roof = hull.D + plan.blocks.length * plan.level + 0.17;
  const k = hull.D < 8 ? 0.62 : 1;
  if (nuclear) {
    for (const s of [-1, 1]) {
      y.cyl('fit', COAT.white, s * (w - 1), roof, z1 - 1.4, 0.45, 0.36, 0.7, 8);
      y.sphere('shell', COAT.white, s * (w - 1), roof + 1.35, z1 - 1.4, 0.85, 0.9, 0.85, y.seg(12, 7), y.seg(8, 5));
    }
  }
  const [, a1, aw] = plan.blocks[1]!;
  const lower = hull.D + 2 * plan.level + 0.17;
  for (const s of [-1, 1]) {
    y.cyl('fit', COAT.grey, s * (aw - 0.9 * k), lower, a1 - 0.8, 0.28 * k, 0.28 * k, 1.5 * k, 8);
    y.sphere('fit', COAT.dark, s * (aw - 0.9 * k), lower + 1.52 * k, a1 - 0.8, 0.42 * k, 0.2 * k, 0.42 * k, 10, 5);
  }
  return { wings: br.wings, funnelTop, mastTop: m.top, radar: m.radar, yard: m.yard, bridgeRoof: br.roof };
}
