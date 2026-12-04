import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHAMP_POINTS, HoverMemory, MODE_TABS, NO_TIME, cardPose, championshipRoundRange, championshipRounds, courseStats,
  eventModeFor, firstClause, fitRatio, fmtBest, fmtLaps, fmtLengthKm, fmtPoints, initialCardIndex, lapsForMode, launchLabel,
  medalLabel, neighbourShift, parText, splitName, stepIndex, tabIndexOf, tourCourses, wrapIndex,
  type RecordSource,
} from '../src/ui/art/trackCardInfo';
import { BOATS } from '../src/boats/boatCatalog';
import { ITINERARIES, fullTourOpen, startChampionship } from '../src/game/Championship';
import { TRACKS, TRACK_BY_ID, isClosedForNow, isPlayable } from '../src/tracks/trackCatalog';
import type { EventMode, PlayableTrackId, TrackId } from '../src/core/types';
import { EventBus } from '../src/core/EventBus';
import { SettingsStore } from '../src/core/SettingsStore';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { WaterField } from '../src/water/AnalyticalWaves';

const ids: TrackId[] = TRACKS.map((t) => t.id);

describe('mode tabs', () => {
  it('lists the four modes in spec order', () => {
    expect(MODE_TABS.map((t) => t.mode)).toEqual(['arcade', 'slalom', 'gauntlet', 'championship']);
    expect(MODE_TABS.map((t) => t.label)).toEqual(['ARCADE RACE', 'RING SLALOM', 'HAZARD GAUNTLET', 'CHAMPIONSHIP']);
    for (const t of MODE_TABS) expect(t.blurb.length).toBeGreaterThan(10);
  });
  it('finds the tab of a mode and defaults to the first', () => {
    expect(tabIndexOf('arcade')).toBe(0);
    expect(tabIndexOf('championship')).toBe(3);
    expect(tabIndexOf('nope' as never)).toBe(0);
  });
  it('shows the arcade record for the championship tab', () => {
    expect(eventModeFor('championship')).toBe('arcade');
    expect(eventModeFor('slalom')).toBe('slalom');
    expect(eventModeFor('gauntlet')).toBe('gauntlet');
    expect(eventModeFor('arcade')).toBe('arcade');
  });
  it('uses one lap for the single-lap time trials and the catalog laps otherwise', () => {
    expect(lapsForMode('slalom', 3)).toBe(1);
    expect(lapsForMode('gauntlet', 3)).toBe(1);
    expect(lapsForMode('arcade', 3)).toBe(3);
    expect(lapsForMode('championship', 3)).toBe(3);
  });
});

describe('formatting', () => {
  it('formats the length in km with two decimals', () => {
    expect(fmtLengthKm(4150)).toBe('4.15 km');
    expect(fmtLengthKm(4680)).toBe('4.68 km');
    expect(fmtLengthKm(4900)).toBe('4.90 km');
    expect(fmtLengthKm(5450)).toBe('5.45 km');
    expect(fmtLengthKm(0)).toBe('--.-- km');
    expect(fmtLengthKm(Number.NaN)).toBe('--.-- km');
  });
  it('formats best times and treats 0 as no record', () => {
    expect(fmtBest(0)).toBe(NO_TIME);
    expect(NO_TIME).toBe('--:--.---');
    expect(fmtBest(-3)).toBe(NO_TIME);
    expect(fmtBest(Number.NaN)).toBe(NO_TIME);
    expect(fmtBest(241.906)).toBe('4:01.906');
    expect(fmtBest(71.2)).toBe('1:11.200');
    expect(fmtBest(59.999)).toBe('0:59.999');
  });
  it('formats laps, medals, par captions and names', () => {
    expect(fmtLaps(3)).toBe('3');
    expect(fmtLaps(0)).toBe('1');
    expect(medalLabel('gold')).toBe('GOLD');
    expect(medalLabel(null)).toBe('NO MEDAL');
    expect(parText('arcade', '2:35')).toBe('PAR 2:35');
    expect(parText('championship', '2:50')).toBe('PAR 2:50');
    expect(parText('arcade', '—')).toBe('PAR —');
    expect(parText('slalom', '2:35')).toBe('TIME TRIAL');
    expect(parText('gauntlet', '2:35')).toBe('TIME TRIAL');
    expect(splitName('SOLARIS COVE')).toEqual(['SOLARIS', 'COVE']);
    expect(splitName('IRONVALE SPILLWAY')).toEqual(['IRONVALE', 'SPILLWAY']);
    expect(splitName('ABYSS')).toEqual(['ABYSS', '']);
  });
  it('shrinks text only when it does not fit', () => {
    expect(fitRatio(348, 300)).toBe(1);
    expect(fitRatio(348, 348)).toBe(1);
    expect(fitRatio(348, 464)).toBeCloseTo(0.75, 5);
    expect(fitRatio(100, 1000)).toBe(0.55);
    expect(fitRatio(0, 100)).toBe(1);
    expect(fitRatio(100, 0)).toBe(1);
  });
});

describe('championship tour numbers', () => {
  /** The tour in force: Solaris and Ironvale (4, 5, 6 rounds) while any of the three newer courses is locked, five courses (5, 7, 9) after. */
  const FIVE = fullTourOpen();
  it('promises the length of the real itinerary of each class, not a made-up number', () => {
    for (const cls of ['novice', 'pro', 'expert'] as const) {
      expect(championshipRounds(cls), cls).toBe(startChampionship(cls, BOATS.find((b) => b.cls === cls)!.id, 0, false, 1).view().rounds);
    }
    const rounds = [championshipRounds('novice'), championshipRounds('pro'), championshipRounds('expert')];
    expect(rounds).toEqual(FIVE ? [5, 7, 9] : [4, 5, 6]);
    // the class is only chosen on the next screen, so the course screen shows the range
    expect(championshipRoundRange()).toBe(FIVE ? '5–9' : '4–6');
  });
  it('says on the tab what every itinerary does: its courses, fixed order, opening at Solaris', () => {
    const courses = FIVE ? ['caldera', 'frostmaw', 'ironvale', 'kowloon', 'solaris'] : ['ironvale', 'solaris'];
    for (const list of Object.values(ITINERARIES)) {
      expect([...new Set(list.map((r) => r.track))].sort()).toEqual(courses);
      expect(list[0]!.track).toBe('solaris');
    }
    const blurb = MODE_TABS[tabIndexOf('championship')]!.blurb;
    if (FIVE) expect(blurb).toMatch(/fixed tour of five courses/i);
    else expect(blurb).toMatch(/fixed tour of solaris and ironvale/i);
    expect(blurb).not.toMatch(/both courses|every course|all courses|synesthesia/i);
    expect(blurb).toMatch(/starting at solaris/i);
    expect(blurb).toContain(`${championshipRoundRange()} rounds by class`);
    expect(tourCourses()).toEqual(FIVE ? ['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera'] : ['solaris', 'ironvale']);
    // the line has one row and never wraps: no longer than the shipped line for two courses (84 characters)
    expect(blurb.length).toBeLessThanOrEqual(84);
  });
  it('formats the points table', () => {
    expect(CHAMP_POINTS).toEqual([12, 9, 7, 5]);
    expect(fmtPoints()).toBe('12\u00b79\u00b77\u00b75\u2026');
    expect(fmtPoints([3, 2, 1])).toBe('3\u00b72\u00b71\u2026');
  });
});

describe('launch button', () => {
  it('reads DROP IN on a course with a DROP IN screen, except on the championship tab', () => {
    expect(launchLabel({}, 'arcade')).toBe('LAUNCH');
    expect(launchLabel({ dropIn: true }, 'arcade')).toBe('DROP IN');
    expect(launchLabel({ dropIn: true }, 'slalom')).toBe('DROP IN');
    expect(launchLabel({ dropIn: true }, 'championship')).toBe('START TOUR');
    expect(TRACKS.filter((t) => t.dropIn).map((t) => t.id)).toEqual(['synesthesia']);
  });
});

describe('course screen text', () => {
  it('carries no warning about any course\'s visuals', () => {
    const warning = /flashing|shifting visuals|seizure|epilep|photosensitiv|strob/i;
    const shown = [
      ...MODE_TABS.flatMap((t) => [t.label, t.blurb]),
      ...TRACKS.flatMap((t) => [t.name, t.subtitle, t.tier, t.weather, t.biome, t.opticsSummary, t.hazards, ...t.highlights]),
    ];
    for (const text of shown) expect(text).not.toMatch(warning);
    // the screen and its logic module hold no such line of their own either
    for (const file of ['../src/ui/screens/TrackSelectScreen.ts', '../src/ui/art/trackCardInfo.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).not.toMatch(warning);
    }
  });
});

describe('card facts', () => {
  it('keeps the first hazard clause for the compact lock-card strip', () => {
    expect(firstClause('Calving-glacier avalanche on Lap 2; brash ice; a cutting nuclear icebreaker')).toBe('Calving-glacier avalanche on Lap 2');
    expect(firstClause('Erupting geysers; Lap 2 rig collapse')).toBe('Erupting geysers');
    expect(firstClause('  No separator here  ')).toBe('No separator here');
    expect(firstClause('')).toBe('');
    for (const t of TRACKS.filter((x) => !x.playable)) expect(firstClause(t.hazards).length).toBeGreaterThan(5);
  });
  it('nudges only the neighbour of an end card, away from it', () => {
    expect(neighbourShift(1, 0, 5)).toBe(10);
    expect(neighbourShift(3, 4, 5)).toBe(-10);
    expect(neighbourShift(2, 0, 5)).toBe(0);
    expect(neighbourShift(1, 2, 5)).toBe(0);
    expect(neighbourShift(0, 0, 5)).toBe(0);
    expect(neighbourShift(1, 0, 1)).toBe(0);
    expect(neighbourShift(1, 0, 5, 14)).toBe(14);
  });
});

describe('records', () => {
  const store: RecordSource = {
    record: (t: PlayableTrackId, m: EventMode) =>
      t === 'solaris' && m === 'arcade'
        ? { bestLap: 78.4, bestTotal: 241.9, medal: 'gold' }
        : t === 'solaris' && m === 'slalom'
          ? { bestLap: 0, bestTotal: 71.2, medal: 'silver' }
          : { bestLap: 0, bestTotal: 0, medal: null },
  };
  it('reads the record of the event mode, the arcade one for the championship', () => {
    expect(courseStats(store, 'solaris', true, 'arcade')).toEqual({ best: 241.9, medal: 'gold' });
    expect(courseStats(store, 'solaris', true, 'championship')).toEqual({ best: 241.9, medal: 'gold' });
    expect(courseStats(store, 'solaris', true, 'slalom')).toEqual({ best: 71.2, medal: 'silver' });
    expect(courseStats(store, 'ironvale', true, 'gauntlet')).toEqual({ best: 0, medal: null });
  });
  it('never has records for locked tracks', () => {
    expect(courseStats(store, 'frostmaw', false, 'arcade')).toEqual({ best: 0, medal: null });
  });
});

describe('carousel index maths', () => {
  it('steps without wrapping and stays put at both ends', () => {
    expect(stepIndex(0, -1, 5)).toBe(0);
    expect(stepIndex(0, 1, 5)).toBe(1);
    expect(stepIndex(3, 1, 5)).toBe(4);
    expect(stepIndex(4, 1, 5)).toBe(4);
    expect(stepIndex(2, -1, 5)).toBe(1);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
  it('wraps for the mode bumpers', () => {
    expect(wrapIndex(0, -1, 4)).toBe(3);
    expect(wrapIndex(3, 1, 4)).toBe(0);
    expect(wrapIndex(1, 1, 4)).toBe(2);
    expect(wrapIndex(2, -1, 4)).toBe(1);
  });
  it('raises the selected card and steps the neighbours back', () => {
    const sel = cardPose(0);
    const near = cardPose(1);
    const far = cardPose(3);
    expect(sel.scale).toBeGreaterThan(1);
    expect(sel.lift).toBeGreaterThan(0);
    expect(sel.lift).toBeLessThanOrEqual(8); // brackets must clear the panels above the row
    expect(sel.dim).toBe(0);
    expect(sel.z).toBeGreaterThan(near.z);
    expect(near.scale).toBeLessThan(1);
    expect(far.scale).toBeLessThan(near.scale);
    expect(far.dim).toBeGreaterThanOrEqual(near.dim);
    expect(cardPose(-2)).toEqual(cardPose(2));
  });
  it('opens on the last hovered playable track, else the first playable one', () => {
    expect(ids).toEqual(['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera', 'synesthesia']);
    // as shipped before the three newer courses opened (the catalog's own flags are checked below)
    const shipped = (id: TrackId): boolean => id === 'solaris' || id === 'ironvale' || id === 'synesthesia';
    expect(initialCardIndex(ids, null, shipped)).toBe(0);
    expect(initialCardIndex(ids, 'ironvale', shipped)).toBe(1);
    expect(initialCardIndex(ids, 'synesthesia', shipped)).toBe(5); // the last card, past the locked ones
    expect(initialCardIndex(ids, 'kowloon', shipped)).toBe(0); // locked tracks are never restored
    expect(initialCardIndex(ids, 'nope' as TrackId, shipped)).toBe(0);
    expect(initialCardIndex(ids, null, () => false)).toBe(0);
    // a course that has opened is restored like any other
    expect(initialCardIndex(ids, 'kowloon', () => true)).toBe(3);
    expect(initialCardIndex(ids, null, isPlayable)).toBe(0);
    expect(initialCardIndex(ids, 'ironvale', isPlayable)).toBe(1);
  });
});

describe('hoverTrack bookkeeping', () => {
  it('announces a playable track once per change and again after reopening', () => {
    const h = new HoverMemory();
    expect(h.take('solaris', true)).toBe(true);
    expect(h.take('solaris', true)).toBe(false);
    expect(h.take('ironvale', true)).toBe(true);
    expect(h.lastPlayable).toBe('ironvale');
    h.reset();
    expect(h.take('ironvale', true)).toBe(true);
    expect(h.lastPlayable).toBe('ironvale');
  });
  it('never announces locked tracks and does not re-announce the unchanged backdrop', () => {
    const h = new HoverMemory();
    expect(h.take('ironvale', true)).toBe(true);
    expect(h.take('frostmaw', false)).toBe(false);
    expect(h.take('kowloon', false)).toBe(false);
    expect(h.take('caldera', false)).toBe(false);
    expect(h.lastPlayable).toBe('ironvale');
    expect(h.take('ironvale', true)).toBe(false); // the backdrop still shows ironvale
    expect(h.take('solaris', true)).toBe(true);
  });
});

describe('track catalog as shown by the screen', () => {
  it('has six tracks: Solaris and Ironvale are playable, each of the other four is locked unless its flag opens it', () => {
    expect(TRACKS).toHaveLength(6);
    const opened = (['frostmaw', 'kowloon', 'caldera', 'synesthesia'] as const).filter((id) => TRACK_BY_ID[id].playable);
    expect(TRACKS.filter((t) => t.playable).map((t) => t.id)).toEqual(['solaris', 'ironvale', ...opened]);
    for (const t of TRACKS) {
      expect(t.card.sky).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.card.horizon).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.card.water).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.card.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.highlights.length).toBeGreaterThan(0);
      expect(fmtLengthKm(t.lengthM)).toMatch(/^\d\.\d\d km$/);
    }
  });
});

describe('medals and records on every playable course', () => {
  // and the courses closed for now: their medals and cards must be right the day they re-open
  const shipped = TRACKS.filter((t) => t.playable || isClosedForNow(t)).map((t) => t.id as PlayableTrackId);

  it.each(shipped)('%s: the race session sets its medal times from the layout, and the card shows the same race par', (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const water = new WaterField(spline, TRACK_BY_ID[id].waves);
    const parsOf = (mode: EventMode): number[] => {
      const session = createRaceSession(defaultRaceConfig(id, mode, 'valkyrie', 0), { layout, spline, water, bus: new EventBus() });
      const { parGold, parSilver, parBronze } = session.hud;
      session.dispose();
      return [parGold, parSilver, parBronze];
    };
    expect(parsOf('slalom')).toEqual(layout.par.slalom);
    expect(parsOf('gauntlet')).toEqual(layout.par.gauntlet);
    expect(parsOf('arcade')[0]).toBe(layout.par.race);
    const [minutes, seconds] = TRACK_BY_ID[id].parTime.split(':').map(Number);
    expect(minutes! * 60 + seconds!, `${id}: when a course is made playable, set parTime in trackCatalog.ts to the layout's par.race as m:ss (it reads "${TRACK_BY_ID[id].parTime}")`).toBe(layout.par.race);
  });

  it('pins the Synesthesia medal times (the ride: docs/tracks/synesthesia-ride-design.md, ride/items.ts ridePars)', () => {
    expect(getTrackLayout('synesthesia').par).toEqual({ race: 195, slalom: [75, 83, 92], gauntlet: [80, 90, 101] });
  });

  it('keeps a Synesthesia record across a reload and shows it on the card', () => {
    const saved = new Map<string, string>();
    const disk = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => { saved.set(key, value); },
    };
    new SettingsStore(disk).submitRecord('synesthesia', 'gauntlet', 64.5, 64.5, 'gold');
    const reloaded = new SettingsStore(disk);
    expect(courseStats(reloaded, 'synesthesia', true, 'gauntlet')).toEqual({ best: 64.5, medal: 'gold' });
    expect(courseStats(reloaded, 'synesthesia', true, 'arcade')).toEqual({ best: 0, medal: null });
    expect(courseStats(reloaded, 'solaris', true, 'gauntlet')).toEqual({ best: 0, medal: null });
  });
});
