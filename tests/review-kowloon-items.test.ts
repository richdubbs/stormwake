/**
 * Course review part 2a: every ring and pickup of Kowloon Deluge can be had. None stands inside a prop or outside the channel, and no
 * ring pokes through a wall (tests/support/itemReach.ts).
 *
 * One pickup is allowed: the blue one at main s 3480 lies on the rear face of the container raft at s 3478 (a smashable, 4 m deep). It
 * is the reward for smashing the raft, collected as the boat comes out of it, not a pickup nobody can reach.
 */
import { describe, expect, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { itemProblems } from './support/itemReach';

describe('kowloon items', () => {
  it('every pickup and ring is reachable', () => {
    const r = itemProblems('kowloon');
    expect(r.checked).toBeGreaterThan(100);
    const unexplained = r.problems.filter((p) => !(p.branch === 0 && p.s === 3480 && /raft at s 3478/.test(p.why)));
    expect(unexplained).toEqual([]);
  });

  it('the allowed pickup is still the raft reward and nothing else', () => {
    const L = getTrackLayout('kowloon');
    const raft = L.destructibles.find((d) => d.branch === 0 && d.s === 3478 && d.kind === 'raft');
    expect(raft).toBeDefined();
    const pickup = L.pickups.find((p) => p.branch === 0 && p.s === 3480);
    expect(pickup).toBeDefined();
    // on the raft's rear half: it is collected right after the raft breaks, never in front of it
    expect(pickup!.s - raft!.s).toBeGreaterThanOrEqual(0);
    expect(pickup!.s - raft!.s).toBeLessThanOrEqual(raft!.depth / 2);
  });
});
