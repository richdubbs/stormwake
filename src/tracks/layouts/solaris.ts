/** PLACEHOLDER (replaced by the real Solaris Cove layout). */
import type { TrackLayout } from '../../core/types';
import { createTestLayout } from '../testTrack';

export function createSolarisLayout(): TrackLayout {
  return { ...createTestLayout(), id: 'solaris' };
}
