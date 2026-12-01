/**
 * One online race as the app runs it: the PeerRace, the shared clock's tick pump that stands in for GameLoop, when the
 * official results may be shown, and the banner and name tags drawn over the race.
 */
import * as THREE from 'three/webgpu';
import type { BoatController } from '../boats/BoatController';
import type { RaceResults } from '../core/types';
import type { FramePlan } from '../net/client/RaceClock';
import { GO_TICK, SLOTS } from '../net/protocol/constants';
import type { RaceSetup, ResultRow } from '../net/protocol/messages';
import type { PeerRace } from '../net/sync/PeerRace';
import type { NetOverlayModel, NetTag } from '../net/uiTypes';
import { waitingLine } from './netViews';

/** Most ticks run for one visible frame, and while catching up or running in a hidden tab. */
export const FRAME_STEPS = 48;
export const CATCHUP_STEPS = 240;
/** With more ticks than this due at once the race runs without sound or effects until it has caught up. */
export const SILENT_BACKLOG = 24;
/** The official results wait this long after this player's finish, or after they arrive for a player still out. */
export const RESULTS_AFTER_FINISH_S = 3;
export const RESULTS_AFTER_ROWS_S = 1;
const TAG_RANGE_M = 250;
const TAG_LIFT_M = 3;

/** MatchSession, as the pump needs it. */
export interface StepClock {
  plan(done: number, maxSteps: number, out: FramePlan): void;
}

export const createOverlayModel = (): NetOverlayModel => ({
  banner: '',
  sub: '',
  tags: Array.from({ length: SLOTS - 1 }, (): NetTag => ({ visible: false, x: 0, y: 0, name: '', state: 'ok' })),
});

interface Rival {
  readonly local: number;
  readonly slot: number;
  readonly name: string;
}

export class NetRace {
  /** 'go' has come: ticks run. False again once another load replaces this race. */
  live = false;
  /** The race menu is open: the boat gets neutral input and the race goes on. */
  menuOpen = false;
  /** The host has stopped simulating, so every other boat's marker is out of date. */
  closed = false;
  syncing = false;
  /** The host's final rows, once they have arrived. */
  rows: readonly ResultRow[] | null = null;
  /** Set when the results screen is shown. */
  results: RaceResults | null = null;
  /** Local boat id of the official winner, -1 until the results are shown. */
  winner = -1;

  private behind = false;
  private rowsAge = 0;
  private readonly frame: FramePlan = { steps: 0, alpha: 0 };
  /** The other players' boats. */
  private readonly rivals: readonly Rival[];
  private readonly point = new THREE.Vector3();
  private waitSecond = -1;
  private waitText = '';
  private linkSecond = -1;
  private linkText = '';

  constructor(readonly peer: PeerRace, readonly setup: RaceSetup, private readonly clock: StepClock) {
    this.rivals = setup.grid
      .filter((e) => e.pid !== 0 && e.slot !== peer.mySlot)
      .map((e) => ({ local: peer.localOf(e.slot), slot: e.slot, name: e.pilot }));
  }

  /**
   * Runs the ticks the shared clock says are due, then sends what they produced. `step` runs exactly one tick of
   * this race. Returns the interpolation alpha to draw at.
   */
  pump(step: () => void, hidden: boolean): number {
    const max = hidden || this.behind ? CATCHUP_STEPS : FRAME_STEPS;
    const frame = this.frame;
    this.clock.plan(this.peer.tick, max, frame);
    const steps = frame.steps;
    this.behind = steps >= max;
    this.syncing = steps > SILENT_BACKLOG;
    this.peer.silent = hidden || this.syncing;
    for (let i = 0; i < steps; i++) step();
    this.peer.flush();
    return frame.alpha;
  }

  /** Call once per drawn frame. `endedFor`: seconds since this player finished, -1 while still racing. */
  resultsDue(dt: number, endedFor: number): boolean {
    if (!this.rows || this.results) return false;
    this.rowsAge += dt;
    return endedFor >= 0 ? endedFor >= RESULTS_AFTER_FINISH_S : this.rowsAge >= RESULTS_AFTER_ROWS_S;
  }

  /**
   * `reconnectSeconds`: how long the client keeps trying, -1 while the link is up. A private room holds the seat that
   * long; a `matched` one may not, once its race is over.
   */
  writeBanner(model: NetOverlayModel, reconnectSeconds: number, matched = false): void {
    if (reconnectSeconds >= 0) {
      if (reconnectSeconds !== this.linkSecond) {
        this.linkSecond = reconnectSeconds;
        this.linkText = `${reconnectSeconds} s left ${matched ? 'to reconnect' : 'to get your seat back'}`;
      }
      model.banner = 'RECONNECTING';
      model.sub = this.linkText;
    } else if (this.syncing) {
      model.banner = 'SYNCING';
      model.sub = 'Catching up with the race';
    } else if (this.rows && !this.results) {
      model.banner = 'RACE OVER';
      model.sub = '';
    } else if (this.peer.session.phase === 'finished' && !this.results) {
      model.banner = 'FINISHED';
      model.sub = this.waiting();
    } else {
      model.banner = '';
      model.sub = '';
    }
  }

  /**
   * Name tags over the other players within range and in front of the camera, in CSS px of a width x height view.
   * Call after the camera has its final pose for this frame.
   */
  writeTags(
    model: NetOverlayModel, camera: THREE.Camera, boats: readonly BoatController[], width: number, height: number,
  ): void {
    const me = boats[0]!.renderPosition;
    const point = this.point;
    for (let i = 0; i < model.tags.length; i++) {
      const tag = model.tags[i]!;
      tag.visible = false;
      const rival = this.rivals[i];
      if (!rival || this.closed) continue;
      const status = this.peer.status(rival.slot);
      const boat = boats[rival.local];
      if (status === 'retired' || !boat) continue;
      const at = boat.renderPosition;
      if (at.distanceToSquared(me) > TAG_RANGE_M * TAG_RANGE_M) continue;
      point.set(at.x, at.y + TAG_LIFT_M, at.z).applyMatrix4(camera.matrixWorldInverse);
      if (point.z > -0.5) continue; // behind the camera
      point.applyMatrix4(camera.projectionMatrix);
      if (Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.1) continue;
      tag.visible = true;
      tag.x = (point.x * 0.5 + 0.5) * width;
      tag.y = (0.5 - point.y * 0.5) * height;
      tag.name = rival.name;
      tag.state = status;
    }
  }

  /** Rebuilt once a race second, not once a frame. */
  private waiting(): string {
    const second = Math.floor((this.peer.tick - GO_TICK) / 120);
    if (second === this.waitSecond) return this.waitText;
    this.waitSecond = second;
    const progress = this.peer.session.progress;
    let aiRacing = 0;
    for (const e of this.setup.grid) if (e.pid === 0 && !progress[this.peer.localOf(e.slot)]!.finished) aiRacing++;
    const humans = this.setup.grid.filter((e) => e.pid !== 0).map((e) => {
      const p = progress[this.peer.localOf(e.slot)]!;
      return {
        name: e.pilot, finished: p.finished, time: p.finishTime, retired: this.peer.status(e.slot) === 'retired',
      };
    });
    this.waitText = waitingLine(humans, aiRacing, second);
    return this.waitText;
  }
}
