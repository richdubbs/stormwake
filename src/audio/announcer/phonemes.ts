/**
 * Phoneme inventory for the closed-vocabulary announcer synthesiser. Formant targets are the
 * well-known Klatt (1980) male values (Table III of "Software for a cascade/parallel formant
 * synthesizer"), lightly tuned for a loud, forward, bellowed delivery. Frequencies in Hz.
 */
export type Triple = readonly [number, number, number];

export type PhClass =
  | 'vowel' | 'diph' | 'nasal' | 'glide' | 'liquid'
  | 'fric' | 'stop' | 'affr' | 'h' | 'glottal' | 'pause';

export type Place = 'lab' | 'alv' | 'vel' | 'pal' | 'den';

/** One resonance of a noise spectrum: centre Hz, bandwidth Hz, gain dB (relative). */
export type NoiseBand = readonly [number, number, number];

export interface PhonemeDef {
  cls: PhClass;
  /** True when the vocal folds vibrate through (most of) the segment. */
  voiced: boolean;
  /** F1..F3 steady-state target (diphthongs: onset target). */
  f: Triple;
  /** B1..B3. */
  b: Triple;
  /** Diphthong offglide target. */
  f2?: Triple;
  b2?: Triple;
  /** Voicing level relative to a stressed vowel (1.0). */
  av: number;
  place?: Place;
  /** Nasal murmur: [pole Hz, zero Hz]. */
  nasal?: readonly [number, number];
  /** Frication spectrum (fricatives, affricates, plosive bursts). */
  noise?: ReadonlyArray<NoiseBand>;
  /** Frication level relative to the calibrated reference (voiceless /s/ = 1). */
  nlevel?: number;
  /** Default release-noise (burst + frication) length in ms (stops). */
  burstMs?: number;
  /** Default duration in ms when a script does not give one. */
  dur: number;
}

/** F4/F5 and their bandwidths are fixed (Klatt). */
export const F4 = 3300;
export const F5 = 3750;
export const B4 = 250;
export const B5 = 200;

const V = (f: Triple, b: Triple, dur: number, av = 1): PhonemeDef => ({ cls: 'vowel', voiced: true, f, b, av, dur });
const D = (f: Triple, b: Triple, f2: Triple, b2: Triple, dur: number): PhonemeDef =>
  ({ cls: 'diph', voiced: true, f, b, f2, b2, av: 1, dur });

// frication spectra
const S_NOISE: ReadonlyArray<NoiseBand> = [[4300, 1400, -3], [6000, 1500, 0], [7800, 2200, -2]];
const SH_NOISE: ReadonlyArray<NoiseBand> = [[2300, 650, -5], [3000, 750, 0], [4400, 1500, -9], [6600, 2200, -20]];
const F_NOISE: ReadonlyArray<NoiseBand> = [[1200, 2500, 5], [3500, 3500, 1], [7000, 5000, -7]];
const TH_NOISE: ReadonlyArray<NoiseBand> = [[1800, 3000, 3], [4500, 3500, 0], [8000, 5000, -6]];

export const PHONEMES: Readonly<Record<string, PhonemeDef>> = {
  // ── monophthongs ──
  iy: V([310, 2020, 2960], [110, 200, 400], 150),
  ih: V([400, 1800, 2570], [110, 100, 140], 100),
  eh: V([530, 1680, 2500], [110, 90, 200], 120),
  ae: V([620, 1660, 2430], [110, 150, 320], 160),
  aa: V([700, 1220, 2600], [110, 80, 160], 160),
  ao: V([600, 990, 2570], [110, 80, 120], 160),
  uh: V([450, 1100, 2350], [110, 100, 80], 100),
  uw: V([350, 1250, 2200], [110, 110, 140], 150),
  ah: V([620, 1220, 2550], [110, 60, 140], 110),
  er: V([470, 1270, 1540], [110, 70, 110], 140),
  ax: V([500, 1500, 2500], [110, 100, 150], 70, 0.9),
  // ── diphthongs ──
  ey: D([480, 1720, 2520], [110, 100, 200], [330, 2020, 2600], [110, 150, 250], 230),
  ay: D([660, 1200, 2550], [110, 80, 160], [400, 1800, 2570], [110, 100, 160], 250),
  aw: D([640, 1230, 2550], [110, 80, 160], [420, 940, 2350], [110, 90, 100], 250),
  oy: D([550, 960, 2400], [110, 80, 120], [360, 1820, 2450], [110, 120, 200], 260),
  ow: D([540, 1100, 2300], [110, 90, 110], [450, 900, 2300], [110, 90, 110], 220),
  // ── glides / liquids ──
  w: { cls: 'glide', voiced: true, f: [290, 610, 2150], b: [55, 80, 60], av: 0.8, dur: 70 },
  y: { cls: 'glide', voiced: true, f: [260, 2070, 3020], b: [45, 250, 500], av: 0.8, dur: 60 },
  r: { cls: 'liquid', voiced: true, f: [310, 1060, 1380], b: [75, 100, 120], av: 0.85, dur: 70 },
  l: { cls: 'liquid', voiced: true, f: [330, 1050, 2880], b: [60, 100, 280], av: 0.8, dur: 70 },
  // ── nasals (murmur formants; pole/zero give the antiresonance) ──
  m: { cls: 'nasal', voiced: true, f: [330, 1270, 2130], b: [150, 300, 300], av: 0.6, place: 'lab', nasal: [280, 1050], dur: 80 },
  n: { cls: 'nasal', voiced: true, f: [330, 1340, 2470], b: [150, 300, 300], av: 0.6, place: 'alv', nasal: [280, 1700], dur: 75 },
  ng: { cls: 'nasal', voiced: true, f: [330, 2300, 2750], b: [150, 300, 300], av: 0.6, place: 'vel', nasal: [280, 2900], dur: 85 },
  // ── fricatives (formants listed are the locus carried into the neighbouring vowel) ──
  s: { cls: 'fric', voiced: false, f: [250, 1750, 2800], b: [90, 150, 200], av: 0, place: 'alv', noise: S_NOISE, nlevel: 0.92, dur: 110 },
  z: { cls: 'fric', voiced: true, f: [250, 1750, 2800], b: [90, 150, 200], av: 0.42, place: 'alv', noise: S_NOISE, nlevel: 0.3, dur: 90 },
  sh: { cls: 'fric', voiced: false, f: [250, 1650, 2300], b: [90, 150, 200], av: 0, place: 'pal', noise: SH_NOISE, nlevel: 3.4, dur: 120 },
  zh: { cls: 'fric', voiced: true, f: [250, 1650, 2300], b: [90, 150, 200], av: 0.42, place: 'pal', noise: SH_NOISE, nlevel: 1.0, dur: 90 },
  f: { cls: 'fric', voiced: false, f: [250, 1000, 2200], b: [90, 150, 200], av: 0, place: 'lab', noise: F_NOISE, nlevel: 0.3, dur: 100 },
  v: { cls: 'fric', voiced: true, f: [250, 1000, 2200], b: [90, 150, 200], av: 0.38, place: 'lab', noise: F_NOISE, nlevel: 0.035, dur: 70 },
  th: { cls: 'fric', voiced: false, f: [250, 1400, 2500], b: [90, 150, 200], av: 0, place: 'den', noise: TH_NOISE, nlevel: 0.16, dur: 90 },
  dh: { cls: 'fric', voiced: true, f: [250, 1400, 2500], b: [90, 150, 200], av: 0.38, place: 'den', noise: TH_NOISE, nlevel: 0.06, dur: 60 },
  h: { cls: 'h', voiced: false, f: [500, 1500, 2500], b: [150, 150, 200], av: 0, dur: 80 },
  // ── plosives: `dur` in a script is the CLOSURE length; burst + aspiration are appended ──
  p: { cls: 'stop', voiced: false, f: [230, 950, 2150], b: [90, 150, 200], av: 0, place: 'lab', nlevel: 1.2, burstMs: 14, dur: 60,
    noise: [[800, 1200, 10], [2000, 1800, 2], [4000, 3000, -6]] },
  t: { cls: 'stop', voiced: false, f: [250, 1750, 2800], b: [90, 150, 200], av: 0, place: 'alv', nlevel: 1.3, burstMs: 26, dur: 55,
    noise: [[3600, 1300, -2], [5400, 1700, 0], [7400, 2400, -3]] },
  k: { cls: 'stop', voiced: false, f: [230, 1700, 2400], b: [90, 150, 200], av: 0, place: 'vel', nlevel: 4.5, burstMs: 28, dur: 60,
    noise: [[1800, 700, 4], [2800, 800, 2], [4200, 1800, -14]] },
  b: { cls: 'stop', voiced: true, f: [220, 950, 2150], b: [80, 150, 200], av: 0.12, place: 'lab', nlevel: 0.25, burstMs: 8, dur: 50,
    noise: [[900, 1100, 0], [2300, 1800, -6], [4200, 3000, -12]] },
  d: { cls: 'stop', voiced: true, f: [250, 1750, 2800], b: [80, 150, 200], av: 0.12, place: 'alv', nlevel: 0.45, burstMs: 14, dur: 50,
    noise: [[3600, 1300, -2], [5400, 1700, 0], [7400, 2400, -3]] },
  g: { cls: 'stop', voiced: true, f: [220, 1700, 2400], b: [80, 150, 200], av: 0.12, place: 'vel', nlevel: 0.4, burstMs: 18, dur: 50,
    noise: [[1800, 700, 0], [2800, 800, -2], [4200, 1800, -12]] },
  // ── affricates: `dur` = closure; frication follows (length from `asp`) ──
  ch: { cls: 'affr', voiced: false, f: [250, 1650, 2300], b: [90, 150, 200], av: 0, place: 'pal', noise: SH_NOISE, nlevel: 2.8, dur: 40 },
  jh: { cls: 'affr', voiced: true, f: [250, 1650, 2300], b: [90, 150, 200], av: 0.12, place: 'pal', noise: SH_NOISE, nlevel: 0.6, dur: 35 },
  // ── glottal stop and silence ──
  q: { cls: 'glottal', voiced: false, f: [500, 1500, 2500], b: [100, 100, 150], av: 0, dur: 25 },
  sil: { cls: 'pause', voiced: false, f: [500, 1500, 2500], b: [100, 100, 150], av: 0, dur: 80 },
};

/** Phoneme symbols with a steady-state vowel target, used by the acoustic tests. */
export const MONOPHTHONGS = ['iy', 'ih', 'eh', 'ae', 'aa', 'ao', 'uh', 'uw', 'ah', 'er'] as const;
