import { smoothstep } from '../core/math';
import type { AudioFrame } from '../core/types';
import type { SfxId } from './sfx/types';

/** NaN-safe: NaN -> a, +-Infinity -> the bound. */
const clamp = (x: number, a: number, b: number): number => (x >= a ? (x <= b ? x : b) : a);
const fin = (x: number, fallback: number): number => (x - x === 0 ? x : fallback);

/** Storm-wind bed level. Measured: at 0.5 it out-shouted the engine at speed; the engine must lead, wind is texture. Tune by ear. */
const WIND_LEVEL = 0.45;

/** A waterfall in the world. radius, m: full strength inside 40% of it, silent at it (the track ambience probe's rule). */
export interface WaterfallEmitter { x: number; y: number; z: number; radius?: number }
/** Reach assumed for an emitter that gives no radius, m. */
const WATERFALL_REACH_M = 260;
/** The roar is placed this far from the listener along the bearing of its fall. Its panner has no distance rolloff. */
const WATERFALL_PAN_M = 25;
/** Time constant of the bearing, s: a change of fall swings across instead of jumping. */
const BEARING_SMOOTH_S = 0.25;
/** Another fall must score this much higher than the held one to take over. */
const SWITCH_MARGIN = 0.12;
/** Below this roar gain a new bearing is taken at once: there is nothing to hear swinging. */
const INAUDIBLE = 0.01;
/** Time constant of silence(), s: short, but without a click. */
const SILENCE_TAU = 0.02;

/** 0 out of reach; otherwise the proximity, plus a little for being deeper inside (separates full-strength falls). */
function fallScore(e: WaterfallEmitter, x: number, y: number, z: number): number {
  const r = e.radius !== undefined && e.radius > 0 ? e.radius : WATERFALL_REACH_M;
  const d = Math.hypot(e.x - x, e.y - y, e.z - z);
  const prox = 1 - smoothstep(r * 0.4, r, d);
  return prox > 0 ? prox + 0.1 * (1 - Math.min(1, d / r)) : 0; // a NaN position scores 0
}

function fadeOut(p: AudioParam, now: number): void {
  p.cancelScheduledValues(now);
  p.setTargetAtTime(0, now, SILENCE_TAU);
}

interface Loop { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode | null; panner: PannerNode | null }

/**
 * Continuous beds driven by AudioFrame: rain on water, storm wind (speed / airborne), the waterfall roar
 * (loudness from frame.waterfall, bearing from the emitters), and the tunnel (drips + reverb send). Loop sources are
 * created once when their buffer lands; per frame only AudioParam values are written (smoothed here, no node churn).
 */
export class Ambience {
  private rain: Loop | null = null;
  private wind: Loop | null = null;
  private waterfall: Loop | null = null;
  private drips: Loop | null = null;
  private rainG = 0; private windG = 0; private wfG = 0; private dripG = 0; private tunnel = 0;
  private windHz = 400; private rainHz = 9000;
  private emitters: ArrayLike<WaterfallEmitter> | null = null;
  private fall = -1; // index of the emitter that gives the roar its bearing (-1 = none chosen)
  private bx = 0; private by = 0; private bz = -1; // smoothed unit bearing from the listener to it
  private readonly at = { x: 0, y: 0, z: 0 }; // scratch: where the roar goes this frame

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly tunnelSend: GainNode,
  ) {}

  setWaterfallEmitters(points: ArrayLike<WaterfallEmitter> | null): void {
    if (points === this.emitters) return;
    this.emitters = points;
    this.fall = -1;
  }

  /**
   * Every bed off now and the smoothing back at rest, whether or not update() runs again soon: the scene is gone
   * (a loading screen). The next update() fades the beds back in from silence.
   */
  silence(now: number): void {
    this.rainG = 0; this.windG = 0; this.wfG = 0; this.dripG = 0; this.tunnel = 0;
    this.windHz = 400; this.rainHz = 9000;
    this.fall = -1;
    fadeOut(this.tunnelSend.gain, now);
    for (const l of [this.rain, this.wind, this.waterfall, this.drips]) if (l) fadeOut(l.gain.gain, now);
  }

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
        // direction only (rolloff 0): frame.waterfall already carries the distance, so it is not attenuated twice
        panner.panningModel = 'HRTF'; panner.distanceModel = 'inverse'; panner.refDistance = 30; panner.maxDistance = 10000; panner.rolloffFactor = 0;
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

    // waterfall: loudness is the course's proximity value alone; the emitters only say where the roar comes from
    const wfT = Math.pow(clamp(frame.waterfall, 0, 1), 1.3) * 0.95;
    const at = this.roarPosition(dt, frame.listener); // before wfG moves: it asks whether the roar is audible yet
    this.wfG += (wfT - this.wfG) * k;
    if (this.waterfall) {
      this.waterfall.gain.gain.value = this.wfG;
      const pn = this.waterfall.panner!;
      pn.positionX.value = fin(at.x, 0); pn.positionY.value = fin(at.y, 0); pn.positionZ.value = fin(at.z, -25);
    }

    const dripT = this.tunnel * 0.8;
    this.dripG += (dripT - this.dripG) * k;
    if (this.drips) this.drips.gain.gain.value = this.dripG;
  }

  /**
   * Where to put the roar. Without emitters it floats ahead of the listener. With them it sits on the bearing of the
   * fall that reaches the listener most strongly; with none in reach the last one is kept, so a fading roar stays
   * behind the boat that left it. Allocation free.
   */
  private roarPosition(dt: number, L: AudioFrame['listener']): { x: number; y: number; z: number } {
    const at = this.at;
    at.x = L.x + L.fx * WATERFALL_PAN_M; at.y = L.y + L.fy * WATERFALL_PAN_M; at.z = L.z + L.fz * WATERFALL_PAN_M;
    const em = this.emitters;
    if (!em || em.length === 0) return at;

    let best = -1, bestScore = 0;
    for (let i = 0; i < em.length; i++) {
      const score = fallScore(em[i]!, L.x, L.y, L.z);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    const unset = this.fall < 0;
    const held = unset || this.fall >= em.length ? 0 : fallScore(em[this.fall]!, L.x, L.y, L.z);
    if (best >= 0 && (held <= 0 || bestScore > held + SWITCH_MARGIN)) this.fall = best;
    const e = this.fall >= 0 ? em[this.fall] : undefined;
    if (!e) return at;

    const dx = e.x - L.x, dy = e.y - L.y, dz = e.z - L.z;
    const d = Math.hypot(dx, dy, dz);
    if (!(d > 1e-3 && d - d === 0)) return at;
    if (unset || this.wfG < INAUDIBLE) { this.bx = dx / d; this.by = dy / d; this.bz = dz / d; }
    else this.turnBearing(dx / d, dy / d, dz / d, 1 - Math.exp(-dt / BEARING_SMOOTH_S), L);
    at.x = L.x + this.bx * WATERFALL_PAN_M; at.y = L.y + this.by * WATERFALL_PAN_M; at.z = L.z + this.bz * WATERFALL_PAN_M;
    return at;
  }

  /** Rotates the bearing the fraction k of the angle to the unit vector (tx, ty, tz). */
  private turnBearing(tx: number, ty: number, tz: number, k: number, L: AudioFrame['listener']): void {
    const { bx, by, bz } = this;
    const dot = bx * tx + by * ty + bz * tz;
    // (px, py, pz): the direction to turn in, at right angles to the bearing
    let px = tx - bx * dot, py = ty - by * dot, pz = tz - bz * dot;
    let len = Math.hypot(px, py, pz);
    const angle = Math.atan2(len, dot);
    if (len < 1e-3) {
      if (dot > 0) { this.bx = tx; this.by = ty; this.bz = tz; return; }
      // dead opposite: go round by the front, or by the right if the swing is front to back
      const f = L.fx * bx + L.fy * by + L.fz * bz;
      px = L.fx - bx * f; py = L.fy - by * f; pz = L.fz - bz * f;
      len = Math.hypot(px, py, pz);
      if (!(len > 1e-3)) {
        const rx = L.fy * L.uz - L.fz * L.uy, ry = L.fz * L.ux - L.fx * L.uz, rz = L.fx * L.uy - L.fy * L.ux;
        const r = rx * bx + ry * by + rz * bz;
        px = rx - bx * r; py = ry - by * r; pz = rz - bz * r;
        len = Math.hypot(px, py, pz);
      }
    }
    const c = Math.cos(angle * k), s = Math.sin(angle * k) / len;
    const x = bx * c + px * s, y = by * c + py * s, z = bz * c + pz * s;
    const n = Math.hypot(x, y, z);
    if (n > 1e-6 && n - n === 0) { this.bx = x / n; this.by = y / n; this.bz = z / n; }
    else { this.bx = tx; this.by = ty; this.bz = tz; }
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
