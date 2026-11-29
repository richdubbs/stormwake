/**
 * The 180 m concrete ARCH DAM (R 700, +/-26 degrees) of Ironvale: lofted upstream and downstream faces with lift lines,
 * contraction joints, inspection-gallery openings, buttress ribs, wet staining and rain streaks, huge hazard-striped
 * numerals, stepped abutments; the crest road with parapets, lamp posts, gantry cranes, the control tower and powerhouse;
 * the two notch piers and the concrete arch bridge that carries the crest road across the spillway.
 *
 * The generic terrain pass leaves a flat plateau (~100 m) around the chute, so the visible dam is the crest section standing
 * on it (deck at CREST_Y); the notch piers continue the chute training walls up to the deck.
 */
import * as THREE from 'three/webgpu';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import {
  CREST_Y, DAM, EMI, PLATEAU, archProfile, lerp, loft, numerals, plan, strut, type Sw,
} from './spillwayKit';

const DEG = Math.PI / 180;
const CX = DAM.centreX;
const CZ = DAM.centreZ;
const R = DAM.radius;
const HALF = DAM.halfSpanDeg;
const BASE_Y = 88;
/** y of the dam face at fraction t of the visible height above the plateau */
const lv = (t: number): number => PLATEAU + t * (CREST_Y - PLATEAU);

/** Plan position at angle theta (rad, 0 = crown, + east) and radius r about the dam centre. */
const arcX = (th: number, r: number): number => CX + r * Math.sin(th);
const arcZ = (th: number, r: number): number => CZ - r * Math.cos(th);

export interface DamInfo {
  /** half-angle of the notch (rad) where the flanks start */
  thN: number;
  /** pier plan extents (s range) used by the bridge */
  pierS0: number;
  pierS1: number;
  pierWidth: number;
}

export const PIER = { s0: 1346, s1: 1452, width: 17.5 };

export function buildDam(sw: Sw): DamInfo {
  const { ctx, prof } = sw;
  const rnd = ctx.rng('spillway:dam');
  const detail = ctx.q.detail;
  const thN = Math.asin((prof.hw(1420) + 0.5 + PIER.width - 4) / R); // flanks start inside the pier footprint
  const conc = (x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', x, z);
  const dark = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z, false);
  const darkC = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z);
  const carbon = (x: number, z: number): GeoBuilder => ctx.kit.surface('carbon', x, z, false);
  const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
  const emi = (c: readonly [string, number], x: number, z: number): GeoBuilder => ctx.kit.emissive(c[0], c[1], x, z);

  const stepDeg = Math.max(0.8, 1.0 / detail);
  const flank = (): { a: number; b: number; n: number } => {
    const a = thN;
    const b = HALF * DEG;
    return { a, b, n: Math.max(6, Math.ceil((b - a) / (stepDeg * DEG))) };
  };

  for (const sgn of [1, -1] as const) {
    const { a, b, n } = flank();
    const thAt = (i: number): number => sgn * (a + ((b - a) * i) / n);
    const midTh = sgn * ((a + b) / 2);
    const cxm = arcX(midTh, R);
    const czm = arcZ(midTh, R);
    const ru = R + 17; // upstream face radius
    const rd = R - 17; // downstream face radius at the crest
    // ---- upstream face (north-facing, reservoir side), vertical with a crest corbel --------------------------------------------
    const yU = [BASE_Y, PLATEAU, lv(0.24), lv(0.45), lv(0.64), lv(0.8), lv(0.92), lv(0.97), CREST_Y - 0.4];
    const offU = [0, 0, 0, 0, 0, 0, 0, 1.0, 1.4];
    const gU = conc(cxm, czm);
    loft(gU, yU.length, n + 1, (i, j, o) => {
      const th = thAt(j);
      const r = ru + offU[i]!;
      o[0] = arcX(th, r); o[1] = yU[i]!; o[2] = arcZ(th, r);
    }, { flip: sgn > 0 });
    // underside of the corbel (dark) and crest top lip handled by the deck
    // ---- downstream face (south-facing), battered ------------------------------------------------------------------------------
    const yD = [BASE_Y, PLATEAU, lv(0.24), lv(0.45), lv(0.64), lv(0.8), lv(0.95), CREST_Y - 0.4];
    const offD = [-9, -8, -6.2, -4.4, -2.9, -1.6, -0.5, 0];
    const gD = darkC(cxm, czm);
    loft(gD, yD.length, n + 1, (i, j, o) => {
      const th = thAt(j);
      const r = rd + offD[i]!;
      o[0] = arcX(th, r); o[1] = yD[i]!; o[2] = arcZ(th, r);
    }, { flip: sgn < 0 });

    // ---- lift lines (dark ribbons) and contraction joints ------------------------------------------------------------------------
    const gL = dark(cxm, czm);
    for (const y of [lv(0.24), lv(0.45), lv(0.64), lv(0.8)]) {
      loft(gL, n + 1, 2, (i, j, o) => {
        const th = thAt(i);
        const r = ru + 0.05;
        o[0] = arcX(th, r); o[1] = y + (j === 0 ? -0.18 : 0.18); o[2] = arcZ(th, r);
      }, { flip: sgn > 0 });
    }
    const jointEvery = Math.max(1, Math.round((ctx.q.density >= 0.7 ? 2 : 3.2) / stepDeg));
    for (let i = 0; i <= n; i += jointEvery) {
      const th = thAt(i);
      loft(gL, 2, 2, (ii, j, o) => {
        const r = ru + 0.05;
        const t2 = th + (j === 0 ? -0.0014 : 0.0014);
        o[0] = arcX(t2, r); o[1] = ii === 0 ? PLATEAU - 0.5 : CREST_Y - 1.6; o[2] = arcZ(t2, r);
      }, { flip: sgn > 0 });
    }
    // ---- rain streaks and wet staining: from the corbel down the upstream face ------------------------------------------------------
    const streaks = Math.round(34 * ctx.q.density);
    for (let k = 0; k < streaks; k++) {
      const th = thAt(0) + (thAt(n) - thAt(0)) * rnd();
      const len = 5 + rnd() * 17 * (0.5 + fbm3(th * 40, 2, 0, 2));
      const w = 0.35 + rnd() * 0.7;
      const r = ru + 0.07;
      const y1 = CREST_Y - 1.7;
      loft(gL, 2, 2, (i, j, o) => {
        const t2 = th + (j === 0 ? -w / 2 : w / 2) / R;
        o[0] = arcX(t2, r); o[1] = i === 0 ? y1 - len : y1; o[2] = arcZ(t2, r);
      }, { flip: sgn > 0 });
    }
    // wet base band along the foot of the face
    loft(gL, n + 1, 3, (i, j, o) => {
      const th = thAt(i);
      const r = ru + 0.06;
      o[0] = arcX(th, r);
      o[1] = j === 0 ? PLATEAU - 0.5 : j === 1 ? PLATEAU + 1.2 : PLATEAU + 1.2 + 2.8 * fbm3(th * 70, 5.2, 1, 3);
      o[2] = arcZ(th, r);
    }, { flip: sgn > 0 });

    // ---- lit gallery-window band near the foot of the face and a tall lit valve tower at the abutment end ----------------------
    loft(emi(EMI.amber, cxm, czm), n + 1, 2, (i, j, o) => {
      const th = thAt(i);
      const r = ru + 0.14;
      o[0] = arcX(th, r); o[1] = lv(0.2) + (j === 0 ? 0 : 1.1); o[2] = arcZ(th, r);
    }, { flip: sgn > 0 });
    {
      const th = thAt(n) - sgn * 0.05;
      const tx0 = arcX(th, R);
      const tz0 = arcZ(th, R);
      darkC(tx0, tz0).cylAt(tx0, PLATEAU - 3, tz0, 7.5, 5.2, 62, 12, 'none');
      conc(tx0, tz0).cylAt(tx0, PLATEAU + 58, tz0, 8.2, 8.2, 2.4, 12, 'both');
      for (let k = 0; k < 6; k++) emi(EMI.amber, tx0, tz0).cylAt(tx0, PLATEAU + 6 + k * 8.5, tz0, 6.9 - k * 0.38, 6.8 - k * 0.38, 1.5, 12, 'none');
      emi(EMI.red, tx0, tz0).sphereAt(tx0, PLATEAU + 62.5, tz0, 0.9, 0.9, 0.9, 8, 6);
      ctx.lights.add({ x: tx0, y: PLATEAU + 40, z: tz0, color: '#ffb347', intensity: 1600, distance: 120 });
    }
    // ---- inspection galleries (dark arched openings with a pale frame) -----------------------------------------------------------------
    const gal = Math.max(2, Math.round(5 * ctx.q.density));
    for (let k = 0; k < gal; k++) {
      const th = thAt(Math.round(((k + 0.5) / gal) * n));
      for (const [y, face] of [[lv(0.3), 'd'], [lv(0.6), 'd'], [lv(0.36), 'u']] as const) {
        if (face === 'u' && k % 2 === 1) continue;
        const r = face === 'u' ? ru + 0.08 : rd - 4.2 + (y - PLATEAU) * 0.18;
        const x = arcX(th, r);
        const z = arcZ(th, r);
        const nrm = face === 'u' ? th : th + Math.PI;
        const yaw = Math.atan2(Math.sin(nrm), -Math.cos(nrm));
        const yy = y + Math.sin(th * 5.0 + k) * 0.4;
        carbon(x, z).prism(xf(x, yy, z, 1, 1, 1, yaw), archProfile(3.2, 2.8, 1.5, 7), 0.5);
        conc(x, z).prism(xf(x, yy, z, 1, 1, 1, yaw), archProfile(4.0, 3.2, 1.9, 7), 0.3);
        if (face === 'd' && k % 2 === 0) {
          emi(EMI.amber, x, z).boxAt(x - Math.sin(nrm) * 0.1, yy + 2.4, z + Math.cos(nrm) * 0.1, 1.2, 0.18, 0.18, yaw);
        }
      }
    }
    // ---- buttress ribs on the downstream face -----------------------------------------------------------------------------------------------
    const ribs = Math.max(2, Math.round(7 * ctx.q.density));
    for (let k = 0; k < ribs; k++) {
      const th = thAt(Math.round(((k + 0.25) / ribs) * n));
      const x = arcX(th, rd);
      const z = arcZ(th, rd);
      // profile in (outward distance, y): local +x = downstream normal; the extrusion axis follows the tangent
      const dx = -Math.sin(th);
      const dz = Math.cos(th); // downstream normal (plan)
      const rotY = Math.atan2(-dz, dx); // R_y maps +x to (cos, 0, -sin): want (dx, dz)
      darkC(x, z).prism(xf(x, 0, z, 1, 1, 1, rotY), [-8, BASE_Y, 5.4, BASE_Y, 5.4, PLATEAU, 1.4, CREST_Y - 5, 0.0, CREST_Y - 1, -8, CREST_Y - 1], 3.2);
    }
    // ---- stepped abutment into the plateau (the flank end) -------------------------------------------------------------------------------------
    {
      const th = thAt(n);
      for (let k = 0; k < 4; k++) {
        const r = lerp(R, R - 4, k / 3);
        const x = arcX(th + sgn * (k * 7.5) / R, r);
        const z = arcZ(th + sgn * (k * 7.5) / R, r);
        const h = CREST_Y - (k + 1) * ((CREST_Y - PLATEAU) / 4);
        conc(x, z).prism(xf(x, 0, z, 1, 1, 1, th), [-17, PLATEAU - 3, 17, PLATEAU - 3, 17, h, -17, h], 7.4);
      }
    }
    // ---- numerals on the reservoir face ---------------------------------------------------------------------------------------------------------------
    {
      const th = sgn * ((a + b) * 0.55);
      const r = ru + 0.1;
      const x = arcX(th, r);
      const z = arcZ(th, r);
      const dirx = -Math.cos(th);
      const dirz = -Math.sin(th);
      const txt = sgn > 0 ? '180' : '700';
      const hh = 14;
      const total = txt.length * (hh * 0.55 + hh * 0.3) - hh * 0.3;
      numerals({ hazard: emi(EMI.amber, x, z), plate: carbon(x, z) }, txt, x - dirx * total / 2, lv(0.34), z - dirz * total / 2, dirx, dirz, hh, 0.5);
    }
  }

  buildCrest(sw, thN);
  buildPiersAndBridge(sw);
  return { thN, pierS0: PIER.s0, pierS1: PIER.s1, pierWidth: PIER.width };
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// crest road, parapets, lamps, rails, gantry cranes, control tower, powerhouse
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────

function buildCrest(sw: Sw, thN: number): void {
  const { ctx } = sw;
  const rnd = ctx.rng('spillway:crest');
  const conc = (x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', x, z);
  const darkC = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z);
  const steel = (x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', x, z);
  const rust = (x: number, z: number): GeoBuilder => ctx.kit.surface('rustSteel', x, z);
  const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
  const emi = (c: readonly [string, number], x: number, z: number): GeoBuilder => ctx.kit.emissive(c[0], c[1], x, z);
  const stepDeg = Math.max(0.8, 1.0 / ctx.q.detail);
  const reg = (th: number): { x: number; z: number } => ({ x: arcX(th, R), z: arcZ(th, R) });

  for (const sgn of [1, -1] as const) {
    const a = thN;
    const b = HALF * DEG;
    const n = Math.max(6, Math.ceil((b - a) / (stepDeg * DEG)));
    const thAt = (i: number): number => sgn * (a + ((b - a) * i) / n);
    const m = reg(sgn * (a + b) / 2);
    // deck: sidewalks (concrete), road (dark), parapet walls and kerbs
    const rr = [R - 17, R - 15.6, R - 15.2, R - 7, R + 7, R + 15.2, R + 15.6, R + 17];
    const yy = [CREST_Y + 1.0, CREST_Y + 1.0, CREST_Y + 0.12, CREST_Y + 0.12, CREST_Y, CREST_Y + 0.12, CREST_Y + 0.12, CREST_Y + 1.0];
    // cross-section strip: deck top built from sidewalk + road regions
    loft(conc(m.x, m.z), n + 1, 4, (i, j, o) => {
      const th = thAt(i);
      const jj = [0, 1, 2, 3][j]!;
      o[0] = arcX(th, rr[jj]!); o[1] = yy[jj]!; o[2] = arcZ(th, rr[jj]!);
    }, { flip: sgn > 0 });
    loft(conc(m.x, m.z), n + 1, 4, (i, j, o) => {
      const th = thAt(i);
      const jj = [4, 5, 6, 7][j]!;
      o[0] = arcX(th, rr[jj]!); o[1] = yy[jj]!; o[2] = arcZ(th, rr[jj]!);
    }, { flip: sgn > 0 });
    loft(darkC(m.x, m.z), n + 1, 2, (i, j, o) => {
      const th = thAt(i);
      const r = j === 0 ? rr[3]! : rr[4]!;
      o[0] = arcX(th, r); o[1] = CREST_Y + 0.13; o[2] = arcZ(th, r);
    }, { flip: sgn > 0 });
    // parapet inner faces + tops
    for (const side of [-1, 1] as const) {
      const rp = R + side * 16.6;
      loft(conc(m.x, m.z), n + 1, 3, (i, j, o) => {
        const th = thAt(i);
        const rad = j === 0 ? rp - side * 0.45 : j === 1 ? rp - side * 0.45 : rp + side * 0.45;
        o[0] = arcX(th, rad); o[1] = j === 0 ? CREST_Y + 0.12 : CREST_Y + 1.45; o[2] = arcZ(th, rad);
      }, { flip: (sgn > 0) === (side > 0) });
      // crane rails (steel strips) at the inner side
      const rg = steel(m.x, m.z);
      loft(rg, n + 1, 2, (i, j, o) => {
        const th = thAt(i);
        const rad = R + side * (j === 0 ? 9.1 : 9.5);
        o[0] = arcX(th, rad); o[1] = CREST_Y + 0.22; o[2] = arcZ(th, rad);
      }, { flip: sgn > 0 });
    }
    // road markings: hazard centre dashes
    for (let i = 0; i < n; i += ctx.q.density >= 0.7 ? 1 : 2) {
      const th = thAt(i) + sgn * 0.003;
      const x = arcX(th, R);
      const z = arcZ(th, R);
      hazard(x, z).boxAt(x, CREST_Y + 0.16, z, 0.35, 0.03, 6.5, Math.PI / 2 - th);
    }
    // lamp posts both sides every ~24 m, curved arms over the road, with emissive heads
    for (let i = 1; i < n; i += Math.max(2, Math.round(2 / (stepDeg * 1)))) {
      const th = thAt(i);
      for (const side of [-1, 1] as const) {
        const r = R + side * 14.8;
        const x = arcX(th, r);
        const z = arcZ(th, r);
        const hh = 11 + (rnd() - 0.5) * 0.6;
        steel(x, z).cylAt(x, CREST_Y + 1.0, z, 0.32, 0.18, hh, 8, 'none');
        const hx = arcX(th, r - side * 3.0);
        const hz = arcZ(th, r - side * 3.0);
        strut(steel(x, z), x, CREST_Y + hh, z, hx, CREST_Y + hh + 0.5, hz, 0.22);
        emi(EMI.flood, hx, hz).boxAt(hx, CREST_Y + hh + 0.3, hz, 1.1, 0.16, 0.7, Math.atan2(Math.cos(th), Math.sin(th)) + Math.PI / 2);
      }
    }
    // gantry crane (two per flank), parked at different positions along the crest
    for (let k = 0; k < (ctx.q.density >= 0.7 ? 2 : 1); k++) {
      const th = sgn * (a + (b - a) * (k === 0 ? 0.28 : 0.76));
      gantryCrane(th, 0.4 + 0.6 * rnd(), rnd, { steel, rust, hazard, emi });
    }
  }
  // control tower on the east flank, powerhouse + switchyard west
  controlTower(thN, { conc, darkC, steel, emi, hazard });
  powerhouse(thN, { conc, darkC, steel, rust, emi, hazard });
}

type B = (x: number, z: number) => GeoBuilder;

function gantryCrane(
  th: number, hookT: number, rnd: () => number, g: { steel: B; rust: B; hazard: B; emi: (c: readonly [string, number], x: number, z: number) => GeoBuilder },
): void {
  const x0 = arcX(th, R);
  const z0 = arcZ(th, R);
  const nxr = Math.sin(th); // radial (outward, north) unit vector in plan
  const nzr = -Math.cos(th);
  const tx = Math.cos(th); // tangent
  const tz = Math.sin(th);
  const ang = Math.atan2(-tz, tx); // box local +x -> tangent
  const span = 19;
  const legH = 14.5;
  const st = g.steel(x0, z0);
  const rs = g.rust(x0, z0);
  const yTop = CREST_Y + legH;
  for (const side of [-1, 1]) {
    const px = x0 + nxr * side * (span / 2);
    const pz = z0 + nzr * side * (span / 2);
    // legs: tapered box columns on wheel bogies
    st.boxAt(px, CREST_Y + 0.5, pz, 4.2, 0.7, 2.0, ang);
    rs.boxAt(px, CREST_Y + 0.85 + (legH - 1) / 2, pz, 1.4, legH - 1, 1.4, ang);
    for (const o of [-1.2, 1.2]) st.boxAt(px + tx * o, CREST_Y + 0.85 + (legH - 1) / 2, pz + tz * o, 0.3, legH - 1.2, 0.3, ang);
    rs.boxAt(px, yTop - 0.6, pz, 2.4, 1.2, 2.2, ang);
    g.hazard(x0, z0).boxAt(px, CREST_Y + 2.2, pz, 1.46, 1.2, 1.46, ang);
    // wheels
    for (const o of [-1.6, 1.6]) {
      st.cylAt(px + tx * o, CREST_Y + 0.45, pz + tz * o, 0.45, 0.45, 0.5, 8, 'both');
    }
  }
  // bridge girder (box) with truss diagonal pattern
  const gx = x0;
  const gz = z0;
  rs.box(xf(gx, yTop + 0.4, gz, 1, 1, 1, Math.atan2(-nzr, nxr)).clone().multiply(new THREE.Matrix4().makeScale(span + 4, 1.4, 1.6)));
  for (let i = 0; i < 8; i++) {
    const t0 = -span / 2 + (i / 8) * span;
    const t1 = -span / 2 + ((i + 1) / 8) * span;
    strut(st, x0 + nxr * t0, yTop + 1.6, z0 + nzr * t0, x0 + nxr * t1, yTop + 0.5, z0 + nzr * t1, 0.22);
  }
  // trolley with cab and hook
  const tpos = -span * 0.3 + hookT * span * 0.6;
  const trx = x0 + nxr * tpos;
  const trz = z0 + nzr * tpos;
  g.steel(trx, trz).boxAt(trx, yTop + 1.8, trz, 2.6, 1.0, 3.0, ang);
  g.emi(EMI.amber, trx, trz).boxAt(trx + tx * 1.0, yTop + 1.6, trz + tz * 1.0, 1.0, 1.2, 1.0, ang);
  const hookY = CREST_Y + 4 + rnd() * 6;
  strut(g.steel(trx, trz), trx, yTop + 1.4, trz, trx, hookY + 1.2, trz, 0.14);
  g.rust(trx, trz).boxAt(trx, hookY + 0.5, trz, 0.9, 1.0, 0.9, ang);
  g.hazard(trx, trz).boxAt(trx, hookY - 0.2, trz, 0.35, 0.5, 0.35, ang);
  g.emi(EMI.amber, trx, trz).boxAt(trx + tx * 1.4, yTop + 1.3, trz + tz * 1.4, 0.3, 0.3, 0.3, ang);
}

function controlTower(
  thN: number,
  g: { conc: B; darkC: B; steel: B; emi: (c: readonly [string, number], x: number, z: number) => GeoBuilder; hazard: B },
): void {
  const th = thN + 7.5 * DEG;
  const x0 = arcX(th, R + 3);
  const z0 = arcZ(th, R + 3);
  const tx = Math.cos(th);
  const tz = Math.sin(th);
  const ang = Math.atan2(-tz, tx);
  const c = g.conc(x0, z0);
  // podium, shaft (tapered), ring floors, glass lantern, mast
  c.cylAt(x0, CREST_Y + 0.2, z0, 12, 9.6, 6, 10, 'both');
  g.darkC(x0, z0).cylAt(x0, CREST_Y + 6.2, z0, 7.4, 5.4, 30, 10, 'none');
  for (let k = 0; k < 6; k++) {
    const y = CREST_Y + 9 + k * 5.2;
    c.cylAt(x0, y, z0, 6.5 - k * 0.22, 6.5 - k * 0.22, 0.9, 10, 'both');
    g.emi(EMI.amber, x0, z0).cylAt(x0, y - 1.5, z0, 5.5 - k * 0.2 + 0.05, 5.5 - k * 0.2 + 0.05, 1.2, 10, 'none');
  }
  g.conc(x0, z0).cylAt(x0, CREST_Y + 36, z0, 8.6, 6.6, 2.2, 12, 'both');
  g.emi(EMI.amber, x0, z0).cylAt(x0, CREST_Y + 38.2, z0, 6.8, 6.8, 5.2, 12, 'none');
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    g.steel(x0, z0).boxAt(x0 + Math.cos(a) * 6.8, CREST_Y + 40.8, z0 + Math.sin(a) * 6.8, 0.3, 5.3, 0.3);
  }
  g.conc(x0, z0).cylAt(x0, CREST_Y + 43.4, z0, 7.6, 2, 1.2, 12, 'both');
  g.steel(x0, z0).cylAt(x0, CREST_Y + 44.6, z0, 0.3, 0.1, 16, 6, 'none');
  g.emi(EMI.red, x0, z0).sphereAt(x0, CREST_Y + 60.8, z0, 0.9, 0.9, 0.9, 8, 6);
  // radar dish
  g.steel(x0, z0).sphere(xf(x0 + 3.5, CREST_Y + 47, z0, 3.6, 0.5, 3.6, ang, 0.5), 10, 4, 0, Math.PI / 2);
  // hazard bands on the shaft
  for (let k = 0; k < 3; k++) g.hazard(x0, z0).cylAt(x0, CREST_Y + 10 + k * 9, z0, 6.55 - k * 0.6, 6.5 - k * 0.6, 1.0, 10, 'none');
  // control-room annex: low wing with a glazed band and sawtooth roof
  const ax = x0 + tx * 20;
  const az = z0 + tz * 20;
  c.box(xf(ax, CREST_Y + 5, az, 22, 10, 12, ang));
  g.darkC(ax, az).box(xf(ax, CREST_Y + 6.4, az, 22.2, 2.2, 12.2, ang));
  g.emi(EMI.amber, ax, az).box(xf(ax, CREST_Y + 6.4, az, 22.3, 0.5, 12.3, ang));
  for (let k = 0; k < 5; k++) {
    const rx = ax + tx * (-8.8 + k * 4.4);
    const rz = az + tz * (-8.8 + k * 4.4);
    g.steel(rx, rz).prism(xf(rx, CREST_Y + 10, rz, 1, 1, 1, ang + Math.PI / 2), [-6, 0, 6, 0, 6, 2.0, -6, 0.0], 3.6);
  }
}

function powerhouse(
  thN: number,
  g: { conc: B; darkC: B; steel: B; rust: B; emi: (c: readonly [string, number], x: number, z: number) => GeoBuilder; hazard: B },
): void {
  const th = -(thN + 9 * DEG);
  const x0 = arcX(th, R - 3);
  const z0 = arcZ(th, R - 3);
  const tx = Math.cos(th);
  const tz = Math.sin(th);
  const ang = Math.atan2(-tz, tx);
  g.conc(x0, z0).box(xf(x0, CREST_Y + 6.5, z0, 46, 13, 15, ang));
  g.darkC(x0, z0).box(xf(x0, CREST_Y + 13.3, z0, 47, 0.8, 16, ang));
  g.emi(EMI.amber, x0, z0).box(xf(x0 + Math.sin(th) * 7.6, CREST_Y + 8.5, z0 - Math.cos(th) * 7.6, 40, 1.4, 0.2, ang));
  // transformer yard: a row of finned transformers with bushings
  for (let k = 0; k < 4; k++) {
    const px = x0 + tx * (-16 + k * 10.5) + Math.sin(th) * -14;
    const pz = z0 + tz * (-16 + k * 10.5) - Math.cos(th) * -14;
    g.steel(px, pz).box(xf(px, CREST_Y + 3.6, pz, 6.5, 6.4, 5, ang));
    g.rust(px, pz).box(xf(px, CREST_Y + 7.4, pz, 6.7, 0.5, 5.2, ang));
    for (let q = 0; q < 3; q++) g.conc(px, pz).cylAt(px + tx * (q - 1) * 1.8, CREST_Y + 7.6, pz + tz * (q - 1) * 1.8, 0.45, 0.28, 3.6, 8, 'none');
    g.hazard(px, pz).box(xf(px, CREST_Y + 0.5, pz, 6.7, 1.0, 5.2, ang));
  }
  // penstock-style vent stacks and a gantry hoist over the powerhouse roof
  for (let k = 0; k < 3; k++) {
    const sx = x0 + tx * (-14 + k * 14);
    const sz = z0 + tz * (-14 + k * 14);
    g.steel(sx, sz).cylAt(sx, CREST_Y + 13.7, sz, 1.4, 1.1, 8 + k * 1.5, 10, 'both');
    g.emi(EMI.red, sx, sz).sphereAt(sx, CREST_Y + 22 + k * 1.5, sz, 0.35, 0.35, 0.35, 6, 4);
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// notch piers and the concrete arch bridge that carries the crest road over the spillway
// ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Polygon scaled about its centroid so every edge moves out by roughly k metres. */
function outset(poly: number[], k: number): number[] {
  let cx = 0;
  let cz = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) { cx += poly[i * 2]!; cz += poly[i * 2 + 1]!; }
  cx /= n; cz /= n;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const dx = poly[i * 2]! - cx;
    const dz = poly[i * 2 + 1]! - cz;
    const l = Math.hypot(dx, dz) || 1;
    out.push(cx + dx * (1 + k / l), cz + dz * (1 + k / l));
  }
  return out;
}

function buildPiersAndBridge(sw: Sw): void {
  const { ctx, prof } = sw;
  const conc = (x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', x, z);
  const darkC = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z);
  const carbon = (x: number, z: number): GeoBuilder => ctx.kit.surface('carbon', x, z, false);
  const steel = (x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', x, z);
  const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
  const emi = (c: readonly [string, number], x: number, z: number): GeoBuilder => ctx.kit.emissive(c[0], c[1], x, z);
  const tmp = new THREE.Vector3();
  const ws = (s: number, u: number): [number, number] => { prof.p(s, u, 0, tmp); return [tmp.x, tmp.z]; };
  const nS = 12;

  for (const side of [1, -1] as const) {
    // pier plan polygon: inner edge follows the funnel, nose rounded at the north end
    const poly: number[] = [];
    const sS = PIER.s0;
    const sE = PIER.s1;
    const inner: Array<[number, number]> = [];
    const outer: Array<[number, number]> = [];
    for (let k = 0; k <= nS; k++) {
      const s = lerp(sS, sE, k / nS);
      inner.push(ws(s, side * (prof.hw(s) + 0.45)));
      outer.push(ws(s, side * (prof.hw(s) + 0.45 + PIER.width)));
    }
    // nose: half circle joining the outer and inner edges at s0
    const n0i = inner[0]!;
    const n0o = outer[0]!;
    const cxn = (n0i[0] + n0o[0]) / 2;
    const czn = (n0i[1] + n0o[1]) / 2;
    const rr = Math.hypot(n0o[0] - n0i[0], n0o[1] - n0i[1]) / 2;
    for (const [x, z] of inner) poly.push(x, z);
    // tail
    poly.push(...outer[nS]!);
    for (let k = nS - 1; k >= 0; k--) poly.push(...outer[k]!);
    // nose arc (from outer[0] around the north to inner[0])
    for (let k = 1; k < 7; k++) {
      const a = (k / 7) * Math.PI;
      // direction from centre toward outer, rotate over the north (-z) side
      const dx = (n0o[0] - n0i[0]) / (2 * rr);
      const dz = (n0o[1] - n0i[1]) / (2 * rr);
      // rotate (dx,dz) by angle a toward -z
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // the nose bulges toward -z: use perpendicular (0,-1) basis
      poly.push(cxn + dx * rr * ca + 0 * sa, czn + dz * rr * ca - rr * sa);
    }
    // concrete mass in three stepped lifts
    const px = (poly[0]! + poly[poly.length - 2]!) / 2;
    const pz = (poly[1]! + poly[poly.length - 1]!) / 2;
    plan(conc(px, pz), poly, PLATEAU - 0.2, CREST_Y - 2.4);
    // cornice courses and the deck slab at the top (the crest road continues across)
    plan(darkC(px, pz), outset(poly, 0.6), CREST_Y - 2.4, CREST_Y - 1.4);
    plan(conc(px, pz), outset(poly, 0.9), CREST_Y - 1.4, CREST_Y);
    // hazard-striped pier numeral + bay number, on the inner face (looking across the notch)
    {
      const sMid = lerp(sS, sE, 0.55);
      const [wx, wz] = ws(sMid, side * (prof.hw(sMid) + 0.5));
      // the west pier (side +1) faces east: a viewer in the channel reads toward the north
      const dir = side > 0 ? { x: 0, z: -1 } : { x: 0, z: 1 };
      const hh = 9;
      const total = hh * 0.55;
      numerals(
        { hazard: hazard(wx, wz), plate: carbon(wx, wz) }, side > 0 ? '1' : '2', wx - dir.x * total / 2, PLATEAU + 10, wz - dir.z * total / 2, dir.x, dir.z, hh, 0.5,
      );
    }
    // beacon cap lights along the inner edge
    for (let k = 1; k < nS; k += 3) {
      const [x, z] = inner[k]!;
      emi(EMI.red, x, z).boxAt(x, CREST_Y + 2.2, z, 0.6, 0.6, 0.6);
      steel(x, z).cylAt(x, CREST_Y, z, 0.3, 0.3, 2.0, 6, 'none');
    }
  }

  // ---- arch bridge across the notch, springing from the pier inner faces ----------------------------------------------------------
  const zc = DAM.centreZ - R; // crown line z of the crest
  const xi = arcX(0, 0) - (prof.hw(1420) + 0.45);
  const xo = arcX(0, 0) + (prof.hw(1420) + 0.45);
  const span = xo - xi;
  const rise = 21;
  const nCol = ctx.q.density >= 0.7 ? 8 : 6;
  const ys = CREST_Y - 24.5;
  const zb = zc;
  for (const off of [-9.5, 9.5]) {
    const nSeg = 28;
    // rib: box section 3.4 wide x 3.0 deep following a parabola
    loft(conc(CX, zb), nSeg + 1, 5, (i, j, o) => {
      const t = i / nSeg;
      const x = lerp(xi, xo, t);
      const yc = ys + rise * (1 - (2 * t - 1) * (2 * t - 1));
      const slope = (-4 * rise * (2 * t - 1)) / span;
      const l = Math.hypot(1, slope);
      const nx = -slope / l;
      const ny = 1 / l;
      const sel = [[-1, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]][j]!;
      o[0] = x + nx * 1.5 * sel[1]!;
      o[1] = yc + ny * 1.5 * sel[1]!;
      o[2] = zb + off + 1.7 * sel[0]!;
    }, { flip: true });
    // spandrel columns and cross-beams
    for (let k = 1; k < nCol; k++) {
      const t = k / nCol;
      const x = lerp(xi, xo, t);
      const yc = ys + rise * (1 - (2 * t - 1) * (2 * t - 1)) + 1.4;
      const hh = CREST_Y - 1.8 - yc;
      conc(x, zb).boxAt(x, yc + hh / 2, zb + off, 1.8, hh, 2.6);
    }
  }
  for (let k = 1; k < nCol; k++) {
    const t = k / nCol;
    const x = lerp(xi, xo, t);
    const yc = ys + rise * (1 - (2 * t - 1) * (2 * t - 1)) + 1.4;
    const hh = CREST_Y - 1.8 - yc;
    darkC(x, zb).boxAt(x, yc + hh * 0.55, zb, 0.9, 0.9, 19);
    if (hh > 4) darkC(x, zb).boxAt(x, yc + hh * 0.3, zb, 0.7, 0.7, 19);
  }
  // box-girder deck under the arc of the crest road (continues the dam deck across the notch)
  darkC(CX, zb).box(xf(CX, CREST_Y - 1.0, zb, span + 2, 2.0, 34));
  conc(CX, zb).box(xf(CX, CREST_Y - 0.1, zb, span + 2, 0.2, 34.2));
  // deck skin across the notch (road + sidewalks follow the straight chord)
  const rr = [-17, -15.2, -7, 7, 15.2, 17];
  loft(darkC(CX, zb), 2, 6, (i, j, o) => {
    o[0] = i === 0 ? xi - 1 : xo + 1;
    o[1] = CREST_Y + (j === 0 || j === 5 ? 0.9 : j === 1 || j === 4 ? 0.12 : 0.0) + 0.03;
    o[2] = zb + rr[j]!;
  }, { flip: true });
  // lights under the bridge deck: a blue-white strip along each fascia
  for (const side of [-1, 1]) {
    emi(EMI.flood, CX, zb).boxAt(CX, CREST_Y - 2.1, zb + side * 16.8, span, 0.18, 0.18);
  }
}
