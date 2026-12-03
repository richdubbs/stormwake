/**
 * CALDERA ABYSS rock materials: one world-space triplanar shader with a few looks. Every large surface of the course is one of these,
 * so nothing is a flat single colour: broad colour beds tied to world height (strata), thin dark bedding planes, vertical column
 * joints with cross joints on the faces, a warped network of cracks, ash settled on the up faces, a wet tide line at the water,
 * glowing fissures low on some stretches of wall, the magma's warm bounce light on the wall feet and a faint cool sky light on one
 * side, so rock and water separate in the ember twilight.
 *
 * All of it is lit PBR (shadows, fog, light pool). Geometry carries the float attribute `aWaterY` (the local water height, -1000
 * where there is none): the terrain pass writes it, `GeoBuilder.build(true)` writes it for the course's own pieces.
 *
 * The glow swells on the registry's fissure swell (../flash.ts), never faster.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, clamp, cross as crossN, dFdx, dFdy, dot, float, floor, fract, fwidth, length, max, min, mix,
  normalWorldGeometry, normalize, positionWorld, pow, sign, sin, smoothstep, step, texture, vec2, vec3,
  oneMinus,
} from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import type { GeoBuilder } from '../../kit/GeoBuilder';
import { calderaFx, shared, swellNode } from '../fxKit';
import { SWELLS } from '../flash';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;
type V2 = THREE.Node<'vec2'>;

export type RockLook = 'basalt' | 'ash' | 'beach' | 'obsidian' | 'sulfur' | 'sinter' | 'volcano' | 'flow' | 'rubble';

interface Style {
  /** Strata palette, linear RGB: dark bed, middle bed, light / oxide bed. */
  low: readonly [number, number, number];
  mid: readonly [number, number, number];
  high: readonly [number, number, number];
  /** Metres per texture tile and the vertical column width (m). */
  tile: number;
  colW: number;
  /** 0..1 strengths. */
  columns: number;
  crack: number;
  seam: number;
  /** Up-facing dust colour and amount. */
  dust: readonly [number, number, number];
  dustAmt: number;
  /** Low glowing fissures, magma bounce on the wall foot. */
  glow: number;
  bounce: number;
  rough: number;
  relief: number;
}

const STYLES: Readonly<Record<RockLook, Style>> = {
  // dark columnar basalt: the walls, the arches, the columns, every boulder
  basalt: {
    low: [0.036, 0.032, 0.036], mid: [0.096, 0.081, 0.08], high: [0.215, 0.098, 0.052], tile: 12, colW: 1.7,
    columns: 1.0, crack: 0.6, seam: 0.34, dust: [0.12, 0.1, 0.094], dustAmt: 0.55, glow: 1.0, bounce: 1.0, rough: 0.84, relief: 1.05,
  },
  // the upper beds of the cliffs and the far land: ash tuff with iron-oxide layers
  ash: {
    low: [0.06, 0.045, 0.042], mid: [0.12, 0.092, 0.082], high: [0.21, 0.095, 0.05], tile: 17, colW: 3.4,
    columns: 0.45, crack: 0.42, seam: 0.48, dust: [0.128, 0.104, 0.096], dustAmt: 0.55, glow: 0.35, bounce: 0.8, rough: 0.92, relief: 0.8,
  },
  // black ash beach and seabed
  beach: {
    low: [0.05, 0.04, 0.038], mid: [0.092, 0.072, 0.062], high: [0.13, 0.095, 0.072], tile: 7, colW: 5,
    columns: 0, crack: 0.3, seam: 0.12, dust: [0.125, 0.104, 0.094], dustAmt: 0.5, glow: 0.22, bounce: 0.9, rough: 0.95, relief: 0.55,
  },
  // glassy black obsidian
  obsidian: {
    low: [0.006, 0.005, 0.008], mid: [0.018, 0.015, 0.024], high: [0.04, 0.026, 0.05], tile: 6, colW: 1.2,
    columns: 0.25, crack: 0.3, seam: 0.1, dust: [0.02, 0.018, 0.025], dustAmt: 0.2, glow: 0.55, bounce: 0.4, rough: 0.14, relief: 0.75,
  },
  // sulfur-crusted rock of the works
  sulfur: {
    low: [0.05, 0.042, 0.03], mid: [0.12, 0.095, 0.058], high: [0.22, 0.15, 0.05], tile: 8, colW: 1.9,
    columns: 0.55, crack: 0.65, seam: 0.4, dust: [0.2, 0.17, 0.08], dustAmt: 0.6, glow: 0.45, bounce: 0.8, rough: 0.8, relief: 1.0,
  },
  // wet pale sinter terraces round the geyser vents
  sinter: {
    low: [0.2, 0.13, 0.085], mid: [0.42, 0.34, 0.25], high: [0.55, 0.5, 0.43], tile: 5, colW: 1.1,
    columns: 0.1, crack: 0.35, seam: 0.75, dust: [0.56, 0.51, 0.44], dustAmt: 0.6, glow: 0.15, bounce: 0.7, rough: 0.42, relief: 0.6,
  },
  // fresh-broken rock of a fallen face (the rig route's rockfall): darker than the walls, close-bedded, no colonnade
  rubble: {
    low: [0.018, 0.016, 0.019], mid: [0.052, 0.043, 0.043], high: [0.13, 0.062, 0.038], tile: 7, colW: 1.2,
    columns: 0.12, crack: 0.5, seam: 0.62, dust: [0.088, 0.072, 0.064], dustAmt: 0.6, glow: 0.3, bounce: 0.6, rough: 0.9, relief: 0.95,
  },
  // the crust of a young flow (the ramps): no joints and no one repeating net of cracks, the ropes are cut into the geometry
  flow: {
    low: [0.014, 0.011, 0.013], mid: [0.05, 0.038, 0.037], high: [0.13, 0.056, 0.034], tile: 31, colW: 3,
    columns: 0, crack: 0.1, seam: 0.06, dust: [0.094, 0.072, 0.064], dustAmt: 0.5, glow: 0, bounce: 0.5, rough: 0.58, relief: 0.62,
  },
  // the far cones: broad beds, no joints at their distance
  volcano: {
    low: [0.017, 0.014, 0.017], mid: [0.044, 0.034, 0.036], high: [0.098, 0.047, 0.036], tile: 130, colW: 40,
    columns: 0.2, crack: 0.62, seam: 0.5, dust: [0.062, 0.05, 0.05], dustAmt: 0.55, glow: 0, bounce: 0, rough: 0.98, relief: 1.2,
  },
};

const col3 = (c: readonly [number, number, number]): V3 => vec3(c[0], c[1], c[2]) as unknown as V3;

/** Build one rock material (use `rockMaterial`, which memoises it per build). */
function createRock(ctx: BuildContext, look: RockLook): THREE.MeshStandardNodeMaterial {
  const fx = calderaFx(ctx);
  const tex = fx.tex();
  const S = STYLES[look];
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: S.rough });
  m.name = `caldera:rock:${look}`;
  const p = positionWorld;
  // Rock breaks in facets. Near the eye the shading follows the triangle that is drawn, not the smoothed vertex normals: across a
  // ledge or a gully the smoothed ones claim a steep face lies flat, and it took on the pale ash of a flat one (a ghostly sheet
  // hung down the cliff). Far off the smooth normals return, so the coarse far hills do not read as cut glass.
  const toEye = cameraPosition.sub(positionWorld);
  const derived = normalize(crossN(dFdx(positionWorld), dFdy(positionWorld))) as unknown as V3;
  const faceN = derived.mul(sign(dot(derived, toEye))) as unknown as V3;
  // (the cones keep their facets at any range: smoothed, their gullies melted into one plain slope)
  const smoothShare = look === 'volcano' ? float(0.3) : smoothstep(90, 480, length(toEye)).mul(0.7).add(0.3);
  const n = normalize(mix(faceN, normalWorldGeometry, smoothShare)).toVar('rockN') as unknown as V3;
  const scale = 1 / S.tile;
  const an = abs(n);
  const w0 = pow(an, vec3(6));
  const w = w0.div(w0.x.add(w0.y).add(w0.z).add(1e-4)).toVar('rockW');
  const uvX = vec2(p.z, p.y).mul(scale) as unknown as V2;
  const uvY = vec2(p.x, p.z).mul(scale) as unknown as V2;
  const uvZ = vec2(p.x, p.y).mul(scale) as unknown as V2;
  const t = texture(tex.rock, uvX).mul(w.x).add(texture(tex.rock, uvY).mul(w.y)).add(texture(tex.rock, uvZ).mul(w.z)).toVar('rockT');
  // two broad samples: tone beds tens of metres across, and the regions that glow
  const macro = texture(tex.rock, vec2(p.x.add(p.y.mul(0.31)), p.z.sub(p.y.mul(0.23))).mul(1 / (S.tile * 8.3))).r.toVar('rockMacro');
  const macro2 = texture(tex.rock, vec2(p.x, p.z.add(p.y.mul(0.4))).mul(1 / (S.tile * 3.7)).add(0.37)).r.toVar('rockMacro2');

  // ── the wall is not one net: patches of close colonnade, and patches of massive rock broken by far larger slanting fractures ──
  const patch = texture(tex.rock, vec2(p.x.add(p.z.mul(0.43)).add(p.y.mul(0.37)), p.y.mul(1.6).add(p.z.mul(0.31))).mul(1 / (S.tile * 13)).add(0.19)).r.toVar('rockPatch');
  const broad = smoothstep(0.42, 0.58, patch).toVar('rockBroad');
  // (the big fractures wander with the rock's own tone: followed as drawn they ran dead straight, like laid bars)
  const wander = vec2(t.r.sub(0.5), t.a.sub(0.5)).mul(0.075);
  const turn = (uv: V2): V2 => vec2(uv.x.mul(0.866).sub(uv.y.mul(0.5)), uv.x.mul(0.5).add(uv.y.mul(0.866))).mul(0.37).add(0.43).add(wander) as unknown as V2;
  const big = texture(tex.rock, turn(uvX)).mul(w.x).add(texture(tex.rock, turn(uvY)).mul(w.y)).add(texture(tex.rock, turn(uvZ)).mul(w.z)).toVar('rockBig');

  // ── strata: colour beds tied to world height, warped by the broad noise and stepped by faults ──
  const bedK = float(S.tile > 60 ? 0.12 : 1);
  const yw = p.y.add(macro.sub(0.5).mul(7)).add(floor(patch.mul(7)).mul(2.3)).add(t.r.sub(0.5).mul(1.1)).mul(bedK);
  const layer = clamp(sin(yw.mul(0.47)).mul(0.2).add(sin(yw.mul(1.29).add(1.7)).mul(0.17)).add(sin(yw.mul(0.19).add(4.2)).mul(0.3)).add(0.5), 0, 1);
  let beds = mix(col3(S.low), col3(S.mid), smoothstep(0.18, 0.55, layer)) as unknown as V3;
  beds = mix(beds, col3(S.high), smoothstep(0.7, 0.86, layer.add(macro2.sub(0.5).mul(0.3)))) as unknown as V3;
  // (far off the close beds ran together into fine ruled lines over the gentle hills: out there they merge into one tone)
  const farHill = smoothstep(150, 330, length(cameraPosition.sub(positionWorld))).toVar('rockFarHill');
  const bedded = look === 'basalt' || look === 'ash';
  if (bedded) beds = mix(beds, mix(col3(S.low), col3(S.mid), 0.72), farHill.mul(0.82)) as unknown as V3;
  const seam = smoothstep(0.945, 0.998, abs(sin(yw.mul(0.77).add(macro.mul(2.2))))).mul(bedded ? farHill.oneMinus() : float(1));

  // ── column joints and cross joints on the faces ──
  const wall = smoothstep(0.38, 0.72, an.y).oneMinus().toVar('rockWall');
  const sideX = step(an.z, an.x); // 1 where the face looks along x: the joints then run along z
  const along = mix(p.x, p.z, sideX);
  // columns of unlike widths that bend as they climb; they fade out where the rock is massive
  // (bent harder than this, the joints on the long low walls snaked like veins)
  // the face is a stack of flows, a few metres to each: every tier has columns of its own width, standing where they please, and
  // some are massive rock with hardly a joint (the same columns carried from the water to the crest read as one tiled sheet)
  const tierAt = yw.div(bedK).mul(0.215).add(macro2.mul(1.3)).add(sin(along.mul(0.043).add(macro.mul(5))).mul(0.45));
  const tier = floor(tierAt);
  const thash = fract(sin(tier.mul(47.31).add(3.1)).mul(2745.19));
  const thash2 = fract(sin(tier.mul(23.17).add(8.7)).mul(1593.57));
  const q = along.div(thash.mul(1.25).add(0.62).mul(S.colW)).add(thash2.mul(11.7)).add(t.r.mul(0.34)).add(macro.mul(1.15)).add(macro2.mul(1.6))
    .add(sin(p.y.mul(0.115).add(along.mul(0.027)).add(macro.mul(9))).mul(0.42));
  const ci = floor(q).add(tier.mul(17));
  const cf = fract(q);
  const jd = min(cf, cf.oneMinus());
  const colonnade = broad.oneMinus().mul(0.88).add(0.12).mul(smoothstep(0.16, 0.42, thash2).mul(0.8).add(0.2));
  // the parting between two tiers: a shadowed break that runs ragged, here wide and there closed
  const parting = smoothstep(0.0, 0.07, min(fract(tierAt), fract(tierAt).oneMinus())).oneMinus().mul(smoothstep(0.34, 0.62, t.a));
  const joint = smoothstep(0.015, 0.085, jd).oneMinus().mul(wall).mul(colonnade);
  const chash = fract(sin(ci.mul(91.7)).mul(4375.85));
  const chash2 = fract(sin(ci.mul(53.3).add(1.7)).mul(917.31));
  // cross joints on some columns only, each at its own spacing: never courses of brick
  const cj = fract(p.y.div(chash2.mul(S.colW * 3.4).add(S.colW * 1.4)).add(chash.mul(7.13)).add(t.r.mul(0.2)));
  const cross = smoothstep(0.008, 0.04, min(cj, cj.oneMinus())).oneMinus().mul(wall).mul(step(0.42, chash)).mul(colonnade);
  const colTone = mix(float(1), chash.mul(0.46).add(0.76), wall.mul(S.columns).mul(colonnade));

  // close up a second, finer layer: pitted grain and small facets, so a face a boat's length away is still rock and not leather
  const closeK = smoothstep(16, 75, length(toEye)).oneMinus();
  const uvD = mix(mix(uvZ, uvX, step(an.z, an.x)), uvY, step(0.62, an.y)) as unknown as V2;
  const fineT = texture(tex.rock, uvD.mul(5.3).add(0.21));
  const pit = fineT.r.sub(0.5).mul(0.7).add(fineT.a.sub(0.5).mul(0.55)).sub(fineT.g.mul(0.32));
  // the cracks come and go over tens of metres, so no wall is covered in one even net of them
  // (the close net of cracks shows in broken stretches: drawn whole, its even cells read as hide)
  const near = t.g.mul(smoothstep(0.3, 0.64, t.a).mul(0.8).add(0.12));
  const crackHere = mix(near, big.g, broad).mul(smoothstep(0.34, 0.66, macro2).mul(0.75).add(0.25));
  let albedo = beds.mul(t.r.mul(0.72).add(0.64)).mul(colTone)
    .mul(crackHere.mul(S.crack).oneMinus())
    .mul(joint.mul(0.62 * S.columns).oneMinus())
    .mul(cross.mul(0.42 * S.columns).oneMinus())
    .mul(seam.mul(wall).mul(S.seam).oneMinus())
    .mul(parting.mul(wall).mul(S.columns * 0.5).mul(farHill.oneMinus()).oneMinus())
    .mul(t.a.mul(0.34).add(0.83))
    .mul(pit.mul(closeK).mul(look === 'obsidian' ? 0.35 : 0.95).add(1)) as unknown as V3;
  const up = smoothstep(0.6, 0.93, n.y).toVar('rockUp');
  albedo = mix(albedo, col3(S.dust).mul(t.a.mul(0.55).add(0.72)).mul(t.g.mul(0.45).oneMinus()), up.mul(smoothstep(0.24, 0.62, macro2)).mul(S.dustAmt)) as unknown as V3;
  // the sky fill falls full on every ledge: without this the thin ledge tops read as pale concrete steps up a dark cliff
  if (look === 'basalt' || look === 'ash' || look === 'sulfur') albedo = albedo.mul(up.mul(0.34).oneMinus()) as unknown as V3;

  // ── the water: wet foot, a salt / ash tide line ──
  const waterY = attribute('aWaterY', 'float');
  const enabled = step(-999.0, waterY).toVar('rockEn');
  const h = p.y.sub(waterY).toVar('rockH');
  const wet = smoothstep(0.45, 1.8, h.add(t.r.sub(0.5).mul(1.1))).oneMinus().mul(enabled).toVar('rockWet');
  // (a crust that comes and goes and wanders up and down: an even band at one height ruled a pale line along every wall)
  const tide = smoothstep(0.02, 0.46, abs(h.sub(1.35).sub(macro2.sub(0.5).mul(1.5)).sub(t.r.sub(0.5).mul(0.7)))).oneMinus().mul(enabled)
    .mul(smoothstep(0.42, 0.66, t.r)).mul(smoothstep(0.4, 0.6, macro.add(t.r.sub(0.5).mul(0.3))));
  albedo = albedo.mul(wet.mul(0.42).oneMinus()) as unknown as V3;
  if (look !== 'obsidian') albedo = mix(albedo, albedo.mul(1.6).add(vec3(0.014, 0.011, 0.008)), tide.mul(0.38)) as unknown as V3;
  if (look === 'sulfur') {
    const crust = smoothstep(0.48, 0.66, macro2.add(t.r.mul(0.45)).sub(0.22));
    albedo = mix(albedo, vec3(0.46, 0.36, 0.028).mul(t.a.mul(0.9).add(0.45)), crust.mul(0.85)) as unknown as V3;
  }
  // far off the fine pattern averages away to smooth clay: ravines and scree fields tens of metres across take over
  const farK = smoothstep(110, 430, length(toEye));
  const ravine = texture(tex.rock, vec2(p.x.add(p.y.mul(0.9)), p.z.sub(p.y.mul(0.7))).mul(1 / 190).add(0.63));
  const scree = texture(tex.rock, vec2(p.x.sub(p.y.mul(0.4)), p.z.add(p.y.mul(0.55))).mul(1 / 67).add(0.11));
  albedo = albedo.mul(ravine.g.mul(0.6).add(scree.g.mul(0.32)).add(smoothstep(0.62, 0.34, scree.r).mul(0.28)).mul(farK).oneMinus().max(0.25)) as unknown as V3;
  // ── the far hills run with gullies: dark furrows down the slopes, pale scree spurs between them ──
  // (read off the broad tone map, which survives the mip chain at any distance; the thin crack mask averages away to nothing)
  const bend = macro2.sub(0.5).mul(0.42).add(macro.sub(0.5).mul(0.55));
  // (run along whichever way the slope lies, so a furrow always comes down it)
  const across = mix(p.x, p.z, step(abs(normalWorldGeometry.z), abs(normalWorldGeometry.x))).toVar('rockAcross');
  const down = vec2(across.mul(1 / 104).add(bend), p.y.mul(1 / 300).add(across.mul(1 / 2100))) as unknown as V2;
  const furrow = texture(tex.rock, down.add(0.43)).r.toVar('rockFurrow');
  if (bedded) {
    // great tonal fields (old flows, ash falls) over the furrows, so they never rule the hill evenly
    const field = texture(tex.rock, vec2(p.x.add(p.y.mul(1.4)), p.z.sub(p.y.mul(0.9))).mul(1 / 330).add(0.87)).r;
    const gullied = mix(float(0.46), float(1.42), smoothstep(0.4, 0.62, furrow)).mul(mix(float(0.62), float(1.3), smoothstep(0.38, 0.64, field)));
    albedo = albedo.mul(mix(float(1), gullied, farHill)) as unknown as V3;
  }
  m.colorNode = albedo;
  m.roughnessNode = mix(float(S.rough), float(look === 'obsidian' ? 0.16 : Math.min(0.5, S.rough)), wet);

  // ── light the rock makes itself: fissures, the magma's bounce, the cool sky ──
  const time = fx.time as unknown as F;
  const sw = swellNode(SWELLS.fissure, time, p.x.mul(0.047).add(p.z.mul(0.071)));
  const region = smoothstep(0.57, 0.7, macro2);
  const lowBand = smoothstep(1.2, 8.5, h).oneMinus().mul(enabled);
  // the glowing veins follow the great fractures: long connected seams, never a scatter of little strokes
  const lowCrack = smoothstep(0.66, 0.97, big.g).mul(region).mul(lowBand).mul(wall);
  const highCrack = smoothstep(0.88, 0.99, big.g).mul(smoothstep(0.72, 0.8, macro)).mul(wall).mul(0.5);
  // a fissure glows in broken runs that swell and die along it, hot only at their hearts: never one even bright line
  const broken = smoothstep(0.4, 0.68, t.r.add(fineT.r.sub(0.5).mul(0.32))).mul(0.95).add(0.12);
  const fissure = max(lowCrack, highCrack).mul(S.glow).mul(broken);
  let emissive = vec3(2.05, 0.4, 0.018).mul(fissure).add(vec3(1.0, 0.62, 0.09).mul(smoothstep(0.66, 1.05, fissure))).mul(sw) as unknown as V3;
  const foot = smoothstep(0, 11, h).oneMinus().mul(enabled).mul(up.mul(0.55).oneMinus());
  emissive = emissive.add(albedo.mul(vec3(0.62, 0.175, 0.04)).mul(foot).mul(S.bounce)) as unknown as V3;
  // a cool sky light from the north-east: one side of every rock reads blue-grey against the warm lava
  const sky = clamp(dot(n, normalize(vec3(0.55, 0.52, -0.65))), 0, 1);
  emissive = emissive.add(albedo.mul(vec3(0.1, 0.145, 0.29)).mul(sky.add(up.mul(0.35)))) as unknown as V3;
  if (look === 'obsidian') {
    // glassy glints: violet and orange sparks on the facet edges
    const glint = smoothstep(0.77, 0.9, t.a).mul(smoothstep(0.52, 0.72, t.r));
    emissive = emissive.add(mix(vec3(0.34, 0.07, 0.75), vec3(0.95, 0.31, 0.04), smoothstep(0.42, 0.58, macro)).mul(glint).mul(0.8)) as unknown as V3;
    // glass, not tarred timber: every facet takes its own tone from the way it faces, and one turned away from the eye catches
    // a cold violet or an ember sheen
    const facet = fract(n.x.mul(5.3).add(n.y.mul(2.9)).add(n.z.mul(4.1)));
    const graze = pow(oneMinus(abs(dot(n, normalize(toEye)))), float(2.6));
    const sheen = mix(vec3(0.07, 0.038, 0.19), vec3(0.14, 0.046, 0.018), smoothstep(0.38, 0.62, facet));
    // (broken by the flow banding in the glass: even across a broad facet it showed as a painted card)
    const flowAt = p.y.mul(1.35).add(p.x.add(p.z).mul(0.55)).add(facet.mul(19));
    const bands = sin(flowAt).mul(0.38).add(sin(flowAt.mul(2.7).add(p.x.mul(0.8))).mul(0.22)).add(0.68);
    emissive = emissive.add(sheen.mul(graze.mul(1.2).add(smoothstep(0.7, 0.95, facet).mul(0.16)).add(0.025)).mul(bands)) as unknown as V3;
  }
  if (look === 'basalt' || look === 'ash') {
    // The far hills are no blank brown slopes: threads of lava lie in their fractures, in patches a few hundred metres across.
    // They rise out of the dusk with distance (close by the walls have their own seams) and burn through the haze.
    // a thread follows one level line of a broad slow map, so it winds down the slope as one unbroken run (never a speckle: its
    // width is at least the map's own change across a pixel)
    const run = texture(tex.rock, vec2(across.mul(1 / 130).add(bend.mul(0.5)), p.y.mul(1 / 520).add(across.mul(1 / 3100))).add(0.16)).r;
    const wide = max(float(0.0075), fwidth(run).mul(1.2));
    const thread = smoothstep(wide.mul(0.5), wide.mul(1.9), abs(run.sub(0.47))).oneMinus().mul(float(0.0075).div(wide));
    const patchK = smoothstep(0.52, 0.64, texture(tex.rock, vec2(p.x.sub(p.z.mul(0.27)), p.z.add(p.y.mul(2))).mul(1 / 760).add(0.71)).r);
    const slope = smoothstep(0.99, 0.82, n.y).mul(0.7).add(0.3);
    // (it fades out down the slope: a rivulet that cools, not a wire laid over the hill)
    const fed = smoothstep(2, 46, p.y).mul(0.8).add(0.2);
    // (not on the crater's far wall: its rivers are built, each its own course (../farSlope.ts), and threads cut from one level
    // line beside them read as the same streak stamped three times)
    const built = smoothstep(150, 215, p.xz.sub(vec2(-330, 1395)).length());
    emissive = emissive.add(vec3(1.9, 0.4, 0.035).mul(thread).mul(patchK).mul(fed).mul(slope).mul(farHill).mul(built)
      .mul(swellNode(SWELLS.fissure, time, p.x.mul(0.011).add(p.z.mul(0.017))))) as unknown as V3;
  }
  if (look === 'volcano') {
    // threads of lava through the flanks, closest together under the crater
    const vein = texture(tex.rock, vec2(across.mul(1 / 150).add(bend.mul(0.35)), p.y.mul(1 / 700)).add(0.53)).r;
    const wide = max(float(0.006), fwidth(vein).mul(1.2));
    const thread = smoothstep(wide.mul(0.5), wide.mul(2), abs(vein.sub(0.5))).oneMinus().mul(float(0.006).div(wide).sqrt());
    const patchK = smoothstep(0.48, 0.66, texture(tex.rock, vec2(p.x.add(p.y), p.z.sub(p.y.mul(0.6))).mul(1 / 640).add(0.19)).r);
    const high = smoothstep(40, 330, p.y);
    emissive = emissive.add(vec3(1.35, 0.27, 0.024).mul(thread).mul(patchK.mul(0.85).add(high.mul(0.3)))
      .mul(swellNode(SWELLS.volcano, time, p.x.mul(0.004)))) as unknown as V3;
    // a low side light off the western afterglow picks out every rib and gully of the cones
    const key = clamp(dot(n, normalize(vec3(-0.82, 0.3, 0.49))), 0, 1);
    emissive = emissive.add(albedo.mul(vec3(1.35, 0.5, 0.3)).mul(key.mul(key)).mul(1.6)) as unknown as V3;
    // The cones stand toward the low sun, where the shared haze turns bright: under it they were pale paper pyramids against a
    // dark sky. They keep out of it and carry a haze of their own, a dim ember dusk that thickens toward their feet.
    m.fog = false;
    const low = smoothstep(260, 20, p.y);
    emissive = emissive.add(vec3(0.021, 0.0085, 0.01).add(vec3(0.034, 0.011, 0.006).mul(low))) as unknown as V3;
  }
  m.emissiveNode = emissive;

  // ── relief: the tiling normal map per plane, and the bevel of the columns ──
  const nm = (uv: V2): V2 => texture(tex.normal, uv).xy.mul(2).sub(1) as unknown as V2;
  const nx = nm(uvX);
  const ny = nm(uvY);
  const nz = nm(uvZ);
  // (the great fractures' own relief, its slope turned back out of the turned map)
  const nmBig = (uv: V2): V2 => { const v = nm(turn(uv)); return vec2(v.x.mul(0.866).add(v.y.mul(0.5)), v.y.mul(0.866).sub(v.x.mul(0.5))).mul(1.4) as unknown as V2; };
  const px = mix(nx, nmBig(uvX), broad);
  const py = mix(ny, nmBig(uvY), broad);
  const pz = mix(nz, nmBig(uvZ), broad);
  let off = vec3(0, px.y, px.x).mul(w.x).add(vec3(py.x, 0, py.y).mul(w.y)).add(vec3(pz.x, pz.y, 0).mul(w.z)).mul(S.relief) as unknown as V3;
  const tangentAxis = mix(vec3(1, 0, 0), vec3(0, 0, 1), sideX);
  const bevel = smoothstep(0.24, 0.5, abs(cf.sub(0.5))).mul(cf.sub(0.5).sign()).mul(wall).mul(S.columns * 0.75).mul(colonnade);
  off = off.add(tangentAxis.mul(bevel)) as unknown as V3;
  const fineN = texture(tex.normal, uvD.mul(4.1).add(0.57)).xy.mul(2).sub(1).mul(closeK).mul(look === 'obsidian' ? 0.2 : 0.62);
  off = off.add(mix(mix(vec3(fineN.x, fineN.y, 0), vec3(0, fineN.y, fineN.x), step(an.z, an.x)), vec3(fineN.x, 0, fineN.y), step(0.62, an.y))) as unknown as V3;
  const worldNormal = normalize(n.add(off));
  m.normalNode = (worldNormal as unknown as { transformNormalByViewMatrix(v: unknown): V3 }).transformNormalByViewMatrix(cameraViewMatrix) as unknown as THREE.Node<'vec3'>;
  const ao = texture(tex.normal, uvX).b.mul(w.x).add(texture(tex.normal, uvY).b.mul(w.y)).add(texture(tex.normal, uvZ).b.mul(w.z));
  m.aoNode = ao;
  return m;
}

/** The shared rock material of a look (one per build). */
export function rockMaterial(ctx: BuildContext, look: RockLook): THREE.MeshStandardNodeMaterial {
  const fx = calderaFx(ctx);
  return shared(fx, `rock:${look}`, () => createRock(ctx, look));
}

/** Looks that stand in the terrain's own kinds (installed by `installTerrainLooks`), so their props share the terrain's chunks. */
const KIND_OF: Partial<Record<RockLook, 'rock' | 'mossRock' | 'sand'>> = { basalt: 'rock', ash: 'mossRock', beach: 'sand' };

/** Where the minor looks go on the lower presets. */
const LEAN_KIND: Partial<Record<RockLook, 'rock' | 'mossRock' | 'sand'>> = { obsidian: 'rock', sulfur: 'sand', sinter: 'mossRock', flow: 'rock' };

/** Mean albedo of each overridden kind (sRGB hex): the colours of the far-field level of detail. */
export const FAR_ALBEDO = { rock: '#4a3f3d', mossRock: '#62504a', sand: '#4d423d' } as const;

/**
 * Swap the terrain's rock, upper rock and sand for the course's own looks (every terrain, tunnel shell, floor and backdrop ribbon of
 * THIS build). Safe to call more than once.
 */
export function installTerrainLooks(ctx: BuildContext): void {
  ctx.kit.setTerrainMaterial('rock', rockMaterial(ctx, 'basalt'), FAR_ALBEDO.rock);
  ctx.kit.setTerrainMaterial('mossRock', rockMaterial(ctx, 'ash'), FAR_ALBEDO.mossRock);
  ctx.kit.setTerrainMaterial('sand', rockMaterial(ctx, 'beach'), FAR_ALBEDO.sand);
}

/** The course's own objects cast shadows on the two top presets only (objects have no shadow distance; the shadow pass pays for each). */
export const objectShadows = (ctx: BuildContext): boolean => ctx.quality === 'ultra' || ctx.quality === 'high';

/**
 * The static builder for rock of `look` at world (x, z), standing in water at height `waterY` (-1000: none). Set per call: the builder
 * is shared, so add the geometry before asking for another.
 */
export function rock(ctx: BuildContext, look: RockLook, x: number, z: number, waterY = -1000, cast = true): GeoBuilder {
  // the two lower presets draw the three minor looks in the terrain's own rock, which saves a chunked set of draws for each
  const lean = ctx.quality === 'medium' || ctx.quality === 'low';
  const kind = KIND_OF[look] ?? (lean ? LEAN_KIND[look] : undefined);
  const b = kind
    ? ctx.kit.terrain(kind, x, z, cast && ctx.q.castShadow)
    : ctx.kit.customTerrain(rockMaterial(ctx, look), x, z, cast && objectShadows(ctx));
  b.waterY = waterY;
  return b;
}
