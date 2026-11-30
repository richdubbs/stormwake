/**
 * Headless audio verification. Renders the real audio system into OfflineAudioContexts (real AudioWorklets,
 * HRTF panners, convolver, limiter) and asserts on the output. Run:
 *   node scripts/smoke.mjs dev/audio-check.html --no-webgpu --wait-for "window.__ready === true" --eval "window.__summary" --timeout 280000
 * Optional query: ?only=engine,doppler,cues,duck,music,transitions,busy,sfx,pause,nodes
 * NOTE: this proves "renders, finite, bounded, behaves as measured" - not that it sounds good. Nobody has listened.
 */
import { EventBus } from '../src/core/EventBus';
import { createAudioSystem, type AudioSystem } from '../src/audio/AudioEngine';
import type { AnnouncerCue, AudioFrame, AudioMix, AudioVoiceFrame, BoatClass, MusicState } from '../src/core/types';
import { bandRms, estimateBpm, estimatePitchRatio, peakFrequency, signalStats } from '../src/audio/analysis';
import { ALL_SFX_IDS, SFX_RECIPES } from '../src/audio/sfx/catalog';
import { ANNOUNCER_CUES } from '../src/audio/announcer/types';
import type { SfxId } from '../src/audio/sfx/types';

const SR = 48000;
const CEILING = 0.97;
const MIX: AudioMix = { master: 0.8, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 }; // SettingsStore defaults
const only = new URLSearchParams(location.search).get('only')?.split(',') ?? null;
const logEl = document.getElementById('log')!;

interface Check { name: string; ok: boolean; detail: string }
const checks: Check[] = [];
const info: Record<string, unknown> = {};
function log(s: string): void { logEl.textContent += '\n' + s; console.log('[smoke] ' + s); }
function check(name: string, ok: boolean, detail = ''): boolean {
  checks.push({ name, ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  :: ' + detail : ''}`);
  return ok;
}
const f2 = (x: number): string => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toPrecision(3));
const db = (x: number): number => 20 * Math.log10(Math.max(1e-9, x));

// ───────────────────────── scenario plumbing ─────────────────────────
const voice = (): AudioVoiceFrame => ({
  active: false, id: 0, cls: 'novice', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rpm: 900, throttle: 0, overdrive: false, airborne: false,
});
function makeFrame(): AudioFrame {
  return {
    listener: { x: 0, y: 1.5, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, vx: 0, vy: 0, vz: 0 },
    player: { ...voice(), active: true, id: 0, speed01: 0, steer: 0, immersion: 1, fuel: 6 },
    rivals: Array.from({ length: 11 }, (_, i) => ({ ...voice(), id: i + 1 })),
    inTunnel: 0, rain: 0, waterfall: 0,
  };
}

interface Scenario {
  seconds: number;
  mix?: AudioMix;
  music?: MusicState;
  noPlayer?: boolean;
  setup?: (sys: AudioSystem, frame: AudioFrame) => void;
  step: (t: number, dt: number, frame: AudioFrame, sys: AudioSystem, bus: EventBus) => void;
}
interface Rendered { L: Float32Array; R: Float32Array; M: Float32Array; stats: AudioSystem['stats']; errors: number; sys: AudioSystem }

const nodeCounter = { on: false, count: 0, names: [] as string[] };
let patched = false;
function patchNodeCounting(ctx: OfflineAudioContext): void {
  if (patched) return;
  patched = true;
  const proto = Object.getPrototypeOf(Object.getPrototypeOf(ctx)) as Record<string, unknown>; // BaseAudioContext.prototype
  for (const k of Object.getOwnPropertyNames(proto)) {
    if (!k.startsWith('create')) continue;
    const d = Object.getOwnPropertyDescriptor(proto, k);
    const fn = d?.value as ((...x: unknown[]) => unknown) | undefined;
    if (typeof fn !== 'function') continue; // never touch accessors (currentTime etc.): reading them on a prototype throws
    proto[k] = function (this: unknown, ...a: unknown[]) {
      if (nodeCounter.on) { nodeCounter.count++; nodeCounter.names.push(k); }
      return fn.apply(this, a);
    };
  }
  const W = globalThis as unknown as { AudioWorkletNode: new (...a: unknown[]) => unknown };
  const Orig = W.AudioWorkletNode;
  (globalThis as unknown as Record<string, unknown>).AudioWorkletNode = new Proxy(Orig, {
    construct(target, args, nt) { if (nodeCounter.on) { nodeCounter.count++; nodeCounter.names.push('AudioWorkletNode'); } return Reflect.construct(target, args, nt); },
  });
}

async function render(sc: Scenario, quantumStep = 1 / 60): Promise<Rendered> {
  renderSerial++;
  const ctx = new OfflineAudioContext(2, Math.ceil(sc.seconds * SR), SR);
  patchNodeCounting(ctx);
  const bus = new EventBus();
  const sys = createAudioSystem(bus, sc.mix ?? MIX, { context: ctx, seed: 7 });
  await sys.unlock();
  await sys.bankComplete;
  const frame = makeFrame();
  if (sc.noPlayer) frame.player = null;
  if (sc.music) sys.setMusic(sc.music);
  sc.setup?.(sys, frame);
  const used = new Set<number>();
  for (let t = 0; t < sc.seconds; t += quantumStep) {
    const q = Math.round((t * SR) / 128);
    if (used.has(q)) continue;
    used.add(q);
    const tq = (q * 128) / SR;
    if (q * 128 >= Math.ceil(sc.seconds * SR) - 128) continue; // suspend() may not sit at/after the end of the render
    void ctx.suspend(tq).then(() => {
      sc.step(tq, quantumStep, frame, sys, bus);
      sys.update(quantumStep, frame);
      return ctx.resume();
    });
  }
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  const M = new Float32Array(L.length);
  for (let i = 0; i < M.length; i++) M[i] = 0.5 * (L[i]! + R[i]!);
  const out: Rendered = { L, R, M, stats: { ...sys.stats }, errors: sys.stats.workletErrors, sys };
  return out;
}

const win = (x: Float32Array, t0: number, t1: number): Float32Array => x.subarray(Math.max(0, Math.round(t0 * SR)), Math.min(x.length, Math.round(t1 * SR)));
const pow2 = (n: number): number => { let p = 256; while (p * 2 <= n && p < 32768) p *= 2; return p; };
const band = (x: Float32Array, lo: number, hi: number): number => bandRms(x, SR, 0, pow2(x.length), lo, hi);
const rms = (x: Float32Array): number => signalStats(x).rms;
// Fires `fn` exactly once, on the first step whose time reaches t0. Steps are quantised to 128 frames, so a
// "crossing" test of the form (t - dt < t0) can silently miss an event when a step is longer than dt.
const fired = new Set<string>();
const at = (t: number, _dt: number, t0: number, fn: () => void): void => {
  if (t < t0) return;
  const key = `${renderSerial}:${t0}:${fn.toString().length}:${fn.toString().slice(0, 80)}`;
  if (fired.has(key)) return;
  fired.add(key);
  if (dbgOn) log(`  event@${t0} fired at t=${t.toFixed(4)}`);
  fn();
};
let renderSerial = 0;

function baseline(name: string, r: Rendered, minRms = 1e-4): void {
  const sl = signalStats(r.L), sr = signalStats(r.R);
  check(`${name}: finite`, sl.nonFinite + sr.nonFinite === 0, `nonFinite=${sl.nonFinite + sr.nonFinite}`);
  check(`${name}: peak <= ${CEILING}`, Math.max(sl.peak, sr.peak) <= CEILING + 1e-4, `peak=${f2(Math.max(sl.peak, sr.peak))}`);
  check(`${name}: not silent`, Math.max(sl.rms, sr.rms) > minRms, `rms=${f2(Math.max(sl.rms, sr.rms))}`);
  check(`${name}: no worklet errors`, r.errors === 0, `errors=${r.errors}`);
}

const want = (k: string): boolean => !only || only.includes(k);
const dbgOn = new URLSearchParams(location.search).get('debug') === '1';
/** Debug: print a coarse time series (level + three bands) for a window. */
function series(name: string, x: Float32Array, t0: number, t1: number, hop = 0.25): void {
  if (!dbgOn) return;
  const rows: string[] = [];
  for (let t = t0; t + hop <= t1 + 1e-6; t += hop) {
    const w = win(x, t, t + hop);
    rows.push(`${t.toFixed(2)}s rms=${f2(rms(w))} pk=${f2(signalStats(w).peak)} sub=${f2(band(w, 40, 100))} mid=${f2(band(w, 300, 1500))} hi=${f2(band(w, 1500, 8000))}`);
  }
  log(`SERIES ${name}\n  ` + rows.join('\n  '));
}

// ───────────────────────── scenarios ─────────────────────────

async function engineClasses(): Promise<void> {
  // timeline: idle 0-1 | rev 1-3.5 | full 3.5 | airborne 3.8-4.8 | land 4.8 (heavy; sample tail ~1.3 s) | Overdrive 7.0-8.5 | spool-down
  for (const cls of ['novice', 'pro', 'expert'] as BoatClass[]) {
    const r = await render({
      seconds: 10,
      step(t, dt, f, _sys, bus) {
        const p = f.player!;
        p.cls = cls;
        p.rpm = t < 1 ? 900 : t < 3.5 ? 900 + ((t - 1) / 2.5) * 8100 : 9000;
        p.throttle = t < 1 ? 0 : 1;
        p.speed01 = t < 1 ? 0 : Math.min(1, (t - 1) / 2.5);
        p.airborne = t >= 3.8 && t < 4.8;
        p.immersion = p.airborne ? 0 : 1;
        p.overdrive = t >= 7.0 && t < 8.5;
        at(t, dt, 4.8, () => bus.emit('land', 0, 1, null, 1.1));
        f.listener.vz = 0;
      },
    });
    baseline(`engine ${cls}`, r);
    if (cls === 'novice') series('engine novice 4.4-5.4', r.M, 4.4, 5.4, 0.1);
    const idle = rms(win(r.M, 0.5, 0.95)), full = rms(win(r.M, 3.0, 3.4));
    check(`engine ${cls}: audible at idle, louder at full rpm`, idle > 3e-4 && full > idle * 1.2, `idle=${f2(idle)} full=${f2(full)} (${f2(db(full / idle))} dB)`);
    const hiGround = band(win(r.M, 3.1, 3.7), 2000, 5000), hiAir = band(win(r.M, 4.1, 4.7), 2000, 5000);
    check(`engine ${cls}: cavitation scream raises 2-5 kHz when airborne`, hiAir > hiGround * 1.25, `${f2(db(hiAir / hiGround))} dB`);
    const subBefore = band(win(r.M, 4.55, 4.75), 40, 100), subSlam = band(win(r.M, 4.82, 5.02), 40, 100);
    check(`engine ${cls}: splashdown adds 40-100 Hz slam`, subSlam > subBefore * 1.5, `${f2(db(subSlam / subBefore))} dB`);
    const roarBefore = band(win(r.M, 6.4, 6.9), 1500, 4500), roar = band(win(r.M, 7.6, 8.4), 1500, 4500);
    check(`engine ${cls}: Overdrive roar raises 1.5-4.5 kHz`, roar > roarBefore * 1.2, `${f2(db(roar / roarBefore))} dB`);
    const subOn = band(win(r.M, 7.02, 7.3), 35, 90), subPre = band(win(r.M, 6.6, 6.9), 35, 90);
    check(`engine ${cls}: Overdrive onset sub-drop`, subOn > subPre * 1.5, `${f2(db(subOn / subPre))} dB`);
    info[`engine_${cls}`] = { idle, full, peak: Math.max(signalStats(r.L).peak, signalStats(r.R).peak) };
    r.sys.dispose();
  }
}

async function dopplerAndPack(): Promise<void> {
  const SPEED = 80;
  const r = await render({
    seconds: 7, noPlayer: true,
    step(t, _dt, f) {
      const v = f.rivals[0]!;
      v.active = true; v.cls = 'novice'; v.rpm = 6000; v.throttle = 1;
      v.x = 8; v.y = 0.5; v.z = -240 + SPEED * t; v.vx = 0; v.vy = 0; v.vz = SPEED;
    },
  });
  baseline('doppler pass-by', r, 4e-3); // the always-on wind floor is ~2e-3: the rival must be well above it
  const est = estimatePitchRatio(win(r.M, 1.0, 1.6), win(r.M, 4.4, 5.0), SR, 0, 0, 16384, 120, 3500);
  const expected = (SPEED > 0) ? ((343 / (343 + SPEED)) / (343 / (343 - SPEED))) : 1; // receding / approaching
  check('doppler: receding pitch / approaching pitch matches physics (+-12%)', Math.abs(est.ratio / expected - 1) < 0.12, `measured ${f2(est.ratio)} vs expected ${f2(expected)} (corr ${f2(est.score)})`);
  const far = rms(win(r.M, 0.6, 1.0)), near = rms(win(r.M, 2.85, 3.15));
  check('doppler: louder at closest approach (inverse distance)', near > far * 2.5, `${f2(db(near / far))} dB`);
  const lPass = rms(win(r.L, 2.9, 3.1)), rPass = rms(win(r.R, 2.9, 3.1));
  check('HRTF: rival 8 m to the right is louder in the right ear', rPass > lPass * 1.15, `R/L = ${f2(db(rPass / lPass))} dB`);
  // HRTF (head shadow) gives a frequency-dependent level difference; plain equal-power panning would not
  const ildHi = db(band(win(r.R, 2.85, 3.15), 3000, 8000) / band(win(r.L, 2.85, 3.15), 3000, 8000));
  const ildLo = db(band(win(r.R, 2.85, 3.15), 100, 500) / band(win(r.L, 2.85, 3.15), 100, 500));
  check('HRTF: interaural level difference grows with frequency (head shadow)', ildHi - ildLo > 3, `ILD 3-8 kHz ${f2(ildHi)} dB vs 100-500 Hz ${f2(ildLo)} dB`);
  r.sys.dispose();

  // pack: 11 rivals, only the nearest six get voices
  const r2 = await render({
    seconds: 4, noPlayer: true,
    step(t, _dt, f) {
      for (let i = 0; i < 11; i++) {
        const v = f.rivals[i]!;
        v.active = true; v.cls = (['novice', 'pro', 'expert'] as BoatClass[])[i % 3]!; v.rpm = 5000 + i * 200; v.throttle = 0.9;
        v.x = (i % 2 ? 1 : -1) * (10 + i * 6); v.z = -30 - i * 18 + 10 * t; v.vz = 10; v.y = 0.5;
      }
    },
  });
  baseline('pack of 11 rivals', r2, 8e-3);
  check('pack: exactly 6 rival voices active', r2.stats.rivalVoices === 6, `rivalVoices=${r2.stats.rivalVoices}`);
  const voiced = Array.from(r2.sys.stats.voicedRivalIds).sort((a, b) => a - b).join(',');
  check('pack: the voiced rivals are the six nearest (ids 1-6)', voiced === '1,2,3,4,5,6', `voiced ids [${voiced}]`);
  r2.sys.dispose();
}

async function cues(): Promise<void> {
  const list = ANNOUNCER_CUES as AnnouncerCue[];
  const SPACING = 3.2;
  const r = await render({
    seconds: 1 + list.length * SPACING,
    step(t, dt, f, sys) {
      f.player = null;
      list.forEach((c, i) => at(t, dt, 0.5 + i * SPACING, () => sys.announce(c)));
    },
  });
  baseline('announcer cues', r);
  series('cues 0.5-4.0', r.M, 0.5, 4.0, 0.25);
  const results: Record<string, unknown> = {};
  list.forEach((c, i) => {
    const w = win(r.M, 0.5 + i * SPACING, 0.5 + (i + 1) * SPACING);
    const st = signalStats(w);
    // active duration: time the 10 ms RMS stays above 5% of the window peak RMS
    const hop = Math.round(0.01 * SR);
    let maxR = 0; const env: number[] = [];
    for (let k = 0; k + hop <= w.length; k += hop) { const v = rms(w.subarray(k, k + hop)); env.push(v); if (v > maxR) maxR = v; }
    let last = 0; env.forEach((v, k) => { if (v > maxR * 0.05) last = k; });
    const dur = (last + 1) * 0.01;
    results[c] = { rms: +st.rms.toFixed(4), peak: +st.peak.toFixed(3), seconds: +dur.toFixed(2) };
    check(`cue ${c}: audible, <= 1.0, no NaN`, st.rms > 0.003 && st.peak <= CEILING + 1e-4 && st.nonFinite === 0, `rms=${f2(st.rms)} peak=${f2(st.peak)} voiced~${f2(dur)}s`);
    const limit = c === 'three' || c === 'two' || c === 'one' ? 1.2 : c === 'go' ? 1.4 : 3.0;
    check(`cue ${c}: duration sane (<= ${limit}s incl. slapback)`, dur <= limit, `${f2(dur)} s`);
  });
  info.cues = results;
  r.sys.dispose();
}

async function duckTest(): Promise<void> {
  const base = (cue: boolean): Scenario => ({
    seconds: 8, music: 'race', noPlayer: true,
    step(t, dt, _f, sys) { if (cue) at(t, dt, 4.0, () => sys.announce('finalLap')); },
  });
  const a = await render(base(false)), b = await render(base(true));
  baseline('music + announcer', b);
  // sub-bass window: the announcer chain is high-passed at 90 Hz so 30-80 Hz is (almost) pure music
  const ref = band(win(a.M, 4.25, 4.65), 30, 80), duck = band(win(b.M, 4.25, 4.65), 30, 80);
  const d = db(duck / ref);
  check('announcer ducks music by about -4 dB (-6..-2.5)', d < -2.5 && d > -6.5, `${f2(d)} dB`);
  const rel = band(win(b.M, 7.3, 7.9), 30, 80) / band(win(a.M, 7.3, 7.9), 30, 80);
  check('music recovers after the cue', Math.abs(db(rel)) < 1.0, `${f2(db(rel))} dB`);
  a.sys.dispose(); b.sys.dispose();
}

async function musicStates(): Promise<void> {
  const states: MusicState[] = ['title', 'race', 'intense', 'final', 'results'];
  const levels: Record<string, number> = {};
  for (const s of states) {
    const r = await render({ seconds: 14, music: s, noPlayer: true, step() { /* idle */ } });
    baseline(`music ${s}`, r, 0.002);
    const lvl = rms(win(r.M, 2, 14));
    levels[s] = lvl;
    const bpm = estimateBpm(win(r.M, 2, 14), SR, 100, 190); // a 70-200 range would pick the 2-beat kick/snare period (71)
    if (s === 'race' || s === 'intense') {
      const ok = Math.abs(bpm.bpm - 142) < 3;
      check(`music ${s}: tempo ~142 BPM`, ok, `estimate ${f2(bpm.bpm)} (strength ${f2(bpm.strength)})`);
    } else if (s === 'final') {
      const ok = Math.abs(bpm.bpm - 150.5) < 3.2;
      check('music final: +6% tempo lift (~150.5 BPM)', ok, `estimate ${f2(bpm.bpm)}`);
    }
    r.sys.dispose();
  }
  info.musicRms = levels;
  const vals = Object.values(levels);
  check('music: states within 9 dB of each other', Math.max(...vals) / Math.min(...vals) < 2.8, vals.map((v) => f2(v)).join(' '));
  const off = await render({ seconds: 4, music: 'off', noPlayer: true, step() { /* */ } });
  // the residual is the quiet ambient wind bed (no music, no engine): it must sit far below any music state
  check("music 'off' leaves only the ambient floor (< -45 dBFS and >= 20 dB below the quietest music state)", rms(off.M) < 0.0056 && rms(off.M) * 10 < Math.min(...vals), `off rms=${f2(rms(off.M))}, quietest music=${f2(Math.min(...vals))}`);
  off.sys.dispose();
}

async function musicTransitions(): Promise<void> {
  const BAR = (4 * 60) / 142;
  const r = await render({
    seconds: 24, music: 'race', noPlayer: true,
    step(t, dt, _f, sys) {
      at(t, dt, 4.3, () => sys.setMusic('intense'));
      at(t, dt, 10.4, () => sys.setMusic('final'));
      at(t, dt, 17.0, () => sys.setMusic('race'));
    },
  });
  baseline('music transitions', r, 0.002);
  const nextBar = (t: number): number => Math.ceil(t / BAR) * BAR;
  const b1 = nextBar(4.3);
  const preLead = band(win(r.M, b1 - 0.9, b1 - 0.05), 1200, 5000), postLead = band(win(r.M, b1 + 0.3, b1 + 1.2), 1200, 5000);
  check('transition race->intense: lead/arp layer enters at the next bar line, not before', postLead > preLead * 1.15, `pre ${f2(preLead)} -> post ${f2(postLead)} (bar line @ ${f2(b1)}s)`);
  info.barSeconds = BAR;
  r.sys.dispose();
}

async function busyMix(): Promise<void> {
  const r = await render({
    seconds: 14, music: 'intense',
    step(t, dt, f, sys, bus) {
      const p = f.player!;
      p.cls = 'expert'; p.rpm = 9200; p.throttle = 1; p.speed01 = 1; p.overdrive = t > 3; p.steer = Math.sin(t) * 0.8;
      p.airborne = t > 6 && t < 7; p.immersion = p.airborne ? 0 : 1;
      f.rain = 1; f.inTunnel = t > 8 ? 0.6 : 0; f.waterfall = 0.9; f.listener.vz = -100;
      for (let i = 0; i < 11; i++) {
        const v = f.rivals[i]!;
        v.active = true; v.cls = (['novice', 'pro', 'expert'] as BoatClass[])[i % 3]!; v.rpm = 8000; v.throttle = 1; v.overdrive = i % 4 === 0;
        v.x = (i % 2 ? 1 : -1) * (6 + i * 3); v.z = -100 + ((t * 95 + i * 40) % 260) - 130; v.vz = -95; v.y = 0.5;
      }
      at(t, dt, 1.0, () => { bus.emit('explode', -1, 18, { x: 20, y: 0, z: -60 }); bus.emit('lightning', -1, 1); });
      at(t, dt, 1.5, () => { bus.emit('catastrophe', -1, 1, { x: 0, y: 5, z: -150 }, 0, 0, 'Rail Bridge'); bus.emit('gate', -1, 1, { x: -10, y: 2, z: -40 }); });
      at(t, dt, 2.0, () => { for (let k = 1; k <= 6; k++) bus.emit('ring:pass', 0, k); bus.emit('pickup', 0, 2); bus.emit('checkpoint', 0, 14); });
      at(t, dt, 2.2, () => { bus.emit('finallap', 0); bus.emit('megaair', 0, 90); bus.emit('shortcut', 0, 0, null, 0, -1, 'x'); bus.emit('aegis', 0, 1, { x: 3, y: 0, z: -10 }, 0, 4); });
      at(t, dt, 6.99, () => bus.emit('land', 0, 2, null, 1.0));
      at(t, dt, 7.1, () => { bus.emit('break', 0, 1, null, 0, 3); bus.emit('collide:boat', 0, 1, null, 0, 2); bus.emit('collide:wall', 0, 1); bus.emit('splash', -1, 20, { x: 10, y: 0, z: -30 }); });
      at(t, dt, 9.0, () => { sys.announce('photoFinish'); sys.announce('newRecord'); bus.emit('finish', 0, 1); bus.emit('explode', -1, 18, { x: -15, y: 0, z: -40 }); });
    },
  });
  baseline('busy mix', r, 0.01);
  const peak = Math.max(signalStats(r.L).peak, signalStats(r.R).peak);
  check('busy mix: limiter holds the ceiling', peak <= CEILING + 1e-4 && peak > 0.2, `peak=${f2(peak)}`);
  check('busy mix: <= 6 rival voices', r.stats.rivalVoices <= 6, `rivalVoices=${r.stats.rivalVoices}`);
  info.busy = { peak, rms: rms(r.M), stats: r.stats };
  r.sys.dispose();
}

async function sfxAll(): Promise<void> {
  const ids = ALL_SFX_IDS.filter((id) => !id.startsWith('loop_') && id !== 'ir_tunnel');
  const gap = 0.4;
  let t0 = 0.3;
  const sched: { id: SfxId; t: number; dur: number; spatial: boolean }[] = [];
  for (const id of ids) {
    const dur = SFX_RECIPES[id]?.seconds ?? 1;
    sched.push({ id, t: t0, dur, spatial: false });
    t0 += dur + gap;
  }
  const spatialIds: SfxId[] = ['explosion_big', 'klaxon_wail', 'bridge_collapse', 'slam_big', 'splash_big', 'gate_open'];
  for (const id of spatialIds) { const dur = SFX_RECIPES[id]?.seconds ?? 1; sched.push({ id, t: t0, dur, spatial: true }); t0 += dur + gap; }
  const r = await render({
    seconds: t0 + 0.5,
    step(t, dt, f, sys) {
      f.player = null;
      for (const s of sched) at(t, dt, s.t, () => { if (s.spatial) sys.playSfxAt(s.id, 35, 0, -25); else sys.playSfx(s.id); });
    },
  });
  baseline('sfx bank', r);
  let bad = 0;
  const table: Record<string, string> = {};
  for (const s of sched) {
    const w = win(r.M, s.t, s.t + s.dur + 0.1);
    const st = signalStats(w);
    const ok = st.rms > 0.0008 && st.peak <= CEILING + 1e-4 && st.nonFinite === 0;
    if (!ok) { bad++; check(`sfx ${s.id}${s.spatial ? ' (3D)' : ''}: audible and clean`, false, `rms=${f2(st.rms)} peak=${f2(st.peak)}`); }
    table[s.id + (s.spatial ? '@3D' : '')] = `rms ${f2(st.rms)} pk ${f2(st.peak)}`;
  }
  check(`sfx bank: all ${sched.length} triggers audible through the real play path`, bad === 0, `${bad} bad`);
  const lw = win(r.L, sched[ids.length]!.t, sched[ids.length]!.t + 1.5), rw = win(r.R, sched[ids.length]!.t, sched[ids.length]!.t + 1.5);
  check('3D one-shot at +35 m x is louder in the right ear', rms(rw) > rms(lw) * 1.1, `R/L ${f2(db(rms(rw) / rms(lw)))} dB`);
  info.sfxLevels = table;
  info.sfxBank = { count: ids.length, renderMs: r.stats.bankRenderMs, sounds: r.stats.bankSounds };
  check('sfx bank: every catalog id rendered to a buffer', r.stats.bankSounds === ALL_SFX_IDS.length, `${r.stats.bankSounds}/${ALL_SFX_IDS.length}`);
  r.sys.dispose();
}

async function pauseTest(): Promise<void> {
  const r = await render({
    seconds: 8, music: 'race',
    step(t, dt, f, sys) {
      const p = f.player!;
      p.cls = 'expert'; p.rpm = 8000; p.throttle = 1; p.speed01 = 0.9; f.rain = 0.8;
      at(t, dt, 3, () => sys.setPaused(true));
      at(t, dt, 4.5, () => sys.uiSound('lock'));
      at(t, dt, 5.5, () => sys.setPaused(false));
    },
  });
  baseline('pause', r);
  series('pause 2.5-7.5', r.M, 2.5, 7.5, 0.5);
  const live = band(win(r.M, 2.2, 2.9), 1500, 6000), paused = band(win(r.M, 3.8, 4.3), 1500, 6000);
  check('pause: gameplay + muffled music fall well below running level (>= 12 dB)', db(paused / live) < -12, `${f2(db(paused / live))} dB`);
  const ui = band(win(r.M, 4.5, 4.8), 1500, 8000);
  check('pause: UI sound still audible', ui > paused * 3, `${f2(db(ui / paused))} dB over the paused floor`);
  const resumed = band(win(r.M, 7.0, 7.8), 1500, 6000);
  check('pause: resumes to running level', resumed > live * 0.5, `${f2(db(resumed / live))} dB`);
  r.sys.dispose();
}

async function nodeChurn(): Promise<void> {
  // steady-state frames (no events) must not create any audio node
  const r = await render({
    seconds: 6, music: 'race',
    step(t, _dt, f) {
      nodeCounter.on = t > 2 && t < 5.5;
      const p = f.player!;
      p.cls = 'pro'; p.rpm = 3000 + 3000 * Math.sin(t * 2); p.throttle = 0.8; p.speed01 = 0.7; p.steer = Math.sin(t * 3);
      f.rain = 0.5; f.waterfall = 0.3; f.listener.x = t * 40; f.listener.vx = 40;
      for (let i = 0; i < 8; i++) {
        const v = f.rivals[i]!;
        v.active = true; v.cls = (['novice', 'pro', 'expert'] as BoatClass[])[i % 3]!; v.rpm = 5000; v.throttle = 1;
        v.x = t * 40 + 10 + i * 9; v.z = -20 - i * 12; v.vx = 45; v.y = 0.5;
      }
    },
  });
  nodeCounter.on = false;
  check('no audio nodes are created in steady-state update() (no per-frame node churn)', nodeCounter.count === 0, `created ${nodeCounter.count} ${nodeCounter.names.slice(0, 6).join(',')}`);
  r.sys.dispose();
}


async function cavitationAndSlam(): Promise<void> {
  // +2400 rpm flare measured as a pitch ratio: V8 at 4000 rpm fires at 266.7 Hz; unloaded 6400 rpm -> 426.7 Hz (x1.6)
  const r = await render({
    seconds: 6,
    step(t, _dt, f) {
      const p = f.player!;
      p.cls = 'novice'; p.rpm = 4000; p.throttle = 1; p.speed01 = 0.6;
      p.airborne = t >= 3 && t < 5; p.immersion = p.airborne ? 0 : 1;
    },
  });
  baseline('cavitation (constant rpm)', r);
  const est = estimatePitchRatio(win(r.M, 1.5, 2.5), win(r.M, 3.7, 4.7), SR, 0, 0, 16384, 150, 1500);
  check('cavitation: engine pitch flares by the +2400 rpm ratio (x1.60 +-8%)', Math.abs(est.ratio / 1.6 - 1) < 0.08, `measured x${f2(est.ratio)} (corr ${f2(est.score)})`);
  r.sys.dispose();

  // splashdown slam in isolation (no landing sample involved): triggerSlam() only
  const s = await render({
    seconds: 4,
    step(t, dt, f, sys) {
      const p = f.player!;
      p.cls = 'novice'; p.rpm = 3000; p.throttle = 0.7; p.speed01 = 0.5;
      at(t, dt, 2.0, () => sys.triggerSlam(0.9));
    },
  });
  baseline('slam only', s);
  const before = band(win(s.M, 1.7, 1.95), 40, 100), after = band(win(s.M, 2.0, 2.2), 40, 100), later = band(win(s.M, 3.4, 3.8), 40, 100);
  check('hull slam: 45-90 Hz burst of >= 12 dB, then decays', after > before * 4 && later < after * 0.4, `${f2(db(after / before))} dB burst, ${f2(db(later / after))} dB after 1.4 s`);
  s.sys.dispose();
}

async function overdriveDetail(): Promise<void> {
  // novice only (the turbine's own whine would sit in the same band as the spool-down whistle)
  const r = await render({
    seconds: 5,
    step(t, _dt, f) {
      const p = f.player!;
      p.cls = 'novice'; p.rpm = 1200; p.throttle = 0.15; p.speed01 = 0.15; // idle-ish: a quiet engine so the clank is not masked
      p.overdrive = t >= 1 && t < 3;
    },
  });
  baseline('overdrive detail', r);
  const clank = band(win(r.M, 1.29, 1.40), 1200, 4500), build = band(win(r.M, 1.10, 1.24), 1200, 4500);
  check('overdrive: latch clank at ~0.30-0.35 s after the edge stands out of the build-up', clank > build * 2, `${f2(db(clank / build))} dB`);
  const w1 = win(r.M, 3.02, 3.22), w2 = win(r.M, 3.6, 3.8);
  const pk1 = peakFrequency(w1, SR, 0, pow2(w1.length), 800, 6000), pk2 = peakFrequency(w2, SR, 0, pow2(w2.length), 600, 6000);
  check('overdrive: release plays a descending turbine whistle (high at the edge, lower later)', pk1.freq > 2200 && pk2.freq < pk1.freq * 0.75, `${f2(pk1.freq)} Hz -> ${f2(pk2.freq)} Hz`);
  r.sys.dispose();
}

async function volumesAndEnvironment(): Promise<void> {
  const mixes = async (mix: Partial<AudioMix>, sc: Omit<Scenario, 'seconds'>, seconds = 3): Promise<Rendered> => render({ seconds, mix: { ...MIX, ...mix }, ...sc });
  const engine: Omit<Scenario, 'seconds'> = { step(_t, _dt, f) { const p = f.player!; p.cls = 'expert'; p.rpm = 8000; p.throttle = 1; p.speed01 = 0.9; } };
  const e1 = await mixes({}, engine), e0 = await mixes({ engine: 0 }, engine), eOnly = await mixes({ sfx: 0 }, engine);
  info.engineMixSplit = { all: rms(e1.M), engineBusOnly: rms(eOnly.M), sfxBusOnly: rms(e0.M) }; // spray + wind live on the sfx bus
  log(`engine mix split: all=${f2(rms(e1.M))} engine-bus-only=${f2(rms(eOnly.M))} sfx-bus-only(spray+wind)=${f2(rms(e0.M))}`);
  eOnly.sys.dispose();
  const m0 = await mixes({ master: 0, music: 1 }, { ...engine, music: 'race' });
  check('volume: engine fader 0 removes the engine (>= 6 dB drop; spray/wind stay on the sfx bus)', rms(e0.M) < rms(e1.M) * 0.5, `${f2(db(rms(e0.M) / rms(e1.M)))} dB`);
  check('volume: master fader 0 is silent', rms(m0.M) < 1e-4, `rms=${f2(rms(m0.M))}`);
  const mu1 = await mixes({}, { noPlayer: true, music: 'race', step() { /* */ } }), mu0 = await mixes({ music: 0 }, { noPlayer: true, music: 'race', step() { /* */ } });
  check('volume: music fader 0 removes the music (>= 20 dB)', rms(mu0.M) < rms(mu1.M) * 0.1, `${f2(db(rms(mu0.M) / rms(mu1.M)))} dB`);
  const one: Omit<Scenario, 'seconds'> = { noPlayer: true, step(t, dt, _f, sys) { at(t, dt, 0.5, () => { sys.playSfx('explosion_big'); sys.announce('go'); }); } };
  const s1 = await mixes({}, one), s0 = await mixes({ sfx: 0, announcer: 0 }, one);
  check('volume: sfx + announcer faders 0 silence one-shots, cue and ambience', rms(s0.M) < 5e-4 && rms(s1.M) > 5e-3, `${f2(rms(s0.M))} vs ${f2(rms(s1.M))}`);
  for (const r of [e1, e0, m0, mu1, mu0, s1, s0]) r.sys.dispose();

  // environment from AudioFrame
  const env = (k: 'rain' | 'waterfall' | 'inTunnel', v: number, extra?: (t: number, dt: number, sys: AudioSystem) => void): Promise<Rendered> =>
    render({ seconds: 4, noPlayer: true, step(t, dt, f, sys) { f[k] = v; extra?.(t, dt, sys); } });
  const r0 = await env('rain', 0), r1 = await env('rain', 1);
  check('rain: rain=1 adds a broadband hiss (> +20 dB at 4-12 kHz)', db(band(win(r1.M, 1.5, 3.5), 4000, 12000) / band(win(r0.M, 1.5, 3.5), 4000, 12000)) > 20, `${f2(db(band(win(r1.M, 1.5, 3.5), 4000, 12000) / band(win(r0.M, 1.5, 3.5), 4000, 12000)))} dB`);
  const w0 = await env('waterfall', 0), w1 = await env('waterfall', 1);
  const wd = db(band(win(w1.M, 1.5, 3.5), 100, 2000) / band(win(w0.M, 1.5, 3.5), 100, 2000));
  check('waterfall: proximity=1 brings in the roar (> +15 dB at 100 Hz-2 kHz)', wd > 15, `${f2(wd)} dB`);
  const hit = (t: number, dt: number, sys: AudioSystem): void => at(t, dt, 0.8, () => sys.playSfx('wall_hit_hard'));
  const t0 = await env('inTunnel', 0, hit), t1 = await env('inTunnel', 1, hit);
  const td = db(rms(win(t1.M, 1.9, 3.2)) / rms(win(t0.M, 1.9, 3.2)));
  check('tunnel: convolution reverb lengthens the tail of a hit (> +6 dB at 1.1-2.4 s after it)', td > 6, `${f2(td)} dB`);
  for (const r of [r0, r1, w0, w1, t0, t1]) r.sys.dispose();
}

async function lifecycleAndRobustness(): Promise<void> {
  const errs: unknown[][] = [];
  const origErr = console.error;
  console.error = (...a: unknown[]) => { errs.push(a); };
  const ok = (name: string, fn: () => void): void => { try { fn(); check(name, true); } catch (e) { check(name, false, String(e)); } };
  try {
    const mk = (): { ctx: OfflineAudioContext; bus: EventBus; sys: AudioSystem; f: AudioFrame } => {
      const ctx = new OfflineAudioContext(2, SR * 3, SR); const bus = new EventBus();
      return { ctx, bus, sys: createAudioSystem(bus, MIX, { context: ctx, seed: 3 }), f: makeFrame() };
    };
    const a = mk();
    ok('lifecycle: every API is safe before unlock()', () => {
      a.sys.update(1 / 60, a.f); a.sys.setMusic('race'); a.sys.announce('go'); a.sys.uiSound('move'); a.sys.setPaused(true); a.sys.setPaused(false);
      a.sys.setVolumes(MIX); a.bus.emit('slam', 0, 1); a.sys.triggerSlam(1); a.sys.setWaterfallEmitters([{ x: 0, y: 0, z: -50 }]);
    });
    const p1 = a.sys.unlock(), p2 = a.sys.unlock();
    check('lifecycle: unlock() twice returns one shared promise', p1 === p2);
    await p1; await a.sys.bankComplete;
    check('lifecycle: ready after unlock', a.sys.ready === true);
    ok('robustness: NaN/Infinity frame fields never throw', () => {
      const f = makeFrame();
      const p = f.player!; p.rpm = NaN; p.throttle = NaN; p.speed01 = Infinity; p.steer = NaN; p.immersion = NaN;
      f.listener.x = Infinity; f.listener.vx = NaN; f.listener.fx = NaN; f.rain = NaN; f.inTunnel = NaN; f.waterfall = NaN;
      f.rivals[0]!.active = true; f.rivals[0]!.x = NaN; f.rivals[0]!.vx = NaN; f.rivals[1]!.active = true; f.rivals[1]!.rpm = NaN; f.rivals[1]!.z = -20;
      for (let i = 0; i < 5; i++) a.sys.update(NaN, f);
      a.sys.update(Infinity, makeFrame()); a.sys.update(0, makeFrame()); a.sys.update(-1, makeFrame());
    });
    ok('robustness: malformed event payloads never throw out of bus.emit()', () => {
      for (const t of ['slam', 'launch', 'aegis', 'collide:wall', 'collide:boat', 'land', 'ring:pass', 'catastrophe', 'explode', 'splash', 'lightning', 'vault', 'pickup'] as const) {
        a.bus.emit(t, 0, NaN, { x: NaN, y: Infinity, z: 0 }, NaN, NaN, '');
        a.bus.emit(t, 4, Infinity, { x: 5, y: NaN, z: -Infinity }, Infinity, 1, 'barge');
      }
    });
    ok('robustness: setVolumes with NaN / missing fields never throws', () => {
      a.sys.setVolumes({ master: NaN, sfx: -5, engine: 99, music: undefined, announcer: Infinity } as unknown as AudioMix);
      a.sys.setVolumes(MIX);
    });
    // after all that abuse the system must still render sane, finite audio
    const fr = a.f; fr.player!.cls = 'pro'; fr.player!.rpm = 6000; fr.player!.throttle = 1; fr.player!.speed01 = 0.8;
    const doRender = async (): Promise<Float32Array> => {
      for (let t = 0; t < 2.9; t += 0.1) { const q = Math.round((t * SR) / 128); void a.ctx.suspend((q * 128) / SR).then(() => { a.sys.update(0.1, fr); return a.ctx.resume(); }); }
      return (await a.ctx.startRendering()).getChannelData(0);
    };
    const out = await doRender();
    const st = signalStats(out);
    check('robustness: audio is still finite, audible and bounded after the abuse', st.nonFinite === 0 && st.rms > 0.005 && st.peak <= CEILING + 1e-4, `rms=${f2(st.rms)} peak=${f2(st.peak)} nonFinite=${st.nonFinite} workletErrors=${a.sys.stats.workletErrors}`);
    ok('lifecycle: dispose() twice, then every API is a safe no-op', () => {
      a.sys.dispose(); a.sys.dispose();
      a.sys.update(1 / 60, a.f); a.sys.setMusic('title'); a.sys.announce('go'); a.sys.uiSound('tick'); a.sys.setPaused(true); a.sys.setVolumes(MIX);
      a.bus.emit('explode', -1, 20, { x: 1, y: 1, z: 1 }); a.sys.playSfx('ui_tick'); a.sys.createAnalyser();
    });

    // dispose racing unlock(): must not log an error, and the bank must stop rendering
    const b = mk();
    const pb = b.sys.unlock();
    await new Promise((r) => setTimeout(r, 40));
    b.sys.dispose();
    await pb;
    await new Promise((r) => setTimeout(r, 600));
    check('lifecycle: dispose() during unlock() is clean (no error logged)', errs.length === 0, errs.map((e) => String(e[0])).join(' | '));
  } finally { console.error = origErr; }
}

async function finalLapLatch(): Promise<void> {
  const r = await render({
    seconds: 26, music: 'race', noPlayer: true,
    step(t, dt, _f, sys, bus) {
      at(t, dt, 2.0, () => bus.emit('finallap', 0));
      at(t, dt, 8.0, () => sys.setMusic('race')); // an integrator re-asserting 'race' must not lose the +6% lift
    },
  });
  baseline('final lap', r, 0.002);
  const early = estimateBpm(win(r.M, 12, 25), SR, 100, 190);
  check('final lap: the +6% lift (~150.5 BPM) survives a later setMusic(race)', Math.abs(early.bpm - 150.5) < 3.2, `estimate ${f2(early.bpm)} BPM, applied=${r.stats.musicApplied}`);
  r.sys.dispose();
}

async function eventCoverage(): Promise<void> {
  interface Ev { t: Parameters<EventBus['emit']>[0]; boat?: number; v?: number; v2?: number; other?: number; text?: string; pos?: boolean; silent?: boolean }
  const evs: Ev[] = [
    { t: 'slam', boat: 0, v: 0.8 }, { t: 'launch', boat: 0, v: 12 }, { t: 'land', boat: 0, v: 1, v2: 1.2 }, { t: 'overdrive:on', boat: 0 }, { t: 'overdrive:off', boat: 0, silent: true },
    { t: 'vault', boat: 0, v: 1 }, { t: 'pickup', boat: 0, v: 0 }, { t: 'pickup', boat: 0, v: 1 }, { t: 'pickup', boat: 0, v: 2 },
    { t: 'aegis', boat: 0, v: 0.9, other: 3 }, { t: 'collide:wall', boat: 0, v: 0.7 }, { t: 'collide:boat', boat: 0, other: 2, v: 0.7 }, { t: 'break', boat: 0, v: 1, other: 1 },
    { t: 'explode', boat: -1, v: 20, pos: true }, { t: 'splash', boat: -1, v: 20, pos: true }, { t: 'wakejump', boat: 0 }, { t: 'megaair', boat: 0, v: 80 },
    { t: 'superstart', boat: 0, v: 2 }, { t: 'countdown', v: 3 }, { t: 'countdown', v: 0 }, { t: 'checkpoint', boat: 0, v: 14 }, { t: 'lap', boat: 0, v: 2 },
    { t: 'finallap', boat: 0 }, { t: 'finish', boat: 0, v: 1 }, { t: 'shortcut', boat: 0 }, { t: 'ring:pass', boat: 0, v: 3 }, { t: 'ring:miss', boat: 0 },
    { t: 'catastrophe', v: 0, pos: true, text: 'Rail Bridge' }, { t: 'catastrophe', v: 1, pos: true, text: 'Rail Bridge' }, { t: 'gate', v: 1, pos: true },
    { t: 'lightning', v: 1 }, { t: 'timeout', boat: 0 }, { t: 'reset', boat: 0 }, { t: 'race:start' }, { t: 'race:over', v: 1 }, { t: 'callout', v: 1, text: 'CLEAN SKIM!' },
  ];
  const SP = 3.6;
  const r = await render({
    seconds: 1 + evs.length * SP, noPlayer: true,
    step(t, dt, _f, _sys, bus) {
      evs.forEach((e, i) => at(t, dt, 0.5 + i * SP, () => bus.emit(e.t, e.boat ?? -1, e.v ?? 0, e.pos ? { x: 25, y: 0, z: -40 } : null, e.v2 ?? 0, e.other ?? -1, e.text ?? '')));
    },
  });
  baseline('event coverage', r, 0.002);
  const bad: string[] = [];
  evs.forEach((e, i) => {
    const w = win(r.M, 0.5 + i * SP + 0.03, 0.5 + i * SP + SP - 0.2);
    const pk = signalStats(w).peak;
    const label = `${e.t}${e.v !== undefined ? '(' + e.v + ')' : ''}`;
    if (e.silent) { if (pk > 0.03) bad.push(`${label} should be silent, peak ${f2(pk)}`); }
    else if (pk < 0.03) bad.push(`${label} is inaudible, peak ${f2(pk)}`);
  });
  check(`every EventBus event type produces its sound or cue through the real bus path (${evs.length} cases)`, bad.length === 0, bad.join('; '));
  r.sys.dispose();
}

// ───────────────────────── run ─────────────────────────
(async () => {
  const t0 = performance.now();
  try {
    info.userAgent = navigator.userAgent;
    info.worklet = typeof AudioWorkletNode !== 'undefined';
    if (want('engine')) await engineClasses();
    if (want('doppler')) await dopplerAndPack();
    if (want('cues')) await cues();
    if (want('duck')) await duckTest();
    if (want('music')) await musicStates();
    if (want('transitions')) await musicTransitions();
    if (want('busy')) await busyMix();
    if (want('sfx')) await sfxAll();
    if (want('pause')) await pauseTest();
    if (want('nodes')) await nodeChurn();
    if (want('cav')) await cavitationAndSlam();
    if (want('od')) await overdriveDetail();
    if (want('vol')) await volumesAndEnvironment();
    if (want('finallap')) await finalLapLatch();
    if (want('events')) await eventCoverage();
    if (want('life')) await lifecycleAndRobustness();
  } catch (e) {
    check('harness ran without throwing', false, String((e as Error)?.stack ?? e));
  }
  const failed = checks.filter((c) => !c.ok);
  const summary = {
    ok: failed.length === 0,
    total: checks.length,
    failed: failed.map((c) => `${c.name} :: ${c.detail}`),
    seconds: +((performance.now() - t0) / 1000).toFixed(1),
    info,
  };
  log(`\nDONE ${checks.length - failed.length}/${checks.length} checks passed in ${summary.seconds}s`);
  if (failed.length) console.error(`AUDIO CHECK FAILED: ${failed.length} of ${checks.length} checks failed:\n  ` + failed.map((c) => c.name + ' :: ' + c.detail).join('\n  '));
  (window as unknown as Record<string, unknown>).__summary = summary;
  (window as unknown as Record<string, unknown>).__ready = true;
})();
