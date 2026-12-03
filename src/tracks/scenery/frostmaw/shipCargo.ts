/**
 * Deck cargo, in the ship's own frame: stores under a lashed and creased tarpaulin, a stack of crates under a cargo net, and an
 * insulated container with its ribs and door bars.
 */
import { COAT, type Coat } from './shipPaint';
import type { V, Yard } from './shipYard';

/** A point of a load turned by `yaw` about (x, at, z). */
function turned(x: number, at: number, z: number, yaw: number): (lx: number, ly: number, lz: number) => V {
  const c = Math.cos(yaw); const s = Math.sin(yaw);
  return (lx, ly, lz) => [x + c * lx + s * lz, at + ly, z - s * lx + c * lz];
}

/** Stores under a tarpaulin: a draped, creased sheet over a lumpy load, its hem pegged to the deck, with ropes over it. */
export function sheeted(y: Yard, x: number, at: number, z: number, wide: number, long: number, high: number, yaw: number, coat: Coat): void {
  const p = turned(x, at, z, yaw);
  const n = y.tier === 2 ? 8 : 4;
  const rows: V[][] = [];
  for (let j = 0; j <= n; j++) {
    const v = j / n - 0.5;
    const row: V[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n - 0.5;
      const edge = Math.min(0.5 - Math.abs(u), 0.5 - Math.abs(v)) * 2;
      const hem = edge < 1e-6;
      const up = Math.min(1, edge * 4.2);
      const lump = (u < 0.05 ? 1 : 0.72) * (v > -0.12 ? 1 : 0.86);
      const h = hem ? 0.06 : high * up * lump + (y.rnd() - 0.5) * 0.14;
      const spread = hem ? 1.16 + y.rnd() * 0.08 : 1 + (1 - up) * 0.06;
      row.push(p(u * wide * spread, h, v * long * spread));
    }
    rows.push(row);
  }
  y.sheet('fit', coat, rows);
  // ropes over the top from side to side, following the sheet
  for (const j of [Math.round(n * 0.25), Math.round(n * 0.75)]) {
    const row = rows[j]!;
    for (let i = 0; i < n; i++) {
      const a = row[i]!; const b = row[i + 1]!;
      y.rope([a[0], a[1] + 0.045, a[2]], [b[0], b[1] + 0.045, b[2]], 0.03);
    }
  }
}

/** Slatted crates stacked two high under a cargo net. */
export function netted(y: Yard, x: number, at: number, z: number, wide: number, long: number, yaw: number): void {
  const p = turned(x, at, z, yaw);
  const box = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, coat: Coat, turn = 0): void => {
    const c = p(lx, ly + sy / 2, lz);
    y.box('fit', coat, c[0], c[1], c[2], sx, sy, sz, yaw + turn);
    if (y.tier === 0) return;
    y.box('fit', COAT.dark, c[0], c[1], c[2], sx * 1.03, sy * 0.1, sz * 1.03, yaw + turn);
    if (y.tier === 2) for (const f of [-0.28, 0.28]) {
      const s = p(lx + f * sx, ly + sy / 2, lz);
      y.box('fit', COAT.wood, s[0], s[1], s[2], sx * 0.09, sy * 1.04, sz * 1.04, yaw + turn);
    }
  };
  const w = wide / 2; const l = long / 2;
  box(-w * 0.46, 0.1, -l * 0.48, wide * 0.5, 0.82, long * 0.46, COAT.wood, 0.04);
  box(w * 0.48, 0.1, -l * 0.44, wide * 0.46, 0.7, long * 0.5, COAT.canvas, -0.05);
  box(-w * 0.4, 0.1, l * 0.5, wide * 0.56, 0.74, long * 0.44, COAT.grey, -0.03);
  box(w * 0.5, 0.1, l * 0.52, wide * 0.44, 0.88, long * 0.42, COAT.wood, 0.07);
  box(-w * 0.2, 0.92, -l * 0.18, wide * 0.56, 0.66, long * 0.48, COAT.orange, 0.12);
  box(w * 0.3, 0.98, l * 0.4, wide * 0.4, 0.56, long * 0.34, COAT.wood, -0.14);
  // pallet runners
  for (const f of y.tier === 0 ? [] : [-0.7, 0, 0.7]) {
    const c = p(f * w, 0.05, 0);
    y.box('fit', COAT.wood, c[0], c[1], c[2], 0.2, 0.1, long * 1.04, yaw);
  }
  // the net: strands up one side, over the top and down the other, both ways
  if (y.tier < 2) return;
  const roof = (lx: number, lz: number): number => 1.5 + 0.22 * (1 - Math.abs(lz / l)) - 0.2 * Math.abs(lx / w);
  const strand = (pts: V[]): void => {
    for (let i = 0; i + 1 < pts.length; i++) y.rope(pts[i]!, pts[i + 1]!, 0.022);
  };
  const step = 0.46;
  for (let lz = -l + 0.2; lz <= l - 0.15; lz += step) {
    strand([p(-w - 0.3, 0.02, lz), p(-w * 1.02, roof(w, lz) - 0.36, lz), p(0, roof(0, lz), lz), p(w * 1.02, roof(w, lz) - 0.36, lz), p(w + 0.3, 0.02, lz)]);
  }
  for (let lx = -w + 0.2; lx <= w - 0.15; lx += step) {
    strand([p(lx, 0.02, -l - 0.3), p(lx, roof(lx, l) - 0.2, -l * 1.02), p(lx, roof(lx, 0), 0), p(lx, roof(lx, l) - 0.2, l * 1.02), p(lx, 0.02, l + 0.3)]);
  }
}

/** A short insulated container, ribbed down its sides, with its door bars on the after end. */
export function container(y: Yard, x: number, at: number, z: number, long: number, yaw: number, coat: Coat): void {
  const p = turned(x, at, z, yaw);
  const wide = 2.1; const high = 2.2;
  const mid = p(0, high / 2 + 0.16, 0);
  y.box('shell', coat, mid[0], mid[1], mid[2], wide, high, long, yaw);
  const roof = p(0, high + 0.2, 0);
  y.box('fit', COAT.grey, roof[0], roof[1], roof[2], wide + 0.1, 0.1, long + 0.1, yaw);
  const ribs = y.tier === 2 ? Math.floor(long / 0.4) : y.tier === 1 ? 4 : 0;
  for (const s of [-1, 1]) {
    for (let i = 0; i < ribs; i++) {
      const r = p(s * (wide / 2 + 0.035), high / 2 + 0.16, -long / 2 + ((i + 0.5) / ribs) * long);
      y.box('fit', coat, r[0], r[1], r[2], 0.07, high - 0.24, 0.14, yaw);
    }
    for (const e of [-1, 1]) {
      const post = p(s * wide / 2, high / 2 + 0.16, (e * long) / 2);
      y.box('fit', COAT.dark, post[0], post[1], post[2], 0.17, high + 0.1, 0.17, yaw);
    }
    const skid = p(s * wide * 0.36, 0.08, 0);
    y.box('fit', COAT.dark, skid[0], skid[1], skid[2], 0.22, 0.16, long * 0.96, yaw);
  }
  for (const f of [-0.62, -0.2, 0.2, 0.62]) {
    y.wire(p(f * wide / 2, 0.28, long / 2 + 0.06), p(f * wide / 2, high + 0.04, long / 2 + 0.06), 0.035, 0, COAT.grey);
  }
  const mark = p(0, high * 0.62, long / 2 + 0.055);
  y.box('fit', COAT.mark, mark[0], mark[1], mark[2], wide * 0.86, 0.12, 0.02, yaw);
}
