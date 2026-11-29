/**
 * Grotto Vault: the cave MOUTH seen from the lagoon (branch s -3 .. 16, plus the first 66 m of the west flank).
 *
 * The generic terrain leaves the lagoon-side cliff open here (the main wall is skipped around the mouth and the
 * cave shell is single sided: from outside you would look straight into the cave), so this module builds the rock:
 *   - the portal massif: a loft of arch rings around the shell outline (thick jambs and brow, rounded front shoulder,
 *     tapering into the cave flank), with feet running down to the lagoon, plus an inner liner so the vestibule between
 *     the front face and the shell is lined rock
 *   - the reef sill: a stepped, slanted mossy slope from the lagoon up to the cave water in front of the curtain
 *   - mossy overhang blobs, hanging pines and vines on the brow and draped over the opening, ferns
 *   - two cascades spilling over the sill with spray (ctx.mist, ctx.waterfalls)
 *   - flank outcrops where the reef ramp (dynamic/ramps.ts, main s 1388 u -38) meets its lip: rock shoulders that stay
 *     outside the flight corridor
 *   - a turquoise glow from the depth of the cave behind the curtain (light + halo) so the mouth reads as lit from within
 * The 25 m curtain, its rock lip, foam and rainbow belong to dynamic/curtains.ts; the facade is aligned to it
 * (the curtain sheet sits at s 14, inside the liner, under the brow).
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { createRampPose } from '../../ramps';
import type { GrottoCtx } from './grotto';
import { GLOW_HALO } from './grottoGlow';
import { blob, fernClump, gridFacing, pine, TAU, vine } from './grottoRock';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export function buildMouth(G: GrottoCtx): void {
  const { ctx, cave, glow, K } = G;
  const rnd = ctx.rng('grotto:mouth');
  const det = ctx.q.detail;
  const dens = ctx.q.density;
  const sg = (n: number): number => Math.max(4, Math.round(n * det));
  const portal = cave.section(cave.s0);
  const N = portal.n;
  const ext = 3;
  const cols = N + 1 + 2 * ext;
  const waterC = portal.cy;
  const hc = cave.height * 0.35;
  const front = -3;
  const lime = (_x: number, _z: number, wy: number): GeoBuilder => K.lime(wy);
  const moss = (_x: number, _z: number, wy: number): GeoBuilder => K.moss(wy);
  const leaf = (_x: number, _z: number): GeoBuilder => K.leaf();
  const bark = (_x: number, _z: number): GeoBuilder => K.bark();
  const P = new THREE.Vector3();

  /** World point of ring column `c` for a ring at branch distance s with outward thickness T (T = 0 is the shell outline). */
  const ringPoint = (s: number, T: number, c: number, out: THREE.Vector3): THREE.Vector3 => {
    const sec = s >= cave.s0 ? cave.section(s) : portal;
    const shift = s >= cave.s0 ? 0 : s - cave.s0;
    const col = c < ext ? 'E' : c > ext + N ? 'W' : 'M';
    const i = col === 'M' ? c - ext : col === 'E' ? 0 : N;
    let u = sec.u[i]!;
    let h = sec.h[i]!;
    let dx = u;
    let dy = h - hc;
    if (i === 0 || i === N) { dx = Math.sign(u); dy = -0.15; }
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    const wx = sec.x[i]! * 0.07; const wz = sec.z[i]! * 0.07;
    const wob = 0.72 + 0.56 * fbm3(wx + s * 0.05, h * 0.09, wz + 3.1, 3);
    const w = (0.78 + 0.22 * Math.sin((Math.PI * i) / N)) * wob;
    u += dx * T * w;
    h += dy * T * w;
    if (col !== 'M') {
      // vertical drop of the foot down to the lagoon, slightly battered
      const k = col === 'E' ? ext - c : c - (ext + N);
      const yFoot = sec.cy + Math.max(h, 0);
      const y = Math.max(0.1, yFoot * (1 - k / ext));
      u *= 1 + 0.045 * k;
      out.set(sec.cx + sec.rx * u + sec.tx * shift, y, sec.cz + sec.rz * u + sec.tz * shift);
      return out;
    }
    out.set(sec.cx + sec.rx * u + sec.tx * shift, sec.cy + h, sec.cz + sec.rz * u + sec.tz * shift);
    return out;
  };

  // ── 1. portal massif: loft of rings (front shoulder, brow, flank taper) ──
  const path: ReadonlyArray<readonly [number, number]> = [
    [front, 0], [front - 0.3, 1.4], [front - 0.9, 3.6], [front - 0.2, 6.2], [front + 1.6, 8.0], [front + 6, 8.6], [front + 12, 8.0],
    [cave.s0 - 0.1, 7.0], [24, 5.8], [34, 4.8], [46, 4.0], [60, 3.2], [72, 2.4], [82, 0.4],
  ];
  const pts = new Float32Array(path.length * cols * 3);
  path.forEach(([s, T], r) => {
    for (let c = 0; c < cols; c++) {
      ringPoint(s, T, c, P);
      const k = (r * cols + c) * 3;
      pts[k] = P.x; pts[k + 1] = P.y; pts[k + 2] = P.z;
    }
  });
  const gm = lime(portal.cx, portal.cz, waterC);
  gridFacing(gm, path.length, cols, pts, 0, 1, 0);
  // moss on the brow: a mossRock skin over the crown columns of the first rows (rows 3..9) shifted up a hand
  const mossCols = 22;
  const c0 = ext + Math.floor((N - mossCols) / 2);
  const mrows = 7;
  const mp = new Float32Array(mrows * mossCols * 3);
  for (let r = 0; r < mrows; r++) {
    for (let c = 0; c < mossCols; c++) {
      const k = ((3 + r) * cols + c0 + c) * 3;
      const o = (r * mossCols + c) * 3;
      const edge = Math.sin((Math.PI * c) / (mossCols - 1)) * Math.sin((Math.PI * (r + 0.5)) / mrows);
      mp[o] = pts[k]!; mp[o + 1] = pts[k + 1]! + 0.12 + 0.5 * edge; mp[o + 2] = pts[k + 2]!;
    }
  }
  gridFacing(moss(portal.cx, portal.cz, -1000), mrows, mossCols, mp, 0, 1, 0);

  // inner liner of the vestibule (the shell starts at s = 16): same outline, facing the lane
  const linerRows = [front, 1, 5, 9, 13, cave.s0];
  const lp = new Float32Array(linerRows.length * (N + 1) * 3);
  linerRows.forEach((s, r) => {
    for (let i = 0; i <= N; i++) {
      ringPoint(s, 0, ext + i, P);
      const k = (r * (N + 1) + i) * 3;
      lp[k] = P.x; lp[k + 1] = P.y; lp[k + 2] = P.z;
    }
  });
  gridFacing(lime(portal.cx, portal.cz, waterC), linerRows.length, N + 1, lp, 0, -1, 0);

  // ── 2. reef sill: stepped slope from the lagoon up to the cave water ──
  const sillRows = 9;
  const hwS = portal.hw + 8.5;
  const sillCols = 15;
  const sp = new Float32Array(sillRows * sillCols * 3);
  for (let r = 0; r < sillRows; r++) {
    const t = r / (sillRows - 1);
    const s = front + 0.4 - 24 * (1 - t);
    const y0 = -0.6 + (waterC - 0.35 + 0.6) * Math.pow(t, 0.9);
    for (let c = 0; c < sillCols; c++) {
      const a = c / (sillCols - 1);
      const u = (a * 2 - 1) * hwS * (1 + 0.08 * (1 - t));
      const x = portal.cx + portal.rx * u + portal.tx * (s - cave.s0);
      const z = portal.cz + portal.rz * u + portal.tz * (s - cave.s0);
      const edge = Math.abs(a * 2 - 1);
      const lift = (fbm3(x * 0.11, y0 * 0.1, z * 0.11, 3) - 0.5) * 2.2 * (1 - 0.7 * t) + 0.9 * Math.sin(r * 2.1 + c * 0.9) * (1 - t) * 0.5;
      // the sill rises at its flanks to meet the frame feet
      const y = r === sillRows - 1 ? y0 : y0 + lift + edge * edge * 1.2 * (1 - t);
      const k = (r * sillCols + c) * 3;
      sp[k] = x; sp[k + 1] = Math.max(-0.7, y); sp[k + 2] = z;
    }
  }
  gridFacing(lime(portal.cx + portal.tx * (front - 12 - cave.s0), portal.cz + portal.tz * (front - 12 - cave.s0), 0), sillRows, sillCols, sp, portal.tx * -0.4, 1, portal.tz * -0.4);
  // reef boulders on the slope and moss caps
  const nB = Math.round(6 * dens);
  for (let i = 0; i < nB; i++) {
    const t = Math.pow(rnd(), 0.8);
    const s = front + 0.4 - 22 * (1 - t);
    const u = (rnd() * 2 - 1) * (hwS - 1.5);
    const y = -0.2 + (waterC - 0.3) * t;
    const x = portal.cx + portal.rx * u + portal.tx * (s - cave.s0);
    const z = portal.cz + portal.rz * u + portal.tz * (s - cave.s0);
    const r = 0.9 + rnd() * 2.1;
    if (Math.abs(u) < 3.2 && t > 0.2) continue; // keep the centre of the sill clean (flight line, curtain foot)
    blob(lime(x, z, 0), x, y + r * 0.15, z, r, r * (0.55 + 0.3 * rnd()), r * (0.8 + 0.4 * rnd()), rnd() * TAU, 100 + i, sg(7), sg(4), 0.34);
    if (rnd() < 0.6) blob(moss(x, z, 0), x, y + r * 0.45, z, r * 0.8, r * 0.22, r * 0.75, rnd() * TAU, 140 + i, sg(6), sg(3), 0.3);
    if (rnd() < 0.25) fernClump(leaf(x, z), x, y + r * 0.6, z, 4, 0.9 + rnd() * 0.5, i, rnd);
  }

  // ── 3. brow: overhang blobs, pines, ferns, hanging vines ──
  const crown = (s: number, T: number, c = ext + (N >> 1)): THREE.Vector3 => ringPoint(s, T, c, new THREE.Vector3());
  const nO = Math.round(7 * dens);
  for (let i = 0; i < nO; i++) {
    const s = front + 0.5 + rnd() * 13;
    const c = ext + 8 + Math.floor(rnd() * (N - 16));
    const q = ringPoint(s, 8.2, c, new THREE.Vector3());
    const r = 2.0 + rnd() * 3.4;
    blob(lime(q.x, q.z, -1000), q.x, q.y - r * 0.1, q.z, r * 1.2, r * 0.7, r, rnd() * TAU, 200 + i, sg(7), sg(4), 0.38);
    blob(moss(q.x, q.z, -1000), q.x, q.y + r * 0.3, q.z, r * 1.0, r * 0.3, r * 0.85, rnd() * TAU, 230 + i, sg(6), sg(3), 0.3);
  }
  // strata ledges on both jambs: flat lenses jutting from the face, mossy on top, a fern here and there
  for (const jamb of [-1, 1] as const) {
    const nL = Math.max(2, Math.round(4 * dens));
    for (let k = 0; k < nL; k++) {
      const h = 5 + k * 6 + rnd() * 3;
      const s = front + 0.5 + rnd() * 12;
      const sec = cave.section(Math.max(cave.s0, s));
      const shift = s < cave.s0 ? s - cave.s0 : 0;
      const u = jamb * (sec.hw + 5.5 + rnd() * 2.5);
      const x = sec.cx + sec.rx * u + sec.tx * shift;
      const z = sec.cz + sec.rz * u + sec.tz * shift;
      const y = waterC + h;
      const L = 2.2 + rnd() * 2.4;
      blob(lime(x, z, -1000), x, y, z, 1.5 + rnd() * 0.7, 0.4, L, portal.yaw, 500 + jamb * 10 + k, sg(7), sg(3), 0.22);
      blob(moss(x, z, -1000), x, y + 0.3, z, 1.2, 0.18, L * 0.85, portal.yaw, 520 + k, sg(6), sg(3), 0.26);
      if (rnd() < 0.6) fernClump(leaf(x, z), x, y + 0.4, z, 4, 1.1, k, rnd);
    }
  }
  const nP = Math.max(3, Math.round(5 * dens));
  for (let i = 0; i < nP; i++) {
    const s = front + 1 + rnd() * 11;
    const c = ext + 7 + Math.floor(rnd() * (N - 14));
    const q = ringPoint(s, 8.4, c, new THREE.Vector3());
    // lean outward over the opening (away from the crown centre in cross-section, plus north)
    const yaw = Math.atan2(portal.tz * -1 + (rnd() - 0.5) * 0.8, portal.tx * -1 + (rnd() - 0.5) * 0.8);
    pine(bark(q.x, q.z), leaf(q.x, q.z), q.x, q.y - 0.4, q.z, 8 + rnd() * 6, 1.2 + rnd() * 1.6, yaw, i * 5 + 1, sg(6));
    fernClump(leaf(q.x, q.z), q.x + (rnd() - 0.5) * 3, q.y + 0.1, q.z + (rnd() - 0.5) * 3, 4, 1.3, i, rnd);
  }
  // vines draped from the inner brow (upper rim of the opening) over the dark strip above the curtain
  const nV = Math.max(5, Math.round(8 * dens));
  for (let i = 0; i < nV; i++) {
    const c = ext + 9 + Math.floor(rnd() * (N - 18));
    const q = ringPoint(front + rnd() * 1.2, 0.3, c, new THREE.Vector3());
    if (q.y - waterC < 22) continue;
    vine(leaf(q.x, q.z), leaf(q.x, q.z), q.x, q.y - 0.2, q.z, 3 + rnd() * 6.5, rnd, 1.0);
  }

  // ── 4. cascades over the sill + spray ──
  const cascX: number[] = [-9.5, 10.5];
  for (const u of cascX) {
    const s = front - 1.4;
    const top = waterC - 0.3;
    const x = portal.cx + portal.rx * u + portal.tx * (s - cave.s0);
    const z = portal.cz + portal.rz * u + portal.tz * (s - cave.s0);
    G.sheets.push({ x, y: top, z, yaw: portal.yaw + Math.PI, width: 3.6, height: top, steps: 3, bow: 1.2 });
    G.spray.push({ x: x + portal.tx * -2.2, y: 0.1, z: z + portal.tz * -2.2, radius: 4.2, height: 6 });
    ctx.mist.push({ x, y: 0.1, z, radius: 9, height: 7, density: 0.7 });
    ctx.waterfalls.push({ x, y: top * 0.5, z, radius: 38, kind: 'waterfall' });
  }
  // rim spray under the brow: a haze where the curtain's wind meets the arch
  ctx.mist.push({ x: portal.cx + portal.tx * (front + 2 - cave.s0), y: waterC + 12, z: portal.cz + portal.tz * (front + 2 - cave.s0), radius: 16, height: 12, density: 0.3 });

  // ── 5. flank outcrops at the reef ramp lip (outside the flight corridor) ──
  const ramp = ctx.layout.ramps.find((r) => r.kind === 'reef');
  if (ramp) {
    const pose = createRampPose(ramp, ctx.spline);
    const lipx = pose.x + pose.fx * ramp.length * 0.5;
    const lipz = pose.z + pose.fz * ramp.length * 0.5;
    const lipY = pose.y + ramp.height;
    for (const sgn of [-1, 1]) {
      const off = ramp.width * 0.5 + 4.5;
      for (let k = 0; k < Math.max(2, Math.round(3 * dens)); k++) {
        const along = -16 + rnd() * 30;
        const lat = off + rnd() * 7;
        const x = lipx + pose.rx * sgn * lat + pose.fx * along;
        const z = lipz + pose.rz * sgn * lat + pose.fz * along;
        const r = 2 + rnd() * 3;
        const top = lipY - 0.6 - rnd() * 1.8;
        blob(lime(x, z, 0), x, top - r * 0.5, z, r * 1.1, r * 0.9, r, rnd() * TAU, 300 + sgn * 10 + k, sg(7), sg(4), 0.34);
        blob(moss(x, z, 0), x, top - r * 0.1, z, r * 0.85, r * 0.22, r * 0.8, rnd() * TAU, 320 + k, sg(6), sg(3), 0.3);
        if (rnd() < 0.5) fernClump(leaf(x, z), x, top + 0.1, z, 4, 1.0, k, rnd);
      }
    }
  }

  // ── 6. glow from within: turquoise haze behind the curtain + a light ──
  const g18 = cave.section(cave.s0 + 3);
  const q4: number[] = [];
  for (const [u, h] of [[-1, 0.5], [1, 0.5], [-1, 27], [1, 27]] as const) {
    q4.push(g18.cx + g18.rx * u * (g18.hw - 1), g18.cy + h, g18.cz + g18.rz * u * (g18.hw - 1));
  }
  glow.grid(2, 2, q4, GLOW_HALO, '#37f0d6', 0.55, (r, c) => [c, r] as const);
  ctx.lights.add({ x: portal.cx + portal.tx * 8, y: waterC + 7, z: portal.cz + portal.tz * 8, color: '#5ff0e0', intensity: 520, distance: 48 });
  void crown;
  void clamp;
}
