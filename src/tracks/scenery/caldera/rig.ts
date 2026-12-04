/**
 * CALDERA ABYSS, THE GEOTHERMAL RIG (the lap-2 catastrophe `rigCollapse`, landmarks CATASTROPHE): a heavy steel derrick on a deck at
 * the lip of the island cliff over the inner (left) half of the whirlpool, upstream of the Toppled Rig route (its water stays clear).
 *
 *   phase 0  armed   The rig stands against the sky. THE TELL (lap 1, and lap 2 until the trigger): it leans out over the drop and
 *                    creaks on slow sines, its lamps swell red once a second (flash.ts RIG_LAMP_HZ), the well-head bursts steam on a
 *                    smooth envelope (the geysers' own) and sparks pour from the straining footing.
 *   phase 1  falling For `impactDelay` seconds (world.catastrophes[i].triggeredAt -> impactAt) the lower section tips out over the
 *                    cliff on an accelerating curve while the upper section SNAPS off at a third of the fall and drops, tumbling,
 *                    onto the splash point of the layout (CATASTROPHE.splash): everything is a pure function of the sim clock.
 *   phase 2  impact  A column of water fifty metres high bursts from the splash point with a foam ring racing across the basin, torn
 *                    steel and a cloud of spray; two mist volumes surge (the ONLY animated volumes of the course). The wreck stays:
 *                    the lower section hangs down the cliff from its footing, the broken top lies half sunk at a steep slant from the
 *                    splash point, burning, among torn legs, lattice and floating drums, under a column of black smoke. The maelstrom
 *                    (./whirlpool.ts) speeds up and thickens.
 */
import * as THREE from 'three/webgpu';
import { mix, positionWorld, vec3 } from 'three/tsl';
import type { MistVolume } from '../../../core/types';
import type { BuildContext, DynamicPart } from '../kit/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { MatBatch, mast, pipe } from './art/geo';
import { CATASTROPHE, PAL, scaled, site } from './common';
import { RIG_LAMP_HZ, SWELLS, geyserEnvelope, swell, swellPulse } from './flash';
import {
  buildSprites, createEmberMaterial, createFlameMaterial, createPlumeMaterial, createSprayMaterial, createSteamMaterial, newUniform, ownedPart, shared, spriteMesh,
  swellNode, writeVentEnvelope, type CalderaFx, type SpriteSeed,
} from './fxKit';
import { createJetMaterial, createRingMaterial, jetGeometry } from './geysers';

type F1 = THREE.Node<'float'>;
const DEG = Math.PI / 180;

/** The rig's numbers (metres, degrees). */
export const RIG = {
  lowerH: 22,
  upperH: 26,
  baseW: 12,
  midW: 8.4,
  topW: 4.4,
  /** Where the footing stands from the point 4 m behind the channel edge at the splash distance: along the fall (-: inland) and along the course. */
  offX: -24,
  offZ: 15,
  /** Height of the deck over the highest ground under it (m). */
  deckUp: 3.2,
  /** Fraction of the fall at which the top section snaps off. */
  snapAt: 0.34,
  /** Resting tilt of the lower section from the vertical (it hangs down the cliff) and of the broken top in the water. */
  restLower: 126,
  restUpper: 58,
  /** How deep the foot of the broken top sinks (m): it enters the water at the splash point, its lower lattice drowned. */
  sunk: 9,
} as const;

export interface RigInfo {
  hinge: { x: number; y: number; z: number };
  dir: { x: number; z: number };
  splash: { x: number; y: number; z: number };
  crown: { x: number; y: number; z: number };
  wreckTop: { x: number; y: number; z: number };
  mist: readonly MistVolume[];
  /** Bodies of the derrick, in the order they are drawn. */
  bodies: readonly THREE.Object3D[];
  /** Pose at a catastrophe state, without touching the scene (tests): world position of the upper body's base. */
  upperBase(phase: 0 | 1 | 2, fall: number, since: number, out: THREE.Vector3): THREE.Vector3;
}

const _up = new THREE.Vector3(0, 1, 0);

// ───────────────────────────── geometry ─────────────────────────────

/**
 * A square work platform: an edge beam, open grating with one corner plated over, and railings. Open steel, so that neither
 * standing nor lying tipped in the sea does it show as a square board.
 */
function platform(deck: GeoBuilder, rail: GeoBuilder, y: number, w: number, broken = false): void {
  for (const s of [-1, 1] as const) {
    rail.boxAt(0, y, (s * (w - 0.3)) / 2, w, 0.38, 0.3);
    rail.boxAt((s * (w - 0.3)) / 2, y, 0, 0.3, 0.38, w);
  }
  const bars = Math.max(4, Math.round(w / 0.8));
  // (a broken one has lost the grating of one side: some bars are short, some gone)
  for (let k = 1; k < bars; k++) {
    if (broken && k % 4 === 2) continue;
    const short = broken && k > bars / 2 ? (w * 0.22 * ((k * 5) % 3)) / 2 : 0;
    rail.boxAt(-w / 2 + (w * k) / bars, y + 0.04, short / 2, 0.14, 0.12, w - 0.4 - short);
  }
  for (const t of [-0.17, 0.2] as const) rail.boxAt(0, y - 0.1, w * t, w - 0.4, 0.16, 0.18);
  deck.boxAt(-w * 0.24, y + 0.13, w * 0.22, w * 0.4, 0.08, w * 0.44, 0.04);
  const h = w / 2 - 0.12;
  const sides = [[-h, -h, h, -h], [h, -h, h, h], [h, h, -h, h], [-h, h, -h, -h]] as const;
  // (the corner post its lamp is screwed to stays)
  if (broken) pipe(rail, -h, y, -h, -h, y + 1.35, -h, 0.09, 4);
  for (const [ax, az, bx, bz] of broken ? sides.slice(1) : sides) {
    for (let k = 0; k < 5; k++) {
      const x = ax + ((bx - ax) * k) / 5;
      const z = az + ((bz - az) * k) / 5;
      pipe(rail, x, y, z, x, y + 1.35, z, 0.09, 4);
    }
    pipe(rail, ax, y + 1.35, az, bx, y + 1.35, bz, 0.12, 4);
    pipe(rail, ax, y + 0.7, az, bx, y + 0.7, bz, 0.07, 4);
  }
}

/** A ladder up the face z = `z` between y0 and y1, following a tapering face. */
function ladder(g: GeoBuilder, y0: number, y1: number, z0: number, z1: number): void {
  for (const x of [-0.5, 0.5]) pipe(g, x, y0, z0, x, y1, z1, 0.08, 4);
  for (let y = y0 + 0.5; y < y1; y += 0.75) {
    const k = (y - y0) / (y1 - y0);
    const z = z0 + (z1 - z0) * k;
    pipe(g, -0.5, y, z, 0.5, y, z, 0.05, 3);
  }
}

/** Steel of the lower section: base frame, heavy lattice, two platforms, the drill string, the riser pipes. */
function lowerSection(batch: MatBatch, steel: THREE.Material, paint: THREE.Material, hazard: THREE.Material): void {
  const { lowerH: H, baseW: w0, midW: w1 } = RIG;
  const g = batch.of(steel);
  g.boxAt(0, 0.55, 0, w0 + 2.4, 1.1, 1.5);
  g.boxAt(0, 0.55, w0 / 2, w0 + 2.4, 1.1, 1.5);
  g.boxAt(0, 0.55, -w0 / 2, w0 + 2.4, 1.1, 1.5);
  g.boxAt(w0 / 2, 0.55, 0, 1.5, 1.1, w0 + 2.4);
  g.boxAt(-w0 / 2, 0.55, 0, 1.5, 1.1, w0 + 2.4);
  mast(g, [0, 1, 0], [0, H, 0], w0, w1, 4, 1.15);
  const h = batch.of(hazard);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) h.boxAt((sx * w0) / 2, 1.9, (sz * w0) / 2, 1.9, 1.7, 1.9);
  platform(batch.of(paint), g, H * 0.36, w0 - (w0 - w1) * 0.36 + 2.2);
  platform(batch.of(paint), g, H * 0.97, w1 + 3.4);
  ladder(g, 1, H, w0 / 2 + 0.35, w1 / 2 + 0.35);
  lampStubs(g, false);
  // drill string down the middle with its collars, and two riser pipes on the inland face
  pipe(g, 0, 0.5, 0, 0, H + 1, 0, 0.55, 10);
  for (let y = 3; y < H; y += 3.6) g.cylAt(0, y, 0, 0.82, 0.82, 0.42, 10, 'both');
  const p = batch.of(paint);
  for (const z of [-1.2, 1.2]) {
    pipe(p, -w0 / 2 - 0.55, 0, z, -w1 / 2 - 0.55, H, z, 0.38, 8);
    for (let k = 1; k < 5; k++) {
      const x = -w0 / 2 - 0.55 + ((w0 - w1) / 2) * (k / 5);
      p.cylAt(x, (H * k) / 5, z, 0.55, 0.55, 0.26, 8, 'both');
      pipe(g, x, (H * k) / 5 + 0.13, z, x + 0.9, (H * k) / 5 + 0.13, z, 0.1, 4);
    }
  }
}

/** Steel of the upper section: lattice, monkey board, travelling block, crown block with sheaves, the A-frame and a flare arm. */
function upperSection(batch: MatBatch, steel: THREE.Material, paint: THREE.Material, hazard: THREE.Material): void {
  const { upperH: H, midW: w1, topW: w2 } = RIG;
  const g = batch.of(steel);
  mast(g, [0, 0, 0], [0, H, 0], w1, w2, 5, 0.88);
  platform(batch.of(paint), g, H * 0.52, w1 - (w1 - w2) * 0.52 + 3);
  ladder(g, 0, H, w1 / 2 + 0.3, w2 / 2 + 0.3);
  pipe(g, 0, 1, 0, 0, H * 0.5, 0, 0.45, 8);
  // the travelling block hanging on its falls
  for (const x of [-0.45, 0.45]) pipe(g, x, H + 1, 0, x, H * 0.7, 0, 0.07, 3);
  batch.of(hazard).boxAt(0, H * 0.68, 0, 1.6, 2.1, 1.2);
  pipe(g, 0, H * 0.64, 0, 0, H * 0.57, 0, 0.18, 6);
  // crown: a ring of hazard-painted girders with the sheave beams across it, a railed top and two sheaves
  const crownHalf = (w2 + 2.2) / 2;
  const painted = batch.of(hazard);
  for (const s of [-1, 1] as const) {
    painted.boxAt(0, H + 1.1, s * (crownHalf - 0.32), crownHalf * 2, 1.25, 0.64);
    painted.boxAt(s * (crownHalf - 0.32), H + 1.1, 0, 0.64, 1.25, crownHalf * 2 - 1.28);
    g.boxAt(0, H + 1.2, s * 0.9, crownHalf * 2 - 0.6, 0.55, 0.34);
  }
  platform(batch.of(paint), g, H + 2.1, w2 + 3.2, true);
  for (const z of [-0.9, 0.9]) {
    g.torus(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, H + 3.9, z), 1.15, 0.24, 16, 6);
    pipe(g, -1.3, H + 2.2, z, 0, H + 3.9, z, 0.22, 5);
    pipe(g, 1.3, H + 2.2, z, 0, H + 3.9, z, 0.22, 5);
  }
  pipe(g, -w2 / 2, H + 2.2, 0, 0, H + 8.2, 0, 0.26, 5);
  pipe(g, w2 / 2, H + 2.2, 0, 0, H + 8.2, 0, 0.26, 5);
  pipe(g, 0, H + 3.9, -1.5, 0, H + 8.2, 0, 0.18, 4);
  pipe(g, 0, H + 3.9, 1.5, 0, H + 8.2, 0, 0.18, 4);
  lampStubs(g, true);
  // red and white obstruction bands up the legs
  for (let k = 0; k < 3; k++) {
    const y = H * (0.18 + k * 0.28);
    const w = (w1 - (w1 - w2) * (y / H)) / 2;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) batch.of(hazard).boxAt(sx * w, y, sz * w, 1.15, 2.3, 1.15);
  }
}

/** Where the warning lamps of a section stand: on the corner posts of its railed platforms, and on the peak of the crown's frame. */
function lampSpots(upper: boolean): Array<readonly [number, number, number]> {
  const corners = (width: number, y: number): Array<readonly [number, number, number]> => {
    const h = width / 2 - 0.12;
    return [[-h, y, -h], [h, y, -h], [h, y, h], [-h, y, h]];
  };
  const rail = 1.35;
  if (!upper) return corners(RIG.midW + 3.4, RIG.lowerH * 0.97 + rail);
  return [
    ...corners(RIG.topW + 3.2, RIG.upperH + 2.1 + rail),
    ...corners(RIG.midW - (RIG.midW - RIG.topW) * 0.52 + 3, RIG.upperH * 0.52 + rail),
    [0, RIG.upperH + 8.2, 0],
  ];
}

/** The stubs and collars the lamps are screwed to. */
function lampStubs(g: GeoBuilder, upper: boolean): void {
  for (const [x, y, z] of lampSpots(upper)) {
    pipe(g, x, y - 0.05, z, x, y + 0.2, z, 0.07, 4);
    g.cylAt(x, y + 0.18, z, 0.21, 0.21, 0.08, 8, 'both');
  }
}

/** The warning lamps of both sections: small red domes (pulsing: the tell). */
function lampGeometry(upper: boolean): THREE.BufferGeometry {
  const g = new GeoBuilder();
  for (const [x, y, z] of lampSpots(upper)) g.sphere(xf(x, y + 0.26, z, 0.23, 0.3, 0.23), 8, 3, 0, Math.PI / 2);
  return g.build(false);
}

/**
 * A torn piece of platform: strips of plate broken off at unlike lengths on a deep edge beam, bars of its grating sticking out
 * past the tear and one post of its rail bent over.
 */
function deckShard(g: GeoBuilder, m: THREE.Matrix4, w: number, l: number, n: number): void {
  const part = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0, roll = 0): void => {
    g.box(m.clone().multiply(xf(x, y, z, sx, sy, sz, yaw, pitch, roll)));
  };
  const point = (x: number, y: number, z: number): [number, number, number] => {
    const v = new THREE.Vector3(x, y, z).applyMatrix4(m);
    return [v.x, v.y, v.z];
  };
  const shares = [1, 0.62, 0.84, 0.46];
  for (let k = 0; k < 3; k++) {
    const len = l * shares[(k + n) % 4]!;
    part(((k - 1) * w) / 3, 0.05 * ((k + n) % 2), (len - l) / 2, w / 3 - 0.07, 0.18, len, 0.05 * (k - 1), 0.03 * ((n + k) % 3 - 1), 0.05 * (k - 1));
  }
  // the edge beam and a cross beam under it
  part(-w / 2, -0.2, 0, 0.2, 0.46, l * 1.12);
  part(0, -0.26, -l * 0.32, w * 1.1, 0.3, 0.18);
  for (let k = 0; k < 4; k++) {
    const x = -w / 2 + 0.2 + (k / 3) * (w - 0.4);
    const from = point(x, -0.02, l * 0.1);
    const to = point(x + 0.12 * ((k % 3) - 1), -0.02 + 0.3 * ((k + n) % 2), l * (0.56 + 0.13 * ((k * 3 + n) % 3)));
    pipe(g, from[0], from[1], from[2], to[0], to[1], to[2], 0.055, 4);
  }
  const foot = point(-w / 2, 0, -l * 0.3);
  const head = point(-w / 2 - 0.3, 0.95, -l * 0.36);
  const end = point(-w / 2 + 0.2, 0.8, l * 0.28);
  pipe(g, foot[0], foot[1], foot[2], head[0], head[1], head[2], 0.07, 4);
  pipe(g, head[0], head[1], head[2], end[0], end[1], end[2], 0.06, 4);
}

/**
 * What lies round the broken top after the collapse, about a point on the water (the builder's origin): legs torn out and bent,
 * pieces of the lattice half under, torn pieces of platform, snapped banded legs, crumpled pipe and drums. Nothing far from the wreck.
 */
function wreckage(batch: MatBatch, steel: THREE.Material, paint: THREE.Material, hazard: THREE.Material): void {
  const g = batch.of(steel);
  const bent: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
    [[-2.8, -3, 4.4], [-4.6, 4.8, 6], [-7.6, 5.4, 5.2]],
    [[4.2, -3, -3.2], [5.6, 3.6, -5.8], [4.9, 7.1, -7]],
    [[1.2, -3, 6.2], [3.6, 7.4, 8.4], [6.8, 5.9, 9.6]],
    [[-5.2, -2.5, -4.4], [-6.8, 3.1, -6.6]],
    [[6.8, -2.5, 2.4], [8.6, 2.2, 3], [7.9, 2.6, 5.6]],
  ];
  for (const leg of bent) {
    for (let k = 0; k + 1 < leg.length; k++) {
      const a = leg[k]!;
      const b = leg[k + 1]!;
      pipe(g, a[0], a[1], a[2], b[0], b[1], b[2], k === 0 ? 0.42 : 0.32, 7);
      // the torn flange at each break
      g.cylAt(b[0], b[1] - 0.14, b[2], 0.52, 0.46, 0.28, 7, 'both');
    }
  }
  mast(g, [-8.2, -1.6, -0.8], [-2.2, 4.2, -8.4], 3.1, 2.3, 3, 0.34);
  mast(g, [7.6, -1.3, 3.8], [1.4, 2.1, 11.2], 2.6, 2, 3, 0.3);
  for (const [a, b] of [
    [[-6.8, 0.2, 1.5], [-1.2, 1.7, 7.2]], [[1.6, -0.5, -7.6], [7.2, 1.2, -1.8]], [[-3.2, 0.5, -2.2], [-7.4, -0.3, -7.2]], [[2.4, 0.15, 1.2], [8.2, 0.6, -0.6]],
  ] as const) pipe(g, a[0], a[1], a[2], b[0], b[1], b[2], 0.2, 6);
  // the platform broke up as it landed: thick torn pieces lying low in the sea, none flat, none square
  const torn: ReadonlyArray<readonly [number, number, number, number, number, number, number, number]> = [
    // x, y, z, yaw, pitch, roll, width, length
    [2.6, -0.12, -5.4, 0.62, 0.21, -0.13, 2.7, 2.5], [-0.9, -0.28, -7.6, -0.45, -0.16, 0.24, 1.9, 2.1], [4.8, -0.34, -3.1, 1.9, 0.12, 0.31, 1.6, 1.7],
    [-4.9, -0.2, 1.2, 2.6, -0.24, -0.18, 2.1, 1.6],
  ];
  torn.forEach(([x, y, z, yaw, pitch, roll, w, l], n) => deckShard(g, xf(x, y, z, 1, 1, 1, yaw, pitch, roll).clone(), w, l, n));
  const p = batch.of(paint);
  const h = batch.of(hazard);
  // snapped lengths of the banded legs, awash
  pipe(h, -3.9, -0.2, 6.3, -2.2, 0.75, 7.9, 0.34, 8);
  pipe(h, 3.9, 0.25, 0.1, 6.1, -0.3, 1.2, 0.36, 8);
  pipe(h, -6.9, -0.1, -2.9, -5.2, 0.45, -4.6, 0.28, 8);
  // loose pipe crumpled over the heap
  for (const [a, b, c] of [
    [[-1.2, -0.4, -3.6], [0.6, 1.5, -4.6], [2.9, 0.1, -3.9]], [[1.4, -0.5, 5.2], [0.1, 1.1, 4.1], [-2.6, 0.2, 4.9]], [[5.6, -0.4, -7.1], [3.9, 0.9, -8.2], [3.2, -0.3, -6.4]],
  ] as const) {
    pipe(g, a[0], a[1], a[2], b[0], b[1], b[2], 0.13, 6);
    pipe(g, b[0], b[1], b[2], c[0], c[1], c[2], 0.13, 6);
  }
  // drums riding low in the water
  for (const [x, z, a] of [[-1.7, 8.8, 0.4], [6.8, 6.1, 2.1], [7.4, -5.2, 1.2], [-7.8, 4.4, 2.8], [3.1, -8.9, 0.1]] as const) {
    const dx = Math.cos(a) * 0.72;
    const dz = Math.sin(a) * 0.72;
    pipe(p, x - dx, 0.12, z - dz, x + dx, 0.24, z + dz, 0.54, 9);
    for (const s of [-1, 1] as const) pipe(g, x + dx * 0.55 * s - dx * 0.07, 0.18 + 0.03 * s, z + dz * 0.55 * s - dz * 0.07, x + dx * 0.55 * s + dx * 0.07, 0.18 + 0.03 * s, z + dz * 0.55 * s + dz * 0.07, 0.58, 9);
  }
}

function lampMaterial(fx: CalderaFx): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:rigLamp';
  const t = fx.time as unknown as F1;
  // the registry's rig lamp swell: one smooth red pulse a second (0.9 Hz), 45 % deep; each lamp breathes a little apart
  const sw = swellNode(SWELLS.rigLamp, t, positionWorld.x.mul(0.31).add(positionWorld.z.mul(0.27)));
  const c = new THREE.Color(PAL.rigLamp);
  m.colorNode = mix(vec3(c.r, c.g, c.b).mul(1.1), vec3(c.r, c.g, c.b).mul(5.5), sw.sub(0.55).mul(1.1).clamp(0, 1));
  return m;
}

// ───────────────────────────── splash sprites ─────────────────────────────

function splashSeeds(rnd: () => number, x: number, y: number, z: number, density: number): SpriteSeed[] {
  const out: SpriteSeed[] = [];
  // the body of the burst: big opaque masses shooting up and out
  for (let i = 0; i < scaled(70, density, 28); i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 8;
    out.push({
      x: x + Math.cos(a) * r, y: y + 0.4, z: z + Math.sin(a) * r, vx: Math.cos(a) * (1 + rnd() * 5), vy: 15 + rnd() * 20, vz: Math.sin(a) * (1 + rnd() * 5),
      size: 9 + rnd() * 10, life: 4.6 + rnd() * 2.4, phase: rnd() * 0.55, seed: rnd(),
    });
  }
  // the spray: small fast drops
  for (let i = 0; i < scaled(200, density, 70); i++) {
    const a = rnd() * Math.PI * 2;
    const s = 3 + rnd() * 15;
    out.push({
      x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 12 + rnd() * rnd() * 34, vz: Math.sin(a) * s,
      size: 1.3 + rnd() * 2.8, life: 3 + rnd() * 2.6, phase: rnd() * 0.8, seed: rnd(),
    });
  }
  // the surge: foam masses racing outward across the basin
  for (let i = 0; i < scaled(70, density, 28); i++) {
    const a = (i / 70) * Math.PI * 2 + rnd() * 0.08;
    const s = 15 + rnd() * 10;
    out.push({
      x: x + Math.cos(a) * 6, y: y + 1.3, z: z + Math.sin(a) * 6, vx: Math.cos(a) * s, vy: 1 + rnd() * 3.5, vz: Math.sin(a) * s,
      size: 6.5 + rnd() * 6, life: 5 + rnd() * 2, phase: 0.1 + rnd() * 0.5, seed: rnd(),
    });
  }
  return out;
}

// ───────────────────────────── the rig ─────────────────────────────

const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** The deck the rig stands on (local frame: +X along the fall, +Z along the course; the footing is the origin). */
export const PAD = { x0: -13, x1: 8.5, z0: -11, z1: 11.5 } as const;

export interface RigStand {
  hinge: { x: number; y: number; z: number };
  dir: { x: number; z: number };
  /** Local (lx, lz) to world x / z. */
  at(lx: number, lz: number, out: { x: number; z: number }): { x: number; z: number };
  /** Yaw (about +Y) that turns a box's local +X onto the fall direction. */
  yaw: number;
  /** Lowest ground under the deck (its legs reach it). */
  low: number;
  /** Highest ground under the deck. */
  ground: number;
  halfWidth: number;
}

/** Where the rig stands: on the island by the cliff, upstream of the hidden route, on a trussed deck over the highest ground under it. */
export function rigStand(ctx: BuildContext): RigStand {
  const c = CATASTROPHE;
  const f = site(ctx, c.splash.s, 0, 0);
  const hw = f.halfWidth;
  const origin = { ...site(ctx, c.splash.s, -(hw + 4), 0) };
  const dx = c.dir.x;
  const dz = c.dir.z;
  const hx = origin.x + dx * RIG.offX - dz * RIG.offZ;
  const hz = origin.z + dz * RIG.offX + dx * RIG.offZ;
  const at = (lx: number, lz: number, out: { x: number; z: number }): { x: number; z: number } => {
    out.x = hx + dx * lx - dz * lz;
    out.z = hz + dz * lx + dx * lz;
    return out;
  };
  let ground = -Infinity;
  let low = Infinity;
  const q = { x: 0, z: 0 };
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 6; j++) {
      at(PAD.x0 + ((PAD.x1 - PAD.x0) * i) / 6, PAD.z0 + ((PAD.z1 - PAD.z0) * j) / 6, q);
      const h = ctx.ground.heightAt(q.x, q.z);
      ground = Math.max(ground, h);
      low = Math.min(low, h);
    }
  }
  return { hinge: { x: hx, y: ground + RIG.deckUp, z: hz }, dir: { x: dx, z: dz }, at, yaw: Math.atan2(-dz, dx), low, ground, halfWidth: hw };
}

/** Build the rig, its splash, its mist and its wreck. Registered as dynamic parts. */
export function buildRig(ctx: BuildContext, fx: CalderaFx): RigInfo {
  const c = CATASTROPHE;
  const stand = rigStand(ctx);
  const hinge = stand.hinge;
  const dx = c.dir.x;
  const dz = c.dir.z;
  // the frame of the rig: +X along the fall (toward the outer rim), +Y up, +Z = X cross Y
  const G = new THREE.Object3D();
  G.name = 'caldera:rig';
  G.position.set(hinge.x, hinge.y, hinge.z);
  G.matrixAutoUpdate = true;
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(dx, 0, dz), _up, new THREE.Vector3(-dz, 0, dx));
  G.quaternion.setFromRotationMatrix(basis);
  ctx.root.add(G);

  const steel = ctx.materials.surface('rustSteel');
  const paint = ctx.materials.surface('paintedSteel');
  const hazard = ctx.materials.surface('hazard');
  const cast = ctx.quality === 'ultra' || ctx.quality === 'high';
  const batches: MatBatch[] = [];
  const section = (name: string, fill: (b: MatBatch) => void): THREE.Object3D => {
    const batch = new MatBatch();
    batches.push(batch);
    fill(batch);
    const group = batch.flush(name, cast);
    // one name family for the derrick's own meshes (the budget test reads their shadow flags)
    group.children.forEach((m, i) => { m.name = `caldera:rigSteel:${name}:${i}`; m.userData.noMerge = true; (m as THREE.Mesh).castShadow = cast; });
    return group;
  };
  const lower = new THREE.Object3D();
  const upper = new THREE.Object3D();
  lower.name = 'caldera:rigLower';
  upper.name = 'caldera:rigUpper';
  lower.add(section('lower', (b) => lowerSection(b, steel, paint, hazard)));
  upper.add(section('upper', (b) => upperSection(b, steel, paint, hazard)));
  const lamps = lampMaterial(fx);
  const lampGeos = [lampGeometry(false), lampGeometry(true)];
  const lampMeshes = lampGeos.map((geo, i) => {
    const m = new THREE.Mesh(geo, lamps);
    m.name = i === 0 ? 'caldera:rigLampsLower' : 'caldera:rigLampsUpper';
    m.userData.noMerge = true;
    (i === 0 ? lower : upper).add(m);
    return m;
  });
  G.add(lower, upper);

  // landing pose of the broken top, in the rig's frame (x along the fall, y up from the footing, z along the course)
  const splashRel = new THREE.Vector3(c.splash.x - hinge.x, c.splash.y - hinge.y - RIG.sunk, c.splash.z - hinge.z);
  const Xw = new THREE.Vector3(dx, 0, dz);
  const Zw = new THREE.Vector3(-dz, 0, dx);
  const rest2 = RIG.restUpper * DEG;
  /** Where the slanting top breaks the water, and its drowned foot back along the slant. */
  const entry = { x: splashRel.dot(Xw), y: splashRel.y + RIG.sunk, z: splashRel.dot(Zw) };
  const land = { x: entry.x - RIG.sunk * Math.tan(rest2), y: splashRel.y, z: entry.z };
  /** The point `along` metres up the axis of the landed top. */
  const lying = (along: number): THREE.Vector3 => local(land.x + along * Math.sin(rest2), land.y + along * Math.cos(rest2), land.z);

  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);

  const pose = { lowerTilt: 0, ux: 0, uy: 0, uz: 0, uTilt: 0, uTwist: 0 };
  // the tell: it already leans out over the drop, and creaks about that lean
  const steadyTilt = (t: number): number => (2.4 + 0.75 * Math.sin(t * 0.8) + 0.28 * Math.sin(t * 2.1 + 1) + 0.12 * Math.sin(t * 5.3)) * DEG;
  /** Poses of both sections for a catastrophe state (pure). */
  const poseOf = (phase: 0 | 1 | 2, fall: number, since: number, time: number): void => {
    const L1 = RIG.lowerH;
    if (phase === 0) {
      const e = steadyTilt(time);
      pose.lowerTilt = e;
      pose.ux = L1 * Math.sin(e); pose.uy = L1 * Math.cos(e); pose.uz = 0;
      pose.uTilt = e * 1.35 + 0.35 * DEG * Math.sin(time * 1.3 + 2);
      pose.uTwist = 0;
      return;
    }
    const rest1 = RIG.restLower * DEG;
    const start = 2.4 * DEG;
    let tau = fall;
    let settle = 0;
    if (phase === 2) { tau = 1; settle = Math.exp(-2.4 * since) * Math.sin(8 * since) * 2.2 * DEG; }
    // the lower section tips outward: slow start, accelerating
    pose.lowerTilt = start + (rest1 - start) * Math.pow(tau, 2.1) + settle;
    const snap = RIG.snapAt;
    const aTilt = pose.lowerTilt;
    if (tau <= snap) {
      pose.ux = L1 * Math.sin(aTilt); pose.uy = L1 * Math.cos(aTilt); pose.uz = 0;
      pose.uTilt = aTilt + 7 * DEG * smooth(tau / snap) + 0.8 * DEG;
      pose.uTwist = 0;
    } else {
      // the top section leaves its mount where it snapped and falls to the splash point, tumbling
      const a1 = start + (rest1 - start) * Math.pow(snap, 2.1);
      const bx = L1 * Math.sin(a1);
      const by = L1 * Math.cos(a1);
      const k = phase === 2 ? 1 : (tau - snap) / (1 - snap);
      const ex = k * k;
      const ez = smooth(k);
      pose.ux = bx + (land.x - bx) * ez;
      pose.uy = by + (land.y - by) * ex;
      pose.uz = land.z * ez;
      pose.uTilt = (a1 + 7.8 * DEG) + (RIG.restUpper * DEG - (a1 + 7.8 * DEG)) * ez + Math.sin(k * Math.PI) * 1.3;
      pose.uTwist = 0.7 * Math.sin(k * 3.2) * (1 - k) + (phase === 2 ? 0.2 : 0);
      if (phase === 2) { pose.uy += 0.3 * Math.exp(-1.3 * since) * Math.sin(5.2 * since); pose.uTilt += 0.025 * Math.exp(-0.8 * since) * Math.sin(3.1 * since); }
    }
  };
  const apply = (): void => {
    q1.setFromAxisAngle(zAxis, -pose.lowerTilt);
    lower.quaternion.copy(q1);
    upper.position.set(pose.ux, pose.uy, pose.uz);
    q1.setFromAxisAngle(zAxis, -pose.uTilt);
    q2.setFromAxisAngle(yAxis, pose.uTwist);
    upper.quaternion.copy(q1).multiply(q2);
  };
  poseOf(0, 0, -1, 0);
  apply();

  const local = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyQuaternion(G.quaternion).add(G.position);

  // ───── the well-head's steam: bursting on a smooth envelope (the tell), and what stays after ─────
  const wellP = local(-10, 3.4, 6);
  const rndS = ctx.rng('rig:steam');
  const steamSeeds: SpriteSeed[] = [];
  for (let i = 0; i < scaled(30, ctx.q.density, 12); i++) {
    const a = rndS() * Math.PI * 2;
    const r = Math.sqrt(rndS()) * 1.9;
    steamSeeds.push({ x: wellP.x, y: wellP.y, z: wellP.z, vx: Math.cos(a) * r, vy: 0.55 + rndS() * 0.45, vz: Math.sin(a) * r, size: 2.4 + rndS() * 3, life: 2.6 + rndS() * 1.6, phase: rndS(), seed: rndS(), vent: 0 });
  }
  const steamGeo = buildSprites(steamSeeds, 8, [26]);
  const steamMesh = spriteMesh(ctx, 'caldera:rigSteam', steamGeo, shared(fx, 'steam:rig', () => createPlumeMaterial(fx, { base: [1.5, 0.95, 0.65], top: [0.82, 0.8, 0.84], alpha: 0.42 })), { renderOrder: 7, cullDist: 700 });
  // sparks pouring off the straining footing while it still stands
  const rndK = ctx.rng('rig:sparks');
  const sparkSeeds: SpriteSeed[] = [];
  for (let i = 0; i < scaled(60, ctx.q.density, 24); i++) {
    const p = local(RIG.baseW / 2 + rndK() * 0.8, 1.4 + rndK(), (rndK() < 0.5 ? -1 : 1) * (RIG.baseW / 2));
    sparkSeeds.push({ x: p.x, y: p.y, z: p.z, vx: dx * (1 + rndK() * 3) + (rndK() - 0.5) * 2, vy: -2 - rndK() * 5, vz: dz * (1 + rndK() * 3) + (rndK() - 0.5) * 2, size: 0.2 + rndK() * 0.36, life: 0.9 + rndK() * 1.4, phase: rndK(), seed: rndK() });
  }
  const sparkGeo = buildSprites(sparkSeeds, 12);
  const sparkMesh = spriteMesh(ctx, 'caldera:rigSparks', sparkGeo, shared(fx, 'embers', () => createEmberMaterial(fx)), { renderOrder: 9, cullDist: 700 });

  // ───── the splash: a column of water, a foam ring, torn steel and spray ─────
  const since = newUniform(0);
  const gate = newUniform(0);
  const sprayMat = createSprayMaterial(since, gate);
  const sprays = buildSprites(splashSeeds(ctx.rng('rig:splash'), c.splash.x, c.splash.y, c.splash.z, ctx.q.density), 130);
  const sprayMesh = spriteMesh(ctx, 'caldera:splashSpray', sprays, sprayMat, { renderOrder: 9, cullDist: 900, frustumCulled: false });
  const columnGeo = jetGeometry(ctx.quality);
  const column = new THREE.Mesh(columnGeo, shared(fx, 'geyser:jet', () => createJetMaterial(fx)));
  column.name = 'caldera:splashColumn';
  column.position.set(c.splash.x, c.splash.y - 0.5, c.splash.z);
  column.renderOrder = 8;
  column.frustumCulled = false;
  column.userData.cullDist = 900;
  const ringGeo = new THREE.RingGeometry(0.06, 1, 56, 3).rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, shared(fx, 'geyser:ring', () => createRingMaterial(fx)));
  ring.name = 'caldera:splashRing';
  ring.position.set(c.splash.x, c.splash.y + 1.1, c.splash.z);
  ring.renderOrder = 6;
  ring.userData.cullDist = 900;
  const chunkGeoB = new GeoBuilder();
  chunkGeoB.boxAt(0, 0, 0, 2.6, 0.35, 0.35);
  chunkGeoB.boxAt(0.7, 0.55, 0, 0.3, 1.5, 0.3, 0, 0, 0.5);
  chunkGeoB.boxAt(-0.5, 0, 0.4, 1.1, 0.18, 0.9);
  const chunkGeo = chunkGeoB.build(false);
  const CHUNKS = 34;
  const chunks = new THREE.InstancedMesh(chunkGeo, steel, CHUNKS);
  chunks.name = 'caldera:splashDebris';
  chunks.frustumCulled = false;
  chunks.userData.cullDist = 800;
  const rndD = ctx.rng('rig:debris');
  const flights = Array.from({ length: CHUNKS }, () => {
    const a = rndD() * Math.PI * 2;
    const v = 6 + rndD() * 15;
    return { vx: Math.cos(a) * v, vz: Math.sin(a) * v, vy: 13 + rndD() * 17, s: 0.6 + rndD() * 1.5, spin: (rndD() - 0.5) * 9, a };
  });
  const cm = new THREE.Matrix4();
  const cq = new THREE.Quaternion();
  const ce = new THREE.Euler();
  const cp = new THREE.Vector3();
  const cs = new THREE.Vector3();
  const flyChunks = (t: number): void => {
    for (let i = 0; i < CHUNKS; i++) {
      const f = flights[i]!;
      const y = c.splash.y + f.vy * t - 4.9 * t * t;
      cp.set(c.splash.x + f.vx * t, Math.max(c.splash.y - 2.5, y), c.splash.z + f.vz * t);
      ce.set(f.spin * Math.min(t, 3), f.a, f.spin * 0.6 * Math.min(t, 3));
      cq.setFromEuler(ce);
      const s = y < c.splash.y - 2 ? 0 : f.s;
      cs.set(s, s, s);
      chunks.setMatrixAt(i, cm.compose(cp, cq, cs));
    }
    chunks.instanceMatrix.needsUpdate = true;
  };
  flyChunks(0);
  const splashMeshes: THREE.Mesh[] = [sprayMesh, column, ring, chunks];
  for (const m of splashMeshes) m.visible = false;
  ctx.root.add(column, ring, chunks);

  // ───── the wreck: fire on the broken top, a column of black smoke, steam where it stands in the water ─────
  const wreckTop = lying(RIG.upperH * 0.88);
  const rndF = ctx.rng('rig:fire');
  const fireSeeds: SpriteSeed[] = [];
  const smokeSeeds: SpriteSeed[] = [];
  const steamW: SpriteSeed[] = [];
  for (let i = 0; i < scaled(46, ctx.q.density, 18); i++) {
    const k = rndF();
    const p = wreckTop.clone().lerp(lying(RIG.sunk / Math.cos(rest2)), k * 0.9);
    fireSeeds.push({ x: p.x + (rndF() - 0.5) * 6, y: p.y - 1.2, z: p.z + (rndF() - 0.5) * 6, vx: 0.8 + rndF() * 0.9, vy: 2.2 + rndF() * 2.6, vz: 0.4 + rndF() * 0.6, size: 1.2 + rndF() * rndF() * 3.2, life: 0.8 + rndF() * 0.9, phase: rndF(), seed: rndF() });
  }
  for (let i = 0; i < scaled(44, ctx.q.density, 18); i++) {
    smokeSeeds.push({ x: wreckTop.x + (rndF() - 0.5) * 5, y: wreckTop.y + 1.6, z: wreckTop.z + (rndF() - 0.5) * 5, vx: 2.2 + rndF() * 1.4, vy: 6 + rndF() * 3.4, vz: 1 + rndF(), size: 5 + rndF() * 5, life: 8 + rndF() * 3, phase: (i + rndF()) / scaled(44, ctx.q.density, 18), seed: rndF() });
  }
  for (let i = 0; i < scaled(22, ctx.q.density, 8); i++) {
    const a = rndF() * Math.PI * 2;
    steamW.push({ x: c.splash.x + Math.cos(a) * 5, y: c.splash.y + 0.8, z: c.splash.z + Math.sin(a) * 5, vx: 1 + rndF(), vy: 3 + rndF() * 3, vz: 0.5, size: 3 + rndF() * 4, life: 3.5 + rndF() * 2, phase: rndF(), seed: rndF() });
  }
  const fireGeo = buildSprites(fireSeeds, 8);
  const smokeGeo = buildSprites(smokeSeeds, 14);
  const wreckGeo = buildSprites(steamW, 10);
  const fireMesh = spriteMesh(ctx, 'caldera:wreckFire', fireGeo, shared(fx, 'flame:wreck', () => createFlameMaterial(fx, { base: [3.4, 1.1, 0.16], top: [0.9, 0.14, 0.02], alpha: 0.8 }, 'caldera:wreckFire')), { renderOrder: 8, cullDist: 900 });
  const smokeMesh = spriteMesh(ctx, 'caldera:wreckSmoke', smokeGeo, shared(fx, 'steam:black', () => createSteamMaterial(fx, { base: [0.34, 0.12, 0.05], top: [0.03, 0.025, 0.028], alpha: 0.78 }, 'caldera:wreckSmoke')), { renderOrder: 7, cullDist: 900 });
  const wreckMesh = spriteMesh(ctx, 'caldera:wreckSteam', wreckGeo, shared(fx, 'steam:wreck', () => createSteamMaterial(fx, { base: [1.5, 0.85, 0.55], top: [0.7, 0.68, 0.7], alpha: 0.36 }, 'caldera:wreckSteam')), { renderOrder: 7, cullDist: 800 });
  const litter = section('wreckage', (b) => wreckage(b, steel, paint, hazard));
  litter.position.set(entry.x, entry.y, entry.z);
  G.add(litter);
  const wrecked = [fireMesh, smokeMesh, wreckMesh];
  for (const m of [...wrecked, litter]) m.visible = false;

  // ───── mist (the only volumes of the course that move) ─────
  const mA: MistVolume = { x: c.splash.x, y: c.splash.y, z: c.splash.z, radius: 44, height: 30, density: 0 };
  const mB: MistVolume = { x: c.splash.x, y: c.splash.y, z: c.splash.z, radius: 26, height: 16, density: 0 };
  ctx.mist.push(mA, mB);

  // ───── lights ─────
  const crown = local(0, RIG.lowerH + RIG.upperH + 5, 0);
  const foot = local(6, 5, 0);
  const lit = { crown: 1, wreck: 0, burst: 0 };
  ctx.lights.add({
    x: crown.x, y: crown.y, z: crown.z, color: PAL.rigLamp, intensity: 900, distance: 82, volumetric: 0.6,
    pulse: (t) => lit.crown * (0.4 + 0.6 * ((swell(SWELLS.rigLamp, t, 0) - (1 - SWELLS.rigLamp.depth)) / (2 * SWELLS.rigLamp.depth))),
  });
  // the derrick is lit from its deck, so it stands out against the sky
  ctx.lights.add({ x: foot.x, y: foot.y + 9, z: foot.z, color: '#ffb070', intensity: 1500, distance: 70, pulse: swellPulse(SWELLS.vent, 2.4) });
  ctx.lights.add({
    x: wreckTop.x, y: wreckTop.y + 2.4, z: wreckTop.z, color: '#ff7a24', intensity: 950, distance: 80, volumetric: 0.4,
    pulse: (t) => lit.wreck * swell(SWELLS.vent, t, 1.1),
  });

  // ───── animation ─────
  const part: DynamicPart = {
    update(_dt: number, time: number): void {
      const cat = fx.cat;
      poseOf(cat.phase, cat.fall, cat.since, time);
      apply();
      const after = cat.phase === 2;
      const falling = cat.phase === 1;
      // the lamps die as the footing gives way: nothing glows on a derrick that is falling
      lampMeshes[0]!.visible = cat.phase === 0;
      lampMeshes[1]!.visible = cat.phase === 0;
      lit.crown = cat.phase === 0 ? 1 : falling ? 1 - smooth(cat.fall / 0.4) : 0;
      lit.wreck = after ? smooth(cat.since / 1.5) : 0;
      writeVentEnvelope(steamGeo, 0, steamSeeds.length * 4, after ? 0.15 : Math.max(0.05, geyserEnvelope(fx.sim * 1.55, 5)));
      sparkMesh.visible = cat.phase === 0;
      const splashing = after && cat.since < 10.5;
      for (const m of splashMeshes) m.visible = splashing;
      since.value = after ? cat.since : 0;
      gate.value = splashing ? smooth(cat.since / 0.15) * (1 - smooth((cat.since - 7) / 3.4)) : 0;
      if (splashing) {
        const t = cat.since;
        // up in under a second to fifty-odd metres, standing a moment, falling back
        const rise = smooth(t / 0.75) * (1 - smooth((t - 2.1) / 4.2));
        column.visible = rise > 0.015;
        column.scale.set(7.5 + t * 1.5, 56 * rise, 7.5 + t * 1.5);
        ring.scale.setScalar(8 + 62 * smooth(t / 6.5));
        ring.visible = t < 8.5;
        flyChunks(t);
      }
      for (const m of wrecked) m.visible = after;
      litter.visible = after;
      // the surge: a wall of mist at the impact, a lingering haze after it; before the impact the volumes are zero
      if (after) {
        const t = cat.since;
        mA.density = 0.95 * smooth(t / 0.4) * (1 - smooth((t - 4) / 4)) + 0.2;
        mB.density = mA.density * 0.8;
      } else { mA.density = 0; mB.density = 0; }
    },
    dispose(): void {
      G.removeFromParent();
      for (const b of batches) b.dispose();
      chunks.dispose();
    },
  };
  ctx.addDynamic(part);
  ownedPart(ctx, [steamMesh, sparkMesh, ...splashMeshes, ...wrecked], [...lampGeos, steamGeo, sparkGeo, sprays, columnGeo, ringGeo, chunkGeo, fireGeo, smokeGeo, wreckGeo, sprayMat, lamps]);

  const scratchV = new THREE.Vector3();
  return {
    hinge, dir: { x: dx, z: dz }, splash: { x: c.splash.x, y: c.splash.y, z: c.splash.z },
    crown: { x: crown.x, y: crown.y, z: crown.z }, wreckTop: { x: wreckTop.x, y: wreckTop.y, z: wreckTop.z },
    mist: [mA, mB], bodies: [lower, upper],
    upperBase(phase, fall, since, out): THREE.Vector3 {
      poseOf(phase, fall, since, 0);
      scratchV.set(pose.ux, pose.uy, pose.uz).applyQuaternion(G.quaternion).add(G.position);
      return out.copy(scratchV);
    },
  };
}

export { RIG_LAMP_HZ };
