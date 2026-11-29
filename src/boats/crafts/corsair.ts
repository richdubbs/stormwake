/**
 * 06 CORSAIR V12: stealth-faceted jet cutter.
 * Morph (spec): faceted radar-stealth rear panels fold open like fighter thrust-vector petals; twin
 * magenta-white plasma rings ignite with roaring shock diamonds.
 *
 * Built (like an F-117) from planar facets: the hull is a table of cross-sections joined by flat quads
 * (corsair.hull.ts / corsair.facet.ts). Rig (10 morph parts, identical for rival and hero):
 *   fin R/L        canard panels folded onto the foredeck unfold outward over the flank hinge   [0.00, 0.48]
 *   petalTop       upper petals of BOTH nozzles tilt up about the transom-wide hinge            [0.18, 0.70]
 *   petalOut R/L   outer petals swing out                                                       [0.24, 0.76]
 *   petalIn  R/L   inner petals swing in (limited by the other nozzle)                          [0.28, 0.80]
 *   petalBot       lower petals of both nozzles drop                                            [0.32, 0.84]
 *   collar R/L     the inner nozzle collar (bell + plasma core + plume) telescopes aft         [0.52, 1.00]
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import type { PartId } from '../kit/rig';
import { lathe, torusZ, tube } from '../kit/shapes';
import type { CraftDef } from './CraftDef';
import { buildCabin } from './corsair.cabin';
import { Facets, chamferSquare, mirrorPts, rayPoly, type P3 } from './corsair.facet';
import { Z_BOW, Z_TRANSOM, buildHull, deckY, edgeLine, secAt } from './corsair.hull';

// ── stern assembly layout (rest frame) ──
const XN = 0.64;        // nozzle axis x
const YN = 0.40;        // nozzle axis y
const Z_FL0 = 4.36;     // flange front face
const Z_H = 4.5;        // flange aft face = petal hinge plane
const AB = 0.38;        // petal base apothem
const AT = 0.15;        // petal tip apothem (closed iris)
const LP = 0.5;         // petal axial length
const Z_EXIT = 4.38;    // bell exit (rest)
const BELL_R = 0.29;
const BELL_L = 0.46;
const COLLAR_SLIDE = 0.42;

type Role = 'top' | 'outer' | 'bottom' | 'inner';
const ROLE_ROT: Record<Role, number> = { top: 0, outer: -Math.PI / 2, bottom: Math.PI, inner: Math.PI / 2 };

/** One faceted petal of the starboard nozzle, built pointing +Y and rotated to its role. */
function petalGeometry(role: Role, c: CraftBuilder): { body: ReturnType<Facets['geometry']>; glow: ReturnType<Facets['geometry']>; edges: ReturnType<typeof tube>[] } {
  const th = 0.04;
  const bw = AB - 0.012;
  const tw = AT - 0.006;
  const body = new Facets();
  const oBL: P3 = [-bw, AB, 0], oBR: P3 = [bw, AB, 0], oTR: P3 = [tw, AT, LP], oTL: P3 = [-tw, AT, LP];
  const oBM: P3 = [0, AB + 0.035, 0], oTM: P3 = [0, AT + 0.02, LP];
  const ins = 0.022;
  const iBL: P3 = [-bw + ins, AB - th, 0.0], iBR: P3 = [bw - ins, AB - th, 0.0];
  const iTR: P3 = [tw - ins * 0.6, AT - th, LP - 0.0], iTL: P3 = [-tw + ins * 0.6, AT - th, LP - 0.0];
  const all: P3[] = [oBL, oBR, oTR, oTL, oBM, oTM, iBL, iBR, iTR, iTL];
  let cx = 0, cy = 0, cz = 0;
  for (const p of all) { cx += p[0]; cy += p[1]; cz += p[2]; }
  const inside: P3 = [cx / all.length, cy / all.length, cz / all.length];
  body.poly([oBL, oBM, oTM, oTL], inside);
  body.poly([oBM, oBR, oTR, oTM], inside);
  body.poly([iBL, iBR, iTR, iTL], inside);
  body.poly([oBL, iBL, iTL, oTL], inside);
  body.poly([oBR, iBR, iTR, oTR], inside);
  body.poly([oBL, oBM, oBR, iBR, iBL], inside);
  body.poly([oTL, oTM, oTR, iTR, iTL], inside);
  // glowing heat plate on the inner face
  const glow = new Facets();
  const gy = AB - th - 0.004;
  const gy2 = AT - th - 0.004;
  const g0 = 0.1, g1 = 0.06;
  glow.poly([[-bw + 0.07, gy, g0], [bw - 0.07, gy, g0], [tw - 0.04, gy2, LP - g1], [-tw + 0.04, gy2, LP - g1]], [0, AB + 0.2, LP * 0.5]);
  // glowing edge conduits along the two long edges of the outer face
  const lift = 0.012;
  const edges = [
    tube({ path: [[-bw + 0.012, AB + lift, 0.02], [-tw + 0.01, AT + lift, LP - 0.01]], radius: 0.0095, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }),
    tube({ path: [[bw - 0.012, AB + lift, 0.02], [tw - 0.01, AT + lift, LP - 0.01]], radius: 0.0095, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }),
    // ridge line down the middle
    tube({ path: [[0, AB + 0.045, 0.03], [0, AT + 0.03, LP - 0.03]], radius: 0.0075, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }),
  ];
  const rot = ROLE_ROT[role];
  const place = (g: ReturnType<Facets['geometry']>): ReturnType<Facets['geometry']> => xf(g, { rot: [0, 0, rot], pos: [XN, YN, Z_H] });
  return { body: place(body.geometry()), glow: place(glow.geometry()), edges: edges.map((e) => place(e)) };
}

export const corsairCraft: CraftDef = {
  build(c: CraftBuilder): void {
    // ───────── hull: planar stealth facets ─────────
    const hull = new Facets();
    buildHull(hull);
    c.add('paint', hull.geometry(), { code: PaintCode.LIVERY });

    // ───────── cockpit ─────────
    const cabin = buildCabin(c);

    // ───────── glowing facet-edge conduits (RAMP: dim idle, ignite with the morph) ─────────
    const last = 8;
    for (const side of [1, -1] as const) {
      conduit(c, edgeLine(1, side, 2, last, [0, 0.008, 0]), 0.0125);         // spine edge
      conduit(c, edgeLine(2, side, 1, last, [0.004, 0.009, 0]), 0.0125);     // gunwale
      conduit(c, edgeLine(3, side, 2, last, [0.008, 0.0, 0]), 0.009);        // side kink
    }
    conduit(c, edgeLine(0, 1, 0, 2, [0, 0.008, 0]), 0.012);                 // nose ridge
    conduit(c, [[0, deckY(0, 2.2) + 0.008, 2.2], [0, deckY(0, 3.2) + 0.008, 3.2], [0, deckY(0, 4.0) + 0.008, 4.0]], 0.012);

    // ───────── transom boost-bar ─────────
    ledBar(c, { at: [0, 0.9, Z_TRANSOM + 0.002], width: 0.9, height: 0.05, curve: 0.02 });

    // ───────── aft-deck intake blisters (faceted wedges with glowing vanes) ─────────
    {
      const z0 = 0.55, z1 = 2.2;
      const x0 = 0.80, x1 = 1.18;
      const lo = (x: number, z: number): number => deckY(x, z) - 0.02;
      const hi0 = 0.17;
      const bot: P3[] = [[x0, lo(x0, z0), z0], [x1, lo(x1, z0), z0], [x1 - 0.04, lo(x1 - 0.04, z1), z1], [x0 + 0.04, lo(x0 + 0.04, z1), z1]];
      const top: P3[] = [[x0 + 0.03, deckY(x0, z0) + hi0, z0 + 0.0], [x1 - 0.03, deckY(x1, z0) + hi0, z0], [x1 - 0.06, deckY(x1 - 0.06, z1) + 0.02, z1], [x0 + 0.06, deckY(x0 + 0.06, z1) + 0.02, z1]];
      const wedge = new Facets();
      wedge.solid(bot, top, false, true);
      c.addMirrored('paint', wedge.geometry(), { code: PaintCode.SECONDARY });
      // dark mouth + glowing vanes
      const mouth = new Facets();
      const my0 = deckY(x0 + 0.05, z0) + 0.01, my1 = deckY(x0 + 0.05, z0) + hi0 - 0.015;
      mouth.poly([[x0 + 0.045, my0, z0 - 0.006], [x1 - 0.045, my0, z0 - 0.006], [x1 - 0.045, my1, z0 - 0.006], [x0 + 0.045, my1, z0 - 0.006]], [1, 0.8, 2]);
      c.addMirrored('trim', mouth.geometry(), { code: TrimCode.MATTE });
      for (let k = 0; k < 4; k++) {
        const xv = x0 + 0.1 + k * 0.085;
        const vane = new Facets();
        vane.solid(
          [[xv - 0.012, my0 + 0.012, z0 - 0.007], [xv + 0.012, my0 + 0.012, z0 - 0.007], [xv + 0.012, my1 - 0.012, z0 - 0.007], [xv - 0.012, my1 - 0.012, z0 - 0.007]],
          [[xv - 0.012, my0 + 0.012, z0 - 0.02], [xv + 0.012, my0 + 0.012, z0 - 0.02], [xv + 0.012, my1 - 0.012, z0 - 0.02], [xv - 0.012, my1 - 0.012, z0 - 0.02]],
          false, true,
        );
        c.addMirrored('emissive', vane.geometry(), { code: EmissiveCode.RAMP, aux: [0.3, 3.2] });
      }
    }

    // ───────── rig parts (10 morph parts) ─────────
    // canard panels hinge on the flank line (their rest pose lies flat on the foredeck beside the canopy)
    const hz0 = -2.3, hz1 = -0.7;
    const hx0 = secAt(hz0).gx - 0.09, hx1 = secAt(hz1).gx - 0.09;
    const hy0 = deckY(hx0, hz0) + 0.02, hy1 = deckY(hx1, hz1) + 0.02;
    const hinge: P3 = [hx0, hy0, hz0];
    const hv: P3 = [hx1 - hx0, hy1 - hy0, hz1 - hz0];
    const hl = Math.hypot(hv[0], hv[1], hv[2]);
    const fin = c.pair({
      name: 'fin', pivot: hinge, axis: [hv[0] / hl, hv[1] / hl, hv[2] / hl], angle: -2.4, window: [0.0, 0.48], ease: 'out',
    });
    const petalTop = c.part({ name: 'petalTop', pivot: [0, YN + AB, Z_H], axis: [1, 0, 0], angle: -1.15, window: [0.18, 0.7], ease: 'smooth' });
    const petalOut = c.pair({ name: 'petalOut', pivot: [XN + AB, YN, Z_H], axis: [0, 1, 0], angle: 1.15, window: [0.24, 0.76], ease: 'smooth' });
    const petalIn = c.pair({ name: 'petalIn', pivot: [XN - AB, YN, Z_H], axis: [0, 1, 0], angle: -0.55, window: [0.28, 0.8], ease: 'smooth' });
    const petalBot = c.part({ name: 'petalBot', pivot: [0, YN - AB, Z_H], axis: [1, 0, 0], angle: 0.8, window: [0.32, 0.84], ease: 'smooth' });
    const collar = c.pair({ name: 'collar', pivot: [XN, YN, Z_EXIT], slide: [0, 0, COLLAR_SLIDE], window: [0.52, 1.0], ease: 'out' });

    // ───────── canard fin panels (on the fin pair) ─────────
    {
      const outline: [number, number][] = [[hx0, hz0], [hx1, hz1], [0.62, -0.42], [0.58, -1.8]];
      const pts = (lift: number): P3[] => outline.map(([x, z]) => [x, deckY(x, z) + lift, z] as P3);
      const bot = pts(0.016);
      const topP = pts(0.016 + 0.045);
      const cxm = outline.reduce((s, p) => s + p[0], 0) / outline.length;
      const czm = outline.reduce((s, p) => s + p[1], 0) / outline.length;
      const shrink = (p: P3): P3 => [p[0] + (cxm - p[0]) * 0.07, p[1], p[2] + (czm - p[2]) * 0.07];
      const slab = new Facets();
      slab.solid(bot, topP.map(shrink), true, true);
      c.addPair('paint', slab.geometry(), fin, { code: PaintCode.LIVERY });
      // glowing leading / trailing edge lines + hinge barrel
      const edge = (a: P3, b: P3, r: number, code: number): void => {
        c.addPair('emissive', tube({ path: [a, b], radius: r, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), fin, { code, aux: [0.25, 4.0] });
      };
      const t = topP.map(shrink).map((p) => [p[0], p[1] + 0.006, p[2]] as P3);
      edge(t[3], t[2], 0.011, EmissiveCode.RAMP);
      edge(t[0], t[3], 0.011, EmissiveCode.RAMP);
      edge(t[1], t[2], 0.011, EmissiveCode.RAMP);
      c.addPair('trim', tube({ path: [[hx0, hy0 + 0.03, hz0 + 0.02], [hx1, hy1 + 0.03, hz1 - 0.02]], radius: 0.03, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), fin, { code: TrimCode.GUNMETAL });
      // dark recess left behind on the deck when the panel lifts (with a glowing outline)
      const pocket = new Facets();
      const pk = pts(0.006).map((p): P3 => [p[0] + (cxm - p[0]) * -0.03, p[1], p[2] + (czm - p[2]) * -0.03]);
      pocket.poly(pk, [pk[0][0], pk[0][1] - 1, pk[0][2]]);
      c.addMirrored('trim', pocket.geometry(), { code: TrimCode.MATTE });
    }

    // ───────── stern: housings, bells, petals ─────────
    // static parts (ROOT): barrel + chamfered-square flange + inner liner
    for (const sx of [1, -1] as const) {
      const cxn = sx * XN;
      const barrel = lathe({
        profile: [[3.95, 0.335], [4.1, 0.335], [4.13, 0.355, true], [4.2, 0.355, true], [4.23, 0.335, true], [Z_FL0, 0.335]],
        segs: c.seg(20, 14), center: [cxn, YN, 0],
      });
      c.add('trim', barrel, { code: TrimCode.GUNMETAL });
      const liner = lathe({ profile: [[3.96, 0.31], [Z_H, 0.31]], segs: c.seg(20, 14), center: [cxn, YN, 0], flip: true });
      c.add('trim', liner, { code: TrimCode.MATTE });
      // flange
      const N = 16;
      const poly2 = chamferSquare(0.405, 0.1);
      const loop = (rIn: number, z: number): { o: P3[]; i: P3[] } => {
        const o: P3[] = [];
        const i: P3[] = [];
        for (let j = 0; j < N; j++) {
          const a = (2 * Math.PI * j) / N;
          const cs = Math.cos(a), sn = Math.sin(a);
          const d = rayPoly(poly2, cs, sn);
          o.push([cxn + cs * d, YN + sn * d, z]);
          i.push([cxn + cs * rIn, YN + sn * rIn, z]);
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

    // bells (collar parts): shell + plasma ring + plume
    for (const sx of [1, -1] as const) {
      const part: PartId = sx > 0 ? collar.R : collar.L;
      nozzleBell(c, { at: [sx * XN, YN, Z_EXIT], radius: BELL_R, length: BELL_L, part, plumeLength: 6.2, rings: 2, shock: 6, code: TrimCode.GUNMETAL });
      c.add('emissive', torusZ(BELL_R * 0.99, 0.013, 6, c.seg(24, 16), { pos: [sx * XN, YN, Z_EXIT + 0.008] }), { part, code: EmissiveCode.RAMP, aux: [0.8, 5.0] });
      c.add('emissive', torusZ(BELL_R * 0.55, 0.012, 6, c.seg(20, 14), { pos: [sx * XN, YN, Z_EXIT - 0.1] }), { part, code: EmissiveCode.HOT });
    }

    // petals (+ glowing edges), starboard authored then mirrored
    const addPetal = (role: Role, partR: PartId, partL: PartId | null): void => {
      const g = petalGeometry(role, c);
      const add = (grp: 'paint' | 'emissive' | 'trim', geo: ReturnType<Facets['geometry']>, opts: { code: number; aux?: readonly [number, number] }): void => {
        if (partL !== null) c.addPair(grp, geo, { R: partR, L: partL }, opts);
        else c.addMirrored(grp, geo, { ...opts, part: partR });
      };
      add('paint', g.body, { code: PaintCode.SECONDARY });
      add('emissive', g.glow, { code: EmissiveCode.RAMP, aux: [0.15, 3.6] });
      for (const e of g.edges) add('emissive', e, { code: EmissiveCode.RAMP, aux: [0.35, 5.2] });
      // hinge barrel along the base edge
      const rot = ROLE_ROT[role];
      const hb = tube({ path: [[-AB * 0.92, AB + 0.012, 0.0], [AB * 0.92, AB + 0.012, 0.0]], radius: 0.022, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true });
      xf(hb, { rot: [0, 0, rot], pos: [XN, YN, Z_H] });
      add('trim', hb, { code: TrimCode.TITANIUM });
    };
    addPetal('top', petalTop, null);
    addPetal('bottom', petalBot, null);
    addPetal('outer', petalOut.R, petalOut.L);
    addPetal('inner', petalIn.R, petalIn.L);

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.1, Z_TRANSOM]);
    c.chines([-0.8, 0.02, -1.9], [0.8, 0.02, -1.9]);
    c.cockpit([0, cabin.baseY + 0.85, -3.1]);
    void Z_BOW;
    void mirrorPts;
  },
};
