/**
 * Grotto Vault: the smugglers' lanterns and the ruined shrine beside the Apex Gold Core.
 *
 * The shrine is a built-up masonry front (coursed ashlar backing, marble temple front with fluted pilasters, a coffered
 * arch frame around a dark niche, a golden idol with a trident on an altar plinth, bronze braziers, a bronze-tiled
 * frieze and relief walls) standing on stepped marble flush with the right cave wall, a few metres after the Gold Core
 * (branch s 300). One pilaster is snapped and lies across the steps; part of the pediment is gone.
 * Everything stays within LANE_WALL_BAND (1.5 m) of the wall: the lane in front of it is clear.
 *
 * Local frame of the shrine: origin on the wall plane (|u| = hw) at the water level; local -Z points out into the cave,
 * +X runs along the wall, +Y is up.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { GrottoCtx } from './grotto';
import type { Ledge, Side, Strand } from './grottoCave';
import { GLOW_HALO, GLOW_POOL } from './grottoGlow';
import { blob, Frame, TAU } from './grottoRock';

export interface ShrineOut {
  /** Wall zones the cave dressing must leave free. */
  avoid: Array<{ s: number; side: Side; r: number }>;
  strands: Strand[];
}

/** Arch-topped (or flat) polygon outline, CCW from +Z: half width hw, straight to yS then a semicircle-ish arch of rise rise. */
function archProfile(x0: number, y0: number, hw: number, yS: number, rise: number, n = 12): number[] {
  const p: number[] = [x0 - hw, y0, x0 + hw, y0, x0 + hw, yS];
  for (let i = 1; i < n; i++) {
    const a = (i / n) * Math.PI;
    p.push(x0 + hw * Math.cos(a), yS + rise * Math.sin(a));
  }
  p.push(x0 - hw, yS);
  return p;
}

/** Arch BAND outline (between an inner and outer arch), CCW. */
function archBand(x0: number, y0: number, hwIn: number, hwOut: number, yS: number, riseIn: number, riseOut: number, n = 12): number[] {
  const p: number[] = [x0 + hwIn, y0, x0 + hwOut, y0, x0 + hwOut, yS];
  for (let i = 1; i < n; i++) {
    const a = (i / n) * Math.PI;
    p.push(x0 + hwOut * Math.cos(a), yS + riseOut * Math.sin(a));
  }
  p.push(x0 - hwOut, yS, x0 - hwOut, y0, x0 - hwIn, y0, x0 - hwIn, yS);
  for (let i = n - 1; i >= 1; i--) {
    const a = (i / n) * Math.PI;
    p.push(x0 + hwIn * Math.cos(a), yS + riseIn * Math.sin(a));
  }
  return p;
}

/** Fluted classical column standing on local y = 0 (matrix m), total height H, shaft radius R. */
function flutedColumn(g: GeoBuilder, m: THREE.Matrix4, H: number, R: number, seg: number, flutes: number, snap = 0): void {
  const prof: Array<[number, number, number]> = [
    [0, 1.3, 0], [0.12, 1.3, 0], [0.12, 1.12, 0], [0.26, 1.12, 0], [0.34, 1.0, 0],
  ];
  const shaftTop = H - 0.85;
  const shaftRows = 6;
  for (let i = 0; i <= shaftRows; i++) {
    const t = i / shaftRows;
    prof.push([0.4 + (shaftTop - 0.4) * t, 0.97 - 0.2 * t + 0.05 * Math.sin(Math.PI * Math.min(1, t * 1.4)), 1]);
  }
  if (snap === 0) {
    prof.push([shaftTop + 0.04, 0.8, 0], [shaftTop + 0.12, 0.9, 0], [H - 0.6, 1.05, 0], [H - 0.32, 1.28, 0], [H - 0.16, 1.4, 0], [H - 0.12, 1.4, 0], [H, 1.4, 0]);
  }
  const rows = prof.length;
  const cols = seg + 1;
  const pts = new Float32Array(rows * cols * 3);
  for (let i = 0; i < rows; i++) {
    const [y, rm, fl] = prof[i]!;
    // a snapped column ends in a ragged break
    for (let j = 0; j < cols; j++) {
      const a = (j / seg) * TAU;
      const flute = 1 - fl * 0.07 * (0.5 + 0.5 * Math.cos(a * flutes));
      let yy = y;
      if (snap > 0 && i === rows - 1) yy = y - snap * (0.5 + 0.5 * Math.sin(a * 2 + 1.3));
      const r = R * rm * flute;
      const k = (i * cols + j) * 3;
      pts[k] = Math.cos(a) * r;
      pts[k + 1] = yy;
      pts[k + 2] = Math.sin(a) * r;
    }
  }
  g.grid(rows, cols, pts, { closeCols: true, flip: true }, m);
}

/** Stylised standing idol (sea-deity with a trident), base centre at the local origin of `m`. */
function idol(gold: GeoBuilder, bronze: GeoBuilder, m: THREE.Matrix4, detail: number): void {
  const seg = Math.max(8, Math.round(14 * detail));
  // `m` is the caller's shared scratch matrix: keep a copy and compose every part onto it (a bare `xf` is a WORLD
  // transform, and would hang the head, halo and trident at the world origin, which is the start line)
  const base = m.clone();
  const part = new THREE.Matrix4();
  const L = (local: THREE.Matrix4): THREE.Matrix4 => part.multiplyMatrices(base, local);
  gold.lathe(base, [0.0, 0.0, 0.64, 0.0, 0.62, 0.22, 0.5, 0.7, 0.4, 1.2, 0.42, 1.5, 0.34, 1.72, 0.2, 1.86, 0.1, 1.96, 0.0, 1.96], seg);
  // shoulders / chest band, head, crown with spikes
  gold.sphere(L(xf(0, 1.55, 0, 0.36, 0.28, 0.24)), seg, 6);
  gold.sphere(L(xf(0, 2.14, 0, 0.2, 0.22, 0.2)), seg, 7);
  gold.cyl(L(xf(0, 2.28, 0)), 0.23, 0.02, 0.5, seg, 'bottom');
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    gold.cyl(L(xf(Math.cos(a) * 0.2, 2.3, Math.sin(a) * 0.2, 1, 1, 1, 0, Math.sin(a) * 0.25, -Math.cos(a) * 0.25)), 0.04, 0.0, 0.36, 5, 'none');
  }
  // arms: one lowered, one raised to the trident
  gold.cyl(L(xf(-0.34, 1.7, 0, 1, 1, 1, 0, 0, 0.9)), 0.08, 0.06, 0.62, 6);
  gold.cyl(L(xf(0.34, 1.7, 0, 1, 1, 1, 0, 0, -0.55)), 0.08, 0.06, 0.55, 6);
  // halo ring behind the head
  gold.torus(L(xf(0, 2.14, 0.22, 1, 1, 1, 0, Math.PI / 2, 0)), 0.52, 0.035, 20, 5);
  // trident: staff and three prongs (bronze)
  bronze.cyl(L(xf(0.62, 0.05, -0.05)), 0.04, 0.03, 3.3, 6);
  bronze.cyl(L(xf(0.62, 3.3, -0.05)), 0.05, 0.0, 0.5, 6, 'none');
  bronze.cyl(L(xf(0.62 - 0.17, 3.2, -0.05, 1, 1, 1, 0, 0, 0.22)), 0.035, 0.0, 0.5, 5, 'none');
  bronze.cyl(L(xf(0.62 + 0.17, 3.2, -0.05, 1, 1, 1, 0, 0, -0.22)), 0.035, 0.0, 0.5, 5, 'none');
}

/** Bowl brazier on a tripod: returns the world position of the flame base. */
function brazier(bronze: GeoBuilder, F: Frame, lx: number, ly: number, lz: number, detail: number): void {
  const seg = Math.max(6, Math.round(10 * detail));
  bronze.lathe(F.m(lx, ly + 0.8, lz), [0.0, 0.0, 0.18, 0.02, 0.34, 0.22, 0.42, 0.4, 0.38, 0.42, 0.3, 0.3, 0.0, 0.18], seg);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    bronze.cyl(F.m(lx + Math.cos(a) * 0.2, ly, lz + Math.sin(a) * 0.2, 1, 1, 1, 0, Math.sin(a) * 0.18, -Math.cos(a) * 0.18), 0.045, 0.03, 0.9, 5, 'none');
  }
  bronze.torus(F.m(lx, ly + 0.45, lz), 0.19, 0.025, 12, 4);
}

function pulseFlicker(phase: number): (t: number) => number {
  return (t) => 0.8 + 0.12 * Math.sin(t * 9.1 + phase) + 0.08 * Math.sin(t * 17.3 + phase * 2.1);
}

/** A flame mesh of its own (the two brazier fires: each keeps its own flicker phase). */
function addFlame(G: GrottoCtx, x: number, y: number, z: number, height: number, width: number): void {
  const f = G.ctx.fx.flame({ height, width, color: '#ff8a2a', intensity: 1.5 });
  f.position.set(x, y, z);
  f.userData['nonSolid'] = true;
  G.own.fxObject(f, G.ctx.root);
}

export function buildShrine(G: GrottoCtx): ShrineOut {
  const { ctx, cave, glow, K } = G;
  const out: ShrineOut = { avoid: [], strands: [] };
  const core = ctx.layout.pickups.find((p) => p.branch === cave.branch && p.kind === 'gold');
  const sCore = core ? core.s : 300;
  const side: Side = 1;
  const rnd = ctx.rng('grotto:shrine');
  const det = ctx.q.detail;
  const dens = ctx.q.density;

  // straightest stretch of the right wall a little after the Gold Core
  let sBest = sCore + 10;
  let bestScore = Infinity;
  for (let s = sCore + 4; s <= sCore + 26; s += 1) {
    if (s > cave.s1 - 20) break;
    let worst = 0;
    for (let ds = -6; ds <= 6; ds += 3) {
      const sec = cave.section(s + ds);
      for (const h of [0, 3, 6, 9]) worst = Math.max(worst, cave.wallU(sec, side, h) - sec.hw);
    }
    if (worst < bestScore) { bestScore = worst; sBest = s; }
  }
  const sec = cave.section(sBest);
  const ref = sec.hw; // wall plane
  const lx = -side * sec.rx;
  const lz = -side * sec.rz;
  const wp = cave.at(sec, side * ref, 0);
  // local -Z toward the lane: yaw with local Z = -lane direction
  const yaw = Math.atan2(-lx, -lz);
  const F = new Frame(wp.x, sec.cy, wp.z, yaw);
  out.avoid.push({ s: sBest, side, r: 15 });
  out.avoid.push({ s: sBest - 12, side: -1, r: 9 });

  const marble = K.surface('marble');
  const lime = K.lime(-1000);
  const bronze = K.surface('bronze');
  const dark = K.surface('darkConcrete', false);
  const gold = K.emissive('#ffc43e', 1.15);
  const moss = K.moss(sec.cy);

  // ── coursed ashlar backing (the built-up wall): 10 courses, ragged at the top ──
  const courses = 10;
  for (let i = 0; i < courses; i++) {
    const w = i < 7 ? 27 : 27 - (i - 6) * (3 + rnd() * 3);
    const dx = i < 7 ? (rnd() - 0.5) * 0.4 : (rnd() - 0.5) * 4;
    lime.box(F.m(dx, -0.4 + 0.92 * i + 0.45, 1.45 + (rnd() - 0.5) * 0.06, w, 0.88, 3.2));
  }
  // block joints on the lower courses: short dark seams
  for (let i = 0; i < Math.round(18 * dens); i++) {
    const cx = (rnd() - 0.5) * 24;
    const cy = 0.1 + Math.floor(rnd() * 6) * 0.92;
    dark.box(F.m(cx, cy + 0.45, -0.24, 0.05, 0.84, 0.03));
  }

  // ── stepped marble platform (the left end of the lowest step has collapsed) ──
  const stepH = 0.62;
  marble.box(F.m(2.6, 0.1, -0.58, 7.0, stepH + 0.4, 1.14));
  marble.box(F.m(-4.4, 0.0, -0.55, 1.8, stepH + 0.2, 1.0, 0.12));
  marble.box(F.m(0.4, 0.55, -0.5, 9.6, stepH, 1.0));
  marble.box(F.m(0.0, 1.1, -0.38, 8.4, 0.5, 0.76));
  // cornice lip along the top step
  marble.box(F.m(0, 1.4, -0.72, 8.7, 0.1, 0.22));
  // rubble where the steps broke away
  const P = new THREE.Vector3();
  for (let i = 0; i < 5; i++) {
    F.p(-5.6 + rnd() * 2.4, 0.15, -0.55 - rnd() * 0.15, P);
    blob(marble, P.x, sec.cy + 0.12, P.z, 0.3 + rnd() * 0.25, 0.26, 0.3 + rnd() * 0.2, rnd() * TAU, i + 5, 6, 4, 0.3);
  }

  // ── marble temple front: slab, arch frame, dark niche, keystone, pediment, frieze ──
  marble.box(F.m(0, 5.5, 0.0, 9.0, 7.8, 0.4));
  const niche = archProfile(0, 1.6, 1.85, 5.5, 1.85, 14);
  dark.prism(F.m(0, 0, -0.28), niche, 0.1);
  marble.prism(F.m(0, 0, -0.4), archBand(0, 1.6, 1.85, 2.35, 5.5, 1.85, 2.35, 14), 0.38);
  marble.box(F.m(0, 5.5 + 2.35 + 0.15, -0.46, 0.7, 0.5, 0.5, 0, 0, 0.0));
  // fluted pilasters (the right one snapped, its upper half lies across the steps)
  const segC = Math.max(8, Math.round(12 * det));
  flutedColumn(marble, F.m(-3.6, 1.6, -0.78), 6.3, 0.4, segC, 8);
  flutedColumn(marble, F.m(3.6, 1.6, -0.78), 3.8, 0.4, segC, 8, 0.5);
  // fallen upper shaft + capital, lying at an angle across the steps
  marble.cyl(F.m(2.3, 1.7, -0.95, 1, 1, 1, 0.5, 0, Math.PI / 2 - 0.04), 0.36, 0.32, 2.6, segC);
  marble.cyl(F.m(0.9, 1.5, -0.9, 1, 1, 1, 0.9, 0, Math.PI / 2 + 0.05), 0.46, 0.46, 0.45, segC);
  // architrave + frieze + broken pediment
  marble.box(F.m(-1.2, 8.15, -0.74, 6.6, 0.8, 1.0));
  marble.box(F.m(3.2, 8.05, -0.74, 1.6, 0.6, 1.0, 0, 0, 0.06));
  marble.prism(F.m(-1.5, 8.55, -0.7), [-3.9, 0, 3.7, 0, 3.7, 0.4, 0.0, 1.9, -3.9, 0.4], 0.8);
  for (let i = 0; i < 8; i++) {
    const x = -4.0 + i * 0.84;
    bronze.box(F.m(x, 8.15, -1.27, 0.6, 0.55, 0.08));
    gold.box(F.m(x, 8.15, -1.32, 0.18, 0.18, 0.04, 0, 0, Math.PI / 4));
  }

  // ── altar plinth, idol, braziers ──
  marble.box(F.m(0, 1.8, -0.62, 2.5, 0.38, 0.95));
  marble.box(F.m(0, 2.3, -0.58, 2.1, 0.7, 0.85));
  marble.box(F.m(0, 2.72, -0.6, 2.3, 0.14, 0.95));
  idol(gold, bronze, F.m(0, 2.79, -0.55), det);
  brazier(bronze, F, -1.95, 1.4, -0.95, det);
  brazier(bronze, F, 1.95, 1.4, -0.95, det);
  const f1 = F.p(-1.95, 2.25, -0.95);
  const f2 = F.p(1.95, 2.25, -0.95);
  addFlame(G, f1.x, f1.y, f1.z, 1.2, 0.8);
  addFlame(G, f2.x, f2.y, f2.z, 1.2, 0.8);
  ctx.lights.add({ x: f1.x, y: f1.y + 0.8, z: f1.z, color: '#ffa04a', intensity: 360, distance: 28, pulse: pulseFlicker(0.4) });
  ctx.lights.add({ x: f2.x, y: f2.y + 0.8, z: f2.z, color: '#ff9a40', intensity: 360, distance: 28, pulse: pulseFlicker(2.1) });

  // gold halo behind the idol (vertical quad on the niche) + a warm reflection on the water
  const q = (x: number, y: number): [number, number, number] => { const v = F.p(x, y, -0.5); return [v.x, v.y, v.z]; };
  const quad = [...q(-3.4, 0.2), ...q(3.4, 0.2), ...q(-3.4, 7.2), ...q(3.4, 7.2)];
  glow.grid(2, 2, quad, GLOW_HALO, '#ffbe4a', 1.1, (r, c) => [c, r] as const);
  const wr = F.p(0, 0.08, -4.2);
  glow.disc(wr.x, sec.cy + 0.08, wr.z, sec.tx, sec.tz, 7.5, 4.2, GLOW_POOL, '#ff9d3a', 0.55);

  // ── relief walls: bronze tiles with raised ribs + roundels on the backing, both sides of the temple front ──
  const tile = (x: number, y: number, w: number, h: number): void => {
    bronze.box(F.m(x, y, -0.3, w, h, 0.1));
    for (let k = -1; k <= 1; k++) gold.box(F.m(x + k * w * 0.27, y, -0.37, 0.05, h * 0.78, 0.05));
    bronze.cyl(F.m(x, y + h * 0.28, -0.35, 1, 1, 1, 0, Math.PI / 2, 0), w * 0.2, w * 0.2, 0.06, 10);
  };
  for (let i = 0; i < 6; i++) {
    if (i !== 2) tile(-6.6 - i * 1.75, 3.6 + (rnd() - 0.5) * 0.2, 1.4, 2.9);
    if (i !== 4) tile(6.0 + i * 1.75, 3.6 + (rnd() - 0.5) * 0.2, 1.4, 2.9);
  }
  // frieze bands under and over the tiles
  marble.box(F.m(-12.6, 5.35, -0.36, 9, 0.22, 0.3));
  marble.box(F.m(12.4, 5.35, -0.36, 9, 0.22, 0.3));
  marble.box(F.m(-12.6, 1.65, -0.36, 9, 0.22, 0.3));
  marble.box(F.m(12.4, 1.65, -0.36, 9, 0.22, 0.3));
  // moss and weathering on the broken top courses
  for (let i = 0; i < 5; i++) {
    F.p(-12 + rnd() * 24, 8.6 + rnd() * 0.4, 0.1, P);
    blob(moss, P.x, P.y, P.z, 1.0 + rnd() * 0.8, 0.35, 0.8, yaw, 40 + i, 7, 4, 0.3);
  }
  // a thin trickle down the wall beside the shrine
  const tr = F.p(8.4, 9.2, -0.6);
  out.strands.push({ x: tr.x, y: tr.y, z: tr.z, yaw: Math.atan2(lx, lz), width: 0.45, height: 9 });

  return out;
}

/** Smugglers' lanterns hung on the ledges (and the opposite relief): a bracket, a cage, an amber core and a small flame. */
export function buildLanterns(G: GrottoCtx, ledges: readonly Ledge[]): void {
  const { ctx, glow, K } = G;
  const rnd = ctx.rng('grotto:lanterns');
  const sorted = [...ledges].sort((a, b) => a.s - b.s);
  const want = Math.max(3, Math.round(6 * ctx.q.density));
  const picked: Ledge[] = [];
  const minGap = (G.cave.s1 - G.cave.s0) / (want + 1) * 0.7;
  for (const l of sorted) {
    if (picked.every((p) => Math.abs(p.s - l.s) > minGap)) picked.push(l);
    if (picked.length >= want) break;
  }
  for (const l of picked) {
    const bronze = K.surface('bronze', false);
    const amber = K.emissive('#ffb347', 1.9);
    const timber = K.bark();
    const sec = G.cave.section(l.s);
    const lx = -l.side * sec.rx;
    const lz = -l.side * sec.rz;
    // post planted on the ledge, arm reaching toward the lane, lantern hanging from the arm tip
    const px = l.x + lx * 0.25;
    const pz = l.z + lz * 0.25;
    timber.cyl(xf(px, l.y, pz), 0.07, 0.06, 1.5, 6, 'none');
    const ax = px + lx * 0.55;
    const az = pz + lz * 0.55;
    timber.box(xf((px + ax) / 2, l.y + 1.45, (pz + az) / 2, 0.08, 0.08, 0.7, Math.atan2(lx, lz) + Math.PI, 0, 0));
    const hy = l.y + 1.05;
    bronze.cyl(xf(ax, hy - 0.05, az), 0.015, 0.015, 0.35, 4, 'none');
    bronze.cyl(xf(ax, hy - 0.5, az), 0.13, 0.13, 0.05, 8);
    bronze.cyl(xf(ax, hy - 0.05, az), 0.16, 0.02, 0.18, 8, 'bottom');
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.4;
      bronze.box(xf(ax + Math.cos(a) * 0.12, hy - 0.28, az + Math.sin(a) * 0.12, 0.025, 0.42, 0.025));
    }
    amber.sphere(xf(ax, hy - 0.3, az, 0.1, 0.13, 0.1), 8, 5);
    G.flames.push({ x: ax, y: hy - 0.42, z: az, height: 0.5, width: 0.34 });
    glow.disc(ax, l.y + 0.06, az, sec.tx, sec.tz, 1.8, 1.3, GLOW_POOL, '#ff9d45', 0.6);
    ctx.lights.add({ x: ax, y: hy - 0.3, z: az, color: '#ffae55', intensity: 220, distance: 26, pulse: pulseFlicker(rnd() * 6) });
  }
}
