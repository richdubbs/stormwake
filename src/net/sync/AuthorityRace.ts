/**
 * The race authority the host's room runs (see net/room/authority.ts): a PeerRace with no local pilot. It owns the AI
 * boats, their laps and their half of every contact, arms catastrophes, brings used-up props back and keeps the world
 * state the ledger carries. Every human boat is a proxy fed by that player's STATE. Local boat ids are slots.
 * DOM-free and node-free.
 */
import { getTrackLayout } from '../../tracks/layouts';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import { TrackSpline } from '../../tracks/TrackSpline';
import type { PlayableTrackId, TrackLayout } from '../../core/types';
import { WaterField } from '../../water/AnalyticalWaves';
import type { PeerOutbox } from '../contracts';
import type { BumpData, ClaimKind, Ledger, RaceSetup, ResultRow, SmashData } from '../protocol/messages';
import type { CreateRaceAuthority, RaceAuthority } from '../room/authority';
import { PeerRace } from './PeerRace';

/** Building a course's spline takes a moment and it never changes, so each is built once. */
const splines = new Map<PlayableTrackId, TrackSpline>();

function course(track: PlayableTrackId): { layout: TrackLayout; spline: TrackSpline } {
  const layout = getTrackLayout(track);
  let spline = splines.get(track);
  if (!spline) splines.set(track, (spline = new TrackSpline(layout.branches)));
  return { layout, spline };
}

export class AuthorityRace implements RaceAuthority {
  readonly peer: PeerRace;

  constructor(setup: RaceSetup, outbox: PeerOutbox) {
    const { layout, spline } = course(setup.track);
    const water = new WaterField(spline, TRACK_BY_ID[setup.track].waves);
    this.peer = new PeerRace({ setup, mySlot: -1, layout, spline, water, presentation: null, outbox });
    this.peer.begin();
  }

  step(): void {
    this.peer.step(null);
  }

  flush(): void {
    this.peer.flush();
  }

  receiveState(packet: DataView): void {
    this.peer.receiveBinary(packet);
  }

  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void {
    this.peer.receiveClaim(slot, kind, index, tick);
  }

  receiveSmash(from: number, to: number, data: SmashData): void {
    this.peer.receiveSmash(from, to, data);
  }

  receiveBump(from: number, to: number, data: BumpData): void {
    this.peer.receiveBump(from, to, data);
  }

  receiveFinished(slot: number, time: number, best: number): void {
    this.peer.receiveFinished(slot, time, best);
  }

  receiveRetire(slot: number): void {
    this.peer.receiveRetire(slot);
  }

  ledger(retired: readonly number[], deadline: number): Ledger {
    return this.peer.ledger(retired, deadline);
  }

  finalStandings(): readonly ResultRow[] {
    return this.peer.session.finishNow().standings.map((row) => ({
      slot: row.boat, position: row.position, time: row.totalTime, gap: row.gap, best: row.bestLap,
    }));
  }

  dispose(): void {
    this.peer.dispose();
  }
}

export const createRaceAuthority: CreateRaceAuthority = ({ setup, outbox }) => new AuthorityRace(setup, outbox);
