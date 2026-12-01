/**
 * The seams multiplayer adds between the race rules, the simulation and the network layer. Types only.
 * With no RaceNet and no external boats, every one of them is inert.
 */
import type { AIArchetype } from '../ai/types';
import type { ISimulation } from '../core/contracts';
import type { BoatId, BoatState, RacerProgress } from '../core/types';
import type { TrackProjector } from '../physics/TrackProjector';
import type { BumpData, ClaimKind, SmashData } from './protocol/messages';

// ───────────────────────── Race rules  (src/game/RaceSession) ─────────────────────────

export interface RaceSeat { boat: BoatId; livery: number; gold: boolean; pilot: string; gridSlot: number; ai: AIArchetype | null }

export interface RaceNet {
  readonly seats: readonly RaceSeat[]; // local boat id order
  readonly localPilot: boolean; // true client (boat 0 is the local human); false authority
  readonly armsCatastrophes: boolean; // true only on the authority
  readonly humans: readonly number[] | null; // authority: ids of non-retired humans (same array, mutated); client: null
  owns(id: number): boolean; // constant for the session
  /** lap, distance, bestLap, finished, finishTime, totalTime for !owns; no allocation. */
  writeRemoteProgress(progress: RacerProgress[]): void;
  announcedPosition(id: number, position: number): number; // value for the 'finish' event; 0 = order still open
}

// ───────────────────────── Simulation  (src/physics) ─────────────────────────

export interface ExternalBody {
  readonly id: number;
  readonly state: BoatState;
  readonly hull: { readonly radius: number; readonly halfSpan: number };
  waterY: number;
  refreshBasis(): void;
}

export interface ExternalDriver {
  /**
   * Replaces input, preBoat, hull and postBoat. time = sim.time for this tick (tick = Math.round(time*120)).
   * Must set prevPosition/prevQuaternion, new state, sample, cursor, basis, waterY.
   */
  drive(b: ExternalBody, time: number, dt: number): void;
  afterPairs(b: ExternalBody, time: number, dt: number): void; // after contacts, before finalize and contain
}

export interface NetSimulation extends ISimulation {
  /** The sim's own projector: the routes a catastrophe has not opened yet are hidden from it. */
  readonly projector: TrackProjector;
  /**
   * Who must not see a used-up prop come back. undefined (default): the single-player rule. null: never respawn here
   * (a client; the host's ledger brings props back). A list of boat ids (kept and re-read): the host's human boats.
   */
  setPropViewers(viewers: readonly number[] | null | undefined): void;
  /** A prop the host has brought back. False if it was in place. */
  restoreProp(kind: 'break' | 'hazard', index: number): boolean;
  /** A break only a remote boat's proxy has made so far; it is undone unless the owner's claim confirms it. */
  isProvisionalBreak(index: number): boolean;
  lastAegisAt(a: number, b: number): number; // sim s of the pair's last Aegis smash here, -Infinity if never
  setExternal(id: number, driver: ExternalDriver | null): void;
  setGhost(id: number, on: boolean): void;
  isGhost(id: number): boolean;
  /*
   * 'at' = sim seconds of the original event, by = local id of the claimant. All idempotent; false = no change.
   * Audible effects only if the event is recent.
   */
  applyPickup(index: number, at: number, by: number): boolean;
  applyBreak(index: number, at: number, by: number): boolean; // also confirms a provisional break (returns true, no second event)
  applyHazard(index: number, at: number, by: number): boolean;
  applyCatastrophe(index: number, triggeredAt: number, impactAt: number): void;
  applySmash(attacker: number, victim: number, k: number, side: 1 | -1, rx: number, rz: number): boolean;
  applyBump(boat: number, other: number, dvx: number, dvz: number, dyaw: number): void;
  lastContactAt(a: number, b: number): number; // -Infinity if never
  muteContact(a: number, b: number, until: number): void;
}

// ───────────────────────── Network  (src/net) ─────────────────────────

/** What a PeerRace sends. All ids are SLOTS. */
export interface PeerOutbox {
  binary(bytes: Uint8Array, droppable: boolean): void; // reused buffer: send or copy before returning
  claim(slot: number, kind: ClaimKind, index: number, tick: number): void;
  smash(from: number, to: number, d: SmashData): void;
  bump(from: number, to: number, d: BumpData): void;
  finished(slot: number, time: number, best: number): void;
  catastrophe(index: number, triggeredAt: number, impactAt: number): void; // authority only
}
