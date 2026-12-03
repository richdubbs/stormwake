/**
 * TOWER BLOCKS ALONG THE WATER: both banks of a stretch are built as separate buildings of 14 to 24 m, each with its own style
 * (old tenements with window cages and air conditioners, tiled blocks with balconies, glass offices, shophouses), paint, depth and
 * roof height, a half-drowned ground floor of shops, floor cornices, balconies, drain pipes, bamboo scaffolds, blade signs, wall
 * billboards, rooftop tanks, masts and hoardings, and dark alley slots between neighbours.
 *
 * The buildings stand in front of the generic channel wall (which they hide from the water up to their roofs). Their faces are
 * 0.35 to 0.7 m proud of the wall plane and no wall relief reaches more than 1.25 m into the channel; only signs 8.5 m and more
 * over the water reach farther. Window grids are texels of the city atlas (./city), so a whole facade costs a few quads.
 */
import type { BuildContext } from '../kit/types';
import { leanAt, L, staticDraw, type Draw, type LayerId, type P3, type PaintName } from './city/draw';
import { TENEMENT_CELL } from './city/atlas';
import { Headroom, PAL, clearOf, dressable, edgeAt, type EdgePoint } from './kit';

export type BlockKind = 'tenement' | 'tiled' | 'glass' | 'shophouse';

interface KindSpec { layer: LayerId; paints: readonly PaintName[]; cell: number; floor: number }

const KINDS: Record<BlockKind, KindSpec> = {
  tenement: { layer: L.tenement, paints: ['concrete', 'concreteWarm', 'olive', 'slate', 'cream', 'concrete'], cell: TENEMENT_CELL[0], floor: TENEMENT_CELL[1] },
  tiled: { layer: L.tenementB, paints: ['teal', 'rose', 'cream', 'slate', 'brick', 'olive'], cell: 2.4, floor: 3.2 },
  glass: { layer: L.curtain, paints: ['slate', 'navy', 'steel', 'charcoal', 'slate'], cell: 1.6, floor: 4 },
  shophouse: { layer: L.shophouse, paints: ['cream', 'rose', 'teal', 'brick', 'olive', 'concreteWarm'], cell: 3, floor: 3.2 },
};

export const NEON_PAINTS: readonly PaintName[] = ['neonPink', 'neonCyan', 'neonAmber', 'neonGreen', 'neonViolet', 'neonRed', 'neonYellow', 'neonCyan', 'neonPink'];
export const NEON_HEX: Partial<Record<PaintName, string>> = {
  neonPink: PAL.pink, neonCyan: PAL.cyan, neonAmber: PAL.amber, neonGreen: PAL.green, neonViolet: PAL.violet, neonRed: PAL.red, neonYellow: PAL.yellow, neonIce: PAL.ice,
};

export interface BlockOptions {
  salt: string;
  /** Main-loop ranges to build. */
  ranges: ReadonlyArray<readonly [number, number]>;
  /** [kind, weight] */
  kinds: ReadonlyArray<readonly [BlockKind, number]>;
  /** Roof height over the local water for a bay at (s, side), before its own variation. */
  roof(s: number, side: -1 | 1): number;
  /** Extra random roof height 0..vary. */
  vary: number;
  /** Chance of an open alley slot after a bay. */
  slots: number;
  /** Ground floor: lit shops half under water; false: a plain base; 'open': the ground floor is left for another module. */
  shops: boolean | 'open';
  /** Multiplier of the relief (balconies, units, signs). */
  relief: number;
  /** Signs per bay. */
  signs: number;
  /** Leave a stretch of one side to another module (true = skip). */
  skip?(s: number, side: -1 | 1): boolean;
  /**
   * Set the floors back to this face (negative: proud of the wall) with nothing hung on them below the upper floors: another
   * module stands its own structures in front (the escalator banks of the rise).
   */
  flush?: number;
}

interface Seg { sa: number; sb: number; a: EdgePoint; b: EdgePoint; a0: EdgePoint; b0: EdgePoint; wa: number; wb: number; lid: number }

/** The ground floor stands this far over the water's edge: behind the neon posts, studs and arrows of ./edges (0.3 m proud). */
export const GROUND_FACE = -0.14;
/** Height of the ground floor over the bay's lowest water: the posts and arrows of ./edges fit under the floors above. */
export const GROUND_M = 5.1;

const ep = (): EdgePoint => ({} as EdgePoint);

/** True when another channel (a hidden route, the lap passing over itself) needs the air at this stretch of the main loop's wall. */
export function wallBlocked(ctx: BuildContext, s: number, side: -1 | 1): boolean {
  const clear = clearOf(ctx);
  const e = edgeAt(ctx.spline, s, side, 0.3, ep());
  for (const dy of [2, 9, 15]) if (clear.blocked(e.x, e.water + dy, e.z, 0.4, s)) return true;
  return false;
}

/** A point `out` metres outside the water edge (negative: over the water) at main distance s, at height y. */
export function wallPoint(ctx: BuildContext, s: number, side: -1 | 1, out: number, y: number): P3 {
  const e = edgeAt(ctx.spline, s, side, out, ep());
  return [e.x, y, e.z];
}

/** Heading of the wall at s: tangent (tx, tz) and the unit normal (nx, nz) toward the water. */
export function wallAxes(ctx: BuildContext, s: number, side: -1 | 1): { tx: number; tz: number; nx: number; nz: number; yaw: number; water: number } {
  const e = edgeAt(ctx.spline, s, side, 0, ep());
  return { tx: -Math.sin(e.yaw), tz: -Math.cos(e.yaw), nx: -side * Math.cos(e.yaw), nz: side * Math.sin(e.yaw), yaw: e.yaw, water: e.water };
}

/** A blade sign standing out from the wall over the water, lit on both faces: `n` glyphs of `size` metres down. */
export function bladeSign(ctx: BuildContext, draw: Draw, s: number, side: -1 | 1, y: number, size: number, n: number, paint: PaintName, glyph: number, face = -0.45): void {
  const { kit } = ctx;
  const w = wallAxes(ctx, s, side);
  const reach = size + 0.3;
  const [cx, , cz] = wallPoint(ctx, s, side, face - reach / 2 - 0.2, 0);
  const h = n * size + 0.3;
  const hex = NEON_HEX[paint] ?? PAL.ice;
  // the box of the sign, thin along the course, and its two lit faces
  draw.box(L.plain, 'black', cx, y + h / 2, cz, reach, h, 0.22, w.yaw);
  for (const dir of [-1, 1] as const) {
    draw.panel(L.signs, paint, cx + w.tx * dir * 0.13, y + 0.15, cz + w.tz * dir * 0.13, w.tx * dir, w.tz * dir, size, n * size, glyph % 4, (glyph * 3) % 4, 1 / size);
  }
  // a neon tube round the outer edge and two brackets back to the wall
  const [ox, , oz] = wallPoint(ctx, s, side, face - reach - 0.2, 0);
  leanAt(kit.emissive(hex, 2.2, ox, oz), ox, y + h / 2, oz, 0.1, h, 0.14, w.yaw);
  leanAt(kit.emissive(hex, 2.2, cx, cz), cx, y + h + 0.05, cz, reach, 0.1, 0.14, w.yaw);
  const [bx, , bz] = wallPoint(ctx, s, side, face + 0.1, 0);
  for (const by of [y + 0.3, y + h - 0.3]) draw.beam(L.plain, 'steel', bx, by, bz, cx, by, cz, 0.12);
}

/** A sign flat on the wall, facing the water: `across` x `down` glyphs of `size` metres. */
export function wallSign(ctx: BuildContext, draw: Draw, s: number, side: -1 | 1, y: number, size: number, across: number, down: number, paint: PaintName, glyph: number, out = -0.8): void {
  const w = wallAxes(ctx, s, side);
  const [x, , z] = wallPoint(ctx, s, side, out, 0);
  draw.box(L.plain, 'black', x - w.nx * 0.09, y + (down * size) / 2, z - w.nz * 0.09, 0.14, down * size + 0.24, across * size + 0.24, w.yaw);
  draw.panel(L.signs, paint, x, y, z, w.nx, w.nz, across * size, down * size, glyph % 4, (glyph * 7) % 4, 1 / size);
}

/** How far a block runs back from its wall plane, m. */
const BACK_M = 7.5;
/** A floor cornice higher than this over its run's lowest water gets no top face, m. */
const CORNICE_TOP_M = 11;
/** A segment is left out when another channel's water is less than this over it; a block stops this far under a crossing one. */
const LID_MIN_M = 9;
const LID_CLEAR_M = 4.5;
/** What a block carries above its roof (a setback tier, a tank, a mast), m. */
const CROWN_M = 16;

/** Builds the blocks of `o.ranges` on both banks. */
export function buildBlocks(ctx: BuildContext, o: BlockOptions): void {
  const { kit, spline } = ctx;
  const draw = staticDraw(ctx);
  const detail = ctx.q.quality === 'low' ? 0 : ctx.q.quality === 'medium' ? 0.2 : ctx.q.density;
  const relief = detail * o.relief;
  const total = o.kinds.reduce((a, k) => a + k[1], 0);
  const step = ctx.q.quality === 'low' ? 11 : ctx.q.quality === 'medium' ? 8.5 : 5.6;
  const head = Headroom.of(ctx);
  /** The lowest channel crossing over (or through) the ground a segment of a block would stand on. */
  const lidOf = (sa: number, sb: number, side: -1 | 1, floor: number): number => {
    let low = Infinity;
    for (const q of [sa, (sa + sb) / 2, sb]) {
      for (const out of [0.8, 3.2, 5.4, BACK_M]) { const [x, , z] = wallPoint(ctx, q, side, out, 0); low = Math.min(low, head.ceiling(x, z, floor)); }
    }
    return low;
  };

  for (const side of [-1, 1] as const) {
    const r = ctx.rng(`${o.salt}:${side}`);
    for (const [from, to] of o.ranges) {
      let s = from;
      let bayIndex = 0;
      while (s < to - 4) {
        // pick the bay
        let pick = r() * total;
        let kind: BlockKind = o.kinds[0]![0];
        for (const [k, w] of o.kinds) { pick -= w; if (pick <= 0) { kind = k; break; } }
        const spec = KINDS[kind];
        const cells = kind === 'shophouse' ? 4 + Math.floor(r() * 3) : kind === 'glass' ? 10 + Math.floor(r() * 6) : 6 + Math.floor(r() * 4);
        const width = cells * spec.cell;
        const s0 = s;
        const s1 = Math.min(to, s0 + width);
        const slot = r() < o.slots ? 1.8 + r() * 1.6 : 0;
        s = s1 + slot;
        const paint = spec.paints[Math.floor(r() * spec.paints.length)]!;
        const face = o.flush === undefined ? -0.36 - r() * 0.3 : (r(), o.flush);
        const rise = o.roof((s0 + s1) / 2, side) + Math.round((r() * r() * o.vary) / spec.floor) * spec.floor;
        const uShift = Math.floor(r() * 8) * spec.cell;
        const vShift = Math.floor(r() * 8) * spec.floor;
        const wantsTier = r() < 0.4;
        const tierH = (2 + Math.floor(r() * 4)) * spec.floor;
        const roll = Array.from({ length: 12 }, () => r());
        bayIndex++;

        // the segments of this bay that have a wall to stand in front of
        const n = Math.max(1, Math.ceil((s1 - s0) / step));
        const runs: Seg[][] = [];
        let run: Seg[] = [];
        for (let i = 0; i < n; i++) {
          const sa = s0 + ((s1 - s0) * i) / n; const sb = s0 + ((s1 - s0) * (i + 1)) / n;
          const mid = (sa + sb) / 2;
          const wall = edgeAt(spline, mid, side, 0, ep()).wall;
          const ok = wall !== 'soft' && !o.skip?.(mid, side) && [sa + 0.3, mid, sb - 0.3].every((q) => dressable(ctx, q, side) && !wallBlocked(ctx, q, side));
          const a = ok ? edgeAt(spline, sa, side, face, ep()) : null; const b = ok ? edgeAt(spline, sb, side, face, ep()) : null;
          // nothing is built where another stretch or a hidden route runs through, and what stands under a crossing stops short of it
          const lid = a && b ? lidOf(sa, sb, side, Math.min(a.water, b.water)) : 0;
          if (a && b && lid - Math.max(a.water, b.water) > LID_MIN_M) {
            run.push({ sa, sb, a, b, a0: edgeAt(spline, sa, side, GROUND_FACE, ep()), b0: edgeAt(spline, sb, side, GROUND_FACE, ep()), wa: a.water, wb: b.water, lid });
          } else if (run.length) { runs.push(run); run = []; }
        }
        if (run.length) runs.push(run);

        for (const segs of runs) buildRun(segs);

        // the back of the alley slot: a dark recess with pipes, a fire stair and a few lit windows
        if (slot > 0.5 && s1 + slot < to) {
          const mid = s1 + slot / 2;
          if (edgeAt(spline, mid, side, 0, ep()).wall !== 'soft' && dressable(ctx, mid, side) && !wallBlocked(ctx, mid, side) && !o.skip?.(mid, side)) {
            const w = wallAxes(ctx, mid, side);
            const top = w.water + rise - 2;
            draw.quad(L.corrugated, 'black', wallPoint(ctx, s1 - 0.2, side, -0.05, w.water - 3), wallPoint(ctx, s1 + slot + 0.2, side, -0.05, w.water - 3), wallPoint(ctx, s1 - 0.2, side, -0.05, top), wallPoint(ctx, s1 + slot + 0.2, side, -0.05, top), [w.nx, 0, w.nz], [0, 0, slot + 0.4, top - w.water + 3]);
            const [px, , pz] = wallPoint(ctx, s1 + 0.4, side, -0.16, 0);
            draw.box(L.plain, 'rust', px, (w.water + top) / 2, pz, 0.16, top - w.water, 0.16, w.yaw);
            if (relief > 0.4) {
              for (let y = w.water + 4, k = 0; y < top - 4; y += 3.2, k++) {
                const p = wallPoint(ctx, s1 + 0.5, side, -0.3, k % 2 ? y : y + 3.2); const q = wallPoint(ctx, s1 + slot - 0.4, side, -0.3, k % 2 ? y + 3.2 : y);
                draw.beam(L.plain, 'steel', p[0], p[1], p[2], q[0], q[1], q[2], 0.34, 0.08);
              }
              const [lx, , lz] = wallPoint(ctx, mid, side, -0.12, 0);
              leanAt(kit.emissive(PAL.sodium, 2.0, lx, lz), lx, w.water + 3.4, lz, 0.1, 0.3, 0.5, w.yaw);
            }
          }
        }

        function buildRun(segs: Seg[]): void {
          const base = Math.min(...segs.map((g) => Math.min(g.wa, g.wb)));
          const high = Math.max(...segs.map((g) => Math.max(g.wa, g.wb)));
          const ground = o.shops ? base + GROUND_M : base + 0.6;
          // under a crossing channel the block is a low one with a bare roof: its deck needs the room above
          const cap = Math.min(...segs.map((g) => g.lid)) - LID_CLEAR_M;
          const capped = high + rise + CROWN_M > cap;
          const roofY = Math.min(high + rise, cap);
          const tier = wantsTier && !capped;
          const first = segs[0]!; const last = segs[segs.length - 1]!;
          const U = (q: number): number => q - s0 + uShift;
          const back = BACK_M;
          for (const g of segs) {
            const w = wallAxes(ctx, (g.sa + g.sb) / 2, side);
            const n3: P3 = [w.nx, 0, w.nz];
            const A = (y: number): P3 => [g.a.x, y, g.a.z]; const B = (y: number): P3 => [g.b.x, y, g.b.z];
            const A0 = (y: number): P3 => [g.a0.x, y, g.a0.z]; const B0 = (y: number): P3 => [g.b0.x, y, g.b0.z];
            // under water: a plain plinth
            draw.quad(L.plain, 'wet', A0(base - 5), B0(base - 5), A0(base - 0.5), B0(base - 0.5), n3, [g.sa, 0, g.sb, 4.5]);
            // the half-drowned ground floor, set back under the floors above it, and the soffit of the overhang
            if (o.shops === true) draw.quad(L.shopfront, paint, A0(base - 0.5), B0(base - 0.5), A0(ground), B0(ground), n3, [g.sa + bayIndex * 4, 0, g.sb + bayIndex * 4, 4]);
            else if (o.shops === false) draw.quad(L.plain, paint, A0(base - 0.5), B0(base - 0.5), A0(ground), B0(ground), n3, [g.sa, 4, g.sb, 4 + ground - base + 0.5]);
            if (o.shops) draw.quad(L.plain, 'concrete', A(ground), B(ground), A0(ground), B0(ground), [0, -1, 0], [g.sa, 0, g.sb, 0.5]);
            // the floors
            draw.quad(spec.layer, paint, A(ground), B(ground), A(roofY), B(roofY), n3, [U(g.sa), vShift, U(g.sb), vShift + roofY - ground]);
            // the roof, running back over the terrain's crest, and the parapet
            const ca = wallPoint(ctx, g.sa, side, back, roofY - 0.02); const cb = wallPoint(ctx, g.sb, side, back, roofY - 0.02);
            draw.quad(L.roof, 'wet', A(roofY - 0.02), B(roofY - 0.02), ca, cb, [0, 1, 0], [g.sa, 0, g.sb, back - face]);
            const pa = wallPoint(ctx, g.sa, side, face - 0.2, roofY - 0.35); const pb = wallPoint(ctx, g.sb, side, face - 0.2, roofY - 0.35);
            draw.quad(L.plain, 'concrete', pa, pb, [pa[0], roofY + 0.5, pa[2]], [pb[0], roofY + 0.5, pb[2]], n3, [g.sa, 1.7, g.sb, 2.55]);
            const qa = wallPoint(ctx, g.sa, side, face + 0.15, roofY + 0.5); const qb = wallPoint(ctx, g.sb, side, face + 0.15, roofY + 0.5);
            draw.quad(L.plain, 'concrete', [pa[0], roofY + 0.5, pa[2]], [pb[0], roofY + 0.5, pb[2]], qa, qb, [0, 1, 0], [g.sa, 0, g.sb, 0.35]);
            // the back of the block, seen from the far side of the lap
            if (ctx.q.quality !== 'low') draw.quad(L.tower, 'farCool', ca, cb, [ca[0], roofY - 14, ca[2]], [cb[0], roofY - 14, cb[2]], [-w.nx, 0, -w.nz], [U(g.sa), 14, U(g.sb), 0]);
            // floor cornices: a slab lip standing a little prouder than the face
            if (relief > 0.25 && kind !== 'glass') {
              for (let y = o.flush === undefined ? ground : ground + 9.6; y < roofY - 3; y += spec.floor * (kind === 'shophouse' ? 1 : 2)) {
                const fa = wallPoint(ctx, g.sa, side, face - 0.24, y); const fb = wallPoint(ctx, g.sb, side, face - 0.24, y);
                draw.quad(L.plain, 'concrete', [fa[0], y - 0.2, fa[2]], [fb[0], y - 0.2, fb[2]], fa, fb, n3, [g.sa, 0.2, g.sb, 0.4]);
                // the lip's top is seen only from above: nothing on the water or in a jump looks down on the high ones
                if (y - base < CORNICE_TOP_M) draw.quad(L.plain, 'concrete', fa, fb, A(y + 0.02), B(y + 0.02), [0, 1, 0], [g.sa, 0, g.sb, 0.24]);
              }
            }
          }
          // end walls of the run
          for (const [g, atEnd] of [[first, false], [last, true]] as const) {
            const q = atEnd ? g.sb : g.sa;
            const p = atEnd ? g.b : g.a;
            const w = wallAxes(ctx, q, side);
            const dir = atEnd ? 1 : -1;
            const bk = wallPoint(ctx, q, side, back, 0);
            draw.quad(spec.layer, paint, [p.x, base - 4, p.z], [bk[0], base - 4, bk[2]], [p.x, roofY, p.z], [bk[0], roofY, bk[2]], [w.tx * dir, 0, w.tz * dir], [uShift, vShift - 7, uShift + back - face, vShift + roofY - ground]);
          }
          const sLo = first.sa; const sHi = last.sb;
          const len = sHi - sLo;
          if (len < 4) return;
          const mid = (sLo + sHi) / 2;
          const w = wallAxes(ctx, mid, side);
          // glass towers: vertical fins
          if (kind === 'glass' && relief > 0.25) {
            for (let q = sLo + 0.2; q < sHi; q += spec.cell * 3) {
              const a = wallAxes(ctx, q, side);
              const [x, , z] = wallPoint(ctx, q, side, face - 0.16, 0);
              draw.box(L.plain, 'steel', x, (ground + roofY) / 2, z, 0.32, roofY - ground, 0.14, a.yaw);
            }
          }
          // drain pipe on the bay's edge
          if (relief > 0.3) {
            const a = wallAxes(ctx, sLo + 0.35, side);
            const [x, , z] = wallPoint(ctx, sLo + 0.35, side, face - 0.14, 0);
            draw.box(L.plain, roll[0]! < 0.5 ? 'rust' : 'steel', x, (ground + roofY) / 2, z, 0.2, roofY - ground, 0.2, a.yaw);
          }
          // balconies and air conditioners on the window grid
          const floors = Math.floor((roofY - ground - 1) / spec.floor);
          if (kind !== 'glass' && floors > 0) {
            const count = Math.round(len * floors * 0.016 * relief);
            for (let i = 0; i < count; i++) {
              const col = Math.floor(r() * Math.floor(len / spec.cell));
              const fl = Math.floor(r() * floors);
              const q = sLo + (col + 0.5) * spec.cell + (s0 - sLo) % spec.cell;
              if (q < sLo + 1.2 || q > sHi - 1.2) continue;
              const a = wallAxes(ctx, q, side);
              const y = ground + fl * spec.floor - (vShift % spec.floor);
              if (y < ground + (o.flush === undefined ? 0.3 : 8) || y > roofY - 2.5) continue;
              if (r() < 0.42) {
                const [x, , z] = wallPoint(ctx, q, side, face - 0.3, 0);
                draw.box(L.plain, 'concrete', x, y + 0.28, z, 0.66, 0.16, spec.cell * 0.86, a.yaw);
                const [fx, , fz] = wallPoint(ctx, q, side, face - 0.62, 0);
                draw.panel(L.shutter, r() < 0.5 ? 'steel' : 'olive', fx, y + 0.36, fz, a.nx, a.nz, spec.cell * 0.86, 0.82, 0, 0);
                if (r() < 0.35) draw.panel(L.awning, r() < 0.5 ? 'red' : 'blue', fx + a.nx * 0.02, y + 0.35, fz + a.nz * 0.02, a.nx, a.nz, 0.7 + r() * 0.8, 0.95, r() * 2, 0);
              } else {
                const [x, , z] = wallPoint(ctx, q + 0.3, side, face - 0.22, 0);
                draw.box(L.plain, 'white', x, y + 0.62, z, 0.42, 0.5, 0.86, a.yaw);
              }
            }
          }
          // bamboo scaffolding with green netting
          if (relief > 0.45 && roll[1]! < 0.13 && kind !== 'glass' && o.flush === undefined) {
            const top = Math.min(roofY - 2, high + 22);
            for (let q = sLo + 0.7; q < sHi - 0.4; q += 2.5) {
              const [x, , z] = wallPoint(ctx, q, side, face - 0.56, 0);
              draw.cyl(L.planks, 'bamboo', x, ground - 0.4, z, 0.1, 0.09, top - ground + 0.4, 4, 'none');
              if (q + 2.5 < sHi - 0.4) {
                const p0 = wallPoint(ctx, q, side, face - 0.62, ground); const p1 = wallPoint(ctx, q + 2.5, side, face - 0.62, ground + 6.4);
                if (Math.floor(q / 2.5) % 2 === 0) draw.beam(L.planks, 'bamboo', p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.11);
              }
            }
            for (let y = ground + 0.1; y < top; y += 3.2) {
              for (const g of segs) {
                const a = wallPoint(ctx, g.sa, side, face - 0.58, y); const b = wallPoint(ctx, g.sb, side, face - 0.58, y);
                draw.beam(L.planks, 'bamboo', a[0], y, a[2], b[0], y, b[2], 0.12);
              }
              const [x, , z] = wallPoint(ctx, mid + (r() - 0.5) * len * 0.6, side, face - 0.62, 0);
              leanAt(kit.emissive(PAL.amber, 2.6, x, z), x, y - 0.3, z, 0.18, 0.22, 0.34, w.yaw);
            }
            const na = wallPoint(ctx, sLo + 0.8, side, face - 0.5, high + 5.4); const nb = wallPoint(ctx, Math.min(sHi - 0.6, sLo + 8.2), side, face - 0.5, high + 5.4);
            draw.quad(L.awning, 'green', na, nb, [na[0], Math.min(top, high + 15), na[2]], [nb[0], Math.min(top, high + 15), nb[2]], [w.nx, 0, w.nz], [0, 0, 7.4, 9.6]);
          }
          // signs
          if (o.signs > 0 && ctx.q.quality !== 'low') {
            const paintN = NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!;
            if (roll[2]! < o.signs && relief > 0.15) {
              const size = 1.35 + r() * 0.85;
              const nG = 2 + Math.floor(r() * 3);
              const y = high + 9 + r() * 8;
              if (y + nG * size < roofY + 1) bladeSign(ctx, draw, sLo + 1 + r() * Math.max(0, len - 2), side, y, size, nG, paintN, bayIndex * 5 + 1, face);
            }
            if (roll[3]! < o.signs * 0.6) {
              const tall = r() < 0.55;
              const size = tall ? 1.8 + r() * 1.1 : 1.5 + r() * 0.8;
              const across = tall ? 1 : Math.min(5, Math.floor((len - 2) / size));
              const down = tall ? 3 + Math.floor(r() * 2) : 1;
              const y = high + (o.flush === undefined ? 5.5 : 12.5) + r() * 9;
              if (across >= 1 && y + down * size < roofY - 1) wallSign(ctx, draw, mid + (tall ? (r() - 0.5) * (len - 5) : 0), side, y, size, across, down, NEON_PAINTS[Math.floor(r() * NEON_PAINTS.length)]!, bayIndex * 3 + 2, face - 0.3);
            }
          }
          // a setback tier on top, with its own parapet and windows
          const setBack = 1.9;
          const tierA = sLo + 1.6; const tierB = sHi - 1.6;
          let crown = roofY;
          if (tier && tierB - tierA > 6) {
            crown = roofY + tierH;
            const m = Math.max(1, Math.ceil((tierB - tierA) / (step * 1.6)));
            for (let i = 0; i < m; i++) {
              const a = tierA + ((tierB - tierA) * i) / m; const b = tierA + ((tierB - tierA) * (i + 1)) / m;
              const ax = wallAxes(ctx, (a + b) / 2, side);
              draw.quad(kind === 'glass' ? L.curtain : L.tower, paint, wallPoint(ctx, a, side, setBack, roofY), wallPoint(ctx, b, side, setBack, roofY), wallPoint(ctx, a, side, setBack, crown), wallPoint(ctx, b, side, setBack, crown), [ax.nx, 0, ax.nz], [U(a) + 4, vShift, U(b) + 4, vShift + tierH]);
              draw.quad(L.roof, 'wet', wallPoint(ctx, a, side, setBack, crown), wallPoint(ctx, b, side, setBack, crown), wallPoint(ctx, a, side, back, crown), wallPoint(ctx, b, side, back, crown), [0, 1, 0], [a, 0, b, back - setBack]);
              const p = wallPoint(ctx, a, side, setBack - 0.06, crown); const q = wallPoint(ctx, b, side, setBack - 0.06, crown);
              draw.beam(L.plain, 'concrete', p[0], crown + 0.2, p[2], q[0], crown + 0.2, q[2], 0.22, 0.4);
            }
            for (const [q, dir] of [[tierA, -1], [tierB, 1]] as const) {
              const ax = wallAxes(ctx, q, side);
              draw.quad(L.tower, paint, wallPoint(ctx, q, side, setBack, roofY), wallPoint(ctx, q, side, back, roofY), wallPoint(ctx, q, side, setBack, crown), wallPoint(ctx, q, side, back, crown), [ax.tx * dir, 0, ax.tz * dir], [0, vShift, back - setBack, vShift + tierH]);
            }
          }
          // on the roof: a water tank, a mast, plant boxes or a hoarding
          const topS = tier && tierB - tierA > 6 ? mid + (roll[4]! - 0.5) * (tierB - tierA - 5) : mid + (roll[4]! - 0.5) * Math.max(0, len - 5);
          const topOut = tier && tierB - tierA > 6 ? setBack + 1.8 : face + 2.4;
          const a = wallAxes(ctx, topS, side);
          const [rx, , rz] = wallPoint(ctx, topS, side, topOut, 0);
          if (capped) { /* bare */ } else if (roll[5]! < 0.34 * Math.min(1, detail + 0.3)) {
            for (const [du, dv] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]] as const) draw.box(L.plain, 'steel', rx + a.nx * du + a.tx * dv, crown + 0.7, rz + a.nz * du + a.tz * dv, 0.16, 1.4, 0.16, a.yaw);
            draw.cyl(L.planks, roll[6]! < 0.5 ? 'timber' : 'rust', rx, crown + 1.4, rz, 1.4, 1.4, 2.3, 8, 'none');
            draw.cyl(L.plain, 'steel', rx, crown + 3.7, rz, 1.55, 0.05, 0.75, 8, 'none');
          } else if (roll[5]! < 0.62) {
            const h = 4 + roll[7]! * 7;
            draw.box(L.plain, 'steel', rx, crown + h / 2, rz, 0.14, h, 0.14, a.yaw);
            for (let k = 1; k <= 3; k++) draw.box(L.plain, 'steel', rx, crown + h * (0.45 + k * 0.16), rz, 1.7 - k * 0.38, 0.08, 0.08, a.yaw);
            leanAt(kit.emissive(PAL.red, 2.6, rx, rz), rx, crown + h + 0.15, rz, 0.24, 0.24, 0.24, a.yaw);
          } else {
            draw.box(L.corrugated, 'grey', rx + a.tx, crown + 0.6, rz + a.tz, 1.8, 1.2, 2.6, a.yaw);
            draw.box(L.plain, 'steel', rx - a.tx * 1.6, crown + 0.35, rz - a.tz * 1.6, 1.1, 0.7, 1.1, a.yaw);
          }
          if (!capped && o.signs > 0 && roll[8]! < o.signs * 0.34 && len > 11 && ctx.q.quality !== 'low') {
            const size = 2.3; const across = Math.min(6, Math.floor((len - 3) / size)); const down = 1 + Math.floor(roll[9]! * 2);
            const y = roofY + 1.5;
            for (const q of [mid - across * size * 0.38, mid + across * size * 0.38]) {
              const b = wallAxes(ctx, q, side); const [x, , z] = wallPoint(ctx, q, side, face + 0.7, 0);
              draw.box(L.plain, 'steel', x, y + down * size * 0.5, z, 0.2, down * size + 3, 0.2, b.yaw);
            }
            const paintB = NEON_PAINTS[Math.floor(roll[10]! * NEON_PAINTS.length)]!;
            wallSign(ctx, draw, mid, side, y, size, across, down, paintB, bayIndex * 11 + 3, face + 0.45);
            const [x, , z] = wallPoint(ctx, mid, side, face + 0.4, 0);
            leanAt(kit.emissive(NEON_HEX[paintB] ?? PAL.ice, 2.4, x, z), x, y + down * size + 0.24, z, 0.14, 0.14, across * size + 0.3, wallAxes(ctx, mid, side).yaw);
          }
        }
      }
    }
  }
}
