/**
 * THE ONE CITY MATERIAL of Kowloon Deluge: every textured surface of the course's modules (tower blocks, containers, the capsized
 * freighter, buses, metro cars, stalls, decks, signs) is drawn with it, so detail costs texels instead of draws and triangles.
 *
 * A vertex says which atlas layer and which paint it is with ONE float, carried in the attribute CITY_ATTRIBUTE of the kit's
 * custom terrain buckets: code = layer * 64 + paint. UVs are metres (./draw writes them); the material divides by the layer's
 * tile size. Paint = a row of PAINTS: wall colour (applied where the atlas allows it: albedo alpha), light colour and gain,
 * roughness and metalness. The walls are wet (low roughness) and dark, so a lightning stroke shows windows and panel lines
 * instead of a white sheet. Nothing in the material varies with time: it cannot flicker.
 */
import * as THREE from 'three/webgpu';
import { attribute, floor, int, mx_noise_float, positionWorld, texture, uniformArray, uv } from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import { LAYER_COUNT, TILE, buildAtlas } from './atlas';

/** [wall colour, light colour, light gain, roughness, metalness, self light: how much of its own colour the surface gives off] */
type Paint = readonly [string, string, number, number, number, number?];

const W = '#ffffff';
export const PAINTS = {
  concrete: ['#9aa0a8', W, 1.7, 0.52, 0.02],
  concreteWarm: ['#a89a8a', W, 1.7, 0.55, 0.02],
  teal: ['#4f8e8c', W, 1.7, 0.48, 0.03],
  rose: ['#a8696e', W, 1.7, 0.5, 0.02],
  cream: ['#c2b392', W, 1.7, 0.55, 0.02],
  slate: ['#5b6c8c', W, 1.7, 0.42, 0.08],
  brick: ['#9c5642', W, 1.7, 0.6, 0.02],
  olive: ['#74805a', W, 1.7, 0.55, 0.02],
  charcoal: ['#3a414e', W, 1.7, 0.38, 0.2],
  hullRed: ['#a3302a', W, 1.4, 0.42, 0.15],
  white: ['#dce4ea', W, 1.7, 0.4, 0.06],
  red: ['#c6382e', W, 1.7, 0.42, 0.12, 0.05],
  blue: ['#2e67b4', W, 1.7, 0.42, 0.12, 0.07],
  green: ['#2b8c64', W, 1.7, 0.42, 0.12, 0.05],
  orange: ['#dd7a22', W, 1.7, 0.42, 0.12, 0.045],
  grey: ['#8b949e', W, 1.7, 0.45, 0.1],
  yellow: ['#d8a928', W, 1.7, 0.45, 0.1],
  rust: ['#8c5636', W, 1.7, 0.62, 0.15],
  steel: ['#66727f', W, 1.7, 0.36, 0.45],
  craneYellow: ['#dba214', W, 1.7, 0.45, 0.15],
  busRed: ['#cc3038', W, 1.7, 0.3, 0.12, 0.09],
  silver: ['#b2bcc6', W, 1.7, 0.3, 0.55],
  timber: ['#96704a', W, 1.7, 0.66, 0],
  bamboo: ['#c2a258', W, 1.7, 0.55, 0],
  asphalt: ['#868a94', W, 1.4, 0.34, 0.05],
  wet: ['#565e6c', W, 1.5, 0.28, 0.1],
  navy: ['#2a4472', W, 1.7, 0.4, 0.12],
  black: ['#2a2e38', W, 1.5, 0.35, 0.25],
  foliage: ['#44743f', W, 1.4, 0.8, 0],
  // the broken concrete and bare car panels of the ramps: a little of their own colour as light, so wreckage reads in the rain
  rubble: ['#c9c2b2', W, 1.5, 0.62, 0, 0.075],
  rubbleGrey: ['#98a2b0', W, 1.5, 0.55, 0.02, 0.06],
  panelWhite: ['#d3dce6', W, 1.7, 0.34, 0.12, 0.075],
  // the helicopters' steady navigation lamps (they ride on the airframe's own mesh)
  navRed: ['#ff2c20', W, 1.0, 0.4, 0.1, 2.6],
  navGreen: ['#22ff7a', W, 1.0, 0.4, 0.1, 2.0],
  // broken-off pieces below a ramp's deck: wet dark concrete and the paler face of a fresh break, never a bright tan block
  wreck: ['#646a74', W, 1.5, 0.3, 0.1, 0.048],
  wreckPale: ['#a3a29c', W, 1.5, 0.5, 0.03, 0.1],
  // neon sign paints: the sign layer keeps its own dark backing, the glyph strokes take the light colour
  neonCyan: ['#9aa0a8', '#19e6ff', 2.5, 0.4, 0.1],
  neonPink: ['#9aa0a8', '#ff2d95', 2.9, 0.4, 0.1],
  neonAmber: ['#9aa0a8', '#ffb23a', 2.3, 0.4, 0.1],
  neonGreen: ['#9aa0a8', '#47ff9e', 2.0, 0.4, 0.1],
  neonViolet: ['#9aa0a8', '#9b6bff', 3.0, 0.4, 0.1],
  neonRed: ['#9aa0a8', '#ff4a30', 2.7, 0.4, 0.1],
  neonYellow: ['#9aa0a8', '#ffe14a', 1.9, 0.4, 0.1],
  neonIce: ['#9aa0a8', '#d8f1ff', 1.7, 0.4, 0.1],
  // a line of cold light that is part of a textured prop (the roof of a wreck, the sill of the sealed dock): its own light,
  // whatever tile it is drawn with
  sillIce: ['#90e6ff', W, 1.0, 0.4, 0.1, 2.4],
  // the atrium dragon's lacquer
  dragonJade: ['#1fc79c', '#7dffe0', 1.5, 0.3, 0.2, 0.3],
  dragonGold: ['#e2a738', W, 1.7, 0.32, 0.3, 0.24],
  dragonBelly: ['#e9cd8a', W, 1.7, 0.4, 0.14, 0.2],
  dragonRed: ['#c92a26', W, 1.7, 0.4, 0.1, 0.34],
  // her fangs: warm ivory that keeps its shading
  ivory: ['#eee2c2', W, 1.5, 0.34, 0.04, 0.2],
  // far city: dimmer windows so the distance reads as layers, not noise
  farCool: ['#47536e', '#dfeaff', 1.25, 0.45, 0.1],
  farWarm: ['#564d49', '#ffe8d0', 1.25, 0.55, 0.05],
  farViolet: ['#48405f', '#e6dcff', 1.15, 0.5, 0.08],
  // the capsized freighter under the quay floods: her own paints carry some of their colour as light, so the whole ship reads in
  // the rain however few of the real lamps the light pool can spare her
  shipRed: ['#d2473c', W, 1.7, 0.42, 0.12, 0.23],
  shipNavy: ['#527fbe', W, 1.7, 0.4, 0.14, 0.2],
  shipSlate: ['#66768c', W, 1.7, 0.4, 0.14, 0.15],
  shipWhite: ['#e4ecf4', W, 1.7, 0.38, 0.06, 0.2],
  shipDeck: ['#b0705a', W, 1.7, 0.5, 0.1, 0.13],
  shipYellow: ['#e2b02c', W, 1.7, 0.45, 0.12, 0.24],
  shipBlack: ['#3a4250', W, 1.7, 0.4, 0.14, 0.1],
  shipBrass: ['#dca247', W, 1.7, 0.34, 0.4, 0.2],
  // a vendor's goods under her lamp (./../looks/destructibles)
  fruitOrange: ['#ff9a36', W, 1.7, 0.4, 0.04, 0.34],
  fruitGreen: ['#78da72', W, 1.7, 0.4, 0.04, 0.26],
  fruitRed: ['#ff5844', W, 1.7, 0.4, 0.04, 0.3],
} as const satisfies Record<string, Paint>;

export type PaintName = keyof typeof PAINTS;
export const PAINT_NAMES = Object.keys(PAINTS) as PaintName[];
const PAINT_INDEX = new Map<PaintName, number>(PAINT_NAMES.map((n, i) => [n, i]));

/** The per-vertex float of every city mesh: atlas layer * 64 + paint. */
export const CITY_ATTRIBUTE = 'aCityCode';

/** The vertex code of an atlas layer in a paint. */
export const cityCode = (layer: number, paint: PaintName): number => layer * 64 + PAINT_INDEX.get(paint)!;

/** The material of every textured surface of the course. */
export function createCityMaterial(size: 256 | 512): { material: THREE.MeshStandardNodeMaterial; albedo: THREE.DataArrayTexture; light: THREE.DataArrayTexture; dispose(): void } {
  const data = buildAtlas(size);
  const stack = (pixels: Uint8Array, name: string): THREE.DataArrayTexture => {
    const t = new THREE.DataArrayTexture(pixels, size, size, LAYER_COUNT);
    t.name = name;
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const albedoTex = stack(data.albedo, 'kowloon:atlas:albedo');
  const lightTex = stack(data.emissive, 'kowloon:atlas:light');

  const tiles = uniformArray(TILE.map(([w, h]) => new THREE.Vector2(w, h)), 'vec2');
  const list = PAINT_NAMES.map((n) => PAINTS[n] as Paint);
  const wall = uniformArray(list.map((p) => new THREE.Color(p[0])), 'color');
  const light = uniformArray(list.map((p) => new THREE.Color(p[1]).multiplyScalar(p[2])), 'color');
  const pbr = uniformArray(list.map((p) => new THREE.Vector3(p[3], p[4], p[5] ?? 0)), 'vec3');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type N = any;
  const code: N = floor((attribute(CITY_ATTRIBUTE, 'float') as N).add(0.5));
  const layer: N = floor(code.div(64).add(0.001));
  const li: N = int(layer);
  const pi: N = int(code.sub(layer.mul(64)).add(0.5));
  const tuv: N = (uv() as N).div((tiles as N).element(li));
  const a: N = (texture(albedoTex, tuv) as N).depth(li);
  const e: N = (texture(lightTex, tuv) as N).depth(li);
  const paint: N = (wall as N).element(pi);
  const s: N = (pbr as N).element(pi);
  // a broad slow mottling over the whole city so that no two stretches of one tile read as the same print
  const grime: N = (mx_noise_float((positionWorld as N).mul(0.073)) as N).mul(0.26).add(0.98);

  const m = new THREE.MeshStandardNodeMaterial();
  m.name = 'kowloon:city';
  // the kit writes the per-vertex float of its terrain-style buckets under this name (the scenery is not terrain)
  m.userData.vertexFloat = CITY_ATTRIBUTE;
  const albedo: N = a.rgb.mul(a.a.oneMinus().add(paint.mul(1.55).mul(a.a))).mul(grime);
  m.colorNode = albedo;
  m.emissiveNode = e.rgb.mul((light as N).element(pi)).add(albedo.mul(s.z));
  m.roughnessNode = s.x;
  m.metalnessNode = s.y;
  return { material: m, albedo: albedoTex, light: lightTex, dispose: () => { m.dispose(); albedoTex.dispose(); lightTex.dispose(); } };
}

interface CityMaterials { main: THREE.MeshStandardNodeMaterial; detail: THREE.MeshStandardNodeMaterial; albedo: THREE.DataArrayTexture; light: THREE.DataArrayTexture }

const byKit = new WeakMap<object, CityMaterials>();

function materialsOf(ctx: BuildContext): CityMaterials {
  let m = byKit.get(ctx.kit);
  if (m) return m;
  const made = createCityMaterial(ctx.q.quality === 'low' || ctx.q.quality === 'medium' ? 256 : 512);
  // the same surface under a second identity: the kit chunks it apart, so rails, struts and fittings can drop out with distance
  const detail = made.material.clone() as THREE.MeshStandardNodeMaterial;
  detail.name = 'kowloon:cityDetail';
  m = { main: made.material, detail, albedo: made.albedo, light: made.light };
  byKit.set(ctx.kit, m);
  ctx.addDynamic({ update() { /* nothing moves */ }, dispose() { detail.dispose(); made.dispose(); byKit.delete(ctx.kit); } });
  return m;
}

/** The course's city material: made once per runtime, disposed with it. */
export function cityMaterial(ctx: BuildContext): THREE.MeshStandardNodeMaterial { return materialsOf(ctx).main; }

/** The city material of the static layer's small parts (members, fittings). */
export function cityDetailMaterial(ctx: BuildContext): THREE.MeshStandardNodeMaterial { return materialsOf(ctx).detail; }

/** The two atlas stacks of the runtime's city material (./groundSkin paints the terrain with the same tiles). */
export function cityTextures(ctx: BuildContext): { albedo: THREE.DataArrayTexture; light: THREE.DataArrayTexture } { return materialsOf(ctx); }
