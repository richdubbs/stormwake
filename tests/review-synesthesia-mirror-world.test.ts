/**
 * Synesthesia Rapids, course review part 2a: the Mirror World (secret G, branch 7) flies over the tomb corridor of the main loop, its
 * water about 28.5 m up, and the 24 m column at main s 3595 reached 28.6 m: its top stood in the hull's height band of the route and,
 * the main's wall being squeezed by it, so did its deflector wedge. A boat in the Mirror World lost 26 to 60 kt at route s 81-96 against
 * nothing it could see, the AI was pinned there for 5.6 s and reset, and an analog-steering human 3.6 s (arcade, valkyrie, seeds 1 and
 * 2). A boat is driven along the branch with the other branches' columns in the world and then with none (tests/support/foreignProps):
 * the two runs must not differ.
 *
 * Only the Mirror World is held to it here. The Organ Pipes (branch 8) lose 30 kt at s 341 to the wedge of the column at main s 3750,
 * just before they rejoin the main; that one is reported in docs/review/part2a-courses.md, not fixed.
 */
import { describe, expect, it } from 'vitest';
import { auditForeignProps } from './support/foreignProps';

describe('Synesthesia Rapids: nothing of the main loop stops a boat in the Mirror World', () => {
  it('a boat driven along the Mirror World is slowed by no cylinder of another branch', () => {
    const r = auditForeignProps('synesthesia', { mode: 'arcade', kinds: ['obstacles'], stepM: 5, branches: [7] });
    expect(r.checked).toBeGreaterThan(300);
    expect(r.hits.map((h) => `${h.kind} on b${h.branch} ${h.branchName} s${h.s} u${h.u.toFixed(1)}: ${h.lostKt.toFixed(1)} kt`)).toEqual([]);
  }, 300_000);
});
