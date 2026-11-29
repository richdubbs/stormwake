/**
 * 03 SUNRUNNER: lightweight twin-step sport V (featherweight, best boost economy), livery: metallic sunset tangerine,
 * pearl cream, matte carbon, number 12.
 * Morph (spec): curved gull-winglet sponsons pivot outward from mid-hull; the central dorsal cowling splits open exposing a
 * bright amber jet core.
 *
 * Design: a compact, curvy, sun-soaked sport boat. Pillowy crowned deck, S-curve sheer, hippy planing hull that is widest
 * aft, a small wraparound canopy, a long two-piece engine hood (clamshell) and a pair of cream gull-wing sponson fairings
 * that lie flush along the flanks and, deployed, swing out on hinge arms and roll flat into upswept wings.
 *
 * Rig (9 morph parts + 1 spinner), staggered hydraulic choreography:
 *   arm R/L      swing arms exit the hull flank          [0.00, 0.45]
 *   cowl R/L     hood halves hinge up and outward        [0.12, 0.62]
 *   wing R/L     gull sponsons roll flat + sweep out     [0.22, 0.88]
 *   core         jet core rises out of the bay on pylons [0.40, 0.90]
 *   nozzle R/L   twin nozzles telescope aft and toe out  [0.55, 1.00]
 *   turbine      spinner riding the core (no morph)
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, fan, ledBar, nozzleBell, scoop } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { hullLoft, hullPath, type HullLoftOpts } from '../kit/hull';
import { ROOT } from '../kit/rig';
import { capsuleZ, cylinderZ, ellipsoid, fuselage, superEllipsoid, torusZ, tube } from '../kit/shapes';
import { pchip, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { halfShell, sponsonLoft, sstep } from './sunrunner.parts';

const TK = [0, 0.03, 0.08, 0.15, 0.25, 0.35, 0.45, 0.52, 0.6, 0.7, 0.8, 0.9, 1] as const;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Rotation matrix -> (axis, angle) in [0, pi]. */
function axisAngle(m: THREE.Matrix4): { axis: V3; angle: number } {
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  if (q.w < 0) { q.x = -q.x; q.y = -q.y; q.z = -q.z; q.w = -q.w; }
  const angle = 2 * Math.acos(Math.min(1, q.w));
  const s = Math.sqrt(Math.max(1e-12, 1 - q.w * q.w));
  return { axis: [q.x / s, q.y / s, q.z / s], angle };
}

export const sunrunnerCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L; // 7.6
    const zOf = (t: number): number => -L / 2 + t * L;
    const tOf = (z: number): number => (z + L / 2) / L;

    // ───────── master curves ─────────
    // sponson stowed layout (starboard): flat plane x = spX(s), gull curve grows outward along the span
    const SP = { z0: 0.2, span: 1.8, x0: 1.0, curve: 0.17 };
    const spX = (s: number): number => SP.x0 + SP.curve * s * s;
    const sOf = (z: number): number => clamp01((z - SP.z0) / SP.span);

    const flankTable = pchip([[0, 0], [0.03, 0.13], [0.08, 0.34], [0.15, 0.56], [0.25, 0.78], [0.35, 0.9], [0.45, 0.905]]);
    const flankX = (t: number): number => {
      if (t <= 0.45) return flankTable(t);
      const base = spX(sOf(zOf(t))) + 0.02;
      return base - 0.05 * sstep(0.82, 1, t);
    };
    const sheerYk = pchip(TK.map((t, i) => [t, [0.5, 0.52, 0.58, 0.62, 0.57, 0.5, 0.45, 0.46, 0.5, 0.54, 0.55, 0.52, 0.49][i]] as const));
    const deckYk = pchip(TK.map((t, i) => [t, [0.5, 0.56, 0.65, 0.71, 0.745, 0.755, 0.755, 0.76, 0.765, 0.76, 0.74, 0.69, 0.64][i]] as const));
    const chineYk = pchip(TK.map((t, i) => [t, [0.36, 0.3, 0.18, 0.1, 0.05, 0.02, 0, 0, 0, 0, 0, 0, 0][i]] as const));
    const chineOff = (t: number): number => 0.03 + 0.22 * (1 - sstep(0, 0.45, t));
    const deckY = (z: number): number => deckYk(tOf(z));

    const knots = (f: (t: number) => number): [number, number][] => TK.map((t) => [t, f(t)] as [number, number]);

    // ───────── hull: pillowy deck, S-curve sheer, deep-V bow flattening aft, twin steps at t = 0.57 / 0.78 ─────────
    const hull: HullLoftOpts = {
      length: L,
      stations: c.seg(38, 28),
      spans: [3, 4, 2, 2, 1],
      capStern: true,
      points: [
        // 0 deck centreline (bubbly crown)
        { x: 0, y: knots((t) => deckYk(t)) },
        // 1 deck shoulder
        { x: knots((t) => flankX(t) * 0.6), y: knots((t) => deckYk(t) - 0.02) },
        // 2 sheer (soft rolled edge)
        { x: knots((t) => flankX(t)), y: knots((t) => sheerYk(t) + 0.04) },
        // 3 mid flank
        { x: knots((t) => flankX(t) - chineOff(t) * 0.45), y: knots((t) => (sheerYk(t) + chineYk(t)) / 2) },
        // 4 chine (crease)
        { x: knots((t) => flankX(t) - chineOff(t)), y: knots((t) => chineYk(t)), sharp: true },
        // 5 keel (crease): deep forward, two steps aft
        { x: 0, y: [[0, 0.34], [0.03, 0.24], [0.08, 0.05], [0.15, -0.2], [0.3, -0.45], [0.5, -0.52], [0.56, -0.52], [0.585, -0.35], [0.76, -0.35], [0.79, -0.18], [1, -0.16]], sharp: true },
      ],
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    // sheer rub-rail in carbon + cream pin-line below it: reads the S-curve in side view
    const rt = Array.from({ length: c.seg(28, 18) }, (_, i) => 0.05 + (i / (c.seg(28, 18) - 1)) * 0.94);
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 2, side, rt, [0.0, 0.0, 0]), radius: 0.024, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
    }

    // ───────── bow: stem blade + playful upturned splitter ─────────
    c.add('trim', fuselage({
      stations: [
        { z: -3.05, cy: 0.24, rx: 0.5, rt: 0.02, rb: 0.02, n: 3.4 },
        { z: -3.5, cy: 0.27, rx: 0.34, rt: 0.02, rb: 0.02, n: 3.2 },
        { z: -3.85, cy: 0.33, rx: 0.2, rt: 0.02, rb: 0.02, n: 3 },
        { z: -4.0, cy: 0.42, rx: 0.1, rt: 0.018, rb: 0.018, n: 2.6 },
        { z: -4.04, cy: 0.5, rx: 0.03, rt: 0.012, rb: 0.012, n: 2 },
      ],
      around: c.seg(12, 8), subdivide: c.hero ? 2 : 1, capEnd: true,
    }), { code: TrimCode.CARBON });

    // ───────── canopy (small wraparound bubble) + scaled pilot ─────────
    const cz = -0.95;
    const cy = deckY(cz) - 0.015;
    canopy(c, { at: [0, cy, cz], length: 1.5, width: 0.86, height: 0.5, rake: 0.55, pilot: false });
    {
      const k = 0.8;
      const px = 0, pz = cz + 1.5 * 0.04;
      c.add('trim', ellipsoid(0.86 * 0.25, 0.17 * k, 0.28 * k, c.seg(10, 8), { pos: [px, cy + 0.1, pz + 0.17], rot: [-0.25, 0, 0] }), { code: TrimCode.CARBON });
      c.add('trim', ellipsoid(0.16 * k, 0.22 * k, 0.13 * k, c.seg(12, 8), { pos: [px, cy + 0.22, pz + 0.08], rot: [0.18, 0, 0] }), { code: TrimCode.SUIT });
      c.add('trim', ellipsoid(0.22 * k, 0.07 * k, 0.09 * k, c.seg(10, 8), { pos: [px, cy + 0.34, pz + 0.06] }), { code: TrimCode.SUIT });
      for (const sx of [-1, 1]) {
        c.add('trim', capsuleZ(0.035, 0.36, 6, { pos: [px + sx * 0.14, cy + 0.27, pz - 0.1], rot: [-0.5, sx * 0.1, 0] }), { code: TrimCode.SUIT });
      }
      c.add('paint', ellipsoid(0.105 * k, 0.12 * k, 0.125 * k, c.seg(14, 10), { pos: [px, cy + 0.43, pz + 0.04] }), { code: PaintCode.ACCENT });
      c.add('trim', ellipsoid(0.085 * k, 0.045 * k, 0.085 * k, c.seg(10, 8), { pos: [px, cy + 0.43, pz - 0.03] }), { code: TrimCode.VISOR });
    }

    // ───────── engine bay: pan on the deck, heat fins, core ─────────
    const panTop = (z: number): number => deckY(z) + 0.032;
    {
      const zs = [0.0, 0.25, 0.6, 1.0, 1.5, 2.0, 2.5, 3.0, 3.3, 3.45];
      const rx = [0.1, 0.5, 0.64, 0.66, 0.66, 0.65, 0.62, 0.52, 0.36, 0.2];
      c.add('trim', fuselage({
        stations: zs.map((z, i) => ({ z, cy: deckY(z) + 0.012, rx: rx[i], rt: 0.02, rb: 0.02, n: 5 })),
        around: c.seg(16, 12), subdivide: 1, capStart: true, capEnd: true,
      }), { code: TrimCode.MATTE });
    }

    // ───────── rig ─────────
    const hingeX = 0.62;
    const hingeY = deckY(1.7) + 0.02;
    const cowl = c.pair({
      name: 'cowl', pivot: [hingeX, hingeY, 1.7], axis: [0, 0, 1], angle: -1.2, window: [0.12, 0.62], ease: 'smooth',
    });
    const coreY = (z: number): number => panTop(z) + 0.185;
    const core = c.part({ name: 'core', pivot: [0, coreY(2), 2], slide: [0, 0.23, 0], window: [0.4, 0.9], ease: 'out' });
    const turbine = c.part({ name: 'turbine', parent: core, pivot: [0, coreY(1.02), 1.02], spin: { axis: [0, 0, 1], rate: 34 } });

    // sponson kinematics: arm (yaw about a vertical hinge inside the hull) carries the wing hinge H2; wing rolls flat + sweeps
    const H1: V3 = [0.4, 0.3, -0.5];
    const H2: V3 = [SP.x0 + 0.02, 0.27, SP.z0 - 0.02];
    const armYaw = 0.87; // 50 deg
    const arm = c.pair({ name: 'arm', pivot: H1, axis: [0, 1, 0], angle: armYaw, window: [0.0, 0.45], ease: 'out' });
    // wing deployed orientation (starboard): span azimuth psi from +Z towards +X, rising delta, upper surface up
    const psi = THREE.MathUtils.degToRad(50);
    const delta = THREE.MathUtils.degToRad(13);
    const spanDir = new THREE.Vector3(Math.sin(psi) * Math.cos(delta), Math.sin(delta), Math.cos(psi) * Math.cos(delta));
    const up = new THREE.Vector3(0, 1, 0);
    const normalDir = up.clone().addScaledVector(spanDir, -up.dot(spanDir)).normalize();
    const chordDir = new THREE.Vector3().crossVectors(spanDir, normalDir);
    const rTarget = new THREE.Matrix4().makeBasis(spanDir, normalDir, chordDir);
    const rRest = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
    const rWing = new THREE.Matrix4().makeRotationY(-armYaw).multiply(rTarget.clone().multiply(rRest.clone().invert()));
    const wa = axisAngle(rWing);
    const wing = c.pair({ name: 'wing', parentPair: arm, pivot: H2, axis: wa.axis, angle: wa.angle, window: [0.22, 0.88], ease: 'smooth' });
    const nozzle = c.pair({ name: 'nozzle', pivot: [0.45, 0.25, 3.8], slide: [0, 0, 0.3], axis: [0, 1, 0], angle: 0.14, window: [0.55, 1], ease: 'out' });

    // ───────── engine hood: two clamshell halves ─────────
    {
      const zA = 0.05, zB = 3.4;
      const nRows = c.seg(34, 24);
      const hK = pchip([[0, 0.03], [0.08, 0.2], [0.22, 0.36], [0.45, 0.42], [0.7, 0.37], [0.88, 0.2], [1, 0.04]]);
      const wK = pchip([[0, 0.14], [0.12, 0.4], [0.35, 0.58], [0.6, 0.6], [0.85, 0.46], [1, 0.26]]);
      const rows = Array.from({ length: nRows }, (_, i) => {
        const u = i / (nRows - 1);
        const z = zA + u * (zB - zA);
        return { z, w: wK(u), h: hK(u), y0: deckY(z) + 0.015 };
      });
      const sh = halfShell(rows, { thick: 0.035, around: c.seg(14, 10), n: 2.5, seam: 0.006 });
      c.addPair('paint', sh.outer, cowl, { code: PaintCode.LIVERY });
      c.addPair('trim', sh.inner, cowl, { code: TrimCode.MATTE });
      c.addPair('trim', sh.lip, cowl, { code: TrimCode.CARBON });
      c.addPair('trim', sh.base, cowl, { code: TrimCode.CARBON });
      // centre hinge barrel rail along the outer base edge (rides the hood)
      const bar = Array.from({ length: 6 }, (_, i): V3 => [hingeX, hingeY + 0.012, 0.5 + (i * 2.6) / 5]);
      c.addPair('trim', tube({ path: bar, radius: 0.02, radial: c.seg(6, 5), along: 2, capStart: true, capEnd: true }), cowl, { code: TrimCode.CHROME });
    }

    // ───────── jet core (amber, glowing) on pylons ─────────
    {
      const sts = [
        { z: 1.05, r: 0.05 }, { z: 1.14, r: 0.13 }, { z: 1.4, r: 0.155 }, { z: 1.9, r: 0.165 }, { z: 2.5, r: 0.165 },
        { z: 2.85, r: 0.14 }, { z: 3.05, r: 0.07 }, { z: 3.1, r: 0.02 },
      ];
      c.add('emissive', fuselage({
        stations: sts.map((s) => ({ z: s.z, cy: coreY(s.z), rx: s.r, n: 2.2 })),
        around: c.seg(16, 12), subdivide: c.hero ? 3 : 2, capEnd: true,
      }), { part: core, code: EmissiveCode.RAMP, aux: [0.3, 5] });
      // inner turbine rings: titanium bands around the glowing core
      const ringZ = [1.3, 1.62, 1.94, 2.26, 2.58, 2.84];
      const radiusAt = (z: number): number => {
        for (let i = 0; i < sts.length - 1; i++) if (z <= sts[i + 1].z) { const f = (z - sts[i].z) / (sts[i + 1].z - sts[i].z); return sts[i].r + (sts[i + 1].r - sts[i].r) * f; }
        return 0.02;
      };
      for (const z of ringZ) {
        c.add('trim', torusZ(radiusAt(z) + 0.004, 0.017, 6, c.seg(18, 14), { pos: [0, coreY(z), z] }), { part: core, code: TrimCode.TITANIUM });
      }
      // intake shroud + spinning fan at the nose
      c.add('trim', torusZ(0.152, 0.02, 6, c.seg(20, 14), { pos: [0, coreY(1.02), 1.04] }), { part: core, code: TrimCode.TITANIUM });
      fan(c, { at: [0, coreY(1.02), 1.0], radius: 0.145, part: turbine, blades: c.hero ? 12 : 8, glowTips: true });
      // pylons: chrome pistons rising from carbon collars on the pan
      for (const z of [1.45, 2.1, 2.7]) {
        c.add('trim', cylinderZ(0.03, 0.03, 0.5, 8, true, { rot: [Math.PI / 2, 0, 0], pos: [0, coreY(z) - 0.02, z] }), { part: core, code: TrimCode.CHROME });
        c.add('trim', torusZ(0.052, 0.018, 6, c.seg(12, 8), { rot: [Math.PI / 2, 0, 0], pos: [0, panTop(z) + 0.006, z] }), { code: TrimCode.CARBON });
      }
    }
    // heat-shimmer fins either side of the core (static, hidden under the hood)
    {
      const nF = c.hero ? 12 : 8;
      for (let i = 0; i < nF; i++) {
        const z = 1.45 + (i / (nF - 1)) * 1.4;
        for (const sx of [1, -1]) {
          const g = superEllipsoid(0.12, 0.13, 0.011, 4, c.seg(10, 8), { pos: [sx * 0.34, panTop(z) + 0.1, z] });
          c.add('trim', g, { code: TrimCode.WARM_STEEL });
        }
      }
      for (const sx of [1, -1]) {
        conduit(c, [[sx * 0.34, panTop(1.4) + 0.225, 1.4], [sx * 0.34, panTop(2.15) + 0.225, 2.15], [sx * 0.34, panTop(2.9) + 0.225, 2.9]], 0.01, ROOT, 5);
      }
    }

    // ───────── dorsal intake scoops flanking the hood nose ─────────
    for (const sx of [1, -1] as const) {
      const x = sx * 0.84;
      const z = 0.38;
      c.add('paint', ellipsoid(0.16, 0.085, 0.5, c.seg(12, 8), { pos: [x, deckY(z) - 0.1, z + 0.22] }), { code: PaintCode.SECONDARY });
      scoop(c, { at: [x, deckY(z) - 0.06, z - 0.04], width: 0.26, height: 0.15, depth: 0.5, yaw: sx * 0.05, glow: true });
    }

    // ───────── sponsons: arms + gull-wing fairings ─────────
    {
      const nS = c.seg(18, 12);
      const yTE = (s: number): number => sheerYk(tOf(SP.z0 + SP.span * s)) + 0.02;
      const yLE = (s: number): number => -0.03 + 0.2 * Math.pow(s, 1.25);
      const thick = (s: number): number => {
        const nose = 0.1 + 0.9 * sstep(0, 0.32, s);
        const tip = Math.sqrt(Math.max(0, 1 - Math.pow(s, 6)));
        return 0.21 * nose * (1 - 0.4 * s) * tip;
      };
      const wg = sponsonLoft({ z0: SP.z0, span: SP.span, stations: nS, around: c.seg(10, 8), xc: spX, yTE, yLE, thick });
      c.addPair('paint', wg, wing, { code: PaintCode.SECONDARY });
      // hinge boss (wing side) at H2 and arm (carbon sleeve + chrome piston) from H1
      c.addPair('trim', cylinderZ(0.075, 0.075, 0.2, 14, true, { rot: [Math.PI / 2, 0, 0], pos: [H2[0], H2[1] + 0.1, H2[2]] }), wing, { code: TrimCode.CHROME });
      const mid: V3 = [H1[0] + (H2[0] - H1[0]) * 0.5, H1[1] + (H2[1] - H1[1]) * 0.5, H1[2] + (H2[2] - H1[2]) * 0.5];
      c.addPair('trim', tube({ path: [H1, mid], radius: 0.06, radial: c.seg(10, 8), along: 2, capStart: true, capEnd: true }), arm, { code: TrimCode.CARBON });
      c.addPair('trim', tube({ path: [mid, [H2[0] - 0.02, H2[1], H2[2] + 0.0]], radius: 0.04, radial: c.seg(8, 6), along: 2, capStart: true, capEnd: true }), arm, { code: TrimCode.CHROME });
      c.addPair('trim', cylinderZ(0.09, 0.09, 0.14, 14, true, { rot: [Math.PI / 2, 0, 0], pos: [H1[0], H1[1] + 0.07, H1[2]] }), arm, { code: TrimCode.CARBON });
      // arm track on the flank (carbon slot)
      for (const sx of [1, -1]) {
        c.add('trim', ellipsoid(0.02, 0.035, 0.38, c.seg(10, 8), { pos: [sx * (flankX(tOf(-0.15)) + 0.002), 0.27, -0.15] }), { code: TrimCode.CARBON });
      }
    }

    // ───────── twin nozzles + transom boost bar ─────────
    for (const sx of [1, -1] as const) {
      const np = sx > 0 ? nozzle.R : nozzle.L;
      nozzleBell(c, { at: [sx * 0.45, 0.25, 3.95], radius: 0.15, length: 0.5, part: np, plumeLength: 4.2, shock: 5 });
    }
    ledBar(c, { at: [0, 0.5, L / 2 + 0.002], width: 1.3, height: 0.06, curve: 0.03 });

    // ───────── emissive conduits along the flank ribs ─────────
    for (const sx of [1, -1] as const) {
      conduit(c, hullPath(hull, 3, sx, [0.2, 0.28, 0.36, 0.44], [0, 0, 0.0]), 0.01, ROOT, 4.5);
    }

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.1, L / 2 + 0.05]);
    const ch = hullPath(hull, 4, 1, [0.22], [0, 0, 0])[0];
    c.chines([-ch[0], 0, ch[2]], [ch[0], 0, ch[2]]);
    c.cockpit([0, cy + 0.95, cz - 0.9]);
  },
};
