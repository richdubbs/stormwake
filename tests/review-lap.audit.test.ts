/**
 * Course review audit (not part of the normal suite: set REVIEW_AUDIT=1). Plays whole events of the three new courses as a mid-skill
 * keyboard player (tests/support/humanPilot.ts) and writes one JSON line per run to `$REVIEW_AUDIT_OUT/<course>.<tag>.jsonl` and one
 * summary line to the console.
 *
 *   REVIEW_AUDIT=1 REVIEW_TRACKS=frostmaw REVIEW_MODES=arcade,slalom,gauntlet REVIEW_SEEDS=1,2,3 REVIEW_PACE=1 \
 *     REVIEW_OUT=/tmp/review npx vitest run tests/review-lap.audit.test.ts
 *
 * REVIEW_PACE is the fraction of the AI's speed the pilot holds (1 = no governor: the 0.2 s delay and the keyboard alone make a lap
 * about 15-25 percent slower than the AI's), REVIEW_DELAY the reaction delay in seconds, REVIEW_OPP the rivals in arcade (default 11),
 * REVIEW_LAPS the laps (default: the mode's own), REVIEW_BOATS a comma list (default valkyrie).
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { BoatId, EventMode, PlayableTrackId } from '../src/core/types';
import { humanRaceSummary, runHumanRace } from './support/humanPilot';

const ON = process.env.REVIEW_AUDIT === '1';
const OUT = process.env.REVIEW_OUT ?? '/tmp/review';
const TRACKS = (process.env.REVIEW_TRACKS ?? 'frostmaw,kowloon,caldera').split(',') as PlayableTrackId[];
const MODES = (process.env.REVIEW_MODES ?? 'arcade,slalom,gauntlet').split(',') as EventMode[];
const SEEDS = (process.env.REVIEW_SEEDS ?? '1,2,3').split(',').map(Number);
const BOATS = (process.env.REVIEW_BOATS ?? 'valkyrie').split(',') as BoatId[];
const PACE = Number(process.env.REVIEW_PACE ?? '1');
const DELAY = Number(process.env.REVIEW_DELAY ?? '0.2');
const TAG = process.env.REVIEW_TAG ?? 'run';
const OPP = process.env.REVIEW_OPP === undefined ? undefined : Number(process.env.REVIEW_OPP);
const LAPS = process.env.REVIEW_LAPS === undefined ? undefined : Number(process.env.REVIEW_LAPS);
const KEYBOARD = process.env.REVIEW_KEYBOARD !== '0';
const HUMAN = process.env.REVIEW_HUMAN !== '0';

describe.skipIf(!ON)('review audit', () => {
  mkdirSync(OUT, { recursive: true });
  for (const track of TRACKS) {
    for (const mode of MODES) {
      for (const boat of BOATS) {
        for (const seed of SEEDS) {
          it(`${track} ${mode} ${boat} seed ${seed}`, () => {
            const t0 = Date.now();
            const r = runHumanRace({
              track, mode, boat, seed, human: HUMAN, hands: { pace: PACE, delayS: DELAY, keyboard: KEYBOARD },
              ...(OPP !== undefined ? { opponents: OPP } : {}), ...(LAPS !== undefined ? { laps: LAPS } : {}), maxSimS: 520,
            });
            appendFileSync(`${OUT}/${track}.${TAG}.jsonl`, `${JSON.stringify({ ...r, pace: PACE, delay: DELAY, keyboard: KEYBOARD, human: HUMAN, wallMs: Date.now() - t0 })}\n`);
            console.log(`${humanRaceSummary(r)} [${((Date.now() - t0) / 1000).toFixed(0)} s wall]`);
          }, 900_000);
        }
      }
    }
  }
});
