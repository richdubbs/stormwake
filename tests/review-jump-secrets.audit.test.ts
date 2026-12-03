/**
 * Course review part 2a, measurement only (set REVIEW_AUDIT=1): how forgiving are the three JUMP-ONLY secret entrances to a human
 * hand? Each is reached by driving the main loop at a feeder ramp and being thrown onto a ledge: the Frostmaw Ice-Bridge Vault (ramp
 * plus a timed Surge Vault), the Kowloon Shopping Atrium Skylight and the Caldera Geyser Ledge (ramp alone). The scripted pilot of the
 * secrets tests steers for the ramp's lane `aimU`; here the lane is moved off the ramp's centre line a metre at a time, at several
 * approach speeds and for three hulls, and the table shows which lanes still land on the ledge. A person hits the ramp's lane within
 * a few metres at best, and holds a speed no better than the AI's.
 *
 * Output: one line per (course, hull, speed) with the offsets (m, + right) that landed on the route, and for the Vault the press
 * offsets (m from the ramp's centre) at the ramp's own lane. No ramp is changed by this file.
 */
import { describe, it } from 'vitest';
import type { BoatId, PlayableTrackId } from '../src/core/types';
import { createRig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { drivePilot, type PilotResult } from '../src/tracks/layouts/ride/routeBuild';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';

const ON = process.env.REVIEW_AUDIT === '1';
const HULLS: BoatId[] = (process.env.REVIEW_BOATS ?? 'barracuda,valkyrie,spectre').split(',') as BoatId[];
const SPEEDS = (process.env.REVIEW_SPEEDS ?? '70,95,120,140').split(',').map(Number);
const OFFSETS = Array.from({ length: 17 }, (_, i) => i - 8);
const TRACKS = (process.env.REVIEW_TRACKS ?? 'frostmaw,kowloon,caldera').split(',') as PlayableTrackId[];
/** The approach each course's own secrets test drives: metres before the entry to start, metres before it to turn for the route. */
const APPROACH: Record<string, { approachM: number; turnInM: number }> = {
  frostmaw: { approachM: 130, turnInM: 60 }, kowloon: { approachM: 150, turnInM: 70 }, caldera: { approachM: 110, turnInM: 0 },
};

interface Target { track: PlayableTrackId; name: string; branch: number; vault: boolean }

function targets(): Target[] {
  const out: Target[] = [];
  for (const track of TRACKS) {
    const layout = getTrackLayout(track);
    layout.branches.forEach((b, i) => {
      if (b.secret?.feederRamps?.length) out.push({ track, name: b.name, branch: i, vault: /Vault/.test(b.name) && track === 'frostmaw' });
    });
  }
  return out;
}

describe.skipIf(!ON)('jump-only secret entrances, human forgiveness', () => {
  for (const t of targets()) {
    it(`${t.track} ${t.name}`, () => {
      const layout = getTrackLayout(t.track);
      const feeder = layout.ramps[layout.branches[t.branch]!.secret!.feederRamps![0]!]!;
      const info = `feeder ramp s ${feeder.s} u ${feeder.u} width ${feeder.width} length ${feeder.length} height ${feeder.height}`;
      const lines: string[] = [`${t.track} ${t.name}: ${info}`];
      const attempt = (boat: BoatId, kt: number, off: number, at: number | null): PilotResult => {
        const rig = createRig({ layout, boats: [boat], waves: TRACK_BY_ID[t.track].waves });
        rig.boats[0]!.fuel = 4;
        let pressed = -1;
        return drivePilot(rig, {
          boat, kt, route: t.branch, start: 'main', ...APPROACH[t.track]!, aimU: feeder.u + off, maxSeconds: 40,
          onTick: (tick, rg) => {
            // only the Vault's press is ours: the other courses' pilots press the jump themselves where the ramp wants it
            if (at === null) return;
            const c = rg.boats[0]!.cursor;
            if (at !== null && pressed < 0 && c.branch === 0 && c.mainS > feeder.s + at) pressed = tick;
            rg.inputs[0]!.jump = pressed >= 0 && tick - pressed < 42;
          },
        });
      };
      for (const boat of HULLS) {
        for (const kt of SPEEDS) {
          const row: string[] = [];
          for (const off of OFFSETS) {
            // the Vault also needs its press: the best of a few timings
            const presses: (number | null)[] = t.vault ? [-8, -20, -40, 2, -30, 10, -55] : [null];
            let reached = false;
            let entered = false;
            for (const at of presses) {
              const r = attempt(boat, kt, off, at);
              if (r.furthest > 0.1) reached = true;
              if (r.entered) entered = true;
              if (entered) break;
            }
            row.push(`${off >= 0 ? '+' : ''}${off}:${entered ? 'IN' : reached ? 'on' : '--'}`);
          }
          lines.push(`  ${boat} @${kt} kt  ${row.join(' ')}`);
        }
      }
      if (t.vault) {
        // the press window at the ramp's own lane, one hull at 70 and 95 kt
        for (const boat of HULLS) for (const kt of [70, 95]) {
          const row: string[] = [];
          for (let at = -70; at <= 20; at += 5) {
            const r = attempt(boat, kt, 0, at);
            row.push(`${at}:${r.entered ? 'IN' : r.furthest > 0.1 ? 'on' : '--'}`);
          }
          lines.push(`  press window ${boat} @${kt} kt  ${row.join(' ')}`);
        }
      }
      console.log(lines.join('\n'));
    }, 3_000_000);
  }
});
