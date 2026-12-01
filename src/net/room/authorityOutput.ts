/**
 * Makes what the authority produces safe to send. Clients validate every server message and disconnect on anything out
 * of range (NaN and Infinity turn into null in JSON), so one stray simulation value would drop everyone. Numbers are
 * clamped, lists are bounded, and the room's own records win for finishes, retirements and the deadline.
 */
import { MAX_LAPS, SLOTS } from '../protocol/constants';
import type { BumpData, Ledger, LedgerRow, ResultRow, SmashData } from '../protocol/messages';
import { CONTACT } from './checks';

export const TICK_MAX = 200000;
export const INDEX_MAX = 255;
export const SIM_SECONDS_MAX = 10000;
export const TIME_MAX = 700;
const GAP_MAX = 100000;
const CATASTROPHE_MAX = 16;
const SMASH_DIRECTION_MAX = 1.01;

/** NaN becomes `min`. */
export const clamp = (value: number, min: number, max: number): number =>
  (value >= min ? Math.min(value, max) : min);
export const whole = (value: number, min: number, max: number): number => Math.round(clamp(value, min, max));
export const isIndex = (value: number, max: number): boolean => Number.isInteger(value) && value >= 0 && value <= max;

/** The room's own record of a slot, which outranks the authority's. */
export interface SlotRecord { finish: number; best: number; retired: boolean }

/** Keeps the first entry of each distinct valid key, at most `limit` of them. */
function unique<T>(items: readonly T[], key: (item: T) => number, keyMax: number, limit: number): T[] {
  const seen = new Set<number>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (out.length >= limit || !isIndex(k, keyMax) || seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

const finite = (value: number): number => clamp(value, -1e6, 1e6);

export function cleanSmash(d: SmashData): SmashData {
  let rx = finite(d.rx);
  let rz = finite(d.rz);
  const length = Math.hypot(rx, rz);
  if (length > SMASH_DIRECTION_MAX) {
    rx /= length;
    rz /= length;
  }
  return {
    tick: whole(d.tick, 0, TICK_MAX), k: clamp(d.k, 0, 1), side: d.side < 0 ? -1 : 1, rx, rz,
    x: clamp(d.x, -20000, 20000), y: clamp(d.y, -500, 2000), z: clamp(d.z, -20000, 20000),
  };
}

export function cleanBump(d: BumpData): BumpData {
  let dvx = finite(d.dvx);
  let dvz = finite(d.dvz);
  const push = Math.hypot(dvx, dvz);
  if (push > CONTACT.maxDeltaV) {
    // Scaled a hair under the limit, so rounding cannot leave either part outside the validator's range.
    const k = (CONTACT.maxDeltaV - 1e-9) / push;
    dvx *= k;
    dvz *= k;
  }
  return {
    tick: whole(d.tick, 0, TICK_MAX), dvx, dvz, dyaw: clamp(d.dyaw, -3, 3),
    x: clamp(d.x, -20000, 20000), y: clamp(d.y, -500, 2000), z: clamp(d.z, -20000, 20000),
  };
}

export function cleanLedger(
  raw: Ledger, records: readonly SlotRecord[], retired: readonly number[], deadline: number,
): Ledger {
  const rows: LedgerRow[] = unique(raw.rows, (r) => r.slot, SLOTS - 1, SLOTS).map((r) => {
    const record = records[r.slot]!;
    return { slot: r.slot, lap: whole(r.lap, 0, MAX_LAPS), finish: record.finish, best: record.best };
  });
  return {
    tick: whole(raw.tick, 0, TICK_MAX),
    destroyed: unique(raw.destroyed, (i) => i, INDEX_MAX, INDEX_MAX + 1),
    hazards: unique(raw.hazards, (h) => h[0], INDEX_MAX, INDEX_MAX + 1)
      .map((h): [number, number] => [h[0], whole(h[1], 0, TICK_MAX)]),
    pickups: unique(raw.pickups, (p) => p[0], INDEX_MAX, INDEX_MAX + 1)
      .map((p): [number, number] => [p[0], clamp(p[1], 0, SIM_SECONDS_MAX)]),
    cats: unique(raw.cats, (c) => c[0], INDEX_MAX, CATASTROPHE_MAX).map((c): [number, number, number] => {
      const triggeredAt = clamp(c[1], 0, SIM_SECONDS_MAX);
      return [c[0], triggeredAt, clamp(c[2], triggeredAt, SIM_SECONDS_MAX)];
    }),
    rows,
    retired: [...retired],
    deadline,
  };
}

/**
 * The official results: finishers by their accepted times, then the unfinished in the authority's order with its
 * estimated gaps, then retired boats with no time and no gap. Every slot appears exactly once.
 */
export function officialRows(raw: readonly ResultRow[], records: readonly SlotRecord[]): ResultRow[] {
  const listed = unique(
    [...raw].sort((a, b) => a.position - b.position), (r) => r.slot, SLOTS - 1, SLOTS,
  );
  const bySlot = new Map(listed.map((r) => [r.slot, r]));
  const order = listed.map((r) => r.slot);
  for (let slot = 0; slot < SLOTS; slot++) if (!bySlot.has(slot)) order.push(slot);

  const finished = order.filter((s) => records[s]!.finish > 0)
    .sort((a, b) => records[a]!.finish - records[b]!.finish || a - b);
  const racing = order.filter((s) => records[s]!.finish === 0 && !records[s]!.retired);
  const retired = order.filter((s) => records[s]!.finish === 0 && records[s]!.retired);
  const winner = finished.length > 0 ? records[finished[0]!]!.finish : 0;

  return [...finished, ...racing, ...retired].map((slot, i) => {
    const record = records[slot]!;
    const estimate = bySlot.get(slot);
    const done = record.finish > 0;
    return {
      slot,
      position: i + 1,
      time: record.finish,
      gap: done ? record.finish - winner : record.retired ? 0 : clamp(estimate?.gap ?? 0, 0, GAP_MAX),
      best: done ? record.best : clamp(estimate?.best ?? 0, 0, TIME_MAX),
    };
  });
}
