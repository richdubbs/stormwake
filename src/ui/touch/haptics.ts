/**
 * Phone vibration (navigator.vibrate) for the same events the gamepad rumble answers, honouring the Rumble setting.
 * Safari on iOS has no Vibration API: there this does nothing, silently. Pure mapping + a small gated sender.
 */
import type { EventBus } from '../../core/EventBus';
import { saturate } from '../../core/math';

/** Shortest gap between two vibrations, ms: a burst of wall scrapes must not become one long buzz. */
export const VIBRATE_MIN_GAP_MS = 90;
/** Longest single vibration, ms. */
export const VIBRATE_MAX_MS = 260;

export type VibrationEvent = 'press' | 'overdrive' | 'land' | 'slam' | 'aegis' | 'wall' | 'boat' | 'explode' | 'reset';

/** Milliseconds to vibrate for an event (0 = none). `value` is the event's own strength figure. */
export function vibrationMs(event: VibrationEvent, value = 0): number {
  const clampMs = (ms: number): number => Math.round(Math.min(VIBRATE_MAX_MS, Math.max(0, ms)));
  switch (event) {
    case 'press': return 8;
    case 'reset': return 40;
    case 'overdrive': return 45;
    case 'land': return value >= 2 ? 160 : value >= 1 ? 100 : 32;
    case 'slam': return value > 0.08 ? clampMs(30 + 170 * saturate(value)) : 0;
    case 'aegis': return clampMs(40 + 160 * saturate(value));
    case 'wall': return value > 0.05 ? clampMs(30 + 170 * saturate(value)) : 0;
    case 'boat': return value > 0.05 ? clampMs(30 + 150 * saturate(value)) : 0;
    case 'explode': return clampMs(110 + 12 * Math.max(0, value));
  }
}

export interface HapticsDeps {
  /** navigator.vibrate (bound); undefined when the browser has none. */
  vibrate: ((ms: number) => boolean) | undefined;
  /** Clock in ms. */
  now: () => number;
  /** Live Rumble setting. */
  enabled: () => boolean;
}

export class PhoneHaptics {
  private last = -1e9;

  constructor(private readonly deps: HapticsDeps) {}

  get available(): boolean { return typeof this.deps.vibrate === 'function'; }

  /** Vibrate for an event now, unless the setting is off, the browser cannot, or the last one was too recent. */
  pulse(event: VibrationEvent, value = 0): boolean {
    const v = this.deps.vibrate;
    if (!v || !this.deps.enabled()) return false;
    const ms = vibrationMs(event, value);
    if (ms <= 0) return false;
    const t = this.deps.now();
    if (t - this.last < VIBRATE_MIN_GAP_MS && event !== 'explode' && event !== 'land') return false;
    this.last = t;
    try { return v(ms); } catch { return false; }
  }

  cancel(): void {
    try { this.deps.vibrate?.(0); } catch { /* ignore */ }
  }

  /** Subscribe to the bus: only the player (boat 0) is felt, like the gamepad rumble. Returns the unsubscribe. */
  bind(bus: EventBus): () => void {
    const offs = [
      bus.on('overdrive:on', (e) => { if (e.boat === 0) this.pulse('overdrive'); }),
      bus.on('land', (e) => { if (e.boat === 0) this.pulse('land', e.value); }),
      bus.on('slam', (e) => { if (e.boat === 0) this.pulse('slam', e.value); }),
      bus.on('aegis', (e) => { if (e.boat === 0 || e.other === 0) this.pulse('aegis', e.value); }),
      bus.on('collide:wall', (e) => { if (e.boat === 0) this.pulse('wall', e.value); }),
      bus.on('collide:boat', (e) => { if (e.boat === 0 || e.other === 0) this.pulse('boat', e.value); }),
      bus.on('explode', (e) => { if (e.boat === 0) this.pulse('explode', e.value); }),
    ];
    return () => { for (const off of offs) off(); };
  }
}
