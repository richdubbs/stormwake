/**
 * Grotto Vault: the cathedral's ROOMS. The generic shell is one long uniform tube, so this module breaks it into
 * chambers (entry hall, skylight rotunda, the Apex court, the far hall) with:
 *   - stalactite curtains: a fringe of long stalactites across the crown at each chamber gate (never below the lane clearance)
 *   - carved niches: arched alcoves cut into the walls (raised frame band, dark recess, a lit crystal garden or a small offering)
 *   - turquoise crystal clusters (emissive) on ledges and in the niches: the cavern's own cold light
 *   - the votive dais: a stepped stone platform on the left wall opposite the shrine, with a brazier, two stelae and crystals
 *   - a turquoise wash on the lower walls and caustic light on the roof (additive decals, one draw with the other glows)
 * Chamber stations come from `chamberStations(cave)` (also used by grottoCave's pier groups). Everything stays within
 * LANE_WALL_BAND of a wall or above LANE_MIN_H.
 */
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { GrottoCtx } from './grotto';
import { chamberStations, LANE_MIN_H, type Ledge, type P3, type Side } from './grottoCave';
import { GLOW_HALO, GLOW_POOL, GLOW_WALL } from './grottoGlow';
import { blob, Frame, gridFacing, speleothem, TAU } from './grottoRock';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const CRYSTAL = '#37f2da';

/** A teal crystal cluster (3-4 tilted pointed prisms) rooted at (x, y, z). `lean` clusters are the cheap wall-seam ones. */
function crystalCluster(g: GeoBuilder, x: number, y: number, z: number, scale: number, rnd: () => number, lean = false): void {
  const n = lean ? 3 : 3 + Math.floor(rnd() * 2);
  for (let k = 0; k < n; k++) {
    const a = rnd() * TAU;
    const tilt = 0.15 + rnd() * 0.5;
    const h = scale * (0.5 + rnd() * 0.9);
    const r = scale * (0.1 + rnd() * 0.07);
    g.cyl(xf(x + Math.cos(a) * scale * 0.25, y, z + Math.sin(a) * scale * 0.25, 1, 1, 1, 0, Math.cos(a) * tilt, Math.sin(a) * tilt), r, r * 0.12, h, lean ? 4 : 5, 'none');
  }
}

export function buildChambers(G: GrottoCtx, ledges: readonly Ledge[], avoid: ReadonlyArray<{ s: number; side: Side; r: number }>): void {
  const { ctx, cave, glow, K } = G;
  const rnd = ctx.rng('grotto:chambers');
  const dens = ctx.q.density;
  const sg = (n: number): number => Math.max(3, Math.round(n * ctx.q.detail));
  const lime = K.lime(-1000);
  const dark = K.surface('darkConcrete', false);
  const crystal = K.emissive(CRYSTAL, 1.5);
  const stations = chamberStations(cave);
  const P: P3 = { x: 0, y: 0, z: 0 };
  const blocked = (s: number, side: Side, pad = 0): boolean => avoid.some((a) => a.side === side && Math.abs(a.s - s) < a.r + pad);
  const nearSky = (x: number, z: number, pad: number): boolean => ctx.terrain.skylights.some((k) => Math.hypot(x - k.x, z - k.z) < k.radius + pad);

  // ── 1. stalactite curtains across the crown at each chamber gate ──
  for (const sc of stations) {
    const across = Math.max(8, Math.round(13 * dens));
    for (let i = 0; i < across; i++) {
      const f = (i + 0.5) / across;
      const s = clamp(sc + (rnd() - 0.5) * 3.2, cave.s0 + 2, cave.s1 - 2);
      const sec = cave.section(s);
      const u = (f * 2 - 1) * sec.hw * 0.86;
      const roof = cave.roofH(sec, u);
      if (roof < 0) continue;
      const bell = 1 - Math.pow(Math.abs(f * 2 - 1), 2.2) * 0.65;
      const len = Math.min(roof - LANE_MIN_H - 0.2, (3.5 + rnd() * 3) + 8.5 * bell * (0.6 + 0.4 * rnd()));
      if (len < 2) continue;
      cave.at(sec, u, roof + 1.0, P);
      if (nearSky(P.x, P.z, 3)) continue;
      const r = 0.3 + 0.32 * bell + rnd() * 0.2;
      speleothem(lime, P.x, P.y, P.z, len + 1.0, r, false, { seed: s * 7 + i, seg: sg(6), rings: sg(4), lx: (rnd() - 0.5) * 0.5, lz: (rnd() - 0.5) * 0.5, rough: 0.35 });
    }
  }

  // ── 2. carved niches: two per chamber, opposite walls, staggered ──
  const placed: Array<{ s: number; side: Side }> = [];
  stations.forEach((sc, ci) => {
    for (const side of [-1, 1] as const) {
      const s = sc + (side === 1 ? 6.5 : -6.5) + (rnd() - 0.5) * 3;
      if (s < cave.s0 + 8 || s > cave.s1 - 8 || blocked(s, side, 8)) continue;
      if (ci === 2 && side === -1) continue; // the Apex court's left wall belongs to the dais
      const sec = cave.section(s);
      if (nearSky(sec.cx + sec.rx * side * sec.hw, sec.cz + sec.rz * side * sec.hw, 6)) continue;
      niche(side, s, 2.2 + rnd() * 1.8, 3.6 + rnd() * 1.2, 2.6 + rnd() * 1.4, ci);
      placed.push({ s, side });
    }
  });

  function wallPt(side: Side, s: number, h: number, prot: number, out: P3): P3 {
    const sec = cave.section(clamp(s, cave.s0 + 1, cave.s1 - 1));
    const uw = cave.wallU(sec, side, Math.max(0.05, h));
    return cave.at(sec, side * (uw - prot), Math.max(0.05, h), out);
  }

  function niche(side: Side, s: number, h0: number, wd: number, hh: number, ci: number): void {
    const sec = cave.section(s);
    const hS = hh;
    const R = wd / 2;
    // arch polyline in (a, h): up the left jamb, over the arch, down the right jamb
    const poly: Array<[number, number]> = [[-R, h0], [-R, h0 + hS * 0.5], [-R, h0 + hS]];
    const na = sg(8);
    for (let i = 1; i < na; i++) {
      const t = (i / na) * Math.PI;
      poly.push([-R * Math.cos(t), h0 + hS + R * Math.sin(t)]);
    }
    poly.push([R, h0 + hS], [R, h0 + hS * 0.5], [R, h0]);
    // band: three columns across (inner edge, crest, outer edge) -> a raised, rounded frame
    const rows = poly.length;
    const band = new Float32Array(rows * 3 * 3);
    const cx = 0;
    const cy = h0 + hS * 0.7;
    for (let i = 0; i < rows; i++) {
      const [a, h] = poly[i]!;
      let oa = a - cx;
      let oh = h - cy;
      const ol = Math.hypot(oa, oh) || 1;
      oa /= ol; oh /= ol;
      for (let c = 0; c < 3; c++) {
        const off = (c - 1) * 0.32;
        wallPt(side, s + a + oa * off, h + oh * off, c === 1 ? 0.42 : 0.08, P);
        band.set([P.x, P.y, P.z], (i * 3 + c) * 3);
      }
    }
    gridFacing(lime, rows, 3, band, -side * sec.rx, 0, -side * sec.rz);
    // recess: a dark panel just in front of the wall (rect up to the springing, then a fan over the arch)
    const pr = 4;
    const pc = 5;
    const panel = new Float32Array(pr * pc * 3);
    for (let r = 0; r < pr; r++) {
      for (let c = 0; c < pc; c++) {
        wallPt(side, s - R * 0.92 + (c / (pc - 1)) * R * 1.84, h0 + (r / (pr - 1)) * hS, 0.06, P);
        panel.set([P.x, P.y, P.z], (r * pc + c) * 3);
      }
    }
    gridFacing(dark, pr, pc, panel, -side * sec.rx, 0, -side * sec.rz);
    const fr = 3;
    const fc = na + 1;
    const fan = new Float32Array(fr * fc * 3);
    for (let r = 0; r < fr; r++) {
      for (let c = 0; c < fc; c++) {
        const t = (c / (fc - 1)) * Math.PI;
        const rr = (r / (fr - 1)) * R * 0.92;
        wallPt(side, s - rr * Math.cos(t), h0 + hS + rr * Math.sin(t), 0.06, P);
        fan.set([P.x, P.y, P.z], (r * fc + c) * 3);
      }
    }
    gridFacing(dark, fr, fc, fan, -side * sec.rx, 0, -side * sec.rz);
    // contents: a crystal garden in every niche, a small bronze offering bowl in the odd ones
    wallPt(side, s, h0 + 0.1, 0.5, P);
    blob(lime, P.x, P.y - 0.05, P.z, 0.45, 0.35, R * 0.7, sec.yaw, s * 3 + 1, sg(7), sg(3), 0.25);
    crystalCluster(crystal, P.x, P.y + 0.2, P.z, 0.7 + 0.4 * rnd(), rnd);
    wallPt(side, s, h0 + hS * 0.55, 0.12, P);
    // turquoise glow on the recess
    const corners: number[] = [];
    for (const [a, h] of [[-R, h0], [R, h0], [-R, h0 + hS + R * 0.8], [R, h0 + hS + R * 0.8]] as const) {
      wallPt(side, s + a, h, 0.14, P);
      corners.push(P.x, P.y, P.z);
    }
    glow.grid(2, 2, corners, GLOW_HALO, ci % 2 === 0 ? '#2ee8d4' : '#46d8ff', 1.15, (r, c) => [c, r] as const);
  }

  // ── 3. crystal clusters on the ledges ──
  const nC = Math.round(ledges.length * 0.9);
  for (let i = 0; i < nC && i < ledges.length; i++) {
    const l = ledges[i]!;
    const sec = cave.section(l.s);
    const lx = -l.side * sec.rx;
    const lz = -l.side * sec.rz;
    const ox = (rnd() - 0.5) * 2.4;
    crystalCluster(crystal, l.x + lx * 0.4 + sec.tx * ox, l.y + 0.05, l.z + lz * 0.4 + sec.tz * ox, 0.55 + 0.5 * rnd(), rnd);
    glow.disc(l.x + lx * 0.4, l.y + 0.1, l.z + lz * 0.4, sec.tx, sec.tz, 1.5, 1.1, GLOW_POOL, '#2ee8d4', 0.9);
  }

  // ── 3b. crystal seams down both walls: the vault's own light, low over the water and here and there high up ──
  const blue = K.emissive('#3fb4ff', 1.25);
  const root: P3 = { x: 0, y: 0, z: 0 };
  // (not at the lowest preset: the emissive chunk is drawn in every view of the lap)
  const every = 16.5 / Math.max(0.5, dens);
  for (const side of dens < 0.6 ? [] : ([-1, 1] as const)) {
    for (let s = cave.s0 + 14 + (side > 0 ? every * 0.5 : 0); s < cave.s1 - 14; s += every * (0.7 + rnd() * 0.6)) {
      if (blocked(s, side, 4)) continue;
      const sec = cave.section(s);
      const h = rnd() < 0.62 ? 0.15 + rnd() * 1.4 : 3.5 + rnd() * 6;
      const wall = cave.wallU(sec, side, h + 0.3);
      // the cluster leans at most 1.25 x its size off its root: it must stop short of the lane edge
      const size = Math.min(0.95 + rnd() * 0.85, (wall - 0.4 - sec.hw - 0.05) / 1.2);
      if (size < 0.35) continue;
      cave.at(sec, side * (wall - 0.4), h, root);
      const tint = rnd() < 0.68 ? crystal : blue;
      crystalCluster(tint, root.x, root.y, root.z, size, rnd, true);
      // the cluster's light on the rock around it: one soft additive quad lying on the wall
      const lit: number[] = [];
      for (const dh of [-2.3, 2.3]) {
        for (const ds of [-3.2, 3.2]) {
          const at = cave.section(s + ds * size);
          const hh = Math.max(0.05, h + size * (0.5 + dh));
          cave.at(at, side * Math.max(at.hw + 0.1, cave.wallU(at, side, hh) - 1.15), hh, P);
          lit.push(P.x, P.y, P.z);
        }
      }
      glow.grid(2, 2, lit, GLOW_HALO, tint === blue ? '#2f9dff' : '#2ee8d4', 0.85, (r, c) => [c, r] as const);
      if (rnd() < 0.35) crystalCluster(tint, root.x + sec.tx * (0.6 + rnd()), root.y - 0.1, root.z + sec.tz * (0.6 + rnd()), size * 0.65, rnd, true);
      if (h < 1.6) {
        const pool = cave.at(sec, side * (wall - 2.4), 0);
        glow.disc(pool.x, sec.cy + 0.07, pool.z, sec.tx, sec.tz, 2.6 + rnd(), 1.7, GLOW_POOL, tint === blue ? '#2f9dff' : '#2ee8d4', 0.7);
      }
    }
  }

  // ── 4. the votive dais opposite the shrine (left wall, the Apex court) ──
  const core = ctx.layout.pickups.find((p) => p.branch === cave.branch && p.kind === 'gold');
  const sD = (core ? core.s : 300) - 8;
  {
    const sec = cave.section(sD);
    const side: Side = -1;
    const wp = cave.at(sec, side * sec.hw, 0);
    const lx = -side * sec.rx;
    const lz = -side * sec.rz;
    const F = new Frame(wp.x, sec.cy, wp.z, Math.atan2(-lx, -lz));
    const marble = K.surface('marble');
    const bronze = K.surface('bronze');
    const gold = K.emissive('#ffc43e', 1.15);
    // a rough plinth of two steps with a chipped front lip
    lime.box(F.m(0, 0.15, -0.55, 8.4, 0.9, 1.15));
    lime.box(F.m(0.3, 0.75, -0.42, 7.2, 0.5, 0.9));
    marble.box(F.m(0.3, 1.05, -0.4, 6.2, 0.14, 0.78));
    // twin stelae (one leaning, one snapped) and a bronze tripod brazier between them
    marble.box(F.m(-2.3, 3.1, -0.1, 0.9, 4.0, 0.5, 0, 0, 0.04));
    marble.box(F.m(2.6, 2.1, -0.1, 0.9, 2.0, 0.5, 0, 0, -0.1));
    marble.box(F.m(3.3, 1.35, -0.7, 1.2, 0.5, 0.45, 0.4, 0, 0.3));
    for (let i = 0; i < 4; i++) gold.box(F.m(-2.3, 1.5 + i * 0.85, -0.38, 0.5, 0.12, 0.05));
    const a0 = F.p(0.2, 1.12, -0.5);
    const seg = sg(10);
    bronze.lathe(F.m(0.2, 1.9, -0.5), [0.0, 0.0, 0.18, 0.02, 0.34, 0.2, 0.42, 0.38, 0.36, 0.4, 0.28, 0.3, 0.0, 0.16], seg);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.6;
      bronze.cyl(F.m(0.2 + Math.cos(a) * 0.22, 1.12, -0.5 + Math.sin(a) * 0.22, 1, 1, 1, 0, Math.sin(a) * 0.18, -Math.cos(a) * 0.18), 0.045, 0.03, 0.82, 5, 'none');
    }
    const fl = ctx.fx.flame({ height: 1.1, width: 0.75, color: '#ff8a2a', intensity: 1.4 });
    fl.position.set(a0.x, a0.y + 1.3, a0.z);
    fl.userData['nonSolid'] = true;
    G.own.fxObject(fl, ctx.root);
    for (const [x, z] of [[-1.0, -0.8], [1.4, -0.85], [-3.4, -0.7]] as const) {
      const p = F.p(x, 1.12, z);
      crystalCluster(crystal, p.x, p.y, p.z, 0.65, rnd);
    }
    const hp = F.p(0, 0.1, -3.4);
    glow.disc(hp.x, sec.cy + 0.08, hp.z, sec.tx, sec.tz, 6, 3.6, GLOW_POOL, '#ff9d3a', 0.5);
  }

  // ── 5. turquoise wash on the lower walls (one soft patch per chamber side) ──
  for (const sc of stations) {
    for (const side of [-1, 1] as const) {
      const pts = new Float32Array(3 * 5 * 3);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          wallPt(side, sc + (c / 4 - 0.5) * 46, 0.3 + r * 5, 0.25, P);
          pts.set([P.x, P.y, P.z], (r * 5 + c) * 3);
        }
      }
      glow.grid(3, 5, pts, GLOW_HALO, '#26dcc8', 0.55, (r, c) => [c / 4, r / 2] as const);
    }
  }

  // ── 6. caustic light dancing on the roof under each skylight ──
  for (const k of ctx.terrain.skylights.filter((q) => q.tunnel === cave.shell.index)) {
    let sBest = cave.s0;
    let bd = Infinity;
    for (let s = cave.s0; s <= cave.s1; s += 2) {
      const f = ctx.frame(cave.branch, s, 0, 0);
      const d = Math.hypot(f.cx - k.x, f.cz - k.z);
      if (d < bd) { bd = d; sBest = s; }
    }
    const rowsN = 7;
    const colsN = 9;
    const pts = new Float32Array(rowsN * colsN * 3);
    for (let r = 0; r < rowsN; r++) {
      const sec = cave.section(clamp(sBest + (r / (rowsN - 1) - 0.5) * 30, cave.s0 + 1, cave.s1 - 1));
      for (let c = 0; c < colsN; c++) {
        const i = Math.round(sec.n * (0.18 + (c / (colsN - 1)) * 0.64));
        // pulled a hand's width toward the cave axis so the decal floats clear of the rock
        const x = sec.x[i]! + (sec.cx - sec.x[i]!) * 0.012;
        const z = sec.z[i]! + (sec.cz - sec.z[i]!) * 0.012;
        pts.set([x, sec.y[i]! - 0.35, z], (r * colsN + c) * 3);
      }
    }
    glow.grid(rowsN, colsN, pts, GLOW_WALL, '#7ff0ff', 0.9, (r, c) => [c * 4 + r * 1.3, 0.2] as const);
  }
}
