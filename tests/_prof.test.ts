import { it } from 'vitest';
import { getTrackLayout } from '../src/tracks/layouts';
import { makeHarness } from './tracks-props.test';
import { buildObstacles } from '../src/tracks/scenery/dynamic/obstacles';
import { buildBoosters } from '../src/tracks/scenery/dynamic/boosters';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';
import { buildDestructibles } from '../src/tracks/scenery/dynamic/destructibles';
import { buildCurtains } from '../src/tracks/scenery/dynamic/curtains';
import { buildGates } from '../src/tracks/scenery/dynamic/gates';
import type { TrackLayout } from '../src/core/types';

function one(layout: TrackLayout, key: 'obstacles' | 'boosters' | 'ramps' | 'destructibles' | 'curtains' | 'gates', i: number, q: 'ultra' | 'medium'): number {
  const l = { ...layout, obstacles: [], boosters: [], ramps: [], destructibles: [], curtains: [], gates: [], [key]: [layout[key][i]] } as unknown as TrackLayout;
  const h = makeHarness(l, q);
  const mod = { obstacles: buildObstacles, boosters: buildBoosters, ramps: buildRamps, destructibles: buildDestructibles, curtains: buildCurtains, gates: buildGates }[key];
  const st = h.run(mod);
  h.dispose();
  return st.kitTriangles + st.dynamicTriangles;
}

it('profile', () => {
  for (const id of ['solaris', 'ironvale'] as const) {
    const layout = getTrackLayout(id);
    const rows: string[] = [];
    for (const key of ['obstacles', 'boosters', 'ramps', 'destructibles', 'curtains', 'gates'] as const) {
      const agg: Record<string, number[]> = {};
      layout[key].forEach((d: { kind?: string }, i: number) => {
        const k = `${key}:${(d as { kind?: string }).kind ?? 'x'}`;
        (agg[k] ??= []).push(one(layout, key, i, 'medium'));
      });
      for (const [k, v] of Object.entries(agg)) rows.push(`${id} ${k} n=${v.length} each=${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} total=${v.reduce((a, b) => a + b, 0)}`);
    }
    console.log('\n' + rows.join('\n'));
  }
});
