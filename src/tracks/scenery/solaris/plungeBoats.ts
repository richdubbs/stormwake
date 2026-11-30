/**
 * Procedural boats for the cove: lofted hulls (smooth normals, flared sides, raised sheer, pointed bow), sail
 * yachts with lofted sails, motor cruisers, a two-masted schooner, a passenger ferry and low-detail distant
 * yachts. Local frame: origin on the waterline at mid-length, bow toward -Z, +X starboard.
 * Each builder returns spectator slots (world positions on the decks) for the instanced crowd.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { HALF_PI, LF } from './plungeKit';

export interface Slot { x: number; y: number; z: number; yaw: number }

type Rnd = () => number;

interface Mats {
  hull: GeoBuilder; cabin: GeoBuilder; sail: GeoBuilder; sail2: GeoBuilder; dark: GeoBuilder; metal: GeoBuilder; deck: GeoBuilder;
}

function mats(ctx: BuildContext, x: number, z: number): Mats {
  const k = ctx.kit;
  return {
    hull: k.surface('yachtWhite', x, z), cabin: k.surface('yachtWhite', x, z), sail: k.surface('canvasCyan', x, z),
    sail2: k.surface('yachtWhite', x, z), dark: k.surface('darkConcrete', x, z), metal: k.surface('bronze', x, z), deck: k.surface('timber', x, z),
  };
}

/** Sections of a hull: half beam, sheer height as functions of t (0 stern .. 1 bow). */
function halfBeam(t: number, B: number, blunt: number): number {
  const full = B / 2;
  if (t < 0.55) return full * (blunt + (1 - blunt) * Math.sin((t / 0.55) * HALF_PI));
  const k = (t - 0.55) / 0.45;
  return full * Math.pow(Math.cos(k * HALF_PI), 0.85);
}

function hull(
  m: Mats, lf: LF, L: number, B: number, fb: number, draft: number, rows: number, blunt = 0.78, stripe = true,
): void {
  const cols = 7;
  const pts = new Float32Array(rows * cols * 3);
  const deckPts = new Float32Array(rows * 2 * 3);
  const strP = new Float32Array(rows * 2 * 3);
  const strS = new Float32Array(rows * 2 * 3);
  for (let r = 0; r < rows; r++) {
    const t = r / (rows - 1);
    const z = L / 2 - t * L;
    const b = halfBeam(t, B, blunt);
    const d = fb * (0.92 + 0.34 * t * t);
    const sec: number[] = [
      -b, d, -b * 0.96, 0.04, -b * 0.74, -draft * 0.7, 0, -draft, b * 0.74, -draft * 0.7, b * 0.96, 0.04, b, d,
    ];
    for (let c = 0; c < cols; c++) {
      const o = (r * cols + c) * 3;
      pts[o] = sec[c * 2]!; pts[o + 1] = sec[c * 2 + 1]!; pts[o + 2] = z;
    }
    const o2 = r * 6;
    deckPts[o2] = -b * 0.995; deckPts[o2 + 1] = d + 0.02; deckPts[o2 + 2] = z;
    deckPts[o2 + 3] = b * 0.995; deckPts[o2 + 4] = d + 0.02; deckPts[o2 + 5] = z;
    // sheer stripe on both topsides (slightly proud)
    strP[o2] = -b * 1.012; strP[o2 + 1] = d * 0.46; strP[o2 + 2] = z;
    strP[o2 + 3] = -b * 1.012; strP[o2 + 4] = d * 0.7; strP[o2 + 5] = z;
    strS[o2] = b * 1.012; strS[o2 + 1] = d * 0.46; strS[o2 + 2] = z;
    strS[o2 + 3] = b * 1.012; strS[o2 + 4] = d * 0.7; strS[o2 + 5] = z;
  }
  const M = lf.m(0, 0, 0);
  m.hull.grid(rows, cols, pts, { flip: true }, M);
  m.deck.grid(rows, 2, deckPts, {}, M);
  if (stripe) {
    m.sail.grid(rows, 2, strP, { flip: true }, M);
    m.sail.grid(rows, 2, strS, {}, M);
  }
  // transom
  const b0 = halfBeam(0, B, blunt);
  const d0 = fb * 0.92;
  m.hull.prism(lf.m(0, 0, L / 2 - 0.02, 1, 1, 1), [-b0, d0, -b0 * 0.96, 0.04, -b0 * 0.74, -draft * 0.7, 0, -draft, b0 * 0.74, -draft * 0.7, b0 * 0.96, 0.04, b0, d0], 0.06);
}

/** Triangular sail lofted with a belly; both faces. Points are local; p0 = tack, p1 = head, p2 = clew. */
function sailTri(
  g: GeoBuilder, lf: LF, tack: [number, number, number], head: [number, number, number], clew: [number, number, number],
  belly: number, rows = 5, cols = 3,
): void {
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    // luff runs tack -> head; the leech runs clew -> head: lerp both and span between them
    const lx = tack[0] + (head[0] - tack[0]) * t;
    const ly = tack[1] + (head[1] - tack[1]) * t;
    const lz = tack[2] + (head[2] - tack[2]) * t;
    const cx = clew[0] + (head[0] - clew[0]) * t;
    const cy = clew[1] + (head[1] - clew[1]) * t;
    const cz = clew[2] + (head[2] - clew[2]) * t;
    for (let j = 0; j < cols; j++) {
      const a = j / (cols - 1);
      const o = (i * cols + j) * 3;
      pts[o] = lx + (cx - lx) * a + Math.sin(a * Math.PI) * belly * (1 - t * 0.6);
      pts[o + 1] = ly + (cy - ly) * a;
      pts[o + 2] = lz + (cz - lz) * a;
    }
  }
  const M = lf.m(0, 0, 0);
  g.grid(rows, cols, pts, {}, M);
  g.grid(rows, cols, pts, { flip: true }, M);
}

function rod(g: GeoBuilder, lf: LF, a: [number, number, number], b: [number, number, number], r: number): void {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.asin(dy / len);
  g.box(lf.m((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, r, r, len, yaw, pitch, 0));
}

function slotsAlong(lf: LF, out: Slot[], x0: number, x1: number, z0: number, z1: number, y: number, n: number, yaw: number, rnd: Rnd): void {
  for (let i = 0; i < n; i++) {
    const p = lf.p(x0 + (x1 - x0) * rnd(), y, z0 + (z1 - z0) * rnd());
    out.push({ x: p.x, y: p.y, z: p.z, yaw: yaw + (rnd() - 0.5) * 1.4 });
  }
}

// ───────────────────────────── sail yacht ─────────────────────────────

export function sailYacht(ctx: BuildContext, x: number, y: number, z: number, yaw: number, L: number, rnd: Rnd): Slot[] {
  const lf = new LF(x, y, z, yaw);
  const m = mats(ctx, x, z);
  const B = L * (0.28 + rnd() * 0.04);
  const fb = L * 0.075;
  const rows = ctx.q.detail > 0.8 ? 9 : 6;
  hull(m, lf, L, B, fb, 0.5 + L * 0.02, rows);
  const dk = fb * 1.05;
  // coachroof + windows + hatch + cockpit well
  m.cabin.prism(lf.m(0, dk, L * 0.05, 1, 1, 1), [-B * 0.38, 0, B * 0.38, 0, B * 0.28, L * 0.05, -B * 0.28, L * 0.05], L * 0.32);
  for (const sx of [-1, 1]) m.dark.box(lf.m(sx * B * 0.335, dk + L * 0.028, L * 0.05, 0.05, L * 0.02, L * 0.24, 0, 0, sx * 0.25));
  m.dark.box(lf.m(0, dk + 0.02, L * 0.3, B * 0.5, 0.05, L * 0.1));
  m.deck.box(lf.m(0, dk + L * 0.052, L * 0.05, B * 0.38, 0.06, L * 0.26));
  // mast, boom, rigging
  const mz = -L * 0.12;
  const H = L * (1.2 + rnd() * 0.15);
  m.metal.cyl(lf.m(0, dk, mz), 0.1, 0.06, H, 6, 'both');
  m.metal.box(lf.m(0, dk + H * 0.2, mz + L * 0.2, 0.07, 0.07, L * 0.4));
  rod(m.metal, lf, [0, dk + H, mz], [0, dk, -L * 0.48], 0.03);
  rod(m.metal, lf, [0, dk + H, mz], [0, dk, L * 0.5], 0.03);
  const main = rnd() < 0.5 ? m.sail : m.sail2;
  sailTri(main, lf, [0.02, dk + H * 0.2, mz - 0.05], [0.02, dk + H * 0.97, mz - 0.05], [0.02, dk + H * 0.2, mz + L * 0.4], B * 0.18, 6, 3);
  sailTri(m.sail2, lf, [0, dk + 0.7, -L * 0.46], [0, dk + H * 0.9, mz - 0.1], [0.05, dk + 0.9, mz - L * 0.04], B * 0.12, 5, 3);
  // pulpit / rails along the sheer as two thin rails
  for (const sx of [-1, 1]) m.metal.box(lf.m(sx * (B * 0.47), dk + 0.28, -L * 0.1, 0.03, 0.03, L * 0.55));
  const slots: Slot[] = [];
  slotsAlong(lf, slots, -B * 0.3, B * 0.3, L * 0.2, L * 0.42, dk + 0.04, 2 + Math.floor(rnd() * 4), yaw, rnd);
  slotsAlong(lf, slots, -B * 0.25, B * 0.25, -L * 0.42, -L * 0.2, dk + 0.04, Math.floor(rnd() * 3), yaw, rnd);
  return slots;
}

// ───────────────────────────── motor cruiser ─────────────────────────────

export function motorCruiser(ctx: BuildContext, x: number, y: number, z: number, yaw: number, L: number, rnd: Rnd): Slot[] {
  const lf = new LF(x, y, z, yaw);
  const m = mats(ctx, x, z);
  const B = L * 0.3;
  const fb = L * 0.1;
  hull(m, lf, L, B, fb, 0.7, ctx.q.detail > 0.8 ? 9 : 6, 0.85);
  const dk = fb * 1.0;
  // main cabin: chamfered prism + dark window band, flybridge, radar arch
  m.cabin.prism(lf.m(0, dk, L * 0.08, 1, 1, 1), [-B * 0.42, 0, B * 0.42, 0, B * 0.34, L * 0.115, -B * 0.34, L * 0.115], L * 0.44);
  m.dark.box(lf.m(0, dk + L * 0.062, -L * 0.14, B * 0.6, L * 0.045, 0.06, 0, -0.55, 0));
  for (const sx of [-1, 1]) m.dark.box(lf.m(sx * B * 0.395, dk + L * 0.06, L * 0.08, 0.06, L * 0.04, L * 0.38, 0, 0, sx * 0.22));
  m.cabin.prism(lf.m(0, dk + L * 0.115, L * 0.12, 1, 1, 1), [-B * 0.3, 0, B * 0.3, 0, B * 0.24, L * 0.085, -B * 0.24, L * 0.085], L * 0.26);
  m.dark.box(lf.m(0, dk + L * 0.16, L * 0.12 - L * 0.13, B * 0.42, L * 0.04, 0.06));
  const top = dk + L * 0.2;
  for (const sx of [-1, 1]) rod(m.metal, lf, [sx * B * 0.22, top, L * 0.22], [sx * B * 0.1, top + L * 0.11, L * 0.2], 0.05);
  rod(m.metal, lf, [-B * 0.1, top + L * 0.11, L * 0.2], [B * 0.1, top + L * 0.11, L * 0.2], 0.05);
  m.metal.box(lf.m(0, top + L * 0.13, L * 0.2, 0.5, 0.05, 0.3));
  // stern platform, rails
  m.deck.box(lf.m(0, dk + 0.02, L * 0.44, B * 0.7, 0.08, L * 0.1));
  for (const sx of [-1, 1]) m.metal.box(lf.m(sx * (B * 0.47), dk + 0.3, 0, 0.03, 0.03, L * 0.8));
  const slots: Slot[] = [];
  slotsAlong(lf, slots, -B * 0.3, B * 0.3, L * 0.36, L * 0.46, dk + 0.1, 3 + Math.floor(rnd() * 3), yaw, rnd);
  slotsAlong(lf, slots, -B * 0.18, B * 0.18, L * 0.08, L * 0.24, dk + L * 0.115 + L * 0.085, 2, yaw, rnd);
  return slots;
}

// ───────────────────────────── schooner ─────────────────────────────

export function schooner(ctx: BuildContext, x: number, y: number, z: number, yaw: number, L: number, rnd: Rnd): Slot[] {
  const lf = new LF(x, y, z, yaw);
  const m = mats(ctx, x, z);
  const B = L * 0.22;
  const fb = L * 0.06;
  hull(m, lf, L, B, fb, 1.4, 11, 0.8);
  const dk = fb * 1.05;
  // deckhouse + skylight + bowsprit
  m.cabin.prism(lf.m(0, dk, L * 0.12, 1, 1, 1), [-B * 0.36, 0, B * 0.36, 0, B * 0.3, 1.1, -B * 0.3, 1.1], L * 0.22);
  for (const sx of [-1, 1]) m.dark.box(lf.m(sx * B * 0.34, dk + 0.62, L * 0.12, 0.05, 0.34, L * 0.18));
  rod(m.deck, lf, [0, dk + 0.3, -L * 0.46], [0, dk + 1.2, -L * 0.66], 0.18);
  const mastA = -L * 0.2;
  const mastB = L * 0.16;
  const HA = L * 0.92;
  const HB = L * 1.02;
  m.metal.cyl(lf.m(0, dk, mastA), 0.14, 0.08, HA, 6, 'both');
  m.metal.cyl(lf.m(0, dk, mastB), 0.15, 0.08, HB, 6, 'both');
  // gaff sails: a tall quad sail per mast (two tris-fans) + topsail + jibs
  sailTri(m.sail2, lf, [0.02, dk + 1.6, mastA - 0.05], [0.02, dk + HA * 0.96, mastA - 0.05], [0.02, dk + 1.6, mastA + L * 0.26], B * 0.2, 7, 3);
  sailTri(m.sail2, lf, [0.02, dk + 1.6, mastB - 0.05], [0.02, dk + HB * 0.96, mastB - 0.05], [0.02, dk + 1.6, mastB + L * 0.3], B * 0.2, 7, 3);
  sailTri(m.sail, lf, [0, dk + 0.8, -L * 0.5], [0, dk + HA * 0.88, mastA - 0.1], [0, dk + 1.0, mastA - L * 0.1], B * 0.14, 6, 3);
  sailTri(m.sail, lf, [0, dk + 0.8, -L * 0.62], [0, dk + HA * 0.75, mastA - 0.1], [0, dk + 1.0, -L * 0.4], B * 0.14, 5, 3);
  m.metal.box(lf.m(0, dk + 1.5, mastA + L * 0.13, 0.08, 0.08, L * 0.28));
  m.metal.box(lf.m(0, dk + 1.5, mastB + L * 0.15, 0.08, 0.08, L * 0.32));
  rod(m.metal, lf, [0, dk + HA, mastA], [0, dk + 0.5, -L * 0.52], 0.04);
  rod(m.metal, lf, [0, dk + HB, mastB], [0, dk + HA * 0.7, mastA], 0.04);
  rod(m.metal, lf, [0, dk + HB, mastB], [0, dk + 0.4, L * 0.5], 0.04);
  for (const sx of [-1, 1]) m.metal.box(lf.m(sx * (B * 0.47), dk + 0.3, 0, 0.03, 0.03, L * 0.85));
  const slots: Slot[] = [];
  slotsAlong(lf, slots, -B * 0.3, B * 0.3, L * 0.3, L * 0.45, dk + 0.04, 7, yaw, rnd);
  slotsAlong(lf, slots, -B * 0.3, B * 0.3, -L * 0.42, -L * 0.28, dk + 0.04, 5, yaw, rnd);
  return slots;
}

// ───────────────────────────── passenger ferry ─────────────────────────────

export function ferry(ctx: BuildContext, x: number, y: number, z: number, yaw: number, L: number, rnd: Rnd): Slot[] {
  const lf = new LF(x, y, z, yaw);
  const m = mats(ctx, x, z);
  const B = L * 0.26;
  const fb = L * 0.07;
  hull(m, lf, L, B, fb, 1.3, 10, 0.92);
  const dk = fb * 1.0;
  // two passenger decks as long chamfered prisms with dark window bands, bridge, funnel, lifeboats
  m.cabin.prism(lf.m(0, dk, L * 0.04, 1, 1, 1), [-B * 0.45, 0, B * 0.45, 0, B * 0.4, 2.9, -B * 0.4, 2.9], L * 0.62);
  for (const sx of [-1, 1]) {
    m.dark.box(lf.m(sx * B * 0.43, dk + 1.7, L * 0.04, 0.06, 0.8, L * 0.58, 0, 0, sx * 0.12));
    m.dark.box(lf.m(sx * B * 0.33, dk + 4.5, L * 0.0, 0.06, 0.7, L * 0.4, 0, 0, sx * 0.1));
  }
  m.cabin.prism(lf.m(0, dk + 2.9, -L * 0.02, 1, 1, 1), [-B * 0.36, 0, B * 0.36, 0, B * 0.3, 2.3, -B * 0.3, 2.3], L * 0.44);
  m.cabin.box(lf.m(0, dk + 5.9, -L * 0.2, B * 0.44, 1.8, L * 0.1));
  m.dark.box(lf.m(0, dk + 6.0, -L * 0.255, B * 0.4, 0.7, 0.06));
  m.sail.cyl(lf.m(0, dk + 5.2, L * 0.16), 1.0, 0.8, 2.8, 12, 'both');
  m.dark.cyl(lf.m(0, dk + 7.5, L * 0.16), 0.84, 0.8, 0.6, 12, 'top');
  m.metal.cyl(lf.m(0, dk + 5.2, -L * 0.2 + 0.2), 0.08, 0.05, 6, 5, 'both');
  for (const sx of [-1, 1]) {
    for (const zz of [-0.12, 0.2]) m.cabin.prism(lf.m(sx * B * 0.37, dk + 2.9, L * zz, 1, 1, 1), [-0.6, 0, 0.6, 0, 0.45, 0.7, -0.45, 0.7], 2.4);
    m.metal.box(lf.m(sx * (B * 0.47), dk + 0.35, 0, 0.03, 0.03, L * 0.92));
  }
  const slots: Slot[] = [];
  slotsAlong(lf, slots, -B * 0.32, B * 0.32, L * 0.36, L * 0.47, dk + 0.04, 9, yaw, rnd);
  slotsAlong(lf, slots, -B * 0.36, B * 0.36, -L * 0.44, -L * 0.34, dk + 0.04, 6, yaw, rnd);
  slotsAlong(lf, slots, -B * 0.28, B * 0.28, -L * 0.22, L * 0.22, dk + 2.94, 18, yaw, rnd);
  return slots;
}

// ───────────────────────────── low-detail distant yacht ─────────────────────────────

export function tinyYacht(ctx: BuildContext, x: number, y: number, z: number, yaw: number, L: number, white: boolean): void {
  const lf = new LF(x, y, z, yaw);
  const k = ctx.kit;
  const h = k.surface('yachtWhite', x, z);
  const sail = white ? h : k.surface('canvasCyan', x, z);
  h.prism(lf.m(0, 0, 0, 1, 1, 1, HALF_PI), [-L * 0.5, 0.7, L * 0.5, 0.7, L * 0.5, 0, L * 0.18, -0.35, -L * 0.42, -0.35, -L * 0.5, 0], L * 0.3);
  h.box(lf.m(0, 0.95, L * 0.1, L * 0.14, 0.5, L * 0.3));
  const H = L * 1.25;
  sail.prism(lf.m(0, 0.7, -L * 0.04, 1, 1, 1, HALF_PI), [0, 0, L * 0.5, 0, 0, H], 0.08);
  sail.prism(lf.m(0, 0.7, -L * 0.04, 1, 1, 1, HALF_PI), [-L * 0.38, 0, 0, 0, 0, H * 0.82], 0.08);
}

