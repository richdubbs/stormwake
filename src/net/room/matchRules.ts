/**
 * The rules of a matched room, which has no host to run it: when its race starts, how long it waits for a player who is
 * not ready, how long its race waits for one who does not load or does not race, and which courses it may pick. Pure:
 * the clock is passed in.
 */
import type { PlayableTrackId } from '../../core/types';
import { TRACKS } from '../../tracks/trackCatalog';
import { RACE_CAP_S, TRACK_IDS } from '../protocol/constants';
import type { RaceRules } from './RaceRun';

export const MATCH = {
  minPlayers: 2,
  /** From the moment everyone is ready to the start of loading. */
  countdownMs: 8000,
  /** After this long with someone ready and someone not, the room takes no newcomers. */
  joinCloseMs: 40_000,
  /** ...and after this long, the players who are not ready are removed. */
  holdMaxMs: 60_000,
  /** The longest the results stay up before the room opens again. */
  resultsMs: 30_000,
  /** A disconnected player's seat outside a race. In one it is held as long as in a private room (HOLD_MS). */
  seatHoldMs: 15_000,
  /** A race with nobody connected ends after this long. */
  emptyRaceMs: 10_000,
  /** The longest a race waits for players to load... */
  loadTimeoutMs: 90_000,
  /** ...and how much longer it waits once only one is still loading. */
  lastLoaderMs: 30_000,
  /** After GO, a racer who covers less than stallMetres of new race distance in stallMs is out of the race. */
  stallMs: 60_000,
  stallMetres: 100,
  /** A race is capped at capGraceS plus the time its laps take at capSpeed m/s: 6 to 8 minutes on today's courses. */
  capGraceS: 60,
  capSpeed: 40,
} as const;

/**
 * How a matched race treats players who hold it up. Strangers share it and nobody can remove anyone, so it waits less
 * than a private race for a player who does not load, retires one who does not race, and ends sooner.
 */
export function matchedRaceRules(laps: number, lapLength: number): RaceRules {
  return {
    loadTimeoutMs: MATCH.loadTimeoutMs,
    lastLoaderMs: MATCH.lastLoaderMs,
    progress: { ms: MATCH.stallMs, metres: MATCH.stallMetres },
    capS: Math.min(RACE_CAP_S, Math.ceil(MATCH.capGraceS + (laps * lapLength) / MATCH.capSpeed)),
  };
}

export type ReadyAction = 'wait' | 'launch' | 'dropUnready';

/**
 * The countdown, and the limit on how long the others can be kept waiting. Call update() on every tick of a room that
 * has no race, with the connected players and how many of them are ready.
 *
 * The wait is measured from when someone was first ready while someone else was not. Everyone becoming ready does not
 * end it: only a launch, too few players or nobody ready does. So readying and un-readying cannot start the minute
 * again, and neither can joining and leaving: the room stops taking newcomers before the minute is up.
 */
export class ReadyClock {
  private startAt: number | null = null;
  private holdSince: number | null = null;
  private someoneUnready = false;

  update(now: number, players: number, ready: number): ReadyAction {
    this.someoneUnready = ready < players;
    if (players < MATCH.minPlayers || ready === 0) this.holdSince = null;
    else if (ready < players) this.holdSince ??= now;

    if (players >= MATCH.minPlayers && ready >= players) {
      this.startAt ??= now + MATCH.countdownMs;
      if (now < this.startAt) return 'wait';
      this.reset();
      return 'launch';
    }
    this.startAt = null;
    return this.holdSince !== null && now - this.holdSince >= MATCH.holdMaxMs ? 'dropUnready' : 'wait';
  }

  get counting(): boolean {
    return this.startAt !== null;
  }

  /** Since when someone ready has been kept waiting, or null while nobody is. */
  get waitingSince(): number | null {
    return this.holdSince;
  }

  /** Whole seconds to the start, at least 1 while counting; 0 when there is no countdown. */
  startsInS(now: number): number {
    return this.startAt === null ? 0 : Math.max(1, Math.ceil((this.startAt - now) / 1000));
  }

  /** Whole seconds until the unready are removed, at least 1; 0 while counting or when nobody is being waited for. */
  waitLeftS(now: number): number {
    if (this.startAt !== null || this.holdSince === null || !this.someoneUnready) return 0;
    return Math.max(1, Math.ceil((this.holdSince + MATCH.holdMaxMs - now) / 1000));
  }

  /** The room has waited so long that a newcomer would hold up players who have waited already. */
  closing(now: number): boolean {
    return this.holdSince !== null && now - this.holdSince >= MATCH.joinCloseMs;
  }

  reset(): void {
    this.startAt = null;
    this.holdSince = null;
    this.someoneUnready = false;
  }
}

/** The courses a matched race may be on: every playable course the protocol can name, in catalog order. */
export function onlineCourses(): PlayableTrackId[] {
  const named: readonly string[] = TRACK_IDS;
  return TRACKS.filter((t) => t.playable && named.includes(t.id)).map((t) => t.id as PlayableTrackId);
}
