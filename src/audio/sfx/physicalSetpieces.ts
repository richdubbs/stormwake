/**
 * Physical SFX, part 4: the set-pieces. Rail bridge shriek + collapse, the hanging barge's creak and
 * plunge, floodgate hydraulics. Mostly layered metal (inharmonic partial banks, struck modal clangs,
 * stick-slip screech) over deep water booms, long washes and droplet cascades.
 */
import { Rng, addInto, smoothstep, softClip, TAU } from '../dsp';
import type { SfxRecipe } from './types';
import {
  CHAOS_RATIOS, PLATE_RATIOS, addBubble, addCrackle, addPingStereo, addDroplets, addPing, addTick, bump, burst, finish,
  modalRing, noiseLayer, normRms, nSamples, panInto, slowNoise, subBoom, sweepFilter, tsin, white,
} from './physicalHelpers';
import { thump } from './physicalImpacts';

/**
 * One struck metal object: ping bank whose high modes die faster (tau_j = tau0 / (1 + 0.9 j)), each mode
 * at its own stereo position, plus a noisy click that excites everything. Truncated at 4.5 time
 * constants (-39 dB) with a short fade, which keeps the cost of long ring-outs bounded.
 */
function clang(L: Float32Array, R: Float32Array, rng: Rng, sr: number, at: number, base: number, amp: number, tauScale = 1, ratios: number[] = PLATE_RATIOS, modes = 8, bright = 0.3): void {
  const t0 = at * sr;
  for (let j = 0; j < modes; j++) {
    const r = ratios[j % ratios.length]! * (1 + (rng.next() - 0.5) * 0.02);
    const tau = (0.4 * tauScale) / (1 + 0.9 * j);
    const a = amp * Math.pow(0.8, j) * (0.6 + 0.8 * rng.next());
    addPingStereo(L, R, t0, base * r, tau, a, sr, rng.next() * TAU, rng.bi() * 0.7, 4.5);
  }
  // bright steel \"clack\": short high pings (1.6-6.5 kHz) riding on the strike
  for (let j = 0; j < 5 && bright > 0; j++) {
    addPingStereo(L, R, t0, 1600 * Math.pow(4, rng.next()), 0.003 + 0.011 * rng.next(), amp * bright * (0.5 + rng.next()), sr, rng.next() * TAU, rng.bi() * 0.7, 5);
  }
  // the transient: noisy click that excites everything
  addTick(L, rng, t0, amp * 1.1, 24);
  addTick(R, rng, t0, amp * 1.1, 24);
}

/* ------------------------------------------------------------------------------------------------
 * bridge_shriek: deafening rising metallic scream, rivets popping, then failure.
 * ---------------------------------------------------------------------------------------------- */
const bridge_shriek: SfxRecipe = {
  seconds: 3.6,
  render(sr) {
    const n = nSamples(sr, 3.6);
    const rng = new Rng(0x1e31);
    const out = new Float32Array(n);
    // pitch glide factor: x1 -> x3.1 over the first 2.9 s, then the structure lets go
    const P = (t: number): number => 1 + 2.1 * smoothstep(0.05, 2.9, t);
    const swell = (t: number): number => {
      const up = smoothstep(0.02, 2.5, t);
      return t < 2.9 ? up : up * Math.exp(-(t - 2.9) / 0.35);
    };
    const Pa = new Float32Array(n), Sa = new Float32Array(n);
    for (let i = 0; i < n; i++) { Pa[i] = P(i / sr); Sa[i] = swell(i / sr); }

    // A. inharmonic metal partials gliding up together, each shimmering with its own slow stick-slip AM
    const tone = new Float32Array(n);
    const ratios = CHAOS_RATIOS.slice(0, 9);
    const B = 32; // amplitude modulators are generated at sr/32 and interpolated across each block
    const nb = Math.ceil(n / B) + 2;
    const mods = ratios.map((_, j) => slowNoise(rng, nb, sr / B, 9 + 2.5 * j, false));
    const phase = ratios.map(() => rng.next());
    const pAmp = ratios.map((_, j) => (j === 0 ? 0.4 : Math.pow(0.78, j)));
    const amp0 = new Float64Array(ratios.length), damp = new Float64Array(ratios.length);
    for (let b = 0; b * B < n; b++) {
      for (let j = 0; j < ratios.length; j++) {
        const m0 = 0.65 + 0.4 * mods[j]![b]!, m1 = 0.65 + 0.4 * mods[j]![b + 1]!;
        amp0[j] = (m0 > 0 ? m0 : 0) * pAmp[j]!;
        damp[j] = ((m1 > 0 ? m1 : 0) * pAmp[j]! - amp0[j]!) / B;
      }
      const e = Math.min(n, (b + 1) * B);
      for (let i = b * B, k = 0; i < e; i++, k++) {
        const base = 190 * Pa[i]! / sr;
        let s = 0;
        for (let j = 0; j < ratios.length; j++) {
          const ph = phase[j]! + base * ratios[j]!;
          phase[j] = ph - Math.floor(ph);
          s += (amp0[j]! + damp[j]! * k) * tsin(ph);
        }
        tone[i] = s;
      }
    }
    normRms(tone, 1);
    // B. the piercing squeal: a bowed-steel whistle (sine + inharmonic overtones) climbing with the load,
    //    plus narrow noise bands (friction hiss) following it, all chopped by stick-slip
    const chop = slowNoise(rng, n, sr, 17, false);
    const squeal = new Float32Array(n);
    {
      let p1 = 0, p2 = 0, p3 = 0;
      for (let i = 0; i < n; i++) {
        const f = (880 * Pa[i]! * (1 + 0.006 * chop[i]!)) / sr;
        p1 += f; p2 += 2.31 * f; p3 += 3.17 * f;
        p1 -= Math.floor(p1); p2 -= Math.floor(p2); p3 -= Math.floor(p3);
        squeal[i] = tsin(p1) + 0.42 * tsin(p2) + 0.24 * tsin(p3);
      }
    }
    normRms(squeal, 1.5);
    const screech = sweepFilter(white(rng, n), sr, 'bp', (t) => 900 * P(t), 26);
    const screech2 = sweepFilter(white(rng, n), sr, 'bp', (t) => 2060 * P(t), 32);
    const screech3 = sweepFilter(white(rng, n), sr, 'bp', (t) => 1330 * P(t) * (1 + 0.01 * Math.sin(t * 60)), 22);
    normRms(screech, 0.7); normRms(screech2, 0.5); normRms(screech3, 0.45);
    // C. groan: distorted low sine glide through a moving formant
    const groanSrc = new Float32Array(n);
    {
      let ph = 0;
      for (let i = 0; i < n; i++) { ph += (62 * Pa[i]! * (1 + 0.02 * chop[i]!)) / sr; groanSrc[i] = softClip(4.5 * tsin(ph)); }
    }
    const groan = sweepFilter(groanSrc, sr, 'bp', (t) => 320 * P(t) * 1.4, 2.5);
    normRms(groan, 0.9);
    for (let i = 0; i < n; i++) {
      const sw = Sa[i]!;
      const am = Math.max(0.15, 0.7 + 0.45 * chop[i]!);
      out[i] = sw * (tone[i]! * 0.4 + (squeal[i]! + screech[i]! + screech2[i]! + screech3[i]!) * am + groan[i]! * 0.7 * (0.5 + 0.5 * sw));
    }
    for (let i = 0; i < n; i++) out[i] = softClip(out[i]! * 0.9) * 1.1; // deafening grit

    // D. rivets popping and plates ticking: sparse, loud, bright, increasingly frequent as tension builds
    const rivetT: number[] = [];
    let t = 0.28;
    while (t < 3.35) { rivetT.push(t); t += (1 / (1.4 + 9 * smoothstep(0.3, 3.0, t))) * (0.4 + 1.2 * rng.next()); }
    for (const rt of rivetT) {
      const a = 0.55 + 0.6 * rng.next();
      addTick(out, rng, rt * sr, a * 1.1, 8);
      const f = 2600 + 3900 * rng.next();
      addPing(out, rt * sr, f, 0.002 + 0.005 * rng.next(), a, sr, rng.next() * TAU);
      addPing(out, rt * sr, f * 2.76, 0.003, a * 0.4, sr, rng.next() * TAU);
      addPing(out, rt * sr, 820 + 1100 * rng.next(), 0.03, a * 0.35, sr, rng.next() * TAU); // metallic tink
      if (rng.next() < 0.35) addPing(out, rt * sr, 105 + 90 * rng.next(), 0.05 + 0.04 * rng.next(), a * 0.8, sr, rng.next() * TAU); // tonk
    }
    // E. failure: cable snap twang + descending scream + big ring-down
    const R2 = new Float32Array(n);
    for (const [ft, base, a] of [[2.88, 150, 0.9], [3.02, 235, 0.6], [3.2, 96, 0.5]] as const) clang(out, R2, rng, sr, ft, base, a, 1.6, CHAOS_RATIOS, 7);
    addInto(out, noiseLayer(rng, n, sr, { fc0: 2700, fc1: 380, sweepT: 0.55, q: 7, at: 2.9, attack: 0.015, tau: 0.3, gain: 0.7 }));
    addBubble(out, 2.9 * sr, 1250, -0.4, 0.18, 0.5, sr);
    return finish(sr, [out], { tail: 0.12 });
  },
};

/* ------------------------------------------------------------------------------------------------
 * bridge_collapse: steel crash -> splashdown boom -> long water wash (stereo, 6 s)
 * ---------------------------------------------------------------------------------------------- */
const bridge_collapse: SfxRecipe = {
  seconds: 6,
  render(sr) {
    const n = nSamples(sr, 6);
    const rng = new Rng(0x2f42);
    const L = new Float32Array(n), R = new Float32Array(n);
    const TS = 1.32; // splashdown instant

    // 1. steel failure: a train of clangs, girders of different sizes, rising in violence toward the fall
    const clangs: [number, number, number][] = [
      [0.0, 210, 0.7], [0.11, 340, 0.55], [0.27, 150, 0.8], [0.4, 460, 0.5], [0.52, 260, 0.75], [0.68, 120, 0.9], [0.83, 380, 0.5],
      [0.97, 180, 0.8], [1.08, 90, 1.0], [1.16, 290, 0.7], [1.24, 140, 0.9], [1.30, 70, 1.0],
    ];
    for (const [t, base, a] of clangs) clang(L, R, rng, sr, t, base, a * 0.5, 1.0 + 0.45 * (base < 160 ? 1 : 0), PLATE_RATIOS, 8, 0.9);
    // tearing steel: swept resonant screech + dense grinding crackle
    for (const ch of [L, R]) {
      addInto(ch, noiseLayer(rng, n, sr, { fc0: 2400, fc1: 600, sweepT: 1.2, q: 4, at: 0.0, attack: 0.05, hold: 0.9, tau: 0.12, gain: 0.8 }));
      addCrackle(ch, rng, sr, { t0: 0.0, t1: 1.6, rate: (t) => 260 + 160 * smoothstep(0.2, 1.3, t), maxRate: 450, fLo: 700, fHi: 6500, tauLo: 0.0005, tauHi: 0.004, amp: (t) => (t < 1.35 ? 1.0 : 1.0 * Math.exp(-(t - 1.35) / 0.2)), skew: 2.2 });
      // snapping cables: pitch-falling twangs
    }
    for (let i = 0; i < 7; i++) {
      const t = 0.08 + 1.2 * rng.next();
      const f = 700 + 1500 * rng.next();
      addBubble(L, t * sr, f, -0.35, 0.05 + 0.1 * rng.next(), 0.4, sr);
      addBubble(R, t * sr, f * 1.02, -0.35, 0.05 + 0.1 * rng.next(), 0.4, sr);
    }
    // a groaning pitch-fall of the deck twisting
    const groan = noiseLayer(rng, n, sr, { fc0: 900, fc1: 240, sweepT: 1.1, q: 14, at: 0.0, attack: 0.1, hold: 0.7, tau: 0.15, gain: 0.5 });
    panInto(L, R, groan, sr, (t) => -0.5 + 0.9 * smoothstep(0, 1.3, t));

    // 2. splashdown: colossal boom, thick body, the 35 m wall of water thrown up
    const boom = subBoom(n, sr, { f0: 60, f1: 24, pitchTau: 0.4, ampTau: 1.7, drive: 1.3, at: TS, attack: 0.006, gain: 1.4 });
    const boom2 = subBoom(n, sr, { f0: 94, f1: 42, pitchTau: 0.09, ampTau: 0.4, drive: 1.5, at: TS, gain: 0.9 });
    addInto(L, boom); addInto(R, boom); addInto(L, boom2); addInto(R, boom2);
    for (const ch of [L, R]) {
      addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 900, fc1: 100, sweepT: 0.3, expSweep: true, q: 0.75, at: TS, attack: 0.004, tau: 0.5, gain: 1.5, pinkSrc: true }));
      addInto(ch, burst(rng, n, sr, { hp: 1200, at: TS, attack: 0.0004, tau: 0.012, gain: 1.0 }));
      addTick(ch, rng, TS * sr, 1.2, 16);
      // the water wall: broad spray roar that swells then drains
      addInto(ch, noiseLayer(rng, n, sr, { fc0: 2800, fc1: 450, sweepT: 1.6, q: 0.8, at: TS + 0.02, attack: 0.07, hold: 0.25, tau: 0.85, gain: 1.15 }));
      // heavy wash: surging low-mid river noise with slow undulation
      const wash = noiseLayer(rng, n, sr, { mode: 'lp', fc0: 900, fc1: 230, sweepT: 1.8, expSweep: true, q: 0.7, at: TS + 0.15, attack: 0.4, hold: 0.9, tau: 1.5, gain: 1.0, pinkSrc: true });
      const und = slowNoise(rng, n, sr, 0.9, false);
      for (let i = 0; i < n; i++) wash[i]! *= Math.max(0.25, 1 + 0.3 * und[i]!);
      addInto(ch, wash);
      addInto(ch, burst(rng, n, sr, { hp: 3000, at: TS + 0.1, attack: 0.2, hold: 0.5, tau: 1.35, gain: 0.3 }));
    }
    // 3. falling water + debris after the splash
    addDroplets([L, R], rng, sr, { t0: TS + 0.08, t1: 5.9, count: 520, densityTau: 1.5, fLo: 280, fHi: 5200, tauLo: 0.005, tauHi: 0.024, amp: 0.14 });
    for (let i = 0; i < 24; i++) { // heavy debris plunking in
      const t = TS + 0.2 - 1.2 * Math.log(1 - rng.next() * (1 - Math.exp(-3.6 / 1.2)));
      const f = 60 + 160 * rng.next(), a = 0.5 * Math.exp(-(t - TS) / 1.6);
      const p = rng.bi();
      addPing(L, t * sr, f, 0.04 + 0.1 * rng.next(), a * (1 - 0.5 * p), sr, rng.next() * TAU);
      addPing(R, t * sr, f, 0.04 + 0.1 * rng.next(), a * (1 + 0.5 * p), sr, rng.next() * TAU);
    }
    // a late metallic settling groan from the half-submerged truss
    clang(L, R, rng, sr, 2.7, 105, 0.22, 1.8, CHAOS_RATIOS, 6);
    clang(L, R, rng, sr, 3.9, 80, 0.15, 1.8, CHAOS_RATIOS, 6);
    return finish(sr, [L, R], { tail: 0.5 });
  },
};

/* ------------------------------------------------------------------------------------------------
 * barge_impact: heavy hull plunge + boom + wash (stereo, 4 s)
 * ---------------------------------------------------------------------------------------------- */
const barge_impact: SfxRecipe = {
  seconds: 4,
  render(sr) {
    const n = nSamples(sr, 4);
    const rng = new Rng(0x3a53);
    const L = new Float32Array(n), R = new Float32Array(n);
    // hull "bong": big steel box, low modes, long ring
    clang(L, R, rng, sr, 0.0, 66, 0.75, 2.8, [1, 1.41, 2.2, 3.3, 4.7, 6.1], 6);
    clang(L, R, rng, sr, 0.015, 225, 0.5, 1.4, PLATE_RATIOS, 7);
    const T = 0.1;
    const boom = subBoom(n, sr, { f0: 56, f1: 26, pitchTau: 0.3, ampTau: 1.2, drive: 1.3, at: T, attack: 0.006, gain: 1.3 });
    const boom2 = subBoom(n, sr, { f0: 88, f1: 40, pitchTau: 0.08, ampTau: 0.35, drive: 1.5, at: T, gain: 0.8 });
    addInto(L, boom); addInto(R, boom); addInto(L, boom2); addInto(R, boom2);
    for (const ch of [L, R]) {
      addInto(ch, noiseLayer(rng, n, sr, { mode: 'lp', fc0: 800, fc1: 110, sweepT: 0.3, expSweep: true, q: 0.75, at: T, attack: 0.004, tau: 0.45, gain: 1.3, pinkSrc: true }));
      addInto(ch, burst(rng, n, sr, { hp: 1400, at: T, attack: 0.0005, tau: 0.01, gain: 0.8 }));
      // crown + wash
      addInto(ch, noiseLayer(rng, n, sr, { fc0: 2400, fc1: 420, sweepT: 1.3, q: 0.8, at: T + 0.02, attack: 0.05, hold: 0.2, tau: 0.6, gain: 1.0 }));
      const wash = noiseLayer(rng, n, sr, { mode: 'lp', fc0: 850, fc1: 200, sweepT: 1.5, expSweep: true, q: 0.7, at: T + 0.3, attack: 0.3, hold: 0.5, tau: 1.15, gain: 0.85, pinkSrc: true });
      const und = slowNoise(rng, n, sr, 1.0, false);
      for (let i = 0; i < n; i++) wash[i]! *= Math.max(0.3, 1 + 0.28 * und[i]!);
      addInto(ch, wash);
      addInto(ch, burst(rng, n, sr, { hp: 3200, at: T + 0.1, attack: 0.12, hold: 0.3, tau: 1.0, gain: 0.3 }));
    }
    addDroplets([L, R], rng, sr, { t0: T + 0.05, t1: 3.7, count: 360, densityTau: 1.0, fLo: 300, fHi: 4800, tauLo: 0.005, tauHi: 0.024, amp: 0.14 });
    // the hull sinking: gurgling air bubbles and a couple of creaks, fading out
    for (let i = 0; i < 40; i++) {
      const t = 0.5 + 3.1 * Math.pow(rng.next(), 1.2);
      const a = 0.3 * Math.exp(-(t - 0.5) / 1.5);
      const f = 110 + 420 * rng.next();
      const p = rng.bi();
      addBubble(L, t * sr, f, 0.8, 0.04 + 0.1 * rng.next(), a * (1 - 0.5 * p), sr);
      addBubble(R, t * sr, f, 0.8, 0.04 + 0.1 * rng.next(), a * (1 + 0.5 * p), sr);
    }
    for (const [ct, f0, f1] of [[0.9, 620, 310], [1.8, 480, 250], [2.7, 360, 190]] as const) {
      const cr = noiseLayer(rng, n, sr, { fc0: f0, fc1: f1, sweepT: 0.4, q: 18, at: ct, attack: 0.06, hold: 0.1, tau: 0.12, gain: 0.2 });
      panInto(L, R, cr, sr, rng.bi() * 0.6);
    }
    return finish(sr, [L, R], { tail: 0.4 });
  },
};

/* ------------------------------------------------------------------------------------------------
 * barge_creak: the loaded barge straining on its cable overhead (mono, 2.2 s). Two slow heaves, each
 * a stick-slip creak (a train of slips ringing timber and steel) over a low hull groan, plus two
 * frayed strands ticking. Kept below the Lap-2 sounds in weight: no sub boom, little top end.
 * ---------------------------------------------------------------------------------------------- */
const barge_creak: SfxRecipe = {
  seconds: 2.2,
  render(sr) {
    const n = nSamples(sr, 2.2);
    const rng = new Rng(0x6d17);
    const heave = (t: number): number => bump(t, 0.55, 0.95) + 0.75 * bump(t, 1.52, 1.15);

    // A. stick-slip: slips come faster as each heave loads the cable, with uneven spacing
    const slips = new Float32Array(n);
    let phase = 0.9;
    for (let i = 0; i < n; i++) {
      const h = heave(i / sr);
      phase += (14 + 38 * h) / sr;
      if (phase >= 1) {
        phase -= 1 + 0.35 * (rng.next() - 0.5);
        slips[i] = h * (0.55 + 0.45 * rng.next());
      }
    }
    const creak = modalRing(slips, sr, [
      { f: 236, tau: 0.022, amp: 0.9 }, { f: 389, tau: 0.018, amp: 1 }, { f: 612, tau: 0.012, amp: 0.7 },
      { f: 941, tau: 0.008, amp: 0.45 }, { f: 1490, tau: 0.005, amp: 0.2 },
    ]);
    normRms(creak, 1);

    // B. hull groan: a slow, rough low tone bending through a moving formant
    const src = new Float32Array(n);
    const wander = slowNoise(rng, n, sr, 6, false);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (64 + 13 * bump(t, 0.7, 1.3) - 9 * smoothstep(1.2, 2.1, t) + 1.5 * wander[i]!) / sr;
      src[i] = softClip(3.5 * tsin(ph));
    }
    const groan = sweepFilter(src, sr, 'bp', (t) => 250 + 150 * heave(t), 3.2);
    normRms(groan, 1);

    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = creak[i]! * 0.75 + groan[i]! * 0.65 * heave(i / sr);

    // C. frayed strands parting
    for (const [at, f] of [[0.36, 2350], [1.41, 1900]] as const) {
      addTick(out, rng, at * sr, 1.1, 10);
      addPing(out, at * sr, f, 0.012, 0.8, sr, rng.next() * TAU);
    }
    return finish(sr, [out], { tail: 0.15 });
  },
};

/* ------------------------------------------------------------------------------------------------
 * Floodgates: hydraulic rumble + whine + steel clanks
 * ---------------------------------------------------------------------------------------------- */
function gate(open: boolean): SfxRecipe {
  return {
    seconds: 1.2,
    render(sr) {
      const n = nSamples(sr, 1.2);
      const rng = new Rng(open ? 0x4b64 : 0x5c75);
      const L = new Float32Array(n), R = new Float32Array(n); // scratch pair so clang() can be reused; summed to mono at the end
      const t0 = open ? 0.13 : 0.06, t1 = open ? 1.03 : 0.95; // motion span
      const motA = new Float32Array(n);
      for (let i = 0; i < n; i++) { const t = i / sr; motA[i] = smoothstep(t0, t0 + 0.12, t) * (1 - smoothstep(t1 - 0.1, t1, t)); }
      const out = new Float32Array(n);
      // hydraulic rumble (pink, low) + oily mid hiss
      const rum = noiseLayer(rng, n, sr, { mode: 'lp', fc0: open ? 150 : 190, fc1: open ? 110 : 90, sweepT: 1.0, q: 0.8, tau: 1000, gain: open ? 0.45 : 0.5, pinkSrc: true });
      const rm = slowNoise(rng, n, sr, 11, false);
      for (let i = 0; i < n; i++) rum[i]! *= motA[i]! * Math.max(0.2, 1 + 0.35 * rm[i]!);
      addInto(out, rum);
      const hiss = noiseLayer(rng, n, sr, { fc0: 900, fc1: 1500, sweepT: 1, q: 0.8, tau: 1000, gain: 0.3 });
      for (let i = 0; i < n; i++) hiss[i]! *= motA[i]!;
      addInto(out, hiss);
      // servo whine: gliding harmonic stack with motor ripple
      const f0 = open ? 118 : 300, f1 = open ? 300 : 120;
      const ph = [0, 0, 0, 0];
      const HARM = [1, 0.55, 0.3025, 0.166];
      const ripple = slowNoise(rng, n, sr, 24, false);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
        const f = f0 + (f1 - f0) * u * (2 - u) + 3 * ripple[i]!;
        let s = 0;
        for (let h = 0; h < 4; h++) { ph[h]! += (f * (h + 1) * (h === 2 ? 1.01 : 1)) / sr; s += tsin(ph[h]!) * HARM[h]!; }
        out[i]! += (open ? 0.2 : 0.13) * s * motA[i]! * (0.7 + 0.3 * (0.5 + 0.5 * tsin(t * 21)));
      }
      // steel clanks
      if (open) {
        clang(L, R, rng, sr, 0.0, 520, 3.4, 0.55, PLATE_RATIOS, 8, 0.7); // latch release
        clang(L, R, rng, sr, 0.075, 880, 1.4, 0.4, PLATE_RATIOS, 6, 0.6);
        clang(L, R, rng, sr, t1 + 0.01, 190, 2.0, 0.8, CHAOS_RATIOS, 8, 0.5); // stop
        addInto(out, thump(n, sr, rng, { at: t1 + 0.01, f0: 92, f1: 56, pitchTau: 0.04, ampTau: 0.12, drive: 1.2, subGain: 0.7, bodyFc0: 600, bodyFc1: 160, bodyTau: 0.06, bodyGain: 0.5 }));
      } else {
        clang(L, R, rng, sr, 0.0, 700, 1.6, 0.4, PLATE_RATIOS, 6, 0.6); // release
        clang(L, R, rng, sr, t1 + 0.012, 150, 3.0, 1.0, CHAOS_RATIOS, 9, 0.6); // the slam
        clang(L, R, rng, sr, t1 + 0.014, 430, 2.4, 0.6, PLATE_RATIOS, 8, 0.8);
        addInto(out, thump(n, sr, rng, { at: t1 + 0.012, f0: 78, f1: 38, pitchTau: 0.06, ampTau: 0.2, drive: 1.5, subGain: 1.2, bodyFc0: 900, bodyFc1: 140, bodyTau: 0.1, bodyGain: 0.9, crackGain: 0.5, crackHz: 1600 }));
      }
      for (let i = 0; i < n; i++) out[i]! += 0.5 * (L[i]! + R[i]!);
      return finish(sr, [out], { tail: 0.04 });
    },
  };
}

export const SETPIECE_SFX = {
  bridge_shriek, bridge_collapse, barge_impact, barge_creak, gate_open: gate(true), gate_close: gate(false),
} satisfies Record<string, SfxRecipe>;
