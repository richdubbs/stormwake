/**
 * Course review part 2a: every ring and pickup of Caldera Abyss can be had. None stands inside a prop or outside the channel, and no
 * ring pokes through a wall (tests/support/itemReach.ts).
 */
import { describe, expect, it } from 'vitest';
import { itemProblems } from './support/itemReach';

describe('caldera items', () => {
  it('every pickup and ring is reachable', () => {
    const r = itemProblems('caldera');
    expect(r.checked).toBeGreaterThan(100);
    expect(r.problems).toEqual([]);
  });
});
