/**
 * 04 BARRACUDA X: twin-step canard interceptor (Pro benchmark), a shark / barracuda predator.
 *
 * Morph (spec): "Forward aero-canards angle downward; the dorsal spine lifts on hydraulic struts exposing glowing
 * twin ramjet chambers and tall twin rudder fins."
 *
 * Rig (8 morph parts + 2 spinners, identical for rival / hero):
 *   jaw        lower-jaw splitter drops open                       [0.00, 0.30]
 *   canard R/L pectoral fins unfold off the topsides, tips bite     [0.04, 0.46]
 *   spine      dorsal spine fairing lifts on four hydraulic struts  [0.24, 0.70]
 *   fin R/L    twin rudder fins swing up from the afterdeck, canted [0.52, 0.96]
 *   ramjet R/L chambers telescope aft, interiors ignite             [0.58, 1.00]
 *   vane R/L   (spin only) swirl vanes inside each chamber
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell, scoop } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts, type HullPoint } from '../kit/hull';
import { ROOT, type PartId } from '../kit/rig';
import { capsuleZ, cylinderZ, ellipsoid, fuselage, lathe, pillow, torusZ, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

/** Zip a value list onto a t list. */
const zip = (T: readonly number[], v: readonly number[]): Knots => T.map((t, i) => [t, v[i]] as const);

/** Orthonormal frame for a wing authored span +X, chord +Z, thickness +Y: returns the matrix mapping it to (span, chord). */
function wingBasis(span: V3, chord: V3): THREE.Matrix4 {
  const x = new THREE.Vector3(...span).normalize();
  const z = new THREE.Vector3(...chord);
  z.addScaledVector(x, -z.dot(x)).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

/** Single axis / angle rotation that takes the stowed wing frame to the deployed one. */
function relativeRotation(stow: THREE.Matrix4, dep: THREE.Matrix4): { axis: V3; angle: number } {
  const q = new THREE.Quaternion().setFromRotationMatrix(dep.clone().multiply(stow.clone().transpose()));
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const angle = 2 * Math.acos(Math.min(1, q.w));
  const s = Math.sqrt(Math.max(1e-12, 1 - q.w * q.w));
  return { axis: [q.x / s, q.y / s, q.z / s], angle };
}

export const barracudaCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L;
    const bowLen = 0.45; // splitter reaches past the snout
    const z0 = -L / 2 + bowLen;
    const HL = L - bowLen;

    // ───────────── hull control lines ─────────────
    const T = [0, 0.03, 0.1, 0.18, 0.26, 0.38, 0.52, 0.7, 0.85, 1.0];
    const sheerX = [0, 0.07, 0.24, 0.46, 0.7, 0.96, 1.1, 1.2, 1.19, 1.12];
    const sheerY = [0.4, 0.4, 0.41, 0.42, 0.43, 0.42, 0.4, 0.38, 0.37, 0.36];
    const chineX = [0, 0.05, 0.19, 0.38, 0.62, 0.9, 1.04, 1.12, 1.1, 1.03];
    const chineY = [0.24, 0.19, 0.12, 0.07, 0.04, 0.02, 0.0, -0.02, -0.03, -0.03];
    const flankX = sheerX.map((s, i) => (s + chineX[i]) / 2 + 0.03 * Math.min(1, s / 0.9));
    const flankY = sheerY.map((s, i) => (s + chineY[i]) / 2);
    const edgeX = sheerX.map((s) => s * 0.9);
    const edgeY = sheerY.map((s, i) => s + [0.02, 0.03, 0.06, 0.08, 0.09, 0.09, 0.09, 0.09, 0.09, 0.09][i]);
    const crownY = [0.43, 0.45, 0.51, 0.57, 0.61, 0.66, 0.67, 0.66, 0.63, 0.6];
    const strakeX = [0, 0.02, 0.1, 0.2, 0.32, 0.46, 0.54, 0.58, 0.58, 0.55];

    const points: HullPoint[] = [
      { x: 0, y: zip(T, crownY) }, // 0 deck centreline
      { x: zip(T, edgeX), y: zip(T, edgeY) }, // 1 deck edge
      { x: zip(T, sheerX), y: zip(T, sheerY), sharp: true }, // 2 sheer
      { x: zip(T, flankX), y: zip(T, flankY) }, // 3 flank (slight tumblehome bulge)
      { x: zip(T, chineX), y: zip(T, chineY), sharp: true }, // 4 chine
      {
        x: zip(T, strakeX),
        y: [[0, 0.16], [0.1, -0.05], [0.26, -0.22], [0.5, -0.3], [0.545, -0.3], [0.565, -0.2], [0.75, -0.22], [0.77, -0.12], [1, -0.12]],
        sharp: true,
      }, // 5 bottom strake (twin-step bottom)
      {
        x: 0,
        y: [[0, 0.22], [0.1, -0.12], [0.26, -0.34], [0.5, -0.44], [0.545, -0.44], [0.565, -0.3], [0.75, -0.32], [0.77, -0.2], [1, -0.2]],
        sharp: true,
      }, // 6 keel
    ];
    const hull: HullLoftOpts = {
      length: HL, z0, stations: c.seg(38, 30), spans: [3, 3, 2, 2, 1, 1], capStern: true, points,
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    const crown = fnOf(zip(T, crownY));
    const deckY = (z: number): number => crown((z - z0) / HL);
    const sheerXf = fnOf(zip(T, sheerX));
    const sheerYf = fnOf(zip(T, sheerY));
    const edgeXf = fnOf(zip(T, edgeX));
    const edgeYf = fnOf(zip(T, edgeY));
    void sheerXf; void sheerYf;

    // ───────────── sheer rails + chine strakes (exposed carbon) ─────────────
    const rt = Array.from({ length: c.seg(24, 16) }, (_, i) => 0.05 + (i / (c.seg(24, 16) - 1)) * 0.94);
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 2, side, rt, [0.012, 0.014, 0]), radius: 0.03, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.CARBON });
      c.add('trim', tube({ path: hullPath(hull, 4, side, rt.slice(3), [0.016, 0.02, 0]), radius: 0.028, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.CARBON });
    }

    // ───────────── foredeck carbon crest + cockpit ─────────────
    const cz = -0.62;
    const crestSt = [-3.75, -3.2, -2.5, -1.9].map((z, i) => ({
      z, cx: 0, cy: deckY(z) + 0.012, rx: [0.03, 0.1, 0.16, 0.19][i], rt: [0.012, 0.03, 0.04, 0.04][i], rb: 0.03, n: 2.6,
    }));
    c.add('trim', fuselage({ stations: crestSt, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { code: TrimCode.CARBON });
    canopy(c, { at: [0, deckY(cz) - 0.005, cz], length: 2.3, width: 0.88, height: 0.5, rake: 0.7 });

    // ───────────── lower-jaw splitter (jaw part) ─────────────
    const jaw = c.part({ name: 'jaw', pivot: [0, 0.16, -3.3], axis: [1, 0, 0], angle: -0.42, window: [0, 0.3], ease: 'out' });
    const jawSt = [-4.4, -4.28, -4.05, -3.7, -3.35, -3.05].map((z, i) => ({
      z, cx: 0, cy: [0.2, 0.19, 0.17, 0.15, 0.145, 0.15][i], rx: [0.012, 0.07, 0.16, 0.22, 0.24, 0.2][i], rt: [0.01, 0.02, 0.026, 0.03, 0.03, 0.03][i], rb: 0.03, n: 3.2,
    }));
    c.add('trim', fuselage({ stations: jawSt, around: c.seg(12, 8), subdivide: c.hero ? 1 : 0, capEnd: true }), { part: jaw, code: TrimCode.CARBON });
    // accent-painted tip + hinge barrel
    c.add('paint', ellipsoid(0.035, 0.022, 0.2, c.seg(10, 6), { pos: [0, 0.196, -4.28] }), { part: jaw, code: PaintCode.ACCENT });
    c.add('trim', cylinderZ(0.035, 0.035, 0.46, 8, true, { rot: [0, Math.PI / 2, 0], pos: [-0.23, 0.16, -3.3] }), { code: TrimCode.TITANIUM });

    // ───────────── canard pectoral fins ─────────────
    // Stowed: lie against the topsides (flank panel) raked back like folded fins. Deployed: angle out and down.
    const tF = (t: number, u: number): V3 => {
      // point on the starboard flank panel at station t, fraction u down from the sheer toward the chine
      const s = hullPath(hull, 2, 1, [t])[0];
      const k = hullPath(hull, 4, 1, [t])[0];
      return [s[0] + (k[0] - s[0]) * u, s[1] + (k[1] - s[1]) * u, s[2]];
    };
    const cP1 = tF(0.13, 0.3);
    const cP2 = tF(0.3, 0.3);
    const cNormal = new THREE.Vector3(0.96, 0.18, 0);
    const cOff = 0.026;
    const cPivot: V3 = [cP1[0] + cNormal.x * cOff, cP1[1] + cNormal.y * cOff, cP1[2]];
    const cTip: V3 = [cP2[0] + cNormal.x * cOff, cP2[1] + cNormal.y * cOff, cP2[2]];
    const stowSpan: V3 = [cTip[0] - cPivot[0], cTip[1] - cPivot[1], cTip[2] - cPivot[2]];
    const cStow = wingBasis(stowSpan, [-0.05, -1, 0]);
    const cDep = wingBasis([0.69, -0.66, 0.3], [0, 0.2, 1]);
    const cRot = relativeRotation(cStow, cDep);
    const canard = c.pair({
      name: 'canard', pivot: cPivot, axis: cRot.axis, angle: cRot.angle, window: [0.04, 0.46], ease: 'out',
    });
    const canSpan = Math.hypot(...stowSpan);
    const cw = wing({
      span: canSpan, rootChord: 0.4, tipChord: 0.13, sweep: 0.0, thickness: 0.09, tipThickness: 0.07, camber: 0.0,
      stations: c.seg(6, 5), half: c.seg(7, 5),
    });
    cw.applyMatrix4(cStow.clone().setPosition(cPivot[0], cPivot[1], cPivot[2]));
    c.addPair('trim', cw, canard, { code: TrimCode.CARBON });
    // hinge boss
    c.addPair('trim', ellipsoid(0.055, 0.055, 0.09, c.seg(10, 8), { pos: [cPivot[0] - 0.005, cPivot[1], cPivot[2] + 0.04] }), canard, { code: TrimCode.TITANIUM });

    // ───────────── dorsal spine (lifts) ─────────────
    const spine = c.part({ name: 'spine', pivot: [0, 0.6, 2.4], slide: [0, 0.9, 0], window: [0.24, 0.7], ease: 'smooth' });
    const spZ = [0.62, 0.8, 1.1, 1.6, 2.2, 2.9, 3.5, 3.9, 4.12];
    const spRx = [0.2, 0.36, 0.52, 0.64, 0.68, 0.62, 0.5, 0.36, 0.18];
    const spH = [0.06, 0.22, 0.42, 0.52, 0.55, 0.5, 0.38, 0.22, 0.08];
    const spSt = spZ.map((z, i) => ({ z, cx: 0, cy: deckY(z) - 0.02, rx: spRx[i], rt: spH[i] + 0.02, rb: 0.05, n: 2.6 }));
    c.add('paint', fuselage({ stations: spSt, around: c.seg(18, 12), subdivide: c.hero ? 2 : 1, capStart: true, capEnd: true }), { part: spine, code: PaintCode.LIVERY });
    // carbon crest ridge on top of the spine
    const crestSp = spZ.slice(1, -1).map((z, i) => ({ z, cx: 0, cy: deckY(z) - 0.02 + spH[i + 1] - 0.02, rx: 0.07 * (spRx[i + 1] / 0.6), rt: 0.06, rb: 0.04, n: 2.4 }));
    c.add('trim', fuselage({ stations: crestSp, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { part: spine, code: TrimCode.CARBON });
    // underside panel (carbon) so the lifted spine looks finished
    c.add('trim', pillow(1.0, 0.03, 3.1, 0.35, 3, { pos: [0, deckY(2.4) - 0.085, 2.4] }), { part: spine, code: TrimCode.CARBON });

    // hydraulic struts: sleeves stay on the hull, chrome rods ride the spine
    const struts: [number, number, number][] = [[0.5, 1.6, 0.26], [-0.5, 1.6, 0.26], [0.5, 3.1, 0.24], [-0.5, 3.1, 0.24]];
    for (const [sx, sz, top] of struts) {
      const yd = deckY(sz);
      c.add('trim', tube({ path: [[sx, yd - 0.05, sz], [sx, yd + top, sz]], radius: 0.042, radial: c.seg(10, 8), along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
      c.add('trim', torusZ(0.05, 0.012, 6, c.seg(14, 10), { rot: [Math.PI / 2, 0, 0], pos: [sx, yd + top, sz] }), { code: TrimCode.CHROME });
      c.add('trim', tube({ path: [[sx, yd - 0.7, sz], [sx, yd + 0.48, sz]], radius: 0.024, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: spine, code: TrimCode.CHROME });
    }

    // ───────────── ramjets ─────────────
    const px = 0.26;
    const rr = 0.17;
    const pyAt = (z: number): number => deckY(z) + 0.2;
    void pyAt;
    const py = 0.84;
    const ramjet = c.pair({ name: 'ramjet', pivot: [px, py, 3.0], slide: [0, 0, 0.26], window: [0.58, 1.0], ease: 'out' });
    const vane = c.pair({ name: 'vane', parentPair: ramjet, pivot: [px, py, 1.6], spin: { axis: [0, 0, 1], rate: 16 } });
    const shell = lathe({
      profile: [[1.3, rr * 1.12, true], [1.36, rr * 1.04], [1.6, rr * 1.1], [2.3, rr * 1.15], [2.95, rr * 1.06], [3.5, rr * 0.95], [3.72, 0.156]],
      segs: c.seg(18, 12), center: [px, py, 0],
    });
    c.addPair('trim', shell, ramjet, { code: TrimCode.GUNMETAL });
    c.addPair('trim', torusZ(rr * 1.1, 0.02, 6, c.seg(18, 12), { pos: [px, py, 1.31] }), ramjet, { code: TrimCode.CARBON });
    c.addPair('emissive', lathe({
      profile: [[1.33, rr * 1.0], [1.55, rr * 0.9], [2.0, rr * 0.55], [2.5, rr * 0.2]], segs: c.seg(16, 10), center: [px, py, 0], flip: true,
    }), ramjet, { code: EmissiveCode.RAMP, aux: [0.3, 3.4] });
    for (const zr of [1.85, 2.4, 2.95]) {
      c.addPair('emissive', torusZ(rr * 1.16 + (zr > 2.8 ? -0.02 : 0), 0.011, 5, c.seg(18, 12), { pos: [px, py, zr] }), ramjet, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
    }
    c.addPair('emissive', tube({ path: [[px, py + rr * 1.18, 1.5], [px, py + rr * 1.2, 2.5], [px, py + rr * 1.05, 3.5]], radius: 0.012, radial: c.seg(6, 5), along: 3 }), ramjet, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
    // swirl vanes
    const nv = c.hero ? 8 : 6;
    for (let i = 0; i < nv; i++) {
      const a = (i / nv) * Math.PI * 2;
      const v = wing({ span: rr * 0.86, rootChord: 0.16, tipChord: 0.1, thickness: 0.06, twist: 0.7, stations: 3, half: 4, flat: true });
      xf(v, { pos: [rr * 0.1, 0, -0.08], axisAngle: [[0, 0, 1], a] });
      xf(v, { pos: [px, py, 1.62] });
      c.addPair('emissive', v, vane, { code: EmissiveCode.RAMP, aux: [0.4, 3.8] });
    }
    c.addPair('trim', ellipsoid(0.04, 0.04, 0.09, c.seg(10, 8), { pos: [px, py, 1.6] }), vane, { code: TrimCode.TITANIUM });
    // engine cradles (static)
    for (const sx of [1, -1] as const) {
      for (const zc of [1.7, 2.9]) {
        c.add('trim', pillow(0.34, 0.2, 0.1, 0.5, 3, { pos: [sx * px, deckY(zc) + 0.05, zc] }), { code: TrimCode.GUNMETAL });
      }
    }
    for (const sx of [1, -1] as const) {
      const part = sx > 0 ? ramjet.R : ramjet.L;
      nozzleBell(c, { at: [sx * px, py, 4.4], radius: 0.2, length: 0.72, part, plumeLength: 5.2, shock: 6 });
    }

    // ───────────── rudder fins ─────────────
    const fx = 0.66;
    const fz = 3.62;
    const fy = deckY(fz) - 0.045 + (edgeYf((fz - z0) / HL) - deckY(fz)) * 0.0;
    void edgeXf;
    const fStow = wingBasis([0, 0, -1], [0, 1, 0]);
    const fDep = wingBasis([0.26, 0.93, 0.27], [0, 0.28, 1]);
    const fRot = relativeRotation(fStow, fDep);
    const fin = c.pair({ name: 'fin', pivot: [fx, fy, fz], axis: fRot.axis, angle: fRot.angle, slide: [0, 0.08, 0.18], window: [0.52, 0.96], ease: 'smooth' });
    const fw = wing({
      span: 1.08, rootChord: 0.5, tipChord: 0.22, sweep: 0.08, thickness: 0.07, tipThickness: 0.05, stations: c.seg(7, 5), half: c.seg(7, 5),
    });
    fw.applyMatrix4(fStow.clone().setPosition(fx, fy, fz));
    c.addPair('trim', fw, fin, { code: TrimCode.CARBON });
    c.addPair('trim', cylinderZ(0.04, 0.04, 0.2, 8, true, { rot: [0, Math.PI / 2, 0], pos: [fx - 0.1, fy + 0.02, fz] }), fin, { code: TrimCode.TITANIUM });

    // ───────────── transom + anchors ─────────────
    ledBar(c, { at: [0, 0.36, L / 2 + 0.002], width: 1.5, height: 0.06, curve: 0.03 });
    c.sternAnchor([0, 0.15, L / 2]);
    const chL = hullPath(hull, 4, -1, [0.22])[0];
    const chR = hullPath(hull, 4, 1, [0.22])[0];
    c.chines(chL, chR);
    c.cockpit([0, deckY(-2.1) + 0.9, -2.1]);
    void scoop; void conduit; void capsuleZ; void ROOT;
    void (0 as unknown as PartId);
  },
};
