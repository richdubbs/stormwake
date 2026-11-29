import { describe, expect, it } from 'vitest';
import type { ChampionshipView, StandingRow } from '../src/core/types';
import {
  ArmGate, HEADER_TEXT, NO_TIME, buttonPlan, champItems, champRowHeight, fastestLap, fmtMargin, fmtRaceTime, gapText, headerText,
  heroIsPosition, isSolo, kickerParts, lapView, medalFor, ofLabel, photoFinishView, pilotView, playerRank,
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

  it('never renders NaN or nonsense positions', () => {
    for (const bad of [Number.NaN, 0, -3, Number.POSITIVE_INFINITY]) {
      const v = positionView({ ...fakeResults({ position: 5, medal: null }), position: bad });
      expect(v.num).toBe('—');
      expect(v.suffix).toBe('');
      expect(v.tier).toBe('plain');
      expect(v.valid).toBe(false);
    }
    expect(positionView(fakeResults()).valid).toBe(true);
    expect(positionView({ ...fakeResults(), position: 2.4 }).num).toBe('2');
  });

  it('labels the field size, a lone boat and a DNF', () => {
    expect(ofLabel(positionView(fakeResults()))).toBe('OF 12 RACERS');
    const alone = fakeResults();
    alone.standings = alone.standings.slice(0, 1);
    alone.config.opponents = 0;
    expect(ofLabel(positionView(alone))).toBe('SOLO RUN');
    expect(ofLabel(positionView(fakeResults({ failed: true, position: 12, medal: null })))).toBe('DID NOT FINISH');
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
    expect(t.total).toBe(NO_TIME);
    expect(NO_TIME).toBe('DNF');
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
    expect(gapText(2659.4)).toBe('+44:19'); // >= 10 minutes: m:ss, never "+44:19.4"
    expect(gapText(600)).toBe('+10:00');
    expect(gapText(599.9)).toBe('+9:59.9');
    expect(gapText(2659.4, true)).toBe('~+44:19');
    for (const g of [0.001, 9.9, 99.999, 100, 599.9, 600, 3599.9]) expect(gapText(g).length).toBeLessThanOrEqual(7);
    for (const g of [0.5, 99.9, 100, 600, 3599.9]) expect(gapText(g, true).length).toBeLessThanOrEqual(8);
  });

  it('keeps long times inside the narrow table columns', () => {
    expect(fmtRaceTime(158.402)).toBe('2:38.402');
    expect(fmtRaceTime(599.999)).toBe('9:59.999');
    expect(fmtRaceTime(600)).toBe('10:00.0');
    expect(fmtRaceTime(3599.999)).toBe('59:59.9');
    const r = fakeResults({ position: 1 });
    r.standings[0]!.totalTime = 3599.999;
    const v = standingViews(r.standings)[0]!;
    expect(v.time).toBe('59:59.9');
    expect(v.time.length).toBeLessThanOrEqual(8);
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

  it('shrinks rows as the table grows', () => {
    expect(champRowHeight(8)).toBe(28);
    expect(champRowHeight(10)).toBe(24);
    expect(champRowHeight(12)).toBe(22);
  });

  it('fits long tables into 12 lines, keeping the player and marking what was left out', () => {
    const mk = (n: number, me: number) => rankChampionship(Array.from({ length: n }, (_, i) => ({ pilot: `P${i}`, points: 100 - i, isPlayer: i === me })));
    const lines = (items: ReturnType<typeof champItems>): string[] => items.map((it) => (it.kind === 'more' ? `…${it.count}` : it.row.pilot));
    // short table: untouched
    expect(champItems(mk(5, 2))).toHaveLength(5);
    expect(champItems(mk(12, 11))).toHaveLength(12);
    // 16 pilots, player 15th: top 9, "…5", YOU, "…1" = 12 lines
    const far = champItems(mk(16, 14));
    expect(far).toHaveLength(12);
    expect(lines(far)).toEqual(['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', '…5', 'P14', '…1']);
    expect(far.filter((it) => it.kind === 'row' && it.row.isPlayer)).toHaveLength(1);
    // player last: no trailing marker
    const last = champItems(mk(16, 15));
    expect(last).toHaveLength(12);
    expect(lines(last).slice(-3)).toEqual(['P9', '…5', 'P15']);
    // player inside the visible head: top 11 rows + a trailing count
    const near = champItems(mk(15, 3));
    expect(near).toHaveLength(12);
    expect(lines(near).at(-1)).toBe('…4');
    expect(near.some((it) => it.kind === 'row' && it.row.isPlayer)).toBe(true);
    // the rank shown for the player is the real rank, not its position in the trimmed list
    const mine = far.find((it) => it.kind === 'row' && it.row.isPlayer);
    expect(mine && mine.kind === 'row' ? mine.row.rank : 0).toBe(15);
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
  });

  it('ignores a double tap right after arming (stays armed, never confirms, never re-arms)', () => {
    const g = new ArmGate(3000, 350);
    expect(g.press(1000)).toBe('armed');
    expect(g.press(1070)).toBe('ignored'); // 70 ms later: a stray double tap
    expect(g.press(1349)).toBe('ignored');
    expect(g.isArmed(1100)).toBe(true);
    expect(g.press(1350)).toBe('confirmed'); // measured from the ORIGINAL arm, so the ignored taps did not re-arm
  });

  it('a double tap that lands after the window lapsed only arms again', () => {
    const g = new ArmGate(3000, 350);
    g.press(0);
    expect(g.press(4000)).toBe('armed');
    expect(g.press(4100)).toBe('ignored');
    expect(g.press(4400)).toBe('confirmed');
  });
});
