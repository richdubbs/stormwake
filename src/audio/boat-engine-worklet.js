/**
 * STORMWAKE boat-engine-worklet.js  (AudioWorkletGlobalScope, plain JS, fully self-contained)
 *
 * Registers two processors (names / params / ranges mirror src/audio/protocol.ts):
 *   sw-engine : mono. Three engine voices (0 novice V8, 1 pro V12/ramjet, 2 expert turbine) plus the
 *               shared cues: prop-cavitation (unload), splashdown slam, Overdrive (punch, hydraulic whine,
 *               latch clank, jet roar, spool-down whistle), load colouring, doppler.
 *   sw-spray  : stereo. Hull-carve / water-spray bed (350 Hz churn + 2.4 kHz chine hiss, panned by steer).
 *
 * Rules honoured: no allocation in process(); every param smoothed in-processor; deterministic PRNG seeded
 * from processorOptions.seed; output hard-limited and NaN/Infinity guarded; nothing is hard-coded to 48 kHz;
 * a voice whose gain is 0 (and whose smoothed gain has decayed) skips all DSP and writes zeros.
 */

const TAU = 6.283185307179586;
const BLK = 32; // control-rate block (filter coefficients are recomputed once per block)

const ENGINE_DESC = [
  { name: 'rpm', defaultValue: 900, minValue: 0, maxValue: 16000, automationRate: 'k-rate' },
  { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'speed', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'load', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'unload', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'boost', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'cls', defaultValue: 0, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
  { name: 'doppler', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'k-rate' },
  { name: 'gain', defaultValue: 1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
  { name: 'slamSeq', defaultValue: 0, minValue: 0, maxValue: 1e6, automationRate: 'k-rate' },
  { name: 'slamEnergy', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
];

const SPRAY_DESC = [
  { name: 'speed', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'steer', defaultValue: 0, minValue: -1, maxValue: 1, automationRate: 'k-rate' },
  { name: 'immersion', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'air', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
  { name: 'gain', defaultValue: 1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
];

// ───────────────────────────── shared tiny DSP kit ─────────────────────────────

const SIN_N = 4096;
const SIN_T = new Float64Array(SIN_N + 2);
for (let i = 0; i < SIN_N + 2; i++) SIN_T[i] = Math.sin((TAU * i) / SIN_N);

/** sine of a phase in [0,1) (linear-interpolated table, error ~ -130 dB) */
function sinp(p) {
  const x = p * SIN_N;
  const i = x | 0;
  const a = SIN_T[i];
  return a + (SIN_T[i + 1] - a) * (x - i);
}

/** polyBLEP residual for a unit step at phase 0 (t in [0,1), dt = phase increment) */
function blep(t, dt) {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** band-limited pulse of width w (DC removed) */
function pulseBlep(t, dt, w) {
  let v = t < w ? 1 : -1;
  v += blep(t, dt);
  let t2 = t - w;
  if (t2 < 0) t2 += 1;
  v -= blep(t2, dt);
  return v - (2 * w - 1);
}

/** smooth odd saturator, exactly +-1 beyond |x| >= 3 (C1) */
function sclip(x) {
  if (x >= 3) return 1;
  if (x <= -3) return -1;
  return (x * (27 + x * x)) / (27 + 9 * x * x);
}

/** xorshift32 -> [-1, 1). `st` is an Int32Array(1). */
function rnd(st) {
  let s = st[0];
  s ^= s << 13;
  s ^= s >>> 17;
  s ^= s << 5;
  st[0] = s;
  return s * 4.656612873077393e-10;
}

function mixSeed(seed) {
  let s = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b);
  s ^= s >>> 13;
  s = Math.imul(s, 0xc2b2ae35);
  s ^= s >>> 16;
  return s === 0 ? 0x1234567 : s | 0;
}

/** Paul Kellet pink noise, state in st[o..o+6] */
function pink(st, o, w) {
  const b0 = (st[o] = 0.99886 * st[o] + w * 0.0555179);
  const b1 = (st[o + 1] = 0.99332 * st[o + 1] + w * 0.0750759);
  const b2 = (st[o + 2] = 0.969 * st[o + 2] + w * 0.153852);
  const b3 = (st[o + 3] = 0.8665 * st[o + 3] + w * 0.3104856);
  const b4 = (st[o + 4] = 0.55 * st[o + 4] + w * 0.5329522);
  const b5 = (st[o + 5] = -0.7616 * st[o + 5] - w * 0.016898);
  const out = b0 + b1 + b2 + b3 + b4 + b5 + st[o + 6] + w * 0.5362;
  st[o + 6] = w * 0.115926;
  return out * 0.11;
}

/** sanitised read of a (k-rate length-1 or a-rate length-128) param into dst[idx]; returns nothing (no boxing) */
function readInto(dst, idx, parameters, name, def, lo, hi) {
  const a = parameters[name];
  let v = def;
  if (a !== undefined && a !== null && a.length > 0) {
    v = a[0];
    if (v !== v) v = def;
    else if (v < lo) v = lo;
    else if (v > hi) v = hi;
  }
  dst[idx] = v;
}

const clampN = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const smooth01 = (x) => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

// Biquad pool: 7 doubles per filter [b0 b1 b2 a1 a2 z1 z2], transposed direct form II (RBJ cookbook).
function bq(c, o, x) {
  const y = c[o] * x + c[o + 5];
  c[o + 5] = c[o + 1] * x - c[o + 3] * y + c[o + 6];
  c[o + 6] = c[o + 2] * x - c[o + 4] * y;
  return y;
}
function bqZero(c, o) {
  c[o + 5] = 0;
  c[o + 6] = 0;
}
// Filter design: parameters travel in a scratch Float64Array d = [fc, q (or gain dB for shelves), sampleRate]
// so no boxed doubles are passed around (no allocation on the audio thread).
function bqLP(c, o, d) {
  const sr = d[2];
  let fc = d[0];
  if (fc > sr * 0.45) fc = sr * 0.45; else if (fc < 10) fc = 10;
  const w = (TAU * fc) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * d[1]);
  const a0 = 1 / (1 + al);
  c[o] = (1 - cs) * 0.5 * a0;
  c[o + 1] = (1 - cs) * a0;
  c[o + 2] = c[o];
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
function bqHP(c, o, d) {
  const sr = d[2];
  let fc = d[0];
  if (fc > sr * 0.45) fc = sr * 0.45; else if (fc < 10) fc = 10;
  const w = (TAU * fc) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * d[1]);
  const a0 = 1 / (1 + al);
  c[o] = (1 + cs) * 0.5 * a0;
  c[o + 1] = -(1 + cs) * a0;
  c[o + 2] = c[o];
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
/** band-pass, constant 0 dB peak gain */
function bqBP(c, o, d) {
  const sr = d[2];
  let fc = d[0];
  if (fc > sr * 0.45) fc = sr * 0.45; else if (fc < 10) fc = 10;
  const w = (TAU * fc) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * d[1]);
  const a0 = 1 / (1 + al);
  c[o] = al * a0;
  c[o + 1] = 0;
  c[o + 2] = -al * a0;
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
function bqLS(c, o, d) {
  const sr = d[2];
  let fc = d[0];
  if (fc > sr * 0.45) fc = sr * 0.45; else if (fc < 10) fc = 10;
  const w = (TAU * fc) / sr;
  const cs = Math.cos(w);
  const A = Math.pow(10, d[1] / 40);
  const s = 2 * Math.sqrt(A) * (Math.sin(w) / (2 * 0.7071));
  const a0 = 1 / (A + 1 + (A - 1) * cs + s);
  c[o] = A * (A + 1 - (A - 1) * cs + s) * a0;
  c[o + 1] = 2 * A * (A - 1 - (A + 1) * cs) * a0;
  c[o + 2] = A * (A + 1 - (A - 1) * cs - s) * a0;
  c[o + 3] = -2 * (A - 1 + (A + 1) * cs) * a0;
  c[o + 4] = (A + 1 + (A - 1) * cs - s) * a0;
}
function bqHS(c, o, d) {
  const sr = d[2];
  let fc = d[0];
  if (fc > sr * 0.45) fc = sr * 0.45; else if (fc < 10) fc = 10;
  const w = (TAU * fc) / sr;
  const cs = Math.cos(w);
  const A = Math.pow(10, d[1] / 40);
  const s = 2 * Math.sqrt(A) * (Math.sin(w) / (2 * 0.7071));
  const a0 = 1 / (A + 1 - (A - 1) * cs + s);
  c[o] = A * (A + 1 + (A - 1) * cs + s) * a0;
  c[o + 1] = -2 * A * (A - 1 + (A + 1) * cs) * a0;
  c[o + 2] = A * (A + 1 + (A - 1) * cs - s) * a0;
  c[o + 3] = 2 * (A - 1 - (A + 1) * cs) * a0;
  c[o + 4] = (A + 1 - (A - 1) * cs - s) * a0;
}

/** linear-interpolated read `D` samples behind write index `w` (line length = mask + 1) */
function readFrac(line, mask, w, D) {
  const rp = w + mask + 1 - D;
  const i0 = rp | 0;
  const a = line[i0 & mask];
  return a + (line[(i0 + 1) & mask] - a) * (rp - i0);
}

function pow2AtLeast(n) {
  let p = 16;
  while (p < n) p <<= 1;
  return p;
}

const onePoleA = (tau, sr) => 1 - Math.exp(-1 / (Math.max(1e-5, tau) * sr));
const onePoleF = (fc, sr) => 1 - Math.exp((-TAU * fc) / sr);

// Biquad slots of the engine pool
const B_LS = 0, B_HS = 7, B_LPT = 14, B_V8PRE = 21, B_CRACK = 28, B_V12PRE = 35, B_INTAKE = 42, B_RAMJET = 49,
  B_JET = 56, B_SCR = 63, B_WIND1 = 70, B_WIND2 = 77, B_ROAR1 = 84, B_ROAR2 = 91, B_SLAMLP = 98, B_TURBRUM = 105,
  B_V12LP = 112, B_NSLOT = 119;

// Clank partials: non-integer ratios on a 1237 Hz base (1.2 .. 5.3 kHz), per-partial decay (s) and level
const CLANK_F = [1237, 1821, 2741, 3881, 5332];
const CLANK_A = [0.95, 0.85, 0.7, 0.5, 0.36];
const CLANK_TAU = [0.056, 0.047, 0.039, 0.03, 0.022];

// V8 cross-plane lopsidedness: amplitude / timing pattern per firing slot (zero-mean)
const V8_PAT = [0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5];
const V8_PATJ = [0.6, -0.4, 0.3, -0.6, 0.5, -0.3, -0.2, 0.1];

// ═════════════════════════════════════ sw-engine ═════════════════════════════════════
//
// Architecture: process() walks the 128-frame quantum in blocks of BLK samples. Per block:
//   control()  filter coefficients / slow amplitudes from the smoothed state
//   prep()     per-sample param smoothing -> block buffers (k*), class crossfade weights
//   voice*()   active class voices accumulate into kCore (locals for hot state, no per-sample calls with
//              boxed doubles, no allocation)
//   shape()    load / slam colouring EQ  kCore -> kBus
//   layer*()   cavitation, slam, Overdrive layers add into kBus
//   finish()   gain, soft limiter, NaN guard -> output

class SwEngine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return ENGINE_DESC;
  }

  constructor(options) {
    super(options);
    const po = options && options.processorOptions;
    let seed = 1;
    if (po && typeof po.seed === 'number' && po.seed === po.seed && Math.abs(po.seed) < 1e15) seed = Math.floor(po.seed);
    const sr = sampleRate;
    this.sr = sr;
    this.isr = 1 / sr;
    this.fmax = sr * 0.45;
    this.rs = new Int32Array(1);
    this.rs[0] = mixSeed(seed);
    const rs = this.rs;

    // smoothing constants
    this.aRpm = onePoleA(0.025, sr);
    this.aThr = onePoleA(0.02, sr);
    this.aSpd = onePoleA(0.03, sr);
    this.aLoad = onePoleA(0.03, sr);
    this.aDop = onePoleA(0.02, sr);
    this.aGain = onePoleA(0.02, sr);
    this.aUatk = onePoleA(0.015, sr);
    this.aUrel = onePoleA(0.15, sr);
    this.aUslow = onePoleA(0.12, sr);
    this.aScrSw = onePoleA(0.45, sr);
    this.aDip = onePoleA(0.006, sr);
    this.dipDec = Math.exp(-1 / (0.2 * sr));
    this.slamDec = Math.exp(-1 / (0.45 * sr));
    this.aBatk = onePoleA(0.2, sr);
    this.aBrel = onePoleA(0.3, sr);
    this.aBP = onePoleA(0.5, sr);
    this.aBPrel = onePoleA(0.8, sr);
    this.aDc = onePoleF(25, sr);
    this.aRum = onePoleF(85, sr);
    this.aRum2 = onePoleF(60, sr);
    this.xfStep = 1 / (0.04 * sr);
    this.fadeInc = 1 / (0.02 * sr);
    this.aThrFast = onePoleA(0.008, sr);
    this.aThrSlow = onePoleA(0.15, sr);
    this.popDec = Math.exp(-1 / (0.0035 * sr));
    this.aThump = onePoleF(380, sr);
    this.aGust = onePoleA(0.06, sr);
    this.aFlut = onePoleF(14, sr);
    this.aWob = onePoleF(7, sr);
    this.cdec = new Float64Array(5);
    for (let i = 0; i < 5; i++) this.cdec[i] = Math.exp(-1 / (CLANK_TAU[i] * sr));

    // storage
    this.bq = new Float64Array(B_NSLOT);
    this.dsc = new Float64Array(4); // filter-design scratch [fc, q|gainDb, sampleRate]
    this.dsc[2] = sr;
    this.rd = new Float64Array(12); // sanitised params of the current quantum
    this.pk = new Float64Array(7);
    const dlLen = pow2AtLeast(Math.ceil(0.06 * sr) + 8);
    this.dlMask = dlLen - 1;
    this.maxD = Math.min(0.05 * sr, dlLen - 6);
    this.dl8 = new Float64Array(dlLen);
    this.dl12 = new Float64Array(dlLen);
    this.dlS = new Float64Array(dlLen);
    this.v8pat = new Float64Array(8);
    this.v8patJ = new Float64Array(8);
    this.v12p = new Float64Array(4);
    this.cph = new Float64Array(5);
    this.cenv = new Float64Array(5);
    this.gv = new Float64Array(3);
    this.kRpm = new Float64Array(BLK); this.kThr = new Float64Array(BLK); this.kSpd = new Float64Array(BLK);
    this.kDop = new Float64Array(BLK); this.kTr = new Float64Array(BLK); this.kUF = new Float64Array(BLK);
    this.kSw = new Float64Array(BLK); this.kBenv = new Float64Array(BLK); this.kBP = new Float64Array(BLK);
    this.kG0 = new Float64Array(BLK); this.kG1 = new Float64Array(BLK); this.kG2 = new Float64Array(BLK);
    this.kGain = new Float64Array(BLK); this.kCore = new Float64Array(BLK); this.kBus = new Float64Array(BLK);

    // per-engine personality (seeded; survives wake)
    let sj = 0;
    for (let i = 0; i < 8; i++) {
      this.v8pat[i] = V8_PAT[i] + 0.15 * rnd(rs);
      this.v8patJ[i] = V8_PATJ[i] + 0.15 * rnd(rs);
      sj += this.v8patJ[i];
    }
    let sp = 0;
    for (let i = 0; i < 8; i++) sp += this.v8pat[i];
    for (let i = 0; i < 8; i++) {
      this.v8patJ[i] -= sj / 8;
      this.v8pat[i] -= sp / 8;
    }
    this.v8det = 1.0058 + 0.0008 * rnd(rs);
    this.v8lfoInc = (0.55 + 0.2 * rnd(rs)) / sr;
    this.tbPh = new Float64Array(6);
    this.tbMul = new Float64Array(6);
    const ratio = 1.5 + 0.0037 + 0.002 * rnd(rs);
    const mulInit = [1, ratio, 1.0071, 2, 3, 2 * ratio];
    for (let i = 0; i < 6; i++) this.tbMul[i] = mulInit[i];
    this.initPh = new Float64Array(16);
    for (let i = 0; i < 16; i++) this.initPh[i] = 0.5 + 0.5 * rnd(rs);

    // targets (set every quantum)
    this.tRpm = 900; this.tThr = 0; this.tSpd = 0; this.tLoad = 1; this.tUn = 0; this.tDop = 1; this.tGain = 1;
    this.tCls = 0; this.sAmp = 0;
    this.boostOn = false;
    this.asleep = true; // a new voice starts asleep; the first audible quantum wakes it cleanly
    this.resetState();
  }

  /** zero every audio state (keeps the seeded personality); smoothed params restart from the current targets. */
  resetState() {
    this.bq.fill(0);
    this.pk.fill(0);
    this.dl8.fill(0);
    this.dl12.fill(0);
    this.dlS.fill(0);
    this.cph.fill(0);
    this.cenv.fill(0);
    this.v12p.fill(0);
    this.kCore.fill(0);
    this.kBus.fill(0);
    // smoothed params
    this.rpmS = this.tRpm; this.thrS = this.tThr; this.spdS = this.tSpd; this.loadS = this.tLoad;
    this.dopS = this.tDop; this.gS = 0; this.fade = 0;
    this.uF = this.tUn; this.uS = this.tUn; this.scrSw = this.tUn;
    this.dip = 0; this.dipS = 0; this.slamEnv = 0;
    this.bEnv = 0; this.bP = 0;
    const c = clampN(Math.round(this.tCls), 0, 2);
    this.gv[0] = c === 0 ? 1 : 0; this.gv[1] = c === 1 ? 1 : 0; this.gv[2] = c === 2 ? 1 : 0;
    this.act0 = 0; this.act1 = 0; this.act2 = 0; this.thrDrop = 0;
    // event clocks (block-start copies *B are used by the layers)
    this.bt = 99; this.ft = 99; this.st = 99; this.btB = 99; this.ftB = 99; this.stB = 99;
    this.clankDone = true; this.clickPrev = 0;
    this.sPh = 0; this.pPh = 0; this.hPh = 0; this.hAm = 0; this.wPh0 = 0; this.wPh1 = 0;
    this.thump1 = 0; this.thump2 = 0;
    // voice 0 (V8)
    this.v8p0 = this.initPh[0]; this.v8slot = 0; this.v8ampT = 1; this.v8amp = 1; this.v8offT = 0; this.v8off = 0;
    this.v8pa = this.initPh[1]; this.v8pb = this.initPh[2]; this.v8ph = this.initPh[3]; this.v8pl = this.initPh[4];
    this.v8dc = 0; this.v8cl = 0; this.dl8w = 0; this.v8r1 = 0; this.v8r2 = 0; this.scPh = 0; this.scPh2 = 0;
    this.v8ampD = 0.2; this.v8jitD = 0.03; this.v8g = 0.3; this.v8rumG = 0.1; this.v8scA = 0.02;
    this.v8bias0 = sclip(0.32);
    this.crT = 0; this.popE = 0; this.thrFa = this.tThr; this.thrSl = this.tThr;
    // voice 1 (V12)
    for (let i = 0; i < 4; i++) this.v12p[i] = this.initPh[5 + i];
    this.v12cy = this.initPh[9]; this.v12dc = 0; this.v12cl = 0; this.dl12w = 0; this.v12r1 = 0; this.v12r2 = 0;
    this.v12g = 0.3; this.v12In = 0.1; this.v12Ro = 0.1; this.v12bias0 = sclip(0.06);
    // voice 2 (turbine)
    for (let i = 0; i < 6; i++) this.tbPh[i] = this.initPh[10 + i];
    this.tbWob = 0;
    this.tbr1 = 0; this.tbr2 = 0; this.tbLfo = this.initPh[9]; this.tbJet = 0.2;
    // scream / wind
    this.scrOn = false; this.scrF = 3000; this.scrP1 = 0; this.scrP2 = 0; this.scrTr = 0; this.dlSw = 0; this.scrCl = 0; this.gust = 0;
    // roar / boost whine
    this.roarOn = false; this.flut = 0; this.bwP1 = 0; this.bwP2 = 0;
    this.lastSeq = 0; this.prevBoost = false;
    // static filters
    const dsc = this.dsc;
    dsc[0] = 4300; dsc[1] = 0.7; bqLP(this.bq, B_V8PRE, dsc);
    dsc[0] = 7000; dsc[1] = 0.7; bqLP(this.bq, B_V12PRE, dsc);
    dsc[0] = 950; dsc[1] = 0.9; bqBP(this.bq, B_CRACK, dsc);
    dsc[0] = 1700; dsc[1] = 0.7; bqHP(this.bq, B_WIND1, dsc);
    bqHP(this.bq, B_WIND2, dsc);
    this.control();
  }

  /** NaN / blow-up recovery and wake-from-silence share this path. */
  wake() {
    this.resetState();
    this.gS = this.tGain;
    this.fade = 0; // 20 ms linear fade-in
    this.asleep = false;
  }

  /** once per BLK samples: recompute filter coefficients / slow-moving amplitudes from the smoothed state */
  control() {
    const bqp = this.bq, dsc = this.dsc;
    if (this.dip < 1e-6) this.dip = 0;
    if (this.dipS < 1e-6) this.dipS = 0;
    if (this.slamEnv < 1e-4) this.slamEnv = 0;
    if (this.uF < 1e-5) this.uF = 0;
    if (this.uS < 1e-5) this.uS = 0;
    if (this.bEnv < 1e-4) this.bEnv = 0;
    if (this.bP < 1e-4) this.bP = 0;

    const uF = this.uF;
    const rpmC = Math.max(0, (this.rpmS + 2400 * uF) * (1 - this.dipS));
    const tRpm = clampN((rpmC - 900) / 8600, 0, 1.4);
    const thr = this.thrS, spd = this.spdS;
    const dop = this.dopS;

    // ----- load colouring: low-end/muffled in the water, raw/bright when out of it; darkened while slam-loaded
    const loadEff = Math.max(this.loadS, this.slamEnv) * (1 - uF);
    dsc[0] = 170; dsc[1] = 3.8 * loadEff - 1.6 * (1 - loadEff); bqLS(bqp, B_LS, dsc);
    dsc[0] = 3200; dsc[1] = -4.5 * loadEff + 2.5 * (1 - loadEff); bqHS(bqp, B_HS, dsc);
    dsc[0] = this.slamEnv > 0 ? 16000 * Math.pow(0.07, this.slamEnv) : 16000; dsc[1] = 0.7; bqLP(bqp, B_LPT, dsc);

    // ----- class voices
    const gv = this.gv;
    const tc = this.tCls < 0.5 ? 0 : this.tCls < 1.5 ? 1 : 2; // a voice about to fade in needs valid coefficients
    if (gv[0] > 0 || tc === 0) {
      const low = 1 - smooth01((rpmC - 1500) / 4500);
      this.v8ampD = 0.1 + 0.3 * low;
      this.v8jitD = 0.012 + 0.05 * low;
      this.v8g = 0.22 + 0.12 * thr;
      this.v8rumG = 0.12 + 0.2 * thr;
      this.v8scA = (0.012 + 0.05 * thr * (0.3 + 0.7 * tRpm)) * smooth01(rpmC / 800);
    }
    if (gv[1] > 0 || tc === 1) {
      dsc[0] = (600 + 2900 * Math.min(1, tRpm)) * dop; dsc[1] = 8 + 4 * thr; bqBP(bqp, B_INTAKE, dsc);
      dsc[0] = (700 + 1800 * thr) * dop; dsc[1] = 0.9; bqBP(bqp, B_RAMJET, dsc);
      this.v12In = 0.9 * (0.1 + 0.28 * thr * (0.5 + 0.5 * tRpm));
      this.v12Ro = 0.9 * (thr * Math.sqrt(thr)) * (0.5 + 0.5 * spd) * 0.42;
      this.v12g = 0.3 + 0.1 * thr;
    }
    if (gv[2] > 0 || tc === 2) {
      const thrust = 0.15 + 0.55 * thr + 0.3 * spd;
      dsc[0] = 500 + 5500 * thrust; dsc[1] = 0.9; bqLP(bqp, B_JET, dsc);
      this.tbJet = 0.1 + 0.45 * Math.pow(thrust, 1.3);
    }

    // ----- cavitation scream / wind
    if (uF > 0.002) {
      if (!this.scrOn) {
        this.scrOn = true;
        bqZero(bqp, B_SCR); bqZero(bqp, B_WIND1); bqZero(bqp, B_WIND2);
        this.dlS.fill(0);
      }
      const sw = 0.5 * uF + 0.5 * this.scrSw;
      this.scrF = Math.min((2300 + 1700 * sw) * dop, this.fmax * 0.8);
      dsc[0] = this.scrF; dsc[1] = 3; bqBP(bqp, B_SCR, dsc);
    } else if (this.scrOn) {
      this.scrOn = false;
    }

    // ----- Overdrive roar
    if (this.bEnv > 0.001) {
      if (!this.roarOn) { this.roarOn = true; bqZero(bqp, B_ROAR1); bqZero(bqp, B_ROAR2); }
      const fl = 1 + 4.5 * this.flut;
      dsc[0] = 1900 * fl * dop; dsc[1] = 3; bqBP(bqp, B_ROAR1, dsc);
      dsc[0] = 3300 * (1 + 0.5 * (fl - 1)) * dop; dsc[1] = 4; bqBP(bqp, B_ROAR2, dsc);
    } else if (this.roarOn) {
      this.roarOn = false;
    }
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const o0 = out[0];
    const n = o0.length;
    if (n === 0) return true;
    const nch = out.length;

    // ----- silent-voice fast path: gain 0 and the smoothed gain has fallen away. Nothing else is read:
    // wake() re-snaps every smoothed value to the then-current params and re-syncs the edge detectors.
    const rd = this.rd;
    readInto(rd, 8, parameters, 'gain', 1, 0, 2);
    this.tGain = rd[8];
    if (this.tGain <= 0 && this.gS < 1e-4) {
      for (let c = 0; c < nch; c++) out[c].fill(0);
      this.asleep = true;
      this.gS = 0;
      return true;
    }

    // ----- read + sanitise params
    readInto(rd, 0, parameters, 'rpm', 900, 0, 16000);
    readInto(rd, 1, parameters, 'throttle', 0, 0, 1);
    readInto(rd, 2, parameters, 'speed', 0, 0, 1);
    readInto(rd, 3, parameters, 'load', 1, 0, 1);
    readInto(rd, 4, parameters, 'unload', 0, 0, 1);
    readInto(rd, 5, parameters, 'boost', 0, 0, 1);
    readInto(rd, 6, parameters, 'cls', 0, 0, 2);
    readInto(rd, 7, parameters, 'doppler', 1, 0.25, 4);
    readInto(rd, 9, parameters, 'slamSeq', 0, 0, 1e6);
    readInto(rd, 10, parameters, 'slamEnergy', 0, 0, 1);
    this.tRpm = rd[0]; this.tThr = rd[1]; this.tSpd = rd[2]; this.tLoad = rd[3]; this.tUn = rd[4];
    this.tCls = rd[6]; this.tDop = rd[7];
    const boostOn = rd[5] > 0.5;
    const seq = Math.round(rd[9]);
    const slamE = rd[10];

    if (this.asleep) {
      this.wake();
      this.lastSeq = seq;
      this.prevBoost = boostOn;
    }

    // ----- discrete events (sequence counters / edges), sample-accurate to the quantum
    if (seq !== this.lastSeq) {
      this.lastSeq = seq;
      this.st = 0;
      this.sAmp = slamE;
      const d = 0.3 * slamE;
      if (d > this.dip) this.dip = d;
      if (slamE > this.slamEnv) this.slamEnv = slamE;
    }
    if (boostOn !== this.prevBoost) {
      this.prevBoost = boostOn;
      if (boostOn) {
        this.bt = 0;
        this.clankDone = false;
      } else {
        this.ft = 0;
      }
    }
    this.boostOn = boostOn;

    // ----- render
    let pos = 0;
    while (pos < n) {
      const m = n - pos < BLK ? n - pos : BLK;
      this.control();
      this.renderBlock(out[0], pos, m);
      pos += m;
    }
    for (let c = 1; c < nch; c++) out[c].set(o0);
    return true;
  }

  renderBlock(o, pos, m) {
    this.prep(m);
    this.kCore.fill(0, 0, m);
    if (this.act0 !== 0) this.voiceV8(m);
    if (this.act1 !== 0) this.voiceV12(m);
    if (this.act2 !== 0) this.voiceTurbine(m);
    this.shape(m);
    if (this.scrOn) this.layerScream(m);
    if (this.stB < 0.9) this.layerSlam(m);
    if (this.btB < 0.56) this.layerBoost(m);
    if (this.cenv[0] > 1e-4 || (!this.clankDone && this.btB + m * this.isr >= 0.3)) this.layerClank(m);
    if (this.roarOn) this.layerRoar(m);
    if (this.ftB < 1.75) this.layerWhistle(m);
    this.finish(o, pos, m);
  }

  /** per-sample parameter smoothing -> block buffers; advances the event clocks */
  prep(m) {
    const isr = this.isr;
    const tRpm = this.tRpm, tThr = this.tThr, tSpd = this.tSpd, tLoad = this.tLoad, tUn = this.tUn, tDop = this.tDop, tGain = this.tGain;
    const aRpm = this.aRpm, aThr = this.aThr, aSpd = this.aSpd, aLoad = this.aLoad, aDop = this.aDop, aGain = this.aGain;
    const aUatk = this.aUatk, aUrel = this.aUrel, aUslow = this.aUslow, aScrSw = this.aScrSw, aDip = this.aDip;
    const dipDec = this.dipDec, slamDec = this.slamDec, fadeInc = this.fadeInc, xf = this.xfStep;
    const aThrFast = this.aThrFast, aThrSlow = this.aThrSlow;
    const bOn = this.boostOn ? 1 : 0;
    const roarT = this.boostOn && this.bt >= 0.42 ? 1 : 0; // the roar lights up right after the 0.30 s latch clank
    const aB = roarT === 1 ? this.aBatk : this.aBrel;
    const aP = bOn === 1 ? this.aBP : this.aBPrel;
    const cls = this.tCls < 0.5 ? 0 : this.tCls < 1.5 ? 1 : 2;
    const kRpm = this.kRpm, kThr = this.kThr, kSpd = this.kSpd, kDop = this.kDop, kTr = this.kTr, kUF = this.kUF, kSw = this.kSw;
    const kBenv = this.kBenv, kBP = this.kBP, kG0 = this.kG0, kG1 = this.kG1, kG2 = this.kG2, kGain = this.kGain;
    let rpmS = this.rpmS, thrS = this.thrS, spdS = this.spdS, loadS = this.loadS, dopS = this.dopS, gS = this.gS;
    let uF = this.uF, uS = this.uS, scrSw = this.scrSw, dip = this.dip, dipS = this.dipS, slamEnv = this.slamEnv;
    let bEnv = this.bEnv, bP = this.bP, fade = this.fade, thrFa = this.thrFa, thrSl = this.thrSl;
    let g0 = this.gv[0], g1 = this.gv[1], g2 = this.gv[2];
    let any0 = 0, any1 = 0, any2 = 0;
    for (let i = 0; i < m; i++) {
      rpmS += aRpm * (tRpm - rpmS);
      thrS += aThr * (tThr - thrS);
      spdS += aSpd * (tSpd - spdS);
      loadS += aLoad * (tLoad - loadS);
      dopS += aDop * (tDop - dopS);
      gS += aGain * (tGain - gS);
      uF += (tUn > uF ? aUatk : aUrel) * (tUn - uF);
      const od = uF - uS;
      uS += aUslow * od;
      scrSw += aScrSw * (uF - scrSw);
      dip *= dipDec;
      dipS += aDip * (dip - dipS);
      slamEnv *= slamDec;
      bEnv += aB * (roarT - bEnv);
      bP += aP * (bOn - bP);
      fade += fadeInc;
      if (fade > 1) fade = 1;
      thrFa += aThrFast * (tThr - thrFa);
      thrSl += aThrSlow * (tThr - thrSl);

      // effective rpm: unload flare (+2400 with a little overshoot) and the slam load-dip
      const flare = 2400 * (uF + (od > 0 ? 0.14 * od : 0));
      let rpmEff = (rpmS + flare) * (1 - dipS);
      if (rpmEff < 0) rpmEff = 0;
      let tr = (rpmEff - 900) * (1 / 8600);
      tr = tr < 0 ? 0 : tr > 1.4 ? 1.4 : tr;
      let rr = (rpmEff - 150) * (1 / 550);
      rr = rr < 0 ? 0 : rr > 1 ? 1 : rr;
      const run = rr * rr * (3 - 2 * rr);

      // class crossfade
      if (cls === 0) { if (g0 < 1) { g0 += xf; if (g0 > 1) g0 = 1; } } else if (g0 > 0) { g0 -= xf; if (g0 < 0) g0 = 0; }
      if (cls === 1) { if (g1 < 1) { g1 += xf; if (g1 > 1) g1 = 1; } } else if (g1 > 0) { g1 -= xf; if (g1 < 0) g1 = 0; }
      if (cls === 2) { if (g2 < 1) { g2 += xf; if (g2 > 1) g2 = 1; } } else if (g2 > 0) { g2 -= xf; if (g2 < 0) g2 = 0; }
      kG0[i] = g0 * (1.5 - 0.5 * g0 * g0) * run;
      kG1[i] = g1 * (1.5 - 0.5 * g1 * g1) * run;
      kG2[i] = g2 * (1.5 - 0.5 * g2 * g2) * run;
      if (g0 > 0) any0 = 1;
      if (g1 > 0) any1 = 1;
      if (g2 > 0) any2 = 1;

      kRpm[i] = rpmEff; kThr[i] = thrS; kSpd[i] = spdS; kDop[i] = dopS; kTr[i] = tr; kUF[i] = uF;
      kSw[i] = 0.5 * uF + 0.5 * scrSw; kBenv[i] = bEnv; kBP[i] = bP; kGain[i] = gS * fade;
    }
    this.rpmS = rpmS; this.thrS = thrS; this.spdS = spdS; this.loadS = loadS; this.dopS = dopS; this.gS = gS;
    this.uF = uF; this.uS = uS; this.scrSw = scrSw; this.dip = dip; this.dipS = dipS; this.slamEnv = slamEnv;
    this.bEnv = bEnv; this.bP = bP; this.fade = fade; this.thrFa = thrFa; this.thrSl = thrSl;
    this.gv[0] = g0; this.gv[1] = g1; this.gv[2] = g2;
    this.act0 = any0; this.act1 = any1; this.act2 = any2;
    this.thrDrop = thrSl - thrFa;
    // clocks: layers read the block-start copies and derive per-sample time from them
    this.btB = this.bt; this.ftB = this.ft; this.stB = this.st;
    const adv = m * isr;
    this.bt = this.bt + adv > 99 ? 99 : this.bt + adv;
    this.ft = this.ft + adv > 99 ? 99 : this.ft + adv;
    this.st = this.st + adv > 99 ? 99 : this.st + adv;
  }

  // ───────── voice 0: novice V8 / supercharged ─────────
  voiceV8(m) {
    const rs = this.rs, bqp = this.bq, isr = this.isr, dl = this.dl8, mask = this.dlMask, maxD = this.maxD;
    const pat = this.v8pat, patJ = this.v8patJ;
    const kRpm = this.kRpm, kDop = this.kDop, kThr = this.kThr, kSpd = this.kSpd, kTr = this.kTr, kBenv = this.kBenv;
    const kG = this.kG0, core = this.kCore;
    const ampD = this.v8ampD, jitD = this.v8jitD, combG = this.v8g, rumG = this.v8rumG * V8_RUM;
    const scA = this.v8scA * V8_WHINE, det = this.v8det, lfoInc = this.v8lfoInc, bias0 = this.v8bias0;
    const aDc = this.aDc, aRum = this.aRum, popDec = this.popDec, fmaxS = this.fmax * 0.8;
    let p0 = this.v8p0, slot = this.v8slot, ampT = this.v8ampT, amp = this.v8amp, offT = this.v8offT, off = this.v8off;
    let pa = this.v8pa, pb = this.v8pb, ph = this.v8ph, pl = this.v8pl, dc = this.v8dc, cl = this.v8cl, w = this.dl8w;
    let r1 = this.v8r1, r2 = this.v8r2, sc1 = this.scPh, sc2 = this.scPh2, crT = this.crT, popE = this.popE;
    // throttle-lift pops / crackle trigger (block rate)
    if (crT <= 0 && this.thrDrop > 0.25 && kRpm[0] > 2500) crT = 0.18 + 0.45 * Math.min(1, this.thrDrop);
    for (let i = 0; i < m; i++) {
      const rpmEff = kRpm[i], dop = kDop[i], thr = kThr[i], spd = kSpd[i], tRpm = kTr[i];
      let dt = rpmEff * dop * (1 / 15) * isr; // firing Hz = rpm/60*4
      if (dt > 0.4) dt = 0.4;
      p0 += dt;
      if (p0 >= 1) {
        p0 -= 1;
        slot = (slot + 1) & 7;
        ampT = 1 + ampD * pat[slot] + 0.03 * rnd(rs);
        offT = jitD * patJ[slot];
      }
      const aA = dt * 6 > 0.5 ? 0.5 : dt * 6;
      const aO = dt * 4 > 0.5 ? 0.5 : dt * 4;
      amp += aA * (ampT - amp);
      const offNew = off + aO * (offT - off);
      let dtA = dt + (offNew - off);
      off = offNew;
      if (dtA < 1e-6) dtA = 1e-6;
      pa += dtA;
      if (pa >= 1) pa -= 1; else if (pa < 0) pa += 1;
      const dtb = dt * det;
      pb += dtb;
      if (pb >= 1) pb -= 1;
      ph += dt * 0.5;
      if (ph >= 1) ph -= 1;
      pl += lfoInc;
      if (pl >= 1) pl -= 1;
      const pw = 0.38 + 0.08 * sinp(pl);

      const saw = 2 * pa - 1 - blep(pa, dtA);
      const pul = pulseBlep(pb, dtb, pw);
      let x = amp * (0.5 * saw + 0.42 * pul + 0.4 * sinp(pa) + 0.16 * sinp(ph));
      x = bq(bqp, B_V8PRE, x);
      const drive = 1.3 + 1.9 * thr + 0.9 * kBenv[i];
      let y = sclip(drive * x + 0.32) - bias0;
      dc += aDc * (y - dc);
      y -= dc;

      // resonant exhaust comb, tuned an octave above the firing fundamental so it tracks rpm
      let D = 0.5 / dt;
      if (D > maxD) D = maxD; else if (D < 2) D = 2;
      const del = readFrac(dl, mask, w, D);
      cl += 0.55 * (del - cl);
      const yc = y + combG * cl;
      dl[w] = yc;
      w = (w + 1) & mask;
      y = yc * V8_COMB;

      // low rumble
      r1 += aRum * (rnd(rs) - r1);
      r2 += aRum * (r1 - r2);
      y += rumG * r2;

      // supercharger whine (rises with rpm / throttle)
      const sf = Math.min((500 + 2400 * (tRpm > 1.2 ? 1.2 : tRpm)) * dop, fmaxS);
      sc1 += sf * isr; if (sc1 >= 1) sc1 -= 1;
      sc2 += sf * 2 * isr; if (sc2 >= 1) sc2 -= 1;
      y += scA * (sinp(sc1) + 0.4 * sinp(sc2));

      y *= (0.42 + 0.58 * thr) * (0.9 + 0.1 * spd) * TRIM_V8;

      // throttle-lift pops
      if (crT > 0) {
        crT -= isr;
        if (rnd(rs) > 0.9985) popE = (0.45 + 0.55 * Math.abs(rnd(rs))) * (0.5 + 0.5 * Math.min(1, tRpm + 0.3));
      }
      if (popE > 1e-4) {
        y += V8_POP * popE * bq(bqp, B_CRACK, rnd(rs));
        popE *= popDec;
      } else popE = 0;

      core[i] += kG[i] * y;
    }
    this.v8p0 = p0; this.v8slot = slot; this.v8ampT = ampT; this.v8amp = amp; this.v8offT = offT; this.v8off = off;
    this.v8pa = pa; this.v8pb = pb; this.v8ph = ph; this.v8pl = pl; this.v8dc = dc; this.v8cl = cl; this.dl8w = w;
    this.v8r1 = r1; this.v8r2 = r2; this.scPh = sc1; this.scPh2 = sc2; this.crT = crT; this.popE = popE;
  }

  // ───────── voice 1: pro V12 / ramjet interceptor ─────────
  voiceV12(m) {
    const rs = this.rs, bqp = this.bq, p = this.v12p, isr = this.isr, dl = this.dl12, mask = this.dlMask, maxD = this.maxD;
    const kRpm = this.kRpm, kDop = this.kDop, kThr = this.kThr, kBenv = this.kBenv, kG = this.kG1, core = this.kCore;
    const combG = this.v12g, inG = this.v12In * V12_INTAKE, roG = this.v12Ro * V12_ROAR, bias0 = this.v12bias0;
    const aDc = this.aDc, aRum = this.aRum;
    let cy = this.v12cy, dc = this.v12dc, cl = this.v12cl, w = this.dl12w, r1 = this.v12r1, r2 = this.v12r2;
    for (let i = 0; i < m; i++) {
      const dop = kDop[i], thr = kThr[i];
      let dt = kRpm[i] * dop * (1 / 10) * isr; // firing Hz = rpm/60*6
      if (dt > 0.4) dt = 0.4;
      let saws = 0;
      for (let k = 0; k < 4; k++) {
        const dtk = dt * V12_RATIO[k];
        let ph = p[k] + dtk;
        if (ph >= 1) ph -= 1;
        p[k] = ph;
        saws += V12_AMP[k] * (2 * ph - 1 - blep(ph, dtk));
      }
      // slow growl AM at the engine-cycle rate (rpm/120 Hz)
      cy += dt * (1 / 12);
      if (cy >= 1) cy -= 1;
      let x = saws * (1 + 0.07 * sinp(cy)) + 0.36 * sinp(p[0]);
      x = bq(bqp, B_V12PRE, x);
      const drive = 1.2 + 1.8 * thr + 0.7 * kBenv[i];
      let y = sclip(drive * x + 0.06) - bias0;
      dc += aDc * (y - dc);
      y -= dc;

      let D = 1 / dt;
      if (D > maxD) D = maxD; else if (D < 2) D = 2;
      const del = readFrac(dl, mask, w, D);
      cl += 0.5 * (del - cl);
      const yc = y + combG * cl;
      dl[w] = yc;
      w = (w + 1) & mask;
      y = yc * V12_COMB;

      // rising high-Q intake resonance excited by noise, plus ramjet roar growing with throttle
      y += inG * bq(bqp, B_INTAKE, rnd(rs));
      y += roG * bq(bqp, B_RAMJET, rnd(rs));
      r1 += aRum * (rnd(rs) - r1);
      r2 += aRum * (r1 - r2);
      y += (0.1 + 0.18 * thr) * V12_RUM * r2;

      core[i] += kG[i] * y * (0.42 + 0.58 * thr) * TRIM_V12;
    }
    this.v12cy = cy; this.v12dc = dc; this.v12cl = cl; this.dl12w = w; this.v12r1 = r1; this.v12r2 = r2;
  }

  // ───────── voice 2: expert jet turbine ─────────
  voiceTurbine(m) {
    const rs = this.rs, bqp = this.bq, isr = this.isr, pk = this.pk, ph = this.tbPh, mul = this.tbMul;
    const kDop = this.kDop, kThr = this.kThr, kTr = this.kTr, kBP = this.kBP, kG = this.kG2, core = this.kCore;
    const aRum2 = this.aRum2, aWob = this.aWob, fmax = this.fmax, tbJet = this.tbJet;
    let wob = this.tbWob, r1 = this.tbr1, r2 = this.tbr2, lfo = this.tbLfo;
    let p0 = pk[0], p1 = pk[1], p2 = pk[2], p3 = pk[3], p4 = pk[4], p5 = pk[5], p6 = pk[6];
    for (let i = 0; i < m; i++) {
      const dop = kDop[i], thr = kThr[i], bP = kBP[i];
      let tC = kTr[i] + 0.1 * bP;
      if (tC > 1.4) tC = 1.4;
      wob += aWob * (rnd(rs) - wob);
      let f1 = (800 + 4000 * tC) * dop * (1 + 0.2 * wob);
      if (f1 > fmax * 0.95) f1 = fmax * 0.95;
      // two spools (non-integer ratio ~1.5 + a slightly detuned blade-pass partial) with harmonics
      let wv = 0;
      for (let k = 0; k < 6; k++) {
        const fk = f1 * mul[k];
        let p = ph[k] + fk * isr;
        if (p >= 1) p -= 1;
        ph[k] = p;
        if (fk < fmax) wv += TB_AMP[k] * sinp(p);
      }
      const hiF = f1 > 2500 ? (f1 > 5500 ? 1 : (f1 - 2500) * (1 / 3000)) : 0;
      const hi = 1 - 0.35 * (hiF * hiF * (3 - 2 * hiF));
      let wl = 0.55 * tC + 0.25 * thr + 0.2 * bP;
      if (wl > 1) wl = 1;
      const whLvl = (0.55 + 0.45 * wl) * hi;

      // roaring pink-noise thrust whose spectrum and level follow throttle (Kellet pink, inlined)
      const wn = rnd(rs);
      p0 = 0.99886 * p0 + wn * 0.0555179;
      p1 = 0.99332 * p1 + wn * 0.0750759;
      p2 = 0.969 * p2 + wn * 0.153852;
      p3 = 0.8665 * p3 + wn * 0.3104856;
      p4 = 0.55 * p4 + wn * 0.5329522;
      p5 = -0.7616 * p5 - wn * 0.016898;
      const pnk = (p0 + p1 + p2 + p3 + p4 + p5 + p6 + wn * 0.5362) * 0.11;
      p6 = wn * 0.115926;
      const jt = bq(bqp, B_JET, pnk);
      // combustor rumble with slow lumps
      r1 += aRum2 * (rnd(rs) - r1);
      r2 += aRum2 * (r1 - r2);
      lfo += 9 * isr; if (lfo >= 1) lfo -= 1;
      const rum = r2 * (0.6 + 0.4 * sinp(lfo)) * (0.5 + 0.5 * thr);

      core[i] += kG[i] * (TB_WHINE * whLvl * wv + TB_JET * tbJet * jt + TB_RUM * rum) * TRIM_TB;
    }
    pk[0] = p0; pk[1] = p1; pk[2] = p2; pk[3] = p3; pk[4] = p4; pk[5] = p5; pk[6] = p6;
    this.tbWob = wob; this.tbr1 = r1; this.tbr2 = r2; this.tbLfo = lfo;
  }

  /** load / slam colouring EQ: kCore -> kBus */
  shape(m) {
    const bqp = this.bq, core = this.kCore, bus = this.kBus;
    for (let i = 0; i < m; i++) {
      let x = core[i] + 1e-18; // tiny offset keeps filter states out of denormal range
      x = bq(bqp, B_LS, x);
      x = bq(bqp, B_HS, x);
      bus[i] = bq(bqp, B_LPT, x);
    }
  }

  // ───────── prop cavitation: hollow scream + rushing wind (bypass the load EQ) ─────────
  layerScream(m) {
    const rs = this.rs, bqp = this.bq, isr = this.isr, dl = this.dlS, mask = this.dlMask, bus = this.kBus;
    const kUF = this.kUF, kSw = this.kSw, kThr = this.kThr, kSpd = this.kSpd, kDop = this.kDop;
    const fmax = this.fmax, aGust = this.aGust;
    const D = clampN(this.sr / this.scrF, 2, this.maxD);
    let w = this.dlSw, cl = this.scrCl, p1 = this.scrP1, p2 = this.scrP2, tr = this.scrTr, gust = this.gust;
    for (let i = 0; i < m; i++) {
      const uF = kUF[i], thr = kThr[i], spd = kSpd[i], dop = kDop[i], sw = kSw[i];
      // hollow, comb-resonant noise
      const del = readFrac(dl, mask, w, D);
      cl += 0.55 * (del - cl);
      const cin = rnd(rs) * 0.12 + cl * 0.9;
      dl[w] = cin;
      w = (w + 1) & mask;
      const hollow = bq(bqp, B_SCR, cin);
      // inharmonic sine pair sweeping up
      let f1 = (2400 + 1500 * sw) * dop;
      if (f1 > fmax) f1 = fmax;
      let f2 = f1 * 1.376;
      if (f2 > fmax) f2 = fmax;
      p1 += f1 * isr; if (p1 >= 1) p1 -= 1;
      p2 += f2 * isr; if (p2 >= 1) p2 -= 1;
      tr += 31 * isr; if (tr >= 1) tr -= 1;
      const trem = 0.8 + 0.2 * sinp(tr);
      const pair = 0.5 * sinp(p1) + 0.32 * sinp(p2);
      const scrLvl = uF * (0.55 + 0.45 * thr);
      // rushing wind: high-passed noise, level ~ unload * (0.3 + 0.7 speed)
      const wn = bq(bqp, B_WIND2, bq(bqp, B_WIND1, rnd(rs)));
      gust += aGust * (rnd(rs) - gust);
      const wind = wn * uF * (0.3 + 0.7 * spd) * (1 + 0.8 * gust) * 0.5;
      bus[i] += scrLvl * trem * (SCR_PAIR * pair + SCR_HOLLOW * hollow) + SCR_WIND * wind;
    }
    this.dlSw = w; this.scrCl = cl; this.scrP1 = p1; this.scrP2 = p2; this.scrTr = tr; this.gust = gust;
  }

  // ───────── splashdown: 45..90 Hz hull slam + water thump ─────────
  layerSlam(m) {
    const rs = this.rs, isr = this.isr, bus = this.kBus, st0 = this.stB, amp = this.sAmp, aT = this.aThump;
    let ph = this.sPh, t1 = this.thump1, t2 = this.thump2;
    for (let i = 0; i < m; i++) {
      const t = st0 + i * isr;
      const f = 45 + 45 * Math.exp(-t * (1 / 0.045));
      ph += f * isr; if (ph >= 1) ph -= 1;
      const env = (1 - Math.exp(-t * (1 / 0.003))) * Math.exp(-t * (1 / 0.12));
      const th = Math.exp(-t * (1 / 0.06)) * (1 - Math.exp(-t * (1 / 0.0008)));
      t1 += aT * (rnd(rs) - t1);
      t2 += aT * (t1 - t2);
      bus[i] += amp * (SLAM_SUB * env * sinp(ph) + SLAM_NOISE * th * t2);
    }
    this.sPh = ph; this.thump1 = t1; this.thump2 = t2;
  }

  // ───────── Overdrive rising edge: 55 Hz drop punch + hydraulic whine ─────────
  layerBoost(m) {
    const rs = this.rs, isr = this.isr, bus = this.kBus, bt0 = this.btB, kDop = this.kDop, fmax = this.fmax;
    let pPh = this.pPh, hPh = this.hPh, hAm = this.hAm;
    for (let i = 0; i < m; i++) {
      const t = bt0 + i * isr;
      // sub-bass punch: 110 -> 55 Hz dive
      if (t < 0.56) {
        const fp = 55 * (1 + Math.exp(-t * (1 / 0.09)));
        pPh += fp * isr; if (pPh >= 1) pPh -= 1;
        let env = (1 - Math.exp(-t * (1 / 0.004))) * (t < 0.12 ? 1 : Math.exp(-(t - 0.12) * (1 / 0.1)));
        if (t > 0.5) env *= (0.56 - t) * (1 / 0.06);
        let ph2 = pPh * 2; ph2 -= ph2 | 0;
        bus[i] += PUNCH * env * (sinp(pPh) + 0.3 * sinp(ph2));
      }
      // hydraulic whine 300 -> 1200 Hz over 0..0.30 s
      if (t < 0.36) {
        let fh = 300 * Math.pow(4, t * (1 / 0.3)) * kDop[i];
        if (fh > fmax) fh = fmax;
        hPh += fh * isr; if (hPh >= 1) hPh -= 1;
        hAm += 41 * isr; if (hAm >= 1) hAm -= 1;
        let h2 = hPh * 2; h2 -= h2 | 0;
        let env = 1 - Math.exp(-t * (1 / 0.02));
        if (t > 0.3) env *= (0.36 - t) * (1 / 0.06);
        bus[i] += HYDRO * env * (0.75 + 0.25 * sinp(hAm)) * (sinp(hPh) + 0.12 * sinp(h2) + 0.04 * rnd(rs));
      }
    }
    this.pPh = pPh; this.hPh = hPh; this.hAm = hAm;
  }

  // ───────── metallic latch clank at 0.30 s after the rising edge ─────────
  layerClank(m) {
    const rs = this.rs, isr = this.isr, bus = this.kBus, bt0 = this.btB, kDop = this.kDop, fmax = this.fmax;
    const cph = this.cph, cenv = this.cenv, cdec = this.cdec;
    let clickPrev = this.clickPrev;
    for (let i = 0; i < m; i++) {
      if (!this.clankDone && bt0 + i * isr >= 0.3) {
        this.clankDone = true;
        for (let k = 0; k < 5; k++) { cenv[k] = CLANK_A[k]; cph[k] = 0; }
      }
      if (cenv[0] > 1e-4) {
        const dop = kDop[i];
        let c = 0;
        for (let k = 0; k < 5; k++) {
          let f = CLANK_F[k] * dop;
          if (f > fmax) f = fmax;
          let p = cph[k] + f * isr; if (p >= 1) p -= 1;
          cph[k] = p;
          c += cenv[k] * sinp(p);
          cenv[k] *= cdec[k];
        }
        const ck = rnd(rs);
        c += 4.5 * (ck - clickPrev) * cenv[4];
        clickPrev = ck;
        bus[i] += CLANK * c;
      }
    }
    if (cenv[0] <= 1e-4 && cenv[0] > 0) cenv.fill(0);
    this.clickPrev = clickPrev;
  }

  // ───────── Overdrive roar (+ turbine-like whine layered on every class) ─────────
  layerRoar(m) {
    const rs = this.rs, bqp = this.bq, isr = this.isr, bus = this.kBus, fmax = this.fmax, aFlut = this.aFlut;
    const kBenv = this.kBenv, kSpd = this.kSpd, kTr = this.kTr, kBP = this.kBP, kDop = this.kDop;
    let flut = this.flut, p1 = this.bwP1, p2 = this.bwP2;
    for (let i = 0; i < m; i++) {
      const nz = rnd(rs);
      flut += aFlut * (rnd(rs) - flut);
      const r = bq(bqp, B_ROAR1, nz) + 0.85 * bq(bqp, B_ROAR2, nz);
      const tr = kTr[i] > 1.2 ? 1.2 : kTr[i];
      let wf = (1500 + 2600 * tr + 500 * kBP[i]) * kDop[i];
      if (wf > fmax * 0.9) wf = fmax * 0.9;
      p1 += wf * isr; if (p1 >= 1) p1 -= 1;
      p2 += wf * 1.5 * isr; if (p2 >= 1) p2 -= 1;
      const wh = 0.6 * sinp(p1) + 0.28 * sinp(p2);
      bus[i] += kBenv[i] * ((0.75 + 0.25 * kSpd[i]) * ROAR * r + BWHINE * wh);
    }
    this.flut = flut; this.bwP1 = p1; this.bwP2 = p2;
  }

  // ───────── spool-down whistle on the falling edge ─────────
  layerWhistle(m) {
    const isr = this.isr, bus = this.kBus, ft0 = this.ftB, kDop = this.kDop, fmax = this.fmax;
    let p0 = this.wPh0, p1 = this.wPh1;
    for (let i = 0; i < m; i++) {
      const t = ft0 + i * isr;
      let fw = (600 + 4400 * Math.exp(-t * (1 / 0.3))) * kDop[i];
      if (fw > fmax) fw = fmax;
      p0 += fw * isr; if (p0 >= 1) p0 -= 1;
      p1 += fw * 1.0072 * isr; if (p1 >= 1) p1 -= 1;
      let env = Math.exp(-t * (1 / 0.42)) * (1 - Math.exp(-t * (1 / 0.003)));
      if (t > 1.5) env *= (1.75 - t) * (1 / 0.25);
      bus[i] += WHISTLE * env * (sinp(p0) + 0.8 * sinp(p1));
    }
    this.wPh0 = p0; this.wPh1 = p1;
  }

  /** gain, hard soft-limit, NaN / blow-up guard */
  finish(o, pos, m) {
    const bus = this.kBus, kGain = this.kGain;
    let bad = false;
    for (let i = 0; i < m; i++) {
      const x = bus[i] * kGain[i];
      if (!(x > -1e4 && x < 1e4)) {
        bad = true;
        o[pos + i] = 0;
      } else {
        o[pos + i] = OUT_CEIL * sclip(x * INV_CEIL);
      }
    }
    if (bad) this.wake();
  }
}

// level constants (calibrated by measurement; see tests/audio-engine-worklet.test.ts)
const OUT_CEIL = 0.95;
const INV_CEIL = 1 / OUT_CEIL;
const TRIM_V8 = 0.27, V8_COMB = 0.85, V8_RUM = 1.0, V8_WHINE = 0.9, V8_POP = 1.2;
const TRIM_V12 = 0.235, V12_COMB = 0.85, V12_INTAKE = 1.0, V12_ROAR = 1.0, V12_RUM = 1.0;
const TRIM_TB = 0.56, TB_WHINE = 0.8, TB_JET = 1.1, TB_RUM = 1.0;
const V12_RATIO = [1, 1.0048, 0.9953, 1.0107];
const TB_AMP = [0.3, 0.2, 0.12, 0.1, 0.05, 0.06];
const V12_AMP = [0.34, 0.28, 0.28, 0.22];
const SCR_PAIR = 0.6, SCR_HOLLOW = 3.6, SCR_WIND = 0.55;
const SLAM_SUB = 0.8, SLAM_NOISE = 4.0;
const PUNCH = 0.5, HYDRO = 0.16, CLANK = 0.22, ROAR = 1.7, BWHINE = 0.05, WHISTLE = 0.38;

// ═════════════════════════════════════ sw-spray ═════════════════════════════════════
//
// Hull-carve / water-spray bed. Per channel (independent noise => decorrelated stereo):
//   pink -> band-pass ~350 Hz (churn)   white -> band-pass ~2.4 kHz (chine hiss)   + faint lap, + airborne rush.
// Level / pan targets are recomputed per block and ramped linearly across it.

const SB_CH = 0, SB_HS = 7, SB_AH = 14, SB_AL = 21, SB_CHAN = 28; // per-channel biquad bank (7 doubles each), channel stride 28

class SwSpray extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return SPRAY_DESC;
  }

  constructor(options) {
    super(options);
    const po = options && options.processorOptions;
    let seed = 1;
    if (po && typeof po.seed === 'number' && po.seed === po.seed && Math.abs(po.seed) < 1e15) seed = Math.floor(po.seed);
    const sr = sampleRate;
    this.sr = sr;
    this.isr = 1 / sr;
    this.rs = new Int32Array(1);
    this.rs[0] = mixSeed(seed ^ 0x5bd1e995);
    this.bq = new Float64Array(SB_CHAN * 2);
    this.dsc = new Float64Array(4);
    this.dsc[2] = sr;
    this.rd = new Float64Array(8);
    this.pk = new Float64Array(14); // pink state per channel
    this.lap = new Float64Array(4); // lap-of-water filter states [L1, L2, R1, R2]
    this.sg = new Float64Array(8); // current gains per channel [churn, hiss, lap, air] x2
    this.sd = new Float64Array(8); // per-sample gain increments
    this.sL = new Float64Array(BLK);
    this.sR = new Float64Array(BLK);
    // control-rate (once per block) smoothing coefficients
    const blkT = BLK / sr;
    this.cSpd = 1 - Math.exp(-blkT / 0.04);
    this.cSteer = 1 - Math.exp(-blkT / 0.08);
    this.cImm = 1 - Math.exp(-blkT / 0.05);
    this.cAirAtk = 1 - Math.exp(-blkT / 0.025);
    this.cAirRel = 1 - Math.exp(-blkT / 0.07);
    this.aLap = onePoleF(190, sr);
    this.aGain = onePoleA(0.02, sr);
    this.aGust = onePoleA(0.25, sr);
    this.fadeInc = 1 / (0.02 * sr);
    this.tSpd = 0; this.tSteer = 0; this.tImm = 1; this.tAir = 0; this.tGain = 1;
    this.asleep = true; // starts asleep; the first audible quantum wakes it cleanly
    this.resetState();
  }

  resetState() {
    this.bq.fill(0);
    this.pk.fill(0);
    this.lap.fill(0);
    this.sg.fill(0);
    this.sd.fill(0);
    this.sL.fill(0);
    this.sR.fill(0);
    this.spdS = this.tSpd; this.steerS = this.tSteer; this.immS = this.tImm; this.airS = this.tAir;
    this.gS = 0; this.fade = 0;
    this.lapPh = 0; this.lapPh2 = 0.37; this.gust = 0; this.swell = 0.55;
    this.primed = false;
    this.actC = 0; this.actH = 0; this.actA = 0;
    const dsc = this.dsc;
    for (let c = 0; c < 2; c++) {
      const o = c * SB_CHAN;
      dsc[0] = 350; dsc[1] = 1.3; bqBP(this.bq, o + SB_CH, dsc);
      dsc[0] = 2400; dsc[1] = 2.2; bqBP(this.bq, o + SB_HS, dsc);
      dsc[0] = 900; dsc[1] = 0.7; bqHP(this.bq, o + SB_AH, dsc);
      dsc[0] = 7000; dsc[1] = 0.7; bqLP(this.bq, o + SB_AL, dsc);
    }
  }

  wake() {
    this.resetState();
    this.gS = this.tGain;
    this.fade = 0;
    this.asleep = false;
  }

  /** once per block: smooth the params, compute per-channel gain targets (ramped across the block) and band centres */
  control() {
    const bqp = this.bq, dsc = this.dsc, sg = this.sg, sd = this.sd;
    this.spdS += this.cSpd * (this.tSpd - this.spdS);
    this.steerS += this.cSteer * (this.tSteer - this.steerS);
    this.immS += this.cImm * (this.tImm - this.immS);
    this.airS += (this.tAir > this.airS ? this.cAirAtk : this.cAirRel) * (this.tAir - this.airS);
    const spd = this.spdS, steer = this.steerS, imm = this.immS, air = this.airS;
    const sa = steer < 0 ? -steer : steer;
    // band centres rise a little with speed / hard carving
    const fc = 300 + 160 * spd;
    const fh = 2400 * (1 + 0.15 * spd + 0.08 * sa);
    const wet = imm * (1 - air);
    const churn = SP_CHURN * spd * wet;
    const hiss = SP_HISS * Math.pow(spd, 1.8) * (1 + 0.6 * sa) * wet;
    const lap = SP_LAP * (0.5 + 0.5 * imm) * (1 - air);
    const airL = SP_AIR * air * Math.pow(spd, 1.2);
    // panning: the image follows steer, with a little extra level on the side being carved into
    const ang = (0.7 * steer + 1) * 0.7853981633974483;
    const gl = 1.4142135623730951 * Math.cos(ang) * (1 + 0.12 * (steer < 0 ? -steer : 0));
    const gr = 1.4142135623730951 * Math.sin(ang) * (1 + 0.12 * (steer > 0 ? steer : 0));
    const blk = BLK;
    // targets: [churn, hiss, lap, air] for L then R
    const t0 = churn * gl, t1 = hiss * gl, t2 = lap * (0.8 + 0.2 * gl), t3 = airL * (0.7 + 0.3 * gl);
    const t4 = churn * gr, t5 = hiss * gr, t6 = lap * (0.8 + 0.2 * gr), t7 = airL * (0.7 + 0.3 * gr);
    if (!this.primed) {
      sg[0] = t0; sg[1] = t1; sg[2] = t2; sg[3] = t3; sg[4] = t4; sg[5] = t5; sg[6] = t6; sg[7] = t7;
      this.primed = true;
    }
    const inv = 1 / blk;
    sd[0] = (t0 - sg[0]) * inv; sd[1] = (t1 - sg[1]) * inv; sd[2] = (t2 - sg[2]) * inv; sd[3] = (t3 - sg[3]) * inv;
    sd[4] = (t4 - sg[4]) * inv; sd[5] = (t5 - sg[5]) * inv; sd[6] = (t6 - sg[6]) * inv; sd[7] = (t7 - sg[7]) * inv;
    // gate layers that are fully off (also keeps their filters from running)
    this.actC = churn > 1e-5 || sg[0] > 1e-5 || sg[4] > 1e-5 ? 1 : 0;
    this.actH = hiss > 1e-5 || sg[1] > 1e-5 || sg[5] > 1e-5 ? 1 : 0;
    this.actA = airL > 1e-5 || sg[3] > 1e-5 || sg[7] > 1e-5 ? 1 : 0;
    // slow lap swell
    this.lapPh += 0.31 * BLK * this.isr; if (this.lapPh >= 1) this.lapPh -= 1;
    this.lapPh2 += 0.83 * BLK * this.isr; if (this.lapPh2 >= 1) this.lapPh2 -= 1;
    this.swell = 0.55 + 0.3 * sinp(this.lapPh) + 0.15 * sinp(this.lapPh2);
    for (let c = 0; c < 2; c++) {
      const o = c * SB_CHAN;
      dsc[0] = fc; dsc[1] = 1.3; bqBP(bqp, o + SB_CH, dsc);
      dsc[0] = fh; dsc[1] = 2.2; bqBP(bqp, o + SB_HS, dsc);
    }
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const oL = out[0];
    const n = oL.length;
    if (n === 0) return true;
    const nch = out.length;

    const rd = this.rd;
    readInto(rd, 4, parameters, 'gain', 1, 0, 2);
    this.tGain = rd[4];
    if (this.tGain <= 0 && this.gS < 1e-4) {
      for (let c = 0; c < nch; c++) out[c].fill(0);
      this.asleep = true;
      this.gS = 0;
      return true;
    }
    readInto(rd, 0, parameters, 'speed', 0, 0, 1);
    readInto(rd, 1, parameters, 'steer', 0, -1, 1);
    readInto(rd, 2, parameters, 'immersion', 1, 0, 1);
    readInto(rd, 3, parameters, 'air', 0, 0, 1);
    this.tSpd = rd[0]; this.tSteer = rd[1]; this.tImm = rd[2]; this.tAir = rd[3];
    if (this.asleep) this.wake();

    const oR = nch > 1 ? out[1] : oL;
    let pos = 0;
    while (pos < n) {
      const m = n - pos < BLK ? n - pos : BLK;
      this.control();
      this.chanWater(0, m);
      this.chanWater(1, m);
      if (this.actA !== 0) { this.chanAir(0, m); this.chanAir(1, m); }
      this.finish(oL, oR, pos, m, nch > 1);
      pos += m;
    }
    for (let c = 2; c < nch; c++) out[c].set(oL);
    return true;
  }

  /** churn + hiss + lap for one channel -> sL / sR (overwrites) */
  chanWater(c, m) {
    const rs = this.rs, bqp = this.bq, sg = this.sg, sd = this.sd, pk = this.pk, lap = this.lap;
    const buf = c === 0 ? this.sL : this.sR;
    const bo = c * SB_CHAN, gi = c * 4, po = c * 7, lo = c * 2;
    const actC = this.actC !== 0, actH = this.actH !== 0, aLap = this.aLap, swell = this.swell;
    const dC = sd[gi], dH = sd[gi + 1], dL = sd[gi + 2];
    let gC = sg[gi], gH = sg[gi + 1], gL = sg[gi + 2];
    let b0 = pk[po], b1 = pk[po + 1], b2 = pk[po + 2], b3 = pk[po + 3], b4 = pk[po + 4], b5 = pk[po + 5], b6 = pk[po + 6];
    let l1 = lap[lo], l2 = lap[lo + 1];
    for (let i = 0; i < m; i++) {
      gC += dC; gH += dH; gL += dL;
      let v = 0;
      if (actC) {
        // wake churn: Kellet pink noise (inlined) -> ~350 Hz band-pass
        const w = rnd(rs);
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        const pnk = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
        v += gC * bq(bqp, bo + SB_CH, pnk);
      }
      if (actH) v += gH * bq(bqp, bo + SB_HS, rnd(rs)); // sharp chine hiss: white -> ~2.4 kHz band-pass
      // very faint lap of water: heavily low-passed noise with a slow swell
      l1 += aLap * (rnd(rs) - l1);
      l2 += aLap * (l1 - l2);
      v += gL * swell * l2;
      buf[i] = v;
    }
    sg[gi] = gC; sg[gi + 1] = gH; sg[gi + 2] = gL;
    pk[po] = b0; pk[po + 1] = b1; pk[po + 2] = b2; pk[po + 3] = b3; pk[po + 4] = b4; pk[po + 5] = b5; pk[po + 6] = b6;
    lap[lo] = l1; lap[lo + 1] = l2;
  }

  /** airborne: faint rushing-air layer, added to sL / sR */
  chanAir(c, m) {
    const rs = this.rs, bqp = this.bq, sg = this.sg, sd = this.sd;
    const buf = c === 0 ? this.sL : this.sR;
    const bo = c * SB_CHAN, gi = c * 4 + 3;
    const dA = sd[gi];
    let gA = sg[gi];
    const aGust = this.aGust;
    let gust = this.gust;
    for (let i = 0; i < m; i++) {
      gA += dA;
      gust += aGust * (rnd(rs) - gust);
      buf[i] += gA * (1 + 40 * gust) * bq(bqp, bo + SB_AL, bq(bqp, bo + SB_AH, rnd(rs)));
    }
    sg[gi] = gA;
    this.gust = gust;
  }

  finish(oL, oR, pos, m, stereo) {
    const sL = this.sL, sR = this.sR;
    const aGain = this.aGain, tGain = this.tGain, fadeInc = this.fadeInc;
    let gS = this.gS, fade = this.fade, bad = false;
    for (let i = 0; i < m; i++) {
      gS += aGain * (tGain - gS);
      fade += fadeInc;
      if (fade > 1) fade = 1;
      const g = gS * fade;
      const l = sL[i] * g, r = sR[i] * g;
      if (!(l > -1e4 && l < 1e4 && r > -1e4 && r < 1e4)) {
        bad = true;
        oL[pos + i] = 0;
        if (stereo) oR[pos + i] = 0;
      } else {
        oL[pos + i] = SP_CEIL * sclip(l * SP_INV);
        if (stereo) oR[pos + i] = SP_CEIL * sclip(r * SP_INV);
      }
    }
    this.gS = gS;
    this.fade = fade;
    if (bad) this.wake();
  }
}

const SP_CEIL = 0.78;
const SP_INV = 1 / SP_CEIL;
const SP_CHURN = 1.25, SP_HISS = 0.7, SP_LAP = 0.5, SP_AIR = 0.25;

registerProcessor('sw-engine', SwEngine);
registerProcessor('sw-spray', SwSpray);
