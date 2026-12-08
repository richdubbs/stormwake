/**
 * Per-craft livery "design brief". The painter (liveryPainter.ts) turns spec + Livery colours + this
 * style into the atlas. Every craft file exports one of these. All fields beyond `kind` are optional
 * tuning knobs; the painter must pick tasteful defaults.
 *
 * Distances are in metres in the hull REST frame (see liveryAtlas.ts); z fractions run 0 = bow .. 1 = stern.
 */
export type LiveryKind =
  | 'racing'   // long centreline + flank racing stripes, pin-stripes, solid canvas colours
  | 'hazard'   // industrial: angled hazard chevrons, plate seams, stencil-heavy (Ironclad, Kraken)
  | 'swoosh'   // sweeping curved speed-swooshes sweeping from bow to flanks (Sunrunner, Manta)
  | 'split'    // two-tone split along a sharp diagonal / waterline break
  | 'veins'    // dark stealth panels with thin glowing vein lines in the glow colour (Corsair)
  | 'chrome'   // mostly mirror finish: thin accent lines, minimal decals (Spectre)
  | 'pearl'    // soft gradient pearl panels with fine gold line work (Phantom, champion)
  | 'scales';  // layered scale / fin pattern (Barracuda, Trident)

export interface LiveryStyle {
  kind: LiveryKind;
  /** Race number badge: fraction along the length (0 bow..1 stern) and height (m, hull rest frame). */
  numberAt?: { z: number; y: number; size: number };
  /** Number painted on the foredeck / top panel (z fraction, size in m). */
  deckNumber?: { z: number; size: number };
  /** Air-intake vent / gill slit groups: [zFraction, y, count, lengthMetres]. */
  vents?: ReadonlyArray<readonly [number, number, number, number]>;
  /** Warning stencil texts, e.g. ['NO STEP', 'DANGER JET INTAKE']. */
  stencils?: readonly string[];
  /** Team insignia style. */
  insignia?: 'shield' | 'wing' | 'wave' | 'bolt' | 'skull' | 'crown' | 'trident' | 'serpent' | 'manta';
  /** Stripe widths and positions (metres): meaning depends on `kind`; the painter documents it. */
  stripeWidth?: number;
  stripeGap?: number;
  stripeAngleDeg?: number;
  /** Where the livery's secondary colour sits relative to the waterline (m, rest frame). */
  waterlineY?: number;
  /** Extra seed so two craft of the same kind do not look alike. */
  seed?: number;
}
