/**
 * The psychedelic sky of Synesthesia Rapids: the third dome of SkyRig, selected by EnvironmentSpec.skyStyle.
 *
 *  - THE DMT HEAVEN (rendering/trip/dmt): a blooming portal of geometry hangs DOWN THE ROAD AHEAD (so every throat
 *    in the sky points the way), a hyperbolic vault arches over everything and a frieze of watching eyes rings the
 *    horizon. By zone it adds a rose-window vault in the cathedral, a funnel locked on the apex up the Ego climb,
 *    and in the superjump's free flight one chrysanthemum over the whole dome
 *  - under and through it, a two-level domain-warped nebula over the shared SkyNoise texture (4 fetches, 3 without
 *    detail), spinning star trails and rainbow waterfalls rising from the horizon
 *
 * Like the other domes it is depth-pinned to the far plane, drawn last among opaques, and uses `colorNode`. Its
 * fine detail is blurred away, it stays under the sky's brightness ceiling (courseDmt WORLD_CEIL.sky, always below
 * the luminance at which a nebula sky starts to bloom) and it is darkest at the horizon, where the route runs into
 * it, so that the course and everything on it stand out.
 *
 * NO STROBING: the DMT motion is rate limited by the drive and its beat swell is the shared smooth one; the one
 * other brightness factor is the slow governed glow. Live audio moves the warp and the hue only.
 * The sky's colours drift with the DMT drive's own slow hue; the governed hue angle (uHue) is not added to it.
 * The dome copies TripUniforms and the DMT uniforms into its own (update). The one-time environment capture
 * (holdNeutral) shows none of the geometry: boats and water are lit by, and reflect, a smooth soft-box in the
 * course's colours, so that hulls read as clean solid shapes instead of mirrors full of pattern.
 */
import * as THREE from 'three/webgpu';
import { saturate, wrap } from '../core/math';
import { safeRevPerS } from '../core/flashSafety';
import type { EnvironmentSpec } from '../core/types';
import { atmosphereColor, type AtmosphereUniforms } from './WeatherFog';
import { WORLD_CEIL, WORLD_SOFTEN, courseColor, worldCeilingNode } from './trip/courseDmt';
import { createDmtState, type DmtState } from './trip/dmt/drive';
import { dmtDomeCoords, dmtDomePixelNode, dmtSignalNode } from './trip/dmt/mapping';
import { dmtJewelNode } from './trip/dmt/palette';
import { dmtSkyNode } from './trip/dmt/sky';
import { DmtUniforms } from './trip/dmt/uniforms';
import { prismTintNode } from './trip/PostTrip';
import { TripUniforms } from './trip/TripUniforms';
import { T, type Node } from './vfx/tsl';

export function isNebulaSky(env: EnvironmentSpec): boolean {
  return env.skyStyle === 'nebula';
}

/** [cloud, bloom of colour, accent] per zone, in ZONE_KEYS order (melt, mobius, cathedral, ego). */
export const NEBULA_PALETTE: readonly (readonly [string, string, string])[] = [
  ['#7a12ff', '#ff14b8', '#ff8a00'],
  ['#0038e0', '#00f0ff', '#ff00c8'],
  ['#6a00d6', '#ff0054', '#ffd400'],
  ['#008a6a', '#00ffd0', '#c8ff00'],
];

/**
 * The sky's jewel family per zone, ZONE_KEYS order: [centre, span] in turns of the jewel wheel. The walls and
 * creatures run through the whole wheel; the sky keeps to a cooler family, so that they stand off it.
 */
export const SKY_FAMILIES: readonly (readonly [number, number])[] = [
  [0.2, 0.42], [0.38, 0.42], [0.12, 0.4], [0.5, 0.46],
];
/** Pattern units across the vault: bigger tiles than the library's own, so the sky reads as large calm forms. */
export const SKY_VAULT_SCALE = 1.05;

/** Brightness of the sky's parts, before the sky's ceiling. None of them is an audio value. */
export const NEBULA_LUMA = {
  dark: 0.002, bright: 0.2, filament: 0.2, falls: 0.2, star: 0.45,
  /** The DMT heaven, and how far it covers the nebula under it. */
  heaven: 0.34, cover: 0.9,
} as const;

/** The sky stands behind the route: the share of its light kept once it is under its ceiling. */
export const SKY_BACKDROP_LIGHT = 0.68;

/** Share of the sky's light left right on the horizon, and the elevation (sine) at which it is all back. */
export const HORIZON_SHARE = 0.29;
export const HORIZON_RISE = 0.34;

/** The soft-box the environment capture shows, linear light: overhead, at the horizon, below it, and the key light. */
export const STUDIO = {
  zenith: [0.56, 0.5, 0.86], horizon: [0.27, 0.13, 0.34], ground: [0.04, 0.025, 0.085], key: [1.45, 1.3, 1.5],
} as const;

const SKY_SCALE = 4000;
export const STAR_RINGS_PER_RAD = 56;
/** Largest number of arcs on one ring. */
export const STAR_MAX_ARCS = 4;
export const STAR_REV_PER_S = safeRevPerS(STAR_MAX_ARCS, 0.012);
export const FALL_COUNT = 6;
/** Temporal rate of the rising bands: 6 rad/s is 0.95 Hz. */
export const FALL_RATE = 6;
const FALL_BANDS = 46;
/** Angular radius of the portal down the road, radians. */
export const PORTAL_RADIUS = 0.56;
/** Tilted axis the star trails turn about. */
const AXIS = new THREE.Vector3(0.34, 0.86, -0.38).normalize();
const REST_AXIS = new THREE.Vector3(0, 0.3, -1).normalize();

/** The frame of the DMT heaven the environment capture holds: vivid, at rest, half way up a swell. */
function captureState(): DmtState {
  return {
    ...createDmtState(), time: 11, flow: 3.35, zoom: 2.4, spin: 1.15, hue: 0.18, morph: 1.6, symmetry: 8,
    pulse: 0.3, bass: 0.5, mids: 0.5, highs: 0.4, cymM: 4, cymN: 6, contact: 0.92,
  };
}

export interface SkyNebulaOptions {
  noise: THREE.Texture;
  atmosphere?: AtmosphereUniforms | null;
  trip?: TripUniforms | null;
  /** The fourth noise fetch. Leave on for High and Ultra. */
  detail?: boolean;
}

export class SkyNebula {
  readonly mesh: THREE.Mesh;

  private readonly u = {
    time: T.uniform(0) as Node,
    warpDrive: T.uniform(0) as Node,
    hueDrive: T.uniform(0) as Node,
    seed: T.uniform(0) as Node,
    intensity: T.uniform(1) as Node,
    /** The slow governed glow: apart from the DMT beat swell, the only brightness factor. */
    gain: T.uniform(1) as Node,
    /** 1, or less under Reduce Flashing: strength of the DMT heaven and the spectrum. */
    calm: T.uniform(1) as Node,
    /** 1 only while the environment is captured: the soft-box takes the place of the sky. */
    studio: T.uniform(0) as Node,
    cloud: T.uniform(new THREE.Color(NEBULA_PALETTE[0]![0])) as Node,
    bloomHue: T.uniform(new THREE.Color(NEBULA_PALETTE[0]![1])) as Node,
    accent: T.uniform(new THREE.Color(NEBULA_PALETTE[0]![2])) as Node,
    deep: T.uniform(new THREE.Color('#2a0a4a')) as Node,
    horizon: T.uniform(new THREE.Color('#2b1250')) as Node,
    sunColor: T.uniform(new THREE.Color('#ffd6ff')) as Node,
    sunDirection: T.uniform(new THREE.Vector3(0, 0.3, -1).normalize()) as Node,
    sunDisc: T.uniform(1) as Node,
  };

  private readonly palette = NEBULA_PALETTE.map((zone) => zone.map((hex) => new THREE.Color(hex)));
  private trip: TripUniforms | null;
  private held = false;
  /** The dome's own DMT uniforms and zone weights, so that the capture can hold them. */
  private readonly dmt = new DmtUniforms();
  /** (cathedral, ego climb, free flight) */
  private readonly uLayers: Node = T.uniform(new THREE.Vector3(0, 0, 0));
  private readonly uAxis: Node = T.uniform(REST_AXIS.clone());
  /** Stand-in for a dome built without trip uniforms: it carries only what the dome's helpers read. */
  private readonly alone = new TripUniforms();

  constructor(options: SkyNebulaOptions) {
    this.trip = options.trip ?? null;
    this.mesh = this.build(options.noise, options.atmosphere ?? null, options.detail !== false);
    this.applyNeutral();
  }

  /** Hand over (or take back) the shared TripUniforms. Without one the sky stays neutral. */
  setTrip(trip: TripUniforms | null): void {
    this.trip = trip;
    if (!trip) this.applyNeutral();
  }

  configure(env: EnvironmentSpec, sunDirection: THREE.Vector3): void {
    this.u.deep.value.set(env.skyTint);
    this.u.horizon.value.set(env.fogColor);
    this.u.sunColor.value.set(env.sunColor);
    this.u.sunDirection.value.copy(sunDirection);
  }

  /** Once per frame, in every state. Allocates nothing. */
  update(time: number): void {
    this.u.time.value = Number.isFinite(time) ? wrap(time, 3600) : 0;
    const trip = this.trip;
    if (!trip || this.held) return;
    const reduce = saturate(trip.uReduce.value);
    this.u.warpDrive.value = saturate(trip.uBass.value); // flash-safe: geometry
    this.u.hueDrive.value = saturate(trip.uMids.value); // hue only
    this.u.seed.value = wrap(trip.uSparkSeed.value * 0.618034, 1);
    this.u.intensity.value = trip.uIntensity.value;
    this.u.gain.value = trip.uGlow.value;
    this.u.calm.value = 1 - 0.65 * reduce;
    const zone = trip.uZone.value as THREE.Vector4;
    this.mixPalette(zone.x, zone.y, zone.z, zone.w);
    this.copyDmt(trip.dmt);
    this.skyFamily(zone.x, zone.y, zone.z, zone.w);
    const course = trip.course;
    (this.uLayers.value as THREE.Vector3).set(saturate(zone.z), saturate(zone.w), saturate(course.immersion));
    const axis = this.uAxis.value as THREE.Vector3;
    if (course.active) axis.set(course.axisX, course.axisY, course.axisZ).normalize();
    else axis.copy(REST_AXIS);
  }

  /** The dome's own pattern palette: the zones' families, blended. */
  private skyFamily(a: number, b: number, c: number, d: number): void {
    const total = a + b + c + d;
    let centre = 0;
    let spread = 0;
    for (let z = 0; z < 4; z++) {
      const w = total > 0 ? (z === 0 ? a : z === 1 ? b : z === 2 ? c : d) / total : z === 0 ? 1 : 0;
      centre += SKY_FAMILIES[z]![0] * w;
      spread += SKY_FAMILIES[z]![1] * w;
    }
    this.dmt.setPalette(centre, spread);
  }

  private copyDmt(from: DmtUniforms): void {
    for (const key of ['a', 'b', 'c'] as const) (this.dmt[key].value as THREE.Vector4).copy(from[key].value);
    this.dmt.time.value = from.time.value;
    this.dmt.hue.value = from.hue.value;
    this.dmt.breath.value = from.breath.value;
    this.dmt.boost.value = from.boost.value;
    this.dmt.intensity.value = from.intensity.value;
  }

  /**
   * Hold neutral values (melt palette, gain 1, no warp drive, no sun disc) and show the soft-box for the environment
   * capture. Returns the undo.
   */
  holdNeutral(): () => void {
    const u = this.u;
    const scalars = [u.warpDrive, u.hueDrive, u.seed, u.intensity, u.gain, u.calm, u.studio];
    const saved = scalars.map((node) => node.value as number);
    const colors = [u.cloud.value.clone(), u.bloomHue.value.clone(), u.accent.value.clone()] as THREE.Color[];
    const disc = u.sunDisc.value as number;
    const held = this.held;
    const dmt = this.snapshotDmt();
    const layers = (this.uLayers.value as THREE.Vector3).clone();
    const axis = (this.uAxis.value as THREE.Vector3).clone();
    this.applyNeutral();
    u.sunDisc.value = 0;
    u.studio.value = 1;
    this.held = true;
    return () => {
      this.held = held;
      scalars.forEach((node, i) => {
        node.value = saved[i];
      });
      u.cloud.value.copy(colors[0]);
      u.bloomHue.value.copy(colors[1]);
      u.accent.value.copy(colors[2]);
      u.sunDisc.value = disc;
      dmt();
      (this.uLayers.value as THREE.Vector3).copy(layers);
      (this.uAxis.value as THREE.Vector3).copy(axis);
    };
  }

  /** Remember the dome's DMT uniforms; returns the undo. */
  private snapshotDmt(): () => void {
    const vectors = (['a', 'b', 'c'] as const).map((key) => (this.dmt[key].value as THREE.Vector4).clone());
    const keys = ['time', 'hue', 'breath', 'boost', 'intensity'] as const;
    const values = keys.map((key) => this.dmt[key].value as number);
    return () => {
      (['a', 'b', 'c'] as const).forEach((key, i) => (this.dmt[key].value as THREE.Vector4).copy(vectors[i]!));
      keys.forEach((key, i) => {
        this.dmt[key].value = values[i];
      });
    };
  }

  /** The current values (tests and diagnostics). */
  state(): {
    gain: number; warpDrive: number; hueDrive: number; intensity: number; cloud: THREE.Color; pulse: number;
    axis: THREE.Vector3;
  } {
    return {
      gain: this.u.gain.value, warpDrive: this.u.warpDrive.value, hueDrive: this.u.hueDrive.value,
      intensity: this.u.intensity.value, cloud: this.u.cloud.value, pulse: (this.dmt.c.value as THREE.Vector4).x,
      axis: this.uAxis.value as THREE.Vector3,
    };
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }

  private applyNeutral(): void {
    const u = this.u;
    u.warpDrive.value = 0;
    u.hueDrive.value = 0;
    u.seed.value = 0;
    u.intensity.value = 1;
    u.gain.value = 1;
    u.calm.value = 1;
    this.mixPalette(1, 0, 0, 0);
    this.dmt.write(captureState());
    this.skyFamily(1, 0, 0, 0);
    (this.uLayers.value as THREE.Vector3).set(0, 0, 0);
    (this.uAxis.value as THREE.Vector3).copy(REST_AXIS);
  }

  private mixPalette(a: number, b: number, c: number, d: number): void {
    const targets = [this.u.cloud.value, this.u.bloomHue.value, this.u.accent.value] as THREE.Color[];
    const total = a + b + c + d;
    for (let role = 0; role < 3; role++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let z = 0; z < 4; z++) {
        const w = total > 0 ? (z === 0 ? a : z === 1 ? b : z === 2 ? c : d) / total : z === 0 ? 1 : 0;
        const color = this.palette[z]![role]!;
        r += color.r * w;
        g += color.g * w;
        bl += color.b * w;
      }
      targets[role]!.setRGB(r, g, bl);
    }
  }

  private build(noiseTexture: THREE.Texture, atmosphere: AtmosphereUniforms | null, detail: boolean): THREE.Mesh {
    const {
      Fn, abs, acos, atan, cameraPosition, clamp, cos, cross, dot, exp, float, floor, fract, fwidth, hash, length,
      max, min, mix, modelViewProjection, normalize, positionWorld, pow, sin, smoothstep, step, texture, vec2, vec3,
      vec4,
    } = T;
    const u = this.u;
    const noise = texture(noiseTexture);
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'NebulaDome';

    material.vertexNode = Fn(() => {
      const p = modelViewProjection.toVar();
      p.z.assign(p.w);
      return p;
    })() as THREE.Node;

    const axisA = AXIS;
    const axisB = new THREE.Vector3().crossVectors(AXIS, new THREE.Vector3(0, 0, 1)).normalize();

    material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
      const el = dir.y.toVar();
      const t = u.time;
      const TAU = Math.PI * 2;
      const trippy = clamp(u.intensity, 0, 1).mul(u.calm).toVar();

      // ── Nebula: two levels of domain warp over a horizon-compressed plane (no azimuth seam) ──
      const p = dir.xz.div(max(el, 0).add(0.36)).toVar();
      const drift = vec2(t.mul(0.006), t.mul(-0.0043)).toVar();
      const strength = u.warpDrive.mul(0.7).add(1.6).mul(mix(float(0.45), float(1.25), u.intensity)).toVar();
      const w1 = noise.sample(p.mul(0.118).add(drift)).rg.sub(0.5).toVar(); // fetch 1
      const q = p.mul(0.207).add(w1.mul(strength.mul(0.85))).sub(drift.mul(1.7));
      const w2 = noise.sample(q).gr.sub(0.5).toVar(); // fetch 2
      const bodyUv = p.mul(0.173).add(w2.mul(strength.mul(1.35))).add(w1.mul(0.2)).add(drift.mul(0.6));
      const body = noise.sample(bodyUv).toVar(); // fetch 3
      const fine = detail
        ? noise.sample(p.mul(0.71).add(w2.mul(2.1)).sub(drift.mul(2.3))).a.toVar() // fetch 4
        : body.a;

      const density = body.r.mul(0.6).add(body.b.mul(0.2)).add(fine.mul(0.2)).toVar();
      // thin bright filaments along the mid contour of the warped field
      const ridge = float(1).sub(clamp(abs(body.g.sub(0.5).add(fine.sub(0.5).mul(0.35))).mul(9), 0, 1));
      const filament = pow(ridge, 3).mul(smoothstep(0.34, 0.66, density)).toVar();

      const turn = density.mul(2.3).add(w1.x.mul(1.5)).add(w2.y.mul(1.2))
        .add(u.hueDrive.mul(0.35)).add(t.mul(0.045)).toVar();
      const bandA = cos(turn.mul(TAU)).mul(0.5).add(0.5);
      const bandB = cos(turn.add(0.37).mul(TAU)).mul(0.5).add(0.5);
      const zoneHue = mix(mix(vec3(u.cloud), vec3(u.bloomHue), bandA), vec3(u.accent), bandB.mul(bandB).mul(0.8));
      const spectrum = pow(prismTintNode(turn.mul(0.7).add(el.mul(0.5))), vec3(1.7));
      const hue = mix(zoneHue, spectrum, trippy.mul(0.55)).toVar();

      const cloud = smoothstep(0.42, 0.68, density).toVar();
      const level = mix(float(NEBULA_LUMA.dark), float(NEBULA_LUMA.bright), cloud)
        .add(filament.mul(NEBULA_LUMA.filament));
      const col = mix(vec3(u.deep).mul(0.1), hue.mul(level).mul(1.5), smoothstep(0.22, 0.5, density)).toVar();
      col.addAssign(vec3(u.accent).mul(filament.mul(0.16)));

      const sun = vec3(u.sunDirection);

      // ── The DMT heaven over it: a portal down the road, a hyperbolic vault, a frieze of eyes ──
      const course = this.trip ?? this.alone;
      const heavenDetail = detail && course.detail === 'high' ? 'high' : 'low';
      const road = normalize(vec3(this.uAxis)).toVar();
      // measured here, in uniform control flow: the layers below sit in branches. Widened, so only big shapes stay
      const pixel = dmtDomePixelNode(dir).mul(WORLD_SOFTEN).toVar();
      const heaven = dmtSkyNode({
        uniforms: this.dmt, dir, axis: road, pixel, detail: heavenDetail, portalRadius: PORTAL_RADIUS,
        vaultScale: SKY_VAULT_SCALE,
      });
      const level2 = float(NEBULA_LUMA.heaven).mul(mix(float(0.5), float(1), u.intensity)).mul(u.calm);
      const sky = heaven.color.add(heaven.glow.mul(0.15)).mul(level2).toVar();
      const dome = { uniforms: this.dmt, calm: u.calm };
      const lay = (id: 'mandala' | 'tunnel', p: Node, scale: number, amount: Node, hue: number): void => {
        const signal = dmtSignalNode(id, p.mul(scale), pixel.mul(scale), dome.uniforms, heavenDetail).toVar();
        const own = { palette: this.dmt.palette, hue: this.dmt.hue.add(hue), pulse: this.dmt.c.x };
        const paint = courseColor(course, signal, { ...own, hue, glow: 0.16, surface: 'sky' });
        sky.assign(mix(sky, paint.div(max(course.uGlow, 0.5)).mul(level2), amount));
      };
      const layers = vec3(this.uLayers);
      // cathedral: a rose window the size of the vault overhead, turning
      T.If(layers.x.greaterThan(0.001), () => {
        const zenith = dir.xz.div(max(dir.y, 0).add(0.62)).toVar();
        const over = smoothstep(0.16, 0.5, el).mul(layers.x).toVar();
        T.If(over.greaterThan(0.001), () => {
          lay('mandala', zenith, 1.25, over.mul(0.92), 0.46);
        });
      });
      // the Ego climb: a funnel locked on the road's apex
      T.If(layers.y.greaterThan(0.001), () => {
        const polar = dmtDomeCoords(dir, road).toVar();
        const near = smoothstep(1.55, 0.35, length(polar)).mul(layers.y).toVar();
        T.If(near.greaterThan(0.001), () => {
          lay('tunnel', polar, 1.25, near.mul(0.94), 0.12);
        });
      });
      // free flight: one chrysanthemum over the whole dome, centred where the boat is flying
      T.If(layers.z.greaterThan(0.001), () => {
        const polar = dmtDomeCoords(dir, normalize(road.mul(vec3(1, 0.4, 1)))).toVar();
        lay('mandala', polar, 0.9, layers.z, 0.3);
      });
      col.assign(mix(col.mul(0.55), sky.add(col.mul(0.16)), NEBULA_LUMA.cover));

      // ── Spinning star trails: streak arcs on rings about a tilted axis ──
      const a = vec3(axisA.x, axisA.y, axisA.z);
      const b = vec3(axisB.x, axisB.y, axisB.z);
      const c = cross(a, b);
      const polar = acos(clamp(dot(dir, a), -0.99999, 0.99999));
      const phi = atan(dot(dir, c), dot(dir, b));
      const ringAt = polar.mul(STAR_RINGS_PER_RAD).toVar();
      const ring = floor(ringAt).toVar();
      const h1 = hash(ring.add(11));
      const h2 = hash(ring.add(131)).toVar();
      const h3 = hash(ring.add(257));
      const across = abs(fract(ringAt).sub(0.5));
      const footprint = min(fwidth(ringAt), float(0.45)).toVar();
      const line = float(1).sub(smoothstep(0.02, footprint.add(0.06), across));
      const arcs = floor(h2.mul(STAR_MAX_ARCS)).add(1);
      const speed = h1.mul(0.65).add(0.35).mul(STAR_REV_PER_S);
      const along = fract(phi.div(TAU).add(t.mul(speed)).mul(arcs).add(h3)).toVar();
      const span = h1.mul(0.14).add(0.05).toVar();
      // brightening tail toward the head, with a soft cut so the head does not alias
      const arc = smoothstep(0, span, along).mul(float(1).sub(smoothstep(span, span.add(0.012), along)));
      const present = step(0.4, hash(ring.add(389)));
      // thin lines fade as they approach pixel size, instead of shimmering
      const stars = line.mul(arc).mul(present).mul(float(1).sub(smoothstep(0.2, 0.45, footprint)))
        .mul(smoothstep(0.02, 0.22, el));
      const starHue = prismTintNode(hash(ring.add(521)).add(u.seed));
      col.addAssign(starHue.mul(stars.mul(NEBULA_LUMA.star)));

      // ── Waterfall ribbons rising from the horizon ──
      const turns = atan(dir.x, dir.z).div(TAU).add(0.5).mul(FALL_COUNT).toVar();
      const cell = floor(turns).toVar();
      const local = fract(turns).sub(0.5);
      const h4 = hash(cell.add(701)).toVar();
      const centre = h4.sub(0.5).mul(0.34).add(w1.x.mul(0.3))
        .add(sin(el.mul(9).sub(t.mul(0.55)).add(cell.mul(2.1))).mul(0.09));
      const radians = local.sub(centre).mul(TAU / FALL_COUNT);
      const width = max(el, 0).mul(0.09).add(0.034).add(h4.mul(0.022));
      const offset = radians.div(width);
      const squared = offset.mul(offset);
      // a flat-topped sheet cut into falling-water strands, so it reads as a ribbon rather than a glow
      const strands = sin(offset.mul(7.5).add(sin(el.mul(23).sub(t.mul(0.8)).add(cell)).mul(1.4))).mul(0.42).add(0.58);
      const ribbon = exp(squared.mul(squared).negate()).mul(strands).toVar();
      // constant phase moves to higher elevation as time runs: the bands rise
      const rise = sin(el.mul(FALL_BANDS).sub(t.mul(FALL_RATE)).add(radians.mul(60)).add(cell.mul(4)))
        .mul(0.42).add(0.58);
      const reach = smoothstep(-0.012, 0.02, el).mul(float(1).sub(smoothstep(0.24, h4.mul(0.3).add(0.46), el)));
      const falls = ribbon.mul(rise).mul(reach);
      const fallHue = pow(prismTintNode(el.mul(1.9).sub(t.mul(0.1)).add(cell.mul(0.17))), vec3(1.5));
      col.addAssign(fallHue.mul(falls.mul(NEBULA_LUMA.falls)));

      // ── the game comes first: darkest at the horizon, and nowhere brighter than the sky's ceiling ──
      col.mulAssign(smoothstep(-0.01, HORIZON_RISE, el).mul(1 - HORIZON_SHARE).add(HORIZON_SHARE));
      const ceiling = mix(float(WORLD_CEIL.sky[0]), float(WORLD_CEIL.sky[1]), clamp(u.intensity, 0, 1));
      col.assign(worldCeilingNode(col, ceiling).mul(SKY_BACKDROP_LIGHT));

      // ── A neon sun that swells with the beat, horizon haze and the sea-side hemisphere ──
      const toSun = max(dot(dir, sun), 0);
      const halo = pow(toSun, float(180).sub(this.dmt.c.x.mul(50).mul(u.intensity))).mul(0.07)
        .add(pow(toSun, 1400).mul(0.3).mul(u.sunDisc));
      col.addAssign(vec3(u.sunColor).mul(halo));

      // distance reads as distance: the horizon sinks into a deep jewel haze
      const hazeColor = atmosphere ? atmosphereColor(atmosphere, dir as never) as Node : vec3(u.horizon);
      const hazeTint = hazeColor.mul(0.55).add(dmtJewelNode(this.dmt.hue.add(0.62)).mul(0.04));
      const haze = exp(max(el, 0).mul(-15)).mul(0.6);
      col.assign(mix(col, hazeTint, haze));
      const below = smoothstep(0, 0.14, el.negate());
      col.assign(mix(col, vec3(u.horizon).mul(0.45), below));

      const lit = max(col.mul(u.gain), vec3(0)).toVar();
      // the environment capture: a smooth soft-box, with one broad key light high on the sun's side
      const up = smoothstep(0, 0.75, el);
      const box = mix(vec3(...STUDIO.horizon), vec3(...STUDIO.zenith), up).toVar();
      const keyAt = normalize(vec3(sun.x, 0.9, sun.z));
      box.addAssign(vec3(...STUDIO.key).mul(smoothstep(0.82, 0.985, dot(dir, keyAt))));
      box.assign(mix(box, vec3(...STUDIO.ground), smoothstep(0, 0.12, el.negate())));
      lit.assign(mix(lit, box, u.studio));
      return vec4(min(lit, vec3(24)), 1);
    })() as THREE.Node<'vec4'>;

    material.side = THREE.BackSide;
    material.depthWrite = false;
    material.fog = false;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    mesh.name = 'StormwakeNebulaSky';
    // exactly SkyRig.prepareDome
    mesh.scale.setScalar(SKY_SCALE);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1e6;
    return mesh;
  }
}
