import type { SfxId } from './sfx/types';
import { SFX_META } from './sfx/meta';
import { varies } from './sfx/catalog';
import { Rng } from './dsp';
import { dopplerRatio } from './spatial';

const MAX_SLOTS = 10;
const SFX_IDS = Object.keys(SFX_META) as SfxId[];

interface Slot {
  panner: PannerNode;
  src: AudioBufferSourceNode | null;
  gain: GainNode | null;
  id: number;
  startAt: number;
  endAt: number;
  rate: number;
  dop: number;
  x: number; y: number; z: number;
  doppler: boolean;
}

/**
 * Plays one-shot samples: centred (player / UI) or through one of ten pooled HRTF panners (world and
 * rival events), with per-id voice limits, re-trigger gaps and live Doppler for long spatial sounds.
 * Creates a BufferSource + Gain per trigger (events, never per frame); panners are pooled.
 */
export class SfxPlayer {
  private readonly idx = new Map<SfxId, number>();
  private readonly count = new Uint8Array(SFX_IDS.length);
  private readonly last = new Float64Array(SFX_IDS.length).fill(-1e9);
  private readonly slots: Slot[] = [];
  private readonly rng: Rng;
  /** triggers accepted / rejected (limits, missing buffer): for the audition page and tests */
  played = 0;
  rejected = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly sfxOut: AudioNode,
    private readonly uiOut: AudioNode,
    private readonly buffers: Map<SfxId, AudioBuffer>,
    private readonly trims: Map<SfxId, number>,
    seed = 3,
  ) {
    this.rng = new Rng(seed);
    SFX_IDS.forEach((id, i) => this.idx.set(id, i));
    for (let i = 0; i < MAX_SLOTS; i++) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 8;
      panner.maxDistance = 10000;
      panner.rolloffFactor = 1.1;
      panner.connect(sfxOut);
      this.slots.push({ panner, src: null, gain: null, id: -1, startAt: 0, endAt: 0, rate: 1, dop: 1, x: 0, y: 0, z: 0, doppler: false });
    }
  }

  play(id: SfxId, gain: number, rate: number, spatial: boolean, x: number, y: number, z: number, delay: number): boolean {
    const i = this.idx.get(id);
    const buf = this.buffers.get(id);
    if (i === undefined || !buf) { this.rejected++; return false; }
    const meta = SFX_META[id];
    // sanitise: AudioParam writes throw on NaN/Infinity, and a bad event payload must never reach them
    if (!(gain - gain === 0)) gain = 1;
    if (!(rate - rate === 0) || rate <= 0) rate = 1;
    if (!(delay - delay === 0)) delay = 0;
    if (spatial && !(x + y + z - (x + y + z) === 0)) spatial = false;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this.last[i]! < meta.minGap || this.count[i]! >= meta.voices) { this.rejected++; return false; }

    let r = rate;
    if (varies(id)) r *= 1 + (this.rng.next() - 0.5) * 0.06;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = r;
    const g = ctx.createGain();
    g.gain.value = meta.gain * (this.trims.get(id) ?? 1) * gain;
    src.connect(g);
    const when = now + (delay > 0 ? delay : 0);
    let slot: Slot | null = null;
    if (spatial) {
      slot = this.acquire(now);
      slot.panner.refDistance = meta.ref;
      slot.panner.positionX.value = x; slot.panner.positionY.value = y; slot.panner.positionZ.value = z;
      g.connect(slot.panner);
      slot.src = src; slot.gain = g; slot.id = i; slot.startAt = when; slot.endAt = when + buf.duration / r;
      slot.rate = r; slot.dop = 1; slot.x = x; slot.y = y; slot.z = z; slot.doppler = buf.duration > 0.8;
    } else {
      g.connect(meta.bus === 'ui' ? this.uiOut : this.sfxOut);
    }
    this.count[i]!++;
    this.last[i] = now;
    this.played++;
    src.onended = () => {
      this.count[i]! = Math.max(0, this.count[i]! - 1);
      try { src.disconnect(); g.disconnect(); } catch { /* gone */ }
      if (slot && slot.src === src) { slot.src = null; slot.gain = null; }
    };
    src.start(when);
    return true;
  }

  private acquire(now: number): Slot {
    let best = this.slots[0]!;
    for (const s of this.slots) {
      if (s.src === null) return s;
      if (s.endAt < best.endAt) best = s;
    }
    // all busy: steal the one that ends first, fading it out quickly
    const old = best;
    if (old.gain) { old.gain.gain.cancelScheduledValues(now); old.gain.gain.setTargetAtTime(0, now, 0.01); }
    try { old.src?.stop(now + 0.06); } catch { /* already stopped */ }
    old.src = null; old.gain = null;
    return old;
  }

  /** Per frame: live Doppler for long spatial sounds (listener motion past static emitters). */
  update(dt: number, now: number, lx: number, ly: number, lz: number, lvx: number, lvy: number, lvz: number): void {
    const k = 1 - Math.exp(-dt / 0.08);
    for (let s = 0; s < this.slots.length; s++) {
      const sl = this.slots[s]!;
      if (!sl.src || !sl.doppler || now < sl.startAt) continue;
      const t = dopplerRatio(lx, ly, lz, lvx, lvy, lvz, sl.x, sl.y, sl.z, 0, 0, 0);
      sl.dop += (t - sl.dop) * k;
      sl.src.playbackRate.value = sl.rate * sl.dop;
    }
  }

  get activeSpatial(): number {
    let n = 0;
    for (const s of this.slots) if (s.src) n++;
    return n;
  }

  /** Fade out everything that is playing (used by pause / dispose). */
  stopAll(): void {
    const now = this.ctx.currentTime;
    for (const s of this.slots) {
      if (s.gain) { s.gain.gain.cancelScheduledValues(now); s.gain.gain.setTargetAtTime(0, now, 0.01); }
      try { s.src?.stop(now + 0.05); } catch { /* ok */ }
    }
  }

  dispose(): void {
    this.stopAll();
    for (const s of this.slots) { try { s.panner.disconnect(); } catch { /* gone */ } }
  }
}
