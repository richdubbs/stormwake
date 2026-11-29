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
import { bandRms, estimateBpm, estimatePitchRatio, signalStats } from '../src/audio/analysis';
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
  baseline('doppler pass-by', r, 1e-5);
  const est = estimatePitchRatio(win(r.M, 1.0, 1.6), win(r.M, 4.4, 5.0), SR, 0, 0, 16384, 120, 3500);
  const expected = (SPEED > 0) ? ((343 / (343 + SPEED)) / (343 / (343 - SPEED))) : 1; // receding / approaching
  check('doppler: receding pitch / approaching pitch matches physics (+-12%)', Math.abs(est.ratio / expected - 1) < 0.12, `measured ${f2(est.ratio)} vs expected ${f2(expected)} (corr ${f2(est.score)})`);
  const far = rms(win(r.M, 0.6, 1.0)), near = rms(win(r.M, 2.85, 3.15));
  check('doppler: louder at closest approach (inverse distance)', near > far * 2.5, `${f2(db(near / far))} dB`);
  const lPass = rms(win(r.L, 2.9, 3.1)), rPass = rms(win(r.R, 2.9, 3.1));
  check('HRTF: rival 8 m to the right is louder in the right ear', rPass > lPass * 1.15, `R/L = ${f2(db(rPass / lPass))} dB`);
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
  baseline('pack of 11 rivals', r2, 1e-5);
  check('pack: at most 6 rival voices active', r2.stats.rivalVoices === 6, `rivalVoices=${r2.stats.rivalVoices}`);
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
  (window as unknown as Record<string, unknown>).__summary = summary;
  (window as unknown as Record<string, unknown>).__ready = true;
})();
