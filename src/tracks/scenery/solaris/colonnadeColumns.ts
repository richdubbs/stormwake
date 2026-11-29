/**
 * Classical columns of the Sunken Colonnade: fluted Corinthian shafts with entasis, attic bases, acanthus capitals,
 * broken stumps, toppled shafts and drums, entablature and pediment fragments. Everything is modelled in a local
 * frame (y up, origin on the ground at the foot of the plinth) and merged into the kit through `Out`.
 */
import type { MaterialKind } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { LF, type Out, TAU, clamp, rr, segs, smooth } from './colonnadeKit';

/** Concave-sided square abacus outline (CCW), half size hs. */
function abacusProfile(hs: number, inset: number): number[] {
  return [hs, -hs, hs - inset, 0, hs, hs, 0, hs - inset, -hs, hs, -hs + inset, 0, -hs, -hs, 0, -hs + inset];
}

const SHAFT_T = [0, 0.04, 0.11, 0.5, 0.89, 0.96, 1];
const SHAFT_F = [0, 0.7, 1, 1, 1, 0.7, 0];

export interface ShaftOpts {
  /** Number of flutes and grid columns per flute. */
  flutes: number;
  perFlute: number;
  /** Ragged slanted fracture at the top (depth in metres) instead of a flat end. */
  fracture?: number;
  seed: number;
  /** Top radius factor (taper), default 0.86. */
  taper?: number;
  /** Flute depth as a fraction of the radius. */
  fluteDepth?: number;
}

/** Fluted, tapered shaft with entasis from y0 to y1 about the local Y axis. */
export function shaft(g: GeoBuilder, m: THREE.Matrix4, R: number, y0: number, y1: number, o: ShaftOpts): void {
  const rows = SHAFT_T.length;
  const cols = o.flutes * o.perFlute + 1;
  const pts = new Float32Array(rows * cols * 3);
  const taper = 1 - (o.taper ?? 0.86);
  const fd = o.fluteDepth ?? 0.07;
  const a0 = (o.seed % 7) * 0.9;
  const D = o.fracture ?? 0;
  for (let i = 0; i < rows; i++) {
    const t = SHAFT_T[i]!;
    const rb = R * (1 - taper * t + 0.025 * Math.sin(Math.PI * t));
    for (let j = 0; j < cols; j++) {
      const a = (j / (cols - 1)) * TAU;
      const r = rb * (1 - fd * SHAFT_F[i]! * (0.5 + 0.5 * Math.cos(o.flutes * a)));
      let yTop = y1;
      if (D > 0) {
        const n = fbm3(Math.cos(a) * 2 + o.seed, Math.sin(a) * 2, o.seed * 0.7, 2) - 0.5;
        yTop = y1 - Math.max(0, 0.5 * D * (1 - Math.cos(a - a0)) + n * 0.6 * D);
      }
      const k = (i * cols + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = y0 + t * (yTop - y0);
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  g.grid(rows, cols, pts, { closeCols: true, flip: true }, m);
}

/** Attic base: plinth block + torus / scotia / torus moulding. Returns the height above the plinth bottom. */
export function columnBase(o: Out, F: LF, R: number, detail: number, kind: MaterialKind = 'marble', x = 0, z = 0): number {
  const g = o.surf(kind);
  const plinth = 0.32 * R;
  g.box(F.m(x, plinth / 2 - 0.4 * R, z, 2.7 * R, plinth + 0.8 * R, 2.7 * R));
  const P = [0.01, 0, 1.3, 0, 1.3, 0.08, 1.24, 0.16, 1.12, 0.22, 1.06, 0.26, 1.14, 0.32, 1.12, 0.4, 1.0, 0.46, 0.98, 0.5, 0.01, 0.5];
  const prof = P.map((v, i) => v * R * (i % 2 === 0 ? 1 : 1));
  g.lathe(F.m(x, plinth, z), prof, segs(14, detail, 8));
  return plinth + 0.5 * R;
}

/** Corinthian capital: astragal, bell, two tiers of acanthus leaves, corner volutes and a concave abacus. */
export function capital(o: Out, F: LF, y: number, rt: number, detail: number, full: boolean, kind: MaterialKind = 'marble'): number {
  const g = o.surf(kind);
  const capH = 1.7 * rt;
  const seg = segs(full ? 14 : 10, detail, 8);
  const P = [0.01, 0, 0.93, 0, 0.93, 0.05, 1.0, 0.08, 1.0, 0.13, 0.9, 0.17, 0.97, 0.3, 1.08, 0.5, 1.2, 0.78, 1.25, 0.93, 1.27, 1.0, 0.01, 1.0];
  const prof = P.map((v, i) => (i % 2 === 0 ? v * rt : v * capH));
  g.lathe(F.m(0, y, 0), prof, seg);
  const ab = 0.3 * rt;
  if (full) {
    const nL = segs(8, detail, 6);
    const tiers: Array<[number, number, number, number, number, number, number, number, number]> = [
      // [y0, r0, hw0,   y1, r1, hw1,   y2, r2, hw2] as fractions of capH / rt
      [0.1, 0.96, 0.3, 0.3, 1.1, 0.37, 0.55, 1.29, 0.06],
      [0.36, 1.1, 0.25, 0.6, 1.22, 0.3, 0.86, 1.37, 0.05],
    ];
    tiers.forEach((t, tier) => {
      for (let k = 0; k < nL; k++) {
        const phi = (k / nL) * TAU + (tier === 1 ? Math.PI / nL : 0);
        const c = Math.cos(phi);
        const s = Math.sin(phi);
        const pts = new Float32Array(9 * 3);
        for (let j = 0; j < 3; j++) {
          const yy = y + t[j * 3]! * capH;
          const r = t[j * 3 + 1]! * rt;
          const hw = t[j * 3 + 2]! * rt;
          for (let i = 0; i < 3; i++) {
            const off = (i - 1) * hw;
            const rad = r + (i === 1 ? 0.05 * rt : 0);
            const idx = (j * 3 + i) * 3;
            pts[idx] = c * rad - s * off;
            pts[idx + 1] = yy + (i === 1 ? 0.03 * capH : 0);
            pts[idx + 2] = s * rad + c * off;
          }
        }
        g.grid(3, 3, pts, { flip: true }, F.base);
      }
    });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      g.box(F.m(Math.cos(a) * rt * 1.18, y + capH * 0.93, Math.sin(a) * rt * 1.18, 0.55 * rt, 0.42 * rt, 0.55 * rt, -a, 0.35, 0));
    }
  }
  g.prism(F.m(0, y + capH + ab / 2, 0, 1, 1, 1, Math.PI / 8, Math.PI / 2, 0), abacusProfile(rt * 1.42, rt * 0.12), ab);
  return capH + ab;
}

export interface ColumnOpts {
  R: number;
  /** Total height of a standing column (plinth to abacus). */
  H: number;
  seed: number;
  kind?: MaterialKind;
  full?: boolean;
}

function fluteSpec(R: number, full: boolean): { flutes: number; perFlute: number } {
  return full ? { flutes: R >= 1.3 ? 12 : 10, perFlute: 3 } : { flutes: 8, perFlute: 2 };
}

/** Standing fluted column with base and capital; local origin at the plinth bottom. */
export function standingColumn(o: Out, F: LF, c: ColumnOpts, detail: number): void {
  const kind = c.kind ?? 'marble';
  const full = c.full ?? true;
  const rt = c.R * 0.86;
  const bh = columnBase(o, F, c.R, detail, kind);
  const capTotal = 1.7 * rt + 0.3 * rt;
  const y1 = c.H - capTotal;
  const fl = fluteSpec(c.R, full);
  shaft(o.surf(kind), F.m(0, 0, 0), c.R * 0.98, bh - 0.02, y1 + 0.02, { ...fl, seed: c.seed });
  capital(o, F, y1, rt, detail, full, kind);
}

/** Broken column: base plus a shaft ending in a ragged fracture at height `h`. */
export function stumpColumn(o: Out, F: LF, c: ColumnOpts, h: number, detail: number): void {
  const kind = c.kind ?? 'marble';
  const bh = columnBase(o, F, c.R, detail, kind);
  const fl = fluteSpec(c.R, true);
  shaft(o.surf(kind), F.m(0, 0, 0), c.R * 0.98, bh - 0.02, Math.max(bh + 0.6, h), { ...fl, seed: c.seed, fracture: Math.min(1.4, (h - bh) * 0.45) });
}

/**
 * A toppled shaft lying along local +Z (rotate the frame to aim it): from z0 to z1 at height `y` above the frame
 * origin, with flat caps. `ragged` gives the far end a fracture. The shaft is the standard fluted taper.
 */
export function lyingShaft(
  o: Out, F: LF, R: number, x: number, y: number, z0: number, z1: number, seed: number, detail: number,
  opts: { ragged?: boolean; kind?: MaterialKind; roll?: number; taperFrom?: number; taperTo?: number } = {},
): void {
  const kind = opts.kind ?? 'marble';
  const g = o.surf(kind);
  const len = z1 - z0;
  const tf = opts.taperFrom ?? 0;
  const tt = opts.taperTo ?? 1;
  const r0 = R * (1 - 0.14 * tf);
  const r1 = R * (1 - 0.14 * tt);
  const fl = fluteSpec(R, true);
  const taper = clamp(1 - r1 / r0, 0, 0.3);
  const M = F.m(x, y, z0, 1, 1, 1, 0, Math.PI / 2, opts.roll ?? 0);
  shaft(g, M, r0, 0, len, { ...fl, seed, taper: 1 - taper, fracture: opts.ragged ? Math.min(1.2, len * 0.3) : 0, fluteDepth: 0.07 });
  const sg = segs(12, detail, 8);
  g.cyl(F.m(x, y, z0, 1, 1, 1, 0, Math.PI / 2, 0), r0 * 0.995, r0 * 0.995, 0.03, sg, 'bottom');
  if (!opts.ragged) g.cyl(F.m(x, y, z1, 1, 1, 1, 0, Math.PI / 2, 0), r1 * 0.995, r1 * 0.995, 0.03, sg, 'top');
}

/** A short drum (column section) lying or tilted, half buried: used as scatter. */
export function drum(o: Out, F: LF, R: number, h: number, seed: number, detail: number, kind: MaterialKind = 'marble'): void {
  const g = o.surf(kind);
  const sg = segs(14, detail, 8);
  const fl = { flutes: 10, perFlute: 2 };
  shaft(g, F.m(0, 0, 0), R, 0, h, { ...fl, seed, taper: 0.97 });
  g.cyl(F.m(0, 0, 0), R * 0.99, R * 0.99, h, sg, 'both');
}

/** Toppled capital lying on its side. */
export function fallenCapital(o: Out, F: LF, rt: number, detail: number, kind: MaterialKind = 'marble'): void {
  capital(o, F, 0, rt, detail, true, kind);
}

/**
 * Entablature fragment lying along local X: architrave (two fascias), a frieze of alternating triglyph/metope blocks
 * and a cornice with mutules. Origin at the bottom centre.
 */
export function entablature(o: Out, F: LF, len: number, scale: number, detail: number): void {
  const g = o.surf('marble');
  const lime = o.surf('limestone');
  const a = 1.5 * scale;
  g.box(F.m(0, a / 2, 0, len, a, 1.5 * scale));
  g.box(F.m(0, a + 0.08 * scale, 0, len, 0.16 * scale, 1.62 * scale));
  g.box(F.m(0, a + 0.22 * scale, 0, len, 0.12 * scale, 1.72 * scale));
  const fy = a + 0.28 * scale;
  const fh = 1.3 * scale;
  g.box(F.m(0, fy + fh / 2, 0, len, fh, 1.3 * scale));
  const n = Math.max(2, Math.floor(len / (1.9 * scale * (detail < 0.7 ? 1.4 : 1))));
  for (let i = 0; i < n; i++) {
    const x = -len / 2 + (len * (i + 0.5)) / n;
    lime.box(F.m(x, fy + fh / 2, 0.7 * scale, 0.7 * scale, fh * 0.92, 0.18 * scale));
  }
  const cy = fy + fh;
  g.box(F.m(0, cy + 0.12 * scale, 0, len, 0.24 * scale, 1.5 * scale));
  g.box(F.m(0, cy + 0.5 * scale, 0.28 * scale, len, 0.5 * scale, 1.95 * scale));
  g.box(F.m(0, cy + 0.8 * scale, 0.5 * scale, len, 0.14 * scale, 2.4 * scale));
}

/** A slanted tapering fragment of a triangular pediment (raking cornice + tympanum) lying flat. */
export function pedimentPiece(o: Out, F: LF, len: number, scale: number): void {
  const g = o.surf('marble');
  const h = 0.22 * len;
  // tympanum: trapezoid cut from the triangle (local XY, extruded along Z)
  g.prism(F.m(0, 0, 0), [-len / 2, 0, len / 2, 0, len / 2, h * 0.55, -len / 2, h], 0.5 * scale);
  g.prism(F.m(0, 0, 0.42 * scale), [-len / 2, h, len / 2, h * 0.55, len / 2, h * 0.55 + 0.5 * scale, -len / 2, h + 0.5 * scale], 0.7 * scale);
}

/** Square tapering pier with a cap block, base and fluting grooves; origin at the bottom centre. */
export function squarePier(o: Out, F: LF, w: number, h: number, seed: number, broken: number, kind: MaterialKind = 'marble'): void {
  const g = o.surf(kind);
  const lime = o.surf('limestone');
  lime.box(F.m(0, 0.45, 0, w * 1.3, 1.1, w * 1.3));
  g.box(F.m(0, 1.2, 0, w * 1.16, 0.3, w * 1.16));
  const top = h * (1 - broken);
  // shaft as a prism of 8 sides with chamfered corners
  const hw = w / 2;
  const ch = w * 0.14;
  const prof = [-hw + ch, -hw, hw - ch, -hw, hw, -hw + ch, hw, hw - ch, hw - ch, hw, -hw + ch, hw, -hw, hw - ch, -hw, -hw + ch];
  g.prism(F.m(0, 1.3, 0, 1, 1, 1, 0, -Math.PI / 2, 0), prof, top - 1.3);
  if (broken < 0.05) {
    g.box(F.m(0, h - 0.2, 0, w * 1.3, 0.4, w * 1.3));
    g.box(F.m(0, h + 0.2, 0, w * 1.5, 0.45, w * 1.5));
    g.box(F.m(0, h + 0.6, 0, w * 1.2, 0.35, w * 1.2));
  } else {
    const rnd = (k: number): number => fbm3(seed * 3.1 + k, k * 0.7, seed, 2);
    for (let k = 0; k < 3; k++) {
      g.box(F.m((rnd(k) - 0.5) * w * 0.5, top + 0.1, (rnd(k + 5) - 0.5) * w * 0.5, w * 0.35, 0.3, w * 0.4, rnd(k + 9) * 3, 0.15, 0.1));
    }
  }
}

export { rr, smooth };
