/**
 * STORMWAKE audio audition console (dev/audio.html).
 *
 * Everything runs through the real `createAudioSystem(bus, mix)` and a real EventBus, exactly like the game:
 * a requestAnimationFrame loop calls `audio.update(dt, frame)` with ONE preallocated AudioFrame that the UI mutates
 * (no allocation per frame), buttons emit EventBus events or call the AudioSystem API directly.
 *
 * Debug handles: window.__ready, window.__audio, window.__bus, window.__page (state + helpers), window.__meter.
 * Every button carries a stable `data-act` id so automation can find it (see dev/audio-page-steps.mjs).
 */
import { createAudioSystem, type AnnouncerMode } from '../src/audio/AudioEngine';
import { EventBus, type GameEvent, type GameEventType, type XYZ } from '../src/core/EventBus';
import { SettingsStore } from '../src/core/SettingsStore';
import type { AnnouncerCue, AudioFrame, AudioMix, AudioVoiceFrame, BoatClass, MusicState, UISound } from '../src/core/types';
import { ALL_SFX_IDS, SFX_RECIPES } from '../src/audio/sfx/catalog';
import { SFX_META } from '../src/audio/sfx/meta';
import { TONAL_SFX } from '../src/audio/sfx/tonal';
import type { SfxId } from '../src/audio/sfx/types';
import { ANNOUNCER_CUES, ANNOUNCER_TEXT } from '../src/audio/announcer/types';

// ════════════════════════════════════════════════════════════════════════════════════════════
// constants + state
// ════════════════════════════════════════════════════════════════════════════════════════════

type Pos3 = readonly [number, number, number];

const CLASSES: readonly BoatClass[] = ['novice', 'pro', 'expert'];
const MUSIC_STATES: readonly MusicState[] = ['off', 'title', 'race', 'intense', 'final', 'results'];
const UI_SOUNDS: readonly UISound[] = ['move', 'select', 'back', 'lock', 'tick'];
const MAX_RIVALS = 11; // MAX_BOATS - 1
const VOICED_RIVALS = 6; // the engine voices the nearest six
const MAX_SPEED_MS = 110;

/** Where the SFX bank buttons put the sound relative to the listener (at the origin, facing -Z). */
const SFX_POSITIONS = {
  'centre (playSfx)': null,
  'left 30 m': [-30, 0, 0],
  'right 30 m': [30, 0, 0],
  'behind 40 m': [0, 0, 40],
  '200 m ahead': [0, 0, -200],
  'overhead 20 m': [0, 20, 0],
} as const satisfies Record<string, Pos3 | null>;
type PosKey = keyof typeof SFX_POSITIONS;

const S = {
  // player engine
  cls: 'pro' as BoatClass,
  rpm: 900, throttle: 0, speed01: 0, steer: 0, immersion: 1,
  airborne: false, overdrive: false, inWater: true, playerOn: true,
  // ambience
  rain: 0, inTunnel: 0, waterfall: 0,
  lightning: 0.8,
  // misc
  slamEnergy: 0.8,
  rivalCls: 'pro' as BoatClass, rivalRpm: 6500,
  sfxPos: 'centre (playSfx)' as PosKey, sfxGain: 1, sfxRate: 1,
};
type NumKey = { [K in keyof typeof S]: (typeof S)[K] extends number ? K : never }[keyof typeof S];
type BoolKey = { [K in keyof typeof S]: (typeof S)[K] extends boolean ? K : never }[keyof typeof S];

const bus = new EventBus();
const defaultMix = new SettingsStore({ getItem: () => null, setItem: () => undefined }).settings.volumes;
const mix: AudioMix = { ...defaultMix };
const audio = createAudioSystem(bus, mix, {
  onWorkletError: (name) => log('ERR', `AudioWorklet processor error in "${name}"`),
});

// the one AudioFrame (preallocated; the loop only writes numbers into it)
const player: NonNullable<AudioFrame['player']> = {
  active: true, id: 0, cls: 'pro', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rpm: 900, throttle: 0,
  overdrive: false, airborne: false, speed01: 0, steer: 0, immersion: 1, fuel: 12,
};
const rivalFrames: AudioVoiceFrame[] = Array.from({ length: MAX_RIVALS }, (_, i): AudioVoiceFrame => ({
  active: false, id: i + 1, cls: 'novice', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rpm: 900, throttle: 0, overdrive: false, airborne: false,
}));
const frame: AudioFrame = {
  listener: { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, vx: 0, vy: 0, vz: 0 },
  player, rivals: rivalFrames, inTunnel: 0, rain: 0, waterfall: 0,
};
interface RivalMeta { age: number; life: number; kind: string }
const rivalMeta: RivalMeta[] = Array.from({ length: MAX_RIVALS }, () => ({ age: 0, life: Infinity, kind: '' }));

// ════════════════════════════════════════════════════════════════════════════════════════════
// log
// ════════════════════════════════════════════════════════════════════════════════════════════

const T0 = performance.now();
const logLines: string[] = [];
let logDirty = false;
function log(kind: string, msg: string): void {
  const t = ((performance.now() - T0) / 1000).toFixed(1).padStart(6);
  logLines.unshift(`${t}  ${kind.padEnd(8)} ${msg}`);
  if (logLines.length > 250) logLines.length = 250;
  logDirty = true;
}
const fix = (v: number): string => String(+v.toFixed(2));
function fmtEvent(e: GameEvent): string {
  let s = `${e.type} b${e.boat}`;
  if (e.other >= 0) s += ` o${e.other}`;
  if (e.value) s += ` v=${fix(e.value)}`;
  if (e.value2) s += ` v2=${fix(e.value2)}`;
  if (e.x || e.y || e.z) s += ` @${Math.round(e.x)},${Math.round(e.y)},${Math.round(e.z)}`;
  if (e.text) s += ` "${e.text}"`;
  return s;
}
bus.onAny((e) => log('event', fmtEvent(e) + (audio.ready ? '' : '   (audio not started: silent)')));
window.addEventListener('error', (ev) => log('ERR', ev.message));
window.addEventListener('unhandledrejection', (ev) => log('ERR', `unhandled rejection: ${String(ev.reason)}`));

// ════════════════════════════════════════════════════════════════════════════════════════════
// scripting: timers + ramps driven by the rAF loop (cancellable by tag)
// ════════════════════════════════════════════════════════════════════════════════════════════

interface Task { at: number; fn: () => void; tag: string }
interface Anim { t0: number; dur: number; fn: (u: number) => void; tag: string }
const tasks: Task[] = [];
const anims: Anim[] = [];
let nowS = 0;

function after(sec: number, fn: () => void, tag = ''): void { tasks.push({ at: nowS + sec, fn, tag }); }
function ramp(dur: number, fn: (u: number) => void, tag = ''): void { anims.push({ t0: nowS, dur, fn, tag }); }
function cancel(tag: string): void {
  for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i]!.tag === tag) tasks.splice(i, 1);
  for (let i = anims.length - 1; i >= 0; i--) if (anims[i]!.tag === tag) anims.splice(i, 1);
}
function runScripts(): void {
  for (;;) { // earliest due task first, so same-frame tasks keep their order
    let bi = -1;
    for (let i = 0; i < tasks.length; i++) if (tasks[i]!.at <= nowS && (bi < 0 || tasks[i]!.at < tasks[bi]!.at)) bi = i;
    if (bi < 0) break;
    const t = tasks[bi]!;
    tasks.splice(bi, 1);
    t.fn();
  }
  for (let i = 0; i < anims.length; i++) {
    const a = anims[i]!;
    const u = Math.min(1, Math.max(0, (nowS - a.t0) / a.dur));
    a.fn(u);
    if (u >= 1) { anims.splice(i, 1); i--; }
  }
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => t * t * (3 - 2 * t);

// ════════════════════════════════════════════════════════════════════════════════════════════
// tiny DOM kit
// ════════════════════════════════════════════════════════════════════════════════════════════

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const syncers: (() => void)[] = [];

function card(title: string, sub = '', wide = false): HTMLElement {
  const c = h('section', wide ? 'card wide' : 'card');
  const hd = h('h2', '', title);
  if (sub) hd.appendChild(h('small', '', sub));
  c.appendChild(hd);
  $('main').appendChild(c);
  return c;
}
const row = (parent: HTMLElement, cls = 'row'): HTMLElement => parent.appendChild(h('div', cls));
const note = (parent: HTMLElement, html: string): HTMLElement => {
  const p = h('p', 'note');
  p.innerHTML = html;
  parent.appendChild(p);
  return p;
};

function btn(parent: HTMLElement, label: string, onClick: () => void, act = '', cls = '', title = ''): HTMLButtonElement {
  const b = h('button', cls, label);
  b.type = 'button';
  if (act) b.dataset['act'] = act;
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  parent.appendChild(b);
  return b;
}

/** Range slider bound to a number in S (script writes show up in the slider via `syncers`). */
function numCtl(parent: HTMLElement, label: string, key: NumKey, min: number, max: number, step: number, dec = 2, onChange?: (v: number) => void): void {
  const wrap = h('label', 'ctl');
  wrap.appendChild(h('span', 'n', label));
  const input = h('input');
  input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step);
  input.value = String(S[key]);
  input.dataset['act'] = `ctl:${key}`;
  const out = h('output');
  wrap.append(input, out);
  parent.appendChild(wrap);
  let shown = NaN, drag = false;
  const show = (): void => { if (shown !== S[key]) { shown = S[key]; out.textContent = S[key].toFixed(dec); if (!drag) input.value = String(S[key]); } };
  input.addEventListener('pointerdown', () => { drag = true; });
  window.addEventListener('pointerup', () => { drag = false; });
  input.addEventListener('input', () => { S[key] = input.valueAsNumber; show(); onChange?.(S[key]); });
  show();
  syncers.push(show);
}

function boolCtl(parent: HTMLElement, label: string, key: BoolKey, onChange?: (v: boolean) => void, title = ''): void {
  const wrap = h('label', 'chk');
  if (title) wrap.title = title;
  const input = h('input');
  input.type = 'checkbox'; input.checked = S[key];
  input.dataset['act'] = `chk:${key}`;
  wrap.append(input, document.createTextNode(label));
  parent.appendChild(wrap);
  input.addEventListener('change', () => { S[key] = input.checked; onChange?.(input.checked); });
  syncers.push(() => { if (input.checked !== S[key]) input.checked = S[key]; });
}

function selCtl<T extends string>(parent: HTMLElement, label: string, options: readonly (readonly [T, string])[], value: T, onChange: (v: T) => void, act = ''): HTMLSelectElement {
  const wrap = h('label', 'sel', label);
  const s = h('select');
  if (act) s.dataset['act'] = act;
  for (const [v, text] of options) { const o = h('option', '', text); o.value = v; s.appendChild(o); }
  s.value = value;
  s.addEventListener('change', () => onChange(s.value as T));
  wrap.appendChild(s);
  parent.appendChild(wrap);
  return s;
}
const classOptions = CLASSES.map((c) => [c, c] as const);

// ════════════════════════════════════════════════════════════════════════════════════════════
// player engine scripts
// ════════════════════════════════════════════════════════════════════════════════════════════

const P0: XYZ = { x: 0, y: 0, z: 0 };
const RIVAL_POS: XYZ = { x: 25, y: 0, z: -35 }; // "rival" variant of positional events: 25 m right, 35 m ahead
const FAR_POS: XYZ = { x: 0, y: 6, z: -200 }; // catastrophes: 200 m ahead
const GATE_POS: XYZ = { x: -30, y: 2, z: -80 };
const emit = (type: GameEventType, boat = -1, value = 0, pos: XYZ | null = null, value2 = 0, other = -1, text = ''): void =>
  bus.emit(type, boat, value, pos, value2, other, text);

function setOverdrive(on: boolean, withEvent = true): void {
  if (S.overdrive === on) return;
  S.overdrive = on;
  if (withEvent) emit(on ? 'overdrive:on' : 'overdrive:off', 0);
}

/** Bumps the engine to cruise values for a script and returns a function that restores the previous ones. */
function cruise(minRpm: number, minThrottle: number, minSpeed: number): () => void {
  const pr = S.rpm, pt = S.throttle, ps = S.speed01;
  S.rpm = Math.max(S.rpm, minRpm); S.throttle = Math.max(S.throttle, minThrottle); S.speed01 = Math.max(S.speed01, minSpeed);
  return () => { S.rpm = pr; S.throttle = pt; S.speed01 = ps; };
}

function revSweep(): void {
  cancel('rev');
  log('script', 'rev sweep: idle -> 9500 rpm -> idle over 6 s');
  ramp(6, (u) => {
    const k = ease(u < 0.5 ? u * 2 : 2 - u * 2);
    S.rpm = lerp(900, 9500, k);
    S.throttle = k;
  }, 'rev');
}

const LAND_NAMES = ['clean', 'heavy', 'nosedive'] as const;
function launchLand(kind: 0 | 1 | 2, air = 1.2): void {
  log('script', `launch + land ${LAND_NAMES[kind]} (${air} s in the air)`);
  const restore = cruise(6500, 0.9, 0.65);
  S.airborne = true;
  emit('launch', 0, 9, P0);
  after(air, () => {
    S.airborne = false;
    emit('land', 0, kind, P0, air);
    after(1.4, restore);
  });
}

function overdrivePulse(): void {
  log('script', 'Overdrive pulse: on, hold 2.5 s, off');
  const restore = cruise(7500, 0.95, 0.7);
  setOverdrive(true);
  after(2.5, () => { setOverdrive(false); after(1.5, restore); });
}

function stopAll(): void {
  tasks.length = 0; anims.length = 0;
  for (let i = 0; i < MAX_RIVALS; i++) if (rivalFrames[i]!.active && rivalMeta[i]!.life !== Infinity) removeRival(i);
  if (S.overdrive) setOverdrive(false);
  S.airborne = false; S.rpm = 900; S.throttle = 0; S.speed01 = 0; S.steer = 0; S.immersion = 1;
  S.inTunnel = 0; S.waterfall = 0; S.rain = 0;
  log('script', 'stopped all scripts, engine back to idle');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// rivals
// ════════════════════════════════════════════════════════════════════════════════════════════

let spawnN = 0;
function addRival(cls: BoatClass, rpm: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, kind: string): number {
  for (let i = 0; i < MAX_RIVALS; i++) {
    const r = rivalFrames[i]!;
    if (r.active) continue;
    r.active = true; r.cls = cls; r.rpm = rpm; r.throttle = 0.9; r.overdrive = false; r.airborne = false;
    r.x = x; r.y = y; r.z = z; r.vx = vx; r.vy = vy; r.vz = vz;
    const m = rivalMeta[i]!;
    m.age = 0; m.life = life; m.kind = kind;
    return i;
  }
  log('rival', `no free rival slot (max ${MAX_RIVALS})`);
  return -1;
}
function removeRival(i: number): void { rivalFrames[i]!.active = false; }

function addStaticRival(): void {
  const n = spawnN++;
  const a = n * 2.399963; // golden angle spreads them around the listener
  const rad = 14 + (n % 5) * 7;
  const i = addRival(S.rivalCls, S.rivalRpm, Math.sin(a) * rad, 0, -Math.cos(a) * rad - 4, 0, 0, 0, Infinity, 'static');
  if (i >= 0) log('rival', `added #${i + 1} ${S.rivalCls} @ ${Math.round(rivalFrames[i]!.x)},${Math.round(rivalFrames[i]!.z)} (${S.rivalRpm} rpm)`);
}

function rivalPassBy(): void {
  const i = addRival(S.rivalCls, S.rivalRpm, 8, 0, -240, 0, 0, 80, 6, 'pass-by');
  if (i >= 0) log('rival', `pass-by #${i + 1} ${S.rivalCls}: 80 m/s, 8 m to the side, ahead -> behind over 6 s`);
}

function packOvertaking(): void {
  // [x, z0, vz] relative to the listener: they start alongside/behind and overtake at 18..34 m/s
  const pack: readonly Pos3[] = [[-9, 40, -22], [9, 70, -26], [-18, 100, -30], [18, 25, -18], [-4, 130, -34], [22, 55, -24]];
  const cl: BoatClass[] = ['pro', 'novice', 'expert', 'pro', 'expert', 'novice'];
  let n = 0;
  pack.forEach(([x, z, vz], k) => {
    if (addRival(cl[k]!, 5600 + k * 450, x, 0, z, 0, 0, vz, (z + 160) / -vz, 'pack') >= 0) n++;
  });
  log('rival', `pack overtaking: ${n} rivals (classes ${cl.join('/')}) pass over ~10-14 s`);
}

function clearRivals(): void {
  for (let i = 0; i < MAX_RIVALS; i++) removeRival(i);
  spawnN = 0;
  log('rival', 'cleared all rivals');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// announcer / events helpers
// ════════════════════════════════════════════════════════════════════════════════════════════

function announce(cue: AnnouncerCue): void {
  audio.announce(cue);
  log('announce', `${cue} "${ANNOUNCER_TEXT[cue]}"${audio.ready ? '' : '   (audio not started)'}`);
}

function countdown(): void {
  log('script', 'countdown 3-2-1-GO (events 1 s apart)');
  emit('countdown', -1, 3);
  after(1, () => emit('countdown', -1, 2), 'cd');
  after(2, () => emit('countdown', -1, 1), 'cd');
  after(3, () => { emit('countdown', -1, 0); emit('race:start'); }, 'cd');
}

const SPAM: readonly AnnouncerCue[] = ['checkpoint', 'three', 'megaAir', 'overdrive', 'secretShortcut', 'finalLap', 'go', 'aegisSmash', 'firstPlace', 'raceOver'];
function spamTest(): void {
  const s = audio.stats;
  const p0 = s.cuesPlayed, d0 = s.cuesDropped;
  log('script', 'announcer spam test: 10 mixed cues, 100 ms apart');
  SPAM.forEach((c, i) => after(i * 0.1, () => announce(c), 'spam'));
  after(8, () => {
    const t = audio.stats;
    log('script', `spam result so far: played +${t.cuesPlayed - p0}, dropped +${t.cuesDropped - d0}, queued ${t.cuesQueued}`);
  }, 'spam');
}

function ringStaircase(): void {
  log('script', 'ring staircase: combo 1..12, 160 ms apart');
  for (let c = 1; c <= 12; c++) after((c - 1) * 0.16, () => emit('ring:pass', 0, c, P0, 0, c), 'rings');
}

function catastrophe(kind: 'Bridge' | 'Barge'): void {
  log('script', `${kind} catastrophe: triggered now, impact in 2.5 s (200 m ahead)`);
  emit('catastrophe', -1, 0, FAR_POS, 0, 0, kind);
  after(2.5, () => emit('catastrophe', -1, 1, FAR_POS, 0, 0, kind), 'cat');
}

function tunnelPass(): void {
  log('script', 'tunnel pass: in over 1 s, hold 4 s, out over 1 s');
  ramp(6, (u) => { S.inTunnel = u < 1 / 6 ? u * 6 : u < 5 / 6 ? 1 : (1 - u) * 6; }, 'tunnel');
}
function waterfallApproach(): void {
  log('script', 'waterfall approach: proximity 0 -> 1 -> 0 over 10 s');
  ramp(10, (u) => { S.waterfall = Math.sin(Math.PI * u); }, 'fall');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// demo lap (~32 s)
// ════════════════════════════════════════════════════════════════════════════════════════════

function runDemo(): void {
  stopAll();
  clearRivals();
  log('demo', 'demo lap start (about 32 s)');
  const at = (t: number, fn: () => void): void => after(t, fn, 'demo');
  const say = (msg: string): void => log('demo', msg);
  S.cls = 'pro';
  audio.setMusic('title');
  at(0.8, () => announce('stormwake'));
  at(2.8, () => announce('chooseCraft'));
  at(4.5, () => { say('music: race'); audio.setMusic('race'); });
  at(5.0, () => emit('countdown', -1, 3));
  at(6.0, () => emit('countdown', -1, 2));
  at(7.0, () => emit('countdown', -1, 1));
  at(8.0, () => {
    emit('countdown', -1, 0); emit('race:start'); emit('superstart', 0, 2, P0, 4);
    ramp(4.5, (u) => { const k = ease(u); S.rpm = lerp(900, 7600, k); S.throttle = lerp(0, 1, Math.min(1, u * 3)); S.speed01 = lerp(0, 0.75, k); }, 'demo');
  });
  at(11.0, () => emit('pickup', 0, 0, P0, 0, 1));
  at(11.8, () => { say('ring staircase'); for (let c = 1; c <= 6; c++) after((c - 1) * 0.2, () => emit('ring:pass', 0, c, P0, 0, c), 'demo'); });
  at(13.5, () => { say('rival pack overtaking'); packOvertaking(); });
  at(14.5, () => { say('launch + clean landing'); launchLand(0); });
  at(17.0, () => emit('checkpoint', 0, 12, P0, 0, 1, 'CHECKPOINT 1'));
  at(18.0, () => { say('rival pass-by (Doppler)'); rivalPassBy(); });
  at(19.5, () => { say('Overdrive pulse (music should lift to the intense layer)'); overdrivePulse(); });
  at(20.2, () => emit('pickup', 0, 2, P0, 0, 2));
  at(23.0, () => { say('launch + heavy landing'); launchLand(1); });
  at(24.8, () => { emit('collide:wall', 0, 0.9, P0); });
  at(25.4, () => { emit('collide:boat', 0, 0.6, RIVAL_POS, 0, 1); });
  at(25.8, () => { say('rain + lightning'); ramp(3, (u) => { S.rain = 0.85 * u; }, 'demo'); });
  at(26.5, () => emit('lightning', -1, 0.9));
  at(27.0, () => { emit('lap', 0, 3, P0, 71.4); emit('finallap', 0); });
  at(28.0, () => { say('tunnel'); tunnelPass(); });
  at(29.5, () => { say('bridge catastrophe'); catastrophe('Bridge'); });
  at(31.5, () => emit('explode', 1, 14, { x: 15, y: 0, z: -90 }, 0, 4));
  at(33.0, () => {
    say('finish: 1st');
    emit('finish', 0, 1, P0, 183.4);
    audio.setMusic('results');
    ramp(3, (u) => { S.rpm = lerp(7600, 900, ease(u)); S.throttle = 1 - u; S.speed01 = lerp(0.75, 0, ease(u)); S.rain = 0.85 * (1 - u); }, 'demo');
  });
  at(36.5, () => { clearRivals(); say('demo lap done'); });
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// sidebar: start, status, meter, transport, mix
// ════════════════════════════════════════════════════════════════════════════════════════════

let starting = false;
let unlockFailed = false;
let analyser: AnalyserNode | null = null;
const startBtn = $<HTMLButtonElement>('start');
startBtn.addEventListener('click', () => {
  if (starting) return;
  starting = true;
  startBtn.disabled = true;
  startBtn.textContent = 'Starting... rendering sample bank';
  const t = performance.now();
  log('audio', 'unlock() ...');
  void audio.unlock().then(() => {
    starting = false;
    if (audio.ready) {
      analyser = audio.createAnalyser();
      startBtn.textContent = 'Audio running';
      startBtn.className = 'start running';
      $('banner').hidden = true;
      log('audio', `ready in ${Math.round(performance.now() - t)} ms (analyser ${analyser ? 'attached' : 'unavailable'})`);
    } else {
      unlockFailed = true;
      startBtn.textContent = 'Unlock failed (see console); reload to retry';
      startBtn.className = 'start failed';
      log('ERR', 'audio.unlock() finished but audio.ready is false');
    }
  });
});

const statusEl = $('status');
const statEls: Record<string, HTMLElement> = {};
const statLast: Record<string, string> = {};
function statRow(key: string, label: string): void {
  statusEl.appendChild(h('span', 'k', label));
  statEls[key] = statusEl.appendChild(h('span', 'v', '-'));
}
function setStat(key: string, text: string, cls = ''): void {
  const k = text + '|' + cls;
  if (statLast[key] === k) return;
  statLast[key] = k;
  const el = statEls[key]!;
  el.textContent = text;
  el.className = cls ? `v ${cls}` : 'v';
}
for (const [k, l] of [
  ['ready', 'ready'], ['ctx', 'context'], ['rate', 'sample rate'], ['worklets', 'worklets'], ['bank', 'sample bank'],
  ['errors', 'worklet errors'], ['sfx', 'sfx played / rej / 3D'], ['rivals', 'rival voices'], ['cues', 'cues play/drop/queue'],
  ['music', 'music req -> applied'], ['paused', 'paused'], ['cost', 'update() ms avg / max'], ['fps', 'frame rate'],
] as const) statRow(k, l);

const totalSfx = ALL_SFX_IDS.length;
let costSum = 0, costN = 0, costMax = 0, fpsEma = 60;
function updateStatus(): void {
  const st = audio.stats;
  const ctx = audio.context as AudioContext | null;
  setStat('ready', audio.ready ? 'yes' : unlockFailed ? 'FAILED (see console / log)' : starting ? 'starting...' : 'no (press Start)', audio.ready ? 'ok' : unlockFailed ? 'bad' : 'warn');
  setStat('ctx', ctx ? `${ctx.state}, latency ${(ctx.baseLatency * 1000 || 0).toFixed(0)}+${((ctx.outputLatency || 0) * 1000).toFixed(0)} ms` : '-', ctx && ctx.state !== 'running' ? 'warn' : '');
  setStat('rate', st.sampleRate ? `${st.sampleRate} Hz` : '-');
  const w = st.worklets;
  const wText = `engine ${w.engine ? 'ok' : 'NO'} / music ${w.music ? 'ok' : 'NO'} / limiter ${w.limiter ? 'ok' : 'NO'}`;
  setStat('worklets', audio.ready || st.sampleRate ? wText : '-', !st.sampleRate ? '' : w.engine && w.music && w.limiter ? 'ok' : 'bad');
  setStat('bank', `${st.bankSounds}/${totalSfx}  ${st.bankRenderMs.toFixed(0)} ms  ${st.bankComplete ? 'complete' : audio.ready || starting ? 'rendering...' : unlockFailed ? 'aborted' : '-'}`, st.bankComplete ? 'ok' : '');
  setStat('errors', String(st.workletErrors), st.workletErrors > 0 ? 'bad' : 'ok');
  setStat('sfx', `${st.sfxPlayed} / ${st.sfxRejected} / ${st.spatialActive}`);
  setStat('rivals', `${st.rivalVoices} voiced`);
  setStat('cues', `${st.cuesPlayed} / ${st.cuesDropped} / ${st.cuesQueued}`);
  setStat('music', `${st.musicState} -> ${st.musicApplied}`, st.musicState !== st.musicApplied ? 'warn' : '');
  setStat('paused', st.paused ? 'PAUSED' : 'no', st.paused ? 'warn' : '');
  setStat('cost', `${(costN ? costSum / costN : 0).toFixed(2)} / ${costMax.toFixed(2)}`, costMax > 4 ? 'warn' : '');
  setStat('fps', `${fpsEma.toFixed(0)} fps`);
  costSum = 0; costN = 0; costMax = 0;
  // music buttons: requested state highlighted, applied (e.g. Overdrive-lifted) outlined in gold
  for (const m of MUSIC_STATES) {
    const b = musicBtns[m];
    if (!b) continue;
    b.classList.toggle('on', st.musicState === m);
    b.classList.toggle('applied', st.musicApplied === m && st.musicApplied !== st.musicState);
  }
}

// level meter (post-limiter analyser tap)
const meterCanvas = $<HTMLCanvasElement>('meter');
const mg = meterCanvas.getContext('2d')!;
const clipEl = $('clip');
const tbuf = new Float32Array(2048);
const meter = { peak: 0, rms: 0, peakHold: 0, peakMax: 0, rmsMax: 0, clips: 0, clipUntil: 0, frames: 0, silentFrames: 0 };
let meterGrad: CanvasGradient | null = null;
let fontSmall = '', fontBig = '', meterDpr = 1;
function sizeMeter(): void {
  const r = meterCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  meterCanvas.width = Math.max(10, Math.round(r.width * dpr));
  meterCanvas.height = Math.max(10, Math.round(r.height * dpr));
  const g = mg.createLinearGradient(0, 0, meterCanvas.width, 0);
  g.addColorStop(0, '#1f8f5a'); g.addColorStop(0.72, '#4fd18b'); g.addColorStop(0.86, '#d8c14a'); g.addColorStop(0.95, '#f29a3a'); g.addColorStop(1, '#ff4a5a');
  meterGrad = g;
  meterDpr = meterCanvas.height / 62;
  fontSmall = `${Math.round(9 * meterDpr)}px ui-monospace, monospace`;
  fontBig = `${Math.round(10 * meterDpr)}px ui-monospace, monospace`;
}
sizeMeter();
window.addEventListener('resize', sizeMeter);
clipEl.addEventListener('click', () => { meter.clips = 0; meter.peakMax = 0; meter.rmsMax = 0; clipEl.classList.remove('hot'); });
const DB_TICKS = [-60, -48, -36, -24, -12, -6, 0] as const;
const DB_LABELS: Record<number, string> = { [-60]: '-60', [-48]: '-48', [-36]: '-36', [-24]: '-24', [-12]: '-12', [-6]: '-6', 0: '0' };
const dbOf = (v: number): number => (v > 1e-6 ? 20 * Math.log10(v) : -120);
const dbX = (v: number, w: number): number => Math.max(0, Math.min(1, (dbOf(v) + 60) / 60)) * w;
let clipHot = false;

function updateMeter(dt: number): void {
  let pk = 0, sum = 0;
  if (analyser) {
    analyser.getFloatTimeDomainData(tbuf);
    for (let i = 0; i < tbuf.length; i++) { const v = tbuf[i]!; const a = v < 0 ? -v : v; if (a > pk) pk = a; sum += v * v; }
  }
  const rms = Math.sqrt(sum / tbuf.length);
  meter.frames++;
  if (analyser && pk < 1e-5) meter.silentFrames++; else meter.silentFrames = 0;
  meter.peak = pk;
  meter.rms += (rms - meter.rms) * (rms > meter.rms ? 0.6 : Math.min(1, dt * 5)); // fast attack, ~200 ms release
  meter.peakHold = pk >= meter.peakHold ? pk : Math.max(pk, meter.peakHold - dt * 0.9);
  if (pk > meter.peakMax) meter.peakMax = pk;
  if (meter.rms > meter.rmsMax) meter.rmsMax = meter.rms;
  if (pk > 0.97) { if (nowS > meter.clipUntil) meter.clips++; meter.clipUntil = nowS + 2; }
  const hot = nowS < meter.clipUntil;
  if (hot !== clipHot) { clipHot = hot; clipEl.classList.toggle('hot', hot); }

  const w = meterCanvas.width, ht = meterCanvas.height, dpr = meterDpr;
  mg.fillStyle = '#080b10'; mg.fillRect(0, 0, w, ht);
  // dB grid
  mg.strokeStyle = '#1e2835'; mg.lineWidth = 1; mg.fillStyle = '#566579'; mg.font = fontSmall;
  mg.beginPath();
  for (const db of DB_TICKS) {
    const x = Math.round(((db + 60) / 60) * (w - 1)) + 0.5;
    mg.moveTo(x, 0); mg.lineTo(x, ht - 12 * dpr);
    mg.fillText(DB_LABELS[db]!, Math.min(w - 16 * dpr, Math.max(1, x - 8 * dpr)), ht - 3 * dpr);
  }
  mg.stroke();
  const bh = 15 * dpr;
  if (meterGrad) mg.fillStyle = meterGrad;
  mg.fillRect(0, 7 * dpr, dbX(pk, w), bh); // peak bar
  mg.fillRect(0, 7 * dpr + bh + 5 * dpr, dbX(meter.rms, w), bh); // rms bar
  mg.fillStyle = '#ffffff';
  mg.fillRect(Math.min(w - 2, dbX(meter.peakHold, w)), 7 * dpr, 2 * dpr, bh); // peak hold
  mg.fillStyle = '#c9d5e6'; mg.font = fontBig;
  mg.fillText('PK', 3 * dpr, 7 * dpr + bh - 4 * dpr);
  mg.fillText('RMS', 3 * dpr, 7 * dpr + 2 * bh + 5 * dpr - 4 * dpr);
}
const meterPk = $('meterPk'), meterRms = $('meterRms'), meterClips = $('meterClips');
function updateMeterText(): void {
  if (!analyser) { meterPk.textContent = 'no analyser (press Start)'; return; }
  meterPk.textContent = `peak ${dbOf(meter.peakHold).toFixed(1)} dBFS`;
  meterRms.textContent = `rms ${dbOf(meter.rms).toFixed(1)}`;
  meterClips.textContent = `clips ${meter.clips}`;
}

// transport + mix
{
  const tr = $('transport');
  const pauseBtn = btn(tr, 'Pause', () => {
    const p = !audio.stats.paused;
    audio.setPaused(p);
    pauseBtn.textContent = p ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('hot', p);
    log('api', `setPaused(${p})`);
  }, 'pause');
  btn(tr, 'Stop scripts + idle', stopAll, 'stop-scripts', 'stop', 'Cancels every running script / ramp, clears scripted rivals, engine back to idle');

  const mixEl = $('mix');
  mixEl.appendChild(h('h3', '', 'Mix (setVolumes)'));
  const sliders: Record<string, { input: HTMLInputElement; out: HTMLOutputElement }> = {};
  for (const key of ['master', 'sfx', 'engine', 'music', 'announcer'] as const) {
    const wrap = h('label', 'ctl');
    wrap.appendChild(h('span', 'n', key));
    const input = h('input');
    input.type = 'range'; input.min = '0'; input.max = '1'; input.step = '0.01'; input.value = String(mix[key]);
    input.dataset['act'] = `mix:${key}`;
    const out = h('output', '', mix[key].toFixed(2));
    wrap.append(input, out);
    mixEl.appendChild(wrap);
    sliders[key] = { input, out };
    input.addEventListener('input', () => { mix[key] = input.valueAsNumber; out.textContent = mix[key].toFixed(2); audio.setVolumes(mix); });
  }
  const r = row(mixEl);
  btn(r, 'defaults', () => {
    Object.assign(mix, defaultMix);
    for (const key of ['master', 'sfx', 'engine', 'music', 'announcer'] as const) { sliders[key]!.input.value = String(mix[key]); sliders[key]!.out.textContent = mix[key].toFixed(2); }
    audio.setVolumes(mix);
    log('api', 'setVolumes(defaults from SettingsStore)');
  }, 'mix-defaults');
  r.appendChild(h('span', 'note', 'defaults come from SettingsStore'));
  audio.setVolumes(mix);
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 3. Player engine
// ════════════════════════════════════════════════════════════════════════════════════════════
{
  const c = card('Player engine', 'boat 0 voice + hull spray');
  const r0 = row(c);
  selCtl(r0, 'class', classOptions, S.cls, (v) => { S.cls = v; log('engine', `class ${v}`); }, 'sel:cls');
  boolCtl(r0, 'player engine on', 'playerOn', undefined, 'Off passes frame.player = null (silences the player engine + spray)');
  numCtl(c, 'rpm', 'rpm', 900, 9500, 10, 0);
  numCtl(c, 'throttle', 'throttle', 0, 1, 0.01);
  numCtl(c, 'speed01', 'speed01', 0, 1, 0.01);
  numCtl(c, 'steer', 'steer', -1, 1, 0.01);
  numCtl(c, 'immersion', 'immersion', 0, 1, 0.01);
  const r1 = row(c);
  boolCtl(r1, 'airborne', 'airborne');
  boolCtl(r1, 'overdrive', 'overdrive', (v) => { S.overdrive = !v; setOverdrive(v); }, 'Also emits overdrive:on/off like the game does');
  boolCtl(r1, 'in water', 'inWater', undefined, 'Off = immersion forced to 0 (hull out of the water, unloaded engine)');
  h3(c, 'Scripts');
  const r2 = row(c);
  btn(r2, 'Rev sweep', revSweep, 'rev-sweep', 'script', 'idle -> 9500 -> idle over 6 s (rpm + throttle)');
  btn(r2, 'Launch + land clean', () => launchLand(0), 'land-0', 'script');
  btn(r2, 'Launch + land heavy', () => launchLand(1), 'land-1', 'script');
  btn(r2, 'Launch + land nosedive', () => launchLand(2), 'land-2', 'script');
  btn(r2, 'Overdrive pulse', overdrivePulse, 'overdrive-pulse', 'script', 'overdrive:on, hold 2.5 s, overdrive:off');
  const r3 = row(c);
  btn(r3, 'Slam', () => emit('slam', 0, S.slamEnergy, P0), 'slam', '', 'emits a `slam` event for boat 0 (the router ignores energy < 0.12 and slams within 0.25 s of a landing)');
  btn(r3, 'Engine thump only', () => { audio.triggerSlam(S.slamEnergy); log('api', `triggerSlam(${fix(S.slamEnergy)})`); }, 'trigger-slam', '', 'audio.triggerSlam(energy): the splashdown thump on the player engine voice');
  numCtl(r3, 'slam energy', 'slamEnergy', 0, 1, 0.01);
  const r4 = row(c);
  btn(r4, 'Run demo lap', runDemo, 'demo', 'hot', '~32 s scripted lap: title, countdown, start, rings, pack, jump, pass-by, Overdrive, storm, tunnel, bridge, finish');
  btn(r4, 'Stop scripts + idle', stopAll, 'stop-scripts-2', 'stop');
  note(c, 'Launch / Overdrive scripts bump rpm, throttle and speed to cruising values if they are lower, then restore them. Rival events (boat 1) also kick rival #1\'s engine voice if it is present.');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 4. Rivals
// ════════════════════════════════════════════════════════════════════════════════════════════
const rvRows: { tr: HTMLTableRowElement; cls: HTMLSelectElement; rpm: HTMLInputElement; kind: HTMLElement; x: HTMLElement; z: HTMLElement; dist: HTMLElement; voiced: HTMLElement }[] = [];
let rivalSummary: HTMLElement;
{
  const c = card('Rivals', 'AudioVoiceFrame x11, engine voices the nearest 6');
  const r0 = row(c);
  selCtl(r0, 'class', classOptions, S.rivalCls, (v) => { S.rivalCls = v; }, 'sel:rivalCls');
  numCtl(c, 'rival rpm', 'rivalRpm', 900, 9500, 10, 0);
  const r1 = row(c);
  btn(r1, 'Add rival', addStaticRival, 'rival-add', '', 'Static rival (moving at the listener\'s speed) at a spread-out position');
  btn(r1, 'Rival pass-by (Doppler)', rivalPassBy, 'rival-passby', 'script', '80 m/s, 8 m to the side, ahead to behind over 6 s');
  btn(r1, 'Pack overtaking', packOvertaking, 'rival-pack', 'script', '6 rivals of mixed class overtake from behind');
  btn(r1, 'Clear', clearRivals, 'rival-clear', 'stop');
  rivalSummary = note(c, '');
  const t = h('table');
  const thead = h('thead');
  const hr = h('tr');
  for (const x of ['id', 'class', 'rpm', 'kind', 'x', 'z', 'dist', 'voiced', '']) hr.appendChild(h('th', '', x));
  thead.appendChild(hr);
  t.appendChild(thead);
  const tb = h('tbody');
  for (let i = 0; i < MAX_RIVALS; i++) {
    const tr = h('tr');
    tr.hidden = true;
    tr.appendChild(h('td', '', `#${i + 1}`));
    const cs = h('select');
    for (const k of CLASSES) { const o = h('option', '', k); o.value = k; cs.appendChild(o); }
    cs.addEventListener('change', () => { rivalFrames[i]!.cls = cs.value as BoatClass; });
    tr.appendChild(h('td')).appendChild(cs);
    const rp = h('input');
    rp.type = 'number'; rp.min = '0'; rp.max = '16000'; rp.step = '100';
    rp.addEventListener('input', () => { if (Number.isFinite(rp.valueAsNumber)) rivalFrames[i]!.rpm = rp.valueAsNumber; });
    tr.appendChild(h('td')).appendChild(rp);
    const kind = tr.appendChild(h('td'));
    const x = tr.appendChild(h('td'));
    const z = tr.appendChild(h('td'));
    const dist = tr.appendChild(h('td'));
    const voiced = tr.appendChild(h('td', 'voiced'));
    const rm = tr.appendChild(h('td'));
    btn(rm, 'x', () => removeRival(i), `rival-rm-${i + 1}`);
    tb.appendChild(tr);
    rvRows.push({ tr, cls: cs, rpm: rp, kind, x, z, dist, voiced });
  }
  t.appendChild(tb);
  const tw = h('div', 'tablewrap');
  tw.appendChild(t);
  c.appendChild(tw);
  note(c, 'The "voiced" column is a page-side prediction (nearest 6 by distance); the audio system does not expose which boat ids hold a voice, only the count (status panel: <b>rival voices</b>).');
}
const rvDist = new Float64Array(MAX_RIVALS);
function updateRivalTable(): void {
  const L = frame.listener;
  let active = 0;
  for (let i = 0; i < MAX_RIVALS; i++) {
    const r = rivalFrames[i]!;
    if (!r.active) { rvDist[i] = Infinity; continue; }
    active++;
    rvDist[i] = Math.hypot(r.x - L.x, r.y - L.y, r.z - L.z);
  }
  let predicted = 0;
  for (let i = 0; i < MAX_RIVALS; i++) {
    const r = rivalFrames[i]!, w = rvRows[i]!;
    if (w.tr.hidden === r.active) w.tr.hidden = !r.active;
    if (!r.active) continue;
    let rank = 0;
    for (let j = 0; j < MAX_RIVALS; j++) if (rvDist[j]! < rvDist[i]!) rank++;
    const voiced = rank < VOICED_RIVALS;
    if (voiced) predicted++;
    if (w.cls.value !== r.cls) w.cls.value = r.cls;
    if (document.activeElement !== w.rpm) w.rpm.value = String(Math.round(r.rpm));
    w.kind.textContent = rivalMeta[i]!.kind;
    w.x.textContent = r.x.toFixed(0);
    w.z.textContent = r.z.toFixed(0);
    w.dist.textContent = `${rvDist[i]!.toFixed(0)} m`;
    w.voiced.textContent = voiced ? 'yes' : 'no';
    w.voiced.className = voiced ? 'voiced yes' : 'voiced no';
  }
  const actual = audio.stats.rivalVoices;
  rivalSummary.innerHTML = `<b>${active}</b> active rivals, predicted voiced <b>${predicted}</b>, audio system reports <b>${actual}</b> voiced`
    + (audio.ready && actual !== predicted ? ' (differs briefly while voices fade in/out)' : '');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 5. Ambience
// ════════════════════════════════════════════════════════════════════════════════════════════
{
  const c = card('Ambience', 'rain, tunnel reverb + drips, waterfall, lightning');
  numCtl(c, 'rain', 'rain', 0, 1, 0.01);
  numCtl(c, 'inTunnel', 'inTunnel', 0, 1, 0.01);
  numCtl(c, 'waterfall', 'waterfall', 0, 1, 0.01);
  const r0 = row(c);
  btn(r0, 'Tunnel pass', tunnelPass, 'tunnel-pass', 'script', 'inTunnel ramps 0 -> 1 -> 0 over 6 s');
  btn(r0, 'Waterfall approach', waterfallApproach, 'waterfall-approach', 'script', 'proximity 0 -> 1 -> 0 over 10 s');
  selCtl(r0, 'waterfall source', [['float', 'floats 25 m ahead (default)'], ['world', 'world emitter 40 m left, 100 m ahead']] as const, 'float', (v) => {
    audio.setWaterfallEmitters(v === 'world' ? [{ x: -40, y: 2, z: -100 }] : null);
    log('api', v === 'world' ? 'setWaterfallEmitters([{-40,2,-100}])  (proximity then also rises with distance)' : 'setWaterfallEmitters(null)');
  }, 'sel:waterfall-emitter');
  const r1 = row(c);
  btn(r1, 'Lightning', () => emit('lightning', -1, S.lightning), 'lightning', 'hot', 'emits `lightning` with the intensity: > 0.6 = close thunder crack, else distant rumble; louder + sooner when intense');
  numCtl(r1, 'intensity', 'lightning', 0, 1, 0.01);
  note(c, 'Rain / tunnel / waterfall are AudioFrame fields. Lightning is an EventBus event (thunder is delayed by up to ~2.5 s when far).');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 6. Music
// ════════════════════════════════════════════════════════════════════════════════════════════
const musicBtns: Partial<Record<MusicState, HTMLButtonElement>> = {};
{
  const c = card('Music', 'reactive worklet score, 142 BPM');
  const r0 = row(c);
  for (const m of MUSIC_STATES) {
    musicBtns[m] = btn(r0, m, () => { audio.setMusic(m); log('api', `setMusic('${m}')`); updateStatus(); }, `music:${m}`);
  }
  const r1 = row(c);
  boolCtl(r1, 'auto Overdrive layering (frame.player.overdrive)', 'overdrive', (v) => { S.overdrive = !v; setOverdrive(v); });
  btn(r1, 'Overdrive pulse', overdrivePulse, 'overdrive-pulse-2', 'script');
  note(c, 'Blue = requested state. Gold outline = what the system applies right now: in <b>race</b>, Overdrive lifts the arrangement to <b>intense</b> for ~3.6 s after the last Overdrive frame. A <b>finallap</b> event while racing switches to <b>final</b> automatically. Changes land on the next bar line.');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 7. Announcer
// ════════════════════════════════════════════════════════════════════════════════════════════
{
  const c = card('Announcer', 'audio.announce(cue)');
  const g = row(c, 'grid');
  for (const cue of ANNOUNCER_CUES) btn(g, ANNOUNCER_TEXT[cue], () => announce(cue), `cue:${cue}`, '', cue);
  h3(c, 'Scripts');
  const r1 = row(c);
  btn(r1, 'Countdown 3-2-1-GO', countdown, 'countdown', 'script', 'EventBus countdown 3,2,1,0 one second apart (+ race:start at GO)');
  btn(r1, 'Spam test', spamTest, 'spam-test', 'script', '10 mixed cues in 1 s through announce(): shows the priority / anti-spam queue');
  const r2 = row(c);
  const hasSpeech = 'speechSynthesis' in window;
  const s = selCtl<AnnouncerMode>(r2, 'voice', [['synth', 'synth (formant broadcast chain)'], ['speech', hasSpeech ? 'browser speechSynthesis (opt-in)' : 'browser speechSynthesis (unavailable)']], audio.announcerMode, (v) => {
    audio.setAnnouncerMode(v);
    log('api', `setAnnouncerMode('${v}')  -> now '${audio.announcerMode}'`);
  }, 'sel:announcer-mode');
  (s.options[1] as HTMLOptionElement).disabled = !hasSpeech;
  note(c, 'Cue buttons call <code>announce()</code> directly (the game also fires cues from events: countdown, checkpoint, finish, overdrive:on, megaair, shortcut, aegis, finallap, superstart). Speech mode is not processed by the broadcast chain.');
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 8. UI sounds
// ════════════════════════════════════════════════════════════════════════════════════════════
{
  const c = card('UI sounds', 'audio.uiSound(kind) - survive pause, never 3D');
  const r = row(c, 'grid');
  for (const k of UI_SOUNDS) btn(r, k, () => { audio.uiSound(k); log('api', `uiSound('${k}')`); }, `ui:${k}`);
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 9. SFX bank
// ════════════════════════════════════════════════════════════════════════════════════════════
function playSfx(id: SfxId): boolean {
  const p = SFX_POSITIONS[S.sfxPos] as Pos3 | null;
  const ok = p ? audio.playSfxAt(id, p[0], p[1], p[2], S.sfxGain) : audio.playSfx(id, S.sfxGain, S.sfxRate);
  log('sfx', `${id}  ${S.sfxPos}  gain ${fix(S.sfxGain)}${p ? '' : ` rate ${fix(S.sfxRate)}`}${ok ? '' : '   -> NOT PLAYED (not started / not rendered yet / min-gap / voice limit)'}`);
  return ok;
}
{
  const c = card('SFX bank', `${totalSfx} catalog samples, played through playSfx / playSfxAt`, true);
  const r0 = row(c);
  selCtl<PosKey>(r0, 'position', (Object.keys(SFX_POSITIONS) as PosKey[]).map((k) => [k, k] as const), S.sfxPos, (v) => { S.sfxPos = v; }, 'sel:sfx-pos');
  numCtl(r0, 'gain', 'sfxGain', 0, 1.5, 0.01);
  numCtl(r0, 'rate (centre only)', 'sfxRate', 0.5, 2, 0.01);

  const isBed = (id: SfxId): boolean => id.startsWith('loop_') || id === 'ir_tunnel' || !!SFX_RECIPES[id]?.loop;
  const metaIds = Object.keys(SFX_META) as SfxId[];
  const missing = metaIds.filter((id) => !SFX_RECIPES[id]);
  const all = [...ALL_SFX_IDS, ...missing];
  const tonal = all.filter((id) => id in TONAL_SFX);
  const physical = all.filter((id) => !(id in TONAL_SFX));
  const seqTargets = { tonal: tonal.filter((id) => !isBed(id) && !!SFX_RECIPES[id]), physical: physical.filter((id) => !isBed(id) && !!SFX_RECIPES[id]) };

  const addGroup = (title: string, ids: SfxId[], seq: 'tonal' | 'physical'): void => {
    h3(c, `${title} (${ids.length})`);
    const g = row(c, 'grid');
    for (const id of ids) {
      const rec = SFX_RECIPES[id];
      const bed = isBed(id);
      const b = h('button', bed ? 'sfx bed' : rec ? 'sfx' : 'sfx nores');
      b.type = 'button';
      b.dataset['act'] = `sfx:${id}`;
      b.appendChild(document.createTextNode(id));
      if (rec) b.appendChild(h('i', '', `${rec.seconds.toFixed(rec.seconds < 1 ? 2 : 1)}s`));
      else b.appendChild(h('b', '', 'no recipe'));
      if (bed) b.appendChild(h('b', '', id === 'ir_tunnel' ? 'IR' : 'bed'));
      b.title = id === 'ir_tunnel'
        ? 'Reverb impulse response for the tunnel convolver, not a one-shot: playing it raw is just a decaying noise burst'
        : bed ? 'A loop used as a bed by the engine (driven by the Ambience sliders). This plays it once, not looped.' : rec ? id : 'In SFX_META but missing from SFX_RECIPES (recipe not landed yet?)';
      b.addEventListener('click', () => playSfx(id));
      g.appendChild(b);
    }
    const rs = row(c);
    btn(rs, `Audition all ${seq} in sequence`, () => {
      cancel('sfxseq');
      let t = 0;
      for (const id of seqTargets[seq]) {
        after(t, () => playSfx(id), 'sfxseq');
        t += Math.max(0.4, SFX_RECIPES[id]!.seconds) + 0.3;
      }
      log('script', `auditioning ${seqTargets[seq].length} ${seq} sounds in sequence (~${Math.round(t)} s), position: ${S.sfxPos}`);
    }, `sfx-seq-${seq}`, 'script', 'Plays each non-bed sound one after another at the chosen position');
    btn(rs, 'Stop sequence', () => { cancel('sfxseq'); log('script', 'sfx sequence cancelled'); }, `sfx-seq-stop-${seq}`, 'stop');
  };
  addGroup('Tonal / electronic', tonal, 'tonal');
  addGroup('Physical / noise-based', physical, 'physical');
  note(c, '<b>Dashed</b> = beds (<code>loop_*</code>, <code>ir_tunnel</code>): the engine plays these continuously from the Ambience sliders / tunnel reverb. The buttons here play the raw sample once. '
    + 'Per-id voice limits and minimum re-trigger gaps from <code>SFX_META</code> apply, so mashing a button is rejected sometimes (the log says so; status panel counts it).'
    + (missing.length ? ` <b style="color:var(--warn)">${missing.length} id(s) have no recipe yet</b> (amber).` : ''));
}

// ════════════════════════════════════════════════════════════════════════════════════════════
// 10. Events
// ════════════════════════════════════════════════════════════════════════════════════════════
{
  const c = card('EventBus events', 'player = boat 0, rival = boat 1 at 25 m right / 35 m ahead', true);
  const group = (title: string, items: readonly (readonly [string, () => void])[]): void => {
    h3(c, title);
    const g = row(c, 'grid');
    for (const [label, fn] of items) btn(g, label, fn, `ev:${slug(label)}`, label.includes('(script)') ? 'script' : '');
  };
  const e = emit;
  const RV = RIVAL_POS;
  group('Flight and landing', [
    ['slam 0.9', () => e('slam', 0, 0.9, P0)],
    ['slam 0.35', () => e('slam', 0, 0.35, P0)],
    ['slam rival', () => e('slam', 1, 0.8, RV)],
    ['launch', () => e('launch', 0, 9, P0)],
    ['launch rival', () => e('launch', 1, 9, RV)],
    ['land clean', () => e('land', 0, 0, P0, 1.2)],
    ['land heavy', () => e('land', 0, 1, P0, 1.8)],
    ['land nosedive', () => e('land', 0, 2, P0, 2.4)],
    ['land heavy rival', () => e('land', 1, 1, RV, 1.8)],
    ['wakejump', () => e('wakejump', 0, 0, P0)],
    ['wakejump rival', () => e('wakejump', 1, 0, RV)],
    ['megaair 38 m', () => e('megaair', 0, 38)],
  ]);
  group('Overdrive and vaults', [
    ['overdrive:on', () => e('overdrive:on', 0)],
    ['overdrive:off', () => e('overdrive:off', 0)],
    ['vault low hop', () => e('vault', 0, 0, P0)],
    ['vault apex', () => e('vault', 0, 1, P0)],
    ['vault dive', () => e('vault', 0, 2, P0)],
    ['vault double', () => e('vault', 0, 3, P0)],
    ['vault emergency', () => e('vault', 0, 4, P0)],
    ['vault apex rival', () => e('vault', 1, 1, RV)],
  ]);
  group('Pickups, rings, callouts', [
    ['pickup blue', () => e('pickup', 0, 0, P0, 0, 1)],
    ['pickup crimson', () => e('pickup', 0, 1, P0, 0, 2)],
    ['pickup gold', () => e('pickup', 0, 2, P0, 0, 3)],
    ['pickup blue rival (silent)', () => e('pickup', 1, 0, RV, 0, 4)],
    ['ring combo 1', () => e('ring:pass', 0, 1, P0, 0, 1)],
    ['ring combo 4', () => e('ring:pass', 0, 4, P0, 0, 4)],
    ['ring combo 8', () => e('ring:pass', 0, 8, P0, 0, 8)],
    ['ring combo 12', () => e('ring:pass', 0, 12, P0, 0, 12)],
    ['ring staircase 1-12 (script)', ringStaircase],
    ['ring miss', () => e('ring:miss', 0, 0, null, 0, 5)],
    ['callout cyan', () => e('callout', -1, 0, null, 0, -1, 'SLIPSTREAM')],
    ['callout gold', () => e('callout', -1, 1, null, 0, -1, 'GOLD RING')],
    ['callout crimson', () => e('callout', -1, 2, null, 0, -1, 'OVERHEAT')],
    ['callout white', () => e('callout', -1, 3, null, 0, -1, 'CLEAN LANDING')],
  ]);
  group('Collisions and destruction', [
    ['wall scrape 0.15', () => e('collide:wall', 0, 0.15, P0)],
    ['wall soft 0.45', () => e('collide:wall', 0, 0.45, P0)],
    ['wall hard 0.9', () => e('collide:wall', 0, 0.9, P0)],
    ['wall hard rival', () => e('collide:wall', 1, 0.9, RV)],
    ['boat 0.35', () => e('collide:boat', 0, 0.35, P0, 0, 1)],
    ['boat 0.9', () => e('collide:boat', 0, 0.9, P0, 0, 1)],
    ['boat rival vs rival', () => e('collide:boat', 1, 0.8, RV, 0, 2)],
    ['aegis smash (player rams)', () => e('aegis', 0, 0.9, P0, 0, 3)],
    ['aegis (rival rams player)', () => e('aegis', 3, 0.8, { x: 6, y: 0, z: -8 }, 0, 0)],
    ['aegis rival vs rival', () => e('aegis', 3, 0.8, RV, 0, 4)],
    ['break wood', () => e('break', 0, 0, P0, 0, 1)],
    ['break clean shatter', () => e('break', 0, 1, P0, 0, 1)],
    ['break rival', () => e('break', 1, 1, RV, 0, 2)],
    ['explode small', () => e('explode', 1, 6, { x: 15, y: 0, z: -60 }, 0, 1)],
    ['explode big', () => e('explode', 1, 14, { x: 0, y: 0, z: -120 }, 0, 2)],
    ['explode big 350 m', () => e('explode', 1, 14, { x: 0, y: 0, z: -350 }, 0, 3)],
    ['splash 5 m', () => e('splash', -1, 5, { x: 20, y: 0, z: -40 })],
    ['splash 14 m', () => e('splash', -1, 14, { x: -30, y: 0, z: -90 })],
    ['splash 14 m far', () => e('splash', -1, 14, { x: 0, y: 0, z: -300 })],
  ]);
  group('World and hazards', [
    ['bridge: triggered', () => e('catastrophe', -1, 0, FAR_POS, 0, 0, 'Bridge')],
    ['bridge: impact', () => e('catastrophe', -1, 1, FAR_POS, 0, 0, 'Bridge')],
    ['bridge sequence (script)', () => catastrophe('Bridge')],
    ['barge: triggered', () => e('catastrophe', -1, 0, FAR_POS, 0, 1, 'Barge')],
    ['barge: impact', () => e('catastrophe', -1, 1, FAR_POS, 0, 1, 'Barge')],
    ['barge sequence (script)', () => catastrophe('Barge')],
    ['gate opened', () => e('gate', -1, 1, GATE_POS, 0, 0)],
    ['gate closed', () => e('gate', -1, 0, GATE_POS, 0, 0)],
    ['lightning 0.25', () => e('lightning', -1, 0.25)],
    ['lightning 0.6', () => e('lightning', -1, 0.6)],
    ['lightning 0.95', () => e('lightning', -1, 0.95)],
  ]);
  group('Race flow', [
    ['countdown 3', () => e('countdown', -1, 3)],
    ['countdown 2', () => e('countdown', -1, 2)],
    ['countdown 1', () => e('countdown', -1, 1)],
    ['countdown GO', () => e('countdown', -1, 0)],
    ['countdown 3-2-1-GO (script)', countdown],
    ['race:start', () => e('race:start')],
    ['superstart none', () => e('superstart', 0, 0, P0)],
    ['superstart good', () => e('superstart', 0, 1, P0, 2)],
    ['superstart super', () => e('superstart', 0, 2, P0, 4)],
    ['checkpoint', () => e('checkpoint', 0, 12, P0, 0, 1, 'CHECKPOINT 1')],
    ['checkpoint rival (silent)', () => e('checkpoint', 1, 12, RV, 0, 1, 'CHECKPOINT 1')],
    ['lap 2', () => e('lap', 0, 2, P0, 74.2)],
    ['finallap', () => e('finallap', 0)],
    ['finish 1st', () => e('finish', 0, 1, P0, 183.4)],
    ['finish 4th', () => e('finish', 0, 4, P0, 191.9)],
    ['finish rival (silent)', () => e('finish', 3, 1, RV, 180.2)],
    ['shortcut', () => e('shortcut', 0, 0, P0, 0, 0, 'Spillway')],
    ['timeout', () => e('timeout', 0)],
    ['reset', () => e('reset', 0, 0, P0)],
    ['race:over completed', () => e('race:over', -1, 0)],
    ['race:over failed', () => e('race:over', -1, 1)],
  ]);
  note(c, 'Rival variants use boat 1 (spatial, culled by distance; some events are intentionally silent for rivals, e.g. pickups / checkpoints / laps). Events are ignored while paused or before Start.');
}
function h3(parent: HTMLElement, text: string): void { parent.appendChild(h('h3', '', text)); }

// ════════════════════════════════════════════════════════════════════════════════════════════
// frame fill + main loop
// ════════════════════════════════════════════════════════════════════════════════════════════

function fillFrame(dt: number): void {
  const p = player;
  p.cls = S.cls; p.rpm = S.rpm; p.throttle = S.throttle; p.speed01 = S.speed01; p.steer = S.steer;
  p.airborne = S.airborne; p.overdrive = S.overdrive;
  p.immersion = S.inWater && !S.airborne ? S.immersion : 0;
  p.vz = -S.speed01 * MAX_SPEED_MS;
  frame.player = S.playerOn ? p : null;
  frame.rain = S.rain; frame.inTunnel = S.inTunnel; frame.waterfall = S.waterfall;
  for (let i = 0; i < MAX_RIVALS; i++) {
    const r = rivalFrames[i]!;
    if (!r.active) continue;
    r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
    const m = rivalMeta[i]!;
    m.age += dt;
    if (m.age >= m.life) r.active = false;
  }
}

let last = performance.now();
let statusAcc = 0, uiAcc = 0, textAcc = 0;
function loop(ts: number): void {
  requestAnimationFrame(loop);
  const raw = (ts - last) / 1000;
  last = ts;
  const dt = raw > 0.1 ? 0.1 : raw < 0.0005 ? 0.0005 : raw;
  nowS += dt;
  fpsEma += (1 / dt - fpsEma) * 0.05;

  runScripts();
  fillFrame(dt);
  const t0 = performance.now();
  audio.update(dt, frame);
  const cost = performance.now() - t0;
  costSum += cost; costN++; if (cost > costMax) costMax = cost;
  updateMeter(dt);

  statusAcc += dt; uiAcc += dt; textAcc += dt;
  if (textAcc > 0.1) { textAcc = 0; updateMeterText(); for (let i = 0; i < syncers.length; i++) syncers[i]!(); }
  if (uiAcc > 0.25) { uiAcc = 0; updateStatus(); updateRivalTable(); }
  if (logDirty && statusAcc > 0.2) {
    statusAcc = 0; logDirty = false;
    $('log').textContent = logLines.join('\n');
  }
}
requestAnimationFrame(loop);

$('clearLog').addEventListener('click', () => { logLines.length = 0; logDirty = true; });

// shortcuts: space = stop scripts, R = rev sweep, O = Overdrive pulse, L = lightning, 1-6 = music states
window.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement | null;
  if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || (t && (t.tagName === 'SELECT' || t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'number'))) return;
  const k = ev.key.toLowerCase();
  if (k === ' ' && t && t.tagName !== 'BUTTON') { ev.preventDefault(); stopAll(); }
  else if (k === 'r') revSweep();
  else if (k === 'o') overdrivePulse();
  else if (k === 'l') emit('lightning', -1, S.lightning);
  else if (k >= '1' && k <= '6') { const m = MUSIC_STATES[Number(k) - 1]!; audio.setMusic(m); log('api', `setMusic('${m}')`); }
});

// debug handles
declare global {
  interface Window {
    __ready?: boolean;
    __audio?: typeof audio;
    __bus?: EventBus;
    __page?: { S: typeof S; frame: AudioFrame; stopAll: () => void; runDemo: () => void; log: string[] };
    __meter?: typeof meter;
  }
}
window.__audio = audio;
window.__bus = bus;
window.__meter = meter;
window.__page = { S, frame, stopAll, runDemo, log: logLines };
updateStatus();
updateRivalTable();
log('page', `ready: ${totalSfx} sfx ids, ${ANNOUNCER_CUES.length} announcer cues; press Start audio`);
window.__ready = true;
