/**
 * Every repeating or time-varying light of Kowloon Deluge, registered against src/core/flashSafety.ts.
 *
 * DISTANCE patterns (things a boat drives past) go through `registerPattern`: a pattern is safe when its elements are tiny
 * (area <= 0.02), faint (contrast <= 0.095) or slow (125 m/s over its period <= 2.5 Hz). TIME rates (a pulsing sign, a
 * swaying lamp, an arcing transformer, a rotating searchlight) are plain numbers here so the module builders and
 * tests/kowloon-flash.test.ts read the same constants: pulsing neon is a slow swell, never a strobe.
 *
 * The one thing this course cannot fix from its own files is the shared storm lightning (rendering/WeatherLightning.ts): its
 * strokes follow each other 0.07-0.19 s apart. tests/kowloon-flash.test.ts measures it and the report lists it.
 */
import { FLASH_ATTACK_S, FLASH_MIN_ONSET_SPACING_S, FLASH_RELEASE_S, LAMP_MAX_HZ, registerPattern } from '../../../core/flashSafety';

export const KOW_PATTERNS = {
  /** Neon edge posts, one every 24 m per side (8 m on corners, squeezes and drops). Tiny elements. */
  posts: registerPattern({ name: 'kowloon:posts', periodM: 24, scrollMps: 0, contrast: 1, area: 0.006 }),
  postsDense: registerPattern({ name: 'kowloon:postsDense', periodM: 8, scrollMps: 0, contrast: 1, area: 0.006 }),
  /** Wall studs (waterline lamps) every 6 m. */
  studs: registerPattern({ name: 'kowloon:studs', periodM: 6, scrollMps: 0, contrast: 0.9, area: 0.002 }),
  /** Lit windows of the facades: tiny elements on a 5 m grid. */
  windows: registerPattern({ name: 'kowloon:windows', periodM: 5, scrollMps: 0, contrast: 0.7, area: 0.012 }),
  /** The traffic gantries of the boulevard, one per 95 m: 1.3 Hz at 125 m/s. */
  gantries: registerPattern({ name: 'kowloon:gantries', periodM: 95, scrollMps: 0, contrast: 1, area: 0.3 }),
  /** Hanging lanterns of the market: tiny, 14 m apart. */
  lanterns: registerPattern({ name: 'kowloon:lanterns', periodM: 14, scrollMps: 0, contrast: 0.9, area: 0.004 }),
  /** Corner chevrons: three boards per corner, 25 m apart (5 Hz of passage, tiny area each). */
  arrows: registerPattern({ name: 'kowloon:arrows', periodM: 25, scrollMps: 0, contrast: 1, area: 0.012 }),
  /** Stacked containers: neighbours chosen at similar luminance (faint contrast, as the pattern rule asks for large areas). */
  containers: registerPattern({ name: 'kowloon:containers', periodM: 12.2, scrollMps: 0, contrast: 0.09, area: 0.4 }),
  /** Neon sign boards of the boulevard, 60 m apart and large: 2 Hz of passage. */
  signs: registerPattern({ name: 'kowloon:signs', periodM: 60, scrollMps: 0, contrast: 1, area: 0.1 }),
  /** Searchlight cones standing over the harbor: a few, 200 m apart. */
  beams: registerPattern({ name: 'kowloon:beams', periodM: 200, scrollMps: 0, contrast: 0.6, area: 0.15 }),
  /** Buoy lamps of the landing basin. */
  buoys: registerPattern({ name: 'kowloon:buoys', periodM: 40, scrollMps: 0, contrast: 0.9, area: 0.004 }),
} as const;

/**
 * Time rates, all in Hz (cycles per second). `neonSwellHz` is the slow pulse of every neon sign and strip; the lamp swell and
 * the sway are slower still. No rate here comes near LAMP_MAX_HZ (2.5).
 */
export const KOW_RATES = {
  neonSwellHz: 0.6,
  signSwellHz: 0.45,
  lanternSwellHz: 0.3,
  chevronChaseHz: 0.7,
  gantryChaseHz: 0.5,
  /** Highest pulse-strip speed used anywhere (fx.pulseStrip speed = Hz). */
  maxStripSpeed: 0.8,
  /** Transformer arcs of the lap-1/2 tell and of the collapse: onsets this far apart (s), each a smooth burst. */
  arcOnsetSpacingS: 0.62,
  arcAttackS: FLASH_ATTACK_S,
  arcReleaseS: FLASH_RELEASE_S,
  /** Beacon on the crane jibs and the monorail piers: one slow blink every 3.2 s. */
  beaconBlinkHz: 1 / 3.2,
  /** Searchlights: revolutions per second of one rig, and how many beams (spokes) it has. */
  searchlightRevPerS: 1 / 48,
  searchlightBeams: 2,
  /** Flame-like flicker of lanterns and fires (smooth noise, the fastest component). */
  flickerHz: 1.6,
} as const;

/** The highest rate of any time-varying light of the course, Hz. */
export function fastestRateHz(): number {
  const r = KOW_RATES;
  return Math.max(
    r.neonSwellHz, r.signSwellHz, r.lanternSwellHz, r.chevronChaseHz, r.gantryChaseHz, r.maxStripSpeed, r.beaconBlinkHz,
    r.flickerHz, 1 / r.arcOnsetSpacingS, r.searchlightRevPerS * r.searchlightBeams,
  );
}

export { LAMP_MAX_HZ, FLASH_MIN_ONSET_SPACING_S };

/**
 * A burst envelope (0..1) for an arcing transformer or a snapping cable at time `t`: onsets every `arcOnsetSpacingS` seconds in
 * pairs, each one a smooth attack and release, so two arcs never come closer than FLASH_MIN_ONSET_SPACING_S and the light never
 * strobes. `gap` is the quiet pause (s) between pairs.
 */
export function arcEnvelope(t: number, phase = 0, gap = 1.6): number {
  const sp = KOW_RATES.arcOnsetSpacingS;
  const period = sp * 2 + gap;
  const x = (((t + phase) % period) + period) % period;
  const bump = (d: number): number => {
    if (d < 0) return 0;
    if (d < KOW_RATES.arcAttackS) { const u = d / KOW_RATES.arcAttackS; return u * u * (3 - 2 * u); }
    const r = (d - KOW_RATES.arcAttackS) / KOW_RATES.arcReleaseS;
    return r >= 1 ? 0 : 1 - r * r * (3 - 2 * r);
  };
  return Math.max(bump(x), 0.85 * bump(x - sp));
}
