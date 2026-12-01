/**
 * How much larger than the Resolution Scale slider says the frame is really drawn. HIGH QUALITY supersamples only
 * where it is not clamped (core WebGPU) and the screen has room under the pixel cap, so only the renderer knows
 * whether it does. It reports here for the settings caption. No DOM and no three.js, so the UI may import it.
 */
let current = 1;
const listeners = new Set<() => void>();

/** Written by RendererPipeline whenever it sizes the frame. 1 = exactly what the slider says. */
export function reportDrawScale(factor: number): void {
  const next = Number.isFinite(factor) && factor > 0 ? factor : 1;
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function drawScale(): number {
  return current;
}

/** Called after the factor changed. Returns an unsubscribe function. */
export function onDrawScaleChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
