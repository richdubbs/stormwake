/**
 * 02 IRONCLAD MK-IV: heavy armoured intercept cutter ("the heaviest thing on the water").
 * Morph (spec): bow plates slide forward and lock into an illuminated Aegis Wedge Ram; twin dorsal turbine pods
 * rise from the rear deck.
 *
 * Construction: slab-sided lofted hull with a rolled gunwale and a flared armour belt, a faceted armoured
 * casemate wrapping a recessed bubble canopy, a stern block with twin large nozzles, a four-plate telescoping
 * Aegis ram (nested faceted wedge lofts, each parented to the one behind it so the plates slide out in sequence)
 * and two turbine pods that rise on chrome rods from deck wells whose armoured leaves fold upright.
 *
 * Morph choreography (10 morph parts + 2 spin-only fan parts, identical for rival and hero):
 *   ramD 0.00-0.30   ramC 0.12-0.42   ramB 0.24-0.54   ramA 0.36-0.66   (plates telescope out, tip locks last)
 *   leafI/leafO 0.46-0.72 (pairs: the well leaves fold up to armour walls)
 *   pod 0.62-1.00 (pair: turbine pods rise on hydraulic rods; their fans spin)
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, fan, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullPath, type HullLoftOpts } from '../kit/hull';
import { fuselage, lathe, plate, torusZ, tube } from '../kit/shapes';
import type { V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import {
  bevelPanel, boltLine, bolts, knotsFromFn, loftCreased as hullLoft, orientedGrid, quadSurface, roundRectPath, zFn,
  type BoltSite, type Surface,
} from './ironclad.kit';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

export const ironcladCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const W = c.B / 3.0; // beam scale (spec beam 3.0)
    const hero = c.hero; void hero;

    // ═════════════════════════════ main hull ═════════════════════════════
    const HZ0 = -2.7;
    const HLEN = 7.2; // hull body runs z -2.7 .. +4.5; the bow plates make up the rest of the 9 m
    const yDeckF = zFn([[-2.7, 0.84], [-1.8, 0.82], [-0.8, 0.78], [0.5, 0.76], [2.0, 0.74], [3.5, 0.74], [4.1, 0.80], [4.5, 0.92]]);
    const crownF = zFn([[-2.7, 0.02], [1.0, 0.02], [1.6, 0.0], [4.5, 0.0]]);
    const hwF = zFn([[-2.7, 1.0], [-2.0, 1.2], [-1.2, 1.38], [-0.4, 1.49], [0.5, 1.5], [3.7, 1.5], [4.2, 1.46], [4.5, 1.34]]);
    const hwr = (z: number): number => hwF(z) * W;
    const kz = (fn: (z: number) => number): ReturnType<typeof knotsFromFn> => knotsFromFn(fn, HZ0, HLEN, 0.3);

    const hull: HullLoftOpts = {
      length: HLEN,
      z0: HZ0,
      stations: c.seg(40, 30),
      spans: [2, 1, 1, 1, 1, 1],
      capBow: true,
      capStern: true,
      points: [
        { x: 0, y: kz((z) => yDeckF(z) + crownF(z)) }, // 0 deck centreline
        { x: kz((z) => hwr(z) - 0.26), y: kz(yDeckF), sharp: true }, // 1 deck edge
        { x: kz((z) => hwr(z) - 0.06), y: 0.66, sharp: true }, // 2 gunwale (rolled bevel meets belt)
        { x: kz(hwr), y: 0.14, sharp: true }, // 3 armour belt ridge
        { x: kz((z) => hwr(z) - 0.12), y: -0.12, sharp: true }, // 4 chine
        { x: kz((z) => hwr(z) * 0.7), y: -0.34, sharp: true }, // 5 lower chine
        { x: 0, y: -0.56, sharp: true }, // 6 keel
      ],
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });
    const hts = (n: number, a = 0.03, b = 0.98): number[] => Array.from({ length: n }, (_, i) => a + (i / (n - 1)) * (b - a));

    // rolled gunwale rail + belt ridge fender in brushed titanium
    for (const s of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 2, s, hts(c.seg(20, 14)), [0.0, 0.012, 0]), radius: 0.032, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.TITANIUM });
      c.add('trim', tube({ path: hullPath(hull, 3, s, hts(c.seg(20, 14), 0.1, 0.97), [0.0, 0.0, 0]), radius: 0.04, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.GUNMETAL });
    }

    // ═════════════════════════════ casemate (armoured citadel with a recessed cockpit trough) ═════════════════════════════
    const CZ0 = -1.95;
    const CLEN = 3.45;
    const roofF = zFn([[-1.95, 0.80], [-1.35, 1.10], [1.15, 1.10], [1.5, 0.86]]);
    const floorF = zFn([[-1.95, 0.80], [-1.4, 1.10], [-1.2, 1.10], [-1.05, 0.90], [0.95, 0.90], [1.12, 1.10], [1.5, 0.86]]);
    const c1x = zFn([[-1.95, 0.30], [-1.3, 0.44], [1.2, 0.44], [1.5, 0.36]]);
    const c2x = zFn([[-1.95, 0.42], [-1.3, 0.62], [1.2, 0.62], [1.5, 0.52]]);
    const c3x = zFn([[-1.95, 0.55], [-1.3, 0.82], [-0.5, 0.95], [0.8, 0.99], [1.5, 0.80]]);
    const kc = (fn: (z: number) => number): ReturnType<typeof knotsFromFn> => knotsFromFn(fn, CZ0, CLEN, 0.25);
    const casemate: HullLoftOpts = {
      length: CLEN,
      z0: CZ0,
      stations: c.seg(26, 20),
      spans: [1, 1, 1, 1, 1],
      capBow: true,
      capStern: true,
      points: [
        { x: 0, y: kc(floorF) },
        { x: kc((z) => c1x(z) * W), y: kc(floorF), sharp: true },
        { x: kc((z) => c2x(z) * W), y: kc(roofF), sharp: true },
        { x: kc((z) => c3x(z) * W), y: kc((z) => roofF(z) - 0.04), sharp: true },
        { x: kc((z) => c3x(z) * W + 0.24), y: 0.64, sharp: true },
        { x: 0, y: 0.58, sharp: true },
      ],
    };
    c.add('paint', hullLoft(casemate), { code: PaintCode.LIVERY });

    // canopy: smoked glass bubble tucked into the trough, heavy titanium coaming
    const cz = -0.05;
    canopy(c, { at: [0, 0.9, cz], length: 1.96, width: 0.96 * W, height: 0.5, rake: 0.55, frameCode: TrimCode.TITANIUM });

    // ═════════════════════════════ rig ═════════════════════════════
    const cum = [0.45, 1.15, 2.0, 2.95]; // cumulative plate travel D, C, B, A
    const ramD = c.part({ name: 'ramD', pivot: [0, 0.3, -3.1], slide: [0, 0, -0.45], window: [0.0, 0.3], ease: 'out' });
    const ramC = c.part({ name: 'ramC', parent: ramD, pivot: [0, 0.3, -3.6], slide: [0, 0, -0.7], window: [0.12, 0.42], ease: 'out' });
    const ramB = c.part({ name: 'ramB', parent: ramC, pivot: [0, 0.3, -4.05], slide: [0, 0, -0.85], window: [0.24, 0.54], ease: 'out' });
    const ramA = c.part({ name: 'ramA', parent: ramB, pivot: [0, 0.3, -4.5], slide: [0, 0, -0.95], window: [0.36, 0.66], ease: 'out' });
    const PODX = 0.77;
    const PODZ = 2.5;
    const POD_Y0 = 0.34;
    const RISE = 1.35;
    const leafI = c.pair({ name: 'leafI', pivot: [0.32, 0.81, PODZ], axis: [0, 0, 1], angle: 1.5, window: [0.46, 0.72], ease: 'out' });
    const leafO = c.pair({ name: 'leafO', pivot: [1.22, 0.81, PODZ], axis: [0, 0, 1], angle: -1.5, window: [0.46, 0.72], ease: 'out' });
    const pod = c.pair({ name: 'pod', pivot: [PODX, POD_Y0, PODZ], slide: [0, RISE, 0], window: [0.62, 1.0], ease: 'out' });
    const fanP = c.pair({
      name: 'fan', parentPair: pod, pivot: [PODX, POD_Y0, PODZ - 0.55], spin: { axis: [0, 0, 1], rate: 64 },
    });

    // ═════════════════════════════ telescoping Aegis ram (4 nested faceted wedges) ═════════════════════════════
    const ZB = -2.7; // hull face
    const ramParts = [ramD, ramC, ramB, ramA];
    const stowFront = [-3.15, -3.6, -4.05, -4.5];
    const plateLen = [1.2, 1.55, 1.7, 1.8];
    const delta = [0.0, 0.04, 0.08, 0.12];
    const uOf = (zd: number): number => clamp((ZB - zd) / 4.7, -0.3, 1.0);
    const ramLoftOpts: HullLoftOpts[] = [];
    for (let k = 0; k < 4; k++) {
      const zf = stowFront[k];
      const L_k = plateLen[k];
      const sc = 1 - delta[k];
      const hwE = (zr: number): number => (0.88 - 0.52 * uOf(zr - cum[k])) * sc * W;
      const topE = (zr: number): number => 0.76 - 0.26 * uOf(zr - cum[k]);
      // nose chamfer: the last 0.1 m before the front face is rolled in
      const nose = (zr: number): number => clamp((zr - zf) / 0.12, 0, 1);
      const hwN = (zr: number): number => hwE(zr) * (0.9 + 0.1 * Math.sqrt(nose(zr)));
      const topN = (zr: number): number => topE(zr) - 0.05 * (1 - Math.sqrt(nose(zr)));
      const zs = [0, 0.04, 0.09, 0.14, 0.3, 0.5, 0.7, 0.85, 1].map((f) => f * L_k);
      const kn = (fn: (z: number) => number): [number, number][] => zs.map((d) => [d / L_k, fn(zf + d)] as [number, number]);
      const opts: HullLoftOpts = {
        length: L_k,
        z0: zf,
        stations: c.seg(10, 8),
        stationsT: zs.map((d) => d / L_k),
        spans: [2, 1, 1, 1],
        capBow: true,
        capStern: true,
        points: [
          { x: 0, y: kn((z) => topN(z) + 0.03) },
          { x: kn((z) => hwN(z) * 0.56), y: kn(topN), sharp: true },
          { x: kn(hwN), y: kn((z) => topN(z) - 0.2), sharp: true },
          { x: kn((z) => hwN(z) * 0.96), y: 0.06, sharp: true },
          { x: 0, y: -0.28, sharp: true },
        ],
      };
      ramLoftOpts.push(opts);
      const part = ramParts[k];
      c.add('paint', hullLoft(opts), { part, code: PaintCode.PRIMARY });

      // slide tracks: twin rails on the top facets
      const rt = hts(c.seg(5, 4), 0.06, 0.96);
      for (const s of [1, -1] as const) {
        const pts = rt.map((t) => {
          const z = zf + t * L_k;
          return [s * hwN(z) * 0.3, topN(z) + 0.03 - 0.012 * 0.3 / 0.56 + 0.012, z] as V3;
        });
        c.add('trim', tube({ path: pts, radius: 0.02, radial: c.seg(6, 5), along: 1 }), { part, code: TrimCode.TITANIUM });
        // glowing shoulder conduit
        const gp = hullPath(opts, 1, s, hts(c.seg(5, 4), 0.1, 0.9), [0, 0.012, 0]);
        c.add('emissive', tube({ path: gp, radius: 0.016, radial: c.seg(6, 5), along: 1 }), { part, code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
      }
      // rolled lip around the front face
      const ring: V3[] = [];
      for (const kk of [3, 2, 1]) ring.push(hullPath(opts, kk, -1, [0.0], [0, 0, 0.0])[0]);
      ring.push(hullPath(opts, 0, 1, [0.0])[0]);
      for (const kk of [1, 2, 3]) ring.push(hullPath(opts, kk, 1, [0.0], [0, 0, 0.0])[0]);
      c.add('trim', tube({ path: ring, radius: 0.026, radial: c.seg(8, 6), along: c.seg(3, 2) }), { part, code: TrimCode.TITANIUM });
    }

    // ═════════════════════════════ stern: armoured transom, twin large nozzles, boost LED ═════════════════════════════
    const ZS = 4.5;
    const nx = 0.74 * W;
    const ny = 0.24;
    for (const s of [1, -1] as const) {
      nozzleBell(c, { at: [s * nx, ny, ZS + 0.4], radius: 0.36, length: 0.7, plumeLength: 6.5, shock: 6 });
      // armoured collar flange around each nozzle where it leaves the transom
      c.add('trim', torusZ(0.43, 0.045, 8, c.seg(24, 18), { pos: [s * nx, ny, ZS + 0.05] }), { code: TrimCode.GUNMETAL });
    }
    const tr: Surface = quadSurface([-1.2 * W, 0.18, ZS], [1.2 * W, 0.18, ZS], [-1.2 * W, 0.86, ZS], [1.2 * W, 0.86, ZS]);
    c.add('trim', bevelPanel(tr, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.05, bevel: 0.05, out: [0, 0, 1], nu: 2, nv: 1 }), { code: TrimCode.TITANIUM });
    ledBar(c, { at: [0, 0.74, ZS + 0.065], width: 1.6 * W, height: 0.07, curve: 0.02 });

    // ═════════════════════════════ turbine pods + deck wells ═════════════════════════════
    for (const s of [1, -1] as const) {
      const sx = s;
      const podPart = s > 0 ? pod.R : pod.L;
      const px = s * PODX * W;
      const place = (g: ReturnType<typeof lathe>): ReturnType<typeof lathe> => xf(g, { pos: [px, POD_Y0, PODZ] });
      const R0 = 0.36;
      // shell (cowl)
      c.add('paint', place(lathe({
        profile: [[-0.86, 0.33], [-0.8, 0.355, true], [-0.5, 0.365], [-0.2, R0], [0.3, R0], [0.62, 0.33], [0.8, 0.27]],
        segs: c.seg(20, 14), capEnd: false,
      })), { part: podPart, code: PaintCode.PRIMARY });
      // intake lip + inner liner
      c.add('trim', xf(torusZ(0.335, 0.045, 8, c.seg(24, 16)), { pos: [px, POD_Y0, PODZ - 0.86] }), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', place(lathe({ profile: [[-0.86, 0.3], [-0.5, 0.285], [-0.2, 0.27]], segs: c.seg(18, 12), flip: true })), { part: podPart, code: TrimCode.MATTE });
      const back = orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.28]) for (let j = 0; j < 18; j++) { const a = (j / 18) * Math.PI * 2; P.push(px + Math.cos(a) * r, POD_Y0 + Math.sin(a) * r, PODZ - 0.2); } return P; })(),
        2, 18, [0, 0, -1], { closedCols: true },
      );
      c.add('trim', back, { part: podPart, code: TrimCode.MATTE });
      c.add('emissive', xf(torusZ(0.3, 0.012, 6, c.seg(26, 18)), { pos: [px, POD_Y0, PODZ - 0.8] }), { part: podPart, code: EmissiveCode.RAMP, aux: [0.3, 4.5] });
      // armour bands
      for (const dz of [-0.35, 0.1, 0.5]) {
        c.add('trim', xf(torusZ(R0 + 0.004, 0.022, 6, c.seg(22, 14)), { pos: [px, POD_Y0, PODZ + dz] }), { part: podPart, code: dz === 0.1 ? TrimCode.HAZARD : TrimCode.TITANIUM });
      }
      // exhaust cone
      c.add('trim', place(lathe({ profile: [[0.55, 0.335], [0.72, 0.31], [0.84, 0.28], [0.9, 0.265, true], [0.915, 0.24, true]], segs: c.seg(18, 12), capEnd: false })), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', place(lathe({ profile: [[0.915, 0.24], [0.8, 0.2], [0.62, 0.14]], segs: c.seg(16, 10), flip: true })), { part: podPart, code: TrimCode.WARM_STEEL });
      c.add('emissive', xf(orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.14]) for (let j = 0; j < 14; j++) { const a = (j / 14) * Math.PI * 2; P.push(Math.cos(a) * r, Math.sin(a) * r, 0); } return P; })(),
        2, 14, [0, 0, 1], { closedCols: true },
      ), { pos: [px, POD_Y0, PODZ + 0.62] }), { part: podPart, code: EmissiveCode.HOT });
      // conduits along the cowl
      for (const a of [0.9, 2.2]) {
        const path: V3[] = [-0.5, -0.1, 0.3, 0.6].map((dz) => [px + Math.cos(a) * s * (R0 + 0.004), POD_Y0 + Math.sin(a) * (R0 + 0.004), PODZ + dz]);
        conduit(c, path, 0.012, podPart);
      }
      // saddle + hydraulic rods
      c.add('trim', fuselage({
        stations: [{ z: PODZ - 0.6, cx: px, cy: POD_Y0 - 0.36, rx: 0.12, rt: 0.05, rb: 0.07, n: 3 }, { z: PODZ - 0.3, cx: px, cy: POD_Y0 - 0.36, rx: 0.26, rt: 0.06, rb: 0.1, n: 3 }, { z: PODZ + 0.3, cx: px, cy: POD_Y0 - 0.36, rx: 0.26, rt: 0.06, rb: 0.1, n: 3 }, { z: PODZ + 0.6, cx: px, cy: POD_Y0 - 0.36, rx: 0.12, rt: 0.05, rb: 0.07, n: 3 }],
        around: c.seg(12, 8), capStart: true, capEnd: true,
      }), { part: podPart, code: TrimCode.GUNMETAL });
      for (const dz of [-0.4, 0.4]) {
        c.add('trim', tube({ path: [[px, -0.81, PODZ + dz], [px, POD_Y0 - 0.4, PODZ + dz]], radius: 0.042, radial: c.seg(10, 8), along: 1, capStart: true, capEnd: true }), { part: podPart, code: TrimCode.CHROME });
        // guide boot flush with the deck
        c.add('trim', lathe({ profile: [[0, 0.1], [0.03, 0.085], [0.03, 0.05]], segs: c.seg(14, 10), capEnd: false, center: [px, 0.74, PODZ + dz], sx: 1, sy: 1 }), { code: TrimCode.GUNMETAL });
      }
      // fan on its own spin part
      const fp = s > 0 ? fanP.R : fanP.L;
      fan(c, { at: [px, POD_Y0, PODZ - 0.55], radius: 0.27, hubRadius: 0.07, part: fp, glowTips: true });
      void sx;
    }

    // ═════════════════════════════ well leaves (fold up into armour walls) ═════════════════════════════
    const wx0 = 0.32 * W, wxm = PODX * W, wx1 = 1.22 * W;
    const wz0 = 1.6, wz1 = 3.4;
    const LY = 0.81;
    const leafGeo = (xa: number, xb: number): ReturnType<typeof plate> => {
      const ch = 0.07;
      return xf(plate({
        outline: [[xa + ch, wz0], [xb - ch, wz0], [xb, wz0 + ch], [xb, wz1 - ch], [xb - ch, wz1], [xa + ch, wz1], [xa, wz1 - ch], [xa, wz0 + ch]],
        thickness: 0.05, bevel: 0.014,
      }), { pos: [0, LY, 0] });
    };
    c.addPair('trim', leafGeo(wx0 + 0.008, wxm - 0.008), leafI, { code: TrimCode.GUNMETAL });
    c.addPair('trim', leafGeo(wxm + 0.008, wx1), leafO, { code: TrimCode.GUNMETAL });
    const leafDeco = (xa: number, xb: number, hingeX: number, pr: { R: number; L: number }): void => {
      const top = LY + 0.025;
      for (const [za, zb] of [[wz0 + 0.12, wz0 + 0.52], [wz1 - 0.52, wz1 - 0.12]]) {
        const sf = quadSurface([xa + 0.05, top, za], [xb - 0.05, top, za], [xa + 0.05, top, zb], [xb - 0.05, top, zb]);
        c.addPair('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.012, bevel: 0.025, out: [0, 1, 0] }), pr, { code: TrimCode.HAZARD });
      }
      c.addPair('trim', tube({ path: [[hingeX, LY, wz0 + 0.1], [hingeX, LY, wz1 - 0.1]], radius: 0.034, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), pr, { code: TrimCode.TITANIUM });
      const mid = (xa + xb) / 2;
      c.addPair('emissive', tube({ path: [[mid, top + 0.006, wz0 + 0.7], [mid, top + 0.006, wz1 - 0.7]], radius: 0.012, radial: c.seg(6, 5), along: 1, capStart: true, capEnd: true }), pr, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    };
    leafDeco(wx0 + 0.008, wxm - 0.008, wx0, leafI);
    leafDeco(wxm + 0.008, wx1, wx1, leafO);
    // coaming + dark well floor (static)
    for (const s of [1, -1] as const) {
      const cxw = s * PODX * W;
      c.add('trim', tube({ path: roundRectPath(cxw, 0.768, PODZ, (wx1 - wx0) / 2 + 0.045, (wz1 - wz0) / 2 + 0.045, 0.1, c.seg(4, 3)), radius: 0.032, radialB: 0.026, radial: c.seg(8, 6), along: 1 } as Parameters<typeof tube>[0]), { code: TrimCode.TITANIUM });
      c.add('trim', xf(fuselage({
        stations: [{ z: wz0 + 0.02, rx: (wx1 - wx0) / 2, rt: 0.012, rb: 0.012, n: 6 }, { z: wz1 - 0.02, rx: (wx1 - wx0) / 2, rt: 0.012, rb: 0.012, n: 6 }],
        around: 8, capStart: true, capEnd: true,
      }), { pos: [cxw, 0.748, 0] }), { code: TrimCode.MATTE });
    }

    // anchors
    c.sternAnchor([0, 0.1, ZS + 0.05]);
    c.chines([-1.4 * W, 0.0, -1.6], [1.4 * W, 0.0, -1.6]);
    c.cockpit([0, 1.75, -1.5]);
    void bolts; void boltLine; void ellipsoidUnused; void plate; void roundRectPath;
    void (undefined as unknown as BoltSite);
  },
};

const ellipsoidUnused = 0;
