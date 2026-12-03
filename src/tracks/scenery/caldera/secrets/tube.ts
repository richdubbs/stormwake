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
import { cluster, columnBetween, talus } from '../art/geo';
import { boilFoam, joinFoam } from '../art/laneFoam';
import { LavaBatch, type LavaKind, type LavaRow, type StrandRow } from '../art/lava';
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
    for (const t0 of [0.1, 0.16, 0.84, 0.9]) {
      for (let s = tun.def.s0 + 6 + rnd() * 20; s < tun.def.s1 - 30; s += 44 + rnd() * 26) {
        // a thin crack that wanders up and down the wall (a broad level ribbon read as a stripe of fire hung in the air)
        const len = 9 + rnd() * 13;
        const rows: LavaRow[] = [];
        let t = t0;
        for (let i = 0; i <= 10; i++) {
          t += (rnd() - 0.5) * 0.075;
          const so = s + (len * i) / 10;
          const p = shellPoint(ctx, tun, so, t, 0.28);
          const q = shellPoint(ctx, tun, so, t + 0.022, 0.28);
          const k = (0.14 + rnd() * 0.2) * (1 - Math.abs(i - 5) / 7);
          rows.push({ x: p[0], y: p[1], z: p[2], sx: (q[0] - p[0]) * k, sy: (q[1] - p[1]) * k, sz: (q[2] - p[2]) * k, along: so, heat: 0.74 });
        }
        seams.ribbon(rows, 3, 3);
      }
    }
    for (let s = tun.def.s0 + 24, k = 0; s < tun.def.s1 - 20; s += 38 + rnd() * 18, k++) {
      const t = k % 2 ? 0.2 : 0.8;
      const top = shellPoint(ctx, tun, s, t, 0.4);
      const f = ctx.frame(site.branch, s, 0, 0);
      const l = Math.hypot(f.tx, f.tz) || 1;
      const rows: LavaRow[] = [];
      for (let i = 0; i <= 12; i++) {
        const d = i / 12;
        // it swells, necks and sways on the way down, and splashes wide at the foot
        const w = 0.42 + Math.sin(d * 13 + k) * 0.2 + Math.sin(d * 29 + k * 3) * 0.1 + (d > 0.85 ? (d - 0.85) * 4 : 0);
        const sway = Math.sin(d * 7 + k) * 0.45 + Math.sin(d * 17 + k) * 0.16;
        rows.push({ x: top[0] + sway * (f.tx / l), y: top[1] + (f.y - top[1]) * d, z: top[2] + sway * (f.tz / l), sx: (f.tx / l) * w, sy: 0, sz: (f.tz / l) * w, along: d * (top[1] - f.y), heat: 0.66 });
      }
      falls.ribbon(rows, 3, 1);
      falls.pool(top[0], f.y + 0.14, top[2], 1.5, 0.75, k * 4.1, 1, 0, 10, 2);
    }
    addLava(ctx, new Map<LavaKind, LavaBatch>([['crack', seams], ['fall', falls]]), 'caldera:tube');
  }

  // the interior: lanterns on both edges for the whole route, lamps along it, one more at the curtain
  addEdgePosts(ctx, site, 8, g.length - 8);
  ctx.lights.add({ x: at.x, y: at.y + 9, z: at.z, color: '#ff7a2e', intensity: 900, distance: 110 });
  addLamps(ctx, site, [0.3, 0.5, 0.7]);
  ctx.addDynamic({ update() {}, dispose() { dripGeo.dispose(); steamGeo.dispose(); flameGeo.dispose(); pourMesh.geometry.dispose(); }, bounds: boundsOf([], 520) });
}
