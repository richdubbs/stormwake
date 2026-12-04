/**
 * SOLARIS TOWN PAINT: the course's own procedural materials for the villas, the quays, the harbor and the islands.
 *
 *  - `solid`: ONE material for every painted prop. The per-vertex float of its customTerrain bucket is a palette
 *    index (see `P`): limewashed walls in several Aegean tints, tile roofs with ribs, coursed honey-stone masonry with
 *    mortar lines, mottled foliage, bougainvillea, tree bark and fissured limestone crags. One draw per chunk.
 *  - `cover`: a vegetation / dry-earth blanket draped just above a hillside (vertex float = coverage 0..1). It is cut out
 *    per pixel (alpha test), so its edge is ragged and organic and the rock shows through between the clumps.
 *    The float of `solid` and `cover` is not a water height, so it travels as `PAINT_ATTRIBUTE` rather than `aWaterY`
 *    (the kit's `userData.vertexFloat`): houses and planting are not terrain to the tools that look for it.
 *  - `isle`: the skin of the distant islands: pale cliffs on the steep parts, maquis and dry grass on the shoulders and a
 *    sand fringe at the waterline, blended per pixel (no per-triangle patchwork).
 *
 * Pattern detail fades out with the pixel footprint, so nothing shimmers in the distance.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, floor, fract, fwidth, length, max, mix, mx_noise_float, normalize, normalWorldGeometry,
  positionWorld, sin, smoothstep, step, texture, vec2, vec3,
} from 'three/tsl';
import type { MaterialKind } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';

/** Palette indices of the `solid` material. */
export const P = {
  white: 0, cream: 1, ochre: 2, peach: 3, rose: 4, sky: 5, sand: 6,
  tileRed: 7, tileOrange: 8, tileBrown: 9,
  blue: 10,
  stone: 11, stonePale: 12, stoneDark: 13,
  leafDark: 14, leafOlive: 15, leafMaquis: 16, bougain: 17, leafLime: 18,
  bark: 19, crag: 20, shadow: 21, netting: 22, red: 23,
} as const;
export type PaintIndex = (typeof P)[keyof typeof P];

/** Vertex attribute of the `solid` (palette index) and `cover` (coverage) materials. */
export const PAINT_ATTRIBUTE = 'aSolarisPaint';

const COLORS: readonly string[] = [
  '#efe8d8', '#ead3a4', '#d69a4e', '#e3a881', '#cf7f74', '#a8c8da', '#cdb185',
  '#a8482f', '#c26a3c', '#8d4a37',
  '#1f62a6',
  '#b49770', '#d6c6a2', '#8a7458',
  '#27432a', '#76855a', '#4d632c', '#b92f78', '#668434',
  '#5e4633', '#b59a72', '#2b2a2e', '#5f6a64', '#a8342a',
];
const N = 32;

export interface TownPaint {
  readonly solid: THREE.Material;
  readonly cover: THREE.Material;
  readonly isle: THREE.Material;
  dispose(): void;
}

function paletteTexture(): THREE.DataTexture {
  const data = new Uint8Array(N * 4);
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    c.setStyle(COLORS[i] ?? '#ff00ff', THREE.LinearSRGBColorSpace); // keep the raw sRGB bytes; the texture is tagged sRGB
    data[i * 4] = Math.round(c.r * 255);
    data[i * 4 + 1] = Math.round(c.g * 255);
    data[i * 4 + 2] = Math.round(c.b * 255);
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** TSL node graphs are typed loosely here (the generic node types do not survive mixing). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
/** Linear-space vec3 of an sRGB hex colour. */
const rgb = (hex: string): Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};
const band = (x: Node, lo: number, hi: number): Node => step(lo - 0.5, x).mul(step(x, hi + 0.5));
const hash2 = (a: Node, b: Node): Node => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));

function solidMaterial(palette: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  m.name = 'solaris:paint';
  m.userData.vertexFloat = PAINT_ATTRIBUTE;
  const p = positionWorld;
  const nrm = normalWorldGeometry;
  const idx: Node = floor((attribute(PAINT_ATTRIBUTE, 'float') as Node).add(0.5));
  const base = texture(palette, vec2(idx.add(0.5).div(N), 0.5)).rgb;
  const foot = length(fwidth(p));
  const near = smoothstep(0.12, 0.5, foot).oneMinus(); // 1 close up, 0 where a pixel covers half a metre
  const mid = smoothstep(0.7, 2.6, foot).oneMinus();
  const wall = abs(nrm.y).oneMinus();

  // broad weathering shared by every surface
  const big = mx_noise_float(p.mul(0.23));
  const fine = mx_noise_float(p.mul(1.9)).mul(near);
  const streak = mx_noise_float(vec3(p.x.mul(1.35), p.y.mul(0.16), p.z.mul(1.35)));

  // limewash: soft mottling and faint rain streaks
  const plaster = base.mul(big.mul(0.09).add(fine.mul(0.05)).add(1))
    .mul(mix(float(1), float(0.86), smoothstep(0.18, 0.62, streak).mul(wall).mul(mid)));

  // coursed masonry: rows 0.55 m, blocks about 1.1 m, mortar joints, a tone per block
  const along = p.x.mul(nrm.z.negate()).add(p.z.mul(nrm.x)).div(max(length(vec2(nrm.x, nrm.z)), 0.2));
  const rowF = p.y.div(0.55);
  const row: Node = floor(rowF);
  const colF = along.div(1.15).add(hash2(row, float(3.1)));
  const tone = hash2(row, floor(colF));
  const joint = max(step(fract(rowF), 0.13), step(fract(colF), 0.07)).mul(wall).mul(near);
  const stone = base.mul(tone.mul(0.42).sub(0.21).mul(mid).add(1)).mul(big.mul(0.2).add(1))
    .mul(mix(float(1), float(0.62), joint))
    .mul(mix(float(1), float(0.8), smoothstep(0.2, 0.65, streak).mul(wall)));

  // roof tiles: ribs down the slope and a tone per course
  const rib = abs(fract(p.x.add(p.z).mul(2.1)).sub(0.5)).mul(2);
  const course = hash2(floor(p.y.mul(3.2)), floor(p.x.add(p.z).mul(0.8)));
  const tile = base.mul(mix(float(1), rib.mul(0.5).add(0.72), near)).mul(course.mul(0.3).sub(0.15).mul(mid).add(1)).mul(big.mul(0.16).add(1));

  // foliage: clumped light and shade, lighter on top
  const clump = mx_noise_float(p.mul(1.15));
  const leaf = base.mul(clump.mul(0.75).add(1).add(fine.mul(0.5))).mul(nrm.y.mul(0.28).add(0.92)).mul(big.mul(0.25).add(1));

  // limestone crags: gritty weathered stone with vertical rain gullies, warm hollows and scrub clinging to the ledges
  const fis = mx_noise_float(vec3(p.x.mul(0.75), p.y.mul(0.11), p.z.mul(0.75)));
  const lumps = mx_noise_float(p.mul(0.62));
  const grit = mx_noise_float(p.mul(3.4)).mul(near);
  const gully = smoothstep(0.08, 0.55, fis).mul(mid);
  // bedding planes: thin dark partings that wander a little, so the rock reads as layered limestone
  const bed = fract(p.y.mul(0.72).add(mx_noise_float(p.mul(0.19)).mul(0.9)));
  const parting = step(bed, 0.11).mul(wall).mul(mid);
  let crag: Node = base.mul(lumps.mul(0.42).add(1).add(fine.mul(0.28)).add(grit.mul(0.22)))
    .mul(mix(float(1), float(0.7), parting))
    .mul(mix(float(1), float(0.68), gully))
    .mul(mix(vec3(1, 1, 1), vec3(1.08, 0.88, 0.67), smoothstep(-0.05, 0.45, big)));
  const scrub = smoothstep(0.42, 0.7, nrm.y.add(mx_noise_float(p.mul(0.42).add(vec3(3, 7, 1))).mul(0.75)));
  crag = mix(crag, rgb('#55662f').mul(grit.mul(0.8).add(fine.mul(0.8)).add(1)), scrub.mul(0.92));

  const isTile = band(idx, 7, 9);
  const isStone = band(idx, 11, 13);
  const isLeaf = band(idx, 14, 18);
  const isCrag = band(idx, 20, 20);
  let c = mix(plaster, tile, isTile);
  c = mix(c, stone, isStone);
  c = mix(c, leaf, isLeaf);
  c = mix(c, crag, isCrag);
  m.colorNode = clamp(c, 0, 1);
  return m;
}

function coverMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  m.name = 'solaris:cover';
  m.userData.vertexFloat = PAINT_ATTRIBUTE;
  const p = positionWorld;
  const foot = length(fwidth(p));
  const near = smoothstep(0.15, 0.7, foot).oneMinus();
  const mid = smoothstep(1.0, 3.5, foot).oneMinus();
  const cov: Node = attribute(PAINT_ATTRIBUTE, 'float');
  const n1 = mx_noise_float(p.mul(0.145));
  const n2 = mx_noise_float(p.mul(0.52));
  const n3 = mx_noise_float(p.mul(1.7));
  const a = cov.add(n1.mul(0.34)).add(n2.mul(0.3).mul(mid.mul(0.6).add(0.4))).add(n3.mul(0.17).mul(near));
  m.opacityNode = step(0.56, a);
  m.alphaTest = 0.5;
  const hue = mx_noise_float(p.mul(0.062).add(vec3(7.3, 1.1, 4.2)));
  const bush = mx_noise_float(p.mul(0.9).add(vec3(2.4, 9.1, 5.7)));
  let veg = mix(rgb('#475a27'), rgb('#7d8a50'), smoothstep(-0.25, 0.35, hue));
  veg = mix(veg, rgb('#a19a5c'), smoothstep(0.3, 0.6, mx_noise_float(p.mul(0.031))));
  veg = veg.mul(bush.mul(0.7).mul(mid).add(1).add(n3.mul(0.45).mul(near)));
  veg = mix(veg, rgb('#2c3d1e'), smoothstep(0.22, 0.55, mx_noise_float(p.mul(0.37).add(vec3(11, 3, 8)))).mul(0.8));
  const earth = rgb('#b39469').mul(n2.mul(0.22).add(1).add(n3.mul(0.18).mul(near)));
  m.colorNode = clamp(mix(earth, veg, smoothstep(0.6, 0.78, a)), 0, 1);
  return m;
}

function isleMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  m.name = 'solaris:isle';
  const p = positionWorld;
  const nrm = normalize(normalWorldGeometry);
  const foot = length(fwidth(p));
  const mid = smoothstep(2.5, 9, foot).oneMinus();
  const n1 = mx_noise_float(p.mul(0.021));
  const n2 = mx_noise_float(p.mul(0.083));
  const n3 = mx_noise_float(p.mul(0.31)).mul(mid);
  const gullies = mx_noise_float(vec3(p.x.mul(0.075), p.y.mul(0.014), p.z.mul(0.075)));
  // pale limestone with vertical gullies and a few warm beds
  let cliff = mix(rgb('#d8c6a2'), rgb('#b59b78'), smoothstep(-0.3, 0.35, n2));
  cliff = cliff.mul(smoothstep(0.03, 0.22, abs(gullies)).oneMinus().mul(-0.3).add(1));
  cliff = mix(cliff, rgb('#c99a6a'), smoothstep(0.25, 0.55, mx_noise_float(vec3(p.x.mul(0.006), p.y.mul(0.09), p.z.mul(0.006)))).mul(0.6));
  cliff = cliff.mul(n3.mul(0.2).add(1));
  // maquis and dry grass on the shoulders, darker groves in the folds
  let green = mix(rgb('#66743f'), rgb('#9c9660'), smoothstep(-0.25, 0.4, n1));
  green = mix(green, rgb('#3a4d2a'), smoothstep(0.08, 0.42, mx_noise_float(p.mul(0.058).add(vec3(5, 2, 9)))));
  green = green.mul(n3.mul(0.42).add(1));
  // where the vegetation sits: gentle ground, broken by noise, never on the sea cliffs
  const gentle = smoothstep(0.52, 0.86, nrm.y.add(n2.mul(0.2)).add(n3.mul(0.07)));
  const above = smoothstep(4, 11, p.y.add(n2.mul(5)));
  let c = mix(cliff, green, gentle.mul(above));
  // under the villages (vertex float 1): dry terraced earth and walled gardens instead of scrub
  const village: Node = attribute('aWaterY', 'float');
  const garden = mix(rgb('#b7a178'), rgb('#8b8a55'), smoothstep(-0.1, 0.35, mx_noise_float(p.mul(0.12).add(vec3(1, 8, 3)))));
  c = mix(c, garden.mul(n3.mul(0.2).add(1)), village.mul(gentle).mul(above).mul(0.75));
  const beach = smoothstep(1.2, 3.8, p.y.add(n2.mul(1.6))).oneMinus();
  c = mix(c, rgb('#dccba0'), beach);
  c = mix(c, rgb('#8d7a5e'), smoothstep(0.25, 0.9, p.y).oneMinus()); // wet foot
  // low, warm light picks out the faces turned to the afternoon sun
  c = c.mul(clamp(dot(nrm, normalize(vec3(0.57, 0.5, 0.65))).mul(0.22).add(0.98), 0.8, 1.2));
  m.colorNode = clamp(c, 0, 1);
  return m;
}

const cache = new WeakMap<BuildContext, TownPaint>();

/**
 * The paint set of one build (made on first use; disposed with the runtime's dynamics). A module that makes it first and
 * disposes it from its own dynamic part passes `owned` true.
 */
export function townPaint(ctx: BuildContext, owned = false): TownPaint {
  let set = cache.get(ctx);
  if (set) return set;
  const palette = paletteTexture();
  const solid = solidMaterial(palette);
  const cover = coverMaterial();
  const isle = isleMaterial();
  let done = false;
  const dispose = (): void => {
    if (done) return;
    done = true;
    solid.dispose(); cover.dispose(); isle.dispose(); palette.dispose();
  };
  set = { solid, cover, isle, dispose };
  cache.set(ctx, set);
  if (!owned) ctx.addDynamic({ update() {}, dispose });
  return set;
}

const views = new WeakMap<GeoBuilder, Map<number, GeoBuilder>>();

/** A view of `b` that writes palette entry `index` into the vertex float of whatever is added through it. */
function tinted(b: GeoBuilder, index: number): GeoBuilder {
  let byIndex = views.get(b);
  if (!byIndex) views.set(b, (byIndex = new Map()));
  let view = byIndex.get(index);
  if (!view) {
    const bound = new Map<PropertyKey, unknown>();
    view = new Proxy(b, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        let call = bound.get(key);
        if (!call) {
          call = (...args: unknown[]): unknown => {
            target.waterY = index;
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
          bound.set(key, call);
        }
        return call;
      },
    });
    byIndex.set(index, view);
  }
  return view;
}

/** The lower presets, where the finest dressing is left out to keep the mesh and triangle counts down. */
export const lite = (ctx: BuildContext): boolean => ctx.q.quality === 'medium' || ctx.q.quality === 'low';

/** The library surface that stands in for each palette entry on Low. */
function plainKind(index: number): MaterialKind {
  if (index <= P.sand) return 'plaster';
  if (index <= P.tileBrown || index === P.bougain || index === P.red) return 'terracotta';
  if (index === P.blue) return 'canvasCyan';
  if (index <= P.stoneDark || index === P.crag) return 'limestone';
  if (index <= P.leafLime) return 'foliage';
  return index === P.shadow ? 'darkConcrete' : 'timber';
}

/**
 * Static builder of the painted material for palette entry `index`, anchored at (x, z). All colours of a chunk share ONE
 * bucket: the returned view sets the colour for each shape added through it. Low gets the library surface instead (it
 * merges into meshes the course already draws).
 */
export function paintAt(ctx: BuildContext, index: PaintIndex, x: number, z: number, cast = true): GeoBuilder {
  if (ctx.q.quality === 'low') return ctx.kit.surface(plainKind(index), x, z, cast);
  return tinted(ctx.kit.customTerrain(townPaint(ctx).solid, x, z, cast, 'paint'), index);
}
