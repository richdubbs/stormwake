/**
 * Builds and drives a real WorldState (src/core/contracts.ts) for the tracks harness from URL parameters.
 */
import type { WorldState } from '../src/core/contracts';
import type { TrackLayout } from '../src/core/types';
import type { Params } from './tracks-params';

export function createWorld(layout: TrackLayout): WorldState {
  return {
    time: 0,
    mode: 'arcade',
    leaderLap: 1,
    leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
  };
}

/**
 * (Re)apply every QA parameter. Catastrophes are placed RELATIVE to world.time so a frozen frame shows the
 * requested fraction of the fall (catT) or a settled aftermath (lap=2); with run=1 they play on from there.
 */
export function applyWorldParams(world: WorldState, layout: TrackLayout, p: Params, focusMainS: number): void {
  world.time = p.time;
  world.mode = p.mode;
  world.leaderLap = p.lap;
  world.leaderMainS = focusMainS;
  world.pickupReadyAt.fill(p.taken ? p.time + 30 : 0);
  world.destroyed.fill(p.destroyed ? 1 : 0);
  world.hazardReadyAt.fill(p.hazardsGone ? p.time + 3600 : 0);
  if (!p.gateAuto) world.gateOpen.fill(Math.min(1, Math.max(0, p.gate)));
  for (let i = 0; i < world.catastrophes.length; i++) {
    const c = world.catastrophes[i]!;
    const def = layout.catastrophes[i]!;
    const aftermath = p.lap >= 2;
    let phase: 0 | 1 | 2 = aftermath ? 2 : 0;
    if (p.cat === i) phase = Math.max(0, Math.min(2, Math.round(p.catPhase))) as 0 | 1 | 2;
    c.phase = phase;
    if (phase === 0) {
      c.triggeredAt = -1;
      c.impactAt = -1;
    } else if (phase === 1) {
      c.triggeredAt = Math.max(0, p.time - Math.min(1, Math.max(0, p.catT)) * def.impactDelay);
      c.impactAt = c.triggeredAt + def.impactDelay;
    } else {
      // settled aftermath: 40 s after the splashdown (never negative: -1 means "not yet" to the runtime)
      c.impactAt = Math.max(0, p.time - 40);
      c.triggeredAt = Math.max(0, c.impactAt - def.impactDelay);
    }
  }
}

/** Advance a running world: time, catastrophe phase changes, auto-cycling gates. */
export function tickWorld(world: WorldState, layout: TrackLayout, p: Params, dt: number): void {
  world.time += dt;
  for (const c of world.catastrophes) {
    if (c.phase === 1 && world.time >= c.impactAt) c.phase = 2;
  }
  if (p.gateAuto) {
    for (let i = 0; i < layout.gates.length; i++) {
      const g = layout.gates[i]!;
      const ph = (world.time % g.period) / g.period;
      world.gateOpen[i] = ph < g.openFraction ? 1 : 0;
    }
  }
}
