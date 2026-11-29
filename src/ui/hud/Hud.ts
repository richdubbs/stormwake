/**
 * Composes the racing HUD from independent parts. Each part positions itself (absolute, anchored to the
 * stage edges, see its own CSS) and updates only when its displayed values change, so this file is just
 * the owner of lifetimes and ordering.
 */
import type { TrackSpline } from '../../tracks/TrackSpline';
import type { EventMode, HudModel, TrackLayout } from '../../core/types';
import { el } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import { createCalloutFeed } from './CalloutFeed';
import { createCheckpointClock } from './CheckpointClock';
import { createEdgeFx } from './EdgeFx';
import { createMinimap } from './Minimap';
import { createModePanel } from './ModePanel';
import { createPositionPanel } from './PositionPanel';
import { createSpeedGauge } from './SpeedGauge';
import { createStartSequence } from './StartSequence';

export interface Hud {
  readonly el: HTMLElement;
  start(layout: TrackLayout, spline: TrackSpline, mode: EventMode): void;
  update(m: HudModel, dt: number): void;
  dispose(): void;
}

export function createHud(ctx: UIContext): Hud {
  const root = el('div', { class: 'sw-layer sw-hud', aria: { hidden: 'true' } });
  // Back-to-front: screen-edge effects first, then readouts, callouts and the start gauge on top.
  const parts: HudPart[] = [
    createEdgeFx(ctx),
    createPositionPanel(ctx),
    createCheckpointClock(ctx),
    createMinimap(ctx),
    createModePanel(ctx),
    createSpeedGauge(ctx),
    createCalloutFeed(ctx),
    createStartSequence(ctx),
  ];
  for (const p of parts) root.appendChild(p.el);
  return {
    el: root,
    start(layout, spline, mode) { for (const p of parts) p.start(layout, spline, mode); },
    update(m, dt) {
      const d = dt > 0 && dt < 1 ? dt : 0; // NaN / negative / absurd frame times must never reach the parts
      for (let i = 0; i < parts.length; i++) parts[i]!.update(m, d);
    },
    dispose() { for (const p of parts) p.dispose(); root.remove(); },
  };
}
