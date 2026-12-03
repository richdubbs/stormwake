/**
 * Course review part 2a: every ring and pickup of Frostmaw Fjord can be had. None stands inside a prop or outside the channel, and no
 * ring pokes through a wall (tests/support/itemReach.ts).
 */
import { describe, expect, it } from 'vitest';
import { itemProblems } from './support/itemReach';

describe('frostmaw items', () => {
  it('every pickup and ring is reachable', () => {
    const r = itemProblems('frostmaw');
    expect(r.checked).toBeGreaterThan(100);
    expect(r.problems).toEqual([]);
  });
});
