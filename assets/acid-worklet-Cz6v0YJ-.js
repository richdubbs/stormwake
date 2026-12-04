/**
 * SYNESTHESIA RAPIDS built-in song: AudioWorklet processor "sw-acid" (stereo out, no inputs).
 * A 150 BPM acid breakbeat / trance synth: kick, breakbeat snare, closed and open hats, a resonant 303 bass
 * (accent, slide, saturation, two 16-step E phrygian patterns), an arpeggio through a ping-pong delay, a quiet
 * drone and, for the results screen, a pad. Plain JS, self-contained (no import / export). Loaded with
 * audioWorklet.addModule(). Params mirror ACID_PARAMS (k-rate); processorOptions {seed}.
 *
 * PATTERN. The 4-bar phrase, KICK_STEPS and the ramp-step beats are copied from src/core/beatClock.ts, the same
 * authored pattern physics reads (parity: tests/synesthesia-audio.test.ts). bar 0 break | bar 1 build (snare
 * roll over beats 6-7) | bars 2-3 drop (sub boom on beat 8). The kicks on beats 5, 6, 7 and 8 raise the bass
 * ramps one step each, so they are accented, rising in weight to the sub boom.
 *
 * CLOCK. `pos` is the song position in seconds (0 = song beat 0 = sim time 0.8 s). The sequencer fires 16th
 * step n on the first frame with pos >= n * 0.1 s. Negative positions (pre-roll) are silent.
 *
 * SYNC. The main thread sends offset = songPosition - currentTime split into offsetSec (whole seconds) plus
 * offsetFrac, because AudioParams are float32. `seq` is written last; the offset is latched when seq changes.
 * While locked the worklet slews at most 1%. Above 60 ms error it re-seeks on the next 16th of the target
 * timeline and cross-fades (old voices release in a few ms while the new step starts). The first lock after a
 * start snaps at once. run = 0 fades out and holds the position; after it, only a NEW seq locks again.
 *
 * LAYERS by state (MUSIC_STATE_CODE): race = drums + 303 + drone; intense = + arp; final = + open hats and an
 * octave arp at the SAME tempo; results and title = pad + arp, free-running (offsets ignored); off = fade out
 * and stop. Layer changes land on a beat (at once on a 16th into or out of the free-running layers).
 *
 * OUTPUT. About -14 dBFS RMS while racing, |x| <= 0.95 guaranteed, NaN guard, no allocation in process(),
 * seeded noise (a pure function of seed, step and voice kind).
 * Port message 'dispose' makes process() return false so the processor can be collected.
 *
 * Test hooks (plain properties): pos, rate, locked, errorS, seeks, activeState, stemMask (bit per stem:
 * debug solo), nanResets, SwAcid.tables.
 */

const TWO_PI = 6.283185307179586;

// ---- mirrored from src/core/beatClock.ts -------------------------------------------------------------------
const BPM = 150;
const BEAT_S = 60 / BPM;
const STEP_S = BEAT_S / 4;
const KICK_STEPS = ['x.......x.......', 'x...x...x...x...', 'x...x...x...x...', 'x...x...x...x.x.'];
const SECTIONS = ['break', 'build', 'drop', 'drop'];
const RAMP_STEP_BEATS = [5, 6, 7, 8];
const SNARE_ROLL_BEATS = [6, 7];
const SUB_BOOM_BEAT = 8;
const PHRASE_STEPS = 64;

// ---- sync ---------------------------------------------------------------------------------------------------
const MAX_SLEW = 0.01;
const SLEW_GAIN = 2; // rate - 1 per second of error: full slew down to 5 ms, then exponential
const SEEK_S = 0.06;
const SNAP_LATE_S = 0.012; // a step this recently passed is still played after a seek
const EPS_S = 1e-7;

// ---- states and layers --------------------------------------------------------------------------------------
const ST_OFF = 0, ST_TITLE = 1, ST_RACE = 2, ST_INTENSE = 3, ST_FINAL = 4, ST_RESULTS = 5;
const L_DRUMS = 1, L_BASS = 2, L_ARP = 4, L_OPEN = 8, L_PAD = 16, L_OCTAVE = 32;
const LAYERS = [
  0,
  L_PAD | L_ARP, // title (not used by the game on this course; sounds like results)
  L_DRUMS | L_BASS,
  L_DRUMS | L_BASS | L_ARP,
  L_DRUMS | L_BASS | L_ARP | L_OPEN | L_OCTAVE,
  L_PAD | L_ARP,
];
/** Loudness trim per state. */
const STATE_TRIM = [0, 1.9, 0.94, 0.93, 0.97, 1.9];
function isFree(state) { return state === ST_TITLE || state === ST_RESULTS; }

// ---- stems --------------------------------------------------------------------------------------------------
const S_KICK = 0, S_SNARE = 1, S_HAT = 2, S_BASS = 3, S_ARP = 4, S_DRONE = 5, S_PAD = 6, S_CRASH = 7;
const MIX = [0.62, 0.42, 0.24, 0.44, 0.2, 0.05, 0.17, 0.13];

// ---- patterns -----------------------------------------------------------------------------------------------
const KICK_PLAIN = 0.72, KICK_OFFBEAT = 0.5;
const KICK_RAMP = [0.88, 0.99, 1.1, 1.22]; // beats 5, 6, 7, 8

function buildKickVelocities() {
  const v = new Float32Array(PHRASE_STEPS);
  for (let step = 0; step < PHRASE_STEPS; step++) {
    if (KICK_STEPS[step >> 4].charAt(step & 15) !== 'x') continue;
    if (step & 3) { v[step] = KICK_OFFBEAT; continue; }
    const k = RAMP_STEP_BEATS.indexOf(step >> 2);
    v[step] = k >= 0 ? KICK_RAMP[k] : KICK_PLAIN;
  }
  return v;
}
/** one 16-char string per bar ('.' rest, digit = velocity / 9) -> 64 velocities */
function velocities(bars) {
  const v = new Float32Array(PHRASE_STEPS);
  for (let step = 0; step < PHRASE_STEPS; step++) {
    const c = bars[step >> 4].charCodeAt(step & 15);
    v[step] = c === 46 ? 0 : (c - 48) / 9;
  }
  return v;
}
const KICK_VEL = buildKickVelocities();
const SNARE_VEL = velocities(['....9..3.3..9..2', '....9..333445567', '....9..2.2..9..3', '....9..2.2..9.43']);
const HAT_VEL = velocities(['..6...6...6...6.', '3.6.3.6.3.6.3.6.', '3282328232823282', '328232823282328.']);
const OPEN_VEL = velocities(['..7...7...7...7.', '..7...7...7...7.', '..7...7...7...7.', '..7...7...7...7.']);

// 303: semitones above E2 (-1 = rest), E phrygian. Pattern A on even bars, B on odd bars.
const BASS_ROOT = 40;
const BASS_NOTES = [
  [0, 0, 12, -1, 0, 1, 0, 12, 0, -1, 3, 0, 10, 0, 1, 12],
  [0, 12, 0, -1, 1, 0, 13, 12, 0, 0, -1, 7, 8, 7, 5, 1],
];
const BASS_ACCENT = ['..x....x..x....x', '.x....x....x....'];
const BASS_SLIDE = ['....x......x..x.', '.....x......x.x.']; // 'x' = slides into the next step
/** per bar: filter base cutoff and envelope depth, Hz (the build sweeps them upward over its bar) */
const BASS_CUT = [170, 220, 390, 430];
const BASS_CUT_END = [190, 760, 400, 460];
const BASS_ENV = [750, 1100, 1700, 1900];
const BASS_ENV_END = [800, 2300, 1700, 1900];

// arp and pad chords per bar (MIDI), E phrygian
const ARP_CHORDS = [[64, 67, 71, 76], [64, 69, 71, 76], [65, 69, 72, 77], [62, 65, 69, 74]];
const ARP_SEQ = [0, 1, 2, 3, 2, 1, 0, 2, 1, 3, 2, 1, 3, 2, 1, 0];
const PAD_CHORDS = [[52, 55, 59], [52, 57, 59], [53, 57, 60], [50, 53, 57]];
const DRONE_MIDI = [40, 40, 47]; // E2, E2 (detuned), B2

function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }
/** soft saturator, odd, bounded to +-1 */
function sc(x) {
  return x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x);
}
function mix32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) | 0;
}
const NOISE_SCALE = 4.656612873077393e-10; // 1 / 2^31
function first(a, fallback) { return a && a.length ? a[0] : fallback; }

// ---- voices (preallocated; every field initialised so shapes never change). kg/km: the fast "kill" fade ------
class Kick { constructor() { this.on = false; this.ph = 0; this.pe = 0; this.fStart = 0; this.a = 0; this.aMul = 0; this.atk = 0; this.click = 0; this.vel = 0; this.rs = 1; this.kg = 1; this.km = 1; } }
class Boom { constructor() { this.on = false; this.ph = 0; this.pe = 0; this.a = 0; this.atk = 0; this.vel = 0; this.kg = 1; this.km = 1; } }
class Snare { constructor() { this.on = false; this.p1 = 0; this.pe = 0; this.ba = 0; this.na = 0; this.bMul = 0; this.nMul = 0; this.atk = 0; this.lp = 0; this.lp2 = 0; this.vel = 0; this.rs = 1; this.kg = 1; this.km = 1; } }
class Noise { constructor() { this.on = false; this.stem = S_HAT; this.open = false; this.a = 0; this.aMul = 0; this.atk = 0; this.atkInc = 0; this.k1 = 0; this.k2 = 0; this.lp1 = 0; this.lp2 = 0; this.gl = 0; this.gr = 0; this.vel = 0; this.rs = 1; this.kg = 1; this.km = 1; } }
class Bass {
  constructor() {
    this.on = false; this.ph = 0; this.f = 0; this.ft = 0; this.e = 0; this.gate = 0; this.fe = 0; this.feMul = 0;
    this.base = 200; this.depth = 1000; this.k = 0.22; this.drive = 2; this.vel = 1; this.c1 = 0; this.c2 = 0; this.cc = 0;
    this.a1 = 0; this.a2 = 0; this.a3 = 0; this.kg = 1; this.km = 1;
  }
  reset() { this.on = false; this.ph = 0; this.f = 0; this.ft = 0; this.e = 0; this.gate = 0; this.fe = 0; this.c1 = 0; this.c2 = 0; this.cc = 0; this.kg = 1; this.km = 1; }
}
class Pluck { constructor() { this.on = false; this.cph = 0; this.mph = 0; this.cInc = 0; this.mInc = 0; this.idx = 0; this.a = 0; this.atk = 0; this.gl = 0; this.gr = 0; this.vel = 0; this.kg = 1; this.km = 1; } }

/** a free voice, else the quietest one */
function pick(pool) {
  let best = pool[0];
  let level = 1e9;
  for (let i = 0; i < pool.length; i++) {
    const v = pool[i];
    if (!v.on) return v;
    const l = v.kg * (v.a === undefined ? v.na : v.a);
    if (l < level) { level = l; best = v; }
  }
  return best;
}

class SwAcid extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'state', defaultValue: 0, minValue: 0, maxValue: 5, automationRate: 'k-rate' },
      { name: 'level', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'run', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'offsetSec', defaultValue: 0, minValue: -10000000, maxValue: 10000000, automationRate: 'k-rate' },
      { name: 'offsetFrac', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'seq', defaultValue: 0, minValue: 0, maxValue: 1000000, automationRate: 'k-rate' },
    ];
  }

  /** The authored tables, for the parity test against core/beatClock. */
  static get tables() {
    return {
      bpm: BPM, stepSeconds: STEP_S, kickSteps: KICK_STEPS.slice(), sections: SECTIONS.slice(),
      rampStepBeats: RAMP_STEP_BEATS.slice(), snareRollBeats: SNARE_ROLL_BEATS.slice(), subBoomBeat: SUB_BOOM_BEAT,
      kickVelocities: Array.from(KICK_VEL), snareVelocities: Array.from(SNARE_VEL),
      bassRoot: BASS_ROOT, bassNotes: BASS_NOTES.map((p) => p.slice()),
      arpChords: ARP_CHORDS.map((c) => c.slice()), padChords: PAD_CHORDS.map((c) => c.slice()),
    };
  }

  constructor(options) {
    super(options);
    const po = options && options.processorOptions;
    let seed = 1;
    if (po && typeof po.seed === 'number' && po.seed - po.seed === 0) seed = Math.floor(po.seed) | 0;
    this.seed = seed;
    const sr = sampleRate;
    this.sr = sr;
    this.isr = 1 / sr;
    const tc = (tau) => Math.exp(-1 / (tau * sr));
    const lpk = (f) => 1 - Math.exp((-TWO_PI * Math.min(f, sr * 0.45)) / sr);

    // transport
    this.dead = false;
    this.running = false;
    this.stopping = false;
    this.requested = ST_OFF;
    this.activeState = ST_OFF;
    this.pos = 0;
    this.nextStep = 0;
    this.bar = 0;
    this.runOn = true;
    this.levelTarget = 1;
    // sync
    this.offset = 0;
    this.haveOffset = false;
    this.everLocked = false;
    this.locked = false;
    this.seekPending = false;
    this.lastSeq = 0;
    this.rate = 1;
    this.errorS = 0;
    this.seeks = 0;
    // diagnostics
    this.stemMask = 0xff;
    this.nanResets = 0;

    // gains
    this.runGain = 1; this.offGain = 1; this.lv = 1; this.lvInit = false; this.trim = 1;
    this.runInc = 1 / (0.02 * sr); this.offDownInc = 1 / (0.25 * sr);
    this.lvK = 1 - tc(0.015); this.trimK = 1 - tc(0.05); this.layerK = 1 - tc(0.12);
    this.silent = false;

    // coefficients
    this.killMul = tc(0.0015);
    this.kPeMul = tc(0.022); this.kClickMul = tc(0.0012); this.kAtkInc = 1 / (0.0007 * sr);
    this.boomPeMul = tc(0.06); this.boomMul = tc(0.38); this.boomAtkInc = 1 / (0.004 * sr);
    this.snPeMul = tc(0.012); this.snHp = lpk(1200); this.snLp = lpk(7800); this.snAtkInc = 1 / (0.0004 * sr);
    this.hatK1 = lpk(7000); this.hatK2 = lpk(4500); this.crashK1 = lpk(2600); this.crashK2 = lpk(1600);
    this.hatAtkInc = 1 / (0.0004 * sr); this.crashAtkInc = 1 / (0.002 * sr);
    this.hatMul = tc(0.019); this.openMul = tc(0.11); this.crashMul = tc(0.55); this.chokeMul = tc(0.006);
    this.bassAtkK = 1 - tc(0.002); this.bassRelMul = tc(0.012);
    this.bassGlide = 1 - tc(0.018); this.bassFeMul = tc(0.11); this.bassAccFeMul = tc(0.075);
    this.fmAtkInc = 1 / (0.0008 * sr); this.fmAMul = tc(0.085); this.fmIdxMul = tc(0.05);
    this.duckInc = 1 / (0.002 * sr); this.duckRel = tc(0.11);
    this.padK = lpk(1500); this.droneLfoInc = 0.07 / sr; this.padGlide = 1 - tc(0.03);

    // buses
    this.mainL = new Float32Array(128); this.mainR = new Float32Array(128);
    this.dkL = new Float32Array(128); this.dkR = new Float32Array(128);
    this.send = new Float32Array(128);
    this.duckBuf = new Float32Array(128);

    // ping-pong delay: a dotted eighth (3 steps), cross-fed
    this.dlLen = Math.max(1, Math.round(3 * STEP_S * sr));
    this.dlBufL = new Float32Array(this.dlLen); this.dlBufR = new Float32Array(this.dlLen);
    this.dlPos = 0; this.dlLpL = 0; this.dlLpR = 0; this.dlLpK = lpk(3400);

    // voices
    this.kicks = [new Kick(), new Kick(), new Kick()];
    this.boom = new Boom();
    this.snares = [new Snare(), new Snare(), new Snare()];
    this.noises = [new Noise(), new Noise(), new Noise(), new Noise()];
    this.crash = new Noise(); this.crash.stem = S_CRASH;
    this.basses = [new Bass(), new Bass()];
    this.bassIdx = 0;
    this.slideNext = false;
    this.plucks = [new Pluck(), new Pluck(), new Pluck(), new Pluck(), new Pluck(), new Pluck()];
    this.duckE = 0; this.duckUp = false; this.duckTgt = 0;
    this.dcR = 1 - (TWO_PI * 12) / sr; this.dcXL = 0; this.dcYL = 0; this.dcXR = 0; this.dcYR = 0;

    // continuous layers: pad (3 notes x 2 detuned saws) and drone (3 sines)
    this.midiHz = new Float64Array(128);
    for (let i = 0; i < 128; i++) this.midiHz[i] = midiHz(i);
    this.padPh = new Float64Array(6); this.padInc = new Float64Array(6);
    for (let i = 0; i < 6; i++) this.padPh[i] = (i * 0.618) % 1;
    this.padGain = 0; this.padL1 = 0; this.padL2 = 0; this.padR1 = 0; this.padR2 = 0;
    this.droneGain = 0; this.dronePh = new Float64Array(3); this.droneLfo = 0;
    this.setPadNotes(0, true);

    this.port.onmessage = (e) => { if (e && e.data === 'dispose') this.dead = true; };
  }

  // ===============================================================================================
  // transport
  // ===============================================================================================
  start() {
    this.resetDsp();
    this.running = true; this.stopping = false;
    this.activeState = this.requested;
    this.pos = 0; this.nextStep = 0; this.bar = 0;
    this.everLocked = false; this.seekPending = false; this.slideNext = false;
    this.offGain = 1; this.runGain = this.runOn ? 1 : 0; this.trim = STATE_TRIM[this.activeState];
    this.padGain = 0; this.droneGain = 0; this.silent = false;
    this.setPadNotes(0, true);
  }

  stop() {
    this.resetDsp();
    this.running = false; this.stopping = false; this.activeState = ST_OFF;
    this.haveOffset = false; this.locked = false; this.seekPending = false; this.everLocked = false;
    this.pos = 0; this.nextStep = 0; this.rate = 1;
  }

  /** release every sounding voice over a few ms: the "old" half of the re-seek cross-fade */
  releaseVoices() {
    const m = this.killMul;
    for (let i = 0; i < this.kicks.length; i++) this.kicks[i].km = m;
    this.boom.km = m;
    for (let i = 0; i < this.snares.length; i++) this.snares[i].km = m;
    for (let i = 0; i < this.noises.length; i++) this.noises[i].km = m;
    this.crash.km = m;
    for (let i = 0; i < this.plucks.length; i++) this.plucks[i].km = m;
    this.basses[this.bassIdx].km = m;
    this.bassIdx ^= 1;
    this.slideNext = false;
  }

  seekTo(position) {
    this.releaseVoices();
    this.pos = position;
    this.nextStep = Math.ceil((position - SNAP_LATE_S) / STEP_S - 1e-6);
  }

  /** silence every voice and zero all filter and delay state (stop, hold and NaN recovery) */
  resetDsp() {
    for (let i = 0; i < this.kicks.length; i++) this.kicks[i].on = false;
    this.boom.on = false;
    for (let i = 0; i < this.snares.length; i++) this.snares[i].on = false;
    for (let i = 0; i < this.noises.length; i++) this.noises[i].on = false;
    this.crash.on = false;
    this.basses[0].reset(); this.basses[1].reset();
    for (let i = 0; i < this.plucks.length; i++) this.plucks[i].on = false;
    this.dlBufL.fill(0); this.dlBufR.fill(0); this.dlLpL = 0; this.dlLpR = 0;
    this.dcXL = 0; this.dcYL = 0; this.dcXR = 0; this.dcYR = 0;
    this.duckE = 0; this.duckUp = false;
    this.padL1 = 0; this.padL2 = 0; this.padR1 = 0; this.padR2 = 0;
    this.slideNext = false;
  }

  applyState(to) {
    // entering a free-running layer drops the race lock; a later offset (a restart) locks again
    if (isFree(to) && !isFree(this.activeState)) { this.haveOffset = false; this.seekPending = false; }
    this.activeState = to;
  }

  setPadNotes(bar, snap) {
    const chord = PAD_CHORDS[bar];
    this.bar = bar;
    if (!snap) return;
    for (let i = 0; i < 6; i++) this.padInc[i] = this.midiHz[chord[i >> 1]] * (i & 1 ? 1.0045 : 0.9955) * this.isr;
  }

  // ===============================================================================================
  // sequencer
  // ===============================================================================================
  fireDue() {
    while (this.nextStep * STEP_S <= this.pos + EPS_S) {
      if (this.pos - this.nextStep * STEP_S > STEP_S) { // far behind (a cancelled seek): never machine-gun
        this.nextStep = Math.ceil(this.pos / STEP_S - 1e-6);
        continue;
      }
      this.fireStep(this.nextStep);
      this.nextStep++;
    }
  }

  fireStep(step) {
    const req = this.requested;
    if (req !== ST_OFF && req !== this.activeState && ((step & 3) === 0 || isFree(req) || isFree(this.activeState))) this.applyState(req);
    if (step < 0) return;
    const ps = step % PHRASE_STEPS;
    const bar = ps >> 4;
    const s = ps & 15;
    const layers = LAYERS[this.activeState];
    this.bar = bar;
    if (layers & L_DRUMS) {
      if (KICK_VEL[ps] > 0) this.trigKick(ps, KICK_VEL[ps], step);
      if (SNARE_VEL[ps] > 0) this.trigSnare(SNARE_VEL[ps], step);
      const open = (layers & L_OPEN) !== 0 && OPEN_VEL[ps] > 0;
      if (open) this.trigNoise(S_HAT, OPEN_VEL[ps], true, (s & 4) ? 0.25 : -0.2, step);
      else if (HAT_VEL[ps] > 0) this.trigNoise(S_HAT, HAT_VEL[ps], false, (s & 2) ? 0.28 : -0.28, step);
      if (ps === SUB_BOOM_BEAT * 4) this.trigNoise(S_CRASH, 1, false, 0, step);
    }
    if (layers & L_BASS) this.bassStep(bar, s); else this.slideNext = false;
    if (layers & L_ARP) {
      const quiet = isFree(this.activeState);
      if (!quiet || (s & 1) === 0) {
        const chord = ARP_CHORDS[bar];
        let note = chord[ARP_SEQ[s]];
        if ((layers & L_OCTAVE) && (s & 1)) note += 12;
        this.trigPluck(note, (s % 3 === 0 ? 1 : 0.6) * (quiet ? 0.75 : 1), (s & 1) ? 0.55 : -0.55);
      }
    }
  }

  noiseSeed(step, kind) {
    return mix32(this.seed + Math.imul(step | 0, 0x9e3779b1 | 0) + Math.imul(kind, 0x3c6ef372)) || 1;
  }

  trigKick(ps, vel, step) {
    const v = pick(this.kicks);
    const accent = vel > KICK_PLAIN ? vel - KICK_PLAIN : 0;
    v.on = true; v.ph = 0; v.pe = 1; v.fStart = 165 + 70 * accent; v.a = 1; v.aMul = Math.exp(-1 / ((0.1 + 0.11 * accent) * this.sr));
    v.atk = 0; v.click = 1; v.vel = vel; v.rs = this.noiseSeed(step, 1); v.kg = 1; v.km = 1;
    if (ps === SUB_BOOM_BEAT * 4) {
      const b = this.boom;
      b.on = true; b.ph = 0; b.pe = 1; b.a = 1; b.atk = 0; b.vel = 1; b.kg = 1; b.km = 1;
    }
    this.duckTgt = vel > 1 ? 1 : vel; this.duckUp = true;
  }

  trigSnare(vel, step) {
    const v = pick(this.snares), sr = this.sr;
    const ghost = vel < 0.5;
    v.on = true; v.p1 = 0; v.pe = 1; v.ba = ghost ? 0.45 : 1; v.na = 1; v.atk = 0; v.lp = 0; v.lp2 = 0;
    v.bMul = Math.exp(-1 / ((ghost ? 0.028 : 0.05) * sr));
    v.nMul = Math.exp(-1 / ((ghost ? 0.03 : 0.085) * sr));
    v.vel = vel; v.rs = this.noiseSeed(step, 2); v.kg = 1; v.km = 1;
  }

  trigNoise(stem, vel, open, pan, step) {
    const crash = stem === S_CRASH;
    let v = this.crash;
    if (!crash) {
      for (let i = 0; i < this.noises.length; i++) {
        const o = this.noises[i];
        if (o.on && o.open) o.aMul = this.chokeMul; // any new hat chokes an open one
      }
      v = pick(this.noises);
    }
    v.on = true; v.stem = stem; v.open = open; v.a = 1; v.atk = 0; v.lp1 = 0; v.lp2 = 0; v.vel = vel;
    v.aMul = crash ? this.crashMul : open ? this.openMul : this.hatMul;
    v.atkInc = crash ? this.crashAtkInc : this.hatAtkInc;
    v.k1 = crash ? this.crashK1 : this.hatK1;
    v.k2 = crash ? this.crashK2 : this.hatK2;
    const p = (pan + 1) * 0.7853981633974483;
    v.gl = Math.cos(p) * 1.414; v.gr = Math.sin(p) * 1.414;
    v.rs = this.noiseSeed(step, crash ? 5 : open ? 4 : 3); v.kg = 1; v.km = 1;
  }

  bassStep(bar, s) {
    const pattern = bar & 1;
    const note = BASS_NOTES[pattern][s];
    const slid = this.slideNext;
    this.slideNext = false;
    if (note < 0) return;
    const v = this.basses[this.bassIdx];
    const accent = BASS_ACCENT[pattern].charCodeAt(s) === 120;
    const slide = BASS_SLIDE[pattern].charCodeAt(s) === 120;
    const f = this.midiHz[BASS_ROOT + note];
    const continuing = slid && v.on && v.km === 1;
    if (!v.on || v.km !== 1) { v.reset(); v.f = f; }
    v.on = true; v.ft = f;
    if (!continuing) {
      // a slid-into note keeps the running envelopes and glides; any other note retriggers at its own pitch
      v.f = f; v.fe = 1; v.vel = accent ? 1.25 : 1; v.cc = 0;
      v.feMul = accent ? this.bassAccFeMul : this.bassFeMul;
    }
    const t = s / 15;
    const lift = this.activeState === ST_FINAL ? 1.2 : 1;
    v.base = (BASS_CUT[bar] + (BASS_CUT_END[bar] - BASS_CUT[bar]) * t) * lift;
    v.depth = (BASS_ENV[bar] + (BASS_ENV_END[bar] - BASS_ENV[bar]) * t) * (accent ? 1.7 : 1);
    v.k = accent ? 0.14 : 0.22;
    v.drive = accent ? 2.6 : 1.9;
    v.gate = Math.round(STEP_S * (slide ? 1.08 : 0.62) * this.sr);
    this.slideNext = slide;
  }

  trigPluck(midi, vel, pan) {
    const v = pick(this.plucks);
    const inc = this.midiHz[midi] * this.isr;
    v.on = true; v.cph = 0; v.mph = 0; v.cInc = inc; v.mInc = inc * 2; v.idx = 2.2; v.a = 1; v.atk = 0; v.vel = vel;
    const p = (pan + 1) * 0.7853981633974483;
    v.gl = Math.cos(p); v.gr = Math.sin(p); v.kg = 1; v.km = 1;
  }

  // ===============================================================================================
  // voice rendering
  // ===============================================================================================
  stemGain(stem) { return (this.stemMask >> stem) & 1 ? MIX[stem] : 0; }

  renderKick(v, n) {
    const L = this.mainL, R = this.mainR, isr = this.isr, g = this.stemGain(S_KICK) * v.vel;
    const peMul = this.kPeMul, clickMul = this.kClickMul, atkInc = this.kAtkInc, aMul = v.aMul, km = v.km, fStart = v.fStart;
    let ph = v.ph, pe = v.pe, a = v.a, atk = v.atk, click = v.click, rs = v.rs, kg = v.kg;
    for (let i = 0; i < n; i++) {
      pe *= peMul;
      ph += (47 + (fStart - 47) * pe) * isr; if (ph >= 1) ph -= 1;
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      click *= clickMul;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = (sc(Math.sin(TWO_PI * ph) * a * 1.7) * 0.9 + rs * NOISE_SCALE * click * 0.3) * atk * kg * g;
      L[i] += y; R[i] += y;
      a *= aMul; kg *= km;
    }
    v.ph = ph; v.pe = pe; v.a = a; v.atk = atk; v.click = click; v.rs = rs; v.kg = kg;
    if (a * kg < 0.002) v.on = false;
  }

  renderBoom(v, n) {
    const L = this.mainL, R = this.mainR, isr = this.isr, g = this.stemGain(S_KICK) * v.vel * 0.55;
    const peMul = this.boomPeMul, aMul = this.boomMul, atkInc = this.boomAtkInc, km = v.km;
    let ph = v.ph, pe = v.pe, a = v.a, atk = v.atk, kg = v.kg;
    for (let i = 0; i < n; i++) {
      pe *= peMul;
      ph += (41.2 + 26 * pe) * isr; if (ph >= 1) ph -= 1;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = Math.sin(TWO_PI * ph) * a * atk * kg * g;
      L[i] += y; R[i] += y;
      a *= aMul; kg *= km;
    }
    v.ph = ph; v.pe = pe; v.a = a; v.atk = atk; v.kg = kg;
    if (a * kg < 0.002) v.on = false;
  }

  renderSnare(v, n) {
    const L = this.mainL, R = this.mainR, isr = this.isr, g = this.stemGain(S_SNARE) * v.vel;
    const kHp = this.snHp, kLp = this.snLp, atkInc = this.snAtkInc, peMul = this.snPeMul, bMul = v.bMul, nMul = v.nMul, km = v.km;
    let p1 = v.p1, pe = v.pe, ba = v.ba, na = v.na, atk = v.atk, lp = v.lp, lp2 = v.lp2, rs = v.rs, kg = v.kg;
    for (let i = 0; i < n; i++) {
      pe *= peMul;
      p1 += 188 * (1 + 0.5 * pe) * isr; if (p1 >= 1) p1 -= 1;
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      const w = rs * NOISE_SCALE;
      lp += kHp * (w - lp);
      lp2 += kLp * (w - lp - lp2);
      atk += atkInc; if (atk > 1) atk = 1;
      const y = (Math.sin(TWO_PI * p1) * ba * 0.6 + lp2 * na * 1.35) * atk * kg * g;
      L[i] += y; R[i] += y;
      ba *= bMul; na *= nMul; kg *= km;
    }
    v.p1 = p1; v.pe = pe; v.ba = ba; v.na = na; v.atk = atk; v.lp = lp; v.lp2 = lp2; v.rs = rs; v.kg = kg;
    if ((na > ba ? na : ba) * kg < 0.003) v.on = false;
  }

  renderNoise(v, n) {
    const L = this.mainL, R = this.mainR, g = this.stemGain(v.stem) * v.vel;
    const gl = v.gl * g, gr = v.gr * g, k1 = v.k1, k2 = v.k2, aMul = v.aMul, atkInc = v.atkInc, km = v.km;
    let a = v.a, atk = v.atk, lp1 = v.lp1, lp2 = v.lp2, rs = v.rs, kg = v.kg;
    for (let i = 0; i < n; i++) {
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      const w = rs * NOISE_SCALE;
      lp1 += k1 * (w - lp1);
      const h1 = w - lp1;
      lp2 += k2 * (h1 - lp2);
      atk += atkInc; if (atk > 1) atk = 1;
      const y = (h1 - lp2) * a * atk * kg * 1.5;
      L[i] += y * gl; R[i] += y * gr;
      a *= aMul; kg *= km;
    }
    v.a = a; v.atk = atk; v.lp1 = lp1; v.lp2 = lp2; v.rs = rs; v.kg = kg;
    if (a * kg < 0.003) v.on = false;
  }

  /** the 303: band-limited saw -> resonant state-variable low-pass (envelope per note) -> saturation */
  renderBass(v, n) {
    const L = this.dkL, R = this.dkR, isr = this.isr, g = this.stemGain(S_BASS), maxCut = this.sr * 0.45;
    const atkK = this.bassAtkK, relMul = this.bassRelMul, glide = this.bassGlide;
    const feMul = v.feMul, base = v.base, depth = v.depth, k = v.k, drive = v.drive, vel = v.vel, ft = v.ft, km = v.km;
    let ph = v.ph, f = v.f, e = v.e, gate = v.gate, fe = v.fe, c1 = v.c1, c2 = v.c2, cc = v.cc, a1 = v.a1, a2 = v.a2, a3 = v.a3, kg = v.kg;
    for (let i = 0; i < n; i++) {
      if (cc === 0) {
        cc = 16;
        let cut = base + depth * fe;
        if (cut > maxCut) cut = maxCut;
        const t = Math.tan(Math.PI * cut * isr);
        a1 = 1 / (1 + t * (t + k)); a2 = t * a1; a3 = t * a2;
      }
      cc--;
      f += (ft - f) * glide;
      const inc = f * isr;
      ph += inc; if (ph >= 1) ph -= 1;
      let saw = 2 * ph - 1;
      if (ph < inc) { const t = ph / inc; saw -= t + t - t * t - 1; } else if (ph > 1 - inc) { const t = (ph - 1) / inc; saw -= t * t + t + t + 1; }
      const v3 = saw * 0.7 - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
      c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
      if (gate > 0) {
        gate--;
        e += (1 - e) * atkK;
      } else e *= relMul;
      const y = sc(v2 * drive) * e * vel * kg * g * 0.62;
      L[i] += y; R[i] += y;
      fe *= feMul; kg *= km;
    }
    v.ph = ph; v.f = f; v.e = e; v.gate = gate; v.fe = fe; v.c1 = c1; v.c2 = c2; v.cc = cc; v.a1 = a1; v.a2 = a2; v.a3 = a3; v.kg = kg;
    if (kg < 0.001 || (gate <= 0 && e < 0.0005)) { v.on = false; v.e = 0; }
  }

  renderPluck(v, n) {
    const L = this.dkL, R = this.dkR, S = this.send, g = this.stemGain(S_ARP) * v.vel;
    const cInc = v.cInc, mInc = v.mInc, idxMul = this.fmIdxMul, aMul = this.fmAMul, atkInc = this.fmAtkInc, km = v.km;
    const gl = v.gl * g, gr = v.gr * g;
    let cph = v.cph, mph = v.mph, idx = v.idx, a = v.a, atk = v.atk, kg = v.kg;
    for (let i = 0; i < n; i++) {
      mph += mInc; if (mph >= 1) mph -= 1;
      cph += cInc; if (cph >= 1) cph -= 1;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = Math.sin(TWO_PI * cph + (idx + 0.3) * Math.sin(TWO_PI * mph)) * a * atk * kg;
      L[i] += y * gl; R[i] += y * gr;
      S[i] += y * g * 0.7;
      idx *= idxMul; a *= aMul; kg *= km;
    }
    v.cph = cph; v.mph = mph; v.idx = idx; v.a = a; v.atk = atk; v.kg = kg;
    if (a * kg < 0.004) v.on = false;
  }

  renderBeds(n) {
    const L = this.dkL, R = this.dkR, isr = this.isr, layerK = this.layerK;
    const padTarget = LAYERS[this.activeState] & L_PAD ? 1 : 0;
    // drone: always under the song, quiet
    const droneG = this.stemGain(S_DRONE);
    const ph = this.dronePh;
    const f0 = this.midiHz[DRONE_MIDI[0]] * isr, f1 = (this.midiHz[DRONE_MIDI[1]] + 0.31) * isr, f2 = this.midiHz[DRONE_MIDI[2]] * isr;
    const droneTarget = this.pos >= 0 ? 1 : 0;
    let dg = this.droneGain, lfo = this.droneLfo;
    lfo += this.droneLfoInc * n; if (lfo >= 1) lfo -= 1;
    const swell = 0.8 + 0.2 * Math.sin(TWO_PI * lfo);
    for (let i = 0; i < n; i++) {
      dg += (droneTarget - dg) * layerK * 0.25;
      ph[0] += f0; if (ph[0] >= 1) ph[0] -= 1;
      ph[1] += f1; if (ph[1] >= 1) ph[1] -= 1;
      ph[2] += f2; if (ph[2] >= 1) ph[2] -= 1;
      const a = Math.sin(TWO_PI * ph[0]), b = Math.sin(TWO_PI * ph[1]), c = Math.sin(TWO_PI * ph[2]) * 0.5;
      const y = dg * swell * droneG;
      L[i] += (a + c) * y; R[i] += (b + c) * y;
    }
    this.droneGain = dg; this.droneLfo = lfo;

    if (padTarget === 0 && this.padGain < 0.0005) { this.padGain = 0; return; }
    const padG = this.stemGain(S_PAD);
    const chord = PAD_CHORDS[this.bar];
    const inc = this.padInc, pp = this.padPh;
    const glide = this.padGlide;
    for (let j = 0; j < 6; j++) { // glide toward the bar's chord, once per segment
      const target = this.midiHz[chord[j >> 1]] * (j & 1 ? 1.0045 : 0.9955) * isr;
      inc[j] += (target - inc[j]) * Math.min(1, glide * n);
    }
    const k = this.padK;
    let g = this.padGain, l1 = this.padL1, l2 = this.padL2, r1 = this.padR1, r2 = this.padR2;
    for (let i = 0; i < n; i++) {
      g += (padTarget - g) * layerK * 0.4;
      let xl = 0, xr = 0;
      for (let j = 0; j < 6; j++) {
        pp[j] += inc[j]; if (pp[j] >= 1) pp[j] -= 1;
        const s = 2 * pp[j] - 1;
        if (j & 1) xr += s; else xl += s;
      }
      l1 += k * (xl - l1); l2 += k * (l1 - l2);
      r1 += k * (xr - r1); r2 += k * (r1 - r2);
      L[i] += l2 * g * padG * 0.5; R[i] += r2 * g * padG * 0.5;
    }
    this.padGain = g; this.padL1 = l1; this.padL2 = l2; this.padR1 = r1; this.padR2 = r2;
  }

  // ===============================================================================================
  // segment: voices -> buses -> delay -> master
  // ===============================================================================================
  renderSegment(oL, oR, off, n) {
    const mono = oL === oR;
    const runTarget = this.runOn ? 1 : 0;
    if (this.silent && runTarget === 0) {
      for (let i = 0; i < n; i++) { oL[off + i] = 0; oR[off + i] = 0; }
      if (this.stopping) this.stop();
      return;
    }
    this.silent = false;
    const mainL = this.mainL, mainR = this.mainR, dkL = this.dkL, dkR = this.dkR, send = this.send;
    mainL.fill(0, 0, n); mainR.fill(0, 0, n); dkL.fill(0, 0, n); dkR.fill(0, 0, n); send.fill(0, 0, n);

    for (let i = 0; i < this.kicks.length; i++) if (this.kicks[i].on) this.renderKick(this.kicks[i], n);
    if (this.boom.on) this.renderBoom(this.boom, n);
    for (let i = 0; i < this.snares.length; i++) if (this.snares[i].on) this.renderSnare(this.snares[i], n);
    for (let i = 0; i < this.noises.length; i++) if (this.noises[i].on) this.renderNoise(this.noises[i], n);
    if (this.crash.on) this.renderNoise(this.crash, n);
    if (this.basses[0].on) this.renderBass(this.basses[0], n);
    if (this.basses[1].on) this.renderBass(this.basses[1], n);
    for (let i = 0; i < this.plucks.length; i++) if (this.plucks[i].on) this.renderPluck(this.plucks[i], n);
    this.renderBeds(n);

    const duck = this.duckBuf;
    let de = this.duckE, up = this.duckUp;
    const dTgt = this.duckTgt, dInc = this.duckInc, dRel = this.duckRel;
    for (let i = 0; i < n; i++) {
      if (up) { de += dInc; if (de >= dTgt) { de = dTgt; up = false; } } else de *= dRel;
      duck[i] = de;
    }
    this.duckE = de; this.duckUp = up;

    const bl = this.dlBufL, br = this.dlBufR, len = this.dlLen, lpk = this.dlLpK;
    let w = this.dlPos, lpL = this.dlLpL, lpR = this.dlLpR;
    const lvK = this.lvK, lvT = this.levelTarget, trimK = this.trimK, trimT = STATE_TRIM[this.activeState] || this.trim;
    const runInc = this.runInc, offInc = this.stopping ? this.offDownInc : this.runInc, offTarget = this.stopping ? 0 : 1;
    let lv = this.lv, trim = this.trim, run = this.runGain, og = this.offGain;
    const dcR = this.dcR;
    let dxL = this.dcXL, dyL = this.dcYL, dxR = this.dcXR, dyR = this.dcYR;
    let bad = false;
    for (let i = 0; i < n; i++) {
      const wl = bl[w], wr = br[w];
      lpL += lpk * (wl - lpL); lpR += lpk * (wr - lpR);
      bl[w] = send[i] + lpR * 0.42;
      br[w] = lpL * 0.42;
      if (++w >= len) w = 0;
      const d = 1 - 0.55 * duck[i];
      lv += (lvT - lv) * lvK;
      trim += (trimT - trim) * trimK;
      if (run < runTarget) { run += runInc; if (run > 1) run = 1; } else if (run > runTarget) { run -= runInc; if (run < 0) run = 0; }
      if (og < offTarget) { og += offInc; if (og > 1) og = 1; } else if (og > offTarget) { og -= offInc; if (og < 0) og = 0; }
      const gain = trim * lv;
      const xl = (mainL[i] + dkL[i] * d + wl * 0.55) * gain;
      const xr = (mainR[i] + dkR[i] * d + wr * 0.55) * gain;
      let yl = xl - dxL + dcR * dyL; dxL = xl; dyL = yl;
      let yr = xr - dxR + dcR * dyR; dxR = xr; dyR = yr;
      // limiter: linear below 0.7, asymptote 0.949
      const al = yl < 0 ? -yl : yl, ar = yr < 0 ? -yr : yr;
      if (al > 0.7) { const t = (al - 0.7) / 0.249; const o = 0.7 + 0.249 * (t / (1 + t)); yl = yl < 0 ? -o : o; }
      if (ar > 0.7) { const t = (ar - 0.7) / 0.249; const o = 0.7 + 0.249 * (t / (1 + t)); yr = yr < 0 ? -o : o; }
      const fade = run * og;
      yl *= fade; yr *= fade;
      if (yl - yl !== 0 || yr - yr !== 0) { bad = true; yl = 0; yr = 0; }
      if (mono) oL[off + i] = 0.5 * (yl + yr); else { oL[off + i] = yl; oR[off + i] = yr; }
    }
    this.dlPos = w; this.dlLpL = lpL; this.dlLpR = lpR;
    this.lv = lv; this.trim = trim; this.runGain = run; this.offGain = og;
    this.dcXL = dxL; this.dcYL = dyL; this.dcXR = dxR; this.dcYR = dyR;

    if (bad) {
      this.nanResets++;
      this.resetDsp();
      this.droneGain = 0; this.padGain = 0; this.dronePh.fill(0); this.droneLfo = 0;
      this.trim = STATE_TRIM[this.activeState]; this.lv = this.levelTarget;
    }
    if (this.stopping && og === 0) this.stop();
    else if (runTarget === 0 && run === 0) { this.resetDsp(); this.silent = true; } // held: nothing rings on into the resume
  }

  // ===============================================================================================
  readParams(p) {
    let st = first(p.state, this.requested);
    st = st === st ? Math.round(st) : this.requested;
    this.requested = st < 0 ? 0 : st > 5 ? 5 : st;
    let level = first(p.level, 1);
    if (!(level >= 0)) level = 0; else if (level > 1) level = 1;
    this.levelTarget = level;
    if (!this.lvInit) { this.lv = level; this.lvInit = true; }
    const run = first(p.run, 1);
    this.runOn = !(run < 0.5);
    let seq = first(p.seq, this.lastSeq);
    seq = seq === seq ? Math.round(seq) : this.lastSeq;
    if (!this.runOn) {
      // anything sent before or during a hold is stale by the time the song resumes
      this.lastSeq = seq; this.haveOffset = false;
    } else if (seq !== this.lastSeq) {
      this.lastSeq = seq;
      const offset = first(p.offsetSec, 0) + first(p.offsetFrac, 0);
      if (seq > 0 && offset - offset === 0) { this.offset = offset; this.haveOffset = true; }
    }
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return !this.dead;
    const oL = out[0], oR = out.length > 1 ? out[1] : out[0];
    const N = oL.length;
    if (this.dead) { oL.fill(0); oR.fill(0); return false; }
    this.readParams(parameters);
    if (!this.running) {
      if (this.requested === ST_OFF) { oL.fill(0); oR.fill(0); return true; }
      this.start();
    }
    this.stopping = this.requested === ST_OFF;

    const isr = this.isr;
    let rate = 1;
    this.locked = this.runOn && this.haveOffset && !this.stopping && !isFree(this.activeState);
    if (this.locked) {
      const target = currentTime + this.offset;
      let err = target - this.pos;
      if (!this.everLocked) {
        this.everLocked = true;
        if (err > SNAP_LATE_S || err < -SNAP_LATE_S) { this.seekTo(target); err = 0; }
      }
      this.errorS = err;
      if (err > SEEK_S || err < -SEEK_S) this.seekPending = true;
      else {
        this.seekPending = false;
        const slew = err * SLEW_GAIN;
        rate = 1 + (slew > MAX_SLEW ? MAX_SLEW : slew < -MAX_SLEW ? -MAX_SLEW : slew);
      }
    } else this.seekPending = false;
    this.rate = rate;

    let i = 0;
    while (i < N && this.running) {
      let n = N - i;
      if (n > 128) n = 128;
      if (this.runOn) {
        if (this.seekPending) {
          // wait (without new notes) for the next 16th of the TARGET timeline, then jump exactly onto it
          const at = currentTime + i * isr + this.offset;
          const boundary = Math.ceil(at / STEP_S - 1e-6) * STEP_S;
          const k = Math.ceil((boundary - at - EPS_S) * this.sr);
          if (k <= 0) { this.seekTo(boundary); this.seekPending = false; this.seeks++; continue; }
          if (k < n) n = k;
        } else {
          this.fireDue();
          const k = Math.ceil((this.nextStep * STEP_S - EPS_S - this.pos) / (rate * isr));
          if (k >= 1 && k < n) n = k;
        }
      }
      this.renderSegment(oL, oR, i, n);
      if (this.runOn && this.running) this.pos += n * rate * isr;
      i += n;
    }
    for (; i < N; i++) { oL[i] = 0; oR[i] = 0; }
    for (let c = 2; c < out.length; c++) out[c].fill(0);
    return true;
  }
}

registerProcessor('sw-acid', SwAcid);
