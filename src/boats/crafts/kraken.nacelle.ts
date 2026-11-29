/**
 * KRAKEN-9 nacelle: a colossal turbofan pod. Bell-mouth intake with a titanium lip, a hinged two-piece beak (the jaws) that
 * opens onto a glowing spinning fan, armoured fan housing with hazard collars, an exposed turbine section (ribs around a
 * glowing gunmetal core), an afterburner can, a rail along the flank for the gantry block, and a big bell
 * nozzle that carries the plume. Authored on the starboard side and mirrored for the port side.
 */
import type * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import type { PartId } from '../kit/rig';
import { ellipsoid, fuselage, lathe, pillow, torusZ, tube, wing, type SectionStation } from '../kit/shapes';
import { fnOf, type V3 } from '../kit/spline';
import { NX, NY, R_MOUTH, Z_EXIT, Z_FAN, Z_LIP } from './kraken.layout';

export interface NacelleParts { nac: PartId; jawU: PartId; jawL: PartId; fan: PartId }

type Group = Parameters<CraftBuilder['add']>[0];

/** A raised collar band on the nacelle: thin wall with softened edges (a lathe about the nacelle axis). */
function band(z0: number, z1: number, r: number, lift: number, segs: number, bevel = 0.025): THREE.BufferGeometry {
  return lathe({
    profile: [[z0, r - 0.012], [z0 + bevel, r + lift], [z1 - bevel, r + lift], [z1, r - 0.012]],
    segs, center: [NX, NY, 0],
  });
}

export function buildNacelle(c: CraftBuilder, sx: 1 | -1, p: NacelleParts): void {
  const add = (g: THREE.BufferGeometry, group: Group, part: PartId, opts: { code?: number; aux?: readonly [number, number] } = {}): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part, ...opts });
  };
  const around = c.seg(16, 12);
  const nac = p.nac;

  // ───── outer body: fan housing + core fairing (fore), afterburner can (aft) ─────
  const rFore = fnOf([[Z_LIP, 0.545], [Z_LIP + 0.14, 0.575], [-0.95, 0.57], [-0.3, 0.53], [0.4, 0.49], [1.0, 0.47], [1.55, 0.455]]);
  const zFore = [Z_LIP, Z_LIP + 0.14, -0.95, -0.5, 0.0, 0.6, 1.55];
  add(fuselage({
    stations: zFore.map((z): SectionStation => ({ z, cx: NX, cy: NY, rx: rFore(z), n: 2 })),
    around, subdivide: c.hero ? 1 : 0, capEnd: true,
  }), 'paint', nac, { code: PaintCode.PRIMARY });
  const rAft = fnOf([[2.3, 0.465], [2.75, 0.49], [3.1, 0.44], [3.32, 0.37]]);
  const zAft = [2.3, 2.75, 3.1, 3.32];
  add(fuselage({
    stations: zAft.map((z): SectionStation => ({ z, cx: NX, cy: NY, rx: rAft(z), n: 2 })),
    around, subdivide: c.hero ? 1 : 0, capStart: true,
  }), 'paint', nac, { code: PaintCode.PRIMARY });

  // collars: hazard bands on the fan housing and the afterburner can, titanium rings between
  add(band(-1.1, -0.88, 0.57, 0.016, around), 'trim', nac, { code: TrimCode.HAZARD });
  add(band(0.62, 0.74, 0.48, 0.022, around), 'trim', nac, { code: TrimCode.TITANIUM });
  add(band(1.32, 1.55, 0.455, 0.027, around), 'trim', nac, { code: TrimCode.TITANIUM });
  add(band(2.3, 2.46, 0.465, 0.027, around), 'paint', nac, { code: PaintCode.SECONDARY });
  if (c.hero) add(band(2.9, 3.0, 0.475, 0.02, around), 'trim', nac, { code: TrimCode.TITANIUM });

  // ───── exposed turbine core between the halves ─────
  add(lathe({
    profile: [[1.55, 0.3], [1.72, 0.34], [1.95, 0.31], [2.18, 0.34], [2.3, 0.3]], segs: around, center: [NX, NY, 0], capStart: true, capEnd: true,
  }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(torusZ(0.345, 0.03, 4, around, { pos: [NX, NY, 1.93] }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.3, 4.2] });
  const ribs = c.hero ? 10 : 8;
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * Math.PI * 2;
    const x = NX + Math.cos(a) * 0.43;
    const y = NY + Math.sin(a) * 0.43;
    add(tube({ path: [[x, y, 1.52], [x, y, 2.33]], radius: 0.028, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), 'trim', nac, { code: TrimCode.TITANIUM });
  }

  // ───── intake: lip, duct (gunmetal throat, then a glowing wall + disc around and behind the fan) ─────
  add(torusZ(R_MOUTH + 0.035, 0.032, 5, around, { pos: [NX, NY, Z_LIP + 0.02] }), 'trim', nac, { code: TrimCode.TITANIUM });
  add(lathe({
    profile: [[Z_LIP, R_MOUTH], [Z_LIP + 0.25, R_MOUTH - 0.012], [Z_FAN - 0.12, R_MOUTH - 0.026]],
    segs: around, center: [NX, NY, 0], flip: true,
  }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(lathe({
    profile: [[Z_FAN - 0.12, R_MOUTH - 0.026], [Z_FAN + 0.04, R_MOUTH - 0.034], [Z_FAN + 0.2, R_MOUTH - 0.1]],
    segs: around, center: [NX, NY, 0], flip: true,
  }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
  // glow disc behind the blades: its normal faces the mouth (-Z)
  add(lathe({ profile: [[Z_FAN + 0.2, 0.01], [Z_FAN + 0.2, R_MOUTH - 0.1]], segs: c.seg(14, 10), center: [NX, NY, 0] }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
  add(ellipsoid(0.09, 0.09, 0.2, 8, { pos: [NX, NY, Z_FAN + 0.22] }), 'trim', nac, { code: TrimCode.GUNMETAL });

  // ───── fan (spins): broad pitched blades, a nose spinner, glowing blade edges and tip ring ─────
  const blades = c.hero ? 9 : 6;
  add(ellipsoid(0.11, 0.11, 0.26, c.seg(8, 8), { pos: [NX, NY, Z_FAN - 0.1] }), 'trim', p.fan, { code: TrimCode.TITANIUM });
  if (c.hero) add(torusZ(0.115, 0.022, 4, 14, { pos: [NX, NY, Z_FAN + 0.02] }), 'trim', p.fan, { code: TrimCode.GUNMETAL });
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const place = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      xf(g, { pos: [0.08, 0, -0.1], rot: [0.9, 0, 0] });
      return xf(g, { axisAngle: [[0, 0, 1], a], pos: [NX, NY, Z_FAN] });
    };
    add(place(wing({ span: 0.37, rootChord: 0.21, tipChord: 0.16, thickness: 0.075, tipThickness: 0.06, twist: -0.2, stations: 3, half: c.hero ? 4 : 3 })), 'trim', p.fan, { code: TrimCode.MATTE });
    // glowing leading edge of every blade
    add(place(wing({ span: 0.37, rootChord: 0.032, tipChord: 0.03, thickness: 0.55, tipThickness: 0.55, twist: -0.2, flat: true, roundTip: false, stations: 2, half: 2 })), 'emissive', p.fan, { code: EmissiveCode.RAMP, aux: [0.5, 2.8] });
  }
  add(torusZ(R_MOUTH - 0.06, 0.02, 3, c.seg(18, 16), { pos: [NX, NY, Z_FAN] }), 'emissive', p.fan, { code: EmissiveCode.RAMP, aux: [0.5, 3.0] });

  // ───── jaws: closed two-piece hooked beak in the rest pose ─────
  // The seam sits below the axis: a tall upper jaw and a shallow chin scoop, so the open mouth is not masked by the chin.
  const SEAM = NY - 0.2;
  const jaw = (up: boolean): THREE.BufferGeometry => {
    const rm = R_MOUTH + 0.025;
    // section of the cone (axis-centred circle of radius r at offset dy) cut by the flat seam plane
    const e = (dz: number, r: number, dy: number): SectionStation => {
      const ay = NY + dy;
      const hw = Math.sqrt(Math.max(1e-4, r * r - (SEAM - ay) * (SEAM - ay)));
      if (up) {
        if (ay - r >= SEAM - 0.03) return { z: Z_LIP + dz, cx: NX, cy: ay, rx: r, rt: r, rb: r, n: 2.3 };
        return { z: Z_LIP + dz, cx: NX, cy: SEAM, rx: Math.max(0.03, hw), rt: ay + r - SEAM, rb: 0.03, n: 2.3 };
      }
      return { z: Z_LIP + dz, cx: NX, cy: SEAM, rx: Math.max(0.03, hw), rt: 0.03, rb: SEAM - (ay - r), n: 2.3 };
    };
    const st = up
      ? [e(-1.1, 0.02, -0.12), e(-0.98, 0.1, -0.1), e(-0.76, 0.25, -0.06), e(-0.46, 0.4, -0.02), e(-0.1, rm - 0.04, 0), e(0.03, rm, 0)]
      : [e(-0.6, 0.27, 0), e(-0.5, 0.37, 0), e(-0.36, 0.44, 0), e(-0.18, 0.5, 0), e(-0.06, rm - 0.015, 0), e(0.03, rm, 0)];
    return fuselage({ stations: st, around, capEnd: true });
  };
  add(jaw(true), 'paint', p.jawU, { code: PaintCode.PRIMARY });
  add(jaw(false), 'paint', p.jawL, { code: PaintCode.PRIMARY });
  // hazard-yellow beak tips
  add(ellipsoid(0.05, 0.05, 0.16, 7, { pos: [NX, NY - 0.12, Z_LIP - 1.04] }), 'paint', p.jawU, { code: PaintCode.SECONDARY });
  add(ellipsoid(0.045, 0.04, 0.1, 6, { pos: [NX, SEAM - 0.07, Z_LIP - 0.58] }), 'paint', p.jawL, { code: PaintCode.SECONDARY });

  // ───── flank rail for the gantry block ─────
  add(pillow(0.1, 0.14, 1.7, 0.4, 3, { pos: [NX + 0.455, 1.28, 1.35] }), 'trim', nac, { code: TrimCode.TITANIUM });
  if (c.hero) {
    // bolt heads around the collars
    for (const [z, r] of [[-0.99, 0.585], [1.435, 0.485], [2.38, 0.495]] as const) {
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        add(ellipsoid(0.016, 0.016, 0.016, 5, { pos: [NX + Math.cos(a) * r, NY + Math.sin(a) * r, z] }), 'trim', nac, { code: TrimCode.CHROME });
      }
    }
  }

  // ───── afterburner nozzle + plume (rides the nacelle part) ─────
  nozzleBell(c, { at: [sx * NX, NY, Z_EXIT], radius: 0.5, length: 0.62, part: nac, plumeLength: 7, shock: 6 });
}

/** Cheap flat box (8 triangles) of size w x h x d centred at `at`, rotated by Euler `rot`. */
function box(w: number, h: number, d: number, at: V3, rot: V3 = [0, 0, 0]): THREE.BufferGeometry {
  const g = wing({ span: w, rootChord: d, tipChord: d, thickness: h / d, tipThickness: h / d, flat: true, roundTip: false, stations: 2, half: 2 });
  xf(g, { pos: [-w / 2, 0, -d / 2] });
  return xf(g, { rot, pos: [at[0], at[1], at[2]] });
}

/**
 * Static docking cradles under the nacelle (they stay on the hull when the nacelle lifts and swings out): a base flange bolted
 * to the deck, a narrow carbon pedestal, two hazard cheek clamps that hug the nacelle, and a rail along the deck that ties the
 * cradles together. `deckAt(z)` = hull deck height at x ~ NX.
 */
export function buildCradles(c: CraftBuilder, deckAt: (z: number) => number): void {
  const nacR = (z: number): number => (z < 1 ? 0.5 : 0.465);
  for (const z of [0.05, 2.0]) {
    const y0 = deckAt(z);
    const r = nacR(z);
    const bottom = NY - r + 0.02;
    c.addMirrored('trim', box(0.64, 0.06, 0.66, [NX, y0, z]), { code: TrimCode.TITANIUM });
    c.addMirrored('trim', box(0.3, bottom - (y0 + 0.03), 0.4, [NX, (bottom + y0 + 0.03) / 2, z]), { code: TrimCode.CARBON });
    const th = 0.6;
    for (const sd of [1, -1] as const) {
      const rc = r + 0.025;
      const g = box(0.3, 0.06, 0.5, [NX + sd * rc * Math.sin(th), NY - rc * Math.cos(th), z], [0, 0, sd * th]);
      c.addMirrored('trim', g, { code: TrimCode.HAZARD });
    }
  }
  const rail: V3[] = [-0.4, 1.0, 2.5].map((z) => [NX, deckAt(z) + 0.05, z] as V3);
  c.addMirrored('trim', tube({ path: rail, radius: 0.032, radial: c.seg(5, 4), along: 2, capStart: true, capEnd: true }), { code: TrimCode.TITANIUM });
}
