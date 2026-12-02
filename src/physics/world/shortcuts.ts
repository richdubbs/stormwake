/**
 * Discovery announcements.
 *
 * `shortcut`: a boat that has stayed on a `kind: 'shortcut'` branch long enough (the older courses; fires again on every
 * visit).
 * `secret`: a boat that has stayed on a hidden route (any branch with a `secret` record, whatever its kind). value = the
 * route's petal 0..9, other = the branch index, text = the route's name. It fires once per excursion off the main
 * loop: a route that hands the boat on to a child route (the Pearl inside the Heart Chamber) and back does not announce
 * the parent a second time. A boat that has been off every hidden route for REARM seconds announces again on its next
 * visit (lap 2). The simulation knows nothing about a profile: whether a route is new to the player is for the layers
 * above (ui/hud/partsALogic SecretDiscovery, which saves it). A secret branch never also fires `shortcut`.
 */
import { MAX_BOATS } from '../../core/types';
import type { BoatDyn, SimContext } from '../internal';
import { emit } from './common';

const DWELL = 0.6; // s on the branch before it counts
/** Seconds off every hidden route before a later visit announces again (a merge flicker must not). */
const REARM = 1.5;

export function createShortcuts(ctx: SimContext): (b: BoatDyn, dt: number) => void {
  const branches = ctx.layout.branches;
  const count = branches.length;
  const secret = new Uint8Array(count);
  for (let i = 0; i < count; i++) secret[i] = branches[i]!.secret !== undefined ? 1 : 0;
  const onBranch = new Int16Array(MAX_BOATS).fill(-1);
  const notified = new Int16Array(MAX_BOATS).fill(-1);
  const dwell = new Float64Array(MAX_BOATS);
  /** Per boat and branch: announced during this excursion. */
  const announced = new Uint8Array(MAX_BOATS * Math.max(1, count));
  const away = new Float64Array(MAX_BOATS).fill(REARM);

  return (b, dt) => {
    const id = b.id;
    const br = b.state.cursor.branch;
    const valid = br >= 0 && br < count;

    if (valid && secret[br] === 1) {
      away[id] = 0;
      notified[id] = -1;
      if (br !== onBranch[id]) {
        onBranch[id] = br;
        dwell[id] = 0;
      }
      dwell[id] = dwell[id]! + dt;
      const at = id * count + br;
      if (dwell[id]! >= DWELL && announced[at] === 0) {
        announced[at] = 1;
        const p = b.state.position;
        const def = branches[br]!;
        emit(ctx, 'secret', id, def.secret!.petal, p.x, p.y, p.z, br, 0, def.name);
      }
      return;
    }

    // Not on a hidden route: the excursion is over once the boat has stayed away long enough.
    if (away[id]! < REARM) {
      away[id] = away[id]! + dt;
      if (away[id]! >= REARM) announced.fill(0, id * count, id * count + count);
    }

    if (!valid || branches[br]!.kind !== 'shortcut') {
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
