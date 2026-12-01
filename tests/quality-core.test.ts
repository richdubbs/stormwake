import { afterEach, describe, expect, it } from 'vitest';
import {
  ALL_PRESETS, EXTREME_DEFAULT_OFF, EXTREME_KNOBS, EXTREME_KNOB_LABELS, PERFORMANCE_MODES,
  EXTREME_KNOB_HEADLINES, PERFORMANCE_MODE_LABELS, SAFE_SETTINGS, activeExtremeKnobs, baseQuality, effectiveQuality,
  extremeKnob,
  highQualityDescription, isKnownPreset, modeForPreset, parseKnobOffList, presetForMode, qualityClampNotice,
  setExtremeKnobOverride, startupQuality, togglePerformanceMode, withExtremeKnobs, type ExtremeKnob,
  type QualityName,
} from '../src/core/quality';

const OLD: readonly QualityName[] = ['ultra', 'high', 'medium', 'low'];

afterEach(() => setExtremeKnobOverride(null));

describe('preset names', () => {
  it('knows exactly the five presets', () => {
    expect([...ALL_PRESETS].sort()).toEqual(['extreme', 'high', 'low', 'medium', 'ultra']);
    for (const preset of ALL_PRESETS) expect(isKnownPreset(preset)).toBe(true);
    for (const bogus of ['bogus', 'Extreme', '', 'toString', undefined, null, 3, {}]) {
      expect(isKnownPreset(bogus)).toBe(false);
    }
  });

  it('maps only extreme to the ultra table row', () => {
    expect(baseQuality('extreme')).toBe('ultra');
    for (const preset of OLD) expect(baseQuality(preset)).toBe(preset);
  });
});

describe('extreme knobs', () => {
  it('ships with every knob on', () => {
    expect(activeExtremeKnobs('extreme')).toEqual([...EXTREME_KNOBS]);
    expect(EXTREME_DEFAULT_OFF).toEqual([]);
  });

  it('can never affect the four old presets, whatever the override says', () => {
    for (const override of [null, [], [...EXTREME_KNOBS]]) {
      setExtremeKnobOverride(override);
      for (const preset of OLD) expect(activeExtremeKnobs(preset)).toEqual([]);
    }
  });

  it('lets the debug override replace the default off list, then restores it', () => {
    setExtremeKnobOverride([]);
    expect(activeExtremeKnobs('extreme')).toEqual([...EXTREME_KNOBS]);
    const off: ExtremeKnob[] = ['spray'];
    setExtremeKnobOverride(off);
    off.push('ssr'); // the caller's array is copied
    expect(extremeKnob('extreme', 'spray')).toBe(false);
    expect(extremeKnob('extreme', 'ssr')).toBe(true);
    setExtremeKnobOverride([...EXTREME_KNOBS]);
    expect(activeExtremeKnobs('extreme')).toEqual([]);
    setExtremeKnobOverride(null);
    expect(extremeKnob('extreme', 'ssr')).toBe(true);
    expect(extremeKnob('extreme', 'spray')).toBe(true);
  });

  it('parses the ?xoff= value', () => {
    expect(parseKnobOffList(null)).toBeNull();
    expect(parseKnobOffList('')).toEqual([]);
    expect(parseKnobOffList('all')).toEqual([...EXTREME_KNOBS]);
    expect(parseKnobOffList(' ssr, spray ,nonsense')).toEqual(['spray', 'ssr']);
  });

  it('patches a table row only for active knobs, without touching it', () => {
    const base: { spray: number; mapSize: number } = { spray: 108000, mapSize: 2048 };
    Object.freeze(base);
    const patches = { spray: { spray: 216000 }, shadowRes: { mapSize: 3072 } };
    for (const preset of OLD) expect(withExtremeKnobs(preset, base, patches)).toBe(base);
    setExtremeKnobOverride(['shadowRes']);
    expect(withExtremeKnobs('extreme', base, patches)).toEqual({ spray: 216000, mapSize: 2048 });
    setExtremeKnobOverride([]);
    expect(withExtremeKnobs('extreme', base, patches)).toEqual({ spray: 216000, mapSize: 3072 });
    setExtremeKnobOverride([...EXTREME_KNOBS]);
    expect(withExtremeKnobs('extreme', base, patches)).toBe(base);
  });
});

describe('capability clamp', () => {
  const core = { isWebGPU: true, compatibilityMode: false };
  const webgl = { isWebGPU: false, compatibilityMode: false };
  const compat = { isWebGPU: true, compatibilityMode: true };

  it('runs HIGH QUALITY only on core WebGPU', () => {
    expect(effectiveQuality('extreme', core)).toEqual({ quality: 'extreme', reason: null });
    expect(effectiveQuality('extreme', webgl)).toEqual({ quality: 'high', reason: 'webgl2' });
    expect(effectiveQuality('extreme', compat)).toEqual({ quality: 'high', reason: 'compatibility' });
  });

  it('leaves the other presets alone', () => {
    for (const caps of [core, webgl, compat]) {
      for (const preset of OLD) expect(effectiveQuality(preset, caps)).toEqual({ quality: preset, reason: null });
    }
  });

  it('explains a clamp in player words', () => {
    expect(qualityClampNotice(null)).toBeNull();
    expect(qualityClampNotice('webgl2')).toContain('HIGH PERFORMANCE');
    expect(qualityClampNotice('compatibility')).toContain('compatibility');
  });
});

describe('HIGH QUALITY / HIGH PERFORMANCE switch', () => {
  it('uses the owner labels and presets', () => {
    expect(PERFORMANCE_MODES.map((m) => PERFORMANCE_MODE_LABELS[m])).toEqual(['HIGH QUALITY', 'HIGH PERFORMANCE']);
    expect(presetForMode('quality')).toBe('extreme');
    expect(presetForMode('performance')).toBe('high');
    expect(modeForPreset('extreme')).toBe('quality');
    expect(modeForPreset('high')).toBe('performance');
    for (const other of ['ultra', 'medium', 'low'] as const) expect(modeForPreset(other)).toBeNull();
    expect(SAFE_SETTINGS).toEqual({ quality: 'high', resolutionScale: 1 });
  });

  it('toggles between the two, and goes to HIGH QUALITY from any other preset', () => {
    expect(togglePerformanceMode('extreme')).toBe('high');
    for (const from of OLD) expect(togglePerformanceMode(from)).toBe('extreme');
  });

  it('describes only what is on, in one short line', () => {
    expect([...EXTREME_KNOB_HEADLINES].sort()).toEqual([...EXTREME_KNOBS].sort());
    expect(highQualityDescription()).toBe(
      'Ultra plus supersampled image, water shadows, finer spray, longer view, sharper reflections and more.');
    for (const knob of EXTREME_KNOBS) {
      if (highQualityDescription().includes(EXTREME_KNOB_LABELS[knob])) expect(extremeKnob('extreme', knob)).toBe(true);
    }
    setExtremeKnobOverride(EXTREME_KNOBS.filter((knob) => knob !== 'heroRivals' && knob !== 'polish'));
    expect(highQualityDescription()).toBe('Ultra plus full-detail rivals, denser rain and smoother blur.');
    setExtremeKnobOverride([...EXTREME_KNOBS]);
    expect(highQualityDescription()).toBe('Ultra visuals.');
  });
});

describe('startup rule', () => {
  it('never starts on a heavy preset', () => {
    for (const saved of ['extreme', 'ultra', 'high', 'bogus', '', undefined, null, 7, {}]) {
      expect(startupQuality(saved)).toBe('high');
    }
  });

  it('keeps a saved low or medium', () => {
    expect(startupQuality('low')).toBe('low');
    expect(startupQuality('medium')).toBe('medium');
  });
});
