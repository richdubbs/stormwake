/**
 * createAIDirector(): owns every AI driver of a race, the masked rubber band and the stability assist.
 * Contract: src/ai/types.ts. The race session calls addRacer() once per AI boat and update() once per fixed tick
 * BEFORE sim.step().
 */
import { createTrackSample, MAX_BOATS, type BoatInput, type BoatState } from '../core/types';
import type { AIArchetype, AIDirectorOptions, AIRaceInfo, IAIDirector } from './types';
import { AIWorld } from './AIWorld';
import { PathLibrary } from './PathModel';
import { Racer, type AIStats, type DriverCtx } from './Racer';
import { COURSE_PACE, RubberBandDirector } from './RubberBand';

export interface AIDirectorDebug {
  readonly stats: AIStats;
  readonly racerCount: number;
  racerOf(id: number): Racer | undefined;
}

class AIDirector implements IAIDirector, AIDirectorDebug {
  readonly stats: AIStats = {
    stuckResets: 0, vaultsStarted: 0, vaultLandedOnBranch: 0, vaultMissed: 0, shortcutsTaken: 0, rampsUsed: 0, approaches: 0, aborts: 0,
  };
  private readonly ctx: DriverCtx;
  private readonly racers: Racer[] = [];
  private readonly byId: (Racer | undefined)[] = new Array(MAX_BOATS).fill(undefined);
  private readonly bands: RubberBandDirector;
  private disposed = false;

  constructor(opts: AIDirectorOptions) {
    this.bands = new RubberBandDirector(COURSE_PACE[opts.layout.id]);
    const paths = new PathLibrary(opts.spline);
    this.ctx = {
      sim: opts.sim,
      layout: opts.layout,
      spline: opts.spline,
      paths,
      aw: new AIWorld(opts.layout, opts.spline),
      boats: opts.sim.boats,
      tmp: createTrackSample(),
      tmp2: createTrackSample(),
      stats: this.stats,
    };
  }

  get stuckResets(): number { return this.stats.stuckResets; }
  get racerCount(): number { return this.racers.length; }
  /** Debug: the driver of a boat. */
  racerOf(id: number): Racer | undefined { return this.byId[id]; }

  addRacer(boat: BoatState, archetype: AIArchetype, seed: number): void {
    if (this.byId[boat.id]) {
      // Re-registering replaces the driver (e.g. a restart with a new seed).
      const i = this.racers.indexOf(this.byId[boat.id]!);
      if (i >= 0) this.racers.splice(i, 1);
    }
    const r = new Racer(boat, archetype, seed, this.ctx);
    this.racers.push(r);
    this.byId[boat.id] = r;
  }

  setVisibilityProbe(probe: ((boat: BoatState) => boolean) | null): void {
    this.bands.setProbe(probe);
  }

  update(inputs: BoatInput[], dt: number, info: AIRaceInfo): void {
    if (this.disposed) return;
    const boats = this.ctx.boats;
    const player = boats[info.playerId];
    const progress = info.progress;
    const playerProg = progress[info.playerId];
    const playerDist = playerProg ? playerProg.distance : 0;
    const humans = info.humans;
    const several = humans !== undefined && humans !== null && humans.length > 0;
    this.bands.beginTick();
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i]!;
      const boat = r.boat;
      const input = inputs[boat.id];
      if (!input) continue;
      const prog = progress[boat.id];
      const lap = prog ? prog.lap : 1;
      const own = prog ? prog.distance : 0;
      let reference = player;
      let referenceDist = playerDist;
      if (several) {
        // The nearest human in space drives stability and masking; the nearest in race distance drives the pace.
        let bestSpace = Infinity;
        let bestRace = Infinity;
        for (let k = 0; k < humans.length; k++) {
          const human = boats[humans[k]!];
          if (!human) continue;
          const space = human.position.distanceToSquared(boat.position);
          if (space < bestSpace) {
            bestSpace = space;
            reference = human;
          }
          const race = progress[human.id]?.distance ?? 0;
          if (Math.abs(race - own) < bestRace) {
            bestRace = Math.abs(race - own);
            referenceDist = race;
          }
        }
      }
      this.bands.update(boat, reference, referenceDist, own, lap >= info.lapCount, dt);
      const cruising = info.cruiseFinished === true && boat.finished;
      if ((!info.racing && !cruising) || boat.frozen) {
        r.idle(input);
        continue;
      }
      r.drive(this.ctx, input, info, dt);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const r of this.racers) {
      r.boat.rubberBandKt = 0;
      r.boat.stabilityAssist = 0;
    }
    this.racers.length = 0;
    this.byId.fill(undefined);
  }
}

export function createAIDirector(opts: AIDirectorOptions): IAIDirector & AIDirectorDebug {
  return new AIDirector(opts);
}
