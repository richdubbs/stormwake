/**
 * Frostmaw Fjord, review part 2a: the solid props of one branch must not reach into another.
 *
 * The collision passes ignore branches. The two harbor floes (s 330 and 470 before the review) stood against the right wall of the main, where the Lock
 * Cut runs beside the wall (176 to 480). A cylinder that squeezes the wall carries a deflector wedge that runs up to 4 m past the wall
 * line, so a boat in the Lock Cut met an invisible slope at route s 111-131 and lost all of its 60 kt. The floes now stand on the left
 * wall; this holds that no cylinder or gate of another branch costs a boat speed anywhere on any branch (event routes after the
 * calving).
 */
import { describe, expect, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { auditForeignProps } from './support/foreignProps';

describe('Frostmaw Fjord: no prop reaches across into another branch', () => {
  it('the harbor floes stand on the wall away from the Lock Cut', () => {
    const layout = getTrackLayout('frostmaw');
    for (const s of [350, 425]) {
      const floe = layout.obstacles.find((o) => o.branch === 0 && o.s === s && o.kind === 'rock')!;
      expect(floe, `floe at ${s}`).toBeDefined();
      expect(floe.u, `floe at ${s} is on the left wall`).toBeLessThan(0);
    }
  });

  it('a boat driven along every branch is slowed by no cylinder or gate of another branch', () => {
    const r = auditForeignProps('frostmaw', { mode: 'arcade', kinds: ['obstacles', 'gates'], stepM: 4 });
    expect(r.checked).toBeGreaterThan(5000);
    expect(r.hits.map((h) => `${h.kind} on b${h.branch} ${h.branchName} s${h.s} u${h.u.toFixed(1)}: ${h.lostKt.toFixed(1)} kt`)).toEqual([]);
  }, 300_000);
});
