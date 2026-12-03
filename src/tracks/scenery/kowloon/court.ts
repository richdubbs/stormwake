/**
 * THE ROOFS BESIDE THE ATRIUM (main loop s 690 to 850, right of the highway and of the atrium route's entry deck). The ground here
 * is a low court that climbs to the upper city behind it. Left bare, that ground read as a great dark quilt thrown over hills, so
 * it is built: separate low blocks with parapets, water tanks, plant units, ducts and stair huts; a long glazed vault over the
 * mall's far wing; and taller blocks stepping up the rise behind. Nothing stands in a channel or over a hidden route's water.
 *
 * The same blocks, smaller, are terraced up the steep bank on the right of the main loop before the underpass (main s 2380 to
 * 2448), where the painted ground alone read as one dark slab hanging over the edge.
 */
import type { SceneryModule } from '../kit/types';
import { leanAt, L, staticDraw, type Draw, type LayerId, type PaintName } from './city/draw';
import { frame, part, type Glow } from './city/models';
import { PAL, clearOf } from './kit';
import { frameAt } from './secrets/kit';
import { NEON_PAINTS, NEON_HEX } from './blocks';

/** The built area in world metres: x from the highway's arcade eastwards, z along the highway; blocks stand on a grid of CELL. */
export const COURT_AREA = { x0: 42, x1: 108, z0: -846, z1: -704, cell: 13.2, high: 74 } as const;
/** The terraced bank before the underpass: main-loop stations, and offsets beyond the right edge of the channel (m). */
export const RISE_BANK = { s0: 2384, s1: 2448, step: 10.5, offsets: [17, 29, 41] } as const;
/** The glazed vault over the mall's far wing: centre, length along z, half width, rise. */
export const COURT_VAULT = { x: 52.5, z: -776, length: 28, half: 5.4, rise: 3.6 } as const;

const FACES: ReadonlyArray<readonly [LayerId, PaintName]> = [
  [L.tenement, 'concrete'], [L.tenement, 'olive'], [L.tenementB, 'teal'], [L.tenementB, 'rose'], [L.shophouse, 'cream'], [L.shophouse, 'brick'],
  [L.curtain, 'slate'], [L.tenement, 'concreteWarm'],
];

/** One thing standing on a flat roof at (x, y, z). */
function roofThing(draw: Draw, glow: Glow, kind: number, x: number, y: number, z: number, r: () => number): void {
  if (kind === 0) {
    // a water tank on its legs, with a shallow cone for a lid
    const m = frame(x, y, z, r() * 0.8);
    for (const [px, pz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]] as const) part(draw, m, L.plain, 'steel', px, 0.55, pz, 0.16, 1.1, 0.16);
    draw.cyl(L.corrugated, r() < 0.5 ? 'rust' : 'grey', x, y + 1.1, z, 1.15, 1.15, 1.7, 8, 'none');
    draw.cyl(L.corrugated, 'rust', x, y + 2.8, z, 1.25, 0.12, 0.5, 8, 'none');
  } else if (kind === 1) {
    // two plant units with their fans and a pipe between them
    for (const d of [-0.95, 0.95]) {
      draw.box(L.corrugated, 'grey', x + d, y + 0.55, z, 1.5, 1.1, 2.1);
      draw.cyl(L.plain, 'black', x + d, y + 1.1, z, 0.55, 0.55, 0.1, 6, 'top');
    }
    draw.beam(L.plain, 'steel', x - 0.2, y + 0.3, z, x + 0.2, y + 0.3, z, 0.3);
  } else if (kind === 2) {
    // a duct run on low feet with an upturned cowl
    const yaw = r() < 0.5 ? 0 : Math.PI / 2;
    const m = frame(x, y, z, yaw);
    part(draw, m, L.corrugated, 'steel', 0, 0.55, 0, 0.7, 0.55, 4.6);
    for (const pz of [-1.7, 1.7]) part(draw, m, L.plain, 'black', 0, 0.15, pz, 0.5, 0.3, 0.2);
    part(draw, m, L.corrugated, 'steel', 0, 1.05, -2.3, 0.75, 0.75, 0.75);
  } else {
    // a stair hut with a lit door
    draw.box(L.shophouse, 'cream', x, y + 1.25, z, 2.6, 2.5, 3);
    draw.top(L.roof, 'wet', x, y + 2.52, z, 2.9, 3.3);
    leanAt(glow(PAL.amber, 2.2, x - 1.33, z), x - 1.33, y + 1.0, z, 0.06, 1.5, 0.8);
  }
}

function block(draw: Draw, glow: Glow, r: () => number, x: number, z: number, w: number, d: number, base: number, top: number, rich: boolean, low: boolean, toward: -1 | 1 = -1): void {
  const [layer, paint] = FACES[Math.floor(r() * FACES.length)]!;
  const u = Math.floor(r() * 8) * 2.4;
  const h = top - base;
  for (const [nx, nz, off, width, i] of [[-1, 0, w / 2, d, 0], [1, 0, w / 2, d, 1], [0, 1, d / 2, w, 2], [0, -1, d / 2, w, 3]] as const) {
    draw.panel(layer, paint, x + nx * off, base, z + nz * off, nx, nz, width, h, u + i * 7.2, 0.4);
  }
  draw.top(L.roof, 'wet', x, top, z, w, d);
  // the parapet and its coping
  for (const [px, pz, sx, sz] of [[w / 2, 0, 0.34, d + 0.34], [-w / 2, 0, 0.34, d + 0.34], [0, d / 2, w, 0.34], [0, -d / 2, w, 0.34]] as const) {
    draw.box(L.plain, 'concreteWarm', x + px, top + 0.36, z + pz, sx, 0.72, sz);
  }
  const first = Math.floor(r() * 4);
  roofThing(draw, glow, first, x - w * 0.18, top, z - d * 0.2, r);
  if (rich) roofThing(draw, glow, (first + 1 + Math.floor(r() * 3)) % 4, x + w * 0.2, top, z + d * 0.22, r);
  // a neon line under the coping toward the water, and on the tall ones a lit board
  const neon = NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!;
  const hex = NEON_HEX[neon] ?? PAL.ice;
  if (r() < 0.55) leanAt(glow(hex, 1.8, x, z), x + toward * (w / 2 + 0.21), top + 0.34, z, 0.1, 0.12, d * 0.86);
  if (!low && r() < 0.5) {
    draw.box(L.plain, 'black', x + toward * (w / 2 + 0.22), top - 2.4, z, 0.16, 2.3, d * 0.62 + 0.3);
    draw.panel(L.signs, neon, x + toward * (w / 2 + 0.32), top - 3.45, z, toward, 0, d * 0.62, 2.1, Math.floor(r() * 4), Math.floor(r() * 4), 1 / 2.1);
  }
  if (!low && r() < 0.35) {
    draw.box(L.plain, 'steel', x, top + 2.6, z, 0.16, 5.2, 0.16);
    glow(PAL.red, 3.0, x, z).boxAt(x, top + 5.35, z, 0.34, 0.34, 0.34, Math.PI / 4);
  }
}

/** The long glazed vault over the mall's far wing: a lit barrel of panes between steel ribs on a low podium. */
function vault(draw: Draw, glow: Glow, base: number): void {
  const { x, z, length, half, rise } = COURT_VAULT;
  const eaves = base + 2.2;
  for (const [nx, nz, off, width] of [[-1, 0, half + 0.7, length + 1.4], [1, 0, half + 0.7, length + 1.4], [0, 1, length / 2 + 0.7, 2 * half + 1.4], [0, -1, length / 2 + 0.7, 2 * half + 1.4]] as const) {
    draw.panel(L.shophouse, 'cream', x + nx * off, base - 1.5, z + nz * off, nx, nz, width, eaves - base + 1.5, 4.8, 0.2);
  }
  draw.top(L.roof, 'wet', x, eaves, z, 2 * half + 1.4, length + 1.4);
  const N = 5; const bays = 7;
  const P = (i: number, s: number, lift = 0): [number, number, number] => { const a = (i / N) * Math.PI; return [x - Math.cos(a) * (half + lift), eaves + 0.25 + Math.sin(a) * (rise + lift), z + s]; };
  const dim = glow('#2f86b0', 0.7, x, z);
  for (let b = 0; b < bays; b++) {
    const s0 = -length / 2 + (b * length) / bays; const s1 = s0 + length / bays;
    for (let i = 0; i < N; i++) {
      const a = P(i, s0 + 0.18); const c = P(i + 1, s0 + 0.18); const e = P(i, s1 - 0.18); const f = P(i + 1, s1 - 0.18);
      const mid = ((i + 0.5) / N) * Math.PI;
      // dark glass with here and there a lit pane
      if ((b * 3 + i * 2) % 5 < 2) {
        const flip = Math.cos(mid) < 0;
        dim.grid(2, 2, [...a, ...c, ...e, ...f], { flip });
      } else {
        draw.quad(L.curtain, 'navy', a, c, e, f, [-Math.cos(mid), Math.sin(mid), 0], [s0, i * 2, s1, i * 2 + 2]);
      }
    }
    for (let i = 0; i < N; i++) { const a = P(i, s0, 0.08); const c = P(i + 1, s0, 0.08); draw.beam(L.plain, 'silver', a[0], a[1], a[2], c[0], c[1], c[2], 0.26); }
  }
  for (let i = 0; i < N; i++) { const a = P(i, length / 2, 0.08); const c = P(i + 1, length / 2, 0.08); draw.beam(L.plain, 'silver', a[0], a[1], a[2], c[0], c[1], c[2], 0.3); }
  for (const s of [-length / 2, length / 2]) for (let i = 0; i < N; i++) {
    const a = P(i, s); const c = P(i + 1, s);
    draw.quad(L.stationTile, 'navy', [a[0], eaves, a[2]], [c[0], eaves, c[2]], a, c, [0, 0, Math.sign(s)], [a[0], 0, c[0], 3]);
  }
  const ridge0 = P(N / 2, -length / 2, 0.22); const ridge1 = P(N / 2, length / 2, 0.22);
  draw.beam(L.plain, 'steel', ridge0[0], ridge0[1], ridge0[2], ridge1[0], ridge1[1], ridge1[2], 0.4);
  leanAt(glow(PAL.amber, 1.8, x, z), x, ridge0[1] + 0.26, z, 0.12, 0.12, length - 1);
  for (const side of [-1, 1]) leanAt(glow(PAL.pink, 1.8, x, z), x + side * (half + 0.78), eaves + 0.1, z, 0.1, 0.14, length + 1.2);
}

export const buildKowloonCourt: SceneryModule = (ctx) => {
  // low leaves the court as the ground skin paints it (sheet roofs): a few more blocks there flip the chunk planner into ten
  // more meshes
  if (ctx.q.quality === 'low') return;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => ctx.kit.emissive(color, intensity, x, z);
  const clear = clearOf(ctx);
  const r = ctx.rng('kowloon:atriumcourt');
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';
  /** Whether the footprint centred at (x, z) keeps out of every channel, and the lowest and highest ground under it. */
  const site = (x: number, z: number, w: number, d: number, top: number): { lo: number; hi: number } | null => {
    let lo = Infinity; let hi = -Infinity;
    for (const [px, pz] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
      const g = ctx.ground.heightAt(x + px * w, z + pz * d);
      if (g < -900) return null;
      lo = Math.min(lo, g); hi = Math.max(hi, g);
      for (const y of [g + 1.5, top > 0 ? top : g + 6]) if (clear.blocked(x + px * w, y, z + pz * d, 1.6)) return null;
    }
    return { lo, hi };
  };
  const V = COURT_VAULT;
  const under = site(V.x, V.z, 2 * V.half + 2, V.length + 2, 0);
  if (under) vault(draw, glow, under.hi);
  let row = 0;
  for (let z = COURT_AREA.z0; z <= COURT_AREA.z1; z += COURT_AREA.cell, row++) {
    for (let x = COURT_AREA.x0 + (row % 2) * 4; x <= COURT_AREA.x1; x += COURT_AREA.cell) {
      const w = 8.4 + r() * 3.4; const d = 8.4 + r() * 3.4;
      const bx = x + (r() - 0.5) * 1.4; const bz = z + (r() - 0.5) * 1.4;
      const tall = r(); const roll = r();
      // the vault keeps its own ground
      if (Math.abs(bx - V.x) < V.half + w / 2 + 1 && Math.abs(bz - V.z) < V.length / 2 + d / 2 + 1) continue;
      if (ctx.q.quality === 'medium' && roll < 0.3) continue;
      const found = site(bx, bz, w, d, 0);
      if (!found) continue;
      const high = bx >= COURT_AREA.high || found.hi - found.lo > 3;
      const top = found.hi + (high ? 4.5 + tall * 9.5 : 1.4 + tall * tall * 4.6);
      if (clear.blocked(bx, top, bz, Math.max(w, d) / 2)) continue;
      block(draw, glow, r, bx, bz, w, d, found.lo - 1.5, top, rich, !high);
    }
  }
  // the terraced bank before the underpass: low houses with lit doors and roof plant stepping up the rise, clear of every channel
  const b = ctx.rng('kowloon:risebank');
  const B = RISE_BANK;
  for (let s = B.s0, i = 0; s <= B.s1; s += B.step, i++) {
    const edge = frameAt(ctx, 0, s, 0, 0);
    for (let k = 0; k < B.offsets.length; k++) {
      const u = edge.halfWidth + B.offsets[k]! + (i % 2) * 3 + (b() - 0.5) * 2;
      const p = frameAt(ctx, 0, s + (b() - 0.5) * 2, u, 0);
      const w = 5.6 + b() * 2.8; const d = 5.6 + b() * 2.8; const roll = b();
      if (ctx.q.quality === 'medium' && roll < 0.35) continue;
      const found = site(p.x, p.z, w, d, 0);
      // only on the bank that climbs out of the water, and never on a drop too tall for a house this small
      if (!found || found.lo < edge.y - 1 || found.hi - found.lo > 9) continue;
      const top = found.hi + 1.6 + b() * 3.2;
      if (clear.blocked(p.x, top, p.z, Math.max(w, d) / 2)) continue;
      block(draw, glow, b, p.x, p.z, w, d, found.lo - 1.2, top, false, true, 1);
    }
  }
};
