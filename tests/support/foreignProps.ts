/**
 * Props that reach across into a branch they do not stand on (the course review, part 2a).
 *
 * The collision passes are blind to branches: a cylinder, a gate, a breakable or a barge ramp is solid for every hull in the world
 * that touches it, whichever branch the hull is on. Two branches that run side by side (a hidden route hugging the main's wall) can
 * therefore feel each other's props through the wall. A rock that squeezes the main's racing line also carries a deflector wedge
 * several metres past the main's wall; where a route's channel runs beside that wall the wedge stops a boat dead in the route, against
 * nothing drawn.
 *
 * The audit is differential. For every branch it drives a boat along the channel (three lanes, every few metres, 60 kt) twice in the
 * same world: once with the props of the OTHER branches in place, once with that kind of prop taken out of the course altogether. The
 * branch's own props are removed from both runs, so the only thing that can differ is a foreign prop. Where the two runs differ by
 * more than a scrape the spot is reported.
 */
import { FIXED_DT, KT, createTrackSample, type EventMode, type PlayableTrackId, type TrackLayout } from '../../src/core/types';
import { createRig, type Rig } from '../../src/physics/testing';
import { getTrackLayout } from '../../src/tracks/layouts';
import { TrackSpline } from '../../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../../src/tracks/trackCatalog';

export type PropKind = 'obstacles' | 'gates' | 'destructibles' | 'hazards' | 'ramps';
export const PROP_KINDS: readonly PropKind[] = ['obstacles', 'gates', 'destructibles', 'hazards', 'ramps'];

export interface ForeignHit {
  kind: PropKind;
  branch: number;
  branchName: string;
  s: number;
  mainS: number;
  /** Lateral lane the boat drove in, m from the centre line. */
  u: number;
  /** Speed the foreign props cost over the probe, kt (the run without them subtracted). */
  lostKt: number;
}

export interface ForeignAuditOptions {
  mode?: EventMode;
  kinds?: readonly PropKind[];
  /** Spacing along each branch, m. */
  stepM?: number;
  /** Probe length, s. */
  probeS?: number;
  speedKt?: number;
  /** Which branches to drive (default: all). */
  branches?: readonly number[];
}

/** A kind's items with the ones standing on `branch` left out (or all of them, `keep` = none). */
function without(layout: TrackLayout, kind: PropKind, keep: (branch: number) => boolean): TrackLayout {
  return { ...layout, [kind]: (layout[kind] as readonly { branch: number }[]).filter((o) => keep(o.branch)) } as TrackLayout;
}

/** A foreign prop's cost, kt, over a probe at (branch, s, u): foreign props in place against that kind removed. */
function probe(rigFor: Rig, rigNone: Rig, branch: number, s: number, u: number, ticks: number, speedKt: number): number {
  const run = (rig: Rig): number => {
    const boat = rig.boats[0]!;
    boat.frozen = false;
    boat.cursor.branch = branch;
    boat.cursor.s = s;
    rig.sim.resetBoat(boat, speedKt);
    const q = createTrackSample();
    rig.spline.sampleAt(branch, s, u, q);
    boat.position.x = q.cx + q.rx * u;
    boat.position.z = q.cz + q.rz * u;
    boat.position.y = q.y + 0.4;
    for (let i = 0; i < ticks; i++) rig.sim.step(rig.inputs, FIXED_DT);
    return boat.speed / KT;
  };
  return run(rigNone) - run(rigFor);
}

/** Every spot where props standing on other branches cost a boat speed. */
export function auditForeignProps(track: PlayableTrackId, opts: ForeignAuditOptions = {}): { checked: number; hits: ForeignHit[] } {
  const layout = getTrackLayout(track);
  const spline = new TrackSpline(layout.branches);
  const mode = opts.mode ?? 'arcade';
  const stepM = opts.stepM ?? 4;
  const ticks = Math.round((opts.probeS ?? 0.2) / FIXED_DT);
  const speedKt = opts.speedKt ?? 60;
  const hits: ForeignHit[] = [];
  let checked = 0;
  const landed = (r: Rig): Rig => {
    layout.catastrophes.forEach((c, i) => {
      r.sim.setLeaderProgress(c.triggerLap, c.triggerS + 1);
      for (let k = 0; k < 120 * 14 && r.sim.world.catastrophes[i]!.phase !== 2; k++) r.run(1);
    });
    return r;
  };
  const make = (l: TrackLayout): Rig => landed(createRig({ layout: l, mode, boats: ['valkyrie'], waves: TRACK_BY_ID[track].waves }));
  const branches = opts.branches ?? layout.branches.map((_, i) => i);
  for (const kind of opts.kinds ?? PROP_KINDS) {
    if ((layout[kind] as readonly unknown[]).length === 0) continue;
    for (const branch of branches) {
      // props of other branches only, against none of the kind; the branch's own props are out of both worlds
      const rigFor = make(without(layout, kind, (b) => b !== branch));
      const rigNone = make(without(layout, kind, () => false));
      const info = spline.branchInfo(branch);
      const q = createTrackSample();
      for (let s = 6; s <= info.length - 6; s += stepM) {
        spline.sampleAt(branch, s, 0, q);
        const hw = q.halfWidth;
        for (const u of [-hw * 0.55, 0, hw * 0.55]) {
          checked++;
          const lost = probe(rigFor, rigNone, branch, s, u, ticks, speedKt);
          if (lost > 2) hits.push({ kind, branch, branchName: info.name, s, mainS: q.mainS, u, lostKt: lost });
        }
      }
    }
  }
  return { checked, hits };
}
