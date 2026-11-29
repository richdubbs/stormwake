/**
 * 04 BARRACUDA X: twin-step canard interceptor (Pro benchmark), a shark / barracuda predator.
 *
 * Morph (spec): "Forward aero-canards angle downward; the dorsal spine lifts on hydraulic struts exposing glowing
 * twin ramjet chambers and tall twin rudder fins."
 *
 * Rig (8 morph parts + 2 spinners, identical for rival / hero):
 *   jaw        lower-jaw splitter drops open                        [0.00, 0.30]
 *   canard R/L folded pectoral fins swing out and bite the water    [0.04, 0.46]
 *   spine      dorsal spine fairing lifts on four hydraulic struts  [0.24, 0.70]
 *   fin R/L    twin rudder strakes flip up into tall canted fins    [0.52, 0.96]
 *   ramjet R/L chambers telescope aft, interiors ignite             [0.58, 1.00]
 *   vane R/L   (spin only) swirl vanes inside each chamber
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, ledBar, nozzleBell, scoop } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts, type HullPoint } from '../kit/hull';
import { cylinderZ, ellipsoid, fuselage, lathe, pillow, torusZ, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

/** Zip a value list onto a t list. */
const zip = (T: readonly number[], v: readonly number[]): Knots => T.map((t, i) => [t, v[i]] as const);

/** Matrix mapping a wing authored span +X / chord +Z / thickness +Y onto (span, chord) directions. */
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
    const bowLen = 0.45; // the lower-jaw splitter reaches past the snout
    const z0 = -L / 2 + bowLen;
    const HL = L - bowLen;

    // ───────────── hull control lines ─────────────
    const T = [0, 0.03, 0.1, 0.18, 0.26, 0.38, 0.52, 0.62, 0.7, 0.85, 1.0];
    const sheerX = [0, 0.06, 0.22, 0.43, 0.68, 0.95, 1.12, 1.19, 1.21, 1.13, 1.0];
    const sheerY = [0.5, 0.49, 0.47, 0.46, 0.45, 0.43, 0.41, 0.4, 0.39, 0.39, 0.4];
    const chineX = [0, 0.04, 0.17, 0.35, 0.6, 0.88, 1.05, 1.11, 1.12, 1.04, 0.92];
    const chineY = [0.27, 0.21, 0.13, 0.08, 0.05, 0.03, 0.01, -0.01, -0.02, -0.02, -0.02];
    const flankX = sheerX.map((s, i) => (s + chineX[i]) / 2 + 0.03 * Math.min(1, s / 0.9));
    const flankY = sheerY.map((s, i) => (s + chineY[i]) / 2);
    const edgeX = sheerX.map((s) => s * 0.9);
    const edgeY = sheerY.map((s, i) => s + [0.01, 0.02, 0.04, 0.06, 0.08, 0.09, 0.09, 0.09, 0.09, 0.09, 0.09][i]);
    const midX = sheerX.map((s) => s * 0.5);
    // the afterdeck is a U-shaped engine well (centre low) that the dorsal spine closes over
    const crownK: Knots = [[0, 0.51], [0.03, 0.52], [0.1, 0.55], [0.18, 0.59], [0.26, 0.63], [0.38, 0.67], [0.52, 0.69], [0.585, 0.67], [0.64, 0.45], [0.72, 0.33], [0.85, 0.3], [1, 0.3]];
    const midK: Knots = [[0, 0.5], [0.03, 0.51], [0.1, 0.52], [0.18, 0.54], [0.26, 0.56], [0.38, 0.57], [0.52, 0.58], [0.585, 0.56], [0.64, 0.5], [0.72, 0.46], [0.85, 0.45], [1, 0.45]];
    const strakeX = [0, 0.02, 0.1, 0.2, 0.32, 0.46, 0.54, 0.58, 0.58, 0.55, 0.5];

    const points: HullPoint[] = [
      { x: 0, y: crownK }, // 0 deck centreline
      { x: zip(T, midX), y: midK }, // 1 deck mid
      { x: zip(T, edgeX), y: zip(T, edgeY) }, // 2 deck edge
      { x: zip(T, sheerX), y: zip(T, sheerY), sharp: true }, // 3 sheer
      { x: zip(T, flankX), y: zip(T, flankY) }, // 4 flank (slight tumblehome bulge)
      { x: zip(T, chineX), y: zip(T, chineY), sharp: true }, // 5 chine
      {
        x: zip(T, strakeX),
        y: [[0, 0.16], [0.1, -0.05], [0.26, -0.22], [0.5, -0.3], [0.545, -0.3], [0.565, -0.2], [0.75, -0.22], [0.77, -0.12], [1, -0.12]],
        sharp: true,
      }, // 6 bottom strake (twin-step bottom)
      {
        x: 0,
        y: [[0, 0.22], [0.1, -0.12], [0.26, -0.34], [0.5, -0.44], [0.545, -0.44], [0.565, -0.3], [0.75, -0.32], [0.77, -0.2], [1, -0.2]],
        sharp: true,
      }, // 7 keel
    ];
    const hull: HullLoftOpts = {
      length: HL, z0, stations: c.seg(40, 32), spans: c.hero ? [3, 3, 2, 3, 3, 1, 1] : [2, 2, 1, 2, 2, 1, 1], capStern: true, points,
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });
    const tOf = (z: number): number => (z - z0) / HL;
    const deckY = (z: number): number => fnOf(crownK)(tOf(z));
    const crownF = fnOf(crownK);
    const sheerXf = fnOf(zip(T, sheerX));
    const edgeXf = fnOf(zip(T, edgeX));
    const edgeYf = fnOf(zip(T, edgeY));

    /** Point on the starboard flank panel (sheer -> flank -> chine) and its outward normal. */
    const flankPt = (t: number, u: number, off = 0): { p: V3; n: V3 } => {
      const s = hullPath(hull, 3, 1, [t])[0];
      const f = hullPath(hull, 4, 1, [t])[0];
      const k = hullPath(hull, 5, 1, [t])[0];
      const [a, b, uu] = u < 0.5 ? [s, f, u * 2] : [f, k, (u - 0.5) * 2];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      const nx = -dy / l, ny = dx / l;
      return { p: [a[0] + dx * uu + nx * off, a[1] + dy * uu + ny * off, a[2]], n: [nx, ny, 0] };
    };

    // ───────────── sheer rails, chine strakes, spray rail (exposed carbon) ─────────────
    const nr = c.seg(26, 18);
    const rt = Array.from({ length: nr }, (_, i) => 0.05 + (i / (nr - 1)) * 0.94);
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 3, side, rt, [0.014, 0.012, 0]), radius: 0.032, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.CARBON });
      c.add('trim', tube({ path: hullPath(hull, 5, side, rt.slice(3), [0.018, 0.016, 0]), radius: 0.03, radial: c.seg(8, 6), along: 1 }), { code: TrimCode.CARBON });
    }

    // ───────────── foredeck carbon crest + cockpit ─────────────
    const cz = -0.62;
    const crestSt = [-3.8, -3.3, -2.6, -2.0].map((z, i) => ({
      z, cx: 0, cy: deckY(z) + 0.012, rx: [0.03, 0.09, 0.14, 0.17][i], rt: [0.012, 0.03, 0.04, 0.04][i], rb: 0.03, n: 2.6,
    }));
    c.add('trim', fuselage({ stations: crestSt, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { code: TrimCode.CARBON });
    canopy(c, { at: [0, deckY(cz) - 0.005, cz], length: 2.3, width: 0.88, height: 0.5, rake: 0.7 });

    // ───────────── lower-jaw splitter (jaw part) ─────────────
    const jaw = c.part({ name: 'jaw', pivot: [0, 0.16, -3.3], axis: [1, 0, 0], angle: -0.42, window: [0, 0.3], ease: 'out' });
    const jawSt = [-4.4, -4.28, -4.05, -3.7, -3.35, -3.05].map((z, i) => ({
      z, cx: 0, cy: [0.2, 0.19, 0.17, 0.15, 0.145, 0.15][i], rx: [0.012, 0.07, 0.16, 0.22, 0.24, 0.2][i], rt: [0.01, 0.02, 0.026, 0.03, 0.03, 0.03][i], rb: 0.03, n: 3.2,
    }));
    c.add('trim', fuselage({ stations: jawSt, around: c.seg(12, 8), subdivide: c.hero ? 1 : 0, capEnd: true }), { part: jaw, code: TrimCode.CARBON });
    c.add('paint', ellipsoid(0.035, 0.022, 0.2, c.seg(10, 6), { pos: [0, 0.196, -4.28] }), { part: jaw, code: PaintCode.ACCENT });
    c.add('trim', cylinderZ(0.035, 0.035, 0.46, 8, true, { rot: [0, Math.PI / 2, 0], pos: [-0.23, 0.16, -3.3] }), { code: TrimCode.TITANIUM });

    // ───────────── canard pectoral fins ─────────────
    // Stowed: folded flat on the bow shoulders, raked back like folded fins. Deployed: swing out and droop, tips biting the water.
    const tC = 0.2;
    const cRootX = edgeXf(tC) + 0.04;
    const cRootZ = zT(tC);
    const cRootY = edgeYf(tC) + 0.03;
    const cPivot: V3 = [cRootX, cRootY, cRootZ];
    const cSpan = 1.5;
    const shoulderSlope = 0.2; // deck falls outboard
    const cStow = wingBasis([0.3, -0.04, 0.95], [-0.95, shoulderSlope * 0.9, 0.3]);
    const cDep = wingBasis([0.82, -0.5, 0.28], [-0.1, 0.18, 1]);
    const cRot = relativeRotation(cStow, cDep);
    const canard = c.pair({
      name: 'canard', pivot: cPivot, axis: cRot.axis, angle: cRot.angle, window: [0.04, 0.46], ease: 'out',
    });
    const cw = wing({
      span: cSpan, rootChord: 0.38, tipChord: 0.12, sweep: 0.0, thickness: 0.09, tipThickness: 0.07, camber: 0.0,
      stations: c.seg(6, 5), half: c.seg(7, 5),
    });
    cw.applyMatrix4(cStow.clone().setPosition(cPivot[0], cPivot[1], cPivot[2]));
    c.addPair('trim', cw, canard, { code: TrimCode.CARBON });
    // hinge pin (vertical)
    c.addPair('trim', cylinderZ(0.05, 0.05, 0.14, 10, true, { rot: [-Math.PI / 2, 0, 0], pos: [cPivot[0] - 0.05, cPivot[1] - 0.07, cPivot[2] + 0.05] }), canard, { code: TrimCode.TITANIUM });

    // ───────────── flank cheek intakes + gill vents ─────────────
    {
      const m = flankPt(0.345, 0.45, 0.01);
      for (const sx of [1, -1] as const) {
        scoop(c, { at: [sx * (m.p[0] + 0.02), m.p[1], m.p[2]], width: 0.3, height: 0.2, depth: 0.8, roll: -sx * 0.12, yaw: -sx * 0.1, glow: true });
      }
    }
    for (const sx of [1, -1] as const) {
      for (let g = 0; g < 4; g++) {
        const t = 0.425 + g * 0.026;
        const a = flankPt(t, 0.12, 0.012);
        const b = flankPt(t + 0.012, 0.85, 0.012);
        const pa: V3 = [sx * a.p[0], a.p[1], a.p[2]];
        const pb: V3 = [sx * b.p[0], b.p[1], b.p[2]];
        const pm: V3 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
        c.add('trim', tube({ path: [pa, pm, pb], radius: 0.018, radiusB: 0.012, radial: 6, along: 2, up: [sx, 0, 0], capStart: true, capEnd: true }), { code: TrimCode.MATTE });
        const ga: V3 = [pa[0] + sx * 0.012, pa[1] - 0.01, pa[2] - 0.004];
        const gb: V3 = [pb[0] + sx * 0.012, pb[1] + 0.01, pb[2] - 0.004];
        c.add('emissive', tube({ path: [ga, gb], radius: 0.008, radiusB: 0.005, radial: 5, along: 1, up: [sx, 0, 0] }), { code: EmissiveCode.RAMP, aux: [0.2, 3.2] });
      }
    }

    // ───────────── dorsal spine (lifts) ─────────────
    const lift = 0.8;
    const spine = c.part({ name: 'spine', pivot: [0, 0.6, 2.4], slide: [0, lift, 0], window: [0.24, 0.7], ease: 'smooth' });
    const spZ = [0.6, 0.8, 1.1, 1.5, 2.0, 2.6, 3.2, 3.7, 3.95];
    const spRx = [0.16, 0.34, 0.52, 0.62, 0.66, 0.63, 0.57, 0.52, 0.5];
    const spTop = [0.66, 0.88, 1.0, 1.06, 1.04, 0.99, 0.93, 0.88, 0.86];
    const spBot = 0.38;
    const spSt = spZ.map((z, i) => ({ z, cx: 0, cy: spBot + 0.05, rx: spRx[i], rt: spTop[i] - spBot - 0.05, rb: 0.05, n: i === spZ.length - 1 ? 3.4 : 2.8 }));
    c.add('paint', fuselage({ stations: spSt, around: c.seg(20, 14), subdivide: c.hero ? 2 : 1, capStart: true, capEnd: true }), { part: spine, code: PaintCode.LIVERY });
    // carbon crest ridge along the top of the spine
    const crestSp = spZ.slice(1).map((z, i) => ({ z, cx: 0, cy: spTop[i + 1] - 0.045, rx: 0.075, rt: 0.06, rb: 0.04, n: 2.4 }));
    c.add('trim', fuselage({ stations: crestSp, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { part: spine, code: TrimCode.CARBON });
    // underside panel (carbon) so the lifted spine looks finished
    c.add('trim', pillow(1.0, 0.03, 3.3, 0.35, 3, { pos: [0, spBot - 0.02, 2.3] }), { part: spine, code: TrimCode.CARBON });
    // ram-air louvres on the spine flanks (dark slots)
    for (const sx of [1, -1] as const) {
      for (let g = 0; g < 3; g++) {
        const z = 1.35 + g * 0.2;
        const x = sx * 0.585;
        c.add('trim', tube({ path: [[x, 0.7, z], [x + sx * 0.005, 0.84, z - 0.07]], radius: 0.014, radiusB: 0.02, radial: 6, along: 1, up: [sx, 0, 0], capStart: true, capEnd: true }), { part: spine, code: TrimCode.MATTE });
      }
    }

    // hydraulic struts: sleeves stay on the hull, chrome rods ride the spine
    const struts: [number, number, number][] = [[0.5, 1.5, 0.74], [-0.5, 1.5, 0.74], [0.5, 3.0, 0.64], [-0.5, 3.0, 0.64]];
    for (const [sx, sz, top] of struts) {
      c.add('trim', tube({ path: [[sx, 0.38, sz], [sx, top, sz]], radius: 0.05, radial: c.seg(10, 8), along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
      c.add('trim', torusZ(0.056, 0.014, 6, c.seg(14, 10), { rot: [Math.PI / 2, 0, 0], pos: [sx, top, sz] }), { code: TrimCode.CHROME });
      c.add('emissive', torusZ(0.054, 0.007, 5, c.seg(14, 10), { rot: [Math.PI / 2, 0, 0], pos: [sx, top - 0.09, sz] }), { code: EmissiveCode.STEADY, aux: [1.2, 0] });
      c.add('trim', tube({ path: [[sx, -0.3, sz], [sx, 0.62, sz]], radius: 0.028, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: spine, code: TrimCode.CHROME });
    }

    // ───────────── ramjets ─────────────
    const px = 0.26;
    const rr = 0.17;
    const py = 0.6;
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
    const nv = c.hero ? 8 : 6;
    for (let i = 0; i < nv; i++) {
      const a = (i / nv) * Math.PI * 2;
      const v = wing({ span: rr * 0.86, rootChord: 0.16, tipChord: 0.1, thickness: 0.06, twist: 0.7, stations: 3, half: 4, flat: true });
      xf(v, { pos: [rr * 0.1, 0, -0.08], axisAngle: [[0, 0, 1], a] });
      xf(v, { pos: [px, py, 1.62] });
      c.addPair('emissive', v, vane, { code: EmissiveCode.RAMP, aux: [0.4, 3.8] });
    }
    c.addPair('trim', ellipsoid(0.04, 0.04, 0.09, c.seg(10, 8), { pos: [px, py, 1.6] }), vane, { code: TrimCode.TITANIUM });
    for (const sx of [1, -1] as const) {
      for (const zc of [1.7, 2.9]) {
        c.add('trim', pillow(0.34, 0.2, 0.1, 0.5, 3, { pos: [sx * px, 0.38, zc] }), { code: TrimCode.GUNMETAL });
      }
    }
    for (const sx of [1, -1] as const) {
      nozzleBell(c, { at: [sx * px, py, 4.4], radius: 0.2, length: 0.72, part: sx > 0 ? ramjet.R : ramjet.L, plumeLength: 5.2, shock: 6 });
    }

    // ───────────── rudder fins ─────────────
    // Stowed: flat carbon strakes lying along the afterdeck edge; deployed: flipped up into tall fins canted outward.
    const fx = 0.9;
    const fz = 3.72;
    const fy = edgeYf(tOf(fz)) + 0.025;
    const fStow = wingBasis([0, 0, -1], [-1, 0, 0]);
    const fDep = wingBasis([0.26, 0.93, 0.27], [0, 0.28, 1]);
    const fRot = relativeRotation(fStow, fDep);
    const fin = c.pair({ name: 'fin', pivot: [fx, fy, fz], axis: fRot.axis, angle: fRot.angle, slide: [0, 0.06, 0.1], window: [0.52, 0.96], ease: 'smooth' });
    const fw = wing({
      span: 1.2, rootChord: 0.46, tipChord: 0.2, sweep: 0.1, thickness: 0.07, tipThickness: 0.05, stations: c.seg(7, 5), half: c.seg(7, 5),
    });
    fw.applyMatrix4(fStow.clone().setPosition(fx, fy, fz));
    c.addPair('trim', fw, fin, { code: TrimCode.CARBON });
    c.addPair('trim', cylinderZ(0.04, 0.04, 0.2, 8, true, { rot: [0, Math.PI / 2, 0], pos: [fx - 0.2, fy + 0.02, fz] }), fin, { code: TrimCode.TITANIUM });

    // ───────────── transom + anchors ─────────────
    ledBar(c, { at: [0, 0.18, L / 2 + 0.002], width: 1.5, height: 0.06, curve: 0.03 });
    c.sternAnchor([0, 0.1, L / 2]);
    const chL = hullPath(hull, 5, -1, [0.22])[0];
    const chR = hullPath(hull, 5, 1, [0.22])[0];
    c.chines(chL, chR);
    c.cockpit([0, crownF(tOf(-2.1)) + 0.9, -2.1]);
    void sheerXf;
  },
};

function zT(t: number): number { return -4.4 + 0.45 + t * (8.8 - 0.45); }
