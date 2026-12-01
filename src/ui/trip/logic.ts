/** Pure logic and copy for the trip UI (no DOM). Unit tested in tests/uiTrip.test.ts. */
import { DEFAULT_TRIP_INTENSITY } from '../../core/SettingsStore';
import { TRIP_BAND_COUNT, type ZoneKey } from '../../core/trip';
import { clamp01, dialAngle, dialMaxKt } from '../hud/partsBLogic';

// ───────────────────────────── MPH ─────────────────────────────
// HudModel stays in knots; only the readout converts.

export const MPH_PER_KT = 1.15078;
export const mphFromKt = (kt: number): number => (Number.isFinite(kt) && kt > 0 ? kt * MPH_PER_KT : 0);
export const displayMph = (kt: number): number => Math.min(999, Math.round(mphFromKt(kt)));

export interface MphTick { deg: number; major: boolean; mph: number }
/** Ticks every `step` MPH placed on the knot-scaled speed dial. */
export function mphTicks(overdriveKt: number, step = 10, majorEvery = 5): MphTick[] {
  const maxKt = dialMaxKt(overdriveKt);
  const count = Math.floor(mphFromKt(maxKt) / step + 1e-6);
  const out: MphTick[] = [];
  for (let i = 0; i <= count; i++) {
    out.push({ deg: dialAngle((i * step) / MPH_PER_KT / maxKt), major: i % majorEvery === 0, mph: i * step });
  }
  return out;
}

// ───────────────────────────── boost names ─────────────────────────────

export const BOOST_BAR_LABEL = 'HYDRO BOOST';

/** The banner for a boost pickup on a trip course (`pickup` value 0 blue, 1 red, 2 gold). Style 2 is the red one. */
export function tripPickupBanner(kind: number): { readonly text: string; readonly style: 0 | 1 | 2 } {
  if (kind === 1) return { text: 'RED BOOST POD', style: 2 };
  if (kind === 2) return { text: 'APEX GOLD CORE', style: 1 };
  return { text: 'BLUE BOOST POD', style: 0 };
}

// ───────────────────────────── settings ─────────────────────────────

export { DEFAULT_TRIP_INTENSITY };
export const TRIP_INTENSITY_STEP = 0.05;
export const INTENSITY_LOW = 'Groovy';
export const INTENSITY_HIGH = 'Full Ego Death';
export const readIntensity = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : DEFAULT_TRIP_INTENSITY);
export const fmtIntensity = (v: number): string => `${Math.round(v * 100)}%`;
export const intensityWords = (v: number): string =>
  (v <= 0.001 ? INTENSITY_LOW : v >= 0.999 ? INTENSITY_HIGH : fmtIntensity(v));
/** 'auto' (or anything unknown) follows the OS reduced-motion preference. */
export const resolveReduce = (pref: unknown, prefersReducedMotion: boolean): boolean =>
  (typeof pref === 'boolean' ? pref : prefersReducedMotion);

// ───────────────────────────── zones ─────────────────────────────

/**
 * Announces a zone once per entry per lap. It follows the sequence of zones rather than the lap counter (which
 * need not tick on the same frame that mainS wraps): rocking back and forth over a boundary stays silent, and a
 * zone is re-armed only after the player has moved well away from it.
 */
export class ZoneAnnouncer {
  private current = -1;
  private readonly spent = new Set<number>();
  reset(): void { this.current = -1; this.spent.clear(); }
  /** Returns the zone to announce now, or -1. */
  update(index: number, count: number): number {
    if (index < 0 || index === this.current) return -1;
    const left = this.current;
    this.current = index;
    const fresh = !this.spent.has(index);
    for (let i = 0; i < count; i++) if (i !== left || count < 3) this.spent.delete(i);
    this.spent.add(index);
    return fresh ? index : -1;
  }
}

// ───────────────────────────── spectrum ─────────────────────────────

/** Time constants in seconds. Reduce Flashing uses the slower pair (attack at least .12 s). */
export const SPECTRUM_ATTACK = 0.025;
export const SPECTRUM_RELEASE = 0.14;
export const SPECTRUM_ATTACK_CALM = 0.14;
export const SPECTRUM_RELEASE_CALM = 0.35;

/** Smooth the shown bar heights toward the live bands, in place. */
export function stepSpectrum(shown: Float32Array, bands: ArrayLike<number> | undefined, dt: number, calm: boolean): void {
  const d = dt > 0 && dt < 1 ? dt : 0;
  const up = 1 - Math.exp(-d / (calm ? SPECTRUM_ATTACK_CALM : SPECTRUM_ATTACK));
  const down = 1 - Math.exp(-d / (calm ? SPECTRUM_RELEASE_CALM : SPECTRUM_RELEASE));
  for (let i = 0; i < shown.length; i++) {
    const raw = bands ? bands[i] : 0;
    const to = raw !== undefined ? clamp01(raw) : 0;
    const from = shown[i]!;
    shown[i] = from + (to - from) * (to > from ? up : down);
  }
}

// ───────────────────────────── colour ─────────────────────────────

export const ZONE_COLOURS: Readonly<Record<ZoneKey, string>> = {
  melt: '#ff12c8', mobius: '#00f0ff', cathedral: '#ff2a4b', ego: '#ffe000',
};

/** The whole wheel: crimson, orange, gold, lime, cyan, blue, violet, magenta. */
const SPECTRUM_STOPS: readonly (readonly [number, number, number])[] = [
  [255, 23, 68], [255, 106, 0], [255, 208, 0], [125, 255, 26], [0, 240, 255], [47, 91, 255], [138, 43, 255],
  [255, 18, 200],
];
/** One fixed colour per bar (colour never follows the audio): the full rainbow. */
export function spectrumColours(count: number = TRIP_BAND_COUNT): string[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (i / Math.max(1, count - 1)) * (SPECTRUM_STOPS.length - 1);
    const k = Math.min(SPECTRUM_STOPS.length - 2, Math.floor(x));
    const a = SPECTRUM_STOPS[k]!;
    const b = SPECTRUM_STOPS[k + 1]!;
    return `#${[0, 1, 2].map((c) => Math.round(a[c]! + (b[c]! - a[c]!) * (x - k)).toString(16).padStart(2, '0')).join('')}`;
  });
}

// ───────────────────────────── music sources ─────────────────────────────

export const AUDIO_ACCEPT = '.mp3,.wav,audio/mpeg,audio/wav';
const AUDIO_TYPES: readonly string[] = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'];
export const isAcceptedAudioFile = (f: { readonly name?: string; readonly type?: string }): boolean =>
  /\.(mp3|wav)$/i.test(f.name ?? '') || AUDIO_TYPES.includes((f.type ?? '').toLowerCase());

/**
 * A gamepad press is not the user gesture the browser needs to open a file picker. `activation` is
 * navigator.userActivation.isActive; where the browser lacks it, the last-used input device decides.
 */
export const canOpenFilePicker = (activation: boolean | undefined, inputMode: string | undefined): boolean =>
  activation ?? inputMode !== 'pad';

export const TRIP_COPY = {
  title: 'Synesthesia Rapids',
  subtitle: 'Music-Reactive Acid-Trip Rapids',
  tier: 'Bonus · Psychedelic Showcase',
  reduceScope: 'Synesthesia Rapids only',
  reduceAuto: 'Synesthesia Rapids only · following your reduced-motion setting',
  padFile: 'Choose the file with mouse or keyboard',
  fileNote: 'Your music drives the visuals; ramps follow the track pulse.',
  badFile: 'Only .mp3 or .wav files can be loaded',
  micInsecure: 'Microphone needs a secure (https) page',
  locked: 'Click or press a key for sound',
  driveKeys: 'WASD / arrows drive · Shift, J or right Ctrl Hydro Boost · Space or K Surge Vault · '
    + 'R reset · C camera · V / Q look back · Esc / P pause · M mute music',
  drivePad: 'Left stick steer · RT throttle · LT brake · RB / B Hydro Boost · A Surge Vault · '
    + 'Y reset · LB camera · R3 look back · Start pause',
} as const;
