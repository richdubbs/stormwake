/**
 * Pure (DOM-free) logic of the track + mode select screen: tab data, number/time formatting, laps per
 * mode, carousel index maths, card poses and the hoverTrack de-duplication. Unit-tested in
 * tests/uiTrackSelect.test.ts; the screen (screens/TrackSelectScreen.ts) only wires these to the DOM.
 */
import type { BoatClass, EventMode, GameMode, Medal, PlayableTrackId, TrackId } from '../../core/types';
import { ITINERARIES } from '../../game/Championship';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import { fmtTime } from '../kit/dom';

// ───────────────────────────── championship tour length ─────────────────────────────

/** Rounds in a tour: each boat class runs its own fixed itinerary (spec 2.7). */
export function championshipRounds(cls: BoatClass): number { return ITINERARIES[cls].length; }

/** "4–6": the shortest to the longest tour, for the course screen (the class is only chosen on the next one). */
export function championshipRoundRange(): string {
  const lengths = Object.values(ITINERARIES).map((list) => list.length);
  const min = Math.min(...lengths), max = Math.max(...lengths);
  return min === max ? String(min) : `${min}–${max}`;
}

/** The courses of the tour in the order it first visits them (every class opens on the same course). */
export function tourCourses(): PlayableTrackId[] {
  const seen: PlayableTrackId[] = [];
  for (const list of Object.values(ITINERARIES)) for (const round of list) if (!seen.includes(round.track)) seen.push(round.track);
  return seen;
}

/** "SOLARIS COVE" -> "Solaris Cove". */
const titleCase = (s: string): string => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
/** "SOLARIS COVE" -> "Solaris". */
const shortCourseName = (id: TrackId): string => titleCase(TRACK_BY_ID[id].name.split(' ')[0]!);

const COUNT_WORDS: readonly string[] = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

/**
 * What the tour covers, for the championship tab: "Solaris and Ironvale" for two courses (as the tour has always said), and
 * "five courses" for more, which does not grow with the tour and never claims the bonus course.
 */
export function tourCoursesText(): string {
  const names = tourCourses().map(shortCourseName);
  if (names.length <= 2) return names.join(' and ');
  return `${COUNT_WORDS[names.length] ?? String(names.length)} courses`;
}

// ───────────────────────────── modes ─────────────────────────────

export interface ModeTab {
  readonly mode: GameMode;
  readonly label: string;
  /** One line shown under the tabs. */
  readonly blurb: string;
}

export const MODE_TABS: readonly ModeTab[] = [
  {
    mode: 'arcade', label: 'ARCADE RACE',
    blurb: '12 craft  ·  3 laps  ·  beat the checkpoint clock',
  },
  {
    mode: 'slalom', label: 'RING SLALOM',
    blurb: '28–36 plasma rings  ·  +2.5s for every miss  ·  solo time attack',
  },
  {
    mode: 'gauntlet', label: 'HAZARD GAUNTLET',
    blurb: 'Mines, fuel drums and drifting debris  ·  solo time trial',
  },
  {
    mode: 'championship', label: 'CHAMPIONSHIP',
    // The course cards do not steer a tour: say so, and name its courses. (The points table has its own tile.)
    blurb: `Fixed tour of ${tourCoursesText()}, starting at ${titleCase(TRACK_BY_ID[tourCourses()[0]!].name)}  ·  ${championshipRoundRange()} rounds by class`,
  },
];

/** The launch button's word. A championship runs its own fixed tour, whatever card is selected. */
export function launchLabel(course: { readonly dropIn?: boolean }, mode: GameMode): 'LAUNCH' | 'DROP IN' | 'START TOUR' {
  if (mode === 'championship') return 'START TOUR';
  return course.dropIn ? 'DROP IN' : 'LAUNCH';
}

export function tabIndexOf(mode: GameMode): number {
  const i = MODE_TABS.findIndex((t) => t.mode === mode);
  return i < 0 ? 0 : i;
}

/** Records are kept per single event; the championship tab shows the arcade record. */
export function eventModeFor(mode: GameMode): EventMode {
  return mode === 'championship' ? 'arcade' : mode;
}

/** Slalom and gauntlet are single-lap time trials; arcade and championship use the catalog lap count. */
export function lapsForMode(mode: GameMode, catalogLaps: number): number {
  return mode === 'slalom' || mode === 'gauntlet' ? 1 : catalogLaps;
}

// ───────────────────────────── formatting ─────────────────────────────

/** 4150 -> "4.15 km". */
export function fmtLengthKm(metres: number): string {
  if (!Number.isFinite(metres) || metres <= 0) return '--.-- km';
  return `${(metres / 1000).toFixed(2)} km`;
}

export const NO_TIME = '--:--.---';

/** 0 (or garbage) means "no record yet". 241.906 -> "4:01.906". */
export function fmtBest(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return NO_TIME;
  return fmtTime(seconds, 3, true);
}

/** Right-hand caption of the best-time tile: the catalog par race time, or the kind of time trial. */
export function parText(mode: GameMode, parTime: string): string {
  if (mode === 'slalom' || mode === 'gauntlet') return 'TIME TRIAL';
  const p = parTime.trim();
  return p === '' || p === '\u2014' || p === '-' ? 'PAR \u2014' : `PAR ${p}`;
}

/** Championship points for 1st, 2nd, 3rd, 4th... (spec 2.7: 12 / 9 / 7 / 5 ...). */
export const CHAMP_POINTS: readonly number[] = [12, 9, 7, 5];

/** [12, 9, 7, 5] -> "12·9·7·5…" */
export function fmtPoints(table: readonly number[] = CHAMP_POINTS): string {
  return `${table.join('\u00b7')}\u2026`;
}

/** "Calving-glacier avalanche on Lap 2; brash ice" -> "Calving-glacier avalanche on Lap 2" */
export function firstClause(text: string): string {
  const i = text.indexOf(';');
  return (i < 0 ? text : text.slice(0, i)).trim();
}

export function fmtLaps(n: number): string {
  return String(Math.max(1, Math.round(n)));
}

export function medalLabel(m: Medal | null): string {
  return m === null ? 'NO MEDAL' : m.toUpperCase();
}

/** "SOLARIS COVE" -> ["SOLARIS", "COVE"]; a single word gives an empty second line. */
export function splitName(name: string): [string, string] {
  const i = name.indexOf(' ');
  return i < 0 ? [name, ''] : [name.slice(0, i), name.slice(i + 1)];
}

/** Minimal record source (SettingsStore satisfies it) so the logic stays testable. */
export interface RecordSource {
  record(track: PlayableTrackId, mode: EventMode): { bestTotal: number; bestLap: number; medal: Medal | null };
}

export interface CourseStats {
  best: number; // seconds, 0 = none
  medal: Medal | null;
}

/** Locked tracks never have records. */
export function courseStats(src: RecordSource, id: TrackId, playable: boolean, mode: GameMode): CourseStats {
  if (!playable) return { best: 0, medal: null };
  const r = src.record(id as PlayableTrackId, eventModeFor(mode));
  return { best: r.bestTotal, medal: r.medal };
}

/** Shrink factor (0..1] that makes `needed` px of text fit into `available` px. */
export function fitRatio(available: number, needed: number, min = 0.55): number {
  if (!(needed > 0) || !(available > 0)) return 1;
  return Math.max(min, Math.min(1, available / needed));
}

// ───────────────────────────── carousel maths ─────────────────────────────

/** Clamped index step: stays put at the ends (the carousel does not wrap). */
export function stepIndex(index: number, dir: -1 | 1, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, index + dir));
}

/** Wrapping step, used for the Q/E (LB/RB) mode bumpers. */
export function wrapIndex(index: number, dir: -1 | 1, count: number): number {
  if (count <= 0) return 0;
  return (((index + dir) % count) + count) % count;
}

export interface CardPose {
  /** CSS scale of the card. */
  scale: number;
  /** Upward lift in reference px. */
  lift: number;
  /** 0 = fully lit .. 1 = darkest overlay. */
  dim: number;
  z: number;
}

/** Selected card is large and raised; neighbours step back. `distance` = |index - selected|. */
export function cardPose(distance: number): CardPose {
  const d = Math.round(Math.abs(distance));
  if (d === 0) return { scale: 1.12, lift: 6, dim: 0, z: 5 };
  if (d === 1) return { scale: 0.96, lift: 0, dim: 0.26, z: 3 };
  return { scale: 0.93, lift: 0, dim: 0.34, z: 2 };
}

/**
 * Horizontal nudge (reference px) of a card so the enlarged selected card at either end of the row does not
 * cover its neighbour's text: only the immediate neighbour of an end card moves, away from it.
 */
export function neighbourShift(index: number, selected: number, count: number, px = 10): number {
  if (count < 2) return 0;
  if (selected === 0 && index === 1) return px;
  if (selected === count - 1 && index === count - 2) return -px;
  return 0;
}

/** Index of the playable track to select when the screen opens: the last hovered one, else the first. */
export function initialCardIndex(ids: readonly TrackId[], lastPlayable: TrackId | null, isPlayable: (id: TrackId) => boolean): number {
  if (lastPlayable !== null) {
    const i = ids.indexOf(lastPlayable);
    if (i >= 0 && isPlayable(lastPlayable)) return i;
  }
  const first = ids.findIndex((id) => isPlayable(id));
  return first < 0 ? 0 : first;
}

// ───────────────────────────── hoverTrack bookkeeping ─────────────────────────────

/**
 * Decides when `actions.hoverTrack` must fire: only for playable tracks, and only when the backdrop
 * would actually change (once per change, once when the screen opens). Locked cards never hover.
 */
export class HoverMemory {
  private hovered: TrackId | null = null;
  private playable: TrackId | null = null;

  /** The screen was (re)opened: the next playable focus announces itself again. */
  reset(): void { this.hovered = null; }

  /** Returns true when hoverTrack(id) has to be called now. */
  take(id: TrackId, playable: boolean): boolean {
    if (!playable) return false;
    this.playable = id;
    if (this.hovered === id) return false;
    this.hovered = id;
    return true;
  }

  /** Last playable track that was focused (kept across openings). */
  get lastPlayable(): TrackId | null { return this.playable; }
}
