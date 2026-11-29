/**
 * 04 BARRACUDA X: twin-step canard interceptor (Pro benchmark), a shark / barracuda predator.
 *
 * Morph (spec): "Forward aero-canards angle downward; the dorsal spine lifts on hydraulic struts exposing glowing
 * twin ramjet chambers and tall twin rudder fins."
 *
 * Rig (9 morph parts + 2 spinners, identical for rival / hero):
 *   jaw        lower-jaw splitter drops open                          [0.00, 0.30]
 *   canard R/L folded pectoral fins swing out and bite the water      [0.04, 0.46]
 *   spine      dorsal spine fairing lifts on four hydraulic struts    [0.24, 0.70]
 *   lip        ram-air lip on the spine nose pops up (rides the spine) [0.45, 0.80]
 *   fin R/L    twin rudder strakes flip up into tall canted fins      [0.52, 0.96]
 *   ramjet R/L chambers telescope aft, interiors ignite               [0.58, 1.00]
 *   vane R/L   (spin only) swirl vanes inside each chamber
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell, scoop } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts, type HullPoint } from '../kit/hull';
import { ROOT } from '../kit/rig';
import { cylinderZ, ellipsoid, fuselage, lathe, plate, pillow, torusZ, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

/** Peak HDR level of the lime RAMP glow (the kit whitens very hot emissives, so keep it modest to stay neon-lime). */
const PK = 2.4;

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

/** Transform a wing-local point into the rest frame of a stowed wing placed at `pivot`. */
const wingPoint = (m: THREE.Matrix4, pivot: V3, p: V3): V3 => {
  const v = new THREE.Vector3(...p).applyMatrix4(m);
  return [v.x + pivot[0], v.y + pivot[1], v.z + pivot[2]];
};

export const barracudaCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L;
    const bowLen = 0.45; // the lower-jaw splitter reaches past the snout
    const z0 = -L / 2 + bowLen;
    const HL = L - bowLen;
    const zOf = (t: number): number => z0 + t * HL;
    const tOf = (z: number): number => (z - z0) / HL;

    // ───────────── hull control lines ─────────────
    // The stem is a raked needle: deck, sheer and chine all converge to a point ~0.3 m above the waterline.
    const T = [0, 0.03, 0.1, 0.18, 0.26, 0.38, 0.52, 0.62, 0.7, 0.85, 1.0];
    const sheerX = [0, 0.05, 0.17, 0.34, 0.6, 0.93, 1.12, 1.19, 1.21, 1.13, 1.0];
    const sheerY = [0.31, 0.38, 0.45, 0.47, 0.46, 0.43, 0.41, 0.4, 0.39, 0.39, 0.4];
    const chineX = [0, 0.035, 0.14, 0.3, 0.54, 0.85, 1.05, 1.11, 1.12, 1.04, 0.92];
    const chineY = [0.29, 0.22, 0.13, 0.08, 0.05, 0.03, 0.01, -0.01, -0.02, -0.02, -0.02];
    const flankX = sheerX.map((s, i) => (s + chineX[i]) / 2 + 0.03 * Math.min(1, s / 0.9));
    const flankY = sheerY.map((s, i) => (s + chineY[i]) / 2);
    const edgeX = sheerX.map((s) => s * 0.9);
    const edgeY = sheerY.map((s, i) => s + [0.0, 0.01, 0.03, 0.05, 0.07, 0.09, 0.09, 0.09, 0.09, 0.09, 0.09][i]);
    const midX = sheerX.map((s) => s * 0.5);
    // the afterdeck is a flat-floored engine well (centre low) that the dorsal spine closes over
    const crownK: Knots = [[0, 0.31], [0.03, 0.4], [0.1, 0.52], [0.18, 0.62], [0.26, 0.66], [0.38, 0.68], [0.52, 0.69], [0.585, 0.67], [0.64, 0.45], [0.72, 0.34], [0.85, 0.31], [1, 0.3]];
    const midK: Knots = [[0, 0.31], [0.03, 0.39], [0.1, 0.5], [0.18, 0.55], [0.26, 0.57], [0.38, 0.57], [0.52, 0.58], [0.585, 0.56], [0.64, 0.5], [0.72, 0.4], [0.85, 0.36], [1, 0.36]];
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
        y: [[0, 0.26], [0.1, -0.05], [0.26, -0.22], [0.5, -0.3], [0.545, -0.3], [0.565, -0.2], [0.75, -0.22], [0.77, -0.12], [1, -0.12]],
        sharp: true,
      }, // 6 bottom strake (twin-step bottom)
      {
        x: 0,
        y: [[0, 0.25], [0.1, -0.12], [0.26, -0.34], [0.5, -0.44], [0.545, -0.44], [0.565, -0.3], [0.75, -0.32], [0.77, -0.2], [1, -0.2]],
        sharp: true,
      }, // 7 keel
    ];
    const hull: HullLoftOpts = {
      length: HL, z0, stations: c.seg(34, 30), spans: c.hero ? [3, 3, 2, 3, 3, 1, 1] : [2, 2, 1, 2, 2, 1, 1], capStern: true, points,
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });
    const crownF = fnOf(crownK);
    const deckY = (z: number): number => crownF(tOf(z));
    const edgeXf = fnOf(zip(T, edgeX));
    const edgeYf = fnOf(zip(T, edgeY));
    const flankXf = fnOf(zip(T, flankX));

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
    /** Yaw of the flank surface (it flares outward aft). */
    const flankYaw = (t: number): number => Math.atan2(flankXf(t + 0.02) - flankXf(t - 0.02), 0.04 * HL);
    void flankYaw;

    // ───────────── sheer rails, chine strakes (exposed carbon; both run right up to the stem and taper to it) ─────────────
    const nr = c.seg(18, 14);
    const railT = (t0: number): number[] => Array.from({ length: nr }, (_, i) => t0 + (i / (nr - 1)) * (0.99 - t0));
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 3, side, railT(0.035), [0.014, 0.012, 0]), radius: [[0, 0.01], [0.16, 0.032], [1, 0.032]], radial: c.seg(5, 5), along: 1 }), { code: TrimCode.CARBON });
      c.add('trim', tube({ path: hullPath(hull, 5, side, railT(0.03), [0.018, 0.016, 0]), radius: [[0, 0.01], [0.14, 0.03], [1, 0.03]], radial: c.seg(5, 5), along: 1 }), { code: TrimCode.CARBON });
    }
    // glowing hull-rib conduits (ignite with the morph) run just under the sheer rail, clear of the flank decals
    for (const side of [1, -1] as const) {
      conduit(c, hullPath(hull, 3, side, [0.16, 0.24, 0.32, 0.4], [0.018, -0.05, 0]), 0.01, ROOT, PK);
      conduit(c, hullPath(hull, 3, side, [0.62, 0.74, 0.86, 0.98], [0.018, -0.05, 0]), 0.01, ROOT, PK);
    }

    // ───────────── foredeck carbon crest + cockpit ─────────────
    const cz = -0.62;
    const crestSt = [-3.8, -3.3, -2.6, -2.0].map((z, i) => ({
      z, cx: 0, cy: deckY(z) + 0.012, rx: [0.03, 0.08, 0.1, 0.1][i], rt: [0.012, 0.035, 0.05, 0.05][i], rb: 0.03, n: 2.6,
    }));
    c.add('trim', fuselage({ stations: crestSt, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { code: TrimCode.CARBON });
    canopy(c, { at: [0, deckY(cz) - 0.005, cz], length: 2.3, width: 0.88, height: 0.5, rake: 0.7 });

    // ───────────── lower-jaw splitter (jaw part) ─────────────
    const jaw = c.part({ name: 'jaw', pivot: [0, 0.16, -3.3], axis: [1, 0, 0], angle: -0.42, window: [0, 0.3], ease: 'out' });
    const jawSt = [-4.4, -4.28, -4.05, -3.7, -3.35, -3.05].map((z, i) => ({
      z, cx: 0, cy: [0.2, 0.19, 0.17, 0.15, 0.145, 0.15][i], rx: [0.01, 0.045, 0.1, 0.15, 0.18, 0.17][i], rt: [0.01, 0.022, 0.034, 0.04, 0.04, 0.04][i], rb: 0.03, n: 2.4,
    }));
    c.add('trim', fuselage({ stations: jawSt, around: c.seg(12, 8), subdivide: c.hero ? 1 : 0, capEnd: true }), { part: jaw, code: TrimCode.CARBON });
    c.add('paint', ellipsoid(0.05, 0.03, 0.32, c.seg(10, 6), { pos: [0, 0.2, -4.2] }), { part: jaw, code: PaintCode.ACCENT });
    c.add('trim', cylinderZ(0.035, 0.035, 0.46, 8, true, { rot: [0, Math.PI / 2, 0], pos: [-0.23, 0.16, -3.3] }), { code: TrimCode.TITANIUM });
    // barracuda teeth: a row of chrome fangs along each jaw edge
    for (const sx of [1, -1] as const) {
      const nt = c.hero ? 5 : 3;
      for (let i = 0; i < nt; i++) {
        const z = -4.0 + (i / (nt - 1 || 1)) * 0.75;
        const x = sx * (0.07 + (z + 4.0) * 0.16 + 0.03);
        c.add('trim', cylinderZ(0.03, 0.004, 0.22, 6, true, { rot: [-2.68, 0, 0], pos: [x, 0.17, z + 0.12] }), { part: jaw, code: TrimCode.CHROME });
      }
    }

    // ───────────── canard pectoral fins ─────────────
    // Stowed: a big swept blade folded flat on the bow shoulder, raked back along the deck edge.
    // Deployed: swings out ~60 degrees, swept back and drooped 32 degrees so the tip bites the water.
    const tC = 0.23;
    const cPivot: V3 = [edgeXf(tC) + 0.07, edgeYf(tC) + 0.04, zOf(tC)];
    const cSpan = 1.9;
    const cSweep = 0.5;
    const cRoot = 0.62;
    const cTip = 0.2;
    const cChordIn = new THREE.Vector3(-0.95, 0.2, 0.3).normalize();
    // keep the swept leading edge parallel to the flaring deck edge when stowed
    const cLE = new THREE.Vector3(0.27, -0.05, 0.95).normalize().multiplyScalar(Math.hypot(cSpan, cSweep)).addScaledVector(cChordIn, -cSweep);
    const cStow = wingBasis([cLE.x, cLE.y, cLE.z], [cChordIn.x, cChordIn.y, cChordIn.z]);
    const cDep = wingBasis([0.8, -0.53, 0.27], [-0.05, 0.2, 1]);
    const cRot = relativeRotation(cStow, cDep);
    const canard = c.pair({
      name: 'canard', pivot: cPivot, axis: cRot.axis, angle: cRot.angle, window: [0.04, 0.46], ease: 'out',
    });
    // carbon main plane + emerald trailing-edge flap split by a slot (breaks the plank, adds the livery colour)
    const cw = wing({
      span: cSpan, rootChord: cRoot * 0.66, tipChord: cTip * 0.62, sweep: cSweep, thickness: 0.14, tipThickness: 0.09, camber: 0.0,
      stations: c.seg(6, 5), half: c.seg(7, 5),
    });
    cw.applyMatrix4(cStow.clone().setPosition(cPivot[0], cPivot[1], cPivot[2]));
    c.addPair('trim', cw, canard, { code: TrimCode.CARBON });
    {
      // main TE(s) = cRoot*0.66 + (cSweep - (cRoot*0.66 - cTip*0.62)) s ; total TE(s) = cRoot + (cSweep - (cRoot - cTip)) s
      const mTE0 = cRoot * 0.66;
      const mTE1 = cTip * 0.62 + cSweep;
      const tTE0 = cRoot;
      const tTE1 = cTip + cSweep;
      const gap = 0.025;
      const fl = wing({
        span: cSpan * 0.97, rootChord: tTE0 - (mTE0 + gap), tipChord: Math.max(0.03, tTE1 - (mTE1 + gap)), sweep: (mTE1 + gap) - (mTE0 + gap), z0: mTE0 + gap,
        thickness: 0.07, tipThickness: 0.05, stations: c.seg(5, 4), half: c.seg(6, 5),
      });
      fl.applyMatrix4(cStow.clone().setPosition(cPivot[0], cPivot[1], cPivot[2]));
      c.addPair('paint', fl, canard, { code: PaintCode.PRIMARY });
    }
    // neon-lime leading-edge strip, vertical hinge pin + chrome collar
    c.addPair('emissive', tube({ path: [wingPoint(cStow, cPivot, [0, 0, -0.008]), wingPoint(cStow, cPivot, [cSpan * 0.97, 0, cSweep * 0.97 - 0.008])], radius: 0.01, radial: 5, along: 1 }), canard, { code: EmissiveCode.RAMP, aux: [0.6, PK] });
    c.addPair('trim', cylinderZ(0.06, 0.06, 0.12, 10, true, { rot: [-Math.PI / 2, 0, 0], pos: [cPivot[0] - 0.05, cPivot[1] - 0.07, cPivot[2] + 0.07] }), canard, { code: TrimCode.TITANIUM });
    c.addPair('trim', torusZ(0.062, 0.012, c.seg(4, 4), c.seg(12, 9), { rot: [Math.PI / 2, 0, 0], pos: [cPivot[0] - 0.05, cPivot[1] + 0.05, cPivot[2] + 0.07] }), canard, { code: TrimCode.CHROME });
    // static hinge fairing: an emerald bulb at the outer root corner that the folded fin tucks against
    c.addMirrored('paint', ellipsoid(0.11, 0.075, 0.3, c.seg(10, 7), { pos: [cPivot[0] + 0.03, cPivot[1] - 0.05, cPivot[2] + 0.2], rot: [0, 0.31, 0] }), { code: PaintCode.PRIMARY });

    // ───────────── flank cheek intakes + gill vents ─────────────
    // The intake is a molded cheek pod: carbon-lipped mouth, dark duct, emerald cowl that blends back into the flank.
    {
      const mt = 0.345;
      const m = flankPt(mt, 0.45, 0.01);
      for (const sx of [1, -1] as const) {
        const roll = -sx * 0.12;
        const yaw = -sx * 0.1;
        const at: V3 = [sx * (m.p[0] + 0.02), m.p[1], m.p[2]];
        scoop(c, { at, width: 0.3, height: 0.2, depth: 0.8, roll, yaw, glow: false });
        const pod = fuselage({
          stations: [
            { z: 0.02, rx: 0.15, rt: 0.105, rb: 0.105, n: 2.4 },
            { z: 0.3, rx: 0.152, rt: 0.108, rb: 0.108, n: 2.4 },
            { z: 0.62, rx: 0.1, rt: 0.075, rb: 0.075, n: 2.4 },
            { z: 0.96, rx: 0.012, rt: 0.012, rb: 0.012, n: 2 },
          ],
          around: c.seg(14, 10), subdivide: c.hero ? 1 : 0, capEnd: true,
        });
        c.add('paint', xf(pod, { pos: at, rot: [0, yaw, roll] }), { code: PaintCode.PRIMARY });
        // lime rim light just inside the lip
        const rim: V3[] = [];
        for (let i = 0; i <= 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          rim.push([Math.cos(a) * 0.13, Math.sin(a) * 0.086, 0.035]);
        }
        c.add('emissive', xf(tube({ path: rim, radius: 0.006, radial: 4, along: 1 }), { pos: at, rot: [0, yaw, roll] }), { code: EmissiveCode.RAMP, aux: [0.35, PK] });
      }
    }
    for (const sx of [1, -1] as const) {
      for (let g = 0; g < 4; g++) {
        const t = 0.48 + g * 0.026;
        const a = flankPt(t, 0.2, 0.012);
        const b = flankPt(t + 0.012, 0.78, 0.012);
        const pa: V3 = [sx * a.p[0], a.p[1], a.p[2]];
        const pb: V3 = [sx * b.p[0], b.p[1], b.p[2]];
        c.add('trim', tube({ path: [pa, pb], radius: 0.018, radiusB: 0.011, radial: 6, along: 1, up: [sx, 0, 0], capStart: true, capEnd: true }), { code: TrimCode.MATTE });
        const ga: V3 = [pa[0] + sx * 0.011, pa[1] - 0.012, pa[2] - 0.003];
        const gb: V3 = [pb[0] + sx * 0.011, pb[1] + 0.012, pb[2] - 0.003];
        c.add('emissive', tube({ path: [ga, gb], radius: 0.008, radiusB: 0.005, radial: 5, along: 1, up: [sx, 0, 0] }), { code: EmissiveCode.RAMP, aux: [0.2, PK] });
      }
      // carbon bezel frames the gill bank so it reads as a panel, not a sticker
      const corners: [number, number][] = [[0.468, 0.1], [0.575, 0.1], [0.575, 0.9], [0.468, 0.9], [0.468, 0.1]];
      const loop = corners.map(([t, u]) => { const q = flankPt(t, u, 0.008).p; return [sx * q[0], q[1], q[2]] as V3; });
      c.add('trim', tube({ path: loop, radius: 0.01, radial: 5, along: 2 }), { code: TrimCode.CARBON });
    }

    // ───────────── dorsal spine (lifts) ─────────────
    const lift = 0.55;
    const spine = c.part({ name: 'spine', pivot: [0, 0.6, 2.4], slide: [0, lift, 0], window: [0.24, 0.7], ease: 'smooth' });
    const spZ = [0.56, 0.78, 1.1, 1.5, 2.0, 2.6, 3.0, 3.3];
    const spRx = [0.1, 0.3, 0.5, 0.61, 0.66, 0.63, 0.585, 0.5];
    const spTop = [0.64, 0.86, 1.0, 1.06, 1.04, 0.99, 0.94, 0.85];
    const spTopF = fnOf(spZ.map((z, i) => [z, spTop[i]] as const));
    const spBot = 0.3;
    const spSt = spZ.map((z, i) => ({ z, cx: 0, cy: spBot + 0.08, rx: spRx[i], rt: spTop[i] - spBot - 0.08, rb: 0.08, n: 3.2 }));
    c.add('paint', fuselage({ stations: spSt, around: c.seg(16, 14), subdivide: c.hero ? 2 : 1, capStart: true, capEnd: true }), { part: spine, code: PaintCode.LIVERY });
    // carbon crest ridge along the top of the spine + carbon base skirt rails + shark dorsal blade
    const crestSp = spZ.slice(1).map((z, i) => ({ z, cx: 0, cy: spTop[i + 1] - 0.045, rx: 0.11, rt: 0.07, rb: 0.04, n: 2.4 }));
    c.add('trim', fuselage({ stations: crestSp, around: c.seg(10, 8), subdivide: c.hero ? 2 : 1 }), { part: spine, code: TrimCode.CARBON });
    for (const sx of [1, -1] as const) {
      c.add('trim', tube({ path: spZ.slice(1, -1).map((z, i) => [sx * spRx[i + 1] * 0.985, spBot + 0.1, z] as V3), radius: 0.024, radial: c.seg(7, 6), along: 1 }), { part: spine, code: TrimCode.CARBON });
    }
    const dorsal = wing({ span: 0.4, rootChord: 1.5, tipChord: 0.5, sweep: 0.8, thickness: 0.06, tipThickness: 0.05, stations: c.seg(5, 4), half: c.seg(6, 5), roundTip: true });
    xf(dorsal, { rot: [0, 0, Math.PI / 2], pos: [0, 0.96, 1.7] });
    c.add('trim', dorsal, { part: spine, code: TrimCode.CARBON });
    c.add('emissive', tube({ path: [[0, 0.99, 1.69], [0, 1.2, 2.2], [0, 1.34, 2.45]], radius: 0.009, radial: 5, along: 2 }), { part: spine, code: EmissiveCode.RAMP, aux: [0.5, PK] });

    // sculpted twin teardrop tail: the spine tapers into two closed carbon boat-tail cones that the ramjet nozzles
    // emerge from at rest (no dark bores, no flat cap), each wrapped by a lit ring
    const px = 0.22;
    const rr = 0.17;
    const py = 0.55;
    for (const sx of [1, -1] as const) {
      c.add('trim', lathe({
        profile: [[3.0, 0.264], [3.3, 0.268], [3.5, 0.255], [3.66, 0.222], [3.76, 0.185], [3.84, 0.14], [3.9, 0.07]],
        segs: c.seg(16, 12), center: [sx * px, py, 0], capEnd: true,
      }), { part: spine, code: TrimCode.CARBON });
      c.add('emissive', torusZ(0.236, 0.009, c.seg(4, 4), c.seg(14, 10), { pos: [sx * px, py, 3.62] }), { part: spine, code: EmissiveCode.STEADY, aux: [1.2, 0] });
    }
    // underside panel (carbon) so the lifted spine looks finished
    c.add('trim', pillow(1.0, 0.03, 3.1, 0.35, 3, { pos: [0, spBot - 0.02, 2.0] }), { part: spine, code: TrimCode.CARBON });
    // underside cross-ribs + a soft lime under-glow strip (reads when the spine is lifted)
    for (const zr of c.hero ? [1.0, 1.55, 2.1, 2.65, 3.2] : [1.3, 2.1, 2.9]) {
      c.add('trim', pillow(0.84, 0.04, 0.07, 0.7, c.hero ? 3 : 2, { pos: [0, spBot - 0.035, zr] }), { part: spine, code: TrimCode.GUNMETAL });
    }
    c.add('emissive', tube({ path: [[0, spBot - 0.05, 0.9], [0, spBot - 0.05, 3.3]], radius: 0.012, radial: 5, along: 1 }), { part: spine, code: EmissiveCode.STEADY, aux: [1.1, 0] });
    // ram-air louvres on the spine flanks (dark slots)
    for (const sx of [1, -1] as const) {
      for (let g = 0; g < 3; g++) {
        const z = 1.2 + g * 0.2;
        c.add('trim', tube({ path: [[sx * 0.585, 0.7, z], [sx * 0.59, 0.84, z - 0.07]], radius: 0.014, radiusB: 0.02, radial: 6, along: 1, up: [sx, 0, 0], capStart: true, capEnd: true }), { part: spine, code: TrimCode.MATTE });
      }
    }

    // pop-up ram-air lip on the spine nose: lies along the nose when stowed, flips up to open a lit intake recess
    {
      const hz = 0.98;
      const hy = spTopF(hz) + 0.02;
      const frontY = spTopF(0.55) + 0.02;
      const pitch = Math.atan2(hy - frontY, hz - 0.55);
      const len = Math.hypot(hy - frontY, hz - 0.55);
      const lip = c.part({ name: 'lip', parent: spine, pivot: [0, hy, hz], axis: [1, 0, 0], angle: 0.75, window: [0.45, 0.8], ease: 'out' });
      const lg = plate({ outline: [[-0.09, hz - len], [0.09, hz - len], [0.27, hz], [-0.27, hz]], thickness: 0.055, bevel: 0.016 });
      lg.translate(0, 0, -hz);
      xf(lg, { rot: [-pitch, 0, 0] });
      xf(lg, { pos: [0, hy, hz] });
      c.add('trim', lg, { part: lip, code: TrimCode.CARBON });
      // dark recess + lime lip glow revealed underneath
      c.add('trim', xf(pillow(0.3, 0.012, len * 0.9, 0.5, 2), { rot: [-pitch, 0, 0], pos: [0, (hy + frontY) / 2 - 0.012, (hz + 0.55) / 2] }), { part: spine, code: TrimCode.MATTE });
      c.add('emissive', xf(tube({ path: [[-0.17, 0, 0], [0.17, 0, 0]], radius: 0.008, radial: 4, along: 1 }), { pos: [0, hy - 0.07, hz - 0.05] }), { part: spine, code: EmissiveCode.RAMP, aux: [0.3, PK] });
    }

    // hydraulic struts: fat carbon sleeves stay on the hull, big chrome rods ride the spine. Rod bottoms are tuned so they
    // stay inside the hull at rest and still overlap their sleeve at full lift. A gantry (web plates, X trusses, top rails)
    // stays on the hull and frames the lift.
    const struts: [number, number, number, number][] = [[0.5, 1.5, 0.7, 0.03], [-0.5, 1.5, 0.7, 0.03], [0.5, 3.0, 0.5, -0.13], [-0.5, 3.0, 0.5, -0.13]];
    for (const [sx, sz, top, rodBot] of struts) {
      c.add('trim', tube({ path: [[sx, 0.3, sz], [sx, top, sz]], radius: 0.08, radial: c.seg(10, 8), along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
      c.add('trim', ellipsoid(0.12, 0.035, 0.12, c.seg(6, 5), { pos: [sx, 0.4, sz] }), { code: TrimCode.TITANIUM });
      c.add('trim', torusZ(0.09, 0.02, c.seg(4, 4), c.seg(10, 8), { rot: [Math.PI / 2, 0, 0], pos: [sx, top, sz] }), { code: TrimCode.CHROME });
      c.add('emissive', torusZ(0.084, 0.009, c.seg(4, 4), c.seg(10, 8), { rot: [Math.PI / 2, 0, 0], pos: [sx, top - 0.11, sz] }), { code: EmissiveCode.STEADY, aux: [1.2, 0] });
      c.add('trim', tube({ path: [[sx, rodBot, sz], [sx, 0.62, sz]], radius: 0.06, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: spine, code: TrimCode.CHROME });
      // ball-joint bracket where the rod meets the spine underside
      c.add('trim', ellipsoid(0.11, 0.06, 0.11, c.seg(6, 5), { pos: [sx, spBot - 0.02, sz] }), { part: spine, code: TrimCode.TITANIUM });
    }
    for (const sx of [1, -1] as const) {
      c.add('trim', pillow(0.03, 0.22, 1.5, 0.35, 2, { pos: [sx * 0.5, 0.43, 2.25] }), { code: TrimCode.GUNMETAL });
      c.add('trim', tube({ path: [[sx * 0.5, 0.56, 1.5], [sx * 0.5, 0.56, 3.0]], radius: 0.022, radial: c.seg(6, 5), along: 1, capStart: true, capEnd: true }), { code: TrimCode.CHROME });
      c.add('trim', tube({ path: [[sx * 0.536, 0.33, 1.5], [sx * 0.536, 0.54, 3.0]], radius: 0.016, radial: 5, along: 1 }), { code: TrimCode.CHROME });
      c.add('trim', tube({ path: [[sx * 0.536, 0.54, 1.5], [sx * 0.536, 0.33, 3.0]], radius: 0.016, radial: 5, along: 1 }), { code: TrimCode.CHROME });
    }

    // ───────────── engine well floor + ramjets ─────────────
    c.add('trim', xf(plate({ outline: [[-0.5, 1.9], [0.5, 1.9], [0.5, 4.38], [-0.5, 4.38]], thickness: 0.03, bevel: 0.008 }), { pos: [0, 0.318, 0] }), { code: TrimCode.CARBON });
    const ramjet = c.pair({ name: 'ramjet', pivot: [px, py, 3.0], slide: [0, 0, 0.26], window: [0.58, 1.0], ease: 'out' });
    const vane = c.pair({ name: 'vane', parentPair: ramjet, pivot: [px, py, 1.6], spin: { axis: [0, 0, 1], rate: 16 } });
    const shellK: [number, number][] = [[1.3, rr * 1.12], [1.36, rr * 1.04], [1.6, rr * 1.1], [2.3, rr * 1.15], [2.95, rr * 1.06], [3.5, rr * 0.95], [3.72, 0.156]];
    const shellR = fnOf(shellK);
    const prof = (zs: number[]): [number, number][] => zs.map((z) => [z, shellR(z)] as [number, number]);
    // gunmetal end sections + a glowing combustion mid-section between carbon collars
    c.addPair('trim', lathe({ profile: [[1.3, shellR(1.3), true], ...prof([1.36, 1.6, 1.75])], segs: c.seg(14, 10), center: [px, py, 0] }), ramjet, { code: TrimCode.GUNMETAL });
    c.addPair('emissive', lathe({ profile: prof([1.75, 2.0, 2.3, 2.6, 2.95]), segs: c.seg(14, 10), center: [px, py, 0] }), ramjet, { code: EmissiveCode.RAMP, aux: [0.4, 1.5] });
    c.addPair('trim', lathe({ profile: prof([2.95, 3.5, 3.72]), segs: c.seg(14, 10), center: [px, py, 0] }), ramjet, { code: TrimCode.GUNMETAL });
    c.addPair('trim', torusZ(rr * 1.1, 0.02, c.seg(4, 4), c.seg(14, 10), { pos: [px, py, 1.31] }), ramjet, { code: TrimCode.CARBON });
    for (const zr of [1.75, 2.95]) {
      c.addPair('trim', torusZ(shellR(zr) + 0.012, 0.024, c.seg(4, 4), c.seg(14, 10), { pos: [px, py, zr] }), ramjet, { code: TrimCode.CARBON });
    }
    c.addPair('emissive', lathe({
      profile: [[1.33, rr * 1.0], [1.55, rr * 0.9], [2.0, rr * 0.55], [2.5, rr * 0.2]], segs: c.seg(16, 10), center: [px, py, 0], flip: true,
    }), ramjet, { code: EmissiveCode.RAMP, aux: [0.3, PK] });
    for (const zr of [2.15, 2.55]) {
      c.addPair('emissive', torusZ(shellR(zr) + 0.008, 0.011, c.seg(4, 4), c.seg(10, 9), { pos: [px, py, zr] }), ramjet, { code: EmissiveCode.RAMP, aux: [0.25, PK] });
    }
    c.addPair('emissive', tube({ path: [[px, py + rr * 1.18, 1.5], [px, py + rr * 1.2, 2.5], [px, py + rr * 1.05, 3.5]], radius: 0.012, radial: c.seg(6, 5), along: 2 }), ramjet, { code: EmissiveCode.RAMP, aux: [0.25, PK] });
    const nv = c.hero ? 8 : 6;
    for (let i = 0; i < nv; i++) {
      const a = (i / nv) * Math.PI * 2;
      const v = wing({ span: rr * 0.86, rootChord: 0.16, tipChord: 0.1, thickness: 0.06, twist: 0.7, stations: 2, half: 3, flat: true });
      xf(v, { pos: [rr * 0.1, 0, -0.08], axisAngle: [[0, 0, 1], a] });
      xf(v, { pos: [px, py, 1.62] });
      c.addPair('emissive', v, vane, { code: EmissiveCode.RAMP, aux: [0.4, PK] });
    }
    c.addPair('trim', ellipsoid(0.04, 0.04, 0.09, c.seg(10, 8), { pos: [px, py, 1.6] }), vane, { code: TrimCode.TITANIUM });
    for (const sx of [1, -1] as const) {
      for (const zc of c.hero ? [1.7, 2.9] : [2.3]) {
        c.add('trim', pillow(0.34, 0.2, 0.1, 0.5, c.hero ? 3 : 2, { pos: [sx * px, 0.38, zc] }), { code: TrimCode.GUNMETAL });
      }
    }
    for (const sx of [1, -1] as const) {
      nozzleBell(c, { at: [sx * px, py, 4.4], radius: 0.2, length: 0.72, part: sx > 0 ? ramjet.R : ramjet.L, plumeLength: 5.2, shock: 6 });
    }

    // ───────────── rudder fins ─────────────
    // Stowed: flat carbon strakes lying along the afterdeck edge; deployed: flipped up into tall fins canted outward.
    // Each fin = carbon main plane + emerald trailing-edge flap (split by a slot), an inner-face glow spar and a big hinge boss.
    const fz = 3.72;
    const fPivot: V3 = [0.98, edgeYf(tOf(fz)) + 0.03, fz];
    const fStow = wingBasis([0, 0, -1], [-1, 0, 0]);
    const fDep = wingBasis([0.26, 0.93, 0.27], [0, 0.28, 1]);
    const fRot = relativeRotation(fStow, fDep);
    const fin = c.pair({ name: 'fin', pivot: fPivot, axis: fRot.axis, angle: fRot.angle, slide: [0, 0.06, 0.1], window: [0.52, 0.96], ease: 'smooth' });
    const fSpan = 1.25;
    const fSweep = 0.14;
    const fRootC = 0.46;
    const fTipC = 0.2;
    const fT0 = 0.19; // thick NACA sections: ~9 cm at the root so the fins read as real rudders edge-on from astern
    const fT1 = 0.15;
    const fPlace = fStow.clone().setPosition(fPivot[0], fPivot[1], fPivot[2]);
    const fw = wing({
      span: fSpan, rootChord: fRootC, tipChord: fTipC, sweep: fSweep, thickness: fT0, tipThickness: fT1, stations: c.seg(7, 5), half: c.seg(7, 5),
    });
    fw.applyMatrix4(fPlace);
    c.addPair('trim', fw, fin, { code: TrimCode.CARBON });
    {
      const gap = 0.025;
      const mTE0 = fRootC;
      const mTE1 = fTipC + fSweep;
      const tTE0 = fRootC + 0.22;
      const tTE1 = fTipC + fSweep + 0.1;
      const flap = wing({
        span: fSpan * 0.98, rootChord: tTE0 - (mTE0 + gap), tipChord: Math.max(0.05, tTE1 - (mTE1 + gap)), sweep: mTE1 - mTE0, z0: mTE0 + gap,
        thickness: 0.14, tipThickness: 0.12, stations: c.seg(6, 4), half: c.seg(6, 5),
      });
      flap.applyMatrix4(fPlace);
      c.addPair('paint', flap, fin, { code: PaintCode.PRIMARY });
    }
    // fat root fairing (emerald bulb) so the fin does not taper to a stick at its base
    c.addPair('paint', ellipsoid(0.14, 0.1, 0.34, c.seg(10, 7)).applyMatrix4(new THREE.Matrix4().makeTranslation(0.07, 0, 0.26)).applyMatrix4(fPlace), fin, { code: PaintCode.PRIMARY });
    // lime LE strip + inner-face glow spar (local +Y is the inboard face once deployed)
    c.addPair('emissive', tube({ path: [wingPoint(fStow, fPivot, [0, 0, -0.01]), wingPoint(fStow, fPivot, [fSpan * 0.96, 0, fSweep * 0.96 - 0.01])], radius: 0.012, radial: 5, along: 1 }), fin, { code: EmissiveCode.RAMP, aux: [0.6, PK] });
    const glowPath = [0.12, 0.35, 0.58, 0.8].map((s) => {
      const chord = fRootC + (fTipC - fRootC) * s;
      const thick = (fT0 + (fT1 - fT0) * s) * chord * Math.sqrt(Math.max(0, 1 - Math.pow(s, 8)));
      return wingPoint(fStow, fPivot, [fSpan * s, 0.494 * thick + 0.004, 0.3 * chord + fSweep * s]);
    });
    c.addPair('emissive', tube({ path: glowPath, radius: 0.01, radial: 4, along: 2 }), fin, { code: EmissiveCode.RAMP, aux: [0.4, PK] });
    // hinge boss: fat titanium barrel with chrome end collars
    c.addPair('trim', cylinderZ(0.065, 0.065, 0.34, 10, true, { rot: [0, Math.PI / 2, 0], pos: [fPivot[0] - 0.3, fPivot[1] + 0.03, fPivot[2]] }), fin, { code: TrimCode.TITANIUM });
    c.addPair('trim', torusZ(0.068, 0.014, c.seg(4, 4), c.seg(14, 10), { rot: [0, Math.PI / 2, 0], pos: [fPivot[0] - 0.3, fPivot[1] + 0.03, fPivot[2]] }), fin, { code: TrimCode.CHROME });
    c.addPair('trim', torusZ(0.068, 0.014, c.seg(4, 4), c.seg(14, 10), { rot: [0, Math.PI / 2, 0], pos: [fPivot[0] - 0.02, fPivot[1] + 0.03, fPivot[2]] }), fin, { code: TrimCode.CHROME });

    // ───────────── transom + anchors ─────────────
    // transom: carbon insert panel with lime edge lines, LED fuel bar mounted proud of it at mid height
    c.add('trim', pillow(1.78, 0.34, 0.05, 0.3, c.hero ? 3 : 2, { pos: [0, 0.14, L / 2 - 0.005] }), { code: TrimCode.CARBON });
    for (const sx of [1, -1] as const) {
      c.add('emissive', tube({ path: [[sx * 0.9, 0.0, L / 2 + 0.03], [sx * 0.9, 0.3, L / 2 + 0.03]], radius: 0.012, radial: 4, along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.STEADY, aux: [1.1, 0] });
    }
    ledBar(c, { at: [0, 0.18, L / 2 + 0.05], width: 1.5, height: 0.06, curve: 0.03 });
    c.sternAnchor([0, 0.1, L / 2]);
    c.chines(hullPath(hull, 5, -1, [0.22])[0], hullPath(hull, 5, 1, [0.22])[0]);
    c.cockpit([0, crownF(tOf(-2.1)) + 0.9, -2.1]);
  },
};
