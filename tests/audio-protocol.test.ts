import { describe, expect, it } from 'vitest';
import {
  ENGINE_PARAMS, ENGINE_PROCESSOR, MUSIC_PARAMS, MUSIC_PROCESSOR, SPRAY_PARAMS, SPRAY_PROCESSOR, type ParamSpec,
} from '../src/audio/protocol';
import { loadWorklet } from './audio-harness';
import { ALL_SFX_IDS, SFX_RECIPES } from '../src/audio/sfx/catalog';
import { SFX_META } from '../src/audio/sfx/meta';
import { ANNOUNCER_CUES, ANNOUNCER_TEXT } from '../src/audio/announcer/types';

interface Desc { name: string; defaultValue: number; minValue: number; maxValue: number; automationRate?: string }
const descOf = (C: unknown): Desc[] => (C as { parameterDescriptors: Desc[] }).parameterDescriptors;

function expectMatches(descs: Desc[], spec: readonly ParamSpec[]): void {
  expect(descs.map((d) => d.name)).toEqual(spec.map((p) => p.name));
  for (const d of descs) {
    const p = spec.find((x) => x.name === d.name)!;
    expect(d.defaultValue, `${d.name} default`).toBe(p.def);
    expect(d.minValue, `${d.name} min`).toBe(p.min);
    expect(d.maxValue, `${d.name} max`).toBe(p.max);
    expect(d.automationRate, `${d.name} rate`).toBe('k-rate');
  }
}

describe('worklet <-> protocol agreement', () => {
  it('boat-engine-worklet.js registers sw-engine and sw-spray exactly as protocol.ts says', async () => {
    const { processors } = await loadWorklet('boat-engine-worklet.js');
    expectMatches(descOf(processors.get(ENGINE_PROCESSOR)), ENGINE_PARAMS);
    expectMatches(descOf(processors.get(SPRAY_PROCESSOR)), SPRAY_PARAMS);
  });
  it('music-worklet.js registers sw-music exactly as protocol.ts says', async () => {
    const { processors } = await loadWorklet('music-worklet.js');
    expectMatches(descOf(processors.get(MUSIC_PROCESSOR)), MUSIC_PARAMS);
  });
  it('EngineVoices param indices follow the ENGINE_PARAMS order', () => {
    const names = ENGINE_PARAMS.map((p) => p.name);
    expect(names.slice(0, 11)).toEqual(['rpm', 'throttle', 'speed', 'load', 'unload', 'boost', 'cls', 'doppler', 'gain', 'slamSeq', 'slamEnergy']);
  });
});

describe('sample catalog', () => {
  it('every id has a recipe and playback metadata, and nothing else is registered', () => {
    const metaIds = Object.keys(SFX_META).sort();
    expect(ALL_SFX_IDS.slice().sort()).toEqual(metaIds);
    for (const id of metaIds) {
      expect(SFX_RECIPES[id as keyof typeof SFX_RECIPES], `recipe for ${id}`).toBeTruthy();
    }
  });
  it('announcer has text for every cue', () => {
    for (const c of ANNOUNCER_CUES) expect(ANNOUNCER_TEXT[c].length).toBeGreaterThan(2);
    expect(ANNOUNCER_CUES.length).toBe(18);
  });
});
