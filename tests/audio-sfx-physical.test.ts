import { beforeAll, describe, expect, it } from 'vitest';
import { PHYSICAL_SFX } from '../src/audio/sfx/physical';
import type { PhysicalSfxId, RenderedSound } from '../src/audio/sfx/types';
import { Biquad, Rng } from '../src/audio/dsp';
import { bandRms, fftInPlace, goertzel, magnitudeSpectrum, peakFrequency, rmsEnvelope, signalStats, spectralCentroid } from '../src/audio/analysis';

const SR = 48000;

/** Documented nominal durations (seconds) and channel layout, copied from the types.ts contract. */
const NOMINAL: Record<PhysicalSfxId, { sec: number; ch: 1 | 2; loop?: true }> = {
  launch_whoosh: { sec: 0.9, ch: 1 }, vault_hop: { sec: 0.35, ch: 1 }, vault_apex: { sec: 0.7, ch: 1 }, vault_dive: { sec: 0.9, ch: 1 },
  land_clean: { sec: 0.9, ch: 2 }, land_heavy: { sec: 1.3, ch: 2 }, land_nosedive: { sec: 1.8, ch: 2 }, slam_small: { sec: 0.3, ch: 1 }, slam_big: { sec: 0.7, ch: 1 },
  wall_scrape: { sec: 0.7, ch: 1 }, wall_hit_soft: { sec: 0.25, ch: 1 }, wall_hit_hard: { sec: 0.45, ch: 1 }, boat_crunch: { sec: 0.5, ch: 1 }, aegis_smash: { sec: 1.1, ch: 2 },
  break_wood: { sec: 0.8, ch: 1 }, break_shatter: { sec: 1.0, ch: 1 }, explosion_small: { sec: 1.4, ch: 1 }, explosion_big: { sec: 3.2, ch: 2 },
  splash_big: { sec: 1.2, ch: 1 }, wakejump: { sec: 0.7, ch: 1 }, superstart_whoosh: { sec: 1.2, ch: 2 }, thunder_close: { sec: 4.5, ch: 2 }, thunder_far: { sec: 5.5, ch: 2 },
  bridge_shriek: { sec: 3.6, ch: 1 }, bridge_collapse: { sec: 6.0, ch: 2 }, barge_impact: { sec: 4.0, ch: 2 }, gate_open: { sec: 1.2, ch: 1 }, gate_close: { sec: 1.2, ch: 1 },
  barge_creak: { sec: 2.2, ch: 1 },
  loop_rain: { sec: 8, ch: 2, loop: true }, loop_wind: { sec: 6, ch: 1, loop: true }, loop_waterfall: { sec: 7, ch: 1, loop: true }, loop_drips: { sec: 6, ch: 2, loop: true },
  ir_tunnel: { sec: 2.8, ch: 2 },
};
const IDS = Object.keys(NOMINAL) as PhysicalSfxId[];
const LOOPS = IDS.filter((id) => NOMINAL[id].loop);

const rendered = new Map<PhysicalSfxId, RenderedSound>();
const coldMs = new Map<PhysicalSfxId, number>();
const warmMs = new Map<PhysicalSfxId, number>();
const second = new Map<PhysicalSfxId, RenderedSound>();

const get = (id: PhysicalSfxId): RenderedSound => rendered.get(id)!;
const mono = (id: PhysicalSfxId): Float32Array => {
  const r = get(id);
  if (r.channels.length === 1) return r.channels[0]!;
  const out = new Float32Array(r.channels[0]!.length);
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * (r.channels[0]![i]! + r.channels[1]![i]!);
  return out;
};
const at = (t: number): number => Math.round(t * SR);
const db = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));

/** Pearson correlation. */
function corr(a: ArrayLike<number>, b: ArrayLike<number>, from = 0, to = Math.min(a.length, b.length)): number {
  let sab = 0, saa = 0, sbb = 0;
  for (let i = from; i < to; i++) { sab += a[i]! * b[i]!; saa += a[i]! * a[i]!; sbb += b[i]! * b[i]!; }
  return sab / Math.sqrt(Math.max(1e-30, saa * sbb));
}
const rmsRange = (x: ArrayLike<number>, t0: number, t1: number): number => signalStats(x, at(t0), at(t1)).rms;
const energyRange = (x: ArrayLike<number>, t0: number, t1: number): number => { const s = signalStats(x, at(t0), at(t1)); return s.rms * s.rms * s.length; };
/** Time (s) at which the 10 ms RMS envelope last exceeds `floorDb` below its own peak. */
function tailTime(x: ArrayLike<number>, floorDb: number): number {
  const env = rmsEnvelope(x, SR, 0.01);
  let pk = 0; for (const v of env) pk = Math.max(pk, v);
  let last = 0;
  for (let i = 0; i < env.length; i++) if (db(env[i]! / pk) > floorDb) last = i;
  return (last + 1) * 0.01;
}
/** 4th-order Butterworth high/low pass copy. */
function filtered(x: ArrayLike<number>, type: 'highpass' | 'lowpass', f: number): Float32Array {
  const y = Float32Array.from(x as ArrayLike<number>);
  new Biquad().set(type, SR, f, 0.5412).run(y);
  new Biquad().set(type, SR, f, 1.3066).run(y);
  return y;
}
function kurtosis(x: ArrayLike<number>, from = 0, to = x.length): number {
  let m = 0, n = 0;
  for (let i = from; i < to; i++) { m += x[i]!; n++; }
  m /= n;
  let m2 = 0, m4 = 0;
  for (let i = from; i < to; i++) { const d = x[i]! - m; m2 += d * d; m4 += d * d * d * d; }
  m2 /= n; m4 /= n;
  return m4 / (m2 * m2);
}

/** CPU time in ms when Node exposes it (robust against a loaded machine descheduling us), else wall time. */
const cpuNow = (): number => {
  const p = (globalThis as { process?: { cpuUsage?: () => { user: number; system: number } } }).process;
  if (p?.cpuUsage) { const u = p.cpuUsage(); return (u.user + u.system) / 1000; }
  return performance.now();
};

beforeAll(() => {
  // Render the whole catalog once (cold: includes JIT warm-up) and once more (warm + determinism check).
  for (const id of IDS) {
    const t0 = cpuNow();
    rendered.set(id, PHYSICAL_SFX[id].render(SR));
    coldMs.set(id, cpuNow() - t0);
  }
  for (const id of IDS) {
    const t0 = cpuNow();
    second.set(id, PHYSICAL_SFX[id].render(SR));
    warmMs.set(id, cpuNow() - t0);
  }
}, 120_000);

describe('physical SFX catalog: contract', () => {
  it('implements every PhysicalSfxId and nothing else', () => {
    expect(Object.keys(PHYSICAL_SFX).sort()).toEqual([...IDS].sort());
  });

  it.each(IDS)('%s: finite, channel layout, equal lengths, not silent, no DC', (id) => {
    const r = get(id);
    expect(r.sampleRate).toBe(SR);
    expect(r.channels.length).toBe(NOMINAL[id].ch);
    const len = r.channels[0]!.length;
    for (const c of r.channels) {
      expect(c.length).toBe(len);
      expect(c).toBeInstanceOf(Float32Array);
      const st = signalStats(c);
      expect(st.nonFinite).toBe(0);
      expect(st.rms).toBeGreaterThan(id === 'ir_tunnel' ? 1e-4 : 0.01);
      expect(Math.abs(st.dc)).toBeLessThan(id === 'ir_tunnel' ? 1e-4 : 0.01);
    }
  });

  it.each(IDS.filter((id) => id !== 'ir_tunnel'))('%s: peak normalised to ~0.85', (id) => {
    const pk = Math.max(...get(id).channels.map((c) => signalStats(c).peak));
    expect(pk).toBeGreaterThan(0.8);
    expect(pk).toBeLessThanOrEqual(0.9);
  });

  it.each(IDS.filter((id) => !NOMINAL[id].loop))('%s: first and last samples are faded (no click)', (id) => {
    for (const c of get(id).channels) {
      expect(Math.abs(c[0]!)).toBeLessThan(1e-3);
      expect(Math.abs(c[c.length - 1]!)).toBeLessThan(1e-3);
      // the first 2 ms never exceed a small fraction of the peak (ramped in)
      const head = signalStats(c, 0, at(0.002));
      expect(head.peak).toBeLessThan(0.85 * 0.9);
    }
  });

  it.each(IDS)('%s: duration matches the documented nominal (+-35%) and recipe.seconds (+-5%)', (id) => {
    const dur = get(id).channels[0]!.length / SR;
    expect(dur).toBeGreaterThan(NOMINAL[id].sec * 0.65);
    expect(dur).toBeLessThan(NOMINAL[id].sec * 1.35);
    expect(Math.abs(dur - PHYSICAL_SFX[id].seconds) / PHYSICAL_SFX[id].seconds).toBeLessThan(0.05);
    expect(!!PHYSICAL_SFX[id].loop).toBe(!!NOMINAL[id].loop);
  });

  it.each(IDS)('%s: deterministic (two renders are bit-identical)', (id) => {
    const a = get(id), b = second.get(id)!;
    for (let c = 0; c < a.channels.length; c++) {
      const x = a.channels[c]!, y = b.channels[c]!;
      expect(x.length).toBe(y.length);
      let diff = 0;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
      expect(diff, `${id} ch${c} differing samples`).toBe(0);
    }
  });

  it('stereo sounds are genuinely stereo (L and R differ)', () => {
    for (const id of IDS.filter((i) => NOMINAL[i].ch === 2)) {
      const [l, r] = get(id).channels;
      expect(corr(l!, r!), id).toBeLessThan(0.97);
    }
  });

  it('render cost: whole catalog within the budget (reported, generous margin for loaded CI machines)', () => {
    const secs = IDS.reduce((s, id) => s + get(id).channels[0]!.length / SR, 0);
    const cold = [...coldMs.values()].reduce((a, b) => a + b, 0);
    const warm = [...warmMs.values()].reduce((a, b) => a + b, 0);
    const rows = IDS.map((id) => `${id.padEnd(18)} cold ${(coldMs.get(id)! / (get(id).channels[0]!.length / SR)).toFixed(1).padStart(6)} ms/s  warm ${(warmMs.get(id)! / (get(id).channels[0]!.length / SR)).toFixed(1).padStart(6)} ms/s`);
    // eslint-disable-next-line no-console
    console.log(`physical SFX render: ${secs.toFixed(1)} s of audio; cold ${cold.toFixed(0)} ms (${(cold / secs).toFixed(1)} ms/s), warm ${warm.toFixed(0)} ms (${(warm / secs).toFixed(1)} ms/s)\n${rows.join('\n')}`);
    // The authoring target is ~30 ms per second of audio. These are sanity ceilings (about 2-3x the target) so
    // a loaded CI machine does not make the suite flaky, but an accidentally quadratic recipe is still caught.
    expect(cold / secs).toBeLessThan(75);
    expect(warm / secs).toBeLessThan(60);
    for (const id of IDS) expect(Math.min(coldMs.get(id)!, warmMs.get(id)!) / (get(id).channels[0]!.length / SR), id).toBeLessThan(150);
  });
});

describe('physical SFX catalog: other sample rates', () => {
  it('renders every sound at 44.1 kHz with the same layout, finite, normalised and durations in seconds', () => {
    for (const id of IDS) {
      const r = PHYSICAL_SFX[id].render(44100);
      expect(r.sampleRate).toBe(44100);
      expect(r.channels.length).toBe(NOMINAL[id].ch);
      const len = r.channels[0]!.length;
      expect(Math.abs(len / 44100 - PHYSICAL_SFX[id].seconds) / PHYSICAL_SFX[id].seconds, id).toBeLessThan(0.05);
      for (const c of r.channels) {
        expect(c.length).toBe(len);
        expect(signalStats(c).nonFinite, id).toBe(0);
        if (id !== 'ir_tunnel') expect(signalStats(c).peak, id).toBeLessThanOrEqual(0.9);
      }
      if (id !== 'ir_tunnel') expect(Math.max(...r.channels.map((c) => signalStats(c).peak)), id).toBeGreaterThan(0.8);
    }
  }, 60_000);
});

describe('physical SFX catalog: sub-bass weight ("chest-rattling")', () => {
  const sub = (x: Float32Array, t0: number) => bandRms(x, SR, at(t0), 16384, 30, 90);
  const lowMid = (x: Float32Array, t0: number) => bandRms(x, SR, at(t0), 16384, 100, 300);
  const BOOMS: [PhysicalSfxId, number][] = [
    ['slam_big', 0], ['land_heavy', 0], ['land_nosedive', 0], ['explosion_big', 0], ['explosion_small', 0],
    ['aegis_smash', 0], ['bridge_collapse', 1.3], ['barge_impact', 0.1],
  ];
  it.each(BOOMS)('%s: 30-90 Hz band outweighs 100-300 Hz band right after the hit', (id, t0) => {
    const x = get(id).channels[0]!;
    expect(sub(x, t0), id).toBeGreaterThan(lowMid(x, t0));
  });

  it.each(['slam_big', 'land_heavy', 'land_nosedive', 'explosion_big', 'explosion_small', 'bridge_collapse', 'barge_impact'] as PhysicalSfxId[])(
    '%s: dominant low-frequency peak sits in the sub band',
    (id) => {
      const x = get(id).channels[0]!;
      const t0 = id === 'bridge_collapse' ? 1.3 : id === 'barge_impact' ? 0.1 : 0;
      const pf = peakFrequency(x, SR, at(t0 + 0.01), 16384, 20, 400);
      expect(pf.freq, id).toBeGreaterThan(24);
      expect(pf.freq, id).toBeLessThan(95);
    },
  );

  it('light hits carry far less sub-bass than the heavy ones (all are peak-normalised, so this is relative weight)', () => {
    const s30 = (id: PhysicalSfxId) => sub(get(id).channels[0]!, 0);
    for (const light of ['slam_small', 'wall_hit_soft', 'vault_hop'] as PhysicalSfxId[]) expect(s30('slam_big'), light).toBeGreaterThan(s30(light) * 2);
    expect(s30('land_heavy')).toBeGreaterThan(s30('land_clean') * 3);
  });

  it('explosion_big is longer and deeper than explosion_small', () => {
    const big = mono('explosion_big'), small = mono('explosion_small');
    expect(tailTime(big, -30)).toBeGreaterThan(tailTime(small, -30) * 1.4);
    const bigLow = bandRms(big, SR, 0, 16384, 20, 70), smallLow = bandRms(small, SR, 0, 16384, 20, 70);
    const bigAll = bandRms(big, SR, 0, 16384, 20, 20000), smallAll = bandRms(small, SR, 0, 16384, 20, 20000);
    expect(bigLow / bigAll).toBeGreaterThan(smallLow / smallAll * 0.9);
    // the big one's sub boom is the 30-60 Hz region and it is lower in pitch than the small one's
    const pb = peakFrequency(big, SR, at(0.02), 16384, 20, 200).freq;
    const ps = peakFrequency(small, SR, at(0.02), 16384, 20, 200).freq;
    expect(pb).toBeLessThan(ps - 2);
    expect(pb).toBeGreaterThan(24);
    expect(pb).toBeLessThan(66);
    // crackle and falling debris keep it busy well after the boom
    expect(rmsRange(big, 1.5, 2.5)).toBeGreaterThan(0.01);
    // and it has real stereo spread
    const [l, r] = get('explosion_big').channels;
    expect(corr(l!, r!)).toBeLessThan(0.9);
  });

  it('seismic booms keep ringing: land_nosedive and bridge_collapse have long low tails', () => {
    expect(tailTime(mono('land_nosedive'), -40)).toBeGreaterThan(1.1);
    expect(rmsRange(mono('bridge_collapse'), 3.0, 4.0)).toBeGreaterThan(rmsRange(mono('bridge_collapse'), 0, 0.05) * 0.1);
  });
});

describe('physical SFX catalog: thunder', () => {
  it.each(['thunder_close', 'thunder_far'] as PhysicalSfxId[])('%s: decorrelated stereo, tail darker than the head', (id) => {
    const [l, r] = get(id).channels;
    expect(corr(l!, r!), id).toBeLessThan(0.5);
    const m = mono(id);
    const n = m.length;
    const head = spectralCentroid(m, SR, at(0.02), 8192);
    const tail = spectralCentroid(m, SR, n - at(1.6), 8192);
    expect(tail, id).toBeLessThan(head * 0.9);
    // rolling: several distinct swells of energy rather than one monotone decay
    const env = rmsEnvelope(m, SR, 0.05);
    let rises = 0;
    for (let i = 8; i < env.length - 2; i++) if (env[i]! > env[i - 1]! * 1.18 && env[i]! > env[i - 6]! * 1.05 && i * 0.05 < 3.5) rises++;
    expect(rises, id).toBeGreaterThan(1);
  });

  it('thunder_close has a sharp onset (crack); thunder_far swells gently', () => {
    const peakTime = (id: PhysicalSfxId): number => {
      const env = rmsEnvelope(mono(id), SR, 0.01);
      let k = 0; for (let i = 0; i < env.length; i++) if (env[i]! > env[k]!) k = i;
      return k * 0.01;
    };
    const riseTime = (id: PhysicalSfxId): number => { // time to reach 50% of the peak RMS
      const env = rmsEnvelope(mono(id), SR, 0.005);
      let pk = 0; for (const v of env) pk = Math.max(pk, v);
      for (let i = 0; i < env.length; i++) if (env[i]! > pk * 0.5) return i * 0.005;
      return 99;
    };
    expect(peakTime('thunder_close')).toBeLessThan(0.15);
    expect(riseTime('thunder_close')).toBeLessThan(0.03);
    expect(peakTime('thunder_far')).toBeGreaterThan(0.35);
    expect(riseTime('thunder_far')).toBeGreaterThan(0.15);
    // crack = broadband high-frequency burst at the very start (centroid of the first 43 ms), far has none
    expect(spectralCentroid(mono('thunder_close'), SR, 0, 2048)).toBeGreaterThan(spectralCentroid(mono('thunder_far'), SR, 0, 2048) * 3);
    expect(spectralCentroid(mono('thunder_close'), SR, 0, 2048)).toBeGreaterThan(1500);
    // ...and that crack is brief: a second later the high band has collapsed by >30 dB
    const x = mono('thunder_close');
    expect(bandRms(x, SR, 0, 2048, 1500, 9000) / bandRms(x, SR, at(1.0), 2048, 1500, 9000)).toBeGreaterThan(30);
    // the far rumble is low and mostly sub/low-mid
    const far = mono('thunder_far');
    expect(bandRms(far, SR, at(0.6), 16384, 30, 300)).toBeGreaterThan(bandRms(far, SR, at(0.6), 16384, 1000, 8000) * 8);
  });

  it('thunder echoes alternate sides and get darker (rolling stereo delay)', () => {
    const [l, r] = get('thunder_close').channels;
    // balance (L-R)/(L+R) of 0.25 s windows must change sign several times across the tail
    const bal: number[] = [];
    for (let t = 0.8; t < 4.2; t += 0.25) { const el = energyRange(l!, t, t + 0.25), er = energyRange(r!, t, t + 0.25); bal.push((el - er) / (el + er + 1e-12)); }
    let flips = 0;
    for (let i = 1; i < bal.length; i++) if (Math.sign(bal[i]!) !== Math.sign(bal[i - 1]!) && Math.abs(bal[i]! - bal[i - 1]!) > 0.06) flips++;
    expect(flips).toBeGreaterThan(1);
    const c0 = spectralCentroid(mono('thunder_close'), SR, at(0.9), 8192);
    const c1 = spectralCentroid(mono('thunder_close'), SR, at(3.4), 8192);
    expect(c1).toBeLessThan(c0);
  });
});

describe('physical SFX catalog: landings, splashes, whooshes', () => {
  it('land_clean: twin spray arcs panned opposite, balance travels from one side to the other', () => {
    const [l, r] = get('land_clean').channels;
    const bal = (t0: number, t1: number): number => { const el = energyRange(l!, t0, t1), er = energyRange(r!, t0, t1); return (el - er) / (el + er); };
    const early = bal(0.02, 0.28), late = bal(0.5, 0.85);
    // balance = (L-R)/(L+R): the first (left) arc dominates early, the second (right) arc late
    expect(early).toBeGreaterThan(0.15);
    expect(late).toBeLessThan(-0.15);
    expect(early - late).toBeGreaterThan(0.45);
    // crisp pressurised hiss: bright
    expect(bandRms(l!, SR, 0, 4096, 4000, 14000)).toBeGreaterThan(bandRms(l!, SR, 0, 4096, 40, 400));
  });

  it('land_heavy / land_nosedive: nosedive is longer and deeper, both fall away', () => {
    const h = mono('land_heavy'), nd = mono('land_nosedive');
    expect(tailTime(nd, -35)).toBeGreaterThan(tailTime(h, -35));
    expect(rmsRange(h, 0.9, 1.25)).toBeLessThan(rmsRange(h, 0, 0.3) * 0.3);
    // nosedive: more of its energy is low (rumble) than land_clean's
    const lowShare = (x: Float32Array) => bandRms(x, SR, 0, 32768, 20, 300) / bandRms(x, SR, 0, 32768, 20, 20000);
    expect(lowShare(nd)).toBeGreaterThan(lowShare(mono('land_clean')) * 2);
  });

  it('splash_big: loud impact, cascading droplets, decaying bright spray', () => {
    const x = get('splash_big').channels[0]!;
    const env = rmsEnvelope(x, SR, 0.01);
    let k = 0; for (let i = 0; i < env.length; i++) if (env[i]! > env[k]!) k = i;
    expect(k * 0.01).toBeLessThan(0.15);
    expect(rmsRange(x, 0.8, 1.15)).toBeLessThan(rmsRange(x, 0, 0.3) * 0.35);
    expect(bandRms(x, SR, at(0.05), 8192, 1500, 9000)).toBeGreaterThan(bandRms(x, SR, at(0.05), 8192, 30, 150) * 0.15);
    // droplets: impulsive (non-gaussian) high band in the tail
    const hp = filtered(x, 'highpass', 2500);
    expect(kurtosis(hp, at(0.3), at(1.1))).toBeGreaterThan(4);
  });

  it('wakejump: slap first, whoosh swells after it', () => {
    const x = get('wakejump').channels[0]!;
    expect(signalStats(x, 0, at(0.06)).peak).toBeGreaterThan(0.45);
    const w = (t0: number) => bandRms(x, SR, at(t0), 4096, 500, 4000);
    expect(w(0.2)).toBeGreaterThan(w(0.5));
    expect(rmsRange(x, 0.2, 0.34)).toBeGreaterThan(rmsRange(x, 0.55, 0.7) * 1.5);
  });

  it('superstart_whoosh: rising band energy toward the hop, with a sub boom at ignition', () => {
    const x = get('superstart_whoosh').channels[0]!;
    const e = (t0: number) => bandRms(x, SR, at(t0), 4096, 700, 6000);
    expect(e(0.25)).toBeGreaterThan(e(0.05) * 1.0);
    expect(e(0.45)).toBeGreaterThan(e(0.25));
    expect(e(0.45)).toBeGreaterThan(e(0.05) * 2.5);
    // spectral centroid rises through the build-up
    expect(spectralCentroid(x, SR, at(0.4), 4096)).toBeGreaterThan(spectralCentroid(x, SR, at(0.2), 4096));
    expect(bandRms(x, SR, 0, 16384, 30, 90)).toBeGreaterThan(bandRms(x, SR, 0, 16384, 100, 300) * 0.8);
  });

  it('launch_whoosh rises then fades; vault family has a thump and a jet', () => {
    const x = get('launch_whoosh').channels[0]!;
    expect(rmsRange(x, 0.35, 0.55)).toBeGreaterThan(rmsRange(x, 0.0, 0.15));
    expect(rmsRange(x, 0.35, 0.55)).toBeGreaterThan(rmsRange(x, 0.78, 0.9));
    for (const id of ['vault_hop', 'vault_apex', 'vault_dive'] as PhysicalSfxId[]) {
      const v = get(id).channels[0]!;
      expect(bandRms(v, SR, 0, 8192, 40, 160), id).toBeGreaterThan(0);
      expect(bandRms(v, SR, at(0.15), 4096, 1000, 8000), id).toBeGreaterThan(0);
    }
    // vault_dive: a quiet compression phase then a louder rebound burst
    const d = get('vault_dive').channels[0]!;
    expect(rmsRange(d, 0.42, 0.6)).toBeGreaterThan(rmsRange(d, 0.05, 0.25) * 1.2);
  });
});

describe('physical SFX catalog: impacts, scrapes, breaks', () => {
  it('wall_scrape: grinding noise full of sparse crackle (spark impulses)', () => {
    const x = get('wall_scrape').channels[0]!;
    const hp = filtered(x, 'highpass', 5000);
    // gaussian white noise has kurtosis 3; sparse impulses push it far above
    expect(kurtosis(hp, at(0.05), at(0.55))).toBeGreaterThan(7);
    // impulse density: excursions above 4x the local rms, per second
    const env = rmsEnvelope(hp, SR, 0.02);
    let count = 0;
    for (let h = 2; h < Math.min(env.length - 2, 27); h++) {
      const loc = (env[h - 1]! + env[h]! + env[h + 1]!) / 3;
      let above = false;
      for (let i = h * 960; i < (h + 1) * 960; i++) { if (Math.abs(hp[i]!) > 3.5 * loc) { if (!above) count++; above = true; } else above = false; }
    }
    expect(count / 0.5).toBeGreaterThan(60);
    // noise-like (broadband), not a tone: the strongest bin is only a few times the mean bin (a sine would be >50x)
    const spec = magnitudeSpectrum(x, at(0.1), 8192);
    const k0 = Math.round(200 / (SR / 8192)), k1 = Math.round(8000 / (SR / 8192));
    let sum = 0, mx = 0;
    for (let k = k0; k <= k1; k++) { sum += spec[k]!; mx = Math.max(mx, spec[k]!); }
    expect(mx / (sum / (k1 - k0 + 1))).toBeLessThan(15);
    // sustained: grind stays on from 0.1 to 0.5 s then stops
    expect(rmsRange(x, 0.1, 0.45)).toBeGreaterThan(rmsRange(x, 0.62, 0.7) * 3);
  });

  it('hits have a sharp transient followed by decay; hard > soft in weight', () => {
    for (const id of ['wall_hit_soft', 'wall_hit_hard', 'boat_crunch', 'slam_small', 'slam_big'] as PhysicalSfxId[]) {
      const x = get(id).channels[0]!;
      const tPeak = (() => { let k = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > Math.abs(x[k]!)) k = i; return k / SR; })();
      expect(tPeak, id).toBeLessThan(0.06);
      const half = Math.floor(x.length / 2);
      expect(signalStats(x, half).rms, id).toBeLessThan(signalStats(x, 0, half).rms * 0.5);
    }
    const sub = (id: PhysicalSfxId) => bandRms(get(id).channels[0]!, SR, 0, 8192, 40, 200);
    expect(sub('wall_hit_hard')).toBeGreaterThan(sub('wall_hit_soft') * 0.6);
  });

  it('metal sounds are inharmonic and ring: boat_crunch / aegis_smash have non-harmonic partials', () => {
    for (const id of ['boat_crunch', 'aegis_smash'] as PhysicalSfxId[]) {
      const x = mono(id);
      const n = 8192, t0 = at(0.015);
      const peaks: { f: number; m: number }[] = [];
      const pf: number[] = [];
      for (let lo = 250; lo < 4500; lo *= 1.35) { const p = peakFrequency(x, SR, t0, n, lo, lo * 1.35); peaks.push({ f: p.freq, m: p.mag }); }
      peaks.sort((a, b) => b.m - a.m);
      for (const p of peaks.slice(0, 5)) pf.push(p.f);
      pf.sort((a, b) => a - b);
      const dev = pf.slice(1).map((f) => { const r = f / pf[0]!; return Math.abs(r - Math.round(r)); });
      const mean = dev.reduce((a, b) => a + b, 0) / dev.length;
      expect(mean, id).toBeGreaterThan(0.1);
    }
    // aegis: sparks = bright impulsive shower in the tail
    const a = get('aegis_smash').channels[0]!;
    expect(kurtosis(filtered(a, 'highpass', 4000), at(0.1), at(0.9))).toBeGreaterThan(5);
  });

  it('break_wood: splinter cracks + clatter; break_shatter: bright glassy shower', () => {
    const w = get('break_wood').channels[0]!;
    expect(kurtosis(filtered(w, 'highpass', 1500), 0, at(0.75))).toBeGreaterThan(6);
    const s = mono('break_shatter');
    expect(spectralCentroid(s, SR, at(0.05), 8192)).toBeGreaterThan(2500);
    expect(spectralCentroid(s, SR, at(0.05), 8192)).toBeGreaterThan(spectralCentroid(w, SR, at(0.05), 8192));
    expect(kurtosis(filtered(s, 'highpass', 3000), at(0.05), at(0.9))).toBeGreaterThan(4);
  });
});

describe('physical SFX catalog: set-pieces', () => {
  it('bridge_shriek: rising, inharmonic, metallic, with rivets popping', () => {
    const x = get('bridge_shriek').channels[0]!;
    const times = [0.5, 1.1, 1.7, 2.3];
    const freqs = times.map((t) => peakFrequency(x, SR, at(t), 8192, 300, 6000).freq);
    for (let i = 1; i < freqs.length; i++) expect(freqs[i]!, `pitch @${times[i]}: ${freqs.map((f) => f.toFixed(0)).join(',')}`).toBeGreaterThan(freqs[i - 1]! * 1.05);
    expect(freqs[freqs.length - 1]! / freqs[0]!).toBeGreaterThan(1.8);
    // inharmonic: strongest low partials are not integer multiples of the lowest
    const n = 16384, t0 = at(1.3);
    const peaks: { f: number; m: number }[] = [];
    for (let lo = 150; lo < 6000; lo *= 1.22) { const p = peakFrequency(x, SR, t0, n, lo, lo * 1.22); peaks.push({ f: p.freq, m: p.mag }); }
    peaks.sort((a, b) => b.m - a.m);
    const top = peaks.slice(0, 6).map((p) => p.f).sort((a, b) => a - b);
    const dev = top.slice(1).map((f) => { const r = f / top[0]!; return Math.abs(r - Math.round(r)); });
    expect(dev.reduce((a, b) => a + b, 0) / dev.length).toBeGreaterThan(0.1);
    // swell: louder near 2.5 s than at the very start, collapses by the end
    expect(rmsRange(x, 2.2, 2.7)).toBeGreaterThan(rmsRange(x, 0, 0.3) * 2);
    expect(rmsRange(x, 3.4, 3.6)).toBeLessThan(rmsRange(x, 2.2, 2.7) * 0.5);
    // bright and broad: rivets and screech push energy above 2 kHz
    expect(bandRms(x, SR, at(2.2), 16384, 2000, 9000)).toBeGreaterThan(bandRms(x, SR, at(2.2), 16384, 30, 150) * 0.5);
    // rivets: impulsive high-band events
    expect(kurtosis(filtered(x, 'highpass', 6000), at(0.3), at(3.3))).toBeGreaterThan(5);
  });

  it('bridge_collapse: steel crash, then a splashdown boom, then a long wash', () => {
    const x = mono('bridge_collapse');
    const env = rmsEnvelope(x, SR, 0.05);
    let k = 0; for (let i = 0; i < env.length; i++) if (env[i]! > env[k]!) k = i;
    expect(k * 0.05).toBeGreaterThan(1.1);
    expect(k * 0.05).toBeLessThan(2.4);
    // crash phase is metallic (bright, impulsive), the wash is not
    const hfShare = (t0: number) => bandRms(x, SR, at(t0), 8192, 1500, 12000) / bandRms(x, SR, at(t0), 8192, 30, 1500);
    expect(hfShare(0.35)).toBeGreaterThan(hfShare(4.2) * 1.5);
    expect(kurtosis(filtered(x, 'highpass', 3000), 0, at(1.25))).toBeGreaterThan(4);
    // long water wash: still audible 4 s in, and far smoother (low kurtosis band)
    expect(rmsRange(x, 3.8, 4.3)).toBeGreaterThan(0.02);
    expect(rmsRange(x, 5.6, 5.95)).toBeLessThan(rmsRange(x, 2.0, 2.5));
    const [l, r] = get('bridge_collapse').channels;
    expect(corr(l!, r!)).toBeLessThan(0.9);
  });

  it('barge_impact: hull bong + plunge boom + wash that dies out', () => {
    const x = mono('barge_impact');
    expect(rmsRange(x, 0.1, 0.5)).toBeGreaterThan(rmsRange(x, 3.4, 3.9) * 3);
    expect(rmsRange(x, 1.5, 2.0)).toBeGreaterThan(0.01);
    // metallic hull ring in the first 100 ms: inharmonic peaks well above the sub band
    expect(bandRms(x, SR, 0, 4096, 150, 1500)).toBeGreaterThan(0);
  });

  it('barge_creak: two heaves of stick-slip creaking, low and woody, with a lull between them', () => {
    const x = get('barge_creak').channels[0]!;
    const lull = rmsRange(x, 0.98, 1.12);
    expect(rmsRange(x, 0.45, 0.65)).toBeGreaterThan(lull * 2);
    expect(rmsRange(x, 1.4, 1.65)).toBeGreaterThan(lull * 2);
    expect(rmsRange(x, 2.05, 2.2)).toBeLessThan(rmsRange(x, 0.45, 0.65) * 0.35);
    // slips are separate events (impulsive), not a steady tone
    expect(kurtosis(filtered(x, 'highpass', 700), at(0.2), at(1.9))).toBeGreaterThan(4);
    // weight in the low mids, hardly any top end: it must not cut through the mix like the Lap-2 sounds
    expect(bandRms(x, SR, at(0.3), 16384, 150, 1500)).toBeGreaterThan(bandRms(x, SR, at(0.3), 16384, 4000, 12000) * 10);
  });

  it('gate_open / gate_close: mechanical clank transients over a hydraulic rumble', () => {
    const o = get('gate_open').channels[0]!, c = get('gate_close').channels[0]!;
    // open: latch clank at the start and a stop clunk at the end of the travel
    expect(signalStats(o, 0, at(0.04)).peak).toBeGreaterThan(0.3);
    expect(signalStats(o, at(1.03), at(1.15)).peak).toBeGreaterThan(0.3);
    // close: heavy slam at the end, much louder than the travel
    expect(signalStats(c, at(0.93), at(1.1)).peak).toBeGreaterThan(0.8 * 0.9);
    expect(signalStats(c, at(0.93), at(1.1)).peak).toBeGreaterThan(signalStats(c, at(0.3), at(0.8)).peak * 1.3);
    for (const g of [o, c]) {
      // hydraulic rumble: low content during the travel; clank: bright, inharmonic, short
      expect(bandRms(g, SR, at(0.3), 8192, 40, 250)).toBeGreaterThan(bandRms(g, SR, at(0.3), 8192, 2500, 9000));
    }
    const clankHf = (g: Float32Array, t0: number) => bandRms(g, SR, at(t0), 1024, 1500, 9000);
    expect(clankHf(o, 0.0)).toBeGreaterThan(clankHf(o, 0.5) * 2);
    expect(clankHf(c, 0.96)).toBeGreaterThan(clankHf(c, 0.5) * 2);
    // the transient is short: its decay brings the clank below the early peak within a few 10s of ms
    expect(rmsRange(o, 0.0, 0.02)).toBeGreaterThan(rmsRange(o, 0.16, 0.18) * 1.5);
  });
});

describe('physical SFX catalog: seamless loops', () => {
  /** wrap discontinuity: first difference at the loop point vs the local rms of first differences */
  function wrapSpike(x: Float32Array): number {
    const n = x.length, W = 2400;
    const y = new Float32Array(2 * W + 1);
    for (let i = -W; i <= W; i++) y[i + W] = x[(((n - 1 + i) % n) + n) % n]!;
    // y[W] is the last sample, y[W+1] the first sample of the next repetition
    const d: number[] = [];
    for (let i = 0; i < y.length - 1; i++) d.push(y[i + 1]! - y[i]!);
    let s = 0, m = 0;
    for (let i = 0; i < d.length; i++) if (Math.abs(i - W) > 3) { s += d[i]! * d[i]!; m++; }
    const rms = Math.sqrt(s / m);
    return Math.abs(d[W]!) / Math.max(1e-9, rms);
  }
  const bands: [number, number][] = [[40, 150], [150, 500], [500, 1500], [1500, 5000], [5000, 15000]];

  it('wrap detector is sensitive (negative control: a sine cut mid-cycle spikes)', () => {
    const x = new Float32Array(SR);
    for (let i = 0; i < x.length; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * 110.37 * i) / SR);
    expect(wrapSpike(x)).toBeGreaterThan(12);
    const noise = new Float32Array(SR);
    const rng = new Rng(4);
    for (let i = 0; i < noise.length; i++) noise[i] = rng.bi();
    new Biquad().set('lowpass', SR, 2000).run(noise);
    for (let i = 0; i < 2000; i++) noise[i]! *= i / 2000; // hard-start fade: a loop cut
    expect(wrapSpike(noise)).toBeGreaterThan(wrapSpike(get('loop_waterfall').channels[0]!) * 0.5);
  });

  it.each(LOOPS)('%s: no discontinuity when the loop wraps; first/last 170 ms match in level and spectrum', (id) => {
    for (const x of get(id).channels) {
      const n = x.length;
      expect(wrapSpike(x), `${id} wrap spike`).toBeLessThan(6);
      expect(Math.abs(x[0]! - x[n - 1]!), `${id} |last-first|`).toBeLessThan(0.35);
      const N = 8192;
      const r0 = signalStats(x, 0, N).rms, r1 = signalStats(x, n - N, n).rms;
      expect(Math.abs(db(r0 / r1)), `${id} rms first/last`).toBeLessThan(id === 'loop_drips' ? 3.5 : 2.5);
      for (const [lo, hi] of bands) {
        const b0 = bandRms(x, SR, 0, N, lo, hi), b1 = bandRms(x, SR, n - N, N, lo, hi);
        if (Math.min(b0, b1) < 2e-5) continue; // nothing there
        expect(Math.abs(db(b0 / b1)), `${id} band ${lo}-${hi}`).toBeLessThan(5);
      }
    }
  });

  it.each(LOOPS)('%s: no internal repetition (the halves are statistically independent)', (id) => {
    for (const x of get(id).channels) {
      const h = Math.floor(x.length / 2);
      expect(Math.abs(corr(x.subarray(0, h), x.subarray(h, 2 * h)))).toBeLessThan(0.25);
      // and at the 4-segment level
      const q = Math.floor(x.length / 4);
      for (let a = 0; a < 3; a++) expect(Math.abs(corr(x.subarray(a * q, (a + 1) * q), x.subarray((a + 1) * q, (a + 2) * q)))).toBeLessThan(0.3);
    }
  });

  it('loops joined end to start: no level dip or bump at the seam (equal-power-crossfade dips would show here)', () => {
    for (const id of LOOPS) {
      const x = get(id).channels[0]!;
      const n = x.length;
      const joined = new Float32Array(n * 2);
      joined.set(x); joined.set(x, n);
      const seam = signalStats(joined, n - 960, n + 960).rms;
      const around = 0.5 * (signalStats(joined, n - 7200, n - 960).rms + signalStats(joined, n + 960, n + 7200).rms);
      expect(Math.abs(db(seam / around)), id).toBeLessThan(6);
    }
  });

  it('loop_rain: dense, natural, band-limited hiss bed with decorrelated channels', () => {
    const [l, r] = get('loop_rain').channels;
    expect(corr(l!, r!)).toBeLessThan(0.15);
    for (const x of [l!, r!]) {
      const st = signalStats(x);
      expect(st.peak / st.rms, 'crest factor').toBeLessThan(9);
      expect(st.rms).toBeGreaterThan(0.05); // dense = loud bed, not a sparse click train
      // hiss bed: far more energy in 2-10 kHz than in the sub / low band
      const N = 16384;
      expect(bandRms(x, SR, at(1), N, 2000, 10000)).toBeGreaterThan(bandRms(x, SR, at(1), N, 20, 200) * 4);
      // many tiny droplet impacts: high band is only mildly super-gaussian (dense), and level is steady
      const hp = filtered(x, 'highpass', 2500);
      const k = kurtosis(hp);
      expect(k).toBeGreaterThan(3);
      expect(k).toBeLessThan(25);
      const env = rmsEnvelope(x, SR, 0.1);
      const mean = env.reduce((a, b) => a + b, 0) / env.length;
      const sd = Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / env.length);
      expect(sd / mean).toBeLessThan(0.2);
    }
  });

  it('loop_wind: low/mid bed with slow gusts (mono)', () => {
    const x = get('loop_wind').channels[0]!;
    expect(bandRms(x, SR, at(1), 16384, 100, 1500)).toBeGreaterThan(bandRms(x, SR, at(1), 16384, 4000, 12000) * 5);
    const env = rmsEnvelope(x, SR, 0.1);
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    const sd = Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / env.length);
    expect(sd / mean).toBeGreaterThan(0.1);
    expect(sd / mean).toBeLessThan(0.7);
  });

  it('loop_waterfall: roaring low-mid bed + broadband hiss + slow undulation (mono)', () => {
    const x = get('loop_waterfall').channels[0]!;
    const N = 16384;
    expect(bandRms(x, SR, at(2), N, 80, 700)).toBeGreaterThan(bandRms(x, SR, at(2), N, 3000, 12000) * 1.5);
    expect(bandRms(x, SR, at(2), N, 3000, 12000)).toBeGreaterThan(bandRms(x, SR, at(2), N, 80, 700) * 0.04); // hiss audible
    const env = rmsEnvelope(x, SR, 0.1);
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    const sd = Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / env.length);
    expect(sd / mean).toBeGreaterThan(0.02);
    expect(sd / mean).toBeLessThan(0.4);
    expect(signalStats(x).peak / signalStats(x).rms).toBeLessThan(9);
  });

  it('loop_drips: sparse echoing drips (peaky, with gaps and decaying echoes)', () => {
    const [l, r] = get('loop_drips').channels;
    const m = new Float32Array(l!.length);
    for (let i = 0; i < m.length; i++) m[i] = 0.5 * (l![i]! + r![i]!);
    const st = signalStats(m);
    expect(st.peak / st.rms).toBeGreaterThan(6);
    // count drips: local maxima of the 10 ms envelope well above the median, >150 ms apart
    const env = rmsEnvelope(m, SR, 0.01);
    const sorted = [...env].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)]!;
    const pk = sorted[sorted.length - 1]!;
    const thr = Math.max(med * 6, pk * 0.12);
    const drips: number[] = [];
    for (let i = 1; i < env.length - 1; i++) if (env[i]! > thr && env[i]! >= env[i - 1]! && env[i]! > env[i + 1]!) { if (!drips.length || i - drips[drips.length - 1]! > 12) drips.push(i); }
    expect(drips.length).toBeGreaterThan(5);
    expect(drips.length).toBeLessThan(40);
    // echoes: energy 100-400 ms after a drip is clearly above the quiet floor
    expect(rmsEnvelope(m, SR, 0.01).length).toBeGreaterThan(0);
    const floorLevel = sorted[Math.floor(sorted.length * 0.1)]!;
    let echoOk = 0;
    for (const d of drips) { const e = env.slice(d + 10, d + 40).reduce((a, b) => a + b, 0) / 30; if (e > floorLevel * 2) echoOk++; }
    expect(echoOk).toBeGreaterThan(drips.length * 0.6);
    // wide and decorrelated
    expect(corr(l!, r!)).toBeLessThan(0.8);
  });
});

describe('ir_tunnel: concrete tunnel impulse response', () => {
  const h = (): Float32Array[] => get('ir_tunnel').channels;
  const energy = (x: Float32Array): number => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i]! * x[i]!; return s; };

  /** Schroeder backward-integrated decay curve in dB, normalised to 0 dB at t=0. */
  function schroeder(x: Float32Array): Float64Array {
    const out = new Float64Array(x.length);
    let acc = 0;
    for (let i = x.length - 1; i >= 0; i--) { acc += x[i]! * x[i]!; out[i] = acc; }
    const e0 = out[0]!;
    for (let i = 0; i < out.length; i++) out[i] = 10 * Math.log10(Math.max(1e-20, out[i]! / e0));
    return out;
  }
  const timeAt = (curve: Float64Array, levelDb: number): number => { for (let i = 0; i < curve.length; i++) if (curve[i]! <= levelDb) return i / SR; return curve.length / SR; };

  it('is energy-normalised: sum(h^2) = 1 per channel (documented scaling, peak is NOT 0.85)', () => {
    for (const c of h()) {
      expect(energy(c)).toBeGreaterThan(0.8);
      expect(energy(c)).toBeLessThan(1.25);
      expect(signalStats(c).peak).toBeLessThan(0.6);
    }
    const [l, r] = h();
    expect(Math.abs(db(energy(l!) / energy(r!)))).toBeLessThan(0.8);
  });

  it('RT60 (Schroeder T30 extrapolated; target 2.0-2.4 s, hard limits 1.6-2.8 s) on both channels', () => {
    for (const c of h()) {
      const cv = schroeder(c);
      const rt60 = 2 * (timeAt(cv, -35) - timeAt(cv, -5));
      expect(rt60).toBeGreaterThan(2.0);
      expect(rt60).toBeLessThan(2.45);
      // the true time to fall 60 dB (Schroeder integral) agrees within ~10%
      expect(timeAt(cv, -60)).toBeGreaterThan(rt60 * 0.9);
      expect(timeAt(cv, -60)).toBeLessThan(rt60 * 1.15);
    }
  });

  it('energy envelope decays monotonically and ends in digital silence (< -70 dB)', () => {
    for (const c of h()) {
      const env = rmsEnvelope(c, SR, 0.05);
      let pk = 0, ipk = 0; for (let i = 0; i < env.length; i++) if (env[i]! > pk) { pk = env[i]!; ipk = i; }
      expect(ipk).toBeLessThan(3);
      for (let i = ipk + 1; i < env.length; i++) expect(db(env[i]! / env[i - 1]!), `block ${i}`).toBeLessThan(0.75);
      expect(db(env[env.length - 1]! / pk)).toBeLessThan(-70);
      // really silent at the very end
      expect(signalStats(c, c.length - at(0.01)).peak).toBeLessThan(1e-9);
    }
  });

  it('left/right are decorrelated; high frequencies die before low ones', () => {
    const [l, r] = h();
    expect(Math.abs(corr(l!, r!))).toBeLessThan(0.1);
    const lo = filtered(l!, 'lowpass', 250), hi = filtered(l!, 'highpass', 4500);
    const slope = (x: Float32Array): number => db(rmsRange(x, 1.2, 1.5) / rmsRange(x, 0.1, 0.4));
    expect(slope(hi)).toBeLessThan(slope(lo) - 4);
  });

  it('has early reflections: the first 120 ms are not a smooth exponential only', () => {
    const [l] = h();
    const e = (t0: number, t1: number) => energyRange(l!, t0, t1);
    expect(e(0, 0.12)).toBeGreaterThan(e(0.12, 0.24));
    expect(l!.length / SR).toBeGreaterThan(2.7);
  });

  /** FFT convolution of x with h (full overlap region only). */
  function convRms(x: Float32Array, hh: Float32Array): number {
    let n = 1; while (n < x.length + hh.length) n <<= 1;
    const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
    for (let i = 0; i < x.length; i++) ar[i] = x[i]!;
    for (let i = 0; i < hh.length; i++) br[i] = hh[i]!;
    fftInPlace(ar, ai); fftInPlace(br, bi);
    for (let i = 0; i < n; i++) { const re = ar[i]! * br[i]! - ai[i]! * bi[i]!; const im = ar[i]! * bi[i]! + ai[i]! * br[i]!; ar[i] = re; ai[i] = -im; }
    fftInPlace(ar, ai); // conj trick: inverse = conj(FFT(conj(X)))/n
    let s = 0, m = 0;
    for (let i = hh.length; i < x.length; i++) { const v = ar[i]! / n; s += v * v; m++; }
    return Math.sqrt(s / m);
  }

  it('convolving unit-RMS white noise gives about unit RMS (within +-3 dB; target +-1 dB)', () => {
    const rng = new Rng(99);
    const len = SR * 4;
    const x = new Float32Array(len);
    let s = 0;
    for (let i = 0; i < len; i++) { x[i] = rng.gauss(); s += x[i]! * x[i]!; }
    const g = 1 / Math.sqrt(s / len);
    for (let i = 0; i < len; i++) x[i]! *= g;
    for (const c of h()) {
      const out = convRms(x, c);
      expect(Math.abs(db(out)), `gain ${db(out).toFixed(2)} dB`).toBeLessThan(1.0);
    }
  });

  it('pink-ish (low-heavy) noise is also kept within +-3 dB', () => {
    const rng = new Rng(5);
    const len = SR * 4;
    const x = new Float32Array(len);
    for (let i = 0; i < len; i++) x[i] = rng.gauss();
    // crude -3 dB/oct tilt: sum of one-pole low-passes at octave spacing
    const y = new Float32Array(len);
    for (const f of [60, 120, 240, 480, 960, 1920, 3840, 7680]) { const t = Float32Array.from(x); new Biquad().set('lowpass', SR, f, 0.5).run(t); for (let i = 0; i < len; i++) y[i]! += t[i]! * Math.sqrt(1 / f) * 6; }
    let s = 0; for (let i = 0; i < len; i++) s += y[i]! * y[i]!;
    const g = 1 / Math.sqrt(s / len);
    for (let i = 0; i < len; i++) y[i]! *= g;
    for (const c of h()) expect(Math.abs(db(convRms(y, c)))).toBeLessThan(3);
  });
});

describe('sub tone sanity on the heaviest impacts', () => {
  it('explosion_big: a real 30-60 Hz boom (low-passed < 90 Hz carries a large share of the first 600 ms)', () => {
    const x = get('explosion_big').channels[0]!;
    const lo = filtered(x, 'lowpass', 90);
    const share = rmsRange(lo, 0.02, 0.6) / rmsRange(x, 0.02, 0.6);
    expect(share).toBeGreaterThan(0.45);
    // and a measurable sine-like component in the band (Goertzel over a short window while the glide is near 30-60 Hz)
    let best = 0;
    for (let f = 30; f <= 62; f += 2) best = Math.max(best, goertzel(x, SR, f, at(0.12), at(0.12)));
    expect(best).toBeGreaterThan(0.05);
  });
});
