/**
 * Verification of the procedural soundtrack AudioWorklet (src/audio/music-worklet.js) in Node, using
 * the real file via the shared worklet harness. Everything is deterministic (seeded) and offline.
 *
 * Method notes
 *  - "A/B" tests: A renders a state for N bars; B renders the same seed with a state request made
 *    mid-bar. The processor is deterministic and every layer is an independent stem, so B - A is
 *    *exactly* zero until the first thing that depends on the request (the riser, one beat before the
 *    bar line, for steps up; the bar line itself for steps down). That makes "the new layer is silent
 *    before the bar line and present after" an exact statement instead of a spectral guess.
 *  - Some checks use test hooks the processor exposes as plain properties (transitions, stemGain,
 *    stemMask, peakMix, ...): they are inert in the browser.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { estimateBpm, magnitudeSpectrum, signalStats } from '../src/audio/analysis';
import { Biquad, rmsOf } from '../src/audio/dsp';
import { MUSIC_BPM, MUSIC_FINAL_LIFT, MUSIC_PARAMS, MUSIC_PROCESSOR, MUSIC_STATE_CODE } from '../src/audio/protocol';
import { createReactiveMusic } from '../src/audio/ReactiveMusicSynth';
import { loadWorklet, runProcessor, type ProcessorCtor } from './audio-harness';

// ───────────────────────────── helpers ─────────────────────────────

interface Transition { frame: number; bar: number; from: number; to: number }
interface MusicProc {
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
  bar: number; activeState: number; tempoMul: number; layerMask: number; frame: number;
  readonly transitions: Transition[]; readonly transitionCount: number;
  stemMask: number; readonly stemGain: Float32Array;
  voicesActive: number; voicesMax: number; peakMix: number; nanResets: number; rampLen: number;
  pads: Array<{ c1L: number }>; bass2: { c1: number }; lead: { c2: number };
  maxGainStep: number; readonly stolen: Int32Array;
}

const S = MUSIC_STATE_CODE;
const OFF = S.off, TITLE = S.title, RACE = S.race, INTENSE = S.intense, FINAL = S.final, RESULTS = S.results;
const NAMES = ['off', 'title', 'race', 'intense', 'final', 'results'];
const RANK = [0, 1, 2, 3, 4, 1];
const STEM = { DRUM: 0, SNARE: 1, PERC: 2, BASS1: 3, BASS2: 4, STAB: 5, PAD: 6, LEAD: 7, ARP: 8, BELL: 9, HAT2: 10, BRASS: 11, FX: 12 };
const mulOf = (state: number): number => (state === FINAL ? MUSIC_FINAL_LIFT : 1);
/** frames in one bar (4 beats) */
const barFrames = (sr: number, mul = 1): number => (240 * sr) / (MUSIC_BPM * mul);
const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));

let Ctor: ProcessorCtor;
beforeAll(async () => {
  const w = await loadWorklet('music-worklet.js', 48000);
  const c = w.processors.get(MUSIC_PROCESSOR);
  if (!c) throw new Error('sw-music not registered');
  Ctor = c;
});

/** The processor reads the global `sampleRate` in its constructor only, so one module load serves every rate. */
function makeProc(sr: number, seed = 1): MusicProc {
  (globalThis as unknown as { sampleRate: number }).sampleRate = sr;
  return new Ctor({ processorOptions: { seed } }) as unknown as MusicProc;
}

type Sched = Array<[number, number]>; // [seconds, state code]
function render(sr: number, frames: number, sched: Sched, opts: { seed?: number; level?: number; setup?: (p: MusicProc) => void } = {}) {
  const proc = makeProc(sr, opts.seed ?? 1);
  opts.setup?.(proc);
  let si = 0;
  const params: Record<string, number> = { state: 0, level: opts.level ?? 1 };
  const out = runProcessor(proc, sr, frames, params, {
    outputChannels: 2,
    onQuantum: (_q, t, p) => { while (si < sched.length && sched[si]![0] <= t) { p.state = sched[si]![1]; si++; } },
  });
  return { L: out[0]!, R: out[1]!, proc };
}

function mono(L: Float32Array, R: Float32Array, from: number, to: number): Float32Array {
  const m = new Float32Array(to - from);
  for (let i = 0; i < m.length; i++) m[i] = 0.5 * (L[from + i]! + R[from + i]!);
  return m;
}
function diff(a: Float32Array, b: Float32Array): Float32Array {
  const d = new Float32Array(Math.min(a.length, b.length));
  for (let i = 0; i < d.length; i++) d[i] = a[i]! - b[i]!;
  return d;
}
function maxAbs(x: Float32Array, from: number, to: number): number {
  let m = 0;
  for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) { const v = Math.abs(x[i]!); if (v > m) m = v; }
  return m;
}
function maxStep(x: Float32Array, from: number, to: number): number {
  let m = 0;
  for (let i = Math.max(1, from); i < Math.min(x.length, to); i++) { const v = Math.abs(x[i]! - x[i - 1]!); if (v > m) m = v; }
  return m;
}
function bandpass(x: Float32Array, sr: number, lo: number, hi: number): Float32Array {
  const y = Float32Array.from(x);
  new Biquad().set('highpass', sr, lo, 0.707).run(y);
  new Biquad().set('highpass', sr, lo, 0.707).run(y);
  new Biquad().set('lowpass', sr, hi, 0.707).run(y);
  new Biquad().set('lowpass', sr, hi, 0.707).run(y);
  return y;
}
/** mean spectral power (dB) in [lo,hi] over 8192-point Hann windows */
function avgBandDb(x: Float32Array, sr: number, from: number, to: number, lo: number, hi: number): number {
  const N = 8192, bin = sr / N;
  let s = 0, n = 0;
  for (let st = from; st + N <= to; st += N / 2) {
    const sp = magnitudeSpectrum(x, st, N);
    for (let k = Math.floor(lo / bin); k <= Math.ceil(hi / bin); k++) s += sp[k]! * sp[k]!;
    n++;
  }
  return 10 * Math.log10(s / Math.max(1, n) + 1e-20);
}
/** peaks per bar of the >8 kHz band envelope (hat / noise onsets) */
function highBandOnsetsPerBar(x: Float32Array, sr: number, from: number, to: number, bars: number): number {
  const y = Float32Array.from(x.subarray(from, to));
  new Biquad().set('highpass', sr, 8000, 0.707).run(y);
  new Biquad().set('highpass', sr, 8000, 0.707).run(y);
  const hop = Math.round(0.003 * sr), win = 6;
  const env: number[] = [];
  for (let i = 0; i + 2 * hop <= y.length; i += hop) {
    let s = 0;
    for (let j = 0; j < 2 * hop; j++) s += y[i + j]! * y[i + j]!;
    env.push(Math.sqrt(s / (2 * hop)));
  }
  const ref = Float64Array.from(env).sort()[Math.floor(env.length * 0.98)]!;
  let cnt = 0;
  for (let i = win; i < env.length - win; i++) {
    let isMax = true;
    for (let k = -win; k <= win; k++) if (env[i + k]! > env[i]!) { isMax = false; break; }
    if (isMax && env[i]! > 0.2 * ref) cnt++;
  }
  return cnt / bars;
}

/** Streams a processor with reusable buffers (no big outputs); `onBlock` sees every rendered quantum. */
function stream(
  proc: MusicProc, sr: number, frames: number,
  schedule: (t: number, q: number) => { state?: number; level?: number } | null,
  onBlock?: (L: Float32Array, R: Float32Array, q: number) => void,
): { ms: number } {
  const Q = 128;
  const oq = [new Float32Array(Q), new Float32Array(Q)];
  const params = { state: new Float32Array(1), level: new Float32Array(1) };
  params.level[0] = 1;
  const inputs: Float32Array[][] = [[]];
  const outputs = [oq];
  const nq = Math.ceil(frames / Q);
  let ms = 0;
  for (let q = 0; q < nq; q++) {
    const ev = schedule((q * Q) / sr, q);
    if (ev) { if (ev.state !== undefined) params.state[0] = ev.state; if (ev.level !== undefined) params.level[0] = ev.level; }
    const t0 = performance.now();
    proc.process(inputs, outputs, params);
    ms += performance.now() - t0;
    onBlock?.(oq[0]!, oq[1]!, q);
  }
  return { ms };
}
const heapUsed = (): number | null => {
  const p = (globalThis as unknown as { process?: { memoryUsage?: () => { heapUsed: number } } }).process;
  return p?.memoryUsage ? p.memoryUsage().heapUsed : null;
};
/** a gc() function: from --expose-gc, or switched on at run time through the v8 module (no @types/node here) */
function getGc(): (() => void) | null {
  const g = globalThis as unknown as { gc?: () => void; process?: { getBuiltinModule?: (n: string) => unknown } };
  if (typeof g.gc === 'function') return g.gc;
  try {
    const v8 = g.process?.getBuiltinModule?.('node:v8') as { setFlagsFromString(f: string): void } | undefined;
    const vm = g.process?.getBuiltinModule?.('node:vm') as { runInNewContext(c: string): unknown } | undefined;
    if (!v8 || !vm) return null;
    v8.setFlagsFromString('--expose-gc');
    const f = vm.runInNewContext('gc');
    return typeof f === 'function' ? (f as () => void) : null;
  } catch { return null; }
}
const cpuMs = (): number | null => {
  const p = (globalThis as unknown as { process?: { cpuUsage?: () => { user: number; system: number } } }).process;
  if (!p?.cpuUsage) return null;
  const u = p.cpuUsage();
  return (u.user + u.system) / 1000;
};

/** tiny deterministic PRNG for fuzz schedules (the test must not use Math.random either) */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const REPORT: Record<string, unknown> = {};
afterAll(() => { console.log('MUSIC_REPORT ' + JSON.stringify(REPORT)); });

// ───────────────────────────── 1. contract ─────────────────────────────

describe('music worklet contract', () => {
  it('registers sw-music with exactly the MUSIC_PARAMS descriptors (k-rate)', () => {
    const ctor = Ctor as unknown as { parameterDescriptors: Array<{ name: string; defaultValue: number; minValue: number; maxValue: number; automationRate: string }> };
    const d = ctor.parameterDescriptors;
    expect(d.length).toBe(MUSIC_PARAMS.length);
    for (let i = 0; i < d.length; i++) {
      expect(d[i]!.name).toBe(MUSIC_PARAMS[i]!.name);
      expect(d[i]!.defaultValue).toBe(MUSIC_PARAMS[i]!.def);
      expect(d[i]!.minValue).toBe(MUSIC_PARAMS[i]!.min);
      expect(d[i]!.maxValue).toBe(MUSIC_PARAMS[i]!.max);
      expect(d[i]!.automationRate).toBe('k-rate');
    }
  });

  it('the file is self-contained plain JS: no import/export, no Math.random', () => {
    const files = import.meta.glob('../src/audio/music-worklet.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(files)[0]!;
    expect(src.length).toBeGreaterThan(1000);
    expect(/^\s*(import|export)\s/m.test(src)).toBe(false);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // comments may mention these words
    expect(/import\s*\(/.test(code)).toBe(false);
    expect(code.includes('Math.random')).toBe(false);
  });

  it('ReactiveMusicSynth wires the node and only writes changed params', () => {
    const calls: Array<[string, number, number]> = [];
    let ctorArgs: { name: string; opts: Record<string, unknown> } | null = null;
    let disconnected = 0, connectedTo: unknown = null;
    class FakeNode {
      parameters = new Map<string, { setValueAtTime(v: number, t: number): void }>();
      onprocessorerror: unknown = null;
      constructor(_ctx: unknown, name: string, opts: Record<string, unknown>) {
        ctorArgs = { name, opts };
        for (const p of ['state', 'level']) this.parameters.set(p, { setValueAtTime: (v, t) => { calls.push([p, v, t]); } });
      }
      connect(d: unknown) { connectedTo = d; }
      disconnect() { disconnected++; }
    }
    const g = globalThis as unknown as { AudioWorkletNode?: unknown };
    const prev = g.AudioWorkletNode;
    g.AudioWorkletNode = FakeNode;
    try {
      const ctx = { currentTime: 1.25 } as unknown as BaseAudioContext;
      const dest = {} as AudioNode;
      const m = createReactiveMusic(ctx, dest);
      const a = ctorArgs as unknown as { name: string; opts: { numberOfInputs: number; numberOfOutputs: number; outputChannelCount: number[]; processorOptions: { seed: number } } };
      expect(a.name).toBe(MUSIC_PROCESSOR);
      expect(a.opts.numberOfInputs).toBe(0);
      expect(a.opts.numberOfOutputs).toBe(1);
      expect(a.opts.outputChannelCount).toEqual([2]);
      expect(typeof a.opts.processorOptions.seed).toBe('number');
      expect(connectedTo).toBe(dest);
      m.setState('off'); // unchanged from the worklet default: no write
      m.setState('race'); m.setState('race'); m.setState('final');
      m.setLevel(1); m.setLevel(0.5); m.setLevel(0.5); m.setLevel(7); m.setLevel(Number.NaN);
      expect(calls).toEqual([
        ['state', S.race, 1.25], ['state', S.final, 1.25],
        ['level', 0.5, 1.25], ['level', 1, 1.25], ['level', 0, 1.25],
      ]);
      m.dispose(); m.dispose(); m.setState('title');
      expect(disconnected).toBe(1);
      expect(calls.length).toBe(5);
    } finally { g.AudioWorkletNode = prev; }
  });
});

// ───────────────────────────── 2. tempo ─────────────────────────────

describe('tempo', () => {
  for (const sr of [44100, 48000, 96000]) {
    it(`race ~142 BPM, intense ~142, final ~150.5 (x1.06) at ${sr} Hz`, () => {
      const res: Record<string, number> = {};
      for (const [name, st, want, mul] of [['race', RACE, 142, 1], ['intense', INTENSE, 142, 1], ['final', FINAL, 142 * 1.06, 1.06]] as const) {
        const { L, R, proc } = render(sr, Math.round(24 * sr), [[0, st]]);
        const m = mono(L, R, 8 * sr, 24 * sr);
        const e = estimateBpm(m, sr, 100, 190);
        res[name] = Math.round(e.bpm * 10) / 10;
        expect(Math.abs(e.bpm - want), `${name}@${sr}: ${e.bpm}`).toBeLessThan(2);
        expect(proc.tempoMul).toBeCloseTo(mul, 6);
      }
      if (sr === 48000) REPORT.bpm48k = res;
    }, 60_000);
  }

  it('the bar clock is exact: N bars take N * 240*sr/142 frames (x1/1.06 in the final state)', () => {
    for (const sr of [44100, 48000, 96000]) {
      for (const st of [RACE, FINAL]) {
        const bars: number[] = [];
        const frames = Math.round(12 * barFrames(sr, mulOf(st)));
        const proc = makeProc(sr);
        let prev = 0;
        stream(proc, sr, frames, (_t, q) => (q === 0 ? { state: st } : null), (_l, _r, q) => { if (proc.bar !== prev) { bars.push(q * 128); prev = proc.bar; } });
        // bar k starts at frame k * barLen; it is observed at the start of the quantum after it
        for (let k = 1; k <= bars.length; k++) {
          const exact = k * barFrames(sr, mulOf(st));
          expect(bars[k - 1]! + 128 - exact, `bar ${k} ${NAMES[st]} @${sr}`).toBeGreaterThanOrEqual(0);
          expect(bars[k - 1]! + 128 - exact).toBeLessThan(2 * 128);
        }
        expect(bars.length).toBeGreaterThanOrEqual(11);
      }
    }
  }, 60_000);
});

// ───────────────────────────── 3. bar-aligned layer changes ─────────────────────────────

const PAIRS: Array<[number, number]> = [];
for (const f of [TITLE, RACE, INTENSE, FINAL]) for (const t of [TITLE, RACE, INTENSE, FINAL]) if (f !== t) PAIRS.push([f, t]);
/** results is reachable from / to every racing state too */
const RESULT_PAIRS: Array<[number, number]> = [];
for (const s of [TITLE, RACE, INTENSE, FINAL]) { RESULT_PAIRS.push([s, RESULTS]); RESULT_PAIRS.push([RESULTS, s]); }
const hasL3 = (s: number): boolean => s === INTENSE || s === FINAL;

describe('bar-aligned state changes (A/B renders)', () => {
  const rows: Array<Record<string, unknown>> = [];
  afterAll(() => { REPORT.transitions48k = rows; });

  const cases: Array<[number, number, number]> = [];
  for (const sr of [48000, 44100]) for (const [f, t] of PAIRS) cases.push([sr, f, t]);
  for (const [f, t] of RESULT_PAIRS) cases.push([48000, f, t]);
  {
    for (const [sr, from, to] of cases) {
      it(`${NAMES[from]} -> ${NAMES[to]} @${sr}: applied exactly on the bar line, layer silent before / present after`, () => {
        const mf = mulOf(from), mt = mulOf(to);
        const bar = barFrames(sr, mf);
        const frames = Math.round(5 * barFrames(sr, 1));
        const reqTime = ((1 + 6 / 16) * bar) / sr; // mid bar 1 (step 6) -> applies at the start of bar 2
        const A = render(sr, frames, [[0, from]]);
        const B = render(sr, frames, [[0, from], [reqTime, to]]);

        // 1. exact bar-line frame
        const tr = B.proc.transitions;
        expect(tr.length).toBe(2);
        expect(tr[0]).toEqual({ frame: 0, bar: 0, from: OFF, to: from });
        expect(tr[1]!.from).toBe(from);
        expect(tr[1]!.to).toBe(to);
        expect(tr[1]!.bar).toBe(2);
        const barStart = 2 * bar;
        expect(tr[1]!.frame).toBe(Math.round(barStart));
        expect(Math.abs(tr[1]!.frame - barStart)).toBeLessThanOrEqual(1);
        expect(A.proc.transitions.length).toBe(1);

        // 2. B == A (bit exact) until the first thing that depends on the request
        const up = RANK[to]! > RANK[from]!;
        const riserStart = Math.round(bar * (1 + 24 / 32));
        const exactUntil = up ? riserStart : tr[1]!.frame;
        const D = diff(B.L, A.L);
        expect(maxAbs(D, 0, exactUntil), 'identical before').toBe(0);

        // 3. the riser (steps up only) is audible in the last beat; nothing at all for steps down
        const beat = Math.round(bar / 4);
        const b0 = tr[1]!.frame;
        if (up) expect(db(rmsOf(D, b0 - beat, b0))).toBeGreaterThan(-45);
        else expect(maxAbs(D, b0 - beat, b0)).toBe(0);

        // 4. new material present after the bar line
        const postRms = db(rmsOf(D, b0, b0 + Math.round(barFrames(sr, mt))));
        expect(postRms, 'difference after the bar line').toBeGreaterThan(-30);

        // 5. lead-band (L3) evidence: into L3 the 0.8-2.5 kHz band of the difference jumps after the bar line
        const lead = bandpass(D, sr, 800, 2500);
        const leadPre = db(rmsOf(lead, b0 - beat, b0));
        const leadPost = db(rmsOf(lead, b0 + Math.round(bar / 4), b0 + Math.round(1.5 * barFrames(sr, mt))));
        if (hasL3(to) && !hasL3(from)) expect(leadPost - Math.max(leadPre, -80), 'lead-band energy appears').toBeGreaterThan(5);
        if (hasL3(from) && !hasL3(to) && to !== RESULTS) { // (results has its own soft arps / bells in the same band)
          const a = bandpass(A.L, sr, 800, 2500), b = bandpass(B.L, sr, 800, 2500);
          const from0 = b0 + Math.round(0.5 * bar), to0 = b0 + Math.round(2.5 * bar);
          expect(db(rmsOf(b, from0, to0)) - db(rmsOf(a, from0, to0)), 'lead-band energy disappears').toBeLessThan(-2);
        }

        // 6. state flags + tempo switch exactly on the bar line (next bar boundary uses the new tempo)
        expect(B.proc.activeState).toBe(to);
        expect(B.proc.tempoMul).toBeCloseTo(mt, 9);
        expect(B.proc.layerMask).toBe([0, 1, 3, 7, 15, 16][to]);
        expect(Array.from(B.proc.stemGain).slice(0, 12).some((g) => g > 0)).toBe(true);
        const expectBars = 2 + Math.floor((Math.ceil(frames / 128) * 128 - 1 - tr[1]!.frame) / barFrames(sr, mt)) ;
        expect(Math.abs(B.proc.bar - expectBars)).toBeLessThanOrEqual(1);

        if (sr === 48000) rows.push({ pair: `${NAMES[from]}->${NAMES[to]}`, frame: tr[1]!.frame, exact: Math.round(barStart * 100) / 100, riserStart, postRmsDb: Math.round(postRms * 10) / 10, leadPreDb: Math.round(leadPre), leadPostDb: Math.round(leadPost) });
      }, 60_000);
    }
  }

  it('tempo lift: the NEXT bar line after entering/leaving final is at the new bar length', () => {
    const sr = 48000;
    for (const [from, to] of [[INTENSE, FINAL], [FINAL, INTENSE], [RACE, FINAL], [FINAL, TITLE]] as const) {
      const bar = barFrames(sr, mulOf(from));
      const frames = Math.round(7 * barFrames(sr, 1));
      const seen: Array<[number, number]> = [];
      const proc = makeProc(sr);
      let prev = 0;
      stream(proc, sr, frames, (t, q) => (q === 0 ? { state: from } : t >= (1.4 * bar) / sr && t < (1.4 * bar) / sr + 0.01 ? { state: to } : null),
        (_l, _r, q) => { if (proc.bar !== prev) { seen.push([proc.bar, q * 128]); prev = proc.bar; } });
      const t1 = proc.transitions[1]!.frame; // bar 2
      const next = seen.find((s) => s[0] === 3)!; // quantum in which bar 3 first shows
      const expectNext = t1 + barFrames(sr, mulOf(to));
      expect(next[1] + 128 - expectNext, `${NAMES[from]}->${NAMES[to]}`).toBeGreaterThanOrEqual(0);
      expect(next[1] + 128 - expectNext).toBeLessThan(2 * 128);
    }
  }, 60_000);
});

// ───────────────────────────── 4. per state level / spectrum ─────────────────────────────

describe('per-state output', () => {
  const stats: Record<string, { rmsDb: number; peak: number; peakMix: number; maxStep: number; dc: number; corr: number }> = {};
  const bands: Record<string, number[]> = {};
  const onsets: Record<string, number> = {};
  const sr = 48000;
  const settle = (st: number): number => Math.round(3 * barFrames(sr, mulOf(st)));

  for (const st of [TITLE, RACE, INTENSE, FINAL, RESULTS]) {
    it(`${NAMES[st]}: finite, |peak| <= 0.95, pre-limiter peak <= 0.8, sane RMS, no DC, true stereo`, () => {
      const frames = Math.round(11 * barFrames(sr, mulOf(st)));
      const { L, R, proc } = render(sr, frames, [[0, st]]);
      const from = settle(st);
      const sl = signalStats(L, from), sR = signalStats(R, from);
      expect(sl.nonFinite + sR.nonFinite).toBe(0);
      expect(Math.max(sl.peak, sR.peak)).toBeLessThanOrEqual(0.95);
      expect(proc.peakMix).toBeLessThanOrEqual(0.8);
      expect(proc.nanResets).toBe(0);
      expect(Math.abs(sl.dc)).toBeLessThan(0.002);
      expect(sl.rms).toBeGreaterThan(0.1);
      expect(db(sl.rms), 'RMS dBFS').toBeGreaterThan(-17);
      expect(db(sl.rms)).toBeLessThan(-11.5);
      let sx = 0, sa = 0, sb = 0;
      for (let i = from; i < frames; i++) { sx += L[i]! * R[i]!; sa += L[i]! * L[i]!; sb += R[i]! * R[i]!; }
      const corr = sx / Math.sqrt(sa * sb);
      expect(corr).toBeLessThan(0.97); // not mono: pads / arps / hats are wide
      expect(corr).toBeGreaterThan(0.2); // but bass / kick / snare / lead keep the centre
      const bars = (frames - from) / barFrames(sr, mulOf(st));
      stats[NAMES[st]!] = { rmsDb: Math.round(db(sl.rms) * 10) / 10, peak: Math.round(Math.max(sl.peak, sR.peak) * 1000) / 1000, peakMix: Math.round(proc.peakMix * 1000) / 1000, maxStep: Math.round(maxStep(L, from, frames) * 1000) / 1000, dc: sl.dc, corr: Math.round(corr * 100) / 100 };
      bands[NAMES[st]!] = [avgBandDb(L, sr, from, frames, 30, 150), avgBandDb(L, sr, from, frames, 150, 700), avgBandDb(L, sr, from, frames, 700, 4000), avgBandDb(L, sr, from, frames, 8000, 16000)].map((v) => Math.round(v * 10) / 10);
      onsets[NAMES[st]!] = Math.round(highBandOnsetsPerBar(L, sr, from, frames, bars) * 10) / 10;
    }, 60_000);
  }

  it('loudness is consistent across states (within 2 dB of each other)', () => {
    const v = Object.values(stats).map((s) => s.rmsDb);
    expect(Math.max(...v) - Math.min(...v)).toBeLessThan(2);
    expect(Math.abs(stats.race!.rmsDb + 14)).toBeLessThan(1.5); // "about -14 dBFS RMS on race"
    REPORT.state = stats; REPORT.bands = bands; REPORT.hatOnsetsPerBar = onsets;
  });

  it('spectra differ as designed: L3 adds mid-high lead/arp energy, L2 adds hat air, L4 doubles hat onsets', () => {
    // [low 30-150, mid 150-700, hi-mid 700-4k, air 8-16k] in dB
    expect(bands.intense![2]! - bands.race![2]!, 'L3 hi-mid').toBeGreaterThan(2);
    expect(bands.final![2]! - bands.race![2]!, 'L3 persists in final').toBeGreaterThan(2);
    expect(bands.race![3]! - bands.title![3]!, 'L2 hats/snare air').toBeGreaterThan(6);
    expect(bands.results![3]!, 'results is calm: little air').toBeLessThan(bands.race![3]! - 10);
    expect(onsets.final! / onsets.intense!, 'L4 hat density').toBeGreaterThan(1.3);
    expect(onsets.final! - onsets.race!).toBeGreaterThan(4);
  });

  it('stem gains per state match the layer design (white box)', () => {
    const want: Record<number, number[]> = {
      // DRUM SNARE PERC BASS1 BASS2 STAB PAD LEAD ARP BELL HAT2 BRASS FX
      [TITLE]: [0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1],
      [RACE]: [1, 1, 0, 0, 1, 1, 0.35, 0, 0, 0, 0, 0, 1],
      [INTENSE]: [1, 1, 0, 0, 1, 1, 0.35, 1, 1, 1, 0, 0, 1],
      [FINAL]: [1, 1, 0, 0, 1, 1, 0.35, 1, 1, 1, 1, 1, 1],
      [RESULTS]: [0, 0, 1, 0, 0, 0, 1.3, 0, 0.8, 1.1, 0, 0, 1],
    };
    for (const st of [TITLE, RACE, INTENSE, FINAL, RESULTS]) {
      const { proc } = render(sr, Math.round(4 * barFrames(sr, 1)), [[0, st]]);
      const g = Array.from(proc.stemGain);
      for (let i = 0; i < g.length; i++) expect(g[i], `${NAMES[st]} stem ${i}`).toBeCloseTo(want[st]![i]!, 5);
    }
    expect(STEM.FX).toBe(12);
  }, 30_000);
});

// ───────────────────────────── 5. click / discontinuity ─────────────────────────────

/** stems that currently have at least one sounding voice (white-box: reads the voice pools) */
function liveStems(p: MusicProc): Set<number> {
  const q = p as unknown as Record<string, Array<{ on: boolean; stem: number }> | { on: boolean; stem: number }>;
  const out = new Set<number>();
  for (const k of ['kicks', 'snares', 'hats', 'stabs', 'pads', 'brass', 'fms']) for (const v of q[k] as Array<{ on: boolean; stem: number }>) if (v.on) out.add(v.stem);
  if ((q.bass1 as { on: boolean }).on) out.add(STEM.BASS1);
  if ((q.bass2 as { on: boolean }).on) out.add(STEM.BASS2);
  if ((q.lead as { on: boolean }).on) out.add(STEM.LEAD);
  return out;
}
const STEM_TARGET: Record<number, number[]> = { // DRUM SNARE PERC BASS1 BASS2 STAB PAD LEAD ARP BELL HAT2 BRASS FX
  [TITLE]: [0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1],
  [RACE]: [1, 1, 0, 0, 1, 1, 0.35, 0, 0, 0, 0, 0, 1],
  [INTENSE]: [1, 1, 0, 0, 1, 1, 0.35, 1, 1, 1, 0, 0, 1],
  [FINAL]: [1, 1, 0, 0, 1, 1, 0.35, 1, 1, 1, 1, 1, 1],
};

describe('no clicks at layer changes, restart and shutdown', () => {
  // The output is sum(stem bus * stem gain) and every voice has its own attack/release envelope, so a layer
  // change can only click through (1) a step in a stem gain, (2) voices of a stem that are revealed or
  // cut mid-note, or (3) the master. Each is tested exactly rather than by guessing from the mix:
  //  - the largest per-sample change of any stem gain (white box) is the equal-power ramp slope, and a
  //    hard switch (rampLen = 1, the control) is detected as ~1.0
  //  - killing a faded-out stem's voices is bit-exactly inaudible, and stems that snap in at a bar line have
  //    no sounding voice just before it (nothing is revealed mid-note)
  //  - no voice is stolen while still audible (> -20 dB of its peak)
  const sr = 48000;
  const info: Record<string, number> = {};
  let worstGainStep = 0, minHardStep = Infinity;

  for (const [from, to] of PAIRS) {
    it(`${NAMES[from]} -> ${NAMES[to]}: smooth stem gains, silent kills, nothing revealed mid-note`, () => {
      const bar = barFrames(sr, mulOf(from));
      const frames = Math.round(4 * bar);
      const req = ((1 + 6 / 16) * bar) / sr;
      const sched: Sched = [[0, from], [req, to]];

      // (1) gain steps
      const B = render(sr, frames, sched);
      const H = render(sr, frames, sched, { setup: (p) => { p.rampLen = 1; } });
      worstGainStep = Math.max(worstGainStep, B.proc.maxGainStep);
      info[`${NAMES[from]}->${NAMES[to]}`] = Math.round(B.proc.maxGainStep * 1e6) / 1e6;
      expect(B.proc.maxGainStep).toBeLessThan(0.002);
      // stems that are audible before and after with a different gain (or fade out) are the ones that ramp
      const ramped = STEM_TARGET[from]!.some((g, i) => g > 0 && g !== STEM_TARGET[to]![i]);
      if (ramped) { expect(H.proc.maxGainStep).toBeGreaterThan(0.2); minHardStep = Math.min(minHardStep, H.proc.maxGainStep); }
      else expect(B.proc.maxGainStep).toBe(0); // pure layer additions snap in from silence: no gain moves at all

      // (2a) killing faded-out voices is inaudible: identical to a build that never kills them
      const N = render(sr, frames, sched, { setup: (p) => { (p as unknown as { killStem: () => void }).killStem = () => {}; } });
      expect(maxAbs(diff(B.L, N.L), 0, frames)).toBe(0);
      expect(maxAbs(diff(B.R, N.R), 0, frames)).toBe(0);

      // (2b) stems that snap on at the bar line have no sounding voice just before it
      const proc = makeProc(sr);
      let live: Set<number> | null = null;
      const b0 = Math.round(2 * bar);
      stream(proc, sr, frames, (t, q) => (q === 0 ? { state: from } : t >= req && t < req + 0.01 ? { state: to } : null), (_l, _r, q) => {
        if ((q + 1) * 128 <= b0) live = liveStems(proc); // state after the last quantum that ends before the bar line
      });
      const incoming = STEM_TARGET[to]!.map((g, i) => (g > 0 && STEM_TARGET[from]![i] === 0 ? i : -1)).filter((i) => i >= 0);
      for (const i of incoming) expect((live as unknown as Set<number>).has(i), `stem ${i} has no stale voice`).toBe(false);
      expect(proc.stolen[0]).toBe(0);
    }, 60_000);
  }

  it('the gain detector is sensitive: a hard switch reads > 100x the ramp', () => {
    expect(minHardStep).toBeGreaterThan(100 * worstGainStep);
    REPORT.clickMaxGainStepRamp = worstGainStep; REPORT.clickMaxGainStepHardControl = minHardStep; REPORT.clickGainStepPerPair = info;
  });

  it('off -> title restart and fade-out end are smooth; restart is at bar 0', () => {
    const bar = barFrames(sr, 1);
    const frames = Math.round(10 * bar);
    const { L, R, proc } = render(sr, frames, [[0, RACE], [1.0, OFF], [(7 * bar) / sr, TITLE]]);
    const tr = proc.transitions;
    expect(tr.map((t) => [t.from, t.to])).toEqual([[OFF, RACE], [RACE, OFF], [OFF, TITLE]]);
    expect(tr[1]!.frame).toBe(Math.round(bar)); // off applies at the next bar line (request at 1.0 s, bar = 1.69 s)
    expect(tr[2]!.bar).toBe(0);
    expect(tr[2]!.frame % 128).toBe(0); // restarts on the quantum that asks for it
    expect(tr[2]!.frame).toBeGreaterThanOrEqual(Math.round(7 * bar));
    // fade: loud at the start of the fade bar, ~silent at its end, digital silence after, nothing before the restart
    const f0 = tr[1]!.frame;
    const early = rmsOf(L, f0, f0 + Math.round(bar * 0.2));
    const late = rmsOf(L, f0 + Math.round(bar * 0.8), f0 + Math.round(bar * 0.95));
    expect(db(late) - db(early)).toBeLessThan(-12);
    expect(maxAbs(L, f0 + Math.round(bar) + 2, tr[2]!.frame)).toBe(0);
    expect(maxAbs(R, f0 + Math.round(bar) + 2, tr[2]!.frame)).toBe(0);
    // the last samples of the fade and the first samples of the restart are continuous
    const endStep = maxStep(L, f0 + Math.round(bar) - 200, f0 + Math.round(bar) + 3);
    expect(endStep).toBeLessThan(0.002);
    const rs = tr[2]!.frame;
    const first = maxStep(L, rs, rs + 400);
    expect(first).toBeLessThan(0.12);
    expect(Math.abs(L[rs]!)).toBeLessThan(0.01);
    REPORT.restart = { fadeEndStep: Math.round(endStep * 1e5) / 1e5, firstStep400: Math.round(first * 1000) / 1000, firstSample: L[rs] };
  });

  it('a request made during the one-bar fade-out restarts at bar 0 exactly when the fade ends', () => {
    const bar = barFrames(sr, 1);
    const { L, proc } = render(sr, Math.round(7 * bar), [[0, RACE], [(1.2 * bar) / sr, OFF], [(2.4 * bar) / sr, TITLE]]);
    const tr = proc.transitions;
    expect(tr.map((t) => [t.from, t.to])).toEqual([[OFF, RACE], [RACE, OFF], [OFF, TITLE]]);
    expect(tr[1]!.frame).toBe(Math.round(2 * bar));
    expect(tr[2]).toEqual({ frame: Math.round(3 * bar), bar: 0, from: OFF, to: TITLE });
    const f = tr[2]!.frame;
    expect(Math.abs(L[f - 1]!)).toBeLessThan(0.001); // the fade has reached silence...
    expect(Math.abs(L[f]!)).toBeLessThan(0.01); // ...and the new start is attack-limited
    expect(maxStep(L, f - 300, f + 300)).toBeLessThan(0.12);
    expect(proc.bar).toBeGreaterThanOrEqual(3);
  });

  it('rapid flapping: the last request before the bar line wins; nothing in between is applied', () => {
    const bar = barFrames(sr, 1);
    const frames = Math.round(6 * bar);
    const sched: Sched = [[0, RACE]];
    for (const [pos, st] of [[1.55, INTENSE], [1.6, FINAL], [1.7, TITLE], [1.8, INTENSE], [1.9, RACE], [1.97, FINAL]] as const) sched.push([(pos * bar) / sr, st]);
    const { proc } = render(sr, frames, sched);
    const tr = proc.transitions;
    expect(tr.length).toBe(2);
    expect(tr[1]).toEqual({ frame: Math.round(2 * bar), bar: 2, from: RACE, to: FINAL });
    // flapping back to the active state before the bar line applies nothing
    const same = render(sr, frames, [[0, RACE], [(1.3 * bar) / sr, TITLE], [(1.9 * bar) / sr, RACE]]).proc.transitions;
    expect(same.length).toBe(1);
    // a request made after the last quantum before a bar line only counts for the next one
    const late = render(sr, frames, [[0, RACE], [(2 * bar) / sr + 128 / sr, TITLE]]).proc.transitions;
    expect(late.length).toBe(2);
    expect(late[1]!.frame).toBe(Math.round(3 * bar));
  }, 30_000);
});

// ───────────────────────────── 6. robustness ─────────────────────────────

describe('robustness', () => {
  for (const sr of [44100, 48000]) {
    it(`fuzz: random state/level changes every 150-700 ms for 120 s at ${sr} Hz`, () => {
      const rng = lcg(0x5eed + sr);
      const proc = makeProc(sr, 7);
      let next = 0, bad = 0, peak = 0, blocks = 0;
      const frames = 120 * sr;
      const counts = new Array<number>(6).fill(0);
      stream(proc, sr, frames, (t) => {
        if (t < next) return null;
        next = t + 0.15 + rng() * 0.55;
        const r = rng();
        const state = r < 0.1 ? OFF : 1 + Math.floor(rng() * 5);
        counts[state]!++;
        return { state, level: rng() < 0.3 ? 0.2 + 0.8 * rng() : 1 };
      }, (l, r) => {
        blocks++;
        for (let i = 0; i < l.length; i++) {
          const a = l[i]!, b = r[i]!;
          if (!Number.isFinite(a) || !Number.isFinite(b)) { bad++; continue; }
          const m = Math.max(Math.abs(a), Math.abs(b));
          if (m > peak) peak = m;
        }
      });
      expect(bad).toBe(0);
      expect(peak).toBeLessThanOrEqual(0.95);
      expect(proc.nanResets).toBe(0);
      expect(proc.voicesMax).toBeLessThanOrEqual(24);
      expect(proc.stolen[0], 'audible voice steals').toBe(0);
      expect(proc.maxGainStep).toBeLessThan(0.002);
      expect(proc.transitionCount).toBeGreaterThan(40);
      // every logged transition sits an integer number of bars (at the right tempo) after the previous one
      const tr = proc.transitions;
      let checked = 0;
      for (let i = 1; i < tr.length; i++) {
        const a = tr[i - 1]!, b = tr[i]!;
        if (a.to === OFF || b.from === OFF || b.bar === 0) continue; // restarts begin a new timeline
        if (b.bar <= a.bar) continue;
        const exact = (b.bar - a.bar) * barFrames(sr, mulOf(a.to));
        expect(Math.abs(b.frame - a.frame - exact), `transition ${i}`).toBeLessThanOrEqual(1.5);
        checked++;
      }
      expect(checked).toBeGreaterThan(15);
      REPORT[`fuzz${sr}`] = { blocks, peak: Math.round(peak * 1000) / 1000, transitions: proc.transitionCount, voicesMax: proc.voicesMax, changes: counts };
    }, 120_000);
  }

  it('NaN / Infinity injected into voice state is contained: finite output, one reset, music resumes', () => {
    const sr = 48000;
    const proc = makeProc(sr);
    let bad = 0, after = 0, peak = 0;
    let injected = false;
    stream(proc, sr, 14 * sr, (t) => (t === 0 ? { state: INTENSE } : null), (l, r, q) => {
      if (q === Math.floor((5 * sr) / 128) && !injected) {
        injected = true;
        proc.pads[0]!.c1L = Number.NaN; proc.bass2.c1 = Number.POSITIVE_INFINITY; proc.lead.c2 = Number.NaN;
      }
      for (let i = 0; i < l.length; i++) {
        if (!Number.isFinite(l[i]!) || !Number.isFinite(r[i]!)) bad++;
        const a = Math.abs(l[i]!); if (a > peak) peak = a;
        if (q > Math.floor((9 * sr) / 128)) after += l[i]! * l[i]!;
      }
    });
    expect(bad).toBe(0);
    expect(peak).toBeLessThanOrEqual(0.95);
    expect(proc.nanResets).toBeGreaterThanOrEqual(1);
    expect(proc.nanResets).toBeLessThan(4);
    expect(db(Math.sqrt(after / (5 * sr)))).toBeGreaterThan(-18); // back to normal level afterwards
  }, 30_000);

  it('works at 44.1 / 48 / 96 kHz: same musical time, same loudness', () => {
    const rmsByRate: number[] = [];
    for (const sr of [44100, 48000, 96000]) {
      const { L, proc } = render(sr, Math.round(10 * barFrames(sr, 1)), [[0, INTENSE]]);
      expect(proc.bar).toBeGreaterThanOrEqual(9);
      rmsByRate.push(db(rmsOf(L, Math.round(3 * barFrames(sr, 1)))));
    }
    expect(Math.max(...rmsByRate) - Math.min(...rmsByRate)).toBeLessThan(1);
    REPORT.rmsByRate = rmsByRate.map((v) => Math.round(v * 10) / 10);
  }, 60_000);

  it('level param scales the output smoothly', () => {
    const sr = 48000;
    const full = render(sr, 8 * sr, [[0, RACE]], { level: 1 });
    const half = render(sr, 8 * sr, [[0, RACE]], { level: 0.5 });
    const zero = render(sr, 8 * sr, [[0, RACE]], { level: 0 });
    const r = rmsOf(half.L, 4 * sr) / rmsOf(full.L, 4 * sr);
    expect(r).toBeGreaterThan(0.45);
    expect(r).toBeLessThan(0.55);
    expect(maxAbs(zero.L, 4 * sr, 8 * sr)).toBeLessThan(1e-6);
  }, 30_000);

  it('deterministic: same seed => identical bits; another seed changes the noise but not the timeline', () => {
    const sr = 48000;
    const sched: Sched = [[0, TITLE], [3, RACE], [7, INTENSE], [11, FINAL], [16, RESULTS], [19, OFF], [23, RACE]];
    const a = render(sr, 26 * sr, sched, { seed: 5 });
    const b = render(sr, 26 * sr, sched, { seed: 5 });
    const c = render(sr, 26 * sr, sched, { seed: 6 });
    let same = true;
    for (let i = 0; i < a.L.length; i++) if (a.L[i] !== b.L[i] || a.R[i] !== b.R[i]) { same = false; break; }
    expect(same).toBe(true);
    expect(a.proc.transitions).toEqual(b.proc.transitions);
    expect(c.proc.transitions).toEqual(a.proc.transitions);
    expect(maxAbs(diff(a.L, c.L), 0, a.L.length)).toBeGreaterThan(0.01);
    // default seed 1 when none is given
    (globalThis as unknown as { sampleRate: number }).sampleRate = sr;
    const d = new Ctor({}) as unknown as MusicProc;
    const e = new Ctor({ processorOptions: { seed: 1 } }) as unknown as MusicProc;
    const o1 = [new Float32Array(128), new Float32Array(128)], o2 = [new Float32Array(128), new Float32Array(128)];
    let eq = true;
    for (let q = 0; q < 400; q++) {
      d.process([[]], [o1], { state: Float32Array.of(2) }); e.process([[]], [o2], { state: Float32Array.of(2) });
      for (let i = 0; i < 128; i++) if (o1[0]![i] !== o2[0]![i]) eq = false;
    }
    expect(eq).toBe(true);
  }, 60_000);

  it('no allocation in process(): retained heap growth over 60 s of audio is negligible (and the detector sees a 1 KB/quantum leak)', () => {
    const sr = 48000;
    const gc = getGc();
    const states = [TITLE, RACE, INTENSE, FINAL, RESULTS, RACE];
    // the schedule itself must not allocate either, or its garbage would mask the measurement
    const ev = { state: 0 };
    const mkSched = () => {
      let cur = -1;
      return (t: number) => { const st = states[Math.floor(t / 2.4) % states.length]!; if (st === cur) return null; cur = st; ev.state = st; return ev; };
    };
    const proc = makeProc(sr);
    stream(proc, sr, 10 * sr, mkSched()); // warm-up: JIT, ring buffers, all voice types touched
    if (!gc) { expect(proc.nanResets).toBe(0); return; } // no way to force a collection here: nothing reliable to assert
    gc(); gc();
    const h0 = heapUsed()!;
    stream(proc, sr, 60 * sr, mkSched());
    gc(); gc();
    const growth = heapUsed()! - h0;
    // control: retaining 1 KB per quantum (what a per-quantum allocation would look like) is plainly visible
    const keep: number[][] = [];
    gc(); gc();
    const c0 = heapUsed()!;
    stream(makeProc(sr), sr, 10 * sr, mkSched(), () => { keep.push(new Array<number>(128).fill(1)); }); // on-heap, ~1 KB each
    gc(); gc();
    const control = heapUsed()! - c0;
    REPORT.heapGrowthBytes60s = growth; REPORT.heapControlBytes10s = control;
    expect(keep.length).toBeGreaterThan(3000);
    expect(control).toBeGreaterThan(3_000_000);
    expect(growth).toBeLessThan(500_000);
  }, 120_000);

  it('CPU: <= ~4% of one core at 48 kHz, worst-case final state and a state-hopping mix', () => {
    const sr = 48000;
    const res: Record<string, number> = {};
    for (const [name, st] of [['title', TITLE], ['race', RACE], ['intense', INTENSE], ['final', FINAL], ['hopping', -1]] as const) {
      let best = Infinity, bestCpu = Infinity;
      for (let rep = 0; rep < 3; rep++) {
        const proc = makeProc(sr);
        const states = [TITLE, RACE, INTENSE, FINAL, RESULTS, FINAL];
        const pick = (t: number) => ({ state: st < 0 ? states[Math.floor(t / 2.7) % states.length]! : st });
        stream(proc, sr, 5 * sr, pick); // warm-up (JIT)
        const c0 = cpuMs();
        const { ms } = stream(proc, sr, 20 * sr, (t) => pick(t + 5));
        const c1 = cpuMs();
        best = Math.min(best, ms / 20);
        if (c0 !== null && c1 !== null) bestCpu = Math.min(bestCpu, (c1 - c0) / 20);
      }
      res[name] = Math.round(best * 100) / 100;
      res[`${name}_proc_cpu`] = Math.round(bestCpu * 100) / 100;
      expect(best, `${name}: ms of CPU per second of audio`).toBeLessThan(40); // 4% of one core
    }
    REPORT.cpuMsPerSecond48k = res;
  }, 240_000);
});

// ───────────────────────────── 7. harmony ─────────────────────────────

describe('harmony: every pitched layer follows the same chord progression', () => {
  const sr = 48000;
  const PCN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  // | Em7 | Cmaj7 | Gmaj7 | D7 | Em7 | Cmaj7 | Am7 | B7 |
  const CH = [[4, 7, 11, 2], [0, 4, 7, 11], [7, 11, 2, 6], [2, 6, 9, 0], [4, 7, 11, 2], [0, 4, 7, 11], [9, 0, 4, 7], [11, 3, 6, 9]];
  const allowed = (b: number): Set<number> => {
    const set = new Set<number>(); // chord tones and their harmonics 2..6, 8 (octave, fifth, major third, ...)
    for (const pc of CH[b]!) for (const k of [1, 2, 3, 4, 5, 6, 8]) set.add((((pc + Math.round(12 * Math.log2(k))) % 12) + 12) % 12);
    return set;
  };
  const chroma = (x: Float32Array, a: number, b: number, N: number): Float64Array => {
    const c = new Float64Array(12);
    for (let s = a; s + N <= b; s += N / 2) {
      const sp = magnitudeSpectrum(x, s, N);
      for (let k = 1; k < sp.length; k++) {
        const f = (k * sr) / N;
        if (f < 40 || f > 3000) continue;
        c[(((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12]! += sp[k]! * sp[k]!;
      }
    }
    return c;
  };
  const cases: Array<[string, number, number, number]> = [
    ['BASS1', STEM.BASS1, TITLE, 32768], ['BASS2', STEM.BASS2, RACE, 32768], ['STAB', STEM.STAB, RACE, 8192], ['PAD', STEM.PAD, TITLE, 8192],
    ['LEAD', STEM.LEAD, INTENSE, 8192], ['ARP', STEM.ARP, INTENSE, 8192], ['BELL', STEM.BELL, INTENSE, 8192], ['BRASS', STEM.BRASS, FINAL, 8192],
  ];
  const out: Record<string, number> = {};
  for (const [name, stem, st, N] of cases) {
    it(`${name}: dominant pitch class per bar is a chord tone (or a harmonic of one); little energy elsewhere`, () => {
      const bar = barFrames(sr, mulOf(st));
      const { L } = render(sr, Math.round(9.2 * bar), [[0, st]], { setup: (p) => { p.stemMask = 1 << stem; } });
      let worstOutside = 0;
      for (let b = 0; b < 8; b++) {
        const c = chroma(L, Math.round((b + 0.05) * bar), Math.round((b + 1) * bar), N);
        const tot = c.reduce((x, y) => x + y, 0);
        expect(tot).toBeGreaterThan(0);
        let top = 0;
        for (let i = 1; i < 12; i++) if (c[i]! > c[top]!) top = i;
        const al = allowed(b);
        expect(al.has(top), `${name} bar ${b}: strongest pitch class ${PCN[top]}`).toBe(true);
        let outside = 0;
        for (let i = 0; i < 12; i++) if (!al.has(i)) outside += c[i]!;
        worstOutside = Math.max(worstOutside, outside / tot);
        expect(outside / tot, `${name} bar ${b}`).toBeLessThan(0.4);
      }
      out[name] = Math.round(worstOutside * 100) / 100;
      REPORT.harmonyWorstOutsideFraction = out;
    }, 60_000);
  }
});
