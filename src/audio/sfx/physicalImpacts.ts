/**
 * Physical SFX, part 1: launches, vaults, landings, hull slams, splashes, wake jump, super-start.
 * Every recipe is layered the same way:
 *   sub body (pitch-dropping sine, 30-90 Hz)  +  mid body (swept low-passed noise, fast attack)
 *   +  bright transient (click / slap)  +  tail (spray bands, cascading droplets, slosh).
 * Pure + deterministic: each recipe seeds its own `Rng`.
 */
import { Rng, addInto, makeBuffer, smoothstep, TAU } from '../dsp';
import type { SfxRecipe } from './types';
import {
  addBubble, addDroplets, addPing, addTick, bandLimit, biq, bump, finish, hp4, noiseLayer, normRms, nSamples,
  panInto, pink, shapeExp, shapeFn, slowNoise, subBoom, sweepFilter, white,
} from './physicalHelpers';

/** Sub + mid body + crack: the common "thump" every heavy hit is built on. */
export interface ThumpOpts {
  at?: number;
  f0: number; f1: number; pitchTau: number; ampTau: number; drive?: number; subGain?: number;
  bodyFc0: number; bodyFc1: number; bodyTau: number; bodyFcTau?: number; bodyGain: number;
  crackGain?: number; crackHz?: number;
}
export function thump(n: number, sr: number, rng: Rng, o: ThumpOpts): Float32Array {
  const out = subBoom(n, sr, { f0: o.f0, f1: o.f1, pitchTau: o.pitchTau, ampTau: o.ampTau, drive: o.drive ?? 1.4, at: o.at, gain: o.subGain ?? 1 });
  if (o.bodyGain > 0) {
    addInto(out, noiseLayer(rng, n, sr, {
      mode: 'lp', fc0: o.bodyFc0, fc1: o.bodyFc1, sweepT: o.bodyFcTau ?? o.bodyTau, expSweep: true, q: 0.8,
      at: o.at, attack: 0.002, tau: o.bodyTau, gain: o.bodyGain,
    }));
  }
  if ((o.crackGain ?? 0) > 0) {
    const c = white(rng, n);
    bandLimit(c, sr, o.crackHz ?? 1800, 9000);
    normRms(c, o.crackGain!);
    shapeExp(c, sr, { at: o.at, attack: 0.0004, tau: 0.004 });
    addInto(out, c);
    addTick(out, rng, (o.at ?? 0) * sr, 0.8 * (o.crackGain ?? 0), 10);
  }
  return out;
}

const mk = (seconds: number, loop: boolean | undefined, render: SfxRecipe['render']): SfxRecipe =>
  loop ? { seconds, loop, render } : { seconds, render };

/* ------------------------------------------------------------------------------------------------ */

const launch_whoosh = mk(0.9, false, (sr) => {
  const n = nSamples(sr, 0.9);
  const rng = new Rng(0x1a01);
  const peakT = 0.46;
  const airEnv = (t: number): number => (t < peakT ? Math.pow(Math.sin((Math.PI / 2) * (t / peakT)), 2) : Math.exp(-(t - peakT) / 0.17));
  // rising air: band swept 300 Hz -> 3.6 kHz, brightening as the boat accelerates up the ramp
  const air = noiseLayer(rng, n, sr, { fc0: 300, fc1: 3600, sweepT: 0.8, q: 1.0, tau: 100, gain: 1 });
  shapeFn(air, sr, airEnv);
  const hiss = white(rng, n);
  hp4(hiss, sr, 4200); normRms(hiss, 0.32);
  shapeFn(hiss, sr, (t) => airEnv(t) * smoothstep(0.1, 0.6, t));
  // hull rattle: irregular low pulses whose rate falls as the hull leaves the ramp
  const rattle = makeBuffer(sr, 0.9);
  let t = 0.01;
  while (t < 0.82) {
    const a = Math.exp(-t / 0.33) * (0.35 + 0.65 * rng.next());
    addPing(rattle, t * sr, 140 + 190 * rng.next(), 0.012 + 0.012 * rng.next(), a, sr, rng.next() * TAU);
    if (rng.next() < 0.5) addTick(rattle, rng, t * sr, a * 0.25, 6);
    const rate = 40 - 22 * (t / 0.8);
    t += (1 / rate) * (0.6 + 0.8 * rng.next());
  }
  // ramp kick + edge crack
  const kick = thump(n, sr, rng, { f0: 96, f1: 54, pitchTau: 0.05, ampTau: 0.1, subGain: 0.75, bodyFc0: 500, bodyFc1: 140, bodyTau: 0.06, bodyGain: 0.5, crackGain: 0.35, crackHz: 2000 });
  const out = makeBuffer(sr, 0.9);
  addInto(out, air, 0, 1.0);
  addInto(out, hiss, 0, 1.0);
  addInto(out, rattle, 0, 0.8);
  addInto(out, kick, 0, 1.0);
  return finish(sr, [out]);
});

const vault_hop = mk(0.35, false, (sr) => {
  const n = nSamples(sr, 0.35);
  const rng = new Rng(0x2b02);
  const out = new Float32Array(n);
  addInto(out, noiseLayer(rng, n, sr, { fc0: 3300, fc1: 1000, sweepT: 0.28, q: 0.9, attack: 0.01, hold: 0.02, tau: 0.085, gain: 1 }));
  const hiss = white(rng, n); hp4(hiss, sr, 5500); normRms(hiss, 0.3);
  addInto(out, shapeExp(hiss, sr, { attack: 0.006, tau: 0.05 }));
  addInto(out, thump(n, sr, rng, { f0: 112, f1: 54, pitchTau: 0.03, ampTau: 0.07, subGain: 0.8, bodyFc0: 420, bodyFc1: 130, bodyTau: 0.04, bodyGain: 0.35 }));
  addDroplets([out], rng, sr, { t0: 0.04, t1: 0.3, count: 12, densityTau: 0.1, fLo: 1100, fHi: 4200, tauLo: 0.004, tauHi: 0.012, amp: 0.1 });
  return finish(sr, [out]);
});

const vault_apex = mk(0.7, false, (sr) => {
  const n = nSamples(sr, 0.7);
  const rng = new Rng(0x3c03);
  const out = new Float32Array(n);
  // compression thump (water squeezed under the stern)
  addInto(out, thump(n, sr, rng, { f0: 74, f1: 38, pitchTau: 0.08, ampTau: 0.22, drive: 1.5, subGain: 1, bodyFc0: 520, bodyFc1: 110, bodyTau: 0.1, bodyGain: 0.55, crackGain: 0.2, crackHz: 1500 }));
  // big water jets
  addInto(out, noiseLayer(rng, n, sr, { fc0: 2800, fc1: 650, sweepT: 0.5, q: 0.85, at: 0.01, attack: 0.02, hold: 0.04, tau: 0.17, gain: 1.15 }));
  addInto(out, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 700, fc1: 220, sweepT: 0.3, expSweep: true, q: 0.7, at: 0.01, attack: 0.03, tau: 0.22, gain: 0.7 }));
  // pressure-release hiss
  const hiss = white(rng, n); hp4(hiss, sr, 4500); normRms(hiss, 0.4);
  addInto(out, shapeFn(shapeExp(hiss, sr, { at: 0.12, attack: 0.1, tau: 0.16 }), sr, () => 1));
  addDroplets([out], rng, sr, { t0: 0.06, t1: 0.65, count: 34, densityTau: 0.22, fLo: 700, fHi: 4800, tauLo: 0.005, tauHi: 0.02, amp: 0.1 });
  return finish(sr, [out]);
});

const vault_dive = mk(0.9, false, (sr) => {
  const n = nSamples(sr, 0.9);
  const rng = new Rng(0x4d04);
  const out = new Float32Array(n);
  const T = 0.38; // rebound instant
  // compress: falling groan + closing, pressurised noise that grows
  const groan = subBoom(n, sr, { f0: 150, f1: 46, pitchTau: 0.16, ampTau: 10, drive: 1.3, attack: 0.18, gain: 0.8 });
  shapeFn(groan, sr, (t) => (t < T ? Math.pow(t / T, 1.4) : Math.exp(-(t - T) / 0.04)));
  addInto(out, groan);
  const squeeze = sweepFilter(white(rng, n), sr, 'lp', (t) => 1800 * Math.pow(160 / 1800, Math.min(1, t / T)), 1.2);
  normRms(squeeze, 0.8);
  shapeFn(squeeze, sr, (t) => (t < T ? Math.pow(t / T, 1.6) : Math.exp(-(t - T) / 0.03)));
  addInto(out, squeeze);
  // rebound: kick + jet burst + spray
  addInto(out, thump(n, sr, rng, { at: T, f0: 82, f1: 40, pitchTau: 0.07, ampTau: 0.2, drive: 1.6, subGain: 1, bodyFc0: 800, bodyFc1: 130, bodyTau: 0.1, bodyGain: 0.7, crackGain: 0.35, crackHz: 1800 }));
  addInto(out, noiseLayer(rng, n, sr, { fc0: 3600, fc1: 900, sweepT: 0.4, q: 0.85, at: T, attack: 0.008, hold: 0.03, tau: 0.14, gain: 1.1 }));
  const hiss = white(rng, n); hp4(hiss, sr, 5200); normRms(hiss, 0.35);
  addInto(out, shapeExp(hiss, sr, { at: T, attack: 0.01, tau: 0.1 }));
  addDroplets([out], rng, sr, { t0: T + 0.03, t1: 0.88, count: 28, densityTau: 0.18, fLo: 800, fHi: 4800, tauLo: 0.005, tauHi: 0.02, amp: 0.1 });
  return finish(sr, [out]);
});

/* Landings (stereo) ---------------------------------------------------------------------------- */

const land_clean = mk(0.9, false, (sr) => {
  const n = nSamples(sr, 0.9);
  const rng = new Rng(0x5e05);
  const L = new Float32Array(n), R = new Float32Array(n);
  // crisp pressurised hiss, decorrelated per side
  for (const ch of [L, R]) {
    const h = white(rng, n);
    hp4(h, sr, 3400); biq(h, 'lowpass', sr, 13000, 0.7); normRms(h, 0.85);
    addInto(ch, shapeExp(h, sr, { attack: 0.005, tau: 0.15 }));
    const r = white(rng, n);
    biq(r, 'bandpass', sr, 6400, 4); normRms(r, 0.4);
    addInto(ch, shapeExp(r, sr, { attack: 0.004, tau: 0.09 }));
  }
  // twin wing-spray arcs: the left sheet lands first and drifts inward, the right sheet lands later
  const arc = (at: number, tau: number, fcPeak: number, gain: number, pan: (t: number) => number): void => {
    const m = sweepFilter(white(rng, n), sr, 'bp', (t) => 900 + (fcPeak - 900) * bump(t, at + 0.26, 0.6), 1.1);
    normRms(m, gain);
    shapeExp(m, sr, { at, attack: 0.035, hold: 0.06, tau });
    panInto(L, R, m, sr, pan);
  };
  arc(0.0, 0.17, 3800, 1.3, (t) => -1 + 0.8 * smoothstep(0, 0.55, t));
  arc(0.2, 0.26, 3400, 1.3, (t) => 0.2 + 0.8 * smoothstep(0.2, 0.8, t));
  // gentle skim thud (centre)
  const th = thump(n, sr, rng, { f0: 104, f1: 62, pitchTau: 0.03, ampTau: 0.09, drive: 1.1, subGain: 0.6, bodyFc0: 420, bodyFc1: 150, bodyTau: 0.05, bodyGain: 0.3 });
  addInto(L, th, 0, 0.8); addInto(R, th, 0, 0.8);
  addDroplets([L, R], rng, sr, { t0: 0.03, t1: 0.85, count: 60, densityTau: 0.3, fLo: 1500, fHi: 6500, tauLo: 0.003, tauHi: 0.01, amp: 0.1 });
  return finish(sr, [L, R]);
});

const land_heavy = mk(1.3, false, (sr) => {
  const n = nSamples(sr, 1.3);
  const rng = new Rng(0x6f06);
  const L = new Float32Array(n), R = new Float32Array(n);
  const sub = subBoom(n, sr, { f0: 90, f1: 36, pitchTau: 0.07, ampTau: 0.3, drive: 1.6, gain: 1.15 });
  const sub2 = subBoom(n, sr, { f0: 52, f1: 30, pitchTau: 0.2, ampTau: 0.45, drive: 1.2, attack: 0.012, gain: 0.5 });
  for (const ch of [L, R]) {
    addInto(ch, sub); addInto(ch, sub2);
    // belly-flop body: slap of flat hull on water
    addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 780, fc1: 120, sweepT: 0.11, expSweep: true, q: 0.8, attack: 0.002, tau: 0.11, gain: 1.0 }));
    const sl = white(rng, n); biq(sl, 'bandpass', sr, 1700, 1.0); normRms(sl, 0.7);
    addInto(ch, shapeExp(sl, sr, { attack: 0.0006, tau: 0.014 }));
    const ck = white(rng, n); hp4(ck, sr, 2500); normRms(ck, 0.5);
    addInto(ch, shapeExp(ck, sr, { attack: 0.0004, tau: 0.005 }));
    // radial crown splash
    addInto(ch, noiseLayer(rng, n, sr, { fc0: 2600, fc1: 800, sweepT: 0.8, q: 0.8, at: 0.03, attack: 0.025, hold: 0.05, tau: 0.25, gain: 0.8 }));
    // heavy slosh
    addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 320, fc1: 140, sweepT: 0.5, q: 0.7, at: 0.08, attack: 0.05, tau: 0.45, gain: 0.35 }));
  }
  addTick(L, rng, 0, 0.7, 10); addTick(R, rng, 0, 0.7, 10);
  addDroplets([L, R], rng, sr, { t0: 0.05, t1: 1.2, count: 170, densityTau: 0.35, fLo: 500, fHi: 4800, tauLo: 0.004, tauHi: 0.022, amp: 0.13 });
  return finish(sr, [L, R]);
});

const land_nosedive = mk(1.8, false, (sr) => {
  const n = nSamples(sr, 1.8);
  const rng = new Rng(0x7a07);
  const L = new Float32Array(n), R = new Float32Array(n);
  const sub = subBoom(n, sr, { f0: 64, f1: 30, pitchTau: 0.25, ampTau: 0.6, drive: 1.3, attack: 0.02, gain: 1.0 });
  const thud = subBoom(n, sr, { f0: 110, f1: 52, pitchTau: 0.05, ampTau: 0.12, drive: 1.5, gain: 0.8 });
  for (let c = 0; c < 2; c++) {
    const ch = c === 0 ? L : R;
    addInto(ch, sub); addInto(ch, thud);
    // deep rumble of the buried bow
    addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 190, fc1: 70, sweepT: 0.9, expSweep: true, q: 0.8, attack: 0.025, tau: 0.6, gain: 1.15, pinkSrc: true }));
    // plunging whoosh
    addInto(ch, noiseLayer(rng, n, sr, { fc0: 1000, fc1: 180, sweepT: 0.55, q: 0.9, attack: 0.01, tau: 0.22, gain: 0.9 }));
    // the drench: granular, modulated water mass pouring off the hull
    const drn = sweepFilter(white(rng, n), sr, 'bp', (t) => 700 + 2200 * Math.exp(-t / 0.55), 0.9);
    normRms(drn, 1);
    const g = slowNoise(rng, n, sr, 16, false);
    for (let i = 0; i < n; i++) { const m = Math.max(0, 0.6 + 0.55 * g[i]!); drn[i]! *= m * m; }
    shapeExp(drn, sr, { at: 0.1, attack: 0.1, hold: 0.25, tau: 0.5 });
    addInto(ch, drn, 0, 0.75);
    const mud = white(rng, n); biq(mud, 'highpass', sr, 4200, 0.7); normRms(mud, 0.22);
    addInto(ch, shapeExp(mud, sr, { at: 0.12, attack: 0.05, tau: 0.3 }));
  }
  addDroplets([L, R], rng, sr, { t0: 0.2, t1: 1.72, count: 230, densityTau: 0.6, fLo: 280, fHi: 3200, tauLo: 0.006, tauHi: 0.03, amp: 0.12, ampTau: 0.9 });
  for (let i = 0; i < 12; i++) { // gurgling bubbles of air escaping
    const t = 0.35 + 1.1 * rng.next();
    const p = rng.bi();
    const f = 140 + 360 * rng.next(), a = 0.28 * Math.exp(-(t - 0.35) / 0.9);
    addBubble(L, t * sr, f, 0.7, 0.05 + 0.04 * rng.next(), a * (1 - 0.5 * p), sr);
    addBubble(R, t * sr, f, 0.7, 0.05 + 0.04 * rng.next(), a * (1 + 0.5 * p), sr);
  }
  return finish(sr, [L, R], { tail: 0.08 });
});

/* Hull slams ------------------------------------------------------------------------------------ */

const slam_small = mk(0.3, false, (sr) => {
  const n = nSamples(sr, 0.3);
  const rng = new Rng(0x8b08);
  const out = new Float32Array(n);
  addInto(out, thump(n, sr, rng, { f0: 150, f1: 82, pitchTau: 0.02, ampTau: 0.05, drive: 1.0, subGain: 0.75, bodyFc0: 900, bodyFc1: 250, bodyTau: 0.03, bodyGain: 0.5 }));
  const slap = white(rng, n); biq(slap, 'bandpass', sr, 1150, 1.2); normRms(slap, 1);
  addInto(out, shapeExp(slap, sr, { attack: 0.0008, tau: 0.02 }));
  addTick(out, rng, 0, 0.9, 12);
  addDroplets([out], rng, sr, { t0: 0.02, t1: 0.22, count: 7, fLo: 1500, fHi: 5000, tauLo: 0.003, tauHi: 0.01, amp: 0.1 });
  return finish(sr, [out]);
});

const slam_big = mk(0.7, false, (sr) => {
  const n = nSamples(sr, 0.7);
  const rng = new Rng(0x9c09);
  const out = new Float32Array(n);
  addInto(out, thump(n, sr, rng, { f0: 88, f1: 40, pitchTau: 0.05, ampTau: 0.2, drive: 1.5, subGain: 1.2, bodyFc0: 900, bodyFc1: 140, bodyTau: 0.09, bodyGain: 0.7, crackGain: 0.5, crackHz: 1800 }));
  const slap = white(rng, n); biq(slap, 'bandpass', sr, 1500, 1.0); normRms(slap, 0.65);
  addInto(out, shapeExp(slap, sr, { attack: 0.0006, tau: 0.016 }));
  addInto(out, noiseLayer(rng, n, sr, { fc0: 3000, fc1: 1000, sweepT: 0.3, q: 0.8, at: 0.02, attack: 0.01, tau: 0.14, gain: 0.55 }));
  addDroplets([out], rng, sr, { t0: 0.03, t1: 0.62, count: 70, densityTau: 0.15, fLo: 800, fHi: 5000, tauLo: 0.004, tauHi: 0.018, amp: 0.13 });
  return finish(sr, [out]);
});

const splash_big = mk(1.2, false, (sr) => {
  const n = nSamples(sr, 1.2);
  const rng = new Rng(0xad0a);
  const out = new Float32Array(n);
  addInto(out, subBoom(n, sr, { f0: 112, f1: 56, pitchTau: 0.06, ampTau: 0.18, drive: 1.3, gain: 0.6 }));
  addInto(out, noiseLayer(rng, n, sr, { fc0: 2300, fc1: 520, sweepT: 0.5, q: 0.8, attack: 0.008, hold: 0.03, tau: 0.2, gain: 1.0 }));
  addInto(out, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 480, fc1: 200, sweepT: 0.5, expSweep: true, q: 0.7, at: 0.01, attack: 0.02, tau: 0.35, gain: 0.5 }));
  const hiss = white(rng, n); hp4(hiss, sr, 5000); normRms(hiss, 0.3);
  addInto(out, shapeExp(hiss, sr, { at: 0.02, attack: 0.01, tau: 0.16 }));
  addDroplets([out], rng, sr, { t0: 0.05, t1: 1.12, count: 380, densityTau: 0.3, fLo: 500, fHi: 5600, tauLo: 0.004, tauHi: 0.024, amp: 0.15 });
  for (let i = 0; i < 6; i++) addBubble(out, (0.1 + 0.4 * rng.next()) * sr, 180 + 260 * rng.next(), 0.8, 0.07, 0.25, sr);
  return finish(sr, [out]);
});

const wakejump = mk(0.7, false, (sr) => {
  const n = nSamples(sr, 0.7);
  const rng = new Rng(0xbe0b);
  const out = new Float32Array(n);
  // wake slap
  const slap = white(rng, n); biq(slap, 'bandpass', sr, 720, 1.4); normRms(slap, 1);
  addInto(out, shapeExp(slap, sr, { attack: 0.002, tau: 0.04 }));
  addInto(out, subBoom(n, sr, { f0: 146, f1: 78, pitchTau: 0.03, ampTau: 0.08, drive: 1.2, gain: 0.8 }));
  addTick(out, rng, 0, 0.5, 10);
  // whoosh of the hull leaving the wake
  const w = noiseLayer(rng, n, sr, { fc0: 380, fc1: 2500, sweepT: 0.45, q: 1.0, tau: 10, gain: 0.8 });
  shapeFn(w, sr, (t) => (t < 0.08 ? 0 : t < 0.32 ? Math.pow(Math.sin(((t - 0.08) / 0.24) * Math.PI / 2), 2) : Math.exp(-(t - 0.32) / 0.13)));
  addInto(out, w);
  const air = white(rng, n); hp4(air, sr, 3200); normRms(air, 0.25);
  addInto(out, shapeFn(air, sr, (t) => (t < 0.12 ? 0 : t < 0.32 ? (t - 0.12) / 0.2 : Math.exp(-(t - 0.32) / 0.1))));
  addDroplets([out], rng, sr, { t0: 0.1, t1: 0.66, count: 28, densityTau: 0.25, fLo: 900, fHi: 4600, tauLo: 0.004, tauHi: 0.014, amp: 0.1 });
  return finish(sr, [out]);
});

const superstart_whoosh = mk(1.2, false, (sr) => {
  const n = nSamples(sr, 1.2);
  const rng = new Rng(0xcf0c);
  const L = new Float32Array(n), R = new Float32Array(n);
  const sub = subBoom(n, sr, { f0: 82, f1: 34, pitchTau: 0.09, ampTau: 0.35, drive: 1.4, gain: 1.1 });
  // second, softer "hop" thump at the moment the hull leaves the surface
  const hop = subBoom(n, sr, { f0: 70, f1: 44, pitchTau: 0.05, ampTau: 0.14, drive: 1.2, at: 0.46, gain: 0.55 });
  for (let c = 0; c < 2; c++) {
    const ch = c === 0 ? L : R;
    addInto(ch, sub); addInto(ch, hop);
    // rocket roar: band sweeps up ~4 octaves, roughened by fast AM, amplitude builds then dies away
    const k = c === 0 ? 1 : 1.07;
    const roar = sweepFilter(pink(rng, n), sr, 'bp', (t) => k * 170 * Math.pow(4300 / 170, smoothstep(0, 0.78, t) * 0.7 + 0.3 * Math.min(1, t / 0.78)), 0.85);
    normRms(roar, 1.3);
    const am = slowNoise(rng, n, sr, 70, false);
    for (let i = 0; i < n; i++) roar[i]! *= 0.8 + 0.2 * am[i]!;
    shapeFn(roar, sr, (t) => (t < 0.5 ? Math.pow(Math.sin((Math.PI / 2) * (t / 0.5)), 1.6) : Math.exp(-(t - 0.5) / 0.2)));
    addInto(ch, roar);
    const hiss = white(rng, n); hp4(hiss, sr, 2800); normRms(hiss, 0.6);
    shapeFn(hiss, sr, (t) => (t < 0.55 ? Math.pow(t / 0.55, 2.2) : Math.exp(-(t - 0.55) / 0.17)));
    addInto(ch, hiss);
    addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 700, fc1: 180, sweepT: 0.3, expSweep: true, q: 0.8, attack: 0.004, tau: 0.17, gain: 0.8 }));
  }
  addTick(L, rng, 0, 0.5, 10); addTick(R, rng, 0, 0.5, 10);
  addDroplets([L, R], rng, sr, { t0: 0.02, t1: 1.1, count: 60, densityTau: 0.5, fLo: 1000, fHi: 5000, tauLo: 0.004, tauHi: 0.015, amp: 0.07 });
  return finish(sr, [L, R]);
});

export const IMPACT_SFX = {
  launch_whoosh, vault_hop, vault_apex, vault_dive,
  land_clean, land_heavy, land_nosedive, slam_small, slam_big,
  splash_big, wakejump, superstart_whoosh,
} satisfies Record<string, SfxRecipe>;
