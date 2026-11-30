/**
 * Grotto Vault: the cliffside exit CHUTE (branch s 505 .. end, water +13.2 .. +14.0 m above the lagoon).
 *
 * Past the cave portal (s 505) the shortcut runs 70 m in the open as a raised stone flume that ends over the main bay.
 * The terrain leaves its west side open and its floor ends in mid air, so this module builds:
 *   - the west flume wall: coursed limestone ashlar (ruined here and there) with a coping and parapet teeth, from the
 *     soffit line (+6.6 m, 6 m above the bay) up to 2.4 m above the water
 *   - the soffit: a shallow stone vault with transverse ribs and stalactite-like corbels, seen from the bay
 *   - the spout: a carved lip across the channel end (rounded nose, top 0.35 m under the water so the boat slides over
 *     it), the spout body under it, and a marble gargoyle mask (mane of rays, brow, eyes, open jaws) whose mouth spills
 *     the overflow as a small waterfall sheet into the bay, with foam and spray at its base
 *   - twin marble pylons with amber lamps and golden finials flanking the lip (outside the lane)
 *   - moss, ferns, vines under the flume and pines on the cliff to the east
 * Nothing solid enters |u| < hw above the flume floor; everything under the flume is >= 6 m above the bay.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import type { GrottoCtx } from './grotto';
import { GLOW_HALO, GLOW_POOL } from './grottoGlow';
import { HOVER_MIN } from './grottoLane';
import { blob, fernClump, Frame, gridFacing, pine, TAU, vine } from './grottoRock';

export function buildChute(G: GrottoCtx): void {
  const { ctx, cave, glow, K, M } = G;
  const info = ctx.spline.branchInfo(cave.branch);
  const sEnd = info.length - 0.4;
  const sStart = cave.s1 + 1.5;
  const rnd = ctx.rng('grotto:chute');
  const det = ctx.q.detail;
  const dens = ctx.q.density;
  const sg = (n: number): number => Math.max(4, Math.round(n * det));
  const fEnd = ctx.frame(cave.branch, sEnd, 0, 0);
  const lipY = fEnd.y - 0.35;
  const hwEnd = fEnd.halfWidth;
  const lime = (_x: number, _z: number, wy: number): GeoBuilder => K.lime(wy);
  const moss = (_x: number, _z: number, wy: number): GeoBuilder => K.moss(wy);
  const leaf = (_x: number, _z: number): GeoBuilder => K.leaf();
  const bark = (_x: number, _z: number): GeoBuilder => K.bark();
  const stone = K.lime(-1000);
  const marble = K.surface('marble');
  const dark = K.surface('darkConcrete', false);
  const gold = K.emissive('#ffc43e', 1.15);
  const amber = K.emissive('#ffb347', 1.9);
  /**
   * Underside of the flume at a station: 0.4 m under the terrain floor of the channel (the terrain shoals the open flume
   * from 8 m to 0.6 m deep toward the lip), but never higher than 6.2 m above the bay so the lane under it keeps its clearance.
   */
  const soffitAt = (f: { cx: number; cz: number; y: number }): number => {
    const g = ctx.ground.heightAt(f.cx, f.cz);
    const floor = g > f.y - 12 && g < f.y + 1 ? g : f.y - 8;
    // 7.9 m over the bay at most: sag, ribs and corbels below it still clear HOVER_MIN (6 m) over the main water
    return Math.min(floor - 0.4, HOVER_MIN + 1.9);
  };
  /** Over the main water a piece whose lowest point is under HOVER_MIN is dropped (the flume's first metres hug the shoaling floor). */
  const lowInMain = (x: number, z: number, yLow: number, reach = 0): boolean => yLow < HOVER_MIN && M.beyond(x, z) < 0.6 + reach;
  const SOFFIT = soffitAt(fEnd);

  // ── west flume wall: coursed ashlar from the soffit up to the coping ──
  const courses = 5;
  for (let k = 0; k < courses; k++) {
    let s = sStart + rnd() * 3;
    while (s < sEnd - 3) {
      const len = 3.2 + rnd() * 2.6;
      const sm = Math.min(sEnd - 0.5, s + len * 0.5);
      const f = ctx.frame(cave.branch, sm, 0, 0);
      const y0 = soffitAt(f);
      const courseH = (f.y + 2.4 - y0) / courses;
      const missing = (k >= courses - 2 && rnd() < 0.18) || lowInMain(f.cx + f.rx * (f.halfWidth + 0.5), f.cz + f.rz * (f.halfWidth + 0.5), y0 + courseH * k, len * 0.5 + 0.8); // ruined top courses, and none low over the main water
      if (!missing) {
        const off = f.halfWidth + 0.5 + (rnd() - 0.5) * 0.12;
        stone.box(xf(f.cx + f.rx * off, y0 + courseH * (k + 0.5), f.cz + f.rz * off, 0.95, courseH * 0.95, len * 0.98, f.yaw));
      }
      s += len;
    }
  }
  // coping + parapet teeth
  for (let s = sStart + 2; s < sEnd - 2; s += 3.4) {
    const f = ctx.frame(cave.branch, s, 0, 0);
    const off = f.halfWidth + 0.5;
    const top = f.y + 2.4;
    marble.box(xf(f.cx + f.rx * off, top + 0.1, f.cz + f.rz * off, 1.25, 0.22, 2.7, f.yaw));
    if (rnd() < 0.55) marble.box(xf(f.cx + f.rx * off, top + 0.55, f.cz + f.rz * off, 0.7, 0.7 * (0.5 + rnd() * 0.7), 1.3, f.yaw));
  }
  // rock outcrops hanging off the wall (corbels / mossy lumps)
  for (let i = 0; i < Math.round(8 * dens); i++) {
    const s = sStart + rnd() * (sEnd - sStart - 8);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const off = f.halfWidth + 0.9 + rnd() * 0.5;
    const x = f.cx + f.rx * off;
    const z = f.cz + f.rz * off;
    const r = 0.9 + rnd() * 1.6;
    const by = soffitAt(f) + 0.6 + r * 1.2 + rnd() * 2.0;
    blob(lime(x, z, 0), x, by, z, r, r * 0.8, r * 1.3, f.yaw + rnd(), 400 + i, sg(7), sg(4), 0.34);
    if (rnd() < 0.6) blob(moss(x, z, 0), x, by + r * 0.9, z, r * 0.8, r * 0.3, r * 1.0, rnd() * TAU, 430 + i, sg(6), sg(3), 0.3);
  }

  // ── soffit: shallow vault under the flume, with ribs and stalactite corbels ──
  const sRows = Math.max(6, Math.round((sEnd - sStart) / 5));
  const uCols = 9;
  const sp = new Float32Array(sRows * uCols * 3);
  for (let r = 0; r < sRows; r++) {
    const s = sStart + (r / (sRows - 1)) * (sEnd - sStart);
    const f = ctx.frame(cave.branch, s, 0, 0);
    for (let c = 0; c < uCols; c++) {
      const a = (c / (uCols - 1)) * 2 - 1;
      const u = a * (f.halfWidth + 0.9);
      const y = soffitAt(f) - 0.4 * (1 - a * a) - 0.1 * (fbm3(f.cx * 0.2 + c, s * 0.15, 1, 2) - 0.5) * 4;
      const k = (r * uCols + c) * 3;
      sp[k] = f.cx + f.rx * u; sp[k + 1] = y; sp[k + 2] = f.cz + f.rz * u;
    }
  }
  const pl = (r: number, c: number): boolean => lowInMain(sp[(r * uCols + c) * 3]!, sp[(r * uCols + c) * 3 + 2]!, sp[(r * uCols + c) * 3 + 1]!);
  gridFacing(lime(fEnd.x, fEnd.z, 0), sRows, uCols, sp, 0, -1, 0, {
    skipQuad: (r, c) => pl(r, c) || pl(r + 1, c) || pl(r, c + 1) || pl(r + 1, c + 1),
  });
  for (let i = 0; i < 5; i++) {
    const s = sStart + 8 + i * ((sEnd - sStart - 16) / 4);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const ribLow = soffitAt(f) - 0.8;
    const reach = f.halfWidth + 1.2;
    if (lowInMain(f.cx, f.cz, ribLow) || lowInMain(f.cx + f.rx * reach, f.cz + f.rz * reach, ribLow) || lowInMain(f.cx - f.rx * reach, f.cz - f.rz * reach, ribLow)) continue;
    stone.box(xf(f.cx, soffitAt(f) - 0.55, f.cz, reach * 2, 0.5, 0.7, f.yaw));
  }
  for (let i = 0; i < Math.round(6 * dens); i++) {
    const s = sStart + 4 + rnd() * (sEnd - sStart - 12);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const u = (rnd() * 2 - 1) * f.halfWidth * 0.9;
    const x = f.cx + f.rx * u;
    const z = f.cz + f.rz * u;
    const r = 0.25 + rnd() * 0.4;
    // pointing down from the soffit: stalactite from grottoRock would need a roof section, use a cone
    const ln = 0.4 + rnd() * 0.6;
    if (lowInMain(x, z, soffitAt(f) - 0.5 - ln, r + 0.3)) continue;
    lime(x, z, 0).cyl(xf(x, soffitAt(f) - 0.5 - ln, z), 0.03, r, ln + 0.4, 6, 'none');
  }
  // vines + ferns hanging from the soffit edge on the bay side
  for (let i = 0; i < Math.round(6 * dens); i++) {
    const s = sStart + 4 + rnd() * (sEnd - sStart - 10);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const off = f.halfWidth + 0.5 + rnd() * 0.6;
    const x = f.cx + f.rx * off;
    const z = f.cz + f.rz * off;
    if (lowInMain(x, z, soffitAt(f) - 2.2, 1.6)) continue;
    vine(leaf(x, z), leaf(x, z), x, soffitAt(f) + 1.2, z, 1.4 + rnd() * 1.6, rnd, 0.6);
    if (rnd() < 0.5) fernClump(leaf(x, z), x, soffitAt(f) + 2.6 + rnd() * 3, z, 4, 0.9, i, rnd, true);
  }

  // ── spout: lip slab with a rounded nose, body, gargoyle, pylons ──
  const F = new Frame(fEnd.cx, lipY, fEnd.cz, fEnd.yaw); // local -Z = forward (toward the bay), y = lip top
  const half = hwEnd + 0.4;
  const wide = half + 2.8;
  stone.box(F.m(0, -0.95, 1.7, wide * 2, 1.9, 3.4));
  stone.cyl(F.m(-wide, -0.95, -0.0, 1, 1, 1, 0, 0, Math.PI / 2), 0.95, 0.95, wide * 2, sg(10));
  // lip courses (sunken joints)
  for (let i = 0; i < 6; i++) dark.box(F.m(-half + 2 + i * (half * 2 - 3) / 5, -0.02, 1.0, 0.06, 0.04, 1.8));
  // spout body: ashlar block under the lip down to the soffit line
  const bodyH = lipY - 1.9 - SOFFIT;
  stone.box(F.m(0, -1.9 - bodyH / 2, 1.6, wide * 2 + 0.4, bodyH, 3.2));
  for (let k = 0; k < 4; k++) marble.box(F.m(0, -2.6 - k * (bodyH / 4.4), -0.04, wide * 2 + 0.7, 0.12, 0.18));
  marble.box(F.m(0, -1.85, -0.1, wide * 2 + 0.9, 0.3, 0.5)); // cornice under the lip

  // gargoyle: mane of rays around a marble disc, brow, nose, eyes, jaws with teeth and a spout tongue
  const gy = -4.1;
  const mz = -0.5;
  marble.cyl(F.m(0, gy, mz, 1, 1, 1, 0, -Math.PI / 2, 0), 2.1, 2.1, 0.6, sg(14));
  const rays = 10;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * TAU;
    marble.cyl(F.m(Math.cos(a) * 2.2, gy + Math.sin(a) * 2.2, mz, 1, 1, 1, 0, 0, a - Math.PI / 2), 0.42, 0.0, 1.1 + (i % 2) * 0.4, 5, 'none');
  }
  marble.box(F.m(0, gy + 0.85, mz - 0.55, 2.8, 0.45, 0.9)); // brow
  marble.box(F.m(0, gy + 0.2, mz - 0.7, 0.5, 1.3, 0.8, 0, 0.25)); // nose
  for (const sx of [-1, 1]) {
    marble.sphere(F.m(sx * 0.85, gy + 0.55, mz - 0.55, 0.3, 0.26, 0.26), sg(8), 5);
    gold.sphere(F.m(sx * 0.85, gy + 0.55, mz - 0.8, 0.14, 0.14, 0.1), 6, 4);
  }
  dark.box(F.m(0, gy - 0.9, mz - 0.35, 2.2, 0.9, 0.7)); // open mouth
  for (let i = 0; i < 6; i++) {
    const x = -0.9 + i * 0.36;
    marble.cyl(F.m(x, gy - 0.5, mz - 0.7, 1, 1, 1, 0, 0, Math.PI), 0.1, 0.0, 0.4, 5, 'none');
    marble.cyl(F.m(x + 0.18, gy - 1.34, mz - 0.7), 0.1, 0.0, 0.35, 5, 'none');
  }
  marble.box(F.m(0, gy - 1.42, mz - 1.0, 1.8, 0.3, 1.5)); // tongue / spout lip
  // pylons with lamps and finials (outside the lane)
  for (const sx of [-1, 1]) {
    const px = sx * (half + 1.3);
    marble.box(F.m(px, 0.6, 1.8, 2.6, 1.2, 2.6));
    marble.cyl(F.m(px, 1.2, 1.8), 0.95, 0.72, 5.2, sg(10));
    marble.cyl(F.m(px, 6.2, 1.8), 1.15, 1.15, 0.35, sg(10));
    marble.cyl(F.m(px, 6.55, 1.8), 0.6, 0.0, 0.8, sg(10), 'none');
    gold.sphere(F.m(px, 7.5, 1.8, 0.34, 0.34, 0.34), 10, 7);
    amber.sphere(F.m(px - sx * 0.3, 4.4, 0.55, 0.22, 0.3, 0.22), 8, 5);
    marble.box(F.m(px - sx * 0.3, 4.9, 0.55, 0.14, 0.9, 0.14));
    const lp = F.p(px - sx * 0.3, 4.6, 0.3);
    ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ffae55', intensity: 260, distance: 34, pulse: (t) => 0.9 + 0.1 * Math.sin(t * 3.1 + px) });
  }

  // spillway sheet from the mouth into the bay + spray
  const mouth = F.p(0, gy - 1.1, mz - 1.8);
  const fall = Math.max(2, mouth.y - 0.2);
  G.sheets.push({ x: mouth.x, y: mouth.y, z: mouth.z, yaw: fEnd.yaw + Math.PI, width: 2.2, height: fall, bow: 1.4 });
  const base = F.p(0, -lipY, -3.4);
  base.y = 0.1;
  G.spray.push({ x: base.x, y: 0.1, z: base.z, radius: 5.5, height: 9 });
  ctx.mist.push({ x: base.x, y: 0.1, z: base.z, radius: 13, height: 10, density: 0.75 });
  ctx.waterfalls.push({ x: mouth.x, y: fall * 0.5, z: mouth.z, radius: 60, kind: 'waterfall' });
  glow.disc(base.x, 0.09, base.z, fEnd.tx, fEnd.tz, 5.5, 3.8, GLOW_POOL, '#d8fbff', 1.0);
  glow.disc(base.x, 0.08, base.z, fEnd.tx, fEnd.tz, 9.5, 6.8, GLOW_HALO, '#bfeeff', 0.35);

  // ── cliff to the east: pines, ferns and moss on the ledges beside and above the flume ──
  const nPine = Math.max(3, Math.round(5 * dens));
  let placed = 0;
  for (let tries = 0; tries < 80 && placed < nPine; tries++) {
    const s = sStart + 6 + rnd() * (sEnd - sStart - 4);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const off = -(f.halfWidth + 3 + rnd() * 12);
    const x = f.cx + f.rx * off;
    const z = f.cz + f.rz * off;
    const gy2 = ctx.ground.heightAt(x, z);
    if (gy2 < f.y + 1 || gy2 > f.y + 60) continue;
    pine(bark(x, z), leaf(x, z), x, gy2 - 0.3, z, 7 + rnd() * 6, 0.8 + rnd() * 1.4, f.yaw + Math.PI * 0.5 + rnd(), 600 + tries, sg(7));
    if (rnd() < 0.5) fernClump(leaf(x, z), x + 1.4, gy2, z + 0.8, 4, 1.1, tries, rnd);
    placed++;
  }
  // mossy skirts along the east edge of the channel
  for (let i = 0; i < Math.round(5 * dens); i++) {
    const s = sStart + rnd() * (sEnd - sStart - 4);
    const f = ctx.frame(cave.branch, s, 0, 0);
    const off = -(f.halfWidth + 1.3 + rnd() * 1.2);
    const x = f.cx + f.rx * off;
    const z = f.cz + f.rz * off;
    blob(moss(x, z, f.y), x, f.y + 0.3, z, 0.9 + rnd() * 0.3, 0.5, 1.4 + rnd(), rnd() * TAU, 700 + i, sg(8), sg(5), 0.32);
  }
}
