import type { AudioFrame } from '../core/types';
import type { SfxId } from './sfx/types';

/** NaN-safe: NaN -> a, +-Infinity -> the bound. */
const clamp = (x: number, a: number, b: number): number => (x >= a ? (x <= b ? x : b) : a);
const fin = (x: number, fallback: number): number => (x - x === 0 ? x : fallback);

/** Storm-wind bed level. Measured: at 0.5 it out-shouted the engine at speed; the engine must lead, wind is texture. Tune by ear. */
const WIND_LEVEL = 0.45;

interface Loop { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode | null; panner: PannerNode | null }

/**
 * Continuous beds driven by AudioFrame: rain on water, storm wind (speed / airborne), the positional
 * waterfall roar, and the tunnel (drips + reverb send). Loop sources are created once when their
 * buffer lands; per frame only AudioParam values are written (smoothed here, no node churn).
 */
export class Ambience {
  private rain: Loop | null = null;
  private wind: Loop | null = null;
  private waterfall: Loop | null = null;
  private drips: Loop | null = null;
  private rainG = 0; private windG = 0; private wfG = 0; private dripG = 0; private tunnel = 0;
  private windHz = 400; private rainHz = 9000;
  private emitters: ArrayLike<{ x: number; y: number; z: number }> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly tunnelSend: GainNode,
  ) {}

  setWaterfallEmitters(points: ArrayLike<{ x: number; y: number; z: number }> | null): void { this.emitters = points; }

  /** Offer a freshly rendered buffer; the ambience starts the loops it needs. */
  onBuffer(id: SfxId, buf: AudioBuffer): void {
    const ctx = this.ctx;
    const make = (filter: BiquadFilterType | null, spatial: boolean): Loop => {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const gain = ctx.createGain(); gain.gain.value = 0;
      let node: AudioNode = src;
      let f: BiquadFilterNode | null = null;
      if (filter) { f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = 8000; f.Q.value = 0.5; node.connect(f); node = f; }
      let panner: PannerNode | null = null;
      if (spatial) {
        panner = ctx.createPanner();
        panner.panningModel = 'HRTF'; panner.distanceModel = 'inverse'; panner.refDistance = 30; panner.maxDistance = 10000; panner.rolloffFactor = 1;
        node.connect(panner); node = panner;
      }
      node.connect(gain); gain.connect(this.out);
      src.start();
      return { src, gain, filter: f, panner };
    };
    if (id === 'loop_rain' && !this.rain) this.rain = make('lowpass', false);
    else if (id === 'loop_wind' && !this.wind) this.wind = make('lowpass', false);
    else if (id === 'loop_waterfall' && !this.waterfall) this.waterfall = make(null, true);
    else if (id === 'loop_drips' && !this.drips) this.drips = make(null, false);
  }

  update(dt: number, frame: AudioFrame): void {
    const k = 1 - Math.exp(-dt / 0.2);
    const kf = 1 - Math.exp(-dt / 0.06);
    const tun = clamp(frame.inTunnel, 0, 1);
    this.tunnel += (tun - this.tunnel) * k;
    this.tunnelSend.gain.value = this.tunnel * 0.55;

    const p = frame.player;
    const speed = p ? clamp(p.speed01, 0, 1) : 0;
    const air = p && p.airborne ? 1 : 0;

    const rainT = Math.pow(clamp(frame.rain, 0, 1), 1.2) * 0.9 * (1 - 0.85 * this.tunnel);
    this.rainG += (rainT - this.rainG) * k;
    if (this.rain) {
      this.rain.gain.gain.value = this.rainG;
      this.rainHz += ((9000 - 7200 * this.tunnel) - this.rainHz) * k;
      this.rain.filter!.frequency.value = this.rainHz;
    }

    const windT = WIND_LEVEL * (0.05 + 0.55 * Math.pow(speed, 1.6) + 0.35 * air) * (1 - 0.8 * this.tunnel);
    this.windG += (windT - this.windG) * kf;
    if (this.wind) {
      this.wind.gain.gain.value = this.windG;
      this.windHz += ((350 + 6500 * speed + 2500 * air) - this.windHz) * k;
      this.wind.filter!.frequency.value = this.windHz;
    }

    // waterfall: positional when emitters are known, otherwise the proximity float sits just ahead of the listener
    const L = frame.listener;
    let prox = clamp(frame.waterfall, 0, 1);
    let wx = L.x + L.fx * 25, wy = L.y + L.fy * 25, wz = L.z + L.fz * 25;
    const em = this.emitters;
    if (em && em.length > 0) {
      let best = 1e18, bi = 0;
      for (let i = 0; i < em.length; i++) {
        const e = em[i]!;
        const d2 = (e.x - L.x) * (e.x - L.x) + (e.y - L.y) * (e.y - L.y) + (e.z - L.z) * (e.z - L.z);
        if (d2 < best) { best = d2; bi = i; }
      }
      const e = em[bi]!;
      wx = e.x; wy = e.y; wz = e.z;
      prox = Math.max(prox, clamp(1 - Math.sqrt(best) / 260, 0, 1));
    }
    const wfT = Math.pow(prox, 1.3) * 0.95;
    this.wfG += (wfT - this.wfG) * k;
    if (this.waterfall) {
      this.waterfall.gain.gain.value = this.wfG;
      const pn = this.waterfall.panner!;
      pn.positionX.value = fin(wx, 0); pn.positionY.value = fin(wy, 0); pn.positionZ.value = fin(wz, -25);
    }

    const dripT = this.tunnel * 0.8;
    this.dripG += (dripT - this.dripG) * k;
    if (this.drips) this.drips.gain.gain.value = this.dripG;
  }

  dispose(): void {
    for (const l of [this.rain, this.wind, this.waterfall, this.drips]) {
      if (!l) continue;
      try { l.src.stop(); } catch { /* ok */ }
      try { l.src.disconnect(); l.gain.disconnect(); l.filter?.disconnect(); l.panner?.disconnect(); } catch { /* gone */ }
    }
    this.rain = this.wind = this.waterfall = this.drips = null;
  }
}
