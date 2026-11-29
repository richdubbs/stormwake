import type { SfxId } from './sfx/types';
import { ALL_SFX_IDS, ESSENTIAL_SFX, SFX_RECIPES } from './sfx/catalog';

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
  /** Total wall-clock ms spent rendering (for the report / audition page). */
  renderMs = 0;
  complete = false;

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
    this.buffers.set(id, buf);
    return buf;
  }

  /** Essential sounds first, then everything else. Calls `onBuffer` as each lands. Never throws for one bad recipe. */
  async renderAll(onBuffer?: (id: SfxId, b: AudioBuffer) => void, essentialDone?: () => void): Promise<void> {
    const ess = ESSENTIAL_SFX.filter((id) => SFX_RECIPES[id]);
    const rest = ALL_SFX_IDS.filter((id) => !ESSENTIAL_SFX.includes(id));
    let budget = 0;
    const step = async (id: SfxId): Promise<void> => {
      try {
        const b = this.renderOne(id);
        if (b) onBuffer?.(id, b);
      } catch (err) { console.warn(`[audio] sample ${id} failed to render:`, err); }
      budget++;
      if (budget >= 2) { budget = 0; await yieldToMain(); }
    };
    for (const id of ess) await step(id);
    essentialDone?.();
    for (const id of rest) await step(id);
    this.complete = true;
  }
}
