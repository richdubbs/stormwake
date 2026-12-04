/**
 * FROSTMAW FJORD materials: every large surface of the course gets depth and variation from world-space (triplanar) maps in
 * ./textures. All of them are static in time (nothing here can flicker or strobe).
 *
 *  glacier   the fjord's ice cliffs: tilted deep-to-pale blue strata, vertical streaks, fracture facets and veins, snow wherever
 *            the face turns up, patches of dark rock, a wet dark foot with a pale rime line over the water.
 *  snow      snow fields, ledges and the far peaks: wind drifts on the flat, dark strata of rock with snow left in the gullies where
 *            the ground is steep.
 *  rock      dark layered basalt: banks, moraine, skerries and channel beds, snow on the shelves, a glaze of ice at the water.
 *  quay      the harbor's cut stone: courses and joints, weathering, ice crust and a tide mark, snow on the coping.
 *  caveIce   the Aurora Cavern's walls: translucent flowstone lit from inside, veins, dark rock at the foot, snow benches.
 *  hallIce   the hidden routes' halls: bright fractured ice (the routes' brightness rule), darker at the water.
 *  paint     one material for every painted prop: the colour is an index into PAINT_ATLAS carried by the vertex attribute
 *            aWaterY, with chips and grime, corrugation or planking where asked, and snow lying on every upward face.
 *
 * Terrain materials read the terrain's aWaterY (the local water height, -1000 away from water); the custom ones that need it
 * are fed through kit.customTerrain with the builder's waterY.
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { buildWaveSet } from '../../../water/AnalyticalWaves';
import { TRACK_BY_ID } from '../../trackCatalog';
import type { MaterialKind } from '../../../core/contracts';
import { CLEFT } from './relief';
import { COLUMN_TILE_M, frostTextures } from './textures';

// ───────────────────────────── shared nodes ─────────────────────────────

const col = (hex: string): Node => {
  const c = new THREE.Color(hex);
  return T.vec3(c.r, c.g, c.b);
};

/** Triplanar weights of the geometry normal (sharp, so faces do not smear into each other). */
function weights(n: Node): Node {
  const a: Node = T.pow(T.abs(n), T.vec3(4));
  return a.div(a.x.add(a.y).add(a.z).add(1e-5));
}

/** World-space triplanar sample: `su` metres per tile along the ground, `sv` metres per tile up a wall. */
function tri(tex: THREE.Texture, su: number, sv = su, off = 0): Node {
  const p: Node = T.positionWorld;
  const w: Node = weights(T.normalWorldGeometry);
  const x: Node = T.texture(tex, T.vec2(p.z.div(su), p.y.div(sv)).add(off));
  const y: Node = T.texture(tex, T.vec2(p.x.div(su), p.z.div(su)).add(off * 1.7));
  const z: Node = T.texture(tex, T.vec2(p.x.div(su), p.y.div(sv)).add(off * 2.3));
  return x.mul(w.x).add(y.mul(w.y)).add(z.mul(w.z));
}

/** World-space slope offset of a slope map (add it to the surface normal). */
function triSlope(tex: THREE.Texture, su: number, sv = su, off = 0): Node {
  const p: Node = T.positionWorld;
  const w: Node = weights(T.normalWorldGeometry);
  const x: Node = T.texture(tex, T.vec2(p.z.div(su), p.y.div(sv)).add(off)).xy.mul(2).sub(1);
  const y: Node = T.texture(tex, T.vec2(p.x.div(su), p.z.div(su)).add(off * 1.7)).xy.mul(2).sub(1);
  const z: Node = T.texture(tex, T.vec2(p.x.div(su), p.y.div(sv)).add(off * 2.3)).xy.mul(2).sub(1);
  return T.vec3(0, x.y, x.x).mul(w.x).add(T.vec3(y.x, 0, y.y).mul(w.y)).add(T.vec3(z.x, z.y, 0).mul(w.z));
}

/** View-space normal from the geometry normal plus a world-space slope offset (the back of a double-sided face is flipped). */
function bentNormal(offset: Node, doubleSided = false): Node {
  let n: Node = T.normalize(T.normalWorldGeometry.add(offset));
  n = n.transformNormalByViewMatrix(T.cameraViewMatrix);
  return doubleSided ? n.mul(T.faceDirection) : n;
}

/** View-dependent rim term, 0 face on .. 1 grazing. */
function fresnel(power = 3): Node {
  const view: Node = T.normalize(T.cameraPosition.sub(T.positionWorld));
  return T.pow(T.float(1).sub(T.saturate(T.abs(T.dot(T.normalWorldGeometry, view)))), power);
}

interface Shore { h: Node; has: Node }
function shore(): Shore {
  const waterY: Node = T.attribute('aWaterY', 'float');
  const has: Node = T.step(-999.0, waterY);
  return { h: T.positionWorld.y.sub(waterY), has };
}

/** Palette of the surfaces. Nothing is darker than the course's luminance floor. */
export const ICE_PAL = {
  deep: '#235d8a', mid: '#5598bd', pale: '#a6cfe0', white: '#e6f1f8', crack: '#1f4c6e',
  rockDark: '#48474c', rockLight: '#8c8886', rockWarm: '#77685c',
  snow: '#eef3fa', snowShade: '#c0cce2',
} as const;

/**
 * The polar twilight's bounce light, baked into the surfaces as a share of their own albedo (the low sun leaves most faces in
 * shade, and the owner's rule is that the course stays clearly visible). A little more on faces that see the sky.
 */
function bounce(albedo: Node, k: number): Node {
  return albedo.mul(T.normalWorldGeometry.y.mul(0.35).add(0.75).mul(k));
}

// ───────────────────────────── glacier ─────────────────────────────

/**
 * Where the glacier's three reaches lie on the map: centre x and z, and the radius, m (the main line about s 1000, s 1375 and
 * s 1750; no other reach of the loop comes within these circles).
 */
export const GLACIER_REACHES = {
  gorge: [-368, -721, 250], face: [-705, -590, 150], terraces: [-800, -255, 270],
} as const;

/** 1 inside a reach's circle, falling softly to 0 outside it. */
function reach(p: Node, [x, z, r]: readonly [number, number, number]): Node {
  return T.float(1).sub(T.smoothstep(r * 0.72, r * 1.08, T.length(p.xz.sub(T.vec2(x, z)))));
}

export function glacierMaterial(name = 'frostmaw:glacier'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const p: Node = T.positionWorld;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const h: Node = T.mix(p.y, w.h, w.has);
  // the vertical fracture columns: the very pattern the cliff relief is carved with (textures.columnCell / columnWarp)
  const warp: Node = T.vec2(T.sin(p.y.mul(0.093)).mul(1.5), T.sin(p.y.mul(0.071).add(2.1)).mul(1.3));
  const cu: Node = p.xz.add(warp).div(COLUMN_TILE_M);
  const cell: Node = T.texture(t.column, cu);
  const sub: Node = T.texture(t.column, cu.mul(3.0).add(T.vec2(0.37, 0.61)));
  const id: Node = cell.r;
  const crevice: Node = T.float(1).sub(T.smoothstep(0.03, 0.2, cell.g));
  const hair: Node = T.float(1).sub(T.smoothstep(0.02, 0.11, sub.g)).mul(T.smoothstep(0.35, 0.7, cell.a));
  const near: Node = tri(t.ice, 19, 19, 0.13);
  const run: Node = tri(t.ice, 31, 96, 0.41);
  const broad: Node = tri(t.ice, 190, 190, 0.07).a;
  // the great clefts the relief cuts every score of metres (the same cells, larger and shifted)
  const cleft: Node = T.float(1).sub(T.smoothstep(0.04, 0.2, T.texture(t.column, cu.div(CLEFT.scale).add(T.vec2(CLEFT.ox / COLUMN_TILE_M, CLEFT.oz / COLUMN_TILE_M))).g))
    .mul(T.float(1).sub(T.smoothstep(CLEFT.low, CLEFT.high, h)));
  const facet: Node = near.r;
  const streak: Node = run.b;
  const mid: Node = run.a;
  const strata: Node = T.texture(t.rock, T.vec2(p.x.add(p.z).div(410), p.y.add(mid.mul(9)).add(broad.mul(26)).div(71))).r;
  // every column its own depth of blue, vertical streaks inside it, faint broad layering across
  const tone: Node = id.mul(0.4).add(streak.mul(0.34)).add(strata.mul(0.18)).add(facet.sub(0.5).mul(0.16)).add(mid.sub(0.5).mul(0.2)).add(0.06);
  let ice: Node = T.mix(col(ICE_PAL.deep), col(ICE_PAL.mid), T.smoothstep(0.24, 0.43, tone));
  ice = T.mix(ice, col(ICE_PAL.pale), T.smoothstep(0.5, 0.68, tone));
  ice = T.mix(ice, col(ICE_PAL.white), T.smoothstep(0.73, 0.9, tone));
  // depth: crevices and the finer splits go down into dark sapphire, the great clefts darkest of all. (The cells are cut upright:
  // across a face that leans back their edges close up into a drawn honeycomb, so there they are only faintly marked)
  const laid: Node = T.float(1).sub(T.smoothstep(0.14, 0.4, n.y).mul(0.68));
  ice = T.mix(ice, col('#123f68'), crevice.mul(0.88).mul(laid));
  ice = T.mix(ice, col('#0d3258'), cleft.mul(0.8));
  ice = T.mix(ice, col('#2b6c96'), hair.mul(0.55).mul(laid));
  // the fracture web only faintly, in a few places
  ice = T.mix(ice, col(ICE_PAL.white), near.g.mul(T.smoothstep(0.66, 0.84, broad.oneMinus())).mul(0.12));
  // each of the three great reaches its own ice, so the cathedral is not one streaked wall from end to end. The gorge is old
  // ice, darker, banded with the ash and grit of many winters in tilted, wandering layers that thicken and die out; under the
  // calving face it is freshly broken, with great pale scars where masses have come away; the terraces run green with meltwater
  const gorge: Node = reach(p, GLACIER_REACHES.gorge);
  const fresh: Node = reach(p, GLACIER_REACHES.face);
  const melt: Node = reach(p, GLACIER_REACHES.terraces);
  const lay: Node = h.add(p.x.mul(0.09)).add(p.z.mul(0.05)).add(broad.mul(13)).add(mid.mul(3.4)).add(facet.mul(1.1)).div(6.8);
  const thick: Node = T.texture(t.rock, T.vec2(p.x.add(p.z).div(173), T.floor(lay).mul(0.37))).r;
  // (each layer torn into lengths, offset where the columns have slipped against each other: unbroken, they were two ruled
  // cables strung along the gorge)
  const torn1: Node = T.smoothstep(0.42, 0.6, tri(t.ice, 37, 52, 0.2).a.add(id.sub(0.5).mul(0.3)));
  const ash: Node = T.float(1).sub(T.smoothstep(thick.mul(0.07), thick.mul(0.2).add(0.05), T.abs(T.fract(lay.add(id.mul(0.22))).sub(0.5))))
    .mul(T.smoothstep(0.34, 0.58, thick)).mul(torn1).mul(T.float(1).sub(T.smoothstep(40, 68, h)));
  ice = T.mix(ice, ice.mul(0.82), gorge);
  ice = T.mix(ice, col('#22354a'), ash.mul(gorge).mul(0.68));
  // (the scars keep the ice's own columns and blue in them: filled flat with pale, each was one more white wall)
  const scar: Node = tri(t.ice, 34, 47, 0.9);
  const rent: Node = scar.a.add(near.a.sub(0.5).mul(0.24)).add(id.sub(0.5).mul(0.14));
  const torn: Node = T.smoothstep(0.58, 0.64, rent);
  ice = T.mix(ice, T.mix(ice, col(ICE_PAL.pale), T.smoothstep(0.3, 0.7, streak).mul(0.5).add(0.3)), torn.mul(fresh));
  const lip: Node = T.smoothstep(0.54, 0.58, rent).mul(torn.oneMinus());
  ice = T.mix(ice, col('#0f3f6e'), lip.mul(fresh).mul(0.5));
  ice = T.mix(ice, ice.mul(T.vec3(1.06, 1.1, 1.1)), fresh);
  ice = T.mix(ice, ice.mul(T.vec3(0.82, 1.1, 0.97)).add(col('#0a2c28').mul(0.28)), melt);
  // ledges: each column steps back at its own heights (the snow on a step comes from the geometry turning up): faint shade under
  // them, broken so that no row of them ever reads as painted bars
  const tall: Node = T.fract(id.mul(7.31)).mul(11).add(7);
  const step: Node = T.fract(h.add(T.fract(id.mul(13.7)).mul(tall)).add(near.a.sub(0.5).mul(2.2)).div(tall));
  const under: Node = T.smoothstep(0.84, 0.985, step).mul(T.smoothstep(2.5, 4.0, h)).mul(T.smoothstep(0.35, 0.65, mid));
  ice = ice.mul(T.float(1).sub(under.mul(0.24)));
  // snow on everything that turns up, with a crisp lip: no half-white smears over faces that only lean a little (the rock of this
  // cliff is stood out of it as real outcrops, never painted on)
  const up: Node = n.y.add(mid.sub(0.5).mul(0.2)).add(facet.sub(0.5).mul(0.12));
  const snowMask: Node = T.smoothstep(0.52, 0.57, up);
  const drift: Node = tri(t.snowN, 21, 21, 0.2).b;
  const snow: Node = T.mix(col(ICE_PAL.snowShade), col(ICE_PAL.snow), T.saturate(drift.mul(1.2)));
  let albedo: Node = T.mix(ice, snow, snowMask);
  // the foot: soaked and dark at the water, a thin ragged line of rime above it
  const hn: Node = w.h.add(mid.sub(0.5).mul(1.3)).add(facet.sub(0.5).mul(1.1));
  const wet: Node = T.float(1).sub(T.smoothstep(0.35, 1.2, hn)).mul(w.has);
  const rime: Node = T.smoothstep(1.05, 1.2, hn).mul(T.float(1).sub(T.smoothstep(1.75, 1.95, hn))).mul(w.has).mul(T.smoothstep(0.42, 0.52, near.a));
  albedo = T.mix(albedo, col(ICE_PAL.white), rime.mul(0.7));
  albedo = albedo.mul(T.mix(1.0, 0.4, wet));
  // close to (a boat grinding along the foot of a cliff, the camera at its shoulder): finer grain in the ice, short streaks,
  // pale healed cracks and frost caught in them, all gone again a few boat lengths off
  const close: Node = T.smoothstep(34.0, 9.0, T.length(T.cameraPosition.sub(p)));
  const grain: Node = tri(t.ice, 3.3, 5.4, 0.63);
  const fleck: Node = grain.b.sub(0.5).mul(0.62).add(grain.r.sub(0.5).mul(0.4)).add(grain.a.sub(0.5).mul(0.2));
  const seam: Node = T.smoothstep(0.34, 0.72, grain.g).mul(T.float(1).sub(snowMask));
  albedo = T.mix(albedo, albedo.mul(fleck.add(1.0)), close.mul(snowMask.oneMinus()));
  albedo = T.mix(albedo, col(ICE_PAL.pale), seam.mul(close).mul(0.52));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.mix(facet.mul(0.2).add(0.18).add(seam.mul(close).mul(0.3)), T.float(0.86), snowMask), T.float(0.1), wet);
  m.metalnessNode = T.float(0);
  const clear: Node = T.float(1).sub(snowMask).mul(T.float(1).sub(wet.mul(0.7)));
  // translucency: the ice carries a share of its own colour as light, more at grazing angles, and glows deep in its crevices
  const body: Node = albedo.mul(fresnel(3).mul(0.2).add(0.1)).add(col('#0b5c9a').mul(crevice.mul(0.12).add(cleft.mul(0.07)).add(under.mul(0.03))));
  m.emissiveNode = body.mul(clear).add(bounce(albedo, 0.096).mul(snowMask));
  // each column is its own facet of the cliff; its crevices are grooves
  const turn: Node = cell.b.mul(Math.PI * 2);
  const face: Node = T.vec3(T.cos(turn), 0, T.sin(turn)).mul(0.42).mul(snowMask.oneMinus());
  const fine: Node = triSlope(t.iceN, 19, 19, 0.13).mul(0.34).add(triSlope(t.rockN, 13, 46, 0.35).mul(0.35));
  const snowN: Node = triSlope(t.snowN, 21, 21, 0.2).mul(0.55);
  const closeN: Node = triSlope(t.iceN, 3.3, 5.4, 0.63).mul(close).mul(0.42).mul(snowMask.oneMinus());
  m.normalNode = bentNormal(T.mix(fine, snowN, snowMask).add(face).add(closeN));
  return m;
}

// ───────────────────────────── snow and the peaks ─────────────────────────────

/** Snow and the snowed land. `deep`: the heavy lobes spilling over the cliff tops, which no rock breaks through. */
export function snowMaterial(name = 'frostmaw:snowfield', deep = false): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const p: Node = T.positionWorld;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const rock: Node = tri(t.rock, 31, 31, 0.53);
  const column: Node = tri(t.ice, 37, 90, 0.17);
  const broad: Node = tri(t.ice, 240, 240, 0.71).a;
  const strata: Node = T.texture(t.rock, T.vec2(p.x.add(p.z).div(520), p.y.add(broad.mul(64)).div(120))).r;
  const up: Node = n.y.add(column.a.sub(0.5).mul(0.34)).add(rock.a.sub(0.5).mul(0.22)).add(broad.sub(0.5).mul(0.22));
  const steep: Node = T.float(1).sub(T.smoothstep(0.61, 0.76, up));
  const gully: Node = T.smoothstep(0.58, 0.82, column.b.mul(0.2).add(strata.mul(0.36)).add(rock.a.mul(0.52)));
  // snow spilling down over the steep ground in long ragged tongues and lobes of no one width: bare rock shows between them, never
  // as one even band along a cliff's top
  const spill: Node = tri(t.ice, 26, 118, 0.83).a.mul(0.78).add(tri(t.rock, 11, 29, 0.29).a.mul(0.44));
  const lobe: Node = T.smoothstep(0.6, 0.67, spill.add(n.y.sub(0.35).mul(0.22)));
  const rockMask: Node = deep ? T.float(0) : T.saturate(steep.mul(gully.mul(0.75).oneMinus())).mul(lobe.mul(0.94).oneMinus());
  const drift: Node = tri(t.snowN, 27, 27, 0.4).b;
  const snow: Node = T.mix(col(ICE_PAL.snowShade), col(ICE_PAL.snow), T.saturate(drift.mul(0.85).add(broad.mul(0.3))));
  let stone: Node = T.mix(col(ICE_PAL.rockDark), col(ICE_PAL.rockLight), T.saturate(strata.mul(0.72).add(rock.r.mul(0.45)).add(0.04)));
  stone = T.mix(stone, col(ICE_PAL.rockDark), rock.g.mul(0.28));
  stone = T.mix(stone, col('#6c8095'), T.smoothstep(0.35, 0.75, column.a).mul(0.35));
  // snow caught on the rock so no outcrop reads as a flat black patch: along tilted, broken beds and down the upright chutes
  // between its buttresses, never in level stripes from one end of the cliff to the other
  const dip: Node = p.y.add(p.x.mul(0.37)).sub(p.z.mul(0.29)).add(broad.mul(38)).add(rock.a.mul(9));
  const bed: Node = T.texture(t.rock, T.vec2(p.x.add(p.z).div(97), dip.div(19))).r;
  const bedded: Node = T.smoothstep(0.6, 0.68, bed.add(column.b.sub(0.5).mul(0.34))).mul(T.smoothstep(0.34, 0.52, column.a));
  const chute: Node = T.smoothstep(0.66, 0.75, tri(t.ice, 21, 74, 0.63).b.mul(0.62).add(rock.a.mul(0.42)));
  stone = T.mix(stone, col(ICE_PAL.snowShade), T.max(bedded, chute).mul(0.74));
  // the ice's great clefts run on up through the rock, so the cliff is split from foot to crest, deep and blue in them
  const split: Node = T.texture(t.column, p.xz.div(COLUMN_TILE_M * CLEFT.scale).add(T.vec2(CLEFT.ox / COLUMN_TILE_M, CLEFT.oz / COLUMN_TILE_M))).g;
  stone = T.mix(stone, col('#1c2c40'), T.float(1).sub(T.smoothstep(0.03, 0.17, split)).mul(0.7));
  let albedo: Node = T.mix(snow, stone, rockMask);
  if (deep) {
    // packed blue under its roll and down its tongues, with the layers of many falls showing in the turned face
    const under: Node = T.float(1).sub(T.smoothstep(-0.25, 0.7, n.y.add(broad.sub(0.5).mul(0.4))));
    const layers: Node = T.smoothstep(0.46, 0.7, T.texture(t.rock, T.vec2(p.x.add(p.z).div(61), p.y.add(column.a.mul(3)).div(7.5))).r);
    albedo = T.mix(albedo, T.mix(col('#7d9cc4'), col('#4d6f9c'), layers), under.mul(0.88));
  }
  const hn: Node = w.h.add(column.a.sub(0.5).mul(1.8));
  // (snow far under a route's water level is dry land falling away beneath a raised route, not a wet foot)
  const shorely: Node = T.smoothstep(-4.5, -2.0, hn).mul(w.has);
  const glaze: Node = T.float(1).sub(T.smoothstep(1.4, 3.0, hn)).mul(shorely);
  albedo = T.mix(albedo, col(ICE_PAL.pale), glaze.mul(0.75));
  const wet: Node = T.float(1).sub(T.smoothstep(0.2, 0.95, hn)).mul(shorely);
  albedo = albedo.mul(T.mix(1.0, 0.42, wet));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.mix(T.float(0.82), T.float(0.9), rockMask), T.float(0.12), T.saturate(wet.add(glaze.mul(0.5))));
  m.metalnessNode = T.float(0);
  m.emissiveNode = bounce(albedo, 0.09);
  // wind-packed snow: long low drifts, fine ripples only close by (seen far off they crease the field like a bedsheet); the big
  // crags only where rock shows
  const near: Node = T.float(1).sub(T.smoothstep(28, 95, T.length(T.cameraPosition.sub(p))));
  const snowN: Node = triSlope(t.snowN, 27, 27, 0.4).mul(T.mix(0.2, 0.42, near)).add(triSlope(t.snowN, 7.5, 22, 0.12).mul(near.mul(0.16)));
  const stoneN: Node = triSlope(t.rockN, 31, 31, 0.53).mul(1.35);
  const macro: Node = triSlope(t.rockN, 170, 190, 0.9).mul(T.mix(0.1, 0.85, rockMask));
  m.normalNode = bentNormal(T.mix(snowN, stoneN, rockMask).add(macro));
  return m;
}

// ───────────────────────────── dark rock ─────────────────────────────

export function rockMaterial(name = 'frostmaw:basalt', outcrop = false, step = false): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const p: Node = T.positionWorld;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const fine: Node = tri(t.rock, 11, 11, 0.19);
  const wide: Node = tri(t.rock, 59, 59, 0.67);
  const strata: Node = T.texture(t.rock, T.vec2(p.x.add(p.z).div(190), p.y.add(wide.a.mul(8)).div(34))).r;
  let stone: Node = T.mix(col(ICE_PAL.rockDark), col(ICE_PAL.rockLight), T.saturate(strata.mul(0.6).add(fine.r.mul(0.45)).add(fine.b.sub(0.5).mul(0.5)).sub(0.1)));
  stone = T.mix(stone, col(ICE_PAL.rockWarm), T.smoothstep(0.55, 0.8, wide.a).mul(0.45));
  stone = T.mix(stone, col(ICE_PAL.rockDark), fine.g.mul(0.8));
  // the water step is wet dark rock with frozen seepage lying in a few broad patches: ruled streaks made a striped grey wall of it
  if (step) {
    const seep: Node = T.smoothstep(0.6, 0.82, wide.b.add(fine.b.sub(0.5).mul(0.7)));
    stone = T.mix(T.mix(stone, col('#7488a6'), 0.42), col(ICE_PAL.mid), seep.mul(0.46));
  }
  // (rock here stands in the shade of blue cliffs: paler stone, bedded in light and dark, with rime clotted on it in broken
  // patches and thin snow lying along its beds, so it reads as rock and never as a black cut-out, a hole or a ruled box. The
  // outcrops, close over the racing line, carry the most of it)
  let beds: Node = T.float(0);
  if (!step) {
    const warp: Node = wide.a.mul(5).add(fine.a.mul(2.2)).add(p.x.sub(p.z).mul(0.11));
    beds = T.texture(t.rock, T.vec2(p.x.add(p.z).div(47), p.y.add(warp).div(8.6))).r;
    stone = T.mix(stone, col('#7b90a8'), outcrop ? 0.42 : 0.3);
    stone = stone.mul(T.mix(0.74, 1.22, T.smoothstep(0.28, 0.74, beds.add(fine.b.sub(0.5).mul(0.55)))));
    const clot: Node = T.smoothstep(0.58, 0.8, tri(t.rock, 7.5, 7.5, 0.91).a.add(fine.b.sub(0.5).mul(0.55)));
    stone = T.mix(stone, col(ICE_PAL.mid), clot.mul(outcrop ? 0.4 : 0.28));
  }
  const up: Node = n.y.add(wide.a.sub(0.5).mul(0.55)).add(fine.r.sub(0.5).mul(0.35));
  const lain: Node = T.smoothstep(0.7, 0.88, beds.add(fine.r.sub(0.5).mul(0.6))).mul(T.smoothstep(-0.08, 0.2, n.y)).mul(outcrop ? 0.78 : 0.68);
  // (the step carries snow only on what lies all but level: caught on its slopes it showed as flat white stickers)
  // (elsewhere the snow lies broken, the stone showing through it, so no broad facet turns into a flat white plate)
  const drift: Node = T.smoothstep(outcrop ? 0.4 : 0.5, outcrop ? 0.82 : 0.92, up.add(fine.b.sub(0.5).mul(0.85)).add(fine.a.sub(0.5).mul(0.35)))
    .mul(T.mix(0.55, 1.0, T.smoothstep(0.3, 0.62, tri(t.rock, 4.2, 4.2, 0.37).a)));
  const snowMask: Node = step ? T.smoothstep(0.92, 1.04, up) : T.max(drift, lain);
  const hn: Node = w.h.add(wide.a.sub(0.5).mul(1.4)).add(fine.a.sub(0.5).mul(0.7));
  // under water the bed stays dark rock: no snow and no ice below the surface
  const above: Node = T.mix(1.0, T.smoothstep(-0.3, 0.2, w.h), w.has);
  const rime: Node = T.smoothstep(0.55, 0.95, hn).mul(T.float(1).sub(T.smoothstep(1.5, 2.3, hn))).mul(w.has);
  const wet: Node = T.float(1).sub(T.smoothstep(0.2, 0.8, hn)).mul(w.has);
  let albedo: Node = T.mix(stone, col(ICE_PAL.snow), snowMask.mul(above));
  albedo = T.mix(albedo, col(ICE_PAL.pale), rime.mul(0.82));
  albedo = albedo.mul(T.mix(1.0, 0.52, wet));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.float(0.86), T.float(0.2), T.saturate(wet.mul(above).add(rime.mul(0.7))));
  m.metalnessNode = T.float(0);
  m.emissiveNode = bounce(albedo, outcrop ? 0.24 : step ? 0.23 : 0.14).mul(above);
  let slope: Node = triSlope(t.rockN, 11, 11, 0.19).mul(T.float(1.25).sub(snowMask.mul(0.8))).add(triSlope(t.rockN, 59, 59, 0.67).mul(0.8));
  // the outcrops stand close to the racing line: a finer break of the surface keeps their broad faces from reading flat
  if (outcrop) slope = slope.add(triSlope(t.rockN, 4.3, 2.9, 0.83).mul(T.float(0.85).sub(snowMask.mul(0.6))));
  m.normalNode = bentNormal(slope);
  return m;
}

// ───────────────────────────── quay stone ─────────────────────────────

const hashNode = (a: Node, b: Node): Node => T.fract(T.sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));

export function quayMaterial(name = 'frostmaw:quay'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const p: Node = T.positionWorld;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const fine: Node = tri(t.rock, 7, 7, 0.33);
  const wide: Node = tri(t.ice, 29, 29, 0.57);
  // blocks: courses of 1.2 m, blocks of 3.4 m, staggered; the along-wall coordinate follows the face's dominant axis
  const along: Node = T.mix(p.x, p.z, T.step(T.abs(n.z), T.abs(n.x)));
  const v: Node = p.y.div(1.2);
  const course: Node = T.floor(v);
  const uu: Node = along.div(3.4).add(course.mul(0.47));
  const id: Node = hashNode(T.floor(uu), course);
  const dv: Node = T.min(T.fract(v), T.float(1).sub(T.fract(v))).mul(1.2);
  const du: Node = T.min(T.fract(uu), T.float(1).sub(T.fract(uu))).mul(3.4);
  const aa: Node = T.fwidth(p.y).add(T.fwidth(along)).add(0.012);
  const joint: Node = T.max(T.float(1).sub(T.smoothstep(0.03, aa.add(0.04), dv)), T.float(1).sub(T.smoothstep(0.03, aa.add(0.04), du)));
  const jointFade: Node = T.float(1).sub(T.smoothstep(0.12, 0.7, aa));
  const flat: Node = T.smoothstep(0.55, 0.8, n.y);
  let stone: Node = T.mix(col('#56616f'), col('#8f9caa'), id.mul(0.75).add(fine.b.sub(0.5)).add(0.1));
  stone = stone.mul(fine.r.mul(0.35).add(0.82));
  stone = T.mix(stone, col('#333b45'), joint.mul(jointFade).mul(flat.oneMinus()));
  stone = T.mix(stone, col('#5d4a40'), T.smoothstep(0.7, 0.88, wide.b).mul(0.3).mul(flat.oneMinus()));
  const snowMask: Node = T.smoothstep(0.66, 0.84, n.y.add(wide.a.sub(0.5).mul(0.5)));
  const hn: Node = w.h.add(wide.a.sub(0.5).mul(1.1));
  const crust: Node = T.smoothstep(0.7, 1.05, hn).mul(T.float(1).sub(T.smoothstep(1.5, 2.4, hn.add(wide.b.mul(0.9))))).mul(w.has);
  const wet: Node = T.float(1).sub(T.smoothstep(0.35, 1.0, hn)).mul(w.has);
  let albedo: Node = T.mix(stone, col(ICE_PAL.snow), snowMask);
  albedo = T.mix(albedo, col('#a9cde6'), crust.mul(0.85));
  albedo = albedo.mul(T.mix(1.0, 0.46, wet));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.float(0.84), T.float(0.16), T.saturate(wet.add(crust.mul(0.5))));
  m.metalnessNode = T.float(0);
  m.emissiveNode = bounce(albedo, 0.12);
  const bevel: Node = joint.mul(jointFade).mul(flat.oneMinus());
  m.normalNode = bentNormal(triSlope(t.rockN, 7, 7, 0.33).mul(0.55).add(T.vec3(0, bevel.mul(0.35), 0)));
  return m;
}

// ───────────────────────────── the cavern's ice ─────────────────────────────

export function caveIceMaterial(name = 'frostmaw:caveIce'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const near: Node = tri(t.ice, 13, 13, 0.21);
  const flow: Node = tri(t.ice, 31, 58, 0.77);
  const broad: Node = tri(t.ice, 84, 84, 0.49).a;
  const rock: Node = tri(t.rock, 12, 12, 0.35);
  const h: Node = w.h.add(broad.sub(0.5).mul(3));
  const rockMask: Node = T.smoothstep(0.56, 0.66, rock.a.add(broad.sub(0.5).mul(0.6))).mul(T.float(1).sub(T.smoothstep(2.5, 8.5, h)));
  const lofty: Node = T.smoothstep(3.2, 10.5, h);
  // broken blocks metres across in the vault, each with its own depth of tone and its own tilt: a roof of fractured ice
  const block: Node = tri(t.ice, 29, 21, 0.37);
  // broken planes of ice, large and small; the long drawn flow only tints the walls. Led by the flow, whose streaks run all one
  // way, 600 m of cave read as one smeared tube
  const tone: Node = T.saturate(
    T.mix(flow.b.mul(0.3).add(near.r.mul(0.36)).add(block.r.mul(0.32)), block.r.mul(0.3).add(near.r.mul(0.3)).add(flow.b.mul(0.26)).add(0.07), lofty).add(flow.a.sub(0.5).mul(0.4)),
  );
  let glow: Node = T.mix(col('#122746'), col('#1d5886'), T.smoothstep(0.2, 0.55, tone));
  glow = T.mix(glow, col('#6fb6de'), T.smoothstep(0.6, 0.88, tone));
  glow = glow.mul(T.float(1).sub(near.g.mul(0.1)));
  // stretches of the cave in their own colour: toward green here, toward violet there, so one length is never the next
  const stretch: Node = tri(t.ice, 190, 190, 0.23).a;
  glow = T.mix(glow, glow.mul(T.vec3(0.62, 1.22, 0.9)), T.smoothstep(0.56, 0.7, stretch));
  glow = T.mix(glow, glow.mul(T.vec3(1.35, 0.8, 1.22)), T.smoothstep(0.44, 0.3, stretch));
  // the fractures the ice has broken along: thin bright lines with the lamps' light caught in them
  const split: Node = tri(t.ice, 19, 17, 0.91).g;
  const fracture: Node = T.smoothstep(0.42, 0.82, split);
  // bands of dark rock locked into the ice overhead, so the vault has a thickness and a grain of its own
  const seam: Node = T.smoothstep(0.54, 0.66, tri(t.rock, 33, 21, 0.71).a.add(near.a.sub(0.5).mul(0.35))).mul(lofty);
  glow = glow.mul(T.mix(0.3, 1.0, T.smoothstep(0.2, 5.0, h)));
  const veins: Node = col('#9ff2ff').mul(flow.g.mul(T.smoothstep(0.66, 0.88, broad)).mul(0.07));
  const rim: Node = col('#6fd8ee').mul(fresnel(3).mul(0.1));
  // frost only in patches on the low steps: laid over every one of them it drew a flat grey kerb along the water
  const snowMask: Node = T.smoothstep(0.55, 0.82, T.abs(n.y)).mul(T.float(1).sub(T.smoothstep(4.0, 6.0, h))).mul(T.smoothstep(0.46, 0.66, near.a.add(broad.sub(0.5).mul(0.5))));
  const emissive: Node = glow.mul(0.4).add(veins).add(rim).add(col('#7fd2ee').mul(fracture.mul(T.mix(0.2, 0.085, lofty)))).mul(T.float(1).sub(rockMask.mul(0.85))).mul(T.float(1).sub(snowMask.mul(0.6)));
  let albedo: Node = T.mix(col('#2a5b74'), col(ICE_PAL.rockDark), rockMask);
  albedo = T.mix(albedo, col('#8fa7c4'), snowMask);
  const wet: Node = T.float(1).sub(T.smoothstep(0.2, 1.1, w.h)).mul(w.has);
  // the vault goes into shadow overhead, so the lit ice along the water carries the eye; finer broken facets over it all
  const up: Node = lofty;
  const facet: Node = T.mix(T.smoothstep(0.15, 0.85, tri(t.ice, 5.2, 5.2, 0.63).r).mul(0.55).add(0.7), T.smoothstep(0.1, 0.9, block.r).mul(0.52).add(0.7).sub(block.g.mul(0.22)), up);
  const line: Node = T.smoothstep(0.3, 0.75, w.h).mul(T.float(1).sub(T.smoothstep(0.9, 2.7, w.h.add(near.r.sub(0.5).mul(1.4))))).mul(w.has);
  m.colorNode = T.mix(albedo, col(ICE_PAL.rockDark), seam.mul(0.85)).mul(T.mix(1.0, 0.45, wet)).mul(facet).mul(T.mix(1.0, 0.56, up));
  m.emissiveNode = emissive.mul(1.55).mul(T.mix(1.0, 0.45, wet)).mul(facet).mul(T.mix(1.0, 0.4, up)).mul(T.float(1).sub(seam.mul(0.72)))
    .add(col('#1f93b8').mul(line.mul(T.smoothstep(0.25, 0.75, flow.r)).mul(rockMask.oneMinus()).mul(0.3)));
  // wet along the water, dull above it (a polished vault smears every lamp into long pale streaks and reads as moulded plastic)
  m.roughnessNode = T.mix(T.mix(T.mix(T.float(0.44), T.float(0.92), up), T.float(0.9), T.max(rockMask, T.max(snowMask, seam))), T.float(0.1), wet);
  m.metalnessNode = T.float(0);
  const drawn: Node = triSlope(t.iceN, 8, 9, 0.21).mul(0.75).add(triSlope(t.iceN, 23, 27, 0.6).mul(0.95)).add(triSlope(t.snowN, 9, 31, 0.21).mul(0.35));
  const broken: Node = triSlope(t.iceN, 7.5, 7.5, 0.4).mul(0.6).add(triSlope(t.iceN, 29, 21, 0.37).mul(1.5)).add(triSlope(t.rockN, 19, 19, 0.15).mul(0.7));
  m.normalNode = bentNormal(
    T.mix(T.mix(drawn, broken, up), triSlope(t.rockN, 12, 12, 0.35).mul(1.3), rockMask).add(triSlope(t.rockN, 38, 76, 0.5).mul(T.float(0.6).sub(up.mul(0.45)))), true,
  );
  return m;
}

/**
 * The belly of the spiral's crossing: the cavern's ice, drawn only while it is overhead. A viewer in the channel above looks down
 * on it through the water, where it must not exist.
 */
export function caveUnderMaterial(): THREE.MeshStandardNodeMaterial {
  const m = caveIceMaterial('frostmaw:caveUnder');
  m.opacityNode = T.step(T.cameraPosition.y, T.positionWorld.y.add(1.5));
  m.alphaTest = 0.5;
  return m;
}

/**
 * The crystals of the cavern's chamber: each face its own depth of colour (by the way it is turned), a pale glint round its edges
 * and the glow strongest toward the tip. Flat glow alone read as painted paddles stuck to the wall.
 */
export function crystalMaterial(name: string, tint: string): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const n: Node = T.normalWorldGeometry;
  const face: Node = T.abs(T.sin(n.x.mul(5.1).add(n.y.mul(8.3)).add(n.z.mul(6.7))));
  const grain: Node = tri(t.ice, 3.4, 5.2, 0.37);
  const body: Node = col(tint).mul(face.mul(face).mul(0.62).add(0.08)).mul(grain.r.mul(0.5).add(0.72));
  m.colorNode = col(tint).mul(0.22);
  m.emissiveNode = body.add(col('#d9f4ff').mul(fresnel(2.6).mul(0.34).add(grain.g.mul(0.1))));
  m.roughnessNode = T.float(0.12);
  m.metalnessNode = T.float(0);
  return m;
}

// ───────────────────────────── the hidden routes' halls ─────────────────────────────

/** The way a hidden route's ice has formed: cleft glacier (the crevasse), old blocks stacked in courses (the vault under the
 * bridge), ice that running water has hollowed (behind the veil). */
export type HallLook = 'cleft' | 'stacked' | 'melt';

/** Each look's tints by height over the water: [deep foot, walls, arch]. */
const HALL_TINTS: Readonly<Record<HallLook, readonly [string, string, string]>> = {
  cleft: ['#115a8c', '#2f93c6', '#7fcdea'],
  stacked: ['#272c80', '#4f62bc', '#8f9ce8'],
  melt: ['#0b566a', '#2195ac', '#ace8e4'],
};

/**
 * The bright ice of a hidden route's hall. It lights itself (the routes' brightness rule: never darker than the open fjord),
 * with the height over the local water (aWaterY) choosing the tint: a deeper blue foot, paler walls, a bright arch. Each route
 * has its own colour and its own grain, so no two interiors are one place.
 */
export function hallIceMaterial(name = 'frostmaw:hallIce', look: HallLook = 'cleft'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const w = shore();
  const n: Node = T.normalWorldGeometry;
  const near: Node = tri(t.ice, 12, 12, 0.43);
  const flow: Node = tri(t.ice, 27, 52, 0.09);
  const broad: Node = tri(t.ice, 70, 70, 0.81).a;
  const h: Node = w.h.add(flow.a.sub(0.5).mul(5)).add(broad.sub(0.5).mul(4));
  const [deep, mid, high] = HALL_TINTS[look];
  let tint: Node = T.mix(col(deep), col(mid), T.smoothstep(2.0, 11.0, h));
  tint = T.mix(tint, col(high), T.smoothstep(12.0, 30.0, h));
  let tone: Node;
  let caught: Node;
  let shade: Node = T.float(1);
  let slope: Node;
  if (look === 'cleft') {
    // long flowed ice on the lower walls; overhead it breaks into planes (streaked all the way over, the arch read as a smear)
    const block: Node = tri(t.ice, 17, 23, 0.37);
    const arch: Node = T.max(T.smoothstep(0.2, -0.3, n.y), T.smoothstep(8.0, 17.0, w.h.add(broad.sub(0.5).mul(6))));
    const streak: Node = flow.b.mul(0.7).add(near.r.mul(0.4)).add(flow.a.sub(0.5).mul(0.55)).sub(0.05);
    tone = T.saturate(T.mix(streak, block.r.mul(0.44).add(near.r.mul(0.3)).add(flow.b.mul(0.34)).sub(0.04), arch));
    caught = col('#d4faff').mul(flow.g.mul(T.smoothstep(0.58, 0.82, broad)).mul(0.09))
      .add(col('#c2f2ff').mul(T.smoothstep(0.42, 0.85, tri(t.ice, 15, 13, 0.91).g).mul(arch).mul(0.2)));
    shade = T.mix(T.float(1), T.smoothstep(0.1, 0.9, block.r).mul(0.32).add(0.84).sub(block.g.mul(0.14)), arch);
    slope = triSlope(t.iceN, 12, 12, 0.43).mul(0.6).add(T.mix(triSlope(t.snowN, 8, 26, 0.3).mul(0.8).add(triSlope(t.rockN, 33, 62, 0.9).mul(0.75)), triSlope(t.iceN, 17, 23, 0.37).mul(1.15), arch));
  } else if (look === 'stacked') {
    // blocks wider than tall, each its own depth of tone, a dark joint round it with a thread of light in the joint
    const block: Node = tri(t.ice, 46, 11, 0.37);
    tone = T.saturate(block.r.mul(0.74).add(near.r.mul(0.28)).add(flow.a.sub(0.5).mul(0.3)).sub(0.02));
    caught = col('#c9c6ff').mul(T.smoothstep(0.74, 0.96, block.g).mul(0.24));
    shade = T.float(1).sub(T.smoothstep(0.1, 0.45, block.g).mul(0.42));
    slope = triSlope(t.iceN, 46, 11, 0.37).mul(1.55).add(triSlope(t.snowN, 7, 7, 0.2).mul(0.45));
  } else {
    // water has worked it: soft hollows, and narrow runnels cut down the walls with a wet thread of light on their lips
    const bowls: Node = tri(t.snowN, 9, 15, 0.2).z;
    const runnel: Node = tri(t.ice, 8, 44, 0.81).b;
    tone = T.saturate(T.smoothstep(0.18, 0.82, bowls).mul(0.5).add(runnel.mul(0.44)).add(near.r.mul(0.16)).add(flow.a.sub(0.5).mul(0.24)).sub(0.04));
    caught = col('#d6fff6').mul(T.smoothstep(0.8, 0.97, runnel).mul(T.smoothstep(0.35, 0.72, broad)).mul(0.17));
    slope = triSlope(t.snowN, 9, 15, 0.2).mul(1.15).add(triSlope(t.iceN, 8, 44, 0.81).mul(0.55));
  }
  let glow: Node = tint.mul(T.mix(0.1, 0.92, T.smoothstep(0.2, 0.86, tone)));
  glow = glow.mul(T.float(1).sub(near.g.mul(0.17))).add(caught).mul(shade);
  // snow banks where the ice turns up, a dark wet foot at the water so the lit rim stands out against it
  const bank: Node = T.smoothstep(0.35, 0.7, n.y);
  glow = T.mix(glow, col('#6f9cc0').mul(0.3), bank);
  // faces that look down sit in their own shade: the vault and the bridge's belly read as volume, not as one flat sheet
  glow = glow.mul(T.mix(0.62, 1.0, T.smoothstep(-0.85, 0.25, n.y)));
  glow = glow.mul(T.mix(0.2, 1.0, T.smoothstep(0.15, 4.2, w.h)));
  // high over the heads the ice goes back into shadow, split by dark clefts: it is the walls' tops that stand out over the
  // cliffs into the open fjord, and lit evenly they showed there as pale hung cloths
  const aloft: Node = T.smoothstep(13.0, 27.0, w.h.add(broad.sub(0.5).mul(14)).add(near.r.sub(0.5).mul(5)));
  const cleft: Node = T.smoothstep(0.5, 0.74, tri(t.ice, 21, 44, 0.55).a.add(near.r.sub(0.5).mul(0.35)));
  glow = glow.mul(T.mix(1.0, 0.4, aloft)).mul(T.float(1).sub(cleft.mul(aloft).mul(0.55)));
  m.colorNode = T.mix(col(look === 'stacked' ? '#2c3568' : look === 'melt' ? '#1a5458' : '#1b4a6c'), col(ICE_PAL.snowShade), bank);
  m.emissiveNode = glow.add(col('#7fdcff').mul(fresnel(3).mul(0.07)));
  // (the broken planes overhead are duller: polished, they threw every lamp back as a crumpled foil)
  const sheen: Node = look === 'cleft' ? T.mix(T.float(0.36), T.float(0.56), T.smoothstep(4.0, 13.0, w.h)) : T.float(look === 'stacked' ? 0.38 : 0.2);
  m.roughnessNode = T.mix(sheen, T.float(0.85), bank);
  m.metalnessNode = T.float(0);
  m.normalNode = bentNormal(slope);
  return m;
}

// ───────────────────────────── painted props ─────────────────────────────

interface Paint { color: string; rough: number; metal: number; ribs?: number; planks?: number; bare?: boolean }

/** Every colour a painted prop of the course may carry (all at or above the luminance floor). */
export const PAINT_ATLAS = {
  red: { color: '#a83a28', rough: 0.55, metal: 0.15 },
  orange: { color: '#e06a1e', rough: 0.52, metal: 0.15 },
  yellow: { color: '#d9a21c', rough: 0.55, metal: 0.2 },
  navy: { color: '#33506f', rough: 0.55, metal: 0.2 },
  teal: { color: '#2f6a72', rough: 0.6, metal: 0.15 },
  white: { color: '#cfd8e0', rough: 0.6, metal: 0.05 },
  grey: { color: '#77838f', rough: 0.62, metal: 0.25 },
  steel: { color: '#56636f', rough: 0.5, metal: 0.45, bare: true },
  rust: { color: '#6d4535', rough: 0.8, metal: 0.25, bare: true },
  timber: { color: '#6e5240', rough: 0.85, metal: 0, planks: 0.32 },
  boxRed: { color: '#9c3b2c', rough: 0.6, metal: 0.2, ribs: 0.42 },
  boxBlue: { color: '#2f5f8a', rough: 0.6, metal: 0.2, ribs: 0.42 },
  boxGreen: { color: '#3d6e57', rough: 0.6, metal: 0.2, ribs: 0.42 },
  boxGrey: { color: '#8a929b', rough: 0.6, metal: 0.2, ribs: 0.42 },
  rubber: { color: '#3a4048', rough: 0.92, metal: 0, bare: true },
  shed: { color: '#5d6c7a', rough: 0.7, metal: 0.2, ribs: 0.62 },
  /** Weathered jetty planks and piles (no snow of their own: their drifts are modelled), and the blue shadow in an ice crack. */
  jetty: { color: '#8a6a50', rough: 0.86, metal: 0, bare: true },
  jettyPale: { color: '#ab9078', rough: 0.88, metal: 0, bare: true },
  jettyDark: { color: '#644c3d', rough: 0.9, metal: 0, bare: true },
  crevice: { color: '#5b93b4', rough: 0.3, metal: 0, bare: true },
  /** The deep cracks of a floe ramp's wet top. */
  rift: { color: '#24597c', rough: 0.2, metal: 0, bare: true },
} as const satisfies Record<string, Paint>;
export type PaintKey = keyof typeof PAINT_ATLAS;
export const PAINT_KEYS = Object.keys(PAINT_ATLAS) as PaintKey[];
export const paintIndex = (k: PaintKey): number => PAINT_KEYS.indexOf(k);

export const PAINT_INDEX_ATTRIBUTE = 'aPaint';

/** The shadowed walls of a fissure in the ice: deep blue, a little of its own light so it never reads as a black stroke. */
export function fissureMaterial(name = 'frostmaw:fissure'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const grain: Node = tri(t.ice, 4.5, 9, 0.61);
  const albedo: Node = T.mix(col('#0e3354'), col('#2e6a90'), T.smoothstep(0.3, 0.75, grain.b));
  m.colorNode = albedo;
  m.roughnessNode = T.float(0.3);
  m.metalnessNode = T.float(0);
  m.emissiveNode = albedo.mul(0.22);
  m.side = THREE.DoubleSide;
  return m;
}

/** For a painted mesh built outside the kit: move the palette index GeoBuilder wrote as the water height to its own name. */
export function namePaintIndex(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.BufferGeometry {
  const as = material.userData['indexAttribute'] as string | undefined;
  if (as && geometry.hasAttribute('aWaterY')) { geometry.setAttribute(as, geometry.getAttribute('aWaterY')); geometry.deleteAttribute('aWaterY'); }
  return geometry;
}

export function paintAtlasMaterial(name = 'frostmaw:paintAtlas'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  const list = PAINT_KEYS.map((k) => PAINT_ATLAS[k] as Paint);
  const colors: Node = T.uniformArray(list.map((e) => new THREE.Color(e.color)), 'color');
  const props: Node = T.uniformArray(list.map((e) => new THREE.Vector4(e.rough, e.metal, e.ribs ?? 0, e.planks ?? 0)), 'vec4');
  const snows: Node = T.uniformArray(list.map((e) => (e.bare ? 0 : 1)), 'float');
  // GeoBuilder writes the builder's number as the water height; every painted mesh renames it (namePaintIndex, SceneKit)
  m.userData['indexAttribute'] = PAINT_INDEX_ATTRIBUTE;
  const idx: Node = T.int(T.attribute(PAINT_INDEX_ATTRIBUTE, 'float').add(0.5));
  const base: Node = colors.element(idx);
  const q: Node = props.element(idx);
  const n: Node = T.normalWorldGeometry;
  const p: Node = T.positionWorld;
  const chips: Node = tri(t.rock, 5.5, 5.5, 0.27);
  const grime: Node = tri(t.ice, 8, 15, 0.69);
  let albedo: Node = base.mul(chips.b.sub(0.5).mul(0.34).add(1));
  albedo = T.mix(albedo, col('#5b3d2e'), T.smoothstep(0.72, 0.9, chips.a.add(chips.g.mul(0.4))).mul(0.55));
  albedo = albedo.mul(T.float(1).sub(T.smoothstep(0.55, 0.9, grime.b).mul(0.22)));
  // corrugation and plank seams from the world position along the face
  const along: Node = T.mix(p.x, p.z, T.step(T.abs(n.z), T.abs(n.x)));
  const ribbed: Node = T.step(0.01, q.z);
  const rv: Node = T.sin(along.div(T.max(q.z, 0.01)).mul(Math.PI * 2));
  const ribFade: Node = T.float(1).sub(T.smoothstep(0.08, 0.2, T.fwidth(along)));
  albedo = albedo.mul(rv.mul(0.16).mul(ribbed).mul(ribFade).add(1));
  const planked: Node = T.step(0.01, q.w);
  const pv: Node = T.mix(p.y, p.x.add(p.z.mul(0.31)), T.step(0.7, T.abs(n.y))).div(T.max(q.w, 0.01));
  const seam: Node = T.float(1).sub(T.smoothstep(0.04, 0.12, T.min(T.fract(pv), T.float(1).sub(T.fract(pv)))));
  const seamFade: Node = T.float(1).sub(T.smoothstep(0.06, 0.18, T.fwidth(p.y).add(T.fwidth(p.x))));
  albedo = albedo.mul(T.float(1).sub(seam.mul(planked).mul(seamFade).mul(0.34)));
  albedo = albedo.mul(hashNode(T.floor(pv), T.floor(along.div(2.7))).mul(0.22).mul(planked).add(1).sub(planked.mul(0.1)));
  const snowMask: Node = T.smoothstep(0.72, 0.9, T.abs(n.y).add(grime.a.sub(0.5).mul(0.42))).mul(T.step(0.0, n.y.mul(T.faceDirection))).mul(snows.element(idx));
  m.colorNode = T.mix(albedo, col(ICE_PAL.snow), snowMask);
  m.roughnessNode = T.mix(q.x, T.float(0.86), snowMask);
  m.metalnessNode = T.mix(q.y, T.float(0), snowMask);
  m.emissiveNode = bounce(m.colorNode as unknown as Node, 0.09);
  m.normalNode = bentNormal(triSlope(t.rockN, 5.5, 5.5, 0.27).mul(0.18).add(triSlope(t.snowN, 4, 4, 0.1).mul(snowMask.mul(0.5))), true);
  return m;
}

// ───────────────────────────── the set ─────────────────────────────

/** The terrain kinds the course repaints (everything else is the library's). */
export function frostTerrainMaterials(): Partial<Record<MaterialKind, THREE.Material>> {
  return {
    yachtWhite: glacierMaterial(),
    plaster: snowMaterial(),
    rock: rockMaterial(),
    concrete: quayMaterial(),
    marble: caveIceMaterial(),
  };
}

// ───────────────────────────── clear ice: bergs, pillars, caches, floe ramps ─────────────────────────────

/**
 * Translucent fractured blue ice for things standing in the water: facets and veins, snow on top, a pale ring where the water
 * laps it and a cyan glow in the ice below the surface. Feed it through kit.customTerrain (or build(true)) with the water level.
 */
export function clearIceMaterial(name = 'frostmaw:clearIce', snowOnTop = true): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const w = shore();
  const n: Node = T.normalWorldGeometry;
  const near: Node = tri(t.ice, 6.5, 6.5, 0.15);
  const flow: Node = tri(t.ice, 15, 24, 0.72);
  const tone: Node = T.saturate(near.r.mul(0.6).add(flow.b.mul(0.5)).add(flow.a.sub(0.5).mul(0.4)));
  let ice: Node = T.mix(col('#16609a'), col('#4fa6d4'), T.smoothstep(0.22, 0.5, tone));
  ice = T.mix(ice, col('#b3e2f3'), T.smoothstep(0.55, 0.82, tone));
  // veins only where the ice is broken up, and faint: an even white net reads as dried mud
  ice = T.mix(ice, col('#e8f7ff'), near.g.mul(T.smoothstep(0.42, 0.82, flow.a)).mul(0.36));
  const snowMask: Node = snowOnTop ? T.smoothstep(0.55, 0.78, n.y.add(flow.a.sub(0.5).mul(0.5))) : T.smoothstep(0.62, 0.9, flow.a).mul(0.35);
  const h: Node = w.h.add(flow.a.sub(0.5).mul(0.5));
  const ring: Node = T.smoothstep(-0.05, 0.14, h).mul(T.float(1).sub(T.smoothstep(0.24, 0.5, h))).mul(w.has);
  const below: Node = T.float(1).sub(T.smoothstep(-0.8, 0.1, h)).mul(w.has);
  // weather: rime blown onto whatever leans back, broken in patches; over the foam a sea-worn band, dark and wet, its upper
  // edge ragged and stained
  const rime: Node = snowOnTop ? T.smoothstep(0.5, 0.74, flow.a.mul(0.72).add(near.a.mul(0.32)).add(n.y.mul(0.34)).sub(0.08)) : T.float(0);
  const worn: Node = T.smoothstep(0.26, 0.5, h).mul(T.float(1).sub(T.smoothstep(0.9, 1.9, h.add(near.a.sub(0.5).mul(1.1))))).mul(w.has);
  const weathered: Node = T.mix(T.mix(ice, col(ICE_PAL.snowShade), rime.mul(0.7)), col('#123c55'), worn.mul(0.72));
  const albedo: Node = T.mix(T.mix(weathered, col(ICE_PAL.snow), snowMask), col('#f2fbff'), ring);
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.mix(T.mix(near.r.mul(0.2).add(0.1).add(rime.mul(0.45)), T.float(0.1), worn), T.float(0.85), snowMask), T.float(0.5), ring);
  m.metalnessNode = T.float(0);
  const body: Node = albedo.mul(fresnel(2.5).mul(0.34).add(0.15)).mul(T.float(1).sub(rime.mul(0.4)));
  m.emissiveNode = body.add(col('#2fd0ee').mul(below.mul(0.55))).add(col('#bfefff').mul(ring.mul(0.22)));
  m.normalNode = bentNormal(triSlope(t.iceN, 6.5, 6.5, 0.15).mul(1.25).mul(snowMask.oneMinus()).add(triSlope(t.snowN, 5, 5, 0.3).mul(snowMask.mul(0.6))));
  return m;
}

// ───────────────────────────── the wet top of a floe ramp ─────────────────────────────

/**
 * The swept top of a floe a boat runs up: dark wet blue ice with depth in it, a few pale veins of trapped air, and rime blown over
 * it in soft ragged dustings. Much darker than the snow heaped beside it, so the way up reads as one broad wet slab. Static.
 */
export function floeTopMaterial(name = 'frostmaw:floeTop'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const wide: Node = tri(t.ice, 23, 23, 0.61);
  const mid: Node = tri(t.ice, 8.5, 8.5, 0.37);
  const fine: Node = tri(t.ice, 3.1, 3.1, 0.13);
  const tone: Node = T.saturate(wide.a.mul(0.62).add(mid.r.mul(0.34)).add(fine.b.sub(0.5).mul(0.22)));
  let ice: Node = T.mix(col('#1b5479'), col('#34779a'), T.smoothstep(0.28, 0.55, tone));
  ice = T.mix(ice, col('#62a4c4'), T.smoothstep(0.58, 0.82, tone));
  ice = T.mix(ice, col('#a9cfe1'), mid.g.mul(T.smoothstep(0.52, 0.82, wide.b)).mul(0.4));
  const rime: Node = T.smoothstep(0.6, 0.84, wide.b.mul(0.55).add(mid.a.mul(0.5)).add(fine.r.sub(0.5).mul(0.3)));
  const albedo: Node = T.mix(ice, col('#a5bfd4'), rime.mul(0.85));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(fine.r.mul(0.14).add(0.16), T.float(0.82), rime);
  m.metalnessNode = T.float(0);
  m.emissiveNode = albedo.mul(fresnel(3).mul(0.22).add(0.15)).add(bounce(albedo, 0.05));
  m.normalNode = bentNormal(triSlope(t.iceN, 8.5, 8.5, 0.37).mul(0.42).add(triSlope(t.snowN, 3.1, 3.1, 0.13).mul(rime.mul(0.4).add(0.08))));
  return m;
}

// ───────────────────────────── fused drape ice: veils, columns, frozen falls ─────────────────────────────

/**
 * Thick ice that grew by running water: milky and deep blue in vertical flutes, faint growth rings across, frost where it turns
 * up, a dark soaked foot where it stands in the water. It carries a share of its own colour as light, most at grazing angles,
 * so a column reads as ice with depth and not as grey plastic. Static in time. Feed it through kit.customTerrain.
 */
export function drapeIceMaterial(name = 'frostmaw:drapeIce', glow = 1): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  const flute: Node = tri(t.ice, 12, 52, 0.27).b;
  const wide: Node = tri(t.ice, 43, 61, 0.4).a;
  const fine: Node = tri(t.ice, 7.5, 7.5, 0.33);
  const tone: Node = T.saturate(flute.mul(0.36).add(wide.mul(0.5)).add(fine.r.mul(0.2)).sub(0.03));
  let ice: Node = T.mix(col('#16537f'), col('#3c82ae'), T.smoothstep(0.2, 0.5, tone));
  ice = T.mix(ice, col('#7fb8d6'), T.smoothstep(0.52, 0.76, tone));
  ice = T.mix(ice, col('#cfe8f5'), T.smoothstep(0.72, 0.95, tone));
  const frost: Node = T.smoothstep(0.5, 0.86, n.y.add(wide.sub(0.5).mul(0.6)).add(fine.r.sub(0.5).mul(0.3)));
  let albedo: Node = T.mix(ice, col(ICE_PAL.snow), frost);
  const hn: Node = w.h.add(wide.sub(0.5).mul(1.4));
  const wet: Node = T.float(1).sub(T.smoothstep(0.25, 1.2, hn)).mul(w.has);
  const rime: Node = T.smoothstep(0.9, 1.5, hn).mul(T.float(1).sub(T.smoothstep(1.9, 2.9, hn))).mul(w.has).mul(T.smoothstep(0.3, 0.7, fine.a));
  albedo = T.mix(albedo, col(ICE_PAL.white), rime.mul(0.65));
  albedo = albedo.mul(T.mix(1.0, 0.42, wet));
  m.colorNode = albedo.mul(0.86);
  m.roughnessNode = T.mix(T.mix(fine.r.mul(0.24).add(0.2), T.float(0.86), frost), T.float(0.1), wet);
  m.metalnessNode = T.float(0);
  const deep: Node = col('#0a5c9c').mul(T.float(1).sub(tone).mul(0.13));
  const lit: Node = albedo.mul(fresnel(2.4).mul(0.26).add(0.085)).add(deep).mul(frost.oneMinus());
  m.emissiveNode = lit.mul(glow).add(bounce(albedo, 0.085).mul(frost));
  m.normalNode = bentNormal(triSlope(t.iceN, 5.5, 23, 0.27).mul(0.8).add(triSlope(t.snowN, 3.1, 3.1, 0.5).mul(0.4)));
  return m;
}

// ───────────────────────────── the soffit of the vault's shelf ─────────────────────────────

/**
 * The underside of a great overhang of glacier ice: broken into cells each of its own blue with pale healed fractures between them,
 * no streak running any one way over it, light pooled in it where it is clearest, snow on whatever turns up and a dark wet foot.
 */
export function soffitIceMaterial(name = 'frostmaw:soffit', upright = false): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const n: Node = T.normalWorldGeometry;
  const w = shore();
  // (on a wall the cells stand on end: round ones with a pale web between them read as crazy paving)
  const cell: Node = tri(t.ice, upright ? 17 : 23, upright ? 44 : 23, 0.37);
  const small: Node = tri(t.ice, upright ? 7 : 8.5, upright ? 21 : 8.5, 0.71);
  const wide: Node = tri(t.ice, 67, 67, 0.15).a;
  const tone: Node = T.saturate(cell.r.mul(0.42).add(small.r.mul(0.2)).add(wide.mul(0.62)).sub(0.14));
  let ice: Node = T.mix(col('#12486f'), col('#2b78a8'), T.smoothstep(0.18, 0.45, tone));
  ice = T.mix(ice, col('#62aed2'), T.smoothstep(0.48, 0.72, tone));
  ice = T.mix(ice, col('#b8e2f2'), T.smoothstep(0.74, 0.94, tone));
  // fractures: a web of broad pale ones healed shut, hairs inside the cells
  ice = T.mix(ice, col('#cdeefa'), T.smoothstep(0.38, 0.78, cell.g).mul(upright ? 0.24 : 0.62));
  ice = T.mix(ice, col('#0f3c62'), T.smoothstep(0.42, 0.8, small.g).mul(0.38));
  if (upright) {
    // melt runs down it in places: deep grooves with a pale frozen bead beside them (everywhere alike they ruled it like a fence)
    const run: Node = tri(t.ice, 13, 58, 0.52).b;
    const here: Node = T.smoothstep(0.34, 0.66, cell.a.mul(0.6).add(wide.mul(0.4)));
    ice = T.mix(ice, col('#0a2c4e'), T.smoothstep(0.55, 0.8, run).mul(here).mul(0.58));
    ice = T.mix(ice, col('#a9dcf1'), T.smoothstep(0.42, 0.24, run).mul(here).mul(0.26));
  }
  const snowMask: Node = T.smoothstep(0.48, 0.62, n.y.add(wide.sub(0.5).mul(0.3)));
  let albedo: Node = T.mix(ice, col(ICE_PAL.snow), snowMask);
  const hn: Node = w.h.add(wide.sub(0.5).mul(1.6));
  const wet: Node = T.float(1).sub(T.smoothstep(0.3, 1.5, hn)).mul(w.has);
  const rime: Node = T.smoothstep(1.2, 1.5, hn).mul(T.float(1).sub(T.smoothstep(2.2, 2.7, hn))).mul(w.has).mul(T.smoothstep(0.35, 0.65, small.a));
  albedo = T.mix(albedo, col(ICE_PAL.white), rime.mul(0.7));
  albedo = albedo.mul(T.mix(1.0, 0.4, wet));
  m.colorNode = albedo.mul(0.9);
  m.roughnessNode = T.mix(T.mix(small.r.mul(0.22).add(0.24), T.float(0.86), snowMask), T.float(0.1), wet);
  m.metalnessNode = T.float(0);
  // light through the ice, pooled where it is thin and clear, so the underside is never a black ceiling
  const pool: Node = T.smoothstep(0.5, 0.8, wide).mul(T.smoothstep(0.0, -0.7, n.y));
  const body: Node = albedo.mul(fresnel(2.6).mul(0.22).add(0.12)).add(col('#1f8cc4').mul(pool.mul(0.2)));
  m.emissiveNode = T.mix(body, bounce(albedo, 0.085), snowMask).mul(T.mix(1.0, 0.5, wet));
  m.normalNode = bentNormal(triSlope(t.iceN, 8.5, 8.5, 0.71).mul(0.62).add(triSlope(t.rockN, 23, 23, 0.37).mul(0.5)).add(triSlope(t.snowN, 4, 4, 0.2).mul(0.25)));
  return m;
}

// ───────────────────────────── the serac of the calving ─────────────────────────────

/**
 * The broken blocks of the calving shelf: opaque ice carrying its own colours and texture (both travel with the block as it
 * tumbles, so nothing slides through it like a pane), snow on its tops. Attributes: color, aSnow.
 */
export function seracMaterial(name = 'frostmaw:serac', restAttribute = false): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  // (a body whose vertices are moved on the CPU lays its grain by where they stood: aRest)
  const g: Node = restAttribute ? T.attribute('aRest', 'vec3') : T.positionGeometry;
  const snow: Node = T.attribute('aSnow', 'float');
  const base: Node = T.attribute('color', 'vec3');
  // (the buttress is streaked and frosted in long upright runs on the cliff's own scale, about a metre apart: finer, they crowd
  // into contour lines on every facet that turns away; the blocks' own broad patches would band across it)
  const streak: Node = restAttribute
    ? T.texture(t.ice, T.vec2(g.x.mul(0.29).add(g.z.mul(0.13)), g.y.mul(0.094))).b
    : T.texture(t.ice, T.vec2(g.x.add(g.z.mul(0.7)).mul(1.9), g.y.mul(0.55))).b;
  const facet: Node = T.texture(t.ice, T.vec2(g.x.add(g.y.mul(0.3)).mul(0.9), g.z.add(g.y).mul(0.8))).r;
  const frosted: Node = restAttribute
    ? T.smoothstep(0.52, 0.86, T.texture(t.ice, T.vec2(g.x.mul(0.21).add(g.z.mul(0.09)).add(0.4), g.y.mul(0.07).add(0.37))).b)
    : T.smoothstep(0.55, 0.85, T.texture(t.ice, T.vec2(g.z.add(g.x.mul(0.4)).mul(0.9), g.y.mul(0.7).add(g.x.mul(0.2)))).a);
  const grain: Node = restAttribute ? streak.mul(0.44).add(facet.mul(0.2)).add(0.68) : streak.mul(0.7).add(facet.mul(0.34)).add(0.5);
  // the ice's own network of cracks: pale healed seams with deep blue beside them, so a face never reads as a pane of glass
  const seams: Node = restAttribute ? T.texture(t.ice, T.vec2(g.x.add(g.z.mul(0.6)).mul(0.37), g.y.mul(0.31).add(g.z.mul(0.19)))).g : T.float(0);
  let ice: Node = T.mix(base.mul(grain), col('#bfe2f4'), frosted.mul(0.35));
  // (faint: drawn bright, the seams read as a net painted over the block)
  if (restAttribute) {
    const bruise: Node = T.smoothstep(0.52, 0.78, T.texture(t.ice, T.vec2(g.x.mul(0.083).add(g.z.mul(0.11)), g.y.mul(0.12).add(0.61))).a);
    ice = T.mix(T.mix(ice, col('#0d3f6e'), bruise.mul(0.42)), col('#bfe2f6'), T.smoothstep(0.5, 0.82, seams).mul(0.24));
  }
  const albedo: Node = T.mix(ice, base.mul(facet.mul(0.16).add(0.9)), snow);
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.float(0.52), T.float(0.88), snow);
  m.metalnessNode = T.float(0);
  // (the standing buttress carries less of its own light than the loose blocks: it belongs to the cliff behind it)
  // (little light along the rim of a facet: with much of it the falling blocks read as hollow glass)
  m.emissiveNode = albedo.mul(fresnel(2.5).mul(0.07).add(0.16)).mul(restAttribute ? 0.85 : 1);
  return m;
}

// ───────────────────────────── the heaped water of a wake swell ─────────────────────────────

/**
 * Water heaped into a ramp (the icebreaker's bow wave and stern wake): the fjord's own dark rippled water, greener and thinner
 * toward the crest, with torn foam running down from the lip in tongues of no one length, clots of it riding up the face and
 * broken patches down the flanks. No ruled lines, no stripes and no cell pattern. The ribbon attribute uv = (metres across /
 * half width, 0 at the foot .. 1 at the lip); the foam slides at the registered wakeFoam rate.
 */
export function swellMaterial(time: { value: number }, scrollMps: number, name = 'frostmaw:swell'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  // (solid, but drawn straight after the water: seen by the water's own pass, its long shallow foot is ringed with a broad
  // ruled band of shore foam)
  m.transparent = true;
  m.depthWrite = true;
  const uv: Node = T.uv();
  const p: Node = T.positionWorld;
  const clock: Node = time as unknown as Node;
  const slide: Node = clock.mul(scrollMps / 11);
  const warp: Node = T.texture(t.foam, p.xz.div(37)).b;
  // bubbles lie in the water
  const bubbles: Node = T.texture(t.foam, T.vec2(p.x.div(6.5).add(warp.mul(0.5)), p.z.div(6.5).add(slide.mul(0.3)))).r;
  const fine: Node = T.texture(t.foam, T.vec2(p.x.div(2.6).sub(slide.mul(0.4)), p.z.div(2.6).add(warp))).r;
  const torn: Node = bubbles.mul(0.8).add(fine.mul(0.55));
  const side: Node = T.abs(uv.x);
  // the broken crest: how far down the face it has run differs all the way across, so the lip's foam has no back edge
  const long: Node = T.texture(t.foam, T.vec2(uv.x.mul(0.93).add(warp.mul(0.3)), 0.31)).b;
  const short: Node = T.texture(t.foam, T.vec2(uv.x.mul(2.7).add(slide.mul(0.04)), 0.77)).b;
  const from: Node = T.float(1.02).sub(long.mul(0.27)).sub(short.mul(0.14));
  const tongue: Node = T.smoothstep(from.sub(0.09), from.add(0.1), uv.y.add(fine.sub(0.4).mul(0.12)));
  const lace: Node = T.smoothstep(0.26, 0.76, torn.add(tongue.mul(0.4)).add(T.smoothstep(0.93, 1.0, uv.y).mul(0.62)).sub(0.2)).mul(tongue);
  // clots of foam carried up the face, and torn patches of it down the flanks
  const clot: Node = T.texture(t.foam, T.vec2(p.x.div(11.3).sub(slide.mul(0.07)), p.z.div(11.3).add(slide.mul(0.2)))).b;
  const flecks: Node = T.smoothstep(0.82, 1.2, bubbles.mul(0.75).add(clot.mul(0.62))).mul(T.smoothstep(0.18, 0.7, uv.y)).mul(0.68);
  const zone: Node = T.smoothstep(0.84, 1.12, side.add(warp.sub(0.5).mul(0.55))).mul(T.float(1).sub(T.smoothstep(1.45, 1.84, side)));
  const sides: Node = T.smoothstep(0.5, 0.98, torn.mul(0.65).add(clot.mul(0.78)).sub(0.1)).mul(zone).mul(T.smoothstep(0.02, 0.4, uv.y));
  // the water tearing white right at the lip says from far off where the wave breaks
  const brink: Node = T.smoothstep(0.95, 0.995, uv.y.add(short.sub(0.5).mul(0.03))).mul(T.smoothstep(0.1, 0.5, torn.add(long.mul(0.3))));
  const foam: Node = T.saturate(lace.add(sides).add(flecks.mul(T.float(1).sub(zone))).add(brink));
  let water: Node = T.mix(col('#082a4a'), col('#0f4f72'), T.smoothstep(0.1, 0.85, uv.y));
  water = T.mix(water, col('#1f8794'), T.smoothstep(0.7, 1.0, uv.y).mul(0.7));
  // broad soft patches where the heap is thinner and greener or deeper and darker (still, and of low contrast), so the
  // approach reads as heaving water and neither a slab nor a striped one
  const thin: Node = T.texture(t.snowN, p.xz.div(24)).b;
  water = T.mix(water, col('#2b7f9b'), T.smoothstep(0.52, 0.76, thin).mul(T.smoothstep(0.08, 0.6, uv.y)).mul(0.46));
  water = T.mix(water, col('#061f39'), T.smoothstep(0.52, 0.76, thin.oneMinus()).mul(0.4));
  // (close under the camera the foam thins and loses its own light: a few metres of it filled the whole view with white)
  const near: Node = T.float(1).sub(T.smoothstep(7.0, 24.0, T.length(T.cameraPosition.sub(p))));
  const lain: Node = foam.mul(T.float(1).sub(near.mul(0.5)));
  m.colorNode = T.mix(water, T.mix(col('#d4ecf8'), col('#8fb9d4'), near), lain);
  m.roughnessNode = T.mix(T.float(0.07), T.float(0.68), lain);
  m.metalnessNode = T.float(0);
  m.emissiveNode = T.mix(water.mul(0.2).add(col('#1c4a78').mul(fresnel(4).mul(0.45))), col('#9cc6de').mul(T.mix(0.3, 0.06, near)), lain);
  const r1: Node = T.texture(t.snowN, T.vec2(p.x.div(8.5), p.z.div(8.5).add(slide.mul(0.35)))).xy.mul(2).sub(1);
  const r2: Node = T.texture(t.snowN, T.vec2(p.x.div(3.1).add(slide.mul(0.5)), p.z.div(3.1))).xy.mul(2).sub(1);
  const r3: Node = T.texture(t.snowN, T.vec2(p.x.div(19).add(0.31), p.z.div(19).add(slide.mul(0.12)))).xy.mul(2).sub(1);
  m.normalNode = bentNormal(T.vec3(r1.x.add(r2.x.mul(0.6)).add(r3.x.mul(1.1)), 0, r1.y.add(r2.y.mul(0.6)).add(r3.y.mul(1.1))).mul(0.62));
  return m;
}

/** The curling foam of a wake swell's crest: churned white water, bluer in its hollows. uv = (along the crest, 0 lip .. 1 under). */
export function foamCurlMaterial(time: { value: number }, scrollMps: number, name = 'frostmaw:crestFoam'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  const uv: Node = T.uv();
  const clock: Node = time as unknown as Node;
  const churn: Node = T.texture(t.foam, T.vec2(uv.x.mul(0.9), uv.y.mul(0.75).sub(clock.mul(scrollMps / 14)))).r;
  const soft: Node = T.texture(t.foam, T.vec2(uv.x.mul(0.37).add(0.4), uv.y.mul(0.4).sub(clock.mul(scrollMps / 23)))).b;
  const white: Node = T.saturate(churn.mul(0.75).add(soft.mul(0.55)).sub(uv.y.mul(0.28)));
  // torn away toward its outer and under edge, so it never shows as a smooth plate with a ruled rim; and torn right away
  // close to the camera, which passes over this lip: nothing of it is drawn within 6 m, and it closes up again by 17 m
  const clear: Node = T.float(1).sub(T.smoothstep(6.0, 17.0, T.length(T.cameraPosition.sub(T.positionWorld))));
  m.opacityNode = T.step(0.5, churn.mul(0.8).add(soft.mul(0.7)).add(T.float(1).sub(uv.y.mul(1.55))).sub(clear.mul(2.6)));
  m.alphaTest = 0.5;
  const albedo: Node = T.mix(col('#3f89ac'), col('#eef8ff'), T.smoothstep(0.1, 0.72, white));
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.float(0.25), T.float(0.8), white);
  m.metalnessNode = T.float(0);
  m.emissiveNode = albedo.mul(0.3);
  m.normalNode = bentNormal(triSlope(t.snowN, 1.9, 1.9, 0.33).mul(0.85), true);
  return m;
}

// ───────────────────────────── falling water: drips and ragged sheets ─────────────────────────────

/**
 * Ragged falling water for the course's curtains: many narrow strands in one mesh, each a soft-edged strip of streaks that run
 * down. Attributes: uv.x across the strand 0..1, uv.y metres below its lip; aFall = (strength, seed). Strands thin out near
 * the camera, so a boat passing through never loses the route behind a white sheet.
 */
export function fallMaterial(time: { value: number }, name = 'frostmaw:drip'): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  const uv: Node = T.uv();
  const a: Node = T.attribute('aFall', 'vec2');
  const clock: Node = time as unknown as Node;
  const run: Node = uv.y.sub(clock.mul(9.5));
  const s1: Node = T.texture(t.snowN, T.vec2(uv.x.mul(0.45).add(a.y), run.div(13))).b;
  const s2: Node = T.texture(t.ice, T.vec2(uv.x.mul(0.31).add(a.y.mul(3.1)), run.div(23))).b;
  // clumps of water tumbling down it, which also fray its edges: without them it hangs as ruled strings
  const clump: Node = T.texture(t.foam, T.vec2(uv.x.mul(0.8).add(a.y.mul(1.7)), run.div(9.5))).b;
  const frayed: Node = uv.x.add(clump.sub(0.5).mul(0.42));
  const edge: Node = T.smoothstep(0.0, 0.34, frayed).mul(T.float(1).sub(T.smoothstep(0.66, 1.0, frayed)))
    .mul(T.smoothstep(0.0, 0.08, uv.x)).mul(T.float(1).sub(T.smoothstep(0.92, 1.0, uv.x)));
  const streak: Node = T.smoothstep(0.28, 0.86, s1.mul(0.4).add(s2.mul(0.35)).add(clump.mul(0.45)));
  const dist: Node = T.length(T.cameraPosition.sub(T.positionWorld));
  const near: Node = T.mix(0.1, 1.0, T.smoothstep(8.0, 42.0, dist));
  const top: Node = T.smoothstep(0.0, 0.7, uv.y);
  m.colorNode = T.mix(col('#7fb6d6'), col('#eaf8ff'), streak);
  m.opacityNode = T.saturate(edge.mul(streak.mul(0.74).add(0.24)).mul(a.x).mul(near).mul(top));
  return m;
}

/** Soft round foam on the water (uv centred: radius = length(uv)), gently turning. */
export function foamPadMaterial(time: { value: number }, name = 'frostmaw:foamPad'): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  const uv: Node = T.uv();
  const clock: Node = time as unknown as Node;
  const p: Node = T.positionWorld;
  // churned water: two drifting noises, never the ice's crack net (a foam patch must not read as a broken plate)
  const churn: Node = T.texture(t.snowN, T.vec2(p.x.div(5.2).add(clock.mul(0.04)), p.z.div(5.2).sub(clock.mul(0.03)))).b;
  const fizz: Node = T.texture(t.snowN, T.vec2(p.x.div(2.3).sub(clock.mul(0.06)), p.z.div(2.3).add(clock.mul(0.05)))).a;
  const r: Node = T.length(uv);
  const body: Node = T.float(1).sub(T.smoothstep(0.05, 0.98, r.add(churn.sub(0.5).mul(0.9))));
  const froth: Node = T.smoothstep(0.3, 0.8, churn.mul(0.6).add(fizz.sub(0.5).mul(0.9)).add(body.mul(0.38)));
  m.colorNode = T.vec3(0.82, 0.93, 1.0);
  // (gone inside the quad whatever the noise says, or a pad seen from close up ends in a straight edge; thin close under the
  // camera, where one pad covers a third of the screen)
  const near: Node = T.mix(0.35, 1.0, T.smoothstep(7.0, 19.0, T.length(T.cameraPosition.sub(p))));
  m.opacityNode = T.saturate(body.mul(froth.mul(0.8).add(0.18))).mul(T.float(1).sub(T.smoothstep(0.6, 0.98, r))).mul(0.62).mul(near);
  return m;
}

/**
 * The churned pool where a fall strikes (uv centred: radius = length(uv)): soft boils of white water welling up and drifting
 * apart, with no grain in it (seen close under a fall, a grainy disc reads as a patch of sand).
 */
export function poolFoamMaterial(time: { value: number }, name = 'frostmaw:poolFoam'): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  const uv: Node = T.uv();
  const clock: Node = time as unknown as Node;
  const p: Node = T.positionWorld;
  const boil: Node = T.texture(t.foam, T.vec2(p.x.div(5.6).add(clock.mul(0.05)), p.z.div(5.6).sub(clock.mul(0.035)))).b;
  const burst: Node = T.texture(t.foam, T.vec2(p.x.div(2.1).sub(clock.mul(0.1)), p.z.div(2.1).add(clock.mul(0.085)))).b;
  const lace: Node = T.texture(t.foam, T.vec2(p.x.div(2.9).add(boil.mul(0.4)), p.z.div(2.9).add(burst.mul(0.4)))).r;
  const r: Node = T.length(uv);
  // an outline torn far out of round, and the foam inside it a lace with dark water through its holes, closed only at the heart
  const torn: Node = r.add(boil.sub(0.5).mul(0.9)).add(burst.sub(0.5).mul(0.55));
  const body: Node = T.float(1).sub(T.smoothstep(0.0, 0.92, torn));
  const white: Node = T.saturate(burst.mul(0.6).add(lace.mul(0.55)).add(body.mul(0.45)).sub(0.36));
  const holed: Node = T.smoothstep(0.2, 0.52, white);
  m.colorNode = T.mix(T.vec3(0.42, 0.64, 0.82), T.vec3(0.74, 0.86, 0.95), white);
  // (thinner right under the camera, where a scrap of it a few metres long read as a solid white blot)
  const close: Node = T.mix(0.45, 1.0, T.smoothstep(12.0, 38.0, T.length(T.cameraPosition.sub(p))));
  m.opacityNode = T.saturate(body.mul(holed.mul(0.8).add(0.12)).add(body.mul(body).mul(0.3))).mul(T.float(1).sub(T.smoothstep(0.6, 0.98, r))).mul(0.7).mul(close);
  return m;
}

/**
 * The spray standing at the foot of a fall: rounded puffs, thickest through their middles and gone at their rims, with soft
 * clots of it rolling slowly upward inside them. Thin close to the camera, so it never veils the way ahead.
 */
export function billowMaterial(time: { value: number }, name = 'frostmaw:billow'): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  const p: Node = T.positionWorld;
  const clock: Node = time as unknown as Node;
  const rolling: Node = T.texture(t.foam, T.vec2(p.x.add(p.z.mul(0.6)).div(7.5), p.y.div(5.4).sub(clock.mul(0.09)))).b;
  const torn: Node = T.texture(t.foam, T.vec2(p.x.mul(0.6).sub(p.z).div(3.6).add(clock.mul(0.02)), p.y.div(2.8).sub(clock.mul(0.13)))).b;
  const facing: Node = T.abs(T.dot(T.normalView, T.positionViewDirection));
  const dist: Node = T.length(T.cameraPosition.sub(p));
  const near: Node = T.mix(0.05, 1.0, T.smoothstep(9.0, 44.0, dist));
  m.colorNode = T.mix(col('#a8cde6'), col('#eef8ff'), rolling);
  const sunk: Node = T.smoothstep(0.05, 0.9, T.attribute('aOver', 'float'));
  m.opacityNode = T.saturate(T.pow(facing, 2.6).mul(T.smoothstep(0.12, 0.88, rolling.mul(0.7).add(torn.mul(0.45)))).mul(0.92)).mul(near).mul(sunk);
  return m;
}

// ───────────────────────────── meltwater currents (boosters) ─────────────────────────────

/**
 * Height of the course's Gerstner swell at this vertex, m: the same eight waves the water and the physics ride (the water
 * shader's fine detail, a few centimetres, is left out). `scale` is the per-vertex swellScale() of the track there.
 */
function courseSwell(time: Node, scale: Node): Node {
  const waves = buildWaveSet(TRACK_BY_ID.frostmaw.waves);
  // (the water's own clock wraps every hour)
  const clock: Node = T.mod(time, 3600);
  const at = (xz: Node): Node => {
    let sum: Node = T.vec3(0, 0, 0);
    for (const w of waves) {
      const theta: Node = xz.x.mul(w.k * w.dirX).add(xz.y.mul(w.k * w.dirZ)).sub(clock.mul(w.omega)).add(w.phase);
      const drift: Node = T.sin(theta).mul(-w.steepness * w.amplitude);
      sum = sum.add(T.vec3(drift.mul(w.dirX), T.cos(theta).mul(w.amplitude), drift.mul(w.dirZ)));
    }
    return sum.mul(scale);
  };
  const here: Node = T.positionLocal.xz;
  // the particle that is drawn here rested a little way off: one step back toward it is plenty for swells this gentle
  const first: Node = at(here);
  return at(here.sub(first.xz)).y;
}

/**
 * Foaming meltwater lying on the booster stretches: wide soft ribbons of broken foam drawn out down the current, and a
 * faint sheet of arrowheads under them, both lifted by the course's swell in the vertex shader. Attributes: uv.x metres
 * along the current, uv.y across the strip 0..1; aInfo = (kind: 0 foam ribbon, 2 arrowhead sheet; end fade; swell scale).
 */
export function currentMaterial(
  time: { value: number }, period: number, scrollMps: number, contrast: number, sheetContrast: number, name = 'frostmaw:current',
): THREE.MeshBasicNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -3;
  const uv: Node = T.uv();
  const info: Node = T.attribute('aInfo', 'vec3'); // (kind, end fade, swell scale)
  const clock: Node = time as unknown as Node;
  m.positionNode = T.positionLocal.add(T.vec3(0, courseSwell(clock, info.z), 0));
  const p: Node = T.positionWorld;
  const run: Node = uv.x.sub(clock.mul(scrollMps));
  const side: Node = p.x.add(p.z).mul(0.041);
  const wave: Node = T.sin(run.mul((Math.PI * 2) / period)).mul(0.5).add(0.5);
  // (aKind 0) a ribbon of foam: soft shoulders torn ragged, clumps of bubbles and long striations drawn out downstream,
  // and broad holes that break it up; never a hard line anywhere
  const torn: Node = T.texture(t.foam, T.vec2(run.div(12), side.mul(2.3))).b.sub(0.5);
  const across: Node = uv.y.add(torn.mul(0.55));
  const profile: Node = T.smoothstep(0.04, 0.46, across).mul(T.float(1).sub(T.smoothstep(0.54, 0.96, across)))
    .mul(T.smoothstep(0.0, 0.16, uv.y)).mul(T.float(1).sub(T.smoothstep(0.84, 1.0, uv.y)));
  const clump: Node = T.texture(t.foam, T.vec2(run.div(12.5), uv.y.mul(0.8).add(side))).r;
  const fine: Node = T.texture(t.foam, T.vec2(run.div(4.6), uv.y.mul(1.6).add(side.mul(3.1)))).r;
  const drawn: Node = T.texture(t.foam, T.vec2(uv.y.mul(0.4).add(side.mul(1.3)), run.div(29))).g;
  const holes: Node = T.smoothstep(0.26, 0.66, T.texture(t.foam, T.vec2(run.div(23), uv.y.mul(0.55).add(side.mul(1.7)))).b);
  const foamy: Node = T.smoothstep(0.26, 0.92, clump.mul(0.62).add(fine.mul(0.42)).add(drawn.mul(0.26)));
  const ribbon: Node = T.saturate(
    profile.mul(info.y).mul(foamy.mul(holes.mul(0.72).add(0.28)).mul(0.95).add(0.18)).mul(T.mix(1 - contrast, 1, wave)),
  );
  // (aKind 2) the sheet under the ribbons: broad soft arrowheads, their points leading downstream, torn by the foam
  const off: Node = uv.y.mul(2).sub(1).abs();
  const head: Node = T.smoothstep(0.62, 1.0, T.sin(run.add(off.mul(13)).mul((Math.PI * 2) / period)).mul(0.5).add(0.5));
  const water: Node = T.texture(t.foam, T.vec2(run.div(8), uv.y.mul(1.7).add(side))).b;
  // an arrowhead is brighter than the gap beside it by sheetContrast in linear light, even over black water (the noise
  // `water` averages one); the steady part under it only lifts the whole stretch
  const tint = [0.3, 0.78, 0.92] as const;
  const luma = 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2];
  const ahead: Node = T.smoothstep(7, 22, T.length(T.cameraPosition.sub(p)));
  const sheet: Node = head.mul(sheetContrast / luma).add(0.07).mul(water.mul(1.5).add(0.25))
    .mul(T.float(1).sub(T.smoothstep(0.35, 1.0, off.add(torn.mul(0.5))))).mul(ahead);
  const isSheet: Node = T.step(1.5, info.x);
  m.colorNode = T.mix(T.mix(T.vec3(0.24, 0.56, 0.74), T.vec3(0.76, 0.9, 0.97), foamy), T.vec3(...tint), isSheet);
  m.opacityNode = T.mix(ribbon, T.saturate(sheet), isSheet);
  return m;
}

// ───────────────────────────── frosted gauntlet hazards ─────────────────────────────

/** Ice-crusted bodies for the gauntlet's drifting hazards: pale frost on top, a warm rim that breathes slowly. */
export function hazardFrostMaterial(time: { value: number }, base: string, name = 'frostmaw:hazard'): THREE.MeshStandardNodeMaterial {
  const t = frostTextures();
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = name;
  const n: Node = T.normalWorld;
  const grain: Node = tri(t.rock, 2.2, 2.2, 0.4);
  const frost: Node = T.smoothstep(0.25, 0.7, n.y.add(grain.b.sub(0.5)));
  const albedo: Node = T.mix(col(base).mul(grain.r.mul(0.6).add(0.7)), col(ICE_PAL.snow), frost);
  m.colorNode = albedo;
  m.roughnessNode = T.mix(T.float(0.6), T.float(0.85), frost);
  m.metalnessNode = T.float(0.1);
  const breath: Node = T.sin((time as unknown as Node).mul(Math.PI * 2 * 0.4)).mul(0.22).add(0.78);
  const view: Node = T.normalize(T.cameraPosition.sub(T.positionWorld));
  const rim: Node = T.pow(T.float(1).sub(T.saturate(T.dot(n, view))), 2);
  m.emissiveNode = col('#ffab36').mul(rim.mul(0.9).add(0.12)).mul(breath).add(albedo.mul(0.1));
  return m;
}
