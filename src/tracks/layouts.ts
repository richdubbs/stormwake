/** Public entry for the course layouts (authoring lives in ./layouts/*). */
import type { PlayableTrackId, TrackLayout } from '../core/types';
import { createCalderaLayout } from './layouts/caldera';
import { createFrostmawLayout } from './layouts/frostmaw';
import { createIronvaleLayout } from './layouts/ironvale';
import { createKowloonLayout } from './layouts/kowloon';
import { createSolarisLayout } from './layouts/solaris';
import { createSynesthesiaLayout } from './layouts/synesthesia';

const LAYOUTS: Readonly<Record<PlayableTrackId, () => TrackLayout>> = {
  solaris: createSolarisLayout,
  ironvale: createIronvaleLayout,
  frostmaw: createFrostmawLayout,
  kowloon: createKowloonLayout,
  caldera: createCalderaLayout,
  synesthesia: createSynesthesiaLayout,
};

/** Builds a fresh layout each call (pure data; callers may keep it for the whole session). */
export function getTrackLayout(id: PlayableTrackId): TrackLayout {
  return LAYOUTS[id]();
}
