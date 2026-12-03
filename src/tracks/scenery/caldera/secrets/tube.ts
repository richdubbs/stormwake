/**
 * THE LAVA TUBE (hidden by a CURTAIN). Entry: level, in the left wall of the Cape Sweep, behind a pour of magma.
 *
 * Clue (`magma-curtain:fall`): a curtain of magma, as wide as the mouth and 17 m tall: ragged sheets and streams spilling from notches
 * in a basalt lintel into churns of glowing froth and steam, drops falling from their broken runs, wide gaps the dark of the tube
 * shows through, and two fire baskets on the jambs (the course's own molten shader on world meshes: boats pass through it, nothing
 * is drawn on the lens, and every pour draws in to nothing as the camera reaches it). It is the only lit, moving face on that wall,
 * seen from far down the straight before.
 * Interior: the layout's cave shell as a real lava tube: ribbed rings of rock, glowing seams along both walls, thin drip falls from
 * the roof, magma lamps and lit lanterns on both water edges.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../../kit/types';
import type { TunnelShellInfo } from '../../terrain/api';
import { boulder, cluster, columnBetween, talus } from '../art/geo';
import { boilFoam, joinFoam } from '../art/laneFoam';
import { LavaBatch, type LavaKind, type StrandRow } from '../art/lava';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { rib, shellPoint } from '../cavern';
import { buildSprites, calderaFx, createEmberMaterial, createFlameMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';
import { PAL, scaled } from '../common';
import { pourFroth, splashSteam } from '../gameplay/curtains';
import { addEdgePosts, addLamps, addLava, addPart, boundsOf, nameGroup } from './kit';
import { routePoint, type SecretSite } from './plan';

export const TUBE_CLUE = 'magma-curtain';
export const CURTAIN_H = 17;
/** The pours of the curtain: [offset from the middle as a share of the half width, half width and half depth (m) on a 22 m
 *  mouth]. A few ragged sheets and streams, no two alike, with gaps between them. */
export const TUBE_POURS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.86, 1.55, 0.44], [-0.54, 0.24, 0.22], [-0.25, 0.92, 0.32], [0.12, 0.15, 0.14], [0.43, 0.46, 0.3], [0.82, 1.78, 0.46],
];

/**
 * A fissure of lava on the tube's shell: a crooked trunk climbing from the foot of the wall on `side` (0 = low t) to the share
 * `top` of the way round the vault, thinning as it goes, with two or three forks leaving it.
 */
function shellFissure(
  ctx: BuildContext, tun: TunnelShellInfo, set: LavaBatch, s: number, side: 0 | 1, foot: number, top: number, width: number, rnd: () => number,
): void {
  const turn = side === 0 ? 1 : -1;
  const ribbon = (path: ReadonlyArray<{ s: number; t: number }>, w0: number, heat: number): void => {
    set.ribbon(path.map((p, i) => {
      const t = side === 0 ? p.t : 1 - p.t;
      const here = shellPoint(ctx, tun, p.s, t, 0.26);
      const above = shellPoint(ctx, tun, p.s, t + 0.012 * turn, 0.26);
      const beyond = shellPoint(ctx, tun, p.s + 1, t, 0.26);
      const ux = above[0] - here[0], uy = above[1] - here[1], uz = above[2] - here[2];
      const ul = Math.hypot(ux, uy, uz) || 1;
      const ax = beyond[0] - here[0], ay = beyond[1] - here[1], az = beyond[2] - here[2];
      const al = Math.hypot(ax, ay, az) || 1;
      // across the way it runs at this node
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(path.length - 1, i + 1)]!;
      const ds = b.s - a.s;
      const du = ((b.t - a.t) / 0.012) * ul;
      const d = Math.hypot(ds, du) || 1;
      const k = i / (path.length - 1);
      const w = w0 * (1 - k * 0.76) * (0.6 + rnd() * 0.8);
      return {
        x: here[0], y: here[1], z: here[2],
        sx: ((ax / al) * (du / d) - (ux / ul) * (ds / d)) * w, sy: ((ay / al) * (du / d) - (uy / ul) * (ds / d)) * w, sz: ((az / al) * (du / d) - (uz / ul) * (ds / d)) * w,
        along: p.s + p.t * 40, heat: heat - k * 0.26,
      };
    }), 3, 2);
  };
  const steps = 8;
  const trunk: Array<{ s: number; t: number }> = [];
  let so = s;
  for (let i = 0; i <= steps; i++) {
    so += (rnd() - 0.4) * 1.7;
    trunk.push({ s: so, t: foot + (top - foot) * (i / steps) + (i > 0 && i < steps ? (rnd() - 0.5) * 0.016 : 0) });
  }
  ribbon(trunk, width, 0.88);
  const forks = 2 + (rnd() < 0.4 ? 1 : 0);
  for (let n = 0; n < forks; n++) {
    const from = trunk[1 + Math.floor(rnd() * (steps - 3))]!;
    const way = (n % 2 === 0 ? 1 : -1) * (0.6 + rnd() * 0.9);
    const path = [from];
    const m = 3 + Math.floor(rnd() * 3);
    for (let i = 1; i <= m; i++) path.push({ s: path[i - 1]!.s + way * (0.4 + rnd() * 1.1), t: path[i - 1]!.t + 0.004 + rnd() * 0.022 });
    ribbon(path, width * 0.52, 0.76);
  }
}

export function buildTube(ctx: BuildContext, site: SecretSite): void {
  const fx = calderaFx(ctx);
  const g = site.geo;
  const at = routePoint(ctx.spline, site.branch, g.mouthS + 5, 0, 0);
  const half = ctx.frame(site.branch, g.mouthS + 5, 0, 0).halfWidth;
  const width = Math.max(10, half * 2 - 2);
  const rnd = ctx.rng('secret:tube');
  const rx = Math.cos(at.yaw);
  const rz = -Math.sin(at.yaw);
  const fwdX = -Math.sin(at.yaw);
  const fwdZ = -Math.cos(at.yaw);
  const point = (u: number, y: number, d = 0): [number, number, number] => [at.x + rx * u + fwdX * d, at.y + y, at.z + rz * u + fwdZ * d];

  // ───── the curtain: separate round pours from notches in a lintel into the water ─────
  const group = new THREE.Group();
  nameGroup(group, TUBE_CLUE, 'fall');
  const pours = new LavaBatch();
  const froth: THREE.BufferGeometry[] = [];
  const dripFrom: Array<[number, number, number]> = [];
  const hi = ctx.quality === 'ultra' || ctx.quality === 'high';
  const sides = hi ? 7 : 5;
  const fall = hi ? 17 : ctx.quality === 'medium' ? 12 : 9;
  // the lintel follows the arch: lowest at the jambs
  const lip = (c: number): number => CURTAIN_H - 4.4 * Math.pow(Math.min(1, Math.abs(c)), 2.6);
  const feet: Array<{ u: number; d: number; r: number }> = [];
  /** One run from the lintel: half width `r`, half depth `deep`, reaching `drop` of the way down (1 = into the sea). */
  const run = (u0: number, top: number, d0: number, r: number, deep: number, drop: number, heat: number, steps: number, seg: number, k: number): { u: number; y: number; d: number } => {
    const rows: StrandRow[] = [];
    let along = k * 9.3;
    let prev: [number, number, number] | null = null;
    const push = (u: number, y: number, d: number, wide: number, thick: number, hot: number): void => {
      const q = point(u, y, d);
      if (prev) along += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]);
      prev = q;
      rows.push({ x: q[0], y: q[1], z: q[2], r: wide, rd: thick, along, heat: hot });
    };
    // it wells out of the notch, narrow in its throat, and rolls over the edge in a round elbow
    push(u0, top + 2.1, d0 + 1.2, r * 0.5, deep * 0.6, heat + 0.2);
    push(u0, top + 1.75, d0 + 0.7, r * 0.8, deep, heat + 0.22);
    push(u0, top + 1.15, d0 + 0.25, r * 1.04, deep * 1.3, heat + 0.2);
    push(u0, top + 0.4, d0 - 0.1, r * 1.18, deep * 1.3, heat + 0.15);
    const sheet = r > deep * 1.8;
    const phase = rnd() * 6.28;
    let end = { u: u0, y: top, d: d0 - 0.2 };
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * drop;
      // (a sheet's two edges wander unevenly; a stream only sways)
      const u = u0 + Math.sin(t * 5.6 + phase) * 0.36 * t + Math.sin(t * 13 + k) * 0.11 + (sheet ? Math.sin(t * 11.3 + phase * 4) * r * 0.12 + (rnd() - 0.5) * r * 0.09 : 0);
      const d = d0 - 0.45 - 0.95 * Math.sqrt(t) + Math.sin(t * 4.1 + k) * 0.17;
      // a stream necks to a thread and beads; a sheet stays broad, drawing in a little and tearing at its edges; both splay
      // where they strike
      const neck = sheet ? 1.12 - 0.26 * Math.min(1, t / 0.45) + t * 0.05 : 1.14 - 0.52 * Math.min(1, t / 0.4) + t * 0.16;
      const tear = sheet ? Math.sin(t * 8.1 + phase * 2) * 0.13 + (rnd() - 0.5) * 0.11 : Math.pow(Math.max(0, Math.sin(t * 17 + k * 2.1)), 3) * 0.5;
      const strike = drop >= 1 ? Math.max(0, t - 0.86) * (sheet ? 1.2 : 2.4) : 0;
      // (a run that breaks off ends in a heavy drop)
      const tail = drop < 1 ? (i === steps ? 0.08 : i === steps - 1 ? 1.55 : 1 - 0.35 * (t / drop)) : 1;
      const m = Math.max(0.26, neck + tear * Math.min(1, t * 3.5) + strike) * tail;
      const y = top - 0.25 - (top + 0.75) * t;
      push(u, y, d, r * m, deep * (1 - 0.34 * Math.min(1, t * 2.4) + strike * 2) * Math.max(0.4, tail), heat + Math.max(0, t - 0.8) * 0.9);
      end = { u, y, d };
    }
    pours.strand(rows, seg, [rx, 0, rz], k * 2.7);
    return end;
  };
  TUBE_POURS.forEach(([off, base, thin], k) => {
    if (ctx.quality === 'low' && base < 0.2) return;
    const scale = (width / 22) * (0.9 + rnd() * 0.2);
    const r = base * scale;
    const u0 = off * (width / 2 + 0.2);
    const top = lip(off);
    const broad = base > 0.8;
    const foot = run(u0, top, 0, r, thin * scale, 1, broad ? 0.52 : 0.66, broad ? fall : fall - 3, base > 0.35 ? sides : 4, k);
    feet.push({ u: foot.u, d: foot.d, r });
    if (broad) {
      // thinner runs part from both edges of a sheet, neck, and break off into drops at unlike heights
      for (const side of hi ? [-1, 1] : [off < 0 ? 1 : -1]) {
        const broke = run(u0 + side * r * (1.3 + rnd() * 0.4), top - 0.1, -0.15 - rnd() * 0.3, 0.2 + rnd() * 0.12, 0.16, 0.24 + rnd() * 0.5, 0.66, 9, 4, k + 13 + side * 3);
        dripFrom.push(point(broke.u, broke.y - 0.2, broke.d));
      }
    }
    // where it strikes: no foot of its own, only a churn of glowing froth, spatter and steam on the sea
    if (base > 0.2) froth.push(...pourFroth(ctx, site.branch, g.mouthS + 5 + foot.d, foot.u, r));
    // the notch: a tooth of black rock hanging either side of the pour
    for (const side of [-1, 1]) {
      const a = point(u0 + side * (r * 1.25 + 0.42), top + 2.1, 0.75);
      const b = point(u0 + side * (r * 1.1 + 0.3), top - 0.45 - rnd() * 1.15, -0.2 - rnd() * 0.25);
      columnBetween(rock(ctx, 'obsidian', a[0], a[2], at.y), a[0], a[1], a[2], b[0], b[1], b[2], 0.36 + rnd() * 0.14, k + side, rnd() * 2);
    }
  });
  const pourMesh = pours.mesh(ctx, `${TUBE_CLUE}:sheet`, 'strand')!;
  group.add(pourMesh);
  if (froth.length > 0) boilFoam(ctx, `${TUBE_CLUE}:froth`, joinFoam(froth));
  // drips thrown off the feet, and the steam where the rock-hot pours meet the sea
  const drips: SpriteSeed[] = [];
  const steam: SpriteSeed[] = [];
  // (the drops falling from where the broken runs end)
  dripFrom.forEach((p) => {
    for (let i = 0; i < scaled(6, ctx.q.density, 3); i++) drips.push({ x: p[0], y: p[1], z: p[2], vx: (rnd() - 0.5) * 0.9, vy: -4 - rnd() * 5, vz: (rnd() - 0.5) * 0.9, size: 0.16 + rnd() * 0.3, life: Math.max(0.35, (p[1] - at.y) / 6.5), phase: rnd(), seed: rnd() });
  });
  for (let i = 0; i < 70; i++) {
    const f = feet[i % feet.length]!;
    const p = point(f.u + (rnd() - 0.5) * f.r * 2.4, 0.35, f.d - rnd() * 0.8);
    drips.push({ x: p[0], y: p[1], z: p[2], vx: -fwdX * (0.6 + rnd() * 2.2) + (rnd() - 0.5) * 3.4, vy: 2 + rnd() * 4, vz: -fwdZ * (0.6 + rnd() * 2.2) + (rnd() - 0.5) * 3.4, size: 0.16 + rnd() * 0.32, life: 0.7 + rnd() * 0.9, phase: rnd(), seed: rnd() });
  }
  for (const f of feet) {
    if (f.r <= 0.4) continue;
    for (let i = 0; i < scaled(Math.round(5 + f.r * 4), ctx.q.density, 3); i++) {
      const p = point(f.u + (rnd() - 0.5) * (f.r * 2.6 + 0.8), 0.3 + rnd() * 0.5, f.d + (rnd() - 0.5) * 1.8);
      steam.push({ x: p[0], y: p[1], z: p[2], vx: 0.4 + rnd() * 0.5, vy: 0.9 + rnd() * 1.4, vz: 0.2, size: 1.8 + rnd() * 2.1, life: 1.5 + rnd() * 1.4, phase: rnd(), seed: rnd() });
    }
  }
  const dripGeo = buildSprites(drips, 5);
  const dripMesh = spriteMesh(ctx, `${TUBE_CLUE}:drips`, dripGeo, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9 });
  group.add(dripMesh);
  const steamGeo = buildSprites(steam, 6);
  const steamMesh = spriteMesh(ctx, `${TUBE_CLUE}:steam`, steamGeo, splashSteam(fx), { renderOrder: 8 });
  group.add(steamMesh);
  // fire baskets on the jambs
  const flames: SpriteSeed[] = [];
  for (const side of [-1, 1]) {
    const p = point(side * (width / 2 + 2.6), CURTAIN_H - 1.4, -2.2);
    for (let i = 0; i < 9; i++) flames.push({ x: p[0] + (rnd() - 0.5), y: p[1], z: p[2] + (rnd() - 0.5), vx: 0.3, vy: 2.2 + rnd() * 1.6, vz: 0.15, size: 1.2 + rnd() * 1.4, life: 0.9 + rnd() * 0.6, phase: rnd(), seed: rnd() });
    ctx.kit.surface('rustSteel', p[0], p[2], false).cylAt(p[0], p[1] - 0.9, p[2], 0.45, 1.15, 0.9, 8, 'bottom');
    ctx.kit.emissive(PAL.magmaHot, 3.2, p[0], p[2]).cylAt(p[0], p[1] - 0.1, p[2], 0.9, 0.9, 0.14, 8, 'top');
  }
  const flameGeo = buildSprites(flames, 6);
  const flameMesh = spriteMesh(ctx, `${TUBE_CLUE}:torches`, flameGeo, shared(fx, 'flame:torch', () => createFlameMaterial(fx, { base: [4.2, 1.6, 0.25], top: [1.0, 0.2, 0.04], alpha: 0.88 }, 'caldera:torch')), { renderOrder: 8 });
  group.add(flameMesh);
  addPart(ctx, group, 520);

  // ───── the broken arch round it: columns fanned over the lip and bundles for jambs ─────
  // the lintel the pours spill over: blocks of column laid along the lip, two deep
  const segs = hi ? 16 : 11;
  for (let k = 0; k < segs; k++) {
    const c0 = -1.14 + (2.28 * k) / segs;
    const c1 = -1.14 + (2.28 * (k + 1.22)) / segs;
    for (const d of [0.25, 1.9]) {
      // (a stepped, broken front edge; the pours well out from under it)
      const a = point(c0 * (width / 2 + 0.2), lip(c0) + 1.75 + rnd() * 0.9, d + rnd() * 0.45);
      const b = point(c1 * (width / 2 + 0.2), lip(c1) + 1.75 + rnd() * 0.9, d + rnd() * 0.45);
      columnBetween(rock(ctx, 'basalt', a[0], a[2], at.y), a[0], a[1], a[2], b[0], b[1], b[2], 0.78 + rnd() * 0.42, k, rnd() * 2);
    }
  }
  const n = 24;
  for (let k = 0; k <= n; k++) {
    const th = (Math.PI * k) / n;
    const c = Math.cos(th);
    const inner = point(c * (width / 2 + 1.1), CURTAIN_H * Math.min(1, 0.62 + Math.sin(th) * 0.4) + (Math.sin(th) < 0.1 ? -4 : 0), 0.4);
    const outer = point(c * (width / 2 + 5 + rnd() * 3.5), CURTAIN_H + 2 + Math.sin(th) * (4 + rnd() * 6), 0.6 + rnd() * 1.2);
    columnBetween(rock(ctx, 'basalt', inner[0], inner[2], at.y), inner[0], inner[1], inner[2], outer[0], outer[1], outer[2], 1.05 + rnd() * 0.55, k, rnd() * 2);
  }
  for (const side of [-1, 1]) {
    const p = point(side * (width / 2 + 4.1), 0, 0.2);
    const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, at.y + 1, z, 0.3);
    cluster(rock(ctx, 'basalt', p[0], p[2], at.y), p[0], at.y - 6, p[2], 3.3, CURTAIN_H + 5, rnd, { col: 1.05, taper: 0.6, skip: keep });
    talus(rock(ctx, 'basalt', p[0], p[2], at.y), p[0] - fwdX * 3, at.y - 0.3, p[2] - fwdZ * 3, 2, 5, 0.9, rnd);
  }

  // ───── the tube inside: ribs, seams and drip falls ─────
  const tun = ctx.terrain.tunnels.find((t) => t.def.branch === site.branch);
  if (tun) {
    const seams = new LavaBatch();
    const falls = new LavaBatch();
    for (let s = tun.def.s0 + 10; s < tun.def.s1 - 8; s += ctx.quality === 'ultra' || ctx.quality === 'high' ? 23 : 38) rib(ctx, tun, s, rnd, 0.62);
    // forked fissures climbing the walls from the water, each its own shape (four level wandering lines drew the same zigzag
    // again and again, like paint)
    for (const side of [0, 1] as const) {
      for (let s = tun.def.s0 + 8 + rnd() * 18 + side * 13; s < tun.def.s1 - 18; s += 24 + rnd() * 22) {
        shellFissure(ctx, tun, seams, s, side, 0.012, 0.15 + rnd() * 0.15, 0.3 + rnd() * 0.24, rnd);
      }
    }
    // the walls' own relief, bundle after bundle: a tall shaft leaning into the vault, a shorter one standing proud of it, one or
    // two stubs at the water with their jointed crowns showing (the giant's-causeway step), and a rough shelf higher up
    const gap = ctx.quality === 'ultra' || ctx.quality === 'high' ? 12.5 : 23;
    for (const side of [0, 1] as const) {
      for (let s = tun.def.s0 + 7 + side * 4; ctx.quality !== 'low' && s < tun.def.s1 - 9; s += gap * (0.72 + rnd() * 0.56)) {
        const up = (t: number): number => (side === 0 ? t : 1 - t);
        /** A shaft from under the water to `t` round the shell, standing `proud` radii off it at the foot. */
        const shaft = (so: number, t: number, r: number, proud: number, look: 'basalt' | 'ash'): void => {
          const a = shellPoint(ctx, tun, so, up(0.004), r * proud);
          const b = shellPoint(ctx, tun, so + (rnd() - 0.5) * 1.2, up(t), r * proud * 0.7);
          // (the shell stands at the water's own edge: a shaft may stand about a metre into it, where no hull comes)
          if (blocksRoute(ctx, a[0], at.y + 1, a[2], -0.9)) return;
          columnBetween(rock(ctx, look, a[0], a[2], at.y, false), a[0], a[1] - 2.5, a[2], b[0], b[1], b[2], r, Math.floor(rnd() * 4), rnd() * 2);
        };
        // (shaft against shaft, no two of a height: a lone one read as a scaffold pole)
        const r = 0.86 + rnd() * 0.38;
        shaft(s, 0.1 + rnd() * 0.14, r, 0.72, 'basalt');
        shaft(s - r * 1.35, 0.052 + rnd() * 0.04, r * 0.9, 0.82, 'basalt');
        shaft(s + r * 1.3, 0.032 + rnd() * 0.024, r * 0.82, 1.1, rnd() < 0.5 ? 'ash' : 'basalt');
        shaft(s - r * 0.55, 0.01 + rnd() * 0.012, r * 0.68, 1.5, 'ash');
        if (rnd() < 0.6) shaft(s + r * 2.4, 0.006 + rnd() * 0.01, r * 0.6, 1.15, 'basalt');
        // (a swelling of rock higher up, sunk most of its own depth: a flat shelf seen from below read as a red awning)
        const c = shellPoint(ctx, tun, s + 5 + rnd() * 2, up(0.05 + rnd() * 0.1), 0.15);
        const q = ctx.frame(site.branch, s + 6, 0, 0);
        if (rnd() < 0.55 && !blocksRoute(ctx, c[0], c[1], c[2], -1)) boulder(rock(ctx, 'basalt', c[0], c[2], at.y, false), c[0], c[1], c[2], 1.1 + rnd() * 0.8, 0.9 + rnd() * 0.7, 0.7 + rnd() * 0.4, Math.floor(rnd() * 4), Math.atan2(-q.tz, q.tx) + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.7);
      }
    }
    // drips of melt from the vault: round, necking and beading on the way down, splayed where they strike
    const drops = new LavaBatch();
    for (let s = tun.def.s0 + 24, k = 0; s < tun.def.s1 - 20; s += 38 + rnd() * 18, k++) {
      const t = k % 2 ? 0.2 : 0.8;
      const top = shellPoint(ctx, tun, s, t, 0.4);
      const f = ctx.frame(site.branch, s, 0, 0);
      const l = Math.hypot(f.tx, f.tz) || 1;
      const rows: StrandRow[] = [];
      const girth = 0.24 + rnd() * 0.14;
      for (let i = 0; i <= 14; i++) {
        const d = i / 14;
        const bead = Math.pow(Math.max(0, Math.sin(d * 19 + k * 2.3)), 3) * 0.55;
        const w = girth * (1.55 - 0.85 * Math.min(1, d / 0.45) + d * 0.2 + bead + (d > 0.86 ? (d - 0.86) * 11 : 0));
        const sway = Math.sin(d * 7 + k) * 0.4 * d + Math.sin(d * 17 + k) * 0.13;
        rows.push({ x: top[0] + sway * (f.tx / l), y: top[1] + (f.y - 0.2 - top[1]) * d, z: top[2] + sway * (f.tz / l), r: w, rd: w * 0.72, along: d * (top[1] - f.y) + k * 9.3, heat: 0.64 + Math.max(0, d - 0.8) * 0.9 });
      }
      drops.strand(rows, hi ? 6 : 4, [f.tx / l, 0, f.tz / l], k * 2.7);
      falls.pool(top[0], f.y + 0.14, top[2], 1.5, 0.75, k * 4.1, 1, 0, 10, 2);
    }
    addLava(ctx, new Map<LavaKind, LavaBatch>([['crack', seams], ['strand', drops], ['fall', falls]]), 'caldera:tube');
  }

  // the interior: lanterns on both edges for the whole route, lamps along it, one more at the curtain
  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: at.x, y: at.y + 9, z: at.z, color: '#ff7a2e', intensity: 900, distance: 110 });
  addLamps(ctx, site, [0.3, 0.5, 0.7]);
  ctx.addDynamic({ update() {}, dispose() { dripGeo.dispose(); steamGeo.dispose(); flameGeo.dispose(); pourMesh.geometry.dispose(); }, bounds: boundsOf([], 520) });
}
