/** Public entry for the course layouts (authoring lives in ./layouts/*). */
import type { PlayableTrackId, TrackLayout } from '../core/types';
import { createIronvaleLayout } from './layouts/ironvale';
import { createSolarisLayout } from './layouts/solaris';
import { createSynesthesiaLayout } from './layouts/synesthesia';

const LAYOUTS: Readonly<Record<PlayableTrackId, () => TrackLayout>> = {
  solaris: createSolarisLayout,
  ironvale: createIronvaleLayout,
  synesthesia: createSynesthesiaLayout,
};

/** Builds a fresh layout each call (pure data; callers may keep it for the whole session). */
export function getTrackLayout(id: PlayableTrackId): TrackLayout {
  return LAYOUTS[id]();
}
