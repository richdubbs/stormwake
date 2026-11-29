/**
 * TEMPORARY generic craft used until a hull-specific craft file replaces it. Not shipped: every one
 * of the nine craft files overrides this.
 */
import { canopy, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { hullLoft } from '../kit/hull';
import { PaintCode } from '../kit/codes';
import { ellipsoid } from '../kit/shapes';
import type { CraftDef } from './CraftDef';

export const placeholderCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L;
    const hw = c.B / 2;
    c.add('paint', hullLoft({
      length: L,
      stations: c.seg(18),
      spans: [1, 2, 2, 2, 1],
      points: [
        { x: 0, y: [[0, 0.5], [1, 0.55]] },
        { x: [[0, 0], [0.2, hw * 0.7], [0.5, hw * 0.88], [1, hw * 0.85]], y: [[0, 0.46], [1, 0.5]] },
        { x: [[0, 0], [0.2, hw * 0.95], [0.5, hw], [1, hw * 0.96]], y: [[0, 0.4], [1, 0.34]], sharp: true },
        { x: [[0, 0], [0.2, hw * 0.8], [0.5, hw * 0.92], [1, hw * 0.9]], y: [[0, 0.1], [0.4, -0.05], [1, -0.05]], sharp: true },
        { x: 0, y: [[0, 0.1], [0.3, -0.4], [1, -0.3]], sharp: true },
      ],
      capStern: true,
    }), { code: PaintCode.LIVERY });
    canopy(c, { at: [0, 0.62, -L * 0.07], length: L * 0.22, width: c.B * 0.36, height: 0.5 });
    ledBar(c, { at: [0, 0.38, L / 2 + 0.005], width: 1.2 });
    const parts = [] as number[];
    for (let i = 0; i < 6; i++) {
      const sx = i % 2 === 0 ? 1 : -1;
      const p = c.part({ name: `p${i}`, pivot: [sx * hw * 0.6, 0.5, L * 0.2], slide: [sx * 0.2, 0.1 * (i + 1), 0], axis: [0, 0, 1], angle: sx * 0.3, window: [0.05 * i, 0.5 + 0.08 * i] });
      parts.push(p);
      c.add('paint', ellipsoid(0.2, 0.06, 0.4, 8, { pos: [sx * hw * 0.6, 0.5, L * 0.2 + (i >> 1) * 0.6] }), { part: p, code: PaintCode.SECONDARY });
    }
    nozzleBell(c, { at: [-0.4, 0.28, L / 2 + 0.05], radius: 0.2, length: 0.4, part: parts[0], plumeLength: 3 });
    nozzleBell(c, { at: [0.4, 0.28, L / 2 + 0.05], radius: 0.2, length: 0.4, part: parts[1], plumeLength: 3 });
    c.sternAnchor([0, 0.05, L / 2]);
    c.chines([-hw, 0, -L * 0.15], [hw, 0, -L * 0.15]);
    c.cockpit([0, 1.5, -L * 0.25]);
  },
};
