/** Public entry for the two playable course layouts (authoring lives in ./layouts/*). */
import type { PlayableTrackId, TrackLayout } from '../core/types';
import { createIronvaleLayout } from './layouts/ironvale';
import { createSolarisLayout } from './layouts/solaris';

/** Builds a fresh layout each call (pure data; callers may keep it for the whole session). */
export function getTrackLayout(id: PlayableTrackId): TrackLayout {
  return id === 'solaris' ? createSolarisLayout() : createIronvaleLayout();
}
