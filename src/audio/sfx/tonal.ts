/**
 * Tonal / electronic SFX catalog: every `TonalSfxId` is a deterministic, offline-rendered recipe
 * (see types.ts for the character and duration of each). Palette: bell / marimba / FM chimes, detuned-saw
 * brass stabs, airy pads, short crisp UI blips. Every recipe renders exactly `round(seconds * sampleRate)`
 * frames, peak-normalised to 0.85, DC-free, with 2 ms edge fades. No Math.random (constant-seeded Rng only).
 *
 * Key centre is C (stingers share C / G / E pitch classes so overlapping cues stay consonant).
 */
import { Rng, pingPong, reverbStereo, smoothstep } from '../dsp';
import type { RenderedSound, SfxRecipe, TonalSfxId } from './types';
import {
  Bus, applyEnv, bellTone, brassChord, curve, curveFn, filt, finish, fmTone, gateEnv, noise, noteHz, percEnv,
  pulseBlep, sampleCount, sawBlep, saturate, sinCyc, sineStack, sparkle, sweepFilter, widen,
  type BellPartial,
} from './tonalHelpers';

type Render = (sr: number, n: number) => RenderedSound;
const rec = (seconds: number, render: Render): SfxRecipe => ({
  seconds,
  render: (sr) => render(sr, sampleCount(sr, seconds)),
});

/** Add a wet-only reverb of the bus's mono sum back into the bus. */
function reverbSend(bus: Bus, sr: number, amount: number, decay: number, seed: number): void {
  const [l, r] = reverbStereo(bus.mono(), sr, decay, 1, seed);
  bus.addLR(l, r, 0, amount);
}

/** Add wet-only ping-pong echoes of the bus's mono sum back into the bus. */
function echoSend(bus: Bus, sr: number, delay: number, feedback: number, repeats: number, lpHz: number, amount: number): void {
  const m = bus.mono();
  const [l, r] = pingPong(m, sr, delay, feedback, repeats, lpHz);
  for (let i = 0; i < m.length; i++) l[i] = l[i]! - m[i]!; // pingPong keeps the dry signal in L: remove it
  bus.addLR(l, r, 0, amount);
}

// ---------------------------------------------------------------------------------------------------
// Shared spectra
// ---------------------------------------------------------------------------------------------------

/** Mellow marimba / bell: strong fundamental, soft octave, whisper of 3rd and a short inharmonic "tink". */
const MARIMBA: readonly BellPartial[] = [
  { ratio: 1, amp: 1, t60: 0.42 },
  { ratio: 2, amp: 0.26, t60: 0.28 },
  { ratio: 3.01, amp: 0.08, t60: 0.16 },
  { ratio: 4.07, amp: 0.1, t60: 0.1 },
];

/** Glassier, brighter bell for pickups / pings. */
const GLASS: readonly BellPartial[] = [
  { ratio: 1, amp: 1, t60: 0.5 },
  { ratio: 2, amp: 0.3, t60: 0.32 },
  { ratio: 3, amp: 0.14, t60: 0.2 },
  { ratio: 4.2, amp: 0.07, t60: 0.12 },
  { ratio: 5.4, amp: 0.04, t60: 0.08 },
];

const C2 = noteHz('C2');

// ---------------------------------------------------------------------------------------------------
// UI (mono)
// ---------------------------------------------------------------------------------------------------

const ui_tick = rec(0.025, (sr, n) => {
  const rng = new Rng(0x7101);
  const out = new Float32Array(n);
  const at = Math.round(0.0015 * sr);
  const a = bellTone(sr, 2600, 0.022, [{ ratio: 1, amp: 1, t60: 0.012 }], { attack: 0.0003 });
  const b = bellTone(sr, 1150, 0.022, [{ ratio: 1, amp: 0.5, t60: 0.02 }], { attack: 0.0003 });
  const nz = filt(noise(Math.round(0.0025 * sr), rng), sr, 'highpass', 1800);
  applyEnv(nz, percEnv(sr, 0.0025, 0.0002, 0.0007), 0.6);
  for (let i = 0; i < a.length && i + at < n; i++) out[i + at] = a[i]! + b[i]!;
  for (let i = 0; i < nz.length && i + at < n; i++) out[i + at] = out[i + at]! + nz[i]!;
  return finish(sr, n, [out], { fadeOut: 0.004 });
});

const ui_move = rec(0.06, (sr, n) => {
  const f = curve(sr, n, [[0, 620], [0.048, 940]], { log: true, smooth: true });
  const s = sineStack(sr, f, 0.06, [1, 0.16]);
  applyEnv(s, gateEnv(sr, 0.024, 0.036, 0.006, 0.05));
  return finish(sr, n, [s], { fadeOut: 0.004 });
});

const ui_select = rec(0.16, (sr, n) => {
  const out = new Float32Array(n);
  const blip = (f: number, gain: number, at: number, on: number, rel: number): void => {
    const s = sineStack(sr, f, on + rel, [1, 0.28, 0.12]);
    applyEnv(s, gateEnv(sr, on, rel, 0.003, 0.06), gain);
    const o = Math.round(at * sr);
    for (let i = 0; i < s.length && i + o < n; i++) out[i + o] = out[i + o]! + s[i]!;
  };
  blip(noteHz('C6'), 0.72, 0, 0.034, 0.04);
  blip(noteHz('G6'), 1, 0.07, 0.04, 0.05);
  return finish(sr, n, [out], { fadeOut: 0.006 });
});

const ui_back = rec(0.12, (sr, n) => {
  const f = curve(sr, n, [[0, 830], [0.095, 500]], { log: true, smooth: true });
  const s = sineStack(sr, f, 0.12, [1, 0.12]);
  applyEnv(s, gateEnv(sr, 0.055, 0.065, 0.005, 0.07));
  return finish(sr, n, [s], { fadeOut: 0.006 });
});

const ui_lock = rec(0.45, (sr, n) => {
  const rng = new Rng(0x10c4);
  const out = new Float32Array(n);
  // thunk: pitch-dropping sine + low-passed click
  const thunk = sineStack(sr, curve(sr, sampleCount(sr, 0.26), [[0, 150], [0.12, 52]], { log: true }), 0.26, [1, 0.25]);
  applyEnv(thunk, percEnv(sr, 0.26, 0.002, 0.055), 1.2);
  const click = filt(noise(Math.round(0.014 * sr), rng), sr, 'lowpass', 1800);
  applyEnv(click, percEnv(sr, 0.014, 0.0005, 0.004), 0.7);
  for (let i = 0; i < thunk.length; i++) out[i] = out[i]! + thunk[i]!;
  for (let i = 0; i < click.length; i++) out[i] = out[i]! + click[i]!;
  // chord stab
  const chord = brassChord(sr, [noteHz('C4'), noteHz('G4'), noteHz('C5'), noteHz('E5')], 0.07, 0.33, {
    attack: 0.004, saws: 2, spread: 12, cutoffStart: 700, cutoffPeak: 5200, cutoffSus: 1100, cutoffTau: 0.06, q: 0.8,
  });
  const o = Math.round(0.012 * sr);
  for (let i = 0; i < chord.length && i + o < n; i++) out[i + o] = out[i + o]! + chord[i]! * 0.9;
  return finish(sr, n, [out], { fadeOut: 0.008 });
});

// ---------------------------------------------------------------------------------------------------
// Race start
// ---------------------------------------------------------------------------------------------------

const beep_count = rec(0.22, (sr, n) => {
  const p = pulseBlep(sr, n, 880, 0.45);
  const sn = sineStack(sr, 880, n / sr);
  for (let i = 0; i < n; i++) p[i] = p[i]! + sn[i]! * 0.35;
  filt(p, sr, 'lowpass', 6500);
  applyEnv(p, gateEnv(sr, 0.17, 0.05, 0.0015));
  return finish(sr, n, [p], { fadeOut: 0.004 });
});

const beep_go = rec(0.65, (sr, n) => {
  const f1 = noteHz('C#6');
  const mix = new Float32Array(n);
  const add = (s: Float32Array, g: number): void => { for (let i = 0; i < n; i++) mix[i] = mix[i]! + s[i]! * g; };
  // centre voices carry the pitch; the +-6 cent partners only thicken it (they can never cancel the centre)
  add(pulseBlep(sr, n, f1, 0.45), 0.9);
  add(pulseBlep(sr, n, f1, 0.45, { cents: -6, phase: 0.3 }), 0.3);
  add(pulseBlep(sr, n, f1, 0.45, { cents: +6, phase: 0.6 }), 0.3);
  add(pulseBlep(sr, n, f1 * 2, 0.45, { phase: 0.1 }), 0.45);
  add(pulseBlep(sr, n, f1 * 2, 0.45, { cents: +5, phase: 0.6 }), 0.15);
  add(sineStack(sr, f1, n / sr), 0.3);
  filt(mix, sr, 'lowpass', 7500);
  applyEnv(mix, gateEnv(sr, 0.49, 0.16, 0.002, 0.9));
  return finish(sr, n, [mix], { fadeOut: 0.004 });
});

const start_horn = rec(1.3, (sr, n) => {
  const freqs = [noteHz('F3'), noteHz('A3'), noteHz('C4'), noteHz('F4')];
  const horn = brassChord(sr, freqs, 1.03, 0.27, {
    attack: 0.03, saws: 3, spread: 18, scoop: 110, scoopTau: 0.05, sub: 0.22,
    cutoffStart: 900, cutoffPeak: 4200, cutoffSus: 3000, cutoffTau: 0.3, q: 1.4, drive: 1.9, droop: 3,
  });
  const bus = new Bus(n);
  const [l, r] = widen(horn, sr, { baseMs: 11, depthMs: 2, rateHz: 0.5, mix: 0.3 });
  bus.addLR(l, r);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.006 });
});

const goodstart_ping = rec(0.5, (sr, n) => {
  const rng = new Rng(0x600d);
  const bus = new Bus(n);
  const f = noteHz('G6');
  const part: readonly BellPartial[] = [
    { ratio: 1, amp: 1, t60: 0.6 }, { ratio: 2, amp: 0.3, t60: 0.4 }, { ratio: 2.76, amp: 0.14, t60: 0.28 },
    { ratio: 4.2, amp: 0.09, t60: 0.16 }, { ratio: 5.4, amp: 0.05, t60: 0.1 },
  ];
  // shimmer = two copies detuned +-4 cents (slow beating), one per side
  bus.add(bellTone(sr, f, 0.5, part, { cents: -4 }), 0, 0.6, -0.6);
  bus.add(bellTone(sr, f, 0.5, part, { cents: +4 }), 0, 0.6, 0.6);
  const zing = fmTone(sr, f * 2, 0.12, { ratio: 1.4, index: 3, indexTau: 0.02, ampTau: 0.04 });
  bus.add(zing, 0, 0.22, 0);
  sparkle(bus, sr, rng, 0.015, 0.3, 7, 4200, 9000, 0.1, 0.03);
  echoSend(bus, sr, 0.085, 0.45, 3, 5500, 0.3);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.03 });
});

// ---------------------------------------------------------------------------------------------------
// Boost pickups
// ---------------------------------------------------------------------------------------------------

/** Cyan, airy: G5-C6-E6 (harmonics 3:4:5 of C2 -> an open, "pure" arpeggio) as glass bells with air. */
const pickup_blue = rec(0.65, (sr, n) => {
  const rng = new Rng(0xb1e5);
  const bus = new Bus(n);
  const notes = [noteHz('G5'), noteHz('C6'), noteHz('E6')];
  const at = [0, 0.115, 0.23];
  const pan = [-0.35, 0, 0.35];
  const gain = [0.9, 0.95, 1.05];
  notes.forEach((f, k) => {
    const dur = 0.65 - at[k]!;
    const l = bellTone(sr, f, dur, GLASS, { cents: -5, t60Scale: 0.95 });
    const r = bellTone(sr, f, dur, GLASS, { cents: +5, t60Scale: 0.95 });
    const o = Math.round(at[k]! * sr);
    bus.add(l, o, gain[k]! * 0.55, pan[k]! - 0.35);
    bus.add(r, o, gain[k]! * 0.55, pan[k]! + 0.35);
  });
  // air: a high band of noise that swells under the arpeggio
  const air = filt(filt(noise(n, rng), sr, 'highpass', 5200, 0.7), sr, 'lowpass', 11000, 0.7);
  const swell = curveFn(sr, n, (t) => { const u = t / 0.65; return Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 2) * (1 - u * 0.4); }, 32);
  applyEnv(air, swell, 0.045);
  bus.add(air, 0, 1, 0);
  sparkle(bus, sr, rng, 0.2, 0.5, 5, 5500, 9500, 0.07, 0.025);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.05 });
});

/** Lower, brassy, heavier: C4-E4-G4-C5 (harmonics 4:5:6:8 of C1) saw-brass stabs + sub thump. */
const pickup_crimson = rec(0.8, (sr, n) => {
  const out = new Float32Array(n);
  const mk = (f: number, at: number, on: number, rel: number, g: number): void => {
    const v = brassChord(sr, [f], on, rel, {
      attack: 0.008, saws: 3, spread: 22, cutoffStart: 500, cutoffPeak: 4300, cutoffSus: 1500, cutoffTau: 0.05, q: 1.1, drive: 1.5,
    });
    const o = Math.round(at * sr);
    for (let i = 0; i < v.length && i + o < n; i++) out[i + o] = out[i + o]! + v[i]! * g;
  };
  mk(noteHz('C4'), 0, 0.075, 0.08, 0.85);
  mk(noteHz('E4'), 0.1, 0.075, 0.08, 0.9);
  mk(noteHz('G4'), 0.2, 0.075, 0.08, 0.95);
  mk(noteHz('C5'), 0.3, 0.26, 0.24, 1.15);
  // heavy: sub thump + low-passed noise "burst" on the first hit
  const sub = sineStack(sr, curve(sr, sampleCount(sr, 0.6), [[0, C2 * 1.5], [0.3, C2]], { log: true }), 0.6, [1, 0.2]);
  applyEnv(sub, percEnv(sr, 0.6, 0.01, 0.18), 0.55);
  for (let i = 0; i < sub.length && i < n; i++) out[i] = out[i]! + sub[i]!;
  const bus = new Bus(n);
  const [l, r] = widen(out, sr, { baseMs: 9, depthMs: 1.5, rateHz: 0.6, mix: 0.25 });
  bus.addLR(l, r);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.01 });
});

/** Big prize: glittering pentatonic run over a rising glide, a final C-major bell chord, sub swell. */
const pickup_gold = rec(1.4, (sr, n) => {
  const rng = new Rng(0x601d);
  const bus = new Bus(n);
  // rising glide (the "sweep")
  const glideLen = sampleCount(sr, 0.9);
  const glide = sineStack(sr, curve(sr, glideLen, [[0, 330], [0.78, 3000]], { log: true, smooth: false }), 0.9, [1, 0.4, 0.15]);
  const swell = curveFn(sr, glideLen, (t) => (t < 0.78 ? Math.pow(t / 0.78, 1.6) : Math.exp(-(t - 0.78) / 0.04)) * 0.5, 16);
  applyEnv(glide, swell);
  bus.add(glide, 0, 0.5, 0);
  // pentatonic run C5 .. C7
  const run = ['C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6', 'E6', 'G6', 'A6', 'C7'];
  run.forEach((nn, k) => {
    const f = noteHz(nn);
    const g = 0.45 + 0.55 * (k / (run.length - 1));
    const b = bellTone(sr, f, 0.5, GLASS, { t60Scale: 0.7 });
    bus.add(b, Math.round((0.03 + k * 0.062) * sr), g * 0.55, -0.7 + 1.4 * (k % 2 === 0 ? 0.25 : 0.75) * (k / run.length) + (k % 2 ? 0.25 : -0.25));
  });
  // final chord, FM-bright then settling
  const chord = ['C6', 'E6', 'G6', 'C7'];
  const t = Math.round(0.74 * sr);
  chord.forEach((nn, k) => {
    const f = noteHz(nn);
    const dur = 1.4 - 0.74;
    const fm = fmTone(sr, f, dur, { ratio: 1, index: 2.2, indexTau: 0.09, ampTau: 0.17, cents: k % 2 ? 4 : -4 });
    bus.add(fm, t, 0.32, -0.45 + k * 0.3);
    bus.add(bellTone(sr, f, dur, GLASS, { t60Scale: 1.2 }), t, 0.3, 0.45 - k * 0.3);
  });
  // sub swell C2 (+ C3)
  const subLen = sampleCount(sr, 1.4);
  const sub = sineStack(sr, C2, 1.4, [1, 0.0]);
  const sub2 = sineStack(sr, C2 * 2, 1.4, [1]);
  const subEnv = curveFn(sr, subLen, (tt) => (tt < 0.78 ? Math.pow(tt / 0.78, 1.8) : Math.exp(-(tt - 0.78) / 0.28)), 32);
  applyEnv(sub, subEnv);
  applyEnv(sub2, subEnv, 0.4);
  bus.add(sub, 0, 0.42, 0);
  bus.add(sub2, 0, 0.3, 0);
  // glitter
  sparkle(bus, sr, rng, 0.05, 1.3, 46, 3200, 9500, 0.1, 0.028, 1.4);
  echoSend(bus, sr, 0.11, 0.5, 3, 6000, 0.22);
  reverbSend(bus, sr, 0.18, 0.7, 11);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.06 });
});

// ---------------------------------------------------------------------------------------------------
// Race progress stingers
// ---------------------------------------------------------------------------------------------------

const checkpoint_chime = rec(0.9, (sr, n) => {
  const rng = new Rng(0xc4ec);
  const bus = new Bus(n);
  // electric "charge" flick
  const zl = sampleCount(sr, 0.1);
  const zap = fmTone(sr, curve(sr, zl, [[0, 320], [0.09, 2600]], { log: true }), 0.1, { ratio: 1, index: 2.5, indexTau: 0, ampTau: 0, attack: 0.004 });
  applyEnv(zap, gateEnv(sr, 0.05, 0.05, 0.01), 1);
  bus.add(zap, 0, 0.3, 0);
  // two tones: A5 -> E6 (a fifth up), bright FM that mellows into a pure ring
  const tone = (f: number, at: number, dur: number, g: number, pan: number): void => {
    const o = Math.round(at * sr);
    bus.add(fmTone(sr, f, dur, { ratio: 1, index: 1.9, indexTau: 0.1, ampTau: 0.16, cents: -3 }), o, g, pan - 0.25);
    bus.add(fmTone(sr, f, dur, { ratio: 1, index: 1.9, indexTau: 0.1, ampTau: 0.16, cents: +3 }), o, g, pan + 0.25);
    bus.add(bellTone(sr, f, dur, MARIMBA, { t60Scale: 0.9 }), o, g * 0.6, pan);
  };
  tone(noteHz('A5'), 0.06, 0.4, 0.62, -0.15);
  tone(noteHz('E6'), 0.3, 0.6, 0.78, 0.15);
  // sparkle: ascending A-major run, panned L/R alternately
  const run = ['A6', 'C#7', 'E7', 'A7', 'C#8'];
  run.forEach((nn, k) => {
    const b = bellTone(sr, noteHz(nn), 0.25, [{ ratio: 1, amp: 1, t60: 0.18 }, { ratio: 2.76, amp: 0.2, t60: 0.08 }]);
    bus.add(b, Math.round((0.42 + k * 0.045) * sr), 0.16, k % 2 ? 0.7 : -0.7);
  });
  sparkle(bus, sr, rng, 0.35, 0.8, 9, 4500, 9500, 0.07, 0.03);
  echoSend(bus, sr, 0.12, 0.4, 2, 6000, 0.2);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.06 });
});

const lap_chime = rec(0.5, (sr, n) => {
  const bus = new Bus(n);
  const note = (f: number, at: number, dur: number, g: number, t60: number): void => {
    const o = Math.round(at * sr);
    bus.add(bellTone(sr, f, dur, MARIMBA, { cents: -4, t60Scale: t60 }), o, g, -0.3);
    bus.add(bellTone(sr, f, dur, MARIMBA, { cents: +4, t60Scale: t60 }), o, g, 0.3);
  };
  note(noteHz('G5'), 0, 0.5, 0.8, 0.8);
  note(noteHz('C6'), 0.11, 0.39, 1, 1.1);
  const hi = bellTone(sr, noteHz('C7'), 0.3, [{ ratio: 1, amp: 1, t60: 0.2 }, { ratio: 2.76, amp: 0.25, t60: 0.1 }]);
  bus.add(hi, Math.round(0.115 * sr), 0.14, 0.25);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.05 });
});

const finallap_alert = rec(1.0, (sr, n) => {
  const out = new Float32Array(n);
  const stab = (at: number, f0: number): void => {
    const on = 0.33, rel = 0.07;
    const len = sampleCount(sr, on + rel);
    const f = curve(sr, len, [[0, f0], [0.12, f0 * 1.25], [0.34, f0 * 1.9]], { log: true });
    const b = new Float32Array(len);
    const s1 = sawBlep(sr, len, f, { cents: -9 });
    const s2 = sawBlep(sr, len, f, { cents: +9, phase: 0.4 });
    const p = pulseBlep(sr, len, f, 0.3, { phase: 0.7 });
    for (let i = 0; i < len; i++) b[i] = s1[i]! * 0.5 + s2[i]! * 0.5 + p[i]! * 0.35;
    sweepFilter(b, sr, 'lowpass', (i) => 2400 + 2600 * Math.min(1, i / sr / 0.2), 0.9);
    filt(b, sr, 'peak', 1900, 1.3, 5);
    saturate(b, 2.2);
    applyEnv(b, gateEnv(sr, on, rel, 0.005, 0.38));
    const o = Math.round(at * sr);
    for (let i = 0; i < len && i + o < n; i++) out[i + o] = out[i + o]! + b[i]!;
  };
  stab(0.02, 540);
  stab(0.52, 540 * Math.pow(2, 2 / 12));
  return finish(sr, n, [out], { fadeOut: 0.01 });
});

/**
 * Brass-synth fanfare in C: three C5 pickup hits, then a bVI (Ab) and bVII (Bb) chord with the melody
 * climbing Eb5 -> F5, resolving to a long C major chord (C3..C6) with a bell sparkle and a sub.
 */
const finish_fanfare = rec(2.2, (sr, n) => {
  const rng = new Rng(0xfa4f);
  const brass = new Float32Array(n);
  const hit = (freqs: number[], at: number, on: number, rel: number, o: Parameters<typeof brassChord>[4], g = 1): void => {
    const v = brassChord(sr, freqs, on, rel, o);
    const off = Math.round(at * sr);
    for (let i = 0; i < v.length && i + off < n; i++) brass[i + off] = brass[i + off]! + v[i]! * g;
  };
  const punchy = { attack: 0.01, saws: 3, spread: 16, cutoffStart: 600, cutoffPeak: 5200, cutoffSus: 2200, cutoffTau: 0.07, q: 0.9, drive: 1.3 } as const;
  const [Ab3, Eb4, Ab4, C5, Eb5] = [noteHz('Ab3'), noteHz('Eb4'), noteHz('Ab4'), noteHz('C5'), noteHz('Eb5')];
  const [Bb3, F4, Bb4, D5, F5] = [noteHz('Bb3'), noteHz('F4'), noteHz('Bb4'), noteHz('D5'), noteHz('F5')];
  // pickup triplet on C5 (with a C4 doubling)
  hit([noteHz('C4'), C5], 0, 0.085, 0.045, punchy, 0.9);
  hit([noteHz('C4'), C5], 0.13, 0.085, 0.045, punchy, 0.95);
  hit([noteHz('C4'), C5], 0.26, 0.085, 0.045, punchy, 1.0);
  // bVI, bVII
  hit([Ab3, Eb4, Ab4, C5, Eb5], 0.39, 0.3, 0.05, punchy, 1.0);
  hit([Bb3, F4, Bb4, D5, F5], 0.75, 0.3, 0.05, punchy, 1.05);
  // resolution: big C major, longer filter blat, long release
  const big = { ...punchy, attack: 0.012, cutoffPeak: 6000, cutoffSus: 2800, cutoffTau: 0.25, droop: 1.6 };
  hit([noteHz('C3'), noteHz('G3'), noteHz('C4'), noteHz('E4'), noteHz('G4'), noteHz('C5'), noteHz('E5'), noteHz('G5'), noteHz('C6')], 1.11, 0.62, 0.45, big, 1.2);
  const bus = new Bus(n);
  const [l, r] = widen(brass, sr, { baseMs: 12, depthMs: 3, rateHz: 0.6, mix: 0.42 });
  bus.addLR(l, r);
  // sub under the resolution
  const sub = sineStack(sr, C2, 1.1, [1, 0.25]);
  applyEnv(sub, percEnv(sr, 1.1, 0.02, 0.4), 0.5);
  bus.add(sub, Math.round(1.11 * sr), 1, 0);
  // bell sparkle on the resolution
  ['C6', 'E6', 'G6', 'C7'].forEach((nn, k) => {
    bus.add(bellTone(sr, noteHz(nn), 1.0, GLASS, { t60Scale: 1.6 }), Math.round((1.11 + k * 0.035) * sr), 0.16, -0.5 + k * 0.33);
  });
  sparkle(bus, sr, rng, 1.12, 1.8, 14, 3500, 9000, 0.05, 0.04);
  reverbSend(bus, sr, 0.2, 0.7, 5);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.08 });
});

const fail_buzzer = rec(1.4, (sr, n) => {
  // stepped descent (Bb3 A3 Ab3 G3) then a long slide down an octave
  const f = curve(sr, n, [
    [0, 233.08], [0.24, 233.08], [0.26, 220], [0.49, 220], [0.51, 207.65], [0.74, 207.65], [0.76, 196],
    [0.8, 196], [1.28, 98],
  ], { log: true, smooth: true });
  const mix = new Float32Array(n);
  const voices: Array<[number, number, number]> = [[-20, 0.35, 0.2], [0, 0.8, 0.5], [20, 0.35, 0.8]];
  for (const [c, g, ph] of voices) {
    const s = sawBlep(sr, n, f, { cents: c, phase: ph });
    for (let i = 0; i < n; i++) mix[i] = mix[i]! + s[i]! * g;
  }
  const half = Float64Array.from(f, (v) => v * 0.5);
  const sub = pulseBlep(sr, n, half, 0.5, { phase: 0.1 });
  for (let i = 0; i < n; i++) mix[i] = mix[i]! + sub[i]! * 0.14;
  sweepFilter(mix, sr, 'lowpass', (i) => 3300 - 2500 * smoothstep(0, 1.3, i / sr), 1.2);
  // buzz: ~30 Hz amplitude chop + a dip at each step so the three "womps" read separately
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const chop = 1 - 0.4 * (0.5 + 0.5 * sinCyc(30 * t));
    let dip = 1;
    for (const ts of [0.25, 0.5, 0.75]) { const d = (t - ts) / 0.018; dip *= 1 - 0.65 * Math.exp(-d * d); }
    mix[i] = mix[i]! * chop * dip;
  }
  saturate(mix, 2.4);
  filt(mix, sr, 'lowpass', 5200, 0.7);
  applyEnv(mix, gateEnv(sr, 1.18, 0.22, 0.006, 3.5));
  return finish(sr, n, [mix], { fadeOut: 0.01 });
});

// ---------------------------------------------------------------------------------------------------
// Ring slalom
// ---------------------------------------------------------------------------------------------------

/** Pure marimba / bell note at C5 = 523.25 Hz. The engine retunes it with playbackRate (up to ~+19 st). */
const ring_chime = rec(0.5, (sr, n) => {
  const rng = new Rng(0x5149);
  const out = bellTone(sr, 523.25, 0.5, MARIMBA, { attack: 0.0015 });
  // soft mallet "tick": 3 ms of band-limited noise (nothing above ~5 kHz, so +19 st stays below Nyquist)
  const tick = filt(filt(noise(Math.round(0.004 * sr), rng), sr, 'highpass', 1200), sr, 'lowpass', 4500);
  applyEnv(tick, percEnv(sr, 0.004, 0.0004, 0.0012), 0.16);
  for (let i = 0; i < tick.length && i < n; i++) out[i] = out[i]! + tick[i]!;
  filt(out, sr, 'lowpass', 7000, 0.6);
  return finish(sr, n, [out], { fadeOut: 0.03 });
});

const ring_miss = rec(0.7, (sr, n) => {
  const out = new Float32Array(n);
  // pitch-dive zap
  const zl = sampleCount(sr, 0.3);
  const zf = curve(sr, zl, [[0, 2600], [0.22, 150]], { log: true });
  const zap = fmTone(sr, zf, 0.3, { ratio: 1, index: 2.8, indexTau: 0.12, ampTau: 0.1, attack: 0.002 });
  filt(zap, sr, 'lowpass', 6000);
  for (let i = 0; i < zl; i++) out[i] = out[i]! + zap[i]! * 0.85;
  // crimson buzz: detuned saws sliding down, 45 Hz chop, saturated
  const bl = sampleCount(sr, 0.62);
  const bf = curve(sr, bl, [[0, 120], [0.55, 70]], { log: true });
  const buzz = new Float32Array(bl);
  for (const [c, g, ph] of [[-30, 0.5, 0.1], [0, 0.6, 0.5], [30, 0.5, 0.8]] as const) {
    const s = sawBlep(sr, bl, bf, { cents: c, phase: ph });
    for (let i = 0; i < bl; i++) buzz[i] = buzz[i]! + s[i]! * g;
  }
  sweepFilter(buzz, sr, 'lowpass', (i) => 1700 - 1100 * Math.min(1, i / sr / 0.55), 1.4);
  for (let i = 0; i < bl; i++) buzz[i] = buzz[i]! * (1 - 0.5 * (0.5 + 0.5 * sinCyc(45 * (i / sr))));
  saturate(buzz, 2.6);
  applyEnv(buzz, percEnv(sr, 0.62, 0.02, 0.22), 1);
  const o = Math.round(0.07 * sr);
  for (let i = 0; i < bl && i + o < n; i++) out[i + o] = out[i + o]! + buzz[i]! * 0.8;
  return finish(sr, n, [out], { fadeOut: 0.03 });
});

// ---------------------------------------------------------------------------------------------------
// Shortcut / reset
// ---------------------------------------------------------------------------------------------------

const shortcut_chime = rec(1.0, (sr, n) => {
  const rng = new Rng(0x5c07);
  const bus = new Bus(n);
  // ascending pad glide, two detuned copies with a slow vibrato
  const gl = sampleCount(sr, 0.8);
  const gf = curve(sr, gl, [[0, 300], [0.58, 1500]], { log: true, smooth: true });
  for (const [c, pan] of [[-9, -0.6], [9, 0.6]] as const) {
    const vib = curveFn(sr, gl, (t) => Math.pow(2, (c + 14 * sinCyc(5.5 * t)) / 1200), 16);
    const f = Float64Array.from(gf, (v, i) => v * vib[i]!);
    const s = sineStack(sr, f, 0.8, [1, 0.3, 0.1]);
    applyEnv(s, gateEnv(sr, 0.5, 0.3, 0.18));
    bus.add(s, 0, 0.42, pan);
  }
  // rising airy band of noise
  const air = noise(n, rng);
  sweepFilter(air, sr, 'bandpass', (i) => 700 * Math.pow(7000 / 700, Math.min(1, i / sr / 0.65)), 3);
  const aenv = curveFn(sr, n, (t) => (t < 0.55 ? Math.pow(t / 0.55, 1.5) : Math.exp(-(t - 0.55) / 0.12)), 32);
  applyEnv(air, aenv, 0.5);
  bus.add(air, 0, 0.35, 0);
  // whole-tone sparkle run (mysterious: no leading note)
  ['C6', 'D6', 'E6', 'F#6', 'G#6', 'A#6', 'C7'].forEach((nn, k) => {
    const b = bellTone(sr, noteHz(nn), 0.45, GLASS, { t60Scale: 0.55 });
    bus.add(b, Math.round((0.1 + k * 0.07) * sr), 0.22 + 0.04 * k, k % 2 ? 0.55 : -0.55);
  });
  // final shimmer
  for (const [nn, pan] of [['C7', -0.3], ['E7', 0.3], ['G#6', 0]] as const) {
    bus.add(bellTone(sr, noteHz(nn), 0.5, GLASS, { t60Scale: 0.9 }), Math.round(0.58 * sr), 0.2, pan);
  }
  sparkle(bus, sr, rng, 0.3, 0.85, 12, 4000, 9500, 0.07, 0.03, 1.5);
  echoSend(bus, sr, 0.13, 0.5, 3, 5500, 0.3);
  reverbSend(bus, sr, 0.22, 0.65, 3);
  return finish(sr, n, [bus.l, bus.r], { fadeOut: 0.06 });
});

const reset_zap = rec(0.45, (sr, n) => {
  const rng = new Rng(0x2e5e);
  const out = new Float32Array(n);
  // reverse sweep: rising pitch, rising amplitude, cut off by the snap
  const sl = sampleCount(sr, 0.325);
  const sf = curve(sr, sl, [[0, 180], [0.32, 3400]], { log: true });
  const sw = fmTone(sr, sf, 0.325, { ratio: 2, index: 1.6, indexTau: 0, ampTau: 0, attack: 0.002 });
  const noi = noise(sl, rng);
  sweepFilter(noi, sr, 'bandpass', (i) => 400 * Math.pow(7500 / 400, Math.min(1, i / sr / 0.32)), 2.5);
  for (let i = 0; i < sl; i++) {
    const u = i / sl;
    out[i] = out[i]! + (sw[i]! * 0.7 + noi[i]! * 0.5) * Math.pow(u, 2.3);
  }
  // snap: short falling blip + click
  const bl = sampleCount(sr, 0.13);
  const bf = curve(sr, bl, [[0, 1900], [0.05, 700]], { log: true });
  const blip = sineStack(sr, bf, 0.13, [1, 0.25]);
  applyEnv(blip, percEnv(sr, 0.13, 0.0006, 0.028), 1);
  const o = sl;
  for (let i = 0; i < bl && i + o < n; i++) out[i + o] = out[i + o]! + blip[i]! * 0.95;
  const click = filt(noise(Math.round(0.002 * sr), rng), sr, 'highpass', 2000);
  for (let i = 0; i < click.length && i + o < n; i++) out[i + o] = out[i + o]! + click[i]! * 0.35;
  return finish(sr, n, [out], { fadeOut: 0.012 });
});

// ---------------------------------------------------------------------------------------------------
// HUD callouts (quiet, ~220 ms): cyan / gold / crimson / white
// ---------------------------------------------------------------------------------------------------

/** cyan: icy glass pair A6 -> E7 with an air puff. */
const callout_0 = rec(0.22, (sr, n) => {
  const rng = new Rng(0xca110);
  const out = new Float32Array(n);
  const glass: readonly BellPartial[] = [{ ratio: 1, amp: 1, t60: 0.2 }, { ratio: 2, amp: 0.2, t60: 0.1 }, { ratio: 3.5, amp: 0.07, t60: 0.06 }];
  const put = (s: Float32Array, at: number, g: number): void => {
    const o = Math.round(at * sr);
    for (let i = 0; i < s.length && i + o < n; i++) out[i + o] = out[i + o]! + s[i]! * g;
  };
  put(bellTone(sr, noteHz('A6'), 0.2, glass), 0, 0.8);
  put(bellTone(sr, noteHz('E7'), 0.15, glass), 0.06, 1);
  const air = filt(noise(Math.round(0.09 * sr), rng), sr, 'highpass', 6500);
  applyEnv(air, percEnv(sr, 0.09, 0.004, 0.02), 0.2);
  put(air, 0, 1);
  return finish(sr, n, [out], { fadeOut: 0.03 });
});

/** gold: warm bell dyad C6 + G6 with a short top shimmer. */
const callout_1 = rec(0.22, (sr, n) => {
  const out = new Float32Array(n);
  const warm: readonly BellPartial[] = [{ ratio: 1, amp: 1, t60: 0.24 }, { ratio: 2, amp: 0.35, t60: 0.16 }, { ratio: 3, amp: 0.12, t60: 0.1 }, { ratio: 4.1, amp: 0.06, t60: 0.06 }];
  const a = bellTone(sr, noteHz('C6'), 0.22, warm, { cents: -3 });
  const b = bellTone(sr, noteHz('G6'), 0.22, warm, { cents: +3 });
  for (let i = 0; i < n; i++) out[i] = a[i]! + b[i]! * 0.8;
  return finish(sr, n, [out], { fadeOut: 0.03 });
});

/** crimson: gritty low saw growl, bending down. */
const callout_2 = rec(0.22, (sr, n) => {
  const f = curve(sr, n, [[0, 200], [0.18, 150]], { log: true });
  const mix = new Float32Array(n);
  for (const [c, ph] of [[-14, 0.1], [14, 0.6]] as const) {
    const s = sawBlep(sr, n, f, { cents: c, phase: ph });
    for (let i = 0; i < n; i++) mix[i] = mix[i]! + s[i]! * 0.5;
  }
  sweepFilter(mix, sr, 'lowpass', (i) => 1500 - 700 * Math.min(1, i / sr / 0.2), 1.1);
  saturate(mix, 2);
  applyEnv(mix, gateEnv(sr, 0.12, 0.1, 0.006, 0.2));
  return finish(sr, n, [mix], { fadeOut: 0.02 });
});

/** white: neutral pure 'bip' (two soft pips at 1 kHz). */
const callout_3 = rec(0.22, (sr, n) => {
  const out = new Float32Array(n);
  const pip = (at: number, g: number): void => {
    const s = sineStack(sr, 1000, 0.07, [1, 0.12]);
    applyEnv(s, gateEnv(sr, 0.03, 0.04, 0.004, 0.05), g);
    const o = Math.round(at * sr);
    for (let i = 0; i < s.length && i + o < n; i++) out[i + o] = out[i + o]! + s[i]!;
  };
  pip(0, 0.9);
  pip(0.1, 0.7);
  return finish(sr, n, [out], { fadeOut: 0.02 });
});

// ---------------------------------------------------------------------------------------------------
// Floodgate klaxon (MONO)
// ---------------------------------------------------------------------------------------------------

/**
 * Industrial two-tone wail between 620 and 830 Hz (~3 cycles in 2.6 s: plateau, glide up, plateau, glide
 * down). Rich harmonics (2 detuned saws + narrow pulse + sub-octave pulse), peak EQ in the 2 kHz region for
 * carry, saturated, then low-passed to knock down any foldover. Mono, so the engine can Doppler/pan it.
 */
const klaxon_wail = rec(2.6, (sr, n) => {
  const P = 2.6 / 3;
  const f = curveFn(sr, n, (t) => {
    const u = (t / P) % 1;
    const m = u < 0.28 ? 0 : u < 0.5 ? smoothstep(0.28, 0.5, u) : u < 0.78 ? 1 : 1 - smoothstep(0.78, 1, u);
    return 620 * Math.pow(830 / 620, m);
  });
  const half = Float64Array.from(f, (v) => v * 0.5);
  const mix = new Float32Array(n);
  const layers: Array<[Float32Array, number]> = [
    [sawBlep(sr, n, f, { cents: -7 }), 0.5],
    [sawBlep(sr, n, f, { cents: +7, phase: 0.31 }), 0.5],
    [pulseBlep(sr, n, f, 0.28, { phase: 0.62 }), 0.32],
    [pulseBlep(sr, n, half, 0.5, { phase: 0.17 }), 0.12],
  ];
  for (const [s, g] of layers) for (let i = 0; i < n; i++) mix[i] = mix[i]! + s[i]! * g;
  filt(mix, sr, 'lowpass', 6500, 0.7);
  filt(mix, sr, 'peak', 2300, 1.2, 5);
  saturate(mix, 2.4);
  filt(mix, sr, 'lowpass', 8500, 0.7);
  applyEnv(mix, gateEnv(sr, 2.28, 0.32, 0.06));
  return finish(sr, n, [mix], { fadeOut: 0.01 });
});

export const TONAL_SFX: Record<TonalSfxId, SfxRecipe> = {
  ui_move, ui_select, ui_back, ui_lock, ui_tick,
  beep_count, beep_go, start_horn, goodstart_ping,
  pickup_blue, pickup_crimson, pickup_gold,
  checkpoint_chime, lap_chime, finallap_alert, finish_fanfare, fail_buzzer,
  ring_chime, ring_miss, shortcut_chime,
  callout_0, callout_1, callout_2, callout_3,
  reset_zap, klaxon_wail,
};
