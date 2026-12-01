/**
 * Pure logic behind the settings drawer: preset descriptions, value <-> slider conversions, tab and
 * option cycling, the reset-confirm state machine and the controls matrix (spec 2.6). No DOM here so
 * everything is covered by tests/uiSettings.test.ts.
 */
import { highQualityDescription } from '../../core/quality';
import { SettingsStore, type Settings } from '../../core/SettingsStore';
import type { AudioMix, QualityPreset } from '../../core/types';

// ───────────────────────────── generic helpers ─────────────────────────────

/** Next index in a ring of `n` items; `dir` is +1 / -1 (any integer works). */
export function cycleIndex(i: number, dir: number, n: number): number {
  if (n <= 0) return 0;
  return (((i + dir) % n) + n) % n;
}

/** Next value in a ring of options (unknown current value starts from the first). */
export function cycleValue<T>(options: readonly T[], cur: T, dir: number): T {
  const i = options.indexOf(cur);
  return options[cycleIndex(i < 0 ? 0 : i, dir, options.length)]!;
}

const clampN = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

// ───────────────────────────── tabs ─────────────────────────────

export const SETTINGS_TABS = [
  { id: 'graphics', label: 'GRAPHICS' },
  { id: 'audio', label: 'AUDIO' },
  { id: 'gameplay', label: 'GAMEPLAY' },
  { id: 'controls', label: 'CONTROLS' },
] as const;
export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

/** Tab index after a bumper press (tabLeft = -1, tabRight = +1); wraps around. */
export function stepTab(i: number, dir: number): number {
  return cycleIndex(i, dir, SETTINGS_TABS.length);
}

// ───────────────────────────── graphics ─────────────────────────────

/** Heaviest first. 'extreme' is HIGH QUALITY; 'high' is HIGH PERFORMANCE, where every launch starts. */
export const QUALITY_PRESETS: readonly QualityPreset[] = ['extreme', 'ultra', 'high', 'medium', 'low'];
export const QUALITY_LABELS: Readonly<Record<QualityPreset, string>> = {
  extreme: 'HIGH QUALITY', ultra: 'ULTRA', high: 'HIGH', medium: 'MEDIUM', low: 'LOW',
};

/** Spec 10.1 item 4, verbatim in content. HIGH QUALITY's text names only the extras that are really on. */
const PRESET_DESCRIPTIONS: Readonly<Record<Exclude<QualityPreset, 'extreme'>, string>> = {
  ultra: '3-cascade FFT, 512×512 SWE, SSR + GTAO + Bloom + 130k particles, 2048 CSM',
  high: '3-cascade FFT, 512×512 SWE, SSR + Bloom + 80k particles',
  medium: '2-cascade FFT, 256×256 SWE, Bloom + 40k particles, 1024 CSM',
  low: 'Analytical waves + light bloom + 15k particles',
};

/** One line of plain-language guidance shown under the spec text. */
const PRESET_HINTS: Readonly<Record<QualityPreset, string>> = {
  extreme: 'For RTX 5060-class GPUs or better. Heavier than Ultra and uses more video memory.',
  ultra: 'Heavy effects for high-end GPUs.',
  high: 'Recommended for most modern GPUs.',
  medium: 'Balanced for integrated and older GPUs.',
  low: 'Highest frame rate on modest hardware.',
};

export function isQualityPreset(v: unknown): v is QualityPreset {
  return typeof v === 'string' && (QUALITY_PRESETS as readonly string[]).includes(v);
}

export function presetDescription(p: QualityPreset): string {
  const preset = isQualityPreset(p) ? p : 'high';
  return preset === 'extreme' ? highQualityDescription() : PRESET_DESCRIPTIONS[preset];
}

/** The name on the spec card: the two presets of the in-game switch go by the switch's names. */
export function presetTitle(p: QualityPreset): string {
  const preset = isQualityPreset(p) ? p : 'high';
  return preset === 'high' ? 'HIGH PERFORMANCE' : QUALITY_LABELS[preset];
}

export function presetHint(p: QualityPreset): string {
  return PRESET_HINTS[isQualityPreset(p) ? p : 'high'];
}

/** Fidelity tier 1 (LOW) .. 5 (HIGH QUALITY), for the little pip meter. */
export function presetTier(p: QualityPreset): number {
  const i = QUALITY_PRESETS.indexOf(isQualityPreset(p) ? p : 'high');
  return QUALITY_PRESETS.length - i;
}

export const RES_MIN = 0.6;
/** The pipeline's ceiling. Above 1.25x it supersamples (and caps the pixel buffer); a save loads at 1.25x at most. */
export const RES_MAX = 2;
export const RES_STEP = 0.05;
/** Number of slider steps between min and max (for the LED-segment overlay). */
export const RES_STEPS = Math.round((RES_MAX - RES_MIN) / RES_STEP);

/** Clamp to the allowed range and snap to the 0.05 grid. Non-finite input falls back to 1.0x. */
export function snapResolutionScale(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return round6(clampN(Math.round(v / RES_STEP) * RES_STEP, RES_MIN, RES_MAX));
}

export function formatResolutionScale(v: number): string {
  return `${snapResolutionScale(v).toFixed(2)}x`;
}

/**
 * Extra caption line while the frame is drawn larger than the slider says (HIGH QUALITY supersampling; `factor` is
 * what the renderer reports in rendering/drawScale.ts). '' when it does not apply or would show the same number.
 */
export function supersampleNote(scale: number, factor: number): string {
  if (!(factor > 1)) return '';
  const shown = formatResolutionScale(scale);
  const drawn = `${(snapResolutionScale(scale) * factor).toFixed(2)}x`;
  return drawn === shown ? '' : `HIGH QUALITY supersamples: ${shown} really draws at ${drawn}.`;
}

/** Scale -> 0..1 slider position. */
export function resolutionToT(v: number): number {
  return (snapResolutionScale(v) - RES_MIN) / (RES_MAX - RES_MIN);
}

/** 0..1 slider position -> snapped scale. */
export function tToResolution(t: number): number {
  return snapResolutionScale(RES_MIN + clampN(t, 0, 1) * (RES_MAX - RES_MIN));
}

// ───────────────────────────── audio ─────────────────────────────

export const VOLUME_STEP = 5;
export const VOLUME_ROWS: readonly { key: keyof AudioMix; label: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'sfx', label: 'SFX' },
  { key: 'engine', label: 'Engine' },
  { key: 'music', label: 'Music' },
  { key: 'announcer', label: 'Announcer' },
];

/** 0..1 volume -> slider percent on the 5% grid. */
export function volumeToPercent(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return clampN(Math.round((v * 100) / VOLUME_STEP) * VOLUME_STEP, 0, 100);
}

/** Slider percent (0..100) -> 0..1 volume. */
export function percentToVolume(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return round6(clampN(Math.round(p / VOLUME_STEP) * VOLUME_STEP, 0, 100) / 100);
}

export const formatPercent = (p: number): string => `${Math.round(p)}%`;

/** A complete AudioMix with one channel replaced (never a partial object). */
export function withVolume(mix: AudioMix, key: keyof AudioMix, volume01: number): AudioMix {
  return { ...mix, [key]: clampN(volume01, 0, 1) };
}

// ───────────────────────────── gameplay ─────────────────────────────

export const CAMERA_OPTIONS = [
  { value: 'chase', label: 'CHASE' },
  { value: 'close', label: 'CLOSE' },
  { value: 'bow', label: 'BOW' },
] as const;
export type CameraKey = (typeof CAMERA_OPTIONS)[number]['value'];

export function cameraModeToKey(mode: number): CameraKey {
  const i = Number.isFinite(mode) ? clampN(Math.round(mode), 0, CAMERA_OPTIONS.length - 1) : 0;
  return CAMERA_OPTIONS[i]!.value;
}

export function cameraKeyToMode(k: CameraKey): number {
  const i = CAMERA_OPTIONS.findIndex((o) => o.value === k);
  return i < 0 ? 0 : i;
}

/** The store's own defaults (read from a throwaway store so they can never drift out of sync). */
export function defaultSettings(): Settings {
  const s = new SettingsStore({ getItem: () => null, setItem: () => undefined }).settings;
  return { ...s, volumes: { ...s.volumes } };
}

export const RESET_ARM_MS = 3000;
/** A second press this soon after arming is a double tap, not a confirmation: it is ignored. */
export const RESET_MIN_GAP_MS = 350;

export interface ResetPress {
  /** Arm timestamp to carry into the next call (null = disarmed). */
  armedAt: number | null;
  /** True when this press confirms the reset. */
  fire: boolean;
  /** True when the press was swallowed as a double tap (state unchanged, nothing to repaint). */
  ignored: boolean;
}

/**
 * Confirm-arming for "Reset to defaults". The first press arms and starts the clock. A second press less than
 * `minGapMs` later is a double tap and is ignored (the armed state is kept). A second press between `minGapMs`
 * and `windowMs` fires; a later one just re-arms. `armedAt` is the previous result's value.
 */
export function pressReset(
  armedAt: number | null, now: number, windowMs = RESET_ARM_MS, minGapMs = RESET_MIN_GAP_MS,
): ResetPress {
  if (armedAt !== null && now >= armedAt) {
    const dt = now - armedAt;
    if (dt < minGapMs) return { armedAt, fire: false, ignored: true };
    if (dt <= windowMs) return { armedAt: null, fire: true, ignored: false };
  }
  return { armedAt: now, fire: false, ignored: false };
}

// ───────────────────────────── controls matrix (spec 2.6 + InputManager) ─────────────────────────────
//
// SHARED DATA: the pause screen (or any other screen) can render the same table with
//   DRIVE_BINDINGS / MENU_BINDINGS / PHOTO_BINDINGS   the rows below (stable names; spec-2.6 rows are exact)
//   keycaps(row.keys), padChips(row.pad)              ../art/settingsGlyphs.ts, return ready-made DOM nodes
//   GLYPH_CSS                                         register once: ctx.addStyle('settings-glyphs', GLYPH_CSS)
// Keycap labels are plain strings, gamepad glyphs are PadGlyphId values; nothing here touches the DOM.

/** Gamepad glyph ids; settingsGlyphs.ts maps each to an Xbox / PlayStation chip. */
export type PadGlyphId =
  | 'RT' | 'LT' | 'RB' | 'LB' | 'A' | 'B' | 'X' | 'Y'
  | 'LSX' | 'LSY' | 'LS' | 'RS' | 'R3' | 'START' | 'BACK' | 'DPAD' | 'DPADX' | 'DPADY';

export interface BindingRow {
  readonly id: string;
  readonly action: string;
  /** Keycap labels, in display order. */
  readonly keys: readonly string[];
  readonly pad: readonly PadGlyphId[];
  /** One-sentence feel note shown for the focused row (already trimmed from the spec text). */
  readonly feel: string;
}

/** The ten driving actions of spec 2.6 (keys exactly as specified; D-pad chips added from InputManager). */
export const DRIVE_BINDINGS: readonly BindingRow[] = [
  { id: 'throttle', action: 'Throttle', keys: ['W', '↑'], pad: ['RT'],
    feel: 'Progressive x^1.25 curve for a silky low-speed launch and instant full-power punch.' },
  { id: 'brake', action: 'Brake / Reverse', keys: ['S', '↓'], pad: ['LT'],
    feel: 'Water-brake flap deceleration and instant reverse thrust below 5 kt. Feeds Super Start and Dive-Vault.' },
  { id: 'steer', action: 'Steer / Air Roll-Yaw', keys: ['A', 'D', '←', '→'], pad: ['LSX', 'DPADX'],
    feel: 'Exponential curve with a 0.08 deadzone and 45 ms anti-twitch smoothing. The D-pad steers too.' },
  { id: 'pitch', action: 'Air Pitch', keys: ['W', 'S', '↑', '↓'], pad: ['LSY', 'DPADY'],
    feel: 'Airborne only. Trim the bow to the water slope. Keys held at take-off don’t count: press again.' },
  { id: 'overdrive', action: 'Overdrive', keys: ['SHIFT', 'J', 'R CTRL'], pad: ['RB', 'B'],
    feel: 'Hold to engage Overdrive Morph and Aegis Hull. Release to coast cleanly in Overspeed.' },
  { id: 'vault', action: 'Surge Vault', keys: ['SPACE', 'K'], pad: ['A'],
    feel: 'Tap for a low hop, hold up to 250 ms for max loft. Chains with Brake into Boost.' },
  { id: 'reset', action: 'Instant Reset', keys: ['R'], pad: ['Y', 'BACK'],
    feel: 'Zero-latency snap back to the spline center, facing forward at 25 kt.' },
  { id: 'camera', action: 'Camera View', keys: ['C'], pad: ['LB'],
    feel: 'Cycles Dynamic Arcade Chase, Close Action Cam and Bow Waterline Cam.' },
  { id: 'lookback', action: 'Look Back', keys: ['V', 'Q'], pad: ['R3'],
    feel: 'Instant zero-lag 180° glance at the trailing pack and wakes.' },
  { id: 'pause', action: 'Pause / Photo Mode', keys: ['ESC', 'P'], pad: ['START'],
    feel: 'Freezes the simulation. Includes free-orbit Photo Mode with depth of field and shutter freeze.' },
];

/** Menu navigation (InputManager nav bindings). */
export const MENU_BINDINGS: readonly BindingRow[] = [
  { id: 'nav', action: 'Navigate', keys: ['WASD', 'ARROWS'], pad: ['DPAD', 'LS'],
    feel: 'Move the highlight. Hold to repeat; left and right adjust sliders and options.' },
  { id: 'confirm', action: 'Confirm', keys: ['ENTER', 'NUM ↵', 'SPACE'], pad: ['A'],
    feel: 'Activate the highlighted control. Numpad Enter works like Enter.' },
  { id: 'start', action: 'Start / Launch', keys: ['ENTER', 'NUM ↵'], pad: ['START'],
    feel: 'Title prompts and Launch buttons. Enter sends Confirm, then Start.' },
  { id: 'back', action: 'Back / Close', keys: ['ESC', 'BKSP'], pad: ['B'],
    feel: 'Close this drawer, or go back one screen.' },
  { id: 'tabprev', action: 'Previous Page', keys: ['Q', '[', 'SHIFT TAB'], pad: ['LB'],
    feel: 'Previous tab or mode. Hold Shift with Tab, or use the left bracket.' },
  { id: 'tabnext', action: 'Next Page', keys: ['E', ']', 'TAB'], pad: ['RB'],
    feel: 'Next tab or mode. Tab and the right bracket work too.' },
  { id: 'morph', action: 'Morph Preview', keys: ['T'], pad: ['X', 'Y'],
    feel: 'Boat select only: toggle the Overdrive Morph preview.' },
  { id: 'settings', action: 'Settings', keys: ['O'], pad: [],
    feel: 'Open or close this drawer from any menu, or use the gear button.' },
];

/** Photo mode (InputManager look bindings + PhotoScreen keys). Positive zoom = dolly out (E / X, LT). */
export const PHOTO_BINDINGS: readonly BindingRow[] = [
  { id: 'orbit', action: 'Orbit', keys: ['WASD', 'ARROWS'], pad: ['RS'],
    feel: 'Swing the free camera around the boat. Mouse drag orbits too.' },
  { id: 'zoom', action: 'Zoom In / Out', keys: ['Q', 'Z', 'E', 'X'], pad: ['RT', 'LT'],
    feel: 'Q or Z dolly in, E or X dolly out. RT dollies in, LT out. The mouse wheel zooms too.' },
  { id: 'hideui', action: 'Hide UI', keys: ['H'], pad: [],
    feel: 'Fade out the photo-mode interface for a clean frame. Any other key brings it back.' },
  { id: 'capture', action: 'Capture', keys: ['ENTER', 'SPACE'], pad: ['A'],
    feel: 'Take the shot while the camera is live. Numpad Enter works too.' },
  { id: 'controls', action: 'Photo Controls', keys: ['T'], pad: ['X', 'Y'],
    feel: 'Switch between orbiting the camera and the field of view, depth of field and exposure panel.' },
];

/** Longest feel note the viewer shows before trimming (the strip also clamps to two lines). */
export const FEEL_MAX_CHARS = 110;

/** Trim to `max` characters at a word boundary with an ellipsis (no-op when it already fits). */
export function truncateNote(text: string, max: number): string {
  if (max < 2 || text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  const body = (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?-]+$/, '');
  return `${body}…`;
}
