/**
 * The shared wiring of the more-tracks job (Frostmaw Fjord, Kowloon Deluge, Caldera Abyss): every registry that is keyed by
 * course knows all of them, the three stay out of the menus and the online lobby until the catalog says `playable`, and the
 * stage-0 placeholders build. Nothing here depends on a course being finished, and nothing needs editing when the integrator
 * flips `playable` (each assertion reads the catalog flag).
 */
import { describe, expect, it } from 'vitest';
import { COURSE_PACE } from '../src/ai/RubberBand';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import { RECORD_VERSIONS, SECRET_TOTALS } from '../src/core/SettingsStore';
import type { PlayableTrackId } from '../src/core/types';
import { setupMessage } from '../src/net/client/outbound';
import { TRACK_IDS } from '../src/net/protocol/constants';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { SECRET_FACTS as CALDERA_FACTS } from '../src/tracks/layouts/caldera/secrets';
import { SECRET_FACTS as FROSTMAW_FACTS } from '../src/tracks/layouts/frostmaw/secrets';
import { SECRET_FACTS as KOWLOON_FACTS } from '../src/tracks/layouts/kowloon/secrets';
import type { SecretFacts } from '../src/tracks/layouts/secretFacts';
import { GAMEPLAY_THEME } from '../src/tracks/scenery/dynamic';
import { styleFor } from '../src/tracks/scenery/terrain';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID, TRACKS } from '../src/tracks/trackCatalog';
import { TRACK_CARD_SCENES } from '../src/ui/art/trackCards';
import { courseName, onlineCourses } from '../src/ui/art/netLogic';
import { ALL_COURSE_IDS, NEW_COURSE_IDS, isNewCourse, isPlaceholder } from './support/courses';

const FACTS: Readonly<Record<string, readonly SecretFacts[]>> = { frostmaw: FROSTMAW_FACTS, kowloon: KOWLOON_FACTS, caldera: CALDERA_FACTS };

describe('more tracks: every course-keyed registry knows all six courses', () => {
  it('the catalog, the layouts, the card art, the terrain styles and the gameplay themes cover every course id', () => {
    expect(ALL_COURSE_IDS).toEqual(TRACKS.map((t) => t.id));
    expect([...ALL_COURSE_IDS].sort()).toEqual(['caldera', 'frostmaw', 'ironvale', 'kowloon', 'solaris', 'synesthesia']);
    for (const id of ALL_COURSE_IDS) {
      expect(TRACK_BY_ID[id].id, `catalog ${id}`).toBe(id);
      expect(getTrackLayout(id).id, `layout ${id}`).toBe(id);
      expect(TRACK_CARD_SCENES[id], `card art ${id}`).toBeDefined();
      expect(styleFor(id), `terrain style ${id}`).toBeDefined();
      expect(['solaris', 'industrial', 'neon']).toContain(GAMEPLAY_THEME[id]);
    }
  });

  it('the three new courses use the industrial gameplay set and have a pace entry and a secret total', () => {
    for (const id of NEW_COURSE_IDS) {
      expect(GAMEPLAY_THEME[id], `theme ${id}`).toBe('industrial');
      expect(COURSE_PACE[id], `pace ${id}`).toBeDefined();
      expect(COURSE_PACE[id]!.catchShare).toBeGreaterThan(0);
      expect(COURSE_PACE[id]!.catchShare).toBeLessThanOrEqual(1);
      expect(Number.isInteger(SECRET_TOTALS[id]), `secret total ${id}`).toBe(true);
      expect(SECRET_TOTALS[id]!).toBeGreaterThanOrEqual(1);
      expect(SECRET_TOTALS[id]!).toBeLessThanOrEqual(10); // the counter has ten petals
      expect(RECORD_VERSIONS[id], `${id} records are unversioned`).toBeUndefined();
    }
  });

  it('every course has its own distinct waves and name in the catalog (the waves live in the catalog entry)', () => {
    const seeds = ALL_COURSE_IDS.map((id) => TRACK_BY_ID[id].waves.seed);
    expect(new Set(seeds).size).toBe(seeds.length);
    expect(new Set(ALL_COURSE_IDS.map((id) => TRACK_BY_ID[id].name)).size).toBe(ALL_COURSE_IDS.length);
  });

  it('the new layouts carry their own id and are lap-3 loops the spline accepts', () => {
    for (const id of NEW_COURSE_IDS) {
      const layout = getTrackLayout(id);
      expect(layout.id).toBe(id);
      expect(layout.laps).toBe(TRACK_BY_ID[id].laps);
      expect(new TrackSpline(layout.branches).mainLength).toBeGreaterThan(1000);
    }
  });
});

describe('more tracks: the wire ids and the online lobby follow the catalog', () => {
  it('TRACK_IDS names all six courses, the first three in their old places', () => {
    expect(TRACK_IDS.slice(0, 3)).toEqual(['solaris', 'ironvale', 'synesthesia']);
    expect([...TRACK_IDS].sort()).toEqual([...ALL_COURSE_IDS].sort());
  });

  it('the lobby and the setup message offer a course only when it is playable', () => {
    const offered = onlineCourses();
    for (const id of ALL_COURSE_IDS) {
      const playable = TRACK_BY_ID[id].playable === true;
      expect(offered.includes(id), `lobby offers ${id}`).toBe(playable);
      expect(setupMessage(id, 3) !== null, `setup message for ${id}`).toBe(playable);
    }
    // the lobby keeps catalog order
    const order = ALL_COURSE_IDS.filter((id) => offered.includes(id));
    expect([...offered]).toEqual(order);
    for (const id of offered) expect(courseName(id)).toBe(TRACK_BY_ID[id].name);
  });
});

describe('more tracks: placeholders and finished courses', () => {
  it('a placeholder is the Solaris layout under the course id; a finished course has dropped the marker', () => {
    const solaris = JSON.stringify({ ...getTrackLayout('solaris'), id: '' });
    for (const id of NEW_COURSE_IDS) {
      const same = JSON.stringify({ ...getTrackLayout(id), id: '' }) === solaris;
      if (isPlaceholder(id)) expect(same, `${id} placeholder is a Solaris clone`).toBe(true);
      else expect(same, `${id} is a finished layout, not a Solaris clone`).toBe(false);
    }
  });

  it('a finished course keeps its secret count in one place: layout, catalog meta, facts and the hidden routes agree', () => {
    for (const id of NEW_COURSE_IDS.filter((c) => !isPlaceholder(c))) {
      const layout = getTrackLayout(id);
      const routes = layout.branches.filter((b) => b.secret).length;
      const finds = routes + (layout.airSecret ? 1 : 0);
      expect(layout.secretCount, `${id} layout.secretCount`).toBe(SECRET_TOTALS[id]);
      expect(finds, `${id} hidden finds in the layout`).toBe(SECRET_TOTALS[id]);
      expect(FACTS[id]!.length, `${id} SECRET_FACTS`).toBe(routes);
    }
  });

  it('only the three new courses are new courses', () => {
    expect(ALL_COURSE_IDS.filter(isNewCourse)).toEqual(['frostmaw', 'kowloon', 'caldera']);
  });

  const placeholders = NEW_COURSE_IDS.filter((id) => isPlaceholder(id));
  it.each(placeholders)('the %s placeholder builds a runtime headlessly and disposes it', (id: PlayableTrackId) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const runtime = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'medium', bus: new EventBus() });
    expect(runtime.id).toBe(id);
    expect(runtime.group.children.length).toBeGreaterThan(0); // the shared gameplay objects and the water banks, at least
    runtime.dispose();
  }, 120_000);
});
