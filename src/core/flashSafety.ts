/**
 * The one rule of Synesthesia Rapids, enforced in code: PULSING IS FINE, STROBING IS NOT. No rapid on-off flicker,
 * and at most one smooth pulse per beat (onsets at least FLASH_MIN_ONSET_SPACING_S apart).
 * Pure (imports only core/math); update() allocates nothing.
 * Visuals only: physics, game, AI and CPU water must never import this file.
 *
 * WHAT REACHES THE PICTURE: only `pulse`, `glow` and `hueRad`, through TripUniforms, on materials IN THE WORLD.
 * Nothing draws exposureGain, bloomGain, prismAlpha, rimTint, foldMix, chroma, warp or saturation: the course has
 * no screen effects (rendering/trip/PostTrip). The governor still computes them, and the flash model reads them.
 *
 * With that onset spacing no more than 3 pulses can start in any 1 s. That is a design rule, NOT a medical
 * certification, and nothing here can see rendered content. Reduce Flashing remains as the player's own opt-in.
 *
 * Two kinds of event, ONE onset budget:
 *  - PULSES (beat, boost ignition, drop, sky pulse, full-screen HUD wash): FlashGovernor.request. Refused requests
 *    are dropped.
 *  - PRISMS (portal pass, zone shimmer): FlashGovernor.triggerPrism, always accepted. A prism brightens the
 *    picture too, so it starts together with a pulse onset, or takes an onset of its own.
 *
 * While beats or boost keep arriving the trip also has a sustained "ambient" layer (kaleidoscope, warp, colour
 * fringe, saturation, bloom and hue drift) that eases away after release() or when they stop.
 */
import { DEG, clamp, lerp, saturate, wrapAngle } from './math';

// ───────────────────────────── the no-strobe rule ─────────────────────────────

/** Minimum time between pulse onsets: one smooth pulse per beat of the 150 BPM track (0.4 s). */
export const FLASH_MIN_ONSET_SPACING_S = 0.36;
/** The fastest anything is meant to repeat at one point of the screen: the rate the onset spacing allows. */
export const STROBE_MAX_HZ = 1 / FLASH_MIN_ONSET_SPACING_S;
/** Attack plus release fits inside one beat, so every beat swells from (almost) nothing. */
export const FLASH_ATTACK_S = 0.11;
export const FLASH_RELEASE_S = 0.27;
export const REDUCE_ATTACK_S = 0.28;
export const REDUCE_RELEASE_S = 0.6;
/** While beats are arriving, a prism waits this long for one to ride before taking an onset of its own. */
export const PRISM_WAIT_S = 0.45;
/** A prism this soon after an onset joins that pulse: it still reads as one swell. */
export const PRISM_JOIN_S = 0.05;

// ───────────────────────────── strengths ─────────────────────────────

/** Pulse peaks as [Trip Intensity 0 'Groovy', 1 'Full Ego Death']. */
export const EXPOSURE_PEAK: readonly [number, number] = [0.12, 0.35];
/** Material brightness gain at the top of a pulse. */
export const PULSE_PEAK: readonly [number, number] = [0.3, 0.8];
export const BLOOM_PEAK: readonly [number, number] = [0.4, 1.4];
export const PRISM_PEAK: readonly [number, number] = [0.25, 0.7];
export const REDUCE_EXPOSURE_PEAK = 0.03;
export const REDUCE_BLOOM_PEAK = 0.08;
export const REDUCE_PRISM_PEAK = 0;

/** Full-scale values. Post and material nodes clamp to these again (see clampTripEffects). */
export const MAX_EXPOSURE_GAIN = 0.35;
export const MAX_BLOOM_GAIN = 2.5;
export const MAX_PRISM_ALPHA = 0.7;
export const MAX_PULSE = 0.8;
export const MAX_RIM_TINT = 0.1;
export const MAX_SATURATION = 1.8;
/** Sustained bloom gain at full boost, [Groovy, Ego]. Counted inside bloomGain and so inside the model. */
export const BOOST_BLOOM: readonly [number, number] = [0.25, 0.7];
/** Sustained bloom gain of the ambient trip layer, [Groovy, Ego]. */
export const AMBIENT_BLOOM: readonly [number, number] = [0.03, 0.1];
/** Sustained boost effects take at least this long to cross their full range: tapping boost cannot strobe. */
export const BOOST_RAMP_S = 0.5;
/** The ambient layer fades in and out over this long ... */
export const AMBIENT_RAMP_S = 0.8;
/** ... and stays while a beat, ignition or drop was asked for this recently (longer than a 1.6 s bar), or boosting. */
export const AMBIENT_HOLD_S = 2.2;

export const MODEL_EXPOSURE_WEIGHT = 0.5;
export const MODEL_BLOOM_WEIGHT = 0.15;
export const MODEL_PRISM_WEIGHT = 0.3;
/** A pair of opposing modelled changes of at least this size counts as one flash. */
export const FLASH_MODEL_THRESHOLD = 0.1;
export const REDUCE_MODEL_LIMIT = 0.05;

/**
 * Continuous audio-reactive large-area brightness is multiplied only by `glow`, inside this range. The slew rate
 * keeps any faster-than-3 Hz wobble of the drive under the flash threshold, so live audio cannot flicker.
 */
export const GLOW_MIN = 0.75;
export const GLOW_MAX = 1.25;
export const GLOW_SWING = 0.25;
export const REDUCE_GLOW_SWING = 0.02;
export const GLOW_SLEW_PER_S = 0.6;

export const HUE_RATE_MIN_DEG = 60;
export const HUE_RATE_MAX_DEG = 240;
export const REDUCE_HUE_RATE_DEG = 15;
/** Share of the hue rate the ambient layer turns at without boost. */
export const HUE_AMBIENT_SHARE = 0.3;

/** No red limit: 1 lets every red through. Kept, with safeRgbLinear and isRedSafeHex, so callers still compile. */
export const RED_RATIO_MAX = 1;

/** Largest kaleidoscope mix. The fold, like the warp, covers the whole screen, centre included. */
export const FOLD_MAX = 0.85;
export const FOLD_INNER_RADIUS = 0;
export const WARP_INNER_RADIUS = 0;
/** Fold, warp, fringe and saturation can cross their range this fast, so they swell with every beat. */
export const FOLD_MIN_RAMP_S = FLASH_ATTACK_S;
export const CHROMA_MIN = 0.002;
export const CHROMA_MAX = 0.035;
export const CHROMA_REDUCE_MAX = 0.003;
export const WARP_MAX = 0.05;
export const WARP_REDUCE_MAX = 0.004;
/** [sustained ambient, beat swell, full boost] shares of fold, warp, fringe (above CHROMA_MIN) and saturation (above 1). */
export const FOLD_PARTS: readonly [number, number, number] = [0.22, 0.28, 0.25];
export const WARP_PARTS: readonly [number, number, number] = [0.018, 0.018, 0.014];
export const CHROMA_PARTS: readonly [number, number, number] = [0.008, 0.015, 0.01];
export const SATURATION_PARTS: readonly [number, number, number] = [0.35, 0.28, 0.15];
/** Share of the fold, warp, fringe and saturation strengths that remains at Groovy. */
const GROOVY_MOTION = 0.3;

/** Colour math of the (not brightness-neutral) prism: target = tint * (luma * PRISM_GAIN + PRISM_LIFT). */
export const PRISM_GAIN = 2.2;
export const PRISM_LIFT = 0.08;

/** Other pulses are withheld this long before a due drop, so the drop always gets its onset. */
export const DROP_HOLD_S = FLASH_MIN_ONSET_SPACING_S;
const DROP_LATE_S = 0.1;

/** DOM full-screen washes: one smooth pulse, and only after request('hud') accepted. */
export const HUD_FLASH_MIN_ATTACK_S = 0.12;
export const HUD_FLASH_MAX_ALPHA = 0.7;

/** Lamps and light-pool pulses are smooth and at most this fast: once per beat. */
export const LAMP_MAX_HZ = 2.5;

/** Longer frames are treated as this long, which can only slow ramps and widen onset spacing. */
const MAX_UPDATE_DT = 0.1;
const SPACING_EPSILON = 1e-9;

// ───────────────────────────── effects ─────────────────────────────

export type PulseKind = 'beat' | 'boost' | 'drop' | 'sky' | 'hud';

/** Governed effect values. Post and materials change large-area brightness only through these. */
export interface TripEffects {
  /** Material brightness gain, already limited: emissive * glow * (1 + pulse). Never rescale it upward. */
  pulse: number;
  exposureGain: number; // exposure * (1 + exposureGain)
  bloomGain: number; // bloom * (1 + bloomGain); includes boost and ambient bloom
  prismAlpha: number; // rainbow prism overlay (neutralPrism)
  foldMix: number; // kaleidoscope mix over the whole screen
  chroma: number; // CHROMA_MIN is neutral
  warp: number; // UV offset of the swirl, tunnel and melt waves
  hueRad: number; // hue rotation angle, [-pi, pi)
  glow: number; // 1 is neutral
  /** Reduce Flashing only: strength of the soft, brightness-neutral portal rim tint that replaces the prism. */
  rimTint?: number;
  /** Colour saturation, 1 is neutral. */
  saturation?: number;
}

export const NEUTRAL_TRIP_EFFECTS: Readonly<TripEffects> = Object.freeze({
  pulse: 0, exposureGain: 0, bloomGain: 0, prismAlpha: 0, foldMix: 0, chroma: CHROMA_MIN, warp: 0, hueRad: 0,
  glow: 1, rimTint: 0, saturation: 1,
});

/** A new mutable neutral set. */
export function createTripEffects(): TripEffects {
  return { ...NEUTRAL_TRIP_EFFECTS };
}

const bounded = (v: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(v) ? clamp(v, lo, hi) : fallback;

/** Consumer-side second clamp. Non-finite values become neutral. `out` may be `src`. */
export function clampTripEffects(src: Readonly<TripEffects>, out: TripEffects, reduce = false): TripEffects {
  const swing = reduce ? REDUCE_GLOW_SWING : GLOW_SWING;
  out.pulse = bounded(src.pulse, 0, reduce ? REDUCE_EXPOSURE_PEAK : MAX_PULSE, 0);
  out.exposureGain = bounded(src.exposureGain, 0, reduce ? REDUCE_EXPOSURE_PEAK : MAX_EXPOSURE_GAIN, 0);
  out.bloomGain = bounded(src.bloomGain, 0, reduce ? REDUCE_BLOOM_PEAK : MAX_BLOOM_GAIN, 0);
  out.prismAlpha = bounded(src.prismAlpha, 0, reduce ? REDUCE_PRISM_PEAK : MAX_PRISM_ALPHA, 0);
  out.foldMix = bounded(src.foldMix, 0, reduce ? 0 : FOLD_MAX, 0);
  out.chroma = bounded(src.chroma, 0, reduce ? CHROMA_REDUCE_MAX : CHROMA_MAX, CHROMA_MIN);
  out.warp = bounded(src.warp, 0, reduce ? WARP_REDUCE_MAX : WARP_MAX, 0);
  out.hueRad = Number.isFinite(src.hueRad) ? src.hueRad : 0;
  out.glow = bounded(src.glow, 1 - swing, 1 + swing, 1);
  out.rimTint = bounded(src.rimTint ?? 0, 0, MAX_RIM_TINT, 0);
  out.saturation = bounded(src.saturation ?? 1, 1, reduce ? 1 : MAX_SATURATION, 1);
  return out;
}

/**
 * Modelled large-area luminance change of the governed values, plus the alpha of any other overlay (a HUD wash).
 * Used to check the flash rate. It is a model, not a measurement.
 */
export function modelLumaDelta(effects: Readonly<TripEffects>, overlayAlpha = 0): number {
  return MODEL_EXPOSURE_WEIGHT * effects.exposureGain + MODEL_BLOOM_WEIGHT * effects.bloomGain
    + MODEL_PRISM_WEIGHT * effects.prismAlpha + Math.max(0, overlayAlpha);
}

// ───────────────────────────── governor ─────────────────────────────

/** Attack / release envelope, advanced incrementally so changing its timings can never make it jump. */
class Envelope {
  level = 0;
  private stage: 0 | 1 | 2 = 0; // idle, attack, release
  private from = 0;
  private to = 0;

  get active(): boolean { return this.stage !== 0; }

  /** Rises from the current level; a weaker retrigger never dips. */
  start(strength: number): void {
    this.from = this.level;
    this.to = Math.max(strength, this.level);
    this.stage = 1;
  }

  release(): void {
    if (this.stage !== 1) return;
    this.from = this.level;
    this.stage = 2;
  }

  step(dt: number, attackS: number, releaseS: number): void {
    if (this.stage === 1) {
      this.level = Math.min(this.to, this.level + ((this.to - this.from) * dt) / attackS);
      if (this.level >= this.to - 1e-12) this.release();
    } else if (this.stage === 2) {
      this.level = Math.max(0, this.level - (this.from * dt) / releaseS);
      if (this.level <= 1e-12) this.reset();
    }
  }

  reset(): void {
    this.level = 0;
    this.stage = 0;
  }
}

const PRIORITY: Readonly<Record<PulseKind, number>> = { hud: 0, sky: 1, beat: 2, boost: 3, drop: 4 };

const slew = (current: number, target: number, dt: number, upPerS: number, downPerS: number): number =>
  current + clamp(target - current, -downPerS * dt, upPerS * dt);

const parts = (share: readonly [number, number, number], ambient: number, beat: number, boost: number): number =>
  share[0] * ambient + share[1] * beat + share[2] * boost;

export interface FlashOptions {
  intensity: number; // Trip Intensity 0..1
  reduce: boolean; // resolved Reduce Flashing
}

/**
 * The one choke point for brightness pulses. Call update(dt) once per rendered frame in every game state with
 * RENDER time; read `out` (same object every frame). Refused requests are dropped, never queued.
 * Ask for 'beat' on every beat for a swell on every beat.
 */
export class FlashGovernor {
  readonly out: TripEffects = createTripEffects();

  private _intensity = 1;
  private _reduce = false;
  private clock = 0;
  private lastOnset = -Infinity;
  /** Accepted since the last update; becomes the visible onset at the next one. */
  private pending: PulseKind | null = null;
  private pendingStrength = 0;
  private kind: PulseKind = 'beat';
  private readonly pulseEnv = new Envelope();
  private readonly prismEnv = new Envelope();
  private prismPending = 0;
  private prismWait = 0;
  private boostTarget = 0;
  private boost = 0;
  private reactive = 0;
  private dropDue = Infinity;
  private hue = 0;
  /** Time since a beat, ignition or drop was last asked for (or boost was on). */
  private sinceDrive = Infinity;
  private ambient = 0;

  constructor(options?: Partial<FlashOptions>) {
    if (options) this.setOptions(options);
  }

  get intensity(): number { return this._intensity; }
  get reduce(): boolean { return this._reduce; }
  /** Slew-limited boost 0..1. Put THIS in TripFrame.boost, never the raw input. */
  get boostLevel(): number { return this.boost; }
  /** Normalized pulse envelope 0..1, for geometry and motion only (brightness uses out.pulse). */
  get envelope(): number { return this.pulseEnv.level; }
  /** Normalized prism / shimmer envelope 0..1; alive under Reduce too. */
  get prismLevel(): number { return this.prismEnv.level; }
  /** The sustained trip layer, 0..1. */
  get ambientLevel(): number { return this.ambient; }

  setOptions(options: Partial<FlashOptions>): void {
    if (options.intensity !== undefined && Number.isFinite(options.intensity)) {
      this._intensity = saturate(options.intensity);
    }
    if (options.reduce !== undefined) this._reduce = options.reduce;
  }

  /**
   * Ask for one pulse. True means it will happen (for 'hud': show the wash now, within the HUD limits).
   * Among requests made before the same update, drop beats boost beats beat beats sky; an accepted 'hud' is final.
   */
  request(kind: PulseKind, strength = 1): boolean {
    if (!(strength > 0)) return false;
    if (kind === 'beat' || kind === 'boost' || kind === 'drop') this.sinceDrive = 0;
    if (this._reduce && kind === 'hud') return false;
    if (kind !== 'drop' && this.dropHeld()) return false;
    if (this.pending !== null) {
      if (this.pending === 'hud' || PRIORITY[kind] <= PRIORITY[this.pending]) return false;
    } else if (this.clock - this.lastOnset < FLASH_MIN_ONSET_SPACING_S - SPACING_EPSILON) {
      return false;
    }
    this.pending = kind;
    this.pendingStrength = Math.min(1, strength);
    if (kind === 'drop') this.dropDue = Infinity;
    return true;
  }

  /** Tell the governor a drop pulse is due in `secondsUntil` (Infinity or NaN: none). It counts down by itself. */
  setDropDue(secondsUntil: number): void {
    this.dropDue = Number.isNaN(secondsUntil) ? Infinity : secondsUntil;
  }

  /** Target boost amount 0..1; the effect follows at no more than full range per BOOST_RAMP_S. */
  setBoost(amount: number): void {
    this.boostTarget = Number.isFinite(amount) ? saturate(amount) : 0;
  }

  /** Portal prism or zone shimmer. Always accepted; it starts on a pulse onset (see the file comment). */
  triggerPrism(strength = 1): boolean {
    this.prismPending = Math.max(this.prismPending, Number.isFinite(strength) ? saturate(strength) : 1);
    return true;
  }

  /** Continuous audio drive for `glow`, -1..1 (0 neutral). */
  setReactive(drive: number): void {
    this.reactive = Number.isFinite(drive) ? clamp(drive, -1, 1) : 0;
  }

  /**
   * Pause, menus, finish: everything eases to neutral over its normal ramps. Nothing snaps. Call it ONCE on the
   * transition (not every frame, which would also cancel prisms triggered meanwhile); keep calling update().
   */
  release(): void {
    if (this.pending !== 'hud') this.pending = null;
    this.prismPending = 0;
    this.prismWait = 0;
    this.pulseEnv.release();
    this.prismEnv.release();
    this.boostTarget = 0;
    this.reactive = 0;
    this.dropDue = Infinity;
    this.sinceDrive = Infinity;
  }

  /** Hard reset to neutral. Only behind a loading screen. Onset spacing is still remembered. */
  reset(): void {
    this.release();
    this.pulseEnv.reset();
    this.prismEnv.reset();
    this.boost = 0;
    this.hue = 0;
    this.ambient = 0;
    Object.assign(this.out, NEUTRAL_TRIP_EFFECTS);
  }

  private dropHeld(): boolean {
    return this.dropDue <= DROP_HOLD_S && this.dropDue >= -DROP_LATE_S;
  }

  /** A waiting prism joins a fresh onset; failing that it takes the next free one. */
  private startPrism(step: number): void {
    if (this.prismPending <= 0) {
      this.prismWait = 0;
      return;
    }
    const since = this.clock - this.lastOnset;
    if (since > PRISM_JOIN_S) {
      this.prismWait += step;
      const beatExpected = this.sinceDrive < PRISM_WAIT_S;
      if (beatExpected && this.prismWait < PRISM_WAIT_S) return;
      if (since < FLASH_MIN_ONSET_SPACING_S - SPACING_EPSILON || this.dropHeld()) return;
      this.lastOnset = this.clock; // it is an onset: pulses keep their distance from it
    }
    this.prismEnv.start(this.prismPending);
    this.prismPending = 0;
    this.prismWait = 0;
  }

  update(dt: number): TripEffects {
    const out = this.out;
    if (!(dt > 0)) return out;
    const step = Math.min(dt, MAX_UPDATE_DT);
    const reduce = this._reduce;
    const i = this._intensity;
    this.clock += step;
    this.dropDue -= step;
    this.sinceDrive = this.boostTarget > 0 ? 0 : this.sinceDrive + step;

    if (this.pending !== null) {
      this.lastOnset = this.clock;
      if (this.pending !== 'hud') { // a HUD wash is drawn by the DOM; it only takes the onset slot
        this.kind = this.pending;
        this.pulseEnv.start(this.pendingStrength);
      }
      this.pending = null;
    }
    this.startPrism(step);
    const attack = reduce ? REDUCE_ATTACK_S : FLASH_ATTACK_S;
    const release = reduce ? REDUCE_RELEASE_S : FLASH_RELEASE_S;
    this.pulseEnv.step(step, attack, release);
    this.prismEnv.step(step, attack, release);

    const boostStep = step / BOOST_RAMP_S;
    this.boost += clamp(this.boostTarget - this.boost, -boostStep, boostStep);
    const ambientStep = step / AMBIENT_RAMP_S;
    const live = this.sinceDrive < AMBIENT_HOLD_S ? 1 : 0;
    this.ambient += clamp(live - this.ambient, -ambientStep, ambientStep);

    const exposurePeak = reduce ? REDUCE_EXPOSURE_PEAK : lerp(EXPOSURE_PEAK[0], EXPOSURE_PEAK[1], i);
    const pulsePeak = reduce ? REDUCE_EXPOSURE_PEAK : lerp(PULSE_PEAK[0], PULSE_PEAK[1], i);
    const bloomPeak = reduce ? REDUCE_BLOOM_PEAK : lerp(BLOOM_PEAK[0], BLOOM_PEAK[1], i);
    const prismPeak = reduce ? REDUCE_PRISM_PEAK : lerp(PRISM_PEAK[0], PRISM_PEAK[1], i);
    const pulse = this.pulseEnv.level;
    const post = this.kind === 'sky' ? 0 : pulse; // a sky pulse brightens materials only
    const ambient = reduce ? 0 : this.ambient;
    const bloomTarget = Math.min(
      reduce ? REDUCE_BLOOM_PEAK : MAX_BLOOM_GAIN,
      post * bloomPeak + this.boost * lerp(BOOST_BLOOM[0], BOOST_BLOOM[1], i)
        + ambient * lerp(AMBIENT_BLOOM[0], AMBIENT_BLOOM[1], i),
    );
    out.pulse = slew(
      out.pulse, pulse * pulsePeak, step, MAX_PULSE / FLASH_ATTACK_S, MAX_PULSE / FLASH_RELEASE_S,
    );
    out.exposureGain = slew(
      out.exposureGain, post * exposurePeak, step,
      MAX_EXPOSURE_GAIN / FLASH_ATTACK_S, MAX_EXPOSURE_GAIN / FLASH_RELEASE_S,
    );
    out.bloomGain = slew(
      out.bloomGain, bloomTarget, step, MAX_BLOOM_GAIN / FLASH_ATTACK_S, MAX_BLOOM_GAIN / FLASH_RELEASE_S,
    );
    out.prismAlpha = slew(
      out.prismAlpha, this.prismEnv.level * prismPeak, step,
      MAX_PRISM_ALPHA / FLASH_ATTACK_S, MAX_PRISM_ALPHA / FLASH_RELEASE_S,
    );
    out.rimTint = slew(
      out.rimTint ?? 0, reduce ? this.prismEnv.level * MAX_RIM_TINT : 0, step,
      MAX_RIM_TINT / REDUCE_ATTACK_S, MAX_RIM_TINT / FLASH_RELEASE_S,
    );

    const amount = lerp(GROOVY_MOTION, 1, i);
    const foldRate = FOLD_MAX / FOLD_MIN_RAMP_S;
    const foldTarget = reduce ? 0 : Math.min(FOLD_MAX, amount * parts(FOLD_PARTS, ambient, post, this.boost));
    out.foldMix = slew(out.foldMix, foldTarget, step, foldRate, foldRate);
    // Under Reduce only boost bends the picture, and only slightly.
    const chromaTarget = reduce
      ? CHROMA_MIN + (CHROMA_REDUCE_MAX - CHROMA_MIN) * amount * this.boost
      : Math.min(CHROMA_MAX, CHROMA_MIN + amount * parts(CHROMA_PARTS, ambient, post, this.boost));
    const chromaRate = (CHROMA_MAX - CHROMA_MIN) / FOLD_MIN_RAMP_S;
    out.chroma = slew(out.chroma, chromaTarget, step, chromaRate, chromaRate);
    const warpTarget = reduce
      ? WARP_REDUCE_MAX * amount * this.boost
      : Math.min(WARP_MAX, amount * parts(WARP_PARTS, ambient, post, this.boost));
    const warpRate = WARP_MAX / FOLD_MIN_RAMP_S;
    out.warp = slew(out.warp, warpTarget, step, warpRate, warpRate);
    const satTarget = reduce
      ? 1 : Math.min(MAX_SATURATION, 1 + amount * parts(SATURATION_PARTS, ambient, post, this.boost));
    const satRate = (MAX_SATURATION - 1) / FOLD_MIN_RAMP_S;
    out.saturation = slew(out.saturation ?? 1, satTarget, step, satRate, satRate);

    const fullRate = lerp(HUE_RATE_MIN_DEG, HUE_RATE_MAX_DEG, i);
    const hueStep = (reduce ? Math.min(REDUCE_HUE_RATE_DEG, fullRate) : fullRate) * DEG * step;
    // Drifts with the ambient layer and races under boost; afterwards returns to unrotated colour the short way.
    const drive = reduce ? this.boost : HUE_AMBIENT_SHARE * this.ambient + (1 - HUE_AMBIENT_SHARE) * this.boost;
    if (drive > 0) this.hue = wrapAngle(this.hue + hueStep * drive);
    else this.hue -= clamp(this.hue, -hueStep, hueStep);
    out.hueRad = this.hue;

    const swing = reduce ? REDUCE_GLOW_SWING : GLOW_SWING;
    out.glow = clamp(
      slew(out.glow, 1 + this.reactive * swing, step, GLOW_SLEW_PER_S, GLOW_SLEW_PER_S), GLOW_MIN, GLOW_MAX,
    );
    return out;
  }
}

/** What a HUD event may show. A refused wash never removes information: the text, chip and sound always remain. */
export interface HudCuePlan {
  wash: boolean;
  washAlpha: number; // 0 when refused
  attackS: number;
  releaseS: number;
  text: true;
  sound: true;
}

/** Ask for a full-screen HUD wash. `strength` 0..1 scales the alpha. Event-rate only (allocates). */
export function planHudCue(governor: FlashGovernor, strength = 1): HudCuePlan {
  const amount = Number.isFinite(strength) ? saturate(strength) : 0;
  const wash = governor.request('hud', amount);
  return {
    wash,
    washAlpha: wash ? HUD_FLASH_MAX_ALPHA * amount : 0,
    attackS: HUD_FLASH_MIN_ATTACK_S,
    releaseS: FLASH_RELEASE_S,
    text: true,
    sound: true,
  };
}

// ───────────────────────────── colour (shader mirrors this) ─────────────────────────────

/** Linear-light RGB. THREE.Color is compatible. */
export interface Rgb { r: number; g: number; b: number }

export const LUMA_R = 0.2126;
export const LUMA_G = 0.7152;
export const LUMA_B = 0.0722;

export function linearLuma(c: Readonly<Rgb>): number {
  return LUMA_R * c.r + LUMA_G * c.g + LUMA_B * c.b;
}

export function redRatio(c: Readonly<Rgb>): number {
  const sum = c.r + c.g + c.b;
  return sum > 0 ? c.r / sum : 0;
}

/** Keeps a colour non-negative. It no longer mutes red (the name is kept for its callers). */
export function safeRgbLinear(color: Readonly<Rgb>, out: Rgb): Rgb {
  out.r = Math.max(0, color.r);
  out.g = Math.max(0, color.g);
  out.b = Math.max(0, color.b);
  return out;
}

const AXIS = 1 / Math.sqrt(3);

/**
 * Hue rotation of a non-negative linear colour about the grey axis:
 *   c cos a + cross(n, c) sin a + n dot(n, c) (1 - cos a), n = normalize(1,1,1), then negatives clipped to 0.
 * Brightness is allowed to move with the hue.
 */
export function rotateHueLinear(color: Readonly<Rgb>, hueRad: number, out: Rgb): Rgb {
  const r = Math.max(0, color.r);
  const g = Math.max(0, color.g);
  const b = Math.max(0, color.b);
  const cos = Math.cos(hueRad);
  const sin = Math.sin(hueRad) * AXIS;
  const grey = ((r + g + b) / 3) * (1 - cos);
  out.r = Math.max(0, r * cos + (b - g) * sin + grey);
  out.g = Math.max(0, g * cos + (r - b) * sin + grey);
  out.b = Math.max(0, b * cos + (g - r) * sin + grey);
  return out;
}

/** Cosine rainbow for the prism: channel = 0.5 + 0.5 cos(2pi (phase - n/3)), n = 0, 1, 2. */
export function prismTint(phase: number, out: Rgb): Rgb {
  const a = Math.PI * 2 * phase;
  out.r = 0.5 + 0.5 * Math.cos(a);
  out.g = 0.5 + 0.5 * Math.cos(a - (Math.PI * 2) / 3);
  out.b = 0.5 + 0.5 * Math.cos(a - (Math.PI * 4) / 3);
  return out;
}

/**
 * The rainbow prism. It is NOT brightness neutral (the name is kept for its callers): the tint takes the pixel to
 * tint * (Y * PRISM_GAIN + PRISM_LIFT), mixed in at `alpha` (at most MAX_PRISM_ALPHA).
 */
export function neutralPrism(color: Readonly<Rgb>, tint: Readonly<Rgb>, alpha: number, out: Rgb): Rgb {
  const r = Math.max(0, color.r);
  const g = Math.max(0, color.g);
  const b = Math.max(0, color.b);
  const tr = Math.max(0, tint.r);
  const tg = Math.max(0, tint.g);
  const tb = Math.max(0, tint.b);
  const tintLuma = LUMA_R * tr + LUMA_G * tg + LUMA_B * tb;
  const a = tintLuma > 1e-4 && Number.isFinite(alpha) ? clamp(alpha, 0, MAX_PRISM_ALPHA) : 0;
  const scale = (LUMA_R * r + LUMA_G * g + LUMA_B * b) * PRISM_GAIN + PRISM_LIFT;
  out.r = r + (tr * scale - r) * a;
  out.g = g + (tg * scale - g) * a;
  out.b = b + (tb * scale - b) * a;
  return out;
}

export function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** '#rrggbb' to linear light. Throws on anything else. */
export function hexToLinear(hex: string, out: Rgb = { r: 0, g: 0, b: 0 }): Rgb {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new RangeError(`not a #rrggbb colour: ${hex}`);
  const n = parseInt(match[1]!, 16);
  out.r = srgbToLinearChannel(((n >> 16) & 255) / 255);
  out.g = srgbToLinearChannel(((n >> 8) & 255) / 255);
  out.b = srgbToLinearChannel((n & 255) / 255);
  return out;
}

/** Every colour passes now that red is not muted; it still throws on a malformed hex. */
export function isRedSafeHex(hex: string): boolean {
  return redRatio(hexToLinear(hex)) <= RED_RATIO_MAX;
}

// ───────────────────────────── pattern rule (no flicker) ─────────────────────────────

/** A repeating pattern a boat drives past. Builders take the object registerPattern returns. */
export interface PatternSpec {
  readonly name: string;
  readonly periodM: number; // distance between repeats along travel
  readonly scrollMps: number; // surface scroll speed; 0 for still scenery
  readonly contrast: number; // adjacent-element relative luminance difference, linear
  readonly area: number; // largest screen fraction its elements cover at once, 0..1
}

/** Fastest travel assumed past a pattern. */
export const PATTERN_TRAVEL_MPS = 125;
/** Slow enough patterns may have ANY contrast. Faster ones would flicker like a strobe unless faint or tiny. */
export const PATTERN_MAX_HZ = 2.5;
/** Just under the contrast at which an alternation counts as a flash (FLASH_MODEL_THRESHOLD). */
export const PATTERN_MAX_CONTRAST = 0.095;
/** Only small thin emitters covering no more than this screen fraction are exempt. */
export const PATTERN_SMALL_AREA = 0.02;
/** Rotating spokes: spoke passages per second. */
export const ROTATION_MAX_HZ = 2.5;

export function patternHz(spec: PatternSpec): number {
  return (PATTERN_TRAVEL_MPS + Math.abs(spec.scrollMps)) / spec.periodM;
}

function patternIsValid(spec: PatternSpec): boolean {
  return Number.isFinite(spec.periodM) && spec.periodM > 0 && Number.isFinite(spec.scrollMps)
    && Number.isFinite(spec.contrast) && spec.contrast >= 0 && Number.isFinite(spec.area) && spec.area >= 0;
}

export function patternIsSafe(spec: PatternSpec): boolean {
  if (!patternIsValid(spec)) return false;
  return spec.area <= PATTERN_SMALL_AREA || spec.contrast <= PATTERN_MAX_CONTRAST + 1e-9
    || patternHz(spec) <= PATTERN_MAX_HZ + 1e-9;
}

const patterns = new Map<string, PatternSpec>();

/**
 * Register a pattern and get the spec to build it from. If it would flicker, its contrast is clamped to
 * PATTERN_MAX_CONTRAST, so a builder MUST take period, scroll and contrast from the returned object.
 */
export function registerPattern(spec: PatternSpec): PatternSpec {
  if (!patternIsValid(spec)) throw new RangeError(`invalid pattern spec: ${spec.name}`);
  const safe: PatternSpec = Object.freeze({
    name: spec.name,
    periodM: spec.periodM,
    scrollMps: spec.scrollMps,
    contrast: patternIsSafe(spec) ? spec.contrast : PATTERN_MAX_CONTRAST,
    area: spec.area,
  });
  patterns.set(safe.name, safe);
  return safe;
}

export function registeredPatterns(): PatternSpec[] {
  return Array.from(patterns.values());
}

/**
 * A warped pattern whose brightness follows one phase: the most cycles per second a point can see is travel speed
 * times the sum of the per-metre phase slopes, plus the sum of the per-second rates (all in cycles).
 */
export function phaseMaxHz(slopesPerM: readonly number[], ratesPerS: readonly number[]): number {
  let hz = 0;
  for (const slope of slopesPerM) hz += Math.abs(slope) * PATTERN_TRAVEL_MPS;
  for (const rate of ratesPerS) hz += Math.abs(rate);
  return hz;
}

export function rotationIsSafe(spokes: number, revPerS: number): boolean {
  return Math.abs(spokes * revPerS) <= ROTATION_MAX_HZ + 1e-9;
}

/** The requested rotation speed, limited so that spoke passages stay within ROTATION_MAX_HZ. */
export function safeRevPerS(spokes: number, revPerS: number): number {
  if (!Number.isFinite(revPerS) || !Number.isFinite(spokes)) return 0;
  const limit = ROTATION_MAX_HZ / Math.max(1, Math.abs(spokes));
  return clamp(revPerS, -limit, limit);
}

/**
 * A smooth swell that peaks on every beat, 0..1, for GEOMETRY and size only (never large-area brightness, which
 * belongs to the governor). `songBeat` is core/beatClock.songBeatAt.
 */
export function beatSwellCurve(songBeat: number): number {
  if (!Number.isFinite(songBeat)) return 0;
  const c = 0.5 + 0.5 * Math.cos(Math.PI * 2 * songBeat);
  return c * c;
}
