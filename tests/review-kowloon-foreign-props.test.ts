/**
 * Kowloon Deluge, review part 2a: the solid props of one branch must not reach into another (the collision passes ignore branches, so
 * a cylinder or a gate beside a route's channel stops a boat in the route against nothing drawn there). A boat is driven along every
 * branch, three lanes, every 4 m, with only the other branches' cylinders and gates in the world and then with none: the two runs
 * must not differ (the Monorail Collapse Gap after the lap-3 collapse).
 */
import { describe, expect, it } from 'vitest';
import { auditForeignProps } from './support/foreignProps';

describe('Kowloon Deluge: no prop reaches across into another branch', () => {
  it('a boat driven along every branch is slowed by no cylinder or gate of another branch', () => {
    const r = auditForeignProps('kowloon', { mode: 'arcade', kinds: ['obstacles', 'gates'], stepM: 4 });
    expect(r.checked).toBeGreaterThan(5000);
    expect(r.hits.map((h) => `${h.kind} on b${h.branch} ${h.branchName} s${h.s} u${h.u.toFixed(1)}: ${h.lostKt.toFixed(1)} kt`)).toEqual([]);
  }, 300_000);
});
