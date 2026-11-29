/**
 * 06 CORSAIR V12: stealth-faceted jet cutter (F-117 / B-2 inspired).
 * Morph (spec): faceted radar-stealth rear panels fold open like fighter thrust-vector petals; twin
 * magenta-white plasma rings ignite with roaring shock diamonds.
 *
 * Construction: every hull surface is a planar facet. The hull is a table of cross-sections joined by flat
 * quads (corsair.hull.ts), the canopy is a faceted pane stack with a carbon cage (corsair.cabin.ts); both are
 * flat shaded through the Facets polygon mesher (corsair.facet.ts), because hullLoft smooths across stations
 * and leaves a gap along sharp creases. Static dressing: glowing RAMP conduits along the facet edges,
 * aft-deck intake scoops with vanes, engine-bay vent slats, canted twin tail fins, tail stinger, boost-bar LED.
 *
 * Rig (10 morph parts, identical for rival and hero; windows are [start, end] inside the 0..1 morph):
 *   fin R/L        canard panels folded flat on the foredeck beside the canopy swing out over the flank hinge   [0.00, 0.48]
 *   petalTop       upper petals of BOTH nozzles tilt up about a transom-wide hinge                              [0.18, 0.70]
 *   petalOut R/L   outer petals swing outward                                                                   [0.24, 0.76]
 *   petalIn  R/L   inner petals swing inward (limited by the other nozzle and the stinger)                      [0.28, 0.80]
 *   petalBot       lower petals of both nozzles drop                                                            [0.32, 0.84]
 *   collar R/L     inner nozzle collar (bell, plasma ring, nozzle anchor + plume) telescopes 0.42 m aft         [0.52, 1.00]
 * Each nozzle shroud is a 16-gon: 4 movable 3-facet petals plus 4 thin static ribs on the diagonals.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { ROOT, type PartId } from '../kit/rig';
import { cylinderZ, ellipsoid, lathe, torusZ, tube } from '../kit/shapes';
import type { CraftDef } from './CraftDef';
import { buildCabin } from './corsair.cabin';
import { Facets, bar, type P3 } from './corsair.facet';
import { LAST, Z_TRANSOM, buildHull, deckY, edgeLine, secAt } from './corsair.hull';

// ── stern assembly layout (rest frame) ──
const XN = 0.66;        // nozzle axis x
const YN = 0.40;        // nozzle axis y
const Z_FL0 = 4.36;     // flange front face
const Z_H = 4.5;        // flange aft face = petal hinge plane
const AB = 0.40;        // shroud apothem at the hinge
const AT = 0.335;       // shroud apothem at the petal tips (stowed: nearly a tube so the round bell shows)
const LP = 0.56;        // petal axial length
const Z_EXIT = 4.44;    // bell exit (rest)
const BELL_R = 0.29;
const BELL_L = 0.46;
const COLLAR_SLIDE = 0.42;
const STEP = Math.PI / 8;                 // 22.5 degrees: the shroud is a 16-gon
const COS_HALF = Math.cos(STEP / 2);

type Role = 'top' | 'outer' | 'bottom' | 'inner';
const ROLE_ROT: Record<Role, number> = { top: 0, outer: -Math.PI / 2, bottom: Math.PI, inner: Math.PI / 2 };

/** Point of the shroud cone at axial coordinate s (0..LP), angle phi from +Y toward +X, `inset` toward the axis. Local frame. */
/** Pointed planform: an angle at axial position s is pulled toward the petal centre line (1 at the hinge, TIP_TAPER at the tip). */
const TIP_TAPER = 0.24;
const APEX = 0.075; // extra length of the pointed centre of each petal tip
const taper = (s: number): number => 1 + (TIP_TAPER - 1) * Math.pow(s / LP, 0.8);

function cone(s: number, phi: number, inset: number): P3 {
  const a = AB + (AT - AB) * (s / LP) - inset;
  const r = a / COS_HALF;
  return [r * Math.sin(phi), r * Math.cos(phi), s];
}

type Geo = ReturnType<Facets['geometry']>;

/**
 * A shell panel of the shroud spanning the facet vertices `angles` (degrees from +Y), authored pointing +Y.
 * Returns the body, the glowing inner plate and the glowing edge conduits (all still in the nozzle-local frame).
 */
function shellPanel(c: CraftBuilder, angles: number[], movable: boolean): { body: Geo; glow: Geo | null; edges: Geo[] } {
  const th = movable ? 0.065 : 0.045;
  const gap = 1.2;
  const ang = angles.map((d, i) => ((i === 0 ? d + gap : i === angles.length - 1 ? d - gap : d) * Math.PI) / 180);
  const body = new Facets();
  const ring = (s: number, inset: number): P3[] => ang.map((a) => cone(s, movable ? a * taper(s) : a, inset));
  const o0 = ring(0, 0), o1 = ring(LP, 0), i0 = ring(0, th), i1 = ring(LP, th);
  if (movable) {
    // pointed petal: the middle vertex of the tip ring is pushed out along the axis
    const mid = (n: number): number => Math.floor(n / 2);
    const bump = (r: P3[]): void => { const m = mid(r.length); r[m] = [r[m][0], r[m][1], r[m][2] + APEX]; };
    bump(o1);
    bump(i1);
  }
  const all: P3[] = [...o0, ...o1, ...i0, ...i1];
  let cx = 0, cy = 0, cz = 0;
  for (const p of all) { cx += p[0]; cy += p[1]; cz += p[2]; }
  const inside: P3 = [cx / all.length, cy / all.length, cz / all.length];
  const n = ang.length;
  for (let j = 0; j < n - 1; j++) {
    body.poly([o0[j], o0[j + 1], o1[j + 1], o1[j]], inside);            // outer facet
    body.poly([i0[j], i0[j + 1], i1[j + 1], i1[j]], inside);            // inner facet
    body.poly([o0[j], o0[j + 1], i0[j + 1], i0[j]], inside);            // base end
    body.poly([o1[j], o1[j + 1], i1[j + 1], i1[j]], inside);            // tip end
  }
  body.poly([o0[0], i0[0], i1[0], o1[0]], inside);                       // left wall
  body.poly([o0[n - 1], i0[n - 1], i1[n - 1], o1[n - 1]], inside);       // right wall
  if (movable) {
    // armour crown down the middle + (hero) shingle ribs across the facets
    bar(body, cone(0.05, 0, -0.012), cone(LP - 0.04, 0, -0.012), 0.024, 0.012);
    const nrib = c.hero ? 3 : 1;
    for (let k = 0; k < nrib; k++) {
      const s0 = LP * ((k + 1) / (nrib + 1));
      for (let j = 0; j < n - 1; j++) {
        const m0 = cone(s0, (ang[j] + (ang[j + 1] - ang[j]) * 0.12) * taper(s0), -0.008);
        const m1 = cone(s0, (ang[j] + (ang[j + 1] - ang[j]) * 0.88) * taper(s0), -0.008);
        bar(body, m0, m1, 0.007, 0.006);
      }
    }
  }
  if (movable && c.hero) {
    for (let k = 0; k < 7; k++) {
      const s0 = 0.06 + k * ((LP - 0.14) / 6);
      for (const a of [ang[0] + 0.07, ang[n - 1] - 0.07]) {
        const p = cone(s0, a * taper(s0), -0.012);
        bar(body, p, [p[0], p[1], p[2] + 0.013], 0.011, 0.006);
      }
    }
  }
  let glow: Geo | null = null;
  if (movable) {
    // one thin ember seam down the inner face (thin glow, dark body)
    const g = new Facets();
    const w = 0.03;
    const inset = th + 0.004;
    g.poly([cone(0.09, -w, inset), cone(0.09, w, inset), cone(LP - 0.07, w, inset), cone(LP - 0.07, -w, inset)], [0, AB + 0.3, LP * 0.5]);
    glow = g.geometry();
  }
  const edges: Geo[] = [];
  const lift = 0.012;
  const line = (a: number, r: number): void => {
    const k = movable ? taper(LP - 0.015) : 1;
    const p0 = cone(0.03, a, -lift), p1 = cone(LP - 0.015, a * k, -lift);
    edges.push(tube({ path: [p0, p1], radius: r, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }));
  };
  line(ang[0] + 0.02, 0.0085);
  line(ang[n - 1] - 0.02, 0.0085);
  if (movable) {
    // glowing tip bar across the petal end
    const tk = taper(LP - 0.012);
    const q0 = cone(LP - 0.012, (ang[0] + 0.03) * tk, -lift), q1 = cone(LP - 0.012, (ang[n - 1] - 0.03) * tk, -lift);
    const qm = cone(LP - 0.012, 0, -lift);
    edges.push(tube({ path: [q0, [qm[0], qm[1], qm[2] + APEX * 0.9], q1], radius: 0.007, radial: c.seg(5, 4), along: 2, capStart: true, capEnd: true }));
  }
  return { body: body.geometry(), glow, edges };
}

const place = (g: Geo, role: Role): Geo => xf(g, { rot: [0, 0, ROLE_ROT[role]], pos: [XN, YN, Z_H] });

export const corsairCraft: CraftDef = {
  build(c: CraftBuilder): void {
    // ───────── hull: planar stealth facets ─────────
    const hull = new Facets();
    const hullDark = new Facets();
    buildHull(hull, hullDark);
    c.add('paint', hull.geometry(), { code: PaintCode.LIVERY });
    c.add('trim', hullDark.geometry(), { code: TrimCode.CARBON });

    // ───────── cockpit ─────────
    buildCabin(c);

    // ───────── glowing facet-edge conduits (RAMP: dim idle, ignite with the morph) ─────────
    const last = LAST;
    for (const side of [1, -1] as const) {
      conduit(c, edgeLine(1, side, 2, last, [0, 0.008, 0]), 0.0125, ROOT, 2.2);   // spine edge
      conduit(c, edgeLine(2, side, 1, last, [0.004, 0.009, 0]), 0.0125, ROOT, 2.2);     // gunwale
      conduit(c, edgeLine(3, side, 2, last, [0.008, 0.0, 0]), 0.009, ROOT, 1.8);       // side kink
    }
    conduit(c, edgeLine(0, 1, 0, 2, [0, 0.008, 0]), 0.012, ROOT, 2.2);                 // nose ridge
    conduit(c, [[0, deckY(0, 2.2) + 0.008, 2.2], [0, deckY(0, 3.2) + 0.008, 3.2], [0, deckY(0, 4.0) + 0.008, 4.0]], 0.012, ROOT, 2.2);

    // ───────── radar-absorbent sawtooth along the aft gunwale (B-2 style), starboard authored then mirrored ─────────
    {
      const tt = new Facets();
      for (let z = 1.3; z < 3.75; z += 0.3) {
        const za = z, zb = z + 0.27;
        const sa = secAt(za), sb = secAt(zb);
        const yb = (sec: { gy: number }): number => sec.gy - 0.034;
        const bot: P3[] = [[sa.gx - 0.01, yb(sa), za], [sb.gx - 0.01, yb(sb), zb], [sb.gx + 0.095, yb(sb) + 0.004, zb + 0.035]];
        const top: P3[] = [[sa.gx - 0.02, sa.gy - 0.012, za + 0.01], [sb.gx - 0.02, sb.gy - 0.012, zb], [sb.gx + 0.07, sb.gy - 0.012, zb + 0.026]];
        tt.solid(bot, top, true, true);
      }
      c.addMirrored('trim', tt.geometry(), { code: TrimCode.CARBON });
    }

    // ───────── transom boost-bar ─────────
    ledBar(c, { at: [0, 0.855, Z_TRANSOM + 0.002], width: 0.84, height: 0.05, curve: 0.02 });

    // ───────── aft-deck intake scoops (faceted wedges with glowing vanes) + engine-bay vent slats ─────────
    {
      const z0 = 0.35, z1 = 2.3;
      const x0 = 0.74, x1 = 1.22;
      const hi0 = 0.25;
      const lo = (x: number, z: number): number => deckY(x, z) - 0.02;
      const bot: P3[] = [[x0, lo(x0, z0), z0], [x1, lo(x1, z0), z0], [x1 - 0.05, lo(x1 - 0.05, z1), z1], [x0 + 0.05, lo(x0 + 0.05, z1), z1]];
      const top: P3[] = [
        [x0 + 0.05, deckY(x0, z0) + hi0, z0 + 0.12], [x1 - 0.05, deckY(x1, z0) + hi0 - 0.04, z0 + 0.12],
        [x1 - 0.12, deckY(x1 - 0.12, z1) + 0.02, z1], [x0 + 0.12, deckY(x0 + 0.12, z1) + 0.02, z1],
      ];
      const wedge = new Facets();
      wedge.solid(bot, top, false, true);
      c.addMirrored('paint', wedge.geometry(), { code: PaintCode.SECONDARY });
      // dark swallowing mouth (raked face) + glowing vanes + carbon lip
      const my0 = deckY(x0 + 0.06, z0) + 0.005;
      const mTopL = deckY(x0, z0) + hi0 - 0.03, mTopR = deckY(x1, z0) + hi0 - 0.07;
      const zf = (y: number, yTop: number): number => z0 + 0.12 * ((y - my0) / Math.max(0.05, yTop - my0)) - 0.004;
      const mouth = new Facets();
      mouth.poly([[x0 + 0.04, my0, z0 - 0.004], [x1 - 0.04, my0, z0 - 0.004], [x1 - 0.05, mTopR, zf(mTopR, mTopR)], [x0 + 0.05, mTopL, zf(mTopL, mTopL)]], [1, 0.8, 3]);
      c.addMirrored('trim', mouth.geometry(), { code: TrimCode.MATTE });
      // carbon lips framing the mouth (raised, so the opening reads as a sculpted scoop)
      const lips = new Facets();
      const q0: P3 = [x0 + 0.035, my0 - 0.004, z0 - 0.012], q1: P3 = [x1 - 0.035, my0 - 0.004, z0 - 0.012];
      const q2: P3 = [x1 - 0.045, mTopR + 0.008, zf(mTopR, mTopR) - 0.008], q3: P3 = [x0 + 0.045, mTopL + 0.008, zf(mTopL, mTopL) - 0.008];
      bar(lips, q0, q1, 0.016, 0.014);
      bar(lips, q3, q2, 0.016, 0.014);
      bar(lips, q0, q3, 0.012, 0.012);
      bar(lips, q1, q2, 0.012, 0.012);
      c.addMirrored('trim', lips.geometry(), { code: TrimCode.CARBON });
      const nv = c.hero ? 6 : 4;
      for (let k = 0; k < nv; k++) {
        const u = (k + 1) / (nv + 1);
        const xv = x0 + 0.04 + u * (x1 - x0 - 0.08);
        const yt = mTopL + (mTopR - mTopL) * u - 0.02;
        const zt = z0 + 0.12 * ((yt - my0) / Math.max(0.05, yt - my0 + 0.01)) - 0.012;
        const vane = new Facets();
        const hw = 0.011;
        vane.solid(
          [[xv - hw, my0 + 0.01, z0 - 0.006], [xv + hw, my0 + 0.01, z0 - 0.006], [xv + hw, yt, zt + 0.004], [xv - hw, yt, zt + 0.004]],
          [[xv - hw, my0 + 0.01, z0 - 0.03], [xv + hw, my0 + 0.01, z0 - 0.03], [xv + hw, yt, zt - 0.02], [xv - hw, yt, zt - 0.02]],
          false, true,
        );
        c.addMirrored('emissive', vane.geometry(), { code: EmissiveCode.RAMP, aux: [0.3, 2.2] });
      }
      // engine-bay vent slats on the spine plateau (each side of the ridge)
      const vx0 = 0.09, vx1 = 0.42;
      const vframe = new Facets();
      const vq = (x: number, z: number, l: number): P3 => [x, deckY(x, z) + l, z];
      vframe.solid(
        [vq(vx0 - 0.03, 1.55, 0.004), vq(vx1 + 0.03, 1.55, 0.004), vq(vx1 + 0.03, 3.45, 0.004), vq(vx0 - 0.03, 3.45, 0.004)],
        [vq(vx0 - 0.015, 1.57, 0.02), vq(vx1 + 0.015, 1.57, 0.02), vq(vx1 + 0.015, 3.43, 0.02), vq(vx0 - 0.015, 3.43, 0.02)],
        false, true,
      );
      c.addMirrored('trim', vframe.geometry(), { code: TrimCode.CARBON });
      const dark = new Facets();
      dark.poly([vq(vx0, 1.6, 0.021), vq(vx1, 1.6, 0.021), vq(vx1, 3.4, 0.021), vq(vx0, 3.4, 0.021)], [0, -1, 2.5]);
      c.addMirrored('trim', dark.geometry(), { code: TrimCode.MATTE });
      const ns = c.hero ? 14 : 6;
      for (let k = 0; k < ns; k++) {
        const zs = 1.68 + (k * (3.3 - 1.68)) / (ns - 1);
        const sl = new Facets();
        sl.solid(
          [vq(vx0 + 0.02, zs, 0.018), vq(vx1 - 0.02, zs, 0.018), vq(vx1 - 0.02, zs + 0.05, 0.018), vq(vx0 + 0.02, zs + 0.05, 0.018)],
          [vq(vx0 + 0.03, zs + 0.006, 0.034), vq(vx1 - 0.03, zs + 0.006, 0.034), vq(vx1 - 0.03, zs + 0.044, 0.034), vq(vx0 + 0.03, zs + 0.044, 0.034)],
          false, true,
        );
        c.addMirrored('emissive', sl.geometry(), { code: EmissiveCode.RAMP, aux: [0.18, 2.0] });
      }
    }

    // ───────── canted twin tail fins (static, F-117 style): starboard authored, mirrored ─────────
    {
      const z0 = 2.4, z1 = 3.8;
      const xr = 0.9;
      const dy = (x: number, z: number): number => deckY(x, z) - 0.025;
      const root: P3[] = [[xr - 0.04, dy(xr - 0.04, z0), z0], [xr + 0.04, dy(xr + 0.04, z0), z0], [xr + 0.04, dy(xr + 0.04, z1), z1], [xr - 0.04, dy(xr - 0.04, z1), z1]];
      const cant = 0.32, rise = 0.56;
      const yTop = deckY(xr, 3.1) + rise;
      const tipP: P3[] = [[xr - 0.012 + cant, yTop, z0 + 0.62], [xr + 0.012 + cant, yTop, z0 + 0.62], [xr + 0.012 + cant, yTop, z1 - 0.12], [xr - 0.012 + cant, yTop, z1 - 0.12]];
      const fin = new Facets();
      fin.solid(root, tipP, true, true);
      c.addMirrored('paint', fin.geometry(), { code: PaintCode.SECONDARY });
      const e = (a: P3, b: P3, r: number): void => {
        c.addMirrored('emissive', tube({ path: [a, b], radius: r, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
      };
      const up = (p: P3): P3 => [p[0] + 0.012, p[1] + 0.012, p[2]];
      e(up(tipP[1]), up(tipP[2]), 0.011);
      e(up([root[1][0], root[1][1] + 0.03, z0 + 0.02]), up(tipP[1]), 0.009);
      // vein lines across the outer face (bilinear: t up the fin, s along the chord)
      const face = (t: number, s: number): P3 => {
        const a = [root[1][0] + (root[2][0] - root[1][0]) * s, root[1][1] + (root[2][1] - root[1][1]) * s, root[1][2] + (root[2][2] - root[1][2]) * s];
        const b = [tipP[1][0] + (tipP[2][0] - tipP[1][0]) * s, tipP[1][1] + (tipP[2][1] - tipP[1][1]) * s, tipP[1][2] + (tipP[2][2] - tipP[1][2]) * s];
        return [a[0] + (b[0] - a[0]) * t + 0.01, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      };
      e(face(0.08, 0.12), face(0.62, 0.55), 0.0075);
      e(face(0.62, 0.55), face(0.92, 0.9), 0.0075);
      e(face(0.08, 0.55), face(0.38, 0.86), 0.0065);
      // nav light on the fin tip; hero: panel seam bars across the outer face
      c.addMirrored('emissive', ellipsoid(0.02, 0.02, 0.03, 6, { pos: [tipP[2][0] + 0.012, yTop + 0.012, tipP[2][2] - 0.025] }), { code: EmissiveCode.STEADY, aux: [1.6, 0] });
      if (c.hero) {
        const fs = new Facets();
        for (const sp of [0.3, 0.55, 0.8]) bar(fs, face(0.05, sp), face(0.72 - sp * 0.3, sp), 0.006, 0.004);
        for (const tp of [0.25, 0.5]) bar(fs, face(tp, 0.08 + tp * 0.1), face(tp, 0.92 - tp * 0.5), 0.006, 0.004);
        c.addMirrored('trim', fs.geometry(), { code: TrimCode.GUNMETAL });
      }
    }

    // ───────── hero-only: stud rows riveting the facet edges, deck seam bars, hatch plates ─────────
    if (c.hero) {
      const studs = new Facets();
      const stud = (x: number, z: number, dx: number): void => {
        const y = deckY(x, z) + 0.004;
        bar(studs, [x, y, z - 0.011], [x, y, z + 0.011], 0.011, 0.0065);
        void dx;
      };
      for (const sx of [1, -1] as const) {
        for (let z = -2.6; z < 3.95; z += 0.2) stud(sx * (secAt(z).sx - 0.045), z, sx);       // beside the spine-edge conduit
        for (let z = -3.4; z < 3.95; z += 0.22) stud(sx * (secAt(z).gx - 0.075), z, sx);      // beside the gunwale conduit
      }
      c.add('trim', studs.geometry(), { code: TrimCode.CHROME });
      // panel seams across the foredeck and fairing (thin dark bars) + two raised access hatches
      const seams = new Facets();
      for (const z of [-3.45, -3.1, -2.8]) {
        const x = secAt(z).sx * 0.9;
        bar(seams, [-x, deckY(x, z) + 0.005, z], [x, deckY(x, z) + 0.005, z], 0.006, 0.004);
      }
      for (const sx of [1, -1] as const) {
        const hz0a = -3.4, hz1a = -2.95;
        const hx0a = 0.04, hx1a = Math.max(0.08, secAt(hz0a).sx * 0.8);
        const hp = (x: number, z: number, l: number): P3 => [sx * x, deckY(x, z) + l, z];
        seams.solid(
          [hp(hx0a, hz0a, 0.003), hp(hx1a, hz0a, 0.003), hp(hx1a, hz1a, 0.003), hp(hx0a, hz1a, 0.003)],
          [hp(hx0a + 0.012, hz0a + 0.012, 0.011), hp(hx1a - 0.012, hz0a + 0.012, 0.011), hp(hx1a - 0.012, hz1a - 0.012, 0.011), hp(hx0a + 0.012, hz1a - 0.012, 0.011)],
          false, true,
        );
      }
      c.add('trim', seams.geometry(), { code: TrimCode.GUNMETAL });
    }

    // ───────── rig parts (10 morph parts) ─────────
    // canard panels hinge on the flank line (their rest pose lies flat on the foredeck beside the canopy)
    const hz0 = -2.45, hz1 = -0.5;
    const hx0 = secAt(hz0).gx - 0.09, hx1 = secAt(hz1).gx - 0.09;
    const hy0 = deckY(hx0, hz0) + 0.02, hy1 = deckY(hx1, hz1) + 0.02;
    const hinge: P3 = [hx0, hy0, hz0];
    const hv: P3 = [hx1 - hx0, hy1 - hy0, hz1 - hz0];
    const hl = Math.hypot(hv[0], hv[1], hv[2]);
    const fin = c.pair({
      name: 'fin', pivot: hinge, axis: [hv[0] / hl, hv[1] / hl, hv[2] / hl], angle: -2.2, window: [0.0, 0.48], ease: 'out',
    });
    const petalTop = c.part({ name: 'petalTop', pivot: [0, YN + AB, Z_H], axis: [1, 0, 0], angle: -1.32, window: [0.18, 0.7], ease: 'smooth' });
    const petalOut = c.pair({ name: 'petalOut', pivot: [XN + AB, YN, Z_H], axis: [0, 1, 0], angle: 1.32, window: [0.24, 0.76], ease: 'smooth' });
    const petalIn = c.pair({ name: 'petalIn', pivot: [XN - AB, YN, Z_H], axis: [0, 1, 0], angle: -0.4, window: [0.28, 0.8], ease: 'smooth' });
    const petalBot = c.part({ name: 'petalBot', pivot: [0, YN - AB, Z_H], axis: [1, 0, 0], angle: 0.98, window: [0.32, 0.84], ease: 'smooth' });
    const collar = c.pair({ name: 'collar', pivot: [XN, YN, Z_EXIT], slide: [0, 0, COLLAR_SLIDE], window: [0.52, 1.0], ease: 'out' });

    // ───────── canard fin panels (on the fin pair) ─────────
    {
      const outline: [number, number][] = [[hx0, hz0], [hx1, hz1], [0.6, -0.3], [0.5, -1.95]];
      const pts = (lift: number): P3[] => outline.map(([x, z]) => [x, deckY(x, z) + lift, z] as P3);
      const bot = pts(0.016);
      const topRaw = pts(0.016 + 0.045);
      // make the top face exactly planar (plane through corners 0, 1, 3) so ribs and edge lines lie on it
      const pl = (() => {
        const [a, b, d] = [topRaw[0], topRaw[1], topRaw[3]];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        return (x: number, z: number): number => a[1] - (nx * (x - a[0]) + nz * (z - a[2])) / ny;
      })();
      const topP: P3[] = topRaw.map((p) => [p[0], Math.max(pl(p[0], p[2]), p[1] - 0.02), p[2]] as P3);
      const cxm = outline.reduce((s, p) => s + p[0], 0) / outline.length;
      const czm = outline.reduce((s, p) => s + p[1], 0) / outline.length;
      const shrink = (p: P3): P3 => [p[0] + (cxm - p[0]) * 0.07, p[1], p[2] + (czm - p[2]) * 0.07];
      const slab = new Facets();
      slab.solid(bot, topP.map(shrink), true, true);
      c.addPair('paint', slab.geometry(), fin, { code: PaintCode.LIVERY });
      // glowing leading / trailing edge lines + hinge barrel
      const edge = (a: P3, b: P3, r: number, code: number): void => {
        c.addPair('emissive', tube({ path: [a, b], radius: r, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), fin, { code, aux: [0.25, 2.4] });
      };
      const t3 = topP.map(shrink);
      const t = t3.map((p) => [p[0], p[1] + 0.006, p[2]] as P3);
      edge(t[3], t[2], 0.011, EmissiveCode.RAMP);
      edge(t[0], t[3], 0.011, EmissiveCode.RAMP);
      edge(t[1], t[2], 0.011, EmissiveCode.RAMP);
      // hinge knuckles (short sunk barrels instead of a continuous rail)
      const nk = c.hero ? 5 : 3;
      for (let k = 0; k < nk; k++) {
        const u = (k + 0.5) / nk;
        const half = 0.5 / nk * 0.62;
        const at = (t: number): P3 => [hx0 + (hx1 - hx0) * t, hy0 + (hy1 - hy0) * t + 0.004, hz0 + (hz1 - hz0) * t];
        c.addPair('trim', tube({ path: [at(u - half), at(u + half)], radius: 0.021, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), fin, { code: TrimCode.MATTE });
      }
      // underside: dark inset plate with three thin ember lines (visible once the panel has flipped up)
      const under = new Facets();
      const ub = pts(0.012).map((p): P3 => [p[0] + (cxm - p[0]) * 0.1, p[1], p[2] + (czm - p[2]) * 0.1]);
      under.poly(ub, [cxm, ub[0][1] + 1, czm]);
      c.addPair('trim', under.geometry(), fin, { code: TrimCode.MATTE });
      const ul = new Facets();
      const bp = pts(0.008);
      for (const u of [0.22, 0.5, 0.78]) {
        const l3 = (a: P3, b: P3, k: number): P3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
        const h0 = l3(bp[0], bp[1], u), i0 = l3(bp[3], bp[2], u);
        const inw = (p: P3, q: P3): P3 => { const d = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1; return [p[0] + (q[0] - p[0]) / d * 0.1, p[1], p[2] + (q[2] - p[2]) / d * 0.1]; };
        bar(ul, inw(h0, i0), inw(i0, h0), 0.007, 0.004);
      }
      c.addPair('emissive', ul.geometry(), fin, { code: EmissiveCode.RAMP, aux: [0.03, 1.8] });
      // span-wise ribs on the top face (wing ribs)
      const ribs = new Facets();
      const nr = c.hero ? 6 : 3;
      for (let k = 0; k < nr; k++) {
        const t = (k + 1) / (nr + 1);
        const lerp3 = (a: P3, b: P3, u: number): P3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
        const a0 = lerp3(t3[0], t3[1], t), b0 = lerp3(t3[3], t3[2], t);
        const toward = (p: P3, q: P3, d: number): P3 => { const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1; return [p[0] + (q[0] - p[0]) / l * d, p[1] + 0.012, p[2] + (q[2] - p[2]) / l * d]; };
        bar(ribs, toward(a0, b0, 0.07), toward(b0, a0, 0.07), 0.009, 0.006);
      }
      c.addPair('trim', ribs.geometry(), fin, { code: TrimCode.CARBON });
      // dark recess left behind on the deck when the panel lifts (with a glowing outline)
      const pocket = new Facets();
      const pk = pts(0.006).map((p): P3 => [p[0] + (cxm - p[0]) * -0.03, p[1], p[2] + (czm - p[2]) * -0.03]);
      pocket.poly(pk, [pk[0][0], pk[0][1] - 1, pk[0][2]]);
      c.addMirrored('trim', pocket.geometry(), { code: TrimCode.MATTE });
    }

    // ───────── stern: housings, bells, petals ─────────
    // static parts (ROOT): barrel + 16-gon flange + inner liner
    for (const sx of [1, -1] as const) {
      const cxn = sx * XN;
      const barrel = lathe({
        profile: [[3.95, 0.335], [4.1, 0.335], [4.13, 0.355, true], [4.2, 0.355, true], [4.23, 0.335, true], [Z_FL0, 0.335]],
        segs: c.seg(24, 16), center: [cxn, YN, 0],
      });
      c.add('trim', barrel, { code: TrimCode.GUNMETAL });
      const liner = lathe({ profile: [[3.96, 0.31], [Z_H, 0.31]], segs: c.seg(24, 16), center: [cxn, YN, 0], flip: true });
      c.add('trim', liner, { code: TrimCode.MATTE });
      // flange: 16-gon matching the shroud facets
      const N = 16;
      const rOut = 0.435 / COS_HALF;
      const loop = (rIn: number, z: number): { o: P3[]; i: P3[] } => {
        const o: P3[] = [];
        const i: P3[] = [];
        for (let j = 0; j < N; j++) {
          const a = (j + 0.5) * STEP;
          o.push([cxn + Math.cos(a) * rOut, YN + Math.sin(a) * rOut, z]);
          i.push([cxn + Math.cos(a) * rIn, YN + Math.sin(a) * rIn, z]);
        }
        return { o, i };
      };
      const fl = new Facets();
      const aft = loop(0.31, Z_H);
      const fwd = loop(0.335, Z_FL0);
      for (let j = 0; j < N; j++) {
        const k = (j + 1) % N;
        fl.poly([aft.o[j], aft.o[k], aft.i[k], aft.i[j]], [cxn, YN, 4.0]);
        fl.poly([fwd.o[j], fwd.o[k], fwd.i[k], fwd.i[j]], [cxn, YN, 4.9]);
        fl.poly([fwd.o[j], fwd.o[k], aft.o[k], aft.o[j]], [cxn, YN, (Z_FL0 + Z_H) / 2]);
      }
      c.add('trim', fl.geometry(), { code: TrimCode.TITANIUM });
    }

    // hero-only: bolt ring around each bell mouth + cooling ribs along the barrels
    if (c.hero) {
      const ribsB = new Facets();
      for (const sx of [1, -1] as const) {
        for (let j = 0; j < 16; j++) {
          const a = j * STEP;
          const px = sx * XN + Math.cos(a) * 0.346, py = YN + Math.sin(a) * 0.346;
          bar(ribsB, [px, py, 4.075], [px, py, 4.35], 0.012, 0.009);
        }
      }
      c.add('trim', ribsB.geometry(), { code: TrimCode.GUNMETAL });
      // outer flange bolts and transom stud row
      for (const sx of [1, -1] as const) {
        for (let j = 0; j < 16; j++) {
          const a = (j + 0.5) * STEP;
          c.add('trim', cylinderZ(0.013, 0.013, 0.012, 6, true, { pos: [sx * XN + Math.cos(a) * 0.412, YN + Math.sin(a) * 0.412, Z_H] }), { code: TrimCode.CHROME });
        }
      }
      const ts = new Facets();
      for (let x = -1.0; x <= 1.0001; x += 0.125) {
        if (Math.abs(Math.abs(x) - XN) < 0.5 && x !== 0) continue;
        bar(ts, [x, 0.935, Z_TRANSOM + 0.004], [x, 0.935, Z_TRANSOM + 0.014], 0.011, 0.007);
      }
      c.add('trim', ts.geometry(), { code: TrimCode.CHROME });
      for (const sx of [1, -1] as const) {
        for (let j = 0; j < 16; j++) {
          const a = (j + 0.5) * STEP;
          const bolt = cylinderZ(0.011, 0.011, 0.012, 6, true, { pos: [sx * XN + Math.cos(a) * 0.352, YN + Math.sin(a) * 0.352, Z_H] });
          c.add('trim', bolt, { code: TrimCode.CHROME });
        }
      }
    }

    // bells (collar parts): shell + plasma ring + plume
    for (const sx of [1, -1] as const) {
      const part: PartId = sx > 0 ? collar.R : collar.L;
      nozzleBell(c, { at: [sx * XN, YN, Z_EXIT], radius: BELL_R, length: BELL_L, part, plumeLength: 6.2, rings: 2, shock: 8, code: TrimCode.GUNMETAL });
      c.add('emissive', torusZ(BELL_R * 0.99, 0.009, 6, c.seg(24, 16), { pos: [sx * XN, YN, Z_EXIT + 0.008] }), { part, code: EmissiveCode.RAMP, aux: [0.12, 1.9] });
      // throat: dark liner disc over the kit's flat white disc, then a radial ember gradient (dark rim -> bright core)
      const zt = Z_EXIT - 0.62 * BELL_L;
      c.add('trim', lathe({ profile: [[zt + 0.006, 0.005], [zt + 0.006, BELL_R * 0.54]], segs: c.seg(20, 14), center: [sx * XN, YN, 0], flip: true }), { part, code: TrimCode.MATTE });
      const bands: [number, number, number, number][] = [];
      const nb = c.hero ? 9 : 6;
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb;
        const f = 1 - t0 * 0.9;                    // 1 at the core, ~0.1 at the rim
        bands.push([0.005 + 0.525 * t0, 0.53 * t1, 0.03 + 0.4 * f * f, 0.25 + 2.0 * f * f]);
      }
      for (const [r0, r1, lo, hi] of bands) {
        c.add('emissive', lathe({ profile: [[zt + 0.01, BELL_R * r0], [zt + 0.01, BELL_R * r1]], segs: c.seg(20, 14), center: [sx * XN, YN, 0], flip: true }), { part, code: EmissiveCode.RAMP, aux: [lo, hi] });
      }
      if (c.hero) {
        for (const dz of [-0.16, -0.26, -0.36]) c.add('trim', torusZ(BELL_R * (0.8 + dz * 0.12), 0.01, 6, c.seg(24, 16), { pos: [sx * XN, YN, Z_EXIT + dz] }), { part, code: TrimCode.WARM_STEEL });
      }
    }

    // petals: 3-facet shields (the 4 movable ones) + 4 thin static ribs on the diagonals; starboard authored then mirrored
    const addPetal = (role: Role, partR: PartId, partL: PartId | null): void => {
      const g = shellPanel(c, [-33.75, -22.5, -11.25, 0, 11.25, 22.5, 33.75], true);
      const add = (grp: 'paint' | 'emissive' | 'trim', geo: Geo, opts: { code: number; aux?: readonly [number, number] }): void => {
        place(geo, role);
        if (partL !== null) c.addPair(grp, geo, { R: partR, L: partL }, opts);
        else c.addMirrored(grp, geo, { ...opts, part: partR });
      };
      add('paint', g.body, { code: PaintCode.PRIMARY });
      if (g.glow) add('emissive', g.glow, { code: EmissiveCode.RAMP, aux: [0.1, 1.8] });
      g.edges.forEach((e) => add('emissive', e, { code: EmissiveCode.RAMP, aux: [0.35, 2.4] }));
      // hinge barrel along the base chord of the centre facets
      const hb = tube({ path: [[-AB * 0.2, AB + 0.014, 0.0], [AB * 0.2, AB + 0.014, 0.0]], radius: 0.024, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true });
      add('trim', hb, { code: TrimCode.TITANIUM });
      if (c.hero) {
        for (const kx of [-0.075, 0.075]) {
          add('trim', tube({ path: [[kx - 0.03, AB + 0.016, 0.0], [kx + 0.03, AB + 0.016, 0.0]], radius: 0.03, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.GUNMETAL });
        }
      }
    };
    addPetal('top', petalTop, null);
    addPetal('bottom', petalBot, null);
    addPetal('outer', petalOut.R, petalOut.L);
    addPetal('inner', petalIn.R, petalIn.L);
    for (const r of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
      const panel = shellPanel(c, [-11.25, 11.25], false);
      xf(panel.body, { rot: [0, 0, -r], pos: [XN, YN, Z_H] });
      c.addMirrored('paint', panel.body, { code: PaintCode.PRIMARY });
      for (const e of panel.edges) {
        xf(e, { rot: [0, 0, -r], pos: [XN, YN, Z_H] });
        c.addMirrored('emissive', e, { code: EmissiveCode.RAMP, aux: [0.3, 2.2] });
      }
    }

    // tail stinger between the nozzles
    {
      const st = new Facets();
      const z0 = Z_TRANSOM - 0.02, z1 = Z_TRANSOM + 0.62;
      st.solid(
        [[-0.17, 0.2, z0], [0.17, 0.2, z0], [0.2, 0.46, z0], [0.14, 0.7, z0], [-0.14, 0.7, z0], [-0.2, 0.46, z0]],
        [[-0.025, 0.4, z1], [0.025, 0.4, z1], [0.035, 0.46, z1], [0.02, 0.52, z1], [-0.02, 0.52, z1], [-0.035, 0.46, z1]],
        true, true,
      );
      c.add('paint', st.geometry(), { code: PaintCode.SECONDARY });
      c.add('emissive', tube({ path: [[0, 0.72, z0 + 0.1], [0, 0.545, z1 - 0.05]], radius: 0.01, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
      c.add('emissive', tube({ path: [[0, 0.2, z0 + 0.1], [0, 0.4, z1 - 0.03]], radius: 0.01, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
    }

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.1, Z_TRANSOM]);
    const ch = secAt(-1.9);
    c.chines([-ch.cx, ch.cy, -1.9], [ch.cx, ch.cy, -1.9]);
    c.cockpit([0, deckY(0, -3.15) + 0.92, -3.15]);
  },
};
