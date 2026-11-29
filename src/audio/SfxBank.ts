import type { SfxId } from './sfx/types';
import { ALL_SFX_IDS, ESSENTIAL_SFX, SFX_RECIPES } from './sfx/catalog';
import { TONAL_SFX } from './sfx/tonal';

/** Target active-RMS for the loudness-equalised (tonal) sounds, linear (~ -15 dBFS). */
const TARGET_RMS = 0.18;
/** Tonal sounds that must stay loud/piercing on purpose are not equalised. */
const NOT_EQUALISED: ReadonlySet<SfxId> = new Set<SfxId>(['klaxon_wail']);

/**
 * RMS over the *active* part of a sound (10 ms windows louder than 10% of the loudest window), mono-folded.
 * The tonal recipes are all peak-normalised, which leaves a ~16 dB spread in perceived loudness (a beep vs a
 * glittering pickup); this lets the bank level them against each other.
 */
export function activeRms(channels: Float32Array[], sampleRate: number): number {
  const hop = Math.max(1, Math.round(0.01 * sampleRate));
  const n = channels[0]!.length;
  const nw = Math.floor(n / hop);
  const w = new Float64Array(nw);
  let mx = 0;
  for (let k = 0; k < nw; k++) {
    let acc = 0;
    for (let i = k * hop; i < (k + 1) * hop; i++) { let m = 0; for (const c of channels) m += c[i]!; m /= channels.length; acc += m * m; }
    w[k] = acc / hop;
    if (w[k]! > mx) mx = w[k]!;
  }
  let sum = 0, cnt = 0;
  for (let k = 0; k < nw; k++) if (w[k]! > mx * 0.01) { sum += w[k]!; cnt++; } // > -20 dB re the loudest window (power)
  return cnt ? Math.sqrt(sum / cnt) : 0;
}

export const loudnessTrim = (rms: number): number => (rms < 1e-4 ? 1 : Math.min(1.6, Math.max(0.3, TARGET_RMS / rms)));

/** Yield to the browser between render slices. MessageChannel is not throttled in background tabs (timers are). */
export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
      ch.port2.postMessage(0);
    } else setTimeout(resolve, 0);
  });
}

/** Renders the whole procedural sample catalog into AudioBuffers, a few sounds per slice. */
export class SfxBank {
  readonly buffers = new Map<SfxId, AudioBuffer>();
  /** Per-sample playback trim (1 = untouched) from loudness equalisation of the tonal sounds. */
  readonly trims = new Map<SfxId, number>();
  /** Total wall-clock ms spent rendering (for the report / audition page). */
  renderMs = 0;
  complete = false;
  private cancelled = false;
  /** Stop rendering (system disposed). */
  cancel(): void { this.cancelled = true; }

  constructor(private readonly ctx: BaseAudioContext) {}

  private renderOne(id: SfxId): AudioBuffer | null {
    const recipe = SFX_RECIPES[id];
    if (!recipe) return null;
    const t0 = performance.now();
    const r = recipe.render(this.ctx.sampleRate);
    const len = r.channels[0]!.length;
    const buf = this.ctx.createBuffer(r.channels.length, len, r.sampleRate);
    for (let c = 0; c < r.channels.length; c++) buf.copyToChannel(r.channels[c]! as Float32Array<ArrayBuffer>, c);
    this.renderMs += performance.now() - t0;
    if (id in TONAL_SFX && !NOT_EQUALISED.has(id)) this.trims.set(id, loudnessTrim(activeRms(r.channels, r.sampleRate)));
    this.buffers.set(id, buf);
    return buf;
  }

  /** Essential sounds first, then everything else. Calls `onBuffer` as each lands. Never throws for one bad recipe. */
  async renderAll(onBuffer?: (id: SfxId, b: AudioBuffer) => void, essentialDone?: () => void): Promise<void> {
    const ess = ESSENTIAL_SFX.filter((id) => SFX_RECIPES[id]);
    const rest = ALL_SFX_IDS.filter((id) => !ESSENTIAL_SFX.includes(id));
    let sliceStart = performance.now();
    const step = async (id: SfxId): Promise<void> => {
      if (this.cancelled) return;
      try {
        const b = this.renderOne(id);
        if (b) onBuffer?.(id, b);
      } catch (err) { console.warn(`[audio] sample ${id} failed to render:`, err); }
      // keep each main-thread slice short: yield as soon as ~8 ms has been spent (single sounds can still take longer)
      if (performance.now() - sliceStart > 8) { await yieldToMain(); sliceStart = performance.now(); }
    };
    for (const id of ess) await step(id);
    essentialDone?.();
    for (const id of rest) await step(id);
    this.complete = !this.cancelled;
  }
}
