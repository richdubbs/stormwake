/**
 * ROUTE 3, THE MARKET-STALL ALLEY (secret id 'market-alley', hiding 'panel', entry 'level'): the night market's main alley (main
 * s 2542-3266, 36 m wide, heading west) has one stall front on its left bank that is not a stall front: a boarded panel (the
 * barricade item at main s 2676, u -12.5; its boards, cracks, counter and awning are ../looks/destructibles) that a boat smashes
 * through to reach the narrow back lane behind the stalls, which runs 268 m south of the alley and comes back out 534 m on.
 *
 * THE CLUE (named `kowloon-clue-stallseam:*`, readable from the alley 100 m before the panel): the upper storey of the stall,
 * propped out from the bank over the boarded front, with the amber crack of the boards running on up its wall, and five paper
 * lanterns in GREEN under its eave (every other lantern in the market is orange, pink or violet). It is paint-and-lamp language
 * only: no text, no arrow.
 *
 * THE BACK LANE: a tight crooked alley: shop shells under striped awnings on struts, doors and windows over them, crates and
 * hanging goods, pipes and cables overhead, upright signs, strings of round capped lanterns wall to wall every 14 m (the
 * registered `lanterns` pattern), and the route's rails and lamp standards (rails.ts).
 */
import * as THREE from 'three/webgpu';
import type { SceneryModule } from '../../kit/types';
import { ALLEY_PANEL } from '../../../layouts/kowloon/routes';
import { leanAt, L, staticDraw, type PaintName } from '../city/draw';
import { lanternString, lantern, type Glow } from '../city/models';
import { FLOOR, PAL } from './patterns';
import { PropBuilder, bar, edgeFrame, findRoute, frameAt, mainIndexOf, wallAt, wallNormal } from './kit';
import { routeFaces } from './walls';

export const LANTERN_SPACING_M = 14;
export const SEAM_HEIGHT_M = 8.6;
/** The upper storey over the boarded front is in the water this long after the boards give, s. */
export const STOREY_FALL_S = 0.5;

/**
 * The fall of the stall house: while the boards under it are smashed it pitches outward from the bank about `hinge` and drops
 * into the water, then is gone (its wreckage floats with the boards' own, ../looks/destructibles). A new race stands it up again.
 */
function storeyCollapse(hinge: THREE.Vector3, axis: THREE.Vector3): (meshes: readonly THREE.Mesh[], dt: number, down: boolean) => void {
  const q = new THREE.Quaternion(); const p = new THREE.Vector3();
  let t = 0;
  return (meshes, dt, down) => {
    if (!down && t === 0) return;
    t = down ? Math.min(STOREY_FALL_S, t + Math.min(dt, 0.05)) : 0;
    const k = t / STOREY_FALL_S;
    q.setFromAxisAngle(axis, 0.5 * k * k);
    p.copy(hinge).applyQuaternion(q).multiplyScalar(-1).add(hinge);
    p.y -= 5.6 * k * k;
    for (const m of meshes) {
      m.position.copy(p); m.quaternion.copy(q); m.updateMatrix(); m.matrixWorldNeedsUpdate = true;
      m.visible = k < 1;
    }
  };
}

export const buildAlley: SceneryModule = (ctx) => {
  const { kit } = ctx;
  const r = findRoute(ctx, 'market-alley');
  if (!r) return;
  const main = mainIndexOf(ctx);
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, Math.max(intensity, FLOOR.railIntensity), x, z);
  const rich = ctx.q.quality === 'ultra' || ctx.q.quality === 'high';

  // ───────────── THE CLUE: the stall house over the boarded front, its cracked upper wall and green lanterns ─────────────
  {
    const clue = new PropBuilder(ctx, 'kowloon-clue-stallseam');
    const hw = frameAt(ctx, 0, ALLEY_PANEL.s).halfWidth;
    /** A point of the house: ds along the main from the panel, u across, h over the water. */
    const P = (ds: number, u: number, h: number): [number, number, number] => { const f = frameAt(ctx, 0, ALLEY_PANEL.s + ds, u, h); return [f.x, f.y, f.z]; };
    const mid = frameAt(ctx, 0, ALLEY_PANEL.s);
    const hl = Math.hypot(mid.tx, mid.tz) || 1;
    const tx = mid.tx / hl; const tz = mid.tz / hl;
    const inner = -(hw + 0.5); const outer = -8.2;
    const FLOOR_H = 4.55; const TOP_H = 7.5;
    const house = clue.textured('frame');
    // the upper storey of the stall, carried out from the bank over the boarded front below: all of it over head height
    for (const [ds, n] of [[-1.5, -1], [1.5, 1]] as const) {
      house.quad(L.shophouse, ds < 0 ? 'rose' : 'cream', P(ds, inner, FLOOR_H), P(ds, outer, FLOOR_H), P(ds, inner, TOP_H), P(ds, outer, TOP_H), [tx * n, 0, tz * n], [1.2, 0.5, 1.2 + (outer - inner), 0.5 + (TOP_H - FLOOR_H)]);
    }
    house.quad(L.planks, 'timber', P(-1.5, outer, FLOOR_H), P(1.5, outer, FLOOR_H), P(-1.5, outer, TOP_H), P(1.5, outer, TOP_H), [mid.rx, 0, mid.rz], [0, 0, 3, TOP_H - FLOOR_H]);
    house.quad(L.planks, 'brick', P(-1.5, inner, FLOOR_H), P(-1.5, outer, FLOOR_H), P(1.5, inner, FLOOR_H), P(1.5, outer, FLOOR_H), [0, -1, 0], [0, 0, outer - inner, 3]);
    house.quad(L.corrugated, 'green', P(-2.5, inner, TOP_H + 0.55), P(-2.5, outer + 0.5, TOP_H + 0.1), P(2.1, inner, TOP_H + 0.55), P(2.1, outer + 0.5, TOP_H + 0.1), [0, 1, 0], [0, 0, outer - inner, 4.6]);
    house.quad(L.corrugated, 'rust', P(-2.5, inner, TOP_H + 0.5), P(-2.5, outer + 0.5, TOP_H + 0.05), P(2.1, inner, TOP_H + 0.5), P(2.1, outer + 0.5, TOP_H + 0.05), [0, -1, 0], [0, 0, outer - inner, 4.6]);
    // floor beams, corner posts of the storey, rails round its front and the roof's framing: fascia boards on every edge and
    // rafters under the sheets, so the roof has a thickness and ribs when seen from the water
    for (const ds of [-1.55, 1.55]) {
      for (const [y, t] of [[FLOOR_H - 0.06, 0.34], [TOP_H - 0.05, 0.18]] as const) { const a = P(ds, inner, y); const c = P(ds, outer, y); house.beam(L.planks, 'timber', a[0], a[1], a[2], c[0], c[1], c[2], 0.24, t); }
      for (const u of [outer, inner + 2.6, inner + 5.2, inner + 7.8]) { const q = P(ds, u, (FLOOR_H + TOP_H) / 2); house.box(L.planks, 'timber', q[0], q[1], q[2], u === outer ? 0.3 : 0.14, TOP_H - FLOOR_H + 0.3, u === outer ? 0.3 : 0.14, mid.yaw); }
    }
    const eave = (u: number): number => TOP_H + 0.55 - (0.45 * (u - inner)) / (outer + 0.5 - inner);
    for (const ds of [-2.5, 2.1]) { const a = P(ds, inner, eave(inner) - 0.03); const c = P(ds, outer + 0.5, eave(outer + 0.5) - 0.03); house.beam(L.planks, 'brick', a[0], a[1], a[2], c[0], c[1], c[2], 0.12, 0.3); }
    { const a = P(-2.5, outer + 0.5, eave(outer + 0.5) - 0.03); const c = P(2.1, outer + 0.5, eave(outer + 0.5) - 0.03); house.beam(L.planks, 'brick', a[0], a[1], a[2], c[0], c[1], c[2], 0.12, 0.3); }
    for (let k = 0; k < 8; k++) {
      const u = inner + 0.6 + (k * (outer - inner - 0.3)) / 7;
      const a = P(-2.45, u, eave(u) - 0.2); const c = P(2.05, u, eave(u) - 0.2);
      house.beam(L.planks, 'timber', a[0], a[1], a[2], c[0], c[1], c[2], 0.16, 0.2);
    }
    for (let k = 0; k < 4; k++) { const u = inner + 1.4 + k * 2.5; const a = P(-1.5, u, FLOOR_H - 0.13); const c = P(1.5, u, FLOOR_H - 0.13); house.beam(L.planks, 'timber', a[0], a[1], a[2], c[0], c[1], c[2], 0.24, 0.22); }
    // WHAT HOLDS IT UP: a deep lintel lying on the posts of the stall front below, its ends on the bank, and two heavy knee braces
    // at the bank end (the whole storey is part of the smashable: it comes down with the boards)
    { const a = P(0, inner, FLOOR_H - 0.28); const c = P(0, outer - 0.1, FLOOR_H - 0.28); house.beam(L.planks, 'brick', a[0], a[1], a[2], c[0], c[1], c[2], 0.46, 0.54); }
    for (const ds of [-1.45, 1.45]) {
      const a = P(ds, inner + 0.15, 3.35); const c = P(ds, inner + 2.5, FLOOR_H - 0.12);
      house.beam(L.planks, 'timber', a[0], a[1], a[2], c[0], c[1], c[2], 0.34, 0.34);
      const q = P(ds, inner + 0.12, (3.25 + TOP_H) / 2); house.box(L.planks, 'brick', q[0], q[1], q[2], 0.4, TOP_H - 3.25, 0.4, mid.yaw);
    }
    // iron straps on the lintel and the tie rods back to the bank over the roof
    const iron = clue.solid('bracket', 'paintedSteel');
    for (const u of [-16.45, -12.5, -8.5]) { const q = P(-0.26, u, FLOOR_H - 0.28); iron.boxAt(q[0], q[1], q[2], 0.3, 0.62, 0.08, mid.yaw); }
    for (const ds of [-1.3, 1.3]) {
      const c0 = P(ds, inner + 0.1, TOP_H + 3.1); const c1 = P(ds, outer, TOP_H + 0.15);
      bar(iron, c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0.12, 0.12);
    }
    // a braced timber frame on both end walls of the storey: a mid rail and diagonals between the studs
    for (const ds of [-1.58, 1.58]) {
      for (const [u0, y0, u1, y1] of [[outer, 5.62, inner + 0.2, 5.62], [outer + 0.1, FLOOR_H + 0.1, inner + 7.8, TOP_H - 0.15], [inner + 2.6, FLOOR_H + 0.1, inner + 0.2, TOP_H - 0.15], [inner + 7.8, FLOOR_H + 0.1, inner + 6.4, 5.62]] as const) {
        const a = P(ds, u0, y0); const c = P(ds, u1, y1); house.beam(L.planks, 'brick', a[0], a[1], a[2], c[0], c[1], c[2], 0.07, 0.14);
      }
    }
    // the crack in the upper wall: a thin ragged seam that runs on from the one in the boards below, forking as it climbs
    const crack = clue.lit('crack', PAL.amber, FLOOR.railIntensity - 0.3);
    const glowing = clue.lit('glow', PAL.sodium, 1.0);
    const seams: ReadonlyArray<readonly [number, ReadonlyArray<readonly [number, number]>]> = [
      [0.075, [[-12.4, 4.42], [-12.3, 4.7], [-12.42, 4.86], [-12.2, 5.18], [-12.44, 5.46], [-12.4, 5.74], [-12.62, 6.02], [-12.52, 6.34], [-12.7, 6.62]]],
      [0.042, [[-12.2, 5.18], [-11.86, 5.28], [-11.74, 5.52], [-11.48, 5.6]]],
      [0.04, [[-12.4, 5.74], [-12.12, 5.96], [-12.1, 6.24]]],
      [0.036, [[-12.62, 6.02], [-12.98, 6.08], [-13.18, 6.34]]],
    ];
    seams.forEach(([w, pts], i) => {
      for (let k = 0; k < pts.length - 1; k++) {
        const p = P(-1.63, pts[k]![0], pts[k]![1]); const q = P(-1.63, pts[k + 1]![0], pts[k + 1]![1]);
        bar(crack, p[0], p[1], p[2], q[0], q[1], q[2], 0.04, w * (1 - (0.5 * k) / pts.length));
        if (i === 0) bar(glowing, p[0], p[1], p[2], q[0], q[1], q[2], 0.025, w * 1.7);
      }
    });
    // two short dim lamps under the floor beam on each face (a long bright tube here filled the screen from underneath)
    const warm = clue.lit('bay', PAL.sodium, FLOOR.lampIntensity - 1.55);
    for (const ds of [-1.72, 1.72]) for (const u0 of [inner + 3, inner + 7]) { const a = P(ds, u0, FLOOR_H - 0.18); const c = P(ds, u0 + 1.5, FLOOR_H - 0.18); bar(warm, a[0], a[1], a[2], c[0], c[1], c[2], 0.05, 0.07); }
    // five green paper lanterns under the front eave (every other lantern of the market is orange, pink or violet)
    const lamps = clue.lit('lanterns', PAL.green, FLOOR.lampIntensity - 0.9);
    const caps = clue.textured('caps');
    for (let i = 0; i < 5; i++) {
      const u = -8.7 - i * 1.4;
      const f = P(-2.3, u, 6.78 - (i % 2) * 0.42);
      lamps.sphereAt(f[0], f[1], f[2], 0.34, 0.4, 0.34, 8, 6);
      caps.cyl(L.plain, 'black', f[0], f[1] + 0.33, f[2], 0.21, 0.15, 0.15, 8, 'top');
      caps.cyl(L.plain, 'black', f[0], f[1] - 0.47, f[2], 0.15, 0.21, 0.15, 8, 'top');
      for (const dy of [-0.19, 0.17]) caps.cyl(L.plain, 'black', f[0], f[1] + dy, f[2], 0.327, 0.327, 0.035, 8, 'none');
      caps.box(L.plain, 'craneYellow', f[0], f[1] - 0.66, f[2], 0.07, 0.3, 0.07, mid.yaw);
      const top = P(-2.3, u, TOP_H + 0.15);
      bar(iron, top[0], top[1], top[2], f[0], f[1] + 0.45, f[2], 0.035, 0.035);
    }
    // the storey comes down with the boards under it
    const smash = ctx.layout.destructibles.findIndex((d) => d.branch === 0 && d.kind === 'barricade' && Math.abs(d.s - ALLEY_PANEL.s) < 3);
    const hinge = new THREE.Vector3(...P(0, inner, FLOOR_H));
    let storey: THREE.Mesh[] = [];
    const collapse = storeyCollapse(hinge, new THREE.Vector3(tx, 0, tz));
    storey = [...clue.commit({ cullDist: 380, pad: 2, update: (dt, _time, _camera, world) => collapse(storey, dt, smash >= 0 && world !== null && world.destroyed[smash] === 1) }).values()];
    // warm light out in the lane (not against the wall, which it would blow out)
    const spill = frameAt(ctx, 0, ALLEY_PANEL.s - 9, -(hw - 10.5), 3.4);
    ctx.lights.add({ x: spill.x, y: spill.y, z: spill.z, color: '#ffc874', intensity: FLOOR.lightCandela, distance: 28 });
    const green = frameAt(ctx, 0, ALLEY_PANEL.s - 12, -(hw - 10), 8.8);
    ctx.lights.add({ x: green.x, y: green.y, z: green.z, color: '#6dffb0', intensity: FLOOR.lightCandela, distance: 28 });
  }

  // ───────────── THE BACK LANE ─────────────
  const rnd = ctx.rng('kowloon:secret:lane');
  const paints: readonly PaintName[] = ['cream', 'rose', 'teal', 'brick', 'olive', 'slate'];
  for (const side of [-1, 1] as const) {
    const built = routeFaces(ctx, r.branch, side, 3, r.length - 20, [
      // (proud of the lane's wall, which leans back from the water's edge as it rises)
      { y0: -1.0, y1: 4.6, out: -0.14, layer: L.shopfront, paints },
      { y0: 4.6, y1: 11.0, out: -0.26, layer: L.shophouse, paints, v0: 0.2 },
      { y0: 11.0, y1: 17.4, out: -0.08, layer: L.tenement, paints: ['concrete', 'olive', 'concreteWarm', 'slate'] },
    ], { salt: 'kowloon:secret:alley', step: 6, bay: 12, clearance: 0.2 });
    built.forEach(([a, b], k) => {
      const ra = wallAt(ctx, r.branch, a, side, -0.18, 17.7); const rb = wallAt(ctx, r.branch, b, side, -0.18, 17.7);
      draw.beam(L.plain, 'concrete', ra[0], ra[1], ra[2], rb[0], rb[1], rb[2], 0.6, 0.6);
      const [nx, nz] = wallNormal(ctx, r.branch, (a + b) / 2, side);
      // awnings on struts with scalloped fronts
      if (k % 2 === 0 || rnd() < 0.4) {
        const paint = (['red', 'blue', 'green', 'orange', 'teal'] as const)[Math.floor(rnd() * 5)]!;
        const P = (s: number, out: number, y: number): [number, number, number] => wallAt(ctx, r.branch, s, side, out, y);
        draw.quad(L.awning, paint, P(a + 0.3, -1.15, 4.2), P(b - 0.3, -1.15, 4.2), P(a + 0.3, -0.1, 5.1), P(b - 0.3, -0.1, 5.1), [0, 1, 0], [a, 0, b, 1.4]);
        draw.quad(L.awning, paint, P(a + 0.3, -1.15, 4.2), P(b - 0.3, -1.15, 4.2), P(a + 0.3, -0.1, 5.1), P(b - 0.3, -0.1, 5.1), [0, -1, 0], [a, 0, b, 1.4]);
        draw.quad(L.awning, paint, P(a + 0.3, -1.16, 3.85), P(b - 0.3, -1.16, 3.85), P(a + 0.3, -1.16, 4.2), P(b - 0.3, -1.16, 4.2), [nx, 0, nz], [a, 0, b, 0.35]);
        const g = P((a + b) / 2, -1.1, 4.12);
        leanAt(kit.emissive(PAL.sodium, FLOOR.railIntensity, g[0], g[2]), g[0], g[1], g[2], 0.08, 0.07, b - a - 1, frameAt(ctx, r.branch, (a + b) / 2).yaw);
      }
      // crates and hanging goods
      for (let i = 0; i < (rich ? 3 : 1); i++) {
        const p = wallAt(ctx, r.branch, a + rnd() * (b - a), side, -0.5, -0.1);
        if (rnd() < 0.7) draw.box(L.planks, rnd() < 0.5 ? 'timber' : 'bamboo', p[0], p[1] + 0.3, p[2], 0.5 + rnd() * 0.4, 0.5 + rnd() * 0.8, 0.6 + rnd() * 0.6, rnd());
        const q = wallAt(ctx, r.branch, a + rnd() * (b - a), side, -0.9, 3.2 + rnd() * 0.4);
        draw.box(rnd() < 0.5 ? L.awning : L.planks, rnd() < 0.5 ? 'orange' : 'bamboo', q[0], q[1], q[2], 0.22, 0.55, 0.22);
      }
      // upright signs over the water, high enough to clear the camera
      if (k % 3 === 1) {
        const p = wallAt(ctx, r.branch, a + 2, side, -1.35, 9.2);
        const f = frameAt(ctx, r.branch, a + 2);
        draw.box(L.plain, 'black', p[0], p[1] + 2.1, p[2], 1.5, 4.4, 0.16, f.yaw);
        const hl = Math.hypot(f.tx, f.tz) || 1;
        for (const dir of [-1, 1]) draw.panel(L.signs, (['neonPink', 'neonCyan', 'neonAmber', 'neonViolet'] as const)[(k + (side > 0 ? 2 : 0)) % 4]!, p[0] + (f.tx / hl) * dir * 0.1, p[1], p[2] + (f.tz / hl) * dir * 0.1, (f.tx / hl) * dir, (f.tz / hl) * dir, 1.3, 4.2, k, k * 2, 1 / 1.05);
      }
      // drain pipes and a cable run
      if (k % 2 === 1) { const p = wallAt(ctx, r.branch, a + 0.4, side, -0.3, -0.6); draw.cyl(L.plain, 'rust', p[0], p[1], p[2], 0.16, 0.16, 17, 6, 'none'); }
      const c0 = wallAt(ctx, r.branch, a, side, -0.35, 10.7); const c1 = wallAt(ctx, r.branch, b, side, -0.35, 10.7);
      draw.beam(L.plain, 'black', c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0.16, 0.12);
    });
  }
  // lantern strings across the lane, wall to wall, and sagging cables above them
  const tints = [PAL.lantern, PAL.pink, PAL.violet, PAL.amber] as const;
  let n = 0;
  for (let s = 18; s < r.length - 22; s += LANTERN_SPACING_M, n++) {
    const a = edgeFrame(ctx, r.branch, s, -1, -0.15, 10.4);
    const b = edgeFrame(ctx, r.branch, s, 1, -0.15, 10.4);
    const mid = frameAt(ctx, r.branch, s, 0, 10.4);
    if (main.inside(mid.x, mid.y - 9, mid.z, 3, 30)) continue;
    lanternString(glow, draw, [a.x, a.y, a.z], [b.x, b.y, b.z], 0.9, 4, [tints[n % tints.length]!, tints[(n + 1) % tints.length]!], 0.34, rich);
    const c = edgeFrame(ctx, r.branch, s + 6, -1, -0.1, 14.5); const d = edgeFrame(ctx, r.branch, s + 9, 1, -0.1, 13.2);
    draw.beam(L.plain, 'black', c.x, c.y, c.z, d.x, d.y, d.z, 0.07);
    if (n % 3 === 0) {
      for (let i = 0; i < 5; i++) { const t = (i + 0.6) / 5.4; draw.box(L.awning, (['white', 'rose', 'blue', 'cream', 'olive'] as const)[(i + n) % 5]!, c.x + (d.x - c.x) * t, c.y + (d.y - c.y) * t - 0.6, c.z + (d.z - c.z) * t, 0.7, 1.1, 0.04, mid.yaw); }
    }
    const e = edgeFrame(ctx, r.branch, s + 7, n % 2 ? 1 : -1, -0.9, 6.0);
    if (!main.inside(e.x, e.y, e.z, 1.5)) lantern(glow, draw, e.x, e.y, e.z, tints[(n + 2) % 4]!, 0.3, rich);
  }
};
