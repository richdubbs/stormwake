/**
 * PLACEHOLDER: replaced by the frostmaw agent.
 *
 * Until then the course is a fresh Solaris Cove layout with this course's id, so that every registry, the catalog, the
 * online protocol and the shared tests can already be wired and exercised (Frostmaw stays locked: `playable: false` in
 * trackCatalog.ts). The main agent replaces this file WHOLESALE with the real layout (and drops
 * `PLACEHOLDER_LAYOUT`, which is how tests/support/courses.ts tells a placeholder from a finished course).
 *
 * The waves of the course live in the catalog entry (trackCatalog.ts), not here.
 */
import type { TrackLayout } from '../../core/types';
import { createSolarisLayout } from './solaris';

/** Present only while this file is a placeholder (tests/support/courses.ts isPlaceholder). */
export const PLACEHOLDER_LAYOUT = true;

export function createFrostmawLayout(): TrackLayout {
  return { ...createSolarisLayout(), id: 'frostmaw' };
}
