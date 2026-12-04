/**
 * The banked-S marble archways of the Sunken Colonnade. Each arch spans the main channel in the plane perpendicular to the
 * track; its piers stand OUTSIDE the channel edges on their own pier pads (islets that stop short of every channel) and
 * its intrados keeps >= 10 m of clearance above the highest water of the channel. Arms are lofted from voussoir prisms
 * (not boxes), with keystone, moulded impost, ashlar courses, engaged Corinthian half columns, cornice and statues on
 * plinths. Variants: intact, broken crown, one surviving arm, cantilevered arm, spring stubs; some are overgrown.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import { standingColumn } from './colonnadeColumns';
import { buildIslet, type Islet } from './colonnadeIslets';
import { LF, OVERHEAD, type Out, type Shared, blob, groundMin, lerp, rr } from './colonnadeKit';
import { addLight, lantern, plinth, rubble, statue, type StatueKind } from './colonnadeProps';

/** How far above the water the piers' limestone takes the wet terrain material, m: past its tide line. */
export const WET_COURSE_M = 0.7;

/**
 * A limestone block, centred across the arch's plane, that stands through the waterline. Only the terrain materials
 * have the wet band and the caustics, but they also weather limestone like a natural cliff. So only the part below
 * WET_COURSE_M above the water takes one; the dry stone above keeps its own material.
 */
function waterlineBlock(
  out: Out, F: LF, x: number, y0: number, y1: number, width: number, depth: number, water: number,
): void {
  const split = Math.min(y1, Math.max(y0, water + WET_COURSE_M));
  if (split > y0) out.terr('limestone', water).box(F.m(x, (y0 + split) / 2, 0, width, split - y0, depth));
  if (y1 > split) out.surf('limestone').box(F.m(x, (split + y1) / 2, 0, width, y1 - split, depth));
}

export interface ArchSpec {
  /** Branch the arch spans (0 = main channel, 1 = Inner Temple Run). */
  branch?: number;
  s: number;
  /** Springing height above the highest water level of the channel (m). */
  spring: number;
  /** Intrados rise above the springing (m). */
  rise: number;
  /** Thickness along the track (m). */
  depth: number;
  /** Radial ring thickness (m). */
  ring: number;
  /** Wanted half width of a pier (m); reduced to fit between channels. */
  pier: number;
  variant: 'intact' | 'crown' | 'oneSide' | 'arm' | 'stubs';
  /** Surviving side for oneSide / arm (+1 right of travel, -1 left). */
  keep?: 1 | -1;
  /** Arm tip as a fraction of the intrados half span (broken variants). */
  gap?: number;
  columns: boolean;
  ivy: boolean;
  statues: StatueKind[] | null;
  /** Build a pier pad islet under each pier (default true). */
  pads?: boolean;
  /** Hang a lantern from the keystone of a complete arch (default true). */
  lanterns?: boolean;
  /** Statue height on the pier tops (default 4.6 m). */
  statueH?: number;
}

export interface ArchPier {
  side: 1 | -1;
  /** Pier centre in world x, z and half width. */
  x: number;
  z: number;
  pw: number;
  yBase: number;
  padTop: number;
  pad: Islet | null;
}

export interface ArchResult {
  spec: ArchSpec;
  yaw: number;
  cx: number;
  cz: number;
  ys: number;
  crown: number;
  half: number;
  piers: ArchPier[];
}

const SIDES: ReadonlyArray<1 | -1> = [1, -1];
const OVERHEAD_MARGIN = OVERHEAD + 0.6;
const V = new THREE.Vector3();

/** Cornice section (symmetric about z = 0) for a wall of half thickness hd: moulded overhang with a cyma and a fillet. */
function corniceProfile(hd: number): number[] {
  const half = [
    hd + 0.95, 0, hd + 0.95, 0.3, hd + 0.7, 0.38, hd + 0.7, 0.62, hd + 0.38, 0.72, hd + 0.52, 0.9, hd + 0.52, 1.12, hd + 0.1, 1.2,
  ];
  const out: number[] = [];
  for (let i = 0; i < half.length; i += 2) out.push(half[i]!, half[i + 1]!);
  for (let i = half.length - 2; i >= 0; i -= 2) out.push(-half[i]!, half[i + 1]!);
  return out;
}

export function buildArch(sh: Shared, spec: ArchSpec, rnd: () => number, seed: number): ArchResult {
  const { ctx, out, field } = sh;
  const br = spec.branch ?? 0;
  const smp = ctx.spline.sampleAt(br, spec.s, 0, createTrackSample());
  const hw = smp.halfWidth;
  const cy = smp.cy;
  const bt = smp.bankTan;
  const waterEdge: Record<string, number> = { '1': cy + hw * bt, '-1': cy - hw * bt };
  const refMax = Math.max(waterEdge['1']!, waterEdge['-1']!, cy);
  const f = ctx.frame(br, spec.s, 0, 0);
  const F = new LF(f.cx, 0, f.cz, f.yaw);
  const D = spec.depth;
  const t = spec.ring;
  const A = hw + 2.0;
  const ys = refMax + spec.spring;
  const B = spec.rise;
  const yT = ys + B + t + 1.7;
  const world = (lx: number, lz: number): [number, number] => {
    F.point(lx, 0, lz, V);
    return [V.x, V.z];
  };

  // ── fit piers between the channels
  const fit = (side: 1 | -1, want: number): number => {
    for (let pw = want; pw >= 1.5; pw -= 0.25) {
      let ok = true;
      for (const dx of [0, pw, 2 * pw]) {
        for (const dz of [-D / 2 - 0.6, 0, D / 2 + 0.6]) {
          const [x, z] = world(side * (A + dx), dz);
          if (field.clearance(x, z) < 1.5) ok = false;
        }
      }
      if (ok) return pw;
    }
    return 0;
  };
  const pws: Record<string, number> = { '1': fit(1, spec.pier), '-1': fit(-1, spec.pier) };
  const present = (side: 1 | -1): boolean => (pws[String(side)] ?? 0) > 0;
  if (!present(1) && !present(-1)) return { spec, yaw: f.yaw, cx: f.cx, cz: f.cz, ys, crown: ys + B, half: A, piers: [] };

  let keep: 1 | -1 = spec.keep ?? 1;
  let variant = spec.variant;
  if (!present(1) || !present(-1)) {
    if (variant === 'intact' || variant === 'crown' || variant === 'stubs') variant = 'arm';
    keep = present(1) ? 1 : -1;
  }

  // ── pier pads (islets) and pier footprints
  const piers: ArchPier[] = [];
  for (const side of SIDES) {
    if (!present(side)) continue;
    const pw = pws[String(side)]!;
    const [px, pz] = world(side * (A + pw), 0);
    const water = waterEdge[String(side)]!;
    const padTop = water + 1.3 + 0.35;
    const pad = spec.pads === false ? null : buildIslet(sh, {
      x: px, z: pz, yaw: f.yaw, rx: pw + 3.4, rz: D / 2 + 3.6, top: padTop, water, seed: seed + side, margin: 1.0,
      wobble: 0.16, topMat: 'limestone', slopeMat: 'sand', plateau: 0.7, res: 0.5, small: true,
    });
    const gMin = groundMin(ctx, px, pz, pw, padTop - 5);
    piers.push({ side, x: px, z: pz, pw, yBase: Math.min(gMin, padTop) - 2.2, padTop, pad });
    sh.occ.add(px, pz, pw + D / 2 + 1.5);
  }

  const g = out.surf('marble');
  const fol = out.surf('foliage');
  const gapFrac = spec.gap ?? 0.5;
  const arms: Array<{ side: 1 | -1; xb: number }> = [];
  if (variant === 'intact') arms.push({ side: 1, xb: 0 }, { side: -1, xb: 0 });
  else if (variant === 'crown') arms.push({ side: 1, xb: A * gapFrac * (0.9 + 0.2 * rnd()) }, { side: -1, xb: A * gapFrac * (0.9 + 0.2 * rnd()) });
  else if (variant === 'stubs') arms.push({ side: 1, xb: A * 0.72 }, { side: -1, xb: A * 0.7 });
  else arms.push({ side: keep, xb: A * gapFrac });
  const armSides = new Set(arms.map((a) => a.side));
  const yI = (x: number): number => ys + B * Math.sqrt(Math.max(0, 1 - (x / A) * (x / A)));

  for (const arm of arms) {
    const pier = piers.find((p) => p.side === arm.side);
    if (!pier) continue;
    const sg = arm.side;
    const pw = pier.pw;
    const xo = A + 2 * pw;
    const yb = pier.yBase;
    const full = arm.xb < 0.01;
    const thb = Math.acos(Math.min(1, arm.xb / A));
    const xt = full ? 0 : Math.min(xo - 1, arm.xb + t * 0.8 + 1.5 + rnd() * 2.5);
    // wall polygon (x = across the channel, y = absolute): pier + spandrel + attic, opening under the intrados
    const poly: number[] = [sg * A, yb, sg * xo, yb, sg * xo, yT, sg * xt, yT];
    if (!full) {
      const n = 5;
      for (let j = 1; j <= n; j++) {
        const k = j / n;
        poly.push(
          sg * (lerp(xt, arm.xb, k) + (rnd() - 0.5) * 0.9 * (1 - k)),
          lerp(yT, yI(arm.xb), Math.pow(k, 0.85)) + (rnd() - 0.5) * 0.9 * (1 - k),
        );
      }
    }
    const ni = Math.max(5, Math.round(((14 * thb) / (Math.PI / 2)) * sh.detail));
    for (let i = 0; i <= ni; i++) {
      const th = thb * (1 - i / ni);
      poly.push(sg * A * Math.cos(th), ys + B * Math.sin(th));
    }
    g.prism(F.m(0, 0, 0), poly, D);

    // voussoir ring
    const nv = Math.max(3, Math.round(((11 * thb) / (Math.PI / 2)) * (0.55 + 0.45 * sh.detail)));
    for (let i = 0; i < nv; i++) {
      const th0 = (thb * i) / nv + 0.006;
      const th1 = (thb * (i + 1)) / nv - 0.006;
      const prof = [
        sg * A * Math.cos(th0), ys + B * Math.sin(th0),
        sg * A * Math.cos(th1), ys + B * Math.sin(th1),
        sg * (A + t) * Math.cos(th1), ys + (B + 0.9 * t) * Math.sin(th1),
        sg * (A + t) * Math.cos(th0), ys + (B + 0.9 * t) * Math.sin(th0),
      ];
      (i % 2 === 0 ? out.surf('marble') : out.honey()).prism(F.m(0, 0, 0), prof, D + 0.5 + (i % 2) * 0.3);
    }
    out.surf('marble');
    // limestone foot course, ashlar string courses, impost, cornice and quoins
    const px = sg * (A + pw);
    const foot = pier.padTop + 1.3 - yb;
    // the foot course stands through the waterline (it wraps the pier wall up to here)
    waterlineBlock(out, F, px, yb, yb + foot, 2 * pw + 0.8, D + 0.8, waterEdge[String(sg)]!);
    for (let k = 1; k <= 3; k++) g.box(F.m(px, lerp(pier.padTop + 1.3, ys, k / 4), 0, 2 * pw + 0.4, 0.32, D + 0.42));
    g.box(F.m(sg * (A + 0.55), ys - 0.55, 0, 1.9, 1.1, D + 1.0));
    g.box(F.m(sg * (A + 0.15), ys - 1.25, 0, 1.2, 0.34, D + 1.3));
    const len = Math.abs(xo - xt) + 0.9;
    g.prism(F.m(sg * ((xo + xt) / 2), yT, 0, 1, 1, 1, Math.PI / 2, 0, 0), corniceProfile(D / 2), len);
    out.honey().box(F.m(sg * xo, yT - 1.5, 0, 0.5, 2.6, D + 0.55));
    out.surf('marble');
    // engaged Corinthian half columns and pilasters on both faces
    if (spec.columns) {
      const base = pier.padTop;
      const H = ys - 1.25 - base;
      // the face turned toward the approaching boats (local +z, boats travel along -z) gets the half column
      standingColumn(out, F.child(px, base, D / 2 + 0.38), { R: 0.92, H, seed: seed + sg * 7, full: false, facing: 1 }, sh.detail);
      for (const sx of [-1, 1]) out.honey().box(F.m(px + sx * (pw - 0.45), base + H / 2, D / 2 + 0.16, 0.9, H, 0.34));
      out.surf('marble');
    }
  }

  // keystone and inscription band for complete arches
  if (variant === 'intact') {
    const kt = B + 0.9 * t;
    g.prism(F.m(0, 0, 0), [-0.95, ys + B - 0.05, 0.95, ys + B - 0.05, 1.35, ys + kt + 0.55, -1.35, ys + kt + 0.55], D + 1.1);
    out.honey().box(F.m(0, ys + B - 0.6, 0, 1.4, 0.5, D + 1.5));
    for (const fz of [-1, 1]) out.honey().box(F.m(0, yT - 0.8, fz * (D / 2 + 0.06), Math.min(12, A * 0.35), 0.9, 0.14));
    out.surf('marble');
    if (spec.lanterns !== false) {
      // a bronze lantern on a chain from the keystone, always >= 10 m over the water
      const yk = ys + B - 0.9;
      out.surf('bronze').box(F.m(0, yk - 0.05, 0, 0.06, 1.1, 0.06));
      lantern(out, F.child(0, yk - 1.1, 0), sh.detail);
      F.point(0, yk - 2.0, 0, V);
      addLight(sh, V.x, V.y, V.z, '#ffc870', 260, 30, seed * 0.7);
    }
  }

  // statues on plinths atop the surviving piers
  if (spec.statues) {
    let k = 0;
    for (const pier of piers) {
      if (!armSides.has(pier.side)) continue;
      const kind = spec.statues[k++ % spec.statues.length]!;
      const Fp = F.child(pier.side * (A + 2 * pier.pw - 1.4), yT + 1.2, 0);
      const sH = spec.statueH ?? 4.6;
      plinth(out, Fp, 2.1 * sH / 4.6, 2.0 * sH / 4.6);
      statue(out, Fp.child(0, 2.0 * sH / 4.6, 0), sH, kind, rnd, sh.detail);
    }
  }

  // the opposite pier of a one-sided ruin: a ragged stump with fallen blocks; broken arms leave rubble on their pad
  for (const pier of piers) {
    const Fr = F.child(pier.side * (A + pier.pw + 0.6), pier.padTop, 0);
    if (variant === 'oneSide' && !armSides.has(pier.side)) {
      const hS = pier.padTop + rr(rnd, 5, 8.5);
      const px = pier.side * (A + pier.pw);
      waterlineBlock(out, F, px, pier.yBase, hS, 2 * pier.pw + 0.4, D + 0.4, waterEdge[String(pier.side)]!);
      for (let k = 0; k < 5; k++) {
        g.box(F.m(px + (rnd() - 0.5) * pier.pw * 1.4, hS + 0.25 + rnd() * 0.3, (rnd() - 0.5) * D * 0.8, 1.2 + rnd(), 0.5 + rnd() * 0.5, 1 + rnd() * 1.4, rnd() * 3, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.4));
      }
      rubble(out, Fr, rnd, pier.pw + 1.8, 7, 'marble');
    } else if (arms.some((a) => a.side === pier.side && a.xb > 0.01) && pier.pad) {
      rubble(out, Fr, rnd, pier.pw + 1.6, 6, 'marble');
    }
  }

  // ivy: clumps on the cornice, drapes down the pier faces and a few strands under the ring
  if (spec.ivy) {
    for (const arm of arms) {
      const pier = piers.find((p) => p.side === arm.side);
      if (!pier) continue;
      const sg = arm.side;
      const nB = Math.max(2, Math.round(3 * sh.density));
      for (let k = 0; k < nB; k++) {
        blob(fol, F.m(sg * rr(rnd, A + 0.3, A + 2 * pier.pw), yT + 1.2 + rnd() * 0.5, (rnd() - 0.5) * D * 0.7, rr(rnd, 0.8, 1.7), rr(rnd, 0.45, 0.8), rr(rnd, 0.8, 1.4)), seed + k * 3, 6, 3, 0.3);
      }
      const nD = Math.max(2, Math.round(4 * sh.density));
      for (let k = 0; k < nD; k++) {
        const len = rr(rnd, 3, 9);
        fol.box(F.m(sg * rr(rnd, A + 0.6, A + 2 * pier.pw - 0.6), yT - len / 2 - 0.2, (rnd() < 0.5 ? -1 : 1) * (D / 2 + 0.3), rr(rnd, 0.35, 0.9), len, 0.14, 0, 0, (rnd() - 0.5) * 0.15));
      }
      const thMax = Math.min(Math.acos(Math.min(1, arm.xb / A)), 1.1);
      for (let k = 0; k < 2; k++) {
        const th = rr(rnd, 0.05, Math.max(0.1, thMax));
        const sx = sg * A * Math.cos(th);
        const sy = yI(Math.abs(sx));
        const len = Math.min(rr(rnd, 1.5, 3.6), sy - refMax - OVERHEAD_MARGIN);
        if (len > 0.6) fol.box(F.m(sx, sy - len / 2 - 0.1, (rnd() - 0.5) * D * 0.6, 0.28, len, 0.16));
      }
    }
  }
  return { spec, yaw: f.yaw, cx: f.cx, cz: f.cz, ys, crown: ys + B, half: A, piers };
}
