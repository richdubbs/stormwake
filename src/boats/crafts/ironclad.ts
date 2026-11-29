/**
 * 02 IRONCLAD MK-IV: heavy armoured intercept cutter ("the heaviest thing on the water").
 * Morph (spec): bow plates slide forward and lock into an illuminated Aegis Wedge Ram; twin dorsal turbine pods
 * rise from the rear deck.
 *
 * Construction: a knuckled, tumblehome armoured hull (sloped glacis topsides over a vertical belt) with bevelled
 * armour plates, a faceted casemate cradling a recessed bubble canopy, a stern block with twin large nozzles, a
 * four-plate telescoping Aegis ram (nested faceted wedge lofts, each parented to the plate behind it so they slide
 * out in sequence) and two turbine pods that rise on chrome rods from deck wells whose armoured leaves fold upright.
 *
 * Morph choreography (10 morph parts + 2 spin-only fan parts, identical for rival and hero):
 *   ramD 0.00-0.30   ramC 0.12-0.42   ramB 0.24-0.54   ramA 0.36-0.66   (plates telescope out, the tip locks last)
 *   leafI / leafO pairs 0.46-0.72 (well leaves fold up into armour walls)
 *   pod pair 0.62-1.00 (turbine pods rise on hydraulic rods, fans spinning)
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, fan, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullPath, type HullLoftOpts } from '../kit/hull';
import { fuselage, lathe, pillow, plate, torusZ, tube } from '../kit/shapes';
import type { V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import {
  bevelPanel, boltLine, bolts, knotsFromFn, loftCreased as hullLoft, orientedGrid, quadSurface, roundRectPath, zFn,
  type BoltSite, type Surface,
} from './ironclad.kit';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const ironcladCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const W = c.B / 3.0; // beam scale (spec beam 3.0)
    const hero = c.hero;
    /** radial tube segments: cheap on rival, round on hero */
    const rad = (hi: number, lo: number): number => (hero ? hi : lo);

    // helper: a bolt/rivet row (hero: full density, rival: every other one)
    const thin = (sites: BoltSite[]): BoltSite[] => (hero ? sites : sites.filter((_, i) => i % 3 === 1));
    const addBolts = (sites: BoltSite[], r: number, h: number, part = 0, code: number = TrimCode.GUNMETAL): void => {
      const use = thin(sites);
      if (use.length) c.add('trim', bolts(use, r, h, hero ? 6 : 4), { part, code });
    };
    const addBoltsMirrored = (sites: BoltSite[], r: number, h: number, part = 0, code: number = TrimCode.GUNMETAL): void => {
      const use = thin(sites);
      if (use.length) c.addMirrored('trim', bolts(use, r, h, hero ? 6 : 4), { part, code });
    };

    // ═════════════════════════════ main hull ═════════════════════════════
    const HZ0 = -2.7;
    const HLEN = 7.2; // hull body runs z -2.7 .. +4.5; the ram plates make up the rest of the 9 m
    const yDeckF = zFn([[-2.7, 0.98], [-2.0, 0.94], [-1.2, 0.86], [-0.4, 0.8], [0.8, 0.77], [2.0, 0.74], [3.4, 0.74], [3.9, 0.84], [4.5, 1.0]]);
    const crownF = zFn([[-2.7, 0.02], [1.0, 0.02], [1.6, 0.0], [4.5, 0.0]]);
    const hwF = zFn([[-2.7, 0.95], [-2.2, 1.08], [-1.5, 1.28], [-0.7, 1.44], [0.2, 1.5], [3.3, 1.5], [3.9, 1.46], [4.5, 1.3]]);
    const hwr = (z: number): number => hwF(z) * W;
    const DECKW = 0.3; // sloped glacis width between the deck edge and the knuckle
    const KN_Y = 0.42; // knuckle height
    const kz = (fn: (z: number) => number): ReturnType<typeof knotsFromFn> => knotsFromFn(fn, HZ0, HLEN, 0.3);

    const hull: HullLoftOpts = {
      length: HLEN,
      z0: HZ0,
      stations: c.seg(26, 20),
      spans: [2, 1, 1, 1, 1],
      capBow: true,
      capStern: true,
      points: [
        { x: 0, y: kz((z) => yDeckF(z) + crownF(z)) }, // 0 deck centreline
        { x: kz((z) => hwr(z) - DECKW), y: kz(yDeckF), sharp: true }, // 1 deck edge
        { x: kz(hwr), y: KN_Y, sharp: true }, // 2 knuckle (widest point: sloped glacis above, tumblehome belt below)
        { x: kz((z) => hwr(z) - 0.12), y: -0.02, sharp: true }, // 3 chine
        { x: kz((z) => hwr(z) * 0.7), y: -0.32, sharp: true }, // 4 lower chine
        { x: 0, y: -0.56, sharp: true }, // 5 keel
      ],
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });
    const hts = (n: number, a = 0.03, b = 0.98): number[] => Array.from({ length: n }, (_, i) => a + (i / (n - 1)) * (b - a));

    // rolled gunwale rail (deck edge) and belt fender (knuckle) in brushed titanium / gunmetal
    for (const s of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 1, s, hts(c.seg(14, 10)), [0.0, 0.012, 0]), radius: 0.03, radial: rad(8, 5), along: 1 }), { code: TrimCode.TITANIUM });
      c.add('trim', tube({ path: hullPath(hull, 2, s, hts(c.seg(14, 10), 0.08, 0.97), [0.0, 0.0, 0]), radius: 0.042, radial: rad(8, 5), along: 1 }), { code: TrimCode.GUNMETAL });
    }
    // bow receiver: rolled collar around the hull face (upper outline only)
    {
      const ring: V3[] = [];
      for (const kk of [3, 2, 1]) ring.push(hullPath(hull, kk, -1, [0.0], [0, 0, -0.02])[0]);
      ring.push(hullPath(hull, 0, 1, [0.0], [0, 0, -0.02])[0]);
      for (const kk of [1, 2, 3]) ring.push(hullPath(hull, kk, 1, [0.0], [0, 0, -0.02])[0]);
      c.add('trim', tube({ path: ring, radius: 0.045, radial: rad(8, 5), along: c.seg(3, 2) }), { code: TrimCode.GUNMETAL });
    }

    // ── flank armour: bevelled plates on the sloped glacis topsides (clear of the livery race-number badge zone)
    const flank = (z0: number, z1: number): Surface => (u, v) => {
      const z = lerp(z0, z1, u);
      const h = hwr(z);
      return [lerp(h - DECKW, h, v), lerp(yDeckF(z), KN_Y, v), z];
    };
    const plateZ: [number, number][] = [[-2.05, -1.2], [-0.2, 0.75], [0.85, 1.8], [1.9, 2.85], [2.95, 3.9]];
    plateZ.forEach(([za, zb], i) => {
      const sf = flank(za, zb);
      const hz = i === 0 || i === 4;
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.1, v1: 0.9, lift: 0.035, bevel: 0.05, out: [1, 1, 0], nu: 2, nv: 1 }), { code: hz ? TrimCode.HAZARD : i % 2 === 0 ? TrimCode.TITANIUM : TrimCode.GUNMETAL });
      addBoltsMirrored(boltLine(sf, [1, 1, 0], 0.08, 0.92, 0.5, 5, 0.034), 0.018, 0.02);
    });

    // ═════════════════════════════ casemate (armoured citadel with a recessed cockpit trough) ═════════════════════════════
    const CZ0 = -1.95;
    const CLEN = 3.45;
    const roofF = zFn([[-1.95, 0.93], [-1.35, 1.18], [1.15, 1.18], [1.5, 0.92]]);
    const floorF = zFn([[-1.95, 0.93], [-1.4, 1.18], [-1.2, 1.18], [-1.05, 0.96], [0.95, 0.96], [1.12, 1.18], [1.5, 0.92]]);
    const c1x = zFn([[-1.95, 0.3], [-1.3, 0.44], [1.2, 0.44], [1.5, 0.36]]);
    const c2x = zFn([[-1.95, 0.42], [-1.3, 0.62], [1.2, 0.62], [1.5, 0.52]]);
    const c3x = zFn([[-1.95, 0.55], [-1.3, 0.82], [-0.5, 0.95], [0.8, 0.99], [1.5, 0.8]]);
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
        { x: kc((z) => c3x(z) * W + 0.26), y: 0.66, sharp: true },
        { x: 0, y: 0.6, sharp: true },
      ],
    };
    c.add('paint', hullLoft(casemate), { code: PaintCode.LIVERY });

    // canopy: smoked glass bubble tucked into the trough, heavy titanium coaming
    const cz = -0.05;
    canopy(c, { at: [0, 0.96, cz], length: 1.96, width: 0.96 * W, height: 0.5, rake: 0.55, frameCode: TrimCode.TITANIUM });

    // casemate plating: roof plates + cheek plates with bolt rows
    const roofS = (z0: number, z1: number): Surface => (u, v) => {
      const z = lerp(z0, z1, u);
      return [lerp(c2x(z) * W + 0.02, c3x(z) * W - 0.03, v), lerp(roofF(z), roofF(z) - 0.04, v), z];
    };
    for (const [za, zb] of [[-1.0, 0.1], [0.2, 1.05]] as [number, number][]) {
      const sf = roofS(za, zb);
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.03, bevel: 0.04, out: [0, 1, 0] }), { code: TrimCode.TITANIUM });
      addBoltsMirrored(boltLine(sf, [0, 1, 0], 0.1, 0.9, 0.5, 4, 0.03), 0.017, 0.02);
    }
    const cheek = (z0: number, z1: number): Surface => (u, v) => {
      const z = lerp(z0, z1, u);
      return [lerp(c3x(z) * W, c3x(z) * W + 0.26, v), lerp(roofF(z) - 0.04, 0.66, v), z];
    };
    for (const [za, zb, code] of [[-1.15, 0.0, TrimCode.GUNMETAL], [0.1, 1.2, TrimCode.HAZARD]] as [number, number, number][]) {
      const sf = cheek(za, zb);
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.08, v1: 0.55, lift: 0.03, bevel: 0.04, out: [1, 0.4, 0] }), { code });
    }
    // roll hoop (heavy titanium) over the pilot, with feet bedded in the casemate roof
    c.add('trim', tube({
      path: [[-0.64 * W, 1.16, cz + 0.5], [-0.58 * W, 1.38, cz + 0.5], [-0.32 * W, 1.56, cz + 0.5], [0, 1.6, cz + 0.5], [0.32 * W, 1.56, cz + 0.5], [0.58 * W, 1.38, cz + 0.5], [0.64 * W, 1.16, cz + 0.5]],
      radius: 0.038, radial: rad(8, 6), along: c.seg(4, 3),
    }), { code: TrimCode.TITANIUM });

    // ═════════════════════════════ rig ═════════════════════════════
    const cum = [0.4, 1.0, 1.7, 2.4]; // cumulative plate travel D, C, B, A
    const ramD = c.part({ name: 'ramD', pivot: [0, 0.3, -3.1], slide: [0, 0, -0.4], window: [0.0, 0.3], ease: 'out' });
    const ramC = c.part({ name: 'ramC', parent: ramD, pivot: [0, 0.3, -3.6], slide: [0, 0, -0.6], window: [0.12, 0.42], ease: 'out' });
    const ramB = c.part({ name: 'ramB', parent: ramC, pivot: [0, 0.3, -4.05], slide: [0, 0, -0.7], window: [0.24, 0.54], ease: 'out' });
    const ramA = c.part({ name: 'ramA', parent: ramB, pivot: [0, 0.3, -4.5], slide: [0, 0, -0.7], window: [0.36, 0.66], ease: 'out' });
    const PODX = 0.76;
    const PODZ = 2.5;
    const POD_Y0 = 0.34;
    const RISE = 1.3;
    const leafI = c.pair({ name: 'leafI', pivot: [0.32, 0.81, PODZ], axis: [0, 0, 1], angle: 1.5, window: [0.46, 0.72], ease: 'out' });
    const leafO = c.pair({ name: 'leafO', pivot: [1.2, 0.81, PODZ], axis: [0, 0, 1], angle: -1.5, window: [0.46, 0.72], ease: 'out' });
    const pod = c.pair({ name: 'pod', pivot: [PODX, POD_Y0, PODZ], slide: [0, RISE, 0], window: [0.62, 1.0], ease: 'out' });
    const fanP = c.pair({ name: 'fan', parentPair: pod, pivot: [PODX, POD_Y0, PODZ - 0.55], spin: { axis: [0, 0, 1], rate: 64 } });

    // ═════════════════════════════ telescoping Aegis ram (4 nested faceted wedges) ═════════════════════════════
    const ZB = -2.7; // hull face
    const RAM_LEN = 4.2;
    const ramParts = [ramD, ramC, ramB, ramA];
    const stowFront = [-3.15, -3.6, -4.05, -4.5];
    const plateLen = [1.25, 1.5, 1.65, 1.6];
    const stepHw = [0.0, -0.04, -0.08, -0.12]; // each inner plate is 5 cm slimmer: the telescoping collars
    const stepTop = [0.0, -0.035, -0.07, -0.105];
    const glowPeak = [2.8, 3.4, 4.0, 4.5];
    const uOf = (zd: number): number => clamp((ZB - zd) / RAM_LEN, -0.3, 1.0);
    const CREST = 0.13;
    for (let k = 0; k < 4; k++) {
      const zf = stowFront[k];
      const Lk = plateLen[k];
      const hwE = (zr: number): number => (0.78 - 0.4 * uOf(zr - cum[k]) + stepHw[k]) * W;
      const topE = (zr: number): number => 0.82 - 0.3 * uOf(zr - cum[k]) + stepTop[k];
      const nose = (zr: number): number => clamp((zr - zf) / 0.12, 0, 1);
      const hwN = (zr: number): number => hwE(zr) * (0.88 + 0.12 * Math.sqrt(nose(zr)));
      const topN = (zr: number): number => topE(zr) - 0.05 * (1 - Math.sqrt(nose(zr)));
      const zs = [0, 0.04, 0.09, 0.14, 0.3, 0.5, 0.7, 0.85, 1].map((f) => f * Lk);
      const kn = (fn: (z: number) => number): [number, number][] => zs.map((d) => [d / Lk, fn(zf + d)] as [number, number]);
      const opts: HullLoftOpts = {
        length: Lk,
        z0: zf,
        stationsT: zs.map((d) => d / Lk),
        spans: [1, 1, 1, 1],
        capBow: true,
        capStern: true,
        points: [
          { x: 0, y: kn((z) => topN(z) + CREST), sharp: true }, // 0 crest (gable roof)
          { x: kn((z) => hwN(z) * 0.5), y: kn(topN), sharp: true }, // 1 shoulder
          { x: kn(hwN), y: kn((z) => topN(z) - 0.2), sharp: true }, // 2 side edge
          { x: kn((z) => hwN(z) * 0.96), y: 0.06, sharp: true }, // 3 waist
          { x: 0, y: -0.28, sharp: true }, // 4 keel
        ],
      };
      const part = ramParts[k];
      c.add('paint', hullLoft(opts), { part, code: PaintCode.PRIMARY });

      // slide tracks: twin rails on the top facets; glowing crest line + shoulder / side-edge conduits
      const rt = hts(c.seg(4, 3), 0.1, 0.96);
      for (const s of [1, -1] as const) {
        const pts = rt.map((t) => {
          const z = zf + t * Lk;
          return [s * hwN(z) * 0.5 * 0.58, topN(z) + CREST * (1 - 0.58) + 0.016, z] as V3;
        });
        c.add('trim', tube({ path: pts, radius: 0.02, radial: rad(6, 4), along: 1 }), { part, code: TrimCode.TITANIUM });
        for (const line of [1, 2]) {
          const gp = hullPath(opts, line, s, hts(c.seg(4, 3), 0.08, 0.92), [0, 0.012, 0]);
          c.add('emissive', tube({ path: gp, radius: line === 1 ? 0.018 : 0.014, radial: rad(6, 4), along: 1 }), { part, code: EmissiveCode.RAMP, aux: [0.25, glowPeak[k]] });
        }
      }
      c.add('emissive', tube({
        path: hts(c.seg(4, 3), 0.08, 0.92).map((t) => [0, topN(zf + t * Lk) + CREST + 0.012, zf + t * Lk] as V3),
        radius: 0.016, radial: rad(6, 4), along: 1,
      }), { part, code: EmissiveCode.RAMP, aux: [0.25, glowPeak[k]] });
      // hazard chevron plates on the exposed top facets (front 0.45 m of every plate)
      const hzs: Surface = (u, v) => {
        const z = zf + 0.07 + u * 0.32;
        const f = 0.2 + v * 0.62;
        return [f * 0.5 * hwN(z), topN(z) + CREST * (1 - f), z];
      };
      c.addMirrored('trim', bevelPanel(hzs, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.016, bevel: 0.02, out: [0, 1, 0] }), { part, code: TrimCode.HAZARD });
      // bevelled armour plates on the sloped side facets (front 0.45 m is the stowed, visible part)
      const sideS = (za: number, zb: number): Surface => (u, v) => {
        const z = lerp(za, zb, u);
        return [lerp(0.5 * hwN(z), hwN(z), v), lerp(topN(z), topN(z) - 0.2, v), z];
      };
      for (const [da, db, code] of [[0.1, 0.4, TrimCode.TITANIUM], [0.55, 0.55 + Lk * 0.3, TrimCode.GUNMETAL]] as [number, number, number][]) {
        const sf = sideS(zf + da, zf + db);
        c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.14, v1: 0.86, lift: 0.02, bevel: 0.02, out: [1, 0.6, 0] }), { part, code });
        addBoltsMirrored(boltLine(sf, [1, 0.6, 0], 0.15, 0.85, 0.5, 3, 0.02), 0.012, 0.012, part);
      }
      // ram lock flash: the tip plate of the last wedge lights up
      if (k === 3) {
        c.add('emissive', pillow(2 * hwN(zf + 0.14) * 0.62, 0.3, 0.035, 0.5, 3, { pos: [0, 0.3, zf - 0.006] }), { part, code: EmissiveCode.RAMP, aux: [0.12, 5.5] });
      }
      // rolled lip around the front face
      const ring: V3[] = [];
      for (const kk of [3, 2, 1]) ring.push(hullPath(opts, kk, -1, [0.0])[0]);
      ring.push(hullPath(opts, 0, 1, [0.0])[0]);
      for (const kk of [1, 2, 3]) ring.push(hullPath(opts, kk, 1, [0.0])[0]);
      c.add('trim', tube({ path: ring, radius: 0.026, radial: rad(8, 4), along: c.seg(2, 2) }), { part, code: TrimCode.TITANIUM });
    }
    // armoured face plates on the bow bulkhead beside the ram
    for (const [y0, y1, code] of [[0.1, 0.34, TrimCode.HAZARD], [0.38, 0.62, TrimCode.TITANIUM]] as [number, number, number][]) {
      const sf = quadSurface([0.64 * W, y0, ZB], [0.8 * W, y0, ZB], [0.64 * W, y1, ZB], [0.8 * W, y1, ZB]);
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.03, bevel: 0.025, out: [0, 0, -1] }), { code });
    }

    // ═════════════════════════════ stern: armoured transom, twin large nozzles, boost LED ═════════════════════════════
    const ZS = 4.5;
    const nx = 0.74 * W;
    const ny = 0.26;
    const NZ = ZS + 0.45; // nozzle exit plane
    const slab = (x0: number, x1: number, y0: number, y1: number, nu = 1, code: number = TrimCode.TITANIUM): void => {
      const sf = quadSurface([x0 * W, y0, ZS], [x1 * W, y0, ZS], [x0 * W, y1, ZS], [x1 * W, y1, ZS]);
      c.add('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.05, bevel: 0.05, out: [0, 0, 1], nu, nv: 1 }), { code });
    };
    slab(-1.0, 1.0, 0.72, 0.96, 3); // upper transom plate carrying the boost LED
    slab(-0.27, 0.27, 0.1, 0.66, 1, TrimCode.GUNMETAL); // centre plate between the nozzles
    addBolts(boltLine(quadSurface([-1.0 * W, 0.72, ZS + 0.05], [1.0 * W, 0.72, ZS + 0.05], [-1.0 * W, 0.96, ZS + 0.05], [1.0 * W, 0.96, ZS + 0.05]), [0, 0, 1], 0.05, 0.95, 0.12, 10, 0), 0.02, 0.02);
    ledBar(c, { at: [0, 0.84, ZS + 0.065], width: 1.6 * W, height: 0.07, curve: 0.02 });
    for (const s of [1, -1] as const) {
      const x0 = s * nx;
      const place = (g: ReturnType<typeof lathe>): ReturnType<typeof lathe> => xf(g, { pos: [x0, ny, NZ] });
      // bell: outer shroud (seen from the side), rolled lip, deep inner liner and a white-hot throat at the bottom
      c.add('trim', place(lathe({ profile: [[-0.75, 0.31], [-0.55, 0.32], [-0.3, 0.35], [-0.1, 0.395], [0, 0.41]], segs: c.seg(16, 12) })), { code: TrimCode.TITANIUM });
      c.add('trim', xf(torusZ(0.405, 0.04, rad(8, 4), c.seg(18, 12)), { pos: [x0, ny, NZ] }), { code: TrimCode.GUNMETAL });
      c.add('trim', place(lathe({ profile: [[-0.5, 0.24], [-0.38, 0.29], [-0.2, 0.34], [0, 0.375]], segs: c.seg(18, 12), flip: true })), { code: TrimCode.WARM_STEEL });
      c.add('emissive', xf(orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.24]) for (let j = 0; j < 16; j++) { const a = (j / 16) * Math.PI * 2; P.push(Math.cos(a) * r, Math.sin(a) * r, 0); } return P; })(),
        2, 16, [0, 0, 1], { closedCols: true },
      ), { pos: [x0, ny, NZ - 0.49] }), { code: EmissiveCode.HOT });
      c.nozzle({ pos: [x0, ny, NZ], radius: 0.36, length: 6.5, shock: 6 });
      // armoured collar flange where the shroud leaves the transom
      c.add('trim', torusZ(0.44, 0.05, rad(8, 4), c.seg(18, 12), { pos: [x0, ny, ZS + 0.04] }), { code: TrimCode.GUNMETAL });
    }

    // ═════════════════════════════ turbine pods + deck wells ═════════════════════════════
    for (const s of [1, -1] as const) {
      const podPart = s > 0 ? pod.R : pod.L;
      const px = s * PODX * W;
      const place = (g: ReturnType<typeof lathe>): ReturnType<typeof lathe> => xf(g, { pos: [px, POD_Y0, PODZ] });
      const R0 = 0.36;
      c.add('paint', place(lathe({
        profile: [[-0.86, 0.33], [-0.8, 0.355], [-0.5, 0.365], [-0.2, R0], [0.3, R0], [0.62, 0.33], [0.8, 0.27]],
        segs: c.seg(20, 14),
      })), { part: podPart, code: PaintCode.PRIMARY });
      c.add('trim', xf(torusZ(0.335, 0.045, rad(8, 4), c.seg(18, 12)), { pos: [px, POD_Y0, PODZ - 0.86] }), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', place(lathe({ profile: [[-0.86, 0.3], [-0.5, 0.285], [-0.2, 0.27]], segs: c.seg(18, 12), flip: true })), { part: podPart, code: TrimCode.MATTE });
      const back = orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.28]) for (let j = 0; j < 18; j++) { const a = (j / 18) * Math.PI * 2; P.push(px + Math.cos(a) * r, POD_Y0 + Math.sin(a) * r, PODZ - 0.2); } return P; })(),
        2, 18, [0, 0, -1], { closedCols: true },
      );
      c.add('trim', back, { part: podPart, code: TrimCode.MATTE });
      c.add('emissive', xf(torusZ(0.3, 0.012, rad(6, 3), c.seg(26, 14)), { pos: [px, POD_Y0, PODZ - 0.8] }), { part: podPart, code: EmissiveCode.RAMP, aux: [0.3, 4.5] });
      for (const dz of [-0.3, 0.3]) {
        c.add('trim', xf(torusZ(R0 + 0.004, 0.022, rad(6, 3), c.seg(16, 10)), { pos: [px, POD_Y0, PODZ + dz] }), { part: podPart, code: dz > 0 ? TrimCode.HAZARD : TrimCode.TITANIUM });
      }
      c.add('trim', place(lathe({ profile: [[0.55, 0.335], [0.72, 0.31], [0.84, 0.28], [0.9, 0.265]], segs: c.seg(18, 12) })), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', place(lathe({ profile: [[0.9, 0.24], [0.8, 0.2], [0.62, 0.14]], segs: c.seg(16, 10), flip: true })), { part: podPart, code: TrimCode.WARM_STEEL });
      c.add('emissive', xf(orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.13]) for (let j = 0; j < 14; j++) { const a = (j / 14) * Math.PI * 2; P.push(Math.cos(a) * r, Math.sin(a) * r, 0); } return P; })(),
        2, 14, [0, 0, 1], { closedCols: true },
      ), { pos: [px, POD_Y0, PODZ + 0.66] }), { part: podPart, code: EmissiveCode.RAMP, aux: [0.5, 2.4] });
      for (const a of [0.9, 2.2]) {
        const path: V3[] = [-0.5, -0.1, 0.3, 0.6].map((dz) => [px + Math.cos(a) * s * (R0 + 0.004), POD_Y0 + Math.sin(a) * (R0 + 0.004), PODZ + dz]);
        conduit(c, path, 0.012, podPart);
      }
      c.add('trim', fuselage({
        stations: [
          { z: PODZ - 0.6, cx: px, cy: POD_Y0 - 0.36, rx: 0.12, rt: 0.05, rb: 0.07, n: 3 }, { z: PODZ - 0.3, cx: px, cy: POD_Y0 - 0.36, rx: 0.26, rt: 0.06, rb: 0.1, n: 3 },
          { z: PODZ + 0.3, cx: px, cy: POD_Y0 - 0.36, rx: 0.26, rt: 0.06, rb: 0.1, n: 3 }, { z: PODZ + 0.6, cx: px, cy: POD_Y0 - 0.36, rx: 0.12, rt: 0.05, rb: 0.07, n: 3 },
        ],
        around: c.seg(12, 8), capStart: true, capEnd: true,
      }), { part: podPart, code: TrimCode.GUNMETAL });
      for (const dz of [-0.4, 0.4]) {
        c.add('trim', tube({ path: [[px, -0.56, PODZ + dz], [px, POD_Y0 - 0.4, PODZ + dz]], radius: 0.05, radial: rad(10, 8), along: 1, capStart: true, capEnd: true }), { part: podPart, code: TrimCode.CHROME });
        for (const ry of hero ? [-0.36, -0.16] : [-0.26]) {
          c.add('trim', xf(torusZ(0.062, 0.022, rad(6, 4), c.seg(12, 8)), { rot: [Math.PI / 2, 0, 0], pos: [px, ry, PODZ + dz] }), { part: podPart, code: TrimCode.TITANIUM });
        }
        c.add('trim', lathe({ profile: [[0, 0.1], [0.03, 0.085], [0.03, 0.05]], segs: c.seg(14, 10), center: [px, 0.74, PODZ + dz] }), { code: TrimCode.GUNMETAL });
      }
      // longitudinal armour ribs along the cowl
      for (const a of [Math.PI / 2, Math.PI / 2 - 0.62, Math.PI / 2 + 0.62]) {
        const path: V3[] = [-0.45, -0.05, 0.3, 0.52].map((dz) => [px + Math.cos(a) * (R0 + 0.008), POD_Y0 + Math.sin(a) * (R0 + 0.008), PODZ + dz]);
        c.add('trim', tube({ path, radius: 0.016, radial: rad(6, 4), along: 1 }), { part: podPart, code: TrimCode.TITANIUM });
      }
      const fp = s > 0 ? fanP.R : fanP.L;
      c.add('trim', xf(lathe({ profile: [[0.0, 0.07], [-0.06, 0.05], [-0.11, 0.0001]], segs: c.seg(12, 8) }), { pos: [px, POD_Y0, PODZ - 0.55 - 0.02] }), { part: fp, code: TrimCode.TITANIUM });
      fan(c, { at: [px, POD_Y0, PODZ - 0.55], radius: 0.27, hubRadius: 0.07, blades: hero ? 12 : 6, part: fp, glowTips: true });
    }

    // ═════════════════════════════ well leaves (fold up into armour walls) ═════════════════════════════
    const wx0 = 0.32 * W, wxm = PODX * W, wx1 = 1.2 * W;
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
      c.addPair('trim', tube({ path: [[hingeX, LY, wz0 + 0.1], [hingeX, LY, wz1 - 0.1]], radius: 0.034, radial: rad(8, 6), along: 1, capStart: true, capEnd: true }), pr, { code: TrimCode.TITANIUM });
      const mid = (xa + xb) / 2;
      c.addPair('emissive', tube({ path: [[mid, top + 0.006, wz0 + 0.7], [mid, top + 0.006, wz1 - 0.7]], radius: 0.012, radial: rad(6, 4), along: 1, capStart: true, capEnd: true }), pr, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    };
    leafDeco(wx0 + 0.008, wxm - 0.008, wx0, leafI);
    leafDeco(wxm + 0.008, wx1, wx1, leafO);
    for (const s of [1, -1] as const) {
      const cxw = s * PODX * W;
      c.add('trim', tube({ path: roundRectPath(cxw, 0.768, PODZ, (wx1 - wx0) / 2 + 0.045, (wz1 - wz0) / 2 + 0.045, 0.1, c.seg(4, 3)), radius: 0.032, radial: rad(8, 5), along: 1 }), { code: TrimCode.TITANIUM });
      c.add('trim', xf(fuselage({
        stations: [{ z: wz0 + 0.02, rx: (wx1 - wx0) / 2, rt: 0.012, rb: 0.012, n: 6 }, { z: wz1 - 0.02, rx: (wx1 - wx0) / 2, rt: 0.012, rb: 0.012, n: 6 }],
        around: 8, capStart: true, capEnd: true,
      }), { pos: [cxw, 0.748, 0] }), { code: TrimCode.MATTE });
    }

    // hero-only rivet rows: lower belt, casemate cheeks, well leaves
    if (hero) {
      const belt = (z0: number, z1: number): Surface => (u, v) => {
        const z = lerp(z0, z1, u);
        const h = hwr(z);
        return [lerp(h, h - 0.12, v), lerp(KN_Y, -0.02, v), z];
      };
      for (const [za, zb, n] of [[-2.3, -0.7, 8], [-0.2, 4.2, 18]] as [number, number, number][]) {
        c.addMirrored('trim', bolts(boltLine(belt(za, zb), [1, 0, 0], 0, 1, 0.3, n, 0.0), 0.02, 0.016, 6), { code: TrimCode.TITANIUM });
      }
      for (const [za, zb] of [[-1.15, 0.0], [0.1, 1.2]] as [number, number][]) {
        const sf = cheek(za, zb);
        c.addMirrored('trim', bolts(boltLine(sf, [1, 0.4, 0], 0.12, 0.88, 0.3, 5, 0.03), 0.017, 0.015, 6), { code: TrimCode.TITANIUM });
        c.addMirrored('trim', bolts(boltLine(sf, [1, 0.4, 0], 0.12, 0.88, 0.45, 5, 0.03), 0.017, 0.015, 6), { code: TrimCode.TITANIUM });
      }
    }

    // amber beacon lamps on the casemate aft corners
    c.addMirrored('emissive', pillow(0.1, 0.06, 0.1, 0.6, 2, { pos: [0.8 * W, 1.13, 1.12] }), { code: EmissiveCode.STEADY, aux: [1.4, 0] });
    c.addMirrored('trim', pillow(0.16, 0.05, 0.16, 0.6, 2, { pos: [0.8 * W, 1.1, 1.12] }), { code: TrimCode.GUNMETAL });

    // anchors
    c.sternAnchor([0, 0.1, ZS + 0.05]);
    c.chines([-1.15 * W, -0.02, -1.6], [1.15 * W, -0.02, -1.6]);
    c.cockpit([0, 1.9, -1.55]);
  },
};
