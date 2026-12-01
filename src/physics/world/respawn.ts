/**
 * Course props that a race uses up come back, so laps 2 and 3 find them again: smashed destructibles in arcade races,
 * and the always-live fuel drums in every mode but the Hazard Gauntlet. Nothing may be seen appearing, so a prop only
 * returns once the player is well past it along the course (it is behind the camera) with no boat close by. One that
 * is broken ahead of the player therefore stays broken until the player has driven by. Allocation free.
 */
import { wrapDelta } from '../../core/math';
import type { SimContext } from '../internal';
import { PROP_RESPAWN_CLEAR, PROP_RESPAWN_DELAY, PROP_RESPAWN_PASSED } from '../tuning';
import { HAZARD_SPENT } from './hazards';
import type { PointSet, WorldPoses } from './poses';

/**
 * In a network race only the host brings props back (clients follow its ledger), and then only once every human is
 * past: SimContext.propViewers. `provisional` marks breaks a remote proxy has made that may yet be undone.
 */
export function createRespawns(
  ctx: SimContext, poses: WorldPoses, provisional: (i: number) => boolean,
): () => void {
  const world = ctx.world;
  const spline = ctx.spline;
  const length = spline.mainLength;
  const destroyed = world.destroyed;
  const ready = world.hazardReadyAt;
  const arcade = world.mode === 'arcade';
  const drums = world.mode !== 'gauntlet';
  const boxes = poses.destructibles;
  const hazards = poses.hazards;
  const boxMainS = Float64Array.from(ctx.layout.destructibles, (d) => spline.mainSAt(d.branch, d.s));
  const hazMainS = Float64Array.from(ctx.layout.hazards, (h) => spline.mainSAt(h.branch, h.s));
  // Sim time each prop was first seen used up, -1 while it is in place.
  const boxGoneAt = new Float64Array(boxes.n).fill(-1);
  const hazGoneAt = new Float64Array(hazards.n).fill(-1);

  /** The network rule: well behind every viewer, and no boat close by. */
  function unseenByAll(viewers: readonly number[], set: PointSet, i: number, mainS: number): boolean {
    const boats = ctx.dyns;
    for (let v = 0; v < viewers.length; v++) {
      const b = boats[viewers[v]!];
      if (!b) continue;
      if (wrapDelta(mainS, b.state.cursor.mainS, length) > -PROP_RESPAWN_PASSED) return false;
      const dx = b.state.position.x - set.x[i]!;
      const dz = b.state.position.z - set.z[i]!;
      if (dx * dx + dz * dz < PROP_RESPAWN_PASSED * PROP_RESPAWN_PASSED) return false;
    }
    for (let k = 0; k < boats.length; k++) {
      const b = boats[k]!;
      const dx = b.state.position.x - set.x[i]!;
      const dz = b.state.position.z - set.z[i]!;
      if (dx * dx + dz * dz < PROP_RESPAWN_CLEAR * PROP_RESPAWN_CLEAR) return false;
    }
    return true;
  }

  function outOfSight(set: PointSet, i: number, mainS: number): boolean {
    const boats = ctx.dyns;
    if (boats.length === 0) return false;
    const viewers = ctx.propViewers;
    if (viewers) return unseenByAll(viewers, set, i, mainS);
    let player = boats[0]!;
    for (let k = 0; k < boats.length; k++) {
      if (boats[k]!.state.isPlayer) {
        player = boats[k]!;
        break;
      }
    }
    if (wrapDelta(mainS, player.state.cursor.mainS, length) > -PROP_RESPAWN_PASSED) return false;
    for (let k = 0; k < boats.length; k++) {
      const b = boats[k]!;
      const dx = b.state.position.x - set.x[i]!;
      const dz = b.state.position.z - set.z[i]!;
      const keep = b === player ? PROP_RESPAWN_PASSED : PROP_RESPAWN_CLEAR;
      if (dx * dx + dz * dz < keep * keep) return false;
    }
    return true;
  }

  return () => {
    if (ctx.propViewers === null) return; // a network client: the host decides
    const now = ctx.time;
    if (arcade) {
      for (let i = 0; i < boxes.n; i++) {
        if (destroyed[i] !== 1 || provisional(i)) boxGoneAt[i] = -1;
        else if (boxGoneAt[i]! < 0) boxGoneAt[i] = now;
        else if (now - boxGoneAt[i]! >= PROP_RESPAWN_DELAY && outOfSight(boxes, i, boxMainS[i]!)) destroyed[i] = 0;
      }
    }
    if (drums) {
      for (let i = 0; i < hazards.n; i++) {
        if (hazards.always[i] !== 1) continue;
        if (ready[i]! - now < HAZARD_SPENT / 2) hazGoneAt[i] = -1;
        else if (hazGoneAt[i]! < 0) hazGoneAt[i] = now;
        else if (now - hazGoneAt[i]! >= PROP_RESPAWN_DELAY && outOfSight(hazards, i, hazMainS[i]!)) ready[i] = now;
      }
    }
  };
}
