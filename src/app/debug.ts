/** Hooks for automated verification, installed only when the page is opened with ?debug. */
import type { BoatId, EventMode, PlayableTrackId } from '../core/types';
import { defaultRaceConfig } from '../game/config';
import type { App } from './App';

export function installDebug(app: App): void {
  const api = {
    app,
    state: () => app.state,
    stats: () => ({ ...app.stage.pipeline.stats() }),
    /** Start a race straight from any screen. */
    race(trackId: PlayableTrackId, mode: EventMode = 'arcade', boat: BoatId = 'valkyrie', autopilot = true) {
      app.useAutopilot = autopilot;
      return app.loadRace(defaultRaceConfig(trackId, mode, boat, 0), false);
    },
    fastForward: (seconds: number) => app.fastForward(seconds),
    /** Player and pack summary, including a NaN sweep over every boat. */
    snapshot() {
      const race = app.race;
      if (!race) return { state: app.state };
      const s = race.session;
      let finite = true;
      for (const b of s.sim.boats) {
        const v = [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.y, b.velocity.z,
          b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.speed, b.fuel];
        if (!v.every(Number.isFinite)) finite = false;
      }
      const p = s.player;
      return {
        state: app.state, phase: s.phase, time: Number(s.sim.time.toFixed(2)), finite,
        lap: s.hud.lap, position: s.hud.position, speedKt: Math.round(s.hud.speedKt), clock: s.hud.checkpointTime,
        mainS: Math.round(p.sample.mainS), branch: p.sample.branch,
        pos: [Math.round(p.position.x), Number(p.position.y.toFixed(1)), Math.round(p.position.z)],
        distances: s.progress.map((r) => Math.round(r.distance)),
      };
    },
  };
  (window as unknown as { __sw: typeof api }).__sw = api;
}
