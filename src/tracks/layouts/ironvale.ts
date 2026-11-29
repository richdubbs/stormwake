/** PLACEHOLDER (replaced by the real Ironvale Spillway layout). */
import type { TrackLayout } from '../../core/types';
import { createTestLayout } from '../testTrack';

export function createIronvaleLayout(): TrackLayout {
  return { ...createTestLayout(), id: 'ironvale' };
}
