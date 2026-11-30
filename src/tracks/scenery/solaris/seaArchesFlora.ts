/**
 * Azure Sea-Arches: coastal flora. Aleppo / stone / cypress pines with layered tiered foliage on ledges, cliff lips and
 * crowns, cascading pines and hanging gardens under overhangs, shrubs, rock-clinging vine strips (cards) and cliff-edge
 * grass tufts. Everything is merged into the kit's `foliage` / `timber` buckets (no instancing, a few draw calls);
 * counts scale with ctx.q.density, segments with ctx.q.detail.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { TAU, clampN, emitFacing, inKeepout, type SeaState, type Spot } from './seaArchesCommon';
import { buildBlob, buildStack } from './seaArchesRock';
import type { RockSet } from './seaArchesSet';

const _m = new THREE.Matrix4();

/** Matrix placing local +Y along (dx, dy, dz) at (x, y, z) with a spin about that axis. */
function aim(x: number, y: number, z: number, sx: number, sy: number, sz: number, dx: number, dy: number, dz: number, spin = 0): THREE.Matrix4 {
  const l = Math.hypot(dx, dy, dz) || 1;
  const ny = clampN(dy / l, -1, 1);
  return xf(x, y, z, sx, sy, sz, Math.atan2(dx, dz), Math.acos(ny), spin, _m);
}

interface FloraCtx {
  st: SeaState;
  fol: (x: number, z: number) => GeoBuilder;
  trunk: (x: number, z: number) => GeoBuilder;
  seg: number;
}

/** Layered pine along an axis d (unit): a trunk and 3-4 irregular, drooping tiers that narrow to a spike. h = height along the axis. */
function pine(f: FloraCtx, x: number, y: number, z: number, h: number, dx: number, dy: number, dz: number, rng: () => number): void {
  const tiers = f.st.ctx.q.quality === 'low' ? 3 : 4;
  const tb = f.trunk(x, z);
  tb.cyl(aim(x, y - 0.5, z, 1, 1, 1, dx, dy, dz), h * 0.036, h * 0.014, h * 0.96, 5, 'none');
  const fb = f.fol(x, z);
  const seg = Math.max(5, f.seg - 1);
  const px = -dz; const pz = dx; // a horizontal direction across the axis, for tier jitter
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const at = h * (0.17 + 0.66 * Math.pow(t, 0.9)) - h * 0.02;
    const r = h * (0.32 - 0.22 * t) * (0.72 + rng() * 0.5);
    const ch = h * (0.3 - 0.06 * t) * (0.85 + rng() * 0.3);
    const j = (rng() - 0.5) * r * 0.45;
    fb.cyl(aim(x + dx * at + px * j, y + dy * at, z + dz * at + pz * j, 1, 1, 1, dx + (rng() - 0.5) * 0.12, dy, dz + (rng() - 0.5) * 0.12, rng() * TAU), r, r * 0.05, ch, seg, i === 0 ? 'bottom' : 'none');
  }
  // leader spike
  const at = h * 0.9;
  fb.cyl(aim(x + dx * at, y + dy * at, z + dz * at, 1, 1, 1, dx, dy, dz), h * 0.05, 0.02, h * 0.2, 4, 'none');
}

/** Umbrella (stone) pine: curved trunk + a flat two-lobed canopy. */
function umbrella(f: FloraCtx, x: number, y: number, z: number, h: number, dx: number, dy: number, dz: number, rng: () => number): void {
  const tb = f.trunk(x, z);
  const lean = 0.18 + rng() * 0.2;
  const hl = Math.hypot(dx, dz) || 1;
  const bx = dx / hl; const bz = dz / hl;
  // lower trunk (leans out) + upper trunk (curves back up)
  tb.cyl(aim(x, y - 0.4, z, 1, 1, 1, dx, dy, dz), h * 0.045, h * 0.03, h * 0.55, 5, 'none');
  const x1 = x + dx * h * 0.55; const y1 = y + dy * h * 0.55; const z1 = z + dz * h * 0.55;
  tb.cyl(aim(x1, y1, z1, 1, 1, 1, dx * 0.7 + bx * lean, dy + 0.3, dz * 0.7 + bz * lean), h * 0.026, h * 0.018, h * 0.42, 5, 'none');
  const cx = x1 + (dx * 0.7 + bx * lean) * h * 0.4; const cy = y1 + (dy + 0.3) * h * 0.36; const cz = z1 + (dz * 0.7 + bz * lean) * h * 0.4;
  const fb = f.fol(x, z);
  const seg = Math.max(6, f.seg + 1);
  fb.sphere(xf(cx, cy, cz, h * 0.4, h * 0.2, h * 0.38, rng() * TAU), seg, 3, 0, Math.PI * 0.62);
  for (let k = 0; k < 2; k++) {
    const a = rng() * TAU;
    fb.sphere(xf(cx + Math.cos(a) * h * 0.26, cy - h * (0.03 + 0.05 * k), cz + Math.sin(a) * h * 0.26, h * 0.26, h * 0.13, h * 0.25, rng() * TAU), seg, 2, 0, Math.PI * 0.6);
  }
}

function cypress(f: FloraCtx, x: number, y: number, z: number, h: number, rng: () => number): void {
  const fb = f.fol(x, z);
  const seg = Math.max(5, f.seg - 1);
  const r = h * (0.085 + rng() * 0.02);
  fb.cyl(xf(x, y - 0.3, z), r, r * 0.55, h * 0.62, seg, 'bottom');
  fb.cyl(xf(x, y + h * 0.5, z), r * 0.72, 0.02, h * 0.54, seg, 'none');
}

function shrub(f: FloraCtx, x: number, y: number, z: number, r: number, rng: () => number): void {
  f.fol(x, z).sphere(xf(x, y + r * 0.2, z, r * 1.25, r * 0.8, r * 1.1, rng() * TAU), Math.max(5, f.seg - 1), 3, 0, Math.PI * 0.62);
}

function tuft(f: FloraCtx, x: number, y: number, z: number, s: number, rng: () => number): void {
  const b = f.fol(x, z);
  for (let k = 0; k < 3; k++) {
    const a = rng() * TAU;
    b.cyl(aim(x + Math.cos(a) * s * 0.18, y - 0.05, z + Math.sin(a) * s * 0.18, 1, 1, 1, Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4), s * 0.16, 0.01, s * (0.8 + rng() * 0.5), 4, 'none');
  }
}

/** A hanging card strip (vine): two crossed double-sided quads strips that sway. */
function vine(f: FloraCtx, p: Spot, len: number, rng: () => number): void {
  const b = f.fol(p.x, p.z);
  const rows = 5;
  const hl = Math.hypot(p.nx, p.nz) || 1;
  const ox = p.nx / hl; const oz = p.nz / hl;
  const tx = -oz; const tz = ox;
  const sway = (rng() - 0.5) * 1.6;
  for (let strip = 0; strip < 2; strip++) {
    const pts = new Float32Array(rows * 2 * 3);
    const w0 = (0.55 + rng() * 0.5) * (strip === 0 ? 1 : 0.7);
    const ph = rng() * TAU;
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const w = w0 * (1 - 0.65 * t);
      const out = 0.35 + 0.5 * Math.sin(t * Math.PI) + sway * t * 0.4;
      const y = p.y - len * t * (1 - 0.1 * Math.sin(ph + t * 4));
      for (let c = 0; c < 2; c++) {
        const side = c === 0 ? -1 : 1;
        const k = (r * 2 + c) * 3;
        const rot = strip === 0 ? 0 : 0.9;
        pts[k] = p.x + ox * out + (tx * Math.cos(rot) + ox * Math.sin(rot) * 0.6) * w * side + tx * sway * t * 0.3;
        pts[k + 1] = y;
        pts[k + 2] = p.z + oz * out + (tz * Math.cos(rot) + oz * Math.sin(rot) * 0.6) * w * side + tz * sway * t * 0.3;
      }
    }
    emitFacing(b, pts, rows, 2, 2, ox, 0, oz);
    // back face (no culling needed from behind: emit the mirrored grid)
    emitFacing(b, pts, rows, 2, 2, -ox, 0, -oz);
  }
}

/** Hanging garden under an overhang: roots, a drooping foliage clump and 1-2 vines. */
function hangingGarden(f: FloraCtx, p: Spot, rng: () => number): void {
  const nroot = 1 + Math.floor(rng() * 2);
  const hl = Math.hypot(p.nx, p.nz) || 1;
  for (let i = 0; i < nroot; i++) {
    const len = 2.2 + rng() * 3.6;
    const dx = (rng() - 0.5) * 1.1; const dz = (rng() - 0.5) * 1.1;
    const x = p.x + dx; const z = p.z + dz;
    f.trunk(x, z).cyl(aim(x, p.y + 0.5, z, 1, 1, 1, dx * 0.3 + (p.nx / hl) * 0.35, -1, dz * 0.3 + (p.nz / hl) * 0.35), 0.16, 0.05, len, 4, 'none');
    const ex = x + (p.nx / hl) * 0.4; const ey = p.y - len; const ez = z + (p.nz / hl) * 0.4;
    const r = 0.9 + rng() * 1.5;
    f.fol(x, z).sphere(xf(ex, ey + r * 0.25, ez, r * 1.4, r * 0.8, r * 1.2, rng() * TAU), Math.max(5, f.seg - 1), 3, 0, Math.PI * 0.8);
  }
  const nv = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < nv; i++) vine(f, { ...p, x: p.x + (rng() - 0.5) * 3, z: p.z + (rng() - 0.5) * 3, y: p.y - 0.4 }, 5 + rng() * 11, rng);
}

function pickTree(f: FloraCtx, x: number, y: number, z: number, h: number, dx: number, dy: number, dz: number, rng: () => number): void {
  const r = rng();
  if (r < 0.52) pine(f, x, y, z, h, dx, dy, dz, rng);
  else if (r < 0.8) umbrella(f, x, y, z, h * 0.85, dx, dy, dz, rng);
  else cypress(f, x, y, z, h * 1.3, rng);
}

/** Shuffle-and-take: deterministic subset of `list` of size n. */
function take<T>(list: readonly T[], n: number, rng: () => number): T[] {
  const idx = list.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = idx[i]!; idx[i] = idx[j]!; idx[j] = t;
  }
  return idx.slice(0, Math.min(n, list.length)).map((i) => list[i]!);
}

function occupiedByRock(st: SeaState, x: number, z: number): boolean {
  for (const o of st.occupied) if (Math.hypot(x - o.x, z - o.z) < o.r) return true;
  return false;
}

export function buildFlora(st: SeaState, set: RockSet): void {
  const ctx = st.ctx;
  const rng = ctx.rng('seaArches:flora');
  const dens = ctx.q.density;
  const f: FloraCtx = {
    st,
    fol: (x, z) => st.kit.surface('foliage', x, z, false),
    trunk: (x, z) => st.kit.surface('timber', x, z, false),
    seg: Math.max(5, Math.round(7 * ctx.q.detail)),
  };
  const safe = (x: number, y: number, z: number, lowGuard = true): boolean => {
    if (inKeepout(st, x, z) || st.cave.inside(x, y, z, 3)) return false;
    // never hang things in the racing lane below the arch clearance
    if (lowGuard && st.lane.clearance(x, z) < 1 && y < 32) return false;
    return true;
  };

  // 1. pines draped along ledges of arches, stacks and cliff slabs (lean outward, reach for the sun)
  const ledges = take(st.spots.ledges.filter((s) => safe(s.x, s.y, s.z)), Math.round(40 * dens), rng);
  for (const s of ledges) {
    const hl = Math.hypot(s.nx, s.nz) || 1;
    const cl = st.lane.clearance(s.x, s.z);
    if (cl < 7 && s.y < 40) continue; // nothing may reach over the channel
    const lean = (cl < 18 ? 0.1 : 0.35) + rng() * (cl < 18 ? 0.1 : 0.5);
    const dx = (s.nx / hl) * lean; const dz = (s.nz / hl) * lean;
    const h = 9 + rng() * 10;
    const r = rng();
    if (r < 0.62) pickTree(f, s.x, s.y, s.z, h, dx, 1, dz, rng);
    else if (r < 0.85) shrub(f, s.x, s.y, s.z, 1.2 + rng() * 1.6, rng);
    else tuft(f, s.x, s.y, s.z, 1.3 + rng(), rng);
  }

  // 2. crowns: pines and shrubs on top of stacks and arches
  const tops = take(st.spots.tops.filter((s) => safe(s.x, s.y, s.z) && (st.lane.clearance(s.x, s.z) > 8 || s.y > 40)), Math.round(26 * dens), rng);
  for (const s of tops) {
    const h = 9 + rng() * 11;
    const tilt = (rng() - 0.5) * 0.5;
    pickTree(f, s.x, s.y, s.z, h, tilt, 1, (rng() - 0.5) * 0.5, rng);
    if (rng() < 0.55) shrub(f, s.x + (rng() - 0.5) * 3, s.y, s.z + (rng() - 0.5) * 3, 1 + rng() * 1.4, rng);
  }
  for (const c of set.crowns) {
    if (!safe(c.x, c.y, c.z, false)) continue;
    const n = Math.max(2, Math.round((2 + c.r * 0.3) * dens));
    for (let k = 0; k < n; k++) {
      const a = rng() * TAU; const d = Math.sqrt(rng()) * c.r * 0.85;
      const x = c.x + Math.cos(a) * d; const z = c.z + Math.sin(a) * d;
      pickTree(f, x, c.y - 1.0, z, 8 + rng() * 9, (rng() - 0.5) * 0.4, 1, (rng() - 0.5) * 0.4, rng);
      if (rng() < 0.6) tuft(f, x + 1.4, c.y - 1.2, z - 1.2, 1.5, rng);
    }
  }

  // 3. hanging gardens under arch soffits and overhangs
  const unders = take(st.spots.unders.filter((s) => s.y > 44 && safe(s.x, s.y, s.z)), Math.round(24 * dens), rng);
  for (const s of unders) hangingGarden(f, s, rng);
  // 4. extra vines clinging to ledge faces
  for (const s of take(ledges, Math.round(20 * dens), rng)) vine(f, { ...s, y: s.y + 1.0 }, Math.min(6 + rng() * 14, Math.max(3, s.y - 27)), rng);

  // 5. trees and shrubs on the island itself (clifftop lips and the slope above the lagoon), kept out of our rock
  const nIsland = Math.round(34 * dens);
  let placed = 0;
  for (let tries = 0; tries < nIsland * 24 && placed < nIsland; tries++) {
    const s = 1290 + rng() * 940;
    const fr = ctx.frame(0, s, 0);
    const left = rng() < 0.82;
    const u = (left ? -1 : 1) * (fr.halfWidth + 6 + Math.pow(rng(), 1.25) * (left ? 230 : 35));
    const x = fr.cx + fr.rx * u; const z = fr.cz + fr.rz * u;
    const g = ctx.ground.heightAt(x, z);
    if (g < 8 || g > 130) continue;
    // cluster by noise so the forest comes in groves
    if (fbm3(x * 0.03, 1.3, z * 0.03, 2) < 0.46) continue;
    const gx = ctx.ground.heightAt(x + 2.5, z) - ctx.ground.heightAt(x - 2.5, z);
    const gz = ctx.ground.heightAt(x, z + 2.5) - ctx.ground.heightAt(x, z - 2.5);
    if (Math.hypot(gx, gz) / 5 > 0.85) continue;
    if (occupiedByRock(st, x, z) || !safe(x, g, z, false) || st.lane.clearance(x, z) < 3) continue;
    const r = rng();
    const h = 9 + rng() * 9;
    if (r < 0.62) pickTree(f, x, g, z, h, (gx / 5) * -0.5, 1, (gz / 5) * -0.5, rng);
    else if (r < 0.86) shrub(f, x, g, z, 1.1 + rng() * 1.8, rng);
    else tuft(f, x, g, z, 1.4 + rng(), rng);
    placed++;
  }
  buildPlateau(st, dens, rng);
}

/**
 * The island plateau seen from above: bedding ribs (low limestone fins running across the slope), outcrop boulders and
 * boulder clusters, so the massif is not one smooth tablet. Kept off the Grotto corridor and off our own rock.
 */
function buildPlateau(st: SeaState, dens: number, rng: () => number): void {
  const ctx = st.ctx;
  const q = ctx.q;
  const nRibs = Math.round(5 * dens);
  const nRocks = Math.round(14 * dens);
  const seg = Math.max(5, Math.round(7 * q.detail));
  const rings = Math.max(3, Math.round(4 * q.detail));
  const pick = (): { x: number; z: number; g: number } | null => {
    for (let k = 0; k < 40; k++) {
      const s = 1290 + rng() * 940;
      const fr = ctx.frame(0, s, 0);
      const u = -(fr.halfWidth + 14 + Math.pow(rng(), 1.15) * 230);
      const x = fr.cx + fr.rx * u; const z = fr.cz + fr.rz * u;
      const g = ctx.ground.heightAt(x, z);
      if (g < 14 || g > 125) continue;
      const gx = ctx.ground.heightAt(x + 3, z) - ctx.ground.heightAt(x - 3, z);
      const gz = ctx.ground.heightAt(x, z + 3) - ctx.ground.heightAt(x, z - 3);
      if (Math.hypot(gx, gz) / 6 > 0.7) continue;
      if (occupiedByRock(st, x, z) || inKeepout(st, x, z, 6) || st.cave.inside(x, g, z, 10) || st.lane.clearance(x, z) < 8) continue;
      return { x, z, g };
    }
    return null;
  };
  for (let i = 0; i < nRibs; i++) {
    const p = pick();
    if (!p) continue;
    buildStack(st, {
      x: p.x, z: p.z, yBase: p.g - 7, yTop: p.g + 3 + rng() * 6, r: 5 + rng() * 5, yaw: rng() * Math.PI, style: 'fin', coarse: true, seed: 300 + i * 2.3,
      leanX: (rng() - 0.5) * 3, leanZ: (rng() - 0.5) * 3, strataAmp: 0.8, bend: 0.5, rough: 1.2,
    }, rng);
  }
  for (let i = 0; i < nRocks; i++) {
    const p = pick();
    if (!p) continue;
    const r = 1.6 + Math.pow(rng(), 2) * 5.5;
    const b = st.rock(p.x, p.z);
    buildBlob(b, p.x, p.g - r * 0.25, p.z, r * (0.9 + rng() * 0.6), r * (0.6 + rng() * 0.3), r * (0.9 + rng() * 0.5), rng() * TAU, 700 + i, seg, rings, 0.3);
  }
}

