/**
 * Review (course part 2a): the hidden routes' doorways of Frostmaw against the wall the terrain draws open.
 * The window of a level route and the cut are one range (src/tracks/layouts/secretMouth.ts); a boat is let through rock that is drawn
 * solid nowhere. Measured with the real doorway test (tests/support/doorwayGap.ts).
 */
import { describe, expect, it } from 'vitest';
import { MOUTH_REACH_M } from '../src/tracks/layouts/secretMouth';
import { expectDoorwaysMatchDrawnGaps } from './support/doorwayGap';

describe('frostmaw doorways and drawn gaps', () => {
  it('opens each level route over the range the terrain cuts, lets no boat through drawn rock, and keeps jump routes shut afloat', () => {
    const reports = expectDoorwaysMatchDrawnGaps('frostmaw');
    for (const r of reports) {
      if (r.entry !== 'level') continue;
      // the shared reach: 30 m either side of where the route's centre line crosses the wall, 60 to 62 m in whole metres
      expect(r.window.s1 - r.window.s0).toBeGreaterThanOrEqual(2 * MOUTH_REACH_M);
      expect(r.window.s1 - r.window.s0).toBeLessThanOrEqual(2 * MOUTH_REACH_M + 2);
    }
    // only the Lock Cut runs on flush against the loop past its doorway (doorwayGap FLUSH)
    expect(reports.filter((r) => r.flush !== null).map((r) => r.name)).toEqual(['The Lock Cut']);
  });
});
