/**
 * The Stormwake Championship (spec 2.7): a fixed itinerary of mixed Race / Ring Slalom / Hazard Gauntlet events over the
 * playable courses, scored against the 11 persistent rivals. Pure data, no THREE.
 *
 * Two itineraries exist. While any of Frostmaw Fjord, Kowloon Deluge and Caldera Abyss is still locked in the catalog the
 * tour is the original one over Solaris Cove and Ironvale Spillway (LEGACY_ITINERARIES). Once all three are playable it is
 * the tour of the five spec courses (FULL_ITINERARIES); Synesthesia Rapids is a bonus course and is not part of it.
 *
 * Race rounds take positions from the real standings. Solo rounds (slalom, gauntlet) have no rivals on the water:
 * their times are synthesized deterministically around the course's medal times (`layout.par`, the same ones the race
 * session awards medals against), in an order set by each rival's skill and seeded noise, and the player's result is
 * ranked among the 12.
 */
import type { IChampionship } from '../core/contracts';
import { clamp, createRng } from '../core/math';
import type {
  BoatClass, BoatId, ChampionshipView, EventMode, Medal, PlayableTrackId, RaceConfig, RaceResults,
} from '../core/types';
import { BOAT_BY_ID } from '../boats/boatCatalog';
import { getTrackLayout } from '../tracks/layouts';
import { TRACK_BY_ID } from '../tracks/trackCatalog';
import { defaultRaceConfig, hashSeed } from './config';
import { PLAYER_PILOT, RIVALS } from './rivals';

export interface RoundDef { track: PlayableTrackId; mode: EventMode }

const r = (track: PlayableTrackId, mode: EventMode): RoundDef => ({ track, mode });

/** The original tour: Solaris Cove and Ironvale Spillway only. Every list ends with a Race and mixes all three event kinds. */
export const LEGACY_ITINERARIES: Readonly<Record<BoatClass, readonly RoundDef[]>> = {
  novice: [r('solaris', 'arcade'), r('ironvale', 'slalom'), r('solaris', 'gauntlet'), r('ironvale', 'arcade')],
  pro: [
    r('solaris', 'arcade'), r('ironvale', 'slalom'), r('ironvale', 'arcade'), r('solaris', 'gauntlet'),
    r('solaris', 'arcade'),
  ],
  expert: [
    r('solaris', 'arcade'), r('ironvale', 'slalom'), r('ironvale', 'arcade'), r('solaris', 'gauntlet'),
    r('solaris', 'slalom'), r('ironvale', 'arcade'),
  ],
};

/**
 * The tour of the five spec courses, in track order (Synesthesia Rapids is a bonus course and stays out). Every class
 * visits all five courses and runs all three event kinds, and every list ends with a Race on Caldera Abyss.
 * Rounds: novice 5, pro 7, expert 9.
 */
export const FULL_ITINERARIES: Readonly<Record<BoatClass, readonly RoundDef[]>> = {
  novice: [
    r('solaris', 'arcade'), r('ironvale', 'slalom'), r('frostmaw', 'gauntlet'), r('kowloon', 'slalom'),
    r('caldera', 'arcade'),
  ],
  pro: [
    r('solaris', 'arcade'), r('ironvale', 'slalom'), r('frostmaw', 'arcade'), r('kowloon', 'gauntlet'),
    r('kowloon', 'arcade'), r('caldera', 'slalom'), r('caldera', 'arcade'),
  ],
  expert: [
    r('solaris', 'arcade'), r('ironvale', 'slalom'), r('ironvale', 'arcade'), r('frostmaw', 'gauntlet'),
    r('frostmaw', 'arcade'), r('kowloon', 'slalom'), r('kowloon', 'arcade'), r('caldera', 'gauntlet'),
    r('caldera', 'arcade'),
  ],
};

/** The courses that must all be playable before the tour widens to FULL_ITINERARIES. */
export const NEW_TOUR_COURSES: readonly PlayableTrackId[] = ['frostmaw', 'kowloon', 'caldera'];

/** True once every course of NEW_TOUR_COURSES is playable in the catalog. */
export const fullTourOpen = (): boolean => NEW_TOUR_COURSES.every((id) => TRACK_BY_ID[id].playable);

/**
 * Round lists per class: the original ones while any of the three newer courses is locked, FULL_ITINERARIES once all
 * of them are playable. Fixed at load, like the catalog.
 */
export const ITINERARIES: Readonly<Record<BoatClass, readonly RoundDef[]>> = fullTourOpen() ? FULL_ITINERARIES : LEGACY_ITINERARIES;

/**
 * Names an itinerary in a saved tour ("solaris:arcade,ironvale:slalom,..."). A save carries the one it was made with, so a
 * tour begun on one list is never carried on over another.
 */
export const itineraryKey = (list: readonly RoundDef[]): string => list.map((x) => `${x.track}:${x.mode}`).join(',');

/** Points for finishing 1st..8th; 9th and below score nothing. */
export const POINTS: readonly number[] = [12, 9, 7, 5, 4, 3, 2, 1];

/**
 * Where the 11 rivals of a solo round stand against the medal times, fastest first: 0 = the gold time, 1 = the silver
 * time, 2 = the bronze time. All are slower than gold, five are inside silver and seven inside bronze, so a gold wins,
 * a silver places 6th or better (3rd to 6th unless it all but made gold) and a bronze 6th to 8th, which still scores.
 */
const RIVAL_MARKS: readonly number[] = [0.02, 0.06, 0.35, 0.58, 0.82, 1.3, 1.7, 2.1, 2.35, 2.65, 3];

const TITLES: Record<BoatClass, string> = {
  novice: 'NOVICE CHAMPIONSHIP',
  pro: 'PRO CHAMPIONSHIP',
  expert: 'EXPERT CHAMPIONSHIP',
};

const VERSION = 1;
const PILOTS = RIVALS.length + 1; // index 0 = the player, 1..11 = rivals in table order
const CLASSES: readonly BoatClass[] = ['novice', 'pro', 'expert'];

export const pointsFor = (position: number): number => POINTS[position - 1] ?? 0;

function roundSeed(seed: number, round: number): number {
  return hashSeed('stormwake-round', seed, round);
}

class Championship implements IChampionship {
  readonly cls: BoatClass;
  readonly boat: BoatId;
  readonly livery: number;
  readonly gold: boolean;
  readonly seed: number;
  readonly itinerary: readonly RoundDef[];
  /** Points per pilot: [0] = player, [1 + i] = RIVALS[i]. */
  readonly points: number[];
  /** Seeds of the rounds already recorded (duplicate guard). */
  readonly recordedSeeds: number[] = [];

  constructor(cls: BoatClass, boat: BoatId, livery: number, gold: boolean, seed: number) {
    this.cls = cls;
    this.boat = boat;
    this.livery = Math.max(0, Math.min(2, Math.floor(livery) || 0));
    this.gold = gold;
    this.seed = seed >>> 0;
    this.itinerary = ITINERARIES[cls];
    this.points = new Array<number>(PILOTS).fill(0);
  }

  get recorded(): number { return this.recordedSeeds.length; }
  get rounds(): number { return this.itinerary.length; }
  get complete(): boolean { return this.recorded >= this.rounds; }

  view(): ChampionshipView {
    const rows: { pilot: string; points: number; isPlayer: boolean; order: number }[] = [
      { pilot: PLAYER_PILOT, points: this.points[0]!, isPlayer: true, order: PILOTS },
    ];
    for (let i = 0; i < RIVALS.length; i++) {
      rows.push({ pilot: RIVALS[i]!.name, points: this.points[i + 1]!, isPlayer: false, order: i });
    }
    // Points descending; a tie goes to the rival (the player must be strictly ahead to win).
    rows.sort((a, b) => b.points - a.points || a.order - b.order);
    const complete = this.complete;
    const mine = this.points[0]!;
    let playerWon = complete;
    for (let i = 1; i < PILOTS && playerWon; i++) if (this.points[i]! >= mine) playerWon = false;
    return {
      title: TITLES[this.cls],
      round: complete ? this.rounds : Math.max(1, this.recorded),
      rounds: this.rounds,
      table: rows.map((x) => ({ pilot: x.pilot, points: x.points, isPlayer: x.isPlayer })),
      complete,
      playerWon,
      unlockedPhantom: complete && playerWon && this.cls !== 'novice',
    };
  }

  nextConfig(): RaceConfig | null {
    if (this.complete) return null;
    const round = this.itinerary[this.recorded]!;
    const cfg = defaultRaceConfig(round.track, round.mode, this.boat, this.livery);
    cfg.goldLivery = this.gold;
    cfg.seed = roundSeed(this.seed, this.recorded);
    return cfg;
  }

  record(results: RaceResults): void {
    if (this.complete) return;
    const round = this.itinerary[this.recorded]!;
    const cfg = results.config;
    if (cfg.mode !== round.mode || cfg.trackId !== round.track) return; // not this round's event
    // Only the exact round on offer (nextConfig() issued its seed); anything else - a retry, a stale duplicate or a
    // foreign result - is ignored, which also keeps every saved game loadable.
    if (cfg.seed !== roundSeed(this.seed, this.recorded)) return;

    const order = round.mode === 'arcade' ? this.raceOrder(results) : this.soloOrder(results, round);
    // order[k] = pilot index finishing in position k + 1
    for (let k = 0; k < order.length; k++) {
      const pilot = order[k]!;
      if (pilot === 0 && results.failed) continue; // a failed race scores nothing
      this.points[pilot] = this.points[pilot]! + pointsFor(k + 1);
    }
    this.recordedSeeds.push(cfg.seed);
  }

  serialize(): string {
    return JSON.stringify({
      v: VERSION, cls: this.cls, boat: this.boat, livery: this.livery, gold: this.gold, seed: this.seed,
      seeds: this.recordedSeeds, points: this.points, it: itineraryKey(this.itinerary),
    });
  }

  // ───────────────────────────── scoring ─────────────────────────────

  /** Pilot indices in finishing order for a race, from the real standings (names) with a skill-based fallback. */
  private raceOrder(results: RaceResults): number[] {
    const rows = results.standings;
    const seen = new Set<number>();
    const order: number[] = [];
    const sorted = rows.slice().sort((a, b) => a.position - b.position);
    for (const row of sorted) {
      const idx = row.isPlayer ? 0 : RIVALS.findIndex((x) => x.name === row.pilot) + 1;
      if (idx < 0 || (!row.isPlayer && idx === 0) || seen.has(idx)) continue;
      seen.add(idx);
      order.push(idx);
    }
    if (seen.has(0) && order.length > 1) return order;
    // No usable standings (e.g. a summary-only result): rank the rivals by skill and put the player at their position.
    const rng = createRng(hashSeed('race-fallback', results.config.seed));
    const rivals = RIVALS.map((x, i) => ({ idx: i + 1, key: (1 - x.skill) + (rng() - 0.5) * 0.3 }))
      .sort((a, b) => a.key - b.key || a.idx - b.idx)
      .map((x) => x.idx);
    const at = clamp(Math.floor(results.position) - 1, 0, rivals.length);
    rivals.splice(at, 0, 0);
    return rivals;
  }

  /** Pilot indices in finishing order for a solo round: the player against synthesized rival times. */
  private soloOrder(results: RaceResults, round: RoundDef): number[] {
    const par = getTrackLayout(round.track).par[round.mode as 'slalom' | 'gauntlet'];
    const [g, s, b] = par;
    const rng = createRng(hashSeed('solo-times', this.seed, this.recorded));
    // Skill plus a little seeded noise decides who is quick today; the marks decide how quick.
    const form = RIVALS.map((x) => 0.2 * (1 - x.skill) + (rng() * 2 - 1) * 0.012);
    const quickest = form.map((_, i) => i).sort((x, y) => form[x]! - form[y]! || x - y);
    const times = new Array<number>(PILOTS).fill(this.effectivePlayerTime(results, par));
    quickest.forEach((rival, rank) => {
      const mark = RIVAL_MARKS[rank]!;
      times[rival + 1] = mark <= 1 ? g + mark * (s - g) : s + (mark - 1) * (b - s);
    });
    if (results.failed) times[0] = Infinity;
    const idx = times.map((_, i) => i);
    idx.sort((a, b) => times[a]! - times[b]! || a - b);
    return idx;
  }

  /**
   * The player's time, nudged inside the band of the medal they actually earned so the rank agrees with it. Without a
   * medal it ranks behind every rival and scores nothing.
   */
  private effectivePlayerTime(results: RaceResults, par: [number, number, number]): number {
    const t = results.totalTime > 0 ? results.totalTime : Infinity;
    const medal: Medal | null = results.medal;
    const [g, s, b] = par;
    const eps = 1e-3;
    if (medal === 'gold') return Math.min(t, g);
    if (medal === 'silver') return clamp(t, g + eps, s);
    if (medal === 'bronze') return clamp(t, s + eps, b);
    return Infinity;
  }
}

export type { Championship };

export function startChampionship(
  cls: BoatClass, boat: BoatId, livery: number, gold: boolean, seed: number,
): IChampionship {
  return new Championship(cls, boat, livery, gold, seed);
}

/**
 * True for a saved tour that is intact but was begun on another course list than today's (a tour begun before the five-course
 * tour opened, say). `loadChampionship` drops it by design; the menu uses this to tell the player so instead of letting
 * the unfinished tour vanish. A tour with no round played, or anything damaged, is not worth a word.
 */
export function isTourFromOlderList(json: string): boolean {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return false;
  }
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  if (d.v !== VERSION || typeof d.cls !== 'string' || !CLASSES.includes(d.cls as BoatClass)) return false;
  if (!Array.isArray(d.seeds) || d.seeds.length === 0) return false;
  const cls = d.cls as BoatClass;
  const made = d.it === undefined ? itineraryKey(LEGACY_ITINERARIES[cls]) : d.it;
  return typeof made === 'string' && made !== itineraryKey(ITINERARIES[cls])
    && (made === itineraryKey(LEGACY_ITINERARIES[cls]) || made === itineraryKey(FULL_ITINERARIES[cls]));
}

const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Restore a serialize()d championship; null for garbage, a foreign version or inconsistent data. */
export function loadChampionship(json: string): IChampionship | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.v !== VERSION) return null;
  if (typeof d.cls !== 'string' || !CLASSES.includes(d.cls as BoatClass)) return null;
  if (typeof d.boat !== 'string' || !Object.prototype.hasOwnProperty.call(BOAT_BY_ID, d.boat)) return null;
  if (!isInt(d.livery, 0, 2) || typeof d.gold !== 'boolean') return null;
  if (!isInt(d.seed, 0, 0xffffffff)) return null;
  const cls = d.cls as BoatClass;
  // The itinerary the tour was made with. A save from before the key existed was made with the original list. A tour made
  // with a list other than today's is dropped (null: the screen then starts a fresh one), never carried on over another.
  const made = d.it === undefined ? itineraryKey(LEGACY_ITINERARIES[cls]) : d.it;
  if (made !== itineraryKey(ITINERARIES[cls])) return null;
  const rounds = ITINERARIES[cls].length;
  if (!Array.isArray(d.seeds) || d.seeds.length > rounds) return null;
  if (!Array.isArray(d.points) || d.points.length !== PILOTS) return null;
  let pointSum = 0;
  for (const p of d.points) {
    if (!isInt(p, 0, POINTS[0]! * rounds)) return null;
    pointSum += p as number;
  }
  let perRound = 0;
  for (const x of POINTS) perRound += x;
  if (pointSum > perRound * d.seeds.length) return null; // more points than the recorded rounds can hand out
  const c = new Championship(cls, d.boat as BoatId, d.livery, d.gold, d.seed);
  for (let i = 0; i < d.seeds.length; i++) {
    if (d.seeds[i] !== roundSeed(c.seed, i)) return null;
    c.recordedSeeds.push(d.seeds[i] as number);
  }
  for (let i = 0; i < PILOTS; i++) c.points[i] = d.points[i] as number;
  return c;
}
