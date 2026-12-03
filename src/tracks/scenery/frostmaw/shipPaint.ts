/**
 * The icebreaker's paint: ONE procedural node material that paints every part of a ship, lit windows and lamps included, so a
 * whole ship is one or two merged kit chunks.
 *
 * Which coat a vertex takes is carried per vertex in the kit's float attribute `aWaterY` (kit.customTerrain; the same trick as
 * the Solaris foam fade): on a ship it is NOT a water height, it is an index into COATS.
 *
 * Everything is computed in the ship's own frame (local -Z is the bow): long welded hull plates with their raised weld beads and
 * the faint dimpling over the frames, the wet band over the black ice belt and the salt frost that climbs the bow, the crusted
 * rime at the waterline, rust weeping from the freeing ports and cabin ports, panel joints and dirt runs on the deckhouses, snow
 * banked against the bulwarks, coamings and deckhouses with trodden walkways between, the broken ice under the bow, and the
 * ship's own floodlights as steady baked light (no light-pool slots, nothing animated).
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { PAL } from './kit';

/** Coat indices (the value written to `aWaterY`). */
export const COAT = {
  hull: 0, deck: 1, white: 2, orange: 3, dark: 4, grey: 5, yellow: 6, red: 7,
  snow: 8, glass: 9, heli: 10, mark: 11, black: 12, wood: 13, ice: 14, tarp: 15,
  // the ship's own lights: windows, lamps and navigation lights glow from the paint itself, steadily
  winCabin: 16, winDim: 17, winWork: 18, winBridge: 19, lamp: 20, amber: 21, port: 22, starboard: 23, pad: 24,
  bronze: 25,
  /** The rubbing strake: red paint worn to bare steel along its face. */
  rub: 26,
  /** The broken ice under the bow: the snow on a plate's back, its broken edge, and a plate awash. */
  floeTop: 27, floeEdge: 28, floeWet: 29,
  /** The lumpy crust the icicles hang from. */
  rime: 30,
  /** The reactor's removable shield lid. */
  shield: 31,
  rubber: 32, canvas: 33,
  /** Weathered cast iron: the anchors. */
  iron: 34,
  /** The plating in the shadow of the towing notch. */
  notch: 35,
} as const;
export type Coat = (typeof COAT)[keyof typeof COAT];

export interface CoatSpec {
  color: string;
  rough: number;
  metal: number;
  /** Tone variation (fraction of the albedo). */
  vary: number;
  /** Snow cover on faces that look up (0 = swept clean, 1 = buried). */
  snow: number;
  /** Strength of the dirt runs down vertical faces. */
  streak: number;
  /** A lamp or a lit pane: its colour and strength. */
  glow?: readonly [string, number];
}

function lit(color: string, intensity: number): CoatSpec {
  return { color: '#3d434c', rough: 0.4, metal: 0, vary: 0, snow: 0, streak: 0, glow: [color, intensity] };
}

/** One row per COAT index, in order. Every colour stays above the course's luminance floor (the scene is polar twilight). */
export const COATS: readonly CoatSpec[] = [
  { color: '#d6401f', rough: 0.46, metal: 0.16, vary: 0.07, snow: 0.55, streak: 0 }, // hull: red-orange topsides
  { color: '#46605a', rough: 0.82, metal: 0.05, vary: 0.13, snow: 0.43, streak: 0 }, // deck: worn anti-slip green
  { color: '#d6dde2', rough: 0.5, metal: 0.08, vary: 0.07, snow: 0.8, streak: 0.5 }, // white deckhouses
  { color: '#f46a1b', rough: 0.45, metal: 0.1, vary: 0.1, snow: 0.5, streak: 0.22 }, // rescue orange
  { color: '#4b5662', rough: 0.55, metal: 0.45, vary: 0.2, snow: 0.34, streak: 0.12 }, // machinery
  { color: '#97a4ae', rough: 0.45, metal: 0.5, vary: 0.13, snow: 0.34, streak: 0.18 }, // galvanised
  { color: '#e5a71c', rough: 0.52, metal: 0.2, vary: 0.13, snow: 0.45, streak: 0.4 }, // crane yellow
  { color: '#c93a1f', rough: 0.46, metal: 0.14, vary: 0.12, snow: 0.45, streak: 0.3 }, // red paint (no plating)
  { color: '#bcd0e3', rough: 0.92, metal: 0, vary: 0.1, snow: 1, streak: 0 }, // snow
  { color: '#2f4a61', rough: 0.12, metal: 0.55, vary: 0.08, snow: 0, streak: 0 }, // dark glass
  { color: '#31604f', rough: 0.82, metal: 0.04, vary: 0.1, snow: 0.22, streak: 0 }, // helideck
  { color: '#eef2ee', rough: 0.6, metal: 0, vary: 0.08, snow: 0, streak: 0.12 }, // painted marks
  { color: '#343c46', rough: 0.52, metal: 0.3, vary: 0.2, snow: 0.3, streak: 0.1 }, // black paint
  { color: '#9a754c', rough: 0.8, metal: 0, vary: 0.24, snow: 0.55, streak: 0.15 }, // timber
  { color: '#8398a8', rough: 0.05, metal: 0.3, vary: 0.2, snow: 0.1, streak: 0 }, // icicles: dark clear ice
  { color: '#4f7390', rough: 0.74, metal: 0.04, vary: 0.2, snow: 0.45, streak: 0.2 }, // tarpaulin
  lit(PAL.window, 1.75), // a lit cabin
  lit(PAL.window, 0.8), // a curtained one
  lit(PAL.work, 1.45), // a work room
  lit(PAL.work, 1.05), // the bridge glass
  lit(PAL.work, 3.4), // floodlight and searchlight faces
  lit(PAL.blazeHot, 3), // obstruction and masthead lamps
  lit('#ff4a3d', 3), // port light
  lit('#46ffb2', 3), // starboard light
  lit('#46ffb2', 1.9), // helideck pad lights
  { color: '#857050', rough: 0.34, metal: 0.7, vary: 0.2, snow: 0.24, streak: 0.12 }, // bronze (the spare blades)
  { color: '#bd361e', rough: 0.34, metal: 0.24, vary: 0.1, snow: 0.2, streak: 0 }, // rubbing strake
  { color: '#bdd2e4', rough: 0.9, metal: 0, vary: 0.12, snow: 0, streak: 0 }, // snow on a floe's back
  { color: '#4a8a98', rough: 0.24, metal: 0.04, vary: 0.2, snow: 0, streak: 0 }, // a floe's broken edge
  { color: '#386676', rough: 0.12, metal: 0.06, vary: 0.14, snow: 0, streak: 0 }, // ice awash
  { color: '#9fbbd0', rough: 0.72, metal: 0, vary: 0.22, snow: 0.35, streak: 0 }, // rime crust
  { color: '#6a4540', rough: 0.55, metal: 0.38, vary: 0.2, snow: 0.34, streak: 0.4 }, // reactor shield lid
  { color: '#3b434e', rough: 0.92, metal: 0, vary: 0.14, snow: 0.3, streak: 0 }, // rubber
  { color: '#6e7556', rough: 0.9, metal: 0, vary: 0.2, snow: 0.42, streak: 0.25 }, // olive canvas
  { color: '#6f7a86', rough: 0.48, metal: 0.42, vary: 0.26, snow: 0.3, streak: 0.5 }, // weathered iron
  { color: '#7a2e22', rough: 0.8, metal: 0.08, vary: 0.18, snow: 0.2, streak: 0.35 }, // the shadowed plating of the towing notch
];

/** Second colours of the procedural layers (the luminance floor holds for them too). */
export const SHIP_TONES = {
  belt: '#333d49', beltScrape: '#8d99a5', rust: '#613524', rustBloom: '#a86a34', primer: '#93402f', rime: '#8fa6b8', grime: '#8b8378',
  deckWear: '#71827c', stripe: '#e6ecef', salt: '#b9cdda', bareSteel: '#8f9aa4', snowThin: '#9fb6c9', floeDeep: '#34707f',
  floePale: '#8fc3ce', floeShade: '#a9c6dc', verdigris: '#5d7c69',
} as const;

/** A steady floodlight of the ship, baked into its paint. Ship-local metres. */
export interface BakedLight {
  x: number; y: number; z: number;
  range: number;
  color: string;
  power: number;
  /** Also placed at -x. */
  mirror?: boolean;
  /** Lights only what is below it (a shaded floodlight). */
  down?: boolean;
}

/** A group of cabin ports: metres under the sheer, ship z of the first, spacing and number. */
export interface PortCluster { drop: number; from: number; step: number; count: number }
/** Something standing on the deck that snow drifts against (ship x, z of its middle and its half sizes). */
export interface DeckBank { x: number; z: number; hx: number; hz: number; mirror?: boolean }
/** A thin wall snow drifts against, from (x0, z0) to (x1, z1). */
export interface DeckRidge { x0: number; z0: number; x1: number; z1: number; mirror?: boolean }

/** The hull's numbers the paint needs (shared with the geometry: Hull.sheer in shipHull is the same curve). */
export interface PaintHull {
  length: number;
  deck: number;
  bowRise: number;
  sternRise: number;
  beltTop: number;
  /** The row of freeing ports as the geometry cuts them: ship z of the first, their spacing and number. */
  freeing: { first: number; step: number; count: number };
  /** The groups of cabin ports as the geometry places them: rust runs below. */
  portholes: ReadonlyArray<PortCluster>;
  /** The anchor hawses (ship z, height): the heaviest stain on the side. */
  hawse: { z: number; h: number };
  /** Half breadth of the deck, sampled evenly from stem to stern. */
  deckHalf: ReadonlyArray<number>;
  banks: ReadonlyArray<DeckBank>;
  ridges: ReadonlyArray<DeckRidge>;
}

export interface PaintFrame {
  x: number; water: number; z: number;
  yaw: number;
}

/** Plate sizes of the shell: strake height and mean plate length (butts wander about a metre either way). */
const STRAKE = 2.45;
const PLATE = 12;
/** Spacing of the hull's frames, which the plating dimples between. */
const FRAME = 0.95;

/** Cells of gradient noise across the paint's noise tile, and texels across it. */
const NOISE_CELLS = 64;
const NOISE_TEXELS = 512;

/**
 * A tileable gradient noise, made here in code. The paint reads its few dozen noise terms from it: evaluating that many noise
 * functions in the shader cost the compiler tens of seconds when the course loads.
 */
export function shipNoiseTexture(): THREE.DataTexture {
  const angle = new Float32Array(NOISE_CELLS * NOISE_CELLS);
  let h = 0x2f6b1d93;
  for (let i = 0; i < angle.length; i++) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5;
    angle[i] = (((h ^ (h >>> 13)) >>> 0) / 4294967296) * Math.PI * 2;
  }
  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (ix: number, iy: number, dx: number, dy: number): number => {
    const a = angle[(iy % NOISE_CELLS) * NOISE_CELLS + (ix % NOISE_CELLS)]!;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const data = new Uint8Array(NOISE_TEXELS * NOISE_TEXELS * 4);
  const per = NOISE_CELLS / NOISE_TEXELS;
  for (let y = 0; y < NOISE_TEXELS; y++) {
    const fy = (y + 0.5) * per; const iy = Math.floor(fy); const ty = fy - iy; const wy = fade(ty);
    for (let x = 0; x < NOISE_TEXELS; x++) {
      const fx = (x + 0.5) * per; const ix = Math.floor(fx); const tx = fx - ix; const wx = fade(tx);
      const a = dot(ix, iy, tx, ty); const b = dot(ix + 1, iy, tx - 1, ty);
      const c = dot(ix, iy + 1, tx, ty - 1); const d = dot(ix + 1, iy + 1, tx - 1, ty - 1);
      const n = a + (b - a) * wx + (c + (d - c) * wx - (a + (b - a) * wx)) * wy;
      const v = Math.round(Math.max(0, Math.min(1, n * 0.66 + 0.5)) * 255);
      data.set([v, v, v, 255], (y * NOISE_TEXELS + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, NOISE_TEXELS, NOISE_TEXELS);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.name = 'frostmaw:shipNoise';
  return t;
}

const linear = (hex: string): THREE.Vector3 => {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
};

export function shipPaintMaterial(
  frame: PaintFrame, hull: PaintHull, lights: readonly BakedLight[], grainMap: THREE.Texture, name: string,
): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide; // lofts and sheets are lit from either side

  const rgb = (hex: string): Node => { const v = linear(hex); return T.vec3(v.x, v.y, v.z); };
  const idf: Node = T.floor((T.attribute('aWaterY', 'float') as Node).add(0.5));
  const id: Node = T.int(idf);
  const albedo: Node = (T.uniformArray(COATS.map((c) => linear(c.color)), 'vec3') as Node).element(id);
  const prm: Node = (T.uniformArray(COATS.map((c) => new THREE.Vector4(c.rough, c.metal, c.vary, c.snow)), 'vec4') as Node).element(id);
  const streakAmt: Node = (T.uniformArray(COATS.map((c) => new THREE.Vector2(c.streak, 0)), 'vec2') as Node).element(id).x;
  const shine: Node = (T.uniformArray(COATS.map((c) => (c.glow ? linear(c.glow[0]).multiplyScalar(c.glow[1]) : new THREE.Vector3())), 'vec3') as Node).element(id);
  const is = (k: Coat): Node => T.step(T.abs(idf.sub(k)), 0.5);
  const one: Node = T.float(1);

  // the ship's own frame
  const cy = Math.cos(frame.yaw); const sy = Math.sin(frame.yaw);
  const rel: Node = T.positionWorld.sub(T.vec3(frame.x, frame.water, frame.z));
  const lx: Node = rel.x.mul(cy).sub(rel.z.mul(sy));
  const lz: Node = rel.x.mul(sy).add(rel.z.mul(cy));
  const ly: Node = rel.y;
  const nw: Node = T.normalWorld;
  const nx: Node = nw.x.mul(cy).sub(nw.z.mul(sy));
  const nz: Node = nw.x.mul(sy).add(nw.z.mul(cy));
  const ny: Node = nw.y;
  const toEye: Node = T.cameraPosition.sub(T.positionWorld);
  const near: Node = one.sub(T.smoothstep(80, 260, T.length(toEye)));
  // gradient noise at (u, v) in cells of the tile; `seed` slides to another part of it
  const noise = (u: Node, v: Node, seed: Node): Node => {
    const uv: Node = T.vec2(T.float(u).add(T.float(seed).mul(0.371)), T.float(v).add(T.float(seed).mul(0.713))).div(NOISE_CELLS);
    return (T.texture(grainMap, uv) as Node).x.mul(2).sub(1);
  };
  // the flat coordinates of whatever face this is: along and across a deck, along and up a wall
  const ng: Node = T.normalWorldGeometry;
  const level: Node = T.step(0.6, T.abs(ng.y));
  const endOn: Node = T.step(T.abs(ng.x.mul(cy).sub(ng.z.mul(sy))), T.abs(ng.x.mul(sy).add(ng.z.mul(cy))));
  const hashOf = (v: Node): Node => T.fract(T.sin(v).mul(43758.5453));

  const run1: Node = T.mix(T.mix(lz, lx, endOn), lx, level);
  const run2: Node = T.mix(ly, lz, level);
  const broad: Node = noise(run1.mul(0.21), run2.mul(0.31), 0.0);
  const fine: Node = noise(run1.mul(1.7), run2.mul(1.9), 5.3);
  const side: Node = T.step(0, lx); // which side of the ship (for patterns that must differ port and starboard)
  let col: Node = albedo.mul(one.add(prm.z.mul(broad.mul(0.8).add(fine.mul(0.5).mul(near)))));

  // pixel footprint of the surface: joint lines never get thinner than a pixel, and fade out with distance
  const px: Node = T.clamp(T.fwidth(ly).add(T.fwidth(lz)).add(T.fwidth(lx)).mul(0.6), 0.008, 0.2);
  const line = (d: Node, w: number): Node => one.sub(T.smoothstep(w * 0.5, px.add(w), d));

  // the sheer line (the same curve as the geometry)
  const zn: Node = lz.div(hull.length);
  const c1: Node = T.clamp(zn.negate().sub(0.2).div(0.3), 0, 1);
  const c2: Node = T.clamp(zn.sub(0.3).div(0.2), 0, 1);
  const sheer: Node = T.float(hull.deck).add(c1.mul(c1).mul(hull.bowRise)).add(c2.mul(c2).mul(hull.sternRise));
  const below: Node = sheer.sub(ly);

  // ── hull plating: long plates in tall strakes, butts staggered irregularly, welds as soft raised beads ──
  const rowF: Node = ly.sub(sheer.sub(hull.deck).mul(0.5)).sub(hull.beltTop + 0.62).div(STRAKE);
  const row: Node = T.floor(rowF);
  const sdRow: Node = T.fract(rowF.add(0.5)).sub(0.5).mul(STRAKE); // signed distance to the nearest horizontal weld
  const along12: Node = lz.div(PLATE).add(hashOf(row.mul(12.9898).add(side.mul(37.17)).add(1.3)));
  const cell: Node = T.floor(along12);
  const inCell: Node = T.fract(along12);
  const wander = (c: Node): Node => hashOf(c.mul(78.233).add(row.mul(11.13)).add(side.mul(5.7))).sub(0.5).mul(0.17);
  const j0: Node = wander(cell);
  const j1: Node = wander(cell.add(1)).add(1);
  const b0: Node = inCell.sub(j0).mul(PLATE);
  const b1: Node = inCell.sub(j1).mul(PLATE);
  const sdButt: Node = T.mix(b1, b0, T.step(T.abs(b0), T.abs(b1)));
  const plate: Node = cell.add(T.step(j1, inCell)).sub(one.sub(T.step(j0, inCell)));
  const hash: Node = hashOf(row.mul(12.9898).add(plate.mul(4.7213)).add(side.mul(37.17)));
  const bead: Node = T.max(px.mul(0.8), 0.045);
  const bell = (d: Node): Node => { const q = d.div(bead); return T.exp(q.mul(q).negate()); };
  const seamFade: Node = near.mul(T.clamp(T.float(0.05).div(bead), 0, 1).mul(0.6).add(0.4));
  const weld: Node = bell(sdRow.sub(0.05)).mul(0.17).sub(bell(sdRow.add(0.042)).mul(0.13))
    .add(bell(sdButt.sub(0.046)).mul(0.065)).sub(bell(sdButt.add(0.036)).mul(0.055)).mul(seamFade);
  // the plating pressed in between the frames
  const frameFade: Node = one.sub(T.smoothstep(0.085, 0.19, px)).mul(near);
  const phase: Node = lz.mul((Math.PI * 2) / FRAME);
  const bay: Node = T.clamp(noise(lz.mul(0.52), ly.mul(0.6), side.mul(8.8)).mul(0.85).add(0.85), 0.25, 1.4)
    .mul(one.sub(T.smoothstep(hull.deck * 0.6, hull.deck * 1.05, ly).mul(0.65)));
  const flank: Node = one.sub(T.smoothstep(0.35, 0.7, T.abs(ng.x.mul(sy).add(ng.z.mul(cy))))); // the sides, not the counter
  const dimple: Node = T.cos(phase).mul(bay).mul(0.016).mul(frameFade).mul(flank);
  const dimpleSlope: Node = T.sin(phase).mul(bay).mul(-0.042).mul(frameFade).mul(flank);

  // ── rust ──
  const run: Node = noise(lz.mul(3.6), ly.mul(0.28), side.mul(7.3)); // stretched down the side
  const feather: Node = noise(lz.mul(9.2), ly.mul(2.3), side.mul(9.1)); // the ragged edge of a run
  // a run hangs from a freeing port or from nowhere: the nearest of the row there is, none before the first or past the last
  const row0 = hull.freeing;
  const portAt: Node = T.clamp(T.floor(lz.sub(row0.first).div(row0.step).add(0.5)), 0, row0.count - 1).mul(row0.step).add(row0.first);
  const portD: Node = T.abs(lz.sub(portAt));
  const portLen: Node = T.clamp(noise(lz.mul(0.19), 3.1, side.mul(5)).mul(3.2).add(3.4), 1.2, 6.5);
  const weepAt: Node = portD.add(run.mul(0.3)).add(feather.mul(0.13)).add(below.mul(0.035));
  const weepLen: Node = T.smoothstep(0.3, 0.6, below).mul(one.sub(T.smoothstep(portLen.mul(0.25), portLen, below.add(feather.mul(0.5)))));
  const weep: Node = one.sub(T.smoothstep(0.05, 0.52, weepAt)).mul(weepLen);
  const weepHalo: Node = one.sub(T.smoothstep(0.2, 1.15, weepAt.add(feather.mul(0.2)))).mul(weepLen);
  const drips: Node = T.smoothstep(0.36, 0.8, run.add(feather.mul(0.16))).mul(T.smoothstep(-0.05, 0.55, noise(lz.mul(0.12), ly.mul(0.2), 9.2)));
  const bloom: Node = T.smoothstep(0.34, 0.76, noise(lz.mul(0.62), ly.mul(1.05), side.mul(3.7)).add(feather.mul(0.26)))
    .mul(one.sub(T.smoothstep(0.15, 2.4, ly.sub(hull.beltTop))));
  // a run under most cabin ports: first the nearest port of each row, then its run
  let sills: Node = T.float(0);
  let sillHalo: Node = T.float(0);
  for (const dropOf of [...new Set(hull.portholes.map((g) => g.drop))]) {
    let zk: Node = T.float(1e4);
    for (const g of hull.portholes) {
      if (g.drop !== dropOf) continue;
      const here: Node = T.clamp(T.floor(lz.sub(g.from).div(g.step).add(0.5)), 0, g.count - 1).mul(g.step).add(g.from);
      zk = T.mix(zk, here, T.step(T.abs(lz.sub(here)), T.abs(lz.sub(zk))));
    }
    const seed: Node = hashOf(zk.mul(91.7).add(side.mul(13.1)).add(dropOf * 7.7));
    const depth: Node = sheer.sub(dropOf + 0.34).sub(ly);
    const long: Node = seed.mul(1.9).add(0.35);
    const off: Node = T.abs(lz.sub(zk)).add(run.mul(0.08)).add(feather.mul(0.045)).add(depth.mul(0.012));
    const window: Node = T.smoothstep(0, 0.09, depth).mul(one.sub(T.smoothstep(long.mul(0.2), long, depth.add(feather.mul(0.22)))))
      .mul(T.step(0.42, seed));
    sills = T.max(sills, one.sub(T.smoothstep(0.015, 0.15, off)).mul(window));
    sillHalo = T.max(sillHalo, one.sub(T.smoothstep(0.08, 0.38, off)).mul(window));
  }
  // the fan of rust the anchor has worked into the plating below it
  const drop = Math.min(1, Math.max(0.6, hull.deck / 10.5));
  const reach: Node = T.float(hull.hawse.h - 1.7 * drop).sub(ly);
  const fan: Node = one.sub(T.smoothstep(0.1, T.max(reach.mul(0.2).add(0.7), 0.4), T.abs(lz.sub(hull.hawse.z)).add(run.mul(0.46)).add(feather.mul(0.24))))
    .mul(T.smoothstep(-0.2, 0.55, reach)).mul(one.sub(T.smoothstep(1.2, 3.9, reach)));
  const rustAmt: Node = T.clamp(weep.mul(0.9).add(drips.mul(0.34)).add(bloom.mul(0.66)).add(sills.mul(0.82)).add(fan.mul(0.6)), 0, 0.9);
  const halo: Node = T.clamp(weepHalo.mul(0.42).add(sillHalo.mul(0.36)).add(fan.mul(0.24)), 0, 0.5);
  const rust: Node = rgb(SHIP_TONES.rust).mul(one.add(fine.mul(0.28)));

  // ── topsides ──
  let topsides: Node = col.mul(one.add(hash.sub(0.5).mul(0.062)));
  // here and there a replaced plate that weathers a shade apart
  topsides = T.mix(topsides, rgb(SHIP_TONES.primer), T.step(0.955, T.fract(hash.mul(7.13))).mul(0.2));
  topsides = topsides.mul(one.add(dimple).add(weld));
  // wet and dark low down, where the sea slaps up over the belt
  const wetTop: Node = T.float(hull.beltTop + 0.5).add(noise(lz.mul(0.33), 3.3, side.mul(2)).mul(0.9)).add(noise(lz.mul(2.1), ly.mul(0.45), side).mul(0.42));
  const wet: Node = one.sub(T.smoothstep(wetTop.sub(0.35), wetTop.add(1.7), ly));
  topsides = topsides.mul(one.sub(wet.mul(0.24)));
  // an ochre halo round the runs, and the runs themselves, dark at the source
  topsides = T.mix(topsides, rgb(SHIP_TONES.rustBloom).mul(0.8), halo);
  const stain: Node = T.mix(rgb(SHIP_TONES.rustBloom), rust, T.smoothstep(0.28, 0.76, rustAmt.add(fine.mul(0.22))));
  topsides = T.mix(topsides, stain, rustAmt);
  // salt and frost that the spray lays up the bow, climbing highest at the stem
  const bowness: Node = one.sub(T.smoothstep(-0.455, -0.235, zn));
  const streakN: Node = noise(lz.mul(1.55), ly.mul(0.3), side.mul(3.1)).add(noise(lz.mul(4.1), ly.mul(0.7), side.mul(1.4)).mul(0.4));
  const speck: Node = noise(lz.mul(4.2), ly.mul(4.6), side.mul(5.9));
  const frostTop: Node = T.float(hull.beltTop + 0.6).add(bowness.mul(bowness).mul(hull.deck * 0.52));
  const frostBand: Node = one.sub(T.smoothstep(frostTop.sub(2.4), frostTop.add(0.7), ly.add(streakN.mul(1.5)).add(broad.mul(0.9))));
  const frost: Node = T.saturate(bowness.mul(frostBand).mul(T.smoothstep(-0.25, 0.75, streakN.add(speck.mul(0.16).mul(near))).mul(0.8).add(0.2))
    .mul(T.smoothstep(-0.55, 0.35, noise(lz.mul(0.52), ly.mul(0.95), side.mul(6.4))).mul(0.55).add(0.45))
    .add(one.sub(T.smoothstep(hull.beltTop + 0.34, hull.beltTop + 1.05, ly.add(streakN.mul(0.5)))).mul(0.2)));
  topsides = T.mix(topsides, rgb(SHIP_TONES.salt).mul(one.add(fine.mul(0.08))), frost.mul(0.52));

  // ── the black ice belt: scraped bare where the ice works on it, crusted with rime at the waterline ──
  const scrape: Node = T.smoothstep(0.16, 0.54, noise(lz.mul(0.24), ly.mul(5.2), side.mul(2.2)))
    .mul(T.smoothstep(-0.3, 0.4, noise(lz.mul(0.085), ly.mul(0.8), 7.3)));
  const beltRust: Node = T.smoothstep(0.3, 0.68, noise(lz.mul(0.4), ly.mul(1.3), side.mul(11.4)));
  let belt: Node = rgb(SHIP_TONES.belt).mul(one.add(broad.mul(0.22)).add(fine.mul(0.14)).add(hash.sub(0.5).mul(0.05)));
  belt = T.mix(belt, rust, beltRust.mul(0.52));
  belt = T.mix(belt, rgb(SHIP_TONES.beltScrape), scrape.mul(0.62));
  belt = belt.mul(one.add(dimple).add(weld.mul(0.8)));
  belt = T.mix(belt, rgb(SHIP_TONES.salt), bowness.mul(frostBand).mul(T.smoothstep(0.15, 0.8, streakN.add(speck.mul(0.2)))).mul(0.16));
  // the crust: a ragged edge, broken up, with dark wet gaps in it
  const ragged: Node = noise(lz.mul(0.55), 1.7, side.mul(4)).mul(0.26).add(noise(lz.mul(2.4), ly.mul(2.1), side.mul(2)).mul(0.2))
    .add(noise(lz.mul(8.1), ly.mul(7.4), side.mul(6)).mul(0.11));
  const crustTop: Node = ragged.add(0.82);
  const gaps: Node = T.smoothstep(0.0, 0.34, noise(lz.mul(3.2), ly.mul(4.7), side.mul(8)).add(noise(lz.mul(0.9), ly.mul(1.1), 2.2).mul(0.35)));
  const dry: Node = T.smoothstep(0.27, 0.47, ly.add(noise(lz.mul(3.1), 0.3, side).mul(0.09)));
  const stretch: Node = T.smoothstep(-0.34, 0.3, noise(lz.mul(0.13), 4.4, side.mul(7))).mul(0.72).add(0.28); // some lengths are nearly clean
  const crust: Node = one.sub(T.smoothstep(crustTop.sub(0.045), crustTop.add(0.045), ly)).mul(one.sub(gaps.mul(0.88))).mul(dry).mul(stretch);
  const spatter: Node = T.smoothstep(0.36, 0.6, speck.add(fine.mul(0.2))).mul(one.sub(T.smoothstep(crustTop, crustTop.add(0.45), ly))).mul(dry).mul(near);
  belt = T.mix(belt, rgb(SHIP_TONES.rime).mul(one.add(speck.mul(0.3))), T.saturate(crust.mul(0.62).add(spatter.mul(0.26))));
  // the contact line: the last of the plating at the water is wet and black
  const contact: Node = one.sub(T.smoothstep(0.24, 0.5, ly.add(noise(lz.mul(1.7), 0.9, side.mul(3)).mul(0.1)))).mul(T.smoothstep(-1.6, -0.7, ly).mul(0.35).add(0.65));
  belt = belt.mul(one.sub(contact.mul(0.62)));

  const inBelt: Node = one.sub(T.smoothstep(hull.beltTop + 0.012, hull.beltTop + 0.045, ly));
  const stripe: Node = T.smoothstep(hull.beltTop + 0.03, hull.beltTop + 0.06, ly)
    .mul(one.sub(T.smoothstep(hull.beltTop + 0.3, hull.beltTop + 0.34, ly)));
  topsides = T.mix(topsides, rgb(SHIP_TONES.stripe).mul(one.sub(rustAmt.mul(0.55)).sub(halo.mul(0.3))), stripe);
  const hullCol: Node = T.mix(topsides, belt, inBelt);
  const isHull: Node = is(COAT.hull);
  col = T.mix(col, hullCol, isHull);

  // ── the rubbing strake: worn to bare steel along its face ──
  const wearRub: Node = T.smoothstep(0.2, 0.62, noise(lz.mul(0.33), ly.mul(9.5), side.mul(3.4)).add(fine.mul(0.14)));
  col = T.mix(col, rgb(SHIP_TONES.bareSteel), is(COAT.rub).mul(wearRub).mul(0.42));

  // painted lettering and marks, scoured by the ice spray: thinned in streaks and chips down to the paint beneath
  const scour: Node = T.smoothstep(0.06, 0.62, noise(run1.mul(2.9), run2.mul(0.8), 3.1).add(noise(run1.mul(7.3), run2.mul(6.7), 5.9).mul(0.45)));
  col = T.mix(col, rgb(COATS[COAT.red]!.color), is(COAT.mark).mul(scour).mul(0.3).mul(near).mul(one.sub(T.step(0.7, T.abs(ng.y)))));

  // ── deckhouse panels and dirt runs ──
  const along: Node = T.mix(lx, lz, T.step(T.abs(nz), T.abs(nx)));
  const upright: Node = one.sub(T.smoothstep(0.4, 0.7, T.abs(ny)));
  const dPanel: Node = T.abs(T.fract(along.div(2.15).add(0.5)).sub(0.5)).mul(2.15);
  const panel: Node = line(dPanel, 0.022).mul(upright).mul(near);
  col = col.mul(one.sub(panel.mul(0.22).mul(is(COAT.white).add(is(COAT.red)).add(is(COAT.yellow).mul(0.5)))));
  const dirt: Node = T.smoothstep(0.22, 0.74, noise(along.mul(3.3), ly.mul(0.23), 11.5))
    .mul(T.smoothstep(-0.2, 0.45, noise(along.mul(0.42), ly.mul(0.55), 2.4))).mul(upright);
  col = T.mix(col, rgb(SHIP_TONES.grime), T.clamp(dirt.mul(streakAmt), 0, 0.8));
  const scab: Node = T.smoothstep(0.5, 0.66, noise(run1.mul(1.1), run2.mul(1.3), 2.7).add(feather.mul(0.09)));
  // the white paint is kept up: a patch of bare rust in the middle of a clean wall reads as a smudge on the picture
  col = T.mix(col, rust, scab.mul(T.smoothstep(0.05, 0.3, streakAmt)).mul(0.62).mul(one.sub(is(COAT.white))));
  // canvas folds and the green bloom on the bronze
  const fold: Node = noise(run1.mul(2.5).add(run2.mul(0.8)), run2.mul(1.1), 8.1);
  col = col.mul(one.add(fold.mul(0.3).mul(is(COAT.canvas).add(is(COAT.tarp)))));
  col = T.mix(col, rgb(SHIP_TONES.verdigris), is(COAT.bronze).mul(T.smoothstep(-0.12, 0.45, noise(run1.mul(1.7), run2.mul(2.1), 6.2))).mul(0.78));

  // ── the broken ice: blue-green broken edges, banded as the sheet froze and darker toward the water. On the backs the snow
  // lies only where a plate is nearly level; tipped up it shows grey-blue ice, and the sea soaks its low edge to slush ──
  const floeAt: Node = ly.add(noise(run1.mul(2.1), run2.mul(3.1), 3.9).mul(0.36));
  const layers: Node = T.sin(ly.mul(26).add(noise(run1.mul(1.3), run2.mul(0.7), 6.1).mul(6))).mul(near);
  const floeEdge: Node = T.mix(rgb(SHIP_TONES.floeDeep), rgb(SHIP_TONES.floePale), T.smoothstep(-0.12, 0.85, floeAt))
    .mul(one.add(noise(run1.mul(5.5), run2.mul(8.5), 1.4).mul(0.22).mul(near)).add(layers.mul(0.1)));
  col = T.mix(col, floeEdge, is(COAT.floeEdge));
  const isFloeTop: Node = is(COAT.floeTop);
  const hollow: Node = T.smoothstep(-0.12, 0.45, noise(lx.mul(0.9), lz.mul(0.85), 4.4).add(fine.mul(0.18)));
  col = T.mix(col, rgb(SHIP_TONES.floeShade), isFloeTop.mul(hollow).mul(0.8));
  const shed: Node = one.sub(T.smoothstep(0.6, 0.95, ny.add(noise(lx.mul(1.6), lz.mul(1.5).add(ly.mul(1.2)), 2.8).mul(0.24))));
  col = T.mix(col, rgb(SHIP_TONES.floePale), isFloeTop.mul(shed).mul(0.72));
  const slush: Node = one.sub(T.smoothstep(0.1, 0.55, ly.add(noise(lx.mul(2.6), lz.mul(2.9), 7.2).mul(0.22))));
  col = T.mix(col, rgb(SHIP_TONES.floeDeep), isFloeTop.mul(slush).mul(0.55));
  const crumb: Node = noise(lx.mul(4.4), lz.mul(4.1), 1.2).mul(0.17).add(noise(lx.mul(11), lz.mul(10), 3.7).mul(0.12).mul(near));
  col = col.mul(one.add(crumb.mul(isFloeTop.add(is(COAT.floeEdge).mul(0.5)))));
  // rubber scuffed grey where it has been ground against ice and quays
  col = T.mix(col, rgb(SHIP_TONES.bareSteel), is(COAT.rubber).mul(T.smoothstep(0.16, 0.6, noise(run1.mul(3.4), run2.mul(3.1), 4.9))).mul(0.22));

  // ── decks: plate joints and traffic wear ──
  const dDeckX: Node = T.abs(T.fract(lx.div(2.4).add(0.5)).sub(0.5)).mul(2.4);
  const dDeckZ: Node = T.abs(T.fract(lz.div(3.1).add(0.5)).sub(0.5)).mul(3.1);
  const wear: Node = T.smoothstep(0.1, 0.62, noise(lx.mul(0.55), lz.mul(0.42), 4.2).add(fine.mul(0.25)));
  let deckCol: Node = T.mix(col, rgb(SHIP_TONES.deckWear), wear.mul(0.38));
  deckCol = deckCol.mul(one.sub(line(T.min(dDeckX, dDeckZ), 0.028).mul(near).mul(0.3)));

  // ── snow on the weather deck: banked against whatever stands on it, thin wind streaks, trodden walkways ──
  const samples = hull.deckHalf.length;
  const halfTable: Node = T.uniformArray(Array.from(hull.deckHalf), 'float') as Node;
  const at: Node = T.clamp(zn.add(0.5).mul(samples - 1), 0, samples - 1.001);
  const slot: Node = T.int(T.floor(at));
  const halfHere: Node = T.mix(halfTable.element(slot), halfTable.element(slot.add(1)), T.fract(at));
  const edgeD: Node = halfHere.sub(T.abs(lx));
  const wob: Node = noise(lx.mul(0.72), lz.mul(0.4), 2.3).add(noise(lx.mul(2.1), lz.mul(1.4), 8.7).mul(0.35));
  const forecastle: Node = one.sub(T.smoothstep(-0.285, -0.262, zn));
  let banked: Node = one.sub(T.smoothstep(0.2, wob.mul(0.62).add(1.0).add(forecastle.mul(0.6)), edgeD));
  for (const b of hull.banks) {
    const x: Node = b.mirror ? T.abs(lx) : lx;
    const dx: Node = T.abs(x.sub(b.x)).sub(b.hx);
    const dz: Node = T.abs(lz.sub(b.z)).sub(b.hz);
    const d: Node = T.length(T.vec2(T.max(dx, 0), T.max(dz, 0))).add(T.min(T.max(dx, dz), 0));
    const weather: Node = T.step(lz, b.z - b.hz); // the wind comes from ahead
    const wide: Node = T.mix(T.float(0.75), T.float(1.85), weather).add(wob.mul(0.55));
    banked = T.max(banked, one.sub(T.smoothstep(0.05, wide, d)));
  }
  for (const r of hull.ridges) {
    const x: Node = r.mirror ? T.abs(lx) : lx;
    const pa: Node = T.vec2(x.sub(r.x0), lz.sub(r.z0));
    const ba: Node = T.vec2(r.x1 - r.x0, r.z1 - r.z0);
    const t: Node = T.clamp(T.dot(pa, ba).div(T.dot(ba, ba)), 0, 1);
    const d: Node = T.length(pa.sub(ba.mul(t)));
    const weather: Node = T.step(lz, T.float(r.z0).add(t.mul(r.z1 - r.z0)));
    banked = T.max(banked, one.sub(T.smoothstep(0.1, T.mix(T.float(0.55), T.float(1.9), weather).add(wob.mul(0.5)), d)));
  }
  const walkSide: Node = one.sub(T.smoothstep(0.3, 0.62, T.abs(edgeD.sub(1.55).add(noise(lz.mul(0.9), 0.4, side).mul(0.14)))));
  const walkMid: Node = one.sub(T.smoothstep(0.32, 0.66, T.abs(lx.add(noise(lz.mul(0.7), 5.4, 1.0).mul(0.2)))))
    .mul(one.sub(T.smoothstep(-0.34, -0.325, zn))).mul(T.smoothstep(-0.43, -0.415, zn));
  const walk: Node = T.max(walkSide, walkMid);
  const grain: Node = noise(run1.mul(3.0), run2.mul(2.9), 1.9).mul(0.18).add(noise(run1.mul(9.2), run2.mul(9), 7.7).mul(0.1).mul(near));
  const dust: Node = T.smoothstep(0.1, 0.86, noise(lx.mul(1.05), lz.mul(0.19), 7.1).add(noise(lx.mul(0.28), lz.mul(0.13), 1.0).mul(0.55))).mul(0.4);
  const deckSnow: Node = T.saturate(T.max(T.smoothstep(0.1, 0.94, banked.add(grain)), dust.add(grain.mul(0.5)))).mul(one.sub(walk.mul(0.9)));
  // trodden slush along the walkways: darker plate with pale scuffs
  const tread: Node = T.smoothstep(0.2, 0.48, noise(lx.mul(4.3), lz.mul(3.5), 0.2));
  deckCol = deckCol.mul(one.sub(walk.mul(0.16)));
  deckCol = T.mix(deckCol, rgb(SHIP_TONES.snowThin), walk.mul(tread).mul(0.26).mul(near));
  // the worn yellow line that marks the inboard edge of the walkway along each side
  const kerb: Node = line(T.abs(edgeD.sub(2.22)), 0.08).mul(near).mul(T.smoothstep(-0.45, 0.2, noise(lx.mul(1.1), lz.mul(0.9), 6.6)));
  deckCol = T.mix(deckCol, rgb(COATS[COAT.yellow]!.color).mul(0.8), kerb.mul(0.75).mul(is(COAT.deck)));
  col = T.mix(col, deckCol, is(COAT.deck).add(is(COAT.heli).mul(0.55)));

  // ── snow on what faces the sky ──
  const driftN: Node = noise(lx.mul(0.86).add(ly.mul(0.4)), lz.mul(0.3), 3.3).mul(0.74).add(noise(lx.mul(2.3), lz.mul(1.25).add(ly.mul(0.7)), 9.4).mul(0.3));
  const lie: Node = T.float(0.9).sub(prm.w.mul(1.65));
  const loose: Node = T.smoothstep(lie.sub(0.2), lie.add(0.34), driftN).mul(T.smoothstep(0.68, 0.94, ny)).mul(T.step(0.01, prm.w));
  const isDeck: Node = is(COAT.deck);
  const snowAmt: Node = T.mix(loose, deckSnow.mul(T.step(0.6, ny)), isDeck);
  const thick: Node = T.mix(loose, T.smoothstep(0.35, 0.95, banked), isDeck);
  const snowCol: Node = T.mix(rgb(SHIP_TONES.snowThin), rgb(COATS[COAT.snow]!.color), thick)
    .mul(T.float(0.86).add(fine.mul(0.13)).add(grain.mul(0.34)).add(broad.mul(0.14)));
  col = T.mix(col, snowCol, snowAmt);

  m.colorNode = col;
  const wetGloss: Node = wet.mul(0.5).mul(one.sub(frost)).mul(one.sub(rustAmt));
  const topRough: Node = T.mix(prm.x.add(rustAmt.mul(0.3)).add(frost.mul(0.3)), T.float(0.2), wetGloss);
  const beltRough: Node = T.mix(T.mix(T.float(0.6), T.float(0.92), crust), T.float(0.16), contact);
  const baseRough: Node = T.mix(prm.x, T.mix(topRough, beltRough, inBelt), isHull);
  m.roughnessNode = T.clamp(T.mix(baseRough.add(fine.mul(0.07)), T.float(0.93), snowAmt), 0.08, 1);
  m.metalnessNode = prm.y.mul(one.sub(snowAmt));

  // the dimpled plating also catches the light: tilt the normal between the frames (the hull coat only)
  const grad: Node = T.vec3(sy, 0, cy).mul(dimpleSlope.mul(isHull).mul(one.sub(stripe)));
  const gradView: Node = T.cameraViewMatrix.mul(T.vec4(grad, 0)).xyz;
  const flat: Node = T.normalViewGeometry.mul(T.faceDirection);
  m.normalNode = T.normalize(flat.sub(gradView.sub(flat.mul(T.dot(gradView, flat)))));

  // ── the ship's own floodlights, baked and steady ──
  let light: Node = T.vec3(0, 0, 0);
  const mx: Node = T.abs(lx);
  const mnx: Node = nx.mul(T.sign(lx));
  for (const l of lights) {
    const mirror = l.mirror === true;
    const dx: Node = T.float(l.x).sub(mirror ? mx : lx);
    const dy: Node = T.float(l.y).sub(ly);
    const dz: Node = T.float(l.z).sub(lz);
    const r: Node = T.max(T.sqrt(dx.mul(dx).add(dy.mul(dy)).add(dz.mul(dz))), 0.05);
    const fall: Node = T.saturate(one.sub(r.div(l.range)));
    const facing: Node = dx.mul(mirror ? mnx : nx).add(dy.mul(ny)).add(dz.mul(nz)).div(r);
    const lambert: Node = T.saturate(facing.mul(0.82).add(0.18));
    const cone: Node = l.down ? T.smoothstep(0.02, 0.6, dy.div(r)) : one;
    light = light.add(rgb(l.color).mul(fall.mul(fall).mul(lambert).mul(cone).mul(l.power)));
  }
  const view: Node = T.normalize(toEye);
  const rim: Node = T.pow(one.sub(T.saturate(T.dot(nw, view))), 3);
  let glow: Node = col.mul(light.add(0.028));
  // a broad warm wash down the topsides from the deck-edge floods, pooled along the ship, so the side has form
  const climb: Node = T.smoothstep(hull.beltTop + 0.2, hull.deck + 0.4, ly);
  const pools: Node = T.cos(lz.mul((Math.PI * 2) / 13.5)).mul(0.34).add(0.66);
  const wash: Node = climb.mul(climb).mul(pools).mul(0.155).add(climb.mul(0.025));
  glow = glow.add(col.mul(rgb(PAL.work)).mul(wash).mul(isHull).mul(one.sub(inBelt)));
  // the weld beads and the rubbing strake catch that light
  glow = glow.add(col.mul(rgb(PAL.work)).mul(T.max(weld, 0).mul(0.85)).mul(climb).mul(isHull).mul(one.sub(inBelt)));
  glow = glow.add(col.mul(rgb(PAL.work)).mul(is(COAT.rub)).mul(T.saturate(ny).mul(0.55).add(0.1)));
  glow = glow.add(rgb('#2fd6c8').mul(rim.mul(0.028)));
  glow = glow.add(col.mul(is(COAT.mark).mul(0.14)));
  glow = glow.add(rgb('#8fc4dc').mul(is(COAT.ice).mul(0.022)));
  glow = glow.add(rgb('#2fb4d4').mul(is(COAT.floeEdge).mul(0.03)));
  glow = glow.add(col.mul(is(COAT.floeTop).mul(0.02).add(is(COAT.rime).mul(0.03))));
  // lit panes are not flat cards: the room behind them is brighter in places
  glow = glow.add(shine.mul(T.float(0.92).add(noise(along.mul(1.9), ly.mul(2.3), 5.5).mul(0.3))));
  m.emissiveNode = glow;
  return m;
}
