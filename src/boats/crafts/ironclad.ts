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
    const HZ0 = -3.3;
    const HLEN = 7.8; // hull body runs z -3.3 .. +4.5; the stowed ram stack adds ~0.9 m ahead of the face
    const yDeckF = zFn([[-3.3, 0.98], [-2.6, 0.95], [-1.8, 0.89], [-0.9, 0.82], [0.0, 0.78], [0.8, 0.76], [2.0, 0.74], [3.4, 0.74], [3.9, 0.84], [4.5, 1.0]]);
    const crownF = zFn([[-3.3, 0.02], [1.0, 0.02], [1.6, 0.0], [4.5, 0.0]]);
    const hwF = zFn([[-3.3, 0.95], [-2.7, 1.08], [-2.0, 1.26], [-1.2, 1.42], [-0.4, 1.49], [0.4, 1.5], [3.3, 1.5], [3.9, 1.46], [4.5, 1.3]]);
    const hwr = (z: number): number => hwF(z) * W;
    const DECKW = 0.3; // sloped glacis width between the deck edge and the knuckle
    const KN_Y = 0.42; // knuckle height
    const kz = (fn: (z: number) => number): ReturnType<typeof knotsFromFn> => knotsFromFn(fn, HZ0, HLEN, 0.3);

    const hull: HullLoftOpts = {
      length: HLEN,
      z0: HZ0,
      stations: c.seg(22, 18),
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
    // bow receiver: a chunky flat-faced bulkhead frame around the ram opening (upper outline of the hull face)
    {
      const base: V3[] = [];
      for (const kk of [3, 2, 1]) base.push(hullPath(hull, kk, -1, [0.0])[0]);
      base.push(hullPath(hull, 0, 1, [0.0])[0]);
      for (const kk of [1, 2, 3]) base.push(hullPath(hull, kk, 1, [0.0])[0]);
      const cy = 0.42;
      const ringAt = (sc: number, dz: number): number[] => base.flatMap((q) => [q[0] * sc, cy + (q[1] - cy) * sc, HZ0 + dz]);
      const O = ringAt(1.0, 0.12), M = ringAt(1.0, -0.12), I = ringAt(0.88, -0.12);
      const n = base.length;
      const strip = (A: number[], B: number[], hint: V3): ReturnType<typeof bevelPanel> => {
        const P: number[] = [];
        for (let i = 0; i < n; i++) P.push(A[i * 3], A[i * 3 + 1], A[i * 3 + 2], B[i * 3], B[i * 3 + 1], B[i * 3 + 2]);
        return orientedGrid(P, n, 2, hint);
      };
      c.add('trim', strip(O, M, [0, 1, 0]), { code: TrimCode.GUNMETAL }); // skirt
      c.add('trim', strip(M, I, [0, 0, -1]), { code: TrimCode.GUNMETAL }); // flat front face of the frame
      // inner rolled bead on the opening edge
      const bead: V3[] = [];
      for (let i = 0; i < n; i++) bead.push([I[i * 3], I[i * 3 + 1], I[i * 3 + 2] - 0.01]);
      c.add('trim', tube({ path: bead, radius: 0.016, radial: rad(6, 4), along: 1 }), { code: TrimCode.TITANIUM });
    }

    // ── flank armour: bevelled plates on the sloped glacis topsides (clear of the livery race-number badge zone)
    const flank = (z0: number, z1: number, skew = 0.16): Surface => (u, v) => {
      const z = lerp(z0, z1, u) + skew * (v - 0.5);
      const h = hwr(z);
      return [lerp(h - DECKW, h, v), lerp(yDeckF(z), KN_Y, v), z];
    };
    const plateZ: [number, number][] = [[-2.35, -1.5], [-0.2, 0.75], [0.85, 1.8], [1.9, 2.85], [2.95, 3.9]];
    plateZ.forEach(([za, zb], i) => {
      const sf = flank(za, zb);
      const hz = i === 0 || i === 4;
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.1, v1: 0.9, lift: 0.032, bevel: 0.06, out: [1, 1, 0], nu: 2, nv: 1 }), { code: hz ? TrimCode.HAZARD : i % 2 === 0 ? TrimCode.TITANIUM : TrimCode.GUNMETAL });
      addBoltsMirrored(boltLine(sf, [1, 1, 0], 0.1, 0.9, 0.5, 5, 0.031), 0.018, 0.02);
    });

    // ── splitter wings: swept spray / debris deflector fins on the bow flanks at the waterline (matte, anhedral, hazard edge)
    {
      const y = 0.23;
      const hA = hwr(-1.9) - 0.06, hB = hwr(-2.95) - 0.06;
      const tilt = <T extends ReturnType<typeof tube>>(g: T): T => {
        xf(g, { pos: [-hB, -y, 0] });
        xf(g, { rot: [0, 0, -0.2] });
        xf(g, { pos: [hB, y, 0] });
        return g;
      };
      const fin = xf(plate({ outline: [[hA, -1.9], [hB, -2.95], [hB + 0.5, -3.34], [hB + 0.26, -2.7]], thickness: 0.07, bevel: 0.025 }), { pos: [0, y, 0] });
      c.addMirrored('trim', tilt(fin), { code: TrimCode.MATTE });
      const edge = quadSurface([hB + 0.04, y + 0.036, -2.99], [hB + 0.47, y + 0.036, -3.31], [hB + 0.1, y + 0.036, -2.86], [hB + 0.5, y + 0.036, -3.12]);
      c.addMirrored('trim', tilt(bevelPanel(edge, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.01, bevel: 0.012, out: [0, 1, 0] })), { code: TrimCode.HAZARD });
      c.addMirrored('emissive', tilt(tube({ path: [[hB + 0.0, y + 0.05, -2.95], [hB + 0.25, y + 0.05, -3.15], [hB + 0.5, y + 0.05, -3.34]], radius: 0.012, radial: rad(5, 3), along: 1 })), { code: EmissiveCode.RAMP, aux: [0.2, 2.2] });
    }

    // ═════════════════════════════ casemate (armoured citadel with a recessed cockpit trough) ═════════════════════════════
    const CZ0 = -1.95;
    const CLEN = 3.45;
    const roofF = zFn([[-1.95, 0.87], [-1.35, 1.18], [1.15, 1.18], [1.5, 0.92]]);
    const floorF = zFn([[-1.95, 0.87], [-1.4, 1.18], [-1.2, 1.18], [-1.05, 0.96], [0.95, 0.96], [1.12, 1.18], [1.5, 0.92]]);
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
      // raked trapezoid: the outer edge is longer than the inner edge, ends cut at an angle
      const z = lerp(z0, z1, u) + 0.2 * (v - 0.5) * (1 - 0.5 * u);
      return [lerp(c2x(z) * W + 0.03, c3x(z) * W - 0.05, v), lerp(roofF(z), roofF(z) - 0.04, v), z];
    };
    for (const [za, zb] of [[-1.0, 0.1], [0.2, 1.05]] as [number, number][]) {
      const sf = roofS(za, zb);
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.022, bevel: 0.075, out: [0, 1, 0], nu: 2 }), { code: TrimCode.GUNMETAL });
      addBoltsMirrored(boltLine(sf, [0, 1, 0], 0.14, 0.86, 0.5, 4, 0.022), 0.017, 0.02);
    }
    const cheek = (z0: number, z1: number): Surface => (u, v) => {
      const z = lerp(z0, z1, u);
      return [lerp(c3x(z) * W, c3x(z) * W + 0.26, v), lerp(roofF(z) - 0.04, 0.66, v), z];
    };
    for (const [za, zb, code] of [[-1.15, 0.0, TrimCode.GUNMETAL], [0.1, 1.2, TrimCode.HAZARD]] as [number, number, number][]) {
      const sf = cheek(za, zb);
      c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.08, v1: 0.55, lift: 0.024, bevel: 0.06, out: [1, 0.4, 0] }), { code });
    }
    // roll hoop (heavy titanium) over the pilot, with feet bedded in the casemate roof
    c.add('trim', tube({
      path: [[-0.64 * W, 1.16, cz + 0.5], [-0.58 * W, 1.38, cz + 0.5], [-0.32 * W, 1.56, cz + 0.5], [0, 1.6, cz + 0.5], [0.32 * W, 1.56, cz + 0.5], [0.58 * W, 1.38, cz + 0.5], [0.64 * W, 1.16, cz + 0.5]],
      radius: 0.038, radial: rad(8, 5), along: c.seg(4, 2),
    }), { code: TrimCode.TITANIUM });

    // ═════════════════════════════ rig ═════════════════════════════
    // Telescoping ram: D (outermost) .. A (the knife-edge tip plate, parked INSIDE B when stowed so the stowed prow is a blunt stack).
    const cum = [0.7, 1.4, 2.2, 3.55]; // cumulative plate travel D, C, B, A
    const ramD = c.part({ name: 'ramD', pivot: [0, 0.3, -3.6], slide: [0, 0, -0.7], window: [0.0, 0.3], ease: 'out' });
    const ramC = c.part({ name: 'ramC', parent: ramD, pivot: [0, 0.3, -3.9], slide: [0, 0, -0.7], window: [0.12, 0.42], ease: 'out' });
    const ramB = c.part({ name: 'ramB', parent: ramC, pivot: [0, 0.3, -4.2], slide: [0, 0, -0.8], window: [0.24, 0.54], ease: 'out' });
    const ramA = c.part({ name: 'ramA', parent: ramB, pivot: [0, 0.3, -3.95], slide: [0, 0, -1.35], window: [0.34, 0.66], ease: 'out' });
    const PODX = 0.76;
    const PODZ = 2.5;
    const POD_Y0 = 0.34;
    const RISE = 1.15;
    const LY = 0.825; // well leaf mid-plane
    const leafI = c.pair({ name: 'leafI', pivot: [0.32, LY, PODZ], axis: [0, 0, 1], angle: 1.5, window: [0.46, 0.72], ease: 'out' });
    const leafO = c.pair({ name: 'leafO', pivot: [1.2, LY, PODZ], axis: [0, 0, 1], angle: -1.5, window: [0.46, 0.72], ease: 'out' });
    const pod = c.pair({ name: 'pod', pivot: [PODX, POD_Y0, PODZ], slide: [0, RISE, 0], window: [0.62, 1.0], ease: 'out' });
    const fanP = c.pair({ name: 'fan', parentPair: pod, pivot: [PODX, POD_Y0, PODZ - 0.55], spin: { axis: [0, 0, 1], rate: 64 } });

    // ═════════════════════════════ telescoping Aegis ram (4 nested faceted wedges) ═════════════════════════════
    const ZB = HZ0; // hull face
    const RAM_LEN = 4.2; // deployed wedge length ahead of the face
    const ramParts = [ramD, ramC, ramB, ramA];
    const stowFront = [-3.6, -3.9, -4.2, -3.95];
    const plateLen = [1.5, 1.5, 1.6, 1.6];
    const stepHw = [0.0, -0.035, -0.07, -0.105]; // each inner plate is slimmer: the telescoping collars (fades out toward the tip)
    const stepTop = [0.0, -0.03, -0.06, -0.09];
    const glowPeak = [1.8, 2.1, 2.5, 2.9];
    const uOf = (zd: number): number => clamp((ZB - zd) / RAM_LEN, -0.3, 1.0);
    const CREST = 0.13;
    const VIS = 1.0; // exposed length of a plate when deployed (for panel layout)
    for (let k = 0; k < 4; k++) {
      const zf = stowFront[k];
      const Lk = plateLen[k];
      // plan form: an ogive that narrows to a vertical knife edge at the tip; height drops toward the tip as well
      const hwE = (zr: number): number => {
        const u = uOf(zr - cum[k]);
        return Math.max(0.008, (0.7 * Math.pow(Math.max(0, 1 - u), 0.75) + stepHw[k] * Math.sqrt(Math.max(0, 1 - u))) * W);
      };
      const topE = (zr: number): number => 0.82 - 0.5 * Math.pow(Math.max(0, uOf(zr - cum[k])), 1.15) + stepTop[k] * (1 - uOf(zr - cum[k]));
      const crest = (zr: number): number => CREST * (1 - 0.5 * Math.max(0, uOf(zr - cum[k])));
      const waistY = (zr: number): number => 0.06 + 0.16 * Math.max(0, uOf(zr - cum[k]));
      const keelY = (zr: number): number => -0.28 + 0.3 * Math.max(0, uOf(zr - cum[k]));
      const nose = (zr: number): number => clamp((zr - zf) / 0.1, 0, 1);
      const hwN = (zr: number): number => hwE(zr) * (0.9 + 0.1 * Math.sqrt(nose(zr)));
      const topN = (zr: number): number => topE(zr) - 0.04 * (1 - Math.sqrt(nose(zr)));
      const sideY = (zr: number): number => Math.max(waistY(zr) + 0.07, topN(zr) - 0.2);
      const zs = [0, 0.025, 0.06, 0.1, 0.16, 0.3, 0.5, 0.7, 0.85, 1].map((f) => f * Lk);
      const kn = (fn: (z: number) => number): [number, number][] => zs.map((d) => [d / Lk, fn(zf + d)] as [number, number]);
      const opts: HullLoftOpts = {
        length: Lk,
        z0: zf,
        stationsT: zs.map((d) => d / Lk),
        spans: [1, 1, 1, 1],
        capBow: true,
        capStern: true,
        points: [
          { x: 0, y: kn((z) => topN(z) + crest(z)), sharp: true }, // 0 crest (gable roof)
          { x: kn((z) => hwN(z) * 0.5), y: kn(topN), sharp: true }, // 1 shoulder
          { x: kn(hwN), y: kn(sideY), sharp: true }, // 2 side edge
          { x: kn((z) => hwN(z) * 0.96), y: kn(waistY), sharp: true }, // 3 waist (rises toward the tip)
          { x: 0, y: kn(keelY), sharp: true }, // 4 keel (rises toward the tip: wedge in elevation)
        ],
      };
      const part = ramParts[k];
      if (k === 3) c.add('trim', hullLoft(opts), { part, code: TrimCode.CARBON }); // dark tungsten-carbon tip plate
      else c.add('paint', hullLoft(opts), { part, code: PaintCode.PRIMARY });

      // twin slide rails on the top facets; hairline glow along the crest and shoulders
      const rt = hts(c.seg(4, 3), 0.1, 0.96);
      for (const s of [1, -1] as const) {
        const pts = rt.map((t) => {
          const z = zf + t * Lk;
          return [s * hwN(z) * 0.5 * 0.58, topN(z) + crest(z) * (1 - 0.58) + 0.012, z] as V3;
        });
        c.add('trim', tube({ path: pts, radius: 0.014, radial: rad(6, 4), along: 1 }), { part, code: TrimCode.TITANIUM });
        const gp = hullPath(opts, 1, s, hts(c.seg(4, 3), 0.08, 0.92), [0, 0.008, 0]);
        c.add('emissive', tube({ path: gp, radius: 0.012, radial: rad(5, 3), along: 1 }), { part, code: EmissiveCode.RAMP, aux: [0.25, glowPeak[k]] });
      }
      c.add('emissive', tube({
        path: hts(c.seg(4, 3), 0.08, 0.92).map((t) => [0, topN(zf + t * Lk) + crest(zf + t * Lk) + 0.008, zf + t * Lk] as V3),
        radius: 0.012, radial: rad(5, 3), along: 1,
      }), { part, code: EmissiveCode.RAMP, aux: [0.25, glowPeak[k]] });

      // top facets: hazard chevron plate between crest and rail (front 0.3 m is the stowed, visible part), plain plates behind
      const topS = (za: number, zb: number, f0: number, f1: number): Surface => (u, v) => {
        const z = lerp(za, zb, u);
        const f = lerp(f0, f1, v);
        return [f * 0.5 * hwN(z), topN(z) + crest(z) * (1 - f), z];
      };
      c.addMirrored('trim', bevelPanel(topS(zf + 0.06, zf + 0.28, 0.12, 0.46), { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.014, bevel: 0.018, out: [0, 1, 0] }), { part, code: TrimCode.HAZARD });
      c.addMirrored('trim', bevelPanel(topS(zf + 0.06, zf + 0.28, 0.68, 0.92), { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.014, bevel: 0.018, out: [0, 1, 0] }), { part, code: TrimCode.GUNMETAL });
      c.addMirrored('trim', bevelPanel(topS(zf + 0.4, zf + VIS - 0.08, 0.12, 0.46), { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.014, bevel: 0.022, out: [0, 1, 0] }), { part, code: TrimCode.GUNMETAL });
      if (hero) c.addMirrored('trim', bevelPanel(topS(zf + 0.4, zf + VIS - 0.08, 0.68, 0.92), { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.014, bevel: 0.022, out: [0, 1, 0] }), { part, code: TrimCode.TITANIUM });

      // side planes: broken into bevelled armour plates (HAZARD band at the waterline strip, titanium / gunmetal above)
      const sideS = (za: number, zb: number): Surface => (u, v) => {
        const z = lerp(za, zb, u);
        return [lerp(hwN(z), hwN(z) * 0.96, v), lerp(sideY(z), waistY(z), v), z];
      };
      {
        const sf = sideS(zf + 0.05, zf + VIS - 0.05);
        const sc = k === 3 ? TrimCode.GUNMETAL : TrimCode.TITANIUM;
        c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.06, v1: 0.6, lift: 0.018, bevel: 0.04, out: [1, 0, 0], nu: 3 }), { part, code: k === 3 ? TrimCode.GUNMETAL : TrimCode.GUNMETAL });
        c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.66, v1: 0.72, lift: 0.024, bevel: 0.012, out: [1, 0, 0], nu: 3 }), { part, code: sc });
        c.addMirrored('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0.78, v1: 0.96, lift: 0.016, bevel: 0.02, out: [1, 0, 0], nu: 3 }), { part, code: TrimCode.HAZARD });
        if (hero) addBoltsMirrored(boltLine(sf, [1, 0, 0], 0.04, 0.96, 0.33, 9, 0.018), 0.012, 0.012, part);
        // vertical armour seams across the side plane
        for (const d of [0.34, 0.68]) {
          const zz = zf + d;
          c.addMirrored('trim', tube({ path: [[hwN(zz) * 0.99, sideY(zz), zz], [hwN(zz) * 0.975, waistY(zz), zz]], radius: 0.012, radial: rad(5, 3), along: 1 }), { part, code: TrimCode.TITANIUM });
        }
      }
      if (k === 3) {
        // faceted dark tip: bright leading knife edge
        c.add('emissive', tube({ path: [[0, waistY(zf) + 0.02, zf - 0.004], [0, (waistY(zf) + topN(zf)) / 2, zf - 0.004], [0, topN(zf) + crest(zf) - 0.01, zf - 0.004]], radius: 0.013, radial: rad(6, 4), along: 2 }), { part, code: EmissiveCode.RAMP, aux: [0.15, 3.2] });
      } else {
        // rolled lip around the front face (thin, same tone as the plate: a seam, not a bellows)
        const ring: V3[] = [];
        for (const kk of [3, 2, 1]) ring.push(hullPath(opts, kk, -1, [0.0])[0]);
        ring.push(hullPath(opts, 0, 1, [0.0])[0]);
        for (const kk of [1, 2, 3]) ring.push(hullPath(opts, kk, 1, [0.0])[0]);
        c.add('trim', tube({ path: ring, radius: 0.017, radial: rad(6, 4), along: c.seg(2, 2) }), { part, code: TrimCode.GUNMETAL });
      }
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
        profile: [[-0.86, 0.33], [-0.8, 0.355], [-0.5, 0.365], [-0.2, R0], [0.3, R0], [0.52, 0.345]],
        segs: c.seg(20, 14),
      })), { part: podPart, code: PaintCode.PRIMARY });
      c.add('trim', xf(torusZ(0.335, 0.045, rad(8, 4), c.seg(18, 12)), { pos: [px, POD_Y0, PODZ - 0.86] }), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', place(lathe({ profile: [[-0.86, 0.3], [-0.5, 0.285], [-0.2, 0.27]], segs: c.seg(18, 12), flip: true })), { part: podPart, code: TrimCode.MATTE });
      const back = orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.28]) for (let j = 0; j < 18; j++) { const a = (j / 18) * Math.PI * 2; P.push(px + Math.cos(a) * r, POD_Y0 + Math.sin(a) * r, PODZ - 0.2); } return P; })(),
        2, 18, [0, 0, -1], { closedCols: true },
      );
      c.add('trim', back, { part: podPart, code: TrimCode.MATTE });
      c.add('emissive', xf(torusZ(0.3, 0.012, rad(6, 3), c.seg(18, 12)), { pos: [px, POD_Y0, PODZ - 0.8] }), { part: podPart, code: EmissiveCode.RAMP, aux: [0.3, 4.5] });
      for (const dz of [-0.3, 0.3]) {
        c.add('trim', xf(torusZ(R0 + 0.004, 0.022, rad(6, 3), c.seg(16, 10)), { pos: [px, POD_Y0, PODZ + dz] }), { part: podPart, code: dz > 0 ? TrimCode.HAZARD : TrimCode.TITANIUM });
      }
      // rear sleeve: starts a hair OUTSIDE the cowl (a visible collar step, no coplanar shells), tapers to a rolled lip
      c.add('trim', place(lathe({ profile: [[0.5, 0.355], [0.52, 0.352], [0.64, 0.335], [0.78, 0.305], [0.9, 0.275]], segs: c.seg(20, 14) })), { part: podPart, code: TrimCode.TITANIUM });
      c.add('trim', xf(torusZ(0.26, 0.026, rad(6, 4), c.seg(20, 14)), { pos: [px, POD_Y0, PODZ + 0.9] }), { part: podPart, code: TrimCode.GUNMETAL });
      // exhaust throat: deep dark liner, three glowing rings of rising intensity, small white-hot core
      c.add('trim', place(lathe({ profile: [[0.9, 0.24], [0.8, 0.205], [0.7, 0.16], [0.6, 0.11], [0.55, 0.07]], segs: c.seg(16, 10), flip: true })), { part: podPart, code: TrimCode.WARM_STEEL });
      (hero ? [[0.8, 0.205, 1.0], [0.68, 0.15, 1.8], [0.585, 0.095, 3.2]] : [[0.78, 0.2, 1.2], [0.6, 0.1, 3.0]]).forEach(([dz, r, pk]) => {
        c.add('emissive', xf(torusZ(r, 0.008, rad(4, 3), c.seg(14, 10)), { pos: [px, POD_Y0, PODZ + dz] }), { part: podPart, code: EmissiveCode.RAMP, aux: [0.4, pk] });
      });
      c.add('emissive', xf(orientedGrid(
        (() => { const P: number[] = []; for (const r of [0.0005, 0.06]) for (let j = 0; j < 12; j++) { const a = (j / 12) * Math.PI * 2; P.push(Math.cos(a) * r, Math.sin(a) * r, 0); } return P; })(),
        2, 12, [0, 0, 1], { closedCols: true },
      ), { pos: [px, POD_Y0, PODZ + 0.555] }), { part: podPart, code: EmissiveCode.HOT });
      c.nozzle({ pos: [px, POD_Y0, PODZ + 0.9], part: podPart, radius: 0.15, length: 2.4, shock: 3 });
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
      const PYL = [-0.45, 0, 0.45];
      for (const dz of PYL) {
        // chrome rod (hidden end sits just inside the hull when risen), hydraulic barrel under the saddle, stage collars
        c.add('trim', tube({ path: [[px, -0.43, PODZ + dz], [px, -0.2, PODZ + dz]], radius: 0.06, radial: rad(10, 8), along: 1, capStart: true, capEnd: true }), { part: podPart, code: TrimCode.CHROME });
        c.add('trim', tube({ path: [[px, -0.2, PODZ + dz], [px, -0.02, PODZ + dz]], radius: 0.095, radial: rad(12, 8), along: 1, capStart: true, capEnd: true }), { part: podPart, code: TrimCode.GUNMETAL });
        if (hero) c.add('trim', xf(torusZ(0.098, 0.02, 6, c.seg(14, 9)), { rot: [Math.PI / 2, 0, 0], pos: [px, -0.2, PODZ + dz] }), { part: podPart, code: TrimCode.TITANIUM });
        // flush guide boot on the deck (static)
        c.add('trim', tube({ path: [[px, 0.738, PODZ + dz], [px, 0.772, PODZ + dz]], radius: 0.11, radial: rad(12, 8), along: 1, capEnd: true }), { code: TrimCode.GUNMETAL });
        if (hero) c.add('trim', xf(torusZ(0.11, 0.014, 6, c.seg(16, 9)), { rot: [Math.PI / 2, 0, 0], pos: [px, 0.772, PODZ + dz] }), { code: TrimCode.TITANIUM });
      }
      // stringer through the barrels + X braces between pylons
      c.add('trim', tube({ path: [[px, -0.11, PODZ - 0.5], [px, -0.11, PODZ + 0.5]], radius: 0.035, radial: rad(8, 5), along: 1, capStart: true, capEnd: true }), { part: podPart, code: TrimCode.GUNMETAL });
      for (let i = 0; i < 2; i++) {
        const z0 = PODZ + PYL[i], z1 = PODZ + PYL[i + 1];
        c.add('trim', tube({ path: [[px, -0.2, z0], [px, -0.02, z1]], radius: 0.022, radial: rad(6, 4), along: 1 }), { part: podPart, code: TrimCode.TITANIUM });
        c.add('trim', tube({ path: [[px, -0.02, z0], [px, -0.2, z1]], radius: 0.022, radial: rad(6, 4), along: 1 }), { part: podPart, code: TrimCode.TITANIUM });
      }
      // longitudinal armour ribs along the cowl
      for (const a of [Math.PI / 2, Math.PI / 2 - 0.62, Math.PI / 2 + 0.62]) {
        const path: V3[] = [-0.45, -0.05, 0.3, 0.52].map((dz) => [px + Math.cos(a) * (R0 + 0.008), POD_Y0 + Math.sin(a) * (R0 + 0.008), PODZ + dz]);
        c.add('trim', tube({ path, radius: 0.016, radial: rad(6, 4), along: 1 }), { part: podPart, code: TrimCode.TITANIUM });
      }
      const fp = s > 0 ? fanP.R : fanP.L;
      c.add('trim', xf(lathe({ profile: [[0.0, 0.07], [-0.06, 0.05], [-0.11, 0.0001]], segs: c.seg(12, 8) }), { pos: [px, POD_Y0, PODZ - 0.55 - 0.02] }), { part: fp, code: TrimCode.TITANIUM });
      fan(c, { at: [px, POD_Y0, PODZ - 0.55], radius: 0.27, hubRadius: 0.07, blades: hero ? 12 : 5, part: fp, glowTips: true });
    }

    // ═════════════════════════════ well leaves (fold up into armour walls) ═════════════════════════════
    const wx0 = 0.32 * W, wxm = PODX * W, wx1 = 1.2 * W;
    const wz0 = 1.6, wz1 = 3.4;
    const LT = 0.09; // leaf thickness
    const leafGeo = (xa: number, xb: number): ReturnType<typeof plate> => {
      const ch = 0.07;
      return xf(plate({
        outline: [[xa + ch, wz0], [xb - ch, wz0], [xb, wz0 + ch], [xb, wz1 - ch], [xb - ch, wz1], [xa + ch, wz1], [xa, wz1 - ch], [xa, wz0 + ch]],
        thickness: LT, bevel: 0.02,
      }), { pos: [0, LY, 0] });
    };
    c.addPair('trim', leafGeo(wx0 + 0.008, wxm - 0.008), leafI, { code: TrimCode.GUNMETAL });
    c.addPair('trim', leafGeo(wxm + 0.008, wx1), leafO, { code: TrimCode.GUNMETAL });
    const leafDeco = (xa: number, xb: number, hingeX: number, pr: { R: number; L: number }): void => {
      const top = LY + LT / 2;
      const under = LY - LT / 2;
      for (const [za, zb] of [[wz0 + 0.12, wz0 + 0.52], [wz1 - 0.52, wz1 - 0.12]]) {
        const sf = quadSurface([xa + 0.05, top, za], [xb - 0.05, top, za], [xa + 0.05, top, zb], [xb - 0.05, top, zb]);
        c.addPair('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.012, bevel: 0.025, out: [0, 1, 0] }), pr, { code: TrimCode.HAZARD });
      }
      // stiffening ribs on the underside (they face outward once the leaf stands up)
      for (const f of [0.3, 0.7]) {
        const x = lerp(xa, xb, f);
        const sf = quadSurface([x - 0.035, under, wz0 + 0.2], [x + 0.035, under, wz0 + 0.2], [x - 0.035, under, wz1 - 0.2], [x + 0.035, under, wz1 - 0.2]);
        c.addPair('trim', bevelPanel(sf, { u0: 0, u1: 1, v0: 0, v1: 1, lift: 0.03, bevel: 0.012, out: [0, -1, 0] }), pr, { code: TrimCode.TITANIUM });
      }
      c.addPair('trim', tube({ path: [[hingeX, LY, wz0 + 0.1], [hingeX, LY, wz1 - 0.1]], radius: 0.05, radial: rad(8, 6), along: 1, capStart: true, capEnd: true }), pr, { code: TrimCode.TITANIUM });
      const mid = (xa + xb) / 2;
      c.addPair('emissive', tube({ path: [[mid, top + 0.006, wz0 + 0.7], [mid, top + 0.006, wz1 - 0.7]], radius: 0.012, radial: rad(6, 4), along: 1, capStart: true, capEnd: true }), pr, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    };
    leafDeco(wx0 + 0.008, wxm - 0.008, wx0, leafI);
    leafDeco(wxm + 0.008, wx1, wx1, leafO);
    for (const s of [1, -1] as const) {
      const cxw = s * PODX * W;
      c.add('trim', tube({ path: roundRectPath(cxw, 0.768, PODZ, (wx1 - wx0) / 2 + 0.045, (wz1 - wz0) / 2 + 0.045, 0.1, c.seg(4, 2)), radius: 0.032, radial: rad(8, 4), along: 1 }), { code: TrimCode.TITANIUM });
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
