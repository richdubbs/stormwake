/**
 * Drives the player's boat with the AI: the victory lap after the finish, and automated
 * end-to-end verification.
 */
import { createAIDirector } from '../ai/AIDirector';
import type { IAIDirector } from '../ai/types';
import type { IRaceSession } from '../core/contracts';
import { createBoatInput, MAX_BOATS, type BoatInput, type RacerProgress, type TrackLayout } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';

export class Autopilot {
  private readonly director: IAIDirector;
  private readonly inputs: BoatInput[] = Array.from({ length: MAX_BOATS }, createBoatInput);
  private readonly progress: RacerProgress[];
  private readonly info;

  constructor(private readonly session: IRaceSession, layout: TrackLayout, spline: TrackSpline) {
    this.director = createAIDirector({ sim: session.sim, layout, spline });
    this.director.addRacer(session.player, 'apexCarver', session.config.seed ^ 0x5f3759df);
    // The AI parks racers whose progress says finished; the autopilot must keep driving.
    this.progress = session.progress.map((p) => ({ ...p, lapTimes: [] }));
    this.info = { progress: this.progress, playerId: 0, racing: true, lapCount: session.config.laps, time: 0 };
  }

  /** The input for this fixed tick. The returned object is reused. */
  drive(dt: number): BoatInput {
    const live = this.session.progress;
    for (let i = 0; i < this.progress.length; i++) {
      const to = this.progress[i]!;
      const from = live[i]!;
      to.distance = from.distance;
      to.position = from.position;
      to.lap = from.lap;
    }
    const phase = this.session.phase;
    this.info.racing = phase === 'racing' || phase === 'finished';
    this.info.time = this.session.sim.time;
    this.director.update(this.inputs, dt, this.info);
    return this.inputs[0]!;
  }

  dispose(): void {
    this.director.dispose();
  }
}
