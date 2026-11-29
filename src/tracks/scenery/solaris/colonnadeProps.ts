/**
 * Small props of the Sunken Colonnade: statues and herms, bronze tripod braziers, amphorae, hanging lanterns and votive
 * offerings, rubble. Local frames (y up, origin at the foot), merged into the kit through `Out`.
 */
import type * as THREE from 'three/webgpu';
import type { LF, Out, Shared } from './colonnadeKit';
import { TAU, blob, rod, rr, segs, strut } from './colonnadeKit';

// ───────────────────────────── statuary ─────────────────────────────

export type StatueKind = 'robed' | 'warrior' | 'broken' | 'victory';

/** A marble statue of height h standing on the local origin (the caller supplies the plinth). */
export function statue(o: Out, F: LF, h: number, kind: StatueKind, rnd: () => number, detail: number): void {
  const g = o.surf('marble');
  const br = o.surf('bronze');
  const seg = segs(7, detail, 5);
  const cut = kind === 'broken' ? 0.66 : 0.84;
  const prof = [
    0.01, 0, 0.15, 0, 0.16, 0.02, 0.15, 0.08, 0.125, 0.3, 0.092, 0.5, 0.11, 0.62, 0.096, 0.72, 0.045, 0.8, 0.036, 0.84,
  ];
  const pts: number[] = [];
  for (let i = 0; i < prof.length; i += 2) {
    if (prof[i + 1]! > cut) break;
    pts.push(prof[i]! * h, prof[i + 1]! * h);
  }
  if (kind === 'broken') pts.push(0.07 * h, 0.66 * h, 0.01, 0.66 * h);
  g.lathe(F.m(0, 0, 0), pts, seg);
  const lean = (rnd() - 0.5) * 0.04;
  if (kind !== 'broken') {
    g.sphere(F.m(0, 0.885 * h, 0, 0.058 * h, 0.07 * h, 0.062 * h, 0, lean), segs(6, detail, 5), 3);
    if (kind === 'warrior') {
      br.sphere(F.m(0, 0.9 * h, 0, 0.066 * h, 0.06 * h, 0.07 * h), segs(6, detail, 5), 3, 0, Math.PI * 0.55);
      br.box(F.m(0, 0.98 * h, -0.01 * h, 0.012 * h, 0.07 * h, 0.1 * h));
    }
  }
  // arms and attributes
  if (kind === 'robed' || kind === 'victory') {
    strut(g, F.base, 0.1 * h, 0.7 * h, 0, 0.19 * h, 0.82 * h, 0.02 * h, 0.032 * h);
    strut(g, F.base, -0.1 * h, 0.7 * h, 0, -0.14 * h, 0.52 * h, 0.05 * h, 0.03 * h);
    if (kind === 'victory') {
      // wings: two flat feathered wedges
      g.prism(F.m(0, 0.62 * h, -0.07 * h, 1, 1, 1, 0, 0, 0), [-0.02 * h, 0, -0.36 * h, 0.1 * h, -0.4 * h, 0.35 * h, -0.05 * h, 0.12 * h], 0.012 * h);
      g.prism(F.m(0, 0.62 * h, -0.07 * h, 1, 1, 1, 0, 0, 0), [0.02 * h, 0, 0.36 * h, 0.1 * h, 0.4 * h, 0.35 * h, 0.05 * h, 0.12 * h], 0.012 * h);
    }
  } else if (kind === 'warrior') {
    strut(g, F.base, 0.1 * h, 0.7 * h, 0, 0.2 * h, 0.8 * h, 0.03 * h, 0.034 * h);
    rod(br, F.base, 0.2 * h, 0.4 * h, 0.03 * h, 0.2 * h, 1.28 * h, 0.03 * h, 0.012 * h, 0.01 * h, 5);
    strut(g, F.base, -0.1 * h, 0.7 * h, 0, -0.16 * h, 0.55 * h, 0.04 * h, 0.034 * h);
    br.cyl(F.m(-0.17 * h, 0.55 * h, 0.07 * h, 1, 1, 1, 0.3, Math.PI / 2, 0), 0.13 * h, 0.13 * h, 0.018 * h, segs(8, detail, 6), 'both');
  } else {
    // broken: stub arm and a chipped shoulder
    strut(g, F.base, 0.09 * h, 0.64 * h, 0, 0.15 * h, 0.56 * h, 0.04 * h, 0.034 * h);
  }
  // drapery fold on the back
  g.box(F.m(0, 0.4 * h, -0.1 * h, 0.2 * h, 0.5 * h, 0.04 * h, 0, 0.08));
}

/** Herm: tapering square pillar, bearded head and stub arms, on a small base. */
export function herm(o: Out, F: LF, h: number, detail: number): void {
  const g = o.surf('marble');
  const w = 0.28 * h;
  g.box(F.m(0, 0.04 * h, 0, w * 1.3, 0.08 * h, w * 1.3));
  g.prism(F.m(0, 0.08 * h, 0), [-w / 2, 0, w / 2, 0, w * 0.4, 0.7 * h, -w * 0.4, 0.7 * h], w * 0.85);
  g.box(F.m(0, 0.7 * h, 0, w * 0.95, 0.04 * h, w * 0.78));
  g.sphere(F.m(0, 0.82 * h, 0, 0.1 * h, 0.115 * h, 0.1 * h), segs(6, detail, 5), 3);
  g.box(F.m(0.2 * h, 0.52 * h, 0.02 * h, 0.1 * h, 0.05 * h, 0.05 * h));
  g.box(F.m(-0.2 * h, 0.52 * h, 0.02 * h, 0.1 * h, 0.05 * h, 0.05 * h));
}

/** Statue plinth: stepped moulded block of footprint w x w and height h. */
export function plinth(o: Out, F: LF, w: number, h: number): void {
  const g = o.surf('marble');
  const lime = o.surf('limestone');
  lime.box(F.m(0, h * 0.09, 0, w * 1.18, h * 0.18, w * 1.18));
  g.box(F.m(0, h * 0.5, 0, w * 0.92, h * 0.64, w * 0.92));
  g.box(F.m(0, h * 0.86, 0, w * 1.08, h * 0.12, w * 1.08));
  g.box(F.m(0, h * 0.96, 0, w * 1.16, h * 0.08, w * 1.16));
}

// ───────────────────────────── braziers ─────────────────────────────

export interface BrazierOpts {
  scale: number;
  /** Coal glow intensity (emissive); fire cards are added by the caller. */
  glow: number;
}

/** Bronze tripod brazier. Local origin at the foot centre; the bowl rim is at y ~ 1.2 * scale. */
export function brazier(o: Out, F: LF, k: BrazierOpts, detail: number): void {
  const br = o.surf('bronze');
  const s = k.scale;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.4;
    rod(br, F.base, Math.cos(a) * 0.5 * s, 0, Math.sin(a) * 0.5 * s, Math.cos(a) * 0.2 * s, 0.98 * s, Math.sin(a) * 0.2 * s, 0.045 * s, 0.035 * s, 4);
  }
  const prof = [0.01, 0.88, 0.3, 0.92, 0.5, 1.14, 0.52, 1.2, 0.47, 1.2, 0.3, 1.02, 0.01, 0.97];
  br.lathe(F.m(0, 0, 0, s), prof, segs(8, detail, 6));
  // coal pile: a glowing dome that reads from the side as well as from above
  o.emis('#ff7a1a', k.glow).sphere(F.m(0, 1.0 * s, 0, 0.4 * s, 0.22 * s, 0.4 * s), segs(8, detail, 6), 3, 0, Math.PI / 2);
}

// ───────────────────────────── vessels ─────────────────────────────

/** Terracotta amphora about 1 m tall (unit scale); origin at its foot. */
export function amphora(o: Out, F: LF, detail: number): void {
  const t = o.surf('terracotta');
  const prof = [0.01, 0, 0.2, 0.3, 0.24, 0.52, 0.2, 0.72, 0.09, 0.93, 0.11, 1.0, 0.01, 1.0];
  t.lathe(F.m(0, 0, 0), prof, segs(6, detail, 5));
  strut(t, F.base, 0.0, 0.9, 0.09, 0.0, 0.68, 0.23, 0.04, 0.04);
}

/** Overturned bronze cauldron / large bowl, about 1.3 m wide. */
export function bowl(o: Out, F: LF, detail: number): void {
  const br = o.surf('bronze');
  br.lathe(F.m(0, 0, 0), [0.01, 0, 0.3, 0.02, 0.55, 0.14, 0.66, 0.34, 0.68, 0.42, 0.62, 0.42, 0.5, 0.2, 0.3, 0.07, 0.01, 0.06], segs(10, detail, 7));
}

// ───────────────────────────── lanterns and offerings ─────────────────────────────

/** Hanging bronze lantern with a warm emissive core; origin at the suspension ring. Height 0.8 m. */
export function lantern(o: Out, F: LF, detail: number): void {
  const br = o.surf('bronze');
  const seg = segs(6, detail, 5);
  br.cyl(F.m(0, -0.12, 0), 0.22, 0.02, 0.12, seg, 'none');
  br.cyl(F.m(0, -0.7, 0), 0.14, 0.2, 0.04, seg, 'both');
  o.emis('#ffcf7a', 3.2).cyl(F.m(0, -0.6, 0), 0.15, 0.17, 0.48, seg, 'none');
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    br.box(F.m(Math.cos(a) * 0.17, -0.38, Math.sin(a) * 0.17, 0.025, 0.5, 0.025));
  }
  br.box(F.m(0, -0.02, 0, 0.05, 0.1, 0.05));
}

/** Votive offering table: a small marble stand with a bowl, candles and flower heads. */
export function votive(o: Out, F: LF, rnd: () => number, detail: number): void {
  const g = o.surf('marble');
  const t = o.surf('terracotta');
  g.box(F.m(0, 0.55, 0, 0.9, 0.08, 0.6));
  g.box(F.m(-0.38, 0.27, 0, 0.07, 0.55, 0.5));
  g.box(F.m(0.38, 0.27, 0, 0.07, 0.55, 0.5));
  t.lathe(F.m(-0.18, 0.59, 0), [0.01, 0, 0.1, 0, 0.16, 0.08, 0.15, 0.1, 0.01, 0.06], segs(8, detail, 6));
  const fol = o.surf('foliage');
  for (let i = 0; i < 2; i++) fol.sphere(F.m(-0.18 + (rnd() - 0.5) * 0.14, 0.7 + rnd() * 0.04, (rnd() - 0.5) * 0.1, 0.05, 0.035, 0.05), 5, 3);
  const cd = o.emis('#ffcf7a', 3.2);
  for (let i = 0; i < 3; i++) cd.cyl(F.m(0.1 + i * 0.12, 0.59, (rnd() - 0.5) * 0.3), 0.025, 0.02, 0.12 + rnd() * 0.08, 5, 'top');
}

// ───────────────────────────── rubble ─────────────────────────────

/** A scatter of rubble blocks and chunks around (0, 0) within radius r. */
export function rubble(o: Out, F: LF, rnd: () => number, r: number, count: number, kind: 'marble' | 'limestone' = 'limestone'): void {
  const g = o.surf(kind);
  const g2 = o.surf('limestone');
  for (let i = 0; i < count; i++) {
    const a = rnd() * TAU;
    const d = Math.sqrt(rnd()) * r;
    const sz = rr(rnd, 0.25, 0.9);
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (rnd() < 0.55) {
      g.box(F.m(x, sz * 0.3, z, sz * rr(rnd, 0.9, 1.8), sz * rr(rnd, 0.5, 0.9), sz * rr(rnd, 0.8, 1.4), rnd() * 3, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5));
    } else {
      blob(g2, F.m(x, sz * 0.25, z, sz * 0.9, sz * 0.55, sz * 0.8, rnd() * 3), i + 11, 6, 4, 0.35, 1.8);
    }
  }
}

// ───────────────────────────── fire ─────────────────────────────

/** An animated flame (fx cards, additive) at a world position, optionally with a pooled warm light. Above-water only. */
export function fire(sh: Shared, x: number, y: number, z: number, scale: number, light: boolean, phase: number): void {
  const { ctx } = sh;
  const flame = ctx.fx.flame({ height: 1.5 * scale, width: 1.0 * scale });
  flame.position.set(x, y, z);
  flame.userData['nonSolid'] = true;
  ctx.root.add(flame);
  sh.stats.flames++;
  sh.disposers.push(() => {
    flame.removeFromParent();
    flame.traverse((o) => { (o as THREE.Mesh).geometry?.dispose?.(); });
  });
  if (light) addLight(sh, x, y + 0.9 * scale, z, '#ff9a3c', 380 * scale, 28, phase);
}

/** A pooled, flickering point-light source (build time only). */
export function addLight(sh: Shared, x: number, y: number, z: number, color: string, intensity: number, distance: number, phase: number): void {
  sh.ctx.lights.add({
    x, y, z, color, intensity, distance,
    pulse: (t: number) => 0.82 + 0.12 * Math.sin(t * 9.1 + phase) + 0.08 * Math.sin(t * 17.3 + phase * 1.7),
  });
  sh.stats.lights++;
}
