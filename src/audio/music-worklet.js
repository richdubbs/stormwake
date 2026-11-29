/**
 * STORMWAKE reactive arcade soundtrack: AudioWorklet processor "sw-music" (stereo out, no inputs).
 * Plain JS, fully self-contained (no import / export). Loaded with audioWorklet.addModule(). Params
 * mirror MUSIC_PARAMS in src/audio/protocol.ts (k-rate `state`, `level`); processorOptions {seed}.
 *
 * CLOCK. 142 BPM (x1.06 = 150.52 BPM in the final-lap state), 4/4, 16 steps per bar, sequenced on a
 * 32nd-note "tick" grid (32 ticks per bar; even ticks = 16th steps, odd ticks = hat rolls). Tick n of
 * bar b fires at frame round(barBase + n * tickLen); barBase is a float64 bar-line position, so there is
 * no drift and everything is locked to sample frames (nothing depends on the main thread). Tempo changes
 * only on a bar line (new tickLen from that bar on).
 *
 * BAR STRUCTURE. 8-bar loop, one chord per bar, every layer reads the same chord table (so any layer
 * combination is consonant), E natural minor:
 *   bar   1    2     3     4   | 5    6     7    8
 *         Em7  Cmaj7 Gmaj7 D7  | Em7  Cmaj7 Am7  B7      (i VI III VII | i VI iv V)
 * Results variant (relative major, plagal ending): Gmaj7 Dadd9 Em7 Cmaj7 | Gmaj7 Dadd9 Cmaj7 Gmaj7.
 * Per bar: pads re-voice the chord on the downbeat; bass / stab / arp / bell / brass patterns come in an
 * A and a B variant (even / odd bars); drums use kick+snare variants per bar (bar 4 a busier turnaround,
 * bar 8 a 16th snare roll into the loop), open hat on the "and" of beat 4; the lead plays a fixed 8-bar
 * melody; in the final lap bars 4 and 8 also get 32nd hat rolls.
 *
 * LAYERS (cumulative stems mixed by state; bit mask in `layerMask`):
 *   L1 (bit0) title: syncopated "pumping" groove bass (saw+sub, distorted, sidechained), pads (detuned
 *             saws, slow filter + drift), light perc (soft kick, rim, off-beat hats).
 *   L2 (bit1) race: breakbeat drums (amen-flavoured kick / snare / ghost snares / closed + open hats),
 *             driving 8th/16th bassline, off-beat saw-chord stabs. L1 pads stay underneath, quiet (0.35).
 *   L3 (bit2) intense: distorted portamento + vibrato saw "synth-guitar" lead, FM pluck arpeggios
 *             (ping-pong delay), FM bells.
 *   L4 (bit3) final: double-time hats (16ths + 32nd rolls), urgent brass chord hits, tempo x1.06.
 *   results (bit4): pads + soft arps + soft bells + soft kick (relative major).
 * Stem gains change ONLY at bar lines (sample-accurate). A stem that was silent snaps on (its voices
 * were killed when it faded out, so nothing is revealed mid-note); an audible one changes with a ~40 ms
 * equal-power ramp, and a stem's voices are killed when its fade-out has finished. Stepping up plays a
 * riser through the last beat of the previous bar + a crash on the bar line; stepping down plays a soft
 * down-sweep tail. `off` applies at the next bar line, fades the master over exactly one bar, then the
 * sequencer stops and resets (the next start is bar 0, tick 0).
 *
 * STATE REQUESTS. `state` is read once per render quantum; the latest request wins at the next bar line
 * (rapid flapping is safe). From idle the music starts on the quantum that first asks for a state.
 *
 * MIX. stems -> sidechain duck (every kick) -> sum + dotted-8th ping-pong delay + reverb -> master trim
 * x level -> DC block -> glue saturator (|x| < 0.8) -> safety limiter (|x| <= 0.95 guaranteed). A
 * non-finite sample resets all DSP state (NaN guard). Loudness is trimmed per state (about -14 dBFS RMS).
 *
 * VOICES (preallocated, <= 24 at once): kick 2, snare 2, hat 3, crash 1, sweep 1, bass 2, stab 2, pad 2,
 * brass 2, lead 1, FM 6. No allocation in process(). Deterministic: no Math.random; the noise of every
 * percussive voice is seeded from (processorOptions.seed (default 1), trigger frame, stem, kind), so it
 * does not depend on voice allocation or on which other layers are playing.
 *
 * Test hooks (plain properties, inert in the browser): bar (bars completed), activeState, tempoMul,
 * layerMask, transitions (getter: chronological [{frame, bar, from, to}], ring of 128), transitionCount,
 * stemMask (bit per stem: debug solo), stemGain (current per-stem gain), voicesActive, voicesMax,
 * peakMix (max |output of the glue saturator|), nanResets, frame (frames rendered since the first call),
 * maxGainStep (largest per-sample change of a stem's fade gain; 1 = a hard switch), stolen[0] (voices
 * stolen while still above -20 dB of their peak).
 */

const TWO_PI = 6.283185307179586;
const BASE_BPM = 142;
const FINAL_LIFT = 1.06;
const TICKS_PER_BAR = 32;

const ST_OFF = 0, ST_TITLE = 1, ST_RACE = 2, ST_INTENSE = 3, ST_FINAL = 4, ST_RESULTS = 5;
const RANK = [0, 1, 2, 3, 4, 1];
const MASK = [0, 1, 3, 7, 15, 16];

const N_STEMS = 13;
const S_DRUM = 0, S_SNARE = 1, S_PERC = 2, S_BASS1 = 3, S_BASS2 = 4, S_STAB = 5, S_PAD = 6, S_LEAD = 7,
  S_ARP = 8, S_BELL = 9, S_HAT2 = 10, S_BRASS = 11, S_FX = 12;

// static mix balance per stem, sends and sidechain depth
const MIXG = [0.436, 0.283, 0.368, 0.694, 0.463, 0.409, 0.115, 0.125, 0.206, 0.075, 1.283, 0.187, 0.55];
const REV_SEND = [0.035, 0.2, 0.06, 0, 0, 0.14, 0.24, 0.12, 0.1, 0.34, 0.02, 0.1, 0.2];
const DLY_SEND = [0, 0.04, 0, 0, 0, 0.16, 0, 0.3, 0.46, 0.4, 0, 0.1, 0];
const DUCK_AMT = [0, 0, 0, 0.5, 0.42, 0.3, 0.5, 0.12, 0.14, 0.04, 0, 0.25, 0];

// per-state stem targets (gain domain, 1 = nominal)
const STEM_T = new Float32Array(6 * N_STEMS);
function setT(state, stem, v) { STEM_T[state * N_STEMS + stem] = v; }
setT(ST_TITLE, S_PERC, 1); setT(ST_TITLE, S_BASS1, 1); setT(ST_TITLE, S_PAD, 1); setT(ST_TITLE, S_FX, 1);
for (let s = ST_RACE; s <= ST_FINAL; s++) {
  setT(s, S_DRUM, 1); setT(s, S_SNARE, 1); setT(s, S_BASS2, 1); setT(s, S_STAB, 1); setT(s, S_PAD, 0.35); setT(s, S_FX, 1);
}
for (let s = ST_INTENSE; s <= ST_FINAL; s++) { setT(s, S_LEAD, 1); setT(s, S_ARP, 1); setT(s, S_BELL, 1); }
setT(ST_FINAL, S_HAT2, 1); setT(ST_FINAL, S_BRASS, 1);
setT(ST_RESULTS, S_PERC, 1.0); setT(ST_RESULTS, S_PAD, 1.3); setT(ST_RESULTS, S_ARP, 0.8);
setT(ST_RESULTS, S_BELL, 1.1); setT(ST_RESULTS, S_FX, 1);
// loudness compensation per state (layers add up, so denser states are trimmed)
const STATE_TRIM = [1, 1.11, 1.06, 0.955, 0.9, 1.58];

// ---------------------------------------------------------------------------------------------------
// shared tables / tiny helpers
// ---------------------------------------------------------------------------------------------------
const SIN = new Float32Array(4098);
for (let i = 0; i < 4098; i++) SIN[i] = Math.sin((i / 4096) * TWO_PI);
/** table sine, p in [0,1) */
function sinT(p) {
  const x = p * 4096;
  const i = x | 0;
  const a = SIN[i];
  return a + (SIN[i + 1] - a) * (x - i);
}
/** soft saturator, odd, bounded to +-1 */
function sc(x) {
  return x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x);
}
const MIDI_HZ = new Float64Array(160);
for (let i = 0; i < 160; i++) MIDI_HZ[i] = 440 * Math.pow(2, (i - 69) / 12);
function mix32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) | 0;
}
const NOISE_SCALE = 4.656612873077393e-10; // 1 / 2^31

// ---------------------------------------------------------------------------------------------------
// musical material
// ---------------------------------------------------------------------------------------------------
/** 16-step pattern string -> velocities 0..1 ('.' = rest, digit = velocity/9; spaces ignored) */
function pat(str) {
  const a = new Float32Array(16);
  let k = 0;
  for (let i = 0; i < str.length && k < 16; i++) {
    const ch = str.charCodeAt(i);
    if (ch === 32) continue;
    a[k++] = ch === 46 ? 0 : (ch - 48) / 9;
  }
  return a;
}
/** bass pattern string -> semitone offsets above the chord root (-99 = rest) */
function bpat(str) {
  const a = new Int8Array(16).fill(-99);
  let k = 0;
  for (let i = 0; i < str.length && k < 16; i++) {
    const c = str[i];
    if (c === ' ') continue;
    // 0 root, o octave, 5 fifth, v the chord's own 7th (10 or 11 semitones), t the chord's own 3rd (3 or 4)
    a[k++] = c === '0' ? 0 : c === 'o' ? 12 : c === '5' ? 7 : c === 'v' ? 100 : c === 't' ? 101 : -99;
  }
  return a;
}

// drums (L2). bar variant per bar of the 8-bar loop
const KICKS = [pat('9.5. .... 9.7. ....'), pat('9.5. ..4. 9.7. ....'), pat('9.5. .... 9... ....'), pat('9.5. ...5 9.7. .6..')];
const SNARES = [pat('.... 9..2 .2.. 9..2'), pat('.... 9.2. ...2 9.2.'), pat('.... 9..2 ..5. 9577'), pat('.... 9..2 .2.. 9.5.')];
const HATS = [pat('9.3. 7.3. 9.3. 7...'), pat('9.3. 7.3. 9.3. ....')];
const OPENH = [pat('.... .... .... ..8.'), pat('.... ..6. .... ..8.'), pat('.... .... .... ....')];
const BAR_KICK = [0, 1, 0, 3, 0, 1, 0, 2];
const BAR_SNARE = [0, 1, 0, 3, 0, 1, 0, 2];
const BAR_HAT = [0, 0, 0, 0, 0, 0, 0, 1];
const BAR_OPEN = [0, 1, 0, 2, 0, 1, 0, 2];
const HATS2 = pat('.3.5 .3.5 .3.5 .3.5'); // L4 16ths between the L2 eighths
// L1 / results perc
const P_KICK = [pat('8... .... 8..5 ....'), pat('8... .... 8... ..5.')];
const P_RIM = pat('.... 4... .... 4...');
const P_HAT = pat('..4. ..3. ..4. ..3.');
const R_KICK = pat('6... .... 5... ....');
// basses
const BASS1 = [bpat('0..0 ..o. 0..0 ..5.'), bpat('0..0 ..o. 0..o ..v.')];
const BASS2 = [bpat('0.0o 0.50 0.0o 0.5v'), bpat('00.o 0.50 00.o 0.5.')];
// stabs / brass
const STABS = [pat('..9. .6.. ..9. 5.7.'), pat('..9. ..7. .9.. ..8.')];
const BRASS = [pat('9..7 ..6. 8... 7.6.'), pat('9..7 ..6. ..8. 7.6.')];
// arps (index into chord tones, 4 per octave)
const ARP_SEQ = [
  [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 4, 3],
  [0, 2, 1, 3, 2, 4, 3, 5, 4, 3, 2, 3, 2, 1, 2, 0],
];
const ARP_RES = [0, 1, 2, 3, 4, 3, 2, 1];
const BELL_A = pat('8... .... .5.. ....');
const BELL_B = pat('8... ..5. .... ..5.');

// chords: [pitch class, intervals]
const Q_M7 = [0, 3, 7, 10], Q_MAJ7 = [0, 4, 7, 11], Q_D7 = [0, 4, 7, 10], Q_ADD9 = [0, 4, 7, 14];
const PROG_MAIN = [[4, Q_M7], [0, Q_MAJ7], [7, Q_MAJ7], [2, Q_D7], [4, Q_M7], [0, Q_MAJ7], [9, Q_M7], [11, Q_D7]];
const PROG_RES = [[7, Q_MAJ7], [2, Q_ADD9], [4, Q_M7], [0, Q_MAJ7], [7, Q_MAJ7], [2, Q_ADD9], [0, Q_MAJ7], [7, Q_MAJ7]];
function buildProg(prog) {
  const tones = new Int16Array(32), roots = new Int16Array(8);
  for (let b = 0; b < 8; b++) {
    const pc = prog[b][0], q = prog[b][1];
    const r = 52 + ((((pc - 52) % 12) + 12) % 12);
    for (let k = 0; k < 4; k++) tones[b * 4 + k] = r + q[k];
    roots[b] = 28 + ((((pc - 28) % 12) + 12) % 12);
  }
  return { tones, roots };
}
const CH_MAIN = buildProg(PROG_MAIN), CH_RES = buildProg(PROG_RES);

// lead melody (8 bars): flattened [step, midi, lenSteps, ...] per bar
const LEAD = [
  [0, 76, 6, 6, 74, 2, 8, 71, 4, 12, 74, 2, 14, 76, 2],          // Em7
  [0, 79, 6, 6, 76, 2, 8, 72, 4, 12, 76, 4],                      // Cmaj7
  [0, 74, 4, 4, 79, 4, 8, 83, 6, 14, 81, 2],                      // Gmaj7
  [0, 81, 6, 6, 78, 2, 8, 74, 4, 12, 78, 2, 14, 81, 2],          // D7
  [0, 83, 8, 8, 79, 4, 12, 76, 4],                                // Em7
  [0, 79, 4, 4, 84, 4, 8, 83, 4, 12, 79, 4],                      // Cmaj7
  [0, 81, 6, 6, 79, 2, 8, 76, 4, 12, 72, 2, 14, 76, 2],          // Am7
  [0, 78, 4, 4, 75, 4, 8, 71, 4, 12, 81, 4],                      // B7
];

// ---------------------------------------------------------------------------------------------------
// voice records (preallocated; all fields initialised so shapes never change)
// ---------------------------------------------------------------------------------------------------
class Kick { constructor() { this.on = false; this.stem = 0; this.ph = 0; this.f = 0; this.fEnd = 0; this.a = 0; this.atk = 0; this.cl = 0; this.vel = 0; this.drv = 1; this.lvl = 0; this.rs = 1; } }
class Snare { constructor() { this.on = false; this.stem = 0; this.p1 = 0; this.p2 = 0; this.pe = 0; this.ba = 0; this.na = 0; this.bMul = 0; this.nMul = 0; this.atk = 0; this.lp = 0; this.lp2 = 0; this.vel = 0; this.lvl = 0; this.rs = 1; } }
class Hat { constructor() { this.on = false; this.stem = 0; this.a = 0; this.aMul = 0; this.atk = 0; this.lp1 = 0; this.lp2 = 0; this.gl = 0; this.gr = 0; this.vel = 0; this.open = false; this.lvl = 0; this.rs = 1; } }
class Crash { constructor() { this.on = false; this.a = 0; this.atk = 0; this.l1 = 0; this.r1 = 0; this.l2 = 0; this.r2 = 0; this.vel = 0; this.lvl = 0; this.rl = 1; this.rr = 1; } }
class Sweep { constructor() { this.on = false; this.mode = 0; this.cut = 0; this.cutMul = 1; this.a = 0; this.atk = 0; this.rem = 0; this.tot = 1; this.c1L = 0; this.c2L = 0; this.c1R = 0; this.c2R = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0; this.vel = 0; this.lvl = 0; this.k = 1; this.rl = 1; this.rr = 1; } }
class Bass {
  constructor(stem) {
    this.on = false; this.stem = stem; this.ph1 = 0; this.ph2 = 0; this.f = 0; this.ft = 0; this.e = 0; this.rel = true; this.gate = 0;
    this.fe = 0; this.c1 = 0; this.c2 = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0; this.vel = 0; this.lvl = 0;
    this.drive = 3; this.cBase = 150; this.cPeak = 900; this.feMul = 0.999; this.k = 0.7; this.subG = 0.5;
  }
  /** zero every state variable (NaN recovery / stop) */
  reset() { this.on = false; this.ph1 = 0; this.ph2 = 0; this.f = 0; this.ft = 0; this.e = 0; this.rel = true; this.fe = 0; this.c1 = 0; this.c2 = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0; }
}
class SV {
  constructor() {
    this.on = false; this.stem = 0; this.nOsc = 0;
    this.ph = new Float64Array(10); this.inc = new Float64Array(10); this.baseInc = new Float64Array(10);
    this.gL = new Float32Array(10); this.gR = new Float32Array(10);
    this.e = 0; this.stage = 2; this.gate = 0; this.atkInc = 0; this.sus = 0; this.dMul = 0; this.rMul = 0;
    this.fe = 0; this.feMul = 0; this.cBase = 0; this.cPeak = 0; this.k = 1;
    this.c1L = 0; this.c2L = 0; this.c1R = 0; this.c2R = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.lfo = 0; this.lfoInc = 0; this.lfoDepth = 0; this.drift = 0; this.lvl = 0;
  }
}
class Lead {
  constructor() {
    this.on = false; this.ph1 = 0; this.ph2 = 0; this.ph3 = 0; this.f = 0; this.ft = 0; this.e = 0; this.rel = true; this.gate = 0;
    this.vib = 0; this.vibAmt = 0; this.fe = 0; this.c1 = 0; this.c2 = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.post = 0; this.vel = 0; this.lvl = 0;
  }
  reset() { this.on = false; this.ph1 = 0; this.ph2 = 0; this.ph3 = 0; this.f = 0; this.ft = 0; this.e = 0; this.rel = true; this.vib = 0; this.vibAmt = 0; this.fe = 0; this.c1 = 0; this.c2 = 0; this.cc = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0; this.post = 0; }
}
class FM {
  constructor() {
    this.on = false; this.stem = 0; this.cph = 0; this.mph = 0; this.cInc = 0; this.mInc = 0; this.idx = 0; this.idxEnd = 0; this.idxMul = 0;
    this.a = 0; this.aMul = 0; this.atk = 0; this.gl = 0; this.gr = 0; this.vel = 0; this.lvl = 0; this.kill = 0.004;
  }
}

/** free voice, else the quietest one (a steal); `stolen[0]` counts steals of a voice still above -20 dB of its peak (an audible mid-note cut) for the tests */
function pickVoice(pool, stolen) {
  let best = pool[0];
  for (let i = 0; i < pool.length; i++) {
    const v = pool[i];
    if (!v.on) return v;
    if (v.lvl < best.lvl) best = v;
  }
  if (best.lvl > 0.1) stolen[0]++;
  return best;
}

// ---------------------------------------------------------------------------------------------------
// the processor
// ---------------------------------------------------------------------------------------------------
class SwMusic extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'state', defaultValue: 0, minValue: 0, maxValue: 5, automationRate: 'k-rate' },
      { name: 'level', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super(options);
    const po = options && options.processorOptions;
    let seed = 1;
    if (po && typeof po.seed === 'number' && po.seed === po.seed && Math.abs(po.seed) < 1e15) seed = Math.floor(po.seed) | 0;
    const sr = sampleRate;
    this.seed = seed;
    this.sr = sr;
    this.isr = 1 / sr;
    this.maxCut = sr * 0.45;
    const tc = (tau) => Math.exp(-1 / (tau * sr)); // per-sample decay for a time constant

    // ---- timeline / state machine
    this.frame = 0;
    this.running = false;
    this.starting = false;
    this.stopping = false;
    this.bar = 0; this.tick = 0; this.barAdv = 0;
    this.barBase = 0; this.nextTickFrame = 0;
    this.tickLen1 = (sr * 60) / (BASE_BPM * 8);
    this.tickLen = this.tickLen1;
    this.tempoMul = 1;
    this.patBar = 0; this.patChord = CH_MAIN;
    this.activeState = 0; this.patState = 0; this.requested = 0; this.layerMask = 0;
    this.fadeLen = 1; this.fadePos = 0; this.fadeGain = 1;
    this.stemMask = 0xffff;
    // transition ring
    this._trCap = 128; this._trCount = 0;
    this._trFrame = new Float64Array(128); this._trBar = new Int32Array(128); this._trFrom = new Int8Array(128); this._trTo = new Int8Array(128);
    // diagnostics
    this.voicesActive = 0; this.voicesMax = 0; this.peakMix = 0; this.nanResets = 0;
    this.stolen = new Int32Array(1); this.maxGainStep = 0; this.lastG = new Float32Array(N_STEMS);

    // ---- PRNG streams (xorshift32, int32): one per voice (so killing / re-allocating a voice never changes the
    // noise of another one) plus one for the saw start phases
    this.rsSV = mix32(seed + 0x8000) || 1;
    let seq = 0;
    const rseed = () => mix32(seed + 0x1000 * ++seq) || 1;

    // ---- stems: buses and gains
    this.busL = []; this.busR = [];
    for (let s = 0; s < N_STEMS; s++) { this.busL.push(new Float32Array(128)); this.busR.push(new Float32Array(128)); }
    this.busUsed = new Uint8Array(N_STEMS);
    this.gCur = new Float32Array(N_STEMS); this.gTgt = new Float32Array(N_STEMS); this.gFrom = new Float32Array(N_STEMS);
    this.rampActive = false; this.rampPos = 0; this.rampLen = Math.max(64, Math.round(0.04 * sr));
    this.rampC = new Float32Array(128); this.rampS = new Float32Array(128);
    this.mixL = new Float32Array(128); this.mixR = new Float32Array(128);
    this.rvIn = new Float32Array(128); this.dlL = new Float32Array(128); this.dlR = new Float32Array(128);
    this.duckBuf = new Float32Array(128);
    this.duckE = 0; this.duckUp = false; this.duckTgt = 0;
    this.duckAtkInc = 1 / Math.max(8, 0.0015 * sr); this.duckRel = tc(0.13);
    this.trim = STATE_TRIM[1]; this.trimT = this.trim; this.trimK = 1 - tc(0.04);
    this.lv = 1; this.lvInit = false; this.lvK = 1 - tc(0.015);
    this.dcR = 1 - (TWO_PI * 12) / sr; this.dcXL = 0; this.dcYL = 0; this.dcXR = 0; this.dcYR = 0;

    // ---- voice pools
    this.kicks = [new Kick(), new Kick()];
    this.snares = [new Snare(), new Snare()];
    this.hats = [new Hat(), new Hat(), new Hat()];
    this.crash = new Crash();
    this.sweep = new Sweep();
    for (const v of this.kicks) v.rs = rseed();
    for (const v of this.snares) v.rs = rseed();
    for (const v of this.hats) v.rs = rseed();
    this.crash.rl = rseed(); this.crash.rr = rseed(); this.sweep.rl = rseed(); this.sweep.rr = rseed();
    this.bass1 = new Bass(S_BASS1); this.bass2 = new Bass(S_BASS2);
    this.bass1.drive = 3.2; this.bass1.cBase = 130; this.bass1.cPeak = 1000; this.bass1.feMul = tc(0.13); this.bass1.k = 0.62; this.bass1.subG = 0.55;
    this.bass2.drive = 5.0; this.bass2.cBase = 210; this.bass2.cPeak = 1900; this.bass2.feMul = tc(0.075); this.bass2.k = 0.5; this.bass2.subG = 0.45;
    this.stabs = [new SV(), new SV()];
    this.pads = [new SV(), new SV()];
    this.brass = [new SV(), new SV()];
    this.lead = new Lead();
    this.fms = [new FM(), new FM(), new FM(), new FM(), new FM(), new FM()];
    this.coefA1 = 0; this.coefA2 = 0; this.coefA3 = 0;
    this.kFMul = tc(0.022); this.kAMul = tc(0.085); this.kClMul = tc(0.0012); this.kAtkInc = 1 / (0.0007 * sr);

    // ---- delay (dotted 8th, cross-fed ping-pong) and reverb (Freeverb-style) buffers
    let dsz = 1;
    while (dsz < sr * 0.9) dsz <<= 1;
    this.dlSize = dsz; this.dlMask = dsz - 1;
    this.dlBufL = new Float32Array(dsz); this.dlBufR = new Float32Array(dsz);
    this.dlW = 0; this.dlCur = 6 * this.tickLen; this.dlTgt = this.dlCur; this.dlFbL = 0; this.dlFbR = 0;
    // reverb: 2 input allpass diffusers -> 4-line feedback delay network (Householder), damped
    const rs = sr / 44100;
    const lens = [1087, 1283, 1481, 1667], aps = [142, 107];
    let total = 0;
    this.rvLen = new Int32Array(4); this.rvOff = new Int32Array(4); this.rvIdx = new Int32Array(4);
    this.rvG = new Float64Array(4); this.rvLp = new Float64Array(4);
    for (let i = 0; i < 4; i++) {
      this.rvLen[i] = Math.round(lens[i] * rs); this.rvOff[i] = total; total += this.rvLen[i];
      this.rvG[i] = Math.pow(10, (-3 * this.rvLen[i]) / (sr * 1.7)); // RT60 ~ 1.7 s
    }
    this.apLen = new Int32Array(2); this.apOff = new Int32Array(2); this.apIdx = new Int32Array(2);
    for (let i = 0; i < 2; i++) { this.apLen[i] = Math.round(aps[i] * rs); this.apOff[i] = total; total += this.apLen[i]; }
    this.rvBuf = new Float32Array(total);
    this.rvDamp = 1 - Math.exp((-TWO_PI * 5200) / sr);
    initDerived(this);
  }

  // ===============================================================================================
  // test hooks
  // ===============================================================================================
  get transitions() {
    const cnt = this._trCount, cap = this._trCap, n = cnt < cap ? cnt : cap;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const j = (cnt - n + i) % cap;
      out[i] = { frame: this._trFrame[j], bar: this._trBar[j], from: this._trFrom[j], to: this._trTo[j] };
    }
    return out;
  }
  get transitionCount() { return this._trCount; }
  get stemGain() { return this.gCur; }

  // ===============================================================================================
  // state machine
  // ===============================================================================================
  killAll() {
    this.kicks[0].on = this.kicks[1].on = false;
    this.snares[0].on = this.snares[1].on = false;
    for (let i = 0; i < 3; i++) this.hats[i].on = false;
    this.crash.on = false; this.sweep.on = false; this.bass1.reset(); this.bass2.reset(); this.lead.reset();
    for (let i = 0; i < 2; i++) { this.stabs[i].on = false; this.pads[i].on = false; this.brass[i].on = false; }
    for (let i = 0; i < 6; i++) this.fms[i].on = false;
  }

  killStem(s) {
    for (let i = 0; i < 2; i++) {
      if (this.kicks[i].stem === s) this.kicks[i].on = false;
      if (this.snares[i].stem === s) this.snares[i].on = false;
      if (this.stabs[i].stem === s) this.stabs[i].on = false;
      if (this.pads[i].stem === s) this.pads[i].on = false;
      if (this.brass[i].stem === s) this.brass[i].on = false;
    }
    for (let i = 0; i < 3; i++) if (this.hats[i].stem === s) this.hats[i].on = false;
    for (let i = 0; i < 6; i++) if (this.fms[i].stem === s) this.fms[i].on = false;
    if (s === S_BASS1) this.bass1.on = false;
    if (s === S_BASS2) this.bass2.on = false;
    if (s === S_LEAD) this.lead.on = false;
  }

  /** zero every filter / delay / envelope state (used on stop and as NaN recovery) */
  resetDsp() {
    this.killAll();
    this.dlBufL.fill(0); this.dlBufR.fill(0); this.rvBuf.fill(0); this.rvLp.fill(0);
    this.rvIdx.fill(0); this.apIdx.fill(0);
    this.dlFbL = 0; this.dlFbR = 0; this.dcXL = 0; this.dcYL = 0; this.dcXR = 0; this.dcYR = 0;
    this.duckE = 0; this.duckUp = false;
    for (let s = 0; s < N_STEMS; s++) { this.busL[s].fill(0); this.busR[s].fill(0); }
  }

  logTransition(from, to) {
    const j = this._trCount % this._trCap;
    this._trFrame[j] = this.frame; this._trBar[j] = this.bar; this._trFrom[j] = from; this._trTo[j] = to;
    this._trCount++;
  }

  stemTarget(s, t, snap) {
    const cur = this.gCur[s];
    if (snap || (cur === 0 && this.gTgt[s] === 0)) { this.gCur[s] = t; this.gTgt[s] = t; this.gFrom[s] = t; return; }
    this.gFrom[s] = cur; this.gTgt[s] = t;
  }

  /** apply `to` at a bar line. `snap`: from silence, no ramps / accents. */
  applyState(to, snap) {
    const from = this.activeState;
    this.logTransition(from, to);
    this.activeState = to; this.patState = to; this.layerMask = MASK[to];
    this.tempoMul = to === ST_FINAL ? FINAL_LIFT : 1;
    this.tickLen = this.tickLen1 / this.tempoMul;
    this.dlTgt = 6 * this.tickLen;
    this.trimT = STATE_TRIM[to];
    // finish any ramp still running so gFrom reads the true current gains
    if (this.rampActive) this.finishRamp();
    for (let s = 0; s < N_STEMS; s++) { this.stemTarget(s, STEM_T[to * N_STEMS + s], snap); this.lastG[s] = this.gFrom[s]; }
    if (snap) { this.trim = this.trimT; this.rampActive = false; }
    else { this.rampActive = true; this.rampPos = 0; }
    if (!snap && from !== ST_OFF) {
      if (RANK[to] > RANK[from]) this.trigCrash(1);
      else this.trigSweep(1, Math.round(1.1 * this.sr));
    }
  }

  finishRamp() {
    for (let s = 0; s < N_STEMS; s++) {
      this.gCur[s] = this.gTgt[s]; this.gFrom[s] = this.gTgt[s];
      if (this.gTgt[s] === 0) this.killStem(s);
    }
    this.rampActive = false;
  }

  startSequencer() {
    this.resetDsp();
    this.running = true; this.starting = true; this.stopping = false;
    this.bar = 0; this.tick = 0; this.barAdv = 0; this.barBase = this.frame; this.nextTickFrame = this.frame;
    this.tempoMul = 1; this.tickLen = this.tickLen1;
    this.fadeGain = 1; this.fadePos = 0;
    this.gCur.fill(0); this.gTgt.fill(0); this.gFrom.fill(0);
    this.activeState = 0; this.patState = 0; this.layerMask = 0;
    this.duckE = 0; this.duckUp = false; this.rampActive = false;
  }

  stopSequencer() {
    this.resetDsp();
    this.running = false; this.starting = false; this.stopping = false;
    this.bar = 0; this.tick = 0; this.barAdv = 0;
    this.gCur.fill(0); this.gTgt.fill(0); this.gFrom.fill(0);
    this.activeState = 0; this.patState = 0; this.layerMask = 0; this.tempoMul = 1; this.tickLen = this.tickLen1;
    this.rampActive = false; this.fadeGain = 1;
  }

  barBoundary() {
    const req = this.requested;
    if (this.starting) { this.starting = false; this.applyState(req, true); return; }
    if (this.stopping) {
      this.stopSequencer();
      if (req !== 0) {
        this.startSequencer();
        this.starting = false;
        this.applyState(req, true);
      }
      return;
    }
    if (req !== this.activeState) {
      if (req === 0) {
        this.logTransition(this.activeState, 0);
        this.activeState = 0; this.layerMask = 0; this.stopping = true;
        this.fadeLen = Math.max(1, Math.round(TICKS_PER_BAR * this.tickLen)); this.fadePos = 0;
      } else this.applyState(req, false);
    }
  }

  // ===============================================================================================
  // sequencer events
  // ===============================================================================================
  onTick() {
    const t = this.tick;
    if (t === 0) {
      this.bar += this.barAdv; this.barAdv = 0; // `bar` counts bars completed, advancing exactly on the bar line
      this.barBoundary();
      if (!this.running) return;
    }
    if ((t & 1) === 0) this.onStep(t >> 1); else this.onSub(t >> 1);
    let nt = t + 1;
    if (nt === TICKS_PER_BAR) { nt = 0; this.barAdv = 1; this.barBase += TICKS_PER_BAR * this.tickLen; }
    this.tick = nt;
    this.nextTickFrame = Math.round(this.barBase + nt * this.tickLen);
  }

  onStep(s) {
    const st = this.patState;
    const bi = this.bar & 7;
    const stepLen = 2 * this.tickLen;
    this.patBar = bi; this.patChord = st === ST_RESULTS ? CH_RES : CH_MAIN;
    // riser through the last beat of a bar if a step up is pending
    if (s === 12 && !this.stopping && st !== ST_OFF) {
      const rq = this.requested;
      if (rq !== st && rq !== 0 && RANK[rq] > RANK[st]) {
        const end = Math.round(this.barBase + TICKS_PER_BAR * this.tickLen);
        this.trigSweep(0, end - this.frame);
      }
    }
    if (st === ST_TITLE) {
      const ch = CH_MAIN;
      this.bassSeq(this.bass1, BASS1[bi & 1], s, ch.roots[bi], stepLen, S_BASS1);
      this.percTitle(s, bi);
      if (s === 0) this.trigPad(ch, bi, stepLen);
    } else if (st === ST_RESULTS) {
      const ch = CH_RES;
      if (s === 0) this.trigPad(ch, bi, stepLen);
      if (R_KICK[s] > 0) this.trigKick(S_PERC, R_KICK[s]);
      if ((s & 1) === 0) {
        const idx = ARP_RES[s >> 1];
        this.trigPluck(S_ARP, ch.tones[bi * 4 + (idx & 3)] + 12 * (idx >> 2) + 12, 0.5, s & 2 ? 0.4 : -0.4);
      }
      const bv = (bi & 1) ? BELL_B[s] : BELL_A[s];
      if (bv > 0) this.trigBell(S_BELL, ch.tones[bi * 4 + (s === 0 ? 2 : 1)] + 12, bv * 0.8, s === 0 ? -0.3 : 0.3);
    } else if (st >= ST_RACE) {
      const ch = CH_MAIN;
      this.drums(s, bi);
      this.bassSeq(this.bass2, BASS2[bi & 1], s, ch.roots[bi], stepLen, S_BASS2);
      const sv = STABS[bi & 1][s];
      if (sv > 0) this.trigStab(ch, bi, sv, stepLen);
      if (s === 0) this.trigPad(ch, bi, stepLen);
      if (st >= ST_INTENSE) {
        this.leadSeq(s, bi, stepLen);
        const seq = ARP_SEQ[bi & 1];
        const idx = seq[s];
        this.trigPluck(S_ARP, ch.tones[bi * 4 + (idx & 3)] + 12 * (idx >> 2) + 12, (s % 3 === 0) ? 0.95 : 0.55, (s & 1) ? 0.45 : -0.45);
        const bv = (bi & 1) ? BELL_B[s] : BELL_A[s];
        if (bv > 0) this.trigBell(S_BELL, ch.tones[bi * 4 + (s === 0 ? 2 : 3)] + 12, bv, (s & 2) ? 0.5 : -0.5);
      }
      if (st === ST_FINAL) {
        const h2 = HATS2[s];
        if (h2 > 0) this.trigHat(S_HAT2, h2, false, (s & 2) ? 0.3 : -0.3);
        const bv = BRASS[bi & 1][s];
        if (bv > 0) {
          let len = 1;
          while (len < 4 && BRASS[bi & 1][(s + len) & 15] === 0 && s + len < 16) len++;
          this.trigBrass(ch, bi, bv, len * stepLen);
        }
      }
    }
  }

  /** odd ticks (32nd positions): hat rolls in the final lap, on fill bars */
  onSub(s) {
    if (this.patState === ST_FINAL && s >= 12 && (this.bar & 3) === 3) {
      this.trigHat(S_HAT2, 0.3 + 0.1 * (s - 12), false, (s & 1) ? 0.35 : -0.35);
    }
  }

  drums(s, bi) {
    const kv = KICKS[BAR_KICK[bi]][s];
    if (kv > 0) this.trigKick(S_DRUM, kv);
    const sv = SNARES[BAR_SNARE[bi]][s];
    if (sv > 0) this.trigSnare(S_SNARE, sv, sv < 0.4);
    const hv = HATS[BAR_HAT[bi]][s];
    if (hv > 0) this.trigHat(S_DRUM, hv, false, (s & 2) ? 0.22 : -0.22);
    const ov = OPENH[BAR_OPEN[bi]][s];
    if (ov > 0) this.trigHat(S_DRUM, ov, true, 0.18);
  }

  percTitle(s, bi) {
    const kv = P_KICK[bi & 1][s];
    if (kv > 0) this.trigKick(S_PERC, kv);
    if (P_RIM[s] > 0) this.trigSnare(S_PERC, P_RIM[s], true);
    if (P_HAT[s] > 0) this.trigHat(S_PERC, P_HAT[s], false, (s & 4) ? 0.25 : -0.25);
  }

  bassSeq(v, pattern, s, root, stepLen, stem) {
    let off = pattern[s];
    if (off === -99) return;
    if (off >= 100) { const tn = this.patChord.tones, b = this.patBar * 4; off = off === 100 ? tn[b + 3] - tn[b] : tn[b + 1] - tn[b]; }
    let len = 1;
    while (len < 4 && s + len < 16 && pattern[s + len] === -99) len++;
    if (this.gTgt[stem] <= 0) return;
    const vel = (s & 3) === 0 ? 1 : off === 12 ? 0.55 : 0.5;
    this.trigBass(v, root + off, vel, len * stepLen * 0.92);
  }

  leadSeq(s, bi, stepLen) {
    const notes = LEAD[bi];
    for (let i = 0; i < notes.length; i += 3) {
      if (notes[i] === s) { this.trigLead(notes[i + 1], notes[i + 2] * stepLen * 0.94); return; }
    }
  }

  // ===============================================================================================
  // voice triggers
  // ===============================================================================================
  /** noise seed for a voice, a pure function of (seed, frame, stem, kind): independent of voice allocation, so killing or re-using voices never changes the noise of another note */
  noiseSeed(stem, kind) {
    return mix32(this.seed + Math.imul(this.frame | 0, 0x9e3779b1) + Math.imul(stem + 1, 0x632be5ab) + kind * 0x3c6ef372) || 1;
  }

  duckKick(vel) {
    this.duckTgt = vel > 1 ? 1 : vel; this.duckUp = true;
  }

  trigKick(stem, vel) {
    if (this.gTgt[stem] <= 0) return;
    const v = pickVoice(this.kicks, this.stolen);
    v.on = true; v.stem = stem; v.ph = 0; v.f = 150 + 40 * vel; v.fEnd = 46; v.a = 1; v.atk = 0; v.cl = 1; v.vel = vel; v.drv = 1.8; v.lvl = 1; v.rs = this.noiseSeed(stem, 1);
    this.duckKick(vel);
  }

  trigSnare(stem, vel, ghost) {
    if (this.gTgt[stem] <= 0) return;
    const v = pickVoice(this.snares, this.stolen), sr = this.sr;
    v.on = true; v.stem = stem; v.p1 = 0; v.p2 = 0; v.pe = 1; v.ba = ghost ? 0.5 : 1; v.na = 1; v.atk = 0; v.lp = 0; v.lp2 = 0;
    v.bMul = Math.exp(-1 / ((ghost ? 0.03 : 0.045) * sr));
    v.nMul = Math.exp(-1 / ((ghost ? 0.032 : 0.085) * sr));
    v.vel = vel; v.lvl = 1; v.rs = this.noiseSeed(stem, 2);
  }

  trigHat(stem, vel, open, pan) {
    if (this.gTgt[stem] <= 0) return;
    if (!open) { // a closed hat chokes the open ones
      for (let i = 0; i < 3; i++) { const h = this.hats[i]; if (h.on && h.open) h.aMul = Math.exp(-1 / (0.006 * this.sr)); }
    }
    const v = pickVoice(this.hats, this.stolen), sr = this.sr;
    v.on = true; v.stem = stem; v.a = 1; v.atk = 0; v.lp1 = 0; v.lp2 = 0; v.open = open; v.vel = vel; v.lvl = 1; v.rs = this.noiseSeed(stem, open ? 4 : 3);
    v.aMul = Math.exp(-1 / ((open ? 0.13 : 0.018) * sr));
    const p = (pan + 1) * 0.7853981633974483;
    v.gl = Math.cos(p); v.gr = Math.sin(p);
  }

  trigCrash(vel) {
    const v = this.crash;
    v.on = true; v.a = 1; v.atk = 0; v.l1 = 0; v.r1 = 0; v.l2 = 0; v.r2 = 0; v.vel = vel; v.lvl = 1; v.rl = this.noiseSeed(S_FX, 5); v.rr = this.noiseSeed(S_FX, 6);
  }

  /** mode 0: riser (length `rem` frames, ends exactly at its last frame); mode 1: down-sweep tail */
  trigSweep(mode, rem) {
    if (rem < 64) return;
    const v = this.sweep;
    v.rl = this.noiseSeed(S_FX, 7 + mode); v.rr = this.noiseSeed(S_FX, 9 + mode);
    v.on = true; v.mode = mode; v.rem = rem; v.tot = rem; v.c1L = 0; v.c2L = 0; v.c1R = 0; v.c2R = 0; v.cc = 0; v.atk = 0; v.a = 1; v.vel = 1; v.lvl = 1;
    if (mode === 0) { v.cut = 380; v.cutMul = Math.pow(9500 / 380, 16 / rem); } else { v.cut = 6500; v.cutMul = Math.pow(240 / 6500, 16 / rem); }
    v.k = mode === 0 ? 0.55 : 0.8;
  }

  trigBass(v, midi, vel, gateSamples) {
    const ft = MIDI_HZ[midi | 0];
    if (!v.on) v.e = 0;
    if (!v.on || v.e < 0.02) v.f = ft;
    v.on = true; v.ft = ft; v.vel = vel; v.gate = gateSamples; v.rel = false; v.fe = 1; v.lvl = 1;
  }

  trigLead(midi, gateSamples) {
    const v = this.lead;
    if (this.gTgt[S_LEAD] <= 0) return;
    const ft = MIDI_HZ[midi | 0];
    if (!v.on) v.e = 0;
    if (!v.on || v.e < 0.05) { v.f = ft; v.vibAmt = 0; v.fe = 0; }
    v.on = true; v.ft = ft; v.gate = gateSamples; v.rel = false; v.vel = 1; v.lvl = 1;
  }

  trigPluck(stem, midi, vel, pan) {
    if (this.gTgt[stem] <= 0) return;
    const v = pickVoice(this.fms, this.stolen), sr = this.sr;
    const f = MIDI_HZ[midi | 0];
    v.on = true; v.stem = stem; v.cph = 0; v.mph = 0; v.cInc = f / sr; v.mInc = f / sr;
    v.idx = 2.4 / TWO_PI; v.idxEnd = 0.35 / TWO_PI; v.idxMul = Math.exp(-1 / (0.06 * sr));
    v.a = 1; v.aMul = Math.exp(-1 / (0.1 * sr)); v.atk = 0; v.vel = vel; v.lvl = 1; v.kill = 0.03;
    const p = (pan + 1) * 0.7853981633974483;
    v.gl = Math.cos(p); v.gr = Math.sin(p);
  }

  trigBell(stem, midi, vel, pan) {
    if (this.gTgt[stem] <= 0) return;
    const v = pickVoice(this.fms, this.stolen), sr = this.sr;
    const f = MIDI_HZ[midi | 0];
    v.on = true; v.stem = stem; v.cph = 0; v.mph = 0; v.cInc = f / sr; v.mInc = (f * 3) / sr;
    v.idx = 3.6 / TWO_PI; v.idxEnd = 0.8 / TWO_PI; v.idxMul = Math.exp(-1 / (0.5 * sr));
    v.a = 1; v.aMul = Math.exp(-1 / (0.4 * sr)); v.atk = 0; v.vel = vel; v.lvl = 1; v.kill = 0.03;
    const p = (pan + 1) * 0.7853981633974483;
    v.gl = Math.cos(p); v.gr = Math.sin(p);
  }

  /** prepare a detuned-saw chord voice from this.tmpNotes[0..nn): 2 detuned saws per note, panned apart */
  startSV(v, stem, nn, det, spread, gain, atkS, sus, decT, relT, gateS, cBase, cPeak, feT, q, lfoHz, lfoDepth, drift) {
    const sr = this.sr;
    const notes = this.tmpNotes;
    const nOsc = nn * 2;
    v.on = true; v.stem = stem; v.nOsc = nOsc;
    const g = gain / Math.sqrt(nOsc);
    let rs = this.rsSV;
    for (let k = 0; k < nn; k++) {
      const f = MIDI_HZ[notes[k] | 0];
      for (let j = 0; j < 2; j++) {
        const idx = k * 2 + j;
        const cents = (j === 0 ? -det : det) * (1 + 0.12 * k);
        v.baseInc[idx] = (f * Math.pow(2, cents / 1200)) / sr;
        v.inc[idx] = v.baseInc[idx];
        rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
        v.ph[idx] = (rs >>> 0) / 4294967296;
        let pos = j === 0 ? -spread : spread;
        if (k & 1) pos = -pos;
        const a = (pos + 1) * 0.7853981633974483;
        v.gL[idx] = Math.cos(a) * g; v.gR[idx] = Math.sin(a) * g;
      }
    }
    this.rsSV = rs;
    v.e = 0; v.stage = 0; v.gate = Math.max(1, Math.round(gateS * sr)); v.atkInc = 1 / Math.max(2, atkS * sr);
    v.sus = sus; v.dMul = Math.exp(-1 / (decT * sr)); v.rMul = Math.exp(-1 / (relT * sr));
    v.fe = 1; v.feMul = Math.exp(-1 / (feT * sr)); v.cBase = cBase; v.cPeak = cPeak; v.k = 1 / q;
    v.c1L = 0; v.c2L = 0; v.c1R = 0; v.c2R = 0; v.cc = 0;
    v.lfo = 0; v.lfoInc = lfoHz / sr; v.lfoDepth = lfoDepth; v.drift = drift; v.lvl = 1;
  }

  trigPad(ch, bi, stepLen) {
    if (this.gTgt[S_PAD] <= 0) return;
    const v = pickVoice(this.pads, this.stolen), n = this.tmpNotes;
    const t = ch.tones, b = bi * 4;
    n[0] = t[b] - 12; n[1] = t[b + 2]; n[2] = t[b + 3]; n[3] = t[b + 1] + 12;
    this.startSV(v, S_PAD, 4, 7, 0.8, 1, 0.16, 1, 1, 0.16, stepLen * 16 * this.isr, 650, 2700, 1.1, 1.0, 0.17, 0.28, 0.0012);
  }

  trigStab(ch, bi, vel, stepLen) {
    if (this.gTgt[S_STAB] <= 0) return;
    const v = pickVoice(this.stabs, this.stolen), n = this.tmpNotes;
    const t = ch.tones, b = bi * 4;
    n[0] = t[b]; n[1] = t[b + 1]; n[2] = t[b + 2];
    this.startSV(v, S_STAB, 3, 9, 0.6, vel, 0.0015, 0, 0.085, 0.03, stepLen * 1.7 * this.isr, 480, 5200, 0.07, 1.5, 0, 0, 0);
  }

  trigBrass(ch, bi, vel, lenSamples) {
    if (this.gTgt[S_BRASS] <= 0) return;
    const v = pickVoice(this.brass, this.stolen), n = this.tmpNotes;
    const t = ch.tones, b = bi * 4;
    n[0] = t[b] - 12; n[1] = t[b]; n[2] = t[b + 2];
    this.startSV(v, S_BRASS, 3, 13, 0.4, vel, 0.014, 0.55, 0.14, 0.035, lenSamples * 0.95 * this.isr, 900, 4800, 0.2, 1.3, 0, 0, 0);
  }

  // ===============================================================================================
  // rendering (voice-major, into per-stem buses)
  // ===============================================================================================
  setCoef(cut, k) {
    if (cut > this.maxCut) cut = this.maxCut;
    if (cut < 20) cut = 20;
    const g = Math.tan(Math.PI * cut * this.isr);
    const a1 = 1 / (1 + g * (g + k));
    this.coefA1 = a1; this.coefA2 = g * a1; this.coefA3 = g * g * a1;
  }

  renderKick(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const isr = this.isr, fEnd = v.fEnd, fMul = this.kFMul, aMul = this.kAMul, clMul = this.kClMul, atkInc = this.kAtkInc;
    const vel = v.vel, drv = v.drv;
    let ph = v.ph, f = v.f, a = v.a, atk = v.atk, cl = v.cl, rs = v.rs;
    for (let i = 0; i < n; i++) {
      f = fEnd + (f - fEnd) * fMul;
      ph += f * isr; if (ph >= 1) ph -= 1;
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      cl *= clMul;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = sc(sinT(ph) * a * drv) * 0.92 + rs * NOISE_SCALE * cl * 0.22;
      const o = y * atk * vel;
      L[i] += o; R[i] += o;
      a *= aMul;
    }
    v.ph = ph; v.f = f; v.a = a; v.atk = atk; v.cl = cl; v.rs = rs; v.lvl = a;
    if (a < 0.002) v.on = false;
  }

  renderSnare(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const isr = this.isr, bMul = v.bMul, nMul = v.nMul, vel = v.vel;
    const kHp = this.kSnHp, kLp = this.kSnLp, atkInc = this.kHatAtk;
    let p1 = v.p1, p2 = v.p2, pe = v.pe, ba = v.ba, na = v.na, atk = v.atk, lp = v.lp, lp2 = v.lp2, rs = v.rs;
    const peMul = this.snPeMul;
    for (let i = 0; i < n; i++) {
      pe *= peMul;
      p1 += 182 * (1 + 0.55 * pe) * isr; if (p1 >= 1) p1 -= 1;
      p2 += 331 * (1 + 0.35 * pe) * isr; if (p2 >= 1) p2 -= 1;
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      const w = rs * NOISE_SCALE;
      lp += kHp * (w - lp);
      lp2 += kLp * ((w - lp) - lp2);
      atk += atkInc; if (atk > 1) atk = 1;
      const body = (sinT(p1) * 0.7 + sinT(p2) * 0.3) * ba;
      const y = (body * 0.75 + lp2 * na * 1.9) * atk * vel;
      L[i] += y; R[i] += y;
      ba *= bMul; na *= nMul;
    }
    v.p1 = p1; v.p2 = p2; v.pe = pe; v.ba = ba; v.na = na; v.atk = atk; v.lp = lp; v.lp2 = lp2; v.rs = rs;
    v.lvl = na > ba ? na : ba;
    if (na < 0.003 && ba < 0.003) v.on = false;
  }

  renderHat(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const k1 = this.kHat1, k2 = this.kHat2, aMul = v.aMul, atkInc = this.kHatAtk, gl = v.gl * v.vel, gr = v.gr * v.vel;
    let a = v.a, atk = v.atk, lp1 = v.lp1, lp2 = v.lp2, rs = v.rs;
    for (let i = 0; i < n; i++) {
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      const w = rs * NOISE_SCALE;
      lp1 += k1 * (w - lp1);
      const h1 = w - lp1;
      lp2 += k2 * (h1 - lp2);
      const h2 = h1 - lp2;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = h2 * a * atk * 1.7;
      L[i] += y * gl; R[i] += y * gr;
      a *= aMul;
    }
    v.a = a; v.atk = atk; v.lp1 = lp1; v.lp2 = lp2; v.rs = rs; v.lvl = a;
    if (a < 0.003) v.on = false;
  }

  renderCrash(v, n) {
    const L = this.busL[S_FX], R = this.busR[S_FX];
    const k1 = this.kCrash1, k2 = this.kCrash2, aMul = this.crAMul, atkInc = this.kCrAtk, vel = v.vel;
    let a = v.a, atk = v.atk, l1 = v.l1, r1 = v.r1, l2 = v.l2, r2 = v.r2, rl = v.rl, rr = v.rr;
    for (let i = 0; i < n; i++) {
      rl ^= rl << 13; rl ^= rl >>> 17; rl ^= rl << 5;
      rr ^= rr << 13; rr ^= rr >>> 17; rr ^= rr << 5;
      const wl = rl * NOISE_SCALE, wr = rr * NOISE_SCALE;
      l1 += k1 * (wl - l1); r1 += k1 * (wr - r1);
      const hl = wl - l1, hr = wr - r1;
      l2 += k2 * (hl - l2); r2 += k2 * (hr - r2);
      atk += atkInc; if (atk > 1) atk = 1;
      const g = a * atk * vel * 0.9;
      L[i] += (hl - l2 * 0.5) * g; R[i] += (hr - r2 * 0.5) * g;
      a *= aMul;
    }
    v.a = a; v.atk = atk; v.l1 = l1; v.r1 = r1; v.l2 = l2; v.r2 = r2; v.rl = rl; v.rr = rr; v.lvl = a;
    if (a < 0.002) v.on = false;
  }

  renderSweep(v, n) {
    const L = this.busL[S_FX], R = this.busR[S_FX];
    const mode = v.mode, k = v.k, tot = v.tot, fadeN = Math.max(8, 0.003 * this.sr);
    let c1L = v.c1L, c2L = v.c2L, c1R = v.c1R, c2R = v.c2R, rem = v.rem, cc = v.cc, a1 = v.a1, a2 = v.a2, a3 = v.a3, cut = v.cut;
    let a = v.a, atk = v.atk, rl = v.rl, rr = v.rr;
    const cutMul = v.cutMul, aMul = this.swAMul, atkInc = this.kSwAtk;
    for (let i = 0; i < n; i++) {
      if (cc === 0) {
        cc = 16; cut *= cutMul;
        this.setCoef(cut, k); a1 = this.coefA1; a2 = this.coefA2; a3 = this.coefA3;
      }
      cc--;
      rl ^= rl << 13; rl ^= rl >>> 17; rl ^= rl << 5;
      rr ^= rr << 13; rr ^= rr >>> 17; rr ^= rr << 5;
      const xl = rl * NOISE_SCALE, xr = rr * NOISE_SCALE;
      let v3 = xl - c2L, v1 = a1 * c1L + a2 * v3, v2 = c2L + a2 * c1L + a3 * v3;
      c1L = 2 * v1 - c1L; c2L = 2 * v2 - c2L;
      const oL = mode === 0 ? v1 * k : v2;
      v3 = xr - c2R; const w1 = a1 * c1R + a2 * v3, w2 = c2R + a2 * c1R + a3 * v3;
      c1R = 2 * w1 - c1R; c2R = 2 * w2 - c2R;
      const oR = mode === 0 ? w1 * k : w2;
      let g;
      if (mode === 0) {
        const prog = 1 - rem / tot;
        g = prog * prog * 1.0 * (rem < fadeN ? rem / fadeN : 1);
      } else {
        atk += atkInc; if (atk > 1) atk = 1;
        g = a * atk * 0.4;
        a *= aMul;
      }
      L[i] += oL * g; R[i] += oR * g;
      rem--;
      if (rem <= 0) { v.on = false; break; }
    }
    v.c1L = c1L; v.c2L = c2L; v.c1R = c1R; v.c2R = c2R; v.rem = rem; v.cc = cc; v.a1 = a1; v.a2 = a2; v.a3 = a3; v.cut = cut; v.a = a; v.atk = atk;
    v.rl = rl; v.rr = rr; v.lvl = 1;
  }

  renderBass(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const isr = this.isr, drive = v.drive, subG = v.subG, k = v.k, feMul = v.feMul, cBase = v.cBase, cPeak = v.cPeak, vel = v.vel;
    const atkInc = this.bsAtkInc, relMul = this.bsRelMul, glide = this.bsGlide;
    let ph1 = v.ph1, ph2 = v.ph2, f = v.f, e = v.e, rel = v.rel, gate = v.gate, fe = v.fe, c1 = v.c1, c2 = v.c2;
    let cc = v.cc, a1 = v.a1, a2 = v.a2, a3 = v.a3;
    const ft = v.ft;
    for (let i = 0; i < n; i++) {
      if (cc === 0) {
        cc = 16;
        this.setCoef(cBase + cPeak * fe, k);
        a1 = this.coefA1; a2 = this.coefA2; a3 = this.coefA3;
      }
      cc--;
      f += (ft - f) * glide;
      const inc = f * isr;
      ph1 += inc; if (ph1 >= 1) ph1 -= 1;
      ph2 += inc * 1.0065; if (ph2 >= 1) ph2 -= 1;
      const x = (2 * ph1 - 1) * 0.55 + (2 * ph2 - 1) * 0.35;
      const v3 = x - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
      c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
      const dist = sc(v2 * drive) * 0.62;
      const sub = sinT(ph1) * subG;
      if (!rel) {
        e += (vel - e) * atkInc; // one-pole toward the note velocity: smooth even when a note retriggers a sounding one
        if (--gate <= 0) rel = true;
      } else e *= relMul;
      fe *= feMul;
      const o = (dist + sub) * e;
      L[i] += o; R[i] += o;
    }
    v.ph1 = ph1; v.ph2 = ph2; v.f = f; v.e = e; v.rel = rel; v.gate = gate; v.fe = fe; v.c1 = c1; v.c2 = c2;
    v.cc = cc; v.a1 = a1; v.a2 = a2; v.a3 = a3; v.lvl = e;
    if (rel && e < 0.0005) v.on = false;
  }

  renderSV(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const tmpL = this.svTmpL, tmpR = this.svTmpR;
    const nOsc = v.nOsc, ph = v.ph, inc = v.inc, gL = v.gL, gR = v.gR, baseInc = v.baseInc;
    const k = v.k, cBase = v.cBase, cPeak = v.cPeak, feMul = v.feMul, atkInc = v.atkInc, sus = v.sus, dMul = v.dMul, rMul = v.rMul;
    const lfoInc = v.lfoInc * 16, lfoDepth = v.lfoDepth, drift = v.drift;
    let e = v.e, stage = v.stage, gate = v.gate, fe = v.fe, cc = v.cc, a1 = v.a1, a2 = v.a2, a3 = v.a3, lfo = v.lfo;
    let c1L = v.c1L, c2L = v.c2L, c1R = v.c1R, c2R = v.c2R;
    let alive = true, done = 0;
    while (done < n && alive) {
      if (cc === 0) {
        cc = 16;
        lfo += lfoInc; if (lfo >= 1) lfo -= 1;
        let cut = cBase + (cPeak - cBase) * fe;
        if (lfoDepth !== 0) cut *= 1 + lfoDepth * sinT(lfo);
        this.setCoef(cut, k); a1 = this.coefA1; a2 = this.coefA2; a3 = this.coefA3;
        if (drift !== 0) {
          for (let j = 0; j < nOsc; j++) {
            let q = lfo * 3 + j * 0.173; q -= Math.floor(q);
            inc[j] = baseInc[j] * (1 + drift * sinT(q));
          }
        }
      }
      const m = cc < n - done ? cc : n - done;
      for (let t = 0; t < m; t++) { tmpL[t] = 0; tmpR[t] = 0; }
      for (let j = 0; j < nOsc; j++) {
        let p = ph[j];
        const ip = inc[j], gl = gL[j], gr = gR[j];
        for (let t = 0; t < m; t++) {
          p += ip; if (p >= 1) p -= 1;
          const s = 2 * p - 1;
          tmpL[t] += s * gl; tmpR[t] += s * gr;
        }
        ph[j] = p;
      }
      for (let t = 0; t < m; t++) {
        let v3 = tmpL[t] - c2L; const v1 = a1 * c1L + a2 * v3, v2 = c2L + a2 * c1L + a3 * v3;
        c1L = 2 * v1 - c1L; c2L = 2 * v2 - c2L;
        v3 = tmpR[t] - c2R; const w1 = a1 * c1R + a2 * v3, w2 = c2R + a2 * c1R + a3 * v3;
        c1R = 2 * w1 - c1R; c2R = 2 * w2 - c2R;
        if (stage === 0) { e += atkInc; if (e >= 1) { e = 1; stage = 1; } }
        else if (stage === 1) e = sus + (e - sus) * dMul;
        else e *= rMul;
        if (stage < 2 && --gate <= 0) stage = 2;
        fe *= feMul;
        const i = done + t;
        L[i] += v2 * e; R[i] += w2 * e;
        if (e < 0.003 && stage !== 0) { alive = false; break; }
      }
      cc -= m; done += m;
    }
    v.e = e; v.stage = stage; v.gate = gate; v.fe = fe; v.cc = cc; v.a1 = a1; v.a2 = a2; v.a3 = a3; v.lfo = lfo;
    v.c1L = c1L; v.c2L = c2L; v.c1R = c1R; v.c2R = c2R; v.lvl = e;
    if (!alive) v.on = false;
  }

  renderLead(v, n) {
    const L = this.busL[S_LEAD], R = this.busR[S_LEAD];
    const isr = this.isr, glide = this.ldGlide, atkInc = this.ldAtkInc, relMul = this.ldRelMul, vibInc = this.ldVibInc, vibK = this.ldVibK;
    const postK = this.ldPostK, feK = this.ldFeK;
    let ph1 = v.ph1, ph2 = v.ph2, ph3 = v.ph3, f = v.f, e = v.e, rel = v.rel, gate = v.gate, vib = v.vib, vibAmt = v.vibAmt, fe = v.fe;
    let c1 = v.c1, c2 = v.c2, cc = v.cc, a1 = v.a1, a2 = v.a2, a3 = v.a3, post = v.post;
    const ft = v.ft;
    for (let i = 0; i < n; i++) {
      if (cc === 0) {
        cc = 16;
        this.setCoef(1100 + 3400 * fe, 0.72); a1 = this.coefA1; a2 = this.coefA2; a3 = this.coefA3;
      }
      cc--;
      f += (ft - f) * glide;
      vib += vibInc; if (vib >= 1) vib -= 1;
      vibAmt += (1 - vibAmt) * vibK;
      const fm = f * (1 + 0.0105 * vibAmt * sinT(vib)) * isr;
      ph1 += fm; if (ph1 >= 1) ph1 -= 1;
      ph2 += fm * 1.0036; if (ph2 >= 1) ph2 -= 1;
      ph3 += fm * 0.5; if (ph3 >= 1) ph3 -= 1;
      // band-limited saws (polyBLEP) + sub square-ish
      let s1 = 2 * ph1 - 1;
      if (ph1 < fm) { const t = ph1 / fm; s1 -= t + t - t * t - 1; } else if (ph1 > 1 - fm) { const t = (ph1 - 1) / fm; s1 -= t * t + t + t + 1; }
      let s2 = 2 * ph2 - 1;
      const fm2 = fm * 1.0036;
      if (ph2 < fm2) { const t = ph2 / fm2; s2 -= t + t - t * t - 1; } else if (ph2 > 1 - fm2) { const t = (ph2 - 1) / fm2; s2 -= t * t + t + t + 1; }
      const x = s1 * 0.5 + s2 * 0.42 + (ph3 < 0.5 ? 0.18 : -0.18);
      const v3 = x - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
      c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
      const d = sc(v2 * 4.2) * 0.7;
      post += postK * (d - post);
      if (!rel) {
        e += atkInc; if (e > 1) e = 1;
        if (--gate <= 0) rel = true;
      } else e *= relMul;
      fe += (1 - fe) * feK;
      const o = post * e * v.vel;
      L[i] += o; R[i] += o;
    }
    v.ph1 = ph1; v.ph2 = ph2; v.ph3 = ph3; v.f = f; v.e = e; v.rel = rel; v.gate = gate; v.vib = vib; v.vibAmt = vibAmt; v.fe = fe;
    v.c1 = c1; v.c2 = c2; v.cc = cc; v.a1 = a1; v.a2 = a2; v.a3 = a3; v.post = post; v.lvl = e;
    if (rel && e < 0.0005) v.on = false;
  }

  renderFM(v, n) {
    const L = this.busL[v.stem], R = this.busR[v.stem];
    const cInc = v.cInc, mInc = v.mInc, idxEnd = v.idxEnd, idxMul = v.idxMul, aMul = v.aMul, atkInc = this.kFmAtk, gl = v.gl * v.vel, gr = v.gr * v.vel;
    let cph = v.cph, mph = v.mph, idx = v.idx, a = v.a, atk = v.atk;
    for (let i = 0; i < n; i++) {
      mph += mInc; if (mph >= 1) mph -= 1;
      let p = cph + idx * sinT(mph); // |idx| < 0.6 cycles, so one conditional wrap is enough
      if (p < 0) p += 1; else if (p >= 1) p -= 1;
      cph += cInc; if (cph >= 1) cph -= 1;
      atk += atkInc; if (atk > 1) atk = 1;
      const y = sinT(p) * a * atk;
      L[i] += y * gl; R[i] += y * gr;
      idx = idxEnd + (idx - idxEnd) * idxMul;
      a *= aMul;
    }
    v.cph = cph; v.mph = mph; v.idx = idx; v.a = a; v.atk = atk; v.lvl = a;
    if (a < v.kill) v.on = false;
  }

  renderVoices(n) {
    const used = this.busUsed;
    let nv = 0;
    for (let i = 0; i < 2; i++) {
      const k = this.kicks[i]; if (k.on) { this.renderKick(k, n); used[k.stem] = 1; nv++; }
      const s = this.snares[i]; if (s.on) { this.renderSnare(s, n); used[s.stem] = 1; nv++; }
      const a = this.stabs[i]; if (a.on) { this.renderSV(a, n); used[a.stem] = 1; nv++; }
      const p = this.pads[i]; if (p.on) { this.renderSV(p, n); used[p.stem] = 1; nv++; }
      const b = this.brass[i]; if (b.on) { this.renderSV(b, n); used[b.stem] = 1; nv++; }
    }
    for (let i = 0; i < 3; i++) { const h = this.hats[i]; if (h.on) { this.renderHat(h, n); used[h.stem] = 1; nv++; } }
    for (let i = 0; i < 6; i++) { const f = this.fms[i]; if (f.on) { this.renderFM(f, n); used[f.stem] = 1; nv++; } }
    if (this.bass1.on) { this.renderBass(this.bass1, n); used[S_BASS1] = 1; nv++; }
    if (this.bass2.on) { this.renderBass(this.bass2, n); used[S_BASS2] = 1; nv++; }
    if (this.lead.on) { this.renderLead(this.lead, n); used[S_LEAD] = 1; nv++; }
    if (this.crash.on) { this.renderCrash(this.crash, n); used[S_FX] = 1; nv++; }
    if (this.sweep.on) { this.renderSweep(this.sweep, n); used[S_FX] = 1; nv++; }
    this.voicesActive = nv;
    if (nv > this.voicesMax) this.voicesMax = nv;
  }

  // ===============================================================================================
  // effects
  // ===============================================================================================
  fxDelay(n) {
    const bl = this.dlBufL, br = this.dlBufR, mask = this.dlMask, size = this.dlSize;
    const inL = this.dlL, inR = this.dlR, oL = this.mixL, oR = this.mixR;
    let w = this.dlW, cur = this.dlCur, fbL = this.dlFbL, fbR = this.dlFbR;
    const tgt = this.dlTgt, slew = this.dlSlew, fb = 0.4, wet = 0.62, lpk = this.dlLpK;
    for (let i = 0; i < n; i++) {
      cur += (tgt - cur) * slew;
      let rp = w - cur; if (rp < 0) rp += size;
      const ip = rp | 0, fr = rp - ip;
      const i0 = ip & mask, i1 = (ip + 1) & mask;
      const wl = bl[i0] + (bl[i1] - bl[i0]) * fr;
      const wr = br[i0] + (br[i1] - br[i0]) * fr;
      fbL += lpk * (wl - fbL); fbR += lpk * (wr - fbR);
      bl[w] = inL[i] + fbR * fb;
      br[w] = inR[i] + fbL * fb;
      w = (w + 1) & mask;
      oL[i] += wl * wet; oR[i] += wr * wet;
    }
    this.dlW = w; this.dlCur = cur; this.dlFbL = fbL; this.dlFbR = fbR;
  }

  fxReverb(n) {
    const buf = this.rvBuf, inp = this.rvIn, oL = this.mixL, oR = this.mixR;
    const len = this.rvLen, off = this.rvOff, idx = this.rvIdx, g = this.rvG, lp = this.rvLp, kd = this.rvDamp;
    const apLen = this.apLen, apOff = this.apOff, apIdx = this.apIdx;
    const o0 = off[0], o1 = off[1], o2 = off[2], o3 = off[3], l0 = len[0], l1 = len[1], l2 = len[2], l3 = len[3];
    const g0 = g[0], g1 = g[1], g2 = g[2], g3 = g[3];
    let i0 = idx[0], i1 = idx[1], i2 = idx[2], i3 = idx[3], p0 = lp[0], p1 = lp[1], p2 = lp[2], p3 = lp[3];
    let ia = apIdx[0], ib = apIdx[1];
    const aOff = apOff[0], bOff = apOff[1], aLen = apLen[0], bLen = apLen[1];
    for (let i = 0; i < n; i++) {
      // diffusion
      let x = inp[i];
      let bv = buf[aOff + ia]; let y = bv - 0.6 * x; buf[aOff + ia] = x + 0.6 * bv; x = y;
      if (++ia >= aLen) ia = 0;
      bv = buf[bOff + ib]; y = bv - 0.6 * x; buf[bOff + ib] = x + 0.6 * bv; x = y;
      if (++ib >= bLen) ib = 0;
      const r0 = buf[o0 + i0], r1 = buf[o1 + i1], r2 = buf[o2 + i2], r3 = buf[o3 + i3];
      const sum = (r0 + r1 + r2 + r3) * 0.5;
      p0 += kd * (g0 * (r0 - sum) - p0);
      p1 += kd * (g1 * (r1 - sum) - p1);
      p2 += kd * (g2 * (r2 - sum) - p2);
      p3 += kd * (g3 * (r3 - sum) - p3);
      buf[o0 + i0] = p0 + x; buf[o1 + i1] = p1 - x; buf[o2 + i2] = p2 + x; buf[o3 + i3] = p3 - x;
      if (++i0 >= l0) i0 = 0; if (++i1 >= l1) i1 = 0; if (++i2 >= l2) i2 = 0; if (++i3 >= l3) i3 = 0;
      oL[i] += (r0 - r1 + r2 - r3) * 0.5; oR[i] += (r0 + r1 - r2 - r3) * 0.5;
    }
    idx[0] = i0; idx[1] = i1; idx[2] = i2; idx[3] = i3; lp[0] = p0; lp[1] = p1; lp[2] = p2; lp[3] = p3;
    apIdx[0] = ia; apIdx[1] = ib;
  }

  // ===============================================================================================
  // block render: voices -> stems -> fx -> master
  // ===============================================================================================
  renderBlock(oL, oR, off, n) {
    const mono = oL === oR; // a 1-channel output gets the stereo sum
    const mixL = this.mixL, mixR = this.mixR;
    mixL.fill(0, 0, n); mixR.fill(0, 0, n); this.rvIn.fill(0, 0, n); this.dlL.fill(0, 0, n); this.dlR.fill(0, 0, n);
    this.busUsed.fill(0);
    this.renderVoices(n);

    // sidechain duck envelope (kick triggers land on block starts)
    const duck = this.duckBuf;
    let de = this.duckE, up = this.duckUp;
    const dTgt = this.duckTgt, dInc = this.duckAtkInc, dRel = this.duckRel;
    for (let i = 0; i < n; i++) {
      if (up) { de += dInc; if (de >= dTgt) { de = dTgt; up = false; } } else de *= dRel;
      duck[i] = de;
    }
    this.duckE = de; this.duckUp = up;

    // ramp curves (equal power) for this block
    const ramping = this.rampActive;
    if (ramping) {
      const rc = this.rampC, rsn = this.rampS, len = this.rampLen, pos = this.rampPos;
      for (let i = 0; i < n; i++) {
        const t = (pos + i) / len;
        if (t >= 1) { rc[i] = 0; rsn[i] = 1; } else { const a = t * 1.5707963267948966; rc[i] = Math.cos(a); rsn[i] = Math.sin(a); }
      }
    }

    const dlOn = this.dlL, dlOnR = this.dlR, rv = this.rvIn;
    for (let s = 0; s < N_STEMS; s++) {
      const tgt = this.gTgt[s], from = this.gFrom[s];
      if (!this.busUsed[s]) continue;
      const bl = this.busL[s], br = this.busR[s];
      if (!((this.stemMask >> s) & 1)) { bl.fill(0, 0, n); br.fill(0, 0, n); continue; }
      const mg = MIXG[s], duckAmt = DUCK_AMT[s], rev = REV_SEND[s], dly = DLY_SEND[s];
      const stemRamp = ramping && from !== tgt;
      const f2 = from * from, t2 = tgt * tgt;
      let lg = this.lastG[s], mgs = this.maxGainStep;
      for (let i = 0; i < n; i++) {
        let g;
        if (stemRamp) {
          const c = this.rampC[i], sn = this.rampS[i];
          g = Math.sqrt(f2 * c * c + t2 * sn * sn);
          const dg = g - lg; if (dg > mgs) mgs = dg; else if (-dg > mgs) mgs = -dg;
          lg = g;
        } else g = tgt;
        g *= mg;
        if (duckAmt > 0) g *= 1 - duckAmt * duck[i];
        const l = bl[i] * g, r = br[i] * g;
        mixL[i] += l; mixR[i] += r;
        if (rev > 0) rv[i] += (l + r) * rev;
        if (dly > 0) { dlOn[i] += l * dly; dlOnR[i] += r * dly; }
        bl[i] = 0; br[i] = 0;
      }
      this.lastG[s] = stemRamp ? lg : tgt; this.maxGainStep = mgs;
    }

    if (ramping) { // publish the current (mid-ramp) gains
      const c = this.rampC[n - 1], sn = this.rampS[n - 1];
      for (let s = 0; s < N_STEMS; s++) {
        const f = this.gFrom[s], t = this.gTgt[s];
        if (f !== t) { this.gCur[s] = Math.sqrt(f * f * c * c + t * t * sn * sn); this.lastG[s] = this.gCur[s]; }
      }
    }

    this.fxDelay(n);
    this.fxReverb(n);

    // master
    const trimK = this.trimK, lvK = this.lvK, lvT = this.levelTarget;
    let trim = this.trim, lv = this.lv, fg = this.fadeGain;
    const trimT = this.trimT, dcR = this.dcR;
    let dxL = this.dcXL, dyL = this.dcYL, dxR = this.dcXR, dyR = this.dcYR;
    let bad = false, pk = this.peakMix;
    const stopping = this.stopping;
    let fadePos = this.fadePos;
    const fadeLen = this.fadeLen;
    for (let i = 0; i < n; i++) {
      trim += (trimT - trim) * trimK;
      lv += (lvT - lv) * lvK;
      if (stopping) { fg = Math.cos((Math.min(1, fadePos / fadeLen)) * 1.5707963267948966); fadePos++; }
      const m = trim * lv;
      const xl = mixL[i] * m, xr = mixR[i] * m;
      const yl0 = xl - dxL + dcR * dyL; dxL = xl; dyL = yl0;
      const yr0 = xr - dxR + dcR * dyR; dxR = xr; dyR = yr0;
      // glue saturator: linear below 0.5, asymptote 0.8
      let al = yl0 < 0 ? -yl0 : yl0, ar = yr0 < 0 ? -yr0 : yr0;
      let yl = yl0, yr = yr0;
      if (al > 0.5) { const t = (al - 0.5) * (1 / 0.3); const o = 0.5 + 0.3 * (t / (1 + t)); yl = yl0 < 0 ? -o : o; }
      if (ar > 0.5) { const t = (ar - 0.5) * (1 / 0.3); const o = 0.5 + 0.3 * (t / (1 + t)); yr = yr0 < 0 ? -o : o; }
      // safety limiter: linear below 0.8, asymptote 0.949
      al = yl < 0 ? -yl : yl; ar = yr < 0 ? -yr : yr;
      if (al > 0.8) { const t = (al - 0.8) * (1 / 0.149); const o = 0.8 + 0.149 * (t / (1 + t)); yl = yl < 0 ? -o : o; }
      if (ar > 0.8) { const t = (ar - 0.8) * (1 / 0.149); const o = 0.8 + 0.149 * (t / (1 + t)); yr = yr < 0 ? -o : o; }
      yl *= fg; yr *= fg;
      if (yl - yl !== 0 || yr - yr !== 0) { bad = true; yl = 0; yr = 0; }
      if (al > pk && al < 1e9) pk = al;
      if (ar > pk && ar < 1e9) pk = ar;
      if (mono) oL[off + i] = 0.5 * (yl + yr); else { oL[off + i] = yl; oR[off + i] = yr; }
    }
    this.trim = trim; this.lv = lv; this.fadeGain = fg; this.fadePos = fadePos;
    this.dcXL = dxL; this.dcYL = dyL; this.dcXR = dxR; this.dcYR = dyR;
    if (pk > this.peakMix) this.peakMix = pk;

    // finish the ramp
    if (ramping) {
      this.rampPos += n;
      if (this.rampPos >= this.rampLen) this.finishRamp();
    }
    if (bad) { this.nanResets++; this.resetDsp(); }
  }

  // ===============================================================================================
  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const oL = out[0], oR = out.length > 1 ? out[1] : out[0];
    const N = oL.length;
    // params
    const sp = parameters.state, lp = parameters.level;
    let req = sp && sp.length ? sp[0] : 0;
    req = req === req ? Math.round(req) : this.requested;
    this.requested = req < 0 ? 0 : req > 5 ? 5 : req;
    let lvl = lp && lp.length ? lp[0] : 1;
    if (!(lvl >= 0)) lvl = 0; else if (lvl > 1) lvl = 1;
    this.levelTarget = lvl;
    if (!this.lvInit) { this.lv = lvl; this.lvInit = true; }
    if (!this.running && this.requested !== 0) this.startSequencer();

    let i = 0;
    while (i < N) {
      while (this.running && this.nextTickFrame <= this.frame) this.onTick();
      if (!this.running) {
        for (let j = i; j < N; j++) { oL[j] = 0; if (oR !== oL) oR[j] = 0; }
        this.frame += N - i;
        break;
      }
      let n = N - i;
      const toTick = this.nextTickFrame - this.frame;
      if (toTick < n) n = toTick;
      if (n > 128) n = 128;
      this.renderBlock(oL, oR, i, n);
      i += n; this.frame += n;
    }
    for (let c = 2; c < out.length; c++) out[c].fill(0);
    return true;
  }
}

/** sample-rate dependent coefficients (called from the constructor; `sampleRate` is read per instance, never at module scope) */
function initDerived(self) {
  const sr = self.sr;
  const tc = (tau) => Math.exp(-1 / (tau * sr));
  const lpk = (f) => 1 - Math.exp((-TWO_PI * f) / sr);
  self.kHat1 = lpk(6800); self.kHat2 = lpk(4200); self.kHatAtk = 1 / (0.0003 * sr);
  self.kSnHp = lpk(1100); self.kSnLp = lpk(8500); self.snPeMul = tc(0.012);
  self.kCrash1 = lpk(3000); self.kCrash2 = lpk(7500); self.crAMul = tc(0.62); self.kCrAtk = 1 / (0.002 * sr);
  self.swAMul = tc(0.42); self.kSwAtk = 1 / (0.015 * sr);
  self.bsAtkInc = 1 - tc(0.0011); self.bsRelMul = tc(0.012); self.bsGlide = 1 - tc(0.006);
  self.ldGlide = 1 - tc(0.032); self.ldAtkInc = 1 / (0.007 * sr); self.ldRelMul = tc(0.05);
  self.ldVibInc = 5.7 / sr; self.ldVibK = 1 - tc(0.3); self.ldPostK = lpk(5600); self.ldFeK = 1 - tc(0.06);
  self.kFmAtk = 1 / (0.0006 * sr);
  self.dlSlew = 1 - tc(0.12); self.dlLpK = lpk(3600);
  self.tmpNotes = new Int16Array(4);
  self.svTmpL = new Float64Array(16); self.svTmpR = new Float64Array(16);
  self.levelTarget = 1;
}

registerProcessor('sw-music', SwMusic);
