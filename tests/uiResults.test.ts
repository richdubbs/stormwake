import { describe, expect, it } from 'vitest';
import type { ChampionshipView, StandingRow } from '../src/core/types';
import {
  ACTION_LOCK_MS, ArmGate, HEADER_TEXT, buttonPlan, champRowHeight, fastestLap, fmtMargin, gapText, headerText,
  heroIsPosition, isSolo, kickerParts, lapView, limitChampRows, medalFor, photoFinishView, pilotView, playerRank,
  positionView, rankChampionship, resultsKind, rewardView, ringsView, roundPips, sortedStandings, standingViews,
  standingsRowHeight, tierForPosition, timeView,
} from '../src/ui/art/resultsLogic';
import { fakeChampionship, fakeResults } from '../src/ui/fixtures';

describe('header and kind', () => {
  it('picks the header text per mode and failure', () => {
    expect(headerText(fakeResults())).toBe('RACE COMPLETE');
    expect(headerText(fakeResults({ mode: 'slalom' }))).toBe('RING SLALOM COMPLETE');
    expect(headerText(fakeResults({ mode: 'gauntlet' }))).toBe('HAZARD GAUNTLET COMPLETE');
    expect(headerText(fakeResults({ failed: true, position: 12, medal: null }))).toBe('TIME EXTENDED FAIL — RACE OVER!');
    expect(resultsKind(fakeResults({ failed: true }))).toBe('failed');
    expect(Object.keys(HEADER_TEXT).sort()).toEqual(['failed', 'gauntlet', 'race', 'slalom']);
  });

  it('treats slalom and gauntlet as solo, a full grid as a table', () => {
    expect(isSolo(fakeResults({ mode: 'slalom' }))).toBe(true);
    expect(isSolo(fakeResults({ mode: 'gauntlet' }))).toBe(true);
    expect(isSolo(fakeResults())).toBe(false);
    expect(heroIsPosition(fakeResults())).toBe(true);
    expect(heroIsPosition(fakeResults({ mode: 'slalom' }))).toBe(false);
    const alone = fakeResults();
    alone.standings = alone.standings.slice(0, 1);
    expect(isSolo(alone)).toBe(true);
  });

  it('builds the kicker line with laps and championship round', () => {
    expect(kickerParts(fakeResults(), 'SOLARIS COVE', null)).toEqual(['SOLARIS COVE', 'ARCADE RACE', '3 LAPS']);
    expect(kickerParts(fakeResults(), 'SOLARIS COVE', fakeChampionship())).toContain('ROUND 3 / 6');
    expect(kickerParts(fakeResults({ mode: 'slalom' }), 'SOLARIS COVE', null)).toEqual(['SOLARIS COVE', 'RING SLALOM']);
  });
});

describe('position and medal', () => {
  it('formats ordinals with a metallic tier for the podium only', () => {
    const v1 = positionView(fakeResults({ position: 1 }));
    expect(v1).toMatchObject({ num: '1', suffix: 'ST', tier: 'gold', of: 12 });
    expect(positionView(fakeResults({ position: 2 }))).toMatchObject({ num: '2', suffix: 'ND', tier: 'silver' });
    expect(positionView(fakeResults({ position: 3 }))).toMatchObject({ num: '3', suffix: 'RD', tier: 'bronze' });
    expect(positionView(fakeResults({ position: 5, medal: null }))).toMatchObject({ num: '5', suffix: 'TH', tier: 'plain' });
    expect(positionView(fakeResults({ position: 11, medal: null }))).toMatchObject({ num: '11', suffix: 'TH' });
    expect(positionView(fakeResults({ position: 12, medal: null }))).toMatchObject({ num: '12', suffix: 'TH' });
    expect(tierForPosition(4)).toBe('plain');
  });

  it('shows DNF for a failed race', () => {
    expect(positionView(fakeResults({ position: 12, failed: true, medal: null }))).toMatchObject({ num: 'DNF', suffix: '', tier: 'dnf' });
  });

  it('stamps the awarded medal and never one on a failed race', () => {
    expect(medalFor(fakeResults({ position: 1 }))).toBe('gold');
    expect(medalFor(fakeResults({ position: 2 }))).toBe('silver');
    expect(medalFor(fakeResults({ position: 3 }))).toBe('bronze');
    expect(medalFor(fakeResults({ position: 4, medal: null }))).toBeNull();
    expect(medalFor(fakeResults({ mode: 'slalom', medal: 'silver' }))).toBe('silver');
    expect(medalFor({ ...fakeResults({ failed: true }), medal: 'gold' })).toBeNull();
  });
});

describe('times, rings, laps', () => {
  it('formats the total time and the penalty breakdown', () => {
    const r = fakeResults({ mode: 'slalom', medal: 'silver' });
    const t = timeView(r);
    expect(t.total).toBe('2:38.402');
    expect(t.penalty).toBe('+5.0s');
    expect(t.raw).toBe('2:33.402');
    expect(t.dnf).toBe(false);
    const plain = timeView(fakeResults());
    expect(plain.penalty).toBeNull();
    expect(plain.raw).toBeNull();
  });

  it('has no time for a failed race', () => {
    const t = timeView(fakeResults({ failed: true, position: 12, medal: null }));
    expect(t.dnf).toBe(true);
    expect(t.total).toBe('-:--.---');
    expect(t.raw).toBeNull();
  });

  it('reports rings only for events that have them', () => {
    expect(ringsView(fakeResults())).toBeNull();
    expect(ringsView(fakeResults({ mode: 'gauntlet' }))).toBeNull();
    expect(ringsView(fakeResults({ mode: 'slalom' }))).toEqual({ passed: 28, total: 30, missed: 2, pct: 93 });
    const over = { ...fakeResults({ mode: 'slalom' }), ringsPassed: 99 };
    expect(ringsView(over)).toMatchObject({ passed: 30, missed: 0, pct: 100 });
  });

  it('calls out the fastest lap and whether it beat the whole field', () => {
    const r = fakeResults({ position: 1 });
    expect(lapView(r)).toEqual({ time: '0:51.200', raceFastest: true });
    const p5 = fakeResults({ position: 5, medal: null });
    expect(lapView(p5)?.raceFastest).toBe(false);
    expect(lapView({ ...r, bestLap: 0 })).toBeNull();
    expect(fastestLap(r.standings)).toBeCloseTo(51.2, 6);
    expect(fastestLap([])).toBe(0);
  });
});

describe('photo finish', () => {
  it('is absent unless flagged', () => {
    expect(photoFinishView(fakeResults())).toBeNull();
  });

  it('quotes the margin only when it is genuinely close', () => {
    const r = fakeResults({ position: 1, photoFinish: true });
    expect(photoFinishView(r)).toEqual({ won: true, margin: null }); // fixture margin is 2.4s: too wide to quote
    r.standings[1]!.gap = 0.042;
    expect(photoFinishView(r)).toEqual({ won: true, margin: 0.042 });
    expect(fmtMargin(0.042)).toBe('0.042s');
  });

  it('reports a lost photo finish as a margin behind the winner', () => {
    const r = fakeResults({ position: 2, photoFinish: true });
    r.standings[1]!.gap = 0.087;
    expect(photoFinishView(r)).toEqual({ won: false, margin: 0.087 });
  });
});

describe('standings rows', () => {
  const rows = standingViews(fakeResults({ position: 4, medal: null }).standings);

  it('lists 12 rows in finishing order with the player flagged once', () => {
    expect(rows).toHaveLength(12);
    expect(rows.map((r) => r.pos)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(rows.filter((r) => r.isPlayer)).toHaveLength(1);
    expect(rows[3]!.isPlayer).toBe(true);
    expect(rows[3]!.tag).toBe(true);
    expect(rows[3]!.pilot).toBe(''); // "YOU" is shown as the tag alone
  });

  it('shows the winner time with no gap and everyone else as a gap', () => {
    expect(rows[0]!.time).toBe('2:38.402');
    expect(rows[0]!.gap).toBe('—');
    expect(rows[1]!.gap).toMatch(/^\+\d+\.\d{3}$/);
    expect(rows[1]!.time).toMatch(/^\d:\d\d\.\d{3}$/);
  });

  it('marks the quickest lap of the race once', () => {
    expect(rows.filter((r) => r.fastestLap)).toHaveLength(1);
    expect(rows.find((r) => r.fastestLap)!.pos).toBe(1);
  });

  it('shows DNF with an estimated, dimmed gap', () => {
    const failed = standingViews(fakeResults({ position: 12, failed: true, medal: null }).standings);
    const me = failed.find((r) => r.isPlayer)!;
    expect(me.dnf).toBe(true);
    expect(me.time).toBe('DNF');
    expect(me.gap).toMatch(/^~\+\d+\.\d$/);
    expect(failed.filter((r) => r.dnf)).toHaveLength(1);
  });

  it('sorts by position regardless of input order and keeps ties stable', () => {
    const mk = (position: number, boat: number): StandingRow => ({
      boat, pilot: `P${boat}`, boatName: 'X', position, totalTime: 100 + position, gap: position - 1, bestLap: 50, color: '#fff', isPlayer: false,
    });
    const out = sortedStandings([mk(3, 3), mk(1, 1), mk(2, 2), mk(2, 9)]);
    expect(out.map((r) => r.boat)).toEqual([1, 2, 9, 3]);
  });

  it('keeps a named player visible next to the tag', () => {
    expect(pilotView({ pilot: 'YOU', isPlayer: true })).toEqual({ name: '', tag: true });
    expect(pilotView({ pilot: 'Skipper', isPlayer: true })).toEqual({ name: 'Skipper', tag: true });
    expect(pilotView({ pilot: 'YOU', isPlayer: false })).toEqual({ name: 'YOU', tag: false });
  });

  it('formats gaps without overflowing the column', () => {
    expect(gapText(0)).toBe('—');
    expect(gapText(-1)).toBe('—');
    expect(gapText(Number.NaN)).toBe('—');
    expect(gapText(2.41)).toBe('+2.410');
    expect(gapText(35.01)).toBe('+35.010');
    expect(gapText(125.4)).toBe('+2:05.4');
    expect(gapText(35.04, true)).toBe('~+35.0');
    expect(gapText(0, true)).toBe('—');
    expect(gapText(130, true)).toBe('~+2:10');
  });

  it('keeps a 12-row table within 34px rows', () => {
    expect(standingsRowHeight(null)).toBeLessThanOrEqual(34);
    expect(12 * standingsRowHeight(null)).toBeLessThanOrEqual(12 * 34);
    for (const ch of [fakeChampionship(), fakeChampionship({ complete: true }), fakeChampionship({ complete: true, won: true, unlocked: true })]) {
      expect(standingsRowHeight(ch)).toBeLessThanOrEqual(34);
    }
  });
});

describe('championship table', () => {
  it('sorts by points descending and ranks the player', () => {
    const rows = rankChampionship(fakeChampionship().table);
    expect(rows.map((r) => r.points)).toEqual([41, 38, 33, 30, 24, 21, 15, 9]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rows[1]!.isPlayer).toBe(true);
    expect(playerRank(rows)).toBe(2);
    expect(rows[0]!.frac).toBe(1);
    expect(rows[7]!.frac).toBeCloseTo(9 / 41, 6);
  });

  it('puts a winning player first', () => {
    const rows = rankChampionship(fakeChampionship({ complete: true, won: true, unlocked: true }).table);
    expect(rows[0]!.isPlayer).toBe(true);
    expect(playerRank(rows)).toBe(1);
  });

  it('shares a rank between tied pilots, keeping input order', () => {
    const rows = rankChampionship([
      { pilot: 'A', points: 20, isPlayer: false },
      { pilot: 'B', points: 30, isPlayer: true },
      { pilot: 'C', points: 20, isPlayer: false },
      { pilot: 'D', points: 5, isPlayer: false },
    ]);
    expect(rows.map((r) => r.pilot)).toEqual(['B', 'A', 'C', 'D']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 2, 4]);
    expect(rows.map((r) => r.tied)).toEqual([false, true, true, false]);
    expect(rankChampionship([])).toEqual([]);
    expect(rankChampionship([{ pilot: 'Z', points: 0, isPlayer: true }])[0]!.frac).toBe(0);
  });

  it('shrinks rows for long tables and always keeps the player', () => {
    expect(champRowHeight(8)).toBe(28);
    expect(champRowHeight(10)).toBe(24);
    expect(champRowHeight(12)).toBe(22);
    const table = Array.from({ length: 16 }, (_, i) => ({ pilot: `P${i}`, points: 100 - i, isPlayer: i === 14 }));
    const ranked = rankChampionship(table);
    const limited = limitChampRows(ranked);
    expect(limited).toHaveLength(12);
    expect(limited.some((r) => r.isPlayer)).toBe(true);
    expect(limited[0]!.pilot).toBe('P0');
    expect(limitChampRows(ranked.slice(0, 5))).toHaveLength(5);
  });

  it('shows round pips', () => {
    expect(roundPips(3, 6, false)).toEqual(['done', 'done', 'done', 'todo', 'todo', 'todo']);
    expect(roundPips(6, 6, true)).toEqual(Array(6).fill('done'));
    expect(roundPips(9, 6, false)).toEqual(Array(6).fill('done'));
    expect(roundPips(0, 4, false)).toEqual(Array(4).fill('todo'));
  });
});

describe('championship reward', () => {
  const rank = (ch: ChampionshipView): number | null => playerRank(rankChampionship(ch.table));

  it('has nothing for a championship still running', () => {
    const ch = fakeChampionship();
    expect(rewardView(ch, rank(ch))).toMatchObject({ kind: 'none', unlock: false });
    expect(rewardView(null, null).kind).toBe('none');
  });

  it('crowns the winner and flags the Apex Phantom unlock', () => {
    const ch = fakeChampionship({ complete: true, won: true, unlocked: true });
    expect(rewardView(ch, rank(ch))).toEqual({ kind: 'champion', headline: 'CHAMPION', sub: 'CHAMPIONSHIP COMPLETE', unlock: true });
  });

  it('shows the final standing when somebody else won', () => {
    const ch = fakeChampionship({ complete: true });
    expect(rewardView(ch, rank(ch))).toEqual({ kind: 'complete', headline: 'CHAMPIONSHIP COMPLETE', sub: 'FINAL STANDING 2ND OF 8', unlock: false });
  });
});

describe('buttons and arming', () => {
  it('plans the three race buttons with Race Again as the primary', () => {
    const plan = buttonPlan(null);
    expect(plan.map((p) => p.action)).toEqual(['raceAgain', 'nextTrack', 'changeCraft']);
    expect(plan.filter((p) => p.variant === 'primary').map((p) => p.action)).toEqual(['raceAgain']);
    expect(plan.some((p) => p.arm)).toBe(false);
  });

  it('plans Continue plus an arming Abandon while a championship runs', () => {
    const plan = buttonPlan(fakeChampionship());
    expect(plan.map((p) => p.action)).toEqual(['continueChampionship', 'abandonChampionship']);
    expect(plan[0]!.variant).toBe('primary');
    expect(plan[1]).toMatchObject({ variant: 'danger', arm: true, label: 'ABANDON CHAMPIONSHIP' });
  });

  it('drops Abandon once the championship is complete', () => {
    expect(buttonPlan(fakeChampionship({ complete: true })).map((p) => p.action)).toEqual(['continueChampionship']);
  });

  it('needs two presses inside the window to confirm', () => {
    const g = new ArmGate(3000);
    expect(g.press(1000)).toBe('armed');
    expect(g.isArmed(2500)).toBe(true);
    expect(g.press(2000)).toBe('confirmed');
    expect(g.isArmed(2100)).toBe(false);
    expect(g.press(2200)).toBe('armed'); // a fresh cycle starts after a confirm
  });

  it('lapses by itself after the window and can be disarmed', () => {
    const g = new ArmGate(3000);
    g.press(0);
    expect(g.isArmed(2999)).toBe(true);
    expect(g.isArmed(3000)).toBe(false);
    expect(g.press(5000)).toBe('armed'); // late second press only re-arms
    g.disarm();
    expect(g.isArmed(5001)).toBe(false);
    expect(g.press(5002)).toBe('armed');
    expect(ACTION_LOCK_MS).toBeGreaterThan(0);
  });
});
