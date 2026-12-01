/**
 * Live 32-band mini spectrum on one preallocated canvas. Each bar has a fixed colour and only its height moves
 * (smoothed, slower under Reduce Flashing). It repaints only when a bar changes by a device pixel, and allocates
 * nothing per frame.
 */
import { el } from '../kit/dom';
import type { UIContext } from '../types';
import { TRIP_BAND_COUNT } from '../../core/trip';
import { spectrumColours, stepSpectrum } from './logic';
import type { TripHudSource } from './types';

export interface MiniSpectrum {
  readonly el: HTMLCanvasElement;
  update(dt: number, calm: boolean): void;
  reset(): void;
  dispose(): void;
}

export function createMiniSpectrum(
  ctx: UIContext, source: TripHudSource | undefined, size: { width: number; height: number },
): MiniSpectrum {
  const canvas = el('canvas', {
    class: 'tr-spectrum', style: `display:block;width:${size.width}px;height:${size.height}px`, aria: { hidden: 'true' },
  });
  const g = canvas.getContext('2d');
  const colours = spectrumColours();
  const shown = new Float32Array(TRIP_BAND_COUNT);
  const drawn = new Int32Array(TRIP_BAND_COUNT).fill(-1);
  let dirty = true;

  const resize = (): void => {
    const k = ctx.pixelScale() || 1;
    canvas.width = Math.max(TRIP_BAND_COUNT * 2, Math.round(size.width * k));
    canvas.height = Math.max(2, Math.round(size.height * k));
    dirty = true;
  };
  const paint = (): void => {
    if (!g) return;
    const w = canvas.width;
    const h = canvas.height;
    for (let i = 0; i < TRIP_BAND_COUNT; i++) {
      const bar = Math.max(2, Math.round(shown[i]! * h));
      if (!dirty && bar === drawn[i]) continue;
      drawn[i] = bar;
      // each bar owns its column, so a change repaints that column only
      const x = Math.round((i * w) / TRIP_BAND_COUNT);
      const next = Math.round(((i + 1) * w) / TRIP_BAND_COUNT);
      g.clearRect(x, 0, next - x, h);
      g.fillStyle = colours[i]!;
      g.fillRect(x, h - bar, Math.max(1, Math.round((next - x) * 0.68)), bar);
    }
    dirty = false;
  };
  const offResize = ctx.onResize(() => { resize(); paint(); });
  resize();
  paint();

  return {
    el: canvas,
    update(dt, calm) {
      stepSpectrum(shown, source?.bands, dt, calm);
      paint();
    },
    reset() { shown.fill(0); dirty = true; paint(); },
    dispose() { offResize(); canvas.remove(); },
  };
}
