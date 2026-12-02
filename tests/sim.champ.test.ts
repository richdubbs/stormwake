import { describe, expect, it } from 'vitest';
import { BOAT_BY_ID, RIVAL_NAMES } from '../src/boats/boatCatalog';
import type { IChampionship } from '../src/core/contracts';
import { TRACKS } from '../src/tracks/trackCatalog';
import type { BoatClass, Medal, PlayableTrackId, RaceConfig, RaceResults, StandingRow } from '../src/core/types';
import {
  FULL_ITINERARIES, ITINERARIES, LEGACY_ITINERARIES, NEW_TOUR_COURSES, POINTS, fullTourOpen, itineraryKey, loadChampionship, startChampionship,
} from '../src/game/Championship';
import { defaultRaceConfig, hashSeed } from '../src/game/config';
import { RIVALS } from '../src/game/rivals';
import { getTrackLayout } from '../src/tracks/layouts';

const CLASSES: BoatClass[] = ['novice', 'pro', 'expert'];
/** The tour in force: the original one while any of Frostmaw, Kowloon and Caldera is locked, the five-course one after. */
const ROUNDS: Record<BoatClass, number> = { novice: ITINERARIES.novice.length, pro: ITINERARIES.pro.length, expert: ITINERARIES.expert.length };

/** The [gold, silver, bronze] times RaceSession awards the medals of a solo event against. */
const parOf = (track: PlayableTrackId, mode: 'slalom' | 'gauntlet'): [number, number, number] => getTrackLayout(track).par[mode];

// ───────────────────────────── fake results ─────────────────────────────

const playerRow = (position: number, time: number): StandingRow => ({
  boat: 0, pilot: 'YOU', boatName: 'VALKYRIE GT', position, totalTime: time, gap: 0, bestLap: 30, color: '#fff', isPlayer: true,
});
const rivalRow = (i: number, position: number, time: number): StandingRow => ({
  boat: i + 1, pilot: RIVALS[i]!.name, boatName: RIVALS[i]!.spec.name, position, totalTime: time, gap: 0, bestLap: 31,
  color: RIVALS[i]!.color, isPlayer: false,
});

/** A race in which the rivals finish in `rivalOrder` (roster indices) and the player takes `playerPos`. */
function raceResults(
  config: RaceConfig, playerPos: number, rivalOrder: number[] = RIVALS.map((_r, i) => i), failed = false,
): RaceResults {
  const rows: StandingRow[] = [];
  let ri = 0;
  for (let pos = 1; pos <= 12; pos++) {
    const t = 100 + pos;
    rows.push(pos === playerPos ? playerRow(pos, failed ? 0 : t) : rivalRow(rivalOrder[ri++]!, pos, t));
  }
  return {
    config, failed, position: playerPos, totalTime: 100 + playerPos, bestLap: 30,
    medal: playerPos === 1 ? 'gold' : playerPos === 2 ? 'silver' : playerPos === 3 ? 'bronze' : null,
    standings: rows, penaltyTime: 0, ringsPassed: 0, ringsTotal: 0, photoFinish: false,
  };
}

/** A slalom / gauntlet result (a single standings row, as the race session produces). */
function soloResults(config: RaceConfig, totalTime: number, medal: Medal | null): RaceResults {
  return {
    config, failed: false, position: 1, totalTime, bestLap: totalTime, medal, standings: [playerRow(1, totalTime)],
    penaltyTime: 0, ringsPassed: config.mode === 'slalom' ? 30 : 0, ringsTotal: config.mode === 'slalom' ? 30 : 0,
    photoFinish: false,
  };
}

/** Record every remaining round with the player winning it (1st in races, gold in solo events). */
function winEverything(c: IChampionship): void {
  for (let cfg = c.nextConfig(); cfg; cfg = c.nextConfig()) {
    c.record(cfg.mode === 'arcade' ? raceResults(cfg, 1) : soloResults(cfg, parOf(cfg.trackId, cfg.mode as 'slalom')[0] - 1, 'gold'));
  }
}

const start = (cls: BoatClass = 'pro', seed = 777): IChampionship => startChampionship(cls, 'barracuda', 2, false, seed);
const pointsOf = (c: IChampionship, pilot: string): number => c.view().table.find((r) => r.pilot === pilot)!.points;

// ───────────────────────────── tests ─────────────────────────────

describe('championship itinerary', () => {
  it('the original tour: 4 / 5 / 6 rounds on Solaris and Ironvale, ends with a Race, mixes every event kind', () => {
    const rounds: Record<BoatClass, number> = { novice: 4, pro: 5, expert: 6 };
    for (const cls of CLASSES) {
      const list = LEGACY_ITINERARIES[cls];
      expect(list).toHaveLength(rounds[cls]);
      expect(list[list.length - 1]!.mode).toBe('arcade');
      const kinds = new Set(list.map((r) => `${r.mode}@${r.track}`));
      for (const k of ['arcade@solaris', 'arcade@ironvale', 'slalom@ironvale', 'gauntlet@solaris']) expect(kinds.has(k), `${cls} ${k}`).toBe(true);
      // only the two courses the tour began with
      expect(list.every((r) => r.track === 'solaris' || r.track === 'ironvale')).toBe(true);
    }
    // the longer tours extend the shorter ones
    expect(LEGACY_ITINERARIES.pro.slice(0, 3).map((r) => r.mode)).toEqual(['arcade', 'slalom', 'arcade']);
  });

  it('the tour of the five spec courses: every class visits all five and runs all three event kinds, ends with a Race', () => {
    const FIVE: PlayableTrackId[] = ['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera'];
    const limit: Record<BoatClass, number> = { novice: 6, pro: 8, expert: 10 };
    for (const cls of CLASSES) {
      const list = FULL_ITINERARIES[cls];
      expect(list.length, `${cls} rounds`).toBeLessThanOrEqual(limit[cls]);
      expect(list.length, `${cls} rounds`).toBeGreaterThanOrEqual(5);
      expect([...new Set(list.map((r) => r.track))].sort(), `${cls} courses`).toEqual([...FIVE].sort()); // Synesthesia is a bonus course
      expect(new Set(list.map((r) => r.mode)), `${cls} modes`).toEqual(new Set(['arcade', 'slalom', 'gauntlet']));
      expect(list[list.length - 1]!.mode, `${cls} last round`).toBe('arcade');
      expect(list[0], `${cls} opens`).toEqual({ track: 'solaris', mode: 'arcade' });
      // sequential: a course is visited in one run of rounds, in track order
      const order = list.map((r) => r.track).filter((t, i, all) => i === 0 || t !== all[i - 1]);
      expect(order, `${cls} track order`).toEqual(FIVE);
    }
    // longer classes never have fewer rounds
    expect(FULL_ITINERARIES.novice.length).toBeLessThanOrEqual(FULL_ITINERARIES.pro.length);
    expect(FULL_ITINERARIES.pro.length).toBeLessThanOrEqual(FULL_ITINERARIES.expert.length);
  });

  it('the tour in force is the original one while any of the three new courses is locked, the five-course one when all are open', () => {
    const allOpen = NEW_TOUR_COURSES.every((id) => TRACKS.find((t) => t.id === id)!.playable);
    expect(fullTourOpen()).toBe(allOpen);
    expect(ITINERARIES).toBe(allOpen ? FULL_ITINERARIES : LEGACY_ITINERARIES);
    // every round of the tour in force is on a playable course
    for (const cls of CLASSES) for (const r of ITINERARIES[cls]) expect(TRACKS.find((t) => t.id === r.track)!.playable, `${cls} ${r.track}`).toBe(true);
  });

  it('a tour saved with the original list loads while it is the tour in force, and is dropped (not carried over) when it is not', () => {
    for (const cls of CLASSES) {
      const c = startChampionship(cls, 'valkyrie', 0, false, 99);
      c.record(raceResults(c.nextConfig()!, 1));
      const saved = JSON.parse(c.serialize()) as Record<string, unknown>;
      expect(saved.it).toBe(itineraryKey(ITINERARIES[cls]));
      // a save from before the key existed (no `it`) was made with the original list
      const old = { ...saved };
      delete old.it;
      const legacyInForce = ITINERARIES === LEGACY_ITINERARIES;
      expect(loadChampionship(JSON.stringify(old)) !== null, `${cls} old save`).toBe(legacyInForce);
      // a save made with the five-course list loads only when that list is in force
      const fullKey = itineraryKey(FULL_ITINERARIES[cls]);
      expect(loadChampionship(JSON.stringify({ ...saved, it: fullKey })) !== null, `${cls} full-tour save`).toBe(!legacyInForce);
      // a save that names some other list never loads
      expect(loadChampionship(JSON.stringify({ ...saved, it: 'solaris:arcade' }))).toBeNull();
      expect(loadChampionship(JSON.stringify({ ...saved, it: 7 }))).toBeNull();
    }
  });

  it('view() before the first round: 12 pilots on 0 points, round 1, not complete', () => {
    const c = start('expert');
    const v = c.view();
    expect(v.title).toBe('EXPERT CHAMPIONSHIP');
    expect(v.rounds).toBe(ITINERARIES.expert.length);
    expect(v.round).toBe(1);
    expect(v.complete).toBe(false);
    expect(v.playerWon).toBe(false);
    expect(v.unlockedPhantom).toBe(false);
    expect(v.table).toHaveLength(12);
    expect(v.table.every((r) => r.points === 0)).toBe(true);
    expect(v.table.filter((r) => r.isPlayer)).toHaveLength(1);
    expect(v.table.find((r) => r.isPlayer)!.pilot).toBe('YOU');
    expect(v.table.map((r) => r.pilot).sort()).toEqual(['YOU', ...RIVAL_NAMES].sort());
    expect(startChampionship('novice', 'valkyrie', 0, false, 1).view().title).toBe('NOVICE CHAMPIONSHIP');
    expect(startChampionship('pro', 'valkyrie', 0, false, 1).view().title).toBe('PRO CHAMPIONSHIP');
  });
});

describe('championship configs', () => {
  it('nextConfig() builds each round with defaultRaceConfig, the gold flag and a per-round seed', () => {
    const c = startChampionship('pro', 'trident', 1, true, 31337);
    const seeds = new Set<number>();
    ITINERARIES.pro.forEach((round, i) => {
      const cfg = c.nextConfig()!;
      const base = defaultRaceConfig(round.track, round.mode, 'trident', 1);
      expect(cfg).toEqual({ ...base, goldLivery: true, seed: cfg.seed });
      expect(cfg.seed).not.toBe(base.seed);
      expect(Number.isInteger(cfg.seed) && cfg.seed >= 0).toBe(true);
      seeds.add(cfg.seed);
      // asking twice gives the same thing (pure)
      expect(c.nextConfig()).toEqual(cfg);
      expect(cfg.mode === 'arcade' ? cfg.opponents : cfg.opponents).toBe(cfg.mode === 'arcade' ? 11 : 0);
      expect(cfg.attract).toBe(false);
      expect(cfg.checkpointTimer).toBe(cfg.mode === 'arcade');
      expect(cfg.laps).toBe(cfg.mode === 'arcade' ? TRACKS.find((t) => t.id === cfg.trackId)!.laps : 1);
      c.record(cfg.mode === 'arcade' ? raceResults(cfg, 3) : soloResults(cfg, 70, 'silver'));
      expect(c.view().round).toBe(i + 1);
    });
    expect(seeds.size).toBe(ITINERARIES.pro.length);
    expect(c.nextConfig()).toBeNull();
  });

  it('the same championship seed gives the same round seeds; another seed gives others', () => {
    const seeds = (seed: number) => {
      const c = start('novice', seed);
      const out: number[] = [];
      for (let cfg = c.nextConfig(); cfg; cfg = c.nextConfig()) { out.push(cfg.seed); c.record(cfg.mode === 'arcade' ? raceResults(cfg, 4) : soloResults(cfg, 80, null)); }
      return out;
    };
    expect(seeds(5)).toEqual(seeds(5));
    expect(seeds(5)).not.toEqual(seeds(6));
  });

  it('defaultRaceConfig: laps from the catalog (3 in arcade, 1 solo), clock and rivals for arcade only', () => {
    const a = defaultRaceConfig('ironvale', 'arcade', 'spectre', 2);
    expect(a).toMatchObject({
      trackId: 'ironvale', mode: 'arcade', playerBoat: 'spectre', playerLivery: 2, goldLivery: false, laps: 3,
      checkpointTimer: true, opponents: 11, attract: false,
    });
    for (const mode of ['slalom', 'gauntlet'] as const) {
      expect(defaultRaceConfig('solaris', mode, 'valkyrie', 0)).toMatchObject({ laps: 1, checkpointTimer: false, opponents: 0, attract: false, goldLivery: false });
    }
    // seeds are deterministic hashes of the arguments, and differ with them
    expect(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0).seed).toBe(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0).seed);
    expect(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0).seed).not.toBe(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 1).seed);
    expect(defaultRaceConfig('solaris', 'arcade', 'valkyrie', 0).seed).not.toBe(defaultRaceConfig('ironvale', 'arcade', 'valkyrie', 0).seed);
    expect(hashSeed('a', 1)).not.toBe(hashSeed('a', 2));
    expect(defaultRaceConfig('solaris', 'slalom', 'phantom', 0).playerBoat).toBe('phantom');
    expect(BOAT_BY_ID.phantom.unlockable).toBe(true);
  });
});

describe('championship scoring', () => {
  it('awards 12, 9, 7, 5, 4, 3, 2, 1 then 0 by finishing position in a race', () => {
    expect(POINTS).toEqual([12, 9, 7, 5, 4, 3, 2, 1]);
    for (let pos = 1; pos <= 12; pos++) {
      const c = start('novice');
      c.record(raceResults(c.nextConfig()!, pos));
      expect(pointsOf(c, 'YOU'), `P${pos}`).toBe(POINTS[pos - 1] ?? 0);
      // the rivals fill the other positions in roster order
      const order = RIVALS.map((r) => r.name);
      let ri = 0;
      for (let p = 1; p <= 12; p++) {
        if (p === pos) continue;
        expect(pointsOf(c, order[ri]!), `P${pos} rival ${ri}`).toBe(POINTS[p - 1] ?? 0);
        ri++;
      }
    }
  });

  it('matches rivals by name, so any finishing order is honoured', () => {
    const c = start('novice');
    const order = [10, 4, 7, 0, 1, 2, 3, 5, 6, 8, 9];
    c.record(raceResults(c.nextConfig()!, 6, order));
    expect(pointsOf(c, RIVALS[10]!.name)).toBe(12);
    expect(pointsOf(c, RIVALS[4]!.name)).toBe(9);
    expect(pointsOf(c, RIVALS[7]!.name)).toBe(7);
    expect(pointsOf(c, RIVALS[0]!.name)).toBe(5);
    expect(pointsOf(c, RIVALS[1]!.name)).toBe(4);
    expect(pointsOf(c, 'YOU')).toBe(3);
  });

  it('a race the player failed scores nothing for the player', () => {
    const c = start('novice');
    c.record(raceResults(c.nextConfig()!, 1, undefined, true));
    expect(pointsOf(c, 'YOU')).toBe(0);
    expect(pointsOf(c, RIVALS[0]!.name)).toBe(9);
  });

  it('solo rounds rank the player among 12 synthesized rival times', () => {
    const slalom = (medal: Medal | null, time: number): number => {
      const c = start('novice');
      c.record(raceResults(c.nextConfig()!, 12)); // round 1 (race) out of the way
      const cfg = c.nextConfig()!;
      expect(cfg.mode).toBe('slalom');
      const before = c.view().table.reduce((a, r) => a + r.points, 0);
      c.record(soloResults(cfg, time, medal));
      const after = c.view().table.reduce((a, r) => a + r.points, 0);
      // the 12 pilots share the usual points pool of one round
      expect(after - before).toBe(POINTS.reduce((a, b) => a + b, 0));
      return pointsOf(c, 'YOU') - 0;
    };
    const [g, s, b] = parOf('ironvale', 'slalom');
    expect(slalom('gold', g - 1)).toBe(12); // a gold time beats every rival
    expect(slalom('gold', g)).toBe(12);
    const silver = slalom('silver', (g + s) / 2);
    expect(silver).toBeGreaterThan(0);
    expect(silver).toBeLessThan(12);
    const bronze = slalom('bronze', (s + b) / 2);
    expect(bronze).toBeLessThanOrEqual(silver);
    expect(slalom(null, b * 1.5)).toBe(0); // no medal: last
    // better times never score worse
    expect(slalom('gold', g - 1)).toBeGreaterThanOrEqual(silver);
    expect(silver).toBeGreaterThanOrEqual(bronze);
  });

  it('every medal earned on the layout pars scores, and a slower time never scores more', { timeout: 300_000 }, () => {
    // Every (track, mode) solo round of every tour, judged against the same layout.par the race session uses.
    // The tours now run 5, 7 and 9 rounds and each score replays the rounds before it, so this takes far over 30 s on a
    // busy PC. Only the time limit changed; no assertion did.
    let checked = 0;
    for (const cls of CLASSES) {
      ITINERARIES[cls].forEach((round, at) => {
        if (round.mode === 'arcade') return;
        const [g, s, b] = parOf(round.track, round.mode);
        for (const seed of [1, 99, 777, 31337, 20240229]) {
          /** Points the player takes in round `at` for a time of `t` seconds, with the medal the race would award. */
          const score = (t: number): number => {
            const c = start(cls, seed);
            for (let k = 0; k < at; k++) c.record(resFor(c.nextConfig()!));
            const before = pointsOf(c, 'YOU');
            const medal: Medal | null = t <= g ? 'gold' : t <= s ? 'silver' : t <= b ? 'bronze' : null;
            c.record(soloResults(c.nextConfig()!, t, medal));
            return pointsOf(c, 'YOU') - before;
          };
          const tag = `${cls} ${round.track} ${round.mode} seed ${seed}`;
          let last = Infinity;
          for (let t = g - 1; t <= b + 8; t += 0.05) {
            const p = score(t);
            expect(p, `${tag}: ${t.toFixed(2)} s scores more than a faster time`).toBeLessThanOrEqual(last);
            last = p;
          }
          expect(score(g), `${tag} gold limit`).toBe(POINTS[0]);
          // silver: 3rd..6th for all but the very best of the band; the limit still pays
          expect(score(g + 0.25 * (s - g)), `${tag} good silver`).toBeLessThanOrEqual(POINTS[2]!);
          expect(score(g + 0.25 * (s - g)), `${tag} good silver`).toBeGreaterThanOrEqual(POINTS[3]!);
          expect(score(s), `${tag} silver limit`).toBe(POINTS[5]);
          // bronze: 6th..8th, never 9th (which pays nothing)
          expect(score(s + 0.01), `${tag} best bronze`).toBeLessThanOrEqual(POINTS[5]!);
          expect(score(b), `${tag} bronze limit`).toBeGreaterThanOrEqual(POINTS[7]!);
          expect(score(b + 0.01), `${tag} no medal`).toBe(0);
          checked++;
        }
      });
    }
    expect(checked).toBeGreaterThanOrEqual(25);
  });

  it('solo times are deterministic: same championship, same rounds, same table', () => {
    const play = () => {
      const c = start('pro', 99);
      c.record(raceResults(c.nextConfig()!, 5));
      c.record(soloResults(c.nextConfig()!, 70, 'silver'));
      return JSON.stringify(c.view().table);
    };
    expect(play()).toBe(play());
  });

  it('record() is idempotent per round and ignores results of another event', () => {
    const c = start('pro');
    const cfg = c.nextConfig()!;
    const r = raceResults(cfg, 2);
    c.record(r);
    c.record(r);
    c.record(raceResults(cfg, 2));
    expect(pointsOf(c, 'YOU')).toBe(9);
    expect(c.view().round).toBe(1);
    // a result of a different mode / track than the round on offer is not this round
    c.record(soloResults(defaultRaceConfig('solaris', 'gauntlet', 'barracuda', 2), 60, 'gold'));
    expect(pointsOf(c, 'YOU')).toBe(9);
    c.record(raceResults(defaultRaceConfig('ironvale', 'arcade', 'barracuda', 2), 1));
    expect(pointsOf(c, 'YOU')).toBe(9);
    // the next round records normally
    const cfg2 = c.nextConfig()!;
    expect(cfg2.seed).not.toBe(cfg.seed);
    c.record(soloResults(cfg2, 90, null));
    expect(c.view().round).toBe(2);
  });

  it('keeps the table sorted by points; a tie puts the rival first', () => {
    const c = start('pro');
    c.record(raceResults(c.nextConfig()!, 2)); // Vance 12, YOU 9, Kurosawa 7 ...
    const t = c.view().table;
    expect(t.map((r) => r.points)).toEqual([...t.map((r) => r.points)].sort((a, b) => b - a));
    expect(t[0]).toMatchObject({ pilot: 'Vance', points: 12 });
    expect(t[1]).toMatchObject({ pilot: 'YOU', points: 9, isPlayer: true });
  });
});

describe('championship result: winner, Phantom unlock, completion', () => {
  it('a perfect Pro / Expert tour wins and unlocks the Apex Phantom; Novice wins but unlocks nothing', () => {
    for (const cls of CLASSES) {
      const c = start(cls);
      winEverything(c);
      const v = c.view();
      expect(v.complete).toBe(true);
      expect(v.round).toBe(ROUNDS[cls]);
      expect(v.playerWon).toBe(true);
      expect(v.unlockedPhantom).toBe(cls !== 'novice');
      expect(v.table[0]).toMatchObject({ pilot: 'YOU', isPlayer: true });
      expect(v.table[0]!.points).toBe(12 * ROUNDS[cls]);
      expect(c.nextConfig()).toBeNull();
      // nothing changes after completion
      c.record(raceResults(defaultRaceConfig('solaris', 'arcade', 'barracuda', 2), 12));
      expect(c.view()).toEqual(v);
    }
  });

  it('finishing second overall is not a win', () => {
    const c = start('expert');
    for (let cfg = c.nextConfig(); cfg; cfg = c.nextConfig()) {
      c.record(cfg.mode === 'arcade' ? raceResults(cfg, 2) : soloResults(cfg, parOf(cfg.trackId, cfg.mode as 'slalom')[0] * 1.05, 'silver'));
    }
    const v = c.view();
    expect(v.complete).toBe(true);
    expect(v.table[0]!.pilot).toBe('Vance');
    expect(v.playerWon).toBe(false);
    expect(v.unlockedPhantom).toBe(false);
  });

  it('a tie on points is not a win: the player must have strictly the most', () => {
    const c = start('pro');
    winEverything(c);
    expect(c.view().playerWon).toBe(true);
    // doctor the save: the player level with the best rival (never more points in total than were handed out)
    const data = JSON.parse(c.serialize()) as { points: number[] };
    const best = Math.max(...data.points.slice(1));
    const bestIdx = data.points.indexOf(best, 1);
    data.points[0] = best;
    const tied = loadChampionship(JSON.stringify(data))!;
    const v = tied.view();
    expect(v.complete).toBe(true);
    expect(v.playerWon).toBe(false);
    expect(v.unlockedPhantom).toBe(false);
    expect(v.table[0]).toMatchObject({ pilot: RIVALS[bestIdx - 1]!.name, points: best }); // the tie is shown against the player
    expect(v.table[1]).toMatchObject({ pilot: 'YOU', isPlayer: true });
    // one point more for the player and it is a win again
    data.points[0] = best + 1;
    expect(loadChampionship(JSON.stringify(data))!.view().playerWon).toBe(true);
  });
});

describe('championship persistence', () => {
  it('serialize / load round-trips at every stage and the restored tour carries on identically', () => {
    for (const cls of CLASSES) {
      const c = startChampionship(cls, 'kraken', 1, true, 20240229);
      let guard = 0;
      for (;;) {
        const json = c.serialize();
        expect(typeof json).toBe('string');
        const back = loadChampionship(json)!;
        expect(back).not.toBeNull();
        expect(back.view()).toEqual(c.view());
        expect(back.nextConfig()).toEqual(c.nextConfig());
        expect(back.serialize()).toBe(json);
        const cfg = c.nextConfig();
        if (!cfg) break;
        const res = cfg.mode === 'arcade' ? raceResults(cfg, 1 + (guard % 5)) : soloResults(cfg, parOf(cfg.trackId, cfg.mode as 'slalom')[1], 'silver');
        c.record(res);
        back.record(res);
        expect(back.view()).toEqual(c.view());
        if (++guard > 12) throw new Error('runaway');
      }
    }
  });

  it('restores the configuration of the tour (craft, livery, gold, class)', () => {
    const c = startChampionship('expert', 'spectre', 2, true, 5);
    const back = loadChampionship(c.serialize())!;
    const cfg = back.nextConfig()!;
    expect(cfg).toMatchObject({ playerBoat: 'spectre', playerLivery: 2, goldLivery: true });
    expect(back.view().title).toBe('EXPERT CHAMPIONSHIP');
  });

  it('a restored championship still guards against recording a finished round twice', () => {
    const c = start('pro');
    const cfg = c.nextConfig()!;
    const res = raceResults(cfg, 1);
    c.record(res);
    const back = loadChampionship(c.serialize())!;
    back.record(res);
    expect(pointsOf(back, 'YOU')).toBe(12);
  });

  it('garbage, foreign versions and tampered data load as null', () => {
    const good = JSON.parse(start('pro').serialize()) as Record<string, unknown>;
    const bad: (string | unknown)[] = [
      '', 'not json', '{', '[]', 'null', '42', '"x"', '{}', '{"v":1}',
      { ...good, v: 2 }, { ...good, v: 0 }, { ...good, cls: 'legend' }, { ...good, cls: 7 }, { ...good, boat: 'yacht' },
      { ...good, boat: 'toString' }, { ...good, livery: 3 }, { ...good, livery: -1 }, { ...good, livery: 0.5 },
      { ...good, gold: 'yes' }, { ...good, seed: 'abc' }, { ...good, seed: -4 }, { ...good, seed: 1.5 },
      { ...good, points: [1, 2, 3] }, { ...good, points: new Array(12).fill(-1) }, { ...good, points: new Array(12).fill('x') },
      { ...good, points: new Array(12).fill(1000) }, { ...good, seeds: 'x' }, { ...good, seeds: [1, 2, 3, 4, 5, 6, 7] },
      { ...good, seeds: [123] }, { ...good, points: undefined },
    ];
    for (const b of bad) {
      const json = typeof b === 'string' ? b : JSON.stringify(b);
      expect(loadChampionship(json), json.slice(0, 60)).toBeNull();
    }
    // the untouched save loads
    expect(loadChampionship(JSON.stringify(good))).not.toBeNull();
  });

  it('serialize() output is plain JSON data', () => {
    const c = start('novice');
    c.record(raceResults(c.nextConfig()!, 3));
    const data = JSON.parse(c.serialize()) as Record<string, unknown>;
    expect(data.v).toBe(1);
    expect(data.cls).toBe('novice');
    expect(Array.isArray(data.points)).toBe(true);
    expect((data.points as number[])[0]).toBe(7);
  });
});

const resFor = (cfg: RaceConfig): RaceResults =>
  cfg.mode === 'arcade' ? raceResults(cfg, 1) : soloResults(cfg, parOf(cfg.trackId, cfg.mode as 'slalom')[0] - 1, 'gold');

describe('review fixes: only the offered round counts, saves always reload', () => {
  it('a foreign result with the right track and mode but another seed is ignored and the save still loads', () => {
    const c = start('pro');
    const offered = c.nextConfig()!;
    const foreign = { ...offered, seed: (offered.seed + 1) >>> 0 };
    c.record(resFor(foreign));
    expect(c.view().table[0]!.points).toBe(0);
    expect(loadChampionship(c.serialize())).not.toBeNull();
    c.record(resFor(offered));
    expect(c.view().round).toBe(1);
    expect(loadChampionship(c.serialize())).not.toBeNull();
  });

  it('an out-of-range livery is normalised so the save reloads', () => {
    const c = startChampionship('pro', 'barracuda', 7, false, 5);
    expect(loadChampionship(c.serialize())).not.toBeNull();
  });

  it('a save that hands out more points than the recorded rounds can is rejected', () => {
    const c = start('pro');
    const data = JSON.parse(c.serialize()) as { points: number[] };
    data.points = data.points.map(() => 60);
    expect(loadChampionship(JSON.stringify(data))).toBeNull();
  });
});
