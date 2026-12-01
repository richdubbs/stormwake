import type { AudioFrame, AudioVoiceFrame, BoatClass } from '../core/types';
import { ENGINE_CLASS_CODE, ENGINE_PARAMS, ENGINE_PROCESSOR, SPRAY_PARAMS, SPRAY_PROCESSOR } from './protocol';
import { airAbsorptionHz, dopplerRatio, selectNearest } from './spatial';

// param indices (order of ENGINE_PARAMS; asserted in tests)
const P_RPM = 0, P_THROTTLE = 1, P_SPEED = 2, P_LOAD = 3, P_UNLOAD = 4, P_BOOST = 5, P_CLS = 6, P_DOPPLER = 7,
  P_GAIN = 8, P_SLAMSEQ = 9, P_SLAMENERGY = 10;
const EPS = [6, 0.01, 0.005, 0.01, 0.01, 0.5, 0.5, 0.0015, 0.005, 0.5, 0.004];

/** NaN-safe: NaN -> a, +-Infinity -> the bound. */
const clamp = (x: number, a: number, b: number): number => (x >= a ? (x <= b ? x : b) : a);
const smooth01 = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const MAX_RIVAL_VOICES = 6;
/** Hull spray/carve bed level (sw-spray `gain`). Measured: at 1.0 the beds out-shouted the engine at speed. Tune by ear. */
const SPRAY_LEVEL = 0.5;
const MAX_SPEED_MS = 110; // ~214 kt: speed01 for rivals

/** One engine voice: an AudioWorkletNode with cached AudioParams that are only written when they change. */
export class EngineVoice {
  readonly node: AudioNode;
  private readonly params: AudioParam[] | null;
  private readonly last = new Float32Array(ENGINE_PARAMS.length).fill(-1e9);
  private slamSeq = 0;
  // fallback synth (no AudioWorklet)
  private osc: OscillatorNode | null = null;
  private fbGain: GainNode | null = null;
  private fbFilter: BiquadFilterNode | null = null;
  /** boat id currently voiced (-1 free) and fade state for rival voices */
  boat = -1;
  state: 0 | 1 | 2 = 0; // 0 free, 1 active, 2 fading out
  readyAt = 0;
  dist = 0;

  constructor(ctx: BaseAudioContext, seed: number, useWorklet: boolean, watch?: (name: string, node: AudioNode) => void) {
    if (useWorklet) {
      const n = new AudioWorkletNode(ctx, ENGINE_PROCESSOR, {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { seed },
      });
      this.node = n;
      watch?.('engine', n);
      this.params = ENGINE_PARAMS.map((p) => n.parameters.get(p.name)!);
    } else {
      this.params = null;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 60;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 2;
      const g = ctx.createGain();
      g.gain.value = 0;
      osc.connect(f); f.connect(g);
      osc.start();
      this.osc = osc; this.fbFilter = f; this.fbGain = g;
      this.node = g;
    }
    this.set(P_GAIN, 0);
  }

  set(i: number, v: number): void {
    if (!(v - v === 0)) return; // never hand NaN/Infinity to an AudioParam (it throws)
    if (Math.abs(v - this.last[i]!) <= EPS[i]!) return;
    this.last[i] = v;
    if (this.params) { this.params[i]!.value = v; return; }
    // reduced fallback voice: rpm, throttle, boost, doppler and gain only
    if (i === P_RPM || i === P_DOPPLER || i === P_CLS) {
      const rpm = this.last[P_RPM]! < 0 ? 900 : this.last[P_RPM]!;
      const d = this.last[P_DOPPLER]! < 0 ? 1 : this.last[P_DOPPLER]!;
      const cyl = this.last[P_CLS]! >= 1 ? 6 : 4;
      this.osc!.frequency.value = Math.max(20, (rpm / 60) * cyl * d);
    } else if (i === P_GAIN || i === P_THROTTLE) {
      const g = this.last[P_GAIN]! < 0 ? 0 : this.last[P_GAIN]!;
      const th = this.last[P_THROTTLE]! < 0 ? 0 : this.last[P_THROTTLE]!;
      this.fbGain!.gain.value = g * (0.12 + 0.18 * th);
      this.fbFilter!.frequency.value = 500 + 1500 * th;
    }
  }

  slam(energy: number): void {
    this.set(P_SLAMENERGY, energy);
    this.slamSeq = (this.slamSeq + 1) % 1000000;
    this.last[P_SLAMSEQ] = this.slamSeq;
    if (this.params) this.params[P_SLAMSEQ]!.value = this.slamSeq;
    else if (this.fbGain) { /* fallback: no slam voice */ }
  }

  /** Drive from a voice frame. `unloaded`/`load` come from the caller (player uses immersion). */
  drive(v: AudioVoiceFrame, speed01: number, load: number, unload: number, doppler: number, gain: number): void {
    this.set(P_RPM, v.rpm);
    this.set(P_THROTTLE, clamp(v.throttle, 0, 1));
    this.set(P_SPEED, clamp(speed01, 0, 1));
    this.set(P_LOAD, load);
    this.set(P_UNLOAD, unload);
    this.set(P_BOOST, v.overdrive ? 1 : 0);
    this.set(P_CLS, ENGINE_CLASS_CODE[v.cls as BoatClass] ?? 0);
    this.set(P_DOPPLER, doppler);
    this.set(P_GAIN, gain);
  }

  dispose(): void {
    try { this.osc?.stop(); } catch { /* not started */ }
    try { this.node.disconnect(); } catch { /* gone */ }
  }
}

interface RivalSlot {
  voice: EngineVoice;
  panner: PannerNode;
  lp: BiquadFilterNode;
  dop: number; // smoothed doppler
}

/** Player voice (centred) + up to six HRTF-spatialised rival voices with real Doppler. */
export class EngineVoicePool {
  readonly player: EngineVoice;
  private readonly rivals: RivalSlot[] = [];
  private readonly ids = new Int32Array(16);
  private readonly d2 = new Float32Array(16);
  private readonly src = new Int32Array(16); // index into frame.rivals
  private readonly chosen = new Uint8Array(16);
  private readonly scratch = new Float32Array(16);
  private readonly current = new Int32Array(MAX_RIVAL_VOICES).fill(-1);
  private readonly spray: AudioWorkletNode | null = null;
  private readonly sprayParams: AudioParam[] | null = null;
  private readonly sprayLast = new Float32Array(SPRAY_PARAMS.length).fill(-1e9);
  /** number of rival voices that currently carry a boat (for tests / stats) */
  activeRivals = 0;
  /** boat id carried by each rival voice (-1 = free); what the audio actually voices, for tests / the audition page */
  readonly voicedIds = new Int32Array(MAX_RIVAL_VOICES).fill(-1);
  private clock = 0;
  private lastSlam = -10;
  private wasAir = false;
  private airStart = 0;
  private edgeAt = 0;
  private edgeAir = 0;
  readonly usingWorklet: boolean;

  constructor(
    ctx: BaseAudioContext, engineOut: AudioNode, sprayOut: AudioNode, useWorklet: boolean, seed = 1,
    watch?: (name: string, node: AudioNode) => void,
  ) {
    this.usingWorklet = useWorklet;
    this.player = new EngineVoice(ctx, seed, useWorklet, watch);
    this.player.node.connect(engineOut);
    if (useWorklet) {
      const s = new AudioWorkletNode(ctx, SPRAY_PROCESSOR, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { seed: seed + 100 } });
      watch?.('spray', s);
      s.connect(sprayOut);
      this.spray = s;
      this.sprayParams = SPRAY_PARAMS.map((p) => s.parameters.get(p.name)!);
    }
    for (let i = 0; i < MAX_RIVAL_VOICES; i++) {
      const voice = new EngineVoice(ctx, seed + 1 + i, useWorklet, watch);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.5;
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 7;
      panner.maxDistance = 10000;
      panner.rolloffFactor = 1.15;
      voice.node.connect(lp);
      lp.connect(panner);
      panner.connect(engineOut);
      this.rivals.push({ voice, panner, lp, dop: 1 });
    }
  }

  private setSpray(i: number, v: number, eps: number): void {
    if (!this.sprayParams || !(v - v === 0)) return;
    if (Math.abs(v - this.sprayLast[i]!) <= eps) return;
    this.sprayLast[i] = v;
    this.sprayParams[i]!.value = v;
  }

  slam(boat: number, energy: number): void {
    if (boat === 0) { this.lastSlam = this.clock; this.player.slam(energy); return; }
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i]!;
      if (r.voice.state === 1 && r.voice.boat === boat) { r.voice.slam(energy); return; }
    }
  }

  /** Every engine and the spray bed go quiet now (the scene is gone). The next update() voices what it is given. */
  silence(): void {
    this.player.set(P_GAIN, 0);
    this.setSpray(4, 0, 0.01);
    this.wasAir = false; this.edgeAt = 0; // a boat that was airborne must not "land" on the next course
    for (let v = 0; v < MAX_RIVAL_VOICES; v++) {
      const vo = this.rivals[v]!.voice;
      // fade first, free on a later update (as when a boat drops out of range): the panner must not jump while audible
      if (vo.state === 1) { vo.state = 2; vo.readyAt = this.clock + 0.07; }
      vo.set(P_GAIN, 0);
      this.voicedIds[v] = -1;
    }
    this.activeRivals = 0;
  }

  /** Called every frame. Zero allocation. */
  update(dt: number, now: number, frame: AudioFrame): void {
    const L = frame.listener;
    const p = frame.player;
    this.clock = now;

    // ── player engine + hull spray bed ──
    if (p && p.active) {
      const unload = p.airborne ? 1 : smooth01(0.35, 0.08, p.immersion);
      this.player.drive(p, p.speed01, clamp(p.immersion, 0, 1), unload, 1, 1);
      this.setSpray(0, clamp(p.speed01, 0, 1), 0.004);
      this.setSpray(1, clamp(p.steer, -1, 1), 0.01);
      this.setSpray(2, clamp(p.immersion, 0, 1), 0.01);
      this.setSpray(3, p.airborne ? 1 : 0, 0.5);
      this.setSpray(4, SPRAY_LEVEL, 0.01);
      // Splashdown fallback: if the sim never emitted land/slam for this landing, thump anyway ~80 ms after the edge.
      const air = p.airborne;
      if (air && !this.wasAir) this.airStart = now;
      if (!air && this.wasAir) { this.edgeAt = now; this.edgeAir = now - this.airStart; }
      this.wasAir = air;
      if (this.edgeAt > 0 && now - this.edgeAt >= 0.08) {
        if (this.lastSlam < this.edgeAt - 0.05 && this.edgeAir > 0.25) this.slam(0, clamp(0.2 + 0.2 * this.edgeAir, 0.2, 0.6));
        this.edgeAt = 0;
      }
    } else {
      this.wasAir = false; this.edgeAt = 0;
      this.player.set(P_GAIN, 0);
      this.setSpray(4, 0, 0.01);
    }

    // ── choose the nearest 6 active rivals (hysteresis so the 6th/7th boat do not flap) ──
    const rv = frame.rivals;
    let n = 0;
    for (let i = 0; i < rv.length && n < 16; i++) {
      const r = rv[i]!;
      if (!r.active) continue;
      const dx = r.x - L.x, dy = r.y - L.y, dz = r.z - L.z;
      const dd = dx * dx + dy * dy + dz * dz;
      if (!(dd - dd === 0)) continue; // non-finite position: ignore this rival
      this.ids[n] = r.id; this.d2[n] = dx * dx + dy * dy + dz * dz; this.src[n] = i; n++;
    }
    selectNearest(this.ids, this.d2, n, this.current, MAX_RIVAL_VOICES, 0.85, this.chosen, this.scratch);

    // release voices whose boat is gone or no longer chosen (fade out first, then free)
    for (let v = 0; v < MAX_RIVAL_VOICES; v++) {
      const slot = this.rivals[v]!;
      const vo = slot.voice;
      if (vo.state === 1) {
        let keep = false;
        for (let i = 0; i < n; i++) if (this.ids[i] === vo.boat && this.chosen[i]) { keep = true; break; }
        if (!keep) { vo.state = 2; vo.readyAt = now + 0.07; vo.set(P_GAIN, 0); }
      }
      if (vo.state === 2 && now >= vo.readyAt) { vo.state = 0; vo.boat = -1; this.current[v] = -1; }
    }
    // hand free voices to chosen boats that do not have one
    for (let i = 0; i < n; i++) {
      if (!this.chosen[i]) continue;
      let has = false;
      for (let v = 0; v < MAX_RIVAL_VOICES; v++) if (this.rivals[v]!.voice.boat === this.ids[i] && this.rivals[v]!.voice.state !== 0) { has = true; break; }
      if (has) continue;
      for (let v = 0; v < MAX_RIVAL_VOICES; v++) {
        const vo = this.rivals[v]!.voice;
        if (vo.state === 0) { vo.state = 1; vo.boat = this.ids[i]!; this.current[v] = vo.boat; this.rivals[v]!.dop = 1; break; }
      }
    }

    // ── drive the assigned voices ──
    let active = 0;
    const k = 1 - Math.exp(-dt / 0.06);
    for (let v = 0; v < MAX_RIVAL_VOICES; v++) {
      const slot = this.rivals[v]!;
      const vo = slot.voice;
      if (vo.state !== 1) continue;
      let r: AudioVoiceFrame | null = null;
      for (let i = 0; i < n; i++) if (this.ids[i] === vo.boat) { r = rv[this.src[i]!]!; break; }
      if (!r) continue;
      active++;
      const dx = r.x - L.x, dy = r.y - L.y, dz = r.z - L.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const target = dopplerRatio(L.x, L.y, L.z, L.vx, L.vy, L.vz, r.x, r.y, r.z, r.vx, r.vy, r.vz);
      slot.dop += (target - slot.dop) * k;
      if (!(slot.dop - slot.dop === 0)) slot.dop = 1;
      const sp = Math.sqrt(r.vx * r.vx + r.vz * r.vz) / MAX_SPEED_MS;
      const unload = r.airborne ? 1 : 0;
      vo.drive(r, sp, r.airborne ? 0.2 : 1, unload, slot.dop, 1);
      slot.panner.positionX.value = r.x;
      slot.panner.positionY.value = r.y;
      slot.panner.positionZ.value = r.z;
      slot.lp.frequency.value = airAbsorptionHz(dist);
      vo.dist = dist;
    }
    this.activeRivals = active;
    for (let v = 0; v < MAX_RIVAL_VOICES; v++) { const vo = this.rivals[v]!.voice; this.voicedIds[v] = vo.state === 1 ? vo.boat : -1; }
  }

  dispose(): void {
    this.player.dispose();
    for (const r of this.rivals) { r.voice.dispose(); try { r.lp.disconnect(); r.panner.disconnect(); } catch { /* gone */ } }
    try { this.spray?.disconnect(); } catch { /* gone */ }
  }
}
