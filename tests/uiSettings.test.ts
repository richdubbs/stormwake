import { describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/core/SettingsStore';
import { highQualityDescription } from '../src/core/quality';
import type { AudioMix, QualityPreset } from '../src/core/types';
import { PAD_GLYPHS } from '../src/ui/art/settingsGlyphs';
import {
  CAMERA_OPTIONS, DRIVE_BINDINGS, FEEL_MAX_CHARS, MENU_BINDINGS, PHOTO_BINDINGS, QUALITY_LABELS, QUALITY_PRESETS, RES_MAX,
  RES_MIN, RES_STEP, RES_STEPS, RESET_ARM_MS, RESET_MIN_GAP_MS, SETTINGS_TABS, VOLUME_ROWS, VOLUME_STEP, cameraKeyToMode, cameraModeToKey,
  cycleIndex, cycleValue, defaultSettings, formatPercent, formatResolutionScale, isQualityPreset, percentToVolume,
  presetDescription, presetHint, presetTier, presetTitle, pressReset, resolutionToT, snapResolutionScale, stepTab, supersampleNote,
  tToResolution, truncateNote, volumeToPercent, withVolume,
} from '../src/ui/art/settingsLogic';

describe('quality presets (spec 10.1 item 4)', () => {
  it('lists the five presets best to worst with upper-case labels', () => {
    expect(QUALITY_PRESETS).toEqual(['extreme', 'ultra', 'high', 'medium', 'low']);
    expect(QUALITY_PRESETS.map((p) => QUALITY_LABELS[p])).toEqual(['HIGH QUALITY', 'ULTRA', 'HIGH', 'MEDIUM', 'LOW']);
    expect(QUALITY_PRESETS.map(presetTitle)).toEqual(['HIGH QUALITY', 'ULTRA', 'HIGH PERFORMANCE', 'MEDIUM', 'LOW']);
    // HIGH QUALITY names only the extras that are on, and promises no frame rate
    expect(presetDescription('extreme')).toBe(highQualityDescription());
    for (const p of QUALITY_PRESETS) expect(`${presetDescription(p)} ${presetHint(p)}`).not.toMatch(/fps/i);
  });

  it('describes each preset with the spec text', () => {
    expect(presetDescription('ultra')).toBe('3-cascade FFT, 512×512 SWE, SSR + GTAO + Bloom + 130k particles, 2048 CSM');
    expect(presetDescription('high')).toBe('3-cascade FFT, 512×512 SWE, SSR + Bloom + 80k particles');
    expect(presetDescription('medium')).toBe('2-cascade FFT, 256×256 SWE, Bloom + 40k particles, 1024 CSM');
    expect(presetDescription('low')).toBe('Analytical waves + light bloom + 15k particles');
  });

  it('never returns an empty description or hint, even for a corrupt value', () => {
    for (const p of [...QUALITY_PRESETS, 'bogus' as unknown as QualityPreset]) {
      expect(presetDescription(p).length).toBeGreaterThan(10);
      expect(presetHint(p).length).toBeGreaterThan(10);
    }
    expect(presetDescription('bogus' as unknown as QualityPreset)).toBe(presetDescription('high'));
  });

  it('ranks fidelity 4 (ULTRA) down to 1 (LOW)', () => {
    expect(QUALITY_PRESETS.map(presetTier)).toEqual([5, 4, 3, 2, 1]);
    expect(presetTier('bogus' as unknown as QualityPreset)).toBe(3);
  });

  it('validates preset strings', () => {
    expect(isQualityPreset('ultra')).toBe(true);
    expect(isQualityPreset('HIGH')).toBe(false);
    expect(isQualityPreset(3)).toBe(false);
  });
});

describe('resolution scale', () => {
  it('spans 0.60x to 2.00x in 0.05 steps (29 values, 28 intervals)', () => {
    expect(RES_MIN).toBe(0.6);
    expect(RES_MAX).toBe(2);
    expect(RES_STEP).toBe(0.05);
    expect(RES_STEPS).toBe(28);
  });

  it('clamps and snaps to the step grid', () => {
    expect(snapResolutionScale(0.1)).toBe(0.6);
    expect(snapResolutionScale(9)).toBe(2);
    expect(snapResolutionScale(0.87)).toBe(0.85);
    expect(snapResolutionScale(1)).toBe(1);
    expect(snapResolutionScale(Number.NaN)).toBe(1);
    expect(snapResolutionScale(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('formats with two decimals and an x', () => {
    expect(formatResolutionScale(0.6)).toBe('0.60x');
    expect(formatResolutionScale(0.85)).toBe('0.85x');
    expect(formatResolutionScale(1)).toBe('1.00x');
    expect(formatResolutionScale(1.25)).toBe('1.25x');
    expect(formatResolutionScale(1.234)).toBe('1.25x');
  });

  it('adds the supersampling note only while the frame really is drawn larger than the slider says', () => {
    expect(supersampleNote(1, 1.25)).toBe('HIGH QUALITY supersamples: 1.00x really draws at 1.25x.');
    expect(supersampleNote(0.6, 1.25)).toBe('HIGH QUALITY supersamples: 0.60x really draws at 0.75x.');
    // the pixel cap leaves only part of the extra
    expect(supersampleNote(1.2, 1.25 / 1.2)).toBe('HIGH QUALITY supersamples: 1.20x really draws at 1.25x.');
    // nothing extra (any other preset, clamped HIGH QUALITY, a screen with no room), or too little to show
    for (const factor of [1, 1.003, 0.9, 0, Number.NaN]) expect(supersampleNote(1, factor), String(factor)).toBe('');
  });

  it('converts value <-> slider position without drift on every step', () => {
    expect(resolutionToT(RES_MIN)).toBe(0);
    expect(resolutionToT(RES_MAX)).toBe(1);
    for (let i = 0; i <= RES_STEPS; i++) {
      const v = snapResolutionScale(RES_MIN + i * RES_STEP);
      expect(tToResolution(resolutionToT(v))).toBe(v);
    }
    expect(tToResolution(-1)).toBe(0.6);
    expect(tToResolution(2)).toBe(2);
  });
});

describe('volume sliders', () => {
  it('uses a 5% grid from 0 to 100', () => {
    expect(VOLUME_STEP).toBe(5);
    expect(volumeToPercent(0.8)).toBe(80);
    expect(volumeToPercent(0.55)).toBe(55);
    expect(volumeToPercent(0.57)).toBe(55);
    expect(volumeToPercent(0.58)).toBe(60);
    expect(volumeToPercent(-3)).toBe(0);
    expect(volumeToPercent(7)).toBe(100);
    expect(volumeToPercent(Number.NaN)).toBe(0);
  });

  it('round-trips every slider position', () => {
    for (let p = 0; p <= 100; p += VOLUME_STEP) {
      const v = percentToVolume(p);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(volumeToPercent(v)).toBe(p);
    }
    expect(percentToVolume(55)).toBe(0.55);
    expect(percentToVolume(120)).toBe(1);
    expect(percentToVolume(-5)).toBe(0);
  });

  it('formats percentages', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(85)).toBe('85%');
    expect(formatPercent(100)).toBe('100%');
  });

  it('exposes Master, SFX, Engine, Music, Announcer in that order', () => {
    expect(VOLUME_ROWS.map((r) => r.key)).toEqual(['master', 'sfx', 'engine', 'music', 'announcer']);
  });

  it('writes a complete AudioMix without mutating the previous one', () => {
    const mix: AudioMix = { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 };
    const next = withVolume(mix, 'music', 0.3);
    expect(next).toEqual({ master: 0.8, sfx: 0.8, engine: 0.7, music: 0.3, announcer: 0.9 });
    expect(next).not.toBe(mix);
    expect(mix.music).toBe(0.55);
    expect(Object.keys(next).sort()).toEqual(['announcer', 'engine', 'master', 'music', 'sfx']);
    expect(withVolume(mix, 'sfx', 4).sfx).toBe(1);
    expect(withVolume(mix, 'sfx', -1).sfx).toBe(0);
  });
});

describe('camera mode mapping', () => {
  it('maps CHASE / CLOSE / BOW to cameraMode 0 / 1 / 2', () => {
    expect(CAMERA_OPTIONS.map((o) => o.label)).toEqual(['CHASE', 'CLOSE', 'BOW']);
    expect(cameraKeyToMode('chase')).toBe(0);
    expect(cameraKeyToMode('close')).toBe(1);
    expect(cameraKeyToMode('bow')).toBe(2);
    expect([0, 1, 2].map(cameraModeToKey)).toEqual(['chase', 'close', 'bow']);
  });

  it('survives out-of-range and non-finite modes', () => {
    expect(cameraModeToKey(-4)).toBe('chase');
    expect(cameraModeToKey(9)).toBe('bow');
    expect(cameraModeToKey(1.4)).toBe('close');
    expect(cameraModeToKey(Number.NaN)).toBe('chase');
  });
});

describe('cycling and tabs', () => {
  it('wraps indices in both directions', () => {
    expect(cycleIndex(0, -1, 4)).toBe(3);
    expect(cycleIndex(3, 1, 4)).toBe(0);
    expect(cycleIndex(2, 1, 4)).toBe(3);
    expect(cycleIndex(1, -5, 4)).toBe(0);
    expect(cycleIndex(0, 1, 0)).toBe(0);
  });

  it('cycles option values, starting from the first for an unknown current', () => {
    expect(cycleValue(QUALITY_PRESETS, 'ultra', 1)).toBe('high');
    expect(cycleValue(QUALITY_PRESETS, 'low', 1)).toBe('extreme');
    expect(cycleValue(QUALITY_PRESETS, 'extreme', -1)).toBe('low');
    expect(cycleValue(QUALITY_PRESETS, 'nope' as QualityPreset, 1)).toBe('ultra');
  });

  it('has the four pages in spec order and wraps bumper presses', () => {
    expect(SETTINGS_TABS.map((t) => t.label)).toEqual(['GRAPHICS', 'AUDIO', 'GAMEPLAY', 'CONTROLS']);
    expect(stepTab(0, 1)).toBe(1);
    expect(stepTab(3, 1)).toBe(0);
    expect(stepTab(0, -1)).toBe(3);
  });
});

describe('reset to defaults', () => {
  it('reads defaults from the store itself (no drift) and hands out copies', () => {
    const d = defaultSettings();
    const fresh = new SettingsStore({ getItem: () => null, setItem: () => undefined }).settings;
    expect(d).toEqual(fresh);
    expect(d.quality).toBe('high');
    expect(d.resolutionScale).toBe(1);
    expect(d.checkpointTimer).toBe(true);
    d.volumes.master = 0;
    expect(defaultSettings().volumes.master).toBe(fresh.volumes.master);
  });

  it('arms on the first press, fires on a deliberate second press inside the window', () => {
    const a = pressReset(null, 1000);
    expect(a).toEqual({ armedAt: 1000, fire: false, ignored: false });
    expect(pressReset(a.armedAt, 1000 + RESET_ARM_MS)).toEqual({ armedAt: null, fire: true, ignored: false });
    expect(pressReset(a.armedAt, 1000 + RESET_MIN_GAP_MS)).toEqual({ armedAt: null, fire: true, ignored: false });
    expect(pressReset(a.armedAt, 1500)).toEqual({ armedAt: null, fire: true, ignored: false });
  });

  it('ignores a double tap right after arming and keeps the armed state', () => {
    expect(RESET_MIN_GAP_MS).toBeGreaterThanOrEqual(300);
    const a = pressReset(null, 1000);
    for (const dt of [0, 1, 60, 200, RESET_MIN_GAP_MS - 1]) {
      expect(pressReset(a.armedAt, 1000 + dt), `+${dt}ms`).toEqual({ armedAt: 1000, fire: false, ignored: true });
    }
    // ...and the window does not restart: a deliberate press measured from the ORIGINAL arm still fires
    const again = pressReset(a.armedAt, 1060);
    expect(pressReset(again.armedAt, 1000 + RESET_MIN_GAP_MS + 5).fire).toBe(true);
    expect(pressReset(again.armedAt, 1000 + RESET_ARM_MS + 1).fire).toBe(false);
  });

  it('re-arms instead of firing when the window has expired or the clock went backwards', () => {
    expect(pressReset(1000, 1000 + RESET_ARM_MS + 1)).toEqual({ armedAt: 1000 + RESET_ARM_MS + 1, fire: false, ignored: false });
    expect(pressReset(5000, 4000)).toEqual({ armedAt: 4000, fire: false, ignored: false });
  });

  it('a store reset really restores every option', () => {
    const store = new SettingsStore({ getItem: () => null, setItem: () => undefined });
    store.update({ quality: 'low', resolutionScale: 0.7, showTelemetry: true, rumble: false, cameraMode: 2, checkpointTimer: false });
    store.update({ volumes: withVolume(store.settings.volumes, 'master', 0.1) });
    store.update(defaultSettings());
    expect(store.settings).toEqual(defaultSettings());
  });
});

describe('controls matrix (spec 2.6)', () => {
  it('lists every drive action from the spec, in order', () => {
    expect(DRIVE_BINDINGS.map((b) => b.action)).toEqual([
      'Throttle', 'Brake / Reverse', 'Steer / Air Roll-Yaw', 'Air Pitch', 'Overdrive', 'Surge Vault', 'Instant Reset',
      'Camera View', 'Look Back', 'Pause / Photo Mode',
    ]);
  });

  it('gives every row a unique id, at least one key and a note', () => {
    const all = [...DRIVE_BINDINGS, ...MENU_BINDINGS, ...PHOTO_BINDINGS];
    expect(new Set(all.map((b) => b.id)).size).toBe(all.length);
    for (const b of all) {
      expect(b.keys.length, b.id).toBeGreaterThan(0);
      expect(b.feel.length, b.id).toBeGreaterThan(8);
    }
  });

  it('matches the spec keys for the primary bindings', () => {
    const by = Object.fromEntries(DRIVE_BINDINGS.map((b) => [b.id, b]));
    expect(by.throttle!.keys).toEqual(['W', '↑']);
    expect(by.steer!.keys).toEqual(['A', 'D', '←', '→']);
    expect(by.steer!.pad).toEqual(['LSX', 'DPADX']);
    expect(by.pitch!.pad).toEqual(['LSY', 'DPADY']);
    expect(by.throttle!.pad).toEqual(['RT']);
    expect(by.overdrive!.keys).toEqual(['SHIFT', 'J', 'R CTRL']);
    expect(by.overdrive!.pad).toEqual(['RB', 'B']);
    expect(by.vault!.keys).toEqual(['SPACE', 'K']);
    expect(by.vault!.pad).toEqual(['A']);
    expect(by.reset!.keys).toEqual(['R']);
    expect(by.camera!.keys).toEqual(['C']);
    expect(by.lookback!.keys).toEqual(['V', 'Q']);
    expect(by.lookback!.pad).toEqual(['R3']);
    expect(by.pause!.keys).toEqual(['ESC', 'P']);
    expect(by.pause!.pad).toEqual(['START']);
  });

  it('covers the menu navigation keys the input manager emits (Tab / Shift+Tab, NumpadEnter, brackets)', () => {
    const by = Object.fromEntries(MENU_BINDINGS.map((b) => [b.id, b]));
    expect(MENU_BINDINGS.map((b) => b.action)).toEqual([
      'Navigate', 'Confirm', 'Start / Launch', 'Back / Close', 'Previous Page', 'Next Page', 'Morph Preview', 'Settings',
    ]);
    expect(by.tabprev!.keys).toEqual(['Q', '[', 'SHIFT TAB']);
    expect(by.tabnext!.keys).toEqual(['E', ']', 'TAB']);
    expect(by.confirm!.keys).toEqual(expect.arrayContaining(['ENTER', 'NUM ↵', 'SPACE']));
    expect(by.start!.pad).toEqual(['START']);
  });

  it('has a photo-mode section: orbit, zoom, hide UI, capture, controls', () => {
    const by = Object.fromEntries(PHOTO_BINDINGS.map((b) => [b.id, b]));
    expect(PHOTO_BINDINGS.map((b) => b.id)).toEqual(['orbit', 'zoom', 'hideui', 'capture', 'controls']);
    expect(by.orbit!.keys).toEqual(['WASD', 'ARROWS']);
    expect(by.orbit!.pad).toEqual(['RS']);
    expect(by.zoom!.keys).toEqual(['Q', 'Z', 'E', 'X']);
    expect(by.zoom!.pad).toEqual(['RT', 'LT']);
    expect(by.hideui!.keys).toEqual(['H']);
    expect(by.capture!.keys).toEqual(expect.arrayContaining(['ENTER']));
    expect(by.controls!.keys).toEqual(['T']);
  });

  it('only references gamepad glyphs that have a chip definition', () => {
    for (const b of [...DRIVE_BINDINGS, ...MENU_BINDINGS, ...PHOTO_BINDINGS]) {
      for (const g of b.pad) expect(PAD_GLYPHS[g], `${b.id}:${g}`).toBeDefined();
    }
  });

  it('keeps every feel note within the viewer budget so nothing is cut mid-thought', () => {
    for (const b of [...DRIVE_BINDINGS, ...MENU_BINDINGS, ...PHOTO_BINDINGS]) {
      expect(b.feel.length, b.id).toBeLessThanOrEqual(FEEL_MAX_CHARS);
      expect(truncateNote(b.feel, FEEL_MAX_CHARS), b.id).toBe(b.feel);
    }
  });
});

describe('truncateNote', () => {
  it('returns short text unchanged', () => {
    expect(truncateNote('Instant reset.', 40)).toBe('Instant reset.');
    expect(truncateNote('exactly ten', 11)).toBe('exactly ten');
  });

  it('cuts at a word boundary and adds an ellipsis within the limit', () => {
    const t = truncateNote('Water-brake flap deceleration and instant reverse thrust below 5 kt.', 40);
    expect(t.endsWith('…')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(40);
    expect(t).toBe('Water-brake flap deceleration and…');
  });

  it('does not leave dangling punctuation before the ellipsis', () => {
    expect(truncateNote('Tap for a low hop, hold for max loft and more.', 21)).toBe('Tap for a low hop…');
  });

  it('hard-cuts a single long word and ignores silly limits', () => {
    expect(truncateNote('Supercalifragilisticexpialidocious', 12)).toBe('Supercalifr…');
    expect(truncateNote('abc', 1)).toBe('abc');
  });
});
