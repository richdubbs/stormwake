/**
 * Review (course part 2a): the hidden routes' doorways of Caldera against the wall that is drawn open.
 * The window of a level route and the arch in its rock face are one range (src/tracks/layouts/secretMouth.ts); a boat is let through
 * rock that is drawn solid nowhere. Measured with the real doorway test (tests/support/doorwayGap.ts).
 */
import { describe, expect, it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { MOUTH_REACH_M } from '../src/tracks/layouts/secretMouth';
import { ARCH_SEAM_M, archRange, mouthPlans } from '../src/tracks/scenery/caldera/mouths';
import { expectDoorwaysMatchDrawnGaps, within } from './support/doorwayGap';

describe('caldera doorways and drawn gaps', () => {
  it('opens each level route over the range the rock arch opens, lets no boat through drawn rock, and keeps jump routes shut afloat', () => {
    const reports = expectDoorwaysMatchDrawnGaps('caldera');
    for (const r of reports) {
      if (r.entry !== 'level') continue;
      // the shared reach: 30 m either side of where the route's centre line crosses the wall, 60 to 62 m in whole metres
      expect(r.window.s1 - r.window.s0).toBeGreaterThanOrEqual(2 * MOUTH_REACH_M);
      expect(r.window.s1 - r.window.s0).toBeLessThanOrEqual(2 * MOUTH_REACH_M + 2);
    }
  });

  it('opens the rock arch over the whole window, so no boat passes where the face is drawn', () => {
    const layout = getTrackLayout('caldera');
    const reports = expectDoorwaysMatchDrawnGaps('caldera');
    const plans = mouthPlans({ layout });
    expect(plans.length).toBe(4);
    for (const p of plans) {
      const arch = archRange(p);
      const r = reports.find((x) => x.branch === p.branch)!;
      expect(arch, `${p.key}: the arch`).not.toBeNull();
      // the arch spans the window less the seam where its feet come down, inside the stretch the face stands for
      expect(arch!.s0 - r.window.s0, `${p.key} seam`).toBe(ARCH_SEAM_M);
      expect(r.window.s1 - arch!.s1, `${p.key} seam`).toBe(ARCH_SEAM_M);
      expect(arch!.s0 - p.s0, `${p.key}: face before the arch`).toBeGreaterThanOrEqual(ARCH_SEAM_M);
      expect(p.s1 - arch!.s1, `${p.key}: face after the arch`).toBeGreaterThanOrEqual(ARCH_SEAM_M);
      expect(within(r.enterable!, arch!, ARCH_SEAM_M + 0.5), `${p.key}: enterable ${JSON.stringify(r.enterable)} against the arch ${JSON.stringify(arch)}`).toBe(true);
    }
  });
});
