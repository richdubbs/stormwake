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
import { cornerLimitKt, flightFaults, runRampTrial, VAULT_FEEDERS, type RampTrial } from './support/rampRig';

const ON = process.env.RAMP_AUDIT === '1';
const OUT = process.env.RAMP_AUDIT_OUT ?? '/tmp/ramp-audit';
const TRACKS = (process.env.RAMP_AUDIT_TRACKS ?? 'frostmaw,kowloon,caldera,synesthesia').split(',') as PlayableTrackId[];
const TAG = process.env.RAMP_AUDIT_TAG ?? 'run';
const QUICK = process.env.RAMP_AUDIT_QUICK === '1';

interface Tagged extends RampTrial { group: string; vmax: number }

function trialsFor(track: PlayableTrackId, ramp: number): Tagged[] {
  const def = getTrackLayout(track).ramps[ramp]!;
  const W = def.width;
  const out: Tagged[] = [];
  const add = (group: string, t: Omit<RampTrial, 'track' | 'ramp'>): void => {
    out.push({ ...t, track, ramp, group, vmax });
  };
  // The corner before the ramp caps the honest approach speed (a hull flat out into a corner it cannot take hits the wall).
  const vmax = Math.floor(cornerLimitKt(track, ramp));
  const cap = (kt: number): number => Math.min(kt, Math.max(60, vmax));
  const flat = (kt: number): boolean => kt >= 135 && vmax >= 135;
  const uniq = (a: number[]): number[] => [...new Set(a)];
  const speeds = uniq((QUICK ? [70, 100, 135] : [60, 70, 85, 100, 120, 135]).map(cap));
  const lanes = QUICK ? [0] : [-0.3 * W, 0, 0.3 * W];
  const heads = QUICK ? [0] : [-8, 0, 8];
  const seeds = QUICK ? [1] : [1, 2];
  const phases = def.beat ? Array.from({ length: 8 }, (_, i) => (i * PHRASE_BEATS * BEAT_S) / 8) : [0];

  for (const warm of phases) {
    // A. the main sweep: a human at held speeds, lane and heading errors. On a feeder that needs the Surge Vault the sweep
    // presses it (and steers for the secret); the same grid without it is the group 'plain', an ordinary jump
    const press = VAULT_FEEDERS[`${track}:${ramp}`];
    for (const kt of speeds) for (const lane of lanes) for (const hd of heads) for (const seed of seeds) {
      const t = { speedKt: kt, flatOut: flat(kt), lane, headingDeg: hd, pilot: 'human' as const, seed, warmS: warm };
      add('human', press === undefined ? t : { ...t, vaultPressS: press });
      if (press !== undefined) add('plain', t);
    }
    // B. Overdrive
    for (const kt of uniq([100, 135, 160].map(cap))) for (const seed of [1, 2, 3]) {
      add('overdrive', { speedKt: kt, overdrive: true, pilot: 'human', seed, warmS: warm });
    }
    // C. Surge Vault early, good, late, too late
    for (const v of ['none', 'early', 'good', 'late', 'tooLate'] as const) for (const kt of uniq([85, 135].map(cap))) for (const seed of [1, 2]) {
      add(`vault-${v}`, { speedKt: kt, flatOut: flat(kt), vault: v, pilot: 'human', seed, warmS: warm });
    }
    // D. rivals: the same boat and line, not the player's
    for (const kt of uniq([70, 100, 135].map(cap))) for (const seed of [1, 2, 3]) {
      add('rival', { speedKt: kt, flatOut: flat(kt), pilot: 'rival', seed, warmS: warm });
    }
    // E. the perfect line
    for (const kt of speeds) add('perfect', { speedKt: kt, flatOut: flat(kt), pilot: 'perfect', seed: 1, warmS: warm });
    // F. other hulls
    for (const boat of ['ironclad', 'trident', 'spectre', 'sunrunner'] as BoatId[]) for (const kt of uniq([100, 135].map(cap))) {
      add(`boat-${boat}`, { speedKt: kt, flatOut: flat(kt), boat, pilot: 'human', seed: 1, warmS: warm });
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
          const { group, vmax, ...trial } = t;
          const r = runRampTrial(trial);
          const { trial: _t, ...rest } = r;
          void _t;
          lines.push(JSON.stringify({
            track, ramp: i, group, kt: t.speedKt, lane: t.lane ?? 0, head: t.headingDeg ?? null, boat: t.boat ?? 'valkyrie',
            seed: t.seed, vmax, warm: t.warmS ?? 0, od: !!t.overdrive, vault: t.vault ?? 'none', pilot: t.pilot ?? 'human', ...rest,
            faults: flightFaults(r),
          }));
        }
        appendFileSync(file, lines.join('\n') + '\n');
      }
    });
  }
});
