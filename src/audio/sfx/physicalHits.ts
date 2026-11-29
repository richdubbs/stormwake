/**
 * Physical SFX, part 2: collisions, scrapes, breakage and explosions.
 *  - metal / stone / wood / glass bodies are *modal*: a short excitation (click + noise burst) rings a
 *    bank of inharmonic damped resonators whose high modes die first (see `modalRing`, `buildModes`).
 *  - debris, sparks and gravel are *granular*: sparse impulses through resonances (`addCrackle`).
 *  - the weight comes from a pitch-dropping sub sine plus a swept low-passed noise body (`thump`).
 */
import { Rng, addInto, TAU } from '../dsp';
import type { SfxRecipe } from './types';
import {
  CHAOS_RATIOS, PLATE_RATIOS, addCrackle, addDroplets, addPing, addTick, bandLimit, buildModes,
  finish, hp4, modalRing, noiseLayer, normRms, nSamples, shapeExp, shapeFn, slowNoise, subBoom, sweepFilter, white,
} from './physicalHelpers';
import { thump } from './physicalImpacts';

/** Struck-metal excitation: a click plus a few ms of noise (so the bank rings with a real transient). */
function strike(rng: Rng, n: number, sr: number, at: number, amp: number, burstSec = 0.003): Float32Array {
  const x = new Float32Array(n);
  const a = Math.round(at * sr);
  const len = Math.max(2, Math.round(burstSec * sr));
  for (let i = 0; i < len && a + i < n; i++) x[a + i] = amp * rng.bi() * Math.exp(-3 * i / len);
  if (a < n) x[a] += amp * 0.8;
  return x;
}

const wall_scrape: SfxRecipe = {
  seconds: 0.7,
  render(sr) {
    const n = nSamples(sr, 0.7);
    const rng = new Rng(0x1d11);
    const out = new Float32Array(n);
    // grinding: resonant bands that wander (steel screech + gritty concrete), chopped by stick-slip
    const wob1 = slowNoise(rng, n, sr, 9, false), wob2 = slowNoise(rng, n, sr, 7, false), wob3 = slowNoise(rng, n, sr, 6, false);
    const g1 = sweepFilter(white(rng, n), sr, 'bp', (t) => 1750 * (1 + 0.14 * wob1[Math.min(n - 1, (t * sr) | 0)]!), 6);
    const g2 = sweepFilter(white(rng, n), sr, 'bp', (t) => 3350 * (1 + 0.12 * wob2[Math.min(n - 1, (t * sr) | 0)]!), 8);
    const g3 = sweepFilter(white(rng, n), sr, 'bp', (t) => 290 * (1 + 0.2 * wob3[Math.min(n - 1, (t * sr) | 0)]!), 1.4);
    normRms(g1, 1); normRms(g2, 0.8); normRms(g3, 1.1);
    const grit = white(rng, n); bandLimit(grit, sr, 700, 4200); normRms(grit, 0.9);
    for (let i = 0; i < n; i++) out[i] = g1[i]! + g2[i]! + g3[i]! + grit[i]!;
    // stick-slip chop (~60-90 Hz with jitter) and a slow pressure wobble
    const jit = slowNoise(rng, n, sr, 15, false);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      ph += (72 + 22 * jit[i]!) / sr;
      const saw = ph - Math.floor(ph);
      const v = 1 - saw;
      const chop = 0.45 + 0.55 * v * Math.sqrt(v);
      out[i]! *= chop * (0.85 + 0.15 * wob1[i]!);
    }
    shapeFn(out, sr, (t) => (t < 0.02 ? t / 0.02 : t < 0.5 ? 1 : Math.exp(-(t - 0.5) / 0.07)));
    // sparks: sparse bright ticks / chips
    addCrackle(out, rng, sr, {
      t0: 0.0, t1: 0.66, rate: (t) => 460 - 200 * t, maxRate: 500, fLo: 2600, fHi: 10500, tauLo: 0.0003, tauHi: 0.002,
      amp: (t) => (t < 0.5 ? 3.6 : 3.6 * Math.exp(-(t - 0.5) / 0.08)), skew: 3.4,
    });
    // impact chunk at the start
    addInto(out, thump(n, sr, rng, { f0: 130, f1: 70, pitchTau: 0.03, ampTau: 0.07, subGain: 0.5, bodyFc0: 700, bodyFc1: 200, bodyTau: 0.05, bodyGain: 0.6, crackGain: 0.5, crackHz: 2000 }));
    return finish(sr, [out]);
  },
};

const wall_hit_soft: SfxRecipe = {
  seconds: 0.25,
  render(sr) {
    const n = nSamples(sr, 0.25);
    const rng = new Rng(0x2e12);
    const out = new Float32Array(n);
    addInto(out, thump(n, sr, rng, { f0: 135, f1: 68, pitchTau: 0.03, ampTau: 0.06, drive: 0.9, subGain: 1, bodyFc0: 800, bodyFc1: 200, bodyTau: 0.035, bodyGain: 0.7 }));
    // hollow buoy / foam body ring
    const ring = modalRing(strike(rng, n, sr, 0, 1, 0.002), sr, [
      { f: 205, tau: 0.05, amp: 0.6 }, { f: 322, tau: 0.035, amp: 0.4 }, { f: 548, tau: 0.02, amp: 0.2 },
    ]);
    addInto(out, ring, 0, 0.6);
    addInto(out, noiseLayer(rng, n, sr, { fc0: 900, tau: 0.08, attack: 0.02, q: 0.9, gain: 0.2 }));
    return finish(sr, [out]);
  },
};

const wall_hit_hard: SfxRecipe = {
  seconds: 0.45,
  render(sr) {
    const n = nSamples(sr, 0.45);
    const rng = new Rng(0x3f13);
    const out = new Float32Array(n);
    addInto(out, thump(n, sr, rng, { f0: 124, f1: 52, pitchTau: 0.04, ampTau: 0.13, drive: 1.4, subGain: 1.1, bodyFc0: 1100, bodyFc1: 180, bodyTau: 0.08, bodyGain: 0.9, crackGain: 0.8, crackHz: 1600 }));
    // concrete crunch: dense gravel grains that thin out
    addCrackle(out, rng, sr, {
      t0: 0.0, t1: 0.4, rate: (t) => 1100 * Math.exp(-t / 0.12) + 70, maxRate: 1200, fLo: 260, fHi: 3600, tauLo: 0.001, tauHi: 0.006,
      amp: (t) => 1.1 * Math.exp(-t / 0.2), skew: 1.8,
    });
    addInto(out, noiseLayer(rng, n, sr, { fc0: 950, fc1: 500, sweepT: 0.2, q: 0.7, attack: 0.001, tau: 0.06, gain: 0.7 }));
    // stone ring
    addInto(out, modalRing(strike(rng, n, sr, 0, 1, 0.002), sr, [
      { f: 1120, tau: 0.03, amp: 0.4 }, { f: 1730, tau: 0.022, amp: 0.3 }, { f: 2650, tau: 0.015, amp: 0.2 }, { f: 3900, tau: 0.01, amp: 0.12 },
    ]), 0, 0.5);
    // debris trickle
    addCrackle(out, rng, sr, { t0: 0.12, t1: 0.42, rate: () => 45, maxRate: 50, fLo: 600, fHi: 5000, tauLo: 0.001, tauHi: 0.004, amp: () => 0.35, skew: 2 });
    return finish(sr, [out]);
  },
};

const boat_crunch: SfxRecipe = {
  seconds: 0.5,
  render(sr) {
    const n = nSamples(sr, 0.5);
    const rng = new Rng(0x4a14);
    const out = new Float32Array(n);
    // fibreglass: a burst of sharp, irregular cracks
    for (let i = 0; i < 8; i++) {
      const t = 0.004 + 0.13 * Math.pow(rng.next(), 1.4);
      const a = 0.5 + 0.5 * rng.next();
      addTick(out, rng, t * sr, a, 10);
      addPing(out, t * sr, 1500 + 3500 * rng.next(), 0.0012 + 0.003 * rng.next(), a * 0.7, sr, rng.next() * TAU);
    }
    // steel tearing: struck chaotic-ratio plate, plus a screeching tear band
    const modes = buildModes(rng, 340, CHAOS_RATIOS, 0.14, { count: 10, ampFall: 0.82, damp: 0.5 });
    addInto(out, modalRing(strike(rng, n, sr, 0.002, 1, 0.004), sr, modes), 0, 0.55);
    addInto(out, modalRing(strike(rng, n, sr, 0.06, 0.6, 0.004), sr, buildModes(rng, 470, PLATE_RATIOS, 0.1, { count: 8, damp: 0.5 })), 0, 0.35);
    addInto(out, noiseLayer(rng, n, sr, { fc0: 2600, fc1: 800, sweepT: 0.3, q: 3, at: 0.02, attack: 0.01, tau: 0.12, gain: 0.35 }));
    addCrackle(out, rng, sr, { t0: 0.0, t1: 0.42, rate: (t) => 800 * Math.exp(-t / 0.15) + 60, maxRate: 900, fLo: 300, fHi: 4200, tauLo: 0.001, tauHi: 0.005, amp: (t) => 0.9 * Math.exp(-t / 0.2), skew: 2 });
    addInto(out, thump(n, sr, rng, { f0: 116, f1: 60, pitchTau: 0.035, ampTau: 0.1, drive: 1.2, subGain: 0.9, bodyFc0: 800, bodyFc1: 160, bodyTau: 0.07, bodyGain: 0.6 }));
    return finish(sr, [out]);
  },
};

const aegis_smash: SfxRecipe = {
  seconds: 1.1,
  render(sr) {
    const n = nSamples(sr, 1.1);
    const rng = new Rng(0x5b15);
    const L = new Float32Array(n), R = new Float32Array(n);
    // metal crash: a cluster of armour-plate impacts, each ringing its own inharmonic bank (L/R detuned)
    const hits: [number, number, number][] = [[0, 1, 300], [0.034, 0.75, 410], [0.081, 0.6, 250], [0.15, 0.42, 520], [0.26, 0.28, 340]];
    for (const [t, a, base] of hits) {
      const ex = strike(rng, n, sr, t, a, 0.003);
      addInto(L, modalRing(ex, sr, buildModes(rng, base, PLATE_RATIOS, 0.38, { count: 11, damp: 0.45, ampFall: 0.82 })), 0, 0.42);
      addInto(R, modalRing(ex, sr, buildModes(rng, base * 1.012, PLATE_RATIOS, 0.38, { count: 11, damp: 0.45, ampFall: 0.82 })), 0, 0.42);
    }
    const low = strike(rng, n, sr, 0.005, 1, 0.005);
    addInto(L, modalRing(low, sr, buildModes(rng, 138, CHAOS_RATIOS, 0.55, { count: 6, damp: 0.6 })), 0, 0.18);
    addInto(R, modalRing(low, sr, buildModes(rng, 141, CHAOS_RATIOS, 0.55, { count: 6, damp: 0.6 })), 0, 0.18);
    // shockwave: sub boom + blast noise falling in pitch
    const th = thump(n, sr, rng, { f0: 68, f1: 31, pitchTau: 0.1, ampTau: 0.35, drive: 1.5, subGain: 1.7, bodyFc0: 2600, bodyFc1: 120, bodyTau: 0.11, bodyFcTau: 0.1, bodyGain: 0.7, crackGain: 0.6, crackHz: 1800 });
    const sub2 = subBoom(n, sr, { f0: 52, f1: 30, pitchTau: 0.18, ampTau: 0.5, drive: 1.2, attack: 0.008, gain: 0.8 });
    addInto(L, th); addInto(R, th); addInto(L, sub2); addInto(R, sub2);
    for (const ch of [L, R]) {
      addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 360, fc1: 110, sweepT: 0.3, expSweep: true, q: 0.8, attack: 0.004, tau: 0.22, gain: 0.7 }));
      // spark shower, independent per side
      addCrackle(ch, rng, sr, { t0: 0.01, t1: 1.0, rate: (t) => 900 * Math.exp(-t / 0.4) + 80, maxRate: 1000, fLo: 2500, fHi: 9500, tauLo: 0.0002, tauHi: 0.0015, amp: (t) => 1.1 * Math.exp(-t / 0.5), skew: 3 });
    }
    return finish(sr, [L, R]);
  },
};

const break_wood: SfxRecipe = {
  seconds: 0.8,
  render(sr) {
    const n = nSamples(sr, 0.8);
    const rng = new Rng(0x6c16);
    const out = new Float32Array(n);
    // heavy snap
    addInto(out, thump(n, sr, rng, { f0: 170, f1: 88, pitchTau: 0.03, ampTau: 0.08, drive: 1.0, subGain: 0.7, bodyFc0: 650, bodyFc1: 200, bodyTau: 0.05, bodyGain: 0.9, crackGain: 0.9, crackHz: 1200 }));
    // splinters
    for (let i = 0; i < 30; i++) {
      const t = 0.3 * Math.pow(rng.next(), 1.8);
      const a = Math.pow(rng.next(), 1.6) * (1 - 0.6 * t / 0.3);
      addPing(out, t * sr, 1400 + 3600 * rng.next(), 0.0008 + 0.002 * rng.next(), a, sr, rng.next() * TAU);
      addTick(out, rng, t * sr, a * 0.5, 6);
    }
    // plank clatter: wooden "tok"s (inharmonic 2-mode knocks), falling in amplitude and rate
    let t = 0.1;
    while (t < 0.74) {
      const a = 0.9 * Math.exp(-(t - 0.1) / 0.3) * (0.5 + 0.5 * rng.next());
      const f = 210 + 700 * rng.next();
      addPing(out, t * sr, f, 0.012 + 0.03 * rng.next(), a, sr, rng.next() * TAU);
      addPing(out, t * sr, f * 2.45, 0.008 + 0.012 * rng.next(), a * 0.5, sr, rng.next() * TAU);
      addTick(out, rng, t * sr, a * 0.4, 8);
      t += 0.012 + 0.08 * rng.next() * (1 + (t - 0.1) * 2.5);
    }
    addDroplets([out], rng, sr, { t0: 0.08, t1: 0.7, count: 36, densityTau: 0.25, fLo: 800, fHi: 4000, tauLo: 0.004, tauHi: 0.014, amp: 0.07 });
    return finish(sr, [out]);
  },
};

const break_shatter: SfxRecipe = {
  seconds: 1.0,
  render(sr) {
    const n = nSamples(sr, 1.0);
    const rng = new Rng(0x7d17);
    const out = new Float32Array(n);
    // crack + thump
    const ck = white(rng, n); hp4(ck, sr, 1800); normRms(ck, 1.3);
    addInto(out, shapeExp(ck, sr, { attack: 0.0004, tau: 0.007 }));
    addTick(out, rng, 0, 1, 14);
    addInto(out, subBoom(n, sr, { f0: 112, f1: 58, pitchTau: 0.04, ampTau: 0.12, drive: 1.3, gain: 0.6 }));
    // bright energy burst sweeping up, then the glass shower: hundreds of high, short, inharmonic pings
    addInto(out, noiseLayer(rng, n, sr, { fc0: 700, fc1: 7500, sweepT: 0.25, q: 1.3, attack: 0.015, tau: 0.13, gain: 0.5 }));
    for (let i = 0; i < 300; i++) {
      const u = rng.next();
      const t = 0.004 + 0.95 * (-0.28 * Math.log(1 - u * (1 - Math.exp(-0.95 / 0.28))));
      const f = 1800 * Math.pow(5.4, Math.pow(rng.next(), 0.8));
      const tau = 0.008 + 0.05 * (1 - Math.log(f / 1800) / Math.log(5.4)) * rng.next();
      const a = Math.pow(rng.next(), 2) * 0.55 * Math.exp(-t / 0.5);
      addPing(out, t * sr, f, tau, a, sr, rng.next() * TAU);
    }
    // a few louder bell-like shards
    for (let i = 0; i < 12; i++) {
      const t = 0.01 + 0.5 * rng.next() * rng.next();
      const f = 2300 * Math.pow(2.6, rng.next());
      addPing(out, t * sr, f, 0.025 + 0.05 * rng.next(), 0.35 * Math.exp(-t / 0.5), sr, rng.next() * TAU);
      addPing(out, t * sr, f * 2.76, 0.015 + 0.025 * rng.next(), 0.18 * Math.exp(-t / 0.5), sr, rng.next() * TAU);
    }
    return finish(sr, [out]);
  },
};

/** Shared "fireball": roaring noise whose brightness collapses, with AM roughness. */
function fireball(rng: Rng, n: number, sr: number, o: { fc0: number; fc1: number; fcTau: number; tau: number; gain: number; amHz: number; amDepth: number; at?: number }): Float32Array {
  const out = noiseLayer(rng, n, sr, { mode: 'lp', fc0: o.fc0, fc1: o.fc1, sweepT: o.fcTau, expSweep: true, q: 0.75, at: o.at, attack: 0.003, tau: o.tau, gain: o.gain, pinkSrc: false });
  const am = slowNoise(rng, n, sr, o.amHz, false);
  for (let i = 0; i < n; i++) out[i]! *= Math.max(0.1, 1 + o.amDepth * am[i]!);
  return out;
}

const explosion_small: SfxRecipe = {
  seconds: 1.4,
  render(sr) {
    const n = nSamples(sr, 1.4);
    const rng = new Rng(0x8e18);
    const out = new Float32Array(n);
    addInto(out, subBoom(n, sr, { f0: 82, f1: 38, pitchTau: 0.09, ampTau: 0.36, drive: 1.5, gain: 1.15 }));
    addInto(out, fireball(rng, n, sr, { fc0: 6000, fc1: 260, fcTau: 0.25, tau: 0.22, gain: 1.1, amHz: 38, amDepth: 0.3 }));
    const ck = white(rng, n); hp4(ck, sr, 2000); normRms(ck, 0.9);
    addInto(out, shapeExp(ck, sr, { attack: 0.0005, tau: 0.006 }));
    addTick(out, rng, 0, 0.9, 12);
    addCrackle(out, rng, sr, { t0: 0.03, t1: 1.2, rate: (t) => 520 * Math.exp(-t / 0.4) + 40, maxRate: 600, fLo: 1200, fHi: 6500, tauLo: 0.0005, tauHi: 0.003, amp: (t) => 0.7 * Math.exp(-t / 0.5), skew: 2.5 });
    // water column going up, then raining back down
    addInto(out, noiseLayer(rng, n, sr, { fc0: 300, fc1: 1800, sweepT: 0.4, q: 0.8, at: 0.05, attack: 0.1, tau: 0.25, gain: 0.55 }));
    addInto(out, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 230, fc1: 120, sweepT: 0.5, expSweep: true, q: 0.7, at: 0.04, attack: 0.05, tau: 0.5, gain: 0.5 }));
    addDroplets([out], rng, sr, { t0: 0.35, t1: 1.36, count: 170, densityTau: 0.35, fLo: 500, fHi: 4200, tauLo: 0.004, tauHi: 0.02, amp: 0.13 });
    return finish(sr, [out], { tail: 0.06 });
  },
};

const explosion_big: SfxRecipe = {
  seconds: 3.2,
  render(sr) {
    const n = nSamples(sr, 3.2);
    const rng = new Rng(0x9f19);
    const L = new Float32Array(n), R = new Float32Array(n);
    // seismic sub: 60 -> 30 Hz boom, a second rolling boom, and a long deep decay
    const b1 = subBoom(n, sr, { f0: 56, f1: 27, pitchTau: 0.17, ampTau: 1.0, drive: 1.3, attack: 0.004, gain: 1.25 });
    const b2 = subBoom(n, sr, { f0: 46, f1: 26, pitchTau: 0.2, ampTau: 0.8, drive: 1.2, at: 0.34, attack: 0.02, gain: 0.6 });
    const b3 = subBoom(n, sr, { f0: 96, f1: 44, pitchTau: 0.08, ampTau: 0.3, drive: 1.5, gain: 0.7 });
    addInto(L, b1); addInto(R, b1); addInto(L, b2, 0, 0.9); addInto(R, b2, 0, 1.1); addInto(L, b3); addInto(R, b3);
    for (const ch of [L, R]) {
      // blast front: pistol-shot crack
      const ck = white(rng, n); hp4(ck, sr, 1500); normRms(ck, 1.2);
      addInto(ch, shapeExp(ck, sr, { attack: 0.0004, tau: 0.01 }));
      addTick(ch, rng, 0, 1, 16);
      // fireball roar, brightness collapsing over a second
      addInto(ch, fireball(rng, n, sr, { fc0: 5000, fc1: 95, fcTau: 0.6, tau: 0.55, gain: 1.4, amHz: 26, amDepth: 0.3 }));
      // rising water column roar
      addInto(ch, noiseLayer(rng, n, sr, { fc0: 220, fc1: 1500, sweepT: 1.0, q: 0.8, at: 0.04, attack: 0.15, tau: 0.6, gain: 0.8 }));
      // long reverberant rumble tail
      addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 320, fc1: 90, sweepT: 1.2, expSweep: true, q: 0.7, at: 0.1, attack: 0.06, tau: 0.95, gain: 0.7, pinkSrc: true }));
      // fire crackle
      addCrackle(ch, rng, sr, { t0: 0.02, t1: 2.7, rate: (t) => 1000 * Math.exp(-t / 0.7) + 60, maxRate: 1100, fLo: 900, fHi: 7000, tauLo: 0.0003, tauHi: 0.003, amp: (t) => 0.7 * Math.exp(-t / 0.9), skew: 2.6 });
    }
    // falling debris: heavy chunks thudding into the water, then spray
    for (let i = 0; i < 46; i++) {
      const u = rng.next();
      const t = 0.5 - 0.8 * Math.log(1 - u * (1 - Math.exp(-2.6 / 0.8)));
      const f = 70 + 200 * rng.next();
      const a = 0.55 * Math.exp(-(t - 0.5) / 1.2) * (0.3 + 0.7 * rng.next());
      const p = rng.bi();
      addPing(L, t * sr, f, 0.03 + 0.08 * rng.next(), a * (1 - 0.5 * p), sr, rng.next() * TAU);
      addPing(R, t * sr, f, 0.03 + 0.08 * rng.next(), a * (1 + 0.5 * p), sr, rng.next() * TAU);
      addTick(L, rng, t * sr, a * 0.3, 8); addTick(R, rng, t * sr, a * 0.3, 8);
    }
    addDroplets([L, R], rng, sr, { t0: 0.45, t1: 3.1, count: 430, densityTau: 1.0, fLo: 300, fHi: 4600, tauLo: 0.005, tauHi: 0.03, amp: 0.13 });
    return finish(sr, [L, R], { tail: 0.2 });
  },
};

export const HIT_SFX = {
  wall_scrape, wall_hit_soft, wall_hit_hard, boat_crunch, aegis_smash,
  break_wood, break_shatter, explosion_small, explosion_big,
} satisfies Record<string, SfxRecipe>;
