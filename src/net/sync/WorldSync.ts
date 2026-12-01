/**
 * The course's shared state in a network race.
 *  - Each owner applies its own pickups, breaks and drum hits at once and claims them; claims from others are applied
 *    to this sim with their original sim time. Nothing is ever taken back from a player.
 *  - Only the host's authority arms catastrophes and brings used-up props back. Once a second its ledger tells the
 *    clients what is destroyed, spent and cooling down. That heals lost messages in both directions: a prop the ledger
 *    lists is applied here, and a barricade or drum it no longer lists (the host respawned it) comes back here.
 */
import type { GameEvent } from '../../core/EventBus';
import type { RacerProgress, TrackLayout } from '../../core/types';
import { PICKUP_RESPAWN } from '../../physics/tuning';
import { HAZARD_SPENT } from '../../physics/world/hazards';
import { buildPoses, type PointSet, type WorldPoses } from '../../physics/world/poses';
import type { TrackSpline } from '../../tracks/TrackSpline';
import type { NetSimulation, PeerOutbox } from '../contracts';
import type { ClaimKind, Ledger, LedgerRow } from '../protocol/messages';

/**
 * Ticks (3 s) by which a prop broken here must predate a ledger that no longer lists it before it comes back: long
 * enough for this machine's own claim to have reached the host and be in the ledger.
 */
export const RESTORE_MARGIN_TICKS = 360;
/** m: a prop never reappears on top of the local boat; the next ledger tries again. */
const RESTORE_CLEAR_M = 40;
const PICKUP_KINDS = ['blue', 'crimson', 'gold'] as const;

export interface WorldHost {
  readonly sim: NetSimulation;
  readonly outbox: PeerOutbox;
  readonly layout: TrackLayout;
  owns(local: number): boolean;
  slotOf(local: number): number;
  localOf(slot: number): number;
}

const inRange = (i: number, n: number): boolean => Number.isInteger(i) && i >= 0 && i < n;

export class WorldSync {
  private readonly poses: WorldPoses;
  private readonly pickupRespawn: Float64Array;
  /** The latest tick each barricade or drum is known to have been used, here or by a claim. */
  private readonly brokenAt: Float64Array;
  private readonly spentAt: Float64Array;
  private readonly listed: Uint8Array;
  private readonly listedHazards: Uint8Array;
  private ledgerTick = 0;

  constructor(private readonly host: WorldHost, spline: TrackSpline) {
    const layout = host.layout;
    this.poses = buildPoses(layout, spline);
    this.pickupRespawn = Float64Array.from(layout.pickups, (p) => PICKUP_RESPAWN[PICKUP_KINDS.indexOf(p.kind)]!);
    this.brokenAt = new Float64Array(layout.destructibles.length).fill(-1e9);
    this.spentAt = new Float64Array(layout.hazards.length).fill(-1e9);
    this.listed = new Uint8Array(layout.destructibles.length);
    this.listedHazards = new Uint8Array(layout.hazards.length);
  }

  /** A sim event: claim what an owned boat did to the course. */
  capture(e: GameEvent): void {
    const type = e.type;
    if (type !== 'pickup' && type !== 'break' && type !== 'explode') return;
    if (e.boat < 0 || !this.host.owns(e.boat)) return;
    const tick = Math.round(this.host.sim.time * 120);
    const kind: ClaimKind = type === 'pickup' ? 'pickup' : type === 'break' ? 'break' : 'hazard';
    this.note(kind, e.other, tick);
    this.host.outbox.claim(this.host.slotOf(e.boat), kind, e.other, tick);
  }

  /** Whether the index exists on this course. */
  valid(kind: ClaimKind, index: number): boolean {
    const layout = this.host.layout;
    const n = kind === 'pickup' ? layout.pickups.length
      : kind === 'break' ? layout.destructibles.length : layout.hazards.length;
    return inRange(index, n);
  }

  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void {
    const by = this.host.localOf(slot);
    if (this.host.owns(by) || !this.valid(kind, index)) return;
    const sim = this.host.sim;
    const at = tick / 120;
    this.note(kind, index, tick);
    if (kind === 'pickup') sim.applyPickup(index, at, by);
    else if (kind === 'break') sim.applyBreak(index, at, by);
    else sim.applyHazard(index, at, by);
  }

  build(
    tick: number, progress: readonly RacerProgress[], retired: readonly number[], deadline: number,
  ): Ledger {
    const sim = this.host.sim;
    const world = sim.world;
    const destroyed: number[] = [];
    for (let i = 0; i < world.destroyed.length; i++) {
      if (world.destroyed[i] === 1 && !sim.isProvisionalBreak(i)) destroyed.push(i);
    }
    const hazards: [number, number][] = [];
    for (let i = 0; i < world.hazardReadyAt.length; i++) {
      const ready = world.hazardReadyAt[i]!;
      if (ready - sim.time >= HAZARD_SPENT / 2) {
        hazards.push([i, Math.max(0, Math.round((ready - HAZARD_SPENT) * 120))]);
      }
    }
    const pickups: [number, number][] = [];
    for (let i = 0; i < world.pickupReadyAt.length; i++) {
      if (world.pickupReadyAt[i]! > sim.time) pickups.push([i, world.pickupReadyAt[i]!]);
    }
    const cats: [number, number, number][] = [];
    world.catastrophes.forEach((c, i) => {
      if (c.phase > 0) cats.push([i, c.triggeredAt, c.impactAt]);
    });
    const rows: LedgerRow[] = progress.map((p, i) => ({
      slot: this.host.slotOf(i), lap: p.lap, finish: p.finished ? p.finishTime : 0, best: p.bestLap,
    }));
    return { tick, destroyed, hazards, pickups, cats, rows, retired: [...retired], deadline };
  }

  /** The course state in the host's ledger. Retirements and finishes in it are the caller's. */
  merge(l: Ledger): void {
    const sim = this.host.sim;
    const world = sim.world;
    const at = l.tick / 120;
    this.listed.fill(0);
    for (const i of l.destroyed) {
      if (!inRange(i, world.destroyed.length)) continue;
      this.listed[i] = 1;
      sim.applyBreak(i, at, -1);
    }
    for (let i = 0; i < world.destroyed.length; i++) {
      if (!this.listed[i] && world.destroyed[i] === 1 && !sim.isProvisionalBreak(i)
        && this.brokenAt[i]! + RESTORE_MARGIN_TICKS < l.tick && this.clearOfLocal(this.poses.destructibles, i)) {
        sim.restoreProp('break', i);
      }
    }

    this.listedHazards.fill(0);
    for (const [i, tick] of l.hazards) {
      if (!inRange(i, world.hazardReadyAt.length)) continue;
      this.listedHazards[i] = 1;
      sim.applyHazard(i, tick / 120, -1);
    }
    for (let i = 0; i < world.hazardReadyAt.length; i++) {
      if (!this.listedHazards[i] && world.hazardReadyAt[i]! - sim.time >= HAZARD_SPENT / 2
        && this.spentAt[i]! + RESTORE_MARGIN_TICKS < l.tick && this.clearOfLocal(this.poses.hazards, i)) {
        sim.restoreProp('hazard', i);
      }
    }

    for (const [i, readyAt] of l.pickups) {
      if (inRange(i, world.pickupReadyAt.length)) sim.applyPickup(i, readyAt - this.pickupRespawn[i]!, -1);
    }
    for (const [i, triggeredAt, impactAt] of l.cats) this.catastrophe(i, triggeredAt, impactAt);
    if (l.tick > this.ledgerTick) this.ledgerTick = l.tick;
  }

  catastrophe(index: number, triggeredAt: number, impactAt: number): void {
    if (inRange(index, this.host.sim.world.catastrophes.length)) {
      this.host.sim.applyCatastrophe(index, triggeredAt, impactAt);
    }
  }

  private note(kind: ClaimKind, index: number, tick: number): void {
    const at = kind === 'break' ? this.brokenAt : kind === 'hazard' ? this.spentAt : null;
    // A machine far behind the host's clock still gets the full margin after the ledgers it has seen.
    if (at && inRange(index, at.length)) at[index] = Math.max(at[index]!, tick, this.ledgerTick);
  }

  private clearOfLocal(set: PointSet, i: number): boolean {
    const boats = this.host.sim.boats;
    for (let b = 0; b < boats.length; b++) {
      if (!this.host.owns(b)) continue;
      const dx = boats[b]!.position.x - set.x[i]!;
      const dz = boats[b]!.position.z - set.z[i]!;
      if (dx * dx + dz * dz < RESTORE_CLEAR_M * RESTORE_CLEAR_M) return false;
    }
    return true;
  }
}
