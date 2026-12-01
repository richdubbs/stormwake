/**
 * The race simulation authority, as the room sees it. It runs the AI boats, their laps and their half of contacts,
 * arms catastrophes and keeps the world state. The real one (AuthorityRace over a PeerRace with mySlot -1) needs
 * simulation changes that do not exist yet; this interface is everything the room asks of it.
 *
 * Contract for the implementation:
 *  - All ids are SLOTS (the authority's local boat id equals the slot).
 *  - The room calls step() only from t0 on, at most 24 times per call of its own tick, then flush() once.
 *  - Everything the room passes in has already been checked: slots, item and branch indices, ranges and plausibility.
 *  - Buffers are reused on both sides: read or copy them before returning.
 *  - Outbox calls may be made during any of these methods, but not from a timer of the authority's own.
 *  - outbox.binary takes whole protocol packets: STATE packets hold AI slots only. The room remembers AI positions
 *    from them to check smash and bump claims, so every AI boat must be sent at least every AI_SEND_TICKS.
 *  - outbox.finished is for AI slots; human finishes arrive through receiveFinished.
 *  - A method that throws ends this race (never the server).
 */
import type { PeerOutbox } from '../contracts';
import type { BumpData, ClaimKind, Ledger, RaceSetup, ResultRow, SmashData } from '../protocol/messages';

export interface RaceAuthority {
  /** Advances the race by exactly one 1/120 s tick. */
  step(): void;
  /** Called after a batch of steps: send the AI STATE and effects that are due. */
  flush(): void;
  /** One human's STATE, as a packet holding exactly one record. */
  receiveState(packet: DataView): void;
  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void;
  /** A human's hit on an AI boat (`to` is always an AI slot). */
  receiveSmash(from: number, to: number, data: SmashData): void;
  receiveBump(from: number, to: number, data: BumpData): void;
  /** An accepted human finish. */
  receiveFinished(slot: number, time: number, best: number): void;
  receiveRetire(slot: number): void;
  /**
   * The world state and every boat's lap for the once-a-second ledger. The room overwrites retired, deadline and each
   * row's finish and best with its own records.
   */
  ledger(retired: readonly number[], deadline: number): Ledger;
  /**
   * The standings if the race ended now: session.finishNow().standings, with slot = boat id, time = totalTime
   * (0 unfinished), gap, and best = bestLap. The room applies its own finish times and moves retired boats last.
   */
  finalStandings(): readonly ResultRow[];
  dispose(): void;
}

export interface RaceAuthorityOptions {
  setup: RaceSetup;
  outbox: PeerOutbox;
}

/** Builds the authority for one race. The room calls it after the load barrier and before it sends 'go'. */
export type CreateRaceAuthority = (options: RaceAuthorityOptions) => RaceAuthority;

/** What the host runs until the real authority exists: the lobby works, and starting a race aborts with this reason. */
export const unavailableAuthority: CreateRaceAuthority = () => {
  throw new Error('this build has no race simulation authority yet, so online races cannot run');
};
