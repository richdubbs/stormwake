/**
 * Where one slot has been, in fixed memory: the grid pose it started from, its newest states in detail, and over a
 * minute at about 1 Hz. Claims and contacts are checked against the position near their own tick.
 */

export interface Sample { tick: number; x: number; y: number; z: number; distance: number; flags: number }

/** Kept at least 2 ticks apart, so a fast sender cannot push the recent past out of the ring: 2.5 s or more. */
export const RECENT_STATES = 150;
/** Kept at least 1 s apart: over 60 s, the reach of a claim replayed after a reconnect. */
export const SLOW_STATES = 72;
const RECENT_SPACING = 2;
const SLOW_SPACING = 120;

const ROWS = RECENT_STATES + SLOW_STATES + 2;
const LATEST = ROWS - 2;
const START = ROWS - 1;
const FIELDS = 6;

export class PositionHistory {
  /** tick, x, y, z, distance, flags per row. A tick of -1 marks an empty row. */
  private readonly rows = new Float64Array(ROWS * FIELDS);
  private recentCount = 0;
  private slowCount = 0;
  private recentTick = -Infinity;
  private slowTick = -Infinity;

  constructor() {
    this.start(0, 0, 0, 0);
  }

  /** Forgets everything and records the grid pose at tick 0. */
  start(x: number, y: number, z: number, distance: number): void {
    this.rows.fill(-1);
    this.recentCount = 0;
    this.slowCount = 0;
    this.recentTick = -Infinity;
    this.slowTick = -Infinity;
    const sample: Sample = { tick: 0, x, y, z, distance, flags: 0 };
    this.write(START, sample);
    this.write(LATEST, sample);
  }

  /** Adds a newer state. One that is not newer than the last is ignored. */
  add(sample: Sample): void {
    if (sample.tick <= this.rows[LATEST * FIELDS]!) return;
    this.write(LATEST, sample);
    if (sample.tick - this.recentTick >= RECENT_SPACING) {
      this.write(this.recentCount++ % RECENT_STATES, sample);
      this.recentTick = sample.tick;
    }
    if (sample.tick - this.slowTick >= SLOW_SPACING) {
      this.write(RECENT_STATES + (this.slowCount++ % SLOW_STATES), sample);
      this.slowTick = sample.tick;
    }
  }

  latest(): Sample {
    return this.read(LATEST);
  }

  /** The newest sample at or before `tick`. The grid pose answers when everything later has been forgotten. */
  before(tick: number): Sample {
    let best = START;
    for (let row = 0; row < ROWS; row++) {
      const t = this.rows[row * FIELDS]!;
      if (t >= 0 && t <= tick && t > this.rows[best * FIELDS]!) best = row;
    }
    return this.read(best);
  }

  /** The oldest sample at or after `tick`, or null when no state has reached it yet. */
  after(tick: number): Sample | null {
    let best = -1;
    for (let row = 0; row < ROWS; row++) {
      const t = this.rows[row * FIELDS]!;
      if (t >= tick && (best < 0 || t < this.rows[best * FIELDS]!)) best = row;
    }
    return best < 0 ? null : this.read(best);
  }

  /**
   * The position at `tick`: between the samples either side when they are at most `span` ticks apart, otherwise the
   * nearer one's. `gap` is the distance in ticks to the nearer sample, which is how much the answer can be trusted.
   */
  at(tick: number, span: number): { x: number; y: number; z: number; gap: number } {
    const a = this.before(tick);
    const b = this.after(tick);
    const back = Math.abs(tick - a.tick);
    if (!b) return { x: a.x, y: a.y, z: a.z, gap: back };
    const ahead = b.tick - tick;
    const gap = Math.min(back, ahead);
    if (b.tick - a.tick <= span && b.tick > a.tick) {
      const k = (tick - a.tick) / (b.tick - a.tick);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, gap };
    }
    const near = back <= ahead ? a : b;
    return { x: near.x, y: near.y, z: near.z, gap };
  }

  /** True when every remembered sample passes. */
  every(test: (sample: Sample) => boolean): boolean {
    for (let row = 0; row < ROWS; row++) {
      if (this.rows[row * FIELDS]! >= 0 && !test(this.read(row))) return false;
    }
    return true;
  }

  private write(row: number, s: Sample): void {
    const at = row * FIELDS;
    this.rows[at] = s.tick;
    this.rows[at + 1] = s.x;
    this.rows[at + 2] = s.y;
    this.rows[at + 3] = s.z;
    this.rows[at + 4] = s.distance;
    this.rows[at + 5] = s.flags;
  }

  private read(row: number): Sample {
    const at = row * FIELDS;
    const r = this.rows;
    return { tick: r[at]!, x: r[at + 1]!, y: r[at + 2]!, z: r[at + 3]!, distance: r[at + 4]!, flags: r[at + 5]! };
  }
}
