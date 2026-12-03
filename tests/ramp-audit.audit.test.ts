/**
 * Ramp audit (not part of the normal suite: set RAMP_AUDIT=1). Drives every ramp of the chosen courses through a grid
 * of human-like conditions in the real simulation and writes one JSON line per trial to
 * `$RAMP_AUDIT_OUT/<course>.jsonl`. `node scripts/ramp-audit-report.mjs <dir>` turns the lines into tables.
 *
 *   RAMP_AUDIT=1 RAMP_AUDIT_TRACKS=frostmaw,kowloon RAMP_AUDIT_OUT=/tmp/audit npx vitest run tests/ramp-audit.audit.test.ts
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import type { BoatId, PlayableTrackId } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { BEAT_S, PHRASE_BEATS } from '../src/core/beatClock';
import { runRampTrial, type RampTrial } from './support/rampRig';

const ON = process.env.RAMP_AUDIT === '1';
const OUT = process.env.RAMP_AUDIT_OUT ?? '/tmp/ramp-audit';
const TRACKS = (process.env.RAMP_AUDIT_TRACKS ?? 'frostmaw,kowloon,caldera,synesthesia').split(',') as PlayableTrackId[];
const TAG = process.env.RAMP_AUDIT_TAG ?? 'run';
const QUICK = process.env.RAMP_AUDIT_QUICK === '1';

interface Tagged extends RampTrial { group: string }

function trialsFor(track: PlayableTrackId, ramp: number): Tagged[] {
  const def = getTrackLayout(track).ramps[ramp]!;
  const W = def.width;
  const out: Tagged[] = [];
  const add = (group: string, t: Omit<RampTrial, 'track' | 'ramp'>): void => {
    out.push({ ...t, track, ramp, group });
  };
  const speeds = QUICK ? [70, 100, 135] : [60, 70, 85, 100, 120, 135];
  const lanes = QUICK ? [0] : [-0.3 * W, 0, 0.3 * W];
  const heads = QUICK ? [0] : [-8, 0, 8];
  const seeds = QUICK ? [1] : [1, 2];
  const phases = def.beat ? Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8) : [0];

  for (const warm of phases) {
    // A. the main sweep: a human at held speeds, lane and heading errors
    for (const kt of speeds) for (const lane of lanes) for (const hd of heads) for (const seed of seeds) {
      add('human', { speedKt: kt, flatOut: kt >= 135, lane, headingDeg: hd, pilot: 'human', seed, warmS: warm });
    }
    // B. Overdrive
    for (const kt of [100, 135, 160]) for (const seed of [1, 2, 3]) {
      add('overdrive', { speedKt: kt, overdrive: true, pilot: 'human', seed, warmS: warm });
    }
    // C. Surge Vault early, good, late, too late
    for (const v of ['none', 'early', 'good', 'late', 'tooLate'] as const) for (const kt of [85, 135]) for (const seed of [1, 2]) {
      add(`vault-${v}`, { speedKt: kt, flatOut: kt >= 135, vault: v, pilot: 'human', seed, warmS: warm });
    }
    // D. rivals: the same boat and line, not the player's
    for (const kt of [70, 100, 135]) for (const seed of [1, 2, 3]) {
      add('rival', { speedKt: kt, flatOut: kt >= 135, pilot: 'rival', seed, warmS: warm });
    }
    // E. the perfect line
    for (const kt of speeds) add('perfect', { speedKt: kt, flatOut: kt >= 135, pilot: 'perfect', seed: 1, warmS: warm });
    // F. other hulls
    for (const boat of ['ironclad', 'trident', 'spectre', 'sunrunner'] as BoatId[]) for (const kt of [100, 135]) {
      add(`boat-${boat}`, { speedKt: kt, flatOut: kt >= 135, boat, pilot: 'human', seed: 1, warmS: warm });
    }
  }
  return out;
}

describe.skipIf(!ON)('ramp audit', () => {
  mkdirSync(OUT, { recursive: true });
  for (const track of TRACKS) {
    it(`${track}`, { timeout: 3_600_000 }, () => {
      const file = `${OUT}/${track}.${TAG}.jsonl`;
      writeFileSync(file, '');
      const layout = getTrackLayout(track);
      const only = process.env.RAMP_AUDIT_RAMPS ? process.env.RAMP_AUDIT_RAMPS.split(',').map(Number) : null;
      for (let i = 0; i < layout.ramps.length; i++) {
        if (only && !only.includes(i)) continue;
        const lines: string[] = [];
        for (const t of trialsFor(track, i)) {
          const { group, ...trial } = t;
          const r = runRampTrial(trial);
          const { trial: _t, ...rest } = r;
          void _t;
          lines.push(JSON.stringify({
            track, ramp: i, group, kt: t.speedKt, lane: t.lane ?? 0, head: t.headingDeg ?? null, boat: t.boat ?? 'valkyrie',
            seed: t.seed, warm: t.warmS ?? 0, od: !!t.overdrive, vault: t.vault ?? 'none', pilot: t.pilot ?? 'human', ...rest,
          }));
        }
        appendFileSync(file, lines.join('\n') + '\n');
      }
    });
  }
});
