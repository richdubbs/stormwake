/**
 * THE GROUND OF THE CITY. The shared terrain pass builds Kowloon's banks, retaining walls, street plateau and tunnel shells; drawn in
 * the plain poured concrete of the library they were the owner's "giant walls" in grey. This material replaces that concrete on this
 * course only (terrain style hook `surfaceMaterial`): the same triangles, painted with the course's own city atlas, in world space.
 *
 *   steep faces   a street front: buildings 9.6 m wide, each with its own facade layer, wall paint, floor lines and lit windows,
 *                 shops or shutters at the water line, party-wall pilasters, drain pipes, a service main and hung sign boards
 *   level ground  city blocks seen from above: roofs and decks in 13 m plots with dark lanes between them, parapet rims, a few
 *                 dim roof lights
 *   slopes        patched roof sheeting run down the slope, unlit and without lines
 *   undersides    dark deck plating
 *
 * `hall` (the metro hall's shell) swaps the street front for tiled station walls. `quay` (the harbour's rusted terrain banks) is
 * a sheet-piled wharf: interlocking piles, waling beams with bolt heads, tyre fenders, painted depth scales, bulkhead lamps and a
 * hazard band, with dark plating and lane lines on the level. Nothing varies with time: it cannot flicker.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, float, floor, fract, int, max, mix, mx_noise_float, normalWorldGeometry, positionWorld, sin, smoothstep, step, texture,
  uniformArray, vec2, vec3,
} from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import { L, TILE } from './atlas';
import { PAINTS, cityTextures, type PaintName } from './material';

/** Width of one painted building along a bank, m (four window bays of the tenement layers). */
export const SKIN_CELL_M = 9.6;
/** Side of one painted roof plot, m. */
export const SKIN_PLOT_M = 13;
/** A face is a street front while the up part of its normal is at most this, level ground from SKIN_LEVEL_NY, sheeted roof between. */
export const SKIN_WALL_NY = 0.34;
export const SKIN_LEVEL_NY = 0.955;

const WALL_LAYERS = [L.tenement, L.tenementB, L.tenement, L.tower, L.tenementB, L.curtain, L.shophouse, L.tenement];
const WALL_PAINTS: readonly PaintName[] = ['concrete', 'concreteWarm', 'teal', 'rose', 'cream', 'slate', 'brick', 'olive'];
const ROOF_PAINTS: readonly PaintName[] = ['wet', 'charcoal', 'asphalt', 'slate'];
const SIGN_PAINTS: readonly PaintName[] = ['neonCyan', 'neonPink', 'neonAmber', 'neonGreen'];

const colorsOf = (names: readonly PaintName[], slot: 0 | 1): THREE.Color[] => names.map((n) => {
  const c = new THREE.Color(PAINTS[n][slot]);
  return slot === 1 ? c.multiplyScalar(PAINTS[n][2]) : c;
});

export type SkinKind = 'city' | 'hall' | 'quay';

export function createGroundSkin(ctx: BuildContext, kind: SkinKind): THREE.MeshStandardNodeMaterial {
  const interior = kind === 'hall';
  const quay = kind === 'quay';
  const tex = cityTextures(ctx);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type N = any;
  const tiles: N = uniformArray(TILE.map(([w, h]) => new THREE.Vector2(w, h)), 'vec2');
  const wallLayers: N = uniformArray(WALL_LAYERS.map((v) => v as number), 'float');
  const wallPaint: N = uniformArray(colorsOf(WALL_PAINTS, 0), 'color');
  const roofPaint: N = uniformArray(colorsOf(ROOF_PAINTS, 0), 'color');
  const signLight: N = uniformArray(colorsOf(SIGN_PAINTS, 1), 'color');

  const P: N = positionWorld;
  const n: N = normalWorldGeometry;
  const h: N = (P.y as N).sub(attribute('aWaterY', 'float') as N);
  const rnd = (a: N, b: N, k: number): N => (fract as N)((sin as N)((a as N).mul(12.9898).add(b.mul(78.233)).add(k * 37.719)).mul(43758.5453));
  const layerAt = (t: THREE.DataArrayTexture, uvs: N, layer: N): N => (texture(t, uvs) as N).depth(layer);
  const tinted = (a: N, paint: N): N => a.rgb.mul(a.a.oneMinus().add(paint.mul(1.55).mul(a.a)));
  const box = (v: N, centre: number, half: number): N => (step as N)((abs as N)(v.sub(centre)), half);

  // ── steep faces: along the face is x or z, whichever the face runs with ──
  const ax: N = (step as N)((abs as N)(n.x), (abs as N)(n.z));
  const along: N = (mix as N)(P.z, P.x, ax);
  const across: N = (mix as N)(P.x, P.z, ax);
  const cell: N = (floor as N)(along.div(SKIN_CELL_M));
  const zone: N = (floor as N)(across.div(42));
  const h1: N = rnd(cell, zone, 1); const h2: N = rnd(cell, zone, 2); const h3: N = rnd(cell, zone, 3); const h4: N = rnd(cell, zone, 4);
  const li: N = interior ? int(L.stationTile) : int(wallLayers.element(int(h1.mul(7.999))));
  const uOff: N = (floor as N)(h3.mul(8)).mul(2.4);
  const vOff: N = interior ? float(0) : (floor as N)(h4.mul(4)).mul(0.8);
  const wu: N = along.add(uOff); const wv: N = (P.y as N).add(vOff);
  const uvWall: N = (vec2 as N)(wu, wv).div(tiles.element(li));
  const wa: N = layerAt(tex.albedo, uvWall, li);
  const we: N = layerAt(tex.light, uvWall, li);
  const paint: N = wallPaint.element(interior ? int(4) : int(h2.mul(7.999)));
  // every window bay of every building switches for itself, so that no two fronts show the same print
  const on: N = (step as N)(0.46, rnd((floor as N)(wu.div(2.4)), (floor as N)(wv.div(3.2)).add(cell.mul(3)), 5)).mul(0.85).add(0.15);
  // the ground floor stands in the flood: shutters, here and there a shop still lit
  const shop: N = interior ? float(0) : (step as N)(h, 4.2).mul((step as N)(-2, h));
  const si: N = int((mix as N)(float(L.shutter), float(L.shopfront), (step as N)(0.66, h4)));
  const uvShop: N = (vec2 as N)(along, h).div(tiles.element(si));
  const sa: N = layerAt(tex.albedo, uvShop, si);
  const se: N = layerAt(tex.light, uvShop, si);
  let wallAlbedo: N = (mix as N)(tinted(wa, paint), tinted(sa, paint), shop);
  let wallLight: N = (mix as N)(we.rgb.mul(on).mul(interior ? 0.85 : 1.45), se.rgb.mul(1.05), shop);
  if (quay) {
    // the sheet piles: a flange, a recess and the interlock between them, rust in most bays and old paint in some
    const pile: N = (fract as N)(along.div(1.1));
    const ci: N = int(L.corrugated);
    const sheet: N = layerAt(tex.albedo, (vec2 as N)(along, P.y).div(tiles.element(ci)), ci);
    const coat: N = (mix as N)((vec3 as N)(0.25, 0.1, 0.055), (vec3 as N)(0.1, 0.135, 0.18), (step as N)(0.68, h1));
    let steel: N = coat.mul(sheet.rgb.mul(0.9).add(0.55));
    steel = steel.mul((mix as N)(float(0.5), float(1.2), (step as N)(pile, 0.52)));
    steel = (mix as N)(steel, (vec3 as N)(0.4, 0.2, 0.1), box(pile, 0.035, 0.035));
    steel = (mix as N)(steel, (vec3 as N)(0.012, 0.012, 0.016), box(pile, 0.76, 0.035));
    // two waling beams with their bolt heads
    const walers: N = max(box(h, 1.75, 0.17), box(h, 4.55, 0.17));
    const bolts: N = max(box(h, 1.75, 0.065), box(h, 4.55, 0.065)).mul(box((fract as N)(along.div(0.55)), 0.5, 0.12));
    steel = (mix as N)(steel, (vec3 as N)(0.055, 0.07, 0.095), walers);
    steel = (mix as N)(steel, (vec3 as N)(0.3, 0.33, 0.38), bolts);
    steel = (mix as N)(steel, (vec3 as N)(0.28, 0.31, 0.36), box(h, 1.93, 0.022).add(box(h, 4.73, 0.022)).min(1));
    // a hazard band over the upper beam
    const hazard: N = box(h, 5.15, 0.2);
    steel = (mix as N)(steel, (mix as N)((vec3 as N)(0.62, 0.4, 0.02), (vec3 as N)(0.015, 0.015, 0.018), (step as N)(0.5, (fract as N)(along.add(h).mul(0.95)))), hazard);
    // tyre fenders slung at the water
    const tx: N = (fract as N)(along.div(5.4)).sub(0.5).mul(5.4);
    const radius: N = (vec2 as N)(tx, h.sub(0.95)).length();
    const tyre: N = (step as N)(radius, 0.76).mul((step as N)(0.34, radius));
    const chain: N = box(tx, 0, 0.035).mul((step as N)(1.7, h)).mul((step as N)(h, 4.4));
    steel = (mix as N)(steel, (vec3 as N)(0.3, 0.32, 0.36), chain);
    steel = (mix as N)(steel, (vec3 as N)(0.011, 0.012, 0.015), tyre);
    steel = (mix as N)(steel, (vec3 as N)(0.1, 0.11, 0.13), tyre.mul(box(radius, 0.62, 0.05)));
    // a painted depth scale now and then
    const du: N = (fract as N)(along.div(21.6)).mul(21.6);
    const scale: N = box(du, 2.7, 0.42).mul((step as N)(0.25, h)).mul((step as N)(h, 4.3));
    const ticks: N = scale.mul((step as N)((fract as N)(h.mul(2.5)), 0.4)).mul((step as N)((abs as N)(du.sub(2.7)), (mix as N)(float(0.2), float(0.42), (step as N)(0.8, (fract as N)(h)))));
    steel = (mix as N)(steel, (vec3 as N)(0.62, 0.66, 0.7), ticks);
    wallAlbedo = steel;
    // bulkhead lamps and the pool each throws down the piles
    const lu: N = (fract as N)(along.div(10.8)).sub(0.5).mul(10.8);
    const lamp: N = box(lu, 0, 0.22).mul(box(h, 3.15, 0.13));
    const pool: N = (smoothstep as N)(0.15, 2.6, (vec2 as N)(lu, h.sub(2.4).mul(0.8)).length()).oneMinus().mul((step as N)(h, 3.05));
    wallLight = (vec3 as N)(1.5, 0.85, 0.3).mul(lamp).add((vec3 as N)(1.0, 0.55, 0.2).mul(pool).mul(steel).mul(0.9)).add((vec3 as N)(0.62, 0.4, 0.02).mul(hazard).mul(steel.x).mul(0.5));
  }
  if (kind === 'city') {
    const fu: N = (fract as N)(along.div(SKIN_CELL_M)).mul(SKIN_CELL_M);
    // party walls: a dark recess with a pale edge between two buildings
    const joint: N = (step as N)(fu, 0.42);
    wallAlbedo = (mix as N)(wallAlbedo, (vec3 as N)(0.035, 0.042, 0.058), joint);
    wallAlbedo = (mix as N)(wallAlbedo, (vec3 as N)(0.34, 0.37, 0.42), box(fu, 0.5, 0.08));
    wallLight = wallLight.mul(joint.oneMinus());
    // a drain pipe down every other front, a service main along them all
    const pipe: N = box(fu, 3.9, 0.09).mul((step as N)(0.45, h1));
    const main: N = box(h, 4.38, 0.15);
    wallAlbedo = (mix as N)(wallAlbedo, (vec3 as N)(0.23, 0.1, 0.06), pipe);
    wallAlbedo = (mix as N)(wallAlbedo, (vec3 as N)(0.13, 0.16, 0.2), main);
    wallLight = wallLight.mul(max(pipe, main).oneMinus());
    // a standing sign board on about one front in four
    const tall: N = (floor as N)(rnd(cell, zone, 6).mul(3)).add(3);
    const board: N = (step as N)(0.74, rnd(cell, zone, 7)).mul(box(fu, 6.4, 0.72)).mul((step as N)(5.0, h)).mul((step as N)(h, tall.add(5.0)));
    const glyphs: N = board.mul(box(fu, 6.4, 0.56));
    const uvSign: N = (vec2 as N)((floor as N)(h2.mul(3.999)).add(fu.sub(5.84).div(1.12).clamp(0, 1)).mul(0.25), h.sub(5).div(TILE[L.signs]![1]));
    const ge: N = layerAt(tex.light, uvSign, int(L.signs));
    const neon: N = signLight.element(int(h4.mul(3.999)));
    wallAlbedo = (mix as N)(wallAlbedo, (vec3 as N)(0.03, 0.034, 0.05), board);
    wallLight = (mix as N)(wallLight, neon.mul(0.05), board);
    wallLight = (mix as N)(wallLight, ge.rgb.mul(neon).mul(0.8).add(neon.mul(0.03)), glyphs);
  }

  // ── level ground: plots of roofs and decks with lanes between them ──
  const bx: N = (floor as N)((P.x as N).div(SKIN_PLOT_M)); const bz: N = (floor as N)((P.z as N).div(SKIN_PLOT_M));
  const r5: N = rnd(bx, bz, 11); const r6: N = rnd(bx, bz, 13);
  const street: N = (step as N)(h, 2.6);
  const fi: N = int((mix as N)(float(L.roof), float(L.deck), max(street, (step as N)(0.62, r5))));
  const uvFlat: N = (P.xz as N).div(tiles.element(fi));
  const fa: N = layerAt(tex.albedo, uvFlat, fi);
  const fe: N = layerAt(tex.light, uvFlat, fi);
  const px: N = (fract as N)((P.x as N).div(SKIN_PLOT_M)).mul(SKIN_PLOT_M);
  const pz: N = (fract as N)((P.z as N).div(SKIN_PLOT_M)).mul(SKIN_PLOT_M);
  const lane: N = max((step as N)(px, 1.1), (step as N)(pz, 1.1)).mul(street.oneMinus());
  const rim: N = max(box(px, 1.35, 0.22), box(pz, 1.35, 0.22)).mul(lane.oneMinus()).mul(street.oneMinus());
  let flatAlbedo: N = tinted(fa, roofPaint.element(int(r6.mul(3.999))));
  flatAlbedo = (mix as N)(flatAlbedo, (vec3 as N)(0.016, 0.02, 0.03), lane);
  flatAlbedo = (mix as N)(flatAlbedo, (vec3 as N)(0.2, 0.23, 0.29), rim);
  const roofLight: N = (step as N)(0.87, r5).mul(box(px, 7.2, 1.5)).mul(box(pz, 7.2, 0.9)).mul(street.oneMinus());
  // a framed skylight: dim panes in a dark grid
  const panes: N = roofLight.mul((step as N)(0.16, (fract as N)(px.mul(1.15)))).mul((step as N)(0.16, (fract as N)(pz.mul(1.15))));
  flatAlbedo = (mix as N)(flatAlbedo, (vec3 as N)(0.02, 0.025, 0.035), roofLight);
  let flatLight: N = fe.rgb.mul(0.4).add((vec3 as N)(0.5, 0.34, 0.16).mul(panes).mul(0.42));

  if (quay) {
    // the wharf's level: dark plating, a worn yellow lane line and a steel kerb in every plot
    const di: N = int(L.deck);
    const plate: N = layerAt(tex.albedo, (P.xz as N).div(tiles.element(di)), di);
    flatAlbedo = plate.rgb.mul((vec3 as N)(0.2, 0.22, 0.27));
    flatAlbedo = (mix as N)(flatAlbedo, (vec3 as N)(0.46, 0.3, 0.03), box(px, 2.2, 0.14).mul((step as N)(0.3, (fract as N)((P.z as N).div(3.1)))));
    flatAlbedo = (mix as N)(flatAlbedo, (vec3 as N)(0.2, 0.22, 0.26), box(pz, 0.2, 0.2));
    flatLight = (vec3 as N)(0, 0, 0);
  }

  // ── together ──
  const steep: N = (step as N)((abs as N)(n.y), interior ? 0.72 : SKIN_WALL_NY);
  const under: N = (step as N)(n.y, -0.5);
  const ua: N = layerAt(tex.albedo, (P.xz as N).div(tiles.element(int(L.corrugated))), int(L.corrugated));
  let albedo: N = (mix as N)(flatAlbedo, wallAlbedo, steep);
  let light: N = (mix as N)(flatLight, wallLight, steep);
  if (!interior) {
    // a face between a wall and level ground (and not an underside): a pitched roof of old sheeting run down the slope. Lane lines
    // and window rows painted across it turned a slope into a crumpled sheet with stray road markings
    const slope: N = (step as N)(-0.5, n.y).mul(steep.oneMinus()).mul((step as N)(n.y, SKIN_LEVEL_NY));
    const ci: N = int(L.corrugated);
    const sheet: N = layerAt(tex.albedo, (vec2 as N)(along, P.y.mul(1.7)).div(tiles.element(ci)), ci);
    const patch: N = rnd((floor as N)(along.div(6.4)), (floor as N)(P.y.div(2.6)).add(zone.mul(7)), 17);
    const roofing: N = tinted(sheet, roofPaint.element(int(patch.mul(3.999)))).mul((mix as N)(float(0.55), float(0.9), patch));
    albedo = (mix as N)(albedo, roofing, slope);
    light = light.mul(slope.oneMinus());
  }
  albedo = (mix as N)(albedo, ua.rgb.mul(0.3), under);
  light = light.mul(under.oneMinus());
  const grime: N = (mx_noise_float((P as N).mul(0.073)) as N).mul(0.26).add(0.98);
  // the tide line: soaked and dark just over the water, nothing lit under it
  const tide: N = (smoothstep as N)(0.15, 1.5, h).oneMinus();
  const sunk: N = (step as N)(h, -0.2);
  albedo = albedo.mul(grime).mul(tide.mul(0.42).oneMinus());
  light = light.mul(sunk.oneMinus());

  const m = new THREE.MeshStandardNodeMaterial();
  m.name = `kowloon:ground:${kind}`;
  m.colorNode = albedo;
  // a little of its own colour, so no face of the bank is ever a black hole under the storm
  m.emissiveNode = light.add(albedo.mul(interior ? 0.09 : 0.05));
  m.roughnessNode = (mix as N)(float(0.46), float(0.16), tide);
  m.metalnessNode = float(0.03);
  return m;
}

const skins = new WeakMap<object, Map<SkinKind, THREE.MeshStandardNodeMaterial>>();

/** The course's ground skins: made once per runtime, disposed with it. */
export function groundSkin(ctx: BuildContext, kind: SkinKind): THREE.MeshStandardNodeMaterial {
  let map = skins.get(ctx.kit);
  if (!map) {
    const made = new Map<SkinKind, THREE.MeshStandardNodeMaterial>();
    map = made;
    skins.set(ctx.kit, made);
    ctx.addDynamic({ update() { /* nothing moves */ }, dispose() { for (const m of made.values()) m.dispose(); skins.delete(ctx.kit); } });
  }
  let m = map.get(kind);
  if (!m) { m = createGroundSkin(ctx, kind); map.set(kind, m); }
  return m;
}
