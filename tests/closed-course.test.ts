/**
 * A course closed for now (`released` without `playable` in src/tracks/trackCatalog.ts; today Synesthesia Rapids) cannot
 * be started by any road a player has. Everything here follows the catalog's flag: with the course open again there is
 * nothing closed to check, and only the wording rule remains.
 */
import { describe, expect, it } from 'vitest';
import { nextCourse } from '../src/app/courses';
import type { PlayableTrackId, TrackId } from '../src/core/types';
import { FULL_ITINERARIES, ITINERARIES, LEGACY_ITINERARIES } from '../src/game/Championship';
import { setupMessage } from '../src/net/client/outbound';
import { onlineCourses as matchedCourses } from '../src/net/room/matchRules';
import { isClosedForNow, isPlayable, TRACKS } from '../src/tracks/trackCatalog';
import { onlineCourses as hostCourses } from '../src/ui/art/netLogic';
import { HoverMemory, initialCardIndex } from '../src/ui/art/trackCardInfo';
import { lockWords } from '../src/ui/screens/TrackSelectScreen';

const closed = TRACKS.filter(isClosedForNow).map((t) => t.id as PlayableTrackId);
const ids: readonly TrackId[] = TRACKS.map((t) => t.id);
const CLASSES = ['novice', 'pro', 'expert'] as const;

describe('the words on a locked card', () => {
  it('say CLOSED FOR NOW for a shipped course that is off, and keep the old words for one that has not shipped', () => {
    expect(lockWords({ playable: false, released: true })).toMatchObject({ title: 'CLOSED FOR NOW', medal: 'CLOSED' });
    expect(lockWords({ playable: false })).toMatchObject({ title: 'PHASE II EXPANSION', detail: 'COMING SOON', medal: 'LOCKED' });
    // an open course is never "closed", whatever else the entry says
    expect(isClosedForNow({ playable: true, released: true })).toBe(false);
  });
});

describe.skipIf(closed.length === 0)('a course closed for now cannot be started', () => {
  it('is still in the catalog, so its card is still drawn', () => {
    for (const id of closed) expect(ids).toContain(id);
    expect(ids).toHaveLength(6);
  });

  it('is never restored or confirmed on the course select, and never drives the backdrop', () => {
    for (const id of closed) {
      expect(isPlayable(id), id).toBe(false);
      expect(ids[initialCardIndex(ids, id, isPlayable)], id).not.toBe(id);
      expect(new HoverMemory().take(id, isPlayable(id)), id).toBe(false);
    }
  });

  it('is never the NEXT TRACK, from any course (its own included)', () => {
    for (const from of ids) expect(closed).not.toContain(nextCourse(TRACKS, from as PlayableTrackId));
  });

  it('is on no championship round', () => {
    for (const list of [ITINERARIES, FULL_ITINERARIES, LEGACY_ITINERARIES]) {
      for (const cls of CLASSES) for (const round of list[cls]) expect(closed).not.toContain(round.track);
    }
  });

  it('is offered by no host, asked for by no client, and drawn by no lobby', () => {
    for (const id of closed) {
      expect(hostCourses(), id).not.toContain(id);
      expect(matchedCourses(), id).not.toContain(id);
      expect(setupMessage(id, 3), id).toBeNull();
    }
    expect(matchedCourses().length).toBeGreaterThan(0);
  });
});
