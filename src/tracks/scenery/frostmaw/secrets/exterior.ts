/**
 * THE OUTSIDE OF A HIDDEN ROUTE'S SHELL. A shell is a single inward-facing skin; seen from the main loop it would be a bare
 * sheet standing in the open and it would give the secret away. buildMassif wraps it in a ridge of glacier ice: a second surface
 * pushed well outward (broad at the foot, broken and peaked at the crown), faces closing the rock thickness at both ends (the
 * cave mouths), and the lips of a crevasse's slit or a gorge's wall tops. It is built with the course's glacier terrain material
 * (strata, snow wherever it turns up, dark rock), and it keeps out of every other channel's clear volume exactly as the shell does.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { fbm3, ridged3 } from '../../kit/noise';
import type { BuildContext } from '../../kit/types';
import { SHELL, archSegs, rowAt, shellPoints, span, type Clearance, type Room, type Row, type ShellOptions, type Sink } from './kit';

/** Thickness of the massif beyond the shell's own break-up, m: [at the crown, extra at the foot, noise]. */
export const MASSIF = { crown: 3.4, foot: 13, noise: 10, peak: 12 } as const;

/** Lay a grid so that its front faces point along `want` (decided on the first usable quad). */
export function gridFacing(
  b: GeoBuilder, rows: number, cols: number, pts: Float32Array, want: (x: number, y: number, z: number) => [number, number, number],
  waterYs: Float32Array, skip?: (r: number, c: number) => boolean,
): void {
  let vote = 0;
  const a = new THREE.Vector3(); const cr = new THREE.Vector3(); const rr = new THREE.Vector3(); const nn = new THREE.Vector3();
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < cols; j++) {
      if (skip?.(i, j)) continue;
      const k = (i * cols + j) * 3;
      a.set(pts[k]!, pts[k + 1]!, pts[k + 2]!);
      cr.set(pts[k + 3]!, pts[k + 4]!, pts[k + 5]!).sub(a);
      const d = ((i + 1) * cols + j) * 3;
      rr.set(pts[d]!, pts[d + 1]!, pts[d + 2]!).sub(a);
      nn.crossVectors(cr, rr);
      const w = want(a.x, a.y, a.z);
      vote += Math.sign(nn.x * w[0] + nn.y * w[1] + nn.z * w[2]);
    }
  }
  b.grid(rows, cols, pts, { flip: vote < 0, waterYs, ...(skip ? { skipQuad: skip } : {}) });
}

interface Wrap { inner: Float32Array; outer: Float32Array; ok: Uint8Array; water: Float32Array; cols: number }

/** The outer surface over `rows`: every shell column except a gorge's floor, pushed out and kept clear of other channels. */
function wrap(clear: Clearance, room: Room, rows: Row[], keep: number[], clearH: number | undefined): Wrap {
  const all = shellPoints(rows);
  const full = rows[0]!.section.verts.length;
  const cols = keep.length;
  const inner = new Float32Array(rows.length * cols * 3);
  const outer = new Float32Array(rows.length * cols * 3);
  const water = new Float32Array(rows.length * cols);
  const ok = new Uint8Array(rows.length * cols);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    let top = 0;
    for (const v of r.section.verts) top = Math.max(top, v.h);
    for (let c = 0; c < cols; c++) {
      const j = keep[c]!;
      const v = r.section.verts[j]!;
      const k = (i * cols + c) * 3;
      const from = (i * full + j) * 3;
      const px = all[from]!; const py = all[from + 1]!; const pz = all[from + 2]!;
      inner[k] = px; inner[k + 1] = py; inner[k + 2] = pz;
      const edge = r.cy + clamp(v.u, -r.hw, r.hw) * r.bank;
      water[i * cols + c] = edge;
      const hf = clamp((py - edge) / Math.max(8, top), 0, 1);
      let du = v.u;
      let dh = Math.max(v.h - top * 0.3, -0.1 * top);
      if (hf < 0.04) { du = Math.sign(v.u) || 1; dh = -0.15; }
      const l = Math.hypot(du, dh) || 1;
      du /= l; dh /= l;
      const n = fbm3(px * 0.037, py * 0.052, pz * 0.037, 3);
      const n2 = fbm3(px * 0.12 + 5, py * 0.15, pz * 0.12, 2);
      const peaks = ridged3(px * 0.028, 3.3, pz * 0.028, 3);
      const peak2 = peaks * peaks;
      // the crown breaks into teeth from one station to the next: on the broad peaks alone its head ran ruled against the sky
      const tooth = (fbm3(px * 0.14 + 11, py * 0.05, pz * 0.14, 2) - 0.5) * 17 * clamp((hf - 0.66) * 4, 0, 1);
      const thick = MASSIF.crown + MASSIF.foot * (1 - hf) * (1 - hf) + MASSIF.noise * clamp((n - 0.34) * 2.8, 0, 1) + 4.4 * (n2 - 0.4)
        + MASSIF.peak * hf * hf * peak2;
      let placed = false;
      for (const share of [1, 0.6, 0.32, 0.14]) {
        const t = Math.max(0.7, thick * share);
        // the horizontal part of the push goes out across the section, the vertical part up (the crown grows ragged peaks)
        const ox = px + r.rx * du * t;
        const oz = pz + r.rz * du * t;
        let oy = py + dh * t + (hf > 0.72 ? MASSIF.peak * 0.85 * share * peak2 * (hf - 0.72) * 3.6 : 0) + tooth * share;
        if (hf < 0.04) oy = edge - 3;
        if (clear.blockedByOthers(ox, oy, oz, 1.8, room.branch, r.s, clearH)) continue;
        outer[k] = ox; outer[k + 1] = oy; outer[k + 2] = oz;
        placed = true;
        break;
      }
      if (placed) ok[i * cols + c] = 1;
      else { outer[k] = px; outer[k + 1] = py; outer[k + 2] = pz; }
    }
  }
  return { inner, outer, ok, water, cols };
}

/** Wrap the shell of `room` over the same stretch and profile (`opt` is the one handed to buildShell). */
export function buildMassif(ctx: BuildContext, clear: Clearance, room: Room, sink: Sink, opt: ShellOptions): number {
  const s0 = clamp(opt.s0 ?? 0, 0, room.length);
  const s1 = clamp(opt.s1 ?? room.length, s0, room.length);
  const segs = archSegs(ctx);
  const step = ctx.q.quality === 'ultra' || ctx.q.quality === 'high' ? 11 : 18;
  const stations = span(s0, s1, step);
  if (stations.length < 2) return 0;
  const rows = stations.map((s) => rowAt(ctx, room.branch, s, opt.profile, segs));
  const verts = rows[0]!.section.verts;
  const profile = { ...SHELL, ...(typeof opt.profile === 'function' ? {} : opt.profile) };
  const gorge = profile.floor;
  // every shell column but a gorge's floor and a closed shell's feet below the water; every second arch column
  const keep: number[] = [];
  const slit = rows[0]!.section.slitAfter;
  for (let j = 0; j < verts.length; j++) {
    const v = verts[j]!;
    if (v.group === 3) continue;
    const edgeCol = j === 0 || j === verts.length - 1 || j === slit || j === slit + 1;
    if (v.group === 2 && !edgeCol && !gorge && j % 2 === 0 && ctx.q.detail < 1.01) continue;
    keep.push(j);
  }
  const w = wrap(clear, room, rows, keep, opt.massifClearH);
  const cols = w.cols;
  const b = sink.massif();
  const before = b.triangleCount;
  const slitAt = slit >= 0 ? keep.indexOf(slit) : -1;
  // a gorge has a right half and a left half with the (omitted) floor between them
  const gap = gorge ? keep.findIndex((j, c) => c > 0 && j - keep[c - 1]! > 1) - 1 : -1;
  const holes = (r: number, c: number): boolean => {
    if (c === slitAt || c === gap) return true;
    if (!(w.ok[r * cols + c] && w.ok[r * cols + c + 1] && w.ok[(r + 1) * cols + c] && w.ok[(r + 1) * cols + c + 1])) return true;
    // the whole face, not only its corners, keeps out of the other channels
    return clear.blockedQuad(w.outer, cols, r, c, 0.4, room.branch, rows[r]!.s, opt.massifClearH);
  };
  const axisOf = (r: number): Row => rows[r]!;
  // a face that would cut into another channel is first drawn in close to the shell, and only left out if it still does: every
  // face left out here is a hole through which the lit hall shows as a hard-edged window
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        if (c === slitAt || c === gap) continue;
        const at = [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1];
        if (!at.every((i) => w.ok[i]) || !clear.blockedQuad(w.outer, cols, r, c, 0.4, room.branch, rows[r]!.s, opt.massifClearH)) continue;
        for (const i of at) for (let k = i * 3; k < i * 3 + 3; k++) w.outer[k] = w.inner[k]! + (w.outer[k]! - w.inner[k]!) * 0.4;
        moved = true;
      }
    }
    if (!moved) break;
  }
  // the outer surface faces away from the route's axis
  const away = (x: number, y: number, z: number): [number, number, number] => {
    let best = 0; let bd = Infinity;
    for (let i = 0; i < rows.length; i++) { const d = (rows[i]!.cx - x) ** 2 + (rows[i]!.cz - z) ** 2; if (d < bd) { bd = d; best = i; } }
    const r = axisOf(best);
    return [x - r.cx, y - (r.cy + 8), z - r.cz];
  };
  gridFacing(b, rows.length, cols, w.outer, away, w.water, holes);

  // the end faces: the thickness of the ice at both mouths, broken outward along the route
  for (const end of [0, 1] as const) {
    const i = end === 0 ? 0 : rows.length - 1;
    const r = rows[i]!;
    const q = createTrackSample();
    ctx.spline.sampleAt(room.branch, r.s, 0, q);
    const dir = end === 0 ? -1 : 1;
    const face = new Float32Array(3 * cols * 3);
    const wy = new Float32Array(3 * cols);
    for (let c = 0; c < cols; c++) {
      const k = (i * cols + c) * 3;
      const ix = w.inner[k]!; const iy = w.inner[k + 1]!; const iz = w.inner[k + 2]!;
      const ox = w.outer[k]!; const oy = w.outer[k + 1]!; const oz = w.outer[k + 2]!;
      const n = fbm3(ox * 0.12, oy * 0.12, oz * 0.12, 3);
      const out = 0.6 + 4.2 * clamp((n - 0.32) * 2, 0, 1);
      const mx = (ix + ox) / 2 + q.tx * dir * out;
      const mz = (iz + oz) / 2 + q.tz * dir * out;
      const my = (iy + oy) / 2;
      const blocked = clear.blockedByOthers(mx, my, mz, 1.5, room.branch, r.s, opt.massifClearH);
      face.set([ix, iy, iz], c * 3);
      face.set(blocked ? [(ix + ox) / 2, my, (iz + oz) / 2] : [mx, my, mz], (cols + c) * 3);
      face.set([ox, oy, oz], (2 * cols + c) * 3);
      for (let k2 = 0; k2 < 3; k2++) wy[k2 * cols + c] = w.water[i * cols + c]!;
    }
    gridFacing(b, 3, cols, face, () => [q.tx * dir, 0, q.tz * dir], wy,
      (fr, c) => c === slitAt || c === gap || !(w.ok[i * cols + c] && w.ok[i * cols + c + 1]) || clear.blockedQuad(face, cols, fr, c, 0.4, room.branch, r.s, opt.massifClearH));
  }

  // lips: the edges of a slit crevasse, the wall tops of a gorge
  const lips = gorge ? [0, cols - 1] : slitAt >= 0 ? [slitAt, slitAt + 1] : [];
  for (const c of lips) {
    const lip = new Float32Array(rows.length * 3 * 3);
    const wy = new Float32Array(rows.length * 3);
    for (let i = 0; i < rows.length; i++) {
      const k = (i * cols + c) * 3;
      const ix = w.inner[k]!; const iy = w.inner[k + 1]!; const iz = w.inner[k + 2]!;
      const ox = w.outer[k]!; const oy = w.outer[k + 1]!; const oz = w.outer[k + 2]!;
      const jag = 3.4 * ridged3(ix * 0.07, 1.7, iz * 0.07, 3);
      lip.set([ix, iy, iz], i * 9);
      lip.set([(ix + ox) / 2, Math.max(iy, oy) + jag, (iz + oz) / 2], i * 9 + 3);
      lip.set([ox, oy, oz], i * 9 + 6);
      wy.fill(w.water[i * cols + c]!, i * 3, i * 3 + 3);
    }
    gridFacing(b, rows.length, 3, lip, () => [0, 1, 0], wy,
      (r, k) => !(w.ok[r * cols + c] && w.ok[(r + 1) * cols + c]) || clear.blockedQuad(lip, 3, r, k, 0.4, room.branch, rows[r]!.s, opt.massifClearH));
  }
  return b.triangleCount - before;
}
