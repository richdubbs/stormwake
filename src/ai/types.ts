/**
 * Contract between the race session (src/game) and the AI package (src/ai). Both sides import only from here.
 */
import type { ISimulation } from '../core/contracts';
import type { BoatInput, BoatState, RacerProgress, TrackLayout } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export type AIArchetype = 'bruiser' | 'shortcutHunter' | 'draftTactician' | 'apexCarver';

/** What the race session tells the AI each tick. Arrays are owned by the session and reused. */
export interface AIRaceInfo {
  /** Indexed by boat id. distance = metres of race progress (monotone), position = 1-based. */
  progress: readonly RacerProgress[];
  /** Boat id the camera follows (rubber banding and stability assist are measured against it). */
  playerId: number;
  /** false during grid/countdown/failed: the AI idles. true while racing, and also after the player finished while rivals can still cross the line. */
  racing: boolean;
  /**
   * The race is over and still on show (podium, results): boats that have finished keep cruising even with racing
   * false. Boats that have not finished follow `racing` alone.
   */
  cruiseFinished?: boolean;
  lapCount: number;
  /** Simulation time, s. */
  time: number;
  /**
   * The host of a network race: the boat ids of the human players still in it (the same array, kept up to date). When
   * non-empty, each AI paces and masks itself against the nearest of them instead of playerId, and its Overdrive
   * courtesy (keeping an armoured hull off a person) covers all of them.
   */
  humans?: readonly number[] | null;
}

export interface IAIDirector {
  /** Register an AI-driven boat (may include the player's boat 0 in attract mode). */
  addRacer(boat: BoatState, archetype: AIArchetype, seed: number): void;
  /**
   * Fill inputs[boat.id] for every registered boat. Called once per fixed tick BEFORE sim.step.
   * Also maintains boat.rubberBandKt and boat.stabilityAssist.
   */
  update(inputs: BoatInput[], dt: number, info: AIRaceInfo): void;
  /** true when the player can currently see the boat (frustum test supplied by the app); null = nothing visible. */
  setVisibilityProbe(probe: ((boat: BoatState) => boolean) | null): void;
  /** Teleport resets the AI had to perform because a boat was stuck (telemetry for tests). */
  readonly stuckResets: number;
  dispose(): void;
}

export interface AIDirectorOptions {
  sim: ISimulation;
  layout: TrackLayout;
  spline: TrackSpline;
}

/** Implemented in src/ai/AIDirector.ts */
export type CreateAIDirector = (opts: AIDirectorOptions) => IAIDirector;
