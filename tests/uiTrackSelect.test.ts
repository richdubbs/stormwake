import { describe, expect, it } from 'vitest';
import {
  HoverMemory, MODE_TABS, cardPose, courseStats, eventModeFor, fitRatio, fmtBest, fmtLaps, fmtLengthKm,
  initialCardIndex, lapsForMode, medalLabel, parText, splitName, stepIndex, tabIndexOf, wrapIndex, NO_TIME,
  type RecordSource,
} from '../src/ui/art/trackCardInfo';
import { TRACKS, isPlayable } from '../src/tracks/trackCatalog';
import type { EventMode, PlayableTrackId, TrackId } from '../src/core/types';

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
    expect(sel.dim).toBe(0);
    expect(sel.z).toBeGreaterThan(near.z);
    expect(near.scale).toBeLessThan(1);
    expect(far.scale).toBeLessThan(near.scale);
    expect(far.dim).toBeGreaterThanOrEqual(near.dim);
    expect(cardPose(-2)).toEqual(cardPose(2));
  });
  it('opens on the last hovered playable track, else the first playable one', () => {
    expect(ids).toEqual(['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera']);
    expect(initialCardIndex(ids, null, isPlayable)).toBe(0);
    expect(initialCardIndex(ids, 'ironvale', isPlayable)).toBe(1);
    expect(initialCardIndex(ids, 'kowloon', isPlayable)).toBe(0); // locked tracks are never restored
    expect(initialCardIndex(ids, 'nope' as TrackId, isPlayable)).toBe(0);
    expect(initialCardIndex(ids, null, () => false)).toBe(0);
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
  it('has five tracks of which exactly the first two are playable', () => {
    expect(TRACKS).toHaveLength(5);
    expect(TRACKS.filter((t) => t.playable).map((t) => t.id)).toEqual(['solaris', 'ironvale']);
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
