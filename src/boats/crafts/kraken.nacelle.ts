/**
 * KRAKEN-9 nacelle: a colossal turbofan pod. Bell-mouth intake with a titanium lip, a hinged two-piece nose cone (the jaws)
 * that opens onto a glowing spinning fan, armoured fan housing with hazard collars, an exposed turbine section (ribs around a
 * glowing gunmetal core), an afterburner can and a big bell nozzle that carries the plume.
 * Everything is authored on the starboard side and mirrored for the port side.
 */
import type * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import type { PartId } from '../kit/rig';
import { ellipsoid, fuselage, lathe, pillow, torusZ, tube, wing, type SectionStation } from '../kit/shapes';
import { fnOf, type V3 } from '../kit/spline';
import { B0, NX, NY, R_MOUTH, Z_EXIT, Z_FAN, Z_LIP } from './kraken.layout';

export interface NacelleParts { nac: PartId; jawU: PartId; jawL: PartId; fan: PartId }

type Group = Parameters<CraftBuilder['add']>[0];

/** A raised collar band on the nacelle: thin wall with softened edges (a lathe about the nacelle axis). */
function band(z0: number, z1: number, r: number, lift: number, segs: number, bevel = 0.02): THREE.BufferGeometry {
  return lathe({
    profile: [[z0, r - 0.01], [z0 + bevel * 0.5, r + lift * 0.75], [z0 + bevel, r + lift], [z1 - bevel, r + lift], [z1 - bevel * 0.5, r + lift * 0.75], [z1, r - 0.01]],
    segs, center: [NX, NY, 0],
  });
}

export function buildNacelle(c: CraftBuilder, sx: 1 | -1, p: NacelleParts): void {
  const add = (g: THREE.BufferGeometry, group: Group, part: PartId, opts: { code?: number; aux?: readonly [number, number] } = {}): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part, ...opts });
  };
  const around = c.seg(22, 14);
  const nac = p.nac;

  // ───── outer body: fan housing + core fairing (fore), afterburner can (aft) ─────
  const rFore = fnOf([[Z_LIP, 0.545], [Z_LIP + 0.14, 0.57], [-0.95, 0.565], [-0.3, 0.53], [0.4, 0.49], [1.0, 0.47], [1.55, 0.455]]);
  const zFore = [Z_LIP, Z_LIP + 0.14, -0.95, -0.55, -0.1, 0.4, 1.0, 1.55];
  const fore = fuselage({
    stations: zFore.map((z): SectionStation => ({ z, cx: NX, cy: NY, rx: rFore(z), n: 2 })),
    around, subdivide: c.hero ? 1 : 0, capEnd: true,
  });
  add(fore, 'paint', nac, { code: PaintCode.PRIMARY });
  const rAft = fnOf([[2.3, 0.465], [2.75, 0.49], [3.1, 0.44], [3.32, 0.37]]);
  const zAft = [2.3, 2.75, 3.1, 3.32];
  add(fuselage({
    stations: zAft.map((z): SectionStation => ({ z, cx: NX, cy: NY, rx: rAft(z), n: 2 })),
    around, subdivide: c.hero ? 1 : 0, capStart: true,
  }), 'paint', nac, { code: PaintCode.PRIMARY });

  // collars: hazard bands on the fan housing and the afterburner can, titanium rings between
  add(band(-1.12, -0.9, 0.57, 0.014, around), 'trim', nac, { code: TrimCode.HAZARD });
  add(band(0.55, 0.75, 0.484, 0.02, around), 'trim', nac, { code: TrimCode.TITANIUM });
  add(band(1.3, 1.55, 0.46, 0.025, around), 'trim', nac, { code: TrimCode.HAZARD });
  add(band(2.3, 2.5, 0.465, 0.025, around), 'trim', nac, { code: TrimCode.HAZARD });
  add(band(2.9, 3.0, 0.475, 0.02, around), 'trim', nac, { code: TrimCode.TITANIUM });

  // ───── exposed turbine core between the halves ─────
  add(lathe({
    profile: [[1.55, 0.3], [1.72, 0.34], [1.95, 0.31], [2.18, 0.34], [2.3, 0.3]], segs: around, center: [NX, NY, 0], capStart: true, capEnd: true,
  }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(torusZ(0.345, 0.03, 5, around, { pos: [NX, NY, 1.93] }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.3, 4.2] });
  const ribs = c.hero ? 10 : 8;
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * Math.PI * 2;
    const x = NX + Math.cos(a) * 0.435;
    const y = NY + Math.sin(a) * 0.435;
    add(tube({ path: [[x, y, 1.5], [x, y, 1.9], [x, y, 2.35]], radius: 0.028, radial: c.seg(6, 5), along: 1, capStart: true, capEnd: true }), 'trim', nac, { code: TrimCode.TITANIUM });
  }

  // ───── intake: lip, duct, glow core ─────
  add(torusZ(R_MOUTH + 0.035, 0.032, 6, around, { pos: [NX, NY, Z_LIP + 0.02] }), 'trim', nac, { code: TrimCode.TITANIUM });
  add(lathe({
    profile: [[Z_LIP, R_MOUTH], [Z_LIP + 0.3, R_MOUTH - 0.01], [Z_FAN + 0.05, R_MOUTH - 0.03], [Z_FAN + 0.22, R_MOUTH - 0.08]],
    segs: around, center: [NX, NY, 0], flip: true,
  }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(lathe({ profile: [[Z_FAN + 0.21, 0.01], [Z_FAN + 0.21, R_MOUTH - 0.08]], segs: c.seg(16, 10), center: [NX, NY, 0], flip: true }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
  // static centre cone behind the fan hub
  add(ellipsoid(0.09, 0.09, 0.2, c.seg(10, 8), { pos: [NX, NY, Z_FAN + 0.22] }), 'trim', nac, { code: TrimCode.TITANIUM });

  // ───── fan (spins) ─────
  const blades = c.hero ? 14 : 10;
  add(ellipsoid(0.1, 0.1, 0.17, c.seg(12, 8), { pos: [NX, NY, Z_FAN - 0.03] }), 'trim', p.fan, { code: TrimCode.TITANIUM });
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const blade = wing({ span: 0.37, rootChord: 0.2, tipChord: 0.15, thickness: 0.09, tipThickness: 0.06, twist: -0.5, stations: 3, half: 4 });
    xf(blade, { pos: [0.07, 0, -0.08], rot: [0.95, 0, 0] });
    xf(blade, { axisAngle: [[0, 0, 1], a], pos: [NX, NY, Z_FAN] });
    add(blade, 'trim', p.fan, { code: TrimCode.GUNMETAL });
  }
  add(torusZ(R_MOUTH - 0.045, 0.016, 4, c.seg(26, 18), { pos: [NX, NY, Z_FAN] }), 'emissive', p.fan, { code: EmissiveCode.RAMP, aux: [0.4, 5] });

  // ───── jaws: closed two-piece nose cone in the rest pose ─────
  const jaw = (up: boolean): THREE.BufferGeometry => {
    const e = (z: number, r: number): SectionStation => ({ z, cx: NX, cy: NY, rx: r, rt: up ? r : 0, rb: up ? 0 : r, n: 2.3 });
    const r0 = R_MOUTH + 0.02;
    return fuselage({
      stations: [e(Z_LIP - 0.85, 0.03), e(Z_LIP - 0.76, 0.14), e(Z_LIP - 0.56, 0.29), e(Z_LIP - 0.3, 0.42), e(Z_LIP - 0.06, r0 - 0.04), e(Z_LIP + 0.03, r0)],
      around, capEnd: true,
    });
  };
  add(jaw(true), 'paint', p.jawU, { code: PaintCode.SECONDARY });
  add(jaw(false), 'paint', p.jawL, { code: PaintCode.SECONDARY });

  // ───── aft collar lug for the brace link, flank pad for the gantry hinge ─────
  add(pillow(0.22, 0.2, 0.34, 0.5, 3, { pos: [B0[0] - 0.03, B0[1], B0[2]] }), 'trim', nac, { code: TrimCode.HAZARD });

  // ───── afterburner nozzle + plume (rides the nacelle part) ─────
  nozzleBell(c, { at: [sx * NX, NY, Z_EXIT], radius: 0.5, length: 0.62, part: nac, plumeLength: 7, shock: 6 });
}

/** Static cradle pads under the nacelle (stay on the hull when the nacelle swings out). */
export function buildCradles(c: CraftBuilder, hullY: number): void {
  for (const z of [0.05, 2.0]) {
    const g = pillow(0.55, 0.2, 0.55, 0.45, 3, { pos: [NX, hullY + 0.07, z] });
    c.addMirrored('trim', g, { code: TrimCode.HAZARD });
  }
}

export type { V3 };
