/**
 * Trip Intensity ("Groovy" to "Full Ego Death") and Reduce Flashing, bound to the settings store so every copy
 * (DROP IN screen, pause panel, HUD strip, settings drawer) stays in step. A change is persisted and then passed
 * to the app through the optional UIActions.
 */
import type { Settings } from '../../core/SettingsStore';
import { sliderRow, toggleRow } from '../kit/controls';
import { TextCell, el } from '../kit/dom';
import type { UIContext } from '../types';
import {
  INTENSITY_HIGH, INTENSITY_LOW, TRIP_COPY, TRIP_INTENSITY_STEP, fmtIntensity, intensityWords, readIntensity,
  resolveReduce,
} from './logic';
import { tripActions, type ReduceFlashingPref, type TripSettingsFields } from './types';

type TripSettings = Settings & TripSettingsFields;

export const TRIP_SETTINGS_CSS = /* css */ `
.tr-int { flex-direction: column; align-items: stretch; gap: 4px; padding-top: 7px; padding-bottom: 8px; }
.tr-int > .sw-row__name { flex: none; font-size: 18px; white-space: nowrap; }
.tr-int > div { gap: 10px; }
.tr-int .sw-slider { flex: 1 1 auto; width: auto; min-width: 90px; cursor: pointer; touch-action: none; }
.tr-int .sw-value { min-width: 4ch; }
.tr-int__ends { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; letter-spacing: .12em; text-transform: uppercase; color: var(--sw-dim); white-space: nowrap; }
.tr-int--compact { min-height: 28px; padding: 2px 6px; flex-direction: row; align-items: center; gap: 10px; background: transparent; }
.tr-int--compact > .sw-row__name { display: none; }
.tr-int--compact > div { flex: 1 1 auto; }
.tr-int--compact .sw-value { display: none; }
.tr-int--compact > .tr-int__ends { display: contents; }
.tr-int--compact .tr-int__lo { order: -1; font-size: 13px; }
.tr-reduce { flex-wrap: wrap; row-gap: 2px; padding-top: 6px; padding-bottom: 7px; }
.tr-reduce > .sw-row__name { font-size: 18px; white-space: nowrap; }
.tr-reduce__note { flex: 1 0 100%; font-style: normal; font-weight: 500; font-size: 13px; line-height: 1.3; color: var(--sw-dim); font-stretch: normal; font-variation-settings: normal; }
`;

export interface TripSettingsBinding {
  intensity(): number;
  reducePref(): ReduceFlashingPref;
  /** The resolved value: an explicit choice, else the OS reduced-motion preference. */
  reduce(): boolean;
  setIntensity(v: number): void;
  setReduce(on: boolean): void;
  /** Fires on settings changes and when the OS preference flips. Returns an unsubscribe. */
  subscribe(fn: () => void): () => void;
}

const reducedMotionQuery = (): MediaQueryList | null =>
  (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)') : null);

export function bindTripSettings(ctx: UIContext): TripSettingsBinding {
  const media = reducedMotionQuery();
  const read = (): TripSettings => ctx.settings.settings as TripSettings;
  const write = (patch: Partial<Settings> & TripSettingsFields): void => ctx.settings.update(patch);
  const pref = (): ReduceFlashingPref => {
    const v = read().reduceFlashing;
    return typeof v === 'boolean' ? v : 'auto';
  };
  return {
    intensity: () => readIntensity(read().tripIntensity),
    reducePref: pref,
    reduce: () => resolveReduce(pref(), media?.matches === true),
    setIntensity: (v) => {
      const next = readIntensity(v);
      write({ tripIntensity: next });
      tripActions(ctx).setTripIntensity?.(next);
    },
    setReduce: (on) => {
      write({ reduceFlashing: on });
      tripActions(ctx).setReduceFlashing?.(on);
    },
    subscribe: (fn) => {
      const off = ctx.settings.onChange(fn);
      media?.addEventListener?.('change', fn);
      return () => { off(); media?.removeEventListener?.('change', fn); };
    },
  };
}

export interface TripControl { readonly el: HTMLElement; sync(): void; dispose(): void }

export function createIntensityControl(
  ctx: UIContext, binding: TripSettingsBinding, o: { label?: string; compact?: boolean } = {},
): TripControl {
  ctx.addStyle('trip-settings', TRIP_SETTINGS_CSS);
  const label = o.label ?? 'Trip Intensity';
  const row = sliderRow(label, {
    min: 0, max: 1, step: TRIP_INTENSITY_STEP, value: binding.intensity(), format: fmtIntensity,
    onChange: (v) => binding.setIntensity(v),
  }, ctx.sound);
  row.el.classList.add('tr-int');
  if (o.compact) row.el.classList.add('tr-int--compact');
  row.el.appendChild(el('div', { class: 'tr-int__ends' },
    el('span', { class: 'tr-int__lo' }, INTENSITY_LOW), el('span', { class: 'tr-int__hi' }, INTENSITY_HIGH)));
  const bar = (row.slider.el.firstChild ?? row.slider.el) as HTMLElement;
  bar.setAttribute('aria-label', label);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '1');
  const sync = (): void => {
    const v = binding.intensity();
    row.slider.set(v);
    bar.setAttribute('aria-valuetext', intensityWords(v));
  };
  sync();
  const off = binding.subscribe(sync);
  return { el: row.el, sync, dispose: off };
}

export function createReduceControl(
  ctx: UIContext, binding: TripSettingsBinding, o: { label?: string } = {},
): TripControl {
  ctx.addStyle('trip-settings', TRIP_SETTINGS_CSS);
  const toggle = toggleRow(o.label ?? 'Reduce Flashing', binding.reduce(), (on) => binding.setReduce(on), ctx.sound);
  toggle.el.classList.add('tr-reduce');
  const note = new TextCell('');
  toggle.el.appendChild(el('span', { class: 'tr-reduce__note' }, note.node));
  const sync = (): void => {
    toggle.set(binding.reduce());
    note.set(binding.reducePref() === 'auto' ? TRIP_COPY.reduceAuto : TRIP_COPY.reduceScope);
  };
  sync();
  const off = binding.subscribe(sync);
  return { el: toggle.el, sync, dispose: off };
}

/** The two rows for the settings drawer's Graphics tab. Their labels say which course they affect. */
export function createTripSettingsRows(ctx: UIContext): { intensity: TripControl; reduce: TripControl; dispose(): void } {
  const binding = bindTripSettings(ctx);
  const intensity = createIntensityControl(ctx, binding, { label: 'Synesthesia: Trip Intensity' });
  const reduce = createReduceControl(ctx, binding, { label: 'Synesthesia: Reduce Flashing' });
  return { intensity, reduce, dispose: () => { intensity.dispose(); reduce.dispose(); } };
}
