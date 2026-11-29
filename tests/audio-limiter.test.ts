import { beforeAll, describe, expect, it } from 'vitest';
import { LIMITER_PARAMS, LIMITER_PROCESSOR } from '../src/audio/protocol';
import { signalStats } from '../src/audio/analysis';
import { loadWorklet, runProcessor, type LoadedWorklet } from './audio-harness';

const SR = 48000;
let wl: LoadedWorklet;
beforeAll(async () => { wl = await loadWorklet('master-limiter-worklet.js', SR); });
const make = () => new (wl.processors.get(LIMITER_PROCESSOR)!)();

describe('master limiter worklet', () => {
  it('is registered with the protocol parameters', () => {
    const C = wl.processors.get(LIMITER_PROCESSOR) as unknown as { parameterDescriptors: { name: string; defaultValue: number; minValue: number; maxValue: number; automationRate: string }[] };
    expect(C.parameterDescriptors.map((d) => d.name)).toEqual(LIMITER_PARAMS.map((p) => p.name));
    for (const d of C.parameterDescriptors) {
      const p = LIMITER_PARAMS.find((x) => x.name === d.name)!;
      expect([d.defaultValue, d.minValue, d.maxValue]).toEqual([p.def, p.min, p.max]);
      expect(d.automationRate).toBe('k-rate');
    }
  });

  it('is transparent (pure 3 ms delay) below the ceiling', () => {
    const sig = (i: number, ch: number) => 0.5 * Math.sin((2 * Math.PI * (300 + ch * 100) * i) / SR);
    const out = runProcessor(make(), SR, 4800, { ceiling: 0.97, release: 0.12 }, { input: sig, inputChannels: 2, outputChannels: 2 });
    const D = Math.round(0.003 * SR);
    for (let i = D + 10; i < 4800; i += 97) {
      expect(out[0]![i]).toBeCloseTo(sig(i - D, 0), 4);
      expect(out[1]![i]).toBeCloseTo(sig(i - D, 1), 4);
    }
  });

  it('never exceeds the ceiling for wildly loud, spiky, NaN-laden input', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
    const input = (i: number, ch: number) => {
      if (i % 5000 === 123) return NaN;
      if (i % 7001 === 55) return ch ? -Infinity : Infinity;
      const burst = Math.floor(i / 9600) % 3 === 1 ? 40 : 1;
      return rnd() * burst + (i % 1000 === 0 ? 100 : 0);
    };
    const out = runProcessor(make(), SR, SR * 4, { ceiling: 0.97, release: 0.12 }, { input, inputChannels: 2, outputChannels: 2 });
    for (const ch of out) { const st = signalStats(ch); expect(st.nonFinite).toBe(0); expect(st.peak).toBeLessThanOrEqual(0.97 + 1e-6); }
  });

  it('respects other ceilings and recovers gain after a burst', () => {
    const input = (i: number) => (i < 2400 ? 6 * Math.sin(i * 0.2) : 0.3 * Math.sin(i * 0.2));
    const out = runProcessor(make(), SR, SR, { ceiling: 0.5, release: 0.05 }, { input, inputChannels: 1, outputChannels: 2 });
    expect(signalStats(out[0]!).peak).toBeLessThanOrEqual(0.5 + 1e-6);
    const tail = signalStats(out[0]!, SR - 4800, SR);
    expect(tail.peak).toBeGreaterThan(0.27); // back to ~unity on the 0.3 signal
    expect(out[1]![5000]).toBe(out[0]![5000]); // mono input -> identical channels
  });

  it('silent / unconnected input gives silence', () => {
    const out = runProcessor(make(), SR, 2048, { ceiling: 0.97, release: 0.12 }, { outputChannels: 2 });
    expect(signalStats(out[0]!).peak).toBe(0);
  });
});
