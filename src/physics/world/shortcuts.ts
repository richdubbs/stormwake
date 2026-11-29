/** "Secret shortcut" announcements: a boat that has stayed on a shortcut branch long enough. */
import { MAX_BOATS } from '../../core/types';
import type { BoatDyn, SimContext } from '../internal';
import { emit } from './common';

const DWELL = 0.6; // s on the branch before it counts

export function createShortcuts(ctx: SimContext): (b: BoatDyn, dt: number) => void {
  const branches = ctx.layout.branches;
  const onBranch = new Int16Array(MAX_BOATS).fill(-1);
  const notified = new Int16Array(MAX_BOATS).fill(-1);
  const dwell = new Float64Array(MAX_BOATS);

  return (b, dt) => {
    const id = b.id;
    const br = b.state.cursor.branch;
    if (br < 0 || br >= branches.length || branches[br]!.kind !== 'shortcut') {
      onBranch[id] = -1;
      notified[id] = -1;
      dwell[id] = 0;
      return;
    }
    if (br !== onBranch[id]) {
      onBranch[id] = br;
      dwell[id] = 0;
    }
    dwell[id] = dwell[id]! + dt;
    if (dwell[id]! >= DWELL && notified[id] !== br) {
      notified[id] = br;
      const p = b.state.position;
      emit(ctx, 'shortcut', id, 0, p.x, p.y, p.z, -1, 0, branches[br]!.name);
    }
  };
}
