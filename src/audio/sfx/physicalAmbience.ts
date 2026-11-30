/**
 * Physical SFX, part 3: thunder, the four ambience loops and the tunnel impulse response.
 *
 * Loops are built *circularly* (events wrap around the end, filters are warmed up on the last 0.5 s,
 * modulators are periodic) rather than crossfaded, so the loop point is statistically identical to
 * any other point: no level dip, no seam, no audible period besides the loop length itself.
 */
import { Rng, addInto, softClip, TAU } from '../dsp';
import type { SfxRecipe } from './types';
import {
  addBubble, addCrackle, addPing, addTick, biq, biqCirc, bump, burst, finish, hp4, hp4Circ, lp4Circ, noiseLayer, normRms, nSamples,
  pink, pinkCirc, rollingEcho, slowNoise, subBoom, sweepFilter, white,
} from './physicalHelpers';

/* Thunder ---------------------------------------------------------------------------------------- */

interface RumbleOpts {
  attack: number; baseTau: number; fc0: number; fc1: number; fcT: number;
  rolls: number; rollFrom: number; rollTo: number; rollAmp: number;
  at?: number; gain: number;
}
/** Low-passed rumble whose amplitude "rolls": a decaying base times (1 + a few random swells). */
function rumble(rng: Rng, n: number, sr: number, o: RumbleOpts): Float32Array {
  const src = pink(rng, n);
  const fc = (t: number): number => o.fc1 + (o.fc0 - o.fc1) * Math.exp(-t / o.fcT);
  const x = sweepFilter(sweepFilter(src, sr, 'lp', fc, 0.75), sr, 'lp', fc, 0.75);
  hp4(x, sr, 26); // thunder's weight is 30-250 Hz; anything below ~25 Hz is inaudible headroom waste
  normRms(x, o.gain);
  const centres: number[] = [], widths: number[] = [], amps: number[] = [];
  for (let i = 0; i < o.rolls; i++) {
    centres.push(o.rollFrom + (o.rollTo - o.rollFrom) * rng.next());
    widths.push(0.35 + 0.55 * rng.next());
    amps.push(o.rollAmp * (0.45 + 0.55 * rng.next()));
  }
  const at = o.at ?? 0;
  const na = o.attack * sr;
  const d = Math.exp(-1 / (o.baseTau * sr));
  let g = 1;
  const a0 = Math.round(at * sr);
  // swell envelope evaluated at control rate (all features are >= 0.35 s wide) and linearly interpolated
  const C = 128;
  const nc = Math.ceil(n / C) + 1;
  const sw = new Float32Array(nc);
  for (let c = 0; c < nc; c++) {
    const t = (c * C) / sr;
    let m = 1;
    for (let r = 0; r < centres.length; r++) m += amps[r]! * bump(t, centres[r]!, widths[r]!);
    sw[c] = m;
  }
  for (let i = 0; i < n; i++) {
    const k = i - a0;
    if (k < 0) { x[i] = 0; continue; }
    const rise = k < na ? 0.5 - 0.5 * Math.cos(Math.PI * k / na) : 1;
    if (k >= na) g *= d;
    const c = (i / C) | 0, f = i / C - c;
    x[i]! *= rise * g * (sw[c]! + (sw[c + 1]! - sw[c]!) * f);
  }
  return x;
}

const thunder_close: SfxRecipe = {
  seconds: 4.5,
  render(sr) {
    const N = nSamples(sr, 4.5);
    const rng = new Rng(0x1c21);
    const L = new Float32Array(N), R = new Float32Array(N);

    // shared "core": the crack and the first boom, which then bounce around the canyon as darker echoes
    const coreLen = nSamples(sr, 2.4);
    const core = new Float32Array(coreLen);
    addInto(core, burst(rng, coreLen, sr, { hp: 900, attack: 0.0003, tau: 0.011, gain: 4.2 }));
    addInto(core, burst(rng, coreLen, sr, { bp: 2600, q: 0.7, attack: 0.0003, tau: 0.045, gain: 2.0 }));
    addTick(core, rng, 0, 3.2, 14);
    addInto(core, noiseLayer(rng, coreLen, sr, { mode: 'lp', fc0: 1000, fc1: 140, sweepT: 0.22, expSweep: true, q: 0.75, at: 0.008, attack: 0.012, tau: 0.45, gain: 1.0, pinkSrc: true }));
    addInto(core, subBoom(coreLen, sr, { f0: 72, f1: 36, pitchTau: 0.12, ampTau: 0.55, drive: 1.3, at: 0.012, attack: 0.012, gain: 0.5 }));
    const [eL, eR] = rollingEcho(core, sr, { delay: 0.37, repeats: 4, feedback: 0.55, lp0: 2600, lpFall: 0.6, bleed: 0.2, dryPan: 0, dryGain: 1.0 });
    addInto(L, eL); addInto(R, eR);

    // long rolling rumble (independent per side, own swells) = the "stereo" of the roll
    for (const ch of [L, R]) {
      addInto(ch, rumble(rng, N, sr, { attack: 0.06, baseTau: 1.35, fc0: 420, fc1: 70, fcT: 1.4, rolls: 6, rollFrom: 0.3, rollTo: 2.3, rollAmp: 0.9, at: 0.02, gain: 0.8 }));
      // crack tearing: dense crackle that falls away in the first half second
      addCrackle(ch, rng, sr, { t0: 0.004, t1: 0.55, rate: (t) => 2200 * Math.exp(-t / 0.09) + 150, maxRate: 2400, fLo: 500, fHi: 5200, tauLo: 0.0003, tauHi: 0.002, amp: (t) => 1.6 * Math.exp(-t / 0.18), skew: 2.2 });
    }
    // second-generation echoes of the rumble itself (ping-pong, dark, long)
    const rm = rumble(rng, nSamples(sr, 2.2), sr, { attack: 0.1, baseTau: 0.9, fc0: 300, fc1: 80, fcT: 1.0, rolls: 3, rollFrom: 0.2, rollTo: 1.4, rollAmp: 0.8, at: 0.05, gain: 0.7 });
    const [rL, rR] = rollingEcho(rm, sr, { delay: 0.55, repeats: 3, feedback: 0.7, lp0: 420, lpFall: 0.72, bleed: 0.3, dryGain: 0 });
    addInto(L, rL); addInto(R, rR);
    return finish(sr, [L, R], { tail: 0.4 });
  },
};

const thunder_far: SfxRecipe = {
  seconds: 5.5,
  render(sr) {
    const N = nSamples(sr, 5.5);
    const rng = new Rng(0x2d22);
    const L = new Float32Array(N), R = new Float32Array(N);
    // distant: slow swell, low band, no crack; a faint tearing hint far above the rumble
    const subL = subBoom(N, sr, { f0: 46, f1: 33, pitchTau: 0.8, ampTau: 1.3, attack: 0.5, drive: 1.1, gain: 0.45 });
    const subR = subBoom(N, sr, { f0: 51, f1: 37, pitchTau: 0.8, ampTau: 1.3, attack: 0.5, drive: 1.1, gain: 0.45 });
    addInto(L, subL); addInto(R, subR);
    for (const ch of [L, R]) {
      addInto(ch, rumble(rng, N, sr, { attack: 0.5, baseTau: 1.7, fc0: 260, fc1: 58, fcT: 2.2, rolls: 7, rollFrom: 0.5, rollTo: 3.4, rollAmp: 0.95, at: 0.05, gain: 1.2 }));
      addInto(ch, noiseLayer(rng, N, sr, { fc0: 480, fc1: 230, sweepT: 1.5, q: 1.4, at: 0.1, attack: 0.5, tau: 0.8, gain: 0.12 }));
    }
    // ping-pong tail of the rumble: a long, dark, alternating wash
    const core = rumble(rng, nSamples(sr, 3.3), sr, { attack: 0.55, baseTau: 1.2, fc0: 220, fc1: 60, fcT: 1.5, rolls: 4, rollFrom: 0.5, rollTo: 2.4, rollAmp: 0.9, at: 0.05, gain: 0.9 });
    const [pL, pR] = rollingEcho(core, sr, { delay: 0.6, repeats: 4, feedback: 0.68, lp0: 300, lpFall: 0.75, bleed: 0.3, dryGain: 0 });
    addInto(L, pL); addInto(R, pR);
    return finish(sr, [L, R], { tail: 0.6 });
  },
};

/* Loops ------------------------------------------------------------------------------------------ */

/** Multiplies `x` by 1 + depth * slowNoise (periodic). */
function modulate(x: Float32Array, m: Float32Array, depth: number): Float32Array {
  for (let i = 0; i < x.length; i++) x[i]! *= Math.max(0.05, 1 + depth * m[i]!);
  return x;
}

function rainChannel(rng: Rng, n: number, sr: number): Float32Array {
  const out = new Float32Array(n);
  // 1. hiss bed (bubble/impact noise of countless tiny drops), gently breathing
  const bed = white(rng, n);
  hp4Circ(bed, sr, 1800); biqCirc(bed, 'lowpass', sr, 11500, 0.7); normRms(bed, 0.2);
  modulate(bed, slowNoise(rng, n, sr, 1.6), 0.14);
  addInto(out, bed);
  // 2. droplet ticks: dense, tiny, bright, heavy-tailed amplitude
  const secs = n / sr;
  const ticks = Math.round(secs * 1700);
  for (let i = 0; i < ticks; i++) {
    const a = 0.05 + 0.95 * Math.pow(rng.next(), 3.2);
    addPing(out, rng.next() * n, 2400 + 6600 * rng.next(), 0.00025 + 0.001 * rng.next(), a * 1.05, sr, rng.next() * TAU, true);
  }
  // 3. plops: larger drops, bubble chirps in the low kHz
  const plops = Math.round(secs * 85);
  for (let i = 0; i < plops; i++) {
    const a = 0.14 + 0.45 * Math.pow(rng.next(), 2);
    addBubble(out, rng.next() * n, 650 + 2600 * Math.pow(rng.next(), 1.3), 0.3, 0.003 + 0.008 * rng.next(), a, sr, true);
  }
  // 4. occasional fat drips off structures / leaves
  const fat = Math.round(secs * 5);
  for (let i = 0; i < fat; i++) addBubble(out, rng.next() * n, 900 + 1500 * rng.next(), 0.45, 0.012 + 0.012 * rng.next(), 0.3 + 0.25 * rng.next(), sr, true);
  // 5. patter body: band-limited rumble of rain on the surface far around
  const body = white(rng, n);
  biqCirc(body, 'bandpass', sr, 520, 0.6);
  normRms(body, 0.14);
  modulate(body, slowNoise(rng, n, sr, 2.2), 0.3);
  addInto(out, body);
  const low = pink(rng, n); lp4Circ(low, sr, 140); normRms(low, 0.04);
  addInto(out, low);
  return out;
}

const loop_rain: SfxRecipe = {
  seconds: 8,
  loop: true,
  render(sr) {
    const n = nSamples(sr, 8);
    const L = rainChannel(new Rng(0x3e31), n, sr);
    const R = rainChannel(new Rng(0x4f42), n, sr);
    // gentle limiting of the random peaks so the bed sits denser than its transients
    for (let i = 0; i < n; i++) { L[i] = softClip(L[i]! * 1.15); R[i] = softClip(R[i]! * 1.15); }
    return finish(sr, [L, R], { loop: true });
  },
};

const loop_wind: SfxRecipe = {
  seconds: 6,
  loop: true,
  render(sr) {
    const n = nSamples(sr, 6);
    const rng = new Rng(0x5a53);
    const gust = slowNoise(rng, n, sr, 0.42);
    const swirl = slowNoise(rng, n, sr, 0.7);
    const swirl2 = slowNoise(rng, n, sr, 0.9);
    const out = new Float32Array(n);
    // body of the wind: pink noise pushed through a drifting band
    const body = sweepFilter(pinkCirc(rng, n, sr), sr, 'bp', (t) => 430 * (1 + 0.5 * swirl[Math.min(n - 1, (t * sr) | 0)]!), 0.75, { circular: true });
    normRms(body, 1);
    // gust envelope: about 0.5..1.25 (+-4 dB swings, no deep lulls, so the bed always reads as wind)
    for (let i = 0; i < n; i++) body[i]! *= Math.max(0.5, 0.85 + 0.2 * gust[i]!);
    addInto(out, body);
    // buffeting low end
    const low = pinkCirc(rng, n, sr); lp4Circ(low, sr, 95); normRms(low, 0.5);
    modulate(low, gust, 0.25);
    addInto(out, low);
    // whistling through the structure: two narrow, drifting resonances that swell with the gusts
    const whistle = (f0: number, q: number, depth: number, gain: number, m: Float32Array): void => {
      const w = sweepFilter(white(rng, n), sr, 'bp', (t) => f0 * (1 + depth * m[Math.min(n - 1, (t * sr) | 0)]!), q, { circular: true });
      normRms(w, gain);
      for (let i = 0; i < n; i++) { const g = Math.max(0.1, 0.6 + 0.4 * gust[i]!); w[i]! *= g * g; }
      addInto(out, w);
    };
    whistle(740, 14, 0.3, 0.26, swirl2);
    whistle(1180, 18, 0.25, 0.13, swirl);
    // air hiss
    const air = white(rng, n); hp4Circ(air, sr, 3200); biqCirc(air, 'lowpass', sr, 9000, 0.7); normRms(air, 0.09);
    modulate(air, gust, 0.3);
    addInto(out, air);
    return finish(sr, [out], { loop: true });
  },
};

const loop_waterfall: SfxRecipe = {
  seconds: 7,
  loop: true,
  render(sr) {
    const n = nSamples(sr, 7);
    const rng = new Rng(0x6b64);
    const out = new Float32Array(n);
    // low-mid roar
    const roar = pinkCirc(rng, n, sr); hp4Circ(roar, sr, 65); lp4Circ(roar, sr, 850); normRms(roar, 1.0);
    modulate(roar, slowNoise(rng, n, sr, 0.8), 0.16);
    addInto(out, roar);
    // turbulent churn in the mids, with fast random AM (white-water roughness)
    const sw = slowNoise(rng, n, sr, 0.6);
    const churn = sweepFilter(white(rng, n), sr, 'bp', (t) => 950 * (1 + 0.35 * sw[Math.min(n - 1, (t * sr) | 0)]!), 0.8, { circular: true });
    normRms(churn, 0.75);
    modulate(churn, slowNoise(rng, n, sr, 9), 0.3);
    addInto(out, churn);
    // broadband hiss of the spray
    const hiss = white(rng, n); hp4Circ(hiss, sr, 1800); biqCirc(hiss, 'lowpass', sr, 15000, 0.7); normRms(hiss, 0.42);
    modulate(hiss, slowNoise(rng, n, sr, 1.3), 0.2);
    addInto(out, hiss);
    // chest rumble of the plunge pool
    const sub = pinkCirc(rng, n, sr); lp4Circ(sub, sr, 60); normRms(sub, 0.55);
    modulate(sub, slowNoise(rng, n, sr, 0.5), 0.25);
    addInto(out, sub);
    // falling water masses thudding into the pool
    const secs = n / sr;
    for (let i = 0; i < Math.round(secs * 9); i++) {
      addPing(out, rng.next() * n, 42 + 80 * rng.next(), 0.05 + 0.1 * rng.next(), 0.5 * Math.pow(rng.next(), 2) + 0.05, sr, rng.next() * TAU, true);
    }
    return finish(sr, [out], { loop: true });
  },
};

const loop_drips: SfxRecipe = {
  seconds: 6,
  loop: true,
  render(sr) {
    const n = nSamples(sr, 6);
    const rng = new Rng(0x7c75);
    const dry = new Float32Array(n);
    const L = new Float32Array(n), R = new Float32Array(n);
    // drips: bubble plink + bright tick + a high "glass" partial. Kept off the loop seam so the wrap is a calm bed.
    const times: number[] = [];
    let t = 0.5;
    while (t < 4.7) { times.push(t); t += 0.38 + 0.85 * rng.next(); }
    const envPts: { t: number; a: number }[] = [];
    const pans: number[] = [];
    for (const tt of times) {
      const f = 850 + 1700 * rng.next();
      const a = 0.55 + 0.45 * rng.next();
      addBubble(dry, tt * sr, f, 0.6, 0.012 + 0.018 * rng.next(), a, sr);
      addPing(dry, tt * sr, f * 2.35, 0.005, a * 0.3, sr, rng.next() * TAU);
      addTick(dry, rng, tt * sr, a * 0.4, 6);
      envPts.push({ t: tt, a });
      pans.push(rng.bi() * 0.6);
    }
    // per-drip: pan + discrete tunnel echoes (alternating sides, darker each time)
    for (let k = 0; k < times.length; k++) {
      const tt = times[k]!;
      const one = new Float32Array(Math.round(0.25 * sr));
      const s0 = Math.round(tt * sr);
      for (let i = 0; i < one.length; i++) one[i] = dry[s0 + i]!;
      const [el, er] = rollingEcho(one, sr, { delay: 0.112 + 0.02 * rng.next(), repeats: 3, feedback: 0.52, lp0: 3800, lpFall: 0.62, bleed: 0.25, dryPan: pans[k]!, jitter: 0.01, rng });
      for (let i = 0; i < el.length; i++) { const j = (s0 + i) % n; L[j]! += el[i]!; R[j]! += er[i]!; }
    }
    // diffuse tunnel reverb: independent noise whose level follows the drips' decaying energy. The energy
    // arrives with a pre-delay and a soft 30 ms build-up (never a hard-edged noise burst) and decays
    // 0.36 s per e-fold, summed circularly so the last drips' tails wrap onto the start.
    const env = new Float32Array(n);
    const att = Math.round(0.03 * sr), pre = Math.round(0.012 * sr);
    const len = Math.round(2.0 * sr);
    for (const p of envPts) {
      const i0 = Math.round(p.t * sr) + pre;
      for (let i = 0; i < len; i++) {
        const j = (i0 + i) % n;
        const rise = i < att ? 0.5 - 0.5 * Math.cos(Math.PI * i / att) : 1;
        env[j]! += p.a * 0.034 * rise * Math.exp(-i / (0.36 * sr));
      }
    }
    for (const ch of [L, R]) {
      const wn = white(rng, n); biqCirc(wn, 'lowpass', sr, 2600, 0.7); hp4Circ(wn, sr, 220); normRms(wn, 1);
      for (let i = 0; i < n; i++) ch[i]! += wn[i]! * env[i]!;
      // faint room tone (distant dripping/ventilation) so the gaps are never dead
      const rt = pinkCirc(rng, n, sr); lp4Circ(rt, sr, 420); normRms(rt, 0.012);
      addInto(ch, rt);
    }
    return finish(sr, [L, R], { loop: true });
  },
};

/* Tunnel impulse response ------------------------------------------------------------------------ */

/**
 * Concrete intake tunnel IR, stereo, 2.8 s. Structure: pre-delay, sparse early reflections and two
 * flutter echoes (left/right use different delays), then a dense decorrelated noise tail split in
 * four bands whose RT60 shrinks with frequency (low 3.0 s, mid 2.8 s, upper-mid 2.35 s, air 1.5 s;
 * broadband Schroeder T30 = 2.23 s, T60 = 2.32 s), faded to exact digital silence over the last 0.3 s.
 *
 * SCALING (documented, not peak-normalised): the IR is scaled so that sum(h_ch^2) = 1 for each
 * channel (energy normalisation). Convolving unit-RMS white noise therefore yields unit-RMS output
 * per channel (0 dB gain; measured -0.0/-0.04 dB, low-heavy noise +1.5 dB). Use the ConvolverNode with
 * `normalize = false` so this scaling is kept and the wet gain alone sets the reverb level (with the
 * default `normalize = true` the browser re-scales by its own length-dependent calibration, about -7 dB
 * for a 2.8 s IR). Peak ends up around 0.02-0.03, not 0.85; do not peak-normalise this buffer.
 */
function tunnelIr(sr: number, seconds: number): [Float32Array, Float32Array] {
  const n = nSamples(sr, seconds);
  const rng = new Rng(0x8d86);
  const out: Float32Array[] = [];
  const rt60 = [3.0, 2.8, 2.35, 1.5];
  const split = [220, 1400, 5200];
  for (let ch = 0; ch < 2; ch++) {
    const h = new Float32Array(n);
    // noise split into 4 complementary bands via cascaded one-way low-passes (perfect reconstruction)
    const w = white(rng, n);
    const l1 = w.slice(), l2 = w.slice(), l3 = w.slice();
    biq(l1, 'lowpass', sr, split[0]!, 0.7071);
    biq(l2, 'lowpass', sr, split[1]!, 0.7071);
    biq(l3, 'lowpass', sr, split[2]!, 0.7071);
    // complementary split, done in place from the top band down: w <- w - l3, l3 <- l3 - l2, l2 <- l2 - l1
    for (let i = 0; i < n; i++) { w[i] = w[i]! - l3[i]!; l3[i] = l3[i]! - l2[i]!; l2[i] = l2[i]! - l1[i]!; }
    const bands = [l1, l2, l3, w];
    const gains = [0.8, 0.92, 1.0, 1.0]; // energy density (gain^2 x RT60) is flat within ~2.5 dB across bands, so low-heavy programme material is not boosted
    for (let b = 0; b < 4; b++) {
      const dec = Math.pow(10, -3 / (rt60[b]! * sr)); // amplitude per sample for -60 dB at RT60
      let g = gains[b]!;
      const x = bands[b]!;
      const pre = Math.round((0.003 + 0.0007 * ch) * sr);
      const ramp = Math.round(0.006 * sr);
      for (let i = 0; i < n; i++) {
        g *= dec;
        if (i < pre) continue;
        const r = Math.min(1, (i - pre) / ramp);
        h[i]! += x[i]! * g * r * r;
      }
    }
    // early reflections + flutter echoes (side walls and vault), decreasing amplitude
    const er = [0.0063, 0.0112, 0.0179, 0.0266, 0.0378, 0.0531, 0.0742, 0.1021, 0.1394, 0.1881, 0.2573, 0.3104];
    const ea = [0.55, 0.5, 0.43, 0.38, 0.3, 0.25, 0.2, 0.16, 0.12, 0.2, 0.09, 0.14];
    for (let k = 0; k < er.length; k++) {
      const d = Math.round((er[k]! * (ch === 0 ? 1 : 1.137) + 0.0007 * ch) * sr);
      const a = ea[k]! * (rng.next() < 0.5 ? -1 : 1) * (0.8 + 0.4 * rng.next());
      const g = Math.pow(10, -3 * (d / sr) / 2.3);
      for (let j = -2; j <= 2; j++) if (d + j >= 0 && d + j < n) h[d + j]! += a * g * (0.5 + 0.5 * Math.cos(Math.PI * j / 3)) * 0.65;
    }
    // exact silence at the end
    const fade = Math.round(0.3 * sr);
    for (let i = 0; i < fade; i++) h[n - 1 - i]! *= 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
    for (let i = 0; i < Math.round(0.01 * sr); i++) h[n - 1 - i] = 0;
    out.push(h);
  }
  // energy normalisation: one common gain so the per-channel energies stay (nearly) equal and sum^2 = 1 on average
  let e = 0;
  for (const h of out) for (let i = 0; i < h.length; i++) e += h[i]! * h[i]!;
  const g = 1 / Math.sqrt(e / 2);
  for (const h of out) for (let i = 0; i < h.length; i++) h[i]! *= g;
  return [out[0]!, out[1]!];
}

const ir_tunnel: SfxRecipe = {
  seconds: 2.8,
  render(sr) {
    const [l, r] = tunnelIr(sr, 2.8);
    return { sampleRate: sr, channels: [l, r] };
  },
};

export const AMBIENCE_SFX = { thunder_close, thunder_far, loop_rain, loop_wind, loop_waterfall, loop_drips, ir_tunnel } satisfies Record<string, SfxRecipe>;

