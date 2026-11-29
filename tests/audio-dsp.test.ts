import { describe, expect, it } from 'vitest';
import { Biquad, PinkNoise, Rng, addInto, fadeEdges, makeBuffer, makeLoopable, normalizePeak, pingPong, reverbStereo, softClip } from '../src/audio/dsp';
import { bandRms, estimateBpm, fftInPlace, goertzel, peakFrequency, signalStats } from '../src/audio/analysis';

const SR = 48000;
const sine = (f: number, sec: number, amp = 1) => {
  const b = makeBuffer(SR, sec);
  for (let i = 0; i < b.length; i++) b[i] = amp * Math.sin((2 * Math.PI * f * i) / SR);
  return b;
};

describe('dsp toolkit', () => {
  it('Rng is deterministic and in range', () => {
    const a = new Rng(5), b = new Rng(5);
    for (let i = 0; i < 100; i++) { const x = a.next(); expect(x).toBe(b.next()); expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
  });

  it('FFT finds a sine peak', () => {
    const x = sine(1234, 0.5);
    const p = peakFrequency(x, SR, 0, 8192, 100, 5000);
    expect(Math.abs(p.freq - 1234)).toBeLessThan(2);
    expect(Math.abs(goertzel(x, SR, 1234) - 1)).toBeLessThan(0.02);
    const re = new Float64Array(8), im = new Float64Array(8);
    re[1] = 1; fftInPlace(re, im);
    expect(Math.hypot(re[0]!, im[0]!)).toBeCloseTo(1, 6);
  });

  it('biquad lowpass attenuates above cutoff, passes below', () => {
    const lo = new Biquad().set('lowpass', SR, 1000, 0.707).run(sine(200, 0.3));
    const hi = new Biquad().set('lowpass', SR, 1000, 0.707).run(sine(8000, 0.3));
    expect(signalStats(lo, 4800).rms).toBeGreaterThan(0.65);
    expect(signalStats(hi, 4800).rms).toBeLessThan(0.02);
  });

  it('bandpass puts energy at its centre', () => {
    const rng = new Rng(3);
    const n = makeBuffer(SR, 1);
    for (let i = 0; i < n.length; i++) n[i] = rng.bi();
    new Biquad().set('bandpass', SR, 2400, 4).run(n);
    expect(bandRms(n, SR, 8192, 16384, 2200, 2600)).toBeGreaterThan(bandRms(n, SR, 8192, 16384, 300, 700) * 5);
  });

  it('pink noise is finite and bounded', () => {
    const rng = new Rng(9), p = new PinkNoise();
    let m = 0;
    for (let i = 0; i < 50000; i++) { const v = p.next(rng.bi()); expect(Number.isFinite(v)).toBe(true); m = Math.max(m, Math.abs(v)); }
    expect(m).toBeLessThan(3);
  });

  it('normalizePeak, fadeEdges, addInto, softClip', () => {
    const a = sine(300, 0.1, 0.2);
    normalizePeak([a], 0.8);
    expect(signalStats(a).peak).toBeCloseTo(0.8, 2);
    fadeEdges(a, SR, 0.002, 0.005);
    expect(a[0]).toBe(0);
    expect(Math.abs(a[a.length - 1]!)).toBe(0);
    const d = makeBuffer(SR, 0.01);
    addInto(d, sine(100, 0.01), -10, 1);
    expect(signalStats(d).nonFinite).toBe(0);
    expect(Math.abs(softClip(10))).toBe(1);
  });

  it('makeLoopable gives a seamless join', () => {
    const rng = new Rng(2);
    const x = makeBuffer(SR, 2);
    for (let i = 0; i < x.length; i++) x[i] = rng.bi() * 0.3;
    const loop = makeLoopable(x, SR, 0.4);
    expect(loop.length).toBeLessThan(x.length);
    expect(Math.abs(loop[loop.length - 1]! - loop[0]!)).toBeLessThan(0.6);
  });

  it('reverb and ping-pong stay finite and extend the tail', () => {
    const imp = makeBuffer(SR, 0.05); imp[10] = 1;
    const [l, r] = reverbStereo(imp, SR, 0.8, 0.5);
    expect(l.length).toBeGreaterThan(imp.length);
    expect(signalStats(l).nonFinite + signalStats(r).nonFinite).toBe(0);
    expect(signalStats(l).peak).toBeLessThan(2);
    const [pl, pr] = pingPong(imp, SR, 0.1, 0.5, 3);
    expect(signalStats(pl).peak).toBeGreaterThan(0.5);
    expect(signalStats(pr).peak).toBeGreaterThan(0.1);
  });

  it('estimateBpm recovers a click track tempo', () => {
    const x = makeBuffer(SR, 8);
    const period = (60 / 142) * SR;
    for (let k = 0; k * period < x.length - 2000; k++) {
      const s = Math.round(k * period);
      for (let i = 0; i < 1500; i++) x[s + i]! += Math.exp(-i / 200) * Math.sin(i * 0.3);
    }
    const r = estimateBpm(x, SR, 80, 200);
    expect(Math.abs(r.bpm - 142)).toBeLessThan(2);
  });
});

describe('estimatePitchRatio', () => {
  it('recovers a known pitch shift of a harmonic tone, whichever harmonic dominates', async () => {
    const { estimatePitchRatio } = await import('../src/audio/analysis');
    const tone = (f0: number, shapeSeed: number) => {
      const b = makeBuffer(SR, 0.6);
      for (let h = 1; h <= 14; h++) {
        const amp = h === 3 ? 1.5 : 1 / h;
        for (let i = 0; i < b.length; i++) b[i] += amp * Math.sin((2 * Math.PI * f0 * h * i) / SR + shapeSeed * h);
      }
      return b;
    };
    const a = tone(180, 0.3);
    for (const r of [0.62, 0.8, 1.0, 1.3, 1.5]) {
      const est = estimatePitchRatio(a, tone(180 * r, 1.1), SR, 0, 0);
      expect(Math.abs(est.ratio / r - 1)).toBeLessThan(0.02);
    }
  });
});
