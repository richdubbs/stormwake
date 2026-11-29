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

function readParam(parameters, name, def, lo, hi) {
  const a = parameters[name];
  if (a === undefined || a === null || a.length === 0) return def;
  const v = a[0];
  if (v !== v) return def;
  return v < lo ? lo : v > hi ? hi : v;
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
function bqLP(c, o, fc, q, sr) {
  const w = (TAU * clampN(fc, 10, sr * 0.45)) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 / (1 + al);
  c[o] = (1 - cs) * 0.5 * a0;
  c[o + 1] = (1 - cs) * a0;
  c[o + 2] = c[o];
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
function bqHP(c, o, fc, q, sr) {
  const w = (TAU * clampN(fc, 10, sr * 0.45)) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 / (1 + al);
  c[o] = (1 + cs) * 0.5 * a0;
  c[o + 1] = -(1 + cs) * a0;
  c[o + 2] = c[o];
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
/** band-pass, constant 0 dB peak gain */
function bqBP(c, o, fc, q, sr) {
  const w = (TAU * clampN(fc, 10, sr * 0.45)) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 / (1 + al);
  c[o] = al * a0;
  c[o + 1] = 0;
  c[o + 2] = -al * a0;
  c[o + 3] = -2 * cs * a0;
  c[o + 4] = (1 - al) * a0;
}
function bqLS(c, o, fc, gainDb, sr) {
  const w = (TAU * clampN(fc, 10, sr * 0.45)) / sr;
  const cs = Math.cos(w);
  const A = Math.pow(10, gainDb / 40);
  const s = 2 * Math.sqrt(A) * (Math.sin(w) / (2 * 0.7071));
  const a0 = 1 / (A + 1 + (A - 1) * cs + s);
  c[o] = A * (A + 1 - (A - 1) * cs + s) * a0;
  c[o + 1] = 2 * A * (A - 1 - (A + 1) * cs) * a0;
  c[o + 2] = A * (A + 1 - (A - 1) * cs - s) * a0;
  c[o + 3] = -2 * (A - 1 + (A + 1) * cs) * a0;
  c[o + 4] = (A + 1 + (A - 1) * cs - s) * a0;
}
function bqHS(c, o, fc, gainDb, sr) {
  const w = (TAU * clampN(fc, 10, sr * 0.45)) / sr;
  const cs = Math.cos(w);
  const A = Math.pow(10, gainDb / 40);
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
    this.slamAmpDec = Math.exp(-1 / (0.12 * sr));
    this.thumpDec = Math.exp(-1 / (0.06 * sr));
    this.aThump = onePoleF(380, sr);
    this.aGust = onePoleA(0.06, sr);
    this.aFlut = onePoleF(14, sr);
    this.aWob = onePoleF(7, sr);
    this.cdec = new Float64Array(5);
    for (let i = 0; i < 5; i++) this.cdec[i] = Math.exp(-1 / (CLANK_TAU[i] * sr));

    // storage
    this.bq = new Float64Array(B_NSLOT);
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
    this.tbRatio = 1.5 + 0.0037 + 0.002 * rnd(rs);
    this.initPh = new Float64Array(16);
    for (let i = 0; i < 16; i++) this.initPh[i] = 0.5 + 0.5 * rnd(rs);

    // targets (set every quantum)
    this.tRpm = 900; this.tThr = 0; this.tSpd = 0; this.tLoad = 1; this.tUn = 0; this.tDop = 1; this.tGain = 1;
    this.tCls = 0; this.tSlamE = 0;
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
    // smoothed params
    this.rpmS = this.tRpm; this.thrS = this.tThr; this.spdS = this.tSpd; this.loadS = this.tLoad;
    this.dopS = this.tDop; this.gS = 0; this.fade = 0;
    this.uF = this.tUn; this.uS = this.tUn; this.scrSw = this.tUn;
    this.dip = 0; this.dipS = 0; this.slamEnv = 0;
    this.bEnv = 0; this.bP = 0;
    const c = clampN(Math.round(this.tCls), 0, 2);
    this.gv[0] = c === 0 ? 1 : 0; this.gv[1] = c === 1 ? 1 : 0; this.gv[2] = c === 2 ? 1 : 0;
    // event clocks
    this.bt = 99; this.ft = 99; this.st = 99; this.sAmp = 0; this.sPh = 0; this.clankDone = true;
    this.clickPrev = 0; this.pPh = 0; this.hPh = 0; this.hPh2 = 0; this.hAm = 0; this.wPh0 = 0; this.wPh1 = 0;
    this.thump1 = 0; this.thump2 = 0;
    // voice 0 (V8)
    this.v8p0 = this.initPh[0]; this.v8slot = 0; this.v8ampT = 1; this.v8amp = 1; this.v8offT = 0; this.v8off = 0;
    this.v8pa = this.initPh[1]; this.v8pb = this.initPh[2]; this.v8ph = this.initPh[3]; this.v8pl = this.initPh[4];
    this.v8dc = 0; this.v8cl = 0; this.dl8w = 0; this.v8r1 = 0; this.v8r2 = 0; this.scPh = 0; this.scPh2 = 0;
    this.v8ampD = 0.2; this.v8jitD = 0.03; this.v8g = 0.45; this.v8rumG = 0.1; this.v8scA = 0.02;
    this.v8bias0 = sclip(0.32);
    this.crT = 0; this.popE = 0; this.thrFa = this.tThr; this.thrSl = this.tThr;
    // voice 1 (V12)
    for (let i = 0; i < 4; i++) this.v12p[i] = this.initPh[5 + i];
    this.v12cy = this.initPh[9]; this.v12dc = 0; this.v12cl = 0; this.dl12w = 0; this.v12r1 = 0; this.v12r2 = 0;
    this.v12g = 0.3; this.v12In = 0.1; this.v12Ro = 0.1; this.v12bias0 = sclip(0.06);
    // voice 2 (turbine)
    this.tbA = this.initPh[10]; this.tbB = this.initPh[11]; this.tbC = this.initPh[12]; this.tbWob = 0;
    this.tbr1 = 0; this.tbr2 = 0; this.tbLfo = this.initPh[13]; this.tbJet = 0.2; this.tbWh = 0.15;
    // scream / wind
    this.scrOn = false; this.scrF = 3000; this.scrP1 = 0; this.scrP2 = 0; this.scrTr = 0; this.dlSw = 0; this.scrCl = 0; this.gust = 0;
    // roar / boost whine
    this.roarOn = false; this.flut = 0; this.bwP1 = 0; this.bwP2 = 0;
    this.lastSeq = 0; this.prevBoost = false;
    // static filters
    const sr = this.sr;
    bqLP(this.bq, B_V8PRE, 4300, 0.7, sr);
    bqLP(this.bq, B_V12PRE, 7000, 0.7, sr);
    bqBP(this.bq, B_CRACK, 950, 0.9, sr);
    bqHP(this.bq, B_WIND1, 1700, 0.7, sr);
    bqHP(this.bq, B_WIND2, 1700, 0.7, sr);
    bqLP(this.bq, B_SLAMLP, 16000, 0.7, sr);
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
    const sr = this.sr, bqp = this.bq;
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
    bqLS(bqp, B_LS, 170, 3.8 * loadEff - 1.6 * (1 - loadEff), sr);
    bqHS(bqp, B_HS, 3200, -4.5 * loadEff + 2.5 * (1 - loadEff), sr);
    bqLP(bqp, B_LPT, this.slamEnv > 0 ? 16000 * Math.pow(0.07, this.slamEnv) : 16000, 0.7, sr);

    // ----- class voices
    const gv = this.gv;
    if (gv[0] > 0) {
      const low = 1 - smooth01((rpmC - 1500) / 4500);
      this.v8ampD = 0.1 + 0.3 * low;
      this.v8jitD = 0.012 + 0.05 * low;
      this.v8g = 0.22 + 0.12 * thr;
      this.v8rumG = 0.12 + 0.2 * thr;
      this.v8scA = (0.012 + 0.05 * thr * (0.3 + 0.7 * tRpm)) * smooth01(rpmC / 800);
    }
    if (gv[1] > 0) {
      const fc = (600 + 2900 * Math.min(1, tRpm)) * dop;
      bqBP(bqp, B_INTAKE, fc, 8 + 4 * thr, sr);
      bqBP(bqp, B_RAMJET, (700 + 1800 * thr) * dop, 0.9, sr);
      this.v12In = 0.9 * (0.1 + 0.28 * thr * (0.5 + 0.5 * tRpm));
      this.v12Ro = 0.9 * (thr * Math.sqrt(thr)) * (0.5 + 0.5 * spd) * 0.42;
      this.v12g = 0.3 + 0.1 * thr;
    }
    if (gv[2] > 0) {
      const thrust = 0.15 + 0.55 * thr + 0.3 * spd;
      bqLP(bqp, B_JET, 500 + 5500 * thrust, 0.9, sr);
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
      bqBP(bqp, B_SCR, this.scrF, 3, sr);
    } else if (this.scrOn) {
      this.scrOn = false;
    }

    // ----- Overdrive roar
    if (this.bEnv > 0.001) {
      if (!this.roarOn) { this.roarOn = true; bqZero(bqp, B_ROAR1); bqZero(bqp, B_ROAR2); }
      const fl = 1 + 4.5 * this.flut;
      bqBP(bqp, B_ROAR1, 1900 * fl * dop, 3, sr);
      bqBP(bqp, B_ROAR2, 3300 * (1 + 0.5 * (fl - 1)) * dop, 4, sr);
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

    // ----- read + sanitise params
    this.tRpm = readParam(parameters, 'rpm', 900, 0, 16000);
    this.tThr = readParam(parameters, 'throttle', 0, 0, 1);
    this.tSpd = readParam(parameters, 'speed', 0, 0, 1);
    this.tLoad = readParam(parameters, 'load', 1, 0, 1);
    this.tUn = readParam(parameters, 'unload', 0, 0, 1);
    this.tDop = readParam(parameters, 'doppler', 1, 0.25, 4);
    this.tGain = readParam(parameters, 'gain', 1, 0, 2);
    const boost = readParam(parameters, 'boost', 0, 0, 1);
    this.tCls = readParam(parameters, 'cls', 0, 0, 2);
    const seq = Math.round(readParam(parameters, 'slamSeq', 0, 0, 1e6));
    const slamE = readParam(parameters, 'slamEnergy', 0, 0, 1);
    const boostOn = boost > 0.5;

    // ----- silent-voice fast path: gain 0 and the smoothed gain has fallen away
    if (this.tGain <= 0 && this.gS < 1e-4) {
      for (let c = 0; c < nch; c++) out[c].fill(0);
      this.asleep = true;
      // keep the smoothed state valid (so waking is clean) and keep edge detectors in sync (no stale events)
      this.rpmS = this.tRpm; this.thrS = this.tThr; this.spdS = this.tSpd; this.loadS = this.tLoad;
      this.dopS = this.tDop; this.uF = this.tUn; this.uS = this.tUn; this.scrSw = this.tUn;
      this.lastSeq = seq; this.prevBoost = boostOn; this.gS = 0;
      return true;
    }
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
      this.render(o0, pos, m);
      pos += m;
    }
    for (let c = 1; c < nch; c++) out[c].set(o0);
    return true;
  }

  render(o, pos, m) {
    const isr = this.isr, sr = this.sr, bqp = this.bq, rs = this.rs, gv = this.gv;
    const boostOn = this.boostOn;
    const cls = this.tCls < 0.5 ? 0 : this.tCls < 1.5 ? 1 : 2;
    const xfStep = this.xfStep;
    const fmax = this.fmax;
    const tUn = this.tUn;

    for (let i = 0; i < m; i++) {
      // ---- param smoothing
      this.rpmS += this.aRpm * (this.tRpm - this.rpmS);
      this.thrS += this.aThr * (this.tThr - this.thrS);
      this.spdS += this.aSpd * (this.tSpd - this.spdS);
      this.loadS += this.aLoad * (this.tLoad - this.loadS);
      this.dopS += this.aDop * (this.tDop - this.dopS);
      this.gS += this.aGain * (this.tGain - this.gS);
      const uF = (this.uF += (tUn > this.uF ? this.aUatk : this.aUrel) * (tUn - this.uF));
      this.uS += this.aUslow * (uF - this.uS);
      this.scrSw += this.aScrSw * (uF - this.scrSw);
      this.dip *= this.dipDec;
      this.dipS += this.aDip * (this.dip - this.dipS);
      this.slamEnv *= this.slamDec;
      const roarT = boostOn && this.bt >= 0.33 ? 1 : 0; // the roar lights up right after the 0.30 s latch clank
      this.bEnv += (roarT ? this.aBatk : this.aBrel) * (roarT - this.bEnv);
      this.bP += (boostOn ? this.aBP : this.aBPrel) * ((boostOn ? 1 : 0) - this.bP);
      this.bt += isr; this.ft += isr; this.st += isr;
      if (this.bt > 99) this.bt = 99;
      if (this.ft > 99) this.ft = 99;
      if (this.st > 99) this.st = 99;
      this.fade += this.fadeInc;
      if (this.fade > 1) this.fade = 1;
      this.thrFa += this.aThrFast * (this.tThr - this.thrFa);
      this.thrSl += this.aThrSlow * (this.tThr - this.thrSl);

      const thr = this.thrS, spd = this.spdS, dop = this.dopS;
      const bEnv = this.bEnv;

      // ---- effective rpm: unload flare (+2400 with a little overshoot) and slam load-dip
      const flare = 2400 * (uF + 0.14 * Math.max(0, uF - this.uS));
      let rpmEff = (this.rpmS + flare) * (1 - this.dipS);
      if (rpmEff < 0) rpmEff = 0;
      const tRpm = clampN((rpmEff - 900) / 8600, 0, 1.4);
      const run = smooth01((rpmEff - 150) / 550);

      // ---- class crossfade
      for (let k = 0; k < 3; k++) {
        const g = gv[k];
        if (k === cls) { if (g < 1) gv[k] = g + xfStep > 1 ? 1 : g + xfStep; }
        else if (g > 0) gv[k] = g - xfStep < 0 ? 0 : g - xfStep;
      }

      // ---- engine core (mix of active class voices)
      let core = 0;
      if (gv[0] > 0) {
        const g = gv[0];
        let dt = (rpmEff * dop) / 15 * isr; // firing Hz = rpm/60*4 -> /sr
        if (dt > 0.4) dt = 0.4;
        core += g * (1.5 - 0.5 * g * g) * this.voiceV8(dt, tRpm, thr, spd, rpmEff, dop) * run;
      }
      if (gv[1] > 0) {
        const g = gv[1];
        let dt = (rpmEff * dop) / 10 * isr; // firing Hz = rpm/60*6
        if (dt > 0.4) dt = 0.4;
        core += g * (1.5 - 0.5 * g * g) * this.voiceV12(dt, tRpm, thr, spd, dop) * run;
      }
      if (gv[2] > 0) {
        const g = gv[2];
        core += g * (1.5 - 0.5 * g * g) * this.voiceTurbine(tRpm, thr, spd, dop) * run;
      }
      core = bq(bqp, B_LS, core);
      core = bq(bqp, B_HS, core);
      core = bq(bqp, B_LPT, core);

      let bus = core;

      // ---- prop cavitation: hollow scream + rushing wind (bypass the load EQ)
      if (this.scrOn) {
        const nz = rnd(rs);
        // hollow, comb-resonant noise
        const D = clampN(sr / this.scrF, 2, this.maxD);
        const del = readFrac(this.dlS, this.dlMask, this.dlSw, D);
        this.scrCl += 0.55 * (del - this.scrCl);
        const cin = nz * 0.12 + this.scrCl * 0.9;
        this.dlS[this.dlSw] = cin;
        this.dlSw = (this.dlSw + 1) & this.dlMask;
        const hollow = bq(bqp, B_SCR, cin);
        // inharmonic sine pair sweeping up
        const sw = 0.5 * uF + 0.5 * this.scrSw;
        const f1 = Math.min((2400 + 1500 * sw) * dop, fmax);
        const f2 = Math.min(f1 * 1.376, fmax);
        this.scrP1 += f1 * isr; if (this.scrP1 >= 1) this.scrP1 -= 1;
        this.scrP2 += f2 * isr; if (this.scrP2 >= 1) this.scrP2 -= 1;
        this.scrTr += 31 * isr; if (this.scrTr >= 1) this.scrTr -= 1;
        const trem = 0.8 + 0.2 * sinp(this.scrTr);
        const pair = 0.5 * sinp(this.scrP1) + 0.32 * sinp(this.scrP2);
        const scrLvl = uF * (0.55 + 0.45 * thr);
        // rushing wind: high-passed noise, level ~ unload * (0.3 + 0.7 speed)
        const wn = bq(bqp, B_WIND2, bq(bqp, B_WIND1, rnd(rs)));
        this.gust += this.aGust * (rnd(rs) - this.gust);
        const wind = wn * uF * (0.3 + 0.7 * spd) * (1 + 0.8 * this.gust) * 0.5;
        bus += scrLvl * trem * (SCR_PAIR * pair + SCR_HOLLOW * hollow) + SCR_WIND * wind;
      }

      // ---- splashdown: hull slam sub + water thump
      if (this.st < 0.9) {
        const t = this.st;
        const f = 45 + 45 * Math.exp(-t / 0.045);
        this.sPh += f * isr; if (this.sPh >= 1) this.sPh -= 1;
        const env = (1 - Math.exp(-t / 0.003)) * Math.exp(-t / 0.12);
        const th = Math.exp(-t / 0.06) * (1 - Math.exp(-t / 0.0008));
        this.thump1 += this.aThump * (rnd(rs) - this.thump1);
        this.thump2 += this.aThump * (this.thump1 - this.thump2);
        bus += this.sAmp * (SLAM_SUB * env * sinp(this.sPh) + SLAM_NOISE * th * this.thump2);
      }

      // ---- Overdrive
      if (this.bt < 0.8) {
        const t = this.bt;
        // 55 Hz sub-bass drop punch: 110 -> 55 Hz dive
        if (t < 0.56) {
          const fp = 55 * (1 + Math.exp(-t / 0.09));
          this.pPh += fp * isr; if (this.pPh >= 1) this.pPh -= 1;
          let env = (1 - Math.exp(-t / 0.004)) * (t < 0.12 ? 1 : Math.exp(-(t - 0.12) / 0.1));
          if (t > 0.5) env *= (0.56 - t) / 0.06;
          let ph2 = this.pPh * 2; ph2 -= ph2 | 0;
          bus += PUNCH * env * (sinp(this.pPh) + 0.3 * sinp(ph2));
        }
        // hydraulic whine 300 -> 1200 Hz over 0..0.30 s
        if (t < 0.36) {
          const fh = Math.min(300 * Math.pow(4, t / 0.3) * dop, fmax);
          this.hPh += fh * isr; if (this.hPh >= 1) this.hPh -= 1;
          this.hAm += 41 * isr; if (this.hAm >= 1) this.hAm -= 1;
          let h2 = this.hPh * 2; h2 -= h2 | 0;
          let env = 1 - Math.exp(-t / 0.02);
          if (t > 0.3) env *= (0.36 - t) / 0.06;
          bus += HYDRO * env * (0.75 + 0.25 * sinp(this.hAm)) * (sinp(this.hPh) + 0.25 * sinp(h2) + 0.05 * rnd(rs));
        }
        // metallic latch clank at 0.30 s
        if (!this.clankDone && t >= 0.3) {
          this.clankDone = true;
          for (let k = 0; k < 5; k++) { this.cenv[k] = CLANK_A[k]; this.cph[k] = 0; }
        }
      }
      if (this.cenv[0] > 1e-4) {
        let c = 0;
        for (let k = 0; k < 5; k++) {
          const f = Math.min(CLANK_F[k] * dop, fmax);
          let p = this.cph[k] + f * isr; if (p >= 1) p -= 1;
          this.cph[k] = p;
          c += this.cenv[k] * sinp(p);
          this.cenv[k] *= this.cdec[k];
        }
        const ck = rnd(rs);
        c += 4.5 * (ck - this.clickPrev) * this.cenv[4];
        this.clickPrev = ck;
        bus += CLANK * c;
      } else if (this.cenv[0] > 0) {
        this.cenv.fill(0);
      }
      if (this.roarOn) {
        const nz = rnd(rs);
        this.flut += this.aFlut * (rnd(rs) - this.flut);
        const r = bq(bqp, B_ROAR1, nz) + 0.85 * bq(bqp, B_ROAR2, nz);
        // layered turbine-like whine on every class
        const wf = Math.min((1500 + 2600 * Math.min(1.2, tRpm) + 500 * this.bP) * dop, fmax * 0.9);
        this.bwP1 += wf * isr; if (this.bwP1 >= 1) this.bwP1 -= 1;
        this.bwP2 += wf * 1.5 * isr; if (this.bwP2 >= 1) this.bwP2 -= 1;
        const wh = 0.6 * sinp(this.bwP1) + 0.28 * sinp(this.bwP2);
        bus += bEnv * ((0.75 + 0.25 * spd) * ROAR * r + BWHINE * wh);
      }
      // spool-down whistle on the falling edge
      if (this.ft < 1.75) {
        const t = this.ft;
        const fw = Math.min((600 + 4400 * Math.exp(-t / 0.3)) * dop, fmax);
        this.wPh0 += fw * isr; if (this.wPh0 >= 1) this.wPh0 -= 1;
        this.wPh1 += fw * 1.0072 * isr; if (this.wPh1 >= 1) this.wPh1 -= 1;
        let env = Math.exp(-t / 0.42) * (1 - Math.exp(-t / 0.003));
        if (t > 1.5) env *= (1.75 - t) / 0.25;
        bus += WHISTLE * env * (sinp(this.wPh0) + 0.8 * sinp(this.wPh1));
      }

      // ---- output: gain, hard soft-limit, NaN guard
      const x = bus * this.gS * this.fade;
      if (!(x > -1e4 && x < 1e4)) {
        this.wake();
        o[pos + i] = 0;
        continue;
      }
      o[pos + i] = OUT_CEIL * sclip(x * INV_CEIL);
    }
  }

  // ───────── voice 0: novice V8 / supercharged ─────────
  voiceV8(dt, tRpm, thr, spd, rpmEff, dop) {
    const rs = this.rs, bqp = this.bq, isr = this.isr;
    let p0 = this.v8p0 + dt;
    if (p0 >= 1) {
      p0 -= 1;
      const s = (this.v8slot + 1) & 7;
      this.v8slot = s;
      this.v8ampT = 1 + this.v8ampD * this.v8pat[s] + 0.03 * rnd(rs);
      this.v8offT = this.v8jitD * this.v8patJ[s];
    }
    this.v8p0 = p0;
    const aA = dt * 6 > 0.5 ? 0.5 : dt * 6;
    const aO = dt * 4 > 0.5 ? 0.5 : dt * 4;
    const amp = (this.v8amp += aA * (this.v8ampT - this.v8amp));
    const offOld = this.v8off;
    const offNew = offOld + aO * (this.v8offT - offOld);
    this.v8off = offNew;
    let dtA = dt + (offNew - offOld);
    if (dtA < 1e-6) dtA = 1e-6;
    let pa = this.v8pa + dtA;
    if (pa >= 1) pa -= 1; else if (pa < 0) pa += 1;
    this.v8pa = pa;
    const dtb = dt * this.v8det;
    let pb = this.v8pb + dtb;
    if (pb >= 1) pb -= 1;
    this.v8pb = pb;
    let ph = this.v8ph + dt * 0.5;
    if (ph >= 1) ph -= 1;
    this.v8ph = ph;
    let pl = this.v8pl + this.v8lfoInc;
    if (pl >= 1) pl -= 1;
    this.v8pl = pl;
    const pw = 0.38 + 0.08 * sinp(pl);

    const saw = 2 * pa - 1 - blep(pa, dtA);
    const pul = pulseBlep(pb, dtb, pw);
    let x = amp * (0.5 * saw + 0.42 * pul + 0.4 * sinp(pa) + 0.16 * sinp(ph));
    x = bq(bqp, B_V8PRE, x);
    const drive = 1.3 + 1.9 * thr + 0.9 * this.bEnv;
    let y = sclip(drive * x + 0.32) - this.v8bias0;
    this.v8dc += this.aDc * (y - this.v8dc);
    y -= this.v8dc;

    // resonant exhaust comb, tuned an octave above the firing fundamental so it tracks rpm
    let D = 0.5 / dt;
    if (D > this.maxD) D = this.maxD; else if (D < 2) D = 2;
    const del = readFrac(this.dl8, this.dlMask, this.dl8w, D);
    this.v8cl += 0.55 * (del - this.v8cl);
    const yc = y + this.v8g * this.v8cl;
    this.dl8[this.dl8w] = yc;
    this.dl8w = (this.dl8w + 1) & this.dlMask;
    y = yc * V8_COMB;

    // rumble
    this.v8r1 += this.aRum * (rnd(rs) - this.v8r1);
    this.v8r2 += this.aRum * (this.v8r1 - this.v8r2);
    y += this.v8rumG * V8_RUM * this.v8r2;

    // supercharger whine
    const sf = Math.min((500 + 2400 * Math.min(1.2, tRpm)) * dop, this.fmax * 0.8);
    this.scPh += sf * isr; if (this.scPh >= 1) this.scPh -= 1;
    this.scPh2 += sf * 2 * isr; if (this.scPh2 >= 1) this.scPh2 -= 1;
    y += this.v8scA * V8_WHINE * (sinp(this.scPh) + 0.4 * sinp(this.scPh2));

    // throttle-lift pops / crackle
    if (this.crT <= 0 && this.thrSl - this.thrFa > 0.25 && rpmEff > 2500) {
      this.crT = 0.18 + 0.45 * Math.min(1, this.thrSl - this.thrFa);
    }
    if (this.crT > 0) {
      this.crT -= isr;
      if (rnd(rs) > 0.9985) this.popE = (0.45 + 0.55 * Math.abs(rnd(rs))) * (0.5 + 0.5 * Math.min(1, tRpm + 0.3));
    }
    if (this.popE > 1e-4) {
      y += V8_POP * this.popE * bq(bqp, B_CRACK, rnd(rs));
      this.popE *= this.popDec;
    } else this.popE = 0;

    return y * (0.42 + 0.58 * thr) * (0.9 + 0.1 * spd) * TRIM_V8;
  }

  // ───────── voice 1: pro V12 / ramjet interceptor ─────────
  voiceV12(dt, tRpm, thr, spd, dop) {
    const rs = this.rs, bqp = this.bq, p = this.v12p;
    let saws = 0;
    for (let k = 0; k < 4; k++) {
      const dtk = dt * V12_RATIO[k];
      let ph = p[k] + dtk;
      if (ph >= 1) ph -= 1;
      p[k] = ph;
      saws += V12_AMP[k] * (2 * ph - 1 - blep(ph, dtk));
    }
    // slow growl AM at the engine-cycle rate (rpm/120 Hz)
    let cy = this.v12cy + dt * (1 / 12);
    if (cy >= 1) cy -= 1;
    this.v12cy = cy;
    let x = saws * (1 + 0.07 * sinp(cy)) + 0.36 * sinp(p[0]);
    x = bq(bqp, B_V12PRE, x);
    const drive = 1.2 + 1.8 * thr + 0.7 * this.bEnv;
    let y = sclip(drive * x + 0.06) - this.v12bias0;
    this.v12dc += this.aDc * (y - this.v12dc);
    y -= this.v12dc;

    let D = 1 / dt;
    if (D > this.maxD) D = this.maxD; else if (D < 2) D = 2;
    const del = readFrac(this.dl12, this.dlMask, this.dl12w, D);
    this.v12cl += 0.5 * (del - this.v12cl);
    const yc = y + this.v12g * this.v12cl;
    this.dl12[this.dl12w] = yc;
    this.dl12w = (this.dl12w + 1) & this.dlMask;
    y = yc * V12_COMB;

    const nz = rnd(rs);
    // rising high-Q intake resonance excited by noise + ramjet roar
    y += this.v12In * V12_INTAKE * bq(bqp, B_INTAKE, nz);
    y += this.v12Ro * V12_ROAR * bq(bqp, B_RAMJET, rnd(rs));
    // rumble
    this.v12r1 += this.aRum * (rnd(rs) - this.v12r1);
    this.v12r2 += this.aRum * (this.v12r1 - this.v12r2);
    y += (0.1 + 0.18 * thr) * V12_RUM * this.v12r2;

    return y * (0.42 + 0.58 * thr) * TRIM_V12;
  }

  // ───────── voice 2: expert jet turbine ─────────
  voiceTurbine(tRpm, thr, spd, dop) {
    const rs = this.rs, bqp = this.bq, isr = this.isr;
    const tC = Math.min(1.4, tRpm + 0.1 * this.bP);
    this.tbWob += this.aWob * (rnd(rs) - this.tbWob);
    const f1 = Math.min((800 + 4000 * tC) * dop * (1 + 0.2 * this.tbWob), this.fmax * 0.95);
    let pA = this.tbA + f1 * isr; if (pA >= 1) pA -= 1;
    this.tbA = pA;
    let pB = this.tbB + f1 * this.tbRatio * isr; if (pB >= 1) pB -= 1;
    this.tbB = pB;
    let pC = this.tbC + f1 * 1.0071 * isr; if (pC >= 1) pC -= 1;
    this.tbC = pC;
    let w = 0.3 * sinp(pA) + 0.2 * sinp(pB) + 0.12 * sinp(pC);
    const lim = this.fmax;
    if (f1 * 2 < lim) { let h = pA * 2; h -= h | 0; w += 0.1 * sinp(h); }
    if (f1 * 3 < lim) { let h = pA * 3; h -= h | 0; w += 0.05 * sinp(h); }
    if (f1 * this.tbRatio * 2 < lim) { let h = pB * 2; h -= h | 0; w += 0.06 * sinp(h); }
    const hi = 1 - 0.35 * smooth01((f1 - 2500) / 3000);
    const whLvl = (0.55 + 0.45 * Math.min(1, 0.55 * tC + 0.25 * thr + 0.2 * this.bP)) * hi;

    // roaring pink-noise thrust whose spectrum and level follow throttle
    const jt = bq(bqp, B_JET, pink(this.pk, 0, rnd(rs)));
    // combustor rumble with slow lumps
    this.tbr1 += this.aRum2 * (rnd(rs) - this.tbr1);
    this.tbr2 += this.aRum2 * (this.tbr1 - this.tbr2);
    this.tbLfo += 9 * isr; if (this.tbLfo >= 1) this.tbLfo -= 1;
    const rum = this.tbr2 * (0.6 + 0.4 * sinp(this.tbLfo)) * (0.5 + 0.5 * thr);

    return (TB_WHINE * whLvl * w + TB_JET * this.tbJet * jt + TB_RUM * rum) * TRIM_TB;
  }
}

// level constants (calibrated by measurement; see tests/audio-engine-worklet.test.ts)
const OUT_CEIL = 0.95;
const INV_CEIL = 1 / OUT_CEIL;
const TRIM_V8 = 0.27, V8_COMB = 0.85, V8_RUM = 1.0, V8_WHINE = 0.9, V8_POP = 0.5;
const TRIM_V12 = 0.235, V12_COMB = 0.85, V12_INTAKE = 1.0, V12_ROAR = 1.0, V12_RUM = 1.0;
const TRIM_TB = 0.66, TB_WHINE = 0.5, TB_JET = 1.0, TB_RUM = 1.0;
const V12_RATIO = [1, 1.0048, 0.9953, 1.0107];
const V12_AMP = [0.34, 0.28, 0.28, 0.22];
const SCR_PAIR = 0.5, SCR_HOLLOW = 3.0, SCR_WIND = 1.0;
const SLAM_SUB = 0.8, SLAM_NOISE = 4.0;
const PUNCH = 0.5, HYDRO = 0.16, CLANK = 0.12, ROAR = 1.7, BWHINE = 0.05, WHISTLE = 0.3;

// ═════════════════════════════════════ sw-spray ═════════════════════════════════════

const SB_CH = 0, SB_HS = 14, SB_AH = 28, SB_AL = 42; // per channel: churn BP, hiss BP, air HP, air LP  (L at +0, R at +7)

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
    this.bq = new Float64Array(56);
    this.pk = new Float64Array(14);
    this.aSpd = onePoleA(0.04, sr);
    this.aSteer = onePoleA(0.08, sr);
    this.aImm = onePoleA(0.05, sr);
    this.aAirAtk = onePoleA(0.025, sr);
    this.aAirRel = onePoleA(0.07, sr);
    this.aGain = onePoleA(0.02, sr);
    this.aLap = onePoleF(190, sr);
    this.fadeInc = 1 / (0.02 * sr);
    this.tSpd = 0; this.tSteer = 0; this.tImm = 1; this.tAir = 0; this.tGain = 1;
    this.asleep = true;
    this.resetState();
  }

  resetState() {
    this.bq.fill(0);
    this.pk.fill(0);
    this.spdS = this.tSpd; this.steerS = this.tSteer; this.immS = this.tImm; this.airS = this.tAir;
    this.gS = 0; this.fade = 0;
    this.lapL = 0; this.lapL2 = 0; this.lapR = 0; this.lapR2 = 0; this.lapPh = 0; this.lapPh2 = 0.37; this.gust = 0;
    this.gCl = 0; this.gCr = 0; this.gHl = 0; this.gHr = 0; this.gAl = 0; this.gAr = 0; this.gLl = 0; this.gLr = 0;
    this.dCl = 0; this.dCr = 0; this.dHl = 0; this.dHr = 0; this.dAl = 0; this.dAr = 0; this.dLl = 0; this.dLr = 0;
    this.primed = false;
    const sr = this.sr;
    for (let c = 0; c < 2; c++) {
      bqBP(this.bq, SB_CH + c * 7, 350, 1.3, sr);
      bqBP(this.bq, SB_HS + c * 7, 2400, 2.2, sr);
      bqHP(this.bq, SB_AH + c * 7, 900, 0.7, sr);
      bqLP(this.bq, SB_AL + c * 7, 7000, 0.7, sr);
    }
  }

  wake() {
    this.resetState();
    this.gS = this.tGain;
    this.fade = 0;
    this.asleep = false;
  }

  /** compute the per-block target gains / filter centres from the smoothed state */
  control() {
    const sr = this.sr, bqp = this.bq;
    const spd = this.spdS, steer = this.steerS, imm = this.immS, air = this.airS;
    const sa = Math.abs(steer);
    // band centres rise a little with speed / hard carving
    const fc = 300 + 160 * spd;
    const fh = 2400 * (1 + 0.15 * spd + 0.08 * sa);
    const wet = imm * (1 - air);
    const churn = SP_CHURN * spd * wet;
    const hiss = SP_HISS * Math.pow(spd, 1.8) * (1 + 1.1 * sa) * wet;
    const lap = SP_LAP * (0.5 + 0.5 * imm) * (1 - air);
    const airL = SP_AIR * air * Math.pow(spd, 1.2);
    // panning: image follows steer, with a little extra level on the side being carved into
    const ang = (0.8 * steer + 1) * 0.7853981633974483;
    const gl = 1.4142135623730951 * Math.cos(ang) * (1 + 0.25 * (steer < 0 ? -steer : 0));
    const gr = 1.4142135623730951 * Math.sin(ang) * (1 + 0.25 * (steer > 0 ? steer : 0));
    const nCl = churn * gl, nCr = churn * gr, nHl = hiss * gl, nHr = hiss * gr;
    const nLl = lap * (0.8 + 0.2 * gl), nLr = lap * (0.8 + 0.2 * gr);
    const nAl = airL * (0.7 + 0.3 * gl), nAr = airL * (0.7 + 0.3 * gr);
    if (!this.primed) {
      this.gCl = nCl; this.gCr = nCr; this.gHl = nHl; this.gHr = nHr; this.gAl = nAl; this.gAr = nAr; this.gLl = nLl; this.gLr = nLr;
      this.primed = true;
    }
    const inv = 1 / BLK;
    this.dCl = (nCl - this.gCl) * inv; this.dCr = (nCr - this.gCr) * inv;
    this.dHl = (nHl - this.gHl) * inv; this.dHr = (nHr - this.gHr) * inv;
    this.dAl = (nAl - this.gAl) * inv; this.dAr = (nAr - this.gAr) * inv;
    this.dLl = (nLl - this.gLl) * inv; this.dLr = (nLr - this.gLr) * inv;
    this.activeChurn = churn > 1e-5 || this.gCl > 1e-5 || this.gCr > 1e-5;
    this.activeHiss = hiss > 1e-5 || this.gHl > 1e-5 || this.gHr > 1e-5;
    this.activeAir = airL > 1e-5 || this.gAl > 1e-5 || this.gAr > 1e-5;
    for (let c = 0; c < 2; c++) {
      bqBP(bqp, SB_CH + c * 7, fc, 1.3, sr);
      bqBP(bqp, SB_HS + c * 7, fh, 2.2, sr);
    }
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const oL = out[0];
    const n = oL.length;
    if (n === 0) return true;
    const nch = out.length;

    this.tSpd = readParam(parameters, 'speed', 0, 0, 1);
    this.tSteer = readParam(parameters, 'steer', 0, -1, 1);
    this.tImm = readParam(parameters, 'immersion', 1, 0, 1);
    this.tAir = readParam(parameters, 'air', 0, 0, 1);
    this.tGain = readParam(parameters, 'gain', 1, 0, 2);

    if (this.tGain <= 0 && this.gS < 1e-4) {
      for (let c = 0; c < nch; c++) out[c].fill(0);
      this.asleep = true;
      this.spdS = this.tSpd; this.steerS = this.tSteer; this.immS = this.tImm; this.airS = this.tAir; this.gS = 0;
      return true;
    }
    if (this.asleep) this.wake();

    const oR = nch > 1 ? out[1] : null;
    let pos = 0;
    while (pos < n) {
      const m = n - pos < BLK ? n - pos : BLK;
      this.control();
      this.render(oL, oR, pos, m);
      pos += m;
    }
    for (let c = 2; c < nch; c++) out[c].set(oL);
    return true;
  }

  render(oL, oR, pos, m) {
    const isr = this.isr, bqp = this.bq, rs = this.rs, pk = this.pk;
    const tSpd = this.tSpd, tSteer = this.tSteer, tImm = this.tImm, tAir = this.tAir;
    for (let i = 0; i < m; i++) {
      this.spdS += this.aSpd * (tSpd - this.spdS);
      this.steerS += this.aSteer * (tSteer - this.steerS);
      this.immS += this.aImm * (tImm - this.immS);
      this.airS += (tAir > this.airS ? this.aAirAtk : this.aAirRel) * (tAir - this.airS);
      this.gS += this.aGain * (this.tGain - this.gS);
      this.fade += this.fadeInc; if (this.fade > 1) this.fade = 1;
      this.gCl += this.dCl; this.gCr += this.dCr; this.gHl += this.dHl; this.gHr += this.dHr;
      this.gAl += this.dAl; this.gAr += this.dAr; this.gLl += this.dLl; this.gLr += this.dLr;

      // decorrelated L/R noise: white + pink per channel
      const wl = rnd(rs), wr = rnd(rs);
      let l = 0, r = 0;
      if (this.activeChurn) {
        l += this.gCl * bq(bqp, SB_CH, pink(pk, 0, wl));
        r += this.gCr * bq(bqp, SB_CH + 7, pink(pk, 7, wr));
      }
      if (this.activeHiss) {
        l += this.gHl * bq(bqp, SB_HS, rnd(rs));
        r += this.gHr * bq(bqp, SB_HS + 7, rnd(rs));
      }
      // faint lap of water: very low-passed noise with slow swell
      this.lapPh += 0.31 * isr; if (this.lapPh >= 1) this.lapPh -= 1;
      this.lapPh2 += 0.83 * isr; if (this.lapPh2 >= 1) this.lapPh2 -= 1;
      const swell = 0.55 + 0.3 * sinp(this.lapPh) + 0.15 * sinp(this.lapPh2);
      this.lapL += this.aLap * (rnd(rs) - this.lapL); this.lapL2 += this.aLap * (this.lapL - this.lapL2);
      this.lapR += this.aLap * (rnd(rs) - this.lapR); this.lapR2 += this.aLap * (this.lapR - this.lapR2);
      l += this.gLl * swell * this.lapL2;
      r += this.gLr * swell * this.lapR2;
      // airborne: faint rushing air
      if (this.activeAir) {
        this.gust += 0.0006 * (rnd(rs) - this.gust);
        const gu = 1 + 6 * this.gust;
        l += this.gAl * gu * bq(bqp, SB_AL, bq(bqp, SB_AH, rnd(rs)));
        r += this.gAr * gu * bq(bqp, SB_AL + 7, bq(bqp, SB_AH + 7, rnd(rs)));
      }
      const g = this.gS * this.fade;
      l *= g; r *= g;
      if (!(l > -1e4 && l < 1e4 && r > -1e4 && r < 1e4)) {
        this.wake();
        oL[pos + i] = 0;
        if (oR) oR[pos + i] = 0;
        continue;
      }
      oL[pos + i] = SP_CEIL * sclip(l * SP_INV);
      if (oR) oR[pos + i] = SP_CEIL * sclip(r * SP_INV);
    }
  }
}

const SP_CEIL = 0.78;
const SP_INV = 1 / SP_CEIL;
const SP_CHURN = 3.0, SP_HISS = 1.6, SP_LAP = 0.5, SP_AIR = 0.9;

registerProcessor('sw-engine', SwEngine);
registerProcessor('sw-spray', SwSpray);
