/**
 * Which courses the shared parametrised tests run on.
 *
 * A course is ACTIVE when it is playable in the catalog (`playable: true` in src/tracks/trackCatalog.ts), is a shipped
 * course closed for now (`released` without `playable`: Synesthesia Rapids stays tested while it is shut), or is listed
 * in the environment variable STORMWAKE_READY (a comma list of ids). Frostmaw Fjord, Kowloon Deluge and Caldera Abyss stay
 * locked until the integrator flips them, so a course agent opts its own course in while it works:
 *
 *   STORMWAKE_READY=frostmaw npx vitest run tests/tracks-layout.test.ts -t frostmaw
 *
 * and the shared files then run the parametrised cases for it exactly as for Solaris, Ironvale and Synesthesia. With the
 * variable unset and the three still locked, the shared tests run on the same three courses as before this file existed.
 *
 * `isPlaceholder(id)` is true while `src/tracks/layouts/<id>.ts` still exports PLACEHOLDER_LAYOUT (stage 0 wrote a Solaris
 * clone there; the course's main agent replaces the file wholesale and the export goes with it). A placeholder passes the
 * plumbing and fails the course-shaped rules (length, turns, secrets): that is expected and says nothing about the course.
 *
 * Pure data: no vitest import, so any test file, support file or script may read it.
 */
import type { PlayableTrackId } from '../../src/core/types';
import * as calderaLayout from '../../src/tracks/layouts/caldera';
import * as frostmawLayout from '../../src/tracks/layouts/frostmaw';
import * as kowloonLayout from '../../src/tracks/layouts/kowloon';
import { isClosedForNow, TRACKS } from '../../src/tracks/trackCatalog';

/** Every course, in catalog order. */
export const ALL_COURSE_IDS: readonly PlayableTrackId[] = TRACKS.map((t) => t.id as PlayableTrackId);

/** The three courses of the more-tracks job, in catalog order. */
export const NEW_COURSE_IDS: readonly PlayableTrackId[] = ['frostmaw', 'kowloon', 'caldera'];

/** True for frostmaw, kowloon and caldera (they have hidden routes and the 2 percent length rule). */
export const isNewCourse = (id: PlayableTrackId): boolean => NEW_COURSE_IDS.includes(id);

/** The ids named by STORMWAKE_READY, in catalog order. An unknown id is a typo and throws, so a run never silently skips. */
export function readyCourseIds(env: Readonly<Record<string, string | undefined>> = process.env): PlayableTrackId[] {
  const named = (env.STORMWAKE_READY ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  const unknown = named.filter((s) => !ALL_COURSE_IDS.includes(s as PlayableTrackId));
  if (unknown.length > 0) {
    throw new Error(`STORMWAKE_READY names unknown course(s) ${unknown.join(', ')}; the courses are ${ALL_COURSE_IDS.join(', ')}`);
  }
  return ALL_COURSE_IDS.filter((id) => named.includes(id));
}

/** The courses the shared tests run on: playable or closed for now, plus those named in STORMWAKE_READY. Catalog order. */
export function activeCourseIds(env: Readonly<Record<string, string | undefined>> = process.env): PlayableTrackId[] {
  const ready = readyCourseIds(env);
  return TRACKS.filter((t) => t.playable || isClosedForNow(t) || ready.includes(t.id as PlayableTrackId))
    .map((t) => t.id as PlayableTrackId);
}

/** `activeCourseIds()` less the bonus course: for the files that have only ever run Solaris and Ironvale. */
export const activeCourseIdsWithoutSynesthesia = (env: Readonly<Record<string, string | undefined>> = process.env): PlayableTrackId[] =>
  activeCourseIds(env).filter((id) => id !== 'synesthesia');

/** The active courses of the more-tracks job (none unless playable or listed in STORMWAKE_READY). */
export const activeNewCourseIds = (env: Readonly<Record<string, string | undefined>> = process.env): PlayableTrackId[] =>
  activeCourseIds(env).filter(isNewCourse);

/** True while the course's layout file is still the stage-0 stand-in (a Solaris clone that carries PLACEHOLDER_LAYOUT). */
export function isPlaceholder(id: PlayableTrackId): boolean {
  const modules: Partial<Record<PlayableTrackId, Record<string, unknown>>> = {
    frostmaw: frostmawLayout, kowloon: kowloonLayout, caldera: calderaLayout,
  };
  return modules[id]?.PLACEHOLDER_LAYOUT === true;
}
