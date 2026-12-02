/**
 * Pure presentation logic of the results / podium screen. No DOM: everything here is unit tested
 * (tests/uiResults.test.ts) so the screen itself only has to turn these view models into nodes.
 */
import type { ChampionshipView, EventMode, Medal, RaceResults, StandingRow } from '../../core/types';
import type { NetResultsView } from '../../net/uiTypes';
import { fmtTime, ordinalSuffix } from '../kit/dom';

// ───────────────────────────── header / kind ─────────────────────────────

export type ResultsKind = 'race' | 'slalom' | 'gauntlet' | 'failed';

export function resultsKind(r: RaceResults): ResultsKind {
  if (r.failed) return 'failed';
  if (r.config.mode === 'slalom') return 'slalom';
  if (r.config.mode === 'gauntlet') return 'gauntlet';
  return 'race';
}

export const HEADER_TEXT: Record<ResultsKind, string> = {
  race: 'RACE COMPLETE',
  slalom: 'RING SLALOM COMPLETE',
  gauntlet: 'HAZARD GAUNTLET COMPLETE',
  failed: 'TIME EXTENDED FAIL — RACE OVER!',
};

export const MODE_LABEL: Record<EventMode, string> = {
  arcade: 'ARCADE RACE',
  slalom: 'RING SLALOM',
  gauntlet: 'HAZARD GAUNTLET',
};

export function headerText(r: RaceResults): string { return HEADER_TEXT[resultsKind(r)]; }

/** Solo events (and a race with nobody else on the water) get a summary panel instead of a table. */
export function isSolo(r: RaceResults): boolean {
  return r.config.mode !== 'arcade' || r.standings.length <= 1;
}

/** The finishing position is the hero for races; for solo time-trials the medal is. */
export function heroIsPosition(r: RaceResults): boolean { return r.config.mode === 'arcade'; }

/** "SOLARIS COVE" style kicker line pieces, joined by the screen. */
export function kickerParts(r: RaceResults, trackName: string, ch: ChampionshipView | null): string[] {
  const parts = [trackName, MODE_LABEL[r.config.mode]];
  if (r.config.mode === 'arcade' && r.config.laps > 0) parts.push(`${r.config.laps} ${r.config.laps === 1 ? 'LAP' : 'LAPS'}`);
  if (ch) parts.push(`ROUND ${ch.round} / ${ch.rounds}`);
  return parts;
}

// ───────────────────────────── position / medal ─────────────────────────────

export type Tier = 'gold' | 'silver' | 'bronze' | 'plain' | 'dnf';

export function tierForPosition(position: number): Tier {
  return position === 1 ? 'gold' : position === 2 ? 'silver' : position === 3 ? 'bronze' : 'plain';
}

export interface PositionView {
  num: string; // "1", "12" or "DNF"
  suffix: string; // "ST" (empty for DNF)
  tier: Tier;
  of: number; // racers in the field
  /** False when the position is unusable (NaN, < 1): the screen shows a small dash instead of a big ordinal. */
  valid: boolean;
}

export function positionView(r: RaceResults): PositionView {
  const of = Math.max(1, r.standings.length, r.config.opponents + 1);
  if (r.failed) return { num: 'DNF', suffix: '', tier: 'dnf', of, valid: true };
  const rounded = Math.round(r.position);
  if (!Number.isFinite(rounded) || rounded < 1) return { num: '—', suffix: '', tier: 'plain', of, valid: false }; // bad data: never "NaNTH"
  const pos = rounded;
  return { num: String(pos), suffix: ordinalSuffix(pos).toUpperCase(), tier: tierForPosition(pos), of, valid: true };
}

/** Line under the big position: "OF 12 RACERS", "SOLO RUN" for a lone boat, "DID NOT FINISH". */
export function ofLabel(pv: PositionView): string {
  if (pv.tier === 'dnf') return 'DID NOT FINISH';
  return pv.of <= 1 ? 'SOLO RUN' : `OF ${pv.of} RACERS`;
}

/** The medal to stamp: whatever the game awarded, never on a failed race. */
export function medalFor(r: RaceResults): Medal | null {
  return r.failed ? null : r.medal;
}

export const MEDAL_NAME: Record<Medal, string> = { gold: 'GOLD', silver: 'SILVER', bronze: 'BRONZE' };

// ───────────────────────────── times ─────────────────────────────

export interface TimeView {
  total: string; // "2:38.402" or placeholder when there is no valid time
  dnf: boolean;
  raw: string | null; // time without penalties, only when there are penalties
  penalty: string | null; // "+5.0s"
}

/** Shown instead of a time when there is none (failed race, bad data): a word, not loose dashes. */
export const NO_TIME = 'DNF';

/** Table-width time: m:ss.t from 10 minutes up so a 9-character time never overflows a narrow column. */
export function fmtRaceTime(seconds: number): string {
  return seconds >= 600 ? fmtTime(seconds, 1) : fmtTime(seconds);
}

export function fmtPenalty(seconds: number): string { return `+${seconds.toFixed(1)}s`; }

export function timeView(r: RaceResults): TimeView {
  const dnf = r.failed || !(r.totalTime > 0);
  const penalty = r.penaltyTime > 0 ? fmtPenalty(r.penaltyTime) : null;
  return {
    total: dnf ? NO_TIME : fmtTime(r.totalTime),
    dnf,
    raw: penalty && !dnf ? fmtTime(Math.max(0, r.totalTime - r.penaltyTime)) : null,
    penalty,
  };
}

export interface RingsView { passed: number; total: number; missed: number; pct: number }

/** Null when the event has no rings (arcade races, gauntlet). */
export function ringsView(r: RaceResults): RingsView | null {
  if (!(r.ringsTotal > 0)) return null;
  const passed = Math.min(r.ringsTotal, Math.max(0, r.ringsPassed));
  return { passed, total: r.ringsTotal, missed: r.ringsTotal - passed, pct: Math.round((passed / r.ringsTotal) * 100) };
}

export interface LapView {
  time: string;
  /** The player's best lap is also the quickest lap of the whole field. */
  raceFastest: boolean;
}

export function lapView(r: RaceResults): LapView | null {
  if (!(r.bestLap > 0)) return null;
  const fastest = fastestLap(r.standings);
  return { time: fmtTime(r.bestLap), raceFastest: fastest > 0 && r.bestLap <= fastest + 1e-6 };
}

/** Smallest valid best lap over the standings (0 when nobody set one). */
export function fastestLap(rows: readonly StandingRow[]): number {
  let best = 0;
  for (const row of rows) if (row.bestLap > 0 && (best === 0 || row.bestLap < best)) best = row.bestLap;
  return best;
}

// ───────────────────────────── photo finish ─────────────────────────────

/** A margin at or above this many seconds is too wide to quote next to "PHOTO FINISH". */
export const PHOTO_MARGIN_MAX = 1;

export interface PhotoView { won: boolean; margin: number | null }

export function photoFinishView(r: RaceResults): PhotoView | null {
  if (!r.photoFinish) return null;
  const rows = sortedStandings(r.standings);
  const me = rows.find((x) => x.isPlayer);
  const won = !r.failed && r.position === 1;
  let margin: number | null = null;
  if (won) margin = rows.find((x) => x.position === 2)?.gap ?? null;
  else if (me) margin = me.gap;
  if (margin !== null && !(margin > 0 && margin < PHOTO_MARGIN_MAX)) margin = null;
  return { won, margin };
}

export function fmtMargin(seconds: number): string { return `${seconds.toFixed(3)}s`; }

// ───────────────────────────── standings table ─────────────────────────────

export interface RowView {
  key: string;
  pos: number;
  tier: Tier;
  pilot: string; // empty when the tag alone says it ("YOU")
  tag: boolean; // show the YOU tag
  craft: string;
  color: string;
  isPlayer: boolean;
  bestLap: string; // "0:51.200" or "—"
  fastestLap: boolean; // quickest lap of the whole race
  time: string; // total time, or "DNF"
  gap: string; // "—" / "+1.234" / "~+12.3" (estimated, DNF)
  dnf: boolean;
}

export function sortedStandings(rows: readonly StandingRow[]): StandingRow[] {
  return rows.map((row, i) => ({ row, i })).sort((a, b) => a.row.position - b.row.position || a.i - b.i).map((x) => x.row);
}

/**
 * Gap text, at most 7 characters (8 with the "~" of an estimate): 3 decimals under 100 s, m:ss.t up to
 * 10 minutes and m:ss beyond, so the column never overflows ("+44:19" instead of "+44:19.4").
 */
export function gapText(seconds: number, estimated = false): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  let body: string;
  if (seconds < 100) body = estimated ? seconds.toFixed(1) : seconds.toFixed(3);
  else if (seconds < 600) body = fmtTime(seconds, estimated ? 0 : 1);
  else body = fmtTime(seconds, 0);
  return `${estimated ? '~' : ''}+${body}`;
}

export function pilotView(row: Pick<StandingRow, 'pilot' | 'isPlayer'>): { name: string; tag: boolean } {
  const name = row.pilot.trim();
  if (!row.isPlayer) return { name, tag: false };
  return { name: name.toUpperCase() === 'YOU' || name === '' ? '' : name, tag: true };
}

export function standingViews(rows: readonly StandingRow[]): RowView[] {
  const fastest = fastestLap(rows);
  return sortedStandings(rows).map((row, i) => {
    const dnf = !(row.totalTime > 0);
    const p = pilotView(row);
    return {
      key: `${row.boat}:${i}`,
      pos: row.position,
      tier: tierForPosition(row.position),
      pilot: p.name,
      tag: p.tag,
      craft: row.boatName,
      color: row.color,
      isPlayer: row.isPlayer,
      bestLap: row.bestLap > 0 ? fmtRaceTime(row.bestLap) : '—',
      fastestLap: fastest > 0 && row.bestLap > 0 && row.bestLap <= fastest + 1e-6,
      time: dnf ? 'DNF' : fmtRaceTime(row.totalTime),
      gap: dnf ? gapText(row.gap, true) : row.position === 1 && row.gap <= 0 ? '—' : gapText(row.gap),
      dnf,
    };
  });
}

/** Row height in reference px. Races use the roomy 34px; championship layouts need space for more panels. */
export function standingsRowHeight(ch: ChampionshipView | null): number {
  if (!ch) return 34;
  if (ch.complete && (ch.unlockedPhantom || ch.playerWon)) return 24;
  return ch.complete ? 28 : 32;
}

// ───────────────────────────── championship ─────────────────────────────

export interface ChampRow {
  rank: number; // competition ranking: equal points share a rank
  pilot: string;
  points: number;
  isPlayer: boolean;
  tied: boolean;
  frac: number; // points / leader's points, 0..1 (for the bar)
}

export function rankChampionship(table: readonly ChampionshipView['table'][number][]): ChampRow[] {
  const sorted = table.map((row, i) => ({ row, i })).sort((a, b) => b.row.points - a.row.points || a.i - b.i).map((x) => x.row);
  const lead = Math.max(1, sorted[0]?.points ?? 1);
  const out: ChampRow[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i]!;
    const prev = out[i - 1];
    const rank = prev && prev.points === row.points ? prev.rank : i + 1;
    out.push({ rank, pilot: row.pilot, points: row.points, isPlayer: row.isPlayer, tied: false, frac: Math.max(0, Math.min(1, row.points / lead)) });
  }
  for (const row of out) row.tied = out.filter((o) => o.rank === row.rank).length > 1;
  return out;
}

export function playerRank(rows: readonly ChampRow[]): number | null {
  return rows.find((r) => r.isPlayer)?.rank ?? null;
}

/** Most championship lines (rows plus "…" markers) the left column can hold on a 720px stage. */
export const CHAMP_MAX_ROWS = 12;

export type ChampItem = { kind: 'row'; row: ChampRow } | { kind: 'more'; count: number };

/**
 * Fits a championship table into `max` lines. Long tables keep the top rows and always the player's own row,
 * and say how many rows were left out with a "more" marker line (never a silent cut).
 */
export function champItems(rows: readonly ChampRow[], max = CHAMP_MAX_ROWS): ChampItem[] {
  const row = (r: ChampRow): ChampItem => ({ kind: 'row', row: r });
  const n = rows.length;
  if (n <= max) return rows.map(row);
  const me = rows.findIndex((r) => r.isPlayer);
  if (me < 0 || me < max - 1) {
    return [...rows.slice(0, max - 1).map(row), { kind: 'more', count: n - (max - 1) }];
  }
  const trailing = n - 1 - me;
  const head = max - 2 - (trailing > 0 ? 1 : 0);
  const out: ChampItem[] = [...rows.slice(0, head).map(row), { kind: 'more', count: me - head }, row(rows[me]!)];
  if (trailing > 0) out.push({ kind: 'more', count: trailing });
  return out;
}

/** Row height of the championship table for a given row count (keeps 12 pilots on a 720px stage). */
export function champRowHeight(count: number): number { return count <= 8 ? 28 : count <= 10 ? 24 : 22; }

export type RoundPip = 'done' | 'todo';

export function roundPips(round: number, rounds: number, complete: boolean): RoundPip[] {
  const n = Math.max(1, Math.min(24, Math.round(rounds)));
  const done = complete ? n : Math.max(0, Math.min(n, Math.round(round)));
  return Array.from({ length: n }, (_, i): RoundPip => (i < done ? 'done' : 'todo'));
}

export interface RewardView {
  kind: 'champion' | 'complete' | 'none';
  headline: string;
  sub: string;
  unlock: boolean;
}

export function rewardView(ch: ChampionshipView | null, rank: number | null): RewardView {
  if (!ch) return { kind: 'none', headline: '', sub: '', unlock: false };
  if (!ch.complete) return { kind: 'none', headline: '', sub: '', unlock: ch.unlockedPhantom };
  const count = ch.table.length;
  if (ch.playerWon) {
    return { kind: 'champion', headline: 'CHAMPION', sub: 'CHAMPIONSHIP COMPLETE', unlock: ch.unlockedPhantom };
  }
  const place = rank === null ? '' : `FINAL STANDING ${rank}${ordinalSuffix(rank).toUpperCase()} OF ${count}`;
  return { kind: 'complete', headline: 'CHAMPIONSHIP COMPLETE', sub: place, unlock: ch.unlockedPhantom };
}

export const UNLOCK_TITLE = 'APEX PHANTOM UNLOCKED';
export const UNLOCK_SUB = 'IRIDESCENT GOLD CHAMPION LIVERY';

// ───────────────────────────── buttons ─────────────────────────────

export type ResultAction = 'raceAgain' | 'nextTrack' | 'changeCraft' | 'continueChampionship' | 'abandonChampionship';

export interface ButtonPlan {
  action: ResultAction;
  label: string;
  variant: 'primary' | 'default' | 'danger';
  /** Needs a second press within the arming window. */
  arm: boolean;
}

export function buttonPlan(ch: ChampionshipView | null): ButtonPlan[] {
  if (ch) {
    const out: ButtonPlan[] = [{ action: 'continueChampionship', label: 'CONTINUE', variant: 'primary', arm: false }];
    if (!ch.complete) out.push({ action: 'abandonChampionship', label: 'ABANDON CHAMPIONSHIP', variant: 'danger', arm: true });
    return out;
  }
  return [
    { action: 'raceAgain', label: 'RACE AGAIN', variant: 'primary', arm: false },
    { action: 'nextTrack', label: 'NEXT TRACK', variant: 'default', arm: false },
    { action: 'changeCraft', label: 'CHANGE CRAFT', variant: 'default', arm: false },
  ];
}

// ───────────────────────────── online results buttons ─────────────────────────────

export type NetResultAction = 'rematch' | 'startRematch' | 'toLobby' | 'leave';

export interface NetButtonPlan {
  action: NetResultAction;
  label: string;
  variant: 'primary' | 'default' | 'danger';
  /** False: shown locked (the host cannot start until the guests are ready). */
  enabled: boolean;
  /** Toggle state of the guest's REMATCH (their ready mark). */
  pressed?: boolean;
}

/** The set and order of buttons depends only on who you are; updates change labels and enabling in place. */
export function netButtonPlan(
  v: Pick<NetResultsView, 'isHost' | 'myReady' | 'canStart' | 'matched'>,
): NetButtonPlan[] {
  const leave: NetButtonPlan = { action: 'leave', label: 'LEAVE', variant: 'danger', enabled: true };
  if (v.isHost) {
    return [
      { action: 'startRematch', label: 'START REMATCH', variant: 'primary', enabled: v.canStart },
      { action: 'toLobby', label: 'BACK TO LOBBY', variant: 'default', enabled: true },
      leave,
    ];
  }
  // In a matched room the next race is on a new random course, so it is no rematch.
  const again = v.matched ? 'NEXT RACE' : 'REMATCH';
  return [
    { action: 'rematch', label: v.myReady ? 'READY \u2713' : again, variant: 'primary', enabled: true, pressed: v.myReady },
    leave,
  ];
}

/** "2 / 3 ready" plus the app's own line ("Waiting for the host", "Reconnecting..."). */
export function netStatusText(v: Pick<NetResultsView, 'readyCount' | 'humanCount' | 'status'>): string {
  const ready = v.humanCount > 1 ? `${Math.max(0, Math.min(v.readyCount, v.humanCount))} / ${v.humanCount} ready` : '';
  return [ready, v.status].filter((part) => part !== '').join('  \u00b7  ');
}

/**
 * First press arms, a second press inside the window confirms; the window then lapses by itself. A second
 * press that lands within `minConfirmMs` of arming is a double tap: it is ignored (stays armed, never
 * confirms and never re-arms), so a stray double tap cannot abandon a championship.
 */
export class ArmGate {
  private armedAt = Number.NEGATIVE_INFINITY;
  constructor(readonly windowMs = 3000, readonly minConfirmMs = 350) {}
  isArmed(nowMs: number): boolean { return nowMs - this.armedAt < this.windowMs; }
  press(nowMs: number): 'armed' | 'confirmed' | 'ignored' {
    if (this.isArmed(nowMs)) {
      if (nowMs - this.armedAt < this.minConfirmMs) return 'ignored';
      this.armedAt = Number.NEGATIVE_INFINITY;
      return 'confirmed';
    }
    this.armedAt = nowMs;
    return 'armed';
  }
  disarm(): void { this.armedAt = Number.NEGATIVE_INFINITY; }
}

// ───────────────────────────── hidden routes ─────────────────────────────

export const SECRETS_LABEL = 'SECRETS';

export interface SecretsView {
  found: number; // hidden routes this profile has found on the course
  total: number; // how many the course has
  fresh: number; // of the found ones, new in this race
  complete: boolean;
  /** "4 / 10" */
  count: string;
  /** "+1 NEW", or '' when none was new this race. */
  freshText: string;
}

const whole = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * The results line for a course's hidden routes: null when the course has none. Bad numbers never show: the count is
 * kept inside 0..total and the new ones inside 0..count.
 */
export function secretsView(total: number, found: number, fresh: number): SecretsView | null {
  const t = whole(total);
  if (t <= 0) return null;
  const f = Math.min(t, whole(found));
  const n = Math.min(f, whole(fresh));
  return { found: f, total: t, fresh: n, complete: f >= t, count: `${f} / ${t}`, freshText: n > 0 ? `+${n} NEW` : '' };
}
