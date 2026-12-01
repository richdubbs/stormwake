/**
 * The trip UI's view of the shared types. They live in core/ (contracts, types, SettingsStore); this file only
 * gathers what the trip controls use.
 */
import type { TripAudioSource, TripAudioStatus, TripHudSource, UIActions } from '../../core/contracts';
import type { ReduceFlashingPref, Settings } from '../../core/SettingsStore';
import type { TripSpec } from '../../core/trip';
import type { TrackLayout } from '../../core/types';
import type { UIContext } from '../types';

export type { ReduceFlashingPref, TripAudioSource, TripAudioStatus, TripHudSource };

/** The part of a course's TripSpec the UI reads. */
export type TripCourseInfo = Pick<TripSpec, 'zones' | 'speedUnit'>;

/** The trip block of a layout, or null on every other course. */
export const tripCourseOf = (layout: Pick<TrackLayout, 'trip'> | null | undefined): TripCourseInfo | null =>
  layout?.trip ?? null;

/** The optional UIActions the trip controls call. */
export type TripUIActions = Pick<UIActions,
  'setTripIntensity' | 'setReduceFlashing' | 'selectBuiltinAudio' | 'useMicrophone' | 'loadAudioFile'
  | 'toggleMusicMute' | 'prepareAudioDialog' | 'dropIn'>;
export const tripActions = (ctx: UIContext): UIActions => ctx.actions;

export type TripSettingsFields = Partial<Pick<Settings, 'tripIntensity' | 'reduceFlashing'>>;
