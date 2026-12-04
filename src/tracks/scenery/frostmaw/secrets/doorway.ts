/**
 * THE MAIN LOOP'S WALL AT A SECRET OPENING. The terrain leaves the whole window (60 m of wall) open; this rebuilds the glacier
 * face over that window in the same fracture columns and ledges as the cliffs beside it (../relief), leaving out only what stands
 * in the hidden route's own clear volume, so what is left is a door in an ice cliff instead of a hole with the sea behind it. The
 * Calving Flank's doorway and its way out are closed by plugs of the same ice until the glacier calves. The lit foot
 * of a plug runs on across it, and the fissures of the clues are carved into this same surface and laid in the grooves
 * (MouthWall.carve / point), so they sit in the ice.
 */
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { faceRelief } from '../relief';
import { crestAt } from '../terrainStyle';
import { frostmawSecretMouths } from './omit';
import { gridFacing } from './exterior';
import { type Clearance, type Room, mainFrame } from './kit';

const LEVELS = [-4, -0.6, 0.7, 2.1, 3.7, 5.4, 7.3, 9.4, 11.8, 14.4, 17.4, 20.8, 24.8, 29.5, 35, 42, 50, 60, 72, 86, 102, 120, 140, 160] as const;

/** The highest course of a face (index into LEVELS: 29.5 m) that a torn opening is eaten into. */
const TORN_TOP = 12;

export interface WallAt { x: number; y: number; z: number; /** unit vector into the channel */ nx: number; nz: number }

export interface WallWindow { s0: number; s1: number; side: 1 | -1 }

export class MouthWall {
  readonly s: number[] = [];
  readonly rows: number;
  readonly cols: number;
  readonly pts: Float32Array;
  readonly water: Float32Array;
  /** Quads (row, col) that stand in another channel's clear volume: the doorway itself. */
  readonly open: Uint8Array;
  readonly s0: number;
  readonly s1: number;
  readonly side: 1 | -1;

  /** The face over the room's doorway, or over `window` (a way out). */
  constructor(private readonly ctx: BuildContext, clear: Clearance, room: Room, window?: WallWindow) {
    const mouth = window ?? frostmawSecretMouths().find((m) => m.key === room.key)!;
    this.side = mouth.side === -1 ? -1 : 1;
    this.s0 = mouth.s0 - 4;
    this.s1 = mouth.s1 + 4;
    const step = ctx.q.quality === 'low' || ctx.q.quality === 'medium' ? 6 : 2.4;
    const n = Math.ceil((this.s1 - this.s0) / step) + 1;
    for (let i = 0; i < n; i++) this.s.push(this.s0 + ((this.s1 - this.s0) * i) / (n - 1));
    let crest = 12;
    for (const s of this.s) crest = Math.max(crest, crestAt(s) - mainFrame(ctx, s, 0).y);
    const coarse = ctx.q.quality === 'low' || ctx.q.quality === 'medium';
    const levels: number[] = LEVELS.filter((h, i) => h < crest - 3 && (!coarse || i < 4 || i % 2 === 0));
    levels.push(Math.max(levels[levels.length - 1]! + 2, crest));
    this.rows = n;
    this.cols = levels.length + 1; // the last column lies back over the clifftop
    // how far outside the channel edge the wall stands, measured just outside the window on both sides and carried across
    const profile = (s: number): number[] => {
      const f0 = mainFrame(ctx, s, 0);
      let d = 0;
      return levels.map((h) => {
        if (h <= 0) return h < -2 ? 1.2 : 0;
        for (let t = d; t <= 60; t += 0.75) {
          const f = mainFrame(ctx, s, this.side * (f0.halfWidth + t));
          const g = ctx.ground.heightAt(f.x, f.z);
          if (g > -900 && g - f0.cy >= h) { d = t; return t; }
        }
        d = Math.min(60, d + h * 0.02);
        return d;
      });
    };
    const a = profile(Math.max(0, this.s0 - 3));
    const b = profile(this.s1 + 3);
    this.pts = new Float32Array(this.rows * this.cols * 3);
    this.water = new Float32Array(this.rows * this.cols);
    for (let i = 0; i < n; i++) {
      const s = this.s[i]!;
      const t = i / (n - 1);
      const f0 = mainFrame(ctx, s, 0);
      const own = crestAt(s) - f0.cy;
      const join = Math.min(1, Math.min(t, 1 - t) * 7);
      for (let c = 0; c < this.cols; c++) {
        const cap = c === this.cols - 1;
        const lc = Math.min(c, levels.length - 1);
        const h = cap ? Math.min(levels[lc]!, own) + 1.5 : Math.min(levels[c]!, own);
        let d = a[lc]! + (b[lc]! - a[lc]!) * t + (cap ? 22 : 0);
        const probe = mainFrame(ctx, s, this.side * (f0.halfWidth + d));
        const broken = fbm3(probe.x * 0.09, h * 0.075, probe.z * 0.09, 3) * 0.7 + fbm3(probe.x * 0.28, h * 0.3, probe.z * 0.28, 2) * 0.3;
        if (h > 0.5 && !cap) d = Math.max(0, d + (broken - 0.46) * 4.6 * join + faceRelief(probe.x, f0.cy + h, probe.z, h) * join);
        const f = mainFrame(ctx, s, this.side * (f0.halfWidth + d));
        const k = (i * this.cols + c) * 3;
        this.pts[k] = f.x; this.pts[k + 1] = f0.cy + h; this.pts[k + 2] = f.z;
        this.water[i * this.cols + c] = f0.cy;
      }
    }
    this.open = new Uint8Array((this.rows - 1) * (this.cols - 1));
    for (let i = 0; i < this.rows - 1; i++) {
      for (let c = 0; c < this.cols - 1; c++) {
        if (clear.blockedQuad(this.pts, this.cols, i, c, 1.4, 0, this.s[i]!)) this.open[i * (this.cols - 1) + c] = 1;
      }
    }
  }

  /**
   * Break the opening's outline: its head eaten upward by a different amount at every step along it and its jambs undercut
   * above the water, so what the calving leaves is a ragged hole and never a window cut square. Only more of the face is
   * opened (the plug holds the same quads until it falls), never the cliff's foot, nothing above about 30 m (the ice set back
   * behind the opening has to cover what shows through) and nothing near the window's two ends.
   */
  tear(seed: number): void {
    const w = this.cols - 1; const R = this.rows - 1;
    const was = Uint8Array.from(this.open);
    const head = Array.from({ length: R }, (_, r) => { let top = -1; for (let c = 0; c < w; c++) if (was[r * w + c] === 1) top = c; return top; });
    const bite = (a: number, b: number): number => fbm3(a * 0.47 + seed, b * 0.63, seed * 0.31, 2);
    for (let r = 3; r < R - 3; r++) {
      // (a step beside the opening takes some of its neighbour's head, so the hole widens upward unevenly)
      const near = Math.max(head[r]!, (head[r - 1] ?? -1) - 2, (head[r + 1] ?? -1) - 2, (head[r - 2] ?? -1) - 4, (head[r + 2] ?? -1) - 4);
      if (near < 2) continue;
      const up = Math.max(0, Math.min(4, Math.round((bite(r, 1.7) - 0.36) * 9)));
      for (let c = Math.max(2, head[r]! + 1); c <= Math.min(w - 3, TORN_TOP, near + up); c++) this.open[r * w + c] = 1;
    }
  }

  private inward(s: number): { nx: number; nz: number } {
    const f = mainFrame(this.ctx, s, 0);
    return { nx: -this.side * f.rx, nz: -this.side * f.rz };
  }

  /** Cut grooves into the face along fissure lines (distance, height): `depth` metres at the line, easing out over `width`. */
  carve(lines: readonly CrackPoint[][], depth: number, width = 1.5): void {
    for (let i = 0; i < this.rows; i++) {
      const s = this.s[i]!;
      const n = this.inward(s);
      for (let c = 1; c < this.cols - 1; c++) {
        const k = (i * this.cols + c) * 3;
        const h = this.pts[k + 1]! - this.water[i * this.cols + c]!;
        let best = Infinity;
        for (const line of lines) {
          for (let j = 0; j + 1 < line.length; j++) {
            const p = line[j]!; const q = line[j + 1]!;
            const dx = q.s - p.s; const dy = q.h - p.h;
            const t = Math.max(0, Math.min(1, ((s - p.s) * dx + (h - p.h) * dy) / Math.max(1e-6, dx * dx + dy * dy)));
            best = Math.min(best, Math.hypot(s - p.s - dx * t, h - p.h - dy * t) / Math.max(0.35, p.w * 2));
          }
        }
        const cut = depth * Math.exp(-((best / width) ** 2));
        if (cut < 0.02) continue;
        this.pts[k] -= n.nx * cut; this.pts[k + 2] -= n.nz * cut;
      }
    }
  }

  /** The point of the rebuilt face at main distance s, `h` over the water, `proud` metres into the channel. */
  point(s: number, h: number, proud = 0): WallAt {
    const fi = Math.max(0, Math.min(this.rows - 1.001, ((s - this.s0) / (this.s1 - this.s0)) * (this.rows - 1)));
    const i = Math.floor(fi); const ti = fi - i;
    const f0 = mainFrame(this.ctx, s, 0);
    const y = f0.cy + h;
    let c = 0;
    while (c < this.cols - 3 && this.pts[(i * this.cols + c + 1) * 3 + 1]! < y) c++;
    const lo = this.pts[(i * this.cols + c) * 3 + 1]!; const hi = this.pts[(i * this.cols + c + 1) * 3 + 1]!;
    const tc = Math.max(0, Math.min(1, (y - lo) / Math.max(0.01, hi - lo)));
    const n = this.inward(s);
    // of the two ways the quad can be split into triangles, the surface furthest into the channel: laid on it, nothing sinks in
    const v = (ii: number, cc: number, a: number): number => this.pts[(ii * this.cols + cc) * 3 + a]!;
    const at = (a: number, split: boolean): number => {
      const p00 = v(i, c, a); const p01 = v(i, c + 1, a); const p10 = v(i + 1, c, a); const p11 = v(i + 1, c + 1, a);
      if (!split) return ti >= tc ? p00 + (p10 - p00) * ti + (p11 - p10) * tc : p00 + (p01 - p00) * tc + (p11 - p01) * ti;
      return ti + tc <= 1 ? p00 + (p10 - p00) * ti + (p01 - p00) * tc : p11 + (p01 - p11) * (1 - ti) + (p10 - p11) * (1 - tc);
    };
    const first = at(0, false) * n.nx + at(2, false) * n.nz >= at(0, true) * n.nx + at(2, true) * n.nz;
    return { x: at(0, !first) + n.nx * proud, y, z: at(2, !first) + n.nz * proud, nx: n.nx, nz: n.nz };
  }

  /** Whether there is face at main distance s, `h` over the water: inside the window and not in the doorway itself. */
  solidAt(s: number, h: number): boolean {
    if (s < this.s0 + 0.2 || s > this.s1 - 0.2) return false;
    const i = Math.max(0, Math.min(this.rows - 2, Math.floor(((s - this.s0) / (this.s1 - this.s0)) * (this.rows - 1))));
    const y = mainFrame(this.ctx, s, 0).y + h;
    let c = 0;
    while (c < this.cols - 3 && this.pts[(i * this.cols + c + 1) * 3 + 1]! < y) c++;
    if (y > this.pts[(i * this.cols + c + 1) * 3 + 1]! + 0.3) return false;
    return this.open[i * (this.cols - 1) + c] !== 1;
  }

  /**
   * Emit the face: the permanent surround into `wall`, the doorway's own quads into `plug` when one is wanted. Where another
   * channel's water lies over the face (`sunk.level` answers it at a point), what is wholly under that water goes into
   * `sunk.into`: seen down through it, lit glacier ice showed there as pale angular slabs.
   */
  build(wall: GeoBuilder, plug: GeoBuilder | null, sunk?: { into: GeoBuilder; level: (x: number, z: number, s: number) => number }): void {
    const into = (): [number, number, number] => {
      const n = this.inward((this.s0 + this.s1) / 2);
      return [n.nx, 0.12, n.nz];
    };
    const n = into();
    const drowned = new Uint8Array(this.open.length);
    if (sunk) {
      for (let r = 0; r + 1 < this.rows; r++) {
        for (let c = 0; c + 1 < this.cols; c++) {
          let x = 0; let z = 0; let top = -Infinity;
          for (const i of [r * this.cols + c, r * this.cols + c + 1, (r + 1) * this.cols + c, (r + 1) * this.cols + c + 1]) {
            x += this.pts[i * 3]! / 4; z += this.pts[i * 3 + 2]! / 4; top = Math.max(top, this.pts[i * 3 + 1]!);
          }
          const level = sunk.level(x, z, this.s[r]!);
          if (level < Infinity && top < level - 0.25) drowned[r * (this.cols - 1) + c] = 1;
        }
      }
      // (what is under that water is told so: it takes no snow and none of the twilight's bounce)
      const deep = Float32Array.from(this.water, (w, i) => {
        const level = sunk.level(this.pts[i * 3]!, this.pts[i * 3 + 2]!, this.s[Math.floor(i / this.cols)]!);
        return level < Infinity ? Math.max(w, level) : w;
      });
      gridFacing(sunk.into, this.rows, this.cols, this.pts, () => n, deep, (r, c) => {
        const q = r * (this.cols - 1) + c;
        return this.open[q] === 1 || drowned[q] !== 1;
      });
    }
    gridFacing(wall, this.rows, this.cols, this.pts, () => n, this.water, (r, c) => this.open[r * (this.cols - 1) + c] === 1 || drowned[r * (this.cols - 1) + c] === 1);
    if (plug) gridFacing(plug, this.rows, this.cols, this.pts, () => n, this.water, (r, c) => this.open[r * (this.cols - 1) + c] !== 1);
  }

  /**
   * The lit foot of the wall across the part of the window a plug stands in (the markers draw it over the solid face on either
   * side, and stop where the doorway is open water): `plug` gets the stretches in front of the doorway's own quads.
   */
  footLine(plug: GeoBuilder): void {
    const a = this.s0 + 2.5; const b = this.s1 - 2.5;
    const n = Math.max(2, Math.ceil((b - a) / 3.2));
    for (let i = 0; i < n; i++) {
      const s = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n] as const;
      const row = Math.max(0, Math.min(this.rows - 2, Math.floor((((s[0] + s[1]) / 2 - this.s0) / (this.s1 - this.s0)) * (this.rows - 1))));
      if (this.open[row * (this.cols - 1) + 1] !== 1 && this.open[row * (this.cols - 1) + 2] !== 1) continue;
      const pts = new Float32Array(12);
      s.forEach((ss, k) => {
        const f0 = mainFrame(this.ctx, ss, 0);
        [0.32, 0.68].forEach((h, c) => {
          const f = mainFrame(this.ctx, ss, this.side * (f0.halfWidth - 0.24), h);
          pts.set([f.x, f.y, f.z], (k * 2 + c) * 3);
        });
      });
      plug.grid(2, 2, pts, { flip: this.side < 0 });
    }
  }
}

export interface CrackPoint { s: number; h: number; w: number }

/**
 * A branching fissure in the (distance, height) plane of a face: a jagged trunk from `s, h` heading `angle` (0 along the track,
 * PI/2 straight up), forking as it thins. Deterministic in `rnd`.
 */
export function fissure(rnd: () => number, s: number, h: number, angle: number, length: number, width: number, depth = 2): CrackPoint[][] {
  const out: CrackPoint[][] = [];
  const line: CrackPoint[] = [{ s, h, w: width }];
  let a = angle;
  let ps = s; let ph = h;
  const steps = Math.max(3, Math.round(length / 1.1));
  for (let i = 1; i <= steps; i++) {
    a += (rnd() - 0.5) * 1.5;
    a = a * 0.72 + angle * 0.28;
    const d = (length / steps) * (0.6 + rnd() * 0.8);
    ps += Math.cos(a) * d; ph += Math.sin(a) * d;
    const w = width * (1 - (i / steps) * 0.9) * (0.65 + rnd() * 0.7);
    line.push({ s: ps, h: ph, w });
    if (depth > 0 && i < steps - 1 && rnd() < 0.2) {
      out.push(...fissure(rnd, ps, ph, a + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.6), length * (0.22 + rnd() * 0.2), w * 0.6, depth - 1));
    }
  }
  out.unshift(line);
  return out;
}

/**
 * Lay fissures into a face as two thin strips each: a shadowed blue seam, and inside it a hair of inner glow that shows only in
 * stretches (deeper here, closed there). Both follow the (carved) surface closely, so they read as light from inside a crack in
 * the ice, never as a drawing on a panel. `solidOnly`: no plug stands in this face's doorway, so a crack is drawn only where
 * there is face to carry it (over the open doorway or past the window's edge it would hang in the sky as a black wire).
 */
export function layFissures(wall: MouthWall, lines: readonly CrackPoint[][], core: GeoBuilder, seam: GeoBuilder, solidOnly = false): void {
  for (const raw of lines) {
    if (raw.length < 2) continue;
    // a point every half metre or so, so the strip bends with the face
    const line: CrackPoint[] = [raw[0]!];
    for (let i = 1; i < raw.length; i++) {
      const p = raw[i - 1]!; const q = raw[i]!;
      const m = Math.max(1, Math.ceil(Math.hypot(q.s - p.s, q.h - p.h) / 0.6));
      for (let k = 1; k <= m; k++) {
        const t = k / m;
        line.push({ s: p.s + (q.s - p.s) * t, h: p.h + (q.h - p.h) * t, w: p.w + (q.w - p.w) * t });
      }
    }
    // where the glow shows: a slow irregular rhythm along the crack, never the same twice
    const lit = (r: number): boolean => {
      const p = line[r]!;
      return Math.sin(p.s * 4.1 + p.h * 1.7) + Math.sin(p.h * 2.9 - p.s * 1.3) < -0.35;
    };
    for (const [b, scale, proud, broken] of [[seam, 0.82, 0.1, false], [core, 0.18, 0.16, true]] as const) {
      const pts = new Float32Array(line.length * 2 * 3);
      for (let i = 0; i < line.length; i++) {
        const p = line[i]!;
        const q = line[Math.min(line.length - 1, i + 1)]!; const o = line[Math.max(0, i - 1)]!;
        let ds = q.s - o.s; let dh = q.h - o.h;
        const l = Math.hypot(ds, dh) || 1; ds /= l; dh /= l;
        const half = (p.w * scale) / 2;
        for (const [c, k] of [[-1, 0], [1, 1]] as const) {
          const v = wall.point(p.s - dh * half * c, Math.max(0.15, p.h + ds * half * c), proud);
          pts.set([v.x, v.y, v.z], (i * 2 + k) * 3);
        }
      }
      const n = wall.point(line[0]!.s, line[0]!.h);
      const bare = (r: number): boolean => solidOnly && [r, Math.min(line.length - 1, r + 1)].some((i) => !wall.solidAt(line[i]!.s, line[i]!.h));
      gridFacing(b, line.length, 2, pts, () => [n.nx, 0, n.nz], new Float32Array(line.length * 2).fill(b.waterY), (r) => bare(r) || (broken && lit(r)));
    }
  }
}
