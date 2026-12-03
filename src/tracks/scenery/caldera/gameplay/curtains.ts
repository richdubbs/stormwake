/**
 * CALDERA ABYSS curtains (the course's own look for layout.curtains; the same position, width and height, passed through exactly
 * like the shared water curtains): MAGMA, not water. Ragged streams of lava spill from notches in a thick lintel of rock: broad at
 * the lip, necking and swelling as they fall, braided with thinner runs that break off into spatter part way down, drips hanging
 * from the rock between them, and wide dark gaps (the middle of the line most open of all, so the route reads straight through).
 * Where they strike the sea there are heaped mounds of crusting lava, spatter and glowing steam, with a thread of dark smoke and a
 * lamp. The pours draw in to nothing within a few metres of the camera, nothing is drawn on the lens, and the app gives no lens
 * drench for them (App.lensEffects skips this course's curtains).
 */
import * as THREE from 'three/webgpu';
import type { CurtainDef } from '../../../../core/types';
import type { TunnelShellInfo } from '../../terrain/api';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { cluster, columnBetween, talus } from '../art/geo';
import { LavaSet, type StrandRow } from '../art/lava';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { shellPoint } from '../cavern';
import { PAL, scaled } from '../common';
import { SWELLS, swellPulse } from '../flash';
import { buildSprites, calderaFx, createEmberMaterial, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from '../fxKit';

/** [offset from the middle as a share of the half width, half width of the thread (m)]: sparse and thin in the middle. */
export const THREADS: ReadonlyArray<readonly [number, number]> = [
  [-0.93, 1.25], [-0.72, 0.62], [-0.47, 0.9], [-0.2, 0.3], [0.06, 0.2], [0.33, 0.34], [0.55, 0.95], [0.76, 0.55], [0.94, 1.15],
];

/** Share of a curtain's width the threads cover (before their ragged edges and windows take more). */
export const threadCover = (width: number): number => THREADS.reduce((a, [, h]) => a + h * 2, 0) / width;

function curtain(ctx: BuildContext, def: CurtainDef, i: number, set: LavaSet, embers: SpriteSeed[], smoke: SpriteSeed[], steam: SpriteSeed[]): void {
  const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
  const rnd = ctx.rng(`caldera:curtain:${i}`);
  const W = def.width;
  const H = def.height;
  const tl = Math.hypot(f.tx, f.tz) || 1;
  const tx = f.tx / tl;
  const tz = f.tz / tl;
  const at = (u: number, y: number, d = 0): [number, number, number] => [f.x + f.rx * u + tx * d, f.y + y, f.z + f.rz * u + tz * d];
  const channel = ctx.frame(def.branch, def.s, 0, 0);
  const hw = channel.halfWidth;
  const tun: TunnelShellInfo | undefined = ctx.terrain.tunnels.find((t) => t.def.branch === def.branch && def.s >= t.def.s0 && def.s <= t.def.s1);

  // ── the lintel the lava spills from: columns laid wall to wall above it ──
  const left = -(hw + 2.2) - def.u;
  const right = hw + 2.2 - def.u;
  const segs = ctx.quality === 'ultra' || ctx.quality === 'high' ? 22 : 15;
  for (let k = 0; k < segs; k++) {
    const u0 = left + ((right - left) * k) / segs;
    const u1 = left + ((right - left) * (k + 1.2)) / segs;
    const y = (u: number): number => H + 1.5 + Math.pow(Math.abs((2 * (u - left)) / (right - left) - 1), 3) * 2.4;
    for (const [d, lift, thick] of [[0.55, 0, 1], [2.0, 0.2, 1.08], [1.3, 1.25, 0.92]] as const) {
      // (the lean presets lay two courses of rock, the rich ones a third on top: the lintel is a mass, not a rail)
      if (lift > 1 && !(ctx.quality === 'ultra' || ctx.quality === 'high')) continue;
      if (lift > 1 && k % 2 === 1) continue;
      const a = at(u0, y(u0) + lift + rnd() * 0.9, d + rnd() * 0.5);
      const b = at(lift > 1 ? u1 + (right - left) / segs : u1, y(u1) + lift + rnd() * 0.9, d + rnd() * 0.5);
      columnBetween(rock(ctx, 'basalt', a[0], a[2], f.y), a[0], a[1], a[2], b[0], b[1], b[2], thick * (1.0 + rnd() * 0.55), k, rnd() * 2);
    }
  }
  // hanging it: from the vault in the cave, on legs at the walls in the open
  if (tun) {
    for (let k = 1; k < 8; k++) {
      const u = left + ((right - left) * k) / 8;
      const a = at(u, H + 2.4, 1.6);
      // the roof above this point of the span
      let best: [number, number, number] | null = null;
      let near = Infinity;
      for (let t = 0.2; t <= 0.8; t += 0.04) {
        const p = shellPoint(ctx, tun, def.s + 1.6, t, 0);
        const d = Math.hypot(p[0] - a[0], p[2] - a[2]);
        if (d < near) { near = d; best = p; }
      }
      if (best && best[1] > a[1] + 0.5) columnBetween(rock(ctx, 'basalt', a[0], a[2], f.y), a[0], a[1], a[2], best[0], best[1] + 0.8, best[2], 1.1 + rnd() * 0.7, k, rnd() * 2);
    }
  }
  for (const u of [left - 0.6, right + 0.6]) {
    const p = at(u, 0, 1.2);
    const keep = (x: number, z: number): boolean => blocksRoute(ctx, x, f.y + 1, z, 0.5);
    cluster(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 6, p[2], 2.4, H + 9, rnd, { col: 0.95, taper: 0.7, skip: keep });
    talus(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 0.4, p[2], 2.4, 4, 1, rnd);
  }

  // ── the pours ──
  const falls = set.of('strand');
  const hi = ctx.quality === 'ultra' || ctx.quality === 'high';
  const sides = ctx.quality === 'ultra' ? 5 : ctx.quality === 'low' ? 3 : 4;
  const n = ctx.quality === 'ultra' ? 15 : ctx.quality === 'high' ? 12 : ctx.quality === 'medium' ? 9 : 8;
  /** Spatter thrown from a point: embers that fall (or leap) from it. */
  const spatter = (p: readonly [number, number, number], count: number, up: number, spread: number): void => {
    for (let e = 0; e < count; e++) {
      const vy = up + rnd() * Math.abs(up) * 0.8;
      embers.push({ x: p[0], y: p[1], z: p[2], vx: (rnd() - 0.5) * spread, vy, vz: (rnd() - 0.5) * spread, size: 0.14 + rnd() * 0.3, life: vy < 0 ? Math.max(0.35, (p[1] - f.y) / -vy) : 0.8 + rnd(), phase: rnd(), seed: rnd() });
    }
  };
  /**
   * One run of lava from the lintel at offset u: `radius` at its middle, reaching `drop` of the way down (1 = into the sea), broad
   * at the lip, necking and swelling unevenly as it falls. Returns where it ends.
   */
  const run = (u: number, d0: number, radius: number, drop: number, heat: number, rows_: number, seg: number, k: number): { u: number; y: number; d: number } => {
    const rows: StrandRow[] = [];
    const phase = rnd() * 7;
    const drift = (rnd() - 0.5) * 0.9;
    // out of the throat in the lintel, over the edge
    for (const [y, d, m, hot] of [[H + 3.1, 2.0, 0.55, 0.2], [H + 2.6, 0.9, 1.15, 0.22], [H + 1.9, 0.25, 1.55, 0.2]] as const) {
      const p = at(u, y, d + d0);
      rows.push({ x: p[0], y: p[1], z: p[2], r: radius * m, along: k * 11 - (H + 3.1 - y), heat: heat + hot });
    }
    let end = { u, y: H, d: d0 };
    for (let r = 1; r <= rows_; r++) {
      const t = (r / rows_) * drop;
      const sway = Math.sin(t * 7 + phase) * 0.3 * t + Math.sin(t * 17 + phase * 2) * 0.13 + drift * t * t;
      const y = H + 1.15 - (H + 2.05) * t;
      const d = d0 + Math.sin(t * 3 + phase) * 0.28 - t * 0.45;
      // the lip's broad tongue draws down to a neck, then swells and pinches as it breaks into gobs
      const lip = 1.4 - 0.75 * Math.min(1, t / 0.2);
      const gobs = Math.pow(Math.max(0, Math.sin(t * 23 + phase * 3)), 2) * 0.62 + Math.sin(t * 9.3 + phase) * 0.2;
      const strike = drop >= 1 ? Math.max(0, t - 0.88) * 4.2 : 0;
      // (a run that breaks off ends in a heavy drop)
      const tail = drop < 1 ? (r === rows_ ? 0.06 : r === rows_ - 1 ? 1.5 : 1 - 0.35 * (t / drop)) : 1;
      const m = Math.max(0.24, lip + gobs * Math.min(1, t * 4) + strike) * tail;
      const p = at(u + sway, y, d);
      rows.push({ x: p[0], y: p[1], z: p[2], r: radius * m, along: k * 11 + t * (H + 2.05), heat: heat + Math.max(0, t - 0.8) * 0.9 + (lip - 0.65) * 0.12 });
      end = { u: u + sway, y, d };
    }
    falls.strand(rows, seg, [f.rx, 0, f.rz], k * 2.7 + i);
    return end;
  };
  THREADS.forEach(([off, half], k) => {
    const u = off * (W / 2) + (rnd() - 0.5) * 0.7;
    const radius = half * (0.62 + rnd() * 0.22);
    const hot = half > 0.8 ? 0.44 : 0.64;
    // (the thread-thin middle pours need fewer sides to read round)
    const foot = run(u, 0, radius, 1, hot, half > 0.5 ? n : n - 2, half > 0.5 ? sides : 3, k);
    // the broad pours are braided: a thinner run beside each that parts from it and breaks off into spatter part way down
    if (half > 0.8) {
      const side = off < 0 ? 1 : -1;
      const broke = run(u + side * radius * (1.25 + rnd() * 0.5), -0.25 - rnd() * 0.3, radius * (0.34 + rnd() * 0.12), 0.34 + rnd() * 0.36, hot + 0.1, Math.max(5, Math.round(n * 0.55)), 3, k + 13);
      spatter(at(broke.u, broke.y - 0.2, broke.d), scaled(9, ctx.q.density, 4), -5.5, 1.2);
    }
    // the notch: a tooth of black rock hanging either side of the pour
    for (const side of [-1, 1]) {
      const a = at(u + side * (radius * 1.5 + 0.5), H + 2.6, 0.55);
      const b = at(u + side * (radius * 1.3 + 0.35), H + 0.25 - rnd() * 1.6, -0.15 - rnd() * 0.25);
      columnBetween(rock(ctx, 'obsidian', a[0], a[2], f.y), a[0], a[1], a[2], b[0], b[1], b[2], 0.34 + rnd() * 0.2, k + side, rnd() * 2);
    }
    // a drip hanging from the rock between this pour and the next
    const next = THREADS[k + 1];
    if (next && (hi || k % 2 === 0)) {
      const du = ((off + next[0]) / 2) * (W / 2) + (rnd() - 0.5) * 0.8;
      const len = 0.7 + rnd() * rnd() * 2.6;
      const drip: StrandRow[] = [];
      for (const [t, rr, d] of [[0, 0.3, 0.7], [0.18, 0.2, 0.0], [0.55, 0.08, -0.12], [0.86, 0.17, -0.16], [1, 0.02, -0.16]] as const) {
        const p = at(du, H + 1.9 - t * len, d);
        drip.push({ x: p[0], y: p[1], z: p[2], r: rr, along: k * 7 + t * len, heat: 0.72 - t * 0.2 });
      }
      falls.strand(drip, 3, [f.rx, 0, f.rz], k * 1.9);
    }
    if (half > 0.5) {
      // where it strikes: two or three unlike heaps of crusting lava run together, never one round foot
      const heaps = hi ? 3 : 2;
      for (let h = 0; h < heaps; h++) {
        const a = k * 2.1 + h * 2.6;
        const off_ = h === 0 ? 0 : radius * (0.9 + rnd() * 0.7);
        const p = at(foot.u + Math.cos(a) * off_, 0.02, foot.d - 0.1 + Math.sin(a) * off_ * 0.7);
        const size = h === 0 ? 1 : 0.42 + rnd() * 0.28;
        falls.boil(p[0], p[1], p[2], radius * 1.12 * size, (0.75 + radius * 1.25) * size * (0.75 + rnd() * 0.6), 0.72 - h * 0.1, k * 3.7 + i + h * 1.3, h === 0 ? (hi ? 8 : 6) : 5, 2);
      }
      const at0 = at(foot.u, 0.02, foot.d - 0.1);
      spatter([at0[0], at0[1] + 0.5, at0[2]], scaled(11, ctx.q.density, 4), 2.4, 6);
      for (let e = 0; e < scaled(3, ctx.q.density, 1); e++) {
        smoke.push({ x: at0[0], y: at0[1] + 1.5 + rnd() * 3, z: at0[2], vx: 0.5, vy: 2.2 + rnd() * 1.5, vz: 0.3, size: 1.6 + rnd() * 2, life: 3.4 + rnd() * 2, phase: rnd(), seed: rnd() });
      }
      for (let e = 0; e < scaled(6, ctx.q.density, 3); e++) {
        steam.push({ x: at0[0] + (rnd() - 0.5) * radius * 3, y: at0[1] + 0.7, z: at0[2] + (rnd() - 0.5) * radius * 3, vx: (rnd() - 0.5) * 1.2, vy: 0.9 + rnd() * 1.3, vz: (rnd() - 0.5) * 1.2, size: 1.7 + rnd() * 1.7, life: 1.4 + rnd() * 1.2, phase: rnd(), seed: rnd() });
      }
    }
  });
  const lamp = at(0, H * 0.62, -3.5);
  ctx.lights.add({ x: lamp[0], y: lamp[1], z: lamp[2], color: PAL.magmaHot, intensity: 900, distance: 56, volumetric: 0.4, pulse: swellPulse(SWELLS.lavaFall, i * 1.7) });
  ctx.waterfalls.push({ x: f.x, y: f.y + H / 2, z: f.z, radius: Math.min(80, 2.2 * H), kind: 'waterfall' });
}

export const buildCalderaCurtains: SceneryModule = (ctx) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const fx = calderaFx(ctx);
  const embers: SpriteSeed[] = [];
  const smoke: SpriteSeed[] = [];
  const steam: SpriteSeed[] = [];
  const meshes: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  defs.forEach((def, i) => {
    // one set per curtain, so each culls on its own and is one sheet of the layout's
    const set = new LavaSet(ctx, `curtain:${i}`);
    curtain(ctx, def, i, set, embers, smoke, steam);
    for (const m of set.flush()) m.name = `curtain:${i}:${m.name.slice(m.name.lastIndexOf(':') + 1)}`;
  });
  if (embers.length > 0) {
    const g = buildSprites(embers, 6);
    geos.push(g);
    meshes.push(spriteMesh(ctx, 'curtain:drops', g, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9 }));
  }
  if (smoke.length > 0) {
    const g = buildSprites(smoke, 8);
    geos.push(g);
    meshes.push(spriteMesh(ctx, 'curtain:smoke', g, shared(fx, 'steam:curtain', () => createSteamMaterial(fx, { base: [0.6, 0.22, 0.08], top: [0.09, 0.07, 0.075], alpha: 0.3 }, 'caldera:curtainSmoke')), { renderOrder: 7 }));
  }
  if (steam.length > 0) {
    const g = buildSprites(steam, 6);
    geos.push(g);
    meshes.push(spriteMesh(ctx, 'curtain:splash', g, shared(fx, 'steam:curtainFoot', () => createSteamMaterial(fx, { base: [3.0, 1.02, 0.2], top: [0.55, 0.27, 0.19], alpha: 0.52 }, 'caldera:curtainSplash')), { renderOrder: 8 }));
  }
  ownedPart(ctx, meshes, geos);
};
