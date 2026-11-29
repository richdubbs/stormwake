/**
 * 03 SUNRUNNER: lightweight twin-step sport V (featherweight, best boost economy), livery: metallic sunset tangerine,
 * pearl cream, matte carbon, number 12.
 * Morph (spec): curved gull-winglet sponsons pivot outward from mid-hull; the central dorsal cowling splits open exposing a
 * bright amber jet core.
 *
 * Design: a compact, curvy, sun-soaked sport boat. Pillowy crowned deck, S-curve sheer, a planing hull that is widest aft,
 * a small wraparound canopy, a long two-piece engine hood (clamshell) and a pair of cream gull-wing sponson fairings that
 * lie flush along the flanks and, deployed, swing out on hinge arms and roll flat into upswept wings.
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
import { xf } from '../kit/grid';
import { ROOT } from '../kit/rig';
import { capsuleZ, cylinderZ, ellipsoid, fuselage, pillow, ring, torusZ, tube, wing as wingLoft } from '../kit/shapes';
import { pchip, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { halfShell, nacaP, sponsonLoft, sstep } from './sunrunner.parts';

const TK = [0, 0.03, 0.08, 0.15, 0.25, 0.35, 0.45, 0.52, 0.6, 0.7, 0.8, 0.9, 0.96, 1] as const;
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
    // sponson stowed layout (starboard): flat plane x = wingX(s); the hull flank follows hullX(s) (a hair inside it)
    const SP = { z0: 0.6, span: 2.0, x0: 1.0 };
    const wingX = (s: number): number => SP.x0 + 0.1 * s * s + 0.15 * Math.pow(s, 4);
    const hullX = (s: number): number => SP.x0 + 0.1 * s * s + 0.07 * Math.pow(s, 4);
    const sOf = (z: number): number => clamp01((z - SP.z0) / SP.span);

    const flankTable = pchip([[0, 0], [0.03, 0.24], [0.08, 0.5], [0.15, 0.74], [0.25, 0.9], [0.35, 0.97], [0.45, 0.96]]);
    const flankX = (t: number): number => {
      if (t <= 0.45) return flankTable(t);
      const base = hullX(sOf(zOf(t))) + 0.02;
      // slight tuck of the planing hips towards the transom
      return base * (1 - 0.27 * sstep(0.82, 1, t));
    };
    const kn = (arr: readonly number[]) => pchip(TK.map((t, i) => [t, arr[i]] as const));
    const deckYk = kn([0.62, 0.7, 0.8, 0.88, 0.89, 0.85, 0.84, 0.876, 0.854, 0.827, 0.8, 0.772, 0.756, 0.745]);
    const sheerYk = kn([0.6, 0.64, 0.74, 0.82, 0.72, 0.58, 0.52, 0.56, 0.66, 0.72, 0.7, 0.62, 0.56, 0.52]);
    const chineYk = kn([0.36, 0.3, 0.18, 0.1, 0.05, 0.02, 0, 0, 0, 0, 0, 0, 0, 0]);
    const chineOff = (t: number): number => 0.03 + 0.22 * (1 - sstep(0, 0.45, t));
    const deckY = (z: number): number => deckYk(tOf(z));
    const sheerY = (z: number): number => sheerYk(tOf(z));
    /** Deck height at (x, z): ellipse dome from the sheer up to the crown. */
    const deckAt = (x: number, z: number): number => {
      const f = Math.max(0.05, flankX(tOf(z)));
      const k = Math.min(0.999, Math.abs(x) / f);
      const S = sheerY(z);
      return S + (deckY(z) - S) * Math.sqrt(1 - k * k);
    };

    const knots = (f: (t: number) => number): [number, number][] => TK.map((t) => [t, f(t)] as [number, number]);
    const dome = (k: number): { x: [number, number][]; y: [number, number][] } => ({
      x: knots((t) => flankX(t) * k),
      y: knots((t) => sheerYk(t) + (deckYk(t) - sheerYk(t)) * Math.sqrt(1 - k * k)),
    });

    // ───────── hull: pillowy dome deck, S-curve sheer, deep-V bow flattening aft, twin steps at t = 0.57 / 0.78 ─────────
    const hull: HullLoftOpts = {
      length: L,
      stations: c.seg(28, 30),
      spans: c.hero ? [2, 2, 2, 2, 2, 2, 1] : [2, 2, 2, 2, 1, 2, 1],
      capStern: true,
      points: [
        { x: 0, y: knots((t) => deckYk(t)) },
        { ...dome(0.42) },
        { ...dome(0.74) },
        { ...dome(0.93) },
        // sheer: widest point of the dome, vertical tangent (rolled edge)
        { x: knots((t) => flankX(t)), y: knots((t) => sheerYk(t)) },
        // mid flank
        { x: knots((t) => flankX(t) - chineOff(t) * 0.5 + 0.004), y: knots((t) => (sheerYk(t) + chineYk(t)) / 2) },
        // chine (crease)
        { x: knots((t) => flankX(t) - chineOff(t)), y: knots((t) => chineYk(t)), sharp: true },
        // keel (crease): deep forward, two steps aft
        { x: 0, y: [[0, 0.34], [0.03, 0.24], [0.08, 0.05], [0.15, -0.2], [0.3, -0.45], [0.5, -0.52], [0.56, -0.52], [0.585, -0.35], [0.76, -0.35], [0.79, -0.18], [1, -0.16]], sharp: true },
      ],
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    // sheer rub-rail in carbon: reads the S-curve in side view
    const nRail = c.seg(22, 16);
    const rt = Array.from({ length: nRail }, (_, i) => 0.04 + (i / (nRail - 1)) * 0.94);
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 4, side, rt, [0.004, 0.0, 0]), radius: 0.022, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
    }

    // bow spray rails along the flared chine
    {
      const ts = Array.from({ length: c.seg(10, 8) }, (_, i) => 0.04 + (i / (c.seg(10, 8) - 1)) * 0.34);
      for (const side of [1, -1] as const) {
        c.add('trim', tube({ path: hullPath(hull, 6, side, ts, [0.0, 0.012, 0]), radius: 0.016, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
      }
    }

    // ───────── bow: playful upturned splitter (carbon blade with a cream top skin) ─────────
    {
      const sts = [
        { z: -2.9, cy: 0.25, rx: 0.6, rt: 0.026, rb: 0.026, n: 3.4 },
        { z: -3.45, cy: 0.27, rx: 0.5, rt: 0.026, rb: 0.026, n: 3.2 },
        { z: -3.85, cy: 0.31, rx: 0.37, rt: 0.026, rb: 0.026, n: 3 },
        { z: -4.0, cy: 0.37, rx: 0.27, rt: 0.024, rb: 0.024, n: 2.8 },
        { z: -4.1, cy: 0.47, rx: 0.15, rt: 0.02, rb: 0.02, n: 2.6 },
        { z: -4.14, cy: 0.58, rx: 0.045, rt: 0.014, rb: 0.014, n: 2 },
      ];
      c.add('trim', fuselage({ stations: sts, around: c.seg(10, 8), subdivide: c.hero ? 2 : 0, capEnd: true }), { code: TrimCode.CARBON });
    }

    // ───────── canopy (small wraparound bubble) + scaled pilot ─────────
    const cz = -0.95;
    const cy = deckY(cz) - 0.015;
    canopy(c, { at: [0, cy, cz], length: 1.5, width: 0.86, height: 0.5, rake: 0.55, pilot: false });
    {
      const k = 0.8;
      const px = 0, pz = cz + 1.5 * 0.04;
      // seat: cream shell with a carbon pad in front of it, so the pilot never sits black-on-black
      c.add('paint', ellipsoid(0.86 * 0.27, 0.19 * k, 0.3 * k, c.seg(10, 8), { pos: [px, cy + 0.1, pz + 0.19], rot: [-0.25, 0, 0] }), { code: PaintCode.SECONDARY });
      c.add('trim', ellipsoid(0.86 * 0.19, 0.14 * k, 0.2 * k, c.seg(9, 8), { pos: [px, cy + 0.12, pz + 0.1], rot: [-0.25, 0, 0] }), { code: TrimCode.CARBON });
      c.add('trim', ellipsoid(0.16 * k, 0.22 * k, 0.13 * k, c.seg(12, 8), { pos: [px, cy + 0.22, pz + 0.08], rot: [0.18, 0, 0] }), { code: TrimCode.SUIT });
      c.add('trim', ellipsoid(0.22 * k, 0.07 * k, 0.09 * k, c.seg(10, 8), { pos: [px, cy + 0.34, pz + 0.06] }), { code: TrimCode.SUIT });
      for (const sx of [-1, 1]) {
        c.add('trim', capsuleZ(0.035, 0.36, 6, { pos: [px + sx * 0.14, cy + 0.27, pz - 0.1], rot: [-0.5, sx * 0.1, 0] }), { code: TrimCode.SUIT });
      }
      c.add('paint', ellipsoid(0.105 * k, 0.12 * k, 0.125 * k, c.seg(10, 8), { pos: [px, cy + 0.43, pz + 0.04] }), { code: PaintCode.HELMET });
      c.add('trim', ellipsoid(0.085 * k, 0.045 * k, 0.085 * k, c.seg(10, 8), { pos: [px, cy + 0.43, pz - 0.03] }), { code: TrimCode.VISOR });
    }

    // wing mirrors on short stalks (friendly cream pods)
    for (const sx of [1, -1] as const) {
      const mx = sx * 0.55, mz = cz - 0.5, my = deckAt(mx, mz);
      c.add('trim', tube({ path: [[mx, my - 0.01, mz], [mx, my + 0.08, mz - 0.02]], radius: 0.014, radial: 5, along: 1 }), { code: TrimCode.CARBON });
      c.add('paint', ellipsoid(0.06, 0.04, 0.095, c.seg(8, 6), { pos: [mx, my + 0.1, mz - 0.03] }), { code: PaintCode.SECONDARY });
    }

    // ───────── hood + core layout (shared by the pan, the hood halves, the core and the fins) ─────────
    const zA = 0.05, zB = 3.3;
    const hK = pchip([[0, 0.03], [0.08, 0.22], [0.22, 0.4], [0.45, 0.47], [0.7, 0.42], [0.88, 0.27], [1, 0.09]]);
    const wK = pchip([[0, 0.14], [0.12, 0.4], [0.35, 0.58], [0.6, 0.6], [0.85, 0.44], [1, 0.16]]);
    const uOf = (z: number): number => clamp01((z - zA) / (zB - zA));
    /** Hood base height: the edge sits (a hair sunk) on the dome of the deck, so the stowed hood has no gap under it. */
    const hoodY0 = (z: number): number => deckAt(wK(uOf(z)), z) - 0.012;
    const hoodCrown = (z: number): number => deckY(z) + 0.015 + hK(uOf(z));

    // ───────── engine bay pan on the deck (matches the hood footprint, so no dark rim shows when stowed) ─────────
    const panTop = (z: number): number => deckY(z) + 0.032;
    {
      const zs = [0.05, 0.3, 0.6, 1.0, 1.5, 2.0, 2.5, 2.9, 3.15, 3.28];
      c.add('trim', fuselage({
        stations: zs.map((z) => ({ z, cy: deckY(z) + 0.012, rx: Math.max(0.05, wK(uOf(z)) - 0.04), rt: 0.02, rb: 0.055, n: 5 })),
        around: c.seg(12, 12), subdivide: c.hero ? 1 : 0, capStart: true, capEnd: true,
      }), { code: TrimCode.MATTE });
      // glowing furnace rim round the tray (soft amber, ignites with the morph)
      for (const sx of [1, -1]) {
        const zz = [0.5, 1.0, 1.6, 2.2, 2.8, 3.1];
        c.add('emissive', tube({
          path: zz.map((z) => [sx * (Math.max(0.05, wK(uOf(z)) - 0.04) - 0.03), deckY(z) + 0.036, z] as V3),
          radius: 0.009, radial: 4, along: c.hero ? 3 : 2,
        }), { code: EmissiveCode.RAMP, aux: [0.15, 1.5] });
      }
    }

    // ───────── rig ─────────
    const hingeX = 0.62;
    const hingeY = deckY(1.7) + 0.07;
    const hingeSlope = (deckY(3.3) - deckY(0.05)) / 3.25;
    const cowl = c.pair({
      name: 'cowl', pivot: [hingeX, hingeY, 1.7], axis: [0, hingeSlope, 1], angle: -2.05, slide: [0.0, 0.0, 0], window: [0.16, 0.7], ease: 'smooth',
    });
    const coreY = (z: number): number => panTop(z) + 0.07;
    const CORE_RISE = 0.34;
    const core = c.part({ name: 'core', pivot: [0, coreY(2), 2], slide: [0, CORE_RISE, 0], window: [0.45, 0.92], ease: 'out' });
    const turbine = c.part({ name: 'turbine', parent: core, pivot: [0, coreY(1.02), 1.02], spin: { axis: [0, 0, 1], rate: 34 } });

    // sponson kinematics: arm (yaw about a vertical hinge inside the hull) carries the wing hinge H2; the wing rolls flat + sweeps
    const wingMidY = 0.48;
    const H1: V3 = [0.7, wingMidY, -0.3];
    const H2: V3 = [SP.x0 + 0.02, wingMidY, SP.z0 - 0.02];
    const armYaw = THREE.MathUtils.degToRad(34);
    const arm = c.pair({ name: 'arm', pivot: H1, axis: [0, 1, 0], angle: armYaw, window: [0.0, 0.5], ease: 'out' });
    // wing deployed orientation (starboard): span azimuth psi from +Z towards +X, rising delta, upper surface up
    const psi = THREE.MathUtils.degToRad(60);
    const delta = THREE.MathUtils.degToRad(10);
    const spanDir = new THREE.Vector3(Math.sin(psi) * Math.cos(delta), Math.sin(delta), Math.cos(psi) * Math.cos(delta));
    const up = new THREE.Vector3(0, 1, 0);
    const normalDir = up.clone().addScaledVector(spanDir, -up.dot(spanDir)).normalize();
    const chordDir = new THREE.Vector3().crossVectors(spanDir, normalDir);
    const rTarget = new THREE.Matrix4().makeBasis(spanDir, normalDir, chordDir);
    const rRest = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
    const rWing = new THREE.Matrix4().makeRotationY(-armYaw).multiply(rTarget.clone().multiply(rRest.clone().invert()));
    const wa = axisAngle(rWing);
    const wing = c.pair({ name: 'wing', parentPair: arm, pivot: H2, axis: wa.axis, angle: wa.angle, window: [0.3, 0.92], ease: 'smooth' });
    const nozzle = c.pair({ name: 'nozzle', pivot: [0.45, 0.25, L / 2 + 0.22], slide: [0, 0, 0.26], axis: [0, 1, 0], angle: 0.14, window: [0.6, 1], ease: 'out' });

    // hood hinge posts: static carbon pillars from the deck up to the hinge axis, visible once the halves swing open
    const axisY = (z: number): number => hingeY + hingeSlope * (z - 1.7);
    const hingeZ = c.hero ? [0.55, 1.25, 1.95, 2.65] : [0.7, 1.7, 2.65];
    for (const sx of [1, -1] as const) {
      for (const z of hingeZ) {
        const yb = deckAt(hingeX, z) - 0.012, yt = axisY(z) + 0.035;
        c.add('trim', pillow(0.1, yt - yb, 0.16, 0.6, 2, { pos: [sx * hingeX, (yt + yb) / 2, z] }), { code: TrimCode.CARBON });
      }
    }

    // ───────── engine hood: two clamshell halves (closed at both ends, ribbed and heat-lined inside) ─────────
    {
      const nRows = c.seg(14, 14);
      const hoodRows = Array.from({ length: nRows }, (_, i) => {
        const u = i / (nRows - 1);
        const z = zA + u * (zB - zA);
        const y0 = hoodY0(z);
        return { z, w: wK(u), h: Math.max(0.02, hoodCrown(z) - y0), y0 };
      });
      const seam = 0.006, nExp = 2.5, thick = 0.035;
      const sh = halfShell(hoodRows, { thick, around: c.seg(11, 8), n: nExp, seam });
      c.addPair('paint', sh.outer, cowl, { code: PaintCode.LIVERY });
      c.addPair('trim', sh.inner, cowl, { code: TrimCode.CARBON });
      c.addPair('trim', sh.lip, cowl, { code: TrimCode.CARBON });
      c.addPair('trim', sh.base, cowl, { code: TrimCode.CARBON });
      c.addPair('paint', sh.endTail, cowl, { code: PaintCode.PRIMARY });
      c.addPair('paint', sh.endNose, cowl, { code: PaintCode.PRIMARY });
      // hinge barrel along the outer base edge (rides the hood)
      const bar = Array.from({ length: 6 }, (_, i): V3 => { const z = 0.5 + (i * 2.4) / 5; return [hingeX, axisY(z), z]; });
      c.addPair('trim', tube({ path: bar, radius: 0.022, radial: c.seg(6, 5), along: 2, capStart: true, capEnd: true }), cowl, { code: TrimCode.CHROME });
      // hinge ears: carbon struts tie the leaf's base edge to the barrel (they ride the leaf)
      for (const z of hingeZ) {
        const edge: V3 = [seam + wK(uOf(z)) - 0.02, hoodY0(z) + 0.03, z];
        c.addPair('trim', tube({ path: [edge, [hingeX, axisY(z), z]], radius: 0.02, radial: c.seg(6, 5), along: 1, capStart: true, capEnd: true }), cowl, { code: TrimCode.CARBON });
      }
      const e = 2 / nExp;
      /** Point on the outer (off = 0) or inner (off = thick) skin at height z, quadrant fraction f (0 crown .. 1 base). */
      const skinAt = (z: number, f: number, off: number): V3 => {
        const u = uOf(z);
        const w = wK(u) - off, y0 = hoodY0(z), h = Math.max(0.02, hoodCrown(z) - y0) - off;
        const th = (Math.PI / 2) * (1 - f);
        return [seam + w * Math.pow(Math.cos(th), e), y0 + h * Math.pow(Math.sin(th), e), z];
      };
      // carbon piping along the hood shoulder
      const pipeZ = Array.from({ length: c.seg(9, 7) }, (_, i) => 0.45 + (i / (c.seg(9, 7) - 1)) * 2.5);
      c.addPair('trim', tube({ path: pipeZ.map((z) => skinAt(z, 0.1, -0.004)), radius: 0.011, radial: c.seg(5, 4), along: 1 }), cowl, { code: TrimCode.CARBON });
      // heat vents: short glowing amber slits on the hood shoulder (flare in Overdrive)
      for (const f of c.hero ? [0.42, 0.56, 0.7] : [0.46, 0.68]) {
        const path = [1.85, 1.98, 2.11, 2.24].map((z) => skinAt(z, f, -0.003));
        c.addPair('emissive', tube({ path, radius: 0.011, radial: c.seg(5, 4), along: 2, capStart: true, capEnd: true }), cowl, { code: EmissiveCode.RAMP, aux: [0.9, 2.4] });
      }
      // underside: titanium ribs across the leaf, plus glowing heat lines along it (seen once the clamshell is open)
      const ribZ = c.hero ? [0.45, 0.85, 1.25, 1.65, 2.05, 2.45, 2.85] : [0.7, 1.55, 2.4];
      const fr = Array.from({ length: c.seg(9, 6) }, (_, i) => i / (c.seg(9, 6) - 1));
      for (const z of ribZ) {
        c.addPair('trim', tube({ path: fr.map((f) => skinAt(z, f, thick + 0.004)), radius: 0.013, radial: 4, along: 1 }), cowl, { code: TrimCode.WARM_STEEL });
      }
      for (const f of [0.3, 0.62]) {
        const zs = [0.7, 1.3, 1.9, 2.5, 3.0];
        c.addPair('emissive', tube({ path: zs.map((z) => skinAt(z, f, thick + 0.006)), radius: 0.012, radial: 4, along: 3 }), cowl, { code: EmissiveCode.RAMP, aux: [0.3, 1.7] });
      }
    }

    // ───────── static tail fairing: the hood tucks into it, the surf-fin grows out of it ─────────
    const tailZ = [3.1, 3.3, 3.5, 3.68, 3.78];
    c.add('paint', fuselage({
      stations: tailZ.map((z, i) => ({
        z, cy: deckY(z) - 0.012, rx: [0.15, 0.17, 0.14, 0.085, 0.03][i], rt: [0.11, 0.115, 0.085, 0.04, 0.012][i], rb: 0.05, n: 2.6,
      })),
      around: c.seg(12, 8), subdivide: c.hero ? 1 : 0, capEnd: true,
    }), { code: PaintCode.LIVERY });

    // ───────── jet core (amber, glowing): sections between titanium bands, hotter at the intake ─────────
    {
      const prof = pchip([[1.05, 0.06], [1.14, 0.17], [1.4, 0.2], [1.9, 0.21], [2.5, 0.2], [2.75, 0.15], [2.92, 0.06], [2.97, 0.015]]);
      const ringZ = c.hero ? [1.3, 1.62, 1.94, 2.26, 2.58, 2.82] : [1.35, 1.8, 2.25, 2.7];
      const bounds = [1.05, ...ringZ, 2.97];
      for (let k = 0; k < bounds.length - 1; k++) {
        const a = bounds[k], b = bounds[k + 1];
        const n = c.hero ? 3 : 2;
        const f = k / (bounds.length - 2);
        const peak = 2.4 - 1.3 * f; // hot nose -> deep amber tail
        c.add('emissive', fuselage({
          stations: Array.from({ length: n + 1 }, (_, i) => { const z = a + ((b - a) * i) / n; return { z, cy: coreY(z), rx: Math.max(0.012, prof(z)), n: 2.2 }; }),
          around: c.seg(14, 12), capEnd: k === bounds.length - 2,
        }), { part: core, code: EmissiveCode.RAMP, aux: [0.3, peak] });
      }
      // inner turbine rings: titanium bands around the glowing core
      for (const z of ringZ) {
        c.add('trim', torusZ(prof(z) + 0.002, 0.014, 5, c.seg(16, 12), { pos: [0, coreY(z), z] }), { part: core, code: TrimCode.TITANIUM });
      }
      // intake shroud + spinning fan at the nose
      c.add('trim', torusZ(0.19, 0.024, 6, c.seg(18, 12), { pos: [0, coreY(1.02), 1.06] }), { part: core, code: TrimCode.TITANIUM });
      fan(c, { at: [0, coreY(1.02), 1.02], radius: 0.18, part: turbine, blades: c.hero ? 12 : 6, glowTips: true });
      // pistons: chrome rods ride the core and telescope out of static carbon sleeves on the pan
      for (const z of [1.45, 2.1, 2.7]) {
        const bottom = panTop(z) - CORE_RISE - 0.03, top = coreY(z);
        c.add('trim', cylinderZ(0.03, 0.03, top - bottom, 8, true, { rot: [Math.PI / 2, 0, 0], pos: [0, (top + bottom) / 2, z] }), { part: core, code: TrimCode.CHROME });
        c.add('trim', cylinderZ(0.05, 0.05, 0.13, 10, true, { rot: [Math.PI / 2, 0, 0], pos: [0, panTop(z) + 0.055, z] }), { code: TrimCode.CARBON });
      }
    }
    // heat-sink vanes either side of the core: tapered warm-steel blades with a glowing edge, plus cross-ribs and glowing seams in the tray
    {
      const vz = [1.5, 2.55];
      const rowsV = c.hero ? [[0.26, 0.12], [0.335, 0.095], [0.41, 0.07]] : [[0.27, 0.11], [0.37, 0.08]];
      for (const sx of [1, -1]) {
        for (const [x, hgt] of rowsV) {
          const mk = (z: number, f: number): { z: number; cx: number; cy: number; rx: number; rt: number; rb: number; n: number } =>
            ({ z, cx: sx * x, cy: panTop(z) + 0.005, rx: 0.008, rt: hgt * f, rb: 0.004, n: 2.4 });
          c.add('trim', fuselage({
            stations: [mk(vz[0], 0.12), mk(vz[0] + 0.2, 0.8), mk((vz[0] + vz[1]) / 2, 1), mk(vz[1] - 0.2, 0.8), mk(vz[1], 0.12)],
            around: c.seg(8, 6), capStart: true, capEnd: true,
          }), { code: TrimCode.WARM_STEEL });
          const topEdge = [0.3, 0.55, 0.78, 1.0, 1.26, 1.5, 1.75].map((d) => {
            const z = vz[0] + d * 0.99 * (vz[1] - vz[0]) / 1.75 + 0.005;
            const f = z < vz[0] + 0.2 ? 0.12 + 0.68 * ((z - vz[0]) / 0.2) : z > vz[1] - 0.2 ? 0.12 + 0.68 * ((vz[1] - z) / 0.2) : 0.8 + 0.2 * (1 - Math.abs(2 * (z - vz[0]) / (vz[1] - vz[0]) - 1));
            return [sx * x, panTop(z) + 0.005 + hgt * Math.min(1, Math.max(0.12, f)), z] as V3;
          });
          c.add('emissive', tube({ path: topEdge, radius: 0.0075, radial: 4, along: 1 }), { code: EmissiveCode.RAMP, aux: [0.12, 1.5] });
        }
        // glowing tray seams under the vanes
        c.add('emissive', tube({ path: [1.3, 1.9, 2.5, 2.85].map((z) => [sx * 0.2, panTop(z) + 0.004, z] as V3), radius: 0.01, radial: 4, along: 3 }), { code: EmissiveCode.RAMP, aux: [0.2, 1.4] });
      }
      // tray cross-ribs: carbon arches either side of the core (they never touch it)
      for (const z of c.hero ? [1.25, 1.65, 2.05, 2.45, 2.8] : [1.3, 1.95, 2.6]) {
        for (const sx of [1, -1]) {
          const path = [0.24, 0.33, 0.42, 0.5].map((x, i) => [sx * x, panTop(z) + 0.002 + [0.05, 0.075, 0.06, 0.02][i], z] as V3);
          c.add('trim', tube({ path, radius: 0.013, radial: 4, along: 2 }), { code: TrimCode.CARBON });
        }
      }
    }

    // ───────── dorsal intake scoops flanking the hood nose ─────────
    for (const sx of [1, -1] as const) {
      const x = sx * 0.86;
      const z = 0.5;
      const yy = deckAt(x, z);
      c.add('paint', ellipsoid(0.16, 0.09, 0.5, c.seg(9, 8), { pos: [x, yy - 0.01, z + 0.22] }), { code: PaintCode.SECONDARY });
      scoop(c, { at: [x, yy + 0.02, z - 0.04], width: 0.26, height: 0.15, depth: 0.5, yaw: sx * 0.05, glow: true });
    }

    // ───────── sponsons: arms + gull-wing fairings ─────────
    {
      const nS = c.seg(12, 12);
      const yTE = (s: number): number => sheerY(SP.z0 + SP.span * s) - 0.03;
      const tipRound = (s: number): number => (s < 0.8 ? 1 : Math.sqrt(Math.max(0.0004, 1 - Math.pow((s - 0.8) / 0.2, 2))));
      const chord = (s: number): number => 0.54 * (0.5 + 0.55 * sstep(0, 0.3, s)) * (1 - 0.6 * sstep(0.15, 1, s)) * tipRound(s);
      const yLE = (s: number): number => yTE(s) - chord(s);
      const thick = (s: number): number => {
        const nose = 0.1 + 0.9 * sstep(0, 0.32, s);
        const tip = Math.sqrt(Math.max(0, 1 - Math.pow(s, 6)));
        return 0.25 * nose * (1 - 0.3 * s) * tip;
      };
      const around = c.seg(8, 8);
      const wg = sponsonLoft({ z0: SP.z0, span: SP.span, stations: nS, around, xc: wingX, yTE, yLE, thick });
      c.addPair('paint', wg, wing, { code: PaintCode.SECONDARY });
      // leading-edge energy light + carbon rail along the trailing edge
      const lePath: V3[] = [];
      for (let i = 0; i <= 8; i++) {
        const s = 0.08 + (i / 8) * 0.84;
        const ch = yTE(s) - yLE(s);
        lePath.push([wingX(s) + thick(s) * nacaP(0.04) * 0.9, yLE(s) + ch * 0.04, SP.z0 + SP.span * s]);
      }
      c.addPair('emissive', tube({ path: lePath, radius: 0.014, radial: c.seg(5, 4), along: 2, capStart: true, capEnd: true }), wing, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
      // carbon feather lines along the fairing (follow the airfoil surface)
      for (const cf of c.hero ? [0.22, 0.45, 0.68] : [0.3, 0.62]) {
        const path: V3[] = [];
        for (let i = 0; i <= 8; i++) {
          const s = 0.1 + (i / 8) * 0.78;
          const ch = yTE(s) - yLE(s);
          path.push([wingX(s) + thick(s) * nacaP(cf) * 0.97, yLE(s) + ch * cf, SP.z0 + SP.span * s]);
        }
        c.addPair('trim', tube({ path, radius: 0.007, radial: 4, along: 1 }), wing, { code: TrimCode.CARBON });
      }
      // hinge post: a brushed-titanium barrel forming the nose of the fairing (chrome pin cap on top)
      {
        const rootH = yTE(0) - yLE(0);
        const hy = (yTE(0) + yLE(0)) / 2;
        c.addPair('trim', cylinderZ(0.055, 0.055, rootH + 0.04, 12, true, { rot: [Math.PI / 2, 0, 0], pos: [H2[0], hy + rootH / 2 + 0.02, H2[2] + 0.03] }), wing, { code: TrimCode.TITANIUM });
        c.addPair('trim', cylinderZ(0.03, 0.03, 0.05, 10, true, { rot: [Math.PI / 2, 0, 0], pos: [H2[0], hy + rootH / 2 + 0.065, H2[2] + 0.03] }), wing, { code: TrimCode.CHROME });
      }
      // hinge arm: streamlined carbon blade strut from H1 to H2 with a chrome hydraulic piston riding its top
      {
        const dx = H2[0] - H1[0], dz = H2[2] - H1[2];
        const len = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz);
        const blade = fuselage({
          stations: [
            { z: 0, rx: 0.07, rt: 0.12, rb: 0.12, n: 2.4 },
            { z: len * 0.45, rx: 0.065, rt: 0.115, rb: 0.115, n: 2.4 },
            { z: len, rx: 0.05, rt: 0.1, rb: 0.1, n: 2.4 },
          ],
          around: c.seg(10, 8), subdivide: 1, capStart: true, capEnd: true,
        });
        xf(blade, { rot: [0, yaw, 0], pos: [H1[0], H1[1], H1[2]] });
        c.addPair('trim', blade, arm, { code: TrimCode.CARBON });
        const at = (f: number, dy: number): V3 => [H1[0] + dx * f, H1[1] + dy, H1[2] + dz * f];
        c.addPair('trim', tube({ path: [at(0.1, 0.17), at(0.55, 0.17)], radius: 0.04, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), arm, { code: TrimCode.GUNMETAL });
        c.addPair('trim', tube({ path: [at(0.55, 0.17), at(0.93, 0.15)], radius: 0.022, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), arm, { code: TrimCode.CHROME });
        c.addPair('emissive', tube({ path: [at(0.1, 0.127), at(0.96, 0.123)], radius: 0.011, radial: 4, along: 1, capStart: true, capEnd: true }), arm, { code: EmissiveCode.RAMP, aux: [0.25, 4] });
        c.addPair('trim', cylinderZ(0.1, 0.1, 0.34, 14, true, { rot: [Math.PI / 2, 0, 0], pos: [H1[0], H1[1] + 0.17, H1[2]] }), arm, { code: TrimCode.CARBON });
      }
      // arm track on the flank (carbon slot)
      for (const sx of [1, -1]) {
        c.add('trim', ellipsoid(0.02, 0.04, 0.4, c.seg(10, 8), { pos: [sx * (flankX(tOf(0.25)) + 0.004), wingMidY, 0.25] }), { code: TrimCode.CARBON });
      }
    }

    // ───────── stern: carbon fascia panel, surf fin, twin nozzles, transom boost bar ─────────
    c.add('trim', pillow(1.5, 0.6, 0.06, 0.5, 3, { pos: [0, 0.32, L / 2 + 0.012] }), { code: TrimCode.MATTE });
    for (const sx of [1, -1] as const) {
      const np = sx > 0 ? nozzle.R : nozzle.L;
      nozzleBell(c, { at: [sx * 0.45, 0.25, L / 2 + 0.22], radius: 0.15, length: 0.46, part: np, plumeLength: 4.2, shock: 5 });
      // fixed telescoping sleeve the bell slides out of
      c.add('trim', ring(0.2, 0.17, 0.3, c.seg(12, 12), { pos: [sx * 0.45, 0.25, L / 2 + 0.13] }), { code: TrimCode.TITANIUM });
    }
    ledBar(c, { at: [0, 0.54, L / 2 + 0.038], width: 1.3, height: 0.06, curve: 0.03 });
    {
      // surf-fin: swept, tapered dorsal stabiliser behind the hood (amber light along its leading edge)
      const fin = wingLoft({ span: 0.46, rootChord: 0.58, tipChord: 0.22, sweep: 0.34, thickness: 0.22, tipThickness: 0.15, stations: c.seg(6, 5), half: c.seg(7, 6), capRoot: false });
      xf(fin, { rot: [0, 0, Math.PI / 2], pos: [0, deckY(3.45) - 0.08, 3.2] });
      c.add('paint', fin, { code: PaintCode.SECONDARY });
      const f0 = deckY(3.45) - 0.08;
      // amber light riding the fin's leading edge (span 0.46, sweep 0.34, rooted at z = 3.2)
      c.add('emissive', tube({
        path: [0.3, 0.5, 0.7, 0.88].map((q) => [0, f0 + 0.46 * q, 3.2 + 0.34 * q - 0.004] as V3), radius: 0.013, radial: c.seg(5, 4), along: 2, capStart: true, capEnd: true,
      }), { code: EmissiveCode.RAMP, aux: [0.8, 2.6] });
    }

    // ───────── emissive conduits along the flank ribs ─────────
    for (const sx of [1, -1] as const) {
      conduit(c, hullPath(hull, 5, sx, [0.16, 0.24, 0.32, 0.4], [0.004, 0, 0.0]), 0.01, ROOT, 4.5);
    }

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.1, L / 2 + 0.05]);
    const ch = hullPath(hull, 6, 1, [0.22], [0, 0, 0])[0];
    c.chines([-ch[0], 0, ch[2]], [ch[0], 0, ch[2]]);
    c.cockpit([0, cy + 0.95, cz - 0.9]);
  },
};
