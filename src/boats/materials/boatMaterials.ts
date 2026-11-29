/**
 * TSL materials for the boats. ONE shared material per (group[, livery texture]); everything that
 * differs between instances (morph, wetness, fuel, colours, rig matrices) is a PER-OBJECT uniform fed by
 * `mesh.userData.bv` (a BoatShaderState) through `onObjectUpdate`, so a 12-boat grid shares pipelines.
 *
 * Vertex attributes (see kit/craftBuilder.ts): aPart (rig part id), aCode (sub-material), aAux (vec2),
 * plume only: aCenter / aOrigin.
 */
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { MAX_PARTS } from '../kit/rig';
import { EmissiveCode, LED_SEGMENTS, PlumeCode, TrimCode } from '../kit/codes';
import {
  ATLAS_PORT_Y0, ATLAS_SIDE_H, ATLAS_STBD_Y0, ATLAS_TOP_H, ATLAS_TOP_Y0, LIVERY_Y_BOTTOM, LIVERY_Y_TOP,
} from './liveryAtlas';

// TSL node typing is deliberately loose here: the graph builders are dense and the library's generic node
// types fight them. Everything below is `any`-typed node algebra; the per-object state is strictly typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T: any = TSL;
const {
  abs, attribute, clamp, cos, dot, float, floor, fract, hash, max, mix, mx_noise_float,
  normalGeometry, normalize, oneMinus, positionGeometry, positionView, pow, select, sin,
  smoothstep, step, texture, transformNormalToView, uniform, uniformArray, uv, vec2, vec3, vec4,
  viewportSharedTexture, screenUV, mx_noise_vec3,
} = T;

/** Per-instance shader state; one object per boat visual, shared by all of its meshes. */
export interface BoatShaderState {
  time: number;
  morph: number;
  /** 0..1 conduit / intake energy (morph ramp, held up by overdrive). */
  energy: number;
  /** 0..1 plume intensity. */
  plume: number;
  /** 0..1.2 plume length factor. */
  plumeLen: number;
  fuel01: number;
  wetness: number;
  throttle: number;
  speed01: number;
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  glow: THREE.Color;
  metalness: number;
  roughness: number;
  flake: number;
  iridescence: number;
  /** Atlas extents: x = length, y = half width. */
  ext: THREE.Vector2;
  /** The Rig's matrices (live array, uploaded per object per frame). */
  rig: THREE.Matrix4[];
}

export function createShaderState(rig: THREE.Matrix4[]): BoatShaderState {
  return {
    time: 0, morph: 0, energy: 0, plume: 0, plumeLen: 0, fuel01: 1, wetness: 0, throttle: 0, speed01: 0,
    primary: new THREE.Color(1, 1, 1), secondary: new THREE.Color(0.5, 0.5, 0.5),
    accent: new THREE.Color(1, 0.8, 0.2), glow: new THREE.Color(0, 0.9, 1),
    metalness: 0.45, roughness: 0.28, flake: 0.35, iridescence: 0,
    ext: new THREE.Vector2(8, 1.3), rig,
  };
}

const bvOf = (object: THREE.Object3D): BoatShaderState => object.userData.bv as BoatShaderState;

function objFloat(read: (b: BoatShaderState) => number, init = 0): N {
  return uniform(init).onObjectUpdate(({ object }: { object: THREE.Object3D }) => read(bvOf(object)));
}
function objColor(read: (b: BoatShaderState) => THREE.Color): N {
  return uniform(new THREE.Color(1, 1, 1)).onObjectUpdate(({ object }: { object: THREE.Object3D }) => read(bvOf(object)));
}

interface CommonNodes {
  time: N; morph: N; energy: N; plume: N; plumeLen: N; fuel01: N; wetness: N; throttle: N; speed01: N;
  primary: N; secondary: N; accent: N; glow: N; helmet: N; metalness: N; roughness: N; flake: N; iridescence: N; ext: N;
  rigPos: (p: N) => N;
  rigNormalView: () => N;
  code: N;
}

function commonNodes(): CommonNodes {
  const mats: THREE.Matrix4[] = Array.from({ length: MAX_PARTS }, () => new THREE.Matrix4());
  const arr = uniformArray(mats, 'mat4');
  // `this` is the node (UniformArrayNode.onUpdate binds it): swap in the object's live matrices.
  arr.onObjectUpdate(function (this: N, { object }: { object: THREE.Object3D }) { this.array = bvOf(object).rig; });
  const M = arr.element(attribute('aPart', 'float').toInt());
  const rigPos = (p: N): N => M.mul(vec4(p, 1.0)).xyz;
  const rigNormalView = (): N => transformNormalToView(M.mul(vec4(normalGeometry, 0.0)).xyz).toVarying('v_boatNormalView').normalize();
  const accentN = objColor((b) => b.accent);
  const secondaryN = objColor((b) => b.secondary);
  const lum = (col: N): N => dot(col, vec3(0.2126, 0.7152, 0.0722));
  // readable helmet: accent if bright enough, else secondary, else off-white (dark liveries gave black-on-black pilots)
  const helmetN = select(lum(accentN).greaterThan(0.12), accentN, select(lum(secondaryN).greaterThan(0.12), secondaryN, vec3(0.9, 0.9, 0.92)));
  return {
    time: objFloat((b) => b.time), morph: objFloat((b) => b.morph), energy: objFloat((b) => b.energy),
    plume: objFloat((b) => b.plume), plumeLen: objFloat((b) => b.plumeLen), fuel01: objFloat((b) => b.fuel01, 1),
    wetness: objFloat((b) => b.wetness), throttle: objFloat((b) => b.throttle), speed01: objFloat((b) => b.speed01),
    primary: objColor((b) => b.primary), secondary: secondaryN,
    accent: accentN, glow: objColor((b) => b.glow), helmet: helmetN,
    metalness: objFloat((b) => b.metalness), roughness: objFloat((b) => b.roughness),
    flake: objFloat((b) => b.flake), iridescence: objFloat((b) => b.iridescence),
    ext: uniform(new THREE.Vector2(8, 1.3)).onObjectUpdate(({ object }: { object: THREE.Object3D }) => bvOf(object).ext),
    rigPos, rigNormalView,
    code: attribute('aCode', 'float').round(),
  };
}

/**
 * Hue-preserving soft knee: above `knee` the brightest channel is compressed by `slope` while the channel RATIOS stay
 * fixed. ACES sends any channel above ~3 to white, so un-compressed HDR emissives (lime, crimson, amber at 3-6x) lost
 * their colour; this keeps them coloured and still far above the bloom threshold.
 */
function hueKnee(col: N, knee: number, slope: number): N {
  const peak = max(max(col.x, col.y), col.z);
  const k = float(knee);
  const compressed = select(peak.greaterThan(k), k.add(peak.sub(k).mul(slope)), peak);
  return col.mul(compressed.div(max(peak, 0.0001)));
}

/** Distance (m) from the camera to the fragment. */
const viewDistance = (): N => positionView.z.negate();

// ───────────────────────────── paint ─────────────────────────────

/** Project the rest-pose position onto the livery atlas (the GPU twin of liveryAtlas.atlasUV). */
function liverySample(tex: THREE.Texture, ext: N, plain: N): N {
  const L = ext.x;
  const hw = ext.y;
  const p = positionGeometry;
  const n = normalGeometry;
  const f = p.z.add(L.mul(0.5)).div(L); // 0 bow .. 1 stern
  const isStbd = step(0.0, p.x);
  const inset = 0.0025;
  const topV = float(ATLAS_TOP_Y0).add(float(ATLAS_TOP_H).mul(clamp(p.x.add(hw).div(hw.mul(2.0)), 0.0, 1.0)));
  const sideV0 = clamp(float(LIVERY_Y_TOP).sub(p.y).div(float(LIVERY_Y_TOP - LIVERY_Y_BOTTOM)), 0.0, 1.0);
  const sideV = mix(float(ATLAS_PORT_Y0), float(ATLAS_STBD_Y0), isStbd).add(float(ATLAS_SIDE_H).mul(sideV0));
  const uSide = mix(f, oneMinus(f), isStbd);
  const topUV = vec2(clamp(f, 0.0, 1.0), oneMinus(clamp(topV, ATLAS_TOP_Y0 + inset, ATLAS_TOP_Y0 + ATLAS_TOP_H - inset)));
  const sideUV = vec2(clamp(uSide, 0.0, 1.0), oneMinus(sideV));
  const topCol = texture(tex, topUV).rgb;
  const sideCol = texture(tex, sideUV).rgb;
  const wTop = smoothstep(0.45, 0.8, n.y);
  const wEnd = smoothstep(0.55, 0.85, abs(n.z)); // transom / stem faces: the side projection would smear
  return mix(mix(sideCol, topCol, wTop), plain, wEnd);
}

/** Cheap per-cell random vec3 in [0,1) from a position (metallic flake). */
function cellRand3(p: N): N {
  const c = floor(p).add(1000.0);
  const h = c.x.mul(127.1).add(c.y.mul(311.7)).add(c.z.mul(74.7));
  return vec3(hash(h), hash(h.add(19.19)), hash(h.add(71.13)));
}

export function createPaintMaterial(tex: THREE.Texture): THREE.MeshPhysicalNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshPhysicalNodeMaterial();
  const world = c.rigPos(positionGeometry);
  m.positionNode = world;
  m.castShadowPositionNode = world;
  const nView = c.rigNormalView();
  const dist = viewDistance();
  const flakeFade = oneMinus(smoothstep(4.0, 20.0, dist));

  const flakeRand = cellRand3(positionGeometry.mul(260.0)).sub(0.5);
  const flakeN = normalize(nView.add(flakeRand.mul(c.flake.mul(0.1).mul(flakeFade))));
  m.normalNode = flakeN;
  m.clearcoatNormalNode = nView;

  const tex3 = liverySample(tex, c.ext, c.primary);
  const code = c.code;
  let col: N = select(code.lessThan(0.5), tex3,
    select(code.lessThan(1.5), c.primary,
      select(code.lessThan(2.5), c.secondary,
        select(code.lessThan(3.5), c.accent, select(code.lessThan(4.5), c.glow, c.helmet)))));
  col = col.mul(mix(float(1.0), float(0.8), c.wetness));
  m.colorNode = col;
  m.metalnessNode = c.metalness;
  m.roughnessNode = mix(c.roughness, c.roughness.mul(0.6), c.wetness);
  m.clearcoatNode = float(1.0);
  // wetness 1 (drenched) -> 0.03, dry -> 0.14
  m.clearcoatRoughnessNode = mix(float(0.14), float(0.03), c.wetness);
  m.iridescenceNode = c.iridescence.mul(0.55); // subtle pearl / gold shift, not an oil-slick rainbow
  m.iridescenceIORNode = float(1.35);
  const thickPhase = positionGeometry.x.mul(1.7).add(positionGeometry.z.mul(0.9)).add(positionGeometry.y.mul(2.3));
  m.iridescenceThicknessNode = mix(float(250.0), float(430.0), sin(thickPhase).mul(0.5).add(0.5));
  m.sheenNode = vec3(0.06, 0.06, 0.07);
  m.sheenRoughnessNode = float(0.5);
  return m;
}

// ───────────────────────────── trim ─────────────────────────────

export function createTrimMaterial(): THREE.MeshPhysicalNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshPhysicalNodeMaterial();
  const world = c.rigPos(positionGeometry);
  m.positionNode = world;
  m.castShadowPositionNode = world;
  const nView = c.rigNormalView();
  m.normalNode = nView;
  m.clearcoatNormalNode = nView;

  const code = c.code;
  const dist = viewDistance();
  const near = oneMinus(smoothstep(2.0, 9.0, dist));

  // Dominant-axis planar coords for pattern work (twill, brushing, hazard chevrons).
  const an = abs(normalGeometry);
  const p = positionGeometry;
  const useY = step(an.x, an.y).mul(step(an.z, an.y));
  const useX = oneMinus(useY).mul(step(an.z, an.x));
  const a = select(useY.greaterThan(0.5), p.x, select(useX.greaterThan(0.5), p.z, p.x));
  const b = select(useY.greaterThan(0.5), p.z, p.y);

  // twill carbon: 2/2 diagonal weave, 5.5 mm tow pitch
  const S = 180.0;
  const ci = floor(a.mul(S));
  const cj = floor(b.mul(S));
  const fa = fract(a.mul(S));
  const fb = fract(b.mul(S));
  const tw = fract(ci.sub(cj).mul(0.25)); // 0, .25, .5, .75
  const over = step(tw, 0.49); // 2 over, 2 under
  const tow = mix(fb, fa, over); // direction of the tow on top
  const sheen = sin(tow.mul(3.14159));
  const carbonBase = mix(float(0.012), float(0.05), over.mul(0.6).add(sheen.mul(0.4)));
  const carbonFlat = float(0.026);
  const carbon = vec3(mix(carbonFlat, carbonBase, near));

  // brushed titanium: long streaks
  const streak = mx_noise_float(vec3(a.mul(2.5), b.mul(520.0), float(1.7)));
  const titanRough = float(0.3).add(streak.mul(0.12));
  const titan = vec3(0.56, 0.54, 0.52).mul(float(1.0).add(streak.mul(0.12)));

  // hazard chevrons
  const hz = step(0.5, fract(a.add(b).mul(7.0)));
  const hazard = mix(vec3(0.02, 0.02, 0.02), vec3(0.95, 0.68, 0.04), hz);

  const gunmetal = vec3(0.16, 0.17, 0.19);

  // colour
  let albedo: N = carbon;
  albedo = select(code.equal(TrimCode.TITANIUM), titan, albedo);
  albedo = select(code.equal(TrimCode.CHROME), vec3(0.96, 0.97, 1.0), albedo);
  albedo = select(code.equal(TrimCode.MATTE), vec3(0.018, 0.018, 0.022), albedo);
  albedo = select(code.equal(TrimCode.GOLD), vec3(1.0, 0.78, 0.34), albedo);
  // race suit: dark but tinted by the livery's secondary colour so the pilot reads against the seat
  albedo = select(code.equal(TrimCode.SUIT), mix(vec3(0.045, 0.05, 0.065), c.secondary.mul(0.55), 0.6), albedo);
  albedo = select(code.equal(TrimCode.HELMET), c.helmet, albedo);
  albedo = select(code.equal(TrimCode.HAZARD), hazard, albedo);
  albedo = select(code.equal(TrimCode.GUNMETAL), gunmetal, albedo);
  albedo = select(code.equal(TrimCode.VISOR), vec3(0.005, 0.006, 0.008), albedo);
  albedo = select(code.equal(TrimCode.WARM_STEEL), vec3(0.3, 0.14, 0.07), albedo);
  m.colorNode = albedo;

  let metal: N = float(0.0);
  metal = select(code.equal(TrimCode.TITANIUM), float(1.0), metal);
  metal = select(code.equal(TrimCode.CHROME), float(1.0), metal);
  metal = select(code.equal(TrimCode.MATTE), float(0.15), metal);
  metal = select(code.equal(TrimCode.GOLD), float(1.0), metal);
  metal = select(code.equal(TrimCode.HELMET), float(0.35), metal);
  metal = select(code.equal(TrimCode.HAZARD), float(0.3), metal);
  metal = select(code.equal(TrimCode.GUNMETAL), float(0.85), metal);
  metal = select(code.equal(TrimCode.VISOR), float(1.0), metal);
  metal = select(code.equal(TrimCode.WARM_STEEL), float(0.9), metal);
  m.metalnessNode = metal;

  let rough: N = float(0.32); // carbon under lacquer
  rough = select(code.equal(TrimCode.TITANIUM), titanRough, rough);
  rough = select(code.equal(TrimCode.CHROME), float(0.03), rough);
  rough = select(code.equal(TrimCode.MATTE), float(0.62), rough);
  rough = select(code.equal(TrimCode.GOLD), float(0.22), rough);
  rough = select(code.equal(TrimCode.SUIT), float(0.85), rough);
  rough = select(code.equal(TrimCode.HELMET), float(0.22), rough);
  rough = select(code.equal(TrimCode.HAZARD), float(0.5), rough);
  rough = select(code.equal(TrimCode.GUNMETAL), float(0.4), rough);
  rough = select(code.equal(TrimCode.VISOR), float(0.04), rough);
  rough = select(code.equal(TrimCode.WARM_STEEL), float(0.45), rough);
  m.roughnessNode = mix(rough, rough.mul(0.7), c.wetness);

  // lacquer on carbon + helmet + hazard, none on bare metals
  let coat: N = float(0.0);
  coat = select(code.equal(TrimCode.CARBON), float(1.0), coat);
  coat = select(code.equal(TrimCode.HELMET), float(1.0), coat);
  coat = select(code.equal(TrimCode.HAZARD), float(0.6), coat);
  m.clearcoatNode = coat;
  m.clearcoatRoughnessNode = mix(float(0.12), float(0.04), c.wetness);
  return m;
}

// ───────────────────────────── glass ─────────────────────────────

export function createGlassMaterial(): THREE.MeshPhysicalNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshPhysicalNodeMaterial();
  const world = c.rigPos(positionGeometry);
  m.positionNode = world;
  m.castShadowPositionNode = world;
  const nView = c.rigNormalView();
  m.normalNode = nView;
  m.clearcoatNormalNode = nView;
  m.transparent = true;
  m.depthWrite = false;
  const viewDir = normalize(positionView.negate());
  const ndv = abs(dot(nView, viewDir));
  const fres = pow(oneMinus(ndv), 3.0);
  m.colorNode = vec3(0.012, 0.016, 0.022);
  m.metalnessNode = float(0.0);
  m.roughnessNode = float(0.035);
  m.iorNode = float(1.52);
  m.opacityNode = clamp(float(0.66).add(fres.mul(0.3)), 0.0, 0.97);
  m.emissiveNode = c.glow.mul(fres.mul(0.22).mul(c.energy.mul(1.5).add(0.2)));
  m.clearcoatNode = float(0.0);
  return m;
}

// ───────────────────────────── emissive ─────────────────────────────

export function createEmissiveMaterial(): THREE.MeshBasicNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshBasicNodeMaterial();
  const world = c.rigPos(positionGeometry);
  m.positionNode = world;
  m.castShadowPositionNode = world;
  const code = c.code;
  const aux = attribute('aAux', 'vec2');
  const uvv = uv();
  const t = c.time;

  // RAMP: idle -> peak with morph energy (defaults 0.2 -> 4.5 HDR when aux is unset).
  const idle = select(aux.y.greaterThan(0.0), aux.x, float(0.2));
  const peak = select(aux.y.greaterThan(0.0), aux.y, float(4.5));
  const flow = sin(uvv.x.mul(34.0).sub(t.mul(13.0))).mul(0.5).add(0.5);
  const pulse = float(1.0).add(flow.mul(0.22).mul(c.energy));
  const level = mix(idle, peak, c.energy).mul(pulse);
  // very hot emissives desaturate toward white-hot and carry a little form shading, so big glowing volumes read as
  // objects instead of clipping to one flat saturated colour
  const nV = c.rigNormalView();
  const ndv = abs(dot(nV, normalize(positionView.negate())));
  const hotMix = smoothstep(1.5, 4.5, level).mul(0.3);
  const rampRaw = mix(c.glow, vec3(1.0, 0.97, 0.9), hotMix).mul(level).mul(mix(float(0.55), float(1.0), ndv));
  const ramp = hueKnee(rampRaw, 1.5, 0.28);

  // LED boost bar: segment i is lit when (i + 0.5) / 12 <= fuel01
  const segIdx = aux.x;
  const lit = step(segIdx.add(0.5).div(float(LED_SEGMENTS)), c.fuel01);
  const low = step(c.fuel01, 0.14);
  const blink = mix(float(1.0), step(0.0, sin(t.mul(16.0))), low);
  const hot = smoothstep(float(LED_SEGMENTS * 0.62), float(LED_SEGMENTS - 1), segIdx);
  const ledOn = hueKnee(mix(c.glow, vec3(1.0, 0.32, 0.08), hot).mul(3.4), 1.6, 0.25);
  const ledOff = c.glow.mul(0.035);
  const led = mix(ledOff, ledOn, lit.mul(blink));

  // DASH screens
  const bars = step(0.5, fract(uvv.x.mul(9.0).add(t.mul(0.35))));
  const dash = mix(c.glow, vec3(1.0, 0.72, 0.25), 0.35).mul(float(1.8).add(bars.mul(1.6)));

  // HOT throat
  const hotCol = hueKnee(mix(c.glow, vec3(1.0, 0.96, 0.9), 0.22).mul(float(1.2).add(c.throttle.mul(2.0)).add(c.energy.mul(2.0))), 1.5, 0.22);

  const steady = c.glow.mul(aux.x);

  let col: N = ramp;
  col = select(code.equal(EmissiveCode.LED), led, col);
  col = select(code.equal(EmissiveCode.DASH), dash, col);
  col = select(code.equal(EmissiveCode.HOT), hotCol, col);
  col = select(code.equal(EmissiveCode.STEADY), steady, col);
  m.colorNode = col;
  return m;
}

// ───────────────────────────── plume ─────────────────────────────

export function createPlumeMaterial(): THREE.MeshBasicNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  const code = c.code;
  const u = uv().x;
  const t = c.time;
  const center = attribute('aCenter', 'vec3');
  const origin = attribute('aOrigin', 'vec3');

  // Vertex: stretch along the axis by plumeLen, breathe radially, pinch / bulge for shock diamonds.
  const radial = positionGeometry.sub(center);
  const axisVec = center.sub(origin);
  const shockN = select(attribute('aAux', 'vec2').x.greaterThan(0.5), attribute('aAux', 'vec2').x, float(5.0));
  const diamonds = cos(u.mul(shockN).mul(6.2831853).sub(t.mul(9.0)));
  const isRing = step(PlumeCode.RING - 0.5, code);
  const shockMod = float(1.0).add(diamonds.mul(0.24).mul(oneMinus(isRing)).mul(oneMinus(u)));
  const flick = float(1.0).add(sin(t.mul(71.0).add(u.mul(23.0))).mul(0.045));
  const radScale = mix(float(0.55), float(1.0), c.plume).mul(shockMod).mul(flick);
  const on = step(0.002, c.plume);
  const p0 = origin.add(axisVec.mul(c.plumeLen)).add(radial.mul(radScale).mul(on));
  const world = c.rigPos(p0);
  m.positionNode = world;
  m.castShadowPositionNode = world;

  // Fragment: soft-edged cone, brightest in the core, travelling diamonds along the axis.
  const nView = c.rigNormalView();
  const viewDir = normalize(positionView.negate());
  const facing = abs(dot(nView, viewDir));
  const edge = pow(facing, 1.35);
  const along = pow(oneMinus(u), 0.75);
  const dia = pow(max(diamonds, 0.0), 5.0); // sharper: the Mach diamonds must read as distinct bright cells
  const isCore = oneMinus(step(0.5, code));
  const isMid = step(0.5, code).mul(oneMinus(step(1.5, code)));
  const isOuter = step(1.5, code).mul(oneMinus(step(2.5, code)));
  const white = vec3(1.0, 0.97, 0.9);
  // Intensities stay moderate (core ~2.5-6 with diamond peaks) and the hue is kept in every layer: a very high white
  // core clips the whole plume to one flat white and loses the livery's glow colour and the diamond pattern.
  const hotTint = mix(white, c.glow, 0.88); // mostly glow colour: a white tint over crimson / lime turns pastel pink / cream
  const necks = float(0.5).add(dia.mul(0.5)); // dark necks between the shock diamonds
  const coreCol = mix(hotTint, c.glow, smoothstep(0.0, 0.7, u)).mul(float(1.2).add(dia.mul(4.2)).mul(necks.mul(0.6).add(0.4)));
  const midCol = c.glow.mul(float(1.45).add(dia.mul(2.0)));
  const outerCol = c.glow.mul(0.7);
  const startFade = smoothstep(0.0, 0.07, u); // no hard disc where the plume leaves the nozzle
  const ringCol = mix(white, c.glow, 0.78).mul(1.9);
  let col: N = ringCol;
  col = select(isCore.greaterThan(0.5), coreCol, col);
  col = select(isMid.greaterThan(0.5), midCol, col);
  col = select(isOuter.greaterThan(0.5), outerCol, col);
  const intensity = edge.mul(along).mul(startFade).mul(c.plume).mul(mix(float(0.7), float(1.0), c.throttle));
  const ringI = pow(facing, 1.3).mul(c.plume);
  const finalI = select(code.greaterThan(2.5), ringI, intensity);
  m.colorNode = vec4(hueKnee(col, 1.4, 0.3).mul(finalI), 1.0);
  return m;
}

// ───────────────────────────── heat shimmer (hero) ─────────────────────────────

/** Soft cone behind each nozzle that re-samples the framebuffer with an animated offset: heat haze. */
export function createHazeMaterial(): THREE.MeshBasicNodeMaterial {
  const c = commonNodes();
  const m = new THREE.MeshBasicNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  const u = uv().x;
  const center = attribute('aCenter', 'vec3');
  const origin = attribute('aOrigin', 'vec3');
  const radial = positionGeometry.sub(center);
  const axisVec = center.sub(origin);
  const on = step(0.002, c.plume);
  const p0 = origin.add(axisVec.mul(c.plumeLen)).add(radial.mul(mix(float(0.5), float(1.0), c.plume)).mul(on));
  const world = c.rigPos(p0);
  m.positionNode = world;
  const nView = c.rigNormalView();
  const facing = abs(dot(nView, normalize(positionView.negate())));
  const soft = pow(facing, 1.6).mul(oneMinus(smoothstep(0.35, 1.0, u))).mul(smoothstep(0.0, 0.12, u));
  const wob = mx_noise_vec3(vec3(u.mul(6.0).sub(c.time.mul(5.0)), positionGeometry.y.mul(7.0), positionGeometry.x.mul(7.0).add(c.time.mul(3.0))));
  const offset = vec2(wob.x, wob.y).mul(float(0.011).mul(c.plume).mul(soft));
  m.colorNode = vec4(viewportSharedTexture(screenUV.add(offset)).rgb, soft.mul(c.plume).mul(0.9));
  return m;
}

// ───────────────────────────── shared registry ─────────────────────────────

type AnyMat = THREE.Material;
const registry = new Map<string, { mat: AnyMat; refs: number }>();

function acquire(key: string, make: () => AnyMat): AnyMat {
  let e = registry.get(key);
  if (!e) { e = { mat: make(), refs: 0 }; registry.set(key, e); }
  e.refs++;
  return e.mat;
}

export type SharedGroup = 'trim' | 'glass' | 'emissive' | 'plume' | 'haze';

export function acquireSharedMaterial(group: SharedGroup): AnyMat {
  switch (group) {
    case 'trim': return acquire('trim', createTrimMaterial);
    case 'glass': return acquire('glass', createGlassMaterial);
    case 'emissive': return acquire('emissive', createEmissiveMaterial);
    case 'haze': return acquire('haze', createHazeMaterial);
    default: return acquire('plume', createPlumeMaterial);
  }
}

export function acquirePaintMaterial(tex: THREE.Texture): AnyMat {
  return acquire(`paint:${tex.uuid}`, () => createPaintMaterial(tex));
}

export function releaseMaterial(mat: AnyMat): void {
  for (const [k, e] of registry) {
    if (e.mat !== mat) continue;
    e.refs--;
    if (e.refs <= 0) { e.mat.dispose(); registry.delete(k); }
    return;
  }
}

/** For tests: how many shared materials are alive. */
export function liveMaterialCount(): number { return registry.size; }

