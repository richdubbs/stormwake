/**
 * Where a manual reset (the R key) puts the boat, checked by really dropping it there (the course review, part 2a).
 *
 * `Simulation.resetBoat` puts the boat on the centre line (u = 0) of the branch and distance its cursor is at, at 25 kt along the
 * tangent. A stuck driver can be anywhere, so every spot of every branch has to be a place a boat can safely start from: not inside a
 * pillar, a gate, a breakable or a ramp's side, not through a wall. The audit puts the boat at each sampled spot of each branch, lets
 * it coast for `settleS` with no input, and reports what it hit.
 */
import { FIXED_DT, KT, type BoatId, type EventMode, type PlayableTrackId } from '../../src/core/types';
import { createRig, type Rig } from '../../src/physics/testing';
import { RESET_SPEED_KT } from '../../src/physics/tuning';
import { getTrackLayout } from '../../src/tracks/layouts';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';

export interface ResetFinding {
  branch: number;
  branchName: string;
  s: number;
  mainS: number;
  /** What the boat ran into while it coasted (event names, with counts). */
  hits: string[];
  /** Worst impact value (0..1) of any wall or boat collision in the settle time. */
  worstImpact: number;
  /** Speed lost over the settle time, kt (a coast loses a few knots; a crash loses most of 25). */
  lostKt: number;
}

export interface ResetAuditOptions {
  mode?: EventMode;
  boat?: BoatId;
  /** Spacing of the sampled spots, m. */
  stepM?: number;
  /** Seconds the boat coasts after the reset. */
  settleS?: number;
  /** Which branches (default: all; the routes a catastrophe makes only once it has landed). */
  branches?: readonly number[];
  /** Arm every catastrophe with the leader and let it land first (default false: the course before the event). */
  landed?: boolean;
}

const HIT_EVENTS = ['collide:wall', 'collide:boat', 'break', 'explode'] as const;
/** A placement that loses more than this over the settle time, or hits anything, is reported. */
export const RESET_COAST_LOSS_KT = 4;

/** Every spot that is not a safe place to restart from, and how many spots were tried. */
export function auditResetSpots(track: PlayableTrackId, opts: ResetAuditOptions = {}): { checked: number; bad: ResetFinding[] } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const mode = opts.mode ?? 'arcade';
  const stepM = opts.stepM ?? 6;
  const settle = Math.round((opts.settleS ?? 0.3) / FIXED_DT);
  const bad: ResetFinding[] = [];
  let checked = 0;
  let rig: Rig | null = null;
  let sinceFresh = 0;
  const hits = new Map<string, number>();
  let worst = 0;
  const fresh = (): Rig => {
    const r = createRig({ layout, mode, boats: [opts.boat ?? 'valkyrie'], waves: TRACK_BY_ID[track].waves });
    for (const name of HIT_EVENTS) {
      r.bus.on(name, (e) => {
        if (e.boat !== 0) return;
        hits.set(name, (hits.get(name) ?? 0) + 1);
        if (name === 'collide:wall' || name === 'collide:boat') worst = Math.max(worst, e.value);
      });
    }
    if (opts.landed) {
      layout.catastrophes.forEach((c, i) => {
        r.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
        for (let k = 0; k < 120 * 14 && r.sim.world.catastrophes[i]!.phase !== 2; k++) r.run(1);
      });
      hits.clear();
    }
    return r;
  };

  // before its event a catastrophe's route does not exist, so nobody can be on it
  const branches = opts.branches ?? layout.branches.map((_, i) => i).filter((i) => opts.landed || layout.branches[i]!.catastrophe === undefined);
  for (const branch of branches) {
    const info = spline.branchInfo(branch);
    for (let s = 2; s <= info.length - 2; s += stepM) {
      // a fresh world every few dozen spots, so a breakable smashed at one spot is back for the next
      if (rig === null || sinceFresh >= 24) {
        rig = fresh();
        sinceFresh = 0;
      }
      sinceFresh++;
      const boat = rig.boats[0]!;
      boat.frozen = false;
      boat.cursor.branch = branch;
      boat.cursor.s = s;
      rig.sim.resetBoat(boat);
      const mainS = boat.cursor.mainS;
      hits.clear();
      worst = 0;
      const before = RESET_SPEED_KT * KT;
      for (let i = 0; i < settle; i++) rig.sim.step(rig.inputs, FIXED_DT);
      const lostKt = (before - boat.speed) / KT;
      checked++;
      if (hits.size > 0 || lostKt > RESET_COAST_LOSS_KT) {
        bad.push({
          branch, branchName: info.name, s, mainS, hits: [...hits].map(([k, n]) => `${k}x${n}`), worstImpact: worst, lostKt,
        });
      }
    }
  }
  return { checked, bad };
}

/** How far ahead of a reset spot a prop still counts as the thing that was hit, m (the boat coasts about 4 m a quarter second). */
export const RESET_PROP_REACH_M = 14;
/** And how far behind it: a prop that is wide (a berg 9 m across, a gate box) is touched from just beyond its centre. */
export const RESET_PROP_BEHIND_M = 8;
/** A touch that costs less than this is a scrape, not a stop. */
export const RESET_SCRAPE_KT = 2;

/**
 * Every reset spot that hit something must have a gate, cylinder, breakable, mine or ramp just ahead of it on the same branch (the
 * boat drove into that prop, as a boat dropped in front of one does). A hit with nothing ahead means the spot itself is bad: a wall
 * across the route, a route mouth that traps, a cut that is drawn but not open. Smashing a breakable and scraping a wall for under
 * 2 kt are not stops. Returns the unexplained spots.
 */
export function unexplainedResetSpots(track: PlayableTrackId, bad: readonly ResetFinding[]): ResetFinding[] {
  const layout = getTrackLayout(track);
  const props: { branch: number; s: number }[] = [
    ...layout.gates, ...layout.obstacles, ...layout.destructibles, ...layout.hazards, ...layout.ramps, ...layout.curtains,
  ];
  const stops = bad.filter((f) => f.lostKt >= RESET_SCRAPE_KT && f.hits.some((h) => !h.startsWith('break')));
  return stops.filter((f) => !props.some((p) => p.branch === f.branch && p.s - f.s >= -RESET_PROP_BEHIND_M && p.s - f.s <= RESET_PROP_REACH_M));
}
