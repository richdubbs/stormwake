/**
 * Neon curtains: the things a boat drives THROUGH (a layout.curtains entry). The art follows `CurtainDef.style`:
 *
 *   jaws       (default) the sky-whale's jaws: a wireframe portal. NO water sheet, no foam, no mist, no ambience.
 *   waterfall  painted falls: columns of tie-dye that all run down but one strip, which runs UP (the clue of secret B).
 *   veil       hanging tentacle strands (the jellyfish corkscrew) or stained-glass strands (the bell tower).
 *   mirror     a tall pane that shows a monolith skyline and a light frame; its monoliths swell HALF A BEAT LATE
 *              (the tell of the Mirror World, secret G, and of the second mirror at its far end). No screen flip.
 *
 * ALL of them are see-through additive light: they can only ADD light, so the water, the boat and the way ahead stay in
 * plain view, and a pane fades out within a few metres of the lens so that passing through one never fills the picture.
 * None of them is solid and none of them keeps a post in the water: the jaws keep every solid part NEON_CLEARANCE_M over
 * the channels (as they always did), the three new styles are pure shader light with no geometry that stands in a channel.
 *
 * FLASH RULES. The only motion is slow sway (periods of 9 s and more), flow that is hue (equal luminance, a luminance
 * amplitude of at most the registered pattern contrast), and one smooth swell per beat of the monolith skyline in the mirror
 * (geometry, Trip Intensity, silent under Reduce Flashing). No audio band reaches a brightness term. Every repeating
 * pattern is registered in core/flashSafety under `rideArt:`, and every shader takes period, scroll and contrast from the
 * registered object: the sheets of light (the falls' streaks and seams, the veil's beads, the mirror's ghost monoliths)
 * are held to the flicker-free 0.09 and differ from their neighbours by HUE at equal luminance; only the thin caps of the
 * monoliths are bold (thin emitters), and the mirror's sheen is slow (64 m a cycle). Brightness is only ever scaled by the
 * governed glow and pulse, like every other course material. The areas registered are design values, not measurements.
 *
 * One mesh and one material per style, however many curtains of that style the layout has. update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { songBeatAt } from '../../../../core/beatClock';
import { beatSwellCurve, registerPattern } from '../../../../core/flashSafety';
import { WORLD_PULSE_SHARE } from '../../../../rendering/trip/courseDmt';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import type { CurtainDef } from '../../../../core/types';
import { RIDE_LANDMARKS } from '../../../layouts/ride/landmarks';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { Owner } from '../gameplayKit';
import { LocalFrame } from '../gateKit';
import { ChannelIndex, NEON, acquireNeonMaterial, planArch, type ArchPlan, type Vec3 } from './neonKit';

/** The skull arc sits this far down the branch: one long structure, not a run of closely spaced ribs. */
export const JAW_DEPTH_M = 52;
const SEGMENTS = 22;
const CROWN_RISE = 10;
const LIP = 3.2; // how far the arc ends sit above the deck, room for teeth

export type CurtainStyle = NonNullable<CurtainDef['style']>;
export const CURTAIN_STYLES: readonly CurtainStyle[] = ['jaws', 'waterfall', 'veil', 'mirror'];

/** What a curtain looks like: its own style, else the neon course's default (the whale's jaws). */
export function curtainStyle(def: CurtainDef): CurtainStyle {
  return def.style ?? 'jaws';
}

// ───────────────────────────── the patterns the new styles repeat (registered, no flicker) ─────────────────────────────

/**
 * `rideArt:` patterns. They are NOT `neon:` ones on purpose: tests/synesthesia-props.test.ts counts the `neon:` registry
 * against neonKit's NEON_PATTERNS, which this package does not own.
 */
export const ART_PATTERNS = {
  /** Beads that run down a hanging strand: a whole veil can fill the lens, so they are as faint as the registry's flicker-free 0.09. */
  veilBeads: registerPattern({ name: 'rideArt:veilBeads', periodM: 7.5, scrollMps: 2.2, contrast: 0.09, area: 0.3 }),
  /** The streaks of the painted falls: a whole sheet, so their luminance contrast is the registry's flicker-free 0.09. */
  fallsStreaks: registerPattern({ name: 'rideArt:fallsStreaks', periodM: 5.5, scrollMps: 7, contrast: 0.09, area: 0.3 }),
  /** The faint seams between the columns of the falls (0.75 m apart): the same 0.09, so the columns read by hue, not by dark lines. */
  fallsSeams: registerPattern({ name: 'rideArt:fallsSeams', periodM: 0.75, scrollMps: 0, contrast: 0.09, area: 0.3 }),
  /** The streaks of the one strip that runs up. It is one strip, not a repeat, but it too is held to the flicker-free contrast. */
  fallsUpStrip: registerPattern({ name: 'rideArt:fallsUpStrip', periodM: 5.5, scrollMps: 7, contrast: 0.09, area: 0.05 }),
  /** The slow diagonal sheen across a mirror: 64 m a cycle, so it never beats faster than 2.5 Hz at 125 m/s, whatever its contrast. */
  mirrorSheen: registerPattern({ name: 'rideArt:mirrorSheen', periodM: 64, scrollMps: 1.6, contrast: 0.5, area: 0.3 }),
  /** The ghost monoliths in a mirror: bars about 1.5 m apart with a faint fill (the registry's 0.09). */
  mirrorBars: registerPattern({ name: 'rideArt:mirrorBars', periodM: 1.5, scrollMps: 0, contrast: 0.09, area: 0.25 }),
  /** The bright caps of those monoliths: thin lines, a small fraction of the picture, so they may be bold. */
  mirrorBarTops: registerPattern({ name: 'rideArt:mirrorBarTops', periodM: 1.5, scrollMps: 0, contrast: 0.8, area: 0.012 }),
} as const;

/** The equal-luminance tie-dye is drawn at this linear luminance. */
export const TIE_DYE_LUMA = 0.5;
/** Veil, falls and mirror fade out this close to the lens (full by `NEAR_FULL_M`). */
export const NEAR_CLEAR_M = 4;
export const NEAR_FULL_M = 15;
/** The mirror's monoliths follow the beat this much late, in beats. */
export const MIRROR_LATE_BEATS = 0.5;

const TAU = Math.PI * 2;
const LUMA = [0.2126, 0.7152, 0.0722] as const;
const WRAP_S = 7200;

/** Linear colour of `hex`, scaled to the linear luminance `luma`. */
export function lumaColour(hex: string, luma: number, out = new THREE.Color()): THREE.Color {
  out.set(hex);
  const l = LUMA[0] * out.r + LUMA[1] * out.g + LUMA[2] * out.b;
  return out.multiplyScalar(luma / Math.max(1e-4, l));
}

/** The governed glow and beat pulse of every course material; 1 without trip uniforms. */
export function artGain(trip: BuildContext['trip']): Node {
  return trip ? trip.uGlow.mul(trip.uPulse.mul(WORLD_PULSE_SHARE).add(1)) : T.float(1);
}

/** The smooth once-per-beat swell, `lateBeats` of a beat late, for the size of things. Follows Trip Intensity; off under Reduce Flashing. */
export function lateSwellAt(trip: BuildContext['trip'], time: number, lateBeats: number): number {
  const strength = trip ? (trip.uIntensity.value as number) * (1 - (trip.uReduce.value as number)) : 1;
  return beatSwellCurve(songBeatAt(time) - lateBeats) * strength;
}

/** A see-through additive material: it can only add light. */
export function lightMaterial(name: string): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  m.fog = false;
  return m;
}

/** 0 at `NEAR_CLEAR_M` from the camera, 1 from `NEAR_FULL_M` on. */
export function nearFade(): Node {
  return T.smoothstep(NEAR_CLEAR_M, NEAR_FULL_M, T.positionView.length());
}

/** The hue wheel at hue `h` (0..1), scaled to the linear luminance `luma`: tie-dye that never changes brightness. */
export function tieDye(h: Node, luma: number): Node {
  const rgb = T.vec3(0.5).add(T.vec3(0.5).mul(T.cos(h.mul(TAU).add(T.vec3(0, 2.094, 4.188)))));
  const l = T.dot(rgb, T.vec3(...LUMA));
  return rgb.mul(T.float(luma).div(l.max(0.05)));
}

// ───────────────────────────── a sheet of quads with per-vertex attributes ─────────────────────────────

/** World-baked quads with `size` floats of attribute data and a linear colour per vertex. */
export class Sheet {
  private readonly pos: number[] = [];
  private readonly data: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly size: number) {}

  get vertexCount(): number { return this.pos.length / 3; }
  get triangleCount(): number { return this.idx.length / 3; }

  vertex(p: THREE.Vector3, attr: readonly number[], colour?: THREE.Color): number {
    this.pos.push(p.x, p.y, p.z);
    for (let i = 0; i < this.size; i++) this.data.push(attr[i] ?? 0);
    this.col.push(colour?.r ?? 1, colour?.g ?? 1, colour?.b ?? 1);
    return this.pos.length / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  build(attribute: string, pad: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute(attribute, new THREE.Float32BufferAttribute(this.data, this.size));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    // the shader sways the sheet by a few metres: the culling sphere has to cover that
    if (g.boundingSphere) g.boundingSphere.radius += pad;
    return g;
  }
}

/** A curtain's place: a frame at lateral 0 with a local frame, and the water height at any lateral offset. */
interface Place {
  frame: TrackFrame;
  lf: LocalFrame;
  /** Water height (local y) at lateral offset x from the curtain's frame. */
  base(x: number): number;
  point(x: number, y: number, z: number): THREE.Vector3;
}

function placeOf(ctx: BuildContext, def: CurtainDef): Place {
  const frame = ctx.frame(def.branch, def.s, 0, 0, {} as TrackFrame);
  const lf = new LocalFrame(frame.x, frame.y, frame.z, frame.yaw);
  const scratch = {} as TrackFrame;
  const p = new THREE.Vector3();
  return {
    frame,
    lf,
    base: (x) => ctx.frame(def.branch, def.s, x, def.h ?? 0, scratch).y - frame.y,
    point: (x, y, z) => lf.world(x, y, z, p),
  };
}

// ───────────────────────────── the hanging veil ─────────────────────────────

/** One strand every this many metres across a veil. */
export const VEIL_STRAND_PITCH_M = 2.7;
const VEIL_ROWS = 9;
/** A strand stops this far over the water. */
export const VEIL_FOOT_M = 2.4;
const JELLY_PALETTE = [NEON.cyan, NEON.teal, NEON.magenta, NEON.violet] as const;
const GLASS_PALETTE = [NEON.gold, NEON.rose, NEON.violet, NEON.ice, NEON.lime] as const;

/** A stained-glass veil (the bell tower) or a jellyfish tentacle veil (everywhere else). */
export function veilIsGlass(def: CurtainDef): boolean {
  const a = RIDE_LANDMARKS.veilTowerA.s;
  const b = RIDE_LANDMARKS.veilTowerB.s;
  return def.branch === RIDE_LANDMARKS.veilTowerA.branch && def.s >= a - 120 && def.s <= b + 120;
}

function addVeil(ctx: BuildContext, def: CurtainDef, index: number, sheet: Sheet): void {
  const place = placeOf(ctx, def);
  const rnd = ctx.rng(`curtain:veil:${index}`);
  const palette = veilIsGlass(def) ? GLASS_PALETTE : JELLY_PALETTE;
  const strands = Math.max(5, Math.round(def.width / VEIL_STRAND_PITCH_M));
  const colour = new THREE.Color();
  for (let i = 0; i < strands; i++) {
    const x = def.u - def.width / 2 + (i + 0.5 + (rnd() - 0.5) * 0.5) * (def.width / strands);
    const z = (rnd() - 0.5) * 4;
    const base = place.base(x);
    const top = base + def.height;
    const foot = base + VEIL_FOOT_M;
    const wTop = 0.55 + rnd() * 0.7;
    const seed = rnd();
    lumaColour(palette[Math.floor(rnd() * palette.length) % palette.length]!, TIE_DYE_LUMA, colour);
    let prev: [number, number] | null = null;
    for (let r = 0; r <= VEIL_ROWS; r++) {
      const t = r / VEIL_ROWS;
      const y = top - (top - foot) * t;
      const half = (wTop * (1 - t) + 0.14 * t) / 2;
      const left = sheet.vertex(place.point(x - half, y, z), [t, -1, seed], colour);
      const right = sheet.vertex(place.point(x + half, y, z), [t, 1, seed], colour);
      if (prev) sheet.quad(prev[0], prev[1], right, left);
      prev = [left, right];
    }
  }
}

function veilMaterial(ctx: BuildContext, uTime: Node, strandLen: number): THREE.MeshBasicNodeMaterial {
  const m = lightMaterial('ride:veil');
  const a = T.attribute('aVeil', 'vec3'); // along 0 (top) .. 1 (tip), across -1..1, seed
  const colour = T.attribute('color', 'vec3');
  const bead = ART_PATTERNS.veilBeads;
  // slow sway, more toward the tip (a period of 9 s and more)
  const k = a.x.pow(1.5);
  const ph = a.z.mul(TAU);
  const dx = T.sin(uTime.mul(0.62).add(ph).add(a.x.mul(2.4))).mul(0.9).mul(k);
  const dz = T.cos(uTime.mul(0.45).add(ph.mul(1.7))).mul(0.6).mul(k);
  m.positionNode = T.positionLocal.add(T.vec3(dx, 0, dz));
  // beads run down the strand
  const wave = T.sin(
    a.x.mul((strandLen * TAU) / bead.periodM).sub(uTime.mul((bead.scrollMps * TAU) / bead.periodM)).add(ph),
  );
  const light = wave.mul(bead.contrast * 0.5).add(1);
  const head = T.smoothstep(0.09, 0.0, a.x).mul(0.7).add(1);
  const body = T.float(1).sub(T.smoothstep(0.3, 1.0, a.x)).mul(T.smoothstep(0.0, 0.035, a.x));
  const profile = T.float(1).sub(a.y.mul(a.y));
  m.colorNode = colour.mul(light).mul(head).mul(artGain(ctx.trip));
  m.opacityNode = T.clamp(body.mul(profile).mul(0.85).mul(nearFade()), 0, 1);
  return m;
}

// ───────────────────────────── the painted falls ─────────────────────────────

/** A column of the falls every this many metres. */
export const FALLS_COLUMN_M = 0.75;
const FALLS_ROWS = 8;
/** The two columns that run up, as a share of the way across the falls. */
export const FALLS_UP_SHARE = 0.58;

/** Number of columns of a fall `width` wide, and the index of the first of the two that run up. */
export function fallsColumns(width: number): { count: number; up: number } {
  const count = Math.max(6, Math.round(width / FALLS_COLUMN_M));
  return { count, up: Math.round(count * FALLS_UP_SHARE) };
}

function addFalls(ctx: BuildContext, def: CurtainDef, index: number, sheet: Sheet): void {
  const place = placeOf(ctx, def);
  const rnd = ctx.rng(`curtain:falls:${index}`);
  const { count, up } = fallsColumns(def.width);
  for (let c = 0; c < count; c++) {
    const seed = rnd();
    const dir = c === up || c === up + 1 ? -1 : 1;
    const x0 = def.u - def.width / 2 + (c * def.width) / count;
    const x1 = x0 + def.width / count;
    let prev: [number, number] | null = null;
    for (let r = 0; r <= FALLS_ROWS; r++) {
      const yn = r / FALLS_ROWS;
      const l = sheet.vertex(place.point(x0, place.base(x0) + 0.3 + yn * def.height, 0), [seed, yn, dir, 0]);
      const rt = sheet.vertex(place.point(x1, place.base(x1) + 0.3 + yn * def.height, 0), [seed, yn, dir, 1]);
      if (prev) sheet.quad(prev[0], prev[1], rt, l);
      prev = [l, rt];
    }
  }
}

function fallsMaterial(ctx: BuildContext, uTime: Node, height: number): THREE.MeshBasicNodeMaterial {
  const m = lightMaterial('ride:falls');
  const a = T.attribute('aFall', 'vec4'); // seed, 0 (foot) .. 1 (top), direction (+1 down, -1 up), across 0..1
  const flow = ART_PATTERNS.fallsStreaks;
  const strip = ART_PATTERNS.fallsUpStrip;
  const down = a.z.greaterThan(0);
  const ym = a.y.mul(height);
  const speed = a.x.mul(3).add(flow.scrollMps - 1.5);
  // the coordinate that moves with the water: down for every column but the two that run up
  const coord = ym.sub(a.z.mul(uTime).mul(speed));
  const wave = T.sin(coord.mul(TAU / flow.periodM).add(a.x.mul(40)));
  const hue = T.fract(a.x.mul(0.8).add(a.y.mul(0.3)).add(wave.mul(0.04)));
  const dye = tieDye(hue, TIE_DYE_LUMA);
  // equal luminance everywhere but the amplitude of the registered pattern; the up strip is gold and bolder
  const fall = dye.mul(wave.mul(flow.contrast * 0.5).add(1));
  const upWave = T.sin(coord.mul(TAU / strip.periodM).add(a.x.mul(40)));
  const gold = T.vec3(...lumaColour(NEON.gold, TIE_DYE_LUMA * 1.5).toArray()).mul(upWave.mul(strip.contrast * 0.5).add(1));
  const colour = T.select(down, fall, gold);
  const lip = T.smoothstep(0.88, 1.0, a.y).mul(0.6).add(1); // a bright lip at the top
  const foot = T.smoothstep(0.1, 0.0, a.y).mul(0.5).add(1); // and a bright line where it meets the water
  // a faint seam between columns: the registered contrast, no more
  const seam = ART_PATTERNS.fallsSeams;
  const across = T.float(1).sub(T.float(1).sub(T.smoothstep(0.0, 0.22, a.w).mul(T.smoothstep(1.0, 0.78, a.w))).mul(seam.contrast));
  const alpha = T.float(0.34).add(wave.mul(0.05)).mul(lip).mul(across).mul(T.smoothstep(0.0, 0.03, a.y));
  m.colorNode = colour.mul(lip).mul(foot).mul(artGain(ctx.trip));
  m.opacityNode = T.clamp(alpha.mul(nearFade()), 0, 1);
  return m;
}

// ───────────────────────────── the mirror ─────────────────────────────

const MIRROR_COLS = 10;
const MIRROR_ROWS = 4;
/** Height the pane starts above the water. */
export const MIRROR_FOOT_M = 1;
/** Thickness of the light frame. */
export const MIRROR_FRAME_M = 0.45;

function addMirror(ctx: BuildContext, def: CurtainDef, _index: number, sheet: Sheet): void {
  const place = placeOf(ctx, def);
  const w = def.width;
  let prev: number[] | null = null;
  for (let r = 0; r <= MIRROR_ROWS; r++) {
    const yn = r / MIRROR_ROWS;
    const row: number[] = [];
    for (let c = 0; c <= MIRROR_COLS; c++) {
      const xn = c / MIRROR_COLS;
      const x = def.u - w / 2 + w * xn;
      row.push(sheet.vertex(place.point(x, place.base(x) + MIRROR_FOOT_M + (def.height - MIRROR_FOOT_M) * yn, 0), [xn, yn, 0]));
    }
    if (prev) for (let c = 0; c < MIRROR_COLS; c++) sheet.quad(prev[c]!, prev[c + 1]!, row[c + 1]!, row[c]!);
    prev = row;
  }
  // the light frame: four thin bands around the pane (kind 1)
  const band = (x0: number, x1: number, y0: number, y1: number): void => {
    const xs = [x0, x1, x1, x0];
    const ys = [y0, y0, y1, y1];
    const ids = xs.map((x, k) => sheet.vertex(
      place.point(x, place.base(x) + ys[k]!, 0), [(x - (def.u - w / 2)) / w, ys[k]! / def.height, 1],
    ));
    sheet.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
  };
  const L = def.u - w / 2;
  const R = def.u + w / 2;
  const f = MIRROR_FRAME_M;
  band(L, R, def.height - f, def.height);
  band(L, R, MIRROR_FOOT_M, MIRROR_FOOT_M + f * 0.6);
  band(L, L + f, MIRROR_FOOT_M, def.height);
  band(R - f, R, MIRROR_FOOT_M, def.height);
}

function mirrorMaterial(ctx: BuildContext, uTime: Node, uLate: Node, width: number): THREE.MeshBasicNodeMaterial {
  const m = lightMaterial('ride:mirror');
  const a = T.attribute('aMir', 'vec3'); // across 0..1, up 0..1, kind (0 pane, 1 frame)
  const sheen = ART_PATTERNS.mirrorSheen;
  const bars = ART_PATTERNS.mirrorBars;
  const nBars = Math.max(6, Math.round(width / bars.periodM));
  const isFrame = a.z.greaterThan(0.5);
  // the slow diagonal sheen
  const phase = a.x.mul(width).add(a.y.mul(width * 0.5)).mul(TAU / sheen.periodM).add(uTime.mul((sheen.scrollMps * TAU) / sheen.periodM));
  const sweep = T.sin(phase).mul(0.5).add(0.5);
  const glass = T.mix(T.vec3(...lumaColour(NEON.violet, TIE_DYE_LUMA * 0.9).toArray()), T.vec3(...lumaColour(NEON.cyan, TIE_DYE_LUMA).toArray()), sweep);
  // the ghost monoliths of the hall behind: heights swell once a beat, HALF A BEAT LATE (uLate)
  const col = T.floor(a.x.mul(nBars));
  const seed = T.fract(T.sin(col.mul(12.9898)).mul(43758.5453));
  const top = seed.mul(0.55).add(0.25).mul(uLate.mul(0.18).add(0.82));
  const inBar = T.step(a.y, top);
  const gap = T.smoothstep(0.06, 0.16, T.fract(a.x.mul(nBars))).mul(T.smoothstep(0.94, 0.84, T.fract(a.x.mul(nBars))));
  // the bars differ from the glass by HUE: the same luminance (so the register's faint contrast holds), a different colour
  const barTint = tieDye(seed.mul(0.6).add(0.45), TIE_DYE_LUMA * 0.94);
  const topLine = T.smoothstep(0.02, 0.0, T.abs(a.y.sub(top))).mul(gap);
  const tops = ART_PATTERNS.mirrorBarTops;
  const barFill = inBar.mul(gap).mul(bars.contrast * 0.5);
  // grazing views of a glass pane read denser
  const facing = T.abs(T.dot(T.normalView, T.normalize(T.positionView.negate())));
  const fresnel = T.pow(T.float(1).sub(facing), 2);
  const light = sweep.mul(sheen.contrast * 0.5).add(0.7);
  const pane = T.mix(glass, barTint, inBar.mul(gap).mul(0.9)).mul(light).add(barTint.mul(barFill))
    .add(barTint.mul(topLine).mul(tops.contrast * 2));
  const paneAlpha = T.float(0.2).add(fresnel.mul(0.3)).add(barFill.mul(0.25)).add(topLine.mul(tops.contrast * 0.6));
  // the frame: thin lines of light that swell with the late beat (a thin emitter, a smooth swell)
  const frameLight = T.vec3(...lumaColour(NEON.cyan, TIE_DYE_LUMA * 1.7).toArray()).mul(uLate.mul(0.25).add(0.75));
  m.colorNode = T.select(isFrame, frameLight, pane).mul(artGain(ctx.trip));
  m.opacityNode = T.clamp(T.select(isFrame, T.float(0.9), paneAlpha).mul(nearFade()), 0, 1);
  return m;
}

// ───────────────────────────── the whale's jaws (the neon default) ─────────────────────────────

/** Points of an upper-jaw arc in the plan's local frame: from the left corner over the crown to the right. */
function arc(plan: ArchPlan, rise: number): Vec3[] {
  const mid = (plan.xl + plan.xr) / 2;
  const half = (plan.xr - plan.xl) / 2;
  const out: Vec3[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = Math.PI * (1 - i / SEGMENTS);
    out.push([mid + Math.cos(a) * half, plan.deck + LIP + Math.sin(a) * rise, 0]);
  }
  return out;
}

function buildJaws(ctx: BuildContext, defs: readonly CurtainDef[], index: ChannelIndex, bone: ReturnType<typeof acquireNeonMaterial>): void {
  for (const def of defs) {
    const opts = { margin: 3, postRadius: 1.4, depth: 4, minHalfSpan: Math.abs(def.u) + def.width / 2 + 1 };
    const front = planArch(ctx, index, def.branch, def.s, opts);
    const rearS = Math.min(def.s + JAW_DEPTH_M, ctx.spline.length(def.branch));
    const rear = planArch(ctx, index, def.branch, rearS, opts);
    const { frame, lf } = front;
    const wire = (colour: string, intensity: number) => ctx.kit.emissive(colour, intensity, frame.x, frame.z);
    const teeth = ctx.kit.custom(bone.material, frame.x, frame.z);

    const jaw = arc(front, CROWN_RISE);
    const skull = arc(rear, CROWN_RISE * 0.7);
    const brow = jaw.map((p, i): Vec3 => [p[0], p[1] + 1.4 + Math.sin((Math.PI * i) / SEGMENTS) * 3.5, p[2]]);
    for (let i = 0; i < SEGMENTS; i++) {
      lf.strut(wire(NEON.cyan, 3.6), jaw[i]!, jaw[i + 1]!, 0.65);
      lf.strut(wire(NEON.magenta, 3.3), brow[i]!, brow[i + 1]!, 0.38);
      rear.lf.strut(ctx.kit.emissive(NEON.violet, 1.8, rear.frame.x, rear.frame.z), skull[i]!, skull[i + 1]!, 0.35);
      if (i % 3 === 0) lf.strut(wire(NEON.violet, 2.2), jaw[i]!, brow[i + 1]!, 0.18);
    }
    // long lines from the jaw back to the skull (continuous along travel)
    const b = new THREE.Vector3();
    const inverse = lf.base.clone().invert();
    for (let i = 0; i <= SEGMENTS; i += SEGMENTS / 11) {
      const r = skull[i]!;
      rear.lf.world(r[0], r[1], r[2], b).applyMatrix4(inverse); // the skull point in the front arc's space
      lf.strut(wire(NEON.teal, 1.7), jaw[i]!, [b.x, b.y, b.z], 0.2);
    }
    // baleen teeth: short, with tips above the deck
    for (let i = 1; i < SEGMENTS; i += 2) {
      const p = jaw[i]!;
      const len = Math.min(2.8, p[1] - front.deck - 0.5);
      if (len < 0.6) continue;
      teeth.cyl(lf.xf(p[0], p[1] - 0.25, 0, 1, 1, 1, 0, Math.PI, 0), 0.5, 0.03, len, 5, 'bottom');
    }

    // lower jaw and eye on each side that has a clear spot
    const sides: Array<[number, number, number, boolean]> = [
      [-1, front.xl, front.baseL, front.postL],
      [1, front.xr, front.baseR, front.postR],
    ];
    for (const [sign, x, base, clear] of sides) {
      if (!clear) continue;
      teeth.cyl(lf.xf(x + sign * 0.8, base - 1.8, 0), 2.1, 2.1, 2.4, 6, 'both');
      const top = front.deck + LIP;
      const point = (t: number, lean: number, z: number): Vec3 => [
        x + sign * (Math.sin(Math.PI * t) * lean + (1 - t) * 0.8), base + 0.5 + (top - base - 0.5) * t, z,
      ];
      for (let i = 0; i < 10; i++) {
        lf.strut(wire(NEON.cyan, 2.4), point(i / 10, 4.5, 0), point((i + 1) / 10, 4.5, 0), 0.6);
        lf.strut(wire(NEON.magenta, 2), point(i / 10, 7.5, -3), point((i + 1) / 10, 7.5, -3), 0.3);
      }
      const ex = x + sign * 5.5;
      const ey = base + 13;
      wire(NEON.gold, 2.2).torus(lf.xf(ex, ey, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1.7, 0.22, 24, 6);
      wire(NEON.cyan, 2.4).sphere(lf.xf(ex, ey, 0, 0.7, 0.7, 0.7), 10, 7);
      lf.strut(wire(NEON.violet, 1.8), point(0.5, 4.5, 0), [ex, ey, 0], 0.2);
    }
  }
}

// ───────────────────────────── module ─────────────────────────────

interface StyleSet {
  style: Exclude<CurtainStyle, 'jaws'>;
  defs: Array<{ def: CurtainDef; index: number }>;
}

export const buildNeonCurtains: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const owner = new Owner();
  const uTime = T.uniform(0);
  const uLate = T.uniform(0);

  const jaws = defs.filter((d) => curtainStyle(d) === 'jaws');
  const crystal = jaws.length > 0 ? acquireNeonMaterial(ctx, 'crystal') : null;
  if (crystal) buildJaws(ctx, jaws, new ChannelIndex(ctx.spline), crystal);

  const sets: StyleSet[] = (['waterfall', 'veil', 'mirror'] as const).map((style) => ({
    style,
    defs: defs.map((def, index) => ({ def, index })).filter((e) => curtainStyle(e.def) === style),
  }));
  let usesLate = false;
  for (const set of sets) {
    if (set.defs.length === 0) continue;
    let sheet: Sheet;
    let attribute: string;
    let material: THREE.MeshBasicNodeMaterial;
    const tallest = Math.max(...set.defs.map((e) => e.def.height));
    const widest = Math.max(...set.defs.map((e) => e.def.width));
    if (set.style === 'veil') {
      sheet = new Sheet(3);
      attribute = 'aVeil';
      for (const e of set.defs) addVeil(ctx, e.def, e.index, sheet);
      material = veilMaterial(ctx, uTime, tallest - VEIL_FOOT_M);
    } else if (set.style === 'waterfall') {
      sheet = new Sheet(4);
      attribute = 'aFall';
      for (const e of set.defs) addFalls(ctx, e.def, e.index, sheet);
      material = fallsMaterial(ctx, uTime, tallest);
    } else {
      sheet = new Sheet(3);
      attribute = 'aMir';
      for (const e of set.defs) addMirror(ctx, e.def, e.index, sheet);
      material = mirrorMaterial(ctx, uTime, uLate, widest);
      usesLate = true;
    }
    owner.mat(material);
    const geometry = owner.geo(sheet.build(attribute, 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `curtain:${set.style}`;
    mesh.userData.noMerge = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 3;
    owner.obj(mesh, ctx.root);
  }

  const part: DynamicPart = {
    update(_dt, time) {
      uTime.value = time % WRAP_S;
      if (usesLate) uLate.value = lateSwellAt(ctx.trip, time, MIRROR_LATE_BEATS);
    },
    dispose() {
      owner.dispose();
      crystal?.release();
    },
  };
  ctx.addDynamic(part);
};
